// Indent guides: faint vertical lines at each indentation step of a line's leading white space. A blank
// line inside an indented block gets the guides of the lines around it, so the lines do not break.
// Drawn as a background of the line limited to its indentation (no extra DOM).
import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view';

function indentWidth(text, tabSize) {
  let col = 0;
  for (const ch of text) {
    if (ch === ' ') col += 1;
    else if (ch === '\t') col += tabSize - (col % tabSize);
    else return { col, blank: false };
  }
  return { col, blank: true };
}

const cache = new Map();
const lineDeco = (steps, unit) => {
  const key = `${steps}:${unit}`;
  if (!cache.has(key)) {
    cache.set(key, Decoration.line({ attributes: { class: 'cm-indent-guides', style: `--guide-steps:${steps};--guide-unit:${unit}` } }));
  }
  return cache.get(key);
};

const plugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(update) { if (update.docChanged || update.viewportChanged || update.startState.tabSize !== update.state.tabSize) this.decorations = this.build(update.view); }
  build(view) {
    const builder = new RangeSetBuilder();
    const { doc, tabSize } = view.state;
    const unit = tabSize;
    for (const { from, to } of view.visibleRanges) {
      let line = doc.lineAt(from);
      while (true) {
        let { col, blank } = indentWidth(line.text, tabSize);
        if (blank) {
          // The smaller indentation of the nearest text lines above and below.
          const near = (dir) => {
            for (let n = line.number + dir, k = 0; n >= 1 && n <= doc.lines && k < 200; n += dir, k += 1) {
              const w = indentWidth(doc.line(n).text, tabSize);
              if (!w.blank) return w.col;
            }
            return 0;
          };
          col = Math.min(near(-1), near(1));
        }
        const steps = Math.floor(col / unit);
        if (steps > 0) builder.add(line.from, line.from, lineDeco(steps, unit));
        if (line.to >= to || line.number >= doc.lines) break;
        line = doc.line(line.number + 1);
      }
    }
    return builder.finish();
  }
}, { decorations: (p) => p.decorations });

const theme = EditorView.baseTheme({
  // Lines at 0, 1, 2 … steps of `unit` characters, only over the indentation (content box: after the line's padding).
  '.cm-line.cm-indent-guides': {
    backgroundImage: 'repeating-linear-gradient(to right, var(--indent-guide, rgba(128,128,128,0.28)) 0 1px, transparent 1px calc(var(--guide-unit) * 1ch))',
    backgroundSize: 'calc(var(--guide-steps) * var(--guide-unit) * 1ch) 100%',
    backgroundRepeat: 'no-repeat',
    backgroundOrigin: 'content-box',
    backgroundClip: 'content-box',
  },
});

export const indentGuides = () => [plugin, theme];
