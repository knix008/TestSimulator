// The source editor (CodeMirror 6) of one document, with what UltraEdit and Source Insight add to a plain editor:
// syntax and symbol colouring (identifiers coloured by what the project index says they are), column (block)
// selection and column mode, overwrite mode, multiple carets, bookmarks in a gutter, find marks, rulers, indent
// guides, visible white space and line ends, folding, bracket matching, auto-close, completion from the project's
// symbols, a symbol tooltip on hover, Ctrl+click to jump to a definition, word wrap, read-only, a split twin view.
import { Annotation, Compartment, EditorSelection, EditorState, RangeSetBuilder, StateEffect, StateField, Transaction } from '@codemirror/state';
import {
  Decoration, EditorView, GutterMarker, RectangleMarker, ViewPlugin, WidgetType, crosshairCursor, drawSelection, dropCursor, gutter,
  highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, highlightTrailingWhitespace, highlightWhitespace, hoverTooltip, keymap,
  layer, lineNumbers, rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { tags as tg } from '@lezer/highlight';
import { loadLanguage } from './languages.js';
import { minimapPlugin } from './minimap.js';
import { changeGutter, changedLines, changesField, changesTheme, clearChangesEffect, markSavedEffect, overviewPlugin } from './changes.js';

// ───────── colours: CSS variables set by the syntax palette (editor/palettes.js)

export const highlightStyle = HighlightStyle.define([
  { tag: [tg.keyword, tg.controlKeyword, tg.moduleKeyword, tg.operatorKeyword, tg.definitionKeyword, tg.modifier], color: 'var(--syn-keyword)', fontWeight: 'var(--syn-keyword-weight, 600)' },
  { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], color: 'var(--syn-comment)', fontStyle: 'var(--syn-comment-style, italic)' },
  { tag: [tg.string, tg.special(tg.string), tg.character, tg.regexp, tg.attributeValue], color: 'var(--syn-string)' },
  { tag: [tg.number, tg.bool, tg.null, tg.atom, tg.unit], color: 'var(--syn-number)' },
  { tag: [tg.typeName, tg.className, tg.namespace, tg.standard(tg.typeName)], color: 'var(--syn-type)' },
  { tag: [tg.function(tg.variableName), tg.function(tg.propertyName), tg.function(tg.definition(tg.variableName))], color: 'var(--syn-function)' },
  { tag: [tg.definition(tg.variableName), tg.definition(tg.propertyName)], color: 'var(--syn-definition)' },
  { tag: [tg.propertyName, tg.attributeName], color: 'var(--syn-property)' },
  { tag: [tg.macroName, tg.processingInstruction, tg.meta, tg.annotation], color: 'var(--syn-macro)' },
  { tag: [tg.operator, tg.punctuation, tg.bracket, tg.derefOperator], color: 'var(--syn-operator)' },
  { tag: [tg.tagName, tg.angleBracket], color: 'var(--syn-tag)' },
  { tag: [tg.heading, tg.strong], fontWeight: '700', color: 'var(--syn-heading)' },
  { tag: tg.emphasis, fontStyle: 'italic' },
  { tag: tg.link, color: 'var(--syn-link)', textDecoration: 'underline' },
  { tag: tg.labelName, color: 'var(--syn-macro)' },
  { tag: [tg.inserted], color: 'var(--syn-inserted)' },
  { tag: [tg.deleted], color: 'var(--syn-deleted)' },
  { tag: tg.invalid, color: 'var(--danger)' },
  { tag: [tg.self, tg.special(tg.variableName)], color: 'var(--syn-keyword)' },
  { tag: tg.constant(tg.variableName), color: 'var(--syn-number)' },
]);

const baseTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--ed-bg)', color: 'var(--ed-text)', fontSize: 'var(--ed-size, 14px)' },
  '.cm-scroller': { fontFamily: 'var(--ed-font)', lineHeight: 'var(--ed-line, 1.5)' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--ed-gutter)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ed-active-line)', color: 'var(--text)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--ed-selection) !important' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-overwrite .cm-cursor': { borderLeftWidth: '0.6em', opacity: '0.45' },
  '.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--accent) 22%, transparent)', outline: '1px solid color-mix(in srgb, var(--accent) 55%, transparent)' },
  '.cm-nonmatchingBracket': { backgroundColor: 'color-mix(in srgb, var(--danger) 30%, transparent)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--ed-match)' },
  '.cm-searchMatch': { backgroundColor: 'var(--ed-found)', outline: '1px solid var(--ed-found-border)' },
  '.cm-found': { backgroundColor: 'var(--ed-found)', borderRadius: '2px', outline: '1px solid var(--ed-found-border)' },
  '.cm-found-current': { backgroundColor: 'var(--ed-found-current)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: '6px', boxShadow: '0 6px 22px var(--shadow)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-text, #fff)' },
  '.cm-foldGutter .cm-gutterElement': { cursor: 'pointer', padding: '0 3px' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--muted)', padding: '0 6px', borderRadius: '8px' },
  '.cm-ruler': { borderLeft: '1px dashed var(--ed-ruler)', pointerEvents: 'none' },
  '.cm-highlightSpace': { backgroundImage: 'radial-gradient(circle at 50% 55%, var(--ed-whitespace) 16%, transparent 5%)' },
  '.cm-highlightTab': { backgroundImage: 'none', position: 'relative' },
  '.cm-highlightTab::before': { content: '"→"', position: 'absolute', left: '1px', color: 'var(--ed-whitespace)', fontSize: '85%' },
  '.cm-trailingSpace': { backgroundColor: 'color-mix(in srgb, var(--danger) 18%, transparent)' },
  '.cm-eol': { color: 'var(--ed-whitespace)', paddingLeft: '2px', userSelect: 'none', pointerEvents: 'none' },
  '.cm-bookmark-gutter': { width: '14px' },
  '.cm-bookmark-gutter .cm-gutterElement': { cursor: 'pointer' },
  '.cm-bookmark': { display: 'inline-block', width: '9px', height: '9px', borderRadius: '50%', marginTop: '0.45em', backgroundColor: 'var(--bm-color, #f5a524)', boxShadow: '0 0 0 1px color-mix(in srgb, black 25%, transparent)' },
  '.cm-bookmark-line': { backgroundColor: 'color-mix(in srgb, var(--bm-color, #f5a524) 12%, transparent)' },
  '.cm-indent-guides .cm-line': { backgroundImage: 'repeating-linear-gradient(to right, var(--ed-guide) 0 1px, transparent 1px calc(var(--indent-unit) * 1ch))', backgroundRepeat: 'no-repeat', backgroundPosition: '6px 0', backgroundSize: 'calc(var(--indent) * 1ch) 100%' },
  '.cm-jumpable': { textDecoration: 'underline', cursor: 'pointer', color: 'var(--accent)' },
  '.cm-sym-tip': { padding: '6px 10px', maxWidth: '640px', fontSize: '12.5px' },
  '.cm-sym-tip code': { fontFamily: 'var(--ed-font)', whiteSpace: 'pre-wrap' },
  // Source Insight's syntax formatting: identifiers by what they are
  '.cm-sym-function, .cm-sym-method, .cm-sym-procedure': { color: 'var(--syn-function)', fontWeight: 'var(--syn-function-weight, 600)' },
  '.cm-sym-class, .cm-sym-struct, .cm-sym-union, .cm-sym-interface, .cm-sym-trait, .cm-sym-enum, .cm-sym-typedef, .cm-sym-impl': { color: 'var(--syn-type)', fontWeight: 'var(--syn-type-weight, 600)' },
  '.cm-sym-macro': { color: 'var(--syn-macro)', fontWeight: '600' },
  '.cm-sym-constant, .cm-sym-enumerator': { color: 'var(--syn-number)' },
  '.cm-sym-prototype': { color: 'var(--syn-function)' },
  '.cm-sym-variable': { color: 'var(--syn-variable)' },
  '.cm-sym-field, .cm-sym-property': { color: 'var(--syn-property)' },
  '.cm-sym-namespace, .cm-sym-module, .cm-sym-package': { color: 'var(--syn-type)', fontStyle: 'italic' },
});

