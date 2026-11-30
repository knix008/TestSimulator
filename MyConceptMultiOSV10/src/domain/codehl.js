// Syntax colouring for code blocks: one tokenizer driven by a small table per language family
// (keywords, comment and string forms). Output is HTML with <span class="hl-…"> around tokens:
// k keyword, s string, c comment, n number, f function name, t type / tag, a attribute, o operator.

const KEYWORDS = {
  c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false NULL nullptr include define',
  cpp: 'alignas alignof and asm auto bool break case catch char class const constexpr const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public return short signed sizeof static static_cast struct switch template this throw true try typedef typename union unsigned using virtual void volatile while override final include define',
  csharp: 'abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach get goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly record ref return sbyte sealed set short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while yield',
  java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new null package private protected public record return short static strictfp super switch synchronized this throw throws transient true false try var void volatile while',
  javascript: 'async await break case catch class const continue debugger default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while with yield',
  typescript: 'abstract any as async await boolean break case catch class const constructor continue declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let module namespace never new null number object of private protected public readonly return set static string super switch symbol this throw true try type typeof undefined unknown var void while with yield',
  python: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield self match case',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil',
  rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  kotlin: 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while by catch constructor finally get import init override private protected public set',
  swift: 'associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as Any catch false is nil super self Self throw throws true try',
  php: 'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include instanceof interface isset list namespace new null or print private protected public require return static switch throw trait true false try unset use var while yield',
  ruby: 'alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require',
  sql: 'add all alter and any as asc between by case check column constraint create database default delete desc distinct drop else end exists foreign from full group having in index inner insert into is join key left like limit not null on or order outer primary references right select set table then top truncate union unique update values view where with count sum avg min max int integer varchar text date timestamp boolean',
  bash: 'if then else elif fi for while do done case esac in function return local export echo exit read source alias unset shift true false',
  powershell: 'begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while',
  lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
  scala: 'abstract case catch class def do else extends false final finally for forSome if implicit import lazy match new null object override package private protected return sealed super this throw trait try true type val var while with yield',
  r: 'if else repeat while function for next break TRUE FALSE NULL Inf NaN NA in',
};

const FAMILY = {
  c: { kw: 'c', line: '//', block: ['/*', '*/'] }, cpp: { kw: 'cpp', line: '//', block: ['/*', '*/'] }, csharp: { kw: 'csharp', line: '//', block: ['/*', '*/'] },
  java: { kw: 'java', line: '//', block: ['/*', '*/'] }, javascript: { kw: 'javascript', line: '//', block: ['/*', '*/'], backtick: true },
  typescript: { kw: 'typescript', line: '//', block: ['/*', '*/'], backtick: true }, go: { kw: 'go', line: '//', block: ['/*', '*/'], backtick: true },
  rust: { kw: 'rust', line: '//', block: ['/*', '*/'] }, kotlin: { kw: 'kotlin', line: '//', block: ['/*', '*/'] }, swift: { kw: 'swift', line: '//', block: ['/*', '*/'] },
  scala: { kw: 'scala', line: '//', block: ['/*', '*/'] }, php: { kw: 'php', line: '//', block: ['/*', '*/'], hash: true },
  python: { kw: 'python', hash: true, triple: true }, ruby: { kw: 'ruby', hash: true }, r: { kw: 'r', hash: true },
  bash: { kw: 'bash', hash: true }, shell: { kw: 'bash', hash: true }, powershell: { kw: 'powershell', hash: true, block: ['<#', '#>'] },
  sql: { kw: 'sql', line: '--', block: ['/*', '*/'], nocase: true }, lua: { kw: 'lua', line: '--', block: ['--[[', ']]'] },
  yaml: { hash: true, yaml: true }, toml: { hash: true, yaml: true }, json: { json: true }, css: { css: true, block: ['/*', '*/'] },
  html: { markup: true }, xml: { markup: true }, markdown: { markdown: true }, diff: { diff: true }, latex: { latex: true },
};

const esc = (text) => String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const span = (cls, text) => `<span class="hl-${cls}">${esc(text)}</span>`;
const sets = new Map();
const keywordSet = (name, nocase) => {
  const key = `${name}:${nocase}`;
  if (!sets.has(key)) sets.set(key, new Set((KEYWORDS[name] ?? '').split(' ').map((w) => (nocase ? w.toLowerCase() : w))));
  return sets.get(key);
};

