// The surface where samples on a grid turn from negative to positive, as quads: a vertex for every sheet that passes a cell, and, when asked, one for a whole
// block of cells where the surface is nearly flat. Every edge has two faces.

/** The corners of a cell: bit 0 x, bit 1 y, bit 2 z. Its faces as rings of corners, and its edges as pairs. */
const RINGS = [[0, 2, 6, 4], [1, 3, 7, 5], [0, 1, 5, 4], [2, 3, 7, 6], [0, 1, 3, 2], [4, 5, 7, 6]];
const EDGES = [];
for (let axis = 0; axis < 3; axis++) for (let c = 0; c < 8; c++) if (!((c >> axis) & 1)) EDGES.push([c, c | (1 << axis)]);
const edgeNumber = new Int8Array(64).fill(-1);
EDGES.forEach(([a, b], e) => { edgeNumber[a * 8 + b] = edgeNumber[b * 8 + a] = e; });
const crossed = (signs, r) => ((signs >> r[0]) & 1) === ((signs >> r[2]) & 1) && ((signs >> r[1]) & 1) === ((signs >> r[3]) & 1) && ((signs >> r[0]) & 1) !== ((signs >> r[1]) & 1);
const CROSSED = Uint8Array.from({ length: 256 }, (_, s) => RINGS.reduce((m, r, f) => m | (crossed(s, r) ? 1 << f : 0), 0));

const SHEETS = new Map();
/** The sheets in a cell: for each of its twelve edges the number of the sheet that crosses it, or −1. `joined`: faces (bits) where two inside corners that face each other hold together. */
function sheetsOf(signs, joined) {
  const key = signs | (joined << 8);
  let out = SHEETS.get(key);
  if (out) return out;
  const on = (c) => (signs >> c) & 1;
  const group = Int8Array.from(EDGES, ([a, b], e) => (on(a) !== on(b) ? e : -1));
  const root = (e) => { while (group[e] !== e) e = group[e]; return e; };
  const tie = (a, b) => { const [x, y] = [root(a), root(b)]; if (x !== y) group[Math.max(x, y)] = Math.min(x, y); };
  RINGS.forEach((r, f) => {
    const e = [0, 1, 2, 3].map((i) => edgeNumber[r[i] * 8 + r[(i + 1) % 4]]);
    if (!crossed(signs, r)) { const cut = e.filter((x) => group[x] >= 0); if (cut.length === 2) tie(cut[0], cut[1]); return; }
    // Two lines cross the face: each goes around a corner of the kind that stands alone.
    const alone = Boolean((joined >> f) & 1) === Boolean(on(r[0])) ? 1 : 0;
    for (const i of [alone, alone + 2]) tie(e[(i + 3) % 4], e[i]);
  });
  const names = [];
  out = { sheet: Int8Array.from(EDGES, (_, e) => { if (group[e] < 0) return -1; const r = root(e); if (!names.includes(r)) names.push(r); return names.indexOf(r); }), count: 0 };
  out.count = names.length;
  SHEETS.set(key, out);
  return out;
}

const BLOCK = 8;
/** Joining blocks can turn a triangle over. Where one looks against the way the samples fall, its corners move to the mean of all corners of the faces round them. */
function eased(verts, faces, value, [nx, ny, nz]) {
  const at = (i, j, k) => value[Math.min(nx - 1, Math.max(0, i)) + nx * (Math.min(ny - 1, Math.max(0, j)) + ny * Math.min(nz - 1, Math.max(0, k)))];
  const turned = new Map();
  for (const f of faces) {
    if (f.length !== 3) continue;
    const [a, b, c] = f.map((v) => verts[v]); const [u, v] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => c[k] - a[k])];
    const out = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const [i, j, l] = [0, 1, 2].map((k) => Math.round((a[k] + b[k] + c[k]) / 3));
    const fall = [at(i - 1, j, l) - at(i + 1, j, l), at(i, j - 1, l) - at(i, j + 1, l), at(i, j, l - 1) - at(i, j, l + 1)];
    if (out[0] * fall[0] + out[1] * fall[1] + out[2] * fall[2] < -0.5 * Math.hypot(...out) * Math.hypot(...fall)) for (const p of f) turned.set(p, [0, 0, 0, 0]);
  }
  if (!turned.size) return verts;
  for (const f of faces) for (const p of f) { const sum = turned.get(p); if (sum) for (const q of f) { for (let k = 0; k < 3; k++) sum[k] += verts[q][k]; sum[3]++; } }
  return verts.map((v, p) => { const sum = turned.get(p); return sum ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]] : v; });
}
/**
 * `value`: samples, x fastest, positive inside, with a rim outside; `n`: how many along each axis. `origin`: the whole number of the first sample in its grid, which
 * the blocks of `adaptivity` (0…1: how far normals in a block may differ, as 1 − cosine) line up with. Vertices come in samples from the first one.
 */
