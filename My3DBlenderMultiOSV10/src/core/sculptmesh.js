// A mesh held for sculpting: flat arrays, who-touches-whom links and a tree over the triangles, all kept up to date where the
// brush goes and nowhere else. A dab, the triangles split and joined under it, and the ray that finds the surface cost what the
// brush covers, not what the mesh has.
import { closestOnTriangle, edgeKey, triangulateFace, v3 } from './mesh.js';
import { meanColors, paintCorners } from './attributes.js';
import { brushMoves, falloff, maskAfter, mirrors } from './sculpt.js';
import { IndexSet } from './indexset.js';

const LEAF = 48;
const WHITE = [1, 1, 1];
const SPAN = 67108864;

const grown = (a, size) => { const b = new a.constructor(size); b.set(a); return b; };
const pair = (a, b) => (a < b ? a * SPAN + b : b * SPAN + a);

/** Whether triangulateFace would cut a quad from its first corner to its third: the same sums, without a list for each. */
function splitsAcross(pos, face) {
  const a = face[0] * 3, b = face[1] * 3, c = face[2] * 3, d = face[3] * 3;
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < 4; i++) {
    const p = face[i] * 3, q = face[(i + 1) % 4] * 3;
    x += (pos[p + 1] - pos[q + 1]) * (pos[p + 2] + pos[q + 2]);
    y += (pos[p + 2] - pos[q + 2]) * (pos[p] + pos[q]);
    z += (pos[p] - pos[q]) * (pos[p + 1] + pos[q + 1]);
  }
  const l = Math.hypot(x, y, z);
  if (!(l > 1e-12)) return true;
  x /= l; y /= l; z /= l;
  const ux = pos[c] - pos[a], uy = pos[c + 1] - pos[a + 1], uz = pos[c + 2] - pos[a + 2];
  const side = (o) => {
    const vx = pos[o] - pos[a], vy = pos[o + 1] - pos[a + 1], vz = pos[o + 2] - pos[a + 2];
    return (uy * vz - uz * vy) * x + (uz * vx - ux * vz) * y + (ux * vy - uy * vx) * z;
  };
  return side(b) * side(d) <= 0;
}

export class LiveMesh {
  constructor(mesh) {
    this.mesh = mesh;
    const nv = mesh.verts.length;
    const room = Math.max(16, nv);
    this.vertCount = nv; // numbers given out so far, the dropped ones among them
    this.pos = new Float64Array(room * 3);
    for (let i = 0; i < nv; i++) { this.pos[i * 3] = mesh.verts[i][0]; this.pos[i * 3 + 1] = mesh.verts[i][1]; this.pos[i * 3 + 2] = mesh.verts[i][2]; }
    this.vertGone = new Uint8Array(room);
    this.locked = new Uint8Array(room);
    for (const [a, b] of mesh.loose ?? []) { this.locked[a] = 1; this.locked[b] = 1; }
    this.mask = mesh.mask ? Array.from({ length: nv }, (_, i) => mesh.mask[i] ?? 0) : null;
    let count = 0;
    for (const face of mesh.faces) count += face.length > 2 ? face.length - 2 : 0;
    const size = Math.max(1, count);
    this.tri = new Int32Array(size * 3);
    this.real = new Uint8Array(size * 3); // corners whose next edge is one of the mesh, not a line that only cuts a face up
    this.uv = mesh.uvs ? new Float64Array(size * 6) : null;
    let triFace = new Int32Array(count);
    let at = 0;
    const put = (f, face, i, j, k) => {
      const n = face.length;
      if (at === triFace.length) return;
      for (let c = 0; c < 3; c++) {
        const here = c === 0 ? i : c === 1 ? j : k;
        const d = Math.abs(here - (c === 0 ? j : c === 1 ? k : i));
        const o = at * 3 + c;
        this.tri[o] = face[here];
        this.real[o] = d === 1 || d === n - 1 ? 1 : 0;
        if (this.uv) { const p = mesh.uvs[f]?.[here]; if (p) { this.uv[o * 2] = p[0]; this.uv[o * 2 + 1] = p[1]; } }
      }
      triFace[at++] = f;
    };
    mesh.faces.forEach((face, f) => {
      const n = face.length;
      if (n === 3) put(f, face, 0, 1, 2);
      else if (n === 4) { if (splitsAcross(this.pos, face)) { put(f, face, 0, 1, 2); put(f, face, 0, 2, 3); } else { put(f, face, 1, 2, 3); put(f, face, 1, 3, 0); } }
      else for (const t of triangulateFace(mesh, face)) put(f, face, t[0], t[1], t[2]);
    });
    triFace = triFace.subarray(0, at);
    this.triCount = at;
    this.mat = mesh.faceMat ? Int32Array.from(triFace, (f) => mesh.faceMat[f] ?? 0) : null;
    this.colors = mesh.colors ? mesh.colors.slice() : meanColors(mesh);
    this.face = Int32Array.from(triFace);
    this.sets = mesh.faceSets ? Int32Array.from(triFace, (f) => mesh.faceSets[f] ?? 1) : null;
    this.hideV = new Uint8Array(room);
    for (const v of mesh.hideV ?? []) this.hideV[v] = 1;
    const away = mesh.hideF?.length ? new Set(mesh.hideF) : null;
    this.hideT = Uint8Array.from(triFace, (f) => (away?.has(f) ? 1 : 0));
    if (!this.hideT.length) this.hideT = new Uint8Array(1);
    this.triGone = new Uint8Array(size);
    this.freeTris = [];
    this.head = new Int32Array(room).fill(-1);
    this.next = new Int32Array(size * 3).fill(-1);
    this.prev = new Int32Array(size * 3).fill(-1);
    for (let c = 0; c < this.triCount * 3; c++) this.link(c);
    this.stampV = new Int32Array(room);
    this.stampT = new Int32Array(size);
    this.stamp = 0;
    this.normals = new Float64Array(room * 3);
    this.allNormals();
    this.remade = false; // triangles were split or joined: the mesh's faces have to be written anew
    this.movedVerts = new IndexSet(room);
    this.dirty = new IndexSet(size); // triangles to draw again
    this.shifted = new IndexSet(size); // those of which only the places and normals are others
    this.ringed = new IndexSet(room);
    this.stale = new IndexSet(64); // lowest boxes that no longer fit
    this.above = new IndexSet(64);
    this.found = new Int32Array(1024);
    this.leaves = new Set();
    this.buildTree();
    this.saved = this.savedState();
  }

