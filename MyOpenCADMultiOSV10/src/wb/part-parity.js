// More of the Part workbench: boolean fragments, slice and slice apart, XOR, the join features (connect, embed,
// cutout), explode compound and compound filter, the shape builder, cross sections, convert to solid,
// defeaturing, projection on a surface, the geometry check with its options, transformed and element copies,
// colour per face, attachment of the primitives (every attachment mode), measuring (linear, angular, clear,
// toggles) and the import / export options. The shape work itself is in src/cad/part-parity.js.
import { defineType, P, typeOf } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { brepText, refine } from '../core/geom.js';
import { defineCommand, createCommand } from './registry.js';
import { addProps, extendWorkbench } from './parity-util.js';
import {
  generalFuse, slice, xor, joinShapes, explode, compoundFilter, buildShape, convertToSolid, crossSections, distanceBetween,
  angleBetween, checkShape, defeature, projectOnSurface, kindOf,
} from '../cad/part-parity.js';
import { ATTACH_MODES, attachModeLabels, attachedPlacementOf, refsFromLinkSub } from '../cad/attacher.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const lab = (map) => Object.fromEntries(Object.entries(map).map(([k, [ko, en]]) => [k, { ko, en }]));
const run = (fn) => { try { return fn(); } catch (error) { if (error?.code) throw error; throw codeError('kernel', error?.message ?? String(error)); } };

const FUSE_MODES = ['Standard', 'Split', 'CompSolid'];
const FUSE_LABELS = lab({ Standard: ['표준', 'Standard'], Split: ['나누기', 'Split'], CompSolid: ['붙은 입체', 'CompSolid'] });

// ───────────────────────── booleans: fragments, slice, XOR, join

defineType('part.booleanFragments', {
  wb: 'part', icon: 'partFragments', ko: '불리언 조각', en: 'Boolean fragments', base: 'BooleanFragments', placement: false,
  tipKo: '모양들을 서로 겹치는 곳에서 모두 나눠, 조각을 하나도 버리지 않고 묶습니다.', tipEn: 'Splits the shapes by each other where they overlap and keeps every piece.',
  props: [
    P('Objects', 'linkList', [], L('모양', 'Objects', 'Fragments')),
    P('Mode', 'enum', 'Standard', L('방식', 'Mode', 'Fragments', { options: FUSE_MODES, optionLabels: FUSE_LABELS, task: true })),
    P('Tolerance', 'length', 0, L('허용 오차', 'Tolerance', 'Fragments', { min: 0 })),
  ],
  children: (o) => o.props.Objects, hides: (o) => o.props.Objects,
  build: (o, ctx) => {
    if (o.props.Objects.length < 1) throw codeError('needTwo');
    return { shape: run(() => generalFuse(ctx.R, ctx.shapes(o.props.Objects), { mode: o.props.Mode, tolerance: o.props.Tolerance })) };
  },
});

defineType('part.slice', {
  wb: 'part', icon: 'partSlice', ko: '자르기 (슬라이스)', en: 'Slice to compound', base: 'Slice', placement: false,
  tipKo: '첫 모양을 나머지 모양으로 잘라 조각들의 묶음으로 만듭니다.', tipEn: 'Cuts the first shape with the others into a compound of pieces.',
  props: [
    P('Base', 'link', null, L('기준', 'Base', 'Slice')),
    P('Tools', 'linkList', [], L('자르는 모양', 'Tools', 'Slice')),
    P('Mode', 'enum', 'Split', L('방식', 'Mode', 'Slice', { options: FUSE_MODES, optionLabels: FUSE_LABELS, task: true })),
  ],
  children: (o) => [o.props.Base, ...o.props.Tools].filter(Boolean), hides: (o) => [o.props.Base, ...o.props.Tools].filter(Boolean),
  build: (o, ctx) => {
    if (!o.props.Tools.length) throw codeError('needTwo');
    return { shape: run(() => slice(ctx.R, ctx.shape(o.props.Base), ctx.shapes(o.props.Tools), { mode: o.props.Mode })) };
  },
});

defineType('part.xor', {
  wb: 'part', icon: 'partXor', ko: '배타적 합 (XOR)', en: 'Boolean XOR', base: 'XOR', placement: false,
  tipKo: '홀수 개의 모양 안에 있는 부분만 남깁니다(겹친 곳이 빠짐).', tipEn: 'Keeps what lies inside an odd number of the shapes (overlaps drop out).',
  props: [P('Objects', 'linkList', [], L('모양', 'Objects', 'Fragments'))],
  children: (o) => o.props.Objects, hides: (o) => o.props.Objects,
  build: (o, ctx) => {
    if (o.props.Objects.length < 2) throw codeError('needTwo');
    return { shape: run(() => xor(ctx.R, ctx.shapes(o.props.Objects))) };
  },
});

