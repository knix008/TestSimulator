// E2E for the 'master' package: the Slide Master view (masters and layouts tree, the Slide Master bar,
// editing the master title → every slide, master text styles, Insert Layout + Insert Placeholder, Title /
// Footers, rename / preserve / delete, a second master), New Slide from a custom layout, Layout change
// re-mapping, Reset Slide, Header & Footer, the notes / handout masters and the print preview using them.
// Driven with real mouse clicks / drags over CDP; menus are opened from the menu bar and the toolbar.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const box = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
    const mouse = async (type, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
    const clickAt = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(60); await mouse('mouseReleased', x, y); await sleep(160); };
    const clickSel = async (sel) => {
      await E(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'nearest' }); 1`);
      const r = await box(sel);
      ok(r && r.w > 0, `no ${sel}`);
      await clickAt(r.x, r.y);
    };
    const drag = async (x0, y0, x1, y1, steps = 8) => {
      await mouse('mouseMoved', x0, y0); await mouse('mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(25); }
      await mouse('mouseReleased', x1, y1); await sleep(200);
    };
    const menuItems = () => E('[...document.querySelectorAll("#context-menu .ctx-item, .ctx-submenu .ctx-item")].filter((e) => e.offsetParent).map((e) => e.querySelector(".ctx-label")?.textContent.trim())');
    /** Click a visible menu row by its label (opens sub-menus on the way when given a path). */
    const menuPick = async (...path) => {
      for (const label of path) {
        await p.waitFor(`[...document.querySelectorAll("#context-menu .ctx-item, .ctx-submenu .ctx-item")].some((e) => e.offsetParent && e.querySelector(".ctx-label")?.textContent.trim() === ${JSON.stringify(label)})`, 4000);
        const sub = await E(`(() => { const el = [...document.querySelectorAll("#context-menu .ctx-item, .ctx-submenu .ctx-item")].filter((e) => e.offsetParent && e.querySelector(".ctx-label")?.textContent.trim() === ${JSON.stringify(label)}).pop(); el.scrollIntoView({ block: 'nearest' }); el.setAttribute('data-pick', '1'); return el.classList.contains('has-sub'); })()`);
        const r = await box('[data-pick="1"]');
        await E('document.querySelectorAll("[data-pick]").forEach((e) => e.removeAttribute("data-pick")); 1');
        await mouse('mouseMoved', r.x, r.y); await sleep(300);   // a sub-menu opens on hover (a click would toggle it shut)
        if (!sub) await clickAt(r.x, r.y);
        await sleep(150);
      }
    };
    const menubar = async (id, ...path) => { if (!(await E(`!document.getElementById('menubar-${id}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${id}'))`))) await clickSel(`#menubar-${id}`); await sleep(250); await menuPick(...path); };
    const doc = (expr) => E(`(() => { const d = __msm.store.doc; return ${expr}; })()`);
    const closeDialogs = () => E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); 1');
    /** Centre of an element of the canvas slide (client px). */
    const elCenter = (id) => box(`#canvas-slide-host .slide-layer .el[data-id="${id}"]`);

    await test('setup', 'a deck with a title slide and three Title and Content slides', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc && document.getElementById("start-page").hidden', 8000);
      await sleep(300);
      for (let i = 0; i < 3; i++) { await E('__msm.ops.addSlide("title-content")'); await sleep(80); }
      await E(`__msm.store.change('titles', (d) => { d.slides.forEach((s, i) => { const t = s.elements.find((e) => e.placeholder === 'title'); t.text.paragraphs[0].runs[0].text = 'Slide ' + (i + 1); }); }); 1`);
      ok(await doc('d.slides.length') === 4, 'four slides');
      ok(await doc('d.masters.length === 1 && d.masters[0].layouts.length === 12'), 'one master with 12 layouts');
      await E('__msm.store.goto(__msm.store.doc.slides[1].id)');
      await sleep(200);
      noErrors();
    });

    await test('view', 'View › Slide Master opens on the current slide\'s layout: master + layouts tree, the Slide Master bar', async () => {
      await menubar('view', 'Slide Master');
      await p.waitFor('__msm.store.editingMaster && !document.getElementById("master-bar").hidden', 4000);
      await sleep(300);
      const tree = await E('({ masters: document.querySelectorAll("#slides-list .ms-master").length, layouts: document.querySelectorAll("#slides-list .ms-layout").length, cur: document.querySelector("#slides-list .ms-row.current")?.dataset.ml })');
      ok(tree.masters === 1 && tree.layouts === 12, `tree ${JSON.stringify(tree)}`);
      ok(tree.cur === 'title-content', `the slide's layout is selected: ${tree.cur}`);
      const used = await E('document.querySelector("#slides-list .ms-row.current").title');
      ok(/2, 3, 4/.test(used), `tooltip lists the slides using it: ${used}`);
      // every bar button / check box has a coloured icon or a box
      const btns = await E('[...document.querySelectorAll("#master-bar .mb-btn")].map((b) => !!b.querySelector("svg"))');
      ok(btns.length >= 10 && btns.every(Boolean), `bar buttons with icons ${btns}`);
      // the layout's placeholders show the master samples on the canvas
      ok(await E('/Click to edit Master title style/.test(document.querySelector("#canvas-slide-host").textContent)'), 'sample title text');
      noErrors();
    });

    await test('edit', 'formatting the master title placeholder (Ctrl+I) changes every slide title', async () => {
      await clickSel('#slides-list .ms-master');
      await p.waitFor('!__msm.store.masterRef.layout', 3000);
      const tid = await doc('d.masters[0].elements.find((e) => e.phType === "title").id');
      const c = await elCenter(tid);
      ok(c, 'master title on the canvas');
      await clickAt(c.x, c.y);
      ok(await E(`__msm.store.selection.includes(${JSON.stringify(tid)})`), 'selected by a click');
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'i', code: 'KeyI', modifiers: 2, windowsVirtualKeyCode: 73 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'i', code: 'KeyI', modifiers: 2, windowsVirtualKeyCode: 73 });
      await sleep(300);
      ok(await doc('d.masters[0].textStyles.title.i === true'), 'the title style became italic');
      const italics = await doc('d.slides.map((s) => s.elements.find((e) => e.placeholder === "title").text.paragraphs[0].runs[0].i)');
      ok(italics.every((x) => x === true), `every slide title italic: ${italics}`);
      noErrors();
    });

    await test('edit', 'Master Text Styles: the title font → every slide (model and the thumbnails)', async () => {
      await clickSel('#master-bar [data-ms-cmd="masterTextStyles"]');
      await p.waitFor('!!document.querySelector("#mastertextstyles-overlay.visible")', 4000);
      const font = await E(`(() => { const s = [...document.querySelectorAll('#mastertextstyles-overlay select')][1]; const o = [...s.options].map((x) => x.value); const f = o.includes('Georgia') ? 'Georgia' : o.includes('Courier New') ? 'Courier New' : 'theme:body'; s.value = f; s.dispatchEvent(new Event('change')); return f; })()`);
      await E(`(() => { const i = document.querySelector('#mastertextstyles-overlay .num-field input'); i.value = '50'; i.dispatchEvent(new Event('change')); return 1; })()`);
      await clickSel('#mastertextstyles-overlay .dialog-footer button.primary');
      await sleep(300);
      ok(await doc(`d.masters[0].textStyles.title.font === ${JSON.stringify(font)} && d.masters[0].textStyles.title.size === 50`), 'style saved');
      const runs = await doc('d.slides.map((s) => { const r = s.elements.find((e) => e.placeholder === "title").text.paragraphs[0].runs[0]; return r.font + "/" + r.size; })');
      // slide 1 is a title slide: its layout has its own size (54 pt) — the font still follows
      ok(runs.slice(1).every((x) => x === `${font}/50`) && runs[0].startsWith(`${font}/`), `slides: ${runs}`);
      await E('__msm.ui.toggleMaster()');
      await sleep(400);
      const fam = await E('[...document.querySelectorAll("#slides-list .thumb-row[data-id] .el-ph [style*=font-family]")].map((e) => e.style.fontFamily).join("|")');
      ok(font === 'theme:body' || fam.includes(font), `thumbnail font ${fam}`);
      await E('__msm.ui.toggleMaster()');
      await sleep(300);
      noErrors();
    });

    await test('layout', 'Insert Layout + Insert Placeholder › Picture, moved with the mouse, renamed', async () => {
      await clickSel('#slides-list .ms-layout[data-ml="title-content"]');
      await clickSel('#master-bar [data-ms-cmd="layoutInsert"]');
      await sleep(300);
      const lid = await E('__msm.store.masterRef.layout');
      ok(lid && lid !== 'title-content', 'a new layout is selected');
      ok(await E(`!!document.querySelector('#slides-list .ms-layout.current[data-ml="${lid}"]')`), 'and shown in the tree');
      ok(await doc(`d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)}).elements.some((e) => e.phType === "title")`), 'with a title');
      await clickSel('#master-bar [data-ms-cmd="phInsert"]');
      await sleep(250);
      ok((await menuItems()).includes('Picture') && (await menuItems()).includes('Diagram Graphic'), 'placeholder types listed');
      await menuPick('Picture');
      const ph = await doc(`d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)}).elements.find((e) => e.phType === "pic")`);
      ok(ph && ph.type === 'image', 'picture placeholder inserted');
      ok(await E(`__msm.store.selection[0] === ${JSON.stringify(ph.id)}`), 'and selected');
      const c = await elCenter(ph.id);
      const k = await E('__msm.canvas.zoom');
      await drag(c.x, c.y, c.x - 200 * k, c.y + 60 * k);
      const moved = await doc(`d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)}).elements.find((e) => e.phType === "pic")`);
      ok(Math.abs(moved.x - (ph.x - 200)) <= 12 && Math.abs(moved.y - (ph.y + 60)) <= 12, `moved by the mouse: ${ph.x},${ph.y} → ${moved.x},${moved.y}`);
      // rename (bar button → the prompt dialog)
      await clickSel('#master-bar [data-ms-cmd="masterRename"]');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible input[type=text]")', 3000);
      await E('(() => { const i = document.querySelector(".dialog-overlay.visible input[type=text]"); i.select(); return 1; })()');
      await p.type('Photo Layout');
      await clickSel('.dialog-overlay.visible .dialog-footer button.primary');
      await sleep(250);
      ok(await doc(`d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)}).name === 'Photo Layout'`), 'renamed');
      ok(/Photo Layout/.test(await E('document.querySelector("#slides-list .ms-row.current").title')), 'tree tooltip has the name');
      noErrors();
    });

    await test('layout', 'Title / Footers check boxes, Hide Background Graphics, Preserve', async () => {
      const lid = await E('__msm.store.masterRef.layout');
      const L = `d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)})`;
      await clickSel('#master-bar input[data-ms-cmd="layoutFooters"]');
      ok(await doc(`!${L}.showFooters && !${L}.elements.some((e) => ['dt', 'ftr', 'sldNum'].includes(e.phType))`), 'footers off');
      await clickSel('#master-bar input[data-ms-cmd="layoutFooters"]');
      ok(await doc(`${L}.showFooters && ${L}.elements.filter((e) => ['dt', 'ftr', 'sldNum'].includes(e.phType)).length === 3`), 'footers back');
      await clickSel('#master-bar input[data-ms-cmd="layoutTitle"]');
      ok(await doc(`!${L}.elements.some((e) => e.phType === 'title')`), 'title off');
      await clickSel('#master-bar input[data-ms-cmd="layoutTitle"]');
      ok(await doc(`${L}.elements.some((e) => e.phType === 'title')`), 'title back');
      await clickSel('#master-bar input[data-ms-cmd="masterHideBg"]');
      ok(await doc(`${L}.hideMasterShapes === true`), 'hide background graphics');
      await clickSel('#master-bar input[data-ms-cmd="masterHideBg"]');
      await clickSel('#master-bar [data-ms-cmd="masterPreserve"]');
      ok(await doc(`${L}.preserve === true`), 'preserved');
      noErrors();
    });

    await test('slides', 'New Slide (toolbar) lists the master\'s layouts with pictures; a slide from the custom layout', async () => {
      await clickSel('#master-bar [data-ms-cmd="masterClose"]');
      await p.waitFor('!__msm.store.editingMaster && document.getElementById("master-bar").hidden', 3000);
      const arrow = await E('(() => { const b = document.querySelector("#tb-newSlide + .split-arrow"); if (!b) return null; b.setAttribute("data-t", "ns"); return 1; })()');
      ok(arrow, 'the New Slide arrow');
      await clickSel('[data-t="ns"]');
      await sleep(300);
      const items = await menuItems();
      ok(items.includes('Photo Layout') && items.includes('Title and Content') && items.length >= 13, `layouts listed: ${items.join(', ')}`);
      ok(await E('[...document.querySelectorAll("#context-menu .ctx-item")].filter((e) => e.offsetParent).every((e) => !!e.querySelector(".ctx-icon svg"))'), 'every layout has a picture');
      const n0 = await doc('d.slides.length');
      await menuPick('Photo Layout');
      await sleep(200);
      const s = await doc('__msm.store.slide');
      ok((await doc('d.slides.length')) === n0 + 1 && s.layout === (await doc('d.masters[0].layouts.find((l) => l.name === "Photo Layout").id')), 'new slide on the custom layout');
      const lp = await doc('d.masters[0].layouts.find((l) => l.name === "Photo Layout").elements.find((e) => e.phType === "pic")');
      const sp = s.elements.find((e) => e.phType === 'pic');
      ok(sp && sp.x === lp.x && sp.y === lp.y, 'its picture placeholder sits where the layout has it');
      ok(await E('!!document.querySelector("#canvas-slide-host .slide-layer .el-ph .img-ph")'), 'the empty picture placeholder shows its prompt');
      noErrors();
    });

    await test('slides', 'Layout › Two Content re-maps the placeholders and keeps the typed text', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[1].id)');
      await E(`__msm.store.change('t', (d) => { const b = d.slides[1].elements.find((e) => e.placeholder === 'body'); b.text.paragraphs[0].runs[0].text = 'Point A'; }); 1`);
      await menubar('slide', 'Layout', 'Two Content');
      await sleep(200);
      const s = await doc('d.slides[1]');
      ok(s.layout === 'two-content', `layout ${s.layout}`);
      ok(s.elements.find((e) => e.placeholder === 'title').text.paragraphs[0].runs[0].text === 'Slide 2', 'title kept');
      ok(s.elements.find((e) => e.placeholder === 'body').text.paragraphs[0].runs[0].text === 'Point A', 'body text kept');
      ok(s.elements.some((e) => e.placeholder === 'body2'), 'second content placeholder');
      noErrors();
    });

    await test('slides', 'Reset Slide puts a moved placeholder back and adds the layout\'s new placeholder', async () => {
      const I = await doc('d.slides.findIndex((s) => s.elements.find((e) => e.placeholder === "title")?.text.paragraphs[0].runs[0].text === "Slide 3")');
      ok(I > 0, 'slide 3 found');
      await E(`__msm.store.goto(__msm.store.doc.slides[${I}].id)`);
      await sleep(200);
      const tid = await doc(`d.slides[${I}].elements.find((e) => e.placeholder === "title").id`);
      const before = await doc(`d.slides[${I}].elements.find((e) => e.placeholder === "title")`);
      const c = await elCenter(tid);
      const k = await E('__msm.canvas.zoom');
      await E('__msm.store.select([])');
      await drag(c.x, c.y, c.x + 120 * k, c.y + 90 * k);
      const moved = await doc(`d.slides[${I}].elements.find((e) => e.placeholder === "title")`);
      ok(moved.y > before.y + 40, `moved on the slide ${before.y} → ${moved.y}`);
      // a placeholder added to the layout afterwards
      await E(`__msm.store.change('add ph', (d) => { const l = d.masters[0].layouts.find((x) => x.id === 'title-content'); l.elements.push({ ...JSON.parse(JSON.stringify(l.elements.find((e) => e.placeholder === 'body'))), id: 'eNewPh', placeholder: 'ph20', phType: 'chart', phIdx: 20, phSync: undefined, x: 900, y: 500, w: 300, h: 150 }); }); 1`);
      ok(!(await doc(`d.slides[${I}].elements.some((e) => e.placeholder === "ph20")`)), 'not on the existing slide yet');
      await menubar('slide', 'Reset Slide');
      await sleep(200);
      const after = await doc(`d.slides[${I}].elements.find((e) => e.placeholder === "title")`);
      ok(after.x === before.x && after.y === before.y, `back in place ${after.x},${after.y}`);
      ok(await doc(`d.slides[${I}].elements.some((e) => e.placeholder === "ph20" && e.phType === "chart")`), `the new placeholder is there: ${JSON.stringify(await doc(`[d.slides[${I}].layout, d.slides[${I}].elements.map((e) => e.placeholder + ":" + e.phType)]`))}`);
      const phId = await doc(`d.slides[${I}].elements.find((e) => e.placeholder === "ph20").id`);
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el[data-id="${phId}"] .ph-insert [data-ph-act]').length`) === 1, 'with its chart icon');
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el-ph .ph-insert [data-ph-act]').length`) >= 7, 'the content placeholder shows its 6+ icons too');
      // the icon makes a chart in the placeholder
      await clickSel(`#canvas-slide-host .el[data-id="${phId}"] .ph-insert [data-ph-act=chart]`);
      await sleep(200);
      ok(await doc(`d.slides[${I}].elements.some((e) => e.type === "chart" && e.x >= 899 && e.w <= 301) && !d.slides[${I}].elements.some((e) => e.placeholder === "ph20")`), 'chart made in the placeholder');
      noErrors();
    });

    await test('master', 'Insert Slide Master: a second master in the tree; New Slide offers its layouts; a slide on it', async () => {
      await menubar('view', 'Slide Master');
      await p.waitFor('__msm.store.editingMaster', 3000);
      await clickSel('#master-bar [data-ms-cmd="masterInsert"]');
      await sleep(300);
      ok(await doc('d.masters.length === 2 && d.masters[1].preserve === true'), 'second master (preserved)');
      ok(await E('document.querySelectorAll("#slides-list .ms-master").length') === 2, 'two masters in the tree');
      // its own background
      await E(`__msm.store.change('bg', (d) => { d.masters[1].background = { type: 'solid', color: '#ffeedd' }; }); 1`);
      await clickSel('#master-bar [data-ms-cmd="masterClose"]');
      await sleep(300);
      const arrow = await E('(() => { const b = document.querySelector("#tb-newSlide + .split-arrow"); b.setAttribute("data-t", "ns2"); return 1; })()');
      ok(arrow);
      await clickSel('[data-t="ns2"]');
      await sleep(300);
      // (the menu ends with Layout ›, changing the current slide's layout: not a master)
      const second = await E('[...document.querySelectorAll("#context-menu .ctx-item.has-sub .ctx-label")].map((e) => e.textContent.trim()).filter((x) => x !== "Layout")');
      ok(second.length === 1, `a sub-menu for the other master: ${second}`);
      await menuPick(second[0], 'Title Only');
      await sleep(200);
      const s = await doc('__msm.store.slide');
      ok(s.master === (await doc('d.masters[1].id')) && s.layout === 'title-only', 'slide on the second master');
      ok(/255, 238, 221|#ffeedd/i.test(await E('document.querySelector("#canvas-slide-host .slide").style.background')), 'with that master\'s background');
      noErrors();
    });

    await test('master', 'delete: a used layout cannot be deleted; an unused one can; undo brings it back', async () => {
      await menubar('view', 'Slide Master');
      await p.waitFor('__msm.store.editingMaster', 3000);
      await clickSel('#slides-list .ms-layout[data-ml="title-content"]');
      ok(await E('document.querySelector("#master-bar [data-ms-cmd=masterDelete]").disabled'), 'used layout: Delete is off');
      await clickSel(`#slides-list .ms-layout[data-ml="quote"]`);
      ok(!(await E('document.querySelector("#master-bar [data-ms-cmd=masterDelete]").disabled')), 'unused layout: Delete is on');
      const n = await doc('d.masters[0].layouts.length');
      await clickSel('#master-bar [data-ms-cmd="masterDelete"]');
      ok((await doc('d.masters[0].layouts.length')) === n - 1 && !(await doc('d.masters[0].layouts.some((l) => l.id === "quote")')), 'deleted');
      await E('__msm.run("undo")');
      await sleep(200);
      ok(await doc('d.masters[0].layouts.some((l) => l.id === "quote")'), 'undo restores it');
      await clickSel('#master-bar [data-ms-cmd="masterClose"]');
      await sleep(200);
      noErrors();
    });

    await test('master', 'every Insert Placeholder type, Duplicate / Delete Unused Layouts (tree menu), Master Theme, Format Background', async () => {
      await menubar('view', 'Slide Master');
      await p.waitFor('__msm.store.editingMaster', 3000);
      const lid = await doc('d.masters[0].layouts.find((l) => l.name === "Photo Layout").id');
      await clickSel(`#slides-list .ms-layout[data-ml="${lid}"]`);
      const L = `d.masters[0].layouts.find((l) => l.id === ${JSON.stringify(lid)})`;
      const want = { 'Content': 'obj', 'Content (Vertical)': 'obj', 'Text': 'body', 'Text (Vertical)': 'body', 'Chart': 'chart', 'Table': 'tbl', 'Diagram Graphic': 'dgm', 'Media': 'media', 'Online Image': 'clipArt' };
      for (const [label, ty] of Object.entries(want)) {
        const n0 = await doc(`${L}.elements.length`);
        await clickSel('#master-bar [data-ms-cmd="phInsert"]');
        await sleep(200);
        await menuPick(label);
        const last = await doc(`${L}.elements.at(-1)`);
        ok((await doc(`${L}.elements.length`)) === n0 + 1 && last.phType === ty && last.placeholder, `${label} → ${last.phType}`);
        if (/Vertical/.test(label)) ok(last.text.dir === 'vert', `${label} is vertical`);
      }
      ok(await E('[...document.querySelectorAll("#canvas-slide-host .el-ph")].length') >= 12, 'all on the layout');
      // the tree's right-click menu: Duplicate, then Delete Unused Layouts (keeps preserved and used ones)
      const r = await box(`#slides-list .ms-layout[data-ml="${lid}"]`);
      await mouse('mouseMoved', r.x, r.y);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'right', buttons: 2, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'right', buttons: 0, clickCount: 1 });
      await sleep(300);
      const n1 = await doc('d.masters[0].layouts.length');
      await menuPick('Duplicate');
      ok((await doc('d.masters[0].layouts.length')) === n1 + 1 && /Photo Layout 2/.test(await doc('d.masters[0].layouts.map((l) => l.name).join()')), 'duplicated');
      await E(`document.querySelector('#slides-list .ms-row.current').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: ${r.x}, clientY: ${r.y} })); 1`);
      await sleep(300);
      await menuPick('Delete Unused Layouts');
      const left = await doc('d.masters[0].layouts.map((l) => l.name || l.id)');
      ok(left.includes('Photo Layout') && left.includes('title-content') && !left.includes('Photo Layout 2') && !left.includes('quote'), `unused gone, preserved / used kept: ${left}`);
      // Master Theme (first master = the document theme)
      await clickSel('#slides-list .ms-master');
      await clickSel('#master-bar [data-ms-cmd="masterTheme"]');
      await sleep(250);
      await menuPick('Ocean');
      ok(await doc('d.theme.id === "ocean"'), 'theme of the first master');
      // Format Background opens the background dialog for the master
      await clickSel('#master-bar [data-ms-cmd="masterBackground"]');
      await p.waitFor('!!document.querySelector("#background-overlay.visible")', 3000);
      await closeDialogs();
      await clickSel('#master-bar [data-ms-cmd="masterClose"]');
      await sleep(200);
      noErrors();
    });

    await test('hf', 'Header & Footer › Apply to All: footer text and slide numbers from the layouts\' footer placeholders', async () => {
      await menubar('insert', 'Text', 'Header & Footer…');
      await p.waitFor('!!document.querySelector("#headerfooter-overlay.visible")', 3000);
      await E(`(() => { const labels = [...document.querySelectorAll('#headerfooter-overlay label.dlg-check')]; const f = (t) => labels.find((l) => l.textContent.trim() === t).querySelector('input'); f('Slide number').click(); f('Footer').click(); return 1; })()`);
      await sleep(150);
      await clickSel('#headerfooter-overlay input[data-hf="footerText"]');
      await p.type('Company Confidential');
      await E(`[...document.querySelectorAll('#headerfooter-overlay .dialog-footer button')].find((b) => /Apply to All/.test(b.textContent)).click()`);
      await sleep(300);
      const f = await doc('d.slides.map((s) => [s.elements.find((e) => e.phType === "ftr")?.text.paragraphs[0].runs[0].text, s.elements.find((e) => e.phType === "sldNum") ? 1 : 0])');
      ok(f.filter((x) => x[0] === 'Company Confidential' && x[1]).length >= 4, `footers ${JSON.stringify(f)}`);
      await E('__msm.store.goto(__msm.store.doc.slides[2].id)');
      await sleep(200);
      ok(/Company Confidential/.test(await E('document.querySelector("#canvas-slide-host").textContent')), 'footer on the slide');
      ok(await E('[...document.querySelectorAll("#canvas-slide-host .el-ph")].some((e) => e.textContent.trim() === "3")'), 'slide number 3');
      noErrors();
    });

    await test('notes', 'Notes Master: body font, a moved slide image, the header — the print preview follows', async () => {
      await menubar('view', 'Notes Master');
      await p.waitFor('!document.getElementById("pm-view").hidden && !!document.querySelector(".pm-page[data-kind=notes]")', 4000);
      ok(await E('document.querySelectorAll(".pm-ph").length') === 6, 'six placeholders');
      const nf = await E(`(() => { const i = [...document.querySelectorAll('.pm-side .num-field input')][0]; i.value = '20'; i.dispatchEvent(new Event('change')); return 1; })()`);
      ok(nf);
      await sleep(200);
      ok(await doc('d.notesMaster.textStyle.size === 20'), 'notes text 20 pt');
      // move the slide image down with the mouse
      const img0 = await doc('d.notesMaster.elements.find((e) => e.phType === "sldImg")');
      const r = await box('.pm-ph-slideImage');
      await drag(r.x, r.y, r.x, r.y + 40);
      const img1 = await doc('d.notesMaster.elements.find((e) => e.phType === "sldImg")');
      ok(img1.y > img0.y + 10, `slide image moved ${img0.y} → ${img1.y}`);
      // header text on notes pages
      await E(`__msm.store.change('hf', (d) => { d.headerFooter.notes.header = true; d.headerFooter.notes.headerText = 'Team Notes'; }); 1`);
      await sleep(150);
      ok(/Team Notes/.test(await E('document.querySelector(".pm-ph-header").textContent')), 'header shown in the master');
      await E(`__msm.store.change('n', (d) => { d.slides[0].notes = 'Speaker notes here'; }); 1`);
      await clickSel('.pm-buttons [data-pm="close"]');
      await p.waitFor('document.getElementById("pm-view").hidden', 3000);
      await E('__msm.run("print")');
      await p.waitFor(`!!document.querySelector('#print-overlay .pr-sheetwrap > .pp-page')`, 8000);
      await sleep(400);
      await E(`(() => { const s = document.querySelector('#print-overlay select[data-k="what"]'); s.value = 'notes'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(400);
      const pg = await E(`(() => { const pg = document.querySelector('#print-overlay .pr-sheetwrap > .pp-page'); const n = pg.querySelector('.pp-notes'); const h = pg.querySelector('.pp-pm-header'); return { notes: n?.getAttribute('style') || '', text: n?.textContent, header: h?.textContent || '' }; })()`);
      ok(/font-size:\s*20pt/.test(pg.notes), `notes font from the notes master: ${pg.notes}`);
      ok(pg.header === 'Team Notes', `header on the page: ${pg.header}`);
      await E(`(() => { const s = document.querySelector('#print-overlay select[data-k="what"]'); s.value = 'h6'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(400);
      ok(await E(`!!document.querySelector('#print-overlay .pr-sheetwrap > .pp-page .pp-pm-number')`), 'handout pages: the page number from the handout master');
      await E(`document.querySelector('#print-overlay .dialog-close-btn').click(); 1`);
      await sleep(200);
      noErrors();
    });

    await test('notes', 'Handout Master: slides per page and orientation', async () => {
      await menubar('view', 'Handout Master');
      await p.waitFor('!!document.querySelector(".pm-page[data-kind=handout]")', 4000);
      await E(`(() => { const s = document.querySelector('.pm-side select'); s.value = '4'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(200);
      ok(await doc('d.handoutMaster.perPage === 4') && (await E('document.querySelectorAll(".pm-cell").length')) === 4, 'four slide frames');
      await E(`[...document.querySelectorAll('.pm-side .seg button')].find((b) => b.textContent.trim() === 'Landscape').click(); 1`);
      await sleep(200);
      ok(await doc('d.handoutMaster.size.w > d.handoutMaster.size.h'), 'landscape');
      await clickSel('.pm-buttons [data-pm="close"]');
      await sleep(200);
      noErrors();
    });

    await test('save', 'the masters, layouts, notes / handout masters survive a save / reopen of the bundle', async () => {
      const r = await E(`(async () => {
        const B = await import('/js/io/document.js');
        const d = __msm.store.doc;
        const back = B.bundleToDoc(B.docToBundle(d, __msm.store.media)).doc;
        return { same: JSON.stringify(back.masters) === JSON.stringify(d.masters), notes: JSON.stringify(back.notesMaster) === JSON.stringify(d.notesMaster), hand: back.handoutMaster.perPage, slides: back.slides.map((s) => s.master + '/' + s.layout).join() === d.slides.map((s) => s.master + '/' + s.layout).join() };
      })()`);
      ok(r.same && r.notes && r.hand === 4 && r.slides, `round trip ${JSON.stringify(r)}`);
      noErrors();
    });
  } finally {
    p?.close();
    b.close();
  }
}
