// The third set of common commands (src/wb/std-more3.js) without the window: the transform handle's placement
// round trip, texture coordinates on surfaces, view-window layouts, shortcuts and toolbars of the user's own,
// the document utility's zip, and the menus.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { STD_MENUS } from '../../src/wb/std.js';
import { placementToGizmo, gizmoToPlacement, normalizeShortcut, parseToolbarItems, customizableCommands, projectToFiles, projectFromFiles } from '../../src/wb/std-more3.js';
import { surfaceUvs } from '../../src/view/viewport.js';
import { tileRects, cascadeRects } from '../../src/ui/view-windows.js';
import { normalizeSettings } from '../../src/domain/settings.js';
import { placementMatrix } from '../../src/core/placement.js';

before(async () => { await loadKernel(); });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

test('the transform handle: placement ↔ position and quaternion round trip', () => {
  for (const p of [{ base: [1, 2, 3], axis: [0, 0, 1], angle: 0 }, { base: [-5, 0, 7], axis: [0, 0, 1], angle: 90 }, { base: [0, 0, 0], axis: [1, 1, 0], angle: 200 }]) {
    const g = placementToGizmo(p);
    assert.deepEqual(g.position, p.base);
    near(Math.hypot(...g.quaternion), 1);
    const back = gizmoToPlacement(g);
    const a = placementMatrix(p); const b = placementMatrix(back);
    a.forEach((v, i) => near(b[i], v, 1e-9));
  }
  // A quaternion and its negative are the same turn.
  const q = placementToGizmo({ base: [0, 0, 0], axis: [0, 1, 0], angle: 30 }).quaternion;
  const neg = gizmoToPlacement({ position: [0, 0, 0], quaternion: q.map((x) => -x) });
  near(neg.angle, 30);
});

test('texture coordinates: box projection by the facing axis, size, rotation and offset', () => {
  const v = [10, 20, 30, 10, 20, 30, 10, 20, 30];
  const n = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const uv = surfaceUvs(v, n, { mode: 'box', size: 10 });
  assert.deepEqual(Array.from(uv), [2, 3, 1, 3, 1, 2]);
  const turned = surfaceUvs([10, 0, 0], [0, 0, 1], { mode: 'box', size: 10, angle: 90 });
  near(turned[0], 0); near(turned[1], 1);
  const moved = surfaceUvs([0, 0, 0], [0, 0, 1], { size: 10, offset: [0.5, 0.25] });
  assert.deepEqual(Array.from(moved), [0.5, 0.25]);
  const planar = surfaceUvs([3, 4, 99], [1, 0, 0], { mode: 'planar', size: 1 });
  assert.deepEqual(Array.from(planar), [3, 4]);
  const cyl = surfaceUvs([0, 5, 2], [0, 1, 0], { mode: 'cylinder', size: 1 });
  near(cyl[0], (Math.PI / 2 + Math.PI) * 5); near(cyl[1], 2);
});

test('view windows: tiles fill the area without overlap, cascades step down and right', () => {
  const area = { x: 0, y: 0, w: 1200, h: 800 };
  const t = tileRects(3, area);
  assert.equal(t.length, 3);
  assert.deepEqual(t[0], { x: 0, y: 0, w: 600, h: 400 });
  assert.deepEqual(t[2], { x: 0, y: 400, w: 1200, h: 400 }, 'the last row shares the width');
  assert.equal(tileRects(4, area).reduce((s, r) => s + r.w * r.h, 0), 1200 * 800);
  assert.deepEqual(tileRects(0, area), []);
  const c = cascadeRects(3, area);
  assert.equal(c[1].x - c[0].x, 28); assert.equal(c[1].y - c[0].y, 28);
  assert.equal(c[0].w, 840);
});

test('shortcuts of the user’s own: typed text is normalized, wrong ones refused, settings keep valid ones', () => {
  assert.equal(normalizeShortcut('ctrl + shift + k'), 'Ctrl+Shift+K');
  assert.equal(normalizeShortcut('Shift+Ctrl+k'), 'Ctrl+Shift+K');
  assert.equal(normalizeShortcut('f9'), 'F9');
  assert.equal(normalizeShortcut(''), '');
  assert.equal(normalizeShortcut('Hyper+K'), null);
  assert.equal(normalizeShortcut('Ctrl+Banana'), null);
  const s = normalizeSettings({ keyOverrides: { 'std.save': 'Ctrl+Shift+K', 'std.open': '', bad: 'nope' } });
  assert.deepEqual(s.keyOverrides, { 'std.save': 'Ctrl+Shift+K', 'std.open': '' });
  const list = customizableCommands('en');
  assert.ok(list.length > 500, `${list.length} commands`);
  assert.ok(list.every((c) => c.id && c.label));
});

test('toolbars of the user’s own: lines of ids (comments, separators, unknown ids dropped)', () => {
  assert.deepEqual(parseToolbarItems('std.save  # Save\n-\nnot.a.command\n\nstd.open # Open'), ['std.save', '-', 'std.open']);
  const s = normalizeSettings({ customToolbars: [{ id: 'custom.1', name: 'Mine', items: ['std.save', '-'] }, { id: 'bad', items: [] }] });
  assert.deepEqual(s.customToolbars, [{ id: 'custom.1', name: 'Mine', items: ['std.save', '-'] }]);
});

test('document utility: a document → files → the same document', async () => {
  const doc = new CadDocument({ name: 'Util' }); doc.kernel = rep; doc.language = 'en';
  const a = doc.addObject('part.box', { props: { Length: 12 } });
  const b = doc.addObject('part.cylinder', { props: { Radius: 4 } });
  doc.addObject('part.cut', { props: { Base: a.name, Tool: b.name } });
  doc.setExpression(b.name, 'Height', `${a.name}.Length * 2`);
  const files = projectToFiles(doc);
  const names = Object.keys(files).sort();
  assert.ok(names.includes('Document.json') && names.includes('README.txt'));
  assert.equal(names.filter((n) => n.startsWith('objects/')).length, 3);
  const json = projectFromFiles(files);
  assert.deepEqual(json.objects.map((o) => o.name), doc.list().map((o) => o.name));
  const again = CadDocument.fromJSON(json, { language: 'en' }); again.kernel = rep;
  const r = await again.recompute();
  assert.deepEqual(r.errors, []);
  near(again.get(b.name).props.Height, 24);
  assert.throws(() => projectFromFiles({}), /Document\.json/);
});

test('the new commands are registered, labelled and placed in menus', () => {
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of [...STD_MENUS.before, ...STD_MENUS.after]) walk(m.items);
  for (const id of ['macro.startDebug', 'macro.stepOver', 'macro.stepInto', 'macro.stepOut', 'macro.toggleBreakpoint', 'macro.stopDebug', 'std.transformManip', 'view.textureMapping', 'view.create', 'view.dock', 'view.undock', 'view.winFullscreen', 'window.tile', 'window.cascade', 'window.closeViews', 'std.customize', 'std.projectUtil']) {
    const c = COMMANDS.get(id);
    assert.ok(c, `${id} registered`);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, `${id}: labels and tips`);
    assert.ok(inMenus.has(id), `${id} in a menu`);
  }
});
