// How single kinds of surface throw light about, beyond a plain diffuse and one highlight: rough diffuse, cartoon steps, hair,
// soap-film colours, the edge of metals. Directions are unit vectors away from the point; every `value` already holds the cosine.
import { v3 } from './mesh.js';

const PI = Math.PI;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ─────────────── rough diffuse

/** Oren and Nayar's diffuse in the form that keeps the energy (Portsmouth et al., 2024), against a plain one: what to multiply the cosine over π by, per colour. */
export function roughDiffuse(color, nl, nv, lv, roughness) {
  const r = clamp(roughness, 0, 1);
  const A = 1 / (1 + (0.5 - 2 / (3 * PI)) * r);
  const t = lv - nl * nv;
  const once = A * (1 + r * (t > 0 ? t / Math.max(1e-6, nl, nv) : t));
  // What one bounce among the grooves loses comes back, deeper in colour.
  const sent = (mu) => { const c = clamp(mu, 1e-4, 1); const s = Math.sqrt(1 - c * c); return A * (1 + (r / PI) * (s * (Math.acos(c) - s * c) + (2 / 3) * ((s / c) * (1 - s * s * s) - s))); };
  const mean = A * (1 + (2 / 3 - 28 / (15 * PI)) * r);
  const rest = mean < 1 - 1e-6 ? (Math.max(1e-7, 1 - sent(nl)) * Math.max(1e-7, 1 - sent(nv))) / (1 - mean) : 0;
  return color.map((x) => x * once + ((x * x * mean) / (1 - x * (1 - mean))) * rest);
}

// ─────────────── cartoon steps

/** How much of a cartoon light shows at an angle: full within `size`, then down to nothing over `smooth`. */
const step = (angle, { size, smooth }) => (angle < size ? 1 : smooth > 0 && angle < size + smooth ? 1 - (angle - size) / smooth : 0);
export function toonValue(toon, n, view, light) {
  if (v3.dot(n, light) <= 0) return 0;
  const axis = toon.glossy ? v3.sub(v3.mul(n, 2 * v3.dot(n, view)), view) : n;
  const widest = Math.min(PI / 2, toon.size + toon.smooth);
  if (widest <= 0) return 0;
  return step(Math.acos(clamp(v3.dot(axis, light), -1, 1)), toon) / (2 * PI * (1 - Math.cos(widest)));
}
/** How often toonSample goes a way its light comes from, per solid angle. */
export const toonChance = (toon) => 1 / (2 * PI * Math.max(1e-9, 1 - Math.cos(Math.min(PI / 2, toon.size + toon.smooth))));
/** A way on: { d, k } with how much light it carries. */
export function toonSample(toon, n, view, r1, r2) {
  const axis = toon.glossy ? v3.sub(v3.mul(n, 2 * v3.dot(n, view)), view) : n;
  const widest = Math.min(PI / 2, toon.size + toon.smooth);
  const z = 1 - r2 * (1 - Math.cos(widest));
  const d = around(axis, z, 2 * PI * r1);
  return { d, k: v3.dot(d, n) > 0 ? step(Math.acos(clamp(z, -1, 1)), toon) : 0 };
}
/** A direction at a cosine and a turn from an axis. */
export function around(axis, z, turn) {
  const ref = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const a = v3.norm(v3.cross(ref, axis));
  const b = v3.cross(axis, a);
  const s = Math.sqrt(Math.max(0, 1 - z * z));
  return v3.norm(v3.add(v3.mul(axis, z), v3.add(v3.mul(a, s * Math.cos(turn)), v3.mul(b, s * Math.sin(turn)))));
}

// ─────────────── the colour of edges and films

/** A metal's mirror colour at a cosine, when the colour near the rim is set apart from Schlick's white. */
export function rimFresnel(f0, edge, cos) {
  const c = clamp(1 - cos, 0, 1);
  const c5 = c ** 5;
  const f5 = (6 / 7) ** 5;
  return f0.map((x, k) => Math.max(0, x + (1 - x) * c5 - (x + (1 - x) * f5) * (7 / (f5 * (6 / 7))) * (1 - edge[k]) * cos * c5 * c));
}

