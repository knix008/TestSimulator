// How a picture, a drawn shape or an equation is shown beyond its size and place (docscore/src/objx.rs
// ImageX): cropped, turned, mirrored, its light and colours, outline, corners, shadow, glow and
// reflection, what its place goes by, its group and its place in the order. Kept whole as JSON in
// data-ix; the CSS beside it, the same that the core writes, shows it.
import { lineParts } from './tablelook.js';
import { washed } from './drawnlook.js';
import { placementOf, placementStyle } from './placement.js';
import { OUTLINES } from './shapes.js';

const PX = 0.75; // px → pt
const BEHIND = 100000;
const round = (v) => Math.round(v * 100) / 100;
const FIELDS = ['crop', 'rotate', 'flipH', 'flipV', 'unlocked', 'brightness', 'contrast', 'transparency', 'tone', 'border', 'shadow', 'shadowDist', 'form', 'radius', 'saturation', 'glow', 'glowSize', 'reflection', 'key', 'keyNear', 'effect', 'effectAmount', 'cutout', 'original', 'relH', 'relV', 'relX', 'relY', 'alignH', 'alignV', 'group', 'order', 'obj'];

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

/** How much wider and higher than itself (on each side) the room of a turned one is. */
function roomOf(angle, w, h) {
  const a = (angle * Math.PI) / 180;
  const [sin, cos] = [Math.abs(Math.sin(a)), Math.abs(Math.cos(a))];
  return [round((w * cos + h * sin - w) / 2), round((w * sin + h * cos - h) / 2)];
}

/** The CSS of an object's own margins, its place in its paragraph and its soft edges (drawx.rs ObjX::css). */
function moreStyle(obj, w, room, { wrap, align, dist }) {
  const css = {};
  const four = obj.margins?.length === 4;
  const m = (i) => (i % 2 === 0 ? room[1] : room[0]) + (four ? obj.margins[i] : wrap === 'square' && i === (align === 'right' ? 1 : 3) ? 0 : Math.max(0, dist));
  const at = obj.at?.length === 2 ? obj.at : null;
  const [x, y] = at ? [at[0], at[1]] : [0, 0];
  if (wrap === 'square' && (four || at)) {
    const [l, r] = align === 'right' ? [m(3), m(1) + Math.max(0, x)] : [m(3) + x, m(1)];
    css.margin = `${round(m(0) + y)}pt ${round(r)}pt ${round(m(2))}pt ${round(l)}pt`;
    if (y > 0) css['shape-outside'] = `inset(${round(y)}pt 0 0 0)`;
  }
  if (wrap === 'topBottom' && (four || at)) {
    if (y) {
      const left = align === 'center' ? `calc((100% - ${round(w)}pt) / 2)` : align === 'right' ? `calc(100% - ${round(w)}pt)` : `${round(x)}pt`;
      Object.assign(css, { float: 'left', clear: 'both', margin: `${round(m(0) + y)}pt 0 ${round(m(2))}pt ${left}`, 'margin-right': `calc(100% - ${round(w)}pt - ${left})` });
      if (y > 0) css['shape-outside'] = `inset(${round(y)}pt 0 0 0)`;
    } else if (align === 'left' || !align) css.margin = `${round(m(0))}pt auto ${round(m(2))}pt ${round(x)}pt`;
    else css.margin = `${round(m(0))}pt ${align === 'center' ? 'auto' : '0'} ${round(m(2))}pt auto`;
  }
  if (wrap === 'inline' && four && obj.margins.some(Boolean)) css.margin = [0, 1, 2, 3].map((i) => `${round(m(i))}pt`).join(' ');
  if (obj.soft > 0) {
    const s = round(obj.soft);
    const side = (to) => `linear-gradient(to ${to}, transparent, #000 ${s}pt, #000 calc(100% - ${s}pt), transparent)`;
    css['mask-image'] = `${side('right')}, ${side('bottom')}`;
    css['mask-composite'] = 'intersect';
  }
  return css;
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
  if (x.obj) Object.assign(css, moreStyle(x.obj, w, x.rotate && w > 0 && h > 0 ? roomOf(x.rotate, w, h) : [0, 0], place));
  if (x.flipH || x.flipV) css.scale = `${x.flipH ? -1 : 1} ${x.flipV ? -1 : 1}`;
  const filter = [];
  const wash = washed(x);
  if (wash) filter.push(wash);
  else if (x.brightness) filter.push(`brightness(${round(1 + x.brightness / 100)})`);
  if (!wash && x.contrast) filter.push(`contrast(${round(1 + x.contrast / 100)})`);
  if (x.saturation) filter.push(`saturate(${round(1 + x.saturation / 100)})`);
  if (x.tone && !(wash && x.tone === 'gray')) filter.push({ gray: 'grayscale(1)', sepia: 'sepia(1)', black: 'grayscale(1) contrast(100)' }[x.tone] ?? '');
  if (x.shadow) { const d = round(x.shadowDist > 0 ? x.shadowDist : 3); filter.push(`drop-shadow(${d}pt ${d}pt ${d}pt ${x.shadow})`); }
  if (x.glow) { const d = round(x.glowSize > 0 ? x.glowSize : 6); filter.push(`drop-shadow(0pt 0pt ${d}pt ${x.glow}) drop-shadow(0pt 0pt ${round(d / 2)}pt ${x.glow})`); }
  if (filter.length) css.filter = filter.join(' ');
  if (x.reflection > 0) css['-webkit-box-reflect'] = `below 1pt linear-gradient(transparent ${round(100 - Math.min(100, x.reflection))}%, rgba(0, 0, 0, 0.45))`;
  // (Files count all objects in one order: one behind the text stays under it, whatever its number.)
  if (x.order) css['z-index'] = String(place.wrap === 'behind' && x.order > 0 ? x.order - BEHIND : x.order);
  if (x.transparency > 0) css.opacity = String(round(1 - Math.min(100, x.transparency) / 100));
  const line = lineParts(x.border);
  if (line) { css.border = `${round(line.width)}pt ${line.style} ${line.color}`; css['box-sizing'] = 'border-box'; }
  if (x.form === 'round') css['border-radius'] = x.radius > 0 ? `${round(x.radius)}pt` : '10%';
  if (x.form === 'oval') css['border-radius'] = '50%';
  if (OUTLINES[x.form]) Object.assign(css, { 'mask-image': formMask(OUTLINES[x.form]), 'mask-size': '100% 100%', 'mask-repeat': 'no-repeat' });
  return css;
}

