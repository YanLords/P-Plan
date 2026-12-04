/**
 * Vérification de bout en bout du backend (aucune dépendance) :
 * node --test server/selftest.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.mjs';

const ADMIN = 'jeton-admin-test';

async function start(publicUrl = '') {
  const { server, close } = createApp({ dbPath: ':memory:', adminToken: ADMIN, publicUrl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close, server };
}

const plan = {
  version: 1,
  titre: 'Feu du 14 juillet',
  site: 'Sarrey',
  date: '2026-07-14',
  center: [48.1, 5.5],
  zoom: 17,
  base: 'sat',
  elements: [
    { id: 'a1', kind: 'artifice', label: 'Artifice 1', lat: 48.1, lng: 5.5, ds: 30, ref: 'interne' },
    { id: 'b1', kind: 'barrierage', label: 'Barriérage', lat: 48.1, lng: 5.5, ring: [[48.1, 5.5], [48.101, 5.501]] },
  ],
};

const auth = { authorization: `Bearer ${ADMIN}` };

test('plage d’activation : hors bornes, le lien ne répond plus', async () => {
  const { base, close, server } = await start();
  try {
    const put = await fetch(`${base}/api/plans/w1`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(plan),
    });
    const { share } = await put.json();

    const publish = (body) =>
      fetch(`${base}/api/plans/w1/publish`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });

    // fenêtre ouverte : la page répond
    const open = await publish({ from: Date.now() - 60_000, to: Date.now() + 60_000 });
    const opened = await open.json();
    assert.equal(opened.from > 0, true);
    assert.equal((await fetch(`${base}/api/public/${share}`)).status, 200);

    // fenêtre passée : 403 avec les bornes, et la page HTML reste servie pour expliquer
    await publish({ from: Date.now() - 7_200_000, to: Date.now() - 3_600_000 });
    const late = await fetch(`${base}/api/public/${share}`);
    assert.equal(late.status, 403);
    const body = await late.json();
    assert.equal(body.error, 'hors plage');
    assert.ok(body.to < Date.now());
    assert.equal((await fetch(`${base}/p/${share}`)).status, 200);

    // sans corps : plus de plage, le lien redevient permanent
    await publish();
    const again = await fetch(`${base}/api/public/${share}`);
    assert.equal(again.status, 200);
    const shape = await (await fetch(`${base}/api/plans/w1/rotate`, { method: 'POST', headers: auth })).json();
    assert.equal(shape.from, null);
    assert.equal(shape.to, null);

    // fin avant début : refusé
    const bad = await publish({ from: Date.now(), to: Date.now() - 1000 });
    assert.equal(bad.status, 400);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('jetons multiples : création, usage indépendant, révocation', async () => {
  const { base, close, server } = await start();
  try {
    // le jeton d'ADMIN_TOKEN amorce la base et reste utilisable
    assert.equal((await fetch(`${base}/api/tokens`, { headers: auth })).status, 200);

    const created = await fetch(`${base}/api/tokens`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Bureau Yannick' }),
    });
    assert.equal(created.status, 201);
    const fresh = await created.json();
    assert.equal(fresh.label, 'Bureau Yannick');
    assert.match(fresh.token, /^[0-9a-f]{48}$/);
    assert.equal(fresh.token.includes(ADMIN), false);

    // le nouveau jeton travaille, et le listing ne divulgue aucun secret
    const me = { authorization: `Bearer ${fresh.token}` };
    assert.equal(
      (await fetch(`${base}/api/plans/j1`, { method: 'PUT', headers: { ...me, 'content-type': 'application/json' }, body: JSON.stringify(plan) })).status,
      200
    );
    const list = await (await fetch(`${base}/api/tokens`, { headers: auth })).json();
    assert.equal(list.length, 2);
    assert.equal(list.some((t) => 'token' in t || 'hash' in t), false);
    assert.ok(list.every((t) => t.lastUsed > 0));

    // révocation : le poste perd l'accès, les autres non
    assert.equal((await fetch(`${base}/api/tokens/${fresh.id}`, { method: 'DELETE', headers: auth })).status, 200);
    assert.equal((await fetch(`${base}/api/tokens`, { headers: me })).status, 401);
    assert.equal((await fetch(`${base}/api/tokens`, { headers: auth })).status, 200);

    // impossible de révoquer le dernier jeton actif (pas de verrouillage dehors)
    const last = (await (await fetch(`${base}/api/tokens`, { headers: auth })).json()).find((t) => !t.revoked);
    assert.equal((await fetch(`${base}/api/tokens/${last.id}`, { method: 'DELETE', headers: auth })).status, 409);

    // jeton inconnu
    assert.equal((await fetch(`${base}/api/tokens`, { headers: { authorization: 'Bearer nope' } })).status, 401);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('deux plans peuvent être exposés en même temps, chacun avec son jeton', async () => {
  const { base, close, server } = await start();
  try {
    const push = async (id) => {
      const res = await fetch(`${base}/api/plans/${id}`, {
        method: 'PUT',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify({ ...plan, titre: `Feu ${id}` }),
      });
      return res.json();
    };
    const one = await push('feu-14-juillet');
    const two = await push('feu-15-aout');
    assert.notEqual(one.id, two.id);
    assert.notEqual(one.share, two.share);

    for (const id of ['feu-14-juillet', 'feu-15-aout']) {
      assert.equal((await fetch(`${base}/api/plans/${id}/publish`, { method: 'POST', headers: auth })).status, 200);
    }
    const first = await (await fetch(`${base}/api/public/${one.share}`)).json();
    const second = await (await fetch(`${base}/api/public/${two.share}`)).json();
    assert.equal(first.titre, 'Feu feu-14-juillet');
    assert.equal(second.titre, 'Feu feu-15-aout');

    // fermer l'un laisse l'autre ouvert
    await fetch(`${base}/api/plans/feu-14-juillet/unpublish`, { method: 'POST', headers: auth });
    assert.equal((await fetch(`${base}/api/public/${one.share}`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/${two.share}`)).status, 200);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('un ancien lien http est renvoyé vers l’URL HTTPS publiée', async () => {
  const { base, close, server } = await start('https://plans.test');
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const res = await fetch(`${base}/p/abc`, { redirect: 'manual' });
    assert.equal(res.status, 308);
    assert.equal(res.headers.get('location'), 'https://plans.test/p/abc');
    const api = await fetch(`${base}/api/public/abc`, { redirect: 'manual' });
    assert.equal(api.headers.get('location'), 'https://plans.test/api/public/abc');
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('envoi, publication, lecture publique, révocation', async () => {
  const { base, close, server } = await start();
  try {
    // 1. sans jeton : refusé
    assert.equal((await fetch(`${base}/api/plans/p1`, { method: 'PUT', body: JSON.stringify(plan) })).status, 401);

    // 2. envoi authentifié
    const put = await fetch(`${base}/api/plans/p1`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(plan),
    });
    assert.equal(put.status, 200);
    const afterPut = await put.json();
    assert.equal(afterPut.id, 'p1');
    assert.equal(afterPut.published, false);
    assert.match(afterPut.share, /^[0-9a-f]{32}$/);

    // 3. pas encore publié : page et API publiques fermées
    assert.equal((await fetch(`${base}/api/public/${afterPut.share}`)).status, 404);
    assert.equal((await fetch(`${base}/p/${afterPut.share}`)).status, 404);

    // 4. publication : même jeton (un PDF déjà imprimé reste valable)
    const pub = await (await fetch(`${base}/api/plans/p1/publish`, { method: 'POST', headers: auth })).json();
    assert.equal(pub.published, true);
    assert.equal(pub.share, afterPut.share);
    assert.equal(pub.url, `http://127.0.0.1:${new URL(base).port}/p/${pub.share}`);

    // 5. page terrain servie, plan public expurgé des champs internes
    const page = await fetch(`${base}/p/${pub.share}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const shared = await (await fetch(`${base}/api/public/${pub.share}`)).json();
    assert.equal(shared.elements.length, 2);
    assert.equal(shared.elements[0].ref, undefined);
    assert.equal(shared.elements[0].ds, 30);
    assert.deepEqual(shared.elements[1].ring, plan.elements[1].ring);

    // 6. mise à jour du plan : la copie publiée suit
    await fetch(`${base}/api/plans/p1`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ ...plan, titre: 'Feu modifié' }),
    });
    assert.equal((await (await fetch(`${base}/api/public/${pub.share}`)).json()).titre, 'Feu modifié');

    // 7. nouveau jeton : l'ancien QR ne répond plus
    const rot = await (await fetch(`${base}/api/plans/p1/rotate`, { method: 'POST', headers: auth })).json();
    assert.notEqual(rot.share, pub.share);
    assert.equal((await fetch(`${base}/api/public/${pub.share}`)).status, 404);
    assert.equal((await fetch(`${base}/api/public/${rot.share}`)).status, 200);

    // 8. dépublication : accès terrain fermé
    await fetch(`${base}/api/plans/p1/unpublish`, { method: 'POST', headers: auth });
    assert.equal((await fetch(`${base}/api/public/${rot.share}`)).status, 404);

    // 9. plan invalide refusé
    const bad = await fetch(`${base}/api/plans/p2`, {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, elements: 'nope' }),
    });
    assert.equal(bad.status, 400);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   Authentification CarteV : identité vérifiée hors ligne, deux rôles
   (terrain = lecture + localisation, bureau = envoi des plans).

   CarteV est simulée : une paire Ed25519 locale signe les assertions, et un
   `fetch` de test répond à l'échange de jeton. Rien ne sort du processus.
   ───────────────────────────────────────────────────────────────────────── */

