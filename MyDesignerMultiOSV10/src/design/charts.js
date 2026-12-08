// Charts as SVG in the element's own box (0, 0 to w × h): column, bar, stacked columns, line,
// area, pie, donut and a progress ring. Data: labels and series [{ name, values }]; colours by
// series (by slice for pies).
import { fontStack } from './textlayout.js';

export const CHART_KINDS = ['column', 'bar', 'stacked', 'line', 'area', 'pie', 'donut', 'progress'];

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** A round step for the value axis: 1, 2 or 5 × 10ⁿ giving about 5 lines. */
function niceStep(max) {
  if (max <= 0) return 1;
  const raw = max / 5;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

const fmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 100) / 100));

export function chartSvg(el) {
  const w = Math.max(10, el.w);
  const h = Math.max(10, el.h);
  const size = Math.max(6, el.size || 16);
  const font = esc(fontStack(el.font));
  const color = el.color || '#333333';
  const colors = el.colors?.length ? el.colors : ['#4f46e5'];
  const labels = el.labels ?? [];
  const series = (el.series ?? []).filter(Boolean);
  const text = (x, y, s, { anchor = 'middle', weight = 400, fill = color, sz = size } = {}) => `<text x="${r2(x)}" y="${r2(y)}" font-family="${font}" font-size="${r2(sz)}" font-weight="${weight}" fill="${esc(fill)}" text-anchor="${anchor}" dominant-baseline="middle">${esc(s)}</text>`;
  let out = el.bg ? `<rect width="${r2(w)}" height="${r2(h)}" fill="${esc(el.bg)}" rx="${r2(size * 0.5)}"/>` : '';
  let top = size * 0.6;
  if (el.title) { out += text(w / 2, top + size * 0.6, el.title, { weight: 700, sz: size * 1.25 }); top += size * 2; }
  const pie = ['pie', 'donut', 'progress'].includes(el.chart);
  // The legend: series names (slices for pies) along the bottom.
  const legendItems = pie ? labels : series.map((s) => s.name).filter((n) => n !== undefined);
  let bottom = h - size * 0.4;
  if (el.legend && legendItems.some((n) => String(n ?? '').trim()) && el.chart !== 'progress') {
    const y = h - size * 0.9;
    let x = 0;
    const parts = [];
    legendItems.forEach((name, i) => {
      const c = colors[i % colors.length];
      parts.push(`<rect x="${r2(x)}" y="${r2(y - size * 0.35)}" width="${r2(size * 0.7)}" height="${r2(size * 0.7)}" rx="${r2(size * 0.15)}" fill="${esc(c)}"/>`);
      parts.push(text(x + size, y, name, { anchor: 'start', sz: size * 0.85 }));
      x += size * 1.6 + String(name ?? '').length * size * 0.55;
    });
    out += `<g transform="translate(${r2(Math.max(0, (w - x) / 2))} 0)">${parts.join('')}</g>`;
    bottom = h - size * 2;
  }
  if (pie) {
    const values = (series[0]?.values ?? []).map(num);
    const cx = w / 2;
    const cy = (top + bottom) / 2;
    const r = Math.max(4, Math.min(w, bottom - top) / 2 - size * 0.2);
    if (el.chart === 'progress') {
      const pct = Math.max(0, Math.min(100, values[0] ?? 0));
      const ring = r * 0.18;
      const c = 2 * Math.PI * (r - ring / 2);
      out += `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r - ring / 2)}" fill="none" stroke="${esc(colors[1 % colors.length] ?? '#e5e7eb')}" stroke-opacity="0.3" stroke-width="${r2(ring)}"/>`;
      out += `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r - ring / 2)}" fill="none" stroke="${esc(colors[0])}" stroke-width="${r2(ring)}" stroke-linecap="round" stroke-dasharray="${r2((c * pct) / 100)} ${r2(c)}" transform="rotate(-90 ${r2(cx)} ${r2(cy)})"/>`;
      out += text(cx, cy, `${fmt(pct)}%`, { weight: 700, sz: r * 0.45 });
      return out;
    }
    const total = values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    let a0 = -Math.PI / 2;
    const inner = el.chart === 'donut' ? r * 0.58 : 0;
    values.forEach((v, i) => {
      const share = Math.max(0, v) / total;
      if (share <= 0) return;
      const a1 = a0 + share * Math.PI * 2;
      const large = share > 0.5 ? 1 : 0;
      const p = (a, rr) => `${r2(cx + Math.cos(a) * rr)} ${r2(cy + Math.sin(a) * rr)}`;
      const d = share >= 0.9999
        ? `M${r2(cx - r)} ${r2(cy)}a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0Z${inner ? `M${r2(cx - inner)} ${r2(cy)}a${r2(inner)} ${r2(inner)} 0 1 1 ${r2(2 * inner)} 0a${r2(inner)} ${r2(inner)} 0 1 1 ${r2(-2 * inner)} 0Z` : ''}`
        : inner
          ? `M${p(a0, r)}A${r2(r)} ${r2(r)} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${r2(inner)} ${r2(inner)} 0 ${large} 0 ${p(a0, inner)}Z`
          : `M${r2(cx)} ${r2(cy)}L${p(a0, r)}A${r2(r)} ${r2(r)} 0 ${large} 1 ${p(a1, r)}Z`;
      out += `<path d="${d}" fill="${esc(colors[i % colors.length])}" fill-rule="evenodd" stroke="${esc(el.bg || '#ffffff')}" stroke-width="${r2(Math.max(1, r * 0.01))}"/>`;
      if (el.values) {
        const mid = (a0 + a1) / 2;
        const lr = inner ? (r + inner) / 2 : r * 0.62;
        out += text(cx + Math.cos(mid) * lr, cy + Math.sin(mid) * lr, `${Math.round(share * 100)}%`, { weight: 700, fill: '#ffffff', sz: size * 0.85 });
      }
      a0 = a1;
    });
    return out;
  }
  // Axes charts.
  const horizontal = el.chart === 'bar';
  const stacked = el.chart === 'stacked';
  const n = Math.max(labels.length, ...series.map((s) => s.values?.length ?? 0), 1);
  const sums = Array.from({ length: n }, (_, i) => series.reduce((a, s) => a + Math.max(0, num(s.values?.[i])), 0));
  const maxVal = Math.max(1e-9, ...(stacked ? sums : series.flatMap((s) => (s.values ?? []).map(num))));
  const minVal = stacked ? 0 : Math.min(0, ...series.flatMap((s) => (s.values ?? []).map(num)));
  const step = niceStep(maxVal - minVal);
  const top2 = Math.ceil(maxVal / step) * step;
  const low = Math.floor(minVal / step) * step;
  const axisW = horizontal ? Math.min(w * 0.35, size * 0.6 * Math.max(3, ...labels.map((l) => String(l ?? '').length))) : size * 0.6 * Math.max(2, fmt(top2).length + 1);
  const left = axisW + size * 0.4;
  const right = w - size * 0.5;
  const plotTop = top + size * 0.4;
  const plotBottom = bottom - (horizontal ? size * 1.4 : size * 1.6);
  const pw = Math.max(1, right - left);
  const ph = Math.max(1, plotBottom - plotTop);
  const span = top2 - low || 1;
  const vy = (v) => plotBottom - ((v - low) / span) * ph;
  const vx = (v) => left + ((v - low) / span) * pw;
  for (let v = low; v <= top2 + step / 2; v += step) {
    if (horizontal) {
      const x = vx(v);
      if (el.grid) out += `<line x1="${r2(x)}" y1="${r2(plotTop)}" x2="${r2(x)}" y2="${r2(plotBottom)}" stroke="${esc(color)}" stroke-opacity="0.15"/>`;
      out += text(x, plotBottom + size * 0.8, fmt(v), { sz: size * 0.8 });
    } else {
      const y = vy(v);
      if (el.grid) out += `<line x1="${r2(left)}" y1="${r2(y)}" x2="${r2(right)}" y2="${r2(y)}" stroke="${esc(color)}" stroke-opacity="0.15"/>`;
      out += text(left - size * 0.4, y, fmt(v), { anchor: 'end', sz: size * 0.8 });
    }
  }
  const band = (horizontal ? ph : pw) / n;
  labels.slice(0, n).forEach((label, i) => {
    if (horizontal) out += text(left - size * 0.4, plotTop + band * (i + 0.5), label, { anchor: 'end', sz: size * 0.85 });
    else out += text(left + band * (i + 0.5), plotBottom + size * 0.9, label, { sz: size * 0.85 });
  });
  out += horizontal
    ? `<line x1="${r2(vx(0))}" y1="${r2(plotTop)}" x2="${r2(vx(0))}" y2="${r2(plotBottom)}" stroke="${esc(color)}" stroke-opacity="0.5"/>`
    : `<line x1="${r2(left)}" y1="${r2(vy(0))}" x2="${r2(right)}" y2="${r2(vy(0))}" stroke="${esc(color)}" stroke-opacity="0.5"/>`;
  if (el.chart === 'line' || el.chart === 'area') {
    series.forEach((s, k) => {
      const c = colors[k % colors.length];
      const pts = Array.from({ length: n }, (_, i) => [left + band * (i + 0.5), vy(num(s.values?.[i]))]);
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${r2(x)} ${r2(y)}`).join('');
      if (el.chart === 'area') out += `<path d="${d}L${r2(pts.at(-1)[0])} ${r2(vy(0))}L${r2(pts[0][0])} ${r2(vy(0))}Z" fill="${esc(c)}" fill-opacity="0.3"/>`;
      out += `<path d="${d}" fill="none" stroke="${esc(c)}" stroke-width="${r2(Math.max(2, size * 0.2))}" stroke-linejoin="round" stroke-linecap="round"/>`;
      for (const [x, y] of pts) out += `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(Math.max(2.5, size * 0.25))}" fill="${esc(c)}"/>`;
      if (el.values) pts.forEach(([x, y], i) => { out += text(x, y - size * 0.8, fmt(num(s.values?.[i])), { sz: size * 0.8 }); });
    });
    return out;
  }
  const groups = stacked ? 1 : Math.max(1, series.length);
  const barBand = band * 0.72;
  const one = barBand / groups;
  for (let i = 0; i < n; i += 1) {
    let base = 0;
    series.forEach((s, k) => {
      const v = num(s.values?.[i]);
      const c = colors[k % colors.length];
      const from = stacked ? base : 0;
      const to = stacked ? base + Math.max(0, v) : v;
      base = to;
      const offset = band * i + (band - barBand) / 2 + (stacked ? 0 : one * k);
      const thick = stacked ? barBand : one * 0.9;
      if (horizontal) {
        const x0 = vx(Math.min(from, to));
        const x1 = vx(Math.max(from, to));
        const y = plotTop + offset;
        out += `<rect x="${r2(x0)}" y="${r2(y)}" width="${r2(Math.max(0.5, x1 - x0))}" height="${r2(thick)}" rx="${r2(Math.min(thick / 4, 6))}" fill="${esc(c)}"/>`;
        if (el.values) out += text(x1 + size * 0.3, y + thick / 2, fmt(v), { anchor: 'start', sz: size * 0.8 });
      } else {
        const y0 = vy(Math.max(from, to));
        const y1 = vy(Math.min(from, to));
        const x = left + offset;
        out += `<rect x="${r2(x)}" y="${r2(y0)}" width="${r2(thick)}" height="${r2(Math.max(0.5, y1 - y0))}" rx="${r2(Math.min(thick / 4, 6))}" fill="${esc(c)}"/>`;
        if (el.values) out += text(x + thick / 2, y0 - size * 0.6, fmt(v), { sz: size * 0.8 });
      }
    });
  }
  return out;
}
