// package macros: the editor side of macros — the macro security rules (Trust Center), running a
// macro in the sandbox worker (macroWorker.js) with a time limit, applying its changes to the open
// document as one undo step, answering its message boxes / input boxes / commands, the slide-show
// glue (Action Settings › Run macro, SlideShowWindows) and the debugger state for the macro editor.
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { Emitter, dataUrlToBytes, bytesToBase64 } from '../core/util.js';
import { normalizeDoc } from '../core/model.js';
import { hasMacros, modulesOf } from './macroModel.js';
import { runMacro, listMacros, deadlineTick } from './macroRuntime.js';

export const bus = new Emitter();   // 'print' { text, nl } · 'state' · 'paused' info · 'done' result · 'security'

// ───────────── security (Trust Center) ─────────────
export const SECURITY_LEVELS = ['disableAll', 'disableNotify', 'enableAll'];
export const securityLevel = () => (SECURITY_LEVELS.includes(settings.get('macroSecurity')) ? settings.get('macroSecurity') : 'disableNotify');
export const timeLimit = () => Math.max(1, Math.min(3600, Number(settings.get('macroTimeLimit')) || 30));
const sessionState = new Map();   // store.recoveryId → 'enabled' | 'dismissed'
const seenDocs = new Set();       // recoveryIds already looked at
const locked = new Set();         // documents that came with macros (the security rules apply)
/** Called when a document is shown: a document opened with macros is locked until enabled. */
export function noteDocument() {
  if (!store.doc || seenDocs.has(store.recoveryId)) return;
  seenDocs.add(store.recoveryId);
  if (hasMacros(store.doc)) locked.add(store.recoveryId);
}

/** The key a document is trusted by: its file path, else its id. */
export function docKey() {
  const p = store.filePath || store.pptxSource;
  return p ? `path:${String(p).toLowerCase()}` : `id:${store.doc?.id || ''}`;
}
export const trustedDocs = () => (Array.isArray(settings.get('macroTrusted')) ? settings.get('macroTrusted') : []);
export function isTrusted() { const k = docKey(); return trustedDocs().some((x) => x.key === k); }
export function trustDocument() {
  const k = docKey();
  if (isTrusted()) return;
  settings.set('macroTrusted', [...trustedDocs(), { key: k, name: store.doc?.title || store.filePath || '', time: new Date().toISOString() }].slice(-200));
}
export function clearTrusted() { settings.set('macroTrusted', []); }

/** Macros of the open document may run (security level, trusted document, Enable Content, own macros). */
export function macrosEnabled() {
  if (!store.doc) return false;
  if (sessionState.get(store.recoveryId) === 'enabled') return true;
  noteDocument();
  if (!locked.has(store.recoveryId)) return true;   // macros written in this session are the user's own
  const lv = securityLevel();
  if (lv === 'enableAll') return true;
  if (lv === 'disableAll') return false;
  return isTrusted();
}
/** "Enable Content" on the security bar: this session, and the document becomes trusted. */
export function enableContent() {
  sessionState.set(store.recoveryId, 'enabled');
  trustDocument();
  bus.emit('security');
}
export function dismissBar() { sessionState.set(store.recoveryId, 'dismissed'); bus.emit('security'); }
/** The security bar is shown for a document whose macros are disabled with notification. */
export function needsBar() {
  return !!store.doc && hasMacros(store.doc) && !macrosEnabled() && securityLevel() === 'disableNotify' && sessionState.get(store.recoveryId) !== 'dismissed';
}
/** Macros the user writes in this session are their own: enabled. */
export function markOwn() { if (store.doc) sessionState.set(store.recoveryId, 'enabled'); }

// ───────────── running ─────────────
let current = null;   // { worker, runId, entry, state: 'running'|'waiting'|'paused', elapsed, timer, debug, resolve }
const breakpoints = new Map();   // module name → Set(line)
export const isRunning = () => !!current;
export const runState = () => (current ? { entry: current.entry, state: current.state, paused: current.paused || null } : null);
export function getBreakpoints(mod) { return breakpoints.get(mod) || new Set(); }
export function toggleBreakpoint(mod, line) {
  const s = new Set(getBreakpoints(mod));
  if (s.has(line)) s.delete(line); else s.add(line);
  breakpoints.set(mod, s);
  sendDebug();
  return s.has(line);
}
export function clearBreakpoints() { breakpoints.clear(); sendDebug(); }
const bpList = () => [...breakpoints].flatMap(([m, s]) => [...s].map((l) => `${m}:${l}`));
function sendDebug(action) { current?.worker?.postMessage({ t: 'debug', breakpoints: bpList(), ...(action ? { action } : {}) }); }

