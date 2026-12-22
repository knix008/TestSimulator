// Charts as SVG in the element's own box (0, 0 to w × h). Data: labels and series [{ name, values }];
// colours by series (by slice, step or tile for charts of parts). Every kind is one entry of KINDS:
// a function that draws it in the box left by the title and the legend. A kind that needs more series
// than there are draws with what there is (a range from 0, a candle with no wick), so that the kind
// of a chart can be changed at any time. With el.mini only the shapes are drawn (the library's tiles).
import { fontStack } from './textlayout.js';

/** The kinds by family, as the library and the menus list them. */
export const CHART_GROUPS = {
  column: ['column', 'stacked', 'stacked100', 'roundColumn', 'histogram', 'lollipop', 'columnLine', 'pareto', 'waterfall', 'rangeColumn', 'dotColumn', 'bullet',
    'bar', 'stackedBar', 'stackedBar100', 'lollipopBar', 'rangeBar', 'dumbbell', 'butterfly', 'marimekko'],
  line: ['line', 'spline', 'stepLine', 'sparkline', 'area', 'splineArea', 'stepArea', 'stackedArea', 'stackedArea100', 'rangeArea', 'slope', 'dots'],
  round: ['pie', 'donut', 'explodedPie', 'halfDonut', 'doubleDonut', 'rose', 'radialBar', 'radar', 'radarFill', 'gauge', 'speedometer', 'progress'],
  other: ['scatter', 'bubble', 'candlestick', 'boxplot', 'progressBar', 'funnel', 'pyramid', 'treemap', 'heatmap', 'punchCard', 'waffle', 'pictogram'],
};
export const CHART_KINDS = Object.values(CHART_GROUPS).flat();

/** Charts of the parts of a whole (or one value per label): the first series, a colour per label. */
const PARTS = new Set(['pie', 'donut', 'explodedPie', 'halfDonut', 'rose', 'radialBar', 'funnel', 'pyramid', 'treemap', 'waffle', 'pictogram', 'progressBar']);
/** Charts with no legend: one value, or colours that do not stand for a series. */
const NO_LEGEND = new Set(['progress', 'gauge', 'speedometer', 'waterfall', 'pareto', 'candlestick', 'boxplot', 'heatmap', 'punchCard', 'scatter', 'bubble', 'sparkline', 'progressBar', 'radialBar']);

/**
 * What a new chart of a kind starts with: how many labels, and the values of each series.
 * labels: 'quarters' | 'parts' | 'one' | 'days'; names: the series' names are 'years' or the keys given.
 */
export function chartSample(kind) {
  const quarters = (...values) => ({ labels: 'quarters', values });
  const one = { labels: 'one', values: [[72]] };
  const samples = {
    line: quarters([12, 19, 14, 23], [8, 11, 15, 12]), waterfall: quarters([20, 12, -8, 9]), histogram: { labels: 'days', values: [[2, 6, 11, 14, 9, 5, 2]] },
    rangeColumn: quarters([4, 8, 6, 10], [12, 17, 13, 21]), columnLine: quarters([12, 19, 14, 23], [8, 11, 15, 12]), pareto: { labels: 'days', values: [[42, 27, 14, 8, 5, 3, 1]] },
    bullet: quarters([12, 19, 14, 23], [16, 17, 18, 20]), marimekko: quarters([12, 19, 14, 23], [8, 11, 15, 12], [5, 7, 6, 9]),
    sparkline: { labels: 'days', values: [[5, 9, 7, 12, 10, 15, 18]] }, slope: quarters([12, 19, 14, 23], [18, 11, 15, 12], [6, 9, 12, 17]),
    explodedPie: { labels: 'parts', values: [[45, 30, 25]] }, doubleDonut: { labels: 'parts', values: [[45, 30, 25], [30, 45, 25]] },
    radar: { labels: 'days', values: [[8, 6, 9, 5, 7, 8, 6], [5, 8, 6, 7, 4, 6, 9]] }, progress: one, gauge: one, speedometer: one,
    scatter: { labels: 'days', values: [[2, 5, 8, 11, 14, 17, 20], [6, 9, 8, 14, 13, 19, 18]] }, bubble: { labels: 'days', values: [[2, 5, 8, 11, 14, 17, 20], [8, 15, 6, 18, 11, 20, 9], [6, 12, 9, 20, 8, 14, 10]] },
    candlestick: { labels: 'days', values: [[20, 24, 22, 28, 26, 30, 33], [26, 27, 30, 31, 32, 36, 35], [18, 20, 21, 24, 23, 28, 29], [24, 22, 28, 26, 30, 33, 31]], names: ['open', 'high', 'low', 'close'] },
    boxplot: { labels: 'quarters', values: [[4, 6, 5, 8], [8, 11, 9, 13], [12, 15, 13, 17], [16, 19, 17, 21], [21, 25, 22, 27]], names: ['min', 'lower', 'median', 'upper', 'max'] },
    heatmap: { labels: 'days', values: [[3, 8, 5, 9, 6, 2, 1], [6, 4, 9, 7, 3, 5, 2], [9, 7, 4, 8, 10, 6, 4]] }, funnel: { labels: 'quarters', values: [[100, 68, 41, 22]] },
    progressBar: { labels: 'parts', values: [[82, 64, 45]] },
  };
  const same = { radarFill: 'radar', punchCard: 'heatmap', pyramid: 'funnel', radialBar: 'progressBar' };
  if (samples[same[kind] ?? kind]) return samples[same[kind] ?? kind];
  if (PARTS.has(kind)) return { labels: 'parts', values: [[45, 30, 25]] };
  if (/^stacked|^spline|^rangeArea$|^rangeBar$|^dumbbell$|^butterfly$|^dots$/.test(kind)) return kind.startsWith('range') || kind === 'dumbbell' ? samples.rangeColumn : samples.line;
  return quarters([12, 19, 14, 23]);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const sum = (list) => list.reduce((a, b) => a + b, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** A round step for the value axis: 1, 2 or 5 × 10ⁿ giving about 5 lines. */
function niceStep(max) {
  if (max <= 0) return 1;
  const raw = max / 5;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

const fmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 100) / 100));

// ───────────────────────── drawing

const rect = (x, y, w, h, fill, { r = 0, o = 1 } = {}) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(Math.max(0.5, w))}" height="${r2(Math.max(0.5, h))}" rx="${r2(r)}" fill="${esc(fill)}"${o < 1 ? ` fill-opacity="${r2(o)}"` : ''}/>`;
const dot = (x, y, r, fill, o = 1) => `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(Math.max(0.5, r))}" fill="${esc(fill)}"${o < 1 ? ` fill-opacity="${r2(o)}"` : ''}/>`;
const seg = (x1, y1, x2, y2, stroke, width, o = 1) => `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="${esc(stroke)}" stroke-width="${r2(width)}"${o < 1 ? ` stroke-opacity="${r2(o)}"` : ''}/>`;
const stroked = (d, stroke, width) => `<path d="${d}" fill="none" stroke="${esc(stroke)}" stroke-width="${r2(width)}" stroke-linejoin="round" stroke-linecap="round"/>`;
const filled = (d, fill, o = 1, extra = '') => `<path d="${d}" fill="${esc(fill)}"${o < 1 ? ` fill-opacity="${r2(o)}"` : ''}${extra}/>`;
const barRound = (thick) => Math.min(thick / 4, 6);

