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
