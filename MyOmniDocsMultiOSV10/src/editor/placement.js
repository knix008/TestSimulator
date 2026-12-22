// Where a picture, a shape or an equation sits in the text, as in the DOCX layout options: in line with the text, square (text
// wraps around it, left or right), top and bottom (alone on its lines, left / centre / right), behind
// the text or in front of it (placed by an offset from its paragraph, and dragged with the mouse).
// The picture carries data-wrap, data-align, data-x, data-y, data-dist (pt) and the matching CSS —
// the same that docscore's placement_style writes, so the document, the DOCX layout and HTML files agree.
import { refreshLook, groupOf } from './picturelook.js';
import { tableX, setTableX, reframe } from './tablelook.js';

export const WRAPS = ['inline', 'square', 'topBottom', 'behind', 'front'];
export const WRAP_ICONS = { inline: 'imageInline', square: 'imageWrap', topBottom: 'wrapTopBottom', behind: 'wrapBehind', front: 'wrapFront' };
export const DEFAULT_DIST = 6;

const num = (value, fallback = 0) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};
const round = (n) => Math.round(n * 100) / 100;

/** The placement of picture `el`: { wrap, align, x, y, dist }. */
export function placementOf(el) {
  const d = el.dataset;
  let wrap = WRAPS.includes(d.wrap) ? d.wrap : '';
  let align = d.align ?? '';
  if (!wrap) {
    // Older documents: only a CSS float.
    const float = el.style.float;
    wrap = float === 'left' || float === 'right' ? 'square' : 'inline';
    align = wrap === 'square' ? float : '';
  }
  if (wrap === 'square' && align !== 'right') align = 'left';
  if (wrap === 'topBottom' && !['left', 'center', 'right'].includes(align)) align = 'left';
  if (wrap === 'inline' || wrap === 'behind' || wrap === 'front') align = '';
  return { wrap, align, x: num(d.x), y: num(d.y), dist: d.dist === undefined ? (wrap === 'inline' ? 0 : DEFAULT_DIST) : num(d.dist) };
}

/** The CSS of a placement (docscore/src/export/html.rs placement_style). */
export function placementStyle({ wrap, align, x, y, dist }) {
  const d = round(Math.max(0, dist));
  if (wrap === 'square') return align === 'right' ? { float: 'right', margin: `0 0 ${d}pt ${d}pt` } : { float: 'left', margin: `0 ${d}pt ${d}pt 0` };
  if (wrap === 'topBottom') {
    const [l, r] = align === 'center' ? ['auto', 'auto'] : align === 'right' ? ['auto', '0'] : ['0', 'auto'];
    return { display: 'block', margin: `${d}pt ${r} ${d}pt ${l}` };
  }
  if (wrap === 'behind' || wrap === 'front') return { position: 'absolute', left: `${round(x)}pt`, top: `${round(y)}pt`, zIndex: wrap === 'behind' ? '-1' : '3' };
  return {};
}

/** Places picture `el` (only the parts of `change` given change; the rest stays). */
export function setPlacement(el, change) {
  const before = placementOf(el);
  const next = { ...before, ...change };
  // Into a square: left or right; into top-and-bottom: centred unless said; a new distance by default.
  if (next.wrap === 'square' && next.align !== 'right') next.align = 'left';
  if (next.wrap === 'topBottom' && !['left', 'center', 'right'].includes(next.align)) next.align = change.align ?? 'center';
  if (next.wrap === 'inline' || next.wrap === 'behind' || next.wrap === 'front') next.align = '';
  if (before.wrap === 'inline' && next.wrap !== 'inline' && change.dist === undefined) next.dist = DEFAULT_DIST;
  // From in line to behind / in front: where it was drawn, so it does not jump.
  if ((next.wrap === 'behind' || next.wrap === 'front') && before.wrap !== 'behind' && before.wrap !== 'front' && change.x === undefined) {
    const block = el.closest('p, li, h1, h2, h3, h4, h5, h6, td, th');
    if (block) {
      const zoom = el.getBoundingClientRect().width / (el.offsetWidth || 1) || 1;
      const a = el.getBoundingClientRect();
      const b = block.getBoundingClientRect();
      next.x = round(Math.max(0, (a.left - b.left) / zoom * 0.75));
      next.y = round(Math.max(0, (a.top - b.top) / zoom * 0.75));
    }
  }
  for (const key of ['float', 'margin', 'display', 'position', 'left', 'top', 'zIndex']) el.style[key] = '';
  delete el.dataset.float; // a shape's older left / right float: the placement says it now
  Object.assign(el.style, placementStyle(next));
  if (next.wrap === 'inline') {
    for (const key of ['wrap', 'align', 'x', 'y', 'dist']) delete el.dataset[key];
  } else {
    el.dataset.wrap = next.wrap;
    if (next.align) el.dataset.align = next.align; else delete el.dataset.align;
    el.dataset.x = String(round(next.x));
    el.dataset.y = String(round(next.y));
    el.dataset.dist = String(round(next.dist));
  }
  // A turned picture's room, and its place in the order (picturelook.js).
  if (el.dataset.ix) refreshLook(el);
  return next;
}

