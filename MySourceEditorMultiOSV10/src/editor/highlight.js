// Highlighted HTML of source text without an editor: printing with syntax colours (UltraEdit), the context
// window's preview, and copying as HTML/RTF. Uses the language's parser and the editor's colour variables, or
// fixed print colours (paper is white).
import { highlightTree } from '@lezer/highlight';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightStyle } from './source.js';
import { loadLanguage } from './languages.js';

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Lines of HTML (one per source line) for the text in a language. */
export async function highlightLines(text, lang, { tabSize = 4 } = {}) {
  const support = await loadLanguage(lang);
  const state = EditorState.create({ doc: text, extensions: [support, EditorState.tabSize.of(tabSize)] });
  const tree = ensureSyntaxTree(state, state.doc.length, 4000);
  const spans = [];
  if (tree) highlightTree(tree, highlightStyle, (from, to, classes) => spans.push([from, to, classes]));
  const out = [];
  let line = '';
  let pos = 0;
  const emit = (to, cls) => {
    while (pos < to) {
      const nl = text.indexOf('\n', pos);
      const end = nl >= 0 && nl < to ? nl : to;
      const piece = text.slice(pos, end).replace(/\r$/, '');
      if (piece) line += cls ? `<span class="${cls}">${esc(piece)}</span>` : esc(piece);
      if (end === nl && nl < to) { out.push(line); line = ''; pos = nl + 1; } else pos = end;
    }
  };
  for (const [from, to, cls] of spans) { emit(from, ''); emit(to, cls); }
  emit(text.length, '');
  out.push(line);
  return out;
}

/** The CSS of the highlight classes with print colours (CSS variables resolved for white paper). */
export function highlightCss(vars) {
  const v = (name, fallback) => vars?.[name] ?? fallback;
  // the highlight style's own module carries the rules; for printing a copy with resolved colours is added
  const rules = highlightStyle.module?.getRules?.() ?? '';
  return rules.replace(/var\(--syn-([a-z-]+)(?:,\s*([^)]+))?\)/g, (m, name, fb) => v(name, fb ?? 'inherit'));
}
