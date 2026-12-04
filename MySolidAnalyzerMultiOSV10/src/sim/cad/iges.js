// IGES (5.3) surfaces as triangles: trimmed surfaces (144) and bounded faces of B-rep solids (186 / 510 / 508),
// over planes (108, 190), surfaces of revolution (120), tabulated cylinders (122), rational B-spline surfaces
// (128) and the analytic surfaces of 5.3 (192 cylinder, 194 cone, 196 sphere, 198 torus); boundary curves:
// lines (110), circular arcs (100), composite curves (102), copious data (106), rational B-splines (126),
// curves on surfaces (142), with transformation matrices (124). Edges two faces share are found by their
// geometry and sampled once, so the surfaces close up; the pieces that close are the solids, in mm.
import { add, dist, dot, evalCurve, evalSurface, frame, invertCurve, norm, scale, sub, unit } from './geom.js';
import { edgeParams, sampleCurve, tessellateFace } from './tessellate.js';
import { meshStats, orientTriangles } from './step.js';

export class IgesError extends Error {}

const UNITS = { 1: 25.4, 2: 1, 4: 304.8, 5: 1609344, 6: 1000, 7: 1e6, 8: 0.0254, 9: 1e-3, 10: 10, 11: 2.54e-5 };

/** Reads an IGES file: { unit, solids: [{ name, positions, faces, failed }], notes }. */
export function readIges(text, opts = {}) {
  const lines = text.split(/\r?\n/).filter((l) => l.length >= 73);
  const sec = (c) => lines.filter((l) => l[72] === c);
  const G = sec('G').map((l) => l.slice(0, 72)).join('');
  const D = sec('D');
  const P = sec('P');
  if (!D.length || !P.length) throw new IgesError('cad.notIges');
  // Global section: delimiters, then fields; 14 = unit flag, 13 = model scale.
  let pd = ','; let rd = ';';
  if (G.startsWith('1H')) { pd = G[2]; if (G[4] === '1' && G[5] === 'H') rd = G[6]; }
  const g = splitParams(G, pd, rd);
  const unit = (UNITS[Math.round(num(g[13]) || 2)] ?? 1) * (num(g[12]) || 1);
  // Directory entries (two lines each), parameter data by pointer.
  const ents = new Map();
  for (let i = 0; i + 1 < D.length; i += 2) {
    const a = D[i]; const b = D[i + 1];
    const f = (l, k) => l.slice(8 * k, 8 * k + 8).trim();
    const id = 2 * (i / 2) + 1;
    ents.set(id, { id, type: Number(f(a, 0)), pdata: Number(f(a, 1)), transform: Number(f(a, 6)) || 0, status: f(a, 8), lines: Number(f(b, 3)), form: Number(f(b, 4)) || 0, label: f(b, 7) });
  }
  const pByDe = new Map();
  for (const l of P) { const de = Number(l.slice(64, 72)); pByDe.set(de, (pByDe.get(de) ?? '') + l.slice(0, 64)); }
  for (const e of ents.values()) e.p = splitParams(pByDe.get(e.id) ?? '', pd, rd).slice(1);
  const R = new IgesReader(ents, unit, opts);
  return R.read();
}

