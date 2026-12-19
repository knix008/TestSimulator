// Working on drawn shapes and groups on the page: which object a press chooses (a group first, one of
// its objects after a double click), typing in a shape's text box, a box that grows with its text,
// taking a group apart or fitting it round its objects again, and captions (above, below, beside).
import { objectX, setObjectX, setMore, moreOf, sizeOf } from './picturelook.js';
import { paintShape } from './shapes.js';
import { bodyOf, linesOf, makeDrawn, textBox, typedPart } from './drawnlook.js';
import { placementOf, setPlacement, isObject } from './placement.js';

const PX = 0.75;
const round = (v) => Math.round(v * 100) / 100;
const OBJECTS = 'img, .shape, .math';

/** The texts in drawn shapes can be typed in (the shapes around them cannot). */
export function prepareDrawn(root) {
  for (const body of root.querySelectorAll('.shape.drawn > .bx:not(:has(> .bt))')) typedPart(body);
  for (const el of root.querySelectorAll('[data-ix*=\'"href"\']')) { const { href } = moreOf(el); if (href) el.title = href; }
}

export const isGroup = (el) => Boolean(el?.matches?.('.shape[data-shape="group"]'));
/** The group an object is a part of, or null. */
export const groupHolding = (el) => (isGroup(el?.parentElement) ? el.parentElement : null);
const outermost = (el) => { let at = el; while (groupHolding(at)) at = groupHolding(at); return at; };
/** The part of `group` that `el` is in (or is). */
const partIn = (group, el) => { let at = el; while (at && at.parentElement !== group) at = at.parentElement; return at; };

/** What a press on `el` chooses: its whole group, or while something of that group is chosen, its part. */
export function pressed(el, current) {
  const top = el && outermost(el);
  if (!top || top === el) return el;
  const holder = current?.isConnected && current !== top && top.contains(current) ? groupHolding(current) : null;
  return (holder && holder.contains(el) && partIn(holder, el)) || top;
}

/** A double click on `el`: one step into the group that is chosen, or null when it is not in one. */
export function stepInto(el, current) {
  const top = outermost(el);
  if (top === el && !isGroup(el)) return null;
  if (current === el && !isGroup(el)) return null;
  const inside = current && top !== current && top.contains(current);
  const group = current && isGroup(current) && current.contains(el) ? current : inside && groupHolding(current).contains(el) ? groupHolding(current) : top;
  return isGroup(group) && group !== el ? partIn(group, el) : null;
}

// ───────────────────────── the text in a shape

/** Whether the caret is in the text of this object (its keys are the text's then). */
export function typingIn(el) {
  const at = getSelection()?.anchorNode;
  return Boolean(el?.matches?.('.shape') && at && at !== el && el.contains(at));
}

/** Whether text can be put in an object: every shape with an area but a group, a field and a caption's frame. */
export const takesText = (el) => Boolean(el?.matches?.('.shape') && !isGroup(el) && !['line'].includes(el.dataset.shape) && !['line', 'link'].includes(moreOf(el).geo?.kind) && !moreOf(el).frame);

/** Puts the caret in a shape's text (at the point `at`, else at its end); a plain shape becomes a drawn one. */
export function enterText(el, at = null) {
  if (!takesText(el)) return false;
  makeDrawn(el);
  const body = typedPart(textBox(el));
  body.focus({ preventScroll: true });
  let range = at && document.caretRangeFromPoint?.(at.x, at.y);
  if (!range || !body.contains(range.startContainer)) {
    range = document.createRange();
    range.selectNodeContents(body.lastElementChild ?? body);
    range.collapse(false);
  }
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}

/** The caret out of a shape's text, before the shape in the text around it (the shape is taken itself). */
export function leaveText(el) {
  if (!typingIn(el)) return;
  const range = document.createRange();
  range.setStartBefore(outermost(el));
  range.collapse(true);
  const sel = getSelection();
  el.closest('.doc-body, .doc-notes, .sheet-part')?.focus?.({ preventScroll: true });
  sel.removeAllRanges();
  sel.addRange(range);
}

