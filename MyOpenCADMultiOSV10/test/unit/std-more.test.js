// The common commands of src/wb/std-more.js that work without the window: links (also to another document),
// link groups, freezing, the units calculator, random colours, instances of one source, the problem report,
// and the menus that show them.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { STD_MENUS } from '../../src/wb/std.js';
import { convertUnits, randomColors, instancesOf, problemReport } from '../../src/wb/std-more.js';

before(async () => { await loadKernel(); });

const newDoc = (name = 'Test') => { const d = new CadDocument({ name }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const box = (doc) => doc.shapeInfo(doc.list().at(-1).name)?.BoundBox;

test('a link follows its source, with a placement and scale of its own', async () => {
  const doc = newDoc();
  const b = doc.addObject('part.box', { props: { Length: 10, Width: 20, Height: 30 } });
  const l = doc.addObject('app.link', { props: { LinkedObject: b.name, Placement: { base: [100, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  let bb = doc.shapeInfo(l.name).BoundBox;
  near(bb.XMin, 100); near(bb.XLength, 10); near(bb.ZLength, 30);
  doc.setProp(b.name, 'Height', 5);
  doc.setProp(l.name, 'Scale', 2);
  r = await doc.recompute();
  bb = doc.shapeInfo(l.name).BoundBox;
  near(bb.ZLength, 10); near(bb.XLength, 20);
});

test('a sub-link is one face of its source; a missing source is an error', async () => {
  const doc = newDoc();
  const b = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const l = doc.addObject('app.link', { props: { LinkedObject: b.name, LinkedSub: 'Face1' } });
  const bad = doc.addObject('app.link', { props: { LinkedObject: b.name, LinkedSub: 'Face99' } });
  const none = doc.addObject('app.link', {});
  const r = await doc.recompute();
  const info = doc.shapeInfo(l.name);
  near(info.Area, 100);
  near(info.Volume ?? 0, 0);
  assert.deepEqual(r.errors.map((e) => e.name).sort(), [bad.name, none.name].sort());
});

test('a link to another open document reads that document’s result', async () => {
  const src = newDoc('Parts');
  const b = src.addObject('part.cylinder', { props: { Radius: 5, Height: 8 } });
  await src.recompute();
  const doc = newDoc();
  const l = doc.addObject('app.link', { props: { LinkedDocument: 'Parts', LinkedObject: b.name } });
  const external = (d, n) => (d === 'Parts' ? src.results.get(n) : null);
  let r = await doc.recompute({ extra: { external } });
  assert.deepEqual(r.errors, []);
  near(doc.shapeInfo(l.name).BoundBox.ZLength, 8);
  r = await doc.recompute({ force: true, extra: { external: () => null } });
  assert.equal(r.errors[0]?.name, l.name, 'source document closed: an error');
});

test('a link group moves its links together', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  const la = doc.addObject('app.link', { props: { LinkedObject: a.name } });
  const lb = doc.addObject('app.link', { props: { LinkedObject: a.name, Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  const g = doc.addObject('app.linkGroup', { props: { Group: [la.name, lb.name], Placement: { base: [0, 0, 50], axis: [0, 0, 1], angle: 0 } } });
  await doc.recompute();
  const bb = doc.shapeInfo(g.name).BoundBox;
  near(bb.XLength, 30); near(bb.ZMin, 50);
  assert.deepEqual(doc.children?.(g.name) ?? doc.get(g.name).props.Group, [la.name, lb.name]);
});

test('a frozen object keeps its shape until it is unfrozen', async () => {
  const doc = newDoc();
  const b = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } });
  await doc.recompute();
  doc.meta.frozen = [b.name];
  doc.setProp(b.name, 'Height', 40);
  await doc.recompute();
  near(doc.shapeInfo(b.name).BoundBox.ZLength, 10);
  doc.meta.frozen = [];
  doc.touch(b.name);
  await doc.recompute();
  near(doc.shapeInfo(b.name).BoundBox.ZLength, 40);
});

test('instances: the source with all its links and clones, from any of them', () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', {});
  const other = doc.addObject('part.box', {});
  const l1 = doc.addObject('app.link', { props: { LinkedObject: a.name } });
  const l2 = doc.addObject('app.link', { props: { LinkedObject: l1.name } });
  const c = doc.addObject('draft.clone', { props: { Objects: [a.name] } });
  const all = [a.name, l1.name, l2.name, c.name];
  assert.deepEqual(instancesOf(doc, [a.name]), all);
  assert.deepEqual(instancesOf(doc, [l2.name]), all);
  assert.deepEqual(instancesOf(doc, [other.name]), [other.name]);
});

test('units calculator: converts within a kind and says why it cannot', () => {
  near(convertUnits('1 in', 'mm').value, 25.4);
  near(convertUnits('3 ft', 'm').value, 0.9144);
  near(convertUnits('180 deg', 'rad').value, Math.PI);
  near(convertUnits('2 kN', 'N').value, 2000);
  near(convertUnits('1,5 cm', 'mm').value, 15);
  near(convertUnits('7', 'mm').value, 7, 1e-12);
  assert.equal(convertUnits('1 kg', 'mm').error, 'kind');
  assert.equal(convertUnits('1 parsec', 'mm').error, 'unit');
  assert.equal(convertUnits('abc', 'mm').error, 'number');
});

test('random colours: a different hex colour for each object', () => {
  const c = randomColors(12, 0.3);
  assert.equal(c.length, 12);
  for (const x of c) assert.match(x, /^#[0-9a-f]{6}$/);
  assert.equal(new Set(c).size, 12);
});

test('problem report: version, system, document and the recent messages', () => {
  const text = problemReport({ version: '1.0.0', agent: 'Test agent', language: 'en', workbench: 'part', safe: true, doc: 'Doc1', objects: 3, log: Array.from({ length: 30 }, (_, i) => `line ${i}`) });
  assert.match(text, /^MyOpenCAD 1\.0\.0/);
  assert.match(text, /Safe mode: yes/);
  assert.match(text, /Doc1 \(3 objects\)/);
  assert.ok(text.includes('line 29') && !text.includes('line 9\n'), 'the last 20 lines');
});

test('the common commands are in the menus, each with ko/en labels and a tip', () => {
  const inMenus = new Set();
  const visit = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) visit(it.sub.items); } };
  for (const m of [...STD_MENUS.before, ...STD_MENUS.after]) visit(m.items);
  const ids = [...COMMANDS.keys()].filter((id) => /^(sel|tree|link)\./.test(id) || ['view.boxZoom', 'view.hideAll', 'view.toggleAll', 'view.home', 'view.setHome', 'view.stereo.anaglyph', 'view.fullscreen', 'window.fullscreen', 'std.group', 'std.textDocument', 'std.skipRecompute', 'std.toggleFreeze', 'tools.unitsCalc', 'std.editMode.color', 'help.reportProblem', 'help.safeMode', 'help.scripting'].includes(id));
  assert.ok(ids.length >= 40, `${ids.length} commands`);
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(inMenus.has(id), `${id} is in a menu`);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, `${id}: labels and tips`);
  }
});
