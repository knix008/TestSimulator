// E2E for the 'extras' package, driven through the real UI (CDP mouse / keys, menus, dialogs):
// Convert to Diagram Graphic (gallery, hover live preview, levels → hierarchy), Convert to Text / Shapes,
// the Insert Hyperlink dialog (web page + ScreenTip on selected text, e-mail, place in this
// document, custom show, new document), Edit / Open / Copy / Remove Link from the context menu,
// theme / followed link colours in the show, Online Video (thumbnail fetched through intercepted
// requests, player in the show, offline notice), Create Handouts as a DOCX Document (.docx download checked
// on disk) and Package Presentation (.zip download checked on disk).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';
import { readZip } from '../../src/js/io/zip.js';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
// a small JPEG (8 × 8 grey) standing in for the video-sharing site thumbnail
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAAAAE//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oACAEBAAAAEH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==', 'base64');
const BIG_JPEG = Buffer.concat([JPEG.subarray(0, JPEG.length - 2), Buffer.alloc(3000, 0), JPEG.subarray(JPEG.length - 2)]);

const HELPERS = `
window.__xt = {
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  node(id) { return document.querySelector('#canvas-slide-host .el[data-id="' + id + '"]'); },
  menuItem(label) { const it = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((x) => x.offsetParent).find((x) => x.querySelector('.ctx-label')?.textContent.trim() === label); return it ? this.rect(it) : null; },
  menuLabels() { return [...document.querySelectorAll('#context-menu .ctx-item .ctx-label, .ctx-submenu .ctx-item .ctx-label')].map((x) => x.textContent.trim()); },
  dlg() { return [...document.querySelectorAll('.dialog-overlay.visible')].at(-1) || null; },
  dlgBtn(text) { const d = this.dlg(); const b = d && [...d.querySelectorAll('.dialog-footer button')].find((x) => x.textContent.trim() === text); return b ? this.rect(b) : null; },
  inDlg(sel) { const d = this.dlg(); const el = d && d.querySelector(sel); return el ? this.rect(el) : null; },
  el(id) { let hit = null; const walk = (l) => { for (const e of l || []) { if (e.id === id) hit = e; if (e.children) walk(e.children); } }; walk(__msm.store.slide.elements); return hit && JSON.parse(JSON.stringify(hit)); },
};
1`;

