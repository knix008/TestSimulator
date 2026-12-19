// Chart sheets: a sheet with a tab of its own that is one chart and no cells (view.chart in the core). The editor
// asks here where the chart stands, and what the sheet answers to the pointer and the keys.

const EDGE = 12;

export const isChartSheet = (sheet) => Boolean(sheet?.view?.chart);

/** The chart's box in the view: as large as fits, times the zoom, in the middle. `scale`: screen pixels a chart pixel. */
export function chartPlace(e, chart) {
  const vw = Math.max(80, e.viewW - 14); const vh = Math.max(60, e.viewH - 14);
  const w0 = Math.max(60, chart?.w || 900); const h0 = Math.max(40, chart?.h || 600);
  const scale = Math.min((vw - EDGE * 2) / w0, (vh - EDGE * 2) / h0) * e.zoom;
  const w = w0 * scale; const h = h0 * scale;
  return { scale, w, h, left: Math.max(EDGE, (vw - w) / 2), top: Math.max(EDGE, (vh - h) / 2) };
}

/** A name no sheet has: `Chart1`, `Chart2`, … */
export function chartSheetName(book, word) {
  const taken = new Set(book.sheets.map((s) => s.name.toLowerCase()));
  let n = 1;
  while (taken.has(`${word}${n}`.toLowerCase())) n += 1;
  return `${word}${n}`;
}

/** What names cells without a sheet says now that they are on `home` (the chart goes to another sheet). */
export function namedRefs(chart, home, isRange) {
  const away = (ref) => (ref && !ref.includes('!') && isRange(ref) ? `${home}!${ref}` : ref);
  const next = { ...chart, data: chart.pivot || !chart.data ? chart.data : away(chart.data) };
  const sweep = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  if (next.seriesRefs) next.seriesRefs = next.seriesRefs.map((o) => sweep({ ...o, nameRef: away(o.nameRef), cats: away(o.cats), values: away(o.values) }));
  if (next.seriesOptions) next.seriesOptions = next.seriesOptions.map((o) => (o.errorBars ? { ...o, errorBars: sweep({ ...o.errorBars, plus: away(o.errorBars.plus), minus: away(o.errorBars.minus) }) } : o));
  return next;
}

/** The ops that put `chart` on a new chart sheet at `at`. */
export const chartSheetOps = (at, name, chart) => [
  { op: 'addSheet', at, name, chartSheet: true },
  { op: 'chart', sheet: at, id: chart.id, chart: { ...chart, x: 0, y: 0, w: 960, h: 620 } },
];

/** Keys on a chart sheet: only the ones that go elsewhere; true when nothing else may take it. */
export function chartSheetKey(e, event) {
  const ctrl = event.ctrlKey || event.metaKey;
  if (event.key === 'Escape') { e.selectObject(null); event.preventDefault(); return true; }
  if (event.key === 'Enter') { const c = e.sheet.charts?.[0]; if (c) { e.selectObject({ kind: 'chart', id: c.id }); e.ctx.run('sh.editChart'); } event.preventDefault(); return true; }
  if (ctrl && (event.key === 'PageUp' || event.key === 'PageDown')) return false;
  return !ctrl && !event.altKey && !/^F\d+$/.test(event.key);
}
