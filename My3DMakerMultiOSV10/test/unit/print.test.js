// The print window's report pages and page setup (print/report-pages.js, print/layout.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutReport, fitText, textWidth, REPORT_PARTS } from '../../src/print/report-pages.js';
import { initialSetup, normalizeSetup, pageGeometry, storeSetup, loadStored } from '../../src/print/layout.js';
import { pageFrame } from '../../src/print/sheet.js';

const t = (key, vars = {}) => (key === 'report.page' ? `${vars.n}/${vars.total}` : key === 'report.continued' ? '(cont.)' : key);
const content = (rows = 8) => ({
  title: 'Bracket', system: 'Static structural', date: '2026-12-02', footer: 'MySolidAnalyzer · Bracket',
  image: { url: 'data:image/png;base64,AA==', aspect: 1.6 },
  legend: { title: 'Stress', unit: 'MPa', stops: [{ color: '#f00', label: '10' }, { color: '#00f', label: '0' }] },
  tables: [
    { id: 'results', title: 'Results', rows: Array.from({ length: rows }, (_, i) => [`r${i}`, `${i}`]) },
    { id: 'model', title: 'Model', rows: [['Bodies', 'Bracket']] },
    { id: 'conditions', title: 'Conditions', rows: [['Fixed', ''], ['Force', '(0, 0, -500) N']] },
  ],
  charts: [{ svg: '<svg viewBox="0 0 640 260"><path d="M0 0"/></svg>' }],
});
const area = (setup) => pageGeometry(setup).area;
const portrait = normalizeSetup({ paper: 'A4', orientation: 'portrait', margin: 'normal' });

test('every part of the report is printed, the pages numbered n of total', () => {
  const pages = layoutReport(content(), area(portrait), portrait, t);
  assert.ok(pages.length >= 1 && pages.length <= 2, `pages ${pages.length}`);
  const body = pages.map((p) => p.body).join('');
  for (const part of ['Bracket', 'Static structural', '<image', 'Stress', 'Results', 'Model', 'Conditions', '<path', 'MySolidAnalyzer · Bracket']) assert.ok(body.includes(part), part);
  pages.forEach((p, i) => assert.ok(p.body.includes(`${i + 1}/${pages.length}`)));
  // Without the chart and with fewer rows it is one page.
  const short = { ...content(3), charts: [] };
  assert.equal(layoutReport(short, area(portrait), portrait, t).length, 1);
});

test('a long table goes on over the page break, its title marked as continued, every page numbered', () => {
  const pages = layoutReport(content(120), area(portrait), portrait, t);
  assert.ok(pages.length >= 3, `pages ${pages.length}`);
  assert.ok(pages[1].body.includes('Results (cont.)'));
  pages.forEach((p, i) => assert.ok(p.body.includes(`${i + 1}/${pages.length}`), `page ${i + 1}`));
  // Every row is printed once.
  const rows = pages.map((p) => (p.body.match(/>r\d+</g) ?? []).length).reduce((a, b) => a + b, 0);
  assert.equal(rows, 120);
  // Nothing below the printable area's bottom.
  const a = area(portrait);
  for (const p of pages) for (const m of p.body.matchAll(/ y="([\d.]+)"/g)) assert.ok(Number(m[1]) <= a.y + a.h + 0.01, `y ${m[1]}`);
});

test('the paper decides the layout: landscape and wider margins need more pages', () => {
  const long = content(40);
  const n = (setup) => layoutReport(long, area(setup), setup, t).length;
  const land = normalizeSetup({ ...portrait, orientation: 'landscape' });
  const wide = normalizeSetup({ ...portrait, margin: 'wide' });
  assert.ok(n(land) > n(portrait), `landscape ${n(land)} portrait ${n(portrait)}`);
  assert.ok(n(wide) >= n(portrait));
  assert.ok(n(normalizeSetup({ ...portrait, paper: 'A3' })) <= n(portrait));
});

test('parts left out are not printed, nor are the header and the page numbers when switched off', () => {
  const setup = normalizeSetup({ ...portrait, header: false, pageNumbers: false, include: { image: false, charts: false, model: false } });
  const body = layoutReport(content(), area(setup), setup, t)[0].body;
  assert.ok(!body.includes('<image') && !body.includes('<path') && !body.includes('>Model<'));
  assert.ok(!body.includes('Static structural') && !body.includes('1/1'));
  assert.ok(body.includes('Results') && body.includes('Conditions'));
});

test('long texts are cut to their column with an ellipsis (wide characters count double)', () => {
  assert.ok(textWidth('가나다', 3) > textWidth('abc', 3));
  const cut = fitText('x'.repeat(200), 2.8, 40);
  assert.ok(cut.endsWith('…') && textWidth(cut, 2.8) <= 40.01);
  assert.equal(fitText('short', 2.8, 40), 'short');
});

test('a report opens on A4 portrait with everything in, and keeps its own choices apart from model pictures', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const first = initialSetup(loadStored(storage), { mode: 'report' });
  assert.equal(first.paper, 'A4');
  assert.equal(first.orientation, 'portrait');
  assert.ok(first.header && first.pageNumbers && REPORT_PARTS.every((p) => first.include[p]));
  storeSetup(storage, { ...first, paper: 'A3', orientation: 'landscape', header: false, include: { ...first.include, charts: false } }, 'report');
  const again = initialSetup(loadStored(storage), { mode: 'report' });
  assert.deepEqual([again.paper, again.orientation, again.header, again.include.charts], ['A3', 'landscape', false, false]);
  // A model picture still opens on its own (landscape A4) paper.
  const model = initialSetup(loadStored(storage), { mode: 'model' });
  assert.deepEqual([model.paper, model.orientation], ['A4', 'landscape']);
});

test('a page frame is the paper in millimetres, grey in black and white', () => {
  const g = pageGeometry(portrait);
  const svg = pageFrame(g, portrait, '<g/>');
  assert.ok(svg.includes('viewBox="0 0 210 297"'));
  assert.ok(!svg.includes('filter="url(#print-mono)"'));
  assert.ok(pageFrame(g, { ...portrait, color: 'mono' }, '').includes('filter="url(#print-mono)"'));
});