/** The path through points: straight, in steps or as a smooth curve (`first`: M to begin, L to go on). */
function pathOf(pts, how = 'line', first = 'M') {
  return pts.map(([x, y], i) => {
    if (!i) return `${first}${r2(x)} ${r2(y)}`;
    const [px, py] = pts[i - 1];
    const mid = r2((px + x) / 2);
    if (how === 'step') return `H${mid}V${r2(y)}H${r2(x)}`;
    if (how === 'spline') return `C${mid} ${r2(py)} ${mid} ${r2(y)} ${r2(x)} ${r2(y)}`;
    return `L${r2(x)} ${r2(y)}`;
  }).join('');
}

/** A slice of a ring (or of a disc when `inner` is 0) between two angles. */
function slice(cx, cy, r, inner, a0, a1) {
  const full = a1 - a0 >= Math.PI * 2 - 0.001;
  const end = full ? a0 + Math.PI * 2 - 0.001 : a1;
  const large = end - a0 > Math.PI ? 1 : 0;
  const p = (a, rr) => `${r2(cx + Math.cos(a) * rr)} ${r2(cy + Math.sin(a) * rr)}`;
  return inner > 0
    ? `M${p(a0, r)}A${r2(r)} ${r2(r)} 0 ${large} 1 ${p(end, r)}L${p(end, inner)}A${r2(inner)} ${r2(inner)} 0 ${large} 0 ${p(a0, inner)}Z`
    : `M${r2(cx)} ${r2(cy)}L${p(a0, r)}A${r2(r)} ${r2(r)} 0 ${large} 1 ${p(end, r)}Z`;
}

/** The value axis (left, or along the bottom when horizontal), its lines, and the labels of the other one. */
function axes(c, { min = 0, max, horizontal = false, percent = false, labels = c.labels, ticks = null, band: bands = null, extra = 0 }) {
  const { size, color, text, el } = c;
  const show = (v) => `${fmt(v)}${percent ? '%' : ''}`;
  const step = percent ? 25 : niceStep(Math.max(1e-9, max) - Math.min(0, min));
  const high = percent ? 100 : Math.max(step, Math.ceil(Math.max(1e-9, max) / step - 1e-9) * step);
  const low = Math.floor(Math.min(0, min) / step + 1e-9) * step;
  const axisW = horizontal ? Math.min(c.w * 0.35, size * 0.6 * Math.max(3, ...labels.map((l) => String(l ?? '').length))) : size * 0.6 * Math.max(2, show(high).length + 1);
  const left = c.mini ? c.left : axisW + size * 0.4;
  const right = c.mini ? c.right : c.w - size * 0.5 - extra;
  const top = c.mini ? c.top : c.top + size * 0.4;
  const bottom = c.mini ? c.bottom : c.bottom - (horizontal ? size * 1.4 : size * 1.6);
  const pw = Math.max(1, right - left);
  const ph = Math.max(1, bottom - top);
  const span = high - low || 1;
  const at = horizontal ? (v) => left + ((v - low) / span) * pw : (v) => bottom - ((v - low) / span) * ph;
  let out = '';
  if (!c.mini) for (let v = low; v <= high + step / 2; v += step) {
    const p = at(v);
    if (el.grid) out += horizontal ? seg(p, top, p, bottom, color, 1, 0.15) : seg(left, p, right, p, color, 1, 0.15);
    out += horizontal ? text(p, bottom + size * 0.8, show(v), { sz: size * 0.8 }) : text(left - size * 0.4, p, show(v), { anchor: 'end', sz: size * 0.8 });
  }
  const n = bands ?? c.n;
  const band = (horizontal ? ph : pw) / n;
  const mid = (i) => (horizontal ? top : left) + band * (i + 0.5);
  if (ticks) for (const v of ticks) out += text(left + (v.at * pw), bottom + size * 0.9, v.label, { sz: size * 0.8 });
  else labels.slice(0, n).forEach((label, i) => {
    out += horizontal ? text(left - size * 0.4, mid(i), label, { anchor: 'end', sz: size * 0.85 }) : text(mid(i), bottom + size * 0.9, label, { sz: size * 0.85 });
  });
  out += horizontal ? seg(at(0), top, at(0), bottom, color, 1, 0.5) : seg(left, at(0), right, at(0), color, 1, 0.5);
  return { out, at, mid, band, left, right, top, bottom, pw, ph, low, high };
}

// ───────────────────────── columns and bars

const allValues = (c) => c.series.flatMap((s) => (s.values ?? []).map(num));
const sumsOf = (c) => Array.from({ length: c.n }, (_, i) => sum(c.series.map((s, k) => Math.max(0, c.val(k, i)))));

/** Side by side or stacked, upright or lying, as values or as shares of 100. */
function bars(c, { horizontal = false, stacked = false, percent = false, round = false, gap = 0.28, only = c.series.length } = {}) {
  const sums = sumsOf(c);
  const values = allValues(c);
  const a = axes(c, { horizontal, percent, min: stacked ? 0 : Math.min(...values, 0), max: percent ? 100 : stacked ? Math.max(...sums) : Math.max(...values, 0) });
  let { out } = a;
  const groups = stacked ? 1 : Math.max(1, only);
  const wide = a.band * (1 - gap);
  const one = wide / groups;
  for (let i = 0; i < c.n; i += 1) {
    let base = 0;
    for (let k = 0; k < only; k += 1) {
      const raw = c.val(k, i);
      const v = percent ? (Math.max(0, raw) / (sums[i] || 1)) * 100 : raw;
      const from = stacked ? base : 0;
      const to = stacked ? base + Math.max(0, v) : v;
      base = to;
      const thick = stacked ? wide : one * (gap ? 0.9 : 0.98);
      const side = a.mid(i) - wide / 2 + (stacked ? 0 : one * k);
      const [p, q] = [a.at(Math.min(from, to)), a.at(Math.max(from, to))];
      const r = round ? thick / 2 : gap ? barRound(thick) : 0;
      out += horizontal ? rect(p, side, q - p, thick, c.tint(k), { r }) : rect(side, q, thick, p - q, c.tint(k), { r });
      if (c.el.values && (!stacked || v > 0)) {
        const label = percent ? `${Math.round(v)}%` : fmt(v);
        if (stacked) out += c.text(horizontal ? (p + q) / 2 : side + thick / 2, horizontal ? side + thick / 2 : (p + q) / 2, label, { sz: c.size * 0.8, fill: '#ffffff' });
        else out += horizontal ? c.text(q + c.size * 0.3, side + thick / 2, label, { anchor: 'start', sz: c.size * 0.8 }) : c.text(side + thick / 2, q - c.size * 0.6, label, { sz: c.size * 0.8 });
      }
    }
  }
  return { out, a };
}

