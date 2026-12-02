// E2E of the fill / line package with the real mouse: the colour popup (theme tints, transparency,
// More Colors, Keynote wheel / crayons / palettes, eyedropper), gradient stops on the stop bar,
// presets, patterns, textures and picture tiling, slide background fill, Format Background, line
// options (compound, dashes, caps, arrows, sketched), every new preset shape drawn on the canvas,
// the shape library and My Shapes, and SVG graphics (fill / outline / styles / Convert to Shape).
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1600, height: 1000 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })()`);
    const move = (x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons });
    const down = (x, y) => p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    const up = (x, y) => p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    const press = async (x, y) => { await move(x, y); await down(x, y); await sleep(60); await up(x, y); };
    const drag = async (x0, y0, x1, y1, steps = 8) => {
      await move(x0, y0); await down(x0, y0);
      for (let i = 1; i <= steps; i++) { await move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(15); }
      await up(x1, y1);
    };
    const clickSel = async (sel, fx = 0.5, fy = 0.5) => {
      // let pending pane refreshes land, scroll the target into view, then measure again
      await sleep(120);
      ok(await rect(sel), `missing ${sel}`);
      await sleep(120);
      const r = await rect(sel);
      ok(r, `missing ${sel}`);
      const x = r.l + r.w * fx, y = r.t + r.h * fy;
      const hit = await E(`(() => { const el = document.elementFromPoint(${x}, ${y}); const want = document.querySelector(${JSON.stringify(sel)}); return !!el && !!want && (want === el || want.contains(el)); })()`);
      if (!hit) { const what = await E(`(() => { const el = document.elementFromPoint(${x}, ${y}); return el ? el.tagName + '.' + (el.className?.baseVal ?? el.className) + ' < ' + (el.parentElement?.className || '') + ' #' + (el.closest('[id]')?.id || '') : 'none'; })()`); ok(false, `${sel} is covered at ${x},${y} by ${what}`); }
      await press(x, y);
      await sleep(150);
    };
    const sel1 = () => E('__msm.store.selected()[0]');
    const settle = () => sleep(250);
    const insertAndSelect = async (shape, extra = {}) => {
      await E(`(() => { const el = __msm.ops.insertShape(${JSON.stringify(shape)}, { x: 360, y: 200, w: 300, h: 200 }); __msm.store.change('t', () => { Object.assign(__msm.store.selected()[0], ${JSON.stringify(extra)}); }); __msm.ui?.showPanel?.('right', true); return el.id; })()`);
      await E('import("./js/editor/inspector.js").then((m) => { m.showTab("format"); m.refreshInspector(); })');
      await settle();
    };
    const slidePt = (x, y) => E(`(() => { const r = __msm.canvas.slideEl.getBoundingClientRect(); const d = __msm.store.doc.size; return { x: r.left + ${x} * r.width / d.w, y: r.top + ${y} * r.height / d.h }; })()`);
    const setSelect = async (testid, value) => {
      await clickSel(`[data-testid=${testid}]`);
      await p.key('Escape');
      await E(`(() => { const s = document.querySelector('[data-testid=${testid}]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await settle();
    };

    await test('setup', 'the page starts and a new presentation opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click())');
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc && !!__msm.canvas.slideEl', 10000);
      await E('__msm.store.change("clear", () => { __msm.store.slide.elements = []; })');
      await sleep(400);
      noErrors();
    });

    // ── colour popup ──
    await test('color', '[F:FL-010][F:FL-015] the colour popup: theme colours with tint rows keep the theme reference (real mouse)', async () => {
      await insertAndSelect('rect');
      await clickSel('[data-testid=fl-fill-color]');
      await p.waitFor('!!document.querySelector("[data-testid=fl-color-popup]")', 3000);
      ok(await E('document.querySelectorAll("[data-testid=fl-color-popup] .fl-theme .fl-cell").length') === 10, '10 theme colours');
      ok(await E('document.querySelectorAll("[data-testid=fl-color-popup] .fl-tints .fl-cell").length') === 50, '5 tint rows');
      ok(await E('document.querySelectorAll("[data-testid=fl-color-popup] .fl-cell[data-color^=\\"#\\"]").length') >= 10, 'standard colours');
      await clickSel('[data-testid=fl-color-popup] .fl-cell[data-color="theme:accent1;lumMod=0.4;lumOff=0.6"]');
      const c = (await sel1()).fill.color;
      ok(c === 'theme:accent1;lumMod=0.4;lumOff=0.6', `fill ${c}`);
      ok(!(await E('!!document.querySelector("[data-testid=fl-color-popup]")')), 'popup closed');
      ok(/Lighter 60%/.test(await E('document.querySelector("[data-testid=fl-fill-color]").textContent')), 'button shows the tint name');
      noErrors();
    });

    await test('color', '[F:FL-011] transparency slider in the colour popup and recent colours', async () => {
      await clickSel('[data-testid=fl-fill-color]');
      await p.waitFor('!!document.querySelector("[data-testid=fl-transparency]")', 3000);
      await clickSel('[data-testid=fl-transparency]', 0.5, 0.5);
      await sleep(200);
      const c = (await sel1()).fill.color;
      ok(/alpha=0\.(4|5)/.test(c) && c.startsWith('theme:accent1;lumMod=0.4;lumOff=0.6'), `transparent theme colour ${c}`);
      await p.key('Escape');
      await sleep(100);
      // a standard colour lands in Recent Colors
      await clickSel('[data-testid=fl-fill-color]');
      await clickSel('[data-testid=fl-color-popup] .fl-cell[data-color="#00b050"]');
      ok((await sel1()).fill.color.startsWith('#00b050'), 'standard colour');
      await clickSel('[data-testid=fl-fill-color]');
      ok(await E('!!document.querySelector("[data-testid=fl-color-popup] .fl-recent .fl-cell")'), 'recent colours row');
      await p.key('Escape');
      noErrors();
    });

    await test('color', '[F:FL-012] More Colors: HSL square, hex field, transparency, OK applies', async () => {
      await clickSel('[data-testid=fl-fill-color]');
      await clickSel('[data-testid=fl-more-colors]');
      await p.waitFor('!!document.querySelector("#fl-colors-overlay [data-testid=fl-hs-square]")', 4000);
      await clickSel('#fl-colors-overlay [data-testid=fl-hs-square]', 0.66, 0.1);
      const r = await E('Number(document.querySelector("#fl-colors-overlay [data-testid=fl-b]").value)');
      ok(r > 150, `blue hue picked on the square (b=${r})`);
      await clickSel('#fl-colors-overlay [data-testid=fl-hex]');
      await E('document.querySelector("#fl-colors-overlay [data-testid=fl-hex]").select()');
      await p.type('#123456');
      await p.key('Tab', 'Tab');
      await E('document.querySelector("#fl-colors-overlay [data-testid=fl-hex]").dispatchEvent(new Event("change"))');
      ok(await E('document.querySelector("#fl-colors-overlay [data-testid=fl-r]").value') === '18', 'RGB fields follow the hex');
      await clickSel('#fl-colors-overlay .dialog-footer button.primary');
      await sleep(300);
      ok((await sel1()).fill.color.startsWith('#123456'), `fill ${(await sel1()).fill.color}`);
      noErrors();
    });

    await test('color', '[F:FL-013] Keynote colour wheel, crayons and palettes', async () => {
      await clickSel('[data-testid=fl-fill-color]');
      await clickSel('[data-testid=fl-color-wheel]');
      await p.waitFor('!!document.querySelector("#fl-colors-overlay [data-testid=fl-wheel]")', 4000);
      await clickSel('#fl-colors-overlay [data-testid=fl-wheel]', 0.95, 0.5);   // right edge: red
      ok(await E('Number(document.querySelector("#fl-colors-overlay .fl-pv.new").style.background.length) > 0'), 'preview');
      await clickSel('#fl-colors-overlay [data-testid=fl-tab-crayons]');
      ok(await E('document.querySelectorAll("#fl-colors-overlay .fl-crayons .fl-cell").length') === 48, '48 crayons');
      await clickSel('#fl-colors-overlay .fl-crayons .fl-cell[title="Tangerine"]');
      await clickSel('#fl-colors-overlay [data-testid=fl-tab-palettes]');
      ok(await E('document.querySelectorAll("#fl-colors-overlay [data-testid=fl-palette] option").length') >= 6, 'palettes');
      await clickSel('#fl-colors-overlay [data-testid=fl-tab-crayons]');
      await clickSel('#fl-colors-overlay .fl-crayons .fl-cell[title="Tangerine"]');
      await clickSel('#fl-colors-overlay .dialog-footer button.primary');
      await sleep(300);
      ok((await sel1()).fill.color.startsWith('#ff9300'), `tangerine ${(await sel1()).fill.color}`);
      noErrors();
    });

    await test('color', '[F:FL-014] eyedropper in the colour popup samples the slide', async () => {
      await E('__msm.store.change("bg", () => { __msm.store.slide.background = { type: "solid", color: "#4caf50" }; })');
      await settle();
      await E('globalThis.__msmForceSampleEyedropper = true');
      await clickSel('[data-testid=fl-fill-color]');
      await clickSel('[data-testid=fl-eyedropper]');
      await sleep(900);
      const pt = await slidePt(60, 60);
      await press(pt.x, pt.y);
      await sleep(500);
      const c = (await sel1()).fill.color;
      ok(/^#4caf50/i.test(c), `sampled ${c}`);
      await E('globalThis.__msmForceSampleEyedropper = false');
      await E('__msm.store.change("bg", () => { __msm.store.slide.background = null; })');
      noErrors();
    });

    await test('color', '[F:FL-004] Format › More Fill Colors… sets a solid fill from the More Colors dialog', async () => {
      await E('(__msm.run("moreColors"), 1)');
      await p.waitFor('!!document.querySelector("#fl-colors-overlay.visible [data-testid=fl-tab-standard]")', 4000);
      await clickSel('#fl-colors-overlay.visible [data-testid=fl-tab-standard]');
      await clickSel('#fl-colors-overlay.visible .fl-honey polygon[data-color]', 0.5, 0.5);
      const want = await E('document.querySelector("#fl-colors-overlay.visible .fl-honey polygon.on")?.dataset.color');
      ok(want, 'a honeycomb colour picked');
      await clickSel('#fl-colors-overlay.visible .dialog-footer button.primary');
      await sleep(300);
      const f = (await sel1()).fill;
      ok(f.type === 'solid' && f.color.startsWith(want), `fill ${JSON.stringify(f)} vs ${want}`);
      noErrors();
    });

    // ── gradients ──
    await test('gradient', '[F:FL-016] gradient stops: click the bar to add, drag a stop with the mouse, remove', async () => {
      await insertAndSelect('rect');
      await clickSel('[data-testid=fl-fill-type] button:nth-child(3)');
      await p.waitFor('!!document.querySelector("[data-testid=fl-gbar]")', 3000);
      const n0 = (await sel1()).fill.stops.length;
      ok((await sel1()).fill.type === 'gradient' && n0 >= 2, 'gradient fill');
      await clickSel('[data-testid=fl-gbar]', 0.25, 0.3);
      await p.waitFor(`__msm.store.selected()[0].fill.stops.length === ${n0 + 1}`, 3000);
      ok((await sel1()).fill.stops.some((s) => Math.abs(s.pos - 0.25) < 0.03), 'a stop at 25 %');
      await settle();
      // drag the first stop to ~40 %
      const bar = await rect('[data-testid=fl-gbar]');
      const st = await rect('[data-testid=fl-gbar] .fl-stop[data-stop="0"]');
      await drag(st.l + st.w / 2, st.t + st.h / 2, bar.l + bar.w * 0.4, st.t + st.h / 2);
      await sleep(400);
      const pos = (await sel1()).fill.stops.map((s) => s.pos);
      ok(pos.some((v) => Math.abs(v - 0.4) < 0.04) && !pos.includes(0), `dragged: ${pos}`);
      const n1 = (await sel1()).fill.stops.length;
      await clickSel('.fl-remove-stop');
      ok((await sel1()).fill.stops.length === n1 - 1, 'removed');
      await clickSel('.fl-add-stop');
      ok((await sel1()).fill.stops.length === n1, 'added between');
      // per-stop transparency and brightness
      await E(`(() => { const f = [...document.querySelectorAll('#inspector .insp-row')].find((r) => r.querySelector('label')?.textContent === 'Transparency' && r.closest('[data-testid=fl-fill-section]')); const i = f.querySelector('input'); i.value = '40'; i.dispatchEvent(new Event('change')); })()`);
      await settle();
      ok((await sel1()).fill.stops.some((s) => /alpha=0\.6/.test(s.color) || /[0-9a-f]{6}99$/.test(s.color)), 'stop transparency');
      noErrors();
    });

    await test('gradient', '[F:FL-017][F:FL-018] gradient types, direction and the preset gallery', async () => {
      for (const [i, kind] of [[2, 'radial'], [3, 'rect'], [4, 'path'], [1, 'linear']]) {
        await clickSel(`[data-testid=fl-grad-type] button:nth-child(${i})`);
        ok((await sel1()).fill.kind === kind, `kind ${kind}`);
      }
      await setSelect('fl-direction', '180');
      ok((await sel1()).fill.angle === 180, 'direction 180°');
      await clickSel('[data-testid=fl-fill-section] .ibtn[title="Preset gradients"]');
      await p.waitFor('!!document.querySelector("[data-testid=fl-grad-gallery]")', 3000);
      ok(await E('document.querySelectorAll("[data-testid=fl-grad-gallery] button").length') >= 24 + 20, 'presets + theme gradients');
      await clickSel('[data-testid=fl-grad-gallery] button[title="Rainbow"]');
      const f = (await sel1()).fill;
      ok(f.type === 'gradient' && f.stops.length === 7, `rainbow ${JSON.stringify(f).slice(0, 80)}`);
      noErrors();
    });

    // ── pattern, texture, picture options, slide background ──
    await test('fill', '[F:FL-019] pattern fill: pick a pattern and its colours', async () => {
      await clickSel('[data-testid=fl-fill-type] button:nth-child(5)');
      await p.waitFor('document.querySelectorAll("[data-testid=fl-patterns] button").length === 54', 3000);
      await clickSel('[data-testid=fl-patterns] button[data-pattern="dkDnDiag"]');
      ok((await sel1()).fill.pattern === 'dkDnDiag', 'pattern');
      await clickSel('[data-testid=fl-pattern-fg]');
      await clickSel('[data-testid=fl-color-popup] .fl-cell[data-color="#c00000"]');
      ok((await sel1()).fill.fg.startsWith('#c00000'), 'foreground');
      ok(await E('!!document.querySelector(".slide-edit [data-id] pattern, .slide-layer pattern")'), 'rendered as an SVG pattern');
      noErrors();
    });

    await test('fill', '[F:FL-020][F:FL-021] texture fill and tile options (offset, scale, alignment, mirror, transparency)', async () => {
      await clickSel('[data-testid=fl-fill-type] button:nth-child(4)');
      await p.waitFor('__msm.store.selected()[0].fill.type === "image"', 4000);
      ok((await sel1()).fill.texture === 'papyrus' && (await sel1()).fill.mode === 'tile', 'texture tile');
      await clickSel('[data-testid=fl-fill-section] .ibtn[title="Texture"]');
      await p.waitFor('document.querySelectorAll("[data-testid=fl-texture-gallery] button").length === 24', 3000);
      await clickSel('[data-testid=fl-texture-gallery] button[data-texture="oak"]');
      await p.waitFor('__msm.store.selected()[0].fill.texture === "oak"', 4000);
      const set = async (label, v) => {
        await E(`(() => { const r = [...document.querySelectorAll('[data-testid=fl-fill-section] .insp-row')].find((x) => x.querySelector('label')?.textContent === ${JSON.stringify(label)}); const el = r.querySelector('input, select'); el.value = ${JSON.stringify(String(v))}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
        await settle();
      };
      await set('Offset X', 12); await set('Scale X', 50); await set('Alignment', 'ctr'); await set('Mirror', 'xy'); await set('Transparency', 30);
      const f = (await sel1()).fill;
      ok(f.tile.ox === 12 && f.tile.sx === 0.5 && f.tile.algn === 'ctr' && f.tile.mirror === 'xy' && Math.abs(f.transparency - 0.3) < 1e-6, JSON.stringify(f.tile));
      ok(await E('!!document.querySelector(".slide-layer pattern image")'), 'tiled picture pattern');
      // stretch with offsets
      await E(`(() => { const c = [...document.querySelectorAll('[data-testid=fl-fill-section] .dlg-check input')].find((i) => /Tile picture/.test(i.parentElement.textContent)); c.click(); })()`);
      await settle();
      ok((await sel1()).fill.mode === 'stretch', 'stretch');
      await set('Left', 10);
      ok((await sel1()).fill.stretch.l === 0.1, 'stretch offset');
      noErrors();
    });

    await test('fill', '[F:FL-022] slide background fill shows the slide background through the shape', async () => {
      await E('__msm.store.change("bg", () => { __msm.store.slide.background = { type: "solid", color: "#ffeeaa" }; })');
      await settle();
      await clickSel('[data-testid=fl-fill-type] button:nth-child(6)');
      await p.waitFor('__msm.store.selected()[0]?.fill?.type === "slideBg"', 3000);
      ok(await E('[...document.querySelectorAll(".slide-layer pattern rect")].some((r) => r.getAttribute("fill") === "#ffeeaa")'), 'background colour in the shape');
      noErrors();
    });

    await test('fill', '[F:FL-023] Format Background: pattern, texture, hide background graphics, reset', async () => {
      await E('__msm.store.select([])');
      await E('import("./js/editor/inspector.js").then((m) => m.showTab("slide"))');
      await settle();
      await E(`(() => { const sec = [...document.querySelectorAll('#inspector .insp-sec')].find((s) => /Background/.test(s.querySelector('h4')?.textContent || '')); sec.scrollIntoView(); })()`);
      ok(await E('!!document.querySelector("#inspector [data-testid=fl-fill-type]")'), 'background fill types');
      await clickSel('#inspector [data-testid=fl-fill-type] button:nth-child(4)');   // solid, gradient, picture, PATTERN (no "none"/"slide bg" for backgrounds)
      await p.waitFor('__msm.store.slide.background?.type === "pattern"', 3000);
      await clickSel('#inspector [data-testid=fl-patterns] button[data-pattern="smGrid"]');
      ok(__msm_bg_pat(await E('__msm.store.slide.background')) === 'smGrid', 'pattern background');
      ok(/svg/.test(await E('getComputedStyle(__msm.canvas.slideEl).backgroundImage')), 'drawn as a CSS tile');
      await clickSel('#inspector [data-testid=fl-fill-type] button:nth-child(3)');
      await p.waitFor('__msm.store.slide.background?.type === "image"', 4000);
      ok(await E('__msm.store.slide.background.texture') === 'papyrus', 'texture background');
      await E(`(() => { const c = [...document.querySelectorAll('#inspector .dlg-check input')].find((i) => /Hide background graphics/.test(i.parentElement.textContent)); c.click(); })()`);
      await settle();
      ok(await E('__msm.store.slide.hideMaster') === true, 'hide background graphics');
      await E(`[...document.querySelectorAll('#inspector .ibtn')].find((b) => /Reset Background/.test(b.textContent)).click()`);
      await settle();
      ok(await E('__msm.store.slide.background') === null, 'reset');
      await E('import("./js/editor/inspector.js").then((m) => m.showTab("format"))');
      noErrors();
    });

    // ── lines ──
    await test('line', '[F:FL-024][F:FL-025][F:FL-026][F:FL-027][F:FL-029] line: solid / gradient, width, compound, dash, cap, join, sketched', async () => {
      await insertAndSelect('roundRect', { fill: { type: 'solid', color: '#fff2cc' } });
      await clickSel('[data-testid=fl-line-type] button:nth-child(2)');
      ok((await sel1()).line.width > 0, 'solid line on');
      await E(`(() => { const i = document.querySelector('[data-testid=fl-line-width] input'); i.value = '8'; i.dispatchEvent(new Event('change')); })()`);
      await settle();
      await setSelect('fl-compound', 'thickThin');
      await setSelect('fl-dash', 'longDashDot');
      await setSelect('fl-cap', 'round');
      await setSelect('fl-join', 'miter');
      await setSelect('fl-sketch', 'freehand');
      const l = (await sel1()).line;
      ok(l.width === 8 && l.compound === 'thickThin' && l.dash === 'longDashDot' && l.cap === 'round' && l.join === 'miter' && l.sketch === 'freehand', JSON.stringify(l));
      ok(await E('[...document.querySelectorAll(".slide-layer .el-shape path")].some((p) => p.getAttribute("stroke-width") === "4" && p.getAttribute("stroke-linecap") === "round")'), 'compound bands drawn');
      await clickSel('[data-testid=fl-line-type] button:nth-child(3)');
      ok((await sel1()).line.fill?.type === 'gradient', 'gradient line');
      ok(await E('!!document.querySelector(".slide-layer .el-shape linearGradient")'), 'gradient stroke');
      noErrors();
    });

    await test('line', '[F:FL-028] arrow heads: begin / end type and size on a line element', async () => {
      await E('__msm.ops.insertLine("line", {})');
      await E('__msm.store.change("t", () => { Object.assign(__msm.store.selected()[0], { x: 300, y: 450, w: 400, h: 120 }); })');
      await E('import("./js/editor/inspector.js").then((m) => m.refreshInspector())');
      await settle();
      await setSelect('fl-head', 'stealth');
      await setSelect('fl-head-size', 'lg-sm');
      await setSelect('fl-tail', 'oval');
      await setSelect('fl-tail-size', 'sm-lg');
      const l = (await sel1()).line;
      ok(l.head === 'stealth' && l.headW === 'lg' && l.headLen === 'sm' && l.tail === 'oval' && l.tailW === 'sm' && l.tailLen === 'lg', JSON.stringify(l));
      ok(await E('document.querySelectorAll(`.slide-edit .slide-layer [data-id="${__msm.store.selected()[0].id}"] path[transform^="translate"]`).length') === 2, 'two heads');
      noErrors();
    });

    // ── shapes ──
    await test('shapes', '[F:FL-030] every new preset shape is drawn on the canvas with the mouse and has its handles', async () => {
      const ids = await E('import("./js/render/shapes.js").then((m) => m.SHAPES.filter((s) => s.ooxml).map((s) => s.id))');
      ok(ids.length >= 51, `${ids.length} presets`);
      await E('__msm.store.change("clear", () => { __msm.store.slide.elements = []; })');
      let i = 0;
      for (const id of ids) {
        const x = 40 + (i % 9) * 135, y = 30 + Math.floor(i / 9) * 115;
        await E(`__msm.canvas.setTool({ kind: 'shape', shape: ${JSON.stringify(id)} })`);
        const a = await slidePt(x, y), c = await slidePt(x + 100, y + 80);
        await drag(a.x, a.y, c.x, c.y, 4);
        await sleep(60);
        i++;
      }
      const got = await E('__msm.store.slide.elements.map((e) => e.shape)');
      ok(ids.every((id) => got.includes(id)), `drawn: ${ids.filter((id) => !got.includes(id))}`);
      ok(await E('__msm.store.slide.elements.every((e) => Math.abs(e.w - 100) < 3 && Math.abs(e.h - 80) < 3)'), 'mouse-drawn sizes');
      // drag an adjust handle of the last one (accentBorderCallout3)
      await E('__msm.store.select([__msm.store.slide.elements.find((e) => e.shape === "gear9").id])');
      await settle();
      const h = await rect('.sel-handle.adj');
      ok(h, 'adjust handle shown');
      const before = JSON.stringify((await sel1()).adj);
      await drag(h.l + h.w / 2, h.t + h.h / 2, h.l + h.w / 2 + 10, h.t + h.h / 2 + 10, 5);
      await sleep(300);
      ok(JSON.stringify((await sel1()).adj) !== before, 'adjustment changed by the handle');
      noErrors();
    });

    await test('shapes', '[F:FL-001] Shape Library: search and insert with the mouse', async () => {
      await E('__msm.run("shapeLibrary")');
      await p.waitFor('!!document.querySelector("#fl-shape-library-overlay [data-testid=fl-lib-grid] button")', 5000);
      ok(await E('document.querySelectorAll("#fl-shape-library-overlay [data-testid=fl-lib-grid] button").length') >= 300, 'all shapes listed');
      await clickSel('#fl-shape-library-overlay [data-cat="animals"]');
      ok(await E('document.querySelectorAll("#fl-shape-library-overlay [data-testid=fl-lib-grid] button").length') >= 20, 'category');
      await clickSel('#fl-shape-library-overlay [data-testid=fl-lib-search]');
      await p.type('고양이');
      await E('document.querySelector("#fl-shape-library-overlay [data-testid=fl-lib-search]").dispatchEvent(new Event("input"))');
      await sleep(150);
      await clickSel('#fl-shape-library-overlay [data-testid=fl-lib-grid] button[data-shape="cat"]');
      await sleep(300);
      const e = await sel1();
      ok(e.type === 'freeform' && e.closed && e.fillRule === 'evenodd' && e.libraryShape === 'cat' && e.path.length > 100, `inserted ${e.type}`);
      ok(!(await E('!!document.querySelector("#fl-shape-library-overlay")')), 'closed after insert');
      noErrors();
    });

    await test('shapes', '[F:FL-003][F:FL-002] Save to My Shapes (name dialog), insert from My Shapes, remove', async () => {
      await E('(__msm.run("saveToMyShapes"), 1)');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible input[type=text]")', 4000);
      await E('document.querySelector(".dialog-overlay.visible input[type=text]").select()');
      await p.type('My Cat');
      await clickSel('.dialog-overlay.visible .dialog-footer button.primary');
      await sleep(300);
      ok(await E('__msm.settings.get("myShapes").some((s) => s.name === "My Cat")'), 'saved');
      const n = await E('__msm.store.slide.elements.length');
      await E('__msm.run("myShapes")');
      await p.waitFor('!!document.querySelector("#fl-shape-library-overlay [data-my-shape]")', 5000);
      await clickSel('#fl-shape-library-overlay [data-my-shape]', 0.4, 0.6);
      await sleep(300);
      ok(await E('__msm.store.slide.elements.length') === n + 1, 'inserted from My Shapes');
      await E('__msm.run("myShapes")');
      await sleep(300);
      await p.waitFor('!!document.querySelector("#fl-shape-library-overlay.visible [data-testid=fl-my-remove]")', 5000);
      await clickSel('#fl-shape-library-overlay.visible [data-testid=fl-my-remove]');
      ok(await E('__msm.settings.get("myShapes").length') === 0, `removed: ${await E('JSON.stringify(__msm.settings.get("myShapes").map((s) => s.name))')}`);
      await E('document.querySelector("#fl-shape-library-overlay.visible .dialog-close-btn").click()');
      await sleep(200);
      noErrors();
    });

    // ── SVG graphics ──
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="5" y="5" width="40" height="40" fill="#ff0000" stroke="#000" stroke-width="2"/><circle cx="70" cy="70" r="25" fill="#0000ff"/><path d="M10 90 L40 60 L50 90 Z" fill="#00ff00"/></svg>';
    await test('graphics', '[F:FL-006][F:FL-007][F:FL-008][F:FL-009] Graphics Fill / Outline / Styles / Reset recolour an SVG picture', async () => {
      await E(`(() => { const id = __msm.store.addMedia(new TextEncoder().encode(${JSON.stringify(SVG)}), 'image/svg+xml', 'g.svg'); __msm.ops.insertImage(id, 300, 300); })()`);
      await sleep(1200);   // inserting a picture opens Designer (Design Ideas) in the Task Pane: back to Format
      await E('import("./js/editor/inspector.js").then((m) => { m.showTab("format"); m.refreshInspector(); })');
      await p.waitFor('!!document.querySelector("[data-testid=fl-graphics-section]")', 4000);
      await sleep(300);
      const m0 = (await sel1()).media;
      await clickSel('[data-testid=fl-graphics-fill]');
      await clickSel('[data-testid=fl-color-popup] .fl-cell[data-color="#7030a0"]');
      await p.waitFor(`__msm.store.selected()[0].media !== ${JSON.stringify(m0)}`, 5000);
      const txt = await E('new TextDecoder().decode(__msm.store.media.get(__msm.store.selected()[0].media).data)');
      ok((txt.match(/fill:\s*#7030a0/gi) || []).length === 3, `three parts recoloured: ${txt.slice(0, 300)}`);
      ok(await E('__msm.store.media.has(__msm.store.selected()[0].media + "#png")'), 'PNG fallback for PowerPoint');
      const backToFormat = async () => { await sleep(1200); await E('import("./js/editor/inspector.js").then((m) => { m.showTab("format"); m.refreshInspector(); })'); await p.waitFor('!!document.querySelector("[data-testid=fl-graphics-section]")', 4000); await sleep(300); };
      await backToFormat();
      await clickSel('[data-testid=fl-graphics-outline]');
      await clickSel('[data-testid=fl-color-popup] .fl-cell[data-color="#ffc000"]');
      await sleep(600);
      ok((await sel1()).graphic.outline.startsWith('#ffc000'), 'outline');
      await backToFormat();
      await clickSel('[data-testid=fl-graphics-section] .ibtn[title="Gallery"]');
      await p.waitFor('!!document.querySelector("[data-testid=fl-graphics-styles]")', 3000);
      await clickSel('[data-testid=fl-graphics-styles] button[data-style="both-accent2"]');
      await sleep(600);
      ok((await sel1()).graphic.style === 'both-accent2', 'style');
      await E('__msm.run("graphicsReset")');
      await sleep(600);
      ok((await sel1()).media === m0 && !(await sel1()).graphic, 'reset to the original');
      noErrors();
    });

    await test('graphics', '[F:FL-005] Convert to Shape: an SVG picture becomes a group of editable shapes keeping colours', async () => {
      await E('__msm.run("convertToShape")');
      await sleep(400);
      const g = await sel1();
      ok(g.type === 'group' && g.children.length === 3, `group of ${g.children?.length}`);
      const fills = g.children.map((c) => c.fill.color).sort();
      ok(fills.join() === '#0000ff,#00ff00,#ff0000', `fills ${fills}`);
      ok(g.children.every((c) => c.type === 'freeform' && c.closed), 'freeforms');
      const r = g.children.find((c) => c.fill.color === '#ff0000');
      ok(r.line.width > 0 && r.line.color === '#000000', 'outline kept');
      ok(Math.abs(r.w - 120) < 3 && Math.abs(r.x - g.x - 15) < 3, `geometry ${r.x - g.x},${r.w}`);
      noErrors();
    });

    // ── PPTX through the page's wasm core ──
    await test('pptx', '[F:FL-031][F:FL-032][F:FL-033][F:FL-034] PPTX round trip of fills, lines, preset adjustments and a recoloured SVG graphic', async () => {
      const res = await E(`(async () => {
        const { store } = __msm;
        store.change('t', () => { store.slide.elements = []; });
        __msm.ops.insertShape('gear9', { x: 10, y: 10, w: 200, h: 200 });
        store.change('t', () => { const e = store.slide.elements.at(-1); e.adj = [0.3, 0.2]; e.fill = { type: 'pattern', pattern: 'weave', fg: 'theme:accent1;lumMod=0.75', bg: '#ffffff' }; e.line = { width: 4, color: '#000000', compound: 'double', dash: 'sysDash', sketch: 'curved', sketchSeed: 7 }; });
        const id = store.addMedia(new TextEncoder().encode(${JSON.stringify(SVG)}), 'image/svg+xml', 'g.svg');
        __msm.ops.insertImage(id, 200, 200);
        await (await import('./js/editor/graphicsSvg.js')).graphicsFill('#7030a0');
        const { loadCore } = await import('./js/io/coreWasm.js');
        const { encodeBundle, decodeBundle } = await import('./js/io/bundle.js');
        const core = await loadCore(new URL('wasm/myspeech_core.wasm', location.href).href);
        const media = [...store.media.entries()].map(([mid, m]) => ({ id: mid, mime: m.mime, data: m.data }));
        const pptx = core.exportPptx(encodeBundle({ json: store.doc, media }));
        const back = decodeBundle(core.importPptx(pptx));
        const d = typeof back.json === 'string' ? JSON.parse(back.json) : back.json;
        const els = d.slides[store.doc.slides.indexOf(store.slide)].elements;
        const g = els.find((e) => e.shape === 'gear9'), pic = els.find((e) => e.type === 'image');
        const picMime = back.media.find((m) => m.id === pic.media)?.mime;
        const picText = new TextDecoder().decode(back.media.find((m) => m.id === pic.media)?.data || new Uint8Array());
        return { fill: g.fill, line: g.line, adj: g.adj, picMime, recoloured: /7030a0/i.test(picText) };
      })()`);
      ok(res.fill.type === 'pattern' && res.fill.pattern === 'weave' && res.fill.fg === 'theme:accent1;lumMod=0.75', JSON.stringify(res.fill));
      ok(res.line.compound === 'double' && res.line.dash === 'sysDash' && res.line.sketch === 'curved', JSON.stringify(res.line));
      ok(Math.abs(res.adj[0] - 0.3) < 1e-3 && Math.abs(res.adj[1] - 0.2) < 1e-3, JSON.stringify(res.adj));
      ok(res.picMime === 'image/svg+xml' && res.recoloured, 'recoloured SVG graphic');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
// eslint-disable-next-line camelcase
function __msm_bg_pat(bg) { return bg?.pattern; }
