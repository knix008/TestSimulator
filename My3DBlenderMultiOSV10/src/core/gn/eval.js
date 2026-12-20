// Runs a geometry tree. Nodes are asked for their outputs and ask their inputs in turn; each is worked out once per scope.
// A scope is a tree, or one round of a zone in it: nodes a zone's start feeds belong to the round, the rest to the scope around.
import { asField, constant, ctxOf, evaluate, Field, perElement, single } from './field.js';
import { ATTRIBUTE, HANDLE, ID, INDEX, INSTANCE, NORMAL, POSITION } from './inputs.js';
import { emptySet, fromAppMesh, isEmptySet, setOf, toAppMesh } from './geometry.js';
import { realizeSet } from './realize.js';
import { coerce, isFieldType, zeroOf } from './types.js';
import { settingsOf, typeOf } from './sockets.js';
import { TABLE } from './table.js';

const IMPLICIT = { position: POSITION, index: INDEX, id: ID, normal: NORMAL, instance: INSTANCE, handle: HANDLE };
export const tools = {}; // { NODE_TYPES, nodeSockets, mutedLinks }, put in by nodes.js when it loads

/** One node being worked out: what its spec's gn() gets. */
export class NodeRun {
  constructor(scope, node, spec) { this.scope = scope; this.node = node; this.spec = spec; this.run = scope.run; this.sockets = scope.socketsFor(node); }
  get p() { return this._p ?? (this._p = this.spec.gn && TABLE[this.spec.bl] ? settingsOf(this.spec.bl, this.node.values) : this.node.values ?? {}); }
  get key() { return `${this.scope.path}/${this.node.id}`; }
  socket(name) { return this.sockets.inputs.find((s) => s.name === name); }
  socketOut(name) { return this.sockets.outputs.find((s) => s.name === name); }
  linked(name) { return Boolean(this.scope.linksInto(this.node.id, name)); }
  /** What is wired into an input, or typed into it. */
  raw(name) {
    const s = this.socket(name);
    const links = this.scope.linksInto(this.node.id, name);
    if (links) { const l = links[links.length - 1]; const v = this.scope.value(l.from, l.out); if (v !== undefined) return v; }
    else if (s?.implicit) return IMPLICIT[s.implicit] ?? null;
    const v = this.node.values?.[name] ?? s?.def;
    const type = s?.type ?? 'VALUE';
    if (type === 'GEOMETRY') return emptySet();
    return isFieldType(type) ? constant(type, coerce(type, v)) : v ?? zeroOf(type);
  }
  f(name, type = this.socket(name)?.type ?? 'VALUE') {
    const v = this.raw(name);
    if (v instanceof Field) return asField(v, type);
    return constant(type, isFieldType(type) && (typeof v === 'number' || Array.isArray(v) || typeof v === 'boolean') ? coerce(type, v) : zeroOf(type));
  }
  /** One value, for inputs that take no field. */
  s(name) {
    const type = this.socket(name)?.type ?? 'VALUE';
    if (isFieldType(type)) return single(this.f(name, type));
    const v = this.raw(name);
    if (v instanceof Field) return type === 'STRING' || type === 'MENU' ? '' : null;
    return v ?? zeroOf(type);
  }
  geo(name) { const v = this.raw(name); return v && typeof v === 'object' && !(v instanceof Field) && 'name' in v && !v.gridType ? v : emptySet(); }
  grid(name) { const v = this.raw(name); return v?.gridType ? v : null; }
  /** Everything wired into an input that takes many wires, in order. */
  list(name) { return (this.scope.linksInto(this.node.id, name) ?? []).map((l) => this.scope.value(l.from, l.out)).filter((v) => v !== undefined); }
  /** Another node of the same scope, to look at its inputs. */
  from(id) { const node = this.scope.node(id); return node ? new NodeRun(this.scope, node, tools.NODE_TYPES[node.type]) : null; }
  /** Whether anything takes an output. */
  wants(name) { return (this.scope.index.from.get(this.node.id) ?? []).some((l) => l.out === name); }
  warn(text, type = 'ERROR') { this.run.warn(this.node.id, type, text); }
}

