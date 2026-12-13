// Syntax colouring of code blocks: one small tokenizer that knows each language's keywords, comment
// and string forms. Output: HTML with <span class="tok-…"> (colours in styles: --code-*).
import { escapeHtml } from './markdown.js';

const words = (s) => new Set(s.split(/\s+/).filter(Boolean));
const C_LIKE = { line: '//', block: ['/*', '*/'], strings: ['"', "'"] };
const LANGS = {
  js: { ...C_LIKE, strings: ['"', "'", '`'], keywords: words('async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield'), literals: words('true false null undefined NaN Infinity'), types: words('Array Object String Number Boolean Map Set Promise Date RegExp Error JSON Math console window document') },
  ts: { ...C_LIKE, strings: ['"', "'", '`'], keywords: words('abstract as async await break case catch class const continue declare default delete do else enum export extends finally for from function get if implements import in instanceof interface is keyof let namespace new of private protected public readonly return set static super switch this throw try type typeof var void while yield'), literals: words('true false null undefined'), types: words('string number boolean any unknown never void object Array Promise Record Partial Map Set') },
  python: { line: '#', block: null, strings: ['"""', "'''", '"', "'"], keywords: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'), literals: words('True False None self'), types: words('int float str bool list dict set tuple bytes object range len print type') },
  rust: { ...C_LIKE, strings: ['"'], keywords: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'), literals: words('true false None Some Ok Err'), types: words('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Rc Arc HashMap') },
  java: { ...C_LIKE, keywords: words('abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try void volatile while var record'), literals: words('true false null'), types: words('int long short byte char float double boolean String Integer Long Object List Map Set') },
  c: { ...C_LIKE, keywords: words('auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while class namespace template typename public private protected virtual override using new delete this throw try catch operator friend constexpr nullptr noexcept'), literals: words('true false NULL nullptr'), types: words('int long short char float double void bool unsigned signed size_t uint8_t uint16_t uint32_t uint64_t int32_t int64_t std string vector auto'), preprocessor: true },
  cs: { ...C_LIKE, keywords: words('abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual void volatile while record get set init'), literals: words('true false null'), types: words('int long short byte char float double decimal bool string object List Dictionary Task') },
  go: { ...C_LIKE, strings: ['"', '`', "'"], keywords: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'), literals: words('true false nil iota'), types: words('int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 string bool byte rune error any') },
  kotlin: { ...C_LIKE, strings: ['"""', '"', "'"], keywords: words('as break class continue do else for fun if in interface is null object package return super this throw try typealias val var when while by catch constructor data enum finally import init internal open override private protected public sealed suspend'), literals: words('true false null'), types: words('Int Long String Boolean Double Float List Map Unit Any') },
  swift: { ...C_LIKE, keywords: words('class deinit enum extension func import init let protocol struct subscript typealias var break case continue default do else fallthrough for guard if in repeat return switch where while as catch is rethrows throw throws try self Self super'), literals: words('true false nil'), types: words('Int String Bool Double Float Array Dictionary') },
  php: { ...C_LIKE, line: '//', strings: ['"', "'"], keywords: words('abstract and array as break case catch class clone const continue declare default do echo else elseif empty extends final finally for foreach function global if implements include interface isset list namespace new or print private protected public require return static switch throw trait try unset use var while yield'), literals: words('true false null') },
  ruby: { line: '#', block: null, strings: ['"', "'"], keywords: words('alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require attr_accessor'), literals: words('true false nil') },
  sh: { line: '#', block: null, strings: ['"', "'"], keywords: words('if then else elif fi case esac for while until do done in function return exit export local readonly declare echo cd source set unset'), literals: words('true false'), variables: true },
  powershell: { line: '#', block: ['<#', '#>'], strings: ['"', "'"], keywords: words('begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until while'), literals: words('$true $false $null'), variables: true },
  sql: { line: '--', block: ['/*', '*/'], strings: ["'", '"'], ci: true, keywords: words('select from where and or not insert into values update set delete create table drop alter add primary key foreign references index view join left right inner outer full on group by order having limit offset as distinct union all case when then else end is null like in between exists default constraint unique check returning with'), literals: words('true false null'), types: words('int integer bigint smallint text varchar char date datetime timestamp boolean real float double decimal numeric blob serial') },
  css: { line: null, block: ['/*', '*/'], strings: ['"', "'"], css: true },
  json: { line: null, block: null, strings: ['"'], literals: words('true false null') },
  yaml: { line: '#', block: null, strings: ['"', "'"], yaml: true, literals: words('true false null yes no') },
  html: { markup: true },
  markdown: { md: true },
  diff: { diff: true },
};
const ALIASES = { javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', node: 'js', typescript: 'ts', tsx: 'ts', py: 'python', python3: 'python', rs: 'rust', cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', cc: 'c', csharp: 'cs', 'c#': 'cs', golang: 'go',
  kt: 'kotlin', kts: 'kotlin', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', ps: 'powershell', ps1: 'powershell', pwsh: 'powershell', xml: 'html', svg: 'html', vue: 'html', md: 'markdown', yml: 'yaml', scss: 'css', less: 'css', rb: 'ruby', patch: 'diff', jsonc: 'json', json5: 'json' };

export const languageOf = (lang) => { const key = String(lang ?? '').toLowerCase(); return LANGS[key] ? key : ALIASES[key] ?? null; };
const span = (cls, text) => `<span class="tok-${cls}">${escapeHtml(text)}</span>`;

function markup(code) {
  return code.replace(/(<!--[\s\S]*?-->)|(<\/?)([\w:-]+)((?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?>)|([^<]+)|(<)/g, (m, comment, open, name, attrs, close, text, lt) => {
    if (comment) return span('com', comment);
    if (text != null || lt) return escapeHtml(m);
    const a = attrs.replace(/([\w:-]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s>]+)?/g, (_, k, eq, v) => `${span('attr', k)}${eq ? escapeHtml(eq) : ''}${v ? span('str', v) : ''}`);
    return `${span('punct', open)}${span('tag', name)}${a}${span('punct', close)}`;
  });
}

function lines(code, fn) {
  return code.split('\n').map(fn).join('\n');
}

/** Code → highlighted HTML (unknown languages: escaped text). */
export function highlightCode(code, lang) {
  const id = languageOf(lang);
  const def = id && LANGS[id];
  const src = String(code ?? '');
  if (!def) return escapeHtml(src);
  if (def.markup) return markup(src);
  if (def.diff) return lines(src, (l) => (/^\+/.test(l) ? span('add', l) : /^-/.test(l) ? span('del', l) : /^@@/.test(l) ? span('kw', l) : escapeHtml(l)));
  if (def.md) return lines(src, (l) => (/^#{1,6}\s/.test(l) ? span('kw', l) : /^\s*([-*+]|\d+\.)\s/.test(l) ? span('op', l) : escapeHtml(l)));
  let out = '';
  let i = 0;
  const n = src.length;
  const isWordStart = (c) => /[\p{L}_$@]/u.test(c);
  while (i < n) {
    const rest = src.slice(i);
    // Comments.
    if (def.line && rest.startsWith(def.line) && !(def.line === '#' && def.css)) { const end = src.indexOf('\n', i); const stop = end < 0 ? n : end; out += span('com', src.slice(i, stop)); i = stop; continue; }
    if (def.block && rest.startsWith(def.block[0])) { const end = src.indexOf(def.block[1], i + def.block[0].length); const stop = end < 0 ? n : end + def.block[1].length; out += span('com', src.slice(i, stop)); i = stop; continue; }
    if (def.preprocessor && /^#\s*\w+/.test(rest) && (i === 0 || src[i - 1] === '\n')) { const end = src.indexOf('\n', i); const stop = end < 0 ? n : end; out += span('meta', src.slice(i, stop)); i = stop; continue; }
    // Strings.
    const quote = (def.strings ?? []).find((q) => rest.startsWith(q));
    if (quote) {
      let j = i + quote.length;
      while (j < n && !src.startsWith(quote, j)) { if (src[j] === '\\') j++; if (quote.length === 1 && src[j] === '\n' && quote !== '`') break; j++; }
      j = Math.min(n, j + quote.length);
      const text = src.slice(i, j);
      // JSON / YAML keys.
      const isKey = (def === LANGS.json) && /^\s*:/.test(src.slice(j));
      out += span(isKey ? 'attr' : 'str', text);
      i = j;
      continue;
    }
    // YAML keys.
    if (def.yaml && (i === 0 || src[i - 1] === '\n')) {
      const m = /^(\s*-?\s*)([\w .-]+)(:)(?=\s|$)/.exec(rest);
      if (m) { out += escapeHtml(m[1]) + span('attr', m[2]) + span('punct', m[3]); i += m[0].length; continue; }
    }
    // CSS: selectors and properties.
    if (def.css) {
      const prop = /^([\w-]+)(\s*:)(?!:)/.exec(rest);
      if (prop && /[{;\s]\s*$/.test(src.slice(Math.max(0, i - 40), i) || '{')) { out += span('attr', prop[1]) + escapeHtml(prop[2]); i += prop[0].length; continue; }
      const num = /^-?\d*\.?\d+(px|em|rem|%|vh|vw|s|ms|deg|fr)?/.exec(rest);
      if (num && !/[\w-]/.test(src[i - 1] ?? '')) { out += span('num', num[0]); i += num[0].length; continue; }
      const hex = /^#[0-9a-fA-F]{3,8}\b/.exec(rest);
      if (hex) { out += span('num', hex[0]); i += hex[0].length; continue; }
      out += escapeHtml(src[i]);
      i++;
      continue;
    }
    // Numbers.
    const num = /^(0x[0-9a-fA-F_]+|0b[01_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?)[a-zA-Z]*/.exec(rest);
    if (num && !/[\p{L}\p{N}_]/u.test(src[i - 1] ?? '')) { out += span('num', num[0]); i += num[0].length; continue; }
    // Variables ($x).
    if (def.variables && /^\$[\w{]/.test(rest)) { const m = /^\$\{?[\w:]+\}?/.exec(rest); out += span('var', m[0]); i += m[0].length; continue; }
    // Words.
    if (isWordStart(src[i])) {
      const m = /^[\p{L}\p{N}_$@]+/u.exec(rest);
      const word = m[0];
      const key = def.ci ? word.toLowerCase() : word;
      let cls = null;
      if (def.keywords?.has(key)) cls = 'kw';
      else if (def.literals?.has(key)) cls = 'lit';
      else if (def.types?.has(key) || (/^[A-Z][a-z]/.test(word) && id !== 'sql')) cls = 'type';
      else if (/^\s*\(/.test(src.slice(i + word.length))) cls = 'fn';
      out += cls ? span(cls, word) : escapeHtml(word);
      i += word.length;
      continue;
    }
    if (/[+\-*/%=<>!&|^~?:]/.test(src[i])) { const m = /^[+\-*/%=<>!&|^~?:]+/.exec(rest); out += span('op', m[0]); i += m[0].length; continue; }
    out += escapeHtml(src[i]);
    i++;
  }
  return out;
}

export const CODE_LANGUAGES = Object.keys(LANGS);
