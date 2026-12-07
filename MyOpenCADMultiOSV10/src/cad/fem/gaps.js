// FEM helpers for the last analysis commands (no kernel, no DOM): gear and pulley loads, multilinear hardening
// curves, a homogenised reinforced material, boundary-layer sizes, node / element regions, implicit functions for
// region clips and function cuts, stress linearisation along a line, histograms, flux fields of a potential, the
// electric (Maxwell) force on electrodes, a 3D magnetic field of permanent magnets (reduced scalar potential) and 2D
// time-harmonic eddy currents (complex A_z).
//
// Units: mm, N, N·mm, MPa, Pa, V, A, T, Hz, S/m, kg/m³.

import { selectFaces, integrateFaces, elementX, modelGraph } from './model.js';
import { conductionMatrix, ruleOf, ruleDerivatives, gradients } from './elements.js';
import { nodeGraph, csrFromGraph, assemble, applyDirichlet, multiply, solveSystem, diagonal } from './sparse.js';
import { isoSurface } from './post.js';
import { MU0 } from './plane.js';
import { edgesWithTags } from './mesh2d.js';

const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const reject = (v, a) => { const d = dot(v, a); return [v[0] - d * a[0], v[1] - d * a[1], v[2] - d * a[2]]; };
const anyPerp = (a) => unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]));

// ───────────────────────── gears and pulleys

/**
 * Tooth forces of a gear transmitting a torque T (N·mm) on a pitch diameter d (mm): tangential Ft = 2T/d, radial
 * Fr = Ft·tan α / cos β, axial Fa = Ft·tan β (α the normal pressure angle, β the helix angle, degrees).
 */
export function gearForces({ torque = 0, diameter = 1, pressureAngle = 20, helixAngle = 0 } = {}) {
  const d = Number(diameter) > 0 ? Number(diameter) : 1, T = Number(torque) || 0;
  const a = ((Number(pressureAngle) || 0) * Math.PI) / 180, b = ((Number(helixAngle) || 0) * Math.PI) / 180;
  const Ft = (2 * T) / d, Fr = (Math.abs(Ft) * Math.tan(a)) / Math.max(1e-9, Math.cos(b)), Fa = Ft * Math.tan(b);
  return { tangential: Ft, radial: Fr, axial: Fa, total: Math.hypot(Ft, Fr, Fa) };
}

/**
 * The tooth load of a gear as a remote force: at the pitch point (centre + d/2 toward the mating gear), the
 * tangential part turning the gear about its axis by +T, the radial part pushing toward the centre, the axial part
 * along the axis. Returns { point, force, forces, moment (about the centre) }.
 */
export function gearLoad({ center = [0, 0, 0], axis = [0, 0, 1], toward = [1, 0, 0], ...rest } = {}) {
  const a = unit(axis.map(Number));
  let r = reject(toward.map(Number), a);
  r = Math.hypot(...r) > 1e-12 ? unit(r) : anyPerp(a);
  const t = cross(a, r), f = gearForces(rest), d = Number(rest.diameter) > 0 ? Number(rest.diameter) : 1;
  const point = center.map((c, k) => Number(c) + (r[k] * d) / 2);
  const force = [0, 1, 2].map((k) => f.tangential * t[k] - f.radial * r[k] + f.axial * a[k]);
  const arm = point.map((p, k) => p - center[k]);
  return { point, force, forces: f, moment: cross(arm, force) };
}

/**
 * Belt forces on a pulley (open belt): torque T (N·mm) on diameter D, the other pulley's diameter D2 at a centre
 * distance C, belt friction μ. Wrap angle θ = π − 2·asin((D2 − D) / 2C); tensions T1 − T2 = 2T/D and T1 = T2·e^{μθ}
 * (Euler–Eytelwein). Returns { wrap (rad), tight, slack, resultant }.
 */
export function beltTensions({ torque = 0, diameter = 100, otherDiameter = 100, centerDistance = 500, friction = 0.3 } = {}) {
  const D = Number(diameter) > 0 ? Number(diameter) : 1, D2 = Number(otherDiameter) > 0 ? Number(otherDiameter) : D;
  const C = Math.max(Number(centerDistance) || 0, Math.abs(D2 - D) / 2 + 1e-6);
  const phi = Math.asin(Math.max(-1, Math.min(1, (D2 - D) / (2 * C))));
  const wrap = Math.PI - 2 * phi, e = Math.exp(Math.max(0, Number(friction) || 0) * wrap);
  const dT = (2 * Math.abs(Number(torque) || 0)) / D;
  const slack = e > 1 + 1e-12 ? dT / (e - 1) : Infinity, tight = slack * e;
  return { wrap, phi, tight, slack, difference: dT };
}

/**
 * The belt load of a pulley as a remote force at its centre: both strands pull toward the other pulley, each tilted
 * by φ from the centre line; the torque turns the pulley about its axis. Returns { point, force, moment, tensions }.
 */
export function pulleyLoad({ center = [0, 0, 0], axis = [0, 0, 1], toward = [1, 0, 0], ...rest } = {}) {
  const a = unit(axis.map(Number));
  let u = reject(toward.map(Number), a);
  u = Math.hypot(...u) > 1e-12 ? unit(u) : anyPerp(a);
  const w = cross(a, u), b = beltTensions(rest);
  const c = Math.cos(b.phi), s = Math.sin(b.phi);
  // The tight strand on the side the torque pulls from.
  const sign = (Number(rest.torque) || 0) >= 0 ? 1 : -1;
  const d1 = [0, 1, 2].map((k) => c * u[k] + sign * s * w[k]), d2 = [0, 1, 2].map((k) => c * u[k] - sign * s * w[k]);
  const T1 = Number.isFinite(b.tight) ? b.tight : 0, T2 = Number.isFinite(b.slack) ? b.slack : 0;
  const force = [0, 1, 2].map((k) => T1 * d1[k] + T2 * d2[k]);
  const moment = a.map((x) => x * (Number(rest.torque) || 0));
  return { point: center.map(Number), force, moment, tensions: b };
}

