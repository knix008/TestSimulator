// More samples: each workbench gets its share (Part, Part Design, CSG scripts, 2D drafting, meshes, points,
// spreadsheets). Built by code like the others, so they always match the object types.
import { createSketchGeometry, addRectangle, addCircle, addPolygon, addSlot, addLine } from '../cad/sketch.js';
import { addFeature, addToBody, createBody } from '../wb/partdesign.js';
import { setCells, setAlias } from '../wb/spreadsheet.js';

const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });
const hide = (doc, ...names) => { for (const n of names) doc.setView(n, 'Visibility', false); };
const color = (doc, name, c) => doc.setView(name, 'ShapeColor', c);

function sketch(doc, draw, props = {}, { body = true } = {}) {
  const g = createSketchGeometry();
  draw(g);
  const s = doc.addObject('sketch', { props: { MapMode: 'XY', ...props, Geometry: g } });
  if (body) addToBody(doc, s.name);
  return s.name;
}
const offsetZ = (z) => ({ AttachmentOffset: at(0, 0, z) });
const polyline = (g, pts, closed = true) => { for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0); i++) addLine(g, ...pts[i], ...pts[(i + 1) % pts.length]); };
const scad = (doc, label, code, c) => { const o = doc.addObject('scad.code', { label, props: { Code: code } }); if (c) color(doc, o.name, c); return o.name; };

