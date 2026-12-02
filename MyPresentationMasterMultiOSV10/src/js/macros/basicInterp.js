// package macros: tree-walking interpreter for the BASIC macro subset parsed by basicParser.js (DOM-free).
// Runs against the same presentation object model as JavaScript macros (objectModel.js).
//
//   const vm = new BasicVM({ modules: [{ name, source }], root, host, constants });
//   await vm.run('Module1.MyMacro')              // or 'MyMacro'
//   host: { msgBox(prompt, buttons, title) → Promise<number>, inputBox(prompt, title, def) → Promise<string>,
//           print(text), hook?(stmt, frame, vm) → Promise (debugger: breakpoints / stepping) }
//   root: object model globals (Application, ActivePresentation, …) — members resolved case-insensitively.
import { parseModule, parseImmediate, BasicSyntaxError } from './basicParser.js';
import {
  BasicError, err, NOTHING, MISSING, VArr, Collection, Dictionary, RegExpObj, toNum, toStr, toBool, toDate, coerce, defaultFor,
  isObj, defaultValue, bankRound, likeToRegExp, BUILTINS, ZERO_ARG, MIN_ARGS, VB_CONSTANTS, dateToOa, oaToDate, numericString,
} from './basicLib.js';

class ExitSignal { constructor(what) { this.what = what; } }
class GotoSignal { constructor(label, line) { this.label = label; this.line = line; } }
class ResumeSignal { constructor(mode, label) { this.mode = mode; this.label = label; } }
export class EndSignal { }
export class StopSignal { constructor(line) { this.line = line; } }
class ReturnSignal { }

/** An object of a class module (New MyClass). */
export class ObjInst {
  constructor(cls) { this.__cls = cls; this.__vars = new Map(); this.__typeName = cls.name; this.__alive = true; }
}
/** A value of a user-defined Type (value semantics: assignment copies). */
export class Udt {
  constructor(def) { this.__udt = def; this.__f = new Map(); this.__typeName = def.name; }
}

/** Case-insensitive member names of an object (own + prototype chain), cached per prototype. */
const memberCache = new WeakMap();
export function memberKey(obj, name) {
  if (obj === null || obj === undefined) return null;
  const lower = name.toLowerCase();
  const own = Object.keys(obj);
  for (const k of own) if (k.toLowerCase() === lower) return k;
  let proto = Object.getPrototypeOf(obj);
  while (proto && proto !== Object.prototype && proto !== Function.prototype) {
    let map = memberCache.get(proto);
    if (!map) {
      map = new Map();
      for (const k of Object.getOwnPropertyNames(proto)) if (k !== 'constructor' && !k.startsWith('_')) map.set(k.toLowerCase(), k);
      memberCache.set(proto, map);
    }
    if (map.has(lower)) return map.get(lower);
    proto = Object.getPrototypeOf(proto);
  }
  return null;
}
function isMethod(obj, key) {
  let o = obj;
  while (o) {
    const d = Object.getOwnPropertyDescriptor(o, key);
    if (d) return typeof d.value === 'function';
    o = Object.getPrototypeOf(o);
  }
  return false;
}
function hasSetter(obj, key) {
  let o = obj;
  while (o) {
    const d = Object.getOwnPropertyDescriptor(o, key);
    if (d) return !!d.set || ('value' in d && d.writable !== false && typeof d.value !== 'function');
    o = Object.getPrototypeOf(o);
  }
  return false;
}

/** Maps positional + named arguments to a host method's parameter list (fn.params). */
function bindArgs(fn, args) {
  const named = args.filter((a) => a.name);
  if (!named.length) return args.map((a) => a.value);
  const names = (fn.params || []).map((p) => p.toLowerCase());
  const out = args.filter((a) => !a.name).map((a) => a.value);
  for (const a of named) {
    const i = names.indexOf(a.name.toLowerCase());
    if (i < 0) throw err(448 in {} ? 448 : 5, `named argument "${a.name}" not found`);
    while (out.length < i) out.push(MISSING);
    out[i] = a.value;
  }
  return out;
}
const hostArgs = (list) => {
  // trailing missing arguments are dropped so the host sees undefined (its default)
  const a = list.map((v) => (v === MISSING ? undefined : v));
  while (a.length && a[a.length - 1] === undefined) a.pop();
  return a;
};

export class BasicVM {
  constructor({ modules = [], root = {}, host = {}, constants = {}, maxDepth = 400 } = {}) {
    this.host = host;
    this.root = root;
    this.constants = { ...VB_CONSTANTS };
    for (const [k, v] of Object.entries(constants)) this.constants[k.toLowerCase()] = v;
    this.modules = new Map();
    this.globals = new Map();     // Public variables / constants of every module
    this.maxDepth = maxDepth;
    this.depth = 0;
    this.errObj = makeErrObject();
    this.debugObj = { Print: (...a) => this.host.print?.(a.map((x) => toStr(x)).join(' ')), Assert: (c) => { if (!toBool(c)) throw new StopSignal(this.curLine); }, __typeName: 'Debug' };
    this.debugObj.Print.params = [];
    this.curLine = 0;
    this.curModule = '';
    this.frames = [];
    this.stopped = false;
    this.types = new Map();       // user-defined Types (name → declaration)
    this.instances = [];          // class objects not terminated yet (Class_Terminate at the end of the run)
    for (const m of modules) this.addModule(m.name, m.source, m.kind);
  }

  addModule(name, source, kind = 'standard') {
    let ast;
    try { ast = parseModule(source, name); } catch (e) {
      if (e instanceof BasicSyntaxError) { e.message = `Compile error: ${e.message}`; throw e; }
      throw e;
    }
    const mod = { name, ast, vars: new Map(), procs: new Map(), props: new Map(), consts: new Map(), explicit: ast.explicit, compareText: ast.compareText, base: ast.base, initialized: false, isClass: kind === 'class' };
    for (const p of ast.procs) {
      const k = p.name.toLowerCase();
      p.module = mod;
      p.labels = labelsOf(p.body);
      if (p.kind === 'get' || p.kind === 'let' || p.kind === 'set') {
        const pr = mod.props.get(k) || {};
        if (pr[p.kind] || mod.procs.has(k)) throw new BasicSyntaxError(`Compile error: Ambiguous name detected: ${p.name}`, p.line, name);
        pr[p.kind] = p;
        mod.props.set(k, pr);
        continue;
      }
      if (mod.procs.has(k) || mod.props.has(k)) throw new BasicSyntaxError(`Compile error: Ambiguous name detected: ${p.name}`, p.line, name);
      mod.procs.set(k, p);
    }
    for (const t of ast.types) this.types.set(t.name.toLowerCase(), t);
    this.modules.set(name.toLowerCase(), mod);
    return mod;
  }

  /** Module-level declarations (Dim / Const / Enum) run once, before the first call. */
  async initModules() {
    for (const mod of this.modules.values()) {
      if (mod.initialized) continue;
      mod.initialized = true;
      const frame = this.newFrame(mod, null);
      for (const en of mod.ast.enums) {
        let next = 0;
        for (const it of en.items) {
          const v = it.expr ? toNum(await this.eval(it.expr, frame)) : next;
          next = v + 1;
          const slot = { v, type: 'long', konst: true };
          (en.scope === 'global' ? this.globals : mod.consts).set(it.name.toLowerCase(), slot);
        }
      }
      for (const d of mod.ast.decls) {
        if (mod.isClass && d.k !== 'const') continue;   // a class's variables belong to each object
        if (d.k === 'const') for (const it of d.items) (d.scope === 'global' ? this.globals : mod.consts).set(it.name.toLowerCase(), { v: await this.eval(it.expr, frame), konst: true });
        else for (const v of d.vars) (d.scope === 'global' ? this.globals : mod.vars).set(v.name.toLowerCase(), await this.makeSlot(v, frame));
      }
    }
  }

