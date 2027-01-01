// Where the lines of a text document begin as the page shows them, for macros that go by lines and
// pages. The places are told in the document itself: an empty bookmark at the beginning of each line
// for the moment its model is read, so the core counts them as it counts everything else.
import { H } from './host.js';

const LINE = '_macro_line_';
const SPOT = '_macro_spot';
const PT = 0.75;
const round = (v) => Math.round(v * 100) / 100;

/** An empty bookmark as it stands in the text. */
function bookmark(name) {
  const span = document.createElement('span');
  span.className = 'field';
  span.dataset.field = `bm:${name}`;
  return span;
}

/** The beginnings of the lines: [{ node, offset, rect }] in the order of the text. */
function lineStarts(view) {
  const out = [];
  const range = document.createRange();
  const body = view.body;
  let bottom = -Infinity; // of the line so far
  let top = Infinity;
  const begin = (node, offset, r) => { out.push({ node, offset, rect: r }); bottom = r.bottom; top = r.top; };
  // Whether a piece stands on the line so far; a higher piece on it makes the line higher.
  const goesOn = (r) => {
    const mid = (r.top + r.bottom) / 2;
    if (mid < top - 1 || mid > bottom + 1) return false;
    bottom = Math.max(bottom, r.bottom);
    return true;
  };
  const charRect = (node, i) => { range.setStart(node, i); range.setEnd(node, i + 1); const list = [...range.getClientRects()].filter((r) => r.height); return list[list.length - 1] ?? null; };
  const text = (node) => {
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.height);
    if (!rects.length) return;
    let at = 0;
    for (const r of rects) {
      if (goesOn(r)) continue;
      // The first character of this piece: they stand in order, line after line.
      let a = at;
      let b = node.length - 1;
      const mid = (r.top + r.bottom) / 2;
      const there = (i) => { const c = charRect(node, i); return Boolean(c) && (c.top + c.bottom) / 2 >= mid - r.height / 2; };
      while (a < b) { const m = (a + b) >> 1; if (there(m)) b = m; else a = m + 1; }
      at = a;
      begin(node, a, r);
    }
  };
  const walk = (parent) => {
    for (const child of parent.childNodes) {
      if (child.nodeType === 3) { if (child.length) text(child); continue; }
      if (child.nodeType !== 1) continue;
      const cs = getComputedStyle(child);
      if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed' || (cs.float !== 'none' && child.tagName !== 'TABLE')) continue;
      if (child.matches('img, .shape, .math') || child.contentEditable === 'false') {
        if (!cs.display.startsWith('inline')) continue; // a table of contents, a break
        const [r] = [...child.getClientRects()].filter((x) => x.height);
        if (r && !goesOn(r)) begin(parent, [...parent.childNodes].indexOf(child), r);
        continue;
      }
      if (child.matches('p, h1, h2, h3, h4, h5, h6, pre, li, td, th')) {
        top = Infinity; bottom = -Infinity;
        const count = out.length;
        walk(child);
        // An empty paragraph is a line too.
        if (out.length === count && !child.querySelector('p, table, ul, ol') && child.getClientRects().length) begin(child, 0, child.getBoundingClientRect());
        top = Infinity; bottom = -Infinity;
        continue;
      }
      if (child.childNodes.length) walk(child);
    }
  };
  walk(body);
  return out;
}

/** Puts bookmarks in; gives a function that takes them out again and leaves the text as it was. */
function mark(places) {
  const undo = [];
  // The last one first: the others stay where they are.
  for (let i = places.length - 1; i >= 0; i -= 1) {
    const { node, offset } = places[i];
    const span = bookmark(`${LINE}${i}`);
    if (node.nodeType === 3 && offset > 0) {
      const tail = node.splitText(offset);
      tail.before(span);
      undo.push(() => { span.remove(); node.data += tail.data; tail.remove(); });
    } else {
      if (node.nodeType === 3) node.before(span); else node.insertBefore(span, node.childNodes[offset] ?? null);
      undo.push(() => span.remove());
    }
  }
  return () => { while (undo.length) undo.pop()(); };
}

/** The caret as numbers, so that it can be put back. */
function keepCaret(view) {
  const sel = getSelection();
  if (!sel.rangeCount || !view.body.contains(sel.anchorNode)) return () => {};
  const at = [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset];
  return () => { try { sel.setBaseAndExtent(...at); } catch { /* the place is gone */ } };
}

const place = (view, r) => {
  const stack = view.stack.getBoundingClientRect();
  const z = view.zoom || 1;
  const y = (r.top - stack.top) / z;
  const page = view.pageAtY(y + 1);
  const box = view.boxes?.[page] ?? { top: 0, p: view.pageSize() };
  return { page, x: ((r.left - stack.left) / z - (box.p.x ?? 0)) * PT, y: (y - box.top) * PT, left: box.p.left * PT, top: box.p.top * PT };
};

/** `{pages, marks: [[page, top in points] of line 0, 1, …], model}`: the model has a bookmark for each line. */
export async function layoutOf(doc) {
  const { view } = doc;
  H.flushTyping?.();
  const back = keepCaret(view);
  const places = lineStarts(view);
  const marks = places.map((p) => { const at = place(view, p.rect); return [at.page + 1, round(at.y)]; });
  const clear = mark(places);
  let model;
  try { model = H.modelOf(doc); } finally { clear(); back(); }
  return { pages: view.pages, marks, model: await model };
}

/** Where a place of the text is on its page, in points: the document has a bookmark there. */
export async function placeOf(doc, model, show) {
  await show(doc, model);
  const { view } = doc;
  const span = view.body.querySelector(`[data-field="bm:${SPOT}"]`);
  if (!span) return null;
  const range = document.createRange();
  // The character after it, else its own place.
  let next = null;
  const walker = document.createTreeWalker(span.closest('p, h1, h2, h3, h4, h5, h6, li, td, th, pre') ?? view.body, NodeFilter.SHOW_TEXT);
  walker.currentNode = span;
  for (let n = walker.nextNode(); n && !next; n = walker.nextNode()) if (n.length && !span.contains(n)) { range.setStart(n, 0); range.setEnd(n, 1); next = [...range.getClientRects()].find((r) => r.height) ?? null; }
  const r = next ?? span.getClientRects()[0] ?? span.parentElement.getBoundingClientRect();
  const at = place(view, r);
  const back = keepCaret(view);
  span.remove();
  back();
  return { x: round(at.x), y: round(at.y), left: round(at.x - at.left), top: round(at.y - at.top) };
}
