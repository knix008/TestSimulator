// Web build end-to-end cases (headless Edge/Chrome over the DevTools protocol). Popups are frames here.
// The models run in the page (ONNX Runtime Web, WebAssembly): every demo, every view, validation on the
// bundled coco8, the benchmark, a batch and a comparison, the side panels, the menus, every Settings tab,
// and the layout rules — no clipped content, controls on a line share a centre, the start page's tile
// grids have no half-empty row.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK, ICON_CENTER, LINE_CHECK, PANEL_CHECK, VIEW_CHECK } from './align-check.mjs';
import { startMediaServer } from './media-server.mjs';
import { CLIP_CHECK } from './clip-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const VIEWS = ['image', 'video', 'batch', 'dataset', 'validate', 'train', 'benchmark', 'compare', 'export', 'model'];
const SETTINGS_TABS = ['general', 'start', 'appearance', 'font', 'background', 'screenFx', 'popupFx', 'inference', 'packages', 'models', 'datasets', 'recent', 'shortcuts'];

/** Evaluates with w = window.__myyoloworks, a = its actions. */
const W = (app, expression) => app.main.eval(`(() => { const w = window.__myyoloworks; const a = w.actions; return ${expression}; })()`);
const settled = (app) => app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});
const closeFrames = async (app) => { await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`).catch(() => {}); await sleep(150); };
const noError = async (app, where) => {
  const shown = await app.main.eval(`(() => { const f = document.querySelector('.web-popup-error iframe'); return f ? (f.contentDocument?.querySelector('#error-detail')?.value ?? 'an error popup') : ''; })()`);
  assert.equal(shown, '', `${where}: no error popup`);
  assert.deepEqual(app.main.errors.splice(0), [], `${where}: no page errors`);
};
const click = (app, selector) => app.main.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error('missing ${selector.replace(/'/g, '')}'); e.click(); return 1; })()`);
const viewIs = (app, id) => app.main.waitFor(`document.querySelector('#view-host [data-view="${id}"], #view-host .view-${id}') || window.__myyoloworks.state.settings.view === '${id}' && !window.__myyoloworks.state.showStart`, { timeout: 8000, message: `the ${id} view` });
const showView = async (app, id) => { await W(app, `(a.showView('${id}'), 1)`); await viewIs(app, id); await settled(app); await sleep(250); };
const startPage = async (app) => { await closeFrames(app); await W(app, `(a.showStartPage(true), 1)`); await sleep(300); await settled(app); };
const results = (app) => W(app, `(() => { const v = w.views().image; const r = v?.output?.result; return r ? { task: r.task, n: r.detections?.length ?? 0, top: r.top?.length ?? 0 } : null; })()`);

const DEMO_TASK = { detect: 'detect', segment: 'segment', pose: 'pose', classify: 'classify', obb: 'obb', classic: 'detect' };
const DEMO_MODEL = { detect: 'yolo26n.onnx', segment: 'yolo26n-seg.onnx', pose: 'yolo26n-pose.onnx', classify: 'yolo26n-cls.onnx', obb: 'yolo26n-obb.onnx', classic: 'yolo11n.onnx' };

/** Starts a demo from its start page tile (a real click) and waits for its model's result. */
async function demo(app, id) {
  await startPage(app);
  // The previous result must not count: the same demo again shows the same kind of result.
  await W(app, `(w.views().image && (w.views().image.output = null), 1)`);
  await app.main.click(`.start-card [data-start="demo"][data-value="${id}"]`);
  await app.main.waitFor(`(() => { const w = window.__myyoloworks; const r = w.views().image?.output?.result; return r?.task === '${DEMO_TASK[id]}' && w.engine.name === '${DEMO_MODEL[id]}' && !w.state.busy && !w.state.showStart; })()`, { timeout: 90000, message: `the ${id} demo shows a result` });
  await settled(app);
  return results(app);
}

/** Problems of the layout rules in the main page (clipped content, misaligned controls). */
const layoutProblems = async (app, where) => {
  const clipped = await app.main.eval(CLIP_CHECK);
  const lines = await app.main.eval(LINE_CHECK);
  return [...clipped.map((x) => `${where}: clipped ${x}`), ...lines.map((x) => `${where}: ${x}`)];
};