  /** Every runnable macro: public Subs without required parameters. */
  macros() {
    const out = [];
    for (const m of this.modules.values()) if (!m.isClass) for (const p of m.procs.values()) if (p.kind === 'sub' && !p.isPrivate && p.params.every((x) => x.optional || x.paramArray)) out.push(`${m.name}.${p.name}`);
    return out;
  }

  findProc(name) {
    const parts = String(name).split('.');
    if (parts.length >= 2) {
      const m = this.modules.get(parts[0].toLowerCase());
      if (m && !m.isClass) return m.procs.get(parts.slice(1).join('.').toLowerCase()) || null;
    }
    const k = parts[parts.length - 1].toLowerCase();
    for (const m of this.modules.values()) { if (m.isClass) continue; const p = m.procs.get(k); if (p) return p; }
    return null;
  }
  /** Property Get / Let / Set of a standard module (or of the class of `inst`). */
  findProp(name, inst = null) {
    const k = String(name).toLowerCase();
    if (inst) return inst.__cls.props.get(k) || null;
    for (const m of this.modules.values()) { if (m.isClass) continue; const p = m.props.get(k); if (p) return p; }
    return null;
  }

  /** Runs a macro by name ('Module.Sub' or 'Sub'). Resolves the return value; throws BasicError with .line / .module. */
  async run(name, args = []) {
    await this.initModules();
    const p = this.findProc(name);
    if (!p) throw Object.assign(new BasicError(35, `Sub or Function not defined: ${name}`), { line: 0, module: '' });
    try {
      return await this.callProc(p, args.map((v) => ({ value: v })), null);
    } catch (e) {
      if (e instanceof EndSignal) return undefined;
      throw this.decorate(e);
    } finally {
      // objects still alive at the end of the macro: Class_Terminate (newest first)
      if (!this.stopped) for (const o of this.instances.splice(0).reverse()) await this.terminate(o).catch(() => {});
    }
  }

  decorate(e) {
    if (e instanceof ExitSignal) return Object.assign(new BasicError(5, 'Exit outside a block'), { line: this.curLine, module: this.curModule });
    if (e instanceof GotoSignal) return Object.assign(new BasicError(5, `Label not defined: ${e.label}`), { line: e.line || this.curLine, module: this.curModule });
    if (e instanceof ResumeSignal) return Object.assign(new BasicError(20, 'Resume without error'), { line: this.curLine, module: this.curModule });
    if (e instanceof BasicError || e instanceof BasicSyntaxError) { e.line ||= this.curLine; e.module ||= this.curModule; return e; }
    if (e instanceof StopSignal || e instanceof EndSignal) return e;
    if (e?.abort) return e;
    const v = new BasicError(e?.basicNumber || 1004, String(e?.message || e));
    v.line = this.curLine; v.module = this.curModule;
    return v;
  }

  newFrame(mod, proc, inst = null) { return { mod, proc, inst, vars: new Map(), onError: null, handler: null, inHandler: false, withStack: [], line: 0, depth: this.depth, gosub: 0 }; }

  /** The empty value of a declared type: a user-defined Type gets its fields. */
  emptyOf(type) {
    const t = type && this.types.get(String(type).toLowerCase());
    return t ? this.newUdt(t) : defaultFor(type);
  }
  newUdt(def) {
    const u = new Udt(def);
    for (const m of def.members) {
      if (m.dims && m.dims !== 'dynamic') {
        const dims = m.dims.map(([lo, hi]) => [lo ? Math.round(toNum(lo.v ?? 0)) : 0, Math.round(toNum(hi.v ?? 0))]);
        u.__f.set(m.name.toLowerCase(), { v: new VArr(dims, () => this.emptyOf(m.type)), type: m.type, array: true, name: m.name });
      } else if (m.dims === 'dynamic') u.__f.set(m.name.toLowerCase(), { v: new VArr([]), type: m.type, array: true, dynamic: true, name: m.name });
      else u.__f.set(m.name.toLowerCase(), { v: this.emptyOf(m.type), type: m.type, name: m.name });
    }
    return u;
  }
  /** Value semantics of Types (and arrays holding them). */
  copyValue(v) {
    if (v instanceof Udt) {
      const c = new Udt(v.__udt);
      for (const [k, s] of v.__f) c.__f.set(k, { ...s, v: this.copyValue(s.v) });
      return c;
    }
    if (v instanceof VArr) { const c = copyArr(v); c.data = c.data.map((x) => (x instanceof Udt ? this.copyValue(x) : x)); return c; }
    return v;
  }

  /** New MyClass: its variables, then Class_Initialize. */
  async newInstance(cls) {
    await this.initModules();
    const o = new ObjInst(cls);
    const frame = this.newFrame(cls, null, o);
    for (const d of cls.ast.decls) if (d.k !== 'const') for (const v of d.vars) o.__vars.set(v.name.toLowerCase(), await this.makeSlot(v, frame));
    this.instances.push(o);
    const init = cls.procs.get('class_initialize');
    if (init) await this.callProc(init, [], frame, o);
    return o;
  }
  async terminate(o) {
    if (!o?.__alive) return;
    o.__alive = false;
    const i = this.instances.indexOf(o);
    if (i >= 0) this.instances.splice(i, 1);
    const t = o.__cls.procs.get('class_terminate');
    if (t) await this.callProc(t, [], null, o);
  }

  async makeSlot(v, frame) {
    if (v.dims && v.dims !== 'dynamic') {
      const dims = [];
      for (const [lo, hi] of v.dims) dims.push([lo ? Math.round(toNum(await this.eval(lo, frame))) : frame.mod.base, Math.round(toNum(await this.eval(hi, frame)))]);
      const t = v.type;
      return { v: new VArr(dims, () => this.emptyOf(t)), type: t, array: true, lazyNew: v.isNew ? t : null };
    }
    if (v.dims === 'dynamic') return { v: new VArr([]), type: v.type, array: true, dynamic: true };
    // Dim x As New C: created on first use (as BASIC does)
    return { v: v.isNew ? NOTHING : this.emptyOf(v.type), type: v.type, lazyNew: v.isNew ? v.type : null };
  }

  newObject(cls) {
    const c = String(cls || '').toLowerCase();
    if (c === 'collection' || c === 'basic.collection') return new Collection();
    if (c === 'dictionary' || c === 'scripting.dictionary') return new Dictionary();
    if (c === 'regexp' || c === 'vbscript.regexp') return new RegExpObj();
    const klass = this.modules.get(c);
    if (klass?.isClass) return this.newInstance(klass);
    throw err(429, `New ${cls} is not available in macros (Collection, Scripting.Dictionary, VBScript.RegExp or a class module of this presentation)`);
  }

