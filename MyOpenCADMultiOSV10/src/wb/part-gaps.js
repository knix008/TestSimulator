// The last Part commands: selection filters (only vertices, edges or faces under a click), box selection of
// faces, Shape info of a picked face / edge / vertex, Set tolerance (gaps closed up to a tolerance), the
// persistent X / Y / Z section cut, and curve networks (picked edges, or the edges of an imported file).
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { brepText, shapeFromBrepText } from '../core/geom.js';
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { formatsJob } from '../io/cad-formats.js';
import { maxTolerance, sewAtTolerance, subShapeInfo, sectionCut, curveNet, edgesOf } from '../cad/part-gaps.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const C = (id, icon, ko, en, run, extra = {}) => defineCommand(id, { icon, ko, en, run, ...extra });
const hasView = (app) => app.hasDoc() && Boolean(app.viewport);
const run = (fn) => { try { return fn(); } catch (error) { if (error?.code) throw error; throw codeError('kernel', error?.message ?? String(error)); } };

// ───────────────────────── selection filters

const FILTERS = [
  ['vertex', 'selFilterVertex', '꼭짓점만 고르기', 'Vertex selection', '3D 보기에서 꼭짓점만 골라지게 합니다.', 'Only vertices can be picked in the 3D view.'],
  ['edge', 'selFilterEdge', '모서리만 고르기', 'Edge selection', '3D 보기에서 모서리만 골라지게 합니다.', 'Only edges can be picked in the 3D view.'],
  ['face', 'selFilterFace', '면만 고르기', 'Face selection', '3D 보기에서 면만 골라지게 합니다.', 'Only faces can be picked in the 3D view.'],
];
for (const [kind, icon, ko, en, tipKo, tipEn] of FILTERS) {
  C(`part.selFilter.${kind}`, icon, ko, en, (app) => app.setSelectionFilter(app.selectionFilter() === kind ? null : kind), { enabled: hasView, checked: (app) => app.selectionFilter() === kind, tipKo, tipEn });
}
C('part.selFilter.none', 'selFilterNone', '고르기 거름 없애기', 'All selection filters cleared', (app) => app.setSelectionFilter(null), { enabled: (app) => Boolean(app.selectionFilter()), tipKo: '선택 거름을 없애 무엇이든 골라지게 합니다.', tipEn: 'Clears the selection filter so anything can be picked.' });

C('part.boxSelection', 'boxSelectFaces', '면 상자 선택', 'Box selection (faces)', (app) => {
  const vp = app.viewport;
  app.notify('info', tr(app, '3D 보기에서 상자를 끌어 그 안의 면을 고르세요 (Esc: 취소).', 'Drag a box in the 3D view to select the faces inside it (Esc cancels).'));
  return new Promise((resolve) => {
    vp.startBox('element', (rect) => {
      if (!rect) { resolve(null); return; }
      const items = vp.boxPick(rect, 'elements').filter((h) => h.kind === 'face').map((h) => app.pickToSelection(h)).filter(Boolean).map(({ obj, sub }) => ({ obj, sub }));
      app.select(items);
      app.notify('info', tr(app, `면 ${items.length}개를 골랐습니다.`, `Selected ${items.length} faces.`));
      resolve(items);
    });
  });
}, { enabled: hasView, tipKo: '끌어 그린 상자 안에 다 들어가는 면을 모두 고릅니다.', tipEn: 'Selects every face wholly inside a dragged box.' });

// ───────────────────────── shape info

const fmt = (p) => (Array.isArray(p) ? `(${p.map((x) => +x.toFixed(4)).join(', ')})` : String(p));
/** Shape info as lines of text for one picked element. */
export function shapeInfoLines(info, language = 'en') {
  const ko = language === 'ko';
  const T = (k, e) => (ko ? k : e);
  const kind = { face: T('면', 'Face'), edge: T('모서리', 'Edge'), vertex: T('꼭짓점', 'Vertex') }[info.kind];
  const out = [`${info.obj ? `${info.obj}.` : ''}${info.sub}: ${kind}${info.type ? ` (${info.type})` : ''}`];
  if (info.point) out.push(`${T('좌표', 'Point')}: ${fmt(info.point)}`);
  if (info.area != null) out.push(`${T('넓이', 'Area')}: ${+info.area.toFixed(4)}`);
  if (info.length != null) out.push(`${T('길이', 'Length')}: ${+info.length.toFixed(4)}`);
  if (info.center) out.push(`${T('중심', 'Center')}: ${fmt(info.center)}`);
  if (info.normal) out.push(`${T('법선', 'Normal')}: ${fmt(info.normal)}`);
  if (info.radius != null) out.push(`${T('반지름', 'Radius')}: ${+info.radius.toFixed(4)}`);
  if (info.axis) out.push(`${T('축', 'Axis')}: ${fmt(info.axis)}`);
  if (info.start) out.push(`${T('시작·끝', 'Start, end')}: ${fmt(info.start)} → ${fmt(info.end)}`);
  if (info.box) out.push(`${T('경계 상자', 'Bounding box')}: ${fmt(info.box.min)} – ${fmt(info.box.max)}`);
  return out;
}

