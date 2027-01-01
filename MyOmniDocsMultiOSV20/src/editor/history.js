// Undo and redo for one document: snapshots of everything the user can change (the editor's HTML
// parts, the document's settings) with where the caret was. A snapshot is taken after each change
// (typing is grouped: one step per pause); undo puts the previous one back.

import { FRAG, placeIn, pointIn } from './fragments.js';

export const HISTORY_LIMIT = 200;

export class History {
  constructor(initial) {
    this.steps = [{ ...initial, label: 'open' }];
    this.index = 0;
    // Bumped on every new step: a document is unsaved while its serial is not the saved one.
    this.serial = 0;
    this.serials = [0];
  }

  get current() { return this.steps[this.index]; }
  canUndo() { return this.index > 0; }
  canRedo() { return this.index < this.steps.length - 1; }

  /** Adds a step (nothing when the state did not change). `merge`: replaces the last step if it has the same label (typing). */
  push(state, label = 'edit', { merge = false } = {}) {
    const last = this.current;
    if (same(last, state)) { last.selection = state.selection; return false; }
    this.steps.length = this.index + 1;
    this.serials.length = this.index + 1;
    if (merge && last.label === label && this.index > 0 && Date.now() - (last.at ?? 0) < 1500) {
      this.steps[this.index] = { ...state, label, at: Date.now() };
      this.serial += 1;
      this.serials[this.index] = this.serial;
      return true;
    }
    this.steps.push({ ...state, label, at: Date.now() });
    this.serial += 1;
    this.serials.push(this.serial);
    if (this.steps.length > HISTORY_LIMIT) { this.steps.shift(); this.serials.shift(); }
    this.index = this.steps.length - 1;
    return true;
  }

  undo() {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return this.current;
  }

  redo() {
    if (!this.canRedo()) return null;
    this.index += 1;
    return this.current;
  }

  /** The serial of the step shown now (compared with the one saved). */
  get at() { return this.serials[this.index]; }

  /** The labels for the History list: [{ label, index, current }]. */
  list() { return this.steps.map((step, index) => ({ label: step.label, index, current: index === this.index })); }

  /** Jumps to a step of the list. */
  go(index) {
    if (index < 0 || index >= this.steps.length) return null;
    this.index = index;
    return this.current;
  }
}

function same(a, b) {
  if (!a || !b) return false;
  for (const key of ['body', 'notes', 'header', 'footer', 'firstHeader', 'firstFooter', 'evenHeader', 'evenFooter', 'own', 'settings']) if (a[key] !== b[key]) return false;
  return true;
}

// ───────────────────────── where the caret is, as a path that survives replacing the HTML

function pathOf(root, node) {
  const path = [];
  while (node && node !== root) {
    const parent = node.parentNode;
    if (!parent) return null;
    path.unshift([...parent.childNodes].indexOf(node));
    node = parent;
  }
  return node === root ? path : null;
}

function nodeAt(root, path) {
  let node = root;
  for (const index of path) {
    if (!node.childNodes[index]) return null;
    node = node.childNodes[index];
  }
  return node;
}

/**
 * A place in a paragraph as the paragraph's path and the letters before it: it survives the spans
 * the layout puts round the lines of a paragraph split between columns (editor/fragments.js).
 */
function placeOf(root, node, offset) {
  const block = (node.nodeType === 1 ? node : node.parentElement)?.closest('p, h1, h2, h3, h4, h5, h6, li, pre, td, th');
  if (!block || !root.contains(block)) return null;
  const place = placeIn(block, node, offset);
  return place ? { block: pathOf(root, block), ...place } : null;
}

/** A saved end of a selection → [node, offset] (null: it is gone). */
function pointAt(root, [path, offset], place) {
  const block = place ? nodeAt(root, place.block) : null;
  if (block && (!path || block.querySelector?.(`[${FRAG}], [data-cw]`))) return pointIn(block, place);
  const node = path ? nodeAt(root, path) : null;
  return node ? [node, Math.min(offset, node.nodeType === 3 ? node.length : node.childNodes.length)] : null;
}

/** The selection inside one of `roots` ({ name: element }) as { root, anchor, focus }. */
export function saveSelection(roots) {
  const sel = globalThis.getSelection?.();
  if (!sel || !sel.rangeCount) return null;
  for (const [name, root] of Object.entries(roots)) {
    if (!root?.contains(sel.anchorNode)) continue;
    if (!root.contains(sel.focusNode)) return null;
    const split = (node) => Boolean((node.nodeType === 1 ? node : node.parentElement)?.closest('p, h1, h2, h3, h4, h5, h6, li, pre, td, th')?.querySelector(`[${FRAG}], [data-cw]`));
    const end = (node, offset) => {
      const place = placeOf(root, node, offset);
      return [[place && split(node) ? null : pathOf(root, node), offset], place];
    };
    const [anchor, anchorPlace] = end(sel.anchorNode, sel.anchorOffset);
    const [focus, focusPlace] = end(sel.focusNode, sel.focusOffset);
    return { root: name, anchor, focus, anchorPlace, focusPlace };
  }
  return null;
}

/** Puts a saved selection back (as near as the HTML allows). */
export function restoreSelection(roots, saved) {
  const root = saved && roots[saved.root];
  if (!root) return false;
  const anchor = pointAt(root, saved.anchor, saved.anchorPlace);
  const focus = pointAt(root, saved.focus, saved.focusPlace);
  if (!anchor || !focus) return false;
  try {
    globalThis.getSelection().setBaseAndExtent(...anchor, ...focus);
    return true;
  } catch {
    return false;
  }
}
