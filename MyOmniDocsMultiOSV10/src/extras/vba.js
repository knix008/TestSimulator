// VBA projects of documents: what is in them (the macro editor shows and changes it), and running them.
// The language and its objects live in Rust (crates/vba, crates/vbahost; calls vba.*); this side hands
// over the document and its selection, shows what comes back (cells, text, slides, output, forms) and
// answers the questions a macro asks (message boxes, files the user picks, forms).
//
// A run goes in short slices, so the page stays alive and Stop ends any loop. Nothing of a file runs
// before the user has allowed its macros (macros.js: the message bar and the trust settings).
import { H, core, typeOf, uid, sleep } from './host.js';
import * as native from '../platform/native.js';
import { broadcast } from './bridge.js';
import { t, getLanguage as lang } from '../i18n.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { formDialog, confirmDialog } from '../ui/dialog.js';
import { inputBox, messageBox } from './vbaboxes.js';
import { closeForms, pictureOfForm, showForms, waitFor } from './vbaforms.js';
import { openPrint } from '../ui/printwindow.js';
import { disk, docAsks, docOf, granted, keyOf, nameOf, newGrants, othersOf } from './vbadocs.js';
import { endActs } from './vbaacts.js';
import * as later from './vbalater.js';
import { layoutOf, placeOf } from './vbalayout.js';
import { noteMacros } from '../sheet/changes.js';
import { addinKey, addinPayload } from '../sheet/addins.js';

const DIRS = { word: 'word', sheet: 'xl', slide: 'ppt' };
/** Formats a VBA project can be saved in. */
export const VBA_FORMATS = new Set(['docm', 'xlsm', 'xlsb', 'pptm', 'ppsm', 'potm', 'doc', 'xls', 'ppt', 'pps', 'pot']);

const states = new WeakMap();
const stateOf = (doc) => {
  if (!states.has(doc)) states.set(doc, { id: uid(), info: null, read: '', loaded: '', password: null, macros: [], procs: [], handlers: new Set(), errors: [] });
  return states.get(doc);
};

const part = (doc) => `${DIRS[typeOf(doc)]}/vbaProject.bin`;
/** The project's bytes (base64), or null. */
export const projectOf = (doc) => doc?.vba?.files?.[part(doc)] ?? null;
export const hasVba = (doc) => Boolean(projectOf(doc));
const allowed = (doc) => doc.macrosEnabled !== false;
const now = () => Date.now();
const clock = () => { const d = new Date(); const tz = -d.getTimezoneOffset(); return { now: d.getTime(), tz, clock: (d.getTime() + tz * 60000) / 86400000 + 25569, lang: lang(), window: [innerWidth * 0.75, innerHeight * 0.75] }; };

// ───────────────────────── reading, showing and changing a project

/** The modules as the editor shows them. */
export async function info(doc) {
  const data = projectOf(doc);
  if (!data) return null;
  const s = stateOf(doc);
  if (s.read !== data || !s.info) {
    s.info = await core('vba.read', { data, ...(s.password ? { password: s.password } : {}) });
    s.read = data;
  }
  return s.info;
}

/** Opens a project that is locked for viewing. */
export async function unlock(doc, password) {
  const s = stateOf(doc);
  s.password = password;
  s.read = '';
  const i = await info(doc);
  if (!i?.open) s.password = null;
  return Boolean(i?.open);
}

/** Puts new bytes in: the signatures no longer fit, the document is unsaved. */
function replaceProject(doc, data, supplement = null) {
  const dir = DIRS[typeOf(doc)];
  const files = { [part(doc)]: data };
  if (dir === 'word' && supplement) files['word/vbaData.xml'] = supplement;
  doc.vba = { dir, files };
  doc.hadExtras = true;
  if (doc.editor) doc.editor.dirty = true; else doc.typingDirty = true;
  H.renderAll?.();
}

/** The bytes of a project with nothing but the document's own modules. */
async function emptyProject(doc) {
  const type = typeOf(doc);
  const documents = type === 'word' ? ['ThisDocument'] : type === 'sheet' ? ['ThisWorkbook', ...doc.editor.book.sheets.map((_, i) => `Sheet${i + 1}`)] : [];
  return (await core('vba.create', { host: DIRS[type], documents, codePage: lang() === 'ko' ? 949 : 1252 })).data;
}

/** A new project for a document that has none. */
export async function create(doc) {
  if (!DIRS[typeOf(doc)]) return false;
  if (projectOf(doc)) return true;
  replaceProject(doc, await emptyProject(doc));
  if (doc.macrosEnabled === undefined || !doc.macros?.length) doc.macrosEnabled = true; // the user's own work
  return true;
}

/** Saves the editor's modules ([{ name, was, kind, code }]) into the project. */
export async function saveModules(doc, modules) {
  if (run) throw new Error(t('macro.err.busy'));
  await putModules(doc, modules);
  await load(doc);
  return info(doc);
}

