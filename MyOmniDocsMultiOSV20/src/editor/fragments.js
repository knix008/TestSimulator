// The lines of a paragraph that stand in another column than its first line. The paragraph keeps its
// lines where it made them; those of a later part are only drawn (and clicked, and typed in) further
// on: the text of each part is in a span of its own that is moved as a whole. The spans are the
// screen's alone: they go when the text is saved, copied into the undo history or cut elsewhere, and
// are made anew only when a part begins at another letter, so typing does not disturb them.

/** On a moved element: the name of its rule in the view's style sheet. */
export const FRAG = 'data-frag';
/** On a span that is there only to be moved. */
export const WRAP = 'data-frag-w';

const ATOM = 'br, img, input, hr, .shape, .math, .field, sup.fn-ref, span[data-tab]';
const ANCHORED = '[data-wrap="behind"], [data-wrap="front"]';
const FLOATING = '[style*="float"]';

/** What each split paragraph was cut into: element → { cuts, html, keys, css }. */
const states = new WeakMap();
let names = 0;

// ───────────────────────── places in a paragraph that survive its spans

/** The letters (text nodes) and the whole things (pictures, line breaks …) of `el`, in order. */
function leavesOf(el) {
  const out = [];
  let at = 0;
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) { out.push({ node: child, at, len: child.length }); at += child.length; } else if (child.nodeType === 1) {
        if (child.matches(ATOM)) { out.push({ node: child, at, len: 1, atom: true }); at += 1; } else walk(child);
      }
    }
  };
  walk(el);
  return { leaves: out, total: at };
}

/** A place in `el` as a count of letters and things before it (null: inside a thing, or not in `el`). */
export function placeIn(el, node, offset) {
  if (!el.contains(node)) return null;
  const { leaves, total } = leavesOf(el);
  if (node.nodeType === 3) {
    const leaf = leaves.find((l) => l.node === node);
    return leaf ? { at: leaf.at + Math.min(offset, leaf.len), start: offset === 0 } : null;
  }
  if (node !== el && node.closest(ATOM) && el.contains(node.closest(ATOM))) return null;
  const next = node.childNodes[offset];
  if (next) {
    const leaf = leaves.find((l) => l.node === next || next.contains(l.node) || (next.compareDocumentPosition(l.node) & Node.DOCUMENT_POSITION_FOLLOWING));
    return { at: leaf ? leaf.at : total, start: true };
  }
  let before = 0;
  for (const l of leaves) if (node.contains(l.node) || (node.compareDocumentPosition(l.node) & Node.DOCUMENT_POSITION_PRECEDING)) before = l.at + l.len;
  return { at: before, start: false };
}

/** The reverse: [node, offset]. */
export function pointIn(el, place) {
  const { leaves } = leavesOf(el);
  let found = null;
  for (const l of leaves) {
    if (place.start ? place.at >= l.at && place.at < l.at + Math.max(1, l.len) : place.at > l.at && place.at <= l.at + l.len) { found = l; break; }
  }
  if (!found) found = [...leaves].reverse().find((l) => place.at >= l.at) ?? null;
  if (!found) return [el, 0];
  if (!found.atom) return [found.node, Math.min(found.len, Math.max(0, place.at - found.at))];
  const parent = found.node.parentNode;
  return [parent, [...parent.childNodes].indexOf(found.node) + (place.at > found.at ? 1 : 0)];
}

/** Changes the nodes of `el` with `fn`; a selection in it (and the ranges the app keeps) stay on the same letters. */
export function keepSelection(view, el, fn) {
  const ranges = (view.hooks.ranges?.() ?? []).filter((r) => r && (el.contains(r.startContainer) || el.contains(r.endContainer)))
    .map((r) => ({ r, start: [r.startContainer, r.startOffset, placeIn(el, r.startContainer, r.startOffset)], end: [r.endContainer, r.endOffset, placeIn(el, r.endContainer, r.endOffset)] }));
  keepCaret(el, fn);
  for (const { r, start, end } of ranges) {
    const [s, e] = [start, end].map(([node, offset, place]) => (place ? pointIn(el, place) : [node, offset]));
    try { r.setStart(...s); r.setEnd(...e); } catch { /* its text is gone */ }
  }
}