/** A rigid motion u(x) = u0 + θ × (x − c) (small rotation θ in radians). */
export const rigidDisplacement = (x, center, u0, rot) => { const r = [x[0] - center[0], x[1] - center[1], x[2] - center[2]], c = cross(rot, r); return [u0[0] + c[0], u0[1] + c[1], u0[2] + c[2]]; };

// ───────────────────────── multilinear hardening

/**
 * Yield points as text, one "stress, plastic strain" pair per line (MPa, -): sorted by plastic strain, the first at
 * plastic strain 0 (the initial yield). Returns [[plasticStrain, stress], …] (empty when there are none).
 */
export function parseYieldPoints(text) {
  const pts = [];
  for (const line of String(text ?? '').split(/[\n;]+/)) {
    const nums = line.split(/[\s,]+/).filter(Boolean).map(Number);
    if (nums.length >= 2 && nums.every(Number.isFinite)) pts.push([Math.max(0, nums[1]), nums[0]]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const p of pts) if (!out.length || p[0] > out.at(-1)[0] + 1e-15) out.push(p);
  if (out.length && out[0][0] > 0) out.unshift([0, out[0][1]]);
  return out;
}

/** The yield stress and its slope (hardening modulus) at an equivalent plastic strain on a curve. */
export function curveYield(curve, q) {
  if (!curve?.length) return { s: Infinity, h: 0 };
  if (curve.length === 1) return { s: curve[0][1], h: 0 };
  let i = 1;
  while (i < curve.length - 1 && q > curve[i][0]) i++;
  const [e0, s0] = curve[i - 1], [e1, s1] = curve[i];
  const h = (s1 - s0) / Math.max(1e-15, e1 - e0);
  return { s: s0 + h * (q - e0), h: Math.max(0, h) };
}

// ───────────────────────── reinforced material

/**
 * A reinforced matrix (concrete with steel bars) homogenised by the rule of mixtures: ratio ρ = mean of the three
 * direction ratios; E = (1 − ρ)·Ec + ρ·Es, density likewise; the strength is the matrix's compressive strength
 * plus ρ·fy. Returns the solid values and the direction moduli (for decks).
 */
export function reinforcedValues({ matrix = {}, rebar = {}, ratios = [0, 0, 0] } = {}) {
  const r = ratios.map((x) => Math.max(0, Math.min(0.5, Number(x) || 0)));
  const rho = (r[0] + r[1] + r[2]) / 3;
  const Ec = Number(matrix.E) || 30000, Es = Number(rebar.E) || 200000;
  const mix = (a, b, f) => (1 - f) * a + f * b;
  return {
    E: mix(Ec, Es, rho), nu: Number(matrix.nu ?? 0.2), density: mix(Number(matrix.density) || 2400, Number(rebar.density) || 7850, rho),
    yield: (Number(matrix.yield) || 30) + rho * (Number(rebar.yield) || 500), ratio: rho,
    directional: r.map((x) => mix(Ec, Es, x)), matrix: { E: Ec, fc: Number(matrix.yield) || 30 }, rebar: { E: Es, fy: Number(rebar.yield) || 500 },
  };
}

// ───────────────────────── boundary layers and mesh fineness

/** Layer thicknesses of a boundary layer: first t1, growth g, n layers → { thicknesses, total, outer }. */
export function boundaryLayer({ first = 0.5, growth = 1.2, layers = 5 } = {}) {
  const t1 = Math.max(1e-9, Number(first) || 0.5), g = Math.max(1, Number(growth) || 1), n = Math.max(1, Math.round(Number(layers) || 1));
  const th = Array.from({ length: n }, (_, i) => t1 * g ** i);
  return { thicknesses: th, total: th.reduce((s, x) => s + x, 0), outer: th.at(-1) };
}

/** Fineness presets: divisions of the longest side and the size growth per unit distance. */
export const FINENESS = {
  'Very coarse': { resolution: 5, grading: 0.7 }, Coarse: { resolution: 8, grading: 0.55 }, Moderate: { resolution: 12, grading: 0.4 },
  Fine: { resolution: 18, grading: 0.3 }, 'Very fine': { resolution: 26, grading: 0.2 },
};

// ───────────────────────── regions of nodes and elements

/** Point in a 2D polygon (even–odd rule). */
export function inPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi || 1e-300) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A region test p → bool: { mode: 'Box', min, max } | { mode: 'Sphere', center, radius } | { mode: 'Polygon',
 * points (3D, around the region), direction (the view direction: the polygon is swept along it) }.
 */
export function regionTest(def = {}) {
  if (def.mode === 'Sphere') { const c = def.center.map(Number), r = Number(def.radius) || 0; return (p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) <= r; }
  if (def.mode === 'Polygon') {
    const d = unit((def.direction ?? [0, 0, 1]).map(Number)), ex = anyPerp(d), ey = cross(d, ex);
    const poly = (def.points ?? []).map((q) => [dot(q, ex), dot(q, ey)]);
    if (poly.length < 3) return () => false;
    return (p) => inPolygon([dot(p, ex), dot(p, ey)], poly);
  }
  const lo = (def.min ?? [0, 0, 0]).map(Number), hi = (def.max ?? [0, 0, 0]).map(Number);
  const a = lo.map((x, k) => Math.min(x, hi[k])), b = lo.map((x, k) => Math.max(x, hi[k]));
  return (p) => p[0] >= a[0] && p[0] <= b[0] && p[1] >= a[1] && p[1] <= b[1] && p[2] >= a[2] && p[2] <= b[2];
}