// ───────────────────────── Part
const PART = [
  {
    id: 'part-fillet-box', group: 'part', icon: 'partFillet', workbench: 'part',
    ko: ['둥근 상자', '직육면체의 모든 모서리 모깎기와 위쪽 모따기'], en: ['Rounded box', 'A box with every edge filleted, and a chamfered copy'],
    build(doc) {
      const a = doc.addObject('part.box', { props: { Length: 40, Width: 30, Height: 20 } }).name;
      const f = doc.addObject('part.fillet', { label: 'Filleted', props: { Base: { obj: a, subs: [] }, Radius: 4, AllEdges: true } }).name;
      const b = doc.addObject('part.box', { props: { Length: 40, Width: 30, Height: 20, Placement: at(55, 0, 0) } }).name;
      const c = doc.addObject('part.chamfer', { label: 'Chamfered', props: { Base: { obj: b, subs: [] }, Size: 3, AllEdges: true } }).name;
      hide(doc, a, b); color(doc, f, '#6d9ee0'); color(doc, c, '#e0a96d');
    },
  },
  {
    id: 'part-loft', group: 'part', icon: 'partLoft', workbench: 'part',
    ko: ['로프트 깔때기', '사각형에서 원으로 이어지는 로프트'], en: ['Loft funnel', 'A loft from a square to a circle'],
    build(doc) {
      const s1 = sketch(doc, (g) => addRectangle(g, -20, -20, 20, 20), {}, { body: false });
      const s2 = sketch(doc, (g) => addCircle(g, 0, 0, 8), offsetZ(40), { body: false });
      const l = doc.addObject('part.loft', { label: 'Funnel', props: { Sections: [s1, s2], Solid: true } }).name;
      hide(doc, s1, s2); color(doc, l, '#7bc47f');
    },
  },
  {
    id: 'part-extrude-text', group: 'part', icon: 'partExtrude', workbench: 'part',
    ko: ['돌출한 윤곽', '별 모양 윤곽을 기울여 돌출'], en: ['Tapered extrusion', 'A star outline extruded with a taper'],
    build(doc) {
      const pts = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 10 : 25; const a = (i * Math.PI) / 5 + Math.PI / 2; return [r * Math.cos(a), r * Math.sin(a)]; });
      const s = sketch(doc, (g) => polyline(g, pts), {}, { body: false });
      const e = doc.addObject('part.extrude', { label: 'Star', props: { Base: s, LengthFwd: 15, Solid: true, TaperAngle: -8 } }).name;
      hide(doc, s); color(doc, e, '#f2d16b');
    },
  },
  {
    id: 'part-mirror', group: 'part', icon: 'partMirror', workbench: 'part',
    ko: ['대칭 복사', '쐐기와 원뿔을 YZ 평면으로 대칭'], en: ['Mirrored parts', 'A wedge and a cone mirrored about YZ'],
    build(doc) {
      const w = doc.addObject('part.wedge', { props: { Placement: at(10, 0, 0) } }).name;
      const c = doc.addObject('part.cone', { props: { Placement: at(30, 30, 0) } }).name;
      const f = doc.addObject('part.fuse', { label: 'Original', props: { Shapes: [w, c] } }).name;
      const m = doc.addObject('part.mirror', { label: 'Mirror', props: { Source: f, Base: [0, 0, 0], Normal: [1, 0, 0] } }).name;
      hide(doc, w, c); color(doc, f, '#6d9ee0'); color(doc, m, '#e06d6d');
    },
  },
  {
    id: 'part-helix-spring', group: 'part', icon: 'partHelix', workbench: 'part',
    ko: ['코일 스프링', '나선을 따라 원을 쓸어 만든 스프링'], en: ['Coil spring', 'A circle swept along a helix'],
    build(doc) {
      const h = doc.addObject('part.helix', { props: { Pitch: 8, Height: 40, Radius: 15 } }).name;
      const s = sketch(doc, (g) => addCircle(g, 15, 0, 2), { MapMode: 'XZ' }, { body: false });
      const sw = doc.addObject('part.sweep', { label: 'Spring', props: { Sections: [s], Spine: { obj: h, subs: [] }, Solid: true, Frenet: true } }).name;
      hide(doc, h, s); color(doc, sw, '#c88be0');
    },
  },
  {
    id: 'part-section', group: 'part', icon: 'partSection', workbench: 'part',
    ko: ['단면 곡선', '토러스와 평면 상자의 단면'], en: ['Section curves', 'The section of a torus and a thin box'],
    build(doc) {
      const t = doc.addObject('part.torus', { props: { Radius1: 30, Radius2: 8 } }).name;
      const b = doc.addObject('part.box', { props: { Length: 100, Width: 100, Height: 1, Placement: at(-50, -50, 2) } }).name;
      doc.addObject('part.section', { label: 'Section', props: { Base: t, Tool: b } });
      doc.setView(t, 'Transparency', 70); hide(doc, b);
    },
  },
  {
    id: 'part-common', group: 'part', icon: 'partCommon', workbench: 'part',
    ko: ['교집합 주사위', '상자와 구의 공통 부분'], en: ['Common die', 'The common part of a box and a sphere'],
    build(doc) {
      const b = doc.addObject('part.box', { props: { Length: 30, Width: 30, Height: 30, Placement: at(-15, -15, -15) } }).name;
      const s = doc.addObject('part.sphere', { props: { Radius: 20 } }).name;
      const c = doc.addObject('part.common', { label: 'Die', props: { Shapes: [b, s] } }).name;
      hide(doc, b, s); color(doc, c, '#e0a96d');
    },
  },
];

