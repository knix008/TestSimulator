// Chart renderer for MySpeechMaster (DOM-free): chart model -> standalone SVG string.
//
// chart = { kind: 'column'|'bar'|'line'|'area'|'pie'|'doughnut'|'scatter'|'radar',
//           categories: [], series: [{ name, values: [], color? }], title,
//           legend: 'bottom'|'right'|'top'|'none', labels: false, stacked: false, gridlines: true }
// opts  = { palette: [colors], font, textColor, gridColor, fontSize, idPrefix }
//
// Series colours must be plain CSS colours; `theme:` references are not resolved here and fall
// back to the palette (the caller passes the resolved theme accents as the palette).

export const CHART_KINDS = [
  { id: 'column', ko: '세로 막대형', en: 'Column' },
  { id: 'bar', ko: '가로 막대형', en: 'Bar' },
  { id: 'line', ko: '꺾은선형', en: 'Line' },
  { id: 'area', ko: '영역형', en: 'Area' },
  { id: 'pie', ko: '원형', en: 'Pie' },
  { id: 'doughnut', ko: '도넛형', en: 'Doughnut' },
  { id: 'scatter', ko: '분산형', en: 'Scatter' },
  { id: 'radar', ko: '방사형', en: 'Radar' },
];

const DEFAULT_PALETTE = ['#4472C4', '#ED7D31', '#A5A5A5', '#FFC000', '#5B9BD5', '#70AD47'];

/** A sample chart model for the insert gallery (3 series × 4 categories; pie/doughnut: 1 series). */
export function sampleChart(kind = 'column') {
  const base = { kind, title: '', legend: 'bottom', labels: false, stacked: false, gridlines: true };
  if (kind === 'pie' || kind === 'doughnut') {
    return { ...base, legend: 'right', labels: true, categories: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: 'Sales', values: [8.2, 3.2, 1.4, 1.2] }] };
  }
  if (kind === 'scatter') {
    return {
      ...base, categories: [1, 2, 3, 4],
      series: [{ name: 'Series 1', values: [2.4, 4.1, 3.3, 5.6] }, { name: 'Series 2', values: [1.2, 2.8, 4.6, 3.9] }, { name: 'Series 3', values: [3.6, 1.9, 2.5, 4.4] }],
    };
  }
  return {
    ...base, categories: ['Q1', 'Q2', 'Q3', 'Q4'],
    series: [
      { name: 'Series 1', values: [4.3, 2.5, 3.5, 4.5] },
      { name: 'Series 2', values: [2.4, 4.4, 1.8, 2.8] },
      { name: 'Series 3', values: [2, 2, 3, 5] },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// numbers

function niceNum(range, round = true) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  let nf;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}
const decimalsOf = (step) => (step >= 1 ? 0 : Math.min(10, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))));
const roundTo = (v, dec) => { const r = +v.toFixed(dec); return Object.is(r, -0) ? 0 : r; };

/** "Nice" axis ticks covering [min, max] with at most ~maxTicks ticks. */
export function niceTicks(min, max, maxTicks = 6) {
  min = Number.isFinite(min) ? min : 0;
  max = Number.isFinite(max) ? max : 1;
  if (max < min) [min, max] = [max, min];
  if (max === min) {
    if (max === 0) max = 1;
    else if (max > 0) min = 0;
    else max = 0;
  }
  maxTicks = Math.max(2, Math.floor(Number.isFinite(maxTicks) ? maxTicks : 6));
  let step = niceNum((max - min) / (maxTicks - 1), true);
  // the rounded step can overshoot the tick budget once ends are snapped outward
  while (Math.ceil(max / step - 1e-9) - Math.floor(min / step + 1e-9) + 1 > maxTicks + 1) step = niceNum(step * 1.5, true);
  const dec = decimalsOf(step);
  const lo = roundTo(Math.floor(min / step + 1e-9) * step, dec);
  const hi = roundTo(Math.ceil(max / step - 1e-9) * step, dec);
  const ticks = [];
  for (let i = 0, v = lo; v <= hi + step * 1e-6 && i < 1000; i++, v = lo + i * step) ticks.push(roundTo(v, dec));
  return { min: lo, max: hi, step, ticks };
}

