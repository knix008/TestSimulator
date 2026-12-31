// The rows and columns of a table or a matrix in the text: what stands between \begin and \end as cells, and the
// changes that add or take one away. The rest of the text (rules, comments) stays as it is.

/** The rows of a body: [{ from, to, cells: [{ from, to, span }] }], places within the body. */
export function rowsOf(body) {
  const rows = []; let depth = 0; let env = 0; let start = 0; let cell = 0; let cells = [];
  const shut = (end, next) => {
    cells.push([cell, end]);
    // Rules at the start of a row are not part of its first cell.
    const lead = /^(?:\s|%[^\n]*\n|\\(?:hline|toprule|midrule|bottomrule|endhead|endfirsthead|endfoot|endlastfoot|centering)\b|\\(?:cline|cmidrule|addlinespace|caption|label)\s*(?:\([^)]*\))?(?:\[[^\]]*\])?(?:\{(?:[^{}]|\{[^{}]*\})*\})?)*/.exec(body.slice(cells[0][0], cells[0][1]))[0].length;
    cells[0][0] = Math.min(cells[0][1], cells[0][0] + lead);
    const text = body.slice(cells[0][0], end);
    if (cells.length > 1 || text.trim()) rows.push({ from: start, to: next, end, cells: cells.map(([a, b]) => ({ from: a, to: b, span: Number(/\\multicolumn\s*\{(\d+)\}/.exec(body.slice(a, b))?.[1] ?? 1) })) });
    start = next; cell = next; cells = [];
  };
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '\\') {
      const m = /^\\(begin|end)\s*\{/.exec(body.slice(i, i + 12)); if (m) { env += m[1] === 'begin' ? 1 : -1; i += m[0].length - 2; continue; }
      if (body[i + 1] === '\\' && !depth && !env) { let e = i + 2; if (body[e] === '*') e += 1; const o = /^[ \t]*\[[^\]\n]*\]/.exec(body.slice(e, e + 30)); if (o) e += o[0].length; shut(i, e); i = e - 1; continue; }
      i += 1;
    } else if (c === '%') { const e = body.indexOf('\n', i); i = e < 0 ? body.length : e; } else if (c === '{') depth += 1; else if (c === '}') depth -= 1; else if (c === '&' && !depth && !env) { cells.push([cell, i]); cell = i + 1; }
  }
  if (body.slice(cell).trim() || cells.length) shut(body.length, body.length);
  return rows;
}
/** The letters of a column line with their extras: "l@{}p{3cm}|" → ["l@{}", "p{3cm}|"] */
export function columnsOf(spec) {
  const out = []; let lead = '';
  for (const m of spec.matchAll(/\*\s*\{(\d+)\}\s*\{((?:[^{}]|\{[^{}]*\})*)\}|[lcrX]|[pmbSDwW](?:\{(?:[^{}]|\{[^{}]*\})*\})+|S|[>@!<]\s*\{(?:[^{}]|\{[^{}]*\})*\}|\||\s+/g)) {
    const s = m[0];
    if (m[1]) { for (let i = 0; i < Math.min(60, Number(m[1])); i += 1) out.push(...columnsOf(m[2])); continue; }
    if (/^[>|]/.test(s) || !out.length && /^[@!\s]/.test(s)) { if (s === '|' && out.length) out[out.length - 1] += s; else lead += s; } else if (/^[@!<\s]/.test(s)) out[out.length - 1] += s; else { out.push(lead + s); lead = ''; }
  }
  if (lead && out.length) out[out.length - 1] += lead;
  return out;
}
const columnAt = (row, i) => { let n = 0; for (let k = 0; k < row.cells.length; k += 1) { if (i < n + row.cells[k].span) return k; n += row.cells[k].span; } return -1; };

/**
 * op: rowAdd, rowDrop, colAdd, colDrop, tidy. `at`: the caret within the body; spec: the column line or null.
 * → { body, spec, at } or null when it cannot be done.
 */
