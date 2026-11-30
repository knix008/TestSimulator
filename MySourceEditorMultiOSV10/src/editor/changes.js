// UltraEdit's line change indicator and Source Insight's overview:
//   · the change bar — a thin gutter that marks lines changed since the file was opened: orange until saved, green
//     once saved (cleared when the file is read again);
//   · the overview — a narrow picture of the whole file at the right edge of the editor (line lengths, changed lines,
//     bookmarks, find marks, the visible part); a click or drag scrolls there.
import { RangeSet, RangeSetBuilder, StateEffect, StateField, Transaction } from '@codemirror/state';
import { EditorView, GutterMarker, ViewPlugin, gutter } from '@codemirror/view';

export const markSavedEffect = StateEffect.define();
export const clearChangesEffect = StateEffect.define();

class ChangeMarker extends GutterMarker {
  constructor(kind) { super(); this.kind = kind; }
  eq(other) { return other.kind === this.kind; }
  toDOM() { const s = document.createElement('span'); s.className = `cm-change cm-change-${this.kind}`; return s; }
}
const UNSAVED = new ChangeMarker('unsaved');
const SAVED = new ChangeMarker('saved');

/** Changed lines: a RangeSet of markers at line starts. */
export const changesField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    for (const e of tr.effects) {
      if (e.is(clearChangesEffect)) return RangeSet.empty;
      if (e.is(markSavedEffect)) {
        const b = new RangeSetBuilder();
        set.between(0, tr.startState.doc.length, (from) => { b.add(from, from, SAVED); });
        set = b.finish();
      }
    }
    if (!tr.docChanged) return set;
    if (/^input\.reload/.test(tr.annotation(Transaction.userEvent) ?? '')) return RangeSet.empty;
    set = set.map(tr.changes);
    const doc = tr.state.doc;
    const added = [];
    tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      const first = doc.lineAt(fromB).number;
      const last = doc.lineAt(Math.min(doc.length, toB)).number;
      for (let n = first; n <= last && added.length < 200000; n += 1) added.push(doc.line(n).from);
    });
    if (!added.length) return set;
    const fresh = new Set(added);
    // a line marked again is unsaved: drop its old marker, add the new ones
    set = set.update({ filter: (from) => !fresh.has(from) });
    return set.update({ add: [...fresh].sort((a, b) => a - b).map((p) => UNSAVED.range(p)), sort: true });
  },
});

export const changeGutter = gutter({
  class: 'cm-change-gutter',
  markers: (view) => view.state.field(changesField, false) ?? RangeSet.empty,
  initialSpacer: () => UNSAVED,
});

/** The changed lines (1-based) and whether each is saved. */
export function changedLines(state) {
  const out = [];
  const set = state.field(changesField, false);
  if (!set) return out;
  set.between(0, state.doc.length, (from, _to, marker) => { out.push({ line: state.doc.lineAt(from).number, saved: marker.kind === 'saved' }); });
  return out;
}

export const changesTheme = EditorView.theme({
  '.cm-change-gutter': { width: '4px', minWidth: '4px' },
  '.cm-change-gutter .cm-gutterElement': { padding: '0' },
  '.cm-change': { display: 'block', width: '4px', height: '100%', minHeight: '1.2em' },
  '.cm-change-unsaved': { backgroundColor: 'var(--change-unsaved, #f0a030)' },
  '.cm-change-saved': { backgroundColor: 'var(--change-saved, #3fb950)' },
  '.cm-overview': { position: 'absolute', top: '0', right: '0', bottom: '0', width: '56px', height: '100%', zIndex: '3', cursor: 'pointer', backgroundColor: 'color-mix(in srgb, var(--ed-gutter) 85%, transparent)', borderLeft: '1px solid var(--border)' },
  '&.cm-has-overview .cm-scroller': { marginRight: '56px' },
});