function splitParams(s, pd, rd) {
  const out = [];
  let i = 0; let cur = '';
  while (i < s.length) {
    const c = s[i];
    // Hollerith string nH…
    if (/[0-9]/.test(c) && cur.trim() === '') {
      const m = /^(\d+)H/.exec(s.slice(i));
      if (m) { const n = Number(m[1]); out.push(s.slice(i + m[0].length, i + m[0].length + n)); i += m[0].length + n; while (i < s.length && s[i] !== pd && s[i] !== rd) i++; if (s[i] === rd) break; i++; cur = ''; continue; }
    }
    if (c === pd) { out.push(cur.trim()); cur = ''; i++; continue; }
    if (c === rd) { out.push(cur.trim()); cur = ''; break; }
    cur += c; i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const num = (v) => (v === undefined || v === '' ? 0 : Number(String(v).replace(/[dD]/, 'e')));

class IgesReader {
  constructor(ents, unit, opts) { this.ents = ents; this.L = unit; this.opts = opts; this.notes = []; this.edgeCache = new Map(); this.cache = new Map(); }
  ent(de) { const e = this.ents.get(Number(de)); if (!e) throw new IgesError(`cad.missing:D${de}`); return e; }
  noteOnce(m) { if (!this.notes.includes(m)) this.notes.push(m); }

  /** The entity's transformation (3 × 4, row-major), chained. */
  matrix(e) {
    if (!e.transform) return null;
    const t = this.ent(e.transform);
    const p = t.p.map(num);
    let M = [p[0], p[1], p[2], p[3] * this.L, p[4], p[5], p[6], p[7] * this.L, p[8], p[9], p[10], p[11] * this.L];
    const outer = this.matrix(t);
    if (outer) M = mul(outer, M);
    return M;
  }
  pt(xyz, M) { const p = xyz.map((v) => v * this.L); return M ? apply(M, p) : p; }
  vec(xyz, M) { return M ? unit(applyR(M, xyz)) : unit(xyz); }

  // ───────────────────────── curves (model space)

  curves(de) {
    // A list of simple curves (composites flattened).
    const e = this.ent(de);
    const M = this.matrix(e);
    const p = e.p;
    switch (e.type) {
      case 102: return p.slice(1, 1 + num(p[0])).flatMap((d) => this.curves(d));
      case 110: { const a = this.pt([num(p[0]), num(p[1]), num(p[2])], M); const b = this.pt([num(p[3]), num(p[4]), num(p[5])], M); return [{ c: { type: 'line', p: a, d: sub(b, a) }, t: [0, 1] }]; }
      case 100: {
        const z = num(p[0]);
        const c = [num(p[1]), num(p[2]), z]; const s = [num(p[3]), num(p[4]), z]; const en = [num(p[5]), num(p[6]), z];
        const r = Math.hypot(s[0] - c[0], s[1] - c[1]) * this.L;
        const o = this.pt(c, M);
        const f = { o, x: M ? applyR(M, [1, 0, 0]) : [1, 0, 0], y: M ? applyR(M, [0, 1, 0]) : [0, 1, 0], z: M ? applyR(M, [0, 0, 1]) : [0, 0, 1] };
        let t0 = Math.atan2(s[1] - c[1], s[0] - c[0]); let t1 = Math.atan2(en[1] - c[1], en[0] - c[0]);
        while (t1 <= t0 + 1e-12) t1 += 2 * Math.PI;
        if (Math.hypot(s[0] - en[0], s[1] - en[1]) < 1e-12 * (1 + r)) t1 = t0 + 2 * Math.PI;
        return [{ c: { type: 'circle', f, r }, t: [t0, t1] }];
      }
      case 106: {
        const ip = num(p[0]); const n = num(p[1]);
        const pts = [];
        if (ip === 1) { const z = num(p[2]); for (let k = 0; k < n; k++) pts.push(this.pt([num(p[3 + 2 * k]), num(p[4 + 2 * k]), z], M)); } else { const st = ip === 3 ? 6 : 3; for (let k = 0; k < n; k++) pts.push(this.pt([num(p[2 + st * k]), num(p[3 + st * k]), num(p[4 + st * k])], M)); }
        return [{ c: { type: 'polyline', pts }, t: [0, pts.length - 1] }];
      }
      case 126: {
        const K = num(p[0]); const deg = num(p[1]);
        const nk = K + deg + 2;
        const knots = p.slice(6, 6 + nk).map(num);
        const w = p.slice(6 + nk, 6 + nk + K + 1).map(num);
        const base = 6 + nk + K + 1;
        const pts = Array.from({ length: K + 1 }, (_, i) => this.pt([num(p[base + 3 * i]), num(p[base + 3 * i + 1]), num(p[base + 3 * i + 2])], M));
        const t0 = num(p[base + 3 * (K + 1)]); const t1 = num(p[base + 3 * (K + 1) + 1]);
        const rational = num(p[4]) === 0 && w.some((x) => Math.abs(x - w[0]) > 1e-12);
        return [{ c: { type: 'bspline', deg, pts, w: rational ? w : null, knots }, t: [t0, t1] }];
      }
      case 142: return this.curves(p[3] && num(p[3]) ? p[3] : p[2]);
      default: throw new IgesError(`cad.unsupportedCurve:${e.type}`);
    }
  }

  /** One point for every curve end within the snap distance (the faces' copies of a vertex differ in the last digits). */
  vertexAt(p) {
    this.vertices ??= new Map();
    const g = p.map((v) => Math.round(v / (this.snap * 10)));
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const q = this.vertices.get(`${g[0] + dx},${g[1] + dy},${g[2] + dz}`);
      if (q && dist(q, p) <= this.snap * 10) return q;
    }
    this.vertices.set(g.join(','), p);
    return p;
  }

  /** Points of a simple curve between its parameters, shared with any other curve of the same geometry. */
  points(item) {
    const { c, t } = item;
    const a = this.vertexAt(evalCurve(c, t[0])); const b = this.vertexAt(evalCurve(c, t[1])); // Points by arc length (two copies of an edge may be parametrised differently, or reversed).
    const along = arcPoints(c, t, [0.25, 0.5, 0.75]);
    const m = this.vertexAt(along[1]);
    const quarter = along[0];
    const k = (p) => p.map((v) => Math.round(v / this.snap)).join(',');
    const ka = k(a); const kb = k(b); const km = k(m);
    const key = ka < kb ? `${ka}|${kb}|${km}` : `${kb}|${ka}|${km}`;
    const hit = this.edgeCache.get(key);
    if (hit) {
      // A closed curve (its ends are one point): the direction from its quarter point.
      const same = ka !== kb ? hit.from === ka : dist(quarter, hit.quarter) < dist(quarter, hit.threeQuarter);
      return { key, points: same ? hit.points : [...hit.points].reverse() };
    }
    const pts = c.type === 'line' ? [a, b] : c.type === 'circle' ? this.circlePoints(c, t) : sampleCurve(c, t[0], t[1], this.tol, this.maxAngle).map((x) => evalCurve(c, x));
    // Every boundary point one point for all the faces (copies differ in the last digits).
    for (let i = 1; i < pts.length - 1; i++) pts[i] = this.vertexAt(pts[i]);
    pts[0] = a; pts[pts.length - 1] = b;
    this.edgeCache.set(key, { from: ka, points: pts, quarter, threeQuarter: along[2] });
    return { key, points: pts };
  }

  /**
   * A circular arc at angles fixed by the circle alone (its centre, axis line and radius), so two faces that
   * each carry their own copy of the edge — another start angle, the other way round — get the same points.
   */
  circlePoints(c, t) {
    let z = c.f.z;
    const k = Math.abs(z[0]) > 1e-9 ? 0 : Math.abs(z[1]) > 1e-9 ? 1 : 2;
    if (z[k] < 0) z = scale(z, -1);
    const F = frame(c.f.o, z);
    const ang = (p) => { const d = sub(p, F.o); return Math.atan2(dot(d, F.y), dot(d, F.x)); };
    const bySag = c.r > this.tol ? 2 * Math.acos(Math.max(-1, 1 - this.tol / c.r)) : 2 * Math.PI;
    const n = Math.max(3, Math.ceil((2 * Math.PI) / Math.min(this.maxAngle, bySag)));
    const step = (2 * Math.PI) / n;
    const a = evalCurve(c, t[0]); const b = evalCurve(c, t[1]);
    // Travel direction in the canonical frame and the canonical angles strictly between the ends.
    const dir = (dot(c.f.z, z) > 0) ? 1 : -1;
    const th0 = ang(a);
    const span = t[1] - t[0];
    const out = [a];
    const first = dir > 0 ? Math.floor(th0 / step + 1e-9) + 1 : Math.ceil(th0 / step - 1e-9) - 1;
    for (let j = first; ; j += dir) {
      const th = j * step;
      const along = (th - th0) * dir;
      if (along >= span - 1e-9) break;
      out.push(add(F.o, add(scale(F.x, c.r * Math.cos(th)), scale(F.y, c.r * Math.sin(th)))));
    }
    out.push(b);
    return out;
  }

  // ───────────────────────── surfaces

  surface(de) {
    const e = this.ent(de);
    const M = this.matrix(e);
    const p = e.p;
    switch (e.type) {
      case 108: {
        const n = this.vec([num(p[0]), num(p[1]), num(p[2])], M);
        const d = num(p[3]) * this.L / Math.max(1e-300, Math.hypot(num(p[0]), num(p[1]), num(p[2])));
        const o0 = scale(unit([num(p[0]), num(p[1]), num(p[2])]), d);
        return { type: 'plane', f: frame(M ? apply(M, o0) : o0, n) };
      }
      case 190: { const o = this.point116(p[0], M); const n = this.dir123(p[1], M); const x = num(p[2]) ? this.dir123(p[2], M) : null; return { type: 'plane', f: frame(o, n, x) }; }
      case 192: { const o = this.point116(p[0], M); const z = this.dir123(p[1], M); const r = num(p[2]) * this.L; const x = num(p[3]) ? this.dir123(p[3], M) : null; return { type: 'cylinder', f: frame(o, z, x), r }; }
      case 194: { const o = this.point116(p[0], M); const z = this.dir123(p[1], M); const r = num(p[2]) * this.L; const a = (num(p[3]) * Math.PI) / 180; const x = num(p[4]) ? this.dir123(p[4], M) : null; return { type: 'cone', f: frame(o, z, x), r, a }; }
      case 196: { const o = this.point116(p[0], M); const r = num(p[1]) * this.L; const z = num(p[2]) ? this.dir123(p[2], M) : [0, 0, 1]; const x = num(p[3]) ? this.dir123(p[3], M) : null; return { type: 'sphere', f: frame(o, z, x), r }; }
      case 198: { const o = this.point116(p[0], M); const z = this.dir123(p[1], M); const R = num(p[2]) * this.L; const r = num(p[3]) * this.L; const x = num(p[4]) ? this.dir123(p[4], M) : null; return { type: 'torus', f: frame(o, z, x), R, r }; }
      case 120: {
        const axis = this.curves(p[0])[0].c;
        const genItem = this.curves(p[1])[0];
        const gen = genItem.c;
        const tr = (c) => (M ? transformCurve(c, M) : c);
        const ax = tr(axis);
        // The generatrix only over its own piece (a circle's other half would give the same radius and height).
        return { type: 'revolution', curve: tr(gen), f: frame(ax.p, ax.d), angles: [num(p[2]), num(p[3])], range: genItem.t[0] <= genItem.t[1] ? genItem.t : [genItem.t[1], genItem.t[0]] };
      }
      case 122: {
        const dir = this.curves(p[0])[0];
        const c = M ? transformCurve(dir.c, M) : dir.c;
        const start = evalCurve(c, dir.t[0]);
        const end = this.pt([num(p[1]), num(p[2]), num(p[3])], M);
        return { type: 'extrusion', curve: c, d: sub(end, start) };
      }
      case 128: {
        const K1 = num(p[0]); const K2 = num(p[1]); const M1 = num(p[2]); const M2 = num(p[3]);
        const n1 = K1 + M1 + 2; const n2 = K2 + M2 + 2;
        let i = 9;
        const uK = p.slice(i, i + n1).map(num); i += n1;
        const vK = p.slice(i, i + n2).map(num); i += n2;
        const nw = (K1 + 1) * (K2 + 1);
        const W = p.slice(i, i + nw).map(num); i += nw;
        const pts = Array.from({ length: K1 + 1 }, () => new Array(K2 + 1));
        const w = Array.from({ length: K1 + 1 }, () => new Array(K2 + 1));
        for (let b = 0; b <= K2; b++) for (let a = 0; a <= K1; a++) { const q = b * (K1 + 1) + a; pts[a][b] = this.pt([num(p[i + 3 * q]), num(p[i + 3 * q + 1]), num(p[i + 3 * q + 2])], M); w[a][b] = W[q]; }
        const rational = num(p[6]) === 0 && W.some((x) => Math.abs(x - W[0]) > 1e-12);
        const s = { type: 'bspline', uDeg: M1, vDeg: M2, pts, w: rational ? w : null, uKnots: uK, vKnots: vK, uClosed: false, vClosed: false };
        const near = (x, y) => dist(x, y) < 1e-7 * (1 + norm(x));
        s.uClosed = pts[0].every((q, j) => near(q, pts.at(-1)[j]));
        s.vClosed = pts.every((row) => near(row[0], row.at(-1)));
        return s;
      }
      case 144: return this.surface(p[0]);
      default: throw new IgesError(`cad.unsupportedSurface:${e.type}`);
    }
  }
  point116(de, M) { const e = this.ent(de); const q = this.pt([num(e.p[0]), num(e.p[1]), num(e.p[2])], this.matrix(e)); return M ? apply(M, q) : q; }
  dir123(de, M) { const e = this.ent(de); let d = [num(e.p[0]), num(e.p[1]), num(e.p[2])]; const Me = this.matrix(e); if (Me) d = applyR(Me, d); return M ? unit(applyR(M, d)) : unit(d); }

  /** A boundary (a 142 curve or composite) as loop segments. */
  loop(de) {
    const items = this.curves(de);
    return { segs: items.map((it) => { const r = this.points(it); return { edge: r.key, points: r.points }; }) };
  }

  /** A face of a trimmed surface (144): its surface, outer boundary and holes. */
  trimmed(e) {
    const p = e.p;
    const surface = this.surface(p[0]);
    const n1 = num(p[1]); const n2 = num(p[2]);
    const loops = [];
    if (n1) loops.push(this.loop(p[3]));
    else loops.push(this.domainLoop(surface));
    for (let k = 0; k < n2; k++) loops.push(this.loop(p[4 + k]));
    return { surface, sense: true, loops };
  }

  /** The natural boundary of an untrimmed surface (its parameter box) as a loop. */
  domainLoop(s) {
    let box;
    if (s.type === 'bspline') box = [[s.uKnots[s.uDeg], s.uKnots[s.pts.length]], [s.vKnots[s.vDeg], s.vKnots[s.pts[0].length]]];
    else if (s.type === 'revolution') { const r = [0, 1]; box = [s.angles ?? [0, 2 * Math.PI], s.curve.type === 'line' ? r : [s.curve.knots?.[s.curve.deg] ?? 0, s.curve.knots?.[s.curve.pts.length] ?? 1]]; }
    else if (s.type === 'extrusion') box = [s.curve.type === 'line' ? [0, 1] : [s.curve.knots?.[s.curve.deg] ?? 0, s.curve.knots?.[s.curve.pts?.length] ?? 2 * Math.PI], [0, 1]];
    else throw new IgesError('cad.unboundedSurface');
    const side = (u0, v0, u1, v1) => {
      // An iso-line of the surface, in even steps.
      const n = 24;
      const pts = Array.from({ length: n + 1 }, (_, k) => evalSurface(s, u0 + ((u1 - u0) * k) / n, v0 + ((v1 - v0) * k) / n));
      const key = `iso|${pts[0].map((v) => v.toFixed(6))}|${pts[n].map((v) => v.toFixed(6))}|${pts[n >> 1].map((v) => v.toFixed(6))}`;
      return { edge: key, points: pts };
    };
    const [[u0, u1], [v0, v1]] = box;
    return { segs: [side(u0, v0, u1, v0), side(u1, v0, u1, v1), side(u1, v1, u0, v1), side(u0, v1, u0, v0)].filter((sg) => dist(sg.points[0], sg.points.at(-1)) > 0 || sg.points.some((q) => dist(q, sg.points[0]) > 0)) };
  }

  read() {
    const faces = [...this.ents.values()].filter((e) => e.type === 144);
    const brepFaces = [...this.ents.values()].filter((e) => e.type === 510);
    if (!faces.length && !brepFaces.length) throw new IgesError('cad.noSolids');
    // Tolerances from the model size.
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (const e of this.ents.values()) {
      if (e.type === 110) for (const k of [0, 3]) { const q = this.pt([num(e.p[k]), num(e.p[k + 1]), num(e.p[k + 2])], this.matrix(e)); for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); } }
      if (e.type === 126 || e.type === 128) { try { const pts = e.type === 126 ? this.curves(e.id)[0].c.pts : this.surface(e.id).pts.flat(); for (const q of pts) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); } } catch { /* later */ } }
      if (e.type === 100) { try { const it = this.curves(e.id)[0]; for (const tt of [0, 0.25, 0.5, 0.75, 1]) { const q = evalCurve(it.c, it.t[0] + (it.t[1] - it.t[0]) * tt); for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); } } } catch { /* later */ } }
    }
    const diag = Number.isFinite(lo[0]) ? Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])) : 100;
    const q = { coarse: [3e-3, 15], normal: [1e-3, 9], fine: [3e-4, 5] }[this.opts.quality ?? 'normal'];
    this.tol = diag * q[0]; this.maxAngle = (q[1] * Math.PI) / 180; this.snap = diag * 1e-7; this.maxLen = diag;
    const positions = [];
    let failed = 0;
    const all = faces.map((e) => () => this.trimmed(e));
    for (const e of brepFaces) all.push(...this.brepFaces(e));
    for (const make of all) {
      let tri = null;
      try { tri = tessellateFace(make(), { tol: this.tol, maxLen: this.maxLen, maxAngle: this.maxAngle }); } catch (error) { this.noteOnce(String(error?.message ?? error)); }
      if (!tri) { failed++; continue; }
      for (const v of tri.positions) positions.push(v);
    }
    if (!positions.length) throw new IgesError(this.notes[0] ?? 'cad.noSolids');
    // Pieces that hang together by their edges are the solids, each wound outward.
    const pieces = splitPieces(positions);
    const solids = pieces.map((pos, i) => {
      orientTriangles(pos);
      return { name: pieces.length > 1 ? `#${i + 1}` : '', positions: Float64Array.from(pos), faces: all.length, failed };
    });
    return { unit: this.L, solids, notes: this.notes };
  }

  /** Faces of a B-rep face entity (510): its surface and loops (508) of edges (504) over vertices (502). */
  brepFaces(e) {
    const p = e.p;
    const n = num(p[1]);
    return [() => {
      const surface = this.surface(p[0]);
      const loops = [];
      for (let k = 0; k < n; k++) loops.push(this.brepLoop(p[3 + k]));
      return { surface, sense: true, loops };
    }];
  }
  brepLoop(de) {
    const e = this.ent(de);
    const p = e.p;
    const n = num(p[0]);
    const segs = [];
    let i = 1;
    for (let k = 0; k < n; k++) {
      const type = num(p[i]); const list = p[i + 1]; const idx = num(p[i + 2]); const orient = num(p[i + 3]); const npc = num(p[i + 4]);
      i += 5 + npc * 2;
      if (type !== 0) continue; // a vertex loop
      const edges = this.ent(list);
      const ep = edges.p;
      const base = 1 + (idx - 1) * 5;
      const curveDe = ep[base]; const sv = this.vertex(ep[base + 1], num(ep[base + 2])); const tv = this.vertex(ep[base + 3], num(ep[base + 4]));
      const c = this.curves(curveDe)[0].c;
      const [t0, t1] = edgeParams(c, sv, tv, true, invertCurve);
      const key = `b${list}:${idx}`;
      let pts = this.cache.get(key);
      if (!pts) { pts = c.type === 'line' ? [sv, tv] : sampleCurve(c, t0, t1, this.tol, this.maxAngle).map((t) => evalCurve(c, t)); pts[0] = sv; pts[pts.length - 1] = tv; this.cache.set(key, pts); }
      segs.push({ edge: key, points: orient ? pts : [...pts].reverse() });
    }
    return { segs };
  }
  vertex(de, k) { const e = this.ent(de); const b = 1 + (k - 1) * 3; return this.pt([num(e.p[b]), num(e.p[b + 1]), num(e.p[b + 2])], this.matrix(e)); }
}

