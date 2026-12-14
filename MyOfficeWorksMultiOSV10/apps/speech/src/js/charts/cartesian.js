// package charts: plots with axes — column, bar, line, area, scatter, bubble, stock, combo
// (per-series type, secondary axis), histogram, Pareto, box & whisker, waterfall — and the chart
// elements that belong to them: axes (min / max / units / log / reverse / number format / crosses /
// label position), axis titles, gridlines, data labels, data table, error bars, trendlines,
// up / down bars, high-low lines, drop lines, series lines.
import { esc, n2, text, line, rect, textW, clip, fmtCode, axisScale, smoothD, pathD, dashArray, shade } from './util.js';
import { stackValues, stackRunning, histogramBins, paretoOf, boxStats, waterfallSteps, fitTrend, errorAmounts } from './stats.js';
import { labelSvg, insideColor, dataTableHeight, drawDataTable, seriesPlotType, effectFilter } from './render.js';

const isFin = (v) => v != null && Number.isFinite(v);

export function drawCartesian(ctx) {
  const { r, fs } = ctx;
  const kind = r.kind;
  const D = derive(ctx);   // { cats, series[], xValue, special }
  const horiz = kind === 'bar' || (kind === 'combo' && false);
  const xIsValue = D.xValue;
  const ls = fs * 0.85;
  const ax = r.axes;

  // ── value ranges per axis ──
  const rng = { y: [Infinity, -Infinity], y2: [Infinity, -Infinity], x: [Infinity, -Infinity] };
  const grow = (k, v) => { if (isFin(v)) { rng[k][0] = Math.min(rng[k][0], v); rng[k][1] = Math.max(rng[k][1], v); } };
  for (const g of D.groups) {
    const k = g.axis;
    if (g.stack) {
      const st = g.type.endsWith('Area') || g.type.endsWith('Line') || g.type.endsWith('LineMarkers') ? stackRunning(g.series.map((s) => s.values), g.stack) : stackValues(g.series.map((s) => s.values), g.stack);
      g.stacked = st.rows;
      grow(k, st.min); grow(k, st.max);
    } else for (const s of g.series) for (const v of s.values) grow(k, v);
    if (g.type === 'bubble') for (const s of g.series) s.values.forEach((v) => grow(k, v));
  }
  if (D.extraRange) for (const [k, a, b] of D.extraRange) { grow(k, a); grow(k, b); }
  if (xIsValue) for (const s of D.series) for (const x of s.xs) grow('x', x);
  // error bars and trendlines extend the range
  for (const s of D.series) {
    const eb = s.src.errorBars;
    if (eb && eb.type && eb.type !== 'none') {
      const am = errorAmounts(s.values, eb);
      am.forEach((a) => { if (a) { if (eb.dir !== 'minus') grow(s.axis, a.center + a.plus); if (eb.dir !== 'plus') grow(s.axis, a.center - a.minus); } });
    }
  }
  const barLike = D.groups.some((g) => /column|bar|stock|box|waterfall|hist|pareto/i.test(g.type));
  for (const k of ['y', 'y2']) {
    if (!isFinite(rng[k][0])) { rng[k] = k === 'y2' && !D.groups.some((g) => g.axis === 'y2') ? null : [0, 1]; continue; }
    if (barLike || D.groups.some((g) => g.axis === k && /area/i.test(g.type)) || kindZero(kind)) { rng[k][0] = Math.min(0, rng[k][0]); rng[k][1] = Math.max(0, rng[k][1]); }
    else if (rng[k][0] > 0 && rng[k][0] < rng[k][1] / 2) rng[k][0] = 0;
  }
  if (xIsValue) {
    if (!isFinite(rng.x[0])) rng.x = [0, 1];
    if (rng.x[0] > 0 && rng.x[0] < rng.x[1] / 2) rng.x[0] = 0;
  }
  if (D.percentAxis) for (const k of ['y', 'y2']) if (rng[k] && D.percentAxis === k) rng[k] = [Math.min(0, rng[k][0]), Math.max(100, rng[k][1])];

  // ── layout: reserve margins for labels and titles ──
  let { plot } = ctx;
  const hasY2 = !!rng.y2 && ax.y2.show !== false;
  const yFmt = (a, v, dec) => fmtCode(v, D.axisFmt?.[a] || ax[a].numFmt, dec);
  const prelim = (k) => axisScale(rng[k][0], rng[k][1], ax[k], 6);
  const labW = (k) => {
    if (!rng[k] || ax[k].show === false || ax[k].labelPos === 'none') return 0;
    const sc = prelim(k);
    return Math.max(...sc.ticks.map((t) => textW(yFmt(k, t, decOf(sc)), ls))) + fs * 0.6;
  };
  const titleH = (a) => (ax[a]?.title ? fs * 1.5 : 0);
  const catLabels = D.cats;
  const dtH = !xIsValue && !horiz ? dataTableHeight(ctx) : 0;
  const dtLabelW = dtH ? Math.min(plot.w * 0.25, Math.max(...ctx.series.map((s) => textW(s.name, ls * 0.95))) + ls * 2) : 0;
  let marginL, marginR, marginB, marginT = fs * 0.4;
  let rotate = false;
  if (horiz) {
    const catW = ax.x.show === false || ax.x.labelPos === 'none' ? 0 : Math.min(plot.w * 0.35, Math.max(0, ...catLabels.map((s) => textW(s, ls))) + fs * 0.6);
    marginL = catW + titleH('x');
    marginB = (ax.y.show === false || ax.y.labelPos === 'none' ? fs * 0.3 : ls * 1.7) + titleH('y');
    marginR = fs * 0.6;
    if (hasY2) marginT += ls * 1.7 + titleH('y2');
  } else {
    marginL = Math.max(fs * 0.4, labW(xIsValue ? 'y' : 'y')) + titleH('y') + dtLabelW * 0;
    marginR = hasY2 ? labW('y2') + titleH('y2') : fs * 0.6;
    let xLab = ls * 1.7;
    if (xIsValue) { /* numeric labels */ } else if (ax.x.show === false || ax.x.labelPos === 'none' || dtH) xLab = fs * 0.3;
    else {
      const avail = (plot.w - marginL - marginR) / Math.max(1, catLabels.length);
      const maxW = Math.max(0, ...catLabels.map((s) => textW(s, ls)));
      if (maxW > avail * 1.05 && catLabels.length > 1 && maxW > fs * 3) { rotate = true; xLab = Math.min(plot.h * 0.35, maxW * 0.72 + ls); }
    }
    marginB = xLab + titleH('x') + dtH;
    if (dtH) marginL = Math.max(marginL, dtLabelW);
  }
  plot = { x: plot.x + marginL, y: plot.y + marginT, w: Math.max(1, plot.w - marginL - marginR), h: Math.max(1, plot.h - marginT - marginB) };

  // ── scales ──
  const valLen = horiz ? plot.w : plot.h;
  const maxTicks = Math.max(2, Math.min(12, Math.floor(valLen / (horiz ? fs * 4.5 : fs * 2.4)) + 1));
  const S = {};
  for (const k of ['y', 'y2']) if (rng[k]) S[k] = axisScale(rng[k][0], rng[k][1], ax[k], maxTicks);
  if (xIsValue) S.x = axisScale(rng.x[0], rng.x[1], ax.x, Math.max(2, Math.min(12, Math.floor(plot.w / (fs * 4)) + 1)));
  const nC = Math.max(1, catLabels.length);
  const edges = D.edges;   // area-only charts put points on the category edges
  const band = (horiz ? plot.h : plot.w) / nC;
  const revC = !!ax.x.reverse;
  // a(i): category coordinate (x for vertical charts, y for bar charts)
  const catA = (i) => {
    const t = edges ? (nC <= 1 ? 0.5 : i / (nC - 1)) : (i + 0.5) / nC;
    const tt = revC ? 1 - t : t;
    return horiz ? plot.y + plot.h - tt * plot.h : plot.x + tt * plot.w;
  };
  const valB = (k, v) => {
    const sc = S[k] || S.y;
    let p = sc.pos(v);
    if (ax[k]?.reverse) p = 1 - p;
    return horiz ? plot.x + p * plot.w : plot.y + plot.h - p * plot.h;
  };
  const xPos = (v) => { let p = S.x.pos(v); if (ax.x.reverse) p = 1 - p; return plot.x + p * plot.w; };
  const P = (a, b) => (horiz ? [b, a] : [a, b]);
  const clampV = (k, v) => { const sc = S[k] || S.y; return Math.min(Math.max(v, Math.min(sc.min, sc.max)), Math.max(sc.min, sc.max)); };
  // where the category axis crosses the value axis (bars start there)
  const crossVal = (k) => {
    const sc = S[k] || S.y, c = ax.x.crosses;
    if (c === 'min') return sc.min;
    if (c === 'max') return sc.max;
    if (c != null && c !== '' && c !== 'auto' && Number.isFinite(+c)) return clampV(k, +c);
    if (sc.log) return sc.min;
    return clampV(k, 0);
  };
  const base = (k) => crossVal(k);
  Object.assign(ctx, { plot2: plot, catA, valB, P, S, band, horiz });

  const parts = ctx.parts;
  const st = ctx.st;
  // plot area
  const pa = ctx.r.plotArea;
  if (pa.fill || pa.line?.color) parts.push(rect(plot.x, plot.y, plot.w, plot.h, pa.fill || 'none', ` data-part="plotArea"${pa.line?.color ? ` stroke="${esc(pa.line.color)}" stroke-width="${n2(+pa.line.width || 1)}"` : ''}`));
  else parts.push(rect(plot.x, plot.y, plot.w, plot.h, '#ffffff', ' fill-opacity="0" data-part="plotArea"'));

  // ── gridlines ──
  const gdash = st.grid === 'dashed' ? ' stroke-dasharray="3 3"' : '';
  const grid = [];
  const valAxisKey = 'y';
  if (S.y) {
    const sc = S.y;
    if (ax.y.minorGrid) for (const t of sc.minorTicks) { const b = valB('y', t); grid.push(horiz ? line(b, plot.y, b, plot.y + plot.h, ctx.gc, 0.5, ' stroke-opacity="0.6"') : line(plot.x, b, plot.x + plot.w, b, ctx.gc, 0.5, ' stroke-opacity="0.6"')); }
    if (ax.y.majorGrid) for (const t of sc.ticks) { const b = valB('y', t); grid.push(horiz ? line(b, plot.y, b, plot.y + plot.h, ctx.gc, 1, gdash) : line(plot.x, b, plot.x + plot.w, b, ctx.gc, 1, gdash)); }
  }
  if (xIsValue) {
    if (ax.x.minorGrid) for (const t of S.x.minorTicks) grid.push(line(xPos(t), plot.y, xPos(t), plot.y + plot.h, ctx.gc, 0.5, ' stroke-opacity="0.6"'));
    if (ax.x.majorGrid) for (const t of S.x.ticks) grid.push(line(xPos(t), plot.y, xPos(t), plot.y + plot.h, ctx.gc, 1, gdash));
  } else {
    if (ax.x.majorGrid) for (let i = 0; i <= nC; i++) { const a = horiz ? plot.y + plot.h - (i / nC) * plot.h : plot.x + (i / nC) * plot.w; grid.push(horiz ? line(plot.x, a, plot.x + plot.w, a, ctx.gc, 1, gdash) : line(a, plot.y, a, plot.y + plot.h, ctx.gc, 1, gdash)); }
    if (ax.x.minorGrid) for (let i = 0; i < nC; i++) { const a = catA(i); grid.push(horiz ? line(plot.x, a, plot.x + plot.w, a, ctx.gc, 0.5, ' stroke-opacity="0.6"') : line(a, plot.y, a, plot.y + plot.h, ctx.gc, 0.5, ' stroke-opacity="0.6"')); }
  }
  if (grid.length) parts.push(`<g data-part="gridlines">${grid.join('')}</g>`);
  void valAxisKey;

  // ── data ──
  const clipId = `${ctx.idp}-plot`;
  ctx.defs.push(`<clipPath id="${clipId}"><rect x="${n2(plot.x - 4)}" y="${n2(plot.y - 4)}" width="${n2(plot.w + 8)}" height="${n2(plot.h + 8)}"/></clipPath>`);
  const body = [], labels = [], over = [];
  const env = { ctx, D, S, plot, horiz, band, catA, valB, xPos, P, base, body, labels, over, ls, nC };
  // bar-like groups first, then areas, then lines / markers (the usual drawing order: area, bar, line, scatter)
  const order = (g) => (/area/i.test(g.type) ? 0 : /column|bar|hist|pareto|waterfall|box|volume/i.test(g.type) ? 1 : 2);
  const groups = [...D.groups].sort((a, b) => order(a) - order(b));
  const clusterGroups = groups.filter((g) => /^(column|bar)$/.test(g.type) || /^(stacked|percent)(Column|Bar)$/.test(g.type));
  for (const g of groups) {
    if (/column|bar/i.test(g.type) && !/volume/.test(g.type)) drawBars(env, g, clusterGroups);
    else if (/area/i.test(g.type)) drawArea(env, g);
    else if (/line/i.test(g.type)) drawLine(env, g);
    else if (g.type === 'scatter' || g.type === 'scatterLine' || g.type === 'bubble') drawScatter(env, g);
    else if (g.type === 'volume') drawBars(env, g, [g]);
  }
  if (D.special) D.special(env);
  drawLines(env);
  drawErrorBars(env);
  drawTrendlines(env);
  parts.push(`<g clip-path="url(#${clipId})">${body.join('')}</g>`);
  parts.push(...over);

  // ── axes ──
  drawAxes(env, { rotate, hasY2, yFmt, dtH, dtLabelW });
  parts.push(...labels);
}

