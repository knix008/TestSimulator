// The extended chart renderer: the chart kinds beyond the basic twelve (combo, stock, histogram, Pareto, box and
// whisker, waterfall, funnel, treemap, sunburst, bubble, filled radar, heat map, 100 % stacked, exploded pie) and the
// options any chart may carry: per-series type and secondary axis, trendlines, error bars, data labels, axis options,
// chart and plot area fills, series colours, markers and smoothing.
//
// Input, besides chart.js's { kind, title, categories, series, legend, colors }:
//   seriesOptions: [{ type: 'column'|'line'|'area', secondary, color, marker, smooth,
//                     trendline: { type: 'linear'|'exponential'|'logarithmic'|'polynomial'|'power'|'movingAverage', order, period, showEquation, showR2, name },
//                     errorBars: { type: 'fixed'|'percent'|'stdDev'|'stdErr'|'custom', value, plus, minus, direction: 'both'|'plus'|'minus' } }]
//   dataLabels: true | { value, category, series, percent, position: 'center'|'inside'|'outside'|'above'|'below', numFmt }
//   axes: { value: { min, max, major, log, reverse, numFmt, title, gridlines }, category: { title, reverse, gridlines, … }, secondary: { … } }
//   binning: { mode: 'auto'|'width'|'count', width, count, overflow, underflow }   (histogram)
//   box: { quartiles: 'inclusive'|'exclusive', mean, outliers }                    (box and whisker)
//   totals: [point index]                                                         (waterfall)
//   view3d: { rotX, rotY }                                                        (surface: how it is turned)
//   fill, plotFill: '#rrggbb'
//   computed: { levels: [[text]] (treemap, sunburst), errors: { [series]: { plus: [n], minus: [n] } } } — from the core
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';
// chart.js imports this module back, so nothing here reads chart.js's exports while the module loads.
import { CHART_COLORS, niceAxis } from './chart.js';
import { drawSurface, isSurface, surfaceBands, SURFACE_KINDS } from './surface.js';
import { draw3D, drawPie3D, drawOfPie, drawFilledMap } from './chartplus.js';

const BASIC_KINDS = ['column', 'columnStacked', 'bar', 'barStacked', 'line', 'lineMarkers', 'area', 'areaStacked', 'pie', 'doughnut', 'scatter', 'radar'];

export const EXTRA_KINDS = [
  'columnPercent', 'barPercent', 'lineStacked', 'linePercent', 'areaPercent', 'combo', 'stockHLC', 'stockOHLC', 'histogram', 'pareto',
  'boxWhisker', 'waterfall', 'funnel', 'treemap', 'sunburst', 'bubble', 'radarFilled', 'heatmap', 'pieExploded',
  ...SURFACE_KINDS,
  'filledMap', 'pieOfPie', 'barOfPie', 'stockVHLC', 'stockVOHLC', 'column3D', 'bar3D', 'line3D', 'area3D', 'pie3D',
];
/** The kinds drawn in three dimensions (turned with view3d). */
export const KINDS_3D = ['column3D', 'bar3D', 'line3D', 'area3D', 'pie3D'];
/** Every kind the spreadsheet offers. */
export const SHEET_CHART_KINDS = [...BASIC_KINDS, ...EXTRA_KINDS];
export const TRENDLINES = ['linear', 'exponential', 'logarithmic', 'polynomial', 'power', 'movingAverage'];
export const ERROR_BARS = ['fixed', 'percent', 'stdDev', 'stdErr', 'custom'];

/** Whether the extended renderer draws this chart (a new kind, or any of the new options). */
export function isExtended(chart) {
  const kind = chart.kind ?? chart.type;
  if (EXTRA_KINDS.includes(kind)) return true;
  if (chart.dataLabels && typeof chart.dataLabels === 'object') return true;
  if (chart.axes || chart.fill || chart.plotFill || chart.fonts) return true;
  if (chart.dataTable || chart.dropLines || chart.hiLowLines || chart.upDownBars || chart.depth || chart.gapWidth !== undefined || chart.overlap !== undefined) return true;
  return (chart.seriesOptions ?? []).some((o) => o && Object.keys(o).some((k) => o[k] !== undefined && o[k] !== null && o[k] !== ''));
}

