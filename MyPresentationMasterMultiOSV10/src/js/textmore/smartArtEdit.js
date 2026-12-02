// Package textmore — SmartArt Design / Format: Add Shape (after, before, above, below, assistant),
// Promote / Demote, Move Up / Down, Right to Left, Text Pane (an outline of the items), Layouts
// (every SmartArt layout of the app), Change Colors and SmartArt Styles galleries, Reset Graphic.
// Conversions (to / from text, to shapes) stay in the extras package (extras/smartArtUi.js).
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml, debounce } from '../core/util.js';
import { findElement } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { h, section, row, ibtn, select } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { canvas } from '../editor/canvas.js';
import * as SA from './smartArtOps.js';

export const sa = { node: null, groupId: null };   // the node the Text Pane / commands work on

/** The SmartArt group of the selection and the node index it points at. */
export function target() {
  if (!store.slide) return null;
  const id = canvas.editing?.id || store.selection[0];
  if (!id) return null;
  const f = findElement(store.slide, id);
  if (!f) return null;
  let g = f.el, shape = null;
  if (f.parent && SA.isSmartArt(f.parent)) { g = f.parent; shape = f.el; }
  if (!SA.isSmartArt(g)) return null;
  const nodes = SA.nodesOf(g);
  let i = shape ? SA.nodeIndexOfShape(g, shape) : -1;
  if (i < 0 && sa.groupId === g.id && sa.node != null) i = sa.node;
  if (i < 0 || i >= nodes.length) i = nodes.length - 1;
  return { g, nodes, i };
}
export const isSmartArtTarget = () => !!target();

/** Replace the group by a new layout of `nodes` (one undo step) and select the node `index`. */
function commit(label, tg, nodes, index, opts = {}, { keepEdit = false, mergeKey = null } = {}) {
  if (canvas.editing && !keepEdit) canvas.endEdit();
  let ng = null;
  store.change(label, () => {
    const f = findElement(store.slide, tg.g.id);
    if (!f) return;
    ng = SA.relayout(f.el, nodes, opts);
    f.list.splice(f.list.indexOf(f.el), 1, ng);
  }, mergeKey ? { mergeKey } : {});
  if (!ng) return null;
  sa.groupId = ng.id; sa.node = index;
  const shape = ng.children.find((c) => c.saItem === index);
  store.select([shape ? shape.id : ng.id]);
  refreshTextPane();
  return ng;
}
function nodeOp(label, fn) {
  const tg = target();
  if (!tg) { toast(t('xsa.selectSmartArt'), { kind: 'warn' }); return null; }
  const r = fn(tg.nodes, tg.i);
  return commit(label, tg, r.nodes, r.index);
}
export const saOps = {
  addAfter: () => nodeOp(t('cmd.saAddAfter'), (n, i) => SA.addNode(n, i, 'after')),
  addBefore: () => nodeOp(t('cmd.saAddBefore'), (n, i) => SA.addNode(n, i, 'before')),
  addAbove: () => nodeOp(t('cmd.saAddAbove'), (n, i) => SA.addNode(n, i, 'above')),
  addBelow: () => nodeOp(t('cmd.saAddBelow'), (n, i) => SA.addNode(n, i, 'below')),
  addAssistant: () => nodeOp(t('cmd.saAddAssistant'), (n, i) => SA.addNode(n, i, 'assistant')),
  promote: () => nodeOp(t('cmd.saPromote'), (n, i) => SA.promoteNode(n, i)),
  demote: () => nodeOp(t('cmd.saDemote'), (n, i) => SA.demoteNode(n, i)),
  moveUp: () => nodeOp(t('cmd.saMoveUp'), (n, i) => SA.moveNode(n, i, -1)),
  moveDown: () => nodeOp(t('cmd.saMoveDown'), (n, i) => SA.moveNode(n, i, 1)),
  remove: () => nodeOp(t('cmd.saDeleteShape'), (n, i) => SA.deleteNode(n, i)),
  rtl() { const tg = target(); if (tg) commit(t('cmd.saRtl'), tg, tg.nodes, tg.i, { rtl: !tg.g.smartArt?.rtl }); },
  layout(variant) { const tg = target(); if (tg) commit(t('xsa.changeLayout'), tg, tg.nodes, tg.i, { variant }); },
  colors(id) { const tg = target(); if (tg) commit(t('cmd.saColors'), tg, tg.nodes, tg.i, { colors: id }); },
  style(id) { const tg = target(); if (tg) commit(t('cmd.saStyles'), tg, tg.nodes, tg.i, { style: id }); },
  reset() { const tg = target(); if (tg) commit(t('cmd.saReset'), tg, tg.nodes.map((x) => ({ text: x.text, level: x.level })), tg.i, { reset: true }); },
  setText(i, text) { const tg = target(); if (!tg) return; const n = tg.nodes.map((x, k) => (k === i ? { ...x, text } : x)); commit(t('cmd.saTextPane'), tg, n, i, {}, { mergeKey: `satext-${tg.g.id}-${i}` }); },
};

