// Showcase samples: one more row for each group of the start page, so every group fills whole rows of six. Each
// shows its workbench at work on a real part: a chess pawn and a pipe tee (Part), a bearing housing, a threaded
// bolt, a V-belt pulley, a bottle and a gear pair (Part Design), parametric scripts (CSG), a terrain mesh, a survey
// point cloud, a gear calculator sheet and a vibration chart (other), a gear train, a modal analysis, a machining
// job and a welding robot (engineering), an assembly drawing with its parts list and a steel frame (drawing).
import { createSketchGeometry, addRectangle, addCircle, addPolygon, addLine, arcThrough } from '../cad/sketch.js';
import { addFeature, addToBody, createBody } from '../wb/partdesign.js';
import { setCells, setAlias } from '../wb/spreadsheet.js';
import { addSeries } from '../wb/plot-lib.js';
import { packMesh, makeMesh } from '../wb/mesh-kit.js';
import { packPoints } from '../wb/points.js';
import { insertParts, addJoint, solveDocument } from '../wb/assembly.js';
import { applyCouplings } from '../wb/assembly-more.js';
import { makeAnalysis, addMember, meshPreview } from '../wb/fem.js';
import { addMaterial } from '../wb/material.js';
import { newPage, addToPage } from '../wb/techdraw.js';

const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });
const hide = (doc, ...names) => { for (const n of names) doc.setView(n, 'Visibility', false); };
const color = (doc, name, c) => doc.setView(name, 'ShapeColor', c);
const add = (doc, type, props = {}, label = undefined) => doc.addObject(type, { label, props }).name;
const ko = (doc) => doc.language === 'ko';
/** The Korean or the English word, by the document's language. */
const w = (doc, k, e) => (ko(doc) ? k : e);

function sketch(doc, draw, props = {}, { body = true } = {}) {
  const g = createSketchGeometry();
  draw(g);
  const s = doc.addObject('sketch', { props: { MapMode: 'XY', ...props, Geometry: g } });
  if (body) addToBody(doc, s.name);
  return s.name;
}
const offsetZ = (z) => ({ AttachmentOffset: at(0, 0, z) });
const polyline = (g, pts, closed = true) => { for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0); i++) addLine(g, ...pts[i], ...pts[(i + 1) % pts.length]); };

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
const normal = (f) => f.normalAt(f.center).toTuple();
const isCylinder = (f) => f.geomType === 'CYLINDRE' || f.geomType === 'CYLINDER';

/** A repeatable random source with Gaussian noise. */
function noise(seed = 5) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  return { rnd, gauss };
}

/** The height of the sample terrain (a hill, a ridge and a hollow) at (x, y), in metres. */
function terrainHeight(x, y) {
  const hill = 14 * Math.exp(-((x - 30) ** 2 + (y - 40) ** 2) / 900);
  const ridge = 7 * Math.exp(-((x - 75) ** 2) / 300) * (0.6 + 0.4 * Math.sin(y / 15));
  const hollow = -5 * Math.exp(-((x - 70) ** 2 + (y - 80) ** 2) / 250);
  return 4 + hill + ridge + hollow + 0.8 * Math.sin(x / 7) * Math.cos(y / 9);
}
/** A height colour: green low, brown in the middle, white at the top (0..1 each). */
function heightColor(t) {
  const stops = [[0, [0.24, 0.55, 0.3]], [0.45, [0.62, 0.55, 0.32]], [0.8, [0.55, 0.42, 0.3]], [1, [0.95, 0.95, 0.95]]];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, a] = stops[i - 1]; const [t1, b] = stops[i]; const u = (t - t0) / (t1 - t0);
      return a.map((v, k) => v + (b[k] - v) * u);
    }
  }
  return stops[stops.length - 1][1];
}

// ───────────────────────── Part
const PART = [
  {
    id: 'part-chess-pawn', group: 'part', icon: 'partRevolve', workbench: 'part',
    ko: ['체스 폰', '받침 윤곽을 회전하고 고리와 공 머리를 합친 말'], en: ['Chess pawn', 'A revolved base, a collar ring and a ball head fused together'],
    build(doc) {
      const s = sketch(doc, (g) => polyline(g, [[0, 0], [16, 0], [16, 3], [14, 4.5], [14, 6.5], [11.5, 8], [9, 11], [6.5, 22], [5.5, 30], [5, 34], [0, 34]]), { MapMode: 'XZ' }, { body: false });
      const body = add(doc, 'part.revolve', { Source: s, Axis: [0, 0, 1], Base: [0, 0, 0], Angle: 360, Solid: true }, w(doc, '몸통', 'Body'));
      const collar = add(doc, 'part.torus', { Radius1: 6.5, Radius2: 2.2, Placement: at(0, 0, 33) }, w(doc, '고리', 'Collar'));
      const head = add(doc, 'part.sphere', { Radius: 8, Placement: at(0, 0, 41) }, w(doc, '머리', 'Head'));
      const pawn = add(doc, 'part.fuse', { Shapes: [body, collar, head], Refine: true }, w(doc, '폰', 'Pawn'));
      hide(doc, s, body, collar, head);
      color(doc, pawn, '#f1ede4');
    },
  },
  {
    id: 'part-pipe-tee', group: 'part', icon: 'partFuse', workbench: 'part',
    ko: ['배관 T 이음', '관 둘과 플랜지 셋을 합치고 속을 파낸 T자 이음'], en: ['Pipe tee', 'Two pipes and three flanges fused, then hollowed out'],
    build(doc) {
      const alongX = (x, r, h) => add(doc, 'part.cylinder', { Radius: r, Height: h, Placement: at(x, 0, 0, [0, 1, 0], 90) });
      const main = alongX(-60, 12, 120);
      const branch = add(doc, 'part.cylinder', { Radius: 10, Height: 60 });
      const flanges = [alongX(-60, 22, 6), alongX(54, 22, 6), add(doc, 'part.cylinder', { Radius: 20, Height: 6, Placement: at(0, 0, 54) })];
      const outer = add(doc, 'part.fuse', { Shapes: [main, branch, ...flanges] }, w(doc, '바깥', 'Outside'));
      const bore = alongX(-65, 9, 130);
      const branchBore = add(doc, 'part.cylinder', { Radius: 7, Height: 70 });
      const inner = add(doc, 'part.fuse', { Shapes: [bore, branchBore] }, w(doc, '안쪽', 'Inside'));
      const tee = add(doc, 'part.cut', { Base: outer, Tool: inner, Refine: true }, w(doc, 'T 이음', 'Tee'));
      hide(doc, main, branch, ...flanges, outer, bore, branchBore, inner);
      color(doc, tee, '#8fb3d9');
    },
  },
];

