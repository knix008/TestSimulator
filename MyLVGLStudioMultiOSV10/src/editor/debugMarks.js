// What a debugger shows in the editor: breakpoints in a margin of their own (a press there sets or
// removes one), the line that runs next, and the value of what is under the mouse.
import { RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutter, hoverTooltip } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

class Mark extends GutterMarker {
  constructor(kinds) {
    super();
    this.kinds = kinds;
  }
  eq(other) {
    return other.kinds === this.kinds;
  }
  toDOM(view) {
    const mark = view.dom.ownerDocument.createElement("span");
    mark.className = `cm-debug-mark ${this.kinds}`;
    return mark;
  }
}

const setMarks = StateEffect.define();
const marksField = StateField.define({
  create: () => ({ gutter: RangeSet.empty, lines: Decoration.none }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value;
    return tr.docChanged ? { gutter: value.gutter.map(tr.changes), lines: value.lines.map(tr.changes) } : value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.lines),
});

/**
 * An effect that shows `points` ([{ line, kind: "on" | "off" | "special" | "unbound" }]) and
 * `exec` ({ line, kind: "next" | "caller" }, or null).
 */
export function debugMarks(state, points, exec) {
  const doc = state.doc;
  const inside = (line) => line >= 1 && line <= doc.lines;
  const kinds = new Map();
  for (const point of points) if (inside(point.line)) kinds.set(point.line, `point point-${point.kind}`);
  const lines = [];
  if (exec && inside(exec.line)) {
    kinds.set(exec.line, `${kinds.get(exec.line) ?? ""} exec exec-${exec.kind}`.trim());
    lines.push(Decoration.line({ class: `cm-exec-line cm-exec-${exec.kind}` }).range(doc.line(exec.line).from));
  }
  return setMarks.of({
    gutter: RangeSet.of([...kinds].sort(([a], [b]) => a - b).map(([line, kind]) => new Mark(kind).range(doc.line(line).from))),
    lines: Decoration.set(lines),
  });
}

/** The name or the chain of names (a.b->c[2]) that ends with the word at `pos`, or null. */
export function expressionAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const column = pos - line.from;
  const pattern = /[A-Za-z_]\w*/g;
  let word;
  while ((word = pattern.exec(line.text)) && word.index + word[0].length < column);
  if (!word || word.index > column) return null;
  if (/Comment|String|Number|Preproc|Include/.test(syntaxTree(state).resolveInner(line.from + word.index + 1, -1).name)) return null;
  const before = /(?:[A-Za-z_]\w*(?:\[\w+\])*\s*(?:\.|->)\s*)*$/.exec(line.text.slice(0, word.index))[0];
  const end = word.index + word[0].length;
  return { from: line.from + word.index, to: line.from + end, text: before + word[0] };
}

const theme = EditorView.theme({
  ".cm-debug-gutter": { width: "18px", cursor: "pointer" },
  ".cm-debug-gutter .cm-gutterElement": { display: "flex", alignItems: "center", justifyContent: "center", padding: "0" },
  ".cm-debug-gutter .cm-gutterElement:hover": { backgroundColor: "color-mix(in srgb, var(--danger) 18%, transparent)" },
  ".cm-debug-mark": { position: "relative", width: "16px", height: "14px" },
  ".cm-debug-mark.point::before": { content: '""', position: "absolute", left: "2px", top: "1px", width: "12px", height: "12px", boxSizing: "border-box", borderRadius: "50%", background: "var(--debug-point)", border: "1px solid var(--debug-point)" },
  ".cm-debug-mark.point-off::before, .cm-debug-mark.point-unbound::before": { background: "transparent", borderWidth: "2px" },
  ".cm-debug-mark.point-unbound::before": { borderStyle: "dotted" },
  ".cm-debug-mark.point-special::before": { boxShadow: "inset 0 0 0 3px var(--debug-point), inset 0 0 0 6px #fff" },
  ".cm-debug-mark.exec::after": { content: '""', position: "absolute", left: "3px", top: "1px", width: "12px", height: "12px", clipPath: "polygon(0 30%, 50% 30%, 50% 0, 100% 50%, 50% 100%, 50% 70%, 0 70%)", background: "var(--debug-next)" },
  ".cm-debug-mark.exec-caller::after": { background: "var(--debug-caller)" },
  ".cm-line.cm-exec-next": { backgroundColor: "color-mix(in srgb, var(--debug-next) 30%, transparent)" },
  ".cm-line.cm-exec-caller": { backgroundColor: "color-mix(in srgb, var(--debug-caller) 26%, transparent)" },
  ".cm-value-tip": { padding: "4px 8px", maxWidth: "560px", maxHeight: "240px", overflow: "auto", fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: "12px", whiteSpace: "pre-wrap", wordBreak: "break-word" },
  ".cm-value-tip i": { color: "var(--muted)", fontStyle: "normal", marginLeft: "10px" },
});

/** `onToggle(line)` is a press in the margin; `onPeek(expression)` resolves to { value, type } or null. */
export const debugging = ({ onToggle, onPeek }) => [
  marksField,
  gutter({
    class: "cm-debug-gutter",
    markers: (view) => view.state.field(marksField).gutter,
    initialSpacer: () => new Mark(""),
    domEventHandlers: {
      mousedown: (view, block, event) => {
        if (event.button !== 0) return false;
        event.preventDefault();
        onToggle(view.state.doc.lineAt(block.from).number);
        return true;
      },
    },
  }),
  hoverTooltip(async (view, pos) => {
    const selection = view.state.selection.main;
    const chosen = !selection.empty && selection.from <= pos && pos <= selection.to ? view.state.sliceDoc(selection.from, selection.to) : "";
    const target = chosen && !/[\n;]/.test(chosen) ? { from: selection.from, to: selection.to, text: chosen } : expressionAt(view.state, pos);
    // A call would run code of the program, only because the mouse is there.
    const found = target && !/[(=]|\+\+|--/.test(target.text) ? await onPeek(target.text) : null;
    if (!found) return null;
    return {
      pos: target.from,
      end: target.to,
      above: true,
      create: ({ dom }) => {
        const tip = dom.ownerDocument.createElement("div");
        tip.className = "cm-value-tip";
        tip.dataset.valueTip = target.text;
        tip.append(`${target.text} = ${found.value}`);
        const type = tip.ownerDocument.createElement("i");
        type.append(found.type);
        tip.append(type);
        return { dom: tip };
      },
    };
  }, { hoverTime: 350 }),
  theme,
];
