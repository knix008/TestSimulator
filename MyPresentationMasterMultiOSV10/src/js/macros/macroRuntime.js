// package macros: runs one macro (JavaScript or VBA) against a document copy (DOM-free).
// The macro worker (macroWorker.js) calls it with a host that relays to the editor; tests call it
// directly. Breakpoints / stepping: `debug` = { breakpoints: Set('Module:line'), mode, pause(info) → action }.
import { BasicVM, EndSignal, StopSignal, describe } from './basicInterp.js';
import { BasicError, toStr, defaultValue, isObj, NOTHING, basicFormat, VB_CONSTANTS } from './basicLib.js';
import { BasicSyntaxError } from './basicParser.js';
import { createObjectModel, CONSTANTS, hexToRgbLong } from './objectModel.js';
import { instrumentJs, scanJs, wrap, unwrap } from './jsMacro.js';

// captured before the worker locks the Function constructors (macroWorker.js)
const AsyncFunction = (async () => {}).constructor;

/** The VB constants with their usual spelling (JavaScript globals are case sensitive). */
const VB_NAMES = ['vbCrLf', 'vbNewLine', 'vbCr', 'vbLf', 'vbTab', 'vbNullString', 'vbNullChar', 'vbBack', 'vbFormFeed', 'vbVerticalTab', 'vbOKOnly', 'vbOKCancel', 'vbAbortRetryIgnore',
  'vbYesNoCancel', 'vbYesNo', 'vbRetryCancel', 'vbCritical', 'vbQuestion', 'vbExclamation', 'vbInformation', 'vbDefaultButton1', 'vbDefaultButton2', 'vbDefaultButton3',
  'vbOK', 'vbCancel', 'vbAbort', 'vbRetry', 'vbIgnore', 'vbYes', 'vbNo', 'vbTrue', 'vbFalse', 'vbBlack', 'vbRed', 'vbGreen', 'vbYellow', 'vbBlue', 'vbMagenta', 'vbCyan', 'vbWhite'];
/** Names a JavaScript macro cannot reach (shadowed by undefined): network, storage, workers, code loading. */
export const JS_BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel',
  'navigator', 'location', 'self', 'globalThis', 'window', 'document', 'postMessage', 'close', 'onmessage', 'Function', 'setInterval', 'WebAssembly', 'localStorage', 'sessionStorage',
  'require', 'process', 'module', 'exports', '__dirname', '__filename', 'Deno', 'Bun', 'open', 'opener', 'parent', 'top', 'frames'];

/**
 * The deadline check of a macro run (the in-page fallback; the worker is ended from outside instead).
 * Throws an abort error — which On Error cannot catch — once the running time passes the limit.
 */
export function deadlineTick(elapsed, limit, stopped = () => false, msgs = {}) {
  return () => {
    if (stopped()) throw Object.assign(new Error(msgs.stopped || 'The macro was stopped.'), { kind: 'stopped', abort: true });
    if (elapsed() > limit()) throw Object.assign(new Error(msgs.timeout || 'The macro ran longer than its time limit and was stopped.'), { kind: 'timeout', abort: true });
  };
}

export class MacroError extends Error {
  constructor(message, { module = '', line = 0, number = 0, kind = 'runtime' } = {}) {
    super(message);
    this.name = 'MacroError';
    this.module = module; this.line = line; this.number = number; this.kind = kind;
  }
}

/** Plain text of any macro value (objects → their default member). */
export function textOf(v) {
  v = unwrap(v);
  try {
    if (v === undefined || v === null) return '';
    if (typeof v === 'string') return v;
    if (isObj(v) && v !== NOTHING) return toStr(defaultValue(v));
    return toStr(v);
  } catch { return describe(v); }
}