/** Debugger: continue / step / over / out / stop. */
export function debugAction(action) {
  if (!current) return;
  if (current.inline) { current.inline(action); return; }
  if (action === 'stop' && current.state !== 'paused') { stop(); return; }
  current.paused = null;
  current.state = 'running';
  sendDebug(action);
  bus.emit('state', runState());
}

/** Stop the running macro (Reset): the worker is ended at once. */
export function stop(reason = 'stopped') {
  if (!current) return;
  const c = current;
  if (c.inline) { c.inline('stop'); return; }
  try { c.worker.terminate(); } catch { /* */ }
  finish(c, { stopped: true, error: reason === 'timeout' ? { message: t('mac.timeout', { s: timeLimit() }), module: c.lastLoc?.module || '', line: c.lastLoc?.line || 0, kind: 'timeout' } : null });
}

const showState = { running: false, index: 0, mode: null, order: null };
let showWired = false;
export async function wireShow() {
  if (showWired) return;
  showWired = true;
  try {
    const { showBus } = await import('../show/launch.js');
    showBus.on('start', () => { showState.running = true; });
    showBus.on('end', () => { showState.running = false; });
    showBus.on('state', (s) => { Object.assign(showState, { running: true, index: s.index, mode: s.mode, order: s.order }); current?.worker?.postMessage({ t: 'show', state: { ...showState } }); });
  } catch { /* the show module is optional for tests */ }
}

/** Every macro of the open document. */
export function documentMacros() { return listMacros(modulesOf(store.doc)); }

/**
 * Runs a macro of the open document. opts: { debug: { mode: 'run'|'step' }, immediate, lang, fromShow, args }
 * Resolves { ok, value?, error?, stopped? }.
 */
export async function run(entry, opts = {}) {
  if (!store.doc) return { ok: false };
  if (current) { bus.emit('print', { text: t('mac.busy'), nl: true }); return { ok: false, error: { message: t('mac.busy') } }; }
  if (!macrosEnabled()) {
    const { toast } = await import('../editor/dialogs.js');
    toast(securityLevel() === 'disableAll' ? t('mac.disabledAll') : t('mac.disabledNotify'), { kind: 'warn', ms: 4200 });
    bus.emit('security');
    return { ok: false, error: { message: t('mac.disabledNotify'), kind: 'security' } };
  }
  await wireShow();
  try { const L = await import('../show/launch.js'); showState.running = L.showActive(); } catch { /* */ }
  const modules = modulesOf(store.doc).map((m) => ({ name: m.name, lang: m.lang, kind: m.kind, source: m.source }));
  const doc = JSON.parse(JSON.stringify(store.doc));
  const runId = Math.random().toString(36).slice(2);
  const label = opts.immediate != null ? t('mac.immediate') : t('mac.runLabel', { name: entry || '' });
  return new Promise((resolve) => {
    const c = { runId, entry, label, state: 'running', elapsed: 0, last: performance.now(), resolve, applied: false, debug: !!opts.debug, paused: null, lastLoc: null, fromShow: !!opts.fromShow };
    current = c;
    c.timer = setInterval(() => {
      const now = performance.now();
      if (c.state === 'running') c.elapsed += now - c.last;
      c.last = now;
      if (c.state === 'running' && c.elapsed > timeLimit() * 1000) stop('timeout');
    }, 200);
    let worker = null;
    try { worker = new Worker(new URL('./macroWorker.js', import.meta.url), { type: 'module' }); } catch { worker = null; }
    if (!worker) { runInline(c, { doc, modules, entry, opts }); return; }
    c.worker = worker;
    worker.onerror = (e) => {
      // a worker that cannot start (old WebView): run in the page instead
      console.warn('macro worker', e.message);
      if (!c.started) { try { worker.terminate(); } catch { /* */ } c.worker = null; runInline(c, { doc, modules, entry, opts }); return; }
      finish(c, { error: { message: String(e.message || e), kind: 'runtime' } });
    };
    worker.onmessage = (ev) => onWorkerMessage(c, ev.data);
    const sel = store.slide ? { slide: store.slide.id, ids: store.selection.slice() } : null;
    worker.postMessage({ t: 'run', doc, modules, entry: entry || null, immediate: opts.immediate ?? null, lang: opts.lang || null, args: opts.args || [], debug: opts.debug ? { breakpoints: bpList(), mode: opts.debug.mode || 'run' } : null, show: { ...showState }, selection: sel, slide: store.slide?.id || null, view: store.view, saved: !store.dirty, os: navigator.platform || '' });
    bus.emit('state', runState());
  });
}