const JOIN_MODES = ['Connect', 'Embed', 'Cutout'];
defineType('part.join', {
  wb: 'part', icon: 'partConnect', ko: '벽 잇기', en: 'Join', base: 'Join', placement: false,
  tipKo: '벽이 있는 모양(관, 상자)을 잇기·끼우기·구멍 내기로 합칩니다.', tipEn: 'Joins walled shapes (pipes, boxes): connect, embed or cut out.',
  props: [
    P('Base', 'link', null, L('기준', 'Base', 'Join')),
    P('Tool', 'link', null, L('도구', 'Tool', 'Join')),
    P('Mode', 'enum', 'Connect', L('방식', 'Mode', 'Join', { options: JOIN_MODES, optionLabels: lab({ Connect: ['잇기', 'Connect'], Embed: ['끼우기', 'Embed'], Cutout: ['구멍 내기', 'Cutout'] }), task: true })),
  ],
  children: (o) => [o.props.Base, o.props.Tool].filter(Boolean), hides: (o) => [o.props.Base, o.props.Tool].filter(Boolean),
  build: (o, ctx) => ({ shape: run(() => joinShapes(ctx.R, o.props.Mode, ctx.shape(o.props.Base), ctx.shape(o.props.Tool))) }),
});

// ───────────────────────── compounds: explode, filter

defineType('part.subShape', {
  wb: 'part', icon: 'partExplode', ko: '묶음 조각', en: 'Compound piece', base: 'Piece', placement: false,
  props: [P('Base', 'link', null, L('묶음', 'Base', 'Compound')), P('Index', 'int', 1, L('번호', 'Index', 'Compound', { min: 1 }))],
  build: (o, ctx) => {
    const pieces = explode(ctx.R, ctx.shape(o.props.Base));
    const s = pieces[o.props.Index - 1];
    if (!s) throw codeError('badValue', `piece ${o.props.Index}`);
    return { shape: s };
  },
});

const FILTER_BY = ['Volume', 'Area', 'Length', 'Count', 'Kind'];
const SHAPE_KINDS = ['solid', 'shell', 'face', 'wire', 'edge', 'vertex'];
const KIND_LABELS = lab({ solid: ['입체', 'Solid'], shell: ['껍질', 'Shell'], face: ['면', 'Face'], wire: ['와이어', 'Wire'], edge: ['모서리', 'Edge'], vertex: ['꼭짓점', 'Vertex'] });
defineType('part.compoundFilter', {
  wb: 'part', icon: 'partCompoundFilter', ko: '묶음 거르기', en: 'Compound filter', base: 'CompoundFilter', placement: false,
  tipKo: '묶음의 조각 중 부피·넓이·길이·개수·종류 조건에 맞는 것만 남깁니다.', tipEn: 'Keeps the pieces of a compound that pass a volume, area, length, count or kind test.',
  props: [
    P('Base', 'link', null, L('묶음', 'Base', 'Filter')),
    P('FilterBy', 'enum', 'Volume', L('기준', 'Filter by', 'Filter', { options: FILTER_BY, optionLabels: lab({ Volume: ['부피', 'Volume'], Area: ['넓이', 'Area'], Length: ['길이', 'Length'], Count: ['앞에서 개수', 'First pieces'], Kind: ['종류', 'Kind'] }), task: true })),
    P('Minimum', 'float', 0, L('최소', 'Minimum', 'Filter')),
    P('Maximum', 'float', 1e12, L('최대', 'Maximum', 'Filter')),
    P('Count', 'int', 1, L('개수', 'Count', 'Filter', { min: 1 })),
    P('Kind', 'enum', 'solid', L('종류', 'Kind', 'Filter', { options: SHAPE_KINDS, optionLabels: KIND_LABELS })),
    P('Invert', 'bool', false, L('반대로 거르기', 'Invert', 'Filter')),
  ],
  children: (o) => [o.props.Base].filter(Boolean), hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    return { shape: run(() => compoundFilter(ctx.R, ctx.shape(p.Base), { by: p.FilterBy, min: p.Minimum, max: p.Maximum, count: p.Count, kind: p.Kind, invert: p.Invert })) };
  },
});

// ───────────────────────── shape builder, convert to solid, cross sections

const BUILD_MODES = ['Edge', 'Wire', 'Face', 'Shell', 'Solid'];
defineType('part.shapeBuilder', {
  wb: 'part', icon: 'partShapeBuilder', ko: '모양 만들기', en: 'Shape builder', base: 'ShapeBuilder', placement: false,
  tipKo: '점·모서리·면에서 모서리·와이어·면·껍질·입체를 만듭니다.', tipEn: 'Builds an edge, wire, face, shell or solid from points, edges or faces.',
  props: [
    P('Mode', 'enum', 'Face', L('만들 것', 'Build', 'Shape builder', { options: BUILD_MODES, optionLabels: lab({ Edge: ['모서리', 'Edge'], Wire: ['와이어', 'Wire'], Face: ['면', 'Face'], Shell: ['껍질', 'Shell'], Solid: ['입체', 'Solid'] }), task: true })),
    P('Inputs', 'linkList', [], L('재료', 'Inputs', 'Shape builder')),
    P('Elements', 'linkSub', null, L('고른 요소', 'Picked elements', 'Shape builder')),
    P('Point1', 'vector', [0, 0, 0], L('시작점', 'Start point', 'Shape builder')),
    P('Point2', 'vector', [10, 0, 0], L('끝점', 'End point', 'Shape builder')),
  ],
  children: (o) => o.props.Inputs,
  build: (o, ctx) => {
    const p = o.props;
    const inputs = [...ctx.shapes(p.Inputs), ...ctx.subShapes(p.Elements)];
    const points = p.Mode === 'Edge' && !inputs.length ? [p.Point1, p.Point2] : [];
    if (!inputs.length && !points.length) throw codeError('missingInput');
    return { shape: run(() => buildShape(ctx.R, p.Mode, inputs, { points })) };
  },
});

