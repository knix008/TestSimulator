// Code editors (CodeMirror 6): request bodies, scripts, response bodies, GraphQL, the URL bar (one line).
// `{{variables}}` are marked green when they resolve and red when they do not, with their value and scope on hover;
// typing `{{` completes variable names, and scripts complete the `pm` API.
import { EditorState, Compartment, RangeSetBuilder, Prec, StateEffect } from '@codemirror/state';
import { EditorView, Decoration, ViewPlugin, hoverTooltip, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, placeholder as placeholderExt } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, StreamLanguage, bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting, foldAll, unfoldAll } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap, openSearchPanel } from '@codemirror/search';
import { linter, lintGutter } from '@codemirror/lint';
import { tags as tg } from '@lezer/highlight';

export const highlightStyle = HighlightStyle.define([
  { tag: [tg.keyword, tg.controlKeyword, tg.moduleKeyword, tg.operatorKeyword, tg.definitionKeyword, tg.modifier], color: 'var(--syn-keyword)', fontWeight: 'var(--syn-keyword-weight, 600)' },
  { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], color: 'var(--syn-comment)', fontStyle: 'var(--syn-comment-style, italic)' },
  { tag: [tg.string, tg.special(tg.string), tg.character, tg.regexp, tg.attributeValue], color: 'var(--syn-string)' },
  { tag: [tg.number, tg.bool, tg.null, tg.atom, tg.unit], color: 'var(--syn-number)' },
  { tag: [tg.typeName, tg.className, tg.namespace, tg.standard(tg.typeName)], color: 'var(--syn-type)' },
  { tag: [tg.function(tg.variableName), tg.function(tg.propertyName)], color: 'var(--syn-function)' },
  { tag: [tg.definition(tg.variableName), tg.definition(tg.propertyName)], color: 'var(--syn-definition)' },
  { tag: [tg.propertyName, tg.attributeName], color: 'var(--syn-property)' },
  { tag: [tg.macroName, tg.processingInstruction, tg.meta, tg.annotation], color: 'var(--syn-macro)' },
  { tag: [tg.operator, tg.punctuation, tg.bracket], color: 'var(--syn-operator)' },
  { tag: [tg.tagName, tg.angleBracket], color: 'var(--syn-tag)' },
  { tag: [tg.heading, tg.strong], fontWeight: '700', color: 'var(--syn-heading)' },
  { tag: tg.link, color: 'var(--syn-link)', textDecoration: 'underline' },
  { tag: tg.invalid, color: 'var(--danger)' },
]);

const baseTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--ed-bg)', color: 'var(--ed-text)', fontSize: 'var(--ed-size, 13px)' },
  '.cm-scroller': { fontFamily: 'var(--ed-font)', lineHeight: 'var(--ed-line, 1.5)', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--ed-gutter)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ed-active-line)', color: 'var(--text)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--ed-selection) !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: '6px', boxShadow: 'var(--shadow-md, 0 4px 14px rgba(0,0,0,.18))' },
  '.cm-var': { borderRadius: '3px', padding: '0 1px' },
  '.cm-var-ok': { color: 'var(--var-ok, #1a7f37)', backgroundColor: 'color-mix(in srgb, var(--var-ok, #1a7f37) 14%, transparent)' },
  '.cm-var-bad': { color: 'var(--var-bad, #cf222e)', backgroundColor: 'color-mix(in srgb, var(--var-bad, #cf222e) 14%, transparent)' },
  '.cm-var-dyn': { color: 'var(--var-dyn, #8250df)', backgroundColor: 'color-mix(in srgb, var(--var-dyn, #8250df) 14%, transparent)' },
  '.cm-var-tip': { padding: '6px 9px', maxWidth: '420px', fontSize: '12px', display: 'grid', gap: '2px' },
  '.cm-var-tip b': { fontFamily: 'var(--ed-font)' },
  '.cm-var-tip code': { fontFamily: 'var(--ed-font)', wordBreak: 'break-all', whiteSpace: 'pre-wrap' },
  '.cm-placeholder': { color: 'var(--muted)' },
});

const oneLineTheme = EditorView.theme({
  '&': { height: 'auto' },
  '.cm-scroller': { overflow: 'hidden', lineHeight: '1.4' },
  '.cm-content': { padding: '6px 0', whiteSpace: 'pre' },
  '.cm-line': { padding: '0 8px' },
});