/** The mask that cuts a picture to an outline of shapes.js (the core writes the same: objx.rs form_mask). */
export function formMask(path) {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 21600 21600' preserveAspectRatio='none'><path d='${path}'/></svg>`;
  return `url('data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/'/g, '%27').replace(/ /g, '%20')}')`;
}

/** Writes the look again (after its size or place changed). */
export function refreshLook(el, x = objectX(el)) {
  const s = el.style;
  for (const k of ['object-view-box', 'rotate', 'scale', 'filter', '-webkit-box-reflect', 'opacity', 'shape-outside', 'clear', 'mask-image', 'mask-composite', 'mask-size', 'mask-repeat']) s.removeProperty(k);
  // (A shape's outline and corners are its own.)
  if (el.tagName === 'IMG') for (const k of ['border', 'box-sizing', 'border-radius']) s.removeProperty(k);
  const place = placementOf(el);
  const placed = placementStyle(place);
  s.margin = placed.margin ?? '';
  s.zIndex = placed.zIndex ?? '';
  if (x.obj) s.float = placed.float ?? '';
  // (A drawn shape's drawing is mirrored, not its text.)
  const look = el.classList.contains('drawn') && el.dataset.shape !== 'group' ? { ...x, flipH: false, flipV: false } : x;
  for (const [k, v] of Object.entries(lookStyle(look, sizeOf(el), place))) s.setProperty(k, v);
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

const bare = (v) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);

/** What an object has beyond its plain look (drawx.rs ObjX): {} when nothing. */
export const moreOf = (el) => objectX(el).obj ?? {};

/** Changes parts of it: { line: {…} } changes only what it names in the line, { cast: null } takes the shadow away. */
export function setMore(el, change) {
  const next = { ...moreOf(el) };
  for (const [k, v] of Object.entries(change)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = Object.fromEntries(Object.entries({ ...next[k], ...v }).filter(([, one]) => !bare(one)));
      if (Object.keys(inner).length) next[k] = inner; else delete next[k];
    } else if (bare(v)) delete next[k]; else next[k] = v;
  }
  return setObjectX(el, { obj: Object.keys(next).length ? next : null });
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
const settling = new WeakMap(); // object → { key, turns }: a layout that does not come to rest is left as it is

