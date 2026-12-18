// Charts as SVG, for the spreadsheet (a chart over the cells) and the slides (a chart element).
// Input: { kind, title, categories, series: [{ name, values, color? }], legend, stacked } — the
// spreadsheet core computes categories and series from the chart's data range.
import { escapeHtml } from '../ui/dom.js';
import { chartxSvg, isExtended } from './chartx.js';

/** About how wide `text` draws at `fs` px: wide (Korean, Chinese, Japanese) characters count as a full em. */
const textW = (text, fs) => [...String(text ?? '')].reduce((w, ch) => w + (ch.codePointAt(0) > 0x2e80 ? 1 : 0.62), 0) * fs;

export const CHART_KINDS = ['column', 'columnStacked', 'bar', 'barStacked', 'line', 'lineMarkers', 'area', 'areaStacked', 'pie', 'doughnut', 'scatter', 'radar'];
export const CHART_COLORS = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e', '#636363', '#997300', '#255e91', '#43682b'];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : 0);
const fmt = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${+(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${+(v / 1e3).toFixed(1)}K`;
  return String(+v.toFixed(a < 1 && a > 0 ? 2 : 1));
};

/** A "nice" axis: [min, max, step] covering lo…hi with about `ticks` steps. */
export function niceAxis(lo, hi, ticks = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1, 0.2];
  if (lo === hi) { if (lo === 0) return [0, 1, 0.2]; lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const span = hi - lo;
  const raw = span / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
}

/** The kind's family and options. */
function kindOf(kind) {
  const k = kind ?? 'column';
  return {
    family: k.startsWith('column') ? 'column' : k.startsWith('bar') ? 'bar' : k.startsWith('line') ? 'line' : k.startsWith('area') ? 'area' : k,
    stacked: /Stacked$/.test(k),
    markers: k === 'lineMarkers' || k === 'scatter' || k === 'radar',
  };
}

/**
 * The chart as an SVG string of the given size (px).
 * opts: { text: '#333', grid: '#ddd', font: 'Segoe UI', background: null|'#fff', fontSize: 12 }
 */
export function chartSvg(chart, width, height, opts = {}) {
  if (isExtended(chart)) return chartxSvg(chart, width, height, opts);
  const w = Math.max(60, width);
  const h = Math.max(40, height);
  const text = opts.text ?? '#404040';
  const grid = opts.grid ?? '#d9d9d9';
  const font = opts.font ?? 'Segoe UI, Malgun Gothic, sans-serif';
  const fs = opts.fontSize ?? Math.max(9, Math.min(13, Math.round(Math.min(w, h) / 26)));
  const series = (chart.series ?? []).map((s, i) => ({ ...s, values: (s.values ?? []).map(num), color: s.color || (chart.colors?.[i]) || CHART_COLORS[i % CHART_COLORS.length] }));
  const categories = (chart.categories ?? []).map((c) => String(c ?? ''));
  const count = Math.max(categories.length, ...series.map((s) => s.values.length), 0);
  const kind = kindOf(chart.kind ?? chart.type);
  const { family, markers } = kind;
  // 100 % stacked: each category's values as shares of its total.
  const percent = Boolean(chart.percent) && ['column', 'bar', 'line', 'area'].includes(family);
  const stacked = kind.stacked || percent;
  if (percent) {
    for (let i = 0; i < count; i += 1) {
      const total = series.reduce((acc, s2) => acc + Math.abs(s2.values[i] ?? 0), 0) || 1;
      for (const s2 of series) if (i < s2.values.length) s2.values[i] = (s2.values[i] / total) * 100;
    }
  }
  const labels = Boolean(chart.dataLabels);
  const label = (x, y, v, anchor = 'middle', color = text) => parts.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="${Math.max(8, fs * 0.85)}" fill="${color}">${percent ? `${Math.round(v)}%` : fmt(v)}</text>`);
  const parts = [];
  if (opts.background) parts.push(`<rect width="${w}" height="${h}" fill="${opts.background}"/>`);
  let top = 8;
  if (chart.title) {
    parts.push(`<text x="${w / 2}" y="${top + fs * 1.3}" text-anchor="middle" font-size="${Math.round(fs * 1.35)}" font-weight="600" fill="${text}">${escapeHtml(chart.title)}</text>`);
    top += fs * 2.1;
  }
  const legendPos = chart.legend ?? 'right';
  const pieLike = family === 'pie' || family === 'doughnut';
  const legendItems = pieLike ? categories.map((c, i) => ({ name: c || String(i + 1), color: chart.colors?.[i] ?? series[0]?.pointColors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length] })) : series.map((s, i) => ({ name: s.name || `Series ${i + 1}`, color: s.color }));
  let left = 8; let right = w - 8; let bottom = h - 8;
  if (legendPos !== 'none' && legendItems.length) {
    if (legendPos === 'right' || legendPos === 'left') {
      const lw = Math.min(w * 0.32, Math.max(...legendItems.map((it) => textW(it.name, fs))) + fs * 2);
      const x0 = legendPos === 'right' ? w - lw - 4 : 8;
      const y0 = top + Math.max(0, (bottom - top - legendItems.length * fs * 1.5) / 2);
      legendItems.forEach((it, i) => {
        const y = y0 + i * fs * 1.5;
        parts.push(`<rect x="${x0}" y="${y}" width="${fs * 0.8}" height="${fs * 0.8}" fill="${it.color}"/><text x="${x0 + fs * 1.15}" y="${y + fs * 0.75}" font-size="${fs}" fill="${text}">${escapeHtml(it.name)}</text>`);
      });
      if (legendPos === 'right') right = x0 - 8; else left = x0 + lw + 4;
    } else {
      const itemW = (it) => textW(it.name, fs) + fs * 2;
      const total = legendItems.reduce((s, it) => s + itemW(it), 0);
      let x = Math.max(8, (w - total) / 2);
      const y = legendPos === 'top' ? top : h - fs * 1.4;
      for (const it of legendItems) {
        parts.push(`<rect x="${x}" y="${y}" width="${fs * 0.8}" height="${fs * 0.8}" fill="${it.color}"/><text x="${x + fs * 1.15}" y="${y + fs * 0.75}" font-size="${fs}" fill="${text}">${escapeHtml(it.name)}</text>`);
        x += itemW(it);
      }
      if (legendPos === 'top') top += fs * 1.8; else bottom = h - fs * 2;
    }
  }
  if (!count || !series.length) {
    parts.push(`<text x="${w / 2}" y="${h / 2}" text-anchor="middle" font-size="${fs}" fill="${text}" opacity="0.6">—</text>`);
    return wrap(w, h, font, parts);
  }
  if (pieLike) {
    const values = series[0].values.slice(0, count).map((v) => Math.max(0, v));
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const cx = (left + right) / 2; const cy = (top + bottom) / 2;
    const r = Math.max(10, Math.min(right - left, bottom - top) / 2 - 4);
    const inner = family === 'doughnut' ? r * 0.55 : 0;
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      const a = (v / total) * Math.PI * 2;
      const color = legendItems[i]?.color ?? CHART_COLORS[i % CHART_COLORS.length];
      const end = angle + a;
      const large = a > Math.PI ? 1 : 0;
      const p = (rad, rr) => `${(cx + Math.cos(rad) * rr).toFixed(2)} ${(cy + Math.sin(rad) * rr).toFixed(2)}`;
      if (v > 0) {
        const d = a >= Math.PI * 2 - 1e-6
          ? `M${p(0, r)}A${r} ${r} 0 1 1 ${p(Math.PI, r)}A${r} ${r} 0 1 1 ${p(0, r)}${inner ? `M${p(0, inner)}A${inner} ${inner} 0 1 0 ${p(Math.PI, inner)}A${inner} ${inner} 0 1 0 ${p(0, inner)}` : ''}Z`
          : inner
            ? `M${p(angle, r)}A${r} ${r} 0 ${large} 1 ${p(end, r)}L${p(end, inner)}A${inner} ${inner} 0 ${large} 0 ${p(angle, inner)}Z`
            : `M${cx} ${cy}L${p(angle, r)}A${r} ${r} 0 ${large} 1 ${p(end, r)}Z`;
        parts.push(`<path d="${d}" fill="${color}" stroke="#fff" stroke-width="1" fill-rule="evenodd"/>`);
        if (a > 0.25) {
          const mid = angle + a / 2;
          const lr = inner ? (r + inner) / 2 : r * 0.62;
          parts.push(`<text x="${cx + Math.cos(mid) * lr}" y="${cy + Math.sin(mid) * lr + fs * 0.35}" text-anchor="middle" font-size="${fs}" fill="#fff" font-weight="600">${labels && !chart.percent ? fmt(v) : `${Math.round((v / total) * 100)}%`}</text>`);
        }
      }
      angle = end;
    });
    return wrap(w, h, font, parts);
  }
  if (family === 'radar') {
    const cx = (left + right) / 2; const cy = (top + bottom) / 2;
    const r = Math.max(10, Math.min(right - left, bottom - top) / 2 - fs * 2);
    const max = niceAxis(0, Math.max(0, ...series.flatMap((s) => s.values)))[1] || 1;
    const pt = (i, v) => { const a = -Math.PI / 2 + (i / count) * Math.PI * 2; return [cx + Math.cos(a) * r * (v / max), cy + Math.sin(a) * r * (v / max)]; };
    for (let ring = 1; ring <= 4; ring += 1) parts.push(`<polygon points="${Array.from({ length: count }, (_, i) => pt(i, (max * ring) / 4).join(',')).join(' ')}" fill="none" stroke="${grid}"/>`);
    for (let i = 0; i < count; i += 1) {
      const [x, y] = pt(i, max);
      parts.push(`<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${grid}"/>`);
      const [lx, ly] = pt(i, max * 1.12);
      parts.push(`<text x="${lx}" y="${ly + fs * 0.35}" text-anchor="middle" font-size="${fs}" fill="${text}">${escapeHtml(categories[i] ?? '')}</text>`);
    }
    for (const s of series) {
      const pts = Array.from({ length: count }, (_, i) => pt(i, s.values[i] ?? 0));
      parts.push(`<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${s.color}" fill-opacity="0.18" stroke="${s.color}" stroke-width="2"/>`);
      for (const [x, y] of pts) parts.push(`<circle cx="${x}" cy="${y}" r="3" fill="${s.color}"/>`);
    }
    return wrap(w, h, font, parts);
  }
  // Axes charts.
  const horizontal = family === 'bar';
  let lo = 0; let hi = 0;
  if (family === 'scatter') {
    const xs = series[0]?.xValues ?? categories.map((c, i) => (Number.isFinite(Number(c)) && c !== '' ? Number(c) : i + 1));
    const xr = niceAxis(Math.min(...xs), Math.max(...xs));
    const ys = series.flatMap((s) => s.values);
    const yr = niceAxis(Math.min(0, ...ys), Math.max(...ys));
    const labelW = Math.max(...[yr[0], yr[1]].map((v) => textW(fmt(v), fs))) + 8;
    const plot = { x: left + labelW, y: top + 4, w: right - left - labelW - 4, h: bottom - top - fs * 1.8 };
    axisGrid(parts, plot, yr, false, fs, text, grid);
    for (let v = xr[0]; v <= xr[1] + 1e-9; v += xr[2]) {
      const x = plot.x + ((v - xr[0]) / (xr[1] - xr[0] || 1)) * plot.w;
      parts.push(`<text x="${x}" y="${plot.y + plot.h + fs * 1.3}" text-anchor="middle" font-size="${fs}" fill="${text}">${fmt(v)}</text>`);
    }
    for (const s of series) {
      s.values.forEach((v, i) => {
        const x = plot.x + (((xs[i] ?? i) - xr[0]) / (xr[1] - xr[0] || 1)) * plot.w;
        const y = plot.y + plot.h - ((v - yr[0]) / (yr[1] - yr[0] || 1)) * plot.h;
        parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${s.color}"/>`);
      });
    }
    return wrap(w, h, font, parts);
  }
  const sums = Array.from({ length: count }, (_, i) => series.reduce((acc, s) => acc + Math.max(0, s.values[i] ?? 0), 0));
  const negs = Array.from({ length: count }, (_, i) => series.reduce((acc, s) => acc + Math.min(0, s.values[i] ?? 0), 0));
  if (stacked) { lo = Math.min(0, ...negs); hi = Math.max(0, ...sums); } else { const all = series.flatMap((s) => s.values.slice(0, count)); lo = Math.min(0, ...all); hi = Math.max(0, ...all); }
  const range = niceAxis(lo, hi);
  const catLabelW = horizontal ? Math.min((right - left) * 0.3, Math.max(...categories.map((c) => textW(c, fs))) + 8) : 0;
  const valLabelW = horizontal ? 0 : Math.max(...[range[0], range[1]].map((v) => textW(fmt(v), fs))) + 8;
  const plot = { x: left + (horizontal ? catLabelW : valLabelW), y: top + 4, w: 0, h: 0 };
  plot.w = right - plot.x - 4;
  plot.h = bottom - plot.y - (horizontal ? fs * 1.8 : fs * 1.8);
  axisGrid(parts, plot, range, horizontal, fs, text, grid);
  const scale = (v) => (v - range[0]) / (range[1] - range[0] || 1);
  const band = (horizontal ? plot.h : plot.w) / count;
  // Category labels.
  const every = Math.max(1, Math.ceil((categories.reduce((m, c) => Math.max(m, textW(c, fs)), fs * 0.62) + 6) / band));
  for (let i = 0; i < count; i += 1) {
    if (horizontal) parts.push(`<text x="${plot.x - 6}" y="${plot.y + band * (i + 0.5) + fs * 0.35}" text-anchor="end" font-size="${fs}" fill="${text}">${escapeHtml(categories[i] ?? '')}</text>`);
    else if (i % every === 0) parts.push(`<text x="${plot.x + band * (i + 0.5)}" y="${plot.y + plot.h + fs * 1.3}" text-anchor="middle" font-size="${fs}" fill="${text}">${escapeHtml(categories[i] ?? '')}</text>`);
  }
  if (family === 'column' || family === 'bar') {
    const groupW = band * 0.72;
    const barW = stacked ? groupW : groupW / series.length;
    const base = new Array(count).fill(0);
    const baseNeg = new Array(count).fill(0);
    series.forEach((s, si) => {
      for (let i = 0; i < count; i += 1) {
        const v = s.values[i] ?? 0;
        let from; let to;
        if (stacked) { if (v >= 0) { from = base[i]; to = base[i] + v; base[i] = to; } else { from = baseNeg[i]; to = baseNeg[i] + v; baseNeg[i] = to; } } else { from = 0; to = v; }
        const a = scale(Math.min(from, to)); const b = scale(Math.max(from, to));
        const offset = band * i + (band - groupW) / 2 + (stacked ? 0 : si * barW);
        if (horizontal) parts.push(`<rect x="${(plot.x + a * plot.w).toFixed(1)}" y="${(plot.y + offset).toFixed(1)}" width="${Math.max(0.5, (b - a) * plot.w).toFixed(1)}" height="${(barW * 0.92).toFixed(1)}" fill="${s.color}"/>`);
        else parts.push(`<rect x="${(plot.x + offset).toFixed(1)}" y="${(plot.y + plot.h - b * plot.h).toFixed(1)}" width="${(barW * 0.92).toFixed(1)}" height="${Math.max(0.5, (b - a) * plot.h).toFixed(1)}" fill="${s.color}"/>`);
        if (labels && v) {
          if (horizontal) label(plot.x + (stacked ? (a + b) / 2 : b) * plot.w + (stacked ? 0 : 4), plot.y + offset + barW * 0.46 + fs * 0.32, v, stacked ? 'middle' : 'start', stacked ? '#fff' : text);
          else label(plot.x + offset + barW * 0.46, plot.y + plot.h - (stacked ? (a + b) / 2 : b) * plot.h + (stacked ? fs * 0.32 : -4), v, 'middle', stacked ? '#fff' : text);
        }
      }
    });
  } else {
    const base = new Array(count).fill(0);
    series.forEach((s) => {
      const pts = [];
      const lows = [];
      for (let i = 0; i < count; i += 1) {
        const v = s.values[i] ?? 0;
        const from = stacked ? base[i] : 0;
        const to = stacked ? base[i] + v : v;
        if (stacked) base[i] = to;
        const x = plot.x + band * (i + 0.5);
        pts.push([x, plot.y + plot.h - scale(to) * plot.h]);
        lows.push([x, plot.y + plot.h - scale(from) * plot.h]);
      }
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
      if (family === 'area') parts.push(`<path d="${line}${lows.reverse().map((p) => `L${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('')}Z" fill="${s.color}" fill-opacity="${stacked ? 0.85 : 0.55}" stroke="${s.color}"/>`);
      else parts.push(`<path d="${line}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round"/>`);
      if (markers) for (const [x, y] of pts) parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" fill="${s.color}" stroke="#fff" stroke-width="1"/>`);
      if (labels) pts.forEach(([x, y], i) => label(x, y - 6, s.values[i] ?? 0));
    });
  }
  return wrap(w, h, font, parts);
}

