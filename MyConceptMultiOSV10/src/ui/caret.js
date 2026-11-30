// The caret inside one block's contenteditable, counted in characters of its text (non-editable
// pieces — mentions, equations — count as one character each). Used to split, merge and move
// between blocks and to put the caret back after a redraw.

const isAtom = (node) => node.nodeType === 1 && node.getAttribute?.('contenteditable') === 'false';

/** Characters of `root`'s text before (node, offset). */
export function offsetOf(root, node, offset) {
  let count = 0;
  let done = false;
  const visit = (current) => {
    if (done) return;
    if (current === node && current.nodeType === 3) { count += offset; done = true; return; }
    if (current === node) {
      // A position between child nodes.
      for (let i = 0; i < offset && i < current.childNodes.length; i++) count += lengthOf(current.childNodes[i]);
      done = true;
      return;
    }
    if (current.nodeType === 3) { count += current.data.length; return; }
    if (isAtom(current)) {
      if (current.contains(node)) { count += 1; done = true; return; }
      count += 1;
      return;
    }
    if (current.nodeName === 'BR') { count += 1; return; }
    for (const child of current.childNodes) { visit(child); if (done) return; }
  };
  for (const child of root.childNodes) { visit(child); if (done) break; }
  return count;
}

export function lengthOf(node) {
  if (node.nodeType === 3) return node.data.length;
  if (isAtom(node) || node.nodeName === 'BR') return 1;
  let n = 0;
  for (const child of node.childNodes) n += lengthOf(child);
  return n;
}

/** (node, offset) for a character offset in `root`. */
export function pointAt(root, target) {
  let remaining = Math.max(0, target);
  let result = null;
  const visit = (current) => {
    if (result) return;
    if (current.nodeType === 3) {
      if (remaining <= current.data.length) { result = { node: current, offset: remaining }; return; }
      remaining -= current.data.length;
      return;
    }
    if (isAtom(current) || current.nodeName === 'BR') {
      if (remaining === 0) { result = { node: current.parentNode, offset: [...current.parentNode.childNodes].indexOf(current) }; return; }
      remaining -= 1;
      if (remaining === 0) { result = { node: current.parentNode, offset: [...current.parentNode.childNodes].indexOf(current) + 1 }; }
      return;
    }
    for (const child of current.childNodes) { visit(child); if (result) return; }
  };
  for (const child of root.childNodes) { visit(child); if (result) break; }
  return result ?? { node: root, offset: root.childNodes.length };
}

/** { start, end } character offsets of the selection in `root`, or null when it is not inside. */
export function getSelectionOffsets(root) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return { start: offsetOf(root, range.startContainer, range.startOffset), end: offsetOf(root, range.endContainer, range.endOffset) };
}

export function setCaret(root, start, end = start) {
  const doc = root.ownerDocument;
  const a = pointAt(root, start);
  const b = end === start ? a : pointAt(root, end);
  const range = doc.createRange();
  try {
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
  } catch {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  const selection = doc.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

export const caretToEnd = (root) => setCaret(root, lengthOf(root));
export const caretToStart = (root) => setCaret(root, 0);

export function isCaretAtStart(root) {
  const at = getSelectionOffsets(root);
  return Boolean(at) && at.start === 0 && at.end === 0;
}

export function isCaretAtEnd(root) {
  const at = getSelectionOffsets(root);
  return Boolean(at) && at.start === at.end && at.end >= lengthOf(root);
}

/** The caret's rectangle (for menus that open at the caret). */
export function caretRect(root) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return root.getBoundingClientRect();
  const range = selection.getRangeAt(0).cloneRange();
  let rect = range.getClientRects()[0];
  if (!rect || (!rect.width && !rect.height)) {
    // An empty line has no rect: measure a temporary marker.
    const marker = root.ownerDocument.createElement('span');
    marker.textContent = '​';
    range.insertNode(marker);
    rect = marker.getBoundingClientRect();
    const parent = marker.parentNode;
    marker.remove();
    parent?.normalize?.();
  }
  return rect ?? root.getBoundingClientRect();
}

/** Is the caret on the first (or last) visual line of `root`? */
export function caretOnEdgeLine(root, edge) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const rect = caretRect(root);
  const box = root.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(root).lineHeight) || 24;
  return edge === 'first' ? rect.top - box.top < line * 0.8 : box.bottom - rect.bottom < line * 0.8;
}

/** The HTML of root split at character offset: [before, after] (markup kept on both sides). */
export function splitHtml(root, at) {
  const doc = root.ownerDocument;
  const point = pointAt(root, at);
  const before = doc.createRange();
  before.setStart(root, 0);
  before.setEnd(point.node, point.offset);
  const after = doc.createRange();
  after.setStart(point.node, point.offset);
  after.setEnd(root, root.childNodes.length);
  const html = (range) => {
    const box = doc.createElement('div');
    box.append(range.cloneContents());
    return box.innerHTML;
  };
  return [html(before), html(after)];
}

/** Places the caret at the point nearest to x on the first or last line of root (moving up/down between blocks). */
export function caretAtX(root, x, edge) {
  const box = root.getBoundingClientRect();
  const y = edge === 'last' ? box.bottom - 4 : box.top + 4;
  const doc = root.ownerDocument;
  let node = null;
  let offset = 0;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) { node = pos.offsetNode; offset = pos.offset; }
  } else if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    if (range) { node = range.startContainer; offset = range.startOffset; }
  }
  if (node && root.contains(node)) {
    setCaret(root, offsetOf(root, node, offset));
    return;
  }
  if (edge === 'last') caretToEnd(root); else caretToStart(root);
}

/** The text before the caret inside the caret's text node (for typed shortcuts: "/", "@", "**bold**"). */
export function textBeforeCaret(root) {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const { startContainer: node, startOffset: offset } = selection.getRangeAt(0);
  if (!root.contains(node) || node.nodeType !== 3) return { node, offset, text: '' };
  return { node, offset, text: node.data.slice(0, offset) };
}