// ───────────── galleries ─────────────
function preview(g, opts, w = 120) {
  const doc = store.doc;
  const ng = SA.relayout({ ...g, x: 20, y: 20, w: 600, h: 320 }, SA.nodesOf(g), opts);
  const k = w / 640;
  const box = h('div', { class: 'tm-sa-mini', style: `width:${w}px;height:${Math.round(360 * k)}px` });
  const el = renderSlide({ id: 'tm-sa', elements: [ng], background: { type: 'solid', color: doc.theme.colors.bg }, hideMaster: true }, { ...doc, size: { w: 640, h: 360 } }, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`;
  box.appendChild(el);
  return box;
}
function gallery(kind) {
  const tg = target();
  if (!tg) { toast(t('xsa.selectSmartArt'), { kind: 'warn' }); return null; }
  const list = kind === 'colors' ? SA.SA_COLORS : SA.SA_STYLES;
  const cur = kind === 'colors' ? tg.g.smartArt?.colors : tg.g.smartArt?.style;
  const grid = h('div', { class: 'tm-sa-gallery', 'data-testid': `sa-${kind}` });
  for (const it of list) {
    const b = h('button', { type: 'button', class: `tm-sa-cell${cur === it.id ? ' on' : ''}`, 'data-id': it.id, title: L(it) }, preview(tg.g, kind === 'colors' ? { colors: it.id } : { style: it.id }), h('span', { class: 'tm-sa-cap', text: L(it) }));
    b.addEventListener('click', () => { if (kind === 'colors') saOps.colors(it.id); else saOps.style(it.id); ctx.close(it.id); });
    grid.appendChild(b);
  }
  const ctx = openDialog({ id: `sa-${kind}`, title: t(kind === 'colors' ? 'cmd.saColors' : 'cmd.saStyles'), icon: kind === 'colors' ? 'saColors' : 'saStyles', size: 'l', body: grid, buttons: [{ label: t('btn.close'), value: null }] });
  return ctx;
}
export const colorsGallery = () => gallery('colors');
export const stylesGallery = () => gallery('styles');

export function layoutMenuItems() {
  const tg = target();
  const cur = tg?.g.smartArt?.variant;
  return SA.SA_LAYOUTS.map((l) => ({ label: L(l), icon: icon('smartart'), checked: cur === l.id, action: () => saOps.layout(l.id) }));
}

// ───────────── Text Pane ─────────────
let paneHost = null;
export function refreshTextPane() { if (paneHost && document.contains(paneHost) && paneHost.querySelector('[data-testid="sa-textpane"]') && !paneHost.contains(document.activeElement)) mountTextPane(paneHost); }
export function mountTextPane(el) {
  paneHost = el;
  // a re-render while typing keeps the row and the caret
  const fa = document.activeElement;
  const keep = fa && fa.closest?.('.tm-sa-row') && el.contains(fa) ? { i: Number(fa.dataset.i), a: fa.selectionStart, b: fa.selectionEnd } : null;
  el.innerHTML = '';
  const tg = target();
  if (!tg) { el.appendChild(h('div', { class: 'insp-empty', html: `${icon('smartart')}<br>${escapeHtml(t('xsa.selectSmartArt'))}` })); return; }
  sa.groupId = tg.g.id;
  const list = h('div', { class: 'tm-sa-text', 'data-testid': 'sa-textpane' });
  const focusRow = (i) => requestAnimationFrame(() => { const inp = el.querySelectorAll('.tm-sa-row input')[i]; inp?.focus(); inp?.setSelectionRange?.(inp.value.length, inp.value.length); });
  const live = debounce((i, v) => saOps.setText(i, v), 400);
  tg.nodes.forEach((n, i) => {
    const inp = h('input', { type: 'text', value: n.text.trim() ? n.text : '', placeholder: t('sa.typeText'), 'data-i': String(i) });
    const r = h('div', { class: `tm-sa-row${i === tg.i ? ' on' : ''}${n.assistant ? ' assistant' : ''}`, style: `--lv:${n.level}` }, h('span', { class: 'tm-sa-bul', text: n.assistant ? '◇' : '•' }), inp);
    inp.addEventListener('focus', () => { sa.node = i; el.querySelectorAll('.tm-sa-row').forEach((x, k) => x.classList.toggle('on', k === i)); });
    inp.addEventListener('input', () => { sa.focusNext = null; live(i, inp.value); });
    inp.addEventListener('mousedown', () => { sa.focusNext = null; });
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      const go = (fn) => { e.preventDefault(); live.flush?.(); sa.node = i; const ng = fn(); if (ng) { sa.focusNext = sa.node; mountTextPane(el); } };
      if (e.key === 'Enter') go(() => saOps.addAfter());
      else if (e.key === 'Tab' && e.shiftKey) go(() => saOps.promote());
      else if (e.key === 'Tab') go(() => saOps.demote());
      else if (e.key === 'Backspace' && !inp.value && tg.nodes.length > 1) go(() => saOps.remove());
      else if (e.key === 'ArrowUp' && e.altKey && e.shiftKey) go(() => saOps.moveUp());
      else if (e.key === 'ArrowDown' && e.altKey && e.shiftKey) go(() => saOps.moveDown());
      else if (e.key === 'ArrowUp') { e.preventDefault(); sa.focusNext = null; focusRow(Math.max(0, i - 1)); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sa.focusNext = null; focusRow(Math.min(tg.nodes.length - 1, i + 1)); }
    });
    list.appendChild(r);
  });
  el.append(section(t('cmd.saTextPane'), 'saTextPane', list, designButtons()));
  el.firstElementChild?.classList.add('tm-pane');
  // after Enter / Tab the new row has the caret (also through the re-render a selection change brings)
  if (sa.focusNext != null) { const inp = el.querySelectorAll('.tm-sa-row input')[sa.focusNext]; if (inp) { inp.focus(); const n = inp.value.length; inp.setSelectionRange(n, n); } }
  else if (keep) { const inp = el.querySelectorAll('.tm-sa-row input')[keep.i]; if (inp) { inp.focus(); try { inp.setSelectionRange(keep.a, keep.b); } catch { /* */ } } }
}

function designButtons() {
  return h('div', { class: 'ibtn-row tm-sa-btns' },
    ibtn('saAddAfter', t('sa.after'), () => saOps.addAfter(), { title: t('cmd.saAddAfter') }),
    ibtn('saAddBefore', t('sa.before'), () => saOps.addBefore(), { title: t('cmd.saAddBefore') }),
    ibtn('saAddAbove', t('sa.above'), () => saOps.addAbove(), { title: t('cmd.saAddAbove') }),
    ibtn('saAddBelow', t('sa.below'), () => saOps.addBelow(), { title: t('cmd.saAddBelow') }),
    ibtn('saAssistant', t('sa.assistant'), () => saOps.addAssistant(), { title: t('cmd.saAddAssistant') }),
    ibtn('saPromote', t('sa.promote'), () => saOps.promote(), { title: t('cmd.saPromote') }),
    ibtn('saDemote', t('sa.demote'), () => saOps.demote(), { title: t('cmd.saDemote') }),
    ibtn('saMoveUp', t('sa.up'), () => saOps.moveUp(), { title: t('cmd.saMoveUp') }),
    ibtn('saMoveDown', t('sa.down'), () => saOps.moveDown(), { title: t('cmd.saMoveDown') }),
    ibtn('saRtl', t('sa.rtl'), () => saOps.rtl(), { title: t('cmd.saRtl') }));
}

/** Format pane: SmartArt Design section for a selected SmartArt graphic (or one of its shapes). */
export function smartArtDesignSection() {
  const tg = target();
  if (!tg) return null;
  const sec = section(t('sa.design'), 'saDesign',
    row(t('xsa.layout'), select(SA.SA_LAYOUTS.map((l) => ({ value: l.id, label: L(l) })), tg.g.smartArt?.variant || '', (v) => saOps.layout(v))),
    designButtons(),
    h('div', { class: 'ibtn-row' },
      ibtn('saColors', t('sa.colorsBtn'), () => colorsGallery(), { title: t('cmd.saColors') }),
      ibtn('saStyles', t('sa.stylesBtn'), () => stylesGallery(), { title: t('cmd.saStyles') }),
      ibtn('saTextPane', t('sa.textPaneBtn'), () => import('../editor/ui.js').then((m) => m.ui.showInspector('saText')), { title: t('cmd.saTextPane') }),
      ibtn('saReset', t('sa.resetBtn'), () => saOps.reset(), { title: t('cmd.saReset') })));
  sec.classList.add('tm-sa-design');
  return sec;
}