// ───────────────────────── Part Design
const PD = [
  {
    id: 'pd-shell-cup', group: 'partdesign', icon: 'pdThickness', workbench: 'partdesign',
    ko: ['컵 (두께)', '원기둥 패드의 윗면을 열어 속을 비움'], en: ['Cup (thickness)', 'A cylinder pad hollowed out through its top face'],
    build(doc) {
      createBody(doc, { label: 'Cup' });
      const s = sketch(doc, (g) => addCircle(g, 0, 0, 25));
      const pad = addFeature(doc, 'pd.pad', { Profile: s, Length: 50 }).name;
      addFeature(doc, 'pd.thickness', { Base: { obj: pad, subs: ['Face4'] }, Value: 2, Join: 'Intersection' });
    },
  },
  {
    id: 'pd-fillet-block', group: 'partdesign', icon: 'pdFillet', workbench: 'partdesign',
    ko: ['둥근 블록', '패드 + 모든 모서리 모깎기 + 포켓'], en: ['Rounded block', 'A pad, every edge filleted, and a pocket'],
    build(doc) {
      createBody(doc, { label: 'Block' });
      const s = sketch(doc, (g) => addRectangle(g, 0, 0, 60, 40));
      const pad = addFeature(doc, 'pd.pad', { Profile: s, Length: 20 }).name;
      addFeature(doc, 'pd.fillet', { Base: { obj: pad, subs: [] }, Radius: 3, UseAllEdges: true });
      const p = sketch(doc, (g) => addRectangle(g, 15, 10, 45, 30), offsetZ(20));
      addFeature(doc, 'pd.pocket', { Profile: p, Length: 10 });
    },
  },
  {
    id: 'pd-chamfer-plate', group: 'partdesign', icon: 'pdChamfer', workbench: 'partdesign',
    ko: ['모따기 판', '모서리를 모따기한 판과 육각 구멍'], en: ['Chamfered plate', 'A plate with chamfered edges and a hexagonal hole'],
    build(doc) {
      createBody(doc, { label: 'Plate' });
      const s = sketch(doc, (g) => addRectangle(g, -40, -25, 40, 25));
      const pad = addFeature(doc, 'pd.pad', { Profile: s, Length: 8 }).name;
      addFeature(doc, 'pd.chamfer', { Base: { obj: pad, subs: [] }, Size: 1.5, UseAllEdges: true });
      const h = sketch(doc, (g) => addPolygon(g, 0, 0, 10, 6, 0), offsetZ(8));
      addFeature(doc, 'pd.pocket', { Profile: h, Type: 'ThroughAll' });
    },
  },
  {
    id: 'pd-helix-thread', group: 'partdesign', icon: 'pdAdditiveHelix', workbench: 'partdesign',
    ko: ['나선 코일', '사각 단면을 나선으로 쌓은 코일'], en: ['Helical coil', 'A square profile run along a helix'],
    build(doc) {
      createBody(doc, { label: 'Coil' });
      const s = sketch(doc, (g) => addRectangle(g, 12, 0, 16, 3), { MapMode: 'XZ' });
      addFeature(doc, 'pd.additiveHelix', { Profile: s, ReferenceAxis: 'V_Axis', Pitch: 6, Height: 30 });
    },
  },
  {
    id: 'pd-loft-handle', group: 'partdesign', icon: 'pdAdditiveLoft', workbench: 'partdesign',
    ko: ['로프트 손잡이', '크기가 다른 세 원 단면을 잇는 손잡이'], en: ['Lofted handle', 'A handle through three circles of different sizes'],
    build(doc) {
      createBody(doc, { label: 'Handle' });
      const a = sketch(doc, (g) => addCircle(g, 0, 0, 12));
      const b = sketch(doc, (g) => addCircle(g, 0, 0, 7), offsetZ(30));
      const c = sketch(doc, (g) => addCircle(g, 0, 0, 10), offsetZ(60));
      addFeature(doc, 'pd.additiveLoft', { Profile: a, Sections: [b, c] });
    },
  },
  {
    id: 'pd-gear-blank', group: 'partdesign', icon: 'pdPolarPattern', workbench: 'partdesign',
    ko: ['기어 블랭크', '원판의 이 홈을 원형 배열'], en: ['Gear blank', 'A disc with a tooth gap in a polar pattern'],
    build(doc) {
      createBody(doc, { label: 'Gear' });
      const s = sketch(doc, (g) => { addCircle(g, 0, 0, 40); addCircle(g, 0, 0, 8); });
      addFeature(doc, 'pd.pad', { Profile: s, Length: 10 });
      const gap = sketch(doc, (g) => polyline(g, [[36, -2.5], [41, -4], [41, 4], [36, 2.5]]), offsetZ(10));
      const cut = addFeature(doc, 'pd.pocket', { Profile: gap, Type: 'ThroughAll' }).name;
      addFeature(doc, 'pd.polarPattern', { Originals: [cut], Axis: 'Z', Angle: 360, Occurrences: 24 });
    },
  },
  {
    id: 'pd-mirror-bracket', group: 'partdesign', icon: 'pdMirrored', workbench: 'partdesign',
    ko: ['대칭 받침', '갈비를 YZ 평면으로 대칭'], en: ['Mirrored support', 'A rib mirrored about YZ'],
    build(doc) {
      createBody(doc, { label: 'Support' });
      const base = sketch(doc, (g) => addRectangle(g, -40, -10, 40, 10));
      addFeature(doc, 'pd.pad', { Profile: base, Length: 6 });
      const rib = sketch(doc, (g) => polyline(g, [[20, 6], [36, 6], [36, 30]]), { MapMode: 'XZ' });
      const r = addFeature(doc, 'pd.pad', { Profile: rib, Length: 6, Midplane: true }).name;
      addFeature(doc, 'pd.mirrored', { Originals: [r], MirrorPlane: 'YZ' });
    },
  },
  {
    id: 'pd-counterbore', group: 'partdesign', icon: 'pdHole', workbench: 'partdesign',
    ko: ['카운터보어 판', '카운터보어·카운터싱크 구멍이 있는 판'], en: ['Counterbored plate', 'A plate with counterbored and countersunk holes'],
    build(doc) {
      createBody(doc, { label: 'Plate' });
      const s = sketch(doc, (g) => addRectangle(g, 0, 0, 80, 40));
      addFeature(doc, 'pd.pad', { Profile: s, Length: 12 });
      const a = sketch(doc, (g) => { addCircle(g, 20, 20, 3); }, offsetZ(12));
      addFeature(doc, 'pd.hole', { Profile: a, Diameter: 6.6, DepthType: 'ThroughAll', HoleCutType: 'Counterbore', HoleCutDiameter: 11, HoleCutDepth: 6.4 });
      const b = sketch(doc, (g) => { addCircle(g, 60, 20, 3); }, offsetZ(12));
      addFeature(doc, 'pd.hole', { Profile: b, Diameter: 6.6, DepthType: 'ThroughAll', HoleCutType: 'Countersink', HoleCutDiameter: 13, CountersinkAngle: 90 });
    },
  },
];

