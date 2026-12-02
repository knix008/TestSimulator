// Column ruler: a thin vertical line after column N of the text (80 by
// default, Settings › 편집기 › 기준선), like the rulers of VS Code. It sits in
// the scroller behind the text, starts where the text starts (after the
// gutters and the content padding) and scrolls sideways with it.
import { ViewPlugin, EditorView } from '@codemirror/view';

export const RULER_MIN = 1;
export const RULER_MAX = 400;

/** The column from the settings, made valid (an off ruler or a bad value → 0). */
export function rulerColumnOf(settings) {
  if (!settings || settings.columnRuler === false) return 0;
  const n = Math.round(Number(settings.rulerColumn));
  if (!Number.isFinite(n) || n < RULER_MIN) return 0;
  return Math.min(RULER_MAX, n);
}

/** The x of column `col` inside the scroller: the content's left + its padding + col characters. */
export function rulerLeft(contentLeft, paddingLeft, charWidth, col) {
  return Math.round(contentLeft + paddingLeft + charWidth * col);
}

export function columnRuler(col) {
  if (!col) return [];
  return [
    ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.dom = document.createElement('div');
        this.dom.className = 'cm-column-ruler';
        this.dom.setAttribute('aria-hidden', 'true');
        this.dom.dataset.column = String(col);
        view.scrollDOM.appendChild(this.dom);
        this.measure = { read: (v) => this.read(v), write: (m) => this.write(m), key: this };
        view.requestMeasure(this.measure);
      }
      read(view) {
        const content = view.contentDOM;
        const line = content.querySelector('.cm-line');   // the text starts after the content's and the line's own left padding
        const pad = (parseFloat(getComputedStyle(content).paddingLeft) || 0) + (line ? parseFloat(getComputedStyle(line).paddingLeft) || 0 : 0);
        return { left: rulerLeft(content.offsetLeft, pad, view.defaultCharacterWidth, col), height: Math.max(view.scrollDOM.scrollHeight, view.scrollDOM.clientHeight) };
      }
      write({ left, height }) {
        this.dom.style.left = `${left}px`;
        this.dom.style.height = `${height}px`;
      }
      update(u) {
        if (u.geometryChanged || u.viewportChanged || u.docChanged) u.view.requestMeasure(this.measure);
      }
      destroy() { this.dom.remove(); }
    }),
    EditorView.theme({
      '.cm-column-ruler': { position: 'absolute', top: 0, width: '0', borderLeft: '1px solid var(--ruler, color-mix(in srgb, var(--fg) 18%, transparent))', pointerEvents: 'none', zIndex: -1 },
    }),
  ];
}
