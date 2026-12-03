// Document tabs E2E (package tabs): several documents open at once, one tab each, driven with
// the real mouse and keyboard over CDP in a headless browser.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const CTRL = 2, SHIFT = 8;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.waitFor('document.body.dataset.ready === "1"', 20000).catch(() => {});   // (boot writes settings: wait, then replace them)
    await sleep(500);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', showStart: true })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const click = async (x, y, button = 'left') => {
      const bits = button === 'left' ? 1 : button === 'middle' ? 4 : 2;
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: bits, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
    };
    const center = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height }; })()`);
    const clickSel = async (sel, button = 'left') => { const c = await center(sel); ok(c, `no element ${sel}`); await click(c.x, c.y, button); await sleep(250); };
    const key = async (key, code, modifiers, vk) => {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, modifiers, windowsVirtualKeyCode: vk });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode: vk });
      await sleep(250);
    };
    const tabsState = () => E(`({ titles: __msm.sessions.list.map((s) => __msm.sessions.titleOf(s)), active: __msm.sessions.indexOf(__msm.sessions.active), dom: [...document.querySelectorAll('#doc-tabs .doc-tab[data-sid] .doc-tab-name')].map((e) => e.textContent), domActive: [...document.querySelectorAll('#doc-tabs .doc-tab[data-sid]')].findIndex((e) => e.classList.contains('active')) })`);
    const tabSel = (i) => `#doc-tabs .doc-tab[data-sid]:nth-of-type(${i + 1})`;   // no Home tab (user rule)
    const ctxItem = async (label) => {
      await p.waitFor(`[...document.querySelectorAll('#context-menu .ctx-item .ctx-label')].some((e) => e.textContent === ${JSON.stringify(label)})`, 4000);
      const c = await E(`(() => { const el = [...document.querySelectorAll('#context-menu .ctx-item')].find((e) => e.querySelector('.ctx-label')?.textContent === ${JSON.stringify(label)}); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(c.x, c.y);
      await sleep(500);
    };
    const slideCount = () => E('__msm.store.doc.slides.length');
    const thumbs = () => E('document.querySelectorAll("#slides-list .thumb-row").length');

    await test('setup', 'the page boots with the start page; no tab strip and no "+" there while no document is open', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(600);
      ok(await E('!document.getElementById("start-page").hidden'), 'start page');
      ok(await E('!document.querySelector("#doc-tabs .doc-tab-home")'), 'no Home tab (user rule)');
      ok(await E('!!document.querySelector(".doc-tab-add")'), '+ button exists');
      ok(await E('document.querySelector(".doc-tab-add").getBoundingClientRect().width === 0'), 'no "+" on the start screen');
      ok(await E('document.getElementById("doc-tabs-bar").getBoundingClientRect().height === 0'), 'no tab strip on the start screen without documents');
      ok(await E('document.querySelectorAll("#doc-tabs .doc-tab[data-sid]").length') === 0, 'no document tabs');
      noErrors();
    });

    await test('open', 'the "+" menu offers new / template / open / library / samples / start page and makes a new tab', async () => {
      await E('__msm.ui.showHome(false).then(() => 1)');   // the editor (empty) has the strip with "+"
      await sleep(200);
      await clickSel('.doc-tab-add');
      for (const l of ['New Blank Presentation', 'New from Template…', 'Open File…', 'Open from Library…', 'Samples…', 'Start Page']) {
        ok(await E(`[...document.querySelectorAll('#context-menu .ctx-label')].some((e) => e.textContent === ${JSON.stringify(l)})`), `menu item ${l}`);
      }
      ok(await E(`[...document.querySelectorAll('#context-menu .ctx-item')].every((e) => e.querySelector('.ctx-icon svg'))`), 'every item has an icon');
      await ctxItem('New Blank Presentation');
      ok(await E('document.getElementById("start-page").hidden'), 'editor shown');
      const s = await tabsState();
      ok(s.titles.length === 1 && s.dom.length === 1 && s.domActive === 0, JSON.stringify(s));
      await E('__msm.store.change("title", (d) => { d.title = "Alpha"; })');
      noErrors();
    });

    await test('open', 'three documents open in three tabs: a blank one, a sample and a .myspeech file', async () => {
      await E(`(async () => { const sf = await import('/js/content/sampleFiles.js'); const it = { ...(await sf.sampleList())[0], en: 'Beta' }; if (!(await sf.openSample(it, 'en'))) throw new Error('sample file did not open'); })()`);   // samples are files in /samples
      await sleep(300);
      // a real .myspeech file (bytes made by the core), opened like a picked file
      await E(`(async () => {
        const { newDoc } = await import('/js/core/model.js');
        const { docToBundle } = await import('/js/io/document.js');
        const P = await import('/js/io/platform.js');
        const d = newDoc(); d.title = 'Gamma';
        const bytes = await P.packBundle(docToBundle(d, new Map()));
        await __msm.files.openBytes(bytes, 'Gamma.myspeech');
      })()`);
      await sleep(500);
      const s = await tabsState();
      ok(JSON.stringify(s.titles) === JSON.stringify(['Alpha', 'Beta', 'Gamma']), JSON.stringify(s));
      ok(JSON.stringify(s.dom) === JSON.stringify(s.titles), 'DOM tabs');
      ok(s.active === 2 && s.domActive === 2, 'the last opened is active');
      ok((await E('document.title')).startsWith('Gamma'), 'window title');
      noErrors();
    });

    await test('edit', 'each tab is edited on its own (slides, dirty marker, window title)', async () => {
      // Gamma: +3 slides, Alpha: +1 (switching by real clicks on the tabs)
      for (let i = 0; i < 3; i++) await E('__msm.run("newSlide")');
      const g = await slideCount();
      await clickSel(tabSel(0));
      ok((await tabsState()).active === 0, 'clicked Alpha');
      const a0 = await slideCount();
      await E('__msm.run("newSlide")');
      const a = await slideCount();
      ok(a === a0 + 1, 'alpha +1');
      await clickSel(tabSel(2));
      ok(await slideCount() === g, `gamma kept ${g}`);
      ok(await thumbs() === g, 'thumbnails follow the tab');
      ok(await E('document.querySelector(\'#doc-tabs .doc-tab[data-sid].active\').classList.contains("dirty")'), 'dirty marker');
      ok((await E('document.title')).includes('Gamma'), 'title follows');
      await clickSel(tabSel(1));
      ok(await E('__msm.store.doc.title') === 'Beta', 'beta');
      ok(await E('!__msm.store.dirty'), 'Beta untouched is clean');
      noErrors();
    });

    await test('edit', 'undo is separate per tab', async () => {
      await clickSel(tabSel(2));
      const g = await slideCount();
      await key('z', 'KeyZ', CTRL, 90);
      ok(await slideCount() === g - 1, 'Ctrl+Z undid a Gamma slide');
      await clickSel(tabSel(0));
      const a = await slideCount();
      ok(await E('__msm.store.history.undoStack.length') >= 1, 'Alpha has its own steps');
      await key('z', 'KeyZ', CTRL, 90);
      ok(await slideCount() === a - 1, 'Alpha undo');
      await clickSel(tabSel(2));
      ok(await slideCount() === g - 1, 'Gamma unchanged by Alpha undo');
      await key('y', 'KeyY', CTRL, 89);
      ok(await slideCount() === g, 'redo in Gamma');
      noErrors();
    });

    await test('keys', 'Ctrl+Tab / Ctrl+Shift+Tab / Ctrl+1 / Ctrl+9 switch tabs', async () => {
      await clickSel(tabSel(0));
      await key('Tab', 'Tab', CTRL, 9);
      ok((await tabsState()).active === 1, 'Ctrl+Tab → 2nd');
      await key('Tab', 'Tab', CTRL, 9);
      await key('Tab', 'Tab', CTRL, 9);
      ok((await tabsState()).active === 0, 'wraps to the 1st');
      await key('Tab', 'Tab', CTRL | SHIFT, 9);
      ok((await tabsState()).active === 2, 'Ctrl+Shift+Tab wraps to the last');
      await key('1', 'Digit1', CTRL, 49);
      ok((await tabsState()).active === 0, 'Ctrl+1');
      await key('9', 'Digit9', CTRL, 57);
      ok((await tabsState()).active === 2, 'Ctrl+9 = last');
      noErrors();
    });

    await test('view', 'each tab keeps its zoom and view mode (slide sorter)', async () => {
      await key('1', 'Digit1', CTRL, 49);
      await E('__msm.canvas.setZoom(1.5)');
      await key('2', 'Digit2', CTRL, 49 + 1);
      await E('__msm.ui.setView("sorter")');
      ok(await E('!document.getElementById("sorter-view").hidden'), 'sorter in tab 2');
      await key('1', 'Digit1', CTRL, 49);
      ok(Math.abs(await E('__msm.canvas.zoom') - 1.5) < 0.01, 'zoom 150% back in tab 1');
      ok(await E('document.getElementById("sorter-view").hidden'), 'tab 1 is in Normal view');
      await key('2', 'Digit2', CTRL, 50);
      ok(await E('!document.getElementById("sorter-view").hidden && __msm.store.view === "sorter"'), 'tab 2 still in the sorter');
      await E('__msm.ui.setView("normal")');
      await key('3', 'Digit3', CTRL, 51);
      noErrors();
    });

    await test('nav', '"<" and ">" at the right end switch to the previous / next tab', async () => {
      const pos = await E(`(() => { const bar = document.getElementById('doc-tabs-bar').getBoundingClientRect(); const nx = document.querySelector('#doc-tabs-bar .tabstrip-next').getBoundingClientRect(); const pv = document.querySelector('#doc-tabs-bar .tabstrip-prev').getBoundingClientRect(); const add = document.querySelector('.doc-tab-add').getBoundingClientRect(); return { right: bar.right, nx: nx.right, pv: pv.left, add: add.right }; })()`);
      ok(pos.right - pos.nx < 12, `">" at the right end ${JSON.stringify(pos)}`);
      ok(pos.add <= pos.pv, '"+" left of "<"');
      await clickSel('#doc-tabs-bar .tabstrip-prev');
      ok((await tabsState()).active === 1, '<');
      await clickSel('#doc-tabs-bar .tabstrip-next');
      ok((await tabsState()).active === 2, '>');
      ok(await E('document.querySelector("#doc-tabs-bar .tabstrip-next").disabled'), '">" disabled at the last tab');
      noErrors();
    });

    await test('mouse', 'dragging a tab with the mouse reorders the tabs', async () => {
      const a = await center(tabSel(0)), c = await center(tabSel(2));
      await mouse('mouseMoved', a.x, a.y, { buttons: 0, button: 'none' });
      await mouse('mousePressed', a.x, a.y);
      for (let i = 1; i <= 10; i++) await mouse('mouseMoved', a.x + ((c.x + c.w / 2 - 4 - a.x) * i) / 10, a.y);
      await mouse('mouseReleased', c.x + c.w / 2 - 4, a.y);
      await sleep(300);
      const s = await tabsState();
      ok(JSON.stringify(s.titles) === JSON.stringify(['Beta', 'Gamma', 'Alpha']), JSON.stringify(s));
      ok(JSON.stringify(s.dom) === JSON.stringify(s.titles), 'DOM order');
      ok(await E('__msm.store.doc.title') === 'Gamma', 'dragging does not switch the document');
      noErrors();
    });

    await test('menu', 'the tab context menu duplicates a tab; Home tab shows the start page', async () => {
      await clickSel(tabSel(1), 'right');
      for (const l of ['Close Tab', 'Close Other Tabs', 'Close Tabs to the Right', 'Close All Tabs', 'Duplicate Tab', 'Copy File Path']) {
        ok(await E(`[...document.querySelectorAll('#context-menu .ctx-label')].some((e) => e.textContent === ${JSON.stringify(l)})`), `menu item ${l}`);
      }
      await ctxItem('Duplicate Tab');
      const s = await tabsState();
      ok(s.titles.length === 4 && s.titles[2] === 'Gamma (Copy)' && s.active === 2, JSON.stringify(s));
      ok(await slideCount() === await E('__msm.sessions.list[1].doc.slides.length'), 'same slides');
      await clickSel('#menubar-home');
      ok(await E('!document.getElementById("start-page").hidden'), 'home');
      await clickSel('#menubar-home');
      ok(await E('document.getElementById("start-page").hidden'), 'Home button again: back to the editor');
      await clickSel(tabSel(0));
      ok(await E('document.getElementById("start-page").hidden'), 'back to the editor');
      ok(await E('__msm.store.doc.title') === 'Beta', 'beta');
      noErrors();
    });

    await test('close', 'closing a changed tab asks first: Cancel keeps it, Don\'t Save closes it; a clean tab closes by middle click', async () => {
      // the duplicate is dirty
      await clickSel(`${tabSel(2)} .doc-tab-close`);
      await p.waitFor('!!document.getElementById("unsaved-cancel")', 4000);
      await clickSel('#unsaved-cancel');
      ok((await tabsState()).titles.length === 4, 'cancel keeps it');
      await clickSel(`${tabSel(2)} .doc-tab-close`);
      await p.waitFor('!!document.getElementById("unsaved-discard")', 4000);
      await clickSel('#unsaved-discard');
      let s = await tabsState();
      ok(s.titles.length === 3 && !s.titles.includes('Gamma (Copy)'), JSON.stringify(s));
      // Beta (clean) by middle click: no question
      await clickSel(tabSel(0), 'middle');
      await sleep(200);
      ok(!(await E('!!document.getElementById("unsaved-cancel")')), 'no question for a clean tab');
      s = await tabsState();
      ok(JSON.stringify(s.titles) === JSON.stringify(['Gamma', 'Alpha']), JSON.stringify(s));
      noErrors();
    });

    await test('close', 'closing the window asks once for every changed document', async () => {
      await E('window.__closeAll = __msm.files.confirmCloseAll(); 1');
      await p.waitFor('!!document.getElementById("unsaved-cancel")', 4000);
      const txt = await E('document.getElementById("unsaved-cancel").closest(".dialog-box").textContent');
      ok(/2 documents have unsaved changes/.test(txt) && txt.includes('Gamma') && txt.includes('Alpha'), txt);
      await clickSel('#unsaved-cancel');
      ok(await E('window.__closeAll') === false, 'cancel');
      ok(await E('__msm.sessions.list.length') === 2, 'still open');
      noErrors();
    });

    await test('open', 'opening a document while the active tab is an untouched blank one replaces it', async () => {
      await E('__msm.run("new")');
      await sleep(300);
      ok((await tabsState()).titles.length === 3, 'New always adds a tab');
      await E(`(async () => { const sf = await import('/js/content/sampleFiles.js'); const it = { ...(await sf.sampleList())[1], en: 'Delta' }; if (!(await sf.openSample(it, 'en'))) throw new Error('sample file did not open'); })()`);
      await sleep(300);
      const s = await tabsState();
      ok(JSON.stringify(s.titles) === JSON.stringify(['Gamma', 'Alpha', 'Delta']), JSON.stringify(s));
      noErrors();
    });

    await test('nav', 'many tabs scroll inside the strip with "<" ">" and never wrap or clip the toolbar', async () => {
      const tb0 = await E('document.getElementById("toolbar").getBoundingClientRect().height');
      for (let i = 0; i < 14; i++) await E(`(async () => __msm.files.openBuilt((await import('/js/core/model.js')).newDoc(), { title: 'Extra document number ${i + 1}' }))()`);
      await sleep(400);
      const st = await E(`(() => { const bar = document.getElementById('doc-tabs-bar'); const list = document.getElementById('doc-tabs'); const tabs = [...list.querySelectorAll('.doc-tab')]; return { h: bar.getBoundingClientRect().height, tops: [...new Set(tabs.map((t) => Math.round(t.getBoundingClientRect().top)))].length, overflow: list.scrollWidth > list.clientWidth, wrapOverflow: bar.querySelector('.tabstrip').classList.contains('is-overflow'), tb: document.getElementById('toolbar').getBoundingClientRect().height, docW: document.documentElement.scrollWidth, winW: innerWidth }; })()`);
      ok(st.tops === 1, 'one row of tabs');
      ok(st.overflow && st.wrapOverflow, 'the strip scrolls');
      ok(st.h <= 32 && st.tb === tb0, `bar ${st.h}, toolbar ${st.tb}/${tb0}`);
      ok(st.docW <= st.winW, 'no page-wide horizontal scroll');
      // the active (last) tab is in view; "<" walks back and scrolls the strip
      const vis = (i) => E(`(() => { const list = document.getElementById('doc-tabs').getBoundingClientRect(); const t = document.querySelectorAll('#doc-tabs .doc-tab[data-sid]')[${i}].getBoundingClientRect(); return t.left >= list.left - 1 && t.right <= list.right + 1; })()`);
      ok(await vis(16), 'active last tab visible');
      await key('1', 'Digit1', CTRL, 49);
      await sleep(200);
      ok(await vis(0), 'first tab scrolled into view');
      for (let i = 0; i < 3; i++) await clickSel('#doc-tabs-bar .tabstrip-next');
      ok((await tabsState()).active === 3, '">" three times');
      ok(await vis(3), 'visible');
      noErrors();
    });

    await test('close', 'Close Other Tabs from the context menu, then the last tab closes back to the start page', async () => {
      await E('__msm.ui.showHome(false)');
      await key('1', 'Digit1', CTRL, 49);                     // Gamma (changed)
      await E('__msm.sessions.list.forEach((s, i) => { if (i) s.patch({ dirty: false }); }); 1');
      await clickSel(tabSel(0), 'right');
      await ctxItem('Close Other Tabs');
      await sleep(400);
      ok((await tabsState()).titles.length === 1, 'only Gamma left');
      await key('w', 'KeyW', CTRL, 87);
      await p.waitFor('!!document.getElementById("unsaved-discard")', 4000);
      await clickSel('#unsaved-discard');
      await sleep(400);
      ok(await E('__msm.sessions.list.length') === 0 && await E('__msm.store.doc === null'), 'all closed');
      ok(await E('!document.getElementById("start-page").hidden'), 'start page');
      noErrors();
    });

    await test('restore', 'open tabs come back after a restart, unsaved ones from their recovery copies', async () => {
      await E('__msm.run("new")');
      await E('__msm.store.change("t", (d) => { d.title = "Kept one"; d.slides.push(d.slides[0] && structuredClone({ ...d.slides[0], id: "sX" })); })');
      await E('__msm.run("new")');
      await E('__msm.store.change("t", (d) => { d.title = "Kept two"; })');
      await E('__msm.files.autosaveAll()');
      await E('__msm.files.saveOpenTabs(); 1');
      ok((await E('__msm.settings.get("openTabs").length')) === 2, 'remembered');
      await p.goto(url);
      try { await p.waitFor('document.body.dataset.ready === "1"', 20000); } catch (e) { throw new Error(`${e.message}\n${(await E('document.body.innerText.slice(-600)').catch(() => ''))}\n${p.errors.join('\n')}`); }
      await sleep(800);
      const s = await tabsState();
      ok(JSON.stringify(s.titles) === JSON.stringify(['Kept one', 'Kept two']), JSON.stringify(s));
      ok(s.active === 1, 'the active tab is active again');
      ok(await E('__msm.sessions.list[0].doc.slides.length') === 2, 'content restored');
      ok(await E('__msm.sessions.list.every((s) => s.dirty)'), 'still marked unsaved');
      ok(await E('document.getElementById("start-page").hidden'), 'editor shown');
      ok(!(await E('!!document.getElementById("recover-overlay")')), 'restored copies are not offered again');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