// ───────────────────────── Part Design
const PD = [
  {
    id: 'pd-bearing-housing', group: 'partdesign', icon: 'pdHole', workbench: 'partdesign',
    ko: ['베어링 하우징', '둥근 받침판·축받이·축 구멍과 카운터보어 볼트 구멍'], en: ['Bearing housing', 'A rounded base, a bearing boss, a bore and counterbored bolt holes'],
    build(doc) {
      createBody(doc, { label: w(doc, '하우징', 'Housing') });
      const base = sketch(doc, (g) => addRectangle(g, -55, -20, 55, 20));
      const pad = addFeature(doc, 'pd.pad', { Profile: base, Length: 12 }).name;
      addFeature(doc, 'pd.fillet', { Base: { obj: pad, subs: [] }, Radius: 2, UseAllEdges: true });
      const web = sketch(doc, (g) => addRectangle(g, -22, 12, 22, 40), { MapMode: 'XZ' });
      addFeature(doc, 'pd.pad', { Profile: web, Length: 30, Midplane: true });
      const boss = sketch(doc, (g) => addCircle(g, 0, 40, 25), { MapMode: 'XZ' });
      addFeature(doc, 'pd.pad', { Profile: boss, Length: 30, Midplane: true });
      const bore = sketch(doc, (g) => addCircle(g, 0, 40, 15), { MapMode: 'XZ' });
      addFeature(doc, 'pd.pocket', { Profile: bore, Type: 'ThroughAll', Midplane: true });
      const holes = sketch(doc, (g) => { addCircle(g, -43, 0, 3.3); addCircle(g, 43, 0, 3.3); }, offsetZ(12));
      addFeature(doc, 'pd.hole', { Profile: holes, Diameter: 6.6, DepthType: 'ThroughAll', HoleCutType: 'Counterbore', HoleCutDiameter: 11, HoleCutDepth: 4 });
    },
  },
  {
    id: 'pd-threaded-bolt', group: 'partdesign', icon: 'pdSubtractiveHelix', workbench: 'partdesign',
    ko: ['나사 볼트', '육각 머리와 축에 나선 홈으로 깎은 나사산'], en: ['Threaded bolt', 'A hexagon head and a shank with a thread cut by a helical groove'],
    build(doc) {
      createBody(doc, { label: w(doc, '볼트', 'Bolt') });
      const head = sketch(doc, (g) => addPolygon(g, 0, 0, 9.2, 6, 0));
      addFeature(doc, 'pd.pad', { Profile: head, Length: 6.4 });
      const shank = sketch(doc, (g) => addCircle(g, 0, 0, 5), offsetZ(6.4));
      addFeature(doc, 'pd.pad', { Profile: shank, Length: 40 });
      // A 60° thread groove (pitch 2.5) on the last 25 mm of the shank.
      const groove = sketch(doc, (g) => polyline(g, [[5.4, 21], [4.1, 22.05], [5.4, 23.1]]), { MapMode: 'XZ' });
      addFeature(doc, 'pd.subtractiveHelix', { Profile: groove, ReferenceAxis: 'V_Axis', Pitch: 2.5, Height: 25 });
    },
  },
  {
    id: 'pd-v-pulley', group: 'partdesign', icon: 'pdGroove', workbench: 'partdesign',
    ko: ['V벨트 풀리', '회전한 바퀴에 V 홈·허브·키 홈·살 빼기 구멍 배열'], en: ['V-belt pulley', 'A revolved wheel with a V groove, a hub, a keyway and a ring of lightening holes'],
    build(doc) {
      createBody(doc, { label: w(doc, '풀리', 'Pulley') });
      const wheel = sketch(doc, (g) => polyline(g, [[6, -6], [15, -6], [15, 0], [40, 0], [40, 18], [15, 18], [15, 24], [6, 24]]), { MapMode: 'XZ' });
      addFeature(doc, 'pd.revolution', { Profile: wheel, ReferenceAxis: 'V_Axis', Angle: 360 });
      const v = sketch(doc, (g) => polyline(g, [[41, 2.5], [31, 7], [31, 11], [41, 15.5]]), { MapMode: 'XZ' });
      addFeature(doc, 'pd.groove', { Profile: v, ReferenceAxis: 'V_Axis', Angle: 360 });
      const key = sketch(doc, (g) => addRectangle(g, 4, -2, 8.5, 2), offsetZ(24));
      addFeature(doc, 'pd.pocket', { Profile: key, Type: 'ThroughAll' });
      const hole = sketch(doc, (g) => addCircle(g, 23, 0, 4.5), offsetZ(18));
      const cut = addFeature(doc, 'pd.pocket', { Profile: hole, Type: 'ThroughAll' }).name;
      addFeature(doc, 'pd.polarPattern', { Originals: [cut], Axis: 'Z', Angle: 360, Occurrences: 6 });
    },
  },
  {
    id: 'pd-bottle', group: 'partdesign', icon: 'pdRevolution', workbench: 'partdesign',
    ko: ['병', '둥근 어깨 윤곽을 회전하고 입구를 열어 속을 비운 뒤 목에 나사산'], en: ['Bottle', 'A profile with a curved shoulder revolved, hollowed through the mouth, a thread on the neck'],
    async build(doc, { R }) {
      createBody(doc, { label: w(doc, '병', 'Bottle') });
      const s = sketch(doc, (g) => {
        polyline(g, [[11, 90], [0, 90], [0, 0], [25, 0], [25, 55]], false);
        arcThrough(g, [25, 55], [20.5, 69], [11, 75]);
        addLine(g, 11, 75, 11, 90);
      }, { MapMode: 'XZ' });
      const rev = addFeature(doc, 'pd.revolution', { Profile: s, ReferenceAxis: 'V_Axis', Angle: 360 }).name;
      await build(doc, R);
      const mouth = faceWhere(doc, rev, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 90) < 1e-6);
      addFeature(doc, 'pd.thickness', { Base: { obj: rev, subs: [mouth] }, Value: 1.6, Join: 'Intersection' });
      const thread = sketch(doc, (g) => polyline(g, [[10.3, 78], [12.2, 78.8], [12.2, 79.6], [10.3, 80.4]]), { MapMode: 'XZ' });
      addFeature(doc, 'pd.additiveHelix', { Profile: thread, ReferenceAxis: 'V_Axis', Pitch: 3.5, Height: 7 });
    },
  },
  {
    id: 'pd-gear-pair', group: 'partdesign', icon: 'pdInvoluteGear', workbench: 'partdesign',
    ko: ['기어 한 쌍', '잇수 18·30 인벌류트 기어를 맞물린 거리에 두고 축 구멍과 허브'], en: ['Gear pair', 'Involute gears of 18 and 30 teeth at their meshing distance, with bores and a hub'],
    build(doc) {
      const m = 2; const z1 = 18; const z2 = 30; const d = (m * (z1 + z2)) / 2;
      createBody(doc, { label: w(doc, '작은 기어', 'Pinion') });
      const g1 = addFeature(doc, 'pd.involuteGear', { NumberOfTeeth: z1, Modules: m, HighPrecision: false }).name;
      addFeature(doc, 'pd.pad', { Profile: g1, Length: 10 });
      const b1 = sketch(doc, (g) => addCircle(g, 0, 0, 4), offsetZ(10));
      addFeature(doc, 'pd.pocket', { Profile: b1, Type: 'ThroughAll' });
      const big = createBody(doc, { label: w(doc, '큰 기어', 'Gear') }).name;
      // Turned half a tooth so a tooth of one sits in a space of the other.
      const g2 = addFeature(doc, 'pd.involuteGear', { NumberOfTeeth: z2, Modules: m, HighPrecision: false, Placement: at(d, 0, 0, [0, 0, 1], 180 / z2) }, { body: big }).name;
      addFeature(doc, 'pd.pad', { Profile: g2, Length: 10 }, { body: big });
      const hub = sketch(doc, (g) => addCircle(g, d, 0, 12), offsetZ(10));
      addFeature(doc, 'pd.pad', { Profile: hub, Length: 8 }, { body: big });
      const b2 = sketch(doc, (g) => addCircle(g, d, 0, 6), offsetZ(18));
      addFeature(doc, 'pd.pocket', { Profile: b2, Type: 'ThroughAll' }, { body: big });
      color(doc, big, '#e0a96d');
    },
  },
];

