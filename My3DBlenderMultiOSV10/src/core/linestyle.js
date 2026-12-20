// Line sets and line styles: which lines of the view map are drawn, how they are joined, cut and ordered, and everything that shapes, colours
// and widens them along the way. Angles are in degrees, lengths along a line in pixels, distances in the scene's units.
import { blendColors, BLEND_TYPES, rampAt } from './nodes-shade.js';
import { curveAt } from './nodes-comp.js';
import { curveLine } from './curvemap.js';
import { hsvToRgb, rgbToHsv } from './nodes.js';
import { v3 } from './mesh.js';
import { NATURE } from './viewmap.js';
import { AlongNature, Follower, LineEngine, Noise, Sketchy, StrokeVertex, angleAt, between, creaseAngle, dist2, faceOf, measure, normalAt, resampled, seeded, tangentAt } from './strokes.js';

const RAD = Math.PI / 180;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, t) => a + (b - a) * t;

// ───────────────────────────────────────────── settings

export const EDGE_TYPES = ['SILHOUETTE', 'BORDER', 'CREASE', 'EDGE_MARK', 'CONTOUR', 'EXTERNAL_CONTOUR', 'MATERIAL_BOUNDARY', 'SUGGESTIVE_CONTOUR', 'RIDGE_VALLEY'];
export const VALUE_BLENDS = ['MIX', 'ADD', 'SUBTRACT', 'MULTIPLY', 'DIVIDE', 'DIFFERENCE', 'MINIMUM', 'MAXIMUM'];
export const MATERIAL_ATTRIBUTES = ['LINE', 'LINE_R', 'LINE_G', 'LINE_B', 'LINE_A', 'DIFF', 'DIFF_R', 'DIFF_G', 'DIFF_B', 'SPEC', 'SPEC_R', 'SPEC_G', 'SPEC_B', 'SPEC_HARD', 'ALPHA'];
export const SORT_KEYS = ['DISTANCE_FROM_CAMERA', '2D_LENGTH', 'PROJECTED_X', 'PROJECTED_Y'];
export const INTEGRATIONS = ['MEAN', 'MIN', 'MAX', 'FIRST', 'LAST'];

const ramp = () => ({ stops: [{ pos: 0, color: [0, 0, 0], alpha: 1 }, { pos: 1, color: [1, 1, 1], alpha: 1 }], interpolation: 'LINEAR', color_mode: 'RGB' });
const mapping = { mapping: 'LINEAR', invert: false, curve: '0,0 1,1' };
const range = { rangeMin: 0, rangeMax: 10000 };
/** What each modifier along a stroke has to go by, whatever it changes. */
const BY = {
  ALONG_STROKE: {}, DISTANCE_FROM_CAMERA: range, DISTANCE_FROM_OBJECT: { target: null, ...range }, MATERIAL: { attribute: 'LINE' }, TANGENT: {},
  NOISE: { amplitude: 10, period: 10, seed: 512 }, CREASE_ANGLE: { angleMin: 0, angleMax: 180 }, CURVATURE_3D: { curvatureMin: 0, curvatureMax: 0.5 },
};
const each = (f) => Object.fromEntries(Object.entries(BY).map(([k, v]) => [k, { ...f(k), ...v }]));
export const STYLE_MODIFIERS = {
  color: each((k) => ({ blend: 'MIX', influence: 1, ...(k === 'MATERIAL' ? { useRamp: false } : {}), ramp: null })),
  alpha: { ...each(() => ({ blend: 'MIX', influence: 1, ...mapping })), MATERIAL: { blend: 'MIX', influence: 1, ...mapping, attribute: 'LINE_A' } },
  thickness: {
    ...each((k) => ({ blend: 'MIX', influence: 1, ...(k === 'NOISE' ? { asymmetric: true } : mapping), ...(k === 'NOISE' ? {} : ['ALONG_STROKE', 'DISTANCE_FROM_CAMERA', 'DISTANCE_FROM_OBJECT', 'MATERIAL'].includes(k) ? { min: 0, max: 1 } : { min: 1, max: 10 }) })),
    CALLIGRAPHY: { blend: 'MIX', influence: 1, orientation: 60, min: 1, max: 10 },
  },
  geometry: {
    SAMPLING: { sampling: 10 }, BEZIER_CURVE: { error: 10 }, SINUS_DISPLACEMENT: { wavelength: 20, amplitude: 5, phase: 0 },
    SPATIAL_NOISE: { amplitude: 5, scale: 20, octaves: 4, smooth: true, pureRandom: true },
    PERLIN_NOISE_1D: { frequency: 10, amplitude: 10, octaves: 4, angle: 45, seed: 0 }, PERLIN_NOISE_2D: { frequency: 10, amplitude: 10, octaves: 4, angle: 45, seed: 0 },
    BACKBONE_STRETCHER: { length: 10 }, TIP_REMOVER: { length: 10 }, POLYGONIZATION: { error: 10 }, GUIDING_LINES: { offset: 0 },
    BLUEPRINT: { shape: 'CIRCLES', rounds: 1, length: 10, randomRadius: 3, randomCenter: 5, randomBackbone: 5 },
    '2D_OFFSET': { start: 0, end: 0, x: 0, y: 0 }, '2D_TRANSFORM': { pivot: 'CENTER', scaleX: 1, scaleY: 1, angle: 0, pivotU: 0.5, pivotX: 0, pivotY: 0 },
    SIMPLIFICATION: { tolerance: 0.1 },
  },
};
for (const k of ['DISTANCE_FROM_CAMERA', 'DISTANCE_FROM_OBJECT']) STYLE_MODIFIERS.thickness[k].rangeMax = 1000;