/** Writes the modules into the project, or into `base`: its bytes before a macro changed it. */
async function putModules(doc, modules, base = null) {
  const { password } = stateOf(doc);
  const before = base ? await core('vba.read', { data: base, ...(password ? { password } : {}) }) : await info(doc);
  if (!before?.open) throw new Error(t('macro.vba.locked'));
  const signed = before.signed || Object.keys(doc.vba?.files ?? {}).some((n) => /signature/i.test(n));
  const r = await core('vba.write', { data: base ?? projectOf(doc), modules });
  replaceProject(doc, r.data, r.supplement);
  if (typeOf(doc) === 'sheet') {
    const plain = (code) => String(code ?? '').replace(/\r\n?/g, '\n').trimEnd();
    const was = new Map(before.modules.map((m) => [m.name, plain(m.code)]));
    const list = modules.filter((m) => !m.was || !was.has(m.was)).map((m) => ({ name: m.name, what: 'added' }));
    list.push(...modules.filter((m) => m.was && was.has(m.was) && (m.was !== m.name || was.get(m.was) !== plain(m.code))).map((m) => ({ name: m.name, what: 'changed' })));
    list.push(...[...was.keys()].filter((n) => !modules.some((m) => m.was === n)).map((name) => ({ name, what: 'removed' })));
    noteMacros(doc.editor, list);
  }
  if (signed) H.notify('warning', t('macro.vba.signatureGone'));
  if (r.lost) H.notify('warning', t('macro.vba.charactersLost', { list: r.lost }));
}

/** What the form designer asks the core. */
export const formCall = (method, args) => core(method, args);

/** Compiles the project for running; nothing of it runs by this. */
export async function load(doc) {
  const data = projectOf(doc);
  const s = stateOf(doc);
  if (!data) { s.loaded = ''; s.macros = []; s.errors = []; s.handlers = new Set(); return s; }
  const key = `${data.length}:${data.slice(-200)}:${doc.editor?.id ?? ''}:${allowed(doc)}:${lang()}:${typeOf(doc) === 'sheet' ? addinKey() : ''}`;
  if (s.loaded === key && s.data === data) return s;
  const r = await core('vba.load', { id: s.id, host: typeOf(doc), data, book: doc.editor?.id, functions: allowed(doc), ...(typeOf(doc) === 'sheet' ? { addins: addinPayload() } : {}), ...clock() });
  Object.assign(s, { loaded: key, data, macros: r.macros ?? [], procs: r.procs ?? [], handlers: new Set(r.handlers ?? []), errors: r.errors ?? [], functions: r.functions ?? [] });
  if (r.delta && doc.editor) { doc.editor.merge(r.delta); doc.editor.tellViews?.(r.delta); }
  if (formsOf === doc || !formsOf) closeForms();
  later.forget(doc);
  return s;
}

/** The macros a list offers: { id, name, module, code, key, qat, … } like macros.js's own. */
export function macrosOf(doc) {
  if (!doc || !hasVba(doc)) return [];
  const s = stateOf(doc);
  const many = new Set(s.macros.map((m) => m.name.toLowerCase()).filter((n, i, all) => all.indexOf(n) !== i));
  return s.macros.map((m) => {
    const id = `vba:${m.module}.${m.name}`;
    const own = doc.vbaKeys?.[id] ?? {};
    return { id, name: many.has(m.name.toLowerCase()) ? `${m.module}.${m.name}` : m.name, proc: m.name, module: m.module, line: m.line, vba: true, code: '', scope: 'document', key: own.key ?? m.key ?? '', qat: Boolean(own.qat), disabled: !allowed(doc) };
  });
}

/** A macro by a name as a button or shape holds it: "Book.xlsm!Module1.Fill", "Fill". */
export function findByName(doc, name) {
  const want = String(name ?? '').split('!').pop().replace(/^'|'$/g, '').toLowerCase();
  return macrosOf(doc).find((m) => m.proc.toLowerCase() === want || `${m.module}.${m.proc}`.toLowerCase() === want) ?? null;
}

/** Keeps a macro's key and quick-access button (with the document). */
export function assign(doc, id, { key, qat }) {
  doc.vbaKeys = { ...(doc.vbaKeys ?? {}), [id]: { key: key ?? '', qat: Boolean(qat) } };
}

/** After a file was opened: what its project holds; its events when its macros are allowed already. */
export async function opened(doc) {
  if (!hasVba(doc)) return;
  try {
    await info(doc);
    await load(doc);
    // (A macro that opened it goes on first.)
    if (allowed(doc)) { const first = event(doc, { name: 'open' }); if (!run) await first; }
  } catch (error) {
    H.notify('warning', t('macro.vba.unreadable', { message: String(error?.message ?? error) }));
  }
}

/** The user allowed the macros: cells may call the functions, the opening event runs now. */
export async function enabled(doc) {
  if (!hasVba(doc)) return;
  await load(doc);
  await event(doc, { name: 'open' });
}

/** A document is closed. */
export function closed(doc) {
  const s = states.get(doc);
  if (!s) return;
  states.delete(doc);
  if (run?.doc === doc) run.stopping = true;
  later.forget(doc);
  if (s.loaded) core('vba.close', { id: s.id }).catch(() => {});
  if (formsOf === doc) { closeForms(); formsOf = null; }
}

/** Before a workbook is written: its sheets and the modules behind them belong together. */
export async function beforeBytes(doc, format) {
  if (typeOf(doc) !== 'sheet' || !hasVba(doc) || !['xlsx', 'xlsb', 'xls'].includes(format)) return;
  const r = await core('vba.sync', { data: projectOf(doc), book: doc.editor.id });
  if (!r.changed) return;
  const dirty = doc.editor.dirty;
  replaceProject(doc, r.data);
  doc.editor.dirty = dirty;
}

// ───────────────────────── a run

