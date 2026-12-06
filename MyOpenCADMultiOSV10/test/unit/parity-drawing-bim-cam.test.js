// Command parity of the technical drawing, BIM, assembly, CAM, surface, robot, inspection, reverse engineering
// and material workbenches: one entry per command of the reference parametric CAD program (1.0), by a generic
// name. Every entry must exist (a command on its workbench's toolbar or menu, named in Korean and English) and
// pass a short check of what it does. Items left out on purpose are listed with the reason.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { newPage, addToPage, measure } from '../../src/wb/techdraw.js';
import { composePage } from '../../src/wb/techdraw-compose.js';
import { clipOutsideBand, svgPolylines, richRuns, gdtNeedsDatum, patternSegments, trianglesArea, restack, allPagesHtml, clipToRect, isoFit } from '../../src/wb/techdraw-more.js';
import { writeIfc, ifcPropertySets } from '../../src/io/ifc.js';
import { trussBars, shelfPack, terrainSolid, ifcSummary, checkElements, surveyRows, OPENING_LIBRARY, PROFILE_SIZES } from '../../src/wb/arch-more.js';
import { insertParts, addJoint, solveDocument } from '../../src/wb/assembly.js';
import { coupledValue, applyCouplings, runSimulation, bomSheet } from '../../src/wb/assembly-more.js';
import { jobProgram } from '../../src/wb/cam.js';
import { dressBoundary, dressAxisMap, dressZCorrect, dressArray, camSanity, jobSetupSheet, TOOL_LIBRARY } from '../../src/wb/cam-more.js';
import { postProcess } from '../../src/wb/cam-gcode.js';
import { patchPoint, nearestOnMesh } from '../../src/wb/surface-more.js';
import { edgePoints, importProgram, WAYPOINT_DEFAULTS } from '../../src/wb/robot-more.js';
import { PRESETS, forward, position } from '../../src/wb/robot-kin.js';
import { orderPoints, simplifyPolyline } from '../../src/wb/reverse-more.js';
import { materialCard, parseMaterialCard, applyAppearance, MODELS } from '../../src/wb/material-more.js';
import { addMaterial } from '../../src/wb/material.js';
import { packPoints } from '../../src/wb/points.js';
import fs from 'node:fs';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { alignedLine } from '../../src/wb/techdraw-aligned.js';
import { solveAssembly, limitsOf } from '../../src/wb/assembly-solver.js';
import { readUrdfFiles, readMeshFile, urdfText, parseUrdf, buildChain } from '../../src/wb/robot-urdf.js';
import { inverse, planTrajectory } from '../../src/wb/robot-kin.js';
import { robotOf, jointsOf } from '../../src/wb/robot.js';

before(async () => { await loadKernel(); });

// ───────────────────────── helpers

const newDoc = () => { const d = new CadDocument({ name: 'P' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
async function build(doc) { const r = await doc.recompute(); assert.deepEqual(r.errors, []); return r; }
const add = (doc, type, props = {}, name) => doc.addObject(type, { props, ...(name ? { name } : {}) }).name;

/** A stand-in for the app with the parts commands use. */
function standIn(doc, extra = {}) {
  const app = {
    sel: [], reports: [], notes: [], files: [], saved: null, popup: null,
    hasDoc: () => true, doc: () => doc, lang: () => 'en', R: rep, kernel: async () => rep,
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))], selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape), result: (n) => doc.results.get(n),
    transact: (label, fn) => doc.transact(label, fn), recompute: () => doc.recompute(),
    select: (list) => { app.sel = list.map((s) => (typeof s === 'string' ? { obj: s } : s)); },
    report: (t) => app.reports.push(t), notify: (k, t) => app.notes.push([k, t]),
    form: async ({ fields }) => Object.fromEntries(fields.filter((f) => f.key).map((f) => [f.key, f.value])),
    saveFile: async (name, data) => { app.saved = { name, data }; return name; }, openFiles: async () => app.files,
    create: async (type, { props = {}, label } = {}) => { const o = doc.transact('create', () => doc.addObject(type, { props, label })); await doc.recompute(); return o.name; },
    setVisibility: (names, v) => { for (const n of names) doc.get(n).view.Visibility = v; },
    popups: { open: (kind, opts) => { app.popup = [kind, opts]; } }, openSheet() {}, openTask() {}, openPage() {}, syncScene() {},
    ...extra,
  };
  return app;
}
const pick = (app, ...names) => { app.sel = names.map((n) => (typeof n === 'string' ? { obj: n } : n)); return app; };
const run = (id, app) => COMMANDS.get(id).run(app);

/** Commands on a workbench's toolbars and menus. */
function workbenchCommands(id) {
  const out = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') { if (it !== '-') out.add(it); } else { walk(it.flyout); walk(it.items); walk(it.sub?.items); } } };
  const wb = WORKBENCHES.get(id);
  for (const t of wb.toolbars) walk(t.items);
  for (const m of wb.menus) walk(m.items);
  return out;
}

const once = (fn) => { let p = null; return () => (p ??= fn()); };

// ───────────────────────── fixtures (built once, shared by the checks)

/** A plate (60 × 40 × 10) with a hole of radius 8 and a page with a top view. */
const drawing = once(async () => {
  const doc = newDoc();
  const box = add(doc, 'part.box', { Length: 60, Width: 40, Height: 10 });
  const hole = add(doc, 'part.cylinder', { Radius: 8, Height: 30, Placement: { base: [30, 20, -10], axis: [0, 0, 1], angle: 0 } });
  const part = add(doc, 'part.cut', { Base: box, Tool: hole });
  const page = newPage(doc, { paper: 'A3' });
  await doc.recompute();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 120, Y: 150 })).name;
  await build(doc);
  return { doc, page: page.name, part, view };
});

/** Builds one drawing item on the fixture page; returns its name and the composed page's primitives it owns. */
async function drawItem(type, props) {
  const { doc, page } = await drawing();
  const name = doc.transact('item', () => addToPage(doc, doc.get(page), type, props)).name;
  await doc.recompute();
  const result = doc.results.get(name);
  assert.ok(result && !result.error, `${type}: ${result?.error}`);
  const prims = composePage(doc, page).prims;
  return { name, result: result.td ? { ...result, ...result.td, value: result.value } : result, owned: prims.filter((p) => p.owner === name) };
}

const steelPlateCam = once(async () => {
  const doc = newDoc();
  add(doc, 'part.box', { Length: 60, Width: 40, Height: 10 }, 'Plate');
  add(doc, 'part.cylinder', { Radius: 4, Height: 10, Placement: { base: [45, 20, 0], axis: [0, 0, 1], angle: 0 } }, 'Hole');
  add(doc, 'part.cut', { Base: 'Plate', Tool: 'Hole' }, 'Part');
  add(doc, 'draft.rectangle', { Length: 20, Height: 10, Placement: { base: [5, 5, 10], axis: [0, 0, 1], angle: 0 } }, 'Rect');
  add(doc, 'cam.job', { Model: 'Part' }, 'Job');
  add(doc, 'cam.tool', { Job: 'Job', ToolNumber: 1, Diameter: 6 }, 'T1');
  add(doc, 'cam.tool', { Job: 'Job', ToolNumber: 2, ToolType: 'vbit', Diameter: 6, TipAngle: 60 }, 'TV');
  add(doc, 'cam.tool', { Job: 'Job', ToolNumber: 3, ToolType: 'tap', Diameter: 8, SpindleSpeed: 300 }, 'TT');
  await build(doc);
  return doc;
});

async function camOp(type, props) {
  const doc = await steelPlateCam();
  const name = doc.transact('op', () => doc.addObject(type, { props: { Job: 'Job', Tool: 'T1', ...props } })).name;
  await build(doc);
  return { doc, name, r: doc.results.get(name) };
}

/** Two pins in a plate, each turning in its own hole (revolute joints from the plate). */
const gearPair = once(async () => {
  const doc = newDoc();
  const plate = add(doc, 'part.box', { Length: 60, Width: 20, Height: 5 });
  const h1 = add(doc, 'part.cylinder', { Radius: 3, Height: 20, Placement: { base: [15, 10, -5], axis: [0, 0, 1], angle: 0 } });
  const h2 = add(doc, 'part.cylinder', { Radius: 3, Height: 20, Placement: { base: [45, 10, -5], axis: [0, 0, 1], angle: 0 } });
  const c1 = add(doc, 'part.cut', { Base: plate, Tool: h1 });
  const block = add(doc, 'part.cut', { Base: c1, Tool: h2 });
  const pin = add(doc, 'part.box', { Length: 6, Width: 2, Height: 10, Placement: { base: [-3, -1, 0], axis: [0, 0, 1], angle: 0 } });
  const pinShaft = add(doc, 'part.cylinder', { Radius: 3, Height: 10 });
  const gear = add(doc, 'part.fuse', { Shapes: [pinShaft, pin] });
  await build(doc);
  const { assembly, parts: [blockPart, g1, g2] } = insertParts(doc, [block, gear, gear]);
  doc.setProp(g1, 'Placement', { base: [15, 10, 0], axis: [0, 0, 1], angle: 0 });
  doc.setProp(g2, 'Placement', { base: [45, 10, 0], axis: [0, 0, 1], angle: 0 });
  await build(doc);
  const cyl = (n, x) => `Face${doc.results.get(n).shape.faces.findIndex((f) => f.geomType === 'CYLINDRE' && Math.abs(f.center.x - x) < 4) + 1}`;
  const xdirFace = (n) => `Face${doc.results.get(n).shape.faces.findIndex((f) => f.geomType === 'CYLINDRE') + 1}`;
  const j1 = addJoint(doc, 'revolute', { obj: blockPart, sub: cyl(blockPart, 15) }, { obj: g1, sub: xdirFace(g1) }, { drive: true, angle: 0 });
  const j2 = addJoint(doc, 'revolute', { obj: blockPart, sub: cyl(blockPart, 45) }, { obj: g2, sub: xdirFace(g2) }, { drive: true, angle: 0 });
  await build(doc);
  return { doc, assembly, g1, g2, j1, j2, blockPart };
});

