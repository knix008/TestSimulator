// The last CAM commands (src/cad/cam-gaps.js, src/wb/cam-gaps.js): area rings and the area operation with its
// workplane, the drag knife's corners, a boundary by a solid, fixtures in the G-code, the start point, job
// templates and copying operations between jobs, toolbit files and libraries, edge loops and where the commands are.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { loopArea, segDist } from '../../src/cad/cam-geom.js';
import { expandMoves } from '../../src/wb/cam-lib.js';
import { postProcess } from '../../src/wb/cam-gcode.js';
import { jobProgram } from '../../src/wb/cam.js';
import {
  areaRings, dressDragKnife, dressBoundaryBy, fixturesOf, applyStartPoint, chooseLoop, toolBitOf, toolBitText, parseToolBit, parseLibraries, librariesText, mergeLibraries, toolBitOutline, controllerProps,
} from '../../src/cad/cam-gaps.js';
import { jobTemplate, parseJobTemplate, jobFromTemplate, copyPathsToJob, edgeLoopOf, CAM_GAP_COMMANDS, standardLibrary } from '../../src/wb/cam-gaps.js';

before(async () => { await loadKernel(); });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const ok = (doc, name) => { const r = doc.results.get(name); assert.ok(r && !r.error, `${name}: ${r?.error}`); return r; };
const feeds = (moves) => expandMoves(moves).filter((m) => m.k === 'f').map((m) => m.p);
const square = [[0, 0], [20, 0], [20, 20], [0, 20]];
const sqSegs = square.map((p, i) => [p, square[(i + 1) % 4]]);
const distToSquare = (p) => Math.min(...sqSegs.map(([a, b]) => segDist(p, a, b)));

