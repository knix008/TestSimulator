// BIM workbench: walls (axis, alignment, joins, openings cut through their hosts), members and profiles, roofs,
// slabs, stairs (riser / tread computed), railings, equipment, spaces (area, volume), groups, axes, section
// planes and schedules; and the workbench's commands and icons.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/draft.js';
import '../../src/wb/part.js';
import '../../src/wb/arch.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { placementOnWall, scheduleRows, scheduleCsv, levelOffset, hostFrame, hostBox, rebarDefaults, sideOfFace } from '../../src/wb/arch-types.js';
import { offsetPolyline, wallOutline, polygonArea, stairProfile, profileArea, wallJoinEnds, rebarLayout, barPieces, barPositions, rebarMassPerMetre } from '../../src/wb/arch-geom.js';
import { writeIfc, importIfc, readIfc } from '../../src/io/ifc.js';
import ARCH_ICONS_BASE from '../../src/icons-wb/arch.js';
import ARCH_GAPS_ICONS from '../../src/icons-wb/arch-gaps.js';
const ARCH_ICONS = { ...ARCH_ICONS_BASE, ...ARCH_GAPS_ICONS };

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'T' }); d.kernel = rep; d.language = 'en'; return d; };
const add = (doc, type, props = {}) => doc.addObject(type, { props }).name;
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const vol = (doc, n) => doc.results.get(n).info.volume;

test('plan offsets are mitred and wall outlines follow the alignment', () => {
  const pts = [[0, 0, 0], [10, 0, 0], [10, 10, 0]];
  assert.deepEqual(offsetPolyline(pts, 1).map((p) => p.map((v) => Math.round(v * 1e9) / 1e9)), [[0, 1, 0], [9, 1, 0], [9, 10, 0]]);
  near(polygonArea(wallOutline([[0, 0, 0], [100, 0, 0]], false, 20, 'Center').outer), 2000);
  const left = wallOutline([[0, 0, 0], [100, 0, 0]], false, 20, 'Left').outer;
  assert.ok(left.every((p) => p[1] >= -1e-9), 'left wall lies left of its axis');
  const ring = wallOutline([[0, 0, 0], [100, 0, 0], [100, 50, 0], [0, 50, 0]], true, 10, 'Center');
  near(polygonArea(ring.outer) - polygonArea(ring.inner), 110 * 60 - 90 * 40);
});

test('a wall with a window has its volume less the opening', async () => {
  const doc = newDoc();
  const wall = add(doc, 'arch.wall', { Length: 4000, Width: 200, Height: 3000 });
  await build(doc);
  near(vol(doc, wall), 4000 * 200 * 3000);
  const win = add(doc, 'arch.window', { Width: 1000, Height: 1200, Hosts: [wall], Placement: placementOnWall(doc, wall, 0.7, 900) });
  const door = add(doc, 'arch.door', { Preset: 'Double', Width: 1600, Height: 2100, Hosts: [wall], Placement: placementOnWall(doc, wall, 0.25, 0) });
  await build(doc);
  near(vol(doc, wall), 4000 * 200 * 3000 - 1000 * 200 * 1200 - 1600 * 200 * 2100);
  assert.equal(doc.results.get(wall).info.openings, 2);
  const bb = doc.results.get(win).info.box;
  near(bb.min[0], 2300); near(bb.max[0], 3300); near(bb.min[2], 900); near(bb.max[2], 2100);
  assert.ok(vol(doc, door) > 0 && vol(doc, win) > 0);
  // Taking the window out of the wall closes the hole again; renaming the wall keeps the link.
  doc.setProp(win, 'Hosts', []);
  await build(doc);
  near(vol(doc, wall), 4000 * 200 * 3000 - 1600 * 200 * 2100);
  const renamed = doc.renameObject(wall, 'OuterWall');
  assert.deepEqual(doc.get(door).props.Hosts, [renamed]);
});

