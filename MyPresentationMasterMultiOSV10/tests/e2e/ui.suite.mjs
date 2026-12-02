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
      ok(/MySpeechMaster/.test(await E('document.querySelector(".about-name").textContent')) && /v1\.0\.0/.test(await E('document.querySelector(".about-name").textContent')), 'name and version');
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
      await p.waitFor('!!document.querySelector(".help-box")', 6000);
      ok(await E('/Tutorial/.test(document.querySelector(".help-box .dialog-title, .help-box").textContent)'), 'tutorial window');
      await p.key('Escape');
      await sleep(300);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click())');
      await sleep(200);
      noErrors();
    });

    await test('theme', 'the theme drop-down stays open after the click is released (real mouse)', async () => {
      await clickSel('#tb-theme-list');
      await sleep(400);
      ok(await menuOpen(), 'menu closed after the release');
      const labels = await ctxLabels();
      ok(labels[0] === 'Custom Theme' && /^Custom Theme Settings/.test(labels[1]), `custom theme items first: ${labels.slice(0, 3)}`);
      ok(await E('document.querySelectorAll("#context-menu .ctx-item").length') >= 22, 'dark + light themes listed');
      await p.key('Escape');
      await sleep(200);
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
      await E('[...document.querySelectorAll("#context-menu .ctx-item")].find((e) => e.textContent.trim() === "Custom Theme").click()');
      await sleep(300);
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
      await E('[...document.querySelectorAll("#context-menu .ctx-item")].find((e) => /^Custom Theme Settings/.test(e.textContent.trim())).click()');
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
      const tb = await rect('#toolbar');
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
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close?.();
  }
}