  // ───────────── procedures ─────────────
  async callProc(p, args, callerFrame, inst = null) {
    if (this.stopped) throw new EndSignal();
    if (this.depth >= this.maxDepth) throw err(28 in {} ? 28 : 7, 'Out of stack space');
    if (p.module.isClass && !inst) throw err(91, `${p.name} needs an object of class ${p.module.name}`);
    const frame = this.newFrame(p.module, p, inst);
    // parameters
    const positional = args.filter((a) => !a.name);
    const named = args.filter((a) => a.name);
    const plist = p.params;
    const regular = plist.filter((x) => !x.paramArray);
    if (positional.length > regular.length && !plist.some((x) => x.paramArray)) throw err(450, `${p.name} takes ${regular.length} argument(s)`);
    for (let i = 0; i < plist.length; i++) {
      const prm = plist[i];
      if (prm.paramArray) { frame.vars.set(prm.name.toLowerCase(), { v: VArr.from(positional.slice(i).map((a) => (a.slot ? a.slot.v : a.value)), 0), type: null }); break; }
      let a = positional[i];
      const nm = named.find((x) => x.name.toLowerCase() === prm.name.toLowerCase());
      if (nm) a = nm;
      const missing = !a || (a.value === MISSING && !a.slot);
      if (missing) {
        if (!prm.optional) throw err(449, `${p.name}: ${prm.name}`);
        frame.vars.set(prm.name.toLowerCase(), { v: prm.def ? coerce(await this.eval(prm.def, frame), prm.type) : (prm.type && prm.type !== 'variant' ? defaultFor(prm.type) : MISSING), type: prm.type });
        continue;
      }
      if (!prm.byval && a.slot) frame.vars.set(prm.name.toLowerCase(), a.slot);   // ByRef: the caller's variable itself
      else {
        let v = a.slot ? a.slot.v : a.value;
        if ((v instanceof VArr || v instanceof Udt) && prm.byval) v = this.copyValue(v);
        frame.vars.set(prm.name.toLowerCase(), { v: prm.type && !prm.isArray ? coerce(v, prm.type) : v, type: prm.isArray ? null : prm.type });
      }
    }
    if (p.kind === 'function' || p.kind === 'get') frame.vars.set(p.name.toLowerCase(), { v: this.emptyOf(p.retType), type: p.retType, isReturn: true });
    this.depth++;
    this.frames.push(frame);
    try {
      await this.execBody(p.body, frame);
    } catch (e) {
      if (!(e instanceof ExitSignal && (e.what === 'sub' || e.what === 'function' || e.what === 'property'))) throw e;
    } finally {
      this.depth--;
      this.frames.pop();
      if (frame.onError) this.errObj.Clear();
    }
    return p.kind === 'function' || p.kind === 'get' ? frame.vars.get(p.name.toLowerCase()).v : undefined;
  }

  /** Calls a property procedure: get(args) or let / set(args…, value). */
  async callProp(pr, kind, args, frame, inst, value) {
    const proc = pr[kind];
    if (!proc) throw err(kind === 'get' ? 451 in {} ? 451 : 438 : 450, `Property ${kind === 'get' ? 'Get' : kind === 'let' ? 'Let' : 'Set'} is not defined`);
    const list = kind === 'get' ? args : [...args, { value }];
    return this.callProc(proc, list, frame, inst);
  }

  /** The top-level body of a procedure: GoTo jumps to labels at this level (or in the block holding them). */
  async execBody(body, frame, start = 0) {
    for (;;) {
      try {
        await this.execBlock(body, frame, start);
        return;
      } catch (e) {
        if (e instanceof GotoSignal) {
          const i = body.findIndex((s) => s.k === 'label' && s.name === e.label);
          if (i < 0) { const x = new BasicSyntaxError(`Compile error: Label not defined: ${e.label}`, e.line, frame.mod.name); throw x; }
          start = i + 1;
          continue;
        }
        throw e;
      }
    }
  }

  async execBlock(stmts, frame, start = 0) {
    for (let i = start; i < stmts.length; i++) {
      const s = stmts[i];
      if (this.stopped) throw new EndSignal();
      if (s.k === 'label') continue;
      frame.line = s.line;
      this.curLine = s.line;
      this.curModule = frame.mod.name;
      if (this.host.hook) await this.host.hook(s, frame, this);
      try {
        await this.exec(s, frame);
      } catch (e) {
        if (e instanceof GotoSignal) {
          this.host.tick?.();
          const j = stmts.findIndex((x) => x.k === 'label' && x.name === e.label);
          if (j >= 0) { i = j; continue; }
          throw e;
        }
        if (e instanceof ExitSignal || e instanceof EndSignal || e instanceof ResumeSignal || e instanceof StopSignal || e instanceof ReturnSignal) throw e;
        if (e?.abort) throw e;   // time limit / Stop from the editor: On Error cannot catch it
        if (e instanceof BasicSyntaxError) throw e;
        const ve = e instanceof BasicError ? e : Object.assign(new BasicError(e?.basicNumber || 1004, String(e?.message || e)), {});
        ve.line ||= s.line;
        ve.module ||= frame.mod.name;
        const owner = frame;
        if (owner.onError === 'next' && !owner.inHandler) { this.setErr(ve); continue; }
        if (owner.onError === 'goto' && !owner.inHandler) {
          this.setErr(ve);
          owner.inHandler = true;
          try {
            await this.runHandler(owner);
            throw new ExitSignal(owner.proc?.kind || 'sub');   // the handler ran to End Sub
          } catch (r) {
            if (r instanceof ResumeSignal) {
              owner.inHandler = false;
              if (r.mode === 'next') { this.errObj.Clear(); continue; }
              if (r.mode === 'retry') { this.errObj.Clear(); i--; continue; }
              this.errObj.Clear();
              throw new GotoSignal(r.label, s.line);
            }
            throw r;
          }
        }
        throw ve;
      }
    }
  }

  async runHandler(frame) {
    const body = frame.proc.body;
    const i = body.findIndex((s) => s.k === 'label' && s.name === frame.handler);
    if (i < 0) throw new BasicSyntaxError(`Compile error: Label not defined: ${frame.handler}`, frame.line, frame.mod.name);
    await this.execBody(body, frame, i + 1);
  }

  setErr(e) {
    this.errObj.Number = e.number || 1004;
    this.errObj.Description = e.description || e.message || '';
    this.errObj.Source = e.module || '';
    this.errObj.Line = e.line || 0;
  }

