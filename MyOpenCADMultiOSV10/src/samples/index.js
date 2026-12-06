// Sample documents for the start page: each is built by code into an empty document (so samples always
// match the current object types). A sample: { id, group, icon, workbench, view, ko: [name, description],
// en: [...], build(doc, { R, language }) }. Groups: SAMPLE_GROUPS.
import { createSketchGeometry, addRectangle, addCircle, addPolygon, addSlot, addLine, addArc } from '../cad/sketch.js';
import { addFeature, addToBody, createBody } from '../wb/partdesign.js';
import { EXTRA_SAMPLES } from './more.js';
import { ENGINEERING_GROUPS, ENGINEERING_SAMPLES } from './engineering.js';
import { RENDER_SAMPLES } from './render.js';
import { SHEETMETAL_SAMPLES } from './sheetmetal.js';
import { IMAGE_PLOT_SAMPLES } from './image-plot.js';
import { SHOWCASE_SAMPLES } from './showcase.js';

export const SAMPLE_GROUPS = [
  { id: 'part', icon: 'wbPart', ko: '파트 (입체 기본형·불리언)', en: 'Part (primitives, booleans)' },
  { id: 'partdesign', icon: 'wbPartDesign', ko: '파트 디자인 (형상 특징)', en: 'Part Design (features)' },
  { id: 'scad', icon: 'wbScad', ko: 'CSG 스크립트', en: 'CSG scripts' },
  { id: 'draft', icon: 'wbDraft', ko: '2D 도면 (드래프트·그림)', en: '2D drafting, pictures' },
  { id: 'other', icon: 'samples', ko: '메시·점·스프레드시트·렌더링·그래프', en: 'Mesh, points, spreadsheet, rendering, plots' },
  ...ENGINEERING_GROUPS,
];

const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });

/** A sketch of `draw(geometry)` on a plane, put into the active body when there is one. */
function sketch(doc, draw, props = {}, { body = true } = {}) {
  const g = createSketchGeometry();
  draw(g);
  const s = doc.addObject('sketch', { props: { MapMode: 'XY', ...props, Geometry: g } });
  if (body) addToBody(doc, s.name);
  return s.name;
}
const offsetZ = (z) => ({ AttachmentOffset: at(0, 0, z) });

