// Pictures in the reading / split preview, handled like a piece of the note's text (as in live view): the
// corner handle resizes (ratio kept), the hover toolbar sizes (25 / 50 / 100 % of the column, original) and
// aligns, and dragging moves the picture between the note's blocks. Each one rewrites the embed's text
// (`![[img.png|center|300]]`, `![caption|300](url)`) through ctx.imageEdit = { text(), apply(changes) }; the
// preview then renders again. A plain click still opens the lightbox.
//
// Also used by the app for files and web pictures dropped on a preview: previewDropTarget() gives the block
// edge under the pointer, showDropLine() / hideDropLine() the marker.
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import '../editor/editor-icons.js';
import { embedMoveChanges, imageEmbedsInText, setImageOptions } from '../editor/mdtext.js';

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const nameOf = (p) => safeDecode(String(p ?? '').split(/[?#]/)[0]).split('/').pop().toLowerCase();
const NESTED = '.markdown-embed, .internal-embed:not(img), .md-hover-popover, a';

/** The offset where 0-based line `n` of `text` starts (the text's length past the end). */
export function lineOffset(text, n) {
  let at = 0;
  for (let i = 0; i < n; i++) { const next = text.indexOf('\n', at); if (next < 0) return text.length; at = next + 1; }
  return at;
}

/** A picture of this note itself (not one inside an embedded note, a link or a popover) with a source line. */
function editable(element, img) {
  if (!(img instanceof HTMLImageElement) || !element.contains(img)) return false;
  const nested = img.parentElement?.closest(NESTED);
  if (nested && element.contains(nested)) return false;
  const block = img.closest('[data-line]');
  return Boolean(block && element.contains(block));
}

/** The embed ({ from, to }) in `text` that the preview picture `img` shows, or null. */
export function imageSource(element, img, text) {
  const block = img.closest('[data-line]');
  if (!block) return null;
  const line = Number(block.dataset.line);
  if (!Number.isFinite(line)) return null;
  const mine = [...block.querySelectorAll('img')].filter((i) => i.closest('[data-line]') === block && editable(element, i));
  const k = mine.indexOf(img);
  const embeds = imageEmbedsInText(text).filter((e) => e.line >= line);
  const hint = img.dataset.mmSrc ? nameOf(img.dataset.mmSrc) : '';
  const fits = (e) => e && (!hint || nameOf(e.target) === hint);
  if (k >= 0 && fits(embeds[k])) return embeds[k];
  return embeds.find(fits) ?? null;
}

// ───────────────────────── the drop marker (moving a picture, files dropped on the preview)

let dropLine = null;
/** Shows the drop marker at window px: a horizontal line { x, y, width } or a caret { x, y, height, vertical: true }. */
export function showDropLine({ x, y, width = 0, height = 0, vertical = false }) {
  if (!dropLine) { dropLine = document.createElement('div'); dropLine.className = 'md-drop-line'; dropLine.setAttribute('aria-hidden', 'true'); }
  if (!dropLine.isConnected) document.body.append(dropLine);
  dropLine.classList.toggle('vertical', vertical);
  Object.assign(dropLine.style, { display: '', left: `${x}px`, top: `${y}px`, width: vertical ? '' : `${width}px`, height: vertical ? `${height}px` : '' });
}
export function hideDropLine() { if (dropLine) dropLine.style.display = 'none'; }

/** The note's own top-level blocks in the preview (not those of embedded notes), visible ones. */
function topBlocks(element) {
  return [...element.querySelectorAll('[data-line]')].filter((b) => {
    const parent = b.parentElement?.closest('[data-line]');
    if (parent && element.contains(parent)) return false;
    const nested = b.closest('.markdown-embed, .internal-embed, .md-hover-popover');
    if (nested && element.contains(nested)) return false;
    return b.getClientRects().length > 0;
  });
}

/**
 * The block edge nearest the window point over a preview: { line (0-based source line the block starts at, or
 * null for the end of the note), x, y, width } for the marker, or null when there are no blocks.
 */
export function previewDropTarget(element, x, y) {
  const blocks = topBlocks(element);
  if (!blocks.length) return null;
  const box = element.getBoundingClientRect();
  let best = null;
  for (let i = 0; i <= blocks.length; i++) {
    const prev = i ? blocks[i - 1].getBoundingClientRect() : null;
    const next = i < blocks.length ? blocks[i].getBoundingClientRect() : null;
    const edge = prev && next ? (prev.bottom + next.top) / 2 : next ? next.top - 2 : prev.bottom + 2;
    const d = Math.abs(y - edge);
    if (!best || d < best.d) best = { d, line: next ? Number(blocks[i].dataset.line) : null, y: edge };
  }
  const left = Math.max(box.left, blocks[0].getBoundingClientRect().left);
  return { line: best.line, x: left, y: best.y, width: Math.max(24, Math.min(box.right, left + box.width) - left) };
}

// ───────────────────────── the hover tools (one set for every preview)

let tools = null;
let current = null; // { element, img, ctx }

function buildTools() {
  const root = document.createElement('div');
  root.className = 'md-img-edit';
  root.innerHTML = `<div class="md-img-tools" role="toolbar"></div><span class="md-img-handle">${icon('editorImageResize')}</span><span class="md-img-badge"></span>`;
  const bar = root.firstChild;
  const button = (cls, html, title, run) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `md-img-btn ${cls}`;
    b.innerHTML = html;
    b.dataset.tip = title;
    b.addEventListener('pointerdown', (event) => { event.preventDefault(); event.stopPropagation(); });
    b.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); run(); });
    bar.append(b);
    return b;
  };
  for (const pct of [0.25, 0.5, 1]) button('size', `<span>${Math.round(pct * 100)}%</span>`, `width:${pct}`, () => rewrite({ width: Math.round(columnOf(current.img) * pct) }));
  button('original', icon('editorImageOriginal'), 'original', () => rewrite({ width: null }));
  bar.append(Object.assign(document.createElement('span'), { className: 'md-img-sep' }));
  for (const [align, name] of [['left', 'editorImageLeft'], ['center', 'editorImageCenter'], ['right', 'editorImageRight']]) {
    const b = button(`align align-${align}`, icon(name), `align:${align}`, () => rewrite({ align: alignOf(current.img) === align ? null : align }));
    b.dataset.align = align;
  }
  root.addEventListener('mouseleave', (event) => { if (!current || event.relatedTarget !== current.img) hideTools(); });
  root.querySelector('.md-img-handle').addEventListener('pointerdown', startResize);
  return root;
}

