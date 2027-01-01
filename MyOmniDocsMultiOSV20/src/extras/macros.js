// Macros: JavaScript run in a sandbox (sandbox.js) against an object model of the active editor.
//   · the recorder writes commands run, text typed and cells set as a script;
//   · macros are kept for the user (this computer) or in the document (a part of its package);
//   · macros in a file that was opened stay off until enabled on the message bar (Trust settings);
//   · the VBA project of a file made by another program is shown, edited and run too (vba.js), under
//     the same rules, and kept when the file is saved in a format that can hold it;
//   · a macro can have a shortcut key, a button on the quick-access part of the tool bar, or run from
//     a spreadsheet form button.
import { H, typeOf, uid, desktop } from './host.js';
import { WORKER_SOURCE } from './sandbox.js';
import * as vba from './vba.js';
import { broadcast, handle } from './bridge.js';
import { t } from '../i18n.js';
import { parseRange, cellName, rangeName } from '../sheet/refs.js';
import { noteMacros } from '../sheet/changes.js';
import { plainText } from '../slide/render.js';
import { alertDialog, formDialog, confirmDialog } from '../ui/dialog.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../ui/dom.js';

const APP_KEY = 'myomnidocs.macros';
const store = () => globalThis.localStorage;

// ───────────────────────── where macros are kept

export function appMacros() {
  try { return JSON.parse(store()?.getItem(APP_KEY) ?? '[]').filter((m) => m && m.id && typeof m.code === 'string'); } catch { return []; }
}
function storeApp(list) { try { store()?.setItem(APP_KEY, JSON.stringify(list)); } catch { /* full */ } }

/** Every macro the active document can run: its own (when enabled) and the user's. */
export function allMacros(doc = H.activeDoc()) {
  const own = (doc?.macros ?? []).map((m) => ({ ...m, scope: 'document', disabled: !macrosEnabled(doc) }));
  return [...own, ...vba.macrosOf(doc), ...appMacros().map((m) => ({ ...m, scope: 'app' }))];
}

export const macrosEnabled = (doc) => !doc || doc.macrosEnabled !== false;

export function findMacro(idOrName, doc = H.activeDoc()) {
  return allMacros(doc).find((m) => m.id === idOrName) ?? allMacros(doc).find((m) => m.name === idOrName) ?? null;
}

/** Saves a macro where it belongs (scope 'document' → the active document, which becomes unsaved). */
export function saveMacro(macro, doc = H.activeDoc()) {
  // The text of a VBA macro is its module's; here it gets its key and its button.
  if (macro.vba) { vba.assign(doc, macro.id, macro); markDirty(doc); changed(); return macro; }
  const clean = { id: macro.id || uid(), name: String(macro.name || t('macro.untitled')).slice(0, 80), code: String(macro.code ?? ''), key: macro.key || '', qat: Boolean(macro.qat) };
  const old = doc?.macros?.find((m) => m.id === clean.id);
  if (macro.scope === 'document' && typeOf(doc) === 'sheet' && (old?.code !== clean.code || old?.name !== clean.name)) noteMacros(doc.editor, [{ name: clean.name, what: old ? 'changed' : 'added' }]);
  removeMacro(clean.id, doc, { quiet: true });
  if (macro.scope === 'document' && doc) {
    doc.macros = [...(doc.macros ?? []), clean];
    markDirty(doc);
  } else storeApp([...appMacros(), clean]);
  changed();
  return clean;
}

export function removeMacro(id, doc = H.activeDoc(), { quiet = false } = {}) {
  storeApp(appMacros().filter((m) => m.id !== id));
  const gone = doc?.macros?.find((m) => m.id === id);
  if (doc?.macros?.some((m) => m.id === id)) { doc.macros = doc.macros.filter((m) => m.id !== id); markDirty(doc); }
  if (gone && !quiet && typeOf(doc) === 'sheet') noteMacros(doc.editor, [{ name: gone.name, what: 'removed' }]);
  if (!quiet) changed();
}

function markDirty(doc) {
  doc.hadExtras = true;
  if (doc.editor) doc.editor.dirty = true; else doc.typingDirty = true;
  H.renderAll?.();
}

let shownFor = null;
/** Another document came to the front: the macro editor shows its macros. */
export function follow() {
  const id = H.activeDoc()?.id ?? null;
  if (id === shownFor) return;
  shownFor = id;
  broadcast('macros', listForTools());
}

