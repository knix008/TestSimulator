// The minimap: a narrow strip at the editor's right edge that draws the whole document in
// miniature (every line as coloured blocks, headings as bars) with the visible part marked.
// Click or drag in it to scroll; the wheel over it scrolls the editor.
import { EditorView, ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';

export const MINIMAP_WIDTH = 110;
const LINE = 3; // px per document line
const CHAR = 1.5; // px per character
const PAD = 6;

// Tag → colour variable (the tone palette of styles.css, so it follows the theme like the editor).
const toneOf = tagHighlighter([
  { tag: [tags.heading1, tags.heading2], class: '--tone-blue' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], class: '--tone-indigo' },
  { tag: [tags.link, tags.url], class: '--tone-sky' },
  { tag: tags.quote, class: '--tone-slate' },
  { tag: tags.monospace, class: '--tone-pink' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.list, tags.number, tags.bool, tags.null, tags.atom], class: '--tone-orange' },
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword, tags.operatorKeyword], class: '--tone-purple' },
  { tag: tags.tagName, class: '--tone-red' },
  { tag: [tags.attributeName, tags.propertyName], class: '--tone-amber' },
  { tag: [tags.string, tags.attributeValue], class: '--tone-green' },
  { tag: [tags.comment, tags.meta], class: '--muted' },
  { tag: [tags.typeName, tags.className, tags.namespace], class: '--tone-teal' },
]);

const HEADING = /^(#{1,6})\s|^<h([1-6])\b/i;

class Minimap {
  constructor(view) {
    this.view = view;
    this.dom = document.createElement('div');
    this.dom.className = 'cm-minimap';
    this.dom.setAttribute('aria-hidden', 'true');
    this.canvas = document.createElement('canvas');
    this.slider = document.createElement('div');
    this.slider.className = 'cm-minimap-slider';
    this.dom.append(this.canvas, this.slider);
    view.dom.appendChild(this.dom);
    this.offset = 0; // the first document line drawn (a long document scrolls inside the minimap)
    this.onScroll = () => this.schedule();
    view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true });
    this.dom.addEventListener('pointerdown', (event) => this.press(event));
    this.dom.addEventListener('wheel', (event) => { view.scrollDOM.scrollTop += event.deltaY; event.preventDefault(); }, { passive: false });
    this.resize = new ResizeObserver(() => this.schedule());
    this.resize.observe(this.dom);
    this.resize.observe(view.scrollDOM);
    this.schedule();
  }

  update() { this.schedule(); }

  schedule() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  /** The visible document lines (first, last) of the editor. */
  visibleLines() {
    const { view } = this;
    const scroller = view.scrollDOM;
    const doc = view.state.doc;
    const top = Math.max(0, scroller.getBoundingClientRect().top - view.documentTop);
    const first = doc.lineAt(view.lineBlockAtHeight(top).from).number;
    const last = doc.lineAt(view.lineBlockAtHeight(top + scroller.clientHeight - 1).to).number;
    return { first, last };
  }

  /** Sits left of the editor's vertical scrollbar and above its horizontal one (the scrollbars stay at the edges). */
  place() {
    const scroller = this.view.scrollDOM;
    const outer = this.view.dom.getBoundingClientRect();
    const rect = scroller.getBoundingClientRect();
    const right = Math.max(0, outer.right - (rect.left + scroller.clientLeft + scroller.clientWidth));
    const top = Math.max(0, rect.top + scroller.clientTop - outer.top);
    const style = this.dom.style;
    const next = { right: `${right}px`, top: `${top}px`, height: `${scroller.clientHeight}px` };
    for (const [key, value] of Object.entries(next)) if (style[key] !== value) style[key] = value;
  }

  draw() {
    this.place();
    const { view, canvas } = this;
    const height = this.dom.clientHeight;
    const width = this.dom.clientWidth;
    if (!height || !width) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const doc = view.state.doc;
    const rows = Math.floor(height / LINE);
    const { first, last } = this.visibleLines();
    // Lines beyond what fits: the minimap scrolls in proportion with the editor (as in VS Code).
    const scroller = view.scrollDOM;
    const max = scroller.scrollHeight - scroller.clientHeight;
    const progress = max > 0 ? scroller.scrollTop / max : 0;
    this.offset = doc.lines > rows ? Math.round((doc.lines - rows) * progress) : 0;
    this.rows = rows;
    const from = this.offset + 1;
    const to = Math.min(doc.lines, this.offset + rows);

    const style = getComputedStyle(view.dom);
    const color = (name) => style.getPropertyValue(name).trim() || style.color;
    const text = style.color;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Syntax colours of the drawn range: position → colour variable.
    const start = doc.line(from).from;
    const end = doc.line(to).to;
    const spans = [];
    highlightTree(syntaxTree(view.state), toneOf, (a, b, cls) => spans.push([a, b, cls]), start, end);
    let spanIndex = 0;
    const tones = new Map();
    const tone = (name) => { if (!tones.has(name)) tones.set(name, color(name.split(' ')[0])); return tones.get(name); };

    const columns = Math.floor((width - PAD * 2) / CHAR);
    const tab = view.state.tabSize;
    const labels = [];
    for (let n = from; n <= to; n += 1) {
      const line = doc.line(n);
      const y = (n - from) * LINE;
      const heading = HEADING.exec(line.text);
      if (heading) {
        const level = heading[1]?.length ?? Number(heading[2]);
        const tint = color(level <= 2 ? '--tone-blue' : '--tone-indigo');
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = tint;
        ctx.fillRect(0, y, width, LINE);
        const name = line.text.replace(/^#{1,6}\s+/, '').replace(/<[^>]*>/g, '').trim();
        if (name && level <= 3) labels.push({ y, name, level, tint });
        continue;
      }
      let x = 0;
      let runStart = -1;
      let runColor = null;
      const flush = (endX) => {
        if (runStart < 0) return;
        ctx.globalAlpha = runColor === text ? 0.55 : 0.9;
        ctx.fillStyle = runColor;
        ctx.fillRect(PAD + runStart * CHAR, y + 0.5, (endX - runStart) * CHAR, LINE - 1);
        runStart = -1;
      };
      const limit = Math.min(line.text.length, columns * 2);
      for (let i = 0; i < limit && x < columns; i += 1) {
        const ch = line.text.charCodeAt(i);
        const pos = line.from + i;
        if (ch === 9) { flush(x); x += tab - (x % tab); continue; }
        if (ch === 32) { flush(x); x += 1; continue; }
        while (spanIndex < spans.length && spans[spanIndex][1] <= pos) spanIndex += 1;
        const span = spans[spanIndex];
        const c = span && span[0] <= pos ? tone(span[2]) : text;
        if (runStart >= 0 && c !== runColor) flush(x);
        if (runStart < 0) { runStart = x; runColor = c; }
        x += ch >= 0x1100 ? 2 : 1; // wide (Korean, CJK) characters take two columns
      }
      flush(Math.min(x, columns));
    }
    ctx.globalAlpha = 1;

    // Section names over the headings (as VS Code's minimap section headers), never on top of each other.
    ctx.textBaseline = 'top';
    let free = -Infinity;
    for (const label of labels) {
      const size = label.level === 1 ? 10 : 9;
      if (label.y < free) continue;
      ctx.font = `${label.level <= 2 ? 700 : 600} ${size}px ${style.fontFamily || 'sans-serif'}`;
      let name = label.name;
      while (name.length > 1 && ctx.measureText(name).width > width - PAD * 2) name = name.slice(0, -1);
      if (name !== label.name) name = `${name.slice(0, -1)}…`;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = color('--surface');
      ctx.fillRect(0, label.y, width, size + 3);
      ctx.globalAlpha = 1;
      ctx.fillStyle = label.tint;
      ctx.fillRect(0, label.y, 2, size + 3);
      ctx.fillText(name, PAD, label.y + 1.5);
      free = label.y + size + 4;
    }

    // The visible part.
    const top = Math.max(0, (first - from) * LINE);
    const bottom = Math.min(height, (last - from + 1) * LINE);
    this.slider.style.top = `${top}px`;
    this.slider.style.height = `${Math.max(8, bottom - top)}px`;
    this.slider.hidden = doc.lines <= 1 && !doc.length;
  }

  /** Click: centre that line; drag: keep scrolling with the pointer. */
  press(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const { view } = this;
    const rect = this.dom.getBoundingClientRect();
    const sliderTop = parseFloat(this.slider.style.top) || 0;
    const sliderHeight = parseFloat(this.slider.style.height) || 0;
    const y0 = event.clientY - rect.top;
    const onSlider = y0 >= sliderTop && y0 <= sliderTop + sliderHeight;
    const grab = onSlider ? y0 - sliderTop : sliderHeight / 2;
    const scrollTo = (clientY) => {
      const y = clientY - rect.top - grab;
      const doc = view.state.doc;
      const line = Math.max(1, Math.min(doc.lines, Math.round(this.offset + y / LINE) + 1));
      const block = view.lineBlockAt(doc.line(line).from);
      view.scrollDOM.scrollTop = block.top;
    };
    if (!onSlider) scrollTo(event.clientY);
    this.dom.setPointerCapture(event.pointerId);
    this.dom.classList.add('dragging');
    const move = (e) => scrollTo(e.clientY);
    const up = () => {
      this.dom.classList.remove('dragging');
      this.dom.removeEventListener('pointermove', move);
      this.dom.removeEventListener('pointerup', up);
      this.dom.removeEventListener('pointercancel', up);
    };
    this.dom.addEventListener('pointermove', move);
    this.dom.addEventListener('pointerup', up);
    this.dom.addEventListener('pointercancel', up);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.view.scrollDOM.removeEventListener('scroll', this.onScroll);
    this.dom.remove();
  }
}

