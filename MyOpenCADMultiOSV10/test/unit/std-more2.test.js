// The second set of common commands (src/wb/std-more2.js) that work without the window: the dependency graph,
// copying and pasting expressions, alignment by point pairs, variable sets, panel overlay settings, and menus.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { STD_MENUS } from '../../src/wb/std.js';
import { dependencyGraph, collectExpressions, applyExpressions, rigidFromPairs, varSetValue } from '../../src/wb/std-more2.js';
import { normalizeSettings } from '../../src/domain/settings.js';

before(async () => { await loadKernel(); });

const newDoc = (name = 'Test') => { const d = new CadDocument({ name }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const apply = (m, p) => [0, 1, 2].map((r) => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);

test('the dependency graph has one node per object, arrows to inputs and layers by depth', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const b = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 20 } });
  const cut = doc.addObject('part.cut', { props: { Base: a.name, Tool: b.name } });
  const g = dependencyGraph(doc);
  assert.equal(g.layers, 2);
  assert.match(g.dot, /^digraph G \{/);
  assert.ok(g.dot.includes(`"${cut.name}" -> "${a.name}"`));
  assert.ok(g.dot.includes(`"${cut.name}" -> "${b.name}"`));
  assert.equal((g.svg.match(/<rect x=/g) ?? []).length, 3);
  assert.equal((g.svg.match(/<line /g) ?? []).length, 2);
  assert.match(g.svg, /^<svg xmlns/);
});

test('expressions are collected and pasted onto objects of the same name', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const b = doc.addObject('part.box', {});
  doc.setExpression(b.name, 'Length', `${a.name}.Length * 2`);
  const all = collectExpressions(doc);
  assert.deepEqual(Object.keys(all), [b.name]);
  assert.equal(all[b.name].Length, `${a.name}.Length * 2`);
  assert.deepEqual(collectExpressions(doc, [a.name]), {});
  const r = applyExpressions(doc, { [a.name]: { Height: `${a.name}.Length + 1` }, Missing: { Length: '1' } });
  assert.equal(r.set, 1);
  assert.deepEqual(r.skipped, ['Missing']);
  await doc.recompute();
  near(doc.get(a.name).props.Height, 11);
  near(doc.get(b.name).props.Length, 20);
});

test('alignment by pairs: one pair moves, three pairs recover a turn and a move', () => {
  const m1 = rigidFromPairs([[1, 2, 3]], [[4, 6, 8]]);
  assert.deepEqual(apply(m1, [0, 0, 0]), [3, 4, 5]);
  const turn = (p) => [-p[1] + 10, p[0] - 5, p[2] + 2];
  const from = [[0, 0, 0], [5, 0, 0], [0, 3, 0], [1, 1, 4]];
  const m = rigidFromPairs(from, from.map(turn));
  for (const p of from) apply(m, p).forEach((v, i) => near(v, turn(p)[i]));
  assert.equal(rigidFromPairs([], []), null);
});

test('a variable set feeds expressions by name', async () => {
  const doc = newDoc();
  const vs = doc.addObject('app.varSet', { props: { Variables: [{ name: 'width', kind: 'length', value: 42 }, { name: 'on', kind: 'bool', value: 1 }, { name: 'tag', kind: 'string', value: 'A' }] } });
  assert.equal(varSetValue(vs, 'width'), 42);
  assert.equal(varSetValue(vs, 'on'), true);
  assert.equal(varSetValue(vs, 'tag'), 'A');
  assert.equal(varSetValue(vs, 'nope'), undefined);
  const b = doc.addObject('part.box', {});
  doc.setExpression(b.name, 'Length', `${vs.name}.width / 2`);
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(doc.get(b.name).props.Length, 21);
});

test('overlay and hidden toolbar settings are normalized', () => {
  const s = normalizeSettings({ overlay: { left: true, right: 'yes', mouseThrough: true, junk: true }, hiddenToolbars: ['std.right', 3, ''] });
  assert.deepEqual(s.overlay, { left: true, right: false, bottom: false, top: false, transparent: false, mouseThrough: true });
  assert.deepEqual(s.hiddenToolbars, ['std.right']);
  assert.deepEqual(normalizeSettings({}).overlay.left, false);
});

test('the new commands are registered and placed in menus', () => {
  const ids = ['view.alignToSelection', 'view.demoMode', 'view.toolbars', 'std.paramEditor', 'dock.overlay.left', 'dock.overlay.right', 'dock.overlay.bottom', 'dock.overlay.top', 'dock.overlayAll', 'dock.overlayToggle', 'dock.transparent', 'dock.transparentAll', 'dock.mouseThrough', 'tools.exportDepGraph', 'expr.copySelected', 'expr.copyAll', 'expr.paste', 'expr.export', 'expr.import', 'std.mergeProject', 'macro.openFolder', 'macro.recent', 'help.whatsThis', 'window.documents', 'window.manage', 'tools.align', 'std.varSet'];
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of [...STD_MENUS.before, ...STD_MENUS.after]) walk(m.items);
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c, `${id} registered`);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, `${id}: labels and tips`);
    assert.ok(inMenus.has(id), `${id} in a menu`);
  }
});