/** A stick with a ball at its end. */
function lollipop(c, horizontal) {
  const values = allValues(c);
  const a = axes(c, { horizontal, min: Math.min(...values, 0), max: Math.max(...values, 0) });
  let { out } = a;
  const m = Math.max(1, c.series.length);
  c.each((v, k, i) => {
    const p = a.mid(i) + ((k + 0.5) / m - 0.5) * a.band * 0.7;
    const r = Math.max(c.mini ? 2 : 3, Math.min(a.band / m / 3, c.size * 0.55));
    out += horizontal ? seg(a.at(0), p, a.at(v), p, c.tint(k), r * 0.45) + dot(a.at(v), p, r, c.tint(k)) : seg(p, a.at(0), p, a.at(v), c.tint(k), r * 0.45) + dot(p, a.at(v), r, c.tint(k));
    if (c.el.values) out += horizontal ? c.text(a.at(v) + r + c.size * 0.3, p, fmt(v), { anchor: 'start', sz: c.size * 0.8 }) : c.text(p, a.at(v) - r - c.size * 0.5, fmt(v), { sz: c.size * 0.8 });
  });
  return out;
}

/** From the first series to the second: floating bars, or two balls with a line between. */
function ranges(c, { horizontal = false, balls = false } = {}) {
  const pair = (i) => (c.series.length > 1 ? [c.val(0, i), c.val(1, i)] : [0, c.val(0, i)]);
  const values = Array.from({ length: c.n }, (_, i) => pair(i)).flat();
  const a = axes(c, { horizontal, min: Math.min(...values, 0), max: Math.max(...values, 0) });
  let { out } = a;
  const thick = a.band * 0.5;
  for (let i = 0; i < c.n; i += 1) {
    const [x, y] = pair(i).map(a.at);
    const m = a.mid(i);
    if (balls) {
      const r = Math.max(c.mini ? 2 : 4, Math.min(a.band * 0.2, c.size * 0.5));
      out += horizontal ? seg(x, m, y, m, c.color, r * 0.6, 0.35) + dot(x, m, r, c.tint(0)) + dot(y, m, r, c.tint(1)) : seg(m, x, m, y, c.color, r * 0.6, 0.35) + dot(m, x, r, c.tint(0)) + dot(m, y, r, c.tint(1));
    } else out += horizontal ? rect(Math.min(x, y), m - thick / 2, Math.abs(y - x), thick, c.tint(i % 2 ? 1 : 0), { r: barRound(thick) }) : rect(m - thick / 2, Math.min(x, y), thick, Math.abs(y - x), c.tint(0), { r: barRound(thick) });
    if (c.el.values) out += horizontal ? c.text(Math.max(x, y) + c.size * 0.8, m, pair(i).map(fmt).join('–'), { anchor: 'start', sz: c.size * 0.75 }) : c.text(m, Math.min(x, y) - c.size * 0.7, pair(i).map(fmt).join('–'), { sz: c.size * 0.75 });
  }
  return out;
}

// ───────────────────────── lines and areas

const AREA_HOW = { splineArea: 'spline', stepArea: 'step', spline: 'spline', stepLine: 'step' };

function lines(c, { area = false, stacked = false, percent = false, how = 'line', marks = true, line = true } = {}) {
  const sums = sumsOf(c);
  const values = allValues(c);
  const a = axes(c, { percent, min: stacked ? 0 : Math.min(...values, 0), max: percent ? 100 : stacked ? Math.max(...sums) : Math.max(...values, 0) });
  let { out } = a;
  let under = Array(c.n).fill(0);
  c.series.forEach((s, k) => {
    const worth = Array.from({ length: c.n }, (_, i) => (percent ? (Math.max(0, c.val(k, i)) / (sums[i] || 1)) * 100 : c.val(k, i)));
    const upper = worth.map((v, i) => (stacked ? under[i] + Math.max(0, v) : v));
    const pts = upper.map((v, i) => [a.mid(i), a.at(v)]);
    if (area) {
      const back = under.map((v, i) => [a.mid(i), a.at(stacked ? v : 0)]).reverse();
      out += filled(`${pathOf(pts, how)}${pathOf(back, how, 'L')}Z`, c.tint(k), stacked ? 0.75 : 0.3);
    }
    if (line) out += stroked(pathOf(pts, how), c.tint(k), c.stroke);
    if (marks) for (const [x, y] of pts) out += dot(x, y, line ? Math.max(c.mini ? 1.4 : 2.5, c.size * 0.25) : Math.max(2.2, c.size * 0.4), c.tint(k));
    if (c.el.values) pts.forEach(([x, y], i) => { out += c.text(x, y - c.size * 0.8, `${fmt(worth[i])}${percent ? '%' : ''}`, { sz: c.size * 0.8 }); });
    if (stacked) under = upper;
  });
  return out;
}

// ───────────────────────── round charts

const disc = (c, half = false) => {
  const r = Math.max(4, Math.min(c.right - c.left, (c.bottom - c.top) * (half ? 2 : 1)) / 2 - (c.mini ? 0 : c.size * 0.2));
  const cy = half ? (c.top + c.bottom) / 2 + r / 2 : (c.top + c.bottom) / 2;
  return { cx: (c.left + c.right) / 2, cy, r: half ? Math.min(r, c.bottom - c.top - (c.mini ? 0 : c.size * 0.4)) : r };
};

/** Slices of a disc or a ring. */
function pie(c, { inner = 0, half = false, apart = 0, k = 0, outer = 1, labelled = true } = {}) {
  const { cx, cy, r: R } = disc(c, half);
  const r = R * outer * (1 - apart);
  const values = (c.series[k]?.values ?? []).map((v) => Math.max(0, num(v)));
  const total = sum(values) || 1;
  const turn = half ? Math.PI : Math.PI * 2;
  let a0 = half ? -Math.PI : -Math.PI / 2;
  let out = '';
  values.forEach((v, i) => {
    const share = v / total;
    if (share <= 0) return;
    const a1 = a0 + share * turn;
    const m = (a0 + a1) / 2;
    const [dx, dy] = [Math.cos(m) * R * apart, Math.sin(m) * R * apart];
    out += filled(slice(cx + dx, cy + dy, r, R * inner, a0, a1), c.tint(i), 1, ` stroke="${esc(c.paper)}" stroke-width="${r2(Math.max(c.mini ? 0.6 : 1, r * 0.01))}"`);
    if (c.el.values && labelled) {
      const lr = inner ? (r + R * inner) / 2 : r * 0.62;
      out += c.text(cx + dx + Math.cos(m) * lr, cy + dy + Math.sin(m) * lr, `${Math.round(share * 100)}%`, { weight: 700, fill: '#ffffff', sz: c.size * 0.85 });
    }
    a0 = a1;
  });
  return out;
}

/** An arc drawn as a thick line: `from` and `to` as parts of the way round. */
const arc = (cx, cy, r, width, from, to, stroke, o = 1) => {
  const a0 = from * Math.PI * 2 - Math.PI / 2;
  const a1 = Math.min(to, from + 0.9999) * Math.PI * 2 - Math.PI / 2;
  return `<path d="M${r2(cx + Math.cos(a0) * r)} ${r2(cy + Math.sin(a0) * r)}A${r2(r)} ${r2(r)} 0 ${to - from > 0.5 ? 1 : 0} 1 ${r2(cx + Math.cos(a1) * r)} ${r2(cy + Math.sin(a1) * r)}" fill="none" stroke="${esc(stroke)}" stroke-width="${r2(width)}" stroke-linecap="round"${o < 1 ? ` stroke-opacity="${o}"` : ''}/>`;
};
const percentOf = (c) => clamp(c.val(0, 0), 0, 100);

