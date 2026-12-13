// Desktop end-to-end cases against the real MyMDShare app (see harness.mjs). The cases share the app and run
// in order. Vaults, settings and data live in the run's own temporary folders (MYMDSHARE_VAULT_ROOT,
// MYMDSHARE_CONFIG_DIR, MYMDSHARE_DATA_DIR, its own WebView2 profile): the user's files are never touched.
// Popups are their own OS windows here (app.popup(kind)).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listTargets, Page, sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';
import { PANEL_CHECK } from './panel-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const TITLE = `MyMDShare v${VERSION}`;
const W = (app, expression) => app.main.eval(`(async () => { const w = window.__mymdshare; const a = w.actions; const s = w.state.session; const ws = w.workspace(); return ${expression}; })()`);
const resize = (app, width, height) => app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } }).then(() => 1)`);
const mainWindow = async (app) => (await app.windowInfo()).find((w) => w.owner === 0 && w.visible && w.title === TITLE);
const closePopups = async (app) => { await app.main.eval(`window.__mymdshare.popups.closeAll().then(() => 1)`).catch(() => {}); await sleep(250); };
const settled = (app) => app.main.waitFor(`!window.__mymdshare.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000 }).catch(() => {});
const noError = async (app, where) => {
  assert.equal(await app.hasPopup('error'), false, `${where}: no error window`);
  assert.deepEqual(app.main.errors.splice(0), [], `${where}: no page errors`);
};
const GUIDE = '기능 둘러보기';
const guidePath = (app) => path.join(app.vaults, GUIDE);

/** The Korean guide sample vault (written into the run's vault folder) with its start note open. */
async function guide(app) {
  await closePopups(app);
  if (!(await W(app, `s?.name === ${JSON.stringify(GUIDE)}`))) { await W(app, `a.openSampleVault('guide').then(() => 1)`); await sleep(1000); }
  await W(app, `(a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true }), a.openFile('시작하기.md').then(() => 1))`);
  await settled(app);
  await sleep(300);
}

