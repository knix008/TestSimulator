// Faces made one with their neighbours where the surface stays nearly flat, and a subdivision taken back step by step.
import { assemble } from './assemble.js';
import { Queue } from './decimate.js';
import { edgeKey, v3 } from './mesh.js';

/** Faces as rings of [vertex, source corner], with what lies at each vertex. */
class Rings {
  constructor(mesh) {
    this.at = mesh.verts; this.faces = mesh.faces.map((f, i) => ({ ring: f.map((v, k) => [v, [i, k]]), f: i }));
    this.around = mesh.verts.map(() => new Set()); this.wires = mesh.verts.map(() => new Set());
    this.faces.forEach((x, i) => x.ring.forEach(([v]) => this.around[v].add(i)));
    for (const [a, b] of mesh.loose ?? []) { this.wires[a].add(b); this.wires[b].add(a); }
    this.marks = Object.fromEntries(Object.entries(mesh.marks ?? {}).map(([kind, list]) => [kind, { ...list }]));
    this.nth = new Map(); for (const f of mesh.faces) f.forEach((a, i) => { const k = edgeKey(a, f[(i + 1) % f.length]); if (!this.nth.has(k)) this.nth.set(k, this.nth.size); });
  }
  /** The edge a–b takes the place of a–v–b: it is the later of the two made longer, with its marks. */
  oneEdge(a, v, b) {
    const [p, q, to] = [edgeKey(a, v), edgeKey(v, b), edgeKey(a, b)];
    const stays = (this.nth.get(p) ?? 0) > (this.nth.get(q) ?? 0) ? p : q; if (!this.nth.has(to)) this.nth.set(to, this.nth.get(stays));
    for (const list of Object.values(this.marks)) { const w = list[stays]; delete list[p]; delete list[q]; if (w) list[to] ??= w; }
  }
  place(f, v) { return this.faces[f].ring.findIndex((x) => x[0] === v); }
  /** The two neighbours of a vertex in a face: the one after it, the one before. */
  beside(f, v) { const r = this.faces[f].ring; const i = this.place(f, v); return [r[(i + 1) % r.length][0], r[(i + r.length - 1) % r.length][0]]; }
  /** The faces that have an edge between two vertices. */
  shared(a, b) { const out = []; for (const f of this.around[a]) if (this.around[b].has(f) && this.beside(f, a).includes(b)) out.push(f); return out; }
  links(v) { const out = new Set(); for (const f of this.around[v]) for (const x of this.beside(f, v)) out.add(x); return out; }
  put(f, ring) { for (const [v] of this.faces[f]?.ring ?? []) this.around[v].delete(f); this.faces[f] = ring ? { ring, f: this.faces[f].f } : null; for (const [v] of ring ?? []) this.around[v].add(f); }
  normal(f) { return this.normalOf(this.faces[f].ring); }
  normalOf(r) {
    const n = [0, 0, 0];
    for (let i = 0; i < r.length; i++) { const [a, b] = [this.at[r[i][0]], this.at[r[(i + 1) % r.length][0]]]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    return v3.norm(n);
  }
  /** Several faces as one, if what is round them is one ring that meets no vertex twice. Edges between them go, and vertices only they had. */
  join(list) {
    const next = new Map(); const ways = new Set(); const edges = [];
    for (const f of list) this.faces[f].ring.forEach((x, i, r) => { const y = r[(i + 1) % r.length]; ways.add(`${x[0]},${y[0]}`); edges.push([x, y]); });
    for (const [x, y] of edges) { if (ways.has(`${y[0]},${x[0]}`)) continue; if (next.has(x[0])) return false; next.set(x[0], [x, y[0]]); }
    if (next.size < 3) return false;
    const ring = []; const first = this.faces[list[0]].ring.find((x) => next.has(x[0])) ?? next.values().next().value[0]; let v = first[0];
    do { const n = next.get(v); if (!n) return false; ring.push(n[0]); v = n[1]; } while (v !== first[0] && ring.length <= next.size);
    if (ring.length !== next.size) return false;
    for (const f of list.slice(1)) this.put(f, null);
    this.put(list[0], ring); return true;
  }
  made(mesh) {
    const alone = new Uint8Array(mesh.verts.length).fill(1); mesh.faces.forEach((f) => f.forEach((v) => { alone[v] = 0; })); for (const [a, b] of mesh.loose ?? []) alone[a] = alone[b] = 0;
    const number = new Int32Array(mesh.verts.length).fill(-1); const source = []; this.around.forEach((s, v) => { if (s.size || this.wires[v].size || alone[v]) { number[v] = source.length; source.push(v); } });
    const loose = []; this.wires.forEach((s, a) => { for (const b of s) if (a < b) loose.push([number[a], number[b]]); });
    const out = assemble(mesh, source.map((v) => [...mesh.verts[v]]), source, this.faces.filter(Boolean).map((x) => ({ v: x.ring.map(([v]) => number[v]), f: x.f, c: x.ring.map(([, c]) => c) })), loose);
    if (!mesh.marks) return out;
    const edges = new Set(loose.map(([a, b]) => edgeKey(a, b))); out.faces.forEach((f) => f.forEach((a, i) => edges.add(edgeKey(a, f[(i + 1) % f.length]))));
    out.marks = Object.fromEntries(Object.entries(this.marks).map(([kind, list]) => [kind, Object.fromEntries(Object.entries(list).map(([k, w]) => { const [a, b] = k.split('_').map((v) => number[v]); return [edgeKey(a, b), w]; }).filter(([k]) => edges.has(k)))]));
    return out;
  }
}

const between = (p, q) => Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q))));
/** Dissolves what lies flatter than an angle in degrees. `keep`: the edges that stay: { normal, material, seam, sharp, uv }. */
export function planar(mesh, { angle = 5, boundaries = false, keep = {} }) {
  const r = new Rings(mesh); const limit = (angle * Math.PI) / 180; const normals = mesh.faces.map((_, i) => r.normal(i));
  const kinds = ['seam', 'sharp'].filter((k) => keep[k]);
  const map = keep.uv ? mesh.uvs ?? mesh.uvLayers?.[0]?.uvs : null;
  const along = (f, a, b) => r.beside(f, a)[0] === b;
  const divides = (a, b, [f, g]) => {
    if (kinds.some((k) => r.marks[k]?.[edgeKey(a, b)])) return true;
    if (keep.material && (mesh.faceMat?.[r.faces[f].f] ?? 0) !== (mesh.faceMat?.[r.faces[g].f] ?? 0)) return true;
    if (keep.normal && along(f, a, b) === along(g, a, b)) return true;
    return Boolean(map) && [a, b].some((v) => { const [p, q] = [f, g].map((x) => { const [i, k] = r.faces[x].ring[r.place(x, v)][1]; return map[i]?.[k] ?? [0, 0]; }); return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 1e-5; });
  };
  const ids = new Map(); const ends = []; const queue = new Queue();
  const price = (a, b) => { const s = r.shared(a, b); if (s.length !== 2 || divides(a, b, s)) return Infinity; const d = v3.dot(normals[s[0]], normals[s[1]]); return along(s[0], a, b) !== along(s[1], a, b) ? -d : d; };
  const renew = (a, b) => { const k = edgeKey(a, b); let i = ids.get(k); if (i === undefined) { i = ends.length; ids.set(k, i); ends.push([a, b]); } queue.set(i, price(a, b)); };
  for (const f of mesh.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]; if (!ids.has(edgeKey(a, b))) renew(a, b); });
  const flat = Math.fround(-Math.cos(limit));
  while (queue.size) {
    const id = queue.first; if (!(queue.cost.get(id) < flat)) break;
    const [a, b] = ends[id]; const s = r.shared(a, b); if (s.length !== 2) { queue.remove(id); continue; }
    const was = [...r.faces[s[0]].ring, ...r.faces[s[1]].ring];
    if (!r.join(s)) { queue.set(id, Infinity); continue; }
    const ring = r.faces[s[0]].ring; normals[s[0]] = r.normal(s[0]); const stays = new Set(ring.map(([v], i) => edgeKey(v, ring[(i + 1) % ring.length][0])));
    was.forEach(([v], i) => { const w = was[i + 1]?.[0]; for (const x of [w, was[0][0]]) if (x !== undefined && ids.has(edgeKey(v, x)) && !stays.has(edgeKey(v, x)) && !r.shared(v, x).length) queue.remove(ids.get(edgeKey(v, x))); });
    queue.remove(id); ring.forEach(([v], i) => renew(v, ring[(i + 1) % ring.length][0]));
  }
  // Vertices that only lie along an edge go where that bends little.
  const bend = (v) => {
    const l = [...r.links(v), ...r.wires[v]]; if (l.length !== 2) return Infinity;
    const [a, b] = l.map((x) => v3.norm(v3.sub(r.at[x], r.at[v]))); const turn = Math.PI - between(a, b); const s = r.shared(v, l[0]);
    if (s.length === 2 && l.some((x) => divides(v, x, r.shared(v, x)))) return turn;
    return s.length === 2 ? (turn * between(normals[s[0]], normals[s[1]])) / (Math.PI / 2) : turn;
  };
  // Not where a corner beside it would turn from standing out to standing in, or back.
  const turnsOver = (v) => [...r.around[v]].some((f) => {
    const ring = r.faces[f].ring; const n = ring.length; const i = r.place(f, v); if (n < 4) return false; const p = (k) => r.at[ring[(i + k + n) % n][0]];
    const before = normals[f]; const after = r.normalOf(ring.filter((_, k) => k !== i)); const side = (a, b, c, up) => v3.dot(v3.cross(v3.sub(b, a), v3.sub(c, b)), up);
    return side(p(-2), p(-1), p(0), before) * side(p(-2), p(-1), p(1), after) < 0 || side(p(0), p(1), p(2), before) * side(p(-1), p(1), p(2), after) < 0;
  });
  const drop = (v) => {
    const l = [...r.links(v), ...r.wires[v]]; if (l.length !== 2) return []; const faces = [...r.around[v]]; const bare = !r.shared(...l).length; r.oneEdge(l[0], v, l[1]);
    for (const f of faces) { const ring = r.faces[f].ring.filter((x) => x[0] !== v); r.put(f, ring.length > 2 ? ring : null); if (ring.length > 2) normals[f] = r.normal(f); }
    if (faces.length && bare && !r.shared(...l).length) { r.wires[l[0]].add(l[1]); r.wires[l[1]].add(l[0]); }
    if (r.wires[v].size) { r.wires[v].clear(); for (const x of l) r.wires[x].delete(v); r.wires[l[0]].add(l[1]); r.wires[l[1]].add(l[0]); }
    return l;
  };
  if (boundaries) { mesh.verts.forEach((_, v) => drop(v)); return r.made(mesh); }
  const lines = new Queue(); mesh.verts.forEach((_, v) => { const c = bend(v); if (c !== Infinity) lines.set(v, c); });
  while (lines.size && lines.cost.get(lines.first) < limit) { const v = lines.first; lines.remove(v); if (turnsOver(v)) continue; for (const x of drop(v)) { const c = bend(x); if (c !== Infinity) lines.set(x, c); } }
  return r.made(mesh);
}