test('walls follow a closed wire with joined corners, and other alignments', async () => {
  const doc = newDoc();
  const wire = add(doc, 'draft.wire', { Points: [[0, 0, 0], [5000, 0, 0], [5000, 4000, 0], [0, 4000, 0]], Closed: true, MakeFace: false });
  const inside = add(doc, 'arch.wall', { Base: wire, Width: 200, Height: 3000, Align: 'Left' });
  const centred = add(doc, 'arch.wall', { Base: wire, Width: 200, Height: 3000, Align: 'Center' });
  const open = add(doc, 'arch.wall', { Points: [[0, 0, 0], [3000, 0, 0], [3000, 2000, 0]], Width: 100, Height: 2500, Align: 'Right' });
  await build(doc);
  near(vol(doc, inside), (5000 * 4000 - 4600 * 3600) * 3000);
  near(vol(doc, centred), (5200 * 4200 - 4800 * 3800) * 3000);
  near(doc.results.get(centred).info.length, 18000);
  // An open L: (3000 + 2000) × 100 with a mitred corner = 5000 × 100 for the centre line offset by half.
  const box = doc.results.get(open).info.box;
  near(box.max[0], 3100); near(box.min[1], -100);
  assert.ok(vol(doc, open) > 0);
});

test('columns and beams with profiles', async () => {
  const doc = newDoc();
  const rect = add(doc, 'arch.structure', { Profile: 'Rectangular', Width: 300, Depth: 400, Length: 3000 });
  const ibeam = add(doc, 'arch.structure', { Role: 'Beam', Profile: 'I', Width: 200, Depth: 400, WebThickness: 10, FlangeThickness: 15, Length: 6000 });
  const round = add(doc, 'arch.structure', { Profile: 'Round', Width: 300, Length: 3000 });
  const line = add(doc, 'part.line', { Start: [0, 0, 0], End: [0, 4000, 3000] });
  const along = add(doc, 'arch.structure', { Base: line, Profile: 'L', Width: 100, Depth: 100, WebThickness: 10, FlangeThickness: 10 });
  const channel = add(doc, 'arch.structure', { Profile: 'C', Width: 100, Depth: 200, WebThickness: 8, FlangeThickness: 12 });
  await build(doc);
  near(vol(doc, rect), 300 * 400 * 3000);
  near(vol(doc, ibeam), (2 * 200 * 15 + 10 * (400 - 30)) * 6000);
  near(doc.results.get(ibeam).info.box.size[0], 6000);
  near(vol(doc, round), Math.PI * 150 ** 2 * 3000, 1e-3);
  near(vol(doc, along), (100 * 10 + 10 * 90) * 5000);
  near(vol(doc, channel), profileArea('C', 100, 200, 8, 12) * 3000);
});

test('roofs: hipped and gabled, with a thickness and an overhang', async () => {
  const doc = newDoc();
  const solid = add(doc, 'arch.roof', { Length: 8000, Width: 6000, Angle: 45, Overhang: 0, Thickness: 0 });
  const gable = add(doc, 'arch.roof', { Points: [[0, 0, 3000], [8000, 0, 3000], [8000, 6000, 3000], [0, 6000, 3000]], Angles: [30, 90, 30, 90], Overhang: 300, Thickness: 200 });
  await build(doc);
  // A hipped roof at 45° over 8 × 6: ridge height 3000, volume of the hip roof W²·(3L − W)/12 · tan.
  near(doc.results.get(solid).info.box.size[2], 3000, 1e-6);
  near(vol(doc, solid), (6000 ** 2 * (3 * 8000 - 6000)) / 12, 1e-6);
  const g = doc.results.get(gable).info;
  // The top of the slab is the slope plane through the plan edge; the slab hangs below it.
  near(g.box.max[2], 3000 + 3000 * Math.tan(Math.PI / 6), 1e-4);
  near(g.box.size[0], 8600, 1e-6); // the overhang runs past the gables too
  // The slab: two slopes, each (slope length incl. overhang) × 8000 × 200 thick, give or take the ridge and eaves.
  const slopeLen = (3000 + 300) / Math.cos(Math.PI / 6);
  assert.ok(Math.abs(g.volume - 2 * slopeLen * 8600 * 200) / g.volume < 0.06, `${g.volume}`);
});

