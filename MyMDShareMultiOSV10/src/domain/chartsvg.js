// Charts of the chart windows, drawn as one SVG string (shown, saved as SVG / PNG, printed).
// Forms: column ('bar'), horizontal bar ('hbar'), line, area, pie (a ring) and scatter.
// One value axis, recessive grid, thin marks with 4px rounded data ends, 2px surface gaps between fills,
// a legend for two or more series; every mark carries data-s / data-i for the hover tooltip.

/** Categorical colours in fixed order (light and dark steps of the same eight hues). */
export const SERIES_COLORS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
const OTHER = { light: '#9a9a9a', dark: '#6f6f6f' };
const SIN = Math.sin((38 * Math.PI) / 180);
const COS = Math.cos((38 * Math.PI) / 180);

export const CHART_TYPES = ['bar', 'hbar', 'line', 'area', 'pie', 'scatter'];

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const r1 = (n) => Math.round(n * 10) / 10;

/** Width of a text in px at `size` (estimate: wide for CJK, narrow for digits). */
export function textWidth(text, size = 12) {
  let w = 0;
  for (const ch of String(text ?? '')) w += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1 : /[0-9.,\-+% ]/.test(ch) ? 0.56 : /[A-Z]/.test(ch) ? 0.66 : 0.55;
  return w * size;
}

/** About `count` round tick values covering min…max. */
export function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) { if (min === 0) return [0, 1]; min = Math.min(0, min); max = Math.max(0, max); }
  const span = max - min;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return ticks;
}