/** Nodes some node leads to, itself left out. */
function fedBy(index, id) {
  const seen = new Set(); const stack = [id];
  while (stack.length) for (const l of index.from.get(stack.pop()) ?? []) if (!seen.has(l.to)) { seen.add(l.to); stack.push(l.to); }
  return seen;
}

export class Scope {
  constructor(run, graph, { path = '', groupInput = null, outer = null, round = null, host = null } = {}) {
    this.run = run; this.graph = graph; this.path = path; this.groupInput = groupInput; this.outer = outer; this.round = round; this.host = host;
    this.memo = new Map(); this.busy = new Set();
    this.index = outer?.index ?? this.makeIndex();
  }
  makeIndex() {
    const nodes = new Map(); const into = new Map(); const from = new Map();
    for (const n of this.graph.nodes) nodes.set(n.id, n);
    for (const l of this.graph.links) {
      if (l.muted || !nodes.has(l.from) || !nodes.has(l.to)) continue;
      const k = `${l.to}\n${l.in}`;
      if (into.has(k)) into.get(k).push(l); else into.set(k, [l]);
      if (from.has(l.from)) from.get(l.from).push(l); else from.set(l.from, [l]);
    }
    return { nodes, into, from, sockets: new Map(), fed: new Map() };
  }
  linksInto(id, name) { return this.index.into.get(`${id}\n${name}`); }
  node(id) { return this.index.nodes.get(id); }
  socketsFor(node) { let s = this.index.sockets.get(node.id); if (!s) { s = tools.nodeSockets(node); this.index.sockets.set(node.id, s); } return s; }
  fed(id) { let s = this.index.fed.get(id); if (!s) { s = fedBy(this.index, id); this.index.fed.set(id, s); } return s; }
  /** A round of a zone: its start gives `values` (and is the only thing that does), what it feeds is worked out afresh. */
  zone(startId, values, tag) { return new Scope(this.run, this.graph, { path: `${this.path}/${startId}:${tag}`, groupInput: this.groupInput, host: this.host, outer: this, round: { start: startId, values, inside: this.fed(startId) } }); }
  /** The same scope at another frame, worked out afresh. */
  at(run) {
    const kept = run.scopes.get(this); if (kept) return kept;
    const outer = this.outer?.at(run) ?? null; const host = this.host ? new NodeRun(this.host.scope.at(run), this.host.node, this.host.spec) : null;
    const made = new Scope(run, this.graph, { path: this.path, groupInput: host ? (name) => host.raw(name) : this.groupInput, outer, round: this.round, host });
    made.index = this.index; run.scopes.set(this, made); return made;
  }
  value(id, out) { return this.outputs(id)(out); }
  /** A function from an output's name to its value. */
  outputs(id) {
    if (this.round) {
      if (id === this.round.start) return (name) => this.round.values[name];
      if (!this.round.inside.has(id)) return this.outer.outputs(id);
    }
    const kept = this.memo.get(id);
    if (kept) return kept;
    const node = this.node(id);
    const spec = node && tools.NODE_TYPES[node.type];
    if (!spec || this.busy.has(id)) return () => undefined;
    this.busy.add(id);
    let out;
    try { out = this.work(node, spec); } catch (e) { this.run.warn(node.id, 'ERROR', e.message); if (this.run.strict) throw e; out = {}; } finally { this.busy.delete(id); }
    const get = typeof out === 'function' ? out : (name) => out[name];
    this.memo.set(id, get);
    return get;
  }
  work(node, spec) {
    const n = new NodeRun(this, node, spec);
    if (node.muted) return passing(n);
    if (node.type === 'REROUTE') return { Output: n.linked('Input') ? n.raw('Input') : undefined };
    if (node.type === 'GROUP') return inGroup(n);
    if (node.type === 'NG_INPUT') return (name) => (this.round ? this.outer.groupInput : this.groupInput)?.(name);
    if (spec.gn) return spec.gn(n) ?? {};
    if (spec.run) return spec.legacy ? oldNode(n) : shared(n);
    return {};
  }
}

const passing = (n) => Object.fromEntries(tools.mutedLinks(n.scope.graph, n.node).map(([out, from]) => {
  if (from) { const v = n.raw(from.name); return [out.name, v instanceof Field && isFieldType(out.type) ? asField(v, out.type) : v]; }
  return [out.name, out.type === 'GEOMETRY' ? emptySet() : isFieldType(out.type) ? constant(out.type, zeroOf(out.type)) : zeroOf(out.type)];
}));