export const createStyleModifier = (kind, type) => { const d = STYLE_MODIFIERS[kind]?.[type]; if (!d) throw new Error(`No ${kind} modifier ${type}`); return { type, show: true, ...structuredClone(d), ...('ramp' in d ? { ramp: ramp() } : {}) }; };

export const defaultLineStyle = (name = 'LineStyle') => ({
  name, color: [0, 0, 0], alpha: 1, thickness: 3, thicknessPosition: 'CENTER', thicknessRatio: 0.5,
  useChaining: true, chaining: 'PLAIN', rounds: 3, sameObject: true,
  splitMaterial: false, useAngleMin: false, angleMin: 0, useAngleMax: false, angleMax: 0, useSplitLength: false, splitLength: 100,
  useSplitPattern: false, splitDash1: 0, splitGap1: 0, splitDash2: 0, splitGap2: 0, splitDash3: 0, splitGap3: 0,
  useLengthMin: false, lengthMin: 0, useLengthMax: false, lengthMax: 10000, useChainCount: false, chainCount: 10,
  useSorting: true, sortKey: 'DISTANCE_FROM_CAMERA', integration: 'MEAN', sortOrder: 'DEFAULT',
  caps: 'BUTT', useDashes: false, dash1: 0, gap1: 0, dash2: 0, gap2: 0, dash3: 0, gap3: 0,
  useNodes: false, nodes: null, textureSpacing: 1,
  colorModifiers: [], alphaModifiers: [], thicknessModifiers: [], geometryModifiers: [],
});

/** Everything a line set chooses by; its style says how the chosen lines look. */
export const defaultSelection = () => ({
  byVisibility: true, visibility: 'VISIBLE', qiStart: 0, qiEnd: 1,
  byEdgeTypes: true, negation: 'INCLUSIVE', combination: 'OR', types: ['SILHOUETTE', 'BORDER', 'CREASE'], exclude: [],
  byFaceMarks: false, faceMarkNegation: 'INCLUSIVE', faceMarkCondition: 'ONE',
  byCollection: false, collection: null, collectionNegation: 'INCLUSIVE', byImageBorder: false,
});

/** What the whole view map is made with. The crease angle is between the faces: 180 is flat. */
export const defaultViewMapSettings = () => ({ creaseAngle: 134.43, faceSmoothness: true, culling: false, suggestiveContours: false, ridgesValleys: false, materialBoundaries: false, sphereRadius: 1, krEpsilon: 0 });

// ───────────────────────────────────────────── which lines

const TYPE_TEST = {
  SILHOUETTE: (e) => e.nature & NATURE.SILHOUETTE, BORDER: (e) => e.nature & NATURE.BORDER, CREASE: (e) => e.nature & NATURE.CREASE, EDGE_MARK: (e) => e.nature & NATURE.EDGE_MARK,
  CONTOUR: (e) => e.contour, EXTERNAL_CONTOUR: (e) => e.externalContour, MATERIAL_BOUNDARY: (e) => e.nature & NATURE.MATERIAL_BOUNDARY,
  SUGGESTIVE_CONTOUR: (e) => e.nature & NATURE.SUGGESTIVE_CONTOUR, RIDGE_VALLEY: (e) => e.nature & (NATURE.RIDGE | NATURE.VALLEY),
};

/** The test a line set puts each view edge to. `members(collectionId)` gives the objects of a collection as a Set of ids. */
export function selectionTest(set, map, { members = () => new Set() } = {}) {
  // What lies wholly beside the picture can not be in it.
  const tests = [(e) => { const [lo, hi] = [[Infinity, Infinity], [-Infinity, -Infinity]]; for (const v of e.svertices) for (const k of [0, 1]) { lo[k] = Math.min(lo[k], v.p2[k]); hi[k] = Math.max(hi[k], v.p2[k]); } return lo[0] <= map.width && lo[1] <= map.height && hi[0] >= 0 && hi[1] >= 0; }];
  if (set.byVisibility) {
    const [lo, hi] = set.visibility === 'HIDDEN' ? [1, Infinity] : set.visibility === 'RANGE' ? [set.qiStart, set.qiEnd] : [0, 0];
    tests.push((e) => e.qi >= lo && e.qi <= hi);
  }
  if (set.byEdgeTypes) {
    const flags = [...(set.types ?? []).map((k) => { const not = set.exclude?.includes(k) ?? false; return (e) => Boolean(TYPE_TEST[k]?.(e)) !== not; })];
    if (flags.length) {
      const any = set.combination === 'AND' ? (e) => flags.every((f) => f(e)) : (e) => flags.some((f) => f(e));
      tests.push(set.negation === 'EXCLUSIVE' ? (e) => !any(e) : any);
    }
  }
  if (set.byFaceMarks) {
    const how = set.faceMarkCondition === 'BOTH' ? 'every' : 'some';
    const marked = (e) => e.fedges.some((f) => [...new Set([f.left, f.right])].filter((t) => t >= 0)[how]((t) => map.tris[t].mark));
    tests.push(set.faceMarkNegation === 'EXCLUSIVE' ? (e) => !marked(e) : marked);
  }
  if (set.byCollection && set.collection) {
    const ids = members(set.collection);
    const within = (e) => ids.has(e.shape.owner?.id) || ids.has(e.shape.object?.id);
    tests.push(set.collectionNegation === 'EXCLUSIVE' ? (e) => !within(e) : within);
  }
  if (set.byImageBorder) tests.push((e) => e.fedges.some((f) => reaches(f.a.p2, f.b.p2, map.width, map.height)));
  return (e) => tests.every((t) => t(e));
}

