// Brushes for UV maps: grab, relax and pinch. Corners that lie on each other at one vertex move as one point. A stroke works in the map's own units; the
// brush is a disc on the screen, so a map drawn wider than high has an ellipse of it.
import { activeBrush, falloffCurve, modeValues, modeOfDoc } from './brushes.js';
import { activeObject } from './doc.js';
import { flatUVs, uvFaces } from './uvsel.js';

export const UV_RELAX = ['LAPLACIAN', 'HC', 'COTAN'];

export class UVStroke {
  /** `values`: type (GRAB, RELAX, PINCH), strength, curvePreset, curve. `radius`: in units of the map, along v. `aspect`: how much wider the picture is than high. */
  constructor(mesh, faces, { values, radius, aspect = 1, lockBorders = false, allIslands = false, relax = 'COTAN', invert = false }) {
    Object.assign(this, { mesh, values, radius, aspect, relax, invert, allIslands });
    this.flat = flatUVs(mesh, faces);
    const { points } = this.flat;
    const { verts } = this.flat.mesh;
    this.pos = Float64Array.from(verts.flatMap(([u, v]) => [u, v]));
    this.was = this.pos.slice();
    const n = verts.length;
    // Edges between points with how many faces use them, and the faces' other corners for the cotangent weights.
    const edges = new Map();
    for (const face of points) face.forEach((a, i) => {
      const b = face[(i + 1) % face.length];
      const key = a < b ? a * n + b : b * n + a;
      const e = edges.get(key);
      if (e) e.count++; else edges.set(key, { a, b, count: 1 });
    });
    this.edges = [...edges.values()];
    this.border = new Uint8Array(n);
    for (const e of this.edges) if (e.count === 1) this.border[e.a] = this.border[e.b] = 1;
    this.near = Array.from({ length: n }, () => []);
    for (const e of this.edges) { this.near[e.a].push([e.b, e.count === 1]); this.near[e.b].push([e.a, e.count === 1]); }
    this.fixed = lockBorders ? this.border : new Uint8Array(n);
    this.island = this.islands();
    this.fade = falloffCurve(values.curvePreset, values.curve);
  }

  islands() {
    const out = new Int32Array(this.near.length).fill(-1);
    let k = 0;
    for (let s = 0; s < out.length; s++) {
      if (out[s] >= 0) continue;
      const stack = [s];
      out[s] = k;
      while (stack.length) for (const [w] of this.near[stack.pop()]) if (out[w] < 0) { out[w] = k; stack.push(w); }
      k++;
    }
    return out;
  }

  far(i, at) { return Math.hypot((this.pos[i * 2] - at[0]) * this.aspect, this.pos[i * 2 + 1] - at[1]); }

  /** The points under the brush with the strength there: [[point, strength]]. */
  under(at, strength) {
    const out = [];
    for (let i = 0; i < this.near.length; i++) {
      if (this.fixed[i] || (!this.allIslands && this.island[i] !== this.own)) continue;
      const d = this.far(i, at);
      if (d < this.radius) out.push([i, this.fade(d / this.radius) * strength]);
    }
    return out;
  }

  begin(at) {
    this.start = at;
    if (!this.allIslands) {
      // Only the island nearest to where the stroke begins.
      let most = Infinity;
      this.own = -1;
      for (let i = 0; i < this.near.length; i++) { const d = this.far(i, at); if (d < most) { most = d; this.own = this.island[i]; } }
    }
    if (this.values.type === 'GRAB') this.held = this.under(at, this.values.strength);
  }

  /** The brush at a place: [u, v], with the pen's pressure. Returns how many points moved. */
  move(at, pressure = 1) {
    const { pos, was, values } = this;
    const strength = values.strength * (values.pressureStrength ? pressure : 1);
    if (values.type === 'GRAB') {
      for (const [i, k] of this.held) { pos[i * 2] = was[i * 2] + (at[0] - this.start[0]) * k; pos[i * 2 + 1] = was[i * 2 + 1] + (at[1] - this.start[1]) * k; }
      return this.held.length;
    }
    const list = this.under(at, strength);
    if (values.type === 'PINCH') {
      const way = this.invert ? -1 : 1;
      for (const [i, k] of list) { pos[i * 2] -= (pos[i * 2] - at[0]) * k * 0.05 * way; pos[i * 2 + 1] -= (pos[i * 2 + 1] - at[1]) * k * 0.05 * way; }
      return list.length;
    }
    this[{ LAPLACIAN: 'laplace', HC: 'humphrey', COTAN: 'cotangent' }[this.relax]](list);
    return list.length;
  }

  /** The mean of the neighbours; along an open border only of those on it. */
  mean(i, from = this.pos, weight = null) {
    const open = this.border[i];
    let [x, y, n] = [0, 0, 0];
    for (const [w, edge] of this.near[i]) {
      if (open && !edge) continue;
      const k = weight && !open ? weight(i, w) : 1;
      x += from[w * 2] * k; y += from[w * 2 + 1] * k; n += k;
    }
    return n > 1e-12 ? [x / n, y / n] : [from[i * 2], from[i * 2 + 1]];
  }