/** Nodes (flat xyz) inside a region: their indices. */
export function selectNodes(nodes, test) {
  const out = [];
  for (let i = 0; i < nodes.length / 3; i++) if (test([nodes[3 * i], nodes[3 * i + 1], nodes[3 * i + 2]])) out.push(i);
  return out;
}

/** Elements (npe nodes each, the first four the corners) whose centroid lies in a region: their indices. */
export function selectElements(nodes, elements, npe, test) {
  const out = [], ne = Math.floor(elements.length / npe);
  for (let e = 0; e < ne; e++) {
    const c = [0, 0, 0];
    for (let a = 0; a < 4; a++) { const n = elements[npe * e + a]; c[0] += nodes[3 * n] / 4; c[1] += nodes[3 * n + 1] / 4; c[2] += nodes[3 * n + 2] / 4; }
    if (test(c)) out.push(e);
  }
  return out;
}

// ───────────────────────── implicit functions, region clips and function cuts

/**
 * An implicit function f(p) (< 0 inside): { kind: 'Plane', point, normal } (inside: behind the normal), 'Sphere'
 * { center, radius }, 'Cylinder' { center, axis, radius } (infinite), 'Box' { min, max } (signed box distance).
 */
export function implicitFunction(def = {}) {
  const v = (x, d) => (Array.isArray(x) ? x.map(Number) : d);
  switch (def.kind) {
    case 'Sphere': { const c = v(def.center, [0, 0, 0]), r = Number(def.radius) || 1; return (p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) - r; }
    case 'Cylinder': {
      const c = v(def.center, [0, 0, 0]), a = unit(v(def.axis, [0, 0, 1])), r = Number(def.radius) || 1;
      return (p) => { const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; return Math.hypot(...reject(d, a)) - r; };
    }
    case 'Box': {
      const lo = v(def.min, [0, 0, 0]), hi = v(def.max, [1, 1, 1]);
      const c = lo.map((x, k) => (x + hi[k]) / 2), h = lo.map((x, k) => Math.abs(hi[k] - x) / 2);
      return (p) => {
        const q = [0, 1, 2].map((k) => Math.abs(p[k] - c[k]) - h[k]);
        const outside = Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0));
        return outside + Math.min(Math.max(q[0], q[1], q[2]), 0);
      };
    }
    default: { const pt = v(def.point, [0, 0, 0]), n = unit(v(def.normal, [1, 0, 0])); return (p) => (p[0] - pt[0]) * n[0] + (p[1] - pt[1]) * n[1] + (p[2] - pt[2]) * n[2]; }
  }
}

/** f at every node (flat xyz). */
export function functionValues(nodes, fn) {
  const out = new Float64Array(nodes.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = fn([nodes[3 * i], nodes[3 * i + 1], nodes[3 * i + 2]]);
  return out;
}

/** A growing coloured mesh. */
function meshBuilder() {
  const V = [], C = [], T = [];
  return { V, C, T, vertex(p, c) { V.push(p[0], p[1], p[2]); C.push(c); return V.length / 3 - 1; } };
}

/** Keeps the part of each boundary triangle where t ≥ 0 (t per node), values carried. */
function keepTriangles(out, X, tris, t, F) {
  const vtx = (n) => ({ p: [X[3 * n], X[3 * n + 1], X[3 * n + 2]], c: F[n], t: t[n] });
  for (let k = 0; k + 2 < tris.length; k += 3) {
    const poly = [vtx(tris[k]), vtx(tris[k + 1]), vtx(tris[k + 2])];
    if (poly.every((x) => x.t < 0)) continue;
    const kept = [];
    for (let i = 0; i < 3; i++) {
      const a = poly[i], b = poly[(i + 1) % 3];
      if (a.t >= 0) kept.push(a);
      if ((a.t >= 0) !== (b.t >= 0)) { const f = a.t / (a.t - b.t); kept.push({ p: a.p.map((x, q) => x + f * (b.p[q] - x)), c: a.c + f * (b.c - a.c), t: 0 }); }
    }
    if (kept.length < 3) continue;
    const ids = kept.map((x) => out.vertex(x.p, x.c));
    for (let i = 1; i + 1 < ids.length; i++) out.T.push(ids[0], ids[i], ids[i + 1]);
  }
}

/**
 * Clips a result volume { nodes, tets, tris } by an implicit function's values f (per node): keeps f ≤ 0 (inside)
 * or f ≥ 0 (inside-out), the boundary cut there and the function's surface as the cap, coloured by `values`.
 * crinkle: keeps whole elements with any corner kept (no cut), drawn by their outer faces.
 */
export function clipRegion(vol, f, values, { insideOut = false, crinkle = false } = {}) {
  const out = meshBuilder(), X = vol.nodes, s = insideOut ? 1 : -1;
  const t = Float64Array.from(f, (x) => s * x);
  if (crinkle) {
    const ne = Math.floor(vol.tets.length / 4), count = new Map();
    const FACES = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]];
    for (let e = 0; e < ne; e++) {
      const c = [0, 1, 2, 3].map((k) => vol.tets[4 * e + k]);
      if (!c.some((n) => t[n] >= 0)) continue;
      for (const fc of FACES) { const tri = fc.map((i) => c[i]), key = [...tri].sort((a, b) => a - b).join('_'); count.set(key, count.has(key) ? null : tri); }
    }
    for (const tri of count.values()) if (tri) { const ids = tri.map((n) => out.vertex([X[3 * n], X[3 * n + 1], X[3 * n + 2]], values[n])); out.T.push(...ids); }
  } else {
    keepTriangles(out, X, vol.tris, t, values);
    const cap = isoSurface(vol, f, 0, values, 1);
    const base = out.V.length / 3;
    for (let i = 0; i < cap.vertices.length / 3; i++) out.vertex([cap.vertices[3 * i], cap.vertices[3 * i + 1], cap.vertices[3 * i + 2]], cap.values[i]);
    for (let k = 0; k < cap.triangles.length; k += 3) {
      if (insideOut) out.T.push(base + cap.triangles[k], base + cap.triangles[k + 1], base + cap.triangles[k + 2]);
      else out.T.push(base + cap.triangles[k], base + cap.triangles[k + 2], base + cap.triangles[k + 1]);
    }
  }
  return { vertices: Float64Array.from(out.V), triangles: Uint32Array.from(out.T), values: Float64Array.from(out.C) };
}