test('slabs, ceilings, spaces (area and volume) and panels', async () => {
  const doc = newDoc();
  const outer = add(doc, 'draft.wire', { Points: [[0, 0, 0], [6000, 0, 0], [6000, 4000, 0], [0, 4000, 0]], Closed: true, MakeFace: false });
  const slab = add(doc, 'arch.floor', { Base: outer, Thickness: 250 });
  const ceiling = add(doc, 'arch.ceiling', { Base: outer, Thickness: 20, Elevation: 2700 });
  const space = add(doc, 'arch.space', { Base: outer, Height: 2700 });
  const panel = add(doc, 'arch.panel', { Length: 2400, Width: 1200, Thickness: 18 });
  await build(doc);
  near(vol(doc, slab), 6000 * 4000 * 250);
  near(doc.results.get(slab).info.box.max[2], 0);
  near(doc.results.get(ceiling).info.box.min[2], 2700);
  assert.equal(doc.get(space).props.Area, 24);
  assert.equal(doc.get(space).props.Volume, 64.8);
  assert.match(doc.results.get(space).labels[0].text, /24\.00 m²/);
  near(vol(doc, panel), 2400 * 1200 * 18);
});

test('stairs compute riser and tread, with or without a landing', async () => {
  const s = stairProfile({ length: 3000, height: 2800 });
  assert.equal(s.risers, 16); near(s.riser, 175); near(s.tread, 187.5);
  const l = stairProfile({ length: 4000, height: 2800, landing: 'Middle', landingDepth: 1000 });
  near(l.tread, 3000 / 15); assert.equal(l.landingAt, 8);
  const doc = newDoc();
  const st = add(doc, 'arch.stairs', { Length: 3000, Width: 1000, Height: 2800, NumberOfSteps: 14 });
  await build(doc);
  near(doc.get(st).props.Riser, 200); near(doc.get(st).props.Tread, 3000 / 14, 1e-3);
  const b = doc.results.get(st).info.box;
  near(b.size[0], 3000); near(b.size[1], 1000); near(b.size[2], 2800); near(b.min[2], 0, 1e-6);
  assert.ok(vol(doc, st) > 0);
});

test('railings, equipment, groups, axes, section planes and schedules', async () => {
  const doc = newDoc();
  const rail = add(doc, 'arch.railing', { Length: 3000, Height: 1000, PostSpacing: 1000, PostSize: 50, RailSize: 50 });
  const table = add(doc, 'arch.equipment', { Preset: 'Table', Length: 1200, Width: 800, Height: 750 });
  const wall = add(doc, 'arch.wall', { Length: 4000, Width: 200, Height: 3000 });
  const level = add(doc, 'arch.level', { Group: [rail, table, wall], Elevation: 0 });
  const axis = add(doc, 'arch.axis', { Spacings: [3000, 4000], Labels: 'Letters' });
  const grid = add(doc, 'arch.grid', { XSpacings: [5000], YSpacings: [4000, 4000] });
  const cut = add(doc, 'arch.sectionPlane', { Placement: { base: [0, 0, 500], axis: [0, 0, 1], angle: 0 } });
  const sched = add(doc, 'arch.schedule', {});
  await build(doc);
  // Four posts (3000 / 1000 + the last) of 50 × 50 × 950 and a 3000 × 50 × 50 rail.
  near(vol(doc, rail), 4 * 50 * 50 * 950 + 3000 * 50 * 50);
  near(doc.results.get(table).info.box.size[2], 750);
  assert.deepEqual(doc.childrenOf(doc.get(level)), [rail, table, wall]);
  assert.deepEqual(doc.results.get(axis).labels.map((l) => l.text), ['A', 'B', 'C']);
  assert.deepEqual(doc.results.get(grid).labels.map((l) => l.text), ['1', '2', 'A', 'B', 'C']);
  const sec = doc.results.get(cut);
  assert.ok(sec.info.curves >= 9, `the wall, the posts and the table legs are cut (${sec.info.curves})`);
  for (const l of sec.lines.slice(0, -1)) for (const p of l.points) near(p[2], 500);
  const table1 = doc.results.get(sched).table;
  assert.deepEqual(table1.rows.map((r) => r.name).sort(), [rail, table, wall].sort());
  const wallRow = table1.rows.find((r) => r.name === wall);
  near(wallRow.length, 4000); near(wallRow.area, 4000 * 3000); near(wallRow.volume, 4000 * 200 * 3000);
  const csv = scheduleCsv(table1);
  assert.match(csv, /^Label,Type,Count,Length \(m\),Area \(m²\),Volume \(m³\),Weight \(kg\)\r\n/);
  assert.match(csv, /Wall,Wall,1,4,12,2\.4/);
  assert.equal(scheduleRows(doc, [wall, table], 'Walls').rows.length, 1);
});

