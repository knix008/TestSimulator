// What the code window does to text (pure, unit tested): JavaScript colouring, Tab / Shift+Tab, Enter that
// keeps the indentation, Ctrl+/ comments, tidy indentation, and the caret's line and column.
// Each edit takes (text, start, end) — the selection — and gives back { text, start, end }.

const INDENT = '  ';
const KEYWORDS = 'const|let|var|return|await|async|function|if|else|for|of|in|while|do|new|throw|try|catch|finally|typeof|instanceof|break|continue|switch|case|default|class|this|delete|void|yield';
const LITERALS = 'true|false|null|undefined|NaN|Infinity';
const NAMES = 'input|config|trigger|vars|nodes|item|index|run|builtin|render|port|console|JSON|Math|Date|fetch';
const TOKEN = new RegExp([
  '(\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$))', // 1 comment
  '("(?:[^"\\\\\\n]|\\\\.)*"?|\'(?:[^\'\\\\\\n]|\\\\.)*\'?|`(?:[^`\\\\]|\\\\.)*`?)', // 2 string
  '\\b(\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?|0x[\\da-f]+)\\b', // 3 number
  `\\b(${KEYWORDS})\\b`, // 4 keyword
  `\\b(${LITERALS})\\b`, // 5 literal
  `\\b(${NAMES})\\b`, // 6 name the code window offers
].join('|'), 'gi');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Coloured HTML of JavaScript: spans with classes c-com, c-str, c-num, c-key, c-lit, c-name. */
export function highlight(code) {
  const text = String(code ?? '');
  let out = '';
  let at = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    if (m[0] === '') { TOKEN.lastIndex += 1; continue; }
    out += esc(text.slice(at, m.index));
    const cls = m[1] ? 'c-com' : m[2] ? 'c-str' : m[3] ? 'c-num' : m[4] ? 'c-key' : m[5] ? 'c-lit' : 'c-name';
    // keywords and names are case-sensitive (the regex is not, for hex digits)
    if ((m[4] && !new RegExp(`^(${KEYWORDS})$`).test(m[0])) || (m[5] && !new RegExp(`^(${LITERALS})$`).test(m[0])) || (m[6] && !new RegExp(`^(${NAMES})$`).test(m[0]))) out += esc(m[0]);
    else out += `<span class="${cls}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  // a trailing newline needs a character after it, or the coloured copy is a line shorter than the text box
  return `${out}${esc(text.slice(at))}${text.endsWith('\n') || !text ? ' ' : ''}`;
}

/** 1-based line and column of an offset, and the number of lines. */
export function position(text, offset) {
  const before = String(text ?? '').slice(0, offset);
  const line = before.split('\n').length;
  const col = offset - (before.lastIndexOf('\n') + 1) + 1;
  return { line, col, lines: String(text ?? '').split('\n').length };
}

const lineStart = (text, i) => text.lastIndexOf('\n', i - 1) + 1;

/** The lines a selection touches → [first line start, end of the last line]. */
function lineRange(text, start, end) {
  const a = lineStart(text, start);
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  let b = text.indexOf('\n', last);
  if (b < 0) b = text.length;
  return [a, b];
}

/** Tab: two spaces at the caret, or indents every selected line; Shift+Tab takes one level off. */
export function indent(text, start, end, outdent = false) {
  if (!outdent && start === end) return { text: text.slice(0, start) + INDENT + text.slice(end), start: start + INDENT.length, end: start + INDENT.length };
  const [a, b] = lineRange(text, start, end);
  const lines = text.slice(a, b).split('\n');
  let firstShift = 0;
  let total = 0;
  const changed = lines.map((line, i) => {
    if (outdent) {
      const cut = line.startsWith(INDENT) ? INDENT.length : line.startsWith(' ') || line.startsWith('\t') ? 1 : 0;
      if (i === 0) firstShift = -Math.min(cut, start - a);
      total -= cut;
      return line.slice(cut);
    }
    if (i === 0) firstShift = INDENT.length;
    total += INDENT.length;
    return INDENT + line;
  });
  const next = text.slice(0, a) + changed.join('\n') + text.slice(b);
  if (start === end) return { text: next, start: Math.max(a, start + firstShift), end: Math.max(a, start + firstShift) };
  return { text: next, start: Math.max(a, start + firstShift), end: Math.max(a, end + total) };
}

/** Enter: a new line with the same indentation, one level more after { ( [ and before the matching closer. */
export function newline(text, start, end) {
  const a = lineStart(text, start);
  const current = /^[ \t]*/.exec(text.slice(a, start))[0];
  const prev = text.slice(a, start).trimEnd().slice(-1);
  const next = text.slice(end).match(/^[ \t]*(.)/)?.[1] ?? '';
  const opens = ['{', '(', '['].includes(prev);
  const pair = { '{': '}', '(': ')', '[': ']' }[prev] === next;
  if (opens && pair) {
    const inner = `\n${current}${INDENT}`;
    const ins = `${inner}\n${current}`;
    return { text: text.slice(0, start) + ins + text.slice(end).replace(/^[ \t]*/, ''), start: start + inner.length, end: start + inner.length };
  }
  const ins = `\n${current}${opens ? INDENT : ''}`;
  return { text: text.slice(0, start) + ins + text.slice(end), start: start + ins.length, end: start + ins.length };
}

/** Ctrl+/: comments the touched lines with //, or uncomments them when all are comments already. */
export function toggleComment(text, start, end) {
  const [a, b] = lineRange(text, start, end);
  const lines = text.slice(a, b).split('\n');
  const filled = lines.filter((l) => l.trim());
  const remove = filled.length > 0 && filled.every((l) => /^\s*\/\//.test(l));
  const minIndent = Math.min(...filled.map((l) => /^[ \t]*/.exec(l)[0].length), Infinity);
  let firstShift = 0;
  let total = 0;
  const changed = lines.map((line, i) => {
    if (!line.trim()) return line;
    if (remove) {
      const m = /^(\s*)\/\/ ?/.exec(line);
      const cut = m[0].length - m[1].length;
      if (i === 0) firstShift = -cut;
      total -= cut;
      return m[1] + line.slice(m[0].length);
    }
    const at = Number.isFinite(minIndent) ? minIndent : 0;
    if (i === 0) firstShift = 3;
    total += 3;
    return `${line.slice(0, at)}// ${line.slice(at)}`;
  });
  const next = text.slice(0, a) + changed.join('\n') + text.slice(b);
  return { text: next, start: Math.max(a, start + firstShift), end: Math.max(a, end + total) };
}