/** Without Web Workers: the same runtime in the page (no isolation beyond the shadowed globals). */
async function runInline(c, { doc, modules, entry, opts }) {
  c.inline = (action) => { if (c.dbg) { c.dbg.mode = action === 'continue' ? 'run' : action; if (action === 'stop') c.dbg.stopped = true; const r = c.resume; c.resume = null; r?.(action); } else c.stopFlag = true; };
  c.started = true;
  const host = mainHost(c, () => doc, (d) => { doc = d; });
  const dbg = opts.debug ? { breakpoints: new Set(bpList()), mode: opts.debug.mode || 'run', depth: 0, stopped: false, pause: (info) => new Promise((r) => { c.resume = r; onWorkerMessage(c, { t: 'paused', ...info, doc }); }) } : null;
  c.dbg = dbg;
  // the page's timer does not run while a macro loops here: measure the running time directly
  const tick = deadlineTick(() => c.elapsed + (c.state === 'running' ? performance.now() - c.last : 0), () => timeLimit() * 1000, () => c.stopFlag, { stopped: t('mac.stopped'), timeout: t('mac.timeout', { s: timeLimit() }) });
  try {
    const r = await runMacro({ doc, modules, entry, immediate: opts.immediate ?? null, lang: opts.lang || null, host, debug: dbg, tick });
    finish(c, { doc: r.doc, stopped: r.stopped });
  } catch (e) {
    finish(c, { doc, error: { message: e.message || String(e), module: e.module || '', line: e.line || 0, kind: e.kind || 'runtime' } });
  }
}

/** The same requests as the worker's messages, answered directly (inline runs). */
function mainHost(c, getDoc, setDoc) {
  // the editor shows the macro's changes while a dialog waits (as the worker does)
  const ask = (fn, args) => { applyDoc(c, JSON.parse(JSON.stringify(getDoc())), []); return handleCall(c, fn, args, getDoc()); };
  return {
    changed: () => {},
    print: (text, nl = true) => bus.emit('print', { text: String(text), nl }),
    msgBox: (p, b, ti) => ask('msgBox', [p, b, ti]),
    inputBox: (p, ti, d) => ask('inputBox', [p, ti, d]),
    runCommand: async (id, cur) => { applyDoc(c, cur, []); await ask('runCommand', [id]); const nd = JSON.parse(JSON.stringify(store.doc)); setDoc(nd); return nd; },
    addMedia: (dataUrl) => { const { data, mime } = dataUrlToBytes(dataUrl); const id = store.addMedia(data, mime, 'macro'); (c.addedMedia ||= new Set()).add(id); return id; },
    showState: () => showState,
    showCommand: (cmd) => uiCall('showCommand', [cmd]),
    startShow: (o) => uiCall('startShow', [o]),
    gotoSlide: (id) => uiCall('gotoSlide', [id]),
    currentSlide: () => store.slide?.id,
    select: (s, ids) => uiCall('select', [s, ids]),
    selection: () => (store.slide ? { slide: store.slide.id, ids: store.selection.slice() } : null),
    view: () => store.view,
    setView: (k) => uiCall('setView', [k]),
    zoom: () => 100,
    setZoom: (z) => uiCall('setZoom', [z]),
    saved: () => !store.dirty,
  };
}

