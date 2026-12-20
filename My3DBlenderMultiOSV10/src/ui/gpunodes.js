// Node trees as GLSL: each material's, lamp's and the world's tree becomes a function of the place it is asked about, with the numbers of its
// sockets as uniforms, so that animating a value does not mean compiling again. GLSL_NODES (gpunodetable.js) holds the translations, one entry a
// node type; the `run` functions of core/nodes*.js are what they must agree with. A node without one throws NodeUnsupported.
import { NODE_TYPES, liveGraph, mutedLinks, nodeSockets } from '../core/nodes.js';
import { everyNode } from '../core/shadepoint.js';
import { t } from './i18n.js';
import { SURFACE_BASE, SURFACE_STRUCT, glsl } from './gpusurface.js';

/** A node that has no GLSL here: the frame is for the CPU engine. */
export class NodeUnsupported extends Error {
  constructor(type, why = '') { super(`${t(NODE_TYPES[type]?.en ?? type, NODE_TYPES[type]?.ko ?? type)}${why ? ` (${why})` : ''}`); this.unsupported = true; this.nodeType = type; }
}

/**
 * What a tree is asked for, which decides what it may know: the surface a ray met; how much of a shadow ray a surface lets through; the world's
 * colour; a lamp's light; the world's air.
 */
export const MODES = ['SURFACE', 'SHADOW', 'WORLD', 'LIGHT', 'VOLUME'];

/** What a tree may ask about the place it is evaluated at, and what a medium is. */
export const CONTEXT = `
struct Ctx { vec3 position, normal, view; vec2 uv; float depth, rayLength; int tri, place, info; vec3 w; vec2 screen; bool backfacing; Ray ray; };
struct Med { vec3 scatter, total, glow; float g; };
bool gNoSun = false;
Ctx nowhere() { Ctx c; c.position = c.normal = c.view = c.w = vec3(0); c.uv = c.screen = vec2(0); c.depth = c.rayLength = 0.0; c.tri = c.place = -1; c.info = 0; c.backfacing = false; c.ray = Ray(CAMERA, false, vec4(0)); return c; }
Med noMed() { Med m; m.scatter = m.total = m.glow = vec3(0); m.g = 0.0; return m; }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 unit(vec3 v) { float l = length(v); return l > 1e-12 ? v / l : vec3(0); }`;
/** The place a ray met a triangle, as trees see it. Needs VERTEX. */
export const PLACE = `
Ctx placeOf(Vert v, vec3 pos, vec3 rd, float depth, Ray ray, vec2 screen) {
  Ctx c; c.position = pos; c.normal = v.n; c.view = -rd; c.uv = v.uv; c.depth = depth; c.rayLength = v.t; c.tri = v.tri; c.place = v.place; c.info = v.info; c.w = v.w; c.screen = screen; c.backfacing = !v.entering; c.ray = ray;
  return c;
}`;

export const GLSL_NODES = {};
export const GLSL_LIBRARY = {};
/** Adds translations: `nodes` type → (g, out) => expression, `library` name → { code, needs }. */
export function addTranslations(nodes, library = {}) { Object.assign(GLSL_NODES, nodes); Object.assign(GLSL_LIBRARY, library); }

const TYPE = { f: 'float', v: 'vec3', q: 'vec4', s: 'Surf', m: 'Med' };
export const f = (c) => ({ t: 'f', c });
export const v = (c) => ({ t: 'v', c });

/** A picture by its key: its id, or `id|number` for a numbered tile of it. */
export const pictureOf = (images, key) => images?.[key] ?? images?.[key?.split('|')[0]]?.tiles?.[key?.split('|')[1]];

/** Constants, data tables, pictures and library parts gathered while trees are written; the host places them in memory. */
class Bag {
  constructor({ prefix = '', scene = {}, literal = false } = {}) {
    Object.assign(this, { prefix, scene, literal, uniform: `K${prefix}`, mode: 'SURFACE', full: true, slots: [], spare: [], tables: [], images: [], used: new Set(), functions: [], fields: new Set(), count: 0, light: false });
  }