test('the BIM workbench: commands with their own icons, Korean and English texts', () => {
  const wb = WORKBENCHES.get('arch');
  assert.equal(wb.order, 35); assert.equal(wb.icon, 'archWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('arch.'));
  assert.ok(ids.length >= 25, `${ids.length} commands`);
  const icons = ids.map((id) => COMMANDS.get(id).icon);
  assert.equal(new Set(icons).size, icons.length, 'one icon per command');
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c.icon.startsWith('arch') && ARCH_ICONS[c.icon], `${id}: ${c.icon}`);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && !/[가-힣]/.test(c.en), id);
  }
});

// ───────────────────────── joins between separate walls

/** The volume of several results fused (overlaps count once). */
function fusedVolume(doc, names) {
  const R = rep();
  let s = null;
  for (const n of names) { const x = doc.results.get(n).shape.clone(); s = s ? s.fuse(x) : x; }
  const p = R.measureShapeVolumeProperties(s); const v = Math.abs(p.volume); p.delete?.();
  return v;
}

test('wall join ends: an L is mitred through the crossings of the faces, a T trimmed to the near face', () => {
  const r = (q) => q.map((v) => Math.round(v * 1e6) / 1e6);
  const L = wallJoinEnds([[0, 0, 0], [4000, 0, 0]], { width: 200, align: 'Center' }, [{ chains: [{ points: [[4000, 0, 0], [4000, 3000, 0]], closed: false }], width: 200, align: 'Center' }]);
  assert.equal(L.start, null);
  assert.deepEqual(r(L.end.left), [3900, 100]); assert.deepEqual(r(L.end.right), [4100, -100]);
  const T = wallJoinEnds([[2000, 3000, 0], [2000, 0, 0]], { width: 120, align: 'Center' }, [{ chains: [{ points: [[0, 0, 0], [4000, 0, 0]], closed: false }], width: 200, align: 'Center' }]);
  assert.deepEqual(r(T.end.left), [2060, 100]); assert.deepEqual(r(T.end.right), [1940, 100]);
  // Two collinear walls, or ends far apart, are left square.
  const none = wallJoinEnds([[0, 0, 0], [1000, 0, 0]], { width: 200, align: 'Center' }, [{ chains: [{ points: [[1000, 0, 0], [2000, 0, 0]], closed: false }], width: 200, align: 'Center' }, { chains: [{ points: [[1500, 500, 0], [1500, 900, 0]], closed: false }], width: 200, align: 'Center' }]);
  assert.deepEqual(none, { start: null, end: null });
});

