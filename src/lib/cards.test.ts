/** Cartes CarteV : extraction de l'identifiant et libellés de temps. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, cardSub } from './cards-model.ts';

test('cardSub : accepte le sub seul ou un lien de carte', () => {
  assert.equal(cardSub('bpN4B4RYjCQRREDpRHSfHw'), 'bpN4B4RYjCQRREDpRHSfHw');
  assert.equal(cardSub('  bpN4B4RY  '), 'bpN4B4RY');
  assert.equal(cardSub('https://card.planete-pyro.com/c/bpN4B4RYjCQ'), 'bpN4B4RYjCQ');
  assert.equal(cardSub('http://127.0.0.1:8000/c/abc123/'), 'abc123');
  assert.equal(cardSub(''), '');
});

test('cardSub : ne confond pas un autre chemin avec une carte', () => {
  // un lien de plan n'est pas un lien de carte
  assert.equal(cardSub('https://plans.example/p/8603e73b'), 'https://plans.example/p/8603e73b');
});

test('ago : libellés courts et stables', () => {
  const now = Date.now();
  assert.equal(ago(null), 'jamais');
  assert.equal(ago(now - 5_000), "à l'instant");
  assert.equal(ago(now - 125_000), 'il y a 2 min');
  assert.equal(ago(now - 3 * 3600_000), 'il y a 3 h');
  assert.match(ago(now - 40 * 24 * 3600_000), /\d{2}\/\d{2}\/\d{4}/);
});
