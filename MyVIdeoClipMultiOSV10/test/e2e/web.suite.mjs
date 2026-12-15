// Web build end-to-end cases (headless Edge/Chrome, popups are frames in the page): document tabs,
// the panels' own fold buttons, measured alignment of every panel in both languages, and the samples.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';

const ALIGN = fs.readFileSync(path.join(root, 'test', 'align.mjs'), 'utf8').replace('export function', 'function');
const W = (app, body) => app.main.eval(`(async () => { const w = window.__myvideoclip; const a = w.actions; const api = w.api; ${body} })()`);
const noError = async (app, where) => assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, `${where}: no error popup`);
const tabs = (app) => W(app, 'return api.tabs;');

/** One empty tab on the editor screen, Korean, every panel open; "save changes?" answers "discard". */
async function fresh(app, language = 'ko') {
  await W(app, `
    await w.popups.closeAll();
    if (!w.__stubbed) { const open = w.popups.open.bind(w.popups); w.popups.open = (k, x, o) => (k === 'confirm' ? Promise.resolve({ choice: 'discard' }) : open(k, x, o)); w.__stubbed = true; }
    while (api.tabs.length > 1 || api.tabs[0].name) await api.closeTab();
    a.updateSettings({ language: '${language}', showLeftPanel: true, showRightPanel: true, showBottomPanel: true, screenTransition: 'none', popupTransition: 'none' });
    a.showStartPage(false);
    return 1;`);
  await sleep(300);
}

async function openSample(app, id, wait = 1500) {
  await W(app, `a.openSample('${id}'); return 1;`);
  await sleep(wait);
}

/** Alignment problems of the regions named, measured in the page (test/align.mjs). */
const problems = (app, selector) => app.main.eval(`(() => { ${ALIGN}; return alignmentProblems(${JSON.stringify(selector)}); })()`);

async function alignedEverywhere(app, language) {
  await fresh(app, language);
  await openSample(app, 'brandPromo', 2500);
  const found = [];
  const check = async (label, selector) => { for (const p of await problems(app, selector)) found.push(`${label}: ${p}`); };
  const rails = await W(app, `return (await import('/src/ui/library.js')).RAIL_IDS;`);
  for (const rail of rails) {
    await W(app, `a.railOpen('${rail}'); return 1;`);
    await sleep(250);
    await check(`left ${rail}`, '#left-panel .lib-rail');
    await check(`left ${rail}`, '#left-panel .lib-body');
  }
  for (const region of ['#timeline-host', '#preview-host', '#tabs', '#toolbar']) await check(region, region);
  const types = await W(app, 'return [...new Set(w.state.doc.project.clips.map((c) => c.type))];');
  for (const type of types) {
    const tabList = await W(app, `const c = w.state.doc.project.clips.find((x) => x.type === '${type}'); a.select([c.id]); a.seek(c.start + 0.1); return (await import('/src/ui/inspector.js')).tabsFor(c);`);
    for (const tab of tabList) {
      await W(app, `api.updateSettings({ rightRail: '${tab}' }, { quiet: true }); api.renderAll(); return 1;`);
      await sleep(150);
      for (const part of ['.ins-head', '.ins-tabs', '.ins-body']) await check(`right ${type}/${tab}`, `#right-panel ${part}`);
    }
  }
  // Folded: the rails and the timeline bar.
  await W(app, 'a.updateSettings({ showLeftPanel: false, showRightPanel: false, showBottomPanel: false }); return 1;');
  await sleep(300);
  for (const region of ['#left-panel', '#right-panel', '#timeline-bar']) await check(`folded ${region}`, region);
  // An empty tab.
  await W(app, 'api.newTab(); return 1;');
  await sleep(300);
  await check('empty tab', '#empty-tab');
  await check('tabs', '#tabs');
  assert.deepEqual(found, [], found.slice(0, 12).join('\n'));
}