const minimapPlugin = ViewPlugin.fromClass(Minimap);

const minimapTheme = EditorView.theme({
  '.cm-minimap': {
    position: 'absolute', top: 0, right: 0, height: '100%', width: `${MINIMAP_WIDTH}px`, zIndex: 3, overflow: 'hidden',
    borderLeft: '1px solid color-mix(in srgb, var(--text) 14%, transparent)', background: 'var(--surface)', cursor: 'pointer', userSelect: 'none',
  },
  '.cm-minimap canvas': { display: 'block', pointerEvents: 'none' },
  '.cm-minimap-slider': {
    position: 'absolute', left: 0, right: 0, boxSizing: 'border-box', pointerEvents: 'none',
    background: 'color-mix(in srgb, var(--text) 10%, transparent)', borderTop: '1px solid color-mix(in srgb, var(--text) 22%, transparent)', borderBottom: '1px solid color-mix(in srgb, var(--text) 22%, transparent)',
  },
  '.cm-minimap:hover .cm-minimap-slider, .cm-minimap.dragging .cm-minimap-slider': { background: 'color-mix(in srgb, var(--accent) 18%, transparent)' },
});

/** The minimap extension (the setting turns it on and off). */
export function minimap() {
  // The text keeps clear of the minimap (editor.css: .has-minimap); the scroller and its scrollbars span the full width.
  return [minimapPlugin, minimapTheme, EditorView.editorAttributes.of({ class: 'has-minimap' })];
}
