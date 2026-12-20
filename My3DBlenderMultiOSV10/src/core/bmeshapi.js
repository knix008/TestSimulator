// `bmesh` for scripts: a mesh taken apart into vertices, edges and faces that know each other, changed freely, and put back.
import { applyModifier } from './modifiers.js';
import { createMesh, cubeMesh, cylinderMesh, edgeKey as keyOf, faceNormal, icoSphereMesh, selectAll, setEdgeSelection, uvSphereMesh } from './mesh.js';
import { bevelEdges, insetFaces, mergeByDistance, recalcNormals, triangulateFaces } from './meshops.js';
import { subdivideEdges } from './meshsubdiv.js';
import { insetRegion } from './meshtools.js';
import { Matrix, Vector } from './pymath.js';

/** Runs one of the mesh operators, which work on the selection, on a whole mesh. */
const whole = (mesh, work) => { mesh.selMode = 'face'; selectAll(mesh); work(mesh); mesh.selV = []; mesh.selF = []; return mesh; };
const live = new WeakMap();

/** deps: raise, native, toJS, API, raw(v), touch() */
export function bmeshModule({ raise, native, toJS, API, raw, touch }) {
  const M = (name, names, fn) => native(name, (args, kwargs) => {
    const a = {};
    args.forEach((v, i) => { a[names[i] ?? i] = toJS(v); });
    for (const [k, v] of kwargs ?? []) a[k] = toJS(v);
    return fn(a) ?? null;
  });
  const seq = (items, api = {}) => {
    items[API] = {
      ensure_lookup_table: native('ensure_lookup_table', () => null), index_update: native('index_update', () => null),
      layers: { int: {}, float: {} }, ...api,
    };
    return items;
  };
  const edgeKey = (a, b) => (a.id_ < b.id_ ? `${a.id_}_${b.id_}` : `${b.id_}_${a.id_}`);
  let ids = 0;

  class Vert {
    constructor(bm, co) { this.bm_ = bm; this.id_ = ++ids; this.co_ = Vector.from3([Number(co[0]), Number(co[1]), Number(co[2] ?? 0)]); this.select = false; }
    get co() { return this.co_; }
    set co(v) { for (let i = 0; i < 3; i++) this.co_[i] = Number(v[i]); }
    get index() { return this.bm_.verts.indexOf(this); }
    get is_valid() { return this.bm_.verts.includes(this); }
    get link_faces() { return this.bm_.faces.filter((f) => f.verts.includes(this)); }
    get link_edges() { return this.bm_.edges.filter((e) => e.verts.includes(this)); }
    get normal() { const n = [0, 0, 0]; for (const f of this.link_faces) f.normal.forEach((x, i) => { n[i] += x; }); const l = Math.hypot(...n) || 1; return Vector.from3(n.map((x) => x / l)); }
    select_set = native('select_set', ([on]) => { this.select = Boolean(on); return null; });
  }
  class Edge {
    constructor(bm, a, b) { this.bm_ = bm; this.verts = [a, b]; this.select = false; this.smooth = true; }
    get index() { return this.bm_.edges.indexOf(this); }
    get link_faces() { const [a, b] = this.verts; return this.bm_.faces.filter((f) => f.verts.some((v, i) => { const w = f.verts[(i + 1) % f.verts.length]; return (v === a && w === b) || (v === b && w === a); })); }
    get is_boundary() { return this.link_faces.length === 1; }
    get is_manifold() { return this.link_faces.length === 2; }
    calc_length = native('calc_length', () => Math.hypot(...this.verts[0].co.map((x, i) => x - this.verts[1].co[i])));
    select_set = native('select_set', ([on]) => { this.select = Boolean(on); for (const v of this.verts) v.select = Boolean(on); return null; });
  }
  class Face {
    constructor(bm, verts) { this.bm_ = bm; this.verts = verts; this.select = false; this.smooth = false; this.material_index = 0; }
    get index() { return this.bm_.faces.indexOf(this); }
    get edges() { return this.verts.map((v, i) => this.bm_.edgeOf(v, this.verts[(i + 1) % this.verts.length])); }
    get normal() { return Vector.from3(faceNormal({ verts: this.verts.map((v) => v.co) }, this.verts.map((_, i) => i))); }
    calc_center_median = native('calc_center_median', () => Vector.from3([0, 1, 2].map((i) => this.verts.reduce((s, v) => s + v.co[i], 0) / this.verts.length)));
    calc_area = native('calc_area', () => { let a = 0; const [o, ...rest] = this.verts.map((v) => v.co); for (let i = 0; i + 1 < rest.length; i++) { const u = rest[i].map((x, k) => x - o[k]); const w = rest[i + 1].map((x, k) => x - o[k]); a += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2; } return a; });
    normal_flip = native('normal_flip', () => { this.verts.reverse(); return null; });
    select_set = native('select_set', ([on]) => { this.select = Boolean(on); for (const v of this.verts) v.select = Boolean(on); return null; });
  }

  class BMesh {
    constructor() {
      this.byKey = new Map();
      this.verts = seq([], {
        new: M('new', ['co'], ({ co = [0, 0, 0] }) => { const v = new Vert(this, raw(co)?.co ?? co); this.verts.push(v); return v; }),
        remove: M('remove', ['v'], ({ v }) => this.drop([v])),
      });
      this.edges = seq([], {
        new: M('new', ['verts'], ({ verts: [a, b] }) => { if (this.byKey.has(edgeKey(a, b))) raise('ValueError', 'edges.new(): this edge exists'); return this.edgeOf(a, b); }),
        remove: M('remove', ['e'], ({ e }) => { this.setFaces(this.faces.filter((f) => !f.edges.includes(e))); this.dropEdges((x) => x === e); }),
        get: M('get', ['verts'], ({ verts: [a, b] }) => this.byKey.get(edgeKey(a, b)) ?? null),
      });
      this.faces = seq([], {
        new: M('new', ['verts'], ({ verts }) => this.face(verts)),
        remove: M('remove', ['f'], ({ f }) => this.setFaces(this.faces.filter((x) => x !== f))),
      });
      this.select_mode = null;
    }

    edgeOf(a, b) {
      const key = edgeKey(a, b);
      let e = this.byKey.get(key);
      if (!e) { e = new Edge(this, a, b); this.byKey.set(key, e); this.edges.push(e); }
      return e;
    }

    face(verts) {
      const list = [...verts];
      if (list.length < 3) raise('ValueError', 'faces.new(verts): sequence needs at least 3 vertices');
      if (new Set(list).size !== list.length) raise('ValueError', 'faces.new(verts): found the same vertex used multiple times');
      if (this.faces.some((f) => f.verts.length === list.length && list.every((v) => f.verts.includes(v)))) raise('ValueError', 'faces.new(verts): face already exists');
      return this.put(list);
    }

    put(list) { const f = new Face(this, list); this.faces.push(f); list.forEach((v, i) => this.edgeOf(v, list[(i + 1) % list.length])); return f; }

    setFaces(list) { this.faces.splice(0, this.faces.length, ...list); }

    dropEdges(test) {
      this.edges.splice(0, this.edges.length, ...this.edges.filter((e) => { if (!test(e)) return true; this.byKey.delete(edgeKey(...e.verts)); return false; }));
    }

    drop(verts) {
      const gone = new Set(verts);
      this.setFaces(this.faces.filter((f) => !f.verts.some((v) => gone.has(v))));
      this.dropEdges((e) => e.verts.some((v) => gone.has(v)));
      this.verts.splice(0, this.verts.length, ...this.verts.filter((v) => !gone.has(v)));
    }

    /** Adds a plain mesh, moved by a matrix; gives the new vertices. */
    add(mesh, matrix = null) {
      const t = matrix ? Matrix.ofRows(matrix) : null;
      const made = mesh.verts.map((v) => { const x = new Vert(this, t ? t.__matmul__(Vector.from3(v)) : v); this.verts.push(x); return x; });
      mesh.faces.forEach((f, i) => { const x = this.put(f.map((k) => made[k])); x.smooth = Boolean(mesh.smooth); x.material_index = mesh.faceMat?.[i] ?? 0; });
      for (const [a, b] of mesh.loose ?? []) this.edgeOf(made[a], made[b]);
      return made;
    }

    plain() {
      const at = new Map(this.verts.map((v, i) => [v, i]));
      const inFace = new Set(this.faces.flatMap((f) => f.verts.map((v, i) => edgeKey(v, f.verts[(i + 1) % f.verts.length]))));
      const mesh = createMesh(this.verts.map((v) => [...v.co]), this.faces.map((f) => f.verts.map((v) => at.get(v))), {
        loose: this.edges.filter((e) => !inFace.has(edgeKey(...e.verts))).map((e) => e.verts.map((v) => at.get(v))), smooth: this.faces.length > 0 && this.faces.every((f) => f.smooth),
      });
      if (this.faces.some((f) => f.material_index)) mesh.faceMat = this.faces.map((f) => f.material_index);
      mesh.selV = this.verts.flatMap((v, i) => (v.select ? [i] : []));
      mesh.selF = this.faces.flatMap((f, i) => (f.select ? [i] : []));
      return mesh;
    }

    /** Replaces everything with a plain mesh. */
    reset(mesh) { this.clear.fn([], {}); this.add(mesh); }

    from_mesh = M('from_mesh', ['mesh'], ({ mesh }) => { const m = raw(mesh); const first = this.add(m); m.selV?.forEach((i) => { if (first[i]) first[i].select = true; }); });
    to_mesh = M('to_mesh', ['mesh'], ({ mesh }) => { const m = raw(mesh); Object.assign(m, this.plain(), { selMode: m.selMode ?? 'vert' }); touch(); });
    clear = native('clear', () => { for (const l of [this.verts, this.edges, this.faces]) l.splice(0, l.length); this.byKey.clear(); return null; });
    free = native('free', () => null);
    normal_update = native('normal_update', () => null);
    select_flush = native('select_flush', () => null);
    select_flush_mode = native('select_flush_mode', () => null);
    transform = M('transform', ['matrix'], ({ matrix }) => { const t = Matrix.ofRows(matrix); for (const v of this.verts) v.co = t.__matmul__(v.co); });
    copy = native('copy', () => { const b = new BMesh(); b.add(this.plain()); return b; });
  }

  const geomOf = (geom = []) => ({ verts: geom.filter((x) => x instanceof Vert), edges: geom.filter((x) => x instanceof Edge), faces: geom.filter((x) => x instanceof Face) });
  const op = (name, fn) => native(name, (args, kwargs) => { const a = {}; for (const [k, v] of kwargs ?? []) a[k] = toJS(v); return fn(toJS(args[0]), a) ?? {}; });
  /** Runs an operator of the mesh tools on chosen parts. The parts are new ones afterwards, as the new mesh has them. */
  const work = (bm, vertOn, faceOn, run) => {
    const m = bm.plain();
    m.selF = bm.faces.flatMap((f, i) => (faceOn(f) ? [i] : []));
    m.selV = m.selF.length ? [...new Set(m.selF.flatMap((i) => m.faces[i]))] : bm.verts.flatMap((v, i) => (vertOn(v) ? [i] : []));
    m.selMode = m.selF.length ? 'face' : 'edge';
    const out = run(m);
    bm.reset(out?.verts ? out : m);
  };
  const prim = (name, make) => op(name, (bm, a) => ({ verts: bm.add(make(a), a.matrix) }));
  const ops = {
    create_cube: prim('create_cube', ({ size = 1 }) => cubeMesh(size)),
    create_grid: prim('create_grid', ({ x_segments: x = 1, y_segments: y = 1, size = 1 }) => {
      const verts = []; const faces = [];
      for (let j = 0; j <= y; j++) for (let i = 0; i <= x; i++) verts.push([size * (2 * i / x - 1), size * (2 * j / y - 1), 0]);
      for (let j = 0; j < y; j++) for (let i = 0; i < x; i++) { const a = j * (x + 1) + i; faces.push([a, a + 1, a + x + 2, a + x + 1]); }
      return { verts, faces };
    }),
    create_uvsphere: prim('create_uvsphere', ({ u_segments: u = 32, v_segments: v = 16, radius = 1 }) => uvSphereMesh(u, v, radius)),
    create_icosphere: prim('create_icosphere', ({ subdivisions = 2, radius = 1 }) => icoSphereMesh(subdivisions, radius)),
    create_cone: prim('create_cone', ({ cap_ends: cap = true, segments = 32, radius1 = 1, radius2 = 0, depth = 2 }) => cylinderMesh(segments, radius1, depth, cap, radius2)),
    create_circle: prim('create_circle', ({ cap_ends: cap = false, segments = 32, radius = 1 }) => {
      const verts = Array.from({ length: segments }, (_, i) => [radius * Math.cos(2 * Math.PI * i / segments), radius * Math.sin(2 * Math.PI * i / segments), 0]);
      return { verts, faces: cap ? [verts.map((_, i) => i)] : [], loose: cap ? [] : verts.map((_, i) => [i, (i + 1) % segments]) };
    }),
    translate: op('translate', (bm, { verts = bm.verts, vec }) => { for (const v of verts) v.co = v.co.map((x, i) => x + vec[i]); }),
    scale: op('scale', (bm, { verts = bm.verts, vec }) => { for (const v of verts) v.co = v.co.map((x, i) => x * vec[i]); }),
    rotate: op('rotate', (bm, { verts = bm.verts, cent = [0, 0, 0], matrix }) => { const t = Matrix.ofRows(matrix); for (const v of verts) v.co = t.__matmul__(Vector.from3(v.co.map((x, i) => x - cent[i]))).map((x, i) => x + cent[i]); }),
    transform: op('transform', (bm, { verts = bm.verts, matrix }) => { const t = Matrix.ofRows(matrix); for (const v of verts) v.co = t.__matmul__(v.co); }),
    extrude_face_region: op('extrude_face_region', (bm, { geom }) => {
      const { faces } = geomOf(geom);
      const count = new Map();
      for (const f of faces) for (const e of f.edges) count.set(e, (count.get(e) ?? 0) + 1);
      const copy = new Map();
      for (const f of faces) for (const v of f.verts) if (!copy.has(v)) { const n = new Vert(bm, v.co); bm.verts.push(n); copy.set(v, n); }
      const walls = [];
      for (const f of faces) f.verts.forEach((v, i) => { const w = f.verts[(i + 1) % f.verts.length]; if (count.get(bm.edgeOf(v, w)) === 1) walls.push([v, w, copy.get(w), copy.get(v)]); });
      const tops = faces.map((f) => { const t = bm.put(f.verts.map((v) => copy.get(v))); t.material_index = f.material_index; return t; });
      const used = new Set(faces);
      bm.setFaces(bm.faces.filter((f) => !used.has(f)));
      const sides = walls.map((w) => bm.put(w));
      const inner = [...copy.keys()].filter((v) => !v.link_faces.length);
      bm.drop(inner);
      return { geom: [...copy.values(), ...tops, ...sides] };
    }),
    extrude_discrete_faces: op('extrude_discrete_faces', (bm, { faces }) => ({ faces: faces.map((f) => ops.extrude_face_region.fn([bm], new Map([['geom', [f]]])).geom.find((x) => x instanceof Face)) })),
    delete: op('delete', (bm, { geom, context = 'VERTS' }) => {
      const g = geomOf(geom);
      if (context === 'VERTS') { bm.drop(g.verts); return; }
      const gone = new Set(g.faces);
      if (context.startsWith('EDGES')) for (const e of g.edges) for (const f of e.link_faces) gone.add(f);
      const touched = new Set([...gone].flatMap((f) => [...f.verts]));
      bm.setFaces(bm.faces.filter((f) => !gone.has(f)));
      if (context === 'FACES_ONLY') return;
      bm.dropEdges((e) => (g.edges.includes(e) || (touched.has(e.verts[0]) && touched.has(e.verts[1]))) && !e.link_faces.length);
      bm.drop([...touched].filter((v) => !v.link_edges.length));
    }),
    remove_doubles: op('remove_doubles', (bm, { dist = 0.0001 }) => { bm.reset(whole(bm.plain(), (m) => mergeByDistance(m, dist, true))); }),
    bevel: op('bevel', (bm, { geom, offset = 0, segments = 1, profile = 0.5 }) => { const g = geomOf(geom); const on = new Set([...g.verts, ...g.edges.flatMap((e) => e.verts)]); work(bm, (v) => on.has(v), () => false, (m) => bevelEdges(m, offset, { segments, profile })); }),
    subdivide_edges: op('subdivide_edges', (bm, { edges = bm.edges, cuts = 0, smooth = 0, fractal = 0, along_normal = 0, seed = 0, quad_corner_type = 'STRAIGHT_CUT', use_grid_fill = false, use_single_edge = false }) => {
      const number = new Map([...bm.verts].map((v, i) => [v, i]));
      const keys = [...edges].map((e) => keyOf(number.get(e.verts[0]), number.get(e.verts[1])));
      work(bm, () => false, () => false, (m) => { setEdgeSelection(m, keys); subdivideEdges(m, cuts, { smooth, fractal, alongNormal: along_normal, seed, corner: quad_corner_type, grid: use_grid_fill, single: use_single_edge }); });
    }),
    inset_region: op('inset_region', (bm, { faces, thickness = 0, depth = 0 }) => { const on = new Set(faces); work(bm, () => false, (f) => on.has(f), (m) => insetRegion(m, thickness, depth)); }),
    inset_individual: op('inset_individual', (bm, { faces, thickness = 0, depth = 0 }) => { const on = new Set(faces); work(bm, () => false, (f) => on.has(f), (m) => insetFaces(m, thickness, depth)); }),
    solidify: op('solidify', (bm, { geom, thickness = 0 }) => {
      // Positive grows along the normals, the old faces becoming the inside, as bmesh does.
      const g = geomOf(geom ?? bm.faces);
      if (g.faces.length && g.faces.length < bm.faces.length) raise('RuntimeError', 'bmesh.ops.solidify works on the whole mesh here');
      bm.reset(applyModifier(bm.plain(), { type: 'SOLIDIFY', thickness, offset: 1, fillRim: true }));
    }),
    recalc_face_normals: op('recalc_face_normals', (bm) => {
      const fixed = whole(bm.plain(), (m) => recalcNormals(m));
      bm.faces.forEach((f, i) => { f.verts = fixed.faces[i].map((k) => bm.verts[k]); });
    }),
    reverse_faces: op('reverse_faces', (bm, { faces }) => { for (const f of faces) f.verts.reverse(); }),
    triangulate: op('triangulate', (bm) => { bm.reset(whole(bm.plain(), triangulateFaces)); }),
    contextual_create: op('contextual_create', (bm, { geom }) => { const { verts } = geomOf(geom); return { faces: verts.length > 2 ? [bm.face(verts)] : [] }; }),
  };
  return {
    new: native('new', () => new BMesh()),
    from_edit_mesh: M('from_edit_mesh', ['mesh'], ({ mesh }) => { const b = new BMesh(); b.from_mesh.fn([mesh], null); live.set(raw(mesh), b); return b; }),
    update_edit_mesh: M('update_edit_mesh', ['mesh'], ({ mesh }) => { live.get(raw(mesh))?.to_mesh.fn([mesh], null); }),
    ops, types: Object.fromEntries(Object.entries({ BMesh, BMVert: Vert, BMEdge: Edge, BMFace: Face }).map(([name, js]) => [name, Object.assign(native(name, () => raise('TypeError', `${name} cannot be made directly`)), { js })])),
  };
}
