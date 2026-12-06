// Python text in the console and the macro editor, without the DOM: colouring, "is this statement finished?"
// for the console (a block needs an empty line), automatic indentation and the name being completed.

export const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try',
  'while', 'with', 'yield', 'match', 'case',
]);
export const BUILTINS = new Set([
  'abs', 'all', 'any', 'bool', 'dict', 'dir', 'divmod', 'enumerate', 'filter', 'float', 'format', 'getattr', 'hasattr', 'help', 'int',
  'isinstance', 'issubclass', 'iter', 'len', 'list', 'map', 'max', 'min', 'next', 'object', 'open', 'pow', 'print', 'range', 'repr',
  'reversed', 'round', 'set', 'setattr', 'sorted', 'str', 'sum', 'super', 'tuple', 'type', 'vars', 'zip', 'self',
]);
/** The program's modules: coloured on their own so that scripts read easily. */
export const MODULES = new Set(['App', 'Gui', 'Part', 'Sketcher', 'Spreadsheet', 'Mesh', 'Draft', 'Units', 'Vector', 'Placement', 'Rotation', 'Matrix']);

/**
 * Tokens: [{ from, to, kind }], kind 'comment' | 'string' | 'number' | 'keyword' | 'builtin' | 'module' | 'def' |
 * 'decorator' | 'ident' | 'bracket' | 'op'. Unfinished strings run to the end of the line (or of the text for
 * triple quotes): colouring never fails on code being typed.
 */
export function pyTokens(text) {
  const out = []; const n = text.length; let i = 0; let after = '';
  const push = (from, to, kind) => out.push({ from, to, kind });
  while (i < n) {
    const c = text[i];
    if (c === '#') { const e = text.indexOf('\n', i); const to = e < 0 ? n : e; push(i, to, 'comment'); i = to; continue; }
    const pre = /^([rRbBuUfF]{0,2})("""|'''|"|')/.exec(text.slice(i, i + 5));
    if (pre && (pre[1] === '' || !/[A-Za-z0-9_]/.test(text[i - 1] ?? ''))) {
      const q = pre[2]; let j = i + pre[0].length;
      if (q.length === 3) { const e = text.indexOf(q, j); j = e < 0 ? n : e + 3; }
      else { while (j < n && text[j] !== q && text[j] !== '\n') { if (text[j] === '\\') j++; j++; } if (text[j] === q) j++; }
      push(i, Math.min(n, j), 'string'); i = Math.min(n, j); after = ''; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] ?? ''))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?[jJ]?)/.exec(text.slice(i, i + 64));
      const len = m?.[0].length || 1; push(i, i + len, 'number'); i += len; after = ''; continue;
    }
    if (c === '@' && /^\s*$/.test(text.slice(text.lastIndexOf('\n', i - 1) + 1, i))) {
      const m = /^@[A-Za-z_][\w.]*/.exec(text.slice(i, i + 128)); const len = m?.[0].length || 1; push(i, i + len, 'decorator'); i += len; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const w = /^[A-Za-z_]\w*/.exec(text.slice(i, i + 256))[0];
      let kind = 'ident';
      if (after === 'def' || after === 'class') kind = 'def';
      else if (KEYWORDS.has(w)) kind = 'keyword';
      else if (MODULES.has(w) && text[i - 1] !== '.') kind = 'module';
      else if (BUILTINS.has(w) && text[i - 1] !== '.') kind = 'builtin';
      push(i, i + w.length, kind); i += w.length; after = w; continue;
    }
    if ('()[]{}'.includes(c)) { push(i, i + 1, 'bracket'); i++; after = ''; continue; }
    if (/\s/.test(c)) { i++; continue; }
    push(i, i + 1, 'op'); i++; after = '';
  }
  return out;
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML of the text with <span class="py-KIND"> round the tokens (for a <pre> under a <textarea>). */
export function highlightHtml(text) {
  let html = ''; let at = 0;
  for (const t of pyTokens(text)) {
    if (t.from > at) html += escape(text.slice(at, t.from));
    const part = escape(text.slice(t.from, t.to));
    html += t.kind === 'ident' || t.kind === 'op' ? part : `<span class="py-${t.kind}">${part}</span>`;
    at = t.to;
  }
  if (at < text.length) html += escape(text.slice(at));
  // A trailing newline needs a character after it or the <pre> is one line shorter than the textarea.
  return `${html}\n`;
}

/** Brackets still open and an unfinished triple-quoted string at the end of `code`. */
function openState(code) {
  let depth = 0; let triple = false;
  for (const t of pyTokens(code)) {
    if (t.kind === 'bracket') depth += '([{'.includes(code[t.from]) ? 1 : -1;
    if (t.kind === 'string') {
      const s = code.slice(t.from, t.to); const q = /("""|''')/.exec(s.slice(0, 5));
      if (q && (s.length < q.index + 6 || !s.endsWith(q[1]))) triple = true;
    }
  }
  return { depth: Math.max(0, depth), triple };
}

/**
 * Does the console need another line before it runs `code`? The interactive rule: open brackets or strings, a
 * trailing backslash, a line ending in ':' and, inside a block, every line until an empty one.
 */
export function needsMore(code) {
  const text = String(code ?? '');
  if (!text.trim()) return false;
  const { depth, triple } = openState(text);
  if (depth > 0 || triple) return true;
  const lines = text.split('\n');
  const last = lines.at(-1);
  if (/\\$/.test(last)) return true;
  if (/:\s*(#.*)?$/.test(last) && !/^\s*#/.test(last)) return true;
  if (lines.length > 1 && last.trim() !== '') return true;
  return false;
}

/** The indentation for the next line after `line` (one more level after ':'). */
export function nextIndent(line, unit = '    ') {
  const lead = /^[ \t]*/.exec(line)[0];
  if (/:\s*(#.*)?$/.test(line) && !/^\s*#/.test(line)) return lead + unit;
  if (/^\s*(return|pass|break|continue|raise)\b/.test(line) && lead.length >= unit.length) return lead.slice(unit.length);
  return lead;
}

/** The dotted name at the end of `text` that Tab completes ('' when there is none). */
export function wordAtEnd(text) {
  return /([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*\.?)$/.exec(String(text ?? ''))?.[1] ?? '';
}

/** The longest start shared by every candidate. */
export function commonPrefix(list) {
  if (!list.length) return '';
  let p = list[0];
  for (const s of list) while (!s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

/** JavaScript for .js / .mjs / .txt macros, Python for every other macro file (.py and the macro-file filter's). */
export const scriptLanguage = (name) => (/\.(m?js|txt)$/i.test(String(name ?? '')) ? 'js' : 'python');