  // ─────────────── links

  link(c) { const v = this.tri[c]; const h = this.head[v]; this.next[c] = h; this.prev[c] = -1; if (h >= 0) this.prev[h] = c; this.head[v] = c; }

  unlink(c) {
    const { next, prev } = this;
    if (prev[c] >= 0) next[prev[c]] = next[c]; else this.head[this.tri[c]] = next[c];
    if (next[c] >= 0) prev[next[c]] = prev[c];
  }

  point(v) { const o = v * 3; return [this.pos[o], this.pos[o + 1], this.pos[o + 2]]; }

  normal(v) { const o = v * 3; return [this.normals[o], this.normals[o + 1], this.normals[o + 2]]; }

  length(a, b) {
    const { pos } = this;
    const x = pos[a * 3] - pos[b * 3], y = pos[a * 3 + 1] - pos[b * 3 + 1], z = pos[a * 3 + 2] - pos[b * 3 + 2];
    return Math.sqrt(x * x + y * y + z * z);
  }

  /** The vertices at the other ends of a vertex's edges; `all` counts the lines that only cut a face into triangles too. */
  ring(v, all = false) {
    const out = [];
    const { tri, real } = this;
    for (let c = this.head[v]; c >= 0; c = this.next[c]) {
      const k = c % 3;
      const a = c - k + ((k + 1) % 3);
      const b = c - k + ((k + 2) % 3);
      if ((all || real[c]) && !out.includes(tri[a])) out.push(tri[a]);
      if ((all || real[b]) && !out.includes(tri[b])) out.push(tri[b]);
    }
    return out;
  }

  /**
   * Who is next to whom along the mesh's edges, as two flat lists: the neighbours of v are list[start[v]] … list[start[v + 1] − 1]. Made once
   * and kept until triangles are split or joined.
   */
  links() {
    if (this.near1 && !this.near1.stale) return this.near1;
    if (!this.linking || this.linking.triCount !== this.triCount || this.remade) this.linking = { triCount: this.triCount, steps: this.linkSteps() };
    while (!this.linking.steps.next().done);
    this.linking = null;
    return this.near1;
  }

  /** Works the links out a part at a time: what is not done yet when they are asked for is then done at once. Returns whether there is more to do. */
  linkSome() {
    if (this.near1 || this.remade) return false;
    this.linking ??= { triCount: this.triCount, steps: this.linkSteps() };
    if (this.linking.steps.next().done) this.linking = null;
    return Boolean(this.linking);
  }

  * linkSteps(slice = 32768) {
    const { tri, real, triGone, vertCount, triCount } = this;
    const start = new Int32Array(vertCount + 1);
    for (let t = 0; t < triCount; t++) {
      if (t % slice === slice - 1) yield;
      if (!triGone[t]) for (let k = 0, o = t * 3; k < 3; k++) if (real[o + k]) { start[tri[o + k] + 1]++; start[tri[o + (k === 2 ? 0 : k + 1)] + 1]++; }
    }
    for (let v = 0; v < vertCount; v++) start[v + 1] += start[v];
    const full = new Int32Array(start[vertCount]);
    const at = start.slice();
    for (let t = 0; t < triCount; t++) {
      if (t % slice === slice - 1) yield;
      if (!triGone[t]) for (let k = 0, o = t * 3; k < 3; k++) if (real[o + k]) { const a = tri[o + k], b = tri[o + (k === 2 ? 0 : k + 1)]; full[at[a]++] = b; full[at[b]++] = a; }
    }
    // An edge between two faces came twice; what came once is a border.
    const list = new Int32Array(full.length);
    const border = new Uint8Array(vertCount);
    let n = 0;
    for (let v = 0; v < vertCount; v++) {
      if (v % slice === slice - 1) yield;
      const from = start[v], to = start[v + 1];
      start[v] = n;
      for (let i = from; i < to; i++) {
        const w = full[i];
        let seen = false;
        for (let j = start[v]; j < n; j++) if (list[j] === w) { seen = true; break; }
        if (seen) continue;
        let count = 0;
        for (let j = i; j < to; j++) if (full[j] === w) count++;
        if (count < 2) border[v] = 1;
        list[n++] = w;
      }
    }
    start[vertCount] = n;
    this.near1 = { start, list: list.slice(0, n), border, stale: false };
  }

  /** The triangles on an edge: each as the corner the edge starts at there. */
  edgeTris(a, b) {
    const out = [];
    const { tri } = this;
    for (let c = this.head[a]; c >= 0; c = this.next[c]) {
      const k = c % 3;
      if (tri[c - k + ((k + 1) % 3)] === b) out.push(c);
      else if (tri[c - k + ((k + 2) % 3)] === b) out.push(c - k + ((k + 2) % 3));
    }
    return out;
  }

  refreshNormal(v) {
    const { tri, pos, normals } = this;
    let x = 0, y = 0, z = 0;
    for (let c = this.head[v]; c >= 0; c = this.next[c]) {
      const t = c - (c % 3);
      const a = tri[t] * 3, b = tri[t + 1] * 3, d = tri[t + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[d] - pos[a], vy = pos[d + 1] - pos[a + 1], vz = pos[d + 2] - pos[a + 2];
      x += uy * vz - uz * vy; y += uz * vx - ux * vz; z += ux * vy - uy * vx;
    }
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    normals[v * 3] = x / l; normals[v * 3 + 1] = y / l; normals[v * 3 + 2] = z / l;
  }

  // ─────────────── the tree: boxes over boxes, the lowest ones listing their triangles

  centreOf(t, out, o) { const { pos, tri } = this; const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3; out[o] = pos[a] + pos[b] + pos[c]; out[o + 1] = pos[a + 1] + pos[b + 1] + pos[c + 1]; out[o + 2] = pos[a + 2] + pos[b + 2] + pos[c + 2]; }

  buildTree() {
    const n = this.triCount;
    const centre = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) this.centreOf(t, centre, t * 3);
    const room = Math.max(64, Math.ceil((n / LEAF) * 8));
    this.boxes = new Float64Array(room * 6);
    this.stale.clear();
    this.staleAll = false;
    this.child = new Int32Array(room).fill(-1); // the first of two children, the other follows it
    this.up = new Int32Array(room).fill(-1);
    this.first = new Int32Array(room).fill(-1);
    this.held = new Int32Array(room);
    for (const key of ['leafOf', 'after', 'before']) this[key] = new Int32Array(this.triGone.length).fill(-1);
    this.nodes = 1;
    this.divide(0, Int32Array.from(this.triGone.subarray(0, n), (_, t) => t), centre);
  }

