// Dictation: speech becomes text at the caret of the word processor, in the selected cell or the cell
// being edited, in a slide's text or its notes. The bar under the document starts and stops it, shows
// how loud the microphone hears, what the phrase being said reads like so far, and lets a sound file
// take the microphone's place. Each finished phrase is one undo step. Recognition runs on this
// computer (speechengine.js) with a model the user downloaded (packs.js).
import { H, typeOf } from './host.js';
import * as engineModule from './speechengine.js';
import { packsOf, packOf, installed, agree, download, progressOf, onPacks } from './packs.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import * as native from '../platform/native.js';

const S = { open: false, state: 'off', run: null, live: '', last: '', level: 0, speaking: false, devices: null, error: '', count: 0 };
/** The recogniser; the tests put a stand-in here. */
let engine = engineModule;
export const useEngine = (other) => { engine = other ?? engineModule; };
export const status = () => ({ ...S, run: undefined });

const settings = () => H.settings();
export const listening = () => S.state === 'on' || S.state === 'starting';
export const barOpen = () => S.open;

// ───────────────────────── the bar

const iconButton = (act, glyph, label) => `<button type="button" class="tool-button" data-dictation="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;

function ensureBar() {
  let bar = H.root.querySelector('#dictation-bar');
  if (bar) return bar;
  bar = document.createElement('section');
  bar.id = 'dictation-bar';
  bar.setAttribute('aria-label', t('cmd.dictation'));
  H.root.querySelector('#doc-row')?.after(bar);
  // The caret stays where it is while the bar is used.
  bar.addEventListener('mousedown', (event) => { if (event.target.closest('button') && !event.target.closest('.icon-select')) event.preventDefault(); });
  bar.addEventListener('click', (event) => {
    const act = event.target.closest('[data-dictation]')?.dataset.dictation;
    if (!act) return;
    event.stopPropagation();
    const work = { toggle, file: dictateFile, settings: () => H.openSettings('dictation'), close };
    Promise.resolve(work[act]?.()).catch(H.showError);
  });
  bar.addEventListener('change', (event) => {
    const key = event.target.dataset.dictationSetting;
    if (!key) return;
    H.updateSettings({ [key]: event.target.value }, { quiet: true });
    // Another microphone or language counts from now on.
    if (S.state === 'on' && S.source === 'microphone') restart().catch(H.showError);
  });
  return bar;
}

export function render() {
  if (!H.root) return;
  const show = S.open && !H.state.showStart && ['word', 'sheet', 'slide', 'diagram', 'markdown', 'latex'].includes(typeOf(H.activeDoc()));
  if (!show) { const bar = H.root.querySelector('#dictation-bar'); if (bar) bar.hidden = true; return; }
  const bar = ensureBar();
  bar.hidden = false;
  const s = settings();
  const on = listening();
  const devices = S.devices ?? [];
  const known = !s.dictationDevice || devices.some((d) => d.id === s.dictationDevice);
  const option = (value, label, now, glyph) => `<option value="${escapeHtml(value)}" data-icon="${glyph}" ${value === now ? 'selected' : ''}>${escapeHtml(label)}</option>`;
  const html = `<div class="dictation-row">
    <button type="button" class="small-button dictation-toggle ${on ? 'on' : ''}" data-dictation="toggle" aria-pressed="${on}" title="${escapeHtml(t(on ? 'dictation.stopTip' : 'dictation.startTip'))}">${icon(on ? 'dictationStop' : 'dictation')}<span>${escapeHtml(t(S.state === 'starting' ? 'dictation.starting' : S.state === 'ending' ? 'dictation.ending' : on ? 'dictation.stop' : 'dictation.start'))}</span></button>
    <span class="dictation-level" role="meter" aria-label="${escapeHtml(t('dictation.level'))}" title="${escapeHtml(t('dictation.level'))}"><i></i></span>
    <select data-dictation-setting="dictationDevice" title="${escapeHtml(t('dictation.microphone'))}" aria-label="${escapeHtml(t('dictation.microphone'))}">${option('', t('dictation.systemMic'), known ? s.dictationDevice : '', 'dictationMic')}${devices.map((d) => option(d.id, d.name, s.dictationDevice, 'dictationMic')).join('')}</select>
    <select data-dictation-setting="dictationLanguage" title="${escapeHtml(t('dictation.language'))}" aria-label="${escapeHtml(t('dictation.language'))}">${[['auto', 'dictation.auto'], ['ko', 'dictation.korean'], ['en', 'dictation.english']].map(([v, key]) => option(v, t(key), s.dictationLanguage, 'dictationLanguage')).join('')}</select>
    ${iconButton('file', 'dictationFile', t('cmd.dictation.file'))}${iconButton('settings', 'dictationSettings', t('cmd.dictation.settings'))}${iconButton('close', 'winClose', t('action.close'))}
  </div><div class="dictation-text" aria-live="polite"></div>`;
  if (bar.dataset.drawn !== html) { bar.innerHTML = html; bar.dataset.drawn = html; }
  renderLive();
}

/** The parts that change many times a second. */
function renderLive() {
  const bar = H.root.querySelector('#dictation-bar');
  if (!bar || bar.hidden) return;
  const meter = bar.querySelector('.dictation-level');
  meter?.style.setProperty('--level', String(listening() ? S.level : 0));
  meter?.classList.toggle('speaking', S.speaking && listening());
  const text = bar.querySelector('.dictation-text');
  if (!text) return;
  const pack = S.loading && progressOf(S.loading);
  const [kind, value] = S.error ? ['error', S.error]
    : S.loading ? ['', t('dictation.loadingModel', { percent: pack ? Math.floor(pack.done * 100 / packOf(S.loading).size) : 0 })]
      : S.live ? ['live', S.live]
        : S.state === 'starting' ? ['', t('dictation.reading')]
          : S.state === 'ending' ? ['', t('dictation.working')]
            : S.last ? ['done', S.last]
              : ['', t(listening() ? 'dictation.say' : 'dictation.hint')];
  text.className = `dictation-text ${kind}`;
  if (text.textContent !== value) text.textContent = value;
}

// ───────────────────────── start and stop

export function open() {
  S.open = true;
  watchCaret();
  render();
  if (!S.devices) refreshDevices();
}
export function close() {
  stop(true);
  S.open = false;
  S.live = ''; S.last = ''; S.error = '';
  engine.release();
  render();
  H.renderToolbarState();
}

async function refreshDevices() {
  try { S.devices = await engine.microphones(); } catch { S.devices = []; }
  render();
}

/** The model to use: the chosen one, else the best that is here; with none, one is offered. */
async function pickModel() {
  const here = await installed();
  const models = packsOf('speech').filter((p) => here.has(p.id));
  const chosen = models.find((p) => p.id === settings().dictationModel);
  if (chosen) return chosen.id;
  if (models.length) return (models.find((p) => p.id === (native.desktop ? 'speech-small.bin' : 'speech-base.bin')) ?? models[0]).id;
  const pack = packOf(native.desktop ? 'speech-small.bin' : 'speech-base.bin');
  if (!(await agree(pack, t('dictation.needsModel', { name: t(pack.name) })))) return null;
  S.loading = pack.id;
  const off = onPacks(renderLive);
  render();
  try { await download(pack); } finally { off(); S.loading = null; render(); }
  return pack.id;
}

export async function toggle() {
  if (listening()) { stop(); return; }
  await begin('microphone');
}

async function begin(source) {
  if (S.state !== 'off') stop(true);
  open();
  Object.assign(S, { error: '', live: '', last: '', level: 0, count: 0, state: 'starting', source: source === 'microphone' ? 'microphone' : 'file' });
  H.renderToolbarState(); render();
  const turn = S.turn = Symbol('turn');
  try {
    const pack = engine === engineModule ? await pickModel() : 'stand-in';
    if (S.turn !== turn) return;
    if (!pack) { S.state = 'off'; return; }
    const s = settings();
    const options = { language: s.dictationLanguage, marks: s.dictationMarks, live: s.dictationLive && source === 'microphone', pause: s.dictationPause };
    S.doc = H.activeDoc();
    const run = await engine.start({ pack, options, source, device: s.dictationDevice, onEvent: (event) => { if (S.turn === turn) heard(event); } });
    if (S.turn !== turn) { run.stop(); return; }
    S.run = run;
    if (S.state === 'starting') S.state = source === 'microphone' ? 'on' : 'ending';
    // In a browser the names of the microphones are known once one was allowed.
    if (source === 'microphone') refreshDevices();
  } catch (error) {
    if (S.turn !== turn) return;
    Object.assign(S, { state: 'off', run: null, error: error.cancelled ? '' : String(error?.message ?? error) });
  } finally { H.renderToolbarState(); render(); }
}

async function restart() { stop(true); await begin('microphone'); }

/** Stops: what was said so far is still written, unless `now`. */
export function stop(now = false) {
  if (now || !S.run) { S.turn = null; S.run?.stop(); S.run = null; S.state = 'off'; S.live = ''; } else if (S.state === 'on') { S.state = 'ending'; S.run.finish(); }
  H.renderToolbarState(); render();
}

/** Tools → Dictate a sound file…: what is said in a recording, at the caret. */
export async function dictateFile() {
  open();
  const [file] = await native.chooseFiles([{ name: t('dictation.soundFiles'), extensions: ['wav', 'mp3', 'm4a', 'ogg', 'opus', 'flac', 'webm', 'aac'] }], { multiple: false });
  if (!file) return;
  await dictateBytes(native.fromBase64(await native.readBase64(file)));
}
export async function dictateBytes(bytes) {
  try { await begin(await engineModule.decode(bytes)); } catch (error) { S.error = String(error?.message ?? error); S.state = 'off'; render(); }
}

let writing = Promise.resolve();
function heard(event) {
  if (event.type === 'level') { S.level = event.level; S.speaking = event.speaking; renderLive(); return; }
  if (event.type === 'partial') { S.live = event.text; renderLive(); return; }
  if (event.type === 'final') {
    S.live = '';
    if (event.text) {
      S.last = event.text.trim() || S.last;
      // One after the other: a spreadsheet takes a moment to store a cell.
      writing = writing.then(() => insert(event.text)).catch((error) => { S.error = String(error?.message ?? error); render(); });
    }
    renderLive();
    return;
  }
  if (event.type === 'done' || event.type === 'error') {
    const failed = event.type === 'error';
    S.run?.stop?.();
    Object.assign(S, { run: null, state: 'off', live: '', level: 0, speaking: false, error: failed ? problem(event.message) : '' });
    if (!failed && !S.last) S.error = t('dictation.nothing');
    H.renderToolbarState(); render();
  }
}
const problem = (text) => (/^microphone: /.test(text) ? t('dictation.noMicrophone', { detail: text.replace('microphone: ', '') }) : text);

// ───────────────────────── writing at the caret

/** Where the user wrote last: the slide's notes field is outside the drawing. */
const caret = { notes: false, from: 0, to: 0, watching: false };
function watchCaret() {
  if (caret.watching) return;
  caret.watching = true;
  const field = document.activeElement;
  if (field?.matches?.('.slide-notes')) Object.assign(caret, { notes: true, from: field.selectionStart, to: field.selectionEnd });
  document.addEventListener('focusin', (event) => {
    if (event.target.closest('#dictation-bar, .popup-overlay, .menu')) return;
    caret.notes = event.target.matches('.slide-notes');
  });
  document.addEventListener('selectionchange', () => {
    const el = document.activeElement;
    if (el?.matches?.('.slide-notes')) Object.assign(caret, { notes: true, from: el.selectionStart, to: el.selectionEnd });
  });
}

/** A space between what is there and what comes, where a writer would put one. */
export function joined(before, text) {
  if (!before || /\s$/.test(before) || /[“‘([{「『]$/.test(before) || /^[\s.,?!:;…·”’)\]}」』]/.test(text)) return text;
  return ` ${text}`;
}

export async function insert(text) {
  const doc = H.activeDoc();
  if (!doc || doc !== S.doc) { if (S.doc && doc) throw new Error(t('dictation.otherDocument')); return; }
  const type = typeOf(doc);
  if (type === 'word') insertWord(text);
  if (type === 'sheet') await insertCell(H.activeEditorOf('sheet'), text);
  if (type === 'slide') { if (caret.notes) insertNotes(H.activeEditorOf('slide'), text); else insertSlide(H.activeEditorOf('slide'), text); }
  if (type === 'diagram') await insertShape(H.activeEditorOf('diagram'), text);
  if (type === 'markdown') { const e = H.activeEditorOf('markdown'); e.free(); e.say(joined(e.text.slice(0, e.sel[0]).split('\n').at(-1), text)); }
  if (type === 'latex') { const { view } = H.activeEditorOf('latex'); const at = view.caret(); view.insert(joined(at.text.slice(0, at.column - 1), text)); }
  S.count += 1;
}

/** What stands before the caret in its paragraph. */
function before(block) {
  const sel = getSelection();
  if (!sel.rangeCount || !block?.contains(sel.getRangeAt(0).startContainer)) return '';
  const range = sel.getRangeAt(0).cloneRange();
  range.collapse(true);
  range.setStart(block, 0);
  return range.toString();
}

/** Types the text: line breaks begin new paragraphs. */
function type(text, block) {
  text.split(/(\n+)/).forEach((part, i) => {
    if (!part) return;
    if (part[0] === '\n') { document.execCommand('insertParagraph'); return; }
    document.execCommand('insertText', false, i === 0 ? joined(before(block()), part) : part);
  });
}

function insertWord(text) {
  const done = H.edit('dictation', () => type(text, () => {
    const node = getSelection().anchorNode;
    return (node?.nodeType === 1 ? node : node?.parentElement)?.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, pre, div');
  }));
  if (done === false) throw new Error(t('dictation.protected'));
}

/** Cell text: "new line" breaks the line within the cell, "new paragraph" goes on in the cell below. */
async function insertCell(e, text) {
  if (e.mode !== 'ready') {
    const field = document.activeElement === e.bar ? e.bar : e.input;
    const at = field.selectionStart;
    field.setRangeText(joined(field.value.slice(0, at), text.replace(/\n{2,}/g, '\n')), at, field.selectionEnd, 'end');
    if (field === e.bar) { e.input.value = e.bar.value; e.placeInput(); } else e.onInput();
    return;
  }
  const { r, c } = e.sel.active;
  const ops = [];
  const parts = text.split(/\n{2,}/);
  for (let i = 0; i < parts.length; i += 1) {
    const value = String(e.cellInput(r + i, c) ?? '');
    const locked = e.lockedAt(r + i, c);
    if (locked) { throw new Error(t(`sheet.protected.${locked}`)); }
    if (!parts[i]) continue;
    if (value.startsWith('=')) throw new Error(t('dictation.formulaCell'));
    ops.push({ op: 'set', sheet: e.sheetIndex, r: r + i, c, input: value + joined(value, parts[i]) });
  }
  if (ops.length && (await e.apply('dictation', ops)) === false) throw new Error(t('dictation.protected'));
  if (parts.length > 1) e.move(parts.length - 1, 0);
}

function insertNotes(e, text) {
  const value = e.slide.notes ?? '';
  const [from, to] = [Math.min(caret.from, value.length), Math.min(caret.to, value.length)];
  const put = joined(value.slice(0, from), text);
  e.change('dictation', () => { e.slide.notes = value.slice(0, from) + put + value.slice(to); }, { render: false });
  caret.from = caret.to = from + put.length;
  const field = H.root.querySelector('.slide-notes');
  if (field) { field.value = e.slide.notes; field.setSelectionRange(caret.from, caret.to); }
}

/** The caret in a text box as [paragraph, characters]; a paragraph is a child of the box. */
function slideCaret(box) {
  const sel = getSelection();
  if (!sel.rangeCount || !box.contains(sel.getRangeAt(0).endContainer)) return null;
  const range = sel.getRangeAt(0);
  const paras = [...box.children];
  const index = paras.findIndex((p) => p.contains(range.endContainer));
  if (index < 0) return null;
  const count = (node, offset) => { const r = document.createRange(); r.setStart(paras[index], 0); r.setEnd(node, offset); return r.toString().length; };
  return { index, from: paras[index].contains(range.startContainer) ? count(range.startContainer, range.startOffset) : count(range.endContainer, range.endOffset), to: count(range.endContainer, range.endOffset) };
}
function setSlideCaret(box, at) {
  const para = at && box.children[at.index];
  if (!para) return;
  const point = (count) => {
    const walk = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
    let left = count; let last = null;
    for (let node = walk.nextNode(); node; node = walk.nextNode()) { if (left <= node.length) return [node, left]; left -= node.length; last = node; }
    return last ? [last, last.length] : [para, 0];
  };
  const range = document.createRange();
  range.setStart(...point(at.from));
  range.setEnd(...point(at.to));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
}

/** A text box being edited keeps its caret; a selected one is written on at its end; else a new one is made. */
/** Into the shape that is picked (after its words), or a text box of its own. */
async function insertShape(e, text) {
  if (e.view.editing) { document.execCommand('insertText', false, text); return; }
  const [id] = e.selection();
  const shape = e.selection().length === 1 ? e.page().shapes.find((s) => s.id === id) : null;
  if (shape) e.setShapeText(id, `${shape.text ?? ''}${joined(shape.text ?? '', text)}`); else await e.insertBlocks([{ type: 'text', runs: [{ text }] }]);
}

function insertSlide(e, text) {
  if (!e.editing && e.selection.length === 1) {
    // A redraw ended the editing (the window changed its size): on at the place of the last phrase.
    const [id] = e.selection;
    const here = S.slideAt?.id === id && S.slideAt.slide === e.slide.id ? S.slideAt : null;
    e.startEditing(id, here?.cell ?? null);
    if (here && e.editing) setSlideCaret(e.editing.box, here.at);
  }
  if (!e.editing) {
    const lines = text.trim().split(/\n+/);
    e.insert({ type: 'text', w: Math.min(480, e.pres.width - 80), h: 48, text: { paragraphs: lines.map((line) => ({ runs: [{ text: line, size: 18 }] })), vAlign: 'top', wrap: true, autofit: 'resize' } }, { label: 'dictation', edit: true });
    return;
  }
  // What was typed before is a step of its own.
  const { id, cell } = e.editing;
  let at = slideCaret(e.editing.box);
  e.finishEditing();
  e.startEditing(id, cell);
  setSlideCaret(e.editing.box, at);
  e.editing.box.focus({ preventScroll: true });
  const box = e.editing.box;
  type(text, () => { const c = slideCaret(box); return c ? box.children[c.index] : box; });
  at = slideCaret(box);
  const steps = e.undoStack.length;
  e.finishEditing();
  if (e.undoStack.length > steps) e.undoStack[e.undoStack.length - 1].label = 'dictation';
  e.startEditing(id, cell);
  if (e.editing) setSlideCaret(e.editing.box, at);
  S.slideAt = { id, cell, at, slide: e.slide.id };
}

// ───────────────────────── commands

export function commands(C) {
  const usable = () => !H.state.showStart && ['word', 'sheet', 'slide', 'diagram', 'markdown', 'latex'].includes(typeOf(H.activeDoc()));
  return {
    dictation: C('cmd.dictation', 'dictation', () => toggle(), { enabled: usable, checked: listening, key: 'Ctrl+Alt+R' }),
    'dictation.file': C('cmd.dictation.file', 'dictationFile', () => dictateFile(), { enabled: usable }),
    'dictation.settings': C('cmd.dictation.settings', 'dictationSettings', () => H.openSettings('dictation')),
  };
}