/** A number for an axis or a tooltip: 1,234 / 1.5 / 12.3K (compact when large). */
export function formatValue(value, locale = 'ko', compact = false) {
  if (value == null || !Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (compact && abs >= 10000) return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  return new Intl.NumberFormat(locale, { maximumFractionDigits: abs >= 100 ? 0 : abs >= 1 ? 2 : 4 }).format(value);
}

/** A bar as a path with 4px rounded corners on its data end (away from the baseline). */
function barPath(x, y, w, h, end, radius = 4) {
  if (w <= 0 || h <= 0) return '';
  const r = Math.min(radius, w / 2, h / 2);
  const X = r1(x); const Y = r1(y); const W = r1(w); const H = r1(h);
  switch (end) {
    case 'top': return `M${X},${r1(Y + H)}V${r1(Y + r)}Q${X},${Y} ${r1(X + r)},${Y}H${r1(X + W - r)}Q${r1(X + W)},${Y} ${r1(X + W)},${r1(Y + r)}V${r1(Y + H)}Z`;
    case 'bottom': return `M${X},${Y}V${r1(Y + H - r)}Q${X},${r1(Y + H)} ${r1(X + r)},${r1(Y + H)}H${r1(X + W - r)}Q${r1(X + W)},${r1(Y + H)} ${r1(X + W)},${r1(Y + H - r)}V${Y}Z`;
    case 'right': return `M${X},${Y}H${r1(X + W - r)}Q${r1(X + W)},${Y} ${r1(X + W)},${r1(Y + r)}V${r1(Y + H - r)}Q${r1(X + W)},${r1(Y + H)} ${r1(X + W - r)},${r1(Y + H)}H${X}Z`;
    case 'left': return `M${r1(X + W)},${Y}H${r1(X + r)}Q${X},${Y} ${X},${r1(Y + r)}V${r1(Y + H - r)}Q${X},${r1(Y + H)} ${r1(X + r)},${r1(Y + H)}H${r1(X + W)}Z`;
    default: return `M${X},${Y}h${W}v${H}h${-W}Z`;
  }
}

/**
 * The chart as SVG text.
 * data: { title, labelName, labels, series: [{ name, values }] }
 * options: { type, width, height, dark, stacked, legend, values (numbers on marks), hidden: [series index],
 *            colors: { surface, text, muted, grid, axis }, font, locale, names: { series(i), other, total } }
 * Returns { svg, plot: { x, y, width, height }, count } (count: marks drawn).
 */
export function renderChart(data, options = {}) {
  const o = {
    type: 'bar', width: 800, height: 480, dark: false, stacked: false, legend: true, values: false, hidden: [], locale: 'ko', font: 'system-ui, sans-serif',
    names: { series: (i) => `Series ${i + 1}`, other: 'Other', total: 'Total' }, background: true, ...options,
  };
  const mode = o.dark ? 'dark' : 'light';
  const c = {
    surface: o.dark ? '#1f1f1f' : '#ffffff', text: o.dark ? '#efefef' : '#191919', muted: o.dark ? '#9c9c9c' : '#666666',
    grid: o.dark ? '#383838' : '#e6e6e6', axis: o.dark ? '#6a6a6a' : '#9a9a9a', ...o.colors,
  };
  const palette = SERIES_COLORS[mode];
  const colorOf = (i) => palette[i] ?? OTHER[mode];
  const W = Math.max(200, Math.round(o.width));
  const H = Math.max(160, Math.round(o.height));
  const labels = data?.labels ?? [];
  const all = (data?.series ?? []).map((s, i) => ({ ...s, index: i, name: s.name || o.names.series(i), color: colorOf(i) }));
  const shown = all.filter((s) => !o.hidden.includes(s.index));
  const parts = [];
  let count = 0;
  const fmt = (v, compact) => formatValue(v, o.locale, compact);
  const text = (x, y, value, attrs = '') => `<text x="${r1(x)}" y="${r1(y)}" ${attrs}>${esc(value)}</text>`;

  let top = 14;
  if (data?.title) {
    parts.push(text(W / 2, top + 13, data.title, `class="c-title" text-anchor="middle" font-size="15" font-weight="600" fill="${c.text}"`));
    top += 26;
  }

  // Legend: series (pie: the slices), wrapped in rows, centred.
  const pieSeries = shown[0];
  const pieItems = o.type === 'pie' && pieSeries ? pieSlices(labels, pieSeries.values, palette, OTHER[mode], o.names.other) : [];
  const scatterX = o.type === 'scatter' ? scatterAxis(labels, shown) : null;
  const legendSeries = scatterX?.fromSeries ? all.filter((s) => s.index !== shown[0].index) : all;
  const legendItems = o.type === 'pie' ? pieItems.map((p) => ({ name: p.label, color: p.color })) : legendSeries.map((s) => ({ name: s.name, color: s.color, off: o.hidden.includes(s.index), index: s.index }));
  const wantLegend = o.legend && (o.type === 'pie' ? legendItems.length > 0 : legendSeries.length >= 2);
  if (wantLegend) {
    const rows = [[]];
    let rowW = 0;
    for (const item of legendItems) {
      const w = 14 + textWidth(item.name, 12) + 18;
      if (rowW + w > W - 32 && rows[rows.length - 1].length) { rows.push([]); rowW = 0; }
      rows[rows.length - 1].push({ ...item, w });
      rowW += w;
    }
    for (const row of rows.slice(0, 3)) {
      const total = row.reduce((sum, item) => sum + item.w, 0) - 18;
      let x = (W - total) / 2;
      for (const item of row) {
        const dim = item.off ? ' opacity="0.35"' : '';
        parts.push(`<g class="c-legend-item"${item.index != null ? ` data-legend="${item.index}"` : ''}${dim}><rect x="${r1(x)}" y="${r1(top + 3)}" width="10" height="10" rx="2" fill="${item.color}"/>${text(x + 14, top + 12, item.name, `font-size="12" fill="${c.text}"`)}</g>`);
        x += item.w;
      }
      top += 20;
    }
    top += 6;
  }

  const pad = { left: 16, right: 20, bottom: 14 };
  if (!shown.length || !labels.length) {
    parts.push(text(W / 2, H / 2, o.names.empty ?? '', `text-anchor="middle" font-size="13" fill="${c.muted}"`));
    return finish();
  }

  if (o.type === 'pie') drawPie();
  else if (o.type === 'scatter') drawScatter();
  else drawCartesian();
  return finish();

  function finish() {
    const bg = o.background ? `<rect class="c-bg" width="${W}" height="${H}" fill="${c.surface}"/>` : '';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(o.font)}" role="img" aria-label="${esc(data?.title ?? '')}">${bg}${parts.join('')}</svg>`;
    return { svg, count };
  }

  // ───────── column, bar, line, area

  function drawCartesian() {
    const horizontal = o.type === 'hbar';
    const stack = o.stacked && (o.type === 'bar' || o.type === 'hbar' || o.type === 'area');
    const n = labels.length;
    // Value range (stacked: sums of positives and negatives).
    let min = 0; let max = 0;
    if (stack) {
      for (let i = 0; i < n; i++) {
        let pos = 0; let neg = 0;
        for (const s of shown) { const v = s.values[i]; if (v == null) continue; if (v >= 0) pos += v; else neg += v; }
        max = Math.max(max, pos); min = Math.min(min, neg);
      }
    } else {
      for (const s of shown) for (const v of s.values) if (v != null) { max = Math.max(max, v); min = Math.min(min, v); }
      if (o.type === 'line') {
        // A line need not start at zero when every value is far from it.
        const vals = shown.flatMap((s) => s.values.filter((v) => v != null));
        const lo = Math.min(...vals); const hi = Math.max(...vals);
        if (lo > 0 && lo > (hi - lo) * 1.5) min = lo;
        else if (hi < 0 && -hi > (hi - lo) * 1.5) max = hi;
      }
    }
    const ticks = niceTicks(min, max, horizontal ? Math.max(3, Math.floor(W / 110)) : Math.max(3, Math.floor((H - top) / 60)));
    const vMin = ticks[0]; const vMax = ticks[ticks.length - 1];
    const tickText = ticks.map((t) => fmt(t, true));
    const labelSize = 11.5;
    const maxLabel = Math.max(...labels.map((l) => textWidth(l, labelSize)), 0);

    let plot;
    let rotate = false;
    if (horizontal) {
      const left = pad.left + Math.min(Math.max(maxLabel, 20), W * 0.32) + 10;
      plot = { x: left, y: top + 4, w: W - left - pad.right - 8, h: H - top - 4 - pad.bottom - 22 };
    } else {
      const left = pad.left + Math.max(...tickText.map((t) => textWidth(t, 11))) + 10;
      const w = W - left - pad.right;
      const slot = w / n;
      rotate = maxLabel > slot - 6;
      const below = rotate ? Math.min(Math.max(maxLabel, 20) * SIN + 18, H * 0.3) : 24;
      plot = { x: left, y: top + 4, w, h: H - top - 4 - pad.bottom - below };
    }
    if (plot.w < 20 || plot.h < 20) return;
    const scale = (v) => (horizontal ? plot.x + ((v - vMin) / (vMax - vMin)) * plot.w : plot.y + plot.h - ((v - vMin) / (vMax - vMin)) * plot.h);
    const base = scale(Math.max(vMin, Math.min(0, vMax)));

    // Grid and value axis.
    ticks.forEach((t, k) => {
      const p = r1(scale(t));
      if (horizontal) {
        parts.push(`<line class="c-grid" x1="${p}" y1="${r1(plot.y)}" x2="${p}" y2="${r1(plot.y + plot.h)}" stroke="${c.grid}" stroke-width="1"/>`);
        parts.push(text(p, plot.y + plot.h + 16, tickText[k], `text-anchor="middle" font-size="11" fill="${c.muted}"`));
      } else {
        parts.push(`<line class="c-grid" x1="${r1(plot.x)}" y1="${p}" x2="${r1(plot.x + plot.w)}" y2="${p}" stroke="${c.grid}" stroke-width="1"/>`);
        parts.push(text(plot.x - 8, p + 4, tickText[k], `text-anchor="end" font-size="11" fill="${c.muted}"`));
      }
    });
    // Baseline (zero).
    if (horizontal) parts.push(`<line class="c-axis" x1="${r1(base)}" y1="${r1(plot.y)}" x2="${r1(base)}" y2="${r1(plot.y + plot.h)}" stroke="${c.axis}" stroke-width="1"/>`);
    else parts.push(`<line class="c-axis" x1="${r1(plot.x)}" y1="${r1(base)}" x2="${r1(plot.x + plot.w)}" y2="${r1(base)}" stroke="${c.axis}" stroke-width="1"/>`);

    // Category labels (thinned when they would collide).
    const slot = (horizontal ? plot.h : plot.w) / n;
    const every = horizontal ? Math.max(1, Math.ceil(16 / slot)) : rotate ? Math.max(1, Math.ceil(15 / (slot * SIN))) : 1;
    labels.forEach((label, i) => {
      if (i % every) return;
      const mid = (horizontal ? plot.y : plot.x) + slot * (i + 0.5);
      if (horizontal) parts.push(text(plot.x - 8, mid + 4, clip(label, plot.x - pad.left - 10, labelSize), `class="c-label" text-anchor="end" font-size="${labelSize}" fill="${c.text}"`));
      else if (rotate) {
        // Along the slant: as long as the space below allows, and not past the window's left edge.
        const room = Math.min((H - pad.bottom - (plot.y + plot.h) - 14) / SIN, (mid - 4) / COS);
        parts.push(`<text class="c-label" x="${r1(mid + 4)}" y="${r1(plot.y + plot.h + 12)}" text-anchor="end" font-size="${labelSize}" fill="${c.text}" transform="rotate(-38 ${r1(mid + 4)} ${r1(plot.y + plot.h + 12)})">${esc(clip(label, room, labelSize))}</text>`);
      }
      else parts.push(text(mid, plot.y + plot.h + 16, label, `class="c-label" text-anchor="middle" font-size="${labelSize}" fill="${c.text}"`));
    });

    if (o.type === 'bar' || o.type === 'hbar') drawBars(horizontal, stack, slot, scale, base, plot);
    else drawLines(stack, slot, scale, base, plot);
  }

  function drawBars(horizontal, stack, slot, scale, base, plot) {
    const groupW = Math.min(slot * 0.74, stack ? 64 : 40 * shown.length + 2 * (shown.length - 1));
    const barW = stack ? groupW : Math.max(1, (groupW - 2 * (shown.length - 1)) / shown.length);
    labels.forEach((label, i) => {
      const start = (horizontal ? plot.y : plot.x) + slot * i + (slot - groupW) / 2;
      let pos = 0; let neg = 0;
      const lastPos = stack ? lastIndex(shown, i, (v) => v > 0) : -1;
      const lastNeg = stack ? lastIndex(shown, i, (v) => v < 0) : -1;
      shown.forEach((s, k) => {
        const v = s.values[i];
        if (v == null || v === 0) return;
        let from; let to;
        if (stack) { if (v > 0) { from = pos; pos += v; to = pos; } else { from = neg; neg += v; to = neg; } } else { from = 0; to = v; }
        const a = scale(from); const b = scale(to);
        const offset = stack ? start : start + k * (barW + 2);
        const end = stack && !(v > 0 ? k === lastPos : k === lastNeg) ? 'none' : horizontal ? (v > 0 ? 'right' : 'left') : (v > 0 ? 'top' : 'bottom');
        let d;
        if (horizontal) d = barPath(Math.min(a, b), offset, Math.abs(b - a) - (stack && end === 'none' ? 2 : 0), barW, end);
        else {
          const gap = stack && end === 'none' ? 2 : 0;
          d = v > 0 ? barPath(offset, Math.min(a, b) + gap, barW, Math.abs(b - a) - gap, end) : barPath(offset, Math.min(a, b), barW, Math.abs(b - a) - gap, end);
        }
        if (!d) return;
        count++;
        parts.push(`<path class="c-mark" data-s="${s.index}" data-i="${i}" d="${d}" fill="${s.color}"/>`);
        if (o.values && !stack) {
          const label2 = fmt(v, true);
          if (horizontal) parts.push(text(v > 0 ? b + 4 : b - 4, offset + barW / 2 + 4, label2, `class="c-value" text-anchor="${v > 0 ? 'start' : 'end'}" font-size="10.5" fill="${c.muted}"`));
          else parts.push(text(offset + barW / 2, v > 0 ? b - 4 : b + 12, label2, `class="c-value" text-anchor="middle" font-size="10.5" fill="${c.muted}"`));
        }
      });
      if (o.values && stack && (pos || neg)) {
        const total = pos + neg;
        const at = scale(total >= 0 ? pos : neg);
        if (horizontal) parts.push(text(at + (total >= 0 ? 4 : -4), start + groupW / 2 + 4, fmt(total, true), `class="c-value" text-anchor="${total >= 0 ? 'start' : 'end'}" font-size="10.5" fill="${c.muted}"`));
        else parts.push(text(start + groupW / 2, total >= 0 ? at - 4 : at + 12, fmt(total, true), `class="c-value" text-anchor="middle" font-size="10.5" fill="${c.muted}"`));
      }
      // A hover target as wide as the slot.
      if (horizontal) parts.push(`<rect class="c-hit" data-i="${i}" x="${r1(plot.x)}" y="${r1(plot.y + slot * i)}" width="${r1(plot.w)}" height="${r1(slot)}" fill="transparent"/>`);
      else parts.push(`<rect class="c-hit" data-i="${i}" x="${r1(plot.x + slot * i)}" y="${r1(plot.y)}" width="${r1(slot)}" height="${r1(plot.h)}" fill="transparent"/>`);
    });
    void base;
  }

  function drawLines(stack, slot, scale, base, plot) {
    const n = labels.length;
    const xAt = (i) => plot.x + slot * (i + 0.5);
    const acc = new Array(n).fill(0);
    const markers = n <= 40;
    const layers = [];
    for (const s of shown) {
      const lows = acc.slice();
      const points = s.values.map((v, i) => {
        if (v == null) return null;
        const y = stack ? acc[i] + v : v;
        if (stack) acc[i] = y;
        return { x: xAt(i), y: scale(y), low: scale(stack ? lows[i] : 0), i, v };
      });
      layers.push({ s, points });
    }
    // Areas first (the later series on top), then lines, then markers.
    if (o.type === 'area') {
      for (const { s, points } of layers) {
        for (const run of runs(points)) {
          const d = `M${run.map((p) => `${r1(p.x)},${r1(p.y)}`).join('L')}L${run.slice().reverse().map((p) => `${r1(p.x)},${r1(stack ? p.low : base)}`).join('L')}Z`;
          parts.push(`<path class="c-area" data-s="${s.index}" d="${d}" fill="${s.color}" fill-opacity="${stack ? 0.55 : 0.18}"/>`);
        }
      }
    }
    for (const { s, points } of layers) {
      for (const run of runs(points)) {
        if (run.length > 1) parts.push(`<path class="c-line" data-s="${s.index}" d="M${run.map((p) => `${r1(p.x)},${r1(p.y)}`).join('L')}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`);
      }
    }
    for (const { s, points } of layers) {
      for (const p of points) {
        if (!p) continue;
        count++;
        const single = !points[p.i - 1] && !points[p.i + 1];
        if (markers || single) parts.push(`<circle class="c-mark" data-s="${s.index}" data-i="${p.i}" cx="${r1(p.x)}" cy="${r1(p.y)}" r="4" fill="${s.color}" stroke="${c.surface}" stroke-width="2"/>`);
        if (o.values && n <= 24) parts.push(text(p.x, p.y - 9, fmt(p.v, true), `class="c-value" text-anchor="middle" font-size="10.5" fill="${c.muted}"`));
      }
    }
    // Hover columns (crosshair).
    for (let i = 0; i < n; i++) parts.push(`<rect class="c-hit" data-i="${i}" x="${r1(plot.x + slot * i)}" y="${r1(plot.y)}" width="${r1(slot)}" height="${r1(plot.h)}" fill="transparent"/>`);
    parts.push(`<line class="c-cross" x1="0" y1="${r1(plot.y)}" x2="0" y2="${r1(plot.y + plot.h)}" stroke="${c.axis}" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>`);
  }

  // ───────── pie (ring)

  function drawPie() {
    if (!pieItems.length) { parts.push(text(W / 2, H / 2, o.names.empty ?? '', `text-anchor="middle" font-size="13" fill="${c.muted}"`)); return; }
    const total = pieItems.reduce((sum, p) => sum + p.value, 0);
    const cx = W / 2;
    const cy = top + (H - top - pad.bottom) / 2;
    const R = Math.max(30, Math.min((H - top - pad.bottom) / 2 - 22, W / 2 - 120));
    const r = R * 0.58;
    let angle = -Math.PI / 2;
    for (const p of pieItems) {
      const sweep = (p.value / total) * Math.PI * 2;
      const a0 = angle; const a1 = angle + sweep;
      angle = a1;
      count++;
      const large = sweep > Math.PI ? 1 : 0;
      const pt = (rad, a) => `${r1(cx + rad * Math.cos(a))},${r1(cy + rad * Math.sin(a))}`;
      const d = sweep >= Math.PI * 2 - 1e-6
        ? `M${pt(R, 0)}A${R},${R} 0 1 1 ${pt(R, Math.PI)}A${R},${R} 0 1 1 ${pt(R, 0)}M${pt(r, 0)}A${r},${r} 0 1 0 ${pt(r, Math.PI)}A${r},${r} 0 1 0 ${pt(r, 0)}Z`
        : `M${pt(R, a0)}A${R},${R} 0 ${large} 1 ${pt(R, a1)}L${pt(r, a1)}A${r},${r} 0 ${large} 0 ${pt(r, a0)}Z`;
      parts.push(`<path class="c-mark" data-s="${pieSeries.index}" data-i="${p.index}" data-pie="${p.index}" d="${d}" fill="${p.color}" stroke="${c.surface}" stroke-width="2" fill-rule="evenodd"/>`);
      const share = p.value / total;
      if (share >= 0.04) {
        const mid = (a0 + a1) / 2;
        const lx = cx + (R + 12) * Math.cos(mid);
        const ly = cy + (R + 12) * Math.sin(mid);
        const right = Math.cos(mid) >= 0;
        const label = `${clip(p.label, 110, 11.5)} ${Math.round(share * 1000) / 10}%`;
        parts.push(text(lx, ly + 4, label, `class="c-label" text-anchor="${right ? 'start' : 'end'}" font-size="11.5" fill="${c.text}"`));
      }
    }
    parts.push(text(cx, cy - 2, fmt(total, true), `class="c-total" text-anchor="middle" font-size="18" font-weight="600" fill="${c.text}"`));
    parts.push(text(cx, cy + 16, pieSeries.name || o.names.total, `text-anchor="middle" font-size="11.5" fill="${c.muted}"`));
  }

  // ───────── scatter

  function drawScatter() {
    const { xs, ys } = scatterX;
    const xName = scatterX.xName || data.labelName || '';
    const xv = xs.filter((v) => v != null);
    const yv = ys.flatMap((s) => s.values.filter((v) => v != null));
    if (!xv.length || !yv.length) return;
    const xt = niceTicks(Math.min(...xv), Math.max(...xv), Math.max(3, Math.floor(W / 120)));
    const yt = niceTicks(Math.min(...yv), Math.max(...yv), Math.max(3, Math.floor((H - top) / 60)));
    const ytText = yt.map((t) => fmt(t, true));
    const left = pad.left + Math.max(...ytText.map((t) => textWidth(t, 11))) + 10;
    const plot = { x: left, y: top + 4, w: W - left - pad.right, h: H - top - 4 - pad.bottom - (xName ? 40 : 24) };
    if (plot.w < 20 || plot.h < 20) return;
    const sx = (v) => plot.x + ((v - xt[0]) / (xt[xt.length - 1] - xt[0])) * plot.w;
    const sy = (v) => plot.y + plot.h - ((v - yt[0]) / (yt[yt.length - 1] - yt[0])) * plot.h;
    yt.forEach((t, k) => {
      const p = r1(sy(t));
      parts.push(`<line class="c-grid" x1="${r1(plot.x)}" y1="${p}" x2="${r1(plot.x + plot.w)}" y2="${p}" stroke="${c.grid}" stroke-width="1"/>`);
      parts.push(text(plot.x - 8, p + 4, ytText[k], `text-anchor="end" font-size="11" fill="${c.muted}"`));
    });
    xt.forEach((t) => {
      const p = r1(sx(t));
      parts.push(`<line class="c-grid" x1="${p}" y1="${r1(plot.y)}" x2="${p}" y2="${r1(plot.y + plot.h)}" stroke="${c.grid}" stroke-width="1"/>`);
      parts.push(text(p, plot.y + plot.h + 16, fmt(t, true), `text-anchor="middle" font-size="11" fill="${c.muted}"`));
    });
    parts.push(`<line class="c-axis" x1="${r1(plot.x)}" y1="${r1(plot.y + plot.h)}" x2="${r1(plot.x + plot.w)}" y2="${r1(plot.y + plot.h)}" stroke="${c.axis}" stroke-width="1"/>`);
    if (xName) parts.push(text(plot.x + plot.w / 2, plot.y + plot.h + 34, xName, `text-anchor="middle" font-size="11.5" fill="${c.muted}"`));
    for (const s of ys) {
      s.values.forEach((v, i) => {
        if (v == null || xs[i] == null) return;
        count++;
        parts.push(`<circle class="c-mark" data-s="${s.index}" data-i="${i}" cx="${r1(sx(xs[i]))}" cy="${r1(sy(v))}" r="4.5" fill="${s.color}" fill-opacity="0.85" stroke="${c.surface}" stroke-width="2"/>`);
      });
    }
  }
}