/** Whether a segment has a part inside the picture. */
function reaches([ax, ay], [bx, by], w, h) {
  let [lo, hi] = [0, 1];
  for (const [p, d, m] of [[ax, bx - ax, w], [ay, by - ay, h]]) {
    if (!d) { if (p < 0 || p > m) return false; continue; }
    const [s, t] = [-p / d, (m - p) / d];
    lo = Math.max(lo, Math.min(s, t));
    hi = Math.min(hi, Math.max(s, t));
  }
  return lo <= hi;
}

// ───────────────────────────────────────────── chains

const integrate = (how, values) => (how === 'MIN' ? Math.min(...values) : how === 'MAX' ? Math.max(...values) : how === 'FIRST' ? values[0] : how === 'LAST' ? values.at(-1) : values.reduce((a, b) => a + b, 0) / (values.length || 1));
export const sortValue = (chain, key, how) => {
  if (key === '2D_LENGTH') return chain.length;
  const at = key === 'PROJECTED_X' ? (v) => v.p2[0] : key === 'PROJECTED_Y' ? (v) => v.p2[1] : (v) => v3.len(v.p3);
  return integrate(how, chain.verts.map(at));
};
const pattern = (list) => { const out = []; for (let i = 0; i < list.length; i += 2) if (list[i] > 0 && list[i + 1] > 0) out.push(list[i], list[i + 1]); return out; };

/** Chains, cuts and orders the selected lines as a style says. */
export function chainLines(engine, style, map) {
  if (!style.useChaining) engine.chain(new Follower());
  else engine.chain(style.chaining === 'SKETCHY' ? new Sketchy(style.rounds, { sameObject: style.sameObject }) : new AlongNature({ sameObject: style.sameObject }));
  if (style.splitMaterial) engine.split((v, i) => { const [a, b] = [v[i].before, v[i].after].map((e) => faceOf(map, e)); return Boolean(a && b) && map.materialOf(a.index) !== map.materialOf(b.index); });
  if (style.useAngleMin || style.useAngleMax) engine.split((v, i) => { const a = angleAt(v, i); return (style.useAngleMin && a < style.angleMin * RAD) || (style.useAngleMax && a > style.angleMax * RAD); });
  if (style.useSplitLength && style.splitLength > 0) engine.split((v, i, from) => v[i].s - v[from].s >= style.splitLength, { sampling: 1 });
  if (style.useSplitPattern) {
    const steps = pattern([style.splitDash1, style.splitGap1, style.splitDash2, style.splitGap2, style.splitDash3, style.splitGap3]);
    if (steps.length) {
      const whole = steps.reduce((a, b) => a + b, 0);
      // Which step of the pattern the so many-th pixel along the line falls in: the even ones are drawn.
      const place = (s) => { let r = s % whole; let i = 0; while (r >= steps[i]) { r -= steps[i]; i = (i + 1) % steps.length; } return Math.floor(s / whole) * steps.length + i; };
      engine.split((v, i) => place(i) % 2 === 0 && place(i - 1) % 2 === 1, { stop: (v, i, from) => place(i) !== place(from), sampling: 1 });
    }
  }
  if (style.useLengthMin || style.useLengthMax) engine.chains = engine.chains.filter((c) => (!style.useLengthMin || c.length >= style.lengthMin) && (!style.useLengthMax || c.length <= style.lengthMax));
  if (style.useSorting) {
    const far = (style.sortKey === 'DISTANCE_FROM_CAMERA') !== (style.sortOrder === 'REVERSE');
    const value = new Map(engine.chains.map((c) => [c, sortValue(c, style.sortKey, style.integration)]));
    engine.sort((a, b) => (far ? value.get(a) > value.get(b) : value.get(a) < value.get(b)));
  }
  if (style.useChainCount) engine.chains.length = Math.min(engine.chains.length, style.chainCount);
  return engine;
}

// ───────────────────────────────────────────── along a stroke

const BLENDS = {
  MIX: (a, b) => b, ADD: (a, b) => a + b, SUBTRACT: (a, b) => a - b, MULTIPLY: (a, b) => a * b, DIVIDE: (a, b) => (b ? a / b : a), DIFFERENCE: (a, b) => Math.abs(a - b), MINIMUM: Math.min, MAXIMUM: Math.max,
};
/** Two values blended by a factor. The least and the greatest let the factor work on the second value. */
export const blendValues = (mode, a, b, t) => (mode === 'MINIMUM' ? Math.min(a, b * t) : mode === 'MAXIMUM' ? Math.max(a, b * t) : mode === 'DIVIDE' && !b ? a : lerp(a, BLENDS[mode](a, b), t));