/** Re-indents by bracket depth (two spaces a level); strings, comments and template text are respected. */
export function tidy(text) {
  const out = [];
  let depth = 0;
  let inBlock = false;
  let inTemplate = false;
  for (const raw of String(text ?? '').split('\n')) {
    const line = inTemplate ? raw : raw.trim();
    if (!line) { out.push(''); continue; }
    // closers at the start of the line take the level off that line already
    const lead = inBlock || inTemplate ? 0 : /^[}\])]+/.exec(line)?.[0].length ?? 0;
    const level = Math.max(0, depth - lead);
    out.push(inTemplate ? raw : (inBlock && line.startsWith('*') ? `${INDENT.repeat(level)} ${line}` : INDENT.repeat(level) + line));
    // count brackets outside strings and comments
    for (let i = 0; i < line.length; i += 1) {
      const c = line[i];
      if (inBlock) { if (c === '*' && line[i + 1] === '/') { inBlock = false; i += 1; } continue; }
      if (inTemplate) { if (c === '\\') i += 1; else if (c === '`') inTemplate = false; continue; }
      if (c === '/' && line[i + 1] === '/') break;
      if (c === '/' && line[i + 1] === '*') { inBlock = true; i += 1; continue; }
      if (c === '"' || c === "'") { const q = c; for (i += 1; i < line.length && line[i] !== q; i += 1) if (line[i] === '\\') i += 1; continue; }
      if (c === '`') { inTemplate = true; continue; }
      if ('{(['.includes(c)) depth += 1;
      else if ('})]'.includes(c)) depth = Math.max(0, depth - 1);
    }
  }
  return out.join('\n');
}

/** Inserts text at the selection → { text, start, end } (the caret after it). */
export function insert(text, start, end, piece) {
  return { text: text.slice(0, start) + piece + text.slice(end), start: start + piece.length, end: start + piece.length };
}
