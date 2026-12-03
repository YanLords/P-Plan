/**
 * Backend de publication des plans (VPS) — Node natif, aucune dépendance.
 * Deux accès distincts :
 *  - jeton d'API (env ADMIN_TOKEN) : l'application de conception envoie et publie les plans ;
 *  - jeton de partage (une valeur aléatoire par plan) : le QR code ouvre une copie en lecture seule.
 */
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createCartevAuth } from './auth.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, 'public', 'index.html');
const MAX_BODY = 8 * 1024 * 1024;

const json = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...CORS,
  });
  res.end(data);
};

/** L'application (webview Tauri) appelle ce serveur depuis une autre origine ; l'accès reste gardé par jeton. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, PUT, POST, OPTIONS',
  'access-control-max-age': '600',
};

function bearer(req) {
  const h = String(req.headers.authorization ?? '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

/** Les jetons sont stockés hachés : la base ne contient aucun secret utilisable. */
const hashOf = (token) => createHash('sha256').update(token).digest('hex');

/** URL publique du QR : dérivée de la requête quand PUBLIC_URL n'est pas configurée. */
function shareUrl(req, share, publicUrl) {
  const base = publicUrl || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  return `${String(base).replace(/\/+$/, '')}/p/${share}`;
}

/** Copie terrain : uniquement ce que la page mobile dessine (rien d'autre ne sort du serveur). */
function publicPlan(p) {
  const elements = (Array.isArray(p.elements) ? p.elements : []).map((e) => {
    const el = { id: String(e.id), kind: String(e.kind), label: String(e.label ?? ''), lat: Number(e.lat), lng: Number(e.lng) };
    if (Array.isArray(e.ring)) el.ring = e.ring.map(([la, ln]) => [Number(la), Number(ln)]);
    if (typeof e.color === 'string') el.color = e.color;
    if (typeof e.notes === 'string' && e.notes) el.notes = e.notes;
    if (Number.isFinite(e.ds)) el.ds = Number(e.ds);
    return el;
  });
  return {
    titre: String(p.titre ?? ''),
    site: String(p.site ?? ''),
    date: String(p.date ?? ''),
    center: Array.isArray(p.center) ? p.center.map(Number) : elements.length ? [elements[0].lat, elements[0].lng] : [46.6, 2.4],
    zoom: Number.isFinite(p.zoom) ? Number(p.zoom) : 16,
    base: p.base === 'sat' ? 'sat' : 'osm',
    elements,
  };
}

