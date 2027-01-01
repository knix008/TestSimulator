// The mouse in text that stands in columns. The browser finds the letter under the pointer by where a
// paragraph's lines were made, and the lines of a paragraph's later parts are drawn in other columns
// (editor/fragments.js); between their lines and beyond their ends it would find another place. So
// where the document has columns the press, the drag and the Shift+click are worked out here from
// what is drawn: the part of the text nearest to the pointer, its line, then the letter.

/** The place in the text nearest to the screen point (x, y): [node, offset], or null. */
export function placeAt(view, x, y) {
  const areas = view.areas ?? [];
  const z = view.zoom || 1;
  const stack = view.stack.getBoundingClientRect();
  const left = parseFloat(view.flow.style.left) || 0;
  const px = (x - stack.left) / z - left;
  const py = (y - stack.top) / z;
  // The nearest area: the one in the same column first (a point beside a short line stays there).
  let best = null;
  let far = Infinity;
  for (const a of areas) {
    const dx = Math.max(a.x - px, px - a.x - a.w, 0);
    const dy = Math.max(a.y - py, py - a.y - a.h, 0);
    const d = dx * 4 + dy;
    if (d < far) { far = d; best = a; }
  }
  if (!best) return null;
  // Its lines as they are drawn.
  const range = document.createRange();
  const boxes = [];
  const walker = document.createTreeWalker(best.el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 1 ? !node.matches('br, img, .math, .shape, .field') : !node.length) continue;
    if (node.nodeType === 3 && node.parentElement.closest('.math, .shape, .field')) continue;
    if (node.nodeType === 3) range.selectNodeContents(node); else range.selectNode(node);
    for (const r of (node.nodeType === 3 ? range : node).getClientRects()) if (r.height) boxes.push({ node, r });
  }
  const top = stack.top + best.y * z;
  const bottom = top + best.h * z;
  const x0 = stack.left + (left + best.x) * z;
  const mine = boxes.filter(({ r }) => { const m = (r.top + r.bottom) / 2; return m >= top && m <= bottom && r.right >= x0 - 2 && r.left <= x0 + best.w * z + 2; });
  if (!mine.length) return [best.el, 0];
  const away = ({ r }) => Math.abs((r.top + r.bottom) / 2 - y);
  const row = mine.reduce((a, b) => (away(b) < away(a) ? b : a)).r;
  const inRow = mine.filter(({ r }) => (r.top + r.bottom) / 2 >= row.top && (r.top + r.bottom) / 2 <= row.bottom);
  const beside = ({ r }) => Math.max(r.left - x, x - r.right, 0);
  const hit = inRow.reduce((a, b) => (beside(b) < beside(a) ? b : a));
  if (hit.node.nodeType === 1) {
    const parent = hit.node.parentNode;
    const index = [...parent.childNodes].indexOf(hit.node);
    return [parent, index + (hit.node.tagName !== 'BR' && x > (hit.r.left + hit.r.right) / 2 ? 1 : 0)];
  }
  return letterAt(hit.node, hit.r, x);
}

/** The letter of a text node at `x` in the line with the box `box`. */
function letterAt(node, box, x) {
  const range = document.createRange();
  const middle = (box.top + box.bottom) / 2;
  const rectOf = (i) => {
    for (let k = i; k < node.length; k += 1) {
      range.setStart(node, k);
      range.setEnd(node, k + 1);
      const list = range.getClientRects();
      if (list.length) return list[list.length - 1];
    }
    return null;
  };
  // Before the line (-1), in it up to `x` (0), past `x` in it or on a later line (1).
  const side = (i) => {
    const r = rectOf(i);
    if (!r) return 1;
    if (r.bottom <= middle) return 0;
    if (r.top >= middle) return 1;
    return (r.left + r.right) / 2 < x ? 0 : 1;
  };
  let lo = 0;
  let hi = node.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (side(mid)) hi = mid; else lo = mid + 1; }
  // (The space a line was broken at belongs to its end: the caret stays on the line pressed.)
  while (lo > 0 && lo <= node.length) {
    const r = lo < node.length ? rectOf(lo) : null;
    if (r && r.top >= middle && /\s/.test(node.data[lo - 1])) lo -= 1; else break;
  }
  return [node, lo];
}

const OWN = 'td, th, img, input, .shape, .math, .field, .toc, sup.fn-ref, [contenteditable="false"]';

