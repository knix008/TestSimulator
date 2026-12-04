// View › Hide lines (Notepad++'s Alt+H): the selected lines are folded away behind a thin bar that says
// how many lines are hidden; a click on the bar (or View › Show hidden lines) brings them back. Hidden
// lines stay in the document: saving, searching and copying see them.
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { t } from '../i18n.js';

const hideEffect = StateEffect.define(); // { from, to } (whole lines)
const showEffect = StateEffect.define(); // { at } a position inside the range to show, or { at: null } for all

class HiddenWidget extends WidgetType {
  constructor(lines) { super(); this.lines = lines; }
  eq(other) { return other.lines === this.lines; }
  toDOM(view) {
    const bar = document.createElement('div');
    bar.className = 'cm-hidden-lines';
    bar.textContent = t('hidden.lines', { n: this.lines });
    bar.title = t('hidden.tip');
    bar.addEventListener('mousedown', (event) => {
      event.preventDefault();
      view.dispatch({ effects: showEffect.of({ at: view.posAtDOM(bar) }) });
    });
    return bar;
  }
  ignoreEvent() { return false; }
}

const hiddenDeco = (state, from, to) => {
  const lines = state.doc.lineAt(to).number - state.doc.lineAt(from).number + 1;
  return Decoration.replace({ widget: new HiddenWidget(lines), block: true }).range(from, to);
};

/** The ranges as [from, to] pairs. */
function rangesOf(set) {
  const out = [];
  set.between(0, Number.MAX_SAFE_INTEGER, (from, to) => { out.push([from, to]); });
  return out;
}

const hiddenField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(hideEffect)) {
        // A new range swallows the hidden ranges it touches.
        let { from, to } = effect.value;
        const keep = [];
        for (const [a, b] of rangesOf(value)) {
          if (b >= from - 1 && a <= to + 1) { from = Math.min(from, a); to = Math.max(to, b); } else keep.push([a, b]);
        }
        keep.push([from, to]);
        keep.sort((x, y) => x[0] - y[0]);
        value = Decoration.set(keep.map(([a, b]) => hiddenDeco(tr.state, a, b)));
      } else if (effect.is(showEffect)) {
        const at = effect.value.at;
        value = at === null ? Decoration.none : value.update({ filter: (from, to) => !(from <= at && at <= to) });
      }
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const theme = EditorView.baseTheme({
  '.cm-hidden-lines': {
    margin: '1px 0', padding: '0 10px', height: '14px', lineHeight: '14px', fontSize: '11px', cursor: 'pointer',
    color: 'var(--muted, #888)', background: 'color-mix(in srgb, var(--accent, #3b82f6) 12%, transparent)',
    borderTop: '1px dashed var(--accent, #3b82f6)', borderBottom: '1px dashed var(--accent, #3b82f6)', userSelect: 'none',
  },
});

export const hideLines = () => [hiddenField, theme];

/** Hides the lines of every selection range. Returns how many lines were hidden. */
export function hideSelectedLines(view) {
  const { state } = view;
  const effects = [];
  let lines = 0;
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from);
    const last = state.doc.lineAt(range.to);
    effects.push(hideEffect.of({ from: first.from, to: last.to }));
    lines += last.number - first.number + 1;
  }
  // The cursor moves after the hidden block, so typing does not go into it.
  const after = state.doc.lineAt(state.selection.main.to);
  const next = after.number < state.doc.lines ? state.doc.line(after.number + 1).from : state.doc.lineAt(state.selection.main.from).from;
  view.dispatch({ effects, selection: { anchor: Math.min(next, state.doc.length) } });
  return lines;
}

/** Shows every hidden line again. Returns how many blocks were hidden. */
export function showHiddenLines(view) {
  const count = hiddenBlocks(view.state);
  if (count) view.dispatch({ effects: showEffect.of({ at: null }) });
  return count;
}

/** How many hidden blocks the document has. */
export const hiddenBlocks = (state) => rangesOf(state.field(hiddenField, false) ?? Decoration.none).length;