function radar(c, fill) {
  const { cx, cy, r: R } = disc(c);
  const r = R - (c.mini ? 0 : c.size * 1.1);
  const n = Math.max(3, c.n);
  const max = Math.max(1e-9, ...allValues(c));
  const at = (i, share) => { const a = (i / n) * Math.PI * 2 - Math.PI / 2; return [cx + Math.cos(a) * r * share, cy + Math.sin(a) * r * share]; };
  const ring = (share) => `${pathOf(Array.from({ length: n }, (_, i) => at(i, share)))}Z`;
  let out = '';
  for (const share of c.mini ? [0.5, 1] : [0.25, 0.5, 0.75, 1]) out += `<path d="${ring(share)}" fill="none" stroke="${esc(c.color)}" stroke-opacity="0.22" stroke-width="${c.mini ? 0.8 : 1}"/>`;
  for (let i = 0; i < n; i += 1) {
    const [x, y] = at(i, 1);
    if (!c.mini) out += seg(cx, cy, x, y, c.color, 1, 0.15);
    const [lx, ly] = at(i, 1 + (c.size * 0.8) / r);
    out += c.text(lx, ly, c.labels[i] ?? '', { sz: c.size * 0.8 });
  }
  c.series.forEach((s, k) => {
    const pts = Array.from({ length: n }, (_, i) => at(i, Math.max(0, c.val(k, i)) / max));
    const d = `${pathOf(pts)}Z`;
    if (fill) out += filled(d, c.tint(k), 0.32);
    out += stroked(d, c.tint(k), c.stroke * 0.8);
    if (!c.mini) pts.forEach(([x, y], i) => { out += dot(x, y, Math.max(2, c.size * 0.2), c.tint(k)); if (c.el.values) out += c.text(x, y - c.size * 0.6, fmt(c.val(k, i)), { sz: c.size * 0.7 }); });
  });
  return out;
}

// ───────────────────────── steps, tiles and grids

/** Steps one under another, each as wide as its value (funnel) or evenly wider to the bottom (pyramid). */
function steps(c, even) {
  const values = c.parts;
  const n = Math.max(1, values.length);
  const max = Math.max(1e-9, ...values);
  const gap = c.mini ? 1 : 3;
  const h = (c.bottom - c.top) / n;
  const w = (c.right - c.left) * (c.mini ? 1 : 0.86);
  const cx = (c.left + c.right) / 2;
  const share = (i) => (even ? i / n : (values[Math.min(i, n - 1)] ?? 0) / max);
  return values.map((v, i) => {
    const [a, b] = [share(i) * w / 2, share(i + 1) * w / 2];
    const y = c.top + h * i;
    const label = [c.labels[i], c.el.values ? fmt(v) : ''].filter((x) => String(x ?? '').trim()).join(' · ');
    return filled(`M${r2(cx - a)} ${r2(y)}H${r2(cx + a)}L${r2(cx + b)} ${r2(y + h - gap)}H${r2(cx - b)}Z`, c.tint(i)) + c.text(cx, y + (h - gap) * (even && !i ? 0.68 : 0.5), label, { weight: 700, fill: '#ffffff', sz: Math.min(c.size * 0.85, h * 0.5) });
  }).join('');
}

