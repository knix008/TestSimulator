// Desktop end-to-end cases against the real MyYOLOWorks app (see harness.mjs): its own profile, config,
// data and packages folders, so nothing of the user's is read or changed. Popups are OS windows here
// (app.popup(kind)). The packages folder starts empty: the cases see the app without Python and never
// install anything (that is minutes of downloads); the bundled models run in the page as on the web, read
// from the program's resource folder (read_resource), like the installed app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_BAR, ALIGN_CHECK, LINE_CHECK, PANEL_CHECK, VIEW_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';
import { makeAvi, startMediaServer } from './media-server.mjs';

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
  // The previous result must not count: the same demo again shows the same kind of result.
  await W(app, `(w.views().image && (w.views().image.output = null), 1)`);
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
  { group: 'Window', name: 'the welcome popup lives on the start page only: every way of leaving it closes it, and it does not come back', async run(app) {
    const visible = () => W(app, `window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'popup-welcome' }).catch(() => false)`);
    const ways = [
      ['a view tab', `(a.showView('image'), 1)`],
      ['a demo card', `a.startDemo('detect').then(() => 1)`],
      ['opening a picture', `a.openPaths([${JSON.stringify(path.join(root, 'samples', 'images', 'bus.jpg'))}]).then(() => 1)`],
      ['the toolbar Open list', `(w.run('sampleVideo:snow'), 1)`],
      ['a menu command', `(w.run('view:dataset'), 1)`],
    ];
    const left = [];
    for (const [name, leave] of ways) {
      await startPage(app);
      await closePopups(app);
      await W(app, `(a.openWelcome(), 1)`);
      let shown = false;
      for (let i = 0; i < 40 && !shown; i++) { shown = await visible(); if (!shown) await sleep(150); }
      assert.ok(shown, `${name}: the welcome popup is on the start page`);
      await W(app, leave);
      await sleep(1200);
      // Back to the main window (a click on it): a popup that hides itself must not come back then.
      await app.main.click('#toolbar');
      await sleep(600);
      if (await visible()) left.push(name);
      if (await W(app, `w.state.settings.view === 'video'`)) await W(app, `(w.views().video.act('stop'), 1)`);
    }
    assert.deepEqual(left, [], 'left on the screen after leaving the start page');
    // Leaving while it is still opening: it never shows up afterwards.
    await startPage(app);
    await closePopups(app);
    await W(app, `(a.openWelcome(), a.showView('image'), 1)`);
    await sleep(1500);
    assert.equal(await visible(), false, 'left while it was opening: not shown');
    await noErrors(app, 'welcome on start only');
  } },
  { group: 'Window', name: 'sample videos are offered only when their files are there (the installer has none)', async run(app) {
    const exists = (rel) => W(app, `window.__TAURI_INTERNALS__.invoke('resource_exists', { rel: ${JSON.stringify(rel)} })`);
    assert.equal(await exists('samples/videos/cats-playing.mp4'), true, 'a sample video of the sources');
    assert.equal(await exists('samples/videos/none.mp4'), false, 'a missing one');
    assert.equal(await exists('../Cargo.toml'), false, 'only files of the program');
    assert.equal(await exists('samples/../../Cargo.toml'), false, 'no way out of the program folder');
    // Run from the sources: all four are offered, in the Open list as well.
    assert.equal(await W(app, `w.menus.SUBMENUS.sampleVideos.items.length`), 4);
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

  { group: 'Views', name: 'every view opens from its tab without errors or clipped content, its content aligned', async run(app) {
    await demo(app, 'detect');
    const problems = [];
    for (const id of VIEWS) {
      await app.main.click(`[data-view-tab="${id}"]`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.view === '${id}'`, { timeout: 8000 });
      await settled(app);
      await sleep(300);
      problems.push(...await layoutProblems(app.main, id));
      problems.push(...(await app.main.eval(VIEW_CHECK)).map((x) => `${id}: ${x}`));
      await noErrors(app, id);
    }
    assert.deepEqual(problems, []);
  } },
  { group: 'Views', name: 'training without packages: the form, and a button that leads to Settings › Packages', async run(app) {
    await showView(app, 'train');
    const info = await app.main.eval(`({ start: Boolean(document.querySelector('#toolbar [data-command="run"]:not([disabled])')), packages: document.querySelector('#view-host [data-act="packages"]')?.className ?? '', form: document.querySelectorAll('#view-host select, #view-host input').length })`);
    assert.ok(info.start, 'Start training (the toolbar Run)');
    assert.match(info.packages, /warn/, 'the packages button warns');
    assert.ok(info.form >= 8, `training options: ${info.form}`);
    assert.deepEqual(await app.main.eval(VIEW_CHECK), [], 'the training form lines up');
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
    await app.main.click('#toolbar [data-command="run"]');
    await app.main.waitFor(`!document.querySelector('#toolbar [data-command="stop"]:not([disabled])') && document.querySelectorAll('#view-host .metric-card').length > 0`, { timeout: 180000, message: 'validation ends' });
    const cards = await app.main.eval(`[...document.querySelectorAll('#view-host .metric-card')].map((c) => c.innerText.replace(/\\s+/g, ' '))`);
    const map50 = cards.map((c) => /mAP50\s+([\d.]+)/.exec(c)?.[1]).find(Boolean);
    assert.ok(Number(map50) > 0.5, `mAP50 ${map50}`);
    await sleep(300);
    assert.deepEqual(await app.main.eval(VIEW_CHECK), [], 'the results line up');
    await noErrors(app, 'validate');
  } },

  { group: 'Video', name: 'a web address: an MJPEG camera that allows no other pages, read through the program\'s own server', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'video');
    const media = await startMediaServer();
    try {
      await W(app, `w.views().video.openAddress(${JSON.stringify(media.url('/mjpeg'))}).then(() => w.views().video.start()).then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'address' && v.feed?.kind === 'mjpeg' && v.frames >= 3 && (v.output?.result?.detections?.length ?? 0) > 0; })()`, { timeout: 60000, message: 'frames from the camera are detected' });
      assert.equal(await W(app, `w.views().video.kind`), 'address', 'the video comes from the web address');
      assert.equal((await W(app, 'w.state.settings.videoAddresses'))[0], media.url('/mjpeg'), 'the address is remembered');
      await W(app, `w.views().video.openAddress(${JSON.stringify(media.url('/snap.jpg'))}).then(() => w.views().video.start()).then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.feed?.kind === 'snapshot' && v.feed.frames >= 2 && v.frames >= 1; })()`, { timeout: 30000, message: 'a snapshot camera is read again and again' });
      await W(app, `(w.views().video.act('stop'), 1)`);
      await noErrors(app, 'video address');
    } finally {
      await media.close();
    }
  } },
  { group: 'Video', name: 'an AVI file (the page cannot play it) through the decoder (Python with OpenCV)', async run(app) {
    const avi = makeAvi();
    if (!avi) return { skipped: true };
    try {
      await demo(app, 'detect');
      await W(app, `(a.updateSettings({ pythonMode: 'custom', pythonPath: ${JSON.stringify(avi.python)} }), 1)`);
      await showView(app, 'video');
      await W(app, `w.views().video.openRef({ kind: 'path', path: ${JSON.stringify(avi.path)}, name: 'moving bus.avi' }).then(() => w.views().video.start()).then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'file' && v.feed?.kind === 'mjpeg' && v.frames >= 3 && (v.output?.result?.detections?.length ?? 0) > 0; })()`, { timeout: 90000, message: 'the decoded frames are detected' });
      assert.equal(await W(app, 'w.views().video.video.videoWidth'), 640, 'the frames have the video\'s size');
      await W(app, `(w.views().video.act('stop'), 1)`);
      await noErrors(app, 'decoded video');
    } finally {
      await W(app, `(a.updateSettings({ pythonMode: 'managed', pythonPath: '' }), 1)`).catch(() => {});
      fs.rmSync(avi.dir, { recursive: true, force: true });
    }
    return undefined;
  } },
  { group: 'Open', name: 'File › Open pictures / video / folder / model / dataset: each shows the system dialog, and Cancel leaves the app as it was', async run(app) {
    await startPage(app);
    const probe = (close) => JSON.parse(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test', 'e2e', 'dialogs.ps1'), '-ProcessId', String(app.process.pid), ...(close ? ['-Close'] : [])], { encoding: 'utf8', windowsHide: true }).stdout || '[]');
    for (const id of ['openImage', 'openVideo', 'openFolder', 'openModel', 'openDataset']) {
      await W(app, `(window.__openDone = false, w.run('${id}').then(() => { window.__openDone = true; }), 1)`);
      let dialog = null;
      for (let i = 0; i < 50 && !dialog; i++) { dialog = probe(false).find((w) => w.class === '#32770'); if (!dialog) await sleep(200); }
      assert.ok(dialog, `${id}: a system dialog opens`);
      probe(true);
      await app.main.waitFor(`window.__openDone === true`, { timeout: 8000, message: `${id}: Cancel ends the command` });
      assert.equal(probe(false).some((w) => w.class === '#32770'), false, `${id}: the dialog is gone`);
      await noErrors(app, id);
    }
  } },
  { group: 'Open', name: 'opened but not run, a picture and a video are on the screen (a video on its first frame), for real files and the samples', async run(app) {
    await resize(app, 1440, 900);
    // Colours sampled on a grid over the view's canvas, as the screen shows it: a blank canvas has one or none.
    const colours = (view) => app.main.eval(`(() => { const c = document.querySelector('#view-host .picture-canvas'); if (!c || !c.width) return 0; const x = c.getContext('2d'); const seen = new Set(); for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) { const d = x.getImageData(Math.floor(c.width * i / 12), Math.floor(c.height * j / 12), 1, 1).data; if (d[3]) seen.add(d[0] >> 4 << 8 | d[1] >> 4 << 4 | d[2] >> 4); } return seen.size; })()`);
    const videoFile = process.env.MYYOLOWORKS_TEST_VIDEO || path.join(root, 'samples', 'videos', 'highway-traffic.mp4');
    const cases = [
      ['picture file', 'image', `a.openPaths([${JSON.stringify(path.join(root, 'samples', 'images', 'bus.jpg'))}]).then(() => 1)`],
      ['video file', 'video', `a.openPaths([${JSON.stringify(videoFile)}]).then(() => 1)`],
      ['sample video', 'video', `(a.showView('video'), w.views().video.act('sample', { dataset: { value: 'bird' } })).then(() => 1)`],
      ['sample picture', 'image', `(a.showView('image'), w.views().image.show(${JSON.stringify({ kind: 'bundled', path: 'samples/images/zidane.jpg', name: 'zidane.jpg' })})).then(() => 1)`],
    ];
    const blank = [];
    for (const [name, view, open] of cases) {
      await startPage(app);
      await W(app, open);
      await app.main.waitFor(`window.__myyoloworks.state.settings.view === '${view}' && !window.__myyoloworks.state.showStart`, { timeout: 20000, message: `${name}: its view` });
      if (view === 'video') await app.main.waitFor(`window.__myyoloworks.views().video.video.readyState >= 2`, { timeout: 20000, message: `${name}: opens` });
      await sleep(1200);
      const state = await W(app, `(() => { const v = w.views()['${view}']; return { output: Boolean(v.output), detecting: Boolean(v.detecting), paused: v.video ? v.video.paused : true }; })()`);
      assert.deepEqual(state, { output: false, detecting: false, paused: true }, `${name}: not run, not playing`);
      const n = await colours(view);
      if (n < 6) blank.push(`${name}: ${n} colours`);
      if (process.env.MYYOLOWORKS_SHOTS) await app.main.screenshot(path.join(process.env.MYYOLOWORKS_SHOTS, `open-${name.replace(/ /g, '-')}.png`));
      if (view === 'video') await W(app, `(w.views().video.act('stop'), 1)`);
    }
    assert.deepEqual(blank, [], 'each is on the screen before Run');
    await noErrors(app, 'shown before run');
  } },
  { group: 'Open', name: 'a picture file (as after the dialog, a drop or the command line): shown, not run; Run detects', async run(app) {
    await startPage(app);
    await W(app, `(w.views().image && (w.views().image.output = null), 1)`);
    await W(app, `a.openPaths([${JSON.stringify(path.join(root, 'samples', 'images', 'zidane.jpg'))}]).then(() => 1)`);
    await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().image; return v.name === 'zidane.jpg' && v.bitmap?.width > 0 && window.__myyoloworks.state.settings.view === 'image'; })()`, { timeout: 10000, message: 'the picture is shown' });
    await sleep(800);
    assert.equal(await W(app, `Boolean(w.views().image.output)`), false, 'opening does not run');
    await W(app, `w.run('run').then(() => 1)`);
    await app.main.waitFor(`(window.__myyoloworks.views().image.output?.result?.detections?.length ?? 0) > 0 && !window.__myyoloworks.state.busy`, { timeout: 90000, message: 'Run finds people' });
    // Several pictures at once go to the Batch view.
    await W(app, `a.openPaths(${JSON.stringify(['bus.jpg', 'zidane.jpg', 'aerial.jpg'].map((n) => path.join(root, 'samples', 'images', n)))}).then(() => 1)`);
    await app.main.waitFor(`window.__myyoloworks.state.settings.view === 'batch' && window.__myyoloworks.views().batch.items.length >= 3`, { timeout: 10000, message: 'three pictures in Batch' });
    await noErrors(app, 'picture file');
  } },
  { group: 'Open', name: 'an MP4 file: opens paused on its first frame, nothing detected until Run', async run(app) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myyoloworks-mp4-'));
    const file = path.join(dir, 'bus clip.mp4');
    const made = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', path.join(root, 'samples', 'images', 'bus.jpg'), '-t', '3', '-r', '15', '-vf', 'scale=640:-2,format=yuv420p', '-c:v', 'libx264', file], { windowsHide: true, timeout: 60000 });
    if (made.status !== 0 || !fs.existsSync(file)) { fs.rmSync(dir, { recursive: true, force: true }); return { skipped: true }; }
    try {
      await startPage(app);
      await W(app, `a.openPaths([${JSON.stringify(file)}]).then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'file' && v.video.readyState >= 2; })()`, { timeout: 20000, message: 'the video opens' });
      await sleep(1000);
      assert.deepEqual(await W(app, `(() => { const v = w.views().video; return { paused: v.video.paused, frames: v.frames, output: Boolean(v.output) }; })()`), { paused: true, frames: 0, output: false }, 'paused, nothing detected');
      await W(app, `w.run('run').then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.frames >= 3 && (v.output?.result?.detections?.length ?? 0) > 0; })()`, { timeout: 60000, message: 'Run detects on the frames' });
      await W(app, `w.run('clearResult').then(() => 1)`);
      assert.deepEqual(await W(app, `(() => { const v = w.views().video; return { paused: v.video.paused, detecting: v.detecting, output: Boolean(v.output) }; })()`), { paused: true, detecting: false, output: false }, 'Before the run stops and clears');
      await W(app, `(w.views().video.act('stop'), 1)`);
      await noErrors(app, 'mp4 file');
    } finally {
      await sleep(300);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } },
  { group: 'Open', name: 'a web address typed in the Video view\'s address window: shown, detected after Run', async run(app) {
    const media = await startMediaServer();
    try {
      await startPage(app);
      await W(app, `(a.showView('video'), 1)`);
      await settled(app);
      // The empty Video view's own Web address button (the toolbar's Open list has it too).
      await app.main.click('#view-host .empty-state [data-act="address"]');
      const prompt = await app.popup('prompt');
      await prompt.waitFor(`Boolean(document.querySelector('[data-draft="value"]'))`, { timeout: 8000 });
      await prompt.eval(`(() => { const i = document.querySelector('[data-draft="value"]'); i.value = ${JSON.stringify(media.url('/mjpeg'))}; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-action="prompt-apply"]').click(); return 1; })()`);
      prompt.close();
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'address' && v.feed?.kind === 'mjpeg'; })()`, { timeout: 30000, message: 'the stream opens' });
      await sleep(1000);
      assert.equal(await W(app, `w.views().video.frames`), 0, 'nothing detected before Run');
      await app.main.click('#toolbar [data-command="run"]');
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.frames >= 3 && (v.output?.result?.detections?.length ?? 0) > 0; })()`, { timeout: 60000, message: 'Run detects on the stream' });
      await W(app, `(w.views().video.act('stop'), 1)`);
      await noErrors(app, 'address window');
    } finally {
      await media.close?.();
    }
  } },
  { group: 'Buttons', name: 'Video tab: its bar and the toolbar work with a real mouse (sample, Run, pause, play, step, tracking, Count › line and zone, fit, Stop)', async run(app) {
    await startPage(app);
    await showView(app, 'video');
    const V = (expr) => W(app, `(() => { const v = w.views().video; return ${expr}; })()`);
    const press = async (selector) => {
      const at = await app.main.center(selector);
      const disabled = await app.main.eval(`document.querySelector(${JSON.stringify(selector)}).disabled`);
      assert.equal(disabled, false, `${selector} is on`);
      await app.main.realClick(at.x, at.y);
      await sleep(400);
    };
    const bar = (act) => `#view-host .view-bar [data-act="${act}"]`;
    const tool = (command) => `#toolbar [data-command="${command}"]`;
    // A choice in the bar's Count list: the list opened for real, the item chosen in the menu window.
    const count = async (id) => {
      let menu = null;
      for (let i = 0; i < 4 && !menu; i++) {
        await press(bar('countMenu'));
        if (await W(app, `Boolean(w.state.openMenu)`)) menu = await app.popup('menu');
      }
      assert.ok(menu, 'the Count list opens');
      await menu.waitFor(`Boolean(document.querySelector('.menu-item[data-id="custom:drop:${id}"]'))`, { timeout: 5000, message: `Count › ${id}` });
      await menu.eval(`(document.querySelector('.menu-item[data-id="custom:drop:${id}"]').click(), 1)`);
      menu.close();
      await sleep(400);
    };
    await press('#view-host .empty-state [data-act="sample"][data-value="snow"]');
    await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'file' && v.video.readyState >= 2; })()`, { timeout: 20000, message: 'the sample video opens' }).catch(async (e) => {
      throw new Error(`${e.message} | state ${JSON.stringify(await V(`({ kind: v.kind, name: v.name, rs: v.video.readyState, src: String(v.video.src).slice(0, 80), err: v.video.error?.message ?? v.video.error?.code ?? null })`))} | errors ${JSON.stringify(app.main.errors)} | errorPopup ${await app.hasPopup('error')}`);
    });
    assert.deepEqual(await V(`({ paused: v.video.paused, frames: v.frames })`), { paused: true, frames: 0 }, 'opened paused, nothing run');
    await press(tool('run'));
    await app.main.waitFor(`window.__myyoloworks.views().video.frames >= 3`, { timeout: 60000, message: 'Run detects' });
    assert.equal(await V(`v.video.paused`), false, 'Run plays');
    await press(bar('pause'));
    assert.equal(await V(`v.video.paused`), true, 'Pause pauses');
    await press(bar('play'));
    assert.equal(await V(`v.video.paused`), false, 'Play plays');
    await press(bar('pause'));
    const before = await V(`v.frames`);
    await press(bar('step'));
    await app.main.waitFor(`window.__myyoloworks.views().video.frames > ${before}`, { timeout: 15000, message: 'Step runs one frame' });
    const tracking = await W(app, `w.state.settings.tracking`);
    await press(bar('tracking'));
    assert.equal(await W(app, `w.state.settings.tracking`), !tracking, 'Tracking switches');
    await press(bar('tracking'));
    assert.equal(await W(app, `w.state.settings.tracking`), tracking, 'Tracking switches back');
    await count('line');
    assert.equal(await V(`v.canvas.tool?.kind`), 'line', 'Line starts drawing');
    const box = await app.main.eval(`(() => { const r = document.querySelector('#view-host .picture-canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
    await app.main.realClick(box.x + box.w * 0.3, box.y + box.h * 0.5);
    await app.main.realClick(box.x + box.w * 0.7, box.y + box.h * 0.5);
    await sleep(300);
    assert.equal(await V(`Array.isArray(v.line)`), true, 'two clicks set the line');
    await count('line');
    assert.equal(await V(`v.line`), null, 'Line again removes it');
    await count('zone');
    assert.equal(await V(`v.canvas.tool?.kind`), 'zone', 'Zone starts drawing');
    for (const [fx, fy] of [[0.3, 0.3], [0.7, 0.3], [0.7, 0.7]]) await app.main.realClick(box.x + box.w * fx, box.y + box.h * fy);
    await app.main.realClick(box.x + box.w * 0.7, box.y + box.h * 0.7);
    await sleep(300);
    assert.equal(await V(`Array.isArray(v.zone) && v.zone.length >= 3`), true, 'a zone is set');
    await count('reset');
    await count('zone');
    assert.equal(await V(`v.zone`), null, 'Zone again removes it');
    for (const fit of ['cover', 'stretch', 'actual', 'contain']) {
      await W(app, `(w.run('fit:${fit}'), 1)`);
      await sleep(200);
      const shown = await V(`({ fit: v.canvas.fit, zoom: v.canvas.zoom })`);
      assert.deepEqual(shown, { fit, zoom: 0 }, `Fit: ${fit}`);
    }
    await press(tool('stop'));
    assert.equal(await V(`v.hasSource()`), false, 'Stop closes the video');
    await noErrors(app, 'video buttons');
  } },
  { group: 'Buttons', name: 'every tab: each button shown can be clicked where it is drawn, and its view handles it (empty and with a picture)', async run(app) {
    const CHECK = `(() => {
      const view = window.__myyoloworks.state.view;
      const source = view ? [view.act, ...Object.getOwnPropertyNames(Object.getPrototypeOf(view)).map((k) => view[k]).filter((f) => typeof f === 'function')].map(String).join('\\n') : '';
      const problems = [];
      for (const b of document.querySelectorAll('#view-host [data-act]')) {
        if (!b.getClientRects().length || b.disabled || getComputedStyle(b).visibility === 'hidden') continue;
        b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = b.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        const act = b.dataset.act;
        if (!b.contains(hit)) problems.push(act + ': covered by ' + (hit ? hit.tagName.toLowerCase() + '.' + [...hit.classList].join('.') : 'nothing'));
        if (!source.includes("'" + act + "'") && !source.includes('"' + act + '"')) problems.push(act + ': no handler in the view');
      }
      return problems;
    })()`;
    const problems = [];
    for (const phase of ['empty', 'picture']) {
      if (phase === 'picture') await demo(app, 'detect');
      else { await startPage(app); for (const v of Object.values(await W(app, `Object.keys(w.views())`))) void v; }
      for (const id of VIEWS) {
        if (phase === 'empty') await W(app, `(() => { const v = w.views().${id}; if (v && 'bitmap' in v && v.bitmap) { v.bitmap = null; v.output = null; } return 1; })()`).catch(() => 0);
        await showView(app, id);
        for (const p of await app.main.eval(CHECK)) problems.push(`${phase} › ${id} › ${p}`);
      }
    }
    assert.deepEqual(problems, []);
    await noErrors(app, 'tab buttons');
  } },
  { group: 'Picture', name: 'the picture keeps its proportions in every frame while panels open and close and the window changes size, and fits the view again', async run(app) {
    // Earlier cases may leave a small window or a tall log panel: the picture needs room to be measured.
    await resize(app, 1440, 900);
    await W(app, `(a.updateSettings({ bottomHeight: w.defaults?.bottomHeight ?? 180, showBottomPanel: true, showLeftPanel: true, showRightPanel: true }), 1)`);
    await sleep(500);
    await demo(app, 'detect');
    // Checked where the screen gets its next picture: an observer made after the canvas's own runs after it
    // (the canvas redraws in its observer), once the layout is done and before the frame is shown.
    const MEASURE = `(() => { window.__aspect = []; window.__aspectObserver?.disconnect(); const c = document.querySelector('#view-host .picture-canvas'); const o = new ResizeObserver(() => { if (c.clientWidth && c.clientHeight && c.width > 1) { const err = Math.abs((c.width / c.height) / (c.clientWidth / c.clientHeight) - 1); if (err > 0.01) window.__aspect.push(c.width + 'x' + c.height + ' shown ' + c.clientWidth + 'x' + c.clientHeight); } }); o.observe(c.parentElement); window.__aspectObserver = o; return 1; })()`;
    const size = (w, h) => `window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${w}, height: ${h} } } }).then(() => 1)`;
    const fitted = () => W(app, `(() => { const c = w.views().image.canvas; const b = c.host.getBoundingClientRect(); const s = c.scales(); return { same: Math.abs(s.x - s.y) < 1e-9, zoom: c.zoom, fits: Math.abs(Math.min((b.width - 16) / c.width, (b.height - 16) / c.height) - s.x) < 1e-6 }; })()`);
    const detail = () => W(app, `(() => { const c = w.views().image.canvas; const b = c.host.getBoundingClientRect(); return JSON.stringify({ box: [b.width, b.height], pic: [c.width, c.height], s: c.scales(), fit: c.fit, zoom: c.zoom, start: w.state.showStart, view: w.state.settings.view, change: w.screenChange() }); })()`);
    const bad = [];
    for (const [name, step] of [['left panel', `(w.run('leftPanel'), 1)`], ['left panel back', `(w.run('leftPanel'), 1)`], ['bottom panel', `(w.run('bottomPanel'), 1)`], ['bottom panel back', `(w.run('bottomPanel'), 1)`], ['smaller window', size(1000, 700)], ['larger window', size(1440, 900)]]) {
      await app.main.eval(MEASURE);
      await W(app, step);
      await sleep(1600);
      for (const frame of await app.main.eval('window.__aspect')) bad.push(`${name}: ${frame}`);
      const got = await fitted();
      if (!got.same || got.zoom || !got.fits) assert.fail(`${name}: fitted to the view, proportions kept: ${await detail()}`);
    }
    assert.deepEqual(bad, [], `no frame drawn out of proportion: ${bad.slice(0, 8).join(' | ')}`);
    // The wheel zooms (no key needed); a drag while fitted does not pin the zoom; a new picture fits again.
    const box = await app.main.eval(`(() => { const r = document.querySelector('#view-host .picture-canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await app.main.drag(box, { x: box.x + 60, y: box.y + 30 });
    assert.equal(await W(app, `w.views().image.canvas.zoom`), 0, 'a drag while fitted keeps it fitted');
    await app.main.wheel(box.x, box.y, -120);
    await sleep(200);
    const zoomed = await W(app, `w.views().image.canvas.zoom`);
    assert.ok(zoomed > 0, 'the wheel zooms in');
    await app.main.wheel(box.x, box.y, 120);
    await sleep(200);
    assert.ok(await W(app, `w.views().image.canvas.zoom`) < zoomed, 'the wheel zooms out');
    await W(app, `a.openPaths([${JSON.stringify(path.join(root, 'samples', 'images', 'bus.jpg'))}]).then(() => 1)`);
    await sleep(500);
    assert.deepEqual(await fitted(), { same: true, zoom: 0, fits: true }, 'a new picture fits the view');
    await noErrors(app, 'picture fit');
  } },
  { group: 'Picture', name: 'Video fit: fit, fill, stretch and actual size, with the sample videos (across and upright)', async run(app) {
    // Earlier cases may leave a small window or a tall log panel: the picture needs room to be measured.
    await resize(app, 1440, 900);
    await W(app, `(a.updateSettings({ bottomHeight: w.defaults?.bottomHeight ?? 180, showBottomPanel: true, showLeftPanel: true, showRightPanel: true }), 1)`);
    await sleep(500);
    await startPage(app);
    await showView(app, 'video');
    for (const id of ['snow', 'bird']) {
      await W(app, `w.views().video.act('sample', { dataset: { value: '${id}' } }).then(() => 1)`);
      await app.main.waitFor(`window.__myyoloworks.views().video.video.readyState >= 2 && window.__myyoloworks.views().video.canvas.width > 0`, { timeout: 20000, message: `${id} opens` });
      const fits = {};
      for (const fit of ['cover', 'stretch', 'actual', 'contain']) {
        await W(app, `(w.run('fit:${fit}'), 1)`);
        await sleep(150);
        fits[fit] = await W(app, `(() => { const c = w.views().video.canvas; const b = c.host.getBoundingClientRect(); const s = c.scales(); return { sx: s.x, sy: s.y, w: c.width * s.x, h: c.height * s.y, bw: b.width, bh: b.height }; })()`);
      }
      const near = (a, b) => Math.abs(a - b) < 1.5;
      assert.ok(fits.contain.sx === fits.contain.sy && fits.contain.w <= fits.contain.bw && fits.contain.h <= fits.contain.bh, `${id}: fit keeps proportions inside the view: ${JSON.stringify(fits)}`);
      assert.ok(fits.cover.sx === fits.cover.sy && fits.cover.w >= fits.cover.bw - 1 && fits.cover.h >= fits.cover.bh - 1, `${id}: fill keeps proportions and covers the view`);
      assert.ok(near(fits.stretch.w, fits.stretch.bw) && near(fits.stretch.h, fits.stretch.bh), `${id}: stretch fills the view exactly`);
      assert.ok(fits.actual.sx === 1 && fits.actual.sy === 1, `${id}: actual size is 100%`);
      assert.equal(await W(app, `w.state.settings.videoFit`), 'contain', 'the choice is kept in the settings');
    }
    await W(app, `(w.views().video.act('stop'), 1)`);
    await noErrors(app, 'video show');
  } },
  { group: 'Picture', name: "the toolbar's fit button and its list: fit, width, height, fill, stretch, actual size, for pictures and videos apart", async run(app) {
    await resize(app, 1440, 900);
    await W(app, `(a.updateSettings({ bottomHeight: w.defaults?.bottomHeight ?? 180, showBottomPanel: true, showLeftPanel: true, showRightPanel: true, pictureFit: 'contain', videoFit: 'contain' }), 1)`);
    await sleep(500);
    await demo(app, 'detect');
    const arrow = '#toolbar .split-button [data-command="fitMenu"]';
    assert.ok(await app.main.eval(`Boolean(document.querySelector('${arrow}')) && !document.querySelector('${arrow}').disabled`), 'the fit list arrow is on the toolbar');
    const measure = () => W(app, `(() => { const c = w.views().image.canvas; const b = c.host.getBoundingClientRect(); const s = c.scales(); return { fit: c.fit, sx: s.x, sy: s.y, w: c.width * s.x, h: c.height * s.y, bw: b.width, bh: b.height }; })()`);
    const got = {};
    for (const mode of ['width', 'height', 'cover', 'stretch', 'actual', 'contain']) {
      // Pressed for real; a menu closes when its window loses the focus in a test run: open it until it stays.
      let menu = null;
      for (let i = 0; i < 4 && !menu; i++) {
        await app.main.click(arrow);
        await sleep(300);
        if (await W(app, `Boolean(w.state.openMenu)`)) menu = await app.popup('menu');
      }
      assert.ok(menu, `${mode}: the fit list opens`);
      await menu.waitFor(`document.querySelectorAll('.menu-item[data-id^="fit:"]').length === 6`, { timeout: 5000, message: 'six fits in the list' });
      await menu.eval(`(document.querySelector('.menu-item[data-id="fit:${mode}"]').click(), 1)`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.pictureFit === '${mode}'`, { timeout: 5000, message: `${mode} chosen` });
      await sleep(150);
      got[mode] = await measure();
      menu.close();
      await closePopups(app);
    }
    const near = (x, y) => Math.abs(x - y) < 1.5;
    assert.ok(got.contain.sx === got.contain.sy && got.contain.w <= got.contain.bw && got.contain.h <= got.contain.bh, `fit: inside the view, proportions kept: ${JSON.stringify(got)}`);
    assert.ok(got.width.sx === got.width.sy && near(got.width.w, got.width.bw), 'width: the width fills the view, proportions kept');
    assert.ok(got.height.sx === got.height.sy && near(got.height.h, got.height.bh), 'height: the height fills the view, proportions kept');
    assert.ok(got.cover.sx === got.cover.sy && got.cover.w >= got.cover.bw - 1 && got.cover.h >= got.cover.bh - 1, 'fill: covers the view, proportions kept');
    assert.ok(near(got.stretch.w, got.stretch.bw) && near(got.stretch.h, got.stretch.bh), 'stretch: fills the view exactly');
    assert.ok(got.actual.sx === 1 && got.actual.sy === 1, 'actual size is 100%');
    // The button shows the fit in use and shows the picture that way again after a zoom; a new picture keeps it.
    await W(app, `(w.run('fit:height'), 1)`);
    assert.ok(await app.main.eval(`document.querySelector('#toolbar [data-command="zoomFit"]').innerHTML.includes('M12 2v3M12 19v3')`), 'the button shows the fit in use (its icon)');
    await W(app, `(w.views().image.zoom(300), 1)`);
    await app.main.click('#toolbar [data-command="zoomFit"]');
    await sleep(200);
    const again = await measure();
    assert.ok(again.fit === 'height' && near(again.h, again.bh), `the button fits again: ${JSON.stringify(again)}`);
    await W(app, `a.openPaths([${JSON.stringify(path.join(root, 'samples', 'images', 'bus.jpg'))}]).then(() => 1)`);
    await sleep(400);
    const next = await measure();
    assert.ok(next.fit === 'height' && near(next.h, next.bh), 'a new picture keeps the fit');
    // Video has its own choice, and the bar's list follows the toolbar.
    await showView(app, 'video');
    await W(app, `w.views().video.act('sample', { dataset: { value: 'snow' } }).then(() => 1)`);
    await app.main.waitFor(`window.__myyoloworks.views().video.canvas.width > 0`, { timeout: 20000, message: 'the sample opens' });
    await W(app, `(w.run('fit:width'), 1)`);
    assert.equal(await W(app, `w.state.settings.videoFit`), 'width', 'video keeps its own fit');
    assert.equal(await W(app, `w.state.settings.pictureFit`), 'height', 'the picture fit is unchanged');
    await W(app, `(w.views().video.act('stop'), a.updateSettings({ pictureFit: 'contain', videoFit: 'contain' }), 1)`);
    await noErrors(app, 'fit button');
  } },
  { group: 'Picture', name: 'the cat video with tracking: a trail only where something moved, never a zigzag of points', async run(app) {
    await resize(app, 1440, 900);
    await startPage(app);
    await showView(app, 'video');
    await W(app, `(a.updateSettings({ tracking: true, showTrails: true }), 1)`);
    await W(app, `w.views().video.act('sample', { dataset: { value: 'cats' } }).then(() => 1)`);
    await app.main.waitFor(`window.__myyoloworks.views().video.video.readyState >= 2`, { timeout: 20000, message: 'the cat video opens' });
    await W(app, `w.run('run').then(() => 1)`);
    // Every frame for a few seconds: the trails drawn, and how much each wanders (its path over the way it went).
    await W(app, `(async () => { const { trailShown } = await import('./src/yolo/draw.js'); window.__trails = { frames: 0, drawn: 0, zigzag: [] }; const t0 = performance.now();
      const look = () => { const v = w.views().video; window.__trails.frames++; for (const t of v.tracks) if (trailShown(t)) { window.__trails.drawn++; let path = 0; for (let i = 1; i < t.trail.length; i++) path += Math.hypot(t.trail[i][0] - t.trail[i - 1][0], t.trail[i][1] - t.trail[i - 1][1]); const a = t.trail[0], b = t.trail.at(-1); const way = Math.hypot(b[0] - a[0], b[1] - a[1]); if (path > 3 * Math.max(way, 1)) window.__trails.zigzag.push(Math.round(path) + '/' + Math.round(way)); }
        if (performance.now() - t0 < 7000) requestAnimationFrame(look); }; look(); return 1; })()`);
    await sleep(7500);
    const seen = await app.main.eval('window.__trails');
    if (process.env.MYYOLOWORKS_SHOTS) await app.main.screenshot(path.join(process.env.MYYOLOWORKS_SHOTS, 'cats-tracking.png'));
    assert.ok(await W(app, `w.views().video.frames`) >= 10, 'the cats are run on');
    assert.deepEqual(seen.zigzag.slice(0, 10), [], `no zigzag trail (${seen.drawn} trails drawn over ${seen.frames} frames)`);
    await W(app, `(w.views().video.act('stop'), 1)`);
    await noErrors(app, 'cat trails');
  } },
  { group: 'Picture', name: "a real traffic video (the user's own, read where it is): streamed, shown in proportion, cars detected after Run, every Show choice", async run(app) {
    // MYYOLOWORKS_TEST_VIDEO, else the bundled samples/videos/highway-traffic.mp4 (opened as a file on the disk). Only read.
    const file = process.env.MYYOLOWORKS_TEST_VIDEO || path.join(root, 'samples', 'videos', 'highway-traffic.mp4');
    if (!fs.existsSync(file)) return { skipped: true };
    await startPage(app);
    await W(app, `a.openPaths([${JSON.stringify(file)}]).then(() => 1)`);
    await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'file' && v.video.readyState >= 2 && v.canvas?.width > 0; })()`, { timeout: 30000, message: 'the video opens' });
    const opened = await W(app, `(() => { const v = w.views().video; return { streamed: Boolean(v.streamedUrl), paused: v.video.paused, frames: v.frames, w: v.canvas.width, h: v.canvas.height }; })()`);
    assert.deepEqual(opened, { streamed: true, paused: true, frames: 0, w: opened.w, h: opened.h }, 'streamed from the disk, paused, nothing run');
    assert.ok(Math.abs(opened.w / opened.h - 16 / 9) < 0.01, `the frame size is the video's (${opened.w}×${opened.h})`);
    await W(app, `w.run('run').then(() => 1)`);
    await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.frames >= 5 && (v.output?.result?.detections ?? []).some((d) => d.cls === 2); })()`, { timeout: 90000, message: 'cars are detected' });
    const shown = {};
    for (const fit of ['cover', 'stretch', 'actual', 'contain']) {
      await W(app, `(w.run('fit:${fit}'), 1)`);
      await sleep(300);
      shown[fit] = await W(app, `(() => { const c = w.views().video.canvas; const s = c.scales(); return { x: +s.x.toFixed(4), y: +s.y.toFixed(4) }; })()`);
    }
    if (process.env.MYYOLOWORKS_SHOTS) {
      // With tracking and its trails on, after a few seconds of play: what a person sees.
      await W(app, `(a.updateSettings({ tracking: true, showTrails: true }), 1)`);
      await sleep(6000);
      await app.main.screenshot(path.join(process.env.MYYOLOWORKS_SHOTS, 'traffic-contain.png'));
    }
    assert.equal(shown.contain.x, shown.contain.y, 'fit keeps the proportions');
    assert.equal(shown.cover.x, shown.cover.y, 'fill keeps the proportions');
    assert.deepEqual(shown.actual, { x: 1, y: 1 }, 'actual size is 100%');
    assert.equal(await W(app, `w.views().video.video.paused`), false, 'the video keeps playing while the way it is shown changes');
    await W(app, `w.run('clearResult').then(() => 1)`);
    await W(app, `(w.views().video.act('stop'), 1)`);
    await noErrors(app, 'traffic video');
  } },
  { group: 'Video', name: 'an RTSP address without Python: says to install the packages', async run(app) {
    await showView(app, 'video');
    await W(app, `(w.views().video.openAddress('rtsp://127.0.0.1:9/none'), 1)`);
    const error = await app.popup('error');
    await error.waitFor(`/Python/.test(document.body.innerText)`, { timeout: 15000, message: 'the error names what to install' });
    error.close();
    await closePopups(app);
    await popupGone(app, 'error');
    assert.equal(await W(app, 'w.views().video.hasSource()'), false, 'nothing is left open');
    app.main.errors.splice(0);
  } },

  { group: 'Panels', name: "each panel's fold / unfold button has the title bar's panel button's icon and shape (red in the panel, blue in the title bar), open and folded", async run(app) {
    await resize(app, 1440, 900);
    await demo(app, 'detect');
    const COMPARE = `(() => { const out = {}; const look = (b) => { if (!b) return null; const s = getComputedStyle(b); const i = b.querySelector('svg'); const r = b.getBoundingClientRect(); return { svg: i?.innerHTML ?? '', color: i ? getComputedStyle(i).color : '', bg: s.backgroundColor, w: Math.round(r.width), active: b.classList.contains('active') }; };
      for (const id of ['leftPanel', 'rightPanel', 'bottomPanel']) out[id] = { title: look(document.querySelector('.title-panel-toggles [data-command="' + id + '"]')), panel: look(document.querySelector('.panel-fold[data-command="' + id + '"]')) }; return out; })()`;
    const shots = process.env.MYYOLOWORKS_SHOTS;
    for (const shown of [true, false]) {
      await W(app, `(a.updateSettings({ showLeftPanel: ${shown}, showRightPanel: ${shown}, showBottomPanel: ${shown} }), 1)`);
      await sleep(500);
      const got = await app.main.eval(COMPARE);
      for (const [id, { title, panel }] of Object.entries(got)) {
        assert.ok(title && panel, `${id} (${shown ? 'open' : 'folded'}): both buttons are there`);
        assert.equal(panel.svg, title.svg, `${id} (${shown ? 'open' : 'folded'}): the same icon`);
        assert.ok(/^rgb\((2[0-9]{2}), ([0-9]{1,2}), ([0-9]{1,2})\)$/.test(panel.color), `${id}: red in the panel (${panel.color})`);
        assert.ok(/^rgb\(\d+, \d+, (1[5-9][0-9]|2[0-9]{2})\)$/.test(title.color) && title.color !== panel.color, `${id}: blue in the title bar (${title.color})`);
        assert.equal(panel.active, title.active, `${id}: the same pressed look`);
        assert.equal(panel.active, shown, `${id}: pressed while open`);
      }
      const pic = await W(app, `(() => { const c = w.views().image.canvas; const k = c.canvas; const s = c.scales(); return { fit: c.fit, zoom: c.zoom, sx: s.x, sy: s.y, buf: [k.width, k.height], css: [k.clientWidth, k.clientHeight], pct: c.percent(), shownPct: document.querySelector('#zoom-value')?.value }; })()`);
      const ratio = (pic.buf[0] / pic.buf[1]) / (pic.css[0] / pic.css[1]);
      assert.ok(pic.sx === pic.sy && Math.abs(ratio - 1) < 0.01, `${shown ? 'open' : 'folded'}: the picture keeps its proportions: ${JSON.stringify(pic)}`);
      assert.equal(pic.shownPct, `${pic.pct}%`, `the toolbar shows the zoom in use: ${JSON.stringify(pic)}`);
      if (shots) await app.main.screenshot(path.join(shots, `panels-${shown ? 'open' : 'folded'}.png`));
    }
    await W(app, `(a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true }), 1)`);
    await noErrors(app, 'fold buttons');
  } },
  { group: 'Panels', name: 'left, right and bottom panels: every tab lined up, the tabs stay put, nothing cut off', async run(app) {
    await demo(app, 'detect');
    const problems = [];
    for (const [left, right] of [['model', 'results'], ['params', 'stats'], ['classes', 'info']]) {
      await W(app, `(a.updateSettings({ leftTab: '${left}', rightTab: '${right}', showLeftPanel: true, showRightPanel: true, showBottomPanel: true }), 1)`);
      await sleep(400);
      for (const p of await app.main.eval(PANEL_CHECK)) problems.push(`${left}/${right}: ${p}`);
      problems.push(...(await layoutProblems(app.main, `${left}/${right}`)).filter((p) => /panel/.test(p)));
    }
    assert.deepEqual([...new Set(problems)], [], `the panels line up: ${[...new Set(problems)].slice(0, 10).join(' | ')}`);
    await noErrors(app, 'panels');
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
  { group: 'Popups', name: 'a dropdown arrow pressed again closes its menu, never redrawn in place', async run(app) {
    await startPage(app);
    await closePopups(app);
    // The menu window's visibility, size and place, sampled every few ms from the main window.
    const watch = `(() => { const inv = window.__TAURI_INTERNALS__.invoke; window.__menuWatch = []; const t0 = performance.now(); let last = '';
      const go = async () => { try { const [v, s, p] = await Promise.all([inv('plugin:window|is_visible', { label: 'popup-menu' }), inv('plugin:window|outer_size', { label: 'popup-menu' }), inv('plugin:window|outer_position', { label: 'popup-menu' })]);
        const k = (v ? 'shown ' : 'hidden ') + s.width + 'x' + s.height + '@' + p.x + ',' + p.y; if (k !== last) { last = k; window.__menuWatch.push(k); } } catch { /* not there yet */ }
        if (performance.now() - t0 < 1200) setTimeout(go, 2); }; go(); return 1; })()`;
    const arrow = '.split-button [data-command="themeMenu"]';
    // In a test run the app's window may not have the focus, and a menu closes when it loses it: open it
    // again until it stays (a person's click gives the focus).
    for (let i = 0; i < 4; i++) {
      if (!(await W(app, `w.state.openMenu === 'theme'`))) await app.main.click(arrow);
      await app.main.waitFor(`window.__myyoloworks.state.openMenu === 'theme'`, { timeout: 5000, message: 'the theme menu opens' });
      await sleep(400);
      if (await W(app, `w.state.openMenu === 'theme'`)) break;
    }
    await app.main.eval(watch);
    await app.main.click(arrow);
    await sleep(1300);
    const seen = await app.main.eval('window.__menuWatch');
    assert.equal(await W(app, `w.state.openMenu`), null, 'the menu is closed');
    assert.equal(seen.at(-1)?.startsWith('hidden'), true, `the menu window ends hidden: ${seen.join(' → ')}`);
    assert.equal(seen.filter((k) => k.startsWith('shown')).length, 1, `the menu is not shown again or redrawn at another size or place: ${seen.join(' → ')}`);
    await noErrors(app, 'dropdown toggle');
  } },
  { group: 'Popups', name: 'opening a menu leaves the other popups as they are (not redrawn)', async run(app) {
    await startPage(app);
    await closePopups(app);
    await W(app, `(w.commands.about.run(), 1)`);
    const about = await app.popup('about');
    await about.waitFor(`Boolean(document.querySelector('.popup'))`, { timeout: 8000 });
    await sleep(600);
    await about.eval(`(window.__renders = 0, new MutationObserver(() => window.__renders++).observe(document.body, { childList: true, subtree: true }), document.querySelector('.popup').dataset.mark = '1', 1)`);
    await app.main.click('.split-button [data-command="themeMenu"]');
    await app.main.waitFor(`window.__myyoloworks.state.openMenu === 'theme'`, { timeout: 5000, message: 'the theme menu opens' });
    await sleep(600);
    assert.equal(await about.eval(`document.querySelector('.popup')?.dataset.mark ?? null`), '1', 'the About popup is the same page, not drawn again');
    assert.equal(await about.eval('window.__renders'), 0, 'nothing in the About popup changed');
    about.close();
    await closePopups(app);
    await popupGone(app, 'about');
    await noErrors(app, 'menu beside a popup');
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

  { group: 'Documents', name: 'the tutorial window shows all its pictures, and its top bar is on one line', async run(app) {
    await W(app, `(w.commands.tutorialDoc.run(), 1)`);
    const doc = await new Page(await waitTarget(app.port, (x) => x.title === 'doc-tutorial', 20000)).open();
    try {
      await doc.waitFor(`Boolean(document.querySelector('.viewer-frame')?.contentDocument?.querySelector('main h2')) && [...document.querySelector('.viewer-frame').contentDocument.images].every((i) => i.complete)`, { timeout: 20000, message: 'the tutorial and its pictures' });
      const pictures = await doc.eval(`(() => { const imgs = [...document.querySelector('.viewer-frame').contentDocument.images]; return { count: imgs.length, broken: imgs.filter((i) => !(i.naturalWidth > 100)).map((i) => i.getAttribute('src')) }; })()`);
      assert.ok(pictures.count >= 15, `the tutorial has its pictures (${pictures.count})`);
      assert.deepEqual(pictures.broken, [], 'every picture of the tutorial loads');
      assert.deepEqual(await doc.eval(ALIGN_BAR), [], 'the top bar lines up');
      const spread = await doc.eval(`(() => { const mids = [...document.querySelector('.viewer-bar').children].filter((e) => e.getClientRects().length && !e.classList.contains('grow')).map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }); return Math.max(...mids) - Math.min(...mids); })()`);
      assert.ok(spread < 3, `the top bar is one line (centres ${spread.toFixed(1)}px apart)`);
    } finally {
      await doc.eval(`(window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'doc-tutorial' }).catch(() => 1), 1)`).catch(() => {});
      doc.close();
    }
  } },

  { group: 'Documents', name: 'the guide window: text size, language and print at the top, pictures, and print in its own window', async run(app) {
    await W(app, `(w.commands.userGuide.run(), 1)`);
    const doc = await new Page(await waitTarget(app.port, (x) => x.title === 'doc-guide', 20000)).open();
    try {
      await doc.waitFor(`Boolean(window.__myyoloworksViewer && document.querySelector('.viewer-frame')?.contentDocument?.querySelector('main h2'))`, { timeout: 20000, message: 'the guide is shown' });
      const bar = await doc.eval(`(() => { const b = document.querySelector('.viewer-bar'); return { font: Boolean(b.querySelector('.viewer-font [data-viewer="font-larger"]')), langs: b.querySelectorAll('[data-viewer="lang"]').length, print: Boolean(b.querySelector('[data-viewer="print"]')) }; })()`);
      assert.deepEqual(bar, { font: true, langs: 2, print: true }, 'text size, both languages and print in the top bar');
      assert.deepEqual(await doc.eval(ALIGN_BAR), [], 'the top bar lines up');
      // Pictures: every one is there and loaded without scrolling to it.
      await doc.waitFor(`[...document.querySelector('.viewer-frame').contentDocument.images].every((i) => i.complete)`, { timeout: 20000, message: 'the pictures load' });
      const pictures = await doc.eval(`(() => { const imgs = [...document.querySelector('.viewer-frame').contentDocument.images]; return { count: imgs.length, broken: imgs.filter((i) => !(i.naturalWidth > 100)).map((i) => i.getAttribute('src')) }; })()`);
      assert.ok(pictures.count >= 20, `the guide has its pictures (${pictures.count})`);
      assert.deepEqual(pictures.broken, [], 'every picture of the guide loads');
      const before = await doc.eval(`window.__myyoloworksViewer.state.fontScale`);
      await doc.eval(`(document.querySelector('[data-viewer="font-larger"]').click(), 1)`);
      await sleep(200);
      assert.equal(await doc.eval(`window.__myyoloworksViewer.state.fontScale`), Math.min(200, before + 10), 'larger text');
      assert.match(await doc.eval(`document.querySelector('.viewer-frame').contentDocument.getElementById('myyoloworks-viewer-style').textContent`), /main \{ zoom: /, 'the page follows the text size');
      await doc.eval(`(document.querySelector('[data-viewer="font-reset"]').click(), 1)`);
      // Print: the program's print window (an OS window of its own) with the guide on several sheets.
      await doc.eval(`(document.querySelector('[data-viewer="print"]').click(), 1)`);
      const print = await app.popup('print', 20000);
      await print.waitFor(`document.querySelectorAll('.preview-stage .print-page-html').length === 1 && document.querySelectorAll('.print-sheet .print-page-html').length > 3`, { timeout: 40000, message: 'the guide laid out on sheets' });
      assert.deepEqual(await print.eval(ALIGN_CHECK), [], 'the print window lines up');
      const sheet = await print.eval(`(async () => { const s = document.querySelector('.preview-stage .print-page-html .sheet-content').shadowRoot; const img = s.querySelector('img'); if (img && !img.complete) await new Promise((r) => { img.onload = img.onerror = r; }); return { text: s.textContent.length, img: s.querySelectorAll('img').length }; })()`);
      assert.ok(sheet.text > 200, 'the first sheet shows the guide');
      await closePopups(app);
      print.close();
      await popupGone(app, 'print');
    } finally {
      await doc.eval(`(window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'doc-guide' }).catch(() => 1), 1)`).catch(() => {});
      doc.close();
    }
    await noErrors(app, 'guide print');
  } },
];
