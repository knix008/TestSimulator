// The second tool bar (user rule 2026-12-03): the formatting people reach for all the time, right under
// the main tool bar instead of down the Task Pane — font, size, bold / italic / underline / strike, text
// colour and highlight, alignment (left … justify, top / middle / bottom), lists and indents, and a shape's
// fill, outline colour and outline width. The Task Pane keeps the finer settings (spacing, autofit,
// columns, gradients, transparency, dashes …).
//
// The bar is built once; when the selection or the document changes its controls only take the new
// values (rebuilding would take the focus from a box being typed in). With nothing that has text (or no
// shape) selected the matching controls are greyed out.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { commonRunProp } from '../render/text.js';
import { icon } from './uiIcons.js';
import { h, colorButton, fontSelect } from './controls.js';
import { textFormat, paraFormat, run, keyLabel, COMMANDS } from './commands.js';
import { canvas } from './canvas.js';
import * as ops from './ops.js';
import { listFonts } from '../io/platform.js';

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72, 88, 96, 120];
const WIDTHS = [0, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12];

let bar = null;
let ctl = null;   // the controls, kept to update their values

/** The selection's text box and its first paragraph (what the controls show). */
function current() {
  // a selected group shows (and changes) the objects inside it
  const sel = store.doc ? store.selected().flatMap((x) => ops.leavesOf(x)) : [];
  const e = sel.find((x) => x.text) || sel.find((x) => x.type === 'table') || null;
  const tb = e?.text || e?.rows?.[0]?.cells?.[0]?.text || null;
  const shape = sel.find((x) => ['shape', 'freeform', 'text'].includes(x.type)) || sel.find((x) => x.type === 'line') || null;
  return { sel, e, tb, p0: tb?.paragraphs?.[0] || {}, shape };
}

function tbtn(ic, title, action, cls = '') {
  const b = h('button', { type: 'button', class: `toolbar-btn fb-btn ${cls}`, title, 'aria-label': title, html: icon(ic) });
  b.addEventListener('mousedown', (e) => e.preventDefault());   // keep the caret in the text being edited
  b.addEventListener('click', action);
  return b;
}
const sep = () => h('div', { class: 'toolbar-sep' });
const cmdItem = (id) => { const c = COMMANDS[id]; return { label: t(c.label), icon: icon(c.icon), shortcut: keyLabel(c.key), disabled: c.when ? !c.when() : false, action: () => run(id) }; };
const group = (cls, ...kids) => h('div', { class: `tb-group fb-group ${cls}` }, ...kids);

/** A colour well with an icon in front (the colour is the bar under the icon). */
function colorWell(ic, title, onPick, opts) {
  const btn = colorButton(null, onPick, opts);
  btn.classList.add('fb-color');
  btn.title = title;
  const wrap = h('span', { class: 'fb-color-wrap', title }, h('span', { class: 'fb-color-ico', html: icon(ic) }), btn);
  wrap.btn = btn;
  return wrap;
}