defineType('part.convertToSolid', {
  wb: 'part', icon: 'partToSolid', ko: '입체로 바꾸기', en: 'Convert to solid', base: 'Solid', placement: false,
  tipKo: '닫힌 껍질이나 면들(메시에서 만든 모양 등)을 입체로 바꿉니다.', tipEn: 'Turns a closed shell or faces (a shape made from a mesh) into a solid.',
  props: [P('Source', 'link', null, L('원본', 'Source', 'Solid'))],
  children: (o) => [o.props.Source].filter(Boolean), hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => ({ shape: run(() => convertToSolid(ctx.R, ctx.shape(o.props.Source))) }),
});

defineType('part.crossSections', {
  wb: 'part', icon: 'partCrossSections', ko: '여러 단면', en: 'Cross-sections', base: 'CrossSections', placement: false,
  tipKo: '모양을 같은 간격의 평행한 평면들로 잘라 단면 선을 만듭니다.', tipEn: 'Cuts a shape with evenly spaced parallel planes into section outlines.',
  props: [
    P('Base', 'link', null, L('모양', 'Base', 'Cross sections')),
    P('Normal', 'vector', [0, 0, 1], L('평면 법선', 'Plane normal', 'Cross sections')),
    P('Start', 'length', 0, L('첫 평면 위치', 'First plane at', 'Cross sections')),
    P('Step', 'length', 5, L('간격', 'Spacing', 'Cross sections', { min: 1e-6 })),
    P('Count', 'int', 3, L('개수', 'Count', 'Cross sections', { min: 1, max: 1000, task: true })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    return { shape: run(() => crossSections(ctx.R, ctx.shape(p.Base), { normal: p.Normal, start: p.Start, step: p.Step, count: p.Count })) };
  },
});

// ───────────────────────── defeaturing, projection on surface (the full kernel)

defineType('part.defeaturing', {
  wb: 'part', icon: 'partDefeaturing', ko: '형상 단순화 (특징 제거)', en: 'Defeaturing', base: 'Defeatured', placement: false,
  tipKo: '고른 면(구멍·모깎기·돌기)을 지우고 그 자리를 주변 면으로 메웁니다.', tipEn: 'Removes the picked faces (holes, fillets, bosses) and heals the gap with the faces around.',
  props: [P('Faces', 'linkSub', null, L('지울 면', 'Faces to remove', 'Defeaturing'))],
  children: (o) => [o.props.Faces?.obj].filter(Boolean), hides: (o) => [o.props.Faces?.obj].filter(Boolean),
  build: async (o, ctx) => {
    const link = o.props.Faces;
    if (!link?.obj || !link.subs?.length) throw codeError('noFace');
    const faces = ctx.subShapes(link);
    try { return { shape: await defeature(ctx.R, ctx.shape(link.obj), faces) }; } catch (error) { throw codeError('kernel', error.message); }
  },
});

defineType('part.projectionOnSurface', {
  wb: 'part', icon: 'partProjectSurface', ko: '곡면에 투영', en: 'Projection on surface', base: 'Projection', placement: false,
  tipKo: '선이나 모서리를 모양의 면에 수직으로 투영해 면 위의 선을 만듭니다.', tipEn: 'Projects curves onto the faces of a shape along the surface normals.',
  props: [
    P('Target', 'link', null, L('투영 받을 모양', 'Target', 'Projection')),
    P('Curves', 'linkList', [], L('투영할 선', 'Curves', 'Projection')),
    P('MaxDistance', 'length', 0, L('최대 거리 (0: 제한 없음)', 'Maximum distance (0: no limit)', 'Projection', { min: 0 })),
  ],
  children: (o) => [o.props.Target, ...o.props.Curves].filter(Boolean),
  build: async (o, ctx) => {
    if (!o.props.Curves.length) throw codeError('missingInput');
    try { return { shape: await projectOnSurface(ctx.R, ctx.shape(o.props.Target), ctx.shapes(o.props.Curves), { maxDistance: o.props.MaxDistance }) }; } catch (error) { throw codeError('kernel', error.message); }
  },
});

// ───────────────────────── measuring

const vec = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
/** A measured reference: a picked element or a whole object's shape. */
function refShape(ctx, link) {
  if (!link?.obj) throw codeError('missingInput');
  if (link.subs?.length) { const [s] = ctx.subShapes({ obj: link.obj, subs: [link.subs[0]] }); if (!s) throw codeError('badReference', link.subs[0]); return s; }
  return ctx.shape(link.obj);
}
const fmt = (v) => (Math.round(v * 1000) / 1000).toString();

defineType('part.measureLinear', {
  wb: 'part', icon: 'partMeasureLinear', ko: '길이 측정', en: 'Measure linear', base: 'Measurement', placement: false,
  props: [
    P('Ref1', 'linkSub', null, L('첫 요소', 'First element', 'Measure')),
    P('Ref2', 'linkSub', null, L('둘째 요소', 'Second element', 'Measure')),
    P('ShowDelta', 'bool', false, L('X·Y·Z 성분 보이기', 'Show X, Y, Z components', 'Measure')),
    P('TextSize', 'length', 3, L('글자 크기', 'Text size', 'Measure', { min: 0.01 })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const a = refShape(ctx, p.Ref1);
    if (!p.Ref2?.obj) {
      // One element: an edge's length, a face's area, a point's position.
      const k = kindOf(a);
      let text; let value;
      if (k === 'edge' || k === 'wire') { value = ctx.R.measureShapeLinearProperties(a).length; text = fmt(value); }
      else if (k === 'vertex') { const q = ctx.R.getOC().BRep_Tool.Pnt(a.wrapped); value = 0; text = `(${fmt(q.X())}, ${fmt(q.Y())}, ${fmt(q.Z())})`; }
      else { value = ctx.R.measureShapeSurfaceProperties(a).area; text = `${fmt(value)}²`; }
      const [lo, hi] = a.boundingBox.bounds;
      const at = lo.map((v, i) => (v + hi[i]) / 2);
      return { measure: { kind: k, value }, labels: [{ at, text, size: p.TextSize, align: 'center' }], points: [at] };
    }
    const b = refShape(ctx, p.Ref2);
    const d = distanceBetween(ctx.R, a, b);
    const at = d.a.map((v, i) => (v + d.b[i]) / 2);
    const lines = [{ points: [d.a, d.b], color: '#d4282f', width: 2 }];
    const labels = [{ at, text: fmt(d.distance), size: p.TextSize, align: 'center' }];
    const delta = d.b.map((v, i) => v - d.a[i]);
    if (p.ShowDelta) {
      const c1 = [d.b[0], d.a[1], d.a[2]]; const c2 = [d.b[0], d.b[1], d.a[2]];
      lines.push({ points: [d.a, c1], color: '#d4282f', width: 1 }, { points: [c1, c2], color: '#2f9e44', width: 1 }, { points: [c2, d.b], color: '#1c7ed6', width: 1 });
      labels.push({ at: c1.map((v, i) => (v + d.a[i]) / 2), text: `X ${fmt(delta[0])}`, size: p.TextSize * 0.8, align: 'center' });
      labels.push({ at: c2.map((v, i) => (v + c1[i]) / 2), text: `Y ${fmt(delta[1])}`, size: p.TextSize * 0.8, align: 'center' });
      labels.push({ at: d.b.map((v, i) => (v + c2[i]) / 2), text: `Z ${fmt(delta[2])}`, size: p.TextSize * 0.8, align: 'center' });
    }
    return { measure: { kind: 'distance', value: d.distance, delta, from: d.a, to: d.b }, lines, labels, points: [d.a, d.b] };
  },
});

defineType('part.measureAngular', {
  wb: 'part', icon: 'partMeasureAngular', ko: '각도 측정', en: 'Measure angular', base: 'Measurement', placement: false,
  props: [
    P('Ref1', 'linkSub', null, L('첫 요소 (직선 모서리·평면)', 'First element (straight edge, plane)', 'Measure')),
    P('Ref2', 'linkSub', null, L('둘째 요소', 'Second element', 'Measure')),
    P('TextSize', 'length', 3, L('글자 크기', 'Text size', 'Measure', { min: 0.01 })),
  ],
  build: (o, ctx) => {
    const a = refShape(ctx, o.props.Ref1); const b = refShape(ctx, o.props.Ref2);
    const angle = run(() => angleBetween(ctx.R, a, b));
    const ca = vec(a.center ?? a.pointAt?.(0.5) ?? [0, 0, 0]); const cb = vec(b.center ?? b.pointAt?.(0.5) ?? [0, 0, 0]);
    const at = ca.map((v, i) => (v + cb[i]) / 2);
    return { measure: { kind: 'angle', value: angle }, lines: [{ points: [ca, at, cb], color: '#d4282f', width: 1.5 }], labels: [{ at, text: `${fmt(angle)}°`, size: o.props.TextSize, align: 'center' }] };
  },
});

// ───────────────────────── attachment of the Part primitives

export const ATTACHABLE_PART_TYPES = ['part.box', 'part.cylinder', 'part.sphere', 'part.cone', 'part.torus', 'part.tube', 'part.prism', 'part.wedge', 'part.ellipsoid',
  'part.plane', 'part.regularPolygon', 'part.circle', 'part.ellipse', 'part.line', 'part.point', 'part.helix', 'part.spiral', 'part.feature'];
for (const id of ATTACHABLE_PART_TYPES) {
  const def = addProps(id,
    P('MapMode', 'enum', 'Deactivated', L('부착 방식', 'Map mode', 'Attachment', { options: ATTACH_MODES, optionLabels: attachModeLabels() })),
    P('Support', 'linkSub', null, L('부착 대상', 'Support', 'Attachment')),
    P('AttachmentOffset', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('부착 오프셋', 'Attachment offset', 'Attachment')));
  if (!def || def.attachWrapped) continue;
  const own = def.build;
  def.attachWrapped = true;
  // Attached: the mode's frame (plus the offset) replaces the placement while the shape is made.
  def.build = (o, ctx) => {
    const mode = o.props.MapMode;
    if (!mode || mode === 'Deactivated' || !o.props.Support?.obj) return own(o, ctx);
    const placement = attachedPlacementOf(ctx, mode, refsFromLinkSub(o.props.Support), o.props.AttachmentOffset);
    const moved = { ...o, props: { ...o.props, Placement: placement } };
    return own(moved, { ...ctx, obj: moved });
  };
}

// ───────────────────────── commands

const sel = (app) => app.selectedObjects();
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n));
const subsOf = (app, kind) => app.selection().filter((s) => new RegExp(`^${kind}\\d+$`).test(s.sub ?? ''));

