// Unit tests for src/js/render/charts.js (no framework: throw on failure).
import { renderChart, CHART_KINDS, sampleChart, niceTicks } from '../../src/js/render/charts.js';
import { CHART_TYPES, CHART_FAMILIES, resolveChart, normalizeChart, typeOfChart, chartPartCounts } from '../../src/js/charts/types.js';
import { axisScale, fmtCode } from '../../src/js/charts/util.js';
import { stackValues, stackRunning, histogramBins, boxStats, quartile, waterfallSteps, paretoOf, fitTrend, errorAmounts } from '../../src/js/charts/stats.js';
import { chartToSheet, sheetToChart, evalSheet, switchRowColumn } from '../../src/js/charts/sheet.js';
import { QUICK_LAYOUTS, CHART_STYLES, COLOR_SETS, applyQuickLayout, paletteFor } from '../../src/js/charts/styles.js';
import { mapMatch, squarify } from '../../src/js/charts/special.js';
import { ofPieSplit } from '../../src/js/charts/radial.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

/** Minimal well-formedness check: balanced tags, quoted attributes, no NaN. */
function checkSvg(svg, where) {
  assert(typeof svg === 'string' && svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), `${where}: no svg root`);
  assert(svg.endsWith('</svg>'), `${where}: not closed`);
  assert(!/NaN|Infinity|undefined/.test(svg), `${where}: bad value ${svg.match(/.{40}(NaN|Infinity|undefined).{20}/)?.[0]}`);
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0, m;
  while ((m = re.exec(svg))) {
    const between = svg.slice(last, m.index);
    assert(!/[<>]/.test(between), `${where}: stray markup near "${between.slice(0, 40)}"`);
    last = re.lastIndex;
    const [, close, tag, , self] = m;
    if (self) continue;
    if (close) {
      const top = stack.pop();
      assert(top === tag, `${where}: </${tag}> closes <${top}>`);
    } else stack.push(tag);
  }
  assert(last === svg.length, `${where}: unparsed tail "${svg.slice(last, last + 40)}"`);
  assert(stack.length === 0, `${where}: unclosed ${stack.join(',')}`);
}

const KINDS = CHART_KINDS.map((k) => k.id);

