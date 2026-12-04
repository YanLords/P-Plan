/**
 * Authentification CarteV côté serveur de plans.
 *
 * CarteV dit **qui** (identité : un `sub` opaque + un nom), le serveur de plans
 * dit **qui a le droit** (table `plan_members`). Aucun appel à CarteV après la
 * connexion : l'assertion est signée en Ed25519 et vérifiable hors ligne.
 *
 * Deux rôles distincts, matérialisés par **deux applications déclarées dans
 * CarteV** (donc deux `aud` possibles) :
 *  - `terrain`  : lecture seule du plan + localisation (l'aud = client « terrain ») ;
 *  - `bureau`   : envoi/publication des plans en temps réel (aud = client « bureau »).
 *
 * Une session locale (cookie `cartev`) prolonge l'assertion (5 min) le temps
 * d'une vacation. Elle ne vaut rien sans l'appartenance au plan, vérifiée à
 * chaque requête : retirer un membre coupe l'accès immédiatement, sans
 * attendre l'expiration.
 */
import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';

const COOKIE = 'cartev';
const TTL_SECONDS = Number(process.env.CARTEV_SESSION_TTL ?? 7200);
/* `Secure` est indispensable en production ; désactivable pour tester en http
   sur localhost (CARTEV_COOKIE_SECURE=0). */
const SECURE_COOKIE = process.env.CARTEV_COOKIE_SECURE !== '0';

/** Lit un cookie sans dépendance. */
export function readCookie(req, name) {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}

/** JSON canonique : mêmes octets que la signature produite par CarteV. */
function canonical(value) {
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
    }
    return v;
  };
  return Buffer.from(JSON.stringify(sort(value)), 'utf8');
}

