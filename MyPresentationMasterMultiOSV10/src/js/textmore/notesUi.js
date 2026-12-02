// Package textmore — rich speaker notes in the notes pane and in Notes Page view: a formatting
// bar (bold, italic, underline, strikethrough, size, colour, highlight, bullets, numbering, indent,
// link, clear formatting), Tab / Shift+Tab indent, Ctrl+B / I / U / K, AutoCorrect as you type.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { debounce, escapeHtml, clamp } from '../core/util.js';
import { parseTextDom } from '../render/text.js';
import { icon } from '../editor/uiIcons.js';
import { colorButton } from '../editor/controls.js';
import { promptBox } from '../editor/dialogs.js';
import { notesBodyOf, setNotesBody, makeNotesBody } from './notesModel.js';
import { notesHtml } from './notesRender.js';
import { attachAutoCorrect } from './autocorrectUi.js';

let active = null;   // the notes editor the bar works on
const editors = new Set();
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48];

function slideOf(ed) { return store.doc?.slides.find((s) => s.id === ed.dataset.slide) || null; }
function load(ed, force = false) {
  const s = ed.dataset.fixed ? slideOf(ed) : store.slide;
  if (!s) { ed.innerHTML = ''; return; }
  if (!force && document.activeElement === ed) return;
  ed.dataset.slide = s.id;
  ed.innerHTML = notesHtml(notesBodyOf(s), { theme: store.doc.theme, editable: true });
  ed.contentEditable = s.isMaster ? 'false' : 'true';
  ed.classList.toggle('is-empty', !s.notes);
}
/** Read the editor back into the slide (one undo step per typing burst). */
function save(ed) {
  const s = slideOf(ed);
  if (!s || s.isMaster) return;
  const body = parseTextDom(ed, notesBodyOf(s));
  const clean = { ...makeNotesBody(), ...body, paragraphs: body.paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => { const o = { ...r }; delete o.atom; return o; }) })) };
  if (JSON.stringify(clean.paragraphs) === JSON.stringify(notesBodyOf(s).paragraphs)) return;
  const id = s.id;
  store.change(t('bottom.notes'), (doc) => { const x = doc.slides.find((y) => y.id === id); if (x) setNotesBody(x, clean); }, { mergeKey: `notes-${id}`, silent: true });
  ed.classList.toggle('is-empty', !store.doc.slides.find((y) => y.id === id)?.notes);
  import('../editor/slidesPanel.js').then((m) => m.renderSlidesList());
}

function selectedParas(ed) {
  const s = ed.ownerDocument.getSelection();
  let ps = [...ed.children].filter((p) => s.rangeCount && s.containsNode(p, true));
  if (!ps.length && ed.children.length) ps = [ed.children[0]];
  return ps;
}
function paraProps(p) { try { return JSON.parse(p.dataset.p || '{}'); } catch { return {}; } }
function setParaProps(ed, fn) {
  for (const p of selectedParas(ed)) { const o = paraProps(p); fn(o); p.dataset.p = JSON.stringify(o); }
  save(ed);
  rerenderKeepCaret(ed);
}
function rerenderKeepCaret(ed) {
  const s = ed.ownerDocument.getSelection();
  const paras = [...ed.children];
  const pi = s.rangeCount ? paras.findIndex((p) => p.contains(s.anchorNode)) : -1;
  load(ed, true);
  ed.focus();
  const p = ed.children[Math.max(0, pi)];
  if (p) { const r = ed.ownerDocument.createRange(); r.selectNodeContents(p); r.collapse(false); s.removeAllRanges(); s.addRange(r); }
}

