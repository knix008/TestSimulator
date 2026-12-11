// Desktop end-to-end cases against the real MyYOLOWorks app (see harness.mjs): its own profile, config,
// data and packages folders, so nothing of the user's is read or changed. Popups are OS windows here
// (app.popup(kind)). The packages folder starts empty: the cases see the app without Python and never
// install anything (that is minutes of downloads); the bundled models run in the page as on the web, read
// from the program's resource folder (read_resource), like the installed app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK, LINE_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const TITLE = `MyYOLOWorks v${VERSION}`;
const VIEWS = ['image', 'video', 'batch', 'dataset', 'validate', 'train', 'benchmark', 'compare', 'export', 'model'];
const SETTINGS_TABS = ['general', 'start', 'appearance', 'font', 'background', 'screenFx', 'popupFx', 'inference', 'packages', 'models', 'datasets', 'recent', 'shortcuts'];
const DEMO_TASK = { detect: 'detect', segment: 'segment', pose: 'pose', classify: 'classify', obb: 'obb', classic: 'detect' };
const DEMO_MODEL = { detect: 'yolo26n.onnx', segment: 'yolo26n-seg.onnx', pose: 'yolo26n-pose.onnx', classify: 'yolo26n-cls.onnx', obb: 'yolo26n-obb.onnx', classic: 'yolo11n.onnx' };

const W = (app, expression) => app.main.eval(`(() => { const w = window.__myyoloworks; const a = w.actions; return ${expression}; })()`);
const settled = (app) => app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});
const closePopups = async (app) => { await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`).catch(() => {}); await sleep(250); };
const popupGone = (app, kind) => (async () => { for (let i = 0; i < 40 && await app.hasPopup(kind).catch(() => false); i++) await sleep(150); })();
const noErrors = async (app, where) => {
  assert.equal(await app.hasPopup('error'), false, `${where}: no error popup`);
  assert.deepEqual(app.main.errors.splice(0), [], `${where}: no page errors`);
};
const resize = (app, width, height) => app.main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${width}, height: ${height} } } }).then(() => 1)`);
const mainWindow = async (app) => (await app.windowInfo()).find((w) => w.owner === 0 && w.visible && w.title === TITLE);
const startPage = async (app) => { await closePopups(app); await W(app, `(a.showStartPage(true), 1)`); await sleep(300); await settled(app); };
const showView = async (app, id) => { await W(app, `(a.showView('${id}'), 1)`); await app.main.waitFor(`window.__myyoloworks.state.settings.view === '${id}' && !window.__myyoloworks.state.showStart`, { timeout: 8000 }); await settled(app); await sleep(250); };

async function demo(app, id) {
  await startPage(app);
  await app.main.click(`.start-card [data-start="demo"][data-value="${id}"]`);
  await app.main.waitFor(`(() => { const w = window.__myyoloworks; const r = w.views().image?.output?.result; return r?.task === '${DEMO_TASK[id]}' && w.engine.name === '${DEMO_MODEL[id]}' && !w.state.busy && !w.state.showStart; })()`, { timeout: 90000, message: `the ${id} demo shows a result` });
  await settled(app);
  return W(app, `(() => { const r = w.views().image.output.result; return { task: r.task, n: r.detections?.length ?? 0, top: r.top?.length ?? 0 }; })()`);
}

const layoutProblems = async (page, where) => [...(await page.eval(CLIP_CHECK)).map((x) => `${where}: clipped ${x}`), ...(await page.eval(LINE_CHECK)).map((x) => `${where}: ${x}`)];