/** The eye's red, green and blue shares of each of 24 wavelengths, adding up to white. */
let eye = null;
function eyeTable() {
  const g = (x, a, m, s0, s1) => a * Math.exp(-0.5 * ((x - m) / (x < m ? s0 : s1)) ** 2);
  const rows = Array.from({ length: 24 }, (_, i) => {
    const l = 385 + i * 15;
    const X = g(l, 1.056, 599.8, 37.9, 31) + g(l, 0.362, 442, 16, 26.7) + g(l, -0.065, 501.1, 20.4, 26.2);
    const Y = g(l, 0.821, 568.8, 46.9, 40.5) + g(l, 0.286, 530.9, 16.3, 31.1);
    const Z = g(l, 1.217, 437, 11.8, 36) + g(l, 0.681, 459, 26, 13.8);
    return [l, 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z];
  });
  for (let k = 1; k < 4; k++) { const sum = rows.reduce((a, r) => a + r[k], 0); for (const r of rows) r[k] /= sum; }
  return rows;
}
const films = new Map();
/** What a surface under a thin clear film reflects: `thickness` in nm, the film's and the body's index (one, or one per colour). */
export function filmFresnel(thickness, film, body, cos) {
  const key = `${Math.round(thickness * 10)}|${film.toFixed(3)}|${[].concat(body).map((x) => x.toFixed(3))}`;
  let table = films.get(key);
  if (!table) {
    if (films.size > 4096) films.clear();
    table = Array.from({ length: 33 }, (_, i) => filmAt(thickness, film, body, Math.max(1e-3, i / 32)));
    films.set(key, table);
  }
  const x = clamp(cos, 0, 1) * 32;
  const i = Math.min(31, Math.floor(x));
  return table[i].map((a, k) => a + (table[i + 1][k] - a) * (x - i));
}
function filmAt(thickness, n2, body, c1) {
  eye ??= eyeTable();
  const s2 = (1 - c1 * c1) / (n2 * n2);
  if (s2 >= 1) return [1, 1, 1];
  const c2 = Math.sqrt(1 - s2);
  const bodies = [].concat(body);
  const out = bodies.map((n3) => {
    const s3 = (1 - c1 * c1) / (n3 * n3);
    if (s3 >= 1) return [1, 1, 1];
    const c3 = Math.sqrt(1 - s3);
    const pairs = [[(c1 - n2 * c2) / (c1 + n2 * c2), (n2 * c2 - n3 * c3) / (n2 * c2 + n3 * c3)], [(n2 * c1 - c2) / (n2 * c1 + c2), (n3 * c2 - n2 * c3) / (n3 * c2 + n2 * c3)]];
    const rgb = [0, 0, 0];
    for (const [l, ...w] of eye) {
      const cos = Math.cos((4 * PI * n2 * thickness * c2) / l);
      let R = 0;
      for (const [a, b] of pairs) R += (a * a + b * b + 2 * a * b * cos) / (1 + a * a * b * b + 2 * a * b * cos) / 2;
      for (let k = 0; k < 3; k++) rgb[k] += R * w[k];
    }
    return rgb.map((x) => clamp(x, 0, 1));
  });
  return out.length === 3 ? [out[0][0], out[1][1], out[2][2]] : out[0];
}
/** The index a mirror colour stands for. */
export const indexOf = (f0) => { const r = Math.sqrt(clamp(f0, 0, 0.9999)); return (1 + r) / (1 - r); };

// ─────────────── hair

const bessel = (x) => { let [sum, term] = [1, 1]; for (let k = 1; k < 24; k++) { term *= (x * x) / (4 * k * k); sum += term; if (term < sum * 1e-9) break; } return sum; };
const logBessel = (x) => (x > 12 ? x + 0.5 * (-Math.log(2 * PI) + Math.log(1 / x) + 1 / (8 * x)) : Math.log(bessel(x)));
const along = (ci, co, si, so, v) => { const [a, b] = [(ci * co) / v, (si * so) / v]; return v <= 0.1 ? Math.exp(logBessel(a) - b - 1 / v + 0.6931 + Math.log(1 / (2 * v))) : (Math.exp(-b) * bessel(a)) / (Math.sinh(1 / v) * 2 * v); };
const logistic = (x, s) => { const e = Math.exp(-Math.abs(x) / s); return e / (s * (1 + e) ** 2); };
const logisticSum = (x, s) => 1 / (1 + Math.exp(-x / s));
const turnTo = (x) => x - 2 * PI * Math.round(x / (2 * PI));
const about = (x, s) => logistic(turnTo(x), s) / (logisticSum(PI, s) - logisticSum(-PI, s));
const glass = (cos, eta) => { const c = Math.abs(cos); const g2 = eta * eta - 1 + c * c; if (g2 <= 0) return 1; const g = Math.sqrt(g2); const A = (g - c) / (g + c); const B = (c * (g + c) - 1) / (c * (g - c) + 1); return 0.5 * A * A * (1 + B * B); };