  name(prefix = 'a') { return `${this.prefix}${prefix}${this.count++}`; }

  number(x) {
    if (this.literal && typeof x !== 'object') return glsl(x);
    if (!this.spare.length) { this.slots.push([0, 0, 0, 0]); this.spare = [0, 1, 2, 3].map((k) => [this.slots.length - 1, k]); }
    const [i, k] = this.spare.shift();
    this.slots[i][k] = x;
    return `${this.uniform}[${i}].${'xyzw'[k]}`;
  }

  vector(x) {
    if (this.literal) return `vec3(${[0, 1, 2].map((k) => glsl(x[k] ?? 0)).join(', ')})`;
    this.slots.push([x[0] ?? 0, x[1] ?? 0, x[2] ?? 0, 0]);
    this.spare.push([this.slots.length - 1, 3]);
    return `${this.uniform}[${this.slots.length - 1}].xyz`;
  }

  four(x) { this.slots.push(x); return `${this.uniform}[${this.slots.length - 1}]`; }

  /** Numbers by fours in the scene's data texture: the index of the first. */
  table(values) { const ref = { table: this.tables.length }; this.tables.push(Float32Array.from(values)); return `int(${this.number(ref)})`; }

  /** A picture: (layer, first pixel, width, height), or null when the document has none of that id. The layer is below zero for pictures of floats. */
  image(id, tile = null) {
    const key = tile === null ? id : `${id}|${tile}`;
    const picture = pictureOf(this.scene.images, key);
    if (!picture?.rgba && !picture?.data) return null;
    let at = this.images.indexOf(key);
    if (at < 0) { at = this.images.length; this.images.push(key); }
    return this.four([0, 1, 2, 3].map((part) => ({ image: at, part })));
  }

  use(...names) { for (const n of names) { if (this.used.has(n)) continue; const lib = GLSL_LIBRARY[n]; if (!lib) throw new Error(`No GLSL library part ${n}`); this.use(...(lib.needs ?? [])); this.used.add(n); } }
}

/** One function being written: its lines, the answers it already has, and what it takes from the function around it. */
class Scope {
  constructor(parent = null) { this.parent = parent; this.lines = []; this.memo = new Map(); this.taken = []; this.open = new Set(); }
}

// What matters of a surface to a shadow ray, and to a lamp or the world.
const WANTED = { SHADOW: new Set(['alpha', 'tint', 'weight', 'portal', 'holdout']), WORLD: new Set(['emission', 'weight']), LIGHT: new Set(['emission', 'weight']) };

/** What a translation works with: the node, its inputs, and places to put code. */
class Writer {
  constructor(bag, env, node, scope) { Object.assign(this, { bag, env, node, scope, mode: bag.mode, scene: bag.scene }); }

  /** Whether the place is a point on something, which then has an object, a triangle, a map. */
  get solid() { return this.mode === 'SURFACE' || this.mode === 'SHADOW'; }

  /** A setting of the node. */
  val(name, otherwise) { return this.node.values?.[name] ?? otherwise; }

  linked(name) { return this.env.links.some((l) => l.to === this.node.id && l.in === name && this.env.byId.has(l.from)); }

  socket(name) { return nodeSockets(this.node).inputs.find((s) => s.name === name) ?? NODE_TYPES[this.node.type]?.inputs?.find((s) => s.name === name); }

  /** An input as the CPU side reads it: its link, else `otherwise` when given, else the typed or default value. Null when there is nothing. */
  input(name, otherwise) { return readInput(this.bag, this.env, this.node, this.scope, name, otherwise); }

  f(name) { const x = toNumber(this.input(name)); if (!x) throw new NodeUnsupported(this.node.type, name); return this.keep(x).c; }

  v(name) { const x = toVector(this.input(name)); if (!x) throw new NodeUnsupported(this.node.type, name); return this.keep(x).c; }

  /** A number or vector input that may be left open, with what stands in for it. */
  vOr(name, otherwise) { const x = this.input(name, null); return x ? this.keep(toVector(x)).c : otherwise; }

