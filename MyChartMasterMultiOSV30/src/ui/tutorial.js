// Tutorial: a guided tour that runs the real app on ONE example — the "2025 monthly sales" table — from the start
// page through importing it, editing its data in the spreadsheet sheet (values, formulas, fill, formats, sort and
// filter), charting it as other kinds of chart, styling it, splitting it into sheet tabs with a chart each, the chart
// and data windows, the system clipboard and dropped files, saving, exporting and the finer print settings, and
// customizing the program.
//
// The example is a tab of its own (closed at the end without touching the user's charts); the settings it changes,
// the print settings included, are put back when it ends. While it runs, popups and windows open inside the main
// window (so a screen recording shows them). A card at the bottom right shows the step with previous / next, auto
// play, a chapter list and exit; the part of the window the step is about is outlined.
import { escapeHtml, pointerDrag } from './dom.js';
import { icon } from '../icons.js';
import { getLanguage, t } from '../i18n.js';
import { createTable } from '../domain/data/table.js';
import { PRINT_KEY } from '../domain/settings.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = (selector) => document.querySelector(selector);
async function until(test, timeout = 6000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    try { if (await test()) return true; } catch { /* not yet */ }
    await sleep(60);
  }
  return false;
}
const ko = () => getLanguage() !== 'en';

/** The one example the whole tour works on: the "2025 monthly sales" sample (12 months × 3 product lines). */
const EXAMPLE = 'monthly-sales';

export const CHAPTERS = ['start', 'open', 'data', 'types', 'style', 'sheets', 'windows', 'clipboard', 'files', 'customize'];

/**
 * Steps. The whole tour works on ONE example — the "2025 monthly sales" table (12 months × 3 product lines) — that
 * it imports, edits, charts, styles, splits into sheet tabs, copies, exports and prints. Every step puts the example
 * in the state it shows (so back, next and the chapter list work from anywhere). `target`: what the step outlines
 * (selector); `run(a)` puts the app in that state; `dwell`: how long auto play stays (ms).
 */