/** A ray across a strand's elliptic section: how far it goes inside on each pass, and which way it leaves (reflected, through, after one turn inside). */
function ellipsePaths(h, aspect, turn, eta) {
  // Coordinates with the wide axis along x; the light comes from direction `turn` and travels against it.
  const d = [-Math.cos(turn), -Math.sin(turn)];
  const side = [-d[1], d[0]];
  const reach = Math.hypot(side[0], aspect * side[1]);
  const from = [side[0] * h * reach, side[1] * h * reach];
  const hit = (o, dir, far) => { const A = dir[0] ** 2 + (dir[1] / aspect) ** 2; const B = o[0] * dir[0] + (o[1] * dir[1]) / aspect ** 2; const C = o[0] ** 2 + (o[1] / aspect) ** 2 - 1; const q = Math.sqrt(Math.max(0, B * B - A * C)); return (-B + (far ? q : -q)) / A; };
  const normal = (p) => { const n = [p[0], p[1] / aspect ** 2]; const l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l]; };
  const bend = (dir, n, e) => { const c = -(dir[0] * n[0] + dir[1] * n[1]); const k = 1 - e * e * (1 - c * c); if (k < 0) return null; const m = e * c - Math.sqrt(k); return [dir[0] * e + n[0] * m, dir[1] * e + n[1] * m]; };
  const flip = (dir, n) => { const c = 2 * (dir[0] * n[0] + dir[1] * n[1]); return [dir[0] - n[0] * c, dir[1] - n[1] * c]; };
  const t = hit(from, d, false);
  const p0 = [from[0] + d[0] * t, from[1] + d[1] * t];
  const n0 = normal(p0);
  const cos0 = Math.max(0, -(d[0] * n0[0] + d[1] * n0[1]));
  const r = flip(d, n0);
  const inside = bend(d, n0, 1 / eta) ?? d;
  const l1 = hit(p0, inside, true);
  const p1 = [p0[0] + inside[0] * l1, p0[1] + inside[1] * l1];
  const n1 = normal(p1);
  const inward = [-n1[0], -n1[1]];
  const back = flip(inside, n1);
  const l2 = hit(p1, back, true);
  const p2 = [p1[0] + back[0] * l2, p1[1] + back[1] * l2];
  const n2 = normal(p2);
  const out1 = bend(inside, inward, eta) ?? back;
  const out2 = bend(back, [-n2[0], -n2[1]], eta) ?? flip(back, n2);
  const angle = (x) => Math.atan2(x[1], x[0]);
  return { cos0, lengths: [l1, l2], angles: [angle(r), angle(out1), angle(out2)] };
}

