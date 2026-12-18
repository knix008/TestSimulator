// A listing of an archive as a file to keep: HTML to read, plain text to paste, CSV for a spreadsheet.
import { formatDate, formatSize, ratioText } from './format';

export const REPORT_KINDS = ['html', 'txt', 'csv'];

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// `labels` names the columns and facts in the reader's language:
//   { title, path, format, files, folders, size, packed, name, modified, method, crc, ratio, encrypted, yes, no }
export function listingReport(info, kind, labels) {
  const entries = info.entries ?? [];
  const files = entries.filter((e) => !e.isDir);
  const folders = entries.length - files.length;
  const size = files.reduce((n, e) => n + (e.size ?? 0), 0);
  const packed = files.reduce((n, e) => n + (e.packed ?? 0), 0);
  const facts = [
    [labels.path, info.path],
    [labels.format, String(info.format ?? '').toUpperCase()],
    [labels.files, String(files.length)],
    [labels.folders, String(folders)],
    [labels.size, `${formatSize(size)} (${size})`],
    [labels.packed, `${formatSize(packed)} (${packed})`],
  ];
  const cols = [labels.name, labels.size, labels.packed, labels.ratio, labels.modified, labels.method, labels.crc, labels.encrypted];
  const row = (e) => [
    e.isDir ? `${e.path}/` : e.path,
    e.isDir ? '' : String(e.size ?? ''),
    e.isDir ? '' : String(e.packed ?? ''),
    e.isDir ? '' : ratioText(e.size, e.packed),
    formatDate(e.mtime),
    e.method ?? '',
    e.crc != null ? e.crc.toString(16).toUpperCase().padStart(8, '0') : '',
    e.encrypted ? labels.yes : '',
  ];
  if (kind === 'csv') {
    // A byte order mark, so that spreadsheet programs read the names as UTF-8.
    return `\uFEFF${[cols, ...entries.map(row)].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
  }
  if (kind === 'txt') {
    const lines = [labels.title, ''];
    for (const [k, v] of facts) lines.push(`${k}: ${v}`);
    lines.push('');
    const table = [cols, ...entries.map(row)];
    const widths = cols.map((_, i) => Math.max(...table.map((r) => r[i].length)));
    table.forEach((r, n) => {
      lines.push(r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ').trimEnd());
      if (n === 0) lines.push(widths.map((w) => '-'.repeat(w)).join('  '));
    });
    return `${lines.join('\r\n')}\r\n`;
  }
  const head = cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
  const body = entries.map((e) => `<tr${e.isDir ? ' class="dir"' : ''}>${row(e).map((c, i) => `<td${i > 0 && i < 4 ? ' class="num"' : ''}>${escapeHtml(c)}</td>`).join('')}</tr>`).join('\n');
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(labels.title)}</title>
<style>
body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#1f2328}
h1{font-size:18px;margin:0 0 12px}
dl{display:grid;grid-template-columns:auto 1fr;gap:3px 14px;margin:0 0 16px}
dt{color:#59636e}dd{margin:0}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #d1d9e0;padding:3px 8px;text-align:left;white-space:nowrap}
th{background:#f6f8fa}td.num{text-align:right;font-variant-numeric:tabular-nums}
tr.dir td{color:#59636e}
</style></head><body>
<h1>${escapeHtml(labels.title)}</h1>
<dl>${facts.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
<table><thead><tr>${head}</tr></thead><tbody>
${body}
</tbody></table>
</body></html>
`;
}
