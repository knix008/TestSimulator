// What the deforming modifiers do with all their settings. Those from before a modifier had them all (no `full` on it) keep their own ways in modifiers.js.
import { cloneMesh, edgeMap, v3 } from './mesh.js';
import { angleNormals, standOff, surfaceQueries } from './shrink.js';
import { fbm } from './noise.js';
import { catmullClark, latticeDeform } from './modifiers.js';
import { curvePoints, mapped } from './curvemap.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
const UNMOVED = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const AXES = ['X', 'Y', 'Z'];
const axisOf = (name) => AXES.indexOf(name);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const mulPoint = (m, p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
export const turn = (m, p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2]);
export function mulMatrix(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}
export function invert(m) {
  const [a, b, c] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  const det = v3.dot(a, v3.cross(b, c));
  if (Math.abs(det) < 1e-14) return null;
  const rows = [v3.cross(b, c), v3.cross(c, a), v3.cross(a, b)].map((r) => v3.mul(r, 1 / det));
  const t = [m[12], m[13], m[14]];
  return [rows[0][0], rows[1][0], rows[2][0], 0, rows[0][1], rows[1][1], rows[2][1], 0, rows[0][2], rows[1][2], rows[2][2], 0, ...rows.map((r) => -v3.dot(r, t)), 1];
}
const originOf = (m) => [m[12], m[13], m[14]];

/** How much of a modifier each vertex takes: by its group, or all of it. Null when the group is not there. */
export function shareOf(mesh, name, invertIt = false) {
  if (!name) return () => 1;
  const w = mesh.vgroups?.find((g) => g.name === name)?.w;
  if (!w) return null;
  return invertIt ? (i) => 1 - (w[i] ?? 0) : (i) => w[i] ?? 0;
}

const edgesOf = (mesh) => [...edgeMap(mesh).values()];
const borderOf = (mesh) => { const out = new Uint8Array(mesh.verts.length); for (const e of edgesOf(mesh)) if (e.faces.length === 1) out[e.a] = out[e.b] = 1; return out; };

// ─────────────── smoothing

/** Each round moves a vertex towards the mean of the middles of its edges. */
function smooth(mesh, mod, share) {
  const edges = edgesOf(mesh);
  const n = mesh.verts.length;
  const now = Float64Array.from(mesh.verts.flat());
  const count = new Float64Array(n);
  for (const e of edges) { count[e.a]++; count[e.b]++; }
  const on = [mod.useX !== false, mod.useY !== false, mod.useZ !== false];
  const sum = new Float64Array(n * 3);
  const part = Float64Array.from({ length: n }, (_, i) => mod.factor * share(i));
  for (let round = 0; round < mod.iterations; round++) {
    sum.fill(0);
    for (const { a, b } of edges) for (let k = 0; k < 3; k++) { const mid = (now[a * 3 + k] + now[b * 3 + k]) / 2; sum[a * 3 + k] += mid; sum[b * 3 + k] += mid; }
    // A vertex with no edges has nothing to lean on and sinks to the middle.
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) if (on[k]) now[i * 3 + k] += part[i] * (sum[i * 3 + k] / (count[i] || 1) - now[i * 3 + k]);
  }
  return mesh.verts.map((_, i) => [now[i * 3], now[i * 3 + 1], now[i * 3 + 2]]);
}

/** Solves A·x = b where A has ones plus `diag` along it and takes `links` away: a few steps of the stabilised gradient method for lopsided matrices. */
function solve(diag, start, ends, weights, b, guess) {
  const n = diag.length;
  const times = (x) => { const y = new Float64Array(n); for (let i = 0; i < n; i++) { let s = (1 + diag[i]) * x[i]; for (let k = start[i]; k < start[i + 1]; k++) s -= weights[k] * x[ends[k]]; y[i] = s; } return y; };
  const ease = (x) => x.map((v, i) => v / (1 + diag[i] || 1));
  const dot = (p, q) => { let s = 0; for (let i = 0; i < n; i++) s += p[i] * q[i]; return s; };
  const x = Float64Array.from(guess);
  const r = times(x).map((v, i) => b[i] - v);
  const r0 = Float64Array.from(r);
  const stop = 1e-22 * Math.max(dot(b, b), 1e-12);
  let [rho, alpha, omega] = [1, 1, 1];
  let [v, p] = [new Float64Array(n), new Float64Array(n)];
  for (let step = 0; step < 2000 && dot(r, r) > stop; step++) {
    const next = dot(r0, r);
    if (!next) break;
    const beta = (next / rho) * (alpha / omega);
    rho = next;
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * (p[i] - omega * v[i]);
    const y = ease(p);
    v = times(y);
    alpha = rho / dot(r0, v);
    for (let i = 0; i < n; i++) { x[i] += alpha * y[i]; r[i] -= alpha * v[i]; }
    const z = ease(r);
    const t = times(z);
    const tt = dot(t, t);
    if (!tt) break;
    omega = dot(t, r) / tt;
    for (let i = 0; i < n; i++) { x[i] += omega * z[i]; r[i] -= omega * t[i]; }
  }
  return x;
}