export const cases = [
  {
    group: 'tabs', name: 'a sample opens in the empty first tab, + adds an empty tab with the start buttons in the middle',
    run: async (app) => {
      await fresh(app);
      await openSample(app, 'brandPromo');
      let list = await tabs(app);
      assert.equal(list.length, 1);
      assert.ok(list[0].name, 'the first tab holds the sample');
      await app.main.eval(`document.querySelector('#tabs .tab-add').click(); 1`);
      await sleep(400);
      list = await tabs(app);
      assert.equal(list.length, 2);
      assert.equal(list[1].active, true);
      assert.equal(list[1].name, null, 'the new tab is empty');
      const hero = await app.main.eval(`(() => { const box = document.querySelector('#empty-tab').getBoundingClientRect(); const hero = document.querySelector('.empty-tab-hero').getBoundingClientRect(); return { dx: Math.abs((box.left + box.right) / 2 - (hero.left + hero.right) / 2), dy: Math.abs((box.top + box.bottom) / 2 - (hero.top + hero.bottom) / 2), buttons: document.querySelectorAll('.empty-tab-actions .button').length, icon: Boolean(document.querySelector('.empty-tab-icon')) }; })()`);
      assert.ok(hero.dx < 2 && hero.dy < 2, `centred (${hero.dx}, ${hero.dy})`);
      assert.equal(hero.buttons, 6);
      assert.ok(hero.icon);
      await noError(app, 'new tab');
    },
  },
  {
    group: 'tabs', name: '+ then < > sit at the right end of the tab row, in that order',
    run: async (app) => {
      const xs = await app.main.eval(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const bar = r('#tabs'); return { add: r('#tabs .tab-add').left, prev: r('#tabs [data-command="prevTab"]').left, next: r('#tabs [data-command="nextTab"]').left, right: bar.right, lastTab: [...document.querySelectorAll('#tabs .tab')].at(-1).getBoundingClientRect().right }; })()`);
      assert.ok(xs.lastTab < xs.add && xs.add < xs.prev && xs.prev < xs.next, JSON.stringify(xs));
      assert.ok(xs.right - xs.next < 60, 'at the right end');
    },
  },
  {
    group: 'tabs', name: 'each tab keeps its own video and time; < > step through the tabs',
    run: async (app) => {
      await openSample(app, 'audioMix');
      await W(app, 'a.seek(4); return 1;');
      await W(app, 'api.newTab(); return 1;');
      await openSample(app, 'effects');
      let list = await tabs(app);
      assert.deepEqual(list.map((x) => x.active), [false, false, true]);
      await app.main.eval(`document.querySelectorAll('#tabs .tab')[1].click(); 1`);
      await sleep(500);
      const second = await W(app, 'return { name: api.tabs[1].name, time: w.preview().player.time };');
      assert.ok(second.name);
      assert.ok(Math.abs(second.time - 4) < 0.05, `time kept (${second.time})`);
      await app.main.eval(`document.querySelector('#tabs [data-command="prevTab"]').click(); 1`);
      await sleep(400);
      list = await tabs(app);
      assert.equal(list[0].active, true);
      await app.main.eval(`document.querySelector('#tabs [data-command="nextTab"]').click(); 1`);
      await sleep(400);
      assert.equal((await tabs(app))[1].active, true);
      await noError(app, 'tab switching');
    },
  },
  {
    group: 'tabs', name: 'closing tabs: the next one shows; the last tab stays, empty',
    run: async (app) => {
      await app.main.eval(`document.querySelector('#tabs .tab.active .tab-close').click(); 1`);
      await sleep(500);
      let list = await tabs(app);
      assert.equal(list.length, 2);
      assert.equal(list.filter((x) => x.active).length, 1);
      await W(app, 'await api.closeTab(); await api.closeTab(); return 1;');
      await sleep(400);
      list = await tabs(app);
      assert.equal(list.length, 1);
      assert.equal(list[0].name, null);
      assert.equal(await app.main.eval(`!document.querySelector('#empty-tab').hidden`), true, 'the empty tab shows');
    },
  },
  {
    group: 'panels', name: 'left, right and bottom panels fold and unfold with their own buttons',
    run: async (app) => {
      await fresh(app);
      await openSample(app, 'brandPromo');
      const state = () => W(app, 'const s = w.state.settings; return [s.showLeftPanel, s.showRightPanel, s.showBottomPanel];');
      const pos = await app.main.eval(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const rail = r('#left-panel .lib-rail'); const first = r('#left-panel .lib-rail > :first-child'); return { leftTop: first.top - rail.top, firstIsFold: document.querySelector('#left-panel .lib-rail > :first-child').classList.contains('panel-collapse') }; })()`);
      assert.ok(pos.firstIsFold && pos.leftTop < 12, 'the fold button heads the left rail');
      for (const sel of ['#left-panel .panel-collapse', '#right-panel .panel-collapse', '.tl-fold .panel-collapse']) await app.main.eval(`document.querySelector('${sel}').click(); 1`);
      await sleep(400);
      assert.deepEqual(await state(), [false, false, false]);
      assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('#timeline-bar')).display !== 'none'`), true, 'the folded timeline keeps a bar');
      const rails = await app.main.eval(`(() => { const w = (s) => Math.round(document.querySelector(s).getBoundingClientRect().width); return { left: w('#left-panel'), right: w('#right-panel'), names: [...document.querySelectorAll('#right-panel .ins-tab > span')].filter((n) => n.getClientRects().length).length }; })()`);
      assert.equal(rails.right, rails.left, 'the folded right panel is a rail as wide as the left one');
      assert.equal(rails.names, 0, 'the folded right rail shows icons only');
      for (const sel of ['#left-panel .panel-collapse', '#right-panel .panel-collapse', '#timeline-bar .panel-collapse']) await app.main.eval(`document.querySelector('${sel}').click(); 1`);
      await sleep(400);
      assert.deepEqual(await state(), [true, true, true]);
    },
  },
  {
    group: 'panels', name: 'the title row panel toggles sit just left of the window buttons',
    run: async (app) => {
      const order = await app.main.eval(`[...document.querySelector('#menubar').children].map((e) => e.className.split(' ')[0])`);
      const at = order.indexOf('title-panel-toggles');
      assert.ok(at > 0, 'the toggles are in the title row');
      assert.ok(order.slice(at + 1).every((c) => c === 'window-controls'), order.join(' '));
    },
  },
  {
    group: 'preview', name: 'the preview clock keeps the time after a language change',
    run: async (app) => {
      await W(app, 'a.seek(3); a.updateSettings({ language: "en" }); return 1;');
      await sleep(400);
      const shown = await app.main.eval(`document.querySelector('#pv-now').textContent`);
      await W(app, 'a.updateSettings({ language: "ko" }); return 1;');
      assert.match(shown, /0:03/);
    },
  },
  { group: 'align', name: 'every panel, tab and popup-free view lines up (Korean)', run: (app) => alignedEverywhere(app, 'ko') },
  { group: 'align', name: 'every panel, tab and popup-free view lines up (English)', run: (app) => alignedEverywhere(app, 'en') },
  {
    group: 'samples', name: 'every sample project opens in a tab without an error',
    run: async (app) => {
      await fresh(app);
      const ids = await W(app, 'return (await import("/src/domain/samples.js")).SAMPLE_PROJECTS.map((s) => s.id);');
      assert.ok(ids.length >= 10);
      for (const id of ids) {
        await openSample(app, id, 600);
        await noError(app, id);
      }
      assert.equal((await tabs(app)).length, ids.length, 'one tab each');
      await fresh(app);
    },
  },
];
