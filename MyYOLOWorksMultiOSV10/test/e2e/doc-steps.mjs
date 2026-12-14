// The screens of the user's guide and the tutorial (doc/images/<ko|en>/NN-<id>.png), made in the real
// desktop app (its own profile, data and packages folders: nothing of the user's is shown or touched).
// `cargo xtask tutorial docs` saves them; the "tutorial" test category runs the same steps and fails on
// any error, so the documents never describe a screen that no longer works.
//
// Each step drives the app and returns what to capture: 'main' (the main window) or a popup page.
import { Page, sleep, waitTarget } from './cdp.mjs';

const W = (app, expression) => app.main.eval(`(() => { const w = window.__myyoloworks; const a = w.actions; return ${expression}; })()`);
const settled = (app) => app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000 }).catch(() => {});
const closePopups = async (app) => { await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`).catch(() => {}); await sleep(450); };
const view = async (app, id) => { await W(app, `(a.showView('${id}'), 1)`); await app.main.waitFor(`window.__myyoloworks.state.settings.view === '${id}' && !window.__myyoloworks.state.showStart`, { timeout: 8000 }); await settled(app); await sleep(500); };
const DEMO_TASK = { detect: 'detect', segment: 'segment', pose: 'pose', classify: 'classify', obb: 'obb' };

async function demo(app, id) {
  await closePopups(app);
  await W(app, `(a.showStartPage(true), 1)`);
  await settled(app);
  await app.main.click(`.start-card [data-start="demo"][data-value="${id}"]`);
  await app.main.waitFor(`(() => { const w = window.__myyoloworks; const r = w.views().image?.output?.result; return r?.task === '${DEMO_TASK[id]}' && !w.state.busy && !w.state.showStart; })()`, { timeout: 90000, message: `the ${id} demo` });
  await settled(app);
  await sleep(700);
  return 'main';
}

/** Closes the user's guide window if it is open (it keeps its language otherwise). */
async function closeGuide(app) {
  await app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'doc-guide' }).then(() => 1, () => 1)`).catch(() => {});
  await sleep(500);
}

/** The user's guide window, opened from the Help menu's command, once its page is shown. */
async function guideWindow(app) {
  await W(app, `(w.commands.userGuide.run(), 1)`);
  const page = await new Page(await waitTarget(app.port, (x) => x.title === 'doc-guide', 20000)).open();
  await page.waitFor(`Boolean(window.__myyoloworksViewer && document.querySelector('.viewer-frame')?.contentDocument?.querySelector('main h2'))`, { timeout: 20000, message: 'the guide is shown' });
  return page;
}

async function settings(app, tab, ready = 'true') {
  await closePopups(app);
  await W(app, `(a.openSettings('${tab}'), 1)`);
  const popup = await app.popup('settings');
  await popup.waitFor(`Boolean(document.querySelector('.tab.active[data-value="${tab}"]')) && (${ready})`, { timeout: 10000 });
  await sleep(500);
  return popup;
}