/** The surface f = 0 inside a volume (a sphere, cylinder, box or plane cut), coloured by `values`. */
export function cutFunction(vol, f, values) {
  const r = isoSurface(vol, f, 0, values, 1);
  return { vertices: r.vertices, triangles: r.triangles, values: r.values, area: r.area };
}

// ───────────────────────── stress linearisation

/**
 * Linearises a value along a line through a wall (s from 0 to t): membrane m = (1/t)∫v ds, bending
 * b = (6/t²)∫v (t/2 − s) ds (the linear part's value at s = 0 minus m), peak = the largest |v − (m + b(1 − 2s/t))|.
 * Returns { thickness, membrane, bending, membranePlusBending, peak, linear (per sample), total (per sample) }.
 */
export function linearize(s, v) {
  const n = Math.min(s.length, v.length);
  const t = n > 1 ? s[n - 1] - s[0] : 0;
  if (!(t > 0)) return { thickness: 0, membrane: v[0] ?? 0, bending: 0, membranePlusBending: Math.abs(v[0] ?? 0), peak: 0, linear: Array.from(v), total: Array.from(v) };
  let I0 = 0, I1 = 0;
  for (let i = 1; i < n; i++) {
    const h = s[i] - s[i - 1], a = s[i - 1] - s[0], b = s[i] - s[0];
    I0 += (h * (v[i - 1] + v[i])) / 2;
    // ∫ v (t/2 − x) over [a, b] with v linear: exact Simpson on the product (quadratic).
    const g = (x, vx) => vx * (t / 2 - x), m = (a + b) / 2, vm = (v[i - 1] + v[i]) / 2;
    I1 += (h / 6) * (g(a, v[i - 1]) + 4 * g(m, vm) + g(b, v[i]));
  }
  const membrane = I0 / t, bending = (6 * I1) / (t * t);
  const linear = [], total = [];
  let peak = 0;
  for (let i = 0; i < n; i++) { const L = membrane + bending * (1 - (2 * (s[i] - s[0])) / t); linear.push(L); total.push(v[i]); peak = Math.max(peak, Math.abs(v[i] - L)); }
  return { thickness: t, membrane, bending, membranePlusBending: Math.abs(membrane) + Math.abs(bending), peak, linear, total };
}

// ───────────────────────── histograms