// ── GraphQL (a small stream mode: keywords, names, variables, strings, comments, directives)
const graphqlMode = StreamLanguage.define({
  name: 'graphql',
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match('#')) { stream.skipToEnd(); return 'comment'; }
    if (stream.match('"""')) { while (!stream.eol()) { if (stream.match('"""')) break; stream.next(); } return 'string'; }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string';
    if (stream.match(/^\$[_A-Za-z][_0-9A-Za-z]*/)) return 'variableName.special';
    if (stream.match(/^@[_A-Za-z][_0-9A-Za-z]*/)) return 'meta';
    if (stream.match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/)) return 'number';
    if (stream.match(/^(query|mutation|subscription|fragment|on|type|input|enum|interface|union|scalar|schema|extend|directive|implements|repeatable)\b/)) return 'keyword';
    if (stream.match(/^(true|false|null)\b/)) return 'atom';
    if (stream.match(/^[A-Z][_0-9A-Za-z]*/)) return 'typeName';
    if (stream.match(/^[_a-z][_0-9A-Za-z]*(?=\s*[:(])/)) return 'propertyName';
    if (stream.match(/^[_A-Za-z][_0-9A-Za-z]*/)) return 'variableName';
    stream.next();
    return 'punctuation';
  },
  languageData: { commentTokens: { line: '#' }, closeBrackets: { brackets: ['(', '[', '{', '"'] } },
});

const LOADERS = {
  json: async () => (await import('@codemirror/lang-json')).json(),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  xml: async () => (await import('@codemirror/lang-xml')).xml(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  graphql: async () => graphqlMode,
};
const LANG_ALIAS = { js: 'javascript', text: 'text', plain: 'text', protobuf: 'text', css: 'text', csv: 'text' };
export const languageOf = (id) => LANG_ALIAS[id] ?? (LOADERS[id] ? id : 'text');
export async function loadLanguage(id) { const lang = languageOf(id); return LOADERS[lang] ? LOADERS[lang]() : []; }

/** The language of a body from its Content-Type (and a peek at the text). */
export function languageFromContentType(contentType = '', text = '') {
  const ct = String(contentType).toLowerCase();
  if (/json|\+json/.test(ct)) return 'json';
  if (/html/.test(ct)) return 'html';
  if (/xml|\+xml/.test(ct)) return 'xml';
  if (/javascript|ecmascript/.test(ct)) return 'javascript';
  if (/yaml/.test(ct)) return 'yaml';
  if (/graphql/.test(ct)) return 'graphql';
  if (/markdown/.test(ct)) return 'markdown';
  const t = String(text).trimStart();
  if (/^[{[]/.test(t)) { try { JSON.parse(text); return 'json'; } catch { /* not JSON */ } }
  if (/^<!doctype html|^<html/i.test(t)) return 'html';
  if (/^<\?xml|^<[A-Za-z]/.test(t)) return 'xml';
  return 'text';
}

// ── {{variables}}
const VAR_RE = /\{\{([^{}\s][^{}]*?)\}\}/g;
function varDecorations(view, lookup) {
  const b = new RangeSetBuilder();
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.sliceDoc(from, to);
    for (const m of text.matchAll(VAR_RE)) {
      const name = m[1].trim();
      const info = name.startsWith('$') ? { dynamic: true } : lookup?.(name);
      const cls = name.startsWith('$') ? 'cm-var cm-var-dyn' : info ? 'cm-var cm-var-ok' : 'cm-var cm-var-bad';
      b.add(from + m.index, from + m.index + m[0].length, Decoration.mark({ class: cls }));
    }
  }
  return b.finish();
}
const variablePlugin = (lookup) => ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = varDecorations(view, lookup()); }
  update(u) { if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(refreshVars)))) this.decorations = varDecorations(u.view, lookup()); }
}, { decorations: (v) => v.decorations });
const refreshVars = StateEffect.define();

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const varTooltip = (lookup, describe) => hoverTooltip((view, pos) => {
  const line = view.state.doc.lineAt(pos);
  for (const m of line.text.matchAll(VAR_RE)) {
    const from = line.from + m.index;
    const to = from + m[0].length;
    if (pos < from || pos > to) continue;
    const name = m[1].trim();
    return {
      pos: from, end: to, above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-var-tip';
        const info = name.startsWith('$') ? null : lookup()?.(name);
        dom.innerHTML = describe ? describe(name, info) : `<b>${esc(name)}</b>${info ? `<code>${esc(info.value)}</code><span>${esc(info.scope)}</span>` : '<span>—</span>'}`;
        return { dom };
      },
    };
  }
  return null;
});

