// Finding what a ray hits: boxes within boxes around the triangles.

export function buildBVH(positions) {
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
  return { nodes, order };
}

// Hit fields as a reusable object: the tracer makes millions of these tests.
export function intersect(scene, bvh, ox, oy, oz, dx, dy, dz, tMax, anyHit = false, hit = {}) {
  const { nodes, order } = bvh;
  if (!nodes.length) return null;
  const pos = scene.positions;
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
      if (d > 1e-5 && d < best) {
        if (anyHit) return hit;
        best = d; bestTri = t; bu = u; bv = v;
      }
    }
  }
  if (bestTri < 0) return null;
  hit.t = best; hit.tri = bestTri; hit.u = bu; hit.v = bv;
  return hit;
}

