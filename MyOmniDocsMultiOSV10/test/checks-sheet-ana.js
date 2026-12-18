// The spreadsheet's data analysis: Solver, the analysis tools, Flash Fill, Fill Series, custom lists,
// the advanced filter and Consolidate (loaded by test/checks.js, which passes its helpers).
// Each check: [group, command id, what it shows, async fn, opts?]. Every check also runs on the
// desktop: form dialogs are answered in their own windows there; the Solver's dialog stays in the page.
export default function checks(h) {
  const { app, expect, until, settle, exec, officeExec, dialogBox, press, closeOffice, DESKTOP } = h;

  const ed = () => app().activeEditor('sheet');
  const rg = (ref) => {
    const [a, b = a] = ref.split(':');
    const one = (s) => { const m = /^([A-Z]+)(\d+)$/.exec(s); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return { r: Number(m[2]) - 1, c: c - 1 }; };
    const p = one(a); const q = one(b);
    return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
  };
  const cell = (ref) => { const { r1, c1 } = rg(ref); return ed().cell(r1, c1); };
  const d = (ref) => cell(ref)?.d ?? '';
  const pick = (ref) => { const e = ed(); const r = rg(ref); e.select(r.r1, r.c1); if (r.r2 > r.r1 || r.c2 > r.c1) { e.sel.ranges = [r]; e.draw(); } return e; };
  const put = (at, rows) => { const { r1, c1 } = rg(at); return ed().apply('test', [{ op: 'setMany', sheet: ed().sheetIndex, r: r1, c: c1, rows }]); };
  async function sheetFresh(rows) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    if (rows) await put('A1', rows);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** The value next to the label `label` in column A of the active sheet (the first 60 rows). */
  const valueOf = (label, col = 'B') => {
    for (let r = 1; r <= 60; r += 1) if (d(`A${r}`) === label) return d(`${col}${r}`);
    throw new Error(`no row "${label}"`);
  };
  async function answerWindow(kind, result) {
    const tauri = globalThis.__TAURI__;
    const win = await until(async () => (await tauri.webviewWindow.getAllWebviewWindows()).find((w) => w.label.startsWith(`dlg-${kind}-`)), 6000, `the ${kind} window`);
    const id = win.label.slice(`dlg-${kind}-`.length);
    await tauri.event.emitTo('main', 'dialog-result', { id, result });
    await win.destroy().catch(() => {});
    await until(async () => !(await tauri.webviewWindow.getAllWebviewWindows()).some((w) => w.label === win.label), 4000, `the ${kind} window closed`);
  }
  async function formAnswer(id, values) {
    if (!DESKTOP) { await officeExec(id, { values }); return; }
    const command = app().commands[id];
    expect(command && (!command.enabled || command.enabled()), `${id} is disabled`);
    const done = Promise.resolve(command.run());
    await answerWindow('form', values);
    await done;
    await settle();
  }
  const setField = (box, sel, value) => {
    const el = box.querySelector(sel);
    expect(el, `no field ${sel}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
  };
  const T = [['10', '12'], ['12', '14'], ['11', '15'], ['14', '18'], ['13', '16']];
  const SERIES = [['1'], ['2'], ['2'], ['3'], ['5'], ['8']];
  const near = (text, want, tol = 1e-6) => Math.abs(Number(text) - want) <= tol;

  return [
    // ───────────── Solver
    ['sheet', 'sh.solver', 'maximizes a linear model, keeps the solution, writes the answer report and keeps the model', async () => {
      await sheetFresh([['0', '0'], ['=3*A1+5*B1'], ['=A1'], ['=2*B1'], ['=3*A1+2*B1']]);
      const done = exec('sh.solver');
      const box = await dialogBox();
      setField(box, '[data-ana-s="objective"]', 'A2');
      setField(box, '[data-ana-s="goal"]', 'max');
      setField(box, '[data-ana-s="variables"]', 'A1:B1');
      for (const [left, right] of [['A3', '4'], ['A4', '12'], ['A5', '18']]) {
        box.querySelector('[data-ana-add]').click();
        const row = [...box.querySelectorAll('[data-ana-con]')].pop();
        setField(row, '[data-ana-c="left"]', left);
        setField(row, '[data-ana-c="op"]', '<=');
        setField(row, '[data-ana-c="right"]', right);
      }
      const { alignmentProblems } = await import(h.partUrl('align.js'));
      const crooked = alignmentProblems('.dialog-overlay .popup', { bars: ['.dialog-overlay .popup-head'] });
      expect(!crooked.length, () => `the Solver dialog: ${crooked.slice(0, 4).join(' · ')}`);
      press(box, 'ok');
      if (DESKTOP) await answerWindow('form', { keep: 'keep', answer: true, sensitivity: false, limits: false });
      else {
        const res = await until(() => document.querySelector('.dialog-overlay .popup [data-field="keep"]')?.closest('.popup'), 6000, 'the Solver results');
        setField(res, '[data-field="answer"]', true);
        press(res, 'ok');
      }
      await done;
      await settle();
      const e = ed();
      const names = e.book.sheets.map((s) => s.name);
      expect(names.includes('Answer Report 1') || names.includes('해답 보고서 1'), () => `sheets: ${names.join(', ')}`);
      e.showSheet(0);
      await settle();
      expect(d('A1') === '2' && d('B1') === '6' && d('A2') === '36', () => `A1 ${d('A1')} B1 ${d('B1')} A2 ${d('A2')}`);
      expect(ed().sheet.solver?.objective === 'A2' && ed().sheet.solver.constraints.length === 3, () => JSON.stringify(ed().sheet.solver));
    }],

    // ───────────── analysis tools
    ['sheet', 'sh.anaDescriptive', 'writes the descriptive statistics to a new sheet', async () => {
      await sheetFresh([['x'], ['2'], ['4'], ['4'], ['4'], ['5'], ['5'], ['7'], ['9']]);
      await formAnswer('sh.anaDescriptive', { input: 'A1:A9', grouped: 'columns', labels: true, summary: true, confidence: 95, kthLargest: 0, kthSmallest: 0, output: 'newSheet', at: '' });
      const e = ed();
      expect(e.book.sheets.length === 2 && e.sheetIndex === 1, () => `${e.book.sheets.length} sheets, on ${e.sheetIndex}`);
      expect(d('A1') === 'x' && d('B3') === '5' && d('B5') === '4.5' && d('B6') === '4', () => `A1 ${d('A1')} mean ${d('B3')} median ${d('B5')}`);
    }],
    ['sheet', 'sh.anaHistogram', 'counts values into bins next to the data, with a chart', async () => {
      await sheetFresh([['1', '2'], ['2', '4'], ['2', ''], ['3', ''], ['5', ''], ['8', '']]);
      await formAnswer('sh.anaHistogram', { input: 'A1:A6', bins: 'B1:B2', labels: false, pareto: false, cumulative: true, chart: true, output: 'range', at: 'D1' });
      expect(d('D1') === 'Bin' || d('D1') === '계급', () => `D1 ${d('D1')}`);
      expect(d('E2') === '3' && d('E3') === '1' && d('E4') === '2', () => `freq ${d('E2')} ${d('E3')} ${d('E4')}`);
      expect((ed().sheet.charts ?? []).length === 1, 'no chart');
    }],
    ['sheet', 'sh.anaCorrelation', 'writes the correlation matrix', async () => {
      await sheetFresh([['x', 'y'], ['1', '2'], ['2', '4'], ['3', '6.5']]);
      await formAnswer('sh.anaCorrelation', { input: 'A1:B4', grouped: 'columns', labels: true, output: 'newSheet', at: '' });
      expect(d('B2') === '1' && Number(d('B3')) > 0.99 && Number(d('B3')) < 1, () => `B2 ${d('B2')} B3 ${d('B3')}`);
    }],
    ['sheet', 'sh.anaCovariance', 'writes the covariance matrix', async () => {
      await sheetFresh([['x', 'y'], ['1', '2'], ['2', '4'], ['3', '6']]);
      await formAnswer('sh.anaCovariance', { input: 'A1:B4', grouped: 'columns', labels: true, output: 'newSheet', at: '' });
      expect(near(d('B3'), 4 / 3, 1e-4) && near(d('C3'), 8 / 3, 1e-4), () => `B3 ${d('B3')} C3 ${d('C3')}`);
    }],
    ['sheet', 'sh.anaRegression', 'fits a line: coefficients, R² and the ANOVA table', async () => {
      await sheetFresh([['y', 'x'], ['3', '1'], ['5', '2'], ['7', '3'], ['9', '4'], ['11.5', '5']]);
      await formAnswer('sh.anaRegression', { input: 'A1:A6', input2: 'B1:B6', labels: true, zeroConstant: false, confidence: 95, residuals: true, standardized: false, lineFit: false, output: 'newSheet', at: '' });
      const ko = d('A1') === '요약 출력';
      expect(near(valueOf(ko ? 'Y 절편' : 'Intercept'), 0.8, 1e-9) && near(valueOf('x'), 2.1, 1e-9), () => `intercept ${valueOf(ko ? 'Y 절편' : 'Intercept')} slope ${valueOf('x')}`);
      expect(Number(valueOf(ko ? '결정계수' : 'R Square')) > 0.99, 'R²');
    }],
    ['sheet', 'sh.anaTTest', 'runs a two-sample t-test with equal variances', async () => {
      await sheetFresh(T);
      await formAnswer('sh.anaTTest', { kind: 'tTestEqual', input: 'A1:A5', input2: 'B1:B5', difference: 0, labels: false, alpha: 0.05, output: 'newSheet', at: '' });
      const ko = d('A1').startsWith('t-검정');
      expect(valueOf(ko ? '공동(Pooled) 분산' : 'Pooled Variance') === '3.75', 'pooled variance');
      expect(near(valueOf(ko ? 't 통계량' : 't Stat'), -3 / Math.sqrt(1.5), 1e-6), () => `t ${valueOf(ko ? 't 통계량' : 't Stat')}`);
    }],
    ['sheet', 'sh.anaZTest', 'runs a z-test with known variances', async () => {
      await sheetFresh(T);
      await formAnswer('sh.anaZTest', { input: 'A1:A5', input2: 'B1:B5', difference: 0, variance1: 2.5, variance2: 5, labels: false, alpha: 0.05, output: 'newSheet', at: '' });
      const ko = d('A1').startsWith('z-검정');
      expect(near(valueOf(ko ? 'z 통계량' : 'z'), -3 / Math.sqrt(1.5), 1e-6), () => `z ${valueOf(ko ? 'z 통계량' : 'z')}`);
    }],
    ['sheet', 'sh.anaFTest', 'compares two variances', async () => {
      await sheetFresh(T);
      await formAnswer('sh.anaFTest', { input: 'A1:A5', input2: 'B1:B5', labels: false, alpha: 0.05, output: 'newSheet', at: '' });
      const ko = d('A1').startsWith('F-검정');
      expect(valueOf(ko ? 'F 비' : 'F') === '0.5', () => `F ${valueOf(ko ? 'F 비' : 'F')}`);
    }],
    ['sheet', 'sh.anaAnova', 'runs a one-way ANOVA', async () => {
      await sheetFresh(T);
      await formAnswer('sh.anaAnova', { kind: 'anova1', input: 'A1:B5', grouped: 'columns', labels: false, rows: 2, alpha: 0.05, output: 'newSheet', at: '' });
      const ko = d('A1').startsWith('분산');
      expect(valueOf(ko ? '처리' : 'Between Groups') === '22.5' && valueOf(ko ? '잔차' : 'Within Groups') === '30', () => `SS ${valueOf(ko ? '처리' : 'Between Groups')}`);
    }],
    ['sheet', 'sh.anaMovingAverage', 'writes the moving average beside the data', async () => {
      await sheetFresh(SERIES);
      await formAnswer('sh.anaMovingAverage', { input: 'A1:A6', labels: false, interval: 2, stdErrors: false, chart: false, output: 'range', at: 'C1' });
      expect(d('C2') === '#N/A' && d('C3') === '1.5' && d('C7') === '6.5', () => `${d('C2')} ${d('C3')} ${d('C7')}`);
    }],
    ['sheet', 'sh.anaSmoothing', 'writes the exponential smoothing', async () => {
      await sheetFresh(SERIES);
      await formAnswer('sh.anaSmoothing', { input: 'A1:A6', labels: false, damping: 0.5, stdErrors: false, chart: false, output: 'range', at: 'C1' });
      expect(d('C2') === '#N/A' && d('C3') === '1' && d('C4') === '1.5' && d('C5') === '1.75', () => `${d('C2')} ${d('C3')} ${d('C4')} ${d('C5')}`);
    }],
    ['sheet', 'sh.anaRandom', 'fills a block with seeded uniform random numbers', async () => {
      await sheetFresh(null);
      await formAnswer('sh.anaRandom', { variables: 2, count: 5, distribution: 'uniform', p1: '5', p2: '6', from: 1, to: 10, step: 1, repeatNumber: 1, repeatSequence: 1, values: '', seed: 42, output: 'range', at: 'A1' });
      const all = ['A1', 'B1', 'A5', 'B5'].map((x) => Number(d(x)));
      expect(all.every((v) => v >= 5 && v < 6) && d('A6') === '', () => `${all.join(' ')} / A6 ${d('A6')}`);
    }],
    ['sheet', 'sh.anaSampling', 'takes every third value', async () => {
      await sheetFresh([['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8']]);
      await formAnswer('sh.anaSampling', { input: 'A1:A8', labels: false, method: 'periodic', period: 3, count: 5, seed: 0, output: 'range', at: 'C1' });
      expect(d('C1') === '3' && d('C2') === '6' && d('C3') === '', () => `${d('C1')} ${d('C2')} ${d('C3')}`);
    }],
    ['sheet', 'sh.anaRank', 'ranks the values with their percentiles', async () => {
      await sheetFresh(SERIES);
      await formAnswer('sh.anaRank', { input: 'A1:A6', grouped: 'columns', labels: false, output: 'newSheet', at: '' });
      expect(d('A2') === '6' && d('B2') === '8' && d('C2') === '1' && d('D2') === '100.00%', () => `${d('A2')} ${d('B2')} ${d('C2')} ${d('D2')}`);
    }],
    ['sheet', 'sh.anaFourier', 'transforms eight values (FFT)', async () => {
      await sheetFresh([['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8']]);
      await formAnswer('sh.anaFourier', { input: 'A1:A8', labels: false, inverse: false, output: 'newSheet', at: '' });
      expect(d('A1') === '36' && d('A3') === '-4+4i' && d('A5') === '-4', () => `${d('A1')} ${d('A3')} ${d('A5')}`);
    }],

    // ───────────── Flash Fill, Fill Series, custom lists
    ['sheet', 'sh.flashFill', 'learns the first names from one example (Ctrl+E)', async () => {
      await sheetFresh([['Full name', 'First'], ['Nancy Davolio', 'Nancy'], ['Andrew Fuller', ''], ['Janet Leverling', '']]);
      pick('B3');
      await exec('sh.flashFill');
      expect(d('B3') === 'Andrew' && d('B4') === 'Janet' && d('B1') === 'First', () => `${d('B1')} ${d('B3')} ${d('B4')}`);
      expect(app().commands['sh.flashFill'].key === 'Ctrl+E', 'no Ctrl+E');
    }],
    ['sheet', 'sh.fillSeries', 'fills a growth series and a series up to a stop value', async () => {
      await sheetFresh([['2', '1']]);
      pick('A1:A5');
      await formAnswer('sh.fillSeries', { range: 'A1:A5', series: 'columns', type: 'growth', unit: 'day', step: 3, stop: '', trend: false });
      expect(d('A5') === '162', () => `A5 ${d('A5')}`);
      pick('B1');
      await formAnswer('sh.fillSeries', { range: 'B1', series: 'columns', type: 'linear', unit: 'day', step: 2.5, stop: '9', trend: false });
      expect(d('B4') === '8.5' && d('B5') === '', () => `B4 ${d('B4')} B5 ${d('B5')}`);
    }],
    ['sheet', 'sh.customLists', 'keeps a user list that autofill continues', async () => {
      const key = 'omnidocs.sheet.customLists';
      const saved = localStorage.getItem(key);
      try {
        await sheetFresh([['Mid']]);
        await formAnswer('sh.customLists', { lists: 'Low, Mid, High' });
        await ed().apply('fill', [{ op: 'fill', sheet: 0, from: 'A1', to: 'A3' }]);
        expect(d('A2') === 'High' && d('A3') === 'Low', () => `${d('A2')} ${d('A3')}`);
      } finally {
        if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
        let lists = [];
        try { lists = JSON.parse(saved ?? '[]'); } catch { lists = []; }
        await (await h.mod('/src/platform/native.js')).core('sheet.setLists', { lists });
      }
    }],

    // ───────────── advanced filter, consolidate
    ['sheet', 'sh.advancedFilter', 'copies the unique records that meet AND / OR criteria', async () => {
      await sheetFresh([
        ['Name', 'Dept', 'Pay', '', 'Dept', 'Pay'], ['Ann', 'Sales', '300', '', 'Sales', '>250'], ['Bob', 'Sales', '200', '', 'IT', ''],
        ['Cy', 'IT', '100'], ['Di', 'HR', '500'], ['Ann', 'Sales', '300'],
      ]);
      await formAnswer('sh.advancedFilter', { action: 'copy', range: 'A1:C6', criteria: 'E1:F3', copyTo: 'A10', unique: true });
      expect(d('A10') === 'Name' && d('A11') === 'Ann' && d('A12') === 'Cy' && d('A13') === '', () => `${d('A10')} ${d('A11')} ${d('A12')} ${d('A13')}`);
      await formAnswer('sh.advancedFilter', { action: 'inPlace', range: 'A1:C6', criteria: 'E1:F3', copyTo: '', unique: false });
      expect(JSON.stringify(ed().sheet.hiddenRows ?? []) === '[2,4]', () => `hidden ${JSON.stringify(ed().sheet.hiddenRows)}`);
      await formAnswer('sh.advancedFilter', { action: 'clear', range: 'A1:C6', criteria: '', copyTo: '', unique: false });
      expect(!(ed().sheet.hiddenRows ?? []).length, 'rows still hidden');
    }],
    ['sheet', 'sh.consolidate', 'sums two ranges by their row and column labels', async () => {
      await sheetFresh([['', 'Q1', 'Q2', '', '', 'Q2', 'Q3'], ['East', '1', '2', '', 'West', '10', '20'], ['West', '3', '4', '', 'North', '5', '6']]);
      await formAnswer('sh.consolidate', { func: 'sum', sources: 'A1:C3\nE1:G3', at: 'I1', topRow: true, leftColumn: true, links: false });
      expect(d('J1') === 'Q1' && d('L1') === 'Q3' && d('I3') === 'West' && d('K3') === '14' && d('L4') === '6', () => `${d('J1')} ${d('L1')} ${d('I3')} ${d('K3')} ${d('L4')}`);
    }],
  ];
}