/** Completions: `{{` → variable names (and dynamic variables); scripts → the pm API. */
function completionSource(opts) {
  return (context) => {
    const before = context.matchBefore(/\{\{[^{}\s]*$/);
    if (before) {
      const names = opts.variableNames?.() ?? [];
      return {
        from: before.from + 2,
        options: names.map((n) => ({ label: n.name, detail: n.scope, info: n.value != null ? String(n.value).slice(0, 200) : undefined, type: n.name.startsWith('$') ? 'function' : 'variable', apply: (view, c, from, to) => { const after = view.state.sliceDoc(to, to + 2); view.dispatch({ changes: { from, to, insert: `${c.label}${after === '}}' ? '' : '}}'}` }, selection: { anchor: from + c.label.length + 2 } }); } })),
        validFor: /^[^{}\s]*$/,
      };
    }
    if (opts.scriptApi) {
      const word = context.matchBefore(/[\w$.]+$/);
      if (!word || (word.from === word.to && !context.explicit)) return null;
      const items = opts.scriptApi(word.text);
      if (!items?.length) return null;
      const dot = word.text.lastIndexOf('.');
      return { from: word.from + dot + 1, options: items, validFor: /^\w*$/ };
    }
    return null;
  };
}

function jsonLinter() {
  return linter((view) => {
    const text = view.state.doc.toString();
    if (!text.trim() || /\{\{/.test(text)) return [];
    try { JSON.parse(text); return []; } catch (error) {
      const m = /position (\d+)/.exec(error.message) ?? /column (\d+)/.exec(error.message);
      const pos = m ? Math.min(text.length, Number(m[1])) : 0;
      return [{ from: pos, to: Math.min(text.length, pos + 1), severity: 'error', message: error.message }];
    }
  }, { delay: 500 });
}

/**
 * Creates an editor in `host`. Options: { value, language, readOnly, oneLine, placeholder, lineNumbers, wrap, fold,
 * onChange(text), onEnter() (one line), variables: () => (name) => { value, scope } | null, variableNames: () => [...],
 * scriptApi(prefix) → completions, lint, tabSize, minHeight }.
 */
export function createCode(host, opts = {}) {
  const c = { lang: new Compartment(), ro: new Compartment(), wrap: new Compartment(), lint: new Compartment() };
  const lookup = () => opts.variables?.() ?? null;
  const extensions = [
    history(), drawSelection(), EditorState.allowMultipleSelections.of(true), syntaxHighlighting(highlightStyle, { fallback: true }),
    bracketMatching(), closeBrackets(), highlightSelectionMatches(), baseTheme,
    autocompletion({ override: [completionSource({ variableNames: opts.variableNames, scriptApi: opts.scriptApi })], activateOnTyping: true, icons: true }),
    variablePlugin(lookup), varTooltip(lookup, opts.describeVariable),
    c.lang.of([]), c.ro.of(EditorState.readOnly.of(Boolean(opts.readOnly))), c.wrap.of(opts.wrap ? EditorView.lineWrapping : []), c.lint.of([]),
    EditorView.updateListener.of((u) => { if (u.docChanged) opts.onChange?.(u.state.doc.toString(), u); if (u.focusChanged) opts.onFocus?.(u.view.hasFocus); }),
    EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': opts.label ?? 'editor' }),
  ];
  if (opts.placeholder) extensions.push(placeholderExt(opts.placeholder));
  if (opts.oneLine) {
    extensions.push(oneLineTheme, EditorState.transactionFilter.of((tr) => (tr.newDoc.lines > 1 ? [tr, { changes: { from: 0, to: tr.newDoc.length, insert: tr.newDoc.toString().replace(/\r?\n/g, '') }, sequential: true }] : tr)));
    extensions.push(Prec.highest(keymap.of([{ key: 'Enter', run: () => { opts.onEnter?.(); return true; } }, { key: 'Mod-Enter', run: () => { opts.onEnter?.(); return true; } }])));
    extensions.push(keymap.of([...closeBracketsKeymap, ...historyKeymap, ...completionKeymap, ...defaultKeymap.filter((k) => k.key !== 'Enter')]));
  } else {
    if (opts.lineNumbers !== false) extensions.push(lineNumbers(), highlightActiveLineGutter());
    if (opts.fold !== false) extensions.push(foldGutter());
    extensions.push(highlightActiveLine(), indentOnInput(), indentUnit.of(' '.repeat(opts.tabSize ?? 2)), EditorState.tabSize.of(opts.tabSize ?? 2));
    extensions.push(keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]));
    if (opts.onSubmit) extensions.push(Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { opts.onSubmit(); return true; } }])));
  }
  const view = new EditorView({ parent: host, state: EditorState.create({ doc: opts.value ?? '', extensions }) });
  let langId = null;
  const ed = {
    view,
    get text() { return view.state.doc.toString(); },
    setText(text, { keepHistory = false } = {}) {
      const value = String(text ?? '');
      if (value === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
      void keepHistory;
    },
    async setLanguage(id) {
      const lang = languageOf(id);
      if (lang === langId) return;
      langId = lang;
      const support = await loadLanguage(lang);
      if (langId !== lang) return;
      view.dispatch({ effects: [c.lang.reconfigure(support), c.lint.reconfigure(lang === 'json' && opts.lint !== false && !opts.readOnly ? [jsonLinter(), lintGutter()] : [])] });
    },
    get language() { return langId; },
    setReadOnly(on) { view.dispatch({ effects: c.ro.reconfigure(EditorState.readOnly.of(Boolean(on))) }); },
    setWrap(on) { view.dispatch({ effects: c.wrap.reconfigure(on ? EditorView.lineWrapping : []) }); },
    refreshVariables() { view.dispatch({ effects: refreshVars.of(null) }); },
    focus() { view.focus(); },
    select(from, to = from) { view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true }); },
    selection() { const s = view.state.selection.main; return view.state.sliceDoc(s.from, s.to); },
    insert(text) { view.dispatch(view.state.replaceSelection(text)); view.focus(); },
    search() { openSearchPanel(view); },
    foldAll() { foldAll(view); },
    unfoldAll() { unfoldAll(view); },
    destroy() { view.destroy(); },
  };
  if (opts.language) ed.setLanguage(opts.language);
  host.__code = ed; // tests and tools reach the editor of an element
  return ed;
}

