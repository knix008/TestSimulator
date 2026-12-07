// A document: named objects with typed properties, linked into a graph; recompute builds them in dependency
// order (links and expressions), caching each result until its inputs change. Undo and redo keep whole
// snapshots of the objects (results are rebuilt from the cache, so stepping back is cheap).
import { typeOf, defaultProps, defaultView, coerce, cloneValue, linkNames, LINK_KINDS, propDef, VIEW_PROPS, typeLabel } from './types.js';
import { evaluate, references, renameReferences, ExpressionError } from './expr.js';
import { normalizePlacement, toEuler } from './placement.js';

export const FILE_FORMAT = 'myopencad';
export const FILE_VERSION = 1;

/** Object names: letters, digits and _ (they appear in expressions); the first character is not a digit. */
export const sanitizeName = (text) => {
  let s = String(text ?? '').normalize('NFKD').replace(/[^A-Za-z0-9_]/g, '');
  if (!s || /^[0-9]/.test(s)) s = `O${s}`;
  return s;
};

export class CadDocument {
  constructor({ name = 'Unnamed', label = null } = {}) {
    this.name = sanitizeName(name);
    this.label = label ?? name;
    this.objects = new Map();
    this.order = [];
    this.meta = { created: new Date().toISOString(), modified: null, author: '', company: '', comment: '', license: '', unitSystem: 'mm', uid: Math.random().toString(36).slice(2) };
    this.results = new Map();      // name → { version, key, shape?, error?, … }
    this.cache = new Map();        // name → { key, result } kept across undo
    this.state = new Map();        // name → 'ok' | 'touched' | 'error'
    this.undoStack = [];
    this.redoStack = [];
    this.transaction = null;
    this.versionCounter = 0;
    this.listeners = new Set();
    this.language = 'ko';
  }

  // ───────────────────────── objects

  get(name) { return this.objects.get(name) ?? null; }
  getByLabel(label) { for (const o of this.objects.values()) if (o.label === label) return o; return null; }
  list() { return this.order.map((n) => this.objects.get(n)).filter(Boolean); }
  ofType(...types) { return this.list().filter((o) => types.includes(o.type)); }

  uniqueName(base) {
    const b = sanitizeName(base);
    if (!this.objects.has(b)) return b;
    for (let i = 1; ; i++) { const n = `${b}${String(i).padStart(3, '0')}`; if (!this.objects.has(n)) return n; }
  }

  uniqueLabel(base) {
    const labels = new Set(this.list().map((o) => o.label));
    if (!labels.has(base)) return base;
    for (let i = 1; ; i++) { const n = `${base}${String(i).padStart(3, '0')}`; if (!labels.has(n)) return n; }
  }

  /** Adds an object of a type; props override the defaults. Returns the object. */
  addObject(type, { name = null, label = null, props = {}, view = {}, expr = {} } = {}) {
    const def = typeOf(type);
    if (!def) throw new Error(`unknown type ${type}`);
    this.touchUndo('addObject');
    const n = this.uniqueName(name ?? def.base);
    const obj = { name: n, type, label: label ?? this.uniqueLabel(typeLabel(type, this.language)), props: defaultProps(type), view: { ...defaultView(), ...(def.view ?? {}) }, expr: {} };
    for (const [k, v] of Object.entries(props)) this.setPropRaw(obj, k, v);
    Object.assign(obj.view, view);
    for (const [k, v] of Object.entries(expr)) if (v) obj.expr[k] = String(v);
    this.objects.set(n, obj);
    this.order.push(n);
    this.state.set(n, 'touched');
    def.onCreate?.(obj, this);
    this.emit('add', n);
    return obj;
  }

  setPropRaw(obj, key, value) {
    const d = typeOf(obj.type)?.propMap.get(key);
    if (!d) { obj.props[key] = cloneValue(value); return; }
    obj.props[key] = coerce(d, value);
  }

  /** Sets a property (one undo step unless a transaction is open). */
  setProp(name, key, value) {
    const obj = this.get(name);
    if (!obj) throw new Error(`no object ${name}`);
    this.touchUndo('setProp');
    if (VIEW_PROPS.some((p) => p.key === key) && !typeOf(obj.type)?.propMap.has(key)) {
      obj.view[key] = coerce(propDef(obj.type, key), value);
      this.emit('view', name);
      return;
    }
    this.setPropRaw(obj, key, value);
    this.touch(name);
  }