// ───────── state fields and effects

export const setSymbols = StateEffect.define();
const symbolField = StateField.define({ create: () => null, update(v, tr) { for (const e of tr.effects) if (e.is(setSymbols)) v = e.value; return v; } });

const SYMBOL_MARKS = new Map();
const symbolMark = (kind) => { if (!SYMBOL_MARKS.has(kind)) SYMBOL_MARKS.set(kind, Decoration.mark({ class: `cm-sym-${kind}` })); return SYMBOL_MARKS.get(kind); };
const WORD = /[A-Za-z_$À-￿][\w$À-￿]*/g;

function symbolDecorations(view) {
  const map = view.state.field(symbolField, false);
  if (!map || !map.size || view.state.doc.length > 8 << 20) return Decoration.none;
  const b = new RangeSetBuilder();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    for (const m of text.matchAll(WORD)) {
      const kind = map.get(m[0]);
      if (!kind) continue;
      const pos = from + m.index;
      const node = tree.resolveInner(pos, 1);
      if (/comment|string|regexp|doc/i.test(node.name) || /comment|string/i.test(node.parent?.name ?? '')) continue;
      b.add(pos, pos + m[0].length, symbolMark(kind));
    }
  }
  return b.finish();
}

const symbolPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = symbolDecorations(view); }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(setSymbols))) || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = symbolDecorations(u.view);
  }
}, { decorations: (v) => v.decorations });

// bookmarks: a set of line starts, mapped through edits
export const toggleBookmarkEffect = StateEffect.define({ map: (v, m) => m.mapPos(v) });
export const setBookmarksEffect = StateEffect.define();
class BookmarkMarker extends GutterMarker {
  toDOM() { const s = document.createElement('span'); s.className = 'cm-bookmark'; return s; }
}
const bookmarkMarker = new BookmarkMarker();
const bookmarkLine = Decoration.line({ class: 'cm-bookmark-line' });
const bookmarkField = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(toggleBookmarkEffect)) {
        const line = tr.state.doc.lineAt(e.value);
        let had = false;
        set.between(line.from, line.from, (from) => { if (from === line.from) had = true; });
        set = had ? set.update({ filter: (from) => from !== line.from }) : set.update({ add: [bookmarkLine.range(line.from)], sort: true });
      } else if (e.is(setBookmarksEffect)) {
        const doc = tr.state.doc;
        const lines = [...new Set(e.value.filter((n) => n >= 1 && n <= doc.lines))].sort((a, b) => a - b);
        set = Decoration.set(lines.map((n) => bookmarkLine.range(doc.line(n).from)));
      }
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const bookmarkGutter = gutter({
  class: 'cm-bookmark-gutter',
  markers: (view) => { const b = new RangeSetBuilder(); view.state.field(bookmarkField).between(0, view.state.doc.length, (from) => { b.add(from, from, bookmarkMarker); }); return b.finish(); },
  initialSpacer: () => bookmarkMarker,
  domEventHandlers: { mousedown(view, line) { view.dispatch({ effects: toggleBookmarkEffect.of(line.from) }); return true; } },
});

// find marks (find all, mark all)
export const setMarksEffect = StateEffect.define();
const foundMark = Decoration.mark({ class: 'cm-found' });
const marksField = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMarksEffect)) set = Decoration.set(e.value.filter((r) => r.to > r.from && r.to <= tr.state.doc.length).map((r) => foundMark.range(r.from, r.to)), true);
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// rulers (column markers)
function rulersLayer(columns) {
  return layer({
    above: false,
    class: 'cm-rulers',
    markers(view) {
      if (!columns.length) return [];
      const content = view.contentDOM.getBoundingClientRect();
      const scroller = view.scrollDOM.getBoundingClientRect();
      const left0 = content.left - scroller.left + view.scrollDOM.scrollLeft + (parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0) + 6;
      const cw = view.defaultCharacterWidth;
      const height = Math.max(view.contentHeight, view.scrollDOM.clientHeight);
      return columns.map((c) => new RectangleMarker('cm-ruler', left0 + c * cw, 0, 1, height));
    },
    update: (u) => u.geometryChanged || u.viewportChanged,
  });
}