/** A histogram of values: { edges (bins + 1), counts, lo, hi, mean, std, n }. */
export function histogram(values, bins = 20, range = null) {
  const list = Array.from(values).filter(Number.isFinite);
  const nb = Math.max(1, Math.round(Number(bins) || 20));
  let lo = range?.[0] ?? Infinity, hi = range?.[1] ?? -Infinity;
  if (!range) for (const x of list) { if (x < lo) lo = x; if (x > hi) hi = x; }
  if (!list.length) { lo = 0; hi = 1; }
  if (!(hi > lo)) { hi = lo + 1; }
  const counts = new Array(nb).fill(0), w = (hi - lo) / nb;
  let sum = 0, sq = 0;
  for (const x of list) { sum += x; sq += x * x; if (x < lo || x > hi) continue; counts[Math.min(nb - 1, Math.floor((x - lo) / w))]++; }
  const mean = list.length ? sum / list.length : 0;
  return { edges: Array.from({ length: nb + 1 }, (_, i) => lo + i * w), counts, lo, hi, mean, std: list.length ? Math.sqrt(Math.max(0, sq / list.length - mean * mean)) : 0, n: list.length };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = (x) => (Math.abs(x) >= 1e5 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(2) : String(Number(x.toPrecision(4))));

/** A histogram as an SVG bar chart. */
export function histogramSvg(h, { title = '', xLabel = '', yLabel = '', width = 640, height = 360, color = '#3f7fd0' } = {}) {
  const L = 64, R = 16, T = 34, B = 54, W = width - L - R, H = height - T - B, top = Math.max(1, ...h.counts);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="sans-serif" font-size="12">`, `<rect width="${width}" height="${height}" fill="#fff"/>`];
  out.push(`<text x="${width / 2}" y="20" text-anchor="middle" font-size="14" font-weight="600">${esc(title)}</text>`);
  const bw = W / h.counts.length;
  h.counts.forEach((c, i) => { const bh = (H * c) / top; out.push(`<rect data-bin="${i}" x="${(L + i * bw + 1).toFixed(2)}" y="${(T + H - bh).toFixed(2)}" width="${Math.max(1, bw - 2).toFixed(2)}" height="${bh.toFixed(2)}" fill="${color}"/>`); });
  out.push(`<line x1="${L}" y1="${T + H}" x2="${L + W}" y2="${T + H}" stroke="#333"/><line x1="${L}" y1="${T}" x2="${L}" y2="${T + H}" stroke="#333"/>`);
  for (let k = 0; k <= 4; k++) { const v = Math.round((top * k) / 4), y = T + H - (H * v) / top; out.push(`<text x="${L - 6}" y="${y + 4}" text-anchor="end">${v}</text>`); }
  for (const k of [0, Math.floor(h.counts.length / 2), h.counts.length]) out.push(`<text x="${L + k * bw}" y="${T + H + 16}" text-anchor="middle">${esc(fmt(h.edges[k]))}</text>`);
  out.push(`<text x="${L + W / 2}" y="${height - 12}" text-anchor="middle">${esc(xLabel)}</text>`);
  out.push(`<text x="16" y="${T + H / 2}" text-anchor="middle" transform="rotate(-90 16 ${T + H / 2})">${esc(yLabel)}</text>`);
  out.push('</svg>');
  return out.join('');
}

// ───────────────────────── flux of a potential

/**
 * The flux q = −c ∇φ of a nodal potential on a volume (linear tets): per element, averaged to the nodes by volume.
 * coef: one number or per node. Returns { flux (3 per node), magnitude, max }.
 */
export function fluxField(vol, phi, coef = 1) {
  const X = vol.nodes, nn = X.length / 3, ne = Math.floor(vol.tets.length / 4);
  const flux = new Float64Array(3 * nn), w = new Float64Array(nn);
  for (let e = 0; e < ne; e++) {
    const c = [0, 1, 2, 3].map((k) => vol.tets[4 * e + k]);
    const P = c.map((n) => [X[3 * n], X[3 * n + 1], X[3 * n + 2]]);
    const a = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], b = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]], d = [P[3][0] - P[0][0], P[3][1] - P[0][1], P[3][2] - P[0][2]];
    const det = dot(a, cross(b, d));
    if (Math.abs(det) < 1e-300) continue;
    // ∇φ = J⁻ᵀ [φ1−φ0, φ2−φ0, φ3−φ0]: rows of J⁻¹ via cross products.
    const g1 = cross(b, d).map((x) => x / det), g2 = cross(d, a).map((x) => x / det), g3 = cross(a, b).map((x) => x / det);
    const d1 = phi[c[1]] - phi[c[0]], d2 = phi[c[2]] - phi[c[0]], d3 = phi[c[3]] - phi[c[0]];
    const grad = [0, 1, 2].map((k) => d1 * g1[k] + d2 * g2[k] + d3 * g3[k]);
    const V = Math.abs(det) / 6;
    for (const n of c) { const k = typeof coef === 'number' ? coef : coef[n]; for (let q = 0; q < 3; q++) flux[3 * n + q] -= V * k * grad[q]; w[n] += V; }
  }
  const magnitude = new Float64Array(nn);
  let max = 0;
  for (let n = 0; n < nn; n++) { if (w[n] > 0) for (let q = 0; q < 3; q++) flux[3 * n + q] /= w[n]; magnitude[n] = Math.hypot(flux[3 * n], flux[3 * n + 1], flux[3 * n + 2]); max = Math.max(max, magnitude[n]); }
  return { flux, magnitude, max };
}

// ───────────────────────── electric force

/**
 * The electric force on electrode faces from an electrostatic field (Maxwell stress on a conductor's surface):
 * F = −∫ ½ ε |E|² n dA with n the dielectric mesh's outward normal (the conductor is pulled into the dielectric).
 * field: 3 per model node (V/mm); eps: per body (F/mm). groups: [{ name, faces: [{ body, faceId }] }].
 * Returns [{ name, force (N), magnitude, pressure (mean, Pa), area (mm²) }].
 */
export function electricForces(model, field, eps, groups) {
  const npf = model.faces.npf;
  return groups.map((g) => {
    const F = [0, 0, 0];
    let A = 0;
    for (const ref of g.faces) {
      const faces = selectFaces(model, ref);
      integrateFaces(model, faces, (ids, N, Av) => {
        const E = [0, 0, 0];
        for (let a = 0; a < npf; a++) for (let k = 0; k < 3; k++) E[k] += N[a] * field[3 * ids[a] + k];
        const body = model.nodeBody[ids[0]], e = Array.isArray(eps) ? eps[body] ?? eps[0] : eps;
        const w = 0.5 * e * (E[0] ** 2 + E[1] ** 2 + E[2] ** 2);   // J/mm³
        for (let k = 0; k < 3; k++) F[k] -= w * Av[k] * 1e3;    // J/mm → N
        A += Math.hypot(Av[0], Av[1], Av[2]);
      });
    }
    const mag = Math.hypot(...F);
    return { name: g.name, force: F, magnitude: mag, area: A, pressure: A > 0 ? (mag / A) * 1e6 : 0 };
  });
}

// ───────────────────────── 3D magnets: reduced scalar potential

/**
 * The magnetic field of permanent magnets (no currents) on the tetrahedral model: −∇·(μ∇ψ) = −∇·(μ0 M), H = −∇ψ,
 * B = μ0 μr H + μ0 M. materials: per body { mur, M: [Mx, My, Mz] (A/m) }; fixed: [{ faceId, body? }] faces at ψ = 0
 * (a body without one gets one node fixed, so flux stays inside its outer surface; bodies are meshed apart). Returns { ok, error, psi, H (A/m), B (T),
 * Bmag, maxB, maxBAt, energy (J) }.
 */
export function magnetization3d({ model, materials = [], fixed = [], regions = [], tol = 1e-10, maxIter = 20000 }) {
  if (!model?.ok) return { ok: false, error: model?.error ?? 'no-mesh' };
  const nn = model.nn, npe = model.npe, graph = modelGraph(model), K = csrFromGraph(graph, 1), f = new Float64Array(nn);
  const rule = ruleOf(model.order), dNs = ruleDerivatives(model.order, rule), X = new Float64Array(3 * npe), G = new Float64Array(3 * npe), Ke = new Float64Array(npe * npe), ids = new Int32Array(npe);
  const mat = (b) => { const m = materials[b] ?? {}; return { mu: MU0 * (Number(m.mur) > 0 ? Number(m.mur) : 1), M: (m.M ?? [0, 0, 0]).map((x) => (Number(x) || 0) * 1e-3) }; };
  const mats = model.bodies.map((_, b) => mat(b));
  // Box regions [{ body, min, max, M, mur }]: elements of that body whose centre lies inside become magnet.
  const regionMats = regions.map((g) => ({ mu: MU0 * (Number(g.mur) > 0 ? Number(g.mur) : 1), M: (g.M ?? [0, 0, 0]).map((x) => (Number(x) || 0) * 1e-3) }));
  const elemMat = new Array(model.ne);
  for (let e = 0; e < model.ne; e++) {
    let m = mats[model.elemBody[e]];
    if (regions.length) {
      const c = [0, 0, 0];
      for (let a = 0; a < 4; a++) for (let k = 0; k < 3; k++) c[k] += model.nodes[3 * model.elements[npe * e + a] + k] / 4;
      regions.forEach((g, i) => { if ((g.body ?? model.elemBody[e]) === model.elemBody[e] && c.every((x, k) => x >= g.min[k] && x <= g.max[k])) m = regionMats[i]; });
    }
    elemMat[e] = m;
  }
  for (let e = 0; e < model.ne; e++) {
    const m = elemMat[e];
    elementX(model, e, X);
    conductionMatrix(model.order, X, m.mu, Ke, dNs, G);
    for (let a = 0; a < npe; a++) ids[a] = model.elements[npe * e + a];
    assemble(K, ids, npe, Ke);
    if (m.M[0] || m.M[1] || m.M[2]) {
      for (let q = 0; q < rule.weights.length; q++) {
        const w = rule.weights[q] * gradients(npe, X, dNs[q], G);
        for (let a = 0; a < npe; a++) f[ids[a]] += MU0 * w * (m.M[0] * G[3 * a] + m.M[1] * G[3 * a + 1] + m.M[2] * G[3 * a + 2]);
      }
    }
  }
  const fixedMask = new Uint8Array(nn), value = new Float64Array(nn);
  const npf = model.faces.npf;
  for (const fx of fixed) for (const fc of selectFaces(model, fx.body != null ? { body: fx.body, faceId: fx.faceId } : fx.faceId)) for (let a = 0; a < npf; a++) fixedMask[model.faces.nodes[npf * fc + a]] = 1;
  // Every body is meshed on its own: one without a fixed face gets one fixed node, or its potential floats.
  for (const p of model.bodies) {
    let held = false;
    for (let n = p.nodeStart; n < p.nodeEnd && !held; n++) held = fixedMask[n] === 1;
    if (!held && p.nodeEnd > p.nodeStart) fixedMask[p.nodeStart] = 1;
  }
  const b = Float64Array.from(f);
  applyDirichlet(K, fixedMask, value, b);
  const psi = new Float64Array(nn);
  const r = solveSystem(K, b, psi, { prefer: 'auto', tol, maxIter });
  // H and B at the nodes: Gauss values averaged by volume.
  const H = new Float64Array(3 * nn), B = new Float64Array(3 * nn), w = new Float64Array(nn);
  let energy = 0;
  for (let e = 0; e < model.ne; e++) {
    const m = elemMat[e];
    elementX(model, e, X);
    for (let a = 0; a < npe; a++) ids[a] = model.elements[npe * e + a];
    for (let q = 0; q < rule.weights.length; q++) {
      const wq = rule.weights[q] * gradients(npe, X, dNs[q], G);
      const h = [0, 0, 0];
      for (let a = 0; a < npe; a++) for (let k = 0; k < 3; k++) h[k] -= G[3 * a + k] * psi[ids[a]];
      const hA = h.map((x) => x * 1e3), bT = hA.map((x, k) => m.mu * x + MU0 * m.M[k] * 1e3);
      energy += 0.5 * (bT[0] * hA[0] + bT[1] * hA[1] + bT[2] * hA[2]) * Math.abs(wq) * 1e-9;
      for (let a = 0; a < 4; a++) { const n = ids[a]; for (let k = 0; k < 3; k++) { H[3 * n + k] += hA[k] * Math.abs(wq); B[3 * n + k] += bT[k] * Math.abs(wq); } w[n] += Math.abs(wq); }
    }
  }
  // Mid-edge nodes: the mean of their edge's corners.
  if (npe === 10) {
    const EDGES = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
    for (let e = 0; e < model.ne; e++) EDGES.forEach(([i, j], k) => {
      const m = model.elements[npe * e + 4 + k], a = model.elements[npe * e + i], c = model.elements[npe * e + j];
      if (w[m] > 0) return;
      for (let q = 0; q < 3; q++) { H[3 * m + q] = (H[3 * a + q] / (w[a] || 1) + H[3 * c + q] / (w[c] || 1)) / 2; B[3 * m + q] = (B[3 * a + q] / (w[a] || 1) + B[3 * c + q] / (w[c] || 1)) / 2; }
      w[m] = -1;
    });
  }
  const Bmag = new Float64Array(nn);
  let maxB = 0, at = 0;
  for (let n = 0; n < nn; n++) {
    if (w[n] > 0) for (let k = 0; k < 3; k++) { H[3 * n + k] /= w[n]; B[3 * n + k] /= w[n]; }
    Bmag[n] = Math.hypot(B[3 * n], B[3 * n + 1], B[3 * n + 2]);
    if (Bmag[n] > maxB) { maxB = Bmag[n]; at = n; }
  }
  return { ok: r.converged !== false, error: r.converged === false ? 'not-converged' : null, psi, H, B, Bmag, maxB, maxBAt: [model.nodes[3 * at], model.nodes[3 * at + 1], model.nodes[3 * at + 2]], energy };
}

// ───────────────────────── 2D eddy currents (time-harmonic)

/**
 * Time-harmonic 2D magnetodynamics on linear triangles (corners of the mesh's elements): ∇·(ν∇A) − jωσA = −J with
 * complex A_z (Wb/m), solved by conjugate orthogonal CG (complex symmetric) with a Jacobi preconditioner.
 * input: { mesh (mesh2d), frequency (Hz), mur, sigma (S/m), currentDensity (A/mm², amplitude), regions: [{ mur,
 * sigma, currentDensity }] by mesh.region, fixtures: [{ tags, value }] (none: A = 0 on the whole boundary), thickness
 * (mm, for the loss) }. Returns { ok, A (|A|), B (amplitude, 2 per node, T), Bmag, eddy (|Je| A/mm² per node), loss
 * (W, over the thickness), maxB, maxBAt, iterations, skinDepth (mm, of the base material) }.
 */
export function harmonic2d(input) {
  const { mesh, fixtures = [], tol = 1e-10, maxIter = 20000 } = input;
  if (!mesh?.ok) return { ok: false, error: mesh?.error ?? 'no-mesh' };
  const omega = 2 * Math.PI * Math.max(0, Number(input.frequency) || 0);
  const base = { mur: Number(input.mur) > 0 ? Number(input.mur) : 1, sigma: Math.max(0, Number(input.sigma) || 0), J: Number(input.currentDensity) || 0 };
  const regs = (input.regions ?? []).map((r) => ({ mur: Number(r?.mur) > 0 ? Number(r.mur) : base.mur, sigma: r?.sigma != null ? Math.max(0, Number(r.sigma) || 0) : base.sigma, J: Number(r?.currentDensity) || 0 }));
  const npe = mesh.npe, nn = mesh.nn, ne = mesh.ne;
  const conn = new Int32Array(3 * ne);
  for (let e = 0; e < ne; e++) for (let a = 0; a < 3; a++) conn[3 * e + a] = mesh.elements[npe * e + a];
  const g = nodeGraph(nn, conn, 3), K = csrFromGraph(g, 1), C = csrFromGraph(g, 1), f = new Float64Array(nn);
  const sigmaE = new Float64Array(ne);
  for (let e = 0; e < ne; e++) {
    const ids = [conn[3 * e], conn[3 * e + 1], conn[3 * e + 2]];
    const x = ids.map((n) => mesh.nodes[2 * n]), y = ids.map((n) => mesh.nodes[2 * n + 1]);
    const A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]), area = Math.abs(A2) / 2;
    if (!(area > 0)) continue;
    const bb = [y[1] - y[2], y[2] - y[0], y[0] - y[1]], cc = [x[2] - x[1], x[0] - x[2], x[1] - x[0]];
    const rg = regs[mesh.region?.[e] ?? -1] ?? base, nu = 1 / (MU0 * rg.mur);
    sigmaE[e] = rg.sigma;
    const Ke = new Float64Array(9), Ce = new Float64Array(9);
    // Mass in m² (σ ω A ∫N N dA): area mm² × 1e-6.
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { Ke[3 * i + j] = (nu * (bb[i] * bb[j] + cc[i] * cc[j])) / (4 * area); Ce[3 * i + j] = omega * rg.sigma * area * 1e-6 * (i === j ? 1 / 6 : 1 / 12); }
    assemble(K, ids, 3, Ke); assemble(C, ids, 3, Ce);
    for (let i = 0; i < 3; i++) f[ids[i]] += (rg.J * area) / 3;
  }
  // Dirichlet A = value on the chosen boundary edges (all when none).
  const fixed = new Uint8Array(nn), val = new Float64Array(nn), bnd = mesh.boundary;
  const list = fixtures.length ? fixtures : [{ all: true, value: 0 }];
  for (const fx of list) {
    const edges = fx.all ? Array.from({ length: bnd.nb }, (_, i) => i) : edgesWithTags(mesh, fx.tags);
    for (const e of edges) for (let a = 0; a < 2; a++) { const n = bnd.edges[bnd.npe * e + a]; fixed[n] = 1; val[n] = Number(fx.value) || 0; }
  }
  // Mid-side and other non-corner nodes are not in the linear system: fix them at 0 and fill them in afterwards.
  const corner = new Uint8Array(nn); for (const n of conn) corner[n] = 1;
  // Complex symmetric (K + jC) x = b solved by COCG on the free corners.
  const free = new Uint8Array(nn); for (let n = 0; n < nn; n++) free[n] = corner[n] && !fixed[n] ? 1 : 0;
  const xr = new Float64Array(nn), xi = new Float64Array(nn);
  for (let n = 0; n < nn; n++) if (fixed[n]) xr[n] = val[n];
  const tr = new Float64Array(nn), ti = new Float64Array(nn);
  const applyA = (vr, vi, outR, outI) => {
    multiply(K, vr, tr); multiply(C, vi, ti);
    for (let n = 0; n < nn; n++) outR[n] = tr[n] - ti[n];
    multiply(K, vi, tr); multiply(C, vr, ti);
    for (let n = 0; n < nn; n++) outI[n] = tr[n] + ti[n];
  };
  const Kd = diagonal(K), Cd = diagonal(C);
  const rr = new Float64Array(nn), ri = new Float64Array(nn), Ar = new Float64Array(nn), Ai = new Float64Array(nn);
  applyA(xr, xi, Ar, Ai);
  for (let n = 0; n < nn; n++) { rr[n] = free[n] ? f[n] - Ar[n] : 0; ri[n] = free[n] ? -Ai[n] : 0; }
  // Jacobi preconditioner z = r / (Kd + j Cd).
  const prec = (ar, ai, zr, zi) => { for (let n = 0; n < nn; n++) { if (!free[n]) { zr[n] = zi[n] = 0; continue; } const a = Kd[n] || 1, b = Cd[n], d = a * a + b * b; zr[n] = (ar[n] * a + ai[n] * b) / d; zi[n] = (ai[n] * a - ar[n] * b) / d; } };
  const zr = new Float64Array(nn), zi = new Float64Array(nn), pr = new Float64Array(nn), pi = new Float64Array(nn), qr = new Float64Array(nn), qi = new Float64Array(nn);
  prec(rr, ri, zr, zi); pr.set(zr); pi.set(zi);
  const cdot = (ar, ai, br, bi) => { let sr = 0, si = 0; for (let n = 0; n < nn; n++) if (free[n]) { sr += ar[n] * br[n] - ai[n] * bi[n]; si += ar[n] * bi[n] + ai[n] * br[n]; } return [sr, si]; };
  const norm = (ar, ai) => { let s = 0; for (let n = 0; n < nn; n++) if (free[n]) s += ar[n] * ar[n] + ai[n] * ai[n]; return Math.sqrt(s); };
  let rho = cdot(rr, ri, zr, zi);
  const b0 = Math.max(1e-300, norm(rr, ri));
  let it = 0, converged = b0 <= 1e-300;
  for (; it < maxIter && !converged; it++) {
    applyA(pr, pi, qr, qi);
    for (let n = 0; n < nn; n++) if (!free[n]) { qr[n] = 0; qi[n] = 0; }
    const pq = cdot(pr, pi, qr, qi), d = pq[0] * pq[0] + pq[1] * pq[1];
    if (!(d > 0)) break;
    const al = [(rho[0] * pq[0] + rho[1] * pq[1]) / d, (rho[1] * pq[0] - rho[0] * pq[1]) / d];
    for (let n = 0; n < nn; n++) if (free[n]) {
      xr[n] += al[0] * pr[n] - al[1] * pi[n]; xi[n] += al[0] * pi[n] + al[1] * pr[n];
      rr[n] -= al[0] * qr[n] - al[1] * qi[n]; ri[n] -= al[0] * qi[n] + al[1] * qr[n];
    }
    if (norm(rr, ri) / b0 < Math.max(1e-12, Math.min(1e-8, tol))) { converged = true; it++; break; }
    prec(rr, ri, zr, zi);
    const rn = cdot(rr, ri, zr, zi), dr = rho[0] * rho[0] + rho[1] * rho[1];
    const be = [(rn[0] * rho[0] + rn[1] * rho[1]) / dr, (rn[1] * rho[0] - rn[0] * rho[1]) / dr];
    for (let n = 0; n < nn; n++) if (free[n]) { const a = pr[n], b = pi[n]; pr[n] = zr[n] + be[0] * a - be[1] * b; pi[n] = zi[n] + be[0] * b + be[1] * a; }
    rho = rn;
  }
  // Non-corner nodes: the mean of the element's corners that hold them (quadratic meshes).
  if (npe === 6) for (let e = 0; e < ne; e++) for (let k = 0; k < 3; k++) { const m = mesh.elements[npe * e + 3 + k], a = mesh.elements[npe * e + k], b = mesh.elements[npe * e + ((k + 1) % 3)]; if (!corner[m]) { xr[m] = (xr[a] + xr[b]) / 2; xi[m] = (xi[a] + xi[b]) / 2; } }
  // B = curl A (amplitude of the complex vector), eddy current Je = −jωσA, loss ½∫σ|E|² = ½∫|Je|²/σ.
  const Bf = new Float64Array(2 * nn), wsum = new Float64Array(nn), eddy = new Float64Array(nn), ew = new Float64Array(nn);
  let loss = 0;
  for (let e = 0; e < ne; e++) {
    const ids = [conn[3 * e], conn[3 * e + 1], conn[3 * e + 2]];
    const x = ids.map((n) => mesh.nodes[2 * n]), y = ids.map((n) => mesh.nodes[2 * n + 1]);
    const A2 = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]), area = Math.abs(A2) / 2;
    if (!(area > 0)) continue;
    const bb = [y[1] - y[2], y[2] - y[0], y[0] - y[1]], cc = [x[2] - x[1], x[0] - x[2], x[1] - x[0]];
    let bxr = 0, byr = 0, bxi = 0, byi = 0;
    for (let a = 0; a < 3; a++) { bxr += (cc[a] * xr[ids[a]]) / A2; byr -= (bb[a] * xr[ids[a]]) / A2; bxi += (cc[a] * xi[ids[a]]) / A2; byi -= (bb[a] * xi[ids[a]]) / A2; }
    const bx = Math.hypot(bxr, bxi) * 1e3, by = Math.hypot(byr, byi) * 1e3;
    const s = sigmaE[e];
    let jsq = 0;
    for (let a = 0; a < 3; a++) {
      const n = ids[a];
      Bf[2 * n] += area * bx; Bf[2 * n + 1] += area * by; wsum[n] += area;
      const je = omega * s * Math.hypot(xr[n], xi[n]);           // A/m²
      eddy[n] += area * je * 1e-6; ew[n] += area; jsq += (je * je) / 3;
    }
    if (s > 0) loss += (0.5 * jsq * area * 1e-6) / s;            // W per m of depth
  }
  const Bmag = new Float64Array(nn), Amag = new Float64Array(nn);
  let maxB = 0, at = 0;
  for (let n = 0; n < nn; n++) {
    if (wsum[n] > 0) { Bf[2 * n] /= wsum[n]; Bf[2 * n + 1] /= wsum[n]; }
    if (ew[n] > 0) eddy[n] /= ew[n];
    Bmag[n] = Math.hypot(Bf[2 * n], Bf[2 * n + 1]); Amag[n] = Math.hypot(xr[n], xi[n]);
    if (Bmag[n] > maxB) { maxB = Bmag[n]; at = n; }
  }
  const thickness = Number(input.thickness) > 0 ? Number(input.thickness) : 1;
  const skin = base.sigma > 0 && omega > 0 ? Math.sqrt(2 / (omega * MU0 * base.mur * base.sigma)) * 1e3 : Infinity;
  return { ok: converged, error: converged ? null : 'not-converged', A: Amag, Are: xr, Aim: xi, B: Bf, Bmag, eddy, loss: loss * thickness * 1e-3, lossPerDepth: loss, maxB, maxBAt: [mesh.nodes[2 * at], mesh.nodes[2 * at + 1]], iterations: it, skinDepth: skin };
}
