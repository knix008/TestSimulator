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
import { placementOnWall, scheduleRows, scheduleCsv } from '../../src/wb/arch-types.js';
import { offsetPolyline, wallOutline, polygonArea, stairProfile, profileArea } from '../../src/wb/arch-geom.js';
import ARCH_ICONS from '../../src/icons-wb/arch.js';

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
  assert.match(csv, /^Label,Type,Count,Length \(m\),Area \(m²\),Volume \(m³\)\r\n/);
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
