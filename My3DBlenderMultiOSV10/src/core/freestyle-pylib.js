// What style modules are made of: freestyle.functions, predicates, chainingiterators, shaders and utils. Values at a point are asked of an
// iterator that stands on it, values of a line of the line itself; shaders change a stroke's points and their look.
import { v3 } from './mesh.js';
import { Vector } from './pymath.js';
import { NATURE, rayHits, sightOf } from './viewmap.js';
import { AlongNature, Noise, Sketchy, Stroke, StrokeVertex, angleAt, dist2, inTurn, materialAt, normalAt, resampled, tangentAt } from './strokes.js';
import { GEOMETRY, keepPoints, materialValue, redraw, smoothStroke } from './linestyle.js';
import { paintStrokes } from './strokepaint.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const OUTLINE = NATURE.SILHOUETTE | NATURE.BORDER;

// ───────────────────────────────────────────── pictures of the lines

/** A field and its halvings: each level is the one before at half the size, blurred a little first. */
function pyramid(data, width, height, levels = 9) {
  const out = [{ data, width, height }];
  while (out.length < levels && (out.at(-1).width > 1 || out.at(-1).height > 1)) {
    const a = out.at(-1);
    const [w, h] = [Math.max(1, a.width >> 1), Math.max(1, a.height >> 1)];
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let [sum, weight] = [0, 0];
      for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) {
        const [px, py] = [x * 2 + i, y * 2 + j];
        if (px < 0 || py < 0 || px >= a.width || py >= a.height) continue;
        const k = (i === 0 || i === 1 ? 3 : 1) * (j === 0 || j === 1 ? 3 : 1);
        sum += k * a.data[py * a.width + px];
        weight += k;
      }
      b[y * w + x] = sum / weight;
    }
    out.push({ data: b, width: w, height: h });
  }
  return out;
}

/** The view map as pictures: every line, and the lines in each of four directions (east, north-east, north, north-west). Made when asked for. */
function mapPictures(map) {
  if (map.pictures) return map.pictures;
  const { width, height } = map;
  const fields = Array.from({ length: 5 }, () => new Float32Array(width * height));
  for (const ve of map.viewEdges) for (const e of ve.fedges) {
    const [a, b] = [e.a.p2, e.b.p2];
    const l = dist2(a, b);
    if (!l || l > 1e5) continue;
    const way = ((Math.atan2(b[1] - a[1], b[0] - a[0]) / Math.PI) * 4 + 8) % 4;
    const n = Math.max(1, Math.ceil(l * 2));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const [x, y] = [Math.floor(lerp(a[0], b[0], t)), Math.floor(height - lerp(a[1], b[1], t))];
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const i = y * width + x;
      fields[4][i] = 1;
      for (let d = 0; d < 4; d++) { const off = Math.min(Math.abs(way - d), 4 - Math.abs(way - d)); if (off < 1) fields[d][i] = Math.max(fields[d][i], 1 - off); }
    }
  }
  Object.defineProperty(map, 'pictures', { value: fields.map((f) => pyramid(f, width, height)), configurable: true });
  return map.pictures;
}
const readPicture = (map, which, level, p) => {
  const list = mapPictures(map)[which];
  const f = list[clamp(Math.round(level), 0, list.length - 1)];
  const k = f.width / map.width;
  const [x, y] = [Math.floor(p[0] * k), Math.floor((map.height - p[1]) * (f.height / map.height))];
  return x < 0 || y < 0 || x >= f.width || y >= f.height ? 0 : f.data[y * f.width + x];
};

/** How dark the strokes made so far are about a point, by a bell-shaped window. */
function densityAt(engine, p, sigma) {
  const { width, height } = engine.map;
  const c = (engine.canvas ??= { count: 0, target: { width, height, data: new Float32Array(width * height * 4) } });
  if (c.count > engine.strokes.length) { c.count = 0; c.target.data.fill(0); }
  if (c.count < engine.strokes.length) { paintStrokes(c.target, engine.strokes.slice(c.count)); c.count = engine.strokes.length; }
  const reach = Math.max(1, Math.ceil(sigma * 2));
  let [sum, weight] = [0, 0];
  const [cx, cy] = [Math.floor(p[0]), Math.floor(height - p[1])];
  for (let y = cy - reach; y <= cy + reach; y++) for (let x = cx - reach; x <= cx + reach; x++) {
    const k = Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sigma * sigma));
    weight += k;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const i = (y * width + x) * 4;
    const d = c.target.data;
    sum += k * (d[i + 3] - clamp(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2], 0, d[i + 3]));
  }
  return sum / weight;
}

/** How far the surfaces about a point are on the whole; a great number where there are none. */
function depthAbout(map, p, size) {
  const { view } = map;
  if (!map.sight) Object.defineProperty(map, 'sight', { value: sightOf(map.tris), configurable: true });
  let [sum, n] = [0, 0];
  const half = Math.max(1, size) / 2;
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const q = view.unproject(p[0] + (i / 2) * half, p[1] + (j / 2) * half, -1);
    const l = v3.len(q);
    let near = Infinity;
    rayHits(map.sight.positions, map.sight.bvh, view.ortho ? [q[0], q[1], 0] : [0, 0, 0], view.ortho ? [0, 0, -1] : v3.mul(q, 1 / l), 1e-3, Infinity, (_, t) => { near = Math.min(near, t); });
    if (near < Infinity) { sum += near; n++; }
  }
  return n ? sum / n : 1e10;
}

/** The distance to what lies behind an outline, as a share of the depth of the whole scene; 1 where nothing does. */
function gapAt(map, e) {
  const ve = e?.viewedge;
  if (!ve || !(ve.nature & OUTLINE)) return 0;
  if (!ve.occludee) return 1;
  const list = ve.fedges;
  const at = list.indexOf(e);
  let best = null;
  list.forEach((x, i) => { if (x.behind && (!best || Math.abs(i - at) < best.d)) best = { d: Math.abs(i - at), gap: x.behind.gap }; });
  if (!best) return 1;
  if (map.depth === undefined) { let [a, b] = [Infinity, -Infinity]; for (const t of map.tris) for (const p of t.v) { a = Math.min(a, p[2]); b = Math.max(b, p[2]); } Object.defineProperty(map, 'depth', { value: b - a || 1, configurable: true }); }
  return clamp(best.gap / map.depth, 0, 1);
}

/** Whether the line from a to b touches the box lo … hi. */
function meets(a, b, lo, hi) {
  let [from, to] = [0, 1];
  for (let k = 0; k < 2; k++) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-12) { if (a[k] < lo[k] || a[k] > hi[k]) return false; continue; }
    const [x, y] = [(lo[k] - a[k]) / d, (hi[k] - a[k]) / d];
    from = Math.max(from, Math.min(x, y)); to = Math.min(to, Math.max(x, y));
  }
  return from <= to;
}

// ───────────────────────────────────────────── colour, by brightness

const toLuv = (c) => {
  const [X, Y, Z] = [0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2], 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], 0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2]];
  const d = X + 15 * Y + 3 * Z;
  if (!d) return [0, 0, 0];
  const L = Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y;
  return [L, 13 * L * ((4 * X) / d - 0.19784), 13 * L * ((9 * Y) / d - 0.46834)];
};
const fromLuv = ([L, u, v]) => {
  if (L <= 0) return [0, 0, 0];
  const [a, b] = [u / (13 * L) + 0.19784, v / (13 * L) + 0.46834];
  const Y = L > 7.9996 ? ((L + 16) / 116) ** 3 : L / 903.3;
  const X = (Y * 9 * a) / (4 * b);
  const Z = (Y * (12 - 3 * a - 20 * b)) / (4 * b);
  return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.204 * Y + 1.057 * Z].map((x) => clamp(x, 0, 1));
};