/** The page under the paragraph of an object, and the areas its place is counted from, in the px of the flow. */
function areasOf(view, el, x) {
  const block = el.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, figcaption') ?? el.offsetParent;
  if (!block || !block.isConnected) return null;
  const stack = view.stack.getBoundingClientRect();
  const r = block.getBoundingClientRect();
  const s = getComputedStyle(block);
  const px = (k) => parseFloat(s[k]) || 0;
  const left = (r.left - stack.left) / view.zoom + block.clientLeft;
  const top = (r.top - stack.top) / view.zoom + block.clientTop;
  const index = Math.max(0, view.pageAtY(top + 1));
  const box = view.boxes[index] ?? view.boxes[0];
  const p = box.p;
  const column = { from: left + px('paddingLeft'), span: block.clientWidth - px('paddingLeft') - px('paddingRight') };
  // In a header or footer both the paper and the page are the frame of that part.
  const part = el.closest('.sheet-part:not(.sheet-master)');
  const frame = part?.getBoundingClientRect();
  const across = frame ? { from: (frame.left - stack.left) / view.zoom, span: frame.width / view.zoom } : x.obj?.byColumn ? column : { from: (p.x ?? 0) + (x.relH === 'margin' ? p.left : 0), span: p.width - (x.relH === 'margin' ? p.left + p.right : 0) };
  const down = frame ? { from: (frame.top - stack.top) / view.zoom, span: frame.height / view.zoom } : { from: box.top + (x.relV === 'margin' ? p.top : 0), span: p.height - (x.relV === 'margin' ? p.top + p.bottom : 0) };
  const odd = (view.info?.[index]?.number ?? index + 1) % 2 === 1;
  return { block, left, top, column, across, down, odd, padTop: px('paddingTop'), text: { from: box.top + p.top, to: box.top + p.height - p.bottom } };
}

/** Where `align` puts something `size` long in an area, `offset` pt from there (inwards from the right and the bottom). */
function spotIn(area, align, size, offset, odd) {
  const side = { inside: odd ? 'left' : 'right', outside: odd ? 'right' : 'left', top: 'left', middle: 'center', bottom: 'right' }[align] ?? align;
  const off = (offset || 0) / PX;
  if (side === 'center') return area.from + (area.span - size) / 2 + off;
  return side === 'right' ? area.from + area.span - size - off : area.from + off;
}

/** Objects and their cells. The Hangul formats show only what is in a cell: an object that stands wholly
 * outside its own is not drawn (data-away; a selected one is, so that it can be brought back). One in front
 * of or behind the text that is to stay with it (not `loose`) is never above the top of the cell. */
