// E2E for the 'dnd' package: real drags from outside the page through CDP Input.dispatchDragEvent with
// real files (copies in a scratch folder — never user files): pictures at the drop point, several files
// cascading, every picture format (also through Insert › Picture), SVG, CSV / XLSX → table / chart,
// .docx → slides, PDF / other files → attached-file objects with previews, picture placeholders, the drop
// menu (replace, background, PDF pages, chart), slide-list drops (pictures → slides, a presentation's
// slides inserted at the index), text/html, text/uri-list and plain-text drags, the size warning, undo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';
import { writeCorpus } from '../unit/dnd.fixtures.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__dt = {
  slide() { return __msm.store.slide; },
  els() { return __msm.store.slide.elements; },
  count() { return __msm.store.slide.elements.length; },
  // slide point → client point
  pt(x, y) { const r = __msm.canvas.host.getBoundingClientRect(), z = __msm.canvas.zoom; return { x: r.left + x * z, y: r.top + y * z }; },
  row(i) { const r = document.querySelectorAll('#slides-list .thumb-row[data-id]')[i]?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, top: r.top, bottom: r.bottom, y: r.top + r.height / 2 } : null; },
  menuRow(text) { const rows = [...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length); const hit = rows.find((r) => (r.querySelector('.ctx-label')?.textContent || '').trim() === text); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  menuLabels() { return [...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).map((r) => (r.querySelector('.ctx-label')?.textContent || '').trim()); },
  menuIcons() { return [...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).every((r) => r.querySelector('.ctx-icon svg')); },
  button(text) { const b = [...document.querySelectorAll('button')].filter((x) => x.getClientRects().length).find((x) => x.textContent.trim() === text); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  node(id) { return document.querySelector('#canvas-slide-host .el[data-id="' + id + '"]'); },
  async rendered(id) { const img = this.node(id)?.querySelector('img'); if (!img) return null; if (!img.complete) await img.decode().catch(() => {}); return { w: img.naturalWidth, h: img.naturalHeight }; },
  async mediaSize(id) { const m = __msm.store.media.get(id); if (!m) return null; const b = await createImageBitmap(new Blob([m.data], { type: m.mime })); return { w: b.width, h: b.height, mime: m.mime }; },
};
1`;

export async function run(url, test) {
  const scratch = path.join(os.tmpdir(), `msm-dnd-e2e-${process.pid}`);
  const F = writeCorpus(scratch);
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|preview \S+/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const J = JSON.stringify;
    const drag = async (x, y, data, modifiers = 0) => {
      const d = { items: [], dragOperationsMask: 1, ...data };
      await p.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data: d, modifiers });
      await p.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: d, modifiers });
      await sleep(60);
      const over = await E(`({ shown: document.getElementById('dnd-indicator')?.style.display === 'block', label: document.querySelector('#dnd-indicator .dnd-label')?.textContent || '', over: document.body.dataset.dndOver || '' })`);
      await p.send('Input.dispatchDragEvent', { type: 'drop', x, y, data: d, modifiers });
      return over;
    };
    const dropFiles = async (names, sx, sy, modifiers = 0) => { const c = await E(`__dt.pt(${sx}, ${sy})`); return drag(c.x, c.y, { files: names.map((n) => F[n]) }, modifiers); };
    const waitCount = (n, ms = 20000) => p.waitFor(`__dt.count() === ${n} && !document.querySelector('.dialog-overlay .progress-track')`, ms);
    const pickMenu = async (label) => {
      await p.waitFor(`!!__dt.menuRow(${J(label)})`, 8000);
      ok(await E('__dt.menuIcons()'), 'every drop-menu row has a colored icon');
      const r = await E(`__dt.menuRow(${J(label)})`);
      await p.click(r.x, r.y);
    };
    const blankSlide = async () => { await E(`__msm.ops.addSlide('blank'); 1`); await sleep(150); };

    await test('setup', 'boot and a new blank slide to drop onto', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E(HELPERS);
      await E('__msm.run("new")');
      await p.waitFor('!!__msm.store.doc');
      await blankSlide();
      ok(await E('__dt.count()') === 0, 'blank slide');
      noErrors();
    });

    await test('drop', 'a picture lands centred on the drop point; the indicator shows while dragging', async () => {
      const over = await dropFiles(['red.png'], 400, 300);
      ok(over.shown && over.over === 'slide' && /Insert here/.test(over.label), `indicator ${J(over)}`);
      await waitCount(1);
      const e = await E('__dt.els()[0]');
      ok(e.type === 'image' && e.natW === 200 && e.natH === 100, `image ${e.natW}x${e.natH}`);
      ok(e.x === 300 && e.y === 250 && e.w === 200 && e.h === 100, `placed ${e.x},${e.y} ${e.w}x${e.h}`);
      ok(await E(`document.getElementById('dnd-indicator').style.display`) === 'none', 'indicator hidden after the drop');
      ok(J(await E(`__dt.rendered(${J(e.id)})`)) === J({ w: 200, h: 100 }), 'drawn on the slide');
      ok(await E('__msm.store.selection[0]') === e.id, 'the dropped picture is selected');
    });
    await test('drop', 'several files cascade from the drop point, and one drop is one undo step', async () => {
      await dropFiles(['green.png', 'blue.png'], 700, 400);
      await waitCount(3);
      const [g, bl] = await E('__dt.els().slice(1).map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h, n: e.natW }))');
      ok(g.x === 640 && g.y === 340, `first at the point ${g.x},${g.y}`);
      ok(bl.x === 700 - 40 + 30 && bl.y === 400 - 80 + 30, `second one step lower-right ${bl.x},${bl.y}`);
      await E('__msm.store.undo()');
      ok(await E('__dt.count()') === 1, 'undo removes both');
      await E('__msm.store.redo()');
      ok(await E('__dt.count()') === 3, 'redo brings both back');
    });
    await test('formats', 'every picture format drops as a picture with its own pixel size', async () => {
      await blankSlide();
      const expect = { 'scene.tga': [120, 80], 'scene.pcx': [120, 80], 'scene.ppm': [120, 80], 'scene.dds': [120, 80], 'scene.jxl': [120, 80], 'artwork.psd': [300, 300], 'grey.pgm': [3, 1], 'dxt1.dds': [4, 4], 'tiny.psd': [2, 1],
        'animation.gif': null, 'flower.webp': null, 'photo.avif': null, 'phone.heic': null, 'camera.dng': null, 'scene.ico': null, 'drawing.svg': null };
      let n = 0;
      const bad = [];
      for (const [name, size] of Object.entries(expect)) {
        await dropFiles([name], 200 + (n % 5) * 200, 150 + Math.floor(n / 5) * 150);
        n++;
        try { await waitCount(n, 30000); } catch { bad.push(`${name}: not inserted`); n = await E('__dt.count()'); continue; }
        const e = await E('__dt.els().at(-1)');
        if (e.type !== 'image') { bad.push(`${name}: ${e.type}`); continue; }
        const r = await E(`__dt.rendered(${J(e.id)})`);
        if (!r || !r.w) { bad.push(`${name}: not drawn`); continue; }
        if (size && (e.natW !== size[0] || e.natH !== size[1])) bad.push(`${name}: ${e.natW}x${e.natH} (want ${size})`);
        if (name !== 'drawing.svg' && (r.w !== e.natW || r.h !== e.natH)) bad.push(`${name}: drawn ${r.w}x${r.h} vs ${e.natW}x${e.natH}`);
        const native = /\.(gif|webp|avif|ico|svg)$/.test(name);
        if (!native && !e.original) bad.push(`${name}: original not kept`);
        if (native && name !== 'photo.avif' && e.original) bad.push(`${name}: converted although the webview draws it`);
      }
      ok(!bad.length, bad.join('\n'));
      const gif = await E(`__msm.store.media.get(__dt.els().find((e) => e.name === 'animation').media).mime`);
      ok(gif === 'image/gif', 'the GIF keeps its bytes (animation)');
      noErrors();
    });
    await test('formats', 'SVG keeps the vector and gets a PNG copy for PowerPoint', async () => {
      const e = await E(`__dt.els().find((x) => x.name === 'drawing')`);
      ok(await E(`__msm.store.media.get(${J(e.media)}).mime`) === 'image/svg+xml', 'svg media');
      const png = await E(`__dt.mediaSize(${J(`${e.media}#png`)})`);
      ok(png && png.mime === 'image/png' && png.w > 0, `png copy ${J(png)}`);
      ok(await E(`[...(await import('/js/io/document.js')).usedMedia(__msm.store.doc)].includes(${J(`${e.media}#png`)})`), 'the PNG copy is saved with the document');
    });
    await test('formats', 'Insert › Picture takes the same formats (TGA, PSD, HEIC, multi-page TIFF with a page choice)', async () => {
      await blankSlide();
      const put = async (name) => { const b64 = fs.readFileSync(F[name]).toString('base64'); await E(`(async () => { const b = Uint8Array.from(atob(${J(b64)}), (c) => c.charCodeAt(0)); window.__ins = __msm.files.addImageBytes(b, ${J(name)}); return 1; })()`); };
      for (const [i, name] of ['scene.tga', 'artwork.psd', 'phone.heic'].entries()) { await put(name); await waitCount(i + 1, 30000); }
      const sizes = await E('__dt.els().map((e) => [e.natW, e.natH])');
      ok(J(sizes[0]) === '[120,80]' && J(sizes[1]) === '[300,300]' && sizes[2][0] > 0, J(sizes));
      ok(await E(`__msm.store.slide.elements.length`) === 3, 'three pictures');
      // multi-page TIFF: the page dialog → "All pages"
      await put('pages.tif');
      await p.waitFor(`!!document.getElementById('dnd-tiff-page')`, 15000);
      ok(await E(`document.getElementById('dnd-tiff-page').options.length`) === 3, 'two pages + all');
      await E(`(() => { const s = document.getElementById('dnd-tiff-page'); s.value = 'all'; s.dispatchEvent(new Event('change')); return 1; })()`);
      const okBtn = await E(`__dt.button('OK')`);
      await p.click(okBtn.x, okBtn.y);
      await waitCount(5, 30000);
      const t = await E('__dt.els().slice(3).map((e) => [e.natW, e.natH, !!e.original])');
      ok(t.every((x) => x[0] > 0 && x[2]), `tiff pages ${J(t)}`);
      ok(J(await E(`(await import('/js/io/platform.js')).FILTERS.image[0].extensions.length`)) >= 50, 'the Insert Picture filter lists every extension');
      noErrors();
    });
    await test('files', 'CSV → table, TSV → table, XLSX → table, and the drop menu makes a chart', async () => {
      await blankSlide();
      await dropFiles(['fruit.csv'], 300, 200);
      await waitCount(1);
      let e = await E('__dt.els()[0]');
      ok(e.type === 'table' && e.rows.length === 3 && e.cols.length === 3, `csv table ${e.type}`);
      ok(e.rows[2].cells[0].text.paragraphs[0].runs[0].text === 'Banana "big"', 'quoted cell');
      await dropFiles(['scores.tsv'], 900, 200);
      await waitCount(2);
      await dropFiles(['sales.xlsx'], 640, 500);
      await waitCount(3);
      e = await E('__dt.els()[2]');
      ok(e.type === 'table' && e.rows[1].cells[0].text.paragraphs[0].runs[0].text === 'North & East', 'xlsx table');
      await dropFiles(['sales.xlsx'], 640, 360, 8 /* Shift */);
      await pickMenu('Insert as Chart');
      await waitCount(4);
      e = await E('__dt.els()[3]');
      ok(e.type === 'chart' && J(e.chart.categories) === J(['North & East', 'South']) && e.chart.series.length === 2, `chart ${J(e.chart?.series)}`);
      noErrors();
    });
    await test('files', '.docx and .md become slides after the current one', async () => {
      const n0 = await E('__msm.store.doc.slides.length');
      const idx = await E('__msm.store.slideIndex');
      await dropFiles(['plan.docx'], 640, 360);
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 2}`, 15000);
      const titles = await E(`__msm.store.doc.slides.slice(${idx + 1}, ${idx + 3}).map((s) => s.elements.find((e) => e.placeholder === 'title')?.text.paragraphs[0].runs[0].text)`);
      ok(J(titles) === J(['Quarterly Plan', 'Risks']), `titles ${J(titles)}`);
      const bullets = await E(`__msm.store.doc.slides[${idx + 1}].elements.find((e) => e.placeholder === 'body').text.paragraphs.map((p) => p.runs[0].text)`);
      ok(J(bullets) === J(['Grow sales', 'Hire two people']), `bullets ${J(bullets)}`);
      await E('__msm.store.undo()');
      ok(await E('__msm.store.doc.slides.length') === n0, 'one undo removes both slides');
      await dropFiles(['outline.md'], 640, 360);
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 2}`, 15000);
    });
    await test('files', 'PDF and other files become attached-file objects with a preview card at the drop point', async () => {
      await blankSlide();
      await dropFiles(['document.pdf'], 400, 300);
      await waitCount(1, 30000);
      const a = await E('__dt.els()[0]');
      ok(a.type === 'attachment' && a.fileName === 'document.pdf' && a.fileSize === fs.statSync(F['document.pdf']).size, `attachment ${J(a)}`);
      ok(a.display === 'preview' && a.x === 400 - a.w / 2 && a.y === 300 - a.h / 2, `preview at the point ${a.x},${a.y}`);
      ok(await E(`__msm.store.media.get(${J(a.media)}).data.length`) === a.fileSize, 'the file bytes are in the document');
      const card = await E(`__dt.rendered(${J(a.id)})`);
      ok(card && card.w === 480 && card.h === 400, `card drawn ${J(card)}`);
      // the preview is the first page: lots of white and some dark text pixels inside the preview area
      const ink = await E(`(async () => { const m = __msm.store.media.get(${J(a.preview)}); const bm = await createImageBitmap(new Blob([m.data], { type: 'image/png' })); const c = new OffscreenCanvas(bm.width, bm.height); const g = c.getContext('2d'); g.drawImage(bm, 0, 0); const d = g.getImageData(24, 22, 432, 272).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100) dark++; return dark; })()`);
      ok(ink > 50, `page preview has content (${ink})`);
      await dropFiles(['data.bin', 'report.zip', 'notes.txt'], 800, 300, 8);
      await pickMenu('Insert as Object (Icon / Preview)');
      await waitCount(4, 30000);
      const kinds = await E('__dt.els().slice(1).map((e) => [e.type, e.fileName, e.display])');
      ok(kinds.every((k) => k[0] === 'attachment'), J(kinds));
      ok(kinds.find((k) => k[1] === 'data.bin')[2] === 'icon' && kinds.find((k) => k[1] === 'notes.txt')[2] === 'preview', `icon for unknown, lines for text ${J(kinds)}`);
      // double-click → its menu → Display as Icon
      const id = await E('__dt.els()[0].id');
      const c = await E(`__dt.pt(400, 300)`);
      for (const type of ['mousePressed', 'mouseReleased', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount: type === 'mousePressed' || type === 'mouseReleased' ? 2 : 1 });
      await E(`(() => { const n = __dt.node(${J(id)}); n.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: ${c.x}, clientY: ${c.y} })); return 1; })()`);
      await p.waitFor(`!!__dt.menuRow('Open File') && !!__dt.menuRow('Save a Copy of the File…')`, 8000);
      await pickMenu('Display as Icon');
      await p.waitFor(`__dt.els()[0].display === 'icon'`, 15000);
      noErrors();
    });
    await test('placeholders', 'a picture dropped on an empty picture placeholder fills it (cropped to fill)', async () => {
      await E(`__msm.ops.addSlide('picture-caption'); 1`);
      await sleep(200);
      const ph = await E(`__dt.els().find((e) => e.placeholder === 'picture')`);
      const n = await E('__dt.count()');
      const over = await dropFiles(['red.png'], ph.x + ph.w / 2, ph.y + ph.h / 2);
      ok(over.over === 'placeholder' && /Fill the placeholder/.test(over.label), `indicator ${J(over)}`);
      await p.waitFor(`!!__dt.els().find((e) => e.placeholder === 'picture').media`, 15000);
      const e = await E(`__dt.els().find((e) => e.placeholder === 'picture')`);
      ok(await E('__dt.count()') === n, 'no extra element');
      ok(e.x === ph.x && e.w === ph.w && (e.crop.l > 0 || e.crop.t > 0), `filled and cropped ${J(e.crop)}`);
    });
    await test('menu', 'a drop on a picture asks: Replace Picture swaps the picture and keeps the frame', async () => {
      const e0 = await E(`__dt.els().find((e) => e.placeholder === 'picture')`);
      const over = await dropFiles(['green.png'], e0.x + 20, e0.y + 20);
      ok(over.over === 'picture', 'indicator on the picture');
      await p.waitFor(`!!__dt.menuRow('Replace Picture')`, 8000);
      const labels = await E('__dt.menuLabels()');
      ok(['Insert Here', 'Replace Picture', 'Set as Slide Background', 'Cancel'].every((l) => labels.includes(l)), J(labels));
      await pickMenu('Replace Picture');
      await p.waitFor(`__dt.els().find((e) => e.placeholder === 'picture').media !== ${J(e0.media)}`, 15000);
      const e = await E(`__dt.els().find((e) => e.placeholder === 'picture')`);
      ok(e.x === e0.x && e.w === e0.w && e.natW === 120, 'same frame, new picture');
      // Cancel does nothing
      const n = await E('__dt.count()');
      await dropFiles(['blue.png'], e0.x + 20, e0.y + 20);
      await pickMenu('Cancel');
      await sleep(400);
      ok(await E('__dt.count()') === n, 'cancelled');
    });
    await test('menu', 'Shift-drop: Set as Slide Background, and PDF Each Page as a Picture', async () => {
      await blankSlide();
      await dropFiles(['green.png'], 640, 360, 8);
      await pickMenu('Set as Slide Background');
      await p.waitFor(`__dt.slide().background?.type === 'image'`, 15000);
      ok(await E('__dt.count()') === 0, 'no picture element');
      await dropFiles(['document.pdf'], 640, 360, 8);
      await pickMenu('Each Page as a Picture');
      await waitCount(2, 40000);
      const pg = await E('__dt.els().map((e) => [e.type, e.natW, e.natH])');
      ok(pg.every((x) => x[0] === 'image' && x[1] > 100), J(pg));
      noErrors();
    });
    await test('slide list', 'pictures dropped on the slide list become new slides at that place', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); 1`);
      await sleep(200);
      const ids0 = await E('__msm.store.doc.slides.map((s) => s.id)');
      const r = await E('__dt.row(0)');
      const over = await drag(r.x, r.bottom - 4, { files: [F['red.png'], F['blue.png']] });
      ok(over.over === 'list', 'list indicator');
      await p.waitFor(`__msm.store.doc.slides.length === ${ids0.length + 2}`, 15000);
      const s = await E('__msm.store.doc.slides.map((s) => ({ id: s.id, n: s.elements.length, t: s.elements[0]?.type }))');
      ok(s[0].id === ids0[0] && s[3].id === ids0[1], 'inserted after the first slide');
      ok(s[1].t === 'image' && s[2].t === 'image' && s[1].n === 1, J(s.slice(0, 4)));
      ok(await E('__msm.store.slideId') === s[1].id, 'goes to the first new slide');
      await E('__msm.store.undo()');
      ok(await E('__msm.store.doc.slides.length') === ids0.length, 'one undo step');
    });
    await test('slide list', 'a presentation dropped on the slide list inserts its slides there (Reuse Slides)', async () => {
      // a 3-slide PowerPoint file made by the app itself
      const b64 = await E(`(async () => { const { newDoc, makeSlide } = await import('/js/core/model.js'); const { docToBundle } = await import('/js/io/document.js'); const P = await import('/js/io/platform.js'); const d = newDoc({}); d.slides.push(makeSlide(d, 'title-content'), makeSlide(d, 'blank')); d.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'Reused deck'; const bytes = await P.packBundle(docToBundle(d, new Map()), 'pptx'); let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); })()`);
      fs.writeFileSync(path.join(scratch, 'other.pptx'), Buffer.from(b64, 'base64'));
      const n0 = await E('__msm.store.doc.slides.length');
      const r = await E('__dt.row(1)');
      await drag(r.x, r.top + 4, { files: [path.join(scratch, 'other.pptx')] });
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 3}`, 20000);
      const t = await E(`__msm.store.doc.slides[1].elements.find((e) => e.placeholder === 'title')?.text.paragraphs[0].runs[0].text`);
      ok(t === 'Reused deck', `inserted before slide 2: ${t}`);
      ok(await E('__msm.sessions.count') === 1, 'no new tab');
      noErrors();
    });
    await test('web', 'text/html with <img>, a uri-list image URL, a link and plain text from other programs', async () => {
      await blankSlide();
      const red = fs.readFileSync(F['red.png']).toString('base64');
      let c = await E('__dt.pt(300, 200)');
      await drag(c.x, c.y, { items: [{ mimeType: 'text/html', data: `<img src="data:image/png;base64,${red}">` }, { mimeType: 'text/plain', data: 'img' }] });
      await waitCount(1);
      ok(await E('__dt.els()[0].natW') === 200, 'html <img> → picture');
      c = await E('__dt.pt(900, 200)');
      await drag(c.x, c.y, { items: [{ mimeType: 'text/uri-list', data: `${url}assets/icon.png` }] });
      await waitCount(2, 20000);
      const e2 = await E('__dt.els()[1]');
      ok(e2.type === 'image' && e2.natW > 0, `uri-list image ${e2.type}`);
      c = await E('__dt.pt(300, 550)');
      await drag(c.x, c.y, { items: [{ mimeType: 'text/uri-list', data: 'https://example.com/docs' }, { mimeType: 'text/plain', data: 'https://example.com/docs' }] });
      await waitCount(3);
      const run0 = await E('__dt.els()[2].text.paragraphs[0].runs[0]');
      ok(run0.link === 'https://example.com/docs' && run0.text === 'https://example.com/docs', `link ${J(run0)}`);
      c = await E('__dt.pt(900, 550)');
      await drag(c.x, c.y, { items: [{ mimeType: 'text/plain', data: 'Dropped words\nsecond line' }] });
      await waitCount(4);
      const tx = await E('__dt.els()[3]');
      ok(tx.type === 'text' && tx.text.paragraphs.length === 2 && Math.abs(tx.x + tx.w / 2 - 900) <= 1 && Math.abs(tx.y + tx.h / 2 - 550) <= 1, `text at the point ${tx.x},${tx.y}`);
      noErrors();
    });
    await test('limits', 'a file over the size limit asks first (skip / insert anyway); audio and 3D land at the point', async () => {
      await blankSlide();
      await E(`__msm.settings.set('dndMaxMB', 0.002); 1`);
      await dropFiles(['data.bin'], 640, 360);
      await p.waitFor(`!!__dt.button('Skip Large Files')`, 8000);
      const sk = await E(`__dt.button('Skip Large Files')`);
      await p.click(sk.x, sk.y);
      await sleep(500);
      ok(await E('__dt.count()') === 0, 'skipped');
      await dropFiles(['data.bin'], 640, 360);
      await p.waitFor(`!!__dt.button('Insert Anyway')`, 8000);
      const ia = await E(`__dt.button('Insert Anyway')`);
      await p.click(ia.x, ia.y);
      await waitCount(1);
      await E(`__msm.settings.set('dndMaxMB', 200); 1`);
      // a WAV tone and an STL cube
      const rate = 8000, n = 4000, wav = Buffer.alloc(44 + n * 2);
      wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
      for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i / 4) * 8000), 44 + i * 2);
      fs.writeFileSync(path.join(scratch, 'tone.wav'), wav);
      const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
      const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
      fs.writeFileSync(path.join(scratch, 'cube.stl'), `solid c\n${f.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid c\n`);
      F['tone.wav'] = path.join(scratch, 'tone.wav'); F['cube.stl'] = path.join(scratch, 'cube.stl');
      await dropFiles(['tone.wav'], 200, 200);
      await waitCount(2);
      const au = await E('__dt.els()[1]');
      ok(au.type === 'media' && au.kind === 'audio' && au.x === 200 - au.w / 2 && au.y === 200 - au.h / 2, `audio at the point ${J({ t: au.type, x: au.x, y: au.y })}`);
      await dropFiles(['cube.stl'], 1000, 400);
      await waitCount(3, 30000);
      const m = await E('__dt.els()[2]');
      ok(m.type === 'model3d' && Math.abs(m.x + m.w / 2 - 1000) <= 1, `3D at the point ${m.type} ${m.x}`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close?.();
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* */ }
  }
}
