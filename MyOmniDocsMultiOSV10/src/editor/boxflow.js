// Linked text boxes: the text of the first box goes on in the next where it is full. In the document the
// first box of a chain (data-name, data-next) holds all of the text; on the page every box shows its part.
// What a box shows of a paragraph begun in the box before it is marked data-flowed.
import { bodyOf, makeDrawn, textBox, typedPart } from './drawnlook.js';

const BOX = '.shape[data-shape="textbox"]';
const FLOWED = 'data-flowed';

/** The chains of linked boxes ([first, next, …]) under `root`. */
export function boxChains(root) {
  if (!root.querySelector('.shape[data-next]')) return [];
  const boxes = [...root.querySelectorAll(BOX)];
  const byName = new Map();
  for (const b of boxes) if (b.dataset.name && !byName.has(b.dataset.name)) byName.set(b.dataset.name, b);
  const told = new Set(boxes.map((b) => b.dataset.next).filter(Boolean));
  const out = [];
  for (const head of boxes.filter((b) => b.dataset.next && !told.has(b.dataset.name))) {
    const chain = [head];
    for (let at = byName.get(head.dataset.next); at && !chain.includes(at); at = byName.get(at.dataset.next)) chain.push(at);
    if (chain.length > 1) out.push(chain);
  }
  return out;
}
export const drawnChain = (chain) => chain.some((b) => b.classList.contains('drawn'));

const placeOf = (el) => { const body = bodyOf(el); return body && ([...body.children].find((c) => c.classList.contains('bt')) ?? body); };
const isEmpty = (p) => Boolean(p) && !p.textContent && !p.querySelector('img, .shape, .math, table, .field') && p.matches('p');

/** Puts the pieces of a paragraph (a list, …) together again. */
function join(into, piece) {
  while (piece.firstChild) {
    const c = piece.firstChild;
    if (c.nodeType === 1 && c.hasAttribute(FLOWED) && into.lastChild?.nodeType === 1) join(into.lastChild, c);
    else { c.removeAttribute?.(FLOWED); into.append(c); }
  }
  piece.remove();
}

/** The whole text of each chain in its first box again (what is saved, and what the undo steps keep). */
export function wholeBoxes(root) {
  let some = false;
  for (const chain of boxChains(root)) {
    if (!drawnChain(chain)) continue;
    const first = placeOf(chain[0]);
    if (!first) continue;
    for (const box of chain.slice(1)) {
      const from = placeOf(box);
      if (!from) continue;
      for (const c of [...from.children]) {
        if (c.hasAttribute(FLOWED) && first.lastElementChild) join(first.lastElementChild, c);
        else if (!(isEmpty(c) && from.children.length === 1)) first.append(c);
      }
      from.replaceChildren(blank(root));
      some = true;
    }
    first.normalize();
  }
  return some;
}
function blank(root) {
  const p = root.ownerDocument.createElement('p');
  p.append(root.ownerDocument.createElement('br'));
  return p;
}

/** The first place in `place` whose line ends below `room` (px from its top on the page) → a range to its end, or null. */
function overflowing(place, room) {
  const vertical = getComputedStyle(place).writingMode !== 'horizontal-tb';
  const all = place.getBoundingClientRect();
  const scale = (vertical ? all.width / place.offsetWidth : all.height / place.offsetHeight) || 1;
  const top = vertical ? Math.max(...[...place.children].map((c) => c.getBoundingClientRect().right)) : Math.min(...[...place.children].map((c) => c.getBoundingClientRect().top));
  const end = (r) => (vertical ? top - r.left : r.bottom - top) / scale;
  const range = place.ownerDocument.createRange();
  const until = room + 1;
  /** The place in `el` (a node whose end is below the room) where the next box goes on. */
  const within = (el) => {
    if (el.nodeType === 3) {
      let [lo, hi] = [0, el.length];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(el, mid); range.setEnd(el, mid + 1);
        const rects = range.getClientRects();
        const r = rects[rects.length - 1];
        if (!r || end(r) <= until) lo = mid + 1; else hi = mid;
      }
      return lo < el.length ? [el, lo] : null;
    }
    if (el.matches('table, .shape, .math, img, .field, sup, ruby, .ctl')) return [el.parentNode, [...el.parentNode.childNodes].indexOf(el)];
    for (const c of el.childNodes) {
      range.selectNode(c);
      const rects = [...range.getClientRects()].filter((r) => r.width || r.height);
      if (!rects.length || Math.max(...rects.map(end)) <= until) continue;
      const at = within(c);
      if (at) return at;
    }
    return null;
  };
  for (const c of place.children) {
    if (end(c.getBoundingClientRect()) <= until) continue;
    let at = within(c);
    // (Only its space below is too much: it stays.)
    if (!at) continue;
    // A line that does not fit begins the next box: at its first letter, not within a word.
    const before = place.ownerDocument.createRange();
    before.setStart(c, 0); before.setEnd(...at);
    if (!before.toString() && !before.cloneContents().querySelector('img, .shape, .math, .field')) at = [place, [...place.childNodes].indexOf(c)];
    // (The first block always begins here, or nothing would ever get a place.)
    if (at[0] === place && at[1] === [...place.childNodes].indexOf(place.firstElementChild)) { if (!c.nextSibling) return null; at = [place, at[1] + 1]; }
    range.setStart(...at);
    range.setEnd(place, place.childNodes.length);
    return range;
  }
  return null;
}

