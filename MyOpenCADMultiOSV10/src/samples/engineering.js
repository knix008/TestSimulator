// Samples for the newer workbenches: assemblies, analysis, materials, inspection, machining and robots
// ('engineering'), and technical drawings, buildings, surfaces and reverse engineering ('drawing'). Built by
// code like the others; the ones whose result needs a solve (assembly joints, FEM) solve it in the build, the
// same way the workbench commands do, so the sample opens with the answer on screen.
import { setCells } from '../wb/spreadsheet.js';
import { insertParts, addJoint, solveDocument, autoExplodeSteps } from '../wb/assembly.js';
import { makeAnalysis, addMember, solveAnalysis, storeResult } from '../wb/fem.js';
import { addMaterial, massReport } from '../wb/material.js';
import { poseMatrix, placementOfMatrix } from '../wb/robot-kin.js';
import { newPage, addToPage } from '../wb/techdraw.js';
import { composePage } from '../wb/techdraw-compose.js';
import { planAutoDimensions } from '../wb/techdraw-autodim.js';
import { placementOnWall } from '../wb/arch-types.js';
import { packPoints } from '../wb/points.js';

export const ENGINEERING_GROUPS = [
  { id: 'engineering', icon: 'asmWorkbench', ko: '어셈블리·해석·가공', en: 'Assembly, analysis, machining' },
  { id: 'drawing', icon: 'tdWorkbench', ko: '도면·건축·곡면·판금', en: 'Drawings, buildings, surfaces, sheet metal' },
];

const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });
const hide = (doc, ...names) => { for (const n of names) doc.setView(n, 'Visibility', false); };
const color = (doc, name, c) => doc.setView(name, 'ShapeColor', c);
const add = (doc, type, props = {}, label = undefined) => doc.addObject(type, { label, props }).name;
const whole = (obj) => ({ obj, subs: [] });
const ko = (language) => language === 'ko';

/** Recomputes in the build (the document has no kernel yet when the app builds a sample). */
async function build(doc, R) {
  const r = await doc.recompute({ kernel: () => R });
  if (r?.errors?.length) throw new Error(`sample build: ${JSON.stringify(r.errors)}`);
  return r;
}

/** The index (Face1…) of the first face of a built object that passes `test`. */
function faceWhere(doc, name, test) {
  const faces = doc.results.get(name)?.shape?.faces ?? [];
  const i = faces.findIndex(test);
  if (i < 0) throw new Error(`${name}: no such face`);
  return `Face${i + 1}`;
}
/** Every face (Face1…) of a built object that passes `test`. */
function facesWhere(doc, name, test) {
  const out = [];
  (doc.results.get(name)?.shape?.faces ?? []).forEach((f, i) => { if (test(f)) out.push(`Face${i + 1}`); });
  return out;
}
const normal = (f) => f.normalAt(f.center).toTuple();

/** A repeatable random source with Gaussian noise (the same cloud every time). */
function noise(seed = 11) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  return { rnd, gauss };
}