export async function buildFormatBar() {
  bar = document.getElementById('format-bar');
  if (!bar) return;
  const fonts = await listFonts().catch(() => []);
  bar.innerHTML = '';
  const font = fontSelect(null, fonts, (v) => textFormat({ font: v }));
  font.classList.add('fb-font');
  font.title = t('i.font');
  const size = h('input', { type: 'number', class: 'fb-size', min: '4', max: '400', step: '1', title: t('i.size'), 'aria-label': t('i.size') });
  const sizeList = h('select', { class: 'fb-size-list', title: t('i.size'), 'aria-label': t('i.size') }, ...SIZES.map((s) => h('option', { value: String(s), text: String(s) })));
  const setSize = (v) => { v = Math.max(4, Math.min(400, Math.round(Number(v)))); if (v) textFormat({ size: v }); };
  size.addEventListener('change', () => setSize(size.value));
  size.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { setSize(size.value); size.blur(); } });
  sizeList.addEventListener('change', () => setSize(sizeList.value));
  sizeList.addEventListener('keydown', (e) => e.stopPropagation());
  const B = {
    bigger: tbtn('zoomIn', t('cmd.bigger'), () => run('bigger')),
    smaller: tbtn('zoomOut', t('cmd.smaller'), () => run('smaller')),
    b: tbtn('bold', t('cmd.bold'), () => run('bold')),
    i: tbtn('italic', t('cmd.italic'), () => run('italic')),
    u: tbtn('underline', t('cmd.underline'), () => run('underline')),
    s: tbtn('strike', t('cmd.strike'), () => run('strike')),
    left: tbtn('tAlignL', t('cmd.alignTextL'), () => paraFormat({ align: 'left' })),
    center: tbtn('tAlignC', t('cmd.alignTextC'), () => paraFormat({ align: 'center' })),
    right: tbtn('tAlignR', t('cmd.alignTextR'), () => paraFormat({ align: 'right' })),
    justify: tbtn('tAlignJ', t('cmd.alignTextJ'), () => paraFormat({ align: 'justify' })),
    top: tbtn('vTop', t('cmd.textTop'), () => run('textTop')),
    middle: tbtn('vMid', t('cmd.textMiddle'), () => run('textMiddle')),
    bottom: tbtn('vBot', t('cmd.textBottom'), () => run('textBottom')),
    bullets: tbtn('bullets', t('cmd.bullets'), () => run('bullets')),
    numbering: tbtn('numbering', t('cmd.numbering'), () => run('numbering')),
    outdent: tbtn('outdent', t('cmd.outdent'), () => run('outdent')),
    indent: tbtn('indent', t('cmd.indent'), () => run('indent')),
  };
  const color = colorWell('textColor', t('cmd.textColor'), (v) => textFormat({ color: v || 'theme:text' }), { allowNone: false });
  const highlight = colorWell('highlight', t('cmd.highlight'), (v) => textFormat({ highlight: v }));
  const fill = colorWell('flFillSolid', t('i.fill'), (v) => ops.updateSel(t('i.fill'), (x) => { if (x.type !== 'line') x.fill = v ? { type: 'solid', color: v } : { type: 'none' }; }));
  const line = colorWell('flLineSolid', t('i.line'), (v) => ops.updateSel(t('i.line'), (x) => { x.line = { ...(x.line || {}), color: v || x.line?.color || '#000000', width: v ? Math.max(1, x.line?.width || 0) : 0 }; }));
  const width = h('select', { class: 'fb-width', title: t('i.width'), 'aria-label': t('i.width') }, ...WIDTHS.map((w) => h('option', { value: String(w), text: w ? `${w} px` : t('i.none') })));
  width.addEventListener('change', () => ops.updateSel(t('i.width'), (x) => { x.line = { ...(x.line || { color: 'theme:text' }), width: Number(width.value) }; }));
  width.addEventListener('keydown', (e) => e.stopPropagation());
  const widthWrap = h('span', { class: 'fb-width-wrap', title: t('i.width') }, h('span', { class: 'fb-color-ico', html: icon('flCompound') }), width);

  // clipboard first (Paste ▾: Paste Special), Find / Replace last — used all the time, even without a selection
  const paste = tbtn('paste', `${t('cmd.paste')} (${keyLabel('Mod+V')})`, () => run('paste'));
  const pasteMore = tbtn('caret', t('cmd.pasteSpecial'), () => {});
  pasteMore.classList.add('fb-caret');
  pasteMore.addEventListener('mousedown', (e) => { e.stopPropagation(); const r = pasteMore.getBoundingClientRect(); ContextMenu.show(r.left, r.bottom + 2, ['paste', 'pasteSpecial', null, 'cut', 'copy', 'duplicate'].map((id) => (id ? cmdItem(id) : { separator: true }))); });
  const clip = group('fb-clip', paste, pasteMore, tbtn('cut', `${t('cmd.cut')} (${keyLabel('Mod+X')})`, () => run('cut')), tbtn('copy', `${t('cmd.copy')} (${keyLabel('Mod+C')})`, () => run('copy')));
  const edit = group('fb-edit', tbtn('link', `${t('cmd.link')} (${keyLabel('Mod+K')})`, () => run('link')), tbtn('comment', t('cmd.comment'), () => run('comment')), tbtn('find', `${t('cmd.find')} (${keyLabel('Mod+F')})`, () => run('find')), tbtn('replace', `${t('cmd.replace')} (${keyLabel('Mod+H')})`, () => run('replace')));
  const text = [
    clip, sep(),
    group('fb-text', font, size, sizeList, B.bigger, B.smaller), sep(),
    group('fb-text', B.b, B.i, B.u, B.s, color, highlight), sep(),
    group('fb-text', B.left, B.center, B.right, B.justify), sep(),
    group('fb-box', B.top, B.middle, B.bottom), sep(),
    group('fb-text', B.bullets, B.numbering, B.outdent, B.indent), sep(),
    group('fb-shape', fill, line, widthWrap), sep(),
    edit,
  ];
  bar.append(...text);
  ctl = { font, size, sizeList, B, color, highlight, fill, line, width };
  refreshFormatBar();
}