/** Everything about a strand seen from one direction: the strengths of its lobes and where they lie. */
function strand(hair, n, view, t) {
  const so = clamp(v3.dot(view, t), -0.9999, 0.9999);
  const co = Math.sqrt(1 - so * so);
  const y = v3.norm(v3.sub(view, v3.mul(t, so)));
  const z = v3.cross(t, y);
  // Where across the strand the ray met it.
  const flat = v3.sub(n, v3.mul(t, v3.dot(n, t)));
  const h = v3.len(flat) > 1e-6 ? clamp(v3.dot(v3.norm(flat), z), -0.999, 0.999) : 0;
  const [m, r] = [hair.u, hair.v];
  const spread = (b) => (0.726 * b + 0.812 * b * b + 3.7 * b ** 20) ** 2;
  const v0 = Math.max(1e-7, spread(m));
  const v = [Math.max(1e-7, spread(m * (1 - hair.coat))), 0.25 * v0, 4 * v0, 4 * v0];
  const s = Math.max(1e-4, 0.626657069 * (0.265 * r + 1.194 * r * r + 5.372 * r ** 22));
  const etaP = Math.sqrt(Math.max(1e-6, hair.ior ** 2 - so * so)) / co;
  const ct = Math.sqrt(1 - (so / hair.ior) ** 2);
  let [f, f1] = [0, 0];
  let lengths;
  let turns;
  if (hair.aspect < 0.999) {
    // The wide side lies level with the ground, as far as the strand lets it.
    const wide = v3.cross(t, [0, 0, 1]);
    const level = v3.len(wide) > 1e-4 ? v3.norm(wide) : z;
    const turn = Math.atan2(v3.dot(y, v3.cross(t, level)), v3.dot(y, level));
    const e = ellipsePaths(h, hair.aspect, turn, etaP);
    lengths = e.lengths;
    turns = e.angles.map((a) => a - turn);
    f = glass(co * e.cos0, hair.ior);
  } else {
    const [go, gt] = [Math.asin(h), Math.asin(clamp(h / etaP, -1, 1))];
    lengths = [2 * Math.cos(gt), 2 * Math.cos(gt)];
    turns = [0, 1, 2].map((p) => 2 * p * gt - 2 * go + p * PI);
    f = glass(co * Math.cos(go), hair.ior);
  }
  f1 = f;
  const T = lengths.map((l) => hair.sigma.map((a) => Math.exp((-Math.max(0, a) * l) / ct)));
  const A = [[f, f, f], T[0].map((x) => (1 - f) ** 2 * x)];
  A.push(A[1].map((x, k) => x * T[1][k] * f1));
  A.push(A[2].map((x, k) => (x * f1 * T[1][k]) / Math.max(1e-6, 1 - T[1][k] * f1)));
  for (let p = 0; p < 3; p++) A[p] = A[p].map((x) => x * hair.lobes[p]);
  A[3] = A[3].map((x) => x * hair.lobes[2]);
  // The scales on a strand tilt each lobe.
  const a = hair.offset;
  const tilt = [2 * a, -a, -4 * a].map((q) => [so * Math.cos(q) - co * Math.sin(q), Math.abs(co * Math.cos(q) + so * Math.sin(q))]);
  tilt.push([so, co]);
  const light = A.map((c) => c[0] + c[1] + c[2]);
  const sum = light.reduce((x, q) => x + q, 0) || 1;
  return { t, y, z, v, s, A, tilt, turns, share: light.map((x) => x / sum) };
}
function strandValue(w, light) {
  const si = clamp(v3.dot(light, w.t), -1, 1);
  const ci = Math.sqrt(Math.max(0, 1 - si * si));
  const phi = Math.atan2(v3.dot(light, w.z), v3.dot(light, w.y));
  const value = [0, 0, 0];
  let pdf = 0;
  for (let p = 0; p < 4; p++) {
    const k = along(ci, w.tilt[p][1], si, w.tilt[p][0], w.v[p]) * (p < 3 ? about(phi - w.turns[p], w.s) : 1 / (2 * PI));
    for (let c = 0; c < 3; c++) value[c] += w.A[p][c] * k;
    pdf += w.share[p] * k;
  }
  return { value, pdf };
}
/** The way a strand runs where nothing says it: level with the ground. */
const runOf = (hair, n) => { const t = hair.tangent && v3.len(hair.tangent) > 1e-6 ? v3.norm(hair.tangent) : null; if (t) return t; const s = v3.cross([0, 0, 1], n); return v3.len(s) > 1e-6 ? v3.norm(s) : [1, 0, 0]; };