const within = (x, lo, hi) => (hi === lo ? (x > hi ? 1 : 0) : clamp01((x - lo) / (hi - lo)));
const surface = (m) => ({ LINE: m?.lineColor ?? [0, 0, 0], LINE_A: m?.lineAlpha ?? 1, DIFF: m?.baseColor ?? [0.8, 0.8, 0.8], SPEC: (m?.specularTint ?? [1, 1, 1]).map((x) => x * (m?.specular ?? 0.5)), SPEC_HARD: 1 - (m?.roughness ?? 0.5), ALPHA: m?.alpha ?? 1 });
const lum = (c) => 0.35 * c[0] + 0.45 * c[1] + 0.2 * c[2];
/** A material's colour or value by name: single channels as *_R, *_G and *_B, a whole colour as its brightness unless asked for as a colour. */
export function materialValue(m, name, color = false) {
  const s = surface(m);
  const whole = s[name];
  if (whole !== undefined) return Array.isArray(whole) ? (color ? whole : lum(whole)) : color ? [whole, whole, whole] : whole;
  const c = s[name.slice(0, -2)]?.['RGB'.indexOf(name.at(-1))] ?? 0;
  return color ? [c, c, c] : c;
}

/** The material beside an edge; where two meet, the one of higher line priority. */
function materialBy(map, edge) {
  const [a, b] = [edge?.left ?? -1, edge?.right ?? -1].map((t) => (t >= 0 ? map.materialOf(t) : null));
  if (!edge || edge.left < 0) return b;
  return edge.right >= 0 && (b?.linePriority ?? 0) > (a?.linePriority ?? 0) ? b : a;
}

/** What a modifier goes by at each point of a stroke: values 0 … 1 (colours for a material's own), or null where there is nothing to say. */
function measureBy(mod, stroke, ctx, color) {
  const { verts } = stroke;
  const { map } = ctx;
  switch (mod.type) {
    case 'ALONG_STROKE': return verts.map((v) => v.u);
    case 'DISTANCE_FROM_CAMERA': return verts.map((v) => within(v3.len(v.p3), mod.rangeMin, mod.rangeMax));
    case 'DISTANCE_FROM_OBJECT': { const at = ctx.locate(mod.target); return at ? verts.map((v) => within(v3.dist(v.p3, at), mod.rangeMin, mod.rangeMax)) : null; }
    case 'TANGENT': return verts.map((v, i) => { const [a, b] = [verts[Math.max(0, i - 1)].p2, verts[Math.min(verts.length - 1, i + 1)].p2]; const t = [b[0] - a[0], b[1] - a[1]]; return 0.5 + Math.atan2(t[1], Math.abs(t[0])) / Math.PI; });
    case 'NOISE': {
      const noise = new Noise(mod.seed);
      const rand = seeded(mod.seed + 1)() * 100;
      const signed = verts.map((v) => noise.noise1((v.s + rand * mod.period) / (mod.period || 1)) * 4.5 * mod.amplitude);
      return ctx.signed ? signed : signed.map(Math.abs);
    }
    case 'CREASE_ANGLE': return verts.map((v) => { const a = v.edge && v.edge.nature & NATURE.CREASE ? creaseAngle(map, v.edge) : null; return a === null ? null : within(a / RAD, mod.angleMin, mod.angleMax); });
    case 'CURVATURE_3D': return verts.map((v) => { const c = curvatureAt(v); return within(c, mod.curvatureMin, mod.curvatureMax); });
    case 'MATERIAL': return verts.map((v) => { return materialValue(materialBy(map, v.edge), mod.attribute, color && !mod.useRamp); });
    default: return null;
  }
}
/** How strongly the surface bends at a point of a line, the larger of its two ways. */
export const curvatureAt = (v) => {
  const of = (s) => (s?.curv ? Math.max(Math.abs(s.curv.K1), Math.abs(s.curv.K2)) : 0);
  if (v.sv) return of(v.sv);
  return v.edge ? lerp(of(v.edge.a), of(v.edge.b), v.t) : 0;
};

const shaped = (mod, curve, x) => { let y = mod.invert ? 1 - x : x; if (curve) y = curve(clamp01(y)); return y; };
const curveOf = (mod) => (mod.mapping === 'CURVE' ? curveLine(mod.curve, curveAt) : null);
const helpers = { rgbToHsv, hsvToRgb };

