// The `freestyle` module of the Python interpreter: view edges, chains and strokes as objects scripts can ask and change, the iterators over
// them, and the operators that select, chain, split, sort and create. What style modules build on these (predicates, functions, chaining rules,
// shaders) is in freestyle-pylib.js. A module is run for a render by runStyleModules; elsewhere the operators say that there is no view map.
import { v3 } from './mesh.js';
import { Vector } from './pymath.js';
import { NATURE } from './viewmap.js';
import { Chain, Follower, LineEngine, Noise, Stroke, StrokeVertex, between, materialAt, measure, pointsOf, resampled, seeded } from './strokes.js';
import { curvatureAt } from './linestyle.js';
import { styleLibrary } from './freestyle-pylib.js';

export const INTEGRATION = { MEAN: 0, MIN: 1, MAX: 2, FIRST: 3, LAST: 4 };
const MEDIUMS = ['DRY', 'HUMID', 'OPAQUE'];
const STATE = Symbol('freestyle');

/** A colour whose parts have names. */
class Color extends Vector {
  get r() { return this[0]; } set r(x) { this[0] = Number(x?.v ?? x); }
  get g() { return this[1]; } set g(x) { this[1] = Number(x?.v ?? x); }
  get b() { return this[2]; } set b(x) { this[2] = Number(x?.v ?? x); }
}
const vec = (a, Type = Vector) => (a instanceof Type ? a : Type.from3(a));

/** The list of a value for each stretch of a line, made one. */
export function integrated(values, how) {
  if (!values.length) return 0;
  switch (how) {
    case INTEGRATION.MIN: return Math.min(...values);
    case INTEGRATION.MAX: return Math.max(...values);
    case INTEGRATION.FIRST: return values[0];
    case INTEGRATION.LAST: return values.at(-1);
    default: return Array.isArray(values[0]) ? values[0].map((_, k) => values.reduce((s, v) => s + v[k], 0) / values.length) : values.reduce((a, b) => a + b, 0) / values.length;
  }
}

