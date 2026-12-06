// The Plot workbench's data side (no DOM): series values from typed lists, a spreadsheet range or a formula of x,
// histogram bins, the chart specification the SVG drawer (ui/chart.js) takes, and the script calls that make and
// change charts (shared by the JavaScript app.plot(...) and the Python Plot module).
import { cellsInRange, stripDollars } from './spreadsheet.js';
import { SERIES_COLORS, histogram, chartSvg } from '../ui/chart.js';

export const SERIES_SOURCES = ['values', 'sheet', 'formula'];

// ───────────────────────── a small formula of x: + − × ÷ ^, brackets, functions, pi and e

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  exp: Math.exp, log: Math.log, ln: Math.log, log10: Math.log10, log2: Math.log2, sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, sign: Math.sign, min: Math.min, max: Math.max, pow: Math.pow, atan2: Math.atan2, hypot: Math.hypot,
};

/** Compiles a formula of x ("2*sin(x)^2 + 0.5*x") into a function; throws on a syntax error or an unknown name. */
export function compileFormula(text) {
  const src = String(text ?? '').replace(/\*\*/g, '^');
  const tokens = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(.))/gy;
  let m;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] != null) tokens.push({ t: 'n', v: Number(m[1]) });
    else if (m[2] != null) tokens.push({ t: 'id', v: m[2] });
    else if (m[3] != null && m[3].trim()) tokens.push({ t: 'op', v: m[3] });
  }
  let i = 0;
  const peek = () => tokens[i]; const take = () => tokens[i++];
  const expect = (v) => { const k = take(); if (!k || k.v !== v) throw new Error(`expected "${v}" in ${text}`); };
  const expr = () => { let a = term(); while (peek()?.t === 'op' && '+-'.includes(peek().v)) { const op = take().v; const b = term(); const l = a; a = op === '+' ? (x) => l(x) + b(x) : (x) => l(x) - b(x); } return a; };
  const term = () => { let a = unary(); while (peek()?.t === 'op' && '*/%'.includes(peek().v)) { const op = take().v; const b = unary(); const l = a; a = op === '*' ? (x) => l(x) * b(x) : op === '/' ? (x) => l(x) / b(x) : (x) => l(x) % b(x); } return a; };
  const unary = () => { if (peek()?.t === 'op' && '+-'.includes(peek().v)) { const op = take().v; const a = unary(); return op === '-' ? (x) => -a(x) : a; } return power(); };
  const power = () => { const a = atom(); if (peek()?.t === 'op' && peek().v === '^') { take(); const b = unary(); return (x) => a(x) ** b(x); } return a; };
  const atom = () => {
    const k = take();
    if (!k) throw new Error(`incomplete formula: ${text}`);
    if (k.t === 'n') return () => k.v;
    if (k.t === 'op' && k.v === '(') { const a = expr(); expect(')'); return a; }
    if (k.t === 'id') {
      if (k.v === 'x') return (x) => x;
      if (k.v === 'pi' || k.v === 'PI') return () => Math.PI;
      if (k.v === 'e') return () => Math.E;
      const f = FUNCS[k.v];
      if (!f) throw new Error(`unknown name "${k.v}" in ${text}`);
      expect('(');
      const args = [];
      if (peek()?.v !== ')') { args.push(expr()); while (peek()?.v === ',') { take(); args.push(expr()); } }
      expect(')');
      return (x) => f(...args.map((a) => a(x)));
    }
    throw new Error(`unexpected "${k.v}" in ${text}`);
  };
  const fn = expr();
  if (i < tokens.length) throw new Error(`unexpected "${tokens[i].v}" in ${text}`);
  return fn;
}

/** x from `from` to `to` in `points` steps and the formula's y. */
export function sampleFormula(text, from = 0, to = 10, points = 100) {
  const f = compileFormula(text);
  const n = Math.max(2, Math.min(100000, Math.round(points)));
  const x = Array.from({ length: n }, (_, i) => Number((from + ((to - from) * i) / (n - 1)).toPrecision(12)));
  return { x, y: x.map((v) => { const y = f(v); return Number.isFinite(y) ? y : null; }) };
}

// ───────────────────────── spreadsheet ranges

/** The cells of a range text ("A2:A20", "$B$2:$B$9", "C3"). */
export function rangeCells(text) {
  const t = stripDollars(String(text ?? '').trim().toUpperCase());
  if (!t) return [];
  const [a, b] = t.split(':');
  return cellsInRange(a, b ?? a);
}