const textW = (text, fs) => [...String(text ?? '')].reduce((w, ch) => w + (ch.codePointAt(0) > 0x2e80 ? 1 : 0.62), 0) * fs;
const val = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);
const f1 = (v) => (Number.isFinite(v) ? v.toFixed(1) : '0');
const short = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${+(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(v / 1e3).toFixed(1)}K`;
  return String(+v.toFixed(a < 1 && a > 0 ? 2 : 1));
};

/** A number in a simple format code (decimals, thousands, percent, currency sign); General → a short form. */
export function fmtNum(v, code) {
  if (!Number.isFinite(v)) return '';
  if (!code || code === 'General') return short(v);
  const pct = code.includes('%');
  const x = pct ? v * 100 : v;
  const m = code.match(/0\.(0+)/);
  const dec = m ? m[1].length : 0;
  let s = Math.abs(x).toFixed(dec);
  if (/#,##0|0,0/.test(code)) {
    const [i, f] = s.split('.');
    s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
  }
  const sign = code.match(/[$€£¥₩]/)?.[0] ?? '';
  return `${x < 0 ? '-' : ''}${sign}${s}${pct ? '%' : ''}`;
}

// ───────────────────────── statistics

const sum = (a) => a.reduce((s, v) => s + v, 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const stdev = (a) => (a.length > 1 ? Math.sqrt(sum(a.map((v) => (v - mean(a)) ** 2)) / (a.length - 1)) : 0);

/** The q-quartile (0‥4) of sorted values, inclusive or exclusive median method. */
export function quartile(sorted, q, exclusive = false) {
  const n = sorted.length;
  if (!n) return 0;
  const p = q / 4;
  let h = exclusive ? (n + 1) * p - 1 : (n - 1) * p;
  h = Math.max(0, Math.min(n - 1, h));
  const lo = Math.floor(h);
  return sorted[lo] + (h - lo) * ((sorted[Math.min(n - 1, lo + 1)] ?? sorted[lo]) - sorted[lo]);
}

/** Least squares on a polynomial of the given order: coefficients c0…ck. */
function polyFit(xs, ys, order) {
  const k = order + 1;
  const a = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  for (let i = 0; i < xs.length; i += 1) {
    const pw = Array.from({ length: 2 * k }, (_, j) => xs[i] ** j);
    for (let r = 0; r < k; r += 1) {
      for (let c = 0; c < k; c += 1) a[r][c] += pw[r + c];
      a[r][k] += ys[i] * pw[r];
    }
  }
  for (let col = 0; col < k; col += 1) {
    let piv = col;
    for (let r = col + 1; r < k; r += 1) if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r;
    [a[col], a[piv]] = [a[piv], a[col]];
    const d = a[col][col] || 1e-300;
    for (let c = col; c <= k; c += 1) a[col][c] /= d;
    for (let r = 0; r < k; r += 1) {
      if (r === col) continue;
      const f = a[r][col];
      for (let c = col; c <= k; c += 1) a[r][c] -= f * a[col][c];
    }
  }
  return a.map((row) => row[k]);
}

const r2Of = (xs, ys, f) => {
  const m = mean(ys);
  const ssTot = sum(ys.map((y) => (y - m) ** 2));
  const ssRes = sum(ys.map((y, i) => (y - f(xs[i])) ** 2));
  return ssTot ? 1 - ssRes / ssTot : 1;
};
const num4 = (v) => String(+v.toPrecision(4));

/** A trendline through the points: { f, eq, r2 } (f is null for a moving average, which gives `points`). */
export function fitTrend(xs, ys, t = {}) {
  const pts = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  const X = pts.map((p) => p[0]); const Y = pts.map((p) => p[1]);
  if (pts.length < 2) return null;
  const type = t.type ?? 'linear';
  if (type === 'movingAverage') {
    const period = Math.max(2, Math.min(pts.length, Number(t.period) || 2));
    const points = [];
    for (let i = period - 1; i < pts.length; i += 1) points.push([X[i], mean(Y.slice(i - period + 1, i + 1))]);
    return { f: null, points, eq: '', r2: null };
  }
  let f; let eq;
  if (type === 'exponential') {
    const ok = pts.filter(([, y]) => y > 0);
    if (ok.length < 2) return null;
    const [c0, c1] = polyFit(ok.map((p) => p[0]), ok.map((p) => Math.log(p[1])), 1);
    const a = Math.exp(c0);
    f = (x) => a * Math.exp(c1 * x);
    eq = `y = ${num4(a)}e^${num4(c1)}x`;
  } else if (type === 'logarithmic') {
    const ok = pts.filter(([x]) => x > 0);
    if (ok.length < 2) return null;
    const [c0, c1] = polyFit(ok.map((p) => Math.log(p[0])), ok.map((p) => p[1]), 1);
    f = (x) => c0 + c1 * Math.log(x);
    eq = `y = ${num4(c1)}ln(x) ${c0 < 0 ? '-' : '+'} ${num4(Math.abs(c0))}`;
  } else if (type === 'power') {
    const ok = pts.filter(([x, y]) => x > 0 && y > 0);
    if (ok.length < 2) return null;
    const [c0, c1] = polyFit(ok.map((p) => Math.log(p[0])), ok.map((p) => Math.log(p[1])), 1);
    const a = Math.exp(c0);
    f = (x) => a * x ** c1;
    eq = `y = ${num4(a)}x^${num4(c1)}`;
  } else if (type === 'polynomial') {
    const order = Math.max(2, Math.min(6, Number(t.order) || 2, pts.length - 1));
    const c = polyFit(X, Y, order);
    f = (x) => c.reduce((s, ci, i) => s + ci * x ** i, 0);
    eq = `y = ${c.map((ci, i) => ({ ci, i })).reverse().map(({ ci, i }, k) => `${k ? (ci < 0 ? ' - ' : ' + ') : ci < 0 ? '-' : ''}${num4(Math.abs(ci))}${i ? (i > 1 ? `x^${i}` : 'x') : ''}`).join('')}`;
  } else {
    const [c0, c1] = polyFit(X, Y, 1);
    f = (x) => c0 + c1 * x;
    eq = `y = ${num4(c1)}x ${c0 < 0 ? '-' : '+'} ${num4(Math.abs(c0))}`;
  }
  return { f, eq, r2: r2Of(X, Y, f), lo: Math.min(...X), hi: Math.max(...X) };
}

/** The bins of a histogram: [{ lo, hi, count, label }]. */
export function histogramBins(values, b = {}) {
  const vs = values.filter(Number.isFinite).sort((x, y) => x - y);
  if (!vs.length) return [];
  let lo = vs[0]; let hi = vs[vs.length - 1];
  const under = b.underflow !== undefined && b.underflow !== null && b.underflow !== '' ? Number(b.underflow) : null;
  const over = b.overflow !== undefined && b.overflow !== null && b.overflow !== '' ? Number(b.overflow) : null;
  if (under !== null) lo = under;
  if (over !== null) hi = over;
  let width;
  if (b.mode === 'width' && Number(b.width) > 0) width = Number(b.width);
  else if (b.mode === 'count' && Number(b.count) > 0) width = (hi - lo) / Number(b.count) || 1;
  else width = (3.49 * (stdev(vs) || 1)) / Math.cbrt(vs.length) || 1;
  const count = Math.max(1, Math.min(200, Math.ceil((hi - lo) / width - 1e-9) || 1));
  const bins = [];
  if (under !== null) bins.push({ lo: -Infinity, hi: under, count: 0, label: `≤${short(under)}` });
  for (let i = 0; i < count; i += 1) {
    const a = lo + i * width; const z = i === count - 1 ? Math.max(hi, a + width) : a + width;
    bins.push({ lo: a, hi: z, count: 0, label: `${i === 0 && under === null ? '[' : '('}${short(a)}, ${short(z)}]` });
  }
  if (over !== null) bins.push({ lo: over, hi: Infinity, count: 0, label: `>${short(over)}` });
  for (const v of vs) {
    const bin = bins.find((x, i) => (v > x.lo || (i === 0 && v >= x.lo) || (x.lo === lo && v === lo && under === null)) && v <= x.hi);
    if (bin) bin.count += 1;
  }
  return bins;
}

// ───────────────────────── drawing helpers

const HEAT = ['#4472c4', '#5b9bd5', '#70ad47', '#ffc000', '#ed7d31', '#c00000'];
const tx = (x, y, s, fs, fill, anchor = 'middle', extra = '') => `<text x="${f1(x)}" y="${f1(y)}" text-anchor="${anchor}" font-size="${f1(fs)}" fill="${fill}"${extra}>${escapeHtml(s)}</text>`;
const shade = (hex, k) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k)));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
};

/** The labels a point shows. */
function labelText(cfg, { value, category, series, percent, numFmt }) {
  const bits = [];
  if (cfg.series && series) bits.push(series);
  if (cfg.category && category !== undefined && category !== '') bits.push(category);
  if (cfg.value !== false && (cfg.value || (!cfg.series && !cfg.category && !cfg.percent))) bits.push(fmtNum(value, cfg.numFmt ?? numFmt));
  if (cfg.percent && Number.isFinite(percent)) bits.push(`${Math.round(percent * 100)}%`);
  return bits.join(', ');
}

/** One value axis: range, ticks and the value → 0‥1 mapping. */
function makeAxis(lo, hi, o = {}, forceZero = true) {
  const log = Number(o.log) > 1 ? Number(o.log) : o.log === true ? 10 : 0;
  if (log) {
    const pos = [lo, hi].filter((v) => v > 0);
    let a = Number(o.min) > 0 ? Number(o.min) : log ** Math.floor(Math.log(Math.min(...(pos.length ? pos : [1]))) / Math.log(log));
    let b = Number(o.max) > 0 ? Number(o.max) : log ** Math.ceil(Math.log(Math.max(...(pos.length ? pos : [10]))) / Math.log(log));
    if (b <= a) b = a * log;
    const ticks = [];
    for (let v = a; v <= b * 1.0000001 && ticks.length < 40; v *= log) ticks.push(v);
    const la = Math.log(a); const lb = Math.log(b);
    const map = (v) => (v > 0 ? (Math.log(v) - la) / (lb - la) : 0);
    return { min: a, max: b, ticks, f: o.reverse ? (v) => 1 - map(v) : map, numFmt: o.numFmt };
  }
  let [a, b, step] = niceAxis(forceZero ? Math.min(0, lo) : lo, forceZero ? Math.max(0, hi) : hi);
  const hasMin = o.min !== undefined && o.min !== null && o.min !== '';
  const hasMax = o.max !== undefined && o.max !== null && o.max !== '';
  if (hasMin) a = Number(o.min);
  if (hasMax) b = Number(o.max);
  if (Number(o.major) > 0) step = Number(o.major);
  else if (hasMin || hasMax) step = niceAxis(a, b)[2];
  if (b <= a) b = a + (step || 1);
  const ticks = [];
  for (let v = Math.ceil(a / step - 1e-9) * step, n = 0; v <= b + step / 1000 && n < 60; v += step, n += 1) ticks.push(Math.abs(v) < step / 1e9 ? 0 : v);
  const map = (v) => (v - a) / (b - a || 1);
  return { min: a, max: b, ticks, f: o.reverse ? (v) => 1 - map(v) : map, numFmt: o.numFmt };
}

// ───────────────────────── the renderer

export function chartxSvg(chart, width, height, opts = {}) {
  const w = Math.max(60, width);
  const h = Math.max(40, height);
  const text = opts.text ?? '#404040';
  const grid = opts.grid ?? '#d9d9d9';
  const font = opts.font ?? 'Segoe UI, Malgun Gothic, sans-serif';
  const fs = opts.fontSize ?? Math.max(9, Math.min(13, Math.round(Math.min(w, h) / 26)));
  const kind = chart.kind ?? chart.type ?? 'column';
  const so = chart.seriesOptions ?? [];
  const series = (chart.series ?? []).map((s, i) => ({
    ...s, index: i, opt: so[i] ?? {}, values: (s.values ?? []).map(val),
    color: so[i]?.color || s.color || chart.colors?.[i] || CHART_COLORS[i % CHART_COLORS.length],
  }));
  const categories = (chart.categories ?? []).map((c) => String(c ?? ''));
  const count = Math.max(categories.length, ...series.map((s) => s.values.length), 0);
  const labels = chart.dataLabels ? (typeof chart.dataLabels === 'object' ? chart.dataLabels : { value: true }) : null;
  const axes = chart.axes ?? {};
  const P = [];
  const bg = chart.fill || opts.background;
  if (bg) P.push(`<rect width="${w}" height="${h}" fill="${bg}"/>`);
  let top = 8; let left = 8; let right = w - 8; let bottom = h - 8;
  // The parts' own text looks (chart.fonts: points at the chart's own size).
  const fonts = chart.fonts ?? {};
  const unit = (opts.fontScale ?? (chart.w > 0 ? w / chart.w : 1)) / 0.75;
  const fontOf = (part) => ({ ...(fonts.all ?? {}), ...(fonts[part] ?? {}) });
  const sizeOf = (part, size) => (fontOf(part).size > 0 ? fontOf(part).size * unit : size);
  const lettersOf = (part, more = '') => {
    const f = fontOf(part);
    return (f.bold === undefined ? more : f.bold ? ' font-weight="700"' : ' font-weight="400"') + (f.italic ? ' font-style="italic"' : '') + (f.underline ? ' text-decoration="underline"' : '') + (f.font ? ` font-family="${escapeHtml(f.font)}"` : '');
  };
  const tp = (part, x, y, s, size, fill, anchor, more) => tx(x, y, s, sizeOf(part, size), fontOf(part).color ?? fill, anchor, lettersOf(part, more));
  if (chart.title) {
    const big = sizeOf('title', Math.round(fs * 1.35));
    P.push(tp('title', w / 2, top + big * 0.96, chart.title, big, text, 'middle', ' font-weight="600"'));
    top += big * 1.56;
  }
  const done = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${escapeHtml(font)}">${P.join('')}</svg>`;
  const pieLike = ['pie', 'doughnut', 'pieExploded', 'pieOfPie', 'barOfPie', 'pie3D'].includes(kind);
  const levels = chart.computed?.levels ?? (categories.length ? [categories] : []);
  // The legend.
  let items;
  let surface = null;
  if (isSurface(kind)) {
    const all = series.flatMap((s) => s.values.slice(0, count)).filter((v) => v !== null);
    const ax = makeAxis(all.length ? Math.min(...all) : 0, all.length ? Math.max(...all) : 1, { ...(axes.value ?? {}), log: 0 }, false);
    surface = { ax, bands: surfaceBands(ax, chart.colors) };
    items = surface.bands.map((b) => ({ name: `${fmtNum(b.lo, ax.numFmt)} – ${fmtNum(b.hi, ax.numFmt)}`, color: b.color }));
    // Beside the plot the highest band is on top, as in the plot.
    if (!['top', 'bottom'].includes(chart.legend)) items.reverse();
  } else if (pieLike) items = categories.map((c, i) => ({ name: c || String(i + 1), color: so[0]?.points?.[i] ?? chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length] }));
  else if (kind === 'treemap' || kind === 'sunburst') items = [...new Set(levels[0] ?? [])].map((c, i) => ({ name: c, color: chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length] }));
  else if (kind === 'waterfall') items = [['increase', '#70ad47'], ['decrease', '#c00000'], ['total', '#4472c4']].map(([n, c]) => ({ name: (opts.words ?? {})[n] ?? t(`sheet.chx.${n}`, null, n), color: c }));
  else if (kind === 'histogram' || kind === 'pareto' || kind.startsWith('stock') || kind === 'heatmap' || kind === 'funnel' || kind === 'filledMap') items = [];
  else if (kind === 'bubble') items = series.filter((_, i) => i % 2 === 0).map((s) => ({ name: s.name || `Series ${s.index + 1}`, color: s.color }));
  else items = series.map((s, i) => ({ name: s.name || `Series ${i + 1}`, color: s.color }));
  const legendPos = chart.legend ?? 'right';
  const lf = sizeOf('legend', fs);
  if (legendPos !== 'none' && items.length) {
    if (legendPos === 'right' || legendPos === 'left') {
      const lw = Math.min(w * 0.32, Math.max(...items.map((it) => textW(it.name, lf))) + fs * 2);
      const x0 = legendPos === 'right' ? w - lw - 4 : 8;
      const y0 = top + Math.max(0, (bottom - top - items.length * lf * 1.5) / 2);
      items.forEach((it, i) => { const y = y0 + i * lf * 1.5; P.push(`<rect x="${f1(x0)}" y="${f1(y)}" width="${f1(fs * 0.8)}" height="${f1(fs * 0.8)}" fill="${it.color}"/>${tp('legend', x0 + fs * 1.15, y + fs * 0.75, it.name, fs, text, 'start')}`); });
      if (legendPos === 'right') right = x0 - 8; else left = x0 + lw + 4;
    } else {
      const iw = (it) => textW(it.name, lf) + fs * 2;
      let x = Math.max(8, (w - sum(items.map(iw))) / 2);
      const y = legendPos === 'top' ? top : h - lf * 1.4;
      for (const it of items) { P.push(`<rect x="${f1(x)}" y="${f1(y)}" width="${f1(fs * 0.8)}" height="${f1(fs * 0.8)}" fill="${it.color}"/>${tp('legend', x + fs * 1.15, y + fs * 0.75, it.name, fs, text, 'start')}`); x += iw(it); }
      if (legendPos === 'top') top += lf * 1.8; else bottom = h - lf * 2;
    }
  }
  if (!count || !series.length) {
    P.push(tx(w / 2, h / 2, '—', fs, text, 'middle', ' opacity="0.6"'));
    return done();
  }
  const box = { left, right, top, bottom };
  const cx = { P, fs, tp, sizeOf, fontOf, lettersOf, text, grid, labels, axes, chart, series, categories, count, kind, box, words: opts.words ?? {} };
  if (kind === 'pie' || kind === 'doughnut' || kind === 'pieExploded') drawPie(cx);
  else if (kind === 'pie3D') drawPie3D(cx, HELP);
  else if (kind === 'pieOfPie' || kind === 'barOfPie') drawOfPie(cx, HELP);
  else if (kind === 'filledMap') drawFilledMap(cx, HELP);
  else if (['column3D', 'bar3D', 'line3D', 'area3D'].includes(kind)) draw3D(cx, HELP);
  else if (kind === 'radar' || kind === 'radarFilled') drawRadar(cx);
  else if (kind === 'funnel') drawFunnel(cx);
  else if (kind === 'treemap') drawTreemap(cx, levels);
  else if (kind === 'sunburst') drawSunburst(cx, levels);
  else if (kind === 'heatmap') drawHeatmap(cx);
  else if (surface) drawSurface(cx, surface.ax, surface.bands, { tp, textW, fmtNum });
  else drawAxes(cx);
  return done();
}

