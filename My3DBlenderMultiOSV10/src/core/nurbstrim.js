// Trimming a NURBS surface: closed curves drawn on its own flat map, where the surface runs from 0 to 1 both ways.
//   data.trims = [{ name, kind, points: [[u, v], …], show }]
// They are used in turn: HOLE takes away what is inside, KEEP everything but that, ISLAND puts the inside back.
// On a surface that closes on itself a curve may run over the seam: its points then go below 0 or above 1.
import { booleanMesh } from './boolean.js';
import { createMesh, triangulateIndices, v3 } from './mesh.js';
import { SurfaceTree } from './nearest.js';
import { surfaceEvaluator, surfaceToMesh } from './nurbs.js';

export const TRIM_KINDS = ['HOLE', 'KEEP', 'ISLAND'];

const twiceArea = (points) => points.reduce((sum, [x, y], i) => { const [a, b] = points[(i + 1) % points.length]; return sum + x * b - a * y; }, 0);

/** A closed curve on the map as a solid standing through it: what is inside is what the solid cuts. */
function standing(points, shift) {
  const loop = twiceArea(points) < 0 ? [...points].reverse() : points;
  const n = loop.length;
  const verts = [-1, 1].flatMap((z) => loop.map(([x, y]) => [x + shift[0], y + shift[1], z]));
  const faces = [loop.map((_, i) => n - 1 - i), loop.map((_, i) => n + i)];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n + ((i + 1) % n), n + i]);
  return createMesh(verts, faces);
}

/**
 * Cuts a surface's grid. `flat`: the whole map as a mesh of unit squares in the XY plane, `size` squares each way. Returns the
 * part that is left, with corners of its own along the curves.
 */
export function trimFlat(flat, trims, size, cyclic) {
  let kept = flat;
  const [nu, nv] = size;
  for (const trim of trims) {
    if (trim.show === false || !(trim.points?.length >= 3)) continue;
    const points = trim.points.map(([u, v]) => [u * nu, v * nv]);
    if (Math.abs(twiceArea(points)) < 1e-9) continue;
    // Once more on each side it may reach from, where the surface closes.
    const reach = (k, on, n) => { if (!on) return [0]; const c = points.map((p) => p[k]); const [lo, hi] = [Math.min(...c), Math.max(...c)]; const out = []; for (let s = Math.ceil(-hi / n); s <= Math.floor((n - lo) / n); s++) out.push(s * n); return out; };
    const solids = reach(0, cyclic[0], nu).flatMap((x) => reach(1, cyclic[1], nv).map((y) => standing(points, [x, y])));
    if (!solids.length) { if (trim.kind === 'KEEP') kept = createMesh([], [], { uvs: [] }); continue; }
    const solid = createMesh();
    for (const s of solids) { const base = solid.verts.length; solid.verts.push(...s.verts); for (const f of s.faces) solid.faces.push(f.map((i) => i + base)); }
    if (trim.kind === 'HOLE') kept = kept.faces.length ? booleanMesh(kept, solid, 'DIFFERENCE', { self: solids.length > 1 }) : kept;
    else if (trim.kind === 'KEEP') kept = kept.faces.length ? booleanMesh(kept, solid, 'INTERSECT', { self: solids.length > 1 }) : kept;
    else {
      const back = booleanMesh(flat, solid, 'INTERSECT', { self: solids.length > 1 });
      const rest = kept.faces.length ? booleanMesh(kept, solid, 'DIFFERENCE', { self: solids.length > 1 }) : kept;
      const base = rest.verts.length;
      kept = createMesh([...rest.verts, ...back.verts], [...rest.faces, ...back.faces.map((f) => f.map((i) => i + base))], { uvs: [...(rest.uvs ?? []), ...(back.uvs ?? [])] });
    }
  }
  return kept;
}