// ───────────────────────── CSG scripts
const SCAD = [
  ['scad-gear', 'scadCustomizer', ['매개변수 기어', '잇수·모듈·두께를 바꾸면 다시 만들어지는 평기어'], ['Parametric gear', 'A spur gear rebuilt from its number of teeth, module and thickness'], `// Parameters
teeth = 24;       // [8:60]
gear_module = 2;  // [1:0.5:5]
thickness = 8;    // [2:30]
bore = 8;         // [2:20]

pitch_r = gear_module * teeth / 2;
tip_r = pitch_r + gear_module;
root_r = pitch_r - 1.25 * gear_module;
step = 360 / teeth;

// Each tooth: root, flank up to the tip, the tip, flank down to the root.
function tooth(i) = let (a = i * step) [
  [root_r * cos(a - step * 0.28), root_r * sin(a - step * 0.28)],
  [pitch_r * cos(a - step * 0.2), pitch_r * sin(a - step * 0.2)],
  [tip_r * cos(a - step * 0.1), tip_r * sin(a - step * 0.1)],
  [tip_r * cos(a + step * 0.1), tip_r * sin(a + step * 0.1)],
  [pitch_r * cos(a + step * 0.2), pitch_r * sin(a + step * 0.2)],
  [root_r * cos(a + step * 0.28), root_r * sin(a + step * 0.28)]
];
outline = [for (i = [0 : teeth - 1]) each tooth(i)];

difference() {
  linear_extrude(height = thickness) polygon(outline);
  translate([0, 0, -1]) cylinder(h = thickness + 2, d = bore, $fn = 48);
  // Six lightening holes
  for (k = [0 : 5]) rotate([0, 0, k * 60])
    translate([(root_r + bore / 2) / 2 + 1, 0, -1]) cylinder(h = thickness + 2, r = (root_r - bore / 2) / 4, $fn = 32);
}
`],
  ['scad-honeycomb', 'scadTransforms', ['벌집 패널', '육각 구멍을 엇갈린 격자로 뚫고 테두리를 남긴 판'], ['Honeycomb panel', 'A plate with hexagonal holes in a staggered grid and a solid border'], `// Parameters
cols = 10;      // [3:16]
rows = 7;       // [2:12]
cell = 10;      // [6:20]  hexagon size across the corners
web = 1.6;      // [0.8:0.2:4]
thick = 5;      // [2:12]
border = 5;     // [2:10]

R = cell / 2;
dx = 1.5 * R;
dy = sqrt(3) * R;
L = (cols - 1) * dx + 2 * R + 2 * border;
W = rows * dy + dy / 2 + 2 * border;

difference() {
  cube([L, W, thick]);
  // Holes only inside the border
  intersection() {
    translate([border, border, -1]) cube([L - 2 * border, W - 2 * border, thick + 2]);
    for (i = [0 : cols - 1], j = [0 : rows])
      translate([border + R + i * dx, border + dy / 2 + j * dy - (i % 2) * dy / 2, -2])
        cylinder(h = thick + 4, r = R - web / sqrt(3), $fn = 6);
  }
}
`],
  ['scad-vase', 'scadPrimitive', ['물결 꽃병', '함수로 만든 물결 윤곽을 rotate_extrude 로 돌린 얇은 꽃병'], ['Wavy vase', 'A wavy profile from a function, turned by rotate_extrude into a thin-walled vase'], `// Parameters
height = 120;   // [60:200]
radius = 30;    // [15:50]
wall = 2;       // [1:0.5:5]
waves = 2.2;    // [0:0.2:5]

function r(z) = radius + 7 * sin(z * waves) - z * 0.06;
outer = [for (z = [0 : 5 : height]) [r(z), z]];
inner = [for (z = [height : -5 : wall + 1]) [r(z) - wall, z]];

rotate_extrude($fn = 48)
  polygon(concat([[0, 0]], outer, inner, [[0, wall]]));
`],
  ['scad-case', 'scadMinkowski', ['둥근 함체와 뚜껑', 'minkowski 로 둥글린 빈 상자, 나사 기둥, 옆에 놓은 뚜껑'], ['Rounded case and lid', 'A hollow box rounded by minkowski, screw posts and the lid set beside it'], `// Parameters
L = 80;       // [40:150]
W = 50;       // [30:100]
H = 30;       // [15:60]
wall = 2;     // [1:0.5:4]
r = 5;        // [3:10]
split = 22;   // [5:50] height of the base part

$fn = 32;
module rounded(l, w, h, rr) {
  translate([0, 0, h / 2]) minkowski() {
    cube([l - 2 * rr, w - 2 * rr, h - 2 * rr], center = true);
    sphere(rr, $fn = 20);
  }
}
module shell() {
  difference() {
    rounded(L, W, H, r);
    translate([0, 0, wall]) rounded(L - 2 * wall, W - 2 * wall, H - 2 * wall, r - wall);
  }
}
posts = [for (x = [-1, 1], y = [-1, 1]) [x * (L / 2 - 7), y * (W / 2 - 7)]];

// The base: the shell below the split with four screw posts
intersection() {
  shell();
  translate([-L, -W, 0]) cube([2 * L, 2 * W, split]);
}
for (p = posts) translate([p[0], p[1], wall - 0.01]) difference() {
  cylinder(h = split - wall - 1, r = 3.5);
  cylinder(h = split, r = 1.3);
}
// The lid: the shell above the split, turned over beside the base
translate([0, W + 15, H]) rotate([180, 0, 0]) difference() {
  intersection() {
    shell();
    translate([-L, -W, split]) cube([2 * L, 2 * W, H]);
  }
  for (p = posts) translate([p[0], p[1], H - wall - 1]) cylinder(h = wall + 2, r = 1.7);
}
`],
  ['scad-pipe-clamp', 'scadMirror', ['관 고정 클램프', '반쪽 고리와 귀를 만들고 mirror 로 맞은편을 만든 클램프'], ['Pipe clamp', 'One half ring with its ears, mirrored to make the other half'], `// Parameters
pipe = 30;      // [10:80] pipe diameter
band = 4;       // [2:8]
width = 16;     // [8:40]
gap = 3;        // [1:8]
screw = 3.4;    // [2:8] screw hole diameter

$fn = 72;
R = pipe / 2;
ear = R + band + 9;

module half() {
  difference() {
    union() {
      intersection() {
        cylinder(h = width, r = R + band);
        translate([-R - band - 1, gap / 2, -1]) cube([2 * (R + band) + 2, R + band + 2, width + 2]);
      }
      translate([-ear, gap / 2, 0]) cube([2 * ear, band, width]);
    }
    translate([0, 0, -1]) cylinder(h = width + 2, r = R);
    for (x = [-1, 1]) translate([x * (ear - 4.5), 0, width / 2]) rotate([-90, 0, 0])
      cylinder(h = 3 * band, d = screw, $fn = 32);
  }
}

half();
color("SteelBlue") mirror([0, 1, 0]) half();
`],
];