/** Moves what does not fit from one box to the next. */
function pass(from, to, room) {
  const range = overflowing(from, room);
  to.replaceChildren();
  if (range) {
    const cut = range.startContainer !== from;
    const rest = range.extractContents();
    // The paragraph (and the list around it) that was cut goes on.
    for (let el = cut && rest.firstElementChild, was = from.lastElementChild; el && was && el.nodeName === was.nodeName && el.matches('p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, div'); el = el.firstElementChild, was = was.lastElementChild) {
      el.setAttribute(FLOWED, '1');
      el.removeAttribute('id');
      if (!/^(UL|OL|LI|BLOCKQUOTE|DIV)$/.test(el.nodeName)) break;
    }
    to.append(rest);
  }
  if (!to.firstElementChild) to.append(blank(to));
}

/** How many letters (and objects) come before a point of `place`, and the point that far in the boxes. */
function letters(place, node, offset) {
  const r = place.ownerDocument.createRange();
  r.setStart(place, 0); r.setEnd(node, offset);
  return r.toString().length;
}
function pointAt(places, n) {
  for (const place of places) {
    const walk = place.ownerDocument.createTreeWalker(place, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode;
      // (At the end of a box the caret stays in it.)
      if (n <= t.length) return [t, n];
      n -= t.length;
    }
  }
  return null;
}

const shown = new WeakMap();
const signOf = (chain) => chain.map((b) => `${b.offsetWidth}x${b.offsetHeight}:${b.dataset.ix ?? ''}:${placeOf(b)?.innerHTML}`).join('|');

/** Lays the text of every chain out over its boxes. → whether anything moved */
export function flowBoxes(root) {
  let moved = false;
  for (const chain of boxChains(root)) {
    if (!drawnChain(chain)) continue;
    for (const b of chain) { makeDrawn(b); typedPart(textBox(b)); }
    if (shown.get(chain[0]) === signOf(chain)) continue;
    const places = chain.map(placeOf);
    const sel = getSelection();
    const index = sel?.anchorNode ? places.findIndex((p) => p.contains(sel.anchorNode)) : -1;
    // (A selection goes on as its two ends, counted in letters.)
    const count = (node, offset) => { const i = places.findIndex((p) => p.contains(node)); return i < 0 ? null : places.slice(0, i).reduce((n, p) => n + p.textContent.length, 0) + letters(places[i], node, offset); };
    const keep = index >= 0 ? [count(sel.anchorNode, sel.anchorOffset), count(sel.focusNode, sel.focusOffset)] : null;
    const one = { querySelector: () => true, querySelectorAll: () => chain, ownerDocument: root.ownerDocument ?? document };
    wholeBoxes(one);
    for (let i = 0; i + 1 < chain.length; i += 1) {
      const s = getComputedStyle(bodyOf(chain[i]));
      const body = bodyOf(chain[i]);
      const room = s.writingMode === 'horizontal-tb' ? body.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) : body.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      pass(places[i], places[i + 1], room);
    }
    if (keep && keep[0] !== null) {
      const ends = keep.map((n) => (n === null ? null : pointAt(places, n)));
      if (ends[0]) {
        const at = places.find((p) => p.contains(ends[0][0]));
        if (document.activeElement !== at && places.includes(document.activeElement)) at.focus({ preventScroll: true });
        if (ends[1] && at.contains(ends[1][0])) sel.setBaseAndExtent(...ends[0], ...ends[1]); else sel.collapse(...ends[0]);
      }
    }
    shown.set(chain[0], signOf(chain));
    moved = true;
  }
  return moved;
}