function markup(code) {
  return esc(code)
    .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="hl-c">$1</span>')
    .replace(/(&lt;\/?)([\w:-]+)([^&]*?)(\/?&gt;)/g, (m, open, tag, attrs, close) => `${open}<span class="hl-t">${tag}</span>${attrs.replace(/([\w:-]+)(=)("[^"]*"|'[^']*')/g, '<span class="hl-a">$1</span>$2<span class="hl-s">$3</span>')}${close}`);
}

function lineBased(code, fn) {
  return code.split('\n').map(fn).join('\n');
}

/** HTML for code in a language (unknown languages: escaped text). */
export function highlightCode(code, language = 'plain') {
  const source = String(code ?? '');
  const family = FAMILY[language];
  if (!family) return esc(source);
  if (family.markup) return markup(source);
  if (family.diff) return lineBased(source, (line) => (/^\+/.test(line) ? span('t', line) : /^-/.test(line) ? span('k', line) : /^@@/.test(line) ? span('f', line) : esc(line)));
  if (family.markdown) return lineBased(source, (line) => (/^#{1,6}\s/.test(line) ? span('k', line) : /^\s*([-*+]|\d+\.)\s/.test(line) ? esc(line).replace(/^(\s*)([-*+]|\d+\.)/, '$1<span class="hl-f">$2</span>') : /^>/.test(line) ? span('c', line) : esc(line).replace(/(`[^`]+`)/g, '<span class="hl-s">$1</span>')));
  if (family.latex) return esc(source).replace(/(%.*)$/gm, '<span class="hl-c">$1</span>').replace(/(\\[a-zA-Z]+)/g, '<span class="hl-k">$1</span>');
  if (family.yaml) return lineBased(source, (line) => {
    const comment = /(^|\s)#.*$/.exec(line);
    const body = comment ? line.slice(0, comment.index + comment[1].length) : line;
    const tail = comment ? span('c', line.slice(comment.index + comment[1].length)) : '';
    const keyed = /^(\s*-?\s*)([\w.\-"' ]+?)(\s*[:=])(.*)$/.exec(body);
    if (!keyed) return esc(body) + tail;
    const value = keyed[4];
    const valueHtml = /^\s*(["']).*\1\s*$/.test(value) ? span('s', value) : /^\s*-?\d[\d.]*\s*$/.test(value) ? span('n', value) : /^\s*(true|false|null|yes|no)\s*$/i.test(value) ? span('k', value) : esc(value);
    return `${esc(keyed[1])}${span('a', keyed[2])}${esc(keyed[3])}${valueHtml}${tail}`;
  });
  if (family.json) return esc(source).replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g, (m, str, colon, word, number) => (str ? (colon ? `<span class="hl-a">${str}</span>${colon}` : `<span class="hl-s">${str}</span>`) : word ? `<span class="hl-k">${word}</span>` : `<span class="hl-n">${number}</span>`));
  if (family.css) {
    return esc(source)
      .replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="hl-c">$1</span>')
      .replace(/([\w-]+)(\s*:)(?![^{]*\{)/g, '<span class="hl-a">$1</span>$2')
      .replace(/(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms)?\b)/g, '<span class="hl-n">$1</span>');
  }
  const words = keywordSet(family.kw, family.nocase);
  let out = '';
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    if (family.block && rest.startsWith(family.block[0])) {
      const end = source.indexOf(family.block[1], i + family.block[0].length);
      const stop = end < 0 ? source.length : end + family.block[1].length;
      out += span('c', source.slice(i, stop));
      i = stop;
      continue;
    }
    if ((family.line && rest.startsWith(family.line)) || (family.hash && rest[0] === '#' && !(family.kw === 'c' || family.kw === 'cpp'))) {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      out += span('c', source.slice(i, stop));
      i = stop;
      continue;
    }
    if ((family.kw === 'c' || family.kw === 'cpp') && rest[0] === '#' && (i === 0 || source[i - 1] === '\n')) {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      out += span('k', source.slice(i, stop));
      i = stop;
      continue;
    }
    if (family.triple && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const quote = rest.slice(0, 3);
      const end = source.indexOf(quote, i + 3);
      const stop = end < 0 ? source.length : end + 3;
      out += span('s', source.slice(i, stop));
      i = stop;
      continue;
    }
    const c = source[i];
    if (c === '"' || c === "'" || (c === '`' && family.backtick)) {
      let j = i + 1;
      while (j < source.length && source[j] !== c && !(source[j] === '\n' && c !== '`')) j += source[j] === '\\' ? 2 : 1;
      out += span('s', source.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    const number = /^(0x[0-9a-fA-F_]+|\d[\d_]*(\.\d+)?([eE][+-]?\d+)?[fFlLuU]*)/.exec(rest);
    if (number && !/[\w$]/.test(source[i - 1] ?? '')) { out += span('n', number[0]); i += number[0].length; continue; }
    const word = /^[A-Za-z_$][\w$]*/.exec(rest);
    if (word) {
      const w = word[0];
      const after = source.slice(i + w.length);
      if (words.has(family.nocase ? w.toLowerCase() : w)) out += span('k', w);
      else if (/^\s*\(/.test(after)) out += span('f', w);
      else if (/^[A-Z][a-z]/.test(w) && family.kw !== 'sql') out += span('t', w);
      else out += esc(w);
      i += w.length;
      continue;
    }
    out += esc(c);
    i++;
  }
  return out;
}

/** The likely language of a piece of code (the "Auto" language of code blocks). */
export function detectLanguage(code) {
  const s = String(code ?? '');
  const t = s.trim();
  if (!t) return 'plain';
  const tests = [
    ['json', () => /^[[{]/.test(t) && (() => { try { JSON.parse(t); return true; } catch { return false; } })()],
    ['html', () => /^<!doctype html|^<(html|div|body|head|p|span|section|ul|table)[\s>]/i.test(t)],
    ['xml', () => /^<\?xml|^<[\w:-]+(\s[^>]*)?>[\s\S]*<\/[\w:-]+>$/.test(t)],
    ['diff', () => /^(diff --git|@@ |--- a\/|\+\+\+ b\/)/m.test(t)],
    ['python', () => /^\s*(def |class \w+(\(.*\))?:|import \w+|from \w+ import|if __name__|print\()/m.test(s) && !/[;{]\s*$/m.test(s)],
    ['rust', () => /\bfn \w+\s*\(|\blet mut\b|\bimpl\b|::\w+|println!\(/.test(s)],
    ['go', () => /^package \w+|\bfunc \w+\s*\(|:= /m.test(s)],
    ['java', () => /\bpublic (static )?(class|void|int|String)\b|System\.out\.print/.test(s)],
    ['csharp', () => /\busing System\b|\bnamespace \w+|Console\.Write/.test(s)],
    ['cpp', () => /#include\s*<|std::|\bcout\s*<</.test(s)],
    ['c', () => /#include\s*[<"]|\bint main\s*\(/.test(s)],
    ['php', () => /^<\?php/.test(t)],
    ['sql', () => /^\s*(select|insert into|update \w+ set|delete from|create table|alter table|with \w+ as)\b/im.test(s)],
    ['bash', () => /^#!\/bin\/(ba)?sh|^\s*(echo|export|cd|sudo|apt|npm|git|ls|chmod) /m.test(s)],
    ['powershell', () => /\$\w+\s*=|Get-\w+|Write-Host|\|\s*Where-Object/.test(s) && /-\w+/.test(s)],
    ['typescript', () => /:\s*(string|number|boolean|any)\b|interface \w+\s*{|<\w+>\(/.test(s) && /(const|let|function|=>)/.test(s)],
    ['javascript', () => /\b(const|let|var|function)\b|=>|console\.log|require\(|import .* from/.test(s)],
    ['css', () => /^[\w.#:\-\s,>*[\]="']+\{[^}]*:[^}]*\}/m.test(s)],
    ['yaml', () => /^[\w-]+:\s*(\S.*)?$/m.test(s) && !/[{};]/.test(s)],
    ['markdown', () => /^(#{1,6} |[-*] |\d+\. |> )/m.test(s)],
  ];
  for (const [language, test] of tests) if (FAMILY[language] && test()) return language;
  return 'plain';
}
