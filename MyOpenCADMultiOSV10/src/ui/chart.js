// Charts as standalone SVG text (no DOM, no chart library): line, scatter, bar, histogram, step and area series
// on one pair of axes, with linear or logarithmic scales, limits, grid, legend, title and axis labels. The Plot
// workbench draws its chart objects with it (tab, PNG/SVG export, print); tests read the SVG.
//
//   chartSvg({ title, xLabel, yLabel, width, height, grid, legend, legendPosition, background, foreground,
//              x: { min, max, log }, y: { min, max, log },
//              series: [{ name, kind, x: [], y: [], color, lineStyle, lineWidth, marker, markerSize, labels }] })

/** Series colours in a fixed order (never cycled past the end: more series reuse the last ones with a dash). */
export const SERIES_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const SERIES_KINDS = ['line', 'scatter', 'bar', 'histogram', 'step', 'area'];
export const LINE_STYLES = ['solid', 'dashed', 'dotted', 'none'];
export const MARKERS = ['none', 'circle', 'square', 'triangle', 'diamond', 'cross', 'plus'];
export const LEGEND_POSITIONS = ['topRight', 'topLeft', 'bottomRight', 'bottomLeft', 'below'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f2 = (v) => (Math.round(v * 100) / 100).toString();
/** A tick value as short text (exponent form for very large or small numbers). */
export function formatTick(x) {
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1e6 || a < 1e-3) return x.toExponential(1).replace('e+', 'e');
  return String(Number(x.toPrecision(6)));
}