const decOf = (sc) => (sc.log ? undefined : sc.major >= 1 ? 0 : Math.min(10, Math.max(0, -Math.floor(Math.log10(sc.major) + 1e-9))));
const kindZero = (k) => ['histogram', 'pareto', 'waterfall', 'column', 'bar'].includes(k);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// derive: the plotted data of each kind

function derive(ctx) {
  const { r, series, cats, pal, W } = ctx;
  const kind = r.kind;
  const D = { cats: cats.slice(), series: [], groups: [], xValue: kind === 'scatter' || kind === 'bubble', edges: false };
  const mk = (s, extra = {}) => ({ ...s, axis: s.secondary ? 'y2' : 'y', xs: [], ...extra });
  if (kind === 'histogram' || kind === 'pareto') {
    const s0 = series[0];
    if (!s0) return D;
    const numericCats = cats.length && cats.every((c) => c !== '' && Number.isFinite(+c));
    const byCat = r.hist.mode === 'category' || (kind === 'pareto' && !numericCats && r.hist.mode === 'auto');
    let rows;
    if (byCat) {
      rows = kind === 'pareto' ? paretoOf(cats, s0.values) : [...new Map(cats.map((c) => [c, 0])).keys()].map((label) => ({ label, value: cats.reduce((a, c, i) => a + (c === label && isFin(s0.values[i]) ? s0.values[i] : 0), 0) }));
    } else {
      const fmt = (v) => fmtCode(v, r.axes.x.numFmt && r.axes.x.numFmt !== 'General' ? r.axes.x.numFmt : '', undefined) || String(+(+v).toPrecision(4));
      const bins = histogramBins(s0.values, { ...r.hist, fmt });
      rows = bins.map((b) => ({ label: b.label, value: b.count }));
      if (kind === 'pareto') { rows.sort((a, b) => b.value - a.value); const tot = rows.reduce((a, b) => a + b.value, 0); let acc = 0; for (const x of rows) { acc += x.value; x.cum = tot ? (acc / tot) * 100 : 0; } }
    }
    D.cats = rows.map((x) => x.label);
    ctx.r._bins = rows.length;
    const hs = mk({ ...s0, values: rows.map((x) => x.value), points: {}, secondary: false });
    D.series.push(hs);
    D.groups.push({ type: 'column', axis: 'y', series: [hs], gap: r.gapWidth });
    if (kind === 'pareto') {
      const cs = mk({ ...s0, name: W.cum, values: rows.map((x) => x.cum), color: pal[1], vi: 1, points: {}, secondary: true, src: { ...s0.src, labels: null, trendlines: null, errorBars: null } }, { axis: 'y2' });
      cs.noLabels = true;
      D.series.push(cs);
      D.groups.push({ type: 'lineMarkers', axis: 'y2', series: [cs] });
      D.percentAxis = 'y2';
      D.axisFmt = { y2: r.axes.y2.numFmt && r.axes.y2.numFmt !== 'General' ? r.axes.y2.numFmt : '0"%"' };
      D.extraRange = [['y2', 0, 100]];
    }
    return D;
  }
  if (kind === 'boxWhisker') {
    const labels = [];
    for (const c of cats) if (!labels.includes(c)) labels.push(c);
    const grouped = labels.length < cats.length;
    D.cats = grouped ? labels : [''];
    const boxes = [];
    let lo = Infinity, hi = -Infinity;
    series.forEach((s) => {
      const row = D.cats.map((g) => {
        const vals = s.values.filter((v, i) => isFin(v) && (!grouped || cats[i] === g));
        const b = boxStats(vals, r.box.quartile);
        if (b) { lo = Math.min(lo, b.min); hi = Math.max(hi, b.max); }
        return b;
      });
      const bs = mk({ ...s, values: row.map((b) => (b ? b.median : null)), secondary: false });
      bs.boxes = row;
      boxes.push(bs);
    });
    D.series = boxes;
    D.extraRange = isFinite(lo) ? [['y', lo, hi]] : [];
    D.special = (env) => drawBoxes(env, boxes);
    D.noZero = true;
    return D;
  }
  if (kind === 'waterfall') {
    const s0 = series[0];
    if (!s0) return D;
    const steps = waterfallSteps(s0.values, (r.waterfall.totals || []).map((ci) => ctx.catIdx.indexOf(+ci)).filter((i) => i >= 0));
    const ws = mk({ ...s0, secondary: false });
    ws.steps = steps;
    D.series = [ws];
    D.extraRange = steps.flatMap((st) => [['y', st.a, st.b]]);
    D.special = (env) => drawWaterfall(env, ws);
    return D;
  }
  if (kind === 'stock') {
    const style = r.stockStyle;
    const roles = style === 'ohlc' ? ['O', 'H', 'L', 'C'] : style === 'vhlc' ? ['V', 'H', 'L', 'C'] : style === 'vohlc' ? ['V', 'O', 'H', 'L', 'C'] : ['H', 'L', 'C'];
    const by = {};
    roles.forEach((ro, i) => { if (series[i]) by[ro] = series[i]; });
    const hasVol = !!by.V;
    const priceAxis = hasVol ? 'y2' : 'y';
    D.series = series.map((s, i) => mk({ ...s, secondary: hasVol && roles[i] !== 'V' }, { axis: hasVol && roles[i] !== 'V' ? 'y2' : 'y', role: roles[i] }));
    if (hasVol) {
      const vs = D.series.find((s) => s.role === 'V');
      D.groups.push({ type: 'volume', axis: 'y', series: [vs] });
    }
    const priced = D.series.filter((s) => s.role !== 'V');
    D.extraRange = priced.flatMap((s) => s.values.filter(isFin).map((v) => [priceAxis, v, v]));
    D.special = (env) => drawStock(env, D.series, priceAxis);
    D.stock = true;
    return D;
  }
  // regular / combo
  const all = series.map((s) => mk(s, { type: seriesPlotType(r, s) }));
  if (D.xValue) {
    const numeric = cats.length > 0 && cats.every((c) => c !== '' && Number.isFinite(+c));
    for (const s of all) {
      const own = Array.isArray(s.src.xValues) ? ctx.catIdx.map((ci) => s.src.xValues[ci]) : null;
      s.xs = cats.map((c, i) => (own && Number.isFinite(+own[i]) && own[i] !== null && own[i] !== '' ? +own[i] : numeric ? +c : i + 1));
    }
  }
  D.series = all;
  const byKey = new Map();
  for (const s of all) {
    let tp = s.type;
    if (r.kind === 'bubble') tp = 'bubble';
    const stack = /^stacked/.test(tp) ? 'stacked' : /^percent/.test(tp) ? 'percent' : null;
    const key = `${tp}|${s.axis}`;
    if (!byKey.has(key)) byKey.set(key, { type: tp, axis: s.axis, series: [], stack, gap: r.gapWidth, overlap: r.overlap });
    byKey.get(key).series.push(s);
  }
  D.groups = [...byKey.values()];
  D.edges = D.groups.length > 0 && D.groups.every((g) => /area/i.test(g.type));
  if (D.groups.some((g) => g.stack === 'percent')) { D.percentGroups = true; D.axisFmt = { y: r.axes.y.numFmt && r.axes.y.numFmt !== 'General' ? r.axes.y.numFmt : '0"%"', y2: r.axes.y2.numFmt && r.axes.y2.numFmt !== 'General' ? r.axes.y2.numFmt : '0"%"' }; }
  return D;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// bars

function drawBars(env, g, clusterGroups) {
  const { ctx, catA, valB, P, base, body, band, horiz } = env;
  const r = ctx.r;
  const sameAxis = clusterGroups.filter((x) => x.axis === g.axis);
  // clusters: every clustered series of this axis + one slot per stacked group
  const slots = [];
  for (const cg of sameAxis) {
    if (cg.stack) slots.push({ g: cg, s: null });
    else for (const s of cg.series) slots.push({ g: cg, s });
  }
  if (!sameAxis.includes(g)) slots.push(...(g.stack ? [{ g, s: null }] : g.series.map((s) => ({ g, s }))));
  const n = Math.max(1, slots.length);
  const gap = Math.max(0, Math.min(500, +(g.gap ?? r.gapWidth)));
  const ov = n > 1 ? Math.max(-100, Math.min(100, +(g.overlap ?? r.overlap))) / 100 : 0;
  const eff = n - (n - 1) * ov;
  const bw = band / (eff + gap / 100);
  const step = bw * (1 - ov);
  const groupW = bw * eff;
  const slotOf = (s) => slots.findIndex((x) => (x.s ? x.s === s : x.g === g));
  const shape = horiz ? 'barH' : 'bar';
  const lblPos = (s, k) => (ctx.labelsFor(s, k)?.position || 'auto');
  const round = ctx.st.round ? ` rx="${n2(Math.min(3, bw / 6))}"` : '';
  g.series.forEach((s, si) => {
    const slot = Math.max(0, slotOf(s));
    for (let k = 0; k < s.values.length; k++) {
      const v = s.values[k];
      if (!isFin(v)) continue;
      let a0, a1;
      if (g.stack) { const seg = g.stacked[si][k]; if (!seg) continue; a0 = seg.a; a1 = seg.b; } else { a0 = base(g.axis); a1 = v; }
      const b0 = valB(g.axis, clampAx(env, g.axis, a0)), b1 = valB(g.axis, clampAx(env, g.axis, a1));
      // first category at the bottom for bar charts: clusters run upward
      const c0 = horiz ? catA(k) + groupW / 2 - slot * step - bw : catA(k) - groupW / 2 + slot * step;
      const [x, y] = P(c0, Math.min(b0, b1));
      const neg = v < 0 && (s.src.invertIfNegative || s.points[k]?.invert);
      const color = neg ? '#ffffff' : ctx.pointColor(s, k);
      const w = horiz ? Math.abs(b1 - b0) : bw, h = horiz ? bw : Math.abs(b1 - b0);
      body.push(`<rect data-s="${s.vi}" data-c="${k}" x="${n2(x)}" y="${n2(y)}" width="${n2(Math.max(0, w))}" height="${n2(Math.max(0, h))}"${ctx.paint(color, s, { k, shape })}${neg ? ` stroke="${esc(s.color)}" stroke-width="1"` : ''}${round}/>`);
      s._bar ||= [];
      s._bar[k] = { c0, c1: c0 + bw, b0, b1 };
      // label
      const L = ctx.labelText(s, k, v);
      if (L && !s.noLabels) {
        const pos = lblPos(s, k);
        const mid = (b0 + b1) / 2, cm = c0 + bw / 2;
        const outward = horiz ? (v >= 0 ? 1 : -1) : (v >= 0 ? -1 : 1);
        let bb, anchor = 'middle', col = ctx.tc;
        const p = pos === 'auto' ? (g.stack ? 'ctr' : 'outEnd') : pos;
        if (p === 'ctr') { bb = mid; col = insideColor(color); }
        else if (p === 'inEnd') { bb = horiz ? b1 - (v >= 0 ? 1 : -1) * env.ls * 1.2 : b1 + (v >= 0 ? 1 : -1) * env.ls * 0.9; col = insideColor(color); }
        else if (p === 'inBase') { bb = horiz ? b0 + (v >= 0 ? 1 : -1) * env.ls * 1.2 : b0 - (v >= 0 ? 1 : -1) * env.ls * 0.9; col = insideColor(color); }
        else bb = horiz ? b1 + (v >= 0 ? 1 : -1) * 3 : b1 + outward * env.ls * 0.8;
        if (horiz && p === 'outEnd') anchor = v >= 0 ? 'start' : 'end';
        const [lx, ly] = P(cm, bb);
        env.labels.push(labelSvg(ctx, lx, ly, L, { anchor, color: col, key: ctx.labelsFor(s, k)?.legendKey ? color : null }));
      }
    }
  });
}
const clampAx = (env, k, v) => { const sc = env.S[k] || env.S.y; const lo = Math.min(sc.min, sc.max), hi = Math.max(sc.min, sc.max); return Math.min(Math.max(v, lo), hi); };

// ─────────────────────────────────────────────────────────────────────────────────────────────
// lines and areas

function linePoints(env, g, s, si) {
  const pts = [];
  for (let k = 0; k < s.values.length; k++) {
    const v = s.values[k];
    let y;
    if (g.stack) { const seg = g.stacked[si][k]; if (!seg || seg.v == null) { pts.push(null); continue; } y = seg.b; } else { if (!isFin(v)) { pts.push(null); continue; } y = v; }
    pts.push(env.P(env.catA(k), env.valB(g.axis, y)).concat([k, v]));
  }
  return pts;
}

function drawLine(env, g) {
  const { ctx, body, labels } = env;
  const r = ctx.r;
  g.series.forEach((s, si) => {
    const pts = linePoints(env, g, s, si);
    s._pts = pts;
    const ln = s.src.line || {};
    const w = Math.max(0.5, +ln.width || Math.max(1.5, ctx.fs * 0.18));
    const smooth = s.src.smooth ?? r.smooth ?? false;
    const segs = [];
    let cur = [];
    for (const p of pts) { if (p) cur.push(p); else if (cur.length && r.blanks !== 'span') { segs.push(cur); cur = []; } }
    if (cur.length) segs.push(cur);
    const col = ln.color || s.color;
    if (!(ln.none)) for (const sg of segs) body.push(`<path data-s="${s.vi}" d="${smooth ? smoothD(sg) : pathD(sg)}" fill="none" stroke="${esc(col)}" stroke-width="${n2(w)}"${ln.dash ? ` stroke-dasharray="${dashArray(ln.dash, w)}"` : ''} stroke-linejoin="round" stroke-linecap="round"${effFx(ctx, s)}/>`);
    const markers = /Markers$/.test(g.type) || g.type === 'lineMarkers';
    for (const p of pts) {
      if (!p) continue;
      const [x, y, k, v] = p;
      const mk = markerOf(ctx, s, k, markers);
      if (mk) body.push(marker(mk, x, y, ctx.pointColor(s, k), `data-s="${s.vi}" data-c="${k}"`));
      else body.push(`<circle data-s="${s.vi}" data-c="${k}" cx="${n2(x)}" cy="${n2(y)}" r="${n2(w)}" fill="${esc(col)}" fill-opacity="0"/>`);
      const L = !s.noLabels && ctx.labelText(s, k, v);
      if (L) {
        const pos = ctx.labelsFor(s, k)?.position || 'auto';
        const d = ctx.fs * 0.6;
        const [lx, ly, an] = pos === 'b' ? [x, y + d, 'middle'] : pos === 'l' ? [x - d, y, 'end'] : pos === 'r' ? [x + d, y, 'start'] : pos === 'ctr' ? [x, y, 'middle'] : [x, y - d, 'middle'];
        labels.push(labelSvg(ctx, lx, ly, L, { anchor: an }));
      }
    }
  });
}

function drawArea(env, g) {
  const { ctx, body, labels, plot, horiz } = env;
  g.series.forEach((s, si) => {
    const topPts = [], botPts = [];
    for (let k = 0; k < s.values.length; k++) {
      let a, b;
      if (g.stack) { const seg = g.stacked[si][k]; a = seg ? seg.a : 0; b = seg ? seg.b : 0; } else { a = env.base(g.axis); b = isFin(s.values[k]) ? s.values[k] : env.base(g.axis); }
      topPts.push(env.P(env.catA(k), env.valB(g.axis, clampAx(env, g.axis, b))));
      botPts.push(env.P(env.catA(k), env.valB(g.axis, clampAx(env, g.axis, a))));
      const L = ctx.labelText(s, k, s.values[k]);
      if (L) { const [x, y] = topPts[k]; labels.push(labelSvg(ctx, x, y - ctx.fs * 0.5, L)); }
    }
    if (!topPts.length) return;
    if (topPts.length === 1) { topPts.push([topPts[0][0] + 0.01, topPts[0][1]]); botPts.push([botPts[0][0] + 0.01, botPts[0][1]]); }
    const pts = topPts.concat(botPts.slice().reverse());
    const op = g.stack ? 0.92 : 0.72;
    body.push(`<polygon data-s="${s.vi}" points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}"${ctx.paint(s.color, s, { shape: 'area' })} fill-opacity="${op}" stroke-linejoin="round"/>`);
    // category marks for builds by category
    topPts.forEach(([x, y], k) => body.push(`<circle data-s="${s.vi}" data-c="${k}" cx="${n2(x)}" cy="${n2(y)}" r="0.5" fill-opacity="0"/>`));
    s._pts = topPts.map((p, k) => p.concat([k, s.values[k]]));
  });
  void plot; void horiz;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// scatter / bubble

function drawScatter(env, g) {
  const { ctx, body, labels, xPos, valB, plot } = env;
  const r = ctx.r;
  const bubble = g.type === 'bubble';
  let maxSize = 0;
  if (bubble) for (const s of g.series) for (const z of s.sizes) if (isFin(z)) maxSize = Math.max(maxSize, Math.abs(z));
  const maxR = Math.min(plot.w, plot.h) * 0.125 * (r.bubbleScale / 100);
  const style = r.scatterStyle;
  const lines = !bubble && /line|smooth/i.test(style);
  const marks = !bubble && !/^(line|smooth)$/.test(style);
  const smooth = /smooth/i.test(style);
  g.series.forEach((s) => {
    const pts = [];
    for (let k = 0; k < s.values.length; k++) {
      const v = s.values[k], x = s.xs[k];
      if (!isFin(v) || !isFin(x)) { pts.push(null); continue; }
      pts.push([xPos(x), valB(g.axis, v), k, v]);
    }
    s._pts = pts;
    const ln = s.src.line || {};
    const w = Math.max(0.5, +ln.width || Math.max(1.5, ctx.fs * 0.18));
    const ok = pts.filter(Boolean);
    if ((lines || s.src.smooth != null && !bubble && lines) && ok.length > 1) body.push(`<path data-s="${s.vi}" d="${(s.src.smooth ?? smooth) ? smoothD(ok) : pathD(ok)}" fill="none" stroke="${esc(ln.color || s.color)}" stroke-width="${n2(w)}"${ln.dash ? ` stroke-dasharray="${dashArray(ln.dash, w)}"` : ''} stroke-linejoin="round"/>`);
    for (const p of pts) {
      if (!p) continue;
      const [x, y, k, v] = p;
      const color = ctx.pointColor(s, k);
      if (bubble) {
        const z = s.sizes[k];
        if (!isFin(z) || (z < 0 && !r.showNegBubbles)) continue;
        const rad = maxSize > 0 ? maxR * Math.sqrt(Math.abs(z) / maxSize) : maxR * 0.5;
        let fill = ctx.paint(color, s, { k, shape: 'marker' });
        if (r.threeD) {
          const id = `${ctx.idp}-bb${ctx.gid++}`;
          ctx.defs.push(`<radialGradient id="${id}" cx="0.35" cy="0.3" r="0.75"><stop offset="0" stop-color="${esc(shade(color, 0.6))}"/><stop offset="0.6" stop-color="${esc(color)}"/><stop offset="1" stop-color="${esc(shade(color, -0.35))}"/></radialGradient>`);
          fill = ` fill="url(#${id})"`;
        }
        body.push(`<circle data-s="${s.vi}" data-c="${k}" cx="${n2(x)}" cy="${n2(y)}" r="${n2(Math.max(1, rad))}"${z < 0 ? ` fill="none" stroke="${esc(color)}"` : `${fill} fill-opacity="${r.threeD ? 1 : 0.85}" stroke="#ffffff" stroke-width="0.6"`}/>`);
        const L = ctx.labelText(s, k, v, { size: z });
        if (L) labels.push(labelSvg(ctx, x, y, L, { color: insideColor(color) }));
        continue;
      }
      const mk = markerOf(ctx, s, k, marks);
      if (mk) body.push(marker(mk, x, y, color, `data-s="${s.vi}" data-c="${k}"`));
      else body.push(`<circle data-s="${s.vi}" data-c="${k}" cx="${n2(x)}" cy="${n2(y)}" r="1" fill-opacity="0"/>`);
      const L = ctx.labelText(s, k, v, { category: fmtCode(s.xs[k], r.axes.x.numFmt) });
      if (L) labels.push(labelSvg(ctx, x, y - ctx.fs * 0.6, L));
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// markers

export const MARKERS = ['auto', 'none', 'circle', 'square', 'diamond', 'triangle', 'x', 'star', 'dash', 'dot', 'plus'];
function markerOf(ctx, s, k, def) {
  const m = { ...(s.src.marker || {}), ...(s.points[k]?.marker || {}) };
  const sym = m.symbol || (def ? 'auto' : 'none');
  if (sym === 'none') return null;
  return { symbol: sym === 'auto' ? 'circle' : sym, size: Math.max(2, +m.size || Math.max(6, ctx.fs * 0.75)), fill: m.fill, line: m.line };
}
function marker(m, x, y, color, attrs) {
  const r = m.size / 2, f = esc(m.fill || color), sc = esc(m.line || (m.fill ? color : '#ffffff'));
  const sw = ' stroke-width="0.8"';
  switch (m.symbol) {
    case 'square': return `<rect ${attrs} x="${n2(x - r)}" y="${n2(y - r)}" width="${n2(2 * r)}" height="${n2(2 * r)}" fill="${f}" stroke="${sc}"${sw}/>`;
    case 'diamond': return `<polygon ${attrs} points="${n2(x)},${n2(y - r * 1.2)} ${n2(x + r * 1.2)},${n2(y)} ${n2(x)},${n2(y + r * 1.2)} ${n2(x - r * 1.2)},${n2(y)}" fill="${f}" stroke="${sc}"${sw}/>`;
    case 'triangle': return `<polygon ${attrs} points="${n2(x)},${n2(y - r * 1.2)} ${n2(x + r * 1.1)},${n2(y + r * 0.8)} ${n2(x - r * 1.1)},${n2(y + r * 0.8)}" fill="${f}" stroke="${sc}"${sw}/>`;
    case 'x': return `<path ${attrs} d="M${n2(x - r)} ${n2(y - r)}L${n2(x + r)} ${n2(y + r)}M${n2(x + r)} ${n2(y - r)}L${n2(x - r)} ${n2(y + r)}" stroke="${f}" stroke-width="1.6" fill="none"/>`;
    case 'plus': return `<path ${attrs} d="M${n2(x - r)} ${n2(y)}H${n2(x + r)}M${n2(x)} ${n2(y - r)}V${n2(y + r)}" stroke="${f}" stroke-width="1.6" fill="none"/>`;
    case 'star': { const p = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.5 : r * 1.25; p.push(`${n2(x + rr * Math.cos(a))},${n2(y + rr * Math.sin(a))}`); } return `<polygon ${attrs} points="${p.join(' ')}" fill="${f}" stroke="${sc}"${sw}/>`; }
    case 'dash': return `<rect ${attrs} x="${n2(x - r)}" y="${n2(y - r * 0.25)}" width="${n2(2 * r)}" height="${n2(r * 0.5)}" fill="${f}"/>`;
    case 'dot': return `<circle ${attrs} cx="${n2(x)}" cy="${n2(y)}" r="${n2(r * 0.45)}" fill="${f}"/>`;
    default: return `<circle ${attrs} cx="${n2(x)}" cy="${n2(y)}" r="${n2(r)}" fill="${f}" stroke="${sc}"${sw}/>`;
  }
}
const effFx = (ctx, s) => {
  const src = s.src || {};
  if (!src.shadow && !src.glow && !ctx.st.shadow && !ctx.st.glow) return '';
  return effectFilter(ctx, src, {});
};

// ─────────────────────────────────────────────────────────────────────────────────────────────
// lines: drop lines, high-low lines, up/down bars, series lines

function drawLines(env) {
  const { ctx, D, body, P, catA, valB, band, horiz } = env;
  const r = ctx.r;
  const lineGroups = D.groups.filter((g) => /line|area/i.test(g.type));
  const lc = ctx.dark ? '#d9d9d9' : '#595959';
  if (r.dropLines) for (const g of lineGroups) for (const s of g.series) for (const p of s._pts || []) {
    if (!p) continue;
    const [x, y] = p;
    const [bx, by] = P(horiz ? y : x, valB(g.axis, env.base(g.axis)));
    body.push(line(x, y, horiz ? bx : x, horiz ? y : by, lc, 0.8));
  }
  const lineSer = D.groups.filter((g) => /line/i.test(g.type) && !g.stack).flatMap((g) => g.series.map((s) => ({ s, g })));
  if ((r.hiLowLines || r.upDownBars) && lineSer.length >= 2) {
    for (let k = 0; k < env.nC; k++) {
      const vals = lineSer.map(({ s }) => s.values[k]).filter(isFin);
      if (vals.length < 2) continue;
      const ax = lineSer[0].g.axis;
      const a = catA(k);
      if (r.hiLowLines) { const [x1, y1] = P(a, valB(ax, Math.max(...vals))), [x2, y2] = P(a, valB(ax, Math.min(...vals))); body.push(line(x1, y1, x2, y2, lc, 1, ` data-c="${k}"`)); }
      if (r.upDownBars) {
        const first = lineSer[0].s.values[k], last = lineSer[lineSer.length - 1].s.values[k];
        if (!isFin(first) || !isFin(last)) continue;
        const up = last >= first;
        const bw = band * 0.35;
        const b0 = valB(ax, first), b1 = valB(ax, last);
        const [x, y] = P(a - bw / 2, Math.min(b0, b1));
        body.push(`<rect data-c="${k}" x="${n2(x)}" y="${n2(y)}" width="${n2(horiz ? Math.abs(b1 - b0) : bw)}" height="${n2(horiz ? bw : Math.max(0.5, Math.abs(b1 - b0)))}" fill="${up ? (ctx.dark ? '#d9d9d9' : '#ffffff') : (ctx.dark ? '#7f7f7f' : '#404040')}" stroke="${lc}" stroke-width="0.8"/>`);
      }
    }
  }
  if (r.seriesLines) {
    for (const g of D.groups.filter((x) => x.stack && /column|bar/i.test(x.type))) for (const s of g.series) {
      const bars = s._bar || [];
      for (let k = 0; k + 1 < bars.length; k++) {
        const a = bars[k], b = bars[k + 1];
        if (!a || !b) continue;
        const [x1, y1] = P(horiz ? a.c0 : a.c1, a.b1), [x2, y2] = P(horiz ? b.c1 : b.c0, b.b1);
        body.push(line(x1, y1, x2, y2, lc, 0.8));
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// error bars and trendlines

function drawErrorBars(env) {
  const { ctx, D, body, P, horiz } = env;
  for (const s of D.series) {
    const eb = s.src.errorBars;
    if (!eb || !eb.type || eb.type === 'none') continue;
    const am = errorAmounts(s.values, eb);
    const col = eb.color || (ctx.dark ? '#e5e5e5' : '#404040');
    const cap = eb.endCap === false ? 0 : Math.max(3, ctx.fs * 0.35);
    for (let k = 0; k < s.values.length; k++) {
      const a = am[k];
      if (!a) continue;
      // anchor: bar end / line point / scatter point
      let cA;
      if (s._bar?.[k]) cA = (s._bar[k].c0 + s._bar[k].c1) / 2;
      else if (s._pts?.[k]) cA = horiz ? s._pts[k][1] : s._pts[k][0];
      else cA = env.catA(k);
      let center = a.center;
      const g = D.groups.find((x) => x.series.includes(s));
      if (g?.stack && eb.type !== 'stdDev') { const si = g.series.indexOf(s); center = g.stacked[si][k]?.b ?? center; }
      const hi = eb.dir === 'minus' ? center : center + a.plus, lo = eb.dir === 'plus' ? center : center - a.minus;
      const bh = env.valB(s.axis, hi), bl = env.valB(s.axis, lo);
      const [x1, y1] = P(cA, bh), [x2, y2] = P(cA, bl);
      let d = `M${n2(x1)} ${n2(y1)}L${n2(x2)} ${n2(y2)}`;
      if (cap) {
        if (eb.dir !== 'minus') { const [p, q] = [P(cA - cap, bh), P(cA + cap, bh)]; d += `M${n2(p[0])} ${n2(p[1])}L${n2(q[0])} ${n2(q[1])}`; }
        if (eb.dir !== 'plus') { const [p, q] = [P(cA - cap, bl), P(cA + cap, bl)]; d += `M${n2(p[0])} ${n2(p[1])}L${n2(q[0])} ${n2(q[1])}`; }
      }
      body.push(`<path data-s="${s.vi}" data-c="${k}" class="errbar" d="${d}" stroke="${esc(col)}" stroke-width="${n2(+eb.width || 1)}" fill="none"/>`);
    }
  }
}

function drawTrendlines(env) {
  const { ctx, D, body, over, P, catA, valB, xPos, S, plot } = env;
  for (const s of D.series) {
    const tls = s.src.trendlines;
    if (!Array.isArray(tls) || !tls.length) continue;
    const isX = D.xValue;
    const xs = isX ? s.xs : s.values.map((_, k) => k + 1);
    tls.forEach((tl, ti) => {
      const fit = fitTrend(xs, s.values, tl);
      if (!fit) return;
      const col = tl.color || s.color;
      const toPx = (x, y) => {
        const a = isX ? xPos(x) : catAt(env, x - 1);
        return P(a, valB(s.axis, y));
      };
      let pts;
      if (fit.points) pts = fit.points.map(([x, y]) => toPx(x, y));
      else {
        const fx = xs.filter(isFin);
        const x0 = Math.min(...fx) - (+tl.backward || 0), x1 = Math.max(...fx) + (+tl.forward || 0);
        pts = [];
        const N = 60;
        for (let i = 0; i <= N; i++) { const x = x0 + ((x1 - x0) * i) / N; const y = fit.f(x); if (Number.isFinite(y)) pts.push(toPx(x, y)); }
      }
      if (pts.length < 2) return;
      body.push(`<path data-s="${s.vi}" class="trendline" d="${pathD(pts)}" fill="none" stroke="${esc(col)}" stroke-width="${n2(+tl.width || 1.5)}" stroke-dasharray="${tl.dash === 'solid' ? '' : '5 3'}"/>`);
      const lab = [];
      if (tl.showEq && fit.eq) lab.push(fit.eq);
      if (tl.showR2 && fit.r2 != null) lab.push(`R² = ${(+fit.r2).toFixed(4)}`);
      if (lab.length) {
        const [lx, ly] = pts[pts.length - 1];
        const fsz = ctx.fs * 0.75;
        const y0 = Math.max(plot.y + fsz, Math.min(plot.y + plot.h - fsz * lab.length, ly - fsz * lab.length - 4)) + ti * fsz * 2.3;
        lab.forEach((t, i) => over.push(text(Math.min(lx, plot.x + plot.w - 2), y0 + i * fsz * 1.15, t, { size: fsz, color: col, anchor: 'end', extra: ' class="trend-label"' })));
      }
    });
  }
  void catA; void S;
}
function catAt(env, f) {   // fractional category index → coordinate
  const i0 = Math.floor(f), t = f - i0;
  if (env.nC <= 1) return env.catA(0) + t * env.band;
  const a = env.catA(Math.max(0, Math.min(env.nC - 1, i0)));
  const step = env.catA(1) - env.catA(0);
  return a + (i0 < 0 ? i0 * step : i0 > env.nC - 1 ? (i0 - (env.nC - 1)) * step : 0) + t * step;
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// box & whisker, waterfall, stock

function drawBoxes(env, boxes) {
  const { ctx, body, labels, catA, valB, band, P } = env;
  const r = ctx.r;
  const n = Math.max(1, boxes.length);
  const gap = r.gapWidth;
  const bw = band / (n + gap / 100);
  const lc = ctx.dark ? '#e5e5e5' : '#404040';
  boxes.forEach((s, si) => {
    const means = [];
    s.boxes.forEach((b, k) => {
      if (!b) { means.push(null); return; }
      const c0 = catA(k) - (bw * n) / 2 + si * bw + bw * 0.08, w = bw * 0.84, cm = c0 + w / 2;
      const color = ctx.pointColor(s, k);
      const q1 = valB('y', b.q1), q3 = valB('y', b.q3), md = valB('y', b.median), lo = valB('y', b.lo), hi = valB('y', b.hi);
      const g = [];
      g.push(`<path d="M${n2(cm)} ${n2(hi)}V${n2(q3)}M${n2(cm)} ${n2(q1)}V${n2(lo)}M${n2(cm - w / 4)} ${n2(hi)}H${n2(cm + w / 4)}M${n2(cm - w / 4)} ${n2(lo)}H${n2(cm + w / 4)}" stroke="${lc}" stroke-width="1" fill="none"/>`);
      g.push(`<rect x="${n2(c0)}" y="${n2(Math.min(q1, q3))}" width="${n2(w)}" height="${n2(Math.abs(q3 - q1))}"${ctx.paint(color, s, { k })}/>`);
      g.push(line(c0, md, c0 + w, md, lc, 1.5));
      if (r.box.mean) { const m = valB('y', b.mean), d = Math.max(2.5, ctx.fs * 0.28); g.push(`<path d="M${n2(cm - d)} ${n2(m - d)}L${n2(cm + d)} ${n2(m + d)}M${n2(cm + d)} ${n2(m - d)}L${n2(cm - d)} ${n2(m + d)}" stroke="${lc}" stroke-width="1.2"/>`); }
      if (r.box.outliers) for (const o of b.outliers) g.push(`<circle cx="${n2(cm)}" cy="${n2(valB('y', o))}" r="${n2(Math.max(2, ctx.fs * 0.2))}" fill="none" stroke="${esc(color)}"/>`);
      if (r.box.inner) for (const v of b.points) if (!b.outliers.includes(v)) g.push(`<circle cx="${n2(cm + ((v * 7919) % 5 - 2) * w * 0.06)}" cy="${n2(valB('y', v))}" r="${n2(Math.max(1.5, ctx.fs * 0.15))}" fill="${esc(color)}" fill-opacity="0.6"/>`);
      body.push(`<g data-s="${si}" data-c="${k}">${g.join('')}</g>`);
      means.push([cm, valB('y', b.mean)]);
      const L = ctx.labelText(s, k, b.median);
      if (L) labels.push(labelSvg(ctx, c0 + w + 2, md, L, { anchor: 'start' }));
    });
    if (r.box.meanLine) { const ok = means.filter(Boolean); if (ok.length > 1) body.push(`<path data-s="${si}" d="${pathD(ok)}" stroke="${esc(s.color)}" stroke-width="1.5" fill="none"/>`); }
  });
  void P;
}

function drawWaterfall(env, s) {
  const { ctx, body, labels, catA, valB, band, P } = env;
  const r = ctx.r;
  const gap = r.gapWidth;
  const bw = band / (1 + gap / 100);
  const pal = ctx.pal;
  const lc = ctx.dark ? '#bfbfbf' : '#7f7f7f';
  s.steps.forEach((st, k) => {
    const color = s.points[k]?.color || (st.kind === 'inc' ? pal[0] : st.kind === 'dec' ? pal[1] : pal[2]);
    const b0 = valB('y', st.a), b1 = valB('y', st.b);
    const c0 = catA(k) - bw / 2;
    body.push(`<rect data-s="0" data-c="${k}" x="${n2(c0)}" y="${n2(Math.min(b0, b1))}" width="${n2(bw)}" height="${n2(Math.max(0.5, Math.abs(b1 - b0)))}"${ctx.paint(color, s, { k })}/>`);
    if (r.waterfall.connectors !== false && k + 1 < s.steps.length) {
      const nx = s.steps[k + 1];
      const lvl = nx.kind === 'total' ? st.b : nx.a;
      body.push(line(c0 + bw, valB('y', lvl), catA(k + 1) - bw / 2, valB('y', lvl), lc, 0.8, ' stroke-dasharray="2 2"'));
    }
    const L = ctx.labelText(s, k, st.v);
    if (L) labels.push(labelSvg(ctx, catA(k), Math.min(b0, b1) - ctx.fs * 0.5, L));
  });
  void P;
}

function drawStock(env, series, axis) {
  const { ctx, body, catA, valB, band, nC } = env;
  const r = ctx.r;
  const by = Object.fromEntries(series.map((s) => [s.role, s]));
  const lc = ctx.dark ? '#e5e5e5' : '#404040';
  const tick = Math.max(3, band * 0.18);
  for (let k = 0; k < nC; k++) {
    const H = by.H?.values[k], L = by.L?.values[k], C = by.C?.values[k], O = by.O?.values[k];
    const a = catA(k);
    if (isFin(H) && isFin(L)) body.push(`<line data-c="${k}" x1="${n2(a)}" y1="${n2(valB(axis, H))}" x2="${n2(a)}" y2="${n2(valB(axis, L))}" stroke="${lc}" stroke-width="1.2"/>`);
    if (isFin(O) && isFin(C) && (r.upDownBars !== false)) {
      const up = C >= O;
      const y0 = valB(axis, O), y1 = valB(axis, C);
      body.push(`<rect data-c="${k}" data-s="${by.O.vi}" x="${n2(a - band * 0.18)}" y="${n2(Math.min(y0, y1))}" width="${n2(band * 0.36)}" height="${n2(Math.max(1, Math.abs(y1 - y0)))}" fill="${up ? '#ffffff' : lc}" stroke="${lc}" stroke-width="1"/>`);
    } else {
      if (isFin(O)) body.push(`<line data-c="${k}" data-s="${by.O.vi}" x1="${n2(a - tick)}" y1="${n2(valB(axis, O))}" x2="${n2(a)}" y2="${n2(valB(axis, O))}" stroke="${lc}" stroke-width="1.5"/>`);
      if (isFin(C)) body.push(`<line data-c="${k}" data-s="${by.C.vi}" x1="${n2(a)}" y1="${n2(valB(axis, C))}" x2="${n2(a + tick)}" y2="${n2(valB(axis, C))}" stroke="${lc}" stroke-width="1.5"/>`);
    }
    for (const ro of ['H', 'L', 'C', 'O']) {
      const s = by[ro];
      if (!s) continue;
      const v = s.values[k];
      const mk = s.src.marker?.symbol && s.src.marker.symbol !== 'none' ? markerOf(ctx, s, k, true) : null;
      if (mk && isFin(v)) body.push(marker(mk, a, valB(axis, v), s.color, `data-s="${s.vi}" data-c="${k}"`));
      else if (isFin(v)) body.push(`<circle data-s="${s.vi}" data-c="${k}" cx="${n2(a)}" cy="${n2(valB(axis, v))}" r="0.6" fill-opacity="0"/>`);   // build marks
      const lab = isFin(v) && ctx.labelText(s, k, v);
      if (lab) env.labels.push(labelSvg(ctx, a + tick + 2, valB(axis, v), lab, { anchor: 'start' }));
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// axes

function drawAxes(env, { rotate, hasY2, yFmt, dtH, dtLabelW }) {
  const { ctx, D, S, plot, horiz, catA, valB, xPos, nC, ls } = env;
  const { r, fs, tc } = ctx;
  const ax = r.axes;
  const out = [];
  const axCol = ctx.dark ? '#bfbfbf' : tc;
  const tickLen = fs * 0.35;
  const tickMark = (kind, x, y, dir) => {   // dir: [dx, dy] outward
    if (!kind || kind === 'none') return '';
    const a = kind === 'in' ? -1 : 1, c = kind === 'cross' ? 1 : 0;
    return line(x - dir[0] * tickLen * c, y - dir[1] * tickLen * c, x + dir[0] * tickLen * a, y + dir[1] * tickLen * a, axCol, 0.8, ' stroke-opacity="0.7"');
  };
  // where the value axis sits along the category direction
  const valAxisAt = () => {
    const c = ax.y.crosses;
    if (D.xValue) {
      const sc = S.x;
      const v = c === 'max' ? sc.max : c === 'min' ? sc.min : c != null && c !== 'auto' && c !== '' && Number.isFinite(+c) ? +c : Math.min(Math.max(0, sc.min), sc.max);
      return xPos(v);
    }
    const atMax = c === 'max';
    const first = horiz ? plot.y + plot.h : plot.x, last = horiz ? plot.y : plot.x + plot.w;
    if (Number.isFinite(+c) && c !== '' && c != null && c !== 'auto') return catA(Math.max(0, Math.min(nC - 1, +c - 1))) - (horiz ? -env.band / 2 : env.band / 2);
    const rev = !!ax.x.reverse;
    return (atMax !== rev) ? last : first;
  };
  const crossB = valB('y', env.base('y'));   // category axis line position (value direction)

  // value axis (y) labels
  const yLabelsAt = (k) => {
    const pos = ax[k].labelPos;
    if (k === 'y2') return horiz ? plot.y : plot.x + plot.w;
    if (pos === 'low') return horiz ? plot.y + plot.h : plot.x;
    if (pos === 'high') return horiz ? plot.y : plot.x + plot.w;
    return valAxisAt();
  };
  for (const k of ['y', 'y2']) {
    if (!S[k] || ax[k].show === false) continue;
    if (k === 'y2' && !hasY2) continue;
    const sc = S[k], dec = decOf(sc);
    const at = yLabelsAt(k);
    const side = k === 'y2' ? 1 : (ax[k].labelPos === 'high' ? 1 : -1);
    const g = [];
    if (ctx.st.axisLine || ax[k].line?.color) g.push(horiz ? line(plot.x, at, plot.x + plot.w, at, ax[k].line?.color || axCol, 0.8) : line(at, plot.y, at, plot.y + plot.h, ax[k].line?.color || axCol, 0.8));
    for (const t of sc.ticks) {
      const b = valB(k, t);
      g.push(horiz ? tickMark(ax[k].majorTick, b, at, [0, -side]) : tickMark(ax[k].majorTick, at, b, [side, 0]));
      if (ax[k].labelPos === 'none') continue;
      const s = yFmt(k, t, dec);
      if (horiz) g.push(text(b, at + (side < 0 ? ls * 1.25 : -ls * 0.5), s, { size: ls, color: tc, anchor: 'middle' }));
      else g.push(text(at + side * fs * 0.4, b, s, { size: ls, color: tc, anchor: side < 0 ? 'end' : 'start', baseline: 'central' }));
    }
    if (ax[k].minorTick && ax[k].minorTick !== 'none') for (const t of sc.minorTicks) { const b = valB(k, t); g.push(horiz ? tickMark(ax[k].minorTick, b, at, [0, -side * 0.5]) : tickMark(ax[k].minorTick, at, b, [side * 0.5, 0])); }
    if (ax[k].title) {
      const tsz = fs * 0.95;
      if (horiz) g.push(text(plot.x + plot.w / 2, k === 'y2' ? plot.y - ls * 1.9 : plot.y + plot.h + ls * 1.7 + tsz, ax[k].title, { size: tsz, color: tc, anchor: 'middle', weight: 'bold' }));
      else {
        const tw = Math.max(...sc.ticks.map((t) => textW(yFmt(k, t, dec), ls)));
        const tx = k === 'y2' ? plot.x + plot.w + fs * 0.6 + tw + tsz : Math.min(at, plot.x) - fs * 0.6 - tw - tsz * 0.4;
        g.push(`<text x="${n2(tx)}" y="${n2(plot.y + plot.h / 2)}" font-size="${n2(tsz)}" fill="${esc(tc)}" text-anchor="middle" font-weight="bold" transform="rotate(${k === 'y2' ? 90 : -90} ${n2(tx)} ${n2(plot.y + plot.h / 2)})">${esc(ax[k].title)}</text>`);
      }
    }
    out.push(`<g data-part="axis-${k}">${g.join('')}</g>`);
  }

  // category axis (or horizontal value axis for scatter / bubble)
  if (ax.x.show !== false) {
    const g = [];
    if (D.xValue) {
      const sc = S.x, dec = decOf(sc);
      const yAt = ax.x.labelPos === 'high' ? plot.y : ax.x.labelPos === 'low' ? plot.y + plot.h : crossB;
      g.push(line(plot.x, crossB, plot.x + plot.w, crossB, axCol, 1, ' stroke-opacity="0.6"'));
      for (const t of sc.ticks) {
        const x = xPos(t);
        g.push(tickMark(ax.x.majorTick, x, crossB, [0, 1]));
        if (ax.x.labelPos !== 'none') g.push(text(x, (ax.x.labelPos === 'high' ? yAt - ls * 0.5 : Math.max(yAt, Math.min(plot.y + plot.h, yAt)) + ls * 1.25), fmtCode(t, ax.x.numFmt, dec), { size: ls, color: tc, anchor: 'middle' }));
      }
      // vertical value axis line at the crossing
      const vx = valAxisAt();
      g.push(line(vx, plot.y, vx, plot.y + plot.h, axCol, 1, ' stroke-opacity="0.6"'));
    } else {
      // axis line where it crosses the value axis
      if (horiz) g.push(line(crossB, plot.y, crossB, plot.y + plot.h, axCol, 1, ' stroke-opacity="0.6"'));
      else g.push(line(plot.x, crossB, plot.x + plot.w, crossB, axCol, 1, ' stroke-opacity="0.6"'));
      const lp = ax.x.labelPos;
      const at = lp === 'low' ? (horiz ? plot.x : plot.y + plot.h) : lp === 'high' ? (horiz ? plot.x + plot.w : plot.y) : horiz ? Math.min(crossB, plot.x + plot.w) : Math.max(crossB, plot.y);
      const labAt = lp === 'nextTo' && !horiz ? Math.max(at, plot.y + plot.h) : lp === 'nextTo' && horiz ? Math.min(at, plot.x) : at;
      for (let i = 0; i <= nC; i++) {
        const a = horiz ? plot.y + plot.h - (i / nC) * plot.h : plot.x + (i / nC) * plot.w;
        if (!D.edges) g.push(horiz ? tickMark(ax.x.majorTick, crossB, a, [-1, 0]) : tickMark(ax.x.majorTick, a, crossB, [0, 1]));
      }
      if (lp !== 'none' && !dtH) {
        const maxLbl = horiz ? Math.max(1, Math.floor(plot.h / (ls * 1.3))) : rotate ? Math.max(1, Math.floor(plot.w / (ls * 1.3))) : Math.max(1, Math.floor(plot.w / (Math.max(...D.cats.map((s) => textW(s, ls)), ls) + ls)));
        const every = Math.max(1, Number(ax.x.labelInterval) > 0 ? +ax.x.labelInterval : Math.ceil(nC / maxLbl));
        for (let i = 0; i < nC; i += every) {
          const a = catA(i);
          const s = fmtCatLabel(D.cats[i], ax.x.numFmt);
          if (horiz) g.push(text(labAt - fs * 0.4, a, clip(s, plot.x - ctx.plot.x - fs * 0.6 + (lp === 'nextTo' ? 0 : 0), ls), { size: ls, color: tc, anchor: 'end', baseline: 'central' }));
          else if (rotate) g.push(`<text x="${n2(a)}" y="${n2(labAt + ls)}" font-size="${n2(ls)}" fill="${esc(tc)}" text-anchor="end" transform="rotate(-45 ${n2(a)} ${n2(labAt + ls)})">${esc(clip(s, (ctx.plot.y + ctx.plot.h - labAt) * 1.3, ls))}</text>`);
          else g.push(text(a, labAt + ls * 1.25, clip(s, env.band * every - 2, ls), { size: ls, color: tc, anchor: 'middle' }));
        }
      }
    }
    if (ax.x.title) {
      const tsz = fs * 0.95;
      if (horiz) { const tx = ctx.plot.x + tsz * 0.8; g.push(`<text x="${n2(tx)}" y="${n2(plot.y + plot.h / 2)}" font-size="${n2(tsz)}" fill="${esc(tc)}" text-anchor="middle" font-weight="bold" transform="rotate(-90 ${n2(tx)} ${n2(plot.y + plot.h / 2)})">${esc(ax.x.title)}</text>`); }
      else g.push(text(plot.x + plot.w / 2, ctx.plot.y + ctx.plot.h - tsz * 0.3, ax.x.title, { size: tsz, color: tc, anchor: 'middle', weight: 'bold' }));
    }
    out.push(`<g data-part="axis-x">${g.join('')}</g>`);
  }
  if (dtH) {
    const bands = [];
    for (let i = 0; i < nC; i++) { const a = catA(i); bands.push({ x0: a - env.band / 2, x1: a + env.band / 2 }); }
    drawDataTable(ctx, plot.x - dtLabelW, plot.y + plot.h + (ax.x.title ? 0 : 0), dtLabelW, bands);
  }
  ctx.parts.push(...out);
}
function fmtCatLabel(s, code) {
  if (code && code !== 'General' && s !== '' && Number.isFinite(+s)) return fmtCode(+s, code);
  return s;
}