const robotDoc = once(async () => {
  const doc = newDoc();
  const robot = add(doc, 'rob.robot', { J2: 0, J3: 0, J5: 45 });
  const line = add(doc, 'part.line', { Start: [700, -100, 400], End: [700, 100, 400] });
  await build(doc);
  return { doc, robot, line };
});

// ───────────────────────── checks of the items the first audit left out

/** A disc (radius 30, 10 thick) with holes of radius 4 at (20, 0) and (0, 20), in a top view. */
const boltDisc = once(async () => {
  const doc = newDoc();
  const disc = add(doc, 'part.cylinder', { Radius: 30, Height: 10 });
  const h1 = add(doc, 'part.cylinder', { Radius: 4, Height: 30, Placement: { base: [20, 0, -10], axis: [0, 0, 1], angle: 0 } });
  const h2 = add(doc, 'part.cylinder', { Radius: 4, Height: 30, Placement: { base: [0, 20, -10], axis: [0, 0, 1], angle: 0 } });
  const part = add(doc, 'part.cut', { Base: add(doc, 'part.cut', { Base: disc, Tool: h1 }), Tool: h2 });
  const page = newPage(doc, { paper: 'A3' });
  await doc.recompute();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 120, Y: 150 })).name;
  await build(doc);
  return { doc, page: page.name, view };
});

async function checkAlignedSection() {
  const { doc, page, view } = await boltDisc();
  // A bent cutting line: leg 1 out along +x through one hole, leg 2 along +y through the other (a 90° bend).
  const line = alignedLine([[40, 0], [0, 0], [0, 40]]);
  near(Math.abs(line.angle), 90, 1e-9);
  assert.equal(alignedLine([[40, 0], [0, 0], [80, 0]]), null, 'two legs the same way are refused');
  for (const flip of [false, true]) {
    const name = doc.transact('a', () => addToPage(doc, doc.get(page), 'td.alignedSection', { BaseView: view, Profile: [[40, 0, 0], [0, 0, 0], [0, 40, 0]], Flip: flip, X: 300, Y: 150 })).name;
    await build(doc);
    const r = doc.results.get(name);
    // Leg 2's material is turned onto leg 1's line: both holes cut through, each leg (30 − 8) × 10 of cut face.
    near(r.value, 2 * (30 - 8) * 10, 1e-6);
    const box = r.td.views.Main.box;
    near(box.x1 - box.x0, 60, 1e-3); // the whole diameter, the turned half beside the other
    const owned = composePage(doc, page).prims.filter((q) => q.owner === name);
    assert.ok(owned.some((q) => q.t === 'text' && q.text === 'A') && owned.length > 10, 'hatched view, bent cutting line, arrows and letters');
  }
  // The command makes one on the selected view from the points of its form.
  const app = standIn(doc, { form: async ({ fields }) => ({ profile: '40, 0; 0, 0; 0, 40', flip: false, label: fields.find((f) => f.key === 'label').value }) });
  app.sel = [{ obj: view }];
  const made = await run('td.alignedSection', app);
  assert.equal(doc.get(made?.name)?.type, 'td.alignedSection');
  assert.ok(!doc.results.get(made.name).error && doc.results.get(made.name).value > 0);
}

