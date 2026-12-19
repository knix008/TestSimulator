// How a picture, a drawn shape or an equation is shown beyond its size and place (docscore/src/objx.rs
// ImageX): cropped, turned, mirrored, its light and colours, outline, corners, shadow, glow and
// reflection, what its place goes by, its group and its place in the order. Kept whole as JSON in
// data-ix; the CSS beside it, the same that the core writes, shows it.
import { lineParts } from './tablelook.js';
import { placementOf, placementStyle } from './placement.js';

const PX = 0.75; // px → pt
const round = (v) => Math.round(v * 100) / 100;
const FIELDS = ['crop', 'rotate', 'flipH', 'flipV', 'unlocked', 'brightness', 'contrast', 'transparency', 'tone', 'border', 'shadow', 'shadowDist', 'form', 'radius', 'saturation', 'glow', 'glowSize', 'reflection', 'key', 'keyNear', 'original', 'relH', 'relV', 'relX', 'relY', 'alignH', 'alignV', 'group', 'order'];

export function objectX(el) {
  try { return el.dataset.ix ? JSON.parse(el.dataset.ix) : {}; } catch { return {}; }
}
export const turnOf = (el) => (el?.dataset?.ix ? objectX(el).rotate || 0 : 0);

/** Cut away at the top, right, bottom and left, as fractions. */
export function cutOf(x) {
  const c = (x.crop ?? []).map((v) => Math.min(0.95, Math.max(0, v / 100)));
  return c.length === 4 && c.some((v) => v > 0.0005) && c[0] + c[2] < 0.99 && c[1] + c[3] < 0.99 ? c : null;
}

/** An object's own size in pt (not the room it takes when it is turned). */
export function sizeOf(el) {
  const side = (name, data) => parseFloat(el.style[name]) || Number(el.dataset[data]) || 0;
  let [w, h] = [side('width', 'w'), side('height', 'h')];
  if (!w || !h) { w ||= el.offsetWidth * PX; h ||= el.offsetHeight * PX; }
  return [w, h];
}

/** The CSS of what `x` says, for an object of w × h pt in its place. */
export function lookStyle(x, [w, h], place) {
  const css = {};
  const cut = cutOf(x);
  if (cut) css['object-view-box'] = `inset(${cut.map((v) => `${round(v * 100)}%`).join(' ')})`;
  if (x.rotate) {
    css.rotate = `${round(x.rotate)}deg`;
    const a = (x.rotate * Math.PI) / 180;
    const [sin, cos] = [Math.abs(Math.sin(a)), Math.abs(Math.cos(a))];
    const [ex, ey] = [round((w * cos + h * sin - w) / 2), round((w * sin + h * cos - h) / 2)];
    const d = Math.max(0, place.dist);
    const [dx, dy] = [round(ex + d), round(ey + d)];
    if (w > 0 && h > 0) {
      if (place.wrap === 'square') css.margin = place.align === 'right' ? `${ey}pt ${ex}pt ${dy}pt ${dx}pt` : `${ey}pt ${dx}pt ${dy}pt ${ex}pt`;
      else if (place.wrap === 'topBottom') css.margin = place.align === 'center' ? `${dy}pt auto` : place.align === 'right' ? `${dy}pt ${ex}pt ${dy}pt auto` : `${dy}pt auto ${dy}pt ${ex}pt`;
      else if (place.wrap === 'inline') css.margin = `${ey}pt ${ex}pt`;
    }
  }
  if (x.flipH || x.flipV) css.scale = `${x.flipH ? -1 : 1} ${x.flipV ? -1 : 1}`;
  const filter = [];
  if (x.brightness) filter.push(`brightness(${round(1 + x.brightness / 100)})`);
  if (x.contrast) filter.push(`contrast(${round(1 + x.contrast / 100)})`);
  if (x.saturation) filter.push(`saturate(${round(1 + x.saturation / 100)})`);
  if (x.tone) filter.push({ gray: 'grayscale(1)', sepia: 'sepia(1)', black: 'grayscale(1) contrast(100)' }[x.tone] ?? '');
  if (x.shadow) { const d = round(x.shadowDist > 0 ? x.shadowDist : 3); filter.push(`drop-shadow(${d}pt ${d}pt ${d}pt ${x.shadow})`); }
  if (x.glow) { const d = round(x.glowSize > 0 ? x.glowSize : 6); filter.push(`drop-shadow(0pt 0pt ${d}pt ${x.glow}) drop-shadow(0pt 0pt ${round(d / 2)}pt ${x.glow})`); }
  if (filter.length) css.filter = filter.join(' ');
  if (x.reflection > 0) css['-webkit-box-reflect'] = `below 1pt linear-gradient(transparent ${round(100 - Math.min(100, x.reflection))}%, rgba(0, 0, 0, 0.45))`;
  if (x.order) css['z-index'] = String(x.order);
  if (x.transparency > 0) css.opacity = String(round(1 - Math.min(100, x.transparency) / 100));
  const line = lineParts(x.border);
  if (line) { css.border = `${round(line.width)}pt ${line.style} ${line.color}`; css['box-sizing'] = 'border-box'; }
  if (x.form === 'round') css['border-radius'] = x.radius > 0 ? `${round(x.radius)}pt` : '10%';
  if (x.form === 'oval') css['border-radius'] = '50%';
  return css;
}