export function hideAway(view) {
  const on = Boolean(view.doc?.look?.x?.halfSpaces);
  const marked = new Set(view.stack.querySelectorAll('[data-away]'));
  if (on) {
    const [found, tops] = [[], []];
    // How far the objects of a cell whose text stands in its middle or at its foot go up again, so that
    // none of them hangs out below: no farther than the text came down.
    const raised = new Map();
    const lift = (cell, b) => {
      if (raised.has(cell)) return raised.get(cell);
      let up = 0;
      const first = cell.firstElementChild;
      if (first && /middle|bottom/.test(getComputedStyle(cell).verticalAlign)) {
        for (const el of cell.querySelectorAll('[data-wrap="front"], [data-wrap="behind"]')) {
          if (el.closest('td, th') !== cell || el.parentElement.closest('.shape') || /"(?:loose":true|relV")/.test(el.dataset.ix ?? '')) continue;
          const a = el.getBoundingClientRect();
          const told = (((Number(el.dataset.y) || 0) - (parseFloat(el.style.top) || 0)) / PX) * view.zoom;
          if (a.height && a.height <= b.height) up = Math.max(up, a.bottom + told - b.bottom);
        }
        up = Math.max(0, Math.min(up, first.getBoundingClientRect().top - b.top));
      }
      raised.set(cell, up);
      return up;
    };
    const roots = [view.flow, ...(view.sheets?.querySelectorAll('.sheet-part') ?? [])];
    for (const el of roots.flatMap((r) => [...r.querySelectorAll('td [data-wrap]:not([data-wrap="inline"]), th [data-wrap]:not([data-wrap="inline"])')])) {
      if (!el.matches('img, .shape') || el.parentElement.closest('.shape')) continue;
      const cell = el.closest('td, th');
      const [a, b] = [el.getBoundingClientRect(), cell.getBoundingClientRect()];
      if (!a.height || !b.width) continue;
      let [top, bottom] = [a.top, a.bottom];
      if (el.matches('[data-wrap="front"], [data-wrap="behind"]') && !/"(?:loose":true|relV")/.test(el.dataset.ix ?? '')) {
        const y = Number(el.dataset.y) || 0;
        const told = ((y - (parseFloat(el.style.top) || 0)) / PX) * view.zoom - lift(cell, b); // from where it is shown to where it says
        const down = Math.max(0, b.top - (top + told));
        const move = down - lift(cell, b);
        tops.push([el, Math.abs(move) > 0.5 ? round(y + (move / view.zoom) * PX) : y]);
        top += told + down; bottom += told + down;
      }
      const slack = 2 * view.zoom;
      const gone = (from, to, start, end) => to <= start + Math.min(slack, (to - from) / 2) || from >= end - Math.min(slack, (to - from) / 2);
      if (gone(a.left, a.right, b.left, b.right) || gone(top, bottom, b.top, b.bottom)) found.push(el);
    }
    for (const [el, y] of tops) if (Math.abs((parseFloat(el.style.top) || 0) - y) > 0.05) el.style.top = `${y}pt`;
    for (const el of found) { if (!marked.delete(el)) el.setAttribute('data-away', ''); }
  }
  for (const el of marked) el.removeAttribute('data-away');
}

const beside = new Map(); // the objects drawn beside another, and those that hold their room

/**
 * Pictures of one paragraph with the text above and below them that do not cover each other from side to side share
 * a band: the first takes the room, the others stand beside it. (The style sheet has each begin below the one before.)
 */
export function sideBySide(view) {
  for (const [el, kept] of beside) {
    beside.delete(el);
    if (el.isConnected && el.style.cssText === kept) { for (const k of ['position', 'left', 'top']) el.style.removeProperty(k); refreshLook(el); if (!el.getAttribute('style')) el.removeAttribute('style'); }
  }
  const groups = new Map();
  for (const el of view.flow.querySelectorAll('[data-wrap="topBottom"]')) groups.set(el.parentElement, [...(groups.get(el.parentElement) ?? []), el]);
  const writes = [];
  for (const [parent, list] of groups) {
    if (list.length < 2) continue;
    const span = parent.clientWidth * PX;
    let band = null;
    for (const el of list) {
      const x = objectX(el);
      const [w, h] = sizeOf(el);
      // Only one right after the other; what goes by the page has its own way (flowByPage).
      const after = band && band.last.nextSibling === el;
      if (x.relH || x.relV || x.rotate || x.obj?.cap || !(w > 0 && h > 0)) { band = null; continue; }
      const [dx, y] = x.obj?.at?.length === 2 ? x.obj.at : [0, 0];
      const d = Math.max(0, placementOf(el).dist || 0);
      const m = x.obj?.margins?.length === 4 ? x.obj.margins : [d, 0, d, 0];
      const left = { center: (span - w) / 2, right: span - w }[el.dataset.align] ?? dx;
      const one = { el, left, right: left + w, top: y, bottom: y + h, low: m[2] };
      if (!after || y >= band.bottom - 0.5 || one.bottom <= band.top || band.all.some((o) => one.left < o.right - 0.5 && one.right > o.left + 0.5)) {
        band = { all: [one], last: el, top: y, bottom: one.bottom, down: h + m[0] + m[2], lead: one, float: y !== 0 };
        continue;
      }
      band.all.push(one);
      band.last = el;
      const down = band.float ? 0 : band.down;
      writes.push([el, { position: 'absolute', float: 'none', margin: `${round(y - (band.float ? 0 : band.top) - down + m[0])}pt 0 0 ${round(left)}pt` }]);
      if (one.bottom > band.bottom) { band.bottom = one.bottom; writes.push([band.lead.el, { 'margin-bottom': `${round(band.lead.low + band.bottom - band.lead.bottom)}pt` }]); band.down = band.bottom - band.top + band.lead.low; }
    }
  }
  for (const [el, css] of writes) for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v);
  for (const [el] of writes) beside.set(el, el.style.cssText);
}