/** One-lobe hair: the angles it is measured in. */
function simple(hair, n, view) {
  const t = runOf(hair, n);
  const across = v3.sub(view, v3.mul(t, v3.dot(view, t)));
  const y = v3.norm(hair.kind === 'TRANSMISSION' ? v3.mul(across, -1) : across);
  const tr = PI / 2 - Math.acos(clamp(v3.dot(t, view), -1, 1));
  const a = Math.atan(((PI / 2 + tr) / 2 - hair.offset) / hair.u);
  const b = Math.atan(((-PI / 2 + tr) / 2 - hair.offset) / hair.u);
  return { t, y, z: v3.cross(t, y), tr, a, b };
}
/** What hair sends from one direction to another, cosine included. */
export function hairValue(hair, n, view, light) {
  if (hair.kind === 'PRINCIPLED') return strandValue(strand(hair, n, view, runOf(hair, n)), light).value;
  const w = simple(hair, n, view);
  const ti = PI / 2 - Math.acos(clamp(v3.dot(w.t, light), -1, 1));
  const ci = Math.cos(ti);
  if (ci < 1e-3) return [0, 0, 0];
  const phi = Math.abs(Math.atan2(v3.dot(light, w.z), v3.dot(light, w.y)));
  const h = (ti + w.tr) / 2 - hair.offset;
  const up = hair.u / (2 * (h * h + hair.u * hair.u) * (w.a - w.b) * ci);
  const turn = hair.kind === 'TRANSMISSION' ? hair.v / (2 * Math.atan(PI / 2 / hair.v) * (phi * phi + hair.v * hair.v)) * (phi < PI / 2 ? 1 : 0) : (Math.cos(Math.min(PI, phi / hair.v) / 2) * 0.25) / hair.v;
  return hair.color.map((c) => c * up * turn);
}
/** How often hairSample goes a way, per solid angle. */
export function hairChance(hair, n, view, light) {
  if (hair.kind === 'PRINCIPLED') return strandValue(strand(hair, n, view, runOf(hair, n)), light).pdf;
  // One lobe is drawn just as bright as it is.
  const i = hair.color.indexOf(Math.max(...hair.color));
  return hair.color[i] > 0 ? hairValue(hair, n, view, light)[i] / hair.color[i] : 0;
}
/** A way on from hair: { d, weight } or null. */
export function hairSample(hair, n, view, random) {
  if (hair.kind === 'PRINCIPLED') {
    const w = strand(hair, n, view, runOf(hair, n));
    let u = random();
    let p = 0;
    while (p < 3 && u >= w.share[p]) { u -= w.share[p]; p++; }
    const r = Math.max(1e-5, random());
    const c = 1 + w.v[p] * Math.log(r + (1 - r) * Math.exp(-2 / w.v[p]));
    const si = clamp(-c * w.tilt[p][0] + Math.sqrt(Math.max(0, 1 - c * c)) * Math.cos(2 * PI * random()) * w.tilt[p][1], -1, 1);
    const ci = Math.sqrt(1 - si * si);
    let phi = 2 * PI * random();
    if (p < 3) { const k = logisticSum(PI, w.s) - logisticSum(-PI, w.s); phi = w.turns[p] + clamp(-w.s * Math.log(1 / Math.max(1e-9, random() * k + logisticSum(-PI, w.s)) - 1), -PI, PI); }
    const d = v3.norm(v3.add(v3.mul(w.t, si), v3.add(v3.mul(w.y, ci * Math.cos(phi)), v3.mul(w.z, ci * Math.sin(phi)))));
    const { value, pdf } = strandValue(w, d);
    return pdf > 1e-9 ? { d, weight: value.map((x) => x / pdf) } : null;
  }
  const w = simple(hair, n, view);
  const ti = 2 * (hair.u * Math.tan(random() * (w.a - w.b) + w.b) + hair.offset) - w.tr;
  if (Math.abs(ti) >= PI / 2 - 1e-3) return null;
  const phi = hair.kind === 'TRANSMISSION' ? hair.v * Math.tan(2 * Math.atan(PI / 2 / hair.v) * (random() - 0.5)) : 2 * Math.asin(1 - 2 * random()) * hair.v;
  return { d: v3.norm(v3.add(v3.mul(w.t, Math.sin(ti)), v3.add(v3.mul(w.y, Math.cos(ti) * Math.cos(phi)), v3.mul(w.z, Math.cos(ti) * Math.sin(phi))))), weight: [...hair.color] };
}

// ─────────────── light in fog, water and haze

