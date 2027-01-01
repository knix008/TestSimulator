// How LaTeX and BibTeX look in the editor: letters by letters for the colours, lines for folding.
import { StreamLanguage, HighlightStyle, syntaxHighlighting, foldService, tags as t, python, r } from '../../vendor/codemirror.js';

const PARTS = /^\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|frametitle|title|author|date|maketitle|tableofcontents|appendix)\*?(?![A-Za-z@])/;
const LINKS = /^\\(label|ref|eqref|pageref|autoref|cref|Cref|nameref|vref|cite[a-zA-Z]*|parencite|textcite|footcite|autocite|bibitem|input|include|includegraphics|bibliography|addbibresource|bibliographystyle|usepackage|documentclass|RequirePackage|url|href|hyperref|subfile)\*?(?![A-Za-z@])/;
const MATH = new Set(['equation', 'align', 'gather', 'multline', 'eqnarray', 'math', 'displaymath', 'alignat', 'flalign', 'dmath']);
const RAW = new Set(['verbatim', 'lstlisting', 'minted', 'Verbatim', 'comment', 'filecontents']);

const latex = StreamLanguage.define({
  name: 'latex',
  startState: () => ({ math: '', raw: '', arg: '', depth: 0 }),
  copyState: (s) => ({ ...s }),
  token(s, st) {
    if (st.raw) { if (s.match(new RegExp(`^\\\\end\\{${st.raw.replace('*', '\\*')}\\}`))) { st.raw = ''; return 'env'; } if (!s.skipTo('\\')) s.skipToEnd(); else if (s.pos === s.start) s.next(); return 'raw'; }
    if (s.eatSpace()) return null;
    if (s.match(/^%.*/)) return /^%\s*(TODO|FIXME|XXX|할 일)/i.test(s.current()) ? 'todo' : /^%\s*!\s*T[eE]X/.test(s.current()) ? 'magic' : 'comment';
    if (st.arg) {
      if (st.arg === 'env' && s.match(/^\{([^}]*)\}/)) {
        const name = s.current().slice(1, -1); const plain = name.replace('*', ''); st.arg = '';
        if (st.starting) { if (MATH.has(plain)) st.math = name; if (RAW.has(plain)) st.raw = name; } else if (st.math === name) st.math = '';
        return 'env';
      }
      if (st.arg === 'link') { if (s.match(/^\[[^\]]*\]/)) return 'option'; if (s.match(/^\{[^}]*\}/)) { st.arg = ''; return 'link'; } }
      if (st.arg === 'part') { if (s.match(/^\[[^\]]*\]/)) return 'option'; if (s.eat('{')) { st.arg = 'title'; st.depth = 1; return 'brace'; } }
      if (st.arg === 'title') {
        if (s.eat('{')) { st.depth += 1; return 'brace'; } if (s.eat('}')) { st.depth -= 1; if (!st.depth) st.arg = ''; return 'brace'; }
        if (!s.match(/^\\[A-Za-z@]+|^\\./)) { s.next(); s.eatWhile(/[^\\{}%$]/); return 'title'; } return 'command';
      }
      st.arg = '';
    }
    if (s.match(/^\\(begin|end)(?=\s*\{)/)) { st.starting = s.current() === '\\begin'; st.arg = 'env'; return 'keyword'; }
    if (s.match(/^\\verb\*?([^A-Za-z\s*]).*?\1/)) return 'raw';
    if (s.match(PARTS)) { st.arg = 'part'; return 'part'; }
    if (s.match(LINKS)) { st.arg = 'link'; return 'keyword'; }
    if (s.match(/^\\[([]/)) { st.math = s.current() === '\\(' ? '\\)' : '\\]'; return 'dollar'; }
    if (s.match(/^\\[)\]]/)) { st.math = ''; return 'dollar'; }
    if (s.match(/^\$\$?/)) { const d = s.current(); if (st.math === '$' && d === '$$') s.backUp(1); st.math = st.math && /^\$/.test(st.math) ? '' : d; return 'dollar'; }
    if (s.match(/^\\[A-Za-z@]+\*?/)) return st.math ? 'mathcmd' : 'command';
    if (s.match(/^\\./)) return st.math ? 'mathcmd' : 'escape';
    if (s.match(/^[{}]/)) return 'brace';
    if (s.match(/^[[\]&~^_#]/)) return st.math ? 'mathcmd' : 'sign';
    if (s.match(/^\d+(\.\d+)?(pt|cm|mm|em|ex|in|bp)?(?![A-Za-z])/)) return st.math ? 'math' : 'number';
    s.next(); s.eatWhile(st.math ? /[^\\$%{}[\]&^_~#\s\d]/ : /[^\\$%{}[\]&~#^_\s\d]/);
    return st.math ? 'math' : null;
  },
  blankLine(st) { if (st.math === '$') st.math = ''; if (['part', 'link', 'env'].includes(st.arg)) st.arg = ''; },
  languageData: { commentTokens: { line: '%' }, closeBrackets: { brackets: ['(', '[', '{', '$', "'", '"'].slice(0, 4) } },
  tokenTable: { command: t.function(t.variableName), mathcmd: t.special(t.variableName), math: t.number, env: t.typeName, keyword: t.keyword, part: t.heading1, title: t.heading, link: t.link, option: t.attributeName, comment: t.comment, todo: t.special(t.comment), magic: t.meta, raw: t.string, dollar: t.processingInstruction, brace: t.brace, sign: t.operator, escape: t.escape, number: t.unit },
});
const bibtex = StreamLanguage.define({
  name: 'bibtex',
  startState: () => ({ depth: 0, key: false }),
  token(s, st) {
    if (s.eatSpace()) return null;
    if (s.match(/^%.*/)) return 'comment';
    if (!st.depth) { if (s.match(/^@\w+/)) { st.key = true; return 'keyword'; } if (s.eat('{')) { st.depth = 1; return 'brace'; } s.next(); s.eatWhile(/[^@{\s]/); return 'comment'; }
    if (s.eat('{')) { st.depth += 1; return 'brace'; } if (s.eat('}')) { st.depth -= 1; return 'brace'; }
    if (st.key && s.match(/^[^,\s{}]+/)) { st.key = false; return 'link'; }
    if (st.depth === 1 && s.match(/^[\w-]+(?=\s*=)/)) return 'option';
    if (s.match(/^"[^"]*"/) || s.match(/^\d+/)) return 'raw';
    s.next(); s.eatWhile(/[^{}",\\\s]/); return st.depth > 1 ? 'raw' : null;
  },
  languageData: { commentTokens: { line: '%' } },
  tokenTable: { keyword: t.keyword, link: t.link, option: t.attributeName, raw: t.string, brace: t.brace, comment: t.comment },
});
const markdown = StreamLanguage.define({
  name: 'markdown', startState: () => ({ code: false }),
  token(s, st) {
    if (s.sol() && s.match(/^\s*```.*/)) { st.code = !st.code; return 'raw'; } if (st.code) { s.skipToEnd(); return 'raw'; }
    if (s.sol() && s.match(/^#{1,6}\s.*/)) return 'title'; if (s.sol() && s.match(/^\s*([-*+]|\d+\.)\s/)) return 'keyword'; if (s.sol() && s.match(/^>\s?/)) return 'comment';
    if (s.match(/^`[^`]*`/)) return 'raw'; if (s.match(/^!?\[[^\]]*\]\([^)]*\)/)) return 'link'; if (s.match(/^(\*\*|__).+?\1/)) return 'part'; s.next(); return null;
  },
  tokenTable: { raw: t.string, title: t.heading, part: t.heading1, keyword: t.keyword, comment: t.comment, link: t.link },
});

const colours = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--tex-key)' }, { tag: t.function(t.variableName), color: 'var(--tex-cmd)' }, { tag: t.special(t.variableName), color: 'var(--tex-mathcmd)' }, { tag: t.number, color: 'var(--tex-math)' }, { tag: t.typeName, color: 'var(--tex-env)', fontWeight: '600' },
  { tag: t.heading1, color: 'var(--tex-part)', fontWeight: '700' }, { tag: t.heading, color: 'var(--tex-part)', fontWeight: '700' }, { tag: t.link, color: 'var(--tex-link)' }, { tag: t.attributeName, color: 'var(--tex-option)' }, { tag: t.special(t.comment), color: 'var(--tex-todo)', fontWeight: '700' }, { tag: t.comment, color: 'var(--tex-comment)', fontStyle: 'italic' },
  { tag: t.meta, color: 'var(--tex-magic)', fontWeight: '600' }, { tag: t.string, color: 'var(--tex-raw)' }, { tag: t.processingInstruction, color: 'var(--tex-dollar)', fontWeight: '700' }, { tag: t.brace, color: 'var(--tex-brace)' }, { tag: t.operator, color: 'var(--tex-dollar)' }, { tag: t.escape, color: 'var(--tex-cmd)' }, { tag: t.unit, color: 'var(--tex-option)' },
]);
const LEVEL = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 };
/** Environments and headings fold away. */
const folds = foldService.of((state, from, to) => {
  const line = state.doc.sliceString(from, to); const env = /\\begin\s*\{([^}]+)\}/.exec(line);
  if (env) {
    const open = `\\begin{${env[1]}}`; const shut = `\\end{${env[1]}}`; let depth = 0;
    for (let n = state.doc.lineAt(from).number; n <= state.doc.lines; n += 1) { const l = state.doc.line(n); depth += l.text.split(open).length - l.text.split(shut).length; if (depth <= 0) return n > state.doc.lineAt(from).number + 1 ? { from: to, to: state.doc.line(n - 1).to } : null; }
    return null;
  }
  const head = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/.exec(line);
  if (!head) return null;
  let last = 0;
  for (let n = state.doc.lineAt(from).number + 1; n <= state.doc.lines; n += 1) { const l = state.doc.line(n); const h = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|end\{document|appendix|bibliography)/.exec(l.text); if (h && (LEVEL[h[1]] ?? -1) <= LEVEL[head[1]]) break; if (l.text.trim()) last = l.to; }
  return last > to ? { from: to, to: last } : null;
});

export const isTex = (path) => /\.(tex|sty|cls|ltx|tikz|def|dtx|ins)$/i.test(path);
export function language(path) {
  const paint = syntaxHighlighting(colours);
  if (isTex(path)) return [latex, paint, folds];
  if (/\.(bib|bbl)$/i.test(path)) return [bibtex, paint];
  if (/\.(md|markdown)$/i.test(path)) return [markdown, paint];
  if (/\.py$/i.test(path)) return [StreamLanguage.define(python), paint];
  if (/\.r$/i.test(path)) return [StreamLanguage.define(r), paint];
  return [];
}
