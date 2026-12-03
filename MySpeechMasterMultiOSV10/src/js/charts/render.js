// package charts: chart model → standalone SVG string (DOM-free; editor, thumbnails, show,
// export and print all draw through this). The frame lives here (chart area, title, legend,
// data table, series paint); the plots are in cartesian.js, radial.js, special.js, chart3d.js.
//
// opts = { palette: [6 theme accents], font, textColor, gridColor, fontSize, idPrefix, lang }
// Every data mark carries data-s (visible series index) and / or data-c (visible category index)
// for the chart builds of the show package; frame parts carry data-part for the Format pane.
import { esc, n2, num, text, rect, textW, clip, fmtCode, shade, mix, parseHex, contrastText } from './util.js';
import { resolveChart, visibleSeries, visibleCats, PIE_LIKE, CARTESIAN } from './types.js';
import { paletteFor, styleOf, styleBackground } from './styles.js';
import { drawCartesian } from './cartesian.js';
import { drawPie, drawDoughnut, drawOfPie, drawRadar, drawSunburst } from './radial.js';
import { drawFunnel, drawTreemap, drawSurface, drawMap, mapLegend } from './special.js';
import { draw3d } from './chart3d.js';

const WORDS = {
  ko: { inc: '증가', dec: '감소', total: '합계', cum: '누적 %', other: '기타', mean: '평균', series: '계열' },
  en: { inc: 'Increase', dec: 'Decrease', total: 'Total', cum: 'Cumulative %', other: 'Other', mean: 'Mean', series: 'Series' },
};

