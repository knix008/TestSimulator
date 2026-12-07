// FEM post-processing objects: each takes a result object (fem.result) and draws something from its data — a clip
// by a plane or by a value, a cut plane, contour (iso) surfaces, arrows of a vector field, the warped shape, a line
// through the part with its values (and a chart), a probe point, a field computed from an expression, and a
// combination of several results. They work on the result's corner-node volume (cad/fem/post.js) — beams, shells,
// 2D faces and imported surfaces on their display mesh (cuts and iso-lines as coloured curves); recomputing never
// solves again.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { RESULT_TYPES, RESULT_NAMES, colorOf, formatValue, extent, sizeOf, addLegend, fieldOf, availableTypes, nodeCount, modeOf, resultTypeOptions } from './fem-results.js';
import { cutPlane, clipPlane, clipScalar, contours, contourLevels, probePoint, sampleLine, warp, glyphs, fieldCalc, checkExpression, lineChartSvg, isoCurve, lineCrossings, clipLineElements, probeMesh, sampleLineOnMesh } from '../cad/fem/post.js';
import { L } from './fem-types.js';

const RESULT_OPTIONS = { options: resultTypeOptions, openOptions: true, optionLabels: Object.fromEntries(RESULT_TYPES.map((t) => [t, { ko: RESULT_NAMES[t][0], en: RESULT_NAMES[t][1] }])) };
export const VECTOR_TYPES = ['Displacement', 'Mode shape', 'Electric field', 'Current density', 'Velocity', 'Magnetic flux density'];
const VECTOR_NAMES = { Displacement: ['변위', 'Displacement'], 'Mode shape': ['모드 형상', 'Mode shape'], 'Electric field': ['전기장', 'Electric field'], 'Current density': ['전류 밀도', 'Current density'], Velocity: ['유속', 'Velocity'], 'Magnetic flux density': ['자속 밀도', 'Magnetic flux density'] };
const VECTOR_OPTIONS = { options: VECTOR_TYPES, optionLabels: Object.fromEntries(VECTOR_TYPES.map((t) => [t, { ko: VECTOR_NAMES[t][0], en: VECTOR_NAMES[t][1] }])) };

// ───────────────────────── fields on the volume

/** The data of a post object's result (throws when there is none). */
export function sourceData(o, ctx) {
  let r = ctx.doc.get(o.props.Result);
  // A pipeline branch (fem-gaps.js) passes its own result on: follow branches (a few levels) to the result.
  for (let k = 0; k < 8 && r?.type === 'fem.postBranch'; k++) r = ctx.doc.get(r.props.Result);
  if (r?.type !== 'fem.result' || !r.props.Data?.nodes?.length) throw codeError('fem.noResult', o.props.Result ?? '');
  return r.props.Data;
}

/** The volume of a result (throws fem.noVolume for beams, shells, 2D and imported surfaces). */
export function volumeData(data) {
  if (!data?.volume?.tets?.length) throw codeError('fem.noVolume');
  return data.volume;
}

const meshCache = new WeakMap();
/**
 * What post objects work on: { kind: 'volume', vol } for solids, else { kind: 'mesh', mesh: { nodes, tris, lines } }
 * — the display mesh of beams, shells, 2D faces and imported surfaces (cached, so its search grid is built once).
 */
export function postMeshOf(data) {
  if (data?.volume?.tets?.length) return { kind: 'volume', vol: data.volume };
  if (!data?.nodes?.length || (!data.tris?.length && !data.lines?.length)) throw codeError('fem.noVolume');
  let m = meshCache.get(data);
  if (!m) { m = { kind: 'mesh', mesh: { nodes: data.nodes, tris: data.tris ?? [], lines: data.lines ?? [] } }; meshCache.set(data, m); }
  return m;
}

/** A scalar field on the post mesh's nodes (the volume's or the display's): { values, type, ko, en, unit }. */
export function postScalar(data, type, mode = 1, frame = 0) {
  if (postMeshOf(data).kind === 'volume') return volumeScalar(data, type, mode, frame);
  const f = fieldOf(data, type, mode, frame);
  if (!f.type) throw codeError('fem.noField', type);
  return f;
}