export const cases = [
  { group: 'Page', name: 'program name, version and icon in the title', async run(app) {
    assert.equal(await app.main.eval('document.title'), `MyYOLOWorks v${VERSION}`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('link[rel="icon"]'))`));
  } },
  { group: 'Page', name: 'the welcome popup on first start: "show at start" turns off, Later closes it', async run(app) {
    await app.waitFrame('welcome', `document.querySelector('[data-toggle="showWelcome"]')`, 20000);
    assert.match(await app.frame('welcome', `document.querySelector('.popup').innerText`), /YOLO/);
    await app.frame('welcome', `(document.querySelector('[data-toggle="showWelcome"]').click(), 1)`);
    await app.main.waitFor(`window.__myyoloworks.state.settings.showWelcome === false`, { timeout: 3000, message: 'the box turns the welcome off' });
    await app.frame('welcome', `(document.querySelector('[data-action="choice"][data-value="later"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-welcome')`, { timeout: 5000 });
    await noError(app, 'welcome');
  } },

  { group: 'Start page', name: 'cards side by side without overlap, no sideways scrolling, every tile grid fills its last row, no blank strip under the tiles', async run(app) {
    await startPage(app);
    const info = await app.main.eval(`(() => {
      const cards = [...document.querySelectorAll('.start-card')].filter((c) => c.getClientRects().length);
      const rects = cards.map((c) => c.getBoundingClientRect());
      let overlaps = 0;
      rects.forEach((a, i) => rects.forEach((b, j) => { if (j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps += 1; }));
      const scroll = document.querySelector('.start-scroll');
      const grids = [...document.querySelectorAll('.start-card .tile-grid')].filter((g) => g.getClientRects().length).map((g) => {
        const tiles = [...g.children].filter((c) => c.getClientRects().length);
        const tops = [...new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top)))];
        const perRow = tops.map((top) => tiles.filter((t) => Math.round(t.getBoundingClientRect().top) === top).length);
        const card = g.closest('.start-card');
        const cs = getComputedStyle(card);
        const inner = card.getBoundingClientRect().bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom);
        const body = card.querySelector(':scope > .card-body');
        const content = [...(body?.querySelectorAll('*') ?? [])].filter((e) => e.getClientRects().length && getComputedStyle(e).position !== 'absolute').map((e) => e.getBoundingClientRect().bottom);
        const blank = card.classList.contains('fit') && content.length ? Math.round(inner - Math.max(...content)) : 0;
        return { card: card.dataset.card ?? card.dataset.fixedCard, perRow, blank };
      });
      return { cards: cards.length, overlaps, overflow: scroll.scrollWidth - scroll.clientWidth, grids,
        demos: document.querySelectorAll('.start-card-demos [data-start="demo"]').length, families: document.querySelectorAll('[data-start="family"]').length };
    })()`);
    assert.ok(info.cards >= 4, `cards: ${info.cards}`);
    assert.equal(info.overlaps, 0, 'no card covers another');
    assert.ok(info.overflow <= 0, `no sideways scrolling (${info.overflow})`);
    assert.equal(info.demos, 10, 'ten demos');
    assert.equal(info.families, 6, 'YOLOv8, v9, v10, 11, 12 and 26');
    for (const g of info.grids) assert.ok(g.perRow.every((n) => n === g.perRow[0]), `${g.card}: no half-empty row (${g.perRow.join(' / ')})`);
    for (const g of info.grids) assert.ok(g.blank <= 3, `${g.card}: a blank strip of ${g.blank}px under the content`);
    assert.deepEqual(await layoutProblems(app, 'start page'), []);
  } },
  { group: 'Start page', name: 'a family tile opens the model library on that family', async run(app) {
    await startPage(app);
    await app.main.click('[data-start="family"][data-value="yolov8"]');
    await app.waitFrame('settings', `document.querySelector('.tab.active[data-value="models"]')`);
    const info = await app.frame('settings', `({ text: document.querySelector('.popup-body').innerText, others: /YOLO11|YOLO26|YOLOv9/.test([...document.querySelectorAll('.model-catalogue ~ .model-list .model-name small')].map((e) => e.textContent).join(' ')) })`);
    assert.match(info.text, /YOLOv8n/, 'the YOLOv8 models are listed');
    assert.equal(info.others, false, 'only YOLOv8 models');
    assert.equal(await W(app, 'w.state.settings.modelFilterFamily'), 'yolov8');
    await W(app, `(a.updateSettings({ modelFilterFamily: 'all' }), 1)`);
    await closeFrames(app);
    await noError(app, 'family');
  } },

  ...['detect', 'segment', 'pose', 'classify', 'obb'].map((task) => ({ group: 'Demos', name: `${task}: the bundled model finds what it should on the sample picture`, async run(app) {
    const r = await demo(app, task);
    assert.equal(r?.task, task);
    if (task === 'classify') assert.equal(r.top, 5, 'top-5 classes');
    else assert.ok(r.n >= 1, `objects found: ${r.n}`);
    const panel = await app.main.eval(`document.querySelector('#right-panel')?.innerText ?? ''`);
    assert.ok(panel.length > 20, 'the right panel lists the result');
    await noError(app, task);
  } })),
  { group: 'Demos', name: 'classic models (YOLO11, NMS) give the same kind of result as end-to-end ones', async run(app) {
    const r = await demo(app, 'classic');
    assert.equal(r?.task, 'detect');
    assert.ok(r.n >= 3, `objects: ${r.n}`);
    assert.match(await W(app, 'w.engine.name'), /yolo11n/);
    assert.equal(await W(app, 'w.engine.model.layout'), 'classic');
  } },

  { group: 'Views', name: 'every view opens from its tab (a real click) without errors and without clipped content, its content aligned, in Korean and English', async run(app) {
    await demo(app, 'detect');
    const problems = [];
    for (const language of ['ko', 'en']) {
      await W(app, `(a.updateSettings({ language: '${language}' }), 1)`);
      for (const id of VIEWS) {
        await app.main.click(`[data-view-tab="${id}"]`);
        await viewIs(app, id);
        await settled(app);
        await sleep(300);
        assert.equal(await W(app, 'w.state.settings.view'), id);
        problems.push(...(await layoutProblems(app, id)).map((x) => `${language} ${x}`));
        problems.push(...(await app.main.eval(VIEW_CHECK)).map((x) => `${language} ${id}: ${x}`));
        await noError(app, id);
      }
    }
    await W(app, `(a.updateSettings({ language: 'ko' }), 1)`);
    assert.deepEqual(problems, []);
  } },
  { group: 'Views', name: 'training and model export say they need the desktop app', async run(app) {
    for (const id of ['train', 'export']) {
      await showView(app, id);
      assert.ok(await app.main.eval(`Boolean(document.querySelector('[data-view-tab="${id}"] .tab-badge'))`), `${id}: the tab is marked`);
      const text = await app.main.eval(`document.querySelector('#view-host').textContent`);
      assert.match(text, /데스크톱|desktop/i, `${id}: says why`);
    }
  } },
  { group: 'Views', name: 'validation on the bundled coco8: mAP50 > 0.5, confusion matrix and curves', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'validate');
    await click(app, '#toolbar [data-command="run"]');
    await app.main.waitFor(`!document.querySelector('#toolbar [data-command="stop"]:not([disabled])') && document.querySelectorAll('#view-host .metric-card').length > 0`, { timeout: 180000, message: 'validation ends' });
    const info = await app.main.eval(`(() => {
      const cards = [...document.querySelectorAll('#view-host .metric-card')].map((c) => c.innerText.replace(/\\s+/g, ' '));
      return { cards, charts: document.querySelectorAll('#view-host figure.chart, #view-host canvas').length };
    })()`);
    const map50 = info.cards.map((c) => /mAP50\s+([\d.]+)/.exec(c)?.[1]).find(Boolean);
    assert.ok(Number(map50) > 0.5, `mAP50 ${map50} (${info.cards.join(' | ')})`);
    assert.ok(info.charts >= 2, `charts: ${info.charts}`);
    await sleep(300);
    assert.deepEqual(await app.main.eval(VIEW_CHECK), [], 'the results line up');
    await noError(app, 'validate');
  } },
  { group: 'Views', name: 'benchmark: a timing table for the loaded model', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'benchmark');
    await click(app, '#toolbar [data-command="run"]');
    await app.main.waitFor(`!document.querySelector('#toolbar [data-command="stop"]:not([disabled])') && Boolean(document.querySelector('#view-host .data-table tbody tr'))`, { timeout: 240000, message: 'the benchmark ends' });
    assert.ok(await app.main.eval(`document.querySelectorAll('#view-host .data-table tbody tr').length`) >= 1);
    await sleep(300);
    assert.deepEqual(await app.main.eval(VIEW_CHECK), [], 'the results line up');
    await noError(app, 'benchmark');
  } },
  { group: 'Views', name: 'batch: the sample pictures one after another', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'batch');
    await click(app, '#view-host [data-act="clear"]').catch(() => {});
    await click(app, '#view-host [data-act="addSamples"]');
    await sleep(500);
    await click(app, '#toolbar [data-command="run"]');
    await app.main.waitFor(`document.querySelectorAll('#view-host .batch-item.done').length >= 3`, { timeout: 120000, message: 'three pictures done' });
    await noError(app, 'batch');
  } },
  { group: 'Views', name: 'compare: two models side by side on the current picture', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'compare');
    await click(app, '#toolbar [data-command="run"]');
    await app.main.waitFor(`document.querySelectorAll('#view-host .compare-foot .metric, #view-host .compare-foot [data-metric], #view-host .compare-stage canvas').length >= 2 && !window.__myyoloworks.state.busy`, { timeout: 120000, message: 'both sides drawn' });
    await sleep(500);
    assert.deepEqual(await layoutProblems(app, 'compare'), []);
    await noError(app, 'compare');
  } },
  { group: 'Views', name: 'loading a model or opening a picture never runs it: only the Run button does; Before the run clears the result', async run(app) {
    await demo(app, 'detect');
    await W(app, `a.loadModelKey('bundled:yolo11n').then(() => 1)`);
    await app.main.waitFor(`window.__myyoloworks.engine.name === 'yolo11n.onnx' && !window.__myyoloworks.state.loadingModel`, { timeout: 60000, message: 'YOLO11n is loaded' });
    await sleep(1500);
    assert.equal(await results(app), null, 'no result after loading: the old model\'s result is gone and nothing ran');
    await click(app, '#toolbar [data-command="run"]');
    await app.main.waitFor(`(window.__myyoloworks.views().image?.output?.result?.detections?.length ?? 0) > 0 && !window.__myyoloworks.state.busy`, { timeout: 60000, message: 'Run shows the new model\'s result' });
    // Before the run: the toolbar button takes the result away; the View menu has the same item.
    const button = '#toolbar [data-command="clearResult"]';
    assert.equal(await app.main.eval(`document.querySelector('${button}')?.disabled`), false, 'the toolbar button is there and on with a result');
    assert.ok(await W(app, `w.menus.MENUS.view.includes('clearResult') && w.menus.enabled('clearResult')`), 'the View menu has Before the run');
    await app.main.click(button);
    await sleep(300);
    assert.equal(await results(app), null, 'the result is gone: the picture as before the run');
    assert.equal(await app.main.eval(`document.querySelector('${button}').disabled`), true, 'nothing more to take away');
    // Opening a picture does not run the model either.
    await W(app, `a.openPicture(w.views().image.ref).then(() => 1)`);
    await sleep(1500);
    assert.equal(await results(app), null, 'a picture just opened has no result until Run');
    await noError(app, 'model load');
  } },
  { group: 'Views', name: 'dataset: the bundled coco8 with its labels', async run(app) {
    await showView(app, 'dataset');
    await app.main.eval(`(() => { const s = document.querySelector('#view-host [data-setting="datasetPick"]'); s.value = 'coco8'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await app.main.waitFor(`/coco8/.test(document.querySelector('#view-host').textContent) && document.querySelectorAll('#view-host canvas, #view-host img').length > 0`, { timeout: 30000, message: 'coco8 shown' });
    await sleep(500);
    await noError(app, 'dataset');
  } },

  { group: 'Video', name: 'a web address: an MJPEG camera that allows other pages is read and detected; one that does not, and RTSP, say why', async run(app) {
    await demo(app, 'detect');
    await showView(app, 'video');
    const media = await startMediaServer();
    const errorText = () => app.main.eval(`(() => { const f = document.querySelector('.web-popup-error iframe'); return f ? f.contentDocument?.body?.innerText ?? '' : ''; })()`);
    try {
      await W(app, `w.views().video.openAddress(${JSON.stringify(media.url('/mjpeg?cors=1'))}).then(() => 1)`);
      // Opened, shown, and nothing detected until Run.
      await sleep(1500);
      assert.deepEqual(await W(app, `(() => { const v = w.views().video; return { kind: v.kind, frames: v.frames, output: Boolean(v.output) }; })()`), { kind: 'address', frames: 0, output: false }, 'opening a stream does not run the model');
      await W(app, `w.views().video.start().then(() => 1)`);
      await app.main.waitFor(`(() => { const v = window.__myyoloworks.views().video; return v.kind === 'address' && v.feed?.kind === 'mjpeg' && v.frames >= 3 && (v.output?.result?.detections?.length ?? 0) > 0; })()`, { timeout: 60000, message: 'frames from the camera are detected' });
      await W(app, `(w.views().video.act('stop'), 1)`);
      await noError(app, 'MJPEG camera');
      for (const [address, words] of [[media.url('/mjpeg'), /CORS|허용|allow/i], ['rtsp://127.0.0.1:9/none', /데스크톱|desktop/i]]) {
        await W(app, `(w.views().video.openAddress(${JSON.stringify(address)}), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('.web-popup-error iframe')?.contentDocument?.body?.innerText)`, { timeout: 20000, message: `an error for ${address}` });
        assert.match(await errorText(), words, address);
        await closeFrames(app);
        assert.equal(await W(app, 'w.views().video.hasSource()'), false, 'nothing is left open');
      }
      app.main.errors.splice(0);
    } finally {
      await media.close();
    }
  } },
  { group: 'Video', name: "the toolbar's Open list offers a file, a web address, a camera and the screen", async run(app) {
    await showView(app, 'video');
    const items = await app.main.eval(`window.__myyoloworks.menus.SUBMENUS.open.items.filter((i) => typeof i === 'string')`);
    for (const id of ['openVideo', 'openAddress', 'openCamera', 'openScreen']) assert.ok(items.includes(id), id);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#toolbar [data-command="openMenu"]'))`), 'the Open list arrow is on the toolbar');
    await app.main.eval(`(window.__myyoloworks.run('openAddress'), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('.web-popup-prompt iframe')?.contentDocument?.querySelector('input[type=text]'))`, { timeout: 8000, message: 'the address prompt' });
    assert.ok(await app.main.eval(`Boolean(document.querySelector('.web-popup-prompt iframe').contentDocument.querySelector('datalist option'))`), 'the last addresses are offered');
    await closeFrames(app);
    await noError(app, 'video sources');
  } },

  { group: 'Panels', name: 'every side panel tab draws with its rows lined up; the panels hide and come back', async run(app) {
    await demo(app, 'detect');
    const tabs = await app.main.eval(`[...document.querySelectorAll('[data-panel-tab]')].map((b) => b.dataset.panelTab)`);
    assert.ok(tabs.length >= 4, `panel tabs: ${tabs.join(', ')}`);
    const problems = [];
    for (const tab of tabs) {
      await click(app, `[data-panel-tab="${tab}"]`);
      await sleep(200);
      assert.ok(await app.main.eval(`document.querySelector('[data-panel-tab="${tab}"]').classList.contains('active')`), tab);
      for (const p of await app.main.eval(PANEL_CHECK)) problems.push(`${tab}: ${p}`);
      await noError(app, tab);
    }
    assert.deepEqual([...new Set(problems)], [], 'the panels line up');
    for (const key of ['showLeftPanel', 'showRightPanel', 'showBottomPanel']) {
      await W(app, `(a.updateSettings({ ${key}: false }), 1)`);
      await sleep(150);
      await W(app, `(a.updateSettings({ ${key}: true }), 1)`);
      await sleep(150);
    }
    assert.ok(await app.main.eval(`['#left-panel', '#right-panel'].every((s) => document.querySelector(s)?.getClientRects().length)`), 'the panels are back');
  } },

  { group: 'Panels', name: 'left panel lists: Select all and Deselect all for the classes and for the drawing switches', async run(app) {
    await demo(app, 'detect');
    const count = () => W(app, 'w.views().image?.output?.result?.detections?.length ?? 0');
    const before = await count();
    assert.ok(before > 0, 'the demo finds something');
    await click(app, '[data-panel-tab="left:classes"]');
    await sleep(200);
    for (const act of ['on', 'off', 'found']) assert.ok(await app.main.eval(`Boolean(document.querySelector('#left-panel [data-class-all="${act}"]'))`), `class button ${act}`);
    await click(app, '#left-panel [data-class-all="off"]');
    await app.main.waitFor(`(window.__myyoloworks.views().image?.output?.result?.detections?.length ?? -1) === 0`, { timeout: 20000, message: 'Deselect all leaves no class' });
    assert.equal(await app.main.eval(`document.querySelectorAll('#left-panel [data-class-toggle]:checked').length`), 0, 'every class box is clear');
    await click(app, '#left-panel [data-class-all="on"]');
    await app.main.waitFor(`(window.__myyoloworks.views().image?.output?.result?.detections?.length ?? 0) === ${before}`, { timeout: 20000, message: 'Select all brings every class back' });
    assert.equal(await app.main.eval(`document.querySelectorAll('#left-panel [data-class-toggle]:not(:checked)').length`), 0, 'every class box is ticked');
    await click(app, '[data-panel-tab="left:params"]');
    await sleep(200);
    const switches = `[...document.querySelectorAll('#left-panel .toggle-grid input.switch')]`;
    await click(app, '#left-panel [data-show-all="off"]');
    await app.main.waitFor(`${switches}.every((x) => !x.checked)`, { timeout: 5000, message: 'Deselect all turns every switch off' });
    await click(app, '#left-panel [data-show-all="on"]');
    await app.main.waitFor(`${switches}.length >= 9 && ${switches}.every((x) => x.checked)`, { timeout: 5000, message: 'Select all turns every switch on' });
    assert.deepEqual(await app.main.eval(PANEL_CHECK), [], 'the buttons line up');
    await noError(app, 'select buttons');
  } },

  { group: 'Documents', name: 'the guide: text size, language and print at the top, and print in the program\'s print window', async run(app) {
    // The guide as a frame in the main page (as the tutorial shows it): its print goes to the main page.
    await app.main.eval(`(() => { const f = document.createElement('iframe'); f.id = 'test-guide'; f.src = 'index.html?viewer=guide'; f.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:700px;z-index:9999;border:0'; document.body.append(f); return 1; })()`);
    const inGuide = (expression) => app.main.eval(`(() => { const f = document.getElementById('test-guide'); const w = f.contentWindow; const d = f.contentDocument; return ((window, document) => (${expression}))(w, d); })()`);
    try {
      await app.main.waitFor(`Boolean(document.getElementById('test-guide')?.contentDocument?.querySelector('.viewer-frame')?.contentDocument?.querySelector('main h2'))`, { timeout: 20000, message: 'the guide is shown' });
      const bar = await inGuide(`({ font: Boolean(document.querySelector('.viewer-font [data-viewer="font-larger"]')), langs: document.querySelectorAll('[data-viewer="lang"]').length, print: Boolean(document.querySelector('[data-viewer="print"]')) })`);
      assert.deepEqual(bar, { font: true, langs: 2, print: true }, 'text size, both languages and print in the top bar');
      assert.ok(await inGuide(`document.querySelector('.viewer-frame').contentDocument.images.length >= 10`), 'the guide has its pictures');
      await inGuide(`(document.querySelector('[data-viewer="print"]').click(), 1)`);
      await app.waitFrame('print', `document.querySelectorAll('.print-sheet .print-page-html').length > 3 && document.querySelectorAll('.preview-stage .print-page-html').length === 1`, 40000);
      assert.deepEqual(await app.frame('print', ALIGN_CHECK), [], 'the print window lines up');
      await closeFrames(app);
    } finally {
      await app.main.eval(`(document.getElementById('test-guide')?.remove(), 1)`);
    }
    await noError(app, 'guide print');
  } },

  { group: 'Menus', name: 'every menu of the menu bar opens with icons on its items and closes', async run(app) {
    await demo(app, 'detect');
    for (const id of ['file', 'view', 'model', 'tools', 'help']) {
      await W(app, `(a.openMenubarMenu('${id}'), 1)`);
      await app.waitFrame('menu', `document.querySelectorAll('.menu-item').length > 2`);
      const info = await app.frame('menu', `({ items: document.querySelectorAll('.menu-item').length, bare: [...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('svg')).map((i) => i.innerText.trim()) })`);
      assert.deepEqual(info.bare, [], `${id}: every item has its icon`);
      await closeFrames(app);
    }
    await noError(app, 'menus');
  } },

  { group: 'Popups', name: 'Settings: every tab draws, its rows line up and nothing is cut off', async run(app) {
    await startPage(app);
    const problems = [];
    for (const tab of SETTINGS_TABS) {
      await W(app, `(a.openSettings('${tab}'), 1)`);
      await app.waitFrame('settings', `document.querySelector('.tab.active[data-value="${tab}"]')`);
      await sleep(250);
      for (const p of await app.frame('settings', ALIGN_CHECK)) problems.push(`${tab}: ${p}`);
      for (const p of await app.frame('settings', CLIP_CHECK)) problems.push(`${tab}: clipped ${p}`);
      await closeFrames(app);
      await noError(app, tab);
    }
    assert.deepEqual(problems, []);
  } },
  { group: 'Popups', name: 'Settings › Packages on the web: says the packages belong to the desktop app', async run(app) {
    await W(app, `(a.openSettings('packages'), 1)`);
    await app.waitFrame('settings', `document.querySelector('.tab.active[data-value="packages"]')`);
    assert.match(await app.frame('settings', `document.querySelector('.popup-body').innerText`), /데스크톱|desktop/i);
    await closeFrames(app);
  } },
  { group: 'Popups', name: 'About: version, ONNX Runtime and author', async run(app) {
    await W(app, `(w.commands.about.run(), 1)`);
    await app.waitFrame('about', `document.querySelector('.about-version')`);
    const text = await app.frame('about', `document.querySelector('.popup').innerText`);
    assert.ok(text.includes(VERSION), 'version');
    assert.match(text, /SHKWON/);
    await closeFrames(app);
  } },
  { group: 'Popups', name: 'Print: its own window with the result picture (not printed here)', async run(app) {
    await demo(app, 'detect');
    await W(app, `(w.commands.print.run(), 1)`);
    await app.waitFrame('print', `document.querySelector('.print-view, .print-preview')`);
    assert.ok(await app.frame('print', `Boolean(document.querySelector('.preview-stage svg image, .preview-stage img'))`), 'the picture');
    await closeFrames(app);
    await noError(app, 'print');
  } },

  { group: 'Look', name: 'language: Korean ↔ English everywhere, with flags on the language buttons', async run(app) {
    await startPage(app);
    await W(app, `(a.updateSettings({ language: 'en' }), 1)`);
    await sleep(400);
    assert.match(await app.main.eval(`document.querySelector('#menubar, #toolbar').innerText`), /File|Model/);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('[data-command="language"] svg, [data-command="language"] .flag'))`), 'the language button shows a flag');
    await W(app, `(a.updateSettings({ language: 'ko' }), 1)`);
    await sleep(400);
    assert.match(await app.main.eval(`document.querySelector('#menubar, #toolbar').innerText`), /파일|모델/);
  } },
  { group: 'Look', name: 'dark and light themes', async run(app) {
    for (const theme of ['dark', 'light']) {
      await W(app, `(a.updateSettings({ theme: '${theme}' }), 1)`);
      await sleep(250);
      assert.equal(await app.main.eval(`document.documentElement.dataset.theme`), theme);
    }
  } },
  { group: 'Look', name: 'the toolbar is never cut off, its buttons share one line, every icon centred (the theme arrow too)', async run(app) {
    await demo(app, 'detect');
    const info = await app.main.eval(`(() => { const t = document.querySelector('#toolbar'); const kids = [...t.querySelectorAll('.tool-button')].filter((b) => b.getClientRects().length); const r = t.getBoundingClientRect(); return { overflow: t.scrollWidth - t.clientWidth, outside: kids.filter((b) => b.getBoundingClientRect().right > r.right + 1).length, rows: new Set(kids.map((b) => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2))).size }; })()`);
    assert.ok(info.overflow <= 0 && info.outside === 0, JSON.stringify(info));
    assert.equal(info.rows, 1, 'one line of buttons');
    assert.deepEqual(await app.main.eval(ICON_CENTER), [], 'every icon in the middle of its button');
  } },
];
