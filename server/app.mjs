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

export function createApp({ dbPath = ':memory:', adminToken = '', publicUrl = '', pagePath = PAGE } = {}) {
  const db = new DatabaseSync(dbPath);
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

    'PUT /api/plans/:id': async (req, res, { id }) => {
      const plan = JSON.parse(await readBody(req));
      if (!validPlan(plan)) return json(res, 400, { error: 'plan invalide' });
      const now = Date.now();
      const row = q.get.get(id);
      if (row) q.update.run(JSON.stringify(plan), now, id);
      else q.insert.run(id, newShare(), 0, JSON.stringify(plan), now);
      json(res, 200, shape(q.get.get(id), req));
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
      json(res, 200, shape(q.get.get(id), req));
    },

    'POST /api/plans/:id/unpublish': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      q.publish.run(0, Date.now(), id);
      json(res, 200, shape(q.get.get(id), req));
    },

    'POST /api/plans/:id/rotate': async (req, res, { id }) => {
      if (!q.get.get(id)) return json(res, 404, { error: 'plan inconnu' });
      q.share.run(newShare(), Date.now(), id);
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

    'GET /api/public/:share': async (req, res, { share }) => {
      const row = q.byShare.get(share);
      if (!row || row.published !== 1) return json(res, 404, { error: 'plan non publié' });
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
        path === '/healthz' || path.startsWith('/p/') || path.startsWith('/api/public/');
      if (!isPublic && !tokenOf(req)) return json(res, 401, { error: 'jeton invalide' });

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
      await routes[key](req, res, params);
    } catch (err) {
      if (err?.status === 413) return json(res, 413, { error: 'plan trop volumineux' });
      const bad = err instanceof SyntaxError;
      if (!bad) console.error('[planete]', err);
      json(res, bad ? 400 : 500, { error: bad ? 'JSON illisible' : 'erreur serveur' });
    }
  };

  return { server: createServer(handler), handler, db, close: () => db.close() };
}