function colorModifier(mod, stroke, ctx) {
  const by = measureBy(mod, stroke, ctx, true);
  if (!by) return;
  stroke.verts.forEach((v, i) => {
    if (by[i] === null) return;
    const c = Array.isArray(by[i]) ? by[i] : rampAt(mod.ramp, by[i], helpers).slice(0, 3);
    v.color = blendColors(mod.blend, v.color, c, mod.influence, helpers);
  });
}
function alphaModifier(mod, stroke, ctx) {
  const by = measureBy(mod, stroke, ctx, false);
  const curve = curveOf(mod);
  if (by) stroke.verts.forEach((v, i) => { if (by[i] !== null) v.alpha = blendValues(mod.blend, v.alpha, shaped(mod, curve, by[i]), mod.influence); });
}
/** A new width keeps the side the line lies on. */
function widen(v, style, outlined, width) {
  const [a, b] = !outlined || style.thicknessPosition === 'CENTER' ? [0.5, 0.5] : style.thicknessPosition === 'INSIDE' ? [0, 1] : style.thicknessPosition === 'OUTSIDE' ? [1, 0] : [style.thicknessRatio, 1 - style.thicknessRatio];
  v.thickness = [width * a, width * b];
}
const isOutline = (v) => Boolean(v.edge && v.edge.nature & (NATURE.SILHOUETTE | NATURE.BORDER));
function thicknessModifier(mod, stroke, ctx, style) {
  const { verts } = stroke;
  if (mod.type === 'NOISE' && mod.asymmetric) {
    const sides = [0, 7919].map((k) => measureBy({ ...mod, seed: mod.seed + k }, stroke, { ...ctx, signed: true }, false));
    verts.forEach((v, i) => { v.thickness = v.thickness.map((t, k) => Math.max(0, blendValues(mod.blend, t, mod.blend === 'MIX' ? t + sides[k][i] : sides[k][i], mod.influence))); });
    return;
  }
  let to;
  if (mod.type === 'CALLIGRAPHY') {
    const pen = [Math.cos(mod.orientation * RAD), Math.sin(mod.orientation * RAD)];
    to = verts.map((v, i) => { const n = normalAt(verts, i); return lerp(mod.min, mod.max, Math.abs(n[0] * pen[0] + n[1] * pen[1])); });
  } else {
    const by = measureBy(mod, stroke, { ...ctx, signed: true }, false);
    if (!by) return;
    const curve = curveOf(mod);
    to = mod.type === 'NOISE' ? by.map((x, i) => (mod.blend === 'MIX' ? 2 * x + verts[i].thickness[0] + verts[i].thickness[1] : 2 * x)) : by.map((x) => (x === null ? null : lerp(mod.min, mod.max, shaped(mod, curve, x))));
  }
  verts.forEach((v, i) => to[i] === null || widen(v, style, isOutline(v), Math.max(0, blendValues(mod.blend, v.thickness[0] + v.thickness[1], to[i], mod.influence))));
}

// ───────────────────────────────────────────── the shape of a stroke

const move = (v, d, k) => { v.p2 = [v.p2[0] + d[0] * k, v.p2[1] + d[1] * k]; };
const middle = (verts) => { const s = [0, 0]; for (const v of verts) { s[0] += v.p2[0]; s[1] += v.p2[1]; } return [s[0] / verts.length, s[1] / verts.length]; };
/** New points for a stroke along a line drawn anew; what they are made of comes from the old points at the same share of the way. */
export function redraw(stroke, points) {
  if (points.length < 2) return;
  const old = stroke.verts;
  const n = points.length;
  let k = 0;
  stroke.verts = points.map((p, i) => {
    const u = i / (n - 1);
    while (k < old.length - 2 && old[k + 1].u < u) k++;
    const [a, b] = [old[k], old[k + 1]];
    const v = between(a, b, b.u > a.u ? clamp01((u - a.u) / (b.u - a.u)) : 0);
    v.p2 = [p[0], p[1]];
    return v;
  });
  stroke.update();
}

/** The indices of a polyline worth keeping: none of the others is farther from the result than the error (Douglas and Peucker). */
export function keepPoints(points, error) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [p, q] = [points[a], points[b]];
    const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
    const l2 = dx * dx + dy * dy;
    let [best, far] = [-1, error];
    for (let i = a + 1; i < b; i++) {
      const t = l2 ? clamp01(((points[i][0] - p[0]) * dx + (points[i][1] - p[1]) * dy) / l2) : 0;
      const d = Math.hypot(points[i][0] - p[0] - dx * t, points[i][1] - p[1] - dy * t);
      if (d > far) { far = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return points.map((_, i) => i).filter((i) => keep[i]);
}

/** Cubic curves through a run of points, none of which lies farther off than the error: [[p0, p1, p2, p3], …]. */
export function fitCurves(points, error) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l]; };
  const at = (c, t) => { const s = 1 - t; return [0, 1].map((k) => s * s * s * c[0][k] + 3 * s * s * t * c[1][k] + 3 * s * t * t * c[2][k] + t * t * t * c[3][k]); };
  const out = [];
  const fit = (a, b, t1, t2, depth) => {
    const [p, q] = [points[a], points[b]];
    const span = Math.hypot(...sub(q, p));
    if (b - a === 1 || depth > 40) { const d = span / 3; out.push([p, [p[0] + t1[0] * d, p[1] + t1[1] * d], [q[0] + t2[0] * d, q[1] + t2[1] * d], q]); return; }
    let u = [0];
    for (let i = a + 1; i <= b; i++) u.push(u.at(-1) + Math.hypot(...sub(points[i], points[i - 1])));
    u = u.map((x) => x / (u.at(-1) || 1));
    let curve;
    let [worst, split] = [Infinity, (a + b) >> 1];
    for (let round = 0; round < 5; round++) {
      let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
      u.forEach((t, i) => {
        const s = 1 - t;
        const [b0, b1, b2, b3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
        const [A1, A2] = [[t1[0] * b1, t1[1] * b1], [t2[0] * b2, t2[1] * b2]];
        c00 += A1[0] * A1[0] + A1[1] * A1[1]; c01 += A1[0] * A2[0] + A1[1] * A2[1]; c11 += A2[0] * A2[0] + A2[1] * A2[1];
        const r = [0, 1].map((k) => points[a + i][k] - p[k] * (b0 + b1) - q[k] * (b2 + b3));
        x0 += A1[0] * r[0] + A1[1] * r[1]; x1 += A2[0] * r[0] + A2[1] * r[1];
      });
      const det = c00 * c11 - c01 * c01;
      let [l, m] = det ? [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det] : [0, 0];
      if (l < 1e-6 * span || m < 1e-6 * span) l = m = span / 3;
      curve = [p, [p[0] + t1[0] * l, p[1] + t1[1] * l], [q[0] + t2[0] * m, q[1] + t2[1] * m], q];
      worst = 0;
      u.forEach((t, i) => { const d = Math.hypot(...sub(at(curve, t), points[a + i])); if (i && i < u.length - 1 && d > worst) { worst = d; split = a + i; } });
      if (worst <= error) { out.push(curve); return; }
      if (worst > error * 4 + 4) break;
      // Each point moves to the nearest place on the curve, then the curve is tried again.
      const d1 = [0, 1, 2].map((i) => sub(curve[i + 1], curve[i]).map((x) => x * 3));
      const d2 = [0, 1].map((i) => sub(d1[i + 1], d1[i]).map((x) => x * 2));
      u = u.map((t, i) => {
        const s = 1 - t;
        const e = sub(at(curve, t), points[a + i]);
        const f = [0, 1].map((k) => s * s * d1[0][k] + 2 * s * t * d1[1][k] + t * t * d1[2][k]);
        const g = [0, 1].map((k) => s * d2[0][k] + t * d2[1][k]);
        const below = f[0] * f[0] + f[1] * f[1] + e[0] * g[0] + e[1] * g[1];
        return below ? clamp01(t - (e[0] * f[0] + e[1] * f[1]) / below) : t;
      });
    }
    const c = unit(sub(points[split - 1], points[split + 1]));
    fit(a, split, t1, c, depth + 1);
    fit(split, b, [-c[0], -c[1]], t2, depth + 1);
  };
  const n = points.length;
  if (n < 2) return out;
  fit(0, n - 1, unit(sub(points[1], points[0])), unit(sub(points[n - 2], points[n - 1])), 0);
  return out;
}