/** The module for one interpreter. `kit` is what python.js lends: its classes and how to raise errors. */
export function freestyleModule(kit, interp) {
  const { PyClass, PyInstance, PropertyValue, native, flt, num, tuple, raise, truthy } = kit;
  const state = { engine: null, map: null, doc: null, stamp: 1, random: null };
  const engine = () => state.engine ?? raise('RuntimeError', 'There is no view map: style modules run when lines are drawn in a render');
  const map = () => { engine(); return state.map; };

  /** A whole number on its way to Python; plain numbers become floats. */
  class Int { constructor(v) { this.v = v; } }
  const int = (v) => new Int(v);
  const out = (v) => (v instanceof Int ? v.v : typeof v === 'number' ? flt(v) : v === undefined ? null : v);

  /**
   * Arguments by name: 'sigma=2, integration_type=0' tells the order and what is taken for one that is left out. The function gets them after
   * the object itself, whole Python objects as they are and numbers as numbers.
   */
  const method = (signature, fn) => {
    const names = signature.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [name, def] = s.split('='); return { name, def: def === undefined ? undefined : { True: true, False: false, None: null }[def] ?? (def === 'None' ? null : Number(def)) }; });
    const rest = names.at(-1)?.name.startsWith('*');
    return (self, args, kwargs, label) => {
      const given = names.map(({ name, def }, i) => {
        if (rest && i === names.length - 1) return args.slice(i);
        const v = i < args.length ? args[i] : kwargs?.has(name) ? kwargs.get(name) : def;
        if (v === undefined) raise('TypeError', `${label}() missing required argument: '${name}'`);
        return num(v);
      });
      if (!rest && args.length > names.length) raise('TypeError', `${label}() takes ${names.length} arguments but ${args.length} were given`);
      for (const k of kwargs?.keys() ?? []) if (!names.some((n) => n.name === k)) raise('TypeError', `${label}() got an unexpected keyword argument '${k}'`);
      return fn.apply(self, given);
    };
  };

  /** A class: getters and setters become properties, functions methods, `method(...)` ones take arguments by name. */
  function define(name, base, members = {}, statics = {}) {
    const attrs = new Map();
    for (const [key, d] of Object.entries(Object.getOwnPropertyDescriptors(members))) {
      if (d.get) attrs.set(key, new PropertyValue(native(key, ([self]) => out(d.get.call(self))), native(key, ([self, v]) => { if (!d.set) raise('AttributeError', `attribute '${key}' of '${name}' objects is not writable`); d.set.call(self, num(v)); return null; })));
      else attrs.set(key, native(key, ([self, ...args], kwargs) => out(d.value.length === 4 ? d.value(self, args, kwargs, key) : d.value.apply(self, args))));
    }
    if (!base && !attrs.has('__init__')) attrs.set('__init__', native('__init__', () => null));
    for (const [key, v] of Object.entries(statics)) attrs.set(key, v);
    return new PyClass(name, base ? [base] : [], attrs);
  }
  /** An object of a class around one of the program's own. The same one gives the same object every time. */
  const shown = new WeakMap();
  const wrap = (cls, js) => {
    if (!js) return null;
    let o = shown.get(js);
    if (!o || o.cls !== cls) { o = new PyInstance(cls); o.js = js; shown.set(js, o); }
    return o;
  };
  const make = (cls, ...args) => interp.call(cls, args);
  const isA = (v, cls) => v instanceof PyInstance && v.cls.isSubclassOf(cls);
  /** Calls a predicate, function or shader object. */
  const ask = (f, ...args) => interp.call(f, args);
  const test = (f, ...args) => truthy(interp, interp.call(f, args));
  const need = (name) => () => raise('TypeError', `method ${name} not properly overridden`);

  // ───────────────────────────────────────────── names and kinds

  const enumeration = (name, values) => new PyClass(name, [], new Map(Object.entries(values)));
  const Nature = enumeration('Nature', NATURE);
  const IntegrationType = enumeration('IntegrationType', INTEGRATION);
  const MediumType = enumeration('MediumType', {});
  const Id = define('Id', null, {
    __init__: method('first=0, second=0', function init(first, second) { if (isA(first, Id)) this.js = { ...first.js }; else this.js = { first, second }; return null; }),
    get first() { return int(this.js.first); }, set first(v) { this.js.first = v; },
    get second() { return int(this.js.second); }, set second(v) { this.js.second = v; },
    __eq__(o) { return isA(o, Id) && o.js.first === this.js.first && o.js.second === this.js.second; },
    __lt__(o) { return this.js.first < o.js.first || (this.js.first === o.js.first && this.js.second < o.js.second); },
    __repr__() { return `Id(${this.js.first}, ${this.js.second})`; },
  });
  const idOf = (first, second = 0) => make(Id, first, second);
  const shapeId = (shape) => idOf(shape?.id ?? 0);

  const Material = define('Material', null, {
    get line() { return Vector.from3([...(this.js.lineColor ?? [0, 0, 0]), this.js.lineAlpha ?? 1]); },
    get diffuse() { return Vector.from3([...(this.js.baseColor ?? [0.8, 0.8, 0.8]), this.js.alpha ?? 1]); },
    get specular() { return Vector.from3([...(this.js.specularTint ?? [1, 1, 1]).map((x) => x * (this.js.specular ?? 0.5)), 1]); },
    get ambient() { return Color.from3([0, 0, 0, 1]); },
    get emission() { const k = this.js.emissionStrength ?? 0; return Color.from3([...(this.js.emission ?? [1, 1, 1]).map((x) => x * k), 1]); },
    get shininess() { return (1 - (this.js.roughness ?? 0.5)) * 128; },
    get priority() { return int(this.js.linePriority ?? 0); },
  });
  const PLAIN = { baseColor: [0.8, 0.8, 0.8] };
  const materialOf = (tri) => (tri >= 0 ? wrap(Material, state.map.materialOf(tri) ?? PLAIN) : null);
  const materialAtEdge = (e) => wrap(Material, materialAt(state.map, e) ?? PLAIN);

  // ───────────────────────────────────────────── points

  const Interface0D = define('Interface0D', null, {
    get name() { return this.cls.name; },
    get point_3d() { return vec(at(this).p3); },
    get point_2d() { return vec(at(this).p2); },
    get projected_x() { return at(this).p2[0]; },
    get projected_y() { return at(this).p2[1]; },
    get projected_z() { return at(this).p3[2]; },
    get id() { return idOf(0); },
    get nature() { return int(natureOf(this)); },
    get_fedge(o) { return edge(joining(this, o)); },
  });
  const SVertex = define('SVertex', Interface0D, {
    __init__: method('point_3d=None, id=None', function init(p, id) {
      const from = isA(p, SVertex) ? p.js : null;
      const p3 = from ? [...from.p3] : p ? Array.from(p, num) : [0, 0, 0];
      this.js = { p3, p2: state.map ? state.map.view.project(p3) : [p3[0], p3[1]], shape: null, id: id ? id.js.first : 0, fedges: [], normals: [], viewvertex: null, curv: null, nature: NATURE.S_VERTEX };
      return null;
    }),
    get point_3d() { return vec(this.js.p3); }, set point_3d(p) { this.js.p3 = Array.from(p, num); },
    get point_2d() { return vec(this.js.p2); }, set point_2d(p) { this.js.p2 = Array.from(p, num); },
    get id() { return idOf(this.js.shape?.id ?? 0, this.js.id); },
    get normals() { return this.js.normals.map((n) => Vector.from3(n)); },
    get normals_size() { return int(this.js.normals.length); },
    get viewvertex() { return crossing(this.js.viewvertex); },
    get curvatures() { const c = this.js.curv; return c ? tuple([flt(c.K1), vec(c.e1 ?? [0, 0, 0]), flt(c.K2), vec(c.e2 ?? [0, 0, 0]), flt(c.Kr ?? 0), vec(c.er ?? [0, 0, 0]), flt(c.dKr ?? 0)]) : null; },
    add_normal(n) { const v = Array.from(n, num); if (!this.js.normals.some((m) => v3.dist(m, v) < 1e-9)) this.js.normals.push(v); return null; },
    add_fedge(e) { if (!this.js.fedges.includes(e.js)) this.js.fedges.push(e.js); return null; },
  });
  const CurvePoint = define('CurvePoint', Interface0D, {
    __init__: method('a=None, b=None, t=0', function init(a, b, t) { this.js = pointFrom(a, b, t); return null; }),
    get first_svertex() { const v = this.js; return vertex(v.sv ?? v.edge?.a); },
    get second_svertex() { const v = this.js; const e = v.edge; return vertex(v.sv && e ? (e.a === v.sv ? e.b : e.a) : e?.b); },
    get fedge() { return edge(this.js.edge); },
    get t2d() { return this.js.sv ? 0 : this.js.t; },
  });
  const pointFrom = (a, b, t) => {
    if (!a) return new StrokeVertex([0, 0], [0, 0, 0], null, null);
    if (!b || isA(b, StrokeAttribute)) { const v = isA(a, SVertex) ? Object.assign(new StrokeVertex([...a.js.p2], a.js.p3, null, a.js.fedges[0] ?? null), { sv: a.js }) : at(a).clone(); if (b) v.copyLook(b.js); return v; }
    const [p, q] = [a, b].map((x) => (isA(x, SVertex) ? Object.assign(new StrokeVertex([...x.js.p2], x.js.p3, null, null), { sv: x.js }) : x.js));
    const v = between(p, q, t);
    v.before = v.after = joining(a, b) ?? v.after;
    return v;
  };

  const StrokeAttribute = define('StrokeAttribute', null, {
    __init__: method('*args', function init(args) {
      this.js = new StrokeVertex([0, 0], [0, 0, 0], null, null);
      if (args.length === 1) this.js.copyLook(args[0].js);
      else if (args.length === 3) this.js.copyLook(between(args[0].js, args[1].js, num(args[2])));
      else if (args.length >= 6) { const a = args.map(num); Object.assign(this.js, { color: a.slice(0, 3), alpha: a[3], thickness: [a[4], a[5]] }); }
      return null;
    }),
    get color() { return (this.js.color = vec(this.js.color, Color)); }, set color(c) { this.js.color = Array.from(c, num).slice(0, 3); },
    get alpha() { return this.js.alpha; }, set alpha(a) { this.js.alpha = a; },
    get thickness() { return (this.js.thickness = vec(this.js.thickness)); }, set thickness(t) { this.js.thickness = Array.from(t, num); },
    get visible() { return this.js.visible; }, set visible(v) { this.js.visible = Boolean(v); },
    ...Object.fromEntries(['real', 'vec2', 'vec3'].flatMap((kind, size) => [
      [`get_attribute_${kind}`, function get(name) { const v = this.js.attrs?.[`${kind}:${name}`]; return v === undefined ? (size ? Vector.from3(new Array(size + 1).fill(0)) : 0) : size ? vec(v) : v; }],
      [`has_attribute_${kind}`, function has(name) { return this.js.attrs?.[`${kind}:${name}`] !== undefined; }],
      [`set_attribute_${kind}`, function set(name, v) { (this.js.attrs ??= {})[`${kind}:${name}`] = size ? Array.from(v, num) : num(v); return null; }],
    ])),
  });
  const StrokeVertexClass = define('StrokeVertex', CurvePoint, {
    get attribute() { let o = this.look; if (!o) { o = this.look = new PyInstance(StrokeAttribute); o.js = this.js; } return o; }, set attribute(a) { this.js.copyLook(a.js); },
    get point() { return (this.js.p2 = vec(this.js.p2)); }, set point(p) { const a = Array.from(p, num); this.js.p2 = [a[0], a[1]]; },
    get point_2d() { return (this.js.p2 = vec(this.js.p2)); }, set point_2d(p) { const a = Array.from(p, num); this.js.p2 = [a[0], a[1]]; },
    get curvilinear_abscissa() { return this.js.s; }, set curvilinear_abscissa(s) { this.js.s = s; },
    get stroke_length() { return this.js.u ? this.js.s / this.js.u : this.js.whole ?? 0; }, set stroke_length(l) { this.js.whole = l; },
    get u() { return this.js.u; },
    __getitem__(i) { return this.js.p2[num(i)] ?? raise('IndexError', 'index out of range'); },
    __setitem__(i, v) { this.js.p2[num(i)] = num(v); return null; },
  });
  const ViewVertex = define('ViewVertex', Interface0D, {
    get id() { return idOf(this.js.svertex.shape?.id ?? 0, this.js.id); },
    edges_begin() { return over(orientedViewEdgeIterator, () => this.js.edges); },
    edges_end() { const it = over(orientedViewEdgeIterator, () => this.js.edges); it.js.i = this.js.edges.length; return it; },
    edges_iterator(e) { const it = over(orientedViewEdgeIterator, () => this.js.edges); it.js.i = this.js.edges.findIndex((x) => x.edge === e.js); return it; },
  });
  const NonTVertex = define('NonTVertex', ViewVertex, { get svertex() { return vertex(this.js.svertex); } });
  const TVertex = define('TVertex', ViewVertex, {
    get front_svertex() { return vertex(this.js.svertex); },
    get back_svertex() { return vertex(this.js.back); },
    get_svertex(e) { const x = e.js; return vertex([this.js.svertex, this.js.back].find((v) => v === x.a || v === x.b)); },
    get_mate(e) { return viewEdge(this.js.mate(e.js)); },
  });

  const vertex = (sv) => wrap(SVertex, sv);
  const crossing = (vv) => wrap(vv?.kind === 'T' ? TVertex : NonTVertex, vv);
  /** The point an object stands for: where it is, its edges, its look. */
  const at = (o) => (o.js.svertex ? o.js.svertex : o.js);
  const natureOf = (o) => (o.js instanceof StrokeVertex ? o.js.sv?.nature ?? 0 : o.js.nature ?? 0);
  function joining(a, b) {
    const [p, q] = [at(a), at(b)];
    if (p.fedges && q.fedges) return p.fedges.find((e) => q.fedges.includes(e)) ?? null;
    const edges = (x) => (x.fedges ?? [x.before, x.after]).filter(Boolean);
    return edges(p).find((e) => edges(q).includes(e)) ?? null;
  }

  // ───────────────────────────────────────────── lines

  const pointLists = new WeakMap();
  /** The points of a line: those of a chain or a stroke are its own, the others are made once. */
  const pointsIn = (o) => {
    const js = o.js;
    if (js.verts) return js.verts;
    let list = pointLists.get(js);
    if (!list) {
      list = js.fedges ? pointsOf([{ edge: js, forward: true }]) : pointsOf([{ edge: { fedges: [js] }, forward: true }]);
      measure(list);
      pointLists.set(js, list);
    }
    return list;
  };
  /** How a point of a line shows itself: a view map's vertex on an edge, else a point of the curve or the stroke. */
  const pointKind = (o) => (o.js instanceof Stroke ? StrokeVertexClass : o.js.verts ? CurvePoint : SVertex);
  const iterator = (o, { step = 0, end = false, cls = Interface0DIterator } = {}) => {
    const list = step ? resampled(pointsIn(o), step) : null;
    const it = over(cls, list ? () => list : () => pointsIn(o));
    it.js.kind = pointKind(o);
    it.js.line = o;
    if (end) it.js.i = it.js.list().length;
    return it;
  };
  const over = (cls, list) => { const it = new PyInstance(cls); it.js = { list, i: 0, dir: 1, started: false, kind: null }; return it; };
  const pointOf = (js, i = js.i) => {
    const v = js.list()[i];
    if (!v) return null;
    return js.kind === SVertex ? (v.sv ? vertex(v.sv) : wrap(CurvePoint, v)) : js.kind ? wrap(js.kind, v) : v;
  };

  const Interface1D = define('Interface1D', null, {
    get name() { return this.cls.name; },
    get id() { return idOf(0); },
    get nature() { return int(lineNature(this)); },
    get length_2d() { return lengthOf(this); },
    get time_stamp() { return int(this.js.time ?? 0); }, set time_stamp(t) { this.js.time = t; },
    vertices_begin() { return iterator(this); },
    vertices_end() { return iterator(this, { end: true }); },
    points_begin: method('t=0', function begin(t) { return iterator(this, { step: t }); }),
    points_end: method('t=0', function end(t) { return iterator(this, { step: t, end: true }); }),
    __iter__() { return iterator(this); },
  });
  const lengthOf = (o) => { const list = pointsIn(o); return o.js instanceof Stroke ? o.js.length : list.length ? measure(list) : 0; };
  const edgesOf = (o) => (o.js.links ? o.js.links.map((l) => l.edge) : o.js.chain ? o.js.chain.links.map((l) => l.edge) : o.js.fedges ? [o.js] : o.js.viewedge ? [o.js.viewedge] : []);
  const lineNature = (o) => (o.js.nature !== undefined ? o.js.nature : edgesOf(o).reduce((n, e) => n | e.nature, 0));

  const FEdge = define('FEdge', Interface1D, {
    get first_svertex() { return vertex(this.js.a); },
    get second_svertex() { return vertex(this.js.b); },
    get next_fedge() { return edge(neighbour(this.js, 1)); },
    get previous_fedge() { return edge(neighbour(this.js, -1)); },
    get viewedge() { return viewEdge(this.js.viewedge); },
    get is_smooth() { return Boolean(this.js.smooth); },
    get id() { return idOf(this.js.shape?.id ?? 0, this.js.id); },
    __getitem__(i) { return vertex(num(i) % 2 ? this.js.b : this.js.a); },
  });
  const neighbour = (e, way) => { const list = e.viewedge?.fedges ?? []; return list[list.indexOf(e) + way] ?? null; };
  const normalOf = (tri) => (tri >= 0 ? Vector.from3(state.map.tris[tri].n) : null);
  const markOf = (tri) => Boolean(state.map.tris[tri]?.mark);
  const FEdgeSharp = define('FEdgeSharp', FEdge, {
    get normal_right() { return normalOf(this.js.right); }, get normal_left() { return normalOf(this.js.left); },
    get material_index_right() { return int(slotOf(this.js.right)); }, get material_index_left() { return int(slotOf(this.js.left)); },
    get material_right() { return materialOf(this.js.right); }, get material_left() { return materialOf(this.js.left); },
    get face_mark_right() { return markOf(this.js.right); }, get face_mark_left() { return markOf(this.js.left); },
  });
  const faceAt = (e) => (e.left >= 0 ? e.left : e.right);
  const FEdgeSmooth = define('FEdgeSmooth', FEdge, {
    get normal() { return normalOf(faceAt(this.js)); },
    get material_index() { return int(slotOf(faceAt(this.js))); },
    get material() { return materialOf(faceAt(this.js)); },
    get face_mark() { return markOf(faceAt(this.js)); },
  });
  const slotOf = (tri) => state.map.tris[tri]?.mat ?? 0;
  const edge = (e) => wrap(e?.smooth ? FEdgeSmooth : FEdgeSharp, e);

  const ViewEdge = define('ViewEdge', Interface1D, {
    get id() { return idOf(this.js.shape?.id ?? 0, this.js.id); },
    get first_viewvertex() { return crossing(this.js.first); }, get last_viewvertex() { return crossing(this.js.last); },
    get first_fedge() { return edge(this.js.fedges[0]); }, get last_fedge() { return edge(this.js.fedges.at(-1)); },
    get viewshape() { return viewShape(this.js.shape); },
    get occludee() { return viewShape(this.js.occludee); },
    get is_closed() { return this.js.closed; },
    get qi() { return int(this.js.qi); },
    get chaining_time_stamp() { return int(this.js.stamp ?? state.stamp + this.js.chained); }, set chaining_time_stamp(t) { this.js.stamp = t; },
    update_fedges() { return null; },
  });
  const viewEdge = (e) => wrap(ViewEdge, e);

  const pushed = (chain, e, way, front) => {
    const ends = new Chain([{ edge: e, forward: way }]);
    if (front) { chain.links.unshift(...ends.links); chain.verts = join(ends.verts, chain.verts); } else { chain.links.push(...ends.links); chain.verts = join(chain.verts, ends.verts); }
    chain.length = measure(chain.verts);
    return null;
  };
  const join = (a, b) => { if (!a.length || !b.length) return [...a, ...b]; a.at(-1).after = b[0].after; return [...a, ...b.slice(1)]; };
  const Curve = define('Curve', Interface1D, {
    __init__: method('a=None', function init(a) { const from = isA(a, Curve) ? a.js : null; this.js = new Chain(from ? [...from.links] : [], from ? from.verts.map((v) => v.clone()) : []); this.js.python = true; return null; }),
    get is_empty() { return !this.js.verts.length; },
    get segments_size() { return int(Math.max(0, this.js.verts.length - 1)); },
    push_vertex_back(v) { this.js.verts.push(pointFrom(v)); this.js.length = measure(this.js.verts); return null; },
    push_vertex_front(v) { this.js.verts.unshift(pointFrom(v)); this.js.length = measure(this.js.verts); return null; },
  });
  const ChainClass = define('Chain', Curve, {
    get id() { return idOf(this.js.id); },
    push_viewedge_back(e, way) { return pushed(this.js, e.js, Boolean(way), false); },
    push_viewedge_front(e, way) { return pushed(this.js, e.js, Boolean(way), true); },
  });
  const chainOf = (c) => wrap(ChainClass, c);

  const ViewShape = define('ViewShape', null, {
    get id() { return shapeId(this.js); }, get name() { return this.js.name; }, get library_path() { return null; },
    get sshape() { return wrap(SShape, this.js); },
    get edges() { return state.map.viewEdges.filter((e) => e.shape === this.js).map(viewEdge); },
    get vertices() { return state.map.viewVertices.filter((v) => v.svertex.shape === this.js || v.back?.shape === this.js).map(crossing); },
    add_edge() { return null; }, add_vertex() { return null; },
  });
  const viewShape = (s) => wrapShape(ViewShape, s);
  // One shape shows itself in two classes, so these are kept apart.
  const shapes = [new Map(), new Map()];
  const wrapShape = (cls, s) => { if (!s) return null; const kept = shapes[cls === SShape ? 1 : 0]; let o = kept.get(s); if (!o) { o = new PyInstance(cls); o.js = s; kept.set(s, o); } return o; };
  const BBox = define('BBox', null, { get minimum() { return Vector.from3(this.js.min); }, get maximum() { return Vector.from3(this.js.max); } });
  const boxOf = (points) => { const o = new PyInstance(BBox); const of = (f) => [0, 1, 2].map((k) => points.reduce((m, p) => f(m, p[k]), f === Math.min ? Infinity : -Infinity)); o.js = { min: of(Math.min), max: of(Math.max) }; return o; };
  const SShape = define('SShape', null, {
    get id() { return shapeId(this.js); }, get name() { return this.js.name; },
    get edges() { return state.map.viewEdges.filter((e) => e.shape === this.js).flatMap((e) => e.fedges.map(edge)); },
    get vertices() { return this.js.vertices.map(vertex); },
    get bbox() { return boxOf(this.js.vertices.map((v) => v.p3)); },
    compute_bbox() { return null; }, add_edge() { return null; }, add_vertex() { return null; },
  });
  const ViewMap = define('ViewMap', null, {
    __init__() { if (!state.map) raise('RuntimeError', 'There is no view map'); this.js = state.map; return null; },
    get_closest_fedge(x, y) { return edge(nearest(num(x), num(y))); },
    get_closest_viewedge(x, y) { return viewEdge(nearest(num(x), num(y))?.viewedge); },
    get scene_bbox() { return boxOf(state.map.tris.flatMap((t) => t.v)); },
  });
  const nearest = (x, y) => {
    let [best, least] = [null, Infinity];
    for (const ve of state.map.viewEdges) for (const e of ve.fedges) {
      const [a, b] = [e.a.p2, e.b.p2];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
      if (d < least) { least = d; best = e; best.viewedge ??= ve; }
    }
    return best;
  };

  const StrokeClass = define('Stroke', Interface1D, {
    __init__: method('brother=None', function init(b) { this.js = b ? copied(b.js) : new Stroke([]); return null; }),
    get id() { return idOf(this.js.id); },
    get length_2d() { return this.js.length; }, set length_2d(l) { this.js.length = l; },
    get medium_type() { return int(MEDIUMS.indexOf(this.js.medium)); }, set medium_type(m) { this.js.medium = MEDIUMS[m] ?? 'OPAQUE'; },
    get texture_id() { return int(this.js.textureId ?? 0); }, set texture_id(i) { this.js.textureId = i; },
    get tips() { return this.js.tips; }, set tips(t) { this.js.tips = Boolean(t); },
    compute_sampling(n) { return this.js.length / Math.max(1, num(n) - this.js.verts.length + 1); },
    resample(x) { if (typeof x === 'number') this.js.resampleEven(x); else this.js.resample(num(x)); return null; },
    update_length() { this.js.update(); return null; },
    remove_all_vertices() { this.js.verts = []; this.js.update(); return null; },
    remove_vertex(v) { const i = this.js.verts.indexOf(v.js); if (i < 0) raise('ValueError', 'the vertex is not in the stroke'); this.js.verts.splice(i, 1); this.js.update(); return null; },
    insert_vertex(v, next) {
      const { verts } = this.js;
      const i = isA(next, StrokeVertexIterator) ? next.js.i : next ? verts.indexOf(next.js) : verts.length;
      verts.splice(i < 0 ? verts.length : i, 0, v.js);
      this.js.update();
      return null;
    },
    stroke_vertices_begin: method('t=0', function begin(t) { if (t) this.js.resample(t); return iterator(this, { cls: StrokeVertexIterator }); }),
    stroke_vertices_end() { return iterator(this, { cls: StrokeVertexIterator, end: true }); },
    stroke_vertices_size() { return int(this.js.verts.length); },
    __iter__() { return iterator(this, { cls: StrokeVertexIterator }); },
    __len__() { return int(this.js.verts.length); },
    __getitem__(i) {
      const { verts } = this.js;
      if (i?.slice) return interp.slice(verts.map((v) => wrap(StrokeVertexClass, v)), i);
      const k = num(i) < 0 ? verts.length + num(i) : num(i);
      if (!verts[k]) raise('IndexError', 'Stroke[index]: index out of range');
      return wrap(StrokeVertexClass, verts[k]);
    },
  }, { DRY_MEDIUM: 0, HUMID_MEDIUM: 1, OPAQUE_MEDIUM: 2 });
  const copied = (s) => Object.assign(new Stroke(s.verts.map((v) => v.clone())), { chain: s.chain, medium: s.medium, caps: s.caps, nodes: s.nodes, tips: s.tips });
  const strokeOf = (s) => wrap(StrokeClass, s);

  // ───────────────────────────────────────────── iterators

  const past = (js) => js.i < 0 || js.i >= js.list().length;
  const atLast = (js) => (js.dir > 0 ? js.i === js.list().length - 1 : js.i === 0);
  const Iterator = define('Iterator', null, {
    get name() { return this.cls.name; },
    get is_begin() { return this.js.dir > 0 ? this.js.i === 0 : this.js.i === this.js.list().length - 1; },
    get is_end() { return past(this.js); },
    get at_last() { return atLast(this.js); },
    get object() { return pointOf(this.js) ?? raise('RuntimeError', 'iteration has stopped'); },
    get t() { const { js } = this; const list = js.list(); return (list[js.i] ?? list.at(-1))?.s ?? 0; },
    get u() { const { js } = this; return js.list()[js.i]?.u ?? (js.i > 0 ? 1 : 0); },
    increment() { if (past(this.js)) raise('RuntimeError', 'cannot increment any more'); this.js.i += this.js.dir; return null; },
    decrement() { const { js } = this; if (js.dir > 0 ? js.i <= 0 : js.i >= js.list().length - 1) raise('RuntimeError', 'cannot decrement any more'); js.i -= js.dir; return null; },
    __eq__(o) { return isA(o, Iterator) && o.js.i === this.js.i && o.js.line === this.js.line; },
    __iter__() { return this; },
    // The iterator stands on what it gives out, so that functions can be asked about it inside the loop.
    __next__() {
      const { js } = this;
      if (js.started ? atLast(js) || past(js) : past(js)) raise('StopIteration', '');
      if (js.started) js.i += js.dir;
      js.started = true;
      return this.cls.lookup('object').getter.fn([this]);
    },
  });
  const fromLine = method('a=None', function init(a) {
    if (isA(a, Iterator)) this.js = { ...a.js, started: false };
    else if (a) this.js = iterator(a, { cls: this.cls }).js;
    else this.js = { list: () => [], i: 0, dir: 1, started: false, kind: CurvePoint };
    return null;
  });
  const Interface0DIterator = define('Interface0DIterator', Iterator, { __init__: fromLine });
  const CurvePointIterator = define('CurvePointIterator', Iterator, { __init__: fromLine });
  const SVertexIterator = define('SVertexIterator', Iterator, { __init__: fromLine });
  const moved = (self, way) => { const it = new PyInstance(self.cls); it.js = { ...self.js, i: self.js.i + way * self.js.dir, started: false }; return it; };
  const StrokeVertexIterator = define('StrokeVertexIterator', Iterator, {
    __init__: fromLine,
    incremented() { if (past(this.js)) raise('RuntimeError', 'cannot increment any more'); return moved(this, 1); },
    decremented() { if (this.js.dir > 0 ? this.js.i <= 0 : this.js.i >= this.js.list().length - 1) raise('RuntimeError', 'cannot decrement any more'); return moved(this, -1); },
    reversed() { const it = moved(this, 0); it.js.dir = -this.js.dir; const n = it.js.list().length; if (it.js.i >= n) it.js.i = n - 1; else if (it.js.dir < 0 && it.js.i === 0) it.js.i = n - 1; return it; },
    __reversed__() { return interp.call(interp.getAttr(this, 'reversed'), []); },
  });
  const orientedViewEdgeIterator = define('orientedViewEdgeIterator', Iterator, {
    get object() { const x = this.js.list()[this.js.i]; return x ? tuple([viewEdge(x.edge), Boolean(x.incoming)]) : raise('RuntimeError', 'iteration has stopped'); },
  });
  const AdjacencyIterator = define('AdjacencyIterator', Iterator, {
    __init__: method('vertex=None, restrict_to_selection=True, restrict_to_unvisited=True', function init(v, selection, unvisited) {
      if (isA(v, AdjacencyIterator)) { this.js = { ...v.js, started: false }; return null; }
      const list = v ? candidates(v.js, selection, unvisited) : [];
      this.js = { list: () => list, i: 0, dir: 1, started: false };
      return null;
    }),
    get object() { const x = this.js.list()[this.js.i]; return x ? viewEdge(x.edge) : raise('RuntimeError', 'iteration has stopped'); },
    get is_incoming() { return Boolean(this.js.list()[this.js.i]?.incoming); },
  });
  const candidates = (vertex, selection, unvisited) => vertex.edges.filter((x) => (!selection || x.edge.selected) && (!unvisited || !x.edge.chained));

  const ViewEdgeIterator = define('ViewEdgeIterator', Iterator, {
    __init__: method('begin=None, orientation=True', function init(begin, orientation) { const from = isA(begin, ViewEdgeIterator) ? begin.js : null; this.js = from ? { ...from } : { begin: begin?.js ?? null, current: begin?.js ?? null, orientation: Boolean(orientation) }; return null; }),
    get object() { return viewEdge(this.js.follower?.current ?? this.js.current); },
    get current_edge() { return viewEdge(this.js.follower?.current ?? this.js.current); }, set current_edge(e) { this.js.current = e?.js ?? null; },
    get begin() { return viewEdge(this.js.follower?.begin ?? this.js.begin); }, set begin(e) { this.js.begin = e?.js ?? null; },
    get orientation() { return this.js.orientation; }, set orientation(o) { this.js.orientation = Boolean(o); },
    get is_begin() { return this.js.current === this.js.begin; }, get is_end() { return !this.js.current; },
    change_orientation() { this.js.orientation = !this.js.orientation; return null; },
  });
  const ChainingIterator = define('ChainingIterator', ViewEdgeIterator, {
    __init__: method('restrict_to_selection=True, restrict_to_unvisited=True, begin=None, orientation=True', function init(selection, unvisited, begin, orientation) {
      this.js = { selection: selection !== false, unvisited: unvisited !== false, begin: begin?.js ?? null, current: begin?.js ?? null, orientation: orientation !== false, follower: null };
      return null;
    }),
    init() { return null; },
    traverse: need('traverse()'),
    get next_vertex() { return crossing(this.js.follower?.vertex); },
    get is_incrementing() { return this.js.follower?.forward ?? true; },
  });

  /** A chaining rule written in Python, followed by the engine. */
  class PyFollower extends Follower {
    constructor(rule) {
      const js = rule.js ?? raise('RuntimeError', 'a chaining iterator must call ChainingIterator.__init__');
      super({ selection: js.selection, unvisited: js.unvisited });
      this.rule = rule;
      js.follower = this;
      this.traverse = interp.getAttr(rule, 'traverse');
    }
    init() { this.links = null; interp.call(interp.getAttr(this.rule, 'init'), []); }
    next(vertex, edge, links) {
      this.vertex = vertex;
      this.links = links;
      const it = over(AdjacencyIterator, () => this.list);
      this.list = candidates(vertex, this.selection, this.unvisited);
      const got = interp.call(this.traverse, [it]);
      return got ? got.js : null;
    }
  }

  // ───────────────────────────────────────────── what can be called

  const callable = (name, members = {}) => define(name, null, { __init__: method('*args', () => null), get name() { return this.cls.name; }, __call__: need('__call__()'), ...members });
  const UnaryPredicate0D = callable('UnaryPredicate0D');
  const UnaryPredicate1D = callable('UnaryPredicate1D');
  const BinaryPredicate0D = callable('BinaryPredicate0D');
  const BinaryPredicate1D = callable('BinaryPredicate1D');
  const UnaryFunction0D = callable('UnaryFunction0D');
  const UnaryFunction1D = define('UnaryFunction1D', null, {
    __init__: method('integration_type=0', function init(how) { (this.js ??= {}).how = how; return null; }),
    get name() { return this.cls.name; },
    get integration_type() { return int(this.js?.how ?? 0); }, set integration_type(how) { (this.js ??= {}).how = how; },
    __call__: need('__call__()'),
  });
  const StrokeShader = define('StrokeShader', null, { __init__: method('*args', () => null), get name() { return this.cls.name; }, shade: need('shade()') });
  const kinds = (base, names) => Object.fromEntries(names.map((n) => [base.name + n, define(base.name + n, base)]));
  const functions0 = kinds(UnaryFunction0D, ['Double', 'EdgeNature', 'Float', 'Id', 'Material', 'Unsigned', 'Vec2f', 'Vec3f', 'VectorViewShape', 'ViewShape']);
  const functions1 = kinds(UnaryFunction1D, ['Double', 'EdgeNature', 'Float', 'Unsigned', 'Vec2f', 'Vec3f', 'VectorViewShape', 'Void']);

  const NoiseClass = define('Noise', null, {
    __init__: method('seed=-1', function init(seed) { this.js = new Noise(seed < 0 ? Math.floor(state.random() * 1e6) : seed); return null; }),
    turbulence1: method('v, freq, amp, oct=4', function t1(v, f, a, o) { return this.js.turbulence1(v, f, a, o); }),
    turbulence2: method('v, freq, amp, oct=4', function t2(v, f, a, o) { return this.js.turbulence2(Array.from(v, num).slice(0, 2), f, a, o); }),
    turbulence3: method('v, freq, amp, oct=4', function t3(v, f, a, o) { return this.js.turbulence3(Array.from(v, num).slice(0, 3), f, a, o); }),
    turbulence_smooth: method('v, oct=8', function ts(v, o) { return this.js.turbulence1(v, 1, 1, o); }),
    smoothNoise1(v) { return this.js.noise1(num(v)); },
    smoothNoise2(v) { return this.js.noise2(...Array.from(v, num).slice(0, 2)); },
    smoothNoise3(v) { return this.js.noise3(...Array.from(v, num).slice(0, 3)); },
    rand() { return state.random(); },
  });

  // ───────────────────────────────────────────── operators

  const op = (signature, fn) => { const run = method(signature, fn); return native('operator', (args, kwargs) => out(run(null, args, kwargs, 'Operators'))); };
  const chaining = (rule, stop, both) => {
    const e = engine();
    if (!e.selected.length) return null;
    const follower = new PyFollower(rule);
    e.chain(follower, stop ? (edge) => test(stop, viewEdge(edge)) : () => false, both);
    rule.js.follower = null;
    for (const x of e.map.viewEdges) delete x.stamp;
    return null;
  };
  const onPoints = (verts) => { for (const v of verts) if (!v.sv) v.u = 0; const js = { list: () => verts, i: 0, dir: 1, started: false, kind: CurvePoint }; const it = new PyInstance(Interface0DIterator); it.js = js; return (i) => { js.i = i; js.started = false; return it; }; };
  const Operators = new PyClass('Operators', [], new Map(Object.entries({
    reset: op('delete_strokes=True', (strokes) => { const e = engine(); e.clear(); if (strokes !== false) e.strokes = []; return null; }),
    select: op('pred', (pred) => {
      const e = engine();
      if (e.chains.length) { e.chains = e.chains.filter((c) => test(pred, chainOf(c))); return null; }
      const from = e.selected.length ? new Set(e.selected) : null;
      e.select((x) => (!from || from.has(x)) && test(pred, viewEdge(x)));
      return null;
    }),
    chain: op('it, pred=None, modifier=None', (it, pred, modifier) => { chaining(it, pred, false); if (modifier) for (const x of engine().map.viewEdges) if (x.chained) ask(modifier, viewEdge(x)); return null; }),
    bidirectional_chain: op('it, pred=None', (it, pred) => chaining(it, pred, true)),
    sequential_split: op('starting_pred, stopping_pred=None, sampling=0', (start, b, c) => {
      const stop = b instanceof PyInstance ? b : null;
      const sampling = stop ? c : num(b ?? 0) || c;
      const by = (pred) => { let [list, get] = [null, null]; return (verts, i) => { if (list !== verts) { list = verts; get = onPoints(verts); } return test(pred, get(i)); }; };
      engine().split(by(start), { stop: stop ? by(stop) : null, sampling });
      return null;
    }),
    recursive_split: op('func, a, b=None, sampling=0', (func, a, b, c) => {
      const two = b instanceof PyInstance;
      const [pred0, pred1, sampling] = two ? [a, b, c] : [null, a, num(b ?? 0) || c];
      engine().splitRecursive((verts, i) => Number(num(ask(func, onPoints(verts)(i)))), (chain) => test(pred1, chainOf(chain)), { at: pred0 ? (verts, i) => test(pred0, onPoints(verts)(i)) : () => true, sampling });
      return null;
    }),
    sort: op('pred', (pred) => { const e = engine(); if (e.chains.length) e.sort((a, b) => test(pred, chainOf(a), chainOf(b))); else e.selected = [...e.selected].sort((a, b) => (test(pred, viewEdge(a), viewEdge(b)) ? -1 : 1)); return null; }),
    create: op('pred, shaders', (pred, shaders) => {
      const steps = [...interp.iterate(shaders)].map((s) => interp.getAttr(s, 'shade'));
      const first = (stroke) => { for (const v of stroke.verts) { v.color = [0.8, 0.2, 0.2]; v.alpha = 1; v.thickness = [1, 1]; } };
      engine().create((chain) => test(pred, chainOf(chain)), [first, ...steps.map((shade) => (stroke) => { interp.call(shade, [strokeOf(stroke)]); stroke.update(); })]);
      return null;
    }),
    get_view_edges_size: op('', () => int(engine().chains.length || engine().selected.length ? engine().selected.length : engine().map.viewEdges.length)),
    get_chains_size: op('', () => int(engine().chains.length)),
    get_strokes_size: op('', () => int(engine().strokes.length)),
    get_viewedge_from_index: op('i', (i) => viewEdge((engine().selected.length ? engine().selected : engine().map.viewEdges)[i]) ?? raise('IndexError', 'index out of range')),
    get_chain_from_index: op('i', (i) => chainOf(engine().chains[i]) ?? raise('IndexError', 'index out of range')),
    get_stroke_from_index: op('i', (i) => strokeOf(engine().strokes[i]) ?? raise('IndexError', 'index out of range')),
  })));

  const types = {
    AdjacencyIterator, BBox, BinaryPredicate0D, BinaryPredicate1D, Chain: ChainClass, ChainingIterator, Curve, CurvePoint, CurvePointIterator, FEdge, FEdgeSharp, FEdgeSmooth, Id, IntegrationType, Interface0D, Interface0DIterator,
    Interface1D, Iterator, Material, MediumType, Nature, Noise: NoiseClass, NonTVertex, Operators, SShape, SVertex, SVertexIterator, Stroke: StrokeClass, StrokeAttribute, StrokeShader, StrokeVertex: StrokeVertexClass, StrokeVertexIterator,
    TVertex, UnaryFunction0D, ...functions0, UnaryFunction1D, ...functions1, UnaryPredicate0D, UnaryPredicate1D, ViewEdge, ViewEdgeIterator, ViewMap, ViewShape, ViewVertex, orientedViewEdgeIterator,
  };
  const tools = {
    ...kit, interp, state, types, define, method, int, out, isA, ask, test, map, engine, wrap, make, vec, Color, idOf,
    pointsIn, pointOf, iterator, over, edgesOf, viewEdge, viewShape, edge, vertex, crossing, chainOf, strokeOf, materialAtEdge, natureOf, lineNature, lengthOf, curvatureAt, resampled, integrated,
  };
  const module = { types, ...styleLibrary(tools) };
  Object.defineProperty(module, STATE, { value: state });
  return module;
}

/** Runs style modules one after another over a view map; gives the strokes each has made: [{ name, strokes, printed, error }]. */
export function runStyleModules(doc, map, modules, createPython) {
  const out = [];
  for (const m of modules) {
    const text = doc.texts?.find((t) => t.id === m.text);
    if (!text) continue;
    const printed = [];
    const python = createPython((line) => { printed.push(line); });
    const state = python.interp.modules.freestyle[STATE];
    Object.assign(state, { map, doc, engine: new LineEngine(map), random: seeded(doc.render.seed ?? 0) });
    const error = python.run(text.body);
    out.push({ name: text.name, strokes: state.engine.strokes, printed, error });
  }
  return out;
}