let run = null; // { doc, id, name, module, line, step, paused, stopping, output, locals, budget, message }
let queue = Promise.resolve();
let formsOf = null; // the document whose forms are on the screen
let acts = []; // what the user did in forms that the macro has not heard: [{ form, what }]
let heard = null; // wakes the run that waits for a form

export const running = () => Boolean(run);
export const runState = () => (run ? { running: true, vba: true, name: run.name, module: run.module, line: run.line, step: run.step, paused: Boolean(run.paused), output: run.output, locals: run.locals ?? [] } : { running: false });
let told = 0;
const report = (extra = {}) => { told = now(); broadcast('macro-state', { ...runState(), ...extra }); };

export function step() { if (!run?.paused) return false; run.step = true; run.paused(true); return true; }
export function resume() { if (!run) return false; run.step = false; run.paused?.(false); return true; }
/** The lines a run stops at: [{ module, line }]. */
export function setBreaks(list) { if (run) run.breaks = list ?? []; return true; }
export function stop() {
  if (!run) return false;
  run.stopping = true;
  later.forget(run.doc, { keys: false });
  run.paused?.(false);
  heard?.();
  endActs(run, disk);
  document.querySelector(':is([data-dialog="vbaMessage"], [data-dialog="vbaInput"]) .popup-head [data-dialog-button]')?.click();
  return true;
}

/** Runs a macro of the document. Resolves with { ok, error?, line?, module?, output, stopped? }. */
export function runMacro(doc, name, { step: stepping = false, args = [], breaks = [] } = {}) {
  if (run) return Promise.resolve({ ok: false, error: t('macro.err.busy') });
  return go(doc, String(name).split('.').pop(), (s, common) => core('vba.start', { id: s.id, macro: name, args, step: stepping, breaks, ...common }), { step: stepping, breaks });
}

/** The handlers of something that happened (they wait for a macro that runs). → { cancel } */
export function event(doc, what) {
  const s = states.get(doc);
  if (!s?.loaded || !allowed(doc) || !listens(doc, what.name)) return Promise.resolve({});
  const job = queue.then(async () => {
    while (run) await sleep(20);
    if (!states.has(doc)) return {};
    return go(doc, what.name, (st, common) => core('vba.start', { id: st.id, event: what, ...common }), { quiet: true });
  });
  queue = job.catch(() => {});
  return job.catch(() => ({}));
}

const HEARD_AS = { open: ['open', 'auto_open', 'autoopen'], new: ['new', 'autonew'], change: ['change', 'sheetchange'], selectionchange: ['selectionchange', 'sheetselectionchange'], activate: ['activate', 'sheetactivate'], deactivate: ['deactivate', 'sheetdeactivate'], calculate: ['calculate', 'sheetcalculate'], beforedoubleclick: ['beforedoubleclick', 'sheetbeforedoubleclick'], beforerightclick: ['beforerightclick', 'sheetbeforerightclick'], beforeclose: ['beforeclose', 'close', 'auto_close', 'autoclose'], activatebook: ['activate'] };
/** Whether a project has a procedure for an event. */
export function listens(doc, name) {
  const s = states.get(doc);
  if (!s?.loaded || !allowed(doc)) return false;
  return (HEARD_AS[name] ?? [name]).some((n) => s.handlers.has(n) || s.macros.some((m) => m.name.toLowerCase() === n));
}

async function go(doc, name, first, { step: stepping = false, breaks = [], quiet = false } = {}) {
  let s;
  run = { doc, name, module: '', line: 0, step: stepping, breaks, quiet, since: now(), paused: null, stopping: false, output: [''], locals: [], budget: 60000, message: null, changed: new Set(), files: new Map(), grants: newGrants(), place: '', after: [], ending: false, modules: new Map() };
  const me = run;
  let reply;
  try {
    s = await load(doc);
    run.id = s.id;
    shield(true);
    if (!quiet) report();
    const state = await documentState(doc, quiet);
    reply = await timed(() => first(s, { state, budget: run.budget, ...clock() }));
    reply = await drive(doc, s, reply);
  } catch (error) {
    reply = { status: 'failed', error: { message: String(error?.message ?? error), line: 0, module: '' } };
    core('vba.stop', { id: s?.id }).catch(() => {});
    closeForms();
  }
  const changed = me.changed.size > 0;
  for (const d of [...me.changed]) settle(d);
  endActs(me, disk);
  run = null;
  shield(false);
  const output = me.output.length && me.output[me.output.length - 1] === '' ? me.output.slice(0, -1) : me.output;
  const e = reply.error;
  if (me.ending && reply.status === 'stopped') reply = { status: 'done' }; // it closed its own document
  const result = reply.status === 'failed' ? { ok: false, vba: true, error: e.message, number: e.number, line: e.line, module: e.module, output, name } : reply.status === 'stopped' ? { ok: false, vba: true, stopped: true, error: t('macro.stopped'), line: me.line, module: me.module, output, name } : { ok: true, vba: true, output, name, cancel: Boolean(reply.cancel), idle: reply.status === 'idle' };
  if (!quiet || !result.ok) report({ result });
  if (reply.status === 'failed') H.notify('error', t('macro.vba.failed', { name: e.proc || name, module: e.module || '?', line: e.line || '?', message: e.message }));
  if (!quiet || changed) H.renderAll?.();
  // What the user did in a form beside the document while the macro ran.
  if (acts.length) flushForms(doc);
  for (const f of me.after) await f();
  for (const d of me.modules.keys()) if (H.state.docs.includes(d)) { await writeModules(me, d); await load(d).catch(() => {}); }
  return result;
}

