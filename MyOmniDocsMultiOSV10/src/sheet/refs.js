// A1 references: column letters, cell and range names, parsing — for the sheet editor (the core
// has its own parser for formulas; these only name what the page shows and selects).

export const MAX_ROWS = 1048576;
export const MAX_COLS = 16384;

export function colName(c) {
  let n = c + 1;
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

export function colIndex(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export const cellName = (r, c) => `${colName(c)}${r + 1}`;

/** "B3" or "B3:D7" (one cell gives one name), whole rows / columns as 3:5 and B:D. */
export function rangeName(range) {
  const { r1, c1, r2, c2 } = norm(range);
  if (r1 === 0 && r2 >= MAX_ROWS - 1) return `${colName(c1)}:${colName(c2)}`;
  if (c1 === 0 && c2 >= MAX_COLS - 1) return `${r1 + 1}:${r2 + 1}`;
  return r1 === r2 && c1 === c2 ? cellName(r1, c1) : `${cellName(r1, c1)}:${cellName(r2, c2)}`;
}

export function norm(range) {
  return { r1: Math.min(range.r1, range.r2), c1: Math.min(range.c1, range.c2), r2: Math.max(range.r1, range.r2), c2: Math.max(range.c1, range.c2) };
}

/** "B3", "$B$3", "b3:d7", "B:D", "3:5" → a range, or null. */
export function parseRange(text) {
  const s = String(text ?? '').trim().replace(/\$/g, '').toUpperCase();
  let m = /^([A-Z]{1,3})(\d{1,7})(?::([A-Z]{1,3})(\d{1,7}))?$/.exec(s);
  if (m) {
    const r1 = Number(m[2]) - 1; const c1 = colIndex(m[1]);
    const r2 = m[3] ? Number(m[4]) - 1 : r1; const c2 = m[3] ? colIndex(m[3]) : c1;
    if (r1 < 0 || r2 < 0 || c1 >= MAX_COLS || c2 >= MAX_COLS) return null;
    return norm({ r1, c1, r2, c2 });
  }
  m = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(s);
  if (m) return norm({ r1: 0, c1: colIndex(m[1]), r2: MAX_ROWS - 1, c2: colIndex(m[2]) });
  m = /^(\d{1,7}):(\d{1,7})$/.exec(s);
  if (m) return norm({ r1: Number(m[1]) - 1, c1: 0, r2: Number(m[2]) - 1, c2: MAX_COLS - 1 });
  return null;
}

export const inRange = (range, r, c) => r >= range.r1 && r <= range.r2 && c >= range.c1 && c <= range.c2;
export const sameRange = (a, b) => a && b && a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2;
export const cellKey = (r, c) => r * MAX_COLS + c;
export const keyCell = (key) => ({ r: Math.floor(key / MAX_COLS), c: key % MAX_COLS });

/**
 * The references in a formula with their place in the text: [{ start, end, text, sheet, range }].
 * Strings are skipped. Used to colour the references while a formula is edited.
 */
export function formulaRefs(formula) {
  const out = [];
  const re = /("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[A-Za-z_\u00c0-\uffff][\w.\u00c0-\uffff]*)!)?(\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\w(])/g;
  let m;
  while ((m = re.exec(formula))) {
    if (m[1]) continue;
    const before = formula[m.index - 1];
    if (before && /[\w.]/.test(before)) continue;
    const range = parseRange(m[3]);
    if (!range) continue;
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0], sheet: m[2] ? m[2].slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : null, range });
  }
  return out;
}