/** How the line of a series is broken. */
const DASHES = { dash: '8 4', dot: '2 3', dashDot: '8 4 2 4' };
export const LINE_DASHES = ['solid', ...Object.keys(DASHES)];

function plotFill(cx, plot) {
  if (cx.chart.plotFill) cx.P.push(`<rect x="${f1(plot.x)}" y="${f1(plot.y)}" width="${f1(plot.w)}" height="${f1(plot.h)}" fill="${cx.chart.plotFill}"/>`);
}

function drawPie({ P, fs, tp, labels, series, categories, count, kind, box, chart }) {
  const values = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const total = sum(values) || 1;
  const cxp = (box.left + box.right) / 2; const cyp = (box.top + box.bottom) / 2;
  const r = Math.max(10, Math.min(box.right - box.left, box.bottom - box.top) / 2 - 6);
  const inner = kind === 'doughnut' ? r * 0.55 : 0;
  const explode = kind === 'pieExploded' ? r * 0.08 : 0;
  const rr = r - explode;
  let angle = -Math.PI / 2;
  // A deep pie lies: its height is less than its width, and its edge shows below.
  const tilt = chart.depth ? 0.6 : 1;
  const edge = chart.depth ? r * 0.18 : 0;
  const tops = []; const sides = [];
  values.forEach((v, i) => {
    const a = (v / total) * Math.PI * 2;
    const end = angle + a;
    const mid = angle + a / 2;
    const ox = Math.cos(mid) * explode; const oy = Math.sin(mid) * explode;
    const p = (rad, q) => `${f1(cxp + ox + Math.cos(rad) * q)} ${f1(cyp + oy + Math.sin(rad) * q)}`;
    const color = series[0].opt?.points?.[i] ?? chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length];
    if (v > 0 && !chart.hidden?.[i]) {
      const large = a > Math.PI ? 1 : 0;
      const d = a >= Math.PI * 2 - 1e-6
        ? `M${p(0, rr)}A${rr} ${rr} 0 1 1 ${p(Math.PI, rr)}A${rr} ${rr} 0 1 1 ${p(0, rr)}Z`
        : inner ? `M${p(angle, rr)}A${rr} ${rr} 0 ${large} 1 ${p(end, rr)}L${p(end, inner)}A${inner} ${inner} 0 ${large} 0 ${p(angle, inner)}Z`
          : `M${f1(cxp + ox)} ${f1(cyp + oy)}L${p(angle, rr)}A${rr} ${rr} 0 ${large} 1 ${p(end, rr)}Z`;
      if (chart.depth) {
        const flat = (dy) => `transform="translate(0 ${f1(cyp * (1 - tilt) + dy)}) scale(1 ${tilt})"`;
        for (let dy = edge / 2; dy > -edge / 2; dy -= 1.5) sides.push([dy, `<path d="${d}" fill="${shade(color, -0.35)}" ${flat(dy)}/>`]);
        tops.push(`<path d="${d}" fill="${color}" stroke="#fff" stroke-width="1" ${flat(-edge / 2)}/>`);
      } else P.push(`<path d="${d}" fill="${color}" stroke="#fff" stroke-width="1"/>`);
      const cfg = labels ?? { percent: true, value: false };
      if (a > 0.2) {
        const outside = cfg.position === 'outside';
        const lr = outside ? rr + fs : inner ? (rr + inner) / 2 : rr * 0.62;
        const s = labelText(cfg, { value: v, category: categories[i], series: series[0].name, percent: v / total });
        (chart.depth ? tops : P).push(tp('labels', cxp + ox + Math.cos(mid) * lr, cyp + (oy + Math.sin(mid) * lr) * tilt - edge / 2 + fs * 0.35, s, fs, outside ? '#404040' : '#fff', outside ? (Math.cos(mid) >= 0 ? 'start' : 'end') : 'middle', outside ? '' : ' font-weight="600"'));
      }
    }
    angle = end;
  });
  if (chart.depth) P.push('<g class="chart-depth">', ...sides.sort((a, b) => b[0] - a[0]).map((x) => x[1]), '</g>', ...tops);
}

