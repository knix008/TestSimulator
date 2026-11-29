// User-defined languages from UltraEdit wordfiles (.uew): the language line (/L, comments, strings, escape, file
// extensions, Nocase), /Delimiters, keyword groups /C1 … /C8 (words, and `**` prefixes), function strings (UltraEdit
// regular expressions or Perl, also /TGBegin … /TGFindStr groups), indent / brace / fold strings. A definition turns
// into a CodeMirror stream language (highlighting, comments) and a function list (Source Insight's custom languages
// work the same way: keywords, comments and a symbol pattern).
const KEYS = ['Line Comment Num', 'Line Comment Preceding Chars', 'Line Comment Valid Columns', 'Line Comment Alt', 'Line Comment', 'Block Comment On Alt', 'Block Comment Off Alt', 'Block Comment On', 'Block Comment Off', 'Escape Char', 'String Chars', 'File Extensions', 'File Names'];
const FLAGS = ['Nocase', 'Noquote', 'DisableMLS', 'EnableMLS', 'Strings_ML', 'HTML_LANG', 'C_LANG', 'PERL_LANG', 'XML_LANG', 'SQL_LANG', 'JAVA_LANG', 'PYTHON_LANG'];

/** The token style of each keyword group (/C1 … /C8) in the stream language. */
export const GROUP_STYLES = ['keyword', 'builtin', 'operator', 'meta', 'atom', 'typeName', 'definition', 'variableName.special'];

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9가-힣]+/g, '-').replace(/^-|-$/g, '') || 'language';

/** Splits the /L line's options ("Line Comment = // Block Comment On = /* … File Extensions = C H") into a map. */
function lineOptions(rest) {
  const out = {};
  const flags = new Set();
  const keyRe = new RegExp(`(${KEYS.map((k) => k.replace(/ /g, '\\s+')).join('|')})\\s*=\\s*`, 'gi');
  const marks = [];
  let m;
  while ((m = keyRe.exec(rest))) marks.push({ key: KEYS.find((k) => new RegExp(`^${k.replace(/ /g, '\\s+')}$`, 'i').test(m[1])), at: m.index, start: keyRe.lastIndex });
  const head = rest.slice(0, marks[0]?.at ?? rest.length);
  for (const w of head.split(/\s+/)) if (w) flags.add(w);
  for (const [i, mark] of marks.entries()) {
    let value = rest.slice(mark.start, marks[i + 1]?.at ?? rest.length).trim();
    // flags may follow the last value: "File Extensions = C H Nocase"
    if (mark.key !== 'Escape Char' && mark.key !== 'String Chars') {
      const parts = value.split(/\s+/);
      while (parts.length && FLAGS.some((f) => f.toLowerCase() === parts.at(-1).toLowerCase())) flags.add(parts.pop());
      value = parts.join(' ');
    }
    out[mark.key] = value;
  }
  return { options: out, flags };
}

