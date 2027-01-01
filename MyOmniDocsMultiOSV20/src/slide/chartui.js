// Charts on slides: every kind the spreadsheet has, with its dialogs (series types and the second axis, trendlines,
// error bars, data labels, axes, options), the kinds gallery, colours, quick layouts, and rows swapped with columns.
import { chartsPart, chxIconOf, chxKindLabel, SHEET_CHART_KINDS } from '../sheet/chx.js';
import { row, section, select, text, actions } from '../office/panel.js';
import { showMenu } from '../ui/menu.js';
import { t } from '../i18n.js';
import { applyRendered, chartCategories, chartKind, rendered, setChartKind } from './chartdata.js';

const PREFIX = 'sl.';
const given = (arg) => (arg && typeof arg === 'object' && arg.values ? arg.values : null);
const LEGENDS = ['right', 'bottom', 'top', 'left', 'none'];
/** What a quick layout shows. */
const LAYOUTS = [
  { id: 'plain', legend: 'bottom' },
  { id: 'labels', legend: 'bottom', dataLabels: true },
  { id: 'side', legend: 'right', titles: true },
  { id: 'clean', legend: 'none', dataLabels: true, noGrid: true },
  { id: 'full', legend: 'top', dataLabels: true, titles: true },
  { id: 'bare', legend: 'none', noGrid: true },
];