// ───────────────────────── assembly, analysis, machining
const ENGINEERING = [
  {
    id: 'asm-pivot-arm', group: 'engineering', icon: 'asmJointRevolute', workbench: 'assembly',
    ko: ['피벗 팔 (회전 조인트)', '받침 구멍에 팔의 핀을 회전 조인트로 끼우고 40°로 돌린 조립품'],
    en: ['Pivot arm (revolute joint)', 'An arm’s pin held in a bracket hole by a revolute joint, driven to 40°'],
    async build(doc, { R }) {
      const block = add(doc, 'part.box', { Length: 40, Width: 40, Height: 10, Placement: at(-20, -20, 0) });
      const drill = add(doc, 'part.cylinder', { Radius: 4, Height: 30, Placement: at(0, 0, -10) });
      const bracket = add(doc, 'part.cut', { Base: block, Tool: drill }, ko(doc.language) ? '받침' : 'Bracket');
      const bar = add(doc, 'part.box', { Length: 70, Width: 12, Height: 6, Placement: at(-6, -6, 0) });
      const pin = add(doc, 'part.cylinder', { Radius: 4, Height: 10, Placement: at(0, 0, -10) });
      const arm = add(doc, 'part.fuse', { Shapes: [bar, pin], Refine: true }, ko(doc.language) ? '팔' : 'Arm');
      hide(doc, drill, bar, pin);
      await build(doc, R);
      const { assembly, parts: [p1, p2] } = insertParts(doc, [bracket, arm]);
      // The arm starts away from the bracket, tilted: the solve brings the pin into the hole.
      doc.setProp(p2, 'Placement', { base: [30, 40, 25], axis: [1, 0.3, 0], angle: 30 });
      await build(doc, R);
      const cyl = (f) => f.geomType === 'CYLINDRE' || f.geomType === 'CYLINDER';
      addJoint(doc, 'revolute', { obj: p1, sub: faceWhere(doc, p1, cyl) }, { obj: p2, sub: faceWhere(doc, p2, cyl) }, { drive: true, angle: 40 });
      await build(doc, R);
      solveDocument(doc, R, assembly);
      color(doc, p1, '#8a94a6'); color(doc, p2, '#e0a96d');
    },
  },
  {
    id: 'asm-exploded-stack', group: 'engineering', icon: 'asmExplode', workbench: 'assembly',
    ko: ['분해도', '판·허브·덮개·볼트 조립품을 분해도로 펼침 (계수로 벌어짐 조절)'],
    en: ['Exploded view', 'A plate, hub, cap and bolt assembly pulled apart (the factor sets the spread)'],
    async build(doc, { R }) {
      const k = ko(doc.language);
      const plate = add(doc, 'part.box', { Length: 60, Width: 60, Height: 8, Placement: at(-30, -30, 0) }, k ? '판' : 'Plate');
      const hub = add(doc, 'part.tube', { OuterRadius: 14, InnerRadius: 8, Height: 20, Placement: at(0, 0, 8) }, k ? '허브' : 'Hub');
      const cap = add(doc, 'part.cylinder', { Radius: 20, Height: 5, Placement: at(0, 0, 28) }, k ? '덮개' : 'Cap');
      const bolt = add(doc, 'part.cylinder', { Radius: 3, Height: 16, Placement: at(22, 22, -4) }, k ? '볼트' : 'Bolt');
      await build(doc, R);
      const { assembly, parts } = insertParts(doc, [plate, hub, cap, bolt]);
      await build(doc, R);
      const ev = add(doc, 'asm.explodedView', { Assembly: assembly, Steps: autoExplodeSteps(doc, assembly) });
      hide(doc, ...parts);
      color(doc, ev, '#6d9ee0');
    },
  },
  {
    id: 'fem-cantilever', group: 'engineering', icon: 'femSolverStatic', workbench: 'fem',
    ko: ['외팔보 정적 해석', '강철 보의 한쪽 끝을 고정하고 끝에 500 N을 걸어 푼 응력 분포'],
    en: ['Cantilever static analysis', 'A steel beam fixed at one end with 500 N on the tip, solved: the stress picture'],
    async build(doc, { R }) {
      const beam = add(doc, 'part.box', { Length: 200, Width: 20, Height: 20 }, ko(doc.language) ? '보' : 'Beam');
      await build(doc, R);
      addMaterial(doc, { libraryId: 'steel-1020', objects: [beam] });
      const a = makeAnalysis(doc, { shapes: [beam], solver: 'Static' });
      const mesh = doc.get(a).props.Group.find((n) => doc.get(n).type === 'fem.mesh');
      doc.setProp(mesh, 'ElementSize', 6);
      addMember(doc, a, 'fem.fixed', { References: [{ obj: beam, subs: [faceWhere(doc, beam, (f) => normal(f)[0] < -0.9)] }] });
      addMember(doc, a, 'fem.force', { References: [{ obj: beam, subs: [faceWhere(doc, beam, (f) => normal(f)[0] > 0.9)] }], Force: 500, Direction: [0, 0, -1] });
      await build(doc, R);
      const result = storeResult(doc, a, solveAnalysis(doc, a, { shapeOf: (n) => doc.results.get(n)?.shape ?? null }));
      // The bending stress along the top fibre (a line with its values; the line chart command plots it).
      addMember(doc, a, 'fem.postLine', { Result: result, Start: [0, 10, 19.5], End: [200, 10, 19.5], Samples: 41 });
      await build(doc, R);
    },
  },
  {
    id: 'fem-heatsink', group: 'engineering', icon: 'femSolverThermal', workbench: 'fem',
    ko: ['방열판 열 해석', '알루미늄 방열판 바닥 90 °C, 핀 끝 25 °C일 때의 온도 분포'],
    en: ['Heat sink thermal analysis', 'An aluminium heat sink at 90 °C underneath and 25 °C at the fin tips: the temperatures'],
    async build(doc, { R }) {
      const base = add(doc, 'part.box', { Length: 60, Width: 40, Height: 5 });
      const fins = [0, 1, 2, 3, 4].map((i) => add(doc, 'part.box', { Length: 3, Width: 40, Height: 22, Placement: at(4 + i * 12.25, 0, 5) }));
      const sink = add(doc, 'part.fuse', { Shapes: [base, ...fins], Refine: true }, ko(doc.language) ? '방열판' : 'Heat sink');
      hide(doc, base, ...fins);
      await build(doc, R);
      addMaterial(doc, { libraryId: 'al-6061', objects: [sink] });
      const a = makeAnalysis(doc, { shapes: [sink], solver: 'Thermal' });
      const mesh = doc.get(a).props.Group.find((n) => doc.get(n).type === 'fem.mesh');
      doc.setProp(mesh, 'ElementSize', 4);
      const flat = (z, up) => (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - z) < 1e-6 && (up ? normal(f)[2] > 0.9 : normal(f)[2] < -0.9);
      addMember(doc, a, 'fem.temperature', { References: [{ obj: sink, subs: facesWhere(doc, sink, flat(0, false)) }], Temperature: 90 });
      addMember(doc, a, 'fem.temperature', { References: [{ obj: sink, subs: facesWhere(doc, sink, flat(27, true)) }], Temperature: 25 });
      await build(doc, R);
      storeResult(doc, a, solveAnalysis(doc, a, { shapeOf: (n) => doc.results.get(n)?.shape ?? null }));
    },
  },
  {
    id: 'mat-mass-table', group: 'engineering', icon: 'matMass', workbench: 'material',
    ko: ['재료와 질량', '강철 축·알루미늄 판·황동 부시·ABS 덮개에 재료를 주고 질량을 표로 정리'],
    en: ['Materials and mass', 'Steel shaft, aluminium plate, brass bush and ABS cover with their materials, masses in a table'],
    async build(doc, { R }) {
      const k = ko(doc.language);
      const shaft = add(doc, 'part.cylinder', { Radius: 6, Height: 80, Placement: at(30, 20, -20) }, k ? '축' : 'Shaft');
      const plate = add(doc, 'part.box', { Length: 60, Width: 40, Height: 8 }, k ? '판' : 'Plate');
      const bush = add(doc, 'part.tube', { OuterRadius: 11, InnerRadius: 6, Height: 12, Placement: at(30, 20, 8) }, k ? '부시' : 'Bush');
      const cover = add(doc, 'part.box', { Length: 60, Width: 40, Height: 3, Placement: at(0, 0, 40) }, k ? '덮개' : 'Cover');
      await build(doc, R);
      for (const [id, obj] of [['steel-1020', shaft], ['al-6061', plate], ['brass', bush], ['abs', cover]]) addMaterial(doc, { libraryId: id, objects: [obj] });
      doc.setView(cover, 'Transparency', 50);
      await build(doc, R);
      const rows = massReport(doc, [shaft, plate, bush, cover]);
      const cells = k ? { A1: '부품', B1: '재료', C1: '부피 (cm³)', D1: '밀도 (kg/m³)', E1: '질량 (kg)' } : { A1: 'Part', B1: 'Material', C1: 'Volume (cm³)', D1: 'Density (kg/m³)', E1: 'Mass (kg)' };
      rows.forEach((r, i) => {
        const n = i + 2;
        Object.assign(cells, { [`A${n}`]: r.label, [`B${n}`]: r.material ?? '', [`C${n}`]: String(Math.round(r.volume / 10) / 100), [`D${n}`]: String(r.density ?? 0), [`E${n}`]: String(Math.round((r.mass ?? 0) * 10000) / 10000) });
      });
      const last = rows.length + 1;
      Object.assign(cells, { [`A${last + 2}`]: k ? '합계' : 'Total', [`E${last + 2}`]: `=sum(E2:E${last})` });
      const sheet = doc.addObject('spreadsheet.sheet', { label: k ? '질량' : 'Mass' });
      setCells(doc, sheet.name, cells);
    },
  },
  {
    id: 'ins-worn-shaft', group: 'engineering', icon: 'insDeviation', workbench: 'inspection',
    ko: ['마모된 축 검사', '측정 메시를 설계 원기둥과 비교한 편차 색 (허용차 ±0.2)'],
    en: ['Worn shaft inspection', 'A measured mesh compared with the design cylinder, coloured by deviation (±0.2 tolerance)'],
    build(doc) {
      const k = ko(doc.language);
      const design = add(doc, 'part.cylinder', { Radius: 15, Height: 60 }, k ? '설계' : 'Design');
      // The measured part: wider at the bottom, worn thin at the top.
      const worn = add(doc, 'part.cone', { Radius1: 15.4, Radius2: 14.5, Height: 60 });
      const scan = add(doc, 'mesh.fromShape', { Source: worn, LinearDeflection: 0.3, AngularDeflection: 10 }, k ? '측정 메시' : 'Measured mesh');
      add(doc, 'ins.deviation', { Source: scan, Reference: design, Tolerance: 0.2 });
      hide(doc, worn, scan);
      doc.setView(design, 'Transparency', 80);
    },
  },
  {
    id: 'cam-plate-job', group: 'engineering', icon: 'camJob', workbench: 'cam',
    ko: ['판 가공 작업', '윗면 깎기·포켓·드릴 경로 (가공 시뮬레이션은 숨겨 두었으니 보이기로 켜 보세요)'],
    en: ['Plate machining job', 'Facing, pocket and drilling toolpaths (the machining simulation is hidden: show it to see the cut stock)'],
    async build(doc, { R }) {
      const k = ko(doc.language);
      const plate = add(doc, 'part.box', { Length: 80, Width: 50, Height: 12 });
      const pocketTool = add(doc, 'part.box', { Length: 30, Width: 24, Height: 10, Placement: at(10, 13, 6) });
      const cut1 = add(doc, 'part.cut', { Base: plate, Tool: pocketTool });
      const holes = [[55, 12], [70, 12], [55, 38], [70, 38]].map(([x, y]) => add(doc, 'part.cylinder', { Radius: 3, Height: 20, Placement: at(x, y, -4) }));
      const drills = add(doc, 'part.fuse', { Shapes: holes });
      const part = add(doc, 'part.cut', { Base: cut1, Tool: drills }, k ? '부품' : 'Part');
      hide(doc, plate, pocketTool, cut1, drills, ...holes);
      await build(doc, R);
      const job = add(doc, 'cam.job', { Model: part, StockMargin: 3, StockTop: 1 });
      const t1 = add(doc, 'cam.tool', { Job: job, ToolNumber: 1, ToolType: 'endmill', Diameter: 6, FeedRate: 800, PlungeRate: 200, SpindleSpeed: 12000 });
      const t2 = add(doc, 'cam.tool', { Job: job, ToolNumber: 2, ToolType: 'drill', Diameter: 6, TipAngle: 118, PlungeRate: 150 });
      const floor = faceWhere(doc, part, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 6) < 1e-6 && normal(f)[2] > 0.9);
      add(doc, 'cam.facing', { Job: job, Tool: t1 });
      add(doc, 'cam.pocket', { Job: job, Tool: t1, Base: [{ obj: part, subs: [floor] }], Pattern: 'offset', StepOver: 40, StepDown: 3 });
      add(doc, 'cam.drilling', { Job: job, Tool: t2, PeckDepth: 3 });
      const sim = add(doc, 'cam.simulation', { Job: job, CellSize: 1 });
      hide(doc, sim);
    },
  },
  {
    id: 'rob-pick-place', group: 'engineering', icon: 'robTrajectory', workbench: 'robot',
    ko: ['로봇 집어 옮기기', '6축 로봇이 관절 이동·직선 이동으로 두 탁자 사이를 오가는 경로'],
    en: ['Robot pick and place', 'A 6-axis robot moving between two tables with joint and straight-line moves'],
    build(doc) {
      const k = ko(doc.language);
      const robot = add(doc, 'rob.robot', { ToolLength: 80, J2: 10, J3: -20, J5: 60 }, k ? '로봇' : 'Robot');
      const t1 = add(doc, 'part.box', { Length: 400, Width: 300, Height: 380, Placement: at(700, -500, 0) }, k ? '탁자 1' : 'Table 1');
      const t2 = add(doc, 'part.box', { Length: 400, Width: 300, Height: 380, Placement: at(700, 200, 0) }, k ? '탁자 2' : 'Table 2');
      color(doc, t1, '#b8956a'); color(doc, t2, '#b8956a');
      const down = [0, 180, 0];
      const stops = [
        [[900, -350, 650], 'joint', 60], [[900, -350, 450], 'linear', 150], [[900, -350, 650], 'linear', 150],
        [[900, 350, 650], 'joint', 90], [[900, 350, 450], 'linear', 150], [[900, 350, 650], 'linear', 150],
      ];
      const wps = stops.map(([p, type, speed], i) => add(doc, 'rob.waypoint', { Placement: placementOfMatrix(poseMatrix(p, down)), MoveType: type, Speed: speed }, `${k ? '경유점' : 'Waypoint'} ${i + 1}`));
      add(doc, 'rob.trajectory', { Robot: robot, Waypoints: wps }, k ? '경로' : 'Trajectory');
    },
  },
];

