// Package extras — diagram graphic commands: Convert to Diagram Graphic (gallery of layouts drawn from the
// selected bullets, live preview of the slide), Change Layout of a diagram graphic, Convert to
// Text, Convert to Shapes; the diagram section of the Format pane.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { findElement } from '../core/model.js';
import { renderSlide } from '../render/render.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, section, ibtn } from '../editor/controls.js';
import { canvas } from '../editor/canvas.js';
import { SA_LAYOUTS, saLayout, buildDiagram, nodesFromText, isDiagram, diagramNodes, diagramToTextElement, diagramToShapes } from './diagram.js';

/** The element the commands work on: a diagram group, or a text-bearing object. */
export function diagramSource() {
  if (!store.doc || !store.slide) return null;
  const id = canvas.editing?.id || store.selection[0];
  if (!id) return null;
  const f = findElement(store.slide, id);
  if (!f) return null;
  let el = f.el;
  if (f.parent && isDiagram(f.parent)) el = f.parent;
  return el;
}
export const canConvertToDiagram = () => { const e = diagramSource(); return !!e && (isDiagram(e) || (!!e.text && nodesFromText(e.text).length > 0)); };
export const isDiagramSelected = () => isDiagram(diagramSource());

/** The box a converted graphic gets: the text object's box (at least a usable size, kept on the slide). */
function targetBox(src) {
  const S = store.doc.size;
  const w = Math.max(src.w, Math.min(S.w * 0.8, 520)), h = Math.max(src.h, Math.min(S.h * 0.55, 300));
  const x = Math.min(Math.max(0, src.x - (w - src.w) / 2), S.w - w), y = Math.min(Math.max(0, src.y - (h - src.h) / 2), S.h - h);
  return { x, y, w, h };
}
function nodesOf(src) { return isDiagram(src) ? diagramNodes(src) : nodesFromText(src.text); }

/** Replace `src` on the current slide by `make(src)` (one undo step). */
function replaceElement(src, make, label) {
  let made = null;
  store.change(label, () => {
    const f = findElement(store.slide, src.id);
    if (!f) return;
    const i = f.list.indexOf(f.el);
    made = make(f.el);
    const list = Array.isArray(made) ? made : [made];
    f.list.splice(i, 1, ...list);
  });
  const list = Array.isArray(made) ? made : made ? [made] : [];
  if (list.length) store.select(list.map((x) => x.id));
  return made;
}

/** Convert the selected text (or re-lay out the selected diagram) with a gallery layout. */
export function convertToDiagram(layoutId, srcEl = null) {
  const src = srcEl || diagramSource();
  if (!src) { toast(t('xsa.selectText'), { kind: 'warn' }); return null; }
  const nodes = nodesOf(src);
  if (!nodes.length) { toast(t('xsa.noText'), { kind: 'warn' }); return null; }
  if (canvas.editing) canvas.endEdit();
  const fresh = findElement(store.slide, src.id)?.el || src;
  const box = isDiagram(fresh) ? { x: fresh.x, y: fresh.y, w: fresh.w, h: fresh.h } : targetBox(fresh);
  return replaceElement(fresh, (old) => {
    const g = buildDiagram(layoutId, nodesOf(old), box);
    if (old.name && !isDiagram(old) && !old.placeholder) g.name = `Diagram ${saLayout(layoutId).kind}`;
    for (const k of ['opacity', 'alt']) if (old[k] !== undefined) g[k] = old[k];
    return g;
  }, isDiagram(fresh) ? t('xsa.changeLayout') : t('cmd.convertToDiagram'));
}

export function diagramToText() {
  const src = diagramSource();
  if (!isDiagram(src)) { toast(t('xsa.selectDiagram'), { kind: 'warn' }); return null; }
  if (canvas.editing) canvas.endEdit();
  return replaceElement(src, (g) => diagramToTextElement(g), t('cmd.diagramToText'));
}
export function diagramToShapesCmd() {
  const src = diagramSource();
  if (!isDiagram(src)) { toast(t('xsa.selectDiagram'), { kind: 'warn' }); return null; }
  if (canvas.editing) canvas.endEdit();
  return replaceElement(src, (g) => diagramToShapes(g), t('cmd.diagramToShapes'));
}

// ───────────── gallery dialog ─────────────

