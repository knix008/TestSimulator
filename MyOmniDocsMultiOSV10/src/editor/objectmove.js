// Objects moved with the mouse to another place in the text, as in a word processor:
//   - a picture, shape or equation that sits in the text (in line, square, top and bottom) goes where
//     the caret would go under the pointer; a blinking caret shows the spot while dragging;
//   - a table (taken by its move handle) goes between the blocks; a line shows where it lands.
// Pictures behind or in front of the text are not moved here: they follow the pointer freely
// (placement.js dragPicture). Every move is one undo step (onDone).

const THRESHOLD = 4; // screen pixels before a press becomes a drag
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, div.caption, pre, blockquote';

/** The text position under a screen point, as a collapsed range (null when there is none). */
export function caretRangeAt(x, y) {
  if (document.caretRangeFromPoint) return document.caretRangeFromPoint(x, y);
  const pos = document.caretPositionFromPoint?.(x, y);
  if (!pos) return null;
  const range = document.createRange();
  range.setStart(pos.offsetNode, pos.offset);
  range.collapse(true);
  return range;
}

/** Whether `range` is a place in `root` where an object may go (editable text, not in the object itself). */
export function validDrop(range, root, el) {
  if (!range) return false;
  const node = range.startContainer;
  const host = node.nodeType === 1 ? node : node.parentElement;
  if (!host || !root.contains(host) || el.contains(host)) return false;
  // Not inside an object, a field, a table of contents or anything else the user cannot type in.
  if (host.closest('[contenteditable="false"], .toc, .shape, .math') && host !== root) return false;
  return Boolean(host.closest(`${BLOCK}, td, th`)) || host === root;
}

/** Where a caret at `range` is drawn on screen: { left, top, height }. */
export function caretBox(range) {
  const rects = [...range.getClientRects()].filter((r) => r.height > 0);
  if (rects.length) return { left: rects[0].left, top: rects[0].top, height: rects[0].height };
  // Beside an element or in an empty paragraph: measure a zero-width probe put there for a moment.
  const probe = document.createElement('span');
  probe.textContent = '​';
  const at = range.cloneRange();
  at.insertNode(probe);
  const r = probe.getBoundingClientRect();
  const box = { left: r.left, top: r.top, height: r.height || 16 };
  const parent = probe.parentNode;
  probe.remove();
  parent?.normalize();
  return box;
}

function marker(kind) {
  const el = document.createElement('div');
  el.className = `drop-marker ${kind}`;
  el.hidden = true;
  document.body.appendChild(el);
  return el;
}

/** A block left empty by the move keeps a line (an empty paragraph would collapse). */
function keepLine(block) {
  if (block?.isConnected && !block.textContent.trim() && !block.querySelector('img, .shape, .math, br, table')) block.appendChild(document.createElement('br'));
}

/**
 * Drags a picture, shape or equation into another place in the text of `root`.
 * onDone() after a move; onMove() while dragging (the selection frame follows).
 * Returns at once: the press may still turn out to be a plain click (then nothing moves).
 */
export function dragIntoText(event, el, root, onDone) {
  const x0 = event.clientX;
  const y0 = event.clientY;
  let moving = false;
  let target = null;
  const caret = marker('caret');
  const move = (e) => {
    if (!moving) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < THRESHOLD) return;
      moving = true;
      el.classList.add('object-moving');
      document.documentElement.classList.add('moving-object');
      getSelection().removeAllRanges();
    }
    const range = caretRangeAt(e.clientX, e.clientY);
    target = validDrop(range, root, el) ? range : null;
    caret.classList.toggle('blocked', !target);
    if (!target) { caret.hidden = true; return; }
    const box = caretBox(target);
    target = caretRangeAt(e.clientX, e.clientY); // the probe may have split a text node: ask again
    if (!validDrop(target, root, el)) { caret.hidden = true; target = null; return; }
    Object.assign(caret.style, { left: `${box.left}px`, top: `${box.top}px`, height: `${box.height}px` });
    caret.hidden = false;
  };
  const up = () => {
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('keydown', key, true);
    caret.remove();
    el.classList.remove('object-moving');
    document.documentElement.classList.remove('moving-object');
    if (!moving || !target) return;
    const from = el.closest(BLOCK);
    target.insertNode(el);
    keepLine(from);
    // The caret after the moved object, as after typing it there.
    const after = document.createRange();
    after.setStartAfter(el);
    after.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(after);
    onDone(el);
  };
  // Esc: the object stays where it was.
  const key = (e) => { if (e.key === 'Escape') { target = null; e.preventDefault(); up(); } };
  addEventListener('pointermove', move, true);
  addEventListener('pointerup', up, true);
  addEventListener('keydown', key, true);
}

/** Where a table dropped at screen y goes: { ref, before } among the blocks of its container, or null. */
export function tableDropAt(table, y, x) {
  const container = table.parentElement;
  const blocks = [...container.children].filter((b) => b !== table && b.getClientRects().length && !b.matches('.caption-of-moving'));
  if (!blocks.length) return null;
  const hit = document.elementFromPoint(x, y);
  let block = hit && container.contains(hit) && hit !== container ? hit : null;
  while (block && block.parentElement !== container) block = block.parentElement;
  if (!block || block === table) block = blocks.find((b) => b.getBoundingClientRect().bottom > y) ?? blocks[blocks.length - 1];
  if (!block || block === table) return null;
  const r = block.getBoundingClientRect();
  return { ref: block, before: y < r.top + r.height / 2 };
}

/** Drags `table` (pressed on its move handle) to another place between the blocks. */
export function dragTable(event, table, onDone, onClick) {
  event.preventDefault();
  const x0 = event.clientX;
  const y0 = event.clientY;
  let moving = false;
  let target = null;
  const line = marker('line');
  // The caption under the table goes with it.
  const caption = table.nextElementSibling?.matches('p.caption') ? table.nextElementSibling : null;
  const move = (e) => {
    if (!moving) {
      if (Math.hypot(e.clientX - x0, e.clientY - y0) < THRESHOLD) return;
      moving = true;
      table.classList.add('object-moving');
      caption?.classList.add('caption-of-moving');
      document.documentElement.classList.add('moving-object');
    }
    target = tableDropAt(table, e.clientY, e.clientX);
    if (!target) { line.hidden = true; return; }
    const r = target.ref.getBoundingClientRect();
    const box = table.parentElement.getBoundingClientRect();
    Object.assign(line.style, { left: `${box.left}px`, width: `${box.width}px`, top: `${target.before ? r.top : r.bottom}px` });
    line.hidden = false;
  };
  const up = () => {
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('keydown', key, true);
    line.remove();
    table.classList.remove('object-moving');
    caption?.classList.remove('caption-of-moving');
    document.documentElement.classList.remove('moving-object');
    if (!moving) { onClick?.(); return; }
    if (!target) return;
    const { ref, before } = target;
    if (before) ref.before(table); else ref.after(table);
    if (caption) table.after(caption);
    onDone(table);
  };
  const key = (e) => { if (e.key === 'Escape') { target = null; e.preventDefault(); up(); } };
  addEventListener('pointermove', move, true);
  addEventListener('pointerup', up, true);
  addEventListener('keydown', key, true);
}