const BASE_SAMPLES = [
  {
    id: 'csg-block', group: 'part', icon: 'partCut', workbench: 'part',
    ko: ['구멍 뚫린 블록', '직육면체에서 원기둥 셋을 빼고 모서리를 둥글게'], en: ['Drilled block', 'A box minus three cylinders, with rounded edges'],
    build(doc) {
      const box = doc.addObject('part.box', { label: 'Block', props: { Length: 60, Width: 40, Height: 20 } });
      const holes = [10, 30, 50].map((x) => doc.addObject('part.cylinder', { props: { Radius: 4, Height: 30, Placement: at(x, 20, -5) } }).name);
      const fuse = doc.addObject('part.fuse', { label: 'Holes', props: { Shapes: holes } });
      doc.addObject('part.cut', { label: 'Drilled block', props: { Base: box.name, Tool: fuse.name } });
      for (const h of [...holes, box.name, fuse.name]) doc.setView(h, 'Visibility', false);
    },
  },
  {
    id: 'primitives', group: 'part', icon: 'partPrimitives', workbench: 'part',
    ko: ['기본 입체 모음', '직육면체·원기둥·구·원뿔·토러스·관·쐐기·각기둥'], en: ['Primitive shapes', 'Box, cylinder, sphere, cone, torus, tube, wedge, prism'],
    build(doc) {
      const colors = ['#e0a96d', '#6d9ee0', '#7bc47f', '#e06d6d', '#c88be0', '#f2d16b', '#5fc4c0', '#a0a0b0'];
      const list = [['part.box', {}], ['part.cylinder', {}], ['part.sphere', {}], ['part.cone', {}], ['part.torus', {}], ['part.tube', {}], ['part.wedge', {}], ['part.prism', {}]];
      list.forEach(([type, props], i) => { const o = doc.addObject(type, { props: { ...props, Placement: at((i % 4) * 30, Math.floor(i / 4) * 30, 0) } }); doc.setView(o.name, 'ShapeColor', colors[i]); });
    },
  },
  {
    id: 'revolved-vase', group: 'part', icon: 'partRevolve', workbench: 'part',
    ko: ['꽃병 (회전)', '스케치 윤곽을 Z축으로 회전하고 두께 주기'], en: ['Vase (revolve)', 'A profile revolved about Z, then shelled'],
    build(doc) {
      const s = sketch(doc, (g) => {
        const pts = [[0, 0], [20, 0], [24, 10], [16, 40], [22, 60], [0, 60]];
        for (let i = 0; i < pts.length; i++) addLine(g, ...pts[i], ...pts[(i + 1) % pts.length]);
      }, { MapMode: 'XZ' }, { body: false });
      const rev = doc.addObject('part.revolve', { label: 'Vase', props: { Source: s, Axis: [0, 0, 1], Base: [0, 0, 0], Angle: 360, Solid: true } });
      doc.setView(s, 'Visibility', false);
      doc.setView(rev.name, 'ShapeColor', '#6d9ee0');
    },
  },
  {
    id: 'bracket', group: 'partdesign', icon: 'pdPad', workbench: 'partdesign',
    ko: ['L 브래킷', '패드·포켓·구멍·모깎기로 만든 브래킷'], en: ['L bracket', 'Pad, pocket, holes and fillets'],
    build(doc) {
      createBody(doc, { label: 'Bracket' });
      const s1 = sketch(doc, (g) => { addLine(g, 0, 0, 60, 0); addLine(g, 60, 0, 60, 8); addLine(g, 60, 8, 8, 8); addLine(g, 8, 8, 8, 40); addLine(g, 8, 40, 0, 40); addLine(g, 0, 40, 0, 0); }, { MapMode: 'XZ' });
      const pad = addFeature(doc, 'pd.pad', { Profile: s1, Length: 30, Reversed: true }).name;
      doc.setView(pad, 'Visibility', false);
      const s2 = sketch(doc, (g) => { addCircle(g, 25, -8, 3.5); addCircle(g, 45, -8, 3.5); addCircle(g, 25, -22, 3.5); addCircle(g, 45, -22, 3.5); }, offsetZ(8));
      addFeature(doc, 'pd.pocket', { Profile: s2, Type: 'ThroughAll' });
    },
  },
  {
    id: 'flange', group: 'partdesign', icon: 'pdPolarPattern', workbench: 'partdesign',
    ko: ['플랜지', '원판 + 허브 + 볼트 구멍 원형 배열'], en: ['Flange', 'Disc, hub and a polar pattern of bolt holes'],
    build(doc) {
      createBody(doc, { label: 'Flange' });
      const s1 = sketch(doc, (g) => { addCircle(g, 0, 0, 50); addCircle(g, 0, 0, 15); });
      addFeature(doc, 'pd.pad', { Profile: s1, Length: 10 });
      const s2 = sketch(doc, (g) => { addCircle(g, 0, 0, 25); addCircle(g, 0, 0, 15); }, offsetZ(10));
      addFeature(doc, 'pd.pad', { Profile: s2, Length: 20 });
      const s3 = sketch(doc, (g) => addCircle(g, 38, 0, 5), offsetZ(10));
      const hole = addFeature(doc, 'pd.pocket', { Profile: s3, Type: 'ThroughAll' }).name;
      addFeature(doc, 'pd.polarPattern', { Originals: [hole], Axis: 'Z', Angle: 360, Occurrences: 6 });
    },
  },
  {
    id: 'plate-pattern', group: 'partdesign', icon: 'pdLinearPattern', workbench: 'partdesign',
    ko: ['구멍판', '판에 슬롯과 구멍 직선 배열'], en: ['Perforated plate', 'A plate with a slot and a linear pattern of holes'],
    build(doc) {
      createBody(doc, { label: 'Plate' });
      const s1 = sketch(doc, (g) => addRectangle(g, 0, 0, 100, 60));
      addFeature(doc, 'pd.pad', { Profile: s1, Length: 5 });
      const s2 = sketch(doc, (g) => addCircle(g, 15, 15, 4), offsetZ(5));
      const hole = addFeature(doc, 'pd.pocket', { Profile: s2, Type: 'ThroughAll' }).name;
      addFeature(doc, 'pd.linearPattern', { Originals: [hole], Direction: 'X', Length: 70, Occurrences: 5 });
      const s3 = sketch(doc, (g) => addSlot(g, 20, 42, 80, 42, 5), offsetZ(5));
      addFeature(doc, 'pd.pocket', { Profile: s3, Type: 'ThroughAll' });
    },
  },
  {
    id: 'hex-nut', group: 'partdesign', icon: 'pdChamfer', workbench: 'partdesign',
    ko: ['육각 너트', '육각 패드에 나사 구멍'], en: ['Hex nut', 'A hexagonal pad with a threaded hole'],
    build(doc) {
      createBody(doc, { label: 'Nut' });
      const s1 = sketch(doc, (g) => addPolygon(g, 0, 0, 9.2, 6, 0));
      addFeature(doc, 'pd.pad', { Profile: s1, Length: 6.5 });
      const s2 = sketch(doc, (g) => addCircle(g, 0, 0, 4), offsetZ(6.5));
      addFeature(doc, 'pd.hole', { Profile: s2, Diameter: 8, Threaded: true, ThreadSize: 'M8', DepthType: 'ThroughAll' });
    },
  },
  {
    id: 'shaft', group: 'partdesign', icon: 'pdRevolution', workbench: 'partdesign',
    ko: ['계단 축', '윤곽을 회전해 만든 축과 홈'], en: ['Stepped shaft', 'A revolved profile with a groove'],
    build(doc) {
      createBody(doc, { label: 'Shaft' });
      const s = sketch(doc, (g) => { const p = [[0, 0], [10, 0], [10, 30], [7, 30], [7, 70], [5, 70], [5, 90], [0, 90]]; for (let i = 0; i < p.length; i++) addLine(g, ...p[i], ...p[(i + 1) % p.length]); }, { MapMode: 'XZ' });
      addFeature(doc, 'pd.revolution', { Profile: s, ReferenceAxis: 'V_Axis', Angle: 360 });
      const gs = sketch(doc, (g) => addRectangle(g, 6, 48, 8, 51), { MapMode: 'XZ' });
      addFeature(doc, 'pd.groove', { Profile: gs, ReferenceAxis: 'V_Axis', Angle: 360 });
    },
  },
];

export const SAMPLES = [...BASE_SAMPLES, ...EXTRA_SAMPLES, ...ENGINEERING_SAMPLES, ...RENDER_SAMPLES, ...SHEETMETAL_SAMPLES, ...IMAGE_PLOT_SAMPLES, ...SHOWCASE_SAMPLES];
/** The start page's names for the list (kept for the start page module). */
export const SAMPLE_PROJECTS = SAMPLES;

export async function buildSample(sample, doc, context) {
  await sample.build(doc, context);
  return doc;
}

export { addRectangle, addCircle, addArc };