/** Takes the mouse in the text of `view` while it stands in columns (view.areas). */
export function wirePointer(view) {
  view.el.addEventListener('mousedown', (event) => {
    if (!view.areas || event.button !== 0 || event.defaultPrevented) return;
    const { target } = event;
    if (!view.body.contains(target) || target.closest(OWN)) return;
    const sel = getSelection();
    // A press on the chosen text may begin to drag it: the browser's own.
    if (sel.rangeCount && !sel.isCollapsed && event.detail === 1 && !event.shiftKey) {
      for (const r of sel.getRangeAt(0).getClientRects()) if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) return;
    }
    const at = placeAt(view, event.clientX, event.clientY);
    if (!at) return;
    event.preventDefault();
    view.body.focus({ preventScroll: true });
    if (event.detail >= 3) {
      const block = (at[0].nodeType === 1 ? at[0] : at[0].parentElement).closest('p, h1, h2, h3, h4, h5, h6, li, pre, div') ?? view.body;
      sel.selectAllChildren(block);
    } else if (event.shiftKey && sel.rangeCount && view.body.contains(sel.anchorNode)) sel.extend(...at);
    else {
      sel.collapse(...at);
      if (event.detail === 2) { sel.modify('move', 'backward', 'word'); sel.modify('extend', 'forward', 'word'); }
    }
    const move = (e) => {
      if (!(e.buttons & 1)) { up(); return; }
      const to = placeAt(view, e.clientX, e.clientY);
      if (to) sel.extend(...to);
      // Near the edge the pages scroll, as in any other drag.
      const box = view.el.getBoundingClientRect();
      if (e.clientY < box.top + 12) view.el.scrollTop -= 24; else if (e.clientY > box.bottom - 12) view.el.scrollTop += 24;
    };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  });
  // Up and down from one column into another: the same place across, in the line next in the text.
  view.body.addEventListener('keydown', (event) => {
    if (!view.areas || !/^Arrow(Up|Down)$/.test(event.key) || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || event.defaultPrevented) return;
    const sel = getSelection();
    const y = view.caretY();
    if (y === null || !sel.rangeCount || (!event.shiftKey && !sel.isCollapsed)) return;
    const rect = caretRect(sel);
    const z = view.zoom || 1;
    const x = (rect.left - view.stack.getBoundingClientRect().left) / z - (parseFloat(view.flow.style.left) || 0);
    const { areas } = view;
    const here = areas.findIndex((a) => a.el.contains(sel.focusNode) && y >= a.y - 1 && y <= a.y + a.h + 1 && x >= a.x - 4 && x <= a.x + a.w + 4);
    if (here < 0 || areas[here].el.tagName === 'TABLE') return;
    const down = event.key === 'ArrowDown';
    const from = areas[here];
    const line = rect.height / z;
    if (down ? y + line * 1.7 < from.y + from.h : y - line * 0.7 > from.y) return;
    const step = down ? 1 : -1;
    let next = here + step;
    while (areas[next] && areas[next].el.tagName === 'HR') next += step;
    const to = areas[next];
    if (!to || Math.abs(to.x - from.x) < 1) return;
    const stack = view.stack.getBoundingClientRect();
    const at = placeAt(view, stack.left + ((parseFloat(view.flow.style.left) || 0) + to.x + Math.min(to.w - 1, Math.max(1, x - from.x))) * z, stack.top + (down ? to.y + line * 0.6 : to.y + to.h - line * 0.6) * z);
    if (!at) return;
    event.preventDefault();
    if (event.shiftKey) sel.extend(...at); else sel.collapse(...at);
    view.revealCaret();
  });
}

/** The caret's line as it is drawn (the letter after it, else the one before it). */
function caretRect(sel) {
  const { focusNode: node, focusOffset: at } = sel;
  const range = document.createRange();
  range.setStart(node, at);
  range.collapse(true);
  const [own] = range.getClientRects();
  if (own?.height) return own;
  if (node.nodeType === 3 && node.length) {
    const i = Math.min(at, node.length - 1);
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const [r] = range.getClientRects();
    if (r) return r;
  }
  return (node.nodeType === 1 ? node.childNodes[Math.min(at, node.childNodes.length - 1)] ?? node : node.parentElement).getBoundingClientRect?.() ?? node.parentElement.getBoundingClientRect();
}
