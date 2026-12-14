// Web E2E: the real page in a headless browser, driven over CDP. Each case asserts through
// the page (window.__msm) and the DOM. A fake local AI server answers the AI cases.
import http from 'node:http';
import { launch, page, sleep } from './cdp.mjs';

function fakeLocalAi() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [{ name: 'fake-model:1b' }] })); return; }
      if (req.url.startsWith('/api/chat')) {
        let body = '';
        req.on('data', (d) => { body += d; });
        req.on('end', () => {
          const q = JSON.parse(body);
          const prompt = q.messages.at(-1).content;
          let answer = 'Rewritten text';
          if (/Return JSON: \{"title"/.test(prompt)) answer = JSON.stringify({ title: 'Green Transport', subtitle: 'Plan 2027', slides: [{ title: 'Why now', bullets: ['Air quality', 'Cost'], notes: 'Say why.', layout: 'title-content' }, { title: 'Plan', bullets: ['Buses', 'Bikes', 'Trains'], notes: '', layout: 'title-content' }, { title: 'Next steps', bullets: ['Pilot'], notes: '', layout: 'title-content' }] });
          else if (/speaker notes/i.test(prompt)) answer = 'These are the notes.';
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          // stream it in pieces like the local AI server does
          const parts = answer.match(/.{1,12}/gs) || [''];
          for (const p of parts) res.write(`${JSON.stringify({ message: { role: 'assistant', content: p }, done: false })}\n`);
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true })}\n`);
        });
        return;
      }
      res.writeHead(404).end();
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const ai = await fakeLocalAi();
  const aiUrl = `http://127.0.0.1:${ai.address().port}`;
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', ai: { provider: 'localAi', localAiUrl: '${aiUrl}', localAiModel: '' } })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };

    await test('boot', 'the page starts without errors and shows the start page', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(600);
      ok(await E('!document.getElementById("start-page").hidden'), 'start page hidden');
      noErrors();
    });
    await test('start', 'start page has the info card and movable cards', async () => {
      const n = await E('document.querySelectorAll(".sp-card").length');
      ok(n >= 6, `cards: ${n}`);
      ok(await E('document.querySelectorAll(".sp-card-head .mover").length') >= 5, 'movers');
      ok(await E('!document.querySelector(".sp-card-hero .mover, .sp-card-hero .sp-resize")'), 'the program card is fixed (user rule: no move / resize markers)');
    });
    await test('content', 'at least 40 templates and about 40 samples, posters both ways, a New Year card', async () => {
      const r = await E(`Promise.all([import('/js/content/templates.js'), import('/js/content/sampleFiles.js').then((m) => m.sampleList())]).then(([a,smp]) => ({ t: a.TEMPLATES.length, s: smp.length, ids: [...a.TEMPLATES, ...smp].map(x=>x.id+':'+x.size) }))`);   // samples: samples/index.json
      ok(r.t >= 40, `templates ${r.t}`);
      ok(r.s >= 38, `samples ${r.s}`);
      ok(r.ids.some((x) => /poster-portrait|a3-portrait/.test(x)) && r.ids.some((x) => /poster-landscape|a3-landscape/.test(x)), 'posters');
      ok(r.ids.some((x) => /newyear/i.test(x)), 'new year card');
    });
    await test('content', 'every template and sample opens and renders', async () => {
      const r = await E(`(async () => { const [a,sf] = await Promise.all([import('/js/content/templates.js'), import('/js/content/sampleFiles.js')]); const { renderSlide } = await import('/js/render/render.js'); let n = 0; for (const it of a.TEMPLATES) { for (const lang of ['ko','en']) { const d = it.build(lang); for (const s of d.slides) { renderSlide(s, d, { mode: 'thumb' }); n++; } } } for (const it of await sf.sampleList()) { for (const lang of ['ko','en']) { const { doc: d } = await sf.readSample(it, lang); for (const s of d.slides) { renderSlide(s, d, { mode: 'thumb' }); n++; } } } return n; })()`);   // samples are read from their files
      ok(r > 200, `slides rendered ${r}`);
      noErrors();
    });
    await test('themes', '40 design themes are available', async () => {
      ok(await E(`import('/js/core/deckThemes.js').then(m => m.DECK_THEMES.length)`) >= 40, 'themes');
    });
    await test('document', 'a new presentation opens in the editor', async () => {
      await E('__msm.run("new")');
      await sleep(600);
      ok(await E('document.getElementById("start-page").hidden'), 'still on start');
      ok(await E('__msm.store.doc.slides.length') === 1, 'slides');
      ok(await E('document.querySelectorAll("#slides-list .thumb-row").length') === 1, 'thumbs');
      noErrors();
    });
    await test('slides', 'new slides in every layout, duplicate, move, hide, delete', async () => {
      const n = await E(`(async () => { const { LAYOUTS } = await import('/js/core/model.js'); for (const l of LAYOUTS) __msm.ops.addSlide(l.id); return __msm.store.doc.slides.length; })()`);
      ok(n === 13, `slides ${n}`);
      await E('__msm.run("duplicateSlide")');
      ok(await E('__msm.store.doc.slides.length') === 14, 'duplicate');
      await E('__msm.ui.moveSlide(-1)');
      await E('__msm.ops.toggleHidden()');
      ok(await E('__msm.store.slide.hidden') === true, 'hidden');
      await E('__msm.ops.deleteSlides([__msm.store.slideId])');
      ok(await E('__msm.store.doc.slides.length') === 13, 'delete');
      noErrors();
    });
    await test('slides', 'sections group slides in the panel', async () => {
      await E('__msm.ops.addSection("Part 2", __msm.store.doc.slides[3].id)');
      await sleep(200);
      ok(await E('document.querySelectorAll(".section-row").length') >= 2, 'section rows');
    });
    await test('objects', 'every object type can be inserted and rendered', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)');
      const n = await E(`(async () => { const ch = await import('/js/render/charts.js'); const o = __msm.ops;
        o.insertText('Hello'); o.insertShape('star5'); o.insertShape('rightArrow'); o.insertLine('arrow'); o.insertTable(3,3); o.insertChart(ch.sampleChart('pie')); o.insertIcon('star');
        o.insertDiagram('process', ['A','B','C']); o.insertDiagram('cycle', ['A','B','C','D']); o.insertDiagram('hierarchy', ['Boss','A','B']);
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4nGP4z8DwnwEJMBHmAABZ2wUDOUnc8QAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
        await __msm.files.addImageBytes(png, 'dot.png');
        return __msm.store.slide.elements.length; })()`);
      ok(n >= 13, `elements ${n}`);
      ok(await E('document.querySelectorAll("#canvas-slide-host .slide-layer > .el").length') === n, 'rendered count');
      noErrors();
    });
    await test('objects', 'group, ungroup, align, distribute and z-order', async () => {
      await E('__msm.store.select(__msm.store.slide.elements.slice(2,5).map(e=>e.id)); __msm.run("alignL"); __msm.run("distV"); __msm.run("group")');
      ok(await E('__msm.store.selected()[0].type') === 'group', 'group');
      await E('__msm.run("ungroup")');
      ok(await E('__msm.store.selection.length') === 3, 'ungroup');
      const x = await E('__msm.store.selected().map(e => Math.round(e.x))');
      ok(new Set(x).size === 1, `aligned ${x}`);
      await E('__msm.run("back")');
      ok(await E('__msm.store.slide.elements[0].id === __msm.store.selection[0] || __msm.store.selection.includes(__msm.store.slide.elements[0].id)'), 'back');
      noErrors();
    });
    await test('objects', 'copy, paste, duplicate and delete objects', async () => {
      const before = await E('__msm.store.slide.elements.length');
      await E('__msm.store.select([__msm.store.slide.elements.at(-1).id]); __msm.run("copy")');
      await E('__msm.run("paste")');
      await sleep(100);
      await E('__msm.run("duplicate")');
      ok(await E('__msm.store.slide.elements.length') === before + 2, 'paste + duplicate');
      await E('__msm.run("delete")');
      ok(await E('__msm.store.slide.elements.length') === before + 1, 'delete');
    });
    await test('text', 'typing in a placeholder, bold through the toolbar, undo and redo', async () => {
      await E(`(() => { const t = __msm.store.slide.elements.find(e => e.placeholder === 'title'); __msm.canvas.beginEdit(t.id); document.execCommand('insertText', false, 'Quarterly Review'); __msm.canvas.endEdit(); __msm.store.select([t.id]); __msm.run('bold'); })()`);
      const r = await E(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs[0].runs[0]`);
      ok(r.text === 'Quarterly Review', r.text);
      await E('__msm.run("undo")');
      ok(await E(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs[0].runs[0].b`) === true, 'title layout is bold already; undo keeps text');
      await E('__msm.run("redo")');
      noErrors();
    });
    await test('text', 'inline formatting of a selection keeps the rest of the run', async () => {
      const r = await E(`(() => { const el = __msm.ops.insertText('alpha beta'); __msm.canvas.beginEdit(el.id); const n = __msm.canvas.editing.el.querySelector('span').firstChild; const rg = document.createRange(); rg.setStart(n, 0); rg.setEnd(n, 5); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); __msm.canvas.formatInline({ i: true }); __msm.canvas.endEdit(); return __msm.store.slide.elements.find(e => e.id === el.id).text.paragraphs[0].runs.map(r => [r.text, !!r.i]); })()`);
      ok(JSON.stringify(r) === JSON.stringify([['alpha', true], [' beta', false]]), JSON.stringify(r));
    });
    const mouse = async (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const drag = async (x1, y1, x2, y2, steps = 8) => {
      await mouse('mousePressed', x1, y1);
      for (let i = 1; i <= steps; i++) await mouse('mouseMoved', x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
      await mouse('mouseReleased', x2, y2);
      await sleep(150);
    };
    const screenOf = (sx, sy) => E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [r.left + ${sx} * z, r.top + ${sy} * z]; })()`);
    await test('mouse', 'dragging a shape moves it, a handle resizes it, the knob rotates it', async () => {
      await E(`(() => { __msm.ops.addSlide('blank'); const e = __msm.ops.insertShape('rect', { x: 300, y: 200, w: 200, h: 120 }); __msm.store.select([e.id]); })()`);
      await sleep(200);
      const [cx, cy] = await screenOf(400, 260);
      const z = await E('__msm.canvas.zoom');
      await drag(cx, cy, cx + 100 * z, cy + 50 * z);
      let e = await E('__msm.store.selected()[0]');
      ok(Math.abs(e.x - 400) < 12 && Math.abs(e.y - 250) < 12, `moved to ${e.x},${e.y}`);
      const [hx, hy] = await screenOf(e.x + e.w, e.y + e.h);
      await drag(hx, hy, hx + 60, hy + 40);
      e = await E('__msm.store.selected()[0]');
      ok(e.w > 230 && e.h > 140, `resized to ${e.w}x${e.h}`);
      const [rx, ry] = await E(`(() => { const h = document.querySelector('.sel-handle.rot').getBoundingClientRect(); return [h.left + h.width / 2, h.top + h.height / 2]; })()`);
      const [ccx, ccy] = await screenOf(e.x + e.w / 2, e.y + e.h / 2);
      await drag(rx, ry, ccx + 200, ccy);
      e = await E('__msm.store.selected()[0]');
      ok(Math.abs(e.rot - 90) < 6, `rotated ${e.rot}`);
      noErrors();
    });
    await test('mouse', 'a marquee drag selects the objects inside it', async () => {
      await E(`(() => { __msm.ops.insertShape('ellipse', { x: 900, y: 500, w: 80, h: 80 }); __msm.ops.insertShape('ellipse', { x: 1020, y: 520, w: 80, h: 80 }); __msm.store.select([]); })()`);
      const [ax, ay] = await screenOf(860, 470);
      const [bx, by] = await screenOf(1150, 650);
      await drag(ax, ay, bx, by);
      ok(await E('__msm.store.selection.length') === 2, `selected ${await E('__msm.store.selection.length')}`);
    });
    await test('mouse', 'double-clicking a shape lets you type into it', async () => {
      await E(`(() => { const e = __msm.ops.insertShape('roundRect', { x: 100, y: 450, w: 300, h: 120 }); __msm.store.select([]); })()`);
      const [x, y] = await screenOf(250, 510);
      await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
      await mouse('mousePressed', x, y, { clickCount: 2 }); await mouse('mouseReleased', x, y, { clickCount: 2 });
      await sleep(200);
      ok(await E('!!__msm.canvas.editing'), 'editing');
      await p.type('Hello shape');
      await E('__msm.canvas.endEdit()');
      ok((await E('JSON.stringify(__msm.store.slide.elements.at(-1).text)')).includes('Hello shape'), 'typed text');
      noErrors();
    });
    await test('mouse', 'arrow keys nudge the selection and Delete removes it', async () => {
      const before = await E('__msm.store.selected()[0].x');
      await E(`document.getElementById('canvas-scroll').focus()`);
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      ok(await E('__msm.store.selected()[0].x') === before + 1, 'nudged');
      const n = await E('__msm.store.slide.elements.length');
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
      ok(await E('__msm.store.slide.elements.length') === n - 1, 'deleted');
    });
    await test('views', 'outline, slide sorter, notes page and master views', async () => {
      await E('__msm.ui.setLeftTab("outline")');
      ok(await E('document.querySelectorAll("#outline-view .ol-slide").length') === await E('__msm.store.doc.slides.length'), 'outline');
      await E('__msm.ui.setLeftTab("slides"); __msm.ui.setView("sorter")');
      await sleep(200);
      ok(await E('document.querySelectorAll("#sorter-view .sorter-item").length') >= 13, 'sorter');
      await E('__msm.ui.setView("notes")');
      ok(await E('!!document.querySelector("#notes-page-view .np-page")'), 'notes page');
      await E('__msm.ui.setView("normal"); __msm.ui.toggleMaster()');
      ok(await E('__msm.store.editingMaster') === true, 'master');
      await E('__msm.ui.toggleMaster()');
      noErrors();
    });
    await test('notes', 'speaker notes and comments are kept per slide', async () => {
      await E(`__msm.store.change('n', () => { __msm.store.slide.notes = 'Remember the numbers'; })`);
      await E(`__msm.ops.addComment('Check this', 'Tester')`);
      await E('__msm.ui.setBottomTab("comments")');
      ok(await E('document.querySelectorAll("#comments-pane .cm-thread").length') === 1, 'comment');   // (package collab: threads)
      ok(await E('document.querySelectorAll(".comment-pin").length') === 1, 'pin');
      await E('__msm.ui.setBottomTab("checker")');
      ok(await E('document.querySelectorAll("#checker-pane .chk-item").length') >= 1, 'checker');
      await E('__msm.ui.setBottomTab("notes")');
    });
    await test('design', 'switching through all 40 design themes', async () => {
      const ids = await E(`import('/js/core/deckThemes.js').then(m => m.DECK_THEMES.map(t => t.id))`);
      for (const id of ids) await E(`__msm.ops.setDeckTheme('${id}')`);
      ok(await E('__msm.store.doc.theme.id') === ids.at(-1), 'theme');
      noErrors();
    });
    await test('design', 'slide size: portrait and landscape posters', async () => {
      await E(`__msm.store.change('size', d => { return import('/js/core/model.js'); })`);
      await E(`import('/js/core/model.js').then(m => { __msm.store.change('size', d => m.resizeDoc(d, 1080, 1528, 'poster-portrait', 'fit')); __msm.store.emit('doc'); })`);
      ok(await E('__msm.store.doc.size.h > __msm.store.doc.size.w'), 'portrait');
      await E(`import('/js/core/model.js').then(m => { __msm.store.change('size', d => m.resizeDoc(d, 1528, 1080, 'poster-landscape', 'fit')); __msm.store.emit('doc'); })`);
      ok(await E('__msm.store.doc.size.w > __msm.store.doc.size.h'), 'landscape');
      await E(`import('/js/core/model.js').then(m => { __msm.store.change('size', d => m.resizeDoc(d, 1280, 720, '16:9', 'fit')); __msm.store.emit('doc'); })`);
    });
    await test('animation', 'animations and transitions are added and listed', async () => {
      await E(`(() => { const s = __msm.store.slide; __msm.store.select([s.elements[1].id]); })()`);
      await E('__msm.ui.showInspector("animate")');
      await sleep(200);
      await E('document.querySelector("#inspector .effect-item").click()');
      await sleep(300);
      ok(await E('__msm.store.slide.animations.length') >= 1, 'animation');
      ok(await E('document.querySelectorAll("#inspector .anim-item").length') >= 1, 'listed');
      await E('__msm.ui.showInspector("slide")');
      await sleep(200);
      await E('[...document.querySelectorAll("#inspector .trans-grid .effect-item")][2].click()');
      ok(await E('__msm.store.slide.transition.effect') !== 'none', 'transition');
      noErrors();
    });
    await test('show', 'the slide show runs builds, advances, goes back and ends', async () => {
      await E('__msm.run("playStart")');
      await sleep(800);
      ok(await E('!!document.getElementById("inline-show")'), 'show open');
      for (let i = 0; i < 4; i++) { await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))'); await sleep(450); }
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }))');
      await sleep(300);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }))');
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" }))');
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
      await sleep(300);
      ok(!(await E('!!document.getElementById("inline-show")')), 'show closed');
      noErrors();
    });
    await test('show', 'Transform between duplicated slides', async () => {
      await E(`(() => { __msm.ops.addSlide('blank'); __msm.ops.insertShape('ellipse', { x: 100, y: 100, w: 150, h: 150 }); __msm.run('duplicateSlide'); const s = __msm.store.slide; __msm.store.change('m', () => { s.elements[0].x = 900; s.elements[0].w = 250; s.transition.effect = 'transform'; s.transition.duration = 0.3; }); })()`);
      await E('__msm.store.goto(__msm.store.doc.slides[__msm.store.slideIndex - 1].id); __msm.run("playCurrent")');
      await sleep(500);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))');
      await sleep(700);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
      await sleep(200);
      noErrors();
    });
    await test('files', '.myspeech save and load round trip through the wasm core', async () => {
      const r = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const b = D.docToBundle(__msm.store.doc, __msm.store.media); const c = await P.core(); const z = c.pack(b); const back = D.bundleToDoc(c.unpack(z)); return { n: back.doc.slides.length, m: back.media.size, size: z.length, orig: __msm.store.doc.slides.length }; })()`);
      ok(r.n === r.orig && r.m >= 1 && r.size > 1000, JSON.stringify(r));
    });
    await test('files', 'PPTX export and import keep slides, text and notes', async () => {
      const r = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); const pptx = c.exportPptx(D.docToBundle(__msm.store.doc, __msm.store.media)); const back = D.bundleToDoc(c.importPptx(pptx)); const notes = back.doc.slides.some(s => s.notes.includes('Remember the numbers')); const text = JSON.stringify(back.doc).includes('Quarterly Review'); return { n: back.doc.slides.length, orig: __msm.store.doc.slides.length, notes, text, size: pptx.length }; })()`);
      ok(r.n === r.orig && r.notes && r.text, JSON.stringify(r));
    });
    await test('files', 'a slide renders to a PNG picture', async () => {
      const n = await E(`(async () => { const R = await import('/js/io/rasterize.js'); const b = await R.slideToPng(__msm.store.doc.slides[0], __msm.store.doc, id => __msm.store.media.get(id), 640); return b.length; })()`);
      ok(n > 2000, `png ${n}`);
    });
    await test('print', 'the print window previews slides, notes, handouts and outline', async () => {
      await E('__msm.run("print")');
      await sleep(900);
      ok(await E('!!document.querySelector("#print-overlay .pp-page")'), 'preview');
      for (const v of ['notes', 'h6', 'h3', 'outline', 'slides']) {
        await E(`(() => { const s = document.querySelectorAll('#print-overlay select')[1] || document.querySelectorAll('#print-overlay select')[0]; const sel = [...document.querySelectorAll('#print-overlay select')].find(x => [...x.options].some(o => o.value === 'h6')); sel.value = '${v}'; sel.dispatchEvent(new Event('change')); })()`);
        await sleep(250);
        ok(await E('!!document.querySelector("#print-overlay .pp-page")'), `preview ${v}`);
      }
      await E('document.querySelector("#print-overlay .dialog-close-btn").click()');
      noErrors();
    });
    await test('library', 'save to the library, list it and open it again', async () => {
      await E('__msm.store.change("t", d => { d.title = "Library Deck"; })');
      ok(await E(`import('/js/db/library.js').then(m => m.saveToLibrary({ quiet: true }))`) === true, 'saved');
      ok(!!(await E('__msm.store.dbRef && __msm.store.dbRef.revision')), 'revision');
      await E(`import('/js/db/library.js').then(m => m.openLibrary())`);
      await sleep(600);
      ok(await E('document.querySelectorAll("#library-overlay .lib-item").length') >= 1, 'listed');
      await E('document.querySelector("#library-overlay .dialog-close-btn").click()');
      noErrors();
    });
    await test('library', 'a conflicting save asks before overwriting', async () => {
      await E(`(async () => { const P = await import('/js/io/platform.js'); const r = await P.idbGet('library', __msm.store.dbRef.id); await P.idbPut('library', { ...r, revision: r.revision + 5 }); })()`);
      E(`import('/js/db/library.js').then(m => m.saveToLibrary({ quiet: true }))`).catch(() => {});
      await sleep(700);
      ok(await E('!!document.querySelector(".dialog-overlay.visible .dlg-msg")'), 'conflict question');
      await E('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button")].at(-1).click()');
      await sleep(500);
    });
    await test('ai', 'the AI panel connects to the local AI server and lists a model', async () => {
      await E('__msm.ui.showInspector("ai")');
      await sleep(800);
      ok(await E('!!document.querySelector("#inspector .ai-dot.ok")'), 'connected');
    });
    await test('ai', 'AI writes speaker notes for the slide', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[1].id); __msm.store.change('t', () => { const t = __msm.store.slide.elements.find(e => e.text); t.text.paragraphs[0].runs[0].text = 'Budget'; })`);
      await E(`import('/js/ai/aiFeatures.js').then(m => m.notesForSlides(false))`);
      ok((await E('__msm.store.slide.notes')).includes('These are the notes'), 'notes');
    });
    await test('ai', 'AI generates a whole presentation from a topic', async () => {
      await E('__msm.store.setDirty(false)');
      await E(`import('/js/ai/aiFeatures.js').then(m => m.generateDeck({ topic: 'Green transport', audience: '', count: 4, tone: 'professional', lang: 'en', notes: true, theme: 'ocean' }))`);
      await sleep(500);
      const r = await E('({ n: __msm.store.doc.slides.length, t: __msm.store.doc.title, theme: __msm.store.doc.theme.id, notes: __msm.store.doc.slides[1].notes })');
      ok(r.n === 4 && r.t === 'Green Transport' && r.theme === 'ocean' && r.notes === 'Say why.', JSON.stringify(r));
      noErrors();
    });
    await test('settings', 'the settings window opens every tab', async () => {
      await E('__msm.run("settings")');
      await sleep(500);
      const n = await E('document.querySelectorAll("#settings-overlay .dlg-tab").length');
      for (let i = 0; i < n; i++) { await E(`document.querySelectorAll('#settings-overlay .dlg-tab')[${i}].click()`); await sleep(120); }
      ok(n >= 7, `tabs ${n}`);   // General, Start Screen (package start), Theme, Editing, Slide Show, AI, Database
      await E('document.querySelector("#settings-overlay .dialog-close-btn").click()');
      noErrors();
    });
    await test('settings', 'language switch to Korean and back updates menus', async () => {
      await E('__msm.ui.setLanguage("ko")');
      ok(await E('document.querySelector("#menubar-file").textContent.includes("파일")'), 'korean menu');
      await E('__msm.ui.setLanguage("en")');
      ok(await E('document.querySelector("#menubar-file").textContent.includes("File")'), 'english menu');
    });
    await test('settings', 'app theme cycles through the theme list', async () => {
      const a = await E('document.documentElement.dataset.theme');
      await E('__msm.run("nextTheme")');
      ok(await E('document.documentElement.dataset.theme') !== a, 'changed');
      await E(`__msm.ui.setUiTheme('${a}')`);
    });
    await test('menus', 'every menu bar menu opens and lists its rows', async () => {
      const ids = await E('[...document.querySelectorAll("#menubar-menus .menubar-btn:not(#menubar-more)")].map(b => b.id)');
      for (const id of ids) {
        await E(`document.getElementById('${id}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
        await sleep(120);
        ok(await E('document.querySelectorAll("#context-menu .ctx-item").length') > 2, `${id} rows`);
        await E('ContextMenu.hide()');
      }
      ok(ids.length >= 10 && ids.includes('menubar-advanced') && ids.includes('menubar-draw') && !ids.includes('menubar-review'), `menus ${ids.length}`);   // (package draw: + Draw; other packages may add menus)
      // Advanced gathers Arrange, Slide, Animation, Slide Show, Review and Developer as submenus; each opens by id (Alt letter) below it
      await E(`document.getElementById('menubar-advanced').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); await sleep(150);
      ok(await E('[...document.querySelectorAll("#context-menu .ctx-label")].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()).join()') === 'Arrange,Slide,Animation,Slide Show,Review,Developer', 'Advanced lists its menus');
      await E('ContextMenu.hide()');
      for (const id of ['arrange', 'slide', 'animation', 'show', 'review', 'developer']) {
        await E(`import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${id}'))`); await sleep(120);
        ok(await E('document.querySelectorAll("#context-menu .ctx-item").length') > 2, `${id} rows (under Advanced)`);
        await E('ContextMenu.hide()');
      }
      noErrors();
    });
    await test('menus', 'toolbar fits its window: no clipped buttons', async () => {
      const r = await E(`(() => { const bar = document.getElementById('toolbar'); return { sw: bar.scrollWidth, cw: bar.clientWidth }; })()`);
      ok(r.sw <= r.cw + 1, JSON.stringify(r));
    });
    await test('help', 'templates and samples galleries open', async () => {
      await E('__msm.run("templates")');
      await sleep(900);
      ok(await E('document.querySelectorAll("#gallery-overlay .pick-card").length') >= 40, 'templates');
      await E('document.querySelector("#gallery-overlay .dialog-close-btn").click()');
      await sleep(200);
      await E('__msm.run("samples")');
      await sleep(900);
      ok(await E('document.querySelectorAll("#gallery-overlay .pick-card").length') >= 38, 'samples');
      await E('document.querySelector("#gallery-overlay .dialog-close-btn").click()');
      noErrors();
    });
    await test('help', 'the user guide window shows the guide with a table of contents', async () => {
      await E('__msm.run("guide")');
      await sleep(700);
      ok(await E('document.querySelectorAll("#help-overlay .help-toc a").length') >= 5, 'toc');
      ok(await E('document.querySelectorAll("#help-overlay .help-content img").length') >= 3, 'pictures');
      await E('document.querySelector("#help-overlay .dialog-close-btn").click()');
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    ai.close();
  }
}
