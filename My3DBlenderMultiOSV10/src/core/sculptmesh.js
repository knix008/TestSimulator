// A mesh held for sculpting: flat arrays, who-touches-whom links and a tree over the triangles, all kept up to date where the
// brush goes and nowhere else. A dab, the triangles split and joined under it, and the ray that finds the surface cost what the
// brush covers, not what the mesh has.
import { closestOnTriangle, edgeKey, triangulateFace, v3 } from './mesh.js';
import { brushMoves, falloff, maskAfter, mirrors } from './sculpt.js';

const LEAF = 48;
const WHITE = [1, 1, 1];
const SPAN = 67108864;

const grown = (a, size) => { const b = new a.constructor(size); b.set(a); return b; };
const pair = (a, b) => (a < b ? a * SPAN + b : b * SPAN + a);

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
    const tris = [];
    const real = [];
    const uv = [];
    const triFace = [];
    mesh.faces.forEach((face, f) => {
      const n = face.length;
      for (const t of triangulateFace(mesh, face)) {
        tris.push(face[t[0]], face[t[1]], face[t[2]]);
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(t[k] - t[(k + 1) % 3]);
          real.push(d === 1 || d === n - 1 ? 1 : 0);
          if (mesh.uvs) { const at = mesh.uvs[f]?.[t[k]]; uv.push(at ? at[0] : 0, at ? at[1] : 0); }
        }
        triFace.push(f);
      }
    });
    this.triCount = triFace.length;
    const size = Math.max(1, this.triCount);
    this.tri = new Int32Array(size * 3);
    this.tri.set(tris);
    this.real = new Uint8Array(size * 3); // corners whose next edge is one of the mesh, not a line that only cuts a face up
    this.real.set(real);
    this.uv = mesh.uvs ? Float64Array.from(uv) : null;
    this.mat = mesh.faceMat ? Int32Array.from(triFace, (f) => mesh.faceMat[f] ?? 0) : null;
    this.colors = mesh.colors ? mesh.colors.slice() : null;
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
    for (let v = 0; v < nv; v++) this.refreshNormal(v);
    this.remade = false; // triangles were split or joined: the mesh's faces have to be written anew
    this.movedVerts = new Set();
    this.dirty = new Set(); // triangles to draw again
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

  centreOf(t, out, o) { const { pos, tri } = this; for (let k = 0; k < 3; k++) out[o + k] = pos[tri[t * 3] * 3 + k] + pos[tri[t * 3 + 1] * 3 + k] + pos[tri[t * 3 + 2] * 3 + k]; }

  buildTree() {
    const n = this.triCount;
    const centre = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) this.centreOf(t, centre, t * 3);
    const room = Math.max(64, Math.ceil((n / LEAF) * 8));
    this.box = new Float64Array(room * 6);
    this.child = new Int32Array(room).fill(-1); // the first of two children, the other follows it
    this.up = new Int32Array(room).fill(-1);
    this.first = new Int32Array(room).fill(-1);
    this.held = new Int32Array(room);
    for (const key of ['leafOf', 'after', 'before']) this[key] = new Int32Array(this.triGone.length).fill(-1);
    this.nodes = 1;
    this.divide(0, Int32Array.from({ length: n }, (_, t) => t), centre);
  }

  nodeRoom(n) {
    const was = this.child.length;
    if (n <= was) return;
    const size = Math.max(n, was * 2);
    this.box = grown(this.box, size * 6);
    for (const key of ['child', 'up', 'first', 'held']) { this[key] = grown(this[key], size); if (key !== 'held') this[key].fill(-1, was); }
  }

  /** Fills a node with triangles: kept as a leaf when few, parted across the longest side of their centres when many. */
  divide(node, ids, centre) {
    if (ids.length > LEAF) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const t of ids) for (let k = 0; k < 3; k++) { const c = centre[t * 3 + k]; if (c < lo[k]) lo[k] = c; if (c > hi[k]) hi[k] = c; }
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
    for (const t of ids) this.addTo(node, t);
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
    const { box, pos, tri } = this;
    let ax = Infinity, ay = Infinity, az = Infinity, bx = -Infinity, by = -Infinity, bz = -Infinity;
    for (let t = this.first[node]; t >= 0; t = this.after[t]) {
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
    box[o] = ax; box[o + 1] = ay; box[o + 2] = az; box[o + 3] = bx; box[o + 4] = by; box[o + 5] = bz;
  }

  joinBox(node) {
    const { box } = this;
    const [o, a, b] = [node * 6, this.child[node] * 6, this.child[node] * 6 + 6];
    for (let k = 0; k < 3; k++) { box[o + k] = Math.min(box[a + k], box[b + k]); box[o + 3 + k] = Math.max(box[a + 3 + k], box[b + 3 + k]); }
  }

  /** Puts the boxes of changed leaves right, and of everything above them. */
  refit(leaves) {
    let level = new Set();
    for (const leaf of leaves) {
      if (leaf < 0 || this.child[leaf] >= 0) continue;
      if (this.held[leaf] > LEAF * 3) {
        const ids = [];
        const centre = {};
        for (let t = this.first[leaf]; t >= 0; t = this.after[t]) { ids.push(t); this.centreOf(t, centre, t * 3); }
        this.divide(leaf, Int32Array.from(ids), centre);
      } else this.leafBox(leaf);
      if (this.up[leaf] >= 0) level.add(this.up[leaf]);
    }
    while (level.size) { const above = new Set(); for (const node of level) { this.joinBox(node); if (this.up[node] >= 0) above.add(this.up[node]); } level = above; }
  }

  /** The triangles in the lowest boxes a sphere reaches. */
  near(c, radius) {
    const out = [];
    const stack = [0];
    const r2 = radius * radius;
    const { box } = this;
    while (stack.length) {
      const node = stack.pop();
      const o = node * 6;
      let d = 0;
      for (let k = 0; k < 3; k++) { const x = c[k] < box[o + k] ? box[o + k] - c[k] : c[k] > box[o + 3 + k] ? c[k] - box[o + 3 + k] : 0; d += x * x; }
      if (!(d <= r2)) continue;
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

  /** The first triangle a ray meets, from either side: { point, normal, distance, triangle } or null. */
  raycast(origin, direction) {
    const { box, pos, tri } = this;
    const inverse = direction.map((d) => 1 / d);
    let best = Infinity;
    let hit = -1;
    const enter = (node) => {
      const o = node * 6;
      let near = 0;
      let far = best;
      for (let k = 0; k < 3; k++) {
        if (direction[k] === 0) { if (origin[k] < box[o + k] || origin[k] > box[o + 3 + k]) return Infinity; continue; }
        let a = (box[o + k] - origin[k]) * inverse[k];
        let b = (box[o + 3 + k] - origin[k]) * inverse[k];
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
      for (let t = this.first[node]; t >= 0; t = this.after[t]) {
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
    const leaves = new Set();
    const stamp = ++this.stamp;
    const ring = [];
    for (const v of verts) {
      this.movedVerts.add(v);
      for (let c = this.head[v]; c >= 0; c = this.next[c]) {
        const t = (c / 3) | 0;
        if (this.stampT[t] === stamp) continue;
        this.stampT[t] = stamp;
        this.dirty.add(t);
        leaves.add(this.leafOf[t]);
        for (let k = t * 3; k < t * 3 + 3; k++) { const w = this.tri[k]; if (this.stampV[w] !== stamp) { this.stampV[w] = stamp; ring.push(w); } }
      }
    }
    for (const v of ring) { this.refreshNormal(v); if (this.mesh.smooth) for (let c = this.head[v]; c >= 0; c = this.next[c]) this.dirty.add((c / 3) | 0); }
    this.refit(leaves);
  }

  // ─────────────── splitting and joining triangles

  /** What only matters once triangles change: groups, shape keys and marked edges, in a form that is quick to change. */
  begin() {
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
      for (const key of ['vertGone', 'locked', 'head', 'stampV']) this[key] = grown(this[key], size);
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
        for (const key of ['triGone', 'stampT', 'leafOf', 'after', 'before']) this[key] = grown(this[key], size);
        if (this.mat) this.mat = grown(this.mat, size);
        if (this.uv) this.uv = grown(this.uv, size * 6);
      }
    }
    this.triGone[t] = 0;
    this.tri[t * 3] = a; this.tri[t * 3 + 1] = b; this.tri[t * 3 + 2] = c;
    for (let k = 0; k < 3; k++) this.link(t * 3 + k);
    if (this.mat) this.mat[t] = this.mat[like];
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
    if (!this.remade) {
      for (const v of this.movedVerts) mesh.verts[v] = this.point(v);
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
    if (this.colors) mesh.colors = keep.map((v) => [...(this.colors[v] ?? WHITE)]);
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

  savedState() { const { verts, faces, loose, uvs, faceMat, colors, mask, vgroups, shapeKeys, smooth } = this.mesh; return { verts, faces, loose, uvs, faceMat, colors, mask, vgroups, shapeKeys, smooth, count: faces.length }; }

  /** Whether this still is the mesh: it may be used for another stroke when nothing else changed it since it was stored. */
  holds(mesh) {
    if (mesh !== this.mesh) return false;
    const now = this.savedState();
    if (Object.keys(now).some((key) => now[key] !== this.saved[key])) return false;
    const { pos, kept } = this;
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