/** Parses a wordfile; returns its languages (old wordfiles hold several /L sections). */
export function parseWordfile(text) {
  const langs = [];
  let cur = null;
  let group = null;
  let tg = null;
  const quoted = (s) => [...String(s).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]);
  for (const raw of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if ((m = /^\/L(\d+)?"([^"]*)"\s*(.*)$/.exec(line))) {
      const { options, flags } = lineOptions(m[3]);
      const blocks = [];
      if (options['Block Comment On']) blocks.push([options['Block Comment On'].split(/\s+/)[0], (options['Block Comment Off'] ?? '').split(/\s+/)[0] || options['Block Comment On'].split(/\s+/)[0]]);
      if (options['Block Comment On Alt']) blocks.push([options['Block Comment On Alt'].split(/\s+/)[0], (options['Block Comment Off Alt'] ?? '').split(/\s+/)[0] || options['Block Comment On Alt'].split(/\s+/)[0]]);
      const noquote = [...flags].some((f) => /^noquote$/i.test(f));
      cur = {
        name: m[2] || `Language ${m[1] ?? langs.length + 1}`,
        id: `user:${slug(m[2] || `language-${m[1] ?? langs.length + 1}`)}`,
        nocase: [...flags].some((f) => /^nocase$/i.test(f)),
        exts: (options['File Extensions'] ?? '').split(/[\s,;]+/).filter(Boolean).map((x) => x.replace(/^\*?\./, '').toLowerCase()),
        fileNames: (options['File Names'] ?? '').split(/[\s,;]+/).filter(Boolean),
        lineComments: [options['Line Comment'], options['Line Comment Alt']].filter(Boolean).map((x) => x.split(/\s+/)[0]),
        blockComments: blocks,
        escape: options['Escape Char']?.trim()?.[0] ?? null,
        strings: noquote ? [] : (options['String Chars'] !== undefined ? [...options['String Chars'].replace(/\s/g, '')] : ['"', "'"]),
        delimiters: ' \t',
        functions: [],
        perl: false,
        groups: [],
        indent: [], unindent: [], open: [], close: [], foldOpen: [], foldClose: [],
      };
      langs.push(cur);
      group = null;
      continue;
    }
    if (!cur) continue;
    if ((m = /^\/Delimiters\s*=\s?(.*)$/i.exec(raw))) { cur.delimiters = `${m[1]} \t`; group = null; continue; }
    if ((m = /^\/Regexp Type\s*=\s*(\w+)/i.exec(line))) { cur.perl = /perl/i.test(m[1]); continue; }
    if ((m = /^\/Function String(?:\s*\d+)?\s*=\s*"(.*)"\s*$/i.exec(line))) { cur.functions.push({ source: m[1], perl: cur.perl, group: 'Functions' }); continue; }
    if ((m = /^\/TGBegin\s*"([^"]*)"/i.exec(line))) { tg = m[1]; continue; }
    if ((m = /^\/TGFindStr\s*=\s*"(.*)"\s*$/i.exec(line))) { cur.functions.push({ source: m[1], perl: true, group: tg ?? 'Functions' }); continue; }
    if (/^\/TGEnd/i.test(line)) { tg = null; continue; }
    if ((m = /^\/(Indent|Unindent|Open Brace|Close Brace|Open Fold|Close Fold) Strings\s*=\s*(.*)$/i.exec(line))) {
      const key = { indent: 'indent', unindent: 'unindent', 'open brace': 'open', 'close brace': 'close', 'open fold': 'foldOpen', 'close fold': 'foldClose' }[m[1].toLowerCase()];
      cur[key] = quoted(m[2]);
      continue;
    }
    if ((m = /^\/C(\d)\s*"?([^"]*)"?/.exec(line))) {
      const n = Number(m[1]);
      group = { n, name: m[2].trim() || `C${n}`, words: new Set(), prefixes: [] };
      cur.groups[n - 1] = group;
      continue;
    }
    if (line.startsWith('/')) { group = null; continue; }
    if (group) {
      if (/^\*\*/.test(line)) { for (const w of line.slice(2).trim().split(/\s+/)) if (w) group.prefixes.push(cur.nocase ? w.toLowerCase() : w); continue; }
      // words are separated by spaces; "//" lines in C sections are words too (UltraEdit allows any characters)
      for (const w of line.trim().split(/\s+/)) if (w) group.words.add(cur.nocase ? w.toLowerCase() : w);
    }
  }
  return langs;
}

/** An UltraEdit regular expression as a JavaScript one (%  ^  $  ?  *  +  ++  [~ ]  ^(  ^)  ^{ ^}  ^t ^p). */
export function ueRegex(source) {
  let out = '';
  let inSet = false;
  const s = String(source);
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '^' && i + 1 < s.length) {
      const n = s[i + 1];
      i += 1;
      if (n === '(') out += '(';
      else if (n === ')') out += ')';
      else if (n === '{') out += '(?:';
      else if (n === '}') out += '\u0001)';
      else if (n === 't') out += '\\t';
      else if (n === 'p' || n === 'n' || n === 'r') out += '\\n';
      else if (n === 'b') out += '\\f';
      else out += /[\w\s]/.test(n) ? n : `\\${n}`;
      continue;
    }
    if (inSet) {
      if (c === ']') { inSet = false; out += ']'; } else out += c === '\\' ? '\\\\' : c;
      continue;
    }
    if (c === '[') { inSet = true; if (s[i + 1] === '~') { out += '[^'; i += 1; } else out += '['; continue; }
    if (c === '%') { out += '^'; continue; }
    if (c === '$') { out += '$'; continue; }
    if (c === '?') { out += '[^\\n]'; continue; }
    if (c === '*') { out += '[^\\n]*'; continue; }
    if (c === '+') { if (s[i + 1] === '+') { out += '*'; i += 1; } else out += '+'; continue; }
    out += /[.(){}|\\/]/.test(c) ? `\\${c}` : c;
  }
  // "^{a^}^{b^}" is a or b: the closing mark followed by an opening one becomes "|"
  return out.replace(/\u0001\)\(\?:/g, '|').replace(/\u0001/g, '');
}