/** A text box as high as its text, when the text needs more (one of a kept size stays). → whether it grew */
export function growBox(el) {
  const body = bodyOf(el);
  if (!body || el.dataset.next || moreOf(el).keepSize || groupHolding(el) || getComputedStyle(body).writingMode !== 'horizontal-tb') return false;
  const s = getComputedStyle(body);
  const lines = [...linesOf(el).children];
  const inner = lines.reduce((n, c) => Math.max(n, c.offsetTop + c.offsetHeight), 0);
  const first = lines[0]?.offsetTop ?? 0;
  const need = (inner - first + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom)) * PX;
  const [w, h] = sizeOf(el);
  if (need <= h + 1) return false;
  setSize(el, w, round(need));
  return true;
}

/** An object's size in pt, its drawing and its look with it. */
export function setSize(el, w, h) {
  el.style.width = `${round(w)}pt`;
  el.style.height = `${round(h)}pt`;
  if (el.classList.contains('shape')) { el.dataset.w = String(round(w)); el.dataset.h = String(round(h)); paintShape(el); }
  if (el.dataset.ix) setObjectX(el, {});
}

// ───────────────────────── groups

const spot = (el) => [Number(el.dataset.x) || 0, Number(el.dataset.y) || 0];
function putAt(el, x, y) {
  el.dataset.x = String(round(x));
  el.dataset.y = String(round(y));
  el.style.left = `${el.dataset.x}pt`;
  el.style.top = `${el.dataset.y}pt`;
}

/** A group as large as its parts reach, after one of them was moved, sized or taken away. */
export function fitGroup(group) {
  if (!isGroup(group)) return false;
  const parts = [...group.children].filter((c) => c.matches(OBJECTS));
  if (!parts.length) { const above = groupHolding(group); group.remove(); if (above) fitGroup(above); return true; }
  const boxes = parts.map((p) => {
    const [w, h] = sizeOf(p);
    const a = ((objectX(p).rotate || 0) * Math.PI) / 180;
    const [rw, rh] = [Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))];
    const [x, y] = spot(p);
    return [x + (w - rw) / 2, y + (h - rh) / 2, x + (w + rw) / 2, y + (h + rh) / 2];
  });
  const [l, t] = [0, 1].map((i) => Math.min(...boxes.map((b) => b[i])));
  const [r, b] = [2, 3].map((i) => Math.max(...boxes.map((box) => box[i])));
  const [w, h] = sizeOf(group);
  if (Math.abs(l) < 0.05 && Math.abs(t) < 0.05 && Math.abs(r - w) < 0.05 && Math.abs(b - h) < 0.05) return false;
  for (const p of parts) { const [x, y] = spot(p); putAt(p, x - l, y - t); }
  if (placementOf(group).wrap === 'behind' || placementOf(group).wrap === 'front') { const [x, y] = spot(group); putAt(group, x + l, y + t); }
  // (Its own size only: its parts are not made larger.)
  [group.dataset.w, group.dataset.h] = [String(round(r - l)), String(round(b - t))];
  group.dataset.was = `${group.dataset.w} ${group.dataset.h}`;
  group.style.width = `${group.dataset.w}pt`;
  group.style.height = `${group.dataset.h}pt`;
  const above = groupHolding(group);
  if (above) fitGroup(above);
  return true;
}

/** Takes a group apart: its objects stand where they were, each on its own. → the objects */
export function splitGroup(view, group) {
  if (!isGroup(group)) return [];
  const x = objectX(group);
  const place = placementOf(group);
  const inner = groupHolding(group);
  const free = inner || place.wrap === 'behind' || place.wrap === 'front';
  let [gx, gy] = spot(group);
  if (!free) {
    const block = group.closest('p, li, h1, h2, h3, h4, h5, h6, td, th') ?? group.parentElement;
    const [a, b] = [group.getBoundingClientRect(), block.getBoundingClientRect()];
    [gx, gy] = [((a.left - b.left) / view.zoom) * PX, ((a.top - b.top) / view.zoom) * PX];
  }
  const [gw, gh] = sizeOf(group);
  const turn = ((x.rotate || 0) * Math.PI) / 180;
  const [fx, fy] = [x.flipH ? -1 : 1, x.flipV ? -1 : 1];
  const parts = [...group.children].filter((c) => c.matches(OBJECTS));
  for (const part of parts) {
    const [w, h] = sizeOf(part);
    const [px, py] = spot(part);
    // Its middle from the group's, mirrored and turned with the group.
    const [mx, my] = [(px + w / 2 - gw / 2) * fx, (py + h / 2 - gh / 2) * fy];
    const [nx, ny] = [mx * Math.cos(turn) - my * Math.sin(turn), mx * Math.sin(turn) + my * Math.cos(turn)];
    group.before(part);
    setPlacement(part, { wrap: place.wrap === 'behind' ? 'behind' : 'front', x: gx + gw / 2 + nx - w / 2, y: gy + gh / 2 + ny - h / 2, dist: place.dist });
    const own = objectX(part);
    const change = {};
    if (x.rotate || fx * fy < 0) change.rotate = (x.rotate || 0) + (fx * fy < 0 ? -1 : 1) * (own.rotate || 0);
    if (fx < 0) change.flipH = !own.flipH;
    if (fy < 0) change.flipV = !own.flipV;
    if (x.order) change.order = x.order;
    if (Object.keys(change).length) setObjectX(part, change);
    if (part.classList.contains('shape')) paintShape(part);
  }
  group.remove();
  if (inner) fitGroup(inner);
  else if (x.relH || x.relV) for (const part of parts) goByPage(view, part, x);
  return parts;
}