export const bezierPoint = (c, t) => { const s = 1 - t; return [0, 1].map((k) => s * s * s * c[0][k] + 3 * s * s * t * c[1][k] + 3 * s * t * t * c[2][k] + t * t * t * c[3][k]); };

/** A line made smoother step by step: its points move towards their neighbours and against the bend and its changes; its ends stay. */
const fades = (x, width) => (width > 0 ? Math.exp(-((x / width) ** 2)) : 1);
function bendAt(p, i) {
  if (!i || i === p.length - 1) return { k: 0, n: [0, 0] };
  const [a, b] = [dist2(p[i - 1], p[i]), dist2(p[i], p[i + 1])];
  const chord = dist2(p[i - 1], p[i + 1]);
  if (a < 1e-3 || b < 1e-3 || chord < 1e-6) return { k: 0, n: [0, 0] };
  const [u, w] = [[(p[i][0] - p[i - 1][0]) / a, (p[i][1] - p[i - 1][1]) / a], [(p[i + 1][0] - p[i][0]) / b, (p[i + 1][1] - p[i][1]) / b]];
  return { k: (Math.sign(u[0] * w[1] - u[1] * w[0]) * dist2(u, w)) / (a / 2 + b), n: [(p[i - 1][1] - p[i + 1][1]) / chord, (p[i + 1][0] - p[i - 1][0]) / chord] };
}
export function smoothStroke(s, { iterations, point, curvature, difference, anisoPoint, anisoNormal, anisoCurvature, factor }) {
  for (let r = 0; r < iterations; r++) {
    const p = s.verts.map((v) => v.p2);
    const n = p.length;
    const bends = p.map((_, i) => bendAt(p, i));
    // Point after point, each already seeing where the one before it went.
    for (let i = 1; i < n - 1; i++) {
      const [a, b, c] = [bends[i - 1], bends[i], bends[i + 1]];
      const still = Math.max(fades(dist2(p[i], p[i - 1]), anisoPoint), fades(dist2(p[i], p[i + 1]), anisoPoint));
      const push = curvature * b.k * Math.max(fades(dist2(a.n, b.n), anisoNormal), fades(dist2(c.n, b.n), anisoNormal))
        + difference * ((b.k - a.k) * fades(b.k - a.k, anisoCurvature) + (b.k - c.k) * fades(b.k - c.k, anisoCurvature));
      p[i] = [0, 1].map((k) => p[i][k] + factor * (point * still * (p[i - 1][k] + p[i + 1][k] - 2 * p[i][k]) + push * b.n[k]));
    }
    s.verts.forEach((v, i) => { v.p2 = p[i]; });
  }
  s.update();
}

/** The same for figures drawn over and over: points with a sign of whether the line goes on from them. */
function redrawRounds(stroke, points) { redraw(stroke, points); stroke.verts.forEach((v, i) => { v.visible = points[i][2] ?? true; }); }

/** The way a line takes across three of its points, turned to the left: sharp corners lean towards their longer side. */
const leftAt = (verts, i) => { const [a, b] = [verts[Math.max(0, i - 1)].p2, verts[Math.min(verts.length - 1, i + 1)].p2]; const l = dist2(a, b); return l > 1e-9 ? [(a[1] - b[1]) / l, (b[0] - a[0]) / l] : normalAt(verts, i); };
const lefts = (s) => s.verts.map((_, i) => leftAt(s.verts, i));

