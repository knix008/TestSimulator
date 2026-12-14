// Data in notes: sorting tables and lines, chart data from tables and text, and the chart SVG.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blockAround, chartDataFromTable, chartDataFromText, dataToMarkdown, dataToTsv, findTable, parseNumber, sortChartData, sortLines, sortTableRows,
} from '../../src/domain/datatable.js';
import { niceTicks, pieSlices, renderChart } from '../../src/domain/chartsvg.js';

const NOTE = ['# 과일', '', '| 과일 | 1분기 | 가격 |', '| --- | ---: | ---: |', '| 사과 | 1,200 | 3.5 |', '| 배 | 300 | 12 |', '| **귤** | 4500 | |', '', '끝'];

test('numbers: thousands, percent, currency, units and minus; dates and words are not numbers', () => {
  assert.deepEqual(['1,234', '12%', '₩1,000', '$3', '-5', '−2.5', '(3)', '1.2e3', '3 kg', '**7**'].map(parseNumber), [1234, 12, 1000, 3, -5, -2.5, -3, 1200, 3, 7]);
  assert.deepEqual(['2024-01-02', '10:30', 'abc', '', '1.2.3'].map(parseNumber), [null, null, null, null, null]);
});

test('tables: found from any of their lines, not from text around them', () => {
  for (const line of [2, 3, 4, 6]) assert.equal(findTable(NOTE, line)?.start, 2, `line ${line}`);
  assert.equal(findTable(NOTE, 0), null);
  assert.equal(findTable(NOTE, 7), null);
  const table = findTable(NOTE, 5);
  assert.deepEqual(table.header, ['과일', '1분기', '가격']);
  assert.deepEqual(table.rows.map((r) => r.line), [4, 5, 6]);
  assert.equal(table.end, 6);
});

test('tables: sorted by a column moves whole lines; numbers by value, empty cells last both ways', () => {
  const table = findTable(NOTE, 4);
  assert.deepEqual(sortTableRows(NOTE, table, 1, 'asc'), ['| 배 | 300 | 12 |', '| 사과 | 1,200 | 3.5 |', '| **귤** | 4500 | |']);
  assert.deepEqual(sortTableRows(NOTE, table, 1, 'desc'), ['| **귤** | 4500 | |', '| 사과 | 1,200 | 3.5 |', '| 배 | 300 | 12 |']);
  assert.deepEqual(sortTableRows(NOTE, table, 2, 'desc'), ['| 배 | 300 | 12 |', '| 사과 | 1,200 | 3.5 |', '| **귤** | 4500 | |']);
  assert.deepEqual(sortTableRows(NOTE, table, 0, 'asc').map((l) => l.split('|')[1].trim()), ['**귤**', '배', '사과']);
});

test('lines: text, numbers, length, reverse, repeated lines; a numbered list is numbered again', () => {
  assert.deepEqual(sortLines(['- banana', '- Apple', '- [x] cherry', '- apple'], 'asc'), ['- Apple', '- apple', '- banana', '- [x] cherry']);
  assert.deepEqual(sortLines(['b', 'a', 'c'], 'desc'), ['c', 'b', 'a']);
  assert.deepEqual(sortLines(['item 10', 'item 9', 'none', 'item 100'], 'numAsc'), ['item 9', 'item 10', 'item 100', 'none']);
  assert.deepEqual(sortLines(['item 10', 'item 9', 'none'], 'numDesc'), ['item 10', 'item 9', 'none']);
  assert.deepEqual(sortLines(['ccc', 'a', 'bb'], 'length'), ['a', 'bb', 'ccc']);
  assert.deepEqual(sortLines(['1', '2', '3'], 'reverse'), ['3', '2', '1']);
  assert.deepEqual(sortLines(['x', 'y', 'x', ' y'], 'unique'), ['x', 'y']);
  assert.deepEqual(sortLines(['3. c', '1. a', '2. b'], 'desc'), ['1. c', '2. b', '3. a']);
  assert.deepEqual(blockAround(['a', 'b', '', 'c', 'd', 'e', ''], 4), { from: 3, to: 5 });
});