export function createCartevAuth({
  db,
  baseUrl = '',
  redirectUri = '',
  clients = {},
  fetchImpl = fetch,
  publicKeyPem = '',
} = {}) {
  const roles = Object.keys(clients).filter((r) => clients[r]?.id && clients[r]?.secret);
  const enabled = Boolean(baseUrl && redirectUri && roles.length);

  db.exec(`CREATE TABLE IF NOT EXISTS auth_states (
    state TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    next TEXT,
    verifier TEXT NOT NULL,
    exp INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sub TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    exp INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS plan_members (
    plan_id TEXT NOT NULL,
    sub TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    last_seen INTEGER,
    PRIMARY KEY (plan_id, sub, role)
  )`);
  // migration : « vu le … » ajouté après coup, on migre les bases existantes
  const memberColumns = db.prepare('PRAGMA table_info(plan_members)').all().map((c) => c.name);
  if (!memberColumns.includes('last_seen')) db.exec('ALTER TABLE plan_members ADD COLUMN last_seen INTEGER');

  const q = {
    putState: db.prepare('INSERT INTO auth_states (state, role, next, verifier, exp) VALUES (?, ?, ?, ?, ?)'),
    takeState: db.prepare('DELETE FROM auth_states WHERE state = ? RETURNING role, next, verifier, exp'),
    putSession: db.prepare('INSERT INTO sessions (sid, sub, name, role, exp, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    session: db.prepare('SELECT * FROM sessions WHERE sid = ? AND exp > ?'),
    dropSession: db.prepare('DELETE FROM sessions WHERE sid = ?'),
    purge: db.prepare('DELETE FROM sessions WHERE exp <= ?'),
    member: db.prepare('SELECT 1 AS ok FROM plan_members WHERE plan_id = ? AND sub = ? AND role = ?'),
    members: db.prepare('SELECT sub, name, role, added_at, last_seen FROM plan_members WHERE plan_id = ? ORDER BY added_at'),
    touch: db.prepare('UPDATE plan_members SET last_seen = ? WHERE plan_id = ? AND sub = ? AND role = ?'),
    addMember: db.prepare('INSERT OR REPLACE INTO plan_members (plan_id, sub, name, role, added_at) VALUES (?, ?, ?, ?, ?)'),
    delMember: db.prepare('DELETE FROM plan_members WHERE plan_id = ? AND sub = ? AND role = ?'),
  };

  let cachedKey = publicKeyPem ? createPublicKey(publicKeyPem) : null;
  let keyFetchedAt = 0;

  /** Clé publique de CarteV : une fois en mémoire, rechargée si une signature échoue. */
  async function publicKey(force = false) {
    if (cachedKey && !force) return cachedKey;
    const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/auth/public-key.pem`);
    if (!res.ok) throw new Error(`clé publique CarteV ${res.status}`);
    cachedKey = createPublicKey(await res.text());
    keyFetchedAt = Date.now();
    return cachedKey;
  }

  /** Vérifie une assertion (signature + `aud` + `exp`). Retourne le payload ou null. */
  async function verifyAssertion(doc, audience) {
    if (!doc || typeof doc !== 'object' || !doc.signature) return null;
    const { signature, ...payload } = doc;
    for (const force of [false, true]) {
      try {
        const key = await publicKey(force && Date.now() - keyFetchedAt > 10_000);
        if (cryptoVerify(null, canonical(payload), key, Buffer.from(signature, 'base64url'))) break;
        if (!force) continue;
        return null;
      } catch {
        if (!force) continue;
        return null;
      }
    }
    if (payload.aud !== audience) return null;
    if (!payload.sub || Number.isNaN(Date.parse(payload.exp)) || Date.parse(payload.exp) <= Date.now()) return null;
    return payload;
  }

  /** Étape 1 : redirection vers CarteV (PKCE S256, state à usage unique). */
  function startUrl({ role, next = '' }) {
    if (!roles.includes(role)) throw Object.assign(new Error('rôle inconnu'), { status: 400 });
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const state = randomBytes(16).toString('hex');
    q.putState.run(state, role, next || null, verifier, Date.now() + 300_000);
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clients[role].id,
      redirect_uri: redirectUri,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return `${baseUrl.replace(/\/+$/, '')}/auth/authorize?${params}`;
  }

  /** Étape 2 : échange du code, vérification hors ligne, session locale. */
  async function handleCallback(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code') ?? '';
    const row = state ? q.takeState.get(state) : null;
    if (!row || row.exp <= Date.now()) return fail(res, 'demande expirée', 400);
    if (url.searchParams.get('error')) return fail(res, `refus CarteV : ${url.searchParams.get('error')}`, 403);
    if (!roles.includes(row.role)) return fail(res, 'rôle inconnu', 400);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clients[row.role].id,
      client_secret: clients[row.role].secret,
      code_verifier: row.verifier,
    });
    const res2 = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res2.ok) return fail(res, `échange refusé (${res2.status})`, 403);
    const payload = await res2.json();
    const identity = await verifyAssertion(payload.assertion, clients[row.role].id);
    if (!identity) return fail(res, 'assertion invalide', 403);

    const sid = randomBytes(24).toString('hex');
    const exp = Date.now() + TTL_SECONDS * 1000;
    q.purge.run(Date.now());
    q.putSession.run(sid, identity.sub, identity.name, row.role, exp, Date.now());
    res.writeHead(302, {
      'set-cookie': `${COOKIE}=${sid}; Path=/; HttpOnly;${SECURE_COOKIE ? ' Secure;' : ''} SameSite=Lax; Max-Age=${TTL_SECONDS}`,
      location: row.next || '/',
    });
    res.end();
    return { role: row.role, next: row.next, sub: identity.sub, name: identity.name };
  }

  /** Session courante (cookie), ou null. */
  function session(req) {
    const sid = readCookie(req, COOKIE);
    if (!sid) return null;
    return q.session.get(sid, Date.now()) ?? null;
  }

  function logout(req, res) {
    const sid = readCookie(req, COOKIE);
    if (sid) q.dropSession.run(sid);
    res.writeHead(204, {
      'set-cookie': `${COOKIE}=; Path=/; HttpOnly;${SECURE_COOKIE ? ' Secure;' : ''} SameSite=Lax; Max-Age=0`,
    });
    res.end();
  }

  return {
    enabled,
    roles,
    startUrl,
    handleCallback,
    session,
    logout,
    verifyAssertion,
    membership: {
      has: (planId, sub, role) => Boolean(q.member.get(planId, sub, role)),
      list: (planId) => q.members.all(planId),
      add: (planId, sub, name, role) => q.addMember.run(planId, sub, name, role, Date.now()),
      touch: (planId, sub, role) => q.touch.run(Date.now(), planId, sub, role),
      remove: (planId, sub, role) => q.delMember.run(planId, sub, role),
    },
  };
}

function fail(res, message, status) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`Authentification CarteV : ${message}`);
  return null;
}