/** The project as VBProject shows it; a document without one has its own modules, empty. */
const projectInfo = async (doc) => (DIRS[typeOf(doc)] ? (await info(doc)) ?? core('vba.read', { data: await emptyProject(doc) }) : null);

/** The modules a macro wrote (VBProject) go into the project: before it is saved, else when the macro has ended. */
async function writeModules(me, doc) {
  const change = me.modules.get(doc);
  if (!change || change.done) return;
  change.done = true;
  try {
    change.base ??= projectOf(doc) ?? await emptyProject(doc); // (the names the macro began with are those of these bytes)
    await putModules(doc, change.list, change.base);
  } catch (error) { H.notify('error', t('macro.act.projectFailed', { message: String(error?.message ?? error) })); }
}

/** A call, and how long it took: the next slice takes about 50 ms. */
async function timed(call) {
  const start = performance.now();
  const r = await call();
  const ms = Math.max(1, performance.now() - start);
  if (r?.status === 'more' && run) run.budget = Math.round(Math.min(20e6, Math.max(2000, run.budget * Math.min(4, 50 / ms))));
  return r;
}

async function drive(doc, s, first) {
  let r = first;
  for (;;) {
    await take(doc, r);
    const id = s.id;
    if (run.stopping && ['more', 'ask', 'paused'].includes(r.status)) { r = await core('vba.stop', { id }); continue; }
    if (r.status === 'more') {
      await sleep(0);
      const forms = acts;
      acts = [];
      r = await timed(() => core('vba.resume', { id, budget: run.budget, ...clock(), ...(forms.length ? { forms } : {}) }));
    } else if (r.status === 'ask') {
      const box = ['msgbox', 'inputbox'].includes(r.ask.kind);
      if (box) run.asked = (run.asked ?? 0) + 1;
      let answer;
      // What cannot be done is an error in the macro, which it may handle.
      try { answer = await (asks[r.ask.kind] ?? (() => null))(box ? { ...r.ask, stoppable: run.asked > 3 } : r.ask, doc); } catch (error) { answer = { error: String(error?.message ?? error), number: error?.number ?? 70 }; }
      if (box && answer === -1) run.stopping = true;
      if (run.stopping || run.ending) { r = await core('vba.stop', { id }); continue; }
      r = await timed(() => core('vba.answer', { id, answer: answer ?? null, budget: run.budget, ...clock() }));
    } else if (r.status === 'paused') {
      Object.assign(run, { module: r.module, line: r.line, locals: r.locals ?? [] });
      const stepping = await new Promise((resolve) => { run.paused = resolve; report(); shield(true); });
      run.paused = null;
      shield(true);
      report();
      if (!run.stopping) r = await timed(() => core('vba.resume', { id, step: stepping, breaks: run.breaks, budget: run.budget, ...clock() }));
      else r = await core('vba.stop', { id });
    } else return r;
  }
}

/** What a reply brings: output, forms, the document, the selection. */
async function take(doc, r) {
  if (!r) throw new Error('no answer');
  if (r.output) {
    const lines = r.output.replace(/\r\n?/g, '\n').split('\n');
    run.output[run.output.length - 1] += lines[0];
    run.output.push(...lines.slice(1));
    if (run.output.length > 5000) run.output.splice(0, run.output.length - 5000);
    if (now() - told > 100) report();
  }
  if (r.message !== undefined && r.message !== run.message) { run.message = r.message; shield(true); }
  await takeDocument(doc, r);
  for (const d of r.docs ?? []) { const other = docOf(d.key); if (other) await takeDocument(other, d); }
  if (r.front) { const front = docOf(r.front); if (front && front !== H.activeDoc()) await H.activate(front); }
  if (r.forms) { formsOf = r.forms.length ? doc : null; showForms(r.forms, (form, what) => acted(doc, form, what)); }
  for (const w of r.wishes ?? []) wish(doc, w);
}

/** A document as the macro left it. */
async function takeDocument(doc, r) {
  const e = doc.editor;
  if (r.delta) {
    e.merge(r.delta);
    e.dirty = true;
    e.ctx.changed(e);
    e.tellViews?.(r.delta);
    run.changed.add(doc);
  }
  if (r.pres) {
    if (!run.changed.has(doc)) e.replace('macro', r.pres);
    else { e.pres = r.pres; e.index = Math.max(0, Math.min(e.index, r.pres.slides.length - 1)); e.selection = []; e.layout(); e.ctx.changed(e); }
    run.changed.add(doc);
    if (doc === H.activeDoc()) document.dispatchEvent(new CustomEvent('macro-slides', { detail: r.pres }));
  }
  if (r.model) {
    await showModel(doc, r.model);
    if (r.changed) run.changed.add(doc);
  } else if (r.selection) showSelection(doc, r.selection);
}

/** What a macro changed in a text becomes a step of its history. */
function settle(doc) {
  if (!run?.changed.has(doc)) return;
  run.changed.delete(doc);
  if (typeOf(doc) === 'word' && H.state.docs.includes(doc)) H.commitDoc(doc, 'macro');
}

// ───────────────────────── the document and its selection, there and back

const MARK = '_macro_selection';