/** Writes the look again (after its size or place changed). */
export function refreshLook(el, x = objectX(el)) {
  const s = el.style;
  for (const k of ['object-view-box', 'rotate', 'scale', 'filter', '-webkit-box-reflect', 'opacity']) s.removeProperty(k);
  // (A shape's outline and corners are its own.)
  if (el.tagName === 'IMG') for (const k of ['border', 'box-sizing', 'border-radius']) s.removeProperty(k);
  const place = placementOf(el);
  const placed = placementStyle(place);
  s.margin = placed.margin ?? '';
  s.zIndex = placed.zIndex ?? '';
  for (const [k, v] of Object.entries(lookStyle(x, sizeOf(el), place))) s.setProperty(k, v);
}

/** Changes what `change` names; the rest stays. */
export function setObjectX(el, change) {
  const next = { ...objectX(el), ...change };
  if (next.rotate) next.rotate = round(((next.rotate % 360) + 360) % 360);
  if (next.crop && !cutOf(next)) delete next.crop;
  if (next.crop) next.crop = next.crop.map((v) => round(Math.max(0, v)));
  const x = Object.fromEntries(FIELDS.filter((k) => next[k] && (!Array.isArray(next[k]) || next[k].length)).map((k) => [k, next[k]]));
  if (Object.keys(x).length) el.dataset.ix = JSON.stringify(x); else delete el.dataset.ix;
  refreshLook(el, x);
  return x;
}

/** The objects of one group in the same text, `el` among them. */
export function groupOf(el) {
  const { group } = objectX(el);
  if (!group) return [el];
  const root = el.closest('.doc-body, .doc-notes, [contenteditable="true"]') ?? el.parentElement;
  return [...root.querySelectorAll('[data-ix*=\'"group"\']')].filter((o) => objectX(o).group === group);
}

// ───────────────────────── placed by the page

const placed = new WeakMap();

/** Objects whose place goes by the page or its margins: where that is from their paragraph. An object moved since goes by its new place. */
export function placeByPage(view) {
  if (!view.boxes?.length) return;
  const stack = view.stack.getBoundingClientRect();
  for (const el of view.flow.querySelectorAll('[data-ix*=\'"rel\'][data-wrap]')) {
    if (el.dataset.wrap !== 'behind' && el.dataset.wrap !== 'front') continue;
    const x = objectX(el);
    const block = el.offsetParent;
    if (!block || (!x.relH && !x.relV)) continue;
    const r = block.getBoundingClientRect();
    const left = (r.left - stack.left) / view.zoom + block.clientLeft;
    const top = (r.top - stack.top) / view.zoom + block.clientTop;
    const box = view.boxes[view.pageAtY(top + 1)] ?? view.boxes[0];
    const p = box.p;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const across = { from: (p.x ?? 0) + (x.relH === 'margin' ? p.left : 0), span: p.width - (x.relH === 'margin' ? p.left + p.right : 0) };
    const down = { from: box.top + (x.relV === 'margin' ? p.top : 0), span: p.height - (x.relV === 'margin' ? p.top + p.bottom : 0) };
    const now = [Number(el.dataset.x) || 0, Number(el.dataset.y) || 0];
    const last = placed.get(el);
    if (last && (Math.abs(last[0] - now[0]) > 0.05 || Math.abs(last[1] - now[1]) > 0.05)) {
      const moved = {};
      if (x.relH && Math.abs(last[0] - now[0]) > 0.05) Object.assign(moved, { relX: round((left + now[0] / PX - across.from) * PX), alignH: '' });
      if (x.relV && Math.abs(last[1] - now[1]) > 0.05) Object.assign(moved, { relY: round((top + now[1] / PX - down.from) * PX), alignV: '' });
      Object.assign(x, setObjectX(el, moved), { alignH: '', alignV: '', ...(moved.alignH === '' ? {} : { alignH: x.alignH }), ...(moved.alignV === '' ? {} : { alignV: x.alignV }) });
    }
    const at = (align, area, size, offset) => area.from + ({ left: 0, top: 0, center: (area.span - size) / 2, middle: (area.span - size) / 2, right: area.span - size, bottom: area.span - size }[align] ?? offset / PX);
    const to = [x.relH ? round((at(x.alignH, across, w, x.relX ?? 0) - left) * PX) : now[0], x.relV ? round((at(x.alignV, down, h, x.relY ?? 0) - top) * PX) : now[1]];
    if (Math.abs(to[0] - now[0]) > 0.01 || Math.abs(to[1] - now[1]) > 0.01) {
      el.dataset.x = String(to[0]);
      el.dataset.y = String(to[1]);
      el.style.left = `${to[0]}pt`;
      el.style.top = `${to[1]}pt`;
    }
    placed.set(el, to);
  }
}
/** Its place was set on purpose: it is not one that was moved. */
export const forgetPlace = (el) => placed.delete(el);