/** Evens out the surface by its curvature: every round solves for the shape that this flow comes to. A border follows itself only, or with `borderAlone` (as editing does) goes to the origin. */
function laplacian(mesh, mod, share) {
  const n = mesh.verts.length;
  const edges = edgesOf(mesh);
  const border = borderOf(mesh);
  const fans = mesh.faces.length;
  // Every corner of a face counts with the triangle it makes with the corners beside it.
  const tris = mesh.faces.flatMap((f) => f.map((v, i) => [f[(i + f.length - 1) % f.length], v, f[(i + 1) % f.length], 1 / 3]));
  const volumeOf = (at) => { let s = 0; for (const f of mesh.faces) for (let i = 1; i + 1 < f.length; i++) { const [a, b, c] = mod.borderAlone ? [f.at(-1) * 3, f[i - 1] * 3, f[i] * 3] : [f[0] * 3, f[i] * 3, f[i + 1] * 3]; s += (at[a] * (at[b + 1] * at[c + 2] - at[b + 2] * at[c + 1]) + at[a + 1] * (at[b + 2] * at[c] - at[b] * at[c + 2]) + at[a + 2] * (at[b] * at[c + 1] - at[b + 1] * at[c])) / 6; } return s; };
  let now = Float64Array.from(mesh.verts.flat());
  const keys = new Map(edges.map((e, i) => [e.a < e.b ? e.a * n + e.b : e.b * n + e.a, i]));
  // Cutting a quad makes links across it, which its edges do not have.
  const links = edges.map((e) => [e.a, e.b]);
  const linkOf = (a, b) => { const key = a < b ? a * n + b : b * n + a; let i = keys.get(key); if (i == null) { i = links.length; links.push([a, b]); keys.set(key, i); } return i; };
  const cut = tris.map(([a, b, c, k]) => [a, b, c, linkOf(b, c), linkOf(c, a), linkOf(a, b), k]);
  // How much each pulls is measured once, on the shape it comes in with.
  const cot = new Float64Array(links.length);
  const area = new Float64Array(n);
  const P = (i) => [now[i * 3], now[i * 3 + 1], now[i * 3 + 2]];
  for (const [a, b, c, la, lb, lc, k] of cut) {
    const [p, q, r] = [P(a), P(b), P(c)];
    const twice = v3.len(v3.cross(v3.sub(q, p), v3.sub(r, p)));
    for (const v of [a, b, c]) area[v] += (k * twice) / 2;
    if (twice < 1e-14) continue;
    cot[la] += (k * v3.dot(v3.sub(q, p), v3.sub(r, p))) / twice;
    cot[lb] += (k * v3.dot(v3.sub(r, q), v3.sub(p, q))) / twice;
    cot[lc] += (k * v3.dot(v3.sub(p, r), v3.sub(q, r))) / twice;
  }
  const near = Array.from({ length: n }, () => []);
  links.forEach(([a, b], i) => {
    if (!border[a]) near[a].push([b, cot[i]]);
    if (!border[b]) near[b].push([a, cot[i]]);
    if (!mod.borderAlone && i < edges.length && edges[i].faces.length === 1) { const w = 1 / (v3.dist(P(a), P(b)) || 1); near[a].push([b, w]); near[b].push([a, w]); }
  });
  const diag = new Float64Array(n);
  const start = new Int32Array(n + 1);
  const [ends, weights] = [[], []];
  for (let i = 0; i < n; i++) {
    const held = share(i);
    const sum = near[i].reduce((s, [, w]) => s + w, 0);
    const pull = border[i] ? 2 * mod.border * held : mod.normalized ? mod.factor * held : (mod.factor * held) / (12 * area[i]);
    if (mod.borderAlone && border[i]) diag[i] = pull;
    else if (Math.abs(sum) > 1e-12 && Number.isFinite(pull) && pull) { diag[i] = pull; for (const [j, w] of near[i]) { ends.push(j); weights.push((pull * w) / sum); } }
    start[i + 1] = ends.length;
  }
  for (let round = 0; round < mod.iterations; round++) {
    const was = now;
    now = Float64Array.from(was);
    const axes = [mod.x, mod.y, mod.z];
    const line = (k) => Float64Array.from({ length: n }, (_, i) => was[i * 3 + k]);
    for (let k = 0; k < 3; k++) if (axes[k]) { const b = line(k); solve(diag, start, ends, weights, b, b).forEach((x, i) => { now[i * 3 + k] = x; }); }
    if (mod.preserveVolume && fans) {
      // Back to the volume it had, about the middle its vertices had.
      const middle = [0, 1, 2].map((k) => { if (mod.borderAlone) return 0; let s = 0; for (let i = 0; i < n; i++) s += was[i * 3 + k]; return s / n; });
      const about = (at) => at.map((x, i) => x - middle[i % 3]);
      const [before, after] = [volumeOf(about(was)), volumeOf(about(now))];
      if (after) { const size = Math.cbrt(before / after); for (let i = 0; i < n * 3; i++) if (axes[i % 3]) now[i] = middle[i % 3] + (now[i] - middle[i % 3]) * size; }
    }
  }
  return mesh.verts.map((_, i) => [now[i * 3], now[i * 3 + 1], now[i * 3 + 2]]);
}

