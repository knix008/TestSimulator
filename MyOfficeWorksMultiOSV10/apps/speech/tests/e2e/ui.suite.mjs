// E2E for window-level UI rules the user set: the theme drop-down stays open after the click,
// the custom (user) theme and its settings sit on top of it, Settings › Theme edits the custom
// theme, the side panels start right under the toolbar, the document tabs sit between the side
// panels (no Home tab), primary buttons keep their icons visible, and the flags keep their colours.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: false, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`);
    const press = async (x, y) => {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(80);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    };
    const clickSel = async (sel) => { const r = await rect(sel); ok(r, `missing ${sel}`); await press(r.l + r.w / 2, r.t + r.h / 2); };
    const menuOpen = () => E('(() => { const m = document.getElementById("context-menu"); return !!m && m.childElementCount > 0 && getComputedStyle(m).display !== "none" && m.getBoundingClientRect().height > 0; })()');
    const ctxLabels = () => E('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].map((e) => e.textContent.trim())');

    await test('setup', 'the page starts', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(500);
      noErrors();
    });

    await test('tutorial', 'the tutorial popup at startup: program icon and information (MyUMLMaker style), no screen picture, what it teaches, show-at-startup, Later / Sample / Start', async () => {
      await p.waitFor('!!document.querySelector("[data-testid=tutorial-ask]")', 6000);
      ok(!(await E('!!document.querySelector(".tutorial-ask-pic, [data-testid=tutorial-ask] img:not(.about-icon)")')), 'no screen picture in the popup (user rule)');
      ok(await E('document.querySelectorAll(".welcome-list li").length') === 3, 'three pointers: tutorial / samples / guide');
      // MyUMLMaker style header: program icon, name + version, description (user rule)
      await p.waitFor('(() => { const i = document.querySelector("[data-testid=tutorial-ask-appicon]"); return i && i.complete && i.naturalWidth > 0; })()', 6000);
      ok(/MySpeechMaster/.test(await E('document.querySelector(".about-name").textContent')) && /v1.0.1/.test(await E('document.querySelector(".about-name").textContent')), 'name and version');
      ok((await E('document.querySelector(".about-description").textContent')).length > 20, 'program description');
      ok(await E('document.querySelectorAll(".welcome-list li svg").length') === 3, 'pointers have icons');
      ok(await E('/Welcome to MySpeechMaster/.test(document.querySelector(".welcome-box .dialog-title, .welcome-box").textContent)'), 'welcome title');
      const btns = await E('[...document.querySelectorAll(".welcome-box .dialog-footer button")].map((b) => b.textContent.trim() + (b.querySelector("svg") ? "+icon" : ""))');
      ok(btns.length === 3 && btns.every((x) => x.endsWith('+icon')) && btns.some((x) => /Start the Tutorial/.test(x)) && btns.some((x) => /Open a Sample/.test(x)), `buttons ${btns}`);
      // no wide gap between the content and the buttons
      const gap = await E('(() => { const a = document.querySelector(".welcome-again").getBoundingClientRect(); const f = document.querySelector(".welcome-box .dialog-footer").getBoundingClientRect(); return f.top - a.bottom; })()');
      ok(gap < 40, `gap above the buttons ${gap}px`);
      const box = await E('document.querySelector("[data-testid=tutorial-ask-show]").checked');
      ok(box === true, 'show at startup is on');
      await E('document.querySelector("[data-testid=tutorial-ask-show]").click()');
      ok(await E('__msm.settings.get("welcomeSeen")') === true, 'unticking saves it');
      await E('[...document.querySelectorAll(".welcome-box .dialog-footer button")].find((b) => /Start the Tutorial/.test(b.textContent)).click()');
      // Start the Tutorial runs the guided tour in the program (not the Tutorial Document)
      await p.waitFor('!!document.querySelector("#tour-layer.active .tour-card")', 6000);
      ok(!(await E('!!document.querySelector(".help-box")')), 'no document window');
      await E('import("/js/editor/tour.js").then((m) => m.tour.stop())');
      await p.waitFor('!document.querySelector("#tour-layer.active")', 8000);
      await sleep(300);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click())');
      await sleep(200);
      noErrors();
    });

    const pickerOpen = () => E('(() => { const m = document.getElementById("theme-picker"); return !!m && m.getBoundingClientRect().height > 100; })()');
    await test('theme', 'the theme drop-down menu (no window parts) stays open after the click is released and lists System, Custom, dark | light (real mouse)', async () => {
      await clickSel('#tb-theme-list');
      await sleep(400);
      ok(await pickerOpen(), 'picker closed after the release');
      ok(!(await E('!!document.querySelector("#theme-picker .tp-head, #theme-picker .tp-x, #theme-picker [data-act=\\"close\\"]")')), 'a drop-down menu: no title bar or close buttons');
      ok(await E('document.getElementById("theme-picker").getAttribute("role")') === 'menu', 'menu role');
      const top = await E('[...document.querySelectorAll("#theme-picker .tp-top .tp-item")].map((b) => b.textContent.trim())');
      ok(top.length === 2 && /Follow System/.test(top[0]) && /Custom Theme/.test(top[1]), `System and Custom on top: ${top}`);
      const heads = await E('[...document.querySelectorAll("#theme-picker .tp-column h3")].map((h) => h.textContent.trim())');
      ok(heads.length === 2 && /Dark themes \(20\)/.test(heads[0]) && /Light themes \(20\)/.test(heads[1]), `two columns: ${heads}`);
      ok(await E('document.querySelectorAll("#theme-picker .tp-column .tp-item svg.theme-swatch").length') === 40, 'every theme with its swatch');
      ok(await E('document.querySelectorAll("#theme-picker .tp-column h3 svg").length') === 2, 'column icons');
      const foot = await E('[...document.querySelectorAll("#theme-picker .tp-foot .tp-btn")].map((b) => b.textContent.trim() + (b.querySelector("svg") ? "+icon" : ""))');
      ok(foot.length === 2 && foot.every((x) => x.endsWith('+icon')) && /Custom Theme Settings/.test(foot[0]) && /Random/.test(foot[1]), `footer ${foot}`);
      // picking a theme applies it and the panel stays open with the check moved
      await clickSel('#theme-picker .tp-item[data-theme="nord"]');
      await sleep(250);
      ok(await E('document.documentElement.dataset.theme') === 'nord', 'nord applied');
      ok(await pickerOpen(), 'still open after picking');
      ok(await E('document.querySelector("#theme-picker .tp-item.active").dataset.theme') === 'nord', 'check moved');
      ok(await E('(() => { const r = document.getElementById("theme-picker").getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()'), 'inside the window');
      // Random picks another theme; System follows the OS; Esc closes
      await clickSel('#theme-picker .tp-foot [data-act="random"]');
      await sleep(200);
      ok(await E('__msm.settings.get("uiTheme")') !== 'nord', 'random theme');
      await clickSel('#theme-picker .tp-item[data-theme="system"]');
      await sleep(200);
      ok(await E('__msm.settings.get("uiTheme")') === 'system', 'system saved');
      ok(await E(`document.documentElement.dataset.theme === (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')`), 'system follows the OS');
      await p.key('Escape');
      await sleep(200);
      ok(!(await pickerOpen()), 'Esc closes');
      // the caret toggles it; a click outside closes it
      await clickSel('#tb-theme-list'); await sleep(250);
      ok(await pickerOpen(), 'reopened');
      await clickSel('#tb-theme-list'); await sleep(250);
      ok(!(await pickerOpen()), 'second click closes');
      await clickSel('#tb-theme-list'); await sleep(250);
      await clickSel('#status-bar'); await sleep(200);
      ok(!(await pickerOpen()), 'a click outside closes');
      await E('__msm.ui.setUiTheme("dark")');
      noErrors();
    });

    await test('tutorial', 'the welcome popup shows only on the start screen; its switch is in Settings › Start Screen', async () => {
      // with a document open the popup never appears (even when switched on)
      await E('__msm.settings.set("welcomeSeen", false)');
      await E('__msm.run("new")');
      await p.waitFor('!document.body.classList.contains("home-open")', 8000);
      await E(`import('/js/editor/help.js').then((m) => { m.welcomeDialog(); return 1; })`);
      await sleep(400);
      ok(!(await E('!!document.querySelector("[data-testid=tutorial-ask]")')), 'not over a document');
      // Settings › Start Screen has the switch (General no longer does)
      await E('__msm.run("settings")');
      await p.waitFor('!!document.querySelector("#settings-overlay.visible")', 5000);
      const leaf = (re) => `[...document.querySelectorAll('#settings-overlay *')].find((e) => e.children.length === 0 && ${re}.test(e.textContent))`;
      ok(!(await E(`!!${leaf('/tutorial welcome window/i')}`)), 'not in General');
      await E(`[...document.querySelectorAll('#settings-overlay .dlg-tab')].find((b) => /Start Screen/.test(b.textContent)).setAttribute('data-test-st', '1')`);
      await clickSel('[data-test-st="1"]');
      await sleep(300);
      const row = await E(`(() => { const lab = ${leaf('/Show the tutorial welcome window on the start screen/')}; if (!lab) return null; let r = lab; while (r && !r.querySelector('input[type=checkbox]')) r = r.parentElement; const c = r && r.querySelector('input[type=checkbox]'); if (!c) return null; c.setAttribute('data-test-wc', '1'); return c.checked; })()`);
      ok(row === true, `switch in Start Screen, on: ${row}`);
      await clickSel('[data-test-wc="1"]');
      await sleep(150);
      ok(await E('__msm.settings.get("welcomeSeen")') === true, 'switching it off is saved');
      await clickSel('[data-test-wc="1"]');
      await sleep(150);
      ok(await E('__msm.settings.get("welcomeSeen")') === false, 'on again');
      await p.key('Escape');
      await sleep(200);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click())');
      await E('__msm.settings.set("welcomeSeen", true)');
      noErrors();
    });

    await test('theme', 'the other toolbar drop-downs stay open too', async () => {
      const arrows = await E('[...document.querySelectorAll("#toolbar .caret-btn, #toolbar .split-arrow, #toolbar [data-menu]")].filter((x) => x.offsetParent && x.id !== "tb-theme-list").length');
      if (!arrows) return;
      if (await E('!document.getElementById("start-page").hidden')) { await E('__msm.run("new")'); await p.waitFor('document.getElementById("start-page").hidden', 8000); await sleep(400); }
      await E('document.querySelectorAll("#toolbar .caret-btn, #toolbar .split-arrow, #toolbar [data-menu]").forEach((x, i) => x.setAttribute("data-uitest", i))');
      const sel = await E('(() => { const x = [...document.querySelectorAll("[data-uitest]")].find((x) => x.offsetParent && x.id !== "tb-theme-list" && getComputedStyle(x).pointerEvents !== "none" && !x.disabled); return x ? `[data-uitest="${x.dataset.uitest}"]` : ""; })()');
      await clickSel(sel);
      await sleep(400);
      ok(await menuOpen(), `${sel} menu closed after the release`);
      await p.key('Escape');
      await sleep(200);
    });

    await test('theme', 'choosing Custom Theme applies its colours (also to menus) and the toolbar button steps out of it', async () => {
      await clickSel('#tb-theme-list');
      await sleep(300);
      await clickSel('#theme-picker .tp-item[data-theme="custom"]');
      await sleep(300);
      await p.key('Escape');
      await sleep(150);
      ok(await E('document.documentElement.dataset.theme') === 'custom', 'data-theme custom');
      ok(await E('__msm.settings.get("uiTheme")') === 'custom', 'saved');
      const bg = await E('getComputedStyle(document.documentElement).getPropertyValue("--t-bg0").trim()');
      ok(bg === '#1f2430', `custom background ${bg}`);
      ok(await E('document.documentElement.getAttribute("style").includes("--t-accent")'), 'vars inline on <html> (menu / dialog windows copy them)');
      await clickSel('#tb-theme');
      await sleep(200);
      ok(await E('document.documentElement.dataset.theme') !== 'custom', 'next theme leaves the custom theme');
      ok(!(await E('(document.documentElement.getAttribute("style") || "").includes("--t-accent")')), 'custom vars removed');
      noErrors();
    });

    await test('theme', 'Custom Theme Settings… opens Settings › Theme, where the colours are edited and applied at once', async () => {
      await clickSel('#tb-theme-list');
      await sleep(300);
      await clickSel('#theme-picker .tp-foot [data-act="custom"]');
      await p.waitFor('!!document.querySelector("#settings-overlay .custom-theme-box")', 5000);
      ok(await E('[...document.querySelectorAll("#settings-overlay .dlg-tab")].some((b) => b.classList.contains("active") && /Theme/.test(b.textContent))'), 'theme tab active');
      ok(await E('document.querySelectorAll("#settings-overlay .custom-theme-color").length') === 3, '3 colour inputs');
      await E(`(() => { const i = document.querySelector('#settings-overlay [data-custom="bg"]'); i.value = '#f4f1ea'; i.dispatchEvent(new Event('input', { bubbles: true })); const a = document.querySelector('#settings-overlay [data-custom="text"]'); a.value = '#202020'; a.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(200);
      ok(await E('document.documentElement.dataset.theme') === 'custom', 'switched to custom');
      ok(await E('document.documentElement.dataset.themeKind') === 'light', 'light background → light kind');
      ok(await E('__msm.settings.get("customTheme").bg') === '#f4f1ea', 'saved colour');
      ok(await E('getComputedStyle(document.documentElement).getPropertyValue("--t-bg0").trim()') === '#f4f1ea', 'applied');
      // every button of the editor has an icon
      ok(await E('[...document.querySelectorAll("#settings-overlay .custom-theme-btns .ibtn")].every((b) => b.querySelector("svg"))'), 'button icons');
      await E('[...document.querySelectorAll("#settings-overlay .custom-theme-btns .ibtn")].find((b) => /Default/.test(b.textContent)).click()');
      await sleep(150);
      ok(await E('__msm.settings.get("customTheme").bg') === '#1f2430', 'defaults');
      await p.key('Escape');
      await sleep(300);
      noErrors();
    });

    await test('layout', 'with a document: the side panels start right under the toolbar; the document tabs sit between them', async () => {
      await E('__msm.run ? __msm.run("new") : document.querySelector(".sp-hero-btns .primary, [data-act=\\"new\\"]").click()');
      await p.waitFor('document.getElementById("start-page").hidden', 8000);
      await sleep(500);
      const tb = await rect('#format-bar');   // (the second tool bar, formatBar.js, sits under the main one)
      const lp = await rect('#left-panel');
      const rp = await rect('#right-panel');
      const tabs = await rect('#doc-tabs-bar');
      const center = await rect('#center');
      ok(Math.abs(lp.t - tb.b) <= 1 && Math.abs(rp.t - tb.b) <= 1, `panels start under the toolbar: toolbar ${tb.b}, left ${lp.t}, right ${rp.t}`);
      ok(tabs.l >= lp.r - 1 && tabs.r <= rp.l + 1, `tabs between the panels: left panel ${lp.r}, tabs ${tabs.l}–${tabs.r}, right panel ${rp.l}`);
      ok(Math.abs(tabs.t - tb.b) <= 1 && Math.abs(tabs.l - center.l) <= 1, 'tabs on top of the centre area');
      ok(!(await E('!!document.querySelector("#doc-tabs .doc-tab-home")')), 'no Home tab');
      ok(await E('document.querySelectorAll("#doc-tabs .doc-tab[data-sid]").length') >= 1 && await E('document.querySelectorAll("#doc-tabs .doc-tab.active").length') === 1, 'document tabs, one active');
      const add = await rect('.doc-tab-add');
      const next = await rect('#doc-tabs-bar .tabstrip-next');
      ok(add && next && next.r <= tabs.r + 1 && next.l > add.l, '"+" and "<" ">" in the strip, "<" ">" at the right');
      noErrors();
    });

    await test('pane', 'the Format tab sits right after Document (user rule 2026-12-04); animation tiles are small, four a row, and the pane buttons are compact', async () => {
      const tabs = await E('[...document.querySelectorAll("#right-tabs .panel-tab")].map((b) => b.dataset.tab)');
      ok(tabs[0] === 'document' && tabs[1] === 'format', `tab order ${tabs}`);
      await E(`(async () => { const M = __msm; const el = M.store.slide.elements[0]; M.store.select([el.id]); M.ui.showInspector('animate'); await new Promise((r) => setTimeout(r, 500)); document.querySelector('#inspector .fx-tile').click(); await new Promise((r) => setTimeout(r, 500)); return 1; })()`);
      const r = await E(`(() => {
        const grid = document.querySelector('#inspector .fx-grid');
        const tops = [...grid.children].map((c) => Math.round(c.getBoundingClientRect().top));
        const firstRow = tops.filter((t) => t === tops[0]).length;
        const tile = grid.children[0].getBoundingClientRect();
        const rows = [...document.querySelectorAll('#inspector .ibtn-row')].filter((row) => row.closest('.ap-section') || row.querySelector('[title]'));
        const wide = [...document.querySelectorAll('#inspector .ap-section .ibtn-row > *, #inspector .fx-grid ~ .ibtn-row > *')].filter((b) => b.getBoundingClientRect().width > 80).map((b) => b.title || b.textContent.trim());
        const noTip = [...document.querySelectorAll('#inspector .ap-section .ibtn-row > .ibtn')].filter((b) => !b.textContent.trim() && !b.title).length;
        return { firstRow, w: tile.width, h: tile.height, rows: rows.length, wide, noTip };
      })()`);
      ok(r.firstRow === 4, `four tiles a row: ${r.firstRow}`);
      ok(r.w < 75 && r.h < 56, `small tiles ${Math.round(r.w)}×${Math.round(r.h)}`);
      ok(!r.wide.length, `no wide animation buttons: ${r.wide}`);
      ok(r.noTip === 0, 'icon buttons have a tooltip');
      // the left panel shows one section at a time (its activity bar picks it): no section fold buttons in view
      const fold = await E(`[...document.querySelectorAll('.stack-header .stack-fold')].map((b) => { const cs = getComputedStyle(b); const svg = b.querySelector('svg'); return { bg: cs.backgroundColor, rect: !!svg?.querySelector('rect'), w: svg?.getBoundingClientRect().width || 0 }; })`);
      ok(fold.every((f) => f.w === 0), `no fold buttons in view ${JSON.stringify(fold)}`);
      ok(await E(`document.querySelectorAll('#left-actbar .rail-item').length`) === 3, 'the activity bar instead');
      await E('__msm.ui.showInspector("format"); 1');
      await sleep(200);
      noErrors();
    });

    await test('print', 'the print preview keeps the same gap on the right as on the left, also after the window changes size', async () => {
      await E('__msm.run("print")');
      await p.waitFor('!!document.querySelector(".print-preview > div")', 8000);
      await sleep(500);
      const gaps = () => E(`(() => { const pv = document.querySelector('.print-preview'); const r = pv.getBoundingClientRect(); const pg = pv.firstElementChild.getBoundingClientRect(); const sb = pv.offsetWidth - pv.clientWidth; return { left: pg.left - r.left, right: r.right - pg.right, sb }; })()`);
      let g = await gaps();
      ok(g.left >= 12 && Math.abs(g.left - g.right) <= 1.5, `gaps ${JSON.stringify(g)}`);
      // the OS print window settles its size after the first render: shrink and grow the preview column
      for (const w of [520, 900]) {
        await E(`document.querySelector('.print-preview').parentElement.style.width = '${w}px'`);
        await sleep(400);
        g = await gaps();
        ok(g.left >= 12 && Math.abs(g.left - g.right) <= 1.5, `width ${w}: gaps ${JSON.stringify(g)}`);
      }
      await p.key('Escape');
      await sleep(300);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click())');
      noErrors();
    });

    await test('pane', 'choosing something in the right panel keeps its scroll position (contents do not jump up)', async () => {
      if (await E('!document.getElementById("start-page").hidden')) { await E('__msm.run("new")'); await p.waitFor('document.getElementById("start-page").hidden', 8000); }
      await E('(() => { const el = __msm.ops.insertShape ? __msm.ops.insertShape("rect") : null; return 1; })()');
      await E('(() => { if (!__msm.store.selected().length) { const e = __msm.store.slide.elements.find((x) => x.type === "shape" || x.text); if (e) __msm.store.select([e.id]); } return 1; })()');
      await sleep(600);
      const pane = '#inspector';
      await E(`(() => { const el = document.querySelector('${pane}'); el.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true })); el.scrollTop = 420; return 1; })()`);
      await sleep(200);
      const before = await E(`document.querySelector('${pane}').scrollTop`);
      ok(before > 100, `pane scrolls (${before})`);
      // pick a control that is visible in the scrolled pane and change it with a real click
      const target = await E(`(() => { const el = document.querySelector('${pane}'); const r0 = el.getBoundingClientRect(); const c = [...el.querySelectorAll('button, .gallery-cell, input[type=checkbox]')].find((b) => { const r = b.getBoundingClientRect(); return r.top > r0.top + 40 && r.bottom < r0.bottom - 20 && r.width > 10 && !b.disabled && !/delete|trash|remove/i.test(b.className + b.title); }); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, what: c.className + ' ' + (c.title || c.textContent || '').slice(0, 30) }; })()`);
      ok(target, 'a control in view');
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1 });
      await sleep(700);
      const after = await E(`document.querySelector('${pane}').scrollTop`);
      ok(Math.abs(after - before) <= 2, `scroll kept after clicking ${target.what}: ${before} → ${after}`);
      await p.key('Escape');
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); 1');
    });

    await test('autosave', 'AutoSave is on by default every 10 minutes, set in Settings › General; on the web it keeps a recovery copy', async () => {
      ok(await E('__msm.settings.get("autoSave")') !== false && Number(await E('__msm.settings.get("autoSaveMin")')) === 10, 'default on, 10 min');
      await E('__msm.run("settings")');
      await p.waitFor('!!document.querySelector("#settings-overlay")', 5000);
      await sleep(300);
      const rows = await E('[...document.querySelectorAll("#settings-overlay .settings-row")].map((r) => r.textContent.trim())');
      ok(rows.some((x) => /^AutoSave/.test(x)) && rows.some((x) => /^AutoSave every/.test(x)), `settings rows ${rows.slice(0, 8)}`);
      // change the interval through the field (number input) and check it is kept
      await E(`(() => { const r = [...document.querySelectorAll('#settings-overlay .settings-row')].find((x) => /^AutoSave every/.test(x.textContent.trim())); const i = r.querySelector('input'); i.value = '3'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(200);
      ok(Number(await E('__msm.settings.get("autoSaveMin")')) === 3, 'interval changed to 3');
      await p.key('Escape');
      await sleep(200);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); 1');
      // a changed document without a file: AutoSave keeps a recovery copy (the web build has no file to write)
      if (await E('!document.getElementById("start-page").hidden')) { await E('__msm.run("new")'); await p.waitFor('document.getElementById("start-page").hidden', 8000); }
      await E('__msm.store.change("title", (d) => { d.title = "AutoSave test"; }); 1');
      const r = await E('__msm.files.autoSaveFiles().then((x) => JSON.stringify(x))');
      const res = JSON.parse(r);
      ok(res.saved === 0 && res.recovered >= 1, `autosave result ${r}`);
      ok(await E('__msm.store.dirty') === true, 'a recovery copy does not mark the document saved');
    });

    await test('window', 'the dotted-triangle size marker sits at the bottom-right corner (desktop frameless window; hidden on the web and when maximized)', async () => {
      ok(await E('getComputedStyle(document.getElementById("win-resize-grip")).display') === 'none', 'hidden on the web');
      await E('document.body.classList.add("frameless"); 1');
      await sleep(100);
      const g = await rect('#win-resize-grip');
      const vw = await E('innerWidth'), vh = await E('innerHeight');
      ok(g && g.w >= 12 && vw - g.r <= 4 && vh - g.b <= 4, `corner ${JSON.stringify(g)} in ${vw}x${vh}`);
      ok(await E('document.querySelectorAll("#win-resize-grip svg circle").length') === 6, 'six dots in a triangle');
      ok(await E('getComputedStyle(document.getElementById("win-resize-grip")).cursor') === 'nwse-resize', 'resize cursor');
      await E('document.body.classList.add("maximized"); 1');
      ok(await E('getComputedStyle(document.getElementById("win-resize-grip")).display') === 'none', 'hidden when maximized');
      await E('document.body.classList.remove("maximized", "frameless"); 1');
    });

    await test('looks', 'primary buttons keep their colour icons visible; the UK flag keeps its colours in the toolbar', async () => {
      await E('document.documentElement.setAttribute("data-uitest", "1")');
      const flagStroke = await E(`(() => { const s = document.querySelector('#tb-lang svg.flag-icon path[stroke="#C8102E"], .flag-icon path[stroke="#C8102E"]'); return s ? getComputedStyle(s).stroke : 'none-found'; })()`);
      if (flagStroke !== 'none-found') ok(/200, 16, 46|c8102e/i.test(flagStroke), `UK flag red stroke is ${flagStroke}`);
      const chip = await E(`(() => { const b = document.createElement('div'); b.className = 'dialog-footer'; b.innerHTML = '<button class="primary"><span class="btn-ico"><svg></svg></span><span>x</span></button>'; document.body.appendChild(b); const c = getComputedStyle(b.querySelector('.btn-ico')).backgroundColor; b.remove(); return c; })()`);
      ok(/255, 255, 255/.test(chip), `icon chip on primary buttons: ${chip}`);
    });

    await test('pane', 'right-clicking the left, right and bottom panels opens a menu: their tabs (shown one ticked) and panel commands; text fields get Cut / Copy / Paste / Select All', async () => {
      if (await E('!__msm.store.doc')) { await E('__msm.run("new")'); await sleep(500); }
      await E(`(() => { const e = __msm.ops.insertShape('rect', { x: 300, y: 200, w: 200, h: 120 }); __msm.store.select([e.id]); return 1; })()`);
      await sleep(400);
      const menuAt = (sel) => E(`(() => { window.ContextMenu.hide(); const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing ' + ${JSON.stringify(sel)}; const q = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: q.left + 5, clientY: q.top + 5, button: 2 })); const m = document.getElementById('context-menu'); return [...m.querySelectorAll(':scope > .ctx-item')].filter((x) => x.getClientRects().length).map((x) => (x.querySelector('.ctx-label')?.textContent || '').trim() + (x.classList.contains('checked') ? ' ✓' : '')); })()`);
      const right = await menuAt('#right-actbar .rail-item');
      ok(Array.isArray(right) && right.includes('Format ✓') && right.includes('Review') && right.some((x) => /Task Pane/.test(x)), `right panel ${JSON.stringify(right)}`);
      const left = await menuAt('#left-tabs .panel-tab');
      ok(Array.isArray(left) && left.includes('Slides ✓') && left.includes('New Slide'), `left panel ${JSON.stringify(left)}`);
      const bottom = await menuAt('#bottom-tabs .panel-tab');
      ok(Array.isArray(bottom) && bottom.some((x) => /✓$/.test(x)) && bottom.some((x) => /Bottom/.test(x)), `bottom panel ${JSON.stringify(bottom)}`);
      const field = await menuAt('#inspector input[type=text]');
      ok(JSON.stringify(field) === JSON.stringify(['Cut', 'Copy', 'Paste', 'Select All']), `text field ${JSON.stringify(field)}`);
      // a part with its own menu keeps it (slide thumbnails)
      const thumb = await menuAt('#slides-list .thumb-row');
      ok(Array.isArray(thumb) && thumb.includes('Duplicate Slide') && !thumb.includes('Slides ✓'), `thumbnail ${JSON.stringify(thumb)}`);
      await E('window.ContextMenu.hide(); 1');
    });

    await test('pane', 'the second tool bar formats the selection: bold, size, alignment (real clicks); it shows the values and is greyed out with nothing selected', async () => {
      if (await E('!__msm.store.doc')) { await E('__msm.run("new")'); await sleep(500); }
      const id = await E(`(() => { const e = __msm.ops.insertShape('rect', { x: 300, y: 200, w: 260, h: 160 }); __msm.store.change('t', () => { const x = __msm.store.slide.elements.find((q) => q.id === e.id); x.text.paragraphs[0].runs = [{ text: 'bar' }]; }); __msm.store.select([e.id]); return e.id; })()`);
      await sleep(400);
      const el = () => E(`JSON.parse(JSON.stringify(__msm.store.slide.elements.find((q) => q.id === '${id}')))`);
      const press = async (title) => {
        const r = await E(`(() => { const b = [...document.querySelectorAll('#format-bar .fb-btn')].find((x) => x.title === ${JSON.stringify(title)}); if (!b || b.disabled) return null; const q = b.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
        ok(r, `format bar button ${title}`);
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
        await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r[0], y: r[1], button: 'left', buttons: 1, clickCount: 1 });
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r[0], y: r[1], button: 'left', clickCount: 1 });
        await sleep(250);
      };
      await press('Bold');
      ok((await el()).text.paragraphs[0].runs[0].b === true, 'bold');
      ok(await E(`[...document.querySelectorAll('#format-bar .fb-btn')].find((x) => x.title === 'Bold').classList.contains('on')`), 'Bold shows on');
      await press('Align Right');
      ok((await el()).text.paragraphs[0].align === 'right', 'right');
      await press('Text Bottom');
      ok((await el()).text.vAlign === 'bottom', 'bottom');
      await E(`(() => { const s = document.querySelector('#format-bar .fb-size'); s.value = '40'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(250);
      ok((await el()).text.paragraphs[0].runs[0].size === 40, 'size 40');
      // the Task Pane no longer repeats these
      ok(!(await E(`[...document.querySelectorAll('#inspector .insp-row > label')].some((l) => ['Font', 'Text Alignment'].includes(l.textContent.trim()))`)), 'not in the Task Pane');
      // nothing selected: greyed out
      await E('__msm.store.select([]); 1'); await sleep(250);
      ok(await E(`[...document.querySelectorAll('#format-bar .fb-group:not(.fb-clip):not(.fb-edit)')].every((g) => g.classList.contains('is-off'))`), 'greyed out with nothing selected');
      ok(await E(`[...document.querySelectorAll('#format-bar .fb-clip, #format-bar .fb-edit')].every((g) => !g.classList.contains('is-off'))`), 'clipboard and Find stay on');
    });

    await test('layout', 'a bigger window fits the slide to it (also after a zoom of one\'s own); hiding a panel keeps a chosen zoom', async () => {
      if (await E('!__msm.store.doc')) { await E('__msm.run("new")'); await sleep(500); }
      await p.unpinViewport();
      const size = async (w, h) => { await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
      const z = () => E('__msm.canvas.zoom');
      await size(1300, 800);
      const small = await z();
      await size(1800, 1050);
      const big = await z();
      ok(big > small * 1.3, `fit follows the window ${small} → ${big}`);
      await E('__msm.canvas.setZoom(0.4); 1'); await sleep(200);
      await E('__msm.ui.togglePanel("left"); 1'); await sleep(400);
      ok(Math.abs(await z() - 0.4) < 1e-6, 'a panel hidden: the chosen zoom stays');
      await E('__msm.ui.togglePanel("left"); 1'); await sleep(400);
      await size(1600, 950);
      ok(await z() > 0.5 && await E('__msm.canvas.fitMode'), `the window resized: fitted again (${await z()})`);
      await p.send('Emulation.clearDeviceMetricsOverride');
      await p.pinViewport();
      await sleep(300);
    });

    await test('layout', 'rulers, grid, guides and snap: on / off buttons on the tool bar; the ruler\'s right-click menu sets its units and origin; the grid has major and centre lines', async () => {
      if (await E('!__msm.store.doc')) { await E('__msm.run("new")'); await sleep(500); }
      for (const c of ['rulers', 'grid', 'guides', 'snap']) ok(await E(`!!document.querySelector('#toolbar [data-cmd="${c}"]')`), `tool bar button ${c}`);
      const pressed = (c) => E(`document.querySelector('#toolbar [data-cmd="${c}"]').classList.contains('active')`);
      const gridWas = await E('!!__msm.settings.get("showGrid")');
      await E(`document.querySelector('#toolbar [data-cmd="grid"]').click(); 1`); await sleep(250);
      ok(await E('!!__msm.settings.get("showGrid")') === !gridWas && await pressed('grid') === !gridWas, 'Grid button toggles and shows its state');
      if (!(await E('!!__msm.settings.get("showGrid")'))) { await E(`document.querySelector('#toolbar [data-cmd="grid"]').click(); 1`); await sleep(250); }
      ok(await E('!!document.querySelector("#canvas-slide-host .grid-overlay") && document.querySelectorAll("#canvas-slide-host .grid-overlay .grid-centre").length === 0'), 'the grid, without separate centre lines (user rule)');
      // the ruler's menu
      await E(`(() => { const r = document.getElementById('ruler-h').getBoundingClientRect(); document.getElementById('ruler-h').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 200, clientY: r.top + 8, button: 2 })); return 1; })()`);
      await sleep(400);
      const rows = await E(`[...document.querySelectorAll('#context-menu > .ctx-item .ctx-label')].map((x) => x.textContent.trim())`);
      ok(rows.includes('Ruler units') && rows.includes('Ruler origin') && rows.includes('Grid'), `ruler menu ${JSON.stringify(rows)}`);
      await E('window.ContextMenu.hide(); 1');
      await E('__msm.settings.set("rulerUnit", "cm"); __msm.settings.set("rulerOrigin", "center"); 1'); await sleep(200);
      ok(await E('__msm.settings.get("rulerUnit") === "cm" && __msm.settings.get("rulerOrigin") === "center"'), 'units and origin set');
      await E('__msm.settings.set("rulerUnit", "px"); __msm.settings.set("rulerOrigin", "topLeft"); __msm.settings.set("showGrid", ' + gridWas + '); 1');
      noErrors();
    });

    await test('layout', 'both side panels: an activity bar with an icon and vertical label per section / tab, also when folded; a click opens the panel on that part; no fold / expand buttons', async () => {
      await E('(__msm.ui.togglePanel("left", false), __msm.ui.togglePanel("right", false), 1)'); await sleep(400);
      const info = await E(`(() => {
        const read = (side) => [...document.querySelectorAll('#' + side + '-actbar .rail-item')].map((b) => { const r = b.getBoundingClientRect(); const lab = b.querySelector('.panel-rail-title'); return { part: b.dataset.part || '', label: lab.textContent, vertical: getComputedStyle(lab).writingMode.startsWith('vertical'), icon: !!b.querySelector('.rail-ico svg'), inside: r.top >= 0 && r.bottom <= innerHeight && r.width > 0 }; });
        return { left: read('left'), right: read('right') };
      })()`);
      const L = info.left.filter((x) => x.part).map((x) => x.label), R = info.right.filter((x) => x.part).map((x) => x.label);
      ok(JSON.stringify(L) === JSON.stringify(['Slides & Outline', 'Insert & Shapes', 'Image Library']), `left parts ${JSON.stringify(L)}`);
      ok(R.length === 7 && R.includes('Design') && R.includes('Format') && R.includes('Review') && R.every((x) => !/ABC/.test(x)), `right parts ${JSON.stringify(R)}`);
      ok([...info.left, ...info.right].every((x) => x.vertical && x.icon && x.inside), `icon + vertical label, nothing cut: ${JSON.stringify(info)}`);
      ok(!(await E('!!document.querySelector("#left-actbar .rail-expand, #right-actbar .rail-expand")')), 'no fold / expand buttons on the bars');
      // a click on a part: the panel opens on it
      await E('document.getElementById("left-stack")._stack.setActive("nav"); 1');
      await E('(__msm.ui.togglePanel("left", false), 1)'); await sleep(300);
      await clickSel('#left-actbar .rail-item[data-part="imglib"]'); await sleep(500);
      ok(await E('__msm.ui.panelOpen("left") && !document.getElementById("left-stack")._stack.isFolded("imglib")'), 'left opens with the image library unfolded');
      await clickSel('#right-actbar .rail-item[data-part="animate"]'); await sleep(500);
      ok(await E('__msm.ui.panelOpen("right") && document.querySelector("#right-tabs .panel-tab.active")?.dataset.tab === "animate"'), 'right opens on Animations');
      // Korean labels too
      await E('__msm.ui.setLanguage("ko"); 1'); await sleep(500);
      await E('(__msm.ui.togglePanel("right", false), 1)'); await sleep(300);
      ok(await E('[...document.querySelectorAll("#right-actbar .panel-rail-title")].map((x) => x.textContent).includes("서식")'), 'Korean labels');
      await E('__msm.ui.setLanguage("en"); 1'); await sleep(400);
      await E('(__msm.ui.togglePanel("right", true), 1)'); await sleep(300);
      noErrors();
    });

    await test('pane', 'every Task Pane change applies at once: a number or a name typed (no Enter, still in the field) changes the object; one undo step per field edit', async () => {
      const id = await E(`(() => { __msm.ui.showInspector('format'); const e = __msm.ops.insertShape('rect', { x: 200, y: 150, w: 200, h: 100 }); __msm.store.select([e.id]); return e.id; })()`);
      await sleep(500);
      const xField = await E(`(() => { const f = [...document.querySelectorAll('#inspector .num-field')].find((n) => n.querySelector('.nf-lbl')?.textContent.trim() === 'X' && n.input.value === '200'); if (!f) return null; f.input.setAttribute('data-t', 'x'); return 1; })()`);
      ok(xField, 'X field');
      await E(`document.querySelector('#inspector [data-t="x"]').scrollIntoView({ block: 'center' }), 1`); await sleep(150);
      await clickSel('#inspector [data-t="x"]');
      await E(`(() => { const i = document.querySelector('#inspector [data-t="x"]'); i.select(); return 1; })()`);
      await p.send('Input.insertText', { text: '3' }); await sleep(80);
      await p.send('Input.insertText', { text: '33' }); await sleep(500);
      const x = await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').x`);
      ok(x === 333 && await E('document.activeElement?.dataset.t === "x"'), `applied while typing, focus kept: x=${x} `);
      ok(await E(`getComputedStyle(__msm.canvas.elNode('${id}')).left`) === '333px', 'drawn there');
      // the name field (a plain text input)
      await E(`(() => { const n = document.querySelector('#inspector .insp-sec input[type="text"]'); n.setAttribute('data-t', 'name'); return 1; })()`);
      await E(`document.querySelector('#inspector [data-t="name"]').scrollIntoView({ block: 'center' }), 1`); await sleep(150);
      await clickSel('#inspector [data-t="name"]');
      await E(`(() => { const i = document.querySelector('#inspector [data-t="name"]'); i.select(); return 1; })()`);
      await p.send('Input.insertText', { text: 'Live name' }); await sleep(500);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').name`) === 'Live name', 'name applied while typing');
      // one undo step for the name, one for X
      await E('document.activeElement.blur(); 1'); await sleep(200);
      await E('__msm.run("undo")'); await sleep(200);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').name`) !== 'Live name' && await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').x`) === 333, 'undo: the name in one step ');
      await E('__msm.run("undo")'); await sleep(200);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').x`) === 200, `undo: X in one step (${await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').x`)})`);
      noErrors();
    });

    await test('layout', 'the grid is laid from the slide centre: a strong grid line passes through it (no separate centre lines), and Snap to Grid snaps to the lines shown', async () => {
      const r = await E(`(async () => {
        __msm.settings.set('showGrid', true); __msm.settings.set('gridSize', 20);
        await new Promise((r) => setTimeout(r, 300));
        const out = [];
        for (const w of [1280, 1250]) {
          __msm.store.change('size', (d) => { d.size.w = w; });
          await new Promise((r) => setTimeout(r, 300));
          const g = document.querySelector('#canvas-slide-host .grid-overlay');
          const pos = getComputedStyle(g).backgroundPosition.split(',').map((p) => p.trim().split(' ').map(parseFloat));
          const line = 1 / Math.max(__msm.canvas.zoom, 0.25);
          const cx = w / 2;   // the slide's centre (no centre lines are drawn: a strong grid line passes there)
          const majorX = pos[0][0] + line / 2, minorX = pos[2][0] + line / 2;
          const near = (d, step) => { const m = ((d % step) + step) % step; return Math.min(m, step - m) < 0.01; };   // a multiple, up to rounding
          out.push({ w, cx, onMajor: near(cx - majorX, 100), onMinor: near(cx - minorX, 20) });
        }
        // snap: a shape moved with Snap to Grid lands on a line of that grid (nothing else on the slide to snap to)
        __msm.store.change('clear', (d) => { __msm.store.slide.elements = []; d.settings.guides = []; });
        __msm.settings.set('snap', true);
        const ox = ((1250 / 2) % 20 + 20) % 20;
        const b = __msm.canvas.snapBox({ x: 203, y: 100, w: 50, h: 50 }, ['none']);
        __msm.settings.set('snap', false); __msm.settings.set('showGrid', false);
        __msm.store.change('size', (d) => { d.size.w = 1280; });
        return { out, snappedX: 203 + b.dx, ox };
      })()`);
      ok(r.out.every((o) => o.onMajor && o.onMinor), `centre on grid lines ${JSON.stringify(r.out)}`);
      const m = ((r.snappedX - r.ox) % 20 + 20) % 20;
      ok(Math.min(m, 20 - m) < 0.01, `snap to the grid shown ${JSON.stringify(r)}`);
      noErrors();
    });

    await test('layout', 'moving an object: a line in its own colour with a "Centre" tag shows when it sits on the slide centre — also with smart guides off', async () => {
      const mv = (type, x, y, buttons) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
      const at = (x, y) => E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [r.left + ${x} * z, r.top + ${y} * z]; })()`);
      const id = await E(`(() => { __msm.store.change('c', () => { __msm.store.slide.elements = []; }); const e = __msm.ops.insertShape('rect', { x: 200, y: 160, w: 200, h: 120 }); __msm.store.select([e.id]); return e.id; })()`);
      await sleep(300);
      const drag = async (smart) => {
        await E(`(__msm.settings.set('smartGuides', ${smart}), __msm.settings.set('snap', false), 1)`);
        await E(`(__msm.store.change('p', () => { const e = __msm.store.slide.elements[0]; e.x = 200; e.y = 160; }), 1)`); await sleep(200);
        const [x0, y0] = await at(300, 220);
        const w = await E('__msm.store.doc.size.w / 2'), h = await E('__msm.store.doc.size.h / 2');
        const [x1, y1] = await at(w + 1, h + 1);   // within the snap distance of the centre
        await mv('mouseMoved', x0, y0, 0); await mv('mousePressed', x0, y0, 1);
        for (let i = 1; i <= 10; i++) { await mv('mouseMoved', x0 + ((x1 - x0) * i) / 10, y0 + ((y1 - y0) * i) / 10, 1); await sleep(20); }
        await sleep(100);
        const during = await E(`[...document.querySelectorAll('.guide-line.centre')].map((g) => g.classList.contains('v') ? 'v' : 'h').sort().join() + '|' + getComputedStyle(document.querySelector('.guide-line.centre'), '::after').content + '|' + getComputedStyle(document.querySelector('.guide-line.centre.v')).borderLeftStyle`);
        await mv('mouseReleased', x1, y1, 0); await sleep(250);
        return { during, after: await E(`document.querySelectorAll('.guide-line').length`), el: await E(`(() => { const e = __msm.store.slide.elements[0]; return [e.x + e.w / 2, e.y + e.h / 2]; })()`), cw: w, ch: h };
      };
      const on = await drag(true);
      ok(on.during.startsWith('h,v|') && /Centre/.test(on.during) && on.during.endsWith('|dashed'), `while moving (dashed): ${JSON.stringify(on)}`);
      ok(on.after === 0 && on.el[0] === on.cw && on.el[1] === on.ch, `on the centre after the release, guides gone: ${JSON.stringify(on)}`);
      const off = await drag(false);
      ok(off.during.startsWith('h,v|'), `smart guides off: still the centre ${JSON.stringify(off)}`);
      await E(`(__msm.settings.set('smartGuides', true), __msm.store.select(['${id}']), __msm.run('delete'), 1)`);
      noErrors();
    });

    await test('pane', 'Task Pane values are − value + fields, not sliders: centred, the buttons step, a typed value applies; the right activity bar picks the tab', async () => {
      const id = await E(`(() => { const e = __msm.ops.insertShape('rect', { x: 200, y: 150, w: 200, h: 120 }); __msm.store.select([e.id]); return e.id; })()`);
      // the bar: Animations, then Format (a click on the tab already shown would fold the panel)
      await E('(__msm.ui.togglePanel("right", true), 1)'); await sleep(200);
      await clickSel('#right-actbar .rail-item[data-part="animate"]'); await sleep(400);
      ok(await E('document.querySelector("#right-tabs .panel-tab.active")?.dataset.tab') === 'animate', 'the bar shows Animations');
      await clickSel('#right-actbar .rail-item[data-part="format"]'); await sleep(500);
      ok(await E('document.querySelector("#right-tabs .panel-tab.active")?.dataset.tab') === 'format', 'the bar shows Format');
      ok(await E('document.querySelectorAll("#inspector input[type=range]").length') === 0, 'no sliders in the Task Pane');
      const op = await E(`(() => { const row = [...document.querySelectorAll('#inspector .insp-row')].find((r) => r.querySelector('label')?.textContent.trim() === 'Opacity' && r.querySelector('.stepper') && r.getBoundingClientRect().width > 0);   /* the one shown (a folded section has one too) */ if (!row) return null; const s = row.querySelector('.stepper'); s.input.setAttribute('data-t', 'op'); s.scrollIntoView({ block: 'center' }); const b = s.querySelectorAll('button'); b[0].setAttribute('data-t', 'op-'); b[1].setAttribute('data-t', 'op+'); return { value: s.input.value, align: getComputedStyle(s.input).textAlign }; })()`);
      ok(op && op.value === '100' && op.align === 'center', `opacity field ${JSON.stringify(op)}`);
      await sleep(200);
      await clickSel('[data-t="op-"]'); await sleep(250);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').opacity`) === 0.99, '− steps down');
      // the pane drew itself again after the step: find the field once more
      await E(`(() => { const row = [...document.querySelectorAll('#inspector .insp-row')].find((r) => r.querySelector('label')?.textContent.trim() === 'Opacity' && r.querySelector('.stepper') && r.getBoundingClientRect().width > 0); const s = row.querySelector('.stepper'); s.input.setAttribute('data-t', 'op'); s.scrollIntoView({ block: 'center' }); return s.input.value; })()`); await sleep(150);
      await clickSel('[data-t="op"]');
      await E(`(() => { const i = document.querySelector('[data-t="op"]'); i.select(); return 1; })()`);
      await p.send('Input.insertText', { text: '40' }); await sleep(500);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').opacity`) === 0.4, 'a typed value applies');
      await E('document.activeElement.blur(); 1');
      await E(`(__msm.store.select(['${id}']), __msm.run('delete'), 1)`);
      noErrors();
    });

    await test('help', 'About follows the other programs (MyUMLMaker layout): icon, name and version, tagline, description, the build table with an icon per row (author included), Copy and Done', async () => {
      await E('__msm.run("about")');
      await p.waitFor('!!document.querySelector("#about-overlay.visible .about-table")', 6000);
      const r = await E(`(() => { const o = document.querySelector('#about-overlay'); const icon = o.querySelector('.about-icon'); return {
        icon: icon && icon.getBoundingClientRect().width, name: o.querySelector('.about-name')?.textContent, tag: o.querySelector('.about-tagline')?.textContent, desc: (o.querySelector('.about-description')?.textContent || '').length,
        rows: [...o.querySelectorAll('.about-table dt')].map((d) => [d.textContent.trim(), !!d.querySelector('svg')]), values: [...o.querySelectorAll('.about-table dd')].map((d) => d.textContent),
        buttons: [...o.querySelectorAll('.dialog-footer button')].map((b) => b.textContent.trim()) }; })()`);
      await E('[...document.querySelectorAll("#about-overlay .dialog-footer button")].pop()?.click(); 1').catch(() => 0);
      ok(r.icon >= 90 && /^MySpeechMaster v1\.0\.1$/.test(r.name.trim()) && r.tag && r.desc > 80, `head ${JSON.stringify(r)}`);
      ok(JSON.stringify(r.rows.map((x) => x[0])) === JSON.stringify(['Version', 'Build date', 'Commit', 'Target', 'Build profile', 'Runtime', 'Platform', 'Author']) && r.rows.every((x) => x[1]), `rows ${JSON.stringify(r.rows)}`);
      ok(r.values[0] === '1.0.1' && /SHKWON/.test(r.values[7]), `values ${JSON.stringify(r.values)}`);
      ok(JSON.stringify(r.buttons) === JSON.stringify(['Copy', 'Done']), `buttons ${JSON.stringify(r.buttons)}`);
      await sleep(300);
      ok(!(await E('!!document.querySelector("#about-overlay.visible")')), 'Done closes');
      noErrors();
    });

    await test('layout', 'the mouse wheel turns the pages over the document (down = next, up = previous; one page per turn); Ctrl + wheel still zooms', async () => {
      await E('(window.ContextMenu?.hide?.(), document.querySelectorAll(".dialog-overlay.visible .dialog-footer button:last-child").forEach((b) => b.click()), 1)'); await sleep(200);
      await E(`(() => { __msm.run('new'); return 1; })()`); await sleep(600);
      await E(`(() => { for (let i = 0; i < 3; i++) __msm.ops.addSlide('blank'); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.canvas.fit(); return 1; })()`); await sleep(400);
      const r = await E(`(() => { const q = document.getElementById('canvas-scroll').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
      const wheel = async (dy) => { await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1], button: 'none' }); await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r[0], y: r[1], deltaX: 0, deltaY: dy }); await sleep(450); };
      await wheel(120);
      ok(await E('__msm.store.slideIndex') === 1, `down → next: ${await E('__msm.store.slideIndex')}`);
      await wheel(120);
      ok(await E('__msm.store.slideIndex') === 2, 'down again');
      await wheel(-120);
      ok(await E('__msm.store.slideIndex') === 1, 'up → previous');
      // a flick (many events at once) turns one page
      await E(`(() => { const sc = document.getElementById('canvas-scroll'); for (let i = 0; i < 6; i++) sc.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true, clientX: ${r[0]}, clientY: ${r[1]} })); return 1; })()`);   // one flick: events a few ms apart
      await sleep(450);
      ok(await E('__msm.store.slideIndex') === 2, `one page per flick: ${await E('__msm.store.slideIndex')}`);
      // quick notches each turn a page at once (no wait between pages)
      await E(`(__msm.store.goto(__msm.store.doc.slides[0].id), 1)`); await sleep(150);
      for (let i = 0; i < 3; i++) { await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r[0], y: r[1], deltaX: 0, deltaY: 120 }); await sleep(120); }
      ok(await E('__msm.store.slideIndex') === 3, `quick notches: ${await E('__msm.store.slideIndex')}`);
      await E(`(__msm.store.goto(__msm.store.doc.slides[2].id), 1)`); await sleep(150);
      const z0 = await E('__msm.canvas.zoom');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r[0], y: r[1], deltaX: 0, deltaY: -120, modifiers: 2 }); await sleep(300);
      ok(await E('__msm.canvas.zoom') > z0 && await E('__msm.store.slideIndex') === 2, 'Ctrl + wheel zooms, no page turn');
      await E('(__msm.canvas.fit(), 1)');
      noErrors();
    });

    await test('layout', 'resizing an object shows its content at the new size while dragging (a group\'s members, a shape\'s outline), before the mouse is released', async () => {
      await E('(window.ContextMenu?.hide?.(), 1)');
      await E(`([...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((b) => /Later/.test(b.textContent))?.click(), 1)`); await sleep(300);   // the startup tutorial popup (this test run alone)
      if (!(await E('!!__msm.store.doc'))) { await E(`(__msm.run('new'), 1)`); await sleep(800); }
      const ids = await E(`(() => { const st = __msm.store, o = __msm.ops; st.change('blank', (d) => { const s = st.slide; s.elements = []; });
        const a = o.insertShape('rect', { x: 200, y: 150, w: 100, h: 100 }); const b = o.insertShape('ellipse', { x: 350, y: 150, w: 100, h: 100 });
        st.select([a.id, b.id]); __msm.run('group'); const g = st.selected()[0]; __msm.canvas.fit(); return { g: g.id, a: a.id, b: b.id }; })()`);
      await sleep(400);
      const wOf = (id) => E(`(() => { const n = document.querySelector('#canvas-slide-host .slide-layer .el[data-id="${id}"]'); return n ? n.getBoundingClientRect().width : 0; })()`);
      const w0 = await wOf(ids.a);
      const h = await E(`(() => { const hs = document.querySelectorAll('#overlay-layer .sel-handle:not(.rot):not(.adj):not(.pt)'); const q = hs[3].getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2, hs.length]; })()`);
      ok(h[2] >= 8, `handles ${h[2]}`);
      const under = await E(`(() => { const n = document.elementFromPoint(${h[0]}, ${h[1]}); return n ? n.tagName + '.' + n.className + '#' + n.id : null; })()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: h[0], y: h[1], button: 'none' });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: h[0], y: h[1], button: 'left', buttons: 1, clickCount: 1 });
      for (let i = 1; i <= 6; i++) { await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: h[0] + i * 25, y: h[1], button: 'left', buttons: 1 }); await sleep(30); }
      await sleep(120);
      const wMid = await wOf(ids.a);
      const docW = await E(`__msm.store.slide.elements[0].children.find((c) => c.id === '${ids.a}').w`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: h[0] + 150, y: h[1], button: 'left', buttons: 0, clickCount: 1 }); await sleep(300);
      const wEnd = await wOf(ids.a);
      ok(docW === 100, `the document changes only on release ${docW}`);
      ok(wMid > w0 * 1.3, `the member grows while dragging ${w0} → ${wMid} end ${wEnd} handle ${JSON.stringify(h)} doc ${await E('JSON.stringify(__msm.store.slide.elements.map((e) => [e.type, Math.round(e.w), (e.children || []).map((c) => Math.round(c.w))]))')} err ${JSON.stringify(p.errors.slice(-3))} under ${under}`);
      ok(Math.abs(wEnd - wMid) < 3, `released at the size shown ${wMid} / ${wEnd}`);
      noErrors();
    });

    await test('file', 'Save As lists every format (desktop file dialog): MySpeechMaster, PPTX, PPT 97-2003, ODP …; a PPT / PPTX document starts on its own format; Save ▾ has Save in Other Format', async () => {
      const r = await E(`import('/js/io/platform.js').then((P) => ({ plain: P.saveAsFilters().map((f) => f.extensions[0]), ppt: P.saveAsFilters('ppt').map((f) => f.extensions[0]), pptName: P.saveAsFilters('ppt')[0].name }))`);
      ok(JSON.stringify(r.plain) === JSON.stringify(['spch', 'pptx', 'ppt', 'odp', 'ppsx', 'potx', 'pptm']), `formats ${JSON.stringify(r.plain)}`);
      ok(r.ppt[0] === 'ppt' && r.ppt.length === 7 && /97-2003/.test(r.pptName), `PPT first ${JSON.stringify(r)}`);
      const items = await E(`(() => { const b = document.querySelector('#tb-save + .split-arrow'); const q = b.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: items[0], y: items[1], button: 'none' });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: items[0], y: items[1], button: 'left', buttons: 1, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: items[0], y: items[1], button: 'left', buttons: 0, clickCount: 1 }); await sleep(300);
      const labels = await E('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].map((e) => e.textContent.trim())');
      ok(labels.some((l) => /Other Format/i.test(l)), `Save ▾ ${JSON.stringify(labels)}`);
      await E('window.ContextMenu.hide(); 1');
      noErrors();
    });

    await test('format', 'Set as Default Shape / Text Box / Line: new ones start with that look (right-click menu), arrow heads still follow the kind of line', async () => {
      const r = await E(`(async () => {
        const m = await import('/js/core/model.js');
        const o = __msm.ops;
        const sh = o.insertShape('rect', { x: 100, y: 100, w: 200, h: 120 });
        o.updateEl(sh.id, 'look', (e) => { e.fill = { type: 'solid', color: '#123456' }; e.line = { color: '#abcdef', width: 5, dash: 'dash', head: 'none', tail: 'none' }; e.text = m.textBody([m.paragraph('x', { align: 'right' }, { b: true, color: '#ff00ff', size: 30 })], { vAlign: 'bottom' }); });
        __msm.store.select([sh.id]);
        const { elementMenu } = await import('/js/editor/menus.js');
        const top = elementMenu(__msm.store.selected()[0]).filter(Boolean); const more = top.find((i) => i.label === 'More'); const sub = more ? (typeof more.submenu === 'function' ? more.submenu() : more.submenu) : []; const labels = (sub || []).filter(Boolean).map((i) => i.label);   // under More
        __msm.run('setDefaultShape');
        const n = o.insertShape('ellipse', { x: 400, y: 100, w: 100, h: 100 });
        const tb = o.insertText('');
        o.updateEl(tb.id, 'look', (e) => { e.fill = { type: 'solid', color: '#eeeeee' }; e.text.paragraphs[0].runs[0].font = 'Georgia'; });
        __msm.store.select([tb.id]); __msm.run('setDefaultText');
        const tb2 = o.insertText('hello');
        const ln = o.insertLine('line', { x: 100, y: 500, w: 300, h: 0 });
        o.updateEl(ln.id, 'look', (e) => { e.line = { ...e.line, color: '#00aa00', width: 9 }; });
        __msm.store.select([ln.id]); __msm.run('setDefaultLine');
        const ln2 = o.insertLine('line', { x: 100, y: 550, w: 300, h: 0 });
        const ar = o.insertLine('arrow', { x: 100, y: 600, w: 300, h: 0 });
        const r0 = n.text.paragraphs[0];
        return { labels, fill: n.fill.color, line: [n.line.color, n.line.width, n.line.dash], shape: n.shape, x: n.x, run: [r0.runs[0].b, r0.runs[0].color, r0.runs[0].size], para: r0.align, vAlign: n.text.vAlign,
          tb: [tb2.fill.color, tb2.text.paragraphs[0].runs[0].font, tb2.text.paragraphs[0].runs[0].text], ln: [ln2.line.color, ln2.line.width, ln2.line.tail], ar: [ar.line.color, ar.line.tail],
          saved: !!__msm.store.doc.settings.defaults?.shape };
      })()`);
      ok(r.labels.includes('Set as Default Shape') && !r.labels.includes('Set as Default Line'), `menu ${JSON.stringify(r.labels)}`);
      ok(r.fill === '#123456' && r.line.join() === '#abcdef,5,dash' && r.shape === 'ellipse' && r.x === 400, `shape look ${JSON.stringify(r)}`);
      ok(r.run.join() === 'true,#ff00ff,30' && r.para === 'right' && r.vAlign === 'bottom', `shape text look ${JSON.stringify(r)}`);
      ok(r.tb.join() === '#eeeeee,Georgia,hello', `text box ${JSON.stringify(r.tb)}`);
      ok(r.ln.join() === '#00aa00,9,none' && r.ar.join() === '#00aa00,triangle', `lines ${JSON.stringify(r)}`);
      ok(r.saved, 'kept in the document');
      noErrors();
    });

    await test('search', 'command search: Alt+Q, Korean or English words, ↓ and Enter run the command, greyed when it cannot run, Esc closes, recent first', async () => {
      const keyQ = async () => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81, modifiers: 1 }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81, modifiers: 1 }); await sleep(350); };
      const keyDown = async (k, code, vk) => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(250); };
      ok(!(await E('!!document.getElementById("cmd-search")')), 'no search box on the title bar (user rule 2026-12-05)');
      // the toolbar's Find a Command button opens the pop-up right under it
      await E('window.ContextMenu?.hide?.(); 1');
      const fb = await rect('#tb-commandSearch');
      ok(fb, 'Find a Command button on the toolbar');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fb.l + fb.w / 2, y: fb.t + fb.h / 2, button: 'none' });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fb.l + fb.w / 2, y: fb.t + fb.h / 2, button: 'left', buttons: 1, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fb.l + fb.w / 2, y: fb.t + fb.h / 2, button: 'left', buttons: 0, clickCount: 1 }); await sleep(300);
      const pop = await rect('#cmd-search-pop');
      ok(pop && pop.h > 20 && Math.abs(pop.t - fb.b) < 12 && await E('document.activeElement?.classList.contains("cs-input")'), `pop-up under the button ${JSON.stringify({ pop, fb })}`);
      await keyDown('Escape', 'Escape', 27);
      await E('__msm.store.select([]); 1');
      await keyQ();
      ok(await E('!document.getElementById("cmd-search-pop").hidden && document.activeElement?.classList.contains("cs-input")'), 'open, typing goes into it');
      await p.send('Input.insertText', { text: 'ungroup' }); await sleep(250);
      const rows = await E('[...document.querySelectorAll(".cs-row")].map((r) => [r.querySelector(".cs-label").textContent, r.classList.contains("off")])');
      ok(rows[0]?.[0] === 'Ungroup' && rows[0][1] === true, `greyed with nothing selected: ${JSON.stringify(rows)}`);
      await keyDown('Escape', 'Escape', 27);
      ok(await E('document.getElementById("cmd-search-pop").hidden'), 'Esc closes');
      // a Korean name works in English too; Enter runs it
      const n0 = await E('__msm.store.doc.slides.length');
      await keyQ();
      await p.send('Input.insertText', { text: '새 슬라이드' }); await sleep(250);
      ok(await E('document.querySelector(".cs-row.sel .cs-label")?.textContent') === 'New Slide', `ko words: ${await E('[...document.querySelectorAll(".cs-label")].map((x) => x.textContent).join()')}`);
      await keyDown('Enter', 'Enter', 13); await sleep(300);
      ok(await E('__msm.store.doc.slides.length') === n0 + 1 && await E('document.getElementById("cmd-search-pop").hidden'), 'ran New Slide and closed');
      // empty box: the last ones used first
      await keyQ();
      ok(await E('document.querySelector(".cs-row .cs-label")?.textContent') === 'New Slide', 'recent first');
      await keyDown('Escape', 'Escape', 27);
      noErrors();
    });

    await test('layout', 'frequently used commands are on the tool bars (one line each, within the minimum width); their ▾ menus hold the relatives', async () => {
      const r = await E(`(async () => {
        const minW = await __msm.ui.fitWindowMin();
        const tb = [...document.querySelectorAll('#toolbar [data-cmd]')].map((b) => b.dataset.cmd);
        const tops = (sel) => [...new Set([...document.querySelectorAll(sel)].filter((b) => b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().top)))];
        const fb = [...document.querySelectorAll('#format-bar .fb-clip button, #format-bar .fb-edit button')].map((b) => b.title);
        return { minW, tb, tbTops: tops('#toolbar .toolbar-btn'), fbTops: tops('#format-bar .fb-btn'), fb };
      })()`);
      for (const id of ['new', 'open', 'save', 'print', 'exportDoc', 'undo', 'redo', 'formatPainter', 'newSlide', 'textBox', 'image', 'table', 'video', 'line', 'drawTab', 'front', 'group', 'rotateR', 'rulers', 'addAnim', 'playStart']) ok(r.tb.includes(id), `toolbar ${id}: ${r.tb}`);
      for (const w of ['Paste', 'Cut', 'Copy', 'Hyperlink', 'Memo', 'Find', 'Replace']) ok(r.fb.some((x) => x.startsWith(w)), `format bar ${w}: ${JSON.stringify(r.fb)}`);
      ok(r.tbTops.length === 1 && r.fbTops.length === 1, `one line each ${JSON.stringify(r)}`);
      ok(r.minW <= 1500, `minimum width ${r.minW}`);
      // the minimum keeps the menu bar on one row with every label and the full search box (user rule 2026-12-05:
      // tool bars two rows, menu bar one, nothing changes at the smallest window)
      const mb = await E(`(async () => { const M = await import('/js/editor/menubarFit.js'); const need = M.menubarMinWidth(); const box = document.getElementById('menubar-menus');
        return { need, minW: await __msm.ui.fitWindowMin(), rows: box.dataset.rows, wrap: box.classList.contains('mb-wrap'), search: document.getElementById('cmd-search')?.className || '', vw: document.documentElement.clientWidth,
          about: (() => { const b = document.getElementById('tb-about'); const q = b.getBoundingClientRect(); return [Math.round(q.right), Math.round(document.getElementById('toolbar').getBoundingClientRect().right)]; })() }; })()`);
      ok(mb.minW >= mb.need && mb.need > 900, `minimum includes the one-row menu bar ${JSON.stringify(mb)}`);
      ok(mb.rows === '1' && !mb.wrap && !/cs-compact|cs-hidden/.test(mb.search), `menu bar one row, search box whole ${JSON.stringify(mb)}`);
      ok(mb.about[0] <= mb.about[1], `About inside the tool bar ${JSON.stringify(mb.about)}`);
      // the ▾ of Group, Rotate, Animation, Picture, Video, Paste
      const caret = async (sel) => { await E('window.ContextMenu.hide(); 1'); const q = await rect(sel); ok(q, sel); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: q.l + q.w / 2, y: q.t + q.h / 2, button: 'none' }); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: q.l + q.w / 2, y: q.t + q.h / 2, button: 'left', buttons: 1, clickCount: 1 }); await sleep(120); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: q.l + q.w / 2, y: q.t + q.h / 2, button: 'left', buttons: 0, clickCount: 1 }); await sleep(250); return ctxLabels(); };
      const after = (id) => `#tb-${id} + .split-arrow`;
      const want = { group: ['Group', 'Ungroup', 'Regroup'], rotateR: ['Rotate Right 90°', 'Flip Horizontal', 'Flip Vertical'], addAnim: ['Animation Pane'], image: ['Icon…', 'Image Library…', 'Screenshot…'], video: ['Audio…'], front: ['Bring Forward', 'Send Backward', 'Send to Back'] };
      for (const [id, labels] of Object.entries(want)) {
        const got = await caret(after(id));
        for (const l of labels) ok(got.some((g) => g.startsWith(l.replace('…', ''))), `${id} ▾ ${l}: ${JSON.stringify(got)}`);
      }
      const pm = await caret('#format-bar .fb-caret');
      ok(pm.some((g) => /Paste Special/.test(g)) && pm.some((g) => /Duplicate/.test(g)), `paste ▾ ${JSON.stringify(pm)}`);
      await E('window.ContextMenu.hide(); 1');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close?.();
  }
}