test('two separate walls meeting at an L fill the corner exactly once (centred and left aligned)', async () => {
  const doc = newDoc();
  const a = add(doc, 'arch.wall', { Points: [[0, 0, 0], [4000, 0, 0]], Width: 200, Height: 3000 });
  const b = add(doc, 'arch.wall', { Points: [[4000, 0, 0], [4000, 3000, 0]], Width: 200, Height: 3000 });
  // A left-aligned pair, drawn the other way round and placed by a turned placement.
  const c = add(doc, 'arch.wall', { Points: [[0, 0, 0], [4000, 0, 0]], Width: 200, Height: 3000, Align: 'Left', Placement: { base: [0, 10000, 0], axis: [0, 0, 1], angle: 0 } });
  const d = add(doc, 'arch.wall', { Length: 3000, Width: 200, Height: 3000, Align: 'Left', Placement: { base: [4000, 10000, 0], axis: [0, 0, 1], angle: 90 } });
  await build(doc);
  const exact = (4100 * 200 + 200 * 2900) * 3000;
  near(vol(doc, a) + vol(doc, b), exact);
  near(fusedVolume(doc, [a, b]), exact, 1e-6);
  const exactLeft = (4000 * 200 + 200 * 2800) * 3000;
  near(vol(doc, c) + vol(doc, d), exactLeft);
  near(fusedVolume(doc, [c, d]), exactLeft, 1e-6);
  // The axis lengths (and so the schedule's lengths) stay those of the axes.
  near(doc.results.get(a).info.length, 4000);
  // Turning joins off on one wall leaves both square: the corner overlaps and the outer square is missing.
  doc.setProp(b, 'Join', false);
  await build(doc);
  near(vol(doc, a) + vol(doc, b), (4000 * 200 + 3000 * 200) * 3000);
  near(fusedVolume(doc, [a, b]), (4000 * 200 + 3000 * 200 - 100 * 100) * 3000, 1e-6);
  // Listing the other wall by name joins them again; a list naming some other wall keeps them apart.
  doc.setProp(b, 'Join', true); doc.setProp(b, 'JoinWith', ['Nothing']);
  await build(doc);
  near(fusedVolume(doc, [a, b]), (4000 * 200 + 3000 * 200 - 100 * 100) * 3000, 1e-6);
  doc.setProp(b, 'JoinWith', [a]);
  await build(doc);
  near(fusedVolume(doc, [a, b]), exact, 1e-6);
  // Renaming the joined wall keeps the list.
  const renamed = doc.renameObject(a, 'SouthWall');
  assert.deepEqual(doc.get(b).props.JoinWith, [renamed]);
});

test('a wall stopping on another wall (a T) is trimmed to its face; walls on base lines join too; no cycles', async () => {
  const doc = newDoc();
  const bar = add(doc, 'arch.wall', { Points: [[0, 0, 0], [4000, 0, 0]], Width: 200, Height: 3000 });
  const stem = add(doc, 'arch.wall', { Points: [[2000, 0, 0], [2000, 3000, 0]], Width: 120, Height: 3000 });
  const lineA = add(doc, 'part.line', { Start: [0, 6000, 0], End: [5000, 6000, 0] });
  const lineB = add(doc, 'part.line', { Start: [5000, 6000, 0], End: [5000, 9000, 0] });
  const onA = add(doc, 'arch.wall', { Base: lineA, Width: 300, Height: 2500 });
  const onB = add(doc, 'arch.wall', { Base: lineB, Width: 300, Height: 2500 });
  // A wall at another height does not join.
  const high = add(doc, 'arch.wall', { Points: [[4000, 0, 5000], [4000, 2000, 5000]], Width: 200, Height: 1000 });
  const r = await build(doc);
  assert.equal(r.errors.length, 0);
  near(vol(doc, bar), 4000 * 200 * 3000);
  near(vol(doc, stem), 120 * 2900 * 3000);
  near(fusedVolume(doc, [bar, stem]), (4000 * 200 + 120 * 2900) * 3000, 1e-6);
  near(vol(doc, onA) + vol(doc, onB), (5150 * 300 + 300 * 2850) * 2500);
  near(vol(doc, high), 2000 * 200 * 1000);
  // The walls depend on each other's base lines, never on each other.
  assert.ok(doc.dependencies(doc.get(onA)).includes(lineB));
  assert.ok(!doc.dependencies(doc.get(onA)).includes(onB));
  assert.deepEqual(doc.buildOrder().cycle, []);
  // Moving one wall's axis rebuilds the other (it reads the axes, not the solids).
  doc.setProp(stem, 'Points', [[3000, 0, 0], [3000, 3000, 0]]);
  await build(doc);
  near(vol(doc, stem), 120 * 2900 * 3000);
});

// ───────────────────────── levels move their members