  setView(name, key, value) {
    const obj = this.get(name);
    if (!obj) return;
    this.touchUndo('setView');
    const d = VIEW_PROPS.find((p) => p.key === key);
    obj.view[key] = d ? coerce(d, value) : cloneValue(value);
    this.emit('view', name);
  }

  setExpression(name, key, text) {
    const obj = this.get(name);
    if (!obj) return;
    this.touchUndo('setExpression');
    if (text == null || String(text).trim() === '') delete obj.expr[key];
    else obj.expr[key] = String(text).trim().replace(/^=/, '');
    this.touch(name);
  }

  setLabel(name, label) {
    const obj = this.get(name);
    if (!obj || !String(label ?? '').trim()) return;
    this.touchUndo('setLabel');
    obj.label = String(label).trim();
    this.emit('label', name);
  }

  /** Objects that link to `name` (by property or expression). */
  inList(name) {
    const out = [];
    for (const o of this.list()) if (o.name !== name && this.dependencies(o).includes(name)) out.push(o.name);
    return out;
  }

  /** Removes objects; links to them become empty. */
  removeObjects(names) {
    const gone = new Set(names);
    this.touchUndo('remove');
    for (const n of gone) {
      const obj = this.get(n);
      typeOf(obj?.type)?.onRemove?.(obj, this);
      this.objects.delete(n); this.results.delete(n); this.state.delete(n);
    }
    this.order = this.order.filter((n) => !gone.has(n));
    for (const o of this.list()) {
      const def = typeOf(o.type);
      let changed = false;
      for (const p of def?.props ?? []) {
        if (!LINK_KINDS.has(p.kind)) continue;
        const v = o.props[p.key];
        if (p.kind === 'link' && gone.has(v)) { o.props[p.key] = null; changed = true; }
        else if (p.kind === 'linkList' && v?.some((x) => gone.has(x))) { o.props[p.key] = v.filter((x) => !gone.has(x)); changed = true; }
        else if (p.kind === 'linkSub' && gone.has(v?.obj)) { o.props[p.key] = null; changed = true; }
        else if (p.kind === 'linkSubList' && v?.some((x) => gone.has(x.obj))) { o.props[p.key] = v.filter((x) => !gone.has(x.obj)); changed = true; }
      }
      if (changed) this.touch(o.name);
    }
    this.emit('remove', [...gone]);
  }

  /** Renames an object (its name, not its label): links and expressions follow. */
  renameObject(from, to) {
    const obj = this.get(from);
    const n = this.uniqueName(to);
    if (!obj || from === n) return from;
    this.touchUndo('rename');
    obj.name = n;
    this.objects.delete(from); this.objects.set(n, obj);
    this.order = this.order.map((x) => (x === from ? n : x));
    for (const o of this.list()) {
      for (const p of typeOf(o.type)?.props ?? []) {
        const v = o.props[p.key];
        if (p.kind === 'link' && v === from) o.props[p.key] = n;
        else if (p.kind === 'linkList' && Array.isArray(v)) o.props[p.key] = v.map((x) => (x === from ? n : x));
        else if (p.kind === 'linkSub' && v?.obj === from) v.obj = n;
        else if (p.kind === 'linkSubList' && Array.isArray(v)) for (const x of v) if (x.obj === from) x.obj = n;
      }
      for (const [k, e] of Object.entries(o.expr)) o.expr[k] = renameReferences(e, from, n);
      typeOf(o.type)?.onRename?.(o, from, n, this);
    }
    this.results.delete(from); this.cache.delete(from);
    this.touch(n);
    return n;
  }

  // ───────────────────────── graph

  /** The names an object depends on: its links and the objects its expressions read. */
  dependencies(obj) {
    const def = typeOf(obj.type);
    const out = new Set();
    for (const p of def?.props ?? []) for (const n of linkNames(p.kind, obj.props[p.key])) if (this.objects.has(n)) out.add(n);
    for (const n of def?.extraDeps?.(obj, this) ?? []) if (this.objects.has(n)) out.add(n);
    for (const e of Object.values(obj.expr ?? {})) {
      for (const r of references(e)) {
        const target = r.name ? this.get(r.name) : this.getByLabel(r.label);
        if (target && target.name !== obj.name) out.add(target.name);
      }
    }
    out.delete(obj.name);
    return [...out];
  }