/** Round tick values covering [lo, hi] (about `count` of them; steps 1, 2, 2.5, 5 × 10ⁿ). */
export function niceTicks(lo, hi, count = 6) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  if (!(hi > lo)) { const d = Math.abs(lo) || 1; lo -= d / 2; hi += d / 2; }
  const raw = (hi - lo) / Math.max(1, count); const mag = 10 ** Math.floor(Math.log10(raw)); const r = raw / mag;
  const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
  const start = Math.floor(lo / step + 1e-9) * step; const end = Math.ceil(hi / step - 1e-9) * step;
  const out = [];
  for (let v = start; v <= end + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** Decade ticks of a log axis covering [lo, hi] (both > 0): powers of ten, from the decade below lo to above hi. */
export function logTicks(lo, hi) {
  const a = Math.floor(Math.log10(lo) + 1e-9); const b = Math.max(a + 1, Math.ceil(Math.log10(hi) - 1e-9));
  const out = [];
  for (let e = a; e <= b; e++) out.push(Number((10 ** e).toPrecision(12)));
  return out;
}

/** Bins of a histogram: `bins` equal bins over the values' range → { edges (bins + 1), counts (bins) }. */
export function histogram(values, bins = 10, range = null) {
  const v = values.filter(Number.isFinite);
  const n = Math.max(1, Math.round(bins));
  let lo = range?.[0] ?? Math.min(...v); let hi = range?.[1] ?? Math.max(...v);
  if (!v.length) { lo = 0; hi = 1; }
  if (!(hi > lo)) { lo -= 0.5; hi += 0.5; }
  const w = (hi - lo) / n;
  const edges = Array.from({ length: n + 1 }, (_, i) => Number((lo + i * w).toPrecision(12)));
  const counts = new Array(n).fill(0);
  for (const x of v) { if (x < lo || x > hi) continue; counts[Math.min(n - 1, Math.floor((x - lo) / w))]++; }
  return { edges, counts };
}

/** The x and y ranges and ticks of a chart (auto from the data where min / max are not given). */
export function chartScales(spec) {
  const series = (spec.series ?? []).filter((s) => s.visible !== false);
  const axis = (key) => {
    const opts = spec[key] ?? {};
    const log = Boolean(opts.log);
    let lo = Infinity; let hi = -Infinity;
    for (const s of series) {
      const list = key === 'x' ? s.x : s.y;
      for (const val of list ?? []) { if (!Number.isFinite(val) || (log && val <= 0)) continue; lo = Math.min(lo, val); hi = Math.max(hi, val); }
      // Bars and histograms stand on zero.
      if (key === 'y' && (s.kind === 'bar' || s.kind === 'histogram' || s.kind === 'area') && !log) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      if (key === 'x' && s.kind === 'bar' && s.x?.length) {
        const xs = s.x.filter(Number.isFinite).sort((a, b) => a - b);
        const gap = xs.length > 1 ? Math.min(...xs.slice(1).map((x, i) => x - xs[i]).filter((d) => d > 0), Infinity) : 1;
        const half = (Number.isFinite(gap) ? gap : 1) / 2;
        lo = Math.min(lo, xs[0] - half); hi = Math.max(hi, xs.at(-1) + half);
      }
    }
    if (!Number.isFinite(lo)) { lo = log ? 1 : 0; hi = log ? 10 : 1; }
    const fixedLo = Number.isFinite(opts.min) && (!log || opts.min > 0); const fixedHi = Number.isFinite(opts.max) && (!log || opts.max > 0);
    if (fixedLo) lo = opts.min;
    if (fixedHi) hi = opts.max;
    if (log) {
      const ticks = logTicks(lo, hi);
      return { log, ticks, min: fixedLo ? lo : ticks[0], max: fixedHi ? hi : ticks.at(-1) };
    }
    const ticks = niceTicks(lo, hi);
    const min = fixedLo ? lo : ticks[0]; const max = fixedHi ? hi : ticks.at(-1);
    return { log, ticks: ticks.filter((t) => t >= min - 1e-9 * Math.abs(max - min) && t <= max + 1e-9 * Math.abs(max - min)), min, max: max > min ? max : min + 1 };
  };
  return { x: axis('x'), y: axis('y') };
}

let clipSeq = 0;
const DASH = { solid: '', dashed: '7 4', dotted: '2 3' };

function markerPath(kind, x, y, r) {
  switch (kind) {
    case 'circle': return `M${f2(x - r)} ${f2(y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`;
    case 'square': return `M${f2(x - r)} ${f2(y - r)}h${f2(2 * r)}v${f2(2 * r)}h${f2(-2 * r)}Z`;
    case 'triangle': return `M${f2(x)} ${f2(y - r * 1.15)}L${f2(x + r)} ${f2(y + r * 0.85)}L${f2(x - r)} ${f2(y + r * 0.85)}Z`;
    case 'diamond': return `M${f2(x)} ${f2(y - r * 1.2)}L${f2(x + r)} ${f2(y)}L${f2(x)} ${f2(y + r * 1.2)}L${f2(x - r)} ${f2(y)}Z`;
    case 'cross': return `M${f2(x - r)} ${f2(y - r)}L${f2(x + r)} ${f2(y + r)}M${f2(x + r)} ${f2(y - r)}L${f2(x - r)} ${f2(y + r)}`;
    case 'plus': return `M${f2(x - r)} ${f2(y)}H${f2(x + r)}M${f2(x)} ${f2(y - r)}V${f2(y + r)}`;
    default: return '';
  }
}

/** The chart as SVG text. */
export function chartSvg(spec = {}) {
  const W = Math.max(120, Number(spec.width) || 640); const H = Math.max(90, Number(spec.height) || 400);
  const fg = spec.foreground ?? '#191919'; const muted = spec.muted ?? '#666666';
  const series = (spec.series ?? []).filter((s) => s.visible !== false);
  const sc = chartScales(spec);
  const clip = `plot-clip-${++clipSeq}`;
  const legendBelow = spec.legend !== false && series.length > 0 && spec.legendPosition === 'below';
  const m = { l: 64 + (spec.yLabel ? 16 : 0), r: 18, t: spec.title ? 40 : 16, b: 34 + (spec.xLabel ? 18 : 0) + (legendBelow ? 24 : 0) };
  const pw = Math.max(10, W - m.l - m.r); const ph = Math.max(10, H - m.t - m.b);
  const tx = (v, a) => (a.log ? Math.log10(v) : v);
  const X = (v) => m.l + ((tx(v, sc.x) - tx(sc.x.min, sc.x)) / ((tx(sc.x.max, sc.x) - tx(sc.x.min, sc.x)) || 1)) * pw;
  const Y = (v) => m.t + ph - ((tx(v, sc.y) - tx(sc.y.min, sc.y)) / ((tx(sc.y.max, sc.y) - tx(sc.y.min, sc.y)) || 1)) * ph;
  const ok = (x, y) => Number.isFinite(x) && Number.isFinite(y) && (!sc.x.log || x > 0) && (!sc.y.log || y > 0);
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" class="plot-chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Roboto, sans-serif" font-size="12">`];
  if (spec.background) o.push(`<rect class="plot-bg" x="0" y="0" width="${W}" height="${H}" fill="${esc(spec.background)}"/>`);
  if (spec.title) o.push(`<text class="plot-title" x="${f2(m.l + pw / 2)}" y="24" text-anchor="middle" font-size="15" font-weight="600" fill="${fg}">${esc(spec.title)}</text>`);
  o.push(`<defs><clipPath id="${clip}"><rect x="${m.l}" y="${m.t}" width="${f2(pw)}" height="${f2(ph)}"/></clipPath></defs>`);
  // Grid (recessive) and ticks.
  const inX = (v) => v >= sc.x.min - 1e-12 && v <= sc.x.max * (1 + 1e-12) + 1e-12;
  const inY = (v) => v >= sc.y.min - 1e-12 && v <= sc.y.max * (1 + 1e-12) + 1e-12;
  const xTicks = sc.x.ticks.filter(inX); const yTicks = sc.y.ticks.filter(inY);
  const labelsOf = series.find((s) => s.labels?.length && s.kind === 'bar')?.labels ?? null;
  if (spec.grid !== false) {
    const g = [];
    for (const v of xTicks) g.push(`M${f2(X(v))} ${m.t}V${f2(m.t + ph)}`);
    for (const v of yTicks) g.push(`M${m.l} ${f2(Y(v))}H${f2(m.l + pw)}`);
    // Minor lines between decades on log axes.
    if (sc.y.log) for (const d of yTicks) for (let k = 2; k < 10; k++) { const v = d * k; if (inY(v)) g.push(`M${m.l} ${f2(Y(v))}H${f2(m.l + pw)}`); }
    if (sc.x.log) for (const d of xTicks) for (let k = 2; k < 10; k++) { const v = d * k; if (inX(v)) g.push(`M${f2(X(v))} ${m.t}V${f2(m.t + ph)}`); }
    o.push(`<path class="plot-grid" d="${g.join('')}" fill="none" stroke="${muted}" stroke-opacity="0.22" stroke-width="1"/>`);
  }
  for (const v of xTicks) {
    const text = labelsOf && Number.isInteger(v) && labelsOf[v] != null ? labelsOf[v] : formatTick(v);
    o.push(`<text class="tick-x" x="${f2(X(v))}" y="${f2(m.t + ph + 16)}" text-anchor="middle" fill="${muted}">${esc(text)}</text>`);
  }
  for (const v of yTicks) o.push(`<text class="tick-y" x="${m.l - 6}" y="${f2(Y(v) + 4)}" text-anchor="end" fill="${muted}">${esc(formatTick(v))}</text>`);
  o.push(`<path class="plot-axes" d="M${m.l} ${m.t}V${f2(m.t + ph)}H${f2(m.l + pw)}" fill="none" stroke="${muted}" stroke-width="1"/>`);
  if (spec.xLabel) o.push(`<text class="plot-xlabel" x="${f2(m.l + pw / 2)}" y="${f2(m.t + ph + 36)}" text-anchor="middle" fill="${fg}">${esc(spec.xLabel)}</text>`);
  if (spec.yLabel) o.push(`<text class="plot-ylabel" x="16" y="${f2(m.t + ph / 2)}" text-anchor="middle" fill="${fg}" transform="rotate(-90 16 ${f2(m.t + ph / 2)})">${esc(spec.yLabel)}</text>`);
  // Series.
  const bars = series.filter((s) => s.kind === 'bar');
  const colorOf = (s, k) => s.color || SERIES_COLORS[Math.min(k, SERIES_COLORS.length - 1)];
  o.push(`<g clip-path="url(#${clip})">`);
  series.forEach((s, k) => {
    const color = colorOf(s, k);
    const width = Number.isFinite(s.lineWidth) ? s.lineWidth : 2;
    const style = s.lineStyle ?? (s.kind === 'scatter' ? 'none' : 'solid');
    const n = Math.min(s.x?.length ?? 0, s.y?.length ?? 0);
    const tag = `data-series="${k}" data-kind="${esc(s.kind ?? 'line')}" data-name="${esc(s.name ?? '')}"`;
    if (s.kind === 'bar') {
      const xs = s.x.slice(0, n).filter(Number.isFinite).sort((a, b) => a - b);
      const gaps = xs.slice(1).map((x, i) => x - xs[i]).filter((d) => d > 0);
      const slot = (gaps.length ? Math.min(...gaps) : 1) * 0.8;
      const j = bars.indexOf(s); const each = slot / bars.length;
      const base = Y(sc.y.log ? sc.y.min : Math.max(sc.y.min, Math.min(sc.y.max, 0)));
      const rects = [];
      for (let i = 0; i < n; i++) {
        if (!ok(s.x[i], s.y[i])) continue;
        const x0 = X(s.x[i] - slot / 2 + j * each); const x1 = X(s.x[i] - slot / 2 + (j + 1) * each);
        const y = Y(s.y[i]);
        rects.push(`<rect x="${f2(Math.min(x0, x1) + 1)}" y="${f2(Math.min(y, base))}" width="${f2(Math.max(0.5, Math.abs(x1 - x0) - 2))}" height="${f2(Math.abs(base - y))}" rx="1.5"/>`);
      }
      o.push(`<g class="plot-bars" ${tag} fill="${color}">${rects.join('')}</g>`);
    } else if (s.kind === 'histogram') {
      // x: the bin edges (one more than y, the counts).
      const base = Y(sc.y.log ? sc.y.min : Math.max(sc.y.min, 0));
      const rects = [];
      for (let i = 0; i < s.y.length && i + 1 < s.x.length; i++) {
        if (!ok(s.x[i], s.y[i]) || !Number.isFinite(s.x[i + 1])) continue;
        const x0 = X(s.x[i]); const x1 = X(s.x[i + 1]); const y = Y(s.y[i]);
        rects.push(`<rect x="${f2(x0 + 1)}" y="${f2(Math.min(y, base))}" width="${f2(Math.max(0.5, x1 - x0 - 2))}" height="${f2(Math.abs(base - y))}"/>`);
      }
      o.push(`<g class="plot-bars" ${tag} fill="${color}" fill-opacity="0.85">${rects.join('')}</g>`);
    } else {
      // Line, step, area and scatter: a polyline (breaks at missing values) and markers.
      let d = ''; let pen = false; let prev = null; const pts = [];
      for (let i = 0; i < n; i++) {
        const x = s.x[i]; const y = s.y[i];
        if (!ok(x, y)) { pen = false; continue; }
        const px = X(x); const py = Y(y);
        if (s.kind === 'step' && pen && prev) d += `H${f2(px)}V${f2(py)}`;
        else d += `${pen ? 'L' : 'M'}${f2(px)} ${f2(py)}`;
        pen = true; prev = [px, py]; pts.push([px, py]);
      }
      if (s.kind === 'area' && pts.length > 1) {
        const base = Y(sc.y.log ? sc.y.min : Math.max(sc.y.min, Math.min(sc.y.max, 0)));
        o.push(`<path class="plot-area" ${tag} d="M${f2(pts[0][0])} ${f2(base)}${pts.map((p) => `L${f2(p[0])} ${f2(p[1])}`).join('')}L${f2(pts.at(-1)[0])} ${f2(base)}Z" fill="${color}" fill-opacity="0.22" stroke="none"/>`);
      }
      if (d && style !== 'none') o.push(`<path class="plot-series" ${tag} d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"${DASH[style] ? ` stroke-dasharray="${DASH[style]}"` : ''}/>`);
      const marker = s.marker && s.marker !== 'none' ? s.marker : s.kind === 'scatter' ? 'circle' : 'none';
      if (marker !== 'none' && pts.length) {
        const r = (Number(s.markerSize) || 8) / 2;
        const open = marker === 'cross' || marker === 'plus';
        o.push(`<path class="plot-markers" ${tag} d="${pts.map(([px, py]) => markerPath(marker, px, py, r)).join('')}" ${open ? `fill="none" stroke="${color}" stroke-width="2"` : `fill="${color}" stroke="${spec.background ?? '#ffffff'}" stroke-width="1.5"`}/>`);
      }
    }
  });
  o.push('</g>');
  // Legend: always for two or more series (or when asked), a swatch and the name in the text colour.
  if (spec.legend !== false && series.length && (series.length > 1 || spec.legend === true)) {
    const rows = series.map((s, k) => ({ name: String(s.name || `${k + 1}`), color: colorOf(s, k), s }));
    const swatch = (r, x, y) => (r.s.kind === 'bar' || r.s.kind === 'histogram' || r.s.kind === 'area'
      ? `<rect x="${f2(x)}" y="${f2(y - 9)}" width="14" height="10" rx="2" fill="${r.color}"/>`
      : `<path d="M${f2(x)} ${f2(y - 4)}h16" stroke="${r.color}" stroke-width="2.5"${DASH[r.s.lineStyle] ? ` stroke-dasharray="${DASH[r.s.lineStyle]}"` : ''}/>${r.s.marker && r.s.marker !== 'none' ? `<path d="${markerPath(r.s.marker, x + 8, y - 4, 3.5)}" fill="${r.color}" stroke="${r.color}"/>` : ''}`);
    const items = [];
    if (legendBelow) {
      let x = m.l; const y = H - 10;
      for (const r of rows) { items.push(`${swatch(r, x, y)}<text x="${f2(x + 22)}" y="${f2(y)}" fill="${fg}">${esc(r.name)}</text>`); x += 34 + 7 * r.name.length; }
      o.push(`<g class="plot-legend" data-count="${rows.length}">${items.join('')}</g>`);
    } else {
      const bw = 34 + 7 * Math.max(...rows.map((r) => r.name.length)); const bh = 8 + rows.length * 18;
      const pos = spec.legendPosition ?? 'topRight';
      const lx = pos.endsWith('Left') ? m.l + 8 : m.l + pw - bw - 8; const ly = pos.startsWith('bottom') ? m.t + ph - bh - 8 : m.t + 8;
      rows.forEach((r, i) => { const y = ly + 18 + i * 18; items.push(`${swatch(r, lx + 8, y)}<text x="${f2(lx + 30)}" y="${f2(y)}" fill="${fg}">${esc(r.name)}</text>`); });
      o.push(`<g class="plot-legend" data-count="${rows.length}"><rect x="${f2(lx)}" y="${f2(ly)}" width="${f2(bw)}" height="${f2(bh)}" rx="4" fill="${spec.background ?? '#ffffff'}" fill-opacity="0.9" stroke="${muted}" stroke-opacity="0.35"/>${items.join('')}</g>`);
    }
  }
  o.push('</svg>');
  return o.join('');
}