/** Rounds that move each vertex by the mean way to its neighbours, or with the longer edges counting for more. */
function relaxed(mesh, verts, mod, share) {
  const n = verts.length;
  const edges = edgesOf(mesh);
  const border = mod.pinBoundary ? borderOf(mesh) : null;
  const byLength = mod.smoothType === 'LENGTH_WEIGHTED';
  const now = Float64Array.from(verts.flat());
  const part = Float64Array.from({ length: n }, (_, i) => (border?.[i] ? 0 : mod.factor * share(i)));
  const [move, sum, count] = [new Float64Array(n * 3), new Float64Array(n), new Float64Array(n)];
  if (byLength) { for (const { a, b } of edges) { count[a]++; count[b]++; } for (let i = 0; i < n; i++) if (count[i]) part[i] *= 2 / count[i]; }
  for (let round = 0; round < mod.iterations; round++) {
    move.fill(0);
    sum.fill(0);
    for (const { a, b } of edges) {
      const d = [0, 1, 2].map((k) => now[b * 3 + k] - now[a * 3 + k]);
      const w = byLength ? v3.len(d) : 1;
      sum[a] += w;
      sum[b] += w;
      for (let k = 0; k < 3; k++) { move[a * 3 + k] += d[k] * w; move[b * 3 + k] -= d[k] * w; }
    }
    for (let i = 0; i < n; i++) if (sum[i] > 1e-12 && part[i]) for (let k = 0; k < 3; k++) now[i * 3 + k] += (part[i] * move[i * 3 + k]) / sum[i];
  }
  return verts.map((_, i) => [now[i * 3], now[i * 3 + 1], now[i * 3 + 2]]);
}