export function changed() {
  broadcast('macros', listForTools());
  H.renderToolbar?.();
}

export function listForTools() {
  const doc = H.activeDoc();
  return { macros: allMacros(doc).filter((m) => !m.vba), vba: allMacros(doc).filter((m) => m.vba), hasVba: vba.hasVba(doc), docName: doc?.name ?? '', docId: doc?.id, enabled: macrosEnabled(doc), type: typeOf(doc), recording: Boolean(recording) };
}

// ───────────────────────── security: macros in opened files

/** After a file is opened: its macros and VBA project, and the message bar. */
export function adoptExtras(doc, extras) {
  if (!doc || !extras) return;
  const kept = Array.isArray(extras.macros) ? extras.macros.filter((m) => m && typeof m.code === 'string') : [];
  for (const m of kept) if (m.vba) doc.vbaKeys = { ...(doc.vbaKeys ?? {}), [`vba:${m.vba}`]: { key: m.key || '', qat: Boolean(m.qat) } };
  if (kept.length || extras.vba) {
    doc.macros = kept.filter((m) => !m.vba).map((m) => ({ id: m.id || uid(), name: m.name || t('macro.untitled'), code: m.code, key: m.key || '', qat: Boolean(m.qat) }));
    doc.hadExtras = true;
    doc.macrosEnabled = trusted(doc);
  }
  if (extras.vba) { doc.vba = extras.vba; doc.hadExtras = true; }
  updateBar();
}

function trusted(doc) {
  const s = H.settings();
  if (s.macroTrust === 'disable') return false;
  if (s.macroTrust !== 'trusted') return false;
  const folders = String(s.macroTrustedFolders ?? '').split(/\r?\n/).map((f) => f.trim().replace(/[\\/]+$/, '').toLowerCase()).filter(Boolean);
  const path = String(doc.path ?? '').toLowerCase().replace(/\\/g, '/');
  return folders.some((f) => path.startsWith(`${f.replace(/\\/g, '/')}/`));
}

export function enableMacros(doc = H.activeDoc()) {
  if (!doc || !(doc.macros?.length || vba.hasVba(doc))) return false;
  if (H.settings().macroTrust === 'disable') { H.notify('warning', t('macro.allDisabled')); return false; }
  doc.macrosEnabled = true;
  updateBar();
  changed();
  H.notify('success', t('macro.enabled'));
  // The functions of its VBA project work in cells from now on, and its opening event runs.
  vba.enabled(doc).then(changed, H.showError);
  return true;
}

/** The message bar over the document: its macros are off until the user allows them. */
export function updateBar() {
  const bar = H.root?.querySelector('#message-bar');
  if (!bar) return;
  const doc = H.state.showStart ? null : H.activeDoc();
  const parts = [];
  const holds = Boolean(doc?.vba);
  if ((doc?.macros?.length || holds) && doc.macrosEnabled === false) {
    const off = H.settings().macroTrust === 'disable';
    parts.push(`<div class="message-row" data-message="macros">${icon('macroShield')}<span class="grow">${escapeHtml(t(off ? 'macro.barDisabledAll' : holds ? 'macro.barVba' : 'macro.barDisabled', { n: doc.macros?.length ?? 0 }))}</span>${off ? '' : `<button type="button" class="small-button" data-message-act="enable" title="${escapeHtml(t('macro.enableTip'))}">${icon('macroEnable')}<span>${escapeHtml(t('macro.enable'))}</span></button>`}<button type="button" class="small-button" data-message-act="trust" title="${escapeHtml(t('cmd.macro.security'))}">${icon('macroTrust')}<span>${escapeHtml(t('macro.trustSettings'))}</span></button><button type="button" class="window-button" data-message-act="dismiss" title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">${icon('winClose')}</button></div>`);
  }

  const html = parts.join('');
  if (bar.dataset.html !== html) { bar.innerHTML = html; bar.dataset.html = html; }
  bar.hidden = !html || Boolean(doc?.barDismissed);
}

export function messageBarClick(event) {
  const button = event.target.closest('[data-message-act]');
  if (!button) return false;
  const doc = H.activeDoc();
  const act = button.dataset.messageAct;
  if (act === 'enable') enableMacros(doc);
  if (act === 'trust') H.openSettings('macros');
  if (act === 'dismiss' && doc) { doc.barDismissed = true; updateBar(); }

  return true;
}

// ───────────────────────── the recorder

let recording = null; // { lines: [], type, text: '' }