createCommand('part.booleanFragments', 'part.booleanFragments', { needs: (app) => selShapes(app).length >= 2, from: (app) => ({ Objects: selShapes(app) }), hide: (p) => p.Objects, task: false });
createCommand('part.slice', 'part.slice', { needs: (app) => selShapes(app).length >= 2, from: (app) => { const [a, ...t] = selShapes(app); return { Base: a, Tools: t }; }, hide: (p) => [p.Base, ...p.Tools], task: false });
createCommand('part.xor', 'part.xor', { needs: (app) => selShapes(app).length >= 2, from: (app) => ({ Objects: selShapes(app) }), hide: (p) => p.Objects, task: false });
for (const [mode, icon, ko, en, tipKo, tipEn] of [
  ['Connect', 'partConnect', '잇기', 'Connect', '벽이 있는 두 모양을 속이 통하게 이어 붙입니다.', 'Joins two walled shapes so that their insides connect.'],
  ['Embed', 'partEmbed', '끼우기', 'Embed', '둘째 모양을 첫 모양에 끼웁니다(첫 모양에 자리를 내고 합침).', 'Sets the second shape into the first (a seat is cut, then both are joined).'],
  ['Cutout', 'partCutout', '구멍 내기', 'Cutout', '둘째 모양 자리만큼 첫 모양에 구멍을 냅니다(관 속까지).', 'Cuts the room of the second shape out of the first, bore included.'],
]) {
  createCommand(`part.${mode.toLowerCase()}`, 'part.join', { icon, ko, en, tipKo, tipEn, needs: (app) => selShapes(app).length === 2, from: (app) => { const [a, b] = selShapes(app); return { Base: a, Tool: b, Mode: mode }; }, hide: (p) => [p.Base, p.Tool], task: false });
}
createCommand('part.compoundFilter', 'part.compoundFilter', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Base: selShapes(app)[0] }) });
createCommand('part.shapeBuilder', 'part.shapeBuilder', { from: (app) => { const l = app.selectionLink(''); return { Inputs: l ? [] : selShapes(app), Elements: l }; } });
createCommand('part.convertToSolid', 'part.convertToSolid', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Source: selShapes(app)[0] }), task: false });
createCommand('part.crossSections', 'part.crossSections', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Base: selShapes(app)[0] }) });
createCommand('part.defeaturing', 'part.defeaturing', { needs: (app) => subsOf(app, 'Face').length >= 1, from: (app) => ({ Faces: app.selectionLink('Face') }), task: false });
createCommand('part.projectionOnSurface', 'part.projectionOnSurface', { needs: (app) => selShapes(app).length >= 2, from: (app) => { const [t, ...c] = selShapes(app); return { Target: t, Curves: c }; } });
createCommand('part.measureLinear', 'part.measureLinear', {
  needs: (app) => app.selection().length >= 1,
  from: (app) => { const s = app.selection(); const link = (x) => (x ? { obj: x.obj, subs: x.sub ? [x.sub] : [] } : null); return { Ref1: link(s[0]), Ref2: link(s[1]) }; },
  task: false,
});
createCommand('part.measureAngular', 'part.measureAngular', {
  needs: (app) => app.selection().filter((s) => /^(Edge|Face)\d+$/.test(s.sub ?? '')).length === 2,
  from: (app) => { const [a, b] = app.selection().filter((s) => /^(Edge|Face)\d+$/.test(s.sub ?? '')); return { Ref1: { obj: a.obj, subs: [a.sub] }, Ref2: { obj: b.obj, subs: [b.sub] } }; },
  task: false,
});