/** Pie slices of positive values, largest first; past eight, the rest is one "other" slice. */
export function pieSlices(labels, values, palette, otherColor, otherName) {
  const items = labels.map((label, index) => ({ label, index, value: values[index] })).filter((p) => p.value != null && p.value > 0);
  if (items.length <= 8) return items.map((p, k) => ({ ...p, color: palette[k] }));
  const sorted = items.slice().sort((a, b) => b.value - a.value);
  const head = sorted.slice(0, 7).sort((a, b) => a.index - b.index).map((p, k) => ({ ...p, color: palette[k] }));
  const rest = sorted.slice(7);
  return [...head, { label: otherName, index: -1, value: rest.reduce((sum, p) => sum + p.value, 0), color: otherColor, others: rest.map((p) => p.index) }];
}

/** Scatter: x from number labels, else from the first shown series (when there are two or more), else the row number. */
function scatterAxis(labels, shown) {
  const numericLabels = labels.length && labels.every((l) => l !== '' && Number.isFinite(Number(String(l).replace(/,/g, ''))));
  if (numericLabels) return { xs: labels.map((l) => Number(String(l).replace(/,/g, ''))), ys: shown, xName: '', fromSeries: false };
  if (shown.length >= 2) return { xs: shown[0].values, ys: shown.slice(1), xName: shown[0].name, fromSeries: true };
  return { xs: labels.map((_, i) => i + 1), ys: shown, xName: '', fromSeries: false };
}

function runs(points) {
  const out = [];
  let run = [];
  for (const p of points) {
    if (p) run.push(p);
    else if (run.length) { out.push(run); run = []; }
  }
  if (run.length) out.push(run);
  return out;
}

function lastIndex(series, i, test) {
  let last = -1;
  series.forEach((s, k) => { const v = s.values[i]; if (v != null && test(v)) last = k; });
  return last;
}

/** A label cut to fit `width` px, with an ellipsis. */
function clip(label, width, size) {
  const s = String(label ?? '');
  if (textWidth(s, size) <= width) return s;
  let out = '';
  for (const ch of s) {
    if (textWidth(`${out}${ch}…`, size) > width) break;
    out += ch;
  }
  return `${out}…`;
}