export const isRecording = () => Boolean(recording);

const NOT_RECORDED = new Set(['macro.record', 'macro.editor', 'macro.run', 'macro.security', 'macro.assign', 'macro.enable', 'macro.reference', 'undo', 'redo', 'home', 'settings', 'about', 'userGuide', 'tutorial', 'shortcuts', 'exit']);

/** Cells are recorded relative to the active cell (moves of it included) instead of by their addresses. */
let relative = false;
export const recordsRelative = () => relative;
export function setRelative(on) {
  relative = Boolean(on);
  if (recording && relative && !recording.cursor) recording.cursor = { ...(H.activeEditorOf('sheet')?.sel?.active ?? { r: 0, c: 0 }) };
  changed();
}

export function startRecording() {
  recording = { lines: [], type: typeOf(H.activeDoc()), text: '', started: new Date() };
  // Where the macro's moves start: the active cell when it runs is this one when it was recorded.
  if (relative) recording.cursor = { ...(H.activeEditorOf('sheet')?.sel?.active ?? { r: 0, c: 0 }) };
  H.notify('info', t('macro.recordingStarted'));
  changed();
}

function flushText() {
  if (!recording?.text) return;
  recording.lines.push(`await selection.insertText(${JSON.stringify(recording.text)});`);
  recording.text = '';
}

export function recordCommand(id) {
  if (!recording || NOT_RECORDED.has(id) || id.startsWith('macro.')) return;
  flushText();
  recording.lines.push(`await app.run(${JSON.stringify(id)});`);
}

/** Text typed in the word processor (joined into one line until something else happens). */
export function recordTyping(text) {
  if (!recording || !text) return;
  recording.text += text;
}

/** In relative recording: a move of the active cell to (r, c) from where the last step left it. */
function moveTo(r, c) {
  const at = recording.cursor;
  if (at.r !== r || at.c !== c) recording.lines.push(`await sheet.select(await sheet.offset(${r - at.r}, ${c - at.c}));`);
  recording.cursor = { r, c };
}

/** Changes of a spreadsheet's cells: a value or a formula set is written as such, the rest as the change itself. */
export function recordSheetOps(label, ops) {
  if (!recording) return;
  flushText();
  for (const op of ops ?? []) {
    if (relative && recording.cursor && op.op === 'set' && typeof op.input === 'string') {
      moveTo(op.r, op.c);
      recording.lines.push(`await sheet.${op.input.startsWith('=') ? 'setFormula' : 'setValue'}(await sheet.offset(0, 0), ${JSON.stringify(op.input)});`);
    } else if (relative && recording.cursor && op.op === 'style' && op.ranges?.length === 1) {
      const g = op.ranges[0];
      moveTo(g.r1, g.c1);
      recording.lines.push(`await sheet.format(await sheet.offset(0, 0, ${g.r2 - g.r1 + 1}, ${g.c2 - g.c1 + 1}), ${JSON.stringify(op.patch ?? {})});`);
    } else if (op.op === 'set' && typeof op.input === 'string') {
      const ref = cellName(op.r, op.c);
      recording.lines.push(op.input.startsWith('=') ? `await sheet.setFormula(${JSON.stringify(ref)}, ${JSON.stringify(op.input)});` : `await sheet.setValue(${JSON.stringify(ref)}, ${JSON.stringify(op.input)});`);
    } else if (op.op === 'style' && op.ranges?.length) {
      recording.lines.push(`await sheet.format(${JSON.stringify(op.ranges.map(rangeName).join(','))}, ${JSON.stringify(op.patch ?? {})});`);
    } else recording.lines.push(`await sheet.apply(${JSON.stringify(label)}, ${JSON.stringify([op])});`);
  }
}