/** A 60 × 40 × 10 plate with a through hole Ø6 at (45, 20) and one at (15, 20), a job and two tools. */
async function plateDoc() {
  const doc = new CadDocument({ name: 'camgaps' });
  doc.kernel = rep; doc.language = 'en';
  doc.addObject('part.box', { name: 'Plate', props: { Length: 60, Width: 40, Height: 10 } });
  doc.addObject('part.cylinder', { name: 'H1', props: { Radius: 3, Height: 10, Placement: { base: [45, 20, 0], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cylinder', { name: 'H2', props: { Radius: 3, Height: 10, Placement: { base: [15, 20, 0], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cut', { name: 'C1', props: { Base: 'Plate', Tool: 'H1' } });
  doc.addObject('part.cut', { name: 'Part', props: { Base: 'C1', Tool: 'H2' } });
  doc.addObject('cam.job', { name: 'Job', props: { Model: 'Part', StockMargin: 3, StockTop: 1 } });
  doc.addObject('cam.tool', { name: 'T1', props: { Job: 'Job', ToolNumber: 1, ToolType: 'endmill', Diameter: 6, FeedRate: 800 } });
  doc.addObject('cam.tool', { name: 'T2', props: { Job: 'Job', ToolNumber: 2, ToolType: 'drill', Diameter: 6, TipAngle: 118 } });
  await doc.recompute();
  return doc;
}

test('area rings: a profile a tool radius off (climb: clockwise outside), a pocket cleared from the middle out', () => {
  const [ring] = areaRings([square], { mode: 'profile', side: 'outside', r: 3, climb: true });
  assert.ok(loopArea(ring) < 0, 'climb outside runs clockwise');
  for (const p of ring) near(distToSquare(p), 3, 0.02);
  assert.ok(loopArea(areaRings([square], { mode: 'profile', r: 3, climb: false })[0]) > 0, 'conventional runs the other way');
  const inside = areaRings([square], { mode: 'profile', side: 'inside', r: 3 })[0];
  for (const p of inside) near(distToSquare(p), 3, 0.02);
  const rings = areaRings([square], { mode: 'pocket', r: 3, step: 2 });
  assert.ok(rings.length >= 3, `${rings.length} rings`);
  const areas = rings.map((r) => Math.abs(loopArea(r)));
  assert.ok(areas.every((a, i) => i === 0 || a > areas[i - 1]), 'innermost first');
  assert.ok(loopArea(rings[0]) > 0, 'climb inside a cleared region runs counter-clockwise');
  near(Math.max(...rings.at(-1).map(distToSquare)), 3, 0.02);
});

test('the area operation slices the job model at each step down, or only at its workplane’s heights', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.area', { name: 'A', props: { Job: 'Job', Tool: 'T1', Mode: 'profile', StepDown: 5 } });
  await doc.recompute();
  const r = ok(doc, 'A');
  const pts = feeds(r.moves);
  assert.ok(pts.length > 8);
  const zs = [...new Set(pts.map((p) => Math.round(p[2] * 1e6) / 1e6))];
  assert.ok(zs.length >= 2, `levels ${zs}`);
  // Round the plate outline (and not into the holes: the holes' rings are inside it, 3 off the hole walls).
  const outer = pts.filter((p) => p[0] < -1 || p[0] > 61 || p[1] < -1 || p[1] > 41);
  assert.ok(outer.length > 4, 'an outside ring');
  doc.addObject('cam.areaWorkplane', { name: 'W', props: { Job: 'Job', Heights: [4] } });
  doc.setProp('A', 'Workplane', 'W');
  await doc.recompute();
  assert.deepEqual([...new Set(feeds(ok(doc, 'A').moves).map((p) => p[2]))], [4], 'only the workplane height');
  assert.equal(ok(doc, 'W').lines.length, 1);
});

test('drag knife: the axis runs a blade offset ahead, and swivels round sharp corners on an arc of that radius', () => {
  const moves = [{ k: 'r', p: [0, 0, 5] }, { k: 'f', p: [0, 0, -1], f: 100 }, { k: 'f', p: [10, 0, -1], f: 500 }, { k: 'f', p: [10, 10, -1], f: 500 }, { k: 'f', p: [10.5, 20, -1], f: 500 }, { k: 'r', p: [10.5, 20, 5] }];
  const out = dressDragKnife(moves, { offset: 1, filterAngle: 20 });
  assert.deepEqual(out[0].p, [1, 0, 5], 'the approach points the blade along the first cut');
  assert.deepEqual(out[1].p, [1, 0, -1]);
  assert.deepEqual(out[2].p, [11, 0, -1], 'the first cut ends one offset past its end');
  const arc = out.filter((m) => m.swivel);
  assert.ok(arc.length >= 3, 'a swivel arc at the 90° corner');
  for (const m of arc) near(Math.hypot(m.p[0] - 10, m.p[1]), 1, 1e-9);
  near(arc.at(-1).p[0], 10); near(arc.at(-1).p[1], 1);
  // The gentle bend (≈ 3°) at (10, 10) is joined straight: no arc there, the axis jumps to the new direction.
  assert.ok(arc.every((m) => m.p[1] < 1.0001), 'arcs only at the sharp corner');
  assert.ok(out.some((m) => !m.swivel && m.k === 'f' && Math.abs(Math.hypot(m.p[0] - 10, m.p[1] - 10) - 1) < 1e-9 && m.p[0] > 10), 'a straight join one offset along the new direction');
  const lifted = dressDragKnife(moves, { offset: 1, filterAngle: 20, pivotHeight: 2 });
  assert.ok(lifted.filter((m) => m.swivel).every((m) => m.p[2] === 1), 'swivels lifted by the pivot height');
});

test('boundary by a solid: only the cuts inside it (or outside it), the tool lifting over the rest', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 20 } });
  doc.addObject('part.box', { name: 'Keep', props: { Length: 40, Width: 60, Height: 30, Placement: { base: [-10, -10, -5], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('cam.dressBoundary', { name: 'B', props: { Base: 'Prof', BoundarySolid: 'Keep' } });
  await doc.recompute();
  const inPts = feeds(ok(doc, 'B').moves);
  assert.ok(inPts.length > 3 && inPts.every((p) => p[0] <= 30 + 1e-6), 'kept inside x ≤ 30');
  doc.setProp('B', 'KeepInside', false);
  await doc.recompute();
  const outPts = feeds(ok(doc, 'B').moves);
  assert.ok(outPts.length > 3 && outPts.every((p) => p[0] >= 30 - 1e-6), 'kept outside x ≥ 30');
  // The plain test: a straight cut across a disc stops at its rim.
  const cut = dressBoundaryBy([{ k: 'r', p: [-10, 0, 1] }, { k: 'f', p: [-10, 0, 0], f: 100 }, { k: 'f', p: [10, 0, 0], f: 100 }], (p) => Math.hypot(p[0], p[1]) <= 5, { step: 0.5 });
  const xs = cut.filter((m) => m.k === 'f').map((m) => m.p[0]);
  assert.ok(Math.min(...xs) >= -5 - 1e-9 && Math.max(...xs) <= 5 + 1e-9 && Math.max(...xs) >= 4.5);
});

test('fixtures: the program repeats at every work offset, in order', async () => {
  assert.deepEqual(fixturesOf(['g55', 'G99', 'G54', 'G55']), ['G55', 'G54']);
  assert.deepEqual(fixturesOf([]), ['G54']);
  const tool = { number: 1, d: 6, type: 'endmill', rpm: 1000, feed: 100, plunge: 50 };
  const ops = [{ name: 'Op', tool, moves: [{ k: 'r', p: [0, 0, 5] }, { k: 'f', p: [0, 0, -1], f: 50 }, { k: 'f', p: [10, 0, -1], f: 100 }] }];
  const one = postProcess({ name: 'P' }, ops);
  assert.match(one, /G80 G54/); assert.equal(one.match(/M3 S/g).length, 1);
  const two = postProcess({ name: 'P', fixtures: ['G55', 'G57'] }, ops);
  assert.match(two, /G80 G55/); assert.match(two, /\nG57\n/);
  assert.equal(two.match(/M3 S/g).length, 2, 'the operations once per fixture');
  assert.equal(two.match(/T1 M6/g).length, 1, 'the same tool stays');
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 20 } });
  doc.setProp('Job', 'Fixtures', ['G54', 'G56']);
  await doc.recompute();
  const g = jobProgram(doc, 'Job');
  assert.match(g, /\nG56\n/);
  assert.equal(g.match(/\(Prof\)|Profile/g).length >= 2, true);
});