/** Un plan reçu est-il exploitable ? (validation à la frontière de confiance) */
function validPlan(p) {
  if (!p || typeof p !== 'object' || p.version !== 1) return false;
  if (!Array.isArray(p.elements) || p.elements.length > 5000) return false;
  return p.elements.every(
    (e) => e && typeof e === 'object' && Number.isFinite(e.lat) && Number.isFinite(e.lng) && typeof e.kind === 'string'
  );
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('trop volumineux'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createApp({
  dbPath = ':memory:',
  adminToken = '',
  publicUrl = '',
  pagePath = PAGE,
  cartev = {},
} = {}) {
  const db = new DatabaseSync(dbPath);

  /*
   * Authentification CarteV (facultative) : deux applications déclarées côté
   * CarteV — « terrain » (lecture seule + localisation) et « bureau » (envoi
   * des plans en temps réel). Sans configuration, le comportement historique
   * est conservé (lien de partage seul), ce qui permet une bascule progressive.
   */
  const auth = createCartevAuth({
    db,
    baseUrl: cartev.baseUrl ?? process.env.CARTEV_BASE ?? '',
    redirectUri: cartev.redirectUri ?? process.env.CARTEV_REDIRECT ?? '',
    clients: cartev.clients ?? {
      terrain: {
        id: process.env.CARTEV_TERRAIN_ID ?? '',
        secret: process.env.CARTEV_TERRAIN_SECRET ?? '',
      },
      bureau: {
        id: process.env.CARTEV_BUREAU_ID ?? '',
        secret: process.env.CARTEV_BUREAU_SECRET ?? '',
      },
    },
    fetchImpl: cartev.fetchImpl ?? cartev.fetch ?? fetch,
    publicKeyPem: cartev.publicKeyPem ?? '',
  });

  /* Abonnés au flux temps réel d'un plan (SSE), par lien de partage. */
  const streams = new Map();
  let heartbeat = null;
  const notifyPlan = (share) => {
    for (const res of streams.get(share) ?? []) {
      try {
        res.write(`data: ${JSON.stringify({ updatedAt: Date.now() })}\n\n`);
      } catch {
        /* le client est parti : on le retirera à sa déconnexion */
      }
    }
  };
  db.exec(`CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    share TEXT NOT NULL UNIQUE,
    published INTEGER NOT NULL DEFAULT 0,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`);

  // plage d'activation (facultative) : ajoutée après coup, on migre les bases existantes
  const columns = db.prepare('PRAGMA table_info(plans)').all().map((c) => c.name);
  if (!columns.includes('active_from')) db.exec('ALTER TABLE plans ADD COLUMN active_from INTEGER');
  if (!columns.includes('active_to')) db.exec('ALTER TABLE plans ADD COLUMN active_to INTEGER');

  // jetons d'API : un par poste, révocables séparément, stockés hachés
  db.exec(`CREATE TABLE IF NOT EXISTS tokens (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    last_used INTEGER
  )`);

  const newToken = () => randomBytes(24).toString('hex');

  // amorçage : ADMIN_TOKEN ne sert qu'à créer le premier jeton d'une base vide
  if (adminToken && db.prepare('SELECT COUNT(*) AS n FROM tokens').get().n === 0) {
    db.prepare('INSERT INTO tokens (id, label, hash, created_at) VALUES (?, ?, ?, ?)').run(
      randomBytes(6).toString('hex'),
      'Jeton initial (ADMIN_TOKEN)',
      hashOf(adminToken),
      Date.now()
    );
  }

  const tq = {
    all: db.prepare('SELECT id, label, created_at, revoked, last_used FROM tokens ORDER BY created_at'),
    byHash: db.prepare('SELECT id FROM tokens WHERE hash = ? AND revoked = 0'),
    one: db.prepare('SELECT id, label, created_at, revoked, last_used FROM tokens WHERE id = ?'),
    insert: db.prepare('INSERT INTO tokens (id, label, hash, created_at) VALUES (?, ?, ?, ?)'),
    revoke: db.prepare('UPDATE tokens SET revoked = 1 WHERE id = ?'),
    touch: db.prepare('UPDATE tokens SET last_used = ? WHERE id = ?'),
    active: db.prepare('SELECT COUNT(*) AS n FROM tokens WHERE revoked = 0'),
  };

  /** Jeton présenté : on compare des empreintes, jamais les jetons eux-mêmes. */
  function tokenOf(req) {
    const given = bearer(req);
    if (!given) return null;
    const row = tq.byHash.get(hashOf(given));
    if (row) tq.touch.run(Date.now(), row.id);
    return row ?? null;
  }

  const tokenShape = (r) => ({
    id: r.id,
    label: r.label,
    created: r.created_at,
    lastUsed: r.last_used,
    revoked: r.revoked === 1,
  });
  const q = {
    get: db.prepare('SELECT * FROM plans WHERE id = ?'),
    byShare: db.prepare('SELECT * FROM plans WHERE share = ?'),
    insert: db.prepare('INSERT INTO plans (id, share, published, json, updated_at) VALUES (?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE plans SET json = ?, updated_at = ? WHERE id = ?'),
    publish: db.prepare('UPDATE plans SET published = ?, updated_at = ? WHERE id = ?'),
    share: db.prepare('UPDATE plans SET share = ?, updated_at = ? WHERE id = ?'),
    window: db.prepare('UPDATE plans SET active_from = ?, active_to = ?, updated_at = ? WHERE id = ?'),
  };

  /** Plage facultative : sans bornes, le lien reste actif tant qu'il est publié. */
  const withinWindow = (row) => {
    const now = Date.now();
    return (row.active_from === null || now >= row.active_from) && (row.active_to === null || now <= row.active_to);
  };

  /** Bornes demandées : absentes (null), ou horodatages valides avec début avant fin. */
  function parseWindow(body) {
    const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    const from = num(body?.from);
    const to = num(body?.to);
    if (Number.isNaN(from) || Number.isNaN(to)) return { error: 'bornes invalides' };
    if (from !== null && to !== null && from >= to) return { error: 'la fin doit suivre le début' };
    return { from, to };
  }

  const escapeHtml = (v) =>
    String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** Page « pas d'accès » : on explique qui est connecté et quoi faire. */
  const deniedPage = (name) => `<!doctype html><meta charset="utf-8">
<title>Plan non accessible</title>
<body style="font-family:system-ui;padding:32px;max-width:34rem;margin:auto;line-height:1.5">
<h1 style="font-size:1.15rem;margin:0 0 12px">Ce plan n'est pas accessible</h1>
<p>La carte de <strong>${escapeHtml(name)}</strong> n'est pas inscrite sur ce plan.</p>
<p>Demandez à l'organisateur de vous ajouter, puis rechargez cette page.</p>
</body>`;

  /**
   * Accès terrain. Sans configuration CarteV, l'ancien comportement (lien de
   * partage seul) est conservé ; dès qu'elle est active, il faut une session
   * « terrain » ET l'appartenance au plan.
   */
  const loginFor = (share) =>
    `/auth/carte/start?role=terrain&next=${encodeURIComponent(`/p/${share}`)}`;

  function terrainGate(req, res, row, { html = false } = {}) {
    if (!auth.enabled) return true;
    const s = auth.session(req);
    if (!s) {
      if (html) {
        res.writeHead(302, { location: loginFor(row.share) });
        res.end();
      } else {
        json(res, 401, { error: 'authentification requise', login: loginFor(row.share) });
      }
      return false;
    }
    if (s.role !== 'terrain' || !auth.membership.has(row.id, s.sub, 'terrain')) {
      if (html) {
        res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(deniedPage(s.name));
      } else {
        json(res, 403, { error: 'non autorisé sur ce plan', name: s.name });
      }
      return false;
    }
    return true;
  }

  const shape = (row, req) => ({
    id: row.id,
    share: row.share,
    url: shareUrl(req, row.share, publicUrl),
    published: row.published === 1,
    from: row.active_from === null ? null : row.active_from,
    to: row.active_to === null ? null : row.active_to,
  });

  const newShare = () => randomBytes(16).toString('hex');

  const routes = {
    'GET /healthz': async (req, res) => json(res, 200, { ok: true, version: 1 }),

    /* ── Authentification CarteV ─────────────────────────────────────── */

    'GET /auth/carte/start': async (req, res) => {
      if (!auth.enabled) return json(res, 503, { error: 'authentification CarteV non configurée' });
      const url = new URL(req.url ?? '/', 'http://localhost');
      const role = url.searchParams.get('role') === 'bureau' ? 'bureau' : 'terrain';
      const next = url.searchParams.get('next') ?? '';
      try {
        res.writeHead(302, { location: auth.startUrl({ role, next: next.startsWith('/') ? next : '' }) });
        res.end();
      } catch {
        json(res, 400, { error: 'rôle inconnu' });
      }
    },

    'GET /auth/carte/callback': async (req, res) => auth.handleCallback(req, res),

    'POST /auth/carte/logout': async (req, res) => auth.logout(req, res),

    'GET /api/me': async (req, res) => {
      const s = auth.session(req);
      if (!s) return json(res, 401, { error: 'non connecté' });
      json(res, 200, { sub: s.sub, name: s.name, role: s.role, exp: s.exp });
    },

    /* ── Ayants droit d'un plan (jeton d'API ou session bureau) ──────── */

    'GET /api/plans/:id/members': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      json(res, 200, auth.membership.list(id));
    },

    'POST /api/plans/:id/members': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      const raw = await readBody(req);
      const body = raw.trim() ? JSON.parse(raw) : {};
      const sub = String(body.sub ?? '').trim();
      const role = body.role === 'bureau' ? 'bureau' : 'terrain';
      const name = String(body.name ?? '').trim().slice(0, 80);
      if (!sub) return json(res, 400, { error: 'sub manquant' });
      auth.membership.add(id, sub, name, role);
      json(res, 201, { plan: id, sub, name, role });
    },

    'DELETE /api/plans/:id/members/:sub': async (req, res, { id, sub }) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const role = url.searchParams.get('role');
      for (const r of role ? [role] : ['terrain', 'bureau']) auth.membership.remove(id, sub, r);
      json(res, 200, { plan: id, sub, removed: true });
    },

    'PUT /api/plans/:id': async (req, res, { id }) => {
      const plan = JSON.parse(await readBody(req));
      if (!validPlan(plan)) return json(res, 400, { error: 'plan invalide' });
      const now = Date.now();
      const row = q.get.get(id);
      if (row) q.update.run(JSON.stringify(plan), now, id);
      else q.insert.run(id, newShare(), 0, JSON.stringify(plan), now);
      const fresh = q.get.get(id);
      if (fresh.published === 1) notifyPlan(fresh.share);
      json(res, 200, shape(fresh, req));
    },

    'POST /api/plans/:id/publish': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      const raw = await readBody(req);
      const body = raw.trim() ? JSON.parse(raw) : {};
      const win = parseWindow(body);
      if (win.error) return json(res, 400, { error: win.error });
      const now = Date.now();
      q.publish.run(1, now, id);
      q.window.run(win.from, win.to, now, id);
      notifyPlan(q.get.get(id).share);
      json(res, 200, shape(q.get.get(id), req));
    },

    'POST /api/plans/:id/unpublish': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      q.publish.run(0, Date.now(), id);
      notifyPlan(q.get.get(id).share);
      json(res, 200, shape(q.get.get(id), req));
    },

    'POST /api/plans/:id/rotate': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      q.share.run(newShare(), Date.now(), id);
      notifyPlan(q.get.get(id).share);
      json(res, 200, shape(q.get.get(id), req));
    },

    'GET /api/tokens': async (req, res) => json(res, 200, tq.all.all().map(tokenShape)),

    // le jeton en clair n'est renvoyé qu'ici, une seule fois
    'POST /api/tokens': async (req, res) => {
      const raw = await readBody(req);
      const body = raw.trim() ? JSON.parse(raw) : {};
      const label = String(body.label ?? '').trim().slice(0, 60) || 'Poste sans nom';
      const token = newToken();
      const id = randomBytes(6).toString('hex');
      tq.insert.run(id, label, hashOf(token), Date.now());
      json(res, 201, { ...tokenShape(tq.one.get(id)), token });
    },

    'DELETE /api/tokens/:id': async (req, res, { id }) => {
      if (!tq.one.get(id)) return json(res, 404, { error: 'jeton inconnu' });
      const active = tq.active.get().n;
      const row = tq.one.get(id);
      if (row.revoked !== 1 && active <= 1) return json(res, 409, { error: 'dernier jeton actif' });
      tq.revoke.run(id);
      json(res, 200, tokenShape(tq.one.get(id)));
    },

    /* Le terrain reçoit un signal dès qu'une nouvelle version est publiée. */
    'GET /api/public/:share/stream': async (req, res, { share }) => {
      const row = q.byShare.get(share);
      if (!row || row.published !== 1) return json(res, 404, { error: 'plan non publié' });
      if (!terrainGate(req, res, row)) return;
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      if (!streams.has(share)) streams.set(share, new Set());
      streams.get(share).add(res);
      if (!heartbeat) {
        heartbeat = setInterval(() => {
          for (const set of streams.values()) for (const client of set) client.write(': ping\n\n');
        }, 25_000);
        heartbeat.unref?.();
      }
      req.on('close', () => {
        streams.get(share)?.delete(res);
        if (!streams.get(share)?.size) streams.delete(share);
      });
    },

    'GET /api/public/:share': async (req, res, { share }) => {
      const row = q.byShare.get(share);
      if (!row || row.published !== 1) return json(res, 404, { error: 'plan non publié' });
      if (!terrainGate(req, res, row)) return;
      if (!withinWindow(row))
        return json(res, 403, {
          error: 'hors plage',
          from: row.active_from,
          to: row.active_to,
        });
      json(res, 200, publicPlan(JSON.parse(row.json)));
    },

    'GET /p/:share': async (req, res, { share }) => {
      const row = q.byShare.get(share);
      if (!row || row.published !== 1) return json(res, 404, { error: 'plan non publié' });
      if (!terrainGate(req, res, row, { html: true })) return;
      const html = await readFile(pagePath);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });res.end(html);
    },
  };

  const handler = async (req, res) => {
    if (process.env.LOG_REQUESTS === '1') {
      const t0 = Date.now();
      res.on('finish', () =>
        console.log(`${req.method} ${req.url} → ${res.statusCode} ${Date.now() - t0}ms (${req.socket.remoteAddress})`)
      );
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';

      // un ancien lien ou QR en http est renvoyé vers l'URL HTTPS publiée (GPS exige une origine sûre)
      if (
        !req.socket.encrypted &&
        publicUrl.startsWith('https://') &&
        (path.startsWith('/p/') || path.startsWith('/api/public/'))
      ) {
        res.writeHead(308, { location: publicUrl.replace(/\/+$/, '') + req.url });
        return res.end();
      }

      if (req.method === 'OPTIONS') return json(res, 204, {});
      if (path === '/') return json(res, 200, { ok: true, service: 'planete-plan' });

      const isPublic =
        path === '/healthz' ||
        path === '/api/me' ||
        path.startsWith('/auth/carte/') ||
        path.startsWith('/p/') ||
        path.startsWith('/api/public/');
      const byToken = tokenOf(req);
      if (!isPublic && !byToken) {
        // Écriture authentifiée par carte : réservée au rôle « bureau ».
        const s = auth.session(req);
        if (!s || s.role !== 'bureau') {
          return json(res, 401, {
            error: 'jeton invalide',
            login: auth.enabled ? '/auth/carte/start?role=bureau' : undefined,
          });
        }
      }

      const key = Object.keys(routes).find((r) => {
        const [method, pattern] = r.split(' ');
        if (method !== req.method) return false;
        const parts = pattern.split('/');
        const got = path.split('/');
        return parts.length === got.length && parts.every((p, i) => p.startsWith(':') || p === got[i]);
      });
      if (!key) return json(res, 404, { error: 'introuvable' });

      const params = {};
      key
        .split(' ')[1]
        .split('/')
        .forEach((p, i) => {
          if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(path.split('/')[i]);
        });
      // Une session « bureau » n'agit que sur les plans où elle est inscrite.
      if (!isPublic && !byToken && params.id) {
        const s = auth.session(req);
        if (!q.get.get(params.id)) return json(res, 403, { error: 'création réservée au poste de conception' });
        if (!auth.membership.has(params.id, s.sub, 'bureau')) {
          return json(res, 403, { error: 'non autorisé sur ce plan', name: s.name });
        }
      }
      await routes[key](req, res, params);
    } catch (err) {
      if (err?.status === 413) return json(res, 413, { error: 'plan trop volumineux' });
      const bad = err instanceof SyntaxError;
      if (!bad) console.error('[planete]', err);
      json(res, bad ? 400 : 500, { error: bad ? 'JSON illisible' : 'erreur serveur' });
    }
  };

  return {
    server: createServer(handler),
    handler,
    db,
    auth,
    notifyPlan,
    close: () => {
      if (heartbeat) clearInterval(heartbeat);
      for (const set of streams.values()) for (const client of set) client.end?.();
      streams.clear();
      db.close();
    },
  };
}