function drawRadar({ P, fs, tp, text, grid, series, categories, count, kind, box, labels }) {
  const cxp = (box.left + box.right) / 2; const cyp = (box.top + box.bottom) / 2;
  const r = Math.max(10, Math.min(box.right - box.left, box.bottom - box.top) / 2 - fs * 2);
  const max = niceAxis(0, Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0))))[1] || 1;
  const pt = (i, v) => { const a = -Math.PI / 2 + (i / count) * Math.PI * 2; return [cxp + Math.cos(a) * r * (v / max), cyp + Math.sin(a) * r * (v / max)]; };
  for (let ring = 1; ring <= 4; ring += 1) P.push(`<polygon points="${Array.from({ length: count }, (_, i) => pt(i, (max * ring) / 4).map(f1).join(',')).join(' ')}" fill="none" stroke="${grid}"/>`);
  for (let i = 0; i < count; i += 1) {
    const [x, y] = pt(i, max);
    P.push(`<line x1="${f1(cxp)}" y1="${f1(cyp)}" x2="${f1(x)}" y2="${f1(y)}" stroke="${grid}"/>`);
    const [lx, ly] = pt(i, max * 1.12);
    P.push(tp('category', lx, ly + fs * 0.35, categories[i] ?? '', fs, text));
  }
  for (const s of series) {
    const pts = Array.from({ length: count }, (_, i) => pt(i, s.values[i] ?? 0));
    P.push(`<polygon points="${pts.map((p) => p.map(f1).join(',')).join(' ')}" fill="${s.color}" fill-opacity="${kind === 'radarFilled' ? 0.5 : 0.12}" stroke="${s.color}" stroke-width="2"/>`);
    if (kind !== 'radarFilled') for (const [x, y] of pts) P.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="3" fill="${s.color}"/>`);
    if (labels) pts.forEach(([x, y], i) => P.push(tp('labels', x, y - 5, labelText(labels, { value: s.values[i] ?? 0, category: categories[i], series: s.name }), fs * 0.85, text)));
  }
}

function drawFunnel({ P, fs, series, categories, count, box, labels, chart, text }) {
  const vals = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const max = Math.max(...vals, 1);
  const lw = Math.min((box.right - box.left) * 0.3, Math.max(...categories.map((c) => textW(c, fs))) + 10);
  const x0 = box.left + lw; const wAll = box.right - x0;
  const band = (box.bottom - box.top) / count;
  vals.forEach((v, i) => {
    const bw = (v / max) * wAll;
    const y = box.top + i * band;
    const color = chart.colors?.[i] ?? series[0].color;
    P.push(`<rect x="${f1(x0 + (wAll - bw) / 2)}" y="${f1(y + band * 0.08)}" width="${f1(Math.max(0.5, bw))}" height="${f1(band * 0.84)}" fill="${color}"/>`);
    P.push(tx(x0 - 6, y + band / 2 + fs * 0.35, categories[i] ?? '', fs, text, 'end'));
    P.push(tx(x0 + wAll / 2, y + band / 2 + fs * 0.35, labelText(labels ?? { value: true }, { value: v, category: categories[i], series: series[0].name, percent: v / (vals[0] || 1) }), fs, '#fff', 'middle', ' font-weight="600"'));
  });
}

/** Squarified rectangles for the values, in the given order. */
function squarify(values, x, y, w, h) {
  const total = sum(values) || 1;
  const out = new Array(values.length);
  let rest = values.map((v, i) => ({ a: (Math.max(0, v) / total) * w * h, i })).filter((it) => it.a > 0).sort((p, q) => q.a - p.a);
  const worst = (row, side) => { const s = sum(row.map((r) => r.a)); return Math.max(...row.map((r) => Math.max((side * side * r.a) / (s * s), (s * s) / (side * side * r.a)))); };
  while (rest.length && w > 0.5 && h > 0.5) {
    const side = Math.min(w, h);
    let row = []; let best = Infinity;
    for (const it of rest) { const cand = [...row, it]; const wr = worst(cand, side); if (row.length && wr > best) break; row = cand; best = wr; }
    const area = sum(row.map((r) => r.a)); const thick = area / side;
    let off = 0;
    for (const it of row) {
      const len = it.a / thick;
      out[it.i] = w >= h ? { x, y: y + off, w: thick, h: len } : { x: x + off, y, w: len, h: thick };
      off += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    rest = rest.slice(row.length);
  }
  return out;
}

function drawTreemap({ P, fs, series, count, box, labels, chart }, levels) {
  const vals = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const tops = levels[0] ?? vals.map((_, i) => String(i + 1));
  const groups = [...new Set(tops)];
  const gsum = groups.map((g) => sum(vals.filter((_, i) => tops[i] === g)));
  const rects = squarify(gsum, box.left, box.top, box.right - box.left, box.bottom - box.top);
  groups.forEach((g, gi) => {
    const r = rects[gi];
    if (!r) return;
    const color = chart.colors?.[gi] ?? CHART_COLORS[gi % CHART_COLORS.length];
    const idx = vals.map((_, i) => i).filter((i) => tops[i] === g);
    const head = levels.length > 1 && r.h > fs * 3 ? fs * 1.4 : 0;
    if (head) P.push(`<rect x="${f1(r.x)}" y="${f1(r.y)}" width="${f1(r.w)}" height="${f1(r.h)}" fill="${shade(color, -0.2)}" stroke="#fff"/>${tx(r.x + 4, r.y + fs * 1.05, g, fs, '#fff', 'start', ' font-weight="600"')}`);
    const inner = squarify(idx.map((i) => vals[i]), r.x, r.y + head, r.w, r.h - head);
    idx.forEach((i, k) => {
      const q = inner[k];
      if (!q) return;
      P.push(`<rect x="${f1(q.x)}" y="${f1(q.y)}" width="${f1(q.w)}" height="${f1(q.h)}" fill="${color}" stroke="#fff" stroke-width="1.5"/>`);
      const name = levels[levels.length - 1]?.[i] ?? g;
      if (q.w > textW(name, fs) + 6 && q.h > fs * 1.6) {
        P.push(tx(q.x + 4, q.y + fs * 1.15, name, fs, '#fff', 'start'));
        if (labels && q.h > fs * 2.8) P.push(tx(q.x + 4, q.y + fs * 2.35, labelText({ value: true, ...labels }, { value: vals[i] }), fs * 0.9, '#fff', 'start'));
      }
    });
  });
}

function drawSunburst({ P, fs, series, count, box, chart }, levels) {
  const vals = series[0].values.slice(0, count).map((v) => Math.max(0, v ?? 0));
  const depth = Math.max(1, levels.length);
  const cxp = (box.left + box.right) / 2; const cyp = (box.top + box.bottom) / 2;
  const R = Math.max(10, Math.min(box.right - box.left, box.bottom - box.top) / 2 - 4);
  const r0 = R * 0.18; const ring = (R - r0) / depth;
  const total = sum(vals) || 1;
  // Nodes per level: contiguous runs of the same path prefix, in data order.
  const topIndex = new Map();
  for (let d = 0; d < depth; d += 1) {
    let angle = -Math.PI / 2;
    let i = 0;
    while (i < count) {
      const key = (k) => levels.slice(0, d + 1).map((l) => l[k] ?? '').join('\u0001');
      let j = i;
      let s = 0;
      while (j < count && key(j) === key(i)) { s += vals[j]; j += 1; }
      const a = (s / total) * Math.PI * 2;
      const top = levels[0]?.[i] ?? '';
      if (!topIndex.has(top)) topIndex.set(top, topIndex.size);
      const base = chart.colors?.[topIndex.get(top)] ?? CHART_COLORS[topIndex.get(top) % CHART_COLORS.length];
      const color = shade(base, d * 0.18);
      const ri = r0 + d * ring; const ro = ri + ring;
      const end = angle + a;
      if (a > 0) {
        const p = (rad, q) => `${f1(cxp + Math.cos(rad) * q)} ${f1(cyp + Math.sin(rad) * q)}`;
        const large = a > Math.PI ? 1 : 0;
        const d2 = a >= Math.PI * 2 - 1e-6
          ? `M${p(0, ro)}A${ro} ${ro} 0 1 1 ${p(Math.PI, ro)}A${ro} ${ro} 0 1 1 ${p(0, ro)}M${p(0, ri)}A${ri} ${ri} 0 1 0 ${p(Math.PI, ri)}A${ri} ${ri} 0 1 0 ${p(0, ri)}Z`
          : `M${p(angle, ro)}A${ro} ${ro} 0 ${large} 1 ${p(end, ro)}L${p(end, ri)}A${ri} ${ri} 0 ${large} 0 ${p(angle, ri)}Z`;
        P.push(`<path d="${d2}" fill="${color}" stroke="#fff" stroke-width="1" fill-rule="evenodd"/>`);
        const name = levels[d]?.[i] ?? '';
        const mid = angle + a / 2; const lr = ri + ring / 2;
        if (a * lr > textW(name, fs * 0.85) + 4) P.push(tx(cxp + Math.cos(mid) * lr, cyp + Math.sin(mid) * lr + fs * 0.3, name, fs * 0.85, '#fff'));
      }
      angle = end;
      i = j;
    }
  }
}

function drawHeatmap({ P, fs, text, series, categories, count, box, axes }) {
  const all = series.flatMap((s) => s.values.slice(0, count)).filter((v) => v !== null);
  const ax = makeAxis(Math.min(...all), Math.max(...all), axes.value ?? {}, false);
  const colorOf = (v) => HEAT[Math.floor(Math.max(0, Math.min(0.9999, (v - ax.min) / (ax.max - ax.min || 1))) * HEAT.length)];
  const lw = Math.min((box.right - box.left) * 0.25, Math.max(...series.map((s) => textW(s.name, fs))) + 8);
  const legendW = fs * 4.5;
  const plot = { x: box.left + lw, y: box.top, w: box.right - box.left - lw - legendW, h: box.bottom - box.top - fs * 1.8 };
  const cw = plot.w / count; const ch = plot.h / series.length;
  series.forEach((s, si) => {
    const y = plot.y + plot.h - (si + 1) * ch;
    P.push(tx(plot.x - 4, y + ch / 2 + fs * 0.35, s.name, fs, text, 'end'));
    for (let i = 0; i < count; i += 1) {
      const v = s.values[i];
      if (v === null || v === undefined) continue;
      P.push(`<rect x="${f1(plot.x + i * cw)}" y="${f1(y)}" width="${f1(cw + 0.5)}" height="${f1(ch + 0.5)}" fill="${colorOf(v)}"/>`);
    }
  });
  const every = Math.max(1, Math.ceil((Math.max(...categories.map((c) => textW(c, fs)), fs) + 6) / cw));
  for (let i = 0; i < count; i += every) P.push(tx(plot.x + cw * (i + 0.5), plot.y + plot.h + fs * 1.3, categories[i] ?? '', fs, text));
  // The bands' legend.
  const lx = plot.x + plot.w + 8;
  const nb = HEAT.length;
  for (let b = 0; b < nb; b += 1) {
    const lo = ax.min + ((ax.max - ax.min) * b) / nb;
    const y = plot.y + plot.h - (b + 1) * (plot.h / nb);
    P.push(`<rect x="${f1(lx)}" y="${f1(y)}" width="${f1(fs)}" height="${f1(plot.h / nb)}" fill="${colorOf(lo + (ax.max - ax.min) / nb / 2)}"/>${tx(lx + fs * 1.3, y + plot.h / nb + fs * 0.35, fmtNum(lo, ax.numFmt), fs * 0.85, text, 'start')}`);
  }
}

// ───────────────────────── charts on axes

function drawAxes(cx) {
  const { P, fs, tp, sizeOf, fontOf, lettersOf, text, grid, labels, axes, chart, series, categories, count, kind, box, words } = cx;
  const horizontal = /^bar/.test(kind);
  const vs = sizeOf('value', fs); const cs = sizeOf('category', fs); const ss = sizeOf('secondary', fs);
  const low = horizontal ? vs : cs; // the letters under the plot
  const xValue = kind === 'scatter' || kind === 'bubble';
  const percent = /Percent$/.test(kind) || Boolean(chart.percent);
  const stacked = /Stacked$/.test(kind) || percent;
  const baseType = kind.startsWith('column') || kind.startsWith('bar') ? 'column' : kind.startsWith('line') ? 'line' : kind.startsWith('area') ? 'area' : kind === 'combo' ? null : kind;
  // Layers: what each series draws, and on which axis.
  let layers = [];
  let cats = categories.slice(0, count);
  let special = null;
  if (kind === 'histogram' || kind === 'pareto') {
    let bins;
    if (kind === 'pareto' && categories.some((c) => c && !Number.isFinite(Number(c)))) {
      const pairs = categories.map((c, i) => [c, series[0].values[i] ?? 0]).sort((a, b) => b[1] - a[1]);
      bins = pairs.map(([c, v]) => ({ label: c, count: v }));
    } else {
      bins = histogramBins(series.flatMap((s) => s.values.filter((v) => v !== null)), chart.binning ?? {});
      if (kind === 'pareto') bins.sort((a, b) => b.count - a.count);
    }
    cats = bins.map((b) => b.label);
    const counts = bins.map((b) => b.count);
    layers.push({ s: { ...series[0], name: series[0].name, values: counts }, type: 'column', secondary: false, gap: kind === 'histogram' ? 0.02 : 0.2 });
    if (kind === 'pareto') {
      const tot = sum(counts) || 1;
      let run = 0;
      layers.push({ s: { name: words.cumulative ?? t('sheet.chx.cumulative', null, '%'), color: '#ed7d31', values: counts.map((c) => { run += c; return (run / tot) * 100; }), opt: { marker: true } }, type: 'line', secondary: true, pct: true });
    }
  } else if (kind === 'boxWhisker') {
    const groups = [...new Set(categories.slice(0, count).filter((c) => c !== ''))];
    const byCat = groups.length && groups.length < count;
    cats = byCat ? groups : [''];
    special = { kind: 'box', byCat, groups };
  } else if (kind === 'waterfall') {
    special = { kind: 'waterfall' };
  } else if (kind.startsWith('stock')) {
    // With volume: the first series is the volume, in columns on the first axis; the prices go on the second.
    special = { kind: 'stock', ohlc: /OHLC$/.test(kind), volume: /^stockV/.test(kind) };
    if (special.volume) layers.push({ s: series[0], type: 'column', secondary: false });
  } else if (kind === 'bubble') {
    for (let i = 0; i < series.length; i += 2) layers.push({ s: series[i], size: series[i + 1]?.values ?? [], type: 'bubble', secondary: Boolean(series[i].opt.secondary) });
  } else {
    layers = series.map((s, i) => ({ s, type: s.opt.type || (kind === 'combo' ? (i === 0 ? 'column' : 'line') : kind === 'scatter' ? 'scatter' : baseType), secondary: Boolean(s.opt.secondary) }));
  }
  const n = cats.length;
  // Value ranges per axis.
  const rangeOf = (sec) => {
    const vals = [];
    if (special?.kind === 'box') series.forEach((s) => s.values.slice(0, count).forEach((v) => { if (v !== null) vals.push(v); }));
    else if (special?.kind === 'waterfall') { let run = 0; series[0].values.slice(0, count).forEach((v, i) => { if ((chart.totals ?? []).includes(i)) run = v ?? 0; else run += v ?? 0; vals.push(run); }); }
    else if (special?.kind === 'stock') series.forEach((s, k) => { if (special.volume && (k === 0) === sec) return; s.values.forEach((v) => { if (v !== null) vals.push(v); }); });
    const ls = layers.filter((l) => l.secondary === sec);
    if (stacked && !special) {
      for (let i = 0; i < n; i += 1) {
        let pos = 0; let neg = 0;
        for (const l of ls) { const v = l.s.values[i] ?? 0; if (v >= 0) pos += v; else neg += v; }
        vals.push(pos, neg);
      }
      if (percent) return [0, 100];
    } else for (const l of ls) for (const v of l.s.values.slice(0, xValue ? undefined : n)) if (v !== null && v !== undefined) vals.push(v);
    for (const l of ls) {
      const eb = l.s.opt?.errorBars;
      if (eb) l.s.values.forEach((v, i) => { if (v !== null) { const [p, m] = errorAmounts(l.s, i, eb, chart); vals.push(v + p, v - m); } });
    }
    if (ls.some((l) => l.pct)) return [0, 100];
    return vals.length ? [Math.min(...vals), Math.max(...vals)] : null;
  };
  const r1 = rangeOf(false) ?? [0, 1];
  const r2 = layers.some((l) => l.secondary) || special?.volume ? rangeOf(true) ?? [0, 1] : null;
  const vOpt = axes.value ?? {};
  const ax1 = makeAxis(r1[0], r1[1], percent ? { ...vOpt, max: vOpt.max ?? 100 } : vOpt, !special || special.kind === 'waterfall' || Boolean(special.volume));
  const ax2 = r2 ? makeAxis(r2[0], r2[1], layers.some((l) => l.pct) ? { max: 100, ...(axes.secondary ?? {}) } : axes.secondary ?? {}, !special?.volume) : null;
  const pctFmt = percent ? (v) => `${short(v)}%` : null;
  const lab1 = (v) => (pctFmt ? pctFmt(v) : fmtNum(v, ax1.numFmt));
  const lab2 = (v) => (layers.some((l) => l.pct && l.secondary) ? `${short(v)}%` : fmtNum(v, ax2?.numFmt));
  // The x axis of scatter and bubble charts.
  const xs = categories.slice(0, count).map((c, i) => (Number.isFinite(Number(c)) && c !== '' ? Number(c) : i + 1));
  const axX = xValue ? makeAxis(Math.min(...xs), Math.max(...xs), axes.category ?? {}, false) : null;
  // The plot rectangle.
  const vTitle = axes.value?.title; const cTitle = axes.category?.title; const sTitle = axes.secondary?.title;
  // An axis that is not shown keeps its scale.
  const hideV = Boolean(axes.value?.hidden); const hideC = Boolean(axes.category?.hidden); const hideS = Boolean(axes.secondary?.hidden);
  const valW = horizontal || hideV ? 0 : Math.max(...ax1.ticks.map((v) => textW(lab1(v), vs))) + 8;
  const valW2 = ax2 && !horizontal && !hideS ? Math.max(...ax2.ticks.map((v) => textW(lab2(v), ss))) + 8 : 0;
  const catW = horizontal && !hideC ? Math.min((box.right - box.left) * 0.3, Math.max(...cats.map((c) => textW(c, cs)), cs) + 8) : 0;
  // The table of the values below the plot: a row a series, the categories above them.
  const tableOn = Boolean(chart.dataTable) && !horizontal && !xValue && !special;
  const rowH = fs * 1.45;
  const tableH = tableOn ? rowH * (layers.length + 1) : 0;
  const nameW = tableOn ? Math.min((box.right - box.left) * 0.3, Math.max(...layers.map((l) => textW(l.s.name, fs * 0.9))) + fs * 1.6) : 0;
  const plot = { x: box.left + (horizontal ? catW : Math.max(valW, nameW)) + (vTitle && !horizontal ? fs * 1.4 : 0) + (cTitle && horizontal ? fs * 1.4 : 0), y: box.top + 4 };
  plot.w = box.right - plot.x - 4 - valW2 - (sTitle && ax2 ? fs * 1.4 : 0);
  plot.h = box.bottom - plot.y - (tableOn ? tableH : Math.max(fs, low) * 1.8) - ((horizontal ? vTitle : cTitle) ? fs * 1.4 : 0) - (ax2 && horizontal ? fs * 1.6 : 0);
  if (plot.w < 10 || plot.h < 10) return;
  plotFill(cx, plot);
  // Value gridlines and labels.
  const vpos = (ax, v) => (horizontal ? plot.x + ax.f(v) * plot.w : plot.y + plot.h - ax.f(v) * plot.h);
  const showGrid = axes.value?.gridlines !== false;
  for (const v of ax1.ticks) {
    const p = vpos(ax1, v);
    if (horizontal) {
      if (showGrid) P.push(`<line x1="${f1(p)}" y1="${f1(plot.y)}" x2="${f1(p)}" y2="${f1(plot.y + plot.h)}" stroke="${axes.value?.gridColor ?? grid}"/>`);
      if (!hideV) P.push(tp('value', p, plot.y + plot.h + low * 1.3, lab1(v), fs, text));
    } else {
      if (showGrid) P.push(`<line x1="${f1(plot.x)}" y1="${f1(p)}" x2="${f1(plot.x + plot.w)}" y2="${f1(p)}" stroke="${axes.value?.gridColor ?? grid}"/>`);
      if (!hideV) P.push(tp('value', plot.x - 6, p + vs * 0.35, lab1(v), fs, text, 'end'));
    }
  }
  if (ax2 && !hideS) for (const v of ax2.ticks) {
    const p = vpos(ax2, v);
    if (horizontal) P.push(tp('secondary', p, plot.y + plot.h + low * 2.8, lab2(v), fs, text));
    else P.push(tp('secondary', plot.x + plot.w + 6, p + ss * 0.35, lab2(v), fs, text, 'start'));
  }
  // Category gridlines and labels.
  const rev = Boolean(axes.category?.reverse);
  const gridC = axes.category?.gridColor ?? grid;
  const band = (horizontal ? plot.h : plot.w) / Math.max(1, n);
  const cpos = (i) => (horizontal ? plot.y + band * ((rev ? n - 1 - i : i) + 0.5) : plot.x + band * ((rev ? n - 1 - i : i) + 0.5));
  const xpos = (x) => plot.x + axX.f(x) * plot.w;
  if (xValue) {
    for (const v of axX.ticks) {
      const p = xpos(v);
      if (axes.category?.gridlines) P.push(`<line x1="${f1(p)}" y1="${f1(plot.y)}" x2="${f1(p)}" y2="${f1(plot.y + plot.h)}" stroke="${gridC}"/>`);
      if (!hideC) P.push(tp('category', p, plot.y + plot.h + low * 1.3, fmtNum(v, axX.numFmt), fs, text));
    }
  } else {
    const every = horizontal ? 1 : Math.max(1, Math.ceil((Math.max(...cats.map((c) => textW(c, cs)), cs * 0.62) + 6) / band));
    for (let i = 0; i < n; i += 1) {
      if (axes.category?.gridlines) { const p = horizontal ? plot.y + band * i : plot.x + band * i; P.push(horizontal ? `<line x1="${f1(plot.x)}" y1="${f1(p)}" x2="${f1(plot.x + plot.w)}" y2="${f1(p)}" stroke="${gridC}"/>` : `<line x1="${f1(p)}" y1="${f1(plot.y)}" x2="${f1(p)}" y2="${f1(plot.y + plot.h)}" stroke="${gridC}"/>`); }
      if (hideC) continue;
      if (horizontal) P.push(tp('category', plot.x - 6, cpos(i) + cs * 0.35, cats[i] ?? '', fs, text, 'end'));
      else if (i % every === 0 && !tableOn) P.push(tp('category', cpos(i), plot.y + plot.h + low * 1.3, cats[i] ?? '', fs, text));
    }
  }
  // Axis lines and titles.
  if (!hideC) P.push(horizontal ? `<line x1="${f1(plot.x)}" y1="${f1(plot.y)}" x2="${f1(plot.x)}" y2="${f1(plot.y + plot.h)}" stroke="${text}" stroke-opacity="0.5"/>` : `<line x1="${f1(plot.x)}" y1="${f1(plot.y + plot.h)}" x2="${f1(plot.x + plot.w)}" y2="${f1(plot.y + plot.h)}" stroke="${text}" stroke-opacity="0.5"/>`);
  if (tableOn) {
    const y0 = plot.y + plot.h; const x0 = plot.x - nameW; const x1 = plot.x + plot.w;
    const small = fs * 0.9;
    const fit = (s, width) => { let out = String(s); while (out.length > 1 && textW(out, small) > width - 4) out = `${out.slice(0, -2)}…`; return out; };
    const lines = [];
    for (let k = 0; k <= layers.length; k += 1) lines.push(`M${f1(k ? x0 : plot.x)} ${f1(y0 + rowH * k)}H${f1(x1)}`);
    lines.push(`M${f1(x0)} ${f1(y0 + tableH)}H${f1(x1)}M${f1(x0)} ${f1(y0 + rowH)}V${f1(y0 + tableH)}`);
    for (let i = 0; i <= n; i += 1) lines.push(`M${f1(plot.x + band * i)} ${f1(y0)}V${f1(y0 + tableH)}`);
    P.push(`<g class="chart-table"><path d="${lines.join('')}" fill="none" stroke="${grid}"/>`);
    for (let i = 0; i < n; i += 1) P.push(tx(cpos(i), y0 + rowH * 0.72, fit(cats[i] ?? '', band), small, text));
    layers.forEach((l, k) => {
      const y = y0 + rowH * (k + 1);
      P.push(`<rect x="${f1(x0 + 4)}" y="${f1(y + rowH * 0.3)}" width="${f1(small * 0.6)}" height="${f1(small * 0.6)}" fill="${l.s.color}"/>`, tx(x0 + small * 1.1, y + rowH * 0.72, fit(l.s.name ?? '', nameW - small * 1.1), small, text, 'start'));
      for (let i = 0; i < n; i += 1) { const v = l.s.values[i]; if (v !== null && v !== undefined) P.push(tx(cpos(i), y + rowH * 0.72, fit(fmtNum(v, ax1.numFmt), band), small, text)); }
    });
    P.push('</g>');
  }
  const below = plot.y + plot.h + (tableOn ? tableH - fs * 1.4 : 0) + Math.max(fs, low) * (ax2 && horizontal ? 4.2 : 2.8);
  const sideTitle = (part, s, x) => P.push(`<text x="${f1(x)}" y="${f1(plot.y + plot.h / 2)}" text-anchor="middle" font-size="${f1(sizeOf(part, fs))}" fill="${fontOf(part).color ?? text}"${lettersOf(part)} transform="rotate(-90 ${f1(x)} ${f1(plot.y + plot.h / 2)})">${escapeHtml(s)}</text>`);
  if (horizontal) { if (vTitle) P.push(tp('valueTitle', plot.x + plot.w / 2, below, vTitle, fs, text)); if (cTitle) sideTitle('categoryTitle', cTitle, box.left + fs * 0.8); } else { if (vTitle) sideTitle('valueTitle', vTitle, box.left + fs * 0.8); if (cTitle) P.push(tp('categoryTitle', plot.x + plot.w / 2, below, cTitle, fs, text)); }
  if (sTitle && ax2 && !horizontal) sideTitle('secondaryTitle', sTitle, box.right - fs * 0.4);
  const axOf = (l) => (l.secondary && ax2 ? ax2 : ax1);
  const lblCfg = labels;
  const putLabel = (x, y, s, anchor = 'middle', color = text) => P.push(tp('labels', x, y, s, Math.max(8, fs * 0.85), color, anchor));
  // Specials.
  if (special?.kind === 'box') { drawBoxes(cx, plot, ax1, vpos, cpos, band, special, horizontal); return; }
  if (special?.kind === 'waterfall') {
    const vals = series[0].values.slice(0, n);
    const totals = chart.totals ?? [];
    let run = 0; let prevEnd = null;
    vals.forEach((v0, i) => {
      const v = v0 ?? 0;
      const isTotal = totals.includes(i);
      const from = isTotal ? 0 : run; const to = isTotal ? v : run + v;
      run = to;
      const color = isTotal ? '#4472c4' : v >= 0 ? '#70ad47' : '#c00000';
      const a = vpos(ax1, Math.min(from, to)); const b = vpos(ax1, Math.max(from, to));
      const bw = band * 0.62; const c = cpos(i);
      P.push(`<rect x="${f1(c - bw / 2)}" y="${f1(Math.min(a, b))}" width="${f1(bw)}" height="${f1(Math.max(0.5, Math.abs(a - b)))}" fill="${color}"/>`);
      if (prevEnd !== null) P.push(`<line x1="${f1(c - band + bw / 2)}" y1="${f1(prevEnd)}" x2="${f1(c - bw / 2)}" y2="${f1(prevEnd)}" stroke="${text}" stroke-opacity="0.5" stroke-dasharray="2 2"/>`);
      prevEnd = vpos(ax1, to);
      if (lblCfg) putLabel(c, Math.min(a, b) - 4, labelText(lblCfg, { value: v, category: cats[i], series: series[0].name }));
    });
    return;
  }
  if (special?.kind === 'stock') {
    const at = special.volume ? 1 : 0;
    const get = (k) => series[k + at]?.values ?? [];
    const [o, hi, lo, cl] = special.ohlc ? [get(0), get(1), get(2), get(3)] : [null, get(0), get(1), get(2)];
    const pax = special.volume && ax2 ? ax2 : ax1;
    if (special.volume) {
      const bw = band * 0.6;
      for (let i = 0; i < n; i += 1) {
        const v = series[0].values[i];
        if (v === null || v === undefined) continue;
        const a = vpos(ax1, Math.max(ax1.min, 0)); const b = vpos(ax1, Math.min(ax1.max, v));
        P.push(`<rect class="chart-volume" x="${f1(cpos(i) - bw / 2)}" y="${f1(Math.min(a, b))}" width="${f1(bw)}" height="${f1(Math.max(0.5, Math.abs(a - b)))}" fill="${series[0].color}" fill-opacity="0.75"/>`);
      }
    }
    for (let i = 0; i < n; i += 1) {
      const c = cpos(i);
      if (hi[i] !== null && lo[i] !== null && hi[i] !== undefined) P.push(`<line x1="${f1(c)}" y1="${f1(vpos(pax, hi[i]))}" x2="${f1(c)}" y2="${f1(vpos(pax, lo[i]))}" stroke="${text}" stroke-width="1.2"/>`);
      if (o && o[i] !== null && cl[i] !== null && o[i] !== undefined) {
        const up = cl[i] >= o[i];
        const a = vpos(pax, o[i]); const b = vpos(pax, cl[i]);
        const bw = band * 0.5;
        P.push(`<rect x="${f1(c - bw / 2)}" y="${f1(Math.min(a, b))}" width="${f1(bw)}" height="${f1(Math.max(1, Math.abs(a - b)))}" fill="${up ? '#ffffff' : '#404040'}" stroke="${text}"/>`);
      } else if (cl[i] !== null && cl[i] !== undefined) {
        const y = vpos(pax, cl[i]);
        P.push(`<line x1="${f1(c)}" y1="${f1(y)}" x2="${f1(c + band * 0.25)}" y2="${f1(y)}" stroke="${text}" stroke-width="2"/>`);
      }
    }
    return;
  }
  // Columns.
  const colLayers = layers.filter((l) => l.type === 'column');
  const gap = colLayers[0]?.gap ?? 0.28;
  const nCol = stacked ? 1 : Math.max(1, colLayers.length);
  const asked = chart.gapWidth !== undefined || chart.overlap !== undefined;
  const lap = asked ? Math.max(-1, Math.min(1, (Number(chart.overlap) || 0) / 100)) : 0;
  const barW = asked ? band / (nCol - lap * (nCol - 1) + Math.max(0, Number(chart.gapWidth ?? 150) || 0) / 100) : (band * (1 - gap)) / nCol;
  const stepW = barW * (1 - lap);
  const groupW = barW + stepW * (nCol - 1);
  const thick = barW * (asked ? 1 : 0.92);
  const deep = chart.depth ? Math.min(14, thick * 0.4) : 0;
  const pos = new Array(n).fill(0); const neg = new Array(n).fill(0);
  const totalsAt = (ls) => Array.from({ length: n }, (_, i) => sum(ls.map((l) => Math.abs(l.s.values[i] ?? 0))) || 1);
  const colTot = totalsAt(colLayers);
  colLayers.forEach((l, k) => {
    const ax = axOf(l);
    for (let i = 0; i < n; i += 1) {
      let v = l.s.values[i];
      if (v === null || v === undefined) continue;
      if (percent) v = (v / colTot[i]) * 100;
      let from = 0; let to = v;
      if (stacked) { if (v >= 0) { from = pos[i]; to = pos[i] += v; } else { from = neg[i]; to = neg[i] += v; } }
      const a = vpos(ax, Math.max(ax.min, Math.min(from, to))); const b = vpos(ax, Math.min(ax.max, Math.max(from, to)));
      const off = cpos(i) - groupW / 2 + (stacked ? 0 : k * stepW);
      const color = l.s.opt?.points?.[i] ?? l.s.color;
      if (deep) P.push(columnDepth(horizontal ? { x: Math.min(a, b), y: off, w: Math.abs(b - a), h: thick } : { x: off, y: Math.min(a, b), w: thick, h: Math.abs(b - a) }, deep, color));
      if (horizontal) P.push(`<rect x="${f1(Math.min(a, b))}" y="${f1(off)}" width="${f1(Math.max(0.5, Math.abs(b - a)))}" height="${f1(thick)}" fill="${color}"/>`);
      else P.push(`<rect x="${f1(off)}" y="${f1(Math.min(a, b))}" width="${f1(thick)}" height="${f1(Math.max(0.5, Math.abs(b - a)))}" fill="${color}"/>`);
      const mid = off + thick / 2;
      if (l.s.opt?.errorBars) errorBar(cx, l.s, i, horizontal ? mid : mid, ax, vpos, horizontal, v);
      if (lblCfg && v) {
        const s = labelText(lblCfg, { value: l.s.values[i], category: cats[i], series: l.s.name, percent: (l.s.values[i] ?? 0) / colTot[i] });
        const inside = stacked || lblCfg.position === 'center' || lblCfg.position === 'inside';
        if (horizontal) putLabel(inside ? (a + b) / 2 : Math.max(a, b) + 4, off + thick / 2 + fs * 0.32, s, inside ? 'middle' : 'start', inside ? '#fff' : text);
        else putLabel(mid, inside ? (a + b) / 2 + fs * 0.32 : Math.min(a, b) - 4, s, 'middle', inside ? '#fff' : text);
      }
    }
  });
  // Lines, areas, scatter and bubbles.
  const lineLayers = layers.filter((l) => l.type !== 'column');
  const lineTot = totalsAt(lineLayers.filter((l) => l.type === 'line'));
  const areaTot = totalsAt(lineLayers.filter((l) => l.type === 'area'));
  const spans = [];
  const runLine = new Array(n).fill(0); const runArea = new Array(n).fill(0);
  for (const l of lineLayers) {
    const ax = axOf(l);
    const s = l.s;
    const pts = []; const lows = [];
    const m = xValue ? s.values.length : n;
    for (let i = 0; i < m; i += 1) {
      let v = s.values[i];
      if (v === null || v === undefined) { pts.push(null); lows.push(null); continue; }
      const tot = l.type === 'area' ? areaTot : lineTot;
      if (percent && !xValue) v = (v / tot[i]) * 100;
      let from = 0; let to = v;
      if (stacked && !xValue && !l.pct) { const run = l.type === 'area' ? runArea : runLine; from = run[i]; to = run[i] += v; }
      const x = xValue ? xpos(xs[i] ?? i + 1) : cpos(i);
      if (horizontal) { pts.push([vpos(ax, to), x]); lows.push([vpos(ax, from), x]); } else { pts.push([x, vpos(ax, to)]); lows.push([x, vpos(ax, from)]); }
    }
    if (l.type === 'line' || l.type === 'area') spans.push(pts);
    if (l.type === 'bubble') {
      const sizes = l.size.map((v) => Math.abs(v ?? 0));
      const maxS = Math.max(...sizes, 1e-9);
      const rMax = Math.min(plot.w, plot.h) / 8;
      pts.forEach((p, i) => { if (p) P.push(`<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="${f1(Math.max(2, Math.sqrt(sizes[i] / maxS) * rMax))}" fill="${s.color}" fill-opacity="0.7" stroke="${s.color}"/>`); });
      if (lblCfg) pts.forEach((p, i) => { if (p) putLabel(p[0], p[1] + fs * 0.3, labelText(lblCfg, { value: s.values[i], category: categories[i], series: s.name })); });
      continue;
    }
    if (l.type !== 'scatter' || s.opt?.line || s.opt?.smooth) {
      const segs = [];
      let cur = [];
      pts.forEach((p) => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
      if (cur.length) segs.push(cur);
      const smooth = Boolean(s.opt?.smooth);
      for (const seg of segs) {
        const d = smooth ? smoothPath(seg) : seg.map((p, i) => `${i ? 'L' : 'M'}${f1(p[0])} ${f1(p[1])}`).join('');
        if (l.type === 'area') {
          const base = lows.filter(Boolean).filter((q) => seg.some((p) => (horizontal ? p[1] === q[1] : p[0] === q[0]))).reverse();
          P.push(`<path d="${d}${base.map((q) => `L${f1(q[0])} ${f1(q[1])}`).join('')}Z" fill="${s.color}" fill-opacity="${stacked ? 0.85 : 0.55}" stroke="${s.color}"/>`);
        } else P.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${f1(Number(s.opt?.width) || 2.4)}"${DASHES[s.opt?.dash] ? ` stroke-dasharray="${DASHES[s.opt.dash]}"` : ''} stroke-linejoin="round"/>`);
      }
    }
    const markers = l.type === 'scatter' || s.opt?.marker === true || (s.opt?.marker !== false && (kind === 'lineMarkers' || l.pct));
    if (markers) pts.forEach((p, i) => { if (p) P.push(`<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="${l.type === 'scatter' ? 4 : 3.4}" fill="${s.opt?.points?.[i] ?? s.color}" stroke="#fff" stroke-width="1"/>`); });
    if (s.opt?.errorBars) pts.forEach((p, i) => { if (p) errorBar(cx, s, i, horizontal ? p[1] : p[0], ax, vpos, horizontal, s.values[i]); });
    if (lblCfg) pts.forEach((p, i) => {
      if (!p) return;
      const below2 = lblCfg.position === 'below';
      putLabel(p[0] + (horizontal ? 6 : 0), p[1] + (horizontal ? fs * 0.3 : below2 ? fs * 1.2 : -6), labelText(lblCfg, { value: s.values[i], category: cats[i], series: s.name }), horizontal ? 'start' : 'middle');
    });
  }
  // Lines to the axis, between the highest and the lowest point, and bars between the first and the last series.
  if (spans.length && !horizontal && !xValue) {
    for (let i = 0; i < n; i += 1) {
      const ys = spans.map((pts) => pts[i]).filter(Boolean).map((p) => p[1]);
      if (!ys.length) continue;
      const x = f1(cpos(i));
      if (chart.upDownBars && ys.length > 1) {
        const [a, b] = [ys[0], ys[ys.length - 1]];
        P.push(`<rect class="chart-updown" x="${f1(cpos(i) - band * 0.2)}" y="${f1(Math.min(a, b))}" width="${f1(band * 0.4)}" height="${f1(Math.max(1, Math.abs(a - b)))}" fill="${b <= a ? '#ffffff' : '#595959'}" fill-opacity="0.85" stroke="${text}"/>`);
      }
      if (chart.hiLowLines) P.push(`<line class="chart-hilow" x1="${x}" y1="${f1(Math.min(...ys))}" x2="${x}" y2="${f1(Math.max(...ys))}" stroke="${text}"/>`);
      if (chart.dropLines) P.push(`<line class="chart-drop" x1="${x}" y1="${f1(Math.min(...ys))}" x2="${x}" y2="${f1(plot.y + plot.h)}" stroke="${text}" stroke-opacity="0.6"/>`);
    }
  }
  // Trendlines.
  for (const l of layers) {
    const t = l.s.opt?.trendline;
    if (!t || !t.type) continue;
    const ax = axOf(l);
    const X = xValue ? xs.slice(0, l.s.values.length) : l.s.values.slice(0, n).map((_, i) => i + 1);
    const fit = fitTrend(X, l.s.values.map((v) => (v === null || v === undefined ? NaN : v)), t);
    if (!fit) continue;
    const toPx = (x, y) => {
      const c = xValue ? xpos(x) : horizontal ? plot.y + band * ((rev ? n - x : x - 1) + 0.5) : plot.x + band * ((rev ? n - x : x - 1) + 0.5);
      const v = vpos(ax, Math.max(ax.min, Math.min(ax.max, y)));
      return horizontal ? [v, c] : [c, v];
    };
    let ptsT;
    if (fit.points) ptsT = fit.points.map(([x, y]) => toPx(x, y));
    else {
      const a = fit.lo - (Number(t.backward) || 0); const b = fit.hi + (Number(t.forward) || 0);
      ptsT = Array.from({ length: 41 }, (_, k) => { const x = a + ((b - a) * k) / 40; return toPx(x, fit.f(x)); }).filter((p) => p.every(Number.isFinite));
    }
    if (ptsT.length < 2) continue;
    P.push(`<path d="${ptsT.map((p, i) => `${i ? 'L' : 'M'}${f1(p[0])} ${f1(p[1])}`).join('')}" fill="none" stroke="${l.s.color}" stroke-width="1.5" stroke-dasharray="5 3" class="trendline"/>`);
    const bits = [];
    if (t.showEquation && fit.eq) bits.push(fit.eq);
    if (t.showR2 && fit.r2 !== null) bits.push(`R² = ${fit.r2.toFixed(4)}`);
    if (bits.length) {
      const [ex, ey] = ptsT[ptsT.length - 1];
      bits.forEach((b, k) => P.push(tx(Math.min(ex, plot.x + plot.w - 4), Math.max(plot.y + fs, ey - 6 - (bits.length - 1 - k) * fs * 1.1), b, fs * 0.85, l.s.color, 'end')));
    }
  }
}

