// Table sizes set with the mouse. A table keeps them in one HTML comment line right above it, which
// other Markdown readers hide:
//
//   <!-- table: width=80% cols=25,40,35 -->
//   | A | B | C |
//   | --- | --- | --- |
//
// width is the table's share of the text column (%), cols the columns' shares of the table (%).

export const TABLE_SIZE_RE = /^\s*<!--\s*table:([^>]*?)-->\s*$/;

/** The sizes of a size line, or null when the line is not one. */
export function parseTableSize(line) {
  const m = TABLE_SIZE_RE.exec(String(line ?? ''));
  if (!m) return null;
  const width = /\bwidth\s*=\s*(\d+(?:\.\d+)?)%?/.exec(m[1]);
  const cols = /\bcols\s*=\s*([\d.,\s]+)/.exec(m[1]);
  const list = cols ? cols[1].split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v > 0) : [];
  return { width: width ? Math.max(10, Math.min(100, Number(width[1]))) : null, cols: list };
}

/** The size line for { width, cols } (rounded; the columns add up to 100). */
export function tableSizeLine({ width = null, cols = [] } = {}) {
  const parts = [];
  if (width != null) parts.push(`width=${Math.round(Math.max(10, Math.min(100, width)))}%`);
  if (cols.length) parts.push(`cols=${normalizeCols(cols).join(',')}`);
  return `<!-- table: ${parts.join(' ')} -->`;
}

/** Shares rounded to whole percents that add up to exactly 100. */
export function normalizeCols(cols) {
  const total = cols.reduce((a, b) => a + Math.max(0, b), 0) || 1;
  const raw = cols.map((c) => (Math.max(0, c) / total) * 100);
  const out = raw.map((v) => Math.max(1, Math.floor(v)));
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, k) => [v - Math.floor(v), k]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; rest > 0 && order.length; k = (k + 1) % order.length, rest--) out[order[k][1]]++;
  while (rest < 0) { const k = out.indexOf(Math.max(...out)); out[k]--; rest++; }
  return out;
}

/** The table's style attribute and <colgroup> for a size (count = the table's columns). */
export function tableSizeHtml(size, count) {
  if (!size) return { style: '', colgroup: '' };
  const style = [];
  if (size.width != null) style.push(`width:${size.width}%`);
  let colgroup = '';
  if (size.cols.length === count && count > 0) {
    if (size.width == null) style.push('width:100%');
    style.push('table-layout:fixed');
    colgroup = `<colgroup>${normalizeCols(size.cols).map((c) => `<col style="width:${c}%">`).join('')}</colgroup>`;
  }
  return { style: style.length ? ` style="${style.join(';')}"` : '', colgroup };
}