/** Render a chart model to a complete SVG document string of size w × h. */
export function renderChart(chart, w, h, opts = {}) {
  w = Math.max(1, Number.isFinite(+w) ? +w : 400);
  h = Math.max(1, Number.isFinite(+h) ? +h : 300);
  const r = resolveChart(chart);
  const st = styleOf(r.style);
  const accents = Array.isArray(opts.palette) && opts.palette.filter(Boolean).length ? opts.palette.filter(Boolean).map(String) : null;
  const dark = !!st.dark && !r.chartArea.fill;
  const font = r.font.family || opts.font || 'sans-serif';
  const tc = r.font.color || (dark ? '#e5e5e5' : opts.textColor || '#333333');
  const gc = dark ? '#ffffff30' : opts.gridColor || '#d9d9d9';
  const base = Number.isFinite(+opts.fontSize) && +opts.fontSize > 0
    ? Math.min(+opts.fontSize, Math.max(6, Math.min(w, h) / 10))
    : Math.max(8, Math.min(16, Math.round(Math.min(w, h) / 24)));
  const fs = Number(r.font.size) > 0 ? Math.min(+r.font.size, Math.max(6, Math.min(w, h) / 6)) : base;
  const idp = String(opts.idPrefix || 'chart').replace(/[^A-Za-z0-9_-]/g, '_');
  const W = WORDS[opts.lang === 'ko' ? 'ko' : 'en'];

  // visible data (Chart Filters)
  const vs = visibleSeries(r), vcIdx = visibleCats(r);
  const nVisCats = vcIdx.length;
  const pal = paletteFor(r.colors, accents, Math.max(6, r.series.length, nVisCats, 1));
  const series = vs.map(({ s, i }, vi) => {
    const vals = Array.isArray(s.values) ? s.values : [];
    const own = typeof s.color === 'string' && s.color && !s.color.startsWith('theme:') ? s.color : null;
    const pts = {};
    if (s.points && typeof s.points === 'object') vcIdx.forEach((ci, k) => { if (s.points[ci]) pts[k] = s.points[ci]; });
    return {
      src: s, idx: i, vi, name: s.name != null && s.name !== '' ? String(s.name) : `${W.series} ${i + 1}`,
      values: vcIdx.map((ci) => { const v = num(vals[ci]); return v == null && r.blanks === 'zero' ? 0 : v; }),
      sizes: vcIdx.map((ci) => num(s.sizes?.[ci])),
      color: own || pal[i % pal.length], points: pts,
      type: s.type, secondary: !!s.secondary,
    };
  });
  const cats = vcIdx.map((ci) => { const v = r.categories[ci]; return v == null ? '' : String(v); });
  const catIdx = vcIdx;

  const parts = [], defs = [];
  const ctx = {
    r, st, w, h, fs, font, tc, gc, dark, idp, parts, defs, W, accents: accents || pal.slice(0, 6),
    series, cats, catIdx, nCats: cats.length, pal, lang: opts.lang === 'ko' ? 'ko' : 'en',
    gid: 0,
  };
  ctx.pointColor = (s, k) => {
    const p = s.points[k];
    if (p && typeof p.color === 'string' && p.color && !p.color.startsWith('theme:')) return p.color;
    if (r.varyColors && (series.length === 1 || PIE_LIKE.has(r.kind))) return pal[catIdx[k] % pal.length];
    return s.color;
  };
  ctx.paint = (color, s, extra = {}) => paint(ctx, color, s, extra);
  ctx.labelText = (s, k, v, o = {}) => labelText(ctx, s, k, v, o);
  ctx.labelsFor = (s, k) => labelsFor(ctx, s, k);
  ctx.fmtVal = (v, code) => fmtCode(v, code || r.dataLabels.numFmt || r.axes.y.numFmt, undefined);

  // chart area
  const bgStyle = styleBackground(st, ctx.accents[0], tc);
  let bg = r.chartArea.fill || bgStyle;
  if (bg === 'gradient') {
    const id = `${idp}-cbg`;
    defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="${esc(mix('#ffffff', ctx.accents[0], 0.18))}"/></linearGradient>`);
    bg = `url(#${id})`;
  }
  const cl = r.chartArea.line;
  if (bg || (cl && cl.color)) {
    const lw = cl && cl.color ? Math.max(0.5, +cl.width || 1) : 0;
    parts.push(rect(lw / 2, lw / 2, w - lw, h - lw, bg || 'none', ` data-part="chartArea"${lw ? ` stroke="${esc(cl.color)}" stroke-width="${n2(lw)}"` : ''}${r.chartArea.round ? ' rx="8"' : ''}`));
  } else parts.push(rect(0, 0, w, h, '#ffffff', ' fill-opacity="0" data-part="chartArea"'));

  const pad = fs * 0.6;
  let top = pad, bottom = h - pad, left = pad, right = w - pad;

  // title
  if (r.title) {
    const ts = Number(r.titleFont.size) > 0 ? +r.titleFont.size : fs * 1.3;
    const tcol = r.titleFont.color || tc;
    parts.push(text(w / 2, top + ts * 0.9, clip(r.title, w - pad * 2, ts), { size: ts, color: tcol, anchor: 'middle', weight: r.titleFont.b === false ? null : 'bold', italic: r.titleFont.i, extra: ' data-part="title"' }));
    if (!r.titleOverlay) top += ts * 1.5;
  }

  // legend
  const items = legendItems(ctx);
  if (r.legend !== 'none' && items) {
    const box = drawLegend(ctx, items, { top, bottom, left, right });
    if (!r.legendOverlay && box) {
      if (r.legend === 'right' || r.legend === 'topRight') right = box.x - fs * 0.6;
      else if (r.legend === 'left') left = box.x + box.w + fs * 0.6;
      else if (r.legend === 'top') top = box.y + box.h + fs * 0.3;
      else bottom = box.y - fs * 0.3;
    }
  }

  ctx.plot = { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
  try { dispatch(ctx); } catch (e) { parts.push(text(w / 2, h / 2, String(e?.message || e).slice(0, 60), { size: fs * 0.8, color: '#c00', anchor: 'middle' })); }

  const body = (defs.length ? `<defs>${defs.join('')}</defs>` : '') + parts.join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(w)}" height="${n2(h)}" viewBox="0 0 ${n2(w)} ${n2(h)}" font-family="${esc(font)}"${r.font.b ? ' font-weight="bold"' : ''}${r.font.i ? ' font-style="italic"' : ''}>${body}</svg>`;
}

function dispatch(ctx) {
  const k = ctx.r.kind;
  if (ctx.r.threeD && ['column', 'bar', 'line', 'area', 'pie'].includes(k)) return draw3d(ctx);
  if (k === 'surface') return drawSurface(ctx);
  if (CARTESIAN.has(k)) return drawCartesian(ctx);
  switch (k) {
    case 'pie': return drawPie(ctx);
    case 'doughnut': return drawDoughnut(ctx);
    case 'ofPie': return drawOfPie(ctx);
    case 'radar': return drawRadar(ctx);
    case 'sunburst': return drawSunburst(ctx);
    case 'funnel': return drawFunnel(ctx);
    case 'treemap': return drawTreemap(ctx);
    case 'map': return drawMap(ctx);
    default: return drawCartesian(ctx);
  }
}

// ── legend ──────────────────────────────────────────────────────────────────────────────────

function legendItems(ctx) {
  const { r, series, cats, pal, W } = ctx;
  const k = r.kind;
  const key = (s) => {
    const tp = seriesPlotType(r, s);
    if (tp.startsWith('line') || tp === 'scatterLine' || tp === 'radarLine') return 'line';
    if (tp === 'scatter' || tp === 'bubble') return 'marker';
    return 'rect';
  };
  if (k === 'map' || (k === 'surface')) return k === 'map' ? { scale: true } : { bands: true };
  if (k === 'waterfall') return [{ name: W.inc, color: pal[0] }, { name: W.dec, color: pal[1] }, { name: W.total, color: pal[2] }];
  if (k === 'treemap' || k === 'sunburst') {
    const top = r.catLevels.length ? [...new Set(ctx.catIdx.map((ci) => String(r.catLevels[0][ci] ?? '')))] : cats;
    return top.map((name, i) => ({ name, color: pal[i % pal.length] }));
  }
  if (PIE_LIKE.has(k) || (r.varyColors && series.length === 1 && k !== 'histogram' && k !== 'pareto')) {
    const s = series[0];
    if (k === 'ofPie') return cats.map((name, i) => ({ name, color: s ? ctx.pointColor(s, i) : pal[i % pal.length] }));
    return cats.map((name, i) => ({ name, color: s ? ctx.pointColor(s, i) : pal[i % pal.length] }));
  }
  if (k === 'histogram') return series.slice(0, 1).map((s) => ({ name: s.name, color: s.color }));
  if (k === 'pareto') return [...series.slice(0, 1).map((s) => ({ name: s.name, color: s.color })), { name: W.cum, color: pal[1], key: 'line' }];
  if (k === 'stock') return series.map((s) => ({ name: s.name, color: s.color, key: /vol/i.test(s.name) || (r.stockStyle.startsWith('v') && s.vi === 0) ? 'rect' : 'marker' }));
  const out = series.map((s) => ({ name: s.name, color: s.color, key: key(s), dash: s.src.line?.dash }));
  for (const s of series) for (const tl of s.src.trendlines || []) out.push({ name: tl.name || trendName(tl, s, ctx.lang), color: tl.color || s.color, key: 'line', dash: 'dash' });
  return out;
}
function trendName(tl, s, lang) {
  const n = { linear: ['선형', 'Linear'], exp: ['지수', 'Expon.'], log: ['로그', 'Log.'], poly: ['다항식', 'Poly.'], power: ['거듭제곱', 'Power'], movingAvg: ['이동 평균', 'Mov. Avg.'] }[tl.type] || ['추세선', 'Trend'];
  return `${n[lang === 'ko' ? 0 : 1]} (${s.name})`;
}

function drawLegend(ctx, items, area) {
  const { r, fs, tc, parts } = ctx;
  const ls = fs * 0.9, sw = ls * 0.85, gap = ls * 0.45, itemGap = ls * 1.2, rowH = ls * 1.5;
  const pos = r.legend;
  if (items.scale || items.bands) {   // colour scale (map) / bands (surface): drawn by the plot
    const wv = Math.min(area.right - area.left, fs * 7);
    if (pos === 'right' || pos === 'left' || pos === 'topRight') {
      const x = pos === 'left' ? area.left : area.right - wv;
      ctx.legendBox = { x, y: area.top, w: wv, h: area.bottom - area.top, vertical: true };
      return ctx.legendBox;
    }
    const hb = fs * 2.6;
    const y = pos === 'top' ? area.top : area.bottom - hb;
    ctx.legendBox = { x: area.left, y, w: area.right - area.left, h: hb, vertical: false };
    return ctx.legendBox;
  }
  if (!items.length) return null;
  const sym = (it, x, y) => {
    const cy = y + rowH / 2;
    if (it.key === 'line') return `<line x1="${n2(x)}" y1="${n2(cy)}" x2="${n2(x + sw * 1.6)}" y2="${n2(cy)}" stroke="${esc(it.color)}" stroke-width="${n2(Math.max(1.5, fs * 0.16))}"${it.dash ? ' stroke-dasharray="3 2"' : ''}/><circle cx="${n2(x + sw * 0.8)}" cy="${n2(cy)}" r="${n2(sw * 0.28)}" fill="${esc(it.color)}"/>`;
    if (it.key === 'marker') return `<circle cx="${n2(x + sw / 2)}" cy="${n2(cy)}" r="${n2(sw * 0.4)}" fill="${esc(it.color)}"/>`;
    return rect(x, y + (rowH - sw) / 2, sw, sw, it.color, ' rx="1.5"');
  };
  const symW = (it) => (it.key === 'line' ? sw * 1.6 : sw);
  const g = [];
  let box;
  if (pos === 'right' || pos === 'left' || pos === 'topRight') {
    const maxW = Math.min((area.right - area.left) * 0.35, Math.max(...items.map((it) => symW(it) + gap + textW(it.name, ls))));
    const totalH = items.length * rowH;
    const x0 = pos === 'left' ? area.left : area.right - maxW;
    let y = pos === 'topRight' ? area.top : Math.max(area.top, (area.top + area.bottom) / 2 - totalH / 2);
    const y0 = y;
    for (const it of items) {
      if (y + rowH > area.bottom + 0.5) break;
      g.push(sym(it, x0, y));
      g.push(text(x0 + symW(it) + gap, y + rowH / 2, clip(it.name, maxW - symW(it) - gap, ls), { size: ls, color: tc, baseline: 'central' }));
      y += rowH;
    }
    box = { x: x0, y: y0, w: maxW, h: y - y0 };
  } else {
    const avail = area.right - area.left;
    const rows = [[]];
    let rw = 0;
    for (const it of items) {
      const iw = Math.min(symW(it) + gap + textW(it.name, ls), avail);
      if (rows[rows.length - 1].length && rw + itemGap + iw > avail) { rows.push([]); rw = 0; }
      const row = rows[rows.length - 1];
      rw += (row.length ? itemGap : 0) + iw;
      row.push({ ...it, iw });
    }
    const maxRows = Math.max(1, Math.floor((area.bottom - area.top) * 0.35 / rowH));
    const shown = rows.slice(0, maxRows);
    const lh = shown.length * rowH;
    let y = pos === 'top' ? area.top : area.bottom - lh;
    const y0 = y;
    for (const row of shown) {
      const tw = row.reduce((a, it, i) => a + it.iw + (i ? itemGap : 0), 0);
      let x = area.left + (avail - tw) / 2;
      for (const it of row) {
        g.push(sym(it, x, y));
        g.push(text(x + symW(it) + gap, y + rowH / 2, clip(it.name, it.iw - symW(it) - gap, ls), { size: ls, color: tc, baseline: 'central' }));
        x += it.iw + itemGap;
      }
      y += rowH;
    }
    box = { x: area.left, y: y0, w: avail, h: lh };
  }
  parts.push(`<g data-part="legend">${g.join('')}</g>`);
  ctx.legendBox = box;
  return box;
}
export { mapLegend };

// ── series paint (fill, outline, effects; Chart Styles and the Format pane) ─────────────────

/** Attributes for a filled mark: ' fill="…" stroke="…" …'. extra = { k (point), shape: 'bar'|'area'|'slice'|'marker' } */
function paint(ctx, color, s, extra = {}) {
  const { st, defs, idp } = ctx;
  const src = s?.src || {};
  const pt = s && extra.k != null ? s.points[extra.k] || {} : {};
  const fillType = pt.fillType || src.fillType || (st.fill === 'gradient' ? 'gradient' : st.fill === 'pattern' ? 'pattern' : st.fill === 'outline' ? 'outline' : st.fill === 'light' ? 'light' : 'solid');
  let fill = color, stroke = 'none', sw = 0, op = '';
  const c2 = pt.color2 || src.color2 || null;
  if (fillType === 'none') fill = 'none';
  else if (fillType === 'gradient') {
    const id = `${idp}-g${ctx.gid++}`;
    const horiz = extra.shape === 'barH';
    defs.push(`<linearGradient id="${id}" x1="0" y1="${horiz ? 0 : 0}" x2="${horiz ? 1 : 0}" y2="${horiz ? 0 : 1}"><stop offset="0" stop-color="${esc(c2 ? color : shade(color, 0.35))}"/><stop offset="1" stop-color="${esc(c2 || shade(color, -0.15))}"/></linearGradient>`);
    fill = `url(#${id})`;
  } else if (fillType === 'pattern') {
    const id = `${idp}-p${ctx.gid++}`;
    defs.push(`<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${esc(shade(color, 0.7))}"/><rect width="3" height="6" fill="${esc(color)}"/></pattern>`);
    fill = `url(#${id})`;
  } else if (fillType === 'outline') { fill = shade(color, 0.75); stroke = color; sw = 1.5; }
  else if (fillType === 'light') fill = shade(color, 0.35);
  const ln = pt.line || src.line;
  if (ln && ln.color && extra.shape !== 'lineSeries') { stroke = ln.color; sw = Math.max(0.5, +ln.width || 1); }
  else if (st.outline && stroke === 'none') { stroke = ctx.dark ? '#262626' : '#ffffff'; sw = 1; }
  const alpha = parseHex(color)?.[3];
  if (alpha != null && alpha < 1 && fill === color) op = ` fill-opacity="${n2(alpha)}"`;
  const fx = effectFilter(ctx, src, pt);
  return ` fill="${esc(fill)}"${op}${stroke !== 'none' ? ` stroke="${esc(stroke)}" stroke-width="${n2(sw)}"${ln?.dash ? ` stroke-dasharray="${ln.dash === 'dash' ? '4 3' : ln.dash === 'dot' ? '1 2' : '6 3'}"` : ''}` : ''}${fx}`;
}

/** Shadow / glow / soft edges of a series or point (Format pane › Effects; Chart Styles). */
export function effectFilter(ctx, src = {}, pt = {}) {
  const { st, defs, idp } = ctx;
  const shadow = pt.shadow ?? src.shadow ?? (st.shadow ? true : false);
  const glow = pt.glow || src.glow || (st.glow ? { color: ctx.accents[0], size: 4 } : null);
  const soft = +(pt.softEdges ?? src.softEdges ?? 0);
  if (!shadow && !glow && !(soft > 0)) return '';
  const key = `${shadow ? 1 : 0}-${glow ? `${glow.color}-${glow.size}` : ''}-${soft}`;
  ctx.fx ||= new Map();
  let id = ctx.fx.get(key);
  if (!id) {
    id = `${idp}-fx${ctx.fx.size}`;
    ctx.fx.set(key, id);
    let f = '';
    if (soft > 0) f += `<feGaussianBlur in="SourceGraphic" stdDeviation="${n2(soft / 3)}" result="soft"/>`;
    if (glow) f += `<feMorphology in="SourceAlpha" operator="dilate" radius="${n2(+glow.size || 3)}" result="gd"/><feFlood flood-color="${esc(glow.color || '#ffc000')}" flood-opacity="0.55"/><feComposite in2="gd" operator="in" result="gl"/><feGaussianBlur in="gl" stdDeviation="${n2((+glow.size || 3) / 2)}" result="glow"/>`;
    if (shadow) f += '<feGaussianBlur in="SourceAlpha" stdDeviation="2"/><feOffset dx="2" dy="2.5" result="ob"/><feComponentTransfer in="ob" result="sh"><feFuncA type="linear" slope="0.35"/></feComponentTransfer>';
    f += `<feMerge>${glow ? '<feMergeNode in="glow"/>' : ''}${shadow ? '<feMergeNode in="sh"/>' : ''}<feMergeNode in="${soft > 0 ? 'soft' : 'SourceGraphic'}"/></feMerge>`;
    defs.push(`<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%">${f}</filter>`);
  }
  return ` filter="url(#${id})"`;
}

// ── data labels ─────────────────────────────────────────────────────────────────────────────

/** Effective label settings of a point (chart → series → point overrides) or null when hidden. */
function labelsFor(ctx, s, k) {
  const r = ctx.r;
  let L = { ...r.dataLabels };
  if (s?.src?.labels) L = { ...L, ...s.src.labels };
  const p = s?.points?.[k]?.label;
  if (p) L = { ...L, ...p };
  return L.show ? L : null;
}
/** Text of a data label. o = { percent, size (bubble), category } */
function labelText(ctx, s, k, v, o = {}) {
  const L = labelsFor(ctx, s, k);
  if (!L) return '';
  const parts = [];
  if (L.series) parts.push(s.name);
  if (L.category) parts.push(o.category ?? ctx.cats[k] ?? '');
  if (L.value && v != null) parts.push(fmtCode(v, L.numFmt || o.numFmt || ''));
  if (L.percent && o.percent != null) parts.push(fmtCode(o.percent, '0%'));
  if (L.bubbleSize && o.size != null) parts.push(fmtCode(o.size, L.numFmt || ''));
  if (!parts.length && v != null && !L.series && !L.category && !L.percent) parts.push(fmtCode(v, L.numFmt || ''));
  return parts.join(L.sep ?? ', ');
}

/** A data label with an optional legend key (color square). */
export function labelSvg(ctx, x, y, str, { anchor = 'middle', color, baseline = 'central', key, size } = {}) {
  if (!str) return '';
  const ls = size || ctx.fs * 0.85;
  let out = '';
  if (key) {
    const w = textW(str, ls);
    const kx = anchor === 'middle' ? x - w / 2 - ls * 0.9 : anchor === 'end' ? x - w - ls * 0.9 : x;
    out += rect(kx, y - ls * 0.35, ls * 0.7, ls * 0.7, key);
    if (anchor === 'start') x += ls * 0.9;
  }
  return out + text(x, y, str, { size: ls, color: color || ctx.tc, anchor, baseline, extra: ' class="dl"' });
}
export const insideColor = (fill) => (/^#/.test(fill) ? contrastText(fill) : '#ffffff');

// ── data table (category charts) ────────────────────────────────────────────────────────────

/** Height the data table needs (0 when off). */
export function dataTableHeight(ctx) {
  const { r, fs, series } = ctx;
  if (!r.dataTable.show) return 0;
  return (series.length + 1) * fs * 1.35;
}
/** Draw the data table under the plot: bands = [{ x0, x1 }] per category. */
export function drawDataTable(ctx, x, y, labelW, bands) {
  const { r, fs, tc, gc, series, cats, parts } = ctx;
  const dt = r.dataTable;
  const rowH = fs * 1.35, ls = fs * 0.8;
  const g = [];
  const x1 = bands.length ? bands[bands.length - 1].x1 : x + labelW;
  const rows = series.length + 1;
  const bc = ctx.dark ? '#ffffff55' : '#bfbfbf';
  if (dt.outline) g.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(x1 - x)}" height="${n2(rows * rowH)}" fill="none" stroke="${bc}" stroke-width="0.8"/>`);
  for (let i = 1; i < rows; i++) if (dt.hBorder) g.push(`<line x1="${n2(x)}" y1="${n2(y + i * rowH)}" x2="${n2(x1)}" y2="${n2(y + i * rowH)}" stroke="${bc}" stroke-width="0.8"/>`);
  if (dt.vBorder) for (const b of bands) g.push(`<line x1="${n2(b.x0)}" y1="${n2(y)}" x2="${n2(b.x0)}" y2="${n2(y + rows * rowH)}" stroke="${bc}" stroke-width="0.8"/>`);
  bands.forEach((b, k) => g.push(text((b.x0 + b.x1) / 2, y + rowH / 2, clip(cats[k], b.x1 - b.x0 - 2, ls), { size: ls, color: tc, anchor: 'middle', baseline: 'central' })));
  series.forEach((s, i) => {
    const yy = y + (i + 1) * rowH + rowH / 2;
    let tx = x + 3;
    if (dt.legendKeys) { g.push(rect(tx, yy - ls * 0.35, ls * 0.7, ls * 0.7, s.color)); tx += ls; }
    g.push(text(tx, yy, clip(s.name, labelW - (tx - x) - 2, ls), { size: ls, color: tc, baseline: 'central' }));
    bands.forEach((b, k) => { const v = s.values[k]; if (v != null) g.push(text((b.x0 + b.x1) / 2, yy, clip(fmtCode(v, r.axes.y.numFmt), b.x1 - b.x0 - 2, ls), { size: ls, color: tc, anchor: 'middle', baseline: 'central' })); });
  });
  void gc;
  parts.push(`<g data-part="dataTable">${g.join('')}</g>`);
}

// ── shared: the plot type of a series ───────────────────────────────────────────────────────

/** 'column'|'stackedColumn'|'percentColumn'|'bar…'|'line'|'lineMarkers'|'stackedLine'…|'area'…|'scatter'|'bubble' */
export function seriesPlotType(r, s) {
  const k = r.kind;
  if (k === 'combo') return s.type || s.src?.type || 'column';
  const g = r.grouping;
  const pre = g === 'stacked' ? 'stacked' : g === 'percent' ? 'percent' : '';
  const cap = (x) => (pre ? pre + x[0].toUpperCase() + x.slice(1) : x);
  if (k === 'column') return cap('column');
  if (k === 'bar') return cap('bar');
  if (k === 'line') return cap(r.markers === false ? 'line' : 'lineMarkers');
  if (k === 'area') return cap('area');
  if (k === 'radar') return r.radarStyle === 'filled' ? 'radarFilled' : 'radarLine';
  if (k === 'scatter') return /line|smooth/i.test(r.scatterStyle) ? 'scatterLine' : 'scatter';
  return k;
}
export { WORDS };
