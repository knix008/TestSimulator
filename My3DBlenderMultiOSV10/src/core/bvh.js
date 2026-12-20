// Finding what a ray hits: boxes within boxes around the triangles.

/** `shutter`: the tables of what moves while the shutter is open (shutter.js); boxes then move along with what is inside them. */import { now, settle } from './shutter.js';

export function buildBVH(positions, shutter = null) {
  const moves = shutter?.positions.length ? shutter : null;
  const count = positions.length / 9;
  const order = new Int32Array(count).map((_, i) => i);
  const cx = new Float32Array(count * 3);
  const bmin = new Float32Array(count * 3);
  const bmax = new Float32Array(count * 3);
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [positions[t * 9 + k], positions[t * 9 + 3 + k], positions[t * 9 + 6 + k]];
      bmin[t * 3 + k] = Math.min(a, b, c);
      bmax[t * 3 + k] = Math.max(a, b, c);
      cx[t * 3 + k] = (a + b + c) / 3;
    }
    if (!moves || moves.row[t] < 0) continue;
    // All the places it goes to.
    const from = moves.row[t] * moves.samples * 9;
    for (let i = 0; i < moves.samples * 9; i++) { const x = moves.positions[from + i]; const at = t * 3 + (i % 3); if (x < bmin[at]) bmin[at] = x; if (x > bmax[at]) bmax[at] = x; }
    for (let k = 0; k < 3; k++) cx[t * 3 + k] = (bmin[t * 3 + k] + bmax[t * 3 + k]) / 2;
  }
  const nodes = [];
  const build = (start, end) => {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const cBox = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = order[i];
      for (let k = 0; k < 3; k++) {
        box[k] = Math.min(box[k], bmin[t * 3 + k]);
        box[k + 3] = Math.max(box[k + 3], bmax[t * 3 + k]);
        cBox[k] = Math.min(cBox[k], cx[t * 3 + k]);
        cBox[k + 3] = Math.max(cBox[k + 3], cx[t * 3 + k]);
      }
    }
    const index = nodes.length;
    nodes.push({ box, left: -1, right: -1, start, end });
    if (end - start <= 4) return index;
    const spans = [cBox[3] - cBox[0], cBox[4] - cBox[1], cBox[5] - cBox[2]];
    const axis = spans[0] > spans[1] ? (spans[0] > spans[2] ? 0 : 2) : (spans[1] > spans[2] ? 1 : 2);
    if (spans[axis] < 1e-9) return index;
    const midValue = (cBox[axis] + cBox[axis + 3]) / 2;
    let i = start;
    let j = end - 1;
    while (i <= j) {
      if (cx[order[i] * 3 + axis] < midValue) i++;
      else { [order[i], order[j]] = [order[j], order[i]]; j--; }
    }
    if (i === start || i === end) return index;
    const left = build(start, i);
    const right = build(i, end);
    nodes[index].left = left;
    nodes[index].right = right;
    return index;
  };
  if (count) build(0, count);
  if (moves) for (let n = nodes.length - 1; n >= 0; n--) sweep(nodes[n], nodes, order, positions, moves);
  return { nodes, order, moving: Boolean(moves) };
}

/** Gives a node the box it has at each of the known moments; a node in which nothing moves keeps the one it has. */
function sweep(node, nodes, order, positions, { samples, row, positions: table }) {
  const inside = node.left >= 0 ? [nodes[node.left], nodes[node.right]] : null;
  if (inside) { if (!inside.some((x) => x.sweep)) return; } else { let any = false; for (let i = node.start; i < node.end; i++) any ||= row[order[i]] >= 0; if (!any) return; }
  const out = new Float32Array(samples * 6);
  for (let s = 0; s < samples; s++) {
    const o = s * 6;
    for (let k = 0; k < 3; k++) { out[o + k] = Infinity; out[o + k + 3] = -Infinity; }
    if (inside) for (const x of inside) for (let k = 0; k < 3; k++) { out[o + k] = Math.min(out[o + k], x.sweep ? x.sweep[o + k] : x.box[k]); out[o + k + 3] = Math.max(out[o + k + 3], x.sweep ? x.sweep[o + k + 3] : x.box[k + 3]); }
    else for (let i = node.start; i < node.end; i++) {
      const t = order[i];
      const [list, from] = row[t] >= 0 ? [table, (row[t] * samples + s) * 9] : [positions, t * 9];
      for (let k = 0; k < 9; k++) { const x = list[from + k]; const at = o + (k % 3); if (x < out[at]) out[at] = x; if (x > out[at + 3]) out[at + 3] = x; }
    }
  }
  node.sweep = out;
}