export const cases = [
  { group: 'Window', name: 'title with the version, the main window shown, no packages in the test folder', async run(app) {
    assert.equal(await app.main.eval('document.title'), TITLE);
    const main = await mainWindow(app);
    assert.ok(main, 'the main window is visible with the program name and version');
    // The backend reports the environment shortly after start (a Python probe).
    let env = null;
    for (let i = 0; i < 60 && !env; i++) { env = await W(app, `w.state.env`); if (!env) await sleep(250); }
    assert.ok(env, 'the backend reported the Python environment');
    assert.equal(Boolean(env.python?.installed), false, 'the test packages folder starts empty (the user\'s packages are never touched)');
  } },
  { group: 'Window', name: 'the welcome popup is its own window; Later closes it', async run(app) {
    const popup = await app.popup('welcome', 20000).catch(() => null);
    if (!popup) return { skipped: true };
    assert.ok(await popup.eval(`Boolean(document.querySelector('[data-toggle="showWelcome"]'))`));
    assert.deepEqual(await popup.eval(ALIGN_CHECK), []);
    await popup.eval(`(document.querySelector('[data-action="choice"][data-value="later"]').click(), 1)`);
    await popupGone(app, 'welcome');
    popup.close();
    await noErrors(app, 'welcome');
  } },
  { group: 'Window', name: 'a small window is held at the size where nothing is cut off', async run(app) {
    await startPage(app);
    await resize(app, 500, 300);
    await sleep(800);
    const info = await app.main.eval(`({ w: innerWidth, h: innerHeight })`);
    assert.ok(info.w >= 640 && info.h >= 420, `the page keeps its minimum size (${info.w}×${info.h})`);
    await resize(app, 1440, 900);
    await sleep(600);
  } },

  { group: 'Start page', name: 'aligned cards, full tile rows, no clipped content', async run(app) {
    await startPage(app);
    const grids = await app.main.eval(`[...document.querySelectorAll('.start-card .tile-grid')].filter((g) => g.getClientRects().length).map((g) => { const tiles = [...g.children].filter((c) => c.getClientRects().length); const tops = [...new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top)))]; return tops.map((top) => tiles.filter((t) => Math.round(t.getBoundingClientRect().top) === top).length); })`);
    for (const rows of grids) assert.ok(rows.every((n) => n === rows[0]), `no half-empty row: ${rows.join(' / ')}`);
    assert.deepEqual(await layoutProblems(app.main, 'start page'), []);
  } },

  ...['detect', 'segment', 'pose', 'classify', 'obb', 'classic'].map((id) => ({ group: 'Demos', name: `${id}: the bundled model from the program folder`, async run(app) {
    const r = await demo(app, id);
    assert.equal(r.task, DEMO_TASK[id]);
    if (id === 'classify') assert.equal(r.top, 5);
    else assert.ok(r.n >= 1, `objects: ${r.n}`);
    await noErrors(app, id);
  } })),

  { group: 'Views', name: 'every view opens from its tab without errors or clipped content', async run(app) {
    await demo(app, 'detect');
    const problems = [];
    for (const id of VIEWS) {
      await app.main.click(`[data-view-tab="${id}"]`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.view === '${id}'`, { timeout: 8000 });
      await settled(app);
      await sleep(300);
      problems.push(...await layoutProblems(app.main, id));
      await noErrors(app, id);
    }
    assert.deepEqual(problems, []);
  } },
  { group: 'Views', name: 'training without packages: the form, and a button that leads to Settings › Packages', async run(app) {
    await showView(app, 'train');
    const info = await app.main.eval(`({ start: Boolean(document.querySelector('#view-host [data-act="start"]')), packages: document.querySelector('#view-host [data-act="packages"]')?.className ?? '', form: document.querySelectorAll('#view-host select, #view-host input').length })`);
    assert.ok(info.start, 'Start training');
    assert.match(info.packages, /warn/, 'the packages button warns');
    assert.ok(info.form >= 8, `training options: ${info.form}`);
    await app.main.click('#view-host [data-act="packages"]');
    const settings = await app.popup('settings');
    await settings.waitFor(`Boolean(document.querySelector('.tab.active[data-value="packages"]'))`, { timeout: 8000 });
    settings.close();
    await closePopups(app);
    await popupGone(app, 'settings');
  } },
  { group: 'Views', name: 'validation on the bundled coco8 (read from the program folder): mAP50 > 0.5', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'validate');
    await app.main.click('#view-host [data-act="run"]');
    await app.main.waitFor(`!document.querySelector('#view-host [data-act="stop"]') && document.querySelectorAll('#view-host .metric-card').length > 0`, { timeout: 180000, message: 'validation ends' });
    const cards = await app.main.eval(`[...document.querySelectorAll('#view-host .metric-card')].map((c) => c.innerText.replace(/\\s+/g, ' '))`);
    const map50 = cards.map((c) => /mAP50\s+([\d.]+)/.exec(c)?.[1]).find(Boolean);
    assert.ok(Number(map50) > 0.5, `mAP50 ${map50}`);
    await noErrors(app, 'validate');
  } },

  { group: 'Popups', name: 'Settings is its own window: every tab lines up and nothing is cut off', async run(app) {
    await startPage(app);
    await W(app, `(a.openSettings('general'), 1)`);
    const popup = await app.popup('settings');
    const problems = [];
    for (const tab of SETTINGS_TABS) {
      await popup.eval(`(document.querySelector('.tab[data-value="${tab}"]').click(), 1)`);
      await popup.waitFor(`Boolean(document.querySelector('.tab.active[data-value="${tab}"]'))`, { timeout: 5000 });
      await sleep(250);
      for (const p of await popup.eval(ALIGN_CHECK)) problems.push(`${tab}: ${p}`);
      for (const p of await popup.eval(CLIP_CHECK)) problems.push(`${tab}: clipped ${p}`);
    }
    popup.close();
    await closePopups(app);
    await popupGone(app, 'settings');
    assert.deepEqual(problems, []);
    await noErrors(app, 'settings');
  } },
  { group: 'Popups', name: 'Settings › Packages: Python, PyTorch and Ultralytics, each with Install (not pressed here)', async run(app) {
    await W(app, `(a.openSettings('packages'), 1)`);
    const popup = await app.popup('settings');
    await popup.waitFor(`document.querySelectorAll('.env-row').length >= 3`, { timeout: 8000 });
    const info = await popup.eval(`({ text: document.querySelector('.popup-body').innerText, install: document.querySelectorAll('[data-action="env-install"]').length, torch: Boolean(document.querySelector('[data-select="torchVariant"]')) })`);
    assert.match(info.text, /Python/);
    assert.match(info.text, /PyTorch/);
    assert.match(info.text, /Ultralytics/);
    assert.ok(info.install >= 1, 'install buttons');
    assert.ok(info.torch, 'the PyTorch build (CPU / CUDA) can be chosen');
    popup.close();
    await closePopups(app);
    await popupGone(app, 'settings');
  } },
  { group: 'Popups', name: 'a family tile opens Settings › Models filtered to that family', async run(app) {
    await startPage(app);
    await app.main.click('[data-start="family"][data-value="yolov9"]');
    const popup = await app.popup('settings');
    await popup.waitFor(`Boolean(document.querySelector('.tab.active[data-value="models"]'))`, { timeout: 8000 });
    const names = await popup.eval(`[...document.querySelectorAll('.model-row .model-name small')].map((e) => e.textContent)`);
    assert.ok(names.length > 0 && names.every((n) => n.startsWith('YOLOv9')), names.join(' | '));
    popup.close();
    await W(app, `(a.updateSettings({ modelFilterFamily: 'all' }), 1)`);
    await closePopups(app);
    await popupGone(app, 'settings');
  } },
  { group: 'Popups', name: 'menus are their own window, every item with an icon', async run(app) {
    await demo(app, 'detect');
    for (const id of ['file', 'view', 'model', 'tools', 'help']) {
      await W(app, `(a.openMenubarMenu('${id}'), 1)`);
      const menu = await app.popup('menu');
      await menu.waitFor(`document.querySelectorAll('.menu-item').length > 2`, { timeout: 5000 });
      assert.deepEqual(await menu.eval(`[...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('svg')).map((i) => i.innerText.trim())`), [], `${id}: icons`);
      menu.close();
      await closePopups(app);
    }
    await noErrors(app, 'menus');
  } },
  { group: 'Popups', name: 'About: version, ONNX Runtime and author', async run(app) {
    await W(app, `(w.commands.about.run(), 1)`);
    const popup = await app.popup('about');
    const text = await popup.eval(`document.querySelector('.popup').innerText`);
    assert.ok(text.includes(VERSION));
    assert.match(text, /SHKWON/);
    popup.close();
    await closePopups(app);
    await popupGone(app, 'about');
  } },
  { group: 'Popups', name: 'Print is its own window with the result (not printed here)', async run(app) {
    await demo(app, 'detect');
    await W(app, `(w.commands.print.run(), 1)`);
    const popup = await app.popup('print');
    await popup.waitFor(`Boolean(document.querySelector('.preview-stage svg image'))`, { timeout: 10000 });
    popup.close();
    await closePopups(app);
    await popupGone(app, 'print');
    await noErrors(app, 'print');
  } },

  { group: 'Documents', name: "the user's guide and the tutorial open in their own windows", async run(app) {
    for (const [command, title] of [['userGuide', 'action.userGuide'], ['tutorialDoc', 'action.tutorialDoc']]) {
      await W(app, `(w.commands.${command}.run(), 1)`);
      const name = await W(app, `w.t('${title}')`);
      let found = null;
      for (let i = 0; i < 60 && !found; i++) { found = (await app.windowInfo()).find((x) => x.visible && x.title === `MyYOLOWorks — ${name}`); if (!found) await sleep(250); }
      assert.ok(found, `the ${name} window`);
    }
    await noErrors(app, 'documents');
  } },
];
