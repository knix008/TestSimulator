// Search › Mark with a style: every occurrence of the selected text (or the word at the cursor) gets one
// of five colours, in the whole document and as it is edited; jump to the next / previous marked place;
// clear one style or all. The marked words belong to each document's state.
import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';

export const STYLE_COUNT = 5;
const addMark = StateEffect.define(); // { style, text }
const clearMarks = StateEffect.define(); // style number, or 0 for all

/** For each style (1–5), the texts marked with it. */
const field = StateField.define({
  create: () => Array.from({ length: STYLE_COUNT + 1 }, () => []),
  update(value, tr) {
    let next = value;
    for (const effect of tr.effects) {
      if (effect.is(addMark)) {
        const { style, text } = effect.value;
        next = next.map((list, i) => (i === style ? (list.includes(text) ? list.filter((t) => t !== text) : [...list, text]) : list.filter((t) => t !== text)));
      }
      if (effect.is(clearMarks)) next = next.map((list, i) => (effect.value === 0 || i === effect.value ? [] : list));
    }
    return next;
  },
});

const styleMarks = Array.from({ length: STYLE_COUNT + 1 }, (_, i) => Decoration.mark({ class: `cm-style-mark cm-style-${i}` }));

/** Every marked occurrence in [from, to): [from, to, style], sorted. */
function occurrences(state, from = 0, to = state.doc.length) {
  const lists = state.field(field, false);
  if (!lists) return [];
  const text = state.sliceDoc(from, to);
  const found = [];
  lists.forEach((list, style) => {
    for (const needle of list) {
      if (!needle) continue;
      let at = text.indexOf(needle);
      while (at >= 0) { found.push([from + at, from + at + needle.length, style]); at = text.indexOf(needle, at + needle.length); }
    }
  });
  return found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

const plugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(update) {
    if (update.docChanged || update.viewportChanged || update.startState.field(field, false) !== update.state.field(field, false)) this.decorations = this.build(update.view);
  }
  build(view) {
    const builder = new RangeSetBuilder();
    let last = -1;
    for (const { from, to } of view.visibleRanges) {
      // A little around the visible part, so a word cut at its edge is still found.
      const start = Math.max(0, from - 200);
      for (const [a, b, style] of occurrences(view.state, start, Math.min(view.state.doc.length, to + 200))) {
        if (a < last || b > to + 200) continue;
        builder.add(a, b, styleMarks[style]);
        last = b;
      }
    }
    return builder.finish();
  }
}, { decorations: (p) => p.decorations });

export const styleMarking = () => [field, plugin];

/** The text a mark command uses: the main selection, else the word at the cursor. */
function target(state) {
  const { from, to, head } = state.selection.main;
  if (from !== to) return state.sliceDoc(from, to);
  const word = state.wordAt(head);
  return word ? state.sliceDoc(word.from, word.to) : '';
}

/** Marks (or, when already marked with it, unmarks) the selection's text with style 1–5. Answers the count. */
export function markWithStyle(view, style) {
  const text = target(view.state);
  if (!text || text.includes('\n') && text.length > 2000) return 0;
  view.dispatch({ effects: addMark.of({ style, text }) });
  return occurrences(view.state).filter(([, , s]) => s === style).length;
}

export const clearStyle = (view, style = 0) => view.dispatch({ effects: clearMarks.of(style) });

/** Moves to the next (dir 1) or previous (dir -1) marked place of `style` (0: any). */
export function jumpToMark(view, dir = 1, style = 0) {
  const all = occurrences(view.state).filter(([, , s]) => !style || s === style);
  if (!all.length) return false;
  const pos = view.state.selection.main;
  const next = dir > 0 ? all.find(([a]) => a > pos.from) ?? all[0] : [...all].reverse().find(([a]) => a < pos.from) ?? all[all.length - 1];
  view.dispatch({ selection: { anchor: next[0], head: next[1] }, scrollIntoView: true });
  return true;
}

/** How many places each style marks (for the menu). */
export function markCounts(state) {
  const counts = Array(STYLE_COUNT + 1).fill(0);
  for (const [, , s] of occurrences(state)) counts[s] += 1;
  return counts;
}

export const markTheme = EditorView.baseTheme({
  '.cm-style-mark': { borderRadius: '2px' },
  '.cm-style-1': { backgroundColor: 'rgba(0, 200, 255, 0.35)' },
  '.cm-style-2': { backgroundColor: 'rgba(255, 128, 0, 0.35)' },
  '.cm-style-3': { backgroundColor: 'rgba(255, 230, 0, 0.45)' },
  '.cm-style-4': { backgroundColor: 'rgba(140, 90, 255, 0.35)' },
  '.cm-style-5': { backgroundColor: 'rgba(0, 200, 90, 0.35)' },
});

/** The colours for the menu's swatches. */
export const STYLE_COLORS = ['', 'rgba(0, 200, 255, 0.7)', 'rgba(255, 128, 0, 0.7)', 'rgba(255, 210, 0, 0.85)', 'rgba(140, 90, 255, 0.7)', 'rgba(0, 200, 90, 0.7)'];