const hg = (c, g) => (1 - g * g) / (4 * PI * (1 + g * g - 2 * g * c) ** 1.5);
const draine = (c, g, a) => (hg(c, g) * (1 + a * c * c)) / (1 + (a * (1 + 2 * g * g)) / 3);
/** Drops of a diameter in µm as a blend of two simpler shapes (Jendersie and d'Eon, 2023). */
function drops(d) {
  const l = Math.log(Math.max(1e-3, d));
  if (d <= 0.1) return [13.8 * d * d, 1.1456 * d * Math.sin(9.29044 * d), 250, 0.252977 - 312.983 * d ** 4.3];
  if (d < 1.5) return [0.862 - 0.143 * l * l, 0.379685 * Math.cos(1.19692 * Math.cos(((l - 0.238604) * (l + 1.00667)) / (0.507522 - 0.15677 * l)) + 1.37932 * l + 0.0625835) + 0.344213, 250, 0.146209 * Math.cos(3.38707 * l + 2.11193) + 0.316072 + 0.0778917 * l];
  if (d < 5) return [0.0604931 * Math.log(l) + 0.940256, 0.500411 - 0.081287 / (-2 * l + Math.tan(l) + 1.27551), 7.30354 * l + 6.31675, 0.026914 * (l - Math.cos(5.68947 * (Math.log(l) - 0.0292149))) + 0.376475];
  return [Math.exp(-0.0990567 / (d - 1.67154)), Math.exp(-2.20679 / (d + 3.91029) - 0.428934), Math.exp(3.62489 - 8.29288 / (d + 5.52825)), Math.exp(-0.599085 / (d - 0.641583) - 0.665888)];
}
/** Sea water: particles of all sizes, by index and the share thrown back (Fournier and Forand). */
function sea(ior, back) {
  const m = 4 / (3 * Math.max(1e-4, ior - 1) ** 2);
  const d90 = m / 2;
  const thrown = (v) => { const p = d90 ** v; return 1 - (1 - d90 * p - 0.5 * (1 - p)) / ((1 - d90) * p); };
  let [lo, hi] = [-1.999, -1e-4];
  const want = clamp(back, 1e-4, 0.4999);
  const up = thrown(hi) > thrown(lo);
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (thrown(mid) > want === up) hi = mid; else lo = mid; }
  const v = (lo + hi) / 2;
  const d180 = m;
  const p180 = d180 ** v;
  return (c) => {
    const s2 = Math.max(1e-9, (1 - c) / 2);
    const d = m * s2;
    if (Math.abs(1 - d) < 1e-4) return sea.near ?? 0;
    const p = d ** v;
    return Math.max(0, (v * (1 - d) - (1 - p) + (d * (1 - p) - v * (1 - d)) / s2) / (4 * PI * (1 - d) ** 2 * p) + ((1 - p180) * (3 * c * c - 1)) / (16 * PI * (d180 - 1) * p180));
  };
}
/** The share of light a medium sends off at a cosine from straight on, per steradian. */
export function phaseFunction(phase) {
  switch (phase.kind) {
    case 'RAYLEIGH': return (c) => (3 / (16 * PI)) * (1 + c * c);
    case 'DRAINE': return (c) => draine(c, clamp(phase.g ?? 0, -0.999, 0.999), phase.alpha ?? 0.5);
    case 'MIE': { const [g, gd, a, w] = drops(clamp(phase.diameter ?? 20, 0.01, 50)); return (c) => (1 - w) * hg(c, g) + w * draine(c, gd, a); }
    case 'FOURNIER_FORAND': return sea(phase.ior ?? 1.33, phase.backscatter ?? 0.1);
    default: return (c) => hg(c, clamp(phase.g ?? 0, -0.999, 0.999));
  }
}
const phases = new Map();
/** The same as steps to draw from: { at(cosine), sample(random) → cosine }. Both agree, so a drawn direction needs no weight. */
export function phaseTable(phase) {
  const key = JSON.stringify(phase);
  let table = phases.get(key);
  if (table) return table;
  const f = phaseFunction(phase);
  // Finer near straight on, where haze is brightest.
  const N = 720;
  const edge = Float64Array.from({ length: N + 1 }, (_, i) => Math.cos(PI * (i / N) ** 2.2));
  const sum = new Float64Array(N + 1);
  const level = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const w = edge[i] - edge[i + 1];
    level[i] = (f(edge[i] - w * 0.1) + f(edge[i] - w * 0.5) + f(edge[i] - w * 0.9)) / 3;
    sum[i + 1] = sum[i] + level[i] * w * 2 * PI;
  }
  const total = sum[N] || 1;
  const find = (test) => { let [a, b] = [0, N - 1]; while (a < b) { const m = (a + b + 1) >> 1; if (test(m)) a = m; else b = m - 1; } return a; };
  table = {
    total,
    at: (c) => level[find((i) => edge[i] >= c)] / total,
    sample: (r) => { const i = find((k) => sum[k] <= r * total); const w = sum[i + 1] - sum[i]; return edge[i] + (edge[i + 1] - edge[i]) * (w > 0 ? (r * total - sum[i]) / w : 0); },
  };
  if (phases.size > 64) phases.clear();
  phases.set(key, table);
  return table;
}