/** The function list of a text: { name, line, kind, group } for every function string match. */
export function functionList(def, text) {
  const out = [];
  const seen = new Set();
  for (const f of def.functions) {
    let re;
    try { re = new RegExp(f.perl ? f.source.replace(/^\(\?i\)/, '') : ueRegex(f.source), `gm${def.nocase || /^\(\?i\)/.test(f.source) ? 'i' : ''}`); } catch { continue; }
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex += 1; continue; }
      const name = (m.slice(1).find((g) => g) ?? m[0]).trim();
      const at = m.index + (m[1] ? m[0].indexOf(m[1]) : 0);
      const line = text.slice(0, at).split('\n').length;
      const key = `${line}:${name}`;
      if (name && !seen.has(key)) { seen.add(key); out.push({ name, line, kind: /class|type|struct/i.test(f.group) ? 'class' : 'function', group: f.group }); }
      if (out.length > 5000) return out;
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** A CodeMirror stream mode for the definition (StreamLanguage.define(streamMode(def))). */
export function streamMode(def) {
  const delims = new Set([...def.delimiters]);
  const lower = (w) => (def.nocase ? w.toLowerCase() : w);
  const styleOf = (word) => {
    const w = lower(word);
    for (const [i, g] of def.groups.entries()) {
      if (!g) continue;
      if (g.words.has(w) || g.prefixes.some((p) => w.startsWith(p))) return GROUP_STYLES[i] ?? 'keyword';
    }
    return null;
  };
  const starts = (stream, token) => { if (!token) return false; const part = stream.string.slice(stream.pos, stream.pos + token.length); return def.nocase ? part.toLowerCase() === token.toLowerCase() : part === token; };
  return {
    name: def.id,
    startState: () => ({ block: null, str: null }),
    copyState: (s) => ({ ...s }),
    token(stream, state) {
      if (state.block) {
        const end = state.block;
        const i = stream.string.indexOf(end, stream.pos);
        if (i < 0) { stream.skipToEnd(); return 'comment'; }
        stream.pos = i + end.length;
        state.block = null;
        return 'comment';
      }
      if (stream.eatSpace()) return null;
      for (const lc of def.lineComments) if (starts(stream, lc)) { stream.skipToEnd(); return 'comment'; }
      for (const [on, off] of def.blockComments) {
        if (starts(stream, on)) {
          stream.pos += on.length;
          const i = stream.string.indexOf(off, stream.pos);
          if (i < 0) { stream.skipToEnd(); state.block = off; } else stream.pos = i + off.length;
          return 'comment';
        }
      }
      const ch = stream.peek();
      if (def.strings.includes(ch)) {
        stream.next();
        let c;
        while ((c = stream.next()) != null) {
          if (def.escape && c === def.escape) { stream.next(); continue; }
          if (c === ch) break;
        }
        return 'string';
      }
      if (/\d/.test(ch)) { stream.match(/^(0x[\da-f]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)\w*/i); return 'number'; }
      if (delims.has(ch)) {
        stream.next();
        return styleOf(ch);
      }
      let word = '';
      while (!stream.eol() && !delims.has(stream.peek())) word += stream.next();
      return styleOf(word);
    },
    languageData: {
      commentTokens: { line: def.lineComments[0], block: def.blockComments[0] ? { open: def.blockComments[0][0], close: def.blockComments[0][1] } : undefined },
    },
  };
}

/** The entry the language menus and the status bar show (the core's language table has the same fields). */
export function languageEntry(def) {
  return { id: def.id, name: def.name, exts: def.exts, names: def.fileNames, lineComment: def.lineComments[0] ?? null, blockComment: def.blockComments[0] ?? null, family: 'user', user: true };
}

/** The user language for a file name (extension or file name), or null. */
export function userLanguageFor(defs, path) {
  const name = String(path ?? '').split(/[\\/]/).pop().toLowerCase();
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return defs.find((d) => d.fileNames.some((f) => f.toLowerCase() === name)) ?? defs.find((d) => ext && d.exts.includes(ext)) ?? null;
}

/** A sample wordfile (shown in the window and used by the tests): a small language "Mini". */
export const SAMPLE_WORDFILE = `/L20"Mini Script" Nocase Line Comment = # Block Comment On = {* Block Comment Off = *} Escape Char = \\ String Chars = "' File Extensions = MINI MNS
/Delimiters = ~!@%^&*()-+=|\\/{}[]:;"'<> ,	.?
/Function String = "%[ ^t]++proc[ ^t]+^([a-zA-Z_0-9]+^)"
/Function String 1 = "%[ ^t]++class[ ^t]+^([a-zA-Z_0-9]+^)"
/Indent Strings = "do" "then"
/Unindent Strings = "end"
/Open Fold Strings = "do"
/Close Fold Strings = "end"
/C1"Keywords"
class do else end if proc return then while
/C2"Built-ins"
print len read
** $
/C3"Operators"
+ - * = < >
`;