  nodeRoom(n) {
    const was = this.child.length;
    if (n <= was) return;
    const size = Math.max(n, was * 2);
    this.boxes = grown(this.boxes, size * 6);
    for (const key of ['child', 'up', 'first', 'held']) { this[key] = grown(this[key], size); if (key !== 'held') this[key].fill(-1, was); }
  }

  /** Fills a node with triangles: kept as a leaf when few, parted across the longest side of their centres when many. */
  divide(node, ids, centre) {
    if (ids.length > LEAF) {
      let ax = Infinity, ay = Infinity, az = Infinity, bx = -Infinity, by = -Infinity, bz = -Infinity;
      for (let q = 0; q < ids.length; q++) {
        const o = ids[q] * 3;
        const x = centre[o], y = centre[o + 1], z = centre[o + 2];
        if (x < ax) ax = x;
        if (x > bx) bx = x;
        if (y < ay) ay = y;
        if (y > by) by = y;
        if (z < az) az = z;
        if (z > bz) bz = z;
      }
      const [lo, hi] = [[ax, ay, az], [bx, by, bz]];
      const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
      const k = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2;
      const at = (lo[k] + hi[k]) / 2;
      let i = 0;
      let j = ids.length - 1;
      while (i <= j) { if (centre[ids[i] * 3 + k] < at) i++; else { const x = ids[i]; ids[i] = ids[j]; ids[j--] = x; } }
      if (i === 0 || i === ids.length) i = ids.length >> 1;
      this.nodeRoom(this.nodes + 2);
      const child = this.nodes;
      this.nodes += 2;
      this.child[node] = child;
      this.up[child] = node;
      this.up[child + 1] = node;
      this.divide(child, ids.subarray(0, i), centre);
      this.divide(child + 1, ids.subarray(i), centre);
      this.joinBox(node);
      return;
    }
    this.child[node] = -1;
    this.first[node] = -1;
    this.held[node] = 0;
    for (let q = 0; q < ids.length; q++) this.addTo(node, ids[q]);
    this.leafBox(node);
  }

  addTo(leaf, t) {
    const h = this.first[leaf];
    this.after[t] = h;
    this.before[t] = -1;
    if (h >= 0) this.before[h] = t;
    this.first[leaf] = t;
    this.leafOf[t] = leaf;
    this.held[leaf]++;
  }

  takeFrom(t) {
    const leaf = this.leafOf[t];
    if (this.before[t] >= 0) this.after[this.before[t]] = this.after[t]; else this.first[leaf] = this.after[t];
    if (this.after[t] >= 0) this.before[this.after[t]] = this.before[t];
    this.held[leaf]--;
    this.leafOf[t] = -1;
    return leaf;
  }

  leafBox(node) {
    const { boxes, pos, tri, after } = this;
    let ax = Infinity, ay = Infinity, az = Infinity, bx = -Infinity, by = -Infinity, bz = -Infinity;
    for (let t = this.first[node]; t >= 0; t = after[t]) {
      for (let c = t * 3; c < t * 3 + 3; c++) {
        const o = tri[c] * 3;
        const x = pos[o], y = pos[o + 1], z = pos[o + 2];
        if (x < ax) ax = x;
        if (x > bx) bx = x;
        if (y < ay) ay = y;
        if (y > by) by = y;
        if (z < az) az = z;
        if (z > bz) bz = z;
      }
    }
    const o = node * 6;
    boxes[o] = ax; boxes[o + 1] = ay; boxes[o + 2] = az; boxes[o + 3] = bx; boxes[o + 4] = by; boxes[o + 5] = bz;
  }

  joinBox(node) {
    const { boxes } = this;
    const o = node * 6, a = this.child[node] * 6, b = a + 6;
    for (let k = 0; k < 3; k++) {
      boxes[o + k] = boxes[a + k] < boxes[b + k] ? boxes[a + k] : boxes[b + k];
      boxes[o + 3 + k] = boxes[a + 3 + k] > boxes[b + 3 + k] ? boxes[a + 3 + k] : boxes[b + 3 + k];
    }
  }

  /** Puts the boxes of changed leaves right, and of everything above them. */
  refit(leaves) {
    const { child, up, above } = this;
    above.clear();
    for (const leaf of leaves) {
      if (leaf < 0 || child[leaf] >= 0) continue;
      if (this.held[leaf] > LEAF * 3) {
        const ids = [];
        const centre = {};
        for (let t = this.first[leaf]; t >= 0; t = this.after[t]) { ids.push(t); this.centreOf(t, centre, t * 3); }
        this.divide(leaf, Int32Array.from(ids), centre);
      } else this.leafBox(leaf);
      for (let node = this.up[leaf]; node >= 0 && above.add(node); node = up[node]);
    }
    // What holds another stands before it.
    const order = above.sorted();
    for (let i = order.length - 1; i >= 0; i--) this.joinBox(order[i]);
  }

  /** Brings the boxes up to date when something is looked for: brushes that hold on to their place move things many times before that. */
  fit() {
    if (this.staleAll) {
      for (let node = this.nodes - 1; node >= 0; node--) if (this.child[node] >= 0) this.joinBox(node); else this.leafBox(node);
      this.staleAll = false;
    } else if (this.stale.size) this.refit(this.stale.items());
    this.stale.clear();
  }

  /** The boxes, six numbers each: the first is that of everything. */
  get box() { this.fit(); return this.boxes; }

  /** The box of everything, or one round it while a brush is at work. */
  bounds() { return this.boxes.subarray(0, 6); }

  /** The triangles in the lowest boxes a sphere reaches. */
  near(c, radius) { const n = this.reach(c, radius); return Array.from(this.found.subarray(0, n)); }

