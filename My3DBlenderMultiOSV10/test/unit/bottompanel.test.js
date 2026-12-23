// Every screen has a panel at the bottom: as the program comes, from an older file, and after the user took it away.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bottomCuts, ensureBottom, leaves, quadOf } from '../../src/core/areas.js';
import { WORKSPACES } from '../../src/ui/layouts.js';
import { createWorkspaces } from '../../src/ui/workspaces.js';

const main = (tree) => (tree.split === 'h' ? tree.a : tree);
const editors = (tree) => leaves(tree).map((n) => n.editor);

test('every workspace comes with a panel at the bottom', () => {
  for (const w of WORKSPACES) { const tree = w.make(); assert.ok(bottomCuts(main(tree)).length, w.id); assert.equal(ensureBottom(tree), false, w.id); }
});
test('a screen without one gets the timeline, and its areas stay the same objects', () => {
  const view = { editor: 'view3d' };
  const tree = { split: 'h', ratio: 0.8, a: view, b: { editor: 'outliner' } };
  assert.equal(ensureBottom(tree), true);
  assert.equal(tree.a.a, view);
  assert.deepEqual(editors(tree), ['view3d', 'timeline', 'outliner']);
  assert.ok(!tree.a.bottomCollapsed);
  assert.equal(ensureBottom(tree), false, 'once');
  const one = { editor: 'image' };
  ensureBottom(one, true);
  assert.deepEqual([editors(one), one.bottomCollapsed], [['image', 'timeline'], true]);
  const four = { split: 'h', ratio: 0.8, a: { editor: 'view3d' }, b: { editor: 'outliner' } };
  quadOf(four.a);
  ensureBottom(four);
  assert.ok(four.a.a.quad && four.a.b.editor === 'timeline', 'four views stay one thing');
});
test('a file saved before gets it too, a changed bottom stays as it is', () => {
  const spaces = createWorkspaces();
  const old = { split: 'h', ratio: 0.8, a: { editor: 'view3d' }, b: { editor: 'outliner' } };
  const own = { split: 'v', ratio: 0.5, bottomCollapsed: true, a: { editor: 'view3d' }, b: { editor: 'console' } };
  assert.ok(spaces.restore({ list: [{ id: 'modeling', kind: 'modeling', screens: [old] }, { id: 'layout', kind: 'layout', screens: [own] }] }, ['view3d', 'outliner', 'console', 'timeline']));
  assert.deepEqual(editors(spaces.tree(spaces.byId('modeling'))), ['view3d', 'timeline', 'outliner']);
  assert.deepEqual(spaces.tree(spaces.byId('layout')), own);
});
