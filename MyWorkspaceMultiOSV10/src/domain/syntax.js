// Colours for code blocks: a small tokenizer per language family, giving spans with classes
//   hl-c comment · hl-s string · hl-n number · hl-k keyword · hl-l literal (true, null…) · hl-t type or tag
//   hl-f function name · hl-a attribute or property · hl-p preprocessor or decorator · hl-v variable
//   hl-add / hl-del added and removed lines (diff)
// highlight(code, lang) returns escaped HTML; an unknown language comes back escaped and plain.

const words = (text) => new Set(text.split(/\s+/).filter(Boolean));

const C_LIKE_LITERALS = 'true false null undefined NaN Infinity this super self nil None True False';

/** Each language: line and block comments, string quotes, keywords, literals, types, and extras. */
const LANGS = {
  javascript: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'],
    keywords: words('async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static switch throw try typeof var void while with yield as'),
    literals: words(C_LIKE_LITERALS), types: words('Array Object String Number Boolean Promise Map Set Date RegExp Error JSON Math Symbol BigInt console window document'),
    regex: true, decorator: true,
  },
  typescript: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'],
    keywords: words('abstract as async await break case catch class const continue declare default delete do else enum export extends finally for from function get if implements import in infer instanceof interface is keyof let module namespace new of private protected public readonly return set static switch throw try type typeof var void while yield satisfies'),
    literals: words(C_LIKE_LITERALS), types: words('string number boolean any unknown never void object symbol bigint Array Record Partial Promise Map Set Date Readonly'),
    regex: true, decorator: true,
  },
  python: {
    line: ['#'], block: [], quotes: ['"""', "'''", '"', "'"],
    keywords: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'),
    literals: words('True False None self cls'), types: words('int float str bool list dict set tuple bytes object type range len print open isinstance super Exception'),
    decorator: true,
  },
  java: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try var void volatile while record sealed permits yield'),
    literals: words('true false null'), types: words('int long short byte char float double boolean String Object Integer Long List Map Set ArrayList HashMap Optional'),
    decorator: true,
  },
  c: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while'),
    literals: words('NULL true false'), types: words('int long short char float double void signed unsigned bool size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t FILE'),
    preprocessor: true,
  },
  cpp: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('alignas alignof auto break case catch class const constexpr const_cast continue decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept operator private protected public register reinterpret_cast return sizeof static static_assert static_cast struct switch template this throw try typedef typeid typename union using virtual volatile while override final co_await co_return'),
    literals: words('true false nullptr NULL'), types: words('int long short char float double void signed unsigned bool size_t auto std string vector map set unique_ptr shared_ptr'),
    preprocessor: true,
  },
  csharp: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly record ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using var virtual void volatile while yield get set init when where'),
    literals: words('true false null'), types: words('int long short byte char float double decimal bool string object dynamic List Dictionary Task IEnumerable'),
    preprocessor: true, decorator: false,
  },
  go: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'],
    keywords: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
    literals: words('true false nil iota'), types: words('int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 string bool byte rune error any make new len cap append'),
  },
  rust: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"'],
    keywords: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'),
    literals: words('true false None Some Ok Err'), types: words('i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box HashMap'),
    attribute: true,
  },
  kotlin: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while by catch constructor data enum finally get import init internal lateinit open override private protected public sealed set suspend companion'),
    literals: words('true false null'), types: words('Int Long Short Byte Double Float Boolean String Char Unit Any List Map Set'), decorator: true,
  },
  swift: {
    line: ['//'], block: [['/*', '*/']], quotes: ['"'],
    keywords: words('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch is rethrows throw throws try async await some any'),
    literals: words('true false nil self Self super'), types: words('Int Double Float String Bool Character Array Dictionary Set Optional Void'), decorator: true,
  },
  php: {
    line: ['//', '#'], block: [['/*', '*/']], quotes: ['"', "'"],
    keywords: words('abstract and as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include instanceof insteadof interface isset list match namespace new or print private protected public require return static switch throw trait try unset use var while yield'),
    literals: words('true false null TRUE FALSE NULL'), types: words('int float string bool array object mixed void'), variables: '$',
  },
  ruby: {
    line: ['#'], block: [['=begin', '=end']], quotes: ['"', "'"],
    keywords: words('alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require attr_accessor attr_reader puts'),
    literals: words('true false nil'), types: words('Array Hash String Integer Float Symbol'), variables: '@',
  },
  sql: {
    line: ['--'], block: [['/*', '*/']], quotes: ["'", '"'], caseless: true,
    keywords: words('select from where and or not insert into values update set delete create table alter drop index view join inner left right full outer on group by order having limit offset as distinct union all exists in between like is case when then else end primary key foreign references default unique check constraint begin commit rollback transaction with returning asc desc'),
    literals: words('null true false'), types: words('int integer bigint smallint text varchar char date timestamp boolean real float double numeric decimal blob serial uuid json jsonb count sum avg min max coalesce'),
  },
  shell: {
    line: ['#'], block: [], quotes: ['"', "'"],
    keywords: words('if then else elif fi for while until do done case esac in function return local export source alias unset set shift exit break continue echo cd ls sudo'),
    literals: words('true false'), types: words(''), variables: '$',
  },
  powershell: {
    line: ['#'], block: [['<#', '#>']], quotes: ['"', "'"], caseless: true,
    keywords: words('begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using var while'),
    literals: words('$true $false $null'), types: words('write-host write-output get-childitem set-location get-content set-content new-item remove-item'), variables: '$',
  },
  yaml: { line: ['#'], block: [], quotes: ['"', "'"], keywords: words(''), literals: words('true false null yes no on off ~'), types: words(''), yamlKeys: true },
  json: { line: [], block: [], quotes: ['"'], keywords: words(''), literals: words('true false null'), types: words(''), jsonKeys: true },
  css: { css: true },
  html: { markup: true },
  diff: { diff: true },
};