function miniSlide(group, w) {
  const doc = store.doc;
  const k = w / doc.size.w;
  const box = h('div', { class: 'xsa-mini', style: `position:relative;width:${w}px;height:${Math.round(doc.size.h * k)}px;overflow:hidden;border-radius:3px;background:#fff` });
  const pad = 0.06;
  const scaled = buildDiagram(group.diagram.variant, group._nodes, { x: doc.size.w * pad, y: doc.size.h * pad, w: doc.size.w * (1 - 2 * pad), h: doc.size.h * (1 - 2 * pad) });
  const el = renderSlide({ id: 'xsa-prev', elements: [scaled], background: null, hideMaster: true }, doc, { mode: 'thumb', mediaUrl: (id) => store.mediaUrl(id) });
  el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`;
  box.appendChild(el);
  return box;
}

/** Convert to Diagram Graphic / Change Layout gallery with a live preview of the slide. */
export function diagramGallery() {
  const src = diagramSource();
  if (!src || (!isDiagram(src) && !nodesFromText(src.text || null).length)) { toast(t('xsa.selectText'), { kind: 'warn' }); return null; }
  const nodes = nodesOf(src);
  const changing = isDiagram(src);
  const box = changing ? { x: src.x, y: src.y, w: src.w, h: src.h } : targetBox(src);
  const st = { layout: changing ? (src.diagram?.variant || saLayout(src.diagram?.kind || 'list').id) : 'verticalBullet' };
  const grid = h('div', { class: 'xsa-grid', 'data-testid': 'xsa-grid' });
  const big = h('div', { class: 'xsa-preview', 'data-testid': 'xsa-preview' });
  const nameEl = h('div', { class: 'xsa-name', style: 'font-weight:600;margin:6px 0 2px' });
  const descEl = h('div', { class: 'dlg-hint', style: 'max-width:420px' });
  const drawBig = (id) => {
    const doc = store.doc;
    const g = buildDiagram(id, nodes, box);
    const slide = { ...store.slide, elements: store.slide.elements.map((e) => (e.id === src.id ? g : e)) };
    const w = 420, k = w / doc.size.w;
    big.replaceChildren();
    const frame = h('div', { style: `position:relative;width:${w}px;height:${Math.round(doc.size.h * k)}px;overflow:hidden;border:1px solid var(--border);border-radius:4px` });
    const el = renderSlide(slide, doc, { mode: 'thumb', mediaUrl: (mid) => store.mediaUrl(mid) });
    el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:scale(${k})`;
    frame.appendChild(el);
    big.appendChild(frame);
    big.dataset.layout = id;
    const L0 = saLayout(id);
    nameEl.textContent = L(L0);
    descEl.textContent = t(`xsa.desc.${L0.kind}`);
  };
  for (const lay of SA_LAYOUTS) {
    const g = buildDiagram(lay.id, nodes, box);
    g._nodes = nodes;
    const cell = h('button', { type: 'button', class: `xsa-cell${lay.id === st.layout ? ' active' : ''}`, 'data-layout': lay.id, title: L(lay) }, miniSlide(g, 112), h('span', { class: 'xsa-cap', text: L(lay) }));
    cell.addEventListener('mouseenter', () => drawBig(lay.id));
    cell.addEventListener('mouseleave', () => drawBig(st.layout));
    cell.addEventListener('focus', () => drawBig(lay.id));
    cell.addEventListener('click', () => { st.layout = lay.id; grid.querySelectorAll('.xsa-cell').forEach((c) => c.classList.toggle('active', c === cell)); drawBig(lay.id); });
    cell.addEventListener('dblclick', () => ctx.q('.dialog-footer button.primary')?.click());
    grid.appendChild(cell);
  }
  drawBig(st.layout);
  const levels = Math.max(...nodes.map((n) => n.level)) + 1;
  const info = h('div', { class: 'dlg-hint', 'data-testid': 'xsa-info', text: t('xsa.info', { n: nodes.length, levels }) });
  const body = h('div', { class: 'xsa-dialog' }, h('div', { class: 'xsa-left' }, grid), h('div', { class: 'xsa-right' }, h('div', { class: 'dlg-hint', text: t('xsa.livePreview') }), big, nameEl, descEl, info));
  const ctx = openDialog({ id: 'diagram-convert', title: changing ? t('xsa.changeLayout') : t('cmd.convertToDiagram'), icon: 'saConvert', size: 'l', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: changing ? t('xsa.apply') : t('xsa.convert'), primary: true, icon: 'saConvert', id: 'xsa-ok', action: () => { convertToDiagram(st.layout, src); return st.layout; } },
  ] });
  return ctx;
}

/** Format pane: the diagram section of a selected diagram graphic. */
export function diagramSection(e) {
  if (!isDiagram(e)) return null;
  const lay = saLayout(e.diagram?.variant || e.diagram?.kind || 'list');
  return section(t('xsa.section'), 'diagram',
    h('div', { class: 'insp-row' }, h('label', { text: t('xsa.layout') }), h('div', { class: 'insp-ctl', text: L(lay) })),
    h('div', { class: 'ibtn-row', style: 'flex-wrap:wrap;gap:4px' },
      ibtn('saConvert', t('xsa.changeLayout'), () => diagramGallery()),
      ibtn('saToText', t('cmd.diagramToText'), () => diagramToText()),
      ibtn('saToShapes', t('cmd.diagramToShapes'), () => diagramToShapesCmd())));
}

/** Context-menu rows (item = commands.item). */
export function diagramMenuItems(el, item) {
  if (isDiagram(el)) return [item('convertToDiagram', { label: t('xsa.changeLayout') }), item('diagramToText'), item('diagramToShapes'), { separator: true }];
  if (el?.text && nodesFromText(el.text).length) return [item('convertToDiagram'), { separator: true }];
  return [];
}