/** Objects whose place goes by the page or its margins: where that is from their paragraph. An object moved since goes by its new place. */
export function placeByPage(view) {
  if (!view.boxes?.length) return;
  // Everything is measured first and written after: a page with hundreds of them is laid out once.
  const flows = [];
  const writes = [];
  const bands = new Map(); // cell or text → how far down the bands of its objects reach
  // (The headers, footers and master pages too: each page has its own copy.)
  const all = '[data-ix*=\'"rel\'][data-wrap]';
  const parts = [...(view.sheets?.querySelectorAll(`.sheet-part ${all}`) ?? [])];
  for (const el of [...view.flow.querySelectorAll(all), ...parts]) {
    const x = objectX(el);
    if (!x.relH && !x.relV) continue;
    if (el.dataset.wrap === 'square' || el.dataset.wrap === 'topBottom') { const one = flowByPage(view, el, x, bands); if (one) flows.push(one); continue; }
    if (el.dataset.wrap !== 'behind' && el.dataset.wrap !== 'front') continue;
    const block = el.offsetParent;
    const a = block && areasOf(view, el, x);
    if (!a) continue;
    const stack = view.stack.getBoundingClientRect();
    const r = block.getBoundingClientRect();
    const left = (r.left - stack.left) / view.zoom + block.clientLeft;
    const top = (r.top - stack.top) / view.zoom + block.clientTop;
    const { across, down } = a;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    const now = [Number(el.dataset.x) || 0, Number(el.dataset.y) || 0];
    const last = placed.get(el);
    if (last && (Math.abs(last[0] - now[0]) > 0.05 || Math.abs(last[1] - now[1]) > 0.05)) {
      const moved = {};
      if (x.relH && Math.abs(last[0] - now[0]) > 0.05) Object.assign(moved, { relX: round((left + now[0] / PX - across.from) * PX), alignH: '' });
      if (x.relV && Math.abs(last[1] - now[1]) > 0.05) Object.assign(moved, { relY: round((top + now[1] / PX - down.from) * PX), alignV: '' });
      Object.assign(x, setObjectX(el, moved), { alignH: '', alignV: '', ...(moved.alignH === '' ? {} : { alignH: x.alignH }), ...(moved.alignV === '' ? {} : { alignV: x.alignV }) });
    }
    const to = [x.relH ? round((spotIn(across, x.alignH, w, x.relX, a.odd) - left) * PX) : now[0], x.relV ? round((spotIn(down, x.alignV, h, x.relY, a.odd) - top) * PX) : now[1]];
    if (Math.abs(to[0] - now[0]) > 0.01 || Math.abs(to[1] - now[1]) > 0.01) {
      writes.push(() => {
        el.dataset.x = String(to[0]);
        el.dataset.y = String(to[1]);
        el.style.left = `${to[0]}pt`;
        el.style.top = `${to[1]}pt`;
      });
    }
    placed.set(el, to);
  }
  writes.forEach((write) => write());
  const again = flows.filter((one) => one.room()).length > 0;
  // What the other objects' room keeps one from: moved there without changing the text around it.
  flows.map((one) => one.shift()).forEach((move) => move());
  if (again) view.queueLayout();
}

/**
 * An object with the text around it, or above and below it, whose place goes by the page: it stays a
 * float of its paragraph, pushed to where it belongs; the text uses the wider side. → room(): takes
 * it, and tells whether it changed (the pages are laid out again then); shift(): the rest of the way.
 * Only its look changes, not what is kept.
 * Several of them may share a band (pictures side by side above the text): the first takes the room,
 * the next only what is missing below it, and each is moved to its own place.
 */