// ───────────────────────── CSG scripts
const SCAD = [
  ['scad-basic', 'scadCode', ['CSG 기본', '빼기·합치기·교집합'], ['CSG basics', 'Difference, union and intersection'], `difference() {
  cube([40, 40, 20], center = true);
  sphere(r = 13, $fn = 64);
}
translate([50, 0, 0]) union() {
  cylinder(h = 20, r = 10, center = true, $fn = 48);
  rotate([90, 0, 0]) cylinder(h = 30, r = 5, center = true, $fn = 32);
}
translate([100, 0, 0]) intersection() {
  cube(24, center = true);
  sphere(15, $fn = 48);
}
`],
  ['scad-module', 'scadCustomizer', ['모듈과 반복', '매개변수 모듈을 for 로 되풀이'], ['Modules and loops', 'A parametric module repeated with for'], `// Parameters
count = 6;    // [2:12]
radius = 30;  // [10:60]

module post(h = 20, r = 3) {
  cylinder(h = h, r = r, $fn = 24);
  translate([0, 0, h]) sphere(r = r * 1.4, $fn = 24);
}

cylinder(h = 4, r = radius + 6, $fn = 96);
for (i = [0 : count - 1])
  rotate([0, 0, i * 360 / count]) translate([radius, 0, 4]) post(h = 10 + i * 3);
`],
  ['scad-hull', 'scadHull', ['hull 로 만든 받침', '네 원기둥의 볼록 껍질'], ['Hull stand', 'The convex hull of four cylinders'], `$fn = 48;
difference() {
  hull() {
    for (x = [-25, 25], y = [-15, 15]) translate([x, y, 0]) cylinder(h = 6, r = 6);
  }
  for (x = [-25, 25], y = [-15, 15]) translate([x, y, -1]) cylinder(h = 8, r = 2.2);
}
hull() {
  translate([0, 0, 6]) cylinder(h = 1, r = 12);
  translate([0, 0, 30]) sphere(6);
}
`],
  ['scad-minkowski', 'scadMinkowski', ['minkowski 둥근 상자', '상자와 구의 민코프스키 합'], ['Minkowski rounded box', 'The Minkowski sum of a box and a sphere'], `minkowski() {
  cube([40, 25, 10], center = true);
  sphere(r = 4, $fn = 24);
}
`],
  ['scad-extrude', 'scadPrimitive', ['2D 돌출', 'linear_extrude 비틀기와 rotate_extrude'], ['2D extrusion', 'A twisted linear_extrude and a rotate_extrude'], `linear_extrude(height = 40, twist = 90, slices = 40, scale = 0.6)
  square(20, center = true);
translate([60, 0, 0]) rotate_extrude($fn = 96)
  translate([18, 0]) circle(r = 6, $fn = 32);
translate([120, 0, 0]) linear_extrude(height = 8)
  offset(r = 3) polygon([[0, 0], [30, 0], [15, 26]]);
`],
  ['scad-functions', 'scadCode', ['함수와 리스트', '리스트 컴프리헨션으로 만든 나선 계단'], ['Functions and lists', 'A spiral staircase from a list comprehension'], `function step_angle(i) = i * 22.5;
steps = [for (i = [0 : 15]) [step_angle(i), i * 6]];
cylinder(h = 100, r = 5, $fn = 32);
for (s = steps)
  rotate([0, 0, s[0]]) translate([0, 0, s[1]])
    translate([4, -5, 0]) cube([30, 10, 3]);
`],
  ['scad-text', 'scadCode', ['3D 글자', 'text() 를 돌출한 이름표'], ['3D text', 'A name plate from an extruded text()'], `difference() {
  translate([-5, -8, 0]) cube([90, 26, 4]);
  translate([0, 0, 2]) linear_extrude(3) text("CAD 3D", size = 12);
}
`],
];