/** Values of a range from a sheet's evaluated values: numbers (null where empty) and the texts there. */
export function rangeValues(values, text) {
  const cells = rangeCells(text);
  const nums = []; const texts = [];
  for (const c of cells) {
    const v = values?.[c];
    if (typeof v === 'number') { nums.push(v); texts.push(null); }
    else if (v && typeof v === 'object' && Number.isFinite(v.value)) { nums.push(v.value); texts.push(null); }
    else if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) { nums.push(Number(v)); texts.push(null); }
    else { nums.push(null); texts.push(v == null || v === '' ? null : String(v)); }
  }
  return { cells, numbers: nums, texts };
}

// ───────────────────────── a series' data

/**
 * The data of a series object's props: { x, y, labels } (bar categories from text cells), with `values` the
 * spreadsheet's evaluated cells when the source is a sheet.
 */
export function seriesData(props, values = null) {
  let x = []; let y = []; let labels = null;
  if (props.Source === 'formula') ({ x, y } = sampleFormula(props.Formula || 'x', Number(props.XFrom ?? 0), Number(props.XTo ?? 10), Number(props.Points ?? 100)));
  else if (props.Source === 'sheet') {
    const ys = rangeValues(values, props.YRange);
    y = ys.numbers;
    if (props.XRange) {
      const xs = rangeValues(values, props.XRange);
      if (xs.texts.some((t) => t != null) && xs.numbers.every((v) => v == null)) { labels = xs.texts.map((t) => t ?? ''); x = labels.map((_, i) => i); }
      else x = xs.numbers;
    } else x = y.map((_, i) => i + 1);
  } else {
    y = (props.YValues ?? []).map(Number);
    x = props.XValues?.length ? props.XValues.map(Number) : y.map((_, i) => i + 1);
  }
  const n = props.Kind === 'histogram' ? y.length : Math.min(x.length, y.length);
  return { x: x.slice(0, n), y: y.slice(0, n), labels: labels ? labels.slice(0, n) : null };
}

/** The drawable series of a series object: histograms become bin edges and counts. */
export function drawableSeries(props, data, index = 0) {
  const base = {
    name: props.Label || '', kind: props.Kind ?? 'line', color: props.Color || SERIES_COLORS[Math.min(index, SERIES_COLORS.length - 1)],
    lineStyle: props.LineStyle ?? 'solid', lineWidth: Number(props.LineWidth ?? 2), marker: props.Marker ?? 'none', markerSize: Number(props.MarkerSize ?? 8), visible: props.Visible !== false,
  };
  if (base.kind === 'histogram') {
    const values = data.y.filter((v) => Number.isFinite(v));
    const h = histogram(values, Number(props.Bins ?? 10));
    return { ...base, x: h.edges, y: h.counts, bins: h };
  }
  return { ...base, x: data.x, y: data.y, ...(data.labels ? { labels: data.labels } : {}) };
}

/** The chart spec of a chart object's props and its drawable series. */
export function chartSpec(props, series, { width = null, height = null, background = undefined, foreground = undefined } = {}) {
  const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    title: props.Title ?? '', xLabel: props.XLabel ?? '', yLabel: props.YLabel ?? '',
    width: width ?? props.Width ?? 800, height: height ?? props.Height ?? 500,
    grid: props.Grid !== false, legend: props.Legend !== false, legendPosition: props.LegendPosition ?? 'topRight',
    background: background === undefined ? props.Background || '#ffffff' : background, foreground,
    x: { log: Boolean(props.XLog), min: props.AutoX === false ? num(props.XMin) : null, max: props.AutoX === false ? num(props.XMax) : null },
    y: { log: Boolean(props.YLog), min: props.AutoY === false ? num(props.YMin) : null, max: props.AutoY === false ? num(props.YMax) : null },
    series,
  };
}

/** The SVG of a chart object in a recomputed document (null when it has no result). */
export function chartSvgOf(doc, name, options = {}) {
  const r = doc.results.get(name);
  if (!r?.chart) return null;
  return chartSvg({ ...r.chart, ...options });
}

// ───────────────────────── script calls (app.plot in JavaScript, the Python Plot module)