function retitle() {
  for (const b of tools.querySelectorAll('.md-img-btn')) {
    const [kind, arg] = b.dataset.tip.split(':');
    const title = kind === 'width' ? t('render.imageWidth', { pct: `${Math.round(Number(arg) * 100)}%` }) : kind === 'original' ? t('render.imageOriginal') : t(`render.imageAlign${arg[0].toUpperCase()}${arg.slice(1)}`);
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  tools.firstChild.setAttribute('aria-label', t('render.imageTools'));
  tools.querySelector('.md-img-handle').title = t('render.imageResize');
}

const alignOf = (img) => (img.classList.contains('md-img-center') ? 'center' : img.classList.contains('md-img-left') ? 'left' : img.classList.contains('md-img-right') ? 'right' : null);
const columnOf = (img) => Math.max(40, (img.closest('[data-line]') ?? img.parentElement).clientWidth);

function placeTools() {
  if (!current || !tools) return;
  const r = current.img.getBoundingClientRect();
  if (!current.img.isConnected || !r.width) { hideTools(); return; }
  Object.assign(tools.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  tools.classList.toggle('small', r.height < 72 || r.width < 220);
  tools.dataset.align = alignOf(current.img) ?? '';
}

function showTools(element, img, ctx) {
  tools ??= buildTools();
  if (!tools.isConnected) document.body.append(tools);
  current = { element, img, ctx };
  retitle();
  placeTools();
}

export function hideTools() {
  if (tools && !tools.classList.contains('resizing')) tools.style.display = 'none';
  current = null;
}

/** Rewrites the current picture's embed with new options (one change through the host). */
function rewrite(changes) {
  if (!current) return;
  const { element, img, ctx } = current;
  const text = ctx.imageEdit.text();
  const range = imageSource(element, img, text);
  if (!range) return;
  const source = text.slice(range.from, range.to);
  const next = setImageOptions(source, changes);
  hideTools();
  if (next !== source) ctx.imageEdit.apply([{ from: range.from, to: range.to, insert: next }]);
}

function startResize(event) {
  if (event.button !== 0 || !current) return;
  event.preventDefault();
  event.stopPropagation();
  const { img } = current;
  const handle = event.currentTarget;
  const badge = tools.querySelector('.md-img-badge');
  const startX = event.clientX;
  const startW = img.offsetWidth || img.getBoundingClientRect().width;
  const scale = img.getBoundingClientRect().width / (img.offsetWidth || 1) || 1;
  const align = alignOf(img);
  const factor = align === 'center' ? 2 : align === 'right' ? -1 : 1;
  const max = columnOf(img);
  let width = startW;
  try { handle.setPointerCapture(event.pointerId); } catch { /* a synthetic pointer */ }
  tools.classList.add('resizing');
  const move = (e) => {
    width = Math.max(24, Math.min(max, startW + ((e.clientX - startX) / scale) * factor));
    img.style.width = `${Math.round(width)}px`;
    img.style.height = 'auto';
    badge.textContent = `${Math.round(width)} px`;
    placeTools();
  };
  const up = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    handle.removeEventListener('pointercancel', up);
    tools.classList.remove('resizing');
    badge.textContent = '';
    if (Math.abs(width - startW) >= 1) rewrite({ width: Math.round(width) });
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
  handle.addEventListener('pointercancel', up);
}

// ───────────────────────── per preview

/** Makes the note's own pictures in `element` editable (ctx.imageEdit; not in nested previews). */
export function attachImageEditing(element, ctx, signal) {
  if (!ctx.imageEdit || (ctx.depth ?? 0) > 0) return;
  for (const img of element.querySelectorAll('img')) {
    if (!editable(element, img)) continue;
    const src = img.getAttribute('src') ?? '';
    img.dataset.mmSrc = img.dataset.srcPath || (src.startsWith('mdvault:') ? safeDecode(src.slice(8)) : /^data:/i.test(src) ? '' : src);
    img.draggable = false;
    img.classList.add('md-img-editable');
    img.title = img.title || t('render.imageMove');
  }
  element.addEventListener('mouseover', (event) => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.classList.contains('md-img-editable') && !element.classList.contains('md-img-dragging')) showTools(element, img, ctx);
  }, { signal });
  element.addEventListener('mouseout', (event) => {
    if (current?.img === event.target && !tools?.contains(event.relatedTarget)) hideTools();
  }, { signal });
  const scroller = ctx.scroller ?? element.parentElement;
  scroller?.addEventListener('scroll', () => { if (current?.element === element) placeTools(); }, { passive: true, signal });
  signal.addEventListener('abort', () => { if (current?.element === element) hideTools(); });
  element.addEventListener('pointerdown', (event) => startMove(element, ctx, event), { signal });
}