  fOr(name, otherwise) { const x = this.input(name); return x ? this.keep(toNumber(x)).c : otherwise; }

  /** A surface input; nothing wired in is a black one. */
  s(name) { const x = this.input(name, null); if (!x) return { t: 's', c: 'emptySurf()' }; if (x.t !== 's') throw new NodeUnsupported(this.node.type, name); return x; }

  m(name) { const x = this.input(name, null); if (!x) return { t: 'm', c: 'noMed()' }; if (x.t !== 'm') throw new NodeUnsupported(this.node.type, name); return x; }

  /** An unlinked input's value: for choices made while writing. */
  constant(name) { return this.linked(name) ? undefined : this.node.values?.[name] ?? this.socket(name)?.def; }

  /** Whether a number input is surely nothing. */
  off(name) { const x = this.constant(name); return typeof x === 'number' && !(x > 0); }

  num(x) { return this.bag.number(x); }

  vec(x) { return this.bag.vector(x); }

  /** Names an expression, so that it is worked out once. */
  keep(x) { if (/^[\w.[\]]+$/.test(x.c)) return x; return this.let(x.t, x.c); }

  let(t, code) { const name = this.bag.name(); this.scope.lines.push(`${TYPE[t]} ${name} = ${code};`); return { t, c: name }; }

  line(code) { this.scope.lines.push(code); }

  /** Work shared by the outputs of this node in this function. */
  once(key, make) { const id = `${this.env.id}:${this.node.id}#${key}`; if (!this.scope.memo.has(id)) this.scope.memo.set(id, make()); return this.scope.memo.get(id); }

  use(...names) { this.bag.use(...names); }

  /** An input as a function of the place: returns (contextCode) → call. For finite differences. */
  sub(name, t = 'f') { return subFunction(this.bag, this.scope, t, (inner) => readInput(this.bag, this.env, this.node, inner, name)); }

  wants(field) { const want = this.bag.want ?? WANTED[this.mode]; return this.bag.full || !want || want.has(field); }

  /** A surface: field → code, or a function that writes it (asked only when the field matters here), or null for nothing. A tree in a volume's place only glows. */
  surface(spec) {
    const value = (k) => { const x = spec[k]; return typeof x === 'function' ? x() : x; };
    if (this.mode === 'VOLUME') { const m = this.let('m', 'noMed()'); const glow = value('emission'); if (glow) this.line(`${m.c}.glow = ${glow};`); return m; }
    const s = this.let('s', 'emptySurf()');
    for (const k of Object.keys(spec)) {
      if (!this.wants(k)) continue;
      const code = value(k);
      if (code == null) continue;
      this.bag.fields.add(k);
      this.line(`${s.c}.${k} = ${code};${k === 'normal' ? ` ${s.c}.bent = true;` : ''}`);
    }
    return s;
  }
}

const toNumber = (x) => (!x ? null : x.t === 'f' ? x : x.t === 'v' ? f(`lum(${x.c})`) : x.t === 'q' ? f(`lum(${x.c}.xyz)`) : null);
const toVector = (x) => (!x ? null : x.t === 'v' ? x : x.t === 'f' ? v(`vec3(${x.c})`) : x.t === 'q' ? v(`${x.c}.xyz`) : null);
/** The same conversions between sockets as the CPU side's: a vector as a number is its mean, a colour its brightness. */
function convert(x, type, from) {
  if (!x) return null;
  if (type === 'VALUE') return x.t === 'v' && from === 'VECTOR' ? f(`(${x.c}.x + ${x.c}.y + ${x.c}.z) / 3.0`) : toNumber(x);
  if (type === 'COLOR' || type === 'VECTOR') return toVector(x);
  return x;
}