export const STEPS = [
  // ── start page
  { id: 'welcome', chapter: 'start', target: '.start-hero', dwell: 6000, run: (a) => a.start() },
  { id: 'home', chapter: 'start', target: '#menubar [data-home]', run: (a) => a.start() },
  { id: 'newChartCard', chapter: 'start', target: '.start-card.newchart', dwell: 5000, run: (a) => a.start() },
  { id: 'samplesCard', chapter: 'start', target: '.start-card.samples', run: (a) => a.start() },
  { id: 'recentCard', chapter: 'start', target: '.start-card.recent', run: (a) => a.start() },
  // ── the example: imported, then the chart view
  { id: 'importPreview', chapter: 'open', target: '.web-popup-import', dwell: 7500, async run(a) { await a.start(); await a.popup(() => a.app.importText(a.exampleCsv(), a.ko() ? '월별 매출.csv' : 'monthly-sales.csv'), 'import'); } },
  { id: 'example', chapter: 'open', target: '#view-host', dwell: 7000, run: (a) => a.example() },
  { id: 'stage', chapter: 'open', target: '.ch-stage', dwell: 6000, async run(a) { await a.example(); a.hover('.ch-canvas .mark'); } },
  { id: 'gallery', chapter: 'open', target: '.ch-gallery', run: (a) => a.example() },
  { id: 'inspector', chapter: 'open', target: '.ch-inspector', run: (a) => a.example() },
  // ── editing the example's data (the spreadsheet sheet in the main area)
  { id: 'sheetMain', chapter: 'data', target: '.ch-sheet-body', dwell: 6500, async run(a) { await a.grid(0); } },
  { id: 'sheetType', chapter: 'data', target: '.ch-sheet-body', dwell: 6500, async run(a) { const X = await a.grid(0); if (!X) return; X.select(1, 1); await sleep(400); await a.typeCell(X, '180'); } },
  { id: 'sheetFormula', chapter: 'data', target: '.ch-sheet-body', dwell: 8000, async run(a) {
    const X = await a.grid(1); if (!X) return; X.select(0, 4); await a.typeCell(X, a.ko() ? '합계' : 'Total'); X.select(1, 4); await a.typeCell(X, '=SUM(B2:D2', { hold: 1600 }); } },
  { id: 'sheetFill', chapter: 'data', target: '.ch-sheet-body', dwell: 7000, async run(a) {
    const X = await a.grid(2); if (!X) return; X.selectBox({ r0: 1, r1: 1, c0: 4, c1: 4 }); await sleep(700); X.selectBox({ r0: 1, r1: 12, c0: 4, c1: 4 }); await sleep(500); await X.run('fillDown'); } },
  { id: 'sheetFormat', chapter: 'data', target: '.ch-sheet-body', dwell: 7000, async run(a) {
    const X = await a.grid(3); if (!X) return; X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 4 }); await sleep(400); await X.run('formatThousands'); await sleep(300); await X.run('decimalLess'); await X.run('decimalLess'); await sleep(400);
    X.selectBox({ r0: 0, r1: 0, c0: 0, c1: 4 }); await X.run('bold'); await sleep(300); await X.run('alignCenter'); } },
  { id: 'sheetSort', chapter: 'data', target: '.ch-sheet-body', dwell: 7500, async run(a) {
    const X = await a.grid(4); if (!X) return; X.select(1, 4); await sleep(400); await X.run('sortDesc'); await sleep(900); await X.run('filter'); await sleep(300);
    const button = X.el().layer.querySelector('[data-filter-col="0"]'); if (button) X.openFilterMenu(0, button); } },
  { id: 'sheetFind', chapter: 'data', target: '.ch-sheet-body', dwell: 6000, async run(a) {
    const X = await a.grid(4); if (!X) return; await X.run('replace'); const box = X.el().find?.querySelector('[data-find="query"]'); if (!box) return;
    for (const ch of (a.ko() ? '월' : 'Jan')) { box.value += ch; box.dispatchEvent(new box.ownerDocument.defaultView.Event('input', { bubbles: true })); await sleep(140); } } },
  { id: 'dataStats', chapter: 'data', target: '.web-popup-datastats', dwell: 6000, async run(a) { await a.example(); await a.popup(() => a.app.run('dataStats'), 'datastats'); } },
  { id: 'mapping', chapter: 'data', target: '.ch-inspector', dwell: 7000, async run(a) { await a.grid(4); a.tab('data'); } },
  // ── chart types: the same example as other kinds of chart
  { id: 'typeLine', chapter: 'types', target: '.ch-gallery', dwell: 5500, async run(a) { await a.example(); await a.type('line'); } },
  { id: 'typeStacked', chapter: 'types', target: '.ch-stage', dwell: 5500, async run(a) { await a.example(); await a.type('stackedColumn'); } },
  { id: 'typeArea', chapter: 'types', target: '.ch-stage', dwell: 5500, async run(a) { await a.example(); await a.type('stackedArea'); } },
  { id: 'typeCombo', chapter: 'types', target: '.ch-stage', dwell: 6000, async run(a) { await a.example(); await a.type('combo'); } },
  { id: 'typeDonut', chapter: 'types', target: '.ch-stage', dwell: 6000, async run(a) { await a.example(); await a.type('donut'); } },
  // ── styling the example's chart
  { id: 'themeTiles', chapter: 'style', target: '.ins-row-stack', dwell: 7000, async run(a) {
    await a.example(); a.tab('style');
    for (const id of ['ember', 'pastel', 'midnight', 'classic']) { if (!a.app.state.docs.length) return; a.app.view?.api.inspector.onChartTheme(id); await sleep(900); } } },
  { id: 'pickElement', chapter: 'style', target: '.ins-picked', dwell: 7500, async run(a) {
    await a.example(); a.tab('style');
    a.app.view?.api.onMark({ series: 0, row: 3 }); await sleep(700);
    a.app.view?.api.inspector.onPointStyle('fill', '#e11d48', false); await sleep(600);
    a.app.view?.api.inspector.onPointStyle('strokeWidth', 2, false); a.app.view?.api.inspector.onPointStyle('stroke', '#111827', false); } },
  { id: 'titles', chapter: 'style', target: '.ch-inspector', dwell: 6000, async run(a) { await a.example(); a.tab('style'); } },
  { id: 'palette', chapter: 'style', target: '.web-popup-palette', dwell: 6000, async run(a) { await a.example(); await a.popup(() => a.app.run('paletteMenu'), 'palette'); } },
  { id: 'labels', chapter: 'style', target: '.ch-stage', dwell: 6000, async run(a) { await a.example(); a.option('dataLabels', true); } },
  { id: 'axes', chapter: 'style', target: '.ch-inspector', async run(a) { await a.example(); await a.type('combo'); a.tab('axes'); } },
  { id: 'series', chapter: 'style', target: '.ch-inspector', async run(a) { await a.example(); a.tab('series'); } },
  // ── sheet tabs: several sheets in the example's file, each with its own chart
  { id: 'sheetTabs', chapter: 'sheets', target: '.ch-sheet-tabs', dwell: 6000, run: (a) => a.example() },
  { id: 'sheetAdd', chapter: 'sheets', target: '.ch-sheet-tabs', dwell: 6000, async run(a) { await a.example(); await sleep(500); q('.ch-sheet-tabs [data-sheet-add]')?.click(); await sleep(400); } },
  { id: 'sheetQuarter', chapter: 'sheets', target: '.pane-grid', dwell: 7500, async run(a) { await a.sheets(2); } },
  { id: 'sheetShare', chapter: 'sheets', target: '.ch-stage', dwell: 7000, async run(a) { await a.sheets(3); } },
  { id: 'sheetSwitch', chapter: 'sheets', target: '.ch-sheet-tabs', dwell: 8000, async run(a) {
    await a.sheets(3);
    for (const i of [0, 1, 2, 0]) { await sleep(1300); if (!a.app.state.docs.length) return; q(`.ch-sheet-tabs [data-sheet-tab="${i}"]`)?.click(); } } },
  { id: 'sheetMenu', chapter: 'sheets', target: '.web-popup-menu', dwell: 6500, async run(a) {
    await a.sheets(3); const tab = q('.ch-sheet-tabs [data-sheet-tab="1"]'); if (!tab) return;
    const r = tab.getBoundingClientRect();
    await a.popup(() => tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 8 })), 'menu'); } },
  // ── windows: the chart in its own window, the data in its own window
  { id: 'chartWindow', chapter: 'windows', target: '.web-chart', cardTop: true, dwell: 7000, async run(a) { await a.example(); await a.chartWindow(); } },
  { id: 'chartWindowEdit', chapter: 'windows', target: '.web-chart', cardTop: true, dwell: 7000, async run(a) {
    await a.example(); await a.chartWindow(); await sleep(600); await a.type('line'); await sleep(900); a.option('dataLabels', true); } },
  { id: 'chartDock', chapter: 'windows', target: '#view-host', dwell: 5500, async run(a) { await a.example(); await a.chartWindow(); await sleep(700); a.app.closeChartWindow(); await sleep(300); } },
  { id: 'dataWindow', chapter: 'windows', target: '.web-sheet', cardTop: true, dwell: 7000, async run(a) { await a.dataWindow(); } },
  { id: 'dataDock', chapter: 'windows', target: '#view-host', dwell: 5500, async run(a) { if (!(await a.dataWindow())) return; await sleep(700); a.app.closeSheetWindow(); await sleep(300); } },
  // ── the system clipboard, dropped files, other file kinds
  { id: 'copyCells', chapter: 'clipboard', target: '.ch-sheet-body', dwell: 6500, async run(a) {
    const X = await a.grid(0); if (!X) return; X.selectBox({ r0: 0, r1: 12, c0: 0, c1: 3 }); await sleep(500); await X.run('copy'); } },
  { id: 'pasteCells', chapter: 'clipboard', target: '.ch-sheet-body', dwell: 7500, async run(a) {
    const X = await a.grid(0); if (!X) return; X.select(0, 4); await sleep(700); X.pasteText(a.targetsText()); await sleep(1200);
    a.tab('data'); const values = a.app.doc()?.chart.mapping.values ?? []; a.app.view?.api.inspector.onMapping({ values: [...new Set([...values, 4])] }); } },
  { id: 'copyChart', chapter: 'clipboard', target: '.web-popup-menu', dwell: 6500, async run(a) { await a.example(); await a.popup(() => a.app.openMenubarMenu('edit'), 'menu'); } },
  { id: 'dropFiles', chapter: 'clipboard', target: '.drop-overlay > div', dwell: 7000, async run(a) { await a.example(); a.app.showDropHint(true); } },
  { id: 'importFiles', chapter: 'clipboard', target: '#toolbar [data-command="importData"]', dwell: 6000, run: (a) => a.example() },
  // ── files: save, export, print
  { id: 'save', chapter: 'files', target: '#toolbar [data-command="save"]', run: (a) => a.example() },
  { id: 'export', chapter: 'files', target: '.web-popup-export', dwell: 7000, async run(a) { await a.example(); await a.popup(() => a.app.run('exportChart'), 'export'); } },
  { id: 'print', chapter: 'files', target: '.web-popup-print', dwell: 7000, async run(a) { await a.sheets(3); await a.popup(() => a.app.run('print'), 'print'); } },
  { id: 'printSetup', chapter: 'files', target: '.web-popup-print', dwell: 8000, async run(a) { await a.sheets(3); await a.popup(() => a.app.run('print'), 'print'); await a.printSetup(); } },
  // ── customize
  { id: 'theme', chapter: 'customize', target: '.split-button', dwell: 6000, async run(a) { await a.example(); for (const theme of ['dark', 'light']) { a.app.updateSettings({ theme }); await sleep(1200); } } },
  { id: 'layout', chapter: 'customize', target: '#view-host', dwell: 7000, async run(a) {
    await a.example(); a.app.updateSettings({ dataMain: false }); await sleep(1300); a.app.updateSettings({ paneLayout: 'grid-right' }); await sleep(1300); a.app.updateSettings({ dataMain: true, paneLayout: 'grid-bottom' }); } },
  { id: 'settings', chapter: 'customize', target: '.web-popup-settings', async run(a) { await a.example(); await a.popup(() => a.app.popups.open('settings', { tab: 'charts' }), 'settings'); } },
  { id: 'help', chapter: 'customize', target: '#menubar [data-menu="help"]', run: (a) => a.example() },
  { id: 'finish', chapter: 'customize', target: '#menubar [data-menu="help"]', run: (a) => a.example() },
];