/** Pictures, shapes and equations: the objects placed in the text (a table has its own choices, below). */
export const OBJECT_SELECTOR = 'img, .shape, .math';
export const isObject = (el) => Boolean(el?.matches?.(OBJECT_SELECTOR));

/** Whether an object is placed by its offset (and so is dragged freely, not into the text). */
export const movable = (el) => isObject(el) && (el.dataset.wrap === 'behind' || el.dataset.wrap === 'front');

// ───────────────────────── tables: alone on their lines (left, centre, right) or with the text around them

export const TABLE_WRAPS = ['inline', 'square', 'behind', 'front'];
const standing = (wrap) => wrap === 'behind' || wrap === 'front';
/** Whether a table has a place or margins of its own (tablelook.js reframe writes how it stands). */
const framed = (table) => { const x = tableX(table); return Boolean(x.outer?.length || Object.keys(x.place ?? {}).length); };

/** A table's placement: { wrap: inline | square | behind | front, align: left | center | right, dist }. */
export function tablePlacementOf(table) {
  const s = table.style;
  if (standing(table.dataset.wrap)) return { wrap: table.dataset.wrap, align: table.dataset.align || 'left', dist: 0 };
  if (table.dataset.wrap === 'square' || s.float === 'left' || s.float === 'right') {
    return { wrap: 'square', align: s.float === 'right' ? 'right' : 'left', dist: table.dataset.dist === undefined ? DEFAULT_DIST : num(table.dataset.dist) };
  }
  const align = s.marginLeft === 'auto' ? (s.marginRight === 'auto' ? 'center' : 'right') : 'left';
  return { wrap: 'inline', align, dist: 0 };
}

/** Places a table (only the parts of `change` given change). A square table sits left or right. */
export function setTablePlacement(table, change) {
  const before = tablePlacementOf(table);
  const next = { ...before, ...change };
  if (standing(next.wrap) || standing(before.wrap) || framed(table)) {
    if (next.wrap === 'square' && next.align === 'center') next.align = 'left';
    if (next.wrap === 'inline') delete table.dataset.wrap; else table.dataset.wrap = next.wrap;
    if (next.align === 'left') delete table.dataset.align; else table.dataset.align = next.align;
    const place = { alignH: next.align === 'left' ? '' : next.align };
    // In the text's layer or out of it: it stands from its paragraph, where it was.
    if (standing(next.wrap) && !standing(before.wrap)) Object.assign(place, { asChar: false, relV: tableX(table).place?.relV || 'para', relH: tableX(table).place?.relH || 'column' });
    setTableX(table, { place });
    if (!reframe(table)) { for (const key of ['position', 'zIndex', 'float', 'margin']) table.style[key] = ''; if (!standing(next.wrap)) return setTablePlacement(table, next); }
    return next;
  }
  if (next.wrap === 'square' && next.align === 'center') next.align = change.align === 'center' ? 'left' : next.align;
  for (const key of ['float', 'margin', 'marginLeft', 'marginRight', 'marginTop', 'marginBottom']) table.style[key] = '';
  if (next.wrap === 'square') {
    const d = round(Math.max(0, next.dist || DEFAULT_DIST));
    table.style.float = next.align === 'right' ? 'right' : 'left';
    table.style.margin = next.align === 'right' ? `0 0 ${d}pt ${d}pt` : `0 ${d}pt ${d}pt 0`;
    table.dataset.wrap = 'square';
    table.dataset.dist = String(d);
  } else {
    if (next.align !== 'left') table.style.marginLeft = 'auto';
    if (next.align === 'center') table.style.marginRight = 'auto';
    delete table.dataset.wrap;
    delete table.dataset.dist;
  }
  return next;
}

/**
 * Drags a picture that is behind or in front of the text: its offset follows the pointer.
 * zoom: the view's zoom; onDone() when let go after a move.
 */
export function dragPicture(event, el, zoom, onDone, onMove) {
  event.preventDefault();
  // (The objects of its group go with it.)
  const all = groupOf(el).filter(movable).map((one) => ({ one, start: placementOf(one) }));
  const x0 = event.clientX;
  const y0 = event.clientY;
  let moved = false;
  const move = (e) => {
    const dx = (e.clientX - x0) / zoom * 0.75;
    const dy = (e.clientY - y0) / zoom * 0.75;
    if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 3) return;
    moved = true;
    for (const { one, start } of all) {
      one.style.left = `${round(start.x + dx)}pt`;
      one.style.top = `${round(start.y + dy)}pt`;
      one.dataset.x = String(round(start.x + dx));
      one.dataset.y = String(round(start.y + dy));
    }
    onMove?.();
  };
  const up = () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    document.documentElement.classList.remove('dragging-object');
    if (moved) onDone();
  };
  document.documentElement.classList.add('dragging-object');
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}