/** Smooths what came before it, then gives back what the same smoothing takes from the rest shape, turned as each face corner has turned. */
function corrective(mesh, mod, share, ctx) {
  const even = relaxed(mesh, mesh.verts, mod, share);
  if (mod.onlySmooth) return even;
  const rest = mod.restSource === 'BIND' ? mod.bound?.verts : ctx.orco;
  if (rest?.length !== mesh.verts.length) return null;
  const restEven = relaxed(mesh, rest, mod, share);
  const corner = (verts, prev, v, next) => {
    const [a, b] = [v3.norm(v3.sub(verts[prev], verts[v])), v3.norm(v3.sub(verts[next], verts[v]))];
    const [x, y] = [v3.norm(v3.add(a, b)), v3.norm(v3.cross(a, b))];
    if (!v3.len(x) || !v3.len(y)) return null;
    return { axes: [x, y, v3.cross(x, y)], turn: Math.PI - Math.acos(clamp(v3.dot(a, b), -1, 1)) };
  };
  const sum = new Float64Array(mesh.verts.length);
  const back = mesh.verts.map(() => [0, 0, 0]);
  for (const face of mesh.faces) face.forEach((v, i) => {
    const [p, q] = [face[(i + face.length - 1) % face.length], face[(i + 1) % face.length]];
    const is = corner(even, p, v, q);
    if (!is) return;
    sum[v] += is.turn;
    const was = corner(restEven, p, v, q);
    if (!was) return;
    const d = v3.sub(rest[v], restEven[v]);
    was.axes.forEach((axis, k) => { const s = v3.dot(d, axis) * is.turn; for (let c = 0; c < 3; c++) back[v][c] += is.axes[k][c] * s; });
  });
  return even.map((v, i) => (sum[i] ? v3.add(v, v3.mul(back[i], mod.scale / sum[i])) : v));
}

// ─────────────── simple deform

function simple(mesh, mod, share, ctx) {
  const there = mod.origin != null ? ctx.matrixInLocal?.(mod.origin) : null;
  const back = there && invert(there);
  const axis = Math.max(0, axisOf(mod.axis));
  // In its own frame the axis it works along is the last one.
  const order = [(axis + 1) % 3, (axis + 2) % 3, axis];
  const bend = mod.mode === 'BEND';
  // Bending runs along Z; about Z itself, along X.
  const along = bend ? order.indexOf(axis === 2 ? 0 : 2) : 2;
  const own = mesh.verts.map((v) => { const p = back ? mulPoint(back, v) : v; return order.map((k) => p[k]); });
  let [lo, hi] = [Infinity, -Infinity];
  for (const p of own) { lo = Math.min(lo, p[along]); hi = Math.max(hi, p[along]); }
  const [from, to] = [mod.limitStart ?? 0, mod.limitEnd ?? 1];
  const limit = [lo + (hi - lo) * from, lo + (hi - lo) * to];
  const span = Math.max(1e-7, limit[1] - limit[0]);
  const turned = mod.mode === 'TWIST' || bend;
  const factor = (turned ? (mod.angle * Math.PI) / 180 : mod.factor) / span;
  const locked = [mod.lockX, mod.lockY, mod.lockZ];
  const move = { TWIST: twisted, BEND: bent(order, along, axis), TAPER: tapered, STRETCH: stretched }[mod.mode] ?? ((p) => p);
  return mesh.verts.map((v, i) => {
    const w = share(i);
    if (!w) return v;
    const p = [...own[i]];
    const rest = [0, 0, 0];
    const hold = (k, a, b) => { const x = clamp(p[k], a, b); rest[k] += p[k] - x; p[k] = x; };
    if (!bend) order.forEach((k, j) => { if (locked[k] && k !== order[along]) hold(j, 0, 0); });
    hold(along, limit[0], limit[1]);
    const q = move(p, rest, factor);
    const at = [0, 0, 0];
    order.forEach((k, j) => { at[k] = q[j]; });
    return v3.lerp(v, there && back ? mulPoint(there, at) : at, w);
  });
}
const twisted = (p, rest, f) => { const [s, c] = [Math.sin(p[2] * f), Math.cos(p[2] * f)]; return [p[0] * c - p[1] * s + rest[0], p[0] * s + p[1] * c + rest[1], p[2] + rest[2]]; };
const tapered = (p, rest, f) => [p[0] * (1 + p[2] * f) + rest[0], p[1] * (1 + p[2] * f) + rest[1], p[2] + rest[2]];
const stretched = (p, rest, f) => { const s = p[2] * p[2] * f - f + 1; return [p[0] * s + rest[0], p[1] * s + rest[1], p[2] * (1 + f) + rest[2]]; };
const bent = (order, along) => (p, rest, f) => {
  if (Math.abs(f) < 1e-7) return v3.add(p, rest);
  const other = along === 0 ? 1 : 0;
  const [s, c] = [Math.sin(p[along] * f), Math.cos(p[along] * f)];
  const q = [...p];
  q[along] = -(p[other] - 1 / f) * s + c * rest[along];
  q[other] = (p[other] - 1 / f) * c + 1 / f + s * rest[along] + rest[other];
  q[2] = p[2] + rest[2];
  return q;
};