/** Every macro of the document's modules: [{ module, name, lang, line, runnable }]. */
export async function listMacros(modules) {
  const { listProcedures } = await import('./basicParser.js');
  const { listJsMacros } = await import('./jsMacro.js');
  const out = [];
  for (const m of modules || []) {
    if (m.kind === 'class') continue;   // class procedures run through objects (New …)
    const procs = m.lang === 'js' ? listJsMacros(m.source) : listProcedures(m.source, m.name);
    for (const p of procs) if (!p.private) out.push({ module: m.name, name: p.name, lang: m.lang, line: p.line, runnable: p.runnable, kind: p.kind });
  }
  return out;
}

/** Finds the line of a JavaScript syntax error: the shortest prefix that fails with the same message
 *  as the whole module (an incomplete prefix fails with "Unexpected token ')'" / end of input instead). */
function syntaxLine(AsyncFunction, src) {
  const lines = src.split('\n');
  const msg = (k) => { try { new AsyncFunction(lines.slice(0, k).join('\n')); return null; } catch (e) { return String(e.message); } };
  const full = msg(lines.length);
  if (!full) return 0;
  const endish = /end of input|Unexpected token '?[)}]'?$|unterminated|missing \}|got end/i;
  for (let k = 1; k <= lines.length; k++) { const m = msg(k); if (m && m === full && (!endish.test(m) || k === lines.length)) return k; }
  return lines.length;
}