/** Stops recording: asks for a name and where to keep the macro (`answer` { name, scope } skips the question). */
export async function stopRecording(answer = null) {
  if (!recording) return null;
  flushText();
  // The active cell ends where it ended while recording.
  const last = H.activeEditorOf('sheet')?.sel?.active;
  if (relative && recording.cursor && last && recording.lines.length) moveTo(last.r, last.c);
  const lines = recording.lines;
  const started = recording.started;
  recording = null;
  changed();
  if (!lines.length) { H.notify('info', t('macro.nothingRecorded')); return null; }
  const doc = H.activeDoc();
  const v = answer ?? await formDialog({
    title: t('macro.saveRecorded'), icon: 'macroRecord',
    fields: [
      { id: 'name', label: t('macro.name'), icon: 'tag', value: t('macro.recordedName', { n: appMacros().length + (doc?.macros?.length ?? 0) + 1 }), autofocus: true },
      { id: 'scope', label: t('macro.keepIn'), icon: 'macroEditor', type: 'select', value: 'app', options: [['app', t('macro.scope.app')], ...(doc ? [['document', t('macro.scope.document')]] : [])] },
    ],
  });
  if (!v) return null;
  const code = [`// ${t('macro.recordedOn', { date: started.toLocaleString() })}`, ...lines].join('\n');
  const macro = saveMacro({ name: v.name, code, scope: v.scope }, doc);
  H.notify('success', t('macro.saved', { name: macro.name }));
  return macro;
}

// ───────────────────────── the object model