/** The trimmed surface as a mesh: the flat map is cut, then every corner is put where the surface has it. */
export function trimmedMesh(data, full, size) {
  const [nu, nv] = size;
  const cyclic = [Boolean(data.cyclicU), Boolean(data.cyclicV)];
  const flat = createMesh([], [], { uvs: [] });
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) flat.verts.push([i, j, 0]);
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i;
    flat.faces.push([a, a + 1, a + nu + 2, a + nu + 1]);
    flat.uvs.push([[i / nu, j / nv], [(i + 1) / nu, j / nv], [(i + 1) / nu, (j + 1) / nv], [i / nu, (j + 1) / nv]]);
  }
  const kept = trimFlat(flat, data.trims, size, cyclic);
  const at = surfaceEvaluator(data);
  const across = cyclic[0] ? nu : nu + 1;
  // Corners in one place become one, over the seam too.
  const places = new Map();
  const verts = [];
  const near = 1e-6;
  const index = kept.verts.map(([x, y]) => {
    if (cyclic[0] && x > nu - near) x -= nu;
    if (cyclic[1] && y > nv - near) y -= nv;
    const [cx, cy] = [Math.floor(x / near), Math.floor(y / near)];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const held = places.get(`${cx + i}_${cy + j}`); if (held !== undefined) return held; }
    places.set(`${cx}_${cy}`, verts.length);
    const [gx, gy] = [Math.round(x), Math.round(y)];
    verts.push(Math.abs(gx - x) < near && Math.abs(gy - y) < near ? full.verts[gy * across + gx] : at(x / nu, y / nv));
    return verts.length - 1;
  });
  const out = createMesh(verts, [], { uvs: [], smooth: true });
  kept.faces.forEach((face, f) => {
    const loop = face.map((v) => index[v]);
    const real = loop.map((v, k) => v !== loop[(k + 1) % loop.length]);
    if (real.filter(Boolean).length < 3) return;
    out.faces.push(loop.filter((_, k) => real[k]));
    out.uvs.push(kept.uvs[f].filter((_, k) => real[k]));
  });
  const used = new Set(out.faces.flat());
  const to = new Map([...used].sort((a, b) => a - b).map((v, i) => [v, i]));
  out.verts = [...to.keys()].map((v) => out.verts[v]);
  out.faces = out.faces.map((f) => f.map((v) => to.get(v)));
  return out;
}

// ─────────────── making trims

/** Ready shapes in the middle of the map. */
export function trimShape(shape = 'CIRCLE', center = [0.5, 0.5], size = [0.25, 0.25], count = 32) {
  if (shape === 'SQUARE') return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [center[0] + x * size[0], center[1] + y * size[1]]);
  return Array.from({ length: count }, (_, i) => { const a = (i / count) * Math.PI * 2; return [center[0] + Math.cos(a) * size[0], center[1] + Math.sin(a) * size[1]]; });
}

/** Drops points that lie on the line between their neighbours, as far as `tolerance` shows. */
function simplify(points, tolerance) {
  const keep = new Uint8Array(points.length);
  const far = (a, b) => {
    const [p, q] = [points[a], points[b % points.length]];
    const d = [q[0] - p[0], q[1] - p[1]];
    const l = Math.hypot(...d) || 1;
    let best = -1;
    let most = tolerance;
    for (let i = a + 1; i < b; i++) { const x = points[i]; const off = Math.hypot(...d) > 0 ? Math.abs((x[0] - p[0]) * d[1] - (x[1] - p[1]) * d[0]) / l : Math.hypot(x[0] - p[0], x[1] - p[1]); if (off > most) { most = off; best = i; } }
    if (best >= 0) { keep[best] = 1; far(a, best); far(best, b); }
  };
  const half = Math.floor(points.length / 2);
  keep[0] = 1;
  keep[half] = 1;
  far(0, half);
  far(half, points.length);
  return points.filter((_, i) => keep[i]);
}

/**
 * A closed line in space (in the surface's own space) laid on the surface: each point where the surface is nearest, or with
 * `along`, where the surface is met in that direction, either way. Returns the points on the map, or null when some point finds
 * no surface or the line runs round a surface that is closed both ways. A line once round a tube encloses the far end of it.
 */