/** A vector field on the post mesh's nodes (3 per node) or null. */
export function postVector(data, name, mode = 1) {
  if (postMeshOf(data).kind === 'volume') return volumeVector(data, name, mode);
  if (name === 'Displacement') return data.disp ?? null;
  if (name === 'Mode shape') return data.modes?.length ? modeOf(data, mode).shape : null;
  return data.vectors?.[name] ?? data.vectors?.[`${name} vector`] ?? null;
}

const magnitude = (v) => { const n = v.length / 3, out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2]); return out; };
const component = (v, c) => { const n = v.length / 3, out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = v[3 * i + c]; return out; };

/** A scalar field on the volume nodes: { values, type, ko, en, unit }. */
export function volumeScalar(data, type, mode = 1, frame = 0) {
  const vol = volumeData(data);
  const types = availableTypes(data);
  const t = types.includes(type) ? type : types[0];
  const F = vol.fields;
  let values;
  if (t.startsWith('Displacement') && F.Displacement) values = t === 'Displacement' ? magnitude(F.Displacement.values) : component(F.Displacement.values, { 'Displacement X': 0, 'Displacement Y': 1, 'Displacement Z': 2 }[t]);
  else if ((t === 'Mode shape' || t === 'Buckling mode') && vol.modes) values = magnitude(vol.modes[Math.max(0, Math.min(vol.modes.length - 1, (Number(mode) || 1) - 1))]);
  else if (t === 'Temperature' && vol.frameT?.length && Number(frame) > 0) values = Float64Array.from(vol.frameT[Math.min(vol.frameT.length, Number(frame)) - 1]);
  else if (F[t]?.d === 1) values = Float64Array.from(F[t].values);
  else if (F[t]?.d === 3) values = magnitude(F[t].values);
  else if (t === 'Safety factor' && F['Safety factor']) values = Float64Array.from(F['Safety factor'].values, (x) => Math.min(x, 100));
  if (!values) throw codeError('fem.noField', t);
  if (t === 'Safety factor') values = values.map((x) => Math.min(x, 100));
  const [ko, en, unit] = RESULT_NAMES[t] ?? [t, t, ''];
  return { values, type: t, ko, en, unit };
}

/** A vector field on the volume nodes (3 per node) or null. */
export function volumeVector(data, name, mode = 1) {
  const vol = volumeData(data), F = vol.fields;
  if (name === 'Mode shape') return vol.modes ? vol.modes[Math.max(0, Math.min(vol.modes.length - 1, (Number(mode) || 1) - 1))] : null;
  for (const k of [`${name} vector`, name]) if (F[k]?.d === 3) return F[k].values;
  return null;
}

/** The fields probes and lines read: every scalar the result shows (vectors as magnitude). */
function probeFields(data, mode, frame) {
  const out = {};
  for (const t of availableTypes(data)) { try { out[t] = { d: 1, values: postScalar(data, t, mode, frame).values }; } catch { /* a field the volume does not keep */ } }
  return out;
}

// ───────────────────────── pictures

/** A coloured surface with a legend: { mesh, labels, info }. */
export function surfacePicture({ vertices, triangles, values }, { title = '', unit = '', legend = true, range = null, box = null } = {}) {
  const n = vertices.length / 3;
  const ex = n ? extent(values) : { lo: 0, hi: 0, iLo: 0, iHi: 0 };
  const lo = range ? range[0] : ex.lo, hi = range ? range[1] : ex.hi, span = hi - lo || 1;
  const out = { vertices: Array.from(vertices), triangles: Array.from(triangles), colorList: [], labels: [] };
  for (let i = 0; i < n; i++) out.colorList.push(...colorOf((values[i] - lo) / span));
  const B = box ?? sizeOf(vertices);
  if (legend && n) addLegend(out, { lo1: B.lo, hi1: B.hi, D: B.D }, lo, hi, unit ? ` ${unit}` : '', title);
  return { mesh: { vertices: out.vertices, triangles: out.triangles, colors: out.colorList }, labels: out.labels, info: { min: ex.lo, max: ex.hi, triangles: out.triangles.length / 3 } };
}

