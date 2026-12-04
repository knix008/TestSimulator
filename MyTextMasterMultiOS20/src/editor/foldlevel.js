// View › Fold level / Unfold level (Alt+1…8 / Alt+Shift+1…8, as in Notepad++): folds or unfolds every
// block at one nesting depth. Depth 1 is an outermost block (a top-level function, a # section); a
// block inside it is depth 2, and so on.
import { ensureSyntaxTree, foldEffect, foldable, foldedRanges, unfoldEffect } from '@codemirror/language';

/** Every foldable block of the document with its nesting depth (1 = outermost), in order. */
export function foldBlocks(state) {
  ensureSyntaxTree(state, state.doc.length, 1000);
  const blocks = [];
  const open = [];
  for (let n = 1; n <= state.doc.lines; n += 1) {
    const line = state.doc.line(n);
    while (open.length && open[open.length - 1].to < line.from) open.pop();
    const range = foldable(state, line.from, line.to);
    if (!range || range.to <= range.from) continue;
    blocks.push({ from: range.from, to: range.to, depth: open.length + 1, line: n });
    open.push(range);
  }
  return blocks;
}

/** Folds (or, with fold false, unfolds) the blocks at one depth. Returns how many changed. */
export function foldLevel(view, level, fold = true) {
  const atLevel = foldBlocks(view.state).filter((b) => b.depth === level);
  let effects;
  if (fold) {
    effects = atLevel.map((b) => foldEffect.of({ from: b.from, to: b.to }));
  } else {
    const starts = new Set(atLevel.map((b) => b.from));
    effects = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (from, to) => { if (starts.has(from)) effects.push(unfoldEffect.of({ from, to })); });
  }
  if (effects.length) view.dispatch({ effects });
  return effects.length;
}
