// The minimap: a small picture of the code at the right edge of the editor (syntax colours, a few pixels per line)
// with a box over the part the editor shows — where you are in the file at a glance. Click to go there, drag the
// box to scroll, the wheel scrolls the editor. Long files scroll the minimap along with the editor.
import { EditorView, ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { highlightTree, tagHighlighter, tags as tg } from '@lezer/highlight';

export const MINIMAP_WIDTH = 110;
const ROW = 3; // pixels per line (2 of ink, 1 of gap)
const INK = 2;
const CHAR = 1; // pixels per column
const PAD = 6;

// token → the syntax palette's CSS variable (editor/palettes.js), like the editor's highlight style
const highlighter = tagHighlighter([
  { tag: [tg.keyword, tg.controlKeyword, tg.moduleKeyword, tg.operatorKeyword, tg.definitionKeyword, tg.modifier, tg.self], class: '--syn-keyword' },
  { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], class: '--syn-comment' },
  { tag: [tg.string, tg.special(tg.string), tg.character, tg.regexp, tg.attributeValue], class: '--syn-string' },
  { tag: [tg.number, tg.bool, tg.null, tg.atom, tg.unit, tg.constant(tg.variableName)], class: '--syn-number' },
  { tag: [tg.typeName, tg.className, tg.namespace, tg.standard(tg.typeName)], class: '--syn-type' },
  { tag: [tg.function(tg.variableName), tg.function(tg.propertyName), tg.function(tg.definition(tg.variableName))], class: '--syn-function' },
  { tag: [tg.definition(tg.variableName), tg.definition(tg.propertyName)], class: '--syn-definition' },
  { tag: [tg.propertyName, tg.attributeName], class: '--syn-property' },
  { tag: [tg.macroName, tg.processingInstruction, tg.meta, tg.annotation, tg.labelName], class: '--syn-macro' },
  { tag: [tg.operator, tg.punctuation, tg.bracket, tg.derefOperator], class: '--syn-operator' },
  { tag: [tg.tagName, tg.angleBracket], class: '--syn-tag' },
  { tag: [tg.heading], class: '--syn-heading' },
]);

export const minimapTheme = EditorView.theme({
  '.cm-minimap': {
    position: 'absolute', top: '0', right: '0', bottom: '0', width: `${MINIMAP_WIDTH}px`, height: '100%', zIndex: '3', cursor: 'default',
    backgroundColor: 'var(--ed-bg)', borderLeft: '1px solid color-mix(in srgb, var(--border) 70%, transparent)', touchAction: 'none',
  },
  '&.cm-has-minimap .cm-scroller': { marginRight: `${MINIMAP_WIDTH}px` },
  '&.cm-has-minimap.cm-has-overview .cm-scroller': { marginRight: `${MINIMAP_WIDTH + 56}px` },
  '&.cm-has-overview .cm-minimap': { right: '56px' },
});