export function change(op, body, at, spec = null) {
  const rows = rowsOf(body); if (!rows.length) return null;
  let r = rows.findIndex((x) => at <= x.to); if (r < 0) r = rows.length - 1;
  const row = rows[r]; let k = row.cells.findIndex((c) => at <= c.to); if (k < 0) k = row.cells.length - 1;
  const col = row.cells.slice(0, k).reduce((s, c) => s + c.span, 0); const wide = Math.max(...rows.map((x) => x.cells.reduce((s, c) => s + c.span, 0)));
  const pad = /(?:^|\n)([ \t]*)\S/.exec(body.slice(row.from))?.[1] ?? '  ';
  if (op === 'rowAdd') {
    const empty = Array.from({ length: wide }, () => '').join(' & ').trim(); const ends = body.slice(row.end, row.to).startsWith('\\\\');
    const line = `${ends ? '' : ' \\\\'}\n${pad}${empty}${ends ? ' \\\\' : ''}`; const place = ends ? row.to : row.end - (/\s*$/.exec(body.slice(row.from, row.end))[0].length);
    return { body: body.slice(0, place) + line + body.slice(place), spec, at: place + line.indexOf('\n') + 1 + pad.length };
  }
  if (op === 'rowDrop') {
    if (rows.length < 2) return null;
    const from = row.cells[0].from - (/[ \t]*$/.exec(body.slice(row.from, row.cells[0].from))[0].length); let to = row.to; if (/^[ \t]*\n/.test(body.slice(to)) && /\n$/.test(body.slice(0, from))) to += /^[ \t]*\n/.exec(body.slice(to))[0].length;
    return { body: body.slice(0, from) + body.slice(to), spec, at: Math.min(from, body.length - (to - from)) };
  }
  if (op === 'colAdd' || op === 'colDrop') {
    if (op === 'colDrop' && wide < 2) return null;
    let out = body; const cols = spec === null ? null : columnsOf(spec); let caret = at;
    for (let n = rows.length - 1; n >= 0; n -= 1) {
      const x = rows[n]; const i = columnAt(x, col); if (i < 0) continue; const c = x.cells[i]; const was = out.length;
      if (c.span > 1) { const s = body.slice(c.from, c.to); const now = s.replace(/(\\multicolumn\s*\{)(\d+)/, (_, a, m) => a + (Number(m) + (op === 'colAdd' ? 1 : -1))); out = out.slice(0, c.from) + now + out.slice(c.to); } else if (op === 'colAdd') { const space = /\s*$/.exec(body.slice(c.from, c.to))[0].length; const p = c.to - space; out = `${out.slice(0, p)} & ${out.slice(p).replace(/^[ \t]+(?=\\\\|&|\n)/, '')}`; if (n === r) caret = p + 3; } else {
        const from = i ? c.from - 1 : c.from; const to = i ? c.to : c.to + 1 + /^[ \t]*/.exec(body.slice(c.to + 1))[0].length; out = out.slice(0, from) + (i && /\s$/.test(body.slice(c.from, c.to)) ? ' ' : '') + out.slice(to); if (n === r) caret = from;
      }
      if (n < r) caret += out.length - was;
    }
    if (cols) { if (op === 'colAdd') cols.splice(col + 1, 0, /^\W*[lcrX]/.test(cols[col] ?? '') ? /[lcrX]/.exec(cols[col])[0] : 'l'); else cols.splice(col, 1); }
    return { body: out, spec: cols ? cols.join('') : null, at: Math.max(0, Math.min(out.length, caret)) };
  }
  if (op === 'tidy') {
    const text = rows.map((x) => x.cells.map((c) => body.slice(c.from, c.to).trim())); const widths = [];
    rows.forEach((x, n) => { if (x.cells.every((c) => c.span === 1)) text[n].forEach((s, i) => { widths[i] = Math.max(widths[i] ?? 0, s.includes('\n') ? 0 : wideOf(s)); }); });
    let out = body;
    for (let n = rows.length - 1; n >= 0; n -= 1) { const x = rows[n]; const plain = x.cells.every((c) => c.span === 1); const line = text[n].map((s, i) => (plain && i < text[n].length ? s + ' '.repeat(Math.max(0, (widths[i] ?? 0) - wideOf(s))) : s)).join(' & ').trimEnd(); out = out.slice(0, x.cells[0].from) + line + (body.slice(x.end, x.to) ? ' ' : /\s*$/.exec(body.slice(x.from, x.end))[0]) + out.slice(x.end); }
    return { body: out, spec, at: Math.min(at, out.length) };
  }
  return null;
}
/** Korean letters are two wide in a text of fixed width. */
export const wideOf = (s) => [...s].reduce((n, c) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/.test(c) ? 2 : 1), 0);