// ─────────────── cast

function cast(mesh, mod, share, ctx) {
  const there = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
  const back = there && mod.useTransform ? invert(there) : null;
  const center = there && !back ? originOf(there) : [0, 0, 0];
  const enter = (v) => (back ? mulPoint(back, v) : v3.sub(v, center));
  const leave = (p) => (back ? mulPoint(there, p) : v3.add(p, center));
  const on = [mod.useX !== false, mod.useY !== false, mod.useZ !== false];
  const held = (v) => mod.radius > 1e-7 && v3.len(v) > mod.radius;
  const own = mesh.verts.map(enter);
  const spread = (p, q, w) => p.map((x, k) => (on[k] ? x + (q[k] - x) * mod.factor * w : x));
  if (mod.castType === 'CUBOID') {
    const size = mod.sizeFromRadius ? mod.radius : mod.size;
    let [lo, hi] = [[-size, -size, -size], [size, size, size]];
    if (!(size > 1e-7)) {
      [lo, hi] = [[0, 1, 2].map((k) => Math.min(...own.map((p) => p[k]))), [0, 1, 2].map((k) => Math.max(...own.map((p) => p[k])))];
      // About an object it reaches as far to both sides.
      if (there && !back) { hi = hi.map((x, k) => Math.max(Math.abs(x), Math.abs(lo[k]))); lo = hi.map((x) => -x); }
    }
    return mesh.verts.map((v, i) => {
      const p = own[i];
      const w = share(i);
      if (!w || (mod.radius > 1e-7 && p.some((x) => Math.abs(x) > mod.radius)) || v3.len(p) < 1e-7) return v;
      // Out along the way from the center until it meets the box.
      let k = Infinity;
      for (let a = 0; a < 3; a++) if (Math.abs(p[a]) > 1e-7) k = Math.min(k, (p[a] > 0 ? hi[a] : lo[a]) / p[a]);
      return leave(spread(p, v3.mul(p, k), w));
    });
  }
  const flat = mod.castType === 'CYLINDER';
  let size = mod.sizeFromRadius ? mod.radius : mod.size;
  if (!(size > 1e-7)) size = own.reduce((s, p) => s + (flat && back ? Math.hypot(p[0], p[1], p[2]) : v3.len(p)), 0) / (own.length || 1) || 10;
  return mesh.verts.map((v, i) => {
    const p = own[i];
    const w = share(i);
    const way = flat ? [p[0], p[1], 0] : p;
    if (!w || held(way)) return v;
    const q = v3.mul(v3.norm(way), size);
    if (flat) q[2] = p[2];
    return leave(spread(p, q, w));
  });
}

// ─────────────── displace, wave

function displace(mesh, mod, share, ctx) {
  const look = ctx.texture?.(mod, mesh) ?? null;
  const noise = mod.pattern === 'NOISE' && !mod.texture;
  const own = mod.direction === 'NORMAL' || mod.direction === 'CUSTOM_NORMAL';
  const normals = own ? (mod.direction === 'CUSTOM_NORMAL' && mesh.cornerNormals ? meanCorners(mesh) : angleNormals(mesh)) : null;
  const world = mod.space === 'GLOBAL' ? ctx.toWorld?.() : null;
  const ways = [0, 1, 2].map((k) => (world ? [world[k], world[4 + k], world[8 + k]] : [0, 1, 2].map((a) => Number(a === k))));
  const axis = axisOf(mod.direction);
  return mesh.verts.map((v, i) => {
    const strength = mod.strength * share(i);
    if (!strength) return v;
    const seen = look ? look(i, v) : noise ? { intensity: fbm(v[0] * mod.scale, v[1] * mod.scale, v[2] * mod.scale) } : null;
    if (mod.direction === 'RGB_TO_XYZ') {
      if (!seen) return v;
      const move = [seen.r ?? seen.intensity, seen.g ?? seen.intensity, seen.b ?? seen.intensity].map((x) => (x - mod.midlevel) * strength);
      return v3.add(v, world ? v3.add(v3.add(v3.mul(ways[0], move[0]), v3.mul(ways[1], move[1])), v3.mul(ways[2], move[2])) : move);
    }
    return v3.add(v, v3.mul(own ? normals[i] : ways[axis] ?? ways[2], ((seen?.intensity ?? 1) - mod.midlevel) * strength));
  });
}
const meanCorners = (mesh) => {
  const out = mesh.verts.map(() => [0, 0, 0]);
  mesh.faces.forEach((face, f) => face.forEach((v, k) => { out[v] = v3.add(out[v], mesh.cornerNormals[f][k]); }));
  return out.map((n) => (v3.len(n) ? v3.norm(n) : n));
};