const ed = (type) => H.activeEditorOf(type);
function needEditor(type) {
  const e = ed(type);
  if (!e) throw new Error(t('macro.err.noEditor', { kind: t(`macro.kind.${type}`) }));
  return e;
}
function needWord() {
  if (!H.onDoc()) throw new Error(t('macro.err.noEditor', { kind: t('macro.kind.word') }));
  return H.view();
}
function block(i) {
  const v = needWord();
  const el = v.body.children[Number(i)];
  if (!el) throw new Error(t('macro.err.noParagraph', { n: i }));
  return el;
}
function caretInBody() {
  const v = needWord();
  const sel = getSelection();
  if (!sel.rangeCount || !v.body.contains(sel.anchorNode)) {
    const range = document.createRange();
    range.selectNodeContents(v.body.lastElementChild ?? v.body);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  v.body.focus({ preventScroll: true });
}
function cellOf(ref) {
  const range = parseRange(String(ref).split('!').pop().replace(/\$/g, ''));
  if (!range) throw new Error(t('macro.err.badRef', { ref }));
  return range;
}
const sheetIndex = (e, ref) => {
  const name = String(ref).includes('!') ? String(ref).split('!')[0].replace(/^'|'$/g, '') : null;
  if (!name) return e.sheetIndex;
  const i = e.book.sheets.findIndex((s) => s.name === name);
  if (i < 0) throw new Error(t('macro.err.noSheet', { name }));
  return i;
};
const valueOf = (cell) => (cell?.v === undefined || cell?.v === null ? '' : typeof cell.v === 'object' ? cell.v.e ?? '' : cell.v);
const slideAt = (e, i) => {
  const slide = e.pres.slides[i === undefined || i === null ? e.index : Number(i)];
  if (!slide) throw new Error(t('macro.err.noSlide', { n: i }));
  return slide;
};
const textBody = (text) => ({ paragraphs: String(text).split('\n').map((line) => ({ runs: [{ text: line }] })) });

/** The calls a macro can make: name → function (arguments as the macro gave them). Documented in the guides. */
export const API = {
  // app
  'app.run': (id) => {
    if (!H.commands[id]) throw new Error(t('macro.err.noCommand', { id }));
    if (String(id).startsWith('macro.')) throw new Error(t('macro.err.noCommand', { id }));
    return H.runAwait(id);
  },
  'app.msgBox': (message, title) => alertDialog({ title: title ? String(title) : t('macro.box'), message: String(message ?? ''), icon: 'macroRun' }).then(() => true),
  'app.inputBox': async (prompt, value = '') => {
    const v = await formDialog({ title: t('macro.box'), icon: 'macroRun', fields: [{ id: 'value', label: String(prompt ?? ''), icon: 'edit', value: String(value ?? ''), autofocus: true }] });
    return v ? v.value : null;
  },
  'app.confirm': async (message) => (await confirmDialog({ title: t('macro.box'), message: String(message ?? ''), icon: 'macroRun' })) === 'yes',
  'app.notify': (message) => { H.notify('info', String(message ?? '')); return true; },
  'app.editorType': () => typeOf(H.activeDoc()),
  'app.documentName': () => H.activeDoc()?.name ?? '',
  'app.newDocument': async (type = 'word') => { await H.newOffice(type); return typeOf(H.activeDoc()); },
  'app.wait': (ms) => new Promise((resolve) => setTimeout(() => resolve(true), Math.min(10000, Math.max(0, Number(ms) || 0)))),
  // the word processor: the document
  'doc.getText': () => needWord().body.innerText,
  'doc.paragraphs': () => [...needWord().body.children].map((el, index) => ({ index, text: el.textContent, style: el.tagName.toLowerCase() })),
  'doc.paragraphCount': () => needWord().body.children.length,
  'doc.getParagraph': (i) => block(i).textContent,
  'doc.setParagraph': (i, text) => H.edit('macro', () => { block(i).textContent = String(text); }),
  'doc.setStyle': (i, style) => H.edit('macro', () => {
    const el = block(i);
    const tag = String(style).toLowerCase();
    if (!/^(p|h[1-6]|blockquote|pre)$/.test(tag)) throw new Error(t('macro.err.badStyle', { style }));
    const next = document.createElement(tag);
    next.innerHTML = el.innerHTML;
    el.replaceWith(next);
  }),
  'doc.addParagraph': (text, style = 'p') => H.edit('macro', () => {
    const tag = /^(p|h[1-6]|blockquote|pre)$/.test(String(style)) ? String(style) : 'p';
    const el = document.createElement(tag);
    el.textContent = String(text ?? '');
    needWord().body.append(el);
  }),
  'doc.deleteParagraph': (i) => H.edit('macro', () => { block(i).remove(); if (!needWord().body.children.length) needWord().body.innerHTML = '<p><br></p>'; }),
  'doc.replaceAll': (find, replacement) => {
    let n = 0;
    H.edit('macro', () => {
      const walker = document.createTreeWalker(needWord().body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parts = node.data.split(String(find));
        if (parts.length > 1) { n += parts.length - 1; node.data = parts.join(String(replacement)); }
      }
      return n > 0;
    });
    return n;
  },
  // the word processor: the selection
  'selection.getText': () => { needWord(); return getSelection().toString(); },
  'selection.insertText': (text) => { caretInBody(); return H.edit('macro', () => H.fmt.insertText(String(text ?? ''))); },
  'selection.insertParagraph': () => { caretInBody(); return H.edit('macro', () => document.execCommand('insertParagraph')); },
  'selection.selectParagraph': (i) => {
    const el = block(i);
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    H.rememberRange?.();
    return true;
  },
  'selection.format': (format = {}) => {
    caretInBody();
    const marks = { bold: 'bold', italic: 'italic', underline: 'underline', strike: 'strikeThrough' };
    return H.edit('macro', () => {
      for (const [key, command] of Object.entries(marks)) if (key in format && Boolean(format[key]) !== document.queryCommandState(command)) H.fmt.toggleMark(command);
      if (format.color) document.execCommand('foreColor', false, String(format.color));
      if (format.highlight) document.execCommand('hiliteColor', false, String(format.highlight));
    });
  },
  // the spreadsheet
  'sheet.getValue': (ref) => { const e = needEditor('sheet'); const r = cellOf(ref); return valueOf(e.cell(r.r1, r.c1, sheetIndex(e, ref))); },
  'sheet.getFormula': (ref) => { const e = needEditor('sheet'); const r = cellOf(ref); const cell = e.cell(r.r1, r.c1, sheetIndex(e, ref)); return cell?.i ?? (cell ? String(valueOf(cell)) : ''); },
  'sheet.setValue': (ref, value) => { const e = needEditor('sheet'); const r = cellOf(ref); return e.apply('macro', [{ op: 'set', sheet: sheetIndex(e, ref), r: r.r1, c: r.c1, input: value === null || value === undefined ? '' : String(value) }]); },
  'sheet.setFormula': (ref, formula) => { const e = needEditor('sheet'); const r = cellOf(ref); const f = String(formula ?? ''); return e.apply('macro', [{ op: 'set', sheet: sheetIndex(e, ref), r: r.r1, c: r.c1, input: f.startsWith('=') ? f : `=${f}` }]); },
  'sheet.getValues': (ref) => {
    const e = needEditor('sheet'); const r = cellOf(ref); const s = sheetIndex(e, ref);
    const rows = [];
    for (let i = r.r1; i <= Math.min(r.r2, r.r1 + 9999); i += 1) { const row = []; for (let j = r.c1; j <= Math.min(r.c2, r.c1 + 255); j += 1) row.push(valueOf(e.cell(i, j, s))); rows.push(row); }
    return rows;
  },
  'sheet.setValues': (ref, rows) => {
    const e = needEditor('sheet'); const r = cellOf(ref); const s = sheetIndex(e, ref);
    const ops = [];
    (Array.isArray(rows) ? rows : [[rows]]).forEach((row, i) => (Array.isArray(row) ? row : [row]).forEach((value, j) => ops.push({ op: 'set', sheet: s, r: r.r1 + i, c: r.c1 + j, input: value === null || value === undefined ? '' : String(value) })));
    return e.apply('macro', ops);
  },
  'sheet.format': (ref, patch = {}) => {
    const e = needEditor('sheet');
    const ranges = String(ref).split(',').map((part) => cellOf(part.trim()));
    const allowed = ['bold', 'italic', 'underline', 'strike', 'color', 'fill', 'numFmt', 'align', 'fontSize', 'font', 'wrap'];
    const clean = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => allowed.includes(k)));
    return e.apply('macro', [{ op: 'style', sheet: sheetIndex(e, ref), ranges, patch: clean }]);
  },
  'sheet.select': (ref) => { const e = needEditor('sheet'); const r = cellOf(ref); e.select(r.r1, r.c1); return true; },
  // The cell `dr` rows and `dc` columns from the active cell (with `rows` × `cols` cells: a range), as "C4" or "C4:D6".
  'sheet.offset': (dr = 0, dc = 0, rows = 1, cols = 1) => {
    const e = needEditor('sheet'); const { r, c } = e.sel.active;
    const r1 = r + Number(dr); const c1 = c + Number(dc);
    if (r1 < 0 || c1 < 0) throw new Error(t('macro.err.offset'));
    const n = Math.max(1, Number(rows) || 1); const m = Math.max(1, Number(cols) || 1);
    return n === 1 && m === 1 ? cellName(r1, c1) : rangeName({ r1, c1, r2: r1 + n - 1, c2: c1 + m - 1 });
  },
  'sheet.activeCell': () => { const e = needEditor('sheet'); return cellName(e.sel.active.r, e.sel.active.c); },
  'sheet.selection': () => { const e = needEditor('sheet'); return e.range ? rangeName(e.range) : cellName(e.sel.active.r, e.sel.active.c); },
  'sheet.sheetNames': () => needEditor('sheet').book.sheets.map((s) => s.name),
  'sheet.activate': (which) => { const e = needEditor('sheet'); const i = typeof which === 'number' ? which : e.book.sheets.findIndex((s) => s.name === which); if (i < 0) throw new Error(t('macro.err.noSheet', { name: which })); e.showSheet(i); return true; },
  'sheet.apply': (label, ops) => needEditor('sheet').apply(String(label || 'macro'), Array.isArray(ops) ? ops : []),
  // the presentation
  'slides.count': () => needEditor('slide').pres.slides.length,
  'slides.current': () => needEditor('slide').index,
  'slides.go': (i) => { needEditor('slide').go(Number(i)); return true; },
  'slides.add': async (layout) => { const e = needEditor('slide'); await e.addSlide(layout || null); return e.index; },
  'slides.getTitle': (i) => { const e = needEditor('slide'); const s = slideAt(e, i); const el = s.elements.find((x) => x.placeholder === 'title'); return el ? plainText(el.text) : ''; },
  'slides.setTitle': (i, text) => {
    const e = needEditor('slide');
    const s = slideAt(e, i);
    e.change('macro', () => {
      const el = s.elements.find((x) => x.placeholder === 'title');
      if (el) el.text = { ...(el.text ?? {}), ...textBody(text), paragraphs: textBody(text).paragraphs.map((p, k) => ({ ...(el.text?.paragraphs?.[k] ?? el.text?.paragraphs?.[0] ?? {}), runs: [{ ...(el.text?.paragraphs?.[0]?.runs?.[0] ?? {}), text: p.runs[0].text }] })) };
      else s.elements.push({ id: uid(), kind: 'shape', shape: 'rect', placeholder: 'title', x: 40, y: 24, w: e.pres.width - 80, h: 70, rot: 0, text: textBody(text) });
    });
    return true;
  },
  'slides.elements': (i) => slideAt(needEditor('slide'), i).elements.map((el) => ({ id: el.id, kind: el.kind, placeholder: el.placeholder ?? null, text: el.text ? plainText(el.text) : '', x: el.x, y: el.y, w: el.w, h: el.h })),
  'slides.setText': (i, id, text) => {
    const e = needEditor('slide');
    const el = slideAt(e, i).elements.find((x) => x.id === id);
    if (!el) throw new Error(t('macro.err.noElement', { id }));
    e.change('macro', () => { const like = el.text?.paragraphs?.[0] ?? {}; el.text = { ...(el.text ?? {}), paragraphs: String(text).split('\n').map((line) => ({ ...like, runs: [{ ...(like.runs?.[0] ?? {}), text: line }] })) }; });
    return true;
  },
  'slides.addTextBox': (i, text, box = {}) => {
    const e = needEditor('slide');
    const s = slideAt(e, i);
    const el = { id: uid(), kind: 'shape', shape: 'rect', x: Number(box.x ?? 60), y: Number(box.y ?? 120), w: Number(box.w ?? 400), h: Number(box.h ?? 60), rot: 0, text: textBody(text) };
    e.change('macro', () => { s.elements.push(el); });
    return el.id;
  },
  'slides.deleteElement': (i, id) => { const e = needEditor('slide'); const s = slideAt(e, i); e.change('macro', () => { s.elements = s.elements.filter((x) => x.id !== id); }); return true; },
  'slides.getNotes': (i) => slideAt(needEditor('slide'), i).notes ?? '',
  'slides.setNotes': (i, text) => { const e = needEditor('slide'); const s = slideAt(e, i); e.change('macro', () => { s.notes = String(text ?? ''); }, { render: false }); return true; },
  // PDF
  'pdf.pageCount': () => needEditor('pdf').pageCount,
  'pdf.pageText': async (i) => { const e = needEditor('pdf'); const pages = await H.core('pdf.toText', { id: e.doc.id }); return pages[Number(i)] ?? ''; },
  'pdf.annotations': (i) => H.core('pdf.annots', { id: needEditor('pdf').doc.id, ...(i === undefined ? {} : { page: Number(i) }) }),
  'pdf.addNote': async (page, x, y, text) => { const e = needEditor('pdf'); const id = uid(); await e.addAnnot({ id, type: 'text', page: Number(page), rect: [Number(x), Number(y), 24, 24], contents: String(text ?? '') }); return id; },
  'pdf.addHighlight': async (page, rect, color = '#ffeb3b') => { const e = needEditor('pdf'); const id = uid(); await e.addAnnot({ id, type: 'highlight', page: Number(page), rect: (rect ?? []).map(Number), color: String(color) }); return id; },
  'pdf.removeAnnotation': async (page, id) => { const e = needEditor('pdf'); await e.removeAnnot({ id, page: Number(page) }); return true; },
  'pdf.goToPage': (i) => { needEditor('pdf').scrollToPage(Number(i)); return true; },
};