/** Takes a subdivision back: in every step each second vertex goes whose faces make one, beginning next to the first such. */
export function unsubdivide(mesh, steps) {
  const r = new Rings(mesh); const n = mesh.verts.length;
  const fits = (v) => {
    const l = r.links(v); if (r.wires[v].size) return !l.size && r.wires[v].size === 2;
    let [border, inside] = [0, 0]; for (const x of l) { const c = r.shared(v, x).length; if (c === 1) border++; else if (c === 2) inside++; else return false; }
    return (border === 0 && (inside === 4 || inside === 3)) || (border === 2 && inside === 1);
  };
  for (let step = 0; step < steps; step++) {
    const mark = new Int8Array(n); let any = false;
    for (let v = 0; v < n; v++) {
      if (mark[v] || !fits(v)) continue;
      let front = [v]; mark[v] = 1;
      for (let depth = 2; front.length; depth++) { const next = []; for (const a of front) for (const b of [...r.links(a), ...r.wires[a]]) if (!mark[b] && fits(b)) { mark[b] = depth % 2 ? 1 : -1; next.push(b); } front = next; }
    }
    for (let v = 0; v < n; v++) {
      if (mark[v] >= 0 || !fits(v)) continue;
      if (r.wires[v].size) { const [a, b] = r.wires[v]; r.wires[v].clear(); r.wires[a].delete(v); r.wires[b].delete(v); r.wires[a].add(b); r.wires[b].add(a); any = true; continue; }
      const border = [...r.links(v)].filter((x) => r.shared(v, x).length === 1); const fan = [];
      for (const f of [...r.around[v]]) {
        const g = r.faces[f].ring; if (g.length === 3) { fan.push(f); continue; }
        // The corner at the vertex is cut off.
        const i = r.place(f, v); r.faces.push({ ring: [], f: r.faces[f].f }); const own = r.faces.length - 1;
        r.put(f, g.filter((_, k) => k !== i)); r.put(own, [g[(i + g.length - 1) % g.length], g[i], g[(i + 1) % g.length]]); fan.push(own);
      }
      if (!r.join(fan)) continue;
      any = true; if (border.length) { const ring = r.faces[fan[0]].ring.filter((x) => x[0] !== v); r.put(fan[0], ring.length > 2 ? ring : null); }
    }
    if (!any) break;
  }
  return r.made(mesh);
}