/** Whether `el` is shown, without having the page laid out for the answer. */
export const shown = (el) => (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0);

/** keepSelection for many blocks: asked once where the ends are, as a browser lays the page out anew for each answer. */
export function selectionKeeper(view) {
  const sel = globalThis.getSelection?.();
  const ends = (sel?.rangeCount ? [sel.anchorNode, sel.focusNode] : []).concat((view.hooks.ranges?.() ?? []).flatMap((r) => (r ? [r.startContainer, r.endContainer] : []))).filter((node) => view.el.contains(node));
  return (el, fn) => { if (ends.some((node) => el.contains(node))) keepSelection(view, el, fn); else fn(); };
}

function keepCaret(el, fn) {
  const sel = globalThis.getSelection?.();
  const inside = sel?.rangeCount && (el.contains(sel.anchorNode) || el.contains(sel.focusNode));
  if (!inside) { fn(); return; }
  const ends = [[sel.anchorNode, sel.anchorOffset], [sel.focusNode, sel.focusOffset]].map(([node, offset]) => ({ node, offset, place: placeIn(el, node, offset) }));
  fn();
  const [a, f] = ends.map(({ node, offset, place }) => (place ? pointIn(el, place) : [node, offset]));
  if (!a[0].isConnected || !f[0].isConnected) return;
  if (sel.anchorNode === a[0] && sel.anchorOffset === a[1] && sel.focusNode === f[0] && sel.focusOffset === f[1]) return;
  try { sel.setBaseAndExtent(a[0], a[1], f[0], f[1]); } catch { /* the text changed under it: the caret stays where the browser put it */ }
}

// ───────────────────────── taking the spans out

/** Takes the spans and names out of `root` (a copy, or the text itself); returns how many there were. */
export function unwrap(root) {
  const found = root.querySelectorAll(`[${FRAG}]`);
  for (const el of found) {
    el.removeAttribute(FRAG);
    if (!el.hasAttribute(WRAP)) continue;
    el.removeAttribute(WRAP);
    // (A span the formatting commands gave a look of its own stays, as any other.)
    if (el.attributes.length) continue;
    const parent = el.parentNode;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    el.remove();
  }
  return found.length;
}

function release(view, el) {
  keepSelection(view, el, () => { if (unwrap(el)) el.normalize(); });
  states.delete(el);
}

/** Takes the spans out of every paragraph that is not in `kept`. */
export function releaseLines(view, kept = new Set()) {
  const blocks = new Set();
  for (const el of view.flow.querySelectorAll(`[${FRAG}]`)) {
    const block = el.closest('p, h1, h2, h3, h4, h5, h6, li, pre, dt, dd, div, blockquote') ?? el.parentElement;
    if (!kept.has(block)) blocks.add(block);
  }
  for (const block of blocks) release(view, block);
}

// ───────────────────────── putting them in

const range = document.createRange();

/** The letter (or thing) the line at `y` begins with: { node, offset } (null: none is below). */
function lineStart(el, y, toStack) {
  const middle = (r) => { const s = toStack(r); return (s.top + s.bottom) / 2; };
  const { leaves } = leavesOf(el);
  for (const { node, len, atom } of leaves) {
    if (atom) {
      if (node.matches(`${ANCHORED}, ${FLOATING}`)) continue;
      const r = node.getClientRects();
      if (r.length && r[r.length - 1].height && middle(r[r.length - 1]) > y) return { node, offset: 0, atom: true };
      continue;
    }
    if (!len) continue;
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    if (!rects.length || middle(rects[rects.length - 1]) <= y) continue;
    let lo = 0;
    let hi = len - 1;
    // The first letter drawn below `y` (white space at a line's end has no box: it stays above).
    const below = (i) => {
      for (let k = i; k < len; k += 1) {
        range.setStart(node, k);
        range.setEnd(node, k + 1);
        const r = range.getClientRects();
        if (r.length) return middle(r[r.length - 1]) > y;
      }
      return true;
    };
    while (lo < hi) { const mid = (lo + hi) >> 1; if (below(mid)) hi = mid; else lo = mid + 1; }
    return { node, offset: lo };
  }
  return null;
}