/** A colour between two others (0 the first, 1 the second). */
function between(a, b, k) {
  const of = (c) => { const n = parseInt(String(c).slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const [x, y] = [of(a), of(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

export function chartPart(app, { ed, hasSel, sel, C }) {
  const chartEl = () => (hasSel() && sel()?.type === 'chart' ? sel() : null);
  const enabled = () => Boolean(chartEl());
  const change = (label, fn) => {
    const id = chartEl()?.id;
    if (!id) return;
    ed().updateSelected(label, (el) => { if (el.id === id) fn(el.chart); });
    app.renderPanels('right');
  };
  const chx = chartsPart({
    app, ed, C, prefix: PREFIX, errorHint: '1, 2, 3',
    has: enabled,
    chartOf: () => { const el = chartEl(); return el ? rendered(el.chart) : null; },
    update: (label, patch) => change(label, (c) => applyRendered(c, patch)),
  });
  const shared = Object.fromEntries(Object.entries(chx.commands).filter(([id]) => id.startsWith(`${PREFIX}chart`)));

  // ───────────────────────── kinds, colours, layouts

  const setKind = (kind) => change('chart', (c) => setChartKind(c, kind));
  // By family: 45 kinds in one list would run down the whole screen.
  const FAMILIES = [['column', /^(column|combo)/], ['bar', /^bar(?!OfPie)/], ['line', /^line/], ['area', /^area/], ['pie', /^(pie|doughnut|barOfPie|sunburst)/], ['scatter', /^(scatter|bubble)/], ['radar', /^radar/], ['stock', /^stock/], ['stats', /./]];
  const kindItems = () => FAMILIES.map(([id, test], i) => {
    const kinds = SHEET_CHART_KINDS.filter((k) => test.test(k) && !FAMILIES.slice(0, i).some(([, before]) => before.test(k)));
    const items = kindRows(kinds);
    return { label: t(`chart.family.${id}`), icon: chxIconOf(kinds[0]), checked: items.some((x) => x.checked) || undefined, items };
  });
  const kindRows = (kinds) => kinds.map((k) => ({ label: chxKindLabel(k), icon: chxIconOf(k), checked: chartEl() && chartKind(chartEl().chart) === k ? true : undefined, run: () => setKind(k) }));

  /** The colour sets: the theme's, and shades of each of its accents. */
  const colorSets = () => {
    const theme = ed().pres.theme?.colors ?? {};
    const accents = [1, 2, 3, 4, 5, 6].map((n) => theme[`accent${n}`] ?? '#4472c4');
    return [
      { id: 'theme', colors: accents, own: true },
      { id: 'reverse', colors: [...accents].reverse() },
      ...accents.map((a, i) => ({ id: `accent${i + 1}`, n: i + 1, colors: [0, 1, 2, 3, 4, 5].map((k) => (k < 3 ? between(a, '#000000', 0.45 - k * 0.2) : between(a, '#ffffff', (k - 2) * 0.2))) })),
      { id: 'gray', colors: ['#404040', '#6b6b6b', '#8c8c8c', '#a8a8a8', '#c4c4c4', '#dcdcdc'] },
    ];
  };
  const setColors = (id) => {
    const set = colorSets().find((s) => s.id === id);
    if (!set) return;
    change('chartColors', (c) => {
      (c.seriesOptions ?? []).forEach((o) => { if (o) delete o.color; });
      c.series.forEach((s, i) => { if (set.own) delete s.color; else s.color = set.colors[i % set.colors.length]; });
      if (set.own) delete c.pointColors; else c.pointColors = c.categories.map((_, i) => set.colors[i % set.colors.length]);
    });
  };
  const colorMenu = (anchor) => showMenu(colorSets().map((s) => ({
    label: s.n ? t('slide.chartColors.accent', { n: s.n }) : t(`slide.chartColors.${s.id}`),
    flag: `<span class="menu-colors">${s.colors.map((c) => `<i style="background:${c}"></i>`).join('')}</span>`,
    run: () => setColors(s.id),
  })), anchor);

  const setLayout = (id) => {
    const l = LAYOUTS.find((x) => x.id === id);
    if (!l) return;
    change('chartLayout', (c) => {
      c.legend = l.legend;
      if (l.dataLabels) c.dataLabels = true; else { delete c.dataLabels; delete c.labels; }
      if (l.noGrid) c.noGrid = true; else delete c.noGrid;
      if (l.titles) { c.xTitle ||= t('slide.chartLayout.across'); c.yTitle ||= t('slide.chartLayout.up'); } else { delete c.xTitle; delete c.yTitle; }
    });
  };

  /** Series become categories and categories series. */
  const swap = () => change('chartSwap', (c) => {
    const heads = chartCategories(c);
    const names = c.series.map((s) => s.name);
    const rows = heads.map((name, i) => ({ name: String(name), values: c.series.map((s) => s.values[i] ?? 0) }));
    c.categories = names;
    c.series = rows;
    delete c.seriesOptions; delete c.pointColors;
  });

  const commands = {
    ...shared,
    'sl.chartType': C('sheet.chartType', 'slChartType', (arg) => (given(arg) ? setKind(given(arg).kind) : showMenu(kindItems(), app.anchor('sl.chartType'))), { enabled }),
    'sl.chartColors': C('slide.chartColors', 'slChartColors', (arg) => (given(arg) ? setColors(given(arg).set) : colorMenu(app.anchor('sl.chartColors'))), { enabled }),
    'sl.chartLayout': C('slide.chartLayout', 'slChartLayout', (arg) => (given(arg) ? setLayout(given(arg).layout) : showMenu(LAYOUTS.map((l) => ({ label: t(`slide.chartLayout.${l.id}`), icon: 'slChartLayout', run: () => setLayout(l.id) })), app.anchor('sl.chartLayout'))), { enabled }),
    'sl.chartSwap': C('slide.chartSwap', 'slChartSwap', () => swap(), { enabled }),
  };
  const MORE = ['sl.chartData', 'sl.chartSwap', 'sl.chartColors', 'sl.chartLayout'];
  const OPTIONS = Object.keys(shared);

  /** The items of a chart's own menu. */
  const menuItems = () => [
    { label: t('sheet.chartType'), icon: 'slChartType', items: kindItems() },
    ...app.menuItems(MORE),
    { label: t('sheet.chx.elements'), icon: 'shChxOptions', items: app.menuItems(OPTIONS) },
  ];

  /** The format panel's chart sections. */
  function panel(el) {
    const c = rendered(el.chart);
    const rows = chx.panelRows(c);
    return section('chartIcon', t('slide.chart'), [
      rows.kindRow,
      row('textTool', t('sheet.chartTitle'), text('chartTitle', el.chart.title ?? '')),
      row('list', t('sheet.chartLegend'), select('chartLegend', el.chart.legend ?? 'bottom', LEGENDS.map((id) => [id, t(`chart.legend.${id}`)]))),
      actions([['editChart', 'edit', t('slide.editChart')], ['sl.chartData', 'slChartData', t('slide.chartDataSheet')], ...['sl.chartSwap', 'sl.chartColors', 'sl.chartLayout'].map((id) => [id, commands[id].icon, t(commands[id].label)])]),
    ].join('')) + rows.section;
  }

  return {
    commands,
    enabled,
    menuItems,
    panel,
    kindButtons: chx.kindButtons,
    onField: (key, value, input) => { if (key === 'chartType') { setKind(value); return true; } return chx.onField(key, value, input); },
    onAct: (kind, arg) => chx.onAct(kind, arg),
  };
}