/** Pretty-prints JSON (keeps the text when it is not JSON). */
export function prettyJson(text, indent = 2) {
  try { return JSON.stringify(JSON.parse(text), null, indent); } catch { return text; }
}

/** Pretty-prints XML/HTML a little (one element per line, indented). */
export function prettyXml(text, indent = 2) {
  const src = String(text).replace(/>\s+</g, '><').trim();
  if (!/^</.test(src)) return text;
  const pad = ' '.repeat(indent);
  let depth = 0;
  const out = [];
  for (const token of src.split(/(?=<)|(?<=>)/)) {
    if (!token) continue;
    if (/^<\//.test(token)) { depth = Math.max(0, depth - 1); out.push(pad.repeat(depth) + token); }
    // an opening tag (also one letter long, like <a>), not self-closing, not a void HTML element
    else if (/^<[^!?/][^>]*>$/.test(token) && !/\/>$/.test(token) && !/^<(br|hr|img|input|meta|link|area|base|col|embed|param|source|track|wbr)\b/i.test(token)) { out.push(pad.repeat(depth) + token); depth += 1; }
    else out.push(pad.repeat(depth) + token);
  }
  // join "<a>text</a>" back onto one line
  const joined = [];
  for (let i = 0; i < out.length; i += 1) {
    const a = out[i]; const b = out[i + 1]; const c2 = out[i + 2];
    // only when the closing tag closes that same element (<br>two</p> stays apart)
    const open = /^\s*<([^/!?\s>]+)[^>]*>$/.exec(a ?? '');
    const close = /^\s*<\/([^\s>]+)>$/.exec(c2 ?? '');
    if (b != null && open && close && open[1] === close[1] && !/^\s*</.test(b)) { joined.push(a + b.trim() + c2.trim()); i += 2; } else joined.push(a);
  }
  return joined.join('\n');
}