/** Puts the selection's values on the controls (no rebuild). */
export function refreshFormatBar() {
  if (!bar || !ctl) return;
  const { e, tb, p0, shape } = current();
  const r = (k) => (tb ? commonRunProp(tb, k) : undefined);
  const hasText = !!tb || !!canvas.editing;
  const hasBox = !!e?.text;
  const hasShape = !!shape;
  const setOff = (cls, off) => bar.querySelectorAll(`.${cls}`).forEach((g) => { g.classList.toggle('is-off', off); g.querySelectorAll('button, select, input').forEach((x) => { x.disabled = off; }); });
  setOff('fb-text', !hasText);
  setOff('fb-box', !hasBox);
  setOff('fb-shape', !hasShape);
  if (document.activeElement !== ctl.font) ctl.font.value = r('font') || '';
  const sz = r('size');
  if (document.activeElement !== ctl.size) ctl.size.value = hasText ? String(sz ?? 18) : '';
  if (sz && !SIZES.includes(sz) && ![...ctl.sizeList.options].some((o) => o.value === String(sz))) ctl.sizeList.append(h('option', { value: String(sz), text: String(sz) }));
  ctl.sizeList.value = hasText ? String(sz ?? 18) : '';
  for (const k of ['b', 'i', 'u', 's']) ctl.B[k].classList.toggle('on', hasText && !!r(k));
  for (const a of ['left', 'center', 'right', 'justify']) ctl.B[a].classList.toggle('on', hasText && (p0.align || 'left') === a);
  for (const v of ['top', 'middle', 'bottom']) ctl.B[v].classList.toggle('on', hasBox && (e.text.vAlign || 'top') === v);
  ctl.B.bullets.classList.toggle('on', hasText && p0.bullet?.type === 'char');
  ctl.B.numbering.classList.toggle('on', hasText && p0.bullet?.type === 'num');
  ctl.color.btn.set(hasText ? (r('color') || 'theme:text') : null);
  ctl.highlight.btn.set(hasText ? (r('highlight') || null) : null);
  ctl.fill.btn.set(hasShape && shape.fill?.type === 'solid' ? shape.fill.color : null);
  ctl.line.btn.set(hasShape && shape.line?.width ? shape.line.color : null);
  const w = hasShape ? (shape.line?.width || 0) : 0;
  if (![...ctl.width.options].some((o) => o.value === String(w))) ctl.width.append(h('option', { value: String(w), text: `${w} px` }));
  ctl.width.value = String(w);
}

let wired = false;
export function initFormatBar() {
  if (wired) return;
  wired = true;
  buildFormatBar();
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; refreshFormatBar(); }); };
  for (const ev of ['selection', 'change', 'slide', 'doc']) store.on(ev, later);
  canvas.on?.('editStart', later);
  canvas.on?.('textInput', later);
}