/** What chartplus.js draws with. */
const HELP = { f1, shade, labelText, makeAxis, textW, fmtNum, t, escapeHtml };

/** The upper and the right side of a column that looks deep. */
function columnDepth({ x, y, w, h }, d, color) {
  const q = (...pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${f1(p[0])} ${f1(p[1])}`).join('');
  return `<path class="chart-depth" d="${q([x, y], [x + d, y - d * 0.6], [x + w + d, y - d * 0.6], [x + w, y])}Z" fill="${shade(color, 0.25)}"/><path d="${q([x + w, y], [x + w + d, y - d * 0.6], [x + w + d, y + h - d * 0.6], [x + w, y + h])}Z" fill="${shade(color, -0.3)}"/>`;
}

/** A Catmull-Rom curve through the points, as cubic Béziers. */
function smoothPath(p) {
  if (p.length < 3) return p.map((q, i) => `${i ? 'L' : 'M'}${f1(q[0])} ${f1(q[1])}`).join('');
  let d = `M${f1(p[0][0])} ${f1(p[0][1])}`;
  for (let i = 0; i < p.length - 1; i += 1) {
    const p0 = p[i - 1] ?? p[i]; const p1 = p[i]; const p2 = p[i + 1]; const p3 = p[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f1(c1[0])} ${f1(c1[1])} ${f1(c2[0])} ${f1(c2[1])} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d;
}

/** (plus, minus) of a point's error bar. */
function errorAmounts(s, i, eb, chart) {
  const v = s.values[i] ?? 0;
  const k = Number(eb.value);
  let p = 0;
  const vals = s.values.filter((x) => x !== null && x !== undefined);
  switch (eb.type) {
    case 'percent': p = Math.abs(v) * ((Number.isFinite(k) ? k : 5) / 100); break;
    case 'stdDev': p = stdev(vals) * (Number.isFinite(k) && k > 0 ? k : 1); break;
    case 'stdErr': p = stdev(vals) / Math.sqrt(vals.length || 1); break;
    case 'custom': {
      const c = chart.computed?.errors?.[s.index] ?? {};
      const plus = Math.abs(val(c.plus?.[i]) ?? 0); const minus = Math.abs(val(c.minus?.[i]) ?? 0);
      return [eb.direction === 'minus' ? 0 : plus, eb.direction === 'plus' ? 0 : minus];
    }
    default: p = Number.isFinite(k) ? Math.abs(k) : 1;
  }
  return [eb.direction === 'minus' ? 0 : p, eb.direction === 'plus' ? 0 : p];
}

function errorBar(cx, s, i, at, ax, vpos, horizontal, shown) {
  const eb = s.opt.errorBars;
  if (!eb?.type) return;
  // Standard deviation bars are centred on the series' mean, the way spreadsheet programs draw them.
  const vals = s.values.filter((x) => x !== null && x !== undefined);
  const centre = eb.type === 'stdDev' ? mean(vals) : shown;
  const [p, m] = errorAmounts(s, i, eb, cx.chart);
  const a = vpos(ax, centre + p); const b = vpos(ax, centre - m);
  const cap = 4;
  const c = cx.text;
  if (horizontal) cx.P.push(`<path d="M${f1(b)} ${f1(at)}H${f1(a)}M${f1(a)} ${f1(at - cap)}V${f1(at + cap)}M${f1(b)} ${f1(at - cap)}V${f1(at + cap)}" stroke="${c}" stroke-width="1" fill="none" class="error-bar"/>`);
  else cx.P.push(`<path d="M${f1(at)} ${f1(b)}V${f1(a)}M${f1(at - cap)} ${f1(a)}H${f1(at + cap)}M${f1(at - cap)} ${f1(b)}H${f1(at + cap)}" stroke="${c}" stroke-width="1" fill="none" class="error-bar"/>`);
}

function drawBoxes(cx, plot, ax, vpos, cpos, band, special, horizontal) {
  const { P, series, categories, count, chart, text, labels, fs } = cx;
  const o = chart.box ?? {};
  const groups = special.byCat ? special.groups : [''];
  const nS = series.length;
  const bw = (band * 0.7) / nS;
  groups.forEach((g, gi) => {
    series.forEach((s, si) => {
      const vals = s.values.slice(0, count).filter((v, i) => v !== null && v !== undefined && (!special.byCat || categories[i] === g)).sort((a, b) => a - b);
      if (!vals.length) return;
      const ex = o.quartiles === 'exclusive';
      const q1 = quartile(vals, 1, ex); const q2 = quartile(vals, 2, ex); const q3 = quartile(vals, 3, ex);
      const iqr = q3 - q1;
      const inside = vals.filter((v) => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr);
      const lo = Math.min(...inside); const hi = Math.max(...inside);
      const c = cpos(gi) - (band * 0.7) / 2 + bw * (si + 0.5);
      const half = bw * 0.4;
      const y = (v) => vpos(ax, v);
      const seg = (a, b, c2, d) => (horizontal ? `M${f1(b)} ${f1(a)}L${f1(d)} ${f1(c2)}` : `M${f1(a)} ${f1(b)}L${f1(c2)} ${f1(d)}`);
      P.push(`<path d="${seg(c, y(lo), c, y(q1))}${seg(c, y(q3), c, y(hi))}${seg(c - half / 2, y(lo), c + half / 2, y(lo))}${seg(c - half / 2, y(hi), c + half / 2, y(hi))}" stroke="${text}" fill="none"/>`);
      const ya = y(q3); const yb = y(q1);
      if (horizontal) P.push(`<rect x="${f1(Math.min(ya, yb))}" y="${f1(c - half)}" width="${f1(Math.abs(ya - yb))}" height="${f1(half * 2)}" fill="${s.color}" fill-opacity="0.85" stroke="${text}"/>`);
      else P.push(`<rect x="${f1(c - half)}" y="${f1(Math.min(ya, yb))}" width="${f1(half * 2)}" height="${f1(Math.max(1, Math.abs(ya - yb)))}" fill="${s.color}" fill-opacity="0.85" stroke="${text}"/>`);
      P.push(`<path d="${seg(c - half, y(q2), c + half, y(q2))}" stroke="${text}" stroke-width="1.5"/>`);
      if (o.mean !== false) { const m = mean(vals); const [mx, my] = horizontal ? [y(m), c] : [c, y(m)]; P.push(`<path d="M${f1(mx - 3)} ${f1(my - 3)}L${f1(mx + 3)} ${f1(my + 3)}M${f1(mx - 3)} ${f1(my + 3)}L${f1(mx + 3)} ${f1(my - 3)}" stroke="${text}" stroke-width="1.4"/>`); }
      if (o.outliers !== false) vals.filter((v) => v < lo || v > hi).forEach((v) => { const [px, py] = horizontal ? [y(v), c] : [c, y(v)]; P.push(`<circle cx="${f1(px)}" cy="${f1(py)}" r="2.6" fill="none" stroke="${s.color}"/>`); });
      if (labels) P.push(tx(horizontal ? y(q2) : c + half + 2, horizontal ? c - half - 2 : y(q2) + fs * 0.3, fmtNum(q2, labels.numFmt), fs * 0.8, text, 'start'));
    });
  });
}