/** One crest, or one after another, running out from where the wave starts. */
function wave(mesh, mod, share, ctx) {
  const look = ctx.texture?.(mod, mesh) ?? null;
  const time = (ctx.frame ?? 1) - mod.timeOffset;
  let height = mod.height;
  if (mod.lifetime && time > mod.lifetime) {
    const over = time - mod.lifetime;
    const damping = mod.dampingTime || 10;
    height = over > damping ? 0 : mod.height * (1 - Math.sqrt(over / damping));
  }
  const least = 1 / Math.exp((mod.width * mod.narrowness) ** 2);
  const there = mod.startPositionObject != null ? ctx.matrixInLocal?.(mod.startPositionObject) : null;
  const start = there ? originOf(there) : [mod.startPositionX, mod.startPositionY];
  const normals = mod.useNormal ? angleNormals(mesh) : null;
  return mesh.verts.map((v, i) => {
    const w = share(i);
    if (!w || !height) return v;
    const [x, y] = [v[0] - start[0], v[1] - start[1]];
    let at = mod.useX ? (mod.useY ? Math.hypot(x, y) : x) : mod.useY ? y : 0;
    const distance = Math.abs(at);
    at -= time * mod.speed;
    if (mod.useCyclic) at = ((at - mod.width) % (2 * mod.width)) + mod.width;
    if (!(at > -mod.width && at < mod.width)) return v;
    let fade = w;
    if (mod.falloffRadius > 0) fade *= clamp(1 - distance / mod.falloffRadius, 0, 1);
    const lift = (1 / Math.exp((at * mod.narrowness) ** 2) - least) * height * fade * (look?.(i, v)?.intensity ?? 1);
    if (!normals) return [v[0], v[1], v[2] + lift];
    return v.map((c, k) => (mod[`useNormal${AXES[k]}`] ? c + lift * normals[i][k] : c));
  });
}

// ─────────────── hook, warp

/** How much is left at `distance`, by the kind of falloff; NONE, or no radius: all of it. */
function fading(mod) {
  const { falloffType: type, radius } = mod;
  if (type === 'NONE' || !(radius > 0)) return () => 1;
  const points = type === 'CURVE' ? curvePoints(mod.falloffCurve) : null;
  return (distance) => {
    if (distance > radius) return 0;
    const x = 1 - distance / radius;
    if (points) return mapped(points, x, 0, 1);
    switch (type) {
      case 'SMOOTH': return x * x * (3 - 2 * x);
      case 'SPHERE': return Math.sqrt(Math.max(0, 2 * x - x * x));
      case 'ROOT': return Math.sqrt(x);
      case 'SHARP': return x * x;
      case 'CONSTANT': return 1;
      case 'INVERSE_SQUARE': return x * (2 - x);
      default: return x;
    }
  };
}

function hook(mesh, mod, share, ctx) {
  const to = mod.object != null ? ctx.matrixInLocal?.(mod.object, mod.bone) : null;
  const back = to && mod.bound?.matrix ? invert(mod.bound.matrix) : null;
  if (!back) return null;
  const move = mulMatrix(to, back);
  const held = mod.verts?.length ? new Set(mod.verts) : null;
  const left = fading(mod);
  // Measured in the space the hook had when it took hold, if its own scale is to count.
  const measure = mod.falloffUniform ? (p) => turn(back, p) : (p) => p;
  const center = measure([mod.centerX ?? 0, mod.centerY ?? 0, mod.centerZ ?? 0]);
  return mesh.verts.map((v, i) => {
    if (held && !held.has(i)) return v;
    const w = mod.strength * share(i) * left(v3.dist(measure(v), center));
    return w ? v3.lerp(v, mulPoint(move, v), w) : v;
  });
}

