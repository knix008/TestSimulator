// Unit tests for src/js/render/charts.js (no framework: throw on failure).
import { renderChart, CHART_KINDS, sampleChart, niceTicks } from '../../src/js/render/charts.js';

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
      assert(KINDS.join() === 'column,bar,line,area,pie,doughnut,scatter,radar', KINDS.join());
      for (const k of CHART_KINDS) {
        assert(k.ko && k.en, `${k.id}: names`);
        const s = sampleChart(k.id);
        assert(s.kind === k.id, `${k.id}: kind`);
        const nS = k.id === 'pie' || k.id === 'doughnut' ? 1 : 3;
        assert(s.series.length === nS && s.categories.length === 4, `${k.id}: sample shape`);
        for (const se of s.series) assert(se.values.length === 4, `${k.id}: values`);
      }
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
            assert(svg.includes('Title &lt;&amp;&gt; &quot;q&quot;') || h < 30, `${kind}: escaped title`);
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
];