  /** The same, in `found`; returns their number. */
  reach(c, radius) {
    this.fit();
    const r2 = radius * radius;
    const { boxes, child, first, after } = this;
    const stack = [0];
    let { found } = this;
    let n = 0;
    while (stack.length) {
      const node = stack.pop();
      const o = node * 6;
      let d = 0;
      for (let k = 0; k < 3; k++) { const x = c[k] < boxes[o + k] ? boxes[o + k] - c[k] : c[k] > boxes[o + 3 + k] ? c[k] - boxes[o + 3 + k] : 0; d += x * x; }
      if (!(d <= r2)) continue;
      if (child[node] >= 0) { stack.push(child[node], child[node] + 1); continue; }
      if (n + this.held[node] > found.length) found = this.found = grown(found, (n + this.held[node]) * 2);
      for (let t = first[node]; t >= 0; t = after[t]) found[n++] = t;
    }
    return n;
  }

  /** The triangles in the lowest boxes whose surrounding ball comes within `radius` of a line. */
  nearLine(p, d, radius) {
    const out = [];
    const stack = [0];
    const { box } = this;
    while (stack.length) {
      const node = stack.pop();
      const o = node * 6;
      const [x, y, z] = [(box[o] + box[o + 3]) / 2 - p[0], (box[o + 1] + box[o + 4]) / 2 - p[1], (box[o + 2] + box[o + 5]) / 2 - p[2]];
      const ball = Math.hypot(box[o + 3] - box[o], box[o + 4] - box[o + 1], box[o + 5] - box[o + 2]) / 2;
      const along = x * d[0] + y * d[1] + z * d[2];
      if (!(Math.hypot(x - d[0] * along, y - d[1] * along, z - d[2] * along) <= radius + ball)) continue;
      if (this.child[node] >= 0) stack.push(this.child[node], this.child[node] + 1);
      else for (let t = this.first[node]; t >= 0; t = this.after[t]) out.push(t);
    }
    return out;
  }

