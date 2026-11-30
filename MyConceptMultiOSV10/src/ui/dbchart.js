// Chart view: bar, horizontal bar, line, area, pie and donut drawn as inline SVG from chartData().
// With a series property the bars are stacked or grouped (side by side) and lines/areas are one per
// series. Each mark carries data-chart-key (and data-chart-series) so a click shows the rows behind it.
// chartPng() turns the drawn chart into a PNG (data URL) with the theme's colours resolved.
import { escapeHtml as esc } from './dom.js';

const CYCLE = ['blue', 'green', 'orange', 'purple', 'pink', 'red', 'yellow', 'brown', 'gray'];
export const CHART_KINDS = ['bar', 'hbar', 'line', 'area', 'pie', 'donut'];
/** Colour of a chart item: its option colour, else the next colour of the cycle (colorBy 'single': one colour). */
export const chartColor = (item, index, colorBy = 'option') => {
  if (colorBy === 'single') return 'var(--chart-blue)';
  if (colorBy === 'cycle') return `var(--chart-${CYCLE[index % CYCLE.length]})`;
  return `var(--chart-${item.color && item.color !== 'default' ? item.color : CYCLE[index % CYCLE.length]})`;
};

const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString('en-US') : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }));

/** Nice round axis maximum and step. */
function niceScale(max) {
  if (max <= 0) return { top: 1, step: 1 };
  const raw = max / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  return { top: Math.ceil(max / step) * step, step };
}