function axisGrid(parts, plot, [min, max, step], horizontal, fs, text, grid) {
  for (let v = min, n = 0; v <= max + step / 1000 && n < 50; v += step, n += 1) {
    const f = (v - min) / (max - min || 1);
    if (horizontal) {
      const x = plot.x + f * plot.w;
      parts.push(`<line x1="${x.toFixed(1)}" y1="${plot.y}" x2="${x.toFixed(1)}" y2="${plot.y + plot.h}" stroke="${grid}"/>`);
      parts.push(`<text x="${x.toFixed(1)}" y="${plot.y + plot.h + fs * 1.3}" text-anchor="middle" font-size="${fs}" fill="${text}">${fmt(v)}</text>`);
    } else {
      const y = plot.y + plot.h - f * plot.h;
      parts.push(`<line x1="${plot.x}" y1="${y.toFixed(1)}" x2="${plot.x + plot.w}" y2="${y.toFixed(1)}" stroke="${grid}"/>`);
      parts.push(`<text x="${plot.x - 6}" y="${(y + fs * 0.35).toFixed(1)}" text-anchor="end" font-size="${fs}" fill="${text}">${fmt(v)}</text>`);
    }
  }
  parts.push(horizontal ? `<line x1="${plot.x}" y1="${plot.y}" x2="${plot.x}" y2="${plot.y + plot.h}" stroke="${text}" stroke-opacity="0.5"/>` : `<line x1="${plot.x}" y1="${plot.y + plot.h}" x2="${plot.x + plot.w}" y2="${plot.y + plot.h}" stroke="${text}" stroke-opacity="0.5"/>`);
}

function wrap(w, h, font, parts) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="${escapeHtml(font)}">${parts.join('')}</svg>`;
}