const MEASURES = ['part.measureLinear', 'part.measureAngular'];
const measures = (app) => (app.doc()?.list() ?? []).filter((o) => MEASURES.includes(o.type));
defineCommand('part.measureClearAll', {
  icon: 'partMeasureClear', ko: '측정 모두 지우기', en: 'Clear all measurements', tipKo: '문서의 길이·각도 측정을 모두 지웁니다.', tipEn: 'Deletes every linear and angular measurement of the document.',
  enabled: (app) => measures(app).length > 0,
  run: (app) => { const d = app.doc(); app.transact('part.measureClearAll', () => d.removeObjects(measures(app).map((o) => o.name))); },
});
defineCommand('part.measureToggleAll', {
  icon: 'partMeasureToggle', ko: '측정 보이기/숨기기', en: 'Toggle all measurements', tipKo: '모든 측정을 한꺼번에 보이거나 숨깁니다.', tipEn: 'Shows or hides all measurements at once.',
  enabled: (app) => measures(app).length > 0,
  run: (app) => { const d = app.doc(); const list = measures(app); const show = list.some((o) => o.view?.Visibility === false); app.transact('part.measureToggleAll', () => { for (const o of list) d.setView(o.name, 'Visibility', show); }); },
});
defineCommand('part.measureToggleDelta', {
  icon: 'partMeasureDelta', ko: '측정 성분 보이기', en: 'Toggle delta measurements', tipKo: '길이 측정에 X·Y·Z 성분 선을 보이거나 숨깁니다.', tipEn: 'Shows or hides the X, Y, Z components of the linear measurements.',
  enabled: (app) => measures(app).some((o) => o.type === 'part.measureLinear'),
  run: (app) => { const d = app.doc(); const list = measures(app).filter((o) => o.type === 'part.measureLinear'); const on = !list.every((o) => o.props.ShowDelta); app.transact('part.measureToggleDelta', () => { for (const o of list) d.setProp(o.name, 'ShowDelta', on); }); },
});