  // ───────────── statements ─────────────
  async exec(s, frame) {
    switch (s.k) {
      case 'dim': {
        for (const v of s.vars) {
          const key = v.name.toLowerCase();
          if (s.scopeKind === 'static') {
            const st = (frame.proc.statics ||= new Map());
            if (!st.has(key)) st.set(key, await this.makeSlot(v, frame));
            frame.vars.set(key, st.get(key));
          } else if (!frame.vars.has(key) || !frame.vars.get(key).isReturn) frame.vars.set(key, await this.makeSlot(v, frame));
        }
        return;
      }
      case 'const':
        for (const it of s.items) frame.vars.set(it.name.toLowerCase(), { v: await this.eval(it.expr, frame), konst: true });
        return;
      case 'redim': {
        for (const v of s.vars) {
          const key = v.name.toLowerCase();
          let slot = v.name.includes('.') ? await this.fieldSlot(v.name, frame) : this.lookupSlot(v.name, frame);
          if (!slot) { slot = { v: new VArr([]), type: v.type, array: true }; frame.vars.set(key, slot); }
          if (!(slot.v instanceof VArr)) { if (slot.v === undefined || slot.type === null || slot.type === 'variant') slot.v = new VArr([]); else throw err(13); }
          const dims = [];
          for (const [lo, hi] of v.dims) dims.push([lo ? Math.round(toNum(await this.eval(lo, frame))) : frame.mod.base, Math.round(toNum(await this.eval(hi, frame)))]);
          const t = v.type || slot.type;
          slot.v.fill = () => this.emptyOf(t);
          slot.v.redim(dims, s.preserve);
          if (!s.preserve) for (let i = 0; i < slot.v.data.length; i++) slot.v.data[i] = this.emptyOf(t);
        }
        return;
      }
      case 'erase':
        for (const n of s.names) {
          const slot = this.lookupSlot(n, frame);
          if (slot?.v instanceof VArr) { if (slot.dynamic) slot.v = new VArr([]); else for (let i = 0; i < slot.v.data.length; i++) slot.v.data[i] = this.emptyOf(slot.type); }
        }
        return;
      case 'assign': return this.assign(s.target, await this.eval(s.expr, frame), frame, s.set);
      case 'callst': return this.callStatement(s, frame);
      case 'if': {
        for (const arm of s.arms) if (toBool(await this.value(arm.cond, frame))) return this.execBlock(arm.body, frame);
        if (s.other) return this.execBlock(s.other, frame);
        return;
      }
      case 'for': return this.execFor(s, frame);
      case 'foreach': return this.execForEach(s, frame);
      case 'do': {
        for (;;) {
          if (s.pre && toBool(await this.value(s.pre.cond, frame)) === s.pre.until) break;
          try { await this.execBlock(s.body, frame); } catch (e) { if (e instanceof ExitSignal && e.what === 'do') break; throw e; }
          if (s.post && toBool(await this.value(s.post.cond, frame)) === s.post.until) break;
          if (this.stopped) throw new EndSignal();
          this.host.tick?.();
        }
        return;
      }
      case 'select': {
        const v = await this.value(s.e, frame);
        for (const c of s.cases) {
          for (const t of c.tests) {
            let hit;
            if (t.k === 'val') hit = this.compare(v, await this.value(t.e, frame), frame) === 0;
            else if (t.k === 'range') hit = this.compare(v, await this.value(t.a, frame), frame) >= 0 && this.compare(v, await this.value(t.b, frame), frame) <= 0;
            else hit = cmpOp(t.op, this.compare(v, await this.value(t.e, frame), frame));
            if (hit) return this.execBlock(c.body, frame);
          }
        }
        if (s.other) return this.execBlock(s.other, frame);
        return;
      }
      case 'with': {
        const o = await this.eval(s.obj, frame);
        frame.withStack.push(o);
        try { await this.execBlock(s.body, frame); } finally { frame.withStack.pop(); }
        return;
      }
      case 'exit': throw new ExitSignal(s.what);
      case 'onerror':
        if (s.mode === 'next') { frame.onError = 'next'; frame.handler = null; }
        else if (s.mode === 'goto') { frame.onError = 'goto'; frame.handler = s.label; }
        else { frame.onError = null; frame.handler = null; }
        this.errObj.Clear();
        return;
      case 'goto': throw new GotoSignal(s.label, s.line);
      case 'resume':
        if (!frame.inHandler) throw err(20 in {} ? 20 : 5, 'Resume without error');
        throw new ResumeSignal(s.mode, s.label);
      case 'print': {
        let out = '';
        for (const it of s.items) {
          if (it.sep === ',') out += '\t';
          else if (it.e) {
            const v = await this.value(it.e, frame).catch((e) => { if (e instanceof BasicError && e.number === 94) return 'Null'; throw e; });
            // Print puts numbers between a sign position and a trailing space, as BASIC does
            out += typeof v === 'number' ? `${v >= 0 ? ' ' : ''}${toStr(v)} ` : toStr(isObj(v) && v !== NOTHING ? defaultValue(v) : v);
          }
        }
        const last = s.items[s.items.length - 1];
        this.host.print?.(out, !(last && last.sep));
        return;
      }
      case 'gosub': {
        const body = frame.proc?.body || [];
        const i = body.findIndex((x) => x.k === 'label' && x.name === s.label);
        if (i < 0) throw new BasicSyntaxError(`Compile error: Label not defined: ${s.label}`, s.line, frame.mod.name);
        frame.gosub++;
        try { await this.execBody(body, frame, i + 1); } catch (e) { if (!(e instanceof ReturnSignal)) throw e; } finally { frame.gosub--; }
        return;
      }
      case 'return':
        if (!frame.gosub) throw err(3 in {} ? 3 : 5, 'Return without GoSub');
        throw new ReturnSignal();
      case 'lset': {
        const cur = await this.eval(s.target, frame);
        const val = await this.eval(s.expr, frame);
        if (cur instanceof Udt || val instanceof Udt) throw err(13, 'LSet between Types is not supported');
        const len = toStr(cur).length, t = toStr(val);
        return this.assign(s.target, t.length >= len ? t.slice(0, len) : (s.right ? t.padStart(len) : t.padEnd(len)), frame, false);
      }
      case 'end': this.stopped = true; throw new EndSignal();
      case 'stop': throw new StopSignal(s.line);
      case 'nop': case 'label': return;
      default: throw new BasicSyntaxError(`Statement '${s.k}' is not supported`, s.line, frame.mod.name);
    }
  }

  async execFor(s, frame) {
    const from = await this.value(s.from, frame);
    const to = toNum(await this.value(s.to, frame));
    const step = s.step ? toNum(await this.value(s.step, frame)) : 1;
    await this.assign(s.v, from, frame, false);
    for (;;) {
      const cur = toNum(await this.value(s.v, frame));
      if (step >= 0 ? cur > to : cur < to) break;
      try { await this.execBlock(s.body, frame); } catch (e) { if (e instanceof ExitSignal && e.what === 'for') return; throw e; }
      if (this.stopped) throw new EndSignal();
      this.host.tick?.();
      await this.assign(s.v, toNum(await this.value(s.v, frame)) + step, frame, false);
    }
  }

  async execForEach(s, frame) {
    const c = await this.eval(s.coll, frame);
    let items;
    if (c instanceof VArr) items = c.data.slice();
    else if (c === NOTHING) throw err(91);
    else if (isObj(c) && typeof c.__items === 'function') items = c.__items();
    else if (isObj(c) && 'Count' in c && typeof c.Item === 'function') { items = []; for (let i = 1; i <= toNum(c.Count); i++) items.push(c.Item(i)); }
    else throw err(451 in {} ? 451 : 13, 'For Each needs an array or a collection');
    for (const it of items) {
      await this.assign(s.v, it, frame, isObj(it));
      try { await this.execBlock(s.body, frame); } catch (e) { if (e instanceof ExitSignal && e.what === 'for') return; throw e; }
      if (this.stopped) throw new EndSignal();
      this.host.tick?.();
    }
  }

  async callStatement(s, frame) {
    const t = s.target;
    // "Foo a, b" / "obj.Method a, b" / "Call Foo(a, b)" / "Foo(a)" / "Foo"
    if (s.args) {
      const args = s.args;
      if (t.k === 'id') return this.callNamed(t.name, args, frame, t, true);
      if (t.k === 'mem') { const base = await this.memBase(t, frame); return this.invokeMember(base, t.name, args, frame, true); }
      if (t.k === 'call') { const v = await this.eval(t, frame); return this.indexValue(v, args, frame); }
      throw err(5);
    }
    if (t.k === 'id') return this.callNamed(t.name, [], frame, t, true);
    if (t.k === 'mem') { const base = await this.memBase(t, frame); return this.invokeMember(base, t.name, [], frame, true); }
    if (t.k === 'call' && t.fn.k === 'id') return this.callNamed(t.fn.name, t.args, frame, t.fn, true);
    if (t.k === 'call' && t.fn.k === 'mem') { const base = await this.memBase(t.fn, frame); return this.invokeMember(base, t.fn.name, t.args, frame, true); }
    if (t.k === 'call') return this.eval(t, frame);
    return this.eval(t, frame);
  }