/** The look of an inline element that must follow its letters when they are moved ('' : none). */
function lookOf(el) {
  const cs = getComputedStyle(el);
  let out = '';
  if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') out += `background-color: ${cs.backgroundColor}; `;
  for (const side of ['Top', 'Bottom']) if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none') out += `border-${side.toLowerCase()}: ${cs[`border${side}Width`]} ${cs[`border${side}Style`]} ${cs[`border${side}Color`]}; `;
  return out;
}

/** Puts the parts of `el` that begin at `starts` ([{ node, offset }]) in their spans (`all`: the first too). */
function wrap(el, starts, all) {
  const keys = new Map();
  const css = new Map();
  const keyOf = (part, look) => {
    const id = `${part}|${look}`;
    if (!keys.has(id)) { names += 1; keys.set(id, { name: `f${names}`, part, look }); }
    return keys.get(id).name;
  };
  const span = (node, part, look) => {
    const s = document.createElement('span');
    s.setAttribute(FRAG, keyOf(part, look));
    s.setAttribute(WRAP, '');
    node.parentNode.insertBefore(s, node);
    s.appendChild(node);
  };
  // Where each part begins, in the order of the text.
  let part = 0;
  const todo = starts.map((s) => s && { ...s });
  const walk = (parent, look) => {
    for (const child of [...parent.childNodes]) {
      if (child.nodeType === 3) {
        let node = child;
        let used = 0;
        while (todo[part]?.node === child) {
          const cut = todo[part].offset - used;
          if (cut > 0) {
            const rest = node.splitText(cut);
            if (all || part || look) span(node, part, look);
            used += cut;
            node = rest;
          }
          part += 1;
        }
        if ((all || part || look) && node.length) span(node, part, look);
        continue;
      }
      if (child.nodeType !== 1) continue;
      while (todo[part]?.atom && todo[part].node === child) part += 1;
      if (child.matches(ANCHORED)) continue;
      const next = todo[part];
      const cutInside = next && child !== next.node && child.contains(next.node);
      if (cutInside || (!child.matches(ATOM) && child.querySelector(ANCHORED))) {
        const own = lookOf(child);
        if (own) { names += 1; child.setAttribute(FRAG, `f${names}`); css.set(`f${names}`, 'background-color: transparent !important; border-color: transparent !important; '); }
        walk(child, look + own);
      } else if (all || part || look) {
        // (A line break is put in a span, so the caret on its empty line is moved too.)
        if (child.tagName === 'BR' || look) span(child, part, look);
        else child.setAttribute(FRAG, keyOf(part, ''));
      }
    }
  };
  walk(el, '');
  return { keys: [...keys.values()], css };
}

/**
 * Moves the lines of `moves`: element → { cuts: the heights of the lines its later parts begin with,
 * shifts: how far each part goes ({ dx, dy }), all: the first part too }. Call it while the text
 * stands unmoved. Returns { rules: name → css, kept: the elements with spans }.
 */
export function moveLines(view, moves, toStack) {
  const rules = new Map();
  const kept = new Set();
  for (const [el, { cuts: heights, shifts, all }] of moves) {
    let state = states.get(el);
    const at = (starts) => JSON.stringify(starts.map((s) => s && placeIn(el, s.atom ? s.node.parentNode : s.node, s.atom ? [...s.node.parentNode.childNodes].indexOf(s.node) : s.offset)?.at));
    const find = () => heights.map((y) => lineStart(el, y, toStack));
    let starts = find();
    if (!state || state.all !== all || state.cuts !== at(starts) || state.html !== el.innerHTML) {
      keepSelection(view, el, () => {
        if (unwrap(el)) { el.normalize(); starts = find(); }
        const cuts = at(starts);
        state = { ...wrap(el, starts, all), cuts, all };
      });
      state.html = el.innerHTML;
      states.set(el, state);
    }
    kept.add(el);
    for (const { name, part, look } of state.keys) {
      const move = shifts[part];
      rules.set(name, `${move.dx || move.dy ? `position: relative !important; left: ${move.dx.toFixed(2)}px !important; top: ${move.dy.toFixed(2)}px !important; ` : ''}${look}`);
    }
    for (const [name, text] of state.css) rules.set(name, text);
  }
  return { rules, kept };
}