/** Explode compound: one piece object per child of the selected compound. */
defineCommand('part.explodeCompound', {
  icon: 'partExplode', ko: '묶음 풀기', en: 'Explode compound', tipKo: '선택한 묶음을 조각마다 하나씩 따로 된 객체로 풉니다.', tipEn: 'Splits the selected compound into one object per piece.',
  enabled: (app) => selShapes(app).length === 1,
  run: async (app) => {
    const base = selShapes(app)[0];
    const R = await app.kernel();
    const n = explode(R, app.result(base).shape.clone()).length;
    const made = [];
    app.transact('part.explodeCompound', () => {
      const d = app.doc();
      for (let i = 1; i <= n; i++) made.push(d.addObject('part.subShape', { props: { Base: base, Index: i }, label: `${d.get(base).label}.${i}` }).name);
      d.setView(base, 'Visibility', false);
    });
    await app.recompute();
    app.select(made.map((obj) => ({ obj })));
    return made;
  },
});

/** Slice apart: the slice exploded into separate pieces. */
defineCommand('part.sliceApart', {
  icon: 'partSliceApart', ko: '잘라 나누기', en: 'Slice apart', tipKo: '첫 모양을 나머지로 잘라 조각마다 따로 된 객체를 만듭니다.', tipEn: 'Cuts the first shape with the others into separate piece objects.',
  enabled: (app) => selShapes(app).length >= 2,
  run: async (app) => {
    const [base, ...tools] = selShapes(app);
    let sliceName = null;
    app.transact('part.sliceApart', () => {
      const d = app.doc();
      sliceName = d.addObject('part.slice', { props: { Base: base, Tools: tools, Mode: 'Split' } }).name;
      for (const n of [base, ...tools]) d.setView(n, 'Visibility', false);
    });
    await app.recompute();
    app.select([{ obj: sliceName }]);
    return app.run('part.explodeCompound');
  },
});

/** A frozen copy (BREP) of a shape as a new object. */
async function copyAsShape(app, label, shape) {
  const R = await app.kernel();
  let name = null;
  app.transact('part.copy', () => { name = app.doc().addObject('part.feature', { label, props: { Brep: brepText(R, shape), Source: label } }).name; });
  await app.recompute();
  return name;
}
defineCommand('part.transformedCopy', {
  icon: 'partTransformedCopy', ko: '변환 복사', en: 'Transformed copy', tipKo: '선택한 모양을 놓인 자리(위치·회전)까지 굳혀 새 객체로 복사합니다.', tipEn: 'Copies the selected shapes with their placement applied into new objects.',
  enabled: (app) => selShapes(app).length >= 1,
  run: async (app) => {
    const made = [];
    for (const n of selShapes(app)) made.push(await copyAsShape(app, `${app.doc().get(n).label} (transformed)`, app.result(n).shape.clone()));
    app.select(made.map((obj) => ({ obj })));
    return made;
  },
});
defineCommand('part.elementCopy', {
  icon: 'partElementCopy', ko: '요소 복사', en: 'Element copy', tipKo: '선택한 면·모서리·꼭짓점만 떼어 새 객체로 복사합니다.', tipEn: 'Copies the selected faces, edges or vertices into a new object.',
  enabled: (app) => app.selection().some((s) => s.sub),
  run: async (app) => {
    const R = await app.kernel();
    const picked = app.selection().filter((s) => s.sub).map((s) => subElement(app.result(s.obj).shape, s.sub)?.clone()).filter(Boolean);
    if (!picked.length) return null;
    const shape = picked.length === 1 ? picked[0] : R.makeCompound(picked);
    const name = await copyAsShape(app, app.selection().filter((s) => s.sub).map((s) => `${app.doc().get(s.obj).label}.${s.sub}`).join(' + '), shape);
    app.select([{ obj: name }]);
    return name;
  },
});