const label = (text, max = 14) => { const s = String(text ?? ''); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const svgWrap = (width, height, body) => `<svg class="db-chart-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" preserveAspectRatio="xMidYMid meet">${body}</svg>`;

/**
 * options: kind, width, height, legend, emptyText, stacked (series bars on top of each other; false =
 * side by side), labels (values on the marks), colorBy ('option' | 'cycle' | 'single').
 */
export function chartSvg(data, { kind = 'bar', width = 720, height = 320, legend = true, emptyText = '', stacked = true, labels = true, colorBy = 'option' } = {}) {
  if (!data.length) return `<div class="db-empty">${esc(emptyText)}</div>`;
  const series = data.seriesKeys?.length ? data.seriesKeys : null;
  const o = { width, height, legend, labels, colorBy, series, stacked };
  if (kind === 'pie' || kind === 'donut') return pieSvg(data, { ...o, donut: kind === 'donut' });
  if (kind === 'hbar') return hbarSvg(data, { ...o, height: Math.max(height, data.length * (series && !stacked ? 12 * series.length + 10 : 28) + 40) });
  return barSvg(data, { ...o, mode: kind === 'line' ? 'line' : kind === 'area' ? 'area' : 'bar' });
}

const seriesValue = (d, key) => d.series?.find((s) => s.key === key)?.value ?? 0;

function legendRow(series, x, y, colorBy) {
  return series.map((s, i) => `<g class="legend" data-chart-series="${esc(s.key)}"><rect x="${x + i * 110}" y="${y}" width="10" height="10" rx="2" style="fill:${chartColor(s, i, colorBy === 'single' ? 'option' : colorBy)}"/><text class="axis" x="${x + i * 110 + 14}" y="${y + 9}">${esc(label(s.label, 13))}</text></g>`).join('');
}

function barSvg(data, { width, height, mode, labels, colorBy, series, stacked, legend }) {
  const pad = { l: 48, r: 16, t: series && legend ? 30 : 16, b: 48 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const stack = series && (stacked || mode !== 'bar');
  const maxOf = (d) => (series ? (stack && mode === 'bar' ? series.reduce((s, k) => s + seriesValue(d, k.key), 0) : Math.max(0, ...series.map((k) => seriesValue(d, k.key)))) : d.value);
  const { top, step } = niceScale(Math.max(...data.map(maxOf)));
  const y = (v) => pad.t + h - (v / top) * h;
  const slot = w / data.length;
  const cx = (i) => pad.l + slot * (i + 0.5);
  let svg = '';
  for (let v = 0; v <= top + 1e-9; v += step) svg += `<line class="grid" x1="${pad.l}" x2="${width - pad.r}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(Math.round(v * 100) / 100)}</text>`;
  const sColor = (s, i) => chartColor(s, i, colorBy === 'single' ? 'option' : colorBy);
  if (mode === 'line' || mode === 'area') {
    const lines = series ? series.map((s, si) => ({ key: s.key, color: sColor(s, si), values: data.map((d) => seriesValue(d, s.key)), label: s.label })) : [{ key: null, color: null, values: data.map((d) => d.value) }];
    for (const ln of lines) {
      const pts = ln.values.map((v, i) => [cx(i), y(v)]);
      if (mode === 'area') svg += `<path class="area" d="M${pts[0][0]},${y(0)} ${pts.map((p) => `L${p[0]},${p[1]}`).join(' ')} L${pts[pts.length - 1][0]},${y(0)} Z" ${ln.color ? `style="fill:${ln.color}"` : ''}/>`;
      svg += `<polyline class="line" points="${pts.map((p) => p.join(',')).join(' ')}" ${ln.color ? `style="stroke:${ln.color}"` : ''}/>`;
      svg += pts.map((p, i) => `<circle class="mark" data-chart-key="${esc(data[i].key)}"${ln.key != null ? ` data-chart-series="${esc(ln.key)}"` : ''} cx="${p[0]}" cy="${p[1]}" r="4.5" style="fill:${ln.color ?? chartColor(data[i], i, colorBy)}"><title>${esc(data[i].label)}${ln.label ? ` · ${esc(ln.label)}` : ''}: ${fmt(ln.values[i])}</title></circle>${labels ? `<text class="value" x="${p[0]}" y="${p[1] - 8}" text-anchor="middle">${fmt(ln.values[i])}</text>` : ''}`).join('');
    }
  } else if (series) {
    const bw = Math.max(4, Math.min(56, slot * 0.6));
    svg += data.map((d, i) => {
      let out = '';
      if (stacked) {
        let base = 0;
        series.forEach((s, si) => {
          const v = seriesValue(d, s.key);
          if (!v) return;
          out += `<rect class="mark" data-chart-key="${esc(d.key)}" data-chart-series="${esc(s.key)}" x="${cx(i) - bw / 2}" y="${y(base + v)}" width="${bw}" height="${Math.max(0, y(base) - y(base + v))}" style="fill:${sColor(s, si)}"><title>${esc(d.label)} · ${esc(s.label)}: ${fmt(v)}</title></rect>`;
          if (labels && y(base) - y(base + v) > 12) out += `<text class="value inside" x="${cx(i)}" y="${(y(base) + y(base + v)) / 2 + 4}" text-anchor="middle">${fmt(v)}</text>`;
          base += v;
        });
        if (labels) out += `<text class="value" x="${cx(i)}" y="${y(base) - 5}" text-anchor="middle">${fmt(base)}</text>`;
      } else {
        const one = Math.max(3, (slot * 0.8) / series.length);
        series.forEach((s, si) => {
          const v = seriesValue(d, s.key);
          const x = pad.l + slot * i + slot * 0.1 + one * si;
          out += `<rect class="mark" data-chart-key="${esc(d.key)}" data-chart-series="${esc(s.key)}" x="${x}" y="${y(v)}" width="${one - 1}" height="${Math.max(0, pad.t + h - y(v))}" rx="2" style="fill:${sColor(s, si)}"><title>${esc(d.label)} · ${esc(s.label)}: ${fmt(v)}</title></rect>`;
          if (labels && v) out += `<text class="value" x="${x + one / 2}" y="${y(v) - 4}" text-anchor="middle">${fmt(v)}</text>`;
        });
      }
      return out;
    }).join('');
  } else {
    const bw = Math.max(4, Math.min(56, slot * 0.6));
    svg += data.map((d, i) => `<rect class="mark" data-chart-key="${esc(d.key)}" x="${cx(i) - bw / 2}" y="${y(d.value)}" width="${bw}" height="${Math.max(0, pad.t + h - y(d.value))}" rx="3" style="fill:${chartColor(d, i, colorBy)}"><title>${esc(d.label)}: ${fmt(d.value)}</title></rect>${labels ? `<text class="value" x="${cx(i)}" y="${y(d.value) - 5}" text-anchor="middle">${fmt(d.value)}</text>` : ''}`).join('');
  }
  const every = Math.ceil(data.length / Math.max(1, Math.floor(w / 70)));
  svg += data.map((d, i) => (i % every ? '' : `<text class="axis" x="${cx(i)}" y="${height - pad.b + 18}" text-anchor="middle">${esc(label(d.label))}</text>`)).join('');
  svg += `<line class="base" x1="${pad.l}" x2="${width - pad.r}" y1="${pad.t + h}" y2="${pad.t + h}"/>`;
  if (series && legend) svg += legendRow(series, pad.l, 8, colorBy);
  return svgWrap(width, height, svg);
}

function hbarSvg(data, { width, height, labels, colorBy, series, stacked, legend }) {
  const pad = { l: 140, r: 56, t: series && legend ? 28 : 12, b: 24 };
  const w = width - pad.l - pad.r;
  const rowH = (height - pad.t - pad.b) / data.length;
  const total = (d) => (series ? (stacked ? series.reduce((s, k) => s + seriesValue(d, k.key), 0) : Math.max(0, ...series.map((k) => seriesValue(d, k.key)))) : d.value);
  const { top } = niceScale(Math.max(...data.map(total)));
  const bh = Math.min(22, rowH * 0.7);
  const sColor = (s, i) => chartColor(s, i, colorBy === 'single' ? 'option' : colorBy);
  let svg = data.map((d, i) => {
    const cy = pad.t + rowH * (i + 0.5);
    let out = `<text class="axis" x="${pad.l - 8}" y="${cy + 4}" text-anchor="end">${esc(label(d.label, 18))}</text>`;
    if (series && stacked) {
      let base = 0;
      series.forEach((s, si) => {
        const v = seriesValue(d, s.key);
        if (!v) return;
        out += `<rect class="mark" data-chart-key="${esc(d.key)}" data-chart-series="${esc(s.key)}" x="${pad.l + (base / top) * w}" y="${cy - bh / 2}" width="${(v / top) * w}" height="${bh}" style="fill:${sColor(s, si)}"><title>${esc(d.label)} · ${esc(s.label)}: ${fmt(v)}</title></rect>`;
        base += v;
      });
      if (labels) out += `<text class="value" x="${pad.l + (base / top) * w + 6}" y="${cy + 4}">${fmt(base)}</text>`;
    } else if (series) {
      const one = (rowH * 0.8) / series.length;
      series.forEach((s, si) => {
        const v = seriesValue(d, s.key);
        const yy = pad.t + rowH * i + rowH * 0.1 + one * si;
        out += `<rect class="mark" data-chart-key="${esc(d.key)}" data-chart-series="${esc(s.key)}" x="${pad.l}" y="${yy}" width="${(v / top) * w}" height="${Math.max(2, one - 1)}" rx="2" style="fill:${sColor(s, si)}"><title>${esc(d.label)} · ${esc(s.label)}: ${fmt(v)}</title></rect>`;
        if (labels && v) out += `<text class="value" x="${pad.l + (v / top) * w + 4}" y="${yy + one / 2 + 3}">${fmt(v)}</text>`;
      });
    } else {
      const bw = (d.value / top) * w;
      out += `<rect class="mark" data-chart-key="${esc(d.key)}" x="${pad.l}" y="${cy - bh / 2}" width="${Math.max(0, bw)}" height="${bh}" rx="3" style="fill:${chartColor(d, i, colorBy)}"><title>${esc(d.label)}: ${fmt(d.value)}</title></rect>${labels ? `<text class="value" x="${pad.l + bw + 6}" y="${cy + 4}">${fmt(d.value)}</text>` : ''}`;
    }
    return out;
  }).join('');
  svg += `<line class="base" x1="${pad.l}" x2="${pad.l}" y1="${pad.t}" y2="${height - pad.b}"/>`;
  if (series && legend) svg += legendRow(series, pad.l, 6, colorBy);
  return svgWrap(width, height, svg);
}

function pieSvg(data, { donut, width, height, legend, labels, colorBy }) {
  const total = data.reduce((s, d) => s + Math.max(0, d.value), 0) || 1;
  const r = Math.min(height / 2 - 16, (legend ? width * 0.55 : width) / 2 - 16);
  const cx = legend ? r + 24 : width / 2;
  const cy = height / 2;
  let angle = -Math.PI / 2;
  const marks = [];
  const slices = data.map((d, i) => {
    const part = Math.max(0, d.value) / total;
    const a0 = angle;
    const a1 = angle + part * Math.PI * 2;
    angle = a1;
    const mid = (a0 + a1) / 2;
    const lr = donut ? r * 0.79 : r * 0.62;
    if (labels && part >= 0.04) marks.push(`<text class="value inside" x="${cx + lr * Math.cos(mid)}" y="${cy + lr * Math.sin(mid) + 4}" text-anchor="middle">${Math.round(part * 100)}%</text>`);
    const title = `<title>${esc(d.label)}: ${fmt(d.value)} (${Math.round(part * 1000) / 10}%)</title>`;
    if (part >= 0.9999) return `<circle class="mark" data-chart-key="${esc(d.key)}" cx="${cx}" cy="${cy}" r="${r}" style="fill:${chartColor(d, i, colorBy)}">${title}</circle>`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
    return `<path class="mark" data-chart-key="${esc(d.key)}" d="M${cx},${cy} L${p(a0)} A${r},${r} 0 ${large} 1 ${p(a1)} Z" style="fill:${chartColor(d, i, colorBy)}">${title}</path>`;
  }).join('');
  const hole = donut ? `<circle class="hole" cx="${cx}" cy="${cy}" r="${r * 0.58}"/><text class="total" x="${cx}" y="${cy + 6}" text-anchor="middle">${fmt(Math.round(total * 100) / 100)}</text>` : '';
  const legendSvg = legend ? data.map((d, i) => `<g class="legend" data-chart-key="${esc(d.key)}"><rect x="${cx + r + 32}" y="${24 + i * 22}" width="12" height="12" rx="3" style="fill:${chartColor(d, i, colorBy)}"/><text class="axis" x="${cx + r + 50}" y="${34 + i * 22}">${esc(label(d.label, 22))} · ${fmt(d.value)}</text></g>`).slice(0, Math.floor((height - 24) / 22)).join('') : '';
  return svgWrap(width, height, `${slices}${hole}${marks.join('')}${legendSvg}`);
}

/**
 * A PNG (data URL) of a drawn chart: CSS variables and the classes' look are resolved from the page so
 * the picture keeps the theme's colours. scale: pixel density.
 */
export async function chartPng(svgEl, { scale = 2, background = null } = {}) {
  const box = svgEl.viewBox.baseVal;
  const width = box?.width || svgEl.clientWidth || 720;
  const height = box?.height || svgEl.clientHeight || 320;
  const css = getComputedStyle(svgEl);
  const vars = {};
  for (const c of CYCLE) vars[`--chart-${c}`] = css.getPropertyValue(`--chart-${c}`).trim() || '#2383e2';
  const look = (selector) => { const el = svgEl.querySelector(selector); return el ? getComputedStyle(el) : null; };
  const axis = look('text.axis');
  const value = look('text.value');
  const grid = look('line.grid');
  const line = look('polyline.line');
  const hole = look('circle.hole');
  const style = `text{font-family:${axis?.fontFamily ?? 'sans-serif'};font-size:${axis?.fontSize ?? '11px'}}
    .axis{fill:${axis?.fill ?? '#787774'}}.value{fill:${value?.fill ?? '#37352f'};font-size:${value?.fontSize ?? '11px'}}.value.inside{fill:#fff}
    .grid{stroke:${grid?.stroke ?? '#e9e9e7'}}.base{stroke:${grid?.stroke ?? '#d3d1cb'}}.line{fill:none;stroke:${line?.stroke ?? vars['--chart-blue']};stroke-width:2}.area{opacity:.25}
    .hole{fill:${hole?.fill ?? '#fff'}}.total{fill:${value?.fill ?? '#37352f'};font-size:16px;font-weight:600}`;
  let text = new XMLSerializer().serializeToString(svgEl);
  text = text.replace(/var\((--chart-[a-z]+)\)/g, (_, name) => vars[name] ?? '#2383e2');
  text = text.replace(/<svg([^>]*)>/, (m, attrs) => `<svg${attrs.replace(/\swidth="[^"]*"/, '')} width="${width}" height="${height}"><style>${style}</style>${background ? `<rect width="100%" height="100%" fill="${background}"/>` : ''}`);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
  const img = new Image();
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('chart image')); img.src = url; });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}
