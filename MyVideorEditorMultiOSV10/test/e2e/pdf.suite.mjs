// End-to-end cases of the PDF tool: opening and joining, changing what a page says, marks, signing and
// forms, pages, passwords, conversions, in the browser and in the app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { answering } from './services.suite.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

const shot = async (app, name) => { if (process.env.FORM_SHOTS) fs.writeFileSync(path.join(process.env.FORM_SHOTS, `${name}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); };
/** A file of two pages (texts, a picture, two form fields), the tool open on it, and what reads results. */
const TOOL = `
  const native = await import('/src/platform/native.js'); const lib = await import('/src/pdf/lib.js'); const { pdfToText } = await import('/src/pdf/convert.js'); const L = await lib.writer();
  const given = async (file) => { if (!api.desktop) return { name: file.name, file, size: file.size }; const path = await native.invoke('scratch_path', { name: file.name }); await native.writeBinaryFile(path, new Uint8Array(await file.arrayBuffer())); return { name: file.name, path, size: file.size }; };
  const until = async (test, what) => { const end = Date.now() + 40000; while (!await test()) { if (Date.now() > end) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 50)); } };
  const picture = async (w, h, colour = '#0a7') => { const c = new OffscreenCanvas(w, h); const g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(w / 4, h / 4, w / 2, h / 2); return c.convertToBlob({ type: 'image/png' }); };
  const sample = async (names = ['First page', 'Second page']) => { const d = await L.PDFDocument.create(); const f = await d.embedFont(L.StandardFonts.Helvetica); const image = await d.embedPng(new Uint8Array(await (await picture(80, 60)).arrayBuffer()));
    for (const [i, n] of names.entries()) { const p = d.addPage([400, 560]); p.drawText(n, { x: 40, y: 500, size: 24, font: f }); p.drawText('Some words to look for', { x: 40, y: 460, size: 12, font: f }); p.drawText('The secret number is 4711', { x: 40, y: 440, size: 12, font: f }); p.drawImage(image, { x: 40, y: 320, width: 80, height: 60 });
      if (!i) { const form = d.getForm(); form.createTextField('who').addToPage(p, { x: 40, y: 250, width: 160, height: 22 }); form.createCheckBox('agree').addToPage(p, { x: 40, y: 220, width: 16, height: 16 }); } }
    return new File([await d.save()], 'sample.pdf', { type: 'application/pdf' }); };
  const view = await api.openTool('pdf'); if (view.s) { view.forget(); view.s = null; view.render(); } view.o.squeeze = 'none'; view.keys = { user: '', owner: '', print: true, copy: true, modify: true }; view.setMode && (view.mode = 'select');
  const kept = []; view.store = (content, name) => { kept.push({ name, blob: new Blob([].concat(content)) }); return Promise.resolve(name); };
  const result = async (n = -1) => new Uint8Array(await kept.at(n).blob.arrayBuffer());
  const readText = async (bytes) => pdfToText(bytes, () => {});
  const open = async (files) => { await view.open({ sources: await Promise.all(files.map(given)) }); };
  const holder = (n = 0) => view.holders.get(view.s.pages[n].id);
  const drawn = (n = 0) => until(() => holder(n)?.canvas.width > 1, 'page ' + n);
  const ink = async (bytes, n, [x, y, w, h]) => { const d = await lib.openForReading(bytes); const { drawPage } = await import('/src/pdf/convert.js'); const c = await drawPage(await d.getPage(n + 1), 72); const s = c.getContext('2d').getImageData(x, y, w, h).data; const m = [0, 0, 0]; for (let i = 0; i < s.length; i += 4) for (let k = 0; k < 3; k += 1) m[k] += s[i + k]; return m.map((v) => Math.round(v / (s.length / 4))); };
  const press = (n, x, y, to = null) => { const h = holder(n); const r = h.el.getBoundingClientRect(); const s = view.scale; const at = (p, q) => ({ clientX: r.left + p * s, clientY: r.top + q * s }); const el = document.elementFromPoint(at(x, y).clientX, at(x, y).clientY); if (!el) throw new Error('nothing at ' + x + ',' + y); const fire = (type, p, target, buttons) => (target.isConnected ? target : window).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, buttons, ...p })); fire('pointerdown', at(x, y), el, 1); if (to) { const steps = to.length ? to : [to]; for (const p of steps) fire('pointermove', at(...p), el, 1); } const last = to ? at(...to.at(-1)) : at(x, y); fire('pointerup', last, el, 0); return el; };`;

export const cases = [
  {
    group: 'pdf', name: 'a file opens and shows its pages; a text of the page is changed for good',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        await open([await sample()]); await drawn(); const thumbs = view.host.querySelectorAll('.pdf-thumb').length;
        view.on_mode('edit'); await until(() => view.host.querySelector('.pdf-spot.line'), 'lines to edit'); const lines = view.host.querySelectorAll('[data-page="' + view.s.pages[0].id + '"] .pdf-spot.line').length;
        press(0, 60, 54); await until(() => view.typing, 'typing'); const was = view.typing.area.value; view.typing.area.value = '바뀐 제목'; view.endTyping();
        await view.on_save(); const bytes = await result(); const text = await readText(bytes); const edited = view.s; view.undo(); view.undo(); view.redo(); view.redo();
        return { pages: view.s.pages.length, thumbs, lines, was, text, name: kept[0].name, raw: new TextDecoder('latin1').decode(bytes).includes('First page'), cuts: edited.pages[0].cuts.length, covers: edited.pages[0].covers.length, same: edited === view.s };`));
      await shot(app, 'pdf-edit');
      assert.deepEqual([r.pages, r.thumbs, r.lines, r.was, r.name], [2, 2, 3, 'First page', 'sample.pdf']);
      assert.ok(r.cuts >= 1 && !r.covers, 'the old text was covered, not taken out');
      assert.match(r.text, /바뀐 제목/);
      assert.ok(!r.text.includes('First page') && r.text.includes('Second page') && r.same, r.text);
      await noError(app, 'pdf edit');
    },
  },
  {
    group: 'pdf', name: 'typing, shapes, pen, marks, stamps, signature and notes lie on the page and in the file',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([{ text: '확인 바랍니다' }], `${TOOL}
        await open([await sample()]); await drawn(); view.setZoom('page');
        view.on_mode('text'); press(0, 220, 60); view.typing.area.value = '새 글자\\n둘째 줄'; view.endTyping(); const typed = view.item;
        Object.assign(view.o, { shape: 'rect', shapeColor: '#dc2626', fill: true, fillColor: '#00ff00' }); view.on_mode('shape'); press(0, 240, 120, [[260, 130], [340, 180]]); const box = view.item;
        view.on_mode('ink'); press(0, 240, 220, [[260, 240], [300, 210]]);
        view.on_mode('mark'); await until(() => view.lineCache.size, 'lines'); await new Promise((f) => setTimeout(f, 200)); press(0, 45, 97, [[60, 97], [150, 97]]);
        view.option('stamp', 'own'); view.option('stampText', '확인'); view.on_mode('stamp'); press(0, 300, 300);
        view.keepSign({ strokes: [[[0, 0], [50, 40], [100, 0]]], w: 100, h: 40, color: '#1d4ed8' }); view.on_mode('sign'); press(0, 200, 400);
        view.on_mode('note'); press(0, 360, 400); await until(() => view.s.pages[0].items.some((x) => x.type === 'note'), 'the note');
        const kinds = view.s.pages[0].items.map((x) => x.type); const mark = view.s.pages[0].items.find((x) => x.type === 'mark').rects;
        await view.on_save(); const bytes = await result(); const doc = await lib.openForReading(bytes); const notes = (await (await doc.getPage(1)).getAnnotations()).filter((x) => x.subtype !== 'Widget' && x.subtype !== 'Popup').map((x) => [x.subtype, x.contentsObj?.str]);
        return { kinds, mark, typed: typed.text, box: [box.x, box.y, box.w, box.h], text: await readText(bytes), green: await ink(bytes, 0, [270, 140, 40, 20]), yellow: await ink(bytes, 0, [45, 91, 100, 12]), notes };`));
      await shot(app, 'pdf-things');
      assert.deepEqual(r.kinds, ['text', 'rect', 'ink', 'mark', 'stamp', 'ink', 'note']);
      for (const [i, v] of [240, 120, 100, 60].entries()) assert.ok(Math.abs(r.box[i] - v) < 1.5, `${r.box}`);
      assert.equal(r.mark.length, 1);
      assert.deepEqual(r.green, [0, 255, 0]);
      assert.ok(r.yellow[2] < r.yellow[0] - 30, `no highlight: ${r.yellow}`);
      assert.match(r.text, /새 글자/);
      assert.match(r.text, /확인/);
      assert.ok(r.notes.some(([kind, said]) => kind === 'Text' && said === '확인 바랍니다'), JSON.stringify(r.notes));
      await noError(app, 'pdf things');
    },
  },
  {
    group: 'pdf', name: 'a form is filled in on the page; a watermark and page numbers go on every page',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        await open([await sample()]); await drawn(); await until(() => view.host.querySelector('[data-field="who"]'), 'the fields');
        const fill = (name, set) => { const el = view.host.querySelector('[data-field="' + name + '"]'); set(el); el.dispatchEvent(new Event('change', { bubbles: true })); }; fill('who', (el) => { el.value = '홍길동'; }); fill('agree', (el) => { el.click(); });
        view.option('wm.on', true); view.option('wm.text', 'SAMPLE'); view.option('line.on', true); view.option('line.foot1', '- {n} / {total} -'); await view.on_save(); const bytes = await result(); const doc = await lib.openForReading(bytes);
        const fields = Object.fromEntries((await (await doc.getPage(1)).getAnnotations()).filter((a) => a.fieldName).map((a) => [a.fieldName, a.fieldValue])); const text = await readText(bytes);
        view.option('doc.flatten', true); await view.on_save(); const flat = await lib.openForReading(await result()); return { fields, text, left: (await (await flat.getPage(1)).getAnnotations()).filter((a) => a.fieldName).length, flat: await readText(await result()) };`));
      await shot(app, 'pdf-form');
      assert.equal(r.fields.who, '홍길동');
      assert.notEqual(r.fields.agree, 'Off');
      assert.equal(r.text.match(/SAMPLE/g)?.length, 2);
      assert.match(r.text, /- 1 \/ 2 -[^]*- 2 \/ 2 -/);
      assert.equal(r.left, 0);
      assert.match(r.flat, /홍길동/);
      await noError(app, 'pdf form');
    },
  },
  {
    group: 'pdf', name: 'what is blacked out is gone from the file; a page is cropped and turned',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        await open([await sample()]); await drawn(); view.setZoom('page'); view.on_mode('redact'); press(0, 36, 107, [[80, 110], [250, 127]]);
        view.go(1); await drawn(1); view.on_mode('crop'); press(1, 30, 20, [[100, 100], [230, 320]]); const crop = view.s.pages[1].crop; view.on_turnRight(); await view.on_save(); const bytes = await result(); const doc = await lib.openForReading(bytes); const two = (await doc.getPage(2)).getViewport({ scale: 1 });
        return { text: await readText(bytes), black: await ink(bytes, 0, [60, 110, 150, 12]), crop, seen: [Math.round(two.width), Math.round(two.height)] };`));
      assert.equal((r.text.match(/4711/g) ?? []).length, 1);
      assert.ok(Math.max(...r.black) < 6, `${r.black}`);
      assert.ok(Math.abs(r.seen[0] - r.crop[3]) <= 1 && Math.abs(r.seen[1] - r.crop[2]) <= 1, `${r.seen} / ${r.crop}`);
      await noError(app, 'pdf redact');
    },
  },
  {
    group: 'pdf', name: 'files, photos and texts are joined; pages are moved, copied, deleted, split and saved alone',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        await open([await sample(['A one', 'A two', 'A three']), new File([await picture(300, 200, '#c00')], 'photo.png', { type: 'image/png' }), new File(['글 파일의 첫 줄\\n둘째 줄'], 'words.txt', { type: 'text/plain' })]);
        const joined = view.s.pages.length; view.go(0); view.on_movePages(1); view.on_copyPages(); const copied = view.s.pages.length; view.marked = new Set([view.s.pages[3].id]); view.on_deletePages(); const left = view.s.pages.length; view.on_blank(); await view.on_save(); const text = await readText(await result());
        view.marked = new Set([view.s.pages[0].id]); await view.on_extract(); const alone = await readText(await result()); view.marked = new Set(); Object.assign(view.split, { how: 'ranges', range: '1-2; 3-' }); kept.length = 0; await view.on_split(); const names = kept.map((k) => k.name);
        return { joined, copied, left, text, alone, names, desktop: api.desktop };`));
      assert.deepEqual([r.joined, r.copied, r.left], [5, 6, 5]);
      const at = ['A two', 'A one', '글 파일의 첫 줄'].map((x) => r.text.indexOf(x));
      assert.ok(at.every((x, i) => x >= 0 && (!i || x > at[i - 1])), r.text);
      assert.match(r.alone, /A two/);
      assert.ok(!r.alone.includes('A one'));
      assert.deepEqual(r.names, r.desktop ? ['sample-1.pdf', 'sample-2.pdf'] : ['sample.zip']);
      await noError(app, 'pdf pages');
    },
  },
  {
    group: 'pdf', name: 'a password is set and asked for; pictures are squeezed',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([{ password: 'wrong' }, { password: 'open sesame' }], `${TOOL}
        await open([await sample()]); view.option('lock.user', 'open sesame'); view.option('lock.print', false); await view.on_save(); const locked = await result(); const isLocked = lib.isLocked(locked); const tried = await lib.openForReading(locked).then(() => 'opened', (x) => x.name);
        view.forget(); view.s = null; view.keys = { user: '', owner: '', print: true, copy: true, modify: true }; await open([new File([locked], 'locked.pdf', { type: 'application/pdf' })]); const pages = view.s?.pages.length; await view.on_save(); const free = lib.isLocked(await result());
        view.forget(); view.s = null; const c = new OffscreenCanvas(1600, 1200); const g = c.getContext('2d'); const px = g.createImageData(1600, 1200); for (let i = 0; i < px.data.length; i += 4) { const x = (i / 4) % 1600; px.data[i] = 120 + 60 * Math.sin(x / 90) + Math.random() * 20; px.data[i + 1] = 90 + Math.random() * 20; px.data[i + 2] = 150; px.data[i + 3] = 255; } g.putImageData(px, 0, 0);
        await open([new File([await c.convertToBlob({ type: 'image/png' })], 'big.png', { type: 'image/png' })]); await view.on_save(); const full = kept.at(-1).blob.size; view.option('squeeze', 'high'); await view.on_save(); const small = kept.at(-1).blob.size; view.option('squeeze', 'none'); return { isLocked, tried, pages, free, full, small, colour: await ink(await result(), 0, [50, 50, 20, 20]) };`));
      assert.deepEqual([r.isLocked, r.tried, r.pages, r.free], [true, 'PasswordException', 2, false]);
      assert.ok(r.small < r.full / 3, `${r.full} → ${r.small}`);
      await noError(app, 'pdf password');
    },
  },
  {
    group: 'pdf', name: 'pages become pictures, text and a Word document; texts are found',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        await open([await sample()]); await drawn(); await view.search('words'); const hits = view.find.hits.length; view.on_found(1); const at = view.at; await view.search('');
        view.o.dpi = 72; const { storeMany } = view; let files = null; view.storeMany = async (list) => { files = list; return list.map((f) => f.name); }; view.option('imageFormat', 'png'); await view.on_images(); const size = await createImageBitmap(new Blob([files[0].bytes])); view.storeMany = storeMany;
        await view.on_convert('txt'); const text = await kept.at(-1).blob.text(); await view.on_convert('docx'); const word = kept.at(-1); const { readDocx } = await import('/src/pdf/convert.js'); const back = (await readDocx(new Uint8Array(await word.blob.arrayBuffer()))).map((p) => p.text).join('|');
        return { hits, at, names: files.map((f) => f.name), size: [size.width, size.height], text, word: word.name, back };`));
      assert.deepEqual([r.hits, r.at, r.names, r.size, r.word], [2, 1, ['sample-1.png', 'sample-2.png'], [400, 560], 'sample.docx']);
      assert.match(r.text, /First page[^]*Second page/);
      assert.match(r.back, /First page[^]*4711[^]*Second page/);
      await noError(app, 'pdf convert');
    },
  },
  {
    group: 'pdf', name: 'a PDF dropped on the editor opens in the tool',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${TOOL}
        const file = await sample(); view.forget(); view.s = null; view.render(); await api.editorTab(); const x = w.actions; if (api.desktop) await x.handleDroppedPaths([(await given(file)).path]); else await x.handleDroppedFiles([file]); await until(() => view.s, 'the file'); return { pages: view.s.pages.length, shown: view.host.offsetParent !== null };`));
      assert.deepEqual(r, { pages: 2, shown: true });
      await noError(app, 'pdf drop');
    },
  },
  ...['ko', 'en'].map((language) => ({
    group: 'pdf', name: `every way of working lines up and shows its texts whole: ${language}`,
    run: async (app) => {
      await fresh(app, language);
      const found = [];
      await W(app, `const view = await api.openTool('pdf'); if (view.s) { view.forget(); view.s = null; view.render(); } return 1;`);
      await sleep(200);
      for (const x of await problems(app, '.tool-view:not([hidden])')) found.push(`empty: ${x}`);
      await shot(app, `pdf-empty-${language}`);
      await W(app, `${TOOL} await open([await sample()]); await drawn(); view.option('wm.on', true); view.option('line.on', true); view.on_mode('text'); press(0, 220, 60); view.typing.area.value = 'Text'; view.endTyping(); for (const d of view.host.querySelectorAll('details')) d.open = true; return 1;`);
      for (const mode of ['item', 'select', 'edit', 'text', 'shape', 'ink', 'mark', 'note', 'sign', 'stamp', 'link', 'redact', 'crop']) {
        if (mode !== 'item') await W(app, `const view = await api.openTool('pdf'); view.on_mode('${mode}'); return 1;`);
        await sleep(120);
        for (const x of await problems(app, '.tool-view:not([hidden])')) found.push(`${mode}: ${x}`);
        for (const x of await app.main.eval(`[...document.querySelectorAll('.tool-pdf button, .tool-pdf .tk-label span')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())`)) found.push(`${mode}: cut off: ${x}`);
        if (['item', 'sign', 'select'].includes(mode)) await shot(app, `pdf-${mode}-${language}`);
      }
      await W(app, `const view = await api.openTool('pdf'); view.forget(); view.s = null; view.render(); return 1;`);
      await fresh(app);
      assert.deepEqual([...new Set(found)], []);
    },
  })),
];