export class Tutorial {
  constructor(app, layer) {
    this.app = app;
    this.layer = layer;
    this.index = 0;
    this.active = false;
    this.busy = false;
    this.autoplay = false;
    this.timer = null;
    this.card = { right: 18, bottom: 34 };
  }

  state() {
    return { active: this.active, index: this.index, busy: this.busy, autoplay: this.autoplay, total: STEPS.length, id: STEPS[this.index]?.id };
  }

  /** Everything a step's `run` uses. */
  helpers() {
    const app = this.app;
    const tutorial = this;
    const L = () => (ko() ? 'ko' : 'en');
    const built = () => app.samples().find((x) => x.id === EXAMPLE)?.build(L());
    /** The example's numbers: { months, lines, rows } (rows = [month, a, b, c]). */
    const data = () => { const b = built(); return { columns: b.table.columns.map((c) => c.name), rows: b.table.rows }; };
    /** Puts the print settings back to the user's (the print steps change them). */
    const restorePrint = () => {
      try { if (tutorial.savedPrint == null) globalThis.localStorage?.removeItem(PRINT_KEY); else globalThis.localStorage?.setItem(PRINT_KEY, tutorial.savedPrint); } catch { /* storage off */ }
    };
    const helpers = {
      app,
      async start() { if (!tutorial.active) return; await tutorial.closeAll(); helpers.calm(); app.showStartPage(true); await sleep(250); },
      /** What a step may have left open: the chart window, the data window, the drop hint, the print settings. */
      calm() {
        app.showDropHint?.(false);
        if (app.chartOpen?.()) app.closeChartWindow();
        restorePrint();
      },
      /** The example as CSV (what the import step brings in). */
      exampleCsv() {
        const { columns, rows } = data();
        return `${[columns, ...rows].map((row) => row.join(',')).join('\n')}\n`;
      },
      /** A target column for the paste step, as copied from another program (tab-separated). */
      targetsText() {
        const { rows } = data();
        return [ko() ? '목표' : 'Target', ...rows.map((r) => Math.round((Number(r[1]) + Number(r[2]) + Number(r[3])) / 10) * 10 + 20)].join('\r\n');
      },
      /**
       * The tour's example — "2025 monthly sales" — opened once and kept for the tour. Every step starts from its
       * first look: one sheet, no edits (the steps' own changes are undone).
       */
      async example({ keepSheet = false } = {}) {
        if (!tutorial.active) return null;
        await tutorial.closeAll();
        helpers.calm();
        if (!keepSheet && app.sheetOpen()) app.closeSheetWindow();
        let doc = app.state.docs.find((d) => d.tourExample);
        if (!doc) {
          doc = await app.openSample(EXAMPLE);
          if (doc) { doc.tourExample = true; tutorial.docs.add(doc.id); doc.renamePage(0, ko() ? '월별 매출' : 'Monthly'); doc.dirty = false; app.refreshView(); }
        } else if (app.state.active !== doc.id || app.state.showStart) {
          app.activate(doc.id);
        }
        if (!doc) return null;
        let changed = false;
        if (doc.activePage !== 0) { app.selectSheet(0); changed = true; }
        while (doc.pages.length > 1) { doc.removePage(doc.pages.length - 1); changed = true; }
        if (doc.undoStack.length) { while (doc.undo()) { /* back to the start */ } changed = true; }
        // Nothing picked on the chart (a step may have picked a bar), the panel on its first tab.
        if (doc.selection.part || doc.selection.series != null) { doc.selection.part = null; doc.selection.series = null; changed = true; }
        app.setInspectorTab('data');
        if (changed || doc.redoStack.length) { doc.undoStack = []; doc.redoStack = []; app.refreshView(); }
        await until(() => app.view);
        await sleep(150);
        return doc;
      },
      /**
       * The example with its sheet tabs: 2 adds "by quarter" (the months summed per quarter, as a stacked column
       * chart), 3 also "by product line" (the year's total per line, as a donut). The last one is shown.
       */
      async sheets(count = 3) {
        const doc = await helpers.example();
        if (!doc) return null;
        const { columns, rows } = data();
        const lines = columns.slice(1);
        const quarters = [0, 1, 2, 3].map((q) => [ko() ? `${q + 1}분기` : `Q${q + 1}`, ...lines.map((_, k) => rows.slice(q * 3, q * 3 + 3).reduce((sum, r) => sum + Number(r[k + 1]), 0))]);
        const quarterName = ko() ? '분기별' : 'By quarter';
        const shareName = ko() ? '제품별 비중' : 'By line';
        doc.addPage({ name: quarterName, table: createTable([ko() ? '분기' : 'Quarter', ...lines], quarters),
          chart: { type: 'stackedColumn', title: ko() ? '2025년 분기별 매출' : 'Sales by quarter 2025', subtitle: doc.chart.subtitle, options: { ...doc.chart.options, dataLabels: true } } }, { at: 1, select: false });
        if (count >= 3) {
          doc.addPage({ name: shareName, table: createTable([ko() ? '제품군' : 'Line', ko() ? '연간 매출' : 'Year'], lines.map((name, k) => [name, rows.reduce((sum, r) => sum + Number(r[k + 1]), 0)])),
            chart: { type: 'donut', title: ko() ? '제품군별 연간 매출 비중' : 'Share of the year by line', options: { ...doc.chart.options, dataLabels: true, legend: 'right' } } }, { at: 2, select: false });
        }
        app.selectSheet(count - 1);
        await sleep(250);
        return doc;
      },
      async type(id) { if (tutorial.active) app.setChartType(id); await sleep(400); },
      /**
       * The example's data in the main area (the spreadsheet sheet), with the work of the earlier data steps done again
       * up to `stage` (the example starts from its first look at every step): 1 a typed value, 2 a total column with a
       * formula, 3 filled down, 4 formatted. Returns the sheet's test hooks.
       */
      async grid(stage = 0) {
        const doc = await helpers.example();
        if (!tutorial.active || !doc) return null;
        const frame = () => q('.ch-sheet-frame')?.contentWindow?.__mychartmasterSheet;
        await until(() => frame()?.S.docId === doc.id && frame()?.S.connected !== false, 10000);
        const X = frame();
        if (!X) return null;
        return helpers.stages(X, stage);
      },
      /** The data window (a frame of the main window while the tour runs) on the example, at `stage`. */
      async dataWindow(stage = 4) {
        const doc = await helpers.example({ keepSheet: true });
        if (!tutorial.active || !doc) return null;
        if (!app.sheetOpen() || !app.sheetFrame()) { if (app.sheetOpen()) app.closeSheetWindow(); app.openSheetWindow(); }
        await until(() => app.sheetFrame()?.__mychartmasterSheet?.S.docId === doc.id, 10000);
        const X = app.sheetFrame()?.__mychartmasterSheet;
        if (!X) return null;
        return helpers.stages(X, stage);
      },
      async stages(X, stage) {
        X.resetView();
        const put = (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); };
        if (stage >= 1) put(1, 1, '180');
        if (stage >= 2) { put(0, 4, ko() ? '합계' : 'Total'); put(1, 4, '=SUM(B2:D2)'); }
        if (stage >= 3) { X.selectBox({ r0: 1, r1: 12, c0: 4, c1: 4 }); await X.run('fillDown'); }
        if (stage >= 4) { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 4 }); await X.run('formatThousands'); await X.run('decimalLess'); await X.run('decimalLess'); X.selectBox({ r0: 0, r1: 0, c0: 0, c1: 4 }); await X.run('bold'); await X.run('alignCenter'); }
        X.select(1, 0);
        await sleep(200);
        return X;
      },
      /** The chart in its own window (a frame while the tour runs). */
      async chartWindow() {
        if (!tutorial.active) return;
        if (!app.chartOpen()) await app.openChartWindow();
        await until(() => q('.web-chart iframe')?.contentDocument?.querySelector('.ch-stage svg'), 10000);
        await sleep(300);
      },
      /** The finer print settings, set one by one in the open print window. */
      async printSetup() {
        const P = () => q('.web-popup-print iframe')?.contentDocument;
        if (!(await until(() => P()?.querySelector('.pp-stage svg'), 8000))) return;
        const step = async (fn) => { if (!tutorial.active || !P()) return; fn(P()); await sleep(650); };
        const fire = (e, ...types) => { for (const type of types) e.dispatchEvent(new e.ownerDocument.defaultView.Event(type, { bubbles: true })); };
        const sel = (k, v) => step((d) => { const e = d.querySelector(`select[data-print="${k}"]`); if (e) { e.value = v; fire(e, 'change'); } });
        const num = (k, v) => step((d) => { const e = d.querySelector(`.stepper[data-stepper="print:${k}"] .stepper-value`); if (e) { e.value = String(v); fire(e, 'input', 'change'); } });
        const tog = (k, v) => step((d) => { const e = d.querySelector(`[data-print-toggle="${k}"]`); if (e) { e.checked = v; fire(e, 'change'); } });
        const text = (k, v) => step((d) => { const e = d.querySelector(`[data-print-text="${k}"]`); if (e) { e.value = v; fire(e, 'input', 'change'); } });
        await step((d) => d.querySelector('[data-print-seg="orientation"][data-value="landscape"]')?.click());
        await sel('margin', 'custom'); await num('marginTop', 20);
        await sel('fit', 'scale'); await num('scale', 90);
        await tog('includeData', true);
        await text('watermark', ko() ? '사내용' : 'Internal');
      },
      /** Types into the selected cell one character at a time (as a person would), then Enter unless `hold` (ms) keeps it open. */
      async typeCell(X, text, { hold = 0 } = {}) {
        if (!X) return;
        X.beginEdit('enter', '');
        for (let i = 1; i <= text.length; i++) { if (!tutorial.active) return; X.editText(text.slice(0, i)); await sleep(110); }
        if (hold) { await sleep(hold); X.editText(`${text}${text.startsWith('=') ? ')' : ''}`); await sleep(300); }
        X.commitEdit({ move: [1, 0] });
        await sleep(200);
      },
      /** A chart the step made: closed with the tour's own charts at the end. */
      track(id) { if (id) tutorial.docs.add(id); },
      tab(id) { app.setInspectorTab(id); },
      option(key, value) { app.setOption(key, value); },
      hover(selector) { const el = q(selector); if (el) el.classList.add('hover'); },
      popup(open, kind) { if (!tutorial.active) return Promise.resolve(); Promise.resolve(open()).catch(() => {}); return until(() => q(`.web-popup-${kind}`) && getComputedStyle(q(`.web-popup-${kind}`)).visibility !== 'hidden'); },
      closeMenus: () => tutorial.closeAll(),
      ko,
    };
    app.actions = window.__mychartmaster?.actions;
    return helpers;
  }

  async closeAll() {
    await this.app.popups.closeAll();
    for (const el of document.querySelectorAll('.web-popup')) el.remove();
    for (const el of document.querySelectorAll('.web-popup-shield')) el.remove();
    this.app.popups.frames.clear();
  }

  async start({ autoplay = false, index = 0 } = {}) {
    if (this.active) { this.go(index); return; }
    this.active = true;
    this.autoplay = autoplay;
    // Remember what the tour changes, to put it back at the end.
    this.saved = { ...this.app.settings() };
    this.savedActive = this.app.state.active;
    this.savedStart = this.app.state.showStart;
    try { this.savedPrint = globalThis.localStorage?.getItem(PRINT_KEY) ?? null; } catch { this.savedPrint = null; }
    // The tour walks the chart layout (gallery, stage, inspector); the workbook layout comes back at the end.
    if (this.saved.workbook) this.app.updateSettings({ workbook: false });
    this.app.popups.inline = true;
    this.docs = new Set();
    await this.closeAll();
    this.layer.classList.add('active');
    this.go(index);
  }

  async stop() {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.active = false;
    this.autoplay = false;
    // A step still running (opening its sample, a popup …) finishes first; its helpers stop early once the tour is over.
    await this.running?.catch(() => {});
    this.running = null;
    await this.closeAll();
    if (this.app.sheetOpen?.()) this.app.closeSheetWindow();
    if (this.app.chartOpen?.()) this.app.closeChartWindow();
    this.app.showDropHint?.(false);
    try { if (this.savedPrint == null) globalThis.localStorage?.removeItem(PRINT_KEY); else globalThis.localStorage?.setItem(PRINT_KEY, this.savedPrint); } catch { /* storage off */ }
    this.app.popups.inline = false;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
    for (const id of this.docs ?? []) {
      const doc = this.app.state.docs.find((item) => item.id === id);
      if (doc) await this.app.closeDoc(doc, { force: true });
    }
    this.docs = new Set();
    this.demoId = null;
    const restore = { ...this.saved, tutorialDone: true, tutorialOffered: true };
    this.app.updateSettings(restore);
    const back = this.app.state.docs.find((item) => item.id === this.savedActive);
    // Back to what was on screen before the tour: the user's chart (its view mounted again; the tour may have shown the
    // start page or closed the view of its own sample) or the start page. Never an empty work area.
    if (back && !this.savedStart) this.app.activate(back.id);
    else { if (back) this.app.state.active = back.id; this.app.showStartPage(true); }
    this.app.notify('success', t('tutorial.ended'));
  }

  next() { if (this.index < STEPS.length - 1) this.go(this.index + 1); else this.stop(); }
  prev() { if (this.index > 0) this.go(this.index - 1); }

  async go(index) {
    clearTimeout(this.timer);
    this.index = Math.max(0, Math.min(STEPS.length - 1, index));
    const step = STEPS[this.index];
    this.busy = true;
    this.draw(step);
    try {
      // Kept so that stop() can wait for a step still running before it puts the screen back.
      this.running = Promise.resolve(step.run(this.helpers()));
      await this.running;
    } catch (error) {
      console.error('tutorial step', step.id, error);
    }
    await sleep(350);
    if (!this.active || STEPS[this.index] !== step) return;
    this.busy = false;
    this.draw(step);
    if (this.autoplay) {
      this.timer = setTimeout(() => {
        if (!this.active || !this.autoplay) return;
        if (this.index < STEPS.length - 1) this.next();
      }, step.dwell ?? 4200);
    }
  }

  /** The card and the outline of the step's target. */
  draw(step) {
    const chapter = step.chapter;
    const chapterSteps = STEPS.filter((s) => s.chapter === chapter);
    const target = q(step.target);
    let outline = '';
    if (target) {
      // 4 px around the target, but always inside the window: a target at an edge (the workspace, a side
      // panel, the start page) would otherwise have part of the outline outside it.
      const r = target.getBoundingClientRect();
      // Every edge is clamped, so a target scrolled out of a narrow window still gets a small outline at the edge.
      const M = 4; const MIN = 12;
      const clamp = (value, max) => Math.min(Math.max(value, M), max - M);
      let left = clamp(r.left - 4, window.innerWidth); let top = clamp(r.top - 4, window.innerHeight);
      const right = clamp(r.right + 4, window.innerWidth); const bottom = clamp(r.bottom + 4, window.innerHeight);
      left = Math.min(left, right - MIN); top = Math.min(top, bottom - MIN);
      outline = `<div class="tour-outline" style="left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px"></div>`;
    }
    this.layer.innerHTML = `${outline}
      <div class="tour-card" role="dialog" aria-label="${escapeHtml(t('tutorial.title'))}" style="${step.cardTop ? 'right:18px;top:118px' : `right:${this.card.right}px;bottom:${this.card.bottom}px`}">
        <div class="tour-head" data-tour-drag title="${escapeHtml(t('tutorial.drag'))}">${icon('tutorial')}<b>${escapeHtml(t('tutorial.title'))}</b>
          <span class="tour-chapter">${escapeHtml(t(`tutorial.chapter.${chapter}`))} · ${chapterSteps.indexOf(step) + 1}/${chapterSteps.length}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="stop" title="${escapeHtml(t('tutorial.stop'))}" aria-label="${escapeHtml(t('tutorial.stop'))}">${icon('close')}</button></div>
        <div class="tour-progress"><i style="width:${((this.index + 1) / STEPS.length) * 100}%"></i></div>
        <h3>${escapeHtml(t(`tutorial.${step.id}.title`))}</h3>
        <p>${escapeHtml(t(`tutorial.${step.id}.text`))}</p>
        <div class="tour-foot">
          <select data-icon="tutorial" data-tour-chapter title="${escapeHtml(t('tutorial.chapters'))}" aria-label="${escapeHtml(t('tutorial.chapters'))}">${CHAPTERS.map((id) => `<option value="${id}" ${id === chapter ? 'selected' : ''}>${escapeHtml(t(`tutorial.chapter.${id}`))}</option>`).join('')}</select>
          <span class="tour-count">${this.index + 1} / ${STEPS.length}${this.busy ? ' …' : ''}</span>
          <span class="grow"></span>
          <button class="icon-button" data-tour="prev" title="${escapeHtml(t('tutorial.prev'))}" aria-label="${escapeHtml(t('tutorial.prev'))}" ${this.index === 0 ? 'disabled' : ''}>${icon('stepBack')}</button>
          <button class="icon-button ${this.autoplay ? 'active' : ''}" data-tour="play" title="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}" aria-label="${escapeHtml(t(this.autoplay ? 'tutorial.pause' : 'tutorial.play'))}">${icon(this.autoplay ? 'pause' : 'play')}</button>
          <button class="button primary small" data-tour="next" title="${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}">${escapeHtml(t(this.index === STEPS.length - 1 ? 'tutorial.done' : 'tutorial.next'))}${icon('stepForward')}</button>
        </div>
      </div>`;
    this.layer.onclick = (event) => {
      const button = event.target.closest('[data-tour]');
      if (!button || button.disabled) return;
      const actionName = button.dataset.tour;
      if (actionName === 'next') this.next();
      else if (actionName === 'prev') this.prev();
      else if (actionName === 'stop') this.stop();
      else if (actionName === 'play') { this.autoplay = !this.autoplay; if (this.autoplay && !this.busy) this.next(); else this.draw(STEPS[this.index]); }
    };
    this.layer.onchange = (event) => {
      if (event.target.matches('[data-tour-chapter]')) this.go(STEPS.findIndex((s) => s.chapter === event.target.value));
    };
    this.layer.onpointerdown = (event) => {
      if (!event.target.closest('[data-tour-drag]') || event.target.closest('button')) return;
      const { right, bottom } = this.card;
      const card = this.layer.querySelector('.tour-card');
      pointerDrag(event, {
        move: (dx, dy) => { this.card = { right: Math.max(0, right - dx), bottom: Math.max(0, bottom - dy) }; card.style.right = `${this.card.right}px`; card.style.bottom = `${this.card.bottom}px`; },
      });
    };
  }
}

