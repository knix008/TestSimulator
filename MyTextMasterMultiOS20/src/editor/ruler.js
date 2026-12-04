// The column ruler: a faint vertical line at column N (80 by default) behind the text, so long
// lines stand out. Drawn as a CodeMirror layer, so it scrolls with the text and follows the font size.
import { EditorView, RectangleMarker, layer } from '@codemirror/view';

function rulerLayer(column) {
  return layer({
    above: false,
    class: 'cm-column-ruler-layer',
    update: (update) => update.docChanged || update.geometryChanged || update.viewportChanged,
    markers(view) {
      const scroller = view.scrollDOM;
      const rect = scroller.getBoundingClientRect();
      const baseLeft = rect.left - scroller.scrollLeft;
      const content = view.contentDOM.getBoundingClientRect();
      const line = view.contentDOM.querySelector('.cm-line');
      const pad = line ? parseFloat(getComputedStyle(line).paddingLeft) || 0 : 6;
      const x = content.left - baseLeft + pad + column * view.defaultCharacterWidth;
      const height = Math.max(view.contentHeight, scroller.clientHeight);
      return [new RectangleMarker('cm-column-ruler', Math.round(x), 0, 1, height)];
    },
  });
}

const rulerTheme = EditorView.theme({
  '.cm-column-ruler': { background: 'color-mix(in srgb, var(--text) 13%, transparent)', pointerEvents: 'none' },
});

/** The ruler at this column (the setting turns it on and off and sets the column). */
export function columnRuler(column) {
  return [rulerLayer(column), rulerTheme];
}