function fmtNum(v, dec) {
  if (!Number.isFinite(v)) return '';
  if (dec === undefined) {
    const a = Math.abs(v);
    dec = a >= 100 || Number.isInteger(v) ? 0 : a >= 1 ? 2 : 3;
  }
  let s = Math.abs(v).toFixed(dec);
  if (dec > 0) s = s.replace(/\.?0+$/, '');
  const [i, f] = s.split('.');
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const out = (v < 0 && +s !== 0 ? '-' : '') + g + (f ? `.${f}` : '');
  return out;
}

// ---------------------------------------------------------------------------------------------
// svg helpers

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const n2 = (v) => { const r = Math.round((Number.isFinite(v) ? v : 0) * 100) / 100; return Object.is(r, -0) ? 0 : r; };
const num = (v) => (v === null || v === undefined || v === '' ? null : Number.isFinite(+v) ? +v : null);

/** Rough text width estimate (CJK = 1 em, others ~0.56 em). */
function textW(s, fs) {
  let w = 0;
  for (const ch of String(s ?? '')) w += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/.test(ch) ? 1 : 0.56;
  return w * fs;
}

function text(x, y, s, { size, color, anchor = 'start', weight, baseline } = {}) {
  return `<text x="${n2(x)}" y="${n2(y)}" font-size="${n2(size)}" fill="${esc(color)}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}`
    + `${weight ? ` font-weight="${weight}"` : ''}${baseline ? ` dominant-baseline="${baseline}"` : ''}>${esc(s)}</text>`;
}
const line = (x1, y1, x2, y2, color, wd = 1, extra = '') => `<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${esc(color)}" stroke-width="${wd}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(Math.max(0, w))}" height="${n2(Math.max(0, h))}" fill="${esc(fill)}"${extra}/>`;

function seriesColor(s, i, palette) {
  const c = s && typeof s.color === 'string' && s.color && !s.color.startsWith('theme:') ? s.color : null;
  return c || palette[i % palette.length];
}

// ---------------------------------------------------------------------------------------------
// main

