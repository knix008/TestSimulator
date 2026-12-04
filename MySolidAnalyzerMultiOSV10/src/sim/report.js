// The analysis report: its content for the print window's pages (laid out there on the chosen paper)
// and an HTML document, with the project, the system, its model (bodies, materials, mesh, conditions), the picture of the current
// result with its colour scale, the result summary and the charts.
import { BCS, SYSTEMS, STEPPED_BCS, loadStepsOf, stepFactorOf } from './catalog.js';
import { OUTPUT_KINDS, outputsOf } from './project.js';
import { materialName } from './materials.js';
import { fmt, toDisplay, unitLabel } from './units.js';
import { chartsOf } from './results.js';
import { lineChart } from '../ui/charts.js';
import { cssColor } from '../view/simview.js';

const e = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function reportData(ctx, sys) {
  const { t } = ctx;
  const p = ctx.state.project;
  const us = ctx.units();
  const r = sys?.result;
  const outputs = r ? Object.entries(outputsOf(sys, r)).map(([k, v]) => [t(`out.${k}`), `${fmt(toDisplay(OUTPUT_KINDS[k] ?? 'ratio', v, us))} ${unitLabel(OUTPUT_KINDS[k] ?? 'ratio', us)}`]) : [];
  const model = [
    [t('outline.geometry'), p.bodies.filter((b) => !b.suppressed).map((b) => b.name).join(', ')],
    [t('outline.materials'), [...new Set(p.bodies.map((b) => b.material))].map((id) => materialName(p.materials.find((m) => m.id === id), ctx.lang())).join(', ')],
  ];
  if (r?.mesh) model.push([t('outline.mesh'), `${r.mesh.nodes.toLocaleString()} ${t('mesh.nodes')} · ${r.mesh.elements.toLocaleString()} ${t('mesh.elements')} · ${r.mesh.order === 2 ? 'TET10' : 'TET4'}`]);
  // With several load steps: the condition's multiplier in each step.
  const n = loadStepsOf(sys);
  const stepsOf = (b) => (n > 1 && STEPPED_BCS.includes(b.type) ? [`${t('bc.stepFactors')} ${Array.from({ length: n }, (_, i) => fmt(stepFactorOf(b, i + 1))).join(' / ')}`] : []);
  const bcs = (sys?.bcs ?? []).filter((b) => !b.suppressed).map((b) => [b.name || t(`bc.${b.type}`), BCS[b.type]?.fields.map((f) => {
    const v = b[f.key];
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return `${t(`bcf.${f.key}`)} (${v.map((x) => fmt(toDisplay(f.kind, x, us))).join(', ')}) ${unitLabel(f.kind, us)}`;
    if (typeof v === 'number') return `${t(`bcf.${f.key}`)} ${fmt(toDisplay(f.kind, v, us))} ${unitLabel(f.kind, us)}`;
    return `${t(`bcf.${f.key}`)} ${t(`opt.${v}`)}`;
  }).concat(stepsOf(b)).filter(Boolean).join(' · ') ?? '']);
  return { title: p.name || t('tabs.untitled', { n: 1 }), system: sys ? `${sys.name || t(`sys.${sys.type}`)} (${t(`sys.${sys.type}`)})` : '', date: new Date().toLocaleString(ctx.lang() === 'en' ? 'en-US' : 'ko-KR'), outputs, model, bcs, charts: r ? [...chartsOf(sys, r), ...(ctx.pathCharts?.(sys) ?? [])] : [] };
}

/**
 * What the print window lays out on its pages (print/report-pages.js), all plain data: the title lines,
 * the picture of the 3D view (image: a data URL, aspect: its width / height) with its colour scale
 * (legend: { title, unit, min, max, colormap, bands, reverse, format }), the tables and the charts as SVG.
 */
export function reportContent(ctx, sys, { image = null, aspect = 1.6, legend = null } = {}) {
  const d = reportData(ctx, sys);
  const stops = legend ? Array.from({ length: 9 }, (_, i) => {
    const tt = (8 - i) / 8;
    return { color: cssColor(legend.reverse ? 1 - tt : tt, legend.colormap, legend.bands), label: legend.format(legend.min + tt * (legend.max - legend.min)) };
  }) : [];
  return {
    title: d.title, system: d.system, date: d.date, footer: `MySolidAnalyzer · ${d.title}`,
    image: image ? { url: image, aspect } : null,
    legend: legend ? { title: legend.title, unit: legend.unit, stops } : null,
    tables: [
      { id: 'results', title: ctx.t('report.results'), rows: d.outputs },
      { id: 'model', title: ctx.t('report.model'), rows: d.model },
      { id: 'conditions', title: ctx.t('report.conditions'), rows: d.bcs },
    ],
    charts: d.charts.map((c) => ({ svg: lineChart(c, { t: ctx.t, units: ctx.units(), width: 640, height: 260 }) })),
  };
}

/** A stand-alone HTML report. */
export function reportHtml(ctx, sys, { image = null } = {}) {
  const d = reportData(ctx, sys);
  const tbl = (title, rows) => (rows.length ? `<h2>${e(title)}</h2><table>${rows.map((r) => `<tr><th>${e(r[0])}</th><td>${e(r[1])}</td></tr>`).join('')}</table>` : '');
  const charts = d.charts.map((c) => `<figure>${lineChart(c, { t: ctx.t, units: ctx.units() })}</figure>`).join('');
  return `<!doctype html><html lang="${ctx.lang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(d.title)}</title>
<style>body{font-family:Roboto,'Noto Sans KR',sans-serif;max-width:980px;margin:24px auto;padding:0 16px;color:#1d2229}h1{margin:0}h2{color:#2b4a8b;border-bottom:1px solid #c9d2e3;padding-bottom:4px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:5px 8px;border-bottom:1px solid #e6e9ef;vertical-align:top}th{width:32%;color:#4a5361;font-weight:600}img{max-width:100%;border:1px solid #d6dbe3;border-radius:6px}figure{margin:12px 0}.chart{width:100%;height:auto}.chart-grid{stroke:#e3e7ee}.chart-frame{fill:none;stroke:#b5bdc9}.chart-tick,.chart-axis,.chart-legend,.chart-title{font-size:11px;fill:#4a5361}.meta{color:#666}</style></head>
<body><h1>${e(d.title)}</h1><p class="meta">${e(d.system)} · ${e(d.date)}</p>${image ? `<img src="${image}" alt="">` : ''}
${tbl(ctx.t('report.results'), d.outputs)}${tbl(ctx.t('report.model'), d.model)}${tbl(ctx.t('report.conditions'), d.bcs)}${charts}
<p class="meta">MySolidAnalyzer · ${e(SYSTEMS[sys?.type]?.analysis ?? '')}</p></body></html>`;
}