  // ───────────── variables ─────────────
  lookupSlot(name, frame) {
    const k = name.toLowerCase();
    if (frame?.vars.has(k)) return frame.vars.get(k);
    if (frame?.inst?.__vars.has(k)) return frame.inst.__vars.get(k);
    if (frame?.mod.vars.has(k)) return frame.mod.vars.get(k);
    if (frame?.mod.consts.has(k)) return frame.mod.consts.get(k);
    if (this.globals.has(k)) return this.globals.get(k);
    return null;
  }

  async assign(target, value, frame, isSet) {
    if (isSet && !(isObj(value) || value === NOTHING || value instanceof VArr)) throw err(424, 'Set needs an object');
    if (value instanceof Udt) value = this.copyValue(value);
    if (!isSet && isObj(value) && !(value instanceof VArr) && !(value instanceof Udt) && value !== NOTHING && target.k === 'id') {
      // Let of an object to a plain variable: its default value (TextRange → Text)
      const slot0 = this.lookupSlot(target.name, frame);
      if (!slot0 || !slot0.type || slot0.type !== 'object') value = defaultValue(value);
    }
    if (target.k === 'paren') return this.assign(target.e, value, frame, isSet);
    if (target.k === 'id') {
      let slot = this.lookupSlot(target.name, frame);
      if (!slot) {
        const k = target.name.toLowerCase();
        // Property Let / Set (of the object's class, or of a standard module)
        const pr = (frame.inst && this.findProp(k, frame.inst)) || this.findProp(k);
        if (pr && frame.proc?.name.toLowerCase() !== k) return this.callProp(pr, isSet ? 'set' : 'let', [], frame, pr === this.findProp(k, frame.inst) ? frame.inst : null, value);
        if (this.findProc(target.name) && frame.proc?.name.toLowerCase() !== k) throw new BasicSyntaxError(`Compile error: Expected Function or variable (${target.name} is a procedure)`, target.line, frame.mod.name);
        if (memberKey(this.root, target.name)) { const key = memberKey(this.root, target.name); this.root[key] = value; return; }
        if (frame.mod.explicit) throw new BasicSyntaxError(`Compile error: Variable not defined: ${target.name}`, target.line, frame.mod.name);
        slot = { v: undefined, type: null };
        frame.vars.set(k, slot);
      }
      if (slot.konst) throw new BasicSyntaxError(`Compile error: Assignment to constant not permitted: ${target.name}`, target.line, frame.mod.name);
      if (slot.array && !(value instanceof VArr) && !slot.dynamic) throw err(13, 'cannot assign to an array');
      const old = slot.v;
      slot.v = value instanceof VArr ? this.copyValue(value) : (slot.type && !isSet && !(value instanceof Udt) ? coerce(value, slot.type) : value);
      // Set x = Nothing on the last reference ends the object (Class_Terminate)
      if (isSet && old instanceof ObjInst && old !== value && !this.isReachable(old)) await this.terminate(old);
      return;
    }
    if (target.k === 'mem') {
      const base = await this.memBase(target, frame);
      return this.setMember(base, target.name, value, isSet, frame);
    }
    if (target.k === 'call') {
      // Mid(s, start[, length]) = text
      if (target.fn.k === 'id' && /^mid\$?$/i.test(target.fn.name) && !this.lookupSlot(target.fn.name, frame)) return this.midStatement(target, value, frame);
      // obj.Prop(i) = v (Property Let with arguments)
      if (target.fn.k === 'mem') {
        const base0 = await this.memBase(target.fn, frame);
        if (base0 instanceof ObjInst && this.findProp(target.fn.name, base0)) {
          const args0 = await this.evalArgs(target.args, frame);
          return this.callProp(this.findProp(target.fn.name, base0), isSet ? 'set' : 'let', args0, frame, base0, value);
        }
      }
      // arr(i) = v · dict(k) = v · obj.Prop(i) = v
      const args = await this.evalArgs(target.args, frame);
      if (target.fn.k === 'id') {
        const pr = !this.lookupSlot(target.fn.name, frame) && ((frame.inst && this.findProp(target.fn.name, frame.inst)) || this.findProp(target.fn.name));
        if (pr) return this.callProp(pr, isSet ? 'set' : 'let', args, frame, frame.inst && this.findProp(target.fn.name, frame.inst) ? frame.inst : null, value);
        const slot = this.lookupSlot(target.fn.name, frame);
        if (slot) {
          if (slot.v instanceof VArr) { const t = slot.type; slot.v.set(args.map((a) => a.value), t && t !== 'variant' && !isSet && !(value instanceof Udt) && !this.types.has(t) ? coerce(value, t) : value); return; }
          if (isObj(slot.v)) return this.setIndexed(slot.v, args, value);
        }
        throw err(9);
      }
      const base = await this.eval(target.fn, frame);
      if (base instanceof VArr) { base.set(args.map((a) => a.value), value); return; }
      if (isObj(base)) return this.setIndexed(base, args, value);
      throw err(9);
    }
    if (target.k === 'bang') { const base = target.obj ? await this.eval(target.obj, frame) : this.withTop(frame); return this.setIndexed(base, [{ value: target.name }], value); }
    throw err(424);
  }

  setIndexed(obj, args, value) {
    if (typeof obj.__setItem === 'function') return obj.__setItem(args.map((a) => a.value), value);
    const k = obj.__default && memberKey(obj, obj.__default);
    if (k && typeof obj[k] === 'function') {
      const r = obj[k](...hostArgs(args.map((a) => a.value)));
      if (isObj(r) && r.__default) return this.setMember(r, r.__default, value);
    }
    throw err(438);
  }

  /** Mid(var, start[, length]) = text — replaces characters inside the variable. */
  async midStatement(target, value, frame) {
    const [v, st, ln] = target.args;
    if (!v?.v || !st?.v) throw err(449, 'Mid');
    const cur = toStr(await this.eval(v.v, frame));
    const start = Math.round(toNum(await this.eval(st.v, frame)));
    if (start < 1 || start > cur.length) throw err(5, 'Mid start');
    const text = toStr(value);
    const n = Math.min(ln?.v ? Math.round(toNum(await this.eval(ln.v, frame))) : text.length, text.length, cur.length - start + 1);
    return this.assign(v.v, cur.slice(0, start - 1) + text.slice(0, n) + cur.slice(start - 1 + n), frame, false);
  }

  setMember(obj, name, value, isSet = false, frame = null) {
    if (obj === NOTHING || obj === undefined || obj === null) throw err(91);
    if (obj instanceof Udt) {
      const f = obj.__f.get(name.toLowerCase());
      if (!f) throw err(438, `${obj.__typeName}.${name}`);
      if (f.array && !(value instanceof VArr)) throw err(13);
      f.v = value instanceof VArr || value instanceof Udt ? this.copyValue(value) : (f.type && !isSet && !this.types.has(f.type) ? coerce(value, f.type) : value);
      return;
    }
    if (obj instanceof ObjInst) {
      const pr = this.findProp(name, obj);
      if (pr) return this.callProp(pr, isSet && pr.set ? 'set' : pr.let ? 'let' : 'set', [], frame, obj, value);
      const slot = obj.__vars.get(name.toLowerCase());
      if (!slot || !this.isPublicVar(obj.__cls, name)) throw err(438, `${obj.__typeName}.${name}`);
      slot.v = value instanceof VArr || value instanceof Udt ? this.copyValue(value) : (slot.type && !isSet ? coerce(value, slot.type) : value);
      return;
    }
    if (!isObj(obj)) throw err(424);
    const key = memberKey(obj, name);
    if (!key) throw err(438, name);
    if (isMethod(obj, key) && !hasSetter(obj, key)) {
      // a property-like method with a default member (Shape.Fill = …) is not settable
      throw err(450, name);
    }
    try { obj[key] = value === MISSING ? undefined : value; } catch (e) { throw this.hostError(e, name); }
  }