test('changing a level elevation moves its members (walls, windows through their hosts, slabs), undoably and saved', async () => {
  const doc = newDoc();
  const wall = add(doc, 'arch.wall', { Length: 4000, Width: 200, Height: 3000 });
  const slab = add(doc, 'arch.floor', { Length: 4000, Width: 3000, Thickness: 200 });
  const stairs = add(doc, 'arch.stairs', { Length: 3000, Width: 1000, Height: 2800 });
  const loose = add(doc, 'arch.equipment', { Preset: 'Box' });
  await build(doc);
  const win = add(doc, 'arch.window', { Width: 1000, Height: 1200, Hosts: [wall], Placement: placementOnWall(doc, wall, 0.5, 900) });
  const level = add(doc, 'arch.level', { Group: [wall, slab, stairs], Elevation: 0 });
  await build(doc);
  const solid = 4000 * 200 * 3000 - 1000 * 200 * 1200;
  near(vol(doc, wall), solid);
  doc.setProp(level, 'Elevation', 3200);
  await build(doc);
  assert.equal(levelOffset(doc, wall), 3200); assert.equal(levelOffset(doc, win), 3200); assert.equal(levelOffset(doc, loose), 0);
  near(doc.results.get(wall).info.box.min[2], 3200); near(doc.results.get(wall).info.box.max[2], 6200);
  near(doc.results.get(win).info.box.min[2], 4100);
  near(doc.results.get(slab).info.box.max[2], 3200);
  near(doc.results.get(stairs).info.box.min[2], 3200);
  near(doc.results.get(loose).info.box.min[2], 0);
  near(vol(doc, wall), solid, 1e-6); // the window still cuts its wall
  assert.deepEqual(doc.get(wall).props.Placement.base, [0, 0, 0], 'the members keep their own properties');
  // A window placed on a raised wall lands on it.
  const win2 = add(doc, 'arch.window', { Width: 600, Height: 600, Hosts: [wall], Placement: placementOnWall(doc, wall, 0.15, 1200) });
  await build(doc);
  near(doc.results.get(win2).info.box.min[2], 4400);
  near(vol(doc, wall), solid - 600 * 200 * 600, 1e-6);
  // The IFC storey has the new elevation and the wall is written where it is.
  const { text } = writeIfc(doc, [], { schema: 'IFC4', timestamp: 0 });
  const storey = [...readIfc(text).spatial.values()].find((s) => s.cls === 'IFCBUILDINGSTOREY');
  near(storey.elevation, 3200);
  const back = newDoc();
  importIfc(back, rep(), text, { name: 'raised' });
  await build(back);
  const wallBack = back.list().find((o) => o.type === 'arch.wall');
  near(back.results.get(wallBack.name).info.box.min[2], 3200);
  assert.equal(levelOffset(back, wallBack.name), 0, 'read back, the level is where its members are');
  // Saved and opened again; then undone.
  const copy = CadDocument.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())), { language: 'en' });
  copy.kernel = rep;
  await build(copy);
  near(copy.results.get(wall).info.box.min[2], 3200);
  doc.undo(); doc.undo();
  await build(doc);
  near(doc.results.get(wall).info.box.min[2], 0);
  // A level made at a height its members are already at does not move them.
  const upper = add(doc, 'arch.wall', { Length: 1000, Points: [[0, 5000, 2800], [1000, 5000, 2800]] });
  add(doc, 'arch.level', { Group: [upper], Elevation: 2800 });
  await build(doc);
  near(doc.results.get(upper).info.box.min[2], 2800);
});

// ───────────────────────── rebar

test('bar positions, layouts and centre lines with bends', () => {
  assert.deepEqual(barPositions(0, 1000, { distribution: 'Count', count: 3 }), [0, 500, 1000]);
  assert.deepEqual(barPositions(0, 1000, { distribution: 'Count', count: 1 }), [500]);
  assert.deepEqual(barPositions(0, 1000, { distribution: 'Spacing', spacing: 300 }), [50, 350, 650, 950]);
  near(rebarMassPerMetre(16), 1.57952);
  const box = { min: [0, -150, -250], max: [6000, 150, 250] };
  const bars = rebarLayout(box, { shape: 'Straight', diameter: 20, cover: 40, direction: 'X', side: 'Bottom', distribution: 'Count', count: 3 });
  assert.deepEqual(bars.map((b) => b.points), [[[50, -100, -200], [5950, -100, -200]], [[50, 0, -200], [5950, 0, -200]], [[50, 100, -200], [5950, 100, -200]]]);
  const hook = rebarLayout(box, { shape: 'LHook', diameter: 20, cover: 40, direction: 'X', side: 'Bottom', distribution: 'Count', count: 1 })[0];
  assert.deepEqual(hook.points, [[50, 0, -200], [5950, 0, -200], [5950, 0, 40]], 'the hook (12 × d) bends up from the bottom');
  const u = rebarLayout(box, { shape: 'U', diameter: 20, cover: 40, direction: 'X', side: 'Top', distribution: 'Count', count: 1, hook: 100 })[0];
  assert.deepEqual(u.points, [[50, 0, 100], [50, 0, 200], [5950, 0, 200], [5950, 0, 100]]);
  assert.throws(() => rebarLayout(box, { direction: 'Z', side: 'Top' }), /badValue|side/);
  // A 90° bend of radius 40 on a 1000 + 500 bar: the straight parts lose 2 × 40, the arc adds 40·π/2.
  const p = barPieces([[0, 0, 0], [1000, 0, 0], [1000, 500, 0]], false, 40);
  near(p.length, 1500 - 80 + 20 * Math.PI);
  assert.deepEqual(p.pieces.map((x) => x.type), ['line', 'arc', 'line']);
});