/** The state of the document a run begins with. */
async function documentState(doc, quiet) {
  const type = typeOf(doc);
  const named = { key: keyOf(doc), name: nameOf(doc), path: doc.path && !doc.web ? native.dirOf(doc.path) : '', user: H.settings().author || '', screen: [screen.width, screen.height], ...(doc === run?.doc ? { docs: othersOf(doc) } : {}) };
  if (type === 'sheet') {
    const e = doc.editor;
    // A handler that runs while the next entry is typed leaves that entry alone.
    if (!quiet && e.mode !== 'ready') await e.commitEdit(0, 0, { stay: true });
    await e.shapes?.settled?.();
    const sel = e.sel;
    return { ...named, selection: { sheet: e.sheetIndex, ranges: sel.ranges, r: sel.active.r, c: sel.active.c } };
  }
  if (type === 'slide') {
    const e = doc.editor;
    if (e.editing) e.finishEditing();
    return { ...named, pres: e.pres, selection: { slide: e.index, shapes: e.selection, text: null, list: e.view === 'sorter' } };
  }
  H.flushTyping?.();
  const v = doc.view;
  const pages = [...v.body.children].map((el) => v.pageOf(el) + 1);
  const take = markSelection(doc);
  let model;
  try { model = H.modelOf(doc); } finally { take(); }
  return { ...named, model: await model, pages, pageCount: v.pages, live: true };
}

/** Puts the caret into the text as an empty bookmark; gives a function that takes it out again. */
function markSelection(doc) {
  const body = doc.view.body;
  const sel = getSelection();
  let range = doc === H.activeDoc() && sel.rangeCount && body.contains(sel.anchorNode) ? sel.getRangeAt(0) : null;
  if (!range) { const last = H.lastRange?.(); if (last && body.contains(last.startContainer) && body.contains(last.endContainer)) range = last; }
  if (!range) return () => {};
  const places = [[range.startContainer, range.startOffset, 'bm:'], [range.endContainer, range.endOffset, 'bme:']];
  const fixed = (n) => { const el = (n.nodeType === 1 ? n : n.parentElement)?.closest('[contenteditable="false"]'); return Boolean(el) && body.contains(el); };
  if (places.some(([n]) => fixed(n))) return () => {};
  const back = range.cloneRange();
  const undo = [];
  // The end first: the start stays where it is.
  for (const [node, offset, what] of places.reverse()) {
    const span = document.createElement('span');
    span.className = 'field';
    span.dataset.field = what + MARK;
    if (node.nodeType === 3) {
      const tail = node.splitText(offset);
      tail.before(span);
      undo.unshift(() => { span.remove(); node.data += tail.data; tail.remove(); });
    } else {
      node.insertBefore(span, node.childNodes[offset] ?? null);
      undo.unshift(() => span.remove());
    }
  }
  return () => {
    undo.forEach((f) => f());
    if (doc === H.activeDoc() && back.startContainer.isConnected) {
      const r = document.createRange();
      try { r.setStart(places[1][0], places[1][1]); r.setEnd(places[0][0], places[0][1]); sel.removeAllRanges(); sel.addRange(r); } catch { /* the text is not there any more */ }
    }
  };
}

/** Shows the document a macro made, with the caret where the macro left it. */
async function showModel(doc, model) {
  const v = doc.view;
  const top = v.el.scrollTop;
  const parts = await core('toEditor', { doc: model });
  doc.model = model;
  v.doc = model;
  v.load(model, parts);
  await H.drawGraphics?.(v); // charts a macro made or changed
  v.el.scrollTop = top;
  const marks = ['bm:', 'bme:'].map((p) => v.body.querySelector(`[data-field="${p}${MARK}"]`));
  if (!marks[0]) return;
  const range = document.createRange();
  range.setStartAfter(marks[0]);
  range.setEndBefore(marks[1] ?? marks[0]);
  if (!marks[1]) range.collapse(true);
  const ends = [marks[0], marks[1] ?? marks[0]];
  const parents = ends.map((m) => m.parentElement);
  marks.forEach((m) => m?.remove());
  for (const p of new Set(parents)) {
    // The pieces of text on both sides of a mark are one again; the range moves along.
    for (let n = p.firstChild; n; n = n.nextSibling) {
      while (n.nodeType === 3 && n.nextSibling?.nodeType === 3) {
        const next = n.nextSibling;
        const at = n.data.length;
        const index = [...p.childNodes].indexOf(next);
        const move = (node, offset) => (node === next ? [n, at + offset] : node === p && offset === index ? [n, at] : node === p && offset > index ? [p, offset - 1] : [node, offset]);
        const [a, b] = [move(range.startContainer, range.startOffset), move(range.endContainer, range.endOffset)];
        n.data += next.data;
        next.remove();
        range.setStart(...a);
        range.setEnd(...b);
      }
    }
    if (!p.childNodes.length) p.appendChild(document.createElement('br'));
  }
  if (doc !== H.activeDoc()) return;
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  H.rememberRange?.();
  const y = v.caretY?.();
  if (y !== null && y !== undefined && (y * v.zoom < v.el.scrollTop || y * v.zoom > v.el.scrollTop + v.el.clientHeight - 30)) v.el.scrollTop = Math.max(0, y * v.zoom - v.el.clientHeight / 3);
}