// ───────────────────────── 2D drafting
const DRAFT = [
  {
    id: 'draft-plan', group: 'draft', icon: 'draftWire', workbench: 'draft',
    ko: ['간단한 평면도', '벽 윤곽·원·치수·글자'], en: ['Simple floor plan', 'Wall outline, circles, dimensions and text'],
    build(doc) {
      doc.addObject('draft.wire', { label: 'Walls', props: { Points: [[0, 0, 0], [6000, 0, 0], [6000, 4000, 0], [3500, 4000, 0], [3500, 2500, 0], [0, 2500, 0]], Closed: true, MakeFace: false } });
      doc.addObject('draft.rectangle', { label: 'Table', props: { Length: 1600, Height: 900, Placement: at(800, 600, 0), FilletRadius: 80 } });
      doc.addObject('draft.circle', { label: 'Column', props: { Radius: 250, Placement: at(5000, 3000, 0) } });
      doc.addObject('draft.dimension', { label: 'Width', props: { Start: [0, 0, 0], End: [6000, 0, 0], Dimline: [0, -600, 0], FontSize: 200, ArrowSize: 80 } });
      doc.addObject('draft.dimension', { label: 'Depth', props: { Start: [6000, 0, 0], End: [6000, 4000, 0], Dimline: [6600, 0, 0], FontSize: 200, ArrowSize: 80 } });
      doc.addObject('draft.text', { label: 'Title', props: { Text: ['Living room'], FontSize: 300, Placement: at(600, 1900, 0) } });
    },
    view: 'top',
  },
  {
    id: 'draft-arrays', group: 'draft', icon: 'draftArray', workbench: 'draft',
    ko: ['배열', '직교·극 배열'], en: ['Arrays', 'Orthogonal and polar arrays'],
    build(doc) {
      const r = doc.addObject('draft.rectangle', { props: { Length: 8, Height: 8, MakeFace: true } }).name;
      doc.addObject('draft.array', { label: 'Grid', props: { Base: r, ArrayType: 'ortho', NumberX: 5, NumberY: 3, NumberZ: 1, IntervalX: [12, 0, 0], IntervalY: [0, 12, 0] } });
      const c = doc.addObject('draft.polygon', { props: { FacesNumber: 6, Radius: 4, MakeFace: true, Placement: at(110, 15, 0) } }).name;
      doc.addObject('draft.array', { label: 'Ring', props: { Base: c, ArrayType: 'polar', NumberPolar: 8, Angle: 360, Center: [90, 15, 0] } });
      hide(doc, r, c);
    },
    view: 'top',
  },
  {
    id: 'draft-hatch', group: 'draft', icon: 'draftHatch', workbench: 'draft',
    ko: ['해칭과 반지름 치수', '해칭한 단면과 원의 반지름'], en: ['Hatch and radius', 'A hatched section and a radius dimension'],
    build(doc) {
      const r = doc.addObject('draft.rectangle', { label: 'Section', props: { Length: 60, Height: 30, MakeFace: true } }).name;
      doc.addObject('draft.hatch', { props: { Base: r, Spacing: 3, Angle: 45, Pattern: 'Cross' } });
      doc.addObject('draft.circle', { label: 'Bore', props: { Radius: 12, Placement: at(95, 15, 0) } });
      doc.addObject('draft.radialDimension', { props: { Center: [95, 15, 0], Radius: 12, Normal: [0, 0, 1], Angle: 45, FontSize: 4, ArrowSize: 1.5 } });
      doc.addObject('draft.bspline', { label: 'Curve', props: { Points: [[0, 50, 0], [20, 70, 0], [40, 45, 0], [70, 65, 0], [110, 50, 0]] } });
    },
    view: 'top',
  },
  {
    id: 'draft-layers', group: 'draft', icon: 'draftLayer', workbench: 'draft',
    ko: ['레이어', '레이어마다 다른 색·선'], en: ['Layers', 'Colours and line styles by layer'],
    build(doc) {
      const a = doc.addObject('draft.polygon', { props: { FacesNumber: 5, Radius: 20 } }).name;
      const b = doc.addObject('draft.circle', { props: { Radius: 20, Placement: at(50, 0, 0) } }).name;
      const c = doc.addObject('draft.rectangle', { props: { Length: 40, Height: 30, Placement: at(80, -15, 0) } }).name;
      doc.addObject('draft.layer', { label: 'Outline', props: { Group: [a, b], LineColor: '#e06d6d', LineWidth: 3 } });
      doc.addObject('draft.layer', { label: 'Hidden', props: { Group: [c], LineColor: '#6d9ee0', DrawStyle: 'Dashed' } });
      doc.addObject('draft.label', { props: { Placement: at(10, 35, 0), TargetPoint: [0, 20, 0], LabelType: 'Custom', CustomText: ['Pentagon'], FontSize: 5, ArrowSize: 1.5, StraightDistance: 8 } });
    },
    view: 'top',
  },
  {
    id: 'draft-shapestring', group: 'draft', icon: 'draftShapeString', workbench: 'draft',
    ko: ['글자 윤곽', '글자 모양을 돌출한 간판'], en: ['Text outline', 'A sign from extruded text outlines'],
    build(doc) {
      const s = doc.addObject('draft.shapeString', { label: 'Text', props: { String: 'OPEN', Size: 20, MakeFace: true } }).name;
      const e = doc.addObject('part.extrude', { label: 'Sign', props: { Base: s, LengthFwd: 4, Solid: true } }).name;
      hide(doc, s); color(doc, e, '#e06d6d');
    },
  },
];