/** Whether a reference may be inserted at `pos` of a formula (after = ( , an operator …). */
export function canInsertRef(text, pos) {
  if (!text.startsWith('=')) return false;
  const before = text.slice(0, pos).trimEnd();
  return /[=(,+\-*/^&<>:;%{]$/.test(before);
}

/** The reference just before `pos` (to be replaced while pointing), or null. */
export function refBefore(text, pos) {
  const refs = formulaRefs(text);
  return refs.find((ref) => ref.end === pos) ?? null;
}

/** The function name being typed at `pos` (for completion): { start, prefix } or null. */
export function typedFunction(text, pos) {
  if (!text.startsWith('=')) return null;
  const m = /([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, pos));
  if (!m) return null;
  const start = pos - m[1].length;
  const prev = text[start - 1];
  if (prev && /[\w$:!"']/.test(prev)) return null;
  return { start, prefix: m[1].toUpperCase() };
}

/** The innermost function the caret is in, and which argument: { name, arg } or null. */
export function functionAt(text, pos) {
  if (!text.startsWith('=')) return null;
  const stack = [];
  let inString = false;
  for (let i = 1; i < pos; i += 1) {
    const ch = text[i];
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '(') { const m = /([A-Za-z][A-Za-z0-9.]*)$/.exec(text.slice(0, i)); stack.push({ name: m ? m[1].toUpperCase() : '', arg: 0 }); } else if (ch === ')') stack.pop();
    else if (ch === ',' && stack.length) stack[stack.length - 1].arg += 1;
  }
  return stack.length && stack[stack.length - 1].name ? stack[stack.length - 1] : null;
}

// ───────────────────────── R1C1: references by row and column numbers, relative ones as [steps] from the cell

const step = (v, at, abs) => (abs ? String(v + 1) : v === at ? '' : `[${v - at}]`);

/** A formula with A1 references as it reads with R1C1 ones, for the cell (r, c). */
export function toR1C1(formula, r, c) {
  let out = '';
  let from = 0;
  for (const ref of formulaRefs(formula)) {
    const local = ref.text.slice(ref.text.lastIndexOf('!') + 1);
    const parts = local.toUpperCase().split(':').map((part) => {
      const m = /^(\$?)([A-Z]{1,3})?(\$?)(\d+)?$/.exec(part);
      const colAbs = m[1] === '$' && Boolean(m[2]); const rowAbs = m[2] ? m[3] === '$' : m[1] === '$' || m[3] === '$';
      return `${m[4] ? `R${step(Number(m[4]) - 1, r, rowAbs)}` : ''}${m[2] ? `C${step(colIndex(m[2]), c, colAbs)}` : ''}`;
    });
    // One whole row or column is written once.
    const whole = parts.length === 2 && parts[0] === parts[1] && !/^R.*C/.test(parts[0]);
    out += formula.slice(from, ref.end - local.length) + (whole ? parts[0] : parts.join(':'));
    from = ref.end;
  }
  return out + formula.slice(from);
}

const ONE = '(\\d+|\\[-?\\d+\\])?';
const R1C1 = `(?:R${ONE}C${ONE}(?::R${ONE}C${ONE})?|R${ONE}(?::R${ONE})?|C${ONE}(?::C${ONE})?)`;

/** The R1C1 references in a formula of the cell (r, c): like `formulaRefs`, each with `a1`, how it is written with letters. */
export function refsR1C1(formula, r, c) {
  const out = [];
  const re = new RegExp(`("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[A-Za-z_\\u00c0-\\uffff][\\w.\\u00c0-\\uffff]*)!)?(${R1C1})(?![\\w(.!\\[])`, 'gi');
  const at = (text, here) => { if (!text) return [here, false]; return text.startsWith('[') ? [here + Number(text.slice(1, -1)), false] : [Number(text) - 1, true]; };
  const row = (x) => `${x[1] ? '$' : ''}${x[0] + 1}`;
  const col = (x) => `${x[1] ? '$' : ''}${colName(x[0])}`;
  const ok = (x, max) => x[0] >= 0 && x[0] < max;
  let m;
  while ((m = re.exec(formula))) {
    if (m[1]) continue;
    if (/[\w.$]/.test(formula[m.index - 1] ?? '')) continue;
    const g = m.slice(4);
    const ref = m[3].toUpperCase();
    let a1;
    if (/^R[^:]*C/.test(ref)) {
      const p = [at(g[0], r), at(g[1], c)];
      const q = ref.includes(':') ? [at(g[2], r), at(g[3], c)] : null;
      if (!ok(p[0], MAX_ROWS) || !ok(p[1], MAX_COLS) || (q && (!ok(q[0], MAX_ROWS) || !ok(q[1], MAX_COLS)))) continue;
      a1 = `${col(p[1])}${row(p[0])}${q ? `:${col(q[1])}${row(q[0])}` : ''}`;
    } else {
      const rows = ref.startsWith('R');
      const [x, y] = rows ? [g[4], g[5]] : [g[6], g[7]];
      const p = at(x, rows ? r : c);
      const q = ref.includes(':') ? at(y, rows ? r : c) : p;
      const max = rows ? MAX_ROWS : MAX_COLS;
      if (!ok(p, max) || !ok(q, max)) continue;
      a1 = rows ? `${row(p)}:${row(q)}` : `${col(p)}:${col(q)}`;
    }
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0], sheet: m[2] ? m[2].slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : null, range: parseRange(a1), a1: (m[2] ?? '') + a1 });
  }
  return out;
}

/** A formula with R1C1 references as the core reads it (A1 references). */
export function fromR1C1(formula, r, c) {
  let out = '';
  let from = 0;
  for (const ref of refsR1C1(formula, r, c)) { out += formula.slice(from, ref.start) + ref.a1; from = ref.end; }
  return out + formula.slice(from);
}