const KEYS = { title: 'Title', xlabel: 'XLabel', ylabel: 'YLabel', grid: 'Grid', legend: 'Legend', legendPosition: 'LegendPosition', width: 'Width', height: 'Height', background: 'Background' };
const charts = (doc) => doc.list().filter((o) => o.type === 'plot.chart');
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v.map(Number) : ArrayBuffer.isView(v) ? Array.from(v, Number) : [Number(v)]);

/** The chart a call works on: the named one, else the last chart of the document, else a new one. */
function chartFor(doc, name, title = '') {
  if (name && doc.get(name)?.type === 'plot.chart') return name;
  const last = charts(doc).at(-1);
  return last ? last.name : doc.addObject('plot.chart', { label: title || 'Plot', props: { Title: title } }).name;
}

/** Adds a series to a chart (made when there is none): → the series' name. */
export function addSeries(doc, chart, { x = null, y = null, name = '', kind = 'line', color = '', style = null, width = null, marker = null, markerSize = null, bins = null, formula = null, from = null, to = null, points = null, sheet = null, xRange = '', yRange = '' } = {}) {
  const c = chartFor(doc, chart);
  const count = (doc.get(c).props.Series ?? []).length;
  const props = { Kind: kind, Label: name ?? '', Color: color || SERIES_COLORS[Math.min(count, SERIES_COLORS.length - 1)] };
  if (formula) Object.assign(props, { Source: 'formula', Formula: String(formula), XFrom: from ?? 0, XTo: to ?? 10, Points: points ?? 100 });
  else if (sheet) Object.assign(props, { Source: 'sheet', Sheet: sheet, XRange: xRange ?? '', YRange: yRange ?? '' });
  else {
    let xs = asList(x); let ys = asList(y);
    if (y == null) { ys = xs; xs = []; }
    Object.assign(props, { Source: 'values', XValues: xs, YValues: ys });
  }
  if (style) props.LineStyle = style;
  else if (kind === 'scatter') props.LineStyle = 'none';
  if (width != null) props.LineWidth = Number(width);
  if (marker) props.Marker = marker;
  else if (kind === 'scatter') props.Marker = 'circle';
  if (markerSize != null) props.MarkerSize = Number(markerSize);
  if (bins != null) props.Bins = Math.round(bins);
  const s = doc.addObject('plot.series', { label: name || `${kind} ${count + 1}`, props }).name;
  doc.setProp(c, 'Series', [...(doc.get(c).props.Series ?? []), s]);
  return s;
}

/**
 * One script call on the charts of a document → its answer. method: figure | plot | set | limits | scale | clear
 * | list | info.
 */
export function plotCall(doc, method, args = {}) {
  switch (method) {
    case 'figure': return doc.addObject('plot.chart', { label: args.title || 'Plot', props: { Title: args.title ?? '' } }).name;
    case 'plot': return addSeries(doc, args.chart, args);
    case 'set': {
      const c = chartFor(doc, args.chart);
      const key = KEYS[args.key] ?? args.key;
      doc.setProp(c, key, key === 'Grid' || key === 'Legend' ? Boolean(args.value) : args.value);
      if (key === 'Title' && args.value) doc.setLabel?.(c, String(args.value));
      return c;
    }
    case 'limits': {
      const c = chartFor(doc, args.chart);
      const A = args.axis === 'y' ? 'Y' : 'X';
      if (args.min == null && args.max == null) doc.setProp(c, `Auto${A}`, true);
      else { doc.setProp(c, `Auto${A}`, false); if (args.min != null) doc.setProp(c, `${A}Min`, Number(args.min)); if (args.max != null) doc.setProp(c, `${A}Max`, Number(args.max)); }
      return c;
    }
    case 'scale': { const c = chartFor(doc, args.chart); doc.setProp(c, args.axis === 'y' ? 'YLog' : 'XLog', String(args.value).toLowerCase() === 'log'); return c; }
    case 'clear': { const c = chartFor(doc, args.chart); const old = doc.get(c).props.Series ?? []; doc.setProp(c, 'Series', []); doc.removeObjects(old.filter((n) => doc.get(n))); return c; }
    case 'list': return charts(doc).map((o) => o.name);
    case 'info': { const c = chartFor(doc, args.chart); const r = doc.results.get(c); return { name: c, label: doc.get(c).label, series: (doc.get(c).props.Series ?? []).length, error: r?.error ?? null }; }
    default: throw new Error(`unknown plot call ${method}`);
  }
}