// indent guides: each line knows how deep it is indented
function guideDecorations(view, unit) {
  const b = new RangeSetBuilder();
  const tab = view.state.tabSize;
  let last = 0;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      let cols = 0;
      for (const ch of line.text) { if (ch === ' ') cols += 1; else if (ch === '\t') cols += tab - (cols % tab); else break; }
      // blank lines take the indentation of the line before
      if (!line.text.trim()) cols = last; else last = cols;
      const levels = Math.floor(cols / unit) * unit;
      if (levels > 0) b.add(line.from, line.from, Decoration.line({ attributes: { style: `--indent:${levels};--indent-unit:${unit}` } }));
      pos = line.to + 1;
    }
  }
  return b.finish();
}
const guidesPlugin = (unit) => ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = guideDecorations(view, unit); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = guideDecorations(u.view, unit); }
}, { decorations: (v) => v.decorations });

// line ends shown as ↵ (CRLF), ¶ (LF), ← (CR)
class EolWidget extends WidgetType {
  constructor(sign) { super(); this.sign = sign; }
  eq(other) { return other.sign === this.sign; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-eol'; s.textContent = this.sign; return s; }
  ignoreEvent() { return true; }
}
const eolPlugin = (eol) => ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  build(view) {
    const b = new RangeSetBuilder();
    const widget = Decoration.widget({ widget: new EolWidget(eol() === 'crlf' ? '¤¶' : eol() === 'cr' ? '←' : '¶'), side: 1 });
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) { const line = view.state.doc.lineAt(pos); if (line.number < view.state.doc.lines) b.add(line.to, line.to, widget); pos = line.to + 1; }
    }
    return b.finish();
  }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
}, { decorations: (v) => v.decorations });

// ───────── helpers

/** The identifier around a position (letters, digits, _, $, and non-Latin letters). */
export function wordAt(state, pos) {
  const line = state.doc.lineAt(pos);
  const text = line.text;
  let a = pos - line.from;
  let b = a;
  const ok = (c) => /[\w$À-￿]/.test(c);
  while (a > 0 && ok(text[a - 1])) a -= 1;
  while (b < text.length && ok(text[b])) b += 1;
  if (a === b || /^\d/.test(text.slice(a, b))) return null;
  return { from: line.from + a, to: line.from + b, text: text.slice(a, b) };
}

const KIND_TYPE = { function: 'function', method: 'method', prototype: 'function', class: 'class', struct: 'class', union: 'class', interface: 'interface', trait: 'interface', enum: 'enum', enumerator: 'enum', typedef: 'type', macro: 'constant', constant: 'constant', variable: 'variable', field: 'property', property: 'property', namespace: 'namespace', module: 'namespace', package: 'namespace', word: 'text', snippet: 'keyword' };

const syncAnnotation = Annotation.define();

/**
 * Makes the editor of a document in `host`.
 * opts: { text, lang, settings() → app settings, readonly, eol() → 'crlf'|'lf'|'cr', onChange(view), onCursor(view), onFocus(view),
 *         complete(prefix) → Promise<items>, hover(word) → Promise<{ html }|null>, jump(word, pos), contextMenu(event, view), overwrite() → bool,
 *         columnMode() → bool, snippets() → [{ trigger, name, text }], bookmarks: [line] }
 */