export const COMMON = (group) => [
  P('Result', 'link', null, L('결과', 'Result', group, { linkTypes: ['fem.result', 'fem.postBranch'], task: true })),
  P('ResultType', 'enum', 'von Mises stress', L('결과 종류', 'Result type', group, { ...RESULT_OPTIONS, task: true })),
  P('Mode', 'int', 1, L('모드 번호', 'Mode number', group, { min: 1, max: 12 })),
  P('Frame', 'int', 0, L('시간 단계 (과도, 0 = 마지막)', 'Time step (transient, 0 = last)', group, { min: 0, max: 2000 })),
  P('ShowLegend', 'bool', true, L('범례', 'Legend', group)),
];

const title = (f, ctx) => (ctx.language === 'ko' ? f.ko : f.en);
const modelBox = (data) => sizeOf(data.volume?.nodes ?? data.nodes);

export function postType(id, def) {
  defineType(id, { wb: 'fem', kind: 'mesh', placement: false, children: () => [], ...def });
}

/** A hex colour of an rgb triple in [0, 1]. */
const hexOf = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

/**
 * Coloured line segments (beams, cut and iso curves of shells and 2D faces) as line entries binned by colour:
 * segments 6 numbers each, values 2 each (both ends).
 */
function colouredSegments(segments, values, lo, hi, width = 3, bins = 24) {
  const span = hi - lo || 1, by = Array.from({ length: bins }, () => []);
  for (let i = 0; i < segments.length / 6; i++) {
    const v = (values[2 * i] + values[2 * i + 1]) / 2, b = Math.max(0, Math.min(bins - 1, Math.floor(((v - lo) / span) * bins)));
    for (let k = 0; k < 6; k++) by[b].push(segments[6 * i + k]);
  }
  return by.map((seg, b) => (seg.length ? { segments: seg, color: hexOf(colorOf((b + 0.5) / bins)), width } : null)).filter(Boolean);
}

/** Small coloured crosses at points (3 each) with a value each: line segments and their values. */
function crossesAt(points, values, size) {
  const seg = [], val = [];
  for (let i = 0; i < points.length / 3; i++) {
    const p = [points[3 * i], points[3 * i + 1], points[3 * i + 2]];
    for (let c = 0; c < 3; c++) { const a = [...p], b = [...p]; a[c] -= size; b[c] += size; seg.push(...a, ...b); val.push(values[i], values[i]); }
  }
  return { segments: seg, values: val };
}

/**
 * A picture of a surface (coloured triangles) and coloured segments with one legend: { mesh, lines, labels, info }.
 * Either part may be empty.
 */
function meshPicture({ surface = null, segments = null }, { title = '', unit = '', legend = true, range = null, box, width = 3 }) {
  const sv = surface?.values ?? [], gv = segments?.values ?? [];
  const all = [...sv, ...gv];
  const ex = all.length ? extent(all) : { lo: 0, hi: 0 };
  const lo = range ? range[0] : ex.lo, hi = range ? range[1] : ex.hi;
  const pic = surfacePicture({ vertices: surface?.vertices ?? [], triangles: surface?.triangles ?? [], values: sv }, { title, unit, legend: false, range: [lo, hi], box });
  const out = { vertices: pic.mesh.vertices, triangles: pic.mesh.triangles, colorList: pic.mesh.colors, labels: [] };
  if (legend && all.length) addLegend(out, { lo1: box.lo, hi1: box.hi, D: box.D }, lo, hi, unit ? ` ${unit}` : '', title);
  const lines = segments?.segments?.length ? colouredSegments(segments.segments, gv, lo, hi, width) : [];
  return { mesh: { vertices: out.vertices, triangles: out.triangles, colors: out.colorList }, lines, labels: out.labels, info: { min: ex.lo, max: ex.hi, triangles: (surface?.triangles?.length ?? 0) / 3, segments: (segments?.segments?.length ?? 0) / 6 } };
}

const surfaceOf = (m, values) => ({ vertices: m.nodes, triangles: m.tris, values });