  /** The objects in build order; objects inside a cycle come back in `cycle`. */
  buildOrder() {
    const deps = new Map(this.list().map((o) => [o.name, this.dependencies(o)]));
    const indeg = new Map([...deps.keys()].map((n) => [n, 0]));
    const users = new Map([...deps.keys()].map((n) => [n, []]));
    for (const [n, ds] of deps) for (const d of ds) { indeg.set(n, indeg.get(n) + 1); users.get(d).push(n); }
    const queue = this.order.filter((n) => indeg.get(n) === 0);
    const out = [];
    while (queue.length) {
      const n = queue.shift();
      out.push(n);
      for (const u of users.get(n)) { indeg.set(u, indeg.get(u) - 1); if (indeg.get(u) === 0) queue.push(u); }
    }
    const cycle = this.order.filter((n) => !out.includes(n));
    return { order: out, cycle, deps };
  }

  /** Objects shown under `obj` in the tree. */
  childrenOf(obj) {
    const def = typeOf(obj.type);
    const list = def?.children?.(obj, this) ?? (Array.isArray(obj.props.Group) ? obj.props.Group : []);
    return list.filter((n) => this.objects.has(n) && n !== obj.name);
  }

  /** Top-level objects of the tree: not claimed by another object. */
  roots() {
    const claimed = new Set();
    for (const o of this.list()) for (const c of this.childrenOf(o)) claimed.add(c);
    // An object that claims something that (indirectly) claims it back would vanish: keep the first of a loop.
    return this.list().filter((o) => !claimed.has(o.name));
  }

  /** The object whose children list holds `name` (its parent in the tree), or null. */
  parentOf(name) {
    for (const o of this.list()) if (this.childrenOf(o).includes(name)) return o;
    return null;
  }

  touch(name) {
    this.state.set(name, 'touched');
    this.emit('touch', name);
  }

  touchAll() { for (const n of this.order) this.state.set(n, 'touched'); }

  // ───────────────────────── expressions

  /** The value of an expression path, e.g. ['Box', 'Placement', 'Base', 'x']. */
  resolvePath(parts, { label = false } = {}) {
    const [first, ...rest] = parts;
    const obj = label ? this.getByLabel(first) : this.get(first);
    if (!obj) throw new ExpressionError(`no object ${label ? `<<${first}>>` : first}`);
    const def = typeOf(obj.type);
    const custom = def?.resolve?.(obj, rest, this);
    if (custom !== undefined) return custom;
    if (!rest.length) throw new ExpressionError(`${first}: which property?`);
    const [prop, ...more] = rest;
    let value;
    if (prop === 'Shape') value = this.shapeInfo(obj.name);
    else if (prop === 'Label') value = obj.label;
    else if (prop === 'Name') value = obj.name;
    else if (Object.hasOwn(obj.props, prop)) value = obj.props[prop];
    else if (Object.hasOwn(obj.view, prop)) value = obj.view[prop];
    else throw new ExpressionError(`${first} has no property ${prop}`);
    if (def?.propMap.get(prop)?.kind === 'placement') value = placementParts(value);
    for (const part of more) {
      const key = typeof part === 'object' ? part.index : part;
      if (value == null) throw new ExpressionError(`${parts.join('.')}: nothing at ${key}`);
      if (Array.isArray(value) && typeof key === 'string' && /^[xyz]$/i.test(key)) value = value['xyz'.indexOf(key.toLowerCase())];
      else if (Object.hasOwn(Object(value), key)) value = value[key];
      else if (Object.hasOwn(Object(value), key.toLowerCase?.() ?? key)) value = value[key.toLowerCase()];
      else throw new ExpressionError(`${parts.join('.')}: no ${key}`);
    }
    return value;
  }