/** The overview strip; `marks()` gives the find marks and bookmarks (line numbers) to show. */
export function overviewPlugin(marks = () => ({ bookmarks: [], found: [] })) {
  return [
    EditorView.editorAttributes.of({ class: 'cm-has-overview' }),
    ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'cm-overview';
        this.canvas.setAttribute('aria-hidden', 'true');
        view.dom.appendChild(this.canvas);
        const go = (event) => {
          const r = this.canvas.getBoundingClientRect();
          const frac = Math.max(0, Math.min(1, (event.clientY - r.top) / Math.max(1, r.height)));
          const line = Math.max(1, Math.min(view.state.doc.lines, Math.round(frac * view.state.doc.lines)));
          const pos = view.state.doc.line(line).from;
          view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
        };
        this.canvas.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.canvas.setPointerCapture?.(e.pointerId);
          go(e);
          const move = (ev) => go(ev);
          const up = () => { this.canvas.removeEventListener('pointermove', move); this.canvas.removeEventListener('pointerup', up); };
          this.canvas.addEventListener('pointermove', move);
          this.canvas.addEventListener('pointerup', up);
        });
        this.scroll = () => this.schedule();
        view.scrollDOM.addEventListener('scroll', this.scroll, { passive: true });
        this.schedule();
      }
      schedule() { if (this.frame) return; this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); }); }
      update(u) { if (u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet || u.transactions.some((t) => t.effects.length)) this.schedule(); }
      draw() {
        const { view, canvas } = this;
        const w = canvas.clientWidth || 56;
        const h = canvas.clientHeight || view.dom.clientHeight;
        if (!h) return;
        const dpr = globalThis.devicePixelRatio || 1;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        const g = canvas.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, w, h);
        const css = getComputedStyle(view.dom);
        const doc = view.state.doc;
        const n = doc.lines;
        const rowH = Math.max(h / Math.max(1, n), 0.25);
        const text = css.getPropertyValue('--muted').trim() || '#888';
        g.fillStyle = text;
        g.globalAlpha = 0.45;
        const step = Math.max(1, Math.floor(n / (h * 2)));
        for (let i = 1; i <= n; i += step) {
          const line = doc.line(i).text;
          const lead = line.length - line.trimStart().length;
          const len = line.trim().length;
          if (!len) continue;
          const y = ((i - 1) / n) * h;
          g.fillRect(4 + Math.min(lead, 40) * 0.5, y, Math.max(1, Math.min(len, 100) * 0.42), Math.max(1, Math.min(3, rowH * 0.7)));
        }
        g.globalAlpha = 1;
        const bar = (line, color, x = 0, width = 3) => { g.fillStyle = color; g.fillRect(x, ((line - 1) / n) * h, width, Math.max(2, rowH)); };
        for (const c of changedLines(view.state)) bar(c.line, c.saved ? (css.getPropertyValue('--change-saved').trim() || '#3fb950') : (css.getPropertyValue('--change-unsaved').trim() || '#f0a030'));
        const m = marks(view);
        for (const l of m.found ?? []) bar(l, css.getPropertyValue('--accent').trim() || '#2f6fd6', w - 6, 5);
        for (const l of m.bookmarks ?? []) bar(l, '#f5a524', w - 12, 5);
        // the caret and the visible part
        bar(doc.lineAt(view.state.selection.main.head).number, css.getPropertyValue('--accent').trim() || '#2f6fd6', 0, w);
        const sc = view.scrollDOM;
        const top = sc.scrollHeight ? (sc.scrollTop / sc.scrollHeight) * h : 0;
        const vis = sc.scrollHeight ? Math.max(6, (sc.clientHeight / sc.scrollHeight) * h) : h;
        g.fillStyle = 'rgba(127,127,127,0.18)';
        g.fillRect(0, top, w, vis);
        g.strokeStyle = 'rgba(127,127,127,0.55)';
        g.strokeRect(0.5, top + 0.5, w - 1, vis - 1);
      }
      destroy() { cancelAnimationFrame(this.frame); this.view.scrollDOM.removeEventListener('scroll', this.scroll); this.canvas.remove(); }
    }),
  ];
}