export function surfaceNet(value, n, { adaptivity = 0, origin = [0, 0, 0] } = {}) {
  const [nx, ny, nz] = n;
  const steps = [1, nx, nx * ny];
  const corner = Int32Array.from({ length: 8 }, (_, c) => (c & 1 ? 1 : 0) + (c & 2 ? nx : 0) + (c & 4 ? nx * ny : 0));
  const signs = new Map();
  for (let k = 0; k + 1 < nz; k++) for (let j = 0; j + 1 < ny; j++) for (let i = 0, c = j * nx + k * nx * ny; i + 1 < nx; i++, c++) {
    let s = 0;
    for (let q = 0; q < 8; q++) if (value[c + corner[q]] > 0) s |= 1 << q;
    if (s && s !== 255) signs.set(c, s);
  }
  // A face seen from both sides must be cut the same way; where both cells would run one sheet through it twice, its inside corners are joined instead.
  const joined = new Map();
  const twice = (c, f) => { const s = signs.get(c); const { sheet } = sheetsOf(s, joined.get(c) ?? 0); const r = RINGS[f]; const e = [0, 1, 2, 3].map((i) => sheet[edgeNumber[r[i] * 8 + r[(i + 1) % 4]]]); return e.every((x) => x === e[0]); };
  const turn = (c, f) => joined.set(c, (joined.get(c) ?? 0) ^ (1 << f));
  for (const [c, s] of signs) {
    const faces = CROSSED[s];
    if (faces) for (let axis = 0; axis < 3; axis++) if ((faces >> (axis * 2 + 1)) & 1) {
      const other = c + steps[axis];
      if (!twice(c, axis * 2 + 1) || !twice(other, axis * 2)) continue;
      turn(c, axis * 2 + 1); turn(other, axis * 2);
      if (twice(c, axis * 2 + 1) && twice(other, axis * 2)) { turn(c, axis * 2 + 1); turn(other, axis * 2); }
    }
  }
  // A vertex in the middle of where each sheet crosses the cell's edges.
  const verts = [];
  const first = new Map();
  const owner = [];
  for (const [c, s] of signs) {
    const { sheet, count } = sheetsOf(s, joined.get(c) ?? 0);
    first.set(c, verts.length);
    const at = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
    for (let q = 0; q < count; q++) {
      const sum = [0, 0, 0];
      let many = 0;
      EDGES.forEach(([a, b], e) => {
        if (sheet[e] !== q) return;
        const [u, v] = [value[c + corner[a]], value[c + corner[b]]];
        const t = u / (u - v);
        for (let k = 0; k < 3; k++) sum[k] += (a >> k) & 1 ? 1 : (b >> k) & 1 ? t : 0;
        many++;
      });
      verts.push(sum.map((x, k) => at[k] + x / many));
      owner.push(c);
    }
  }
  const vertexAt = (c, a, b) => first.get(c) + sheetsOf(signs.get(c), joined.get(c) ?? 0).sheet[edgeNumber[a * 8 + b]];
  const quads = [];
  for (const [c, s] of signs) for (let axis = 0; axis < 3; axis++) {
    // Each grid edge is seen to by the cell that has it as its first one.
    if (((s & 1) !== 0) === (((s >> (1 << axis)) & 1) !== 0)) continue;
    const [b1, b2] = [(axis + 1) % 3, (axis + 2) % 3];
    const along = 1 << axis;
    const ring = [[1, 1], [0, 1], [0, 0], [1, 0]].map(([x, y]) => { const low = (x << b1) | (y << b2); return vertexAt(c - x * steps[b1] - y * steps[b2], low, low | along); });
    // A four-sided face may be cut in two later on, so where it starts counts.
    const from = axis < 2 ? 2 : 3; const q = [0, 1, 2, 3].map((i) => ring[(i + from) % 4]);
    quads.push(s & 1 ? q : axis < 2 ? q.reverse() : [q[3], q[2], q[1], q[0]]);
  }
  if (!(adaptivity > 1e-6)) return { verts, faces: quads };

  // ─── blocks that are nearly flat become one vertex
  const inside = (i, j, k) => i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz && value[i + j * nx + k * nx * ny] > 0;
  /** Whether the surface goes through a block only once, as far as its corners and the middles of its edges and faces tell. */
  const simple = ([x, y, z], size) => {
    const h = size / 2;
    const on = (i, j, k) => inside(x + i * h, y + j * h, z + k * h);
    let s = 0;
    for (let q = 0; q < 8; q++) if (on((q & 1) * 2, ((q >> 1) & 1) * 2, (q >> 2) * 2)) s |= 1 << q;
    if (CROSSED[s] || sheetsOf(s, 0).count > 1) return false;
    const is = (q) => Boolean((s >> q) & 1);
    for (const [a, b] of EDGES) { const m = on(...[0, 1, 2].map((k) => ((a >> k) & 1) + ((b >> k) & 1))); if (is(a) !== m && is(b) !== m) return false; }
    for (const r of RINGS) { const m = on(...[0, 1, 2].map((k) => r.reduce((t, q) => t + ((q >> k) & 1), 0) / 2)); if (r.every((q) => is(q) !== m)) return false; }
    const m = on(1, 1, 1);
    return ![0, 1, 2, 3, 4, 5, 6, 7].every((q) => is(q) !== m);
  };
  const place = (c) => [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
  const normal = (c) => {
    const at = place(c);
    const g = [0, 1, 2].map((k) => value[at[k] + 1 < n[k] ? c + steps[k] : c] - value[at[k] > 0 ? c - steps[k] : c]);
    const l = Math.hypot(...g) || 1;
    return g.map((x) => x / l);
  };
  const keyOf = (at, size) => at.map((x, k) => Math.floor((x + origin[k]) / size)).join();
  // Cells with several sheets or a cut that could go two ways stay as they are, with every block around them.
  const fixed = new Set();
  const cells = [...signs].map(([c, s]) => ({ c, at: place(c), normal: normal(c), free: !CROSSED[s] && sheetsOf(s, 0).count === 1 }));
  const most = adaptivity >= 1 ? 2 : adaptivity; // all the way up the directions do not matter any more
  let levels = null;
  const regions = () => {
    const held = new Map(cells.map((x) => [x.c, -1 - first.get(x.c)]));
    let id = 1;
    let blocked = new Set();
    levels = new Map();
    for (let size = 2; size <= BLOCK; size *= 2) {
      const blocks = new Map();
      for (const x of cells) { const key = keyOf(x.at, size); if (!blocks.has(key)) blocks.set(key, []); blocks.get(key).push(x); }
      const next = new Set();
      for (const [key, list] of blocks) {
        const start = key.split(',').map((b, k) => Number(b) * size - origin[k]);
        const halves = size === 2 ? list.every((x) => x.free) : !list.some((x) => blocked.has(keyOf(x.at, size / 2)));
        let good = halves && !fixed.has(`${size}|${key}`) && simple(start, size);
        for (let i = 0; good && i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const [a, b] = [list[i].normal, list[j].normal]; if (1 - (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > most) { good = false; break; } }
        if (!good) { next.add(key); continue; }
        for (const x of list) { held.set(x.c, id); levels.set(id, `${size}|${key}`); }
        id++;
      }
      blocked = next;
    }
    return held;
  };
  for (let guard = 0; ; guard++) {
    const held = regions();
    const sums = new Map();
    const to = verts.map((v, i) => {
      const r = held.get(owner[i]);
      const key = r < 0 ? -1 - i : r;
      if (!sums.has(key)) sums.set(key, { p: [0, 0, 0], n: 0, id: sums.size, level: levels.get(r) });
      const s = sums.get(key);
      for (let k = 0; k < 3; k++) s.p[k] += v[k];
      s.n++;
      return s;
    });
    const faces = [];
    const sides = new Map();
    const of = [...sums.values()];
    for (const q of quads) {
      const ring = q.map((i) => to[i].id).filter((x, k, all) => x !== all[(k + all.length - 1) % all.length]);
      if (ring.length < 3 || new Set(ring).size !== ring.length) continue;
      faces.push(ring);
      ring.forEach((a, k) => { const b = ring[(k + 1) % ring.length]; const key = a < b ? a * 4294967296 + b : b * 4294967296 + a; sides.set(key, (sides.get(key) ?? 0) + 1); });
    }
    // Where a joined vertex leaves an edge with more than two faces, its block is taken apart and all is joined again.
    let again = false;
    for (const [key, count] of sides) if (count > 2) for (const id of [Math.floor(key / 4294967296), key % 4294967296]) if (of[id].level && !fixed.has(of[id].level)) { fixed.add(of[id].level); again = true; }
    if (!again || guard > 200) { const used = new Set(faces.flat()); const name = new Map([...used].map((id, i) => [id, i])); const named = faces.map((f) => f.map((id) => name.get(id))); return { verts: eased([...used].map((id) => of[id].p.map((x) => x / of[id].n)), named, value, n), faces: named }; }
  }
}
