import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentOf } from './publish.ts';
import { backendReady, normalizeUrl, sanitizeBackend, sanitizeSettings } from './settings-model.ts';
import { sanitizePlan } from './elements.ts';

test('URL du backend normalisée et validée', () => {
  assert.equal(normalizeUrl(' https://plans.test/ '), 'https://plans.test');
  assert.equal(sanitizeBackend({ url: 'https://plans.test//', token: ' abc ' }).token, 'abc');
  assert.equal(sanitizeBackend({ url: 'ftp://x' }).url, '');
  assert.equal(backendReady({ url: 'https://plans.test', token: 'k' }), true);
  assert.equal(backendReady({ url: 'https://plans.test', token: '' }), false);
  assert.equal(backendReady({ url: '', token: 'k' }), false);
});

test('réglages relus : backend conservé, valeurs invalides écartées', () => {
  const s = sanitizeSettings({ backend: { url: 'https://plans.test/', token: 'k' } });
  assert.deepEqual(s.backend, { url: 'https://plans.test', token: 'k' });
  assert.deepEqual(sanitizeSettings({}).backend, { url: '', token: '' });
  assert.deepEqual(sanitizeSettings({ backend: 'nope' }).backend, { url: '', token: '' });
});

test('état de publication du plan : conservé si complet, sinon écarté', () => {
  const keep = sanitizePlan({
    version: 1,
    titre: 'T',
    site: '',
    date: '2026-07-14',
    center: [48, 5],
    zoom: 16,
    base: 'osm',
    elements: [],
    remote: { id: 'p1', share: 'abc', url: 'https://plans.test/p/abc', published: true, from: 1000, to: 2000 },
  });
  assert.deepEqual(keep.remote, {
    id: 'p1',
    share: 'abc',
    url: 'https://plans.test/p/abc',
    published: true,
    from: 1000,
    to: 2000,
  });

  // bornes absentes ou invalides : plage sans limite
  assert.deepEqual(sanitizePlan({ ...keep, remote: { ...keep.remote!, from: 'hier' as never } }).remote?.from, null);

  const dropped = sanitizePlan({ ...keep, remote: { id: 'p1' } as never });
  assert.equal(dropped.remote, undefined);
});

test('un changement de publication ne compte pas comme un changement de plan', () => {
  const plan = {
    version: 1 as const,
    titre: 'T',
    site: '',
    date: '2026-07-14',
    center: [48, 5] as [number, number],
    zoom: 16,
    base: 'osm' as const,
    elements: [],
  };
  const before = contentOf(plan);
  const after = contentOf({
    ...plan,
    remote: { id: 'p1', share: 'abc', url: 'u', published: true, from: 1, to: 2 },
  });
  assert.equal(before, after);
});