// ───────────────────────── mesh, points, spreadsheet
const OTHER = [
  {
    id: 'sheet-driven-box', group: 'other', icon: 'sheetSpreadsheet', workbench: 'spreadsheet',
    ko: ['표로 움직이는 상자', '스프레드시트의 셀이 상자와 구멍의 크기를 정합니다'], en: ['Table-driven box', 'Spreadsheet cells set the size of a box and its hole'],
    build(doc) {
      const sheet = doc.addObject('spreadsheet.sheet', { label: 'Parameters' });
      setCells(doc, sheet.name, { A1: 'Length', B1: '80 mm', A2: 'Width', B2: '50 mm', A3: 'Height', B3: '20 mm', A4: 'Hole', B4: '=B2 / 4', A5: 'Volume (cm³)', B5: '=B1 * B2 * B3 / 1000' });
      for (const [cell, alias] of [['B1', 'length'], ['B2', 'width'], ['B3', 'height'], ['B4', 'hole']]) setAlias(doc, sheet.name, cell, alias);
      const box = doc.addObject('part.box', { label: 'Box', expr: { Length: `${sheet.name}.length`, Width: `${sheet.name}.width`, Height: `${sheet.name}.height` } });
      const cyl = doc.addObject('part.cylinder', { label: 'Hole', props: { Height: 100, Placement: at(40, 25, -10) }, expr: { Radius: `${sheet.name}.hole` } });
      doc.addObject('part.cut', { label: 'Block', props: { Base: box.name, Tool: cyl.name } });
      hide(doc, box.name, cyl.name);
    },
  },
  {
    id: 'sheet-table', group: 'other', icon: 'sheetNew', workbench: 'spreadsheet', openSheet: true,
    ko: ['수식 표', '수식·단위·별칭이 있는 계산표'], en: ['Formula table', 'A calculation sheet with formulas, units and aliases'],
    build(doc) {
      const sheet = doc.addObject('spreadsheet.sheet', { label: 'Calc' });
      setCells(doc, sheet.name, {
        A1: 'Item', B1: 'Qty', C1: 'Mass (kg)', D1: 'Total',
        A2: 'Bolt', B2: '24', C2: '0.012', D2: '=B2 * C2',
        A3: 'Plate', B3: '2', C3: '3.4', D3: '=B3 * C3',
        A4: 'Shaft', B4: '1', C4: '5.75', D4: '=B4 * C4',
        A6: 'Sum', D6: '=sum(D2:D4)',
      });
      setAlias(doc, sheet.name, 'D6', 'total');
    },
  },
  {
    id: 'mesh-primitives', group: 'other', icon: 'meshPrimitives', workbench: 'mesh',
    ko: ['메시 기본 입체', '메시 상자·구·토러스와 메시 불리언'], en: ['Mesh primitives', 'Mesh box, sphere, torus and a mesh boolean'],
    build(doc) {
      const b = doc.addObject('mesh.cube', { props: { Length: 30, Width: 30, Height: 30 } }).name;
      const s = doc.addObject('mesh.sphere', { props: { Radius: 19, Placement: at(15, 15, 15), Sampling: 40 } }).name;
      const u = doc.addObject('mesh.boolean', { label: 'Difference', props: { Operation: 'Difference', Base: b, Tools: [s] } }).name;
      doc.addObject('mesh.torus', { props: { Radius1: 15, Radius2: 5, Placement: at(60, 15, 15) } });
      hide(doc, b, s); color(doc, u, '#7bc47f');
    },
  },
  {
    id: 'mesh-from-shape', group: 'other', icon: 'meshFromShape', workbench: 'mesh',
    ko: ['입체를 메시로', '모깎은 상자를 삼각형 메시로 바꿈'], en: ['Shape to mesh', 'A filleted box turned into a triangle mesh'],
    build(doc) {
      const a = doc.addObject('part.box', { props: { Length: 40, Width: 30, Height: 20 } }).name;
      const f = doc.addObject('part.fillet', { props: { Base: { obj: a, subs: [] }, Radius: 5, AllEdges: true } }).name;
      const m = doc.addObject('mesh.fromShape', { label: 'Mesh', props: { Source: f, LinearDeflection: 0.5, AngularDeflection: 20 } }).name;
      hide(doc, a, f); color(doc, m, '#6d9ee0');
    },
  },
  {
    id: 'points-sampled', group: 'other', icon: 'ptsFromShape', workbench: 'points',
    ko: ['점 구름', '토러스 표면에서 뽑은 점'], en: ['Point cloud', 'Points sampled from a torus surface'],
    build(doc) {
      const t = doc.addObject('part.torus', { props: { Radius1: 30, Radius2: 10 } }).name;
      doc.addObject('points.fromShape', { label: 'Cloud', props: { Source: t, Mode: 'Sampled', Distance: 2 } });
      hide(doc, t);
    },
  },
];

const scadSamples = SCAD.map(([id, icon, ko, en, code]) => ({
  id, group: 'scad', icon, workbench: 'scad', ko, en,
  build(doc) { scad(doc, en[0], code, '#f2d16b'); },
}));

export const EXTRA_SAMPLES = [...PART, ...PD, ...scadSamples, ...DRAFT, ...OTHER];
