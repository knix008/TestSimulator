// E2E for the package "limits" (closing the user guide's "Good to know and limits" items):
// vector XPS / OpenXPS export (checked with Windows' own XPS reader when present), Paste Options ›
// Embed as an embedded presentation object, diagram graphic assistants placed beside their parent,
// Showcase transitions → the closest standard PPTX transition, New Window as a full editing window on
// the same document (shared undo, own selection, live sync through the main window's store).
import { launch, page, sleep } from './cdp.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-limits-'));
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, showStart: false, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const press = async (x, y, clickCount = 1) => {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount });
      await sleep(60);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount });
    };

    await test('setup', 'the page starts with a new document', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000).catch((e) => { throw new Error(`${e.message} ${p.errors.join(' | ')}`); });
      await sleep(400);
      if (!(await E('!!__msm.store.doc'))) { await E('__msm.run("new")'); await p.waitFor('!!__msm.store.doc', 8000); }
      await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((b) => b.click()); 1');
      noErrors();
    });

    await test('xps', '[F:LIM-002] XPS export writes vector pages: Path geometry, Glyphs text in embedded obfuscated fonts, pictures as ImageBrush', async () => {
      // fonts are handed in (the web page cannot read system font files without a permission prompt)
      const fontsDir = process.platform === 'win32' ? 'C:/Windows/Fonts' : null;
      const fontFiles = fontsDir ? [['Arial', 'arial.ttf'], ['Arial', 'arialbd.ttf'], ['Malgun Gothic', 'malgun.ttf'], ['Segoe UI', 'segoeui.ttf']].filter(([, f]) => fs.existsSync(path.join(fontsDir, f))) : [];
      const fontsB64 = fontFiles.map(([family, f]) => ({ family, b64: fs.readFileSync(path.join(fontsDir, f)).toString('base64') }));
      await E(`window.__xpsFonts = ${JSON.stringify(fontsB64)}; 1`);
      const r = await E(`(async () => {
        const X = await import('./js/limits/xpsVector.js');
        const fonts = window.__xpsFonts.map((f) => ({ family: f.family, bytes: Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0)) }));
        X.setXpsFontSource(async (fams) => fonts.filter((f) => fams.some((x) => x.toLowerCase() === f.family.toLowerCase())));
        const { makeElement, textBody, paragraph } = await import('./js/core/model.js');
        const st = __msm.store;
        // a red-dot PNG picture
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
        const mid = st.addMedia(png, 'image/png', 'dot.png');
        st.change('xps test', (d) => {
          const s = st.slide;
          s.elements.push(makeElement('shape', { shape: 'roundRect', x: 60, y: 60, w: 300, h: 160, fill: { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: '#ff0000' }, { pos: 1, color: '#0000ff' }] }, line: { color: '#000000', width: 3, dash: 'dash', head: 'none', tail: 'none' }, text: textBody([paragraph('Vector XPS', {}, { size: 28, font: 'Arial', color: '#ffffff' })]) }));
          s.elements.push(makeElement('text', { x: 420, y: 60, w: 600, h: 120, text: textBody([paragraph('안녕하세요 XPS', {}, { size: 32, font: 'Malgun Gothic', color: '#111111', b: true })]) }));
          s.elements.push(makeElement('image', { x: 60, y: 300, w: 200, h: 200, media: mid }));
          s.elements.push(makeElement('shape', { shape: 'ellipse', x: 420, y: 300, w: 220, h: 160, fill: { type: 'solid', color: '#22c55e' }, line: { color: '#14532d', width: 2, dash: 'solid', head: 'none', tail: 'none' }, text: null }));
        });
        const ex = await import('./js/designfile/exportsMore.js');
        const bytes = await ex.xpsBytes([st.slide], {});
        const oxps = await ex.xpsBytes([st.slide], { open: true });
        let b = ''; for (let i = 0; i < bytes.length; i += 0x8000) b += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        let o = ''; for (let i = 0; i < oxps.length; i += 0x8000) o += String.fromCharCode(...oxps.subarray(i, i + 0x8000));
        return { xps: btoa(b), oxps: btoa(o) };
      })()`);
      const xpsPath = path.join(out, 'vector.xps');
      fs.writeFileSync(xpsPath, Buffer.from(r.xps, 'base64'));
      fs.writeFileSync(path.join(out, 'vector.oxps'), Buffer.from(r.oxps, 'base64'));
      // structure: page markup and parts (read with the page's own unzip)
      const parts = await E(`(async () => {
        const { readZip } = await import('./js/io/zip.js');
        const files = await readZip(Uint8Array.from(atob(${JSON.stringify(r.xps)}), (c) => c.charCodeAt(0)));
        const dec = new TextDecoder();
        const names = [...files.keys()];
        const page = dec.decode(files.get('Documents/1/Pages/1.fpage'));
        const rels = dec.decode(files.get('Documents/1/Pages/_rels/1.fpage.rels'));
        const ct = dec.decode(files.get('[Content_Types].xml'));
        return { names, page, rels, ct };
      })()`);
      fs.writeFileSync(path.join(out, 'page1.fpage.xml'), parts.page);
      ok(/<Glyphs [^>]*UnicodeString="Vector XPS"/.test(parts.page), `shape text is Glyphs (see ${out})`);
      ok(/<Glyphs [^>]*UnicodeString="안녕하세요 XPS"/.test(parts.page) || /UnicodeString="안녕하세요"/.test(parts.page), 'Korean text is Glyphs');
      ok(/<LinearGradientBrush/.test(parts.page), 'gradient fill is a LinearGradientBrush');
      ok(/StrokeDashArray=/.test(parts.page), 'dashed outline');
      ok(/<ImageBrush ImageSource="\/Documents\/1\/Resources\/Images\//.test(parts.page), 'picture as ImageBrush');
      ok(!/Images\/1\.png" Viewbox="0,0,\d+,\d+" ViewboxUnits="Absolute" Viewport="0,0,/.test(parts.page), 'not one picture of the whole slide');
      const fontParts = parts.names.filter((n) => /Resources\/Fonts\/[0-9A-F-]{36}\.odttf$/.test(n));
      ok(fontParts.length >= 2, `obfuscated font parts: ${parts.names.join(', ')}`);
      ok(/Extension="odttf" ContentType="application\/vnd.ms-package.obfuscated-opentype"/.test(parts.ct), 'odttf content type');
      for (const f of fontParts) ok(parts.rels.includes(`/${f}`), `page requires ${f}`);
      // OpenXPS: the same vector page in the ECMA-388 namespace
      const ox = await E(`(async () => { const { readZip } = await import('./js/io/zip.js'); const z = await readZip(Uint8Array.from(atob(${JSON.stringify(r.oxps)}), (c) => c.charCodeAt(0))); return new TextDecoder().decode(z.get('Documents/1/Pages/1.fpage')); })()`);
      ok(/xmlns="http:\/\/schemas.openxps.org\/oxps\/v1.0"/.test(ox) && /<Glyphs /.test(ox), 'OpenXPS vector page');
      // Windows' own XPS reader: every page opens, the Glyphs read back as text (fonts de-obfuscated), renders
      if (process.platform === 'win32') {
        const ps = spawnSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'xps-check.ps1'), '-Xps', xpsPath, '-OutDir', out], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
        const line = (ps.stdout || '').trim().split(/\r?\n/).pop();
        let res = null;
        try { res = JSON.parse(line); } catch { throw new Error(`xps-check: ${ps.stdout}\n${ps.stderr}`); }
        ok(res.ok, `Windows XPS reader: ${res.error}`);
        const pg = Array.isArray(res.pages) ? res.pages[0] : res.pages;
        ok(pg.glyphs >= 2 && /Vector XPS/.test(pg.text) && /안녕하세요/.test(pg.text), `glyphs read back: ${pg.glyphs} "${pg.text}"`);
        ok(pg.paths >= 3 && pg.imageBrushes >= 1, `paths ${pg.paths}, image brushes ${pg.imageBrushes}`);
        ok(fs.statSync(pg.png).size > 2000, 'page rendered');
      }
      noErrors();
    });

    await test('embed', '[F:LIM-004] Paste Options › Embed makes an embedded presentation object (a one-slide .pptx shown as its slide picture); double-click opens it in a new tab', async () => {
      await E('__msm.run("newSlide"); 1');
      await E(`(async () => { const { makeElement, textBody, paragraph } = await import('./js/core/model.js'); __msm.store.change('embed seed', () => { __msm.store.slide.elements.push(makeElement('shape', { id: 'embA', shape: 'ellipse', x: 200, y: 150, w: 240, h: 160, fill: { type: 'solid', color: '#f97316' }, text: textBody([paragraph('Embed me', {}, { size: 24 })]) })); }); __msm.store.select(['embA']); return 1; })()`);
      await E('document.activeElement?.blur?.(); 1');
      await p.key('c', 'KeyC', 2);
      await sleep(200);
      await p.key('v', 'KeyV', 2);
      await p.waitFor('!!document.getElementById("tm-paste-options")', 5000);
      const r = await E('(() => { const b = document.getElementById("tm-paste-options").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()');
      await press(r.x, r.y);
      await p.waitFor('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].some((x) => x.textContent.trim() === "Embed")', 5000);
      const row = await E('(() => { const it = [...document.querySelectorAll("#context-menu .ctx-item")].find((x) => x.querySelector(".ctx-label")?.textContent.trim() === "Embed"); const b = it.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()');
      await press(row.x, row.y);
      await p.waitFor('__msm.store.slide.elements.some((e) => e.type === "attachment" && e.embedKind === "presentation")', 8000);
      const info = await E(`(() => { const e = __msm.store.slide.elements.find((x) => x.embedKind === 'presentation'); const m = __msm.store.media.get(e.media), pv = __msm.store.media.get(e.preview); return { id: e.id, pk: m.data[0] === 0x50 && m.data[1] === 0x4b, mime: m.mime, pv: pv.mime, w: e.w, h: e.h, name: e.fileName }; })()`);
      ok(info.pk && /presentationml/.test(info.mime), 'the object holds a .pptx');
      ok(info.pv === 'image/png' && Math.abs(info.w - 240) < 2 && Math.abs(info.h - 160) < 2, `shown as the picture of its slide, at the objects' size: ${JSON.stringify(info)}`);
      // the embedded presentation itself: one slide holding the shape
      const inner = await E(`(async () => { const e = __msm.store.slide.elements.find((x) => x.embedKind === 'presentation'); const P = await import('./js/io/platform.js'); const { bundleToDoc } = await import('./js/io/document.js'); const b = await P.openDocumentBytes(__msm.store.media.get(e.media).data, 'x.pptx'); const { doc } = bundleToDoc(b); return { n: doc.slides.length, w: doc.size.w, text: JSON.stringify(doc.slides[0].elements).includes('Embed me') }; })()`);
      ok(inner.n === 1 && inner.text && Math.round(inner.w) === 240, `embedded deck ${JSON.stringify(inner)}`);
      // double-click on the slide → its presentation opens in a new tab
      const tabs0 = await E('__msm.sessions.count');
      const c = await E(`(() => { const el = document.querySelector('#canvas-slide-host .el[data-id="${info.id}"]'); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      await press(c.x, c.y);
      await sleep(80);
      await press(c.x, c.y, 2);
      await p.waitFor(`__msm.sessions.count === ${tabs0 + 1}`, 8000);
      ok(await E('JSON.stringify(__msm.store.doc.slides[0].elements).includes("Embed me")'), 'the new tab shows the embedded presentation');
      await E('__msm.sessions.activate(__msm.sessions.list[0]); 1');
      noErrors();
    });

    await test('diagram', '[F:LIM-003] Diagram Graphic Design › Add Assistant puts the assistant beside its parent (not as a child box), and the PPTX file has an asst point with the Organization Chart layout', async () => {
      const ids = await E(`(async () => {
        const { buildDiagram } = await import('./js/extras/diagram.js');
        const g = buildDiagram('orgChart', [{ text: 'Boss', level: 0 }, { text: 'Team A', level: 1 }, { text: 'Team B', level: 1 }], { x: 100, y: 60, w: 900, h: 520 });
        __msm.store.change('sa seed', () => __msm.store.slide.elements.push(g));
        const root = g.children.find((c) => c.saItem === 0);
        __msm.store.select([root.id]);
        return { g: g.id };
      })()`);
      await E('__msm.run("saAddAssistant"); 1');
      await sleep(300);
      const lay = await E(`(() => {
        const g = __msm.store.slide.elements.find((e) => e.diagram && e.diagram.kind === 'hierarchy');
        const box = (t) => g.children.find((c) => c.saItem != null && (c.text?.paragraphs?.[0]?.runs?.[0]?.text || '').trim() === t);
        const asst = g.children.find((c) => c.saAssistant);
        const boss = box('Boss'), a = box('Team A');
        return { assist: g.diagram.assist, asst: asst && { x: asst.x, y: asst.y, w: asst.w, h: asst.h, dash: asst.line?.dash }, boss: { x: boss.x, y: boss.y, w: boss.w, h: boss.h }, a: { y: a.y } };
      })()`);
      ok(lay.assist?.length === 1 && lay.asst, `assistant node: ${JSON.stringify(lay)}`);
      ok(lay.asst.y > lay.boss.y + lay.boss.h - 1 && lay.a.y > lay.asst.y + lay.asst.h - 1, 'assistant row between the parent and the other children');
      const line = lay.boss.x + lay.boss.w / 2;
      ok(lay.asst.x + lay.asst.w <= line + 1 || lay.asst.x >= line - 1, 'beside the parent line');
      ok(lay.asst.dash !== 'dash', 'a normal box');
      // the PPTX file (core in the page)
      const xml = await E(`(async () => {
        const { docToBundle } = await import('./js/io/document.js'); const F = await import('./js/io/formats.js'); const P = await import('./js/io/platform.js'); const { readZip } = await import('./js/io/zip.js');
        const bytes = await P.packBundle(docToBundle(await F.forExport(__msm.store.doc), __msm.store.media), 'pptx');
        const z = await readZip(bytes); const dec = new TextDecoder();
        const names = [...z.keys()].filter((n) => n.startsWith('ppt/diagrams/data') && n.endsWith('.xml'));
        return names.map((n) => dec.decode(z.get(n))).join(' ');
      })()`);
      ok(/type="asst"/.test(xml) && /layout\/orgChart1/.test(xml), 'asst point + Organization Chart layout');
      noErrors();
      void ids;
    });

    await test('fonts', '[F:LIM-009] a dropped font file is kept in the document (embedded fonts) in the same undo step as the drop, and comes back with the saved file', async () => {
      const ttf = ['C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/Library/Fonts/Arial.ttf'].find((f) => fs.existsSync(f));
      if (!ttf) return;
      await E(`window.__ttf = ${JSON.stringify(fs.readFileSync(ttf).toString('base64'))}; 1`);
      const r = await E(`(async () => {
        const bytes = Uint8Array.from(atob(window.__ttf), (c) => c.charCodeAt(0));
        const undo0 = __msm.store.history.undoStack.length;
        await window.__msmDnd.handleDropPayload({ files: [new File([bytes], 'Dropped-Regular.ttf')], html: '', uris: [], text: '' }, { where: 'canvas', at: { x: 300, y: 300 }, hit: null, client: null, menu: false });
        const f = (__msm.store.doc.embeddedFonts || []).find((x) => x.dropped);
        const steps = __msm.store.history.undoStack.length - undo0;
        const { docToBundle, bundleToDoc } = await import('./js/io/document.js');
        const back = bundleToDoc(docToBundle(__msm.store.doc, __msm.store.media));
        const kept = back.doc.embeddedFonts.find((x) => x.dropped);
        const same = kept && back.media.get(kept.media)?.data?.length === bytes.length;
        __msm.store.undo();
        const afterUndo = (__msm.store.doc.embeddedFonts || []).some((x) => x.dropped);
        return { family: f?.family, steps, same, afterUndo };
      })()`);
      ok(r.family === 'Dropped', `kept as an embedded font: ${JSON.stringify(r)}`);
      ok(r.steps === 1 && !r.afterUndo, 'one undo step removes the drop and the font');
      ok(r.same, 'the font bytes are in the saved document');
      noErrors();
    });

    await test('window', '[F:LIM-001] New Window opens a full editing window on the same document: edits there reach the main window, one shared undo history, own selection, live sync, closing the main window closes it', async () => {
      await E(`(async () => { const { makeElement } = await import('./js/core/model.js'); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.change('ew seed', () => { __msm.store.slide.elements.push(makeElement('shape', { id: 'ewShape', shape: 'rect', x: 100, y: 100, w: 200, h: 120 })); }); return 1; })()`);
      const n0 = await E('__msm.store.doc.slides.length');
      // a real user gesture opens the window (popup)
      await p.send('Runtime.evaluate', { expression: '__msm.run("dfNewWindow"); 1', userGesture: true, awaitPromise: true });
      const q = await page(b, /editwin=/);
      try {
        await q.waitFor('document.body.dataset.ready === "1" && !!window.__msm?.store?.doc', 20000);
        // a headless pop-up opens small: give it a normal window size, so the slide (under two tool bars) is in view
        await q.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 880, deviceScaleFactor: 1, mobile: false }); await sleep(400);
        ok(await q.eval('document.body.classList.contains("lim-editwin")'), 'second window mode');
        ok(await q.eval('__msm.store.doc.slides.length') === n0, 'same document');
        ok(await q.eval('!!document.getElementById("toolbar") && !!document.getElementById("slides-list")'), 'the whole editor (toolbar, slides)');
        ok(/ : 2/.test(await q.eval('document.getElementById("titlebar-file").textContent')), 'title "… : 2"');
        // an edit in the second window → applied in the main window's store (single source of truth)
        await q.eval('__msm.run("newSlide"); 1');
        await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 1}`, 5000);
        ok(await E('__msm.store.history.canUndo()'), 'the change is in the main window history');
        // own selection per window
        await q.eval('__msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.select(["ewShape"]); 1');
        await E('__msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.select([]); 1');
        await sleep(200);
        ok((await q.eval('__msm.store.selection.join()')) === 'ewShape' && (await E('__msm.store.selection.length')) === 0, 'selection is per window');
        // move the shape in the second window (a real drag on its canvas)
        const r = await q.eval(`(() => { const el = document.querySelector('#canvas-slide-host .el[data-id="ewShape"]'); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
        await q.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y, button: 'none' });
        await q.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 });
        for (let k = 1; k <= 6; k++) { await q.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x + k * 10, y: r.y + k * 5, button: 'left', buttons: 1 }); await sleep(30); }
        await q.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x + 60, y: r.y + 30, button: 'left', buttons: 0, clickCount: 1 });
        const qx = await q.eval(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape')?.x`);
        ok(qx > 100, `moved in the second window: ${qx} at ${JSON.stringify(r)} slide ${await q.eval('__msm.store.slideIndex')}`);
        await p.waitFor(`(() => { const e = __msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape'); return e && e.x > 100; })()`, 5000);
        const moved = await E(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape').x`);
        // Undo in the main window (Ctrl+Z) undoes the second window's move, and the second window follows
        await E('document.activeElement?.blur?.(); 1');
        await p.key('z', 'KeyZ', 2);
        await p.waitFor(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape').x === 100`, 5000);
        await q.waitFor(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape').x === 100`, 5000);
        // Redo from the second window goes through the same history
        ok(await q.eval('__msm.store.history.canRedo()'), 'second window sees the shared redo');
        await q.eval('__msm.run("redo"); 1');
        await p.waitFor(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape').x === ${moved}`, 5000);
        await q.waitFor(`__msm.store.doc.slides[0].elements.find((x) => x.id === 'ewShape').x === ${moved}`, 5000);
        // an edit in the main window reaches the second window
        await E('__msm.run("newSlide"); 1');
        await q.waitFor(`__msm.store.doc.slides.length === ${n0 + 2}`, 5000);
        // a picture added in the second window reaches the main window with its bytes
        await q.eval(`(async () => { const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0)); const id = __msm.store.addMedia(png, 'image/png', 'ew.png'); const { makeElement } = await import('./js/core/model.js'); __msm.store.change('pic', () => __msm.store.slide.elements.push(makeElement('image', { id: 'ewPic', x: 10, y: 10, w: 50, h: 50, media: id }))); return 1; })()`);
        await p.waitFor(`(() => { const e = __msm.store.doc.slides.flatMap((s) => s.elements).find((x) => x.id === 'ewPic'); return e && __msm.store.media.get(e.media)?.data?.length > 20; })()`, 5000);
        const qe = q.errors.filter((x) => !/favicon|11434|ERR_CONNECTION_REFUSED|help\/.*\.md/.test(x));
        ok(!qe.length, `second window errors:\n${qe.join('\n')}`);
        noErrors();
        // closing the main window closes the second one
        await p.goto('about:blank');
        let gone = false;
        for (let i = 0; i < 40 && !gone; i++) { await sleep(150); const list = await (await fetch(`http://127.0.0.1:${b.port}/json/list`)).json(); gone = !list.some((x) => /editwin=/.test(x.url)); }
        ok(gone, 'the second window closed with the main window');
      } finally { q.close(); }
      await p.goto(url);
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      if (!(await E('!!__msm.store.doc'))) { await E('__msm.run("new")'); await p.waitFor('!!__msm.store.doc', 8000); }
    });
  } finally {
    await b.close();
  }
}