async function onWorkerMessage(c, m) {
  if (current !== c) return;
  switch (m.t) {
    case 'started': c.started = true; break;
    case 'print': bus.emit('print', { text: m.text, nl: m.nl }); break;
    case 'call': {
      if (m.doc) applyDoc(c, m.doc, m.media);
      let value, doc;
      try {
        value = await handleCall(c, m.fn, m.args, m.doc);
        if (m.fn === 'runCommand') doc = JSON.parse(JSON.stringify(store.doc));
        if (current === c) c.worker?.postMessage({ t: 'ret', id: m.id, value, doc });
      } catch (e) { if (current === c) c.worker?.postMessage({ t: 'ret', id: m.id, error: String(e.message || e) }); }
      break;
    }
    case 'ui': if (m.doc) applyDoc(c, m.doc, m.media); uiCall(m.fn, m.args); break;
    case 'paused':
      if (m.doc) applyDoc(c, m.doc, m.media);
      c.state = 'paused';
      c.paused = { module: m.module, line: m.line, locals: m.locals || [], reason: m.reason };
      c.lastLoc = { module: m.module, line: m.line };
      bus.emit('paused', c.paused);
      bus.emit('state', runState());
      break;
    case 'immediate-done': c.immediateDone?.(m); break;
    case 'done': finish(c, m); break;
    default: break;
  }
}

/** Immediate window while paused (the paused procedure's scope). */
export function evalWhilePaused(text) {
  const c = current;
  if (!c || c.state !== 'paused') return Promise.resolve({ error: 'not paused' });
  if (c.inline) return c.dbg?.evalImmediate ? c.dbg.evalImmediate(text).then(() => ({}), (e) => ({ error: e.message })) : Promise.resolve({});
  return new Promise((resolve) => { c.immediateDone = resolve; c.worker.postMessage({ t: 'immediate', text, id: 1 }); });
}

async function handleCall(c, fn, args, doc) {
  const waiting = fn === 'msgBox' || fn === 'inputBox';
  if (waiting) { c.state = 'waiting'; bus.emit('state', runState()); }
  try {
    if (fn === 'msgBox') return await (await import('./macroUi.js')).msgBox(...args);
    if (fn === 'inputBox') return await (await import('./macroUi.js')).inputBox(...args);
    if (fn === 'runCommand') {
      const id = String(args[0] || '');
      const { COMMANDS, run: runCmd } = await import('../editor/commands.js');
      if (!COMMANDS[id]) throw new Error(t('mac.noCommand', { id }));
      if (BLOCKED_COMMANDS.test(id)) throw new Error(t('mac.commandBlocked', { id }));
      await runCmd(id);
      return true;
    }
    throw new Error(`unknown request ${fn}`);
  } finally {
    if (waiting && current === c) { c.state = 'running'; c.last = performance.now(); bus.emit('state', runState()); }
  }
}
/** App commands a macro may not run (files, database, network, AI, printing, the app itself). */
export const BLOCKED_COMMANDS = /^(new|open|save|export|import|library|share|print|exit|close|recover|properties|settings|ai|db|presentLive|dfSave|dfExport|df.*Pdf|translate|checkDoc|about|guide|tutorial|welcome|macro|recordMacro|stopRecording|basicEditor)/i;

async function uiCall(fn, args) {
  try {
    if (fn === 'gotoSlide') store.goto(args[0]);
    else if (fn === 'select') { if (args[0] && store.slide?.id !== args[0]) store.goto(args[0]); store.selection = (args[1] || []).slice(); store.emit('selection'); }
    else if (fn === 'setView') { const { ui } = await import('../editor/ui.js'); ui.setView(args[0]); }
    else if (fn === 'setZoom') { const { canvas } = await import('../editor/canvas.js'); canvas.setZoom(Math.max(0.1, Math.min(4, Number(args[0]) / 100))); }
    else if (fn === 'showCommand') { const { sendShowCommand } = await import('../show/launch.js'); sendShowCommand(args[0]); }
    else if (fn === 'startShow') { const { startShow } = await import('../show/launch.js'); await startShow({ from: args[0]?.from || 0 }); }
  } catch (e) { console.warn('macro ui', fn, e); }
}