/** The minimap of an editor (an extension). */
export function minimapPlugin() {
  return [
    minimapTheme,
    EditorView.editorAttributes.of({ class: 'cm-has-minimap' }),
    ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.hover = false;
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'cm-minimap';
        this.canvas.setAttribute('aria-hidden', 'true');
        view.dom.appendChild(this.canvas);
        this.layout = null;
        this.canvas.addEventListener('pointerdown', (e) => this.press(e));
        this.canvas.addEventListener('pointermove', (e) => { const inside = this.inSlider(e); if (inside !== this.hover) { this.hover = inside; this.schedule(); } });
        this.canvas.addEventListener('pointerleave', () => { if (this.hover && !this.dragging) { this.hover = false; this.schedule(); } });
        this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.scrollDOM.scrollTop += e.deltaY; view.scrollDOM.scrollLeft += e.deltaX; }, { passive: false });
        this.onScroll = () => this.schedule();
        view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
        this.resize = new ResizeObserver(() => this.schedule());
        this.resize.observe(this.canvas);
        this.schedule();
      }

      schedule() { if (this.frame) return; this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); }); }

      update(u) { if (u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet || u.transactions.some((t) => t.effects.length)) this.schedule(); }

      localY(e) { return e.clientY - this.canvas.getBoundingClientRect().top; }

      inSlider(e) { const l = this.layout; if (!l) return false; const y = this.localY(e); return y >= l.sliderTop && y <= l.sliderTop + l.sliderHeight; }

      /** Click: that line comes to the middle of the editor; then (or when the box was pressed) dragging scrolls. */
      press(e) {
        if (e.button !== 0) return;
        e.preventDefault();
        const { view } = this;
        const sc = view.scrollDOM;
        if (!this.inSlider(e) && this.layout) {
          const l = this.layout;
          const line = Math.max(1, Math.min(view.state.doc.lines, Math.floor(l.first + this.localY(e) / ROW) + 1));
          const block = view.lineBlockAt(view.state.doc.line(line).from);
          sc.scrollTop = block.top - sc.clientHeight / 2 + block.height / 2;
        }
        this.canvas.setPointerCapture?.(e.pointerId);
        this.dragging = true;
        this.hover = true;
        const startY = e.clientY;
        const startScroll = sc.scrollTop;
        const move = (ev) => {
          const l = this.layout;
          if (!l) return;
          const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
          // the box follows the pointer: over the minimap's own height when it scrolls too, over its drawing otherwise
          const track = l.scrolls ? Math.max(1, l.height - l.sliderHeight) : Math.max(1, l.contentHeight - l.sliderHeight);
          sc.scrollTop = Math.max(0, Math.min(maxScroll, startScroll + ((ev.clientY - startY) * maxScroll) / track));
        };
        const up = () => {
          this.dragging = false;
          this.canvas.removeEventListener('pointermove', move);
          this.canvas.removeEventListener('pointerup', up);
          this.canvas.removeEventListener('pointercancel', up);
          this.schedule();
        };
        this.canvas.addEventListener('pointermove', move);
        this.canvas.addEventListener('pointerup', up);
        this.canvas.addEventListener('pointercancel', up);
        this.schedule();
      }

      draw() {
        const { view, canvas } = this;
        const width = canvas.clientWidth || MINIMAP_WIDTH;
        const height = canvas.clientHeight || view.dom.clientHeight;
        if (!height || !view.dom.isConnected) return;
        const dpr = globalThis.devicePixelRatio || 1;
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
        const g = canvas.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, width, height);

        const { state } = view;
        const doc = state.doc;
        const n = doc.lines;
        const sc = view.scrollDOM;
        const css = getComputedStyle(view.dom);
        const colors = new Map();
        const color = (name) => { if (!colors.has(name)) colors.set(name, css.getPropertyValue(name).trim() || ''); return colors.get(name); };
        const text = color('--ed-text') || color('--text') || '#888';

        // which lines the editor shows, and which lines the minimap shows
        const topBlock = view.lineBlockAtHeight(Math.max(0, sc.scrollTop - 4));
        const bottomBlock = view.lineBlockAtHeight(Math.max(0, sc.scrollTop + sc.clientHeight - 6));
        const topLine = doc.lineAt(topBlock.from).number;
        const bottomLine = Math.max(topLine, doc.lineAt(bottomBlock.to).number);
        const rows = Math.floor(height / ROW);
        const contentHeight = n * ROW;
        const scrolls = n > rows;
        const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
        const frac = maxScroll ? Math.min(1, sc.scrollTop / maxScroll) : 0;
        const first = scrolls ? Math.round(frac * (n - rows)) : 0;
        const last = Math.min(n, first + rows + 1);

        // syntax colours of the lines in view (the parser's tree may not reach far lines yet: those stay plain)
        const from = doc.line(first + 1).from;
        const to = doc.line(last).to;
        const spans = [];
        try { highlightTree(syntaxTree(state), highlighter, (a, b, cls) => spans.push([a, b, cls]), from, to); } catch { /* no tree */ }
        let si = 0;
        const tab = state.tabSize || 4;
        const maxCols = Math.floor((width - PAD * 2) / CHAR);

        g.globalAlpha = 0.85;
        for (let i = first + 1; i <= last; i += 1) {
          const line = doc.line(i);
          const y = (i - 1 - first) * ROW;
          let col = 0;
          let runStart = -1;
          let runColor = '';
          const flush = (end) => { if (runStart >= 0) { g.fillStyle = runColor; g.fillRect(PAD + runStart * CHAR, y, Math.max(1, (end - runStart) * CHAR), INK); runStart = -1; } };
          const s = line.text;
          for (let k = 0; k < s.length && col < maxCols; k += 1) {
            const ch = s.charCodeAt(k);
            if (ch === 9 || ch === 32) {
              flush(col);
              col = ch === 9 ? (Math.floor(col / tab) + 1) * tab : col + 1;
              continue;
            }
            const pos = line.from + k;
            while (si < spans.length && spans[si][1] <= pos) si += 1;
            const span = spans[si];
            const c = span && span[0] <= pos ? color(span[2].split(' ')[0]) || text : text;
            if (runStart >= 0 && c !== runColor) flush(col);
            if (runStart < 0) { runStart = col; runColor = c; }
            col += 1;
          }
          flush(col);
        }
        g.globalAlpha = 1;

        // the caret's line
        const accent = color('--accent') || '#2f6fd6';
        const caret = doc.lineAt(state.selection.main.head).number;
        if (caret > first && caret <= last) { g.fillStyle = accent; g.globalAlpha = 0.55; g.fillRect(0, (caret - 1 - first) * ROW, width, ROW); g.globalAlpha = 1; }

        // the part the editor shows
        const sliderTop = (topLine - 1 - first) * ROW;
        const sliderHeight = Math.max(ROW * 2, (bottomLine - topLine + 1) * ROW);
        g.fillStyle = `rgba(127,127,127,${this.dragging ? 0.34 : this.hover ? 0.26 : 0.17})`;
        g.fillRect(0, sliderTop, width, sliderHeight);
        g.strokeStyle = this.hover || this.dragging ? accent : 'rgba(127,127,127,0.5)';
        g.lineWidth = 1;
        g.strokeRect(0.5, sliderTop + 0.5, width - 1, sliderHeight - 1);
        this.layout = { first, height, contentHeight, scrolls, sliderTop, sliderHeight };
        canvas.style.cursor = this.hover || this.dragging ? 'grab' : 'pointer';
      }

      destroy() {
        cancelAnimationFrame(this.frame);
        this.resize.disconnect();
        this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
        this.canvas.remove();
      }
    }),
  ];
}