test('start point: a closed ring is entered at its corner nearest the point, at every depth; holes start with the nearest', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 4 } });
  doc.addObject('cam.drilling', { name: 'Drill', props: { Job: 'Job', Tool: 'T2' } });
  await doc.recompute();
  const before = ok(doc, 'Prof').moves;
  const at = [70, 50, 0];
  doc.setProp('Prof', 'UseStartPoint', true); doc.setProp('Prof', 'StartPoint', at);
  doc.setProp('Drill', 'UseStartPoint', true); doc.setProp('Drill', 'StartPoint', [0, 20, 0]);
  await doc.recompute();
  const after = ok(doc, 'Prof').moves;
  const first = after.find((m) => m.k === 'f').p;
  const ring = feeds(before);
  const best = Math.min(...ring.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])));
  near(Math.hypot(first[0] - at[0], first[1] - at[1]), best, 1e-6);
  // The same cuts, only started elsewhere: as long, at the same depths.
  near(feeds(after).length, feeds(before).length, 0);
  assert.deepEqual([...new Set(feeds(after).map((p) => p[2]))], [...new Set(feeds(before).map((p) => p[2]))]);
  const cyc = ok(doc, 'Drill').moves.filter((m) => m.k === 'cyc');
  assert.equal(cyc.length, 2); near(cyc[0].p[0], 15, 1e-6);
  // The plain function leaves a path with raw G-code alone.
  const raw = [{ k: 'raw', text: 'M0' }];
  assert.equal(applyStartPoint(raw, [0, 0]), raw);
});

test('job templates: the settings, tools and operations (with dressups) of one job make a new job of another model', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 20, Tabs: 2 } });
  doc.addObject('cam.dressRamp', { name: 'Ramp', props: { Base: 'Prof', Angle: 7 } });
  doc.setProp('Job', 'Fixtures', ['G55']);
  await doc.recompute();
  const tpl = parseJobTemplate(JSON.stringify(jobTemplate(doc, 'Job')));
  assert.ok(tpl);
  assert.equal(tpl.tools.length, 2); assert.equal(tpl.paths.length, 2);
  assert.ok(!JSON.stringify(tpl).includes('"Part"'), 'no model in the template');
  doc.addObject('part.box', { name: 'Other', props: { Length: 30, Width: 30, Height: 8 } });
  const made = jobFromTemplate(doc, tpl, 'Other');
  await doc.recompute();
  assert.equal(made.tools.length, 2); assert.equal(made.paths.length, 2);
  const ramp = doc.get(made.paths[1]);
  assert.equal(ramp.type, 'cam.dressRamp'); assert.equal(ramp.props.Angle, 7); assert.equal(ramp.props.Base, made.paths[0]);
  assert.equal(doc.get(made.paths[0]).props.Tool, made.tools[0]); assert.equal(doc.get(made.paths[0]).props.Tabs, 2);
  assert.deepEqual(doc.get(made.job).props.Fixtures, ['G55']);
  ok(doc, made.job); ok(doc, made.paths[1]);
  assert.equal(parseJobTemplate('{"kind":"x"}'), null);
});

