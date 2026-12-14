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
__msm.canvas.on('drop', (e, at) => { window.__lastAt = at; });   // the slide point under the pointer at the drop (the layout may re-fit between measuring and dropping)   // the slide point the app computed for the last drop
window.__dt = {
  slide() { return __msm.store.slide; },
  els() { return __msm.store.slide.elements; },
  count() { return __msm.store.slide.elements.length; },
  // slide point → client point
  pt(x, y) { const r = __msm.canvas.host.getBoundingClientRect(), z = __msm.canvas.zoom; return { x: r.left + x * z, y: r.top + y * z }; },
  row(i) { const el = document.querySelectorAll('#slides-list .thumb-row[data-id]')[i]; el?.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, top: r.top, bottom: r.bottom, y: r.top + r.height / 2 } : null; },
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
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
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
      await p.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data: d, modifiers });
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
    /** The element's centre is on the drop point (≤ 2 px), and that point is where the test aimed (the canvas may have re-fitted a little). */
    const centred = async (e, sx, sy, what) => {
      const at = await E('window.__lastAt');
      ok(Math.abs(at.x - sx) <= 40 && Math.abs(at.y - sy) <= 40, `${what}: dropped at ${J(at)}, aimed ${sx},${sy}`);
      ok(Math.abs(e.x + e.w / 2 - at.x) <= 2 && Math.abs(e.y + e.h / 2 - at.y) <= 2, `${what}: centre ${e.x + e.w / 2},${e.y + e.h / 2} vs drop ${at.x.toFixed(1)},${at.y.toFixed(1)}`);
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
      ok(Math.abs(e.x - 300) <= 1 && Math.abs(e.y - 250) <= 1 && e.w === 200 && e.h === 100, `placed ${e.x},${e.y} ${e.w}x${e.h}`);
      await centred(e, 400, 300, 'picture');
      ok(await E(`document.getElementById('dnd-indicator').style.display`) === 'none', 'indicator hidden after the drop');
      ok(J(await E(`__dt.rendered(${J(e.id)})`)) === J({ w: 200, h: 100 }), 'drawn on the slide');
      ok(await E('__msm.store.selection[0]') === e.id, 'the dropped picture is selected');
    });
    await test('drop', 'several files cascade from the drop point, and one drop is one undo step', async () => {
      await dropFiles(['green.png', 'blue.png'], 700, 400);
      await waitCount(3);
      const [g, bl] = await E('__dt.els().slice(1).map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h, n: e.natW }))');
      ok(Math.abs(g.x - 640) <= 1 && Math.abs(g.y - 340) <= 1, `first at the point ${g.x},${g.y}`);
      ok(bl.x - g.x === 30 - (80 - 120) / 2 && bl.y - g.y === 30 - (160 - 120) / 2, `second one step lower-right ${bl.x},${bl.y}`);
      await E('__msm.store.undo()');
      ok(await E('__dt.count()') === 1, 'undo removes both');
      await E('__msm.store.redo()');
      ok(await E('__dt.count()') === 3, 'redo brings both back');
    });
    await test('formats', 'every picture format drops as a picture with its own pixel size', async () => {
      const expect = { 'scene.tga': [120, 80], 'scene.pcx': [120, 80], 'scene.ppm': [120, 80], 'scene.dds': [120, 80], 'scene.jxl': [120, 80], 'artwork.psd': [300, 300], 'grey.pgm': [3, 1], 'dxt1.dds': [4, 4], 'tiny.psd': [2, 1], 'shapes.emf': [202, 101], 'red.wmf': [96, 48],
        'animation.gif': null, 'flower.webp': null, 'photo.avif': null, 'phone.heic': null, 'camera.dng': null, 'scene.ico': null, 'drawing.svg': null };
      const bad = [];
      for (const [name, size] of Object.entries(expect)) {
        await blankSlide();   // each on its own slide (a drop on a picture would ask first)
        await dropFiles([name], 640, 360);
        try { await waitCount(1, 30000); } catch { bad.push(`${name}: not inserted`); continue; }
        const e = await E('__dt.els()[0]');
        if (e.type !== 'image') { bad.push(`${name}: ${e.type}`); continue; }
        const r = await E(`__dt.rendered(${J(e.id)})`);
        if (!r || !r.w) { bad.push(`${name}: not drawn`); continue; }
        if (size && (e.natW !== size[0] || e.natH !== size[1])) bad.push(`${name}: ${e.natW}x${e.natH} (want ${size})`);
        const k = /\.(emf|wmf)$/.test(name) ? 2 : 1;   // metafiles are drawn at twice their size, for sharpness
        if (name !== 'drawing.svg' && (r.w !== e.natW * k || r.h !== e.natH * k)) bad.push(`${name}: drawn ${r.w}x${r.h} vs ${e.natW}x${e.natH}`);
        const native = /\.(gif|webp|avif|ico|svg)$/.test(name);
        if (!native && !e.original) bad.push(`${name}: original not kept`);
        if (native && name !== 'photo.avif' && e.original) bad.push(`${name}: converted although the webview draws it`);
        if (/\.(emf|wmf)$/.test(name)) {   // web: drawn by rtf.js EMFJS / WMFJS — red where the metafile paints red
          const px = await E(`(async () => { const m = __msm.store.media.get(${J(e.media)}); const bm = await createImageBitmap(new Blob([m.data], { type: m.mime })); const c = new OffscreenCanvas(bm.width, bm.height); const g = c.getContext('2d'); g.drawImage(bm, 0, 0); const d = g.getImageData(0, 0, bm.width, bm.height).data; let red = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 3] > 200) red++; return red / (bm.width * bm.height); })()`);
          if (!(px > 0.3)) bad.push(`${name}: red share ${px}`);
        }
      }
      ok(!bad.length, bad.join('\n'));
      const gif = await E(`__msm.store.media.get(__msm.store.doc.slides.flatMap((s) => s.elements).find((e) => e.name === 'animation').media).mime`);
      ok(gif === 'image/gif', 'the GIF keeps its bytes (animation)');
      noErrors();
    });
    await test('formats', 'SVG keeps the vector and gets a PNG copy for the PPTX file', async () => {
      const e = await E(`__dt.els().find((x) => x.name === 'drawing')`);   // the last format slide
      ok(await E(`__msm.store.media.get(${J(e.media)}).mime`) === 'image/svg+xml', 'svg media');
      const png = await E(`__dt.mediaSize(${J(`${e.media}#png`)})`);
      ok(png && png.mime === 'image/png' && png.w > 0, `png copy ${J(png)}`);
      ok(await E(`(async () => [...(await import('/js/io/document.js')).usedMedia(__msm.store.doc)].includes(${J(`${e.media}#png`)}))()`), 'the PNG copy is saved with the document');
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
      ok(await E(`import('/js/io/platform.js').then((m) => m.FILTERS.image[0].extensions.length)`) >= 50, 'the Insert Picture filter lists every extension');
      noErrors();
    });
    await test('formats', 'pictures the webview cannot draw inside an opened file (TGA here; EMF / WMF / TIFF the same way) get a display copy, the original kept', async () => {
      const tga = fs.readFileSync(F['scene.tga']).toString('base64');
      const r = await E(`(async () => {
        const { newDoc, makeElement } = await import('/js/core/model.js'); const { docToBundle } = await import('/js/io/document.js'); const P = await import('/js/io/platform.js');
        const d = newDoc({}); const bytes = Uint8Array.from(atob(${J(tga)}), (c) => c.charCodeAt(0));
        d.media.mT = { mime: 'image/x-tga', name: 'scene.tga' };
        d.slides[0].elements.push(makeElement('image', { id: 'eT', media: 'mT', x: 10, y: 10, w: 120, h: 80 }));
        const file = await P.packBundle(docToBundle(d, new Map([['mT', { mime: 'image/x-tga', name: 'scene.tga', data: bytes }]])), 'myspeech');
        const tabs = __msm.sessions.count;
        await __msm.files.openBytes(file, 'with-tga.spch');
        const e = __msm.store.doc.slides[0].elements.find((x) => x.id === 'eT');
        const shown = __msm.store.media.get(e.media), orig = __msm.store.media.get(e.original);
        const out = { tabs: __msm.sessions.count - tabs, shown: shown?.mime, orig: orig?.mime, origLen: orig?.data.length, len: bytes.length, used: [...(await import('/js/io/document.js')).usedMedia(__msm.store.doc)].includes(e.original) };
        await __msm.files.closeTab(__msm.sessions.active);
        return out; })()`);
      ok(r.tabs === 1 && r.shown === 'image/png' && r.orig === 'image/x-tga' && r.origLen === r.len && r.used, J(r));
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
      ok(a.type === 'attachment' && a.display === 'preview' && a.fileName === 'document.pdf' && a.fileSize === fs.statSync(F['document.pdf']).size, `attachment ${J(a)}`);
      ok(a.display === 'preview' && Math.abs(a.x - (400 - a.w / 2)) <= 1 && Math.abs(a.y - (300 - a.h / 2)) <= 1, `preview at the point ${a.x},${a.y}`);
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
      ok(await E(`!!__dt.node(${J(id)})`), 'attachment on the slide');
      for (const [type, clickCount] of [['mousePressed', 1], ['mouseReleased', 1], ['mousePressed', 2], ['mouseReleased', 2]]) await p.send('Input.dispatchMouseEvent', { type, x: c.x, y: c.y, button: 'left', clickCount });
      await p.waitFor(`!!__dt.menuRow('Open File') && !!__dt.menuRow('Save a Copy of the File…')`, 8000);
      await pickMenu('Display as Icon');
      await p.waitFor(`__dt.els()[0].display === 'icon'`, 15000);
      noErrors();
    });
    await test('files', 'PPTX round trip: attachments become OLE Package objects, converted EMF pictures go out as the EMF original', async () => {
      const r = await E(`(async () => {
        const { docToBundle } = await import('/js/io/document.js'); const P = await import('/js/io/platform.js');
        const all = __msm.store.doc.slides.flatMap((s) => s.elements);
        const att = all.find((e) => e.type === 'attachment' && e.fileName === 'document.pdf');
        const emf = all.find((e) => e.type === 'image' && e.name === 'shapes');
        const pdfLen = __msm.store.media.get(att.media).data.length;
        const bytes = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media), 'pptx');
        const { readZip } = await import('/js/io/zip.js'); const z = await readZip(bytes);
        const names = [...z.keys()];
        await __msm.files.openBytes(bytes, 'round.pptx');
        const back = __msm.store.doc.slides.flatMap((s) => s.elements);
        const a2 = back.find((e) => e.id === att.id), p2 = back.find((e) => e.id === emf.id);
        const out = { ole: names.filter((n) => n.startsWith('ppt/embeddings/oleObject') && n.endsWith('.bin')).length, emfPart: names.some((n) => n.startsWith('ppt/media/') && n.endsWith('.emf')),
          att: a2 && { type: a2.type, len: __msm.store.media.get(a2.media)?.data.length, pdfLen, preview: !!__msm.store.media.get(a2.preview) },
          pic: p2 && { shown: __msm.store.media.get(p2.media)?.mime, orig: __msm.store.media.get(p2.original)?.mime } };
        await __msm.files.closeTab(__msm.sessions.active);
        return out; })()`);
      ok(r.ole >= 3 && r.emfPart, `package ${J(r)}`);
      ok(r.att?.type === 'attachment' && r.att.len === r.att.pdfLen && r.att.preview, `attachment back ${J(r.att)}`);
      ok(r.pic?.shown === 'image/png' && r.pic.orig === 'image/x-emf', `EMF picture back ${J(r.pic)}`);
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
      // a 3-slide PPTX file made by the app itself
      const b64 = await E(`(async () => { const { newDoc, makeSlide } = await import('/js/core/model.js'); const { docToBundle } = await import('/js/io/document.js'); const P = await import('/js/io/platform.js'); const d = newDoc({}); d.slides.push(makeSlide(d, 'title-content'), makeSlide(d, 'blank')); d.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'Reused deck'; const bytes = await P.packBundle(docToBundle(d, new Map()), 'pptx'); let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); })()`);
      fs.writeFileSync(path.join(scratch, 'other.pptx'), Buffer.from(b64, 'base64'));
      F['other.pptx'] = path.join(scratch, 'other.pptx');
      // a tall slide list (the shape tools section folded), so the drop point is not in the list's auto-scroll edge
      await E(`(window.__cliplib?.stack()?.setFolded('shapes', true), 1)`); await sleep(250);
      const n0 = await E('__msm.store.doc.slides.length');
      const tabs0 = await E('__msm.sessions.count');
      const r = await E('__dt.row(1)');
      await drag(r.x, r.top + 4, { files: [path.join(scratch, 'other.pptx')] });
      // a busy machine can lose a synthetic drag (the drop lands before the row is hit-tested): one more try
      try { await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 3}`, 8000); } catch { const r2 = await E('__dt.row(1)'); await drag(r2.x, r2.top + 4, { files: [path.join(scratch, 'other.pptx')] }); }
      try { await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 3}`, 20000); } catch { throw new Error(`not inserted: ${J(await E(`(async () => ({ n: __msm.store.doc.slides.length, n0: ${n0}, tabs: __msm.sessions.count, at: document.elementFromPoint(${r.x}, ${r.top + 4})?.className, dlg: [...document.querySelectorAll(".dlg-msg")].map((d) => d.textContent), toast: document.getElementById("toast-host")?.textContent, menu: __dt.menuLabels() }))()`))}`); }
      const t = await E(`__msm.store.doc.slides[1].elements.find((e) => e.placeholder === 'title')?.text.paragraphs[0].runs[0].text`);
      ok(t === 'Reused deck', `inserted before slide 2: ${t}`);
      ok(await E('__msm.sessions.count') === tabs0, 'no new tab');
      await E(`(window.__cliplib?.stack()?.setFolded('shapes', false), 1)`);
      noErrors();
    });
    await test('menu', 'a presentation dropped on the slide opens in a new tab; Shift-drop offers Insert Slides there', async () => {
      const tabs0 = await E('__msm.sessions.count');
      const n0 = await E('__msm.store.doc.slides.length');
      await dropFiles(['other.pptx'], 640, 360, 8);
      const labels = (await p.waitFor(`__dt.menuLabels().length > 2 && __dt.menuLabels()`, 8000));
      ok(labels.includes('Open as New Document') && labels.includes('Insert Slides (Reuse Slides)'), J(labels));
      await pickMenu('Insert Slides (Reuse Slides)');
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 3}`, 20000);
      ok(await E('__msm.sessions.count') === tabs0, 'same tab');
      await dropFiles(['other.pptx'], 640, 360);
      await p.waitFor(`__msm.sessions.count === ${tabs0 + 1}`, 20000);
      ok(await E('__msm.store.doc.slides.length') === 3, 'the dropped file is the active tab');
      await E(`(async () => { __msm.sessions.activate(__msm.sessions.list[${tabs0 - 1}]); await __msm.ui.showHome(false); return 1; })()`);
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 3}`, 8000);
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
      ok(tx.type === 'text' && tx.text.paragraphs.length === 2 && Math.abs(tx.x + tx.w / 2 - 900) <= 2 && tx.y <= 550 && tx.y + tx.h >= 550, `text at the point ${J({ t: tx.type, n: tx.text?.paragraphs.length, x: tx.x, y: tx.y, w: tx.w, h: tx.h })}`);
      noErrors();
    });
    await test('formats', 'Change Picture takes every format too (TGA, EMF): same frame, display copy + original', async () => {
      await blankSlide();
      await dropFiles(['red.png'], 640, 360);
      await waitCount(1);
      const e0 = await E('__dt.els()[0]');
      await E(`__msm.store.select([${J(e0.id)}]); 1`);
      for (const [name, mime] of [['scene.tga', 'image/x-tga'], ['shapes.emf', 'image/x-emf']]) {
        const b64 = fs.readFileSync(F[name]).toString('base64');
        await E(`(async () => { const b = Uint8Array.from(atob(${J(b64)}), (c) => c.charCodeAt(0)); await (await import('/js/pictures/picUI.js')).changePictureBytes(__dt.els()[0], b, ${J(name)}); return 1; })()`);
        const e = await E('__dt.els()[0]');
        const m = await E(`({ shown: __msm.store.media.get(${J(e.media)})?.mime, orig: __msm.store.media.get(${J(e.original)})?.mime })`);
        ok(e.x === e0.x && e.w === e0.w && e.h === e0.h && m.shown === 'image/png' && m.orig === mime && e.natW > 0, `${name}: ${J({ m, natW: e.natW, x: e.x })}`);
        ok(J(await E(`__dt.rendered(${J(e.id)})`)) === J({ w: (await E(`__dt.mediaSize(${J(e.media)})`)).w, h: (await E(`__dt.mediaSize(${J(e.media)})`)).h }), `${name} drawn`);
      }
      noErrors();
    });
    await test('media', 'a dropped video lands at the drop point with a poster frame and plays in the editor', async () => {
      await blankSlide();
      const b64 = await E(`(async () => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d');
        const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }); const chunks = []; let size = 0;
        rec.ondataavailable = (e) => { if (e.data.size) { chunks.push(e.data); size += e.data.size; } }; rec.start(200);
        for (let i = 0; i < 200 && size < 2000; i++) { g.fillStyle = '#000'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 50)); }
        const t0 = performance.now(); while (performance.now() - t0 < 2000) { const k = (performance.now() - t0) / 2000; g.fillStyle = 'hsl(' + Math.round(k * 300) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 30)); }
        await new Promise((r) => { rec.onstop = r; rec.stop(); });
        const u8 = new Uint8Array(await new Blob(chunks).arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); })()`);
      F['clip.webm'] = path.join(scratch, 'clip.webm');
      fs.writeFileSync(F['clip.webm'], Buffer.from(b64, 'base64'));
      await dropFiles(['clip.webm'], 500, 300);
      await waitCount(1, 30000);
      const v = await E('__dt.els()[0]');
      ok(v.type === 'media' && v.kind === 'video' && v.poster, `video ${J({ t: v.type, poster: !!v.poster })}`);
      ok(v.natW === 320 && v.natH === 180 && v.w === 320 && v.h === 180, `the video's own frame size ${v.w}x${v.h} (${v.natW}x${v.natH})`);
      await centred(v, 500, 300, 'video');
      const poster = await E(`__dt.mediaSize(${J(v.poster)})`);
      ok(poster && poster.w === 320, `poster ${J(poster)}`);
      await E(`__msm.store.select([${J(v.id)}]); __msm.canvas.drawOverlay(); 1`);
      await sleep(300);
      const bar = await E(`(() => { const b = document.querySelector('.media-bar-editor .mb-play'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      ok(bar, 'the editor playback bar');
      await p.click(bar.x, bar.y);
      await p.waitFor(`(() => { const x = document.querySelector('#canvas-slide-host [data-media-el="${v.id}"]'); return x && !x.paused && x.currentTime > 0; })()`, 8000);
      await E('__msm.store.undo()');
      ok(await E('__dt.count()') === 0, 'one undo removes the video (with its poster step)');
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
      ok(au.type === 'media' && au.kind === 'audio', `audio ${au.type}`);
      await centred(au, 200, 200, 'audio');
      await dropFiles(['cube.stl'], 1000, 400);
      await waitCount(3, 30000);
      const m = await E('__dt.els()[2]');
      ok(m.type === 'model3d', `3D ${m.type}`);
      await centred(m, 1000, 400, '3D model');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close?.();
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* */ }
  }
}