export function styleLibrary(t) {
  const { define, method, types, int, ask, test, state, num, flt, tuple, raise, native, make, interp, PyInstance, lazy } = t;
  const { UnaryPredicate0D, UnaryPredicate1D, BinaryPredicate1D, StrokeShader, ChainingIterator, Interface0DIterator } = types;

  // ───────────────────────────────────────── values at a point

  /** A function asked at a point of a list of points: `of(points, index, settings)`. */
  const point = (name, base, of, signature = '') => Object.assign(define(name, types[`UnaryFunction0D${base}`], {
    __init__: method(signature || '', function init(...a) { this.js = a; return null; }),
    __call__(it) { const { js } = it; const list = js.list(); if (!list.length) return 0; return of(list, clamp(js.i, 0, list.length - 1), this.js ?? []); },
  }), { of });
  const edgeOf = (list, i) => list[i].edge;
  const viewEdgeOf = (list, i) => edgeOf(list, i)?.viewedge ?? null;
  const v2 = (a) => Vector.from3(a);
  const bend = (list, i) => (list.length < 3 ? 0 : Math.PI - angleAt(list, clamp(i, 1, list.length - 2)));
  const turned = (list, i) => { const n = normalAt(list, i); return [-n[0], -n[1]]; };
  const way3 = (list, i) => v3.norm(v3.sub(list[Math.min(list.length - 1, i + 1)].p3, list[Math.max(0, i - 1)].p3));
  const qiOf = (list, i) => viewEdgeOf(list, i)?.qi ?? 0;
  const occludersOf = (list, i) => viewEdgeOf(list, i)?.occluders ?? [];
  const directed = (list, i) => { const d = tangentAt(list, i); return Math.round(((Math.atan2(d[1], d[0]) / Math.PI) * 4 + 8) % 4) % 4; };
  const read = (which, level, p) => readPicture(t.map(), which, level, p);
  const slope = (level, p) => { const s = 2 ** level; const c = read(4, level, p); return [read(4, level, [p[0] + s, p[1]]) - c, read(4, level, [p[0], p[1] + s]) - c]; };
  const uneven = (level, p) => { const c = [0, 1, 2, 3].map((d) => read(d, level, p)); const all = read(4, level, p); return all > 0 ? (Math.max(...c) - Math.min(...c)) / all : 0; };
  const functions0 = {
    GetXF0D: point('GetXF0D', 'Double', (l, i) => l[i].p3[0]),
    GetYF0D: point('GetYF0D', 'Double', (l, i) => l[i].p3[1]),
    GetZF0D: point('GetZF0D', 'Double', (l, i) => l[i].p3[2]),
    GetProjectedXF0D: point('GetProjectedXF0D', 'Double', (l, i) => l[i].p2[0]),
    GetProjectedYF0D: point('GetProjectedYF0D', 'Double', (l, i) => l[i].p2[1]),
    GetProjectedZF0D: point('GetProjectedZF0D', 'Double', (l, i) => l[i].p3[2]),
    GetCurvilinearAbscissaF0D: point('GetCurvilinearAbscissaF0D', 'Float', (l, i) => l[i].s),
    GetParameterF0D: point('GetParameterF0D', 'Float', (l, i) => l[i].u),
    pyCurvilinearLengthF0D: point('pyCurvilinearLengthF0D', 'Double', (l, i) => l[i].u),
    Curvature2DAngleF0D: point('Curvature2DAngleF0D', 'Double', bend),
    pyInverseCurvature2DAngleF0D: point('pyInverseCurvature2DAngleF0D', 'Double', (l, i) => 3.1415 - bend(l, i)),
    Normal2DF0D: point('Normal2DF0D', 'Vec2f', (l, i) => v2(turned(l, i))),
    VertexOrientation2DF0D: point('VertexOrientation2DF0D', 'Vec2f', (l, i) => v2(tangentAt(l, i))),
    VertexOrientation3DF0D: point('VertexOrientation3DF0D', 'Vec3f', (l, i) => v2(way3(l, i))),
    QuantitativeInvisibilityF0D: point('QuantitativeInvisibilityF0D', 'Unsigned', (l, i) => int(qiOf(l, i))),
    CurveNatureF0D: point('CurveNatureF0D', 'EdgeNature', (l, i) => int(edgeOf(l, i)?.nature ?? 0)),
    GetShapeF0D: point('GetShapeF0D', 'ViewShape', (l, i) => t.viewShape(edgeOf(l, i)?.shape)),
    GetOccludersF0D: point('GetOccludersF0D', 'VectorViewShape', (l, i) => occludersOf(l, i).map(t.viewShape)),
    GetOccludeeF0D: point('GetOccludeeF0D', 'ViewShape', (l, i) => t.viewShape(viewEdgeOf(l, i)?.occludee)),
    ShapeIdF0D: point('ShapeIdF0D', 'Id', (l, i) => t.idOf(edgeOf(l, i)?.shape?.id ?? 0)),
    MaterialF0D: point('MaterialF0D', 'Material', (l, i) => t.materialAtEdge(edgeOf(l, i))),
    CurveMaterialF0D: point('CurveMaterialF0D', 'Material', (l, i) => {
      const e = edgeOf(l, i);
      if (!e || e.smooth || e.right < 0 || e.left < 0) return t.materialAtEdge(e);
      const [a, b] = [e.left, e.right].map((k) => state.map.materialOf(k));
      return (b?.linePriority ?? 0) > (a?.linePriority ?? 0) ? t.materialAtEdge({ left: e.right, right: e.left }) : t.materialAtEdge(e);
    }),
    ZDiscontinuityF0D: point('ZDiscontinuityF0D', 'Double', (l, i) => gapAt(t.map(), edgeOf(l, i))),
    DensityF0D: point('DensityF0D', 'Double', (l, i, [sigma]) => densityAt(t.engine(), l[i].p2, sigma), 'sigma=2'),
    LocalAverageDepthF0D: point('LocalAverageDepthF0D', 'Double', (l, i, [size]) => depthAbout(t.map(), l[i].p2, size), 'mask_size=5'),
    ReadCompleteViewMapPixelF0D: point('ReadCompleteViewMapPixelF0D', 'Float', (l, i, [level]) => read(4, level, l[i].p2), 'level'),
    ReadSteerableViewMapPixelF0D: point('ReadSteerableViewMapPixelF0D', 'Float', (l, i, [way, level]) => read(clamp(way, 0, 4), level, l[i].p2), 'orientation, level'),
    ReadMapPixelF0D: point('ReadMapPixelF0D', 'Float', (l, i, [name, level]) => readMap(name, level, l[i].p2), 'map_name, level'),
    GetViewMapGradientNormF0D: point('GetViewMapGradientNormF0D', 'Float', (l, i, [level]) => Math.hypot(...slope(level, l[i].p2)), 'level'),
    pyViewMapGradientNormF0D: point('pyViewMapGradientNormF0D', 'Double', (l, i, [level]) => Math.hypot(...slope(level, l[i].p2)), 'l'),
    pyViewMapGradientVectorF0D: point('pyViewMapGradientVectorF0D', 'Vec2f', (l, i, [level]) => v2(slope(level, l[i].p2)), 'level'),
    pyDensityAnisotropyF0D: point('pyDensityAnisotropyF0D', 'Double', (l, i, [level]) => uneven(level, l[i].p2), 'level'),
  };
  const readMap = (name, level, p) => { const m = state.maps?.get(name); if (!m) raise('RuntimeError', `there is no map named '${name}'; load_map('lines' | 'depth' | 'density', name) makes one`); return m(level, p); };

  // ───────────────────────────────────────── values of a line

  const unique = (list) => [...new Set(list)].filter(Boolean);
  const pointsOf = (inter, sampling) => (sampling ? resampled(t.pointsIn(inter), sampling) : t.pointsIn(inter));
  /** A function of a line: `of(points, i, settings)` at its points, made one by the way of integration. */
  const line = (name, base, of, signature = 'integration_type=0', { whole = false, vector = false } = {}) => {
    const at = signature.split(',').findIndex((s) => /integration/.test(s));
    const sampling = signature.split(',').findIndex((s) => /sampling/.test(s));
    return Object.assign(define(name, types[`UnaryFunction1D${base}`], {
      __init__: method(signature, function init(...a) { this.js = { how: at < 0 ? 0 : a[at], a }; return null; }),
      __call__(inter) {
        const { how = 0, a = [0] } = this.js ?? {};
        const list = pointsOf(inter, sampling < 0 ? 0 : a[sampling]);
        const r = t.integrated(list.map((_, i) => of(list, i, a)), how);
        return vector ? v2(r) : whole ? int(Math.trunc(r)) : r;
      },
    }), { of });
  };
  const f0 = functions0;
  const simple = (name, from, base = 'Double') => line(name, base, from);
  const ofLine = (name, base, of) => define(name, types[`UnaryFunction1D${base}`], { __init__: method('integration_type=0', function init(how) { this.js = { how }; return null; }), __call__(inter) { return of(inter); } });
  const functions1 = {
    GetXF1D: simple('GetXF1D', (l, i) => l[i].p3[0]),
    GetYF1D: simple('GetYF1D', (l, i) => l[i].p3[1]),
    GetZF1D: simple('GetZF1D', (l, i) => l[i].p3[2]),
    GetProjectedXF1D: simple('GetProjectedXF1D', (l, i) => l[i].p2[0]),
    GetProjectedYF1D: simple('GetProjectedYF1D', (l, i) => l[i].p2[1]),
    GetProjectedZF1D: simple('GetProjectedZF1D', (l, i) => l[i].p3[2]),
    pyGetInverseProjectedZF1D: ofLine('pyGetInverseProjectedZF1D', 'Double', (inter) => 1 - meanDepth(inter)),
    pyGetSquareInverseProjectedZF1D: ofLine('pyGetSquareInverseProjectedZF1D', 'Double', (inter) => 1 - meanDepth(inter) ** 2),
    Curvature2DAngleF1D: simple('Curvature2DAngleF1D', bend),
    Normal2DF1D: line('Normal2DF1D', 'Vec2f', turned, undefined, { vector: true }),
    Orientation2DF1D: line('Orientation2DF1D', 'Vec2f', tangentAt, undefined, { vector: true }),
    Orientation3DF1D: line('Orientation3DF1D', 'Vec3f', way3, undefined, { vector: true }),
    ZDiscontinuityF1D: simple('ZDiscontinuityF1D', (l, i) => gapAt(t.map(), edgeOf(l, i))),
    QuantitativeInvisibilityF1D: define('QuantitativeInvisibilityF1D', types.UnaryFunction1DUnsigned, {
      __init__: method('integration_type=0', function init(how) { this.js = { how }; return null; }),
      __call__(inter) { return int(invisibility(inter, this.js?.how ?? 0)); },
    }),
    CurveNatureF1D: ofLine('CurveNatureF1D', 'EdgeNature', (inter) => int(t.lineNature(inter))),
    GetShapeF1D: ofLine('GetShapeF1D', 'VectorViewShape', (inter) => shapesOf(inter).map(t.viewShape)),
    GetOccludersF1D: ofLine('GetOccludersF1D', 'VectorViewShape', (inter) => hidersOf(inter).map(t.viewShape)),
    GetOccludeeF1D: ofLine('GetOccludeeF1D', 'VectorViewShape', (inter) => unique(t.edgesOf(inter).map((e) => e.occludee)).map(t.viewShape)),
    DensityF1D: line('DensityF1D', 'Double', (l, i, [sigma]) => densityAt(t.engine(), l[i].p2, sigma), 'sigma=2, integration_type=0, sampling=2'),
    LocalAverageDepthF1D: line('LocalAverageDepthF1D', 'Double', (l, i, [sigma]) => depthAbout(t.map(), l[i].p2, sigma), 'sigma, integration_type=0'),
    GetCompleteViewMapDensityF1D: line('GetCompleteViewMapDensityF1D', 'Double', (l, i, [level]) => read(4, level, l[i].p2), 'level, integration_type=0, sampling=2'),
    GetSteerableViewMapDensityF1D: line('GetSteerableViewMapDensityF1D', 'Double', (l, i, [level]) => read(directed(l, i), level, l[i].p2), 'level, integration_type=0, sampling=2'),
    GetDirectionalViewMapDensityF1D: line('GetDirectionalViewMapDensityF1D', 'Double', (l, i, [way, level]) => read(clamp(way, 0, 4), level, l[i].p2), 'orientation, level, integration_type=0, sampling=2'),
    GetViewMapGradientNormF1D: line('GetViewMapGradientNormF1D', 'Double', (l, i, [level]) => Math.hypot(...slope(level, l[i].p2)), 'level, integration_type=0, sampling=2'),
    pyViewMapGradientNormF1D: line('pyViewMapGradientNormF1D', 'Double', (l, i, [level]) => Math.hypot(...slope(level, l[i].p2)), 'l, integrationType=0, sampling=2'),
    pyDensityAnisotropyF1D: line('pyDensityAnisotropyF1D', 'Double', (l, i, [level]) => uneven(level, l[i].p2), 'level, integrationType=0, sampling=2'),
    ChainingTimeStampF1D: ofLine('ChainingTimeStampF1D', 'Void', (inter) => { for (const e of t.edgesOf(inter)) e.stamp = state.stamp; return null; }),
    IncrementChainingTimeStampF1D: ofLine('IncrementChainingTimeStampF1D', 'Void', (inter) => { for (const e of t.edgesOf(inter)) e.stamp = (e.stamp ?? state.stamp + e.chained) + 1; return null; }),
    TimeStampF1D: ofLine('TimeStampF1D', 'Void', (inter) => { inter.js.time = state.stamp; return null; }),
  };
  const meanDepth = (inter) => { const l = t.pointsIn(inter); return l.reduce((s, p) => s + p.p3[2], 0) / (l.length || 1); };
  const invisibility = (inter, how = 0) => (inter.js.qi !== undefined ? inter.js.qi : Math.trunc(t.integrated(t.pointsIn(inter).map((_, i, l) => qiOf(l, i)), how)));
  const shapesOf = (inter) => unique(inter.js.fedges ? [inter.js.shape] : t.edgesOf(inter).map((e) => e.shape));
  const hidersOf = (inter) => unique(t.edgesOf(inter).flatMap((e) => e.occluders));
  const integrate = native('integrate', (args, kwargs) => {
    const [f, it, end, how = kwargs?.get('integration_type') ?? 0] = args;
    const copy = new PyInstance(it.cls);
    copy.js = { ...it.js, started: false };
    const values = [];
    for (; copy.js.i < Math.min(end?.js.i ?? Infinity, copy.js.list().length); copy.js.i++) values.push(num(ask(f, copy)));
    return flt(t.integrated(values, num(how)));
  });

  // ───────────────────────────────────────── predicates

  const unary = (name, of, signature = '') => define(name, UnaryPredicate1D, { __init__: method(signature, function init(...a) { this.js = a; return null; }), __call__(inter) { return Boolean(of.call(this, inter, ...(this.js ?? []))); } });
  const unary0 = (name, of, signature = '') => define(name, UnaryPredicate0D, { __init__: method(signature, function init(...a) { this.js = a; return null; }), __call__(it) { const { js } = it; return Boolean(of(js.list(), js.i, ...(this.js ?? []))); } });
  const binary = (name, of, signature = '') => define(name, BinaryPredicate1D, { __init__: method(signature, function init(...a) { this.js = a; return null; }), __call__(a, b) { return Boolean(of.call(this, a, b, ...(this.js ?? []))); } });
  const value = (name, inter, ...args) => Number(num(ask(make(functions1[name], ...args), inter)));
  const natureAt = (list, i) => list[i]?.sv?.nature ?? 0;
  const sameId = (shape, id) => shape.id === id.js.first;
  const all = (list, f) => { for (const x of list) if (!f(x)) return false; return true; };
  const some = (list, f) => { for (const x of list) if (f(x)) return true; return false; };
  const greater = (name, of, signature) => binary(name, (a, b, ...s) => of(a, ...s) > of(b, ...s), signature);
  const predicates = {
    TrueUP0D: unary0('TrueUP0D', () => true), FalseUP0D: unary0('FalseUP0D', () => false),
    TrueUP1D: unary('TrueUP1D', () => true), FalseUP1D: unary('FalseUP1D', () => false),
    TrueBP1D: binary('TrueBP1D', () => true), FalseBP1D: binary('FalseBP1D', () => false),
    AndUP1D: unary('AndUP1D', (inter, list) => all(list, (p) => test(p, inter)), '*predicates'),
    OrUP1D: unary('OrUP1D', (inter, list) => some(list, (p) => test(p, inter)), '*predicates'),
    NotUP1D: unary('NotUP1D', (inter, p) => !test(p, inter), 'pred'),
    AndBP1D: binary('AndBP1D', (a, b, list) => all(list, (p) => test(p, a, b)), '*predicates'),
    OrBP1D: binary('OrBP1D', (a, b, list) => some(list, (p) => test(p, a, b)), '*predicates'),
    NotBP1D: binary('NotBP1D', (a, b, p) => !test(p, a, b), 'predicate'),
    ContourUP1D: unary('ContourUP1D', (inter) => { const e = t.edgesOf(inter); return e.length && e.every((x) => x.contour); }),
    ExternalContourUP1D: unary('ExternalContourUP1D', (inter) => { const e = t.edgesOf(inter); return e.length && e.every((x) => x.externalContour); }),
    QuantitativeInvisibilityUP1D: unary('QuantitativeInvisibilityUP1D', (inter, qi) => invisibility(inter) === qi, 'qi=0'),
    QuantitativeInvisibilityRangeUP1D: unary('QuantitativeInvisibilityRangeUP1D', (inter, a, b) => { const q = invisibility(inter); return q >= a && q <= b; }, 'qi_start, qi_end'),
    ShapeUP1D: unary('ShapeUP1D', (inter, first) => shapesOf(inter).some((s) => s.id === first), 'first, second=0'),
    ObjectNamesUP1D: unary('ObjectNamesUP1D', (inter, names, negative) => { const list = [...interp.iterate(names)]; return shapesOf(inter).some((s) => list.includes(s.name)) !== Boolean(negative); }, 'names, negative=False'),
    WithinImageBoundaryUP1D: unary('WithinImageBoundaryUP1D', (inter, x0, y0, x1, y1) => t.pointsIn(inter).some(({ p2 }, i, all) => meets(p2, all[i + 1]?.p2 ?? p2, [x0, y0], [x1, y1])), 'xmin, ymin, xmax, ymax'),
    EqualToTimeStampUP1D: unary('EqualToTimeStampUP1D', (inter, ts) => (inter.js.time ?? 0) === ts, 'ts'),
    EqualToChainingTimeStampUP1D: unary('EqualToChainingTimeStampUP1D', (inter, ts) => t.edgesOf(inter).every((e) => (e.stamp ?? state.stamp + e.chained) === ts), 'ts'),
    DensityLowerThanUP1D: unary('DensityLowerThanUP1D', (inter, limit, sigma) => value('DensityF1D', inter, sigma) < limit, 'threshold, sigma=2'),
    SameShapeIdBP1D: binary('SameShapeIdBP1D', (a, b) => { const of = shapesOf(b); return shapesOf(a).some((s) => of.includes(s)); }),
    Length2DBP1D: greater('Length2DBP1D', t.lengthOf),
    ViewMapGradientNormBP1D: greater('ViewMapGradientNormBP1D', (x, level, how, step) => value('GetViewMapGradientNormF1D', x, level, how, step), 'level, integration_type=0, sampling=2'),
    MaterialBP1D: binary('MaterialBP1D', (a, b) => { const of = (x) => t.edgesOf(x).flatMap((e) => [e.fedges[0], e.fedges.at(-1)]).map((e) => materialAt(state.map, e)); const m = of(b); return of(a).some((x) => m.includes(x)); }),
    pyNFirstUP1D: unary('pyNFirstUP1D', function first(inter, n) { this.seen = (this.seen ?? 0) + 1; return this.seen <= n; }, 'n'),
    pyHigherLengthUP1D: unary('pyHigherLengthUP1D', (inter, l) => t.lengthOf(inter) > l, 'l'),
    pyNatureUP1D: unary('pyNatureUP1D', (inter, n) => (t.lineNature(inter) & n) !== 0, 'nature'),
    pyHigherNumberOfTurnsUP1D: unary('pyHigherNumberOfTurnsUP1D', (inter, n, a) => { const l = t.pointsIn(inter); let count = 0; for (let i = 0; i < l.length; i++) if (bend(l, i) > a && ++count > n) return true; return false; }, 'n, a'),
    pyDensityUP1D: unary('pyDensityUP1D', (inter, size, limit, how, step) => value('DensityF1D', inter, size, how, step) < limit, 'wsize, threshold, integration=0, sampling=2'),
    pyDensityFunctorUP1D: unary('pyDensityFunctorUP1D', (inter, size, limit, f, lo, hi, how) => value('DensityF1D', inter, size, how) < (limit * (Number(num(ask(f, inter))) - lo)) / (hi - lo || 1), 'wsize, threshold, functor, funcmin=0, funcmax=1, integration=0'),
    pyDensityVariableSigmaUP1D: unary('pyDensityVariableSigmaUP1D', (inter, f, s0, s1, l0, l1, t0, t1, how, step) => { const k = (Number(num(ask(f, inter))) - l0) / (l1 - l0 || 1); return value('DensityF1D', inter, Math.max(s0, lerp(s0, s1, k)), how, step) < lerp(t0, t1, k); }, 'functor, sigmaMin, sigmaMax, lmin, lmax, tmin, tmax, integration=0, sampling=2'),
    pyHighViewMapDensityUP1D: unary('pyHighViewMapDensityUP1D', (inter, limit, level, how, step) => value('GetCompleteViewMapDensityF1D', inter, level, how, step) > limit, 'threshold, level, integration=0, sampling=2'),
    pyHighSteerableViewMapDensityUP1D: unary('pyHighSteerableViewMapDensityUP1D', (inter, limit, level, how) => value('GetSteerableViewMapDensityF1D', inter, level, how) > limit, 'threshold, level, integration=0'),
    pyLowSteerableViewMapDensityUP1D: unary('pyLowSteerableViewMapDensityUP1D', (inter, limit, level, how) => value('GetSteerableViewMapDensityF1D', inter, level, how) < limit, 'threshold, level, integration=0'),
    pyHighDirectionalViewMapDensityUP1D: unary('pyHighDirectionalViewMapDensityUP1D', (inter, limit, way, level, how, step) => value('GetDirectionalViewMapDensityF1D', inter, way, level, how, step) > limit, 'threshold, orientation, level, integration=0, sampling=2'),
    pyLowDirectionalViewMapDensityUP1D: unary('pyLowDirectionalViewMapDensityUP1D', (inter, limit, way, level, how) => value('GetDirectionalViewMapDensityF1D', inter, way, level, how) < limit, 'threshold, orientation, level, integration=0'),
    pyHighViewMapGradientNormUP1D: unary('pyHighViewMapGradientNormUP1D', (inter, limit, level, step) => value('GetViewMapGradientNormF1D', inter, level, 0, step) > limit, 'threshold, l, sampling=2'),
    pyHighDensityAnisotropyUP1D: unary('pyHighDensityAnisotropyUP1D', (inter, limit, level, step) => value('pyDensityAnisotropyF1D', inter, level, 0, step) > limit, 'threshold, level, sampling=2'),
    pyZSmallerUP1D: unary('pyZSmallerUP1D', (inter, z, how) => value('GetProjectedZF1D', inter, how) < z, 'z, integration=0'),
    pyShapeIdUP1D: unary('pyShapeIdUP1D', (inter, id) => shapesOf(inter).some((s) => sameId(s, id)), '_id'),
    pyShapeIdListUP1D: unary('pyShapeIdListUP1D', (inter, ids) => { const list = [...interp.iterate(ids)]; return shapesOf(inter).some((s) => list.some((id) => sameId(s, id))); }, 'idlist'),
    // Hidden by an object: what is seen of a line that goes on behind it counts too.
    pyIsOccludedByUP1D: unary('pyIsOccludedByUP1D', (inter, id) => {
      if (shapesOf(inter).some((s) => sameId(s, id))) return false;
      const edges = t.edgesOf(inter);
      if (!edges.length) return false;
      const beyond = [edges[0], edges.at(-1)].flatMap((e) => [e.first, e.last].map((v) => v?.mate?.(e))).filter(Boolean);
      return [...edges, ...beyond].some((e) => e.occluders.some((s) => sameId(s, id)));
    }, 'id'),
    pyIsInOccludersListUP1D: unary('pyIsInOccludersListUP1D', (inter, id) => hidersOf(inter).some((s) => sameId(s, id)), 'id'),
    pyIsOccludedByIdListUP1D: unary('pyIsOccludedByIdListUP1D', (inter, ids) => { const list = [...interp.iterate(ids)]; return hidersOf(inter).some((s) => list.some((id) => sameId(s, id))); }, 'idlist'),
    pyIsOccludedByItselfUP1D: unary('pyIsOccludedByItselfUP1D', (inter) => { const own = shapesOf(inter); return hidersOf(inter).some((s) => own.includes(s)); }),
    pyClosedCurveUP1D: unary('pyClosedCurveUP1D', (inter) => { const l = t.pointsIn(inter); return l.length > 2 && dist2(l[0].p2, l.at(-1).p2) < 1e-3; }),
    pyParameterUP0D: unary0('pyParameterUP0D', (l, i, a, b) => l[i].u >= a && l[i].u <= b, 'pmin, pmax'),
    pyParameterUP0DGoodOne: unary0('pyParameterUP0DGoodOne', (l, i, a, b) => l[i].u >= a && l[i].u <= b, 'pmin, pmax'),
    pyUEqualsUP0D: unary0('pyUEqualsUP0D', (l, i, u, w) => l[i].u > u - w && l[i].u < u + w, 'u, w'),
    pyVertexNatureUP0D: unary0('pyVertexNatureUP0D', (l, i, n) => (natureAt(l, i) & n) !== 0, 'nature'),
    pyHigherCurvature2DAngleUP0D: unary0('pyHigherCurvature2DAngleUP0D', (l, i, a) => bend(l, i) > a, 'a'),
    pyBackTVertexUP0D: unary0('pyBackTVertexUP0D', (l, i) => (natureAt(l, i) & NATURE.T_VERTEX) !== 0 && l[i].sv.viewvertex?.back === l[i].sv),
    pyLengthBP1D: greater('pyLengthBP1D', t.lengthOf),
    pyZBP1D: greater('pyZBP1D', (x, how) => value('GetZF1D', x, how), 'iType=0'),
    pyZDiscontinuityBP1D: greater('pyZDiscontinuityBP1D', (x, how) => value('ZDiscontinuityF1D', x, how), 'iType=0'),
    pyProjectedXBP1D: greater('pyProjectedXBP1D', (x, how) => value('GetProjectedXF1D', x, how), 'iType=0'),
    pyProjectedYBP1D: greater('pyProjectedYBP1D', (x, how) => value('GetProjectedYF1D', x, how), 'iType=0'),
    pyViewMapGradientNormBP1D: greater('pyViewMapGradientNormBP1D', (x, level, step) => value('GetViewMapGradientNormF1D', x, level, 0, step), 'l, sampling=2'),
    pySilhouetteFirstBP1D: greater('pySilhouetteFirstBP1D', (x) => t.lineNature(x) & NATURE.SILHOUETTE),
    pyNatureBP1D: binary('pyNatureBP1D', (a, b) => (t.lineNature(a) & t.lineNature(b)) !== 0),
    pyShuffleBP1D: binary('pyShuffleBP1D', () => state.random() < state.random()),
  };

  // ───────────────────────────────────────── chaining

  /** A chaining rule of the program's own: `next(vertex, edge, links, follower)` like the engine's. `setup` makes it from the arguments. */
  const chaining = (name, signature, setup) => define(name, ChainingIterator, {
    __init__: method(signature, function init(...a) {
      const { selection = true, unvisited = true, rule } = setup(...a);
      interp.call(ChainingIterator.attrs.get('__init__'), [this, selection, unvisited]);
      this.js.rule = rule;
      return null;
    }),
    init() { this.js.rule.start?.(this.js.follower); return null; },
    traverse() { const f = this.js.follower; return t.viewEdge(this.js.rule.next(f.vertex, f.current, f.links, f)); },
  });
  const along = (selection = true, unvisited = true) => ({ selection, unvisited, rule: new AlongNature({ selection, unvisited }) });
  /** Goes on over stretches that are not shown as long as they are short enough: `limit(links)` says how short. */
  const filling = (shown, limit) => {
    const rule = new AlongNature({ selection: false });
    const own = {
      selection: false,
      rule: {
        next(vertex, edge, links) {
          const next = rule.next(vertex, edge);
          if (!next || shown(next)) return next;
          // Only when the line comes out again, and soon enough.
          let [gap, e, v] = [next.length, next, vertex];
          const most = limit(links);
          for (let guard = 0; guard < 1000 && gap <= most; guard++) {
            v = e.first === v ? e.last : e.first;
            const on = v && rule.next(v, e);
            if (!on) return null;
            if (shown(on)) return next;
            gap += on.length;
            e = on;
          }
          return null;
        },
      },
    };
    return own;
  };
  const shownLength = (links, shown) => links.reduce((s, l) => s + (shown(l.edge) ? l.edge.length : 0), 0);
  const selected = (e) => e.selected;
  const visible = (e) => e.qi === 0;
  const either = (shown, share, l) => filling(shown, (links) => Math.max(shownLength(links, shown) * share, l));
  /** The contour of everything together: from outline to outline with nothing behind them. */
  const outer = { next: (vertex, edge) => vertex.edges.find((x) => x.edge !== edge && x.edge.externalContour && x.edge.qi === 0 && !x.edge.chained)?.edge ?? null };
  /** Over every edge about a vertex again and again. */
  class Wander extends Sketchy {
    next(vertex, edge) {
      const on = inTurn(vertex, edge, this.around(vertex, edge)).reverse().find((x) => this.fits(x.edge))?.edge;
      return on ?? (this.fits(edge) ? edge : null);
    }
  }
  const chainingiterators = {
    ChainSilhouetteIterator: chaining('ChainSilhouetteIterator', 'restrict_to_selection=True, begin=None, orientation=True', (s) => along(s !== false)),
    ChainPredicateIterator: chaining('ChainPredicateIterator', 'upred, bpred, restrict_to_selection=True, restrict_to_unvisited=True, begin=None, orientation=True', (up, bp, selection, unvisited) => ({
      selection: selection !== false, unvisited: unvisited !== false,
      rule: { next: (vertex, edge, _, f) => f.around(vertex, edge).find((x) => test(up, t.viewEdge(x.edge)) && test(bp, t.viewEdge(edge), t.viewEdge(x.edge)))?.edge ?? null },
    })),
    pyChainSilhouetteIterator: chaining('pyChainSilhouetteIterator', 'stayInSelection=True', (s) => along(s !== false)),
    pyChainSilhouetteGenericIterator: chaining('pyChainSilhouetteGenericIterator', 'stayInSelection=True, stayInUnvisited=True', (s, u) => along(s !== false, u !== false)),
    pyNoIdChainSilhouetteIterator: chaining('pyNoIdChainSilhouetteIterator', 'stayInSelection=True', (s) => along(s !== false)),
    pyExternalContourChainingIterator: chaining('pyExternalContourChainingIterator', '', () => ({ selection: false, rule: outer })),
    pySketchyChainingIterator: chaining('pySketchyChainingIterator', 'nRounds=3, stayInSelection=True', (n, s) => ({ selection: s !== false, unvisited: false, rule: new Wander(n, { selection: s !== false }) })),
    pySketchyChainSilhouetteIterator: chaining('pySketchyChainSilhouetteIterator', 'nRounds=3, stayInSelection=True', (n, s) => ({ selection: s !== false, unvisited: false, rule: new Sketchy(n, { selection: s !== false }) })),
    pyFillOcclusionsAbsoluteChainingIterator: chaining('pyFillOcclusionsAbsoluteChainingIterator', 'length', (l) => filling(selected, () => l)),
    pyFillOcclusionsRelativeChainingIterator: chaining('pyFillOcclusionsRelativeChainingIterator', 'percent', (k) => filling(selected, (links) => shownLength(links, selected) * k)),
    pyFillOcclusionsAbsoluteAndRelativeChainingIterator: chaining('pyFillOcclusionsAbsoluteAndRelativeChainingIterator', 'percent, l', (k, l) => either(selected, k, l)),
    pyFillQi0AbsoluteAndRelativeChainingIterator: chaining('pyFillQi0AbsoluteAndRelativeChainingIterator', 'percent, l', (k, l) => either(visible, k, l)),
    AdjacencyIterator: types.AdjacencyIterator, ChainingIterator, Nature: types.Nature, TVertex: types.TVertex,
    NATURES: tuple([1, 2, 4, 64, 128, 32, 16, 8]),
    nature_in_preceding: native('nature_in_preceding', ([nature, index]) => [1, 2, 4, 64, 128, 32, 16, 8].slice(0, num(index)).some((n) => (num(nature) & n) !== 0)),
  };

  // ───────────────────────────────────────── shaders

  const shader = (name, run, signature = '') => define(name, StrokeShader, {
    __init__: method(signature, function init(...a) { this.js = a; return null; }),
    shade(stroke) { const s = stroke.js; if (s.verts.length) { run.call(this, s, ...(this.js ?? [])); s.update(); } return null; },
  });
  const ctx = () => ({ seed: Math.floor(state.random() * 1e6) });
  const bent = (type, settings) => (s, ...a) => { if (s.verts.length > 1) GEOMETRY[type](s, settings(...a), ctx()); };
  const wide = (f) => (s, ...a) => { const { verts } = s; const widths = verts.map((v, i) => f(verts, i, s, ...a)); verts.forEach((v, i) => { if (widths[i] !== null) v.thickness = [widths[i] / 2, widths[i] / 2]; }); };
  const paint = (v, c, a) => { v.color = c.slice(0, 3); if (a !== undefined) v.alpha = a; };
  const fade = (s, a, b, k) => s.verts.forEach((v, i) => { const x = k(s, i); paint(v, [0, 1, 2].map((c) => lerp(a[c], b[c], x)), lerp(a[3], b[3], x)); });
  const hill = (i, n) => { const c = i / n; return c < 0.5 ? c : 1 - c; };
  const centred = (s, turns, each) => { const b = box(s); const n = Math.max(8, Math.floor(s.verts.length / turns)); const points = []; for (let r = 0; r < turns; r++) for (let i = 0; i < n; i++) points.push(each(b, i / (n - 1), r)); return points; };
  const box = (s) => { const x = s.verts.map((v) => v.p2[0]); const y = s.verts.map((v) => v.p2[1]); const [x0, x1, y0, y1] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]; return { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2, ry: (y1 - y0) / 2 }; };
  const jitter = (k) => (state.random() * 2 - 1) * k;
  const rounds = (s, turns, kr, kc, round) => {
    const list = [];
    for (let r = 0; r < turns; r++) list.push([jitter(kr), jitter(kr), jitter(kc), jitter(kc)]);
    redraw(s, centred(s, turns, (b, u, r) => { const [a, c, x, y] = list[r]; const [rx, ry] = round ? [(b.rx + b.ry) / 2 + a, (b.rx + b.ry) / 2 + a] : [b.rx + a, b.ry + c]; return [b.cx + x + rx * Math.cos(2 * Math.PI * u), b.cy + y + ry * Math.sin(2 * Math.PI * u)]; }));
  };
  /** Squares drawn side by side: the line is lifted at the end of every side. */
  const sides = (s, turns, corners) => {
    const n = Math.max(2, Math.floor(s.verts.length / turns / 4));
    const points = [];
    for (let r = 0; r < turns; r++) { const c = corners(); for (const [a, b] of c) for (let i = 0; i < n; i++) points.push([lerp(a[0], b[0], i / (n - 1)), lerp(a[1], b[1], i / (n - 1)), i < n - 1]); }
    redraw(s, points);
    s.verts.forEach((v, i) => { v.visible = points[i][2]; });
  };
  const along01 = (s, i) => s.verts[i].u;
  const step01 = (s, i) => i / Math.max(1, s.verts.length - 1);
  const stretch = (s, l, skip = () => false) => {
    const { verts } = s;
    if (verts.length < 2) return;
    const push = (v, from) => { const d = dist2(from.p2, v.p2) || 1; return [v.p2[0] + ((v.p2[0] - from.p2[0]) / d) * l, v.p2[1] + ((v.p2[1] - from.p2[1]) / d) * l]; };
    const [a, b] = [push(verts[0], verts[1]), push(verts.at(-1), verts.at(-2))];
    if (!skip(verts[0])) verts[0].p2 = a;
    if (!skip(verts.at(-1))) verts.at(-1).p2 = b;
  };
  const cusp = (v) => ((v.sv?.nature ?? 0) & NATURE.CUSP) !== 0;
  const right = (verts, i) => { const n = normalAt(verts, i); return [-n[0], -n[1]]; };
  const noisy = (freq, amp, oct, seed, at) => (s) => { const noise = new Noise(seed < 0 ? Math.floor(state.random() * 1e6) : seed); s.verts.forEach((v) => { const k = noise.turbulence2(at(v), freq, amp, oct); v.p2 = [v.p2[0] + k, v.p2[1] + k]; }); };
  const near = (of) => (verts, i, s, ...a) => { const w = a.at(-3); const d = of(verts[i], ...a); return lerp(a.at(-2), a.at(-1), d > w ? 0 : (w - d) / w); };
  const shaders = {
    BackboneStretcherShader: shader('BackboneStretcherShader', (s, l) => stretch(s, l), 'amount=2'),
    BezierCurveShader: shader('BezierCurveShader', bent('BEZIER_CURVE', (error) => ({ error })), 'error=4'),
    PolygonalizationShader: shader('PolygonalizationShader', bent('POLYGONIZATION', (error) => ({ error })), 'error'),
    GuidingLinesShader: shader('GuidingLinesShader', bent('GUIDING_LINES', (offset) => ({ offset })), 'offset'),
    SamplingShader: shader('SamplingShader', (s, step) => s.resample(step), 'sampling'),
    SmoothingShader: shader('SmoothingShader', (s, n, point, curvature, difference, anisoPoint, anisoNormal, anisoCurvature, factor) => smoothStroke(s, { iterations: n, point, curvature, difference, anisoPoint, anisoNormal, anisoCurvature, factor }), 'num_iterations=100, factor_point=0.1, factor_curvature=0, factor_curvature_difference=0.2, aniso_point=0, aniso_normal=0, aniso_curvature=0, carricature_factor=1'),
    SpatialNoiseShader: shader('SpatialNoiseShader', (s, amplitude, scale, octaves, smooth, pureRandom) => { if (s.verts.length > 1) GEOMETRY.SPATIAL_NOISE(s, { amplitude, scale, octaves, smooth, pureRandom }, ctx()); }, 'amount, scale, num_octaves, smooth, pure_random'),
    TipRemoverShader: shader('TipRemoverShader', bent('TIP_REMOVER', (length) => ({ length, even: true })), 'tip_length'),
    ConstantColorShader: shader('ConstantColorShader', (s, r, g, b, a) => s.verts.forEach((v) => paint(v, [r, g, b], a)), 'red, green, blue, alpha=1'),
    IncreasingColorShader: shader('IncreasingColorShader', (s, ...c) => fade(s, c.slice(0, 4), c.slice(4), step01), 'red_min, green_min, blue_min, alpha_min, red_max, green_max, blue_max, alpha_max'),
    ConstantThicknessShader: shader('ConstantThicknessShader', wide((_, i, s, w) => w), 'thickness'),
    IncreasingThicknessShader: shader('IncreasingThicknessShader', wide((verts, i, s, a, b) => lerp(a, b, hill(i, Math.max(1, verts.length - 1)))), 'thickness_A, thickness_B'),
    ConstrainedIncreasingThicknessShader: shader('ConstrainedIncreasingThicknessShader', wide((verts, i, s, a, b, ratio) => lerp(a, Math.min(b, ratio * s.length), hill(i, Math.max(1, verts.length - 1)))), 'thickness_min, thickness_max, ratio'),
    ColorNoiseShader: shader('ColorNoiseShader', (s, amplitude, period) => { const n = new Noise(7); const at = state.random() * 100; for (const v of s.verts) { const k = n.noise1(at + v.s / (period || 1)) * amplitude * 2; v.color = [0, 1, 2].map((c) => v.color[c] + k); } }, 'amplitude, period'),
    ThicknessNoiseShader: shader('ThicknessNoiseShader', (s, amplitude, period) => { const n = new Noise(11); const at = state.random() * 100; for (const v of s.verts) v.thickness = v.thickness.map((w, k) => w + n.noise1(at + k * 31.7 + v.s / (period || 1)) * amplitude * 2); }, 'amplitude, period'),
    CalligraphicShader: shader('CalligraphicShader', (s, a, b, way, clamped) => {
      const o = Array.from(way, num);
      const l = Math.hypot(o[0], o[1]) || 1;
      s.verts.forEach((v, i) => {
        const n = normalAt(s.verts, i);
        const k = (n[0] * o[0] + n[1] * o[1]) / l;
        const white = clamped && k < 0;
        v.color = white ? [1, 1, 1] : [0, 0, 0];
        const w = white ? a : lerp(a, b, Math.abs(k));
        v.thickness = [w / 2, w / 2];
      });
    }, 'thickness_min, thickness_max, orientation, clamp=True'),
    BlenderTextureShader: shader('BlenderTextureShader', (s, texture) => { if (texture?.nodes) s.nodes = texture; else if (texture) raise('TypeError', 'a shader node tree is needed here'); }, 'texture'),
    StrokeTextureStepShader: shader('StrokeTextureStepShader', (s, step) => { s.spacing = step; }, 'step'),
    RoundCapShader: shader('RoundCapShader', (s) => { s.caps = 'ROUND'; }),
    SquareCapShader: shader('SquareCapShader', (s) => { s.caps = 'SQUARE'; }),

    pyConstantColorShader: shader('pyConstantColorShader', (s, r, g, b, a) => s.verts.forEach((v) => paint(v, [r, g, b], a)), 'r, g, b, a=1'),
    pyIncreasingColorShader: shader('pyIncreasingColorShader', (s, ...c) => fade(s, c.slice(0, 4), c.slice(4), step01), 'r1, g1, b1, a1, r2, g2, b2, a2'),
    pyInterpolateColorShader: shader('pyInterpolateColorShader', (s, ...c) => fade(s, c.slice(0, 4), c.slice(4), (x, i) => 1 - 2 * Math.abs(step01(x, i) - 0.5)), 'r1, g1, b1, a1, r2, g2, b2, a2'),
    pyTimeColorShader: shader('pyTimeColorShader', (s, step) => s.verts.forEach((v, i) => paint(v, [i * step, i * step, i * step])), 'step=0.01'),
    pyRandomColorShader: shader('pyRandomColorShader', function random(s, seed) { this.noise ??= new Noise(seed); const n = (this.count = (this.count ?? 0) + 3); const c = [0, 1, 2].map((k) => 0.15 + 0.7 * (Math.abs(this.noise.g1[(n + k) & 255]))); s.verts.forEach((v) => paint(v, c)); }, 's=1'),
    pyMaterialColorShader: shader('pyMaterialColorShader', (s, limit) => s.verts.forEach((v) => {
      const [L, u, w] = toLuv((materialAt(state.map, v.edge)?.baseColor ?? [0.8, 0.8, 0.8]).slice(0, 3));
      paint(v, fromLuv([L > limit ? L / 1.3 : L + (100 - L) * 0.3, u, w]));
    }), 'threshold=50'),
    py2DCurvatureColorShader: shader('py2DCurvatureColorShader', (s) => s.verts.forEach((v, i) => { const c = (10 * bend(s.verts, i)) / Math.PI; paint(v, [c, c, c]); })),
    pyModulateAlphaShader: shader('pyModulateAlphaShader', (s, a, b) => s.verts.forEach((v) => { v.alpha = clamp((v.alpha * v.p2[1]) / 400, a, b); }), 'min=0, max=1'),

    pyConstantThicknessShader: shader('pyConstantThicknessShader', wide((_, i, s, w) => w), 'thickness'),
    pyIncreasingThicknessShader: shader('pyIncreasingThicknessShader', wide((verts, i, s, a, b) => lerp(a, b, hill(i, verts.length))), 'thicknessMin, thicknessMax'),
    pyDecreasingThicknessShader: shader('pyDecreasingThicknessShader', wide((verts, i, s, a, b) => lerp(Math.min(b, 0.3 * s.length), Math.min(a, 0.3 * s.length), i / verts.length)), 'thicknessMin, thicknessMax'),
    pyConstrainedIncreasingThicknessShader: shader('pyConstrainedIncreasingThicknessShader', wide((verts, i, s, a, b, ratio) => lerp(a, Math.min(b, ratio * s.length), hill(i, verts.length))), 'thicknessMin, thicknessMax, ratio'),
    pyNonLinearVaryingThicknessShader: shader('pyNonLinearVaryingThicknessShader', wide((verts, i, s, a, b, p) => lerp(a, b, (2 * hill(i, verts.length)) ** p)), 'thicknessExtremity, thicknessMiddle, exponent'),
    pySLERPThicknessShader: shader('pySLERPThicknessShader', wide((verts, i, s, a, b, w) => { const c = hill(i, verts.length); return (Math.sin((1 - c) * w) * a + Math.sin(c * w) * b) / Math.sinh(w); }), 'thicknessMin, thicknessMax, omega=1.2'),
    pyDepthDiscontinuityThicknessShader: shader('pyDepthDiscontinuityThicknessShader', (s, a, b) => s.verts.forEach((v, i) => { const w = lerp(a, b, f0.ZDiscontinuityF0D.of(s.verts, i)); v.thickness = [w, w]; }), 'min, max'),
    pyZDependingThicknessShader: shader('pyZDependingThicknessShader', (s, a, b) => {
      const z = s.verts.map((v) => v.p3[2]);
      const [lo, hi] = [Math.min(...z), Math.max(...z)];
      s.verts.forEach((v, i) => { const w = lerp(a, b, hi > lo ? (z[i] - lo) / (hi - lo) : 1); v.thickness = [w, w]; });
    }, 'min, max'),
    pyFXSVaryingThicknessWithDensityShader: shader('pyFXSVaryingThicknessWithDensityShader', wide((verts, i, s, size, a, b, w0, w1) => { const d = clamp(densityAt(t.engine(), verts[i].p2, size), a, b); return lerp(w0, w1, (b - d) / (b - a || 1)); }), 'wsize, threshold_min, threshold_max, thicknessMin, thicknessMax'),
    pyImportance2DThicknessShader: shader('pyImportance2DThicknessShader', wide(near((v, x, y) => dist2(v.p2, [x, y]))), 'x, y, w, kmin, kmax'),
    pyImportance3DThicknessShader: shader('pyImportance3DThicknessShader', wide(near((v, x, y, z) => v3.dist(v.p3, [x, y, z]))), 'x, y, z, w, kmin, kmax'),
    pyTVertexThickenerShader: shader('pyTVertexThickenerShader', (s, a, n) => {
      const { verts } = s;
      const isT = (v) => ((v.sv?.nature ?? 0) & NATURE.T_VERTEX) !== 0;
      const grow = new Array(verts.length).fill(1);
      verts.forEach((v, i) => { if (isT(v)) for (let k = -n + 1; k < n; k++) if (grow[i + k]) grow[i + k] = Math.max(grow[i + k], lerp(a, 1, Math.abs(k) / n)); });
      verts.forEach((v, i) => { v.thickness = v.thickness.map((w) => w * grow[i]); });
    }, 'a=1.5, n=3'),

    pySamplingShader: shader('pySamplingShader', (s, step) => s.resample(step), 'sampling'),
    pyBackboneStretcherShader: shader('pyBackboneStretcherShader', (s, l) => stretch(s, l), 'l'),
    pyBackboneStretcherNoCuspShader: shader('pyBackboneStretcherNoCuspShader', (s, l) => stretch(s, l, cusp), 'l'),
    pyLengthDependingBackboneStretcherShader: shader('pyLengthDependingBackboneStretcherShader', (s, k) => stretch(s, s.length * k), 'l'),
    pyTipRemoverShader: shader('pyTipRemoverShader', bent('TIP_REMOVER', (length) => ({ length, even: true })), 'l'),
    pyTVertexRemoverShader: shader('pyTVertexRemoverShader', (s) => {
      if (s.verts.length < 4) return;
      const isT = (v) => ((v.sv?.nature ?? 0) & NATURE.T_VERTEX) !== 0;
      if (isT(s.verts.at(-1))) s.verts = s.verts.slice(0, -1);
      if (isT(s.verts[0])) s.verts = s.verts.slice(1);
    }),
    pyHLRShader: shader('pyHLRShader', (s) => s.verts.forEach((v, i) => { if (qiOf(s.verts, i) > 0) v.visible = false; })),
    pySinusDisplacementShader: shader('pySinusDisplacementShader', (s, f, a) => { const n = s.verts.map((_, i) => right(s.verts, i)); s.verts.forEach((v, i) => { const k = a * (1 - 2 * Math.abs(v.u - 0.5)) * Math.cos(f * v.u * 2 * Math.PI); v.p2 = [v.p2[0] + n[i][0] * k, v.p2[1] + n[i][1] * k]; }); }, 'f, a'),
    pyPerlinNoise1DShader: shader('pyPerlinNoise1DShader', (s, f, a, o, seed) => noisy(f, a, o, seed, (v) => [v.s, 0.5])(s), 'freq=10, amp=10, oct=4, seed=-1'),
    pyPerlinNoise2DShader: shader('pyPerlinNoise2DShader', (s, f, a, o, seed) => noisy(f, a, o, seed, (v) => v.p2)(s), 'freq=10, amp=10, oct=4, seed=-1'),
    pyDiffusion2Shader: shader('pyDiffusion2Shader', (s, k, n) => { for (let r = 1; r < n; r++) s.verts.forEach((v, i, verts) => { const m = right(verts, i); const c = k * Math.abs(bend(verts, i)); v.p2 = [v.p2[0] + m[0] * c, v.p2[1] + m[1] * c]; }); }, 'lambda1, nbIter'),
    pyGuidingLineShader: shader('pyGuidingLineShader', (s) => {
      // The stroke turns about its middle until it is the straight line from end to end.
      const { verts } = s;
      const [a, b] = [verts[0].p2, verts.at(-1).p2];
      const l = dist2(a, b);
      const c = [verts.reduce((m, v) => m + v.p2[0], 0) / verts.length, verts.reduce((m, v) => m + v.p2[1], 0) / verts.length];
      const d = l > 1e-6 ? [(b[0] - a[0]) / l, (b[1] - a[1]) / l] : [0, 0];
      verts.forEach((v) => { const k = v.s - s.length / 2; v.p2 = [c[0] + d[0] * k, c[1] + d[1] * k]; });
    }),
    pyBluePrintCirclesShader: shader('pyBluePrintCirclesShader', (s, turns, kr, kc) => rounds(s, turns, kr, kc, true), 'turns=1, random_radius=3, random_center=5'),
    pyBluePrintEllipsesShader: shader('pyBluePrintEllipsesShader', (s, turns, kr, kc) => rounds(s, turns, kr, kc, false), 'turns=1, random_radius=3, random_center=5'),
    pyBluePrintSquaresShader: shader('pyBluePrintSquaresShader', (s, turns, l, k) => {
      const { x0, x1, y0, y1 } = box(s);
      const j = () => jitter(k);
      sides(s, turns, () => [[[x0 - l + j(), y0 + j()], [x1 + l + j(), y0 + j()]], [[x1 + j(), y0 - l + j()], [x1 + j(), y1 + l + j()]], [[x1 + l + j(), y1 + j()], [x0 - l + j(), y1 + j()]], [[x0 + j(), y1 + l + j()], [x0 + j(), y0 - l + j()]]]);
    }, 'turns=1, bb_len=10, bb_rand=0'),
    pyBluePrintDirectedSquaresShader: shader('pyBluePrintDirectedSquaresShader', (s, turns, l, mult) => {
      const { verts } = s;
      const c = [0, 1].map((k) => verts.reduce((m, v) => m + v.p2[k], 0) / verts.length);
      const spread = (j, k) => verts.reduce((m, v) => m + (v.p2[j] - c[j]) * (v.p2[k] - c[k]), 0) / verts.length;
      const [xx, yy, xy] = [spread(0, 0), spread(1, 1), spread(0, 1)];
      const turn = 0.5 * Math.atan2(2 * xy, xx - yy);
      const root = Math.hypot(xx - yy, 2 * xy) / 2;
      const [e1, e2] = [Math.sqrt(Math.max(0, (xx + yy) / 2 + root)) * mult, Math.sqrt(Math.max(0, (xx + yy) / 2 - root)) * mult];
      const place = (a, b) => [c[0] + a * Math.cos(turn) - b * Math.sin(turn), c[1] + a * Math.sin(turn) + b * Math.cos(turn)];
      sides(s, turns, () => [[place(-e1 - l, -e2), place(e1 + l, -e2)], [place(e1, -e2 - l), place(e1, e2 + l)], [place(e1 + l, e2), place(-e1 - l, e2)], [place(-e1, e2 + l), place(-e1, -e2 - l)]]);
    }, 'turns=1, bb_len=10, mult=1'),
  };

  // ───────────────────────────────────────── helpers

  const gen = (name, f) => native(name, (args, kwargs) => lazy(name, () => f(args, kwargs)));
  const strokeVerts = (s) => s.js.verts;
  const standing = (s, i) => { const it = new PyInstance(Interface0DIterator); it.js = { list: () => strokeVerts(s), i, dir: 1, started: false, kind: types.StrokeVertex }; return it; };
  /** The left-hand normal of a drawn line at a point, from where its points are now. */
  const drawnNormal = (list, i) => v2(normalAt(list, i));
  const here = (it) => [it.js.list(), it.js.i];
  const ranged = (d, lo, hi, norm) => flt(clamp(d, lo, hi) === d ? (d - lo) / (norm || 1) : d < lo ? 0 : (hi - lo) / (norm || 1));
  const BoundingBox = define('BoundingBox', null, {
    __init__: method('minimum, maximum', function init(a, b) { this.js = { a: Array.from(a, num), b: Array.from(b, num) }; return null; }),
    get minimum() { return v2(this.js.a); }, get maximum() { return v2(this.js.b); },
    get size() { return v2(this.js.b.map((x, k) => x - this.js.a[k])); },
    get corners() { return tuple([v2(this.js.a), v2(this.js.b)]); },
    inside(o) { return this.js.a.every((x, k) => x >= o.js.a[k]) && this.js.b.every((x, k) => x <= o.js.b[k]); },
  }, { from_sequence: native('from_sequence', ([seq]) => { const list = [...interp.iterate(seq)].map((p) => Array.from(p, num)); const [x, y] = [list.map((p) => p[0]), list.map((p) => p[1])]; return make(BoundingBox, [Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]); }) });
  const BoundedProperty = define('BoundedProperty', null, {
    __init__: method('min, max, delta=None', function init(a, b, d) { this.js = { a, b, d: d ?? b - a }; return null; }),
    get min() { return this.js.a; }, get max() { return this.js.b; }, get delta() { return this.js.d; },
    interpolate(x) { return clamp((num(x) - this.js.a) / (this.js.d || 1), 0, 1); },
  });
  const StrokeCollector = define('StrokeCollector', StrokeShader, {
    __init__() { this.js = []; return null; },
    get strokes() { return this.js; },
    shade(stroke) { this.js.push(stroke); return null; },
  });
  const ContextFunctions = {
    get_time_stamp: native('get_time_stamp', () => state.stamp),
    get_canvas_width: native('get_canvas_width', () => t.map().width),
    get_canvas_height: native('get_canvas_height', () => t.map().height),
    get_border: native('get_border', () => tuple([0, 0, t.map().width, t.map().height])),
    get_selected_fedge: native('get_selected_fedge', () => null),
    read_complete_view_map_pixel: native('read_complete_view_map_pixel', ([level, x, y]) => flt(read(4, num(level), [num(x), num(y)]))),
    read_directional_view_map_pixel: native('read_directional_view_map_pixel', ([way, level, x, y]) => flt(read(clamp(num(way), 0, 4), num(level), [num(x), num(y)]))),
    // Maps are made of the render itself: files can not be read by a script.
    load_map: native('load_map', ([source, name]) => {
      const makers = { lines: (level, p) => read(4, level, p), depth: (level, p) => depthAbout(t.map(), p, 2 ** level), density: (level, p) => densityAt(t.engine(), p, 2 ** level) };
      if (!makers[source]) raise('RuntimeError', "files can not be read here; load_map takes 'lines', 'depth' or 'density'");
      (state.maps ??= new Map()).set(name, makers[source]);
      return null;
    }),
    read_map_pixel: native('read_map_pixel', ([name, level, x, y]) => flt(readMap(name, num(level), [num(x), num(y)]))),
  };
  const turn = (a, b) => a[0] * b[1] - a[1] * b[0];
  const utils = {
    BoundingBox, BoundedProperty, StrokeCollector, ContextFunctions, integrate,
    getCurrentScene: native('getCurrentScene', () => interp.modules.bpy.context.scene),
    bound: native('bound', ([lo, x, hi]) => (num(x) < num(lo) ? lo : num(x) > num(hi) ? hi : x)),
    get_strokes: native('get_strokes', () => tuple(t.engine().strokes.map(t.strokeOf))),
    get_object_name: native('get_object_name', ([s]) => strokeVerts(s)[0]?.edge?.shape?.name ?? null),
    get_test_stroke: native('get_test_stroke', () => t.strokeOf(new Stroke([[0, 0], [50, 30], [100, 0], [150, 60]].map((p) => new StrokeVertex(p, [p[0], p[1], 0], null, null))))),
    get_chain_length: native('get_chain_length', ([ve, way]) => {
      const rule = new AlongNature({ selection: false, unvisited: false });
      let [e, v, sum] = [ve.js, way ? ve.js.last : ve.js.first, ve.js.length];
      for (let guard = 0; v && guard < 10000; guard++) { const next = rule.next(v, e); if (!next || next === ve.js) break; sum += next.length; v = next.first === v ? next.last : next.first; e = next; }
      return flt(sum);
    }),
    find_matching_vertex: native('find_matching_vertex', ([id, it]) => { for (const v of interp.iterate(it)) if (interp.equal(interp.getAttr(v, 'id'), id)) return v; return null; }),
    bounding_box: native('bounding_box', ([s]) => { const b = box(s.js); return tuple([v2([b.x0, b.y0]), v2([b.x1, b.y1])]); }),
    is_poly_clockwise: native('is_poly_clockwise', ([s]) => { const l = strokeVerts(s); let sum = 0; l.forEach((v, i) => { const w = l[(i + 1) % l.length]; sum += (w.p2[0] - v.p2[0]) * (w.p2[1] + v.p2[1]); }); return sum > 0; }),
    material_from_fedge: native('material_from_fedge', ([e]) => (e ? interp.getAttr(t.materialAtEdge(e.js), 'diffuse') : null)),
    curvature_from_stroke_vertex: native('curvature_from_stroke_vertex', ([v]) => (v.js.edge ? flt(t.curvatureAt(v.js)) : null)),
    stroke_curvature: gen('stroke_curvature', function* curve([it]) {
      const list = it.js.list();
      for (let i = it.js.i; i < list.length; i++) {
        if (!i || i === list.length - 1) { yield flt(0); continue; }
        const [a, p, b] = [list[i - 1].p2, list[i].p2, list[i + 1].p2];
        const product = dist2(a, p) * dist2(p, b) * dist2(a, b);
        yield flt(product ? (2 * Math.abs(turn([p[0] - a[0], p[1] - a[1]], [b[0] - a[0], b[1] - a[1]]))) / product : 0);
      }
    }),
    stroke_normal: gen('stroke_normal', function* normals([s]) { const l = strokeVerts(s); for (let i = 0; i < l.length; i++) yield drawnNormal(l, i); }),
    normal_at_I0D: native('normal_at_I0D', ([it]) => drawnNormal(...here(it))),
    angle_x_normal: native('angle_x_normal', ([it]) => flt(Math.acos(clamp(normalAt(...here(it))[0], -1, 1)))),
    rgb_to_bw: native('rgb_to_bw', ([r, g, b]) => flt(0.35 * num(r) + 0.45 * num(g) + 0.2 * num(b))),
    getSquareSegmentDistance: native('getSquareSegmentDistance', ([p, a, b]) => {
      const [q, u, w] = [p, a, b].map((x) => Array.from(x, num));
      const d = [w[0] - u[0], w[1] - u[1]];
      const k = clamp(((q[0] - u[0]) * d[0] + (q[1] - u[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1), 0, 1);
      return flt((q[0] - u[0] - d[0] * k) ** 2 + (q[1] - u[1] - d[1] * k) ** 2);
    }),
    simplify: native('simplify', ([points, limit]) => { const list = [...interp.iterate(points)]; return keepPoints(list.map((p) => Array.from(p, num)), num(limit)).map((i) => list[i]); }),
    phase_to_direction: native('phase_to_direction', ([n]) => Array.from({ length: num(n) }, (_, i) => { const k = i / (num(n) - 1 || 1); return tuple([flt(k), v2([Math.cos(2 * Math.PI * k), Math.sin(2 * Math.PI * k)])]); })),
    pairwise: gen('pairwise', function* pairs([list]) { let last = null; let first = true; for (const x of interp.iterate(list)) { if (!first) yield tuple([last, x]); last = x; first = false; } }),
    tripplewise: gen('tripplewise', function* threes([list]) { const all3 = [...interp.iterate(list)]; for (let i = 0; i < all3.length; i++) yield tuple([all3[i - 1] ?? null, all3[i], all3[i + 1] ?? null]); }),
    iter_distance_along_stroke: gen('iter_distance_along_stroke', function* lengths([s]) { for (const v of strokeVerts(s)) yield flt(v.s); }),
    iter_t2d_along_stroke: gen('iter_t2d_along_stroke', function* shares([s]) { for (const v of strokeVerts(s)) yield flt(v.u); }),
    iter_distance_from_camera: gen('iter_distance_from_camera', function* far([s, lo, hi, norm]) { for (const v of strokeVerts(s)) yield tuple([t.wrap(types.StrokeVertex, v), ranged(v3.len(v.p3), num(lo), num(hi), num(norm))]); }),
    iter_distance_from_object: gen('iter_distance_from_object', function* from([s, at, lo, hi, norm]) { const p = t.map().view.toCamera(Array.from(at, num)); for (const v of strokeVerts(s)) yield tuple([t.wrap(types.StrokeVertex, v), ranged(v3.dist(v.p3, p), num(lo), num(hi), num(norm))]); }),
    iter_material_value: gen('iter_material_value', function* values([s, f, name]) { const l = strokeVerts(s); for (let i = 0; i < l.length; i++) { const m = f ? ask(f, standing(s, i)).js : materialAt(state.map, l[i].edge); yield tuple([t.wrap(types.StrokeVertex, l[i]), flt(materialValue(m, name))]); } }),
    Interface0DIterator, Stroke: types.Stroke, StrokeShader, StrokeVertexIterator: types.StrokeVertexIterator, Vector: interp.modules.mathutils.Vector,
  };
  utils.simplifyDouglasPeucker = utils.simplify;
  chainingiterators.CF = ContextFunctions;
  chainingiterators.get_chain_length = utils.get_chain_length;
  chainingiterators.find_matching_vertex = utils.find_matching_vertex;
  const functions = { ...functions0, ...functions1, integrate, CF: ContextFunctions, IntegrationType: types.IntegrationType };
  Object.assign(predicates, { Id: types.Id, IntegrationType: types.IntegrationType, Nature: types.Nature, TVertex: types.TVertex, Interface0DIterator, UnaryPredicate0D, UnaryPredicate1D, BinaryPredicate1D });
  Object.assign(shaders, { StrokeShader, StrokeAttribute: types.StrokeAttribute, StrokeVertex: types.StrokeVertex, StrokeVertexIterator: types.StrokeVertexIterator, Interface0DIterator, Nature: types.Nature });
  return { functions, predicates, chainingiterators, shaders, utils };
}