/** Render a chart model to a complete SVG document string of size w × h. */
export function renderChart(chart, w, h, opts = {}) {
  w = Math.max(1, Number.isFinite(+w) ? +w : 400);
  h = Math.max(1, Number.isFinite(+h) ? +h : 300);
  const c = chart || {};
  const kind = CHART_KINDS.some((k) => k.id === c.kind) ? c.kind : 'column';
  const palette = Array.isArray(opts.palette) && opts.palette.filter(Boolean).length ? opts.palette.filter(Boolean).map(String) : DEFAULT_PALETTE;
  const font = opts.font || 'sans-serif';
  const tc = opts.textColor || '#333333';
  const gc = opts.gridColor || '#d9d9d9';
  const fs = Number.isFinite(+opts.fontSize) && +opts.fontSize > 0
    ? Math.min(+opts.fontSize, Math.max(6, Math.min(w, h) / 10))
    : Math.max(8, Math.min(16, Math.round(Math.min(w, h) / 24)));
  const idp = String(opts.idPrefix || 'chart').replace(/[^A-Za-z0-9_-]/g, '_');
  const series = (Array.isArray(c.series) ? c.series : []).map((s, i) => ({
    name: s && s.name != null ? String(s.name) : `Series ${i + 1}`,
    values: Array.isArray(s && s.values) ? s.values.map(num) : [],
    color: seriesColor(s, i, palette),
  }));
  let cats = Array.isArray(c.categories) ? c.categories.slice() : [];
  const nCats = Math.max(cats.length, ...series.map((s) => s.values.length), 0);
  while (cats.length < nCats) cats.push(String(cats.length + 1));
  cats = cats.map((x) => (x == null ? '' : String(x)));
  const pieLike = kind === 'pie' || kind === 'doughnut';

  const parts = [];
  const pad = fs * 0.6;
  let top = pad, bottom = h - pad, left = pad, right = w - pad;

  // title
  if (c.title) {
    const ts = fs * 1.3;
    parts.push(text(w / 2, top + ts * 0.9, c.title, { size: ts, color: tc, anchor: 'middle', weight: 'bold' }));
    top += ts * 1.5;
  }

  // legend
  const legendPos = ['bottom', 'right', 'top', 'none'].includes(c.legend) ? c.legend : (c.legend === false ? 'none' : 'bottom');
  const legendItems = pieLike
    ? cats.map((name, i) => ({ name, color: palette[i % palette.length] }))
    : series.map((s) => ({ name: s.name, color: s.color }));
  if (legendPos !== 'none' && legendItems.length) {
    const ls = fs * 0.9, sw = ls * 0.85, gap = ls * 0.45, itemGap = ls * 1.2, rowH = ls * 1.5;
    if (legendPos === 'right') {
      const maxW = Math.min(w * 0.35, Math.max(...legendItems.map((it) => sw + gap + textW(it.name, ls))));
      const totalH = legendItems.length * rowH;
      const x0 = right - maxW;
      let y = Math.max(top, (top + bottom) / 2 - totalH / 2);
      for (const it of legendItems) {
        if (y + rowH > bottom + 0.5) break;
        parts.push(rect(x0, y + (rowH - sw) / 2, sw, sw, it.color, ' rx="1.5"'));
        parts.push(text(x0 + sw + gap, y + rowH / 2, clip(it.name, maxW - sw - gap, ls), { size: ls, color: tc, baseline: 'central' }));
        y += rowH;
      }
      right = x0 - fs;
    } else {
      const avail = right - left;
      const rows = [[]];
      let rw = 0;
      for (const it of legendItems) {
        const iw = Math.min(sw + gap + textW(it.name, ls), avail);
        if (rows[rows.length - 1].length && rw + itemGap + iw > avail) { rows.push([]); rw = 0; }
        const row = rows[rows.length - 1];
        rw += (row.length ? itemGap : 0) + iw;
        row.push({ ...it, iw });
      }
      const maxRows = Math.max(1, Math.floor((bottom - top) * 0.35 / rowH));
      const shown = rows.slice(0, maxRows);
      const lh = shown.length * rowH;
      let y = legendPos === 'top' ? top : bottom - lh;
      for (const row of shown) {
        const tw = row.reduce((a, it, i) => a + it.iw + (i ? itemGap : 0), 0);
        let x = left + (avail - tw) / 2;
        for (const it of row) {
          parts.push(rect(x, y + (rowH - sw) / 2, sw, sw, it.color, ' rx="1.5"'));
          parts.push(text(x + sw + gap, y + rowH / 2, clip(it.name, it.iw - sw - gap, ls), { size: ls, color: tc, baseline: 'central' }));
          x += it.iw + itemGap;
        }
        y += rowH;
      }
      if (legendPos === 'top') top += lh + fs * 0.4; else bottom -= lh + fs * 0.4;
    }
  }

  const plot = { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
  const ctx = { kind, series, cats, nCats, plot, fs, tc, gc, palette, idp, chart: c, parts };
  if (pieLike) drawPie(ctx);
  else if (kind === 'radar') drawRadar(ctx);
  else if (kind === 'scatter') drawScatter(ctx);
  else drawCartesian(ctx);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(w)}" height="${n2(h)}" viewBox="0 0 ${n2(w)} ${n2(h)}" font-family="${esc(font)}">`
    + parts.join('') + '</svg>';
}

function clip(s, maxW, fs) {
  s = String(s ?? '');
  if (textW(s, fs) <= maxW) return s;
  let out = '';
  for (const ch of s) {
    if (textW(`${out + ch}…`, fs) > maxW) break;
    out += ch;
  }
  return out ? `${out}…` : '';
}

// ---- column / bar / line / area