import { generateKeyPairSync, sign as nodeSign } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KEY_PEM = publicKey.export({ type: 'spki', format: 'pem' });

const TERRAIN = { id: 'plans-terrain', secret: 'secret-terrain' };
const BUREAU = { id: 'plans-bureau', secret: 'secret-bureau' };

/** Assertion signée comme le ferait CarteV (JSON canonique identique). */
function assertion({ sub, name, aud, expSeconds = 300 }) {
  const sort = (v) =>
    Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]))
      : v;
  const payload = {
    iss: 'https://cartev.test',
    aud,
    sub,
    name,
    scope: 'identity',
    iat: new Date().toISOString(),
    exp: new Date(Date.now() + expSeconds * 1000).toISOString(),
    jti: 'jti-test',
  };
  const signature = nodeSign(null, Buffer.from(JSON.stringify(sort(payload))), privateKey).toString('base64url');
  return { ...payload, signature };
}

/** CarteV factice : l'échange rend l'assertion préparée par le test. */
function fakeCartev(assertions) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(String(init.body ?? url));
    const doc = assertions.shift();
    if (!doc) return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    return { ok: true, status: 200, json: async () => ({ access_token: 'x', token_type: 'Bearer', expires_in: 300, assertion: doc }) };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

async function startWithCartev(assertions = []) {
  const fetchImpl = fakeCartev(assertions);
  const app = createApp({
    dbPath: ':memory:',
    adminToken: ADMIN,
    cartev: {
      baseUrl: 'https://cartev.test',
      redirectUri: 'https://plans.test/auth/carte/callback',
      clients: { terrain: TERRAIN, bureau: BUREAU },
      fetchImpl,
      publicKeyPem: KEY_PEM,
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${app.server.address().port}`, ...app };
}

/** Déroule start → callback en simulant la réponse de CarteV. */
async function login(base, role, next = '', doc) {
  const r1 = await fetch(`${base}/auth/carte/start?role=${role}&next=${encodeURIComponent(next)}`, { redirect: 'manual' });
  const authorize = new URL(r1.headers.get('location'));
  const state = authorize.searchParams.get('state');
  assert.ok(state, 'state présent dans l’URL d’autorisation');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');

  const r2 = await fetch(`${base}/auth/carte/callback?code=code-test&state=${state}`, { redirect: 'manual', headers: { cookie: '' } });
  assert.equal(r2.status, 302);
  return { location: r2.headers.get('location'), cookie: (r2.headers.get('set-cookie') ?? '').split(';')[0] };
}

test('CarteV : accès terrain accordé puis retiré, sans reconnexion', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-alice', name: 'Alice Martin', aud: TERRAIN.id }),
  ]);
  const { base, close, server } = app;
  try {
    await fetch(`${base}/api/plans/t1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    const pub = await (await fetch(`${base}/api/plans/t1/publish`, { method: 'POST', headers: auth })).json();

    // 1. sans session : la page renvoie vers CarteV, l'API explique où aller
    const anon = await fetch(`${base}/p/${pub.share}`, { redirect: 'manual' });
    assert.equal(anon.status, 302);
    // On passe par notre propre point d'entrée : le state et le PKCE y sont créés.
    assert.match(anon.headers.get('location'), /^\/auth\/carte\/start\?role=terrain&next=%2Fp%2F/);
    const api = await fetch(`${base}/api/public/${pub.share}`);
    assert.equal(api.status, 401);
    assert.match((await api.json()).login, /auth\/carte\/start/);

    // 2. connexion : session posée, mais la carte n'est pas encore inscrite
    const session = await login(base, 'terrain', `/p/${pub.share}`, null);
    assert.equal(session.location, `/p/${pub.share}`);
    assert.match(session.cookie, /^cartev=/);
    assert.equal((await fetch(`${base}/p/${pub.share}`, { headers: { cookie: session.cookie } })).status, 403);

    // 3. l'organisateur inscrit la carte (jeton d'API du poste de conception)
    const add = await fetch(`${base}/api/plans/t1/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'sub-alice', name: 'Alice Martin', role: 'terrain' }),
    });
    assert.equal(add.status, 201);
    const page = await fetch(`${base}/p/${pub.share}`, { headers: { cookie: session.cookie } });
    assert.equal(page.status, 200);
    const data = await fetch(`${base}/api/public/${pub.share}`, { headers: { cookie: session.cookie } });
    assert.equal(data.status, 200);
    assert.equal((await data.json()).titre, 'Feu du 14 juillet');

    // 4. retrait : l'accès tombe immédiatement, sans attendre l'expiration
    await fetch(`${base}/api/plans/t1/members/sub-alice`, { method: 'DELETE', headers: auth });
    const after = await fetch(`${base}/api/public/${pub.share}`, { headers: { cookie: session.cookie } });
    assert.equal(after.status, 403);
    assert.match((await after.json()).error, /non autorisé/);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('CarteV : assertion invalide ou périmée = refus', async () => {
  const expired = assertion({ sub: 'sub-x', name: 'X', aud: TERRAIN.id, expSeconds: -10 });
  const app = await startWithCartev([expired]);
  const { base, close, server } = app;
  try {
    const r1 = await fetch(`${base}/auth/carte/start?role=terrain`, { redirect: 'manual' });
    const state = new URL(r1.headers.get('location')).searchParams.get('state');
    const r2 = await fetch(`${base}/auth/carte/callback?code=c&state=${state}`, { redirect: 'manual' });
    assert.equal(r2.status, 403);
    assert.equal(r2.headers.get('set-cookie'), null);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('CarteV : le rôle bureau seul peut publier, et sur ses propres plans', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-bertrand', name: 'Bertrand', aud: BUREAU.id }),
  ]);
  const { base, close, server } = app;
  try {
    await fetch(`${base}/api/plans/b1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    await (await fetch(`${base}/api/plans/b2`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) })).json();
    const session = await login(base, 'bureau');

    // pas encore membre : refusé
    const denied = await fetch(`${base}/api/plans/b1/publish`, { method: 'POST', headers: { cookie: session.cookie } });
    assert.equal(denied.status, 403);

    // inscrit sur b1 seulement
    await fetch(`${base}/api/plans/b1/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'sub-bertrand', name: 'Bertrand', role: 'bureau' }),
    });
    const ok = await fetch(`${base}/api/plans/b1/publish`, { method: 'POST', headers: { cookie: session.cookie } });
    assert.equal(ok.status, 200);
    const other = await fetch(`${base}/api/plans/b2/publish`, { method: 'POST', headers: { cookie: session.cookie } });
    assert.equal(other.status, 403);

    // une session terrain ne suffit pas pour publier
    const terrainCall = await fetch(`${base}/api/plans/b1/publish`, { method: 'POST' });
    assert.equal(terrainCall.status, 401);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('CarteV : le terrain est prévenu en temps réel quand une version est publiée', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-alice', name: 'Alice Martin', aud: TERRAIN.id }),
  ]);
  const { base, close, server } = app;
  const abort = new AbortController();
  try {
    await fetch(`${base}/api/plans/s1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    const pub = await (await fetch(`${base}/api/plans/s1/publish`, { method: 'POST', headers: auth })).json();
    await fetch(`${base}/api/plans/s1/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'sub-alice', name: 'Alice Martin', role: 'terrain' }),
    });
    const session = await login(base, 'terrain', `/p/${pub.share}`);

    const stream = await fetch(`${base}/api/public/${pub.share}/stream`, {
      headers: { cookie: session.cookie },
      signal: abort.signal,
    });
    assert.equal(stream.status, 200);
    assert.match(stream.headers.get('content-type'), /text\/event-stream/);

    // Une republication doit arriver sur le flux.
    const reader = stream.body.getReader();
    await fetch(`${base}/api/plans/s1/publish`, { method: 'POST', headers: auth });
    const received = await Promise.race([
      (async () => {
        let buffer = '';
        while (!buffer.includes('updatedAt')) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += new TextDecoder().decode(value);
        }
        return buffer;
      })(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('flux silencieux')), 3000)),
    ]);
    assert.match(received, /"updatedAt"/);
  } finally {
    abort.abort();
    close();
    await new Promise((r) => server.close(r));
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   Salons d'inscription et cartes autorisées
   ───────────────────────────────────────────────────────────────────────── */

test('salon : inscription automatique, fermeture, expiration', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-alice', name: 'Alice Martin', aud: TERRAIN.id }),
  ]);
  const { base, close, server, db } = app;
  try {
    await fetch(`${base}/api/plans/r1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    const pub = await (await fetch(`${base}/api/plans/r1/publish`, { method: 'POST', headers: auth })).json();

    // salon fermé par défaut
    assert.deepEqual(
      await (await fetch(`${base}/api/plans/r1/room`, { headers: auth })).json(),
      { open: false }
    );

    // ouverture
    const room = await (await fetch(`${base}/api/plans/r1/room`, { method: 'POST', headers: auth })).json();
    assert.equal(room.open, true);
    assert.match(room.url, /\/r\/[0-9a-f]+$/);

    // la page du salon renvoie vers CarteV sans session
    const anon = await fetch(`${base}/r/${room.id}`, { redirect: 'manual' });
    assert.equal(anon.status, 302);
    assert.match(anon.headers.get('location'), /auth\/carte\/start\?role=terrain/);

    // carte authentifiée : inscription immédiate
    const session = await login(base, 'terrain');
    const joined = await fetch(`${base}/r/${room.id}`, { headers: { cookie: session.cookie } });
    assert.equal(joined.status, 200);
    assert.match(await joined.text(), /Carte inscrite/);

    // elle est membre : le plan s'ouvre, et l'arrivée apparaît dans le salon
    assert.equal((await fetch(`${base}/api/public/${pub.share}`, { headers: { cookie: session.cookie } })).status, 200);
    const state = await (await fetch(`${base}/api/plans/r1/room`, { headers: auth })).json();
    assert.equal(state.open, true);
    assert.equal(state.arrivals[0].name, 'Alice Martin');

    // revisiter le salon ne duplique pas l'arrivée
    await fetch(`${base}/r/${room.id}`, { headers: { cookie: session.cookie } });
    const again = await (await fetch(`${base}/api/plans/r1/room`, { headers: auth })).json();
    assert.equal(again.arrivals.length, 1);

    // fermeture : le QR du salon ne sert plus à rien
    await fetch(`${base}/api/plans/r1/room`, { method: 'DELETE', headers: auth });
    const closed = await fetch(`${base}/r/${room.id}`, { headers: { cookie: session.cookie } });
    assert.equal(closed.status, 410);

    // expiration : un salon oublié s'éteint tout seul
    const room2 = await (await fetch(`${base}/api/plans/r1/room`, { method: 'POST', headers: auth })).json();
    db.prepare('UPDATE rooms SET exp = ? WHERE id = ?').run(Date.now() - 1000, room2.id);
    assert.equal((await fetch(`${base}/r/${room2.id}`, { headers: { cookie: session.cookie } })).status, 410);
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('cartes : ajout manuel par lien, journal, dernier accès', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-alice', name: 'Alice Martin', aud: TERRAIN.id }),
  ]);
  const { base, close, server } = app;
  try {
    await fetch(`${base}/api/plans/c1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    await fetch(`${base}/api/plans/c2`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ ...plan, titre: 'Feu du 15 août' }) });
    const pubC1 = await (await fetch(`${base}/api/plans/c1/publish`, { method: 'POST', headers: auth })).json();
    await fetch(`${base}/api/plans/c2/publish`, { method: 'POST', headers: auth });

    // ajout manuel en collant le lien de carte CarteV : le sub est extrait
    const add = await fetch(`${base}/api/plans/c1/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'https://card.planete-pyro.test/c/abc123XYZ', name: 'Bertrand', role: 'terrain' }),
    });
    assert.equal(add.status, 201);
    assert.equal((await add.json()).sub, 'abc123XYZ');

    // même carte sur un second plan, rôle différent
    await fetch(`${base}/api/plans/c2/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'abc123XYZ', name: 'Bertrand', role: 'bureau' }),
    });

    // /api/cards agrège : un compte, deux plans, deux rôles
    const cards = await (await fetch(`${base}/api/cards`, { headers: auth })).json();
    assert.equal(cards.length, 1);
    assert.deepEqual(cards[0].roles.sort(), ['bureau', 'terrain']);
    assert.equal(cards[0].plans.length, 2);
    assert.ok(cards[0].plans.some((p) => p.titre === 'Feu du 15 août'));

    // journal : ajouts tracés, et « vu le » renseigné après un vrai accès
    const session = await login(base, 'terrain');
    const before = await (await fetch(`${base}/api/plans/c1/events`, { headers: auth })).json();
    assert.ok(before.some((e) => e.action === 'added'));

    // retire puis remet la carte d'Alice pour ouvrir le plan
    await fetch(`${base}/api/plans/c1/members`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'sub-alice', name: 'Alice Martin', role: 'terrain' }),
    });
    await fetch(`${base}/p/${pubC1.share}`, { headers: { cookie: session.cookie } });
    const members = await (await fetch(`${base}/api/plans/c1/members`, { headers: auth })).json();
    const alice = members.find((m) => m.sub === 'sub-alice');
    assert.ok(alice.last_seen, 'last_seen renseigné après ouverture');
    const events = await (await fetch(`${base}/api/plans/c1/events`, { headers: auth })).json();
    assert.ok(events.some((e) => e.action === 'opened' && e.name === 'Alice Martin'));

    // retrait : journalisé aussi
    await fetch(`${base}/api/plans/c1/members/abc123XYZ`, { method: 'DELETE', headers: auth });
    const after = await (await fetch(`${base}/api/plans/c1/events`, { headers: auth })).json();
    assert.ok(after.some((e) => e.action === 'removed' && e.sub === 'abc123XYZ'));
    // Le retrait porte sur UN plan : la carte reste inscrite sur l'autre.
    const rest = await (await fetch(`${base}/api/cards`, { headers: auth })).json();
    const still = rest.find((c) => c.sub === 'abc123XYZ');
    assert.equal(still.plans.length, 1);
    assert.equal(still.plans[0].id, 'c2');
    assert.ok(rest.some((c) => c.sub === 'sub-alice'));
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});

test('carte non inscrite : la page propose le salon quand il est ouvert', async () => {
  const app = await startWithCartev([
    assertion({ sub: 'sub-alice', name: 'Alice Martin', aud: TERRAIN.id }),
  ]);
  const { base, close, server } = app;
  try {
    await fetch(`${base}/api/plans/k1`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(plan) });
    const pub = await (await fetch(`${base}/api/plans/k1/publish`, { method: 'POST', headers: auth })).json();
    const session = await login(base, 'terrain');

    // sans salon : refus, pas de bouton
    const denied = await fetch(`${base}/p/${pub.share}`, { headers: { cookie: session.cookie } });
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /M’inscrire/);

    // avec salon ouvert : le bouton apparaît
    const room = await (await fetch(`${base}/api/plans/k1/room`, { method: 'POST', headers: auth })).json();
    const again = await fetch(`${base}/p/${pub.share}`, { headers: { cookie: session.cookie } });
    assert.equal(again.status, 403);
    assert.match(await again.text(), new RegExp(`/r/${room.id}`));
  } finally {
    close();
    await new Promise((r) => server.close(r));
  }
});