// ───────────────────────── meshes, points, spreadsheets, plots
const OTHER = [
  {
    id: 'mesh-terrain', group: 'other', icon: 'meshCrossSections', workbench: 'mesh',
    ko: ['지형 메시와 등고선', '높이 격자로 만든 색 지형 메시와 높이마다 자른 등고선'], en: ['Terrain mesh and contours', 'A coloured terrain mesh from a height grid, cut into contour lines'],
    build(doc) {
      const n = 60; const size = 120;
      const verts = []; const cols = []; const tris = [];
      const hs = [];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) hs.push(terrainHeight((i * size) / n, (j * size) / n));
      const lo = Math.min(...hs); const hi = Math.max(...hs);
      for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
          const h = hs[j * (n + 1) + i];
          verts.push((i * size) / n, (j * size) / n, h);
          cols.push(...heightColor((h - lo) / (hi - lo)));
        }
      }
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const a = j * (n + 1) + i; const b = a + 1; const c = a + n + 1; const d = c + 1;
          tris.push(a, b, d, a, d, c);
        }
      }
      const terrain = add(doc, 'mesh.feature', { Mesh: packMesh(makeMesh(verts, tris, cols)) }, w(doc, '지형', 'Terrain'));
      const lines = add(doc, 'mesh.crossSections', { Source: terrain, Axis: 'Z', Count: 8, Start: lo + 1, End: hi - 1 }, w(doc, '등고선', 'Contours'));
      doc.setView(lines, 'LineColor', '#3a2a1a');
      doc.setView(lines, 'LineWidth', 2);
    },
    view: 'iso',
  },
  {
    id: 'points-survey', group: 'other', icon: 'ptsPolygonCut', workbench: 'points',
    ko: ['측량 점 구름', '두 번 스캔한 지형 점을 합치고 건물 자리 다각형 안쪽 점을 지움'], en: ['Survey point cloud', 'Two terrain scans merged, with the points inside a building outline cut away'],
    build(doc) {
      const { rnd, gauss } = noise(3);
      const scan = (x0, x1, count) => {
        const pts = []; const cs = [];
        for (let i = 0; i < count; i++) {
          const x = x0 + rnd() * (x1 - x0); const y = rnd() * 120;
          const h = terrainHeight(x, y);
          pts.push(x, y, h + 0.15 * gauss());
          cs.push(...heightColor(Math.max(0, Math.min(1, (h - 2) / 18))));
        }
        return packPoints(Float32Array.from(pts), cs);
      };
      const a = add(doc, 'points.feature', scan(0, 70, 6000), w(doc, '스캔 1', 'Scan 1'));
      const b = add(doc, 'points.feature', scan(50, 120, 6000), w(doc, '스캔 2', 'Scan 2'));
      const merged = add(doc, 'points.merge', { Sources: [a, b] }, w(doc, '합친 점', 'Merged points'));
      const outline = add(doc, 'draft.wire', { Points: [[60, 20, 25], [95, 20, 25], [95, 45, 25], [80, 45, 25], [80, 60, 25], [60, 60, 25]], Closed: true, MakeFace: false }, w(doc, '건물 자리', 'Building outline'));
      add(doc, 'points.polygonCut', { Source: merged, Polygon: outline, Keep: 'Outside' }, w(doc, '정리한 지형', 'Cleaned terrain'));
      doc.setView(outline, 'Visibility', true);
      doc.setView(outline, 'LineColor', '#e06d6d');
    },
    view: 'iso',
  },
  {
    id: 'sheet-gear-calc', group: 'other', icon: 'sheetAlias', workbench: 'spreadsheet', openSheet: true,
    ko: ['기어 계산표', '모듈·잇수를 표에 쓰면 지름·중심 거리를 계산하고 기어 모양도 바뀜'], en: ['Gear calculator', 'Module and teeth typed in a sheet give the diameters and centre distance, and drive the gear'],
    build(doc) {
      const k = ko(doc);
      const sheet = doc.addObject('spreadsheet.sheet', { label: k ? '기어 계산' : 'Gear calculation' }).name;
      setCells(doc, sheet, {
        A1: k ? '항목' : 'Item', B1: k ? '값' : 'Value', C1: k ? '설명' : 'Note',
        A2: k ? '모듈' : 'Module', B2: '2.5 mm', C2: k ? '이의 크기' : 'Tooth size',
        A3: k ? '잇수' : 'Teeth', B3: '22', C3: k ? '이 개수' : 'Number of teeth',
        A4: k ? '짝 기어 잇수' : 'Mating teeth', B4: '40',
        A5: k ? '두께' : 'Face width', B5: '12 mm',
        A7: k ? '피치원 지름' : 'Pitch diameter', B7: '=B2 * B3',
        A8: k ? '이끝원 지름' : 'Tip diameter', B8: '=B2 * (B3 + 2)',
        A9: k ? '이뿌리원 지름' : 'Root diameter', B9: '=B2 * (B3 - 2.5)',
        A10: k ? '중심 거리' : 'Centre distance', B10: '=B2 * (B3 + B4) / 2',
        A11: k ? '기어비' : 'Gear ratio', B11: '=B4 / B3',
      });
      for (const [cell, alias] of [['B2', 'module'], ['B3', 'teeth'], ['B5', 'width'], ['B10', 'centre']]) setAlias(doc, sheet, cell, alias);
      const gear = doc.addObject('pd.involuteGear', { label: k ? '기어 윤곽' : 'Gear outline', expr: { NumberOfTeeth: `${sheet}.teeth`, Modules: `${sheet}.module` } }).name;
      const solid = add(doc, 'part.extrude', { Base: gear, Solid: true }, k ? '기어' : 'Gear');
      doc.setExpression(solid, 'LengthFwd', `${sheet}.width`);
      hide(doc, gear);
      color(doc, solid, '#7bc47f');
    },
  },
  {
    id: 'plot-vibration', group: 'other', icon: 'plotSeries', workbench: 'plot', openChart: true,
    ko: ['감쇠 진동 그래프', '스프링에 달린 추의 감쇠 진동과 줄어드는 진폭 곡선 (수식 계열)'], en: ['Damped vibration chart', 'A mass on a spring dying away, with its shrinking amplitude (formula series)'],
    build(doc) {
      const k = ko(doc);
      const chart = add(doc, 'plot.chart', { Title: k ? '감쇠 진동' : 'Damped vibration', XLabel: k ? '시간 (s)' : 'Time (s)', YLabel: k ? '변위 (mm)' : 'Displacement (mm)', Grid: true, Legend: true }, k ? '감쇠 진동' : 'Damped vibration');
      addSeries(doc, chart, { name: k ? '변위' : 'Displacement', formula: '10 * exp(-0.35 * x) * cos(2 * pi * 1.2 * x)', from: 0, to: 10, points: 400, width: 2 });
      addSeries(doc, chart, { name: k ? '진폭 (위)' : 'Amplitude (upper)', formula: '10 * exp(-0.35 * x)', from: 0, to: 10, points: 60, style: 'dashed', color: '#e06d6d' });
      addSeries(doc, chart, { name: k ? '진폭 (아래)' : 'Amplitude (lower)', formula: '-10 * exp(-0.35 * x)', from: 0, to: 10, points: 60, style: 'dashed', color: '#e06d6d' });
      addSeries(doc, chart, { name: k ? '감쇠 없을 때' : 'Undamped', formula: '10 * cos(2 * pi * 1.2 * x)', from: 0, to: 3, points: 150, style: 'dotted', color: '#9aa3ad', width: 1 });
    },
  },
];