test('rebar in a beam, a column and a wall: swept bars, count, length and weight in the schedule', async () => {
  const doc = newDoc();
  const beam = add(doc, 'arch.structure', { Role: 'Beam', Profile: 'Rectangular', Width: 300, Depth: 500, Length: 6000 });
  const column = add(doc, 'arch.structure', { Profile: 'Rectangular', Width: 300, Depth: 300, Length: 3000, Placement: { base: [8000, 0, 0], axis: [0, 0, 1], angle: 0 } });
  const wall = add(doc, 'arch.wall', { Points: [[0, 5000, 0], [0, 9000, 0]], Width: 200, Height: 3000 });
  await build(doc);
  const main = add(doc, 'arch.rebar', { Host: beam, Shape: 'Straight', Diameter: 20, Cover: 40, Direction: 'X', Side: 'Bottom', Distribution: 'Count', Count: 3 });
  const ties = add(doc, 'arch.rebar', { Host: column, Shape: 'ClosedStirrup', Diameter: 10, Cover: 30, Direction: 'Z', Spacing: 150 });
  // Defaults from the host's box: along the wall (its frame turns with the axis), on its face.
  const frame = hostFrame(doc, wall);
  near(frame.angle, 90);
  const box = hostBox(doc.results.get(wall).shape.clone(), frame);
  near(box.size[0], 4000); near(box.size[1], 200);
  const defaults = rebarDefaults(doc, wall, box);
  assert.deepEqual(defaults, { Shape: 'Straight', Direction: 'X', Side: 'Front' });
  assert.deepEqual(rebarDefaults(doc, beam, hostBox(doc.results.get(beam).shape.clone(), hostFrame(doc, beam))), { Shape: 'Straight', Direction: 'X', Side: 'Bottom' });
  assert.deepEqual(sideOfFace([0, 0, -1], { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, { size: [6000, 4000, 200] }), { Side: 'Bottom', Direction: 'X' });
  const mesh = add(doc, 'arch.rebar', { Host: wall, ...defaults, Diameter: 12, Cover: 25, Spacing: 200 });
  await build(doc);
  const m = doc.results.get(main).info;
  assert.equal(m.count, 3); near(m.length, 3 * 5900); near(m.weight, 0.00617 * 400 * 17.7);
  near(m.volume, Math.PI * 100 * 17700, 1e-6);
  assert.equal(doc.get(main).props.BarCount, 3); near(doc.get(main).props.Weight, 43.68);
  near(m.box.min[2], -250 + 40); near(m.box.max[2], -250 + 40 + 20);
  const t = doc.results.get(ties).info;
  assert.equal(t.count, 20);
  near(t.barLength, 4 * 230 - 8 * 20 + 40 * Math.PI);
  near(t.volume, Math.PI * 25 * t.length, 1e-6);
  near(t.box.min[0], 8000 - 150 + 30); near(t.box.max[0], 8000 + 150 - 30);
  const w = doc.results.get(mesh).info;
  // Bars run along the wall (world Y) on its front face, spread over its height.
  near(w.box.size[1], 4000 - 2 * 31, 1e-6); assert.ok(w.box.size[0] < 13, `${w.box.size[0]}`);
  assert.equal(w.count, Math.floor((3000 - 62) / 200) + 1);
  // The schedule: bars counted, their length and steel weight; a Rebar filter.
  const sched = add(doc, 'arch.schedule', { Filter: 'Rebar' });
  await build(doc);
  const rows = doc.results.get(sched).table.rows;
  assert.deepEqual(rows.map((r) => r.name).sort(), [main, ties, mesh].sort());
  const row = rows.find((r) => r.name === main);
  assert.equal(row.count, 3); near(row.length, 17700); near(row.weight, m.weight); assert.equal(row.area, 0);
  assert.equal(doc.results.get(sched).table.totals[0].count, 3 + 20 + w.count);
  assert.match(doc.results.get(sched).csv, /Rebar,3,17\.7,0,[0-9.]+,43\.68/);
  // A host that moves takes its bars along.
  doc.setProp(beam, 'Placement', { base: [0, 0, 1000], axis: [0, 0, 1], angle: 0 });
  await build(doc);
  near(doc.results.get(main).info.box.min[2], 1000 - 210);
  // Bars that do not fit are an error, not a crash.
  doc.setProp(main, 'Cover', 400);
  const r = await doc.recompute();
  assert.ok(r.errors.some((e) => e.name === main));
});

test('rebar goes to IFC as reinforcing bars (swept disks) and comes back as rebar', async () => {
  const doc = newDoc();
  const beam = add(doc, 'arch.structure', { Role: 'Beam', Width: 300, Depth: 500, Length: 6000 });
  await build(doc);
  const bars = add(doc, 'arch.rebar', { Host: beam, Shape: 'U', Diameter: 16, Cover: 40, Direction: 'X', Side: 'Bottom', Distribution: 'Count', Count: 2 });
  await build(doc);
  const orig = doc.results.get(bars).info;
  for (const schema of ['IFC4', 'IFC2X3']) {
    const { text, count } = writeIfc(doc, [], { schema, timestamp: 0 });
    assert.equal(count, 2);
    assert.match(text, /IFCREINFORCINGBAR\(/); assert.match(text, /IFCSWEPTDISKSOLID\(/);
    const bar = [...readIfc(text).products.values()].find((p) => p.cls === 'IFCREINFORCINGBAR');
    assert.equal(bar.args.length, 14, 'reinforcing bar attributes');
    near(bar.args[9], 16); assert.equal(bar.args[12].enum, 'LIGATURE');
    const back = newDoc();
    importIfc(back, rep(), text, { name: 'bars' });
    await build(back);
    const r = back.list().find((o) => o.type === 'arch.rebar');
    assert.ok(r, `${schema}: read back as rebar`);
    near(r.props.Diameter, 16);
    const info = back.results.get(r.name).info;
    assert.equal(info.count, 2);
    near(info.length, orig.length, 1e-2); near(info.weight, orig.weight, 1e-2);
  }
});

test('the cut view command uses the app section state, so the view menu can turn it off too', async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 10, Width: 10, Height: 10 });
  const plane = add(doc, 'arch.sectionPlane', { Objects: [box], Placement: { base: [0, 0, 4], axis: [0, 0, 1], angle: 0 } });
  await build(doc);
  let section = null; let picked = [plane];
  const app = { hasDoc: () => true, doc: () => doc, selectedObjects: () => picked, result: (n) => doc.results.get(n), sectionOn: () => section, setSection: (s) => { section = s; return s; } };
  const cut = COMMANDS.get('arch.cutView');
  assert.ok(cut.enabled(app)); assert.equal(cut.checked(app), false);
  assert.equal(await cut.run(app), true);
  assert.deepEqual(section, { normal: [0, 0, 1], offset: 4 });
  assert.equal(cut.checked(app), true);
  picked = [];
  assert.ok(cut.enabled(app), 'still on: it can be turned off with nothing selected');
  assert.equal(await cut.run(app), false);
  assert.equal(section, null);
  // Turned on elsewhere (the View menu), the command shows it and turns it off.
  section = { normal: [0, 0, -1], offset: 0 };
  assert.equal(cut.checked(app), true);
  await cut.run(app);
  assert.equal(section, null);
});