function showSelection(doc, s) {
  const e = doc.editor;
  if (!e) return;
  if (typeOf(doc) === 'sheet') {
    if (s.sheet !== e.sheetIndex) {
      e.sheetIndex = Math.min(s.sheet, e.book.sheets.length - 1);
      e.renderTabs();
      e.updateSpacer();
      e.placeObjects();
    }
    Object.assign(e.sel, { active: { r: s.r, c: s.c }, anchor: { r: s.r, c: s.c }, ranges: s.ranges });
    moving = true;
    e.afterSelect();
    setTimeout(() => { moving = false; }, 90);
    return;
  }
  if (s.slide !== e.index && e.pres.slides[s.slide]) e.go(s.slide);
  const ids = (s.shapes ?? []).filter((id) => e.find(id));
  if (ids.join() !== e.selection.join()) e.select(ids);
}

// ───────────────────────── questions

/** "Text files (*.txt),*.txt,All,*.*" → the extensions. */
function extensions(filter) {
  const list = [...String(filter ?? '').matchAll(/\*\.([A-Za-z0-9*]+)/g)].map((m) => m[1].toLowerCase());
  return [...new Set(list.length ? list : ['*'])];
}
/** The system's file dialogs and the disk; the tests answer for them. */
export const pickers = disk;
const picker = disk;

const asks = {
  ...docAsks({ run: () => run, stateFor: (doc) => documentState(doc, true), settle, modules: projectInfo, write: (doc) => writeModules(run, doc) }),
  msgbox: (q) => messageBox(q),
  inputbox: (q) => inputBox(q),
  wait: async (q) => { const end = now() + Math.max(0, Number(q.ms) || 0); while (now() < end && !run.stopping) await sleep(Math.min(100, end - now())); return true; },
  form: async (q) => {
    waitFor(q.id);
    shield(true, true);
    try {
      for (;;) {
        const i = acts.findIndex((a) => a.form === q.id);
        if (i >= 0) return acts.splice(i, 1)[0].what;
        if (run.stopping) return null;
        await new Promise((resolve) => { heard = resolve; });
        heard = null;
      }
    } finally { waitFor(null); shield(true); }
  },
  /** PrintForm: the form as it stands goes to the app's print window, where the user decides. */
  printForm: async (q) => { const picture = pictureOfForm(q.id); if (!picture) return false; await openPrint({ kind: 'drawing', ...picture, title: run.doc.name }); return true; },
  putText: async (q) => { await native.clipboardWrite(String(q.text ?? '')).catch(() => {}); return true; },
  getText: async () => { try { return native.desktop ? (await native.clipboardReadAll()).text : await navigator.clipboard.readText(); } catch { return null; } },
  openName: async (q) => {
    const files = await picker.choose([{ name: q.title || t('filter.all'), extensions: extensions(q.filter) }], { multiple: Boolean(q.many) });
    for (const f of files) { run.files.set(f.path, f); granted(run, 'read', f.path); } // reading them needs no second question
    return files.length ? files.map((f) => f.path) : null;
  },
  saveName: async (q) => {
    const ext = extensions(q.filter)[0];
    const name = q.name || doc0Name(ext);
    const path = disk.on ? await picker.savePath(name, [{ name: q.title || t('filter.all'), extensions: [ext] }]) : (await inputBox({ prompt: q.title || t('macro.vba.saveName'), default: name }));
    if (path && disk.on) granted(run, 'write', path);
    return path;
  },
  folder: async () => { const path = await picker.folder(); if (path) for (const k of ['read', 'write']) run.grants[k].folders.push(path); return path; },
  /** Where lines and pages of a text begin; where a place of it is. */
  layout: async (q) => layoutOf(q.doc ? docOf(q.doc) : run.doc),
  placeOf: async (q) => placeOf(q.doc ? docOf(q.doc) : run.doc, q.model, showModel),
  /** The letters of a mail merge go to the printer through the app's own dialog. */
  printModel: async (q) => Boolean(await H.printModel(q.model, run.doc.name)),
  pdf: (q) => ask('exportPdf', q),
  print: (q) => ask('print', q),
  link: async (q) => {
    const url = String(q.url ?? '');
    if (!/^(https?:|mailto:)/i.test(url)) return null;
    if ((await confirmDialog({ title: t('macro.box'), message: t('macro.vba.openLink'), detail: url, icon: 'macroVba' })) !== 'yes') return null;
    native.openExternal(url);
    return true;
  },
};
const doc0Name = (ext) => `${String(run.doc.name).replace(/\.[^.]+$/, '')}.${ext === '*' ? 'txt' : ext}`;
/** Printing and PDF go through the app's own dialogs, where the user decides. */
async function ask(command, q) {
  const doc = q.doc ? docOf(q.doc) : run.doc;
  settle(doc);
  if (doc !== H.activeDoc()) await H.activate(doc);
  await H.runAwait(command);
  return true;
}

// A macro that starts by itself (a time, a timer, a key) waits for the one that runs.
later.serve((doc, macro, args = []) => {
  const job = queue.then(async () => {
    while (run) await sleep(20);
    if (!states.has(doc) || !allowed(doc)) return { ok: false };
    return go(doc, String(macro).split('.').pop(), (s, common) => core('vba.start', { id: s.id, macro, args, ...common }), { quiet: args.length > 0 });
  });
  queue = job.catch(() => {});
  return job.catch(() => ({ ok: false }));
});
export const waiting = (doc) => later.waiting(doc);
/** A key a macro took with Application.OnKey. */
export const keyFirst = (doc, key) => Boolean(doc) && !run && allowed(doc) && later.pressed(doc, key);