export const API_NAMES = Object.keys(API);

// ───────────────────────── running

let current = null; // { worker, macro, step, waiting, line, output }

export const runState = () => (vba.running() ? vba.runState() : current ? { running: true, name: current.macro.name, line: current.line, step: current.step, paused: Boolean(current.waiting), output: current.output } : { running: false });

function report(extra = {}) { broadcast('macro-state', { ...runState(), ...extra }); }

/**
 * Runs a macro. step: pause before every call into the object model (stepMacro goes on).
 * Resolves with { ok, error?, line?, output }.
 */
export function runMacro(macro, { step = false } = {}) {
  if (!macro) return Promise.resolve({ ok: false, error: t('macro.err.none') });
  if (current || vba.running()) return Promise.resolve({ ok: false, error: t('macro.err.busy') });
  const doc = H.activeDoc();
  if (macro.scope === 'document' && !macrosEnabled(doc)) {
    H.notify('warning', t('macro.blocked'));
    return Promise.resolve({ ok: false, error: t('macro.blocked') });
  }
  if (macro.vba) return runVba(doc, `${macro.module}.${macro.proc}`, { step });
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return new Promise((resolve) => {
    current = { worker, macro, step, waiting: null, line: 0, output: [], resolve };
    report();
    worker.onmessage = async (event) => {
      const m = event.data ?? {};
      if (!current || current.worker !== worker) return;
      if (m.t === 'print') { current.output.push(m.text); report(); return; }
      if (m.t === 'call') {
        current.line = m.line;
        if (current.step) {
          await new Promise((go) => { current.waiting = go; report(); });
          if (!current || current.worker !== worker) return;
          current.waiting = null;
        }
        report();
        try {
          const fn = API[m.name];
          if (!fn) throw new Error(t('macro.err.noCall', { name: m.name }));
          const value = await fn(...(m.args ?? []));
          worker.postMessage({ t: 'reply', id: m.id, ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
        } catch (error) {
          worker.postMessage({ t: 'reply', id: m.id, ok: false, error: String(error?.message ?? error) });
        }
        return;
      }
      if (m.t === 'done' || m.t === 'error') finish(m.t === 'done' ? { ok: true } : { ok: false, error: m.message, line: m.line });
    };
    worker.onerror = (event) => { event.preventDefault?.(); finish({ ok: false, error: String(event.message ?? 'error'), line: event.lineno ? Math.max(1, event.lineno - 3) : 0 }); };
    worker.postMessage({ t: 'run', code: macro.code, api: API_NAMES });
  });
}

/** Runs a procedure of the document's VBA project ("Module1.Fill"), when its macros are allowed. */
export async function runVba(doc, name, options = {}) {
  if (!vba.hasVba(doc)) return { ok: false, error: t('macro.err.none') };
  if (!macrosEnabled(doc)) { H.notify('warning', t('macro.blocked')); return { ok: false, vba: true, error: t('macro.blocked') }; }
  return vba.runMacro(doc, name, options);
}

function finish(result) {
  if (!current) return;
  const { worker, resolve, output, macro } = current;
  worker.terminate();
  current = null;
  const full = { ...result, output, name: macro.name };
  report({ result: full });
  if (!result.ok && !result.stopped) H.notify('error', t('macro.failed', { name: macro.name, line: result.line || '?', message: result.error }));
  H.renderAll?.();
  resolve(full);
}

/** In step mode: the next call goes on. */
export function stepMacro() {
  if (vba.running()) return vba.step();
  if (current?.waiting) { current.waiting(); return true; }
  return false;
}

/** Leaves step mode and runs to the end. */
export function continueMacro() {
  if (vba.running()) return vba.resume();
  if (!current) return false;
  current.step = false;
  current.waiting?.();
  return true;
}

export function stopMacro() {
  if (vba.running()) return vba.stop();
  if (!current) return false;
  finish({ ok: false, stopped: true, error: t('macro.stopped'), line: current.line });
  return true;
}

// ───────────────────────── shortcuts and the quick-access buttons

/** A key pressed: the macro that has it runs. */
export function macroForKey(key) {
  return allMacros().find((m) => m.key && m.key.toLowerCase() === key.toLowerCase() && !m.disabled) ?? null;
}

export const qatMacros = () => allMacros().filter((m) => m.qat);

// ───────────────────────── the editor window's calls

export function serveMacroCalls() {
  handle('watch', () => true);
  handle('macro.list', () => listForTools());
  handle('macro.save', (macro) => saveMacro(macro));
  handle('macro.remove', (id) => { removeMacro(id); return true; });
  handle('macro.run', (macro, step) => { if (macro.code !== undefined && !macro.id) return runMacro(macro, { step }); const saved = findMacro(macro.id); return runMacro(saved ? { ...saved, code: macro.code ?? saved.code } : macro, { step }); });
  handle('macro.step', () => stepMacro());
  handle('macro.continue', () => continueMacro());
  handle('macro.stop', () => stopMacro());
  handle('macro.state', () => runState());
  handle('macro.api', () => API_NAMES);
  handle('macro.enable', () => enableMacros());
  // The VBA project of the document: its modules, and the changes the editor makes.
  const tell = async (doc, value) => { changed(); return value; };
  handle('vba.info', async () => { const doc = H.activeDoc(); if (!vba.hasVba(doc)) return null; const info = await vba.info(doc); const s = await vba.load(doc); return { ...info, procs: s.procs, errors: s.errors }; });
  handle('vba.create', async () => { const doc = H.activeDoc(); if (!doc || typeOf(doc) === 'pdf') return false; const ok = await vba.create(doc); await vba.load(doc); updateBar(); return tell(doc, ok); });
  handle('vba.save', async (modules) => { const doc = H.activeDoc(); await vba.saveModules(doc, modules); updateBar(); return tell(doc, true); });
  handle('vba.unlock', (password) => vba.unlock(H.activeDoc(), password));
  // The form designer: what controls there are, a new form, and how the form looks as it is now.
  handle('vba.formKinds', () => vba.formCall('vba.formKinds', {}));
  handle('vba.formNew', (name) => vba.formCall('vba.formNew', { name }));
  handle('vba.formDraw', (name, design) => vba.formCall('vba.formDraw', { name, design }));
  handle('vba.breaks', (list) => vba.setBreaks(list));
  handle('vba.run', (name, options) => runVba(H.activeDoc(), name, options));
}

export const isDesktop = desktop;