export function projectOnSurface(data, line, along = null) {
  const bare = { ...data, trims: null };
  const mesh = surfaceToMesh(bare);
  const at = surfaceEvaluator(bare);
  const tris = [];
  const corner = [];
  mesh.faces.forEach((face, f) => { const one = { verts: face.map((v) => mesh.verts[v]), faces: [face.map((_, k) => k)] }; for (const t of triangulateIndices(one)) { tris.push(...t.map((k) => face[k])); corner.push(t.map((k) => mesh.uvs[f][k])); } });
  const tree = new SurfaceTree(Float64Array.from(mesh.verts.flat()), Int32Array.from(tris));
  const cyclic = [Boolean(data.cyclicU), Boolean(data.cyclicV)];
  const inMap = (p) => p.map((x, k) => (cyclic[k] ? x : Math.max(0, Math.min(1, x))));
  const wrap = (p) => p.map((x, k) => (cyclic[k] ? x - Math.floor(x) : x));
  const slopes = (u, v) => [0, 1].map((k) => {
    const h = 1e-5;
    const [lo, hi] = [-1, 1].map((s) => inMap([u + (k ? 0 : s * h), v + (k ? s * h : 0)]));
    return v3.mul(v3.sub(at(...wrap(hi)), at(...wrap(lo))), 1 / ((k ? hi[1] - lo[1] : hi[0] - lo[0]) || 1));
  });
  const solve2 = (a, b, c, p, q) => { const d = a * c - b * b; return Math.abs(d) < 1e-18 ? [0, 0] : [(p * c - q * b) / d, (a * q - b * p) / d]; };
  const nearest = (p) => {
    tree.nearest(p[0], p[1], p[2]);
    const uv = corner[tree.triangle];
    let best = [0, 1].map((k) => uv.reduce((s, c, i) => s + c[k] * tree.weights[i], 0));
    let least = v3.dist(at(...wrap(best)), p);
    for (let round = 0; round < 12; round++) {
      const [su, sv] = slopes(...best);
      const off = v3.sub(p, at(...wrap(best)));
      const [du, dv] = solve2(v3.dot(su, su), v3.dot(su, sv), v3.dot(sv, sv), v3.dot(su, off), v3.dot(sv, off));
      const next = inMap([best[0] + du, best[1] + dv]);
      const d = v3.dist(at(...wrap(next)), p);
      if (!(d < least)) break;
      [best, least] = [next, d];
    }
    return best;
  };
  const met = (p) => {
    let found = null;
    for (let t = 0; t < corner.length; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => mesh.verts[tris[t * 3 + k]]);
      const [ab, ac] = [v3.sub(b, a), v3.sub(c, a)];
      const h = v3.cross(along, ac);
      const det = v3.dot(ab, h);
      if (Math.abs(det) < 1e-14) continue;
      const s = v3.sub(p, a);
      const x = v3.dot(s, h) / det;
      const q = v3.cross(s, ab);
      const y = v3.dot(along, q) / det;
      if (x < -1e-9 || y < -1e-9 || x + y > 1 + 1e-9) continue;
      const d = Math.abs(v3.dot(ac, q) / det);
      if (!found || d < found.d) found = { d, uv: [0, 1].map((k) => corner[t][0][k] * (1 - x - y) + corner[t][1][k] * x + corner[t][2][k] * y) };
    }
    if (!found) return null;
    // The triangle is close to the surface; a few steps bring the point onto it, across the direction only.
    let { uv } = found;
    for (let round = 0; round < 8; round++) {
      const flat = (q) => v3.sub(q, v3.mul(along, v3.dot(q, along)));
      const [su, sv] = slopes(...uv).map(flat);
      const off = flat(v3.sub(p, at(...wrap(uv))));
      const [du, dv] = solve2(v3.dot(su, su), v3.dot(su, sv), v3.dot(sv, sv), v3.dot(su, off), v3.dot(sv, off));
      uv = inMap([uv[0] + du, uv[1] + dv]);
      if (Math.abs(du) + Math.abs(dv) < 1e-12) break;
    }
    return uv;
  };
  if (along) along = v3.norm(along);
  const out = [];
  for (const p of line) {
    const uv = along ? met(p) : nearest(p);
    if (!uv) return null;
    const last = out.at(-1);
    if (last) for (let k = 0; k < 2; k++) if (cyclic[k]) uv[k] += Math.round(last[k] - uv[k]);
    out.push(uv);
  }
  // Round the surface: the line does not come back to the place on the map where it began.
  const turns = [0, 1].map((k) => (cyclic[k] ? Math.round(out.at(-1)[k] - out[0][k]) : 0));
  const tolerance = 0.0002;
  if (!turns[0] && !turns[1]) return simplify(out, tolerance);
  const k = turns[0] ? 0 : 1;
  if (cyclic[1 - k] || (turns[0] && turns[1]) || Math.abs(turns[k]) !== 1) return null;
  const end = [...out[0]];
  end[k] += turns[k];
  const beyond = (p) => { const q = [...p]; q[1 - k] = 1.1; return q; };
  return [...simplify([...out, end, beyond(end), beyond(out[0])], tolerance)];
}