/** A JavaScript source may not load code or reach the network (checked outside strings and comments). */
function checkJsSource(src, name) {
  const code = String(src).replace(/\/\*[\s\S]*?\*\/|\/\/.*$|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/gm, (m) => m.replace(/[^\n]/g, ' '));
  const re = /\bimport\s*\(|^\s*import\b|\bexport\b|\brequire\s*\(/m;
  const m = re.exec(code);
  if (m) {
    const line = code.slice(0, m.index).split('\n').length;
    throw new MacroError(`'import' / 'export' / 'require' are not available: macros run in a sandbox without network or file access`, { module: name, line, kind: 'compile' });
  }
}

/**
 * Runs a macro. opts:
 *   doc        document JSON (edited in place; the result is the same object unless a command replaced it)
 *   modules    [{ name, lang: 'basic' | 'js', source }]
 *   entry      'Module.Macro' | 'Macro' | null (immediate: `immediate` text)
 *   host       see objectModel.js + { msgBox, inputBox, print(text, newline), runCommand(id, doc) → Promise<doc|null> }
 *   debug      { breakpoints: Set<'Module:line'>, mode: 'run'|'step'|'over'|'out', pause(info) → Promise<'continue'|'step'|'over'|'out'|'stop'>, stopped }
 * Resolves { doc, value }; rejects with MacroError (module, line).
 */
export async function runMacro({ doc, modules = [], entry, immediate = null, args = [], host = {}, debug = null, lang: forceLang = null, tick = null }) {
  let cur = doc;
  const omHost = {
    ...host,
    runCommand: async (id) => { const nd = await host.runCommand?.(id, cur); if (nd) cur = nd; },
    runMacro: (name, a) => runner.call(name, a),
  };
  const om = createObjectModel({ getDoc: () => cur, host: omHost });
  const dbg = debug || null;
  const runner = { call: null };
  // which module holds the entry
  const target = entry ? findEntry(modules, entry) : null;
  if (entry && !target) throw new MacroError(`The macro "${entry}" was not found`, { kind: 'compile' });
  const lang = forceLang || target?.lang || 'basic';
  const pauseAt = async (module, line, extra) => {
    if (!dbg) return;
    if (dbg.stopped) throw new EndSignal();
    const bp = dbg.breakpoints?.has?.(`${module}:${line}`);
    const depth = extra?.depth ?? 0;
    const stepHit = dbg.mode === 'step' || (dbg.mode === 'over' && depth <= (dbg.depth ?? 0)) || (dbg.mode === 'out' && depth < (dbg.depth ?? 0));
    if (!bp && !stepHit) return;
    const act = await dbg.pause({ module, line, locals: extra?.locals || [], depth, reason: bp ? 'breakpoint' : 'step' });
    if (act === 'stop') { dbg.stopped = true; throw new EndSignal(); }
    dbg.mode = act === 'continue' ? 'run' : act;
    dbg.depth = depth;
  };

  if (lang === 'basic') {
    const basicMods = modules.filter((m) => m.lang !== 'js');
    let vm;
    try {
      vm = new BasicVM({
        modules: basicMods.map((m) => ({ name: m.name, source: m.source, kind: m.kind })),
        root: om.root, constants: om.constants,
        host: {
          msgBox: (p, b, t) => host.msgBox?.(p, b, t) ?? 1,
          inputBox: (p, t, d) => host.inputBox?.(p, t, d) ?? '',
          print: (t, nl) => host.print?.(t, nl),
          tick: tick || null,
          hook: dbg || tick ? async (stmt, frame, v) => { tick?.(); if (dbg) { dbg.frame = frame; await pauseAt(frame.mod.name, stmt.line, { depth: v.depth, get locals() { return v.locals(frame); } }); } } : null,
        },
      });
    } catch (e) { throw toMacroError(e); }
    runner.call = (name, a) => vm.run(name, a || []);
    if (dbg) dbg.evalImmediate = (text) => vm.immediate(text, dbg.frame || null);
    try {
      if (immediate !== null) { await vm.immediate(immediate, dbg?.frame || null); return { doc: cur, value: undefined }; }
      const value = await vm.run(target ? `${target.module.name}.${target.name}` : entry, args);
      return { doc: cur, value, stopped: !!dbg?.stopped };
    } catch (e) {
      if (e instanceof EndSignal) return { doc: cur, value: undefined, stopped: true };
      if (e instanceof StopSignal) {
        // Stop / Debug.Assert: pause there when debugging, else report like VBA's break
        if (dbg) { await dbg.pause({ module: vm.curModule, line: e.line, locals: [], reason: 'stop' }); return { doc: cur, value: undefined }; }
        throw new MacroError('Execution interrupted (Stop statement)', { module: vm.curModule, line: e.line, kind: 'stop' });
      }
      throw toMacroError(e);
    }
  }

  // ── JavaScript ──
  const jsMods = modules.filter((m) => m.lang === 'js');
  for (const m of jsMods) checkJsSource(m.source, m.name);
  let loc = { module: '', line: 0 };
  const names = new Set();
  for (const m of jsMods) for (const f of scanJs(m.source).functions) names.add(f.name);
  const fnList = [...names];
  // true: line markers + loop guards; false: loop guards only; 'raw': the source as written
  const build = (instrument) => jsMods.map((m, i) => (instrument === 'raw' ? m.source : instrument ? instrumentJs(m.source, i, { debug: !!dbg }) : instrumentJs(m.source, i, { debug: false, lines: false }))).join('\n;\n');
  const ret = `\n;return {${fnList.map((n) => `${JSON.stringify(n)}: typeof ${n} === 'function' ? ${n} : undefined`).join(',')}};`;
  const globals = jsGlobals(om, host, loc, (name, a) => runner.call(name, a));
  const paramNames = [...Object.keys(globals), '__D', '__L', '__E', '__X', '__T', ...JS_BLOCKED.filter((n) => !(n in globals))];
  // loop guard: every loop iteration checks the deadline (in-page runs)
  const LOOP = () => { tick?.(); return true; };
  const paramValues = (D, L, E = () => {}, X = () => {}) => [...Object.values(globals), D, L, E, X, LOOP, ...JS_BLOCKED.filter((n) => !(n in globals)).map(() => undefined)];
  let factory;
  if (immediate !== null) immediate = jsImmediate(immediate);
  let body = (immediate !== null ? `${build(true)}\n;${immediate}` : build(true)) + (immediate !== null ? '' : ret);
  try { factory = new AsyncFunction(...paramNames, `"use strict";\n${body}`); } catch (e) {
    try {
      try {
        body = (immediate !== null ? `${build(false)}\n;${immediate}` : build(false)) + (immediate !== null ? '' : ret);
        factory = new AsyncFunction(...paramNames, `"use strict";\n${body}`);
      } catch {
        body = (immediate !== null ? `${build('raw')}\n;${immediate}` : build('raw')) + (immediate !== null ? '' : ret);
        factory = new AsyncFunction(...paramNames, `"use strict";\n${body}`);
      }
      host.print?.('(breakpoints and stepping are off: this code could not be marked line by line)', true);
    } catch (e2) {
      // report the module and line of the syntax error
      for (const m of jsMods) {
        try { new AsyncFunction(m.source); } catch (se) { throw new MacroError(`Syntax error: ${se.message}`, { module: m.name, line: syntaxLine(AsyncFunction, m.source), kind: 'compile' }); }
      }
      throw new MacroError(`Syntax error: ${e2.message}`, { kind: 'compile' });
    }
  }
  const modName = (i) => jsMods[i]?.name || 'Immediate';
  // Immediate window while paused: module scope (the paused function's locals are not reachable)
  let depth = 0;
  let fns = null;
  let pausedLocals = null;   // () => { name: value } of the paused function
  // Immediate window: the globals, the module's functions and — while paused — the paused function's locals (read)
  if (dbg) dbg.evalImmediate = async (text) => {
    const loc0 = pausedLocals ? pausedLocals() : {};
    const localNames = Object.keys(loc0).filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
    const fnNames = fns ? Object.keys(fns).filter((n) => typeof fns[n] === 'function' && !localNames.includes(n)) : [];
    const keep = paramNames.map((n, i) => [n, i]).filter(([n]) => !localNames.includes(n) && !fnNames.includes(n));
    const vals = paramValues(() => {}, () => {});
    const f = new AsyncFunction(...keep.map(([n]) => n), ...fnNames, ...localNames, `"use strict";\n${fns ? '' : `${build(false)}\n;`}${jsImmediate(text)}`);
    await f(...keep.map(([, i]) => vals[i]), ...fnNames.map((n) => fns[n]), ...localNames.map((n) => wrap(loc0[n])));
  };
  const D = async (m, l, getLocals) => {
    loc.module = modName(m); loc.line = l; tick?.();
    if (!dbg) return;
    pausedLocals = getLocals || null;
    await pauseAt(modName(m), l, { depth, get locals() { const o = getLocals ? getLocals() : {}; return Object.entries(o).map(([name, v]) => ({ name, value: describe(unwrap(v)), type: jsType(unwrap(v)) })); } });
  };
  const E = () => { depth++; };
  const X = () => { depth--; };
  const L = (m, l) => { loc.module = modName(m); loc.line = l; tick?.(); if (dbg?.stopped) throw new EndSignal(); };
  try {
    fns = await factory(...paramValues(D, L, E, X));
    if (immediate !== null) return { doc: cur, value: undefined };
    runner.call = async (name, a) => {
      const n = String(name).split('.').pop();
      const f = fns[n];
      if (typeof f !== 'function') throw new MacroError(`The macro "${name}" was not found`, { kind: 'runtime' });
      return unwrap(await f(...(a || [])));
    };
    const value = await runner.call(target.name, args);
    return { doc: cur, value };
  } catch (e) {
    if (e instanceof EndSignal) return { doc: cur, value: undefined, stopped: true };
    if (e?.abort) throw new MacroError(e.message, { module: loc.module, line: loc.line, kind: e.kind });
    if (e instanceof MacroError) { if (!e.line) { e.module ||= loc.module; e.line = loc.line; } throw e; }
    throw new MacroError(`${e?.name && e.name !== 'Error' ? `${e.name}: ` : ''}${e?.message || e}`, { module: loc.module, line: loc.line, number: e?.basicNumber || 0 });
  }
}

function findEntry(modules, entry) {
  const parts = String(entry).split('.');
  const want = parts.pop().toLowerCase();
  const modName = parts.join('.').toLowerCase();
  for (const m of modules) {
    if (modName && m.name.toLowerCase() !== modName) continue;
    if (m.lang === 'js') {
      const f = scanJs(m.source).functions.find((x) => x.name.toLowerCase() === want);
      if (f) return { module: m, name: f.name, lang: 'js' };
    } else {
      const re = new RegExp(`^\\s*(?:public\\s+|private\\s+)?(?:static\\s+)?(?:sub|function)\\s+(${want.replace(/[^\w]/g, '')})\\b`, 'im');
      const hit = re.exec(m.source || '');
      if (hit) return { module: m, name: hit[1], lang: 'basic' };
    }
  }
  return null;
}

function toMacroError(e) {
  if (e instanceof MacroError) return e;
  if (e?.abort) return new MacroError(e.message, { module: e.module || '', line: e.line || 0, kind: e.kind || 'timeout' });
  if (e instanceof BasicSyntaxError) return new MacroError(e.message.startsWith('Compile error') ? e.message : `Compile error: ${e.message}`, { module: e.module, line: e.line, kind: 'compile' });
  if (e instanceof BasicError) return new MacroError(`Run-time error '${e.number}': ${e.description || e.message}`, { module: e.module, line: e.line, number: e.number });
  return new MacroError(String(e?.message || e), { module: e?.module || '', line: e?.line || 0 });
}

/** The globals of a JavaScript macro: the object model, MsgBox / InputBox (promises), RGB, Debug, console, constants. */
function jsGlobals(om, host, loc, run) {
  const print = (...a) => host.print?.(a.map((x) => textOf(x)).join(' '), true);
  const g = {
    Application: wrap(om.app),
    ActivePresentation: wrap(om.app.ActivePresentation),
    ActiveWindow: wrap(om.app.ActiveWindow),
    Presentations: wrap(om.app.Presentations),
    SlideShowWindows: wrap(om.app.SlideShowWindows),
    MsgBox: (prompt, buttons = 0, title = '') => Promise.resolve(host.msgBox?.(textOf(prompt), Number(buttons) || 0, textOf(title)) ?? 1),
    InputBox: (prompt, title = '', def = '') => Promise.resolve(host.inputBox?.(textOf(prompt), textOf(title), textOf(def)) ?? ''),
    RGB: (r, g2, b) => hexToRgbLong(`#${[r, g2, b].map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0))).toString(16).padStart(2, '0')).join('')}`),
    Format: (v, f) => basicFormat(unwrap(v), f),
    Debug: { Print: print, Assert: (c) => { if (!c) throw new MacroError('Debug.Assert failed', { module: loc.module, line: loc.line }); } },
    console: { log: print, info: print, warn: (...a) => host.print?.(`⚠ ${a.map((x) => textOf(x)).join(' ')}`, true), error: (...a) => host.print?.(`✖ ${a.map((x) => textOf(x)).join(' ')}`, true), debug: print },
    Run: (name, ...a) => run(name, a),
    Wait: (ms) => new Promise((r) => setTimeout(r, Math.max(0, Math.min(60000, Number(ms) || 0)))),
    setTimeout: (fn, ms) => (typeof fn === 'function' ? setTimeout(fn, ms) : undefined),
    clearTimeout: (id) => clearTimeout(id),
  };
  const out = { ...g };
  for (const [k, v] of Object.entries(CONSTANTS)) out[k] = v;
  for (const n of VB_NAMES) out[n] = VB_CONSTANTS[n.toLowerCase()];
  return out;
}

/** Immediate window text for JavaScript: "? expr" prints the value. */
export function jsImmediate(text) {
  const t = String(text || '').trim();
  return t.startsWith('?') ? `Debug.Print(${t.slice(1)});` : t;
}

function jsType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'Array';
  if (v && typeof v === 'object') return v.__typeName || v.constructor?.name || 'Object';
  return typeof v;
}