/** What a macro wants without an answer. */
function wish(doc, w) {
  if (w.kind === 'modules') { const d = w.doc ? docOf(w.doc) : doc; if (d && H.settings().macroProject) run.modules.set(d, { ...run.modules.get(d), list: w.modules, done: false }); }
  if (w.kind === 'ontime') later.onTime(doc, w);
  if (w.kind === 'onkey') later.onKey(doc, w);
  if (w.kind === 'timer') { const name = String(w.macro ?? '').split('.').pop().toLowerCase(); later.timer(doc, w, states.get(doc)?.procs.find((p) => p.name.toLowerCase() === name)?.params === 4 ? [0] : []); }
  if (w.kind === 'beep') later.beep();
  if (w.kind === 'show' && !document.querySelector('.slideshow')) { doc.editor.go(w.slide ?? 0); H.run('sl.showCurrent'); }
  if (w.kind === 'showGoto') document.dispatchEvent(new CustomEvent('macro-show', { detail: { slide: w.slide } }));
  if (w.kind === 'showEnd') document.dispatchEvent(new CustomEvent('macro-show', { detail: { end: true } }));
}

// ───────────────────────── forms beside the document

function acted(doc, form, what) {
  acts.push({ form, what });
  if (run) heard?.();
  else flushForms(doc);
}

/** No macro runs: what was done in a form starts its handlers. */
function flushForms(doc) {
  queue = queue.then(async () => {
    while (acts.length && !run && formsOf === doc) {
      const { form, what } = acts.shift();
      await go(doc, t('macro.vba.form'), (s, common) => core('vba.form', { id: s.id, form, what, ...common }), { quiet: true });
    }
    if (!run && formsOf !== doc) acts = [];
  }).catch(() => {});
}

// ───────────────────────── while it runs: the page takes no other changes

/** A handler of an event is mostly done at once: the page stays in the user's hands for that moment. */
const blocks = () => Boolean(run) && (!run.quiet || Boolean(run.paused) || now() - run.since > 250);

// Over a slide show in full screen only what is inside the show is seen: the boxes of a macro go there.
const inShow = new MutationObserver((changes) => {
  const show = document.querySelector('.slideshow');
  if (!show || !run) return;
  for (const c of changes) for (const el of c.addedNodes) if (el.matches?.('.dialog-overlay, .vba-form')) show.append(el);
});

let shown = 0;
/** The layer over the page with what runs and Stop. It stays clear while a form is used. */
function shield(on, quiet = false) {
  let el = document.querySelector('.macro-shield');
  if (!on) { el?.remove(); clearTimeout(shown); inShow.disconnect(); return; }
  if (!el) {
    el = document.createElement('div');
    el.className = 'macro-shield';
    el.innerHTML = `<div class="macro-running-bar" role="status">${icon('macroVba')}<span class="grow"></span><button type="button" class="small-button" data-shield="stop" title="${escapeHtml(t('macro.stop'))}">${icon('macroStop')}<span>${escapeHtml(t('macro.vba.stop'))}</span></button></div>`;
    el.addEventListener('click', (event) => { if (event.target.closest('[data-shield="stop"]')) stop(); });
    if (run?.quiet) { el.classList.add('brief'); setTimeout(() => el.classList.remove('brief'), 250); }
    (document.querySelector('.slideshow') ?? document.body).appendChild(el);
    inShow.observe(document.body, { childList: true });
    // A short macro comes and goes without a flicker.
    shown = setTimeout(() => el.classList.add('slow'), 400);
  }
  el.classList.toggle('quiet', quiet);
  el.querySelector('.grow').textContent = run?.message || (run?.paused ? t('macro.pausedAt', { line: run.line }) : t('macro.vba.running', { name: run?.name ?? '' }));
}
addEventListener('keydown', (event) => {
  if (!blocks() || document.querySelector('.dialog-overlay:not(.modeless)') || event.target.closest?.('.vba-form, .dialog-overlay')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === 'Escape' || event.key === 'Cancel' || event.key === 'Pause') stop();
}, true);

// ───────────────────────── what happens in a spreadsheet

let moving = false; // the macro moves the selection itself

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const inputOf = (cell) => (cell ? cell.i ?? cell.v ?? '' : '');

/** The changed cells as few rectangles. */
function rectangles(cells) {
  const list = [...cells.values()];
  if (!list.length) return [];
  const box = { r1: Math.min(...list.map((x) => x.r)), c1: Math.min(...list.map((x) => x.c)), r2: Math.max(...list.map((x) => x.r)), c2: Math.max(...list.map((x) => x.c)) };
  if ((box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) === list.length || list.length > 2000) return [box];
  const out = [];
  for (const { r, c } of list.sort((a, b) => a.r - b.r || a.c - b.c)) {
    const last = out[out.length - 1];
    if (last && last.r1 === r && last.c2 === c - 1) last.c2 = c; else out.push({ r1: r, c1: c, r2: r, c2: c });
  }
  return out;
}

