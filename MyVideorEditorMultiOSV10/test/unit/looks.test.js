// Looks, effects and transitions: every one has a category, a drawing recipe and a name of its own.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFECTS, EXTRA_EFFECTS, FILTERS, filterById, transitionById, TRANSITIONS } from '../../src/domain/presets.js';
import { EFFECT_CATEGORIES, LOOK_CATEGORIES, TRANSITION_CATEGORIES } from '../../src/domain/presets-looks.js';
import { fragmentOf, MORE_SHADERS } from '../../src/render/effects-more.js';
import { TRANSITION_FAMILIES } from '../../src/render/transitions-more.js';

test('looks, effects and transitions stand in categories, with ids and names of their own', () => {
  for (const [what, list, cats] of [['looks', FILTERS, LOOK_CATEGORIES], ['effects', EFFECTS, EFFECT_CATEGORIES], ['transitions', TRANSITIONS, TRANSITION_CATEGORIES]]) {
    const ids = new Set(cats.map((c) => c.id));
    for (const key of ['id', 'ko', 'en']) assert.equal(new Set(list.map((x) => x[key])).size, list.length, `${what}: ${key} twice: ${list.map((x) => x[key]).filter((v, i, all) => all.indexOf(v) !== i)}`);
    for (const x of list) assert.ok(ids.has(x.cat), `${what} ${x.id}: ${x.cat}`);
    for (const c of cats) assert.ok(list.some((x) => x.cat === c.id), `${what}: nothing in ${c.id}`);
  }
});

test('every added effect has a shader and every added transition a family', () => {
  assert.deepEqual([...MORE_SHADERS].sort(), [...EXTRA_EFFECTS].sort());
  for (const id of MORE_SHADERS) assert.match(fragmentOf(id), /return/);
  const used = new Set(TRANSITIONS.map((tr) => tr.fam).filter(Boolean));
  assert.deepEqual([...used].sort(), [...TRANSITION_FAMILIES].sort());
});

test('an unknown look or transition falls back to the first', () => {
  assert.equal(filterById('?'), FILTERS[0]);
  assert.equal(transitionById('?'), TRANSITIONS[0]);
});