// ───────────────────────── drawings, buildings, surfaces
/** A stepped block: a 80 × 50 × 10 base with an upright at one end and a Ø16 hole. */
function steppedBlock(doc) {
  const base = add(doc, 'part.box', { Length: 80, Width: 50, Height: 10 });
  const up = add(doc, 'part.box', { Length: 20, Width: 50, Height: 30, Placement: at(60, 0, 10) });
  const body = add(doc, 'part.fuse', { Shapes: [base, up], Refine: true });
  const hole = add(doc, 'part.cylinder', { Radius: 8, Height: 30, Placement: at(28, 25, -10) });
  const part = add(doc, 'part.cut', { Base: body, Tool: hole, Refine: true }, ko(doc.language) ? '블록' : 'Block');
  hide(doc, base, up, body, hole);
  color(doc, part, '#8fb3d9');
  return part;
}
const DRAWING = [
  {
    id: 'td-projection', group: 'drawing', openPage: true, icon: 'tdProjGroup', workbench: 'techdraw',
    ko: ['투상도와 치수', '계단 블록의 정면·평면·우측·등각 투상과 치수가 있는 A3 도면'],
    en: ['Projections and dimensions', 'An A3 page with front, top, right and isometric views of a stepped block, dimensioned'],
    async build(doc, { R }) {
      const part = steppedBlock(doc);
      const page = newPage(doc, { paper: 'A3', title: ko(doc.language) ? '계단 블록' : 'Stepped block' });
      const g = addToPage(doc, page, 'td.projGroup', { Source: [part], Projections: ['Front', 'Top', 'Right', 'Isometric'], X: 170, Y: 165, ScaleType: 'Custom', Scale: 1.2 }).name;
      await build(doc, R);
      // The dimensions come from automatic dimensioning: outside the views, attached to the model, no overlaps.
      const model = composePage(doc, page.name, { lang: ko(doc.language) ? 'ko' : 'en' });
      for (const p of planAutoDimensions(model, [...model.frames.values()].filter((f) => f.name === g))) addToPage(doc, page, 'td.dimension', p.props);
      await build(doc, R);
      addToPage(doc, page, 'td.text', { Text: ko(doc.language) ? '재질: 알루미늄\n모서리 0.5 모따기' : 'Material: aluminium\nBreak edges 0.5', X: 30, Y: 50, Frame: true });
    },
  },
  {
    id: 'td-section-detail', group: 'drawing', openPage: true, icon: 'tdSection', workbench: 'techdraw',
    ko: ['단면도와 상세도', '플랜지 평면도에서 자른 단면 A-A와 3배 상세도 B'],
    en: ['Section and detail views', 'Section A-A cut from the plan of a flange, and a 3:1 detail B'],
    async build(doc, { R }) {
      const disc = add(doc, 'part.cylinder', { Radius: 50, Height: 10 });
      const hub = add(doc, 'part.cylinder', { Radius: 22, Height: 25 });
      const body = add(doc, 'part.fuse', { Shapes: [disc, hub], Refine: true });
      const bore = add(doc, 'part.cylinder', { Radius: 12, Height: 40, Placement: at(0, 0, -5) });
      const bolts = [0, 90, 180, 270].map((a) => add(doc, 'part.cylinder', { Radius: 5, Height: 20, Placement: at(36 * Math.cos((a * Math.PI) / 180), 36 * Math.sin((a * Math.PI) / 180), -5) }));
      const tools = add(doc, 'part.fuse', { Shapes: [bore, ...bolts] });
      const part = add(doc, 'part.cut', { Base: body, Tool: tools }, ko(doc.language) ? '플랜지' : 'Flange');
      hide(doc, disc, hub, body, bore, tools, ...bolts);
      color(doc, part, '#c9a66b');
      const page = newPage(doc, { paper: 'A3', title: ko(doc.language) ? '플랜지' : 'Flange' });
      const view = addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 110, Y: 190, ScaleType: 'Custom', Scale: 1.5 }).name;
      addToPage(doc, page, 'td.section', { BaseView: view, Direction: 'Up', SectionLabel: 'A', X: 110, Y: 70, ScaleType: 'Custom', Scale: 1.5 });
      addToPage(doc, page, 'td.detail', { BaseView: view, AnchorU: 36, AnchorV: 0, Radius: 9, ScaleFactor: 3, Reference: 'B', X: 300, Y: 170 });
      await build(doc, R);
    },
  },
  {
    id: 'arch-house', group: 'drawing', icon: 'archBuilding', workbench: 'arch',
    ko: ['작은 집', '바닥·벽 네 개·문·창문 셋과 박공지붕으로 지은 집'],
    en: ['Small house', 'A slab, four walls, a door, three windows and a gable roof'],
    async build(doc, { R }) {
      const k = ko(doc.language);
      const L = 8000; const W = 6000; const H = 2800;
      const corners = [[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0]];
      const walls = corners.map((p, i) => add(doc, 'arch.wall', { Points: [p, corners[(i + 1) % 4]], Width: 200, Height: H, Align: 'Left' }, `${k ? '벽' : 'Wall'} ${i + 1}`));
      const slab = add(doc, 'arch.floor', { Points: corners, Thickness: 250 }, k ? '바닥' : 'Slab');
      await build(doc, R);
      const door = add(doc, 'arch.door', { Width: 1000, Height: 2100, Hosts: [walls[0]], Placement: placementOnWall(doc, walls[0], 0.3, 0) }, k ? '현관문' : 'Front door');
      const windows = [[walls[0], 0.72], [walls[1], 0.5], [walls[2], 0.5]].map(([w, t], i) => add(doc, 'arch.window', { Width: 1400, Height: 1200, Hosts: [w], Placement: placementOnWall(doc, w, t, 900) }, `${k ? '창문' : 'Window'} ${i + 1}`));
      const roof = add(doc, 'arch.roof', { Points: corners.map(([x, y]) => [x, y, H]), Angles: [30, 90, 30, 90], Overhang: 400, Thickness: 200 }, k ? '지붕' : 'Roof');
      add(doc, 'arch.level', { Group: [slab, ...walls, door, ...windows, roof], Elevation: 0, Height: H }, k ? '1층' : 'Ground floor');
      for (const w of walls) color(doc, w, '#e8e0d0');
      color(doc, slab, '#9a9a9a'); color(doc, roof, '#a04a3a');
    },
  },
  {
    id: 'arch-stairs', group: 'drawing', icon: 'archStairs', workbench: 'arch',
    ko: ['계단과 난간', '1층 바닥에서 2층 슬래브까지 오르는 16단 계단과 양쪽 난간'],
    en: ['Stairs and railings', 'A 16-step stair from the ground slab up to an upper slab, with railings on both sides'],
    build(doc) {
      const k = ko(doc.language);
      const H = 2800; const run = 4000; const w = 1200;
      const ground = add(doc, 'arch.floor', { Points: [[-1500, -500, 0], [run + 2500, -500, 0], [run + 2500, w + 500, 0], [-1500, w + 500, 0]], Thickness: 200 }, k ? '1층 바닥' : 'Ground slab');
      const upper = add(doc, 'arch.floor', { Points: [[run, -500, H], [run + 2500, -500, H], [run + 2500, w + 500, H], [run, w + 500, H]], Thickness: 200 }, k ? '2층 슬래브' : 'Upper slab');
      const stairs = add(doc, 'arch.stairs', { Length: run, Width: w, Height: H, NumberOfSteps: 16 }, k ? '계단' : 'Stairs');
      const rails = [50, w - 50].map((y, i) => add(doc, 'arch.railing', { Points: [[0, y, 0], [run, y, H]], Height: 900, PostSpacing: 1000, PostSize: 40, RailSize: 50 }, `${k ? '난간' : 'Railing'} ${i + 1}`));
      const edge = add(doc, 'arch.railing', { Points: [[run, w + 500, H], [run + 2500, w + 500, H]], Height: 1000, PostSpacing: 800, PostSize: 40, RailSize: 50 }, k ? '2층 난간' : 'Upper railing');
      color(doc, ground, '#9a9a9a'); color(doc, upper, '#b0b0b0'); color(doc, stairs, '#c9a66b');
      for (const r of [...rails, edge]) color(doc, r, '#5a6270');
    },
  },
  {
    id: 'arch-level-spaces', group: 'drawing', icon: 'archSchedule', workbench: 'arch',
    ko: ['층·공간·수량표', '외벽과 칸막이벽으로 나눈 방 세 개의 면적, 그리고 모든 요소의 수량표'],
    en: ['Level, spaces and schedule', 'Outer walls and partitions making three rooms with their areas, and a schedule of every element'],
    async build(doc, { R }) {
      const k = ko(doc.language);
      const H = 2700;
      const outline = [[0, 0, 0], [10000, 0, 0], [10000, 7000, 0], [0, 7000, 0]];
      const outer = add(doc, 'arch.wall', { Points: outline, Closed: true, Width: 250, Height: H, Align: 'Left' }, k ? '외벽' : 'Outer walls');
      const p1 = add(doc, 'arch.wall', { Points: [[5000, 250, 0], [5000, 6750, 0]], Width: 120, Height: H }, k ? '칸막이 1' : 'Partition 1');
      const p2 = add(doc, 'arch.wall', { Points: [[5060, 4000, 0], [9750, 4000, 0]], Width: 120, Height: H }, k ? '칸막이 2' : 'Partition 2');
      const slab = add(doc, 'arch.floor', { Points: outline, Thickness: 200 }, k ? '바닥' : 'Slab');
      const rooms = [
        [[[250, 250, 0], [4940, 250, 0], [4940, 6750, 0], [250, 6750, 0]], k ? '거실' : 'Living room'],
        [[[5060, 250, 0], [9750, 250, 0], [9750, 3940, 0], [5060, 3940, 0]], k ? '부엌' : 'Kitchen'],
        [[[5060, 4060, 0], [9750, 4060, 0], [9750, 6750, 0], [5060, 6750, 0]], k ? '침실' : 'Bedroom'],
      ].map(([pts, name]) => add(doc, 'arch.space', { Points: pts, Height: H, Usage: name }, name));
      const table = add(doc, 'arch.equipment', { Preset: 'Table', Length: 1600, Width: 900, Height: 750, Placement: at(1700, 900, 0) }, k ? '식탁' : 'Table');
      await build(doc, R);
      const door = add(doc, 'arch.door', { Width: 900, Height: 2100, Hosts: [p1], Placement: placementOnWall(doc, p1, 0.3, 0) }, k ? '문' : 'Door');
      add(doc, 'arch.level', { Group: [slab, outer, p1, p2, door, ...rooms, table], Elevation: 0, Height: H }, k ? '1층' : 'Ground floor');
      add(doc, 'arch.schedule', {}, k ? '수량표' : 'Schedule');
      color(doc, outer, '#e8e0d0'); color(doc, slab, '#9a9a9a');
      ['#7bc47f', '#f2d16b', '#6d9ee0'].forEach((c, i) => { color(doc, rooms[i], c); doc.setView(rooms[i], 'Transparency', 60); });
    },
    view: 'top',
  },
  {
    id: 'srf-filling-sections', group: 'drawing', icon: 'srfFilling', workbench: 'surface',
    ko: ['채움 곡면과 단면 곡면', '휘어진 네 변을 채운 곡면, 세 원을 잇는 곡면, 두 선 사이의 직선 곡면'],
    en: ['Filled and skinned surfaces', 'A patch filling four bent edges, a skin through three circles and a ruled surface between two lines'],
    build(doc) {
      const pts = [[0, 0, 0], [40, 0, 10], [40, 40, 0], [0, 40, 10]];
      const edges = pts.map((p, i) => add(doc, 'part.line', { Start: p, End: pts[(i + 1) % 4] }));
      const fill = add(doc, 'srf.filling', { Boundary: edges.map(whole) });
      const circles = [[0, 14], [20, 8], [40, 12]].map(([z, r]) => add(doc, 'part.circle', { Radius: r, Placement: at(80, 20, z) }));
      const skin = add(doc, 'srf.sections', { Sections: circles.map(whole) });
      const l1 = add(doc, 'part.line', { Start: [120, 0, 0], End: [160, 0, 0] });
      const l2 = add(doc, 'part.line', { Start: [120, 40, 20], End: [160, 40, -10] });
      const ruled = add(doc, 'srf.ruled', { Curve1: whole(l1), Curve2: whole(l2) });
      color(doc, fill, '#6d9ee0'); color(doc, skin, '#7bc47f'); color(doc, ruled, '#e0a96d');
    },
  },
  {
    id: 'srf-blend-sew', group: 'drawing', icon: 'srfSew', workbench: 'surface',
    ko: ['이음 곡선과 꿰매기', '두 선을 부드럽게 잇는 곡선, 판 여섯 장을 꿰매 만든 닫힌 입체, 구에 투영한 곡선'],
    en: ['Blend curve and sewing', 'A smooth curve joining two lines, six plates sewn into a closed solid, a curve projected onto a sphere'],
    build(doc) {
      const a = add(doc, 'part.line', { Start: [0, 0, 0], End: [30, 0, 0] });
      const b = add(doc, 'part.line', { Start: [50, 25, 10], End: [80, 25, 10] });
      add(doc, 'srf.blendCurve', { Edge1: { obj: a, subs: ['Edge1'] }, Edge2: { obj: b, subs: ['Edge1'] } });
      // Six square plates on the sides of a 30 mm cube (two flat, two turned about X, two about Y).
      const plate = (x, y, z, axis, angle) => add(doc, 'part.plane', { Length: 30, Width: 30, Placement: { base: [x, y, z], axis, angle } });
      const plates = [
        plate(0, 50, 0, [0, 0, 1], 0), plate(0, 50, 30, [0, 0, 1], 0),
        plate(0, 50, 0, [1, 0, 0], 90), plate(0, 80, 0, [1, 0, 0], 90),
        plate(0, 50, 0, [0, 1, 0], -90), plate(30, 50, 0, [0, 1, 0], -90),
      ];
      const sewn = add(doc, 'srf.sew', { Shapes: plates, MakeSolid: true });
      const ball = add(doc, 'part.sphere', { Radius: 20, Placement: at(110, 20, 0) });
      const line = add(doc, 'part.line', { Start: [98, 10, 40], End: [122, 30, 40] });
      add(doc, 'srf.curveOnSurface', { Curve: whole(line), Surface: { obj: ball, subs: ['Face1'] }, Samples: 40 });
      hide(doc, ...plates);
      color(doc, sewn, '#c88be0');
      doc.setView(ball, 'Transparency', 60);
    },
  },
  {
    id: 'rev-fit-cloud', group: 'drawing', icon: 'revFit', workbench: 'reverse',
    ko: ['점 구름에 맞춘 형상', '잡음 섞인 측정 점에서 평면·원기둥·구를 최소제곱으로 찾고, 고리 스캔은 닫힌 표면으로 만듦'],
    en: ['Shapes fitted to a point cloud', 'A plane, a cylinder and a sphere found by least squares in noisy measured points; a ring scan rebuilt as a closed surface'],
    build(doc) {
      const k = ko(doc.language);
      const { rnd, gauss } = noise(7);
      const n = 0.15;
      const jitter = (p) => p.map((v) => v + n * gauss());
      const cloud = (count, pointAt) => Float32Array.from(Array.from({ length: count }, pointAt).flatMap(jitter));
      const plane = cloud(1500, () => [rnd() * 120 - 20, rnd() * 80 - 20, 0]);
      const cyl = cloud(2500, () => { const a = rnd() * 2 * Math.PI; return [15 * Math.cos(a), 15 * Math.sin(a), rnd() * 40]; });
      const ball = cloud(2000, () => { const z = rnd() * 1.6 - 0.6; const a = rnd() * 2 * Math.PI; const s = Math.sqrt(1 - z * z); return [70 + 18 * s * Math.cos(a), 20 + 18 * s * Math.sin(a), 10 + 18 * z]; });
      const clouds = [[plane, 'Plane', k ? '바닥 점' : 'Floor points', '#7bc47f'], [cyl, 'Cylinder', k ? '기둥 점' : 'Post points', '#6d9ee0'], [ball, 'Sphere', k ? '공 점' : 'Ball points', '#e06d6d']];
      for (const [pts, kind, label, c] of clouds) {
        const pc = add(doc, 'points.feature', packPoints(pts), label);
        const fit = add(doc, 'rev.fit', { Source: pc, Kind: kind });
        color(doc, fit, c);
        doc.setView(fit, 'Transparency', 40);
      }
      // A scanned ring (with a few stray points): stray points removed, then a closed surface (Poisson-style).
      const ring = cloud(2500, () => { let u; let v; do { u = rnd() * 2 * Math.PI; v = rnd() * 2 * Math.PI; } while (rnd() > (14 + 5 * Math.cos(v)) / 19); return [35 + (14 + 5 * Math.cos(v)) * Math.cos(u), 95 + (14 + 5 * Math.cos(v)) * Math.sin(u), 6 + 5 * Math.sin(v)]; });
      const stray = Float32Array.from(Array.from({ length: 20 }, () => [35 + rnd() * 60 - 30, 95 + rnd() * 60 - 30, 6 + rnd() * 30 - 5]).flat());
      const scan = new Float32Array(ring.length + stray.length); scan.set(ring); scan.set(stray, ring.length);
      const raw = add(doc, 'points.feature', packPoints(scan), k ? '고리 스캔 점' : 'Ring scan points');
      const clean = add(doc, 'rev.outliers', { Source: raw }, k ? '정리한 점' : 'Cleaned points');
      doc.setView(raw, 'Visibility', false);
      const surface = add(doc, 'rev.poisson', { Source: clean, Depth: 5 }, k ? '닫힌 표면' : 'Closed surface');
      color(doc, surface, '#d9a441');
    },
  },
];

export const ENGINEERING_SAMPLES = [...ENGINEERING, ...DRAWING];