  hostError(e, name) {
    if (e instanceof BasicError) return e;
    const m = String(e?.message || e);
    const v = new BasicError(e?.basicNumber || (e instanceof TypeError ? 438 : 1004), m.toLowerCase().includes(String(name).toLowerCase()) ? m : `${name}: ${m}`);
    return v;
  }

  withTop(frame) {
    if (!frame.withStack.length) throw err(91, 'no With block');
    return frame.withStack[frame.withStack.length - 1];
  }

  async memBase(node, frame) {
    const base = node.obj ? await this.eval(node.obj, frame) : this.withTop(frame);
    if (base === NOTHING || base === undefined) throw err(91, node.name);
    return base;
  }

  /** The slot of a Type field path ('b.Tags') for ReDim. */
  async fieldSlot(path, frame) {
    const parts = path.split('.');
    let cur = this.lookupSlot(parts[0], frame)?.v;
    for (let i = 1; i < parts.length; i++) {
      if (!(cur instanceof Udt)) throw err(424, path);
      const f = cur.__f.get(parts[i].toLowerCase());
      if (!f) throw err(438, path);
      if (i === parts.length - 1) return f;
      cur = f.v;
    }
    throw err(424, path);
  }

  /** Is the object still held anywhere (variables, objects, collections, arrays, Types)? */
  isReachable(o) {
    const seen = new Set();
    const visit = (v) => {
      if (v === o) return true;
      if (!v || typeof v !== 'object' || seen.has(v)) return false;
      seen.add(v);
      if (v instanceof VArr) return v.data.some(visit);
      if (v instanceof Udt) return [...v.__f.values()].some((f) => visit(f.v));
      if (v instanceof ObjInst) return [...v.__vars.values()].some((f) => visit(f.v));
      if (v instanceof Collection) return v.items.some((x) => visit(x.v));
      if (v instanceof Dictionary) return [...v.map.values()].some((x) => visit(x.v) || visit(x.key));
      return false;
    };
    const slots = [...this.globals.values()];
    for (const m of this.modules.values()) slots.push(...m.vars.values());
    for (const f of this.frames) slots.push(...f.vars.values());
    for (const i of this.instances) if (i !== o) slots.push(...i.__vars.values());
    return slots.some((sl) => visit(sl.v));
  }

  isPublicVar(cls, name) {
    const k = name.toLowerCase();
    return cls.ast.decls.some((d) => d.k !== 'const' && d.scope === 'global' && d.vars.some((v) => v.name.toLowerCase() === k));
  }

  // ───────────── expressions ─────────────
  /** A value (objects collapse to their default member only where a scalar is needed by the caller). */
  async value(node, frame) { return this.eval(node, frame); }

  async evalArgs(args, frame) {
    const out = [];
    for (const a of args || []) {
      if (!a.v) { out.push({ value: MISSING, name: a.name }); continue; }
      // ByRef candidates: plain variables
      if (a.v.k === 'id' && !a.byval) {
        const slot = this.lookupSlot(a.v.name, frame);
        if (slot && !slot.konst) { out.push({ value: slot.v, slot, name: a.name }); continue; }
      }
      out.push({ value: await this.eval(a.v, frame), name: a.name });
    }
    return out;
  }

  async eval(n, frame) {
    switch (n.k) {
      case 'lit': return n.v;
      case 'date': { const d = toDate(n.v); return d; }
      case 'nothing': return NOTHING;
      case 'empty': return undefined;
      case 'null': return null;
      case 'paren': return this.eval(n.e, frame);
      case 'id': return this.readName(n, frame);
      case 'mem': {
        const base = await this.memBase(n, frame);
        return this.invokeMember(base, n.name, [], frame, false);
      }
      case 'bang': {
        const base = n.obj ? await this.eval(n.obj, frame) : this.withTop(frame);
        return this.indexValue(base, [{ v: { k: 'lit', v: n.name } }], frame);
      }
      case 'call': {
        if (n.fn.k === 'id') return this.callNamed(n.fn.name, n.args, frame, n.fn, false);
        if (n.fn.k === 'mem') {
          const base = await this.memBase(n.fn, frame);
          return this.invokeMember(base, n.fn.name, n.args, frame, false);
        }
        const v = await this.eval(n.fn, frame);
        return this.indexValue(v, n.args, frame);
      }
      case 'new': return await this.newObject(n.cls);
      case 'typeof': {
        const v = await this.eval(n.a, frame);
        const c = n.cls.toLowerCase();
        if (v === NOTHING) return false;
        const tn = String(v?.__typeName || v?.constructor?.name || '').toLowerCase();
        return c === 'object' ? isObj(v) : tn === c || tn === c.split('.').pop();
      }
      case 'un': {
        const a = await this.eval(n.a, frame);
        if (n.op === '-') { if (a === null) return null; if (a instanceof Date) return oaToDate(-dateToOa(a)); return -toNum(a); }
        if (n.op === 'not') { if (a === null) return null; if (typeof a === 'boolean') return !a; const v = isObj(a) ? defaultValue(a) : a; if (typeof v === 'boolean') return !v; return ~Math.trunc(bankRound(toNum(v))); }
        throw err(5);
      }
      case 'bin': return this.binary(n, frame);
      default: throw new BasicSyntaxError(`Unexpected expression '${n.k}'`, n.line, frame.mod.name);
    }
  }

  async readName(n, frame) {
    const name = n.name;
    const k = name.toLowerCase();
    const slot = this.lookupSlot(name, frame);
    if (slot) {
      if (slot.lazyNew && slot.v === NOTHING && !slot.array) slot.v = await this.newObject(slot.lazyNew);
      return slot.v;
    }
    if (k === 'me') { if (!frame.inst) throw new BasicSyntaxError("Compile error: Invalid use of Me keyword (only in a class module)", n.line, frame.mod.name); return frame.inst; }
    if (frame.inst) {
      const cp = frame.inst.__cls.procs.get(k);
      if (cp) return this.callProc(cp, [], frame, frame.inst);
      const pr = this.findProp(k, frame.inst);
      if (pr?.get) return this.callProp(pr, 'get', [], frame, frame.inst);
    }
    const spr = this.findProp(k);
    if (spr?.get) return this.callProp(spr, 'get', [], frame, null);
    if (k === 'err') return this.errObj;
    if (k === 'debug') return this.debugObj;
    const p = this.findProc(name);
    if (p) { if (p.kind === 'sub') throw new BasicSyntaxError(`Compile error: Expected Function or variable (${name} is a Sub)`, n.line, frame.mod.name); return this.callProc(p, [], frame); }
    const mod = this.modules.get(k);
    if (mod) return { __module: mod, __typeName: 'Module' };
    if (k in this.constants) return this.constants[k];
    if (ZERO_ARG.has(k)) return BUILTINS[k]([], this.ctx(frame));
    const rk = memberKey(this.root, name);
    if (rk) { const v = this.root[rk]; return typeof v === 'function' && isMethod(this.root, rk) ? this.callHost(this.root, rk, [], name) : v; }
    if (BUILTINS[k]) {
      if (MIN_ARGS[k]) throw err(449, name);
      return BUILTINS[k]([], this.ctx(frame));
    }
    if (frame.mod.explicit) throw new BasicSyntaxError(`Compile error: Variable not defined: ${name}`, n.line, frame.mod.name);
    // an undeclared variable is Empty (and becomes a local)
    frame.vars.set(k, { v: undefined, type: null });
    return undefined;
  }

