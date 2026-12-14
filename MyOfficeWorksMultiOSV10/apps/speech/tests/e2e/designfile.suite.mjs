// E2E of the designfile package with real mouse clicks through the menus and dialogs: the Design tab
// (variants, colours, fonts, effects, background styles, customize, .thmx save / browse, apply to
// selected slides, slide size), the View tab (colour views and grayscale settings, grid & guides,
// zoom, new window, arrange, notes page), show extras (reading view bar, pointer, Links Only, exit
// password, swap displays, presenter layouts, teleprompter, camera background), Video Format, the
// extra file formats (.ppt, RTF, XPS / OpenXPS, picture / strict PPTX, GIF / TIFF / BMP / SVG / EMF,
// PDF options, Save a Copy, pinned recent files, embedded fonts) and the gallery / image extras.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, runTest) {
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-df-'));
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, restoreTabs: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|queryLocalFonts|NotAllowedError|media/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, button = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: button === 2 ? 'right' : button ? 'left' : 'none', buttons: button ? (button === 2 ? 2 : 1) : 0, clickCount: 1 });
    const click = async (x, y, { right = false, wait = 220 } = {}) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, right ? 2 : 1); await sleep(60); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: right ? 'right' : 'left', buttons: 0, clickCount: 1 }); await sleep(wait); };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; if (!el.closest('#context-menu, .ctx-submenu')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
    const clickSel = async (sel, opts) => { const r = await rect(sel); ok(r && r.w > 0, `missing ${sel}`); await click(r.cx, r.cy, opts); };
    /** Visible menu row (any level) whose label is `text` (or starts with it). */
    const rowAt = (text) => E(`(() => { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && !r.classList.contains('disabled')); const t = ${JSON.stringify(text)}; rows.reverse(); const lab = (r) => (r.querySelector('.ctx-label')?.textContent || '').trim(); const hit = rows.find((r) => lab(r) === t) || rows.find((r) => lab(r).startsWith(t)); if (!hit) return null; hit.scrollIntoView({ block: 'nearest' }); const r = hit.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }; })()`);
    const labels = () => E(`[...document.querySelectorAll('#context-menu .ctx-label, .ctx-submenu .ctx-label')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()).join(' | ')`);
    /** Opens a menu-bar menu and walks the path: hover the submenu rows, click the last one. */
    const menu = async (bar, ...pathLabels) => {
      await E('window.ContextMenu?.hide?.(); 1');   // (no Escape: it would also clear the selection)
      if (await E(`!document.getElementById('menubar-${bar}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${bar}'))`)) await sleep(350); else await clickSel(`#menubar-${bar}`, { wait: 350 });
      await walk(pathLabels);
    };
    /** Task Pane › Design: a real click on a card of a section (after a sub-heading when one is given); the
     *  galleries were sub-menus of the Design menu before (user rule 2026-12-04). opts.selected: Apply to the
     *  selected slides only. */
    const designCard = async (section, ...labels) => {
      const opts = typeof labels[labels.length - 1] === 'object' ? labels.pop() : {};
      await E('window.ContextMenu?.hide?.(); __msm.ui.showInspector("design"); 1');
      await p.waitFor('document.querySelectorAll("#inspector .dp-card").length > 10', 6000);
      await sleep(400);   // the pane settles (a click before it redraws it a moment later)
      const want = !!opts.selected;
      if ((await E('document.querySelector("#inspector .dp-scope input").checked')) !== want) { await clickSel('#inspector .dp-scope input', { wait: 400 }); await p.waitFor('document.querySelectorAll("#inspector .dp-card").length > 10', 6000); await sleep(300); }
      // the card: in the section, after the sub-heading when one is given; the same name first, else a name that starts so
      const find = `(() => {
        const sec = [...document.querySelectorAll('#inspector .insp-sec')].find((x) => x.querySelector('h4')?.textContent.trim().endsWith(${JSON.stringify(section)}));
        if (!sec) return 'no section';
        let kids = [...sec.querySelectorAll('.dp-cards > *')];
        const sub = ${JSON.stringify(labels.length > 1 ? labels[0] : null)};
        if (sub) { const i = kids.findIndex((k) => k.classList.contains('dp-sub') && k.textContent.trim() === sub); if (i < 0) return 'no sub-heading'; kids = kids.slice(i + 1); const j = kids.findIndex((k) => k.classList.contains('dp-sub')); if (j >= 0) kids = kids.slice(0, j); }
        const want = ${JSON.stringify(labels[labels.length - 1])};
        const cards = kids.filter((k) => k.classList.contains('dp-card'));
        const lbl = (k) => k.querySelector('.dp-lbl')?.textContent.trim() || '';
        const card = cards.find((k) => lbl(k) === want) || cards.find((k) => lbl(k).startsWith(want + ' '));
        if (!card) return 'no card';
        document.querySelectorAll('[data-dp-pick]').forEach((x) => x.removeAttribute('data-dp-pick'));
        card.setAttribute('data-dp-pick', '1'); card.scrollIntoView({ block: 'center' }); return true;
      })()`;
      let found = null;
      for (let k = 0; k < 5; k++) {
        found = await E(find);
        if (found !== true) { await sleep(200); continue; }
        await sleep(150);
        const r = await rect('[data-dp-pick="1"]');
        if (r && r.w > 0) { await click(r.cx, r.cy, { wait: 400 }); break; }
      }
      ok(found === true, `Design › ${section} › ${labels.join(' › ')}: ${found}`);
      if (want) { await sleep(200); await clickSel('#inspector .dp-scope input', { wait: 300 }); }
    };
    const walk = async (pathLabels) => {
      for (let i = 0; i < pathLabels.length; i++) {
        let r = null;
        for (let k = 0; k < 20 && !r; k++) { r = await rowAt(pathLabels[i]); if (!r) await sleep(100); }
        ok(r, `menu row "${pathLabels[i]}" — rows: ${await labels()}`);
        if (i < pathLabels.length - 1) { await mouse('mouseMoved', r.x - 4, r.y); await mouse('mouseMoved', r.x, r.y); await sleep(350); }
        else {
          const under = await E(`(() => { const el = document.elementFromPoint(${r.x}, ${r.y}); return (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(); })()`);
          ok(under && (under === pathLabels[i] || under.startsWith(pathLabels[i])), `row under the pointer "${under}" ≠ "${pathLabels[i]}"`);
          await click(r.x, r.y, { wait: 350 });
        }
      }
    };
    const ctxMenu = async (sel, ...pathLabels) => { const r = await rect(sel); ok(r, `missing ${sel}`); await click(r.cx, r.cy, { right: true, wait: 400 }); await walk(pathLabels); };
    const dlgBtn = async (dlgId, text) => {
      const sel = `#${dlgId}-overlay.visible .dialog-footer button`;
      await p.waitFor(`!!document.querySelector(${JSON.stringify(`#${dlgId}-overlay.visible`)})`, 8000);
      await sleep(150);
      const r = await E(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => (x.querySelector('span:last-child')?.textContent || x.textContent).trim() === ${JSON.stringify(text)}); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
      ok(r, `button "${text}" in ${dlgId}: ${await E(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((b) => b.textContent.trim()).join('|')`)}`);
      await click(r.x, r.y, { wait: 400 });
    };
    const setInput = (sel, value, ev = 'input') => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); if (${JSON.stringify(ev)} === 'input') el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);
    const typeInto = async (sel, text) => { await clickSel(sel, { wait: 120 }); await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.select?.(); return 1; })()`); await p.type(text); };
    // downloads: the page's <a download> clicks are captured with their bytes
    const installDl = () => E(`(() => { window.__dl = []; const oc = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download && this.href.startsWith('blob:')) { const name = this.download; fetch(this.href).then((r) => r.arrayBuffer()).then((a) => window.__dl.push({ name, bytes: new Uint8Array(a) })); return; } return oc.call(this); }; return 1; })()`);
    const download = async (re, timeout = 30000) => {
      const t0 = Date.now();
      for (;;) {
        const got = await E(`(() => { const i = (window.__dl || []).findIndex((d) => ${re}.test(d.name)); if (i < 0) return null; const d = window.__dl.splice(i, 1)[0]; let s = ''; for (let k = 0; k < d.bytes.length; k += 0x8000) s += String.fromCharCode(...d.bytes.subarray(k, k + 0x8000)); return { name: d.name, b64: btoa(s) }; })()`);
        if (got) return { name: got.name, buf: Buffer.from(got.b64, 'base64') };
        if (Date.now() - t0 > timeout) throw new Error(`no download ${re} (downloads: ${await E("(window.__dl || []).map((d) => d.name).join(\", \")")}; page errors: ${p.errors.join(" / ")})`);
        await sleep(150);
      }
    };
    // file choosers answered with real files
    let chooserFiles = null;
    const withFiles = async (files, fn) => { chooserFiles = files; try { await fn(); } finally { await sleep(300); } };
    const reset = () => E(`(async () => { const L = await import('/js/show/launch.js'); const en = L.activeEngine?.(); if (en) { en.opts.exitPassword = null; } if (L.showActive()) { L.sendShowCommand({ cmd: 'end' }); await new Promise((r) => setTimeout(r, 500)); } document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); if (__msm.store.view !== 'normal') __msm.ui.setView('normal'); if (__msm.ui.homeOpen) __msm.ui.showHome(false); __msm.store.goto(__msm.store.doc.slides[0].id); await new Promise((r) => setTimeout(r, 250)); return 1; })()`);
    // every case starts from a clean state (no show / dialog / menu open, normal view, slide 1)
    const test = (g, name, fn) => runTest(g, name, g === 'setup' ? fn : async () => { await reset(); await fn(); });
    const doc = (expr) => E(`(() => { const d = __msm.store.doc; return ${expr}; })()`);
    const slide = (expr) => E(`(() => { const s = __msm.store.slide; return ${expr}; })()`);

    await test('setup', 'the page starts and a new document opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 25000);
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc && document.getElementById("start-page").hidden', 10000);
      await installDl();
      await p.send('DOM.enable');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      p.on('Page.fileChooserOpened', async (ev) => { const f = (chooserFiles || []).filter(Boolean); chooserFiles = null; try { await p.send('DOM.setFileInputFiles', { files: f, backendNodeId: ev.backendNodeId }); } catch (e) { console.error('file chooser', e.message); } });
      // two pictures for the gallery / picture tests
      for (const [name, color] of [['red.png', '#e11d48'], ['blue.png', '#2563eb'], ['dark.png', '#202020']]) {
        const b64 = await E(`(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '${color}'; g.fillRect(0, 0, 64, 40); g.fillStyle = '#fff'; g.fillRect(8, 8, 20, 12); return c.toDataURL('image/png').split(',')[1]; })()`);
        fs.writeFileSync(path.join(tmp, name), Buffer.from(b64, 'base64'));
      }
      // three slides, a shape on slide 1
      await E(`(() => { __msm.run('newSlide'); __msm.run('newSlide'); __msm.store.goto(__msm.store.doc.slides[0].id); return 1; })()`);
      await E(`(() => { const t = __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title'); __msm.store.change('t', (d) => { const x = d.slides[0].elements.find((e) => e.id === t.id); x.text.paragraphs[0].runs[0].text = 'listen'; d.slides[1].elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text = 'silent'; d.slides[0].notes = 'First note line\\nSecond line'; }); return 1; })()`);
      await E(`__msm.ops.insertShape('roundRect'); 1`);
      await sleep(300);
      noErrors();
    });

    // ───────────── Design tab ─────────────
    await test('design', '[F:DF-001] Design › Variants › Variant 3 changes the colours and background of the current master', async () => {
      const before = await doc('JSON.stringify(d.theme.colors)');
      await designCard('Variants', 'Variant 3');
      await sleep(300);
      ok(await doc('d.theme.variant') === 2, `variant 3: ${await doc('d.theme.variant')} ${p.errors.join(' / ')}`);
      ok(await doc('JSON.stringify(d.theme.colors)') !== before, 'colours changed');
      const bg = await E('document.querySelector("#canvas-slide-host .slide").style.background');
      ok(/gradient/.test(bg), `slide background ${bg}`);
      noErrors();
    });
    await test('design', '[F:DF-002] Design › Colors › Blue recolours the theme (12 slots) and the slide', async () => {
      await designCard('Colors', 'Blue');
      await sleep(300);
      ok(await doc('d.theme.colors.accent1') === '#0f6fc6', 'accent 1');
      ok(await doc('d.theme.colorSet') === 'blue');
      const fill = await E(`(() => { const s = __msm.store.slide.elements.find((e) => e.type === 'shape'); const n = document.querySelector('#canvas-slide-host .el[data-id="' + s.id + '"] path'); return n?.getAttribute('fill'); })()`);
      ok(fill === '#0f6fc6', `shape fill follows the theme: ${fill}`);
      noErrors();
    });
    await test('design', '[F:DF-003] Customize Colors: change Accent 1, name it, save; the custom set is listed and can be deleted', async () => {
      await menu('design', 'Customize Colors…');
      await p.waitFor('!!document.querySelector("#df-colors-overlay.visible")', 6000);
      ok(await E('document.querySelectorAll("#df-colors-overlay .df-slot").length') === 12, '12 slots');
      await setInput('#df-colors-overlay .df-slot[data-slot="accent1"]', '#123456');
      ok(/#123456|rgb\(18, 52, 86\)/i.test(await E('document.querySelector("#df-colors-overlay .df-cc-sample").innerHTML')), 'sample updates');
      await typeInto('#df-colors-overlay .df-cc-name', 'Navy Mine');
      await dlgBtn('df-colors', 'Save');
      await sleep(300);
      ok(await doc('d.theme.colors.accent1') === '#123456', 'applied');
      ok(await E('__msm.settings.get("customColorSets").length') === 1 && await E('__msm.settings.get("customColorSets")[0].en') === 'Navy Mine', 'saved');
      await designCard('Colors', 'Navy Mine');
      await sleep(200);
      // delete it with the card's × button (Task Pane › Design › Colors)
      await sleep(300);
      const x = await E(`(() => { const row = [...document.querySelectorAll('#inspector .dp-card')].find((r) => r.textContent.includes('Navy Mine')); const b = row?.querySelector('.dp-remove'); b?.scrollIntoView({ block: 'center' }); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      ok(x, 'remove button');
      await mouse('mouseMoved', x.x, x.y); await sleep(100); await click(x.x, x.y);
      await E('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1');
      ok(await E('__msm.settings.get("customColorSets").length') === 0, 'deleted');
      noErrors();
    });
    await test('design', '[F:DF-004] Design › Fonts › Nanum Gothic-Nanum Myeongjo sets Latin and Korean faces', async () => {
      await designCard('Fonts', 'Nanum Gothic-Nanum Myeongjo');
      await sleep(300);
      ok(await doc('d.theme.fonts.eaHeading') === '나눔고딕' && await doc('d.theme.fonts.latinBody') === 'NanumMyeongjo');
      ok(/NanumGothic/.test(await E('getComputedStyle(document.querySelector("#canvas-slide-host .el-ph .el-text-inner span, #canvas-slide-host .el-ph .el-text-inner") || document.body).fontFamily + " " + __msm.store.doc.theme.fonts.heading')), 'heading font');
      noErrors();
    });
    await test('design', '[F:DF-005] Customize Fonts: pick heading / body (Latin and Asian), save and apply', async () => {
      await menu('design', 'Customize Fonts…');
      await p.waitFor('!!document.querySelector("#df-fonts-overlay.visible")', 6000);
      await setInput('#df-fonts-overlay select[data-font="latinHeading"]', 'Georgia', 'change');
      await setInput('#df-fonts-overlay select[data-font="eaBody"]', '돋움', 'change');
      ok(/Georgia/.test(await E('document.querySelector("#df-fonts-overlay .df-cf-sample").innerHTML')), 'sample');
      await dlgBtn('df-fonts', 'Save');
      await sleep(300);
      ok(await doc('d.theme.fonts.latinHeading') === 'Georgia' && await doc('d.theme.fonts.eaBody') === '돋움');
      noErrors();
    });
    await test('design', '[F:DF-006] Design › Effects › Extreme Shadow: shapes that use a theme effect style follow it', async () => {
      await E(`(() => { const s = __msm.store.slide.elements.find((e) => e.type === 'shape'); __msm.store.change('ref', (d) => { const x = d.slides[0].elements.find((e) => e.id === s.id); x.effectRef = 2; }); return 1; })()`);
      await designCard('Effects', 'Extreme Shadow');
      await sleep(300);
      ok(await doc('d.theme.effects.length') === 3 && await doc('d.theme.effectSet') === 'extremeShadow');
      ok(await slide(`s.elements.find((e) => e.type === 'shape').shadow.blur`) === 12, 'moderate style on the shape');
      noErrors();
    });
    await test('design', '[F:DF-007] Background Styles: Style 7 on the master, Style 2 on the selected slide only', async () => {
      await designCard('Background Styles', 'Style 7');
      await sleep(300);
      ok(await doc('d.theme.bgStyle') === 7 && await doc('d.theme.background.type') === 'gradient');
      await designCard('Background Styles', 'Apply to Selected Slides', 'Style 2');
      await sleep(300);
      ok(await slide('s.background?.type') === 'solid', 'slide background');
      ok(await doc('d.slides[1].background') === null, 'other slides keep the master');
      noErrors();
    });
    let thmxFile = null;
    const ensureThmx = async () => { if (thmxFile) return thmxFile; await menu('design', 'Save Current Theme (.thmx)…'); const d = await download(/.thmx$/); thmxFile = path.join(tmp, 'Saved.thmx'); fs.writeFileSync(thmxFile, d.buf); return thmxFile; };
    await test('design', '[F:DF-008] Save Current Theme writes a .thmx with theme/theme/theme1.xml', async () => {
      await menu('design', 'Save Current Theme (.thmx)…');
      const d = await download(/\.thmx$/);
      ok(d.buf.subarray(0, 2).toString() === 'PK', 'zip');
      ok(d.buf.includes(Buffer.from('theme/theme/theme1.xml')), 'theme part');
      thmxFile = path.join(tmp, 'Saved.thmx'); fs.writeFileSync(thmxFile, d.buf);
      noErrors();
    });
    await test('design', '[F:DF-009] Browse for Themes: a .thmx file chosen in the file dialog is applied', async () => {
      await ensureThmx();
      const acc = await doc('d.theme.colors.accent1');
      await designCard('Colors', 'Red');
      await sleep(200);
      ok(await doc('d.theme.colorSet') === 'red', 'red first');
      await withFiles([thmxFile], () => menu('design', 'Browse for Themes…'));
      await p.waitFor(`__msm.store.doc.theme.colors.accent1 === '${acc}'`, 8000);
      noErrors();
    });
    await test('design', '[F:DF-010] Apply Design to Selected Slides (gallery and theme file): a new master for those slides only', async () => {
      const n0 = await doc('d.masters.length');
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[1].id); return 1; })()`);
      await sleep(200);
      await designCard('Themes', 'Ocean', { selected: true });
      await sleep(300);
      ok(await doc('d.masters.length') === n0 + 1, 'new master');
      ok(await doc('d.slides[1].master === d.masters.at(-1).id && d.slides[0].master !== d.slides[1].master'), 'only slide 2');
      ok(await doc('d.masters.at(-1).theme.id') === 'ocean');
      await ensureThmx();
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[1].id); return 1; })()`);
      // the menu and the intercepted file chooser meet in time on a quiet machine; a busy one gets one more try
      await withFiles([thmxFile], () => menu('design', 'Browse for Themes (Selected Slides)…'));
      try { await p.waitFor(`__msm.store.doc.masters.length === ${n0 + 2}`, 8000); } catch {
        await E('window.ContextMenu?.hide(); 1'); await sleep(300);
        await withFiles([thmxFile], () => menu('design', 'Browse for Themes (Selected Slides)…'));
        await p.waitFor(`__msm.store.doc.masters.length === ${n0 + 2}`, 8000);
      }
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[0].id); return 1; })()`);
      noErrors();
    });
    await test('design', '[F:DF-011] Slide Size: cm units, number slides from 5, landscape notes, Maximize', async () => {
      await menu('slide', 'Slide Size…');
      await p.waitFor('!!document.querySelector("#slidesize-overlay.visible .df-units")', 6000);
      await clickSel('#slidesize-overlay .df-units button:nth-child(1)');
      ok(Math.abs(Number(await E('document.querySelector("#slidesize-overlay .df-size-w input").value')) - 33.87) < 0.05, 'width in cm');
      await setInput('#slidesize-overlay .df-size-w input', '25.4', 'change');
      await setInput('#slidesize-overlay .df-first input', '5', 'change');
      await clickSel('#slidesize-overlay .df-notes-orient button:nth-child(2)');
      await dlgBtn('slidesize', 'OK');
      await p.waitFor('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button")].some((b) => b.textContent.trim() === "Maximize")', 6000);
      const id = await E('[...document.querySelectorAll(".dialog-overlay.visible")].at(-1).id.replace("-overlay", "")');
      await dlgBtn(id, 'Maximize');
      await sleep(400);
      ok(await doc('d.size.w') === 960, `width ${await doc('d.size.w')}`);
      ok(await doc('d.settings.firstSlideNum') === 5);
      ok(await doc('d.notesMaster.orientation') === 'landscape');
      noErrors();
    });

    // ───────────── View tab ─────────────
    await test('view', '[F:DF-012] [F:DF-013] [F:DF-015] Grayscale view: the bar, a selected object\'s setting from the bar and the context menu', async () => {
      await menu('view', 'Color / Grayscale', 'Grayscale');
      await p.waitFor('!document.getElementById("df-color-bar").hidden', 5000);
      ok(await E('document.querySelector("#canvas-slide-host .slide").dataset.colorMode') === 'gray');
      const sid = await slide(`s.elements.find((e) => e.type === 'shape').id`);
      await E(`__msm.store.select(['${sid}']); 1`);
      await sleep(200);
      await clickSel('#df-color-bar .df-bw-btn[data-bw="black"]');
      ok(await slide(`s.elements.find((e) => e.id === '${sid}').bwMode`) === 'black', 'black');
      ok(await E(`document.querySelector('#canvas-slide-host .el[data-id="${sid}"] path').getAttribute('fill')`) === '#000000', 'drawn black');
      await ctxMenu(`#canvas-slide-host .el[data-id="${sid}"]`, 'Grayscale Setting', "Don't Show");
      await sleep(300);
      ok(await slide(`s.elements.find((e) => e.id === '${sid}').bwMode`) === 'hidden');
      ok(!(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="${sid}"]')`)), 'not drawn');
      // printing in grayscale uses the settings too
      ok(await E(`(async () => { const { renderSlide } = await import('/js/render/render.js'); const el = renderSlide(__msm.store.slide, __msm.store.doc, { mode: 'print', colorMode: 'gray' }); return !el.querySelector('[data-id="${sid}"]'); })()`), 'print');
      await E(`__msm.store.change('x', (d) => { delete d.slides[0].elements.find((e) => e.id === '${sid}').bwMode; }); 1`);
      noErrors();
    });
    await test('view', '[F:DF-014] Black and White view and Back to Color View', async () => {
      await menu('view', 'Color / Grayscale', 'Black and White');
      await sleep(300);
      ok(await E('document.querySelector("#canvas-slide-host .slide").dataset.colorMode') === 'bw');
      ok(await E('document.querySelector("#canvas-slide-host .slide").style.background') === 'rgb(255, 255, 255)', 'white page');
      await clickSel('#df-color-bar .df-cb-back');
      ok(await E('document.getElementById("df-color-bar").hidden') && !(await E('__msm.store.colorMode')), 'colour view');
      noErrors();
    });
    await test('view', '[F:DF-019] Grid and Guides: snap, spacing in cm, display grid, guide colour, lock guides', async () => {
      await menu('view', 'Grid and Guides…');
      await p.waitFor('!!document.querySelector("#df-gridguides-overlay.visible")', 6000);
      await E(`document.querySelector('#df-gridguides-overlay .df-gg[data-key="showGrid"] input').click(); document.querySelector('#df-gridguides-overlay .df-gg[data-key="snap"] input').click(); document.querySelector('#df-gridguides-overlay .df-gg[data-key="lockGuides"] input').click(); 1`);
      await clickSel('#df-gridguides-overlay .seg button:nth-child(1)');
      await setInput('#df-gridguides-overlay .df-grid-size input', '1', 'change');
      await setInput('#df-gridguides-overlay .df-guide-color', '#ff00ff');
      await dlgBtn('df-gridguides', 'OK');
      await sleep(300);
      ok(await E('__msm.settings.get("showGrid") && __msm.settings.get("snap") && __msm.settings.get("lockGuides")'), 'settings');
      ok(Math.abs(await E('__msm.settings.get("gridSize")') - 37.8) < 0.1, 'grid 1 cm');
      ok(/37\.8/.test(await E('document.querySelector("#canvas-slide-host .grid-overlay").style.backgroundSize')), 'grid drawn');
      ok(await E('getComputedStyle(document.documentElement).getPropertyValue("--df-guide-color").trim()') === '#ff00ff');
      await E('__msm.settings.set("showGrid", false); __msm.settings.set("snap", false); __msm.settings.set("lockGuides", false); 1');
      noErrors();
    });
    await test('view', '[F:DF-020] Zoom dialog: 200 % preset, then Fit', async () => {
      await menu('view', 'Zoom…');
      await p.waitFor('!!document.querySelector("#df-zoom-overlay.visible")', 6000);
      await clickSel('#df-zoom-overlay input[value="200"]');
      await dlgBtn('df-zoom', 'OK');
      await sleep(300);
      ok(Math.abs(await E('__msm.canvas.zoom') - 2) < 0.01, 'zoom 200 %');
      await menu('view', 'Zoom…');
      await p.waitFor('!!document.querySelector("#df-zoom-overlay.visible")', 6000);
      await clickSel('#df-zoom-overlay input[value="fit"]');
      await dlgBtn('df-zoom', 'OK');
      await sleep(300);
      ok(await E('__msm.canvas.zoom') < 1.5, 'fit');
      noErrors();
    });
    await test('view', '[F:DF-016] [F:DF-017] [F:DF-018] New Window: a second editing window on the deck follows the edits (package limits: it edits too); Arrange All / Cascade', async () => {
      await menu('view', 'Window', 'New Window');
      const m = await page(b, /editwin=/);
      await m.waitFor('document.body.dataset.ready === "1" && !!window.__msm?.store?.doc', 20000);
      ok(await m.eval('__msm.store.doc.slides.length') === 3, 'slide count');
      ok(await m.eval('document.querySelectorAll("#slides-list .thumb-row").length') === 3, 'its own slide list');
      await E(`(() => { const t = __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title'); __msm.store.change('t', (d) => { d.slides[0].elements.find((e) => e.id === t.id).text.paragraphs[0].runs[0].text = 'Mirror me'; }); return 1; })()`);
      await m.waitFor('JSON.stringify(__msm.store.doc.slides[0]).includes("Mirror me")', 8000);
      await m.eval('__msm.store.goto(__msm.store.doc.slides[1].id); 1');
      await sleep(200);
      ok(await m.eval('__msm.store.slideIndex') === 1, 'browse on its own');
      await E('__msm.store.goto(__msm.store.doc.slides[1].id); 1');
      await p.waitFor('__msm.store.slideIndex === 1', 5000);
      await menu('view', 'Window', 'Arrange All');
      await menu('view', 'Window', 'Cascade');
      await E(`(() => { const t = __msm.store.doc.slides[0].elements.find((e) => e.placeholder === 'title'); __msm.store.change('t', (d) => { d.slides[0].elements.find((e) => e.id === t.id).text.paragraphs[0].runs[0].text = 'listen'; }); __msm.store.goto(__msm.store.doc.slides[0].id); return 1; })()`);
      await m.eval('window.close(); 1').catch(() => {});
      m.close();
      noErrors();
    });
    await test('view', '[F:DF-021] Notes Page view: the notes master page with the slide picture and notes, paging and zoom', async () => {
      await E('__msm.run("viewNotes"); 1');
      await p.waitFor('!!document.querySelector("#notes-page-view .df-np-page .df-np-slide .slide")', 8000);
      ok(/Page 1 of 3/.test(await E('document.querySelector(".df-np-count").textContent')));
      ok(/First note line/.test(await E('document.querySelector(".df-np-notes").textContent')), 'notes text');
      await clickSel('.df-np-next');
      await p.waitFor('/Page 2 of 3/.test(document.querySelector(".df-np-count")?.textContent || "")', 5000);
      await setInput('.df-np-zoom', '150', 'change');
      await sleep(300);
      ok(await E('document.querySelector(".df-np-page").getBoundingClientRect().width') > 900, 'zoomed');
      await clickSel('.df-np-prev');
      await E('__msm.run("viewNormal"); 1');
      await sleep(300);
      noErrors();
    });

    // ───────────── Show ─────────────
    await test('show', '[F:DF-022] Reading View bar: menu, view buttons and full screen; Slide Sorter leaves it', async () => {
      await menu('show', 'Reading View');
      await p.waitFor('!!document.querySelector("#inline-show.reading-view .nav-sorter")', 8000);
      for (const c of ['nav-menu', 'nav-normal', 'nav-sorter', 'nav-show', 'nav-full']) ok(await E(`!!document.querySelector('#inline-show .${c} svg')`), c);
      await clickSel('#inline-show .nav-menu', { wait: 400 });
      ok(/Full Screen/.test(await labels()) && /Edit Slides/.test(await labels()), 'menu rows');
      await E('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1');
      await sleep(200);
      await clickSel('#inline-show .nav-sorter', { wait: 500 });
      await p.waitFor('!document.getElementById("inline-show") && __msm.store.view === "sorter"', 6000);
      await E('__msm.run("viewNormal"); 1');
      noErrors();
    });
    await test('show', '[F:DF-025] [F:DF-026] [F:DF-027] [F:DF-028] Set Up Show: arrow hidden, Links Only and an exit password; the show obeys them', async () => {
      await menu('show', 'Set Up Show…');
      await p.waitFor('!!document.querySelector("#setupshow-overlay.visible .df-ss")', 6000);
      await setInput('#setupshow-overlay .df-ss-pointer', 'hidden', 'change');
      await E(`document.querySelector('#setupshow-overlay .df-ss-links input').click(); document.querySelector('#setupshow-overlay .df-ss-pwon input').click(); 1`);
      await typeInto('#setupshow-overlay .df-ss-pw', 'abc');
      const mon0 = await E('__msm.settings.get("showMonitor") + "," + __msm.settings.get("presenterMonitor")');
      await clickSel('#setupshow-overlay .df-ss-swap');
      ok(await E('__msm.settings.get("presenterMonitor") + "," + __msm.settings.get("showMonitor")') === mon0, 'Swap Displays swaps the displays');
      await dlgBtn('setupshow', 'OK');
      await p.waitFor('!!__msm.store.doc.settings.exitPassword', 5000);
      ok(await doc('d.settings.pointer') === 'hidden' && await doc('d.settings.linksOnly') === true);
      await E('__msm.run("playStart"); 1');
      await p.waitFor('!!document.querySelector("#inline-show .show-stage")', 8000);
      await sleep(600);
      await p.key('ArrowRight', 'ArrowRight');
      await sleep(500);
      ok(await E('document.querySelector("#inline-show") && __msm.store && true') && await E('(() => { const n = document.querySelector("#inline-show .show-stage .slide"); return n?.dataset.slide === __msm.store.doc.slides[0].id; })()'), 'Links Only: the key did not advance');
      const st = await rect('#inline-show');
      await mouse('mouseMoved', st.cx, st.cy); await sleep(150);
      ok(await E('document.getElementById("inline-show").style.cursor') === 'none', 'arrow hidden');
      await click(st.cx, st.cy, { right: true, wait: 400 });
      await walk(['Pointer Options', 'Arrow Options', 'Visible']);
      await mouse('mouseMoved', st.cx + 5, st.cy); await sleep(150);
      // visible = an arrow cursor (the show draws the chosen pointer shape: 'default' for the arrow), and it stays
      // visible when the mouse rests (Automatic hides it after a few seconds)
      const cur1 = await E('document.getElementById("inline-show").style.cursor');
      ok(cur1 !== 'none', `arrow visible: ${JSON.stringify(cur1)}`);
      await sleep(2900);
      const cur2 = await E('document.getElementById("inline-show").style.cursor');
      ok(cur2 !== 'none', `arrow stays visible while the mouse rests: ${JSON.stringify(cur2)}`);
      await p.key('Escape', 'Escape');
      await p.waitFor('!!document.querySelector("#inline-show .df-exitpw input")', 5000);
      await clickSel('#inline-show .df-exitpw input');
      await p.type('nope'); await p.key('Enter', 'Enter');
      await p.waitFor('/Wrong password/.test(document.querySelector("#inline-show .df-exitpw-msg")?.textContent || "")', 5000);
      ok(await E('!!document.getElementById("inline-show")'), 'still running');
      await E('document.querySelector("#inline-show .df-exitpw input").value = ""; 1');
      await p.type('abc'); await p.key('Enter', 'Enter');
      await p.waitFor('!document.getElementById("inline-show")', 6000);
      await E(`__msm.store.change('reset', (d) => { d.settings.linksOnly = false; d.settings.exitPassword = null; d.settings.pointer = 'auto'; }); 1`);
      await menu('show', 'Swap Displays');
      noErrors();
    });
    await test('show', '[F:DF-029] Presenter display: customise panels (hide notes, sizes, order), save a layout, ready indicator, Swap Displays', async () => {
      await menu('show', 'Presenter View');   // a real click: the pop-up window needs a user gesture
      const pv = await page(b, /presenter\.html/);
      await pv.waitFor('!!document.getElementById("pv-customize") && !!document.getElementById("df-ready")', 15000);
      await pv.waitFor('document.getElementById("pv-count").textContent.includes("/")', 15000);
      await pv.waitFor('/Ready to advance/.test(document.getElementById("df-ready").textContent)', 8000);
      await pv.eval('document.getElementById("pv-customize").click(); 1');
      await pv.waitFor('!!document.getElementById("df-pv-custom")', 3000);
      await pv.eval(`(() => { const c = document.querySelector('#df-pv-custom [data-show="notes"]'); c.click(); return 1; })()`);
      ok(await pv.eval('document.querySelector(".df-pv-notes").hidden') === true, 'notes hidden');
      await pv.eval(`(() => { const b = document.querySelector('#df-pv-custom [data-down="current"]'); b.click(); return 1; })()`);
      ok(await pv.eval('document.querySelector(".df-pv-current").style.gridColumn') === '2', 'order changed');
      await pv.eval(`(() => { const n = document.querySelector('#df-pv-custom .df-pvc-name'); n.value = 'Mine'; document.querySelector('#df-pv-custom .df-pvc-save').click(); return 1; })()`);
      ok(/Mine/.test(await pv.eval('document.querySelector("#df-pv-custom .df-pvc-pick").innerHTML')), 'saved layout listed');
      await pv.eval(`(() => { const s = document.querySelector('#df-pv-custom .df-pvc-pick'); s.value = 'b:standard'; s.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await pv.eval('document.querySelector(".df-pv-notes").hidden') === false, 'standard layout back');
      await pv.eval('document.getElementById("pv-swap").click(); 1');
      await p.waitFor('[...document.querySelectorAll(".toast")].some((t) => /displays/i.test(t.textContent))', 6000);
      await pv.eval('document.getElementById("pv-end").click(); 1').catch(() => {});
      pv.close();
      await p.waitFor('!document.getElementById("inline-show")', 8000);
      noErrors();
    });
    await test('show', '[F:DF-023] [F:DF-024] Record: the teleprompter scrolls the notes while recording; camera background blur / replace', async () => {
      await E('__msm.run("recordFromStart"); 1');
      await p.waitFor('!!document.querySelector("#record-show-overlay.visible .df-tp-toggle")', 10000);
      await clickSel('#record-show-overlay .df-tp-toggle');
      await p.waitFor('document.querySelector("#record-show-overlay .df-tp").style.display === "block"', 4000);
      ok(/First note line/.test(await E('document.querySelector("#record-show-overlay .df-tp-text").textContent')), 'notes in the teleprompter');
      await setInput('#record-show-overlay .df-tp-speed', '150');
      // camera on: background controls; blur and colour key
      await E(`[...document.querySelectorAll('#record-show-overlay .rs-bar label')].find((l) => /Camera/.test(l.textContent)).querySelector('input').click(); 1`);
      await p.waitFor('!!document.querySelector("#record-show-overlay .df-cam-mode")', 10000);
      await setInput('#record-show-overlay .df-cam-mode', 'blur', 'change');
      await sleep(400);
      ok(/blur|device/i.test(await E('document.querySelector("#record-show-overlay .df-cam-note").textContent')), 'blur mode note');
      await clickSel('#record-show-overlay .df-cam-learn');
      await sleep(900);
      ok(/learned/i.test(await E('document.querySelector("#record-show-overlay .df-cam-note").textContent')) || await E('!!document.querySelector("#record-show-overlay .df-cam-learn").hidden'), 'background learned');
      await setInput('#record-show-overlay .df-cam-mode', 'replace', 'change');
      ok(await E('!document.querySelector("#record-show-overlay .df-cam-key").hidden'), 'key colour');
      // record: the text moves
      await clickSel('#record-show-overlay .rs-bar .rec');
      await p.waitFor('window.__msmRecordShow?.state === "rec"', 8000);
      await sleep(1500);
      const tr = await E('document.querySelector("#record-show-overlay .df-tp-text").style.transform');
      ok(/translateY\(-\d/.test(tr), `scrolled: ${tr}`);
      await dlgBtn('record-show', 'Cancel');
      await sleep(500);
      noErrors();
    });

    // ───────────── Video Format ─────────────
    await test('video', '[F:DF-030] Format Video: corrections, recolor and a Video Style on a real video, drawn live', async () => {
      const id = await E(`(async () => {
        const c = document.createElement('canvas'); c.width = 160; c.height = 90; const g = c.getContext('2d');
        const rec = new MediaRecorder(c.captureStream(15), { mimeType: 'video/webm' }); const parts = []; rec.ondataavailable = (e) => parts.push(e.data);
        let i = 0; const t = setInterval(() => { g.fillStyle = 'hsl(' + (i++ * 20) + ',80%,50%)'; g.fillRect(0, 0, 160, 90); }, 60);
        rec.start(); await new Promise((r) => setTimeout(r, 1300)); rec.stop(); await new Promise((r) => { rec.onstop = r; }); clearInterval(t);
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        const { makeElement } = await import('/js/core/model.js');
        const mid = __msm.store.addMedia(bytes, 'video/webm', 'clip.webm');
        const el = makeElement('media', { kind: 'video', media: mid, x: 700, y: 300, w: 320, h: 180, name: 'Clip' });
        __msm.ops.insertElement(el); return el.id; })()`);
      await sleep(400);
      await ctxMenu(`#canvas-slide-host .el[data-id="${id}"]`, 'Format Video (Corrections, Color, Styles)…');
      await p.waitFor('!!document.querySelector("#df-videoformat-overlay.visible")', 6000);
      ok(await E('document.querySelectorAll("#df-videoformat-overlay .df-vs-cell").length') >= 30, '30+ styles');
      await clickSel('#df-videoformat-overlay .df-vf-bc .df-vf-cell[data-b="20"][data-c="20"]');
      await clickSel('#df-videoformat-overlay .df-vf-recolor .df-vf-cell[data-i="2"]');
      await clickSel('#df-videoformat-overlay .df-vs-cell[data-style="monitorBlack"]');
      await dlgBtn('df-videoformat', 'Close');
      const fx = await slide(`JSON.stringify(s.elements.find((e) => e.id === '${id}').videoFx)`);
      ok(/"brightness":20/.test(fx) && /"contrast":20/.test(fx) && /sepia/.test(fx) && /monitorBlack/.test(fx), fx);
      ok(await slide(`s.elements.find((e) => e.id === '${id}').line.width`) === 20, 'style frame');
      ok(/sepia/.test(await E(`document.querySelector('#canvas-slide-host .el[data-id="${id}"] .el-media-frame').style.filter`)), 'filter drawn');
      await E(`__msm.store.select(['${id}']); 1`);
      noErrors();
    });
    await test('video', '[F:DF-033] Save Media As writes the embedded file', async () => {
      await E(`(() => { const v = __msm.store.slide.elements.find((e) => e.type === 'media'); __msm.store.select([v.id]); return 1; })()`);
      await sleep(200);
      await menu('show', 'Media', 'Save Media As…');
      const d = await download(/\.webm$/);
      ok(d.buf.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), 'WebM (EBML)');
      noErrors();
    });
    await test('video', '[F:DF-031] Compress Media: Standard quality re-encodes and reports the sizes', async () => {
      await menu('show', 'Media', 'Compress Media…');
      await p.waitFor('!!document.querySelector("#df-compress-overlay.visible")', 6000);
      await clickSel('#df-compress-overlay .df-cq[data-q="standard"]');
      await dlgBtn('df-compress', 'Compress');
      await p.waitFor('!!document.querySelector("#df-vf-report-overlay.visible .df-table")', 30000);
      ok(/clip/.test(await E('document.querySelector("#df-vf-report-overlay .df-table").textContent')), 'report row');
      await dlgBtn('df-vf-report', 'OK');
      noErrors();
    });
    await test('video', '[F:DF-032] Optimize Media Compatibility converts to MP4 when the browser can encode H.264', async () => {
      const mp4 = await E(`MediaRecorder.isTypeSupported('video/mp4;codecs=avc1') || MediaRecorder.isTypeSupported('video/mp4')`);
      await menu('show', 'Media', 'Optimize Media Compatibility');
      if (mp4) {
        await p.waitFor('!!document.querySelector("#df-vf-report-overlay.visible") || [...document.querySelectorAll(".toast")].some((t) => /compatible/.test(t.textContent))', 30000);
        if (await E('!!document.querySelector("#df-vf-report-overlay.visible")')) await dlgBtn('df-vf-report', 'OK');
        ok(await E(`[...__msm.store.media.values()].some((m) => /mp4/.test(m.mime))`), 'mp4');
      } else {
        await p.waitFor('!!document.querySelector(".dialog-overlay.visible")', 6000);
        ok(/MP4/.test(await E('document.querySelector(".dialog-overlay.visible").textContent')), 'says why');
        await E('document.querySelector(".dialog-overlay.visible .dialog-footer button").click(); 1');
      }
      noErrors();
    });

    // ───────────── File ─────────────
    await test('file', '[F:DF-034] File › Export › 97-2003 Presentation writes a .ppt that opens again', async () => {
      await menu('file', 'Export', '97-2003 Presentation (.ppt)…');
      const d = await download(/\.ppt$/);
      ok(d.buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), 'CFB');
      const n = await E(`(async () => { const P = await import('/js/io/platform.js'); const { bundleToDoc } = await import('/js/io/document.js'); const b = Uint8Array.from(atob('${d.buf.toString('base64')}'), (c) => c.charCodeAt(0)); const { doc } = bundleToDoc(await P.openDocumentBytes(b, 'x.ppt')); return doc.slides.length; })()`);
      ok(n === 3, `slides ${n}`);
      noErrors();
    });
    await test('file', '[F:DF-035] Outline / RTF export', async () => {
      await menu('file', 'Export', 'Outline / Rich Text Format (.rtf)…');
      const d = await download(/\.rtf$/);
      const s = d.buf.toString('latin1');
      ok(s.startsWith('{\\rtf1') && /\\outlinelevel0[^\n]*listen/.test(s), s.slice(0, 200));
      noErrors();
    });
    for (const [label, ext, ns] of [['XPS Document (.xps)…', 'xps', 'schemas.microsoft.com/xps/2005/06'], ['OpenXPS Document (.oxps)…', 'oxps', 'schemas.openxps.org/oxps/v1.0']]) {
      await test('file', `${ext === 'xps' ? '[F:DF-036]' : '[F:DF-037]'} ${ext.toUpperCase()} export: fixed pages with the slide pictures and an outline`, async () => {
        await menu('file', 'Export', label);
        await dlgBtn('df-range', 'Export');
        const d = await download(new RegExp(`\\.${ext}$`), 60000);
        const z = await E(`(async () => { const { readZip } = await import('/js/io/zip.js'); const m = await readZip(Uint8Array.from(atob('${d.buf.toString('base64')}'), (c) => c.charCodeAt(0))); const dec = new TextDecoder(); return { names: [...m.keys()], page: dec.decode(m.get('Documents/1/Pages/1.fpage')), seq: dec.decode(m.get('FixedDocumentSequence.fdseq')) }; })()`);
        ok(z.names.includes('Documents/1/Pages/3.fpage') && z.names.includes('Documents/1/Structure/DocStructure.struct'), z.names.join(','));
        ok(z.page.includes(ns) && /<Path /.test(z.page) && /<Canvas Name="Slide1"/.test(z.page), 'fixed page (package limits: vector)');
        ok(z.seq.includes('DocumentReference'), 'sequence');
        noErrors();
      });
    }
    await test('file', '[F:DF-038] PPTX Picture Presentation: every slide is one picture', async () => {
      await menu('file', 'Export', 'PPTX Picture Presentation…');
      const d = await download(/\.pptx$/, 60000);
      const kinds = await E(`(async () => { const P = await import('/js/io/platform.js'); const { bundleToDoc } = await import('/js/io/document.js'); const b = Uint8Array.from(atob('${d.buf.toString('base64')}'), (c) => c.charCodeAt(0)); const { doc } = bundleToDoc(await P.openDocumentBytes(b, 'x.pptx')); return doc.slides.map((s) => s.elements.map((e) => e.type).join('+')); })()`);
      ok(kinds.length === 3 && kinds.every((k) => k === 'image'), kinds.join(','));
      noErrors();
    });
    await test('file', '[F:DF-039] Strict Open XML presentation', async () => {
      await menu('file', 'Export', 'Strict Open XML Presentation…');
      const d = await download(/\.pptx$/, 60000);
      const x = await E(`(async () => { const { readZip } = await import('/js/io/zip.js'); const m = await readZip(Uint8Array.from(atob('${d.buf.toString('base64')}'), (c) => c.charCodeAt(0))); return new TextDecoder().decode(m.get('ppt/presentation.xml')); })()`);
      ok(/conformance="strict"/.test(x) && /purl\.oclc\.org\/ooxml\/presentationml\/main/.test(x) && !/schemas\.openxmlformats\.org\/presentationml/.test(x));
      noErrors();
    });
    const SIG = { gif: (bb) => bb.subarray(0, 6).toString() === 'GIF89a', tif: (bb) => bb.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 42, 0])), bmp: (bb) => bb.subarray(0, 2).toString() === 'BM', svg: (bb) => /<svg[\s\S]*<\/svg>/.test(bb.toString()), emf: (bb) => bb.readUInt32LE(0) === 1 && bb.readUInt32LE(40) === 0x464d4520 };
    for (const [tag, label, ext] of [['[F:DF-040]', 'GIF Pictures…', 'gif'], ['[F:DF-041]', 'TIFF Pictures…', 'tif'], ['[F:DF-042]', 'BMP Pictures…', 'bmp'], ['[F:DF-043]', 'SVG Pictures…', 'svg'], ['[F:DF-044]', 'EMF Pictures…', 'emf']]) {
      await test('file', `${tag} the current slide as ${ext.toUpperCase()}`, async () => {
        await menu('file', 'Export', label);
        await p.waitFor('!!document.querySelector("#df-range-overlay.visible")', 6000);
        await setInput('#df-range-overlay select', 'current', 'change');
        await dlgBtn('df-range', 'Export');
        const d = await download(new RegExp(`\\.${ext}$`), 30000);
        ok(SIG[ext](d.buf), `${ext} signature`);
        noErrors();
      });
    }
    await test('file', '[F:DF-045] PDF (Options): bookmarks by section, structure tags, PDF/A, comments', async () => {
      await E(`__msm.store.change('c', (d) => { d.sections = [{ id: 'sec1', name: 'Part One', start: d.slides[0].id }]; d.slides[0].comments = [{ id: 'c1', author: 'Kim', text: 'check this', time: '2026-12-01T00:00:00Z', x: 50, y: 50, replies: [], resolved: false, target: null, mentions: [] }]; }); 1`);
      await menu('file', 'Export', 'PDF (Options)…');
      await p.waitFor('!!document.querySelector("#df-pdf-overlay.visible")', 6000);
      await E(`document.querySelector('#df-pdf-overlay .df-pdf-comments input').click(); document.querySelector('#df-pdf-overlay .df-pdf-pdfa input').click(); 1`);
      await clickSel('#df-pdf-overlay .df-pdf-bm button:nth-child(3)');
      await dlgBtn('df-pdf', 'Export');
      const d = await download(/\.pdf$/, 60000);
      const s = d.buf.toString('latin1');
      ok(/\/Outlines/.test(s) && /\(Part One\)/.test(s), 'section bookmarks');
      ok(/StructTreeRoot/.test(s) && /pdfaid:part/.test(s) && /\/Subtype \/Text/.test(s), 'tags, PDF/A, comment note');
      noErrors();
    });
    await test('file', '[F:DF-046] Save a Copy writes another file and leaves the open document as it is', async () => {
      const dirty0 = await E('__msm.store.dirty');
      await menu('file', 'Save a Copy…');
      await p.waitFor('!!document.querySelector("#df-copy-overlay.visible")', 6000);
      await setInput('#df-copy-overlay .df-copy-format', 'pptx', 'change');
      await dlgBtn('df-copy', 'Save');
      const d = await download(/^Copy of .*\.pptx$/, 60000);
      ok(d.buf.subarray(0, 2).toString() === 'PK');
      ok(await E('__msm.store.dirty') === dirty0 && await E('__msm.store.filePath') === null, 'document untouched');
      noErrors();
    });
    await test('file', '[F:DF-048] Presentation Options › Embed fonts: the setting is stored and a PPTX still saves', async () => {
      await menu('file', 'Presentation Options (Embed Fonts)…');
      await p.waitFor('!!document.querySelector("#df-docopts-overlay.visible")', 6000);
      ok(/Fonts used/.test(await E('document.querySelector("#df-docopts-overlay .df-fontlist").textContent')));
      await E(`document.querySelector('#df-docopts-overlay .df-embed input').click(); 1`);
      await dlgBtn('df-docopts', 'OK');
      await p.waitFor('__msm.store.doc.settings.embedFonts === true', 6000);
      await E('__msm.files.saveAs("pptx"); 1');
      const d = await download(/\.pptx$/, 60000);
      ok(d.buf.subarray(0, 2).toString() === 'PK', 'pptx');
      await E(`__msm.store.change('e', (d) => { d.settings.embedFonts = false; }); 1`);
      noErrors();
    });
    await test('file', '[F:DF-047] recent files: pin on the start page (pinned group) and from File › Open Recent', async () => {
      await E(`__msm.settings.set('recent', [{ path: 'C:/decks/a.spch', name: 'a.spch', time: 1 }, { path: 'C:/decks/b.pptx', name: 'b.pptx', time: 2 }]); __msm.ui.showHome(true); 1`);
      await p.waitFor('!!document.querySelector(".sp-recent-item .ri-pin")', 8000);
      const r = await rect('.sp-recent-item:nth-of-type(2), .sp-recent-item');
      await mouse('mouseMoved', r.cx, r.cy); await sleep(150);
      await clickSel('.sp-recent-item .ri-pin');
      await p.waitFor('__msm.settings.get("recent").some((x) => x.pinned)', 4000);
      ok(/Pinned/.test(await E('document.querySelector(".sp-recent").textContent')), 'pinned group');
      await E('__msm.ui.showHome(false); 1');
      await sleep(400);
      await menu('file', 'Open Recent', 'Pin / Unpin', 'b.pptx');
      ok(await E('__msm.settings.get("recent").filter((x) => x.pinned).length') === 2, 'pinned from the menu');
      await E(`__msm.settings.set('recent', []); 1`);
      noErrors();
    });

    // ───────────── gallery / image extras ─────────────
    await test('showcase', '[F:DF-049] [F:DF-050] Anagram transition (letters move) and Fade Through Color with its colour; Anagram build', async () => {
      await E('__msm.run("moreTransitions"); 1');
      await p.waitFor('!!document.querySelector("#moretransitions-overlay.visible .tr-tile[data-fx=anagram]")', 6000);
      for (const fx of ['iris', 'moveIn', 'pivot', 'fadeMove', 'fadeThroughColor']) ok(await E(`!!document.querySelector('#moretransitions-overlay .tr-tile[data-fx="${fx}"]')`), fx);
      await clickSel('#moretransitions-overlay .tr-tile[data-fx="fadeThroughColor"]');
      await dlgBtn('moretransitions', 'OK');
      ok(await slide('s.transition.effect') === 'fadeThroughColor');
      await E('__msm.ui.showInspector("animate"); 1').catch(() => {});
      await E(`__msm.store.change('tr', (d) => { d.slides[1].transition = { ...d.slides[1].transition, effect: 'anagram', duration: 2 }; const t = d.slides[0].elements.find((e) => e.placeholder === 'title'); d.slides[0].animations = [{ id: 'aa', target: t.id, kind: 'entrance', effect: 'anagram', start: 'click', duration: 1.5, delay: 0 }]; }); 1`);
      await E('__msm.run("playStart"); 1');
      await p.waitFor('!!document.querySelector("#inline-show .show-stage")', 8000);
      await sleep(500);
      await p.key('ArrowRight', 'ArrowRight');
      await p.waitFor('!!document.querySelector("#inline-show .df-anagram .df-anagram-ch")', 4000);
      await sleep(1700);
      await p.key('ArrowRight', 'ArrowRight');
      await p.waitFor('document.querySelectorAll("#inline-show .df-anagram .df-anagram-ch").length >= 6', 4000);
      await sleep(2300);
      await p.key('Escape', 'Escape');
      await p.waitFor('!document.getElementById("inline-show")', 6000);
      await E(`__msm.store.change('tr', (d) => { d.slides[0].animations = []; d.slides[0].transition.effect = 'none'; d.slides[1].transition.effect = 'none'; }); 1`);
      noErrors();
    });
    let picId = null;
    await test('showcase', '[F:DF-051] [F:DF-052] Adjust Image: exposure slider and Auto Enhance on a picture', async () => {
      picId = await E(`(async () => { const r = await fetch('data:image/png;base64,' + '${fs.readFileSync(path.join(tmp, 'dark.png')).toString('base64')}'); const bytes = new Uint8Array(await r.arrayBuffer()); const { makeElement } = await import('/js/core/model.js'); const mid = __msm.store.addMedia(bytes, 'image/png', 'dark.png'); const el = makeElement('image', { media: mid, x: 80, y: 420, w: 200, h: 125 }); __msm.ops.insertElement(el); return el.id; })()`);
      await sleep(400);
      await ctxMenu(`#canvas-slide-host .el[data-id="${picId}"]`, 'Adjust Image…');
      await p.waitFor('!!document.querySelector("#df-adjust-overlay.visible .df-adj-exposure")', 6000);
      await setInput('#df-adjust-overlay .df-adj-exposure', '7');
      ok(await slide(`s.elements.find((e) => e.id === '${picId}').pic.adjust.exposure`) === 7, 'exposure');
      await dlgBtn('df-adjust', 'Auto Enhance');
      await p.waitFor(`(__msm.store.slide.elements.find((e) => e.id === '${picId}').pic.adjust.exposure !== 7)`, 6000);
      ok(await slide(`s.elements.find((e) => e.id === '${picId}').pic.adjust.white`) <= 100);
      await dlgBtn('df-adjust', 'Close');
      noErrors();
    });
    let galId = null;
    await test('showcase', '[F:DF-053] [F:DF-054] Image Gallery: insert two pictures, edit captions and order, swipe / arrows in the show', async () => {
      await withFiles([path.join(tmp, 'red.png'), path.join(tmp, 'blue.png')], () => menu('insert', 'Pictures', 'Image Gallery…'));
      await p.waitFor('__msm.store.selected()[0]?.type === "gallery"', 8000);
      galId = await E('__msm.store.selected()[0].id');
      ok(await slide(`s.elements.find((e) => e.id === '${galId}').images.length`) === 2);
      await ctxMenu(`#canvas-slide-host .el[data-id="${galId}"]`, 'Edit Image Gallery…');
      await p.waitFor('document.querySelectorAll("#df-gallery-overlay .df-gal-row").length === 2', 6000);
      await setInput('#df-gallery-overlay .df-gal-row[data-i="1"] .df-gal-cap', 'Blue one', 'change');
      await clickSel('#df-gallery-overlay .df-gal-row[data-i="0"] .ibtn:nth-of-type(3)');
      await sleep(200);
      ok(await slide(`s.elements.find((e) => e.id === '${galId}').images[0].caption`) === 'Blue one', 'order + caption');
      await dlgBtn('df-gallery', 'Close');
      await E('__msm.run("playCurrent"); 1');
      await p.waitFor(`!!document.querySelector('#inline-show .el[data-id="${galId}"] .gal-next')`, 8000);
      await sleep(500);
      const idx0 = await E(`document.querySelector('#inline-show .el[data-id="${galId}"] .el-gallery').dataset.index`);
      await clickSel(`#inline-show .el[data-id="${galId}"] .gal-next`, { wait: 600 });
      ok(await E(`document.querySelector('#inline-show .el[data-id="${galId}"] .el-gallery').dataset.index`) !== idx0, 'next picture');
      ok(await E('!!document.getElementById("inline-show")'), 'the click did not leave the slide');
      const g = await rect(`#inline-show .el[data-id="${galId}"] .el-gallery`);
      await mouse('mouseMoved', g.cx + 60, g.cy); await mouse('mousePressed', g.cx + 60, g.cy, 1);
      for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', g.cx + 60 - i * 15, g.cy, 1); await sleep(16); }
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g.cx - 60, y: g.cy, button: 'left', buttons: 0, clickCount: 1 }); await sleep(600);
      ok(await E(`document.querySelector('#inline-show .el[data-id="${galId}"] .el-gallery').dataset.index`) === idx0, 'swipe back');
      await p.key('Escape', 'Escape');
      await p.waitFor('!document.getElementById("inline-show")', 6000);
      noErrors();
    });
    await test('showcase', '[F:DF-055] Object Title & Caption shows text above / below the object', async () => {
      // the top-most object whose centre is not covered by another one (an earlier case put a gallery over the shape)
      const tgt = await E(`(() => { for (const e of [...__msm.store.slide.elements].reverse()) { const el = document.querySelector('#canvas-slide-host .el[data-id="' + e.id + '"]'); if (!el) continue; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; if (r.width > 20 && document.elementFromPoint(x, y)?.closest('.el')?.dataset.id === e.id) return { id: e.id, x, y }; } return null; })()`);
      ok(tgt, 'an object to click');
      const sid = tgt.id, pt = tgt;
      await click(pt.x, pt.y);   // select it first (a right-click keeps the current selection)
      ok(await E(`__msm.store.selection.length === 1 && __msm.store.selection[0] === '${sid}'`), 'the shape is selected');
      await click(pt.x, pt.y, { right: true, wait: 400 });
      await walk(['More', 'Object Title & Caption…']);   // the object menu keeps it under More
      await p.waitFor('!!document.querySelector("#df-titlecaption-overlay.visible")', 6000);
      await E(`document.querySelector('#df-titlecaption-overlay .df-tc-title-on input').click(); document.querySelector('#df-titlecaption-overlay .df-tc-caption-on input').click(); 1`);
      await setInput('#df-titlecaption-overlay .df-tc-title', 'Revenue');
      await setInput('#df-titlecaption-overlay .df-tc-caption', 'Third quarter');
      await dlgBtn('df-titlecaption', 'OK');
      await sleep(300);
      ok(await E(`document.querySelector('#canvas-slide-host .el[data-id="${sid}"] .el-obj-title')?.textContent`) === 'Revenue', `title: ${await slide(`JSON.stringify(s.elements.find((e) => e.id === '${sid}').objTitle)`)}`);
      ok(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="${sid}"] .el-obj-caption')`), 'caption');
      noErrors();
    });
    await test('design', 'the Design menu and every new menu row carry colour icons; the menu bar is not clipped', async () => {
      await clickSel('#menubar-design', { wait: 350 });
      const icons = await E(`[...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).map((r) => !!r.querySelector('.ctx-icon svg'))`);
      ok(icons.length >= 9 && icons.every(Boolean), `icons ${icons}`);   // the galleries moved to the Task Pane's Design tab
      await E('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1');
      const clip = await E(`(() => { const m = document.getElementById('menubar-menus'); return m.scrollWidth - m.clientWidth; })()`);
      ok(clip <= 1, `menu bar overflow ${clip}px`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
  }
}