export const GEOMETRY = {
  SAMPLING: (s, m) => s.resample(m.sampling),
  BEZIER_CURVE: (s, m) => {
    const runs = fitCurves(s.verts.map((v) => v.p2), Math.sqrt(Math.max(0.0001, m.error)));
    const points = [];
    for (const c of runs) { for (let i = points.length ? 1 : 0; i <= 12; i++) points.push(bezierPoint(c, i / 12)); }
    redraw(s, points);
  },
  SINUS_DISPLACEMENT: (s, m) => { const n = lefts(s); s.verts.forEach((v, i) => move(v, n[i], Math.cos((v.s / (m.wavelength || 1)) * 2 * Math.PI + m.phase) * m.amplitude)); },
  SPATIAL_NOISE: (s, m, ctx) => {
    const noise = new Noise(m.pureRandom ? ctx.seed + s.id * 31 : 0);
    const n = lefts(s);
    s.verts.forEach((v, i) => {
      const [x, y] = [v.p2[0] + s.id * 10, v.p2[1] + s.id * 10];
      const f = 1 / (m.scale || 1);
      const k = m.smooth ? noise.turbulence2([x, y], f, 1, m.octaves) : noise.sum((a, b) => noise.noise2(Math.round(a), Math.round(b) + 0.5), [x, y], f, 1, m.octaves);
      move(v, n[i], k * 2.4 * m.amplitude);
    });
  },
  PERLIN_NOISE_1D: (s, m) => { const noise = new Noise(m.seed); const d = [Math.cos(m.angle * RAD), Math.sin(m.angle * RAD)]; s.verts.forEach((v) => move(v, d, noise.turbulence1(v.u, m.frequency, m.amplitude, m.octaves))); },
  PERLIN_NOISE_2D: (s, m) => { const noise = new Noise(m.seed); const d = [Math.cos(m.angle * RAD), Math.sin(m.angle * RAD)]; s.verts.forEach((v) => move(v, d, noise.turbulence2([v.p2[0] / 100, v.p2[1] / 100], m.frequency, m.amplitude, m.octaves))); },
  BACKBONE_STRETCHER: (s, m) => {
    const [a, b, y, z] = [s.verts[0], s.verts[1], s.verts.at(-2), s.verts.at(-1)];
    const [d, e] = [dist2(a.p2, b.p2) || 1, dist2(y.p2, z.p2) || 1];
    const [p, q] = [[(a.p2[0] - b.p2[0]) / d, (a.p2[1] - b.p2[1]) / d], [(z.p2[0] - y.p2[0]) / e, (z.p2[1] - y.p2[1]) / e]];
    move(a, p, m.length);
    move(z, q, m.length);
  },
  TIP_REMOVER: (s, m) => {
    const n = s.verts.length;
    const kept = s.verts.filter((v) => v.s >= m.length && v.s <= s.length - m.length);
    if (kept.length < 2 || kept.length === n) return;
    s.verts = kept;
    s.update()[m.even ? 'resampleEven' : 'resampleTo'](n);
  },
  POLYGONIZATION: (s, m) => {
    const points = s.verts.map((v) => v.p2);
    const corners = keepPoints(points, m.error);
    // Every point goes onto the side it belongs to, as far along as it was.
    for (let k = 0; k + 1 < corners.length; k++) {
      const [a, b] = [corners[k], corners[k + 1]];
      const [from, span] = [s.verts[a].s, s.verts[b].s - s.verts[a].s || 1];
      for (let i = a + 1; i < b; i++) { const t = (s.verts[i].s - from) / span; s.verts[i].p2 = [lerp(points[a][0], points[b][0], t), lerp(points[a][1], points[b][1], t)]; }
    }
  },
  GUIDING_LINES: (s, m) => {
    // One straight line from end to end; the offset moves it towards the stroke, by so many halves of its greatest distance from it: 1 is its middle.
    const [a, b] = [s.verts[0].p2, s.verts.at(-1).p2];
    const l = dist2(a, b);
    if (l < 1e-6) return;
    const d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const off = (p) => (p[1] - a[1]) * d[0] - (p[0] - a[0]) * d[1];
    const k = (m.offset / 2) * s.verts.reduce((m, v) => { const o = off(v.p2); return Math.abs(o) > Math.abs(m) ? o : m; }, 0);
    s.verts.forEach((v) => { const t = v.u * l; v.p2 = [a[0] + d[0] * t - d[1] * k, a[1] + d[1] * t + d[0] * k]; });
  },
  BLUEPRINT: (s, m, ctx) => {
    const rand = seeded(ctx.seed + s.id * 7 + 3);
    const some = (k) => (rand() * 2 - 1) * k;
    const xs = s.verts.map((v) => v.p2[0]);
    const ys = s.verts.map((v) => v.p2[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const n = Math.max(32, Math.floor(s.verts.length / m.rounds));
    const points = [];
    if (m.shape === 'SQUARES') {
      const l = m.length;
      const four = n >> 2;
      for (let r = 0; r < m.rounds; r++) {
        const j = () => some(m.randomBackbone);
        const sides = [[[x0 - l + j(), y0 + j()], [x1 + l + j(), y0 + j()]], [[x1 + j(), y0 - l + j()], [x1 + j(), y1 + l + j()]], [[x1 + l + j(), y1 + j()], [x0 - l + j(), y1 + j()]], [[x0 + j(), y1 + l + j()], [x0 + j(), y0 - l + j()]]];
        for (const [a, b] of sides) for (let i = 0; i < four; i++) { const t = i / (four - 1); points.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), i < four - 1]); }
      }
    } else {
      for (let r = 0; r < m.rounds; r++) {
        const k = some(m.randomRadius);
        const [cx, cy] = [(x0 + x1) / 2 + some(m.randomCenter), (y0 + y1) / 2 + some(m.randomCenter)];
        const [rx, ry] = m.shape === 'CIRCLES' ? [(x1 - x0 + y1 - y0) / 4, (x1 - x0 + y1 - y0) / 4] : [(x1 - x0) / 2, (y1 - y0) / 2];
        for (let i = r ? 1 : 0; i < n; i++) { const w = (2 * Math.PI * i) / (n - 1); points.push([cx + Math.max(0, rx + k) * Math.cos(w), cy + Math.max(0, ry + k) * Math.sin(w)]); }
      }
    }
    redrawRounds(s, points);
  },
  '2D_OFFSET': (s, m) => { const n = lefts(s); s.verts.forEach((v, i) => { const k = lerp(m.start, m.end, v.u); v.p2 = [v.p2[0] + n[i][0] * k + m.x, v.p2[1] + n[i][1] * k + m.y]; }); },
  '2D_TRANSFORM': (s, m) => {
    const { verts } = s;
    let c = [m.pivotX, m.pivotY];
    if (m.pivot === 'CENTER') c = middle(verts);
    else if (m.pivot === 'START') c = [...verts[0].p2];
    else if (m.pivot === 'END') c = [...verts.at(-1).p2];
    else if (m.pivot === 'PARAM') { const i = Math.max(0, verts.findIndex((v) => v.u >= m.pivotU) - 1); const [a, b] = [verts[i], verts[i + 1]]; const t = b.u > a.u ? (m.pivotU - a.u) / (b.u - a.u) : 0; c = [lerp(a.p2[0], b.p2[0], t), lerp(a.p2[1], b.p2[1], t)]; }
    const [cos, sin] = [Math.cos(m.angle * RAD), Math.sin(m.angle * RAD)];
    for (const v of verts) { const [x, y] = [(v.p2[0] - c[0]) * m.scaleX, (v.p2[1] - c[1]) * m.scaleY]; v.p2 = [c[0] + x * cos - y * sin, c[1] + x * sin + y * cos]; }
  },
  SIMPLIFICATION: (s, m) => { const keep = keepPoints(s.verts.map((v) => v.p2), m.tolerance); s.verts = keep.map((i) => s.verts[i]); },
};