/** An object placed by its paragraph goes by the page from now on, where it stands (`like`: in which way). */
export function goByPage(view, el, like = { relH: 'page', relV: 'page' }) {
  const stack = view.stack.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const [w, h] = [el.offsetWidth, el.offsetHeight];
  const [left, top] = [((r.left + r.right) / 2 - stack.left) / view.zoom - w / 2, ((r.top + r.bottom) / 2 - stack.top) / view.zoom - h / 2];
  const box = view.boxes?.[Math.max(0, view.pageAtY(top + 1))];
  if (!box) return;
  const change = {};
  if (like.relH) Object.assign(change, { relH: like.relH, alignH: '', relX: round((left - (box.p.x ?? 0) - (like.relH === 'margin' ? box.p.left : 0)) * PX) });
  if (like.relV) Object.assign(change, { relV: like.relV, alignV: '', relY: round((top - box.top - (like.relV === 'margin' ? box.p.top : 0)) * PX) });
  setObjectX(el, change);
}

// ───────────────────────── captions

const captionHtml = (label, n, text) => `<p class="caption">${label} <span class="field" data-field="seq:${label}" contenteditable="false">${n}</span>${text ? ` ${text}` : ''}</p>`;
const isCaption = (el) => Boolean(el?.matches?.('p.caption'));

/** The frame that holds only this object and its caption, or null. */
export function frameOf(el) {
  const frame = el.closest?.('.bx')?.parentElement;
  return frame && frame !== el && moreOf(frame).frame ? frame : null;
}

/** An object's caption: { side: '' (below) | top | left | right, width, gap, valign, els } or null. */
export function captionOf(el) {
  const said = moreOf(el).cap;
  const frame = frameOf(el);
  if (frame) return { side: said?.side ?? '', width: said?.width ?? 0, gap: said?.gap ?? 0, valign: said?.valign ?? '', wide: said?.wide, els: [...linesOf(frame).children].filter(isCaption) };
  const block = el.closest('p, h1, h2, h3, h4, h5, h6, li');
  if (!block || groupHolding(el)) return null;
  const side = said?.side === 'top' ? 'top' : '';
  const els = [];
  for (let at = side ? block.previousElementSibling : block.nextElementSibling; isCaption(at) && !at.querySelector(OBJECTS); at = side ? at.previousElementSibling : at.nextElementSibling) els.push(at);
  return els.length && said ? { side, width: said.width ?? 0, gap: said.gap ?? 0, valign: said.valign ?? '', wide: said.wide, els: side ? els.reverse() : els } : null;
}

/**
 * Gives an object a caption at `side` ('' below, top, left, right), moves the one it has, or takes it
 * away (null). Beside the object, or of one the text goes around, both stand in a frame of their own.
 * `label`: the word before its number. → the object's caption blocks
 */
