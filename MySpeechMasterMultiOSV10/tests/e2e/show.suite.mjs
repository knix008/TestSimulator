// E2E for the 'show' package: effect galleries (real clicks, hover previews), Animation Pane
// (multi-select, timeline bar drags, reorder), Effect Options (Effect / Timing / Text tabs),
// Animation Painter, triggers, motion paths (drawn with the mouse, edit points, reverse, lock),
// every build and transition (CSS + WebGL) running without errors, Zoom objects, Action
// Settings / Action Buttons, Custom Shows, Set Up Show, Reading View, show-time tools
// (navigator, magnifier, help, pen / highlighter, keep ink), dynamic backgrounds, subtitles and
// Present Online / Remote over a BroadcastChannel (the web build's stand-in for the LAN).
import http from 'node:http';
import zlib from 'node:zlib';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__sh = {
  rect(sel, root = document) { const el = typeof sel === 'string' ? root.querySelector(sel) : sel; this.last = el; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  btn(text, root = document) { const b = [...root.querySelectorAll('button')].find((x) => x.textContent.trim() === text || x.title === text); return b ? this.rect(b) : null; },
  dlgBtn(text) { const b = [...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((x) => x.textContent.trim() === text); return b ? this.rect(b) : null; },
  slideNode(id) { return document.querySelector('#canvas-slide-host .el[data-id="' + id + '"]'); },
  showNode(id) { return document.querySelector('#inline-show .slide-layer .el[data-id="' + id + '"]'); },
  async mods() { return { a: await import('/js/editor/animPane.js'), d: await import('/js/editor/showDialogs.js'), l: await import('/js/show/launch.js'), c: await import('/js/show/catalog.js'), e: await import('/js/show/effects.js'), m: await import('/js/editor/motionPath.js') }; },
};
1`;

export async function run(url, test) {
  // a fake Whisper-compatible endpoint (OpenAI /v1/audio/transcriptions)
  let heard = 0;
  const whisper = await new Promise((res) => { const srv = http.createServer((req, rsp) => { rsp.setHeader('Access-Control-Allow-Origin', '*'); rsp.setHeader('Access-Control-Allow-Headers', '*'); if (req.method === 'OPTIONS') { rsp.writeHead(204).end(); return; } let n = 0; req.on('data', (d) => { n += d.length; }); req.on('end', () => { heard += n; rsp.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text: 'hello from whisper' })); }); }); srv.listen(0, '127.0.0.1', () => res(srv)); });
  const whisperUrl = `http://127.0.0.1:${whisper.address().port}/v1/audio/transcriptions`;
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|play\(\) request was interrupted|AbortError|NotAllowedError|speech/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : (extra.button || 'left'), buttons, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1), ...extra });
    const click = async (x, y, mods = 0) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1, { modifiers: mods }); await mouse('mouseReleased', x, y, 0, { modifiers: mods }); await sleep(160); };
    const clickR = async (r, what, mods = 0) => { ok(r, `not found: ${what}`); await click(r.cx, r.cy, mods); };
    // re-measure right before the click until the target is really the element under the pointer
    // (the pane redraws after changes and keeps its scroll position, so a stale rectangle can hit another tile)
    const clickQ = async (expr, what, mods = 0) => {
      for (let i = 0; i < 20; i++) {
        const r = await E(expr);
        ok(r || i < 19, `not found: ${what}`);
        await sleep(i ? 120 : 60);
        const hit = await E(`(() => { const el = __sh.last; if (!el || !el.isConnected) return null; const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; const h = document.elementFromPoint(x, y); return h && (h === el || el.contains(h)) ? { cx: x, cy: y } : null; })()`);
        if (r && hit && Math.abs(hit.cx - r.cx) < 1 && Math.abs(hit.cy - r.cy) < 1) { await click(hit.cx, hit.cy, mods); return; }
      }
      const why = await E(`(() => { const el = __sh.last; if (!el) return 'no element'; const b = el.getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return JSON.stringify({ rect: [b.left, b.top, b.width, b.height], hit: h ? h.tagName + '.' + h.className + '#' + h.id : null, conn: el.isConnected }); })()`);
      throw new Error(`could not click ${what}: ${why}`);
    };
    const dblR = async (r, what) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx, r.cy); for (const n of [1, 2]) { await mouse('mousePressed', r.cx, r.cy, 1, { clickCount: n }); await mouse('mouseReleased', r.cx, r.cy, 0, { clickCount: n }); } await sleep(250); };
    const drag = async (a, z, n = 12) => {
      await mouse('mouseMoved', a.x, a.y);
      await mouse('mousePressed', a.x, a.y, 1);
      for (let i = 1; i <= n; i++) { await mouse('mouseMoved', a.x + ((z.x - a.x) * i) / n, a.y + ((z.y - a.y) * i) / n, 1); await sleep(16); }
      await mouse('mouseReleased', z.x, z.y, 0);
      await sleep(250);
    };
    const key = async (k, code = k) => { await E(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(code)}, bubbles: true }))`); await sleep(120); };
    const anims = () => E('JSON.parse(JSON.stringify(__msm.store.slide.animations))');
    let ids = {};

    await test('setup', 'boot, a new document with a text box, a shape and a chart', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(400);
      ids = await E(`(async () => { const o = __msm.ops; const ch = await import('/js/render/charts.js'); const m = await import('/js/core/model.js');
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const t = m.makeElement('text', { name: 'Points', x: 80, y: 60, w: 520, h: 260, text: m.textBody(['One', 'Two', 'Three', 'Four'].map((x, i) => m.paragraph(x, { level: i % 2 }, { size: 28 }))) });
        o.insertElement(t);
        const s = o.insertShape('rect', { x: 760, y: 80, w: 220, h: 160 });
        o.insertChart(ch.sampleChart('column'));
        const c = __msm.store.slide.elements.at(-1);
        __msm.store.change('pos', () => { c.x = 640; c.y = 330; c.w = 520; c.h = 320; });
        o.addSlide('title-content'); o.addSlide('blank'); o.addSlide('blank');
        __msm.store.goto(__msm.store.doc.slides[0].id);
        return { text: t.id, shape: s.id, chart: c.id }; })()`);
      ok(ids.text && ids.shape && ids.chart, JSON.stringify(ids));
      noErrors();
    });

    await test('gallery', 'Animate tab: effect tiles by category, hover previews and clicks add animations', async () => {
      await E(`__msm.store.select(['${ids.shape}'])`);
      await clickQ('__sh.rect(\'#right-actbar .rail-item[data-part="animate"]\')', 'animate tab');
      await sleep(300);
      ok(await E('document.querySelectorAll("#inspector .fx-tile[data-kind=entrance]").length') >= 60, 'entrance tiles');
      ok(await E('document.querySelectorAll("#inspector .gallery-head").length') >= 5, 'category heads');
      // hover previews (real mouse) on a few tiles
      for (const fx of ['fly', 'blinds', 'checkerboard', 'confetti', 'lineDraw', 'wheel']) {
        const r = await E(`__sh.rect('#inspector .fx-tile[data-fx="${fx}"]')`);
        ok(r, fx);
        await mouse('mouseMoved', r.cx, r.cy); await sleep(120);
      }
      await sleep(900);
      await clickQ('__sh.rect(\'#inspector .fx-tile[data-fx="fly"]\')', 'fly');
      await sleep(300);
      let a = await anims();
      ok(a.length === 1 && a[0].effect === 'fly' && a[0].kind === 'entrance' && a[0].direction, JSON.stringify(a));
      // emphasis / exit / paths through the kind buttons
      const kind = (i) => `__sh.rect([...document.querySelectorAll("#inspector .fx-kinds .seg button")][${i}])`;
      await clickQ(kind(1), 'emphasis'); await sleep(250);
      await clickQ('__sh.rect(\'#inspector .fx-tile[data-fx="fillColor"]\')', 'fill color');
      await clickQ(kind(2), 'exit'); await sleep(250);
      await clickQ('__sh.rect(\'#inspector .fx-tile[data-fx="crumble"]\')', 'crumble');
      await clickQ(kind(3), 'paths'); await sleep(250);
      ok(await E('document.querySelectorAll("#inspector .fx-tile[data-kind=path]").length') >= 25, 'path tiles');
      await clickQ('__sh.rect(\'#inspector .fx-tile[data-fx="heart"]\')', 'heart path');
      a = await anims();
      ok(a.map((x) => `${x.kind}:${x.effect}`).join(',') === 'entrance:fly,emphasis:fillColor,exit:crumble,path:heart', a.map((x) => x.effect).join(','));
      ok(a[3].path && a[3].path.startsWith('M0 0'), 'path stored');
      ok(await E('document.querySelectorAll("#inspector .anim-item").length') === 4, 'listed in the Animation tab');
      ok(!(await E(`!!document.querySelector('#right-tabs .panel-tab[data-tab="animpane"]')`)), 'no separate Animation Pane tab');
      ok(await E('!!document.querySelector("#overlay-layer .mp-layer .mp-path")'), 'motion path drawn on the slide');
      noErrors();
    });

    await test('pane', 'Animation tab (merged pane): rows with timeline bars, multi-select, bar drag changes delay, reorder, start options', async () => {
      await E('__msm.run("animPane")');
      await sleep(300);
      ok(await E('document.querySelectorAll("#inspector .ap-row").length') === 4, 'rows');
      ok(await E('document.querySelectorAll("#inspector .ap-row .an-bar").length') === 4, 'bars');
      await clickQ('__sh.rect([...document.querySelectorAll("#inspector .ap-row .an-name")][0])', 'row 1');
      await sleep(150);
      await clickQ('__sh.rect([...document.querySelectorAll("#inspector .ap-row .an-name")][2])', 'row 3', 2 /* Ctrl */);
      await sleep(200);
      ok(await E('document.querySelectorAll("#inspector .ap-row.on").length') === 2, 'two selected');
      // the selection's start from the row menu
      await clickQ('__sh.rect("#inspector .ap-row.on .an-menu")', 'row menu');
      await sleep(200);
      const withItem = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-menu .ctx-item, #context-menu [role=menuitem], #context-menu div')].find((x) => /With Previous/.test(x.textContent) && x.children.length < 6); return it ? __sh.rect(it) : null; })()`);
      ok(withItem, 'With Previous in the menu');
      await click(withItem.cx, withItem.cy);
      await sleep(250);
      let a = await anims();
      ok(a[0].start === 'with' && a[2].start === 'with' && a[1].start === 'click', a.map((x) => x.effect + ':' + x.start).join(','));
      // drag the second bar to the right: delay grows
      await clickQ('__sh.rect([...document.querySelectorAll("#inspector .ap-row .an-name")][1])', 'row 2');
      const bar = await E('__sh.rect([...document.querySelectorAll("#inspector .ap-row .an-bar")][1])');
      await drag({ x: bar.x + 3, y: bar.cy }, { x: bar.x + 3 + 72, y: bar.cy });
      a = await anims();
      ok(a[1].delay >= 1.5 && a[1].delay <= 2.5, `delay ${a[1].delay}`);
      // reorder: move the heart path before the fly-in
      await E(`__sh.mods().then(({ a }) => a.reorder(['${a[3].id}'], '${a[0].id}', false))`);
      await sleep(200);
      const order = (await anims()).map((x) => x.effect).join(',');
      ok(order.startsWith('heart'), `reordered: ${order}`);
      noErrors();
    });

    await test('options', 'Effect Options dialog: Effect, Timing and Text tabs write the animation', async () => {
      // text: by 1st level paragraphs, by word, sound, dim after, repeat until next click
      await E(`__msm.store.select(['${ids.text}'])`);
      await E(`__sh.mods().then(({ a }) => a.addAnimation('entrance', 'fade'))`);
      await sleep(250);
      const id = await E('__msm.store.slide.animations.at(-1).id');
      // selecting an object may bring up the Format tab: back to the pane
      await E('__msm.run("animPane")');
      await sleep(300);
      // a double click on the row (the row redraws after the first click: both clicks re-measured)
      await clickQ(`__sh.rect('#inspector .ap-row[data-id="${id}"] .an-name')`, 'row');
      await clickQ(`__sh.rect('#inspector .ap-row[data-id="${id}"] .an-name')`, 'row again');
      await sleep(400);
      ok(await E('!!document.getElementById("effectoptions-overlay")'), 'dialog open');
      ok(await E('document.querySelectorAll("#effectoptions-overlay .dlg-tab").length') === 3, 'Effect / Timing / Text tabs');
      await E(`(() => { const sel = (label) => [...document.querySelectorAll('#effectoptions-overlay .dlg-row')].find((r) => r.querySelector('.dlg-label')?.textContent === label)?.querySelector('select');
        const s1 = sel('Sound'); s1.value = 'b:chime'; s1.dispatchEvent(new Event('change'));
        const s2 = sel('After animation'); s2.value = 'dim'; s2.dispatchEvent(new Event('change'));
        const s3 = sel('Animate text'); s3.value = 'word'; s3.dispatchEvent(new Event('change')); return 1; })()`);
      await clickQ('__sh.rect([...document.querySelectorAll("#effectoptions-overlay .dlg-tab")][1])', 'Timing tab');
      await E(`(() => { const r = [...document.querySelectorAll('#effectoptions-overlay .dlg-row')].find((x) => x.querySelector('.dlg-label')?.textContent === 'Repeat'); const s = r.querySelector('select'); s.value = 'click'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await clickQ('__sh.rect([...document.querySelectorAll("#effectoptions-overlay .dlg-tab")][2])', 'Text tab');
      await E(`(() => { const r = [...document.querySelectorAll('#effectoptions-overlay .dlg-row')].find((x) => x.querySelector('.dlg-label')?.textContent === 'Group text'); const s = r.querySelector('select'); s.value = '1'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await clickQ('__sh.dlgBtn("OK")', 'OK');
      await sleep(300);
      const a = (await anims()).find((x) => x.id === id);
      ok(a.sound?.name === 'chime' && a.after?.kind === 'dim' && a.textBy === 'word' && a.repeat === 'click' && a.textLevel === 1, JSON.stringify(a));
      noErrors();
    });

    await test('painter', 'Animation Painter copies the animations to the next clicked object', async () => {
      await E(`__msm.store.select(['${ids.shape}'])`);
      await E('__msm.run("animPainter")');
      await sleep(100);
      const r = await E(`__sh.rect(__sh.slideNode('${ids.chart}'))`);
      await click(r.x + 30, r.y + 30);
      await sleep(300);
      const a = await anims();
      const shapeFx = a.filter((x) => x.target === ids.shape).map((x) => x.effect).sort().join(',');
      const chartFx = a.filter((x) => x.target === ids.chart).map((x) => x.effect).sort().join(',');
      ok(shapeFx && shapeFx === chartFx, `${shapeFx} / ${chartFx}`);
      ok(!(await E('document.body.classList.contains("anim-painter")')), 'painter ends after one use');
      noErrors();
    });

    await test('paths', 'custom motion path drawn with the mouse; edit points, reverse and lock', async () => {
      await E(`__msm.store.change('clear', () => { __msm.store.slide.animations = __msm.store.slide.animations.filter((a) => a.target !== '${ids.chart}'); }); __msm.store.select(['${ids.chart}'])`);
      await E('__msm.run("pathLine")');
      await sleep(150);
      const host = await E('__sh.rect("#canvas-slide-host .slide")');
      const z = host.w / 1280;
      await drag({ x: host.x + 300 * z, y: host.y + 500 * z }, { x: host.x + 700 * z, y: host.y + 400 * z });
      let a = (await anims()).at(-1);
      ok(a.kind === 'path' && a.effect === 'custom' && a.target === ids.chart, JSON.stringify(a));
      ok(a.pathStart && Math.abs(a.pathStart.x - (300 - 900)) < 12, `start ${JSON.stringify(a.pathStart)}`);
      // edit points: drag the end point
      await E(`__sh.mods().then(({ m }) => m.editPoints('${a.id}'))`);
      await sleep(250);
      const pts = await E('[...document.querySelectorAll("#overlay-layer .mp-pt")].map((n) => __sh.rect(n))');
      ok(pts.length >= 2, `point handles ${pts.length}`);
      const end0 = await E(`__sh.mods().then(({ c }) => c.samplePath('${a.path}', 5).at(-1))`);
      await drag({ x: pts.at(-1).cx, y: pts.at(-1).cy }, { x: pts.at(-1).cx, y: pts.at(-1).cy + 100 * z });
      a = (await anims()).at(-1);
      const end1 = await E(`__sh.mods().then(({ c }) => c.samplePath('${a.path}', 5).at(-1))`);
      ok(end1.y - end0.y > 80, `end moved down ${JSON.stringify(end0)} → ${JSON.stringify(end1)}`);
      await E('__msm.run("reversePath")'); await sleep(150);
      const r = (await anims()).at(-1);
      ok(r.path !== a.path, 'reversed');
      await E('__msm.run("lockPath")'); await sleep(150);
      const l = (await anims()).at(-1);
      ok(l.pathLocked && l.pathOrigin, 'locked with an origin');
      await E(`__sh.mods().then(({ m }) => m.editPoints(null))`);
      noErrors();
    });

    await test('show', 'every build effect runs in the slide show (with sounds, units, triggers) without errors', async () => {
      // one slide with many animations of every kind
      await E(`(async () => { const { c } = await __sh.mods(); const s = __msm.store.slide;
        const all = [];
        for (const kind of ['entrance', 'emphasis', 'exit']) for (const fx of c.ANIM_EFFECTS[kind]) all.push({ id: 'z' + kind[0] + fx, target: '${ids.shape}', kind, effect: fx, start: 'with', duration: 0.25, delay: 0, direction: c.effectInfo(kind, fx)?.def, color: '#ff0000' });
        all[0].start = 'click';
        all.push({ id: 'ztx', target: '${ids.text}', kind: 'entrance', effect: 'fly', start: 'click', duration: 0.2, textLevel: 1, textBy: 'letter', smoothStart: 0.05, bounceEnd: 0.05 });
        all.push({ id: 'zch', target: '${ids.chart}', kind: 'entrance', effect: 'wipe', start: 'click', duration: 0.2, chartBy: 'series' });
        all.push({ id: 'ztr', target: '${ids.shape}', kind: 'emphasis', effect: 'spin', start: 'click', duration: 0.2, trigger: { kind: 'click', element: '${ids.text}' } });
        __msm.store.change('many', () => { s.animations = all; }); return all.length; })()`);
      await E('__msm.run("playCurrent")');
      await sleep(900);
      ok(await E('!!document.getElementById("inline-show")'), 'show open');
      for (let i = 0; i < 3; i++) { await key('ArrowRight'); await sleep(700); }
      ok(await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`) === 0, 'still on the first slide');
      // text by paragraph: units become visible
      const vis = await E(`[...__sh.showNode('${ids.text}')?.querySelectorAll('.tp') || []].filter((n) => n.style.visibility !== 'hidden').length`);
      ok(vis >= 2, `paragraphs shown ${vis}`);
      // trigger: click the text box
      const t = await E(`__sh.rect(__sh.showNode('${ids.text}'))`);
      await click(t.cx, t.cy);
      await sleep(500);
      ok(await E('__msm.store.slide && document.getElementById("inline-show") !== null'), 'still showing (trigger does not advance)');
      await key('Escape');
      await sleep(300);
      ok(!(await E('!!document.getElementById("inline-show")')), 'closed');
      noErrors();
    });

    await test('transitions', 'every CSS transition and every WebGL transition runs to the end', async () => {
      const r = await E(`(async () => { const { c, e } = await __sh.mods(); const gl = await import('/js/show/glTransitions.js');
        const stage = document.createElement('div'); stage.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:180px;overflow:hidden'; document.body.appendChild(stage);
        const mk = (bg) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;inset:0;background:' + bg; d.innerHTML = '<div class="slide-layer" style="position:absolute;inset:0"><div class="el" style="position:absolute;left:20px;top:20px;width:80px;height:40px;background:#fff"></div></div>'; stage.appendChild(d); return d; };
        const pic = (bg) => { const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180; const g = cv.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 320, 180); return cv; };
        let css = 0, webgl = 0, fails = [];
        for (const id of c.TRANSITIONS) {
          if (id === 'transform' || id === 'none') continue;
          const info = c.transitionInfo(id);
          for (const dir of (info.opts || [undefined]).slice(0, 2)) {
            stage.innerHTML = ''; const a = mk('#36c'), b = mk('#c63');
            try {
              // WebGL effects are run directly, so a shader that fails to compile fails the test (no silent fade)
              const list = info.engine === 'gl' ? [gl.runGlTransition({ effect: id, duration: 0.15, direction: dir }, pic('#36c'), pic('#c63'), { w: 320, h: 180 }, stage)] : await e.playTransition({ effect: id, duration: 0.15, direction: dir }, a, b, { w: 320, h: 180 }, { stage, snapshot: async (w) => pic(w === 'from' ? '#36c' : '#c63') });
              if (!list[0]) throw new Error('no WebGL');
              await Promise.race([Promise.allSettled(list.map((x) => x.finished)), new Promise((res) => setTimeout(res, 3000))]);
              if (info.engine === 'gl') webgl++; else css++;
            } catch (err) { fails.push(id + ':' + err.message); }
          }
        }
        stage.remove();
        return { css, webgl, fails }; })()`);
      ok(!r.fails.length, r.fails.join('\n'));
      ok(r.css >= 60 && r.webgl >= 25, JSON.stringify(r));
      noErrors();
    });

    await test('transitions', 'transition gallery: categories, options, sound; a WebGL transition in the show', async () => {
      await clickQ('__sh.rect(\'#right-actbar .rail-item[data-part="slide"]\')', 'slide tab');
      await sleep(250);
      ok(await E('document.querySelectorAll("#inspector .trans-grid .tr-tile").length') >= 10, 'tiles');
      const segs = await E('[...document.querySelectorAll("#inspector .insp-sec")].find((s) => s.querySelector(".trans-grid"))?.querySelectorAll(":scope > .seg button").length');
      ok(segs === 4, `categories ${segs}`);
      await E('[...document.querySelectorAll("#inspector .insp-sec")].find((s) => s.querySelector(".trans-grid")).querySelectorAll(":scope > .seg button")[1].click()');
      await sleep(250);
      const r = await E('__sh.rect(\'#inspector .tr-tile[data-fx="shred"]\')');
      await mouse('mouseMoved', r.cx, r.cy); await sleep(1300);   // live preview plays, then the tile is clicked
      await clickQ(`__sh.rect('#inspector .tr-tile[data-fx="shred"]')`, 'shred');
      await sleep(200);
      ok(await E('__msm.store.slide.transition.effect') === 'shred', 'shred chosen');
      // play it: slide 2 → slide 1 via the show
      await E('__msm.store.change("tr", () => { __msm.store.doc.slides[1].transition = { effect: "fracture", duration: 0.5, direction: null, advance: { onClick: true, after: null } }; })');
      await E(`(async () => { const { l } = await __sh.mods(); l.startShow({ from: 0 }); })()`);
      await sleep(700);
      for (let i = 0; i < 20 && (await E('document.querySelector("#inline-show") && __msm.store.doc.slides[0] && 1')); i++) { await key('ArrowRight'); await sleep(150); if (await E('!!document.querySelector("#inline-show .gl-transition")')) break; }
      await sleep(900);
      await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('zoom', 'Slide Zoom inserted from its dialog; clicking it in the show zooms in and comes back', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[1].id)');
      await E(`__sh.mods().then(({ d }) => { d.insertSlideZoom(); })`);
      await sleep(400);
      ok(await E('!!document.getElementById("zoompick-overlay")'), 'dialog');
      await clickQ('__sh.rect(document.querySelectorAll("#zoompick-overlay .zp-item input")[3])', 'slide 4 checkbox');
      await clickQ('__sh.dlgBtn("Insert")', 'insert');
      await sleep(300);
      const z = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.type === "zoom") || null))');
      ok(z && z.target.kind === 'slide' && z.target.id === (await E('__msm.store.doc.slides[3].id')), JSON.stringify(z));
      ok(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="${z.id}"] .zoom-thumb')`), 'live thumbnail');
      await E('__msm.store.change("z", () => { __msm.store.slide.animations = []; __msm.store.slide.elements.find((e) => e.type === "zoom").duration = 0.3; })');
      await E('__msm.run("playCurrent")');
      await sleep(800);
      await clickQ(`__sh.rect(__sh.showNode('${z.id}'))`, 'zoom in show');
      await sleep(900);
      const idx = await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`);
      ok(idx === 3, `zoomed to slide 4 (${idx})`);
      await key('ArrowRight'); await sleep(900);
      ok(await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`) === 1, 'returned to the zoom slide');
      await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('actions', 'Action Settings: hyperlink to a slide on click; Action Buttons insert with their action', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await E(`__msm.store.select(['${ids.shape}']); __msm.store.change('x', () => { __msm.store.slide.animations = []; })`);
      await E('__msm.run("actionSettings")');
      await sleep(400);
      ok(await E('!!document.getElementById("actionsettings-overlay")'), 'dialog');
      ok(await E('document.querySelectorAll("#actionsettings-overlay .dlg-tab").length') === 2, 'mouse click / mouse over tabs');
      await clickQ('__sh.rect(document.querySelector("#actionsettings-overlay input[value=link]"))', 'hyperlink radio');
      await E(`(() => { const s = document.querySelector('#actionsettings-overlay .dlg-row select'); s.value = 'slide'; s.dispatchEvent(new Event('change')); const s2 = document.querySelector('#actionsettings-overlay .act-extra select'); s2.value = __msm.store.doc.slides[2].id; s2.dispatchEvent(new Event('change')); return 1; })()`);
      await clickQ('__sh.dlgBtn("OK")', 'OK');
      await sleep(300);
      const act = await E(`JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.id === '${ids.shape}').actions))`);
      ok(act?.click?.kind === 'slide', JSON.stringify(act));
      await E('__msm.run("playCurrent")'); await sleep(700);
      await clickQ(`__sh.rect(__sh.showNode('${ids.shape}'))`, 'shape in show');
      await sleep(400);
      ok(await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`) === 2, 'jumped to slide 3');
      await key('Escape'); await sleep(300);
      const el = await E(`(async () => { const { d } = await __sh.mods(); const e = d.insertActionButton('actionButtonForwardNext'); await new Promise((r) => setTimeout(r, 200)); document.querySelector('#actionsettings-overlay .dialog-close-btn')?.click(); return JSON.parse(JSON.stringify(e)); })()`);
      ok(el.shape === 'actionButtonForwardNext' && el.actions.click.kind === 'next', JSON.stringify(el.actions));
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el[data-id="${el.id}"] path').length`) >= 3, 'button glyph drawn');
      noErrors();
    });

    await test('customshow', 'Custom Shows: define with the dialog, then play only those slides', async () => {
      await E(`__sh.mods().then(({ d }) => { d.editCustomShow(null); })`);
      await sleep(400);
      const boxes = await E('[...document.querySelectorAll("#customshowedit-overlay .cs-col")[0].querySelectorAll("input")].map((x) => __sh.rect(x))');
      ok(boxes.length === 4, `slides ${boxes.length}`);
      await click(boxes[3].cx, boxes[3].cy); await click(boxes[1].cx, boxes[1].cy);
      await clickQ('__sh.btn("Add", document.getElementById("customshowedit-overlay"))', 'Add');
      await clickQ('__sh.dlgBtn("OK")', 'OK');
      await sleep(300);
      const cs = await E('JSON.parse(JSON.stringify(__msm.store.doc.customShows))');
      ok(cs.length === 1 && cs[0].slides.length === 2, JSON.stringify(cs));
      await E(`__sh.mods().then(({ l }) => l.startShow({ from: 0, customShow: '${cs[0].id}' }))`);
      await sleep(700);
      const order = await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.order; })()`);
      ok(JSON.stringify(order) === '[1,3]', JSON.stringify(order));
      await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('setup', 'Set Up Show: kiosk type, a slide range and options are saved', async () => {
      await E('__msm.run("setupShow")');
      await sleep(500);
      ok(await E('!!document.getElementById("setupshow-overlay")'), 'dialog');
      await clickQ('__sh.rect(document.querySelector("#setupshow-overlay input[name=ss-type][value=window]"))', 'window');
      await clickQ('__sh.rect(document.querySelector("#setupshow-overlay input[name=ss-range][value=range]"))', 'range');
      await clickQ('__sh.rect([...document.querySelectorAll("#setupshow-overlay label.dlg-check")].find((l) => /without animation/.test(l.textContent)).querySelector("input"))', 'no animation');
      await clickQ('__sh.dlgBtn("OK")', 'OK');
      await sleep(300);
      const st = await E('JSON.parse(JSON.stringify(__msm.store.doc.settings))');
      ok(st.showType === 'window' && st.range.kind === 'range' && st.noAnimation === true, JSON.stringify(st));
      // browsed by an individual: the show runs in a window with a navigation bar
      await E('__msm.run("playStart")'); await sleep(700);
      ok(await E('!!document.querySelector("#inline-show.reading-view .show-navbar")'), 'window with nav bar');
      await clickQ('__sh.rect("#inline-show .nav-next")', 'next');
      await sleep(400);
      await key('Escape'); await sleep(300);
      await E('__msm.store.change("reset", (d) => { Object.assign(d.settings, { showType: "speaker", range: { kind: "all" }, noAnimation: false }); })');
      noErrors();
    });

    await test('showtools', 'during the show: navigator, magnifier, keyboard help, pen + highlighter, keep ink', async () => {
      await E('__msm.run("readingView")'); await sleep(700);
      ok(await E('!!document.querySelector("#inline-show.reading-view")'), 'reading view');
      await key('Escape'); await sleep(300);
      await E('__msm.store.goto(__msm.store.doc.slides[2].id); __msm.run("playCurrent")'); await sleep(700);
      await key('g'); await sleep(300);
      ok(await E('document.querySelectorAll("#inline-show .nav-thumb").length') === 4, 'all slides grid');
      await clickQ('__sh.rect(document.querySelectorAll("#inline-show .nav-thumb")[3])', 'thumb 4');
      await sleep(500);
      ok(await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`) === 3, 'went to slide 4');
      await key('+'); await sleep(150);
      ok(await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.zoomK; })()`) > 1, 'zoomed in');
      await key('Escape'); await sleep(150);
      await key('F1'); await sleep(200);
      ok(await E('!!document.querySelector("#inline-show .show-help")'), 'help');
      await key('Escape'); await sleep(150);
      await E(`(async () => { const { l } = await __sh.mods(); l.activeEngine().setTool('pen'); })()`);
      const st = await E('__sh.rect("#inline-show .show-stage")');
      await drag({ x: st.x + 100, y: st.y + 100 }, { x: st.x + 400, y: st.y + 250 });
      await E(`(async () => { const { l } = await __sh.mods(); l.activeEngine().setTool('highlighter'); })()`);
      await drag({ x: st.x + 100, y: st.y + 300 }, { x: st.x + 500, y: st.y + 300 });
      const ink = await E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return (e.ink.get(e.slide.id) || []).map((s) => s.kind); })()`);
      ok(ink.join() === 'pen,highlighter', ink.join());
      await E(`(async () => { const { l } = await __sh.mods(); l.activeEngine().setTool('pen'); })()`);
      await key('Escape'); await sleep(150);
      const before = await E('__msm.store.doc.slides[3].elements.length');
      await key('Escape'); await sleep(500);
      ok(await E('!!document.querySelector(".dialog-overlay.visible")'), 'keep ink? asked');
      await clickQ('__sh.dlgBtn("Keep")', 'Keep');
      await sleep(300);
      ok(await E('__msm.store.doc.slides[3].elements.length') === before + 2, 'ink kept');
      ok(await E('__msm.store.doc.slides[3].elements.slice(-2).map((e) => e.type + ":" + e.strokes?.[0]?.tool).join()') === 'ink:pen,ink:highlighter', 'kept as ink objects (package draw)');   // [F:DRAW-026]
      noErrors();
    });

    await test('dynamic', 'dynamic backgrounds: still frame in the editor, animated canvas in the show', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[2].id); __msm.run("dynamicBackground")');
      await sleep(400);
      ok(await E('__msm.store.slide.background?.type') === 'dynamic', 'fill set');
      ok(await E('/url\\("data:image/.test(document.querySelector("#canvas-slide-host .slide").style.background)'), 'still frame');
      ok(await E('document.querySelectorAll("#inspector .dyn-tile").length') >= 12, 'style tiles');
      await clickQ('__sh.rect(\'#inspector .dyn-tile[data-style="aurora"]\')', 'aurora');
      await sleep(200);
      ok(await E('__msm.store.slide.background.style') === 'aurora', 'aurora');
      await E('__msm.run("playCurrent")'); await sleep(800);
      ok(await E('!!document.querySelector("#inline-show canvas.dyn-bg")'), 'animated canvas');
      await key('j'); await sleep(400);   // subtitles: shows a message where speech recognition is missing / not allowed
      await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('transform', 'Transform by words and by characters moves each word / letter from its old place', async () => {
      await E(`(async () => { const m = await import('/js/core/model.js'); const o = __msm.ops;
        o.addSlide('blank');
        const t = m.makeElement('text', { name: 'Transform text', x: 100, y: 100, w: 700, h: 120, text: m.textBody([m.paragraph('Hello brave world', {}, { size: 40 })]) });
        o.insertElement(t);
        __msm.run('duplicateSlide');
        const s = __msm.store.slide;
        __msm.store.change('m', () => { const e = s.elements[0]; e.x = 300; e.y = 400; e.text.paragraphs[0].runs[0].text = 'brave new world'; e.text.paragraphs[0].runs[0].color = '#ff0000'; s.transition = { effect: 'transform', duration: 1.2, direction: 'words', advance: { onClick: true, after: null } }; });
        __msm.store.goto(__msm.store.doc.slides[__msm.store.slideIndex - 1].id); return 1; })()`);
      await E('__msm.run("playCurrent")'); await sleep(700);
      await key('ArrowRight'); await sleep(300);
      const r = await E(`({ words: document.querySelectorAll('#inline-show .tw-word').length, moving: [...document.querySelectorAll('#inline-show .tw-word')].filter((w) => w.getAnimations().length).length })`);
      ok(r.words >= 6 && r.moving >= 3, JSON.stringify(r));
      await sleep(1300);
      await key('Escape'); await sleep(300);
      await E('__msm.store.change("c", () => { __msm.store.slide.transition.direction = "characters"; }); __msm.store.goto(__msm.store.doc.slides[__msm.store.slideIndex - 1].id); __msm.run("playCurrent")');
      await sleep(700); await key('ArrowRight'); await sleep(300);
      const c = await E(`document.querySelectorAll('#inline-show .tw-letter').length`);
      ok(c >= 20, `letters ${c}`);
      await sleep(1300); await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('transform', 'Transform blends fill and line colour and width, and text that only changed its look fades from the old look', async () => {
      await E(`(async () => { const m = await import('/js/core/model.js'); const o = __msm.ops;
        o.addSlide('blank');
        const sh = m.makeElement('shape', { name: 'Morph box', x: 100, y: 100, w: 300, h: 200, fill: { type: 'solid', color: '#0000ff' }, line: { color: '#000000', width: 2, dash: 'solid' } });
        o.insertElement(sh);
        const tx = m.makeElement('text', { name: 'Morph words', x: 100, y: 400, w: 600, h: 80, text: m.textBody([m.paragraph('Same words', {}, { size: 28, color: '#000000' })]) });
        o.insertElement(tx);
        __msm.run('duplicateSlide');
        const s = __msm.store.slide;
        __msm.store.change('m', () => { const [a, b] = s.elements; a.x = 600; a.fill = { type: 'solid', color: '#ff0000' }; a.line = { color: '#00ff00', width: 12, dash: 'solid' }; b.text.paragraphs[0].runs[0].size = 48; b.text.paragraphs[0].runs[0].color = '#ff0000'; s.transition = { ...(s.transition || {}), effect: 'transform', duration: 2, direction: 'objects', advance: { onClick: true, after: null, ...(s.transition?.advance || {}) } }; });
        __msm.store.goto(__msm.store.doc.slides[__msm.store.slideIndex - 1].id); return 1; })()`);
      await E('__msm.run("playCurrent")'); await sleep(700);
      await key('ArrowRight'); await sleep(700);
      const r = await E(`(() => {
        const layer = [...document.querySelectorAll('#inline-show .slide-layer')].pop();
        const box = [...layer.querySelectorAll(':scope > .el')].find((n) => n.querySelector('svg.el-svg'));
        const paths = [...box.querySelectorAll('svg.el-svg path:not(.line-hit)')];
        const cs = paths.map((p) => { const c = getComputedStyle(p); return [c.fill, c.stroke, c.strokeWidth]; });
        const blending = paths.filter((p) => p.getAnimations().length).length;
        const fading = [...document.querySelectorAll('#inline-show .el')].filter((n) => n.textContent.includes('Same words') && n.getAnimations().some((a) => a.effect?.getKeyframes?.().some((k) => k.opacity !== undefined && Number(k.opacity) === 0))).length;
        return { cs, blending, fading };
      })()`);
      const mid = r.cs.some(([fill]) => /^rgb\((\d+), 0, (\d+)\)$/.test(fill) && !/^rgb\((0, 0, 255|255, 0, 0)\)$/.test(fill));
      ok(r.blending >= 1 && mid, `fill between blue and red mid-way: ${JSON.stringify(r)}`);
      ok(r.fading >= 1, `restyled text fades: ${JSON.stringify(r)}`);
      await sleep(1800); await key('Escape'); await sleep(300);
      noErrors();
    });

    await test('subtitles', 'live subtitles from a Whisper-compatible endpoint (fake microphone), settings dialog', async () => {
      await E('__msm.run("subtitleSettings")'); await sleep(400);
      ok(await E('!!document.getElementById("subtitles-overlay")'), 'dialog');
      ok(await E('document.querySelectorAll("#subtitles-overlay .sub-lang").length') >= 30, 'language buttons');
      await clickQ('__sh.dlgBtn("Cancel")', 'cancel');
      await E(`__msm.settings.set('subtitles', { spoken: 'en-US', target: 'same', position: 'bottom', size: 28, engine: 'endpoint', endpointUrl: '${whisperUrl}', endpointModel: 'whisper-1' })`);
      await E('__msm.run("playCurrent")'); await sleep(700);
      await key('j');
      await p.waitFor(`/hello from whisper/.test(document.querySelector('#inline-show .show-subtitles')?.textContent || '')`, 15000);
      ok(heard > 2000, `audio sent ${heard}`);
      await key('j'); await sleep(200);
      await key('Escape'); await sleep(300);
      await E(`__msm.settings.set('subtitles', {})`);
      noErrors();
    });
    // one screen pixel (CDP screenshot of a 1×1 clip, PNG decoded here)
    const px = async (x, y) => {
      const r = await p.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1, scale: 1 } });
      const buf = Buffer.from(r.data, 'base64');
      let o = 8, idat = [], ct = 6;
      while (o < buf.length) { const len = buf.readUInt32BE(o); const type = buf.toString('ascii', o + 4, o + 8); if (type === 'IHDR') ct = buf[o + 8 + 9]; if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len)); o += 12 + len; }
      const raw = zlib.inflateSync(Buffer.concat(idat));
      return { r: raw[1], g: raw[2], b: raw[3], ct };
    };

    await test('ink', 'pointer & ink tools: show toolbar menu, pen colour / width swatches, chisel highlighter multiplied over text, laser trail, eraser, arrow options, remembered', async () => {
      await E(`(async () => { const m = await import('/js/core/model.js'); const o = __msm.ops; o.addSlide('blank');
        __msm.store.change('bg', () => { __msm.store.slide.background = { type: 'solid', color: '#ffffff' }; __msm.store.slide.transition.effect = 'none'; });
        const t = m.makeElement('text', { name: 'Ink text', x: 200, y: 250, w: 880, h: 160, text: m.textBody([m.paragraph('MMMMMMMMMMMM', {}, { size: 72, color: '#000000', b: true })]) });
        o.insertElement(t); __msm.settings.set('showInk', {}); return 1; })()`);
      await E('__msm.run("playCurrent")'); await sleep(800);
      const eng = (expr) => E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return ${expr}; })()`);
      const st = await E('__sh.rect("#inline-show .show-stage")');
      const k = st.w / 1280;
      const S = (x, y) => ({ x: st.x + x * k, y: st.y + y * k });
      await mouse('mouseMoved', st.x + 100, st.y + 100); await sleep(300);
      ok(await E('getComputedStyle(document.querySelector("#inline-show .show-toolbar")).opacity') === '1', 'toolbar appears with the mouse');
      // pen: colour and width from the swatches
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ(`__sh.rect('#inline-show .sw-pen[data-color="#0099ff"]')`, 'blue pen');
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ(`__sh.rect('#inline-show .wd-pen[data-width="10"]')`, 'width 10');
      await mouse('mouseMoved', S(640, 600).x, S(640, 600).y); await sleep(100);
      ok(await eng('e.tool') === 'pen', 'pen selected');
      await drag(S(100, 600), S(500, 650));
      let ink = await eng('e.ink.get(e.slide.id)');
      ok(ink.length === 1 && ink[0].kind === 'pen' && ink[0].color === '#0099ff' && ink[0].width === 10, JSON.stringify(ink.map((s) => [s.kind, s.color, s.width])));
      // a dark pixel of the text before highlighting
      let dark = null;
      for (let x = 230; x < 600 && !dark; x += 3) { const q = await px(S(x, 330).x, S(x, 330).y); if (q.r < 60 && q.g < 60 && q.b < 60) dark = { x, y: 330 }; }
      ok(dark, 'a text pixel');
      let white = null;
      for (let x = 1090; x > 900 && !white; x -= 5) { const q = await px(S(x, 330).x, S(x, 330).y); if (q.r > 240 && q.g > 240 && q.b > 240) white = { x, y: 330 }; }
      ok(white, 'a background pixel next to the text');
      // highlighter: yellow, wide, over the text line
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ('__sh.rect("#inline-show .t-hl")', 'highlighter');
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ(`__sh.rect('#inline-show .sw-hl[data-color="#ffff00"]')`, 'yellow');
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ(`__sh.rect('#inline-show .wd-hl[data-width="36"]')`, 'width 36');
      await mouse('mouseMoved', S(640, 600).x, S(640, 600).y); await sleep(100);
      await drag(S(180, 330), S(1120, 330), 20);
      ink = await eng('e.ink.get(e.slide.id)');
      ok(ink.length === 2 && ink[1].kind === 'highlighter' && ink[1].color === '#ffff00' && ink[1].width === 36 && ink[1].alpha === 0.45, JSON.stringify(ink.map((s) => [s.kind, s.color, s.width, s.alpha])));
      ok(await E('getComputedStyle(document.querySelector("#inline-show canvas.ink-hl")).mixBlendMode') === 'multiply', 'highlighter canvas multiplies');
      const tq = await px(S(dark.x, dark.y).x, S(dark.x, dark.y).y), bq = await px(S(white.x, white.y).x, S(white.x, white.y).y);
      ok(tq.r < 90 && tq.g < 90 && tq.b < 90, `text under the highlighter stays dark ${JSON.stringify(tq)}`);
      ok(bq.r > 200 && bq.g > 200 && bq.b < 190 && bq.b > 60, `background under it turns translucent yellow ${JSON.stringify(bq)}`);
      // laser with a trail
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ('__sh.rect("#inline-show .t-laser")', 'laser');
      for (let i = 0; i < 12; i++) { const q = S(300 + i * 40, 500); await mouse('mouseMoved', q.x, q.y); await sleep(16); }
      ok(await E(`(() => { const c = document.querySelector('#inline-show canvas.laser-trail'); if (!c) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i]) n++; return n; })()`) > 20, 'laser trail painted');
      ok(await E('document.querySelector("#inline-show").style.cursor') === 'none', 'laser hides the arrow');
      // eraser: sweep over the pen stroke
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ('__sh.rect("#inline-show .t-eraser")', 'eraser');
      await drag(S(300, 560), S(300, 700));
      ink = await eng('e.ink.get(e.slide.id).map((s) => s.kind)');
      ok(ink.join() === 'highlighter', `pen stroke erased (${ink})`);
      // arrow options and pointer shape from the More menu
      await clickQ('__sh.rect("#inline-show .stb-tools")', 'tools button');
      await clickQ('__sh.rect("#inline-show .t-arrow")', 'arrow');
      await clickQ('__sh.rect("#inline-show .stb-more")', 'more');
      await clickQ('__sh.rect("#inline-show .ps-crosshair")', 'crosshair');
      ok(await E('document.querySelector("#inline-show").style.cursor') === 'crosshair', 'pointer shape');
      await clickQ('__sh.rect("#inline-show .stb-more")', 'more');
      await clickQ('__sh.rect("#inline-show .p-hidden")', 'hidden');
      ok(await E('document.querySelector("#inline-show").style.cursor') === 'none', 'pointer hidden');
      const prefs = await E('JSON.parse(JSON.stringify(__msm.settings.get("showInk")))');
      ok(prefs.penColor === '#0099ff' && prefs.penWidth === 10 && prefs.hlWidth === 36 && prefs.pointer === 'hidden' && prefs.pointerShape === 'crosshair', `remembered ${JSON.stringify(prefs)}`);
      // keyboard: Ctrl+P / Ctrl+I / Ctrl+L / Ctrl+A
      for (const [kk, want] of [['p', 'pen'], ['i', 'highlighter'], ['l', 'laser'], ['a', null]]) { await E(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${kk}', ctrlKey: true }))`); await sleep(60); ok(await eng('e.tool') === want, `Ctrl+${kk.toUpperCase()} → ${want}`); }
      // end: keep → a highlighter ink object, the document is changed
      await E('__msm.store.setDirty(false)');
      await key('Escape'); await sleep(500);
      await clickQ('__sh.dlgBtn("Keep")', 'Keep');
      await sleep(300);
      const kept = await E(`JSON.parse(JSON.stringify(__msm.store.slide.elements.filter((e) => e.type === 'ink').map((e) => e.strokes[0])))`);
      ok(kept.length === 1 && kept[0].tool === 'highlighter' && kept[0].opacity === 0.45 && kept[0].color === '#ffff00', JSON.stringify(kept.map((s) => [s.tool, s.opacity, s.color])));
      ok(await E('__msm.store.dirty') === true, 'kept ink marks the document changed');
      ok(await E(`/mix-blend-mode:multiply/.test(document.querySelector('#canvas-slide-host .el-ink, #canvas-slide-host .el[data-id] svg')?.closest('.el')?.innerHTML || [...document.querySelectorAll('#canvas-slide-host .el')].map((n) => n.innerHTML).join(''))`), 'highlighter ink object multiplies in the editor');
      await E(`__msm.settings.set('showInk', {})`);
      noErrors();
    });

    await test('ink', 'Settings › Slide Show defaults (tool, colours, pointer, keep ink) are applied; the Slide Show tab shows them', async () => {
      await E(`__msm.settings.set('showInk', { defaultTool: 'highlighter', hlColor: '#00ff00', hlOpacity: 0.35, pointer: 'visible', pointerShape: 'hand', keepInk: 'discard', laserSize: 24 })`);
      const before = await E('__msm.store.slide.elements.length');
      await E('__msm.run("playCurrent")'); await sleep(800);
      const e = await E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return { tool: e.tool, c: e.opts.highlighterColor, a: e.opts.hlOpacity, ptr: e.opts.pointer, shape: e.opts.pointerShape, laser: e.laser.style.width }; })()`);
      ok(e.tool === 'highlighter' && e.c === '#00ff00' && e.a === 0.35 && e.ptr === 'visible' && e.shape === 'hand' && e.laser === '24px', JSON.stringify(e));
      const st = await E('__sh.rect("#inline-show .show-stage")');
      await drag({ x: st.x + 200, y: st.y + 200 }, { x: st.x + 500, y: st.y + 220 });
      await E(`(async () => { const { l } = await __sh.mods(); l.activeEngine().setTool('highlighter'); })()`);
      ok(await E('document.querySelector("#inline-show").style.cursor') === 'pointer', 'hand pointer');
      await key('Escape'); await sleep(500);
      ok(!(await E('!!document.querySelector(".dialog-overlay.visible")')), 'keep ink: discard → no question');
      ok(await E('__msm.store.slide.elements.length') === before, 'ink discarded');
      await E('__msm.run("settings")'); await sleep(400);
      await clickQ(`__sh.rect([...document.querySelectorAll('#settings-overlay .dlg-tab')].find((b) => /Pointer and ink/.test(b.textContent)))`, 'Pointer and ink tab');
      ok(await E('document.querySelectorAll("#settings-overlay .ink-pen-colors button").length') >= 12, 'pen colours in settings');
      ok(await E('document.querySelectorAll("#settings-overlay .ink-hl-colors button").length') >= 5, 'highlighter colours in settings');
      await E('document.querySelector("#settings-overlay .dialog-close-btn").click()'); await sleep(200);
      await E(`__msm.settings.set('showInk', {})`);
      noErrors();
    });

    await test('ink', 'ink in the document: close asks to save, reopen, Delete All Ink, undo, Hide Ink, the selection pane ink filter', async () => {
      await E(`(async () => { const m = await import('/js/core/model.js'); const g = await import('/js/draw/inkGeom.js');
        const k = await import('/js/show/inkDoc.js');
        const f = g.showStrokesToInk([{ kind: 'highlighter', color: '#ffff00', width: 26, alpha: 0.45, pts: [{ x: 100, y: 100 }, { x: 400, y: 110 }] }, { kind: 'pen', color: '#ff0000', width: 4, pts: [{ x: 100, y: 300 }, { x: 300, y: 350 }] }]);
        __msm.store.change('ink', (d) => { k.removeInk(d); d.slides[0].elements.push(...f.map((x) => m.makeElement('ink', x))); d.slides[1].elements.push(m.makeElement('ink', f[1])); }); return 1; })()`);
      ok(await E('__msm.store.dirty') === true, 'changed');
      await E('void __msm.run("close"); 1'); await sleep(400);   // (the question keeps the close pending: not awaited)
      ok(await E('!!document.getElementById("unsaved-save")'), "closing asks Save / Don't Save / Cancel");
      await clickQ('__sh.rect("#unsaved-cancel")', 'Cancel');
      await sleep(200);
      // save through the core and open the bytes again (the test path for files)
      const n0 = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); window.__savedInk = c.pack(D.docToBundle(__msm.store.doc, __msm.store.media)); return __msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'ink').length; })()`);
      ok(n0 === 3, `ink objects ${n0}`);
      await E('__msm.store.setDirty(false); __msm.run("close")'); await sleep(400);
      await E(`__msm.files.openBytes(window.__savedInk, 'ink.myspeech')`); await sleep(800);
      ok(await E(`__msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'ink').length`) === 3, 'ink saved with the document');
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await E('__msm.ui.setLeftTab("selection")'); await sleep(200);
      await clickQ('__sh.rect("#selpane-ink")', 'ink filter');
      ok(await E('document.querySelectorAll("#selection-pane .sp-row").length') === 2, 'selection pane lists only ink');
      await clickQ('__sh.rect("#selpane-ink")', 'ink filter off');
      await E('__msm.ui.setLeftTab("slides")');
      await E('__msm.run("hideInk")'); await sleep(200);
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el-ink').length`) === 0 && await E('__msm.store.doc.settings.hideInk') === true, 'Hide Ink');
      await E('__msm.run("hideInk")'); await sleep(200);
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el-ink').length`) === 2, 'Show Ink');
      await E('__msm.run("deleteSlideInk")'); await sleep(200);
      ok(await E(`__msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'ink').length`) === 1, 'Delete All Ink on This Slide');
      await E('__msm.store.undo()'); await sleep(100);
      await E('__msm.run("deleteAllInk")'); await sleep(200);
      ok(await E(`__msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'ink').length`) === 0, 'Delete All Ink (all slides)');
      ok(await E('__msm.store.dirty') === true, 'deleting ink is a change');
      await E('__msm.store.undo()'); await sleep(100);
      ok(await E(`__msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === 'ink').length`) === 3, 'undo brings the ink back');
      noErrors();
    });

    await test('ink', 'presenter view: pen colour from its swatches, drawing on the preview reaches the audience; eraser', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      await p.send('Runtime.evaluate', { expression: `import('/js/show/launch.js').then((l) => l.startShow({ from: 0, presenter: true }))`, userGesture: true, awaitPromise: true });
      await sleep(2000);
      const pv = await page(b, /presenter\.html/);
      await pv.waitFor('!!document.querySelector("#pv-current .slide")', 10000);
      const R = async (sel) => pv.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
      const pm = (type, x, y, buttons = 0) => pv.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1 });
      const pclick = async (sel) => { const r = await R(sel); await pm('mouseMoved', r.cx, r.cy); await pm('mousePressed', r.cx, r.cy, 1); await pm('mouseReleased', r.cx, r.cy, 0); await sleep(250); };
      await pclick('#pv-pen');
      await pclick('#pv-inkopt');
      await pclick('.pv-ink-menu .pvi-pen[data-color="#00b050"]');
      await sleep(400);
      ok(await E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return e.tool + ' ' + e.opts.penColor; })()`) === 'pen #00b050', 'pen colour from the presenter swatches');
      const c = await R('#pv-current .slide');
      await pm('mouseMoved', c.x + c.w * 0.2, c.y + c.h * 0.5); await pm('mousePressed', c.x + c.w * 0.2, c.y + c.h * 0.5, 1);
      for (let i = 1; i <= 10; i++) { await pm('mouseMoved', c.x + c.w * (0.2 + i * 0.04), c.y + c.h * 0.5, 1); await sleep(16); }
      await pm('mouseReleased', c.x + c.w * 0.6, c.y + c.h * 0.5, 0);
      await sleep(500);
      const strokes = await E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return (e.ink.get(e.slide.id) || []).map((s) => s.color + ':' + Math.round(s.pts.at(-1).x)); })()`);
      ok(strokes.length === 1 && strokes[0].startsWith('#00b050:') && Math.abs(Number(strokes[0].split(':')[1]) - 768) < 40, `stroke on the audience screen ${strokes}`);
      await pclick('#pv-eraser');
      await pm('mouseMoved', c.x + c.w * 0.4, c.y + c.h * 0.4); await pm('mousePressed', c.x + c.w * 0.4, c.y + c.h * 0.4, 1); await pm('mouseMoved', c.x + c.w * 0.4, c.y + c.h * 0.6, 1); await pm('mouseReleased', c.x + c.w * 0.4, c.y + c.h * 0.6, 0);
      await sleep(500);
      ok(await E(`(async () => { const { l } = await __sh.mods(); const e = l.activeEngine(); return (e.ink.get(e.slide.id) || []).length; })()`) === 0, 'presenter eraser');
      pv.close();
      await E(`(async () => { const { l } = await __sh.mods(); l.activeEngine().clearInk(); l.sendShowCommand({ cmd: 'end' }); })()`); await sleep(600);
      if (await E('!!document.querySelector(".dialog-overlay.visible")')) await E('document.querySelector(".dialog-overlay.visible .dialog-close-btn").click()');
      noErrors();
    });

    await test('live', 'Present Online (web): a viewer window follows the show, a remote window drives it', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      // the live dialog's buttons (a user gesture opens the windows)
      await E(`import('/js/editor/presentLive.js').then((k) => { k.liveDialog(); })`);
      await sleep(500);
      ok(await E('!!document.getElementById("presentlive-overlay")'), 'live dialog');
      ok(/desktop/i.test(await E('document.querySelector("#presentlive-overlay .dlg-hint").textContent')), 'says LAN hosting needs the desktop app');
      await clickQ('__sh.btn("Open Viewer Window", document.getElementById("presentlive-overlay"))', 'open viewer');
      await sleep(800);
      await clickQ('__sh.btn("Open Remote Window", document.getElementById("presentlive-overlay"))', 'open remote');
      await sleep(1500);
      await E('document.querySelector("#presentlive-overlay .dialog-close-btn").click()');
      const viewer = await page(b, /live\.html/);
      const remote = await page(b, /remote\.html/);
      await viewer.waitFor('!!document.querySelector("#show .slide-layer")', 10000);
      await remote.waitFor('!!document.querySelector("#rm-cur .slide")', 10000);
      await E('__msm.run("playStart")'); await sleep(900);
      await remote.eval('document.getElementById("rm-next-btn").click()');
      await sleep(500);
      await remote.eval('document.getElementById("rm-next-btn").click()');
      await sleep(900);
      const main = await E(`(async () => { const { l } = await __sh.mods(); return l.activeEngine()?.index; })()`);
      ok(main >= 1, `remote moved the show (${main})`);
      await viewer.waitFor(`(() => { const n = document.querySelector('#show .slide'); return n && n.dataset.slide; })()`, 5000);
      const vs = await viewer.eval('[...document.querySelectorAll("#show .slide")].at(-1).dataset.slide');
      const ms = await E('__msm.store.doc.slides[' + main + '].id');
      ok(vs === ms, `viewer follows (${vs} vs ${ms})`);
      ok(await remote.eval('document.getElementById("rm-count").textContent.length > 0'), 'remote shows the count');
      await key('Escape'); await sleep(300);
      await E(`import('/js/editor/presentLive.js').then((k) => k.stopLive())`);
      viewer.close(); remote.close();
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    whisper.close();
  }
}