/** Geometry check with options (content, boolean check, skip volume) into the report. */
defineCommand('part.checkGeometry', {
  icon: 'partCheck', ko: '형상 검사', en: 'Check geometry', tipKo: '선택한 모양이 올바른지, 무엇으로 이뤄졌는지, 불리언에 쓸 수 있는지 검사합니다.', tipEn: 'Checks whether the selected shapes are valid, what they are made of and whether booleans can use them.',
  enabled: (app) => selShapes(app).length >= 1,
  run: async (app) => {
    const tr = (ko, en) => (app.language() === 'ko' ? ko : en);
    const v = await app.form({ ko: '형상 검사', en: 'Check geometry', icon: 'partCheck', fields: [
      { key: 'content', kind: 'bool', ko: '구성 보고 (입체·면·모서리 수, 열린 모서리)', en: 'Report the content (solids, faces, edges, free edges)', value: true },
      { key: 'bop', kind: 'bool', ko: '불리언 검사 (자기 교차 등)', en: 'Boolean check (self-intersections …)', value: false },
      { key: 'skipVolume', kind: 'bool', ko: '부피·넓이 계산 건너뛰기', en: 'Skip volume and area', value: false },
    ] });
    if (!v) return null;
    const R = await app.kernel();
    const out = [];
    for (const n of selShapes(app)) {
      const r = await checkShape(R, app.result(n).shape, v);
      out.push({ name: n, ...r });
      const parts = [`${app.doc().get(n).label}: ${r.valid && !r.issues.length ? tr('올바름', 'valid') : tr('문제 있음', 'problems')}`];
      if (r.counts) parts.push(Object.entries(r.counts).filter(([, c]) => c).map(([k, c]) => `${k} ${c}`).join(', '), `${tr('열린 모서리', 'free edges')} ${r.freeEdges}`);
      if (r.volume !== undefined) parts.push(`${tr('부피', 'volume')} ${fmt(r.volume)}`, `${tr('넓이', 'area')} ${fmt(r.area)}`);
      if (r.bop) parts.push(r.bop.ok ? tr('불리언 검사 통과', 'boolean check passed') : `${tr('불리언 검사 실패', 'boolean check failed')}: ${r.bop.faults.join(', ')}`);
      app.report(parts.join(' · '), r.valid && !r.issues.length ? 'log' : 'warning');
    }
    app.showReport?.();
    return out;
  },
});

/** Colour per face: the picked faces get a colour (kept in the view property FaceColors). */
defineCommand('part.colorPerFace', {
  icon: 'partFaceColors', ko: '면마다 색', en: 'Set colors per face', tipKo: '고른 면에 따로 색을 칠합니다(빈 색이면 원래 색으로).', tipEn: 'Gives the picked faces a colour of their own (empty: back to the object colour).',
  enabled: (app) => subsOf(app, 'Face').length >= 1,
  run: async (app) => {
    const faces = subsOf(app, 'Face');
    const v = await app.form({ ko: '면마다 색', en: 'Set colors per face', icon: 'partFaceColors', fields: [{ key: 'color', kind: 'color', ko: '색', en: 'Colour', value: '#d4282f' }, { key: 'clear', kind: 'bool', ko: '고른 면의 색 지우기', en: 'Clear the picked faces', value: false }] });
    if (!v) return null;
    const d = app.doc();
    app.transact('part.colorPerFace', () => {
      for (const f of faces) {
        const now = { ...(d.get(f.obj).view?.FaceColors ?? {}) };
        if (v.clear) delete now[f.sub]; else now[f.sub] = v.color;
        d.setView(f.obj, 'FaceColors', Object.keys(now).length ? now : null);
      }
    });
    app.syncScene?.();
    return faces.length;
  },
});

/** Attachment editor: attaches the selected object (sketch, datum, primitive) to the picked references. */
defineCommand('part.attachment', {
  icon: 'partAttachment', ko: '부착 편집', en: 'Attachment', tipKo: '선택한 객체를 고른 꼭짓점·모서리·면에 부착 방식으로 붙입니다.', tipEn: 'Attaches the selected object to the picked vertices, edges or faces by an attachment mode.',
  enabled: (app) => sel(app).some((n) => typeOf(app.doc()?.get(n)?.type)?.propMap?.has('MapMode')),
  run: async (app) => {
    const d = app.doc();
    const target = sel(app).find((n) => typeOf(d.get(n)?.type)?.propMap?.has('MapMode'));
    const refs = app.selection().filter((s) => s.obj !== target && s.sub);
    const def = typeOf(d.get(target).type);
    const modes = def.propMap.get('MapMode').options;
    const labels = attachModeLabels(modes);
    const v = await app.form({ ko: '부착 편집', en: 'Attachment', icon: 'partAttachment', fields: [
      { key: 'mode', kind: 'enum', ko: '부착 방식', en: 'Attachment mode', value: modes.includes('FlatFace') ? 'FlatFace' : modes[0], options: modes.map((m) => ({ value: m, ko: labels[m]?.ko ?? m, en: labels[m]?.en ?? m })) },
      { key: 'offset', kind: 'vector', ko: '오프셋 (위치)', en: 'Offset (position)', value: [0, 0, 0] },
    ] });
    if (!v) return null;
    const kind = def.propMap.get('Support').kind;
    const support = !refs.length ? (kind === 'linkSubList' ? [] : null)
      : kind === 'linkSubList' ? refs.map((r) => ({ obj: r.obj, subs: [r.sub] })) : { obj: refs[0].obj, subs: refs.filter((r) => r.obj === refs[0].obj).map((r) => r.sub) };
    app.transact('part.attachment', () => {
      d.setProp(target, 'MapMode', v.mode);
      d.setProp(target, 'Support', support);
      d.setProp(target, 'AttachmentOffset', { base: v.offset, axis: [0, 0, 1], angle: 0 });
    });
    await app.recompute();
    return target;
  },
});

