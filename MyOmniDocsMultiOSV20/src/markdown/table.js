// Tables of Markdown: finding the one around a place of the text, changing it, writing it in columns.

/** The cells of a line; a bar behind a backslash or within code belongs to its cell. */
export function cellsOf(line) {
  const t = line.trim().replace(/^\|/, '');
  const out = [''];
  let code = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\' && i + 1 < t.length) { out[out.length - 1] += c + t[++i]; continue; }
    if (c === '`') { const run = /^`+/.exec(t.slice(i))[0]; if (!code) { if (t.indexOf(run, i + run.length) > 0) code = run; } else if (run === code) code = ''; out[out.length - 1] += run; i += run.length - 1; continue; }
    if (c === '|' && !code) out.push(''); else out[out.length - 1] += c;
  }
  if (out.length > 1 && !out.at(-1).trim()) out.pop();
  return out.map((c) => c.trim());
}
const RULE = /^\s*(?:>\s*)*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** What stands before the table: spaces of a list, signs of a quotation. */
const LEAD = /^(\s*(?:>\s?)*)(.*)$/s;
/** How wide a text is in letters of one width: those of East Asia take two. */
const wide = (t) => [...t].reduce((n, c) => n + (/[\u0300-\u036f\u200b-\u200f\ufe0f]/.test(c) ? 0 : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(c) ? 2 : 1), 0);

/** The table around `at`: where it is, its rows (the first is the head), its sides, the cell. */
export function find(text, at) {
  const lines = text.split('\n');
  const starts = [];
  let n = 0;
  for (const l of lines) { starts.push(n); n += l.length + 1; }
  let now = starts.findLastIndex((s) => s <= at);
  const isRow = (i) => i >= 0 && i < lines.length && lines[i].includes('|') && lines[i].trim() !== '';
  if (!isRow(now)) return null;
  let [a, b] = [now, now];
  while (isRow(a - 1)) a--;
  while (isRow(b + 1)) b++;
  let rule = -1;
  for (let i = a + 1; i <= b && rule < 0; i++) if (RULE.test(lines[i]) && lines[i].includes('-') && cellsOf(LEAD.exec(lines[i])[2]).length === cellsOf(LEAD.exec(lines[i - 1])[2]).length) rule = i;
  if (rule < 0 || now < rule - 1) return null;
  a = rule - 1;
  const lead = LEAD.exec(lines[a])[1];
  const own = (i) => LEAD.exec(lines[i])[2];
  const sides = cellsOf(own(rule)).map((c) => (/^:.*:$/.test(c) ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : ''));
  const rows = [];
  for (let i = a; i <= b; i++) if (i !== rule) { const c = cellsOf(own(i)).slice(0, sides.length); while (c.length < sides.length) c.push(''); rows.push(c); }
  const row = now <= rule ? 0 : now - a - 1;
  const inLine = lines[now].slice(0, at - starts[now]);
  const col = Math.min(sides.length - 1, Math.max(0, cellsOf(`${LEAD.exec(inLine)[2]}x`).length - 1));
  return { from: starts[a], to: starts[b] + lines[b].length, line: a, rows, sides, lead, row, col };
}
/** The table as text, its bars below each other. `cells`: where each cell begins. */
export function write({ rows, sides, lead = '' }) {
  const w = sides.map((_, j) => Math.max(3, ...rows.map((r) => wide(r[j]))));
  const cell = (t, j) => { const n = w[j] - wide(t); return sides[j] === 'right' ? ' '.repeat(n) + t : sides[j] === 'center' ? ' '.repeat(n >> 1) + t + ' '.repeat(n - (n >> 1)) : t + ' '.repeat(n); };
  const rule = sides.map((s, j) => (s === 'center' ? `:${'-'.repeat(w[j] - 2)}:` : s === 'right' ? `${'-'.repeat(w[j] - 1)}:` : s === 'left' ? `:${'-'.repeat(w[j] - 1)}` : '-'.repeat(w[j])));
  let text = '';
  const cells = [];
  const add = (r, i) => {
    text += lead;
    if (i !== null) cells[i] = [];
    r.forEach((t, j) => { const s = i === null ? t : cell(t, j); const pad = i === null ? 0 : s.length - s.trimStart().length; if (i !== null) cells[i][j] = [text.length + 2 + (t ? pad : 0), text.length + 2 + (t ? pad : 0) + t.length]; text += `| ${s} `; });
    text += '|\n';
  };
  add(rows[0], 0); add(rule, null);
  rows.slice(1).forEach((r, i) => add(r, i + 1));
  return { text: text.slice(0, -1), cells };
}
export const blank = (cols, rows, head) => ({ sides: Array(cols).fill(''), rows: Array.from({ length: rows + 1 }, (_, i) => Array.from({ length: cols }, (_, j) => (i ? '' : head(j + 1)))) });

const swap = (l, i, j) => { [l[i], l[j]] = [l[j], l[i]]; };
/** What can be done to the cell in use. `can` tells whether it makes sense there. */
export const DEEDS = {
  rowAbove: { icon: 'rowAbove', can: (t) => t.row > 0, run: (t) => { t.rows.splice(t.row, 0, t.sides.map(() => '')); } },
  rowBelow: { icon: 'rowBelow', run: (t) => { t.rows.splice(++t.row, 0, t.sides.map(() => '')); } },
  colLeft: { icon: 'colLeft', run: (t) => { t.sides.splice(t.col, 0, ''); for (const r of t.rows) r.splice(t.col, 0, ''); } },
  colRight: { icon: 'colRight', run: (t) => { t.col++; t.sides.splice(t.col, 0, ''); for (const r of t.rows) r.splice(t.col, 0, ''); } },
  rowUp: { icon: 'mdRowUp', can: (t) => t.row > 1, run: (t) => { swap(t.rows, t.row, t.row - 1); t.row--; } },
  rowDown: { icon: 'mdRowDown', can: (t) => t.row > 0 && t.row < t.rows.length - 1, run: (t) => { swap(t.rows, t.row, t.row + 1); t.row++; } },
  colBack: { icon: 'mdColBack', can: (t) => t.col > 0, run: (t) => { for (const r of [t.sides, ...t.rows]) swap(r, t.col, t.col - 1); t.col--; } },
  colOn: { icon: 'mdColOn', can: (t) => t.col < t.sides.length - 1, run: (t) => { for (const r of [t.sides, ...t.rows]) swap(r, t.col, t.col + 1); t.col++; } },
  sideLeft: { icon: 'textAlignLeft', run: (t) => { t.sides[t.col] = t.sides[t.col] === 'left' ? '' : 'left'; } },
  sideCenter: { icon: 'textAlignCenter', run: (t) => { t.sides[t.col] = t.sides[t.col] === 'center' ? '' : 'center'; } },
  sideRight: { icon: 'textAlignRight', run: (t) => { t.sides[t.col] = t.sides[t.col] === 'right' ? '' : 'right'; } },
  tidy: { icon: 'tableFitContent', run: () => {} },
  rowDrop: { icon: 'rowDelete', can: (t) => t.row > 0, run: (t) => { t.rows.splice(t.row, 1); t.row = Math.min(t.row, t.rows.length - 1); } },
  colDrop: { icon: 'colDelete', can: (t) => t.sides.length > 1, run: (t) => { for (const r of [t.sides, ...t.rows]) r.splice(t.col, 1); t.col = Math.min(t.col, t.sides.length - 1); } },
  sortUp: { icon: 'sortRows', can: (t) => t.rows.length > 2, run: (t) => sort(t, 1) },
  sortDown: { icon: 'shSortDesc', can: (t) => t.rows.length > 2, run: (t) => sort(t, -1) },
};
/** The rows below the head by the column in use: numbers as numbers, words as words. */
function sort(t, way) {
  const num = (c) => { const n = c.replace(/[*_`~\s,%₩$€]|원$/g, ''); return n !== '' && Number.isFinite(Number(n)) ? Number(n) : null; };
  const [head, ...rows] = t.rows;
  const numbers = rows.every((r) => !r[t.col] || num(r[t.col]) !== null);
  const by = (a, b) => (!a[t.col] ? 1 : !b[t.col] ? -1 : way * (numbers ? num(a[t.col]) - num(b[t.col]) : a[t.col].localeCompare(b[t.col], undefined, { numeric: true })));
  t.rows = [head, ...rows.sort(by)];
}
/** Cells copied from a spreadsheet: lines of values with tabs between. */
export function fromTabs(t) {
  const rows = t.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
  if (rows.length < 2 || rows[0].length < 2 || rows.some((r) => r.length !== rows[0].length)) return null;
  return { sides: rows[0].map((_, j) => (rows.slice(1).every((r) => /^\s*[-+]?[\d.,]*%?\s*$/.test(r[j])) && rows.slice(1).some((r) => r[j].trim()) ? 'right' : '')), rows: rows.map((r) => r.map((c) => c.trim().replace(/\|/g, '\\|'))) };
}