  /** Measured values of a built shape (Volume, Area, Length, BoundBox, CenterOfMass) for expressions. */
  shapeInfo(name) {
    const r = this.results.get(name);
    if (!r?.shape) throw new ExpressionError(`${name} has no shape yet`);
    if (r.info) return r.info;
    const info = {};
    const R = this.kernel?.();
    try {
      const [lo, hi] = r.shape.boundingBox.bounds;
      info.BoundBox = { XMin: lo[0], YMin: lo[1], ZMin: lo[2], XMax: hi[0], YMax: hi[1], ZMax: hi[2], XLength: hi[0] - lo[0], YLength: hi[1] - lo[1], ZLength: hi[2] - lo[2], DiagonalLength: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
    } catch { /* no box */ }
    if (R) {
      try { info.Volume = Math.abs(R.measureVolume(r.shape)); } catch { info.Volume = 0; }
      try { info.Area = R.measureArea(r.shape); } catch { info.Area = 0; }
      try { info.Length = R.measureLength(r.shape); } catch { info.Length = 0; }
    }
    r.info = info;
    return info;
  }

  // ───────────────────────── recompute

  /**
   * Builds every object whose inputs changed (all of them with force). `kernel` gives the replicad module;
   * `buildContext` adds what the workbenches need (the app passes its helpers). Returns { built, errors, ms }.
   */
  async recompute({ force = false, kernel = this.kernel, extra = {} } = {}) {
    const t0 = Date.now();
    const { order, cycle } = this.buildOrder();
    const errors = [];
    let built = 0;
    for (const n of cycle) {
      this.results.set(n, { version: ++this.versionCounter, error: 'cycle' });
      this.state.set(n, 'error');
      errors.push({ name: n, message: 'cycle' });
    }
    for (const name of order) {
      const obj = this.get(name);
      const def = typeOf(obj.type);
      if (!def) { this.results.set(name, { version: ++this.versionCounter, error: `unknown type ${obj.type}` }); this.state.set(name, 'error'); errors.push({ name, message: `unknown type ${obj.type}` }); continue; }
      // Expressions first: their values become the properties' values.
      let exprError = null;
      for (const [key, text] of Object.entries(obj.expr ?? {})) {
        try {
          const value = evaluate(text, (parts, o) => this.resolvePath(parts, o));
          const d = def.propMap.get(key);
          if (d) obj.props[key] = applyExpressionValue(d, obj.props[key], value);
          else if (key.includes('.')) setDeep(obj.props, key, value);
        } catch (error) { exprError = `${key}: ${error.message}`; }
      }
      // A frozen object (Edit › Freeze) keeps the result it has; recomputes pass it by.
      if (this.meta.frozen?.includes(name) && this.results.get(name) && !this.results.get(name).error) { this.state.set(name, 'ok'); continue; }
      const deps = this.dependencies(obj);
      const key = JSON.stringify([obj.type, obj.props, deps.map((d) => this.results.get(d)?.version ?? 0), def.cacheKey?.(obj, this) ?? null]);
      const cached = this.cache.get(name);
      if (!force && !exprError && cached && cached.key === key && this.state.get(name) !== 'touched' && cached.result) {
        this.results.set(name, cached.result);
        if (cached.result.error) errors.push({ name, message: cached.result.error });
        continue;
      }
      if (!force && !exprError && cached && cached.key === key && cached.result && !cached.result.error) {
        // Touched but nothing that matters changed (e.g. set to the same value): keep the result.
        this.results.set(name, cached.result); this.state.set(name, 'ok');
        continue;
      }
      let result;
      if (exprError) result = { error: exprError };
      else if (!def.build) result = {};
      else {
        const ctx = buildContext(this, obj, kernel, extra);
        try {
          result = (await def.build(obj, ctx)) ?? {};
          if (ctx.warnings.length) result.warnings = ctx.warnings;
        } catch (error) {
          result = { error: errorMessage(error) };
          if (globalThis.process?.env?.MYOPENCAD_DEBUG) console.error(name, error);
        }
      }
      result.version = ++this.versionCounter;
      this.results.set(name, result);
      this.cache.set(name, { key, result });
      this.state.set(name, result.error ? 'error' : 'ok');
      if (result.error) errors.push({ name, message: result.error });
      built++;
    }
    // Results of objects that are gone.
    for (const n of [...this.cache.keys()]) if (!this.objects.has(n)) this.cache.delete(n);
    this.emit('recomputed', { built, errors });
    return { built, errors, ms: Date.now() - t0 };
  }

  needsRecompute() { return [...this.state.values()].some((s) => s === 'touched'); }

  // ───────────────────────── undo / redo

  snapshot() {
    return JSON.stringify({ objects: this.list(), order: this.order, label: this.label, meta: this.meta });
  }

  restore(text) {
    const s = JSON.parse(text);
    this.objects = new Map(s.objects.map((o) => [o.name, o]));
    this.order = s.order;
    this.label = s.label ?? this.label;
    this.meta = { ...this.meta, ...(s.meta ?? {}) };
    this.results = new Map([...this.results].filter(([n]) => this.objects.has(n)));
    for (const n of this.order) this.state.set(n, 'touched');
    for (const n of [...this.state.keys()]) if (!this.objects.has(n)) this.state.delete(n);
  }

  /** Opens a transaction: everything until commit is one undo step named `label`. */
  openTransaction(label) {
    if (this.transaction) { this.transaction.depth++; return; }
    this.transaction = { label, before: this.snapshot(), depth: 1 };
  }

  commitTransaction() {
    if (!this.transaction) return;
    if (--this.transaction.depth > 0) return;
    const { label, before } = this.transaction;
    this.transaction = null;
    if (before !== this.snapshot()) {
      this.undoStack.push({ label, snap: before });
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack = [];
      this.meta.modified = new Date().toISOString();
      this.emit('changed', label);
    }
  }

  abortTransaction() {
    if (!this.transaction) return;
    const { before } = this.transaction;
    this.transaction = null;
    this.restore(before);
    this.emit('changed', 'abort');
  }

  /** Runs fn inside a transaction (one undo step); returns what fn returns. Errors roll back. */
  transact(label, fn) {
    this.openTransaction(label);
    try {
      const out = fn(this);
      this.commitTransaction();
      return out;
    } catch (error) {
      // Only the outermost transaction rolls back (an inner one hands the error up).
      if (this.transaction?.depth === 1) this.abortTransaction(); else if (this.transaction) this.transaction.depth--;
      throw error;
    }
  }

  /** An edit outside a transaction becomes its own undo step. */
  touchUndo(label) {
    if (this.transaction) return;
    this.undoStack.push({ label, snap: this.snapshot() });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.meta.modified = new Date().toISOString();
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoLabel() { return this.undoStack[this.undoStack.length - 1]?.label ?? null; }
  get redoLabel() { return this.redoStack[this.redoStack.length - 1]?.label ?? null; }

  undo() {
    const step = this.undoStack.pop();
    if (!step) return null;
    this.redoStack.push({ label: step.label, snap: this.snapshot() });
    this.restore(step.snap);
    this.emit('changed', 'undo');
    return step.label;
  }

  redo() {
    const step = this.redoStack.pop();
    if (!step) return null;
    this.undoStack.push({ label: step.label, snap: this.snapshot() });
    this.restore(step.snap);
    this.emit('changed', 'redo');
    return step.label;
  }

  // ───────────────────────── files

  toJSON() {
    return { format: FILE_FORMAT, version: FILE_VERSION, name: this.name, label: this.label, meta: this.meta, objects: this.list().map((o) => ({ name: o.name, type: o.type, label: o.label, props: o.props, expr: o.expr, view: o.view })) };
  }

  static fromJSON(data, { language = 'ko' } = {}) {
    if (!data || data.format !== FILE_FORMAT) throw Object.assign(new Error('format.notProject'), { code: 'format.notProject' });
    const doc = new CadDocument({ name: data.name ?? 'Unnamed', label: data.label ?? data.name });
    doc.language = language;
    doc.meta = { ...doc.meta, ...(data.meta ?? {}) };
    for (const o of data.objects ?? []) {
      const def = typeOf(o.type);
      const obj = { name: sanitizeName(o.name), type: o.type, label: String(o.label ?? o.name), props: def ? defaultProps(o.type) : {}, view: { ...defaultView(), ...(def?.view ?? {}), ...(o.view ?? {}) }, expr: { ...(o.expr ?? {}) } };
      for (const [k, v] of Object.entries(o.props ?? {})) doc.setPropRaw(obj, k, v);
      doc.objects.set(obj.name, obj);
      doc.order.push(obj.name);
      doc.state.set(obj.name, 'touched');
    }
    for (const obj of doc.list()) typeOf(obj.type)?.onLoad?.(obj, doc);
    return doc;
  }

  // ───────────────────────── events

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, detail) { for (const fn of this.listeners) { try { fn(type, detail); } catch (error) { console.error(error); } } }
}

/** What a type's build gets: the kernel, the results of its inputs (shapes are copies it may consume) and helpers. */
function buildContext(doc, obj, kernel, extra) {
  const warnings = [];
  const R = kernel?.() ?? null;
  const result = (name) => {
    if (!name) throw codeError('missingInput');
    const r = doc.results.get(name);
    if (!r) throw codeError('missingInput', name);
    if (r.error) throw codeError('inputError', name);
    return r;
  };
  const shape = (name) => {
    const r = result(name);
    if (!r.shape) throw codeError('noShape', name);
    return r.shape.clone();
  };
  return {
    doc, obj, R, warnings, ...extra,
    language: doc.language,
    result, shape,
    has: (name) => Boolean(name && doc.results.get(name) && !doc.results.get(name).error),
    shapes: (names) => names.map(shape),
    /** Sub-elements ('Face3', 'Edge1', 'Vertex2') of a built object (copies). */
    subShapes: (link) => {
      if (!link?.obj) return [];
      const s = shape(link.obj);
      return (link.subs ?? []).map((sub) => subElement(s, sub)).filter(Boolean);
    },
    warn: (text) => warnings.push(text),
  };
}

/** 'Face3' → the third face of a shape (replicad objects). */
export function subElement(shape, sub) {
  const m = /^(Face|Edge|Vertex|Wire|Solid|Shell)(\d+)$/.exec(String(sub ?? ''));
  if (!m) return null;
  const i = Number(m[2]) - 1;
  const list = m[1] === 'Face' ? shape.faces : m[1] === 'Edge' ? shape.edges : m[1] === 'Wire' ? shape.wires : m[1] === 'Solid' ? shape.solids : m[1] === 'Vertex' ? vertices(shape) : null;
  return list?.[i] ?? null;
}

function vertices(shape) {
  try { return shape.vertices ?? []; } catch { return []; }
}

export function codeError(code, detail = '') {
  const e = new Error(detail ? `${code}: ${detail}` : code);
  e.code = code;
  e.detail = detail;
  return e;
}

export function errorMessage(error) {
  if (!error) return 'error';
  if (typeof error === 'string') return error;
  if (typeof error === 'number') return `kernel exception ${error}`;
  return error.message || error.code || String(error);
}

/** Placement as the parts expressions can read: Base.x, Rotation.Angle, Rotation.Axis, Angle, Yaw/Pitch/Roll. */
function placementParts(p) {
  const n = normalizePlacement(p);
  const e = toEuler(n);
  return { Base: { x: n.base[0], y: n.base[1], z: n.base[2] }, base: n.base, Rotation: { Angle: n.angle, Axis: { x: n.axis[0], y: n.axis[1], z: n.axis[2] }, Yaw: e.yaw, Pitch: e.pitch, Roll: e.roll }, Angle: n.angle, Axis: n.axis, Yaw: e.yaw, Pitch: e.pitch, Roll: e.roll };
}

/** An expression's value into a property (placements and vectors take a number for one part via 'Prop.part'). */
function applyExpressionValue(d, current, value) {
  return coerce(d, typeof value === 'object' && value && 'value' in value ? value.value : value);
}

/** 'Placement.Base.x' style keys: set one part of a structured property. */
function setDeep(props, path, value) {
  const [prop, ...rest] = path.split('.');
  if (!props[prop] || !rest.length) return;
  if (prop === 'Placement' || props[prop]?.base) {
    const p = props[prop];
    const [a, b] = rest;
    if (a === 'Base' && /^[xyz]$/i.test(b)) p.base['xyz'.indexOf(b.toLowerCase())] = Number(value) || 0;
    else if ((a === 'Rotation' && b === 'Angle') || a === 'Angle') p.angle = Number(value) || 0;
    return;
  }
  if (Array.isArray(props[prop]) && /^[xyz]$/i.test(rest[0])) props[prop]['xyz'.indexOf(rest[0].toLowerCase())] = Number(value) || 0;
  // A named entry of a map property (a sketch's Constraints.<name>: the dimension's value from an expression).
  else if (typeof props[prop] === 'object' && !Array.isArray(props[prop]) && rest.length === 1) props[prop][rest[0]] = value;
}
