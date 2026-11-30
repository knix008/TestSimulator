// The Source panel: the document's SVG text in a code editor (XML highlighting, folding, search,
// bracket matching). Edits go back into the drawing when they parse (live, after a short pause, or
// with Apply); a parse error is shown with its line and the drawing stays as it was.
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { xml } from '@codemirror/lang-xml';
import { syntaxHighlighting, defaultHighlightStyle, foldGutter, foldKeymap, bracketMatching, indentOnInput, HighlightStyle } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { autocompletion, closeBrackets } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';

const darkHighlight = HighlightStyle.define([
  { tag: tags.tagName, color: '#7cc4ff' },
  { tag: tags.attributeName, color: '#c3a6ff' },
  { tag: tags.attributeValue, color: '#a5e07a' },
  { tag: tags.comment, color: '#8b949e', fontStyle: 'italic' },
  { tag: tags.angleBracket, color: '#8b949e' },
  { tag: tags.content, color: '#e6edf3' },
]);

export class SourceEditor {
  constructor(host, { onEdit, dark }) {
    this.host = host;
    this.onEdit = onEdit;
    this.theme = new Compartment();
    this.applying = false;
    this.view = new EditorView({
      parent: host,
      state: this.makeState('', dark),
    });
  }

  makeState(text, dark) {
    return EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), foldGutter(), bracketMatching(), indentOnInput(), closeBrackets(), autocompletion(), highlightSelectionMatches(), history(),
        xml(),
        this.theme.of(this.themeFor(dark)),
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...foldKeymap, ...searchKeymap]),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => { if (update.docChanged && !this.applying) this.onEdit(this.text()); }),
      ],
    });
  }

  themeFor(dark) {
    return [
      syntaxHighlighting(dark ? darkHighlight : defaultHighlightStyle),
      EditorView.theme({
        '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--surface)', color: 'var(--text)' },
        '.cm-scroller': { fontFamily: 'Consolas, "Cascadia Code", "D2Coding", monospace' },
        '.cm-gutters': { backgroundColor: 'var(--surface2)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
        '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 9%, transparent)' },
        '.cm-cursor': { borderLeftColor: 'var(--text)' },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--accent) 28%, transparent) !important' },
        '.cm-error-line': { backgroundColor: 'color-mix(in srgb, #e5484d 18%, transparent)' },
      }, { dark }),
    ];
  }

  setDark(dark) { this.view.dispatch({ effects: this.theme.reconfigure(this.themeFor(dark)) }); }

  text() { return this.view.state.doc.toString(); }

  /** Shows new text (from the drawing) without it counting as an edit; the scroll position stays near. */
  setText(text) {
    if (text === this.text()) return;
    const top = this.view.scrollDOM.scrollTop;
    this.applying = true;
    try {
      this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text } });
    } finally {
      this.applying = false;
    }
    this.view.scrollDOM.scrollTop = top;
  }

  /** Scrolls to and selects a line (a problem's place). */
  goToLine(line) {
    const doc = this.view.state.doc;
    const l = doc.line(Math.max(1, Math.min(doc.lines, line)));
    this.view.dispatch({ selection: { anchor: l.from, head: l.to }, scrollIntoView: true });
    this.view.focus();
  }

  /** Selects the first occurrence of a text (the element picked on the canvas). */
  reveal(needle) {
    if (!needle) return;
    const at = this.text().indexOf(needle);
    if (at < 0) return;
    this.view.dispatch({ selection: { anchor: at, head: at + needle.length }, scrollIntoView: true });
  }

  focus() { this.view.focus(); }
  hasFocus() { return this.view.hasFocus; }
}