postType('fem.postClip', {
  icon: 'femPostClip', ko: '평면으로 자르기', en: 'Clip by plane', base: 'PostClipFilter',
  props: [...COMMON('Clip'), P('Point', 'vector', [0, 0, 0], L('평면 위 점', 'Point on the plane', 'Clip', { task: true })), P('Normal', 'vector', [1, 0, 0], L('평면 법선 (이쪽을 지움)', 'Plane normal (this side goes)', 'Clip', { task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data), f = postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame);
    const pt = o.props.Point.map(Number), nv = o.props.Normal.map(Number);
    const opts = { title: title(f, ctx), unit: f.unit, legend: o.props.ShowLegend, box: modelBox(data) };
    if (pm.kind === 'volume') {
      const r = clipPlane(pm.vol, { nodes: pm.vol.nodes, tris: pm.vol.tris }, pt, nv, f.values, 1);
      if (!r.triangles.length) ctx.warn('fem: the plane leaves nothing');
      return surfacePicture(r, opts);
    }
    // Shells, 2D faces, beams: the triangles and line elements on the kept side (no cap: they have no inside).
    const t = planeSide(pm.mesh.nodes, pt, nv);
    const r = clipPlane({ nodes: pm.mesh.nodes, tets: [] }, { nodes: pm.mesh.nodes, tris: pm.mesh.tris }, pt, nv, f.values, 1);
    const seg = clipLineElements(pm.mesh.nodes, pm.mesh.lines, t, f.values);
    if (!r.triangles.length && !seg.segments.length) ctx.warn('fem: the plane leaves nothing');
    return meshPicture({ surface: r, segments: seg }, opts);
  },
});

/** −(x − point)·normal per node (≥ 0: the kept side of a clip). */
function planeSide(X, point, normal) {
  const l = Math.hypot(...normal) || 1, n = normal.map((v) => v / l), t = new Float64Array(X.length / 3);
  for (let i = 0; i < t.length; i++) t[i] = -((X[3 * i] - point[0]) * n[0] + (X[3 * i + 1] - point[1]) * n[1] + (X[3 * i + 2] - point[2]) * n[2]);
  return t;
}

postType('fem.postClipScalar', {
  icon: 'femPostClipScalar', ko: '값으로 자르기', en: 'Clip by value', base: 'PostClipScalar',
  props: [...COMMON('Clip'), P('Threshold', 'float', 0, L('경계 값', 'Threshold', 'Clip', { task: true })), P('KeepAbove', 'bool', true, L('경계 값보다 큰 곳을 남김', 'Keep values above', 'Clip', { task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data), f = postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame);
    const thr = Number(o.props.Threshold) || 0, above = o.props.KeepAbove !== false;
    const opts = { title: title(f, ctx), unit: f.unit, legend: o.props.ShowLegend, box: modelBox(data) };
    if (pm.kind === 'volume') {
      const r = clipScalar(pm.vol, { nodes: pm.vol.nodes, tris: pm.vol.tris }, f.values, thr, { above });
      if (!r.triangles.length) ctx.warn('fem: no region passes the threshold');
      return surfacePicture(r, opts);
    }
    const t = Float64Array.from(f.values, (v) => (above ? v - thr : thr - v));
    const r = clipScalar({ nodes: pm.mesh.nodes, tets: [] }, { nodes: pm.mesh.nodes, tris: pm.mesh.tris }, f.values, thr, { above });
    const seg = clipLineElements(pm.mesh.nodes, pm.mesh.lines, t, f.values);
    if (!r.triangles.length && !seg.segments.length) ctx.warn('fem: no region passes the threshold');
    return meshPicture({ surface: r, segments: seg }, opts);
  },
});

postType('fem.postCut', {
  icon: 'femPostCut', ko: '단면 보기', en: 'Cut plane', base: 'PostCutFilter',
  props: [...COMMON('Cut'), P('Point', 'vector', [0, 0, 0], L('평면 위 점', 'Point on the plane', 'Cut', { task: true })), P('Normal', 'vector', [1, 0, 0], L('평면 법선', 'Plane normal', 'Cut', { task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data), f = postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame);
    const pt = o.props.Point.map(Number), nv = o.props.Normal.map(Number), box = modelBox(data);
    const opts = { title: title(f, ctx), unit: f.unit, legend: o.props.ShowLegend, box };
    if (pm.kind === 'volume') {
      const r = cutPlane(pm.vol, pt, nv, f.values, 1);
      if (!r.triangles.length) ctx.warn('fem: the plane misses the part');
      const pic = surfacePicture(r, opts);
      pic.info.area = r.area;
      return pic;
    }
    // A plane through shells and 2D faces gives curves; through beams, points (marked by small crosses).
    const s = planeSide(pm.mesh.nodes, pt, nv);
    const c = isoCurve(pm.mesh.nodes, pm.mesh.tris, s, f.values, 1);
    const x = lineCrossings(pm.mesh.nodes, pm.mesh.lines, s, f.values, 1);
    const cr = crossesAt(x.points, x.values, 0.012 * box.D);
    if (!c.segments.length && !x.points.length) ctx.warn('fem: the plane misses the part');
    const pic = meshPicture({ segments: { segments: [...c.segments, ...cr.segments], values: [...c.values, ...cr.values] } }, opts);
    pic.info.length = c.length; pic.info.crossings = x.points.length / 3;
    return pic;
  },
});

postType('fem.postContours', {
  icon: 'femPostContours', ko: '등값면', en: 'Contour surfaces', base: 'PostContoursFilter',
  props: [...COMMON('Contours'), P('Levels', 'int', 6, L('등값면 수', 'Number of levels', 'Contours', { min: 1, max: 40, task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data), f = postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame);
    const levels = contourLevels(f.values, Math.max(1, Number(o.props.Levels) || 6));
    const ex = extent(f.values), box = modelBox(data);
    const opts = { title: title(f, ctx), unit: f.unit, legend: o.props.ShowLegend, range: [ex.lo, ex.hi], box };
    if (pm.kind === 'volume') {
      const V = [], T = [], C = [];
      for (const sf of contours(pm.vol, f.values, levels)) {
        const base = V.length / 3;
        for (const x of sf.vertices) V.push(x);
        for (const t of sf.triangles) T.push(base + t);
        for (let i = 0; i < sf.vertices.length / 3; i++) C.push(sf.level);
      }
      const pic = surfacePicture({ vertices: V, triangles: T, values: C }, opts);
      pic.info.levels = levels;
      return pic;
    }
    // Shells and 2D faces: iso-lines; beams: where each level is reached.
    const seg = [], val = [];
    for (const level of levels) {
      const s = Float64Array.from(f.values, (v) => v - level);
      const c = isoCurve(pm.mesh.nodes, pm.mesh.tris, s);
      for (const x of c.segments) seg.push(x);
      for (let i = 0; i < c.segments.length / 6; i++) val.push(level, level);
      const x = lineCrossings(pm.mesh.nodes, pm.mesh.lines, s);
      const cr = crossesAt(x.points, Array.from({ length: x.points.length / 3 }, () => level), 0.012 * box.D);
      seg.push(...cr.segments); val.push(...cr.values);
    }
    const pic = meshPicture({ segments: { segments: seg, values: val } }, opts);
    pic.info.levels = levels;
    return pic;
  },
});

postType('fem.postGlyph', {
  icon: 'femPostGlyph', ko: '벡터 화살표', en: 'Vector arrows', base: 'PostGlyphFilter',
  props: [
    P('Result', 'link', null, L('결과', 'Result', 'Arrows', { linkTypes: ['fem.result'], task: true })),
    P('Vector', 'enum', 'Displacement', L('벡터', 'Vector', 'Arrows', { ...VECTOR_OPTIONS, task: true })),
    P('Mode', 'int', 1, L('모드 번호', 'Mode number', 'Arrows', { min: 1, max: 12 })),
    P('MaxArrows', 'int', 400, L('최대 화살표 수', 'Maximum arrows', 'Arrows', { min: 1, max: 20000, task: true })),
    P('Length', 'length', 0, L('가장 긴 화살표 (0 = 자동)', 'Longest arrow (0 = automatic)', 'Arrows', { min: 0 })),
    P('Color', 'color', '#d0302a', L('색', 'Colour', 'Arrows')),
  ],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data);
    const v = postVector(data, o.props.Vector, o.props.Mode);
    if (!v) throw codeError('fem.noField', o.props.Vector);
    const pts = pm.kind === 'volume' ? pm.vol.nodes : pm.mesh.nodes;
    const seg = glyphs(pts, v, { max: Number(o.props.MaxArrows) || 400, length: Number(o.props.Length) > 0 ? Number(o.props.Length) : null });
    return { lines: [{ segments: Array.from(seg), color: o.props.Color ?? '#d0302a', width: 2 }], info: { arrows: seg.length / 18 } };
  },
});

postType('fem.postWarp', {
  icon: 'femPostWarp', ko: '변형 형상 (배율)', en: 'Warp by vector', base: 'PostWarpVectorFilter',
  props: [...COMMON('Warp'), P('Vector', 'enum', 'Displacement', L('벡터', 'Vector', 'Warp', { ...VECTOR_OPTIONS, task: true })), P('Scale', 'float', 1, L('배율', 'Scale', 'Warp', { task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data), f = postScalar(data, o.props.ResultType, o.props.Mode, o.props.Frame);
    const v = postVector(data, o.props.Vector, o.props.Mode);
    if (!v) throw codeError('fem.noField', o.props.Vector);
    const k = Number(o.props.Scale) || 0;
    const ttl = `${title(f, ctx)} (×${formatValue(k)})`;
    if (pm.kind === 'volume') return surfacePicture({ vertices: warp(pm.vol.nodes, v, k), triangles: pm.vol.tris, values: f.values }, { title: ttl, unit: f.unit, legend: o.props.ShowLegend });
    const P2 = warp(pm.mesh.nodes, v, k), L2 = pm.mesh.lines, seg = [], val = [];
    for (let i = 0; i + 1 < L2.length; i += 2) { const a = L2[i], b = L2[i + 1]; seg.push(P2[3 * a], P2[3 * a + 1], P2[3 * a + 2], P2[3 * b], P2[3 * b + 1], P2[3 * b + 2]); val.push(f.values[a], f.values[b]); }
    return meshPicture({ surface: { vertices: P2, triangles: pm.mesh.tris, values: f.values }, segments: { segments: seg, values: val } }, { title: ttl, unit: f.unit, legend: o.props.ShowLegend, box: sizeOf(P2) });
  },
});

/** The values along a line post: { s, points, series: [{ name, x, y }], field }. */
export function lineValues(data, props, language = 'en') {
  const pm = postMeshOf(data);
  const f = postScalar(data, props.ResultType, props.Mode, props.Frame);
  const a = props.Start.map(Number), b = props.End.map(Number), n = Math.max(2, Number(props.Samples) || 41), fields = { v: { d: 1, values: f.values } };
  const r = pm.kind === 'volume' ? sampleLine(pm.vol, a, b, n, fields) : sampleLineOnMesh(pm.mesh, a, b, n, fields);
  return { s: Array.from(r.s), points: Array.from(r.points), field: f, series: [{ name: language === 'ko' ? f.ko : f.en, x: Array.from(r.s), y: r.values.v }] };
}

/** The chart of a line post as SVG. */
export function lineChart(data, props, language = 'en') {
  const ko = language === 'ko', v = lineValues(data, props, language);
  return lineChartSvg({ title: ko ? `${v.field.ko} — 선을 따라` : `${v.field.en} along the line`, xLabel: ko ? '거리 (mm)' : 'Distance (mm)', yLabel: `${ko ? v.field.ko : v.field.en}${v.field.unit ? ` (${v.field.unit})` : ''}`, series: v.series });
}

/** The values along a line as CSV. */
export function lineCsv(data, props) {
  const v = lineValues(data, props);
  const rows = [`distance,x,y,z,${v.field.type.toLowerCase().replace(/\s+/g, '_')}`];
  v.s.forEach((s, i) => rows.push([s, v.points[3 * i], v.points[3 * i + 1], v.points[3 * i + 2], v.series[0].y[i] ?? ''].map((x) => (typeof x === 'number' ? String(Number(x.toPrecision(7))) : x)).join(',')));
  return rows.join('\r\n');
}

postType('fem.postLine', {
  icon: 'femPostLine', ko: '선을 따른 값', en: 'Data along a line', base: 'PostDataAlongLine',
  props: [...COMMON('Line'), P('Start', 'vector', [0, 0, 0], L('시작점', 'Start point', 'Line', { task: true })), P('End', 'vector', [100, 0, 0], L('끝점', 'End point', 'Line', { task: true })), P('Samples', 'int', 41, L('점 수', 'Samples', 'Line', { min: 2, max: 2000, task: true }))],
  build: (o, ctx) => {
    const data = sourceData(o, ctx);
    const v = lineValues(data, o.props, ctx.language);
    const ys = v.series[0].y.filter((x) => x != null);
    const D = modelBox(data).D, size = 0.025 * D;
    const a = o.props.Start.map(Number), b = o.props.End.map(Number);
    const labels = [];
    if (ys.length) {
      const ex = extent(ys), unit = v.field.unit ? ` ${v.field.unit}` : '';
      labels.push({ at: b, text: `${ctx.language === 'ko' ? '최소' : 'min'} ${formatValue(ex.lo)} · ${ctx.language === 'ko' ? '최대' : 'max'} ${formatValue(ex.hi)}${unit}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#5a2ab0' });
    } else ctx.warn('fem: the line misses the part');
    const pts = []; for (let i = 0; i < v.points.length; i += 3) pts.push([v.points[i], v.points[i + 1], v.points[i + 2]]);
    return { lines: [{ points: [a, b], color: '#5a2ab0', width: 3 }], points: pts, labels, info: { samples: v.s.length, inside: ys.length } };
  },
});

postType('fem.postProbe', {
  icon: 'femPostProbe', ko: '점 값 읽기', en: 'Probe point', base: 'PostProbe',
  props: [
    P('Result', 'link', null, L('결과', 'Result', 'Probe', { linkTypes: ['fem.result'], task: true })),
    P('Point', 'vector', [0, 0, 0], L('점', 'Point', 'Probe', { task: true })),
    P('Mode', 'int', 1, L('모드 번호', 'Mode number', 'Probe', { min: 1, max: 12 })),
    P('Frame', 'int', 0, L('시간 단계 (과도, 0 = 마지막)', 'Time step (transient, 0 = last)', 'Probe', { min: 0, max: 2000 })),
    P('Values', 'text', '', L('읽은 값', 'Values', 'Probe', { readOnly: true })),
  ],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), pm = postMeshOf(data);
    const p = o.props.Point.map(Number), fields = probeFields(data, o.props.Mode, o.props.Frame);
    const r = pm.kind === 'volume' ? probePoint(pm.vol, p, fields) : probeMesh(pm.mesh, p, fields);
    const D = modelBox(data).D, size = 0.025 * D, ko = ctx.language === 'ko';
    if (!r) { ctx.warn('fem: the point is outside the part'); return { points: [p], labels: [{ at: p, text: ko ? '부품 밖' : 'outside the part', size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#808080' }] }; }
    const lines = Object.entries(r.values).map(([k, v]) => `${ko ? RESULT_NAMES[k]?.[0] ?? k : RESULT_NAMES[k]?.[1] ?? k} ${formatValue(v)}${RESULT_NAMES[k]?.[2] ? ` ${RESULT_NAMES[k][2]}` : ''}`);
    return { points: [p], labels: lines.slice(0, 6).map((text, i) => ({ at: [p[0], p[1], p[2] - i * size * 1.4], text: i ? text : `● ${text}`, size, xDir: [1, 0, 0], normal: [0, -1, 0], color: '#0a6a5a' })), info: { values: r.values, text: lines.join('\n') } };
  },
});

/** The variables an expression may use over a result's display nodes: { name: Float64Array }. */
export function expressionVariables(data, mode = 1, frame = 0) {
  const n = nodeCount(data), vars = { x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n) };
  for (let i = 0; i < n; i++) { vars.x[i] = data.nodes[3 * i]; vars.y[i] = data.nodes[3 * i + 1]; vars.z[i] = data.nodes[3 * i + 2]; }
  const short = { 'von Mises stress': 'vm', 'Max principal stress': 'p1', 'Min principal stress': 'p3', 'Safety factor': 'fos', Temperature: 'T', 'Displacement X': 'ux', 'Displacement Y': 'uy', 'Displacement Z': 'uz', Displacement: 'u', 'Mode shape': 'mode', 'Buckling mode': 'mode' };
  for (const t of availableTypes(data)) vars[short[t] ?? t.toLowerCase().replace(/[^a-z0-9]+/g, '_')] = fieldOf(data, t, mode, frame).values;
  return vars;
}

postType('fem.postCalc', {
  icon: 'femPostCalc', ko: '수식 결과', en: 'Field calculator', base: 'PostCalculator',
  props: [
    P('Result', 'link', null, L('결과', 'Result', 'Calculator', { linkTypes: ['fem.result'], task: true })),
    P('Expression', 'string', 'vm / 2', L('수식 (vm, p1, p3, fos, T, ux, uy, uz, u, x, y, z …)', 'Expression (vm, p1, p3, fos, T, ux, uy, uz, u, x, y, z …)', 'Calculator', { task: true })),
    P('Unit', 'string', '', L('단위', 'Unit', 'Calculator')),
    P('Mode', 'int', 1, L('모드 번호', 'Mode number', 'Calculator', { min: 1, max: 12 })),
    P('ShowLegend', 'bool', true, L('범례', 'Legend', 'Calculator')),
  ],
  build: (o, ctx) => {
    const data = sourceData(o, ctx), vars = expressionVariables(data, o.props.Mode);
    const err = checkExpression(o.props.Expression, Object.keys(vars));
    if (err) throw codeError('fem.badExpression', err);
    const values = fieldCalc(o.props.Expression, vars);
    return surfacePicture({ vertices: data.nodes, triangles: data.tris ?? [], values }, { title: o.props.Expression, unit: o.props.Unit, legend: o.props.ShowLegend });
  },
});

export const COMBINE_METHODS = ['Linear', 'Envelope max', 'Envelope min', 'SRSS'];

/** Combines a field of several results with the same mesh: linear (Σ fᵢ·vᵢ), the max / min envelope or √Σ(fᵢ·vᵢ)². */
export function combineResults(list, factors, method, type) {
  if (!list.length) throw codeError('fem.noResult');
  const n = nodeCount(list[0]);
  if (list.some((d) => nodeCount(d) !== n)) throw codeError('fem.meshMismatch');
  const out = new Float64Array(n);
  if (method === 'Envelope max') out.fill(-Infinity); else if (method === 'Envelope min') out.fill(Infinity);
  list.forEach((d, k) => {
    const f = Number(factors?.[k] ?? 1), v = fieldOf(d, type).values;
    for (let i = 0; i < n; i++) {
      const x = f * v[i];
      if (method === 'Envelope max') out[i] = Math.max(out[i], x);
      else if (method === 'Envelope min') out[i] = Math.min(out[i], x);
      else if (method === 'SRSS') out[i] += x * x;
      else out[i] += x;
    }
  });
  if (method === 'SRSS') for (let i = 0; i < n; i++) out[i] = Math.sqrt(out[i]);
  return out;
}

defineType('fem.resultCombination', {
  wb: 'fem', kind: 'mesh', placement: false, children: () => [],
  icon: 'femResultCombine', ko: '결과 조합', en: 'Result combination', base: 'ResultCombination',
  props: [
    P('Results', 'linkList', [], L('결과들 (같은 메시)', 'Results (same mesh)', 'Combination', { linkTypes: ['fem.result'], task: true })),
    P('Factors', 'floatList', [], L('계수 (비우면 1)', 'Factors (empty: 1)', 'Combination', { task: true })),
    P('Method', 'enum', 'Linear', L('조합 방법', 'Method', 'Combination', { options: COMBINE_METHODS, task: true })),
    P('ResultType', 'enum', 'Displacement', L('결과 종류', 'Result type', 'Combination', { ...RESULT_OPTIONS, task: true })),
    P('ShowLegend', 'bool', true, L('범례', 'Legend', 'Combination')),
  ],
  build: (o, ctx) => {
    const list = (o.props.Results ?? []).map((n) => ctx.doc.get(n)?.props.Data).filter((d) => d?.nodes?.length);
    if (!list.length) throw codeError('fem.noResult');
    const values = combineResults(list, o.props.Factors, o.props.Method, o.props.ResultType);
    const f = fieldOf(list[0], o.props.ResultType);
    const ko = ctx.language === 'ko';
    return surfacePicture({ vertices: list[0].nodes, triangles: list[0].tris ?? [], values }, { title: `${ko ? f.ko : f.en} (${o.props.Method})`, unit: f.unit, legend: o.props.ShowLegend });
  },
});

export { modeOf };