export async function run(url, test) {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-extras-dl-'));
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    // the network the online video needs, answered here (no Internet in tests)
    const seen = [];
    p.on('Fetch.requestPaused', async (ev) => {
      const u = ev.request.url;
      seen.push(u);
      const reply = (body, type) => p.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
      if (/oembed/.test(u)) return reply(JSON.stringify({ title: 'Test Clip', thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' }), 'application/json');
      if (/ytimg\.com/.test(u)) return reply(BIG_JPEG, 'image/jpeg');
      if (/youtube(-nocookie)?\.com\/embed\//.test(u)) return reply('<!doctype html><title>player</title><body style="background:#000;color:#fff">player</body>', 'text/html');
      return p.send('Fetch.continueRequest', { requestId: ev.requestId }).catch(() => {});
    });
    await p.send('Fetch.enable', { patterns: [{ urlPattern: '*youtube.com*' }, { urlPattern: '*ytimg.com*' }, { urlPattern: '*youtube-nocookie.com*' }] });
    await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|net::ERR|AbortError|play\(\) request/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : (extra.button || 'left'), buttons: type === 'mousePressed' ? (extra.button === 'right' ? 2 : 1) : 0, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1), modifiers: extra.modifiers || 0 });
    const click = async (r, what = '', extra = {}) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx, r.cy); await mouse('mousePressed', r.cx, r.cy, extra); await mouse('mouseReleased', r.cx, r.cy, extra); await sleep(200); };
    const dbl = async (r, what) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx, r.cy); for (const n of [1, 2]) { await mouse('mousePressed', r.cx, r.cy, { clickCount: n }); await mouse('mouseReleased', r.cx, r.cy, { clickCount: n }); } await sleep(300); };
    const hover = async (r, what) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx - 3, r.cy); await sleep(60); await mouse('mouseMoved', r.cx, r.cy); await sleep(350); };
    const rightClick = (r, what) => click(r, what, { button: 'right' });
    const pick = async (...labels) => { for (const [i, l] of labels.entries()) { let r = null; for (let k = 0; k < 20 && !r; k++) { r = await E(`__xt.menuItem(${JSON.stringify(l)})`); if (!r) await sleep(100); } ok(r, `menu item ${l} (have: ${(await E('__xt.menuLabels()')).join(' | ')})`); if (i < labels.length - 1) await hover(r, l); else await click(r, l); } await sleep(300); };
    const menubar = async (id, ...labels) => { if (!(await E(`!document.getElementById('menubar-${id}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${id}'))`))) await click(await E(`__xt.rect('#menubar-${id}')`), `menubar ${id}`); await sleep(250); await pick(...labels); };
    const dlgOpen = (id) => p.waitFor(`!!document.querySelector('#${id}-overlay.visible')`, 8000);
    const type = async (sel, text) => { await click(await E(`__xt.inDlg(${JSON.stringify(sel)})`), sel); await E(`(() => { const i = __xt.dlg().querySelector(${JSON.stringify(sel)}); i.focus(); i.select?.(); return 1; })()`); await p.type(text); await sleep(120); };
    const waitDownload = async (name, ms = 20000) => { const f = path.join(downloads, name); for (let i = 0; i < ms / 200; i++) { if (fs.existsSync(f) && !fs.existsSync(`${f}.crdownload`) && fs.statSync(f).size > 0) { await sleep(300); return fs.readFileSync(f); } await sleep(200); } throw new Error(`download ${name} did not arrive (have ${fs.readdirSync(downloads)})`); };
    let ids = {};
    // every case starts without a context menu left open by an earlier one (a menu left over from a right-click
    // takes the next click, so a menu-bar click opened nothing)
    { const rawTest = test; test = (g, n, fn) => rawTest(g, n, g === 'setup' ? fn : async () => { await E('window.ContextMenu?.hide?.(); 1').catch(() => {}); await fn(); }); }

    await test('setup', 'boot, a new document: bulleted text, a shape, three more slides and a custom show', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(500);
      ids = await E(`(async () => { const m = await import('/js/core/model.js'); const o = __msm.ops, st = __msm.store;
        st.change('clear', () => { st.slide.elements = []; });
        const t = m.makeElement('text', { name: 'Bullets', x: 80, y: 80, w: 560, h: 300, text: m.textBody([['Plan', 0], ['Scope', 1], ['Risks', 2], ['Build', 0], ['Ship', 0], ['Beta', 1]].map(([x, lv]) => m.paragraph(x, { level: lv, bullet: { type: 'char', char: '•' } }, { size: 24 }))) });
        o.insertElement(t);
        const s = o.insertShape('rect', { x: 820, y: 120, w: 260, h: 150 });
        const t2 = m.makeElement('text', { name: 'Linkable', x: 700, y: 420, w: 480, h: 80, text: m.textBody([m.paragraph('Read the docs here', {}, { size: 28 })]) });
        o.insertElement(t2);
        o.addSlide('title-content'); o.addSlide('blank'); o.addSlide('blank');
        st.change('show', (d) => { d.customShows = [{ id: 'cs1', name: 'Short Show', slides: [d.slides[2].id, d.slides[3].id] }]; });
        st.goto(st.doc.slides[0].id);
        return { text: t.id, shape: s.id, text2: t2.id, slide3: st.doc.slides[2].id, sess: __msm.sessions.list.indexOf(__msm.sessions.active) }; })()`);
      ok(ids.text && ids.shape && ids.text2, JSON.stringify(ids));
      noErrors();
    });

    // ───────────── Diagram Graphic ─────────────
    await test('diagram', '[F:EXT-001] right-click › Convert to Diagram Graphic: gallery tiles, hover live preview, Hierarchy keeps the bullet levels', async () => {
      await click(await E(`__xt.rect(__xt.node('${ids.text}'))`), 'text box');
      await rightClick(await E(`__xt.rect(__xt.node('${ids.text}'))`), 'text box');
      await pick('Convert to Diagram Graphic…');
      await dlgOpen('diagram-convert');
      ok(await E('document.querySelectorAll("#diagram-convert-overlay .xsa-cell").length') >= 12, 'layout tiles');
      ok(await E('document.querySelectorAll("#diagram-convert-overlay .xsa-cell .slide").length') >= 12, 'each tile is a live picture of the text');
      ok(/6 items, 3 levels/.test(await E('document.querySelector("[data-testid=xsa-info]").textContent')), 'item / level count');
      await hover(await E('__xt.inDlg(\'.xsa-cell[data-layout="basicCycle"]\')'), 'cycle tile');
      ok(await E('document.querySelector("[data-testid=xsa-preview]").dataset.layout') === 'basicCycle', 'hover previews the layout');
      await click(await E('__xt.inDlg(\'.xsa-cell[data-layout="orgChart"]\')'), 'hierarchy tile');
      ok(await E('document.querySelector("[data-testid=xsa-preview]").dataset.layout') === 'orgChart', 'picked');
      await click(await E('__xt.dlgBtn("Convert")'), 'Convert');
      await sleep(300);
      const g = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.type === "group")))');
      ok(g && g.diagram.kind === 'hierarchy' && g.diagram.variant === 'orgChart', JSON.stringify(g?.diagram));
      ok(JSON.stringify(g.diagram.items) === JSON.stringify(['Plan', 'Scope', 'Risks', 'Build', 'Ship', 'Beta']) && JSON.stringify(g.diagram.levels) === '[0,1,2,0,0,1]', JSON.stringify(g.diagram));
      ok(!(await E(`!!__xt.el('${ids.text}')`)), 'the text box was replaced');
      ok(g.children.filter((c) => c.type === 'line').length === 3, 'connectors between levels');
      ok(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="${g.id}"] .el-shape')`), 'drawn on the slide');
      ids.sa = g.id;
      // one undo step brings the text back, redo the diagram graphic
      await E('__msm.run("undo")'); await sleep(200);
      ok(await E(`!!__xt.el('${ids.text}')`) && !(await E(`!!__xt.el('${g.id}')`)), 'undo');
      await E('__msm.run("redo")'); await sleep(200);
      ok(await E(`!!__xt.el('${g.id}')`), 'redo');
      noErrors();
    });

    await test('diagram', '[F:EXT-001][F:EXT-017] Change Layout (Format pane) and the PPTX data model keeps the levels', async () => {
      await E(`__msm.store.select(['${ids.sa}'])`); await sleep(200);
      ok(await E('[...document.querySelectorAll("#inspector .insp-sec h4")].some((h) => /Diagram Graphic Design/.test(h.textContent))'), 'Diagram Graphic section in the Format pane');
      await click(await E('__xt.rect([...document.querySelectorAll("#inspector button")].find((b) => /Change Diagram Graphic Layout/.test(b.textContent)))'), 'Change Layout');
      await dlgOpen('diagram-convert');
      await click(await E('__xt.inDlg(\'.xsa-cell[data-layout="verticalBullet"]\')'), 'vertical bullet tile');
      await click(await E('__xt.dlgBtn("Apply")'), 'Apply');
      await sleep(300);
      const g = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.type === "group")))');
      ok(g.diagram.variant === 'verticalBullet' && g.diagram.kind === 'list', JSON.stringify(g.diagram));
      ok(JSON.stringify(g.diagram.levels) === '[0,1,2,0,0,1]', 'levels kept');
      ids.sa = g.id;
      // PPTX through the wasm core: levels survive (data model tree)
      const back = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const F = await import('/js/io/formats.js');
        const bytes = await P.packBundle(D.docToBundle(await F.forExport(__msm.store.doc), __msm.store.media), 'pptx');
        const { doc } = D.bundleToDoc(await P.openDocumentBytes(bytes, 'x.pptx'));
        const g = doc.slides[0].elements.find((e) => e.type === 'group'); return g.diagram; })()`);
      ok(JSON.stringify(back.levels) === '[0,1,2,0,0,1]' && back.items[2] === 'Risks', JSON.stringify(back));
      noErrors();
    });

    await test('diagram', '[F:EXT-002] Convert to Text (context menu): a bulleted text box with the levels', async () => {
      await rightClick(await E(`__xt.rect(__xt.node('${ids.sa}'))`), 'Diagram Graphic');
      await pick('Convert to Text');
      const tb = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.type === "text" && e.text.paragraphs.length === 6)))');
      ok(tb, 'text box made');
      ok(tb.text.paragraphs.map((x) => `${x.runs[0].text}:${x.level}`).join(',') === 'Plan:0,Scope:1,Risks:2,Build:0,Ship:0,Beta:1', JSON.stringify(tb.text.paragraphs.map((x) => x.runs[0].text)));
      ok(!(await E('__msm.store.slide.elements.some((e) => e.type === "group")')), 'no diagram graphic left');
      ids.text = tb.id;
      noErrors();
    });

    await test('diagram', '[F:EXT-003] Format › Convert to Diagram Graphic (Basic Process), then Insert › Diagram Graphic › Convert to Shapes: ungrouped shapes', async () => {
      await E(`__msm.store.select(['${ids.text}'])`); await sleep(150);
      await menubar('format', 'Diagram Graphic', 'Convert to Diagram Graphic…');
      await dlgOpen('diagram-convert');
      await dbl(await E('__xt.inDlg(\'.xsa-cell[data-layout="basicProcess"]\')'), 'process tile (double-click converts)');
      await sleep(300);
      const g = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.type === "group")))');
      ok(g?.diagram?.variant === 'basicProcess', 'process');
      const n0 = await E('__msm.store.slide.elements.length');
      await menubar('insert', 'Diagram Graphic', 'Convert to Shapes');
      const els = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements))');
      ok(!els.some((e) => e.type === 'group'), 'no group');
      ok(els.length === n0 - 1 + g.children.length, `${els.length} elements`);
      ok(els.filter((e) => e.type === 'shape' && e.text?.paragraphs?.[0]?.runs?.[0]?.text === 'Plan').length === 1, 'Plan shape');
      ok(await E('__msm.store.selection.length') === g.children.length, 'the shapes are selected');
      noErrors();
    });

    // ───────────── hyperlinks ─────────────
    await test('links', '[F:EXT-012][F:EXT-015] selected text › Ctrl+K: web address with a ScreenTip, theme link colour, title tooltip', async () => {
      await dbl(await E(`__xt.rect(__xt.node('${ids.text2}'))`), 'linkable text');
      await p.waitFor('!!__msm.canvas.editing', 4000);
      // select the word "docs"
      await E(`(() => { const ed = __msm.canvas.editing.el; const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.nodeValue.indexOf('docs'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 4); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return 1; } } return 0; })()`);
      await p.key('k', 'KeyK', 2);
      await dlgOpen('hyperlink');
      ok(await E('document.querySelector("[data-testid=xl-display]").value') === 'docs', 'text to display = the selection');
      ok(await E('document.querySelectorAll("#hyperlink-overlay .xl-kind").length') === 4, 'four Link to kinds');
      await type('[data-testid=xl-address]', 'www.example.com/docs');
      await click(await E('__xt.inDlg("[data-testid=xl-tip]")'), 'ScreenTip…');
      await p.waitFor('[...document.querySelectorAll(".dialog-overlay.visible")].length >= 2', 4000);
      await E('(() => { const i = __xt.dlg().querySelector("input"); i.focus(); i.select(); return 1; })()');
      await p.type('Opens the documentation');
      await click(await E('__xt.dlgBtn("OK")'), 'tip OK');
      ok(/Opens the documentation/.test(await E('document.querySelector("[data-testid=xl-tip-text]").textContent')), 'tip shown');
      await click(await E('__xt.dlgBtn("OK")'), 'link OK');
      await sleep(200);
      if (await E('!!__msm.canvas.editing')) await E('__msm.canvas.endEdit()');
      await sleep(200);
      const runs = (await E(`__xt.el('${ids.text2}')`)).text.paragraphs[0].runs;
      const linked = runs.find((r) => r.link);
      ok(linked && linked.text === 'docs' && linked.link.kind === 'url' && linked.link.url === 'https://www.example.com/docs' && linked.link.tip === 'Opens the documentation', JSON.stringify(runs));
      ok(runs.filter((r) => !r.link).map((r) => r.text).join('') === 'Read the  here', 'other words untouched');
      const a = await E(`(() => { const a = __xt.node('${ids.text2}').querySelector('a.tl'); return a && { title: a.title, color: getComputedStyle(a).color, deco: getComputedStyle(a).textDecorationLine }; })()`);
      const link = await E('__msm.store.doc.theme.colors.link');
      const hex = (c) => '#' + c.match(/\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join('');
      ok(a && a.title === 'Opens the documentation' && hex(a.color) === link.toLowerCase() && a.deco === 'underline', JSON.stringify(a) + link);
      noErrors();
    });

    await test('links', '[F:EXT-011] Insert › Hyperlink on a shape: E-mail Address with a subject', async () => {
      await click(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await menubar('insert', 'Links & Actions', 'Hyperlink…');
      await dlgOpen('hyperlink');
      ok(await E('document.querySelector("[data-testid=xl-display]").disabled'), 'no text to display for a whole object');
      await click(await E('__xt.inDlg("[data-testid=xl-kind-email]")'), 'E-mail Address');
      await type('[data-testid=xl-email]', 'team@example.com');
      await type('[data-testid=xl-subject]', 'Slides & notes');
      await click(await E('__xt.dlgBtn("OK")'), 'OK');
      const l = (await E(`__xt.el('${ids.shape}')`)).link;
      ok(l && l.kind === 'url' && l.url === 'mailto:team@example.com?subject=Slides%20%26%20notes', JSON.stringify(l));
      ok(/team@example\.com/.test(await E('document.querySelector("#inspector").textContent')), 'Format pane shows the link');
      noErrors();
    });

    await test('links', '[F:EXT-007][F:EXT-013][F:EXT-008] right-click › Edit Link: Place in This Document (slide title) with preview, then Open Link goes there', async () => {
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      const labels = await E('__xt.menuLabels()');
      ok(['Edit Link…', 'Open Link', 'Copy Link', 'Remove Link'].every((x) => labels.includes(x)), labels.join('|'));
      await pick('Edit Link…');
      await dlgOpen('hyperlink');
      ok(await E('document.querySelector("#hyperlink-overlay .xl-kind.active").dataset.kind') === 'email', 'opens on the e-mail page');
      ok(await E('document.querySelector("[data-testid=xl-email]").value') === 'team@example.com', 'current address');
      await click(await E('__xt.inDlg("[data-testid=xl-kind-place]")'), 'Place in This Document');
      ok(await E('["First Slide","Last Slide","Next Slide","Previous Slide"].every((x) => [...document.querySelectorAll("#hyperlink-overlay .xl-opt")].some((o) => o.textContent.trim() === x))'), 'first / last / next / previous');
      ok(await E('[...document.querySelectorAll("#hyperlink-overlay .xl-opt")].some((o) => o.textContent.trim() === "Short Show")'), 'custom shows listed');
      await click(await E(`__xt.inDlg('.xl-opt[data-place="slide:${ids.slide3}"]')`), 'slide 3');
      ok(await E('!!document.querySelector("[data-testid=xl-preview] .slide")'), 'slide preview');
      await click(await E('__xt.dlgBtn("OK")'), 'OK');
      const l = (await E(`__xt.el('${ids.shape}')`)).link;
      ok(l.kind === 'slide' && l.slide === ids.slide3, JSON.stringify(l));
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await pick('Open Link');
      ok(await E('__msm.store.slide.id') === ids.slide3, 'went to the linked slide');
      await E('__msm.store.goto(__msm.store.doc.slides[0].id)'); await sleep(300);
      noErrors();
    });

    await test('links', '[F:EXT-013][F:EXT-009][F:EXT-010] custom show with "show and return", Copy Link, Remove Link', async () => {
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await pick('Edit Link…');
      await dlgOpen('hyperlink');
      ok(await E('document.querySelector("#hyperlink-overlay .xl-kind.active").dataset.kind') === 'place', 'place page');
      await click(await E('__xt.inDlg(\'.xl-opt[data-place="show:cs1"]\')'), 'Short Show');
      await click(await E('__xt.dlgBtn("OK")'), 'OK');
      const l = (await E(`__xt.el('${ids.shape}')`)).link;
      ok(l.kind === 'customShow' && l.show === 'cs1' && l.returnAfter === true, JSON.stringify(l));
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await pick('Copy Link');
      await p.waitFor('/Link copied/.test(document.getElementById("toast-host").textContent)', 4000);
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await pick('Remove Link');
      ok(!(await E(`__xt.el('${ids.shape}')`)).link, 'removed');
      await rightClick(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      const labels = await E('__xt.menuLabels()');
      ok(labels.includes('Hyperlink…') && !labels.includes('Remove Link'), labels.join('|'));
      await p.key('Escape'); await sleep(200);
      noErrors();
    });

    await test('links', '[F:EXT-014] Create New Document: the link names the new file and the document opens in a new tab', async () => {
      const tabs0 = await E('__msm.sessions.list.length');
      await click(await E(`__xt.rect(__xt.node('${ids.shape}'))`), 'shape');
      await p.key('k', 'KeyK', 2);
      await dlgOpen('hyperlink');
      await click(await E('__xt.inDlg("[data-testid=xl-kind-newdoc]")'), 'Create New Document');
      await type('[data-testid=xl-docname]', 'Linked Deck');
      ok(/Linked Deck\.spch$/.test(await E('document.querySelector("[data-testid=xl-docpath]").textContent')), 'full path');
      await click(await E('__xt.dlgBtn("OK")'), 'OK');
      await p.waitFor(`__msm.sessions.list.length === ${tabs0 + 1}`, 15000).catch(async (e) => { throw new Error(`${e.message}: ${await E('JSON.stringify({ tabs: __msm.sessions.list.length, dialogs: [...document.querySelectorAll(".dialog-overlay.visible")].map((d) => d.id), toast: document.getElementById("toast-host")?.textContent })')}`); });
      ok(await E('__msm.store.doc.title') === 'Linked Deck', 'the new document is the active tab');
      await E(`(async () => { const m = await import("/js/editor/docTabs.js"); await m.selectTab(__msm.sessions.list[${ids.sess}]); return 1; })()`);
      await sleep(500);
      const l = (await E(`__xt.el('${ids.shape}')`)).link;
      ok(l && l.kind === 'file' && l.path === 'Linked Deck.spch', JSON.stringify(l));
      noErrors();
    });

    await test('links', '[F:EXT-015][F:EXT-012] slide show: link colour, ScreenTip, a run link to a slide follows and turns the followed colour', async () => {
      // the text link becomes a link to slide 3 (run link object)
      await E(`__msm.store.change('link', () => { const e = __msm.store.slide.elements.find((x) => x.id === '${ids.text2}'); for (const r of e.text.paragraphs[0].runs) if (r.link) r.link = { kind: 'slide', slide: '${ids.slide3}', tip: 'To slide 3' }; })`);
      await E('__msm.run("playCurrent")');
      await p.waitFor('!!document.querySelector("#inline-show .slide-layer a.tl")', 8000);
      await sleep(900);
      const a = await E('(() => { const a = document.querySelector("#inline-show .slide-layer a.tl"); return { title: a.title, color: getComputedStyle(a).color, fol: a.dataset.fol }; })()');
      ok(a.title === 'To slide 3', 'ScreenTip in the show');
      await click(await E('__xt.rect("#inline-show .slide-layer a.tl")'), 'run link');
      await sleep(900);
      ok(await E(`!!document.querySelector('#inline-show .slide[data-slide="${ids.slide3}"]')`), 'followed to slide 3');
      // back: the anchor shows the followed-hyperlink colour
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }))');
      await sleep(1000);
      const back = await E('(() => { const a = document.querySelector("#inline-show .slide-layer a.tl"); return a && { color: a.style.color, fol: a.dataset.fol }; })()');
      const hex = (c) => (c.startsWith('#') ? c : '#' + c.match(/\d+/g).slice(0, 3).map((v) => Number(v).toString(16).padStart(2, '0')).join(''));
      ok(back && hex(back.color) === back.fol.toLowerCase(), `followed colour ${JSON.stringify(back)}`);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await p.waitFor('!document.querySelector("#inline-show")', 6000);
      noErrors();
    });

    // ───────────── online video ─────────────
    await test('video', '[F:EXT-006] Insert › Video › Online Video: address, detection, start time, thumbnail fetched as the poster', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[1].id)'); await sleep(300);
      await menubar('insert', 'Media', 'Video', 'Online Video…');
      await dlgOpen('onlinevideo');
      await type('[data-testid=xov-input]', 'https://youtu.be/dQw4w9WgXcQ?t=30');
      await p.waitFor('/YouTube · dQw4w9WgXcQ/.test(document.querySelector("[data-testid=xov-detect]").textContent)', 4000);
      ok(await E('document.querySelector("[data-testid=xov-start]").value') === '0:30', 'start from the address');
      await type('[data-testid=xov-end]', '1:10');
      await click(await E('__xt.dlgBtn("Insert")'), 'Insert');
      await p.waitFor('__msm.store.slide.elements.some((e) => e.type === "onlineVideo")', 10000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.find((x) => x.type === "onlineVideo")))');
      ok(e.provider === 'youtube' && e.videoId === 'dQw4w9WgXcQ' && e.start === 30 && e.end === 70 && e.title === 'Test Clip', JSON.stringify(e));
      const m = await E(`(() => { const m = __msm.store.media.get('${e.poster}'); return { mime: m.mime, n: m.data.length }; })()`);
      ok(m.mime === 'image/jpeg' && m.n === BIG_JPEG.length, JSON.stringify(m));
      ok(await E(`!!__xt.node('${e.id}').querySelector('img.ov-poster')`), 'poster in the editor');
      ok(await E('[...document.querySelectorAll("#inspector .insp-sec h4")].some((h) => /Online Video/.test(h.textContent))'), 'Format pane section');
      ids.video = e.id;
      // the poster is in thumbnails and image export (print mode)
      const png = await E(`(async () => { const r = await import('/js/io/rasterize.js'); const b = await r.slideToPng(__msm.store.slide, __msm.store.doc, (id) => __msm.store.media.get(id), 320); return b.length; })()`);
      ok(png > 500, 'rasterised');
      noErrors();
    });

    await test('video', '[F:EXT-016] slide show: the play button starts the embedded player (start / end in the address); offline shows the poster and a notice', async () => {
      await E('__msm.run("playCurrent")');
      await p.waitFor('!!document.querySelector("#inline-show .ov-frame .ov-play")', 8000);
      await sleep(900);
      await click(await E('__xt.rect("#inline-show .ov-frame .ov-play")'), 'play');
      await p.waitFor('!!document.querySelector("#inline-show iframe.ov-player")', 4000);
      const src = await E('document.querySelector("#inline-show iframe.ov-player").src');
      ok(/youtube\.com\/embed\/dQw4w9WgXcQ\?/.test(src) && /start=30/.test(src) && /end=70/.test(src) && /autoplay=1/.test(src), src);
      ok(await E('!!document.querySelector("#inline-show")'), 'the click did not advance or end the show');
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await p.waitFor('!document.querySelector("#inline-show")', 6000);
      // offline
      await p.send('Network.enable');
      await p.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(200);
      ok(await E('navigator.onLine === false'), 'offline');
      await E('__msm.run("playCurrent")');
      await p.waitFor('!!document.querySelector("#inline-show .ov-offline")', 8000);
      ok(await E('!document.querySelector("#inline-show iframe") && !!document.querySelector("#inline-show img.ov-poster")'), 'poster, no player');
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await p.waitFor('!document.querySelector("#inline-show")', 6000);
      await p.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      noErrors();
    });

    await test('video', '[F:EXT-018] the online video goes out to a PPTX file and comes back', async () => {
      const back = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const F = await import('/js/io/formats.js');
        const bytes = await P.packBundle(D.docToBundle(await F.forExport(__msm.store.doc), __msm.store.media), 'pptx');
        const { doc, media } = D.bundleToDoc(await P.openDocumentBytes(bytes, 'x.pptx'));
        const e = doc.slides[1].elements.find((x) => x.type === 'onlineVideo'); return e && { e, poster: media.get(e.poster)?.mime }; })()`);
      ok(back && back.e.videoId === 'dQw4w9WgXcQ' && back.e.start === 30 && back.poster === 'image/jpeg', JSON.stringify(back));
      noErrors();
    });

    // ───────────── File › Export ─────────────
    await test('export', '[F:EXT-004] File › Export › Create Handouts as a DOCX Document: notes below slides, paste link → a .docx on disk', async () => {
      await E('__msm.store.change("title", (d) => { d.title = "Extras Deck"; d.slides[0].notes = "Say hello\\nand smile"; })');
      await menubar('file', 'Export', 'Create Handouts as a DOCX Document…');
      await dlgOpen('export-doc');   // package exportdoc: the item opens File › Export… with DOCX › Handouts chosen
      ok(await E('document.querySelector("#export-doc-overlay .xd-fmt.active").dataset.format') === 'word', 'DOCX');
      ok(await E('document.querySelectorAll("#export-doc-overlay [data-testid=xd-holayout] button").length') === 5, 'five layouts');
      ok(await E('[...document.querySelectorAll("#export-doc-overlay [data-testid=xd-holayout] button")].every((c) => c.querySelector("svg"))'), 'each with a picture');
      await click(await E('__xt.inDlg(\'[data-testid=xd-holayout] button[data-value="notesBelow"]\')'), 'notes below');
      await click(await E('__xt.inDlg("[data-testid=xd-holink-box]")'), 'paste link');
      await click(await E('__xt.dlgBtn("Export")'), 'Export');
      const bytes = await waitDownload('Extras Deck.docx');
      const z = await readZip(new Uint8Array(bytes));
      const doc = new TextDecoder().decode(z.get('word/document.xml'));
      ok([...z.keys()].filter((k) => k.startsWith('word/media/')).length === 4, 'a picture per slide');
      ok((doc.match(/<w:pageBreakBefore\/>/g) || []).length === 3, 'one slide per page');
      ok(doc.includes('Say hello') && doc.includes('and smile'), 'notes');
      ok((doc.match(/<w:hyperlink /g) || []).length === 4 && doc.includes('Extras Deck.spch'), 'paste link: the presentation under each slide');
      ok(new TextDecoder().decode(z.get('[Content_Types].xml')).includes('wordprocessingml.document.main+xml'), 'DOCX content type');
      fs.copyFileSync(path.join(downloads, 'Extras Deck.docx'), path.join(os.tmpdir(), 'msm-extras-last-handouts.docx'));
      noErrors();
    });

    await test('export', '[F:EXT-004] the outline-only layout writes titles and bullets without pictures', async () => {
      await menubar('file', 'Export', 'Create Handouts as a DOCX Document…');
      await dlgOpen('export-doc');
      await click(await E('__xt.inDlg(\'[data-testid=xd-holayout] button[data-value="outline"]\')'), 'outline');
      fs.rmSync(path.join(downloads, 'Extras Deck.docx'), { force: true });
      await click(await E('__xt.dlgBtn("Export")'), 'Export');
      const z = await readZip(new Uint8Array(await waitDownload('Extras Deck.docx')));
      const doc = new TextDecoder().decode(z.get('word/document.xml'));
      ok(![...z.keys()].some((k) => k.startsWith('word/media/')) && doc.includes('w:val="Heading1"') && doc.includes('Plan'), 'outline');
      noErrors();
    });

    await test('export', '[F:EXT-005] File › Export › Package Presentation: a ZIP with the .spch, the .pptx and a README (progress popup)', async () => {
      await menubar('file', 'Export', 'Package Presentation (Package for CD)…');
      await dlgOpen('package');
      ok(await E('document.querySelector("[data-testid=xpk-folder]").disabled'), 'web: no folder output');
      ok(/linked files, \d+ fonts/.test(await E('document.querySelector("[data-testid=xpk-summary]").textContent')), 'summary');
      await click(await E('__xt.dlgBtn("Package")'), 'Package');
      await p.waitFor('!!document.querySelector("#progress-overlay")', 4000).catch(() => {});
      const bytes = await waitDownload('Extras Deck.zip', 30000);
      const z = await readZip(new Uint8Array(bytes));
      const names = [...z.keys()];
      ok(names.includes('Extras Deck/Extras Deck.spch') && names.includes('Extras Deck/Extras Deck.pptx') && names.includes('Extras Deck/README.txt'), names.join(', '));
      const readme = new TextDecoder().decode(z.get('Extras Deck/README.txt'));
      ok(/\[Fonts\]/.test(readme) && /\[Linked files\]/.test(readme) && /Linked Deck\.spch|none/.test(readme), readme);
      // the packaged .spch opens
      const title = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const b = Uint8Array.from(atob(${JSON.stringify(Buffer.from(z.get('Extras Deck/Extras Deck.spch')).toString('base64'))}), (c) => c.charCodeAt(0)); return D.bundleToDoc(await P.unpackBytes(b)).doc.title; })()`);
      ok(title === 'Extras Deck', title);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    try { fs.rmSync(downloads, { recursive: true, force: true }); } catch { /* */ }
  }
}