function flowByPage(view, el, x, bands) {
  const a = areasOf(view, el, x);
  if (!a || a.column.span <= 0) return null;
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  const d = Math.max(0, parseFloat(el.dataset.dist) || 0);
  const own = x.obj?.margins?.length === 4 ? x.obj.margins : [0, d, d, d];
  const stored = x.obj?.at?.length === 2 ? x.obj.at : [0, 0];
  const free = a.column.span - w;
  const at = { left: 0, center: free / 2, right: free }[el.dataset.align] ?? 0;
  const dx = x.relH ? spotIn(a.across, x.alignH, w, x.relX, a.odd) - a.column.from : at + stored[0] / PX;
  const dy = x.relV ? spotIn(a.down, x.alignV, h, x.relY, a.odd) - a.top - a.padTop : stored[1] / PX;
  const pt = (v) => `${round(v * PX)}pt`;
  const y = dy * PX;
  const css = { float: 'left', display: '', clear: '' };
  let inset = y - own[0] > 0.5 ? `inset(${round(y - own[0])}pt 0 0 0)` : '';
  let marginTop = round(y);
  if (el.dataset.wrap === 'topBottom') {
    const key = a.block.closest('td, th') ?? view.flow;
    const y0 = a.top + a.padTop + dy;
    // One in the margin of the page keeps no text away (a float down there would push the tables before it).
    if (key === view.flow && x.relV && (y0 >= a.text.to - 1 || y0 + h <= a.text.from + 1)) {
      Object.assign(css, { margin: `0pt ${pt(free - dx)} ${pt(-h)} ${pt(dx)}`, display: 'block' });
      return placedBy(view, el, { a, dx, dy, css, inset: '', marginTop: 0 });
    }
    const base = Math.max(0, (bands.get(key) ?? 0) - a.top - a.padTop);
    const end = dy + h + own[2] / PX;
    marginTop = dy >= base ? round((dy - base) * PX) : base > 0 ? 0 : round(y);
    const below = dy >= base || base <= 0 ? round(own[2]) : round((Math.max(0, end - base) - h) * PX);
    inset = marginTop - own[0] > 0.5 ? `inset(${round(marginTop - own[0])}pt 0 0 0)` : '';
    bands.set(key, Math.max(bands.get(key) ?? 0, a.top + a.padTop + end));
    Object.assign(css, { margin: `${marginTop}pt ${pt(free - dx)} ${below}pt ${pt(dx)}`, display: 'block' });
  }
  else if (dx > free - dx) Object.assign(css, { float: 'right', margin: `${round(y)}pt ${pt(free - dx)} ${round(own[2])}pt ${round(Math.min(own[3], Math.max(0, dx * PX)))}pt` });
  else css.margin = `${round(y)}pt ${round(Math.min(own[1], Math.max(0, (free - dx) * PX)))}pt ${round(own[2])}pt ${pt(dx)}`;
  return placedBy(view, el, { a, dx, dy, css, inset, marginTop });
}

/** The two steps of such an object: its room (`css`), then its place. */
function placedBy(view, el, { a, dx, dy, css, inset, marginTop }) {
  const key = `${css.float} ${css.margin} ${inset}`;
  const room = () => {
    const was = settling.get(el);
    if (was?.key === key && el.style.float === css.float && el.style.marginTop === `${marginTop}pt`) { was.turns = 0; return false; }
    const turns = was && performance.now() - was.at < 1500 ? was.turns + 1 : 0;
    if (turns > 6) return false;
    settling.set(el, { key, turns, at: performance.now() });
    for (const [k, v] of Object.entries(css)) el.style[k] = v;
    if (inset) el.style.setProperty('shape-outside', inset); else el.style.removeProperty('shape-outside');
    return !was || was.key !== key;
  };
  const shift = () => {
    const by = [a.column.from + dx - placeIn(view, el, 0), a.top + a.padTop + dy - placeIn(view, el, 1)];
    const moved = [parseFloat(el.style.left) || 0, parseFloat(el.style.top) || 0].map((v, i) => v + by[i]);
    const off = moved.some((v) => Math.abs(v) > 0.5);
    return () => {
      el.style.position = off ? 'relative' : '';
      el.style.left = off ? `${round(moved[0])}px` : '';
      el.style.top = off ? `${round(moved[1])}px` : '';
    };
  };
  return { room, shift };
}

/** Where the middle of an object (the same when it is turned) puts its left (0) or top (1) edge in the stack, px. */
function placeIn(view, el, axis) {
  const stack = view.stack.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return axis ? ((r.top + r.bottom) / 2 - stack.top) / view.zoom - el.offsetHeight / 2 : ((r.left + r.right) / 2 - stack.left) / view.zoom - el.offsetWidth / 2;
}
/** Its place was set on purpose: it is not one that was moved. */
export const forgetPlace = (el) => placed.delete(el);
