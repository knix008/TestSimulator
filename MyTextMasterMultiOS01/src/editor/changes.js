// Change history: a coloured bar in the gutter beside the lines changed since the document was opened —
// orange for changes not saved yet, green for changes that are saved. The marks follow the text as it is
// edited and belong to each document's state (the field is always kept; the setting only shows the gutter).
import { RangeSet, RangeValue, StateEffect, StateField } from '@codemirror/state';
import { EditorView, GutterMarker, gutter } from '@codemirror/view';

class Change extends RangeValue {
  constructor(saved) { super(); this.saved = saved; }
  eq(other) { return other.saved === this.saved; }
}
const unsaved = new Change(false);
const saved = new Change(true);

/** Dispatched after a save: the unsaved marks become saved ones. */
export const markSaved = StateEffect.define();
/** Dispatched to forget the history (a reload from disk). */
export const resetChanges = StateEffect.define();

export const changeField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const effect of tr.effects) {
      if (effect.is(resetChanges)) return RangeSet.empty;
    }
    let next = tr.docChanged ? set.map(tr.changes) : set;
    if (tr.docChanged) {
      const add = [];
      tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => { add.push(unsaved.range(fromB, Math.max(fromB, toB))); });
      next = next.update({ add, sort: true });
    }
    for (const effect of tr.effects) {
      if (effect.is(markSaved)) {
        const all = [];
        next.between(0, tr.newDoc.length, (from, to) => { all.push(saved.range(from, to)); });
        next = RangeSet.of(all, true);
      }
    }
    return next;
  },
});

class Bar extends GutterMarker {
  constructor(isSaved) { super(); this.isSaved = isSaved; }
  eq(other) { return other.isSaved === this.isSaved; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `cm-change-bar ${this.isSaved ? 'saved' : 'unsaved'}`;
    return el;
  }
}
const savedBar = new Bar(true);
const unsavedBar = new Bar(false);

/** The bar of each changed line: unsaved wins over saved on the same line. */
function lineMarkers(view) {
  const { doc } = view.state;
  const set = view.state.field(changeField, false);
  if (!set || set.size === 0) return RangeSet.empty;
  const byLine = new Map();
  const { from: vFrom, to: vTo } = view.viewport;
  set.between(vFrom, vTo, (from, to, value) => {
    const first = doc.lineAt(Math.max(vFrom, from)).number;
    const last = doc.lineAt(Math.min(vTo, to)).number;
    for (let n = first; n <= last; n += 1) {
      if (!byLine.has(n) || !value.saved) byLine.set(n, value.saved);
    }
  });
  const ranges = [...byLine.entries()].sort((a, b) => a[0] - b[0]).map(([n, isSaved]) => (isSaved ? savedBar : unsavedBar).range(doc.line(n).from));
  return RangeSet.of(ranges);
}

export const changeGutter = () => [
  gutter({ class: 'cm-change-gutter', markers: lineMarkers }),
  EditorView.baseTheme({
    '.cm-change-gutter .cm-gutterElement': { width: '4px', padding: '0 1px' },
    '.cm-change-bar': { display: 'block', width: '3px', height: '100%' },
    '.cm-change-bar.unsaved': { background: '#f59e0b' },
    '.cm-change-bar.saved': { background: '#22c55e' },
  }),
];

/** Lines (1-based) with changes: { unsaved: n, saved: n } — for tests and the status. */
export function changeCounts(state) {
  const set = state.field(changeField, false);
  const out = { unsaved: new Set(), saved: new Set() };
  if (!set) return { unsaved: 0, saved: 0 };
  set.between(0, state.doc.length, (from, to, value) => {
    const a = state.doc.lineAt(from).number;
    const b = state.doc.lineAt(to).number;
    for (let n = a; n <= b; n += 1) (value.saved ? out.saved : out.unsaved).add(n);
  });
  for (const n of out.unsaved) out.saved.delete(n);
  return { unsaved: out.unsaved.size, saved: out.saved.size };
}