function warp(mesh, mod, share, ctx) {
  const [from, to] = [['objectFrom', 'boneFrom'], ['objectTo', 'boneTo']].map(([o, b]) => (mod[o] != null ? ctx.matrixInLocal?.(mod[o], mod[b]) : null));
  const back = from && to ? invert(from) : null;
  if (!back) return null;
  const look = ctx.texture?.(mod, mesh) ?? null;
  const whole = mulMatrix(to, back);
  const left = fading(mod);
  const middle = originOf(from);
  // Turning and scaling part of the way instead of going straight there, so that nothing thins out.
  const way = [new Vector3(), new Quaternion(), new Vector3()];
  if (mod.volumePreserve) new Matrix4().fromArray(mulMatrix(back, to)).decompose(...way);
  return mesh.verts.map((v, i) => {
    let w = share(i) * left(v3.dist(v, middle)) * mod.strength;
    if (w && look) w *= look(i, v).intensity;
    if (!w) return v;
    if (!mod.volumePreserve || w === 1) return v3.lerp(v, mulPoint(whole, v), w);
    const part = new Matrix4().compose(way[0].clone().multiplyScalar(w), new Quaternion().slerp(way[1], w), new Vector3(1, 1, 1).lerp(way[2], w));
    return mulPoint(from, mulPoint(part.elements, mulPoint(back, v)));
  });
}

// ─────────────── shrinkwrap

/** A target as its own space has it, with the ways there and back. */
function targetIn(ctx, id) {
  const there = id != null ? (ctx.matrixInLocal ? ctx.matrixInLocal(id) : ctx.meshInLocal && UNMOVED) : null;
  const back = there && invert(there);
  const mesh = back ? ctx.meshInLocal?.(id) : null;
  if (!mesh?.verts.length) return null;
  return { there, back, on: surfaceQueries({ ...mesh, verts: mesh.verts.map((v) => mulPoint(back, v)) }, { smooth: true }) };
}
function shrinkwrap(mesh, mod, share, ctx) {
  const target = targetIn(ctx, mod.object);
  if (!target) return null;
  const { there, back, on } = target;
  if (mod.mode === 'PROJECT') return projected(mesh, mod, share, [target, targetIn(ctx, mod.auxiliaryTarget)].filter(Boolean));
  return mesh.verts.map((v, i) => {
    const w = share(i);
    if (!w) return v;
    const p = mulPoint(back, v);
    const hit = mod.mode === 'NEAREST_VERTEX' ? on.vertex(p) : mod.mode === 'TARGET_PROJECT' ? on.through(p) : on.nearest(p);
    if (!hit) return v;
    return v3.lerp(v, mulPoint(there, standOff(p, hit, mod.offset, mod.mode === 'NEAREST_VERTEX' ? 'ON_SURFACE' : mod.wrapMode)), w);
  });
}
/** Along one way, or along each vertex's own normal, and back the other way if asked: the nearer of the two. */
function projected(mesh, mod, share, targets) {
  if (!mod.positive && !mod.negative) return null;
  const axes = [mod.projectX, mod.projectY, mod.projectZ].map(Number);
  const fixed = axes.some(Boolean) ? v3.norm(axes) : null;
  let normals = null;
  if (!fixed) normals = angleNormals(mesh);
  // Subdividing smooths where the rays start, not which way they go.
  const smooth = !fixed && mod.subsurfLevels > 0 && mesh.faces.length > 0;
  const starts = smooth ? smoothPlaces(mesh, mod.subsurfLevels) : mesh.verts;
  const opposite = { OFF: 'OFF', FRONT: 'BACK', BACK: 'FRONT' };
  const reach = mod.projectLimit > 0 ? mod.projectLimit : Infinity;
  return mesh.verts.map((v, i) => {
    const w = share(i);
    if (!w) return v;
    const way = fixed ?? normals[i];
    const from = starts[i];
    let best = null;
    const look = (dir, cull) => {
      for (const { there, back, on } of targets) {
        const p = mulPoint(back, from);
        const d = turn(back, dir);
        const size = v3.len(d);
        const hit = on.along(p, d, { far: (best ? best.distance : reach) * size, cull });
        if (!hit) continue;
        const point = mulPoint(there, hit.point);
        best = { point, distance: v3.dist(point, from), normal: v3.norm(fromNormal(back, hit.normal)), above: () => v3.norm(turn(there, hit.above())) };
      }
    };
    if (mod.positive) look(way, mod.cullFace);
    if (mod.negative) look(v3.mul(way, -1), mod.invertCull ? opposite[mod.cullFace] : mod.cullFace);
    return best ? v3.lerp(v, standOff(from, best, mod.offset, mod.wrapMode), w) : v;
  });
}
/** Where the vertices of a mesh go when it is subdivided. */
function smoothPlaces(mesh, levels) {
  let fine = mesh;
  for (let i = 0; i < Math.min(levels, 6); i++) fine = catmullClark(fine);
  return fine.verts.slice(fine.verts.length - mesh.verts.length);
}
/** A normal of the space `back` leads into, as the one it leads from has it. */
const fromNormal = (back, n) => [0, 1, 2].map((k) => back[k * 4] * n[0] + back[k * 4 + 1] * n[1] + back[k * 4 + 2] * n[2]);