  /** The vertices of faces within a sphere, with the brush's falloff at each: [[vertex, falloff]…]. */
  vertsIn(c, radius) {
    const out = [];
    const stamp = ++this.stamp;
    const { pos, tri, stampV } = this;
    const r2 = radius * radius;
    for (const t of this.near(c, radius)) {
      for (let k = t * 3; k < t * 3 + 3; k++) {
        const v = tri[k];
        if (stampV[v] === stamp) continue;
        stampV[v] = stamp;
        const x = pos[v * 3] - c[0], y = pos[v * 3 + 1] - c[1], z = pos[v * 3 + 2] - c[2];
        const d = x * x + y * y + z * z;
        if (d < r2) out.push([v, falloff(Math.sqrt(d) / radius)]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]);
  }

  /**
   * The first triangle a ray meets, from either side: { point, normal, distance, triangle } or null. Hidden ones are passed through. With `was`,
   * the points as they were before a stroke, the ray meets that surface; `grow` is how far any of them has moved since.
   */
  raycast(origin, direction, { was = null, grow = 0 } = {}) {
    const { box, tri, hideT } = this;
    const pos = was ?? this.pos;
    const inverse = direction.map((d) => 1 / d);
    const { after } = this;
    let best = Infinity;
    let hit = -1;
    const enter = (node) => {
      const o = node * 6;
      let near = 0;
      let far = best;
      for (let k = 0; k < 3; k++) {
        const [least, most] = [box[o + k] - grow, box[o + 3 + k] + grow];
        if (direction[k] === 0) { if (origin[k] < least || origin[k] > most) return Infinity; continue; }
        let a = (least - origin[k]) * inverse[k];
        let b = (most - origin[k]) * inverse[k];
        if (a > b) { const x = a; a = b; b = x; }
        if (a > near) near = a;
        if (b < far) far = b;
      }
      return near <= far + Math.abs(far) * 1e-12 ? near : Infinity;
    };
    const [dx, dy, dz] = direction;
    const stack = [0];
    while (stack.length) {
      const node = stack.pop();
      if (enter(node) === Infinity) continue;
      const child = this.child[node];
      if (child >= 0) { if (enter(child) < enter(child + 1)) stack.push(child + 1, child); else stack.push(child, child + 1); continue; }
      for (let t = this.first[node]; t >= 0; t = after[t]) {
        if (hideT[t]) continue;
        const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
        const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
        let det = ux * px + uy * py + uz * pz;
        if (det === 0) continue;
        const side = det < 0 ? -1 : 1;
        det *= side;
        const slack = det * 1e-9; // no ray slips between two triangles
        const sx = origin[0] - pos[a], sy = origin[1] - pos[a + 1], sz = origin[2] - pos[a + 2];
        const u = (sx * px + sy * py + sz * pz) * side;
        if (u < -slack || u > det + slack) continue;
        const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux;
        const w = (dx * qx + dy * qy + dz * qz) * side;
        if (w < -slack || u + w > det + slack) continue;
        const d = ((vx * qx + vy * qy + vz * qz) * side) / det;
        if (d > 0 && d < best) { best = d; hit = t; }
      }
    }
    if (hit < 0) return null;
    return { point: origin.map((x, k) => x + direction[k] * best), normal: this.triNormal(hit), distance: best, triangle: hit };
  }

  triNormal(t) { const [a, b, c] = [0, 1, 2].map((k) => this.point(this.tri[t * 3 + k])); return v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))); }

  // ─────────────── brushing

  /** One dab with its mirrors, as sculptDab does it. Returns how many vertices the brush moved. */
  dab(brush, center, options = {}) {
    let moved = 0;
    for (const flip of mirrors(options)) {
      const c = center.map((x, k) => x * flip[k]);
      const hits = this.vertsIn(c, options.radius ?? 0.5);
      if (!hits.length) continue;
      if (brush === 'MASK') {
        this.mask ??= new Array(this.vertCount).fill(0);
        for (const [i, f] of hits) this.mask[i] = maskAfter(this.mask[i] ?? 0, f, options);
        this.maskChanged = true;
        moved += hits.length;
        continue;
      }
      const updates = brushMoves(brush, hits, c, options, flip, { vert: (i) => this.point(i), normal: (i) => this.normal(i), mask: (i) => this.mask?.[i] ?? 0, ring: (i) => this.ring(i) });
      for (const [i, p] of updates) { this.pos[i * 3] = p[0]; this.pos[i * 3 + 1] = p[1]; this.pos[i * 3 + 2] = p[2]; }
      this.settle(updates.map(([i]) => i));
      moved += updates.length;
    }
    return moved;
  }

  /** After vertices moved: boxes, normals and the list of triangles to draw again. */
  settle(verts) {
    const moved = verts instanceof IndexSet ? verts.items() : Int32Array.from(verts);
    if (!moved.length) return;
    this.movedVerts.addAll(verts);
    if (moved.length * 4 > this.vertCount && !this.freeTris.length) { this.settleAll(); return; }
    const { tri, head, next, pos, normals, leafOf, shifted, stale, ringed } = this;
    const size = this.triGone.length;
    if (this.cross?.length !== size * 3) { this.cross = new Float64Array(size * 3); this.crossed = new Int32Array(size); }
    const { cross, crossed } = this;
    const stamp = ++this.stamp;
    const round = this.mesh.smooth || this.mesh.faceSmooth;
    ringed.clear();
    for (let i = 0; i < moved.length; i++) {
      for (let c = head[moved[i]]; c >= 0; c = next[c]) {
        const t = (c / 3) | 0;
        if (this.stampT[t] === stamp) continue;
        this.stampT[t] = stamp;
        shifted.add(t);
        stale.add(leafOf[t]);
        ringed.add(tri[t * 3]); ringed.add(tri[t * 3 + 1]); ringed.add(tri[t * 3 + 2]);
      }
    }
    const ring = ringed.items();
    for (let i = 0; i < ring.length; i++) {
      const v = ring[i];
      let x = 0, y = 0, z = 0;
      for (let c = head[v]; c >= 0; c = next[c]) {
        const t = (c / 3) | 0;
        const o = t * 3;
        if (crossed[t] !== stamp) {
          crossed[t] = stamp;
          const a = tri[o] * 3, b = tri[o + 1] * 3, d = tri[o + 2] * 3;
          const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[d] - pos[a], vy = pos[d + 1] - pos[a + 1], vz = pos[d + 2] - pos[a + 2];
          cross[o] = uy * vz - uz * vy; cross[o + 1] = uz * vx - ux * vz; cross[o + 2] = ux * vy - uy * vx;
          if (round) shifted.add(t);
        }
        x += cross[o]; y += cross[o + 1]; z += cross[o + 2];
      }
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      normals[v * 3] = x / l; normals[v * 3 + 1] = y / l; normals[v * 3 + 2] = z / l;
    }
    this.widen(moved);
  }

  /** The same when most of the mesh moved: once through all of it costs less than finding one's way from vertex to vertex. */
  settleAll() {
    const { pos, triCount, vertCount, boxes } = this;
    this.allNormals();
    if (this.shifted.size !== triCount) this.shifted.fill(triCount);
    this.staleAll = true;
    boxes[0] = boxes[1] = boxes[2] = Infinity;
    boxes[3] = boxes[4] = boxes[5] = -Infinity;
    for (let v = 0; v < vertCount; v++) if (this.head[v] >= 0) for (let k = 0; k < 3; k++) { const x = pos[v * 3 + k]; if (x < boxes[k]) boxes[k] = x; if (x > boxes[k + 3]) boxes[k + 3] = x; }
  }

  allNormals() {
    const { tri, pos, normals, triCount, vertCount, triGone } = this;
    normals.fill(0, 0, vertCount * 3);
    for (let t = triCount - 1; t >= 0; t--) {
      if (triGone[t]) continue;
      const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, d = tri[t * 3 + 2] * 3;
      const px = pos[a], py = pos[a + 1], pz = pos[a + 2];
      const ux = pos[b] - px, uy = pos[b + 1] - py, uz = pos[b + 2] - pz, vx = pos[d] - px, vy = pos[d + 1] - py, vz = pos[d + 2] - pz;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      normals[a] += x; normals[a + 1] += y; normals[a + 2] += z;
      normals[b] += x; normals[b + 1] += y; normals[b + 2] += z;
      normals[d] += x; normals[d + 1] += y; normals[d + 2] += z;
    }
    for (let o = 0; o < vertCount * 3; o += 3) {
      const x = normals[o], y = normals[o + 1], z = normals[o + 2];
      const l = Math.sqrt(x * x + y * y + z * z) || 1;
      normals[o] = x / l; normals[o + 1] = y / l; normals[o + 2] = z / l;
    }
  }

  widen(moved) {
    const { boxes, pos } = this;
    for (let i = 0; i < moved.length; i++) for (let k = 0, o = moved[i] * 3; k < 3; k++) { const x = pos[o + k]; if (x < boxes[k]) boxes[k] = x; if (x > boxes[k + 3]) boxes[k + 3] = x; }
  }

  // ─────────────── splitting and joining triangles

  /** What only matters once triangles change: groups, shape keys and marked edges, in a form that is quick to change. */
  begin() {
    if (this.near1) this.near1.stale = true;
    if (this.remade) return;
    this.remade = true;
    this.real.fill(1);
    this.groups = (this.mesh.vgroups ?? []).map((g) => new Map(Object.entries(g.w).map(([k, w]) => [Number(k), w])));
    this.keys = (this.mesh.shapeKeys ?? []).map((k) => k.verts.slice());
    this.marks = Object.fromEntries(Object.entries(this.mesh.marks ?? {}).map(([kind, list]) => [kind, new Map(Object.entries(list).map(([k, value]) => [pair(...k.split('_').map(Number)), value]))]));
    this.loose = (this.mesh.loose ?? []).map((e) => [...e]);
    this.byVert = ['skin', 'skinRoot', 'skinLoose'].filter((key) => this.mesh[key]).map((key) => [key, { ...this.mesh[key] }]);
  }

  /** A new vertex halfway along an edge, with half of everything its ends have. */
  addVert(a, b) {
    const v = this.vertCount++;
    const was = this.head.length;
    if (v >= was) {
      const size = Math.ceil(was * 1.5) + 16;
      this.pos = grown(this.pos, size * 3);
      this.normals = grown(this.normals, size * 3);
      for (const key of ['vertGone', 'locked', 'head', 'stampV', 'hideV']) this[key] = grown(this[key], size);
      this.head.fill(-1, was);
    }
    for (let k = 0; k < 3; k++) this.pos[v * 3 + k] = (this.pos[a * 3 + k] + this.pos[b * 3 + k]) / 2;
    this.blend(v, a, b);
    return v;
  }

  blend(v, a, b) {
    if (this.mask) this.mask[v] = ((this.mask[a] ?? 0) + (this.mask[b] ?? 0)) / 2;
    if (this.colors) this.colors[v] = v3.lerp(this.colors[a] ?? WHITE, this.colors[b] ?? WHITE, 0.5);
    for (const w of this.groups) if (w.has(a) || w.has(b)) w.set(v, ((w.get(a) ?? 0) + (w.get(b) ?? 0)) / 2);
    for (const key of this.keys) key[v] = v3.lerp(key[a], key[b], 0.5);
  }

  newTri(a, b, c, like) {
    let t = this.freeTris.pop();
    if (t === undefined) {
      t = this.triCount++;
      const was = this.triGone.length;
      if (t >= was) {
        const size = Math.ceil(was * 1.5) + 16;
        for (const key of ['tri', 'next', 'prev', 'real']) this[key] = grown(this[key], size * 3);
        this.real.fill(1, was * 3);
        for (const key of ['triGone', 'stampT', 'leafOf', 'after', 'before', 'hideT', 'face']) this[key] = grown(this[key], size);
        if (this.mat) this.mat = grown(this.mat, size);
        if (this.sets) this.sets = grown(this.sets, size);
        if (this.uv) this.uv = grown(this.uv, size * 6);
      }
    }
    this.triGone[t] = 0;
    this.tri[t * 3] = a; this.tri[t * 3 + 1] = b; this.tri[t * 3 + 2] = c;
    for (let k = 0; k < 3; k++) this.link(t * 3 + k);
    if (this.mat) this.mat[t] = this.mat[like];
    if (this.sets) this.sets[t] = this.sets[like];
    this.hideT[t] = this.hideT[like];
    this.face[t] = this.face[like];
    this.addTo(this.leafOf[like], t);
    return t;
  }

  dropTri(t) {
    for (let k = 0; k < 3; k++) this.unlink(t * 3 + k);
    this.leaves.add(this.takeFrom(t));
    this.triGone[t] = 1;
    this.freeTris.push(t);
    this.dirty.add(t);
  }

  split(a, b) {
    this.begin();
    const corners = this.edgeTris(a, b);
    const m = this.addVert(a, b);
    for (const c of corners) {
      const t = (c / 3) | 0;
      const k = c % 3;
      const c1 = t * 3 + ((k + 1) % 3);
      const c2 = t * 3 + ((k + 2) % 3);
      const q = this.tri[c1];
      const uv = this.uv ? [c, c1, c2].map((x) => [this.uv[x * 2], this.uv[x * 2 + 1]]) : null;
      this.unlink(c1);
      this.tri[c1] = m;
      this.link(c1);
      const n = this.newTri(m, q, this.tri[c2], t);
      if (uv) {
        const mid = [(uv[0][0] + uv[1][0]) / 2, (uv[0][1] + uv[1][1]) / 2];
        this.uv.set(mid, c1 * 2);
        this.uv.set([...mid, ...uv[1], ...uv[2]], n * 6);
      }
      this.leaves.add(this.leafOf[t]);
    }
    const key = pair(a, b);
    for (const list of Object.values(this.marks)) if (list.has(key)) { const value = list.get(key); list.delete(key); list.set(pair(a, m), value); list.set(pair(m, b), value); }
    return m;
  }

  onBorder(v) { for (const w of this.ring(v, true)) if (this.edgeTris(v, w).length !== 2) return true; return false; }

  marked(v) { const lists = Object.values(this.marks).filter((list) => list.size); return lists.length > 0 && this.ring(v, true).some((w) => lists.some((list) => list.has(pair(v, w)))); }

  /** Joins an edge's two ends, unless that would pinch, fold or stretch the surface. Returns the vertex left, or −1. */
  collapse(a, b, longest) {
    if (this.locked[a] || this.locked[b]) return -1;
    const corners = this.edgeTris(a, b);
    if (corners.length !== 2) return -1;
    const [ra, rb] = [this.ring(a, true), this.ring(b, true)];
    if (ra.filter((x) => rb.includes(x)).length !== 2 || ra.length + rb.length < 8) return -1;
    this.begin();
    const [fa, fb] = [this.onBorder(a) || this.marked(a), this.onBorder(b) || this.marked(b)];
    if (fa && fb) return -1;
    if (fb) return this.collapse(b, a, longest);
    const at = fa ? this.point(a) : v3.lerp(this.point(a), this.point(b), 0.5);
    for (const w of [...ra, ...rb]) if (w !== a && w !== b && v3.dist(this.point(w), at) > longest) return -1;
    const dead = corners.map((c) => (c / 3) | 0);
    for (const v of [a, b]) {
      for (let c = this.head[v]; c >= 0; c = this.next[c]) {
        const t = (c / 3) | 0;
        if (dead.includes(t)) continue;
        const p = [0, 1, 2].map((k) => this.point(this.tri[t * 3 + k]));
        const was = v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0]));
        p[c % 3] = at;
        const now = v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0]));
        if (v3.len(was) > 0 && (v3.dot(was, now) < 0.2 * v3.len(was) * v3.len(now) || v3.len(now) < 1e-3 * v3.len(was))) return -1;
      }
    }
    if (!fa) { for (let k = 0; k < 3; k++) this.pos[a * 3 + k] = at[k]; this.blend(a, a, b); }
    for (const w of this.groups) w.delete(b);
    for (const t of dead) this.dropTri(t);
    while (this.head[b] >= 0) { const c = this.head[b]; this.unlink(c); this.tri[c] = a; this.link(c); }
    this.vertGone[b] = 1;
    this.movedVerts.delete(b);
    return a;
  }

  reaches(t, c, radius) {
    const [p, q, r] = [0, 1, 2].map((k) => this.point(this.tri[t * 3 + k]));
    return v3.dist(closestOnTriangle(c, p, q, r), c) < radius;
  }

  /**
   * Makes the triangles near a point about one size: edges longer than `detail` are halved, the longest first, and those under
   * `least` of it joined, the shortest first. Without a point, everywhere. Returns { split, collapsed }.
   */
  refine(center, radius, detail, { subdivide = true, collapse = true, least = 0.4, limit = 4e6 } = {}) {
    let split = 0;
    let collapsed = 0;
    this.leaves = new Set();
    const touched = new Set();
    const reaches = center ? (t) => this.reaches(t, center, radius) : () => true;
    const here = () => (center ? this.near(center, radius).filter(reaches).sort((a, b) => a - b) : Array.from({ length: this.triCount }, (_, t) => t).filter((t) => !this.triGone[t]));
    const heap = new Heap();
    const offer = (t, wanted) => { for (let k = 0; k < 3; k++) { const a = this.tri[t * 3 + k]; const b = this.tri[t * 3 + ((k + 1) % 3)]; const l = this.length(a, b); if (wanted(l)) heap.push(l, a, b); } };
    if (subdivide) {
      heap.sign = -1;
      const long = (l) => l > detail;
      for (const t of here()) offer(t, long);
      while (heap.size && split < limit) {
        const [, a, b] = heap.pop();
        const list = this.edgeTris(a, b);
        if (!list.some((c) => reaches((c / 3) | 0))) continue;
        const m = this.split(a, b);
        split++;
        touched.add(m).add(a).add(b);
        for (let c = this.head[m]; c >= 0; c = this.next[c]) { const t = (c / 3) | 0; if (reaches(t)) offer(t, long); }
      }
      // New triangles went to their parents' leaves: the boxes hold them, as halves lie within the whole.
      this.refit(this.leaves);
      this.leaves = new Set();
    }
    if (collapse) {
      heap.clear();
      heap.sign = 1;
      const short = (l) => l < detail * least;
      for (const t of here()) offer(t, short);
      while (heap.size) {
        const [l, a, b] = heap.pop();
        if (this.vertGone[a] || this.vertGone[b] || this.length(a, b) !== l || !this.edgeTris(a, b).length) continue;
        const kept = this.collapse(a, b, detail);
        if (kept < 0) continue;
        touched.add(kept);
        collapsed++;
        for (let c = this.head[kept]; c >= 0; c = this.next[c]) offer((c / 3) | 0, short);
      }
    }
    if (split || collapsed) {
      const { leaves } = this;
      this.settle([...touched].filter((v) => !this.vertGone[v]));
      this.refit(leaves);
    }
    return { split, collapsed };
  }

  // ─────────────── back to a mesh

  /** Writes what changed into the mesh it came from: only the moved points, unless triangles were split or joined. */
  store() {
    const { mesh } = this;
    if (this.maskChanged) mesh.mask = this.remade ? null : this.mask.slice();
    this.maskChanged = false;
    if (this.colorsChanged && !this.remade) paintCorners(mesh, () => { mesh.colors = this.colors.slice(); });
    this.colorsChanged = false;
    if (this.setsChanged && !this.remade) { const sets = mesh.faceSets?.slice() ?? new Array(mesh.faces.length).fill(1); for (let t = 0; t < this.triCount; t++) sets[this.face[t]] = this.sets[t]; mesh.faceSets = sets; }
    this.setsChanged = false;
    if (this.hideChanged && !this.remade) {
      const [verts, faces] = [[], new Set()];
      for (let v = 0; v < this.vertCount; v++) if (this.hideV[v]) verts.push(v);
      for (let t = 0; t < this.triCount; t++) if (this.hideT[t]) faces.add(this.face[t]);
      for (const [key, list] of [['hideV', verts], ['hideF', [...faces].sort((a, b) => a - b)]]) if (list.length) mesh[key] = list; else delete mesh[key];
      delete mesh.hideE;
    }
    this.hideChanged = false;
    if (!this.remade) {
      for (const v of this.movedVerts) mesh.verts[v] = this.rest ? this.unbent(v) : this.point(v);
      this.stored = [...this.movedVerts]; // what the last store() wrote
      this.movedVerts.clear();
      this.saved = this.savedState();
      return mesh;
    }
    this.movedVerts.clear();
    const at = new Int32Array(this.vertCount).fill(-1);
    const keep = [];
    for (let v = 0; v < this.vertCount; v++) if (!this.vertGone[v]) { at[v] = keep.length; keep.push(v); }
    const tris = [];
    for (let t = 0; t < this.triCount; t++) if (!this.triGone[t]) tris.push(t);
    mesh.verts = keep.map((v) => this.point(v));
    mesh.faces = tris.map((t) => [at[this.tri[t * 3]], at[this.tri[t * 3 + 1]], at[this.tri[t * 3 + 2]]]);
    mesh.loose = this.loose.map(([a, b]) => [at[a], at[b]]);
    mesh.uvs = this.uv ? tris.map((t) => [0, 1, 2].map((k) => [this.uv[t * 6 + k * 2], this.uv[t * 6 + k * 2 + 1]])) : null;
    mesh.faceMat = this.mat ? tris.map((t) => this.mat[t]) : null;
    if (this.colors && !mesh.colors && mesh.attributes?.[mesh.activeColor]) { delete mesh.attributes[mesh.activeColor]; if (mesh.activeColor !== 'Color') mesh.colorName = mesh.activeColor; }
    if (this.colors) mesh.colors = keep.map((v) => [...(this.colors[v] ?? WHITE)]);
    if (this.sets) mesh.faceSets = tris.map((t) => this.sets[t]);
    for (const [key, list] of [['hideV', keep.flatMap((v, i) => (this.hideV[v] ? [i] : []))], ['hideF', tris.flatMap((t, i) => (this.hideT[t] ? [i] : []))]]) if (list.length) mesh[key] = list; else delete mesh[key];
    delete mesh.hideE;
    delete mesh.selE;
    if (this.mask) mesh.mask = keep.map((v) => this.mask[v] ?? 0);
    for (const [key, list] of this.byVert) mesh[key] = Object.fromEntries(Object.entries(list).filter(([v]) => at[v] >= 0).map(([v, value]) => [at[v], value]));
    mesh.vgroups?.forEach((g, i) => { const w = {}; for (const [v, x] of this.groups[i]) if (at[v] >= 0) w[at[v]] = x; g.w = w; });
    mesh.shapeKeys?.forEach((key, i) => { key.verts = keep.map((v) => [...this.keys[i][v]]); });
    for (const [kind, list] of Object.entries(this.marks)) {
      mesh.marks[kind] = {};
      for (const [key, value] of list) { const [a, b] = [at[Math.floor(key / SPAN)], at[key % SPAN]]; if (a >= 0 && b >= 0) mesh.marks[kind][edgeKey(a, b)] = value; }
    }
    delete mesh.cornerNormals;
    mesh.selV = [];
    mesh.selF = [];
    this.kept = keep;
    this.saved = this.savedState();
    return mesh;
  }

  savedState() { const { verts, faces, loose, uvs, faceMat, colors, mask, vgroups, shapeKeys, smooth, faceSets, hideV, hideF } = this.mesh; return { verts, faces, loose, uvs, faceMat, colors, mask, vgroups, shapeKeys, smooth, faceSets, hideV, hideF, count: faces.length, painted: this.mesh.attributes?.[this.mesh.activeColor]?.values }; }

  // ─────────────── a mesh seen bent by shape keys or an armature

  /** Takes the vertices to where they are seen; `back()` gives how moves there become moves of the mesh itself (nine numbers a vertex), asked for when they are needed. */
  bend(verts, back) {
    this.rest ??= this.pos.slice();
    verts.forEach((v, i) => this.pos.set(v, i * 3));
    this.seen = this.pos.slice();
    this.unbend = { back, turns: null };
    for (let v = 0; v < this.vertCount; v++) this.refreshNormal(v);
    this.buildTree();
    this.movedVerts.clear();
  }

  bentTo(verts) {
    const { pos, rest } = this;
    if (!rest) return false;
    for (let i = 0; i < verts.length; i++) for (let k = 0; k < 3; k++) if (Math.abs(verts[i][k] - pos[i * 3 + k]) > 1e-5) return false;
    return true;
  }

  /** Where a vertex of the mesh itself goes for its bent one to be where it is. */
  unbent(v) {
    const { rest, seen, pos, unbend } = this;
    const turns = unbend.turns ??= unbend.back();
    const d = [0, 1, 2].map((k) => pos[v * 3 + k] - seen[v * 3 + k]);
    const at = [0, 1, 2].map((k) => rest[v * 3 + k] + turns[v * 9 + k * 3] * d[0] + turns[v * 9 + k * 3 + 1] * d[1] + turns[v * 9 + k * 3 + 2] * d[2]);
    // From here on this is where it was.
    rest.set(at, v * 3);
    for (let k = 0; k < 3; k++) seen[v * 3 + k] = pos[v * 3 + k];
    return at;
  }

  /** Whether this still is the mesh: it may be used for another stroke when nothing else changed it since it was stored. */
  holds(mesh) {
    if (mesh !== this.mesh) return false;
    const now = this.savedState();
    if (Object.keys(now).some((key) => now[key] !== this.saved[key])) return false;
    const { kept } = this;
    const pos = this.rest ?? this.pos;
    const count = kept?.length ?? this.vertCount;
    if (mesh.verts.length !== count) return false;
    for (let i = 0; i < count; i++) { const o = (kept ? kept[i] : i) * 3; const v = mesh.verts[i]; if (v[0] !== pos[o] || v[1] !== pos[o + 1] || v[2] !== pos[o + 2]) return false; }
    return true;
  }
}