function startMove(element, ctx, event) {
  const img = event.target;
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || !(img instanceof HTMLImageElement) || !img.classList.contains('md-img-editable')) return;
  event.preventDefault();
  const start = { x: event.clientX, y: event.clientY };
  const scroller = ctx.scroller ?? element.parentElement;
  let dragging = false;
  let target = null;
  try { img.setPointerCapture(event.pointerId); } catch { /* a synthetic pointer */ }
  const move = (e) => {
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
    if (!dragging) { dragging = true; hideTools(); img.classList.add('md-img-moving'); element.classList.add('md-img-dragging'); }
    const r = scroller?.getBoundingClientRect();
    if (r) { if (e.clientY < r.top + 24) scroller.scrollTop -= 12; else if (e.clientY > r.bottom - 24) scroller.scrollTop += 12; }
    target = previewDropTarget(element, e.clientX, e.clientY);
    if (target) showDropLine(target); else hideDropLine();
  };
  const up = (e) => {
    img.removeEventListener('pointermove', move);
    img.removeEventListener('pointerup', up);
    img.removeEventListener('pointercancel', up);
    hideDropLine();
    img.classList.remove('md-img-moving');
    element.classList.remove('md-img-dragging');
    if (!dragging) return; // a click: the lightbox (preview.js onClick)
    // The click that follows the drag must not open the lightbox.
    const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
    element.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => element.removeEventListener('click', swallow, { capture: true }), 0);
    if (e.type !== 'pointerup' || !target) return;
    const text = ctx.imageEdit.text();
    const range = imageSource(element, img, text);
    if (!range) return;
    const pos = target.line == null ? text.length : lineOffset(text, target.line);
    const changes = embedMoveChanges(text, range, pos, { block: true });
    if (changes) ctx.imageEdit.apply(changes);
  };
  img.addEventListener('pointermove', move);
  img.addEventListener('pointerup', up);
  img.addEventListener('pointercancel', up);
}