/** Tiles whose areas are the values: the rest is halved again and again along its longer side. */
function treemap(c) {
  const items = c.parts.map((v, i) => ({ v: Math.max(0, v), i })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  let out = '';
  const place = (list, x, y, w, h) => {
    if (!list.length) return;
    if (list.length === 1) {
      const { i, v } = list[0];
      const g = c.mini ? 0.7 : 2;
      out += rect(x + g / 2, y + g / 2, w - g, h - g, c.tint(i), { r: c.mini ? 1 : 4 });
      if (w > c.size * 2 && h > c.size) out += c.text(x + w / 2, y + h / 2 - (c.el.values && h > c.size * 2.4 ? c.size * 0.55 : 0), c.labels[i] ?? '', { weight: 700, fill: '#ffffff', sz: c.size * 0.9 }) + (c.el.values && h > c.size * 2.4 ? c.text(x + w / 2, y + h / 2 + c.size * 0.65, fmt(v), { fill: '#ffffff', sz: c.size * 0.8 }) : '');
      return;
    }
    const total = sum(list.map((l) => l.v));
    let cut = 1;
    let part = list[0].v;
    while (cut < list.length - 1 && part + list[cut].v <= total / 2) { part += list[cut].v; cut += 1; }
    const share = part / total;
    if (w >= h) { place(list.slice(0, cut), x, y, w * share, h); place(list.slice(cut), x + w * share, y, w * (1 - share), h); } else { place(list.slice(0, cut), x, y, w, h * share); place(list.slice(cut), x, y + h * share, w, h * (1 - share)); }
  };
  place(items, c.left, c.top, c.right - c.left, c.bottom - c.top);
  return out;
}

/** A row per series, a column per label: a shade (heat map) or a ball (punch card) per value. */
function matrix(c, balls) {
  const rows = Math.max(1, c.series.length);
  const nameW = c.mini ? 0 : Math.min(c.w * 0.25, c.size * 0.6 * Math.max(0, ...c.series.map((s) => String(s.name ?? '').length)) + c.size * 0.4);
  const left = c.left + nameW;
  const bottom = c.bottom - (c.mini ? 0 : c.size * 1.5);
  const cw = (c.right - left) / c.n;
  const ch = (bottom - c.top) / rows;
  const max = Math.max(1e-9, ...allValues(c));
  let out = '';
  c.each((v, k, i) => {
    const share = clamp(v / max, 0, 1);
    const [x, y] = [left + cw * i, c.top + ch * k];
    out += balls ? dot(x + cw / 2, y + ch / 2, (Math.min(cw, ch) / 2) * 0.92 * Math.sqrt(share), c.tint(k), 0.85) : rect(x + 1, y + 1, cw - 2, ch - 2, c.tint(0), { r: c.mini ? 0.8 : 3, o: 0.12 + share * 0.88 });
    if (c.el.values) out += c.text(x + cw / 2, y + ch / 2, fmt(v), { sz: c.size * 0.8, fill: share > 0.5 ? '#ffffff' : c.color });
  });
  c.series.forEach((s, k) => { out += c.text(left - c.size * 0.4, c.top + ch * (k + 0.5), s.name, { anchor: 'end', sz: c.size * 0.8 }); });
  c.labels.slice(0, c.n).forEach((l, i) => { out += c.text(left + cw * (i + 0.5), bottom + c.size * 0.8, l, { sz: c.size * 0.8 }); });
  return out;
}

/** The first series across, the second up (and the third as the size of the ball). */
function points(c, sized) {
  const xs = Array.from({ length: c.n }, (_, i) => (c.series.length > 1 ? c.val(0, i) : i + 1));
  const ys = Array.from({ length: c.n }, (_, i) => c.val(c.series.length > 1 ? 1 : 0, i));
  const zs = Array.from({ length: c.n }, (_, i) => (sized ? Math.max(0, c.val(Math.min(2, Math.max(0, c.series.length - 1)), i)) : 1));
  const step = niceStep(Math.max(1, ...xs) - Math.min(0, ...xs));
  const low = Math.floor(Math.min(0, ...xs) / step) * step;
  const high = Math.ceil((Math.max(1, ...xs) + (sized ? step / 2 : 0)) / step) * step;
  const ticks = [];
  for (let v = low; v <= high + step / 2; v += step) ticks.push({ at: (v - low) / (high - low), label: fmt(v) });
  const a = axes(c, { min: Math.min(...ys, 0), max: Math.max(...ys) * (sized ? 1.15 : 1), ticks });
  const zMax = Math.max(1e-9, ...zs);
  const big = Math.min(a.pw, a.ph) * (c.mini ? 0.2 : 0.11);
  return a.out + xs.map((x, i) => {
    const px = a.left + ((x - low) / (high - low)) * a.pw;
    const r = sized ? Math.max(1.5, big * Math.sqrt(zs[i] / zMax)) : Math.max(c.mini ? 1.9 : 3, c.size * 0.35);
    return dot(px, a.at(ys[i]), r, c.tint(sized ? i : 0), sized ? 0.7 : 0.9) + (c.el.values ? c.text(px, a.at(ys[i]) - r - c.size * 0.5, c.labels[i] ?? fmt(ys[i]), { sz: c.size * 0.75 }) : '');
  }).join('');
}

/** Boxes with wicks: open, high, low, close; or minimum, quartiles and maximum. */
function wicks(c, candle) {
  const get = (i) => {
    const v = c.series.map((_, k) => c.val(k, i));
    if (candle) { const [o = 0, h = o, l = Math.min(0, o), e = h] = v; return { low: l, a: o, b: e, high: h, mid: null, up: e >= o }; }
    const s = [...v].sort((x, y) => x - y);
    const q = (p) => s[Math.round((s.length - 1) * p)] ?? 0;
    return { low: s.length > 1 ? s[0] : 0, a: s.length > 1 ? q(0.25) : 0, mid: q(0.5), b: q(0.75), high: q(1), up: true };
  };
  const all = Array.from({ length: c.n }, (_, i) => get(i));
  const a = axes(c, { min: Math.min(0, ...all.map((x) => x.low)), max: Math.max(...all.map((x) => x.high)) });
  const thick = a.band * 0.5;
  const thin = Math.max(1, c.stroke * 0.55);
  return a.out + all.map((b, i) => {
    const m = a.mid(i);
    const tint = c.tint(candle ? (b.up ? 0 : 1) : i);
    const [y0, y1] = [a.at(Math.max(b.a, b.b)), a.at(Math.min(b.a, b.b))];
    return seg(m, a.at(b.high), m, a.at(b.low), tint, thin) + rect(m - thick / 2, y0, thick, y1 - y0, tint, { r: c.mini ? 0.5 : 2, o: candle ? 1 : 0.6 })
      + (candle ? '' : seg(m - thick / 2, a.at(b.mid), m + thick / 2, a.at(b.mid), c.color, thin * 1.3) + seg(m - thick / 4, a.at(b.high), m + thick / 4, a.at(b.high), tint, thin) + seg(m - thick / 4, a.at(b.low), m + thick / 4, a.at(b.low), tint, thin))
      + (c.el.values ? c.text(m, a.at(b.high) - c.size * 0.6, fmt(candle ? b.b : b.mid), { sz: c.size * 0.75 }) : '');
  }).join('');
}

// ───────────────────────── every kind

const KINDS = {
  column: (c) => bars(c).out,
  bar: (c) => bars(c, { horizontal: true }).out,
  stacked: (c) => bars(c, { stacked: true }).out,
  stackedBar: (c) => bars(c, { stacked: true, horizontal: true }).out,
  stacked100: (c) => bars(c, { stacked: true, percent: true }).out,
  stackedBar100: (c) => bars(c, { stacked: true, percent: true, horizontal: true }).out,
  roundColumn: (c) => bars(c, { round: true, gap: 0.45 }).out,
  histogram: (c) => bars(c, { gap: 0 }).out,
  lollipop: (c) => lollipop(c, false),
  lollipopBar: (c) => lollipop(c, true),
  rangeColumn: (c) => ranges(c),
  rangeBar: (c) => ranges(c, { horizontal: true }),
  dumbbell: (c) => ranges(c, { horizontal: true, balls: true }),
  /** Columns, and the last series as a line over them. */
  columnLine: (c) => {
    const last = c.series.length - 1;
    const { out, a } = bars(c, { only: Math.max(1, last) });
    if (last < 1) return out;
    const pts = Array.from({ length: c.n }, (_, i) => [a.mid(i), a.at(c.val(last, i))]);
    return out + stroked(pathOf(pts), c.tint(last), c.stroke) + pts.map(([x, y]) => dot(x, y, Math.max(c.mini ? 1.5 : 2.5, c.size * 0.28), c.tint(last))).join('');
  },
  /** The largest first, and how much of the whole they make up together. */
  pareto: (c) => {
    const order = c.parts.map((v, i) => ({ v: Math.max(0, v), label: c.labels[i] ?? '' })).sort((x, y) => y.v - x.v);
    const total = sum(order.map((o) => o.v)) || 1;
    const a = axes(c, { percent: true, max: 100, labels: order.map((o) => o.label), band: Math.max(1, order.length) });
    let { out } = a;
    let run = 0;
    const pts = order.map((o, i) => {
      const share = (o.v / total) * 100;
      run += share;
      const w = a.band * 0.76;
      out += rect(a.mid(i) - w / 2, a.at(share), w, a.at(0) - a.at(share), c.tint(0), { r: barRound(w) });
      if (c.el.values) out += c.text(a.mid(i), a.at(share) - c.size * 0.6, fmt(o.v), { sz: c.size * 0.75 });
      return [a.mid(i), a.at(run)];
    });
    return out + stroked(pathOf(pts), c.tint(1), c.stroke) + pts.map(([x, y]) => dot(x, y, Math.max(1.4, c.size * 0.22), c.tint(1))).join('');
  },
  /** Each value goes on from where the one before ended; the last column is the total. */
  waterfall: (c) => {
    const values = c.parts;
    const ends = values.reduce((list, v) => [...list, (list.at(-1) ?? 0) + v], []);
    const total = ends.at(-1) ?? 0;
    const a = axes(c, { min: Math.min(0, ...ends), max: Math.max(0, ...ends), labels: [...c.labels.slice(0, values.length), 'Σ'], band: values.length + 1 });
    const w = a.band * 0.7;
    return a.out + [...values, total].map((v, i) => {
      const from = i === values.length ? 0 : ends[i] - v;
      const [p, q] = [a.at(Math.max(from, from + v)), a.at(Math.min(from, from + v))];
      return rect(a.mid(i) - w / 2, p, w, q - p, c.tint(i === values.length ? 2 : v < 0 ? 1 : 0), { r: barRound(w) / 2 })
        + (i < values.length ? seg(a.mid(i) + w / 2, a.at(ends[i]), a.mid(i + 1) - w / 2, a.at(ends[i]), c.color, 1, 0.4) : '') + (c.el.values ? c.text(a.mid(i), p - c.size * 0.6, fmt(v), { sz: c.size * 0.8 }) : '');
    }).join('');
  },
  /** Columns of balls: one ball for each step of the axis. */
  dotColumn: (c) => {
    const values = allValues(c);
    const a = axes(c, { max: Math.max(...values, 0) });
    const m = Math.max(1, c.series.length);
    const each = (a.high - a.low) / 10;
    const r = Math.min(a.ph / 20, (a.band * 0.8) / m / 2) * 0.86;
    let { out } = a;
    c.each((v, k, i) => {
      const x = a.mid(i) + ((k + 0.5) / m - 0.5) * a.band * 0.8;
      for (let j = 0; j < Math.round(Math.max(0, v) / each); j += 1) out += dot(x, a.at(each * (j + 0.5)), r, c.tint(k));
      if (c.el.values) out += c.text(x, a.at(v) - c.size * 0.7, fmt(v), { sz: c.size * 0.8 });
    });
    return out;
  },
  /** The first series as bars, the second as the goal marked across each. */
  bullet: (c) => {
    const a = axes(c, { horizontal: true, max: Math.max(...allValues(c), 0) });
    const w = a.band * 0.62;
    let { out } = a;
    for (let i = 0; i < c.n; i += 1) {
      const y = a.mid(i);
      out += rect(a.left, y - w / 2, a.pw, w, c.tint(0), { r: c.mini ? 0.5 : 3, o: 0.18 }) + rect(a.left, y - w / 5, a.at(c.val(0, i)) - a.left, w * 0.4, c.tint(0));
      if (c.series.length > 1) out += rect(a.at(c.val(1, i)) - c.stroke / 2, y - w * 0.42, Math.max(1.4, c.stroke), w * 0.84, c.tint(1));
      if (c.el.values) out += c.text(a.at(c.val(0, i)) - c.size * 0.3, y, fmt(c.val(0, i)), { anchor: 'end', fill: '#ffffff', sz: Math.min(c.size * 0.75, w * 0.38) });
    }
    return out;
  },
  /** Two series back to back (a population pyramid). */
  butterfly: (c) => {
    const nameW = c.mini ? 1.5 : Math.min(c.w * 0.25, c.size * 0.6 * Math.max(2, ...c.labels.map((l) => String(l ?? '').length))) + c.size;
    const cx = (c.left + c.right) / 2;
    const half = (c.right - c.left - nameW) / 2 - (c.el.values && !c.mini ? c.size * 1.6 : 0);
    const max = Math.max(1e-9, ...allValues(c).map(Math.abs));
    const band = (c.bottom - c.top) / c.n;
    let out = '';
    for (let i = 0; i < c.n; i += 1) {
      const y = c.top + band * (i + 0.5);
      out += c.text(cx, y, c.labels[i] ?? '', { sz: c.size * 0.85 });
      for (const k of [0, 1]) {
        const v = Math.abs(c.val(k, i));
        const w = (v / max) * half;
        const x = k ? cx + nameW / 2 : cx - nameW / 2 - w;
        out += rect(x, y - band * 0.36, w, band * 0.72, c.tint(k), { r: barRound(band * 0.72) });
        if (c.el.values) out += c.text(k ? x + w + c.size * 0.3 : x - c.size * 0.3, y, fmt(v), { anchor: k ? 'start' : 'end', sz: c.size * 0.8 });
      }
    }
    return out;
  },
  /** Stacked shares whose columns are as wide as their totals. */
  marimekko: (c) => {
    const sums = sumsOf(c);
    const total = sum(sums) || 1;
    const bottom = c.bottom - (c.mini ? 0 : c.size * 1.5);
    let x = c.left;
    let out = '';
    sums.forEach((s, i) => {
      const w = (s / total) * (c.right - c.left);
      let y = bottom;
      c.series.forEach((_, k) => {
        const h = (Math.max(0, c.val(k, i)) / (s || 1)) * (bottom - c.top);
        y -= h;
        if (h > 0) out += rect(x + 1, y + 1, w - 2, h - 2, c.tint(k), { r: c.mini ? 0.5 : 2 }) + (c.el.values && w > c.size * 2 && h > c.size ? c.text(x + w / 2, y + h / 2, fmt(c.val(k, i)), { fill: '#ffffff', sz: c.size * 0.8 }) : '');
      });
      out += c.text(x + w / 2, bottom + c.size * 0.8, c.labels[i] ?? '', { sz: c.size * 0.85 });
      x += w;
    });
    return out;
  },

  line: (c) => lines(c),
  spline: (c) => lines(c, { how: AREA_HOW.spline }),
  stepLine: (c) => lines(c, { how: AREA_HOW.stepLine, marks: false }),
  dots: (c) => lines(c, { line: false }),
  area: (c) => lines(c, { area: true }),
  splineArea: (c) => lines(c, { area: true, how: AREA_HOW.splineArea, marks: false }),
  stepArea: (c) => lines(c, { area: true, how: AREA_HOW.stepArea, marks: false }),
  stackedArea: (c) => lines(c, { area: true, stacked: true, marks: false }),
  stackedArea100: (c) => lines(c, { area: true, stacked: true, percent: true, marks: false }),
  /** The band between the first two series. */
  rangeArea: (c) => {
    if (c.series.length < 2) return lines(c, { area: true });
    const values = [0, 1].flatMap((k) => Array.from({ length: c.n }, (_, i) => c.val(k, i)));
    const a = axes(c, { min: Math.min(...values, 0), max: Math.max(...values, 0) });
    const [p, q] = [0, 1].map((k) => Array.from({ length: c.n }, (_, i) => [a.mid(i), a.at(c.val(k, i))]));
    return `${a.out}${filled(`${pathOf(q)}${pathOf([...p].reverse(), 'line', 'L')}Z`, c.tint(0), 0.3)}${stroked(pathOf(p), c.tint(0), c.stroke)}${stroked(pathOf(q), c.tint(1), c.stroke)}`
      + (c.el.values ? [p, q].flatMap((pts, k) => pts.map(([x, y], i) => c.text(x, y + (k ? -1 : 1) * c.size * 0.8, fmt(c.val(k, i)), { sz: c.size * 0.8 }))).join('') : '');
  },
  /** The line alone, with the last value. */
  sparkline: (c) => {
    const side = c.mini ? 2 : c.size * 0.6;
    const tail = c.mini ? 3 : c.size * 3;
    const values = allValues(c);
    const [lo, hi] = [Math.min(...values), Math.max(...values)];
    return c.series.map((_, k) => {
      const pts = Array.from({ length: c.n }, (_v, i) => [c.left + side + ((c.right - c.left - side - tail) * i) / Math.max(1, c.n - 1), c.bottom - side - ((c.val(k, i) - lo) / (hi - lo || 1)) * (c.bottom - c.top - side * 2)]);
      const [x, y] = pts.at(-1);
      return stroked(pathOf(pts), c.tint(k), c.stroke * 1.2) + dot(x, y, Math.max(2.2, c.size * 0.4), c.tint(k)) + c.text(x + c.size * 0.8, y, fmt(c.val(k, c.n - 1)), { anchor: 'start', weight: 700, sz: c.size });
    }).join('');
  },
  /** The first and the last value of each series, joined. */
  slope: (c) => {
    const values = c.series.flatMap((_, k) => [c.val(k, 0), c.val(k, c.n - 1)]);
    const [lo, hi] = [Math.min(...values), Math.max(...values)];
    const side = c.mini ? 3 : c.size * 3;
    const [x0, x1] = [c.left + side, c.right - side];
    const [t, b] = [c.top + (c.mini ? 2 : c.size), c.bottom - (c.mini ? 2 : c.size * 2)];
    const y = (v) => b - ((v - lo) / (hi - lo || 1)) * (b - t);
    return `${seg(x0, t - 2, x0, b + 2, c.color, 1, 0.3)}${seg(x1, t - 2, x1, b + 2, c.color, 1, 0.3)}${c.text(x0, b + c.size * 1.2, c.labels[0] ?? '', { sz: c.size * 0.85 })}${c.text(x1, b + c.size * 1.2, c.labels[c.n - 1] ?? '', { sz: c.size * 0.85 })}`
      + c.series.map((_, k) => {
        const [p, q] = [c.val(k, 0), c.val(k, c.n - 1)];
        const r = Math.max(c.mini ? 1.8 : 3, c.size * 0.3);
        return seg(x0, y(p), x1, y(q), c.tint(k), c.stroke) + dot(x0, y(p), r, c.tint(k)) + dot(x1, y(q), r, c.tint(k)) + c.text(x0 - c.size * 0.7, y(p), fmt(p), { anchor: 'end', sz: c.size * 0.85 }) + c.text(x1 + c.size * 0.7, y(q), fmt(q), { anchor: 'start', sz: c.size * 0.85 });
      }).join('');
  },

  pie: (c) => pie(c),
  donut: (c) => pie(c, { inner: 0.58 }),
  explodedPie: (c) => pie(c, { apart: 0.09 }),
  halfDonut: (c) => pie(c, { inner: 0.55, half: true }),
  /** A ring for each of the first two series. */
  doubleDonut: (c) => pie(c, { inner: 0.68 }) + (c.series.length > 1 ? pie(c, { k: 1, outer: 0.62, inner: 0.32 }) : ''),
  /** Equal angles, the area by the value. */
  rose: (c) => {
    const { cx, cy, r } = disc(c);
    const max = Math.max(1e-9, ...c.parts);
    const turn = (Math.PI * 2) / Math.max(1, c.parts.length);
    return c.parts.map((v, i) => {
      const [a0, rr] = [turn * i - Math.PI / 2, r * Math.sqrt(Math.max(0, v) / max)];
      return filled(slice(cx, cy, rr, 0, a0, a0 + turn), c.tint(i), 0.9, ` stroke="${esc(c.paper)}" stroke-width="${c.mini ? 0.6 : 1.5}"`) + (c.el.values ? c.text(cx + Math.cos(a0 + turn / 2) * rr * 0.6, cy + Math.sin(a0 + turn / 2) * rr * 0.6, fmt(v), { weight: 700, fill: '#ffffff', sz: c.size * 0.85 }) : '');
    }).join('');
  },
  /** A ring per label, as long as its value (of 100, or of the largest). */
  radialBar: (c) => {
    const { cx, cy, r } = disc(c);
    const n = Math.max(1, c.parts.length);
    const max = Math.max(...c.parts) <= 100 ? 100 : Math.max(...c.parts);
    const each = (r * 0.78) / n;
    return c.parts.map((v, i) => {
      const rr = r - each * (i + 0.5);
      return arc(cx, cy, rr, each * 0.7, 0, 0.75, c.tint(i), 0.16) + arc(cx, cy, rr, each * 0.7, 0, clamp(v / max, 0.001, 1) * 0.75, c.tint(i)) + c.text(cx - each * 0.5, cy - rr, `${c.labels[i] ?? ''}${c.el.values ? ` ${fmt(v)}` : ''}`, { anchor: 'end', sz: Math.min(c.size * 0.8, each * 0.7) });
    }).join('');
  },
  radar: (c) => radar(c, false),
  radarFill: (c) => radar(c, true),
  /** One value of 100 on a half ring. */
  gauge: (c) => {
    const { cx, cy, r } = disc(c, true);
    const w = r * 0.24;
    const pct = percentOf(c);
    return arc(cx, cy - w / 2, r - w / 2, w, -0.25, 0.25, c.tint(1), 0.25) + (pct > 0 ? arc(cx, cy - w / 2, r - w / 2, w, -0.25, -0.25 + pct / 200, c.tint(0)) : '') + c.text(cx, cy - r * 0.28, `${fmt(pct)}%`, { weight: 700, sz: r * 0.32 });
  },
  /** One value of 100 shown by a needle over three zones. */
  speedometer: (c) => {
    const { cx, cy, r } = disc(c, true);
    const pct = percentOf(c);
    const a = Math.PI * (1 + pct / 100);
    const base = cy - (c.mini ? 1.5 : r * 0.12);
    const zones = [0, 1, 2].map((i) => filled(slice(cx, base, r * 0.92, r * 0.66, Math.PI * (1 + i / 3), Math.PI * (1 + (i + 1) / 3)), c.tint(i), 1, ` stroke="${esc(c.paper)}" stroke-width="${c.mini ? 0.6 : 2}"`)).join('');
    const tip = r * 0.74;
    const wide = r * 0.055;
    const [s, k] = [Math.sin(a), Math.cos(a)];
    return `${zones}${filled(`M${r2(cx - s * wide)} ${r2(base + k * wide)}L${r2(cx + k * tip)} ${r2(base + s * tip)}L${r2(cx + s * wide)} ${r2(base - k * wide)}Z`, c.color)}${dot(cx, base, wide * 1.7, c.color)}${c.text(cx, base - r * 0.3, c.el.values ? `${fmt(pct)}%` : '', { weight: 700, sz: r * 0.18 })}`;
  },
  progress: (c) => {
    const { cx, cy, r } = disc(c);
    const pct = percentOf(c);
    const ring = r * 0.18;
    return `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r - ring / 2)}" fill="none" stroke="${esc(c.tint(1))}" stroke-opacity="0.3" stroke-width="${r2(ring)}"/>${pct > 0 ? arc(cx, cy, r - ring / 2, ring, 0, pct / 100, c.tint(0)) : ''}${c.text(cx, cy, `${fmt(pct)}%`, { weight: 700, sz: r * 0.45 })}`;
  },

  scatter: (c) => points(c, false),
  bubble: (c) => points(c, true),
  candlestick: (c) => wicks(c, true),
  boxplot: (c) => wicks(c, false),
  /** A bar of 100 per label. */
  progressBar: (c) => {
    const n = Math.max(1, c.parts.length);
    const band = (c.bottom - c.top) / n;
    const h = c.mini ? band * 0.55 : Math.min(band * 0.4, c.size * 1.2);
    const w = c.right - c.left;
    const max = Math.max(...c.parts) <= 100 ? 100 : Math.max(...c.parts);
    return c.parts.map((v, i) => {
      const y = c.mini ? c.top + band * (i + 0.5) - h / 2 : c.top + band * i + (band - h) / 2 + c.size * 0.5;
      const share = clamp(v / max, 0, 1);
      return rect(c.left, y, w, h, c.tint(i), { r: h / 2, o: 0.18 }) + (share > 0 ? rect(c.left, y, Math.max(h, w * share), h, c.tint(i), { r: h / 2 }) : '')
        + c.text(c.left, y - c.size * 0.65, c.labels[i] ?? '', { anchor: 'start', sz: c.size * 0.85 }) + c.text(c.right, y - c.size * 0.65, `${fmt(v)}${max === 100 ? '%' : ''}`, { anchor: 'end', weight: 700, sz: c.size * 0.85 });
    }).join('');
  },
  funnel: (c) => steps(c, false),
  pyramid: (c) => steps(c, true),
  treemap: (c) => treemap(c),
  heatmap: (c) => matrix(c, false),
  punchCard: (c) => matrix(c, true),
  /** 100 squares shared out. */
  waffle: (c) => {
    const total = sum(c.parts.map((v) => Math.max(0, v))) || 1;
    const side = Math.min(c.right - c.left, c.bottom - c.top);
    const m = c.mini ? 6 : 10;
    const cell = side / m;
    const [x0, y0] = [(c.left + c.right - side) / 2, (c.top + c.bottom - side) / 2];
    const ends = c.parts.reduce((list, v) => [...list, (list.at(-1) ?? 0) + Math.max(0, v) / total], []);
    return Array.from({ length: m * m }, (_, i) => rect(x0 + (i % m) * cell + cell * 0.08, y0 + Math.floor(i / m) * cell + cell * 0.08, cell * 0.84, cell * 0.84, c.tint(Math.max(0, ends.findIndex((e) => (i + 0.5) / (m * m) <= e + 1e-9))), { r: cell * 0.16 })).join('');
  },
  /** A row of ten people per label, coloured by its share. */
  pictogram: (c) => {
    const n = Math.max(1, c.parts.length);
    const m = c.mini ? 5 : 10;
    const max = Math.max(...c.parts) <= 100 ? 100 : Math.max(...c.parts);
    const nameW = c.mini ? 0 : Math.min(c.w * 0.3, c.size * 0.6 * Math.max(2, ...c.labels.map((l) => String(l ?? '').length)) + c.size * 0.5);
    const tail = c.el.values && !c.mini ? c.size * 2.6 : 0;
    const band = (c.bottom - c.top) / n;
    const cw = (c.right - c.left - nameW - tail) / m;
    const k = Math.min(cw / 12, band / 24) * 0.92;
    return c.parts.map((v, i) => {
      const y = c.top + band * (i + 0.5);
      const on = Math.round((clamp(v, 0, max) / max) * m);
      return c.text(c.left + nameW - c.size * 0.5, y, c.labels[i] ?? '', { anchor: 'end', sz: c.size * 0.85 })
        + Array.from({ length: m }, (_, j) => `<path transform="translate(${r2(c.left + nameW + cw * (j + 0.5))} ${r2(y)}) scale(${r2(k * 100) / 100})" d="M0-11a3.6 3.6 0 1 0 .01 0ZM-5 -1.5a3 3 0 0 1 3-3h4a3 3 0 0 1 3 3V5H3v6H-3V5H-5Z" fill="${esc(c.tint(i))}"${j < on ? '' : ' fill-opacity="0.2"'}/>`).join('')
        + (tail ? c.text(c.right, y, `${fmt(v)}${max === 100 ? '%' : ''}`, { anchor: 'end', weight: 700, sz: c.size * 0.85 }) : '');
    }).join('');
  },
};

export function chartSvg(el) {
  const w = Math.max(10, el.w);
  const h = Math.max(10, el.h);
  const mini = Boolean(el.mini);
  const size = Math.max(mini ? 1 : 6, el.size || 16);
  const font = esc(fontStack(el.font));
  const color = el.color || '#333333';
  const colors = el.colors?.length ? el.colors : ['#4f46e5'];
  const kind = Object.hasOwn(KINDS, el.chart) ? el.chart : 'column';
  const labels = el.labels ?? [];
  const series = (el.series ?? []).filter(Boolean);
  const text = (x, y, s, { anchor = 'middle', weight = 400, fill = color, sz = size } = {}) => (mini || String(s ?? '') === '' ? '' : `<text x="${r2(x)}" y="${r2(y)}" font-family="${font}" font-size="${r2(sz)}" font-weight="${weight}" fill="${esc(fill)}" text-anchor="${anchor}" dominant-baseline="middle">${esc(s)}</text>`);
  let out = el.bg ? `<rect width="${r2(w)}" height="${r2(h)}" fill="${esc(el.bg)}" rx="${r2(size * 0.5)}"/>` : '';
  let top = mini ? 1 : size * 0.6;
  let bottom = mini ? h - 1 : h - size * 0.4;
  if (el.title && !mini) { out += text(w / 2, top + size * 0.6, el.title, { weight: 700, sz: size * 1.25 }); top += size * 2; }
  // The legend: series names (labels for the parts of a whole) along the bottom.
  const legend = PARTS.has(kind) || kind === 'doubleDonut' ? labels : series.map((s) => s.name).filter((n) => n !== undefined);
  if (el.legend && !mini && !NO_LEGEND.has(kind) && legend.some((n) => String(n ?? '').trim())) {
    const y = h - size * 0.9;
    let x = 0;
    const parts = legend.map((name, i) => {
      const part = rect(x, y - size * 0.35, size * 0.7, size * 0.7, colors[i % colors.length], { r: size * 0.15 }) + text(x + size, y, name, { anchor: 'start', sz: size * 0.85 });
      x += size * 1.6 + String(name ?? '').length * size * 0.55;
      return part;
    });
    out += `<g transform="translate(${r2(Math.max(0, (w - x) / 2))} 0)">${parts.join('')}</g>`;
    bottom = h - size * 2;
  }
  const val = (k, i) => num(series[k]?.values?.[i]);
  const n = Math.max(labels.length, ...series.map((s) => s.values?.length ?? 0), 1);
  const side = mini ? 1 : size * 0.5;
  const c = {
    el: { ...el, values: el.values && !mini }, mini, w, h, size, color, labels, series, text, val, n, left: side, right: w - side, top, bottom: Math.max(top + 1, bottom), paper: el.bg || (mini ? 'var(--surface)' : '#ffffff'),
    stroke: mini ? 1.8 : Math.max(2, size * 0.2), tint: (i) => colors[i % colors.length], parts: (series[0]?.values?.length ? series[0].values : [0]).map(num),
    each: (fn) => series.forEach((_, k) => { for (let i = 0; i < n; i += 1) fn(val(k, i), k, i); }),
  };
  return out + KINDS[kind](c);
}