test('copying operations into another job brings the dressup’s path and the tool controllers that job lacks', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 20 } });
  doc.addObject('cam.dressRamp', { name: 'Ramp', props: { Base: 'Prof' } });
  doc.addObject('cam.job', { name: 'Job2', props: { Model: 'Part' } });
  await doc.recompute();
  const made = copyPathsToJob(doc, ['Ramp'], 'Job2');
  await doc.recompute();
  assert.equal(made.length, 1);
  const ramp = doc.get(made[0]); const prof = doc.get(ramp.props.Base);
  assert.equal(prof.props.Job, 'Job2');
  const tool = doc.get(prof.props.Tool);
  assert.equal(tool.props.Job, 'Job2'); assert.equal(tool.props.ToolNumber, 1);
  ok(doc, made[0]);
  // A second copy reuses the tool already there.
  const again = copyPathsToJob(doc, ['Prof'], 'Job2');
  assert.equal(doc.get(again[0]).props.Tool, prof.props.Tool);
});

test('toolbits: a file round trip, libraries merged, the outline closed; edge loops through picked edges', async () => {
  const bit = toolBitOf('Ball 4', { Shape: 'ball', Diameter: 4, Flutes: 2, FluteLength: 12, Length: 40, ShankDiameter: 4, Material: 'carbide', FeedRate: 700 });
  const back = parseToolBit(toolBitText(bit));
  assert.deepEqual(back, bit);
  assert.deepEqual(controllerProps(back), { ToolType: 'ball', Diameter: 4, Flutes: 2, FluteLength: 12, FeedRate: 700 });
  assert.equal(parseToolBit('{"kind":"mycam-toolbit","parameters":{"Diameter":0}}'), null);
  const libs = parseLibraries(librariesText([{ name: 'Mine', bits: [bit] }]));
  assert.equal(libs[0].bits[0].name, 'Ball 4');
  const merged = mergeLibraries([standardLibrary()], [...libs, { name: 'Standard', bits: [bit] }]);
  assert.deepEqual(merged.map((l) => l.name), ['Standard', 'Mine']);
  assert.equal(merged[0].bits.length, standardLibrary().bits.length + 1);
  for (const type of ['endmill', 'ball', 'bullnose', 'drill', 'vbit']) {
    const o = toolBitOutline({ type, d: 6, rc: 1, tip: 90, fluteLength: 20, length: 50, shank: 6 });
    assert.deepEqual(o[0], o.at(-1), `${type} closed`);
    near(Math.max(...o.map((p) => p[0])), 3, 1e-9); near(Math.max(...o.map((p) => p[2])), 50, 1e-9); near(Math.min(...o.map((p) => p[2])), 0, 1e-9);
  }
  assert.deepEqual(chooseLoop([{ edges: [0, 1, 2, 3], horizontal: false }, { edges: [3, 4, 5, 6], horizontal: true }], [3]), [3, 4, 5, 6]);
  assert.equal(chooseLoop([{ edges: [0, 1], horizontal: true }], [5]), null);
  const doc = await plateDoc();
  const shape = doc.results.get('Plate').shape;
  const top = shape.edges.findIndex((e) => Math.abs(e.startPoint.z - 10) < 1e-9 && Math.abs(e.endPoint.z - 10) < 1e-9);
  const loop = edgeLoopOf(shape, [top]);
  assert.equal(loop.length, 4);
  for (const i of loop) { const e = shape.edges[i]; near(e.startPoint.z, 10); near(e.endPoint.z, 10); }
});

test('the commands are labelled in both languages, in the CAM menus and toolbar drop-downs, each with its own icon', () => {
  const wb = WORKBENCHES.get('cam');
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  const inBars = new Set(wb.toolbars.flatMap((b) => b.items).flatMap((it) => (typeof it === 'string' ? [it] : it?.flyout ?? [])));
  const ids = Object.values(CAM_GAP_COMMANDS).flat();
  assert.equal(ids.length, 19);
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c?.ko && c.en && c.tipKo && c.tipEn, `${id} labelled`);
    assert.ok(c.icon.startsWith('cam'), `${id} icon ${c.icon}`);
    assert.ok(inMenus.has(id), `${id} in a menu`);
    assert.ok(inBars.has(id), `${id} in a toolbar drop-down`);
  }
  assert.equal(new Set(ids.map((id) => COMMANDS.get(id).icon)).size, ids.length);
});