  step(list, mean) {
    const sign = this.invert ? -1 : 1;
    const next = list.map(([i, k]) => { const m = mean(i); return [i, this.pos[i * 2] + (m[0] - this.pos[i * 2]) * k * sign, this.pos[i * 2 + 1] + (m[1] - this.pos[i * 2 + 1]) * k * sign]; });
    for (const [i, x, y] of next) { this.pos[i * 2] = x; this.pos[i * 2 + 1] = y; }
  }

  laplace(list) { this.step(list, (i) => this.mean(i)); }

  /** Smoothing that gives back what it shrank: the mean of how far the neighbours went is taken off again. */
  humphrey(list) {
    const from = this.pos.slice();
    const b = new Float64Array(from.length);
    for (let i = 0; i < this.near.length; i++) { const m = this.mean(i, from); for (const k of [0, 1]) b[i * 2 + k] = m[k] - 0.5 * from[i * 2 + k] - 0.5 * this.was[i * 2 + k]; }
    this.step(list, (i) => { const m = this.mean(i, from); const back = this.mean(i, b); return [m[0] - 0.5 * b[i * 2] - 0.5 * back[0], m[1] - 0.5 * b[i * 2 + 1] - 0.5 * back[1]]; });
  }

  /** The mean weighed by the angles of the faces in space, so that the map comes to look like the surface. */
  cotangent(list) {
    this.weights ??= this.spaceWeights();
    const n = this.near.length;
    this.step(list, (i) => this.mean(i, this.pos, (a, b) => this.weights.get(a < b ? a * n + b : b * n + a) ?? 0));
  }

  spaceWeights() {
    const { mesh, flat } = this;
    const n = this.near.length;
    const out = new Map();
    flat.faces.forEach((f, k) => {
      const ring = flat.points[k];
      const face = mesh.faces[f];
      for (let i = 1; i + 1 < face.length; i++) for (const [a, b, c] of [[0, i, i + 1], [i, i + 1, 0], [i + 1, 0, i]]) {
        const [p, q, r] = [a, b, c].map((s) => mesh.verts[face[s]]);
        const [u, v] = [[p[0] - r[0], p[1] - r[1], p[2] - r[2]], [q[0] - r[0], q[1] - r[1], q[2] - r[2]]];
        const cross = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
        const cot = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (cross || 1e-12);
        const key = ring[a] < ring[b] ? ring[a] * n + ring[b] : ring[b] * n + ring[a];
        // Very blunt corners would push the wrong way.
        out.set(key, (out.get(key) ?? 0) + Math.max(0.001, Math.min(1000, cot)) / 2);
      }
    });
    return out;
  }

  /** Writes the points into the map. */
  store() {
    const { mesh, flat, pos } = this;
    const uvs = mesh.uvs.slice();
    const own = new Set();
    flat.corners.forEach((list, p) => { if (pos[p * 2] === this.was[p * 2] && pos[p * 2 + 1] === this.was[p * 2 + 1]) return; for (const [f, i] of list) { if (!own.has(f)) { uvs[f] = uvs[f].map((uv) => [...uv]); own.add(f); } uvs[f][i] = [pos[p * 2], pos[p * 2 + 1]]; } });
    if (!own.size) return false;
    mesh.uvs = uvs;
    return true;
  }
}

/** A stroke with the settings a document has. `radius` in units of the map. */
export function openUVStroke(doc, mesh, { radius = 0.1, aspect = 1, invert = false, smooth = false, type = null, relax = null } = {}) {
  const { values } = activeBrush(doc, 'UV');
  const modes = modeValues(doc, 'UV');
  return new UVStroke(mesh, uvFaces(doc, mesh), { values: { ...values, type: smooth ? 'RELAX' : type ?? values.type }, radius, aspect, invert, relax: relax ?? modes.uvRelax, lockBorders: modes.uvLockBorders, allIslands: modes.uvAllIslands });
}

export function registerUVSculptOps(register, { bool, choice, hidden }) {
  const poll = (ctx) => activeObject(ctx.doc)?.type === 'MESH' && Boolean(activeObject(ctx.doc).data.uvs?.some(Boolean)) && !modeOfDoc(ctx.doc);
  const common = [bool('use_invert', 'Invert', '반대로', false), hidden('path', []), hidden('radius', 0.1, 'number'), hidden('aspect', 1, 'number')];
  const op = (kind, en, ko, icon, more = []) => register({
    id: `sculpt.uv_sculpt_${kind.toLowerCase()}`, en, ko, icon, category: 'uv', hidden: true, strokes: true, poll, props: [...common, ...more],
    exec: (ctx, p) => {
      const { data } = activeObject(ctx.doc);
      if (!p.path.length) return 'CANCELLED';
      const stroke = openUVStroke(ctx.doc, data, { radius: p.radius, aspect: p.aspect, invert: p.use_invert, type: kind, relax: p.relax_method });
      stroke.begin(p.path[0]);
      for (const at of kind === 'GRAB' ? p.path.slice(1) : p.path) stroke.move(at, at[2] ?? 1);
      return stroke.store() ? undefined : 'CANCELLED';
    },
  });
  op('GRAB', 'Grab UVs', 'UV 잡기', 'uv-grab');
  op('PINCH', 'Pinch UVs', 'UV 꼬집기', 'uv-pinch');
  op('RELAX', 'Relax UVs', 'UV 펴기', 'uv-relax', [choice('relax_method', 'Relax Method', '펴는 방식', 'COTAN', UV_RELAX)]);
}