export const tests = [
  {
    name: 'chart kinds and samples',
    run: async () => {
      assert(KINDS.slice(0, 8).join() === 'column,bar,line,area,pie,doughnut,scatter,radar', KINDS.join());
      for (const k of ['ofPie', 'bubble', 'stock', 'surface', 'combo', 'histogram', 'pareto', 'boxWhisker', 'waterfall', 'funnel', 'treemap', 'sunburst', 'map']) assert(KINDS.includes(k), `kind ${k}`);
      for (const k of CHART_KINDS) {
        assert(k.ko && k.en, `${k.id}: names`);
        const s = sampleChart(k.id);
        assert(s.kind === k.id, `${k.id}: kind`);
        assert(s.series.length >= 1 && s.categories.length >= 4, `${k.id}: sample shape`);
        for (const se of s.series) assert(se.values.length === s.categories.length, `${k.id}: values`);
      }
      assert(sampleChart('pie').series.length === 1 && sampleChart('column').series.length === 3, 'pie / column samples');
    },
  },
  {
    name: 'every kind renders well-formed svg with the right viewBox',
    run: async () => {
      for (const kind of KINDS) {
        for (const [w, h] of [[400, 300], [120, 60], [30, 400], [1, 1]]) {
          for (const legend of ['bottom', 'right', 'top', 'none']) {
            const c = { ...sampleChart(kind), legend, labels: true, title: 'Title <&> "q"' };
            const svg = renderChart(c, w, h, { idPrefix: 'p1' });
            checkSvg(svg, `${kind} ${w}x${h} ${legend}`);
            assert(svg.includes(`viewBox="0 0 ${w} ${h}"`), `${kind}: viewBox`);
            assert(svg.includes('Title &lt;&amp;&gt; &quot;q&quot;') || h < 30 || w < 60, `${kind}: escaped title`);
          }
        }
      }
    },
  },
  {
    name: 'empty and degenerate data are handled',
    run: async () => {
      const cases = [
        {},
        { categories: [], series: [] },
        { categories: ['A'], series: [] },
        { categories: [], series: [{ name: 'S', values: [] }] },
        { categories: ['A'], series: [{ name: 'S', values: [5] }] },
        { categories: ['A', 'B'], series: [{ name: 'S', values: [null, 'x'] }] },
        { categories: ['A', 'B'], series: [{ name: 'S', values: [0, 0] }] },
        { categories: ['A', 'B', 'C'], series: [{ values: [1e12, -1e12, 3] }] },
      ];
      for (const kind of KINDS) {
        for (const [i, c] of cases.entries()) {
          checkSvg(renderChart({ ...c, kind, labels: true }, 300, 200), `${kind} case ${i}`);
        }
      }
      checkSvg(renderChart(null, 100, 100), 'null chart');
      checkSvg(renderChart(undefined, NaN, -5), 'bad size');
    },
  },
  {
    name: 'negative values, stacking and single category',
    run: async () => {
      const neg = { categories: ['A', 'B', 'C'], series: [{ name: 'X', values: [-4, 2, -1] }, { name: 'Y', values: [3, -2, 5] }], labels: true };
      for (const kind of ['column', 'bar', 'line', 'area', 'scatter', 'radar']) {
        for (const stacked of [false, true]) {
          const svg = renderChart({ ...neg, kind, stacked }, 400, 300);
          checkSvg(svg, `${kind} stacked=${stacked}`);
          if (kind !== 'radar' && kind !== 'scatter') assert(svg.includes('>-4<') || svg.includes('>-5<') || svg.includes('>-6<') || svg.includes('-'), `${kind}: negative axis`);
        }
      }
      const one = { kind: 'column', categories: ['Only'], series: [{ name: 'S', values: [3] }] };
      const svg = renderChart(one, 300, 200);
      checkSvg(svg, 'single category');
      assert((svg.match(/<rect /g) || []).length >= 2, 'single category bar drawn');
      const pie1 = renderChart({ kind: 'pie', categories: ['All'], series: [{ name: 'S', values: [10] }], labels: true }, 200, 200);
      checkSvg(pie1, 'pie 100%');
      assert(pie1.includes('100%'), 'pie label 100%');
      const pieNeg = renderChart({ kind: 'doughnut', categories: ['A', 'B'], series: [{ values: [-1, 3] }] }, 200, 200);
      checkSvg(pieNeg, 'pie negative');
    },
  },
  {
    name: 'stacked column reaches the summed height',
    run: async () => {
      const c = { kind: 'column', stacked: true, categories: ['A'], series: [{ name: 'a', values: [30] }, { name: 'b', values: [40] }], legend: 'none' };
      const svg = renderChart(c, 400, 300);
      assert(svg.includes('>70<') || svg.includes('>80<'), 'axis covers the stacked total');
    },
  },
  {
    name: 'colours, palette, fonts and deterministic output',
    run: async () => {
      const c = { kind: 'line', categories: ['a', 'b'], series: [{ name: 'S1', values: [1, 2], color: '#123456' }, { name: 'S2', values: [2, 1] }] };
      const opts = { palette: ['#aa0000', '#00bb00'], font: '"Noto Sans", serif', textColor: '#010203', gridColor: '#cccccc', idPrefix: 'el-7', fontSize: 12 };
      const a = renderChart(c, 300, 200, opts), b = renderChart(c, 300, 200, opts);
      assert(a === b, 'not deterministic');
      assert(a.includes('#123456') && a.includes('#00bb00') && !a.includes('#aa0000'), 'series colour override / palette');
      assert(a.includes('font-family="&quot;Noto Sans&quot;, serif"'), 'font escaped');
      assert(a.includes('id="el-7-plot"'), 'id prefix');
      checkSvg(a, 'opts');
    },
  },
  {
    name: 'niceTicks gives round steps covering the range',
    run: async () => {
      const cases = [[0, 4.5], [-3.2, 17], [0, 100], [0.001, 0.0042], [5, 5], [0, 0], [-7, -2], [0, 1e9], [17, -3], [NaN, 3]];
      for (const [a, b] of cases) {
        const t = niceTicks(a, b, 6);
        const lo = Number.isFinite(a) ? Math.min(a, b) : 0, hi = Math.max(Number.isFinite(a) ? a : 0, b);
        assert(t.ticks.length >= 2 && t.ticks.length <= 8, `${a}..${b}: ${t.ticks.length} ticks`);
        assert(t.min <= lo + 1e-12 && t.max >= hi - 1e-12, `${a}..${b}: [${t.min},${t.max}] does not cover`);
        const mant = t.step / 10 ** Math.floor(Math.log10(t.step));
        assert([1, 2, 5, 10].some((x) => Math.abs(mant - x) < 1e-9), `${a}..${b}: step ${t.step}`);
        for (let i = 1; i < t.ticks.length; i++) assert(Math.abs(t.ticks[i] - t.ticks[i - 1] - t.step) < t.step * 1e-6, 'even spacing');
      }
      assert(JSON.stringify(niceTicks(0, 100, 6).ticks) === '[0,20,40,60,80,100]', 'nice 0..100');
    },
  },
  {
    name: 'every gallery subtype (61) renders with labels, titles, filters and 3-D',
    run: async () => {
      assert(CHART_TYPES.length >= 60 && CHART_FAMILIES.length === 17, `${CHART_TYPES.length} types`);
      for (const ty of CHART_TYPES) {
        const c = { ...sampleChart(ty.id), title: ty.en, dataLabels: { show: true, category: true, series: true, percent: true } };
        const svg = renderChart(c, 480, 300, { idPrefix: ty.id.replace('.', '_') });
        checkSvg(svg, ty.id);
        assert(/data-c="0"/.test(svg), `${ty.id}: category marks for builds`);
        assert(typeOfChart(c)?.id === ty.id || ty.id.startsWith('combo.'), `${ty.id}: typeOfChart → ${typeOfChart(c)?.id}`);
        const f = { ...c, hiddenCats: [0], series: c.series.map((x, i) => (i === 1 ? { ...x, hidden: true } : x)) };
        checkSvg(renderChart(f, 300, 200), `${ty.id} filtered`);
      }
    },
  },
  {
    name: 'scales: log axis, fixed bounds, reverse, crosses and number formats',
    run: async () => {
      const lg = axisScale(3, 870, { logBase: 10 });
      assert(JSON.stringify(lg.ticks) === '[1,10,100,1000]' && lg.log, `log ticks ${lg.ticks}`);
      assert(Math.abs(lg.pos(100) - 2 / 3) < 1e-9, 'log position');
      const b2 = axisScale(1, 70, { logBase: 2 });
      assert(b2.ticks[0] === 1 && b2.ticks.includes(64), `base 2 ${b2.ticks}`);
      const fx = axisScale(0, 87, { min: 10, max: 50, major: 10 });
      assert(JSON.stringify(fx.ticks) === '[10,20,30,40,50]' && fx.pos(30) === 0.5, `fixed ${fx.ticks}`);
      assert(axisScale(0, 87, {}).max === 100, 'auto max');
      const cases = [[1234.5, '#,##0', '1,235'], [0.256, '0%', '26%'], [0.256, '0.0%', '25.6%'], [-1234.5, '$#,##0.00', '-$1,234.50'], [1234, '"₩"#,##0', '₩1,234'], [12345, '0.00E+00', '1.23E+04'], [12500, '#,##0,"K"', '13K'], [-3, '0;(0)', '(3)'], [3, 'General', '3']];
      for (const [v, c, want] of cases) assert(fmtCode(v, c) === want, `${c}: ${fmtCode(v, c)} ≠ ${want}`);
      const svg = renderChart({ ...sampleChart('column'), axes: { y: { logBase: 10, numFmt: '0.0', reverse: true, min: 1, max: 10 }, x: { reverse: true, crosses: 'max' } } }, 400, 300);
      checkSvg(svg, 'log reverse');
      assert(svg.includes('>10.0<') && svg.includes('>1.0<'), 'formatted log ticks');
    },
  },
  {
    name: 'stacking: stacked and 100% columns, running sums with negatives',
    run: async () => {
      const st = stackValues([[1, -2, 3], [4, -1, null]], 'stacked');
      assert(st.rows[1][0].a === 1 && st.rows[1][0].b === 5 && st.rows[1][1].a === -2 && st.rows[1][1].b === -3, 'stack segments');
      assert(st.max === 5 && st.min === -3 && st.rows[1][2] === null, 'stack range');
      const pc = stackValues([[1, 3], [3, 1]], 'percent');
      assert(pc.rows[0][0].b === 25 && pc.rows[1][0].b === 100 && pc.rows[1][1].a === 75, 'percent');
      const rn = stackRunning([[1, 2], [3, -4]], 'stacked');
      assert(rn.rows[1][1].b === -2 && rn.min === -2 && rn.max === 4, 'running');
    },
  },
  {
    name: 'histogram bins, Pareto, box & whisker statistics and waterfall totals',
    run: async () => {
      const b = histogramBins([1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10], { mode: 'width', width: 3 });
      assert(b.length === 3 && b[0].label === '[1, 4]' && b[0].count === 5 && b[1].count === 3 && b[2].count === 3, JSON.stringify(b));
      const c = histogramBins([1, 2, 3, 4, 5, 6, 7, 8], { mode: 'count', count: 4 });
      assert(c.length === 4 && c.reduce((a, x) => a + x.count, 0) === 8, 'count bins');
      const o = histogramBins([1, 5, 9, 20, 30], { mode: 'width', width: 5, overflow: 15, underflow: 2 });
      assert(o[0].kind === 'under' && o[0].count === 1 && o[o.length - 1].kind === 'over' && o[o.length - 1].count === 2, 'overflow / underflow');
      const auto = histogramBins([62, 71, 74, 58, 81, 66, 77, 69, 85, 73], {});
      assert(auto.length >= 2 && auto.reduce((a, x) => a + x.count, 0) === 10, 'auto bins');
      const pr = paretoOf(['a', 'b', 'a', 'c'], [1, 5, 2, 1]);
      assert(pr[0].label === 'b' && pr[1].label === 'a' && pr[1].value === 3 && Math.abs(pr[2].cum - 100) < 1e-9, 'pareto');
      const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      assert(quartile(sorted, 0.25, 'exclusive') === 2.75 && quartile(sorted, 0.25, 'inclusive') === 3.25, 'quartiles');
      const bx = boxStats([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 'exclusive');
      assert(bx.median === 5.5 && bx.outliers.includes(100) && bx.hi === 9 && bx.mean === 14.5, JSON.stringify(bx));
      const w = waterfallSteps([100, 60, -40, 120], [0, 3]);
      assert(w[0].kind === 'total' && w[1].a === 100 && w[1].b === 160 && w[2].kind === 'dec' && w[2].b === 120 && w[3].kind === 'total' && w[3].b === 120, JSON.stringify(w));
    },
  },
  {
    name: 'trendline regression (linear, polynomial, exponential, log, power, moving average) and error amounts',
    run: async () => {
      const lin = fitTrend([1, 2, 3, 4], [3, 5, 7, 9], { type: 'linear' });
      assert(Math.abs(lin.coef[1] - 2) < 1e-9 && Math.abs(lin.coef[0] - 1) < 1e-9 && Math.abs(lin.r2 - 1) < 1e-12 && lin.eq === 'y = 2x + 1', lin.eq);
      const icp = fitTrend([1, 2, 3], [2, 4, 6.2], { type: 'linear', intercept: 0 });
      assert(icp.coef[0] === 0 && Math.abs(icp.coef[1] - 2.0428571) < 1e-6, 'fixed intercept');
      const poly = fitTrend([0, 1, 2, 3, 4], [1, 2, 5, 10, 17], { type: 'poly', order: 2 });
      assert(Math.abs(poly.coef[2] - 1) < 1e-9 && Math.abs(poly.coef[0] - 1) < 1e-9 && poly.r2 > 0.999999, 'poly');
      const ex = fitTrend([0, 1, 2, 3], [2, 2 * Math.E, 2 * Math.E ** 2, 2 * Math.E ** 3], { type: 'exp' });
      assert(Math.abs(ex.coef[0] - 2) < 1e-9 && Math.abs(ex.coef[1] - 1) < 1e-9, 'exp');
      const lg = fitTrend([1, Math.E, Math.E ** 2], [3, 5, 7], { type: 'log' });
      assert(Math.abs(lg.coef[1] - 2) < 1e-9 && Math.abs(lg.coef[0] - 3) < 1e-9, 'log');
      const pw = fitTrend([1, 2, 4], [3, 12, 48], { type: 'power' });
      assert(Math.abs(pw.coef[0] - 3) < 1e-9 && Math.abs(pw.coef[1] - 2) < 1e-9, 'power');
      const ma = fitTrend([1, 2, 3, 4], [2, 4, 6, 8], { type: 'movingAvg', period: 2 });
      assert(JSON.stringify(ma.points) === '[[2,3],[3,5],[4,7]]', 'moving average');
      assert(fitTrend([1, 2], [-1, 2], { type: 'exp' }) === null, 'exp needs positive y');
      const e1 = errorAmounts([10, 20], { type: 'percent', value: 10 });
      assert(e1[0].plus === 1 && e1[1].minus === 2, 'percent');
      const e2 = errorAmounts([2, 4, 4, 4, 5, 5, 7, 9], { type: 'stdDev', value: 1 });
      assert(Math.abs(e2[0].center - 5) < 1e-12 && Math.abs(e2[0].plus - 2.13808993) < 1e-6, 'std dev');
      const e3 = errorAmounts([1, 2, 3], { type: 'stdErr' });
      assert(Math.abs(e3[0].plus - 1 / Math.sqrt(3)) < 1e-12, 'std error');
      const e4 = errorAmounts([1, 2], { type: 'custom', plus: [0.5, 1], minus: [0.2] });
      assert(e4[0].plus === 0.5 && e4[1].minus === 0, 'custom');
      const svg = renderChart({ ...sampleChart('scatter'), series: [{ name: 'A', values: [1, 2.7, 7.4, 20], trendlines: [{ type: 'exp', showEq: true, showR2: true }], errorBars: { type: 'fixed', value: 1 } }] }, 400, 300);
      checkSvg(svg, 'trend svg');
      assert(svg.includes('class="trendline"') && svg.includes('R² = ') && svg.includes('class="errbar"'), 'trend / error bars drawn');
    },
  },
  {
    name: 'Edit Data sheet: layout, formulas, write-back and Switch Row/Column',
    run: async () => {
      const c = sampleChart('column');
      const sh = chartToSheet(c);
      assert(sh.cells[0][1] === 'Series 1' && sh.cells[1][0] === 'Q1' && sh.cells[1][1] === '4.3', 'layout');
      sh.cells[5] = ['Total', '=SUM(B2:B5)', '=AVERAGE(C2:C5)*2', '=MAX(D2:D5)-MIN(D2:D5)'];
      const v = evalSheet(sh.cells);
      assert(Math.abs(v[5][1] - 14.8) < 1e-9 && Math.abs(v[5][2] - 5.7) < 1e-9 && v[5][3] === 3, `formulas ${v[5]}`);
      assert(evalSheet([['=A1']])[0][0] === '#CIRC' && evalSheet([['=1/0']])[0][0] === '#DIV/0' && evalSheet([['=FOO(1)']])[0][0] === '#NAME', 'errors');
      assert(evalSheet([['2', '=A1^3+10%', '=(A1+1)*-2']])[0].slice(1).join() === '8.1,-6', 'operators');
      const back = sheetToChart(structuredClone(c), sh.cells);
      assert(back.categories.length === 5 && Math.abs(back.series[0].values[4] - 14.8) < 1e-9 && back.formulas.B6 === '=SUM(B2:B5)', 'write back');
      assert(chartToSheet(back).cells[5][1] === '=SUM(B2:B5)', 'formulas kept');
      const bub = chartToSheet(sampleChart('bubble'));
      assert(bub.layout === 'bubble' && bub.cells[0][2] === 'Size' && bub.cells[1][2] === '10', 'bubble layout');
      const bb = sheetToChart(sampleChart('bubble'), bub.cells, 'bubble');
      assert(bb.series[1].sizes[1] === 9 && bb.categories[1] === 2.5, 'bubble write back');
      const tr = chartToSheet(sampleChart('treemap'));
      assert(tr.layout === 'tree' && tr.levels === 1 && tr.cells[1][0] === 'Asia' && tr.cells[1][1] === 'Korea', 'tree layout');
      const sw = switchRowColumn(sampleChart('column'));
      assert(sw.categories.join() === 'Series 1,Series 2,Series 3' && sw.series.length === 4 && sw.series[0].name === 'Q1' && sw.series[0].values[1] === 2.4, 'switch');
    },
  },
  {
    name: 'Quick Layouts, Chart Styles, colour palettes and model normalisation',
    run: async () => {
      assert(QUICK_LAYOUTS.length >= 10 && CHART_STYLES.filter(Boolean).length >= 12 && COLOR_SETS.length >= 17, 'gallery sizes');
      const c = applyQuickLayout(sampleChart('column'), 5);
      assert(c.dataTable.show && c.title && c.axes.y.title && c.legend === 'none', 'layout 5');
      const c7 = applyQuickLayout(sampleChart('column'), 7);
      assert(!c7.title && c7.axes.x.title && c7.axes.y.minorGrid, 'layout 7');
      const acc = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'];
      assert(paletteFor('colorful1', acc, 6).join() === acc.join(), 'colorful 1');
      assert(paletteFor('colorful2', acc, 2).join() === '#222222,#444444', 'colorful 2');
      const mono = paletteFor('mono1', ['#4472c4'], 5);
      assert(new Set(mono).size === 5, 'mono shades');
      for (let st = 1; st <= 16; st++) checkSvg(renderChart({ ...sampleChart('column'), style: st }, 300, 200, { idPrefix: `s${st}` }), `style ${st}`);
      const dark = renderChart({ ...sampleChart('column'), style: 8 }, 300, 200);
      assert(dark.includes('#262626'), 'dark style background');
      const legacy = normalizeChart({ kind: 'column', categories: ['a'], series: [{ name: 's', values: [1] }], stacked: true, labels: true, gridlines: false });
      const r = resolveChart(legacy);
      assert(legacy.grouping === 'stacked' && r.dataLabels.show && r.axes.y.majorGrid === false, 'legacy fields');
      assert(chartPartCounts(sampleChart('pie')).pie && chartPartCounts(sampleChart('column')).nS === 3 && chartPartCounts({ ...sampleChart('column'), hiddenCats: [1] }).nC === 3, 'part counts');
    },
  },
  {
    name: 'map matching (world / Korea), treemap squarify and of-pie split',
    run: async () => {
      const w = mapMatch(['Korea', 'United States', 'JPN', '독일', 'Atlantis']);
      assert(w.set === 'world' && w.hits[0]?.id === 'KR' && w.hits[1]?.id === 'US' && w.hits[2]?.id === 'JP' && w.hits[3]?.id === 'DE' && !w.hits[4], 'world');
      const k = mapMatch(['서울', '부산광역시', 'Gyeonggi-do', '제주', '충북']);
      assert(k.set === 'korea' && k.hits.every(Boolean), 'korea');
      assert(w.all.length >= 170 && k.all.length === 17, 'region sets');
      const map = renderChart({ kind: 'map', categories: ['서울', '부산'], series: [{ name: 'v', values: [1, 2] }], legend: 'right' }, 400, 300);
      checkSvg(map, 'korea map');
      assert((map.match(/data-c="/g) || []).length === 2, 'two matched regions');
      const sq = squarify([{ value: 6 }, { value: 6 }, { value: 4 }, { value: 3 }, { value: 2 }, { value: 2 }, { value: 1 }], 0, 0, 600, 400);
      const area = sq.reduce((a, r) => a + r.w * r.h, 0);
      assert(sq.length === 7 && Math.abs(area - 240000) < 1e-6, 'squarify area');
      for (const r of sq) assert(r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 600 + 1e-6 && r.y + r.h <= 400 + 1e-6, 'inside');
      const sp = ofPieSplit(resolveChart({ kind: 'ofPie', ofPie: { splitType: 'pos', splitPos: 2 } }), [5, 4, 3, 2, 1]);
      assert([...sp].join() === '3,4', 'split by position');
      const sv = ofPieSplit(resolveChart({ kind: 'ofPie', ofPie: { splitType: 'percent', splitPos: 15 } }), [50, 30, 10, 10]);
      assert([...sv].join() === '2,3', 'split by percent');
    },
  },
];