  ctx(frame) { return { host: this.host, compareText: !!frame?.mod?.compareText, vm: this }; }

  /** Name(args): a variable (array index / default member), a procedure, a built-in or an object model global. */
  async callNamed(name, argNodes, frame, node, statement) {
    const k = name.toLowerCase();
    const slot = this.lookupSlot(name, frame);
    if (slot && !slot.isReturn) {
      if (!argNodes.length && statement) { if (isObj(slot.v) && slot.v.__default) return this.invokeMember(slot.v, slot.v.__default, [], frame, true); throw new BasicSyntaxError(`Compile error: Expected Sub, Function or Property (${name} is a variable)`, node.line, frame.mod.name); }
      return this.indexValue(slot.v, argNodes, frame);
    }
    if (frame.inst) {
      const cp = frame.inst.__cls.procs.get(k);
      if (cp) return this.callProc(cp, await this.evalArgs(argNodes, frame), frame, frame.inst);
      const pr = this.findProp(k, frame.inst);
      if (pr?.get) return this.indexValue(await this.callProp(pr, 'get', await this.evalArgs(argNodes.slice(0, Math.max(0, pr.get.params.length)), frame), frame, frame.inst), argNodes.slice(pr.get.params.length), frame);
    }
    const p = this.findProc(name);
    if (p) {
      if (!statement && p.kind === 'sub') throw new BasicSyntaxError(`Compile error: Expected Function or variable (${name} is a Sub)`, node.line, frame.mod.name);
      const args = await this.evalArgs(argNodes, frame);
      return this.callProc(p, args, frame);
    }
    const spr = this.findProp(k);
    if (spr?.get) return this.indexValue(await this.callProp(spr, 'get', await this.evalArgs(argNodes.slice(0, spr.get.params.length), frame), frame, null), argNodes.slice(spr.get.params.length), frame);
    if (slot) return this.indexValue(slot.v, argNodes, frame);
    if (k === 'err' || k === 'debug') { const o = k === 'err' ? this.errObj : this.debugObj; return argNodes.length ? this.indexValue(o, argNodes, frame) : o; }
    if (BUILTINS[k]) {
      const args = (await this.evalArgs(argNodes, frame)).map((a) => a.value);
      if (MIN_ARGS[k] && args.filter((x) => x !== MISSING).length < MIN_ARGS[k] && !(k === 'msgbox' && args.length)) throw err(449, name);
      return BUILTINS[k](args, this.ctx(frame));
    }
    const rk = memberKey(this.root, name);
    if (rk) return this.invokeMember(this.root, rk, argNodes, frame, statement);
    if (k in this.constants) return this.indexValue(this.constants[k], argNodes, frame);
    const mod = this.modules.get(k);
    if (mod) return { __module: mod };
    throw new BasicSyntaxError(`Compile error: Sub or Function not defined: ${name}`, node.line, frame.mod.name);
  }

  /** obj.name(args) — module members, host methods / properties, then indexing of the result. */
  async invokeMember(obj, name, argNodes, frame, statement) {
    if (obj === NOTHING || obj === undefined || obj === null) throw err(91, name);
    if (obj.__module) {
      const mod = obj.__module, k = name.toLowerCase();
      if (mod.procs.has(k)) return this.callProc(mod.procs.get(k), await this.evalArgs(argNodes, frame), frame);
      const slot = mod.vars.get(k) || mod.consts.get(k);
      if (slot) return this.indexValue(slot.v, argNodes, frame);
      throw err(438, name);
    }
    if (!isObj(obj)) {
      if (typeof obj === 'string' && name.toLowerCase() === 'length') return obj.length;
      throw err(424, name);
    }
    if (obj instanceof Udt) {
      const f = obj.__f.get(name.toLowerCase());
      if (!f) throw err(438, `${obj.__typeName}.${name}`);
      return this.indexValue(f.v, argNodes, frame);
    }
    if (obj instanceof ObjInst) {
      const k = name.toLowerCase();
      const cp = obj.__cls.procs.get(k);
      if (cp) {
        if (cp.isPrivate) throw err(438, `${obj.__typeName}.${name}`);
        if (!statement && cp.kind === 'sub') throw new BasicSyntaxError(`Compile error: Expected Function or variable (${name} is a Sub)`, frame.line, frame.mod.name);
        return this.callProc(cp, await this.evalArgs(argNodes, frame), frame, obj);
      }
      const pr = this.findProp(k, obj);
      if (pr?.get) {
        const n = pr.get.params.length;
        return this.indexValue(await this.callProp(pr, 'get', await this.evalArgs(argNodes.slice(0, n), frame), frame, obj), argNodes.slice(n), frame);
      }
      const slot = obj.__vars.get(k);
      if (slot && this.isPublicVar(obj.__cls, name)) {
        if (slot.lazyNew && slot.v === NOTHING) slot.v = await this.newObject(slot.lazyNew);
        return this.indexValue(slot.v, argNodes, frame);
      }
      throw err(438, `${obj.__typeName}.${name}`);
    }
    if (obj === this.errObj || obj === this.debugObj || obj instanceof Collection || obj instanceof Dictionary || obj instanceof RegExpObj || memberKey(obj, name)) {
      const key = memberKey(obj, name);
      if (!key) throw err(438, name);
      if (isMethod(obj, key)) {
        const args = await this.evalArgs(argNodes, frame);
        return this.callHost(obj, key, args.map((a) => ({ value: a.value, name: a.name })), name);
      }
      let v;
      try { v = obj[key]; } catch (e) { throw this.hostError(e, name); }
      if (v && typeof v.then === 'function') v = await v;
      if (v === null) v = NOTHING;
      if (argNodes.length) return this.indexValue(v, argNodes, frame);
      return v;
    }
    throw err(438, name);
  }

  async callHost(obj, key, args, name) {
    const fn = obj[key];
    let list = bindArgs(fn, args);
    list = hostArgs(list);
    try {
      let r = fn.apply(obj, list);
      if (r && typeof r.then === 'function') r = await r;
      return r === null ? NOTHING : r;   // the object model's null = Nothing
    } catch (e) { throw this.hostError(e, name); }
  }

  /** v(args): array element, collection item or the default member of an object. */
  async indexValue(v, argNodes, frame) {
    if (!argNodes || !argNodes.length) return v;
    const args = await this.evalArgs(argNodes, frame);
    if (v instanceof VArr) return v.get(args.map((a) => a.value));
    if (v === NOTHING || v === undefined) throw err(91);
    if (v instanceof ObjInst) return this.invokeMember(v, 'Item', argNodes, frame, false);   // a class with an Item member
    if (isObj(v)) {
      const d = v.__default ? memberKey(v, v.__default) : memberKey(v, 'Item');
      if (!d) throw err(438, 'default member');
      if (isMethod(v, d)) return this.callHost(v, d, args.map((a) => ({ value: a.value, name: a.name })), d);
      const x = v[d];
      return this.indexValue(x, argNodes, frame);
    }
    if (typeof v === 'string') throw err(13, 'a string cannot be indexed');
    throw err(9);
  }