// ───────────────────────── assembly, analysis, machining, robots
const ENGINEERING = [
  {
    id: 'asm-gear-train', group: 'engineering', icon: 'asmGears', workbench: 'assembly',
    ko: ['기어 열 (기어 조인트)', '받침판의 두 핀에 기어를 회전 조인트로 끼우고 기어 조인트로 묶은 조립품 (시뮬레이션으로 돌려 보세요)'],
    en: ['Gear train (gears joint)', 'Two gears on revolute joints in a plate, tied by a gears joint (run the simulation to turn them)'],
    async build(doc, { R }) {
      const k = ko(doc);
      const m = 2; const z1 = 18; const z2 = 36; const d = (m * (z1 + z2)) / 2;
      const block = add(doc, 'part.box', { Length: d + 70, Width: 76, Height: 6, Placement: at(-35, -38, 0) });
      const h1 = add(doc, 'part.cylinder', { Radius: 4, Height: 20, Placement: at(0, 0, -5) });
      const h2 = add(doc, 'part.cylinder', { Radius: 4, Height: 20, Placement: at(d, 0, -5) });
      const holes = add(doc, 'part.fuse', { Shapes: [h1, h2] });
      const plate = add(doc, 'part.cut', { Base: block, Tool: holes }, k ? '받침판' : 'Plate');
      /** A gear: its outline extruded 8 mm with a pin under it that goes into the plate. */
      const gear = (z, label, turn = 0) => {
        const outline = add(doc, 'pd.involuteGear', { NumberOfTeeth: z, Modules: m, HighPrecision: false, Placement: at(0, 0, 0, [0, 0, 1], turn) });
        const wheel = add(doc, 'part.extrude', { Base: outline, LengthFwd: 8, Solid: true });
        const pin = add(doc, 'part.cylinder', { Radius: 4, Height: 6, Placement: at(0, 0, -6) });
        hide(doc, outline, wheel, pin);
        return add(doc, 'part.fuse', { Shapes: [wheel, pin] }, label);
      };
      const small = gear(z1, k ? '작은 기어' : 'Pinion');
      const large = gear(z2, k ? '큰 기어' : 'Gear', 180 / z2);
      hide(doc, block, h1, h2, holes);
      await build(doc, R);
      const { assembly, parts: [p0, p1, p2] } = insertParts(doc, [plate, small, large]);
      doc.setProp(p1, 'Placement', at(0, 0, 20));
      doc.setProp(p2, 'Placement', at(d, 0, 20));
      await build(doc, R);
      const hole = (x) => faceWhere(doc, p0, (f) => isCylinder(f) && Math.abs(f.center.x - x) < 1);
      const pin = (n) => faceWhere(doc, n, isCylinder);
      const j1 = addJoint(doc, 'revolute', { obj: p0, sub: hole(0) }, { obj: p1, sub: pin(p1) }, { drive: true, angle: 0 });
      const j2 = addJoint(doc, 'revolute', { obj: p0, sub: hole(d) }, { obj: p2, sub: pin(p2) }, { drive: true, angle: 0 });
      const c = add(doc, 'asm.coupling', { Kind: 'Gears', Joint1: j1, Joint2: j2, Ratio: z1 / z2 }, k ? '기어 조인트' : 'Gears joint');
      const sim = add(doc, 'asm.simulation', { Driver: j1, From: 0, To: 360, Steps: 48 }, k ? '돌리기' : 'Turn');
      doc.setProp(assembly, 'Group', [...doc.get(assembly).props.Group, c, sim]);
      applyCouplings(doc, assembly);
      await build(doc, R);
      solveDocument(doc, R, assembly);
      color(doc, p0, '#8a94a6'); color(doc, p1, '#e0a96d'); color(doc, p2, '#6d9ee0');
    },
  },
  {
    id: 'fem-bracket-modes', group: 'engineering', icon: 'femSolverFrequency', workbench: 'fem',
    ko: ['브래킷 고유 진동수', '바닥을 고정한 알루미늄 L 브래킷의 진동 모드 해석 준비 (풀기를 누르세요)'],
    en: ['Bracket natural frequencies', 'An aluminium L bracket fixed at its foot, set up for a modal analysis (press Solve)'],
    async build(doc, { R }) {
      const k = ko(doc);
      const foot = add(doc, 'part.box', { Length: 60, Width: 40, Height: 5 });
      const upright = add(doc, 'part.box', { Length: 5, Width: 40, Height: 70, Placement: at(55, 0, 5) });
      // A triangular gusset (a wedge whose top edge is a line), stood up between the foot and the upright.
      const rib = add(doc, 'part.wedge', { Xmin: 0, Xmax: 20, Ymin: 0, Ymax: 20, Zmin: 0, Zmax: 4, X2min: 20, X2max: 20, Z2min: 0, Z2max: 4, Placement: at(35, 22, 5, [1, 0, 0], 90) });
      const bracket = add(doc, 'part.fuse', { Shapes: [foot, upright, rib], Refine: true }, k ? '브래킷' : 'Bracket');
      hide(doc, foot, upright, rib);
      await build(doc, R);
      addMaterial(doc, { libraryId: 'al-6061', objects: [bracket] });
      const a = makeAnalysis(doc, { shapes: [bracket], solver: 'Frequency' });
      const members = doc.get(a).props.Group.map((n) => doc.get(n));
      const mesh = members.find((o) => o.type === 'fem.mesh').name;
      doc.setProp(mesh, 'ElementSize', 5);
      doc.setProp(members.find((o) => o.type === 'fem.solver').name, 'Modes', 6);
      addMember(doc, a, 'fem.fixed', { References: [{ obj: bracket, subs: [faceWhere(doc, bracket, (f) => f.geomType === 'PLANE' && normal(f)[2] < -0.9)] }] });
      // The mesh is made (its element lines show); the modes are left for Solve.
      const { preview, info } = meshPreview(doc, mesh, R);
      doc.setProp(mesh, 'Preview', preview);
      doc.setProp(mesh, 'Info', k ? `절점 ${info.nodes}개 · 사면체 ${info.elements}개` : `${info.nodes} nodes · ${info.elements} tetrahedra`);
      color(doc, bracket, '#b8c4d0');
    },
  },
  {
    id: 'cam-profile-job', group: 'engineering', icon: 'camProfile', workbench: 'cam',
    ko: ['윤곽·포켓·나선 가공', '둥근 판을 탭을 남기고 윤곽 절단, 포켓은 지그재그로 파고, 큰 구멍은 나선으로 깎는 작업'],
    en: ['Profile, pocket and helix job', 'A rounded plate cut out with holding tabs, its pocket cleared in a zigzag and its bore milled by a helix'],
    async build(doc, { R }) {
      const k = ko(doc);
      const outline = add(doc, 'draft.rectangle', { Length: 100, Height: 60, FilletRadius: 10, MakeFace: true });
      const plate = add(doc, 'part.extrude', { Base: outline, LengthFwd: 10, Solid: true });
      const pocketOutline = add(doc, 'draft.rectangle', { Length: 40, Height: 30, FilletRadius: 5, MakeFace: true, Placement: at(10, 15, 6) });
      const pocket = add(doc, 'part.extrude', { Base: pocketOutline, LengthFwd: 10, Solid: true });
      const bore = add(doc, 'part.cylinder', { Radius: 9, Height: 20, Placement: at(75, 30, -5) });
      const tools = add(doc, 'part.fuse', { Shapes: [pocket, bore] });
      const part = add(doc, 'part.cut', { Base: plate, Tool: tools, Refine: true }, k ? '부품' : 'Part');
      hide(doc, outline, plate, pocketOutline, pocket, bore, tools);
      color(doc, part, '#c9ccd1');
      await build(doc, R);
      const job = add(doc, 'cam.job', { Model: part, StockMargin: 5, StockTop: 1 }, k ? '가공 작업' : 'Job');
      const t1 = add(doc, 'cam.tool', { Job: job, ToolNumber: 1, ToolType: 'endmill', Diameter: 6, FeedRate: 900, PlungeRate: 250, SpindleSpeed: 12000 });
      const t2 = add(doc, 'cam.tool', { Job: job, ToolNumber: 2, ToolType: 'endmill', Diameter: 4, FeedRate: 600, PlungeRate: 150, SpindleSpeed: 16000 });
      const floor = faceWhere(doc, part, (f) => f.geomType === 'PLANE' && Math.abs(f.center.z - 6) < 1e-6 && normal(f)[2] > 0.9);
      const wall = faceWhere(doc, part, (f) => isCylinder(f) && Math.abs(f.center.x - 75) < 10 && Math.abs(f.center.y - 30) < 10);
      add(doc, 'cam.pocket', { Job: job, Tool: t2, Base: [{ obj: part, subs: [floor] }], Pattern: 'zigzag', StepOver: 45, StepDown: 2 }, k ? '포켓 지그재그' : 'Pocket zigzag');
      add(doc, 'cam.helix', { Job: job, Tool: t1, Base: [{ obj: part, subs: [wall] }], StepDown: 1 }, k ? '구멍 나선 가공' : 'Bore helix');
      add(doc, 'cam.profile', { Job: job, Tool: t1, Side: 'outside', StepDown: 3.5, Tabs: 4, TabWidth: 6, TabHeight: 2 }, k ? '윤곽 절단 (탭)' : 'Cut out (tabs)');
    },
  },
  {
    id: 'rob-weld-seam', group: 'engineering', icon: 'robEdgeTrajectory', workbench: 'robot',
    ko: ['로봇 용접 경로', 'T자로 맞댄 두 판의 이음선을 따라 로봇 토치가 움직이는 경로'],
    en: ['Robot welding path', 'A robot torch path following the seam where two plates meet in a T'],
    build(doc) {
      const k = ko(doc);
      const robot = add(doc, 'rob.robot', { ToolLength: 120, J2: 10, J3: -20, J5: 60 }, k ? '용접 로봇' : 'Welding robot');
      const table = add(doc, 'part.box', { Length: 400, Width: 600, Height: 380, Placement: at(650, -300, 0) }, k ? '작업대' : 'Table');
      const base = add(doc, 'part.box', { Length: 300, Width: 440, Height: 12, Placement: at(700, -220, 380) }, k ? '바닥판' : 'Base plate');
      const web = add(doc, 'part.box', { Length: 12, Width: 440, Height: 160, Placement: at(844, -220, 392) }, k ? '세움판' : 'Web plate');
      const seam = add(doc, 'part.line', { Start: [838, -200, 398], End: [838, 200, 398] }, k ? '용접선' : 'Seam');
      add(doc, 'rob.edgeTrajectory', { Robot: robot, Source: seam, Step: 40, Speed: 15, Orientation: [180, -45, 0] }, k ? '용접 경로' : 'Weld path');
      color(doc, table, '#b8956a'); color(doc, base, '#9fb4c8'); color(doc, web, '#9fb4c8');
      doc.setView(seam, 'LineColor', '#e06d6d');
    },
  },
];

