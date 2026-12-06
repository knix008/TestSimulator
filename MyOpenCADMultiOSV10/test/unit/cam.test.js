// CAM workbench: toolpaths checked against the geometry they come from (a profile runs one tool radius off the
// part, a pocket stays inside its floor less the tool radius, drilling hits the hole centres, a helix stays in
// its hole), dressups, the stock simulation, the cycle time and the posted G-code read back.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { typeOf } from '../../src/core/types.js';
import { segDist, loopArea, insideRegion } from '../../src/cad/cam-geom.js';
import { parseGcode } from '../../src/cad/cam-post.js';
import { expandMoves, toolOf, pathStats } from '../../src/wb/cam-lib.js';
import { passesOf, dressRamp, dressLead, dressDogbone, dressTabs, contours } from '../../src/wb/cam-paths.js';
import { postProcess, cycleTime, POSTS } from '../../src/wb/cam-gcode.js';
import { jobProgram, jobPaths } from '../../src/wb/cam.js';

before(async () => { await loadKernel(); });

/** A 60 × 40 × 10 plate with a 20 × 20 pocket 6 deep, a through hole Ø6 at (45, 20) and a blind hole Ø8 4 deep at (45, 8). */
async function plateDoc() {
  const doc = new CadDocument({ name: 'cam' });
  doc.kernel = rep; doc.language = 'en';
  doc.addObject('part.box', { name: 'Plate', props: { Length: 60, Width: 40, Height: 10 } });
  doc.addObject('part.box', { name: 'PocketTool', props: { Length: 20, Width: 20, Height: 10, Placement: { base: [10, 10, 4], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cut', { name: 'Cut1', props: { Base: 'Plate', Tool: 'PocketTool' } });
  doc.addObject('part.cylinder', { name: 'Hole1', props: { Radius: 3, Height: 10, Placement: { base: [45, 20, 0], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cut', { name: 'Cut2', props: { Base: 'Cut1', Tool: 'Hole1' } });
  doc.addObject('part.cylinder', { name: 'Hole2', props: { Radius: 4, Height: 10, Placement: { base: [45, 8, 6], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cut', { name: 'Part', props: { Base: 'Cut2', Tool: 'Hole2' } });
  doc.addObject('cam.job', { name: 'Job', props: { Model: 'Part', StockMargin: 3, StockTop: 1 } });
  doc.addObject('cam.tool', { name: 'T1', props: { Job: 'Job', ToolNumber: 1, ToolType: 'endmill', Diameter: 6, FeedRate: 800, PlungeRate: 200, SpindleSpeed: 12000 } });
  doc.addObject('cam.tool', { name: 'T2', props: { Job: 'Job', ToolNumber: 2, ToolType: 'drill', Diameter: 6, TipAngle: 118, PlungeRate: 150 } });
  doc.addObject('cam.tool', { name: 'T3', props: { Job: 'Job', ToolNumber: 3, ToolType: 'chamfer', Diameter: 8, TipAngle: 90 } });
  doc.addObject('cam.tool', { name: 'T4', props: { Job: 'Job', ToolNumber: 4, ToolType: 'ball', Diameter: 4 } });
  await doc.recompute();
  return doc;
}

const faceIndex = (doc, pred) => {
  const faces = doc.results.get('Part').shape.faces;
  const i = faces.findIndex(pred);
  return `Face${i + 1}`;
};

const ok = (doc, name) => { const r = doc.results.get(name); assert.ok(r && !r.error, `${name}: ${r?.error}`); return r; };
const feedPoints = (moves) => expandMoves(moves).filter((m) => m.k === 'f').map((m) => m.p);

test('the CAM workbench is registered with its commands, types and own icons', () => {
  const wb = WORKBENCHES.get('cam');
  assert.equal(wb.order, 75); assert.equal(wb.icon, 'camWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('cam.'));
  assert.ok(ids.length >= 20, `${ids.length} commands`);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c.ko && c.en, id); assert.ok(c.icon.startsWith('cam'), `${id}: ${c.icon}`); }
  for (const t of ['cam.job', 'cam.tool', 'cam.facing', 'cam.profile', 'cam.pocket', 'cam.adaptive', 'cam.drilling', 'cam.engrave', 'cam.helix', 'cam.surface', 'cam.chamfer', 'cam.thread', 'cam.dressTabs', 'cam.dressRamp', 'cam.dressLead', 'cam.dressDogbone', 'cam.simulation']) assert.ok(typeOf(t), t);
});

test('the job finds the stock, the holes and the origin', async () => {
  const doc = await plateDoc();
  const r = ok(doc, 'Job');
  assert.deepEqual([r.job.stock.x0, r.job.stock.y0, r.job.stock.z0, r.job.stock.x1, r.job.stock.y1, r.job.stock.z1].map((v) => Math.round(v * 1e6) / 1e6), [-3, -3, 0, 63, 43, 11]);
  assert.deepEqual(r.job.origin.map((v) => Math.round(v * 1e6) / 1e6), [30, 20, 11]);
  const holes = r.job.model.holes().sort((a, b) => a.r - b.r);
  assert.equal(holes.length, 2);
  assert.ok(Math.abs(holes[0].x - 45) < 1e-6 && Math.abs(holes[0].y - 20) < 1e-6 && Math.abs(holes[0].r - 3) < 1e-6 && holes[0].through);
  assert.ok(Math.abs(holes[1].y - 8) < 1e-6 && Math.abs(holes[1].r - 4) < 1e-6 && !holes[1].through && Math.abs(holes[1].bottom - 6) < 1e-6);
  assert.deepEqual(doc.childrenOf(doc.get('Job')).sort(), ['T1', 'T2', 'T3', 'T4']);
});

test('an outside profile runs one tool radius off the outline, climb (clockwise), with tabs', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 4 } });
  await doc.recompute();
  const r = ok(doc, 'Prof');
  const outline = [[0, 0], [60, 0], [60, 40], [0, 40]];
  const dist = (p) => Math.min(...outline.map((a, i) => segDist(p, a, outline[(i + 1) % 4])));
  const pts = feedPoints(r.moves).filter((p) => p[2] < 10.5);
  assert.ok(pts.length > 8);
  for (const p of pts) assert.ok(Math.abs(dist(p) - 3) < 0.01, `point ${p} at ${dist(p)}`);
  // Levels 11 → 0 in steps no deeper than 4; the last at the bottom.
  const zs = [...new Set(pts.map((p) => Math.round(p[2] * 1e6) / 1e6))].sort((a, b) => b - a);
  assert.deepEqual(zs, [7.333333, 3.666667, 0]);
  const pass = passesOf(r.moves).find((p) => p.closed && Math.abs(p.z) < 1e-9);
  assert.ok(loopArea(pass.points.slice(0, -1)) < 0, 'climb milling round the outside is clockwise');
  assert.ok(r.lines.some((l) => l.color === '#e5484d') && r.lines.some((l) => l.color === '#2fb344'), 'rapids and cuts in their colours');
  // Tabs: the bottom pass lifts to 2 mm in four places.
  doc.setProp('Prof', 'Tabs', 4);
  await doc.recompute();
  const t = ok(doc, 'Prof');
  const bottom = feedPoints(t.moves).filter((p) => Math.abs(p[2] - 2) < 1e-9);
  assert.ok(bottom.length >= 8, 'tab tops at 2 mm');
  for (const p of bottom) assert.ok(Math.abs(dist(p) - 3) < 0.01);
});

test('an inside profile and a pocket stay inside the floor less the tool radius', async () => {
  const doc = await plateDoc();
  const floor = faceIndex(doc, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 4) < 1e-6);
  for (const pattern of ['offset', 'zigzag']) {
    const name = `Pocket_${pattern}`;
    doc.addObject('cam.pocket', { name, props: { Job: 'Job', Tool: 'T1', Base: [{ obj: 'Part', subs: [floor] }], Pattern: pattern, StepOver: 40, StepDown: 3 } });
    await doc.recompute();
    const r = ok(doc, name);
    const cut = feedPoints(r.moves).filter((p) => p[2] < 10 - 1e-9);
    assert.ok(cut.length > 10, `${pattern}: ${cut.length} points`);
    for (const p of cut) assert.ok(p[0] >= 13 - 1e-6 && p[0] <= 27 + 1e-6 && p[1] >= 13 - 1e-6 && p[1] <= 27 + 1e-6, `${pattern}: ${p}`);
    assert.ok(cut.some((p) => Math.abs(p[2] - 4) < 1e-9), `${pattern}: reaches the floor`);
    assert.ok(cut.some((p) => Math.abs(p[0] - 13) < 1e-6) && cut.some((p) => Math.abs(p[1] - 27) < 1e-6), `${pattern}: reaches the walls`);
    assert.ok(Math.min(...cut.map((p) => p[2])) > 4 - 1e-9);
  }
  doc.addObject('cam.profile', { name: 'Inside', props: { Job: 'Job', Tool: 'T1', Base: [{ obj: 'Part', subs: [floor] }], Side: 'inside', StepDown: 10 } });
  await doc.recompute();
  const pts = feedPoints(ok(doc, 'Inside').moves).filter((p) => p[2] < 10);
  for (const p of pts) assert.ok(Math.abs(Math.max(Math.abs(p[0] - 20), Math.abs(p[1] - 20)) - 7) < 1e-6, `${p}`);
  const pass = passesOf(ok(doc, 'Inside').moves).find((p) => p.closed);
  assert.ok(loopArea(pass.points.slice(0, -1)) > 0, 'climb inside a pocket is counter-clockwise');
});

test('facing and adaptive clearing stay out of the part', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.facing', { name: 'Face', props: { Job: 'Job', Tool: 'T1' } });
  doc.addObject('cam.adaptive', { name: 'Adapt', props: { Job: 'Job', Tool: 'T1', StepDown: 5, StockToLeave: 0.2, StepOver: 20 } });
  await doc.recompute();
  const f = feedPoints(ok(doc, 'Face').moves);
  assert.ok(f.length > 4 && f.every((p) => Math.abs(p[2] - 10) < 1e-9), 'facing at the model top');
  const ys = f.map((p) => p[1]);
  assert.ok(Math.min(...ys) - 3 <= -3 + 1e-6 && Math.max(...ys) + 3 >= 43 - 1e-6, 'covers the stock');
  const a = feedPoints(ok(doc, 'Adapt').moves).filter((p) => p[2] < 10);
  assert.ok(a.length > 10);
  const part = [[0, 0], [60, 0], [60, 40], [0, 40]];
  for (const p of a) {
    const inside = insideRegion([part], p);
    const d = Math.min(...part.map((q, i) => segDist(p, q, part[(i + 1) % 4])));
    assert.ok(!inside && d >= 3.2 - 0.01, `adaptive point ${p} ${d}`);
  }
});

test('drilling hits the hole centres; helix and thread milling stay in their holes', async () => {
  const doc = await plateDoc();
  doc.addObject('cam.drilling', { name: 'Drill', props: { Job: 'Job', Tool: 'T2', PeckDepth: 2 } });
  doc.addObject('cam.helix', { name: 'Helix', props: { Job: 'Job', Tool: 'T1', StepDown: 1 } });
  doc.addObject('cam.thread', { name: 'Thread', props: { Job: 'Job', Tool: 'T4', Pitch: 1.25 } });
  await doc.recompute();
  const d = ok(doc, 'Drill');
  const cyc = d.moves.filter((m) => m.k === 'cyc');
  // The Ø6 drill finds the Ø6 hole (the Ø8 one is too far off the tool).
  assert.equal(cyc.length, 1);
  assert.deepEqual(cyc[0].p.slice(0, 2), [45, 20]);
  const tip = 3 / Math.tan((59 * Math.PI) / 180);
  assert.ok(Math.abs(cyc[0].p[2] - (0 - 1 - tip)) < 1e-6, 'through hole: break-through plus the tip');
  assert.equal(cyc[0].cycle, 'peck');
  const xs = expandMoves(d.moves).filter((m) => m.p && m.p[2] < 10);
  for (const m of xs) assert.ok(Math.hypot(m.p[0] - 45, m.p[1] - 20) < 1e-9);
  // Picking the Ø8 hole's face drills it instead.
  const big = faceIndex(doc, (f) => f.geomType === 'CYLINDRE' && f.boundingBox.bounds[0][2] > 5);
  doc.setProp('Drill', 'Base', [{ obj: 'Part', subs: [big] }]);
  await doc.recompute();
  const c2 = ok(doc, 'Drill').moves.filter((m) => m.k === 'cyc');
  assert.equal(c2.length, 1); assert.deepEqual(c2[0].p, [45, 8, 6]);
  // Helix: only the Ø8 hole is larger than the Ø6 tool; the centre path is a circle of radius 1.
  const h = feedPoints(ok(doc, 'Helix').moves).filter((p) => p[2] < 10);
  assert.ok(h.length > 50);
  for (const p of h) { const rr = Math.hypot(p[0] - 45, p[1] - 8); assert.ok(rr <= 1 + 1e-6, `helix ${p}`); }
  assert.ok(Math.abs(Math.min(...h.map((p) => p[2])) - 6) < 1e-6, 'helix to the blind bottom');
  // Thread: both holes, at the major radius less the tool radius.
  const th = feedPoints(ok(doc, 'Thread').moves).filter((p) => Math.hypot(p[0] - 45, p[1] - 20) > 1e-6 && Math.hypot(p[0] - 45, p[1] - 8) > 1e-6);
  assert.ok(th.length > 50);
  for (const p of th) {
    const r1 = Math.hypot(p[0] - 45, p[1] - 20); const r2 = Math.hypot(p[0] - 45, p[1] - 8);
    const want = (r1 < r2 ? 6 : 8) / 2 + (1.0825 * 1.25) / 2 - 2;
    assert.ok(Math.abs(Math.min(r1, r2) - want) < 1e-6, `thread ${p}`);
  }
});

test('engraving follows a draft wire; chamfer runs round the top edges', async () => {
  const doc = await plateDoc();
  doc.addObject('draft.wire', { name: 'Text', props: { Points: [[5, 35, 10], [25, 35, 10], [25, 38, 10]], MakeFace: false } });
  doc.addObject('cam.engrave', { name: 'Eng', props: { Job: 'Job', Tool: 'T3', Shapes: ['Text'], Depth: 0.4 } });
  doc.addObject('cam.chamfer', { name: 'Ch', props: { Job: 'Job', Tool: 'T3', ChamferWidth: 1, ExtraDepth: 0.5 } });
  await doc.recompute();
  const e = feedPoints(ok(doc, 'Eng').moves).filter((p) => p[2] < 10);
  assert.ok(e.length >= 3);
  for (const p of e) { assert.ok(Math.abs(p[2] - 9.6) < 1e-9); assert.ok(segDist(p, [5, 35], [25, 35]) < 1e-6 || segDist(p, [25, 35], [25, 38]) < 1e-6, `${p}`); }
  const c = feedPoints(ok(doc, 'Ch').moves);
  assert.ok(c.every((p) => Math.abs(p[2] - 8.5) < 1e-9), 'chamfer tip 1.5 below the top');
  // The outer edge: 0.5 mm outside; the Ø6 hole: 0.5 mm inside its wall.
  const outline = [[0, 0], [60, 0], [60, 40], [0, 40]];
  const outer = c.filter((p) => !insideRegion([outline], p));
  assert.ok(outer.length > 4);
  for (const p of outer) assert.ok(Math.abs(Math.min(...outline.map((a, i) => segDist(p, a, outline[(i + 1) % 4]))) - 0.5) < 0.01);
  const inHole = c.filter((p) => Math.hypot(p[0] - 45, p[1] - 20) < 3);
  assert.ok(inHole.length > 4);
  for (const p of inHole) assert.ok(Math.abs(Math.hypot(p[0] - 45, p[1] - 20) - 2.5) < 0.02, `${p}`);
});

test('3D surface: drop cutter rides on the part, waterlines follow contours', async () => {
  const doc = new CadDocument({ name: 'dome' });
  doc.kernel = rep; doc.language = 'en';
  doc.addObject('part.sphere', { name: 'Ball', props: { Radius: 10 } });
  doc.addObject('part.box', { name: 'Cutter', props: { Length: 40, Width: 40, Height: 20, Placement: { base: [-20, -20, -20], axis: [0, 0, 1], angle: 0 } } });
  doc.addObject('part.cut', { name: 'Dome', props: { Base: 'Ball', Tool: 'Cutter' } });
  doc.addObject('cam.job', { name: 'Job', props: { Model: 'Dome', StockMargin: 2, StockTop: 1 } });
  doc.addObject('cam.tool', { name: 'Ball4', props: { Job: 'Job', ToolType: 'ball', Diameter: 4 } });
  doc.addObject('cam.surface', { name: 'Drop', props: { Job: 'Job', Tool: 'Ball4', StepOver: 50, SampleInterval: 0.5 } });
  doc.addObject('cam.surface', { name: 'Water', props: { Job: 'Job', Tool: 'Ball4', Strategy: 'waterline', StepDown: 2, SampleInterval: 0.5 } });
  await doc.recompute();
  const pts = feedPoints(ok(doc, 'Drop').moves);
  assert.ok(pts.length > 50);
  // A ball of radius 2 on a sphere of radius 10: its centre stays 12 from the sphere's centre (or above the floor).
  for (const p of pts) {
    const c = [p[0], p[1], p[2] + 2];
    const d = Math.hypot(...c);
    if (Math.hypot(p[0], p[1]) < 11 && p[2] > 0.05) assert.ok(Math.abs(d - 12) < 0.08, `ball centre ${c} at ${d}`);
    assert.ok(d >= 12 - 0.08 || p[2] <= 0.05 + 1e-9, `no gouge at ${p}`);
  }
  const w = passesOf(ok(doc, 'Water').moves).filter((p) => p.z > 0.5);
  assert.ok(w.length >= 2);
  for (const pass of w) for (const p of pass.points) { const rr = Math.hypot(p[0], p[1]); const want = Math.sqrt(Math.max(0, 144 - (pass.z + 2) ** 2)); assert.ok(Math.abs(rr - want) < 0.35, `waterline z ${pass.z}: r ${rr} want ${want}`); }
});

test('marching squares close a contour round a bump', () => {
  const nx = 21; const z = new Float64Array(nx * nx);
  for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = Math.max(0, 5 - Math.hypot(i - 10, j - 10));
  const c = contours({ nx, ny: nx, hx: 1, hy: 1, x0: -10, y0: -10, z }, 2);
  assert.equal(c.length, 1);
  for (const p of c[0]) assert.ok(Math.abs(Math.hypot(p[0], p[1]) - 3) < 0.2);
});

test('dressups: ramp, lead in/out, dogbone and tabs', async () => {
  const doc = await plateDoc();
  const floor = faceIndex(doc, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 4) < 1e-6);
  doc.addObject('cam.profile', { name: 'In', props: { Job: 'Job', Tool: 'T1', Base: [{ obj: 'Part', subs: [floor] }], Side: 'inside', StepDown: 3 } });
  doc.addObject('cam.dressDogbone', { name: 'Dog', props: { Base: 'In' } });
  doc.addObject('cam.dressRamp', { name: 'Ramp', props: { Base: 'Dog', Angle: 10 } });
  await doc.recompute();
  const base = ok(doc, 'In'); const dog = ok(doc, 'Dog'); const ramp = ok(doc, 'Ramp');
  // Dogbones reach r (√2 − 1) further into each corner: the corner of the pocket is touched.
  const far = feedPoints(dog.moves).filter((p) => p[2] < 10).map((p) => Math.hypot(p[0] - 20, p[1] - 20));
  assert.ok(Math.abs(Math.max(...far) - (Math.SQRT2 * 10 - 3)) < 1e-6, `dogbone reach ${Math.max(...far)}`);
  assert.ok(dog.moves.length > base.moves.length);
  // No straight plunge left below the start height.
  let pos = null;
  for (const m of expandMoves(ramp.moves)) { if (pos && m.k === 'f' && m.p[2] < pos[2] - 1e-9 && m.p[2] < 9.5) assert.ok(Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1]) > 1e-6, 'ramped'); pos = m.p; }
  assert.deepEqual(doc.childrenOf(doc.get('Job')).filter((n) => !n.startsWith('T')), ['Ramp']);
  // Lead in/out: tangent arcs of the given radius before the first and after the last cut.
  const moves = [{ k: 'r', p: [0, 0, 5] }, { k: 'f', p: [0, 0, -1], f: 100 }, { k: 'f', p: [10, 0, -1], f: 500 }, { k: 'r', p: [10, 0, 5] }];
  const led = dressLead(moves, { radius: 2, side: 'left' });
  const first = led.find((m) => m.k === 'f');
  assert.ok(Math.abs(first.p[0] - -2) < 1e-9 && Math.abs(first.p[1] - 2) < 1e-9, `lead-in starts at ${first.p}`);
  const up = led.findIndex((m, i) => i > 0 && m.k === 'r' && m.p[2] === 5 && i > 2);
  assert.ok(Math.abs(led[up].p[0] - 12) < 1e-9 && Math.abs(led[up].p[1] - 2) < 1e-9, `lead-out ends at ${led[up].p}`);
  const tabs = dressTabs(base.moves, { count: 3, width: 4, height: 2, tool: toolOf({ Diameter: 6 }) });
  assert.ok(feedPoints(tabs).some((p) => Math.abs(p[2] - 6) < 1e-9), 'tabs at floor + 2');
  assert.ok(dressRamp([], {}).length === 0 && dressDogbone([], { tool: toolOf({}) }).length === 0);
});

test('the simulation removes material and finds no gouges for a correct program', async () => {
  const doc = await plateDoc();
  const floor = faceIndex(doc, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 4) < 1e-6);
  doc.addObject('cam.facing', { name: 'Face', props: { Job: 'Job', Tool: 'T1' } });
  doc.addObject('cam.pocket', { name: 'Pocket', props: { Job: 'Job', Tool: 'T1', Base: [{ obj: 'Part', subs: [floor] }], StepDown: 3 } });
  doc.addObject('cam.profile', { name: 'Prof', props: { Job: 'Job', Tool: 'T1', StepDown: 6 } });
  doc.addObject('cam.drilling', { name: 'Drill', props: { Job: 'Job', Tool: 'T2' } });
  doc.addObject('cam.simulation', { name: 'Sim', props: { Job: 'Job', CellSize: 1 } });
  await doc.recompute();
  const s = ok(doc, 'Sim');
  assert.equal(s.sim.gouges, 0, 'no gouges');
  assert.equal(s.sim.rapidCuts, 0, 'rapids stay in the air');
  // Removed: the 1 mm skin on top, the pocket (≈ 20 × 20 × 6 less the corners), the margin round the part, the hole.
  const stock = 66 * 46 * 11; const part = 60 * 40 * 10 - 20 * 20 * 6 - Math.PI * 9 * 10 - Math.PI * 16 * 4;
  assert.ok(s.sim.after < stock * 0.8 && s.sim.after > part * 0.97, `left ${s.sim.after} (part ${part})`);
  assert.equal(s.mesh.colors.length, s.mesh.vertices.length, 'per-vertex colours');
  assert.ok(s.info.time > 0);
  // A gouge: the profile run inside the part is caught.
  doc.addObject('cam.profile', { name: 'Bad', props: { Job: 'Job', Tool: 'T1', Side: 'inside', StepDown: 10 } });
  doc.addObject('cam.simulation', { name: 'Sim2', props: { Job: 'Job', Operations: ['Bad'], CellSize: 1 } });
  await doc.recompute();
  assert.ok(ok(doc, 'Sim2').sim.gouges > 0, 'gouge found');
});

test('a cylindrical stock is trimmed to its circle', async () => {
  const doc = await plateDoc();
  doc.setProp('Job', 'StockType', 'cylinder');
  doc.addObject('cam.simulation', { name: 'Sim', props: { Job: 'Job', CellSize: 2 } });
  await doc.recompute();
  const s = ok(doc, 'Sim'); const st = ok(doc, 'Job').job.stock;
  assert.equal(st.kind, 'cylinder');
  assert.ok(Math.abs(s.sim.before - s.sim.volume) / s.sim.volume < 0.05, `cylinder volume ${s.sim.before} vs ${s.sim.volume}`);
});

test('G-code: every post writes a program that reads back to the same path, in mm and inches', async () => {
  const doc = await plateDoc();
  const floor = faceIndex(doc, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 4) < 1e-6);
  doc.addObject('cam.pocket', { name: 'Pocket', props: { Job: 'Job', Tool: 'T1', Base: [{ obj: 'Part', subs: [floor] }], StepDown: 3 } });
  doc.addObject('cam.drilling', { name: 'Drill', props: { Job: 'Job', Tool: 'T2', PeckDepth: 3 } });
  await doc.recompute();
  const paths = jobPaths(doc, 'Job');
  assert.deepEqual(paths.map((p) => p.name), [doc.get('Pocket').label, doc.get('Drill').label]);
  const origin = ok(doc, 'Job').job.origin;
  for (const post of POSTS) {
    for (const units of ['mm', 'inch']) {
      const text = postProcess({ name: 'TEST', origin, units, post }, paths);
      assert.ok(!/undefined|NaN/.test(text), `${post} ${units}: clean`);
      assert.ok(text.includes(units === 'inch' ? 'G20' : 'G21'));
      if (post === 'generic') { assert.match(text, /T2 M6/); assert.match(text, /G98 G83 /); assert.match(text, /M30/); } else assert.ok(!/G8[1-3]/.test(text), `${post}: cycles written as moves`);
      const read = parseGcode(text);
      // Every cutting point of the toolpaths (in program coordinates) appears in the replay in order.
      const want = paths.flatMap((p) => expandMoves(p.moves)).filter((m) => m.p && m.k === 'f').map((m) => m.p.map((v, i) => v - origin[i]));
      const got = read.filter((m) => m.k === 'f').map((m) => m.p);
      let j = 0;
      const tol = units === 'inch' ? 25.4e-4 : 1e-3;
      for (const w of want) {
        while (j < got.length && Math.hypot(got[j][0] - w[0], got[j][1] - w[1], got[j][2] - w[2]) > tol) j++;
        assert.ok(j < got.length, `${post} ${units}: point ${w} replayed`);
      }
    }
  }
  const text = jobProgram(doc, 'Job');
  assert.match(text, /^%\n\(Job\)/);
  doc.setProp('Job', 'PostProcessor', 'printer');
  await doc.recompute();
  assert.match(jobProgram(doc, 'Job'), /^; Job/);
});