export const STEPS = [
  { id: 'start', async run(app) {
    await closePopups(app);
    await W(app, `(a.showStartPage(true), document.querySelector('.start-scroll').scrollTop = 0, 1)`);
    await settled(app);
    await sleep(1200);
    return 'main';
  } },
  { id: 'welcome', async run(app) {
    await closePopups(app);
    await W(app, `(w.popups.open('welcome', {}), 1)`);
    const popup = await app.popup('welcome');
    await sleep(500);
    return popup;
  } },
  { id: 'detect', run: (app) => demo(app, 'detect') },
  { id: 'results', async run(app) {
    // The result list on the right and the log at the bottom, with one object picked.
    await W(app, `(a.updateSettings({ showRightPanel: true, showBottomPanel: true }), 1)`);
    await app.main.eval(`(document.querySelector('#right-panel .result-row')?.click(), 1)`);
    await sleep(500);
    return 'main';
  } },
  { id: 'segment', run: (app) => demo(app, 'segment') },
  { id: 'pose', run: (app) => demo(app, 'pose') },
  { id: 'classify', run: (app) => demo(app, 'classify') },
  { id: 'obb', run: (app) => demo(app, 'obb') },
  { id: 'model', async run(app) { await demo(app, 'detect'); await view(app, 'model'); return 'main'; } },
  { id: 'models-menu', async run(app) {
    await closePopups(app);
    await W(app, `(w.commands.modelMenu.run(), 1)`);
    const menu = await app.popup('menu');
    await menu.waitFor(`document.querySelectorAll('.menu-item').length > 3`, { timeout: 5000 });
    await sleep(300);
    return menu;
  } },
  { id: 'video', async run(app) { await closePopups(app); await view(app, 'video'); return 'main'; } },
  { id: 'batch', async run(app) {
    await view(app, 'batch');
    await app.main.eval(`(document.querySelector('#view-host [data-act="clear"]')?.click(), 1)`);
    await app.main.click('#view-host [data-act="addSamples"]');
    await sleep(400);
    await app.main.click('#toolbar [data-command="run"]');
    await app.main.waitFor(`document.querySelectorAll('#view-host .batch-item.done').length >= 3`, { timeout: 120000 });
    await sleep(600);
    return 'main';
  } },
  { id: 'dataset', async run(app) {
    await view(app, 'dataset');
    await app.main.eval(`(() => { const s = document.querySelector('#view-host [data-setting="datasetPick"]'); s.value = 'coco8'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await app.main.waitFor(`/coco8/.test(document.querySelector('#view-host').textContent) && document.querySelectorAll('#view-host canvas, #view-host img').length > 0`, { timeout: 30000 });
    await sleep(1000);
    return 'main';
  } },
  { id: 'validate', async run(app) {
    await demo(app, 'detect');
    await view(app, 'validate');
    await app.main.click('#toolbar [data-command="run"]');
    await app.main.waitFor(`!document.querySelector('#toolbar [data-command="stop"]:not([disabled])') && document.querySelectorAll('#view-host .metric-card').length > 0`, { timeout: 180000 });
    await sleep(800);
    return 'main';
  } },
  { id: 'benchmark', async run(app) {
    await view(app, 'benchmark');
    await app.main.click('#toolbar [data-command="run"]');
    await app.main.waitFor(`!document.querySelector('#toolbar [data-command="stop"]:not([disabled])') && Boolean(document.querySelector('#view-host .data-table tbody tr'))`, { timeout: 240000 });
    await sleep(800);
    return 'main';
  } },
  { id: 'compare', async run(app) {
    await view(app, 'compare');
    await app.main.click('#toolbar [data-command="run"]');
    await app.main.waitFor(`!window.__myyoloworks.state.busy && document.querySelectorAll('#view-host .compare-stage canvas').length >= 2`, { timeout: 120000 });
    await sleep(1500);
    return 'main';
  } },
  { id: 'train', async run(app) { await view(app, 'train'); return 'main'; } },
  { id: 'export', async run(app) { await view(app, 'export'); return 'main'; } },
  { id: 'packages', run: (app) => settings(app, 'packages', `document.querySelectorAll('.env-row').length >= 3`) },
  { id: 'models', run: (app) => settings(app, 'models', `document.querySelectorAll('.model-row').length > 2`) },
  { id: 'datasets', run: (app) => settings(app, 'datasets', `document.querySelectorAll('.model-row').length > 2`) },
  { id: 'inference', run: (app) => settings(app, 'inference') },
  { id: 'appearance', run: (app) => settings(app, 'appearance') },
  { id: 'print', async run(app) {
    await demo(app, 'detect');
    await W(app, `(w.commands.print.run(), 1)`);
    const popup = await app.popup('print');
    await popup.waitFor(`Boolean(document.querySelector('.preview-stage svg image'))`, { timeout: 10000 });
    await sleep(600);
    return popup;
  } },
  { id: 'guide', async run(app) {
    await closePopups(app);
    await closeGuide(app);
    const page = await guideWindow(app);
    await sleep(1200);
    return page;
  } },
  { id: 'guide-print', async run(app) {
    await closePopups(app);
    const guide = await guideWindow(app);
    // Pictures load before the print window measures where the sheets break.
    await guide.eval(`(document.querySelector('[data-viewer="print"]').click(), 1)`);
    guide.close();
    const popup = await app.popup('print', 20000);
    await popup.waitFor(`document.querySelectorAll('.print-sheet .print-page-html').length > 3 && document.querySelectorAll('.preview-stage .print-page-html').length === 1`, { timeout: 60000, message: 'the guide laid out on sheets' });
    await popup.eval(`(async () => { const s = document.querySelector('.preview-stage .sheet-content').shadowRoot; await Promise.all([...s.querySelectorAll('img')].map((i) => i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; }))); return 1; })()`);
    await sleep(800);
    return popup;
  } },
];

/** Gets the app ready for a run of the steps in one language: the window size the pictures use. */
export async function prepare(app, language, width = 1440, height = 900) {
  await closePopups(app);
  await closeGuide(app);
  await W(app, `(a.updateSettings({ language: '${language}', theme: 'light', showLeftPanel: true, showRightPanel: true, showBottomPanel: true, showStatusBar: true, showWelcome: false }), 1)`);
  await app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } }).then(() => 1)`);
  await app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|center', { label: 'main' }).then(() => 1, () => 1)`);
  await sleep(800);
}

export { closePopups };