function drawCartesian(ctx) {
  const { kind, series, cats, nCats, fs, tc, gc, parts, chart } = ctx;
  const stacked = !!chart.stacked && (kind === 'column' || kind === 'bar' || kind === 'area');
  const horiz = kind === 'bar';
  const ls = fs * 0.85;

  // value range
  let lo = 0, hi = 0;
  const posSum = new Array(nCats).fill(0), negSum = new Array(nCats).fill(0);
  for (const s of series) {
    for (let i = 0; i < nCats; i++) {
      const v = s.values[i];
      if (v == null) continue;
      if (stacked) {
        if (kind === 'area') { posSum[i] += v; lo = Math.min(lo, posSum[i]); hi = Math.max(hi, posSum[i]); }
        else if (v >= 0) posSum[i] += v; else negSum[i] += v;
      } else { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    }
  }
  if (stacked && kind !== 'area') { lo = Math.min(0, ...negSum); hi = Math.max(0, ...posSum); }

  let { plot } = ctx;
  // reserve room for axis labels
  const catLabelW = Math.min(plot.w * 0.35, Math.max(0, ...cats.map((s) => textW(s, ls))) + fs * 0.6);
  const prelim = niceTicks(lo, hi, 6);
  const tickDec = decimalsOf(prelim.step);
  const valLabelW = Math.max(...prelim.ticks.map((t) => textW(fmtNum(t, tickDec), ls))) + fs * 0.6;
  if (horiz) plot = { x: plot.x + catLabelW, y: plot.y, w: Math.max(1, plot.w - catLabelW - fs * 0.5), h: Math.max(1, plot.h - ls * 1.6) };
  else plot = { x: plot.x + valLabelW, y: plot.y + fs * 0.4, w: Math.max(1, plot.w - valLabelW - fs * 0.3), h: Math.max(1, plot.h - ls * 1.7 - fs * 0.4) };

  const valLen = horiz ? plot.w : plot.h;
  const maxTicks = Math.max(2, Math.min(10, Math.floor(valLen / (horiz ? Math.max(valLabelW * 1.3, fs * 3) : fs * 2.6)) + 1));
  const tk = niceTicks(lo, hi, maxTicks);
  const dec = decimalsOf(tk.step);
  const span = Math.max(tk.max - tk.min, 1e-12);
  const vpos = horiz
    ? (v) => plot.x + ((v - tk.min) / span) * plot.w
    : (v) => plot.y + plot.h - ((v - tk.min) / span) * plot.h;
  const zero = vpos(Math.min(Math.max(0, tk.min), tk.max));

  // gridlines + value tick labels
  for (const t of tk.ticks) {
    const p = vpos(t);
    if (horiz) {
      if (chart.gridlines !== false) parts.push(line(p, plot.y, p, plot.y + plot.h, gc));
      parts.push(text(p, plot.y + plot.h + ls * 1.2, fmtNum(t, dec), { size: ls, color: tc, anchor: 'middle' }));
    } else {
      if (chart.gridlines !== false) parts.push(line(plot.x, p, plot.x + plot.w, p, gc));
      parts.push(text(plot.x - fs * 0.4, p, fmtNum(t, dec), { size: ls, color: tc, anchor: 'end', baseline: 'central' }));
    }
  }

  // category axis + labels
  const nC = Math.max(nCats, 1);
  const catLen = horiz ? plot.h : plot.w;
  const band = catLen / nC;
  const catCenter = (i) => (horiz ? plot.y + band * (i + 0.5) : plot.x + band * (i + 0.5));
  const maxLbl = horiz ? Math.max(1, Math.floor(plot.h / (ls * 1.3))) : Math.max(1, Math.floor(plot.w / (Math.max(...cats.map((s) => textW(s, ls)), ls) + ls)));
  const every = Math.max(1, Math.ceil(nCats / maxLbl));
  for (let i = 0; i < nCats; i += every) {
    const p = catCenter(i);
    if (horiz) parts.push(text(plot.x - fs * 0.4, p, clip(cats[i], catLabelW - fs * 0.6, ls), { size: ls, color: tc, anchor: 'end', baseline: 'central' }));
    else parts.push(text(p, plot.y + plot.h + ls * 1.25, clip(cats[i], band * every - 2, ls), { size: ls, color: tc, anchor: 'middle' }));
  }

  const clipId = `${ctx.idp}-plot`;
  parts.push(`<defs><clipPath id="${clipId}"><rect x="${n2(plot.x - 4)}" y="${n2(plot.y - 4)}" width="${n2(plot.w + 8)}" height="${n2(plot.h + 8)}"/></clipPath></defs>`);
  const body = [];
  const labels = [];
  const lblOn = !!chart.labels;

  if (kind === 'column' || kind === 'bar') {
    const groupW = band * 0.72;
    const nS = Math.max(series.length, 1);
    const barW = stacked ? groupW : groupW / nS;
    const pos = new Array(nCats).fill(0), neg = new Array(nCats).fill(0);
    series.forEach((s, si) => {
      for (let i = 0; i < nCats; i++) {
        const v = s.values[i];
        if (v == null) continue;
        let a, b;
        if (stacked) {
          if (v >= 0) { a = pos[i]; b = pos[i] += v; } else { a = neg[i]; b = neg[i] += v; }
        } else { a = 0; b = v; }
        const p0 = vpos(Math.min(Math.max(a, tk.min), tk.max)), p1 = vpos(Math.min(Math.max(b, tk.min), tk.max));
        const c0 = catCenter(i) - groupW / 2 + (stacked ? 0 : si * barW);
        if (horiz) body.push(rect(Math.min(p0, p1), c0, Math.abs(p1 - p0), barW, s.color, ` data-s="${si}" data-c="${i}"`));
        else body.push(rect(c0, Math.min(p0, p1), barW, Math.abs(p1 - p0), s.color, ` data-s="${si}" data-c="${i}"`));
        if (lblOn) {
          const t = fmtNum(v);
          if (stacked) {
            const mid = (p0 + p1) / 2;
            if (horiz) labels.push(text(mid, c0 + barW / 2, t, { size: ls, color: '#ffffff', anchor: 'middle', baseline: 'central' }));
            else labels.push(text(c0 + barW / 2, mid, t, { size: ls, color: '#ffffff', anchor: 'middle', baseline: 'central' }));
          } else if (horiz) {
            labels.push(text(p1 + (v >= 0 ? 3 : -3), c0 + barW / 2, t, { size: ls, color: ctx.tc, anchor: v >= 0 ? 'start' : 'end', baseline: 'central' }));
          } else {
            labels.push(text(c0 + barW / 2, v >= 0 ? p1 - 3 : p1 + ls, t, { size: ls, color: ctx.tc, anchor: 'middle' }));
          }
        }
      }
    });
  } else if (kind === 'area') {
    const base = new Array(nCats).fill(0);
    const xs = (i) => (nCats <= 1 ? plot.x + plot.w / 2 : plot.x + (plot.w * i) / (nCats - 1));
    series.forEach((s, si) => {
      if (!nCats) return;
      const top = [], bot = [];
      for (let i = 0; i < nCats; i++) {
        const v = s.values[i] ?? 0;
        const b = stacked ? base[i] : 0;
        const t = b + v;
        top.push([xs(i), vpos(t)]);
        bot.push([xs(i), vpos(b)]);
        if (stacked) base[i] = t;
        if (lblOn && s.values[i] != null) labels.push(text(xs(i), vpos(t) - 3, fmtNum(v), { size: ls, color: ctx.tc, anchor: 'middle' }));
      }
      if (nCats === 1) { top.push([top[0][0] + 0.01, top[0][1]]); bot.push([bot[0][0] + 0.01, bot[0][1]]); }
      const pts = top.concat(bot.reverse()).map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ');
      body.push(`<polygon data-s="${si}" points="${pts}" fill="${esc(s.color)}" fill-opacity="${stacked ? 0.9 : 0.6}" stroke="${esc(s.color)}" stroke-width="1.5" stroke-linejoin="round"/>`);
    });
  } else { // line
    const xs = (i) => catCenter(i);
    series.forEach((s, si) => {
      let d = '', pen = false;
      const marks = [];
      for (let i = 0; i < nCats; i++) {
        const v = s.values[i];
        if (v == null) { pen = false; continue; }
        const x = xs(i), y = vpos(v);
        d += `${pen ? 'L' : 'M'}${n2(x)} ${n2(y)} `;
        pen = true;
        marks.push(`<circle data-s="${si}" data-c="${i}" cx="${n2(x)}" cy="${n2(y)}" r="${n2(Math.max(2, fs * 0.25))}" fill="${esc(s.color)}"/>`);
        if (lblOn) labels.push(text(x, y - fs * 0.5, fmtNum(v), { size: ls, color: ctx.tc, anchor: 'middle' }));
      }
      if (d) body.push(`<path data-s="${si}" d="${d.trim()}" fill="none" stroke="${esc(s.color)}" stroke-width="${n2(Math.max(1.5, fs * 0.18))}" stroke-linejoin="round" stroke-linecap="round"/>`);
      body.push(...marks);
    });
  }
  parts.push(`<g clip-path="url(#${clipId})">${body.join('')}</g>`);
  // axis line at zero / baseline
  if (horiz) parts.push(line(zero, plot.y, zero, plot.y + plot.h, ctx.tc, 1, ' stroke-opacity="0.6"'));
  else parts.push(line(plot.x, zero, plot.x + plot.w, zero, ctx.tc, 1, ' stroke-opacity="0.6"'));
  parts.push(...labels);
}

// ---- scatter

function drawScatter(ctx) {
  const { series, cats, nCats, fs, tc, gc, parts, chart } = ctx;
  const ls = fs * 0.85;
  const numeric = cats.length > 0 && cats.every((cv) => cv !== '' && Number.isFinite(+cv));
  const xv = (i) => (numeric ? +cats[i] : i + 1);
  const pts = [];
  series.forEach((s, si) => { for (let i = 0; i < nCats; i++) if (s.values[i] != null) pts.push({ x: xv(i), y: s.values[i], si, i }); });
  const xsAll = pts.map((p) => p.x), ysAll = pts.map((p) => p.y);
  let xmin = Math.min(...xsAll), xmax = Math.max(...xsAll), ymin = Math.min(...ysAll), ymax = Math.max(...ysAll);
  if (!pts.length) { xmin = 0; xmax = 1; ymin = 0; ymax = 1; }
  if (ymin > 0) ymin = 0;
  if (xmin > 0 && xmin < xmax / 2) xmin = 0;
  let { plot } = ctx;
  const ty0 = niceTicks(ymin, ymax, 6);
  const yDec0 = decimalsOf(ty0.step);
  const yLabelW = Math.max(...ty0.ticks.map((t) => textW(fmtNum(t, yDec0), ls))) + fs * 0.6;
  plot = { x: plot.x + yLabelW, y: plot.y + fs * 0.4, w: Math.max(1, plot.w - yLabelW - fs * 0.6), h: Math.max(1, plot.h - ls * 1.7 - fs * 0.4) };
  const ty = niceTicks(ymin, ymax, Math.max(2, Math.min(10, Math.floor(plot.h / (fs * 2.6)) + 1)));
  const tx = niceTicks(xmin, xmax, Math.max(2, Math.min(10, Math.floor(plot.w / (fs * 4)) + 1)));
  const yd = decimalsOf(ty.step), xd = decimalsOf(tx.step);
  const X = (v) => plot.x + ((v - tx.min) / Math.max(tx.max - tx.min, 1e-12)) * plot.w;
  const Y = (v) => plot.y + plot.h - ((v - ty.min) / Math.max(ty.max - ty.min, 1e-12)) * plot.h;
  for (const t of ty.ticks) {
    if (chart.gridlines !== false) parts.push(line(plot.x, Y(t), plot.x + plot.w, Y(t), gc));
    parts.push(text(plot.x - fs * 0.4, Y(t), fmtNum(t, yd), { size: ls, color: tc, anchor: 'end', baseline: 'central' }));
  }
  for (const t of tx.ticks) {
    if (chart.gridlines !== false) parts.push(line(X(t), plot.y, X(t), plot.y + plot.h, gc));
    parts.push(text(X(t), plot.y + plot.h + ls * 1.25, fmtNum(t, xd), { size: ls, color: tc, anchor: 'middle' }));
  }
  parts.push(line(plot.x, Y(Math.min(Math.max(0, ty.min), ty.max)), plot.x + plot.w, Y(Math.min(Math.max(0, ty.min), ty.max)), tc, 1, ' stroke-opacity="0.6"'));
  parts.push(line(X(Math.min(Math.max(0, tx.min), tx.max)), plot.y, X(Math.min(Math.max(0, tx.min), tx.max)), plot.y + plot.h, tc, 1, ' stroke-opacity="0.6"'));
  const r = Math.max(2.5, fs * 0.3);
  for (const p of pts) {
    const s = series[p.si];
    parts.push(`<circle data-s="${p.si}" data-c="${p.i ?? 0}" cx="${n2(X(p.x))}" cy="${n2(Y(p.y))}" r="${n2(r)}" fill="${esc(s.color)}" stroke="#ffffff" stroke-width="0.8"/>`);
    if (chart.labels) parts.push(text(X(p.x), Y(p.y) - r - 2, fmtNum(p.y), { size: ls, color: tc, anchor: 'middle' }));
  }
}

// ---- radar

function drawRadar(ctx) {
  const { series, cats, nCats, plot, fs, tc, gc, parts, chart } = ctx;
  const ls = fs * 0.85;
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const maxLbl = Math.max(0, ...cats.map((s) => textW(s, ls)));
  const R = Math.max(4, Math.min(plot.w / 2 - Math.min(maxLbl, plot.w * 0.2) - fs * 0.6, plot.h / 2 - ls * 1.4));
  const vals = series.flatMap((s) => s.values.filter((v) => v != null));
  const tk = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 5);
  const span = Math.max(tk.max - tk.min, 1e-12);
  const n = Math.max(nCats, 1);
  const ang = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const P = (i, v) => { const r = ((v - tk.min) / span) * R; return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; };
  const dec = decimalsOf(tk.step);
  if (chart.gridlines !== false) {
    for (const t of tk.ticks) {
      if (t === tk.min) continue;
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(P(i, t));
      parts.push(`<polygon points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="none" stroke="${esc(gc)}" stroke-width="1"/>`);
    }
  }
  for (let i = 0; i < nCats; i++) {
    const [x, y] = P(i, tk.max);
    parts.push(line(cx, cy, x, y, gc));
    const lx = cx + (R + fs * 0.5) * Math.cos(ang(i)), ly = cy + (R + fs * 0.5) * Math.sin(ang(i));
    const cs = Math.cos(ang(i));
    const anchor = Math.abs(cs) < 0.2 ? 'middle' : cs > 0 ? 'start' : 'end';
    parts.push(text(lx, ly + (Math.sin(ang(i)) > 0.5 ? ls * 0.6 : Math.sin(ang(i)) < -0.5 ? -ls * 0.2 : ls * 0.3), cats[i], { size: ls, color: tc, anchor }));
  }
  for (const t of tk.ticks) {
    const [x, y] = P(0, t);
    parts.push(text(x + 3, y, fmtNum(t, dec), { size: ls * 0.85, color: tc, baseline: 'central' }));
  }
  for (const [si, s] of series.entries()) {   // data-s / data-c: chart animation by series / category (show package)
    const pts = [];
    for (let i = 0; i < nCats; i++) pts.push(P(i, s.values[i] ?? tk.min));
    if (!pts.length) continue;
    parts.push(`<polygon data-s="${si}" points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}" fill="${esc(s.color)}" fill-opacity="0.18" stroke="${esc(s.color)}" stroke-width="${n2(Math.max(1.5, fs * 0.16))}" stroke-linejoin="round"/>`);
    for (let i = 0; i < nCats; i++) {
      if (s.values[i] == null) continue;
      const [x, y] = pts[i];
      parts.push(`<circle data-s="${si}" data-c="${i}" cx="${n2(x)}" cy="${n2(y)}" r="${n2(Math.max(2, fs * 0.22))}" fill="${esc(s.color)}"/>`);
      if (chart.labels) parts.push(text(x, y - fs * 0.45, fmtNum(s.values[i]), { size: ls, color: tc, anchor: 'middle' }));
    }
  }
}