  compare(a, b, frame) {
    if (isObj(a) && !(a instanceof VArr) && a !== NOTHING) a = defaultValue(a);
    if (isObj(b) && !(b instanceof VArr) && b !== NOTHING) b = defaultValue(b);
    if (a === null || b === null) return null;
    if (typeof a === 'string' && typeof b === 'string') {
      let x = a, y = b;
      if (frame?.mod?.compareText) { x = x.toLowerCase(); y = y.toLowerCase(); }
      return x < y ? -1 : x > y ? 1 : 0;
    }
    if (a === undefined && typeof b === 'string') return b === '' ? 0 : -1;
    if (b === undefined && typeof a === 'string') return a === '' ? 0 : 1;
    if (typeof a === 'string' && numericString(a) === null) return toStr(a) < toStr(b) ? -1 : toStr(a) > toStr(b) ? 1 : 0;
    if (typeof b === 'string' && numericString(b) === null) return toStr(a) < toStr(b) ? -1 : toStr(a) > toStr(b) ? 1 : 0;
    const x = toNum(a), y = toNum(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }

  async binary(n, frame) {
    const op = n.op;
    const a = await this.eval(n.a, frame);
    const b = await this.eval(n.b, frame);
    switch (op) {
      case '&': return (a === null || a === undefined ? '' : toStr(a)) + (b === null || b === undefined ? '' : toStr(b));
      case '+': {
        if (a === null || b === null) return null;
        const av = isObj(a) ? defaultValue(a) : a, bv = isObj(b) ? defaultValue(b) : b;
        if (typeof av === 'string' && typeof bv === 'string') return av + bv;
        if (av instanceof Date || bv instanceof Date) return oaToDate(toNum(av) + toNum(bv));
        if ((typeof av === 'string' && bv === undefined) || (typeof bv === 'string' && av === undefined)) return (av ?? '') + (bv ?? '');
        return toNum(av) + toNum(bv);
      }
      case '-': {
        if (a === null || b === null) return null;
        if (a instanceof Date && b instanceof Date) return toNum(a) - toNum(b);
        if (a instanceof Date) return oaToDate(toNum(a) - toNum(b));
        return toNum(a) - toNum(b);
      }
      case '*': if (a === null || b === null) return null; return toNum(a) * toNum(b);
      case '/': { if (a === null || b === null) return null; const d = toNum(b); if (d === 0) throw err(11); return toNum(a) / d; }
      case '\\': { if (a === null || b === null) return null; const d = bankRound(toNum(b)); if (d === 0) throw err(11); return Math.trunc(bankRound(toNum(a)) / d); }
      case 'mod': { if (a === null || b === null) return null; const d = bankRound(toNum(b)); if (d === 0) throw err(11); return bankRound(toNum(a)) % d; }
      case '^': if (a === null || b === null) return null; return toNum(a) ** toNum(b);
      case '=': case '<>': case '<': case '>': case '<=': case '>=': { const c = this.compare(a, b, frame); return c === null ? null : cmpOp(op, c); }
      case 'is': {
        if (!(isObj(a) || a === NOTHING) || !(isObj(b) || b === NOTHING)) throw err(424, 'Is compares objects');
        return a === b;
      }
      case 'like': if (a === null || b === null) return null; return likeToRegExp(toStr(b), !!frame?.mod?.compareText).test(toStr(a));
      case 'and': case 'or': case 'xor': case 'eqv': case 'imp': return logical(op, a, b);
      default: throw err(5);
    }
  }

  // ───────────── immediate window ─────────────
  /** Runs Immediate-window statements in `frame` (a paused procedure) or a fresh module frame. */
  async immediate(src, frame = null) {
    await this.initModules();
    const stmts = parseImmediate(src);
    const f = frame || this.newFrame(this.modules.values().next().value || { name: 'Immediate', vars: new Map(), consts: new Map(), procs: new Map(), explicit: false, base: 0 }, null);
    const saveOn = f.onError;
    f.onError = null;
    try { await this.execBlock(stmts, f); } catch (e) { if (e instanceof EndSignal) return; throw this.decorate(e); } finally { f.onError = saveOn; }
  }

  /** The variables of a frame for the Locals view: [{ name, value, type }]. */
  locals(frame) {
    const out = [];
    for (const [k, s] of frame.vars) {
      if (s.konst) continue;
      out.push({ name: k, value: describe(s.v), type: s.type || typeOfValue(s.v) });
    }
    return out;
  }
}

function typeOfValue(v) {
  if (v === undefined) return 'Variant/Empty';
  if (v instanceof VArr) return 'Variant()';
  if (typeof v === 'string') return 'String';
  if (typeof v === 'number') return Number.isInteger(v) ? 'Long' : 'Double';
  if (typeof v === 'boolean') return 'Boolean';
  if (v instanceof Date) return 'Date';
  if (v === NOTHING) return 'Nothing';
  return v?.__typeName || 'Object';
}
export function describe(v) {
  try {
    if (v === undefined) return 'Empty';
    if (v === null) return 'Null';
    if (v === NOTHING) return 'Nothing';
    if (typeof v === 'string') return JSON.stringify(v);
    if (v instanceof VArr) return `Array(${v.dims.map((d) => `${d.lb} To ${d.ub}`).join(', ')})`;
    if (isObj(v)) return `<${v.__typeName || v.constructor?.name || 'Object'}>`;
    return toStr(v);
  } catch { return '?'; }
}

function cmpOp(op, c) {
  switch (op) {
    case '=': return c === 0;
    case '<>': return c !== 0;
    case '<': return c < 0;
    case '>': return c > 0;
    case '<=': return c <= 0;
    case '>=': return c >= 0;
    default: return false;
  }
}
function logical(op, a, b) {
  if (isObj(a) && a !== NOTHING) a = defaultValue(a);
  if (isObj(b) && b !== NOTHING) b = defaultValue(b);
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    switch (op) {
      case 'and': return a && b;
      case 'or': return a || b;
      case 'xor': return a !== b;
      case 'eqv': return a === b;
      case 'imp': return !a || b;
    }
  }
  if (a === null || b === null) {
    if (op === 'and' && (a === false || b === false)) return false;
    if (op === 'or' && (a === true || b === true)) return true;
    return null;
  }
  const x = Math.trunc(bankRound(toNum(a))), y = Math.trunc(bankRound(toNum(b)));
  switch (op) {
    case 'and': return x & y;
    case 'or': return x | y;
    case 'xor': return x ^ y;
    case 'eqv': return ~(x ^ y);
    case 'imp': return (~x) | y;
  }
  return 0;
}
function copyArr(v) { const c = new VArr([]); c.dims = v.dims.map((d) => ({ ...d })); c.data = v.data.slice(); c.fill = v.fill; return c; }
function labelsOf(body) { return body.filter((s) => s.k === 'label').map((s) => s.name); }

function makeErrObject() {
  const e = {
    Number: 0, Description: '', Source: '', Line: 0, HelpFile: '', HelpContext: 0, __typeName: 'ErrObject', __default: 'Number',
    Clear() { e.Number = 0; e.Description = ''; e.Source = ''; e.Line = 0; },
    Raise(number, source, description) {
      const n = toNum(number);
      throw Object.assign(new BasicError(n, description !== undefined ? toStr(description) : (n >= 513 ? 'Application-defined or object-defined error' : err(n).description)), { source: source !== undefined ? toStr(source) : '' });
    },
  };
  e.Raise.params = ['Number', 'Source', 'Description', 'HelpFile', 'HelpContext'];
  return e;
}
