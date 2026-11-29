// Compare (UltraCompare): two texts side by side with the changed lines and characters marked, the unchanged
// stretches folded, the scrolling linked, next/previous difference, and copying a change from one side to the other.
// Either side can be edited; "save" writes the side back to its own tab or file through the app.
import { EditorView, highlightActiveLine, keymap, lineNumbers, drawSelection } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { MergeView, goToNextChunk, goToPreviousChunk, getChunks } from '@codemirror/merge';
import { highlightStyle } from './source.js';
import { loadLanguage } from './languages.js';

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--ed-bg)', color: 'var(--ed-text)', fontSize: 'var(--ed-size, 14px)' },
  '.cm-scroller': { fontFamily: 'var(--ed-font)', lineHeight: 'var(--ed-line, 1.5)' },
  '.cm-gutters': { backgroundColor: 'var(--ed-gutter)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-active-line)' },
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: 'color-mix(in srgb, var(--danger) 13%, transparent)' },
  '&.cm-merge-b .cm-changedLine': { backgroundColor: 'color-mix(in srgb, #30a46c 15%, transparent)' },
  '&.cm-merge-a .cm-changedText': { background: 'color-mix(in srgb, var(--danger) 38%, transparent)' },
  '&.cm-merge-b .cm-changedText': { background: 'color-mix(in srgb, #30a46c 40%, transparent)' },
  '.cm-collapsedLines': { backgroundColor: 'var(--surface2)', color: 'var(--muted)' },
});

/**
 * left/right: { name, text, lang, readonly }; options: { collapse, ignoreSpace, onChange(side) }
 * Returns { merge, chunks(), next(), prev(), texts(), destroy() }.
 */
export async function createCompareView(host, left, right, options = {}) {
  const [la, lb] = await Promise.all([loadLanguage(left.lang ?? 'plaintext'), loadLanguage(right.lang ?? 'plaintext')]);
  const wrap = new Compartment();
  const ext = (lang, readonly, side) => [
    lineNumbers(), highlightActiveLine(), drawSelection(), history(), syntaxHighlighting(highlightStyle, { fallback: true }), lang, theme,
    keymap.of([...historyKeymap, ...defaultKeymap, { key: 'F8', run: goToNextChunk }, { key: 'Shift-F8', run: goToPreviousChunk }]),
    EditorState.readOnly.of(Boolean(readonly)), wrap.of(options.wrap ? EditorView.lineWrapping : []),
    EditorView.updateListener.of((u) => { if (u.docChanged) options.onChange?.(side); }),
  ];
  const merge = new MergeView({
    parent: host,
    a: { doc: left.text, extensions: ext(la, left.readonly, 'a') },
    b: { doc: right.text, extensions: ext(lb, right.readonly, 'b') },
    highlightChanges: true,
    gutter: true,
    revertControls: options.revert ?? 'a-to-b',
    collapseUnchanged: options.collapse ? { margin: 3, minSize: 6 } : undefined,
    diffConfig: { scanLimit: 20000, timeout: 4000 },
  });
  let current = -1;
  const chunks = () => getChunks(merge.b.state)?.chunks ?? [];
  const goto = (step) => {
    const list = chunks();
    if (!list.length) return null;
    current = (current + step + list.length) % list.length;
    const c = list[current];
    merge.b.dispatch({ selection: { anchor: Math.min(c.fromB, merge.b.state.doc.length) }, scrollIntoView: true });
    merge.a.dispatch({ selection: { anchor: Math.min(c.fromA, merge.a.state.doc.length) }, scrollIntoView: true });
    return { index: current, total: list.length };
  };
  return {
    merge,
    chunks,
    next: () => goto(1),
    prev: () => goto(-1),
    get index() { return current; },
    texts: () => ({ a: merge.a.state.doc.toString(), b: merge.b.state.doc.toString() }),
    setWrap(on) { for (const v of [merge.a, merge.b]) v.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) }); },
    destroy: () => merge.destroy(),
  };
}