// ---- pie / doughnut

function drawPie(ctx) {
  const { kind, series, cats, nCats, plot, fs, tc, gc, palette, parts, chart } = ctx;
  const s = series[0] || { values: [] };
  const vals = [];
  for (let i = 0; i < nCats; i++) vals.push(Math.max(0, s.values[i] ?? 0));
  const total = vals.reduce((a, b) => a + b, 0);
  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const R = Math.max(2, Math.min(plot.w, plot.h) / 2 * 0.94);
  const ri = kind === 'doughnut' ? R * 0.55 : 0;
  const pt = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  if (!(total > 0)) {
    parts.push(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(R)}" fill="none" stroke="${esc(gc)}" stroke-width="1.5"/>`);
    if (ri) parts.push(`<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(ri)}" fill="none" stroke="${esc(gc)}" stroke-width="1.5"/>`);
    return;
  }
  let a0 = -Math.PI / 2;
  const labels = [];
  const ls = fs * 0.85;
  vals.forEach((v, i) => {
    if (v <= 0) return;
    const frac = v / total;
    const a1 = a0 + frac * 2 * Math.PI;
    const color = palette[i % palette.length];
    let d;
    if (frac >= 0.99999) {
      d = `M${n2(cx + R)} ${n2(cy)} A${n2(R)} ${n2(R)} 0 1 1 ${n2(cx - R)} ${n2(cy)} A${n2(R)} ${n2(R)} 0 1 1 ${n2(cx + R)} ${n2(cy)} Z`;
      if (ri) d += ` M${n2(cx + ri)} ${n2(cy)} A${n2(ri)} ${n2(ri)} 0 1 0 ${n2(cx - ri)} ${n2(cy)} A${n2(ri)} ${n2(ri)} 0 1 0 ${n2(cx + ri)} ${n2(cy)} Z`;
    } else {
      const large = frac > 0.5 ? 1 : 0;
      const [x0, y0] = pt(R, a0), [x1, y1] = pt(R, a1);
      if (ri) {
        const [u1, v1] = pt(ri, a1), [u0, v0] = pt(ri, a0);
        d = `M${n2(x0)} ${n2(y0)} A${n2(R)} ${n2(R)} 0 ${large} 1 ${n2(x1)} ${n2(y1)} L${n2(u1)} ${n2(v1)} A${n2(ri)} ${n2(ri)} 0 ${large} 0 ${n2(u0)} ${n2(v0)} Z`;
      } else {
        d = `M${n2(cx)} ${n2(cy)} L${n2(x0)} ${n2(y0)} A${n2(R)} ${n2(R)} 0 ${large} 1 ${n2(x1)} ${n2(y1)} Z`;
      }
    }
    parts.push(`<path data-c="${i}" d="${d}" fill="${esc(color)}" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>`);
    if (chart.labels && frac >= 0.03) {
      const mid = (a0 + a1) / 2;
      const [lx, ly] = pt(ri ? (R + ri) / 2 : R * 0.62, mid);
      labels.push(text(lx, ly, `${fmtNum(frac * 100, frac * 100 >= 10 ? 0 : 1)}%`, { size: ls, color: '#ffffff', anchor: 'middle', baseline: 'central', weight: 'bold' }));
    }
    a0 = a1;
  });
  parts.push(...labels);
  void tc; void cats;
}