function inGroup(n) {
  const group = n.node.group;
  if (!group?.graph) return {};
  const inner = new Scope(n.run, group.graph, { path: n.key, groupInput: (name) => n.raw(name), host: n });
  const output = group.graph.nodes.find((x) => x.type === 'NG_OUTPUT' || x.type === 'GROUP_OUTPUT');
  if (!output) return {};
  const end = new NodeRun(inner, output, tools.NODE_TYPES[output.type]);
  return (name) => { const s = end.socket(name); return s && isFieldType(s.type) ? end.f(name) : end.raw(name); };
}

/** A node shared with shader trees: its run() for each element, with the place it is asked at. */
export function shared(n) {
  const { node, spec, sockets } = n;
  const inputs = sockets.inputs.filter((s) => isFieldType(s.type) && !(s.name === 'Vector' && spec.cat === 'Texture'));
  const texture = sockets.inputs.some((s) => s.name === 'Vector') && spec.cat === 'Texture';
  const fields = inputs.map((s) => n.f(s.name));
  // Colours go in and out of those nodes as three numbers.
  const colour = inputs.map((s) => s.type === 'COLOR');
  const at = new Map(inputs.map((s, i) => [s.name, i]));
  const place = fields.length;
  if (texture) fields.push(n.linked('Vector') ? n.f('Vector') : POSITION);
  const outs = sockets.outputs.filter((s) => isFieldType(s.type));
  const ctx = { fields: true, images: n.run.images, position: [0, 0, 0] };
  let args;
  const input = (name, fallback) => {
    if (texture && name === 'Vector') return args[place];
    const i = at.get(name);
    if (i === undefined) return fallback !== undefined ? fallback : node.values?.[name] ?? spec.inputs?.find((s) => s.name === name)?.def;
    return colour[i] ? args[i].slice(0, 3) : args[i];
  };
  const shape = (s, v) => (s.type === 'COLOR' ? (Array.isArray(v) ? [v[0], v[1], v[2], v[3] ?? 1] : [v ?? 0, v ?? 0, v ?? 0, 1]) : s.type === 'VECTOR' ? v ?? [0, 0, 0] : v ?? 0);
  const made = perElement(fields, outs.map((s) => s.type), (...values) => { args = values; const r = spec.run(input, node, ctx, n.scope.graph); return outs.length === 1 ? shape(outs[0], r[outs[0].name]) : outs.map((s) => shape(s, r[s.name])); });
  return Object.fromEntries(outs.map((s, i) => [s.name, made[i]]));
}

/** A node of the first set, that works on one mesh of the document, between nodes that work on parts. */
function oldNode(n) {
  const { node, spec } = n;
  const plain = (f, i, mesh) => {
    const place = mesh ? placeOf(n.run, mesh) : null;
    if (f.isConst) return f.value;
    const column = f.op && place ? evaluate(f, place) : null;
    if (column) { const w = column.length / place.n; return w === 1 ? column[i] : Array.from(column.subarray(i * w, i * w + w)); }
    return single(f);
  };
  const input = (name, fallback, over) => {
    const s = n.socket(name);
    if (!n.linked(name)) return fallback !== undefined ? fallback : node.values?.[name] ?? s?.def;
    const v = n.raw(name);
    if (s?.type === 'GEOMETRY' || !(v instanceof Field)) return v && 'name' in v ? meshOfSet(v) : v;
    const f = asField(v, s?.type ?? v.type);
    return plain(f, over?.index ?? 0, over?.mesh);
  };
  const ctx = { ...n.run.ctx, memo: new Map(), geometryMemo: () => new Map() };
  const r = spec.run(input, node, ctx, n.scope.graph);
  return Object.fromEntries(Object.entries(r).map(([name, v]) => {
    const type = n.sockets.outputs.find((s) => s.name === name)?.type;
    if (type === 'GEOMETRY') return [name, v ? setOf(fromAppMesh(v, n.run.materials)) : emptySet()];
    return [name, constant(type ?? 'VALUE', coerce(type ?? 'VALUE', v))];
  }));
}
export const meshOfSet = (set) => { const m = realizeSet(set).mesh; return m ? toAppMesh(m) : { verts: [], faces: [], loose: [], uvs: null, faceMat: null, colors: null, vgroups: [], shapeKeys: [], smooth: false, selV: [], selF: [], selMode: 'vert' }; };
const placeOf = (run, mesh) => { let c = run.places.get(mesh); if (!c) { c = run.contextFor(fromAppMesh(mesh)); run.places.set(mesh, c); } return c; };