// ─────────────── along a curve

/** The chosen axis runs along the curve; across it the mesh is carried by the curve's own frame, tilt and size. */
function alongCurve(mesh, mod, share, ctx) {
  const path = mod.object != null ? ctx.pathInLocal?.(mod.object) : null;
  if (!path) return null;
  const { toCurve, fromCurve, curve } = path;
  const name = mod.axis ?? 'POS_X';
  const back = name.startsWith('NEG');
  const axis = axisOf(name.at(-1));
  const own = mesh.verts.map((v) => mulPoint(toCurve, v));
  // Past an end it goes straight on, as the last stretch does.
  const ends = [[1, 0], [path.points.length - 2, path.points.length - 1]].map(([a, b]) => v3.norm(v3.sub(path.points[b], path.points[a])));
  let [lo, hi] = [0, 0];
  if (curve.pathBounds || curve.pathStretch) { lo = Infinity; hi = -Infinity; for (const p of own) { lo = Math.min(lo, p[axis]); hi = Math.max(hi, p[axis]); } }
  return mesh.verts.map((v, i) => {
    const w = share(i);
    if (!w) return v;
    const p = own[i];
    const run = curve.pathStretch ? hi - lo || 1 : path.length || 1;
    let at = back ? -(p[axis] - hi) / run : (p[axis] - lo) / run;
    if (path.cyclic) at -= Math.floor(at);
    const spot = path.at(at);
    const beyond = path.cyclic ? 0 : (at - clamp(at, 0, 1)) * path.length;
    const way = spot.way;
    const up = spot.up;
    const side = v3.cross(up, way);
    const size = curve.pathRadius === false ? 1 : spot.radius;
    // Which of its own axes look to the side and up, with the axis along the curve pointing at `way`.
    const [a, b] = back ? [[-p[2], -p[1]], [-p[0], -p[2]], [-p[1], -p[0]]][axis] : [p[(axis + 1) % 3], p[(axis + 2) % 3]];
    const q = v3.add(v3.add(spot.point, v3.mul(ends[at > 0 ? 1 : 0], Math.abs(beyond))), v3.add(v3.mul(side, a * size), v3.mul(up, b * size)));
    return v3.lerp(v, mulPoint(fromCurve, q), w);
  });
}

function inLattice(mesh, mod, share, ctx) {
  const lattice = mod.object != null ? ctx.latticeInLocal?.(mod.object) : null;
  if (!lattice) return null;
  const moved = latticeDeform(mesh, lattice).verts;
  return mesh.verts.map((v, i) => v3.lerp(v, moved[i], mod.strength * share(i)));
}

const FULL = { SHRINKWRAP: shrinkwrap, HOOK: hook, WARP: warp, CORRECTIVE_SMOOTH: corrective, LAPLACIANSMOOTH: laplacian, LATTICE: inLattice, SMOOTH: smooth, SIMPLE_DEFORM: simple, CAST: cast, DISPLACE: displace, WAVE: wave, CURVE: alongCurve };
export const deformsFully = (mod) => Boolean(mod.full && FULL[mod.type]);
/** The mesh moved by one of the modifiers above. */
export function deformFully(mesh, mod, ctx) {
  const out = cloneMesh(mesh);
  const share = shareOf(mesh, mod.vertexGroup, mod.invertGroup);
  if (share) out.verts = FULL[mod.type](mesh, mod, share, ctx)?.map((v) => [...v]) ?? out.verts;
  return out;
}