/** Wraps a new spreadsheet editor: its changes, moves and clicks reach the macros that listen. */
export function watchSheet(doc) {
  const e = doc.editor;
  const { apply, merge, bytes, showSheet, onDoubleClick, onContextMenu, ctx } = e;
  let note = null; // writes down the cells a change of the user's changes
  e.merge = function heardMerge(delta) {
    if (note) {
      for (const x of delta?.cells ?? []) { const s = x.sheet ?? this.sheetIndex; if (!same(inputOf(this.cell(x.r, x.c, s)), inputOf(x))) note(s, x.r, x.c); }
      for (const x of delta?.cleared ?? []) { const s = x.sheet ?? this.sheetIndex; if (inputOf(this.cell(x.r, x.c, s)) !== '') note(s, x.r, x.c); }
    }
    return merge.call(this, delta);
  };
  e.apply = async function heardApply(label, ops, ...rest) {
    const wants = hasVba(doc) && (listens(doc, 'change') || listens(doc, 'calculate') || listens(doc, 'newsheet'));
    if (!wants) return apply.call(this, label, ops, ...rest);
    const sheets = this.book.sheets.length;
    const changed = new Map(); // sheet → cells
    const mine = (sheet, r, c) => { if (!changed.has(sheet)) changed.set(sheet, new Map()); changed.get(sheet).set(`${r},${c}`, { r, c }); };
    note = mine;
    let ok;
    try { ok = await apply.call(this, label, ops, ...rest); } finally { if (note === mine) note = null; }
    if (!ok) return ok;
    for (const op of ops ?? []) if (op.op === 'set') mine(op.sheet ?? this.sheetIndex, op.r, op.c); // the same value again is an entry too
    if (this.book.sheets.length > sheets && ops?.some((op) => ['addSheet', 'copySheet'].includes(op.op))) event(doc, { name: 'newsheet', sheet: this.sheetIndex });
    for (const [sheet, cells] of changed) event(doc, { name: 'change', sheet, ranges: rectangles(cells) });
    if (changed.size) event(doc, { name: 'calculate', sheet: this.sheetIndex });
    return ok;
  };
  e.bytes = async function syncedBytes(format) { await beforeBytes(doc, format); return bytes.call(this, format); };
  e.showSheet = function heardShow(index, ...rest) {
    const before = this.sheetIndex;
    showSheet.call(this, index, ...rest);
    if (this.sheetIndex === before) return;
    if (listens(doc, 'deactivate')) event(doc, { name: 'deactivate', sheet: before });
    if (listens(doc, 'activate')) event(doc, { name: 'activate', sheet: this.sheetIndex });
  };
  const ranges = (ed) => ({ sheet: ed.sheetIndex, ranges: ed.sel.ranges, r: ed.sel.active.r, c: ed.sel.active.c });
  // Before… events can keep the app from doing what it would do.
  e.onDoubleClick = function heardDouble(ev) {
    const h = this.hit(this.viewPoint(ev).x, this.viewPoint(ev).y);
    if (h.header || !listens(doc, 'beforedoubleclick')) { onDoubleClick.call(this, ev); return; }
    event(doc, { name: 'beforedoubleclick', sheet: this.sheetIndex, r: h.r, c: h.c }).then((r) => { if (!r.cancel) onDoubleClick.call(this, ev); });
  };
  e.onContextMenu = function heardMenu(ev) {
    ev.preventDefault();
    const h = this.hit(this.viewPoint(ev).x, this.viewPoint(ev).y);
    if (h.header || !listens(doc, 'beforerightclick')) { onContextMenu.call(this, ev); return; }
    event(doc, { name: 'beforerightclick', sheet: this.sheetIndex, r: h.r, c: h.c }).then((r) => { if (!r.cancel) onContextMenu.call(this, ev); });
  };
  let at = '';
  e.ctx = Object.assign(Object.create(ctx), {
    refresh(ed, what) {
      ctx.refresh(ed, what);
      if (what !== 'selection' || !listens(doc, 'selectionchange')) return;
      const place = JSON.stringify(ranges(ed));
      if (place === at) return;
      at = place;
      if (!moving && (!run || run.quiet)) event(doc, { name: 'selectionchange', ...ranges(ed) });
    },
  });
}

const seen = new WeakSet();
const ADDED = { sheet: ['newworkbook', 'workbookopen'], word: ['newdocument', 'documentopen'], slide: ['newpresentation', 'presentationopen'] };
/** Documents that came since the last look: macros of others may listen to the application's events. */
export function noticeDocuments() {
  for (const doc of H.state?.docs ?? []) {
    if (seen.has(doc)) continue;
    seen.add(doc);
    const name = ADDED[typeOf(doc)]?.[doc.path ? 1 : 0];
    if (name) for (const other of H.state.docs) if (other !== doc && typeOf(other) === typeOf(doc) && listens(other, name)) event(other, { name, doc: keyOf(doc) });
  }
}

/** Before a document is closed or saved: a handler may say no. → false keeps it. */
export async function mayClose(doc) {
  if (!hasVba(doc) || !listens(doc, 'beforeclose')) return true;
  return !(await event(doc, { name: 'beforeclose' })).cancel;
}
export async function maySave(doc, as) {
  if (run || !hasVba(doc) || !listens(doc, 'beforesave')) return true;
  return !(await event(doc, { name: 'beforesave', as })).cancel;
}
export const saved = (doc) => { if (!run && hasVba(doc) && listens(doc, 'aftersave')) event(doc, { name: 'aftersave' }); };

/** Asks for the password of a locked project (the editor). */
export async function askPassword(doc) {
  const v = await formDialog({ title: t('macro.vba.passwordTitle'), icon: 'lock', fields: [{ id: 'password', label: t('macro.vba.password'), icon: 'lock', type: 'password', value: '', autofocus: true }], note: t('macro.vba.passwordNote') });
  if (!v) return false;
  if (await unlock(doc, v.password)) return true;
  H.notify('warning', t('macro.vba.passwordWrong'));
  return false;
}
