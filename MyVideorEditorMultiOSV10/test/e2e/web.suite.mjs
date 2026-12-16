// Web build end-to-end cases (headless Edge/Chrome, popups are frames in the page): document tabs,
// the panels' own fold buttons, measured alignment of every panel in both languages, and the samples.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';

const ALIGN = fs.readFileSync(path.join(root, 'test', 'align.mjs'), 'utf8').replace('export function', 'function');
export const W = (app, body) => app.main.eval(`(async () => { const w = window.__myvideoeditor; const a = w.actions; const api = w.api; ${body} })()`, 240000);
export const noError = async (app, where) => assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, `${where}: no error popup`);
const tabs = (app) => W(app, 'return api.tabs;');

/** One empty tab on the editor screen, Korean, every panel open; "save changes?" answers "discard". */
export async function fresh(app, language = 'ko') {
  await W(app, `
    await w.popups.closeAll();
    if (!w.__stubbed) { const open = w.popups.open.bind(w.popups); w.popups.open = (k, x, o) => (k === 'confirm' ? Promise.resolve({ choice: x?.buttons?.some((b) => b.id === 'get') ? 'get' : 'discard' }) : open(k, x, o)); w.__stubbed = true; }
    while (api.tabs.length > 1 || api.tabs[0].name || api.tabs[0].tool) await api.closeTab();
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
export const problems = (app, selector) => app.main.eval(`(() => { ${ALIGN}; return alignmentProblems(${JSON.stringify(selector)}); })()`);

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
  for (const region of ['#left-panel', '#right-panel', '.pv-transport']) await check(`folded ${region}`, region);
  // An empty tab.
  await W(app, 'api.newTab(); return 1;');
  await sleep(300);
  await check('empty tab', '#empty-tab');
  await check('tabs', '#tabs');
  assert.deepEqual(found, [], found.slice(0, 12).join('\n'));
}

/** Every Settings tab fits its window: nothing runs past the bottom (it would need scrolling) or the sides. */
async function settingsFit(app, language) {
  await fresh(app, language);
  const ai = await W(app, 'return JSON.stringify(w.state.settings.ai);');
  // The AI tab at its longest: a server that asks for a key, and speech recognition on that server.
  await W(app, `a.updateSettings({ ai: { ...w.state.settings.ai, provider: 'compatible', speechEngine: 'server' } }); w.run('settings'); return 1;`);
  let page = null;
  const inPopup = async (expression) => {
    if (app.frame) return app.frame('settings', expression);
    page ??= await app.popup('settings');
    return page.eval(expression);
  };
  const found = [];
  try {
    if (app.waitFrame) await app.waitFrame('settings', `document.querySelector('[role=tab]')`);
    const count = await inPopup(`document.querySelectorAll('[role=tab]').length`);
    assert.ok(count >= 10, `the settings tabs (${count})`);
    for (let i = 0; i < count; i += 1) {
      await inPopup(`(document.querySelectorAll('[role=tab]')[${i}].click(), 1)`);
      await sleep(350);
      const r = await inPopup(`(() => { const b = document.querySelector('.popup-body'); const tab = document.querySelectorAll('[role=tab]')[${i}].textContent.trim(); return { tab, tall: b.scrollHeight - b.clientHeight, wide: b.scrollWidth - b.clientWidth }; })()`);
      if (r.tall > 1) found.push(`${language} ${r.tab}: ${r.tall} px below the window`);
      if (r.wide > 1) found.push(`${language} ${r.tab}: ${r.wide} px past the side`);
    }
  } finally {
    page?.close();
    await W(app, `await w.popups.closeAll(); a.updateSettings({ ai: ${ai} }); return 1;`);
  }
  assert.deepEqual(found, [], found.join('\n'));
}

/**
 * The user's guide prints through the print window: a window of its own (an OS window owned by the guide's
 * window on the desktop, a frame on the web) with the printer and the page setup, and the guide laid out in
 * pages that follow the paper and orientation. Print itself is never pressed (it would print).
 */
async function guidePrint(app) {
  await fresh(app, 'ko');
  await W(app, `localStorage.removeItem('myvideoeditor.print'); return 1;`);
  const desktop = !app.frame;
  let doc = null;
  let page = null;
  const inPrint = async (expression) => {
    if (!desktop) return app.frame('print', expression);
    page ??= await app.popup('print', 20000);
    return page.eval(expression);
  };
  const aligned = (selector) => (desktop
    ? inPrint(`(() => { ${ALIGN}; return alignmentProblems(${JSON.stringify(selector)}); })()`)
    : app.main.eval(`document.querySelector('.web-popup-print iframe').contentWindow.eval(${JSON.stringify(`(() => { ${ALIGN}; return alignmentProblems(${JSON.stringify(selector)}); })()`)})`));
  const preview = () => inPrint(`(() => { const P = window.__myvideoeditorPopup.state.print; const d = document.querySelector('.print-frame').contentDocument; const s = d.querySelector('.pv-sheet'); const r = s?.getBoundingClientRect(); const h2 = d.querySelector('.pv-sheet h2');
    return { pages: P?.pages ?? 0, busy: Boolean(P?.busy), layouts: P?.layouts ?? 0, sheets: d.querySelectorAll('.pv-sheet').length, wide: r ? r.width > r.height : null,
      sheetStyled: s ? getComputedStyle(s).position === 'relative' && getComputedStyle(s.querySelector('.pv-area')).overflow === 'hidden' : false,
      docStyled: h2 ? d.defaultView.getComputedStyle(h2).borderBottomStyle === 'solid' : false,
      images: [...d.querySelectorAll('.pv-sheet img')].every((img) => img.complete && img.naturalWidth > 0), lazy: d.querySelectorAll('img[loading="lazy"]').length }; })()`);
  const settled = async (more = () => true, timeout = 30000) => {
    const end = Date.now() + timeout;
    let last = null;
    while (Date.now() < end) {
      last = await preview().catch(() => null);
      if (last && !last.busy && last.pages >= 1 && last.sheets === last.pages && more(last)) return last;
      await sleep(250);
    }
    throw new Error(`the preview did not settle: ${JSON.stringify(last)}`);
  };
  try {
    // The guide's window and its Print button.
    if (desktop) {
      await W(app, `await a.openDocWindow('guide'); return 1;`);
      doc = await new Page(await waitTarget(app.port, (item) => item.title === 'doc-guide', 20000)).open();
      await doc.waitFor(`Boolean(window.__myvideoeditorViewer && document.querySelector('[data-viewer="print"]') && document.querySelector('.viewer-frame').contentDocument?.querySelector('h2'))`, { timeout: 20000 });
      await doc.eval(`(document.querySelector('[data-viewer="print"]').click(), 1)`);
      page = await app.popup('print', 20000);
    } else {
      await W(app, `w.popups.inline = true; try { await a.openDocWindow('guide'); } finally { w.popups.inline = false; } return 1;`);
      await app.main.waitFor(`(() => { const f = document.querySelector('.web-popup-doc-guide iframe'); return Boolean(f?.contentWindow?.__myvideoeditorViewer && f.contentDocument.querySelector('[data-viewer="print"]') && f.contentDocument.querySelector('.viewer-frame')?.contentDocument?.querySelector('h2')); })()`, { timeout: 20000 });
      await app.main.eval(`(document.querySelector('.web-popup-doc-guide iframe').contentDocument.querySelector('[data-viewer="print"]').click(), 1)`);
      await app.waitFrame('print', `document.querySelector('.print-window')`, 20000);
    }
    // A window of its own, apart from the guide's.
    if (desktop) {
      const titles = (await app.targets()).map((item) => item.title);
      assert.ok(titles.includes('popup-print') && titles.includes('doc-guide'), titles.join(', '));
      if (process.platform === 'win32') {
        const windows = await app.windowInfo();
        const guide = windows.find((item) => item.visible && item.title.startsWith('MyVideoEditor — '));
        const print = windows.find((item) => item.visible && item.title.startsWith('인쇄'));
        assert.ok(guide && print, `the guide's and the print window: ${windows.filter((item) => item.visible).map((item) => item.title).join(' | ')}`);
        assert.equal(print.owner, guide.handle, 'the print window belongs to the guide window');
      }
    } else {
      assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-print') && document.querySelector('.web-popup-doc-guide') && document.querySelector('.web-popup-print') !== document.querySelector('.web-popup-doc-guide'))`), true, 'a print window apart from the guide');
    }
    // The printer (desktop) and the page setup.
    const controls = await inPrint(`({ paper: document.querySelectorAll('select[data-video-field="paper"] option').length, orientation: document.querySelectorAll('[data-video="orientation"]').length, margins: document.querySelectorAll('[data-video="margins"]').length, steppers: document.querySelectorAll('.print-settings .stepper').length, header: document.querySelectorAll('[data-video="header"]').length, footer: document.querySelectorAll('[data-video="footer"]').length, printerRow: Boolean(document.querySelector('.print-settings [data-video-field="printer"], .print-printer-note')), printers: document.querySelectorAll('select[data-video-field="printer"] option').length, run: Boolean(document.querySelector('[data-video="run"]')), icons: [...document.querySelectorAll('.popup button')].filter((b) => !b.querySelector('svg')).length })`);
    assert.ok(controls.paper >= 5 && controls.orientation === 2 && controls.margins === 4 && controls.steppers >= 5 && controls.header === 3 && controls.footer === 3, JSON.stringify(controls));
    assert.ok(controls.printerRow && controls.run, JSON.stringify(controls));
    if (desktop) {
      const printers = await W(app, `return await window.__TAURI_INTERNALS__.invoke('list_printers');`);
      assert.equal(controls.printers, printers.printers.length, 'every printer of this computer is listed');
    }
    assert.equal(controls.icons, 0, 'every button has an icon');
    // The guide in pages: at least two, styled, every picture loaded.
    const first = await settled((r) => r.pages >= 2);
    assert.ok(first.pages >= 2, `pages: ${first.pages}`);
    assert.equal(first.wide, false, 'A4 portrait');
    assert.ok(first.sheetStyled && first.docStyled, `the preview's styles apply: ${JSON.stringify(first)}`);
    assert.ok(first.images && first.lazy === 0, 'every picture of the guide has loaded');
    // Landscape, then a smaller paper: laid out again.
    await inPrint(`(document.querySelector('[data-video="orientation"][data-value="landscape"]').click(), 1)`);
    const landscape = await settled((r) => r.layouts > first.layouts && r.wide === true);
    assert.notEqual(landscape.pages, first.pages, `landscape changes the pages (${first.pages} → ${landscape.pages})`);
    await inPrint(`(() => { const s = document.querySelector('select[data-video-field="paper"]'); s.value = 'A5'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    const a5 = await settled((r) => r.layouts > landscape.layouts);
    assert.ok(a5.pages > landscape.pages, `A5 holds less than A4 (${landscape.pages} → ${a5.pages})`);
    await inPrint(`(document.querySelector('[data-video="orientation"][data-value="portrait"]').click(), 1)`);
    await settled((r) => r.layouts > a5.layouts && r.wide === false);
    // Lined up, nothing cut off, in both languages.
    let found = (await aligned('.popup')).map((p) => `ko: ${p}`);
    await W(app, `a.updateSettings({ language: 'en' }); return 1;`);
    await sleep(600);
    await settled((r) => r.layouts > 0);
    assert.equal(await inPrint(`document.querySelector('.print-head span').textContent`), 'Printer');
    found = found.concat((await aligned('.popup')).map((p) => `en: ${p}`));
    assert.deepEqual(found, [], found.slice(0, 12).join('\n'));
    await noError(app, 'print window');
  } finally {
    page?.close();
    await W(app, `a.updateSettings({ language: 'ko' }); await w.popups.closeAll(); localStorage.removeItem('myvideoeditor.print'); return 1;`).catch(() => {});
    if (doc) {
      await doc.eval(`window.__TAURI__.window.getCurrentWindow().destroy().catch(() => {}); 1`).catch(() => {});
      doc.close();
    } else if (!desktop) {
      await W(app, `a.closeDocFrames(); return 1;`).catch(() => {});
    }
  }
}

export const cases = [
  {
    group: 'print', name: "the guide prints through a print window of its own: printer, page setup and a laid-out preview",
    run: (app) => guidePrint(app),
  },
  {
    group: 'settings', name: 'every settings tab fits its window with nothing cut off (Korean, English)',
    run: async (app) => {
      await settingsFit(app, 'ko');
      await settingsFit(app, 'en');
    },
  },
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
    group: 'panels', name: 'a tooltip does not blink while the left panel redraws (importing files)',
    run: async (app) => {
      await fresh(app);
      await openSample(app, 'brandPromo');
      await W(app, `a.railOpen('media'); return 1;`);
      await sleep(300);
      // The import button to hover; the "All" filter to press (pressing import would open the file dialog).
      const centre = (sel) => app.main.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const at = await centre('#left-panel .lib-actions > .button');
      // Ten redraws, as thumbnails and waveforms come in; the number of tooltips sampled every 10 ms.
      const watch = () => W(app, `const s = []; const id = setInterval(() => s.push(document.querySelectorAll('.app-tooltip').length), 10);
        for (let i = 0; i < 10; i += 1) { a.railOpen('media'); await new Promise((r) => setTimeout(r, 120)); }
        clearInterval(id); return { shown: s.at(-1), changes: s.filter((v, i) => i && v !== s[i - 1]).length };`);
      try {
        await app.main.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await sleep(400);
        const hovered = await watch();
        assert.deepEqual(hovered, { shown: 1, changes: 0 }, 'hovered: the tooltip stays up, steady');
        const all = await centre('#left-panel [data-media-filter="all"]');
        await app.main.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: all.x, y: all.y });
        await app.main.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: all.x, y: all.y, button: 'left', clickCount: 1 });
        await app.main.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: all.x, y: all.y, button: 'left', clickCount: 1 });
        await sleep(300);
        const pressed = await watch();
        assert.deepEqual(pressed, { shown: 0, changes: 0 }, 'pressed: no tooltip comes back on a redraw');
      } finally {
        await app.main.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
      }
    },
  },
  {
    group: 'panels', name: 'left and right panels fold with their own buttons, the bottom one from the preview controls',
    run: async (app) => {
      await fresh(app);
      await openSample(app, 'brandPromo');
      const state = () => W(app, 'const s = w.state.settings; return [s.showLeftPanel, s.showRightPanel, s.showBottomPanel];');
      const pos = await app.main.eval(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const rail = r('#left-panel .lib-rail'); const first = r('#left-panel .lib-rail > :first-child'); return { leftTop: first.top - rail.top, firstIsFold: document.querySelector('#left-panel .lib-rail > :first-child').classList.contains('panel-collapse') }; })()`);
      assert.ok(pos.firstIsFold && pos.leftTop < 12, 'the fold button heads the left rail');
      await W(app, `a.select([w.state.doc.project.clips.find((c) => c.type === 'text').id]); return 1;`);
      await sleep(200);
      const mirror = await app.main.eval(`(() => { const look = (p) => { const panel = document.querySelector(p).getBoundingClientRect(); const rail = document.querySelector(p + ' .lib-rail'); const r = rail.getBoundingClientRect(); const items = [...rail.querySelectorAll('.lib-rail-item')].map((i) => i.getBoundingClientRect()); const fold = rail.firstElementChild; return { width: Math.round(r.width), height: Math.round(r.height), fold: fold.classList.contains('panel-collapse') && Math.round(fold.getBoundingClientRect().top), first: Math.round(items[0].top), step: Math.round(items[1].top - items[0].top), item: Math.round(items[0].width) + 'x' + Math.round(items[0].height), column: items.every((i) => i.left === items[0].left), edge: Math.round(p === '#left-panel' ? r.left - panel.left : panel.right - r.right) }; }; return [look('#left-panel'), look('#right-panel')]; })()`);
      assert.deepEqual(mirror[1], mirror[0], 'the right rail has the size, the steps and the place of the left one');
      const fold = () => app.main.eval(`(() => { const b = document.querySelector('.pv-transport [data-pv="bottom"]'); const r = b.getBoundingClientRect(); return { right: b.previousElementSibling.dataset.pv === 'fullscreen' && b.nextElementSibling === null, seen: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === b, expanded: b.getAttribute('aria-expanded') }; })()`);
      assert.deepEqual(await fold(), { right: true, seen: true, expanded: 'true' }, 'the button stands right of full screen');
      const wide = await app.main.eval(`(() => { const h = document.querySelector('#timeline-host'); return [h.querySelectorAll('.panel-collapse').length, Math.round(h.clientWidth - h.querySelector('.tl-scroll').getBoundingClientRect().width)]; })()`);
      assert.deepEqual(wide, [0, 0], 'the timeline uses the whole width, with no column for a button');
      for (const sel of ['#left-panel .panel-collapse', '#right-panel .panel-collapse', '.pv-transport [data-pv="bottom"]']) await app.main.eval(`document.querySelector('${sel}').click(); 1`);
      await sleep(400);
      assert.deepEqual(await state(), [false, false, false]);
      assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('#timeline-host')).display`), 'none', 'nothing of the timeline is left');
      assert.deepEqual(await fold(), { right: true, seen: true, expanded: 'false' }, 'folded, the button is still there');
      const rails = await app.main.eval(`(() => { const w = (s) => Math.round(document.querySelector(s).getBoundingClientRect().width); return { left: w('#left-panel'), right: w('#right-panel'), names: [...document.querySelectorAll('#right-panel .ins-tab > span')].filter((n) => n.getClientRects().length).length }; })()`);
      assert.equal(rails.right, rails.left, 'the folded right panel is a rail as wide as the left one');
      assert.equal(rails.names, 0, 'the folded right rail shows icons only');
      for (const sel of ['#left-panel .panel-collapse', '#right-panel .panel-collapse', '.pv-transport [data-pv="bottom"]']) await app.main.eval(`document.querySelector('${sel}').click(); 1`);
      await sleep(400);
      assert.deepEqual(await state(), [true, true, true]);
    },
  },
  {
    group: 'panels', name: 'a menu is simply drawn, and an open window stays as it is when one opens',
    run: async (app) => {
      await fresh(app);
      await W(app, `a.updateSettings({ popupTransition: 'zoom' }); w.run('settings'); return 1;`);
      const pages = {};
      const inside = async (kind, expression) => {
        if (app.frame) { await app.waitFrame(kind, `window.__myvideoeditorPopup && document.querySelector('.popup, .popup-menu')`); return app.frame(kind, expression); }
        pages[kind] ??= await app.popup(kind);
        return pages[kind].eval(expression);
      };
      const look = `(() => { const p = window.__myvideoeditorPopup; return [p.state.tab, document.querySelector('.popup')?.dataset.mark ?? null, p.played().length, p.showing()]; })()`;
      try {
        await inside('settings', `(document.querySelectorAll('[role=tab]')[2].click(), 1)`);
        await sleep(900);
        await inside('settings', `(document.querySelector('.popup').dataset.mark = 'same', 1)`);
        const before = await inside('settings', look);
        assert.equal(before[1], 'same');
        for (let i = 0; i < 2; i += 1) {
          await W(app, `w.popups.open('menu', { items: [{ id: 'custom:one', label: 'one', icon: 'plus' }], name: 'context' }, { anchor: { x: window.screenX + 300, y: window.screenY + 300 } }); return 1;`);
          await inside('menu', `(async () => { const end = Date.now() + 5000; while (!document.querySelector('.menu-item') && Date.now() < end) await new Promise((r) => setTimeout(r, 20)); return 1; })()`);
          const moving = await inside('menu', `[window.__myvideoeditorPopup.played().length, document.getAnimations().filter((x) => !(x instanceof CSSTransition)).length]`);
          assert.deepEqual(moving, [0, 0], 'the menu plays no effect');
          if (app.frame) assert.equal(await app.main.eval(`document.querySelector('.web-popup-menu').getAnimations().length`), 0, 'nor does its frame');
          await sleep(300);
          assert.deepEqual(await inside('settings', look), before, 'the settings window was not drawn again');
          await W(app, `await w.popups.hideMenu(); return 1;`);
          await sleep(200);
        }
      } finally {
        for (const page of Object.values(pages)) page.close();
        await W(app, `await w.popups.closeAll(); a.updateSettings({ popupTransition: 'none' }); return 1;`);
      }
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
      await fresh(app);
      await openSample(app, 'brandPromo');
      await W(app, 'a.seek(3); a.updateSettings({ language: "en" }); return 1;');
      await sleep(400);
      const shown = await app.main.eval(`document.querySelector('#pv-now').textContent`);
      await W(app, 'a.updateSettings({ language: "ko" }); return 1;');
      assert.match(shown, /0:03/);
    },
  },
  {
    group: 'looks', name: 'every look, effect and transition draws a picture of its own',
    run: async (app) => {
      const r = await W(app, `
        const { EFFECTS, EXTRA_EFFECTS, FILTERS, SHADER_EFFECTS, TRANSITIONS } = await import('/src/domain/presets.js');
        const gl = await import('/src/render/effects-gl.js');
        const { drawTransition } = await import('/src/render/compositor.js');
        const [pw, ph] = [240, 136];
        const canvas = () => Object.assign(document.createElement('canvas'), { width: pw, height: ph });
        const scene = (hue, label) => { const c = canvas(); const g = c.getContext('2d'); const sky = g.createLinearGradient(0, 0, 0, ph); sky.addColorStop(0, 'hsl(' + hue + ',70%,30%)'); sky.addColorStop(1, 'hsl(' + (hue + 40) + ',80%,75%)'); g.fillStyle = sky; g.fillRect(0, 0, pw, ph);
          for (let i = 0; i < 9; i += 1) { g.fillStyle = 'hsl(' + (hue + 150 + i * 20) + ',65%,' + (20 + i * 7) + '%)'; g.fillRect(i * 28, ph - 20 - ((i * 37) % 60), 20, 90); } g.fillStyle = '#ffffff'; g.beginPath(); g.arc(190, 30, 15, 0, 7); g.fill(); g.font = 'bold 40px sans-serif'; g.fillText(label, 60, 70); return c; };
        const A = scene(200, 'A');
        const b = scene(20, 'B');
        const bytes = (c) => { const g = canvas().getContext('2d'); g.drawImage(c, 0, 0); return g.getImageData(0, 0, pw, ph).data; };
        const apart = (x, y) => { let n = 0; for (let i = 0; i < x.length; i += 4) n += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]); return n / (x.length / 4); };
        const [pa, pb] = [bytes(A), bytes(b)];
        const bad = [];
        const sheets = {};
        const sheet = (name, count) => { const c = Object.assign(document.createElement('canvas'), { width: 8 * 244, height: Math.ceil(count / 8) * 154 }); const g = c.getContext('2d'); g.font = '13px sans-serif'; sheets[name] = c; let i = 0; return (pic, label) => { const [x, y] = [(i % 8) * 244, Math.floor(i / 8) * 154]; g.drawImage(pic, x, y, pw, ph); g.fillStyle = '#fff'; g.fillRect(x, y + ph, pw, 18); g.fillStyle = '#000'; g.fillText(label, x + 2, y + ph + 13); i += 1; }; };
        const fx = new gl.GlEffects();
        const clip = (more) => ({ adjust: {}, effects: [], filter: 'none', filterAmount: 1, ...more });
        let put = sheet('looks', FILTERS.length);
        for (const f of FILTERS) { const out = fx.apply(A, pw, ph, clip({ filter: f.id }), 1); const px = bytes(out); if (f.id !== 'none' && apart(px, pa) < 1.5) bad.push('look ' + f.id + ' ' + apart(px, pa).toFixed(1)); put(out, f.id); }
        const still = EFFECTS.filter((x) => SHADER_EFFECTS.includes(x.id) || EXTRA_EFFECTS.includes(x.id));
        put = sheet('effects', still.length);
        for (const x of still) { const at = [0.4, 0.77, 1.3]; let best = 0; let out; for (const t of at) { out = fx.apply(A, pw, ph, clip({ effects: [{ id: x.id, amount: x.def }] }), t); best = Math.max(best, apart(bytes(out), pa)); } if (best < 1) bad.push('effect ' + x.id + ' ' + best.toFixed(1)); put(out, x.id); }
        for (const e of fx.more.errors) bad.push(e);
        put = sheet('transitions', TRANSITIONS.length * 2);
        const c = canvas(); const ctx = c.getContext('2d');
        for (const tr of TRANSITIONS) {
          const at = (p) => { ctx.clearRect(0, 0, pw, ph); drawTransition(ctx, A, b, p, tr.id, pw, ph, '#000000'); return bytes(c); };
          const [s, e2] = [apart(at(0.0001), pa), apart(at(0.9999), pb)];
          if (s > 12 || e2 > 12) bad.push('transition ' + tr.id + ': starts ' + s.toFixed(1) + ', ends ' + e2.toFixed(1));
          for (const p of [0.3, 0.62]) { const px = at(p); if (apart(px, pa) < 1 && apart(px, pb) < 1) bad.push('transition ' + tr.id + ' is missing at ' + p); put(c, tr.id + ' ' + p); }
        }
        return { bad, looks: FILTERS.length, effects: still.length, transitions: TRANSITIONS.length, sheets: ${JSON.stringify(Boolean(process.env.LOOK_SHEETS))} ? Object.fromEntries(Object.entries(sheets).map(([k, v]) => [k, v.toDataURL('image/jpeg', 0.85)])) : null };`);
      if (r.sheets) for (const [name, url] of Object.entries(r.sheets)) fs.writeFileSync(path.join(process.env.LOOK_SHEETS, `${name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
      assert.deepEqual(r.bad, [], r.bad.slice(0, 30).join('\n'));
      assert.ok(r.looks >= 160 && r.effects >= 70 && r.transitions >= 130, JSON.stringify([r.looks, r.effects, r.transitions]));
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
