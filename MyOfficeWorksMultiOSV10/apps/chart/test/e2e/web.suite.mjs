// The web E2E cases: the web build in headless Edge (test/e2e/web.harness.mjs), run by scripts/test.mjs (npm test,
// category "web"). Every user-visible feature has a case (test/e2e/features.mjs lists the features and the cases
// that prove them; the last case checks that every feature is covered and passed). commandCases() adds one case per
// chart command (each chart type, chart theme, palette, background and legend command) with what it must change.
//
//   npm test -- --only web                     every case
//   MYCHARTMASTER_E2E_ONLY=<regex> npm test -- --only web    only the cases whose "group name" matches
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURES } from './features.mjs';
import { createTable } from '../../src/domain/data/table.js';
import { exportData, toXlsx } from '../../src/domain/data/exporters.js';
import { importSheets } from '../../src/domain/data/importers.js';
import { readZip, writeZip } from '../../src/domain/data/zip.js';
import { CHART_GROUPS, CHART_TYPES } from '../../src/domain/chart/types.js';
import { CHART_THEMES, contrastRatio } from '../../src/domain/chart/palettes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..').replace(/^([a-z]):/, (_, d) => `${d.toUpperCase()}:`);
const out = path.join(root, 'test-results', 'web');
const CHART_COUNT = CHART_TYPES.length;

/** The app of the running case (scripts/test.mjs passes the WebApp to each case). */
let app = null;
const E = (expr) => app.eval(expr);
const run = (body) => app.run(body);
const page = { get errors() { return app.page.errors; }, get console() { return app.page.console; }, screenshot: (file) => app.page.screenshot(file) };
const assert = (ok, message) => { if (!ok) throw new Error(message); };

const CASES = [];
const test = (id, name, fn) => CASES.push({ id, name, fn });
// The chart window too: a menu case that ran every item (View › Panels) may have left it open.
const closeAll = () => run(`await A.popups.closeAll(); for (const el of qa('.web-popup, .web-popup-shield')) el.remove(); A.popups.frames.clear(); A.actions.closeChartWindow(); for (const el of qa('.web-chart')) el.remove(); for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true }); return true;`);
const openSample = (id) => run(`A.actions.openSample('${id}'); await until(() => svg()); await sleep(150); return marks();`);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

// ───────────────────────── start page and window chrome

test('start.cards', 'Start page shows every card; the program card is fixed', async () => {
  const r = await run(`A.actions.showStartPage(true); await sleep(300);
    return { cards: qa('.start-board > .start-card').map((x) => x.dataset.card), hero: !!q('.fixed-hero'), heroHandle: !!q('.fixed-hero .card-handle, .fixed-hero .card-resize'), heroInBoard: !!q('.start-board .start-hero'), samples: qa('[data-start="sample"]').length, types: qa('[data-start="new-chart"]').length };`);
  for (const id of ['newchart', 'recent', 'actions', 'samples', 'background']) assert(r.cards.includes(id), `card ${id} missing`);
  assert(!r.cards.includes('theme'), 'the start page has no theme card (the user asked for it to go)');
  assert(r.hero && !r.heroHandle && !r.heroInBoard, 'program card must be fixed (no handle / resize, outside the board)');
  assert(r.samples === 30, `${r.samples} sample tiles`);
  assert(r.types === CHART_COUNT, `${r.types} new-chart tiles`);
});

test('start.arrange', 'Start page cards move and Arrange puts them back', async () => {
  const r = await run(`q('[data-start="arrange"]').click(); await sleep(300); return !!q('.start-card[data-card="recent"]').style.gridColumn;`);
  assert(r, 'cards have no grid place');
});

test('start.background', 'Twenty-four moving chart backgrounds; choosing one draws it', async () => {
  const r = await run(`const chips = qa('[data-start="animation"]'); const kinds = chips.map((x) => x.dataset.value);
    // The newest four draw something (the canvas is not one flat colour).
    const drawn = {};
    for (const kind of ['streams', 'sunburst', 'gantt', 'network']) {
      q('[data-start="animation"][data-value="' + kind + '"]').click(); await sleep(400);
      const cv = q('#start-page .start-bg'); const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      const seen = new Set(); for (let i = 0; i < data.length; i += 4 * 97) seen.add(data[i] + ',' + data[i + 1] + ',' + data[i + 2]);
      drawn[kind] = seen.size;
    }
    q('[data-start="animation"][data-value="sankey"]').click(); await sleep(500);
    return { kinds, drawn, current: A.state.settings.animation, canvas: !!q('#start-page .start-bg') };`);
  for (const [kind, colours] of Object.entries(r.drawn)) assert(colours > 3, `background ${kind} draws nothing (${colours} colours)`);
  assert(r.kinds.length === 24, `${r.kinds.length} backgrounds`);
  for (const k of ['bars', 'lines', 'pies', 'candles', 'heatmap', 'sankey', 'dashboard']) assert(r.kinds.includes(k), `background ${k}`);
  assert(r.current === 'sankey' && r.canvas, 'background not chosen');
});

test('start.newChart', 'A new-chart tile opens a chart of that type with data', async () => {
  const r = await run(`q('[data-start="new-chart"][data-value="radar"]').click(); await until(() => svg()); await sleep(200); return { type: doc().chart.type, rows: doc().table.rows.length, marks: marks(), tab: qa('.tab').length };`);
  assert(r.type === 'radar' && r.rows > 2 && r.marks > 0 && r.tab === 1, JSON.stringify(r));
  await closeAll();
});

test('chrome.menus', 'Title row: brand, Home and 6 menus; every menu opens with labelled items', async () => {
  await openSample('monthly-sales');
  const r = await run(`const names = qa('#menubar [data-menu]').map((b) => b.dataset.menu); const bad = [];
    for (const name of names) { A.actions.openMenubarMenu(name); const d = await until(() => pop('menu')?.querySelector('.menu-item')); for (const it of d.querySelectorAll('.menu-item')) if (/^[a-z]+\\.[a-zA-Z.:-]+$/.test(it.textContent.trim())) bad.push(it.textContent.trim()); await A.popups.closeAll(); }
    const iconless = qa('#menubar .menubar-item').filter((b) => !(b.querySelector('.icon')?.getBoundingClientRect().width > 0)).map((b) => b.dataset.menu || 'home');
    return { names, bad, iconless, home: !!q('#menubar [data-home]'), brand: q('.app-brand-name')?.textContent };`);
  assert(r.names.join(',') === 'file,edit,view,data,chart,help', r.names.join(','));
  assert(r.home && r.brand === 'MyChartMaster', 'brand / home');
  assert(!r.bad.length, `raw keys in menus: ${r.bad.slice(0, 5)}`);
  // Menus always show their icons (a narrow window drops the names, never the icons).
  assert(!r.iconless.length, `menu bar items without an icon: ${r.iconless}`);
});

test('chrome.menuHover', 'Menus open without clicking again: pointing along the bar switches menus, ← / → step to the next menu, F10 opens the first, a submenu opens on hover', async () => {
  const r = await run(`await A.popups.closeAll(); const out = {};
    const names = qa('#menubar [data-menu]').map((b) => b.dataset.menu);
    const hover = (name) => { const b = q('#menubar [data-menu="' + name + '"]').getBoundingClientRect(); document.dispatchEvent(new PointerEvent('pointermove', { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, bubbles: true })); };
    const isOpen = (name) => until(() => A.state.openMenu === name && pop('menu')?.querySelector('.popup-menu .menu-item'), 4000).then(() => true).catch(() => 'open: ' + A.state.openMenu);
    A.actions.openMenubarMenu(names[0]); out.first = await isOpen(names[0]);
    hover(names[1]); out.hover = await isOpen(names[1]);
    hover(names[2]); out.hover2 = await isOpen(names[2]);
    const press = (k) => pop('menu').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    press('ArrowRight'); out.right = await isOpen(names[3]);
    press('ArrowLeft'); out.left = await isOpen(names[2]);
    await A.popups.closeAll(); await until(() => !A.state.openMenu, 3000).catch(() => null);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', bubbles: true })); out.f10 = await isOpen(names[0]);
    // The File menu's sample charts open on hover alone.
    const D = pop('menu'); const row = D.querySelector('.popup-menu[data-level="0"] .menu-item.has-sub:not([disabled])');
    row?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    out.subHover = await until(() => D.querySelector('.popup-menu[data-level="1"]'), 3000).then(() => true).catch(() => 'no submenu (' + Boolean(row) + ')');
    await A.popups.closeAll();
    return out;`);
  for (const [k, v] of Object.entries(r)) assert(v === true, `${k}: ${v}`);
});

test('chrome.toolbar','Toolbar: coloured icons only (no text), nothing clipped at the minimum width, no sideways scroll', async () => {
  const r = await run(`const min = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-width'));
    const buttons = qa('#toolbar .tool-button'); const tones = qa('#toolbar .icon[data-tone]').length;
    const bar = q('#toolbar').getBoundingClientRect(); const clipped = buttons.filter((b) => b.getBoundingClientRect().right > bar.right + 1).length;
    return { min, all: buttons.map((b) => b.dataset.command).join(' '), count: buttons.length, tones, plain: buttons.filter((b) => b.dataset.command !== 'language' && !b.querySelector('.icon[data-tone]')).map((b) => b.dataset.command || b.className), clipped, labelled: buttons.filter((b) => b.textContent.trim() || b.querySelector('span:not(.icon)')).map((b) => b.dataset.command + ':' + b.textContent.trim()), untitled: buttons.filter((b) => !b.title || !b.getAttribute('aria-label')).map((b) => b.dataset.command), scroll: document.documentElement.scrollWidth - innerWidth };`);
  // Every button has a coloured icon; the language button shows the flag of the other language.
  // The tutorial lives in the Help menu only (keeps the toolbar narrow); About stays on the toolbar, last.
  assert(r.count >= 30 && !r.plain.length && r.all.split(' ').includes('theme') && r.all.split(' ').includes('themeMenu'), `${r.count} buttons, ${r.tones} coloured; plain: ${r.plain}; all: ${r.all}`);
  assert(!r.all.split(' ').includes('tutorial') && r.all.split(' ').at(-1) === 'about', `tutorial off and About last on the toolbar: ${r.all}`);
  assert(r.min >= 900, `min width ${r.min}`);
  assert(!r.clipped && r.scroll <= 0, `clipped ${r.clipped}, scroll ${r.scroll}`);
  assert(!r.labelled.length, `toolbar buttons with text: ${r.labelled}`);
  assert(!r.untitled.length, `toolbar buttons without a tooltip or name: ${r.untitled}`);
});

test('chrome.panels', 'Panel buttons fold the gallery, grid and inspector; splitters resize', async () => {
  const r = await run(`const need = (sel) => { const e = q(sel); if (!e) throw new Error('missing ' + sel); return e; };
    const fold = (cmd) => { need('#menubar [data-command="' + cmd + '"]').click(); };
    const where = () => JSON.stringify({ docs: A.state.docs.length, view: A.state.view?.kind ?? A.state.view, start: !!q('.start-board'), cls: [...(q('#workspace, main, .workspace')?.children ?? [])].map((e) => e.className).join('|') });
    if (!q('.ch-view')) throw new Error('no chart view before folding ' + where());
    fold('leftPanel'); fold('rightPanel'); fold('bottomPanel'); await sleep(200);
    if (!q('.ch-view')) throw new Error('no chart view after folding ' + where());
    const folded = ['fold-left', 'fold-right', 'fold-bottom'].every((c) => q('.ch-view').classList.contains(c));
    need('.rail-left [data-fold]').click(); need('.rail-right [data-fold]').click(); need('.pane-grid [data-fold]').click(); await sleep(200);
    const open = !['fold-left', 'fold-right', 'fold-bottom'].some((c) => q('.ch-view').classList.contains(c));
    const split = q('[data-split="left"]').getBoundingClientRect(); const before = A.state.settings.leftWidth;
    split.dispatchEvent?.call; const s = q('[data-split="left"]');
    s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: split.x + 2, clientY: split.y + 50, button: 0 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: split.x + 62, clientY: split.y + 50 }));
    window.dispatchEvent(new PointerEvent('pointerup', {}));
    return { folded, open, grew: A.state.settings.leftWidth - before };`);
  assert(r.folded, 'panels did not fold');
  assert(r.open, 'panels did not unfold from their rails');
  assert(r.grew >= 50, `splitter moved ${r.grew}`);
  await run(`A.actions.updateSettings({ leftWidth: 220 }); return 1;`);
});

test('popups.all', 'Every popup opens in the shared frame with a title and buttons', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const out = {};
    for (const [cmd, kind] of [['exportChart', 'export'], ['print', 'print'], ['paletteMenu', 'palette'], ['dataStats', 'datastats'], ['settings', 'settings'], ['about', 'about'], ['recent', 'recent']]) {
      A.run(cmd); const d = await until(() => pop(kind)?.querySelector('.popup-body') && pop(kind)).catch(() => { throw new Error('popup ' + kind + ' did not open'); }); await sleep(200);
      out[kind] = { title: !!d.querySelector('#popup-title'), close: !!d.querySelector('[data-action="close"]'), icons: d.querySelectorAll('.icon').length };
      await A.popups.closeAll();
    }
    A.popups.open('settings', { tab: 'charts' }); await until(() => pop('settings')?.querySelector('.stepper')); let d = pop('settings'); out.settingsTabs = d.querySelectorAll('[data-action="tab"]').length; out.steppers = d.querySelectorAll('.stepper').length; await A.popups.closeAll();
    return out;`);
  for (const kind of ['export', 'print', 'palette', 'datastats', 'settings', 'about', 'recent']) assert(r[kind]?.title && r[kind]?.close && r[kind]?.icons > 2, `${kind}: ${JSON.stringify(r[kind])}`);
  assert(r.settingsTabs >= 10 && r.steppers >= 3, `settings tabs ${r.settingsTabs}, steppers ${r.steppers}`);
});

// ───────────────────────── charts

test('chart.types', 'Every one of the 108 types draws from the gallery', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const types = qa('.ch-gallery [data-chart-type]').map((b) => b.dataset.chartType); const bad = [];
    for (const id of types) { q('.ch-gallery [data-chart-type="' + id + '"]').click(); await sleep(30); if (doc().chart.type !== id || !svg()) bad.push(id + ':none'); }
    return { count: types.length, bad, groups: qa('.ch-group').length };`);
  assert(r.count === CHART_COUNT && r.groups === 9, `${r.count} types in ${r.groups} groups`);
  assert(!r.bad.length, r.bad.join(' '));
  await closeAll();
  // Each type on the data it is made for (its sample) draws marks and no message.
  const s = await run(`const bad = []; for (const id of A.domain.SAMPLES.map((x) => x.id)) { A.actions.openSample(id); await until(() => svg()); if (!marks()) bad.push(id); await A.actions.closeDoc(doc(), { force: true }); } return bad;`);
  assert(!s.length, `no marks: ${s.join(' ')}`);
});

test('chart.tips', 'Pointing at a mark shows its value', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const m = q('.ch-canvas .mark.bar'); const box = m.getBoundingClientRect();
    m.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 })); await sleep(50);
    return { shown: !q('.ch-tip').hidden, text: q('.ch-tip').textContent, hover: m.classList.contains('hover') };`);
  assert(r.shown && /:\s*\d/.test(r.text) && r.hover, JSON.stringify(r));
});

test('chart.legend', 'A legend click hides a series and a second click shows it', async () => {
  const r = await run(`const before = marks(); q('.ch-canvas [data-legend="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(100);
    const hidden = marks(); const off = doc().chart.options.hidden.includes(1);
    q('.ch-canvas [data-legend="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(100);
    return { before, hidden, off, after: marks() };`);
  assert(r.off && r.hidden < r.before && r.after === r.before, JSON.stringify(r));
});

test('chart.select', 'Clicking a bar selects its series and goes to its row in the grid', async () => {
  const r = await run(`const m = qa('.ch-canvas .mark.bar').find((x) => x.dataset.s === '2' && x.dataset.r === '4');
    m.dispatchEvent(new MouseEvent('click', { bubbles: true })); await sleep(100);
    return { series: doc().selection.series, row: A.view().grid.active.row, selected: qa('.ch-canvas .mark.selected').length };`);
  assert(r.series === 2 && r.row === 4 && r.selected === 12, JSON.stringify(r));
});

test('chart.titleEdit', 'Double-clicking the title edits it', async () => {
  const r = await run(`q('.ch-canvas .chart-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await until(() => pop('prompt')?.querySelector('input, textarea')); const d = pop('prompt'); const input = d.querySelector('input, textarea');
    input.value = 'Our sales'; input.dispatchEvent(new Event('input', { bubbles: true })); d.querySelector('[data-action="prompt-apply"]').click();
    await until(() => doc().chart.title === 'Our sales'); await sleep(100); return q('.ch-canvas .chart-title').textContent;`);
  assert(r === 'Our sales', r);
});

test('chart.zoom', 'Zoom in, out, fit and Ctrl+wheel change the picture size; the chart bar shows icons only', async () => {
  const r = await run(`const w = () => svg().getBoundingClientRect().width; const fit = w();
    A.run('zoomIn'); await sleep(80); const inW = w(); A.run('zoomOut'); A.run('zoomOut'); await sleep(80); const outW = w();
    q('.ch-stage').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true })); await sleep(80); const wheel = A.state.settings.textZoom;
    A.run('zoomFit'); await sleep(80); return { fit, inW, outW, wheel, back: Math.abs(w() - fit) < 2, fitIcon: !!q('#toolbar [data-command="zoomFit"] svg') && !q('#toolbar [data-command="zoomFit"]').textContent.trim(), stageText: qa('.ch-stage-bar button').filter((b) => b.textContent.trim() || !b.title).map((b) => b.dataset.command), stageFit: !!q('.ch-stage-bar [data-command="zoomFit"] svg') };`);
  assert(r.inW > r.outW && r.wheel > 0 && r.back && r.fitIcon && r.stageFit && !r.stageText.length, JSON.stringify(r));
});

// ───────────────────────── data grid

test('grid.edit', 'Typing into a cell changes the table and the chart', async () => {
  const r = await run(`const g = A.view().grid; g.setActive(0, 1); const wrap = q('.dg-wrap'); wrap.focus();
    key(wrap, '2'); const ed = q('.dg-editor'); ed.value = '250'; key(ed, 'Enter'); await sleep(100);
    return { value: doc().table.rows[0][1], active: g.active.row, cell: q('.dg-cell[data-row="0"][data-col="1"]').textContent, dirty: doc().dirty };`);
  assert(r.value === 250 && r.active === 1 && r.cell === '250' && r.dirty, JSON.stringify(r));
});

test('grid.keys', 'Arrows and Tab move, Delete clears, Escape cancels an edit', async () => {
  const r = await run(`const g = A.view().grid; const wrap = q('.dg-wrap'); g.setActive(2, 1); wrap.focus();
    key(wrap, 'ArrowDown'); key(wrap, 'ArrowRight'); const moved = [g.active.row, g.active.col]; key(wrap, 'Tab', {}); const tab = g.active.col;
    g.setActive(3, 2); key(wrap, 'Delete'); await sleep(50); const cleared = doc().table.rows[3][2];
    g.setActive(4, 1); key(wrap, 'F2'); q('.dg-editor').value = '999'; key(q('.dg-editor'), 'Escape'); await sleep(50);
    return { moved, tab, cleared, kept: doc().table.rows[4][1] !== 999 };`);
  assert(r.moved[0] === 3 && r.moved[1] === 2 && r.tab === 3 && r.cleared === null && r.kept, JSON.stringify(r));
});

test('grid.paste', 'A pasted spreadsheet range fills cells and grows the table', async () => {
  const r = await run(`const rows = doc().table.rows.length; const cols = doc().table.columns.length; A.view().grid.setActive(rows - 1, cols - 1);
    const dt = new DataTransfer(); dt.setData('text/plain', '1\\t2\\n3\\t4\\n5\\t6'); q('.dg-wrap').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); await sleep(100);
    return { rows: doc().table.rows.length - rows, cols: doc().table.columns.length - cols, last: doc().table.rows.at(-1).slice(-2) };`);
  assert(r.rows === 2 && r.cols === 1 && r.last[0] === 5 && r.last[1] === 6, JSON.stringify(r));
});

test('grid.rowsCols', 'Add, delete, sort, transpose and column type commands', async () => {
  await closeAll();
  await openSample('regional-bars');
  const r = await run(`const t = () => doc().table; const g = A.view().grid; const n = t().rows.length;
    g.setActive(0, 0); await A.run('addRow'); const added = t().rows.length - n;
    g.setActive(1, 0); await A.run('deleteRows'); const deleted = t().rows.length;
    await A.run('addColumn'); const cols = t().columns.length; g.setActive(0, 1); await A.run('deleteColumns'); const cols2 = t().columns.length;
    g.setActive(0, 1); await A.run('sortAsc'); const asc = t().rows.map((r) => r[1]); const sorted = asc.every((v, i) => i === 0 || v >= asc[i - 1]);
    await A.run('sortDesc'); const desc = t().rows[0][1] >= t().rows[1][1];
    await A.run('transpose'); const tr = [t().rows.length, t().columns.length]; await A.run('transpose');
    g.setActive(0, 1); await A.run('colType:text'); const type = t().columns[1].type; await A.run('colType:number');
    return { added, deleted, n, cols, cols2, sorted, desc, tr, type, back: t().columns[1].type };`);
  assert(r.added === 1 && r.deleted === r.n, `rows ${JSON.stringify(r)}`);
  assert(r.cols === 3 && r.cols2 === 2, `cols ${r.cols} ${r.cols2}`);
  assert(r.sorted && r.desc, 'sort');
  assert(r.tr[0] === 1 && r.tr[1] === r.n + 1, `transpose ${r.tr}`);
  assert(r.type === 'text' && r.back === 'number', 'type');
});

test('grid.rename', 'Double-clicking a header renames the column (and the series)', async () => {
  const r = await run(`q('.dg-hcell[data-col="1"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); const ed = q('.dg-editor'); ed.value = 'Revenue'; key(ed, 'Enter'); await sleep(100);
    return { name: doc().table.columns[1].name, legend: A.actions.renderChart ? true : true, header: q('.dg-hcell[data-col="1"] .dg-name').textContent };`);
  assert(r.name === 'Revenue' && r.header === 'Revenue', JSON.stringify(r));
});

test('grid.filter', 'Find rows shows only matching rows; the chart keeps every row', async () => {
  const r = await run(`const input = q('[data-grid-filter]'); const before = marks(); input.value = 'Se'; input.dispatchEvent(new Event('input', { bubbles: true })); await sleep(100);
    const shown = qa('.dg-row:not(.ghost)').length; const m = marks(); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); await sleep(50);
    return { shown, same: m === before, all: qa('.dg-row:not(.ghost)').length };`);
  assert(r.shown === 2 && r.same && r.all === 10, JSON.stringify(r));
});

test('grid.undo', 'Undo and redo every kind of change', async () => {
  const r = await run(`const t0 = JSON.stringify(doc().table); const title0 = doc().chart.title;
    A.actions.setChartType('line'); A.actions.setOption('palette', 'neon'); A.view().grid.setActive(0, 1); await A.run('addRow');
    for (let i = 0; i < 3; i++) A.actions.undo(); const back = JSON.stringify(doc().table) === t0 && doc().chart.type === 'bar' && doc().chart.options.palette !== 'neon';
    for (let i = 0; i < 3; i++) A.actions.redo(); const again = doc().chart.type === 'line' && doc().chart.options.palette === 'neon';
    const enabled = A.menus.enabled('undo'); return { back, again, enabled, title: doc().chart.title === title0 };`);
  assert(r.back && r.again && r.enabled && r.title, JSON.stringify(r));
});

test('data.stats', 'Data statistics per column', async () => {
  await closeAll();
  await openSample('salary-boxplot');
  const r = await run(`A.run('dataStats'); await until(() => pop('datastats')?.querySelector('.net-table tbody tr')); const d = pop('datastats');
    const rows = [...d.querySelectorAll('.net-table tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent.trim()));
    d.querySelector('[data-stats-sort="mean"]').click(); await sleep(100);
    return { rows, sorted: [...pop('datastats').querySelectorAll('.net-table th')].some((th) => th.classList.contains('asc')) };`);
  assert(r.rows.length === 4 && r.rows[0][2] === '40' && r.sorted, JSON.stringify(r.rows[0]));
});

// ───────────────────────── inspector

test('inspector.data', 'Column roles: untick a series, change the category, change the type', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('data'); await sleep(50);
    const box = q('[data-value-col="2"]'); box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80);
    const legend = qa('.ch-canvas .legend-item').length;
    const sel = q('select[data-type]'); sel.value = 'stackedColumn'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80);
    return { values: doc().chart.mapping.values, legend, type: doc().chart.type, roles: qa('.dg-role').length };`);
  assert(r.legend === 2 && r.values.join() === '1,3' && r.type === 'stackedColumn' && r.roles === 3, JSON.stringify(r));
});

test('inspector.style', 'Titles, legend position, palette window and background', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('style'); await sleep(50);
    const title = q('[data-chart="title"]'); title.value = 'Styled'; title.dispatchEvent(new Event('input', { bubbles: true })); title.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    const legend = q('select[data-opt="legend"]'); legend.value = 'right'; legend.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    q('[data-ins-action="palette"]').click(); await until(() => pop('palette')?.querySelector('[data-pick-palette="forest"]')); const d = pop('palette'); const tiles = d.querySelectorAll('.pal-tile').length; d.querySelector('[data-pick-palette="forest"]').click();
    await until(() => doc().chart.options.palette === 'forest');
    const bg = q('select[data-opt="background"]'); bg.value = 'custom'; bg.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    return { title: q('.ch-canvas .chart-title').textContent, legend: doc().chart.options.legend, tiles, fill: q('.ch-canvas .mark.bar').getAttribute('fill'), bg: doc().chart.options.background };`);
  assert(r.title === 'Styled' && r.legend === 'right' && r.tiles === 20 && r.fill === '#1b4332' && /^#/.test(r.bg), JSON.stringify(r));
});

test('inspector.axes', 'Axis title, maximum, log scale and number format', async () => {
  const r = await run(`A.api.setInspectorTab('axes'); await sleep(50);
    const set = (sel, v, ev = 'change') => { const el = q(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event(ev, { bubbles: true })); };
    set('[data-opt="yTitle"]', 'Sales'); set('.stepper[data-stepper="opt:yMax"] .stepper-value', '1000'); set('[data-opt="suffix"]', 'M'); await sleep(80);
    const ticks = qa('.ch-canvas .tick').map((x) => x.textContent);
    return { title: qa('.ch-canvas .axis-title').map((x) => x.textContent), top: ticks.some((x) => /1,?000M/.test(x)) };`);
  assert(r.title.includes('Sales') && r.top, JSON.stringify(r));
  const log = await run(`A.actions.setOption('yMax', ''); A.actions.setOption('yScale', 'log'); await sleep(50); return qa('.ch-canvas .tick').map((x) => x.textContent);`);
  assert(log.length >= 2, 'log ticks');
  await run(`A.actions.setOption('yScale', 'linear'); A.actions.setOption('suffix', ''); return 1;`);
});

test('inspector.series', 'Series colour, hide, data labels, trend line', async () => {
  const r = await run(`A.actions.setChartType('line'); A.api.setInspectorTab('series'); await sleep(50);
    const color = q('[data-series-color="0"]'); color.value = '#ff0000'; color.dispatchEvent(new Event('input', { bubbles: true })); color.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    const stroke = q('.ch-canvas .mark.line').getAttribute('stroke');
    q('[data-series-toggle="1"]').click(); await sleep(60); const hidden = doc().chart.options.hidden;
    const labels = q('[data-opt="dataLabels"]'); labels.checked = true; labels.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    const trend = q('[data-opt="trendline"]'); trend.checked = true; trend.dispatchEvent(new Event('change', { bubbles: true })); await sleep(60);
    return { stroke, hidden, labels: qa('.ch-canvas .data-label').length, trend: qa('.ch-canvas .trend').length };`);
  assert(r.stroke === '#ff0000' && r.hidden.includes(1) && r.labels > 10 && r.trend >= 1, JSON.stringify(r));
});

test('inspector.more', 'Type settings (donut hole, heat map ramp) and chart size', async () => {
  const r = await run(`A.actions.setChartType('donut'); A.api.setInspectorTab('more'); await sleep(50);
    const hole = q('.stepper[data-stepper="opt:innerRadius"] .stepper-value'); hole.value = '0.8'; hole.dispatchEvent(new Event('input', { bubbles: true })); hole.dispatchEvent(new Event('change', { bubbles: true }));
    q('[data-ins-size="1080x1080"]').click(); await sleep(80);
    return { hole: doc().chart.options.innerRadius, size: [doc().chart.options.width, doc().chart.options.height], svg: [svg().getAttribute('width'), svg().getAttribute('height')], label: q('.ch-size').textContent };`);
  assert(r.hole === 0.8 && r.size.join() === '1080,1080' && r.svg.join() === '1080,1080' && /1080/.test(r.label), JSON.stringify(r));
});

// ───────────────────────── input files

test('import.preview', 'CSV import window: preview, delimiter, header and decimal choices', async () => {
  await closeAll();
  const r = await run(`A.api.importText('Item;Price;Count\\nA;1,5;3\\nB;2,25;4\\nC;3;5\\n', 'semi.csv'); const d = await until(() => pop('import')?.querySelector('.im-table'));
    const heads = () => [...pop('import').querySelectorAll('.im-table thead th')].map((th) => th.textContent.trim());
    const first = heads(); pop('import').querySelector('[data-im-seg="header"][data-value="no"]').click(); await until(() => heads()[1] === 'A'); const none = heads();
    pop('import').querySelector('[data-im-seg="header"][data-value="auto"]').click(); await until(() => heads()[1] === 'Item');
    pop('import').querySelector('[data-action="import-ok"]').click(); await until(() => svg());
    return { first, none, rows: doc().table.rows, type: doc().chart.type, name: doc().name };`);
  assert(r.first.join('|') === '#|Item|Price|Count', r.first.join('|'));
  assert(r.none[1] === 'A', r.none.join('|'));
  assert(JSON.stringify(r.rows[1]) === '["B",2.25,4]', JSON.stringify(r.rows));
  assert(r.name === 'semi.mychart', r.name);
});

test('import.formats', 'Open xlsx, OpenDocument, JSON, XML, HTML, Markdown and TSV files', async () => {
  await closeAll();
  const table = createTable(['Region', 'Q1', 'Q2'], [['North', 120, 135], ['South', 80, 92], ['East', 64, 70]]);
  const ods = await writeZip([{ name: 'content.xml', data: '<office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><office:body><office:spreadsheet><table:table table:name="S"><table:table-row><table:table-cell office:value-type="string"><text:p>Region</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Q1</text:p></table:table-cell><table:table-cell office:value-type="string"><text:p>Q2</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell office:value-type="string"><text:p>North</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="120"/><table:table-cell office:value-type="float" office:value="135"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>' }]);
  const files = {
    'a.xlsx': await toXlsx(table), 'b.ods': ods, 'c.json': new TextEncoder().encode(exportData(table, 'json')), 'd.html': new TextEncoder().encode(exportData(table, 'html', { title: 'T' })),
    'e.md': new TextEncoder().encode(exportData(table, 'markdown')), 'f.tsv': new TextEncoder().encode(exportData(table, 'tsv')),
    'g.xml': new TextEncoder().encode('<rows><r region="North"><q1>120</q1><q2>135</q2></r><r region="South"><q1>80</q1><q2>92</q2></r></rows>'),
  };
  const payload = JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)])));
  const r = await run(`const files = ${payload}; const out = {};
    for (const [name, data] of Object.entries(files)) { const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0)); const d = await A.actions.openBytes(name, bytes, { quiet: true }); out[name] = d ? [d.table.rows.length, d.table.columns.length, d.table.rows[0][1], !!svg()] : null; }
    return out;`);
  for (const [name, got] of Object.entries(r)) {
    assert(got, `${name} did not open`);
    assert(got[2] === 120 && got[3], `${name}: ${JSON.stringify(got)}`);
  }
  assert(r['a.xlsx'][0] === 3 && r['g.xml'][0] === 2, JSON.stringify(r));
});

test('import.paste', 'Paste as new chart reads the clipboard table', async () => {
  const r = await run(`window.__clipboardText = 'Fruit\\tSold\\nApple\\t120\\nPear\\t80\\nGrape\\t150'; await A.run('pasteData'); await sleep(100);
    return { rows: doc().table.rows.length, type: doc().chart.type, first: doc().table.rows[0] };`);
  assert(r.rows === 3 && r.type === 'pie' && r.first[1] === 120, JSON.stringify(r));
});

test('import.replace', "Import into this chart replaces its data and keeps its settings", async () => {
  const r = await run(`A.actions.setChartType('bar'); A.actions.setOption('palette', 'berry'); const id = doc().id; const tabs = A.state.docs.length;
    A.api.importText('k,v\\nx,1\\ny,2\\n', 'r.csv'); await until(() => pop('import')?.querySelector('.im-table')); const d = pop('import');
    d.querySelector('[data-im-seg="mode"][data-value="replace"]').click(); await sleep(50); d.querySelector('[data-action="import-ok"]').click();
    await until(() => doc().table.rows.length === 2);
    return { same: doc().id === id, tabs: A.state.docs.length === tabs, palette: doc().chart.options.palette, type: doc().chart.type };`);
  assert(r.same && r.tabs && r.palette === 'berry' && r.type === 'bar', JSON.stringify(r));
});

test('import.drop', 'Files dropped on the window open as charts', async () => {
  const r = await run(`const tabs = A.state.docs.length; const dt = new DataTransfer(); dt.items.add(new File(['a,b\\n1,2\\n3,4\\n'], 'drop.csv', { type: 'text/csv' }));
    window.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); const overlay = q('.drop-overlay').classList.contains('visible');
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); await until(() => A.state.docs.length === tabs + 1);
    return { overlay, name: doc().name, gone: !q('.drop-overlay').classList.contains('visible') };`);
  assert(r.overlay && r.gone && r.name === 'drop.mychart', JSON.stringify(r));
});

// ───────────────────────── output

const downloads = () => E('JSON.parse(JSON.stringify(window.__downloads))');

test('export.pictures', 'PNG, JPEG, WebP, GIF and SVG pictures are written (AVIF says it needs the desktop where unsupported)', async () => {
  await closeAll();
  await openSample('monthly-sales');
  await run(`window.__downloads.length = 0; for (const f of ['png', 'jpg', 'webp', 'gif', 'svg']) await A.actions.exportChartAs({ format: f, scale: 1 }); await sleep(500); return 1;`);
  const d = await downloads();
  const by = Object.fromEntries(d.map((x) => [x.name.split('.').pop(), x]));
  assert(by.png?.head?.slice(0, 4).join() === '137,80,78,71', `png ${JSON.stringify(by.png)}`);
  assert(by.jpg?.head?.slice(0, 3).join() === '255,216,255', 'jpeg');
  assert(by.webp?.head?.slice(0, 4).join() === '82,73,70,70', 'webp');
  assert(by.gif?.head?.slice(0, 3).join() === '71,73,70', 'gif');
  assert(by.svg?.text?.includes('<svg') && by.svg.text.includes('<title>'), 'svg');
  assert(d.every((x) => x.name.includes('2025')), d.map((x) => x.name).join(','));
});

test('export.documents', 'PDF, HTML, DOCX and Markdown documents with the picture and the data', async () => {
  await run(`window.__downloads.length = 0; for (const f of ['pdf', 'html', 'docx', 'markdown']) await A.actions.exportChartAs({ format: f, scale: 1 }); await sleep(500); return 1;`);
  const d = await downloads();
  const by = Object.fromEntries(d.map((x) => [x.name.split('.').pop(), x]));
  assert(String.fromCharCode(...(by.pdf?.head ?? [])).startsWith('%PDF'), 'pdf');
  assert(by.pdf.size > 20000, `pdf size ${by.pdf.size}`);
  assert(by.html?.text?.includes('<svg') && by.html.text.includes('<table>'), 'html');
  assert(by.docx?.head?.slice(0, 2).join() === '80,75', 'docx is a zip');
  assert(by.md?.text?.includes('![') && by.md.text.includes('| '), 'markdown');
});

test('export.data', 'Data as CSV, TSV, JSON, Markdown, HTML, xlsx and xlsm', async () => {
  await run(`window.__downloads.length = 0; for (const f of ['csv', 'tsv', 'json', 'markdown', 'html', 'xlsx', 'xlsm']) await A.actions.exportDataAs(f); await sleep(500); return 1;`);
  const d = await downloads();
  const by = Object.fromEntries(d.map((x) => [x.name.split('.').pop(), x]));
  assert(by.csv?.text?.includes('1월') || by.csv?.text?.includes('Jan'), 'csv');
  assert(by.tsv?.text?.includes('\t'), 'tsv');
  assert(Array.isArray(JSON.parse(by.json?.text ?? 'null')), 'json');
  assert(by.md?.text?.includes('---:'), 'markdown');
  assert(by.html?.text?.includes('<table>'), 'html');
  assert(by.xlsx?.head?.slice(0, 2).join() === '80,75', 'xlsx');
  assert(by.xlsm?.head?.slice(0, 2).join() === '80,75', 'xlsm');
});

test('export.window', 'Export window: formats, preview, size, scale and save', async () => {
  const r = await run(`window.__downloads.length = 0; A.run('exportChart'); await until(() => pop('export')?.querySelector('.ex-preview svg')); const d = pop('export');
    const formats = d.querySelectorAll('[data-ex-format]').length; d.querySelector('[data-ex-format="svg"]').click(); await sleep(50);
    pop('export').querySelector('[data-ex-size="800x500"]').click(); await until(() => pop('export').querySelector('.ex-preview svg')?.getAttribute('width') === '800');
    pop('export').querySelector('[data-ex-format="png"]').click(); await sleep(50); pop('export').querySelector('[data-ex-seg="scale"][data-value="3"]').click(); await sleep(50);
    const pixels = pop('export').querySelector('.ex-view').textContent.includes('2400 × 1500');
    pop('export').querySelector('[data-action="export-ok"]').click(); await until(() => window.__downloads.length); await sleep(200);
    return { formats, pixels, file: window.__downloads[0].name };`);
  assert(r.formats === 10 && r.pixels && r.file.endsWith('.png'), JSON.stringify(r));
});

test('export.copy', 'Copy the chart picture to the clipboard', async () => {
  const r = await run(`window.__images.length = 0; await A.run('copyImage'); await sleep(100); await A.run('copySvg'); return { images: window.__images, svg: window.__copied.at(-1)?.startsWith('<svg') };`);
  assert(r.images.includes('image/png') && r.svg, JSON.stringify(r));
});

test('print.everywhere', 'Every Print in the main window (toolbar, Ctrl+P, File menu, chart / grid / tab menus) opens the separate print window', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const out = {};
    const opened = async (name, go) => { await A.popups.closeAll(); for (const el of qa('.web-popup')) el.remove(); A.popups.frames.clear(); await go(); out[name] = await until(() => pop('print')?.querySelector('[data-action="print-now"]'), 6000).then(() => true, () => false); };
    await opened('toolbar', () => q('#toolbar [data-command="print"]').click());
    await opened('ctrlP', () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })));
    await opened('fileMenu', async () => { A.actions.openMenubarMenu('file'); const d = await until(() => pop('menu')?.querySelector('.menu-item[data-id="print"], [data-item="print"]')); d.click(); });
    for (const [name, sel] of [['chartMenu', '.ch-canvas .chart-bg'], ['gridMenu', '.dg-cell'], ['tabMenu', '[data-tab]']]) {
      await opened(name, async () => { const el = q(sel); const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 3, clientY: b.top + 3 }));
        const item = await until(() => pop('menu')?.querySelector('.menu-item[data-id="print"], [data-item="print"]')); item.click(); });
    }
    await A.popups.closeAll(); return out;`);
  const missing = Object.entries(r).filter(([, ok]) => !ok).map(([k]) => k);
  assert(!missing.length, `no print window from: ${missing.join(', ')}`);
});

test('print.documents', "User's guide and tutorial document: Print and Ctrl+P open the separate print window with the document on pages", async () => {
  await closeAll();
  const r = await run(`const out = {};
    for (const [docKind, lang] of [['guide', 'ko'], ['tutorial', 'en']]) {
      await A.popups.closeAll(); for (const el of qa('.web-popup, .doc-test-frame')) el.remove(); A.popups.frames.clear();
      // The document window as the program shows it in a frame (tutorial mode): viewer.js in an iframe of the main window.
      const frame = document.createElement('iframe'); frame.className = 'doc-test-frame'; frame.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:700px;z-index:1;opacity:0.01';
      frame.src = location.pathname + '?viewer=' + docKind + '&lang=' + lang; document.body.append(frame);
      const viewer = await until(() => frame.contentDocument?.querySelector('[data-viewer="print"]') && frame.contentDocument, 15000);
      viewer.querySelector('[data-viewer="print"]').click();
      const d = await until(() => pop('print')?.querySelector('.pp-stage .doc-sheet') && pop('print'), 20000);
      const count = () => Number((pop('print').querySelector('#page-number')?.textContent.match(/(\\d+)\\D*$/) ?? [])[1] ?? 0); // the last number: '1 / 49', 'Page 1 of 49'
      const first = { pages: count(), title: d.querySelector('.popup-title, .frame-title, h1, header')?.textContent ?? '', h1: d.querySelector('.pp-stage .docp h1')?.textContent ?? '', chartOnly: !!d.querySelector('[data-print-toggle="includeData"]'), img: d.querySelectorAll('.print-sheet .docp img').length };
      // Smaller paper: more pages. Printing prints every page.
      const paper = d.querySelector('select[data-print="paper"]'); paper.value = 'A5'; paper.dispatchEvent(new Event('change', { bubbles: true }));
      await until(() => count() > first.pages, 20000).catch(() => null);
      const a5 = count();
      window.__printed = null; pop('print').querySelector('[data-action="print-now"]').click(); await until(() => window.__printed, 5000).catch(() => null);
      const printed = window.__printed?.pages ?? 0;
      const back = pop('print').querySelector('select[data-print="paper"]'); back.value = 'A4'; back.dispatchEvent(new Event('change', { bubbles: true })); await sleep(100);
      await A.popups.closeAll(); for (const el of qa('.web-popup')) el.remove(); A.popups.frames.clear();
      // Ctrl+P inside the document does the same.
      frame.contentDocument.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true }));
      const ctrlP = await until(() => pop('print')?.querySelector('.pp-stage .doc-sheet'), 20000).then(() => true, () => false);
      await A.popups.closeAll(); frame.remove();
      out[docKind] = { ...first, a5, printed, ctrlP };
    }
    for (const el of qa('.web-popup')) el.remove(); A.popups.frames.clear(); return out;`);
  for (const [docKind, x] of Object.entries(r)) {
    assert(x.pages >= 3, `${docKind}: ${x.pages} pages ${JSON.stringify(x)}`);
    assert(/MyChartMaster/.test(x.h1), `${docKind}: first page shows "${x.h1}"`);
    assert(!x.chartOnly, `${docKind}: chart-only options shown`);
    assert(x.img > 0, `${docKind}: no pictures on the pages`);
    assert(x.a5 > x.pages, `${docKind}: A5 gave ${x.a5} pages, A4 ${x.pages}`);
    assert(x.printed === x.a5, `${docKind}: printed ${x.printed} of ${x.a5} pages`);
    assert(x.ctrlP, `${docKind}: Ctrl+P did not open the print window`);
  }
});

test('print.window', 'Print window: paper, orientation, preview pages, data pages, prints at once', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.run('print'); await until(() => pop('print')?.querySelector('.pp-stage svg')); const d = pop('print');
    const one = d.querySelectorAll('.print-sheet .print-page').length;
    const t = d.querySelector('[data-print-toggle="includeData"]'); t.checked = true; t.dispatchEvent(new Event('change', { bubbles: true })); await sleep(150);
    const two = pop('print').querySelectorAll('.print-sheet .print-page').length;
    const portrait = pop('print').querySelector('[data-print-seg="orientation"][data-value="portrait"]'); portrait.click(); await sleep(100);
    window.parent.__mychartmasterPrintHook = window.__mychartmasterPrintHook; pop('print').querySelector('[data-action="print-now"]').click(); await until(() => window.__printed);
    const off = pop('print').querySelector('[data-print-toggle="includeData"]'); off.checked = false; off.dispatchEvent(new Event('change', { bubbles: true }));
    return { one, two, printed: window.__printed.pages, w: window.__printed.job.widthMm };`);
  assert(r.one === 1 && r.two >= 2 && r.printed === r.two, JSON.stringify(r));
});

test('print.pageSetup', 'Print window: custom paper and margins, scale, centring, page range, header date, page numbers, text size, watermark', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.run('print'); await until(() => pop('print')?.querySelector('.pp-stage svg'));
    const P = () => pop('print');
    const sel = async (k, v) => { const e = P().querySelector('select[data-print="' + k + '"]'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120); };
    const num = async (k, v) => { const e = P().querySelector('.stepper[data-stepper="print:' + k + '"] .stepper-value'); e.value = String(v); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120); };
    const tog = async (k, v) => { const e = P().querySelector('[data-print-toggle="' + k + '"]'); e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120); };
    const text = async (k, v) => { const e = P().querySelector('[data-print-text="' + k + '"]'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(250); };
    const sheet = () => P().querySelector('.pp-stage .pc-sheet');
    P().querySelector('[data-print-seg="orientation"][data-value="landscape"]').click(); await sleep(120);
    await sel('paper', 'custom'); await num('paperW', 200); await num('paperH', 100);
    const paper = [sheet().style.width, sheet().style.height];
    await sel('margin', 'custom'); await num('marginTop', 20); await num('marginLeft', 5);
    const padding = sheet().style.padding;
    const opts = P().querySelector('.print-options'); const fits = opts.scrollHeight <= opts.clientHeight + 1, over = opts.scrollHeight - opts.clientHeight;
    await sel('fit', 'scale'); await num('scale', 50);
    const scaled = P().querySelector('.pp-stage .pc-chart').className, s = P().querySelector('.pp-stage .pc-chart').style.getPropertyValue('--s');
    await tog('centerH', false); await tog('centerV', false);
    const aspect = P().querySelector('.pp-stage .pc-chart svg').getAttribute('preserveAspectRatio');
    await tog('includeData', true); const all = P().querySelectorAll('.print-sheet .print-page').length;
    await num('pageFrom', 2); const ranged = P().querySelectorAll('.print-sheet .print-page').length; const counter = P().querySelector('#page-number').textContent;
    await num('pageFrom', 1);
    await tog('headerDate', false); await tog('pageNumbers', false); await num('headFontPt', 14);
    const head = sheet().querySelector('.pc-head'), foot = sheet().querySelector('.pc-foot');
    const date = head.children[1].textContent, pageNo = foot.children[1].textContent, size = head.style.fontSize;
    await text('watermark', 'DRAFT'); const mark = sheet().querySelector('.pc-watermark')?.textContent;
    // Back to the usual settings for the other cases.
    await sel('paper', 'A4'); await sel('margin', 'normal'); await sel('fit', 'page');
    await tog('centerH', true); await tog('centerV', true); await tog('includeData', false); await tog('headerDate', true); await tog('pageNumbers', true); await num('headFontPt', 9); await text('watermark', '');
    return { fits, over, paper, padding, scaled, s, aspect, all, ranged, counter, date, pageNo, size, mark };`);
  assert(r.fits, 'every setting shows without scrolling ' + JSON.stringify(r));
  assert(r.paper[0] === '200mm' && r.paper[1] === '100mm', 'custom paper ' + JSON.stringify(r));
  assert(/^20mm 12mm 12mm 5mm$/.test(r.padding), 'custom margins ' + JSON.stringify(r));
  assert(/scaled/.test(r.scaled) && Number(r.s) === 0.5 && r.aspect === 'xMinYMin meet', 'scale / centring ' + JSON.stringify(r));
  assert(r.all >= 2 && r.ranged === r.all - 1 && r.counter.includes('2'), 'page range ' + JSON.stringify(r));
  assert(r.date === '' && r.pageNo === '' && r.size === '14pt' && r.mark === 'DRAFT', 'header / footer / watermark ' + JSON.stringify(r));
});

test('sheets.tabs', 'Several sheets in one file: an .xls workbook opens with a tab per sheet under the data, each with its own chart; add, rename, move, delete; saved and exported with every sheet', async () => {
  await closeAll();
  const xls = b64(fs.readFileSync(path.join(root, 'test', 'unit', 'fixtures', 'book.xls')));
  const r = await run(`const bytes = Uint8Array.from(atob('${xls}'), (c) => c.charCodeAt(0));
    await A.actions.openBytes('book.xls', bytes); await sleep(300);
    const names = () => qa('.ch-sheet-tabs .sheet-tab').map((b) => b.textContent.trim());
    const opened = { names: names(), active: q('.ch-sheet-tabs .sheet-tab.active')?.textContent.trim(), rows: doc().table.rows.length, title: doc().chart.title };
    qa('.ch-sheet-tabs .sheet-tab')[1].click(); await sleep(200);
    const second = { active: doc().activePage, rows: doc().table.rows.length, title: q('.ch-canvas svg')?.textContent.includes('Long text'), gridRows: q('.dg-rows') ? 1 : 0 };
    A.actions.setChartType('line'); await sleep(100);
    qa('.ch-sheet-tabs .sheet-tab')[0].click(); await sleep(150);
    const back = { type: doc().chart.type, rows: doc().table.rows.length };
    A.run('sheetNext'); await sleep(100); const keyed = doc().chart.type;
    A.run('sheetAdd'); await sleep(150);
    const added = { names: names(), active: doc().activePage, rows: doc().table.rows.length };
    qa('.ch-sheet-tabs .sheet-tab')[2].dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await until(() => pop('prompt')?.querySelector('input'));
    const d = pop('prompt'); const input = d.querySelector('[data-draft="value"]') ?? d.querySelector('input'); input.value = '요약'; input.dispatchEvent(new Event('input', { bubbles: true }));
    d.querySelector('[data-action="prompt-apply"]').click(); await until(() => doc().sheetNames()[2] === '요약');
    doc().movePage(2, -1); A.api.refresh?.(); A.run('sheetPrev'); await sleep(100);
    window.__downloads.length = 0; await A.actions.exportDataAs('xlsx'); await until(() => window.__blobs?.[window.__downloads[0]?.name]);
    const blob = window.__blobs[window.__downloads[0].name]; const book = btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
    window.__downloads.length = 0; await A.actions.saveDoc(doc()); await until(() => window.__downloads[0]?.text);
    const saved = JSON.parse(window.__downloads[0].text);
    return { opened, second, back, keyed, added, after: names(), book, saved: { sheets: saved.sheets?.map((x) => x.name), active: saved.activeSheet, types: saved.sheets?.map((x) => x.chart.type) } };`);
  assert(JSON.stringify(r.opened.names) === JSON.stringify(['매출', 'Long text']) && r.opened.active === '매출' && r.opened.rows === 12 && r.opened.title === '매출', 'opened ' + JSON.stringify(r.opened));
  assert(r.second.active === 1 && r.second.rows === 399 && r.second.title, 'second ' + JSON.stringify(r.second));
  assert(r.back.type !== 'line' && r.back.rows === 12 && r.keyed === 'line', 'each sheet its own chart ' + JSON.stringify({ back: r.back, keyed: r.keyed }));
  assert(r.added.names.length === 3 && r.added.names[2] === 'Sheet3' && r.added.active === 2, 'added ' + JSON.stringify(r.added));
  assert(JSON.stringify(r.after) === JSON.stringify(['매출', '요약', 'Long text']), 'renamed and moved ' + JSON.stringify(r.after));
  const sheets = await importSheets(new Uint8Array(Buffer.from(r.book, 'base64')), 'x.xlsx');
  assert(sheets.map((x) => x.name).join('|') === '매출|요약|Long text' && sheets[2].table.rows.length === 399, 'xlsx export: every sheet ' + sheets.map((x) => x.name));
  assert(JSON.stringify(r.saved.sheets) === JSON.stringify(['매출', '요약', 'Long text']) && r.saved.types[2] === 'line', 'saved ' + JSON.stringify(r.saved));
  await run(`await A.actions.closeDoc(doc(), { force: true }); return 1;`);
});

test('sheets.window', 'The data window shows the sheet tabs too: clicking one shows that sheet (and its chart in the main window); Ctrl+PageDown; edits stay on their sheet', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`A.run('sheetAdd'); await sleep(150); A.run('sheetPrev'); await sleep(150);
    const W = await openSheet(); const X = W.__mychartmasterSheet; const D = W.document;
    await until(() => D.querySelectorAll('.sx-sheet-tabs .sheet-tab').length === 2);
    const tabs = [...D.querySelectorAll('.sx-sheet-tabs .sheet-tab')].map((b) => b.textContent.trim());
    D.querySelectorAll('.sx-sheet-tabs .sheet-tab')[1].click(); await until(() => doc().activePage === 1 && X.S.page === 1);
    const shown = { rows: doc().table.rows.length, active: D.querySelector('.sx-sheet-tabs .sheet-tab.active')?.textContent.trim() };
    await edit(W, 1, 1, '42'); const edited = doc().table.rows[0][1];
    D.querySelector('.sx-editor').dispatchEvent(new W.KeyboardEvent('keydown', { key: 'PageUp', ctrlKey: true, bubbles: true, cancelable: true }));
    await until(() => doc().activePage === 0).catch(() => 0);
    const firstKept = doc().table.rows[0][1];
    await closeSheet();
    return { tabs, shown, edited, back: doc().activePage, firstKept, other: doc().allPages()[1].table.rows[0][1] };`);
  assert(JSON.stringify(r.tabs) === JSON.stringify(['Sheet1', 'Sheet2']), 'tabs ' + JSON.stringify(r.tabs));
  assert(r.shown.active === 'Sheet2' && r.edited === 42, 'second sheet shown and edited ' + JSON.stringify(r));
  assert(r.back === 0 && r.firstKept !== 42 && r.other === 42, 'Ctrl+PageUp back; the edit stayed on sheet 2 ' + JSON.stringify(r));
});

test('clipboard.system', 'Copy, cut and paste work with the system clipboard: cells as text and an HTML table, a web-page table pasted cell by cell, Ctrl+C on the chart copies its picture, Ctrl+V outside the grid pastes into the data', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const wrap = q('.dg-wrap'); const grid = A.view().grid;
    const fire = (target, type, data = {}) => { const dt = new DataTransfer(); for (const [k, v] of Object.entries(data)) dt.setData(k, v); const e = new ClipboardEvent(type, { clipboardData: dt, bubbles: true, cancelable: true }); target.dispatchEvent(e); return dt; };
    grid.anchor = { row: 0, col: 0 }; grid.active = { row: 1, col: 1 }; grid.drawRows(true);
    const copied = fire(wrap, 'copy'); const text = copied.getData('text/plain'); const html = copied.getData('text/html');
    grid.anchor = null; grid.active = { row: 2, col: 1 }; grid.drawRows(true);
    fire(wrap, 'paste', { 'text/plain': '7 8', 'text/html': '<table><tr><td>7</td><td>8</td></tr></table>' }); await sleep(80);
    const pasted = [doc().table.rows[2][1], doc().table.rows[2][2]];
    grid.anchor = null; grid.active = { row: 2, col: 1 }; grid.drawRows(true);
    const cutData = fire(wrap, 'cut'); await sleep(80); const cut = { text: cutData.getData('text/plain'), now: doc().table.rows[2][1] };
    window.__images.length = 0; fire(q('.ch-stage'), 'copy'); await until(() => window.__images.length);
    grid.anchor = null; grid.active = { row: 3, col: 0 }; grid.drawRows(true);
    fire(document.body, 'paste', { 'text/plain': 'X\\t99' }); await sleep(80);
    const outside = [doc().table.rows[3][0], doc().table.rows[3][1]];
    return { text, html, pasted, cut, image: window.__images[0], outside };`);
  assert(r.text === 'Jan\t120\r\nFeb\t135' || /^\S+\t\d+\r\n\S+\t\d+$/.test(r.text), 'copy text ' + JSON.stringify(r.text));
  assert(/^<table><tr><td>/.test(r.html), 'copy html ' + r.html);
  assert(r.pasted[0] === 7 && r.pasted[1] === 8, 'html paste ' + JSON.stringify(r.pasted));
  assert(r.cut.text === '7' && r.cut.now == null, 'cut ' + JSON.stringify(r.cut));
  assert(r.image === 'image/png', 'chart picture ' + r.image);
  assert(r.outside[0] === 'X' && r.outside[1] === 99, 'paste outside the grid ' + JSON.stringify(r.outside));
});

test('files.dropWindows', 'Files dropped on the data window, the sheet in the data panel and the chart window open as charts in the main window', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const drop = async (win, target, name, text) => { const dt = new win.DataTransfer(); dt.items.add(new win.File([text], name, { type: 'text/csv' }));
      target.dispatchEvent(new win.DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
      const over = win.document.documentElement.classList.contains('drop-active');
      target.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return over; };
    const before = A.state.docs.length;
    const W = await openSheet();
    const overSheet = await drop(W, W.document.querySelector('.sx-body'), 'from-sheet.csv', 'Name,Score\\nKim,90\\nLee,85\\n');
    await until(() => A.state.docs.length === before + 1); const a = doc().name + '|' + doc().table.rows.length;
    await closeSheet();
    A.run('detachChart'); const f = await until(() => document.querySelector('.web-chart iframe')); const C = await until(() => f.contentWindow?.__mychartmasterChart?.W.doc && f.contentWindow);
    await drop(C, C.document.body, 'from-chart.tsv', 'A\\tB\\n1\\t2\\n3\\t4\\n5\\t6\\n');
    await until(() => A.state.docs.length === before + 2); const b = doc().name + '|' + doc().table.rows.length;
    A.actions.closeChartWindow(); document.querySelector('.web-chart')?.remove(); await sleep(150);
    A.actions.updateSettings({ gridStyle: 'sheet' }); const e = await until(() => document.querySelector('.ch-sheet-frame')?.contentWindow?.__mychartmasterSheet?.S.docId && document.querySelector('.ch-sheet-frame').contentWindow);
    await drop(e, e.document.querySelector('.sx-body'), 'from-panel.csv', 'K,V\\nx,1\\n');
    await until(() => A.state.docs.length === before + 3); const c = doc().name + '|' + doc().table.rows.length;
    A.actions.updateSettings({ gridStyle: 'simple' }); await sleep(100);
    return { overSheet, a, b, c };`);
  await closeAll();
  await openSample('monthly-sales');
  assert(r.overSheet && r.a === 'from-sheet.mychart|2' && r.b === 'from-chart.mychart|3' && r.c === 'from-panel.mychart|1', JSON.stringify(r));
});

test('files.saveOpen', 'Save a .mychart and open it again with the same chart', async () => {
  const r = await run(`window.__downloads.length = 0; A.actions.setChartType('area'); await A.actions.saveDoc(doc()); await until(() => window.__downloads[0]?.text);
    const file = window.__downloads[0]; const saved = JSON.parse(file.text); const dirty = doc().dirty;
    await A.actions.closeDoc(doc(), { force: true }); const d = await A.actions.openBytes(file.name, new TextEncoder().encode(file.text));
    return { name: file.name, format: saved.format, type: d.chart.type, rows: d.table.rows.length, dirty, reopenedDirty: d.dirty };`);
  assert(r.name.endsWith('.mychart') && r.format === 'mychart' && r.type === 'area' && r.rows === 12 && !r.dirty && !r.reopenedDirty, JSON.stringify(r));
});

test('files.tabs', 'Several charts in tabs; closing a changed chart asks first', async () => {
  const r = await run(`A.actions.newChart('pie'); A.actions.newChart('line'); await sleep(100); const tabs = qa('.tab').length;
    const icons = qa('.tab .icon[data-icon^="chart"]').length;
    A.actions.setOption('legend', 'top'); const closing = A.actions.closeDoc(doc()); await until(() => pop('confirm')?.querySelector('[data-value="cancel"]')); const d = pop('confirm');
    d.querySelector('[data-value="cancel"]').click(); const kept = (await closing) === false;
    qa('.tab')[0].click(); await sleep(50); const first = A.state.active === A.state.docs[0].id;
    return { tabs, icons, kept, first };`);
  assert(r.tabs >= 3 && r.icons >= 3 && r.kept && r.first, JSON.stringify(r));
});

// ───────────────────────── look and help

test('look.theme', 'Dark theme and layouts (grid right, chart only)', async () => {
  const r = await run(`A.actions.updateSettings({ theme: 'dark' }); await sleep(80); const dark = document.documentElement.dataset.mode;
    A.actions.updateSettings({ paneLayout: 'grid-right' }); await sleep(80); const right = getComputedStyle(q('.ch-center')).flexDirection;
    A.actions.updateSettings({ paneLayout: 'chart-only' }); await sleep(80); const only = getComputedStyle(q('.pane-grid')).display;
    A.actions.setOption('background', 'theme'); await sleep(50); const bg = q('.ch-canvas .chart-bg').getAttribute('fill');
    A.actions.updateSettings({ theme: 'light', paneLayout: 'grid-bottom' }); return { dark, right, only, bg };`);
  assert(r.dark === 'dark' && r.right === 'row' && r.only === 'none' && r.bg !== '#ffffff', JSON.stringify(r));
});

test('look.language', 'Korean and English: no raw keys anywhere in the window, menus or popups', async () => {
  const r = await run(`const found = []; const raw = /^(?:[a-z]+\\.)+[a-zA-Z0-9:-]+$/;
    const scan = (root, where) => { const walk = document.createTreeWalker(root.body ?? root, NodeFilter.SHOW_TEXT); let n; while ((n = walk.nextNode())) { const s = n.textContent.trim(); if (raw.test(s) && !/\\.(mychart|csv|json|xlsx|png|svg|pdf|md|html)$/.test(s)) found.push(where + ': ' + s); }
      for (const el of (root.body ?? root).querySelectorAll('[title]')) if (raw.test(el.title.trim())) found.push(where + ' title: ' + el.title); };
    for (const language of ['ko', 'en']) {
      A.actions.updateSettings({ language }); await sleep(150); A.actions.showStartPage(true); await sleep(150); scan(document, language + ' start');
      A.actions.openSample('weekly-heatmap'); await until(() => svg()); for (const tab of ['data', 'style', 'axes', 'series', 'more']) { A.api.setInspectorTab(tab); scan(document, language + ' ' + tab); }
      for (const [cmd, kind] of [['exportChart', 'export'], ['print', 'print'], ['paletteMenu', 'palette'], ['dataStats', 'datastats'], ['settings', 'settings']]) { A.run(cmd); await until(() => pop(kind)?.querySelector('.popup-body')); await sleep(300); scan(pop(kind), language + ' ' + kind); await A.popups.closeAll(); }
    }
    A.actions.updateSettings({ language: 'en' }); return found;`);
  assert(!r.length, `raw keys: ${r.slice(0, 6).join(' | ')}`);
});

test('help.tutorialStop', 'Stopping the tutorial at any step (settled or mid-step) shows the chart that was open — never an empty window', async () => {
  const total = await run(`return A.domain.tutorialSteps();`);
  const bad = [];
  for (const mode of ['settled', 'busy']) {
    for (let i = 0; i < total; i++) {
      const r = await run(`await A.popups.closeAll(); for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true });
        A.actions.openSample('market-share'); await until(() => svg()); const own = doc().id;
        await A.actions.startTutorial(); const t = A.tutorial(); await until(() => t.state().active);
        if (${i} > 0) t.go(${i});
        ${mode === 'settled' ? `await until(() => t.state().index === ${i} && !t.state().busy, 20000);` : 'await sleep(30);'}
        await t.stop(); await sleep(300);
        const start = q('#start-page'); const startShown = Boolean(start && !start.hidden && getComputedStyle(start).display !== 'none');
        return { id: t.state().id, chart: Boolean(svg()), startShown, sameDoc: A.state.active === own, docs: A.state.docs.length, popups: document.querySelectorAll('.web-popup').length, tour: document.querySelector('#tutorial-layer.active') ? 1 : 0 };`);
      if (!r.chart || r.startShown || !r.sameDoc || r.docs !== 1 || r.popups || r.tour) bad.push(`${mode} ${i} ${r.id}: ${JSON.stringify(r)}`);
    }
  }
  assert(!bad.length, `${bad.length} stops left the window wrong:\n${bad.slice(0, 6).join('\n')}`);
});

test('help.docs', "User's guide and tutorial document open in their own windows", async () => {
  const r = await run(`window.__opened.length = 0; await A.run('userGuide'); await A.run('tutorialDoc'); return window.__opened;`);
  assert(r.some((u) => u.includes('viewer=guide')) && r.some((u) => u.includes('viewer=tutorial')), r.join(' '));
  const doc = await run(`const res = await fetch('docs/UserGuide.html'); return { ok: res.ok, text: (await res.text()).includes('MyChartMaster') };`);
  assert(doc.ok && doc.text, 'docs/UserGuide.html is not in the build (npm run build:docs)');
});


// ───────────────────────── start page layout (user's requests)

test('start.layout', 'Quick actions on top, Recent under it, then New chart across the whole row', async () => {
  await closeAll();
  const r = await run(`A.actions.updateSettings({ startLayout: null }); A.actions.showStartPage(true); await sleep(400); q('[data-start="arrange"]').click(); await sleep(400);
    const box = (id) => q('.start-card[data-card="' + id + '"]').getBoundingClientRect();
    const board = q('.start-board').getBoundingClientRect(); const rc = box('recent'); const ac = box('actions'); const nc = box('newchart');
    const others = qa('.start-board > .start-card').filter((c) => !['newchart', 'recent', 'actions'].includes(c.dataset.card)).map((c) => c.getBoundingClientRect().top);
    return { board: [board.left, board.width, board.top], rc: [rc.left, rc.top, rc.bottom], ac: [ac.top, ac.bottom], nc: [nc.left, nc.width, nc.top, nc.bottom], firstOther: Math.min(...others) };`);
  const [bl, bw, bt] = r.board;
  const [nl, nw, nt, nb] = r.nc;
  assert(r.ac[0] - bt < 4, `Quick actions are not first: ${JSON.stringify(r.ac)} (board top ${bt})`);
  assert(Math.abs(r.rc[0] - bl) < 2 && r.rc[1] >= r.ac[1] && r.rc[1] - r.ac[1] < 40, `Recent not right under Quick actions ${JSON.stringify(r)}`);
  assert(nt >= r.rc[2] && nt - r.rc[2] < 40, `New chart not right under Recent ${JSON.stringify(r)}`);
  assert(Math.abs(nl - bl) < 2 && nw > bw - 4, `New chart is ${Math.round(nw)} of ${Math.round(bw)} px wide`);
  assert(r.firstOther >= nb, 'another card sits above New chart');
});

test('start.actions', 'Quick actions: fourteen buttons, Settings then Exit last; Data editor, Shortcuts and Welcome open their windows', async () => {
  await closeAll();
  const r = await run(`A.actions.showStartPage(true); await sleep(300);
    const tiles = qa('.start-card[data-card="actions"] .start-tile');
    const out = { n: tiles.length, last: tiles.at(-1)?.dataset.start, lastLabel: tiles.at(-1)?.querySelector('b')?.textContent.trim(), ids: tiles.map((t) => t.dataset.start).join(',') };
    q('.start-tile[data-start="shortcuts"]').click(); await until(() => A.popups.isOpen('settings')); out.shortcuts = true; await A.popups.closeAll(); await sleep(150);
    q('.start-tile[data-start="welcome"]').click(); await until(() => A.popups.isOpen('welcome')); out.welcome = true; await A.popups.closeAll(); await sleep(150);
    q('.start-tile[data-start="data-editor"]').click(); await until(() => A.sheetLink.open); out.editor = !!A.doc();
    A.actions.closeSheetWindow(); await until(() => !A.sheetLink.open); q('.web-sheet')?.remove();
    return out;`);
  assert(r.n === 14, `${r.n} buttons: ${r.ids}`);
  assert(r.last === 'exit' && r.lastLabel === 'Exit', `last button ${r.last} "${r.lastLabel}"`);
  assert(r.ids.includes('data-editor,shortcuts,welcome,settings,exit') && !r.ids.includes('recent'), r.ids);
  assert(r.shortcuts && r.welcome && r.editor, JSON.stringify(r));
});

test('start.tilesOneLine', 'Every start page button has its icon and label on one line, left-aligned', async () => {
  const r = await run(`A.actions.showStartPage(true); await sleep(200); const bad = [];
    for (const tile of qa('.nc-tile, .start-tile')) {
      const t = tile.getBoundingClientRect(); const ic = tile.querySelector('.icon, .flag-slot')?.getBoundingClientRect(); const lb = tile.querySelector(':scope > b, :scope > span:not(.flag-slot)')?.getBoundingClientRect();
      if (!ic || !lb || !t.width) { bad.push((tile.dataset.value || tile.dataset.start) + ': parts'); continue; }
      const sameLine = Math.abs((ic.top + ic.bottom) / 2 - (lb.top + lb.bottom) / 2) < 6; const leftAligned = ic.left - t.left < 16 && lb.left > ic.right - 1;
      if (!sameLine || !leftAligned || t.height > 46) bad.push((tile.dataset.value || tile.dataset.start) + ': ' + Math.round(t.height) + 'px ' + JSON.stringify({ sameLine, leftAligned, ic: [ic.left - t.left, ic.top, ic.bottom], lb: [lb.left - t.left, lb.top, lb.bottom] }));
    }
    return { n: qa('.nc-tile, .start-tile').length, bad };`);
  assert(r.n > CHART_COUNT, `${r.n} tiles`);
  assert(!r.bad.length, `not one line: ${r.bad.slice(0, 8).join(' · ')}`);
});

test('start.distinctIcons', 'Every chart type has its own icon on the start page and in the gallery', async () => {
  const r = await run(`A.actions.showStartPage(true); await sleep(100); const icons = qa('.nc-tile .icon').map((x) => x.dataset.icon); const dots = icons.filter((x) => x === 'dot');
    const bodies = qa('.nc-tile .icon').map((x) => x.innerHTML); return { n: icons.length, unique: new Set(icons).size, bodies: new Set(bodies).size, dots: dots.length };`);
  assert(r.n === CHART_COUNT && r.unique === CHART_COUNT && r.bodies === CHART_COUNT && !r.dots, JSON.stringify(r));
});

test('start.typesDraw', 'A new chart of each of the 108 types (start page) draws its own starter data', async () => {
  const r = await run(`const bad = []; let n = 0;
    for (const id of qa('.nc-tile').map((b) => b.dataset.value)) {
      A.actions.showStartPage(true); await sleep(10); q('.nc-tile[data-value="' + id + '"]').click(); await until(() => svg() && doc()?.chart.type === id, 6000);
      n++; const text = svg().textContent; if (!marks()) bad.push(id + ':no marks'); else if (/Choose |No positive values|No numbers|고르세요|양수 값이 없습니다|숫자가 없습니다/.test(text)) bad.push(id + ':note');
      await A.actions.closeDoc(doc(), { force: true });
    }
    return { n, bad };`);
  assert(r.n === CHART_COUNT, `${r.n} types tried`);
  assert(!r.bad.length, r.bad.join(' '));
});

// ───────────────────────── chart themes and the chart background (user's requests)

test('theme.chartTheme', 'Each chart has its own chart theme (inspector, Chart menu), apart from the program theme', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('style'); await sleep(60);
    const options = qa('.ins-theme-tile[data-ins-theme]').map((b) => b.dataset.insTheme).filter((id) => id !== 'custom');
    const before = q('.ch-canvas .mark.bar').getAttribute('fill'); const appTheme = A.state.settings.theme;
    q('[data-ins-theme="forest"]').click(); await until(() => doc().chart.options.chartTheme === 'forest');
    const after = q('.ch-canvas .mark.bar').getAttribute('fill');
    const first = doc(); A.actions.newChart('column'); await until(() => doc() !== first); const other = doc().chart.options.chartTheme; await A.actions.closeDoc(doc(), { force: true });
    await A.run('chartTheme:midnight'); const menu = A.menus.SUBMENUS.chartThemes.items.length; const viaMenu = doc().chart.options.chartTheme;
    return { options, before, after, palette: null, appTheme, appAfter: A.state.settings.theme, other, menu, viaMenu, inChartMenu: A.menus.MENUS.chart.some((x) => typeof x === 'object' && x.sub === 'chartThemes') };`);
  assert(r.options.length === CHART_THEMES.length, `${r.options.length} chart themes in the inspector`);
  assert(r.before !== r.after, 'the bars kept their colour');
  assert(r.appAfter === r.appTheme, 'the program theme changed with the chart theme');
  assert(r.other === 'classic', `a new chart took ${r.other}`);
  assert(r.menu === CHART_THEMES.length && r.viaMenu === 'midnight' && r.inChartMenu, JSON.stringify(r));
});

test('theme.background', 'The chart background follows the program theme; its text and colours stay readable', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const read = () => ({ bg: q('.ch-canvas .chart-bg')?.getAttribute('fill'), title: q('.ch-canvas .chart-title')?.getAttribute('fill'), bars: qa('.ch-canvas .mark.bar').map((b) => b.getAttribute('fill')), surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() });
    const option = doc().chart.options.background;
    A.actions.updateSettings({ theme: 'light' }); await sleep(120); const light = read();
    A.actions.updateSettings({ theme: 'dark' }); await sleep(120); const dark = read();
    A.actions.setOption('palette', 'corporate'); await sleep(80); const darkCorporate = read();
    A.actions.setOption('background', 'chart'); await sleep(80); const paper = read();
    A.actions.setOption('background', 'theme'); A.actions.updateSettings({ theme: 'light' }); await sleep(80);
    return { option, light, dark, darkCorporate, paper, chartTheme: doc().chart.options.chartTheme };`);
  assert(r.option === 'theme', `a new chart's background is ${r.option}`);
  assert(r.light.bg?.toLowerCase() === r.light.surface.toLowerCase(), `light: ${r.light.bg} vs ${r.light.surface}`);
  assert(r.dark.bg?.toLowerCase() === r.dark.surface.toLowerCase() && r.dark.bg !== r.light.bg, `dark: ${r.dark.bg} vs ${r.dark.surface}`);
  assert(contrastRatio(r.dark.title, r.dark.bg) >= 4.5, `title ${r.dark.title} on ${r.dark.bg}`);
  for (const fill of new Set(r.darkCorporate.bars)) assert(contrastRatio(fill, r.darkCorporate.bg) >= 2.99, `bar ${fill} on ${r.darkCorporate.bg}`);
  assert(r.paper.bg === '#ffffff', `chart theme paper ${r.paper.bg}`);
});

test('theme.settings', 'Settings › Charts: the default chart theme of new charts', async () => {
  await closeAll();
  const r = await run(`A.actions.updateSettings({ chartTheme: 'ocean' }); A.actions.newChart('line'); await until(() => svg()); const t = doc().chart.options.chartTheme; const bg = doc().chart.options.background;
    A.actions.updateSettings({ chartTheme: 'classic' }); return { t, bg };`);
  assert(r.t === 'ocean' && r.bg === 'theme', JSON.stringify(r));
});

test('start.rowsFull', 'New chart: every group has 12 types and every row is full at any card width', async () => {
  const r = await run(`A.actions.showStartPage(true); await sleep(200); const groups = q('.nc-groups'); const out = [];
    for (const width of [1400, 1100, 900, 700, 560, 420]) {
      groups.style.width = width + 'px'; await sleep(60);
      for (const g of qa('.nc-group')) {
        const grid = g.querySelector('.nc-tiles'); const tiles = [...grid.children]; const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        const tops = [...new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top)))];
        const perRow = tops.map((top) => tiles.filter((t) => Math.round(t.getBoundingClientRect().top) === top).length);
        out.push({ width, group: g.querySelector('.start-sub span')?.textContent, count: tiles.length, columns, perRow });
      }
    }
    groups.style.width = ''; return out;`);
  const bad = r.filter((x) => x.count !== 12 || x.perRow.some((n) => n !== x.columns));
  assert(!bad.length, bad.slice(0, 4).map((x) => `${x.width}px ${x.group}: ${x.count} types, ${x.columns} columns, rows ${x.perRow.join('/')}`).join(' · '));
  assert(new Set(r.map((x) => x.columns)).size >= 3, `columns used: ${[...new Set(r.map((x) => x.columns))].join(', ')}`);
});

test('export.transparency', 'Export window: transparent background offered for PNG, WebP, GIF, AVIF, SVG, HTML only; files keep it', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const ui = await run(`A.run('exportChart'); await until(() => pop('export')?.querySelector('[data-ex-format]')); const out = {};
    for (const id of ['png', 'jpg', 'webp', 'gif', 'avif', 'svg', 'pdf', 'html', 'docx', 'markdown']) {
      pop('export').querySelector('[data-ex-format="' + id + '"]').click(); await sleep(60); const d = pop('export');
      out[id] = { offers: [...d.querySelectorAll('select[data-ex="background"] option')].some((o) => o.value === 'transparent'), note: d.querySelector('[data-ex-alpha]')?.dataset.exAlpha, mark: !!d.querySelector('[data-ex-format="' + id + '"] .ex-alpha') };
    }
    // Transparent on PNG, then JPEG (white), then back to PNG (transparent again).
    let d = pop('export'); d.querySelector('[data-ex-format="png"]').click(); await sleep(60); d = pop('export');
    const sel = d.querySelector('select[data-ex="background"]'); sel.value = 'transparent'; sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80);
    pop('export').querySelector('[data-ex-format="jpg"]').click(); await sleep(60); const onJpeg = pop('export').querySelector('select[data-ex="background"]').value;
    pop('export').querySelector('[data-ex-format="png"]').click(); await sleep(60); const backOnPng = pop('export').querySelector('select[data-ex="background"]').value;
    const checker = pop('export').querySelector('.ex-preview')?.classList.contains('checker');
    await A.popups.closeAll(); return { out, onJpeg, backOnPng, checker };`);
  for (const [id, x] of Object.entries(ui.out)) {
    const yes = ['png', 'webp', 'gif', 'avif', 'svg', 'html'].includes(id);
    assert(x.offers === yes && x.note === (yes ? 'yes' : 'no') && x.mark === yes, `${id}: ${JSON.stringify(x)}`);
  }
  assert(ui.onJpeg === 'white' && ui.backOnPng === 'transparent' && ui.checker, JSON.stringify(ui));
  // The files: PNG and WebP have see-through corners, GIF a transparency block, JPEG a white corner.
  const files = await run(`window.__downloads.length = 0; window.__blobs = {};
    for (const f of ['png', 'webp', 'gif', 'jpg']) await A.actions.exportChartAs({ format: f, scale: 1, background: 'transparent' }); await sleep(300);
    const corner = async (name) => { const bmp = await createImageBitmap(window.__blobs[name]); const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); return [...g.getImageData(2, 2, 1, 1).data]; };
    const out = {}; for (const name of Object.keys(window.__blobs)) { const ext = name.split('.').pop(); out[ext] = await corner(name);
      if (ext === 'gif') { const b = new Uint8Array(await window.__blobs[name].arrayBuffer()); let flag = -1; for (let i = 13; i < b.length - 7; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9) { flag = b[i + 3] & 1; break; } out.gifFlag = flag; } }
    return out;`);
  assert(files.png?.[3] === 0, `png corner ${files.png}`);
  assert(files.webp?.[3] === 0, `webp corner ${files.webp}`);
  assert(files.gifFlag === 1 && files.gif?.[3] === 0, `gif ${files.gif} flag ${files.gifFlag}`);
  assert(files.jpg?.[3] === 255 && files.jpg[0] > 240 && files.jpg[1] > 240 && files.jpg[2] > 240, `jpeg corner ${files.jpg}`);
});

// ───────────────────────── right panel: steppers, alignment, fine settings

test('panel.steppers', 'Every number in the right panel is a − value unit + stepper; steps change the chart at once', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const out = { raw: 0, steppers: 0 };
    for (const tab of ['data', 'style', 'axes', 'series', 'more']) { A.api.setInspectorTab(tab); await sleep(80); out.raw += qa('.ins-body input[type=number], .ins-body input[type=range]').length; out.steppers += qa('.ins-body .stepper').length;
      for (const st of qa('.ins-body .stepper')) { const kids = [...st.children].map((c) => c.className.split(' ')[0]); if (kids[0] !== 'stepper-button' || kids[1] !== 'stepper-value' || kids.at(-1) !== 'stepper-button') out.order = kids.join(','); } }
    A.api.setInspectorTab('style'); await sleep(80);
    const size = () => Number(q('.ch-canvas .chart-title').getAttribute('font-size'));
    const before = size(); const plus = q('.stepper[data-stepper="opt:titleSize"] [data-step-dir="1"]');
    plus.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); await sleep(120);
    const after = size(); const stored = doc().chart.options.titleSize;
    await sleep(700); const settled = doc().chart.options.titleSize; // released outside the panel: no more steps
    A.api.setInspectorTab('axes'); await sleep(80);
    const field = q('.stepper[data-stepper="opt:yMax"] .stepper-value'); field.value = '300'; field.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80); const yMax = doc().chart.options.yMax;
    const top = Math.max(...qa('.ch-canvas .tick').map((t) => Number(t.textContent.replace(/[^0-9.-]/g, '')) || 0));
    field.value = ''; field.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80);
    return { ...out, before, after, stored, settled, yMax, top, auto: doc().chart.options.yMax };`);
  assert(r.raw === 0 && r.steppers >= 15 && !r.order, `${r.raw} plain number inputs, ${r.steppers} steppers ${r.order ?? ''}`);
  assert(r.stored === 21 && r.after > r.before, `title size ${r.before} → ${r.after} (stored ${r.stored})`);
  assert(r.settled === 21, `the stepper kept stepping after the button was let go: ${r.settled}`);
  assert(r.yMax === 300 && r.top === 300 && r.auto === '', JSON.stringify(r));
});

test('panel.aligned', 'Right panel and Settings: every label and every control start on one vertical line', async () => {
  const panel = await run(`const out = {}; for (const tab of ['data', 'style', 'axes', 'series', 'more']) { A.api.setInspectorTab(tab); await sleep(80);
      const rows = qa('.ins-body .ins-row:not(.block):not(.ins-row-stack)').filter((r) => r.offsetParent && !r.closest('.ins-picked'));
      out[tab] = { labels: [...new Set(rows.map((r) => Math.round(r.querySelector('.ins-label').getBoundingClientRect().left)))], controls: [...new Set(rows.map((r) => Math.round((r.querySelector('.ins-control > *') ?? r.querySelector('.ins-control')).getBoundingClientRect().left)))] }; }
    return out;`);
  for (const [tab, x] of Object.entries(panel)) assert(x.labels.length === 1 && x.controls.length === 1, `${tab}: labels at ${x.labels}, controls at ${x.controls}`);
  const settings = await run(`A.popups.open('settings', { tab: 'charts' }); await until(() => pop('settings')?.querySelector('[data-action="tab"]')); const out = {};
    for (const b of [...pop('settings').querySelectorAll('[data-action="tab"]')]) { b.click(); await sleep(150); const d = pop('settings'); const tab = b.dataset.value ?? b.dataset.tab;
      const rows = [...d.querySelectorAll('.row')].filter((r) => r.querySelector('.row-control > *') && r.offsetParent);
      const lefts = [...new Set(rows.map((r) => Math.round(r.querySelector('.row-control > *').getBoundingClientRect().left)))];
      const widths = [...new Set(rows.map((r) => r.querySelector('.row-control > *')).filter((el) => el.matches('.stepper, select')).map((el) => Math.round(el.getBoundingClientRect().width)))];
      out[tab] = { lefts, widths, raw: d.querySelectorAll('input[type=number], input[type=range]').length }; }
    await A.popups.closeAll(); return out;`);
  for (const [tab, x] of Object.entries(settings)) {
    if (!x.lefts.length) continue;
    assert(x.lefts.length === 1 && x.widths.length <= 1 && !x.raw, `Settings ${tab}: controls at ${x.lefts}, widths ${x.widths}, ${x.raw} plain number inputs`);
  }
});

test('panel.fine', 'Fine settings reach the picture: titles, legend, axes, ticks, grid, plot area, marks, text', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const set = (o) => { doc().setChart({ options: o }); A.api.refresh?.(); };
    const draw = async (o) => { for (const [k, v] of Object.entries(o)) A.actions.setOption(k, v); await sleep(80); return svg(); };
    let s = await draw({ titleColor: '#7c3aed', titleSize: 30, titleBold: false, subtitleColor: '#0d9488' });
    const title = q('.ch-canvas .chart-title'); const sub = q('.ch-canvas .chart-subtitle');
    const titles = [title.getAttribute('fill'), title.getAttribute('font-weight'), sub.getAttribute('fill')];
    s = await draw({ axisColor: '#dc2626', axisWidth: 3, tickColor: '#2563eb', tickSize: 16, gridColor: '#f59e0b', gridWidth: 2, gridStyle: 'dashed' });
    const axis = q('.ch-canvas line.axis'); const tick = q('.ch-canvas .tick'); const grid = q('.ch-canvas line.grid');
    const axes = [axis.getAttribute('stroke'), axis.getAttribute('stroke-width'), tick.getAttribute('fill'), tick.getAttribute('font-size') > 14, grid.getAttribute('stroke'), grid.getAttribute('stroke-width'), grid.getAttribute('stroke-dasharray')];
    s = await draw({ yStep: 25 }); const ticks = qa('.ch-canvas .tick').map((t) => Number(t.textContent.replace(/[^0-9.-]/g, ''))).filter(Number.isFinite);
    s = await draw({ showYLabels: false, showXLabels: false }); const hidden = [qa('.ch-canvas .tick').length, qa('.ch-canvas .cat').length];
    s = await draw({ showYLabels: true, showXLabels: true, yTitle: 'Sales', axisTitleColor: '#be123c', axisTitleSize: 18 }); const at = q('.ch-canvas .axis-title[data-axis="y"]');
    const axisTitle = [at?.textContent, at?.getAttribute('fill'), Number(at?.getAttribute('font-size')) > 16];
    s = await draw({ showAxisTitles: false }); const noTitles = qa('.ch-canvas .axis-title').length;
    s = await draw({ plotBackground: '#f1f5f9', plotBorder: true, padding: 40, markOpacity: 0.5, markStroke: 2, markStrokeColor: '#111827' });
    const bar = q('.ch-canvas .mark.bar'); const plot = [!!q('.ch-canvas .plot-bg'), !!q('.ch-canvas .plot-border'), bar.getAttribute('opacity'), bar.getAttribute('stroke')];
    s = await draw({ legend: 'custom', legendX: 10, legendY: 20, legendBox: true, legendFontSize: 18, legendColor: '#047857', legendSwatch: 'circle' });
    const lg = q('.ch-canvas g.legend'); const box = lg.querySelector('.legend-box'); const vb = svg().viewBox.baseVal;
    const legend = [lg.dataset.legendPlace, Math.round((Number(box.getAttribute('x')) / vb.width) * 100), Math.round((Number(box.getAttribute('y')) / vb.height) * 100), box.getAttribute('fill') !== 'transparent', !!lg.querySelector('circle'), lg.querySelector('text').getAttribute('fill')];
    s = await draw({ dataLabels: true, textScale: 1.5, textColor: '#9a3412' }); const dl = q('.ch-canvas .data-label');
    const text = [dl.getAttribute('fill'), Number(dl.getAttribute('font-size')) > 14];
    return { titles, axes, ticks, hidden, axisTitle, noTitles, plot, legend, text };`);
  assert(r.titles.join() === '#7c3aed,500,#0d9488', `titles ${r.titles}`);
  assert(r.axes[0] === '#dc2626' && r.axes[1] === '3' && r.axes[2] === '#2563eb' && r.axes[3] && r.axes[4] === '#f59e0b' && r.axes[5] === '2' && r.axes[6] === '5 4', `axes ${r.axes}`);
  assert(r.ticks.length > 3 && r.ticks.every((v) => v % 25 === 0), `ticks ${r.ticks}`);
  assert(r.hidden[0] === 0 && r.hidden[1] === 0, `hidden tick labels ${r.hidden}`);
  assert(r.axisTitle[0] === 'Sales' && r.axisTitle[1] === '#be123c' && r.axisTitle[2] && r.noTitles === 0, `axis title ${r.axisTitle} / ${r.noTitles}`);
  assert(r.plot.join() === 'true,true,0.5,#111827', `plot ${r.plot}`);
  assert(r.legend[0] === 'custom' && Math.abs(r.legend[1] - 10) <= 1 && Math.abs(r.legend[2] - 20) <= 1 && r.legend[3] && r.legend[4] && r.legend[5] === '#047857', `legend ${r.legend}`);
  assert(r.text[0] === '#9a3412' && r.text[1], `text ${r.text}`);
});

test('chart.legendDrag', 'The legend is dragged with the mouse to any spot (its click does not hide a series)', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const lg = q('.ch-canvas g.legend'); const item = lg.querySelector('[data-legend]'); const b = item.getBoundingClientRect();
    const x = b.left + 5; const y = b.top + 5;
    item.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: x - 200, clientY: y - 250 }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: x - 200, clientY: y - 250 }));
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x - 200, clientY: y - 250 })); await sleep(120);
    const o = doc().chart.options; return { legend: o.legend, x: o.legendX, y: o.legendY, hidden: o.hidden.length, place: q('.ch-canvas g.legend')?.dataset.legendPlace, panel: (A.api.setInspectorTab('style'), await sleep(80), !!q('.stepper[data-stepper="opt:legendX"]')) };`);
  assert(r.legend === 'custom' && r.place === 'custom' && r.x > 0 && r.y > 0 && r.y < 80, JSON.stringify(r));
  assert(r.hidden === 0, 'the drag also hid a series');
  assert(r.panel, 'the Style tab shows no legend X / Y for the free spot');
  const undo = await run(`A.actions.undo(); await sleep(80); return doc().chart.options.legend;`);
  assert(undo === 'bottom', `undo → ${undo}`);
});

test('chart.axisTitleEdit', 'Double-clicking an axis title edits it (empty brings back the automatic title)', async () => {
  await closeAll();
  await openSample('height-weight');
  const r = await run(`const t = q('.ch-canvas .axis-title[data-axis="x"]'); const before = t?.textContent;
    t.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await until(() => pop('prompt')?.querySelector('input'));
    const d = pop('prompt'); const input = d.querySelector('[data-draft="value"]') ?? d.querySelector('input'); const shown = input.value; input.value = 'Height in cm'; input.dispatchEvent(new Event('input', { bubbles: true }));
    d.querySelector('[data-action="prompt-apply"]').click(); await until(() => doc().chart.options.xTitle === 'Height in cm'); await sleep(80);
    return { before, shown, after: q('.ch-canvas .axis-title[data-axis="x"]')?.textContent };`).catch((e) => ({ error: e.message }));
  assert(!r.error, r.error);
  assert(r.before && r.shown === r.before && r.after === 'Height in cm', JSON.stringify(r));
});

test('menus.chartParts', 'Right-click menus fit the part clicked (legend, axis title, axis, title, mark, plot) and always offer Export and Print', async () => {
  await closeAll();
  await openSample('monthly-sales');
  await run(`A.actions.setOption('yTitle', 'Sales'); await sleep(80); return 1;`);
  const r = await run(`const out = {};
    const open = async (el, name) => { const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 2, clientY: b.top + 2 }));
      await until(() => pop('menu')?.querySelector('.menu-item'), 5000).catch(() => null); const d = pop('menu');
      out[name] = d ? [...d.querySelectorAll('.menu-item')].map((x) => x.dataset.id ?? x.dataset.item ?? x.textContent.trim()) : []; await A.popups.closeAll(); await sleep(60); };
    await open(q('.ch-canvas g.legend [data-legend]'), 'legend'); await open(q('.ch-canvas .axis-title[data-axis="y"]'), 'axisTitle'); await open(q('.ch-canvas .tick'), 'axis');
    await open(q('.ch-canvas .chart-title'), 'title'); await open(q('.ch-canvas .mark.bar'), 'mark'); await open(q('.ch-canvas .chart-bg'), 'plot');
    await open(q('.dg-cell'), 'cell'); await open(q('[data-tab]'), 'tab'); return out;`);
  const has = (list, text) => list.some((x) => String(x).includes(text));
  for (const [part, list] of Object.entries(r)) {
    assert(list.length >= 3, `${part}: ${list.length} items`);
    assert(has(list, 'print') || has(list, '인쇄') || has(list, 'Print'), `${part} menu has no Print: ${list.join(' | ')}`);
    assert(has(list, 'export') || has(list, '내보내기') || has(list, 'Export'), `${part} menu has no Export: ${list.join(' | ')}`);
  }
  assert(has(r.legend, 'legendBox') || has(r.legend, 'Legend box') || has(r.legend, '범례 상자'), `legend menu ${r.legend}`);
  assert(has(r.axisTitle, 'editAxis') || has(r.axisTitle, 'Edit axis') || has(r.axisTitle, '축 제목 고치기'), `axis title menu ${r.axisTitle}`);
  assert(has(r.mark, 'hide') || has(r.mark, 'Hide') || has(r.mark, '숨기기'), `mark menu ${r.mark}`);
});

test('chart.mixed', 'Two or more ways of drawing together (columns + line + area, right axis); impossible mixes say so in a popup', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('series'); await sleep(80);
    const pick = (sel, v) => { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); };
    pick(q('select[data-series-kind="1"]'), 'line'); await sleep(80); pick(q('select[data-series-kind="2"]'), 'area'); await sleep(80); pick(q('select[data-series-axis="2"]'), 'right'); await sleep(120);
    const shape = { bars: qa('.ch-canvas .mark.bar').length, lines: qa('.ch-canvas path.mark.line').length, areas: qa('.ch-canvas .mark.area').length, rightTicks: qa('.ch-canvas .tick[text-anchor="start"]').length };
    const o = doc().chart.options; const stored = [o.seriesTypes[1], o.seriesTypes[2], o.seriesAxis[2]];
    // A stacked chart cannot mix: the popup says so and nothing changes.
    A.actions.setChartType('stackedColumn'); await sleep(120); A.api.setInspectorTab('series'); await sleep(80); const beforeRefused = JSON.stringify(doc().chart.options.seriesTypes);
    pick(q('select[data-series-kind="0"]'), 'line'); const popup = await until(() => pop('confirm')?.querySelector('.confirm-message'), 4000).then((m) => m.textContent, () => '');
    await A.popups.closeAll(); return { shape, stored, popup, before: beforeRefused, after: JSON.stringify(doc().chart.options.seriesTypes) };`);
  assert(r.shape.bars === 12 && r.shape.lines >= 1 && r.shape.areas >= 1 && r.shape.rightTicks >= 3, `mixed picture ${JSON.stringify(r.shape)}`);
  assert(r.stored.join() === 'line,area,right', `stored ${r.stored}`);
  assert(r.popup.length > 10, 'no popup for an impossible mix');
  assert(r.after === r.before, `the refused mix changed the chart: ${r.before} → ${r.after}`);
});

test('data.range', 'Chart the cells selected with the mouse; the rest fade; whole table again; a new chart from the selection', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const grid = A.view().grid; grid.setActive(2, 0); grid.setActive(6, 2, { extend: true }); await sleep(60);
    await A.run('chartFromSelection'); await sleep(150);
    const range = doc().chart.dataRange; const cats = qa('.ch-canvas .cat').map((c) => c.textContent);
    const bars = qa('.ch-canvas .mark.bar').length; const faded = qa('.dg-cell.out-chart').length; const lit = qa('.dg-cell.in-chart').length;
    A.api.setInspectorTab('data'); await sleep(60); const label = q('.ins-range-name')?.textContent;
    await A.run('clearDataRange'); await sleep(100); const whole = [doc().chart.dataRange, qa('.ch-canvas .mark.bar').length];
    grid.setActive(0, 0); grid.setActive(3, 1, { extend: true }); const n = A.state.docs.length; await A.run('newChartFromSelection'); await sleep(150);
    const made = [A.state.docs.length - n, doc().table.rows.length, doc().table.columns.length, qa('.ch-canvas .mark').length > 0];
    return { range, cats, bars, faded, lit, label, whole, made };`);
  assert(JSON.stringify(r.range) === '{"r0":2,"r1":6,"c0":0,"c1":2}', `range ${JSON.stringify(r.range)}`);
  assert(r.cats.length === 5 && r.bars === 10, `chart of the selection: ${r.cats.length} categories, ${r.bars} bars`);
  assert(r.faded > 0 && r.lit === 15, `grid shading: ${r.lit} in, ${r.faded} out`);
  assert(r.label === 'A4:C8', `range name ${r.label}`);
  assert(r.whole[0] == null && r.whole[1] === 36, `whole table ${r.whole}`);
  assert(r.made.join() === '1,4,2,true', `new chart from selection ${r.made}`);
});

test('data.orientation', 'Data typed across (series in rows) and down (series in columns) both draw', async () => {
  await closeAll();
  // A table typed across: the first column names the series, the months run along the header.
  const across = await run(`for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true });
    A.api.importText('Region,Jan,Feb,Mar,Apr\\nNorth,10,12,15,14\\nSouth,8,9,11,13\\nEast,5,7,6,9\\n', 'across.csv'); await until(() => pop('import')?.querySelector('[data-action="import-ok"]:not([disabled])'));
    pop('import').querySelector('[data-action="import-ok"]').click(); await until(() => svg()); await sleep(100);
    const down = { cats: qa('.ch-canvas .cat').map((c) => c.textContent), legend: qa('.ch-canvas .legend-item').length };
    await A.run('seriesInRows'); await sleep(150);
    const rows = { cats: qa('.ch-canvas .cat').map((c) => c.textContent), legend: [...qa('.ch-canvas .legend-item text')].map((t) => t.textContent), bars: qa('.ch-canvas .mark.bar').length, seriesIn: doc().chart.seriesIn };
    await A.run('seriesInColumns'); await sleep(100); return { down, rows, back: doc().chart.seriesIn };`);
  assert(across.down.cats.join() === 'North,South,East' && across.down.legend === 4, `series in columns ${JSON.stringify(across.down)}`);
  assert(across.rows.cats.join() === 'Jan,Feb,Mar,Apr' && across.rows.legend.join() === 'North,South,East' && across.rows.bars === 12 && across.rows.seriesIn === 'rows', `series in rows ${JSON.stringify(across.rows)}`);
  assert(across.back === 'columns', 'back to columns');
});

// ───────────────────────── menus, shortcuts, context menus

test('menus.chartGroups', 'Chart menu: one submenu per group, 108 types in all, every item named and enabled', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const groups = A.menus.MENUS.chart.filter((x) => typeof x === 'object' && x.sub.startsWith('types:')).map((x) => x.sub);
    const items = groups.flatMap((g) => A.menus.SUBMENUS[g].items); const raw = items.filter((id) => !A.commands[id] || A.t(A.commands[id].label) === A.commands[id].label);
    const names = groups.map((g) => A.t('submenu.' + g)).filter((n) => n.startsWith('submenu.'));
    return { groups: groups.length, items: items.length, unique: new Set(items).size, raw, names, disabled: items.filter((id) => !A.menus.enabled(id)) };`);
  assert(r.groups === CHART_GROUPS.length && r.items === CHART_COUNT && r.unique === CHART_COUNT, JSON.stringify(r));
  assert(!r.raw.length && !r.names.length && !r.disabled.length, JSON.stringify(r));
});

test('menus.everyItem', 'Every menu and submenu item is a command with a label and an icon (no raw keys)', async () => {
  const r = await run(`const bad = []; const all = [];
    const walk = (items, where) => { for (const it of items) { if (it === '-') continue; if (typeof it === 'object') { if (it.sub !== 'sampleList' && !A.menus.SUBMENUS[it.sub]) bad.push(where + ': no submenu ' + it.sub); else if (A.menus.SUBMENUS[it.sub]) walk(A.menus.SUBMENUS[it.sub].items, where + '›' + it.sub); continue; }
      all.push(it); const c = A.commands[it]; if (!c) { bad.push(where + ': ' + it); continue; } if (!c.icon) bad.push(it + ': no icon'); const text = A.t(c.label); if (!text || text === c.label) bad.push(it + ': ' + c.label); } };
    for (const [m, items] of Object.entries(A.menus.MENUS)) walk(items, m);
    for (const it of [...A.menus.TOOLBAR.flat(), ...A.menus.TOOLBAR_RIGHT.flat()]) if (it !== '-' && !A.commands[it] && it !== 'themeSplit') bad.push('toolbar: ' + it); // one widget: the theme split button
    return { n: all.length, bad };`);
  assert(r.n > 150, `${r.n} items`);
  assert(!r.bad.length, r.bad.slice(0, 10).join(' | '));
});

test('menus.shortcuts', 'Every keyboard shortcut runs its command', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const ran = []; const saved = {};
    for (const [, , , id] of A.menus.SHORTCUTS) if (!saved[id]) { saved[id] = A.commands[id].run; A.commands[id].run = () => { ran.push(id); }; A.commands[id].__spy = true; }
    const missed = [];
    try {
      for (const [k, shift, alt, id] of A.menus.SHORTCUTS) {
        if (!A.menus.enabled(id)) continue; const before = ran.length; const key = k === 'enter' ? 'Enter' : k;
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: shift && k.length === 1 && /[a-z]/.test(k) ? key.toUpperCase() : key, ctrlKey: true, shiftKey: shift, altKey: alt, bubbles: true, cancelable: true }));
        await sleep(5); if (ran.length === before || ran.at(-1) !== id) missed.push((shift ? 'Shift+' : '') + 'Ctrl+' + k + ' → ' + id);
      }
    } finally { for (const [id, fn] of Object.entries(saved)) { A.commands[id].run = fn; delete A.commands[id].__spy; } }
    return { n: A.menus.SHORTCUTS.length, missed };`);
  assert(!r.missed.length, `${r.missed.length}/${r.n} shortcuts did nothing: ${r.missed.join(', ')}`);
});

test('menus.context', 'Right-click menus: chart, grid cell, column header and tab offer their commands', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`const out = {};
    const open = async (el, name) => { el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })); await until(() => pop('menu')?.querySelector('.menu-item'), 5000).catch(() => null);
      const d = pop('menu'); out[name] = d ? d.querySelectorAll('.menu-item').length : 0; await A.popups.closeAll(); await sleep(60); };
    await open(q('.ch-canvas svg'), 'chart'); await open(q('.dg-cell'), 'cell'); await open(q('.dg-hcell'), 'header'); await open(q('[data-tab]'), 'tab');
    return out;`);
  for (const [name, n] of Object.entries(r)) assert(n >= 3, `${name} menu has ${n} items (${JSON.stringify(r)})`);
});

/** In-page helpers for the grid's right-click cases: real presses on cells, the real menu frame, a fresh sample. */
const GRID_CTX = `const cell = (r, c) => q('.dg-cell[data-row="' + r + '"][data-col="' + c + '"]');
  const press = (el, button = 0, shift = false) => { const b = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button, shiftKey: shift, clientX: b.left + 3, clientY: b.top + 3 })); window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); };
  const select = (r0, c0, r1, c1) => { press(cell(r0, c0)); press(cell(r1, c1), 0, true); };
  const rightClick = async (el) => { const b = el.getBoundingClientRect(); press(el, 2); el = document.elementFromPoint(b.left + 3, b.top + 3) ?? el; el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + 3, clientY: b.top + 3 })); await until(() => pop('menu')?.querySelector('.menu-item'), 5000).catch(() => { throw new Error('no menu at ' + window.__gs?.step + ' frame=' + !!q('.web-popup-menu') + ' vis=' + q('.web-popup-menu')?.style.visibility + ' items=' + JSON.stringify(pop('menu')?.body?.innerHTML?.slice(0, 200))); }); };
  const choose = async (...ids) => { for (const id of ids) { const item = await until(() => pop('menu')?.querySelector('.menu-item[data-id="' + id + '"]'), 3000).catch(() => null); if (!item) return 'missing ' + id; if (item.disabled) return 'disabled ' + id; item.click(); await sleep(40); } await until(() => !q('.web-popup-menu'), 3000).catch(() => null); await sleep(120); return q('.web-popup-menu') ? 'menu still open' : 'ok'; };
  const sel = () => { const s = A.view().grid.selection(); return [s.r0, s.c0, s.r1, s.c1].join(','); };
  const fresh = async () => { await A.popups.closeAll(); for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true }); A.actions.openSample('monthly-sales'); await until(() => svg()); await sleep(120); };
  const T = () => doc().table;`;

test('menus.gridSelection', 'Right-click inside a selected range, rows or columns keeps the selection for the menu', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`${GRID_CTX}
    const out = {}; window.__gs = out;
    out.step = 'range'; select(1, 1, 3, 2); await rightClick(cell(2, 2)); out.range = sel(); out.painted = qa('.dg-cell.sel').length; out.title = pop('menu')?.title ?? ''; await A.popups.closeAll(); await sleep(60);
    out.step = 'rows'; press(q('[data-rownum="1"]')); press(q('[data-rownum="3"]'), 0, true); await rightClick(q('[data-rownum="2"]')); out.rows = sel(); await A.popups.closeAll(); await sleep(60);
    out.step = 'column'; press(q('.dg-hcell[data-col="1"]')); await rightClick(q('.dg-hcell[data-col="1"]')); out.column = sel(); await A.popups.closeAll(); await sleep(60);
    out.step = 'outside'; select(1, 1, 3, 2); await rightClick(cell(6, 0)); out.outside = sel(); await A.popups.closeAll(); await sleep(60);
    out.lastRow = T().rows.length - 1; out.lastCol = T().columns.length - 1;
    return out;`);
  assert(r.range === '1,1,3,2' && r.painted === 6, `range lost on right-click: ${JSON.stringify(r)}`);
  assert(r.rows === `1,0,3,${r.lastCol}`, `rows lost on right-click: ${JSON.stringify(r)}`);
  assert(r.column === `0,1,${r.lastRow},1`, `column lost on right-click: ${JSON.stringify(r)}`);
  assert(r.outside === '6,0,6,0', `a right-click outside the range must select that cell: ${JSON.stringify(r)}`);
});

test('menus.gridItems', 'Every item of the grid right-click menu does its work on the selected cells and closes the menu', async () => {
  await closeAll();
  const r = await run(`${GRID_CTX}
    const out = {};
    const step = async (name, prepare, ids, check) => { try { await fresh(); const before = await prepare(); const how = await choose(...ids); out[name] = how === 'ok' ? (await check(before)) || 'ok' : how; } catch (e) { out[name] = 'error ' + (e?.message ?? e); } };
    let clip = ''; navigator.clipboard.writeText = async (t) => { clip = t; }; navigator.clipboard.readText = async () => '71\\t72\\r\\n73\\t74';
    const popOpen = async (kind) => { const ok = await until(() => q('.web-popup-' + kind), 4000).then(() => true).catch(() => false); await A.popups.closeAll(); return ok ? '' : kind + ' popup did not open'; };
    await step('asCategory', async () => { await rightClick(cell(0, 2)); }, ['custom:asCategory'], () => doc().chart.mapping.category === 2 ? '' : 'category ' + doc().chart.mapping.category);
    await step('asSeries', async () => { await rightClick(cell(0, 1)); return doc().chart.mapping.values.includes(1); }, ['custom:asSeries'], (had) => doc().chart.mapping.values.includes(1) !== had ? '' : 'series not toggled');
    await step('chartFromSelection', async () => { select(0, 0, 3, 1); await rightClick(cell(1, 1)); }, ['chartFromSelection'], () => JSON.stringify(doc().chart.dataRange) === JSON.stringify({ r0: 0, r1: 3, c0: 0, c1: 1 }) ? '' : 'range ' + JSON.stringify(doc().chart.dataRange));
    await step('clearDataRange', async () => { select(0, 0, 3, 1); await A.run('chartFromSelection'); await sleep(50); await rightClick(cell(1, 1)); }, ['clearDataRange'], () => doc().chart.dataRange == null ? '' : 'range kept');
    await step('newChartFromSelection', async () => { select(0, 0, 3, 1); await rightClick(cell(2, 1)); return A.state.docs.length; }, ['newChartFromSelection'], (n) => A.state.docs.length === n + 1 && T().rows.length === 4 && T().columns.length === 2 ? '' : 'docs ' + A.state.docs.length + ' rows ' + T().rows.length);
    await step('copyCells', async () => { select(0, 1, 2, 2); await rightClick(cell(1, 1)); clip = ''; return A.view().grid.selectionText(); }, ['copyCells'], (want) => clip === want && clip.split('\\r\\n').length === 3 ? '' : 'copied ' + JSON.stringify(clip));
    await step('pasteCells', async () => { select(1, 1, 2, 2); await rightClick(cell(2, 2)); }, ['pasteCells'], () => '');
    out.pasteCells = out.pasteCells === 'ok' ? (await until(() => T().rows[1][1] === 71, 2000).then(() => [T().rows[1][1], T().rows[1][2], T().rows[2][1], T().rows[2][2]].join() === '71,72,73,74' ? 'ok' : 'pasted wrong').catch(() => 'not pasted ' + T().rows[1][1])) : out.pasteCells;
    await step('clearCells', async () => { select(1, 1, 2, 2); await rightClick(cell(1, 2)); }, ['clearCells'], () => [T().rows[1][1], T().rows[1][2], T().rows[2][1], T().rows[2][2]].every((v) => v == null) ? '' : 'not cleared');
    await step('addRow', async () => { select(1, 1, 2, 2); await rightClick(cell(2, 1)); return T().rows.length; }, ['addRow'], (n) => T().rows.length === n + 1 && T().rows[3].every((v) => v == null) ? '' : 'rows ' + T().rows.length);
    await step('addColumn', async () => { select(1, 1, 2, 2); await rightClick(cell(2, 1)); return T().columns.length; }, ['addColumn'], (n) => T().columns.length === n + 1 && T().rows[0][3] == null ? '' : 'cols ' + T().columns.length);
    await step('deleteRows', async () => { select(1, 1, 3, 1); await rightClick(cell(2, 1)); return { n: T().rows.length, next: JSON.stringify(T().rows[4]) }; }, ['deleteRows'], (b) => T().rows.length === b.n - 3 && JSON.stringify(T().rows[1]) === b.next ? '' : 'rows ' + T().rows.length);
    await step('deleteColumns', async () => { select(1, 1, 1, 2); await rightClick(cell(1, 2)); return { n: T().columns.length, next: T().columns[3].name }; }, ['deleteColumns'], (b) => T().columns.length === b.n - 2 && T().columns[1].name === b.next ? '' : 'cols ' + T().columns.map((c) => c.name));
    await step('renameColumn', async () => { await rightClick(q('.dg-hcell[data-col="2"]')); }, ['renameColumn'], async () => { const d = await until(() => pop('prompt')?.querySelector('input'), 4000).catch(() => null); if (!d) return 'prompt did not open'; const ok = d.value === T().columns[2].name; await A.popups.closeAll(); return ok ? '' : 'prompt shows ' + d.value; });
    await step('columnType', async () => { await rightClick(cell(1, 2)); }, ['submenu:columnType', 'colType:text'], () => T().columns[2].type === 'text' ? '' : 'type ' + T().columns[2].type);
    await step('sortAsc', async () => { await rightClick(cell(1, 2)); }, ['sortAsc'], () => T().rows.every((row, i, a) => i === 0 || row[2] >= a[i - 1][2]) ? '' : 'not ascending');
    await step('sortDesc', async () => { await rightClick(cell(1, 2)); }, ['sortDesc'], () => T().rows.every((row, i, a) => i === 0 || row[2] <= a[i - 1][2]) ? '' : 'not descending');
    await step('transpose', async () => { await rightClick(cell(1, 1)); return [T().rows.length, T().columns.length]; }, ['transpose'], ([rows, cols]) => T().columns.length === rows + 1 && T().rows.length === cols - 1 ? '' : 'size ' + T().rows.length + 'x' + T().columns.length);
    await step('dataStats', async () => { await rightClick(cell(1, 1)); }, ['dataStats'], () => popOpen('datastats'));
    await step('exportData', async () => { await rightClick(cell(1, 1)); window.__downloads.length = 0; }, ['submenu:exportData', 'exportData:csv'], async () => (await until(() => window.__downloads.length, 4000).catch(() => 0)) ? '' : 'nothing saved');
    await step('exportChart', async () => { await rightClick(cell(1, 1)); }, ['exportChart'], () => popOpen('export'));
    await step('print', async () => { await rightClick(cell(1, 1)); }, ['print'], () => popOpen('print'));
    return out;`);
  const bad = Object.entries(r).filter(([, v]) => v !== 'ok');
  assert(Object.keys(r).length === 21, `${Object.keys(r).length} items tried`);
  assert(!bad.length, bad.map(([k, v]) => `${k}: ${v}`).join(' | '));
});

// ───────────────────────── per-command cases

// ───────────────────────── the data window (src/sheet.js), detached from the grid panel
// window.open is recorded by the harness, so the window's page runs in a frame here; it talks to the main window
// over the same BroadcastChannel as a real browser window.

const SHEET = `const openSheet = async () => {
    // The harness keeps popups as frames (popups.inline): the editor then opens as a frame of the page (.web-sheet);
    // otherwise its window.open address is recorded and opened in a frame here.
    await A.run('detachData');
    let f = document.querySelector('.web-sheet iframe');
    if (!f) {
      const url = window.__opened.filter((u) => u.includes('viewer=sheet')).at(-1);
      document.querySelector('#sheet-frame')?.remove();
      f = document.createElement('iframe');
      f.id = 'sheet-frame';
      f.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:860px;z-index:9999;border:0;background:#fff';
      f.src = url;
      document.body.append(f);
    }
    const frame = f;
    return until(() => frame.contentWindow.__mychartmasterSheet?.S.docId && frame.contentWindow, 10000);
  };
  const sheetFrame = () => document.querySelector('.web-sheet iframe, #sheet-frame');
  const closeSheet = async () => { const f = sheetFrame(); if (f) { f.contentWindow.__mychartmasterSheet?.run('dock'); await sleep(150); (f.closest('.web-sheet') ?? f).remove(); } await sleep(150); };
  const edit = async (W, r, c, text) => { const X = W.__mychartmasterSheet; X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(120); };`;
const sheetRun = (body) => run(`${SHEET}\n${body}`);

test('sheet.detach', 'The data editor detaches into its own window and docks back', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const icons = { toolbar: !!q('#toolbar [data-command="detachData"]'), pane: !!q('.pane-grid .pane-detach[data-command="detachData"]') };
    const W = await openSheet();
    const X = W.__mychartmasterSheet;
    const placeholder = q('.ch-view').classList.contains('grid-detached') && !q('.ch-detached').hidden && q('.ch-grid-body').hidden;
    const paneAttach = !!q('.pane-grid .pane-detach[data-command="attachData"]');
    const names = X.S.cells[0].join(',') === doc().table.columns.map((c) => c.name).join(',');
    const rows = X.S.cells.length - 1 === doc().table.rows.length;
    const ui = { menus: W.document.querySelectorAll('[data-menu]').length, tools: W.document.querySelectorAll('.sx-toolbar [data-cmd]').length, make: !!W.document.querySelector('.sx-toolbar .sx-make-chart'), formula: !!W.document.querySelector('.sx-formula'), namebox: W.document.querySelector('.sx-namebox').value, tab: W.document.querySelectorAll('.sx-tab').length };
    // The toolbar shows every button (never clipped).
    const bar = W.document.querySelector('.sx-toolbar'); const last = [...bar.children].at(-1).getBoundingClientRect();
    const whole = last.right <= bar.getBoundingClientRect().right + 1;
    await closeSheet();
    const back = !q('.ch-view').classList.contains('grid-detached') && !q('.ch-grid-body').hidden && !A.sheetLink.open;
    return { icons, placeholder, paneAttach, names, rows, ui, whole, back };`);
  assert(r.icons.toolbar && r.icons.pane, `detach icons ${JSON.stringify(r.icons)}`);
  assert(r.placeholder && r.paneAttach, 'grid panel does not show the detached state');
  assert(r.names && r.rows, 'the window does not show the chart data');
  assert(r.ui.menus === 11 && r.ui.tools > 30 && r.ui.make && r.ui.formula && r.ui.namebox === 'A2' && r.ui.tab === 1, JSON.stringify(r.ui));
  assert(r.whole, 'toolbar clipped');
  assert(r.back, 'docking did not bring the grid back');
});

test('sheet.formulas', 'Formulas in the data window: calculated, moved by fill, recalculated, saved, undone', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const W = await openSheet(); const X = W.__mychartmasterSheet;
    await edit(W, 0, 4, '합계');
    await edit(W, 1, 4, '=SUM(B2:D2)');
    const first = doc().table.rows[0][4];
    X.selectBox({ r0: 1, r1: 12, c0: 4, c1: 4 }); await X.run('fillDown'); await sleep(150);
    const filled = doc().table.rows.map((r) => r[4]);
    const sums = doc().table.rows.map((r) => r[1] + r[2] + r[3]);
    const shifted = doc().sheet.formulas['12,4'];
    await edit(W, 13, 1, '=AVERAGE(B2:B13)');
    await edit(W, 13, 2, '=IF(C2>100,"high","low")');
    await edit(W, 13, 3, '=1/0');
    const avg = doc().table.rows[12][1]; const wantAvg = doc().table.rows.slice(0, 12).reduce((a, r) => a + r[1], 0) / 12; const iff = doc().table.rows[12][2]; const err = doc().table.rows[12][3];
    // An edit in the main grid recalculates the formulas that read it.
    A.view().grid.api.onEdit(0, 1, '1000'); await sleep(150);
    const recalculated = doc().table.rows[0][4] === 1000 + doc().table.rows[0][2] + doc().table.rows[0][3];
    const inWindow = X.S.cells[1][4] === doc().table.rows[0][4];
    // A formula typed in the main grid works too and shows as a formula when edited again.
    A.view().grid.api.onEdit(1, 5, '=B3*2'); await sleep(150);
    const gridFormula = doc().table.rows[1][5] === doc().table.rows[1][1] * 2 && A.view().grid.api.formulaAt(1, 5) === '=B3*2';
    const saved = JSON.parse(doc().serialize()).sheet?.formulas?.['1,4'];
    const back = A.actions && (await X.run('undo'), await sleep(200), true) && doc().sheet?.formulas?.['2,5'] == null;
    return { first, filled, sums, shifted, avg, wantAvg, iff, err, recalculated, inWindow, gridFormula, saved, back, header: doc().table.columns[4].name };`);
  assert(r.first === r.sums[0], `SUM gave ${r.first}`);
  assert(JSON.stringify(r.filled) === JSON.stringify(r.sums), `fill down ${JSON.stringify(r.filled)}`);
  assert(r.shifted === '=SUM(B13:D13)', `moved formula ${r.shifted}`);
  assert(Math.abs(r.avg - r.wantAvg) < 1e-9 && r.iff === 'high' && r.err === '#DIV/0!', `${r.avg} ${r.iff} ${r.err}`);
  assert(r.recalculated && r.inWindow, 'formulas not recalculated after a grid edit');
  assert(r.gridFormula, 'formula typed in the main grid');
  assert(r.saved === '=SUM(B2:D2)', 'formulas not saved in .mychart');
  assert(r.back, 'undo from the data window');
  assert(r.header === '합계', 'header typed in row 1 renames the column');
  await sheetRun('await closeSheet();');
});

test('sheet.editing', 'Data window editing: keys, rows and columns, copy and paste, sort, formats, find, filter', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const W = await openSheet(); const X = W.__mychartmasterSheet; const ed = X.el().editor;
    const k = (key, extra = {}) => ed.dispatchEvent(new W.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
    X.select(1, 1); k('ArrowDown'); k('ArrowRight'); const moved = X.S.active.r === 2 && X.S.active.c === 2;
    k('ArrowDown', { ctrlKey: true }); const jumped = X.S.active.r === 12;
    k('Home', { ctrlKey: true }); const home = X.S.active.r === 0 && X.S.active.c === 0;
    // Typing starts an entry; Enter moves down.
    X.select(1, 1); k('7'); ed.value = '777'; ed.dispatchEvent(new W.Event('input', { bubbles: true })); k('Enter'); await sleep(120);
    const typed = doc().table.rows[0][1] === 777 && X.S.active.r === 2;
    X.select(2, 1); k('Delete'); await sleep(120); const cleared = doc().table.rows[1][1] == null;
    // Rows and columns.
    const rows0 = doc().table.rows.length, cols0 = doc().table.columns.length;
    X.select(3, 1); await X.run('insertRows'); await sleep(120); const insertedRow = doc().table.rows.length === rows0 + 1 && doc().table.rows[2].every((v) => v == null);
    await X.run('deleteRows'); await sleep(120); const deletedRow = doc().table.rows.length === rows0;
    X.select(1, 2); await X.run('insertColumns'); await sleep(120); const insertedCol = doc().table.columns.length === cols0 + 1;
    await X.run('deleteColumns'); await sleep(120); const deletedCol = doc().table.columns.length === cols0;
    // Copy and paste (formulas move like a copy).
    await edit(W, 1, 4, '=B2+C2');
    X.selectBox({ r0: 1, r1: 1, c0: 4, c1: 4 }); await X.run('copy');
    X.select(3, 4); X.pasteText(X.S.clip.text); await sleep(150);
    const pasted = doc().sheet.formulas['3,4'] === '=B4+C4';
    X.select(4, 6); X.pasteText('x\\ty\\n1\\t2'); await sleep(150);
    const external = X.S.cells[4][6] === 'x' && X.S.cells[5][7] === 2;
    // Sort by a column (the header row stays).
    X.select(1, 3); await X.run('sortDesc'); await sleep(150);
    const col = doc().table.rows.map((r) => r[3]).filter((v) => typeof v === 'number');
    const sorted = col.every((v, i) => i === 0 || col[i - 1] >= v) && doc().table.columns[0].name === X.S.cells[0][0];
    // Formats.
    X.selectBox({ r0: 1, r1: 3, c0: 1, c1: 2 }); await X.run('bold'); await X.run('formatCurrency'); await sleep(150);
    const fmt = doc().sheet.formats['2,2']; const shown = X.display(2, 2);
    // Find and replace.
    const label = doc().table.rows[5][0]; X.S.find.query = label; X.S.find.with = 'Renamed'; await X.run('replace'); W.document.querySelector('[data-find-act="replaceAll"]').click(); await sleep(150);
    const replaced = doc().table.rows.some((r) => r[0] === 'Renamed') && !doc().table.rows.some((r) => r[0] === label);
    // Filter: only some rows show.
    W.document.querySelector('[data-cmd="zoomIn"]')?.click(); await sleep(150);
    // AutoSum under a column.
    X.selectBox({ r0: 1, r1: 12, c0: 2, c1: 2 }); await X.run('autoSum'); await sleep(150);
    const autosum = doc().sheet.formulas['13,2'] === '=SUM(C2:C13)';
    return { moved, jumped, home, typed, cleared, insertedRow, deletedRow, insertedCol, deletedCol, pasted, external, sorted, fmt, shown, replaced, autosum, zoom: X.S.zoom };`);
  for (const key of ['moved', 'jumped', 'home', 'typed', 'cleared', 'insertedRow', 'deletedRow', 'insertedCol', 'deletedCol', 'pasted', 'external', 'sorted', 'replaced', 'autosum']) assert(r[key], `${key}: ${JSON.stringify(r)}`);
  assert(r.fmt?.b && r.fmt?.fmt === 'currency' && /[₩$]/.test(r.shown), `formats ${JSON.stringify(r.fmt)} ${r.shown}`);
  assert(r.zoom > 1, 'zoom');
  await sheetRun('await closeSheet();');
});

test('sheet.filter', 'Data window filter hides rows by value; the grid shows what is left', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const W = await openSheet(); const X = W.__mychartmasterSheet;
    await X.run('filter'); await sleep(100);
    const button = W.document.querySelector('[data-filter-col="0"]'); button.click(); await sleep(150);
    const fp = W.document.querySelector('.sx-filter-pop'); const values = fp.querySelectorAll('[data-fp-value]').length;
    const keep = doc().table.rows.slice(0, 3).map((r) => String(r[0])); for (const box of fp.querySelectorAll('[data-fp-value]')) box.checked = keep.includes(box.dataset.fpValue);
    fp.querySelector('[data-fp="ok"]').click(); await sleep(150);
    const shown = X.S.vis.filter((r) => r > 0 && r < 13).length;
    const status = W.document.querySelector('.sx-filtered')?.textContent ?? '';
    await X.run('clearFilter'); await sleep(100);
    return { values, shown, status, after: X.S.vis };`);
  assert(r.values === 12, `${r.values} values in the filter`);
  assert(r.shown === 3 && /3/.test(r.status), `${r.shown} rows shown, ${r.status}`);
  assert(r.after === null, 'filter not cleared');
  await sheetRun('await closeSheet();');
});

test('sheet.files', 'Data window opens xlsx / CSV files (sheet choice) and writes xlsx with formulas', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const csv = b64(new TextEncoder().encode('Name,Score\nKim,90\nLee,85\n'));
  const book = b64(await toXlsx(createTable(['Item', 'Qty', 'Price', 'Total'], [['a', 2, 10, 20], ['b', 3, 5, 15]]), { sheet: { formulas: { '1,3': '=B2*C2', '2,3': '=B3*C3' }, formats: {}, widths: {} } }));
  const r = await sheetRun(`const W = await openSheet(); const X = W.__mychartmasterSheet;
    const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const before = A.state.docs.length;
    W.__mychartmasterWebFiles = [{ name: 'scores.csv', content: bytes('${csv}') }];
    await X.run('openFile'); await until(() => A.state.docs.length === before + 1);
    const opened = doc().table.columns.map((c) => c.name).join(',') + '|' + doc().table.rows.length;
    await until(() => X.S.docId === doc().id);
    W.__mychartmasterWebFiles = [{ name: 'book.xlsx', content: bytes('${book}') }];
    await X.run('importReplace'); await sleep(400);
    const formulas = JSON.stringify(doc().sheet?.formulas ?? {});
    const total = doc().table.rows[1][3];
    const xlsx = await X.contentFor('xlsx');
    return { opened, formulas, total, size: xlsx.length, zip: xlsx[0] === 0x50 && xlsx[1] === 0x4b, csv: (await X.contentFor('csv')).split('\\n')[0] };`);
  assert(r.opened === 'Name,Score|2', `opened ${r.opened}`);
  assert(r.formulas === '{"1,3":"=B2*C2","2,3":"=B3*C3"}' && r.total === 15, `formulas from xlsx ${r.formulas} ${r.total}`);
  assert(r.zip && r.size > 500, 'xlsx not written');
  assert(/Item,Qty,Price,Total/.test(r.csv), `csv ${r.csv}`);
  await sheetRun('await closeSheet();');
});

test('sheet.makeChart', 'The data window makes a new chart from the selection or the whole sheet, and prints', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const W = await openSheet(); const X = W.__mychartmasterSheet;
    const before = A.state.docs.length;
    X.selectBox({ r0: 0, r1: 6, c0: 0, c1: 2 });
    W.document.querySelector('.sx-make-chart').click();
    await until(() => A.state.docs.length === before + 1); await until(() => svg());
    const made = { cols: doc().table.columns.map((c) => c.name).length, rows: doc().table.rows.length, marks: marks() };
    await until(() => X.S.docId === doc().id);
    const follows = X.S.cells.length - 1 === 6 && W.document.querySelectorAll('.sx-tab').length === 2;
    // Tabs in the window switch the chart in the main window.
    W.document.querySelectorAll('.sx-tab')[0].click(); await until(() => doc().id === A.state.docs[0].id);
    X.select(1, 1); await X.run('makeChart'); await until(() => A.state.docs.length === before + 2);
    const whole = doc().table.rows.length === 12 && doc().table.columns.length === 4;
    // Print: the program's print window in sheet mode.
    await X.run('print'); await until(() => pop('print')?.querySelector('.print-sheet .pp-sheet .ps-table'));
    const p = pop('print'); const pages = p.querySelectorAll('.print-sheet .pp-sheet').length;
    const cells = p.querySelectorAll('.print-sheet .ps-table td').length;
    const options = !!p.querySelector('[data-print-toggle="sheetGrid"]') && !!p.querySelector('[data-print-toggle="sheetHeadings"]');
    return { made, follows, whole, pages, cells, options };`);
  assert(r.made.cols === 3 && r.made.rows === 6 && r.made.marks > 0, `made ${JSON.stringify(r.made)}`);
  assert(r.follows, 'the window does not follow the new chart');
  assert(r.whole, 'one cell selected: the whole sheet');
  assert(r.pages >= 1 && r.cells >= 48 && r.options, `print ${JSON.stringify(r)}`);
  await sheetRun('await closeSheet(); await A.popups.closeAll();');
});

test('sheet.continue', 'Opening the data editor carries on the work (chart, selection, a cell being typed); with no chart it makes one', async () => {
  await closeAll();
  // No chart open: the editor makes a new blank chart and opens on it.
  const none = await sheetRun(`A.actions.showStartPage(true); await sleep(100);
    const enabled = A.menus.enabled('detachData');
    const W = await openSheet(); const X = W.__mychartmasterSheet;
    return { enabled, docs: A.state.docs.length, start: A.state.showStart, linked: X.S.docId === doc().id };`);
  assert(none.enabled && none.docs === 1 && !none.start && none.linked, `no chart: ${JSON.stringify(none)}`);
  await sheetRun('await closeSheet();');
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const grid = A.view().grid;
    // A cell being typed in the grid, and a range selected: the editor starts from there with the typed value kept.
    grid.setActive(2, 1); grid.edit('999'); await sleep(50);
    grid.anchor = { row: 2, col: 1 };
    const W = await openSheet(); const X = W.__mychartmasterSheet;
    await until(() => X.S.active.r === 3);
    const kept = doc().table.rows[2][1] === 999 && X.S.cells[3][1] === 999;
    const at = { r: X.S.active.r, c: X.S.active.c };
    // Back: the grid carries on from the editor's selection.
    X.select(7, 2);
    return { kept, at, sel: true };`);
  assert(r.kept, 'the value typed in the grid was lost');
  assert(r.at.r === 3 && r.at.c === 1, `editor started at ${JSON.stringify(r.at)}`);
  // Closing the editor (not docking) brings the data back into the main window's panel, even when it was folded.
  const back = await sheetRun(`A.actions.updateSettings({ showBottomPanel: false });
    const f = sheetFrame(); const X = f.contentWindow.__mychartmasterSheet;
    X.beginEdit('enter', ''); X.editText('4321');
    await X.run('closeWindow'); await sleep(250); (f.closest('.web-sheet') ?? f).remove();
    const grid = A.view().grid;
    return { open: A.sheetLink.open, shown: A.state.settings.showBottomPanel && !q('.ch-grid-body').hidden && !q('.ch-view').classList.contains('fold-bottom'),
      typed: doc().table.rows[6][2] === 4321, active: [grid.active.row, grid.active.col] };`);
  assert(!back.open && back.shown, `data not back in the panel: ${JSON.stringify(back)}`);
  assert(back.typed, 'the cell being typed in the editor was lost on close');
  assert(back.active[0] === 6 && back.active[1] === 2, `grid selection ${back.active}`);
});

test('sheet.tabs', 'Editor tabs sit at the top and close their chart', async () => {
  await closeAll();
  await openSample('monthly-sales');
  await openSample('monthly-sales');
  const r = await sheetRun(`const W = await openSheet(); const D = W.document;
    const tabs = D.querySelector('.sx-tabs'); const toolbar = D.querySelector('.sx-toolbar'); const fbar = D.querySelector('.sx-fbar');
    const top = tabs.getBoundingClientRect().top > toolbar.getBoundingClientRect().top && tabs.getBoundingClientRect().bottom <= fbar.getBoundingClientRect().top + 1 && !tabs.closest('footer');
    const before = A.state.docs.length; const count = D.querySelectorAll('.sx-tab').length;
    D.querySelectorAll('[data-tab-close]')[1].click(); await until(() => A.state.docs.length === before - 1);
    await until(() => D.querySelectorAll('.sx-tab').length === count - 1);
    // Closing the last tab leaves the editor with a new blank sheet.
    D.querySelector('[data-tab-close]').click(); await until(() => A.state.docs.length === 1 && doc().table.rows.length < 20 && W.__mychartmasterSheet.S.docId === doc().id);
    return { top, count, left: D.querySelectorAll('.sx-tab').length, closeButtons: D.querySelectorAll('[data-tab-close]').length };`);
  assert(r.top, 'tabs are not under the toolbar');
  assert(r.count === 2 && r.left === 1 && r.closeButtons === 1, JSON.stringify(r));
  await sheetRun('await closeSheet();');
});

// Every command of the data editor (menus, toolbar, shortcuts, right-click menus) with what it must do. A command
// added to sheet.js without a check here fails the case.
test('sheet.tablesAndFormats', 'Tables (Insert › Table, table design, table references) and the newer calculation, format, view and review commands', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const fmt = (r, c) => X.S.sheet.formats?.[r + ',' + c] ?? {};
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(60); };
    const go = async (id) => { await X.run(id); await sleep(80); };
    const okDialog = async () => { await until(() => D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')); D.querySelector('[data-dialog="ok"]').click(); await sleep(60); };
    const checks = {
      calculateSheet: async () => { await put(97, 8, '=2+3'); await go('calculateSheet'); const ok = cell(97, 8) === 5; X.select(97, 8); await go('clearContents'); return ok; },
      iterativeCalc: async () => {
        await put(96, 8, '=I97*0.5+10'); const before = cell(96, 8);
        const open = async (on) => { const p = X.run('iterativeCalc'); await until(() => D.querySelector('[data-it-on]')); D.querySelector('[data-it-on]').checked = on; await okDialog(); await p; await sleep(60); };
        await open(true); const v = cell(96, 8); const kept = X.S.sheet.calc?.iterate === true;
        await open(false); const back = cell(96, 8);
        X.select(96, 8); await go('clearContents');
        return before === '#CIRC!' && Math.abs(v - 20) < 0.01 && kept && back === '#CIRC!' && !X.S.sheet.calc;
      },
      createFromSelection: async () => { await put(90, 10, 'Alpha'); await put(91, 10, '5'); X.selectBox({ r0: 90, r1: 91, c0: 10, c1: 10 }); const p = X.run('createFromSelection'); await until(() => D.querySelector('[data-cn="top"]')); await okDialog(); await p; await put(92, 10, '=Alpha*2'); const ok = X.S.sheet.names?.Alpha === '$K$92' && cell(92, 10) === 10; X.selectBox({ r0: 90, r1: 92, c0: 10, c1: 10 }); await go('clearContents'); return ok; },
      doubleUnderline: async () => { X.select(2, 1); await go('doubleUnderline'); const ok = fmt(2, 1).u2 === true && D.querySelector('.sx-cell[data-r="2"][data-c="1"]').classList.contains('u2'); await go('doubleUnderline'); return ok && !fmt(2, 1).u2; },
      superscript: async () => { X.select(2, 1); await go('superscript'); const ok = fmt(2, 1).sup === true && D.querySelector('.sx-cell[data-r="2"][data-c="1"]').classList.contains('sup'); await go('superscript'); return ok && !fmt(2, 1).sup; },
      subscript: async () => { X.select(2, 1); await go('superscript'); await go('subscript'); const ok = fmt(2, 1).sub === true && !fmt(2, 1).sup; await go('subscript'); return ok && !fmt(2, 1).sub; },
      shrinkToFit: async () => { await put(95, 1, 'a long long long long long long text'); X.select(95, 1); await go('shrinkToFit'); const st = D.querySelector('.sx-cell[data-r="95"][data-c="1"]').getAttribute('style'); const ok = fmt(95, 1).shrink === true && /font-size:\\d/.test(st); await go('clearAll'); return ok; },
      alignJustify: async () => { X.select(2, 0); await go('alignJustify'); const ok = fmt(2, 0).align === 'justify'; await go('alignJustify'); return ok && !fmt(2, 0).align; },
      alignDistributed: async () => { X.select(2, 0); await go('alignDistributed'); const ok = fmt(2, 0).align === 'distributed' && D.querySelector('.sx-cell[data-r="2"][data-c="0"]').classList.contains('al-distributed'); await go('alignDistributed'); return ok; },
      hideFormula: async () => { await put(94, 1, '=1+1'); X.select(94, 1); await go('hideFormula'); const ok = fmt(94, 1).fhidden === true; await go('hideFormula'); X.select(94, 1); await go('clearAll'); return ok; },
      zoomSelection: async () => { X.selectBox({ r0: 0, r1: 2, c0: 0, c1: 1 }); await go('zoomSelection'); const ok = X.S.zoom > 1; await go('zoom100'); return ok; },
      headings: async () => { await go('headings'); const off = !X.S.headings && D.querySelector('.sx').classList.contains('no-headings'); await go('headings'); return off && X.S.headings; },
      workbookStats: async () => { const p = X.run('workbookStats'); await until(() => D.querySelector('[data-dialog-kind="workbookStats"]')); const ok = D.querySelectorAll('.sx-stats-table tr').length >= 12; await okDialog(); await p; return ok; },
      tableBlue: async () => { X.selectBox({ r0: 0, r1: 4, c0: 0, c1: 2 }); const p = X.run('tableBlue'); await okDialog(); await p; await sleep(60); return fmt(0, 0).fill === '#4472c4' && fmt(2, 0).fill === '#d9e1f2' && fmt(1, 1).bd === 'tblr' && X.S.sheet.tables?.[0]?.r1 === 4; },
      tableGreen: async () => { X.select(1, 1); await go('tableGreen'); return fmt(0, 0).fill === '#548235' && X.S.sheet.tables.length === 1; },
      tableOrange: async () => { X.select(1, 1); await go('tableOrange'); return fmt(0, 0).fill === '#c65911'; },
      tableGray: async () => { X.select(1, 1); await go('tableGray'); const ok = fmt(0, 0).fill === '#595959' && X.S.sheet.tables[0].style === 'gray'; await go('tableConvert'); X.selectBox({ r0: 0, r1: 4, c0: 0, c1: 2 }); await go('clearFormats'); return ok && !X.S.sheet.tables; },
      insertTable: async () => {
        await put(40, 0, 'Item'); await put(40, 1, 'Qty'); await put(41, 0, 'a'); await put(41, 1, '2'); await put(42, 0, 'b'); await put(42, 1, '3');
        X.select(41, 0); const p = X.run('insertTable'); await until(() => D.querySelector('[data-tbl-range]'));
        const range = D.querySelector('[data-tbl-range]').value; await okDialog(); await p; await sleep(60);
        const t = X.S.sheet.tables?.[0];
        return range === 'A41:B43' && t?.name === 'Table1' && t.r0 === 40 && t.r1 === 42 && fmt(40, 0).b === true;
      },
      tableDesignMenu: async () => { X.select(41, 0); await go('tableDesignMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 16; },
      tableName: async () => { X.select(41, 0); const p = X.run('tableName'); await until(() => D.querySelector('[data-dialog-input]')); D.querySelector('[data-dialog-input]').value = 'Sales'; await okDialog(); await p; return X.S.sheet.tables[0].name === 'Sales'; },
      tableSelect: async () => { X.select(42, 1); await go('tableSelect'); const b = X.sel(); return b.r0 === 40 && b.r1 === 42 && b.c0 === 0 && b.c1 === 1; },
      tableTotals: async () => { X.select(41, 0); await go('tableTotals'); return X.S.sheet.tables[0].totals && X.S.sheet.tables[0].r1 === 43 && cell(43, 0) === 'Total' && cell(43, 1) === 5; },
      tableTotalFn: async () => { X.select(41, 1); const p = X.run('tableTotalFn'); await until(() => D.querySelector('[data-tbl-fn]')); D.querySelector('[data-tbl-fn]').value = 'average'; await okDialog(); await p; await sleep(60); return cell(43, 1) === 2.5 && X.S.sheet.formulas['43,1'] === '=SUBTOTAL(101,Sales[Qty])'; },
      tableBanded: async () => { X.select(41, 0); const was = fmt(42, 0).fill; await go('tableBanded'); return !!was && !fmt(42, 0).fill && X.S.sheet.tables[0].banded === false; },
      tableBandedCols: async () => { X.select(41, 0); await go('tableBandedCols'); return !!fmt(41, 1).fill && !fmt(41, 0).fill; },
      tableFirstCol: async () => { X.select(41, 0); await go('tableFirstCol'); return fmt(41, 0).b === true && X.S.sheet.tables[0].firstCol === true; },
      tableLastCol: async () => { X.select(41, 0); await go('tableLastCol'); return fmt(42, 1).b === true && X.S.sheet.tables[0].lastCol === true; },
      tableFilterButton: async () => { X.select(41, 0); await go('tableFilterButton'); return X.S.sheet.tables[0].filter === false; },
      tableResize: async () => { X.select(41, 0); const p = X.run('tableResize'); await until(() => D.querySelector('[data-dialog-input]')); D.querySelector('[data-dialog-input]').value = 'A41:C44'; await okDialog(); await p; return X.S.sheet.tables[0].c1 === 2 && cell(40, 2) === 'Column3'; },
      tableConvert: async () => {
        // A formula in an empty table column fills it (table references), then the table becomes a range.
        await put(41, 2, '=[@Qty]*2'); await sleep(60);
        const filled = cell(42, 2) === 6 && X.S.sheet.formulas['42,2'] === '=[@Qty]*2';
        await put(30, 9, '=SUM(Sales[Qty])'); const sum = cell(30, 9) === 5;
        X.select(41, 0); await go('tableConvert');
        const ok = filled && sum && !X.S.sheet.tables && X.S.sheet.formulas['42,2'] === '=$B43*2' && X.S.sheet.formulas['30,9'] === '=SUM($B$42:$B$43)';
        X.selectBox({ r0: 30, r1: 44, c0: 0, c1: 9 }); await go('clearAll');
        return ok;
      },
    };
    const failed = [];
    for (const id of Object.keys(checks)) {
      try { if (!(await checks[id]())) failed.push(id); } catch (error) { failed.push(id + ': ' + (error?.message ?? error)); }
    }
    await closeSheet();
    return { failed, n: Object.keys(checks).length };`);
  assert(!r.failed.length, `failed: ${r.failed.join(' | ')}`);
  assert(r.n === 30, `checks ${r.n}`);
});

// The remaining spreadsheet tools (src/sheet-office.js), in two cases: objects, drawing and arranging; then the
// workbook-level tools. Every office command is checked by one of them (the second case checks that).
let officeChecked = [];
const OFFICE_HELPERS = `let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(60); };
    const go = async (id) => { await X.run(id); await sleep(80); };
    const okDialog = async () => { await until(() => D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')); D.querySelector('[data-dialog="ok"]').click(); await sleep(80); };
    const dlg = async (id, kind) => { const p = X.run(id); await until(() => D.querySelector('[data-dialog-kind="' + kind + '"]')); return p; };
    const objs = (kind) => (X.S.sheet.objects ?? []).filter((o) => !kind || o.kind === kind);
    const last = () => X.S.sheet.objects.at(-1);
    const pick = (o) => { X.office.clearMulti(); X.S.objSel = o.id; };
    // A file chooser that picks the given file at once.
    const withFile = async (file, fn) => {
      const click = W.HTMLInputElement.prototype.click;
      W.HTMLInputElement.prototype.click = function () { if (this.type !== 'file') { click.call(this); return; } Object.defineProperty(this, 'files', { value: [file] }); this.dispatchEvent(new W.Event('change')); };
      try { await fn(); } finally { W.HTMLInputElement.prototype.click = click; }
      await sleep(250);
    };
    const pngBytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4wcAARwzIHABXmgZBuV9YqwAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const xOf = (o) => X.rectOf({ r0: o.r, r1: o.r, c0: o.c, c1: o.c }).x / X.S.zoom + o.dx;
    const yOf = (o) => X.rectOf({ r0: o.r, r1: o.r, c0: o.c, c1: o.c }).y / X.S.zoom + o.dy;`;

test('sheet.officeObjects', 'Insert › diagram graphics, icons, 3D models, screenshot, art text, signature line, embedded file; Draw; arranging objects', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`${OFFICE_HELPERS}
    const checks = {
      insertDiagram: async () => {
        X.select(2, 6); const p = await dlg('insertDiagram', 'diagram');
        D.querySelector('[data-sa-layout="cycle"]').click(); D.querySelector('[data-sa-text]').value = 'Plan\\nBuild\\nShip'; D.querySelector('[data-sa-text]').dispatchEvent(new W.Event('input'));
        const preview = D.querySelector('[data-sa-preview] svg')?.dataset.layout; await okDialog(); await p; await sleep(60);
        const o = last();
        return preview === 'cycle' && o.kind === 'diagram' && o.layout === 'cycle' && o.items.join() === 'Plan,Build,Ship' && !!D.querySelector('[data-obj="' + o.id + '"] svg.sx-diagram');
      },
      objectEdit: async () => {
        pick(objs('diagram')[0]); const p = await dlg('objectEdit', 'diagram');
        D.querySelector('[data-sa-layout="pyramid"]').click(); await okDialog(); await p;
        return objs('diagram')[0].layout === 'pyramid';
      },
      insertIcon: async () => {
        X.select(12, 6); const n = objs('image').length; const p = await dlg('insertIcon', 'insertIcon');
        D.querySelector('[data-ic-q]').value = 'chart'; D.querySelector('[data-ic-q]').dispatchEvent(new W.Event('input'));
        D.querySelector('[data-ic]').click(); await okDialog(); await p; await sleep(60);
        return objs('image').length === n + 1 && last().src.startsWith('data:image/svg+xml;base64,') && last().w === 64;
      },
      insertModel3d: async () => {
        X.select(14, 6);
        const obj = 'v 0 0 0\\nv 1 0 0\\nv 0 1 0\\nv 0 0 1\\nf 1 2 3\\nf 1 2 4\\nf 1 3 4\\nf 2 3 4\\n';
        await withFile(new W.File([obj], 'tetra.obj'), () => go('insertModel3d'));
        const o = last();
        return o.kind === 'model3d' && o.mesh.f.length === 12 && D.querySelectorAll('[data-obj="' + o.id + '"] svg.sx-model3d polygon').length >= 2;
      },
      modelView: async () => {
        pick(objs('model3d')[0]); const p = await dlg('modelView', 'modelView');
        D.querySelector('[data-mv-view="right"]').click(); const shown = !!D.querySelector('[data-mv-preview] svg polygon');
        await okDialog(); await p;
        const o = objs('model3d')[0];
        return shown && o.yaw === 90 && o.pitch === 0;
      },
      insertScreenshot: async () => {
        const canvas = D.createElement('canvas'); canvas.width = 64; canvas.height = 40; const g = canvas.getContext('2d'); g.fillStyle = '#c00'; g.fillRect(0, 0, 64, 40);
        const md = W.navigator.mediaDevices ?? {};
        if (!W.navigator.mediaDevices) Object.defineProperty(W.navigator, 'mediaDevices', { value: md, configurable: true });
        const was = md.getDisplayMedia;
        md.getDisplayMedia = async () => { const s = canvas.captureStream(10); const tick = setInterval(() => g.fillRect(0, 0, 1, 1), 30); setTimeout(() => clearInterval(tick), 1500); return s; };
        const n = objs('image').length; X.select(16, 6);
        try { await go('insertScreenshot'); await until(() => objs('image').length === n + 1, 5000); } finally { md.getDisplayMedia = was; }
        return last().kind === 'image' && last().src.startsWith('data:image/png');
      },
      insertArtText: async () => {
        X.select(20, 6); const p = await dlg('insertArtText', 'artText');
        D.querySelector('[data-at-style="shadow"]').click(); D.querySelector('[data-at-text]').value = 'Hello'; await okDialog(); await p; await sleep(60);
        const o = last();
        return o.kind === 'arttext' && o.style === 'shadow' && o.text === 'Hello' && !!D.querySelector('[data-obj="' + o.id + '"] svg.sx-arttext filter');
      },
      insertSignature: async () => {
        X.select(24, 6); const p = await dlg('insertSignature', 'signatureSetup');
        D.querySelector('[data-sg="signer"]').value = 'Kim'; D.querySelector('[data-sg="title"]').value = 'Manager'; await okDialog(); await p; await sleep(60);
        const o = last();
        return o.kind === 'signature' && o.signer === 'Kim' && o.signTitle === 'Manager' && !o.signed;
      },
      signLine: async () => {
        pick(objs('signature')[0]); const p = await dlg('signLine', 'signLine');
        D.querySelector('[data-sg="name"]').value = 'Kim Lee'; await okDialog(); await p;
        const o = objs('signature')[0];
        return o.signed === 'Kim Lee' && !!o.signedAt && D.querySelector('[data-obj="' + o.id + '"]').textContent.includes('Kim Lee');
      },
      insertObjectFile: async () => {
        X.select(28, 6);
        await withFile(new W.File(['hello file'], 'notes.txt', { type: 'text/plain' }), () => go('insertObjectFile'));
        const o = last();
        return o.kind === 'file' && o.fileName === 'notes.txt' && o.data.startsWith('data:text/plain') && D.querySelector('[data-obj="' + o.id + '"]').textContent.includes('notes.txt');
      },
      openEmbedded: async () => {
        pick(objs('file')[0]); const got = []; const click = W.HTMLAnchorElement.prototype.click;
        W.HTMLAnchorElement.prototype.click = function () { if (this.download) got.push(this.download); else click.call(this); };
        try { await go('openEmbedded'); } finally { W.HTMLAnchorElement.prototype.click = click; }
        return got.join() === 'notes.txt';
      },
      // Draw: a pen stroke, a pencil stroke joining it, the eraser taking one away, then back to selecting.
      drawPen: async () => {
        await go('drawPen');
        const layer = D.querySelector('.sx-inklayer'); const box = X.el().objects.getBoundingClientRect();
        const at = (x, y) => ({ clientX: box.left + x, clientY: box.top + y, bubbles: true, button: 0, pointerId: 1 });
        layer.dispatchEvent(new W.PointerEvent('pointerdown', at(300, 420)));
        for (let i = 1; i <= 6; i++) W.dispatchEvent(new W.PointerEvent('pointermove', at(300 + i * 12, 420 + (i % 2) * 10)));
        W.dispatchEvent(new W.PointerEvent('pointerup', at(372, 420))); await sleep(80);
        const o = last();
        return X.S.ink === 'pen' && !!layer && o.kind === 'ink' && o.strokes.length === 1 && o.strokes[0].pts.length >= 12;
      },
      drawPencil: async () => {
        await go('drawPencil'); const layer = D.querySelector('.sx-inklayer'); const box = X.el().objects.getBoundingClientRect();
        const at = (x, y) => ({ clientX: box.left + x, clientY: box.top + y, bubbles: true, button: 0, pointerId: 1 });
        layer.dispatchEvent(new W.PointerEvent('pointerdown', at(300, 470))); W.dispatchEvent(new W.PointerEvent('pointermove', at(340, 480))); W.dispatchEvent(new W.PointerEvent('pointerup', at(340, 480))); await sleep(80);
        const o = objs('ink')[0];
        return X.S.ink === 'pencil' && objs('ink').length === 1 && o.strokes.length === 2 && o.strokes[1].alpha === 0.8;
      },
      drawHighlighter: async () => {
        X.S.inkLast = null; await go('drawHighlighter'); const layer = D.querySelector('.sx-inklayer'); const box = X.el().objects.getBoundingClientRect();
        const at = (x, y) => ({ clientX: box.left + x, clientY: box.top + y, bubbles: true, button: 0, pointerId: 1 });
        layer.dispatchEvent(new W.PointerEvent('pointerdown', at(500, 600))); W.dispatchEvent(new W.PointerEvent('pointermove', at(560, 600))); W.dispatchEvent(new W.PointerEvent('pointerup', at(560, 600))); await sleep(80);
        const s = last().strokes[0];
        return objs('ink').length === 2 && s.color === '#ffff00' && s.alpha === 0.4 && s.width >= 12;
      },
      drawEraser: async () => {
        await go('drawEraser'); const layer = D.querySelector('.sx-inklayer'); const box = X.el().objects.getBoundingClientRect();
        const o = objs('ink')[0]; const s = o.strokes[1]; const z = X.S.zoom;
        const x = (xOf(o) + s.pts[0] * o.w / o.vb[0]) * z; const y = (yOf(o) + s.pts[1] * o.h / o.vb[1]) * z;
        layer.dispatchEvent(new W.PointerEvent('pointerdown', { clientX: box.left + x, clientY: box.top + y, bubbles: true, button: 0 })); W.dispatchEvent(new W.PointerEvent('pointerup', {})); await sleep(80);
        return X.S.ink === 'eraser' && objs('ink')[0].strokes.length === 1;
      },
      drawSelect: async () => { await go('drawSelect'); return !X.S.ink && !D.querySelector('.sx-inklayer'); },
      inkColor: async () => { await go('inkColor'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 8; },
      ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => ['inkColor:' + i, async () => { await go('inkColor:' + i); const ok = X.S.ink === 'pen' && X.S.inkColor === ['#000000', '#c00000', '#0070c0', '#00b050', '#7030a0', '#ffc000', '#ffff00', '#ff66cc'][i]; await go('drawSelect'); return ok; }])),
      inkWidth: async () => { await go('inkWidth'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 3; },
      ...Object.fromEntries(['thin', 'medium', 'thick'].map((k) => ['inkWidth:' + k, async () => { await go('inkWidth:' + k); return X.S.inkWidth === k && X.commands['inkWidth:' + k].checked(); }])),
      // Arranging: three shapes chosen with Shift.
      'objAlign:left': async () => {
        for (const [r, c] of [[40, 1], [44, 3], [48, 6]]) { X.select(r, c); await go('shape:rect'); }
        const three = objs('rect').slice(-3); X.office.clearMulti(); X.S.objSel = null;
        for (const o of three) X.office.toggleMulti(o.id);
        W.__three = three.map((o) => o.id);
        await go('objAlign:left');
        const xs = W.__three.map((id) => xOf(X.S.sheet.objects.find((o) => o.id === id)));
        return D.querySelectorAll('.sx-obj.multi').length >= 2 && xs.every((x) => Math.abs(x - xs[0]) < 1.5);
      },
      'objAlign:right': async () => { await go('objAlign:right'); const os = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id)); const rs = os.map((o) => xOf(o) + o.w); return rs.every((x) => Math.abs(x - rs[0]) < 1.5); },
      'objAlign:center': async () => { await go('objAlign:center'); const os = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id)); const cs = os.map((o) => xOf(o) + o.w / 2); return cs.every((x) => Math.abs(x - cs[0]) < 1.5); },
      'objAlign:top': async () => { await go('objAlign:top'); const ys = W.__three.map((id) => yOf(X.S.sheet.objects.find((o) => o.id === id))); return ys.every((y) => Math.abs(y - ys[0]) < 1.5); },
      'objAlign:bottom': async () => { await go('objAlign:bottom'); const os = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id)); const bs = os.map((o) => yOf(o) + o.h); return bs.every((y) => Math.abs(y - bs[0]) < 1.5); },
      'objAlign:middle': async () => { await go('objAlign:middle'); const os = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id)); const ms = os.map((o) => yOf(o) + o.h / 2); return ms.every((y) => Math.abs(y - ms[0]) < 1.5); },
      objDistributeV: async () => {
        // Spread them out first: one at the top, one at the bottom, then evenly.
        const os = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id));
        let s = X.S.sheet; const anchor = (o, r) => ({ ...o, r, dy: 0 });
        X.S.sheet = { ...s, objects: s.objects.map((o) => (o.id === os[0].id ? anchor(o, 40) : o.id === os[1].id ? anchor(o, 43) : o.id === os[2].id ? anchor(o, 60) : o)) };
        await go('objDistributeV');
        const ys = W.__three.map((id) => yOf(X.S.sheet.objects.find((o) => o.id === id))).sort((a, b) => a - b);
        const h = X.S.sheet.objects.find((o) => o.id === W.__three[0]).h;
        return Math.abs((ys[1] - ys[0]) - (ys[2] - ys[1])) < 2 && ys[1] - ys[0] > h;
      },
      objDistributeH: async () => {
        await go('objAlign:top');
        let s = X.S.sheet; const os = W.__three.map((id) => s.objects.find((o) => o.id === id));
        X.S.sheet = { ...s, objects: s.objects.map((o) => (o.id === os[0].id ? { ...o, c: 1, dx: 0 } : o.id === os[1].id ? { ...o, c: 3, dx: 0 } : o.id === os[2].id ? { ...o, c: 9, dx: 0 } : o)) };
        await go('objDistributeH');
        const xs = W.__three.map((id) => xOf(X.S.sheet.objects.find((o) => o.id === id))).sort((a, b) => a - b);
        return Math.abs((xs[1] - xs[0]) - (xs[2] - xs[1])) < 2;
      },
      objGroup: async () => {
        await go('objGroup'); const g = W.__three.map((id) => X.S.sheet.objects.find((o) => o.id === id).grp);
        // Moving one moves the group: drag the first by 3 columns.
        X.office.clearMulti(); X.S.objSel = W.__three[0]; X.select(0, 0); await sleep(30);
        const before = W.__three.map((id) => xOf(X.S.sheet.objects.find((o) => o.id === id)));
        const node = D.querySelector('[data-obj="' + W.__three[0] + '"]'); const rc = node.getBoundingClientRect();
        node.dispatchEvent(new W.PointerEvent('pointerdown', { clientX: rc.left + 5, clientY: rc.top + 5, bubbles: true, button: 0 }));
        W.dispatchEvent(new W.PointerEvent('pointermove', { clientX: rc.left + 85, clientY: rc.top + 5 }));
        W.dispatchEvent(new W.PointerEvent('pointerup', { clientX: rc.left + 85, clientY: rc.top + 5 })); await sleep(80);
        const after = W.__three.map((id) => xOf(X.S.sheet.objects.find((o) => o.id === id)));
        const moved = after.map((x, i) => x - before[i]);
        return g[0] && g.every((x) => x === g[0]) && moved.every((d) => Math.abs(d - moved[0]) < 2) && moved[0] > 40;
      },
      objUngroup: async () => { X.S.objSel = W.__three[0]; await go('objUngroup'); return W.__three.every((id) => !X.S.sheet.objects.find((o) => o.id === id).grp); },
      objRotateRight: async () => { pick(X.S.sheet.objects.find((o) => o.id === W.__three[0])); await go('objRotateRight'); const o = X.S.sheet.objects.find((x) => x.id === W.__three[0]); return o.rot === 90 && D.querySelector('[data-obj="' + o.id + '"]').style.transform.includes('rotate(90deg)'); },
      objRotateLeft: async () => { await go('objRotateLeft'); await go('objRotateLeft'); return X.S.sheet.objects.find((x) => x.id === W.__three[0]).rot === 270; },
      objFlipH: async () => { await go('objFlipH'); const o = X.S.sheet.objects.find((x) => x.id === W.__three[0]); return o.flipH === true && D.querySelector('[data-obj="' + o.id + '"]').style.transform.includes('scaleX(-1)'); },
      objFlipV: async () => { await go('objFlipV'); return X.S.sheet.objects.find((x) => x.id === W.__three[0]).flipV === true; },
      objRotate: async () => {
        const p = await dlg('objRotate', 'objRotate'); D.querySelector('[data-rot]').value = '45'; D.querySelector('[data-oname]').value = 'Box A'; D.querySelector('[data-size="w"]').value = '120'; await okDialog(); await p;
        const o = X.S.sheet.objects.find((x) => x.id === W.__three[0]);
        return o.rot === 45 && o.name === 'Box A' && o.w === 120;
      },
      arrangeMenu: async () => { await go('arrangeMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 16; },
      selectionPane: async () => {
        await go('selectionPane'); const pane = D.querySelector('.sx-selpane');
        const rows = pane?.querySelectorAll('li[data-sp-id]').length;
        const named = [...pane.querySelectorAll('li .name')].some((x) => x.textContent === 'Box A');
        pane.querySelector('li[data-sp-id="' + W.__three[0] + '"] [data-sp="eye"]').click(); await sleep(80);
        const hidden = X.S.sheet.objects.find((x) => x.id === W.__three[0]).hidden === true && !D.querySelector('.sx-objects [data-obj="' + W.__three[0] + '"]');
        D.querySelector('.sx-selpane [data-sp="showAll"]').click(); await sleep(80);
        const back = !!D.querySelector('.sx-objects [data-obj="' + W.__three[0] + '"]');
        await go('selectionPane');
        return rows === X.S.sheet.objects.length && named && hidden && back && !D.querySelector('.sx-selpane');
      },
    };
    const failed = [];
    for (const id of Object.keys(checks)) {
      try { if (!(await checks[id]())) failed.push(id); } catch (error) { failed.push(id + ': ' + (error?.message ?? error)); }
    }
    // The newer objects go through an xlsx file and come back.
    await closeSheet();
    return { failed, ids: Object.keys(checks) };`);
  officeChecked = r.ids ?? [];
  assert(!r.failed.length, `failed: ${r.failed.join(' | ')}`);
});

test('sheet.officeBook', 'Themes, background, thesaurus, edit ranges, windows, Quick Analysis, properties, Inspect Document, R1C1, links, AI and Python functions', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`${OFFICE_HELPERS}
    const checks = {
      themes: async () => { await go('themes'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 6; },
      'theme:ocean': async () => { await go('theme:ocean'); await until(() => X.S.workbook?.theme?.name === 'ocean').catch(() => false); return X.S.workbook?.theme?.name === 'ocean' && D.querySelector('.sx').classList.contains('themed') && D.querySelector('.sx').style.getPropertyValue('--sx-theme-font').includes('Verdana'); },
      'theme:sunset': async () => { await go('theme:sunset'); return !!(await until(() => X.S.workbook?.theme?.name === 'sunset').catch(() => false)); },
      'theme:forest': async () => { await go('theme:forest'); return !!(await until(() => X.S.workbook?.theme?.name === 'forest').catch(() => false)); },
      'theme:slate': async () => { await go('theme:slate'); return !!(await until(() => X.S.workbook?.theme?.name === 'slate').catch(() => false)); },
      'theme:violet': async () => { await go('theme:violet'); return !!(await until(() => X.S.workbook?.theme?.name === 'violet').catch(() => false)); },
      themeFonts: async () => { const p = await dlg('themeFonts', 'themeFonts'); D.querySelector('[data-tf="minor"]').value = 'Georgia'; await okDialog(); await p; return X.S.workbook.theme.minor === 'Georgia'; },
      'theme:office': async () => { await go('theme:office'); return !!(await until(() => !X.S.workbook?.theme).catch(() => false)); },
      sheetBackground: async () => {
        await withFile(new W.File([pngBytes], 'bg.png', { type: 'image/png' }), () => go('sheetBackground'));
        return X.S.sheet.background?.startsWith('data:image/png') && X.el().body.style.backgroundImage.includes('data:image/png') && D.querySelector('.sx').classList.contains('has-bg');
      },
      deleteBackground: async () => { await go('deleteBackground'); return !X.S.sheet.background && !X.el().body.style.backgroundImage; },
      thesaurus: async () => {
        W.__MYCHARTMASTER_HTTP__ = async (url) => (url.includes('rel_syn=increase') ? JSON.stringify([{ word: 'boost' }]) : '[]');
        await put(70, 1, 'increase'); X.select(70, 1);
        const p = await dlg('thesaurus', 'thesaurus');
        await until(() => D.querySelector('[data-th-word="boost"]'));
        const builtIn = !!D.querySelector('[data-th-word="rise"]');
        D.querySelector('[data-th-word="rise"]').click(); await okDialog(); await p;
        delete W.__MYCHARTMASTER_HTTP__;
        return builtIn && cell(70, 1) === 'rise';
      },
      allowEditRanges: async () => {
        X.selectBox({ r0: 71, r1: 72, c0: 1, c1: 1 }); const p = await dlg('allowEditRanges', 'editRanges');
        D.querySelector('[data-er="title"]').value = 'Inputs'; D.querySelector('[data-er="pw"]').value = 'pw'; D.querySelector('[data-er-add]').click(); await sleep(40);
        const listed = D.querySelectorAll('[data-er-rows] [data-er-del]').length === 1; await okDialog(); await p;
        const e = X.S.sheet.editRanges?.[0];
        return listed && e?.title === 'Inputs' && e.box.r0 === 71 && e.box.r1 === 72 && e.password === 'pw';
      },
      unlockEditRange: async () => {
        X.S.sheet = { ...X.S.sheet, protect: { on: true } }; X.select(71, 1);
        X.beginEdit('enter', ''); await until(() => D.querySelector('[data-dialog-kind="unlockRange"]'));
        const asked = !X.S.editing; D.querySelector('[data-ur]').value = 'pw'; await okDialog();
        X.beginEdit('enter', ''); const open = !!X.S.editing; X.cancelEdit();
        X.select(73, 1); X.beginEdit('enter', ''); const stillLocked = !X.S.editing && !D.querySelector('[data-dialog-kind="unlockRange"]');
        X.S.sheet = { ...X.S.sheet, protect: undefined };
        return asked && open && stillLocked && X.commands.unlockEditRange.enabled() === false;
      },
      hideWindow: async () => { await go('hideWindow'); return X.S.winHidden && !!D.querySelector('.sx-hiddenwin') && X.commands.unhideWindow.enabled(); },
      unhideWindow: async () => { await go('unhideWindow'); return !X.S.winHidden && !D.querySelector('.sx-hiddenwin'); },
      switchWindow: async () => { const p = await dlg('switchWindow', 'switchWindow'); const n = D.querySelectorAll('[data-sw]').length; await okDialog(); await p; return n === X.S.docs.length && n >= 1; },
      focusCell: async () => { X.select(3, 2); await go('focusCell'); const bands = D.querySelectorAll('.sx-focusband').length; await go('focusCell'); return bands === 2 && !D.querySelector('.sx-focusband'); },
      quickAnalysis: async () => {
        await put(80, 1, '1'); await put(81, 1, '2'); await put(82, 1, '3'); X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 });
        const p = await dlg('quickAnalysis', 'quickAnalysis');
        const tabs = D.querySelectorAll('[data-qa-tab]').length; D.querySelector('[data-qa-tab="totals"]').click(); await sleep(30);
        D.querySelector('[data-qa="qaSum"]').click(); await p; await sleep(80);
        return tabs === 5 && cell(83, 1) === 6 && X.S.sheet.formulas['83,1'] === '=SUM(B81:B83)';
      },
      qaSum: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 }); await go('qaSum'); return cell(83, 1) === 6; },
      qaAverage: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 }); await go('qaAverage'); return cell(83, 1) === 2; },
      qaCount: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 }); await go('qaCount'); return cell(83, 1) === 3; },
      qaPercent: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 }); await go('qaPercent'); return cell(83, 1) === 1 && X.S.sheet.formats['83,1']?.fmt === 'percent'; },
      qaRunning: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 1 }); await go('qaRunning'); return cell(80, 2) === 1 && cell(81, 2) === 3 && cell(82, 2) === 6; },
      qaSumRight: async () => { X.selectBox({ r0: 80, r1: 82, c0: 1, c1: 2 }); await go('qaSumRight'); return cell(80, 3) === 2 && cell(82, 3) === 9; },
      docProperties: async () => { const p = await dlg('docProperties', 'docProperties'); D.querySelector('[data-prop="title"]').value = 'Sales plan'; D.querySelector('[data-prop="keywords"]').value = 'q4'; await okDialog(); await p; return X.S.workbook?.props?.title === 'Sales plan' && X.S.workbook.props.keywords === 'q4' && !!X.S.workbook.props.created; },
      inspectDocument: async () => {
        const p = await dlg('inspectDocument', 'inspectDocument');
        const found = !!D.querySelector('[data-in="properties"]');
        D.querySelector('[data-in-remove="properties"]').click(); await sleep(120);
        const gone = !X.S.workbook?.props && !D.querySelector('[data-in="properties"]');
        await okDialog(); await p;
        return found && gone;
      },
      referenceStyle: async () => {
        await put(90, 2, '=B91*2'); await go('referenceStyle');
        const head = D.querySelector('.sx-ch[data-col="0"]').textContent.trim(); X.select(90, 2); await sleep(30);
        const shown = X.el().formula.value; const box = X.el().namebox.value;
        await put(91, 2, '=R[-1]C*10');
        const typed = X.S.sheet.formulas['91,2'];
        await go('referenceStyle');
        return head === '1' && shown === '=RC[-1]*2' && box === 'R91C3' && typed === '=C91*10' && D.querySelector('.sx-ch[data-col="0"]').textContent.trim() === 'A';
      },
      editLinks: async () => {
        await put(95, 1, '=[Budget.xlsx]Sheet1!B2*2');
        const before = cell(95, 1);
        X.office.keepLink('Budget.xlsx', { Sheet1: [['a', 'b'], [1, 21]] }); await sleep(60); await put(96, 1, '=[Budget.xlsx]Sheet1!B2*2');
        const after = cell(96, 1);
        const p = await dlg('editLinks', 'editLinks');
        const listed = !!D.querySelector('[data-ln="Budget.xlsx"]');
        D.querySelector('[data-ln="Budget.xlsx"] [data-ln-act="break"]').click(); await sleep(120);
        await okDialog(); await p;
        return String(before).startsWith('#') && after === 42 && listed && !X.S.sheet.formulas['95,1'] && !X.S.sheet.formulas['96,1'] && cell(96, 1) === 42 && !(X.S.workbook?.links ?? []).length;
      },
      aiSettings: async () => {
        const p = await dlg('aiSettings', 'aiSettings'); D.querySelector('[data-ai="model"]').value = 'test-model'; await okDialog(); await p;
        const kept = JSON.parse(W.localStorage.getItem('mychartmaster.ai')).model === 'test-model'; W.localStorage.removeItem('mychartmaster.ai'); return kept;
      },
      PY: async () => {
        W.__MYCHARTMASTER_PY__ = (code, data) => (data['B81:B83'] ? data['B81:B83'].flat().reduce((a, b) => a + b, 0) * 10 : null);
        await put(100, 1, '=PY("sum(xl(\\'B81:B83\\'))")');
        await until(() => cell(100, 1) === 60, 4000).catch(() => null);
        delete W.__MYCHARTMASTER_PY__;
        return cell(100, 1) === 60;
      },
      COPILOT: async () => {
        W.__MYCHARTMASTER_AI__ = async (prompt) => (prompt.startsWith('Fruit') ? '1. apple\\n2. pear' : '');
        await put(102, 1, '=COPILOT("Fruit names")');
        await until(() => cell(103, 1) === 'pear', 4000).catch(() => null);
        delete W.__MYCHARTMASTER_AI__;
        return cell(102, 1) === 'apple' && cell(103, 1) === 'pear';
      },
      tableHeaderRow: async () => {
        await put(110, 0, 'Item'); await put(110, 1, 'Qty'); await put(111, 0, 'a'); await put(111, 1, '2'); await put(112, 0, 'b'); await put(112, 1, '3');
        X.select(111, 0); const p = X.run('insertTable'); await okDialog(); await p; await sleep(60);
        X.select(111, 0); await go('tableHeaderRow');
        const t = X.S.sheet.tables.find((x) => x.r0 === 111);
        const off = t?.header === false && cell(110, 0) == null && t.columns.join() === 'Item,Qty';
        await put(120, 1, '=SUM(' + t.name + '[Qty])'); const sum = cell(120, 1) === 5;
        X.select(111, 0); await go('tableHeaderRow');
        const t2 = X.S.sheet.tables.find((x) => x.name === t.name);
        return off && sum && t2.r0 === 110 && t2.header !== false && cell(110, 1) === 'Qty';
      },
      // Last: View Side by Side needs a second sheet.
      viewSideBySide: async () => {
        if ((X.S.sheets?.names ?? []).length < 2) { await go('sheetAdd'); await until(() => (X.S.sheets?.names ?? []).length >= 2); await sleep(150); }
        const p = await dlg('viewSideBySide', 'sideBySide'); const other = D.querySelector('[data-sbs]').value; await okDialog(); await p; await sleep(60);
        const pane = D.querySelector('.sx-view2'); const ok = !!pane && pane.querySelector('header b').textContent.includes(other) && X.S.view2.sheet === other && X.commands.viewSideBySide.checked();
        await go('viewSideBySide');
        return ok && !D.querySelector('.sx-view2');
      },
    };
    const failed = [];
    for (const id of Object.keys(checks)) {
      try { if (!(await checks[id]())) failed.push(id); } catch (error) { failed.push(id + ': ' + (error?.message ?? error)); }
    }
    const all = Object.keys(X.office.commands);
    await closeSheet();
    return { failed, ids: Object.keys(checks), all };`);
  assert(!r.failed.length, `failed: ${r.failed.join(' | ')}`);
  // Coverage of both cases (when the first one ran too, as in a whole run).
  const unchecked = officeChecked.length ? r.all.filter((id) => !officeChecked.includes(id) && !r.ids.includes(id)) : [];
  assert(!unchecked.length, `office commands without a check: ${unchecked.join(', ')}`);
});

test('sheet.everyCommand', 'Every data editor command works: file, edit, view, insert, format, data, window', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const csv = b64(new TextEncoder().encode('Name,Score\nKim,90\nLee,85\n'));
  const r = await sheetRun(`let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const baseId = doc().id;
    const downloads = [];
    const hook = () => { W.showSaveFilePicker = undefined; W.HTMLAnchorElement.prototype.click = function () { if (this.download) downloads.push(this.download); }; };
    hook();
    const base = async () => { if (X.S.docId === baseId && doc().id === baseId) return; D.querySelector('[data-tab="' + baseId + '"]').click(); await until(() => doc().id === baseId && X.S.docId === baseId); };
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const fmt = (r, c) => X.S.sheet.formats?.[r + ',' + c] ?? {};
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(60); };
    const go = async (id) => { await X.run(id); await sleep(80); };
    const okDialog = async () => { await until(() => D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')); D.querySelector('[data-dialog="ok"]').click(); await sleep(60); };
    // The text-field commands use the clipboard: a stand-in keeps the case independent of the browser's permission.
    const fakeClip = { text: '' };
    Object.defineProperty(W.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { fakeClip.text = t; }, readText: async () => fakeClip.text } });
    const textField = (value) => { let f = D.querySelector('#sx-test-field'); if (!f) { f = D.createElement('input'); f.id = 'sx-test-field'; D.body.append(f); } f.value = value; X.S.textTarget = f; return f; };
    const rule = async (id, op, col, a, b = '') => {
      X.selectBox({ r0: 1, r1: 12, c0: col, c1: col }); const p = X.run(id);
      await until(() => D.querySelector('[data-cf="a"]'));
      const ok0 = D.querySelector('[data-cf="op"]').value === op;
      D.querySelector('[data-cf="a"]').value = a; D.querySelector('[data-cf="b"]').value = b;
      await okDialog(); await p; await sleep(60);
      const ok = ok0 && fmt(5, col).cf?.op === op && /#ffc7ce/i.test(D.querySelector('.sx-cell[data-r="5"][data-c="' + col + '"]').getAttribute('style'));
      await go('condClearAll'); return ok;
    };
    const orient = async (id, rot) => { X.select(2, 3); await go(id); return fmt(2, 3).rot === rot && !!D.querySelector('.sx-cell[data-r="2"][data-c="3"] span.rot'); };
    const checks = {
      undo: async () => { await put(1, 1, '555'); await go('undo'); return cell(1, 1) !== 555 && doc().table.rows[0][1] !== 555; },
      redo: async () => { await go('redo'); return cell(1, 1) === 555; },
      copy: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('copy'); return X.S.clip?.text.split('\\r\\n').length === 2 && !!X.S.clip.marquee; },
      paste: async () => { X.select(20, 1); await go('paste'); return cell(20, 1) === cell(1, 1) && cell(21, 2) === cell(2, 2); },
      cut: async () => { X.select(20, 1); await go('cut'); X.select(22, 5); await go('paste'); return cell(20, 1) == null && cell(22, 5) === cell(1, 1); },
      pasteValues: async () => { await put(1, 5, '=B2*2'); X.select(1, 5); await go('copy'); X.select(3, 5); await go('pasteValues'); return cell(3, 5) === cell(1, 1) * 2 && !X.S.sheet.formulas['3,5']; },
      pasteFormats: async () => { X.select(1, 1); await go('bold'); await go('copy'); X.select(2, 1); const v = cell(2, 1); await go('pasteFormats'); return fmt(2, 1).b === true && cell(2, 1) === v; },
      clearContents: async () => { X.select(22, 5); await go('clearContents'); return cell(22, 5) == null; },
      clearFormats: async () => { X.select(2, 1); await go('clearFormats'); return !fmt(2, 1).b; },
      clearAll: async () => { X.select(1, 1); await go('clearAll'); return cell(1, 1) == null && !fmt(1, 1).b; },
      selectAll: async () => { await go('selectAll'); const s = X.sel(); return s.r0 === 0 && s.c0 === 0 && s.r1 >= 12 && s.c1 >= 3; },
      find: async () => { await go('find'); const ok = !D.querySelector('.sx-find').hidden && !D.querySelector('[data-find="with"]'); D.querySelector('[data-find-act="close"]').click(); return ok; },
      replace: async () => { await go('replace'); const ok = !!D.querySelector('[data-find="with"]'); D.querySelector('[data-find-act="close"]').click(); return ok; },
      goTo: async () => { const p = X.run('goTo'); await until(() => D.querySelector('[data-dialog-input]')); D.querySelector('[data-dialog-input]').value = 'C5'; await okDialog(); await p; return X.S.active.r === 4 && X.S.active.c === 2; },
      fillDown: async () => { X.selectBox({ r0: 1, r1: 4, c0: 6, c1: 6 }); await put(1, 6, '7'); X.selectBox({ r0: 1, r1: 4, c0: 6, c1: 6 }); await go('fillDown'); return [1, 2, 3, 4].every((r) => cell(r, 6) === 7); },
      fillRight: async () => { X.selectBox({ r0: 1, r1: 1, c0: 6, c1: 8 }); await go('fillRight'); return cell(1, 7) === 7 && cell(1, 8) === 7; },
      zoomIn: async () => { await go('zoomIn'); return X.S.zoom > 1; },
      zoomOut: async () => { await go('zoomOut'); await go('zoomOut'); return X.S.zoom < 1; },
      zoom100: async () => { await go('zoom100'); return X.S.zoom === 1; },
      freezeTop: async () => { const was = X.S.frozen; await go('freezeTop'); const now = X.S.frozen; await go('freezeTop'); return now === !was && X.S.frozen === was; },
      gridlines: async () => { await go('gridlines'); const off = D.querySelector('.sx').classList.contains('no-grid'); await go('gridlines'); return off && !D.querySelector('.sx').classList.contains('no-grid'); },
      formulaBar: async () => { await go('formulaBar'); const hidden = getComputedStyle(D.querySelector('.sx-fbar')).display === 'none'; await go('formulaBar'); return hidden; },
      showFormulas: async () => { await go('showFormulas'); const shown = X.display(1, 5) === '=B2*2'; await go('showFormulas'); return shown && X.display(1, 5) !== '=B2*2'; },
      insertRows: async () => { const n = doc().table.rows.length; X.select(3, 0); await go('insertRows'); return doc().table.rows.length === n + 1 && cell(3, 0) == null; },
      insertRowsBelow: async () => { const n = doc().table.rows.length; X.select(3, 0); await go('insertRowsBelow'); return doc().table.rows.length === n + 1 && cell(4, 0) == null; },
      deleteRows: async () => { const n = doc().table.rows.length; X.selectBox({ r0: 3, r1: 4, c0: 0, c1: 0 }); await go('deleteRows'); return doc().table.rows.length === n - 2; },
      insertColumns: async () => { const n = doc().table.columns.length; X.select(1, 1); await go('insertColumns'); return doc().table.columns.length === n + 1 && cell(1, 1) == null; },
      insertColumnsRight: async () => { const n = doc().table.columns.length; X.select(1, 1); await go('insertColumnsRight'); return doc().table.columns.length === n + 1 && cell(1, 2) == null; },
      deleteColumns: async () => { const n = doc().table.columns.length; X.selectBox({ r0: 1, r1: 1, c0: 1, c1: 2 }); await go('deleteColumns'); return doc().table.columns.length === n - 2; },
      autoSum: async () => { X.select(13, 2); await go('autoSum'); const text = X.S.editing?.text; X.commitEdit(); await sleep(60); return text === '=SUM(C2:C13)' && typeof cell(13, 2) === 'number'; },
      insertFunction: async () => { const p = X.run('insertFunction'); await until(() => D.querySelector('.sx-fn-list')); D.querySelector('input[name="fn"][value="AVERAGE"]').checked = true; await okDialog(); await p; await sleep(60); const text = X.S.editing?.text; X.cancelEdit(); return text === '=AVERAGE('; },
      bold: async () => { X.select(2, 2); await go('bold'); return fmt(2, 2).b === true; },
      italic: async () => { await go('italic'); return fmt(2, 2).i === true; },
      underline: async () => { await go('underline'); return fmt(2, 2).u === true; },
      strike: async () => { await go('strike'); return fmt(2, 2).s === true && D.querySelector('.sx-cell[data-r="2"][data-c="2"]').classList.contains('s'); },
      alignLeft: async () => { await go('alignLeft'); return fmt(2, 2).align === 'left'; },
      alignCenter: async () => { await go('alignCenter'); return fmt(2, 2).align === 'center'; },
      alignRight: async () => { await go('alignRight'); return fmt(2, 2).align === 'right'; },
      formatCurrency: async () => { await go('formatCurrency'); return fmt(2, 2).fmt === 'currency' && /[₩$]/.test(X.display(2, 2)); },
      formatPercent: async () => { await go('formatPercent'); return /%$/.test(X.display(2, 2)); },
      formatThousands: async () => { await put(2, 2, '12345.678'); X.select(2, 2); await go('formatThousands'); return X.display(2, 2) === '12,345.68'; },
      decimalMore: async () => { await go('decimalMore'); return X.display(2, 2) === '12,345.678'; },
      decimalLess: async () => { await go('decimalLess'); await go('decimalLess'); return X.display(2, 2) === '12,345.7'; },
      formatCustom: async () => { await put(2, 2, '-1234.5'); X.select(2, 2); const p = X.run('formatCustom'); await until(() => D.querySelector('[data-format-code]')); const box = D.querySelector('[data-format-code]'); box.value = '#,##0.00;[Red]-#,##0.00'; box.dispatchEvent(new W.Event('input', { bubbles: true })); const preview = D.querySelector('[data-format-preview]').textContent; await okDialog(); await p; await sleep(60); const c = D.querySelector('.sx-cell[data-r="2"][data-c="2"]'); const ok = X.display(2, 2) === '-1,234.50' && /rgb(217, 45, 32)/.test(c.getAttribute('style') ?? '') === false && /#d92d20/i.test(c.getAttribute('style') ?? '') && /1,234/.test(preview); await put(2, 2, '12345.678'); X.select(2, 2); await go('formatGeneral'); return ok; },
      formatGeneral: async () => { await go('formatGeneral'); return X.display(2, 2) === '12345.678'; },
      autofit: async () => { X.select(1, 0); await go('autofit'); return X.S.sheet.widths?.['0'] > 0; },
      sortAsc: async () => { X.select(1, 3); await go('sortAsc'); const v = doc().table.rows.map((r) => r[3]).filter((x) => typeof x === 'number'); return v.every((x, i) => i === 0 || v[i - 1] <= x); },
      sortDesc: async () => { X.select(1, 3); await go('sortDesc'); const v = doc().table.rows.map((r) => r[3]).filter((x) => typeof x === 'number'); return v.every((x, i) => i === 0 || v[i - 1] >= x); },
      filter: async () => { await go('filter'); const on = X.S.filter.on && D.querySelectorAll('[data-filter-col]').length >= 3; X.S.filter.hidden = { 0: [X.display(2, 0)] }; await go('freezeTop'); await go('freezeTop'); return on; },
      clearFilter: async () => { X.S.filter.hidden = { 0: [X.display(2, 0)] }; await go('filter'); await go('filter'); X.S.filter.hidden = { 0: [X.display(2, 0)] }; await go('zoom100'); X.S.filter.on = true; X.S.filter.hidden = { 0: [X.display(2, 0)] };
        X.select(1, 0); X.openFilterMenu(0, D.querySelector('[data-filter-col="0"]') ?? D.body); D.querySelector('[data-fp="ok"]').click(); await sleep(60);
        const hidden = !!X.S.vis; await go('clearFilter'); const ok = hidden && !X.S.vis; await go('filter'); return ok; },
      chartRange: async () => { X.selectBox({ r0: 1, r1: 4, c0: 0, c1: 2 }); await go('chartRange'); await until(() => doc().chart.dataRange); const ok = doc().chart.dataRange.r0 === 0 && doc().chart.dataRange.r1 === 3; await A.run('clearDataRange'); return ok; },
      saveFile: async () => { const p = X.run('saveFile'); await okDialog(); await p; await sleep(150); return downloads.at(-1)?.endsWith('.xlsx'); },
      saveFileAs: async () => { const p = X.run('saveFileAs'); await until(() => D.querySelector('input[name="fmt"][value="csv"]')); D.querySelector('input[name="fmt"][value="csv"]').checked = true; await okDialog(); await p; await sleep(150); return downloads.at(-1)?.endsWith('.csv'); },
      saveChart: async () => { const n = window.__downloads.length; await go('saveChart'); await until(() => window.__downloads.length > n); return window.__downloads.at(-1).name.endsWith('.mychart'); },
      print: async () => { await go('print'); await until(() => pop('print')?.querySelector('.ps-table td')); const rows = pop('print').querySelectorAll('.print-sheet .ps-table tbody tr').length; await A.popups.close('print'); return rows >= 12; },
      printSelection: async () => { X.selectBox({ r0: 1, r1: 3, c0: 0, c1: 1 }); await go('printSelection'); await until(() => pop('print')?.querySelector('.ps-table td')); const rows = pop('print').querySelectorAll('.print-sheet .ps-table tbody tr').length; await A.popups.close('print'); return rows === 3; },
      makeChart: async () => { const n = A.state.docs.length; X.selectBox({ r0: 0, r1: 3, c0: 0, c1: 1 }); await go('makeChart'); await until(() => A.state.docs.length === n + 1); const ok = doc().table.rows.length === 3; await base(); return ok; },
      sheetAdd: async () => { const n = doc().pages.length; await go('sheetAdd'); await until(() => doc().pages.length === n + 1 && X.S.sheets?.names.length === n + 1); return doc().activePage === n; },
      sheetDuplicate: async () => { const n = doc().pages.length; X.S.menuSheet = doc().activePage; await go('sheetDuplicate'); await until(() => doc().pages.length === n + 1); return true; },
      sheetRename: async () => { X.S.menuSheet = doc().activePage; await go('sheetRename'); const d = await until(() => pop('prompt')?.querySelector('input') && pop('prompt'));
        const input = d.querySelector('[data-draft="value"]') ?? d.querySelector('input'); input.value = 'Renamed'; input.dispatchEvent(new Event('input', { bubbles: true })); d.querySelector('[data-action="prompt-apply"]').click();
        await until(() => doc().sheetNames().includes('Renamed') && X.S.sheets.names.includes('Renamed')); return true; },
      sheetLeft: async () => { const i = doc().activePage; X.S.menuSheet = i; await go('sheetLeft'); await until(() => doc().activePage === i - 1); return doc().sheetNames()[i - 1] === 'Renamed'; },
      sheetRight: async () => { const i = doc().activePage; X.S.menuSheet = i; await go('sheetRight'); await until(() => doc().activePage === i + 1); return doc().sheetNames()[i + 1] === 'Renamed'; },
      sheetDelete: async () => { for (const _ of [1, 2]) { const n = doc().pages.length; X.S.menuSheet = doc().activePage; await go('sheetDelete'); const d = await until(() => pop('confirm')?.querySelector('[data-value="delete"]') && pop('confirm')); d.querySelector('[data-value="delete"]').click(); await until(() => doc().pages.length === n - 1); } return doc().pages.length === 1; },
      newSheet: async () => { const n = A.state.docs.length; await go('newSheet'); await until(() => A.state.docs.length === n + 1 && X.S.docId === doc().id); return true; },
      importReplace: async () => { await go('newSheet'); await until(() => doc().id !== baseId && X.S.docId === doc().id); W.__mychartmasterWebFiles = [{ name: 'scores.csv', content: bytes('${csv}') }]; await go('importReplace'); await until(() => doc().table.columns[0]?.name === 'Name'); const ok = doc().table.rows.length === 2; await base(); return ok; },
      openFile: async () => { const n = A.state.docs.length; W.__mychartmasterWebFiles = [{ name: 'more.csv', content: bytes('${csv}') }]; await go('openFile'); await until(() => A.state.docs.length === n + 1); const ok = doc().table.columns[1].name === 'Score'; await base(); return ok; },
      reconnect: async () => { await go('reconnect'); await until(() => X.S.connected && !X.S.waiting); return true; },
      cancelEdit: async () => { X.select(1, 0); const v = cell(1, 0); X.beginEdit('enter', ''); X.editText('zzz'); await go('cancelEdit'); return !X.S.editing && cell(1, 0) === v; },
      commitEdit: async () => { X.select(1, 0); X.beginEdit('enter', ''); X.editText('kept'); await go('commitEdit'); return !X.S.editing && doc().table.rows[0][0] === 'kept'; },
      // More spreadsheet tools (domain/data/sheet-tools.js).
      pasteTranspose: async () => { X.selectBox({ r0: 1, r1: 1, c0: 1, c1: 3 }); await go('copy'); X.select(40, 1); await go('pasteTranspose'); return cell(40, 1) === cell(1, 1) && cell(41, 1) === cell(1, 2) && cell(42, 1) === cell(1, 3); },
      insertDate: async () => { X.select(45, 1); await go('insertDate'); return /^\\d{4}-\\d{2}-\\d{2}$/.test(String(cell(45, 1))); },
      insertTime: async () => { X.select(46, 1); await go('insertTime'); return /^\\d{2}:\\d{2}$/.test(String(cell(46, 1))); },
      selectColumn: async () => { X.select(3, 2); await go('selectColumn'); const s = X.sel(); return s.c0 === 2 && s.c1 === 2 && s.r0 === 0 && s.r1 >= 100; },
      selectRow: async () => { X.select(3, 2); await go('selectRow'); const s = X.sel(); return s.r0 === 3 && s.r1 === 3 && s.c0 === 0 && s.c1 >= 20; },
      borderMenu: async () => { await go('borderMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 8; },
      borderAll: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderAll'); return fmt(1, 1).bd === 'tblr' && fmt(2, 2).bd === 'tblr' && /box-shadow/.test(D.querySelector('.sx-cell[data-r="1"][data-c="1"]').getAttribute('style')); },
      borderNone: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderAll'); await go('borderNone'); return !fmt(1, 1).bd && !fmt(2, 2).bd; },
      borderOutline: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderOutline'); return fmt(1, 1).bd === 'tl' && fmt(2, 2).bd === 'br'; },
      borderTop: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderTop'); return fmt(1, 1).bd === 't' && !fmt(2, 1).bd; },
      borderBottom: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderBottom'); return fmt(2, 1).bd === 'b' && !fmt(1, 1).bd; },
      borderLeft: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderLeft'); return fmt(1, 1).bd === 'l' && !fmt(1, 2).bd; },
      borderRight: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderRight'); return fmt(1, 2).bd === 'r' && !fmt(1, 1).bd; },
      borderThickBottom: async () => { X.selectBox({ r0: 1, r1: 2, c0: 1, c1: 2 }); await go('borderNone'); await go('borderThickBottom'); const ok = fmt(2, 1).bd === 'b' && fmt(2, 1).bw === 2; await go('borderNone'); return ok; },
      condMenu: async () => { await go('condMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 21; },
      condBar: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condBar'); return fmt(5, 1).cf?.k === 'bar' && /linear-gradient/.test(D.querySelector('.sx-cell[data-r="5"][data-c="1"]').getAttribute('style')); },
      condScale: async () => { X.selectBox({ r0: 1, r1: 12, c0: 2, c1: 2 }); await go('condScale'); return fmt(5, 2).cf?.k === 'scale' && /background:#/.test(D.querySelector('.sx-cell[data-r="5"][data-c="2"]').getAttribute('style')); },
      condScale2: async () => { X.selectBox({ r0: 1, r1: 12, c0: 2, c1: 2 }); await go('condScale2'); return fmt(5, 2).cf?.k === 'scale2'; },
      condAbove: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condAbove'); return fmt(5, 3).cf?.k === 'above' && [...D.querySelectorAll('.sx-cell[data-c="3"]')].some((c) => /#ffc7ce/.test(c.getAttribute('style'))); },
      condBelow: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condBelow'); return fmt(5, 3).cf?.k === 'below' && [...D.querySelectorAll('.sx-cell[data-c="3"]')].some((c) => /#ffeb9c/.test(c.getAttribute('style'))); },
      condTop: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condTop'); return fmt(5, 3).cf?.k === 'top'; },
      condBottom: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condBottom'); return fmt(5, 3).cf?.k === 'bottom'; },
      condDup: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condDup'); return fmt(5, 3).cf?.k === 'dup'; },
      condUnique: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condUnique'); return fmt(5, 3).cf?.k === 'unique'; },
      condNeg: async () => { await put(3, 3, '-7'); X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); await go('condNeg'); return fmt(3, 3).cf?.k === 'neg' && /#c00000/.test(D.querySelector('.sx-cell[data-r="3"][data-c="3"]').getAttribute('style')); },
      condClear: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condBar'); X.selectBox({ r0: 1, r1: 6, c0: 1, c1: 1 }); await go('condClear'); return !fmt(5, 1).cf && fmt(8, 1).cf?.k === 'bar'; },
      condClearAll: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condBar'); await go('condClearAll'); return !Object.values(X.S.sheet.formats ?? {}).some((f) => f.cf); },
      tableMenu: async () => { await go('tableMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 4; },
      removeDuplicates: async () => { await put(30, 0, 'dup'); await put(31, 0, 'DUP '); await put(32, 0, 'one'); X.selectBox({ r0: 30, r1: 32, c0: 0, c1: 0 }); await go('removeDuplicates'); return cell(30, 0) === 'dup' && cell(31, 0) === 'one' && cell(32, 0) == null; },
      textToColumns: async () => { await put(33, 0, 'a;b;7'); X.selectBox({ r0: 33, r1: 34, c0: 0, c1: 0 }); const p = X.run('textToColumns'); await until(() => D.querySelector('input[name="delim"][value="semicolon"]')); D.querySelector('input[name="delim"][value="semicolon"]').checked = true; await okDialog(); await p; await sleep(60); return cell(33, 0) === 'a' && cell(33, 1) === 'b' && cell(33, 2) === 7; },
      trimSpaces: async () => { await put(35, 0, '  x   y '); X.selectBox({ r0: 35, r1: 36, c0: 0, c1: 0 }); await go('trimSpaces'); return cell(35, 0) === 'x y'; },
      upperCase: async () => { await put(35, 0, 'hello world'); X.selectBox({ r0: 35, r1: 36, c0: 0, c1: 0 }); await go('upperCase'); return cell(35, 0) === 'HELLO WORLD'; },
      lowerCase: async () => { X.selectBox({ r0: 35, r1: 36, c0: 0, c1: 0 }); await go('lowerCase'); return cell(35, 0) === 'hello world'; },
      properCase: async () => { X.selectBox({ r0: 35, r1: 36, c0: 0, c1: 0 }); await go('properCase'); return cell(35, 0) === 'Hello World'; },
      // The workbook (sheet-excel.js): rows and columns, merges, layout, styles, data tools, auditing, names, review.
      autofitRows: async () => { X.select(2, 1); await go('wrapText'); await put(2, 1, 'one two three four five six seven eight nine ten eleven twelve'); X.select(2, 1); await go('autofitRows'); const ok = (X.S.sheet.heights?.[2] ?? 0) > 22; await go('undo'); await go('undo'); await go('undo'); return ok; },
      rowHeight: async () => { X.selectBox({ r0: 3, r1: 4, c0: 0, c1: 0 }); const p = X.run('rowHeight'); await until(() => D.querySelector('.sx-modal .stepper-value')); D.querySelector('.sx-modal .stepper-value').value = '40'; await okDialog(); await p; return X.S.sheet.heights?.[3] === 40 && X.S.sheet.heights?.[4] === 40 && D.querySelector('.sx-rh[data-row="3"]').offsetHeight >= 38; },
      columnWidth: async () => { X.select(1, 2); const p = X.run('columnWidth'); await until(() => D.querySelector('.sx-modal .stepper-value')); D.querySelector('.sx-modal .stepper-value').value = '150'; await okDialog(); await p; return X.S.sheet.widths?.[2] === 150; },
      hideRows: async () => { X.selectBox({ r0: 5, r1: 6, c0: 0, c1: 0 }); await go('hideRows'); return X.S.sheet.hiddenRows?.[5] && X.S.sheet.hiddenRows?.[6] && !D.querySelector('.sx-rh[data-row="5"]') && !!X.S.vis; },
      unhideRows: async () => { X.selectBox({ r0: 5, r1: 6, c0: 0, c1: 0 }); await go('hideRows'); X.select(1, 0); await go('unhideRows'); return !X.S.sheet.hiddenRows && !!D.querySelector('.sx-rh[data-row="5"]'); },
      hideColumns: async () => { X.select(1, 2); await go('hideColumns'); const ok = X.S.sheet.hiddenCols?.[2] && !D.querySelector('.sx-cell[data-c="2"]') && X.S.active.c !== 2; return ok; },
      unhideColumns: async () => { X.select(1, 2); await go('hideColumns'); X.select(1, 0); await go('unhideColumns'); return !X.S.sheet.hiddenCols && !!D.querySelector('.sx-cell[data-c="2"]'); },
      mergeCenter: async () => { X.selectBox({ r0: 50, r1: 51, c0: 1, c1: 2 }); await put(50, 1, 'M'); X.selectBox({ r0: 50, r1: 51, c0: 1, c1: 2 }); await go('mergeCenter'); const m = X.S.sheet.merges?.find((b) => b.r0 === 50 && b.c0 === 1); const c = D.querySelector('.sx-cell.merged[data-r="50"][data-c="1"]'); X.select(51, 2); const anchor = X.S.active.r === 50 && X.S.active.c === 1; return !!m && m.r1 === 51 && m.c1 === 2 && fmt(50, 1).align === 'center' && !!c && anchor; },
      mergeAcross: async () => { X.selectBox({ r0: 52, r1: 53, c0: 1, c1: 3 }); await go('mergeAcross'); return X.S.sheet.merges.filter((b) => b.r0 >= 52 && b.r0 <= 53 && b.r0 === b.r1 && b.c1 === 3).length === 2; },
      mergeCells: async () => { X.selectBox({ r0: 54, r1: 55, c0: 1, c1: 2 }); await go('mergeCells'); const m = X.S.sheet.merges.find((b) => b.r0 === 54); return !!m && m.r1 === 55 && fmt(54, 1).align !== 'center'; },
      unmergeCells: async () => { X.selectBox({ r0: 50, r1: 51, c0: 1, c1: 2 }); await go('mergeCenter'); X.selectBox({ r0: 48, r1: 60, c0: 0, c1: 5 }); await go('unmergeCells'); return !(X.S.sheet.merges ?? []).some((b) => b.r0 >= 48 && b.r0 <= 60); },
      wrapText: async () => { X.select(2, 1); await go('wrapText'); const on = fmt(2, 1).wrap === true && D.querySelector('.sx-cell[data-r="2"][data-c="1"]').classList.contains('wrap'); await go('wrapText'); return on && !fmt(2, 1).wrap; },
      alignTop: async () => { X.select(2, 1); await go('alignTop'); return fmt(2, 1).va === 'top' && D.querySelector('.sx-cell[data-r="2"][data-c="1"]').classList.contains('va-top'); },
      alignBottom: async () => { X.select(2, 1); await go('alignBottom'); return fmt(2, 1).va === 'bottom'; },
      alignMiddle: async () => { X.select(2, 1); await go('alignBottom'); await go('alignMiddle'); return !fmt(2, 1).va; },
      indentMore: async () => { X.select(2, 1); await go('indentMore'); await go('indentMore'); return fmt(2, 1).ind === 2 && /padding-left/.test(D.querySelector('.sx-cell[data-r="2"][data-c="1"]').getAttribute('style')); },
      indentLess: async () => { X.select(2, 1); await go('clearFormats'); await go('indentMore'); await go('indentLess'); await go('indentLess'); return !fmt(2, 1).ind; },
      fontBigger: async () => { X.select(2, 1); await go('fontBigger'); await go('fontBigger'); return fmt(2, 1).fs === 16 && /font-size/.test(D.querySelector('.sx-cell[data-r="2"][data-c="1"]').getAttribute('style')); },
      fontSmaller: async () => { X.select(2, 1); await go('clearFormats'); await go('fontBigger'); await go('fontSmaller'); await go('fontSmaller'); return fmt(2, 1).fs === 12; },
      formatPainter: async () => { X.select(2, 2); await go('bold'); await go('formatPainter'); const armed = !!X.S.painter && D.querySelector('.sx').classList.contains('painting'); X.selectBox({ r0: 3, r1: 4, c0: 2, c1: 2 }); X.paintFormats(); return armed && !X.S.painter && fmt(3, 2).b === true && fmt(4, 2).b === true; },
      sortFilterMenu: async () => { await go('sortFilterMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 7; },
      alignMenu: async () => { await go('alignMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; D.body.click(); return n === 9; },
      cellStyleMenu: async () => { await go('cellStyleMenu'); const n = D.querySelectorAll('.sx-pop .sx-mi').length; const sw = D.querySelectorAll('.sx-pop .sx-style-swatch').length; D.body.click(); return n === 20 && sw === 20; },
      ...Object.fromEntries(Object.keys(X.cellStyles).map((k) => ['cellStyle:' + k, async () => { X.select(2, 3); await go('cellStyle:' + k); const want = X.cellStyles[k]; const f = fmt(2, 3); return Object.entries(want ?? {}).every(([key, v]) => f[key] === v) && (k !== 'normal' || !f.fill); }])),
      insertCellsDown: async () => { await put(60, 1, 'a'); await put(60, 2, 'keep'); X.select(60, 1); await go('insertCellsDown'); return cell(60, 1) == null && cell(61, 1) === 'a' && cell(60, 2) === 'keep'; },
      deleteCellsUp: async () => { X.select(60, 1); await go('deleteCellsUp'); return cell(60, 1) === 'a' && cell(60, 2) === 'keep'; },
      insertCellsRight: async () => { X.select(60, 1); await go('insertCellsRight'); return cell(60, 1) == null && cell(60, 2) === 'a' && cell(60, 3) === 'keep'; },
      deleteCellsLeft: async () => { X.select(60, 1); await go('deleteCellsLeft'); return cell(60, 1) === 'a' && cell(60, 2) === 'keep'; },
      freezePanes: async () => { X.select(3, 2); await go('freezePanes'); const ok = X.frozenRows() === 3 && X.frozenCols() === 2 && D.querySelectorAll('.sx-cell.frozen-c-edge').length > 0; await go('unfreezePanes'); return ok; },
      freezeFirstColumn: async () => { await go('freezeFirstColumn'); const ok = X.frozenCols() === 1 && X.frozenRows() === 0; await go('unfreezePanes'); return ok; },
      unfreezePanes: async () => { X.select(2, 1); await go('freezePanes'); await go('unfreezePanes'); return X.frozenRows() === 0 && X.frozenCols() === 0; },
      sortCustom: async () => { X.select(1, 3); const p = X.run('sortCustom'); await until(() => D.querySelector('[data-level="0"] [data-sort-dir]')); D.querySelector('[data-level="0"] [data-sort-dir]').value = '-1'; await okDialog(); await p; const v = doc().table.rows.map((r) => r[3]).filter((x) => typeof x === 'number'); return v.length > 3 && v.every((x, i) => i === 0 || v[i - 1] >= x); },
      filterBySelection: async () => { X.select(2, 0); const v = X.display(2, 0); await go('filterBySelection'); const shown = (X.S.vis ?? []).filter((r) => r > 0 && r < 13).map((r) => X.display(r, 0)); const ok = X.S.filter.on && X.S.filtered && shown.length >= 1 && shown.every((x) => x === v); await go('clearFilter'); await go('filter'); return ok && !X.S.filter.on; },
      dataValidation: async () => { X.selectBox({ r0: 1, r1: 12, c0: 3, c1: 3 }); const p = X.run('dataValidation'); await until(() => D.querySelector('[data-v="type"]')); const v = (k) => D.querySelector('[data-v="' + k + '"]'); v('type').value = 'whole'; v('op').value = 'ge'; v('a').value = '0'; v('strict').value = 'warning'; await okDialog(); await p; const rule = X.S.sheet.valid?.[0]; await put(3, 3, '-5'); const kept = cell(3, 3) === -5; return rule?.type === 'whole' && rule.box.r1 === 12 && rule.strict === false && kept; },
      circleInvalid: async () => { await go('circleInvalid'); return X.S.circles?.some((c) => c.r === 3 && c.c === 3) && D.querySelectorAll('.sx-circle').length >= 1; },
      clearCircles: async () => { await go('circleInvalid'); await go('clearCircles'); return !X.S.circles && !D.querySelector('.sx-circle'); },
      clearValidation: async () => { X.selectBox({ r0: 0, r1: 20, c0: 0, c1: 5 }); await go('clearValidation'); return !X.S.sheet.valid; },
      fillSeries: async () => { await put(80, 1, '3'); X.selectBox({ r0: 80, r1: 84, c0: 1, c1: 1 }); const p = X.run('fillSeries'); await until(() => D.querySelector('[data-s="step"]')); D.querySelector('[data-s="step"]').value = '2'; await okDialog(); await p; return cell(84, 1) === 11; },
      subtotal: async () => { X.selectBox({ r0: 0, r1: 12, c0: 0, c1: 3 }); const p = X.run('subtotal'); await until(() => D.querySelector('[data-st="by"]')); D.querySelector('[data-st="by"]').value = '0'; for (const b of D.querySelectorAll('[data-st-col]')) b.checked = b.dataset.stCol === '1'; await okDialog(); await p; const ok = Object.values(X.S.sheet.formulas).some((f) => f.startsWith('=SUBTOTAL(9,')); await go('undo'); return ok && !Object.values(X.S.sheet.formulas).some((f) => /^=SUBTOTAL/.test(f)); },
      pivotTable: async () => { const n = doc().pages.length; X.select(1, 0); const p = X.run('pivotTable'); await until(() => D.querySelector('[data-pv="rows"]')); await okDialog(); await p; await until(() => doc().pages.length === n + 1 && X.S.sheets?.names.length === n + 1); const ok = doc().table.rows.length >= 2 && doc().table.rows.at(-1).some((x) => typeof x === 'number');
        X.S.menuSheet = doc().activePage; await go('sheetDelete'); const d = await until(() => pop('confirm')?.querySelector('[data-value="delete"]') && pop('confirm')); d.querySelector('[data-value="delete"]').click(); await until(() => doc().pages.length === n); return ok; },
      goalSeek: async () => { await put(90, 1, '2'); await put(90, 2, '=B91*B91+3'); X.select(90, 2); const p = X.run('goalSeek'); await until(() => D.querySelector('[data-g="to"]')); D.querySelector('[data-g="to"]').value = '19'; D.querySelector('[data-g="by"]').value = 'B91'; await okDialog(); await p; return Math.abs(cell(90, 1) - 4) < 1e-3 && Math.abs(cell(90, 2) - 19) < 1e-3; },
      tracePrecedents: async () => { await put(90, 1, '2'); await put(90, 2, '=B91*B91+3'); X.select(90, 2); await go('tracePrecedents'); return X.S.trace?.kind === 'pre' && X.S.trace.boxes.length === 1 && !!D.querySelector('.sx-trace') && !!D.querySelector('.sx-arrows line'); },
      traceDependents: async () => { X.select(90, 1); await go('traceDependents'); return X.S.trace?.kind === 'dep' && X.S.trace.boxes[0].c0 === 2; },
      removeArrows: async () => { X.select(90, 2); await go('tracePrecedents'); await go('removeArrows'); return !X.S.trace && !D.querySelector('.sx-trace'); },
      goToError: async () => { await put(92, 1, '=1/0'); X.select(0, 0); await go('goToError'); return X.S.active.r === 92 && X.S.active.c === 1; },
      calculateNow: async () => { await put(93, 1, '=2*21'); await go('calculateNow'); return cell(93, 1) === 42; },
      selectRegion: async () => { X.select(4, 1); await go('selectRegion'); const s = X.sel(); return s.r0 === 0 && s.c0 === 0 && s.r1 >= 12 && s.c1 >= 3; },
      defineName: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); const p = X.run('defineName'); await until(() => D.querySelector('[data-n="name"]')); D.querySelector('[data-n="name"]').value = 'Sales'; await okDialog(); await p; await put(95, 1, '=SUM(Sales)'); const want = doc().table.rows.slice(0, 12).reduce((a, r) => a + (typeof r[1] === 'number' ? r[1] : 0), 0); return X.S.sheet.names?.Sales === '$B$2:$B$13' && Math.abs(cell(95, 1) - want) < 1e-9; },
      nameManager: async () => { const n = Object.keys(X.S.sheet.names ?? {}).length; const p = X.run('nameManager'); await until(() => D.querySelector('.sx-modal:not([hidden]) .sx-dialog')); const rows = D.querySelectorAll('.sx-names tbody tr').length; await okDialog(); await p; return rows === n; },
      insertNote: async () => { X.select(2, 1); const p = X.run('insertNote'); await until(() => D.querySelector('.sx-note-input')); D.querySelector('.sx-note-input').value = 'check this'; await okDialog(); await p; return X.S.sheet.notes?.['2,1'] === 'check this' && D.querySelector('.sx-cell[data-r="2"][data-c="1"]').classList.contains('has-note'); },
      deleteNote: async () => { X.select(2, 1); await go('deleteNote'); return !X.S.sheet.notes; },
      showNotes: async () => { X.select(2, 1); const p = X.run('insertNote'); await until(() => D.querySelector('.sx-note-input')); D.querySelector('.sx-note-input').value = 'shown'; await okDialog(); await p; await go('showNotes'); const box = D.querySelector('.sx-note-box')?.textContent === 'shown'; await go('showNotes'); return box && !D.querySelector('.sx-note-box'); },
      nextNote: async () => { X.select(5, 1); const p = X.run('insertNote'); await until(() => D.querySelector('.sx-note-input')); D.querySelector('.sx-note-input').value = 'two'; await okDialog(); await p; X.select(0, 0); await go('nextNote'); const a = X.S.active.r === 2; await go('nextNote'); return a && X.S.active.r === 5; },
      prevNote: async () => { X.select(9, 1); await go('prevNote'); const a = X.S.active.r === 5; await go('prevNote'); return a && X.S.active.r === 2; },
      insertLink: async () => { X.select(3, 0); const p = X.run('insertLink'); await until(() => D.querySelector('[data-link-url]')); D.querySelector('[data-link-url]').value = 'https://example.com/x'; await okDialog(); await p; return X.S.sheet.links?.['3,0'] === 'https://example.com/x' && D.querySelector('.sx-cell[data-r="3"][data-c="0"]').classList.contains('link'); },
      openLink: async () => { X.select(3, 0); const n = window.__opened.length; await go('openLink'); await until(() => window.__opened.length > n); return window.__opened.at(-1) === 'https://example.com/x'; },
      removeLink: async () => { X.select(3, 0); await go('removeLink'); return !X.S.sheet.links; },
      lockCells: async () => { X.select(2, 1); await go('lockCells'); const open = fmt(2, 1).unlocked === true; await go('lockCells'); return open && !fmt(2, 1).unlocked; },
      protectSheet: async () => { X.select(2, 2); await go('lockCells'); const p = X.run('protectSheet'); await until(() => D.querySelector('.sx-modal input[type="password"]')); await okDialog(); await p; const on = X.S.sheet.protect?.on === true; const before = cell(1, 1); await put(1, 1, '999'); const blocked = cell(1, 1) === before; await put(2, 2, '777'); const open = cell(2, 2) === 777; X.select(1, 1); await go('insertRows'); const shape = !!X.S.sheet.protect; await go('protectSheet'); X.select(2, 2); await go('lockCells'); return on && blocked && open && shape && !X.S.sheet.protect; },
      // Paste special, value / formula / icon rules, Go To Special, Flash Fill, outline, orientation.
      pasteSpecial: async () => { await put(60, 1, '10'); await put(60, 2, '5'); X.select(60, 2); await go('copy'); X.select(60, 1); const p = X.run('pasteSpecial'); await until(() => D.querySelector('input[name="op"][value="add"]')); D.querySelector('input[name="op"][value="add"]').checked = true; D.querySelector('input[name="what"][value="values"]').checked = true; await okDialog(); await p; await sleep(60); return cell(60, 1) === 15; },
      condArrows: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condArrows'); return fmt(5, 1).cf?.k === 'arrows' && !!D.querySelector('.sx-cell[data-r="5"][data-c="1"] .sx-cf-icon'); },
      condTraffic: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condTraffic'); return fmt(5, 1).cf?.k === 'traffic' && !!D.querySelector('.sx-cell[data-r="5"][data-c="1"] .sx-cf-icon'); },
      condSigns: async () => { X.selectBox({ r0: 1, r1: 12, c0: 1, c1: 1 }); await go('condSigns'); const ok = fmt(5, 1).cf?.k === 'signs'; await go('condClearAll'); return ok; },
      condGreater: async () => rule('condGreater', 'gt', 1, '0'),
      condLess: async () => rule('condLess', 'lt', 1, '1e15'),
      condBetween: async () => rule('condBetween', 'between', 1, '0', '1e15'),
      condEqual: async () => rule('condEqual', 'eq', 1, String(cell(5, 1))),
      condTextContains: async () => rule('condTextContains', 'contains', 0, String(cell(5, 0)).slice(0, 2)),
      condFormula: async () => rule('condFormula', 'formula', 1, '=B2>0'),
      goToSpecial: async () => { await put(61, 4, '=1+1'); X.select(0, 0); const p = X.run('goToSpecial'); await until(() => D.querySelector('input[name="special"][value="formulas"]')); D.querySelector('input[name="special"][value="formulas"]').checked = true; await okDialog(); await p; return !!X.S.sheet.formulas[X.S.active.r + ',' + X.S.active.c]; },
      flashFill: async () => { await put(70, 5, 'John Smith'); await put(70, 6, 'J. Smith'); await put(71, 5, 'Mary Jones'); X.select(71, 6); await go('flashFill'); return cell(71, 6) === 'M. Jones'; },
      groupRows: async () => {
        X.selectBox({ r0: 70, r1: 72, c0: 0, c1: 0 }); await go('groupRows');
        const kept = JSON.stringify(X.S.sheet.outline?.rows) === '[[70,72]]';
        X.select(73, 0); await sleep(80);
        const b = await until(() => D.querySelector('[data-outline="row:70:72"]'), 3000).catch(() => null);
        if (!b) return false;
        b.dispatchEvent(new W.PointerEvent('pointerdown', { bubbles: true, button: 0 })); await sleep(80);
        const hid = X.S.sheet.hiddenRows?.[71] === true;
        D.querySelector('[data-outline="row:70:72"]').dispatchEvent(new W.PointerEvent('pointerdown', { bubbles: true, button: 0 })); await sleep(80);
        return kept && hid && !X.S.sheet.hiddenRows?.[71];
      },
      hideDetail: async () => { X.select(71, 0); await go('hideDetail'); return [70, 71, 72].every((r) => X.S.sheet.hiddenRows?.[r]); },
      showDetail: async () => { X.select(73, 0); await go('showDetail'); return !X.S.sheet.hiddenRows?.[71]; },
      ungroupRows: async () => { X.selectBox({ r0: 70, r1: 72, c0: 0, c1: 0 }); await go('ungroupRows'); return !X.S.sheet.outline?.rows; },
      groupColumns: async () => { X.selectBox({ r0: 1, r1: 1, c0: 5, c1: 6 }); await go('groupColumns'); return JSON.stringify(X.S.sheet.outline?.cols) === '[[5,6]]'; },
      ungroupColumns: async () => { X.selectBox({ r0: 1, r1: 1, c0: 5, c1: 6 }); await go('ungroupColumns'); return !X.S.sheet.outline?.cols; },
      clearOutline: async () => { X.selectBox({ r0: 75, r1: 76, c0: 0, c1: 0 }); await go('groupRows'); await go('clearOutline'); return !X.S.sheet.outline; },
      orientMenu: async () => { await go('orientMenu'); const ok = !!D.querySelector('.sx-pop [data-cmd="rotateUp"]'); D.body.click(); return ok; },
      angleCCW: async () => orient('angleCCW', 45),
      angleCW: async () => orient('angleCW', -45),
      rotateUp: async () => orient('rotateUp', 90),
      rotateDown: async () => orient('rotateDown', -90),
      verticalText: async () => orient('verticalText', 'v'),
      rotateNone: async () => { X.select(2, 3); await go('rotateNone'); return fmt(2, 3).rot === undefined && !D.querySelector('.sx-cell[data-r="2"][data-c="3"] span.rot'); },
      // Calculation options: manual keeps formula results until F9; automatic works them out again at once.
      calcManual: async () => { await put(100, 1, '5'); await put(100, 2, '=B101*2'); await go('calcManual'); const on = !!X.S.sheet.calc?.manual && !!D.querySelector('.sx-calc-manual'); await put(100, 1, '7'); const kept = cell(100, 2) === 10; await go('calculateNow'); const now = cell(100, 2) === 14; await go('calcAutomatic'); return on && kept && now; },
      calcAutomatic: async () => { await put(101, 1, '2'); await put(101, 2, '=B102*3'); await go('calcManual'); await put(101, 1, '4'); const stale = cell(101, 2) === 6; await go('calcAutomatic'); return stale && !X.S.sheet.calc && cell(101, 2) === 12 && !D.querySelector('.sx-calc-manual'); },
      // Sheet tabs: colour, hide (a formula on the new sheet reads the first sheet), unhide.
      ...Object.fromEntries(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'gray', 'none'].map((k) => ['sheetColor:' + k, async () => {
        const i = doc().activePage; X.S.menuSheet = i; await go('sheetColor:' + k);
        await until(() => (k === 'none' ? !X.S.sheets?.colors?.[i] : /^#[0-9a-f]{6}$/i.test(X.S.sheets?.colors?.[i] ?? '')), 3000);
        const page = doc().sheetTabs().colors[i];
        return k === 'none' ? !page : page === X.S.sheets.colors[i];
      }])),
      sheetHide: async () => {
        const first = doc().sheetNames()[0]; const want = doc().table.rows[0][1];
        const n = doc().pages.length; await go('sheetAdd'); await until(() => doc().pages.length === n + 1 && X.S.sheets?.names.length === n + 1);
        await put(1, 0, "='" + first + "'!B2*2"); const cross = cell(1, 0) === want * 2;
        const i = doc().activePage; X.S.menuSheet = i; await go('sheetHide');
        await until(() => doc().pages[i]?.hidden && X.S.sheets?.hidden?.[i] && doc().activePage !== i, 4000);
        return cross && !doc().sheetTabs().hidden.every(Boolean) && !q('[data-sheet-tab="' + i + '"]');
      },
      sheetUnhide: async () => {
        const i = doc().hiddenPages()[0]; if (i == null) return false;
        await go('sheetUnhide'); await until(() => !doc().pages[i]?.hidden && doc().activePage === i && X.S.sheets?.active === i, 4000);
        const n = doc().pages.length; X.S.menuSheet = i; await go('sheetDelete'); const d = await until(() => pop('confirm')?.querySelector('[data-value="delete"]') && pop('confirm')); d.querySelector('[data-value="delete"]').click(); await until(() => doc().pages.length === n - 1);
        return true;
      },
      // What-If Analysis: a one-variable data table, scenarios (add, show, summary sheet, delete).
      dataTable: async () => {
        await put(110, 1, '0.1'); await put(111, 1, '100'); await put(112, 1, '=B111*B112'); await put(114, 1, '0.2'); await put(115, 1, '0.5'); await put(113, 2, '=B113');
        X.selectBox({ r0: 113, r1: 115, c0: 1, c1: 2 }); const p = X.run('dataTable'); await until(() => D.querySelector('[data-wi="col"]'));
        D.querySelector('[data-wi="col"]').value = 'B111'; await okDialog(); await p;
        return Math.abs(cell(114, 2) - 20) < 1e-9 && Math.abs(cell(115, 2) - 50) < 1e-9 && cell(110, 1) === 0.1 && !X.S.sheet.formulas['114,2'];
      },
      scenarioManager: async () => {
        await put(120, 1, '10'); await put(121, 1, '3'); await put(122, 1, '=B121*B122');
        const open = async () => { X.selectBox({ r0: 120, r1: 121, c0: 1, c1: 1 }); X.run('scenarioManager'); await until(() => D.querySelector('[data-sc="name"]')); };
        await open(); D.querySelector('[data-sc="name"]').value = 'Low'; D.querySelector('[data-sc-act="add"]').click(); await sleep(80); await okDialog();
        await put(120, 1, '20'); await put(121, 1, '5');
        await open(); D.querySelector('[data-sc="name"]').value = 'High'; D.querySelector('[data-sc-act="add"]').click(); await sleep(80);
        const added = (X.S.sheet.scenarios ?? []).map((x) => x.name).join() === 'Low,High' && D.querySelectorAll('input[name="scen"]').length === 2;
        D.querySelector('input[name="scen"][value="Low"]').checked = true; D.querySelector('[data-sc-act="show"]').click(); await sleep(80);
        const shown = cell(120, 1) === 10 && cell(122, 1) === 30;
        D.querySelector('input[name="scen"][value="High"]').checked = true; D.querySelector('[data-sc-act="delete"]').click(); await sleep(80);
        const deleted = (X.S.sheet.scenarios ?? []).length === 1;
        D.querySelector('[data-sc="results"]').value = 'B123';
        const n = doc().pages.length; D.querySelector('[data-sc-act="summary"]').click();
        await until(() => doc().pages.length === n + 1 && X.S.sheets?.names.length === n + 1, 4000);
        const names = doc().table.columns.map((c) => c.name); const summary = names.includes('Low') && doc().table.rows.some((r) => r[0] === 'B123');
        X.S.menuSheet = doc().activePage; await go('sheetDelete'); const d = await until(() => pop('confirm')?.querySelector('[data-value="delete"]') && pop('confirm')); d.querySelector('[data-value="delete"]').click(); await until(() => doc().pages.length === n);
        return added && shown && deleted && summary;
      },
      consolidate: async () => {
        await put(130, 1, '1'); await put(130, 2, '2'); await put(131, 1, '10'); await put(131, 2, '20');
        X.select(133, 1); const p = X.run('consolidate'); await until(() => D.querySelector('[data-cs="refs"]'));
        D.querySelector('[data-cs="refs"]').value = 'B131:C131;B132:C132'; D.querySelector('[data-cs="fn"]').value = 'sum'; await okDialog(); await p;
        return cell(133, 1) === 11 && cell(133, 2) === 22;
      },
      advancedFilter: async () => {
        const rows = [['Name', 'Score'], ['Kim', '90'], ['Lee', '60'], ['Park', '80']];
        for (let i = 0; i < rows.length; i++) { await put(140 + i, 4, rows[i][0]); await put(140 + i, 5, rows[i][1]); }
        await put(145, 4, 'Score'); await put(146, 4, '>70');
        const runIt = async (copy) => { X.select(141, 4); const p = X.run('advancedFilter'); await until(() => D.querySelector('[data-af="criteria"]')); D.querySelector('[data-af="list"]').value = 'E141:F144'; D.querySelector('[data-af="criteria"]').value = 'E146:E147'; if (copy) { D.querySelector('input[name="af"][value="copy"]').checked = true; D.querySelector('[data-af="to"]').value = 'H141'; } await okDialog(); await p; };
        await runIt(true);
        const copied = cell(140, 7) === 'Name' && cell(141, 7) === 'Kim' && cell(142, 7) === 'Park' && cell(143, 7) == null;
        await runIt(false);
        const hid = X.S.sheet.hiddenRows?.[142] === true && !X.S.sheet.hiddenRows?.[141] && !X.S.sheet.hiddenRows?.[143];
        return copied && hid;
      },
      showAllRows: async () => { if (!X.S.sheet.hiddenRows) { X.selectBox({ r0: 148, r1: 148, c0: 0, c1: 0 }); await go('hideRows'); } await go('showAllRows'); return !X.S.sheet.hiddenRows; },
      // Sparklines: one per row of the data, drawn in the cells; cleared again.
      sparkLine: async () => { X.selectBox({ r0: 1, r1: 3, c0: 1, c1: 3 }); const p = X.run('sparkLine'); await until(() => D.querySelector('[data-sp="loc"]')); const loc = D.querySelector('[data-sp="loc"]').value; await okDialog(); await p; await sleep(60); return loc === 'E2:E4' && X.S.sheet.sparks?.['1,4']?.src === 'B2:D2' && X.S.sheet.sparks?.['3,4']?.src === 'B4:D4' && !!D.querySelector('.sx-cell[data-r="1"][data-c="4"] svg.sx-spark[data-spark="line"] polyline'); },
      sparkColumn: async () => { X.selectBox({ r0: 1, r1: 3, c0: 1, c1: 3 }); const p = X.run('sparkColumn'); await until(() => D.querySelector('[data-sp="loc"]')); D.querySelector('[data-sp="loc"]').value = 'F2:F4'; await okDialog(); await p; await sleep(60); return X.S.sheet.sparks?.['2,5']?.type === 'column' && !!D.querySelector('.sx-cell[data-r="2"][data-c="5"] svg.sx-spark[data-spark="column"] rect'); },
      sparkWinLoss: async () => { X.selectBox({ r0: 1, r1: 3, c0: 1, c1: 3 }); const p = X.run('sparkWinLoss'); await until(() => D.querySelector('[data-sp="loc"]')); D.querySelector('[data-sp="loc"]').value = 'G2:G4'; await okDialog(); await p; await sleep(60); return X.S.sheet.sparks?.['1,6']?.type === 'winloss' && !!D.querySelector('.sx-cell[data-r="1"][data-c="6"] svg.sx-spark[data-spark="winloss"]'); },
      sparkClear: async () => { X.selectBox({ r0: 1, r1: 3, c0: 4, c1: 6 }); await go('sparkClear'); return !X.S.sheet.sparks && !D.querySelector('svg.sx-spark'); },
      // Pictures, shapes and text boxes: insert, edit text, order, move by dragging, delete (command and key).
      insertPicture: async () => {
        let picked = false; const click = W.HTMLInputElement.prototype.click;
        W.HTMLInputElement.prototype.click = function () { if (this.type === 'file') picked = true; else click.call(this); };
        try { await go('insertPicture'); } finally { W.HTMLInputElement.prototype.click = click; }
        X.select(2, 5); const id = await X.placePicture('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4wcAARwzIHABXmgZBuV9YqwAAAABJRU5ErkJggg==', 'dot'); await sleep(60);
        const o = (X.S.sheet.objects ?? []).find((x) => x.id === id);
        return picked && o?.kind === 'image' && o.r === 2 && o.c === 5 && o.alt === 'dot' && !!D.querySelector('.sx-obj.image img');
      },
      shapeMenu: async () => { await go('shapeMenu'); const ok = !!D.querySelector('.sx-pop [data-cmd="shape:ellipse"]') && !!D.querySelector('.sx-pop [data-cmd="insertTextBox"]'); D.body.click(); return ok; },
      ...Object.fromEntries(['rect', 'roundRect', 'ellipse', 'arrow', 'line'].map((k, i) => ['shape:' + k, async () => { X.select(4 + i, 7); const n = (X.S.sheet.objects ?? []).length; await go('shape:' + k); const o = X.S.sheet.objects?.at(-1); return X.S.sheet.objects.length === n + 1 && o.kind === k && o.r === 4 + i && !!D.querySelector('.sx-obj.' + k + ' svg'); }])),
      insertTextBox: async () => { X.select(10, 5); const p = X.run('insertTextBox'); await until(() => D.querySelector('[data-ob="text"]')); D.querySelector('[data-ob="text"]').value = 'Hello box'; await okDialog(); await p; await sleep(40); const o = X.S.sheet.objects.at(-1); return o.kind === 'text' && o.text === 'Hello box' && D.querySelector('.sx-obj.text .sx-obj-text')?.textContent === 'Hello box'; },
      objectText: async () => { const o = X.S.sheet.objects.find((x) => x.kind === 'rect'); X.S.objSel = o.id; const p = X.run('objectText'); await until(() => D.querySelector('[data-ob="text"]')); D.querySelector('[data-ob="text"]').value = 'Note'; await okDialog(); await p; return X.S.sheet.objects.find((x) => x.id === o.id).text === 'Note'; },
      objectFront: async () => { const first = X.S.sheet.objects[0].id; X.S.objSel = first; await go('objectFront'); return X.S.sheet.objects.at(-1).id === first; },
      objectBack: async () => {
        const last = X.S.sheet.objects.at(-1).id; X.S.objSel = last; await go('objectBack'); const back = X.S.sheet.objects[0].id === last;
        // Dragging a shape moves its anchor: 3 columns to the right.
        X.select(0, 0); await sleep(40);
        const o = X.S.sheet.objects.find((x) => x.kind === 'ellipse'); const node = D.querySelector('[data-obj="' + o.id + '"]'); const r = node.getBoundingClientRect();
        const w = X.rectOf({ r0: 0, r1: 0, c0: o.c, c1: o.c + 2 }).w;
        node.dispatchEvent(new W.PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + 5, clientY: r.top + 5 }));
        W.dispatchEvent(new W.PointerEvent('pointermove', { clientX: r.left + 5 + w, clientY: r.top + 5 }));
        W.dispatchEvent(new W.PointerEvent('pointerup', { clientX: r.left + 5 + w, clientY: r.top + 5 })); await sleep(80);
        const moved = X.S.sheet.objects.find((x) => x.id === o.id);
        return back && moved.c === o.c + 3 && moved.r === o.r;
      },
      objectDelete: async () => {
        const n = X.S.sheet.objects.length; X.S.objSel = X.S.sheet.objects[0].id; await go('objectDelete'); const one = X.S.sheet.objects.length === n - 1;
        for (const o of [...X.S.sheet.objects]) { X.S.objSel = o.id; W.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })); await sleep(40); }
        return one && !X.S.sheet.objects && !D.querySelector('.sx-obj');
      },
      // Page layout: print area and print titles reach the print preview.
      setPrintArea: async () => {
        X.selectBox({ r0: 1, r1: 4, c0: 0, c1: 1 }); await go('setPrintArea');
        const set = JSON.stringify(X.S.sheet.printArea) === '{"r0":1,"c0":0,"r1":4,"c1":1}' && !!D.querySelector('.sx-printarea');
        X.select(0, 0); await go('print'); await until(() => pop('print')?.querySelector('.ps-table td'));
        const rows = pop('print').querySelectorAll('.print-sheet .ps-table tbody tr').length; await A.popups.close('print');
        return set && rows === 4;
      },
      printTitles: async () => {
        const p = X.run('printTitles'); await until(() => D.querySelector('[data-pt="rows"]')); D.querySelector('[data-pt="rows"]').value = '1:1'; D.querySelector('[data-pt="cols"]').value = 'A:A'; await okDialog(); await p;
        const kept = JSON.stringify(X.S.sheet.printTitles) === '{"rows":[0,0],"cols":[0,0]}';
        await go('print'); await until(() => pop('print')?.querySelector('.ps-table td'));
        const head = pop('print').querySelectorAll('.print-sheet .ps-table thead .ps-names').length; const rows = pop('print').querySelectorAll('.print-sheet .ps-table tbody tr').length; await A.popups.close('print');
        return kept && head >= 1 && rows === 4;
      },
      clearPrintArea: async () => {
        await go('clearPrintArea'); const p = X.run('printTitles'); await until(() => D.querySelector('[data-pt="rows"]')); D.querySelector('[data-pt="rows"]').value = ''; D.querySelector('[data-pt="cols"]').value = ''; await okDialog(); await p;
        return !X.S.sheet.printArea && !X.S.sheet.printTitles && !D.querySelector('.sx-printarea');
      },
      // Formula auditing: Evaluate Formula steps, the watch window following a change.
      evaluateFormula: async () => {
        await put(150, 1, '4'); await put(150, 2, '=SUM(B151,2)*ABS(-3)'); X.select(150, 2);
        const p = X.run('evaluateFormula'); await until(() => D.querySelector('.sx-ev-steps'));
        const next = D.querySelector('[data-ev="next"]'); for (let i = 0; i < 8 && !next.disabled; i++) { next.click(); await sleep(20); }
        const steps = [...D.querySelectorAll('.sx-ev-steps li code')].map((x) => x.textContent); await okDialog(); await p;
        return JSON.stringify(steps) === JSON.stringify(['=SUM(B151,2)*ABS(-3)', '=SUM(4,2)*ABS(-3)', '=6*ABS(-3)', '=6*3', '=18']);
      },
      addWatch: async () => { await put(152, 1, '5'); await put(152, 2, '=B153*3'); X.select(152, 2); await go('addWatch'); const w = D.querySelector('.sx-watch'); const first = !!w && w.textContent.includes('C153') && w.textContent.includes('15'); await put(152, 1, '6'); await sleep(60); return first && D.querySelector('.sx-watch [data-watch="0"]')?.textContent.includes('18'); },
      watchWindow: async () => { const was = !!X.S.watchOpen; await go('watchWindow'); const a = !!D.querySelector('.sx-watch') === !was; await go('watchWindow'); return a && !!D.querySelector('.sx-watch') === was; },
      // Spelling: unknown English words listed with suggestions; Change writes the corrected text.
      spelling: async () => {
        await put(155, 1, 'Recieve the pakage'); X.select(155, 1);
        const p = X.run('spelling'); await until(() => D.querySelector('[data-spell="text"]'), 20000);
        const words = [...D.querySelectorAll('.sx-spell-words mark')].map((m) => m.textContent).join();
        D.querySelector('[data-spell-to="Receive"]')?.click(); D.querySelector('[data-spell-to="package"]')?.click();
        await okDialog(); await p; await sleep(120);
        const c = D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]'); if (c) c.click();
        return words === 'Recieve,pakage' && cell(155, 1) === 'Receive the package';
      },
      // Right-click menus that act on what was clicked: a text field, a name, a function, an object, a tab.
      textSelectAll: async () => { const f = textField('hello world'); await go('textSelectAll'); return f.selectionStart === 0 && f.selectionEnd === 11; },
      textCopy: async () => { const f = textField('hello world'); f.setSelectionRange(0, 5); await go('textCopy'); await sleep(40); return fakeClip.text === 'hello' && f.value === 'hello world'; },
      textCut: async () => { const f = textField('hello world'); f.setSelectionRange(5, 11); await go('textCut'); await sleep(40); return fakeClip.text === ' world' && f.value === 'hello'; },
      textPaste: async () => { const f = textField('ab'); f.setSelectionRange(1, 1); fakeClip.text = 'XY'; await go('textPaste'); await until(() => f.value === 'aXYb', 2000).catch(() => null); return f.value === 'aXYb'; },
      textDelete: async () => { const f = textField('abcdef'); f.setSelectionRange(1, 3); await go('textDelete'); const ok = f.value === 'adef'; f.remove(); X.S.textTarget = null; return ok; },
      nameGo: async () => { X.select(30, 4); X.S.menuTarget = { name: 'Sales' }; await go('nameGo'); const b = X.sel(); return b.r0 === 1 && b.r1 === 12 && b.c0 === 1 && b.c1 === 1; },
      nameDelete: async () => { X.S.menuTarget = { name: 'Sales' }; await go('nameDelete'); const gone = !X.S.sheet.names?.Sales; await go('undo'); return gone && !!X.S.sheet.names?.Sales; },
      fnInsert: async () => { X.select(30, 1); X.S.menuTarget = { fn: 'MAX' }; await go('fnInsert'); const text = X.S.editing?.text ?? ''; X.cancelEdit(); return text.startsWith('=MAX('); },
      objectGo: async () => { X.select(30, 4); X.S.menuTarget = { obj: 0 }; const box = X.panels()?.objectBox(0); await go('objectGo'); const b = X.sel(); return box ? b.r0 === box.r0 && b.c0 === box.c0 : X.enabled('objectGo'); },
      tabActivate: async () => { const n = A.state.docs.length; await go('newSheet'); await until(() => A.state.docs.length === n + 1 && X.S.docId === doc().id); X.S.menuDoc = baseId; await go('tabActivate'); await until(() => X.S.docId === baseId && doc().id === baseId); return true; },
      tabClose: async () => { const extra = A.state.docs.find((d) => d.id !== baseId && !d.dirty)?.id ?? A.state.docs.at(-1).id; const n = A.state.docs.length; X.S.menuDoc = extra; await go('tabClose'); await until(() => A.state.docs.length === n - 1, 5000); await base(); return !A.state.docs.some((d) => d.id === extra); },
      workbookPanel: async () => { const was = A.state.settings.sheetLeftPanel !== false; await go('workbookPanel'); await until(() => (A.state.settings.sheetLeftPanel !== false) === !was); await go('workbookPanel'); await until(() => (A.state.settings.sheetLeftPanel !== false) === was); return true; },
      propertiesPanel: async () => { const was = A.state.settings.sheetRightPanel !== false; await go('propertiesPanel'); await until(() => (A.state.settings.sheetRightPanel !== false) === !was); await go('propertiesPanel'); await until(() => (A.state.settings.sheetRightPanel !== false) === was); return true; },
      detach: async () => { await go('detach'); await sleep(100); return A.sheetLink.open; },
      dock: async () => { await go('dock'); await sleep(150); return !A.sheetLink.open && !q('.ch-view').classList.contains('grid-detached'); },
      closeWindow: async () => { W = await openSheet(); X = W.__mychartmasterSheet; D = W.document; hook(); await go('closeWindow'); await sleep(150); return !A.sheetLink.open; },
    };
    const ids = Object.keys(X.commands);
    // Tables and the newer calculation and format commands have their own case (sheet.tablesAndFormats).
    const elsewhere = new Set(["tableHeaderRow", "calculateSheet", "iterativeCalc", "createFromSelection", "doubleUnderline", "superscript", "subscript", "shrinkToFit", "alignJustify", "alignDistributed", "hideFormula", "zoomSelection", "headings", "workbookStats", "tableBlue", "tableGreen", "tableOrange", "tableGray", "insertTable", "tableDesignMenu", "tableName", "tableSelect", "tableTotals", "tableTotalFn", "tableBanded", "tableBandedCols", "tableFirstCol", "tableLastCol", "tableFilterButton", "tableResize", "tableConvert"]);
    const unchecked = ids.filter((id) => !checks[id] && !elsewhere.has(id) && !X.ext.commands[id] && !X.data.commands[id] && !X.office.commands[id]);
    const failed = [];
    const order = [...Object.keys(checks).filter((id) => !['dock', 'closeWindow'].includes(id)), 'dock', 'closeWindow'];
    for (const id of order) {
      try {
        if (id !== 'closeWindow') await base();
        if (!(await checks[id]())) failed.push(id);
      } catch (error) { failed.push(id + ': ' + (error?.message ?? error)); }
    }
    // Menus, toolbar and right-click menus name only existing commands; every menu opens.
    W = await openSheet(); X = W.__mychartmasterSheet; D = W.document;
    const missing = [...Object.values(X.menus).flat(), ...X.context, ...[...D.querySelectorAll('.sx-toolbar [data-cmd]')].map((b) => b.dataset.cmd)].filter((id) => id !== '-' && !X.commands[id]);
    const menusOpen = [];
    for (const m of Object.keys(X.menus)) { D.querySelector('[data-menu="' + m + '"]').click(); await sleep(30); menusOpen.push(D.querySelectorAll('.sx-pop .sx-mi').length === X.menus[m].filter((x) => x !== '-').length); D.body.click(); }
    D.querySelector('.sx-body').dispatchEvent(new W.MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 })); await sleep(30);
    const context = D.querySelectorAll('.sx-pop .sx-mi').length === X.context.filter((x) => x !== '-').length;
    D.body.click();
    // Shortcuts reach their commands.
    const ed = X.el().editor;
    const kd = (k, code, extra = {}) => ed.dispatchEvent(new W.KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
    X.select(2, 1); kd('b', 'KeyB', { ctrlKey: true }); await sleep(60); const kb = fmt(2, 1).b === true;
    kd('z', 'KeyZ', { ctrlKey: true }); await sleep(250); const kz = !X.S.sheet.formats?.['2,1']?.b;
    kd('\`', 'Backquote', { ctrlKey: true }); const kf = X.S.showFormulas; kd('\`', 'Backquote', { ctrlKey: true });
    kd('L', 'KeyL', { ctrlKey: true, shiftKey: true }); const kl = X.S.filter.on; kd('L', 'KeyL', { ctrlKey: true, shiftKey: true });
    kd('a', 'KeyA', { ctrlKey: true }); const ka = X.sel().r1 >= 12;
    X.select(97, 1); X.beginEdit('enter', ''); X.editText('=A1'); ed.setSelectionRange(3, 3); kd('F4', 'F4'); const k4 = X.S.editing?.text === '=$A$1'; X.cancelEdit();
    await closeSheet();
    return { unchecked, failed, missing, menusOpen, context, keys: { kb, kz, kf, kl, ka, k4 } };`);
  assert(!r.unchecked.length, `commands without a check: ${r.unchecked.join(', ')}`);
  assert(!r.failed.length, `failed: ${r.failed.join(' | ')}`);
  assert(!r.missing.length, `menu or toolbar names unknown commands: ${r.missing.join(', ')}`);
  assert(r.menusOpen.every(Boolean) && r.context, `menus ${JSON.stringify(r.menusOpen)} context ${r.context}`);
  assert(Object.values(r.keys).every(Boolean), `shortcuts ${JSON.stringify(r.keys)}`);
});

test('sheet.everyExtCommand', 'Every view, page layout, insert, review, developer and data tool of the editor works', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const csv = b64(new TextEncoder().encode('Name,Score\nKim,90\nLee,85\n'));
  const r = await sheetRun(`let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const baseId = doc().id;
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const fmt = (r, c) => X.S.sheet.formats?.[r + ',' + c] ?? {};
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(60); };
    const go = async (id) => { await X.run(id); await sleep(80); };
    const dlg = () => D.querySelector('.sx-modal:not([hidden]) .sx-dialog');
    const okDialog = async () => { await until(() => D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')); D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]').click(); await sleep(80); };
    const cancelDialog = async () => { const b = D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]'); if (b) { b.click(); await sleep(60); } };
    const open = async (id, sel) => { X.run(id); await until(() => D.querySelector('.sx-modal:not([hidden]) ' + sel)); return D.querySelector(sel); };
    const setv = (sel, v) => { const e = D.querySelector('.sx-modal:not([hidden]) ' + sel); e.value = v; e.dispatchEvent(new W.Event('input', { bubbles: true })); e.dispatchEvent(new W.Event('change', { bubbles: true })); return e; };
    const book = () => X.ext.book() ?? {};
    const objs = (kind) => (X.S.sheet?.objects ?? []).filter((o) => !kind || o.kind === kind);
    const lastObj = () => objs().at(-1);
    const objEl = (o) => D.querySelector('.sx-obj[data-obj="' + o.id + '"]');
    const press = (e) => { const b = e.getBoundingClientRect(); const o = { bubbles: true, cancelable: true, button: 0, clientX: b.x + 3, clientY: b.y + 3, pointerId: 1 }; e.dispatchEvent(new W.PointerEvent('pointerdown', o)); e.dispatchEvent(new W.PointerEvent('pointerup', o)); };
    const pages = () => doc().pages.length;
    const tableOf = (i) => (i === doc().activePage ? doc().table : doc().pages[i].table);
    const pageOf = (name) => { const i = doc().pages.findIndex((p) => p.name === name); return i < 0 ? null : tableOf(i); };
    let seen = new Set();
    let note = null;
    const newPage = async (n) => { await until(() => pages() === n + 1 && X.S.sheets?.names.length === n + 1, 8000); const i = doc().pages.findIndex((p) => !seen.has(p.name)); return tableOf(i); };
    const base = async () => {
      if (X.S.dialog) await cancelDialog();
      D.body.click();
      if (X.S.docId !== baseId || doc().id !== baseId) { D.querySelector('[data-tab="' + baseId + '"]').click(); await until(() => doc().id === baseId && X.S.docId === baseId); }
      if ((X.S.sheets?.active ?? 0) !== 0) { D.querySelector('[data-sheet-tab="0"]').click(); await until(() => (X.S.sheets?.active ?? 0) === 0 && doc().activePage === 0); await sleep(60); }
    };
    // Web data without a network: answers by address (both windows fetch).
    const web = { price: 400, pop: 9 };
    const http = async (url) => {
      if (url.includes('finance.yahoo.com')) return JSON.stringify({ chart: { result: [{ meta: { symbol: 'MSFT', shortName: 'Microsoft', longName: 'Microsoft Corporation', currency: 'USD', regularMarketPrice: web.price, chartPreviousClose: 390 }, timestamp: [1704153600], indicators: { quote: [{ close: [web.price], open: [1], high: [1], low: [1], volume: [1] }] } }] } });
      if (url.includes('open.er-api.com')) return JSON.stringify({ result: 'success', base_code: 'USD', rates: { KRW: 1350.5, USD: 1 } });
      if (url.includes('translate.googleapis.com')) return JSON.stringify([[['안녕', 'hello']]]);
      if (url.includes('example.com/t.html')) return '<html><body><table><tr><th>City</th><th>Pop</th></tr><tr><td>Seoul</td><td>' + web.pop + '</td></tr><tr><td>Busan</td><td>3</td></tr></table></body></html>';
      throw new Error('offline: ' + url);
    };
    W.__MYCHARTMASTER_HTTP__ = http; window.__MYCHARTMASTER_HTTP__ = http;
    const typed = (v) => typeof v === 'string' && v.startsWith('\\u0001type\\u0001');
    const checks = {
      // ── View
      splitWindow: async () => { X.select(6, 2); await go('splitWindow'); const on = !!X.S.split && (X.S.split.rows > 0 || X.S.split.cols > 0); await go('splitWindow'); return on && !X.S.split; },
      newWindow: async () => { await go('newWindow'); const host = D.querySelector('.sx-gridwrap'); const td = D.querySelector('.sx-view2 td[data-v2r="3"][data-v2c="1"]'); const on = host.classList.contains('has-view2') && !!td; td.click(); await sleep(60); const picked = X.S.active.r === 3 && X.S.active.c === 1; await go('newWindow'); return on && picked && !D.querySelector('.sx-view2') && !host.classList.contains('has-view2'); },
      arrangeWindows: async () => { await go('arrangeWindows'); const host = D.querySelector('.sx-gridwrap'); const stacked = !!X.S.view2 && host.classList.contains('v2-horizontal'); await go('arrangeWindows'); const side = host.classList.contains('v2-vertical'); await go('newWindow'); return stacked && side && !X.S.view2; },
      syncScroll: async () => { const off0 = !X.enabled('syncScroll'); await go('newWindow'); await go('syncScroll'); const on = X.S.view2.sync === true && D.querySelector('[data-v2="sync"]').classList.contains('on'); await go('syncScroll'); const off = !X.S.view2.sync; await go('newWindow'); return off0 && on && off; },
      pageBreakPreview: async () => { await go('pageBreakPreview'); const n = D.querySelectorAll('.sx-page').length; const label = D.querySelector('.sx-page > span')?.textContent ?? ''; const area = !!D.querySelector('.sx-page-area.breaks'); const checked = X.commands.pageBreakPreview.checked(); await go('normalView'); return n >= 1 && /1/.test(label) && area && checked; },
      pageLayoutView: async () => { await go('pageLayoutView'); const pg = D.querySelector('.sx-page.layout'); const ok = !!pg?.querySelector('.sx-page-head') && !!pg?.querySelector('.sx-page-foot') && X.commands.pageLayoutView.checked(); await go('normalView'); return ok; },
      normalView: async () => { await go('pageBreakPreview'); await go('normalView'); return !D.querySelector('.sx-page') && X.commands.normalView.checked(); },
      customViews: async () => {
        X.select(4, 0); await go('hideRows');
        await open('customViews', '[data-cv="name"]'); setv('[data-cv="name"]', 'Hidden4'); D.querySelector('[data-cv-act="add"]').click();
        await until(() => D.querySelector('input[name="view"][value="Hidden4"]')); await cancelDialog();
        X.selectBox({ r0: 3, r1: 5, c0: 0, c1: 0 }); await go('unhideRows'); const shown = !X.S.sheet.hiddenRows?.[4];
        await open('customViews', 'input[name="view"][value="Hidden4"]'); D.querySelector('input[name="view"][value="Hidden4"]').checked = true; await okDialog();
        const back = X.S.sheet.hiddenRows?.[4] === true;
        await open('customViews', '[data-cv-act="delete"]'); D.querySelector('[data-cv-act="delete"]').click(); await sleep(80); await cancelDialog();
        X.selectBox({ r0: 3, r1: 5, c0: 0, c1: 0 }); await go('unhideRows');
        return shown && back && !X.S.sheet.views && !X.S.sheet.hiddenRows?.[4];
      },
      // ── Page Layout
      pageSetup: async () => { await open('pageSetup', '[data-ps="paper"]'); setv('[data-ps="paper"]', 'A3'); setv('[data-ps="orientation"]', 'landscape'); setv('[data-ps="m.left"]', '30'); D.querySelector('[data-ps="centerH"]').checked = true; D.querySelector('[data-ps-tab="margins"]').click(); const tab = !D.querySelector('[data-ps-page="margins"]').hidden && D.querySelector('[data-ps-page="page"]').hidden; await okDialog(); const p = X.S.sheet.pageSetup ?? {}; return tab && p.paper === 'A3' && p.orientation === 'landscape' && p.margins?.left === 30 && p.centerH === true; },
      headerFooter: async () => { await open('headerFooter', '[data-ps="header.left"]'); const tab = !D.querySelector('[data-ps-page="header"]').hidden; setv('[data-ps="header.left"]', 'Left &A'); setv('[data-ps="footer.right"]', '&P of &N'); await okDialog(); const p = X.S.sheet.pageSetup; await go('pageLayoutView'); const head = D.querySelector('.sx-page.layout .sx-page-head .left')?.textContent ?? ''; const foot = D.querySelector('.sx-page.layout .sx-page-foot .right')?.textContent ?? ''; await go('normalView'); return tab && p.header.left === 'Left &A' && p.footer.right === '&P of &N' && head.startsWith('Left ') && !head.includes('&A') && /^1 of \\d+$/.test(foot); },
      orientPortrait: async () => { await go('orientLandscape'); await go('orientPortrait'); return X.S.sheet.pageSetup.orientation === 'portrait' && X.commands.orientPortrait.checked(); },
      orientLandscape: async () => { await go('orientLandscape'); const ok = X.S.sheet.pageSetup.orientation === 'landscape' && X.commands.orientLandscape.checked(); await go('orientPortrait'); return ok; },
      marginsNormal: async () => { await go('marginsNormal'); return X.S.sheet.pageSetup.margins.left === 17.8 && X.commands.marginsNormal.checked(); },
      marginsWide: async () => { await go('marginsWide'); return X.S.sheet.pageSetup.margins.left === 25.4 && X.S.sheet.pageSetup.margins.header === 12.7 && X.commands.marginsWide.checked(); },
      marginsNarrow: async () => { await go('marginsNarrow'); return X.S.sheet.pageSetup.margins.left === 6.4 && X.commands.marginsNarrow.checked() && !X.commands.marginsWide.checked(); },
      fitOnePage: async () => { await go('fitOnePage'); const on = X.S.sheet.pageSetup.fitW === 1 && X.S.sheet.pageSetup.fitH === 1; await go('pageBreakPreview'); const one = D.querySelectorAll('.sx-page').length === 1; await go('normalView'); await go('fitOnePage'); return on && one && X.S.sheet.pageSetup.fitW == null; },
      printGridlines: async () => { await go('printGridlines'); const on = X.S.sheet.pageSetup.gridlines === true; await go('printGridlines'); return on && !X.S.sheet.pageSetup.gridlines; },
      printHeadings: async () => { await go('printHeadings'); const on = X.S.sheet.pageSetup.headings === true; await go('printHeadings'); return on && !X.S.sheet.pageSetup.headings; },
      insertPageBreak: async () => { X.select(5, 0); await go('insertPageBreak'); const rows = X.S.sheet.pageBreaks?.rows ?? []; await go('pageBreakPreview'); const manual = !!D.querySelector('.sx-page.manual'); const n = D.querySelectorAll('.sx-page').length; await go('normalView'); return rows.includes(5) && manual && n >= 2; },
      removePageBreak: async () => { X.select(5, 0); await go('insertPageBreak'); await go('removePageBreak'); return !(X.S.sheet.pageBreaks?.rows ?? []).includes(5); },
      resetPageBreaks: async () => { X.select(5, 0); await go('insertPageBreak'); X.select(0, 2); await go('insertPageBreak'); const both = X.S.sheet.pageBreaks.rows.includes(5) && X.S.sheet.pageBreaks.cols.includes(2); await go('resetPageBreaks'); return both && !X.S.sheet.pageBreaks; },
      // ── Insert
      insertSymbol: async () => { X.select(30, 1); await open('insertSymbol', '.sx-sym'); setv('[data-sym="set"]', 'greek'); await sleep(30); const b = D.querySelector('.sx-sym'); const ch = b.dataset.symCh; b.click(); const picked = D.querySelector('[data-sym="picked"]').textContent.includes('U+'); await okDialog(); await sleep(80); if (X.S.editing) X.commitEdit(); await sleep(60); return picked && ch === 'Α' && String(cell(30, 1) ?? '').includes(ch); },
      insertEquation: async () => { const n = objs('equation').length; X.select(34, 4); await open('insertEquation', '[data-eq-src]'); D.querySelector('.sx-eq-pick').click(); const pv = !!D.querySelector('[data-eq-preview] math'); setv('[data-eq-src]', '(a+b)/(c)'); await okDialog(); await until(() => objs('equation').length === n + 1); const o = lastObj(); await sleep(60); return pv && o.text === '(a+b)/(c)' && !!objEl(o)?.querySelector('math mfrac'); },
      insertCheckbox: async () => { X.selectBox({ r0: 32, r1: 33, c0: 2, c1: 2 }); await go('insertCheckbox'); const on = (v) => v === 'TRUE'; const f = cell(32, 2) === 'FALSE' && X.display(32, 2) === 'FALSE' && fmt(32, 2).check === true && !D.querySelector('.sx-cellcheck[data-check="32,2"]').checked; await until(() => D.querySelector('.sx-cellcheck[data-check="32,2"]')); D.querySelector('.sx-cellcheck[data-check="32,2"]').click(); await sleep(120); const one = on(cell(32, 2)) && D.querySelector('.sx-cellcheck[data-check="32,2"]').checked; D.querySelector('.sx-cellcheck[data-check="32,2"]').click(); await sleep(120); return f && one && !on(cell(32, 2)) && !D.querySelector('.sx-cellcheck[data-check="32,2"]').checked; },
      removeCheckbox: async () => { X.selectBox({ r0: 32, r1: 33, c0: 2, c1: 2 }); await go('insertCheckbox'); await go('removeCheckbox'); await sleep(60); return !fmt(32, 2).check && !D.querySelector('.sx-cellcheck[data-check="32,2"]'); },
      controlMenu: async () => { await go('controlMenu'); const n = D.querySelectorAll('.sx-pop:not([hidden]) .sx-mi').length; D.body.click(); return n === 9; },
      'control:button': async () => { const n = objs('button').length; X.select(14, 6); await open('control:button', '[data-ct="text"]'); setv('[data-ct="text"]', 'Go'); await okDialog(); const o = lastObj(); return objs('button').length === n + 1 && o.text === 'Go' && objEl(o)?.querySelector('.sx-ctl-button')?.textContent === 'Go'; },
      'control:checkbox': async () => { X.select(16, 6); await open('control:checkbox', '[data-ct="link"]'); setv('[data-ct="link"]', 'H2'); await okDialog(); const o = lastObj(); press(objEl(o).querySelector('[data-ctl="toggle"]')); await until(() => cell(1, 7) === 'TRUE', 3000).catch(() => null); const one = cell(1, 7) === 'TRUE' && X.display(1, 7) === 'TRUE' && objEl(lastObj()).querySelector('[data-ctl="toggle"]').checked; press(objEl(lastObj()).querySelector('[data-ctl="toggle"]')); await sleep(120); return o.kind === 'checkbox' && o.link === 'H2' && one && cell(1, 7) === 'FALSE' && !objEl(lastObj()).querySelector('[data-ctl="toggle"]').checked; },
      'control:option': async () => { X.select(18, 6); await open('control:option', '[data-ct="link"]'); setv('[data-ct="link"]', 'H3'); await okDialog(); X.select(19, 6); await open('control:option', '[data-ct="link"]'); setv('[data-ct="link"]', 'H3'); await okDialog(); const o = lastObj(); press(objEl(o).querySelector('[data-ctl="toggle"]')); await until(() => cell(2, 7) === 2, 3000).catch(() => null); return cell(2, 7) === 2; },
      'control:combo': async () => { X.select(22, 6); await open('control:combo', '[data-ct="range"]'); setv('[data-ct="link"]', 'H4'); setv('[data-ct="range"]', 'A2:A4'); await okDialog(); const o = lastObj(); const s = objEl(o).querySelector('select'); const items = s.options.length === 4 && s.options[2].textContent === cell(2, 0); s.value = '2'; s.dispatchEvent(new W.Event('change', { bubbles: true })); await until(() => cell(3, 7) === 2, 3000).catch(() => null); return items && cell(3, 7) === 2; },
      'control:list': async () => { X.select(24, 6); await open('control:list', '[data-ct="range"]'); setv('[data-ct="link"]', 'H5'); setv('[data-ct="range"]', 'A2:A6'); await okDialog(); const o = lastObj(); const s = objEl(o).querySelector('select'); const n = s.options.length; s.value = '5'; s.dispatchEvent(new W.Event('change', { bubbles: true })); await until(() => cell(4, 7) === 5, 3000).catch(() => null); return n === 5 && cell(4, 7) === 5; },
      'control:spin': async () => { X.select(28, 6); await open('control:spin', '[data-ct="step"]'); setv('[data-ct="link"]', 'H6'); setv('[data-ct="step"]', '5'); setv('[data-ct="max"]', '10'); await okDialog(); const o = lastObj(); for (let k = 0; k < 3; k++) { press(objEl(lastObj()).querySelector('[data-ctl="up"]')); await sleep(120); } const top = cell(5, 7); press(objEl(lastObj()).querySelector('[data-ctl="down"]')); await sleep(120); return o.step === 5 && o.max === 10 && top === 10 && cell(5, 7) === 5; },
      'control:scroll': async () => { X.select(30, 6); await open('control:scroll', '[data-ct="page"]'); setv('[data-ct="link"]', 'H7'); await okDialog(); const o = lastObj(); const s = objEl(o).querySelector('input[type="range"]'); s.value = '30'; s.dispatchEvent(new W.Event('change', { bubbles: true })); await until(() => cell(6, 7) === 30, 3000).catch(() => null); return cell(6, 7) === 30; },
      'control:group': async () => { const n = objs('group').length; X.select(32, 6); await go('control:group'); return objs('group').length === n + 1 && !dlg() && !!objEl(lastObj())?.querySelector('fieldset legend'); },
      'control:label': async () => { const n = objs('label').length; X.select(36, 6); await go('control:label'); return objs('label').length === n + 1 && !dlg() && !!objEl(lastObj())?.querySelector('.sx-ctl-label'); },
      controlProperties: async () => { const o = objs('button')[0]; X.S.objSel = o.id; const on = X.enabled('controlProperties'); await open('controlProperties', '[data-ct="macro"]'); setv('[data-ct="text"]', 'Renamed'); await okDialog(); const o2 = objs().find((x) => x.id === o.id); X.S.objSel = null; return on && o2.text === 'Renamed'; },
      designMode: async () => { await go('designMode'); const on = X.S.designMode === true && !!D.querySelector('.sx-obj.design'); await go('designMode'); return on && !X.S.designMode && !D.querySelector('.sx-obj.design'); },
      insertSheetChart: async () => { const n = objs('chart').length; X.selectBox({ r0: 0, r1: 5, c0: 0, c1: 2 }); await go('insertSheetChart'); await until(() => objs('chart').length === n + 1); const o = lastObj(); await sleep(100); return o.src === 'A1:C6' && !!objEl(o)?.querySelector('svg'); },
      insertSlicer: async () => { X.select(1, 0); await open('insertSlicer', 'input[name="slc"]'); await okDialog(); await until(() => D.querySelector('.sx-slicer [data-sl-item]')); const items = D.querySelectorAll('.sx-slicer [data-sl-item]').length; D.querySelector('.sx-slicer [data-sl-item]').click(); await sleep(120); const sl = X.S.sheet.slicers[0]; const row = 1 + X.S.cells.slice(1, 13).findIndex((x) => String(x[0]) === sl.selected?.[0]); const hid = !!X.S.vis && X.S.vis.includes(0) && X.S.vis.includes(row) && X.S.vis.filter((x) => x >= 1 && x <= 12).length === 1; D.querySelector('.sx-slicer [data-sl-remove]').click(); await sleep(80); return items === 12 && sl.selected?.length === 1 && hid && !X.S.sheet.slicers && !X.S.vis; },
      insertTimeline: async () => {
        for (const [r, v] of [[0, 'Day'], [1, '2024-01-05'], [2, '2024-02-05'], [3, '2024-03-05'], [4, '2025-01-05']]) await put(r, 4, v);
        X.select(1, 4); await open('insertTimeline', 'input[name="slc"]'); await okDialog(); await until(() => D.querySelector('.sx-slicer.timeline .sx-tl-periods button'));
        const months = D.querySelectorAll('.sx-tl-periods button').length;
        D.querySelector('.sx-slicer.timeline [data-sl-level="year"]').click(); await sleep(100);
        const years = D.querySelectorAll('.sx-tl-periods button').length;
        D.querySelector('.sx-tl-periods button').click(); await sleep(100);
        const sl = X.S.sheet.slicers[0]; const hid = !!X.S.vis && !X.S.vis.includes(4) && X.S.vis.includes(1);
        D.querySelector('.sx-slicer [data-sl-remove]').click(); await sleep(60);
        X.selectBox({ r0: 0, r1: 4, c0: 4, c1: 4 }); await go('clearAll');
        return months >= 4 && years === 2 && sl.kind === 'timeline' && sl.level === 'year' && sl.from != null && hid;
      },
      // ── Review
      newComment: async () => { X.select(2, 1); await open('newComment', '[data-cm="text"]'); setv('[data-cm="text"]', 'Check this @Lee'); await okDialog(); await open('newComment', '[data-cm="text"]'); const mention = !!D.querySelector('.sx-msg mark'); setv('[data-cm="text"]', 'Done'); await okDialog(); const th = X.S.sheet.threads?.['2,1'] ?? []; await sleep(60); return mention && th.length === 2 && th[1].text === 'Done' && !!D.querySelector('.sx-thread-mark'); },
      resolveComment: async () => { X.select(2, 1); await go('resolveComment'); const on = X.S.sheet.threads['2,1'][0].resolved === true && !!D.querySelector('.sx-thread-mark.resolved'); await go('resolveComment'); return on && !X.S.sheet.threads['2,1'][0].resolved; },
      nextComment: async () => { X.select(6, 3); await open('newComment', '[data-cm="text"]'); setv('[data-cm="text"]', 'Second'); await okDialog(); X.select(0, 0); await go('nextComment'); const a = X.S.active.r === 2 && X.S.active.c === 1 && !!dlg(); await cancelDialog(); await go('nextComment'); const b = X.S.active.r === 6 && X.S.active.c === 3; await cancelDialog(); return a && b; },
      prevComment: async () => { X.select(9, 0); await go('prevComment'); const a = X.S.active.r === 6 && X.S.active.c === 3 && !!dlg(); await cancelDialog(); await go('prevComment'); const b = X.S.active.r === 2; await cancelDialog(); return a && b; },
      showComments: async () => { await go('showComments'); const n = D.querySelectorAll('.sx-comments .sx-cmp-item').length; D.querySelector('.sx-comments [data-cmp-cell="6,3"]').click(); await sleep(60); const went = X.S.active.r === 6 && !!dlg(); await cancelDialog(); await go('showComments'); return n === 2 && went && !D.querySelector('.sx-comments'); },
      deleteComment: async () => { X.select(6, 3); await go('deleteComment'); return !X.S.sheet.threads?.['6,3'] && !!X.S.sheet.threads?.['2,1']; },
      notesToComments: async () => { X.select(8, 1); await open('insertNote', '.sx-note-input'); D.querySelector('.sx-note-input').value = 'old note'; await okDialog(); await go('notesToComments'); return !X.S.sheet.notes && X.S.sheet.threads?.['8,1']?.[0]?.text === 'old note'; },
      trackChanges: async () => { await go('trackChanges'); const on = book().changes?.on === true; const v = cell(3, 1); await put(3, 1, '777'); await sleep(80); const logged = (book().changes?.log ?? []).some((x) => x.r === 3 && x.c === 1 && x.after === 777); const mark = !!D.querySelector('.sx-track'); await go('trackChanges'); const off = !book().changes.on; await put(3, 1, String(v)); return on && logged && mark && off && cell(3, 1) === v; },
      acceptChanges: async () => {
        await go('trackChanges'); const v = cell(4, 1); await put(4, 1, '888');
        await open('acceptChanges', '[data-ch-act="reject"]'); const marked = !!D.querySelector('.sx-track:not(.light)');
        D.querySelector('[data-ch-act="reject"]').click(); await sleep(150);
        const back = cell(4, 1) === v && doc().table.rows[3][1] === v;
        if (book().changes?.on) await go('trackChanges');
        return marked && back && !book().changes?.on;
      },
      compareSheets: async () => {
        const n = pages(); X.S.menuSheet = 0; await go('sheetDuplicate'); await newPage(n); await base();
        const name = X.S.sheets.names[n]; await until(() => X.S.book?.[name.toUpperCase()]);
        const v = cell(1, 1); await put(1, 1, '1234');
        await open('compareSheets', '[data-cmp="with"]'); setv('[data-cmp="with"]', name); setv('[data-cmp="mode"]', 'report'); await okDialog();
        await until(() => D.querySelector('.sx-diff')); const first = D.querySelector('.sx-diff b').textContent; const count = D.querySelectorAll('.sx-diff').length; const marks = D.querySelectorAll('.sx-cmpmark').length; await cancelDialog();
        await open('compareSheets', '[data-cmp="mode"]'); setv('[data-cmp="with"]', name); setv('[data-cmp="mode"]', 'theirs'); await okDialog(); await sleep(150);
        return first === 'B2' && count === 1 && marks === 1 && cell(1, 1) === v;
      },
      checkAccessibility: async () => { X.selectBox({ r0: 20, r1: 20, c0: 0, c1: 1 }); await go('mergeCells'); await open('checkAccessibility', '.sx-issue'); const n = D.querySelectorAll('.sx-issue').length; D.querySelector('.sx-issue[data-go="20,0"]').click(); await sleep(60); const went = X.S.active.r === 20 && !dlg(); await go('undo'); return n >= 1 && went && !(X.S.sheet.merges ?? []).some((b) => b.r0 === 20); },
      translate: async () => { await put(40, 0, 'hello'); X.select(40, 0); await open('translate', '[data-tr="to"]'); const src = D.querySelector('[data-tr="src"]').value; setv('[data-tr="from"]', 'en'); setv('[data-tr="to"]', 'ko'); await okDialog(); await until(() => cell(40, 1) === '안녕', 6000).catch(() => null); return src === 'hello' && X.S.sheet.formulas['40,1'] === '=TRANSLATE(A41,"en","ko")' && cell(40, 1) === '안녕'; },
      protectBook: async () => {
        await open('protectBook', '[data-pb="pw2"]'); setv('[data-pb="pw"]', 'pw'); setv('[data-pb="pw2"]', 'other'); await okDialog(); const mismatch = !!dlg() && !book().protect; setv('[data-pb="pw2"]', 'pw'); await okDialog();
        const locked = X.commands.protectBook.checked(); const n = pages(); await go('sheetAdd'); await sleep(300); const blocked = pages() === n;
        await open('protectBook', '[data-pb="pw"]'); const one = !D.querySelector('[data-pb="pw2"]'); setv('[data-pb="pw"]', 'wrong'); await okDialog(); const still = X.commands.protectBook.checked() && !!dlg(); setv('[data-pb="pw"]', 'pw'); await okDialog();
        return mismatch && locked && blocked && one && still && !X.commands.protectBook.checked();
      },
      shareWorkbook: async () => {
        const path = X.S.path; const shareFile = X.S.shareFile; X.S.path = null; X.S.shareFile = null; await go('shareWorkbook'); const refused = !book().shared?.on;
        X.S.path = 'C:/__mychartmaster_test__/book.xlsx'; await go('shareWorkbook'); const on = book().shared?.on === true && X.commands.shareWorkbook.checked(); await go('shareWorkbook'); X.S.path = path; X.S.shareFile = shareFile;
        const m = X.ext.threeWay({ cells: [[1, 2, 'x']], sheet: null }, { cells: [[5, 2, 'x']], sheet: null }, { cells: [[9, 3, 'x']], sheet: null });
        return refused && on && !book().shared.on && m.cells[0][0] === 5 && m.cells[0][1] === 3 && m.changed === 1 && m.conflicts === 1;
      },
      // ── Developer
      vbaEditor: async () => {
        await open('vbaEditor', '[data-vb="src"]');
        setv('[data-vb="src"]', 'Sub Fill()\\n    Dim i\\n    For i = 1 To 3\\n        Cells(i + 1, 10).Value = i * 14\\n    Next\\n    Range("K2").Formula = "=J2*2"\\nEnd Sub\\n\\nFunction Twice(x)\\n    Twice = x * 2\\nEnd Function\\n');
        D.querySelector('[data-vb="check"]').click(); await sleep(60); const status = D.querySelector('[data-vb="status"]').textContent; await okDialog(); const saved = !dlg();
        await open('vbaEditor', '[data-vb="src"]'); const kept = D.querySelector('[data-vb="src"]').value.includes('Sub Fill'); setv('[data-vb="src"]', 'Sub Bad(\\n'); await okDialog(); const refused = !!dlg() && D.querySelector('[data-vb="status"]').textContent.length > 0; await cancelDialog();
        return /2/.test(status) && saved && kept && refused && /Sub Fill/.test(book().macros ?? '');
      },
      macros: async () => { await open('macros', 'input[name="macro"][value="Fill"]'); D.querySelector('input[name="macro"][value="Fill"]').checked = true; await okDialog(); await until(() => cell(3, 9) === 42 && cell(1, 10) === 28, 4000).catch(() => null); const ran = cell(1, 9) === 14 && cell(3, 9) === 42 && cell(1, 10) === 28; await put(5, 9, '=TWICE(21)'); return ran && cell(5, 9) === 42; },
      recordMacro: async () => { await open('recordMacro', '[data-rc="name"]'); setv('[data-rc="name"]', 'Rec1'); await okDialog(); const on = !!X.S.recording && X.commands.recordMacro.checked(); await put(10, 9, '5'); X.select(10, 9); await go('bold'); await go('recordMacro'); const src = book().macros ?? ''; const sub = src.slice(src.indexOf('Sub Rec1')); X.select(10, 9); await go('clearAll'); await open('macros', 'input[name="macro"][value="Rec1"]'); D.querySelector('input[name="macro"][value="Rec1"]').checked = true; await okDialog(); await until(() => cell(10, 9) === 5 && fmt(10, 9).b === true, 4000).catch(() => null); return on && !X.S.recording && sub.includes('J11') && sub.includes('bold') && cell(10, 9) === 5 && fmt(10, 9).b === true; },
      // ── Data
      solver: async () => { await put(20, 6, '1'); await put(20, 7, '=3*G21-G21^2'); X.select(20, 7); await open('solver', '[data-sv="vars"]'); setv('[data-sv="obj"]', 'H21'); setv('[data-sv="goal"]', 'max'); setv('[data-sv="vars"]', 'G21'); setv('[data-sv="method"]', 'grg'); await okDialog(); await until(() => Math.abs(cell(20, 6) - 1.5) < 1e-3, 4000).catch(() => null); return Math.abs(cell(20, 6) - 1.5) < 1e-3 && Math.abs(cell(20, 7) - 2.25) < 1e-6; },
      dataAnalysis: async () => { const n = pages(); X.selectBox({ r0: 0, r1: 12, c0: 1, c1: 1 }); await open('dataAnalysis', '[data-tp="tool"]'); setv('[data-tp="tool"]', 'descriptive'); const shown = !D.querySelector('[data-tf="confidence"]').hidden && D.querySelector('[data-tf="bins"]').hidden; await okDialog(); const t = await newPage(n); await base(); const xs = X.S.cells.slice(1, 13).map((r) => r[1]); const mean = xs.reduce((a, b) => a + b, 0) / 12; const flat = t.rows.flat(); return shown && flat.some((x) => typeof x === 'number' && Math.abs(x - mean) < 1e-9) && t.rows.some((r) => /^(평균|Mean)$/.test(String(r[0]))) && t.rows.some((r) => r[1] === 12); },
      forecastSheet: async () => { const n = pages(); X.select(50, 10); X.pasteText('T\\tV\\n1\\t10\\n2\\t12\\n3\\t14\\n4\\t16\\n5\\t18\\n6\\t20\\n7\\t22\\n8\\t24'); await sleep(120); await open('forecastSheet', '[data-fc="range"]'); setv('[data-fc="range"]', 'K51:L59'); setv('[data-fc="periods"]', '3'); setv('[data-fc="season"]', '0'); await okDialog(); const t = await newPage(n); const ok = t.rows.length === 11 && t.rows.flat().some((x) => typeof x === 'number' && Math.abs(x - 26) < 0.5) && doc().chart.type === 'line'; await base(); return ok; },
      pivotChart: async () => { const n = pages(); X.select(1, 0); await open('pivotChart', '[data-pv="rows"]'); await okDialog(); const t = await newPage(n); const ok = t.rows.length >= 2 && doc().chart.type === 'column'; await base(); return ok; },
      getDataMenu: async () => { await go('getDataMenu'); const n = D.querySelectorAll('.sx-pop:not([hidden]) .sx-mi').length; D.body.click(); return n === 7; },
      getDataWeb: async () => { const n = pages(); await open('getDataWeb', '[data-q="url"]'); setv('[data-q="url"]', 'https://example.com/t.html'); setv('[data-q="name"]', 'WebQ'); await okDialog(); const t = await newPage(n); await base(); return t.columns.map((c) => c.name).join() === 'City,Pop' && t.rows[0][1] === 9 && (book().queries ?? []).some((q) => q.name === 'WebQ' && q.load); },
      getDataFile: async () => { const n = pages(); W.__mychartmasterWebFiles = [{ name: 'scores.csv', content: bytes('${csv}') }]; await open('getDataFile', '[data-q="name"]'); const named = D.querySelector('[data-q="name"]').value === 'scores'; await okDialog(); const t = await newPage(n); await base(); return named && t.columns[1].name === 'Score' && t.rows.length === 2 && t.rows[0][1] === 90; },
      getDataTable: async () => { const n = pages(); X.select(1, 0); await open('getDataTable', '[data-q="op"]'); setv('[data-q="op"]', 'keepTop'); await sleep(30); setv('[data-qs="count"]', '3'); D.querySelector('[data-q-act="addStep"]').click(); await until(() => D.querySelector('[data-q-preview] table')); await sleep(60); const steps = D.querySelectorAll('[data-q-steps] li').length; const preview = D.querySelectorAll('[data-q-preview] tr').length - 1; setv('[data-q="name"]', 'Top3'); await okDialog(); const t = await newPage(n); await base(); return steps === 1 && preview === 3 && t.rows.length === 3; },
      getDataQuery: async () => { const n = pages(); const on = X.enabled('getDataQuery'); await open('getDataQuery', '[data-q="query"]'); setv('[data-q="query"]', 'Top3'); setv('[data-q="name"]', 'FromQ'); await okDialog(); const t = await newPage(n); await base(); return on && t.rows.length === 3; },
      getDataBlank: async () => { const n = pages(); await open('getDataBlank', '[data-q="text"]'); setv('[data-q="text"]', 'a,b\\n1,2\\n3,4'); setv('[data-q="name"]', 'Blank1'); await okDialog(); const t = await newPage(n); await base(); return t.columns.map((c) => c.name).join() === 'a,b' && t.rows[1][1] === 4; },
      queriesPane: async () => { await open('queriesPane', 'input[name="q"]'); const n = D.querySelectorAll('input[name="q"]').length; await okDialog(); await until(() => D.querySelector('.sx-modal:not([hidden]) [data-q-steps]'), 3000).catch(() => null); const editor = !!D.querySelector('.sx-modal:not([hidden]) [data-q-steps]'); await cancelDialog(); return n === (book().queries ?? []).length && n >= 5 && editor; },
      refreshAll: async () => { web.pop = 99; await go('refreshAll'); await until(() => pageOf('WebQ')?.rows[0][1] === 99, 6000).catch(() => null); return pageOf('WebQ')?.rows[0][1] === 99; },
      dataModel: async () => { await open('dataModel', '[data-md-add="measure"]'); setv('[data-md="mn"]', 'Total Home'); setv('[data-md="mc"]', X.S.cells[0][1]); D.querySelector('[data-md-add="measure"]').click(); await sleep(60); const listed = D.querySelector('[data-md-body]').textContent.includes('Total Home');
        const tab = X.S.sheets?.names?.[X.S.sheets?.active ?? 0] ?? 'Sheet1'; const col = X.S.cells[0][1];
        setv('[data-md="fn"]', 'Bad'); setv('[data-md="fx"]', 'SUM(' + col); D.querySelector('[data-md-add="formula"]').click(); await sleep(60); const err1 = D.querySelector('[data-md-error]')?.textContent ?? 'none'; const refused = err1.trim() !== '' && ![...D.querySelectorAll('[data-md-body] .sx-con-row > b')].some((b) => b.textContent === 'Bad');
        setv('[data-md="fn"]', 'Double'); setv('[data-md="fx"]', '[Total Home] * 2'); D.querySelector('[data-md-add="formula"]').click(); await sleep(60);
        setv('[data-md="ct"]', tab); setv('[data-md="cn"]', 'Twice'); setv('[data-md="cx"]', "IFERROR('" + tab + "'[" + col + '] * 2, BLANK())'); D.querySelector('[data-md-add="column"]').click(); await sleep(60);
        const err2 = D.querySelector('[data-md-error]')?.textContent ?? 'none';
        setv('[data-md="fn"]', 'TwiceSum'); setv('[data-md="fx"]', "SUM('" + tab + "'[Twice])"); D.querySelector('[data-md-add="formula"]').click(); await sleep(60);
        await okDialog(); const m = book().model?.measures ?? []; const cc = book().model?.columns ?? [];
        const sum = X.S.cells.slice(1).reduce((a, r) => a + (typeof r?.[1] === 'number' ? r[1] : 0), 0);
        await put(70, 0, '=CUBEVALUE("ThisWorkbookDataModel","[Measures].[Double]")'); await put(70, 1, '=CUBEVALUE("ThisWorkbookDataModel","[Measures].[TwiceSum]")');
        note = { m: m.map((x) => x.name), cc: cc.length, v: [cell(70, 0), cell(70, 1)], sum, refused, err1, err2, tab, col };
        const ok = listed && refused && m.length === 3 && m[0].name === 'Total Home' && m[0].agg === 'sum' && m[0].column === col && m[1].expression === '[Total Home] * 2' && cc.length === 1 && cell(70, 0) === sum * 2 && cell(70, 1) === sum * 2;
        X.select(70, 0); await go('clearAll'); X.select(70, 1); await go('clearAll'); return ok; },
      modelPivot: async () => { const n = pages(); await open('modelPivot', '[data-mp="measure"]'); setv('[data-mp="col"]', X.S.cells[0][0]); setv('[data-mp="measure"]', 'Total Home'); await okDialog(); await newPage(n); await until(() => typeof tableOf(doc().pages.findIndex((p) => !seen.has(p.name))).rows.at(-1)?.[1] === 'number', 4000).catch(() => null); const t = tableOf(doc().pages.findIndex((p) => !seen.has(p.name))); await base(); const sum = X.S.cells.slice(1, 13).reduce((a, r) => a + r[1], 0); const jan = t.rows.find((x) => x[0] === X.S.cells[1][0]); note = { rows: t.rows.length, last: t.rows.at(-1), jan, sum }; return t.rows.length >= 13 && !String(t.rows.at(-1)[0]).startsWith('#') && t.rows.at(-1)[1] === sum && jan?.[1] === X.S.cells[1][1]; },
      typeStock: async () => { await put(60, 0, 'MSFT'); X.select(60, 0); await go('typeStock'); await until(() => typed(cell(60, 0)), 6000).catch(() => null); await sleep(120); return typed(cell(60, 0)) && /Microsoft/.test(X.display(60, 0)); },
      typeCurrency: async () => { await put(61, 0, 'USD/KRW'); X.select(61, 0); await go('typeCurrency'); await until(() => typed(cell(61, 0)), 6000).catch(() => null); await put(61, 1, '=A62.Rate'); return cell(61, 1) === 1350.5; },
      typeGeo: async () => { await put(62, 0, '프랑스'); X.select(62, 0); await go('typeGeo'); await until(() => typed(cell(62, 0)), 6000).catch(() => null); await put(62, 1, '=A63.Name'); return typed(cell(62, 0)) && cell(62, 1) === 'France'; },
      insertField: async () => { X.select(60, 0); const on = X.enabled('insertField'); await open('insertField', 'input[name="fld"][value="Price"]'); D.querySelector('input[name="fld"][value="Price"]').checked = true; await okDialog(); await sleep(80); return on && X.S.sheet.formulas['60,1'] === '=A61.Price' && cell(60, 1) === 400; },
      refreshTypes: async () => { web.price = 410; await go('refreshTypes'); await until(() => cell(60, 1) === 410, 6000).catch(() => null); return cell(60, 1) === 410; },
      map3d: async () => {
        X.select(70, 0); X.pasteText('Country\\tSales\\nFrance\\t5\\nJapan\\t9\\nAtlantis\\t1'); await sleep(120); X.select(71, 0);
        const n = objs('image').length; X.S.map3d = null; await open('map3d', '[data-mp3="canvas"]'); await until(() => X.S.map3d);
        const m = { ...X.S.map3d }; setv('[data-mp3="layer"]', 'region'); await sleep(60); const filled = X.S.map3d.filled;
        D.querySelector('[data-mp3-act="zoomIn"]').click(); const z = X.S.map3d.view.zoom;
        D.querySelector('[data-mp3-act="tour"]').click(); await sleep(400); const turned = X.S.map3d.view.lon0 !== m.view.lon0; D.querySelector('[data-mp3-act="tour"]').click();
        await okDialog(); await until(() => objs('image').length === n + 1, 4000).catch(() => null);
        return m.points === 2 && m.missing === 1 && m.marks >= 2 && filled >= 2 && z > 1 && turned && objs('image').length === n + 1;
      },
    };
    // What a failed check left behind: pages, the active sheet, an open dialog, the editor's messages.
    const diag = () => JSON.stringify({ pages: pages(), sheets: X.S.sheets?.names?.length, active: doc().activePage, dialog: dlg()?.dataset.dialogKind ?? null, note, toasts: [...D.querySelectorAll('.sx-toast-item')].map((x) => x.textContent) });
    const ids = [...Object.keys(X.ext.commands), ...Object.keys(X.data.commands)];
    const unchecked = ids.filter((id) => !checks[id]);
    const failed = [];
    for (const id of Object.keys(checks)) {
      try { await base(); D.querySelectorAll('.sx-toast-item').forEach((x) => x.remove()); seen = new Set(doc().pages.map((p) => p.name)); note = null; if (!(await checks[id]())) failed.push(id + ' ' + diag()); } catch (error) { failed.push(id + ': ' + (error?.message ?? error) + ' ' + diag()); }
    }
    // The ten menus fit the menu bar; the toolbar is whole; Page Layout and Developer open with their items.
    await base();
    const menus = [...D.querySelectorAll('.sx-menus [data-menu]')].map((b) => b.dataset.menu);
    const page = D.documentElement.scrollWidth;
    const fits = [...D.querySelectorAll('.sx-menus [data-menu]')].every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= page + 1; });
    const tb = D.querySelector('.sx-toolbar'); const whole = tb.lastElementChild.getBoundingClientRect().right <= tb.getBoundingClientRect().right + 1;
    const opened = {};
    for (const m of ['pageLayout', 'developer']) { D.querySelector('[data-menu="' + m + '"]').click(); await sleep(40); opened[m] = D.querySelectorAll('.sx-pop:not([hidden]) .sx-mi').length; D.body.click(); }
    delete W.__MYCHARTMASTER_HTTP__; delete window.__MYCHARTMASTER_HTTP__;
    await closeSheet();
    return { unchecked, failed, menus, fits, whole, opened };`);
  assert(!r.unchecked.length, `commands without a check: ${r.unchecked.join(', ')}`);
  assert(!r.failed.length, `failed: ${r.failed.join(' | ')}`);
  assert(r.menus.join() === 'file,edit,view,insert,draw,pageLayout,format,formulas,data,review,developer', `menus ${r.menus.join(',')}`);
  assert(r.fits && r.whole, `menu bar fits ${r.fits}, toolbar whole ${r.whole}`);
  assert(r.opened.pageLayout === 25 && r.opened.developer === 6, `menus ${JSON.stringify(r.opened)}`);
});

test('sheet.macroWorkbook', 'A macro works on the whole workbook (new sheets, other sheets, tab colours) and its events run once allowed', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(80); };
    const first = doc().pages[0].name;
    const sum = doc().table.rows.slice(0, 3).reduce((s, row) => s + Number(row[1]), 0);
    const asked = [];
    W.__MYCHARTMASTER_MSGBOX__ = (text, buttons) => { asked.push(text); return buttons === 4 ? 6 : 1; };
    const src = ['Sub BuildReport()',
      '  Dim ws As Worksheet',
      '  Set ws = Worksheets.Add(After:=Sheets(Sheets.Count))',
      '  ws.Name = "Report"',
      '  ws.Range("A1").Value = "Total"',
      '  ws.Range("A2").Value = WorksheetFunction.Sum(Sheets(1).Range("B2:B4"))',
      '  ws.Tab.Color = RGB(255, 0, 0)',
      '  If MsgBox("Keep?", vbYesNo) = vbYes Then ws.Range("B1").Value = "kept"',
      '  Debug.Print "built"; Sheets.Count',
      'End Sub',
      'Sub Workbook_Open()',
      '  Sheets(1).Range("H2").Value = "opened"',
      'End Sub',
      'Sub Workbook_BeforeSave(ByVal SaveAsUI As Boolean, Cancel As Boolean)',
      '  Cancel = True',
      'End Sub',
      'Sheet "' + first + '"',
      '  Private Sub Worksheet_Change(ByVal Target As Range)',
      '    Target.Offset(0, 1).Value = "changed " & Target.Address(False, False)',
      '  End Sub',
      'End Sheet'].join('\\n');
    X.ext.setBook({ ...(X.ext.book() ?? {}), macros: src });
    await until(() => (doc().book?.macros ?? '') === src);
    const before = doc().pages.length;
    const ran = await X.ext.runMacroNamed('BuildReport');
    await until(() => doc().pages.length === before + 1 && X.S.sheets?.names.includes('Report'), 6000).catch(() => null);
    const i = doc().pages.findIndex((p) => p.name === 'Report');
    const report = { shown: doc().activePage === i && X.S.page === i, head: doc().table.columns[0]?.name, total: doc().table.rows[0]?.[0], kept: doc().table.columns[1]?.name, color: doc().pages[i]?.color, log: (X.S.macroLog ?? []).join('|') };
    // Back on the first sheet: an edit runs Worksheet_Change once macros are allowed for the file.
    D.querySelector('[data-sheet-tab="0"]').click();
    await until(() => (X.S.sheets?.active ?? 0) === 0 && doc().activePage === 0);
    await sleep(100);
    // As a file just opened: running a macro by hand allowed them, so that is forgotten here.
    X.S.macroTrusted = null;
    await put(5, 5, '7');
    await until(() => D.querySelector('.sx-modal:not([hidden]) [data-dialog-kind="enableMacros"]'), 3000).catch(() => null);
    const prompt = !!D.querySelector('.sx-modal:not([hidden]) [data-dialog-kind="enableMacros"]');
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')?.click();
    await until(() => cell(5, 6) === 'changed F6', 4000).catch(() => null);
    const changed = cell(5, 6);
    const inMain = doc().table.rows[4]?.[6] ?? null;
    // The macro's own edit does not run the event again (H6 stays empty).
    const once = cell(5, 7) == null;
    const cancelled = await X.ext.beforeSave(false);
    X.ext.afterOpen(false);
    await until(() => cell(1, 7) === 'opened', 4000).catch(() => null);
    const opened = cell(1, 7) === 'opened' && doc().macroOpened === true;
    W.__MYCHARTMASTER_MSGBOX__ = null;
    await closeSheet();
    return { ran, report, asked, prompt, changed, inMain, once, cancelled, opened };`);
  assert(r.ran === true, 'the macro did not run');
  assert(r.report.shown && r.report.head === 'Total' && r.report.kept === 'kept' && r.report.color === '#ff0000', `report ${JSON.stringify(r.report)}`);
  assert(typeof r.report.total === 'number' && r.report.total > 0, `total ${r.report.total}`);
  assert(/built/.test(r.report.log), `immediate ${r.report.log}`);
  assert(r.asked.join() === 'Keep?', `MsgBox ${r.asked.join()}`);
  assert(r.prompt, 'no "enable macros" question before the first event');
  assert(r.changed === 'changed F6' && r.inMain === 'changed F6', `Worksheet_Change ${r.changed} / main ${r.inMain}`);
  assert(r.once, 'the event ran again for its own edit');
  assert(r.cancelled === true, 'Workbook_BeforeSave did not cancel');
  assert(r.opened, 'Workbook_Open did not run');
});

test('sheet.shareWeb', 'Share Workbook on the web: a change saved to the shared file (every sheet, a new sheet) is merged in, and windows sharing it send each other their edits', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`const first = doc().pages[0].name;
    doc().setPages([{ name: first, from: 0 }, { name: 'Two', from: null }], 0);
    const NAME = 'shared-test.mychart';
    let file = new File([doc().serialize()], NAME, { lastModified: 1000 });
    doc().handle = { name: NAME, getFile: async () => file };
    let W = await openSheet(); let X = W.__mychartmasterSheet;
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(80); };
    await until(() => X.S.sheets?.names?.length === 2 && X.S.shareFile === NAME, 4000).catch(() => null);
    const keyed = X.S.shareFile;
    await X.run('shareWorkbook');
    await until(() => doc().book?.shared?.on === true, 3000).catch(() => null);
    await sleep(600);
    // Someone else saves the file: a cell on the first sheet, a row on the second, a third sheet.
    const theirs = JSON.parse(doc().serialize());
    theirs.sheets[0].data.rows[2][1] = 999;
    theirs.sheets[1].data.rows.push(['x', 42]);
    theirs.sheets.push({ name: 'Theirs', chart: theirs.sheets[1].chart, data: { ...theirs.sheets[1].data, rows: [['new', 1]] } });
    file = new File([JSON.stringify(theirs)], NAME, { lastModified: 2000 });
    await until(() => doc().pages.some((p) => p.name === 'Theirs'), 8000).catch(() => null);
    const pages = doc().allPages();
    const fromFile = { names: pages.map((p) => p.name), first: pages[0].table.rows[2]?.[1], two: pages[1].table.rows[0]?.[1], added: pages[2]?.table.rows[0]?.[0], last: X.S.shareLast };
    // Another window of this browser sharing the same file.
    const bc = new W.BroadcastChannel('mychartmaster-share-' + NAME);
    const got = [];
    bc.onmessage = (e) => got.push(e.data);
    await until(() => (X.S.sheets?.active ?? 0) === 0 && X.S.cells[3]?.[1] === 999, 3000).catch(() => null);
    const cells = X.S.cells.map((row) => [...(row ?? [])]);
    cells[4][1] = 777;
    bc.postMessage({ tab: 'other', pages: [{ name: first, cells, sheet: X.S.sheet }] });
    await until(() => X.S.cells[4]?.[1] === 777, 4000).catch(() => null);
    const fromTab = { mine: X.S.cells[4]?.[1], main: doc().table.rows[3]?.[1] };
    await put(6, 5, '55');
    await until(() => got.some((m) => m.tab !== 'other' && String(m.pages?.[0]?.cells?.[6]?.[5]) === '55'), 4000).catch(() => null);
    const sent = got.some((m) => m.tab !== 'other' && String(m.pages?.[0]?.cells?.[6]?.[5]) === '55');
    bc.close();
    await X.run('shareWorkbook');
    await until(() => doc().book?.shared?.on !== true, 3000).catch(() => null);
    const off = doc().book?.shared?.on !== true;
    doc().handle = null;
    await closeSheet();
    return { keyed, fromFile, fromTab, sent, off };`);
  assert(r.keyed === 'shared-test.mychart', `share key ${r.keyed}`);
  assert(r.fromFile.names.join() === r.fromFile.names[0] + ',Two,Theirs', `sheets ${JSON.stringify(r.fromFile)}`);
  assert(r.fromFile.first === 999 && r.fromFile.two === 42 && r.fromFile.added === 'new', `merged ${JSON.stringify(r.fromFile)}`);
  assert(r.fromTab.mine === 777 && r.fromTab.main === 777, `from the other window ${JSON.stringify(r.fromTab)}`);
  assert(r.sent, 'an edit here did not reach the other window');
  assert(r.off, 'sharing did not stop');
});

test('sheet.fileModel', 'A workbook with another program\'s data model: its relationships and tables are read, its CUBE cells show the values it saved, and the model goes back into the saved workbook', async () => {
  await closeAll();
  const xlsx = b64(fs.readFileSync(path.join(root, 'test', 'unit', 'fixtures', 'model-book-saved.xlsx')));
  const r = await sheetRun(`const bytes = Uint8Array.from(atob('${xlsx}'), (c) => c.charCodeAt(0));
    await A.actions.openBytes('model-book.xlsx', bytes); await sleep(300);
    const tabs = qa('.ch-sheet-tabs .sheet-tab').map((b) => b.textContent.trim());
    qa('.ch-sheet-tabs .sheet-tab')[2].click(); await sleep(200);
    const W = await openSheet(); const X = W.__mychartmasterSheet; const D = W.document;
    await until(() => X.S.cells[1]?.[1] === 22 && X.S.cells[2]?.[1] === 6, 5000).catch(() => null);
    const cubes = [X.S.cells[1]?.[0], X.S.cells[1]?.[1], X.S.cells[2]?.[0], X.S.cells[2]?.[1]];
    X.run('dataModel'); await until(() => D.querySelector('[data-md-body]'));
    const body = D.querySelector('[data-md-body]');
    const dialog = { rel: body.textContent.includes('SalesT[Product]') && body.textContent.includes('ProductsT[Product]'), file: [...D.querySelectorAll('.sx-md-file b')].map((b) => b.textContent), kept: !!D.querySelector('[data-md-kept]'), tables: [...D.querySelectorAll('[data-md="ft"] option')].map((o) => o.value) };
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]')?.click(); await sleep(60);
    await closeSheet();
    window.__downloads.length = 0; await A.actions.exportDataAs('xlsx'); await until(() => window.__blobs?.[window.__downloads[0]?.name]);
    const blob = window.__blobs[window.__downloads[0].name]; const book = btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
    await A.actions.closeDoc(doc(), { force: true });
    return { tabs, cubes, dialog, book };`);
  assert(r.tabs.join('|') === 'Sales|Products|Report', `tabs ${r.tabs}`);
  assert(JSON.stringify(r.cubes) === JSON.stringify(['Fruit', 22, 'Veg', 6]), `CUBE cells ${JSON.stringify(r.cubes)}`);
  assert(r.dialog.rel && r.dialog.kept && r.dialog.file.sort().join('|') === 'Total Amount|Twice', `model dialog ${JSON.stringify(r.dialog)}`);
  assert(r.dialog.tables.includes('SalesT') && r.dialog.tables.includes('ProductsT') && !r.dialog.tables.includes('Sales'), `model tables by their names ${r.dialog.tables}`);
  const files = await readZip(new Uint8Array(Buffer.from(r.book, 'base64')));
  const source = await readZip(new Uint8Array(fs.readFileSync(path.join(root, 'test', 'unit', 'fixtures', 'model-book-saved.xlsx'))));
  assert(Buffer.compare(Buffer.from(files.get('xl/model/item.data') ?? []), Buffer.from(source.get('xl/model/item.data'))) === 0, 'the model part is written back unchanged');
  assert(files.has('xl/tables/table1.xml') && files.has('xl/connections.xml'), 'with its tables and connections');
});

test('sheet.dragDrop', 'Drag and drop on the sheet: cells moved by the edge of the selection (formulas follow), copied with Ctrl, put in between with Shift, asked before writing over, Escape stops; sheet tabs moved and copied; pivot fields dragged onto Rows / Columns / Values; text and pictures dropped on the cells', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`A.run('sheetAdd'); await sleep(150); A.run('sheetPrev'); await sleep(150);
    const W = await openSheet(); const X = W.__mychartmasterSheet; const D = W.document; const body = X.el().body;
    await until(() => D.querySelectorAll('.sx-sheet-tabs .sheet-tab').length === 2);
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(60); };
    const cell = (r, c) => X.S.cells[r]?.[c] ?? null;
    const fx = (r, c) => X.S.sheet?.formulas?.[r + ',' + c] ?? null;
    const pt = (box, fx2, fy2) => { const q = X.rectOf(box); const b = body.getBoundingClientRect(); return { x: b.left + q.x - body.scrollLeft + q.w * fx2, y: b.top + q.y - body.scrollTop + q.h * fy2 }; };
    const one = (r, c) => ({ r0: r, r1: r, c0: c, c1: c });
    const ev = (type, p, mods = {}) => new W.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: p.x, clientY: p.y, pointerId: 1, ...mods });
    // Drags the selection (box) by its left edge to the cell (r, c); mods: ctrlKey / shiftKey; esc: Escape midway.
    const drag = async (box, r, c, mods = {}, esc = false) => {
      X.selectBox(box); await sleep(40);
      const a = pt(one(box.r0, box.c0), 0, 0.5); a.x += 1;
      const edge = { over: (() => { body.dispatchEvent(ev('pointermove', a, { buttons: 0 })); return body.classList.contains('sx-on-edge'); })() };
      body.dispatchEvent(ev('pointerdown', a, mods)); await sleep(30);
      const z = pt(one(r, c), 0.5, 0.5);
      W.dispatchEvent(ev('pointermove', { x: z.x - 3, y: z.y }, mods)); await sleep(30);
      W.dispatchEvent(ev('pointermove', z, mods)); await sleep(90);
      const shown = { target: !!D.querySelector('.sx-droptarget'), line: !!D.querySelector('.sx-dropline'), copy: !!D.querySelector('.sx-droptarget.copy') };
      if (esc) { W.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(30); }
      W.dispatchEvent(ev('pointerup', z, mods)); await sleep(120);
      return { ...edge, ...shown };
    };
    await put(1, 9, '7'); await put(2, 9, '8'); await put(1, 10, '=J2*2'); await put(3, 10, '=SUM(J2:J3)');
    const mv = await drag({ r0: 1, r1: 2, c0: 9, c1: 9 }, 4, 11);
    const moved = { L5: cell(4, 11), L6: cell(5, 11), J2: cell(1, 9), K2: fx(1, 10), K2v: cell(1, 10), K4: fx(3, 10), sel: X.sel(), ...mv };
    const cp = await drag({ r0: 4, r1: 5, c0: 11, c1: 11 }, 4, 13, { ctrlKey: true });
    const copied = { N5: cell(4, 13), N6: cell(5, 13), L5: cell(4, 11), ...cp };
    await put(4, 13, '70');
    await drag(one(4, 13), 4, 11);
    const asked = !!D.querySelector('[data-dialog-kind="dragReplace"]');
    const keptWhileAsked = cell(4, 11) === 7;
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="ok"]')?.click(); await sleep(120);
    const replaced = { L5: cell(4, 11), N5: cell(4, 13) };
    await put(1, 15, '1'); await put(2, 15, '2'); await put(3, 15, '3');
    const ins = await drag(one(1, 15), 3, 15, { shiftKey: true });
    const inserted = { col: [cell(1, 15), cell(2, 15), cell(3, 15), cell(4, 15)], line: ins.line };
    const before = JSON.stringify([cell(1, 15), cell(2, 15), cell(3, 15)]);
    await drag(one(1, 15), 6, 17, {}, true);
    const escaped = JSON.stringify([cell(1, 15), cell(2, 15), cell(3, 15)]) === before && cell(6, 17) == null;
    // A press on the edge without a drag selects the cell there.
    X.selectBox({ r0: 1, r1: 3, c0: 15, c1: 15 }); await sleep(30);
    const a = pt(one(2, 15), 0, 0.5); a.x += 1;
    body.dispatchEvent(ev('pointerdown', a)); W.dispatchEvent(ev('pointerup', a)); await sleep(80);
    const clicked = X.sel();
    // Sheet tabs: dragged after the last tab, then copied with Ctrl.
    const tabs = () => [...D.querySelectorAll('.sx-sheet-tabs .sheet-tab')];
    const names0 = doc().sheetNames().join('|');
    const tabDrag = async (i, past, mods = {}) => {
      const t0 = tabs()[i].getBoundingClientRect(); const last = tabs().at(-1).getBoundingClientRect();
      const a2 = { x: t0.left + 8, y: t0.top + t0.height / 2 }; const z2 = past ? { x: last.right - 2, y: a2.y } : { x: tabs()[0].getBoundingClientRect().left + 2, y: a2.y };
      tabs()[i].dispatchEvent(ev('pointerdown', a2, mods)); W.dispatchEvent(ev('pointermove', { x: a2.x + 20, y: a2.y }, mods)); W.dispatchEvent(ev('pointermove', z2, mods)); await sleep(30);
      const line = !!D.querySelector('.sheet-tab-drop');
      W.dispatchEvent(ev('pointerup', z2, mods)); await until(() => doc().sheetNames().join('|') !== names0 || true); await sleep(250);
      return line;
    };
    const tabLine = await tabDrag(0, true);
    const afterMove = doc().sheetNames();
    await tabDrag(1, false, { ctrlKey: true });
    await until(() => doc().sheetNames().length === 3, 3000).catch(() => null);
    const afterCopy = doc().sheetNames();
    await until(() => tabs().length === 3, 3000).catch(() => null);
    // Pivot: a field chip dragged onto Columns.
    tabs()[afterCopy.indexOf(afterMove[1])]?.click(); await until(() => X.S.cells[0]?.length > 1 && X.S.cells[1]?.[0] != null, 3000).catch(() => null);
    X.select(1, 0); X.run('pivotTable'); await until(() => D.querySelector('[data-pv-chip]'));
    const chip = D.querySelector('[data-pv-chip="0"]'); const zone = D.querySelector('[data-pv-zone="cols"]');
    const cb = chip.getBoundingClientRect(); const zb = zone.getBoundingClientRect();
    chip.dispatchEvent(ev('pointerdown', { x: cb.left + 5, y: cb.top + 5 })); W.dispatchEvent(ev('pointermove', { x: cb.left + 30, y: cb.top + 20 }));
    W.dispatchEvent(ev('pointermove', { x: zb.left + 20, y: zb.top + zb.height / 2 })); const marked = zone.classList.contains('sx-drop-over'); const ghost = !!D.querySelector('.sx-chip-ghost');
    W.dispatchEvent(ev('pointerup', { x: zb.left + 20, y: zb.top + zb.height / 2 })); await sleep(40);
    const pivot = { marked, ghost, cols: D.querySelector('[data-pv="cols"]').value, gone: !D.querySelector('.sx-chip-ghost') };
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]')?.click(); await sleep(60);
    // Text (a table) and a picture dropped on the cells from outside.
    const dropOn = async (r, c, dt) => { X.select(r, c); X.select(0, 0); await sleep(60); const z = pt(one(r, c), 0.5, 0.5); const o = { bubbles: true, cancelable: true, clientX: z.x, clientY: z.y, dataTransfer: dt }; body.dispatchEvent(new W.DragEvent('dragover', o)); await sleep(30); const mark = !!D.querySelector('.sx-droptarget'); body.dispatchEvent(new W.DragEvent('drop', o)); await sleep(250); return mark; };
    const dt = new W.DataTransfer(); dt.setData('text/plain', 'p\\tq\\n5\\t6');
    const textMark = await dropOn(16, 6, dt);
    const text = [cell(16, 6), cell(16, 7), cell(17, 6), cell(17, 7)];
    const objects = (X.S.sheet?.objects ?? []).length;
    const pic = new W.DataTransfer(); pic.items.add(new W.File(['<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>'], 'red.svg', { type: 'image/svg+xml' }));
    await dropOn(19, 6, pic);
    await until(() => (X.S.sheet?.objects ?? []).length === objects + 1, 3000).catch(() => null);
    const picture = (X.S.sheet?.objects ?? []).at(-1);
    await closeSheet(); await sleep(200);
    // The sheets in the left panel of the main window's sheet: the last dragged above the first.
    const layout0 = A.state.settings.workbook; A.actions.updateSettings({ workbook: true, sheetLeftPanel: true }); await sleep(400);
    await until(() => document.querySelector('.ch-sheet-frame')?.contentWindow?.document.querySelectorAll('[data-psheet]').length === 3, 5000).catch(() => null);
    const E = document.querySelector('.ch-sheet-frame')?.contentWindow; const ED = E?.document;
    await until(() => ED?.querySelectorAll('[data-psheet]').length === 3, 4000).catch(() => null);
    const items = () => [...(ED?.querySelectorAll('[data-psheet]') ?? [])];
    const order0 = doc().sheetNames();
    let panelLine = false;
    if (items().length === 3) {
      const ib = items()[2].getBoundingClientRect(); const fb0 = items()[0].getBoundingClientRect();
      const ep = (type, p) => new E.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: p.x, clientY: p.y, pointerId: 1 });
      items()[2].dispatchEvent(ep('pointerdown', { x: ib.left + 10, y: ib.top + 5 })); E.dispatchEvent(ep('pointermove', { x: ib.left + 10, y: ib.top - 10 })); E.dispatchEvent(ep('pointermove', { x: ib.left + 10, y: fb0.top + 2 }));
      panelLine = !!ED.querySelector('.sx-plist-drop');
      E.dispatchEvent(ep('pointerup', { x: ib.left + 10, y: fb0.top + 2 }));
      await until(() => doc().sheetNames()[0] === order0[2], 3000).catch(() => null);
    }
    const afterPanel = doc().sheetNames(); const panelItems = items().length;
    A.actions.updateSettings({ workbook: layout0 }); await sleep(300);
    // The main window's sheet tabs: the last one dragged before the first.
    const mainTabs = () => qa('.ch-sheet-tabs .sheet-tab');
    const beforeMain = doc().sheetNames().join('|');
    const lastTab = mainTabs().at(-1); const lb = lastTab.getBoundingClientRect(); const fb = mainTabs()[0].getBoundingClientRect();
    const pe = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1 });
    lastTab.dispatchEvent(pe('pointerdown', lb.left + 8, lb.top + 5)); window.dispatchEvent(pe('pointermove', lb.left - 20, lb.top + 5)); window.dispatchEvent(pe('pointermove', fb.left + 2, fb.top + 5)); window.dispatchEvent(pe('pointerup', fb.left + 2, fb.top + 5));
    await until(() => doc().sheetNames().join('|') !== beforeMain, 3000).catch(() => null);
    const mainMoved = { before: beforeMain.split('|'), after: doc().sheetNames() };
    return { moved, copied, asked, keptWhileAsked, replaced, inserted, escaped, clicked, tabLine, names0, afterMove, afterCopy, panelLine, panelItems, order0, afterPanel, mainMoved, pivot, textMark, text, picture: picture && { kind: picture.kind, r: picture.r, c: picture.c, alt: picture.alt } };`);
  const m = r.moved;
  assert(m.over && m.target && m.L5 === 7 && m.L6 === 8 && m.J2 == null, `moved by the edge ${JSON.stringify(m)}`);
  assert(m.K2 === '=L5*2' && m.K2v === 14 && m.K4 === '=SUM(L5:L6)', `formulas follow the moved cells ${JSON.stringify(m)}`);
  assert(m.sel.r0 === 4 && m.sel.r1 === 5 && m.sel.c0 === 11, `the moved cells selected ${JSON.stringify(m.sel)}`);
  assert(r.copied.copy && r.copied.N5 === 7 && r.copied.N6 === 8 && r.copied.L5 === 7, `copied with Ctrl ${JSON.stringify(r.copied)}`);
  assert(r.asked && r.keptWhileAsked && r.replaced.L5 === 70 && r.replaced.N5 == null, `asked before writing over ${JSON.stringify({ asked: r.asked, kept: r.keptWhileAsked, ...r.replaced })}`);
  assert(r.inserted.line && JSON.stringify(r.inserted.col) === '[2,3,1,null]', `put in between with Shift ${JSON.stringify(r.inserted)}`);
  assert(r.escaped, 'Escape stops the drag');
  assert(r.clicked.r0 === 2 && r.clicked.r1 === 2 && r.clicked.c0 === 15, `a press without a drag selects ${JSON.stringify(r.clicked)}`);
  const [s1, s2] = r.names0.split('|');
  assert(r.tabLine && r.afterMove.join('|') === `${s2}|${s1}`, `sheet tab moved ${r.afterMove}`);
  assert(r.afterCopy.length === 3 && r.afterCopy[0].startsWith(s1) && r.afterCopy[0] !== s1 && r.afterCopy[1] === s2 && r.afterCopy[2] === s1, `sheet tab copied with Ctrl ${r.afterCopy}`);
  assert(r.panelLine && JSON.stringify(r.afterPanel) === JSON.stringify([r.order0[2], r.order0[0], r.order0[1]]), `sheet dragged in the panel ${JSON.stringify({ after: r.afterPanel, line: r.panelLine, n: r.panelItems })}`);
  assert(r.mainMoved.after[0] === r.mainMoved.before.at(-1) && r.mainMoved.after.length === 3, `main window tab dragged ${JSON.stringify(r.mainMoved)}`);
  assert(r.pivot.marked && r.pivot.ghost && r.pivot.cols === '0' && r.pivot.gone, `pivot field dragged ${JSON.stringify(r.pivot)}`);
  assert(r.textMark && JSON.stringify(r.text) === '["p","q",5,6]', `text dropped ${JSON.stringify({ mark: r.textMark, text: r.text })}`);
  assert(r.picture?.kind === 'image' && r.picture.alt === 'red.svg', `picture dropped ${JSON.stringify(r.picture)}`);
});

test('sheet.offlineAnswers', 'Without a connection the internet tools use the answer kept from the last time (formulas and web queries) and say so', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await sheetRun(`let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const put = async (r, c, text) => { X.select(r, c); X.beginEdit('enter', ''); X.editText(text); X.commitEdit(); await sleep(80); };
    let online = true;
    const http = async (url) => { if (!online) throw new Error('offline: ' + url); if (url.includes('example.com/kept.txt')) return 'kept answer'; throw new Error('unknown ' + url); };
    W.__MYCHARTMASTER_HTTP__ = http; window.__MYCHARTMASTER_HTTP__ = http;
    await put(1, 9, '=WEBSERVICE("https://example.com/kept.txt")');
    await until(() => X.S.cells[1]?.[9] === 'kept answer', 5000).catch(() => null);
    const first = X.S.cells[1]?.[9];
    await sleep(300);
    online = false;
    const before = X.S.offlineAnswers ?? 0;
    await X.run('refreshAll');
    await until(() => (X.S.offlineAnswers ?? 0) > before && X.S.cells[1]?.[9] === 'kept answer', 5000).catch(() => null);
    const offline = { value: X.S.cells[1]?.[9], told: (X.S.offlineAnswers ?? 0) > before, toast: [...D.querySelectorAll('.sx-toast-item')].map((x) => x.textContent).join('|') };
    // An address never fetched still has no answer.
    await put(2, 9, '=WEBSERVICE("https://example.com/never.txt")');
    await until(() => typeof X.S.cells[2]?.[9] === 'object' && X.S.cells[2]?.[9] !== null, 4000).catch(() => null);
    const never = String(X.S.cells[2]?.[9]?.code ?? X.S.cells[2]?.[9]);
    await put(1, 9, ''); await put(2, 9, '');
    delete W.__MYCHARTMASTER_HTTP__; delete window.__MYCHARTMASTER_HTTP__;
    await closeSheet();
    return { first, offline, never };`);
  assert(r.first === 'kept answer', `online ${r.first}`);
  assert(r.offline.value === 'kept answer' && r.offline.told, `offline ${JSON.stringify(r.offline)}`);
  assert(/kept|받아 둔/.test(r.offline.toast), `no notice ${r.offline.toast}`);
  assert(/CONNECT|VALUE|N\/A/.test(r.never), `never fetched ${r.never}`);
});

test('sheet.map3dTour', '3D Maps: a flat map, stacked and clustered columns, a heat map, a time slider, scenes kept in the workbook, a tour and its video', async () => {
  await closeAll();
  const r = await sheetRun(`const NL = String.fromCharCode(10);
    const csv = ['Country,Kind,Year,Sales', 'France,A,2020,4', 'France,B,2020,6', 'Japan,A,2021,5', 'Japan,B,2021,5', 'Brazil,A,2022,2'].join(NL);
    await A.actions.openBytes('geo.csv', new TextEncoder().encode(csv));
    await until(() => doc()?.table.rows.length === 5, 8000);
    let W = await openSheet(); let X = W.__mychartmasterSheet; let D = W.document;
    const setv = (sel, v) => { const e = D.querySelector('.sx-modal:not([hidden]) ' + sel); e.value = v; e.dispatchEvent(new W.Event('input', { bubbles: true })); e.dispatchEvent(new W.Event('change', { bubbles: true })); return e; };
    const act = (a) => D.querySelector('.sx-modal:not([hidden]) [data-mp3-act="' + a + '"]').click();
    await until(() => X.S.cells.length >= 6, 4000);
    X.select(1, 0);
    X.S.map3d = null;
    await X.run('map3d');
    await until(() => X.S.map3d, 4000);
    const start = { ...X.S.map3d };
    setv('[data-mp3="category"]', '1'); setv('[data-mp3="time"]', '2'); setv('[data-mp3="value"]', '3');
    setv('[data-mp3="projection"]', 'flat');
    const flat = { flat: X.S.map3d.flat, marks: X.S.map3d.marks, steps: X.S.map3d.steps };
    setv('[data-mp3="layer"]', 'stacked'); const stacked = X.S.map3d.columns;
    setv('[data-mp3="layer"]', 'clustered'); const clustered = X.S.map3d.columns;
    setv('[data-mp3="layer"]', 'heat'); const heat = X.S.map3d.heat;
    setv('[data-mp3="step"]', '1'); const one = X.S.map3d.shown; const label = D.querySelector('[data-mp3="stepLabel"]').textContent;
    D.querySelector('[data-mp3="cumulative"]').click(); const upTo = X.S.map3d.shown;
    setv('[data-mp3="step"]', '-1'); const all = X.S.map3d.shown;
    // Two scenes: the heat map on the flat map, then stacked columns on the globe, nearer.
    act('addScene');
    setv('[data-mp3="layer"]', 'stacked'); setv('[data-mp3="projection"]', 'globe'); act('zoomIn');
    act('addScene');
    await until(() => (doc().book?.map3d?.scenes?.length ?? 0) === 2, 3000).catch(() => null);
    const kept = (doc().book?.map3d?.scenes ?? []).map((x) => x.settings.layer + '/' + x.settings.projection);
    const listed = D.querySelectorAll('[data-mp3-scene]').length;
    // The tour plays both scenes.
    act('playScenes');
    await until(() => X.S.map3d.playingScene === 1, 8000).catch(() => null);
    const reached = X.S.map3d.playingScene === 1;
    await until(() => X.S.map3d.playingScene == null, 10000).catch(() => null);
    const ended = { layer: X.S.map3d.view.layer, flat: X.S.map3d.flat };
    // The tour as a video file.
    let video = null;
    W.__MYCHARTMASTER_SAVE_VIDEO__ = (blob) => { video = { size: blob.size, type: blob.type }; };
    act('video');
    await until(() => video, 20000).catch(() => null);
    W.__MYCHARTMASTER_SAVE_VIDEO__ = null;
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]').click(); await sleep(80);
    // Opened again: the first scene comes back.
    X.S.map3d = null; X.select(1, 0); await X.run('map3d'); await until(() => X.S.map3d, 4000);
    const again = { scenes: X.S.map3d.scenes, layer: X.S.map3d.view.layer, flat: X.S.map3d.flat };
    D.querySelector('.sx-modal:not([hidden]) [data-dialog="cancel"]').click(); await sleep(60);
    await closeSheet();
    return { start, flat, stacked, clustered, heat, one, label, upTo, all, kept, listed, reached, ended, video, again };`);
  assert(r.start.points === 5 && r.start.flat === false, `start ${JSON.stringify(r.start)}`);
  assert(r.flat.flat === true && r.flat.marks === 5 && r.flat.steps === 3, `flat ${JSON.stringify(r.flat)}`);
  assert(r.stacked === 5 && r.clustered === 5, `columns ${r.stacked} / ${r.clustered}`);
  assert(r.heat > 100, `heat map ${r.heat}`);
  assert(r.one === 2 && r.label === '2021' && r.upTo === 4 && r.all === 5, `time ${r.one} ${r.label} ${r.upTo} ${r.all}`);
  assert(r.kept.join() === 'heat/flat,stacked/globe' && r.listed === 2, `scenes ${r.kept.join()} (${r.listed})`);
  assert(r.reached && r.ended.layer === 'stacked' && r.ended.flat === false, `tour ${JSON.stringify(r.ended)}`);
  assert(r.video && r.video.size > 1000 && /webm/.test(r.video.type), `video ${JSON.stringify(r.video)}`);
  assert(r.again.scenes === 2 && r.again.layer === 'heat' && r.again.flat === true, `reopened ${JSON.stringify(r.again)}`);
});

test('sheet.noLimit', 'No limit on rows: a 150 001-row file is read whole, and the editor reaches and filters every row', async () => {
  await closeAll();
  const r = await sheetRun(`const lines = ['Id,Group,Value']; for (let i = 0; i < 150001; i++) lines.push(i + ',G' + (i % 1500) + ',' + (i % 97));
    await A.actions.openBytes('big.csv', new TextEncoder().encode(lines.join(String.fromCharCode(10))));
    await until(() => doc()?.table.rows.length > 0, 90000);
    const rows = doc().table.rows.length;
    const W = await openSheet(); const X = W.__mychartmasterSheet; const ed = X.el().editor;
    await until(() => X.S.cells.length === rows + 1, 90000);
    ed.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'End', code: 'End', ctrlKey: true, bubbles: true, cancelable: true })); await sleep(100);
    const end = X.S.active.r;
    await X.run('filter'); X.openFilterMenu(1, W.document.querySelector('[data-filter-col="1"]') ?? W.document.body);
    const values = W.document.querySelectorAll('.sx-filter-pop [data-fp-value]').length;
    W.document.querySelector('[data-fp="cancel"]').click();
    X.selectBox({ r0: 1, r1: rows, c0: 2, c1: 2 }); await sleep(100);
    const status = W.document.querySelector('.sx-stats')?.textContent ?? '';
    await closeSheet();
    return { rows, end, values, status };`);
  assert(r.rows === 150001, `${r.rows} rows read`);
  assert(r.end === 150001, `Ctrl+End went to row ${r.end + 1}`);
  assert(r.values === 1500, `${r.values} filter values`);
  assert(/150,?001/.test(r.status), `status ${r.status}`);
});

// ───────────────────────── picking chart elements, chart themes, panel width, dropdowns, print layout, tab rows

test('chart.pick', 'Every element of the chart can be picked and edited on its own, always with a colour', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.actions.setOption('dataLabels', true); A.actions.setOption('xTitle', 'Month'); await sleep(200);
    const click = (el) => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); };
    const out = {};
    const parts = { title: '.chart-title', subtitle: '.chart-subtitle', legend: 'g.legend .legend-box', axisTitle: '.axis-title', axis: '.tick, .cat', grid: '.grid', labels: '.data-label', background: '.chart-bg' };
    for (const [kind, sel] of Object.entries(parts)) {
      const el = q('.ch-canvas ' + sel.split(', ').join(', .ch-canvas '));
      if (!el) { out[kind] = 'missing'; continue; }
      click(el); await sleep(80);
      const part = doc().selection.part;
      out[kind] = { kind: part?.kind, section: !!q('.ins-picked'), color: !!q('.ins-picked input[type="color"]'), outlined: qa('.ch-canvas .picked').length > 0 };
    }
    // One bar: its own colour, outline and opacity; the rest of the series keeps its colour.
    click(q('.ch-canvas .mark[data-s="0"][data-r="2"]')); await sleep(80);
    const fill = q('.ins-picked [data-point-opt="fill"]');
    fill.value = '#ff0000'; fill.dispatchEvent(new Event('input', { bubbles: true })); fill.dispatchEvent(new Event('change', { bubbles: true }));
    const width = q('.ins-picked [data-point-opt="strokeWidth"]'); width.value = '3'; width.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(120);
    const bar = q('.ch-canvas .mark[data-s="0"][data-r="2"]').getAttribute('style') ?? '';
    const other = q('.ch-canvas .mark[data-s="0"][data-r="3"]').getAttribute('style') ?? '';
    const saved = JSON.parse(doc().serialize()).chart.options.pointStyles;
    // Title colour from its section.
    click(q('.ch-canvas .chart-title')); await sleep(80);
    const tc = q('.ins-picked input[type="color"][data-opt="titleColor"]'); tc.value = '#00aa00'; tc.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120);
    const titleFill = q('.ch-canvas .chart-title').getAttribute('fill');
    q('.ins-picked [data-ins-action="unpick"]').click(); await sleep(60);
    A.actions.undo(); A.actions.undo(); A.actions.undo();
    return { out, bar, other, saved, titleFill, cleared: !q('.ins-picked') && !doc().selection.part };`);
  for (const [kind, v] of Object.entries(r.out)) assert(v.kind === kind && v.section && v.color && v.outlined, `${kind}: ${JSON.stringify(v)}`);
  assert(/fill:#ff0000/.test(r.bar) && /stroke-width:3px/.test(r.bar) && !/ff0000/.test(r.other), `bar ${r.bar} / ${r.other}`);
  assert(r.saved?.['0:2']?.fill === '#ff0000', 'the bar\'s own style is not saved');
  assert(/#00aa00/i.test(r.titleFill ?? ''), `title ${r.titleFill}`);
  assert(r.cleared, 'unpick');
});

test('theme.tiles', 'Chart themes in the Style tab: light and dark grouped (same number), a click applies at once, a custom theme of your own', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('style'); await sleep(100);
    const groups = qa('.ins-theme-group').map((g) => [g.dataset.themeKind, g.querySelectorAll('.ins-theme-tile').length]);
    const label = q('.ins-row-stack > .ins-label'); const grid = q('.ins-row-stack .ins-theme-grid');
    const above = label.getBoundingClientRect().bottom <= grid.getBoundingClientRect().top + 1;
    const rows = qa('.ins-theme-group[data-theme-kind] .ins-theme-grid').map((g) => { const tops = [...g.children].map((b) => Math.round(b.getBoundingClientRect().top)); const cols = tops.filter((y) => y === tops[0]).length; return { kind: g.parentElement.dataset.themeKind, n: tops.length, cols, lastRow: tops.filter((y) => y === tops[tops.length - 1]).length }; });
    q('[data-ins-theme="ember"]').click(); await sleep(150);
    const ember = doc().chart.options.chartTheme;
    q('[data-ins-theme="custom"]').click(); await sleep(150);
    const custom = doc().chart.options.chartTheme;
    const box = q('[data-custom-theme="bg"]'); box.value = '#123456'; box.dispatchEvent(new Event('change', { bubbles: true })); await sleep(120);
    A.actions.setOption('background', 'chart'); await sleep(120);
    const paper = q('.ch-canvas .chart-bg')?.getAttribute('fill');
    const saved = JSON.parse(doc().serialize()).chart.options.customTheme?.bg;
    return { groups, rows, above, ember, custom, paper, saved };`);
  const counts = Object.fromEntries(r.groups);
  assert(counts.light >= 30 && counts.light === counts.dark && counts.custom === 1, JSON.stringify(r.groups));
  assert(r.above, 'the label is not above the themes');
  for (const g of r.rows.filter((x) => x.kind !== 'custom')) assert(g.lastRow === g.cols, `${g.kind}: ${g.n} themes leave the last row of ${g.cols} with ${g.lastRow}`);
  assert(r.ember === 'ember' && r.custom === 'custom', `${r.ember} ${r.custom}`);
  assert(/#123456/i.test(r.paper ?? '') && r.saved === '#123456', `custom paper ${r.paper} ${r.saved}`);
});

test('inspector.minWidth', 'The right panel never gets narrower than its controls: no control wraps or is cut (labels end in …)', async () => {
  await closeAll();
  const bad = [];
  for (const lang of ['ko', 'en']) {
    for (const sample of ['monthly-sales', 'revenue-profit-combo']) {
      await run(`A.actions.updateSettings({ language: '${lang}' }); return 1;`);
      await openSample(sample);
      const r = await run(`A.actions.updateSettings({ rightWidth: 150 }); await sleep(120); const out = [];
        for (const tab of ['data', 'style', 'axes', 'series', 'more']) { A.api.setInspectorTab(tab); await sleep(80);
          for (const row of qa('.ch-inspector-body .ins-row')) { const c = row.querySelector(':scope > .ins-control'); if (!c || !row.offsetParent) continue;
            if (c.scrollWidth > c.clientWidth + 1) out.push(tab + ':' + row.title);
            for (const seg of c.querySelectorAll('.segmented')) if (new Set([...seg.children].map((k) => Math.round(k.getBoundingClientRect().top))).size > 1) out.push(tab + ' wraps:' + row.title); } }
        return { out, width: q('.ch-inspector').getBoundingClientRect().width, ellipsis: getComputedStyle(q('.ins-label')).textOverflow };`);
      assert(r.width >= 330 && r.ellipsis === 'ellipsis', `${lang} width ${r.width} ${r.ellipsis}`);
      bad.push(...r.out.map((x) => `${lang} ${sample} ${x}`));
    }
  }
  await run(`A.actions.updateSettings({ language: 'en', rightWidth: 330 }); return 1;`);
  assert(!bad.length, bad.slice(0, 6).join(' | '));
});

test('dropdown.fits', 'A dropdown list always shows whole inside the window, also in a small window near its edge', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.api.setInspectorTab('style'); await sleep(100);
    const sel = qa('.ch-inspector-body select').at(-1); sel.scrollIntoView({ block: 'end' }); await sleep(80);
    sel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 })); await sleep(150);
    const list = q('.dd-list'); if (!list) return { open: false };
    const rect = list.getBoundingClientRect();
    return { open: true, inside: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth, scrolls: list.scrollHeight <= list.clientHeight + 1 || getComputedStyle(list).overflowY === 'auto' };`);
  await run(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return 1;`);
  assert(r.open, 'the dropdown did not open');
  assert(r.inside && r.scrolls, JSON.stringify(r));
});

test('print.layout', 'The print window: every setting in one column, the preview right beside it', async () => {
  await closeAll();
  await openSample('monthly-sales');
  const r = await run(`A.run('print'); await until(() => pop('print')?.querySelector('.print-preview .pp-stage, .print-preview'));
    await sleep(300); const p = pop('print');
    const cols = [...p.querySelectorAll('.print-column')].map((c) => Math.round(c.getBoundingClientRect().left));
    const options = p.querySelector('.print-options').getBoundingClientRect(); const preview = p.querySelector('.print-preview').getBoundingClientRect();
    return { sameLeft: new Set(cols).size === 1, beside: Math.abs(preview.left - options.right) <= 2, scroll: p.querySelector('.print-options').scrollHeight <= p.querySelector('.print-options').clientHeight + 1, sh: p.querySelector('.print-options').scrollHeight, ch: p.querySelector('.print-options').clientHeight };`);
  await run('await A.popups.closeAll(); return 1;');
  assert(r.sameLeft && r.beside && r.scroll, JSON.stringify(r));
});

test('chrome.tabsNav', 'Any number of chart tabs: "<" ">" at the right end of the tab row scroll it', async () => {
  await closeAll();
  const r = await run(`for (let i = 0; i < 14; i++) A.actions.openSample(A.domain.SAMPLES[i].id); await sleep(400);
    const nav = qa('#tabs [data-tabs-scroll]'); const strip = q('#tabs .tab-strip');
    const right = nav[1].getBoundingClientRect().right; const row = q('#tabs').getBoundingClientRect().right;
    const before = strip.scrollLeft; nav[0].click(); await sleep(500); const moved = strip.scrollLeft < before;
    const activeVisible = (() => { const a = q('#tabs .tab.active').getBoundingClientRect(); const s = strip.getBoundingClientRect(); return a.left >= s.left - 1 && a.right <= s.right + 1; })();
    return { count: nav.length, atRight: row - right < 12, moved, overflow: strip.scrollWidth > strip.clientWidth };`);
  assert(r.count === 2 && r.atRight && r.overflow && r.moved, JSON.stringify(r));
});

/** One case per chart command: what it must change on the open chart. */
export async function commandCases(ctx) {
  app = ctx;
  const ids = await run(`return Object.keys(A.commands).filter((id) => /^(type|chartTheme|palette|bg|legend):/.test(id));`);
  const ensure = `if (!doc()) { A.actions.openSample('monthly-sales'); await until(() => svg()); }`;
  return ids.map((id) => {
    const [kind, value] = id.split(':');
    const group = { type: 'Command · chart type', chartTheme: 'Command · chart theme', palette: 'Command · palette', bg: 'Command · background', legend: 'Command · legend' }[kind];
    return {
      group,
      name: id,
      run: async (c) => {
        app = c;
        const r = await run(`${ensure} const before = svg().outerHTML; await A.run(${JSON.stringify(id)}); await sleep(30);
          const o = doc().chart.options; const checked = A.commands[${JSON.stringify(id)}].checked?.() ?? null;
          return { type: doc().chart.type, o: { chartTheme: o.chartTheme, palette: o.palette, background: o.background, legend: o.legend }, checked, marks: marks(), changed: svg().outerHTML !== before, note: /Choose |고르세요/.test(svg().textContent) };`);
        const field = { type: r.type, chartTheme: r.o.chartTheme, palette: r.o.palette, bg: r.o.background, legend: r.o.legend }[kind];
        assert(field === value, `${id}: the chart has ${field}`);
        assert(r.checked !== false, `${id}: not ticked in its menu`);
        assert(r.marks > 0 || r.note, `${id}: no marks and no note`);
      },
    };
  });
}

/**
 * One case per sample: open it, then choose every chart type in the right panel's type list (Data tab) as a user
 * does, one after another on the same chart. Each type must draw marks and no "choose a column" note.
 */
export async function panelTypeCases(ctx) {
  app = ctx;
  const samples = await run(`return A.domain.SAMPLES.map((s) => s.id);`);
  return samples.map((id) => ({
    group: 'Right panel · chart type',
    name: `${id}: every type from the panel's list draws`,
    run: async (c) => {
      app = c;
      const r = await run(`for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true });
        A.actions.openSample(${JSON.stringify(id)}); await until(() => svg()); A.api.setInspectorTab('data'); await until(() => q('select[data-type]'));
        const types = [...q('select[data-type]').options].map((o) => o.value); const bad = [];
        for (const type of types) {
          const sel = q('select[data-type]'); sel.value = type; sel.dispatchEvent(new Event('change', { bubbles: true }));
          await until(() => doc().chart.type === type && svg(), 4000).catch(() => null);
          const text = svg()?.textContent ?? '';
          if (doc().chart.type !== type) bad.push(type + ': not chosen');
          else if (!marks()) bad.push(type + ': blank');
          else if (/Choose |고르세요|No positive values|양수 값이 없습니다|No numbers|숫자가 없습니다|No data yet|데이터가 없습니다/.test(text)) bad.push(type + ': note');
        }
        await A.actions.closeDoc(doc(), { force: true });
        return { n: types.length, bad };`);
      assert(r.n === CHART_COUNT, `${r.n} types in the panel's list`);
      assert(!r.bad.length, `${r.bad.length} types show nothing: ${r.bad.slice(0, 10).join(', ')}`);
    },
  }));
}

// ───────────────────────── the spreadsheet sheet in the main window's data panel

test('grid.sheetPanel', 'The data panel is the spreadsheet sheet; it edits the chart, pops out into its own window and comes back', async () => {
  await closeAll();
  await run(`A.actions.updateSettings({ gridStyle: 'sheet', dataMain: false, workbook: false, paneLayout: 'grid-bottom', showBottomPanel: true }); return 1;`);
  await openSample('monthly-sales');
  try {
    const r = await run(`const f = await until(() => q('.ch-sheet-body:not([hidden]) .ch-sheet-frame'));
      const W = f.contentWindow; const D = W.document;
      const X = await until(() => W.__mychartmasterSheet?.S.docId === doc().id && W.__mychartmasterSheet);
      const out = {};
      out.ui = { simpleHidden: q('.ch-grid-body').hidden, menus: D.querySelectorAll('[data-menu]').length, formula: !!D.querySelector('.sx-formula'), namebox: D.querySelector('.sx-namebox').value,
        tabsHidden: getComputedStyle(D.querySelector('.sx-tabs')).display === 'none', detachButton: !!D.querySelector('.sx-dock[data-cmd="detach"]'), noDock: !D.querySelector('[data-cmd="dock"]'),
        names: X.S.cells[0].join(',') === doc().table.columns.map((c) => c.name).join(','), rows: X.S.cells.length - 1 === doc().table.rows.length, styleButton: !!q('.pane-grid .pane-grid-style[data-command="gridStyle:simple"]') };
      // Every toolbar button is inside the panel (the toolbar wraps instead of cutting buttons off).
      const bar = D.querySelector('.sx-toolbar').getBoundingClientRect();
      out.whole = [...D.querySelectorAll('.sx-toolbar [data-cmd]')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= bar.right + 1 && r.width > 0; });
      // Typing in the sheet changes the chart's data at once.
      const before = marks(); X.select(1, 1); X.beginEdit('enter', ''); X.editText('321'); X.commitEdit(); await until(() => doc().table.rows[0][1] === 321);
      out.edited = doc().dirty && marks() === before;
      // The selection reaches the main window (its row commands act on it), and back.
      X.selectBox({ r0: 3, r1: 4, c0: 1, c1: 2 }, { r: 3, c: 1 }); await until(() => A.view().grid.active.row === 2);
      const g = A.view().grid.selection(); out.selection = [g.r0, g.r1, g.c0, g.c1].join(',');
      const n = doc().table.rows.length; await A.run('addRow'); await until(() => X.S.cells.length - 1 === n + 1); out.addRow = X.S.active.r === 5;
      // Undo from the sheet is the chart's undo.
      await X.run('undo'); await until(() => doc().table.rows.length === n); out.undo = X.S.cells.length - 1 === n;
      // Keys: Ctrl+S is the main window's (saves the chart); Ctrl+; puts today's date; Ctrl+Space selects the column; Ctrl+Enter fills the selection.
      const ed = X.el().editor; const kd = (k, code, extra = {}) => ed.dispatchEvent(new W.KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...extra }));
      const saves = window.__downloads.length; kd('s', 'KeyS', { ctrlKey: true }); await until(() => window.__downloads.length > saves); out.ctrlS = window.__downloads.at(-1).name.endsWith('.mychart');
      X.select(20, 1); kd(';', 'Semicolon', { ctrlKey: true }); await sleep(80); out.date = /^\\d{4}-\\d{2}-\\d{2}$/.test(String(X.S.cells[20]?.[1]));
      X.select(3, 2); kd(' ', 'Space', { ctrlKey: true }); out.column = X.sel().c0 === 2 && X.sel().r0 === 0;
      X.selectBox({ r0: 22, r1: 24, c0: 1, c1: 1 }, { r: 22, c: 1 }); X.beginEdit('enter', ''); X.editText('9'); kd('Enter', 'Enter', { ctrlKey: true }); await sleep(80);
      out.fillSel = [22, 23, 24].every((r) => X.S.cells[r]?.[1] === 9);
      // Pop out into its own window: the panel says so; closing the window brings the sheet back on its selection.
      X.select(5, 2); await sleep(80);
      await X.run('detach'); await until(() => A.sheetLink.open);
      out.detached = !q('.ch-detached').hidden && q('.ch-sheet-body').hidden && !!q('.pane-grid .pane-detach[data-command="attachData"]');
      // A frame of the page when popups are frames (popups.inline); otherwise the recorded window.open address in a frame here.
      let wf = q('.web-sheet iframe');
      if (!wf) { const url = window.__opened.filter((u) => u.includes('viewer=sheet')).at(-1); q('#sheet-frame')?.remove(); wf = document.createElement('iframe'); wf.id = 'sheet-frame'; wf.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:860px;z-index:9999;border:0'; wf.src = url; document.body.append(wf); }
      const win = await until(() => wf.contentWindow?.__mychartmasterSheet?.S.docId === doc().id && wf.contentWindow.__mychartmasterSheet);
      out.windowSelection = win.S.active.r === 5 && win.S.active.c === 2;
      win.select(7, 3); await sleep(60); await win.run('dock'); await until(() => !A.sheetLink.open);
      q('#sheet-frame')?.remove();
      await until(() => X.S.active.r === 7 && X.S.active.c === 3, 4000).catch(() => null);
      out.back = !q('.ch-sheet-body').hidden && q('.ch-detached').hidden && X.S.active.r === 7 && X.S.active.c === 3;
      // The pane's button switches to the simple table and back.
      q('.pane-grid .pane-grid-style').click(); await sleep(200);
      out.simple = A.state.settings.gridStyle === 'simple' && !q('.ch-grid-body').hidden && !q('.ch-sheet-frame');
      q('.pane-grid .pane-grid-style').click(); await until(() => q('.ch-sheet-frame')?.contentWindow?.__mychartmasterSheet?.S.docId === doc().id);
      out.sheetAgain = A.state.settings.gridStyle === 'sheet';
      // Beside the chart (narrow): the toolbar wraps, no button is cut off.
      A.actions.updateSettings({ paneLayout: 'grid-right' }); await sleep(400);
      const D2 = q('.ch-sheet-frame').contentDocument; const bar2 = D2.querySelector('.sx-toolbar').getBoundingClientRect();
      out.narrowWhole = [...D2.querySelectorAll('.sx-toolbar [data-cmd]')].every((b) => { const r = b.getBoundingClientRect(); return r.right <= bar2.right + 1 && r.width > 0; });
      A.actions.updateSettings({ paneLayout: 'grid-bottom' });
      return out;`);
    for (const [k, v] of Object.entries(r.ui)) assert(v === true || (k === 'menus' ? v === 11 : k === 'namebox' ? v === 'A2' : v), `ui.${k} = ${v}`);
    assert(r.whole, 'toolbar buttons cut off in the panel');
    assert(r.edited, 'typing in the sheet did not change the chart');
    assert(r.selection === '2,3,1,2', `selection in the main window ${r.selection}`);
    assert(r.addRow && r.undo, `add row ${r.addRow}, undo ${r.undo}`);
    assert(r.ctrlS, 'Ctrl+S in the sheet did not save the chart');
    assert(r.date && r.column && r.fillSel, `keys: date ${r.date}, Ctrl+Space ${r.column}, Ctrl+Enter ${r.fillSel}`);
    assert(r.detached && r.windowSelection, `detach ${r.detached}, selection in the window ${r.windowSelection}`);
    assert(r.back, 'docking did not bring the sheet back on the window\'s selection');
    assert(r.simple && r.sheetAgain, `style switch simple ${r.simple}, sheet ${r.sheetAgain}`);
    assert(r.narrowWhole, 'toolbar cut off beside the chart');
  } finally {
    await run(`A.actions.updateSettings({ gridStyle: 'simple', paneLayout: 'grid-bottom' }); return 1;`);
  }
});

test('layout.dataMain', 'Data in the main area and the chart in the panel: the sheet is not reloaded, fold and splitter size the chart, grid-right puts it beside, the chart returns while the data is in its own window', async () => {
  await closeAll();
  await run(`A.actions.updateSettings({ gridStyle: 'sheet', dataMain: true, paneLayout: 'grid-bottom', showBottomPanel: true, bottomHeight: 300 }); return 1;`);
  await openSample('monthly-sales');
  try {
    const r = await run(`const f = await until(() => q('.ch-sheet-body:not([hidden]) .ch-sheet-frame'));
      const W = f.contentWindow; await until(() => W.__mychartmasterSheet?.S.docId === doc().id);
      const root = q('.ch-view'); const rect = (s) => q(s).getBoundingClientRect();
      const out = {};
      await until(() => q('.ch-canvas svg'));
      out.mainClass = root.classList.contains('data-main');
      out.order = rect('.pane-grid').bottom <= rect('.ch-stage-wrap').top + 6 && rect('.pane-grid').height > rect('.ch-stage-wrap').height;
      out.chartHeight = Math.round(rect('.ch-stage-wrap').height);
      out.head = !!q('.ch-stage-bar .ch-chart-head') && !!q('.ch-stage-bar .pane-swap') && !!q('.ch-stage-bar [data-fold="bottom"]');
      out.gridFoldHidden = q('.pane-grid > .pane-head > .pane-fold').offsetParent === null;
      out.drawn = rect('.ch-canvas svg').width > 50;
      out.label = A.t(A.commands.bottomPanel.label) === 'Chart panel';
      // Fold (Ctrl+J): only the chart's bar stays and the data takes the room.
      const dataH = rect('.pane-grid').height;
      await A.run('bottomPanel'); await sleep(150);
      out.folded = root.classList.contains('fold-chart') && !root.classList.contains('fold-bottom') && getComputedStyle(q('.ch-stage')).display === 'none' && rect('.pane-grid').height > dataH + 100 && !!q('.ch-stage-bar [data-fold="bottom"]').offsetParent;
      await A.run('bottomPanel'); await sleep(150);
      // Splitter: dragging it up makes the chart taller.
      const sp = q('.grid-split').getBoundingClientRect(); const y = sp.top + 2;
      q('.grid-split').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: sp.left + 50, clientY: y }));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: sp.left + 50, clientY: y - 60 })); window.dispatchEvent(new PointerEvent('pointerup', {}));
      await sleep(100); out.split = A.state.settings.bottomHeight === 360 && Math.abs(rect('.ch-stage-wrap').height - 360) < 3;
      // Beside: the chart is to the right of the data.
      A.actions.updateSettings({ paneLayout: 'grid-right' }); await sleep(250);
      out.right = rect('.ch-stage-wrap').left >= rect('.pane-grid').right - 6 && Math.abs(rect('.ch-stage-wrap').width - A.state.settings.gridWidth) < 3 && A.t(A.commands['layout:grid-right'].label) === 'Chart on the right';
      A.actions.updateSettings({ paneLayout: 'grid-bottom' }); await sleep(200);
      // Swap back: the chart is in the middle again, the same sheet (not reloaded).
      q('.ch-stage-bar .pane-swap').click(); await sleep(250);
      out.swapped = !root.classList.contains('data-main') && A.state.settings.dataMain === false && rect('.ch-stage-wrap').bottom <= rect('.pane-grid').top + 6 && !q('.ch-stage-bar .ch-chart-head');
      q('.pane-grid .pane-swap').click(); await sleep(250);
      out.sameFrame = q('.ch-sheet-frame') === f && f.contentWindow === W && root.classList.contains('data-main');
      // While the data has its own window the chart takes the middle; docking puts the data back.
      await A.run('detachData'); await until(() => A.sheetLink.open); await sleep(150);
      out.detachedChartMain = !root.classList.contains('data-main') && rect('.ch-stage-wrap').bottom <= rect('.pane-grid').top + 6;
      A.actions.closeSheetWindow(); await until(() => !A.sheetLink.open); await sleep(150);
      out.backMain = root.classList.contains('data-main');
      return out;`);
    for (const [k, v] of Object.entries(r)) if (k !== 'chartHeight') assert(v === true, `${k} = ${v} ${JSON.stringify(r)}`);
    assert(Math.abs(r.chartHeight - 300) < 3, `chart panel height ${r.chartHeight}`);
  } finally {
    await run(`A.actions.updateSettings({ gridStyle: 'simple', dataMain: false, workbook: false, paneLayout: 'grid-bottom', showBottomPanel: true }); return 1;`);
  }
});

test('chart.window', 'The chart in its own window: types, properties and commands work there, both windows show the same chart, and it docks back', async () => {
  await closeAll();
  await run(`A.actions.updateSettings({ gridStyle: 'simple', dataMain: false, workbook: false, paneLayout: 'grid-bottom', showLeftPanel: true, showRightPanel: true }); return 1;`);
  await openSample('monthly-sales');
  try {
    const r = await run(`const out = {};
      const openedBefore = window.__opened.length;
      q('.ch-stage-bar [data-command="detachChart"]').click();
      // A frame of the page when popups are frames (popups.inline — set by the harness, gone after a case reloaded the
      // page); otherwise the recorded window.open address in a frame here.
      await until(() => q('.web-chart iframe') || window.__opened.slice(openedBefore).some((u) => u.includes('viewer=chart')));
      let f = q('.web-chart iframe');
      if (!f) { const url = window.__opened.filter((u) => u.includes('viewer=chart')).at(-1); q('#chart-frame')?.remove(); f = document.createElement('iframe'); f.id = 'chart-frame'; f.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:860px;z-index:9999;border:0'; f.src = url; document.body.append(f); }
      const C = await until(() => f.contentWindow.__mychartmasterChart?.W.doc?.id === doc().id && f.contentWindow.__mychartmasterChart, 10000);
      const D = f.contentDocument;
      out.mainHidden = A.chartLink.open && q('.ch-view').classList.contains('chart-detached') && getComputedStyle(q('.ch-stage-wrap')).display === 'none' && q('.pane-grid').getBoundingClientRect().height > 300;
      await until(() => D.querySelectorAll('.ch-canvas svg .mark').length > 10);
      out.drawn = true;
      out.panels = D.querySelectorAll('[data-chart-type]').length >= 100 && D.querySelector('.ch-inspector-body').children.length > 0 && !!D.querySelector('.cw-bar [data-command="exportChart"]');
      // A chart type chosen in the window is the chart's type (the main window's document), and the window redraws.
      D.querySelector('.ch-types [data-chart-type="line"]').click(); await until(() => doc().chart.type === 'line');
      await until(() => C.W.doc.chart.type === 'line' && D.querySelector('.ch-types [data-chart-type="line"].active')); out.type = true;
      // A command from the window's toolbar: data labels.
      const labels = Boolean(doc().chart.options.dataLabels);
      D.querySelector('.cw-bar [data-command="toggleLabels"]').click(); await until(() => Boolean(doc().chart.options.dataLabels) !== labels); out.labels = true;
      // A property typed in the window's panel: the title.
      A.api.setInspectorTab('style'); await until(() => D.querySelector('[data-chart="title"]'));
      const title = D.querySelector('[data-chart="title"]'); title.value = 'From the window'; title.dispatchEvent(new f.contentWindow.Event('input', { bubbles: true })); title.dispatchEvent(new f.contentWindow.Event('change', { bubbles: true }));
      await until(() => doc().chart.title === 'From the window'); await until(() => D.querySelector('.ch-canvas .chart-title')?.textContent === 'From the window'); out.title = true;
      // Ctrl+Z in the window undoes in the chart (one history).
      D.body.dispatchEvent(new f.contentWindow.KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true })); await until(() => doc().chart.title !== 'From the window'); out.undo = true;
      // A change made in the main window shows in the window.
      A.actions.setChartType('pie'); await until(() => C.W.doc.chart.type === 'pie' && D.querySelector('.ch-canvas svg')); out.follows = true;
      // Another tab in the main window: the window shows that chart.
      await A.actions.openSample('regional-bars'); await until(() => C.W.doc?.id === doc().id && C.W.doc.name === doc().name); out.tab = true;
      // Dock: the chart is back in the main window.
      D.querySelector('.cw-dock').click(); await until(() => !A.chartLink.open);
      q('#chart-frame')?.remove(); await until(() => !q('.web-chart')); out.docked = !q('.ch-view').classList.contains('chart-detached') && getComputedStyle(q('.ch-stage-wrap')).display !== 'none' && !!q('.ch-canvas svg');
      return out;`);
    for (const [k, v] of Object.entries(r)) assert(v === true, `${k} = ${v} ${JSON.stringify(r)}`);
  } finally {
    await run(`A.actions.closeChartWindow(); q('.web-chart')?.remove(); q('#chart-frame')?.remove(); return 1;`);
  }
});

test('chartwin.data-and-menu', 'The chart window has the data editor in its bottom panel (edits reach the chart both ways) and the program right-click menus (chart parts, print)', async () => {
  await closeAll();
  await run(`A.actions.updateSettings({ workbook: true, gridStyle: 'simple', dataMain: false }); return 1;`);
  await openSample('monthly-sales');
  try {
    const r = await run(`const out = {};
      // A frame of the page when popups are frames; after a case reloaded the page, the recorded window.open address.
      const openedBefore = window.__opened.length;
      A.run('detachChart');
      await until(() => q('.web-chart iframe') || window.__opened.slice(openedBefore).some((u) => u.includes('viewer=chart')));
      let f = q('.web-chart iframe');
      if (!f) { const url = window.__opened.filter((u) => u.includes('viewer=chart')).at(-1); q('#chart-frame')?.remove(); f = document.createElement('iframe'); f.id = 'chart-frame'; f.style.cssText = 'position:fixed;left:0;top:0;width:1400px;height:860px;z-index:9999;border:0'; f.src = url; document.body.append(f); }
      const C = await until(() => f.contentWindow?.__mychartmasterChart?.W.doc && f.contentWindow);
      const CD = C.document;
      // The bottom panel: the sheet page in a frame of the chart window, on the active chart's data.
      const frame = await until(() => CD.querySelector('.cw-data:not([hidden]) .cw-data-frame'));
      const X = await until(() => frame.contentWindow?.__mychartmasterSheet?.S.docId === doc().id && frame.contentWindow.__mychartmasterSheet, 10000);
      out.panel = CD.querySelector('.cw-split') && !CD.querySelector('.cw-split').hidden && frame.getBoundingClientRect().height >= 130;
      // A plain data editor (formula bar and cells: no menu bar, toolbar or side panels), under the chart between the side panels.
      const FD = frame.contentDocument; const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none';
      out.simple = FD.querySelector('.sx').classList.contains('simple') && !vis(FD.querySelector('.sx-menubar')) && !vis(FD.querySelector('.sx-toolbar')) && !vis(FD.querySelector('.sx-panel-left')) && !vis(FD.querySelector('.sx-panel-right')) && vis(FD.querySelector('.sx-gridwrap'));
      const dr = CD.querySelector('.cw-data').getBoundingClientRect();
      out.between = !!CD.querySelector('.ch-center > .cw-data') && dr.left >= CD.querySelector('.pane-left').getBoundingClientRect().right - 2 && dr.right <= CD.querySelector('.pane-right').getBoundingClientRect().left + 2;
      // Fold buttons say what they do; the left panel is never narrower than the right one may be.
      out.tips = CD.querySelector('[data-cw-fold]').title === A.t('tip.foldPanel', { name: A.t('chartwin.dataPanel') }) && CD.querySelector('.pane-left [data-fold="left"]').title === A.t('tip.foldPanel', { name: A.t('action.leftPanel') }) && CD.querySelector('.cw-bar [data-fold="right"]').title === A.t('tip.hidePanel', { name: A.t('action.rightPanel') });
      out.leftMin = CD.querySelector('.pane-left').getBoundingClientRect().width >= 259;
      // An edit in the chart window's sheet reaches the chart, the main window's sheet shows it (sheet row 2 = data row 1).
      const M0 = () => q('.ch-sheet-frame').contentWindow.__mychartmasterSheet;
      X.select(2, 1); X.beginEdit('enter', ''); X.editText('777'); X.commitEdit();
      out.edit = await until(() => doc().table.rows[1][1] === 777 && String(M0().display(2, 1)) === '777', 5000).then(() => true).catch(() => doc().table.rows[1][1]);
      // … and one made in the main window's sheet reaches the chart window's.
      const M = await until(() => q('.ch-sheet-frame')?.contentWindow?.__mychartmasterSheet);
      M.select(3, 1); M.beginEdit('enter', ''); M.editText('555'); M.commitEdit();
      out.back = await until(() => X.S.table?.rows?.[1]?.[1] === 555 || String(X.display?.(3, 1) ?? '') === '555', 5000).then(() => true).catch(() => [X.S.table?.rows?.[1]?.[1], X.display?.(3, 1)]);
      // The panel folds and unfolds with the button on its head (the head stays), and with the bar's toggle.
      const body = () => CD.querySelector('.cw-data-body');
      CD.querySelector('[data-cw-fold]').click(); await sleep(100);
      out.fold = body().hidden && !CD.querySelector('.cw-data').hidden && CD.querySelector('.cw-data-head').getBoundingClientRect().height > 0 && CD.querySelector('[data-cw-fold]').getAttribute('aria-expanded') === 'false' && CD.querySelector('.cw-split').hidden;
      CD.querySelector('[data-cw-fold]').click(); await sleep(100);
      out.unfold = !body().hidden && frame.isConnected && frame.getBoundingClientRect().height >= 100;
      CD.querySelector('.cw-bar [data-fold="bottom"]').click(); await sleep(100);
      out.barFold = body().hidden;
      CD.querySelector('.cw-bar [data-fold="bottom"]').click(); await sleep(100);
      out.barUnfold = !body().hidden;
      // Right-click on the chart in the chart window: the chart's menu (its part's commands, copy, export, print).
      const menuText = async () => { const m = await until(() => q('.web-popup iframe')?.contentDocument?.querySelector('[data-id], button, [role=menuitem]') && q('.web-popup iframe').contentDocument); return m.body.innerText; };
      const mark = CD.querySelector('.ch-canvas svg .mark');
      const b = mark.getBoundingClientRect();
      mark.dispatchEvent(new C.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.x + 2, clientY: b.y + 2 }));
      const text = await menuText();
      out.menu = text.includes(A.t('action.print').replace('…', '')) && text.includes(A.t('context.hideSeries'));
      await A.popups.closeAll(); for (const el of qa('.web-popup, .web-popup-shield')) el.remove(); A.popups.frames.clear();
      // The properties panel too: the chart's menu, not the browser's.
      const insp = CD.querySelector('.ch-inspector .pane-head');
      const e = new C.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
      insp.dispatchEvent(e);
      out.inspector = e.defaultPrevented && (await menuText()).includes(A.t('action.print').replace('…', ''));
      await A.popups.closeAll(); for (const el of qa('.web-popup, .web-popup-shield')) el.remove(); A.popups.frames.clear();
      // With no chart open the window keeps its panels and bars; the middle offers new chart, open, import and close.
      for (const d of [...A.state.docs]) await A.actions.closeDoc(d, { force: true });
      await until(() => !C.__mychartmasterChart.W.doc && !CD.querySelector('.cw-empty').hidden, 5000);
      const vis2 = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none';
      out.empty = vis2(CD.querySelector('.ch-types')) && vis2(CD.querySelector('.ch-inspector')) && vis2(CD.querySelector('.cw-data')) && ['newChart', 'open', 'importData', 'attachChart'].every((id) => CD.querySelector('.cw-empty [data-command="' + id + '"]'));
      CD.querySelector('.cw-empty [data-command="newChart"]').click();
      out.emptyNew = await until(() => A.state.docs.length === 1 && C.__mychartmasterChart.W.doc && CD.querySelector('.cw-empty').hidden, 5000).then(() => true).catch(() => false);
      return out;`);
    for (const [k, v] of Object.entries(r)) assert(v === true, `${k}: ${JSON.stringify(v)}`);
  } finally {
    await run(`A.actions.closeChartWindow(); q('.web-chart')?.remove(); q('#chart-frame')?.remove(); A.actions.updateSettings({ workbook: false }); return 1;`);
    await closeAll();
  }
});

test('workbook.layout', 'The main window is the data editor: only the sheet with its workbook and cell panels; charts open in the chart window', async () => {
  await closeAll();
  await run(`A.actions.updateSettings({ workbook: true, gridStyle: 'simple', dataMain: false, sheetLeftPanel: true, sheetRightPanel: true, sheetLeftWidth: 240, sheetRightWidth: 300 }); return 1;`);
  await openSample('monthly-sales');
  try {
    const r = await run(`const out = {};
      const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none';
      const f = await until(() => q('.ch-sheet-body:not([hidden]) .ch-sheet-frame'));
      const W = f.contentWindow; const D = W.document;
      const X = await until(() => W.__mychartmasterSheet?.S.docId === doc().id && W.__mychartmasterSheet, 10000);
      // Only the sheet in the main window: no gallery, chart stage, inspector or data panel head.
      const view = q('.ch-view');
      out.workbook = view.classList.contains('workbook') && !shown(q('.ch-gallery')) && !shown(q('.ch-inspector')) && !shown(q('.pane-grid > .pane-head'));
      // The chart panel lies at the bottom, between the sheet's left and right panels.
      await until(() => D.querySelector('.sx-panel-left') && Math.abs(q('.ch-stage-wrap').getBoundingClientRect().left - f.getBoundingClientRect().left - D.querySelector('.sx-panel-left').getBoundingClientRect().right) <= 3, 5000).catch(() => null);
      out.chartPanel = shown(q('.ch-stage-wrap')) && Math.abs(q('.ch-stage-wrap').getBoundingClientRect().left - f.getBoundingClientRect().left - D.querySelector('.sx-panel-left').getBoundingClientRect().right) <= 3;
      out.fills = f.getBoundingClientRect().width >= view.getBoundingClientRect().width - 2 && f.getBoundingClientRect().height >= view.getBoundingClientRect().height - 40;
      // The main menus and toolbar are about data; the chart is the chart window's.
      // One menu bar and one toolbar: the program's and the sheet's commands (sx:…) together; the sheet's own bars are hidden.
      await until(() => q('#toolbar [data-command="sx:bold"]'), 8000).catch(() => null);
      const menus = A.menus.menusNow();
      // Page Layout and Developer are there too, and the menu bar shows every menu whole.
      out.moreMenus = menus.pageLayout?.includes('sx:pageSetup') && menus.pageLayout.includes('sx:marginsWide') && menus.developer?.includes('sx:macros') && menus.data.includes('sx:solver') && menus.review.includes('sx:trackChanges') && menus.insert.includes('sx:insertSlicer') || JSON.stringify({ p: menus.pageLayout?.length, d: menus.developer?.length });
      await until(() => q('.menubar-item[data-menu="developer"]'), 5000).catch(() => null);
      out.menubar = [...document.querySelectorAll('.menubar-item')].map((b) => b.getBoundingClientRect()).every((b) => b.width > 0 && b.right <= document.documentElement.scrollWidth + 1) && !!q('.menubar-item[data-menu="pageLayout"]') && !!q('.menubar-item[data-menu="developer"]');
      out.menus = ['file', 'edit', 'view', 'insert', 'pageLayout', 'format', 'formulas', 'data', 'review', 'developer', 'chart', 'help'].every((k) => Array.isArray(menus[k])) && !q('#toolbar [data-command="prevType"]') && !q('#toolbar [data-command="cycleLegend"]') && !!q('#toolbar [data-command="detachChart"]') && !!q('#toolbar [data-command="sx:bold"]') && D.querySelector('.sx').classList.contains('unified') && !shown(D.querySelector('.sx-menubar')) && !shown(D.querySelector('.sx-toolbar'));
      // The colour and number-format controls are drawn by the toolbar itself (they are not commands).
      const drawn = ['sx:textColor', 'sx:fillColor', 'sx:numberFormat'];
      const unknown = Object.values(menus).flat().concat(A.menus.WORKBOOK_TOOLBAR.flat()).filter((x) => typeof x === 'string' && x !== '-' && !drawn.includes(x) && !A.commands[x]);
      out.known = unknown.length === 0 || unknown.join(',');
      // The panels beside the cells.
      const left = await until(() => D.querySelector('.sx-panel-left .sx-pitem[data-psheet]') && D.querySelector('.sx-panel-left'));
      const right = D.querySelector('.sx-panel-right');
      out.panels = shown(left) && shown(right) && Math.abs(left.getBoundingClientRect().width - 240) <= 2 && Math.abs(right.getBoundingClientRect().width - 300) <= 2;
      out.sheetsList = D.querySelectorAll('[data-psheet]').length === doc().pages.length && D.querySelector('[data-psheet].on')?.dataset.psheet === String(doc().activePage);
      // Function library: categories and search; a click starts the formula.
      const cats = D.querySelector('[data-pfn-cat]'); cats.value = 'financial'; cats.dispatchEvent(new W.Event('change', { bubbles: true }));
      await until(() => D.querySelector('[data-pfn="PMT"]')); out.category = !D.querySelector('[data-pfn="SUM"]');
      // Every function is one line: its name and description side by side (cut with … when narrow).
      cats.value = 'all'; cats.dispatchEvent(new W.Event('change', { bubbles: true })); await until(() => D.querySelector('[data-pfn="SUM"]'));
      const items = [...D.querySelectorAll('.sx-pfn [data-pfn]')].slice(0, 40);
      out.fnOneLine = items.length > 20 && items.every((b) => { const name = b.querySelector('b').getBoundingClientRect(); const desc = b.querySelector('small').getBoundingClientRect(); return b.getBoundingClientRect().height <= 30 && Math.abs(name.top + name.height / 2 - (desc.top + desc.height / 2)) <= 3 && desc.left >= name.right - 1 && b.scrollWidth <= b.clientWidth + 1; }) || items.slice(0, 3).map((b) => Math.round(b.getBoundingClientRect().height)).join();
      // Candidates after each typed letter, best first; the search box stays the same box (typing, IME) and keeps focus.
      const query = D.querySelector('[data-pfn-query]'); query.focus();
      const steps = [];
      for (const typed of ['x', 'xl', 'xlo']) { query.value = typed; query.dispatchEvent(new W.Event('input', { bubbles: true })); await sleep(20); steps.push([...D.querySelectorAll('.sx-pfn [data-pfn]')].map((e) => e.dataset.pfn)); }
      out.fnLive = steps[0].length > steps[2].length && steps[0][0].startsWith('X') && steps[1].every((n, k) => k === 0 || !n.startsWith('XL') || steps[1][k - 1].startsWith('XL')) && steps[2][0] === 'XLOOKUP' && D.querySelector('[data-pfn-query]') === query && D.activeElement === query || JSON.stringify(steps.map((s) => s.slice(0, 3)));
      cats.value = 'financial'; cats.dispatchEvent(new W.Event('change', { bubbles: true }));
      query.value = 'npv'; query.dispatchEvent(new W.Event('input', { bubbles: true }));
      await until(() => [...D.querySelectorAll('[data-pfn]')].map((e) => e.dataset.pfn).sort().join() === 'NPV,XNPV'); X.select(20, 1); D.querySelector('[data-pfn="NPV"]').click(); await sleep(60);
      out.fnInsert = X.S.editing?.text === '=NPV('; X.cancelEdit();
      // Right panel: the cell's address follows the selection; its controls format the cell.
      X.select(2, 1); await sleep(60); out.address = D.querySelector('.sx-panel-right .sx-ptitle code').textContent === 'B3';
      D.querySelector('.sx-panel-right [data-cmd="bold"]').click(); await until(() => X.S.sheet.formats?.['2,1']?.b === true); out.bold = true;
      const fs = D.querySelector('.sx-panel-right [data-stepper="fs"] .stepper-value'); fs.value = '18'; fs.dispatchEvent(new W.Event('change', { bubbles: true }));
      await until(() => X.S.sheet.formats?.['2,1']?.fs === 18); out.fontSize = true;
      const note = D.querySelector('[data-pnote]'); note.focus(); note.value = 'panel note'; note.blur(); await until(() => X.S.sheet.notes?.['2,1'] === 'panel note'); out.note = true;
      D.querySelector('.sx-panel-left [data-psec-toggle="left:objects"]').click(); await until(() => D.querySelector('[data-pobj]'));
      X.select(0, 0); D.querySelector('[data-pobj]').click(); out.objectGo = X.S.active.r === 2 && X.S.active.c === 1;
      // Panel toggles of the main window act on the sheet's panels.
      await A.run('leftPanel'); await until(() => !shown(D.querySelector('.sx-panel-left'))); out.leftToggle = A.state.settings.sheetLeftPanel === false && A.state.settings.showLeftPanel !== false;
      await A.run('leftPanel'); await until(() => shown(D.querySelector('.sx-panel-left')));
      await A.run('rightPanel'); await until(() => !shown(D.querySelector('.sx-panel-right'))); await A.run('rightPanel'); await until(() => shown(D.querySelector('.sx-panel-right'))); out.rightToggle = true;
      // F11 in the sheet: the selection is the chart's range, shown in the chart window.
      const W2 = (await until(() => q('.ch-sheet-frame').contentWindow.__mychartmasterSheet?.S.docId && q('.ch-sheet-frame').contentWindow)); const X2 = W2.__mychartmasterSheet;
      const openedBefore = window.__opened.length;
      X2.selectBox({ r0: 1, r1: 4, c0: 0, c1: 1 }); await X2.run('makeChart');
      // The chart shows in the bottom panel (between the sheet's panels); the chart window opens only when asked for.
      await until(() => doc().chart.dataRange?.r1 === 3, 5000).catch(() => null);
      out.chartWindow = A.state.docs.length === 1 && doc().chart.dataRange?.r0 === 0 && doc().chart.dataRange?.r1 === 3 && shown(q('.ch-stage-wrap')) && window.__opened.length === openedBefore;
      return out;`);
    for (const [k, v] of Object.entries(r)) assert(v === true, `${k} = ${v} ${JSON.stringify(r)}`);
  } finally {
    await run(`A.actions.closeChartWindow(); q('.web-chart')?.remove(); q('#chart-frame')?.remove(); A.actions.updateSettings({ workbook: false, gridStyle: 'simple', dataMain: false }); return 1;`);
  }
});

test('workbook.menusFit', 'Data layout menus: long menus are named submenus, every menu and submenu fits the window, nothing is lost, menu names always show', async () => {
  try {
    const r = await run(`A.actions.updateSettings({ gridStyle: 'sheet', dataMain: true, workbook: true }); A.actions.openSample('monthly-sales');
      await until(() => q('#toolbar [data-command="sx:bold"]'), 10000);
      const out = { tall: [], lost: [], names: null, bold: null, sample: null };
      const flat = A.menus.menusNow();
      // Opens a group row's panel; waits for that row's own panel (not the one another row left open).
      const right = async (row) => { const sel = '.popup-menu[data-level="' + (Number(row.closest('.popup-menu').dataset.level) + 1) + '"]'; const prev = row.ownerDocument.querySelector(sel);
        row.focus(); row.dispatchEvent(new row.ownerDocument.defaultView.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        return until(() => { const p = row.ownerDocument.querySelector(sel); return p && p !== prev && row.classList.contains('open') && p; }, 3000); };
      for (const name of qa('#menubar [data-menu]').map((b) => b.dataset.menu)) {
        A.actions.openMenubarMenu(name);
        const D = await until(() => pop('menu')?.querySelector('.popup-menu .menu-item') && pop('menu'));
        const top = D.querySelector('.popup-menu[data-level="0"]');
        if (top.offsetHeight > innerHeight - 40) out.tall.push(name + ' ' + top.offsetHeight);
        const seen = new Set([...top.querySelectorAll('.menu-item[data-id]')].map((b) => b.dataset.id));
        for (const row of [...top.querySelectorAll('.menu-item.has-sub')]) {
          // A group whose commands are all unavailable is greyed out and does not open: its items are still in it.
          if (row.disabled) { for (const id of A.menus.SUBMENUS[row.dataset.id.slice(8)]?.items ?? []) seen.add(id); continue; }
          const panel = await right(row).catch(() => null);
          if (!panel) { out.tall.push(name + ': no submenu ' + row.textContent.trim()); continue; }
          if (panel.offsetHeight > innerHeight - 40) out.tall.push(name + ' › ' + row.textContent.trim() + ' ' + panel.offsetHeight);
          for (const b of panel.querySelectorAll('.menu-item[data-id]')) seen.add(b.dataset.id);
        }
        // Every command of the flat list is still in the menu (at the top or in a group); not-yet-known ones are skipped as before.
        for (const id of flat[name]) if (typeof id === 'string' && id !== '-' && A.commands[id] && !seen.has(id)) out.lost.push(name + ': ' + id);
        await A.popups.closeAll();
      }
      // Format › Font › Bold runs from the submenu.
      const before = Boolean(A.commands['sx:bold'].checked?.());
      A.actions.openMenubarMenu('format');
      const F = await until(() => pop('menu')?.querySelector('.menu-item.has-sub') && pop('menu'));
      const font = [...F.querySelectorAll('.popup-menu[data-level="0"] .menu-item.has-sub')].find((b) => b.dataset.id === 'submenu:fmtFont');
      const panel = font && await right(font);
      panel?.querySelector('.menu-item[data-id="sx:bold"]')?.click();
      out.bold = await until(() => Boolean(A.commands['sx:bold'].checked?.()) !== before, 5000).then(() => true).catch(() => 'bold did not change (' + Boolean(font) + ')');
      if (out.bold === true) { A.run('sx:bold'); await until(() => Boolean(A.commands['sx:bold'].checked?.()) === before, 5000).catch(() => null); }
      await A.popups.closeAll();
      // File › sample charts › a subject › a sample opens it.
      const docs = A.state.docs.length;
      A.actions.openMenubarMenu('file');
      const M = await until(() => pop('menu')?.querySelector('.menu-item[data-id="submenu:sampleList"]') && pop('menu'));
      const subjects = await right(M.querySelector('.menu-item[data-id="submenu:sampleList"]'));
      const first = subjects.querySelector('.menu-item.has-sub');
      const samples = first && await right(first);
      const pick = samples?.querySelector('.menu-item[data-id^="custom:sample:"]');
      pick?.click();
      out.sample = await until(() => A.state.docs.length > docs, 8000).then(() => true).catch(() => 'no sample opened (' + Boolean(first) + ',' + Boolean(pick) + ')');
      await A.popups.closeAll();
      // Menu names show even at the window's minimum width (never icons only).
      out.names = qa('#menubar .menubar-item').every((b) => b.querySelector('.icon')?.getBoundingClientRect().width > 0 && b.querySelector(':scope > span')?.getBoundingClientRect().width > 0) || qa('#menubar .menubar-item').filter((b) => !(b.querySelector(':scope > span')?.getBoundingClientRect().width > 0)).map((b) => b.dataset.menu).join(',');
      return out;`, 240000);
    assert(!r.tall.length, `menus taller than the window: ${r.tall.join('; ')}`);
    assert(!r.lost.length, `commands missing from the grouped menus: ${r.lost.slice(0, 8).join('; ')}`);
    assert(r.bold === true, `Format › Font › Bold: ${r.bold}`);
    assert(r.sample === true, `File › sample charts: ${r.sample}`);
    assert(r.names === true, `menu names hidden: ${r.names}`);
  } finally {
    await run(`await A.popups.closeAll(); A.actions.updateSettings({ workbook: false, gridStyle: 'simple', dataMain: false }); return 1;`);
  }
});

// ───────────────────────── export

const GROUP_NAMES = { workbook: 'Workbook layout', panel: 'Right panel', start: 'Start page', chrome: 'Window', popups: 'Popups', chart: 'Charts', grid: 'Data grid', data: 'Data', inspector: 'Inspector', import: 'Input files', export: 'Output', print: 'Printing', files: 'Files', look: 'Look', help: 'Help', menus: 'Menus', theme: 'Chart themes', sheets: 'Sheets', clipboard: 'Clipboard' };
const passedIds = new Set();
const ranIds = new Set();
const wrap = (item) => ({
  group: GROUP_NAMES[item.id.split('.')[0]] ?? item.id.split('.')[0],
  name: `${item.id} — ${item.name}`,
  run: async (ctx) => {
    app = ctx;
    ranIds.add(item.id);
    try {
      await item.fn();
      passedIds.add(item.id);
    } catch (error) {
      await ctx.screenshot(item.id);
      throw error;
    } finally {
      await run(`await A.popups.closeAll(); for (const el of qa('.web-popup, .web-popup-shield')) el.remove(); A.popups.frames.clear(); return 1;`).catch(() => {});
    }
  },
});

/** Every feature must be proven by at least one passing case (features proven elsewhere are marked `by`). */
const featuresCase = {
  group: 'Coverage',
  name: 'every feature of features.mjs has passing cases',
  run: async () => {
    if (process.env.MYCHARTMASTER_E2E_ONLY) return { skipped: 'MYCHARTMASTER_E2E_ONLY runs a part of the cases' };
    const ids = new Set(CASES.map((x) => x.id));
    const mine = FEATURES.filter((f) => !f.by);
    const uncovered = mine.filter((f) => !f.cases.some((id) => ids.has(id)));
    const unproven = mine.filter((f) => f.cases.some((id) => ids.has(id)) && !f.cases.every((id) => passedIds.has(id) || !ids.has(id)));
    if (uncovered.length || unproven.length) throw new Error([...uncovered.map((f) => `no case: ${f.name}`), ...unproven.map((f) => `failing: ${f.name}`)].join('\n'));
    return undefined;
  },
};

export const cases = [...CASES.map(wrap), featuresCase];