/** Puts the macro's document into the store (one undo step per run: mergeKey). */
function applyDoc(c, nd, media = []) {
  if (!nd || !store.doc) return;
  // new pictures (Shapes.AddPicture with a data: URL) get real media ids
  let json = JSON.stringify(nd);
  for (const m of media || []) {
    try {
      const { data, mime } = dataUrlToBytes(m.dataUrl);
      const id = store.addMedia(data, mime, 'macro');
      (c.addedMedia ||= new Set()).add(id);
      json = json.split(`"${m.id}"`).join(`"${id}"`);
    } catch (e) { console.warn('macro picture', e); }
  }
  const next = normalizeDoc(JSON.parse(json));
  const autosize = [];
  store.change(c.label, (doc) => {
    const keepMacros = doc.macros;
    const keepMedia = doc.media;
    for (const k of Object.keys(doc)) delete doc[k];
    Object.assign(doc, next);
    if (keepMacros) doc.macros = keepMacros; else delete doc.macros;
    doc.media = { ...keepMedia };
    for (const [id, v] of Object.entries(next.media || {})) if (store.media.has(id)) doc.media[id] = v;
    for (const s of doc.slides) for (const e of s.elements) if (e._macroAutoSize) autosize.push(e.id);
  }, { mergeKey: `macro:${c.runId}` });
  c.applied = true;
  if (!store.doc.slides.some((s) => s.id === store.slideId)) store.goto(store.doc.slides[0].id);
  store.emit('slide');
  if (autosize.length) fixPictureSizes(c, autosize);
  if (showState.running) pushToShow(c);
}

function fixPictureSizes(c, ids) {
  for (const id of ids) {
    let el = null;
    for (const s of store.doc.slides) { el = s.elements.find((e) => e.id === id); if (el) break; }
    if (!el) continue;
    const img = new Image();
    img.onload = () => store.change(c.label, (doc) => {
      for (const s of doc.slides) {
        const e = s.elements.find((x) => x.id === id);
        if (!e) continue;
        const k = Math.min(1, (doc.size.w * 0.8) / img.naturalWidth, (doc.size.h * 0.8) / img.naturalHeight);
        e.w = Math.round(img.naturalWidth * k); e.h = Math.round(img.naturalHeight * k);
        delete e._macroAutoSize;
      }
    }, { mergeKey: `macro:${c.runId}` }) ?? (showState.running && pushToShow(c));
    img.onerror = () => store.change(c.label, (doc) => { for (const s of doc.slides) for (const e of s.elements) if (e.id === id) delete e._macroAutoSize; }, { mergeKey: `macro:${c.runId}` });
    img.src = store.mediaUrl(el.media);
  }
}

/** A slide show that is running sees the macro's changes. */
export function showDocCommand(c) {
  // the desktop audience window has its own media table: send the pictures this run added (bytes)
  const media = [...(c?.addedMedia || [])].map((id) => { const m = store.media.get(id); return m ? { id, mime: m.mime, b64: bytesToBase64(m.data) } : null; }).filter(Boolean);
  return { cmd: 'macroDoc', doc: JSON.parse(JSON.stringify(store.doc)), media };
}
async function pushToShow(c) {
  try { const { sendShowCommand } = await import('../show/launch.js'); sendShowCommand(showDocCommand(c)); } catch { /* */ }
}

function finish(c, m) {
  if (current !== c) return;
  clearInterval(c.timer);
  current = null;
  try { c.worker?.terminate(); } catch { /* */ }
  if (m.doc && !m.error?.kind?.startsWith?.('compile')) applyDoc(c, m.doc, m.media);
  const result = { ok: !m.error, error: m.error || null, stopped: !!m.stopped, entry: c.entry };
  bus.emit('done', result);
  bus.emit('state', null);
  c.resolve(result);
}

// ───────────── slide show: Action Settings › Run macro ─────────────
/** Runs a macro from a slide-show action (mouse click / mouse over); security rules apply. */
export async function runFromShow(name) {
  if (!name) return;
  const r = await run(name, { fromShow: true });
  if (r.error && r.error.kind !== 'security') {
    const { alertBox } = await import('../editor/dialogs.js');
    alertBox(r.error.message, { kind: 'error', title: t('mac.errorTitle'), detail: r.error.line ? t('mac.errorAt', { module: r.error.module, line: r.error.line }) : '' });
  }
}
