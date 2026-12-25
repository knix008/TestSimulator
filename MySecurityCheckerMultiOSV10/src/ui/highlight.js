// Colours for code, line by line: lineOf(text, state) → { html, state }. `state` is what is still open at
// the end of a line (a comment, a long string); '' for nothing. Simple on purpose: words, strings, numbers,
// comments. What it does not know stays plain.
import { escapeHtml as e } from './dom.js';

const words = (t) => new Set(t.split(' '));
const COMMON = 'if else for while do switch case default break continue return try catch finally throw new this super class extends import export from const let var function static public private protected void int long float double char bool boolean string true false null in of is as';
const C = { line: ['//'], block: [['/*', '*/']], quotes: '"\'`', words: words(`${COMMON} async await yield typeof instanceof delete undefined interface enum implements abstract final package struct union typedef sizeof unsigned signed goto extern using namespace template virtual override fn pub mut impl trait use mod match loop where self crate dyn unsafe func go defer chan map range type select fallthrough nil val fun when object companion data sealed foreach echo require include`) };
const HASH = { line: ['#'], block: [], quotes: '"\'', words: words('true false null yes no on off FROM RUN CMD COPY ADD ENV ARG EXPOSE USER WORKDIR ENTRYPOINT LABEL VOLUME HEALTHCHECK AS if then else elif fi for do done while case esac in function return export local set unset echo exit source resource variable module provider output server location listen root') };
const LANGUAGES = {
  c: C,
  python: { line: ['#'], block: [['"""', '"""', 'str'], ["'''", "'''", 'str']], quotes: '"\'', words: words('and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self') },
  ruby: { line: ['#'], block: [['=begin', '=end']], quotes: '"\'`', words: words('begin end def class module if elsif else unless case when while until for in do then return yield require include extend self nil true false and or not rescue ensure raise puts') },
  hash: HASH,
  sql: { line: ['--'], block: [['/*', '*/']], quotes: '"\'', any: true, words: words('select insert update delete from where and or not null into values set create table drop alter grant revoke to on join left right inner outer order by group having limit as in is like exists primary key foreign references index view begin commit rollback') },
  markup: { line: [], block: [['<!--', '-->']], quotes: '"\'', words: words('') },
  ini: { line: [';', '#'], block: [], quotes: '"', words: words('true false yes no on off') },
  plain: null,
};
const ENDINGS = { py: 'python', pyw: 'python', rb: 'ruby', sql: 'sql', html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', jsp: 'markup', csproj: 'markup', config: 'markup', plist: 'markup', ini: 'ini', cfg: 'ini', conf: 'hash', properties: 'ini', toml: 'hash', yml: 'hash', yaml: 'hash', sh: 'hash', bash: 'hash', ps1: 'hash', env: 'hash', tf: 'hash', txt: 'hash', gemfile: 'ruby', dockerfile: 'hash', makefile: 'hash', md: 'plain', csv: 'plain', log: 'plain' };
const OTHERS = words('js mjs cjs ts tsx jsx java kt kts c h cc cpp hpp cs go rs php swift scala dart json css scss less gradle groovy lock');

/** The language of a file by its name; null: none. */
export function languageOf(file) {
  const name = String(file).split('/').pop().toLowerCase();
  const end = name.startsWith('.env') ? 'env' : name.split('.')[0] === 'dockerfile' ? 'dockerfile' : name.includes('.') ? name.split('.').pop() : name;
  return LANGUAGES[ENDINGS[end] ?? (OTHERS.has(end) ? 'c' : 'plain')];
}

const span = (kind, t) => `<span class="hl-${kind}">${e(t)}</span>`;
const TOKEN = /[\p{L}_$][\p{L}\p{N}_$]*|\d[\w.]*|\s+|[^\s]/gu;

export function lineOf(text, language, state = '') {
  // Minified code: one line of a megabyte is shown plain.
  if (!language || text.length > 3000) return { html: e(text), state: '' };
  let html = ''; let i = 0; let open = state;
  while (i < text.length || open) {
    if (open) {
      const [, close, kind = 'com'] = language.block.find((b) => b[0] === open) ?? [];
      const at = close ? text.indexOf(close, i) : -1;
      if (at < 0) return { html: html + (i < text.length ? span(kind, text.slice(i)) : ''), state: open };
      html += span(kind, text.slice(i, at + close.length)); i = at + close.length; open = '';
      continue;
    }
    const rest = text.slice(i);
    const block = language.block.find((b) => rest.startsWith(b[0]));
    if (block) { html += span(block[2] ?? 'com', block[0]); i += block[0].length; open = block[0]; if (i >= text.length) return { html, state: open }; continue; }
    if (language.line.some((l) => rest.startsWith(l))) { html += span('com', rest); break; }
    const c = text[i];
    if (language.quotes.includes(c)) {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      html += span('str', text.slice(i, j + 1)); i = Math.min(text.length, j + 1);
      continue;
    }
    TOKEN.lastIndex = i;
    const t = TOKEN.exec(text)?.[0] ?? c;
    html += language.words.has(language.any ? t.toLowerCase() : t) ? span('key', t) : /^\d/.test(t) ? span('num', t) : e(t);
    i += t.length;
  }
  return { html, state: '' };
}