export function createSourceEditor(host, opts) {
  const c = {
    language: new Compartment(), tabSize: new Compartment(), wrap: new Compartment(), readonly: new Compartment(), gutters: new Compartment(),
    whitespace: new Compartment(), rulers: new Compartment(), guides: new Compartment(), eol: new Compartment(), assist: new Compartment(),
    activeLine: new Compartment(), spell: new Compartment(), symbols: new Compartment(), overview: new Compartment(), minimap: new Compartment(),
  };
  const s = () => opts.settings();
  let lang = opts.lang ?? 'plaintext';
  let destroyed = false;
  let twin = null;

  const gutters = (st) => [
    ...(st.lineNumbers !== false ? [lineNumbers(), highlightActiveLineGutter()] : []),
    ...(st.changeBar !== false ? [changeGutter] : []),
    ...(st.bookmarkGutter !== false ? [bookmarkGutter] : []),
    ...(st.folding !== false ? [foldGutter({ openText: '▾', closedText: '▸' })] : []),
  ];
  const assist = (st) => [
    ...(st.autoClose !== false ? [closeBrackets()] : []),
    ...(st.bracketMatching !== false ? [bracketMatching()] : []),
    ...(st.highlightMatches !== false ? [highlightSelectionMatches({ minSelectionLength: 2, maxMatches: 2000 })] : []),
    autocompletion({ activateOnTyping: st.autoComplete !== false, maxRenderedOptions: 80, icons: true, closeOnBlur: true }),
  ];
  const completionSource = async (ctx) => {
    const word = ctx.matchBefore(/[\w$À-￿]+/);
    if (!word || (word.from === word.to && !ctx.explicit) || (word.to - word.from < 2 && !ctx.explicit)) return null;
    const items = await (opts.complete?.(word.text) ?? Promise.resolve([])).catch(() => []);
    const snippets = (opts.snippets?.() ?? []).filter((x) => x.trigger && x.trigger.startsWith(word.text)).map((x) => ({ label: x.trigger, detail: x.name, type: 'keyword', boost: 50, apply: (view, completion, from, to) => opts.insertSnippet?.(view, x, from, to) }));
    if (ctx.aborted) return null;
    return { from: word.from, options: [...snippets, ...items.map((i) => ({ label: i.label, type: KIND_TYPE[i.kind] ?? 'text', detail: i.kind === 'word' ? '' : (i.detail ?? '').slice(0, 90), boost: i.kind === 'word' ? -10 : 0 }))], validFor: /^[\w$À-￿]*$/ };
  };
  const tooltip = hoverTooltip(async (view, pos) => {
    if (s().hoverInfo === false) return null;
    const w = wordAt(view.state, pos);
    if (!w) return null;
    const info = await opts.hover?.(w.text, view, pos).catch(() => null);
    if (!info) return null;
    return { pos: w.from, end: w.to, above: true, create: () => { const dom = document.createElement('div'); dom.className = 'cm-sym-tip'; dom.innerHTML = info.html; return { dom }; } };
  }, { hoverTime: 500 });

  const overwriteHandler = EditorView.inputHandler.of((view, from, to, text) => {
    if (!opts.overwrite?.() || from !== to || text.includes('\n') || view.state.selection.ranges.length > 1) return false;
    const line = view.state.doc.lineAt(from);
    const end = Math.min(line.to, from + text.length);
    view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.type', scrollIntoView: true });
    return true;
  });

  const handlers = EditorView.domEventHandlers({
    mousedown(event, view) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.button === 0 && s().ctrlClick !== 'cursor') {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const w = pos == null ? null : wordAt(view.state, pos);
        if (w) { event.preventDefault(); opts.jump?.(w.text, w.from, view); return true; }
      }
      return false;
    },
    contextmenu(event, view) { opts.contextMenu?.(event, view); event.preventDefault(); return true; },
    focus(event, view) { opts.onFocus?.(view); return false; },
  });

  // the overview's marks: bookmarks and find marks (line numbers)
  const overviewMarks = (v) => {
    const st = v?.state;
    if (!st) return { bookmarks: [], found: [] };
    const bookmarks = [];
    st.field(bookmarkField).between(0, st.doc.length, (from) => { bookmarks.push(st.doc.lineAt(from).number); });
    const found = [];
    st.field(marksField).between(0, st.doc.length, (from) => { if (found.length < 5000) found.push(st.doc.lineAt(from).number); });
    return { bookmarks, found };
  };

  const st0 = s();
  const extensions = (st) => [
    c.gutters.of(gutters(st)),
    c.activeLine.of(st.highlightLine !== false ? highlightActiveLine() : []),
    highlightSpecialChars(), history({ minDepth: 1000, newGroupDelay: 600 }), drawSelection({ cursorBlinkRate: st.cursorBlink === false ? 0 : 1100 }), dropCursor(),
    EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(highlightStyle, { fallback: true }),
    rectangularSelection({ eventFilter: (e) => e.altKey || Boolean(opts.columnMode?.()) }), crosshairCursor({ key: 'Alt' }),
    // Ctrl+click jumps to the definition (Source Insight); Ctrl+Alt+click adds a caret
    EditorView.clickAddsSelectionRange.of((e) => (s().ctrlClick === 'cursor' ? e.ctrlKey || e.metaKey : (e.ctrlKey || e.metaKey) && e.altKey)),
    c.assist.of(assist(st)),
    EditorState.languageData.of(() => [{ autocomplete: completionSource }, { autocomplete: completeAnyWord }]),
    c.language.of([]),
    c.tabSize.of([EditorState.tabSize.of(st.tabSize ?? 4), indentUnit.of(st.useTabs ? '\t' : ' '.repeat(st.indentSize ?? st.tabSize ?? 4))]),
    c.wrap.of(st.wordWrap ? EditorView.lineWrapping : []),
    c.readonly.of([EditorState.readOnly.of(Boolean(opts.readonly)), EditorView.editable.of(true)]),
    c.whitespace.of(st.showWhitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : st.showTrailing ? [highlightTrailingWhitespace()] : []),
    c.rulers.of(rulersLayer(st.rulers ?? [])),
    c.guides.of(st.indentGuides !== false ? [guidesPlugin(st.indentSize ?? st.tabSize ?? 4), EditorView.editorAttributes.of({ class: 'cm-indent-guides' })] : []),
    c.eol.of(st.showLineEnds ? eolPlugin(() => opts.eol?.() ?? 'lf') : []),
    c.spell.of(EditorView.contentAttributes.of({ spellcheck: st.spellcheck ? 'true' : 'false', autocorrect: 'off', autocapitalize: 'off' })),
    c.symbols.of(st.symbolColors !== false ? [symbolField, symbolPlugin] : [symbolField]),
    bookmarkField, marksField, changesField, changesTheme, tooltip, overwriteHandler, handlers,
    c.overview.of(st.overview ? overviewPlugin(overviewMarks) : []),
    c.minimap.of(st.minimap !== false ? minimapPlugin() : []),
    EditorView.editorAttributes.of((view) => ({ class: opts.overwrite?.() ? 'cm-overwrite' : '' })),
    keymap.of([...closeBracketsKeymap, ...completionKeymap, ...foldKeymap, ...searchKeymap.filter((k) => !['Mod-f', 'F3', 'Mod-g', 'Shift-Mod-g', 'Mod-Shift-l', 'Escape'].includes(k.key)), ...historyKeymap, ...defaultKeymap, indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) opts.onChange?.(view, u);
      if (u.selectionSet || u.docChanged) opts.onCursor?.(view, u);
      if (u.focusChanged && u.view.hasFocus) opts.onFocus?.(view);
    }),
    baseTheme,
  ];

  const view = new EditorView({
    parent: host,
    state: EditorState.create({ doc: opts.text ?? '', extensions: extensions(st0) }),
    dispatchTransactions(trs, v) {
      v.update(trs);
      if (twin) for (const tr of trs) forward(tr, twin);
    },
  });
  const forward = (tr, other) => {
    if (tr.changes.empty || tr.annotation(syncAnnotation)) return;
    const annotations = [syncAnnotation.of(true)];
    const userEvent = tr.annotation(Transaction.userEvent);
    if (userEvent) annotations.push(Transaction.userEvent.of(userEvent));
    other.dispatch({ changes: tr.changes, annotations });
  };
  if (opts.bookmarks?.length) view.dispatch({ effects: setBookmarksEffect.of(opts.bookmarks) });

  async function setLanguage(id) {
    lang = id || 'plaintext';
    const support = await loadLanguage(lang);
    if (destroyed) return;
    view.dispatch({ effects: c.language.reconfigure(support) });
    twin?.dispatch({ effects: c.language.reconfigure(support) });
  }
  setLanguage(lang);

  /** Settings changed: everything that depends on them is configured again. */
  function applySettings() {
    const st = s();
    const effects = [
      c.gutters.reconfigure(gutters(st)), c.activeLine.reconfigure(st.highlightLine !== false ? highlightActiveLine() : []), c.assist.reconfigure(assist(st)),
      c.tabSize.reconfigure([EditorState.tabSize.of(st.tabSize ?? 4), indentUnit.of(st.useTabs ? '\t' : ' '.repeat(st.indentSize ?? st.tabSize ?? 4))]),
      c.wrap.reconfigure(st.wordWrap ? EditorView.lineWrapping : []),
      c.whitespace.reconfigure(st.showWhitespace ? [highlightWhitespace(), highlightTrailingWhitespace()] : st.showTrailing ? [highlightTrailingWhitespace()] : []),
      c.rulers.reconfigure(rulersLayer(st.rulers ?? [])),
      c.guides.reconfigure(st.indentGuides !== false ? [guidesPlugin(st.indentSize ?? st.tabSize ?? 4), EditorView.editorAttributes.of({ class: 'cm-indent-guides' })] : []),
      c.eol.reconfigure(st.showLineEnds ? eolPlugin(() => opts.eol?.() ?? 'lf') : []),
      c.spell.reconfigure(EditorView.contentAttributes.of({ spellcheck: st.spellcheck ? 'true' : 'false', autocorrect: 'off', autocapitalize: 'off' })),
      c.symbols.reconfigure(st.symbolColors !== false ? [symbolField, symbolPlugin] : [symbolField]),
      c.overview.reconfigure(st.overview ? overviewPlugin(overviewMarks) : []),
      c.minimap.reconfigure(st.minimap !== false ? minimapPlugin() : []),
    ];
    view.dispatch({ effects });
    twin?.dispatch({ effects });
  }

  const api = {
    view,
    get lang() { return lang; },
    get twin() { return twin; },
    setLanguage,
    applySettings,
    setReadonly(on) { const e = c.readonly.reconfigure([EditorState.readOnly.of(Boolean(on)), EditorView.editable.of(true)]); view.dispatch({ effects: e }); twin?.dispatch({ effects: e }); },
    refreshEol() { const e = c.eol.reconfigure(s().showLineEnds ? eolPlugin(() => opts.eol?.() ?? 'lf') : []); view.dispatch({ effects: e }); },
    /** The text with bare LF line breaks (the document's own line ending is applied when saving). */
    text: () => view.state.doc.toString(),
    length: () => view.state.doc.length,
    lines: () => view.state.doc.lines,
    doc: () => view.state.doc,
    /** Replaces the whole text as one undo step (keeps the caret near where it was). */
    setText(text, { keepCaret = true, userEvent = 'input.replace' } = {}) {
      const head = view.state.selection.main.head;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: keepCaret ? { anchor: Math.min(head, text.length) } : undefined, userEvent, scrollIntoView: true });
    },
    /** Replaces a range as one undo step. */
    replaceRange(from, to, text, select = false) { view.dispatch({ changes: { from, to, insert: text }, selection: select ? { anchor: from, head: from + text.length } : undefined, userEvent: 'input.replace', scrollIntoView: true }); },
    selection() { const r = view.state.selection.main; return { from: r.from, to: r.to, empty: r.empty, text: view.state.sliceDoc(r.from, r.to), ranges: view.state.selection.ranges.length }; },
    selectedText() { return view.state.selection.ranges.map((r) => view.state.sliceDoc(r.from, r.to)).join('\n'); },
    select(from, to = from, { center = true, focus = true } = {}) {
      const len = view.state.doc.length;
      view.dispatch({ selection: EditorSelection.single(Math.min(from, len), Math.min(to, len)), effects: EditorView.scrollIntoView(Math.min(from, len), { y: center ? 'center' : 'nearest' }) });
      if (focus) view.focus();
    },
    /** Line (1-based) and column (1-based, UTF-16 units) to a position. */
    posOf(line, col = 1) { const d = view.state.doc; const l = d.line(Math.max(1, Math.min(d.lines, line))); return Math.min(l.to, l.from + Math.max(0, col - 1)); },
    gotoLine(line, col = 1, length = 0) { const p = api.posOf(line, col); api.select(p, p + length); },
    cursor() {
      const st = view.state;
      const r = st.selection.main;
      const line = st.doc.lineAt(r.head);
      // the visual column counts tabs as tab stops
      let vcol = 0;
      const tab = st.tabSize;
      for (const ch of line.text.slice(0, r.head - line.from)) vcol += ch === '\t' ? tab - (vcol % tab) : 1;
      const selLines = r.empty ? 0 : st.doc.lineAt(r.to).number - st.doc.lineAt(r.from).number + 1;
      return { pos: r.head, line: line.number, col: r.head - line.from + 1, vcol: vcol + 1, selChars: st.selection.ranges.reduce((n, x) => n + (x.to - x.from), 0), selLines, cursors: st.selection.ranges.length, lines: st.doc.lines, length: st.doc.length };
    },
    wordAtCursor() { return wordAt(view.state, view.state.selection.main.head); },
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    run(command) { return command(view); },
    undo: () => undo(view), redo: () => redo(view),
    canUndo: () => undoDepth(view.state) > 0, canRedo: () => redoDepth(view.state) > 0,
    undoDepth: () => undoDepth(view.state), redoDepth: () => redoDepth(view.state),
    setSymbols(map) { view.dispatch({ effects: setSymbols.of(map) }); twin?.dispatch({ effects: setSymbols.of(map) }); },
    setMarks(ranges) { view.dispatch({ effects: setMarksEffect.of(ranges) }); },
    toggleBookmark(pos = view.state.selection.main.head) { view.dispatch({ effects: toggleBookmarkEffect.of(pos) }); },
    setBookmarks(lines) { view.dispatch({ effects: setBookmarksEffect.of(lines) }); },
    bookmarks() { const out = []; view.state.field(bookmarkField).between(0, view.state.doc.length, (from) => { out.push(view.state.doc.lineAt(from).number); }); return out; },
    lineText(n) { const d = view.state.doc; return n >= 1 && n <= d.lines ? d.line(n).text : ''; },
    /** The change bar: lines changed since the file was read ({ line, saved }); saved turns them green. */
    changedLines: () => changedLines(view.state),
    markSaved() { view.dispatch({ effects: markSavedEffect.of(null) }); },
    clearChanges() { view.dispatch({ effects: clearChangesEffect.of(null) }); },
    /** The split twin: a second view of the same text in `host2` (edits flow both ways, one undo history). */
    openTwin(host2) {
      api.closeTwin();
      twin = new EditorView({
        parent: host2,
        state: EditorState.create({ doc: view.state.doc, selection: view.state.selection, extensions: [...extensions(s()).filter(Boolean), keymap.of([{ key: 'Mod-z', run: () => undo(view) }, { key: 'Mod-y', run: () => redo(view) }, { key: 'Mod-Shift-z', run: () => redo(view) }])] }),
        dispatchTransactions(trs, v) { v.update(trs); for (const tr of trs) forward(tr, view); },
      });
      loadLanguage(lang).then((support) => twin?.dispatch({ effects: c.language.reconfigure(support) }));
      const sym = view.state.field(symbolField, false);
      if (sym) twin.dispatch({ effects: setSymbols.of(sym) });
      return twin;
    },
    closeTwin() { twin?.destroy(); twin = null; },
    measure() { view.requestMeasure(); twin?.requestMeasure(); },
    destroy() { destroyed = true; api.closeTwin(); view.destroy(); },
  };
  return api;
}