export function setCaption(view, el, change, label) {
  const now = captionOf(el);
  let els = now?.els ?? [];
  // Out of its frame first: the object stands where the frame stood.
  const frame = frameOf(el);
  if (frame) {
    const place = placementOf(frame);
    const x = objectX(frame);
    const aside = now.side === 'left' ? (now.width || 85.04) + now.gap : 0;
    const above = now.side === 'top' ? Math.max(0, sizeOf(frame)[1] - sizeOf(el)[1]) : 0;
    frame.before(el);
    for (const c of els) c.remove();
    const { relH, relV, relX, relY, alignH, alignV, order } = x;
    setObjectX(el, { relH, relV, relX: relX ? round(relX + aside) : 0, relY: relY ? round(relY + above) : 0, alignH, alignV, order });
    setPlacement(el, { ...place, x: place.x + aside, y: place.y + above });
    if (x.obj) { const { contour, side, margins, at, byPara, byColumn, overlap, loose } = x.obj; setMore(el, { contour, side, margins, at, byPara, byColumn, overlap, loose }); }
    frame.remove();
  }
  if (!change) {
    for (const c of els) c.remove();
    setMore(el, { cap: null, number: '' });
    return [];
  }
  const cap = { side: now?.side ?? '', width: now?.width ?? 0, gap: now?.gap ?? 8.5, valign: now?.valign ?? '', ...change };
  const beside = cap.side === 'left' || cap.side === 'right';
  if (beside && !(cap.width > 0)) cap.width = 85.04;
  if (!els.length) {
    const holder = document.createElement('div');
    holder.innerHTML = captionHtml(label, 1, '');
    els = [...holder.children];
  }
  setMore(el, { cap: { side: cap.side, width: round(cap.width), gap: round(cap.gap), valign: cap.valign, wide: cap.wide } });
  if (!moreOf(el).cap) setObjectX(el, { obj: { ...moreOf(el), cap: { gap: 0.01 } } });
  const { wrap } = placementOf(el);
  const block = el.closest('p, h1, h2, h3, h4, h5, h6, li, td, th') ?? el.parentElement;
  if (!beside && (wrap === 'inline' || wrap === 'topBottom')) {
    if (cap.side === 'top') for (const c of els) block.before(c); else [...els].reverse().forEach((c) => block.after(c));
    return els;
  }
  framed(view, el, els, cap, beside);
  return els;
}

/** Puts an object and its caption in a frame without lines that stands where the object did. */
function framed(view, el, els, cap, beside) {
  const [w, h] = sizeOf(el);
  const place = placementOf(el);
  const x = objectX(el);
  const more = moreOf(el);
  const frame = document.createElement('span');
  frame.className = 'shape drawn';
  frame.contentEditable = 'false';
  Object.assign(frame.dataset, { shape: 'textbox', fill: '', stroke: '', sw: '0', float: '' });
  Object.assign(frame.style, { display: 'inline-block', position: 'relative' });
  const { contour, side, margins, at, byPara, byColumn, overlap, loose } = more;
  const obj = { frame: true, pad: [0, 0, 0, 0], ...(beside ? { cap: more.cap } : {}) };
  for (const [k, v] of Object.entries({ contour, side, margins, at, byPara, byColumn, overlap, loose })) if (v) obj[k] = v;
  el.before(frame);
  const size = beside ? [w + cap.width + cap.gap, h] : [w, h];
  Object.assign(frame.style, { width: `${round(size[0])}pt`, height: `${round(size[1])}pt` });
  [frame.dataset.w, frame.dataset.h] = size.map((v) => String(round(v)));
  frame.dataset.ix = JSON.stringify({ obj });
  const body = typedPart(textBox(frame));
  const own = document.createElement('p');
  own.style.cssText = `line-height:1;margin-top:0;margin-bottom:${beside ? 0 : round(cap.gap)}pt;`;
  setPlacement(el, { wrap: 'inline' });
  setMore(el, { contour: '', side: '', margins: [], at: [], byPara: false, byColumn: false, overlap: false, loose: false });
  setObjectX(el, { relH: '', relV: '', relX: 0, relY: 0, alignH: '', alignV: '', order: 0 });
  own.append(el);
  body.replaceChildren(...(cap.side === 'top' ? [...els, own] : [own, ...els]));
  paintShape(frame);
  // As high as both need.
  const words = els.reduce((n, c) => n + c.offsetHeight * PX, 0);
  if (!beside) setSize(frame, w, h + cap.gap + words);
  const [dx, dy] = [cap.side === 'left' ? cap.width + cap.gap : 0, cap.side === 'top' ? cap.gap + words : 0];
  setObjectX(frame, { relH: x.relH, relV: x.relV, relX: x.relX ? round(x.relX - dx) : 0, relY: x.relY ? round(x.relY - dy) : 0, alignH: x.alignH, alignV: x.alignV, order: x.order });
  setPlacement(frame, { ...place, x: place.x - dx, y: place.y - dy });
}

/** The object to work on when `el` is a caption's frame: what the frame holds. */
export const heldBy = (el) => (moreOf(el).frame ? bodyOf(el)?.querySelector(OBJECTS) ?? el : el);
export { isObject };