/** A value typed into a socket. */
function typed(bag, value, type) {
  if (value == null) return null;
  if (typeof value === 'boolean') value = Number(value);
  if (Array.isArray(value)) return value.length === 4 && type === 'ROTATION' ? { t: 'q', c: bag.four(value) } : type === 'VALUE' ? f(bag.number(0.2126 * value[0] + 0.7152 * value[1] + 0.0722 * value[2])) : v(bag.vector(value));
  if (typeof value !== 'number') return null;
  return type === 'COLOR' || type === 'VECTOR' ? v(bag.vector([value, value, value])) : f(bag.number(value));
}

function subFunction(bag, scope, t, write) {
  const inner = new Scope(scope);
  const answer = write(inner);
  const x = t === 'f' ? toNumber(answer) : t === 'v' ? toVector(answer) : answer;
  if (!x) return null;
  const name = bag.name('fn');
  bag.functions.push(`${TYPE[t]} ${name}(Ctx c${inner.taken.map((p) => `, ${TYPE[p.t]} ${p.name}`).join('')}) { ${inner.lines.join(' ')} return ${x.c}; }`);
  const given = inner.taken.map((p) => `, ${p.from}`).join('');
  return (ctx) => `${name}(${ctx}${given})`;
}

/** Hands an answer of an outer function into an inner one as a parameter. */
function handDown(bag, x, from, to) {
  if (from === to || /^K\w*\[/.test(x.c)) return x;
  const here = handDown(bag, x, from, to.parent);
  const held = to.taken.find((p) => p.from === here.c);
  if (held) return { t: held.t, c: held.name };
  const name = bag.name('q');
  to.taken.push({ t: here.t, name, from: here.c });
  return { t: here.t, c: name };
}

/** Colour that went through a number on its way (a muted or reroute node's socket) is grey after it: a node that says so takes their place. */
function keepGray(graph, live) {
  if (live === graph) return graph;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const left = new Set(live.nodes.map((n) => n.id));
  const typeOf = (node, side, name) => nodeSockets(node)[side].find((s) => s.name === name)?.type;
  const nodes = [...live.nodes];
  const extra = [];
  const links = live.links.map((l) => {
    let at = graph.links.find((k) => k.to === l.to && k.in === l.in);
    let number = false;
    while (at && !left.has(at.from)) {
      const node = byId.get(at.from);
      const [out, from] = mutedLinks(graph, node).find(([o]) => o.name === at.out) ?? [];
      number ||= out?.type === 'VALUE';
      const { from: here } = at;
      at = from && graph.links.find((k) => k.to === here && k.in === from.name);
    }
    const [of, to] = [typeOf(byId.get(l.from), 'outputs', l.out), typeOf(byId.get(l.to), 'inputs', l.in)];
    if (!number || to === 'VALUE' || (of !== 'COLOR' && of !== 'VECTOR')) return l;
    const id = `${l.to} ${l.in} gray`;
    const [node, input, out] = of === 'COLOR' ? [{ id, type: 'RGB_TO_BW', values: {} }, 'Color', 'Val'] : [{ id, type: 'VECTOR_MATH', values: { operation: 'DOT_PRODUCT', B: [1 / 3, 1 / 3, 1 / 3] } }, 'A', 'Value'];
    nodes.push(node);
    extra.push({ from: l.from, out: l.out, to: id, in: input });
    return { ...l, from: id, out };
  });
  return { ...live, nodes, links: [...links, ...extra] };
}

let environments = 0;
/** A tree being read: without its muted nodes, reroutes and frames. */
function environment(graph, outer = null, scope = null) {
  const live = keepGray(graph, liveGraph(graph));
  return { id: environments++, graph: live, links: live.links, byId: new Map(live.nodes.map((n) => [n.id, n])), outer, scope };
}

function readInput(bag, env, node, scope, name, otherwise) {
  const socket = nodeSockets(node).inputs.find((s) => s.name === name);
  const link = env.links.find((l) => l.to === node.id && l.in === name);
  const source = link && env.byId.get(link.from);
  if (source) return convert(writeNode(bag, env, source, link.out, scope), socket?.type, nodeSockets(source).outputs.find((s) => s.name === link.out)?.type);
  if (otherwise !== undefined) return otherwise;
  return typed(bag, node.values?.[name] ?? socket?.def, socket?.type);
}

/** One output of a node as an expression in this function, written once. */
function writeNode(bag, env, node, out, scope) {
  const key = `${env.id}:${node.id}:${out}`;
  if (scope.memo.has(key)) return scope.memo.get(key);
  if (scope.open.has(key)) throw new NodeUnsupported(node.type, 'a loop');
  scope.open.add(key);
  let answer;
  if (node.type === 'GROUP') {
    const envKey = `env:${env.id}:${node.id}`;
    if (node.group && !scope.memo.has(envKey)) scope.memo.set(envKey, environment(node.group.graph, { env, node }, scope));
    const inner = scope.memo.get(envKey);
    const end = inner?.graph.nodes.find((n) => n.type === 'NG_OUTPUT');
    const link = inner?.links.find((l) => l.to === end?.id && l.in === out);
    const source = link && inner.byId.get(link.from);
    answer = source ? writeNode(bag, inner, source, link.out, scope) : typed(bag, end?.values?.[out]);
  } else if (node.type === 'NG_INPUT') {
    // What comes into a group was worked out outside it, at the group's own place.
    const x = env.outer ? readInput(bag, env.outer.env, env.outer.node, env.scope, out) : null;
    answer = x && handDown(bag, new Writer(bag, env, node, env.scope).keep(x), env.scope, scope);
  } else {
    const translate = GLSL_NODES[node.type];
    if (!translate) throw new NodeUnsupported(node.type);
    const writer = new Writer(bag, env, node, scope);
    answer = translate(writer, out);
    if (answer) answer = writer.keep(answer);
  }
  scope.open.delete(key);
  scope.memo.set(key, answer ?? null);
  return answer ?? null;
}

const outputNode = (graph) => graph?.nodes?.find((n) => NODE_TYPES[n.type]?.output);
/** What an output's input is wired to, in a tree to be written: { env, output, link, source }, or null. */
function wired(graph, socket) {
  if (!graph) return null;
  const env = environment(graph);
  const output = outputNode(env.graph);
  const link = output && env.links.find((l) => l.to === output.id && l.in === socket);
  const source = link && env.byId.get(link.from);
  return source ? { env, output, link, source } : null;
}

/** Starts a set of trees that go into one program. `prefix` keeps its names apart from another set's there; `scene`: what the trees look things up in. */
export const newBag = (options) => new Bag(options);

/**
 * Writes `name(Ctx c)` returning the surface a tree makes; false when the tree says nothing (the CPU side then uses the material's plain
 * values). With a Displacement input the shading normal follows its slope, as in the CPU engine's surfaceAt.
 */
export function writeSurface(bag, graph, name, { mode = 'SURFACE', displacement = true, want = null } = {}) {
  const at = wired(graph, 'Surface');
  if (!at) return false;
  const { env, output, link, source } = at;
  // Adding two shaders and turning one into a colour look at all of a surface.
  // `want`: the only fields that matter here, for a surface seen from afar.
  Object.assign(bag, { mode, want, full: (mode === 'SURFACE' && !want) || [...everyNode(graph)].some((n) => ['SHADER_TO_RGB', 'ADD_SHADER'].includes(n.type)) });
  const scope = new Scope();
  env.scope = scope;
  const s = writeNode(bag, env, source, link.out, scope);
  if (!s) return false;
  if (s.t !== 's') throw new NodeUnsupported(source.type, 'Surface');
  let tail = '';
  if (displacement && mode === 'SURFACE' && env.links.some((l) => l.to === output.id && l.in === 'Displacement')) {
    const move = subFunction(bag, scope, 'v', (inner) => readInput(bag, env, output, inner, 'Displacement', null));
    if (move) {
      bag.use('nudged');
      tail = `vec3 dn = c.normal, dt = unit(cross(abs(dn.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0), dn)), db = cross(dn, dt);
  float ha = dot(${move('nudged(c, dt, 5e-4)')}, dn) - dot(${move('nudged(c, dt, -5e-4)')}, dn), hb = dot(${move('nudged(c, db, 5e-4)')}, dn) - dot(${move('nudged(c, db, -5e-4)')}, dn);
  res.normal = unit((res.bent ? unit(res.normal) : dn) - dt * ha / 1e-3 - db * hb / 1e-3); res.bent = true;`;
    }
  }
  bag.functions.push(`Surf ${name}(Ctx c) { ${scope.lines.join('\n  ')}\n  Surf res = ${s.c}; ${tail} return res; }`);
  return true;
}

/** Writes `Med name(Ctx c)` for the medium a tree makes; false without one. */
export function writeVolume(bag, graph, name) {
  const at = wired(graph, 'Volume');
  if (!at) return false;
  Object.assign(bag, { mode: 'VOLUME', want: null, full: true });
  const scope = new Scope();
  at.env.scope = scope;
  const m = writeNode(bag, at.env, at.source, at.link.out, scope);
  if (m?.t !== 'm') throw new NodeUnsupported(at.source.type, 'Volume');
  bag.functions.push(`Med ${name}(Ctx c) { ${scope.lines.join('\n  ')}\n  Med res = ${m.c}; res.total = max(res.total, res.scatter); return res; }`);
  return true;
}

/** Writes `vec3 name(Ctx c)` for what a material gives out under a name; false without one. */
export function writeAOV(bag, graph, aov, name) {
  const env = environment(graph);
  const node = env.graph.nodes.find((n) => n.type === 'OUTPUT_AOV' && n.values?.name === aov);
  if (!node) return false;
  Object.assign(bag, { mode: 'SURFACE', want: null, full: true });
  const scope = new Scope();
  env.scope = scope;
  const read = (socket) => { const link = env.links.find((l) => l.to === node.id && l.in === socket); const from = link && env.byId.get(link.from); return from ? writeNode(bag, env, from, link.out, scope) : null; };
  const value = read('Value');
  const x = value ? f(value.t === 'f' ? value.c : `${value.c}.x`) : read('Color') ?? typed(bag, node.values.Color ?? [0, 0, 0], 'COLOR');
  bag.functions.push(`vec3 ${name}(Ctx c) { ${scope.lines.join(' ')} return ${toVector(x).c}; }`);
  return true;
}

/** The library parts that some bags of one program use, each once. */
export function libraryCode(bags) {
  const used = new Set();
  const take = (name) => { if (used.has(name)) return; for (const n of GLSL_LIBRARY[name].needs ?? []) take(n); used.add(name); };
  for (const bag of bags) for (const name of bag.used) take(name);
  return [...used].map((n) => GLSL_LIBRARY[n].code).join('\n');
}
/** A bag's own functions with its numbers, which the host must set under `bag.uniform`. */
export const bagCode = (bag) => `${bag.slots.length ? `uniform vec4 ${bag.uniform}[${bag.slots.length}];` : ''}\n${bag.functions.join('\n')}`;
export const TREE_STRUCTS = `${SURFACE_STRUCT}${CONTEXT}`;
export { SURFACE_BASE };

/** The uniform numbers once the host has placed tables (index of each) and pictures ([layer, first, width, height] of each). */
export function bagConstants(bag, tableAt, imageAt) {
  const out = new Float32Array(bag.slots.length * 4);
  bag.slots.forEach((slot, i) => slot.forEach((x, k) => { out[i * 4 + k] = typeof x === 'object' ? (x.table !== undefined ? tableAt[x.table] : imageAt[x.image][x.part]) : x; }));
  return out;
}

/** Node types a set of trees uses that have no translation. */
export function untranslated(graph) {
  const out = new Set();
  const walk = (g) => { for (const n of liveGraph(g).nodes) { if (n.type === 'GROUP' && n.group) walk(n.group.graph); else if (!['GROUP', 'NG_INPUT', 'NG_OUTPUT'].includes(n.type) && !NODE_TYPES[n.type]?.output && !GLSL_NODES[n.type]) out.add(n.type); } };
  walk(graph);
  return [...out];
}