/** Dashes: the gaps between them are not drawn. Points come where a dash begins and ends. */
export function dashStroke(stroke, list) {
  const steps = pattern(list);
  if (!steps.length) return;
  const out = [];
  let [i, left] = [0, steps[0]];
  const { verts } = stroke;
  for (let k = 0; k + 1 < verts.length; k++) {
    let a = verts[k];
    const b = verts[k + 1];
    const whole = b.s - a.s;
    const shown = a.visible;
    let done = 0;
    while (whole - done > left) {
      done += left;
      a = a === verts[k] ? a.clone() : a;
      a.visible = shown && i % 2 === 0;
      out.push(a);
      a = between(verts[k], b, done / whole);
      i = (i + 1) % steps.length;
      left = steps[i];
    }
    left -= whole - done;
    a = a === verts[k] ? a.clone() : a;
    a.visible = shown && i % 2 === 0;
    out.push(a);
  }
  out.push(verts.at(-1).clone());
  stroke.verts = out;
  stroke.update();
}

/** The shaders of a style, one after another. */
export function shadeStroke(stroke, style, ctx) {
  stroke.resample(10);
  for (const m of style.geometryModifiers ?? []) if (m.show !== false && stroke.verts.length > 1) { GEOMETRY[m.type]?.(stroke, m, ctx); stroke.update(); }
  for (const v of stroke.verts) { v.color = [...style.color]; v.alpha = style.alpha; widen(v, style, isOutline(v), style.thickness); }
  for (const m of style.colorModifiers ?? []) if (m.show !== false) colorModifier(m, stroke, ctx);
  for (const m of style.alphaModifiers ?? []) if (m.show !== false) alphaModifier(m, stroke, ctx);
  for (const m of style.thicknessModifiers ?? []) if (m.show !== false) thicknessModifier(m, stroke, ctx, style);
  if (ctx.before) ctx.before(stroke);
  stroke.caps = style.caps ?? 'BUTT';
  if (style.useDashes) dashStroke(stroke, [style.dash1, style.gap1, style.dash2, style.gap2, style.dash3, style.gap3]);
  if (style.useNodes && style.nodes) { stroke.nodes = style.nodes; stroke.spacing = style.textureSpacing ?? 1; }
}

/** The strokes of one line set. `ctx`: { map, locate(objectId) → a place in the camera's space, members(collectionId), seed }. */
export function lineSetStrokes(set, ctx) {
  const engine = new LineEngine(ctx.map);
  engine.select(selectionTest(set, ctx.map, ctx));
  chainLines(engine, set.style, ctx.map);
  engine.create(() => true, [(s) => shadeStroke(s, set.style, ctx)]);
  return engine.strokes;
}
export { measure, resampled, StrokeVertex, BLEND_TYPES };