/** The same search while the shutter is open: boxes and corners are where they are at the moment of the path. What is hit is put there (settle). */
function intersectMoving(scene, { nodes, order }, ox, oy, oz, dx, dy, dz, tMax, anyHit, hit, rays) {
  const pos = scene.positions;
  const met = rays ? scene.triRays : null;
  const { samples, row, positions: table } = scene.shutter;
  const x = Math.max(0, Math.min(1, now)) * (samples - 1);
  const i0 = Math.min(samples - 2, Math.floor(x));
  const f = x - i0;
  const b6 = i0 * 6;
  const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
  let best = tMax;
  let bestTri = -1;
  let bu = 0;
  let bv = 0;
  const stack = [0];
  while (stack.length) {
    const node = nodes[stack.pop()];
    const w = node.sweep;
    let tn = -Infinity;
    let tf = Infinity;
    let out = false;
    for (let k = 0; k < 3; k++) {
      const [o, inv] = k === 0 ? [ox, ix] : k === 1 ? [oy, iy] : [oz, iz];
      const low = w ? w[b6 + k] + (w[b6 + 6 + k] - w[b6 + k]) * f : node.box[k];
      const high = w ? w[b6 + 3 + k] + (w[b6 + 9 + k] - w[b6 + 3 + k]) * f : node.box[k + 3];
      let t0 = (low - o) * inv;
      let t1 = (high - o) * inv;
      if (t0 > t1) { const t = t0; t0 = t1; t1 = t; }
      if (t0 > tn) tn = t0;
      if (t1 < tf) tf = t1;
      if (tn > tf) { out = true; break; }
    }
    if (out || tf < 0 || tn > best) continue;
    if (node.left >= 0) { stack.push(node.left, node.right); continue; }
    for (let i = node.start; i < node.end; i++) {
      const t = order[i];
      let ax; let ay; let az; let e1x; let e1y; let e1z; let e2x; let e2y; let e2z;
      if (row[t] >= 0) {
        const o = (row[t] * samples + i0) * 9;
        const n = o + 9;
        ax = table[o] + (table[n] - table[o]) * f; ay = table[o + 1] + (table[n + 1] - table[o + 1]) * f; az = table[o + 2] + (table[n + 2] - table[o + 2]) * f;
        e1x = table[o + 3] + (table[n + 3] - table[o + 3]) * f - ax; e1y = table[o + 4] + (table[n + 4] - table[o + 4]) * f - ay; e1z = table[o + 5] + (table[n + 5] - table[o + 5]) * f - az;
        e2x = table[o + 6] + (table[n + 6] - table[o + 6]) * f - ax; e2y = table[o + 7] + (table[n + 7] - table[o + 7]) * f - ay; e2z = table[o + 8] + (table[n + 8] - table[o + 8]) * f - az;
      } else {
        const o = t * 9;
        ax = pos[o]; ay = pos[o + 1]; az = pos[o + 2];
        e1x = pos[o + 3] - ax; e1y = pos[o + 4] - ay; e1z = pos[o + 5] - az;
        e2x = pos[o + 6] - ax; e2y = pos[o + 7] - ay; e2z = pos[o + 8] - az;
      }
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const sx = ox - ax;
      const sy = oy - ay;
      const sz = oz - az;
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (d > 1e-5 && d < best && (!met || met[t] & rays)) {
        if (anyHit) return hit;
        best = d; bestTri = t; bu = u; bv = v;
      }
    }
  }
  if (bestTri < 0) return null;
  settle(scene, bestTri);
  hit.t = best; hit.tri = bestTri; hit.u = bu; hit.v = bv;
  return hit;
}

// Hit fields as a reusable object: the tracer makes millions of these tests. `rays`: the kinds the ray is of (rays.js); what none of them meets is not there.
export function intersect(scene, bvh, ox, oy, oz, dx, dy, dz, tMax, anyHit = false, hit = {}, rays = 0) {
  const { nodes, order } = bvh;
  if (!nodes.length) return null;
  if (bvh.moving) return intersectMoving(scene, bvh, ox, oy, oz, dx, dy, dz, tMax, anyHit, hit, rays);
  const pos = scene.positions;
  const met = rays ? scene.triRays : null;
  const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
  let best = tMax;
  let bestTri = -1;
  let bu = 0;
  let bv = 0;
  const stack = [0];
  while (stack.length) {
    const node = nodes[stack.pop()];
    const b = node.box;
    let t0 = (b[0] - ox) * ix;
    let t1 = (b[3] - ox) * ix;
    if (t0 > t1) [t0, t1] = [t1, t0];
    let tn = t0;
    let tf = t1;
    t0 = (b[1] - oy) * iy; t1 = (b[4] - oy) * iy;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tn) tn = t0;
    if (t1 < tf) tf = t1;
    t0 = (b[2] - oz) * iz; t1 = (b[5] - oz) * iz;
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > tn) tn = t0;
    if (t1 < tf) tf = t1;
    if (tn > tf || tf < 0 || tn > best) continue;
    if (node.left >= 0) { stack.push(node.left, node.right); continue; }
    for (let i = node.start; i < node.end; i++) {
      const t = order[i];
      const o = t * 9;
      const [ax, ay, az] = [pos[o], pos[o + 1], pos[o + 2]];
      const [e1x, e1y, e1z] = [pos[o + 3] - ax, pos[o + 4] - ay, pos[o + 5] - az];
      const [e2x, e2y, e2z] = [pos[o + 6] - ax, pos[o + 7] - ay, pos[o + 8] - az];
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det;
      const [sx, sy, sz] = [ox - ax, oy - ay, oz - az];
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (d > 1e-5 && d < best && (!met || met[t] & rays)) {
        if (anyHit) return hit;
        best = d; bestTri = t; bu = u; bv = v;
      }
    }
  }
  if (bestTri < 0) return null;
  hit.t = best; hit.tri = bestTri; hit.u = bu; hit.v = bv;
  return hit;
}