const ALIASES = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  ts: 'typescript', tsx: 'typescript', py: 'python', python3: 'python', rb: 'ruby', rs: 'rust', kt: 'kotlin', kts: 'kotlin',
  'c++': 'cpp', cc: 'cpp', hpp: 'cpp', h: 'c', cs: 'csharp', 'c#': 'csharp', golang: 'go', sh: 'shell', bash: 'shell', zsh: 'shell', console: 'shell',
  ps1: 'powershell', pwsh: 'powershell', yml: 'yaml', xml: 'html', svg: 'html', htm: 'html', vue: 'html', scss: 'css', less: 'css', patch: 'diff', jsonc: 'json',
};

/** The languages offered in the editor's list (id and name), the plain-text one first. */
export const CODE_LANGUAGES = [
  ['', 'Plain text'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'], ['python', 'Python'], ['java', 'Java'], ['c', 'C'], ['cpp', 'C++'],
  ['csharp', 'C#'], ['go', 'Go'], ['rust', 'Rust'], ['kotlin', 'Kotlin'], ['swift', 'Swift'], ['php', 'PHP'], ['ruby', 'Ruby'], ['sql', 'SQL'],
  ['shell', 'Shell'], ['powershell', 'PowerShell'], ['html', 'HTML / XML'], ['css', 'CSS'], ['json', 'JSON'], ['yaml', 'YAML'], ['diff', 'Diff'],
];

/** "JS" → "javascript"; a language this file does not know → ''. */
export function languageOf(name) {
  const key = String(name || '').trim().toLowerCase();
  if (LANGS[key]) return key;
  return ALIASES[key] || '';
}

function esc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const span = (kind, text) => (text ? `<span class="hl-${kind}">${esc(text)}</span>` : '');

/** Code → HTML with coloured spans. */
export function highlight(code, lang) {
  const text = String(code ?? '');
  const id = languageOf(lang);
  const def = LANGS[id];
  if (!def) return esc(text);
  if (def.markup) return markup(text);
  if (def.css) return css(text);
  if (def.diff) return text.split('\n').map((line) => (/^\+(?!\+\+)/.test(line) ? span('add', line) : /^-(?!--)/.test(line) ? span('del', line) : /^(@@|diff |index |\+\+\+|---)/.test(line) ? span('p', line) : esc(line))).join('\n');
  return generic(text, def);
}

function generic(text, def) {
  let out = '';
  let at = 0;
  const startsWith = (token) => text.startsWith(token, at);
  const lineStart = () => at === 0 || text[at - 1] === '\n' || /^\s*$/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));
  while (at < text.length) {
    const ch = text[at];
    // Comments.
    const lineMark = def.line.find(startsWith);
    if (lineMark && !(lineMark === '#' && def.variables === '$' && text[at - 1] === '$')) {
      const end = text.indexOf('\n', at);
      const stop = end < 0 ? text.length : end;
      out += span('c', text.slice(at, stop));
      at = stop;
      continue;
    }
    const block = def.block.find(([open]) => startsWith(open));
    if (block) {
      const end = text.indexOf(block[1], at + block[0].length);
      const stop = end < 0 ? text.length : end + block[1].length;
      out += span('c', text.slice(at, stop));
      at = stop;
      continue;
    }
    // Preprocessor lines (#include…), decorators (@name) and attributes (#[derive]).
    if (def.preprocessor && ch === '#' && lineStart()) {
      const end = text.indexOf('\n', at);
      const stop = end < 0 ? text.length : end;
      out += span('p', text.slice(at, stop));
      at = stop;
      continue;
    }
    if (def.attribute && startsWith('#[')) {
      const end = text.indexOf(']', at);
      const stop = end < 0 ? text.length : end + 1;
      out += span('p', text.slice(at, stop));
      at = stop;
      continue;
    }
    if (def.decorator && ch === '@' && /[A-Za-z_]/.test(text[at + 1] || '')) {
      const word = /^@[\w.]+/.exec(text.slice(at))[0];
      out += span('p', word);
      at += word.length;
      continue;
    }
    // Strings.
    const quote = def.quotes.find(startsWith);
    if (quote) {
      let end = at + quote.length;
      while (end < text.length) {
        if (text[end] === '\\') { end += 2; continue; }
        if (text.startsWith(quote, end)) { end += quote.length; break; }
        if (quote.length === 1 && quote !== '`' && text[end] === '\n') break;
        end += 1;
      }
      const value = text.slice(at, Math.min(end, text.length));
      // A JSON key or a YAML key is a property, not a string.
      const after = text.slice(end).match(/^\s*:/);
      out += span(def.jsonKeys && after ? 'a' : 's', value);
      at = Math.min(end, text.length);
      continue;
    }
    // A regular expression literal after an operator or at the start (JavaScript).
    const before = text.slice(Math.max(0, at - 20), at);
    if (def.regex && ch === '/' && (!/[\w)\]$]\s*$/.test(before) || /\b(return|typeof|case|in|of|yield|await)\s*$/.test(before))) {
      const match = /^\/(?![*/])(?:\\.|\[(?:\\.|[^\]\n])*\]|[^/\\\n])+\/[dgimsuyv]*/.exec(text.slice(at));
      if (match) { out += span('s', match[0]); at += match[0].length; continue; }
    }
    // Numbers.
    const number = /^(?:0x[\da-f_]+|0b[01_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[a-z]*/i.exec(text.slice(at));
    if (number && !/[\w$]/.test(text[at - 1] || '')) {
      out += span('n', number[0]);
      at += number[0].length;
      continue;
    }
    // Variables ($name, @name).
    if (def.variables && ch === def.variables && /[\w{(]/.test(text[at + 1] || '')) {
      const word = /^[$@][\w{}():]+|^[$@]\{[^}]*\}/.exec(text.slice(at))[0];
      const lower = word.toLowerCase();
      out += span(def.literals.has(lower) ? 'l' : 'v', word);
      at += word.length;
      continue;
    }
    // Words: keywords, literals, types, functions, YAML keys.
    const word = /^[A-Za-z_][\w-]*[?!]?/.exec(text.slice(at));
    if (word) {
      let value = word[0];
      if (!def.caseless && !def.yamlKeys && value.includes('-')) value = value.split('-')[0];
      const key = def.caseless ? value.toLowerCase() : value;
      const next = text.slice(at + value.length);
      if (def.yamlKeys && lineStart() && /^\s*:/.test(next)) out += span('a', value);
      else if (def.keywords.has(key)) out += span('k', value);
      else if (def.literals.has(key)) out += span('l', value);
      else if (def.types.has(key)) out += span('t', value);
      else if (/^\s*\(/.test(next)) out += span('f', value);
      else if (/^[A-Z][a-z]/.test(value) && !def.caseless) out += span('t', value);
      else out += esc(value);
      at += value.length;
      continue;
    }
    out += esc(ch);
    at += 1;
  }
  return out;
}

function markup(text) {
  let out = '';
  let at = 0;
  while (at < text.length) {
    if (text.startsWith('<!--', at)) {
      const end = text.indexOf('-->', at);
      const stop = end < 0 ? text.length : end + 3;
      out += span('c', text.slice(at, stop));
      at = stop;
      continue;
    }
    const tag = /^<\/?[A-Za-z!?][\w:.-]*/.exec(text.slice(at));
    if (tag) {
      out += `${esc(tag[0].slice(0, tag[0][1] === '/' ? 2 : 1))}${span('t', tag[0].slice(tag[0][1] === '/' ? 2 : 1))}`;
      at += tag[0].length;
      // Attributes up to the closing >.
      while (at < text.length && text[at] !== '>') {
        const attr = /^\s+[^\s=>/]+/.exec(text.slice(at));
        if (attr) { const lead = attr[0].match(/^\s+/)[0]; out += esc(lead) + span('a', attr[0].slice(lead.length)); at += attr[0].length; continue; }
        const value = /^=\s*("[^"]*"|'[^']*'|[^\s>]+)/.exec(text.slice(at));
        if (value) { out += `=${span('s', value[0].slice(1))}`; at += value[0].length; continue; }
        out += esc(text[at]);
        at += 1;
      }
      if (text[at] === '>') { out += '&gt;'; at += 1; }
      continue;
    }
    const entity = /^&[#\w]+;/.exec(text.slice(at));
    if (entity) { out += span('l', entity[0]); at += entity[0].length; continue; }
    out += esc(text[at]);
    at += 1;
  }
  return out;
}

function css(text) {
  let out = '';
  let at = 0;
  let depth = 0;
  while (at < text.length) {
    if (text.startsWith('/*', at)) {
      const end = text.indexOf('*/', at + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += span('c', text.slice(at, stop));
      at = stop;
      continue;
    }
    const ch = text[at];
    if (ch === '{') { depth += 1; out += '{'; at += 1; continue; }
    if (ch === '}') { depth = Math.max(0, depth - 1); out += '}'; at += 1; continue; }
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, at + 1);
      const stop = end < 0 ? text.length : end + 1;
      out += span('s', text.slice(at, stop));
      at = stop;
      continue;
    }
    if (depth === 0) {
      // Selectors up to the brace; at-rules stand out.
      const rule = /^@[\w-]+/.exec(text.slice(at));
      if (rule) { out += span('k', rule[0]); at += rule[0].length; continue; }
      const selector = /^[^{}/"']+/.exec(text.slice(at));
      if (selector) { out += span('t', selector[0]); at += selector[0].length; continue; }
    } else {
      const property = /^([\w-]+)(\s*:)/.exec(text.slice(at));
      if (property && /(^|[;{\s])$/.test(text.slice(0, at))) { out += span('a', property[1]) + esc(property[2]); at += property[0].length; continue; }
      const number = /^-?\d*\.?\d+(px|em|rem|%|vh|vw|s|ms|deg|fr|ch)?/.exec(text.slice(at));
      if (number && !/[\w-]/.test(text[at - 1] || '')) { out += span('n', number[0]); at += number[0].length; continue; }
      const color = /^#[\da-f]{3,8}\b/i.exec(text.slice(at));
      if (color) { out += span('n', color[0]); at += color[0].length; continue; }
      const important = /^!important/.exec(text.slice(at));
      if (important) { out += span('k', important[0]); at += important[0].length; continue; }
      const fn = /^([\w-]+)(?=\()/.exec(text.slice(at));
      if (fn) { out += span('f', fn[0]); at += fn[0].length; continue; }
    }
    out += esc(ch);
    at += 1;
  }
  return out;
}