async function shapeInfo(app) {
  let item = app.selection().find((s) => /^(Face|Edge|Vertex)\d+$/.test(s.sub ?? ''));
  if (!item) {
    // Wait for one click on a face, edge or vertex.
    const picked = await app.pickModelPoints(1, { message: tr(app, '알아볼 면·모서리·꼭짓점을 누르세요 (Esc: 취소).', 'Click the face, edge or vertex to inspect (Esc cancels).'), withSub: true });
    if (!picked?.[0]) return null;
    item = { obj: picked[0].obj, sub: picked[0].sub };
  }
  const R = app.R?.() ?? null;
  const shape = app.doc().results.get(item.obj)?.shape;
  if (!shape || !R) return null;
  const info = subShapeInfo(R, shape, item.sub);
  if (!info) return null;
  info.obj = app.doc().get(item.obj)?.label ?? item.obj;
  const lines = shapeInfoLines(info, app.language());
  for (const l of lines) app.report(l, 'log');
  await app.form({ ko: '모양 정보', en: 'Shape info', icon: 'shapeInfo', fields: lines.map((l, i) => ({ key: `l${i}`, kind: 'note', ko: l, en: l })), okOnly: true });
  return info;
}
C('part.shapeInfo', 'shapeInfo', '모양 정보', 'Shape info', (app) => shapeInfo(app), { enabled: hasView, tipKo: '고른(또는 누를) 면·모서리·꼭짓점의 종류·크기·좌표·법선을 보여 줍니다.', tipEn: 'Shows the kind, size, coordinates and normal of the selected (or next clicked) face, edge or vertex.' });

// ───────────────────────── set tolerance

export const TOLERANCE_MODES = ['Sew', 'Set', 'Limit'];
const TOLERANCE_MODE_LABELS = {
  Sew: { ko: '틈 닫아 다시 꿰매기', en: 'Sew, closing gaps' },
  Set: { ko: '값 그대로 쓰기', en: 'Set the value' },
  Limit: { ko: '최소·최대 사이로 제한', en: 'Limit to minimum–maximum' },
};
export const TOLERANCE_TARGETS = ['All', 'Vertex', 'Edge', 'Face'];
const TOLERANCE_TARGET_LABELS = {
  All: { ko: '모두', en: 'All' }, Vertex: { ko: '꼭짓점', en: 'Vertices' }, Edge: { ko: '모서리', en: 'Edges' }, Face: { ko: '면', en: 'Faces' },
};
const TOLERANCE_KIND = { All: 'shape', Vertex: 'vertex', Edge: 'edge', Face: 'face' };