export const cases = [
  { group: 'Window', name: 'one visible main window with the program name and version', async run(app) {
    await app.main.waitFor(`document.title === ${JSON.stringify(TITLE)}`, { timeout: 5000 });
    const win = await mainWindow(app);
    assert.ok(win, 'the main window is shown');
  } },
  { group: 'Window', name: 'the window cannot be made narrower than its toolbar', async run(app) {
    await closePopups(app);
    await resize(app, 500, 400);
    await sleep(600);
    const info = await app.main.eval(`({ width: innerWidth, min: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-width')) || 0, cut: [...document.querySelectorAll('#toolbar button')].filter((b) => b.getClientRects().length && b.getBoundingClientRect().right > innerWidth + 0.5).length })`);
    assert.ok(info.width >= info.min - 1, JSON.stringify(info));
    assert.equal(info.cut, 0, 'no toolbar button cut off');
    await resize(app, 1500, 950);
    await sleep(400);
  } },
  { group: 'Vault', name: 'the guide sample is written into the vault folder on disk and opened', async run(app) {
    await guide(app);
    for (const file of ['시작하기.md', '링크와 백링크.md', '서식 모음.md', '캔버스 예제.canvas', path.join('Templates', '회의록.md')]) assert.ok(fs.existsSync(path.join(guidePath(app), file)), file);
    assert.equal(await W(app, `w.api.activePath()`), '시작하기.md');
    await noError(app, 'sample');
  } },
  { group: 'Vault', name: 'what is typed is saved to the note file', async run(app) {
    await guide(app);
    const p = await W(app, `a.newNote({ name: 'e2e desktop' })`);
    await W(app, `(w.api.activeView().setText('# E2E\\n\\nsaved to disk [[시작하기]]\\n- [ ] desktop task\\n'), 1)`);
    const file = path.join(guidePath(app), p);
    const end = Date.now() + 8000;
    while (Date.now() < end && !(fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('saved to disk'))) await sleep(200);
    assert.match(fs.readFileSync(file, 'utf8'), /saved to disk \[\[시작하기\]\]/);
  } },
  { group: 'Vault', name: 'a file changed outside the app shows in the app', async run(app) {
    const file = path.join(guidePath(app), 'e2e outside.md');
    fs.writeFileSync(file, '# Outside\n\n- [ ] outside task\n');
    await app.main.waitFor(`window.__mymdshare.state.session.exists('e2e outside.md')`, { timeout: 8000, message: 'the watcher reports the new file' });
  } },
  { group: 'Bottom panel', name: 'ticking a task in the bottom panel writes the note file', async run(app) {
    await guide(app);
    await W(app, `(a.updateSettings({ showDoneTasks: false }), a.showBottom('tasks'), 1)`);
    await sleep(400);
    const row = await app.main.eval(`(() => { const b = [...document.querySelectorAll('#bottom-panel [data-task-toggle]')].find((x) => JSON.parse(x.dataset.taskToggle)[0] === 'e2e outside.md'); return b ? b.dataset.taskToggle : null; })()`);
    assert.ok(row, 'the outside task is listed');
    await app.main.click(`#bottom-panel [data-task-toggle='${row.replace(/'/g, "\\'")}']`);
    const file = path.join(guidePath(app), 'e2e outside.md');
    const end = Date.now() + 8000;
    while (Date.now() < end && !/\[x\]/.test(fs.readFileSync(file, 'utf8'))) await sleep(200);
    assert.match(fs.readFileSync(file, 'utf8'), /- \[x\] outside task/);
  } },
  { group: 'Panels', name: 'title-bar toggles: left, bottom and right panels hide and show', async run(app) {
    await guide(app);
    const ids = await app.main.eval(`[...document.querySelectorAll('.title-panel-toggles [data-command]')].map((b) => b.dataset.command)`);
    assert.deepEqual(ids, ['leftPanel', 'bottomPanel', 'rightPanel']);
    await app.main.click('.title-panel-toggles [data-command="bottomPanel"]');
    await sleep(200);
    assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('#bottom-panel')).display`), 'none');
    await app.main.click('.title-panel-toggles [data-command="bottomPanel"]');
    await sleep(200);
    assert.notEqual(await app.main.eval(`getComputedStyle(document.querySelector('#bottom-panel')).display`), 'none');
  } },
  { group: 'Panels', name: 'left, right and bottom panels line up (headers, titles, insets, icons, buttons)', async run(app) {
    await guide(app);
    const found = [];
    for (const [l, r, b] of [['files', 'backlinks', 'tasks'], ['search', 'outline', 'unresolved'], ['tags', 'properties', 'log']]) {
      await W(app, `(a.showLeft('${l}'), a.showRight('${r}'), a.showBottom('${b}'), 1)`);
      if (l === 'search') await W(app, `(a.showSearch('링크'), 1)`);
      await sleep(600);
      for (const p of await app.main.eval(PANEL_CHECK)) found.push(`[${l}+${r}+${b}] ${p}`);
    }
    assert.deepEqual(found, []);
  } },
  { group: 'Popups', name: 'settings, about, hotkeys, switcher, palette: OS windows, aligned, nothing cut off', async run(app) {
    await guide(app);
    const found = [];
    for (const [kind, command] of [['settings', 'settings'], ['about', 'about'], ['hotkeys', 'hotkeys'], ['switcher', 'quickSwitcher'], ['palette', 'commandPalette']]) {
      await closePopups(app);
      await W(app, `(w.run(${JSON.stringify(command)}), 1)`);
      let page;
      try { page = await app.popup(kind, 10000); } catch { found.push(`${kind}: no window`); continue; }
      await sleep(400);
      for (const p of await page.eval(ALIGN_CHECK)) found.push(`[${kind}] ${p}`);
      for (const p of await page.eval(CLIP_CHECK)) found.push(`[${kind} clipped] ${p}`);
      page.close();
    }
    await closePopups(app);
    assert.deepEqual(found, []);
  } },
  { group: 'Help', name: 'the user guide window prints through the print window', async run(app) {
    await closePopups(app);
    await W(app, `(a.openDocWindow('guide'), 1)`);
    // The document window is the page that has the viewer (popup windows and the main window do not).
    const end = Date.now() + 20000;
    let doc = null;
    while (Date.now() < end && !doc) {
      for (const t of await listTargets(app.port)) {
        if (t.type !== 'page' || t.title === TITLE || String(t.title).startsWith('popup-')) continue;
        const page = await new Page(t).open().catch(() => null);
        if (page && (await page.eval(`Boolean(window.__mymdshareViewer)`).catch(() => false))) { doc = page; break; }
        page?.close();
      }
      if (!doc) await sleep(400);
    }
    assert.ok(doc, 'the guide window opens');
    await sleep(800);
    await doc.eval(`(window.__mymdshareViewer.printDoc(), 1)`);
    const print = await app.popup('print', 15000);
    assert.ok(await print.eval(`Boolean(document.querySelector('.popup'))`));
    await sleep(600);
    // The print window is owned by the guide window and sits above it; the main window stays behind both.
    const wins = (await app.windowInfo()).filter((w) => w.visible && w.right - w.left > 50);
    const main = wins.findIndex((w) => w.title === TITLE);
    const printWin = wins.findIndex((w) => w.owner && w.owner !== wins[main]?.handle && wins.some((o) => o.handle === w.owner && o.title !== TITLE));
    assert.ok(main >= 0 && printWin >= 0, JSON.stringify(wins.map((w) => [w.title, w.owner, w.handle])));
    const guideWin = wins.findIndex((w) => w.handle === wins[printWin].owner);
    assert.ok(printWin < guideWin && guideWin < main, `z-order print ${printWin} < guide ${guideWin} < main ${main}`);
    print.close();
    doc.close();
    await closePopups(app);
    await noError(app, 'guide print');
  } },
  { group: 'Data', name: 'chart windows: each chart is an OS window of its own, as many as wanted; print and close', async run(app) {
    await guide(app);
    await closePopups(app);
    const data = { labelName: '과일', labels: ['사과', '배', '귤', '포도'], series: [{ name: '1분기', values: [120, 80, 30, 60] }, { name: '2분기', values: [100, 95, 40, 70] }] };
    await W(app, `a.openChartWindow({ title: 'e2e chart A', data: ${JSON.stringify(data)} }).then(() => 1)`);
    await W(app, `a.openChartWindow({ title: 'e2e chart B', type: 'line', data: ${JSON.stringify(data)} }).then(() => 1)`);
    /** The chart windows' pages (their document title is their label, chart-<id>), drawn. */
    const charts = async (count) => {
      const end = Date.now() + 20000;
      while (Date.now() < end) {
        const pages = [];
        for (const t of await listTargets(app.port)) {
          if (t.type !== 'page' || !String(t.title).startsWith('chart-')) continue;
          const page = await new Page(t).open().catch(() => null);
          if (page && (await page.eval(`Boolean(document.querySelector('.cw-svg svg .c-mark'))`).catch(() => false))) pages.push(page); else page?.close();
        }
        if (pages.length >= count) return pages;
        for (const p of pages) p.close();
        await sleep(400);
      }
      return [];
    };
    let pages = await charts(2);
    assert.equal(pages.length, 2, 'two chart pages');
    const info = await Promise.all(pages.map((p) => p.eval(`({ title: window.__mymdshareChart.chart.title, type: window.__mymdshareChart.chart.type, marks: document.querySelectorAll('.c-mark').length })`)));
    assert.deepEqual(info.map((i) => i.title).sort(), ['e2e chart A', 'e2e chart B']);
    assert.ok(info.every((i) => i.marks === 8), JSON.stringify(info));
    const windows = (await app.windowInfo()).filter((w) => /^e2e chart [AB] - /.test(w.title));
    assert.equal(windows.length, 2, 'two OS windows');
    assert.ok(windows.every((w) => w.visible && w.owner === 0), 'visible, not owned by the main window');
    assert.notEqual(windows[0].handle, windows[1].handle);
    // Another window from a chart window.
    const a = pages[info.findIndex((i) => i.title === 'e2e chart A')];
    await a.eval(`(document.querySelector('[data-chart-act="new"]').click(), 1)`);
    for (const p of pages) p.close();
    pages = await charts(3);
    assert.equal(pages.length, 3, 'a third chart window');
    // Print: the main window's print window.
    await pages[0].eval(`(document.querySelector('[data-chart-act="print"]').click(), 1)`);
    const print = await app.popup('print', 15000);
    await print.waitFor(`document.documentElement.innerHTML.includes('e2e chart') || [...document.querySelectorAll('iframe')].some((f) => { try { return f.contentDocument?.body?.innerHTML.includes('사과'); } catch { return false; } })`, { timeout: 8000, message: 'the chart in the print window' });
    print.close();
    await closePopups(app);
    // Closed one by one.
    for (const p of pages) await p.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|destroy', { label: window.__TAURI_INTERNALS__.metadata.currentWindow.label }).then(() => 1)`).catch(() => {});
    for (const p of pages) p.close();
    await sleep(800);
    assert.equal((await app.windowInfo()).filter((w) => / - 차트$| - Chart$/.test(w.title)).length, 0, 'all chart windows gone');
    await noError(app, 'chart windows');
  } },
  { group: 'Data', name: 'recovery copies are kept in the data folder, not in the vault', async run(app) {
    await guide(app);
    await W(app, `a.openFile('e2e desktop.md').then(() => 1)`);
    await W(app, `(w.api.activeView().setText('# E2E\\n\\nsecond version\\n'), 1)`);
    const end = Date.now() + 10000;
    const found = () => { try { return fs.readdirSync(app.data, { recursive: true }).some((f) => /recovery/i.test(String(f))); } catch { return false; } };
    while (Date.now() < end && !found()) await sleep(300);
    assert.ok(found(), 'recovery folder in the data folder');
    assert.ok(!fs.existsSync(path.join(guidePath(app), 'recovery')), 'nothing written into the vault');
  } },
  { group: 'Restart', name: 'after a restart the vault, the note and the bottom panel height come back', async run(app) {
    await guide(app);
    // With the start page on, the start page comes first (the vault is a click away): turn it off to reopen the vault.
    await W(app, `(a.updateSettings({ bottomHeight: 240, bottomPane: 'unresolved', showStartPage: false }), 1)`);
    await sleep(800);
    await app.quit();
    await app.launch();
    await app.main.waitFor(`window.__mymdshare.state.session?.name === ${JSON.stringify(GUIDE)}`, { timeout: 20000, message: 'the vault reopens' });
    const info = await W(app, `({ h: w.state.settings.bottomHeight, pane: w.state.settings.bottomPane, box: Math.round(document.querySelector('#bottom-panel').getBoundingClientRect().height) })`);
    assert.deepEqual([info.h, info.pane], [240, 'unresolved']);
    await noError(app, 'restart');
  } },
];