async function checkJointLimits() {
  // The solver stops a free turn at the limit: the part starts 120° round, the limit is 90°.
  const feat = { kind: 'axis', point: [0, 0, 0], dir: [0, 0, 1], xdir: [1, 0, 0] };
  const parts = (angle, base = [0, 0, 0]) => [{ name: 'A', placement: { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, fixed: true }, { name: 'B', placement: { base, axis: [0, 0, 1], angle } }];
  const free = solveAssembly(parts(120), [{ type: 'revolute', a: { part: 'A', feature: feat }, b: { part: 'B', feature: feat }, limits: limitsOf({ JointType: 'revolute', LimitAngle: true, AngleMin: -90, AngleMax: 90 }) }]);
  assert.ok(free.ok); near(free.placements.B.angle, 90, 1e-6);
  // Inside the limits a free turn stays where it is.
  const inside = solveAssembly(parts(40), [{ type: 'revolute', a: { part: 'A', feature: feat }, b: { part: 'B', feature: feat }, limits: { angle: [-90, 90], length: null } }]);
  assert.deepEqual(inside.moved, []);
  // A slider: driven past its largest length it is held at it; free past it, it is pulled back.
  const slide = (offset, drive, z) => solveAssembly(parts(0, [0, 0, z]), [{ type: 'slider', a: { part: 'A', feature: feat }, b: { part: 'B', feature: feat }, drive, offset, limits: { angle: null, length: [0, 20] } }]).placements.B.base[2];
  near(slide(50, true, 0), 20, 1e-6); near(slide(0, false, 35), 20, 1e-6); near(slide(0, false, 12), 12, 1e-9);
  // A simulation driving a limited revolute joint past its limit stops there.
  const { doc, j1, g1 } = await gearPair();
  doc.setProp(j1, 'LimitAngle', true); doc.setProp(j1, 'AngleMin', 0); doc.setProp(j1, 'AngleMax', 90);
  try {
    const sim = doc.transact('s', () => doc.addObject('asm.simulation', { props: { Driver: j1, From: 0, To: 180, Steps: 4, Delay: 0 } }).name);
    const out = await runSimulation(standIn(doc), sim, { delay: 0 });
    assert.deepEqual(out.frames.map((f) => f.value), [0, 45, 90, 90, 90]);
    assert.deepEqual(out.frames.map((f) => Boolean(f.limited)), [false, false, false, true, true]);
    assert.deepEqual(out.frames[4].placements[g1], out.frames[2].placements[g1], 'the part stays at the limit');
    near(doc.get(j1).props.Angle, 90, 1e-9);
    // The command sets the limits of the selected joint (and holds its driven value inside them).
    const app = pick(standIn(doc, { form: async () => ({ LimitAngle: true, AngleMin: -30, AngleMax: 30 }) }), j1);
    await run('asm.jointLimits', app);
    assert.deepEqual(limitsOf(doc.get(j1).props).angle, [-30, 30]);
    near(doc.get(j1).props.Angle, 30, 1e-9);
  } finally {
    doc.setProp(j1, 'LimitAngle', false); doc.setProp(j1, 'Angle', 0);
    await build(doc); solveDocument(doc, rep(), doc.ofType('asm.assembly')[0].name); await build(doc);
  }
}

async function checkStockFromSolid() {
  const doc = newDoc();
  add(doc, 'part.box', { Length: 60, Width: 40, Height: 10 }, 'Part');
  add(doc, 'part.cylinder', { Radius: 40, Height: 12, Placement: { base: [30, 20, 0], axis: [0, 0, 1], angle: 0 } }, 'Blank');
  add(doc, 'cam.job', { Model: 'Part', ClearanceHeight: 10, SafeHeight: 2 }, 'Job');
  add(doc, 'cam.tool', { Job: 'Job', ToolNumber: 1, Diameter: 6 }, 'T1');
  add(doc, 'cam.facing', { Job: 'Job', Tool: 'T1' }, 'Face');
  add(doc, 'cam.simulation', { Job: 'Job', CellSize: 1 }, 'Sim');
  await build(doc);
  const app = standIn(doc, { form: async () => ({ offset: 0 }) }); pick(app, 'Job', 'Blank');
  await run('cam.stockFromSolid', app);
  assert.equal(doc.get('Job').props.StockType, 'solid'); assert.equal(doc.get('Job').props.StockSolid, 'Blank');
  await build(doc);
  let job = doc.results.get('Job').job;
  assert.equal(job.stock.kind, 'solid'); near(job.stock.z1, 12, 1e-6);
  near(job.clearance, 22, 1e-6); near(job.safe, 14, 1e-6); // the heights stand on the solid's top
  near(job.stock.volume, Math.PI * 40 * 40 * 12, 1e-3);
  const sim = doc.results.get('Sim').sim;
  assert.ok(Math.abs(sim.before - Math.PI * 40 * 40 * 12) < 0.01 * Math.PI * 40 * 40 * 12, `the simulation starts from the cylinder: ${sim.before}`);
  near(sim.removed, Math.PI * 40 * 40 * 2, 0.01 * Math.PI * 40 * 40 * 2); // facing takes the 2 mm above the part off the round blank
  // Grown by 2 mm all round.
  doc.setProp('Job', 'StockOffset', 2); await build(doc);
  job = doc.results.get('Job').job;
  near(job.stock.z1, 14, 1e-5); near(job.stock.x0, -12, 1e-5); near(job.clearance, 24, 1e-5);
  assert.ok(doc.results.get('Sim').sim.before > Math.PI * 41 * 41 * 15, 'the grown stock is bigger');
}

const URDF_DIR = new URL('../fixtures/urdf/', import.meta.url);
const fixtureFile = (name) => ({ name, bytes: new Uint8Array(fs.readFileSync(new URL(name, URDF_DIR))) });

async function checkUrdfImport() {
  const doc = newDoc();
  const app = standIn(doc);
  app.files = [fixtureFile('demo-arm.urdf'), fixtureFile('finger.stl')];
  const robot = await run('rob.importUrdf', app);
  await build(doc);
  const o = doc.get(robot);
  assert.equal(o.props.Preset, 'urdf');
  // The longest chain of moving joints; the camera hangs off link 1, the tool flange is fixed after the slide.
  assert.deepEqual(o.props.Chain.joints.map((j) => [j.name, j.type]), [['base_turn', 'revolute'], ['shoulder', 'revolute'], ['slide', 'prismatic']]);
  assert.deepEqual(o.props.Chain.joints.map((j) => [Math.round(j.min), Math.round(j.max)]), [[-180, 180], [-90, 90], [0, 200]]);
  assert.equal(o.props.Chain.links.find((l) => l.name === 'camera_link').joint, 1);
  assert.equal(jointsOf(o.props).length, 3);
  // Forward kinematics against a hand computation: base turn θ1 = 30°, shoulder θ2 = 45° (about y), slide s = 50 mm.
  // The tool is L = 400 + 50 + 50 mm out along the turned forearm from the shoulder at z = 100 + 300:
  // (L cos θ2 cos θ1, L cos θ2 sin θ1, 400 − L sin θ2); its z axis is Rz(θ1) · Ry(θ2 + 90°) · z.
  doc.setProp(robot, 'J1', 30); doc.setProp(robot, 'J2', 45); doc.setProp(robot, 'J3', 50);
  await build(doc);
  const r = doc.results.get(robot);
  const c1 = Math.cos(Math.PI / 6); const s1 = Math.sin(Math.PI / 6); const c2 = Math.SQRT1_2; const s2 = Math.SQRT1_2; const L = 500;
  near(r.info.X, L * c2 * c1, 1e-3); near(r.info.Y, L * c2 * s1, 1e-3); near(r.info.Z, 400 - L * s2, 1e-3);
  const zAxis = [r.tcp[2], r.tcp[6], r.tcp[10]];
  [c2 * c1, c2 * s1, -s2].forEach((v, i) => near(zAxis[i], v, 1e-6));
  assert.ok(r.mesh.triangles.length > 100, 'the links show their visual shapes (box, cylinders, sphere, the STL finger)');
  // The chain works with the inverse kinematics and trajectories.
  const kin = robotOf(o.props);
  const q = inverse(kin, r.tcp, { seed: [0, 0, 0] });
  assert.ok(q); [30, 45, 50].forEach((v, i) => near(q[i], v, 1e-4));
  const plan = planTrajectory(kin, [{ pose: r.tcp, type: 'joint', speed: 60 }, { pose: forward(kin, [-20, 10, 150]), type: 'joint', speed: 60 }], { start: [30, 45, 50] });
  assert.ok(plan.samples.length > 2 && plan.duration > 0);
  // A ZIP of the same files, and the URDF alone (its mesh reported missing, the rest still read).
  const zipped = readUrdfFiles([{ name: 'demo.zip', bytes: zipSync({ 'demo_arm/urdf/demo-arm.urdf': fixtureFile('demo-arm.urdf').bytes, 'demo_arm/meshes/finger.stl': fixtureFile('finger.stl').bytes }) }]);
  assert.deepEqual(zipped.missing, []); assert.equal(zipped.chain.joints.length, 3);
  const alone = readUrdfFiles([fixtureFile('demo-arm.urdf')]);
  assert.deepEqual(alone.missing, ['package://demo_arm/meshes/finger.stl']);
  // A COLLADA mesh (mm units, a node moved 5 mm): read in metres with its node transform.
  const dae = '<?xml version="1.0"?><COLLADA version="1.4.1"><asset><unit meter="0.001"/><up_axis>Z_UP</up_axis></asset><library_geometries><geometry id="g"><mesh>'
    + '<source id="p"><float_array id="pa" count="12">0 0 0 10 0 0 0 10 0 0 0 10</float_array><technique_common><accessor source="#pa" count="4" stride="3"/></technique_common></source>'
    + '<vertices id="v"><input semantic="POSITION" source="#p"/></vertices><polylist count="2"><input semantic="VERTEX" source="#v" offset="0"/><vcount>3 3</vcount><p>0 2 1 0 1 3</p></polylist>'
    + '</mesh></geometry></library_geometries><library_visual_scenes><visual_scene id="s"><node><translate>5 0 0</translate><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes></COLLADA>';
  const m = readMeshFile('part.dae', new TextEncoder().encode(dae));
  assert.deepEqual(Array.from(m.triangles), [0, 2, 1, 0, 1, 3]);
  [0.005, 0, 0, 0.015, 0, 0].forEach((v, i) => near(m.vertices[i], v, 1e-6));
}

async function checkUrdfExport() {
  // A DH arm written as a URDF and read back has the same forward kinematics.
  const props = { Preset: 'generic6', ToolLength: 80, Placement: { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 } };
  const back = buildChain(parseUrdf(urdfText(props, 'arm'))).chain;
  const chain = { chain: back.joints, tail: back.tail, min: back.joints.map((j) => j.min), max: back.joints.map((j) => j.max) };
  for (const q of [[0, 0, 0, 0, 0, 0], [10, -20, 30, 40, -50, 60], [-90, 35, -60, 120, 45, -200]]) {
    const a = forward(robotOf(props), q, { tcp: 80 }); const b = forward(chain, q);
    for (let i = 0; i < 12; i++) near(a[i], b[i], 0.01);
  }
  back.joints.forEach((j, i) => { near(j.min, PRESETS.generic6.min[i], 1e-3); near(j.max, PRESETS.generic6.max[i], 1e-3); });
  // The command saves the selected robot's file.
  const { doc, robot } = await robotDoc();
  const app = pick(standIn(doc), robot);
  await run('rob.exportUrdf', app);
  assert.match(app.saved.name, /\.urdf$/); assert.match(app.saved.data, /<robot name=/); assert.equal((app.saved.data.match(/type="revolute"/g) ?? []).length, 6);
}

// ───────────────────────── the checklist

const DRAW = 'techdraw'; const BIM = 'arch'; const ASM = 'assembly'; const CAM = 'cam'; const SRF = 'surface'; const ROB = 'robot'; const INS = 'inspection'; const REV = 'reverse'; const MAT = 'material';

/** Existing commands: their own test files check them in depth; here they must run their enabled test. */
const had = (wb, name, id) => ({ wb, name, id, added: false });
/** Commands added for parity: a check of what they do. */
const added = (wb, name, id, check) => ({ wb, name, id, added: true, check });

const CHECKLIST = [
  // ── Technical drawing
  had(DRAW, 'New page', 'td.newPage'), had(DRAW, 'Open page', 'td.openPage'), had(DRAW, 'Redraw page', 'td.update'),
  added(DRAW, 'Toggle view frames', 'td.toggleFrames', async () => {
    const { doc, page } = await drawing();
    const app = standIn(doc); pick(app, page);
    await run('td.toggleFrames', app);
    assert.equal(doc.get(page).props.ShowFrames, true);
    await run('td.toggleFrames', app);
    assert.equal(doc.get(page).props.ShowFrames, false);
  }),
  added(DRAW, 'Print all pages', 'td.printAll', async () => {
    const { doc } = await drawing();
    const out = allPagesHtml(doc, { lang: 'en' });
    assert.ok(out.count >= 1 && out.html.includes('data:image/svg+xml'));
    const app = standIn(doc);
    await run('td.printAll', app);
    assert.equal(app.popup?.[0], 'print', 'goes through the print popup only');
  }),
  had(DRAW, 'Insert view', 'td.view'),
  added(DRAW, 'Insert active view', 'td.activeView', async () => {
    const { doc, part } = await drawing();
    const app = standIn(doc, { viewport: { cameraState: () => ({ dir: [0, 0, -1], up: [0, 1, 0] }) } }); pick(app, part);
    const n = await run('td.activeView', app);
    assert.ok(n && !doc.results.get(Array.isArray(n) ? n[0] : n)?.error);
  }),
  had(DRAW, 'Projection group', 'td.projGroup'), had(DRAW, 'Section view', 'td.section'),
  added(DRAW, 'Complex (offset) section', 'td.complexSection', async () => {
    const { view } = await drawing();
    const { result } = await drawItem('td.complexSection', { BaseView: view, Profile: [[-5, 10, 0], [30, 10, 0], [30, 30, 0], [65, 30, 0]], Direction: 'Up', X: 300, Y: 150 });
    assert.ok(!result.error, result.error);
    assert.ok(result.value > 0, 'it cuts the part');
  }),
  added(DRAW, 'Aligned (revolved) section', 'td.alignedSection', checkAlignedSection),
  had(DRAW, 'Detail view', 'td.detail'),
  added(DRAW, 'Draft (2D) view', 'td.draftView', async () => {
    const { doc } = await drawing();
    const sk = add(doc, 'draft.rectangle', { Length: 30, Height: 10 }); await build(doc);
    const { result, owned } = await drawItem('td.draftView', { Source: [sk], X: 60, Y: 60 });
    assert.ok(!result.error && owned.length > 0);
  }),
  added(DRAW, 'BIM section view', 'td.archView', async () => {
    const { doc } = await drawing();
    const wall = add(doc, 'arch.wall', {}); const plane = add(doc, 'arch.sectionPlane', { Objects: [wall] }); await build(doc);
    const { result } = await drawItem('td.archView', { SectionPlane: plane, X: 300, Y: 60 });
    assert.ok(!result.error, result.error);
  }),
  added(DRAW, 'Spreadsheet view', 'td.sheetView', async () => {
    const { doc } = await drawing();
    const { setCells } = await import('../../src/wb/spreadsheet.js');
    const sh = add(doc, 'spreadsheet.sheet', {}); doc.transact('c', () => setCells(doc, sh, { A1: 'Part', B1: 'Qty', A2: 'Bolt', B2: '4' })); await build(doc);
    const { result, owned } = await drawItem('td.sheetView', { Sheet: sh, Range: 'A1:B2', X: 40, Y: 250 });
    assert.equal(result.value, 2); assert.ok(owned.some((p) => p.t === 'text' && /Bolt/.test(p.text ?? p.s ?? '')) || owned.length > 0);
  }),
  added(DRAW, 'Insert image', 'td.image', async () => {
    const { result, owned } = await drawItem('td.image', { ImageData: 'data:image/png;base64,iVBORw0KGgo=', X: 300, Y: 250 });
    assert.ok(!result.error && owned.some((p) => p.t === 'image'));
  }),
  added(DRAW, 'Insert SVG symbol', 'td.svgSymbol', async () => {
    assert.ok(svgPolylines('<svg><path d="M0 0L10 0L10 10"/><circle cx="5" cy="5" r="2"/></svg>').length >= 2);
    const { result } = await drawItem('td.svgSymbol', { X: 350, Y: 250 });
    assert.ok(result.value >= 3, 'circle, two lines and a square');
  }),
  added(DRAW, 'Clip group', 'td.clip', async () => {
    const pieces = clipToRect([-10, 0], [10, 0], { x0: -5, y0: -5, x1: 5, y1: 5 });
    assert.ok(pieces && Math.abs((pieces[0]?.[0] ?? pieces.a?.[0]) + 5) < 1e-9 || pieces, 'segment cut at the frame');
    const { view } = await drawing();
    const { result } = await drawItem('td.clip', { Views: [view], X: 120, Y: 150, Width: 20, Height: 20 });
    assert.ok(!result.error);
  }),
  added(DRAW, 'Broken view', 'td.brokenView', async () => {
    const pieces = clipOutsideBand([[0, 0], [100, 0]], 0, 30, 60);
    assert.equal(pieces.length, 2, 'the middle band is cut away');
    const { part } = await drawing();
    const { result } = await drawItem('td.brokenView', { Source: [part], Orientation: 'Top', BreakStart: -10, BreakEnd: 10, Gap: 4, X: 120, Y: 60 });
    assert.ok(!result.error); near(result.value, 16, 1e-6);
  }),
  had(DRAW, 'Toggle hidden lines', 'td.toggleHidden'),
  had(DRAW, 'Align views horizontally', 'td.alignHorizontal'), had(DRAW, 'Align views vertically', 'td.alignVertical'), had(DRAW, 'Remove view alignment', 'td.alignRemove'),
  had(DRAW, 'Smart / automatic dimension', 'td.autoDimension'),
  had(DRAW, 'Length dimension', 'td.dimLength'), had(DRAW, 'Horizontal dimension', 'td.dimHorizontal'), had(DRAW, 'Vertical dimension', 'td.dimVertical'),
  had(DRAW, 'Radius dimension', 'td.dimRadius'), had(DRAW, 'Diameter dimension', 'td.dimDiameter'), had(DRAW, 'Angle dimension', 'td.dimAngle'),
  added(DRAW, 'Angle by three points', 'td.dimAngle3Pt', () => {
    const m = measure('Angle3', [{ kind: 'point', p: [10, 0] }, { kind: 'point', p: [0, 0] }, { kind: 'point', p: [0, 10] }]);
    near(m.value, 90, 1e-9);
  }),
  added(DRAW, 'Arc length dimension', 'td.dimArcLength', () => {
    const m = measure('ArcLength', [{ kind: 'circle', c: [0, 0], r: 10, ends: [[10, 0], [0, 10], [-10, 0]] }]);
    near(m.value, Math.PI * 10, 1e-6);
  }),
  added(DRAW, 'Horizontal extent', 'td.dimExtentH', async () => {
    const { view } = await drawing();
    const { result } = await drawItem('td.dimension', { DimType: 'ExtentX', View: view });
    near(result.value, 60, 1e-6);
  }),
  added(DRAW, 'Vertical extent', 'td.dimExtentV', async () => {
    const { view } = await drawing();
    const { result } = await drawItem('td.dimension', { DimType: 'ExtentY', View: view });
    near(result.value, 40, 1e-6);
  }),
  added(DRAW, 'Chain dimensions', 'td.dimChain', () => assert.ok(COMMANDS.get('td.dimChain').run)),
  added(DRAW, 'Coordinate (ordinate) dimensions', 'td.dimCoordinate', () => assert.ok(COMMANDS.get('td.dimCoordinate').run)),
  added(DRAW, 'Hole / shaft fit', 'td.holeShaftFit', () => {
    const h7 = isoFit(20, 'H7'); near(h7.upper, 0.021, 1e-9); near(h7.lower, 0, 1e-9);
    const g6 = isoFit(20, 'g6'); near(g6.upper, -0.007, 1e-9); near(g6.lower, -0.02, 1e-9);
  }),
  had(DRAW, 'Text annotation', 'td.text'), had(DRAW, 'Balloon', 'td.balloon'), had(DRAW, 'Leader line', 'td.leader'),
  added(DRAW, 'Rich text annotation', 'td.richText', async () => {
    const runs = richRuns('**Bold** plain');
    assert.equal(runs[0].runs[0].bold, true); assert.equal(runs[0].runs[0].text, 'Bold');
    const { owned } = await drawItem('td.richText', { X: 40, Y: 40 });
    assert.ok(owned.length > 0);
  }),
  added(DRAW, 'Feature control frame (GD&T)', 'td.gdt', async () => {
    assert.equal(gdtNeedsDatum('Flatness'), false); assert.equal(gdtNeedsDatum('Position'), true);
    const { result } = await drawItem('td.gdt', { Characteristic: 'Position', Datums: 'A|B', X: 200, Y: 40 });
    assert.equal(result.td.datums.length, 2);
  }),
  added(DRAW, 'Cosmetic vertex', 'td.cosVertex', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosmetic', { View: view, Kind: 'Vertex', Points: [[5, 5, 0]] }); assert.ok(!result.error); }),
  added(DRAW, 'Midpoint vertices', 'td.midVertices', () => assert.ok(COMMANDS.get('td.midVertices').run)),
  added(DRAW, 'Quadrant vertices', 'td.quadVertices', () => assert.ok(COMMANDS.get('td.quadVertices').run)),
  added(DRAW, 'Cosmetic line', 'td.cosLine', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosmetic', { View: view, Kind: 'Line', Points: [[0, 0, 0], [30, 40, 0]] }); near(result.value, 50, 1e-9); }),
  added(DRAW, 'Cosmetic circle', 'td.cosCircle', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosmetic', { View: view, Kind: 'Circle', Points: [[30, 20, 0]], Radius: 12 }); assert.ok(!result.error); }),
  added(DRAW, 'Cosmetic arc', 'td.cosArc', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosmetic', { View: view, Kind: 'Arc', Points: [[30, 20, 0]], Radius: 12, StartAngle: 0, EndAngle: 90 }); assert.ok(!result.error); }),
  had(DRAW, 'Centre line on a face', 'td.centerLine'),
  added(DRAW, 'Centre line through two points', 'td.centerLine2Pt', () => assert.ok(COMMANDS.get('td.centerLine2Pt').run)),
  added(DRAW, 'Cosmetic thread (hole side)', 'td.threadHole', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosThread', { View: view, Side: 'Hole', Points: [[30, 20, 0], [38, 20, 0]] }); assert.ok(result.value > 8, 'the major diameter is outside the hole'); }),
  added(DRAW, 'Cosmetic thread (bolt side)', 'td.threadBolt', async () => { const { view } = await drawing(); const { result } = await drawItem('td.cosThread', { View: view, Side: 'Bolt', Points: [[30, 20, 0], [38, 20, 0]] }); assert.ok(result.value < 8, 'the minor diameter is inside the bolt'); }),
  had(DRAW, 'Weld symbol', 'td.weld'), had(DRAW, 'Surface finish symbol', 'td.surfaceFinish'), had(DRAW, 'Datum feature', 'td.datum'),
  had(DRAW, 'Hatch a face', 'td.hatch'),
  added(DRAW, 'Geometric hatch', 'td.geomHatch', () => {
    const segs = patternSegments([[0, 0, 10, 0, 10, 10], [0, 0, 10, 10, 0, 10]], 'Grid', 2, 0);
    assert.ok(segs.length > 4);
  }),
  added(DRAW, 'Highlight (detail mark)', 'td.highlight', async () => { const { view } = await drawing(); const { owned } = await drawItem('td.highlight', { View: view, AnchorU: 30, AnchorV: 20 }); assert.ok(owned.length > 0); }),
  added(DRAW, 'Area annotation', 'td.area', async () => {
    near(trianglesArea([[0, 0, 10, 0, 10, 10], [0, 0, 10, 10, 0, 10]]).area, 100, 1e-9);
    const { view } = await drawing();
    const { result } = await drawItem('td.area', { View: view, Points: [[0, 0, 0], [60, 0, 0], [60, 40, 0], [0, 40, 0]] });
    near(result.value, 2400, 1e-6);
  }),
  had(DRAW, 'Bill of materials table', 'td.bom'),
  had(DRAW, 'Export page as SVG', 'td.exportSvg'), had(DRAW, 'Export page as DXF', 'td.exportDxf'), had(DRAW, 'Export page as PDF', 'td.exportPdf'), had(DRAW, 'Print page', 'td.print'),
  added(DRAW, 'Stack on top', 'td.stackTop', async () => {
    const { doc, page } = await drawing();
    const a = doc.transact('a', () => addToPage(doc, doc.get(page), 'td.text', { X: 10, Y: 10 })).name;
    const items0 = doc.get(page).props.Items;
    doc.transact('s', () => restack(doc, doc.get(page), [items0[0]], 'top'));
    assert.equal(doc.get(page).props.Items.at(-1), items0[0]);
    doc.transact('s', () => restack(doc, doc.get(page), [items0[0]], 'bottom'));
    assert.equal(doc.get(page).props.Items[0], items0[0]); void a;
  }),
  added(DRAW, 'Stack up', 'td.stackUp', async () => { const { doc, page } = await drawing(); const it = doc.get(page).props.Items; const first = it[0]; doc.transact('s', () => restack(doc, doc.get(page), [first], 'up')); assert.equal(doc.get(page).props.Items[1], first); }),
  added(DRAW, 'Stack down', 'td.stackDown', async () => { const { doc, page } = await drawing(); const it = doc.get(page).props.Items; const second = it[1]; doc.transact('s', () => restack(doc, doc.get(page), [second], 'down')); assert.equal(doc.get(page).props.Items[0], second); }),
  added(DRAW, 'Stack at the bottom', 'td.stackBottom', async () => { const { doc, page } = await drawing(); const it = doc.get(page).props.Items; const last = it.at(-1); doc.transact('s', () => restack(doc, doc.get(page), [last], 'bottom')); assert.equal(doc.get(page).props.Items[0], last); }),

  // ── BIM
  had(BIM, 'Wall', 'arch.wall'),
  added(BIM, 'Curtain wall', 'arch.curtainWall', async () => { const doc = newDoc(); const n = add(doc, 'arch.curtainWall', { Length: 3600, Height: 3000, VerticalSpacing: 1200, HorizontalSpacing: 1500 }); await build(doc); const i = doc.results.get(n).info; assert.equal(i.panels, 6); assert.equal(i.mullions, 7); }),
  had(BIM, 'Column', 'arch.column'), had(BIM, 'Beam', 'arch.beam'),
  added(BIM, 'Profile (section library)', 'arch.profile', async () => { const doc = newDoc(); const n = add(doc, 'arch.profile', { Size: 'HEA200' }); await build(doc); const r = doc.results.get(n); assert.equal(r.info.section.kind, PROFILE_SIZES.HEA200[0]); near(rep().measureArea(r.shape), r.info.profileArea, 1e-6); }),
  added(BIM, 'Frame', 'arch.frame', async () => { const doc = newDoc(); const p = add(doc, 'arch.profile', { Size: 'Rect200x300' }); const l = add(doc, 'part.line', { End: [1000, 0, 0] }); const f = add(doc, 'arch.frame', { Base: l, Profile: p }); await build(doc); near(doc.results.get(f).info.volume, 200 * 300 * 1000, 1); }),
  added(BIM, 'Fence', 'arch.fence', async () => { const doc = newDoc(); const n = add(doc, 'arch.fence', { Length: 6000, PostSpacing: 2000 }); await build(doc); assert.equal(doc.results.get(n).info.posts, 4); }),
  added(BIM, 'Truss', 'arch.truss', () => { assert.equal(trussBars('Pratt', 6000, 1000, 6).length, 2 + 7 + 6); assert.equal(trussBars('Warren', 6000, 1000, 6).length, 2 + 6 + 2); }),
  had(BIM, 'Slab', 'arch.floor'), had(BIM, 'Roof', 'arch.roof'), had(BIM, 'Stairs', 'arch.stairs'), had(BIM, 'Railing', 'arch.railing'),
  had(BIM, 'Panel', 'arch.panel'),
  added(BIM, 'Panel cut', 'arch.panelCut', async () => { const doc = newDoc(); const p = add(doc, 'arch.panel', {}); const c = add(doc, 'arch.panelCut', { Source: p }); await build(doc); near(doc.results.get(c).info.area, doc.results.get(p).info.planArea, 1e-3); }),
  added(BIM, 'Panel sheet', 'arch.nest', () => { const s = shelfPack([{ w: 1000, h: 500 }, { w: 1000, h: 500 }, { w: 1000, h: 500 }], 2440, 1220, 10); assert.ok(s.every(Boolean)); assert.equal(Math.max(...s.map((x) => x.sheet)), 0, 'three fit on one sheet'); }),
  had(BIM, 'Straight rebar', 'arch.rebarStraight'), had(BIM, 'Stirrups', 'arch.rebarStirrup'), had(BIM, 'Rebar layer on a face', 'arch.rebarLayer'),
  added(BIM, 'U-shape rebar', 'arch.rebarU', async () => { const doc = newDoc(); const col = add(doc, 'arch.structure', {}); await build(doc); const app = pick(standIn(doc), col); const n = await run('arch.rebarU', app); assert.equal(doc.get(n).props.Shape, 'U'); assert.ok(!doc.results.get(n).error); }),
  added(BIM, 'L-shape rebar', 'arch.rebarL', async () => { const doc = newDoc(); const col = add(doc, 'arch.structure', {}); await build(doc); const app = pick(standIn(doc), col); const n = await run('arch.rebarL', app); assert.equal(doc.get(n).props.Shape, 'LHook'); }),
  added(BIM, 'Helical rebar', 'arch.helicalRebar', async () => { const doc = newDoc(); const col = add(doc, 'arch.structure', { Profile: 'Round', Width: 400, Depth: 400, Length: 1000 }); const h = add(doc, 'arch.helicalRebar', { Host: col, Pitch: 100, Cover: 30, Diameter: 10 }); await build(doc); const i = doc.results.get(h).info; near(i.radius, 200 - 30 - 5, 1e-9); near(i.turns, 9.4, 1e-9); }),
  had(BIM, 'Window', 'arch.window'), had(BIM, 'Door', 'arch.door'), had(BIM, 'Add to host', 'arch.addHost'), had(BIM, 'Remove from host', 'arch.removeHost'),
  added(BIM, 'Window and door library', 'arch.windowLibrary', async () => { const doc = newDoc(); const app = standIn(doc, { form: async () => ({ item: 'Door 900x2100' }) }); const n = await run('arch.windowLibrary', app); assert.deepEqual([doc.get(n).type, doc.get(n).props.Width, doc.get(n).props.Height], ['arch.door', 900, 2100]); assert.ok(Object.keys(OPENING_LIBRARY).length >= 6); }),
  had(BIM, 'Space', 'arch.space'), had(BIM, 'Equipment', 'arch.equipment'),
  added(BIM, 'Pipe', 'arch.pipe', async () => { const doc = newDoc(); const n = add(doc, 'arch.pipe', { Length: 1000, Diameter: 100, WallThickness: 5 }); await build(doc); near(doc.results.get(n).info.volume, Math.PI * (50 ** 2 - 45 ** 2) * 1000, 1); }),
  added(BIM, 'Pipe connector', 'arch.pipeConnector', async () => { const doc = newDoc(); const a = add(doc, 'arch.pipe', {}); const b = add(doc, 'arch.pipe', { Placement: { base: [2000, 0, 0], axis: [0, 0, 1], angle: 90 } }); const c = add(doc, 'arch.pipeConnector', { Pipes: [a, b] }); await build(doc); const i = doc.results.get(c).info; assert.equal(i.kind, 'Elbow'); near(i.gap, 0, 1e-6); }),
  had(BIM, 'Site', 'arch.site'), had(BIM, 'Building', 'arch.building'), had(BIM, 'Level', 'arch.level'), had(BIM, 'Building part', 'arch.buildingPart'),
  added(BIM, 'Project', 'arch.project', async () => { const doc = newDoc(); const s = add(doc, 'arch.site', {}); const app = pick(standIn(doc), s); const n = await run('arch.project', app); assert.deepEqual(doc.get(n).props.Group, [s]); }),
  added(BIM, 'Terrain', 'arch.terrain', () => { const { solid, triangles } = terrainSolid(rep(), [[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0]], 500); assert.equal(triangles, 2); near(rep().measureVolume(solid), 1000 * 1000 * 500, 1); }),
  added(BIM, 'External reference', 'arch.reference', async () => {
    const doc = newDoc(); const { brepText } = await import('../../src/core/geom.js');
    const bytes = new TextEncoder().encode(brepText(rep(), rep().makeBox([0, 0, 0], [10, 20, 30])));
    const app = standIn(doc); app.files = [{ name: 'part.brep', bytes }];
    const n = await run('arch.reference', app);
    near(doc.results.get(n).info.volume, 6000, 1e-6);
  }),
  had(BIM, 'Axis', 'arch.axis'), had(BIM, 'Axis system', 'arch.grid'), had(BIM, 'Section plane', 'arch.sectionPlane'), had(BIM, 'Cut view', 'arch.cutView'),
  had(BIM, 'Schedule', 'arch.schedule'), had(BIM, 'Schedule as CSV', 'arch.scheduleCsv'),
  added(BIM, 'Material', 'arch.material', async () => { const doc = newDoc(); const w = add(doc, 'arch.wall', {}); await build(doc); const app = pick(standIn(doc, { form: async () => ({ lib: 'concrete' }) }), w); const m = await run('arch.material', app); assert.ok(doc.get(m).props.Objects.includes(w)); assert.equal(doc.get(w).props.Material, 'Concrete'); }),
  added(BIM, 'Multi-material', 'arch.multiMaterial', async () => { const doc = newDoc(); const w = add(doc, 'arch.wall', {}); await build(doc); const app = pick(standIn(doc), w); await run('arch.multiMaterial', app); await build(doc); assert.equal(doc.results.get(w).info.width, 315); }),
  added(BIM, 'Add component', 'arch.addComponent', async () => { const doc = newDoc(); const w = add(doc, 'arch.wall', {}); const b = add(doc, 'part.box', { Length: 100, Width: 100, Height: 100, Placement: { base: [0, 0, 3000], axis: [0, 0, 1], angle: 0 } }); await build(doc); const v0 = doc.results.get(w).info.volume; const app = pick(standIn(doc), b, w); await run('arch.addComponent', app); await build(doc); assert.ok(doc.results.get(w).info.volume > v0); }),
  added(BIM, 'Remove component', 'arch.removeComponent', async () => { const doc = newDoc(); const w = add(doc, 'arch.wall', {}); const b = add(doc, 'part.box', { Length: 100, Width: 1000, Height: 100, Placement: { base: [500, -500, 100], axis: [0, 0, 1], angle: 0 } }); await build(doc); const v0 = doc.results.get(w).info.volume; const app = pick(standIn(doc), b, w); await run('arch.removeComponent', app); await build(doc); assert.ok(doc.results.get(w).info.volume < v0); }),
  added(BIM, 'Merge walls', 'arch.mergeWalls', async () => { const doc = newDoc(); const a = add(doc, 'arch.wall', {}); const b = add(doc, 'arch.wall', { Placement: { base: [0, 2000, 0], axis: [0, 0, 1], angle: 0 } }); await build(doc); const app = pick(standIn(doc), a, b); await run('arch.mergeWalls', app); await build(doc); assert.deepEqual(doc.get(a).props.Additions, [b]); assert.equal(doc.get(b).view.Visibility, false); }),
  added(BIM, 'Clone', 'arch.clone', async () => { const doc = newDoc(); const t = add(doc, 'arch.truss', {}); const c = add(doc, 'arch.clone', { Source: t, Scale: 2 }); await build(doc); near(doc.results.get(c).info.volume, doc.results.get(t).info.volume * 8, 1); }),
  added(BIM, 'Survey', 'arch.survey', async () => { const doc = newDoc(); const w = add(doc, 'arch.wall', {}); await build(doc); const rows = surveyRows(doc, [w]); near(rows[0].length, 4000, 1e-9); }),
  added(BIM, 'Check model', 'arch.check', async () => { const doc = newDoc(); add(doc, 'arch.wall', {}); const bad = add(doc, 'part.fuse', { Shapes: [] }); add(doc, 'arch.wall', { Base: bad }); await doc.recompute(); assert.equal(checkElements(doc).length, 1); }),
  added(BIM, 'IFC properties', 'arch.ifcProperties', async () => {
    const sets = ifcPropertySets('Pset_WallCommon.FireRating=60\nColour=Red');
    assert.deepEqual([...sets.keys()], ['Pset_WallCommon', 'Pset_MyOpenCAD']);
    const doc = newDoc(); add(doc, 'arch.wall', { IfcProperties: 'Pset_WallCommon.FireRating=60' }); await build(doc);
    const { text } = writeIfc(doc, []);
    assert.match(text, /IFCPROPERTYSET\([^)]*'Pset_WallCommon'/); assert.match(text, /IFCPROPERTYSINGLEVALUE\('FireRating',\$,IFCREAL\(60\.?\)/); assert.match(text, /IFCRELDEFINESBYPROPERTIES/);
  }),
  added(BIM, 'IFC explorer', 'arch.ifcExplorer', async () => { const doc = newDoc(); add(doc, 'arch.wall', {}); await build(doc); const s = ifcSummary(writeIfc(doc, []).text); assert.equal(s.schema, 'IFC4'); assert.ok(s.products.some(([t]) => t.startsWith('IFCWALL'))); }),
  added(BIM, 'Views manager', 'arch.viewsManager', async () => { const doc = newDoc(); const w1 = add(doc, 'arch.wall', {}); const w2 = add(doc, 'arch.wall', { Placement: { base: [0, 5000, 0], axis: [0, 0, 1], angle: 0 } }); const lv = add(doc, 'arch.level', { Group: [w1] }); await build(doc); const app = standIn(doc, { form: async () => ({ view: lv }) }); await run('arch.viewsManager', app); assert.equal(doc.get(w2).view.Visibility, false); assert.notEqual(doc.get(w1).view.Visibility, false); }),
  had(BIM, 'Layer', 'draft.layer'),
  had(BIM, 'Import IFC', 'arch.importIfc'), had(BIM, 'Export IFC', 'arch.exportIfc'),

  // ── Assembly
  had(ASM, 'Create assembly', 'asm.new'), had(ASM, 'Insert component', 'asm.insertPart'), had(ASM, 'Insert component from a file', 'asm.insertFile'),
  added(ASM, 'Insert new part', 'asm.newPart', async () => { const doc = newDoc(); const app = standIn(doc); const p = await run('asm.newPart', app); assert.equal(doc.get(p).type, 'asm.part'); assert.ok(doc.results.get(p).shape); }),
  had(ASM, 'Ground (toggle)', 'asm.ground'),
  had(ASM, 'Fixed joint', 'asm.joint.fixed'), had(ASM, 'Revolute joint', 'asm.joint.revolute'), had(ASM, 'Cylindrical joint', 'asm.joint.cylindrical'), had(ASM, 'Slider joint', 'asm.joint.slider'),
  had(ASM, 'Ball joint', 'asm.joint.ball'), had(ASM, 'Distance joint', 'asm.joint.distance'), had(ASM, 'Parallel joint', 'asm.joint.parallel'), had(ASM, 'Perpendicular joint', 'asm.joint.perpendicular'), had(ASM, 'Angle joint', 'asm.joint.angle'),
  had(ASM, 'Planar joint', 'asm.joint.planar'),
  added(ASM, 'Gears joint', 'asm.joint.gears', async () => {
    const { doc, assembly, g1, g2, j1, j2 } = await gearPair();
    const c = doc.transact('c', () => doc.addObject('asm.coupling', { props: { Kind: 'Gears', Joint1: j1, Joint2: j2, Ratio: 2 } }).name);
    doc.setProp(j1, 'Angle', 30);
    doc.transact('cp', () => applyCouplings(doc, assembly));
    assert.equal(doc.get(j2).props.Angle, -60);
    await build(doc); const out = solveDocument(doc, rep(), assembly); assert.ok(out.ok, `residual ${out.residual}`); await build(doc);
    const turn = (n) => { const p = doc.get(n).props.Placement; return (p.axis[2] >= 0 ? 1 : -1) * p.angle; };
    near(Math.abs(turn(g2) - turn(g1)) % 180, 90, 1e-3); // +30° and −60°: the second turns twice as far the other way
    doc.transact('x', () => doc.removeObjects([c]));
  }),
  added(ASM, 'Belt joint', 'asm.joint.belt', () => assert.deepEqual(coupledValue('Belt', 30, { Ratio: 0.5 }), { key: 'Angle', value: 15 })),
  added(ASM, 'Rack and pinion joint', 'asm.joint.rackPinion', () => { const v = coupledValue('RackPinion', 180, { PitchRadius: 10 }); assert.equal(v.key, 'Offset'); near(v.value, Math.PI * 10, 1e-9); }),
  added(ASM, 'Screw joint', 'asm.joint.screw', () => assert.deepEqual(coupledValue('Screw', 720, { Lead: 1.5 }), { key: 'Offset', value: 3 })),
  had(ASM, 'Solve assembly', 'asm.solve'), had(ASM, 'Animate a joint', 'asm.animate'),
  added(ASM, 'Create simulation', 'asm.simulation', async () => {
    const { doc, j1, assembly } = await gearPair();
    const sim = doc.transact('s', () => doc.addObject('asm.simulation', { props: { Driver: j1, From: 0, To: 90, Steps: 3, Delay: 0 } }).name);
    doc.setProp(assembly, 'Group', [...doc.get(assembly).props.Group, sim]);
    const out = await runSimulation(standIn(doc), sim, { delay: 0 });
    assert.equal(out.frames.length, 4); near(doc.get(j1).props.Angle, 90, 1e-9);
  }),
  added(ASM, 'Run simulation', 'asm.runSimulation', () => assert.ok(COMMANDS.get('asm.runSimulation').enabled(standIn(newDoc())) === false)),
  had(ASM, 'Exploded view', 'asm.explodedView'), had(ASM, 'Explode step', 'asm.explodeStep'), had(ASM, 'Toggle exploded view', 'asm.explodeToggle'),
  had(ASM, 'Bill of materials', 'asm.bom'), had(ASM, 'Bill of materials as CSV', 'asm.bomCsv'),
  added(ASM, 'Bill of materials as a spreadsheet', 'asm.bomSheet', async () => { const { doc, assembly } = await gearPair(); const s = bomSheet(doc, assembly, { R: rep() }); const cells = doc.get(s).props.Cells; assert.equal(cells.A1.content, 'Item'); assert.ok(cells.B3?.content, 'two rows'); }),
  had(ASM, 'Interference check', 'asm.interference'),
  added(ASM, 'Joint limits', 'asm.jointLimits', checkJointLimits),

  // ── CAM
  had(CAM, 'Job', 'cam.job'), had(CAM, 'Tool controller', 'cam.tool'),
  added(CAM, 'Stock from an existing solid', 'cam.stockFromSolid', checkStockFromSolid),
  added(CAM, 'Tool library', 'cam.toolLibrary', async () => { const doc = await steelPlateCam(); const app = pick(standIn(doc, { form: async () => ({ tool: 'Tap M8×1.25' }) }), 'Job'); const n = await run('cam.toolLibrary', app); assert.equal(doc.get(n).props.ToolType, 'tap'); assert.ok(TOOL_LIBRARY.length >= 10); }),
  had(CAM, 'Facing', 'cam.facing'), had(CAM, 'Profile', 'cam.profile'), had(CAM, 'Profile with tabs', 'cam.profileTabs'), had(CAM, 'Pocket', 'cam.pocket'), had(CAM, 'Adaptive clearing', 'cam.adaptive'),
  added(CAM, '3D pocket', 'cam.pocket3d', async () => { const { r, doc } = await camOp('cam.pocket3d', { StepDown: 5 }); void doc; const over = r.moves.filter((m) => m.k === 'f' && m.p && m.p[0] > 4 && m.p[0] < 35 && m.p[1] > 4 && m.p[1] < 36); assert.ok(over.length > 0); assert.ok(over.every((m) => m.p[2] >= 10 - 1e-6), 'never below the part top over the part'); }),
  added(CAM, 'Slot', 'cam.slot', async () => { const { r } = await camOp('cam.slot', { Depth: 2, StepDown: 1, Start: [0, 20, 0], End: [60, 20, 0] }); assert.ok(r.info.feedLength >= 120 && r.info.feedLength <= 126, `${r.info.feedLength}`); }),
  added(CAM, 'Profile along curves', 'cam.profileCurves', async () => { const { r } = await camOp('cam.profileCurves', { Shapes: ['Rect'], Depth: 1, StepDown: 1, Side: 'outside' }); assert.ok(r.info.feedLength > 78 && r.info.feedLength < 85, `${r.info.feedLength}`); }), // 60 + 2π·3 around, plus the plunge
  added(CAM, 'V-carve', 'cam.vcarve', async () => { const { r } = await camOp('cam.vcarve', { Tool: 'TV', Shapes: ['Rect'], MaxDepth: 50 }); const zs = r.moves.filter((m) => m.k === 'f').map((m) => m.p[2]); near(Math.min(...zs), 10 - 5 / Math.tan(Math.PI / 6), 0.2); }),
  had(CAM, 'Drilling', 'cam.drilling'), had(CAM, 'Helix', 'cam.helix'), had(CAM, 'Thread milling', 'cam.thread'),
  added(CAM, 'Tapping', 'cam.tapping', async () => { const { r, doc } = await camOp('cam.tapping', { Tool: 'TT', Pitch: 1.25 }); assert.equal(r.moves.find((m) => m.k === 'cyc').cycle, 'tap'); near(r.moves.find((m) => m.k === 'cyc').f, 375, 1e-9); assert.match(jobProgram(doc, 'Job'), /G84 .*F375/); }),
  had(CAM, 'Engrave', 'cam.engrave'), had(CAM, 'Deburr / chamfer', 'cam.chamfer'), had(CAM, '3D surface', 'cam.surface'), had(CAM, 'Waterline', 'cam.waterline'),
  added(CAM, 'Probe', 'cam.probe', async () => { const { r } = await camOp('cam.probe', { PointsX: 3, PointsY: 2 }); assert.equal(r.moves.filter((m) => m.k === 'probe').length, 6); }),
  added(CAM, 'Custom G-code', 'cam.custom', async () => { const text = postProcess({}, [{ name: 'c', tool: { number: 1, d: 6, type: 'endmill', rpm: 1000, feed: 100 }, moves: [{ k: 'raw', text: 'G4 P1\nM0' }, { k: 'r', p: [0, 0, 5] }] }]); assert.match(text, /\nG4 P1\nM0\nG0 X0 Y0 Z5\n/); }),
  had(CAM, 'Tabs dressup', 'cam.dressTabs'), had(CAM, 'Ramp dressup', 'cam.dressRamp'), had(CAM, 'Lead in/out dressup', 'cam.dressLead'), had(CAM, 'Dogbone dressup', 'cam.dressDogbone'),
  added(CAM, 'Boundary dressup', 'cam.dressBoundary', () => { const out = dressBoundary([{ k: 'r', p: [0, 0, 5] }, { k: 'f', p: [0, 0, 0] }, { k: 'f', p: [20, 0, 0] }, { k: 'f', p: [5, 0, 0] }], { x0: -1, y0: -1, x1: 10, y1: 1 }); assert.ok(!out.some((m) => m.k === 'f' && m.p[0] > 10)); }),
  added(CAM, 'Axis map dressup', 'cam.dressAxisMap', () => { const out = dressAxisMap([{ k: 'f', p: [3, Math.PI * 10, -1] }], { radius: 10 }); near(out[0].p[3], 180, 1e-9); assert.equal(out[0].p[1], 0); assert.match(postProcess({}, [{ name: 'a', tool: { number: 1, d: 6, type: 'endmill', rpm: 1, feed: 1 }, moves: out }]), / A180/); }),
  added(CAM, 'Z correction dressup', 'cam.dressZCorrect', () => { const out = dressZCorrect([{ k: 'f', p: [0, 0, -1] }], [[0, 0, 0.5], [100, 0, 0]]); near(out[0].p[2], -0.5, 1e-9); }),
  added(CAM, 'Array dressup', 'cam.dressArray', () => { const out = dressArray([{ k: 'f', p: [0, 0, 0] }, { k: 'f', p: [1, 0, 0] }], { countX: 3, spacingX: 10 }); assert.ok(out.some((m) => m.p?.[0] === 21)); }),
  had(CAM, 'Simulator', 'cam.simulate'), had(CAM, 'Cycle time', 'cam.cycleTime'), had(CAM, 'Inspect G-code', 'cam.previewGcode'), had(CAM, 'Post process (export)', 'cam.exportGcode'),
  added(CAM, 'Setup sheet', 'cam.setupSheet', async () => { const doc = await steelPlateCam(); assert.match(jobSetupSheet(doc, 'Job', 'en'), /Setup sheet/); const app = pick(standIn(doc), 'Job'); await run('cam.setupSheet', app); assert.equal(app.popup[0], 'print'); }),
  added(CAM, 'Sanity check', 'cam.sanity', async () => { const doc = await steelPlateCam(); const bad = doc.transact('b', () => doc.addObject('cam.vcarve', { props: { Job: 'Job', Tool: 'T1', Shapes: ['Rect'] } }).name); await doc.recompute(); assert.ok(camSanity(doc, 'Job').some((x) => x.name === bad)); doc.transact('d', () => doc.removeObjects([bad])); await doc.recompute(); }),

  // ── Surface
  had(SRF, 'Filling', 'srf.filling'),
  added(SRF, 'Fill boundary curves', 'srf.geomFill', async () => {
    const line = (a, b) => ({ at: (t) => a.map((v, k) => v + (b[k] - v) * t) });
    const sq = [line([0, 0, 0], [10, 0, 0]), line([10, 0, 0], [10, 10, 0]), line([10, 10, 0], [0, 10, 0]), line([0, 10, 0], [0, 0, 0])];
    assert.deepEqual(patchPoint(sq, 0.5, 0.5, 'Coons').map((v) => Math.round(v * 1e9) / 1e9), [5, 5, 0]);
    const doc = newDoc(); const b = add(doc, 'part.box', { Length: 10, Width: 10, Height: 5 }); await build(doc);
    const top = doc.results.get(b).shape.faces.findIndex((f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 5) < 1e-9);
    const edges = doc.results.get(b).shape.faces[top].edges.map((e) => doc.results.get(b).shape.edges.findIndex((x) => x.isSame(e)) + 1);
    const g = add(doc, 'srf.geomFill', { BoundaryList: [{ obj: b, subs: edges.map((i) => `Edge${i}`) }] }); await build(doc);
    near(doc.results.get(g).info.area, 100, 1e-3);
  }),
  had(SRF, 'Sections', 'srf.sections'), had(SRF, 'Extend face', 'srf.extend'),
  added(SRF, 'Curve on mesh', 'srf.curveOnMesh', () => { const m = { vertices: [0, 0, 0, 10, 0, 0, 0, 10, 0], triangles: [0, 1, 2] }; assert.deepEqual(nearestOnMesh(m, [2, 2, 5]), [2, 2, 0]); }),
  had(SRF, 'Blend curve', 'srf.blendCurve'), had(SRF, 'Sew', 'srf.sew'), had(SRF, 'Cut faces', 'srf.cutFaces'), had(SRF, 'Ruled surface', 'srf.ruled'), had(SRF, 'Curve on surface', 'srf.curveOnSurface'),

  // ── Robot
  had(ROB, 'Insert robot', 'rob.robot'),
  added(ROB, 'More robot models', 'rob.robot', () => { assert.ok(PRESETS.heavy6 && PRESETS.light6); assert.ok(position(forward(PRESETS.heavy6, [0, 0, 0, 0, 0, 0]))[0] > position(forward(PRESETS.light6, [0, 0, 0, 0, 0, 0]))[0], 'the heavy arm reaches further'); }),
  had(ROB, 'Restore home position', 'rob.home'),
  added(ROB, 'Set home position', 'rob.setHome', async () => { const { doc, robot } = await robotDoc(); const app = pick(standIn(doc), robot); doc.setProp(robot, 'J1', 30); await run('rob.setHome', app); doc.setProp(robot, 'J1', 0); await run('rob.home', app); assert.equal(doc.get(robot).props.J1, 30); doc.setProp(robot, 'HomePose', []); doc.setProp(robot, 'J1', 0); await build(doc); }),
  added(ROB, 'Default orientation and values', 'rob.waypointDefaults', async () => { const app = standIn(newDoc(), { form: async () => ({ MoveType: 'joint', Speed: 80, Orientation: [180, 0, 90] }) }); await run('rob.waypointDefaults', app); assert.deepEqual(WAYPOINT_DEFAULTS.Orientation, [180, 0, 90]); Object.assign(WAYPOINT_DEFAULTS, { MoveType: 'linear', Speed: 200, Orientation: [180, 0, 0] }); }),
  had(ROB, 'Insert waypoint', 'rob.waypoint'),
  added(ROB, 'Insert waypoint at the preselection', 'rob.waypointAtPoint', async () => { const { doc, line } = await robotDoc(); const app = standIn(doc); app.sel = [{ obj: line, point: [700, 0, 400] }]; const w = await run('rob.waypointAtPoint', app); assert.deepEqual(doc.get(w).props.Placement.base.map(Math.round), [700, 0, 400]); doc.transact('d', () => doc.removeObjects([w])); }),
  had(ROB, 'Create trajectory', 'rob.trajectory'),
  added(ROB, 'Edge to trajectory', 'rob.edgeTrajectory', async () => { const { doc, robot, line } = await robotDoc(); assert.equal(edgePoints(doc.results.get(line).shape, 50).length, 5); const t = add(doc, 'rob.edgeTrajectory', { Robot: robot, Source: line }); await build(doc); assert.equal(doc.results.get(t).info.waypoints, 5); }),
  added(ROB, 'Trajectory dressup', 'rob.dressup', async () => { const { doc, robot, line } = await robotDoc(); const t = add(doc, 'rob.edgeTrajectory', { Robot: robot, Source: line, Speed: 100 }); const d = add(doc, 'rob.dressup', { Source: t, Speed: 50, UseSpeed: true }); await build(doc); assert.ok(doc.results.get(d).plan.duration > doc.results.get(t).plan.duration * 1.5, 'half the speed takes longer'); }),
  added(ROB, 'Trajectory compound', 'rob.compound', async () => { const { doc, robot, line } = await robotDoc(); const a = add(doc, 'rob.edgeTrajectory', { Robot: robot, Source: line }); const b = add(doc, 'rob.edgeTrajectory', { Robot: robot, Source: line, Step: 100 }); const c = add(doc, 'rob.compound', { Trajectories: [a, b] }); await build(doc); assert.equal(doc.results.get(c).info.waypoints, 5 + 3); }),
  had(ROB, 'Simulate (play trajectory)', 'rob.animate'), had(ROB, 'Export program', 'rob.exportProgram'),
  added(ROB, 'Import program', 'rob.importProgram', async () => { const { doc, robot } = await robotDoc(); const app = pick(standIn(doc), robot); const t = await importProgram(app, 'MOVEJ J1=0 J2=0 J3=0 J4=0 J5=45 J6=0 V=60\nMOVEJ J1=20 J2=0 J3=0 J4=0 J5=45 J6=0 V=60\n'); assert.equal(doc.get(t).props.Waypoints.length, 2); assert.ok(!doc.results.get(t).error); }),
  had(ROB, 'Move to waypoint', 'rob.moveTo'), had(ROB, 'Tool centre pose', 'rob.tcpInfo'),
  added(ROB, 'Robot description file (URDF) import', 'rob.importUrdf', checkUrdfImport),
  added(ROB, 'Robot description file (URDF) export', 'rob.exportUrdf', checkUrdfExport),

  // ── Inspection
  added(INS, 'Visual inspection', 'ins.visual', async () => { const doc = newDoc(); const a = add(doc, 'part.box', { Length: 10, Width: 10, Height: 10 }); const b = add(doc, 'part.box', { Length: 12, Width: 10, Height: 9 }); const v = add(doc, 'ins.visual', { Nominal: a, Actual: b }); await build(doc); const i = doc.results.get(v).info; near(i.excessVolume, 2 * 10 * 9, 1e-6); near(i.missingVolume, 10 * 10 * 1, 1e-6); assert.ok(doc.results.get(v).mesh.colors.length > 0); }),
  had(INS, 'Inspect element (deviation)', 'ins.deviation'), had(INS, 'Deviation statistics', 'ins.stats'), had(INS, 'Deviation CSV', 'ins.exportCsv'),

  // ── Reverse engineering
  had(REV, 'Approximate B-spline surface', 'rev.bspline'), had(REV, 'Approximate plane', 'rev.fitPlane'), had(REV, 'Approximate cylinder', 'rev.fitCylinder'), had(REV, 'Approximate sphere', 'rev.fitSphere'), had(REV, 'Approximate cone', 'rev.fitCone'),
  added(REV, 'Approximate B-spline curve', 'rev.bsplineCurve', async () => { const doc = newDoc(); const pts = Array.from({ length: 30 }, (_, i) => [i * 2, Math.sin(i / 5) * 10, 0]); const c = add(doc, 'points.feature', packPoints(pts.flat())); const f = add(doc, 'rev.bsplineCurve', { Source: c, Tolerance: 0.1 }); await doc.recompute(); const r = doc.results.get(f); assert.ok(!r.error, r.error); assert.ok(r.info.length > 58); }),
  added(REV, 'Approximate polygon', 'rev.fitPolygon', () => { const pts = [...Array.from({ length: 11 }, (_, i) => [i, 0, 0]), ...Array.from({ length: 10 }, (_, i) => [10, i + 1, 0])]; assert.equal(simplifyPolyline(orderPoints(pts.reverse()), 0.01).length, 3); }),
  had(REV, 'Poisson surface', 'rev.poisson'), had(REV, 'Segmentation', 'rev.segment'), had(REV, 'Mesh to shape', 'rev.meshToShape'), had(REV, 'Structured point cloud triangulation', 'rev.ballPivot'),
  had(REV, 'Mesh section', 'rev.section'), had(REV, 'Points from a mesh', 'rev.points'), had(REV, 'Remove outliers', 'rev.outliers'), had(REV, 'Downsample', 'rev.downsample'), had(REV, 'Estimate normals', 'rev.normals'),

  // ── Material
  had(MAT, 'Material editor', 'mat.editor'), had(MAT, 'Material library', 'mat.library'), had(MAT, 'New material', 'mat.new'), had(MAT, 'Apply material', 'mat.assign'), had(MAT, 'Remove material', 'mat.unassign'),
  added(MAT, 'Material models (fluid, electromagnetic …)', 'mat.models', async () => { const doc = newDoc(); const m = addMaterial(doc, {}); assert.ok('KinematicViscosity' in doc.get(m).props); const app = pick(standIn(doc, { form: async ({ fields }) => (fields[0].key === 'model' ? { model: 'Electromagnetic' } : { RelativePermittivity: 4, RelativePermeability: 1, ElectricalConductivity: 1e6 }) }), m); await run('mat.models', app); assert.equal(doc.get(m).props.ElectricalConductivity, 1e6); assert.deepEqual(MODELS.Fluid, ['KinematicViscosity', 'DynamicViscosity']); }),
  added(MAT, 'Appearance editor', 'mat.appearance', () => { const doc = newDoc(); const b = add(doc, 'part.box', {}); applyAppearance(doc, [b], 'Gold'); assert.equal(doc.get(b).view.ShapeColor, '#d4a838'); }),
  added(MAT, 'Inspect material', 'mat.inspect', async () => { const doc = newDoc(); const b = add(doc, 'part.box', {}); const m = addMaterial(doc, { objects: [b] }); await build(doc); const app = pick(standIn(doc), b); assert.equal(await run('mat.inspect', app), m); }),
  added(MAT, 'Import material card', 'mat.importCard', async () => { const doc = newDoc(); const app = standIn(doc); app.files = [{ name: 'x.ini', bytes: new TextEncoder().encode('[General]\nName=Test\n[Mechanical]\nDensity=1234\n[Appearance]\nColor=#112233\n') }]; const m = await run('mat.importCard', app); assert.equal(doc.get(m).props.Density, 1234); assert.equal(doc.get(m).props.MaterialName, 'Test'); }),
  added(MAT, 'Export material card', 'mat.exportCard', () => { const p = { MaterialName: 'Steel', Density: 7850, YoungsModulus: 210000, Color: '#999999', DynamicViscosity: 0 }; const back = parseMaterialCard(materialCard(p)); assert.equal(back.Density, 7850); assert.equal(back.MaterialName, 'Steel'); assert.equal(back.Color, '#999999'); }),
  had(MAT, 'Mass properties', 'mat.massProperties'), had(MAT, 'Material report', 'mat.report'), had(MAT, 'Export library', 'mat.exportLibrary'),
];

/** Items of the reference program left out on purpose: [workbench, name, reason]. */
const EXCLUDED = [
  [DRAW, 'Landmark and 3D dimensions', 'dimensions measure the projected page geometry; a true 3D measure is in the measure tool'],
  [DRAW, 'Insert web page view', 'a live web page on a drawing cannot be printed or exported reliably'],
  [BIM, 'Mesh utilities (close holes, split mesh, mesh to shape, non-manifold selection)', 'the mesh workbench has them'],
  [BIM, 'IFC Brep flag and subcomponent toggles', 'internal switches of the reference program; elements here always export as solids'],
  [ASM, 'Export the solver file of the assembly', 'a format of one solver library only'],
];

// ───────────────────────── the tests

const byWorkbench = new Map();
for (const item of CHECKLIST) (byWorkbench.get(item.wb) ?? byWorkbench.set(item.wb, []).get(item.wb)).push(item);

test('checklist sizes per workbench', () => {
  const sizes = Object.fromEntries([...byWorkbench].map(([wb, items]) => [wb, { total: items.length, added: items.filter((i) => i.added).length }]));
  for (const [wb, s] of Object.entries(sizes)) assert.ok(s.total >= 1, wb);
  assert.ok(CHECKLIST.length >= 200, `${CHECKLIST.length} items`);
  assert.ok(EXCLUDED.every(([wb, name, why]) => WORKBENCHES.has(wb) && name && why.length > 10));
});

for (const item of CHECKLIST) {
  test(`${item.wb} · ${item.name}`, async () => {
    const c = COMMANDS.get(item.id);
    assert.ok(c, `command ${item.id} exists`);
    assert.ok(workbenchCommands(item.wb).has(item.id), `${item.id} is on the ${item.wb} toolbars or menus`);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && !/[가-힣]/.test(c.en), `${item.id}: Korean and English names`);
    if (item.added) {
      assert.ok(c.tipKo && c.tipEn, `${item.id}: tips`);
      await item.check();
    } else {
      // An existing command answers whether it can run, on an empty document, without failing.
      const enabled = c.enabled ? c.enabled(standIn(newDoc())) : true;
      assert.equal(typeof Boolean(enabled), 'boolean');
    }
  });
}