/** Formatting actions of the bar (also used by the keyboard shortcuts). */
export const notesFormat = {
  exec(ed, cmd, val = null) { ed.focus(); ed.ownerDocument.execCommand('styleWithCSS', false, false); ed.ownerDocument.execCommand(cmd, false, val); save(ed); },
  bold: (ed) => notesFormat.exec(ed, 'bold'),
  italic: (ed) => notesFormat.exec(ed, 'italic'),
  underline: (ed) => notesFormat.exec(ed, 'underline'),
  strike: (ed) => notesFormat.exec(ed, 'strikeThrough'),
  size(ed, pt) {
    ed.focus();
    const d = ed.ownerDocument;
    d.execCommand('styleWithCSS', false, false);
    d.execCommand('fontSize', false, '7');
    for (const f of ed.querySelectorAll('font[size="7"]')) {
      const sp = d.createElement('span');
      sp.dataset.patch = JSON.stringify({ size: pt });
      sp.style.fontSize = `${(pt / 12).toFixed(3)}em`;
      while (f.firstChild) sp.appendChild(f.firstChild);
      f.replaceWith(sp);
    }
    save(ed); rerenderKeepCaret(ed);
  },
  color(ed, c) { const hex = c && c.startsWith('theme:') ? store.doc.theme.colors[c.slice(6)] : c; notesFormat.exec(ed, 'foreColor', hex || '#000000'); },
  highlight(ed, c) { ed.focus(); const d = ed.ownerDocument; d.execCommand('styleWithCSS', false, true); d.execCommand('hiliteColor', false, c || 'transparent'); d.execCommand('styleWithCSS', false, false); save(ed); },
  list(ed, type) {
    setParaProps(ed, (o) => {
      const on = !o.bullet || o.bullet.type !== type;
      o.bullet = on ? (type === 'num' ? { type: 'num', style: '1.', start: 1 } : { type: 'char', char: '•' }) : null;
    });
  },
  indent(ed, d) { setParaProps(ed, (o) => { o.level = clamp((o.level || 0) + d, 0, 8); }); },
  async link(ed) {
    const s = ed.ownerDocument.getSelection();
    const saved = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    const url = await promptBox(t('notes.linkUrl'), 'https://', { title: t('cmd.link'), icon: 'link' });
    if (!url) return;
    ed.focus();
    if (saved) { s.removeAllRanges(); s.addRange(saved); }
    if (s.isCollapsed) ed.ownerDocument.execCommand('insertHTML', false, `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
    else ed.ownerDocument.execCommand('createLink', false, url);
    save(ed); rerenderKeepCaret(ed);
  },
  clear(ed) {
    ed.focus();
    ed.ownerDocument.execCommand('removeFormat');
    // run properties stored on the spans go too
    const s = ed.ownerDocument.getSelection();
    for (const sp of ed.querySelectorAll('span[data-r]')) if (s.containsNode(sp, true)) sp.dataset.r = '{}';
    save(ed); rerenderKeepCaret(ed);
  },
};

function bar(getEd) {
  const el = document.createElement('div');
  el.className = 'tm-notes-bar';
  el.setAttribute('role', 'toolbar');
  const b = (act, ic, tip) => `<button type="button" class="tm-nb-btn" data-act="${act}" title="${escapeHtml(tip)}">${icon(ic)}</button>`;
  el.innerHTML = b('bold', 'bold', t('cmd.bold')) + b('italic', 'italic', t('cmd.italic')) + b('underline', 'underline', t('cmd.underline')) + b('strike', 'strike', t('cmd.strike'))
    + `<select class="tm-nb-size" title="${escapeHtml(t('i.size'))}"><option value="">${escapeHtml(t('i.size'))}</option>${SIZES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>`
    + '<span class="tm-nb-color"></span><span class="tm-nb-hl"></span><span class="tm-nb-sep"></span>'
    + b('bullets', 'bullets', t('cmd.bullets')) + b('numbering', 'numbering', t('cmd.numbering')) + b('outdent', 'outdent', t('cmd.outdent')) + b('indent', 'indent', t('cmd.indent'))
    + '<span class="tm-nb-sep"></span>' + b('link', 'link', t('cmd.link')) + b('clear', 'eraser', t('cmd.clearFormat'));
  el.addEventListener('mousedown', (e) => { if (!e.target.closest('select')) e.preventDefault(); });
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    const ed = getEd();
    if (!a || !ed) return;
    ({ bold: () => notesFormat.bold(ed), italic: () => notesFormat.italic(ed), underline: () => notesFormat.underline(ed), strike: () => notesFormat.strike(ed),
      bullets: () => notesFormat.list(ed, 'char'), numbering: () => notesFormat.list(ed, 'num'), indent: () => notesFormat.indent(ed, 1), outdent: () => notesFormat.indent(ed, -1),
      link: () => notesFormat.link(ed), clear: () => notesFormat.clear(ed) })[a]?.();
  });
  const sel = el.querySelector('.tm-nb-size');
  let savedRange = null;
  sel.addEventListener('mousedown', () => { const ed = getEd(); const s = ed?.ownerDocument.getSelection(); savedRange = s?.rangeCount && ed.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null; });
  sel.addEventListener('keydown', (e) => e.stopPropagation());
  sel.addEventListener('change', () => {
    const ed = getEd();
    const v = Number(sel.value);
    sel.value = '';
    if (!ed || !v) return;
    ed.focus();
    if (savedRange) { const s = ed.ownerDocument.getSelection(); s.removeAllRanges(); s.addRange(savedRange); }
    notesFormat.size(ed, v);
  });
  const keepSel = (fn) => (v) => { const ed = getEd(); if (!ed) return; ed.focus(); fn(ed, v); };
  el.querySelector('.tm-nb-color').appendChild(colorButton('#c00000', keepSel((ed, v) => notesFormat.color(ed, v)), { allowNone: false }));
  el.querySelector('.tm-nb-hl').appendChild(colorButton('#ffff00', keepSel((ed, v) => notesFormat.highlight(ed, v)), { allowNone: true, allowTheme: false }));
  el.querySelector('.tm-nb-color .color-btn').title = t('i.color');
  el.querySelector('.tm-nb-hl .color-btn').title = t('notes.highlight');
  import('../tts/ttsUi.js').then((m) => { el.append(Object.assign(document.createElement('span'), { className: 'tm-nb-sep' }), m.notesPlayButton()); }).catch(() => {});   // package tts: Play Notes
  return el;
}

function bindEditor(ed) {
  editors.add(ed);
  ed.classList.add('tm-notes-ed');
  ed.dataset.placeholder ||= t('notes.placeholder');
  const deb = debounce(() => save(ed), 350);
  ed.addEventListener('focus', () => { active = ed; });
  ed.addEventListener('input', () => { active = ed; deb(); ed.classList.remove('is-empty'); });
  ed.addEventListener('blur', () => deb.flush ? deb.flush() : save(ed));
  ed.addEventListener('paste', (e) => {
    // keep pasted text plain inside the notes (formatting comes from the bar)
    const txt = e.clipboardData?.getData('text/plain');
    if (txt == null) return;
    e.preventDefault();
    ed.ownerDocument.execCommand('insertText', false, txt);
  });
  ed.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Tab') { e.preventDefault(); notesFormat.indent(ed, e.shiftKey ? -1 : 1); return; }
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); notesFormat.bold(ed); } else if (k === 'i') { e.preventDefault(); notesFormat.italic(ed); } else if (k === 'u') { e.preventDefault(); notesFormat.underline(ed); } else if (k === 'k') { e.preventDefault(); notesFormat.link(ed); }
      else if (k === 'z' || k === 'y') { e.preventDefault(); save(ed); if (k === 'z' && !e.shiftKey) store.undo(); else store.redo(); load(ed, true); }
    }
  });
  attachAutoCorrect(ed, { onList: () => { save(ed); rerenderKeepCaret(ed); }, onChange: () => deb() });
}

export function initRichNotes() {
  const ed = document.getElementById('notes-editor');
  if (!ed || ed.dataset.tmNotes) return;
  ed.dataset.tmNotes = '1';
  const pane = document.getElementById('notes-pane');
  pane.classList.add('tm-notes-pane');
  pane.insertBefore(bar(() => (active && document.contains(active) ? active : ed)), ed);
  bindEditor(ed);
  active = ed;
  const re = () => load(ed);
  store.on('slide', re); store.on('change', re); store.on('doc', re);
  load(ed, true);
}

/** Notes Page view: the notes box under the slide picture is a rich editor with its own bar. */
export function mountNotesPage(host, slideId) {
  host.innerHTML = '';
  const ed = document.createElement('div');
  ed.className = 'np-notes-ed';
  ed.dataset.slide = slideId;
  ed.dataset.fixed = '1';
  host.append(bar(() => ed), ed);
  bindEditor(ed);
  load(ed, true);
}
