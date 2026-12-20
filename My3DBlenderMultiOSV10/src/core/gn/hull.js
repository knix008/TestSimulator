// The convex hull of points, worked out in whole numbers: every axis is cut into 10216 steps, as the reference does, so that which points make a face
// is never a matter of rounding.
const STEPS = 10216;

/** Points in steps of the box they fill. */
export function inSteps(points) {
  const n = points.length; const q = new Float64Array(n * 3);
  for (let k = 0; k < 3; k++) {
    let [a, b] = [Infinity, -Infinity]; for (const p of points) { a = Math.min(a, p[k]); b = Math.max(b, p[k]); }
    const [mid, step] = [(a + b) / 2, (b - a) / STEPS]; if (step > 0) for (let i = 0; i < n; i++) q[i * 3 + k] = Math.trunc((points[i][k] - mid) / step) + 0;
  }
  return q;
}
/** { verts: indices of the points at its corners, faces: lists of places in verts, seen from outside }; null when the points lie in a plane or a line. */
export function wholeHull(points) {
  const n = points.length; const q = inSteps(points);
  // Of points in one step the first stands for all.
  const at = new Map(); const list = []; for (let i = 0; i < n; i++) { const key = (q[i * 3] * 32768 + q[i * 3 + 1]) * 32768 + q[i * 3 + 2]; if (!at.has(key)) { at.set(key, i); list.push(i); } }
  const plane = (a, b, c) => {
    const [ax, ay, az] = [q[a * 3], q[a * 3 + 1], q[a * 3 + 2]]; const [ux, uy, uz, vx, vy, vz] = [q[b * 3] - ax, q[b * 3 + 1] - ay, q[b * 3 + 2] - az, q[c * 3] - ax, q[c * 3 + 1] - ay, q[c * 3 + 2] - az];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; return [x, y, z, x * ax + y * ay + z * az];
  };
  const above = (f, i) => f.n[0] * q[i * 3] + f.n[1] * q[i * 3 + 1] + f.n[2] * q[i * 3 + 2] - f.n[3];
  // Four points to begin with, far apart.
  const most = (value) => { let [best, w] = [-1, 0]; for (const i of list) { const v = Math.abs(value(i)); if (v > w) { w = v; best = i; } } return best; };
  const a = list[0]; const b = most((i) => (q[i * 3] - q[a * 3]) ** 2 + (q[i * 3 + 1] - q[a * 3 + 1]) ** 2 + (q[i * 3 + 2] - q[a * 3 + 2]) ** 2); if (b < 0) return null;
  const c = most((i) => { const m = plane(a, b, i); return Math.abs(m[0]) + Math.abs(m[1]) + Math.abs(m[2]); }); if (c < 0) return null;
  const base = { n: plane(a, b, c) }; const d = most((i) => above(base, i)); if (d < 0) return null;
  const face = (x, y, z) => ({ v: [x, y, z], n: plane(x, y, z), near: [null, null, null], out: [], far: -1, gone: false });
  const join = (f, i, g) => { const [x, y] = [f.v[i], f.v[(i + 1) % 3]]; f.near[i] = g; const j = [0, 1, 2].find((k) => g.v[k] === y && g.v[(k + 1) % 3] === x); g.near[j] = f; };
  const [B, C] = above(base, d) > 0 ? [c, b] : [b, c]; const faces = [face(a, B, C), face(a, C, d), face(C, B, d), face(B, a, d)];
  for (const f of faces) for (let i = 0; i < 3; i++) for (const g of faces) if (g !== f && g.v.includes(f.v[i]) && g.v.includes(f.v[(i + 1) % 3])) join(f, i, g);
  const deal = (ids, to) => { for (const i of ids) for (const f of to) if (above(f, i) > 0) { f.out.push(i); break; } };
  deal(list, faces); const stack = [...faces];
  while (stack.length) {
    const f = stack.pop(); if (f.gone || !f.out.length) continue;
    let p = f.out[0]; let w = 0; for (const i of f.out) { const v = above(f, i); if (v > w) { w = v; p = i; } }
    // What the point sees goes; new faces stand on its rim.
    const seen = [f]; f.gone = true; const rim = []; const loose = [];
    for (let k = 0; k < seen.length; k++) { const s = seen[k]; loose.push(...s.out); for (let i = 0; i < 3; i++) { const g = s.near[i]; if (g.gone) continue; if (above(g, p) > 0) { g.gone = true; seen.push(g); } else rim.push([s.v[i], s.v[(i + 1) % 3], g]); } }
    const fresh = new Map(); for (const [x, y, g] of rim) { const t = face(x, y, p); join(t, 0, g); fresh.set(x, t); }
    for (const t of fresh.values()) join(t, 1, fresh.get(t.v[1]));
    const made = [...fresh.values()]; deal(loose.filter((i) => i !== p), made); faces.push(...made); stack.push(...made);
  }
  // Faces in one plane are one.
  const left = faces.filter((f) => !f.gone); const done = new Set(); const verts = []; const place = new Map(); const out = [];
  const flat = (f, g) => f.v.every((i) => above(g, i) === 0) && f.n[0] * g.n[0] + f.n[1] * g.n[1] + f.n[2] * g.n[2] > 0;
  for (const f of left) {
    if (done.has(f)) continue; done.add(f); const group = [f]; for (let k = 0; k < group.length; k++) for (const g of group[k].near) if (!done.has(g) && flat(g, f)) { done.add(g); group.push(g); }
    let ring = f.v;
    if (group.length > 1) {
      const next = new Map(); for (const g of group) for (let i = 0; i < 3; i++) if (!group.includes(g.near[i])) next.set(g.v[i], g.v[(i + 1) % 3]);
      ring = []; const from = next.keys().next().value; for (let v = from; ring.length < next.size; v = next.get(v)) ring.push(v);
      const turns = (x, y, z) => { const m = plane(x, y, z); return m[0] || m[1] || m[2]; }; ring = ring.filter((v, i) => turns(ring[(i + ring.length - 1) % ring.length], v, ring[(i + 1) % ring.length]));
    }
    out.push(ring);
  }
  const num = (v) => { if (!place.has(v)) { place.set(v, verts.length); verts.push(v); } return place.get(v); };
  const made = out.map((r) => r.map(num)); return { verts, faces: made };
}
