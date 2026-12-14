// E2E for the 'start' package: start screen card board (move / resize markers, absolute
// layout that ignores window size, reset), the moving background card (30 scenes, motion,
// another background, automatic change, speed and transparency), Settings › Start Screen,
// template / sample counts per category, panel titles, the mouse position on the rulers and
// the task pane showing whatever is selected. Driven with real mouse events over CDP.
import { launch, page, sleep } from './cdp.mjs';
import { AUDIT_JS } from './paneAudit.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, recent: [
      { path: 'C:/Decks/Plan.myspeech', name: 'Plan.myspeech', time: 1 }, { path: 'C:/Decks/Old.pptx', name: 'Old.pptx', time: 2 }, { path: 'D:/x/Notes.myspeech', name: 'Notes.myspeech', time: 3 } ] })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra });
    const drag = async (x0, y0, x1, y1, steps = 12) => {
      await mouse('mouseMoved', x0, y0);
      await mouse('mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(16); }
      await mouse('mouseReleased', x1, y1, 0);
      await sleep(250);
    };
    const center = async (sel) => E(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const cells = () => E('Object.fromEntries([...document.querySelectorAll(".sp-board > .sp-card")].map((c) => [c.dataset.card, { x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight }]))');
    const noOverlap = (cs) => { const l = Object.entries(cs); for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) { const [a, A] = l[i], [bb, B] = l[j]; if (A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h) return `${a} overlaps ${bb}`; } return ''; };

    await test('setup', 'the page starts with the start screen', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await p.waitFor('document.querySelectorAll(".sp-board > .sp-card").length === 7', 10000);
      await sleep(400);
      noErrors();
    });

    await test('start', 'with the start screen on, the window opens on it — the editor never shows first', async () => {
      // watch every frame from the very first one of a fresh load
      const { identifier } = await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__bootLog = []; (function f() {
        const m = document.getElementById('main-area'), s = document.getElementById('start-page');
        if (m && s) window.__bootLog.push({ editor: m.getBoundingClientRect().height > 0, start: s.getBoundingClientRect().height > 0 });
        if (!document.body || document.body.dataset.ready !== '1') requestAnimationFrame(f);
      })();` });
      try {
        await p.goto(url);
        await p.waitFor('document.body.dataset.ready === "1"', 20000);
        await p.waitFor('document.querySelectorAll(".sp-board > .sp-card").length === 7', 10000);
        const log = await E('window.__bootLog');
        ok(log.length > 0, 'no frames seen');
        const shown = log.findIndex((x) => x.editor);
        ok(shown < 0, `the editor showed in frame ${shown} of ${log.length}`);
        ok(log.every((x) => x.start), `the start screen area is there from the first frame: ${log.map((x) => +x.start).join('')}`);
        ok(!(await E('document.documentElement.classList.contains("boot-home")')), 'boot class removed');
      } finally { await p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
      await p.eval('Storage.prototype.setItem = () => {}; 1');
      noErrors();
    });

    await test('start', 'every card has a move marker and a resize marker — except the program card, which is fixed', async () => {
      const r = await E(`[...document.querySelectorAll('.sp-board > .sp-card')].map((c) => ({ id: c.dataset.card, move: !!c.querySelector('[data-card-move]'), grip: !!c.querySelector('.sp-resize[data-card-resize]'), pos: getComputedStyle(c).position }))`);
      ok(r.length === 7, `cards ${r.length}`);
      for (const c of r) ok((c.id === 'hero' ? !c.move && !c.grip : c.move && c.grip) && c.pos === 'absolute', `card ${c.id}: ${JSON.stringify(c)}`);
      ok(r.map((c) => c.id).join() === 'hero,start,recent,features,templates,samples,background', r.map((c) => c.id).join());   // 'what you can do' above the templates
      // the program card is fixed but looks like the others: one border for every card
      const borders = await E(`[...new Set([...document.querySelectorAll('.sp-card')].map((c) => { const s = getComputedStyle(c); return \`\${s.borderTopWidth} \${s.borderTopStyle} \${s.borderTopColor}\`; }))]`);
      ok(borders.length === 1, `one card border: ${JSON.stringify(borders)}`);
      ok(await E('!!document.querySelector(\'.sp-top [data-act="start-settings"]\') && !!document.querySelector(\'.sp-top [data-act="reset-layout"]\')'), 'top tools');
      ok(!(await E('!!document.querySelector(".sp-board .theme-card, .sp-card-theme, .sp-card-themes")')), 'no theme card on the start screen');
    });

    await test('start', 'default layout: program card full width, Get started 2/3 + Recent 1/3 on one row, counts at the right', async () => {
      const c = await cells();
      ok(c.hero.y === 0 && c.hero.w >= 900, `hero ${JSON.stringify(c.hero)}`);
      ok(c.start.y === c.recent.y && c.start.y > c.hero.y, 'start and recent on one row');
      ok(Math.abs(c.start.w / (c.start.w + c.recent.w) - 2 / 3) < 0.03, `2/3 ${c.start.w} ${c.recent.w}`);
      for (const id of ['templates', 'samples', 'features', 'background']) ok(c[id].w === c.hero.w, `${id} full width`);
      const counts = await E(`[...document.querySelectorAll('.sp-board > .sp-card .sp-card-head .cnt')].map((x) => x.textContent)`);
      ok(counts.length === 6 && counts.every((x) => /^\d+$/.test(x)), `counts ${counts}`);
      ok(noOverlap(c) === '', noOverlap(c));
    });

    await test('start', 'recent files are grouped under subheadings (not tabs) and can be removed one by one', async () => {
      const subs = await E(`[...document.querySelectorAll('.sp-card-recent .sp-sub')].map((x) => x.textContent)`);
      ok(subs.length === 2 && /MySpeechMaster/.test(subs[0]) && /2$/.test(subs[0]) && /PPTX/.test(subs[1]), `subs ${subs}`);
      ok(!(await E('!!document.querySelector(".sp-card-recent [role=tab], .sp-card-recent .panel-tab")')), 'no tabs');
      await E(`document.querySelector('.sp-card-recent .sp-recent-item .ri-x').click()`);
      await sleep(150);
      ok(await E('__msm.settings.get("recent").length') === 2, 'removed');
      ok(await E('document.querySelector(".sp-card-recent .sp-card-head .cnt").textContent') === '2', 'count follows');
      noErrors();
    });

    await test('start', 'templates and samples: every category shows the same number', async () => {
      for (const card of ['templates', 'samples']) {
        const g = await E(`[...document.querySelectorAll('.sp-card-${card} .sp-group')].map((x) => [x.dataset.cat, x.querySelectorAll('.sp-thumb').length, +x.querySelector('.sp-sub .cnt').textContent])`);
        ok(g.length === 8, `${card} groups ${g.length}`);
        const n = new Set(g.map((x) => x[1]));
        ok(n.size === 1 && [...n][0] >= 5, `${card} per category ${JSON.stringify(g)}`);
        ok(g.every((x) => x[1] === x[2]), 'subheading counts');
        const chips = await E(`[...document.querySelectorAll('.sp-card-${card} .sp-filter button[data-cat]')].map((b) => +b.querySelector('.n').textContent)`);
        ok(chips[0] === g.length * g[0][1] && chips.slice(1).every((x) => x === g[0][1]), `chips ${chips}`);
      }
      // a category chip shows just that group
      await E(`document.querySelector('.sp-card-templates .sp-filter button[data-cat="poster"]').click()`);
      await sleep(200);
      ok(await E(`document.querySelectorAll('.sp-card-templates .sp-group').length`) === 1, 'filtered');
      await E(`document.querySelector('.sp-card-templates .sp-filter button[data-cat="all"]').click()`);
      await sleep(200);
      // the data agrees
      const data = await E(`Promise.all([import('/js/content/templates.js'), import('/js/content/sampleFiles.js').then((m) => m.sampleList())]).then(([a, smp]) => a.TEMPLATE_CATS.map((c) => [a.TEMPLATES.filter((x) => x.cat === c.id).length, smp.filter((x) => x.cat === c.id).length]))`);   // samples: samples/index.json
      ok(new Set(data.map((x) => x[0])).size === 1 && new Set(data.map((x) => x[1])).size === 1, `data ${JSON.stringify(data)}`);
      noErrors();
    });

    await test('start', 'the move marker moves a card (real mouse drag); others make room; it is saved', async () => {
      const before = await cells();
      const m = await center('.sp-card-recent [data-card-move]');
      // drag Recent onto the left of the Get started row: it goes there, Get started moves down
      await drag(m.x, m.y, m.x - before.recent.x + 40, m.y + 4);
      const after = await cells();
      ok(Math.abs(after.recent.x - 40) <= 8 && Math.abs(after.recent.y - before.recent.y) <= 8, `recent ${JSON.stringify(after.recent)}`);
      ok(after.start.y > before.start.y, 'start pushed down');
      ok(noOverlap(after) === '', noOverlap(after));
      const saved = await E('__msm.settings.get("startLayout")');
      ok(saved.version >= 2 && saved.cards.recent.y === after.recent.y && saved.cards.recent.x === after.recent.x, `saved ${JSON.stringify(saved.cards.recent)} shown ${JSON.stringify(after.recent)}`);
      // the board is rebuilt from the saved layout (language change, coming back home): same place
      await E(`import('/js/editor/startPage.js').then((m) => m.renderStartPage())`);
      await sleep(300);
      const again = await cells();
      ok(again.recent.x === after.recent.x && again.recent.y === after.recent.y, 'kept after a rebuild');
      noErrors();
    });

    await test('start', 'the resize marker resizes a card (real mouse drag) and a double click fits it to its content', async () => {
      const before = await cells();
      const g = await center('.sp-card-recent .sp-resize');
      await drag(g.x, g.y, g.x - 120, g.y + 90);
      const after = await cells();
      ok(Math.abs(after.recent.w - (before.recent.w - 120)) <= 8 && Math.abs(after.recent.h - (before.recent.h + 90)) <= 8, `recent ${JSON.stringify(before.recent)} → ${JSON.stringify(after.recent)}`);
      ok(noOverlap(after) === '', noOverlap(after));
      ok(await E('__msm.settings.get("startLayout").cards.recent.w') === after.recent.w, 'saved');
      const g2 = await center('.sp-card-recent .sp-resize');
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g2.x, y: g2.y, button: 'left', buttons: 1, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g2.x, y: g2.y, button: 'left', clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g2.x, y: g2.y, button: 'left', buttons: 1, clickCount: 2 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g2.x, y: g2.y, button: 'left', clickCount: 2 });
      await sleep(300);
      const fit = await cells();
      ok(fit.recent.h < after.recent.h, `fit ${after.recent.h} → ${fit.recent.h}`);
      noErrors();
    });

    await test('start', 'window size changes never move, reflow or rescale the cards', async () => {
      const before = await cells();
      // headless windows ignore Browser.setWindowBounds: resize the page's viewport instead
      await p.unpinViewport();   // cdp.mjs pins the viewport; this case resizes the real window
      for (const [w, h] of [[1000, 700], [1800, 1000], [1500, 950]]) {
        await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const now = await cells();
        ok(JSON.stringify(now) === JSON.stringify(before), `at ${w}×${h}: ${JSON.stringify(now)} vs ${JSON.stringify(before)}`);
      }
      // smaller window → the board scrolls
      await p.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      ok(await E('(() => { const s = document.querySelector(".start-scroll"); return s.scrollWidth > s.clientWidth; })()'), 'horizontal scroll at 1000 px');
      await p.send('Emulation.clearDeviceMetricsOverride');
      await sleep(400);
      await p.pinViewport();
      noErrors();
    });

    await test('start', 'Reset Layout puts every card back', async () => {
      await E(`document.querySelector('.sp-top [data-act="reset-layout"]').click()`);
      await sleep(400);
      const c = await cells();
      ok(c.start.y === c.recent.y && c.templates.y > c.features.y && c.samples.y > c.templates.y && c.hero.y === 0, JSON.stringify(c));   // "what you can do" above the templates
      ok(noOverlap(c) === '', noOverlap(c));
    });

    await test('start', 'at the default layout every card shows all of its content (no scroll bar, templates and samples included)', async () => {
      const over = await E(`[...document.querySelectorAll('#start-page .sp-card')].map((el) => { const b = el.querySelector(':scope > .sp-card-body'); return b && b.scrollHeight > b.clientHeight + 1 ? el.dataset.card + ' ' + b.scrollHeight + '>' + b.clientHeight : ''; }).filter(Boolean)`);
      ok(!over.length, `cards that scroll: ${over.join(', ')}`);
      const counts = await E(`['templates', 'samples'].map((id) => document.querySelectorAll('#start-page .sp-card[data-card="' + id + '"] .sp-thumb').length)`);
      ok(counts.every((n) => n >= 40), `thumbs ${counts}`);
    });

    await test('background', '30 animated scenes in full rows: clicking a tile switches the scene and it draws', async () => {
      const tiles = await E(`[...document.querySelectorAll('.sp-card-background .bg-tile')].map((b) => b.dataset.kind)`);
      ok(tiles.length === 30, `tiles ${tiles.length}`);
      ok(['stage', 'deck', 'charts', 'spotlight'].every((k) => tiles.includes(k)), 'presentation scenes');
      ok(await E(`[...document.querySelectorAll('.sp-card-background .bg-tile svg')].length`) === tiles.length, 'icons');
      // every row of the scene grid is full (same number of tiles on each row)
      const rows = await E(`(() => { const m = {}; for (const b of document.querySelectorAll('.sp-card-background .bg-tile')) { const y = Math.round(b.getBoundingClientRect().top); m[y] = (m[y] || 0) + 1; } return Object.values(m); })()`);
      ok(rows.length > 1 && rows.every((n) => n === rows[0]), `rows not full: ${rows.join(', ')}`);
      for (const k of ['deck', 'charts', 'spotlight', 'aurora', 'coderain', 'fireworks', 'sunburst', 'clouds', 'lowpoly', 'bokeh', 'equalizer', 'stage']) {
        const c = await center(`.sp-card-background .bg-tile[data-kind="${k}"]`);
        await p.send('Runtime.evaluate', { expression: `document.querySelector('.sp-card-background .bg-tile[data-kind="${k}"]').scrollIntoView({ block: 'center' })` });
        const c2 = await center(`.sp-card-background .bg-tile[data-kind="${k}"]`);
        void c;
        await p.click(c2.x, c2.y);
        await sleep(200);
        ok(await E('__msm.settings.get("startBgKind")') === k, `kind ${k}`);
        ok(await E(`document.querySelector('.sp-card-background .bg-tile.on').dataset.kind`) === k, 'tile on');
        const f0 = await E(`import('/js/editor/startPage.js').then((m) => m.startBackground().frames)`);
        await sleep(300);
        const f1 = await E(`import('/js/editor/startPage.js').then((m) => m.startBackground().frames)`);
        ok(f1 > f0, `${k} animates (${f0} → ${f1})`);
      }
      // the canvas really has pixels that differ from the plain background
      const varied = await E(`(() => { const c = document.querySelector('#start-page .start-bg'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const s = new Set(); for (let i = 0; i < d.length; i += 4 * 997) s.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return s.size; })()`);
      ok(varied > 5, `colours ${varied}`);
      noErrors();
    });

    await test('background', 'motion still / off, another background, speed, background and card transparency, defaults', async () => {
      const click = async (sel) => { await E(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`); const c = await center(sel); await p.click(c.x, c.y); await sleep(200); };
      await click('.sp-card-background [data-start-bg-motion="still"]');
      ok(await E('__msm.settings.get("startBgMotion")') === 'still', 'still');
      const f0 = await E(`import('/js/editor/startPage.js').then((m) => m.startBackground().frames)`);
      await sleep(300);
      ok(await E(`import('/js/editor/startPage.js').then((m) => m.startBackground().frames)`) === f0, 'still does not animate');
      await click('.sp-card-background [data-start-bg-motion="off"]');
      ok(await E('document.querySelector(\'.sp-card-background input[data-key="startBgSpeed"]\').disabled'), 'speed disabled when off');
      await click('.sp-card-background [data-start-bg-motion="animated"]');
      const k0 = await E('__msm.settings.get("startBgKind")');
      await click('.sp-card-background [data-act="bg-random"]');
      ok(await E('__msm.settings.get("startBgKind")') !== k0, 'another background');
      const setRange = (key, v) => E(`(() => { const i = document.querySelector('.sp-card-background input[data-key="${key}"]'); i.value = ${v}; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await setRange('startBgSpeed', 250);
      ok(await E('__msm.settings.get("startBgSpeed")') === 250, 'speed');
      await setRange('startBgTransparency', 50);
      ok(await E('__msm.settings.get("startBgTransparency")') === 50, 'bg transparency');
      await setRange('startCardTransparency', 60);
      ok(await E('getComputedStyle(document.getElementById("start-page")).getPropertyValue("--sp-card-alpha").trim()') === '40%', 'card alpha');
      await click('.sp-card-background [data-act="bg-reset"]');
      ok(await E('__msm.settings.get("startBgSpeed")') === 100 && await E('__msm.settings.get("startCardTransparency")') === 15 && await E('__msm.settings.get("startBgKind")') === 'stage', 'defaults');
      noErrors();
    });

    await test('background', 'automatic change picks another scene after the chosen time', async () => {
      await E(`document.querySelector('.sp-card-background [data-start-bg-shuffle="30"]').click()`);
      ok(await E('__msm.settings.get("startBgShuffle")') === 30, 'shuffle 30 s');
      const k0 = await E('__msm.settings.get("startBgKind")');
      await E('(() => { const real = Date.now; window.__realNow = real; Date.now = () => real() + 31000; return 1; })()');
      await sleep(1400);
      await E('(() => { Date.now = window.__realNow; return 1; })()');
      ok(await E('__msm.settings.get("startBgKind")') !== k0, 'changed');
      await E(`document.querySelector('.sp-card-background [data-start-bg-shuffle="0"]').click()`);
      noErrors();
    });

    await test('background', 'Settings › Start Screen has the same controls', async () => {
      await E(`document.querySelector('.sp-top [data-act="start-settings"]').click()`);
      await p.waitFor('!!document.querySelector("#settings-overlay .bg-tile")', 5000);
      ok(await E('[...document.querySelectorAll("#settings-overlay .dlg-tab")].some((b) => b.classList.contains("active") && /Start Screen/.test(b.textContent))'), 'start tab active');
      ok(await E('document.querySelectorAll("#settings-overlay .bg-tile").length') === 30, 'tiles');
      await E('document.querySelector(\'#settings-overlay .bg-tile[data-kind="snow"]\').click()');
      await sleep(200);
      ok(await E('__msm.settings.get("startBgKind")') === 'snow', 'settings changes the scene');
      ok(await E('document.querySelector(\'#settings-overlay .bg-tile.on\').dataset.kind') === 'snow', 'settings tiles follow');
      ok(await E('document.querySelector(\'.sp-card-background .bg-tile.on\').dataset.kind') === 'snow', 'start card follows');
      await E('document.querySelector("#settings-overlay .dialog-close-btn").click()');
      await sleep(200);
      noErrors();
    });

    await test('panels', 'left and right panels have umbrella titles and icons (also the collapsed rails and toggles)', async () => {
      await E('__msm.run("new")');
      await sleep(700);
      const r = await E(`({ l: document.querySelector('#left-panel .panel-title').textContent, r: document.querySelector('#right-panel .panel-title').textContent,
        lr: document.querySelector('#left-panel .panel-rail-title').textContent, rr: document.querySelector('#right-panel .panel-rail-title').textContent,
        li: !!document.querySelector('#left-panel .panel-header .panel-icon svg'), ri: !!document.querySelector('#right-panel .panel-header .panel-icon svg'),
        tl: document.getElementById('btn-panel-left').title, tr: document.getElementById('btn-panel-right').title })`);
      // both panels' narrow bars are activity bars: their sections / tabs (the umbrella titles stay in the headers)
      ok(r.l === 'Navigator' && r.lr === 'Slides & Outline' && r.r === 'Task Pane' && r.rr === 'Document', JSON.stringify(r));   // the bars list the sections / tabs
      ok(r.li && r.ri && /Navigator/.test(r.tl) && /Task Pane/.test(r.tr), JSON.stringify(r));
      for (const tab of ['animate', 'slide', 'document', 'format']) { await E(`__msm.ui.showInspector("${tab}")`); await sleep(100); ok(await E(`document.querySelector('#right-panel .panel-title').textContent`) === 'Task Pane', `title on ${tab}`); }
      noErrors();
    });

    await test('rulers', 'the mouse position shows on both rulers, in slide units, also while dragging', async () => {
      await E('__msm.canvas.setZoom(0.5); 1');
      await sleep(300);
      const pt = await E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return { x: r.left + 200 * z, y: r.top + 100 * z }; })()`);
      await mouse('mouseMoved', pt.x, pt.y);
      await sleep(80);
      let r = await E(`({ h: document.getElementById('ruler-h').classList.contains('has-mouse'), v: document.getElementById('ruler-v').classList.contains('has-mouse'), hx: +document.getElementById('ruler-h').dataset.mouse, vy: +document.getElementById('ruler-v').dataset.mouse,
        lx: document.querySelector('#ruler-h .ruler-mouse').getBoundingClientRect().left, ty: document.querySelector('#ruler-v .ruler-mouse').getBoundingClientRect().top })`);
      ok(await E(`getComputedStyle(document.querySelector('#ruler-h .ruler-mouse')).backgroundColor`) === 'rgb(232, 17, 35)' && await E(`getComputedStyle(document.querySelector('#ruler-v .ruler-mouse')).backgroundColor`) === 'rgb(232, 17, 35)', 'the mouse-position lines are red (user rule)');
      ok(r.h && r.v, `shown ${JSON.stringify(r)}`);
      ok(Math.abs(r.hx - 200) < 2 && Math.abs(r.vy - 100) < 2, `units ${r.hx},${r.vy}`);
      ok(Math.abs(r.lx - pt.x) < 1.5 && Math.abs(r.ty - pt.y) < 1.5, `line at the pointer ${r.lx},${r.ty} vs ${pt.x},${pt.y}`);
      // drag a new shape: the line follows during the drag
      await E('__msm.ops.insertShape("rect", { x: 100, y: 100, w: 200, h: 120 }); 1');
      await sleep(200);
      const s = await E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return { x: r.left + 200 * z, y: r.top + 160 * z, z }; })()`);
      await mouse('mouseMoved', s.x, s.y);
      await mouse('mousePressed', s.x, s.y, 1);
      for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', s.x + i * 20, s.y + i * 10, 1); await sleep(16); }
      r = await E(`({ hx: +document.getElementById('ruler-h').dataset.mouse, vy: +document.getElementById('ruler-v').dataset.mouse, on: document.getElementById('ruler-h').classList.contains('has-mouse') })`);
      ok(r.on && Math.abs(r.hx - (200 + 120 / s.z)) < 2 && Math.abs(r.vy - (160 + 60 / s.z)) < 2, `during drag ${JSON.stringify(r)}`);
      await mouse('mouseReleased', s.x + 120, s.y + 60, 0);
      // leaving the slide area hides it
      await mouse('mouseMoved', 5, 300);
      await sleep(60);
      ok(!(await E(`document.getElementById('ruler-h').classList.contains('has-mouse')`)), 'hidden outside');
      await E('__msm.canvas.fit(); 1');
      noErrors();
    });

    // ── task pane: selecting anything shows its properties, editable ──
    const addAll = async () => E(`(async () => {
      const M = __msm; const { makeElement } = await import('/js/core/model.js');
      M.store.change('reset', (d) => { const s = d.slides[M.store.slideIndex]; s.elements = []; s.animations = []; });
      const ids = {};
      ids.shape = M.ops.insertShape('ellipse', { x: 40, y: 40, w: 160, h: 120 }).id;
      ids.text = M.ops.insertText('Hello'); ids.text = ids.text.id; M.ops.updateEl(ids.text, 'pos', (x) => { x.x = 240; x.y = 40; });
      ids.line = M.ops.insertLine('arrow', { x: 480, y: 80, w: 200, h: 0 }).id;
      ids.table = M.ops.insertTable(2, 2).id; M.ops.updateEl(ids.table, 'pos', (x) => { x.x = 40; x.y = 220; });
      ids.chart = M.ops.insertChart({ kind: 'column', categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }], legend: 'bottom' }).id; M.ops.updateEl(ids.chart, 'pos', (x) => { x.x = 480; x.y = 200; x.w = 300; x.h = 200; });
      ids.icon = M.ops.insertIcon('star').id; M.ops.updateEl(ids.icon, 'pos', (x) => { x.x = 820; x.y = 40; });
      const img = makeElement('image', { x: 820, y: 220, w: 160, h: 120, name: 'Pic' }); M.ops.insertElement(img); ids.image = img.id;
      const med = makeElement('media', { x: 1000, y: 40, w: 160, h: 90, kind: 'video', name: 'Clip' }); M.ops.insertElement(med); ids.media = med.id;
      const g1 = makeElement('shape', { x: 40, y: 480, w: 80, h: 80 }), g2 = makeElement('shape', { x: 140, y: 480, w: 80, h: 80 });
      M.ops.insertElement(g1); M.ops.insertElement(g2); M.store.select([g1.id, g2.id]); M.ops.group(); ids.group = M.store.selection[0];
      for (const ty of ['camera', 'model3d']) { try { const e = makeElement(ty, { x: 300 + (ty === 'camera' ? 0 : 200), y: 480, w: 160, h: 120, name: ty }); M.ops.insertElement(e); ids[ty] = e.id; } catch { /* not in this build */ } }
      M.store.select([]);
      return ids;
    })()`);
    let ids = {};
    await test('inspector', 'selecting any kind of object opens the task pane on Format with its own sections', async () => {
      ids = await addAll();
      await sleep(400);
      const expect = { shape: ['Fill', 'Line', 'Text'], text: ['Text'], line: ['Line'], table: ['Table'], chart: ['Chart'], icon: ['Color'], image: ['Line'], media: [], group: [] };
      for (const [kind, id] of Object.entries(ids)) {
        // collapse the pane and go to another tab first: the selection must bring both back
        await E('__msm.ui.showInspector("document"); __msm.ui.togglePanel("right", false); 1');
        await sleep(80);
        await E(`__msm.store.select(['${id}']); 1`);
        await sleep(250);
        const r = await E(`({ open: __msm.ui.panelOpen('right'), tab: document.querySelector('#right-tabs .panel-tab.active')?.dataset.tab, secs: [...document.querySelectorAll('#inspector .insp-sec h4')].map((x) => x.textContent) })`);
        ok(r.open && r.tab === 'format', `${kind}: ${JSON.stringify(r)}`);
        for (const s of ['Arrange', 'Object', ...(expect[kind] || [])]) ok(r.secs.some((x) => x.toLowerCase().includes(s.toLowerCase())), `${kind} lacks ${s}: ${r.secs}`);
        if (kind === 'camera' || kind === 'model3d') ok(r.secs.length >= 4, `${kind} sections ${r.secs}`);
      }
      noErrors();
    });

    const setNum = (label, v) => E(`(() => { const sec = [...document.querySelectorAll('#inspector .insp-sec')].find((x) => /Arrange/.test(x.querySelector('h4').textContent)); const f = [...sec.querySelectorAll('.num-field')].find((n) => n.querySelector('.nf-lbl')?.textContent === '${label}'); const i = f.querySelector('input'); i.value = '${v}'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await test('inspector', 'a property changed in the pane applies at once and is undoable (every kind)', async () => {
      for (const [kind, id] of Object.entries(ids)) {
        await E(`__msm.store.select(['${id}']); 1`);
        await sleep(200);
        const x0 = await E(`__msm.store.selected()[0].x`);
        await setNum('X', 333);
        await sleep(120);
        ok(await E(`__msm.store.selected()[0].x`) === 333, `${kind} x`);
        await E('__msm.run("undo"); 1');
        await sleep(120);
        ok(Math.abs((await E(`(() => { const f = __msm.store.slide.elements.find((e) => e.id === '${id}'); return f.x; })()`)) - x0) < 0.01, `${kind} undo`);
      }
      noErrors();
    });

    await test('inspector', 'flip / lock check boxes, type options, and a click on the slide selects with the real mouse', async () => {
      // real click on the shape in the canvas
      await E(`__msm.store.select([]); 1`);
      await sleep(150);
      const pt = await E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return { x: r.left + 120 * z, y: r.top + 100 * z }; })()`);
      await p.click(pt.x, pt.y);
      await sleep(300);
      ok(await E(`__msm.store.selection[0]`) === ids.shape, 'clicked shape is selected');
      const chk = (label) => E(`(() => { const l = [...document.querySelectorAll('#inspector label.dlg-check')].find((x) => x.textContent.trim().startsWith('${label}')); if (!l) throw new Error('no check box ${label}: ' + [...document.querySelectorAll('#inspector label.dlg-check')].map((x) => x.textContent.trim()).join(' | ')); l.querySelector('input').click(); return 1; })()`);
      await chk('Flip horizontal');
      await sleep(120);
      ok(await E('__msm.store.selected()[0].flipH') === true, 'flipH');
      await chk('Locked');
      await sleep(120);
      ok(await E('__msm.store.selected()[0].locked') === true, 'locked');
      await chk('Locked');
      // chart option
      await E(`__msm.store.select(['${ids.chart}']); 1`);
      await sleep(200);
      await E(`(() => { const l = [...document.querySelectorAll('#inspector label.dlg-check')].find((x) => /Stacked/i.test(x.textContent)); l.querySelector('input').click(); return 1; })()`);
      await sleep(120);
      ok(await E('__msm.store.selected()[0].chart.stacked') === true, 'chart stacked');
      // media option
      await E(`__msm.store.select(['${ids.media}']); 1`);
      await sleep(200);
      await E(`(() => { const l = [...document.querySelectorAll('#inspector label.dlg-check')].find((x) => /Loop/i.test(x.textContent)); l.querySelector('input').click(); return 1; })()`);
      await sleep(120);
      ok(await E('__msm.store.selected()[0].loop') === true, 'media loop');
      noErrors();
    });

    await test('inspector', 'several selected: a change applies to all of them', async () => {
      await E(`__msm.store.select(['${ids.shape}', '${ids.icon}', '${ids.text}']); 1`);
      await sleep(250);
      ok(/3 selected/.test(await E(`document.querySelector('#inspector .ip-multi')?.textContent || ''`)), 'multi hint');
      await setNum('Y', 222);
      await sleep(120);
      ok(await E(`__msm.store.selected().every((e) => e.y === 222)`), 'all moved');
      noErrors();
    });

    await test('inspector', 'nothing selected: the slide properties (layout, transition, background, hidden, notes) are editable', async () => {
      await E('__msm.store.select([]); __msm.ui.showInspector("format"); 1');
      await sleep(250);
      const secs = await E(`[...document.querySelectorAll('#inspector .insp-sec h4')].map((x) => x.textContent)`);
      ok(['Slide Properties', 'Background', 'Speaker notes'].every((s) => secs.some((x) => x.includes(s))), `secs ${secs}`);
      await E(`(() => { const s = document.querySelector('#inspector .insp-sec select'); s.value = 'blank'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      ok(await E('__msm.store.slide.layout') === 'blank', 'layout');
      await E(`(() => { const s = [...document.querySelectorAll('#inspector .insp-sec select')][1]; s.value = 'fade'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      ok(await E('__msm.store.slide.transition.effect') === 'fade', 'transition');
      await E(`(() => { const l = [...document.querySelectorAll('#inspector label.dlg-check')].find((x) => /Hide slide|Hidden slide/i.test(x.textContent)); l.querySelector('input').click(); return 1; })()`);
      await sleep(150);
      ok(await E('__msm.store.slide.hidden') === true, 'hidden');
      await E('__msm.run("undo"); 1');
      noErrors();
    });
    await test('alignment', 'Task Pane audit: every object kind and every tab, Korean and English, default and minimum width — no overflow, one label column, one control column, rows centred, 26 px controls', async () => {
      const kinds = await E(`(async () => {
        const M = __msm; const { makeElement } = await import('/js/core/model.js');
        const ids = { ...${JSON.stringify(ids)} };
        for (const [k, props] of [['audio', { kind: 'audio' }], ['zoom', {}], ['equation', { latex: 'x^2' }], ['freeform', { path: 'M0 0 L1000 1000' }]]) {
          try { const e = makeElement(k === 'audio' ? 'media' : k, { x: 600, y: 400, w: 160, h: 120, name: k, ...props }); M.ops.insertElement(e); ids[k] = e.id; } catch { /* type not in this build */ }
        }
        ids.multi = [ids.shape, ids.text].join(','); ids.none = '';
        return ids;
      })()`);
      const tabs = await E(`[...document.querySelectorAll('#right-tabs .panel-tab')].map((b) => b.dataset.tab)`);
      const problems = [];
      for (const lang of ['ko', 'en']) {
        await E(`__msm.ui.setLanguage('${lang}').then(() => 1)`);
        for (const w of [300, 260]) {
          await E(`__msm.settings.patch('panels', { right: true, rightW: ${w} }); __msm.ui.applyPanels(); 1`);
          for (const [kind, id] of Object.entries(kinds)) {
            for (const tab of tabs) {
              if (tab !== 'format' && kind !== 'shape' && kind !== 'none') continue;
              await E(`__msm.store.select(${JSON.stringify(id ? id.split(',') : [])}); __msm.ui.showInspector('${tab}'); 1`);
              await sleep(tab === 'ai' || tab === 'review' ? 500 : 180);
              const r = await E(AUDIT_JS);
              for (const x of r.problems) problems.push(`${lang} ${w}px ${kind} ${tab}: ${x}`);
            }
          }
        }
      }
      await E(`__msm.ui.setLanguage('en').then(() => 1)`);
      await E(`__msm.settings.patch('panels', { right: true, rightW: 300 }); __msm.ui.applyPanels(); 1`);
      ok(!problems.length, `${problems.length} layout problems:\n${problems.slice(0, 25).join('\n')}`);
      noErrors();
    });

    // ── menu bar and toolbar never clip; every menu stays reachable ──
    const BARS_JS = `(() => {
      const out = [];
      const minW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-app-w')) || 0;
      for (const id of ['menubar', 'toolbar']) {
        const bar = document.getElementById(id);
        const br = bar.getBoundingClientRect();
        const kids = [...bar.children].filter((c) => c.getClientRects().length && getComputedStyle(c).visibility !== 'hidden');
        const items = id === 'menubar' ? kids.flatMap((c) => (c.id === 'menubar-menus' ? [...c.children].filter((x) => x.getClientRects().length) : [c])) : kids;
        for (const c of items) {
          const r = c.getBoundingClientRect();
          if (r.width < 1) continue;
          if (r.right > Math.min(br.right, innerWidth) + 0.5 || r.left < br.left - 0.5) out.push(id + ' item clipped: ' + (c.id || c.className) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' bar ..' + Math.round(Math.min(br.right, innerWidth)));
        }
        const rs = items.map((c) => [c, c.getBoundingClientRect()]).filter(([, r]) => r.width >= 1).sort((a, b) => a[1].left - b[1].left);
        // (menus may wrap onto more rows: only items on the same row can overlap)
        for (let i = 1; i < rs.length; i++) for (let j = 0; j < i; j++) if (rs[i][1].left < rs[j][1].right - 0.5 && rs[i][1].top < rs[j][1].bottom - 0.5 && rs[j][1].top < rs[i][1].bottom - 0.5) out.push(id + ' overlap: ' + (rs[j][0].id || rs[j][0].className) + ' / ' + (rs[i][0].id || rs[i][0].className));
        if (id === 'toolbar' && bar.scrollWidth > bar.clientWidth + 1) out.push('toolbar content wider than the bar');
      }
      if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page wider than the window');
      const btns = [...document.querySelectorAll('#menubar-menus > .menubar-btn:not(#menubar-more)')];
      const more = document.getElementById('menubar-more');
      for (const b of btns) if (!b.getClientRects().length && !(b.classList.contains('mb-overflow') && more && !more.hidden && more.getClientRects().length)) out.push('menu unreachable: ' + b.id);
      return { out, minW, fit: document.getElementById('menubar-menus').dataset.fit };
    })()`;
    await test('menubar', 'menu bar and toolbar: nothing clipped or overlapping at the minimum, 1280, 1500 and 1920 px (Korean, English); every menu reachable', async () => {
      const problems = [];
      await p.unpinViewport();
      for (const lang of ['ko', 'en']) {
        await E(`__msm.ui.setLanguage('${lang}').then(() => __msm.ui.fitWindowMin())`);
        await sleep(300);
        const minW = Math.ceil(await E(`__msm.ui.fitWindowMin()`));
        for (const w of [minW, 1280, 1500, 1920].filter((x) => x >= minW)) {
          await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
          await sleep(350);
          const r = await E(BARS_JS);
          for (const x of r.out) problems.push(`${lang} ${w}px (${r.fit}): ${x}`);
        }
      }
      await p.send('Emulation.clearDeviceMetricsOverride');
      await p.pinViewport();
      await E(`__msm.ui.setLanguage('en').then(() => 1)`);
      ok(!problems.length, problems.slice(0, 20).join('\n'));
      noErrors();
    });
    await test('menubar', 'every menu label shows from 1100 px on one row; a narrower window wraps the menus onto more rows (labels kept, nothing clipped); Alt+letter opens a menu under Advanced', async () => {
      await p.unpinViewport();
      const MB = `({ rows: Number(document.getElementById('menubar-menus').dataset.rows), h: document.getElementById('menubar').offsetHeight, unlabeled: [...document.querySelectorAll('#menubar-menus > .menubar-btn:not(#menubar-more)')].filter((b) => !b.getClientRects().length || ![...b.children].some((c) => !c.classList.contains('mb-ico') && c.textContent.trim() && c.getClientRects().length)).map((b) => b.id), more: !document.getElementById('menubar-more')?.hidden })`;
      for (const lang of ['ko', 'en']) {
        await E(`__msm.ui.setLanguage('${lang}').then(() => 1)`);
        await p.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const wide = await E(MB);
        ok(wide.rows === 1 && !wide.unlabeled.length && !wide.more, `${lang} 1100 px: ${JSON.stringify(wide)}`);
      }
      await p.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const st = await E(MB);
      ok(st.rows >= 2 && st.h > 40 && !st.unlabeled.length && !st.more, `640 px wraps: ${JSON.stringify(st)}`);
      const r = (await E(BARS_JS)).out.filter((x) => /^menubar|menu unreachable/.test(x));
      ok(!r.length, r.join('\n'));
      // Alt+letter on a menu that lives under Advanced
      const id = 'review';
      const key = await E(`import('/js/editor/menubarFit.js').then((f) => [...f.menuMnemonics()].find(([, v]) => v === '${id}')[0])`);
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: key.toLowerCase(), code: `Key${key}`, modifiers: 1, windowsVirtualKeyCode: key.charCodeAt(0) });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: key.toLowerCase(), code: `Key${key}`, modifiers: 1, windowsVirtualKeyCode: key.charCodeAt(0) });
      await sleep(300);
      ok(await E('window.ContextMenu.isOpen() && document.querySelectorAll("#context-menu .ctx-label").length > 2'), `Alt+${key} opens ${id}`);
      await E('window.ContextMenu.hide(); 1');
      await p.send('Emulation.clearDeviceMetricsOverride');
      await p.pinViewport();
      await sleep(300);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