test('cycle time adds feeds, rapids and tool changes', () => {
  const t1 = toolOf({ ToolNumber: 1, FeedRate: 600 }); const t2 = toolOf({ ToolNumber: 2, FeedRate: 300 });
  const a = { tool: t1, moves: [{ k: 'r', p: [0, 0, 10] }, { k: 'f', p: [0, 0, 0], f: 600 }, { k: 'f', p: [100, 0, 0], f: 600 }] };
  const b = { tool: t2, moves: [{ k: 'f', p: [100, 30, 0], f: 300 }] };
  const ct = cycleTime([a, b], { rapid: 6000, toolChange: 8 });
  // 110 mm at 600 → 11 s, 30 mm at 300 → 6 s, one tool change 8 s.
  assert.ok(Math.abs(ct.cutting - 17) < 1e-9 && ct.changes === 1 && Math.abs(ct.total - 25) < 1e-9, JSON.stringify(ct));
  assert.ok(Math.abs(pathStats(a.moves, 6000).time - 11) < 1e-9);
});

test('the commands work through the app API: job, tool, operations, cycle time and export', async () => {
  const doc = await plateDoc();
  doc.removeObjects(['T1', 'T2', 'T3', 'T4', 'Job']);
  await doc.recompute();
  let selection = [{ obj: 'Part', sub: '' }];
  const saved = []; const reports = [];
  const app = {
    lang: () => 'en', hasDoc: () => true, doc: () => doc,
    selectedObjects: () => [...new Set(selection.map((s) => s.obj))], selection: () => selection,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape), result: (n) => doc.results.get(n) ?? null,
    create: async (type, { props }) => { const o = doc.addObject(type, { props }); await doc.recompute(); return o.name; },
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    select: (list) => { selection = list.map((n) => ({ obj: n, sub: '' })); }, openTask: () => {},
    notify: () => {}, report: (t) => reports.push(t), saveFile: async (name, text) => { saved.push({ name, text }); return name; },
  };
  assert.ok(COMMANDS.get('cam.job').enabled(app));
  const job = await COMMANDS.get('cam.job').run(app);
  assert.equal(doc.get(job).type, 'cam.job');
  assert.equal(doc.ofType('cam.tool').filter((t) => t.props.Job === job).length, 1, 'a default tool');
  const floor = faceIndex(doc, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 4) < 1e-6);
  selection = [{ obj: 'Part', sub: floor }];
  assert.ok(COMMANDS.get('cam.pocket').enabled(app));
  const pocket = await COMMANDS.get('cam.pocket').run(app);
  assert.equal(doc.get(pocket).props.Job, job);
  assert.deepEqual(doc.get(pocket).props.Base, [{ obj: 'Part', subs: [floor] }]);
  selection = [{ obj: pocket, sub: '' }];
  const ramp = await COMMANDS.get('cam.dressRamp').run(app);
  assert.equal(doc.get(ramp).props.Base, pocket);
  selection = [{ obj: job, sub: '' }];
  await COMMANDS.get('cam.profileTabs').run(app);
  const ct = await COMMANDS.get('cam.cycleTime').run(app);
  assert.ok(ct.total > 0 && reports.length >= 3);
  await COMMANDS.get('cam.exportGcode').run(app);
  assert.equal(saved.length, 1);
  assert.match(saved[0].name, /\.ngc$/);
  assert.ok(parseGcode(saved[0].text).filter((m) => m.k === 'f').length > 20);
});