test('chart data: a table, its selected rows, and text in several shapes', () => {
  const table = findTable(NOTE, 4);
  const all = chartDataFromTable(table);
  assert.deepEqual(all.labels, ['사과', '배', '귤']);
  assert.deepEqual(all.series, [{ name: '1분기', values: [1200, 300, 4500] }, { name: '가격', values: [3.5, 12, null] }]);
  assert.deepEqual(chartDataFromTable(table, { from: 5, to: 6 }).labels, ['배', '귤']);
  const tsv = chartDataFromText('월\t매출\t비용\n1월\t10\t4\n2월\t12\t5');
  assert.deepEqual([tsv.labelName, tsv.labels, tsv.series.map((s) => s.name)], ['월', ['1월', '2월'], ['매출', '비용']]);
  assert.deepEqual(chartDataFromText('- 서울: 980\n- 부산: 340').series[0].values, [980, 340]);
  assert.deepEqual(chartDataFromText('Year,Sales\n2020,5\n2021,7').labels, ['2020', '2021']);
  assert.deepEqual(chartDataFromText('| 사과 | 1 |\n| 배 | 2 |').labels, ['사과', '배']);
  assert.deepEqual(chartDataFromText('3\n1\n2').series[0].values, [3, 1, 2]);
  assert.equal(chartDataFromText('just words\nand more'), null);
});

test('chart data: back to text and tables, and in another order', () => {
  const data = chartDataFromText('이름: 값\n사과: 3\n배: 1\n귤: 2'.split('\n').slice(1).join('\n'));
  assert.equal(dataToTsv(data), '#\t1\n사과\t3\n배\t1\n귤\t2');
  assert.match(dataToMarkdown(data), /^\| # \| 1 \|\n\| --- \| ---: \|\n\| 사과 \| 3 \|/);
  assert.deepEqual(sortChartData(data, 'valueDesc').labels, ['사과', '귤', '배']);
  assert.deepEqual(sortChartData(data, 'labelAsc').labels, ['귤', '배', '사과']);
  assert.deepEqual(sortChartData(data, 'source').labels, ['사과', '배', '귤']);
});

test('chart SVG: every form draws its marks; hidden series and pies of many slices', () => {
  const data = { title: 'T', labelName: 'x', labels: ['a', 'b', 'c'], series: [{ name: 'p', values: [1, -2, 3] }, { name: 'q', values: [2, 2, null] }] };
  const marks = (svg) => (svg.match(/class="c-mark"/g) ?? []).length;
  for (const type of ['bar', 'hbar', 'line', 'area', 'scatter']) {
    const { svg, count } = renderChart(data, { type, width: 600, height: 400 });
    assert.ok(svg.startsWith('<svg') && count > 0, type);
    assert.ok(marks(svg) > 0, type);
  }
  assert.equal(renderChart(data, { type: 'bar', hidden: [1] }).count, 3);
  assert.equal(renderChart(data, { type: 'pie' }).count, 1 + 0 + 1, 'pie: positive values only');
  assert.match(renderChart(data, { type: 'bar' }).svg, /data-legend="1"/);
  assert.doesNotMatch(renderChart({ ...data, series: [data.series[0]] }, { type: 'bar' }).svg, /data-legend/);
  const many = pieSlices(Array.from({ length: 12 }, (_, i) => `n${i}`), Array.from({ length: 12 }, (_, i) => i + 1), ['#1', '#2', '#3', '#4', '#5', '#6', '#7', '#8'], '#999', 'other');
  assert.equal(many.length, 8);
  assert.equal(many[7].label, 'other');
  assert.equal(many[7].value, 1 + 2 + 3 + 4 + 5);
  assert.deepEqual(niceTicks(0, 95), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(-30, 120, 5), [-50, 0, 50, 100, 150]);
});
