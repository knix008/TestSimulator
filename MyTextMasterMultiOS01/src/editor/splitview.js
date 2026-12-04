// View › Split editor: a second editor beside the main one (the "other view"). It shows any open text
// document — the same one as the main editor (a clone: both edit one text) or another. Edits go both
// ways as changes (syncAnnotation keeps them from bouncing back): into the main editor when it shows
// that document, else straight into the document's state, so tabs, saving and undo stay right.
// The head has the document picker, synchronized scrolling and Close.
import { EditorState } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection, crosshairCursor } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { bracketMatching, foldGutter, foldKeymap, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { highlightStyle, languageFor, syncAnnotation, splitOptions } from './cm.js';
import { markTheme, styleMarking } from './marks.js';

export class SplitView {
  /**
   * host: the element to fill. hooks: main() → the main TextEditor, docs() → open text documents,
   * settings(), dark(), onChanged(doc) (a document changed here while the main editor shows another),
   * onFocus(doc), onClose(), labels: { pick, sync, close, title }, icon(name) → svg.
   */
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.doc = null;
    this.view = null;
    this.syncScroll = true;
    this.scrolling = null;
  }

  get open() { return Boolean(this.doc); }

  /** Shows `doc` in the other view (opens it). */
  async show(doc) {
    if (!doc?.state) return;
    this.doc = doc;
    const s = this.hooks.settings();
    const [language] = await languageFor(doc.kind, doc.name, doc.syntax);
    const state = EditorState.create({
      doc: doc.state.doc,
      extensions: [
        language, lineNumbers(), foldGutter(), highlightActiveLineGutter(), highlightActiveLine(), highlightSpecialChars(), drawSelection(),
        history(), bracketMatching(), rectangularSelection(), crosshairCursor(), highlightSelectionMatches(), search({ top: true }),
        syntaxHighlighting(highlightStyle), styleMarking(), markTheme,
        EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(s.tabSize), indentUnit.of(s.insertSpaces ? ' '.repeat(s.tabSize) : '\t'),
        EditorState.readOnly.of(Boolean(doc.readOnly)), EditorView.darkTheme.of(this.hooks.dark()),
        splitOptions(s),
        keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        EditorView.domEventHandlers({ focus: () => { this.hooks.onFocus?.(this.doc); return false; } }),
      ],
    });
    this.render();
    const parent = this.host.querySelector('.split-editor');
    this.view = new EditorView({
      parent,
      state,
      dispatchTransactions: (trs) => {
        this.view.update(trs);
        for (const tr of trs) if (tr.docChanged && !tr.annotation(syncAnnotation)) this.forward(tr.changes);
      },
    });
    this.view.scrollDOM.addEventListener('scroll', () => this.followScroll('split'), { passive: true });
  }

  /** The other view's changes into the document. */
  forward(changes) {
    const doc = this.doc;
    const main = this.hooks.main();
    main.applyChanges(doc, changes);
    if (main.doc !== doc) this.hooks.onChanged?.(doc);
  }

  /** The main editor's changes to the same document. */
  receive(doc, changes) {
    if (this.view && doc === this.doc) this.view.dispatch({ changes, annotations: syncAnnotation.of(true) });
  }

  /** The texts went apart (the document got a new state, e.g. a reload): take the document's text again. */
  resync() {
    if (!this.view || !this.doc?.state) return;
    const text = this.doc.state.doc;
    if (text.length === this.view.state.doc.length && text.eq(this.view.state.doc)) return;
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: text.toString() }, annotations: syncAnnotation.of(true) });
  }

  /** Synchronized scrolling (Notepad++): the other view follows the first visible line. */
  followScroll(source) {
    if (!this.syncScroll || !this.view) return;
    const main = this.hooks.main();
    if (main.doc !== this.doc) return;
    if (this.scrolling && this.scrolling !== source) return;
    this.scrolling = source;
    const [from, to] = source === 'split' ? [this.view, main.view] : [main.view, this.view];
    const block = from.lineBlockAtHeight(from.scrollDOM.scrollTop);
    const line = from.state.doc.lineAt(block.from).number;
    const fraction = block.height ? (from.scrollDOM.scrollTop - block.top) / block.height : 0;
    const target = to.lineBlockAt(to.state.doc.line(Math.min(line, to.state.doc.lines)).from);
    to.scrollDOM.scrollTop = target.top + target.height * fraction;
    requestAnimationFrame(() => { this.scrolling = null; });
  }

  render() {
    const { labels, icon } = this.hooks;
    const docs = this.hooks.docs();
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    this.view?.destroy();
    this.view = null;
    this.host.innerHTML = `<div class="pane-head split-head">${icon('splitEditor')}<span>${esc(labels.title)}</span>
        <select class="split-pick" data-split-pick title="${esc(labels.pick)}">${docs.map((d) => `<option value="${d.id}" ${d === this.doc ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>
        <span class="grow"></span>
        <label class="split-sync" title="${esc(labels.sync)}"><input type="checkbox" data-split-sync ${this.syncScroll ? 'checked' : ''}/>${icon('syncScroll')}<span>${esc(labels.syncShort)}</span></label>
        <button class="pane-close" data-split-close title="${esc(labels.close)}" aria-label="${esc(labels.close)}">${icon('close')}<span>${esc(labels.closeShort)}</span></button>
      </div><div class="split-editor"></div>`;
    this.host.querySelector('[data-split-pick]').addEventListener('change', (event) => {
      const doc = this.hooks.docs().find((d) => String(d.id) === event.target.value);
      if (doc) this.show(doc);
    });
    this.host.querySelector('[data-split-sync]').addEventListener('change', (event) => { this.syncScroll = event.target.checked; });
    this.host.querySelector('[data-split-close]').addEventListener('click', () => this.hooks.onClose?.());
  }

  /** The document list in the picker changed (opened, closed, renamed). */
  refreshPicker() {
    const select = this.host.querySelector('[data-split-pick]');
    if (!select || !this.doc) return;
    const docs = this.hooks.docs();
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const html = docs.map((d) => `<option value="${d.id}" ${d === this.doc ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
    if (select.innerHTML !== html) select.innerHTML = html;
  }

  /** A setting changed (wrap, font size, theme …): the same document again with the new options. */
  reconfigure() { if (this.doc) { const top = this.view?.scrollDOM.scrollTop ?? 0; this.show(this.doc).then(() => { if (this.view) this.view.scrollDOM.scrollTop = top; }); } }

  close() {
    this.view?.destroy();
    this.view = null;
    this.doc = null;
    this.host.innerHTML = '';
  }

  focus() { this.view?.focus(); }
}