/** A heap of edges by length; `sign` −1 gives the longest first. Equal lengths come in a fixed order. */
class Heap {
  constructor() { this.items = []; this.sign = 1; }

  clear() { this.items = []; }

  get size() { return this.items.length; }

  before(x, y) { return x[0] !== y[0] ? (x[0] < y[0]) === (this.sign > 0) : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2]; }

  push(l, a, b) {
    const { items } = this;
    const x = a < b ? [l, a, b] : [l, b, a];
    let i = items.length;
    items.push(x);
    while (i) { const p = (i - 1) >> 1; if (!this.before(x, items[p])) break; items[i] = items[p]; i = p; }
    items[i] = x;
  }

  pop() {
    const { items } = this;
    const top = items[0];
    const x = items.pop();
    if (items.length) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= items.length) break;
        if (c + 1 < items.length && this.before(items[c + 1], items[c])) c++;
        if (!this.before(items[c], x)) break;
        items[i] = items[c];
        i = c;
      }
      items[i] = x;
    }
    return top;
  }
}

export const DYNTOPO_DETAILS = {
  CONSTANT: { en: 'Constant Detail', ko: '고정 디테일' },
  RELATIVE: { en: 'Relative Detail', ko: '상대 디테일' },
  BRUSH: { en: 'Brush Detail', ko: '브러시 디테일' },
};
export const DYNTOPO_METHODS = {
  SUBDIVIDE_COLLAPSE: { en: 'Subdivide Collapse', ko: '세분화와 축소' },
  SUBDIVIDE: { en: 'Subdivide Edges', ko: '에지 세분화' },
  COLLAPSE: { en: 'Collapse Edges', ko: '에지 축소' },
};

/** The longest edge a dab leaves, in the mesh's own space. `pixel`: how long one screen pixel is at the brush. */
export function dyntopoDetail({ detailMode = 'CONSTANT', detail = 0.1, detailPixels = 12, detailPercent = 25 }, radius, pixel) {
  const size = detailMode === 'RELATIVE' ? detailPixels * pixel : detailMode === 'BRUSH' ? (radius * detailPercent) / 100 : detail;
  return Math.max(1e-6, size);
}
export const dyntopoSteps = (method = 'SUBDIVIDE_COLLAPSE') => ({ subdivide: method !== 'COLLAPSE', collapse: method !== 'SUBDIVIDE' });

/** Brings the whole mesh to one triangle size. Returns { split, collapsed }. */
export function detailFloodFill(mesh, detail, method = 'SUBDIVIDE_COLLAPSE') {
  const live = new LiveMesh(mesh);
  const out = live.refine(null, 0, detail, dyntopoSteps(method));
  live.begin();
  live.store();
  return out;
}