/** Import and export options (STEP / IGES units, IGES as faces or solids, imported pieces merged). */
defineCommand('part.exportOptions', {
  icon: 'partFileOptions', ko: '가져오기·내보내기 설정', en: 'Import and export options', tipKo: 'STEP·IGES 단위와 방식, 가져올 때 하나로 합칠지를 정합니다.', tipEn: 'Sets the STEP and IGES units and mode, and whether imported pieces are merged.',
  enabled: () => true,
  run: async (app) => {
    const s = app.settings?.() ?? {};
    const ex = s.exportOptions ?? {}; const im = s.importOptions ?? {};
    const v = await app.form({ ko: '가져오기·내보내기 설정', en: 'Import and export options', icon: 'partFileOptions', fields: [
      { key: 'unit', kind: 'enum', ko: '내보낼 단위', en: 'Export unit', value: ex.unit ?? 'mm', options: [{ value: 'mm', ko: '밀리미터', en: 'Millimetre' }, { value: 'cm', ko: '센티미터', en: 'Centimetre' }, { value: 'm', ko: '미터', en: 'Metre' }, { value: 'in', ko: '인치', en: 'Inch' }] },
      { key: 'mode', kind: 'enum', ko: 'IGES 방식', en: 'IGES mode', value: ex.mode ?? 'brep', options: [{ value: 'brep', ko: '입체 (B-Rep)', en: 'Solids (B-Rep)' }, { value: 'faces', ko: '면만', en: 'Faces only' }] },
      { key: 'merge', kind: 'bool', ko: '가져온 조각을 하나로 합치기', en: 'Merge imported pieces into one', value: Boolean(im.merge) },
    ] });
    if (!v) return null;
    app.updateSettings?.({ exportOptions: { ...ex, unit: v.unit, mode: v.mode }, importOptions: { ...im, merge: v.merge } });
    return v;
  },
});

// ───────────────────────── toolbars and menus

extendWorkbench('part', {
  toolbars: [
    { id: 'part.parity', ko: '파트 더보기', en: 'More Part', items: [
      { flyout: ['part.booleanFragments', 'part.slice', 'part.sliceApart', 'part.xor', 'part.connect', 'part.embed', 'part.cutout', 'part.explodeCompound', 'part.compoundFilter'], icon: 'partFragments', ko: '분할·잇기·묶음', en: 'Split, join, compound' },
      { flyout: ['part.shapeBuilder', 'part.convertToSolid', 'part.crossSections', 'part.defeaturing', 'part.projectionOnSurface', 'part.transformedCopy', 'part.elementCopy', 'part.attachment', 'part.colorPerFace', 'part.exportOptions'], icon: 'partShapeBuilder', ko: '모양 도구', en: 'Shape tools' },
      { flyout: ['part.measureLinear', 'part.measureAngular', 'part.measureClearAll', 'part.measureToggleAll', 'part.measureToggleDelta'], icon: 'partMeasureLinear', ko: '측정', en: 'Measure' },
    ] },
  ],
  menu: [
    { sub: { ko: '분할 도구', en: 'Split', icon: 'partFragments', items: ['part.booleanFragments', 'part.slice', 'part.sliceApart', 'part.xor'] } },
    { sub: { ko: '벽 잇기', en: 'Join', icon: 'partConnect', items: ['part.connect', 'part.embed', 'part.cutout'] } },
    { sub: { ko: '묶음 도구', en: 'Compound tools', icon: 'partExplode', items: ['part.explodeCompound', 'part.compoundFilter'] } },
    'part.shapeBuilder', 'part.convertToSolid', 'part.crossSections', 'part.defeaturing', 'part.projectionOnSurface', 'part.transformedCopy', 'part.elementCopy', 'part.attachment', 'part.colorPerFace',
    { sub: { ko: '측정', en: 'Measure', icon: 'partMeasureLinear', items: ['part.measureLinear', 'part.measureAngular', 'part.measureClearAll', 'part.measureToggleAll', 'part.measureToggleDelta'] } },
    'part.exportOptions',
  ],
});

export const PART_PARITY_LOADED = true;
void refine;
