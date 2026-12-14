// Chart renderer entry point (DOM-free): chart model -> standalone SVG string.
// package charts: the implementation lives in src/js/charts/ (types, render, cartesian, radial,
// special, chart3d, stats, styles, util); model reference: Architecture.md § Extension: charts.
export { renderChart } from '../charts/render.js';
export { CHART_KINDS, CHART_FAMILIES, CHART_TYPES, sampleChart, resolveChart, normalizeChart, chartPartCounts, typeOfChart } from '../charts/types.js';
export { niceTicks } from '../charts/util.js';
