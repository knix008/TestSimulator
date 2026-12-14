// Package pptx E2E: Save As Other Format (PPTX / PPSX Show / POTX Template / OpenDocument, password),
// opening protected PPTX files through the real file chooser and the password dialog,
// .ppsx starting its slide show, .potx opening as a new untitled deck, .odp round trip,
// File menu / Export items. Real mouse clicks over CDP; no page errors allowed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-pptx-dl-'));
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, showStart: false, lang: 'en' })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsOf = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsOf(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const click = async (sel) => {
      const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      ok(r, `no element ${sel}`);
      await mouse('mouseMoved', r[0], r[1], { buttons: 0 });
      await mouse('mousePressed', r[0], r[1]);
      await mouse('mouseReleased', r[0], r[1]);
      await sleep(120);
    };
    const typeIn = async (sel, text) => { await click(sel); await p.type(text); await sleep(60); };
    const diag = () => E(`JSON.stringify({ title: __msm.store.doc?.title, slides: __msm.store.doc?.slides.length, dialogs: [...document.querySelectorAll('.dialog-overlay.visible')].map((d) => d.id), toasts: [...document.querySelectorAll('#toast-host .toast')].map((x) => x.textContent) })`).catch((e) => String(e));
    const waitFor = async (expr, ms = 15000) => { try { return await p.waitFor(expr, ms); } catch (e) { throw new Error(`${e.message} | ${await diag()} | ${p.errors.slice(-3).join(' ; ')}`); } };
    const waitFile = async (name) => {
      const f = path.join(downloads, name);
      for (let i = 0; i < 100 && !(fs.existsSync(f) && fs.statSync(f).size > 0); i++) await sleep(150);
      ok(fs.existsSync(f), `downloaded ${name}`);
      await sleep(200);
      return f;
    };
    const openThroughChooser = async (file) => {
      await p.send('DOM.enable');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chooser = (() => { const pr = new Promise((res, rej) => { p.on('Page.fileChooserOpened', res); setTimeout(() => rej(new Error('the file chooser did not open')), 15000); }); pr.catch(() => {}); return pr; })();
      p.send('Runtime.evaluate', { expression: '__msm.run("open"); 1', userGesture: true }).catch(() => {});
      const ev = await Promise.race([chooser, sleep(15000).then(() => { throw new Error(`no file chooser | ${p.errors.slice(-2)}`); })]);
      await p.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId });
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
    };
    const menu = async (menuId, labels) => {
      await E(`(document.getElementById('menubar-${menuId}') ? (document.getElementById('menubar-${menuId}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 1) : import('/js/editor/menubarFit.js').then((f) => (f.openMenuById('${menuId}'), 1)))`);
      await sleep(250);
      // open the Export submenu with the real mouse
      const ex = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'Export'); if (!it) return null; const b = it.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
      if (ex) { await mouse('mouseMoved', ex[0], ex[1], { buttons: 0 }); await sleep(400); }
      const all = await E(`[...document.querySelectorAll('#context-menu .ctx-item .ctx-label, .ctx-submenu .ctx-item .ctx-label')].map((x) => x.textContent.trim())`);
      await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await sleep(150);
      return labels.filter((l) => !all.includes(l));
    };

    await test('setup', 'the page starts and a new presentation with content is ready', async () => {
      await waitFor('document.body.dataset.ready === "1"', 20000);
      await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await E('__msm.run("new")');
      await waitFor('!!__msm.store.doc');
      await E(`(async () => {
        const M = await import('/js/core/model.js');
        __msm.store.change('t', (d) => {
          d.title = 'Formats Deck';
          const tt = d.slides[0].elements.find((e) => e.placeholder === 'title');
          tt.text.paragraphs[0].runs[0].text = 'Hello formats';
          const s2 = M.makeSlide(d, 'blank');
          s2.elements.push(M.makeElement('chart', { x: 100, y: 100, chart: { kind: 'pie', categories: ['A', 'B'], series: [{ name: 'S', values: [3, 4] }], title: 'Pie', legend: 'right', labels: true, stacked: false, gridlines: false } }));
          s2.notes = 'second slide notes';
          d.slides.push(s2);
          d.slides[0].comments.push({ id: 'k1', author: 'Kim', text: 'Nice', time: '2026-12-01T00:00:00.000Z', x: 40, y: 40, target: null, resolved: false, mentions: [], replies: [] });
        });
      })()`);
      ok(await E('__msm.store.doc.slides.length') === 2, 'two slides');
      noErrors();
    });

    await test('menu', 'the File menu and Export submenu list the new formats', async () => {
      const missing = await menu('file', ['Save As Other Format…', 'PPSX Show (.ppsx)', 'POTX Template (.potx)', 'OpenDocument Presentation (.odp)', 'Password-Protected PPTX (.pptx)…']);
      ok(!missing.length, `missing menu items: ${missing.join(', ')}`);
      noErrors();
    });

    await test('save', 'Save As Other Format: password mismatch is refused, then a protected .pptx is written', async () => {
      E('__msm.run("saveAsFormat")').catch(() => {});
      await waitFor('!!document.querySelector("#fmt-save-overlay.visible")');
      // OpenDocument takes a password too (ODF manifest encryption)
      await click('#fmt-save-overlay .fmt-choice[data-fmt="odp"]');
      ok(await E('!document.querySelector("#fmt-save-overlay .fmt-save-pw").disabled'), 'odp: password enabled');
      await click('#fmt-save-overlay .fmt-choice[data-fmt="pptx"]');
      ok(await E('!document.querySelector("#fmt-save-overlay .fmt-save-pw").disabled'), 'pptx: password enabled');
      await typeIn('#fmt-save-overlay .fmt-save-pw', 'open sesame');
      await typeIn('#fmt-save-overlay .fmt-save-pw2', 'different');
      await click('#fmt-save-overlay .dialog-footer button.primary');
      await sleep(200);
      ok(await E('!!document.querySelector("#fmt-save-overlay.visible .dlg-hint.bad")'), 'mismatch message');
      await E(`document.querySelector('#fmt-save-overlay .fmt-save-pw2').value = ''`);
      await typeIn('#fmt-save-overlay .fmt-save-pw2', 'open sesame');
      await click('#fmt-save-overlay .dialog-footer button.primary');
      const f = await waitFile('Formats Deck.pptx');
      const bytes = fs.readFileSync(f);
      ok(bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11, 'compound file (encrypted package)');
      ok(!bytes.includes(Buffer.from('Hello formats')), 'no plain text inside');
      fs.renameSync(f, path.join(downloads, 'protected.pptx'));
      noErrors();
    });

    await test('open', 'a protected .pptx asks for its password (wrong, then right) and opens in a new tab', async () => {
      await openThroughChooser(path.join(downloads, 'protected.pptx'));
      await waitFor('!!document.querySelector("#fmt-password-overlay.visible")', 20000);
      await typeIn('#fmt-password-overlay .fmt-open-pw', 'wrong');
      await click('#fmt-password-overlay .dialog-footer button.primary');
      await waitFor('!!document.querySelector("#fmt-password-retry-overlay.visible .dlg-hint.bad")', 20000);
      await typeIn('#fmt-password-retry-overlay .fmt-open-pw', 'open sesame');
      await click('#fmt-password-retry-overlay .dialog-footer button.primary');
      await waitFor('__msm.store.doc && __msm.store.doc.slides.length === 2 && JSON.stringify(__msm.store.doc).includes("Hello formats")', 20000);
      ok(await E('__msm.store.doc.slides[1].notes') === 'second slide notes', 'notes');
      ok(await E('__msm.store.doc.slides[0].comments[0].text') === 'Nice', 'comment');
      ok(await E('!("_source" in __msm.store.doc)'), '_source removed');
      ok(await E('!__msm.store.filePath'), 'imported copy has no path');
      noErrors();
    });

    await test('odp', 'OpenDocument export and import keep slides, chart and notes', async () => {
      await E('__msm.files.saveAs("odp")');
      const f = await waitFile('Formats Deck.odp');
      ok(fs.readFileSync(f).subarray(30, 38).toString() === 'mimetype', 'mimetype first');
      await openThroughChooser(f);
      await waitFor('__msm.store.doc && __msm.store.doc.slides.length === 2 && __msm.store.doc.slides[1].elements.some((e) => e.type === "chart")', 20000);
      ok(await E('__msm.store.doc.slides[1].elements.find((e) => e.type === "chart").chart.kind') === 'pie', 'pie chart');
      ok(await E('__msm.store.doc.slides[1].notes') === 'second slide notes', 'notes');
      noErrors();
    });

    await test('potx', 'a .potx opens as a new untitled presentation', async () => {
      await E(`__msm.store.change('t', (d) => { d.title = 'Formats Deck'; })`);
      await E('__msm.files.saveAs("potx")');
      const f = await waitFile('Formats Deck.potx');
      const tabs = await E('__msm.sessions ? __msm.sessions.list.length : 0');
      await openThroughChooser(f);
      await waitFor(`__msm.store.doc && __msm.store.doc.title === "" && __msm.store.doc.slides.length === 2`, 20000);
      if (tabs) ok(await E('__msm.sessions.list.length') > tabs, 'opened in another tab');
      noErrors();
    });

    await test('ppsx', 'a .ppsx starts its slide show when opened', async () => {
      await E(`__msm.store.change('t', (d) => { d.title = 'Formats Deck'; })`);
      await E('__msm.files.saveAs("ppsx")');
      const f = await waitFile('Formats Deck.ppsx');
      await openThroughChooser(f);
      await waitFor('!!document.getElementById("inline-show")', 20000);
      await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await sleep(400);
      await E(`(async () => { const m = await import('/js/show/launch.js'); if (m.showActive()) m.sendShowCommand({ cmd: 'end' }); })()`);
      await sleep(300);
      noErrors();
    });

    await test('pptx', 'plain .pptx export keeps an embedded chart workbook and writes icons as SVG pictures', async () => {
      await E(`(async () => { const M = await import('/js/core/model.js'); __msm.store.change('t', (d) => { d.title = 'Formats Deck'; d.slides[0].elements.push(M.makeElement('icon', { icon: 'star', color: '#ff0000', x: 50, y: 50, w: 96, h: 96 })); }); })()`);
      await E('__msm.run("exportPptx")');
      const f = await waitFile('Formats Deck.pptx');
      const bytes = fs.readFileSync(f);
      ok(bytes[0] === 0x50 && bytes[1] === 0x4b, 'zip');
      ok(bytes.includes(Buffer.from('ppt/embeddings/Worksheet1.xlsx')), 'embedded workbook');
      const names = bytes.toString('latin1');
      ok(/ppt\/media\/media\d+\.svg/.test(names) && /ppt\/media\/media\d+\.png/.test(names), 'icon exported as SVG + PNG picture');
      ok(names.includes('docProps/thumbnail.jpeg'), 'the first slide as the preview picture (desktop / Explorer thumbnails)');
      noErrors();
    });

    await test('pptx', 'a saved .ppt carries the first slide as its preview picture (SummaryInformation, a metafile with the picture)', async () => {
      const r = await E(`(async () => {
        const st = __msm.store; const D = await import('/js/io/document.js'); const P = await import('/js/io/platform.js'); const F = await import('/js/io/formats.js');
        const files = await import('/js/io/files.js');
        const ppt = await files.previewEntries('ppt'); const pptx = await files.previewEntries('pptx'); const odp = await files.previewEntries('odp');
        const bytes = await P.packBundle(D.docToBundle(await F.forExport(st.doc), st.media, null, ppt), 'ppt');
        const plain = await P.packBundle(D.docToBundle(await F.forExport(st.doc), st.media, null, []), 'ppt');
        const name = Array.from('\\u0005SummaryInformation').flatMap((c) => [c.charCodeAt(0), 0]);
        const has = (b) => { outer: for (let i = 0; i + name.length <= b.length; i++) { for (let j = 0; j < name.length; j++) if (b[i + j] !== name[j]) continue outer; return true; } return false; };
        const wmf = (b) => { for (let i = 0; i + 8 < b.length; i++) if (b[i] === 0xFF && b[i + 1] === 0xFF && b[i + 2] === 0xFF && b[i + 3] === 0xFF && b[i + 4] === 3 && b[i + 5] === 0 && b[i + 6] === 0 && b[i + 7] === 0) return true; return false; };
        return { ids: [ppt.map((e) => e.id), pptx.map((e) => e.id), odp.length], dib: ppt[0]?.data.length, jpg: [pptx[0]?.data[0], pptx[0]?.data[1]], with: has(bytes), cf: wmf(bytes), without: has(plain), size: [bytes.length, plain.length] };
      })()`);
      ok(JSON.stringify(r.ids) === JSON.stringify([['__thumbdib'], ['__thumbjpg'], 0]), `entries ${JSON.stringify(r.ids)}`);
      ok(r.dib > 40 && r.jpg[0] === 0xFF && r.jpg[1] === 0xD8, `picture data ${JSON.stringify(r)}`);
      ok(r.with && r.cf && !r.without, `SummaryInformation with the picture ${JSON.stringify(r)}`);
      noErrors();
    });
  } finally {
    try { await b.close(); } catch { /* */ }
    try { fs.rmSync(downloads, { recursive: true, force: true }); } catch { /* */ }
  }
}
