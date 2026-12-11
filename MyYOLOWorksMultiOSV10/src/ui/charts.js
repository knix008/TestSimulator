// Small charts as SVG text (they take the theme's colours through CSS variables): lines (training
// curves, precision–recall), bars (speed, class counts) and a heat grid (confusion matrix).
import { escapeHtml } from './dom.js';

/** A number in at most four significant places, no trailing zeros (0.2, 22.2, 0.58, 170). */
const fmt = (v) => String(Number(Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3)));

/** Round step for an axis that shows about `count` ticks between lo and hi. */
function ticks(lo, hi, count = 5) {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

/**
 * Lines. series: [{ name, color, points: [[x, y], …], dashed? }]
 * options: { width, height, xLabel, yLabel, yMin, yMax, xMin, xMax, legend }
 */
export function lineChart(series, options = {}) {
  const W = options.width ?? 420;
  const H = options.height ?? 220;
  const m = { l: 44, r: 12, t: 12, b: 34 };
  const all = series.flatMap((s) => s.points);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]).filter(Number.isFinite);
  const x0 = options.xMin ?? (xs.length ? Math.min(...xs) : 0);
  const x1 = options.xMax ?? (xs.length ? Math.max(...xs) : 1);
  let y0 = options.yMin ?? (ys.length ? Math.min(...ys) : 0);
  let y1 = options.yMax ?? (ys.length ? Math.max(...ys) : 1);
  if (y1 - y0 < 1e-9) { y0 -= 0.5; y1 += 0.5; }
  const X = (v) => m.l + ((v - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const grid = ticks(y0, y1).map((v) => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="chart-grid"/><text x="${m.l - 5}" y="${Y(v) + 3.5}" text-anchor="end" class="chart-tick">${fmt(v)}</text>`).join('');
  const xt = ticks(x0, x1, 6).map((v) => `<text x="${X(v)}" y="${H - m.b + 14}" text-anchor="middle" class="chart-tick">${fmt(v)}</text>`).join('');
  const lines = series.map((s) => {
    const pts = s.points.filter((p) => Number.isFinite(p[1]));
    if (!pts.length) return '';
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    const dot = pts.length === 1 ? `<circle cx="${X(pts[0][0])}" cy="${Y(pts[0][1])}" r="3" fill="${s.color}"/>` : '';
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width ?? 1.8}" ${s.dashed ? 'stroke-dasharray="4 3"' : ''}><title>${escapeHtml(s.name)}</title></path>${dot}`;
  }).join('');
  const legend = options.legend === false ? '' : `<div class="chart-legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${escapeHtml(s.name)}</span>`).join('')}</div>`;
  return `<figure class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(options.title ?? '')}">
    <rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" class="chart-frame"/>
    ${grid}${xt}${lines}
    ${options.xLabel ? `<text x="${(W + m.l) / 2}" y="${H - 4}" text-anchor="middle" class="chart-label">${escapeHtml(options.xLabel)}</text>` : ''}
    ${options.yLabel ? `<text x="11" y="${(H - m.b + m.t) / 2}" text-anchor="middle" transform="rotate(-90 11 ${(H - m.b + m.t) / 2})" class="chart-label">${escapeHtml(options.yLabel)}</text>` : ''}
  </svg>${legend}</figure>`;
}

/** Horizontal bars. items: [{ label, value, color?, note? }]; options: { unit, max, width } */
export function barChart(items, options = {}) {
  const W = options.width ?? 420;
  const row = 22;
  const labelW = options.labelWidth ?? 120;
  const H = Math.max(row, items.length * row) + 6;
  const max = options.max ?? Math.max(1e-9, ...items.map((i) => i.value));
  const bars = items.map((item, i) => {
    const w = Math.max(1, ((W - labelW - 70) * item.value) / max);
    const y = 3 + i * row;
    return `<text x="${labelW - 6}" y="${y + 14}" text-anchor="end" class="chart-tick">${escapeHtml(item.label)}</text>
      <rect x="${labelW}" y="${y + 3}" width="${w.toFixed(1)}" height="${row - 8}" rx="3" fill="${item.color ?? 'var(--accent)'}"><title>${escapeHtml(`${item.label}: ${fmt(item.value)}${options.unit ?? ''}`)}</title></rect>
      <text x="${labelW + w + 5}" y="${y + 14}" class="chart-value">${escapeHtml(`${fmt(item.value)}${options.unit ?? ''}${item.note ? ` ${item.note}` : ''}`)}</text>`;
  }).join('');
  // Never drawn larger than a quarter over its own size: the labels keep a reading size in a wide view.
  return `<figure class="chart bars" style="max-width:${Math.round(W * 1.25)}px"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(options.title ?? '')}">${bars}</svg></figure>`;
}