/** Everything one run of a modifier's tree has at hand and leaves behind. */
export class Run {
  constructor(ctx) {
    this.ctx = ctx; this.doc = ctx.doc ?? null; this.frame = ctx.frame ?? 1; this.object = ctx.object ?? null;
    this.images = ctx.images ?? ctx.doc?.images ?? {}; this.materials = ctx.materials ?? [];
    this.warnings = []; this.viewer = null; this.gizmos = []; this.places = new WeakMap(); this.contextFor = (part) => ctxOf(part, 'POINT');
    this.bakes = ctx.bakes ?? null; this.states = ctx.states ?? new Map(); this.strict = ctx.strict ?? false; this.timed = false; this.uses = new Set();
  }
  /** This run at another frame. */
  atFrame(frame) { const out = Object.assign(Object.create(Object.getPrototypeOf(this)), this); out.frame = frame; out.ctx = { ...this.ctx, frame }; out.places = new WeakMap(); out.scopes = new Map(); return out; }
  warn(node, type, message) { if (!this.warnings.some((w) => w.node === node && w.message === message)) this.warnings.push({ node, type, message }); }
}

/**
 * The tree's outputs for an input geometry. `inputs`: values given to its other inputs by name ({ attribute } reads one);
 * `ctx`: { doc, frame, object, materials, bakes, states }.
 */
export function runTree(graph, input, ctx = {}) {
  const run = new Run(ctx); run.input = input;
  const given = ctx.inputs ?? {};
  const ends = (...types) => graph.nodes.find((x) => types.includes(x.type) && x.sockets)?.sockets;
  const face = graph.interface ?? { inputs: ends('GROUP_INPUT', 'NG_INPUT') ?? [], outputs: ends('GROUP_OUTPUT', 'NG_OUTPUT') ?? [] }; const sockets = face.inputs ?? [];
  const groupInput = (name) => {
    const s = sockets.find((x) => x.name === name);
    if ((s ? s.type : 'GEOMETRY') === 'GEOMETRY') {
      const main = sockets.find((x) => x.type === 'GEOMETRY')?.name ?? 'Geometry';
      return name === main ? input : emptySet();
    }
    const v = given[name];
    const type = typeOf(s.type);
    if (v && typeof v === 'object' && !Array.isArray(v) && 'attribute' in v && isFieldType(type)) return v.attribute ? ATTRIBUTE(v.attribute, type) : constant(type, zeroOf(type));
    if (s.implicit && v === undefined && IMPLICIT[s.implicit]) return IMPLICIT[s.implicit];
    const value = v ?? s.def;
    return isFieldType(type) ? constant(type, coerce(type, value)) : value ?? zeroOf(type);
  };
  const scope = new Scope(run, graph, { groupInput });
  run.scope = scope;
  const output = graph.nodes.find((x) => (x.type === 'GROUP_OUTPUT' || x.type === 'NG_OUTPUT') && x.active !== false) ?? null;
  if (!output) return { set: input, run, outputs: {} };
  const end = new NodeRun(scope, output, tools.NODE_TYPES[output.type]);
  const main = end.sockets.inputs.find((s) => s.type === 'GEOMETRY');
  let set = main && end.linked(main.name) ? end.geo(main.name) : emptySet();
  const outputs = {};
  for (const s of end.sockets.inputs) if (s !== main) { const v = end.raw(s.name); if (v instanceof Field) outputs[s.name] = asField(v, typeOf(s.type)); else outputs[s.name] = v; }
  // Viewers, gizmos and warnings with nothing after them are looked at too.
  for (const node of graph.nodes) if (tools.NODE_TYPES[node.type]?.asked && !node.muted) scope.outputs(node.id);
  if (isEmptySet(set)) set = { name: set?.name ?? '' };
  return { set, run, outputs, interface: face };
}