defineType('part.tolerance', {
  wb: 'part', icon: 'toleranceSet', ko: '허용 오차 맞추기', en: 'Set tolerance', base: 'Tolerance', placement: false,
  tipKo: '모양의 허용 오차를 맞춥니다: 틈을 허용 오차까지 닫아 다시 꿰매기, 고른 하위 모양에 값 그대로 쓰기, 또는 최소·최대 사이로 제한. 결과의 꼭짓점·모서리·면 허용 오차를 보여 줍니다.', tipEn: 'Sets the tolerances of a shape: sew again closing gaps up to the tolerance, write the value to the chosen sub-shapes, or keep them between a minimum and a maximum; shows the vertex, edge and face tolerances of the result.',
  props: [
    P('Base', 'link', null, L('모양', 'Base', 'Tolerance')),
    P('Mode', 'enum', 'Sew', L('방법', 'Mode', 'Tolerance', { options: TOLERANCE_MODES, optionLabels: TOLERANCE_MODE_LABELS })),
    P('SubShapes', 'enum', 'All', L('대상', 'Sub-shapes', 'Tolerance', { options: TOLERANCE_TARGETS, optionLabels: TOLERANCE_TARGET_LABELS })),
    P('Tolerance', 'length', 0.01, L('허용 오차 (제한: 최대)', 'Tolerance (limit: maximum)', 'Tolerance', { min: 0 })),
    P('MinTolerance', 'length', 1e-7, L('최소 허용 오차 (제한)', 'Minimum tolerance (limit)', 'Tolerance', { min: 0 })),
    P('VertexTolerance', 'float', 0, L('꼭짓점 허용 오차', 'Vertex tolerance', 'Result', { readOnly: true })),
    P('EdgeTolerance', 'float', 0, L('모서리 허용 오차', 'Edge tolerance', 'Result', { readOnly: true })),
    P('FaceTolerance', 'float', 0, L('면 허용 오차', 'Face tolerance', 'Result', { readOnly: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean), hides: (o) => [o.props.Base].filter(Boolean),
  build: async (o, ctx) => {
    const base = ctx.shape(o.props.Base);
    const tolerance = Math.max(0, Number(o.props.Tolerance) || 0);
    let shape;
    if (o.props.Mode === 'Set' || o.props.Mode === 'Limit') {
      // Written by the full kernel (the modelling build has no tool for it); the shape crosses as BREP text.
      let brep;
      try {
        brep = await formatsJob({
          kind: 'set-tolerance', brep: brepText(ctx.R, base), mode: o.props.Mode === 'Limit' ? 'limit' : 'set',
          value: tolerance, max: tolerance, min: Math.max(0, Number(o.props.MinTolerance) || 0), target: TOLERANCE_KIND[o.props.SubShapes] ?? 'shape',
        });
      } catch (error) { throw codeError('kernel', error?.message ?? String(error)); }
      shape = run(() => shapeFromBrepText(ctx.R, brep));
    } else {
      shape = run(() => sewAtTolerance(ctx.R, base, tolerance));
    }
    o.props.VertexTolerance = maxTolerance(ctx.R, shape, 'vertex');
    o.props.EdgeTolerance = maxTolerance(ctx.R, shape, 'edge');
    o.props.FaceTolerance = maxTolerance(ctx.R, shape, 'face');
    return { shape };
  },
});
C('part.toleranceSet', 'toleranceSet', '허용 오차 맞추기', 'Set tolerance', async (app) => {
  const base = app.selectedObjects()[0];
  return app.create('part.tolerance', { props: { Base: base } });
}, { enabled: (app) => app.hasDoc() && app.selectedObjects().length === 1, tipKo: '고른 모양의 틈을 정한 허용 오차까지 닫습니다.', tipEn: 'Closes the gaps of the selected shape up to a tolerance.' });

// ───────────────────────── section cut

const AXES = ['X', 'Y', 'Z'];
defineType('part.sectionCut', {
  wb: 'part', icon: 'sectionCutBox', ko: '단면 자르기', en: 'Section cut', base: 'SectionCut', placement: false,
  tipKo: '모양들을 X·Y·Z 평면에서 잘라 그 너머를 떼어 낸 모습으로 남깁니다(잘린 면이 막힘). 원본은 그대로입니다.', tipEn: 'Cuts the shapes at X, Y and Z planes and leaves them with the part beyond taken away (the cut faces are closed); the originals stay.',
  props: [
    P('Objects', 'linkList', [], L('모양', 'Objects', 'Cut')),
    ...AXES.flatMap((a) => [
      P(`Cut${a}`, 'bool', a === 'X', L(`${a} 평면으로 자르기`, `Cut at ${a}`, 'Cut')),
      P(`${a}`, 'length', 0, L(`${a} 위치`, `${a} position`, 'Cut')),
      P(`Flip${a}`, 'bool', false, L(`${a} 반대쪽 떼기`, `Flip ${a}`, 'Cut')),
    ]),
  ],
  children: (o) => o.props.Objects, hides: (o) => o.props.Objects,
  build: (o, ctx) => {
    if (!o.props.Objects.length) throw codeError('needOne');
    const cuts = Object.fromEntries(AXES.map((a) => [a.toLowerCase(), { on: Boolean(o.props[`Cut${a}`]), offset: Number(o.props[a]) || 0, flip: Boolean(o.props[`Flip${a}`]) }]));
    if (!Object.values(cuts).some((c) => c.on)) throw codeError('badValue', 'no plane');
    return { shape: run(() => sectionCut(ctx.R, ctx.shapes(o.props.Objects), cuts)) };
  },
});
C('part.sectionCutBox', 'sectionCutBox', '단면 자르기', 'Persistent section cut', async (app) => {
  const doc = app.doc();
  const chosen = app.selectedObjects();
  const objects = chosen.length ? chosen : doc.list().filter((o) => o.view?.Visibility !== false && doc.results.get(o.name)?.shape?.solids?.length).map((o) => o.name);
  if (!objects.length) { app.notify('info', tr(app, '자를 입체가 없습니다.', 'There is no solid to cut.')); return null; }
  // Start in the middle of the shapes.
  const boxes = objects.map((n) => doc.shapeInfo(n)?.BoundBox).filter(Boolean);
  const mid = (k) => (Math.min(...boxes.map((b) => b[`${k}Min`])) + Math.max(...boxes.map((b) => b[`${k}Max`]))) / 2;
  return app.create('part.sectionCut', { props: { Objects: objects, X: mid('X'), Y: mid('Y'), Z: mid('Z') } });
}, { enabled: (app) => app.hasDoc(), tipKo: '보이는(또는 고른) 입체를 X·Y·Z 평면으로 잘라 둔 객체를 만듭니다(속성에서 평면·위치·방향을 바꿈).', tipEn: 'Makes an object of the visible (or selected) solids cut at X, Y and Z planes (change planes, positions and sides in its properties).' });

// ───────────────────────── curve networks

defineType('part.curveNet', {
  wb: 'part', icon: 'curveNetPick', ko: '곡선망', en: 'Curve network', base: 'CurveNet', placement: false,
  tipKo: '고른 모서리들의 사본을 하나로 묶은 곡선망입니다(면 없음). 원본이 바뀌면 따라 바뀝니다.', tipEn: 'Copies of the chosen edges as one curve network (no faces); follows the originals.',
  props: [P('Edges', 'linkSubList', [], L('모서리', 'Edges', 'Curves'))],
  build: (o, ctx) => {
    const edges = [];
    for (const ref of o.props.Edges ?? []) {
      const s = ctx.shape(ref.obj);
      for (const sub of ref.subs ?? []) { const e = /^Edge\d+$/.test(sub) ? subElement(s, sub) : null; if (e) edges.push(e); }
    }
    const shape = run(() => curveNet(ctx.R, edges));
    if (!shape) throw codeError('needOne');
    return { shape };
  },
});
C('part.pickCurveNet', 'curveNetPick', '곡선망 만들기', 'Pick curve network', (app) => {
  const groups = new Map();
  for (const s of app.selection()) if (/^Edge\d+$/.test(s.sub ?? '')) { if (!groups.has(s.obj)) groups.set(s.obj, []); groups.get(s.obj).push(s.sub); }
  if (!groups.size) { app.notify('info', tr(app, '3D 보기에서 모서리를 골라 주세요(Ctrl 로 여럿).', 'Select edges in the 3D view (Ctrl for several).')); return null; }
  return app.create('part.curveNet', { props: { Edges: [...groups].map(([obj, subs]) => ({ obj, subs })) } });
}, { enabled: (app) => app.hasDoc() && app.selection().some((s) => /^Edge\d+$/.test(s.sub ?? '')), tipKo: '고른 모서리들로 곡선망 객체를 만듭니다.', tipEn: 'Makes a curve network object from the selected edges.' });

/** The shape of a CAD file's data by its extension (BREP, STEP, IGES). */
async function shapeOfFile(R, name, bytes) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (ext === 'brep' || ext === 'brp') return shapeFromBrepText(R, new TextDecoder().decode(bytes));
  if (ext === 'step' || ext === 'stp') return R.importSTEP(new Blob([bytes]));
  if (ext === 'iges' || ext === 'igs') {
    return shapeFromBrepText(R, await formatsJob({ kind: 'import-iges', data: bytes }));
  }
  throw codeError('badValue', ext);
}
C('part.importCurveNet', 'curveNetImport', '곡선망 가져오기…', 'Import curve network…', async (app) => {
  const [f] = await app.openFilesWith({ accept: '.brep,.brp,.step,.stp,.iges,.igs' });
  if (!f) return null;
  const R = app.R();
  let shape;
  try { shape = await shapeOfFile(R, f.name, f.bytes); } catch (error) { app.notify('error', tr(app, `읽을 수 없습니다: ${error.message}`, `Could not read it: ${error.message}`)); return null; }
  const net = curveNet(R, edgesOf(shape));
  if (!net) { app.notify('info', tr(app, '파일에 곡선이 없습니다.', 'The file holds no curves.')); return null; }
  const name = await app.create('part.feature', { props: { Brep: brepText(R, net), Source: f.name } });
  if (name) app.doc().setLabel?.(name, `${f.name.replace(/\.[^.]+$/, '')} curves`);
  return name;
}, { enabled: (app) => app.hasDoc(), tipKo: 'BREP·STEP·IGES 파일에서 곡선(모서리)만 가져와 곡선망 객체로 만듭니다.', tipEn: 'Imports only the curves (edges) of a BREP, STEP or IGES file as a curve network object.' });

// ───────────────────────── menus and toolbar

extendWorkbench('part', {
  toolbars: [{ id: 'part.selFilter', ko: '선택 거름', en: 'Selection filter', items: ['part.selFilter.vertex', 'part.selFilter.edge', 'part.selFilter.face', 'part.selFilter.none', 'part.boxSelection'] }],
  menu: [{ sub: { ko: '선택 거름', en: 'Selection filter', icon: 'selFilterFace', items: ['part.selFilter.vertex', 'part.selFilter.edge', 'part.selFilter.face', 'part.selFilter.none', '-', 'part.boxSelection'] } }, 'part.shapeInfo', 'part.toleranceSet', 'part.sectionCutBox', { sub: { ko: '곡선망', en: 'Curve network', icon: 'curveNetPick', items: ['part.pickCurveNet', 'part.importCurveNet'] } }],
});