/**
 * Confusion matrix (rows predicted, columns true; the last row and column are background).
 * Only classes that occur are shown when there are many (`compact`).
 */
export function confusionChart(matrix, names, options = {}) {
  const n = matrix.length;
  let keep = Array.from({ length: n }, (_, i) => i);
  if (options.compact !== false && n > 16) keep = keep.filter((i) => i === n - 1 || matrix[i].some((v) => v) || matrix.some((r) => r[i]));
  const normalize = options.normalize !== false;
  const colSum = keep.map((c) => matrix.reduce((s, r) => s + r[c], 0));
  const k = keep.length;
  const cell = Math.max(10, Math.min(28, Math.floor(360 / k)));
  const lab = 92;
  const W = lab + k * cell + 4;
  const H = lab + k * cell + 4;
  const label = (i) => (i === n - 1 ? 'background' : names[i] ?? String(i));
  let cells = '';
  keep.forEach((r, ri) => keep.forEach((c, ci) => {
    const v = matrix[r][c];
    const value = normalize ? (colSum[ci] ? v / colSum[ci] : 0) : v;
    const a = normalize ? value : value / Math.max(1, ...matrix.flat());
    cells += `<rect x="${lab + ci * cell}" y="${lab + ri * cell}" width="${cell - 1}" height="${cell - 1}" fill="var(--accent)" fill-opacity="${(0.06 + a * 0.94).toFixed(3)}"><title>${escapeHtml(`${label(r)} ← ${label(c)}: ${normalize ? value.toFixed(2) : v}`)}</title></rect>`;
    if (cell >= 22 && v) cells += `<text x="${lab + ci * cell + cell / 2}" y="${lab + ri * cell + cell / 2 + 3}" text-anchor="middle" class="chart-cell ${a > 0.55 ? 'on' : ''}">${normalize ? value.toFixed(1).replace(/^0/, '') : v}</text>`;
  }));
  const rows = keep.map((r, ri) => `<text x="${lab - 4}" y="${lab + ri * cell + cell / 2 + 3}" text-anchor="end" class="chart-tick">${escapeHtml(label(r).slice(0, 14))}</text>`).join('');
  const cols = keep.map((c, ci) => `<text x="0" y="0" transform="translate(${lab + ci * cell + cell / 2 + 3} ${lab - 4}) rotate(-60)" class="chart-tick">${escapeHtml(label(c).slice(0, 14))}</text>`).join('');
  return `<figure class="chart confusion"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(options.title ?? 'confusion matrix')}">${rows}${cols}${cells}
    <text x="${lab + (k * cell) / 2}" y="10" text-anchor="middle" class="chart-label">${escapeHtml(options.trueLabel ?? 'True')}</text>
    <text x="10" y="${lab + (k * cell) / 2}" text-anchor="middle" transform="rotate(-90 10 ${lab + (k * cell) / 2})" class="chart-label">${escapeHtml(options.predLabel ?? 'Predicted')}</text></svg></figure>`;
}

/** A tiny sparkline (status, lists). */
export function sparkline(values, { width = 80, height = 18, color = 'var(--accent)' } = {}) {
  if (values.length < 2) return '';
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * width).toFixed(1)},${(height - 1 - ((v - lo) / (hi - lo || 1)) * (height - 2)).toFixed(1)}`).join('');
  return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.5"/></svg>`;
}