/** Points at fractions of a curve's length between two parameters. */
function arcPoints(c, t, fractions) {
  if (c.type === 'line' || c.type === 'circle') return fractions.map((f) => evalCurve(c, t[0] + (t[1] - t[0]) * f));
  const n = 128;
  const pts = Array.from({ length: n + 1 }, (_, k) => evalCurve(c, t[0] + ((t[1] - t[0]) * k) / n));
  const len = [0];
  for (let k = 1; k <= n; k++) len.push(len[k - 1] + dist(pts[k - 1], pts[k]));
  return fractions.map((f) => {
    const want = f * len[n];
    let k = 1; while (k < n && len[k] < want) k++;
    const s = (want - len[k - 1]) / Math.max(1e-300, len[k] - len[k - 1]);
    return [0, 1, 2].map((i) => pts[k - 1][i] + (pts[k][i] - pts[k - 1][i]) * s);
  });
}

function transformCurve(c, M) {
  switch (c.type) {
    case 'line': return { ...c, p: apply(M, c.p), d: applyR(M, c.d) };
    case 'circle': return { ...c, f: { o: apply(M, c.f.o), x: applyR(M, c.f.x), y: applyR(M, c.f.y), z: applyR(M, c.f.z) } };
    case 'bspline': case 'polyline': return { ...c, pts: c.pts.map((p) => apply(M, p)) };
    default: return c;
  }
}