// ───────────────────────── drawings, buildings
const DRAWING = [
  {
    id: 'td-assembly-bom', group: 'drawing', openPage: true, icon: 'tdBom', workbench: 'techdraw',
    ko: ['조립도와 부품표', '받침·축·풀리·덮개를 등각도와 정면도로 그리고 풍선 번호와 부품표를 단 A3 도면'],
    en: ['Assembly drawing and parts list', 'A base, shaft, pulley and cap in isometric and front views, with balloons and a parts list on an A3 page'],
    async build(doc, { R }) {
      const k = ko(doc);
      const base = add(doc, 'part.box', { Length: 80, Width: 40, Height: 10, Placement: at(-40, -20, 0) }, k ? '받침' : 'Base');
      const shaft = add(doc, 'part.cylinder', { Radius: 6, Height: 70, Placement: at(0, 0, 10) }, k ? '축' : 'Shaft');
      const pulley = add(doc, 'part.tube', { OuterRadius: 25, InnerRadius: 6, Height: 14, Placement: at(0, 0, 40) }, k ? '풀리' : 'Pulley');
      const cap = add(doc, 'part.cylinder', { Radius: 9, Height: 6, Placement: at(0, 0, 80) }, k ? '덮개' : 'Cap');
      for (const [n, c] of [[base, '#8a94a6'], [shaft, '#c9ccd1'], [pulley, '#e0a96d'], [cap, '#6d9ee0']]) color(doc, n, c);
      const page = newPage(doc, { paper: 'A3', title: k ? '풀리 조립품' : 'Pulley assembly' });
      const sources = [base, shaft, pulley, cap];
      addToPage(doc, page, 'td.view', { Source: sources, Orientation: 'Isometric', X: 320, Y: 200, ScaleType: 'Custom', Scale: 1.4 });
      const front = addToPage(doc, page, 'td.view', { Source: sources, Orientation: 'Front', X: 110, Y: 165, ScaleType: 'Custom', Scale: 1.4 }).name;
      // Balloon targets and the centre line are points of the front view (across, up).
      const targets = [[30, 5], [3, 25], [22, 47], [6, 83]];
      targets.forEach(([u, v], i) => addToPage(doc, page, 'td.balloon', { Text: String(i + 1), View: front, Target: [u, v, 0], X: 180, Y: [110, 140, 170, 210][i] }));
      addToPage(doc, page, 'td.centerLine', { Mode: 'Points', View: front, Points: [[0, -4, 0], [0, 90, 0]] });
      addToPage(doc, page, 'td.bom', { X: 240, Y: 100 });
      addToPage(doc, page, 'td.text', { Text: k ? '모든 부품: 날카로운 모서리 없앨 것' : 'All parts: break sharp edges', X: 30, Y: 40 });
      await build(doc, R);
    },
  },
  {
    id: 'arch-steel-frame', group: 'drawing', icon: 'archStructure', workbench: 'arch',
    ko: ['철골 구조', '축 격자 위의 H형강 기둥 여섯·보와 지붕 트러스 셋'], en: ['Steel frame', 'Six H-section columns on a grid of axes, beams and three roof trusses'],
    build(doc) {
      const k = ko(doc);
      const bay = 6000; const span = 9000; const H = 4500;
      add(doc, 'arch.grid', { XSpacings: [bay, bay], YSpacings: [span], BubbleSize: 700, Placement: at(0, 0, 0) }, k ? '축 격자' : 'Grid');
      const steel = '#6d7a8a';
      const columns = []; const beams = []; const trusses = [];
      for (let i = 0; i < 3; i++) {
        for (const y of [0, span]) {
          columns.push(add(doc, 'arch.structure', { Role: 'Column', Profile: 'H', Width: 300, Depth: 300, WebThickness: 10, FlangeThickness: 15, Length: H, Placement: at(i * bay, y, 0) }, `${k ? '기둥' : 'Column'} ${columns.length + 1}`));
        }
        // A roof truss across the span on each line of columns.
        trusses.push(add(doc, 'arch.truss', { Kind: 'Pratt', Length: span, Height: 1500, Panels: 8, RodSize: 120, Placement: at(i * bay, 0, H, [0, 0, 1], 90) }, `${k ? '트러스' : 'Truss'} ${i + 1}`));
      }
      for (const y of [0, span]) {
        for (let i = 0; i < 2; i++) beams.push(add(doc, 'arch.structure', { Role: 'Beam', Profile: 'I', Width: 150, Depth: 300, WebThickness: 7, FlangeThickness: 11, Length: bay, Placement: at(i * bay, y, H - 300) }, `${k ? '보' : 'Beam'} ${beams.length + 1}`));
      }
      const slab = add(doc, 'arch.floor', { Points: [[-500, -500, 0], [2 * bay + 500, -500, 0], [2 * bay + 500, span + 500, 0], [-500, span + 500, 0]], Thickness: 200 }, k ? '바닥 슬래브' : 'Floor slab');
      for (const n of [...columns, ...beams]) color(doc, n, steel);
      for (const n of trusses) color(doc, n, '#c98a3a');
      color(doc, slab, '#9a9a9a');
    },
  },
];

const scadSamples = SCAD.map(([id, icon, k, e, code]) => ({
  id, group: 'scad', icon, workbench: 'scad', ko: k, en: e,
  build(doc) {
    const o = doc.addObject('scad.code', { label: ko(doc) ? k[0] : e[0], props: { Code: code } });
    color(doc, o.name, '#f2d16b');
  },
}));

export const SHOWCASE_SAMPLES = [...PART, ...PD, ...scadSamples, ...OTHER, ...ENGINEERING, ...DRAWING];