/** Triangles grouped into the pieces they form through shared edges. */
function splitPieces(pos) {
  const n = pos.length / 9;
  const key = (i) => `${pos[i]},${pos[i + 1]},${pos[i + 2]}`;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const owner = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const kk = key(9 * t + 3 * k);
    const o = owner.get(kk);
    if (o === undefined) owner.set(kk, t); else parent[find(t)] = find(o);
  }
  const groups = new Map();
  for (let t = 0; t < n; t++) { const r = find(t); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
  return [...groups.values()].map((ts) => { const out = []; for (const t of ts) for (let k = 0; k < 9; k++) out.push(pos[9 * t + k]); return out; })
    .filter((p) => Math.abs(meshStats(p).volume) > 0);
}

const apply = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
const applyR = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2], M[4] * p[0] + M[5] * p[1] + M[6] * p[2], M[8] * p[0] + M[9] * p[1] + M[10] * p[2]];
function mul(A, B) {
  const r = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[4 * i + j] = A[4 * i] * B[j] + A[4 * i + 1] * B[4 + j] + A[4 * i + 2] * B[8 + j];
    r[4 * i + 3] = A[4 * i] * B[3] + A[4 * i + 1] * B[7] + A[4 * i + 2] * B[11] + A[4 * i + 3];
  }
  return r;
}
