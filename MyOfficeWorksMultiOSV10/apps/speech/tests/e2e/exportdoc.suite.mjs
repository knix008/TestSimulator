// E2E of File › Export… (package exportdoc) with real mouse clicks: the toolbar button, the File menu,
// the slide list / sorter / canvas / object context menus; every format through the web download path
// (Page.setDownloadBehavior into a scratch folder) and the files checked on disk: Markdown with embedded
// data: pictures or a .zip with the pictures, a DOCX document (parts, headings, tables, pictures), a
// self-contained HTML page, PDF page counts; the range kinds (all / current / selected / custom with the
// page field and the thumbnail picker) give exactly the chosen slides.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..', '..');
const zipOf = async (buf) => { const { readZip } = await import(pathToFileURL(path.join(ROOT, 'src/js/io/zip.js')).href); return readZip(new Uint8Array(buf)); };
const pdfPages = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
const dec = (u8) => new TextDecoder().decode(u8);

// the sample deck, built in the page: 1 title · 2 lists, link, inline math, notes · 3 table, equation,
// picture, chart · 4 hidden · 5 closing
const BUILD = `(async () => {
  const M = await import('/js/core/model.js');
  const d = M.normalizeDoc(M.newDoc({ title: 'Export Deck', author: 'Tester' }));
  const T = (s, txt) => { s.elements.find((e) => e.placeholder === 'title').text = M.textBody([M.paragraph(txt)]); };
  T(d.slides[0], 'Opening Slide');
  const s2 = M.makeSlide(d, 'title-content'); T(s2, 'Plans Slide');
  s2.elements.find((e) => e.placeholder === 'body').text = M.textBody([
    M.paragraph('Grow revenue', { bullet: { type: 'char', char: '•' } }),
    { ...M.paragraph('', { bullet: { type: 'char', char: '•' }, level: 1 }), runs: [{ text: 'online ' }, { text: 'shop', b: true }, { text: ' — ' }, { text: 'link', link: 'https://example.com/x' }] },
    M.paragraph('Step one', { bullet: { type: 'num', style: '1.', start: 1 } }),
    M.paragraph('Step two', { bullet: { type: 'num', style: '1.', start: 1 } }),
    { ...M.paragraph(''), runs: [{ text: 'Area ' }, { text: 'πr²', math: { latex: '\\\\pi r^2' } }] },
  ]);
  s2.notes = 'Remember the numbers'; s2.notesBody = M.textBody([M.paragraph('Remember the numbers')]);
  const s3 = M.makeSlide(d, 'title-only'); T(s3, 'Data Slide');
  const tb = M.makeElement('table', { x: 60, y: 180, w: 560, h: 120, ...M.makeTable(2, 2, 560, 120) });
  [['Region', 'Value'], ['North', '42']].forEach((r, i) => r.forEach((c, j) => { tb.rows[i].cells[j].text = M.textBody([M.paragraph(c)]); }));
  const c = document.createElement('canvas'); c.width = 80; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#e11d48'; g.fillRect(0, 0, 80, 40);
  const bytes = Uint8Array.from(atob(c.toDataURL('image/png').split(',')[1]), (ch) => ch.charCodeAt(0));
  const media = new Map([['mpic', { mime: 'image/png', name: 'red.png', data: bytes }]]);
  d.media.mpic = { mime: 'image/png', name: 'red.png' };
  s3.elements.push(tb, M.makeElement('equation', { x: 700, y: 180, latex: 'E = mc^2' }), M.makeElement('image', { x: 60, y: 420, w: 160, h: 80, media: 'mpic', alt: { text: 'Red box' } }),
    M.makeElement('chart', { x: 700, y: 420, w: 400, h: 240, chart: { kind: 'column', categories: ['a', 'b'], series: [{ name: 's', values: [1, 2] }], title: 'Sales', legend: 'none' } }));
  const s4 = M.makeSlide(d, 'title-only'); T(s4, 'Hidden Slide'); s4.hidden = true;
  const s5 = M.makeSlide(d, 'title-only'); T(s5, 'Closing Slide');
  d.slides.push(s2, s3, s4, s5);
  await __msm.files.loadIntoTab(d, { media });
  return __msm.store.doc.slides.length;
})()`;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-xd-'));
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, restoreTabs: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|queryLocalFonts|NotAllowedError/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, button = 0, modifiers = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, modifiers, button: button === 2 ? 'right' : button ? 'left' : 'none', buttons: button ? (button === 2 ? 2 : 1) : 0, clickCount: 1 });
    const click = async (x, y, { right = false, wait = 220, ctrl = false } = {}) => { const m = ctrl ? 2 : 0; await mouse('mouseMoved', x, y, 0, m); await mouse('mousePressed', x, y, right ? 2 : 1, m); await sleep(60); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, modifiers: m, button: right ? 'right' : 'left', buttons: 0, clickCount: 1 }); await sleep(wait); };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; if (!el.closest('#context-menu, .ctx-submenu')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
    const clickSel = async (sel, opts) => { const r = await rect(sel); ok(r && r.w > 0, `missing ${sel}`); await click(r.cx, r.cy, opts); };
    const rowAt = (text) => E(`(() => { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && !r.classList.contains('disabled')); const t = ${JSON.stringify(text)}; rows.reverse(); const lab = (r) => (r.querySelector('.ctx-label')?.textContent || '').trim(); const hit = rows.find((r) => lab(r) === t); if (!hit) return null; hit.scrollIntoView({ block: 'nearest' }); const r = hit.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2, icon: !!hit.querySelector('.ctx-icon svg') }; })()`);
    const labels = () => E(`[...document.querySelectorAll('#context-menu .ctx-label, .ctx-submenu .ctx-label')].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim()).join(' | ')`);
    const walk = async (pathLabels) => {
      for (let i = 0; i < pathLabels.length; i++) {
        let r = null;
        for (let k = 0; k < 20 && !r; k++) { r = await rowAt(pathLabels[i]); if (!r) await sleep(100); }
        ok(r, `menu row "${pathLabels[i]}" — rows: ${await labels()}`);
        ok(r.icon, `menu row "${pathLabels[i]}" has a colour icon`);
        if (i < pathLabels.length - 1) { await mouse('mouseMoved', r.x - 4, r.y); await mouse('mouseMoved', r.x, r.y); await sleep(350); continue; }
        // re-measured right before the click; the row must be the element under that point
        const r2 = await rowAt(pathLabels[i]);
        const under = await E(`(() => { const el = document.elementFromPoint(${r2.x}, ${r2.y}); return (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(); })()`);
        ok(under === pathLabels[i], `row under the pointer "${under}" ≠ "${pathLabels[i]}"`);
        await click(r2.x, r2.y, { wait: 350 });
      }
    };
    const menu = async (bar, ...pathLabels) => { await E('window.ContextMenu?.hide?.(); 1'); if (await E(`!document.getElementById('menubar-${bar}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${bar}'))`)) await sleep(350); else await clickSel(`#menubar-${bar}`, { wait: 350 }); await walk(pathLabels); };
    const ctxMenu = async (x, y, ...pathLabels) => {
      for (let k = 0; k < 4; k++) {
        await click(x, y, { right: true, wait: 400 });
        if (await rowAt(pathLabels[0])) break;
        await E('window.ContextMenu?.hide?.(); 1'); await sleep(150);
      }
      await walk(pathLabels);
    };
    const dialogOpen = () => p.waitFor('!!document.querySelector("#export-doc-overlay.visible [data-testid=xd-dialog]")', 8000);
    const dialogGone = () => p.waitFor('!document.querySelector("#export-doc-overlay")', 8000);
    const pickFormat = (f) => clickSel(`#export-doc-overlay [data-format="${f}"]`, { wait: 200 });
    const pickSeg = (testid, value) => clickSel(`#export-doc-overlay [data-testid="${testid}"] button[data-value="${value}"]`, { wait: 150 });
    const segOn = (testid) => E(`document.querySelector('#export-doc-overlay [data-testid="${testid}"] button.on')?.dataset.value || null`);
    const exportBtn = () => clickSel('#export-doc-overlay #xd-ok', { wait: 300 });
    const clearDl = () => { for (const f of fs.readdirSync(dl)) fs.rmSync(path.join(dl, f), { force: true, recursive: true }); };
    /** Waits for one finished download whose name matches re → Buffer. */
    const download = async (re, timeout = 60000) => {
      const t0 = Date.now();
      let last = -1;
      for (;;) {
        const f = fs.readdirSync(dl).find((n) => re.test(n) && !n.endsWith('.crdownload'));
        if (f) { const size = fs.statSync(path.join(dl, f)).size; if (size > 0 && size === last) return { name: f, buf: fs.readFileSync(path.join(dl, f)) }; last = size; }
        if (Date.now() - t0 > timeout) throw new Error(`no download ${re}: ${fs.readdirSync(dl).join(', ')}; errors ${p.errors.join(' / ')}`);
        await sleep(250);
      }
    };
    const slideHeadings = (md) => [...md.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
    /** Export as Markdown (embedded) with the dialog that is open → the slide numbers in the file. */
    const mdNumbers = async () => {
      await pickFormat('md');
      await pickSeg('xd-images', 'embed');
      clearDl();
      await exportBtn();
      await dialogGone();
      const { buf } = await download(/\.md$/);
      return slideHeadings(buf.toString('utf8'));
    };
    const thumbRow = (n) => `#slides-list .thumb-row[data-id="${n}"]`;
    const slideId = (n) => E(`__msm.store.doc.slides[${n - 1}].id`);

    await test('setup', 'the page starts and the sample deck opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 25000);
      ok(await E(BUILD) === 5, 'five slides');
      await p.waitFor('document.getElementById("start-page").hidden', 8000);
      await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dl });
      await sleep(400);
      noErrors();
    });

    await test('exportdoc', '[F:EXP-010] [F:EXP-001] the toolbar Export button opens the Export dialog: five formats with colour icons, aligned label grid, no hint lines, red close', async () => {
      const r = await rect('#tb-exportDoc');
      ok(r && r.w > 0, 'toolbar button');
      ok(await E(`!!document.querySelector('#tb-exportDoc svg') && /Export/.test(document.querySelector('#tb-exportDoc').title)`), 'icon and tooltip');
      ok(await E(`(() => { const bar = document.getElementById('toolbar'); return bar.scrollWidth <= bar.clientWidth + 1; })()`), 'toolbar not clipped');
      await click(r.cx, r.cy, { wait: 400 });
      await dialogOpen();
      const info = await E(`(() => {
        const ov = document.querySelector('#export-doc-overlay');
        const fmts = [...ov.querySelectorAll('.xd-fmt')].map((b) => ({ id: b.dataset.format, icon: !!b.querySelector('svg'), w: b.scrollWidth <= b.clientWidth + 1 }));
        const rows = [...ov.querySelectorAll('.xd-opts .dlg-row')].filter((r) => r.getClientRects().length);
        const lx = new Set(rows.map((r) => Math.round(r.querySelector('.dlg-label').getBoundingClientRect().left)));
        const cx = new Set(rows.map((r) => Math.round(r.querySelector('.dlg-ctl').getBoundingClientRect().left)));
        const btns = [...ov.querySelectorAll('.dialog-footer button, .xd-seg button, .xd-tool')].filter((b) => b.getClientRects().length);
        const box = ov.querySelector('.dialog-box').getBoundingClientRect(); const cut = btns.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim()).concat([...ov.querySelectorAll('.xd-opts label, .xd-opts button')].filter((l) => l.getClientRects().length && l.getBoundingClientRect().right > box.right - 8).map((l) => 'outside: ' + l.textContent.trim()));
        return { fmts, lx: lx.size, cx: cx.size, hints: ov.querySelectorAll('.dlg-hint').length, footIcons: [...ov.querySelectorAll('.dialog-footer button')].every((b) => b.querySelector('svg')), cut,
          close: getComputedStyle(ov.querySelector('.dialog-close-btn')).color, range: ov.querySelector('[data-testid=xd-range] button.on')?.dataset.value };
      })()`);
      ok(info.fmts.map((f) => f.id).join() === 'html,word,pdf,md,images' && info.fmts.every((f) => f.icon && f.w), JSON.stringify(info.fmts));
      ok(info.lx === 1 && info.cx === 1, `labels / controls in one grid: ${info.lx} / ${info.cx}`);
      ok(info.hints === 0, 'no hint lines (tooltips instead)');
      ok(info.footIcons && !info.cut.length, `buttons with icons, none cut: ${info.cut}`);
      ok(info.range === 'all', 'range All by default');
      // every format shows its own options without page errors
      for (const f of ['word', 'pdf', 'md', 'images', 'html']) {
        await pickFormat(f);
        ok(await E(`document.querySelector('#export-doc-overlay .xd-fmt.active').dataset.format`) === f, f);
        const kinds = await E(`[...document.querySelectorAll('#export-doc-overlay [data-testid=xd-kind] button')].map((b) => b.dataset.value)`);
        for (const k of kinds.length ? kinds : [null]) {
          if (k) await pickSeg('xd-kind', k);
          const out = await E(`(() => { const ov = document.querySelector('#export-doc-overlay'); const box = ov.querySelector('.dialog-box').getBoundingClientRect(); return [...ov.querySelectorAll('.xd-opts label, .xd-opts button, .xd-opts select')].filter((l) => l.getClientRects().length && (l.getBoundingClientRect().right > box.right - 8 || l.scrollWidth > l.clientWidth + 1)).map((l) => l.textContent.trim().slice(0, 40)); })()`);
          ok(!out.length, `${f}/${k}: cut or outside the dialog: ${out.join(' | ')}`);
        }
      }
      await pickFormat('html'); await pickSeg('xd-kind', 'document');
      await clickSel('#export-doc-overlay .dialog-close-btn', { wait: 300 });
      await dialogGone();
      noErrors();
    });

    await test('exportdoc', '[F:EXP-001] [F:EXP-004] File › Export › Export… → Markdown, pictures embedded: data: pictures in the .md, hidden slide left out', async () => {
      await menu('file', 'Export', 'Export…');
      await dialogOpen();
      await pickFormat('md');
      await pickSeg('xd-images', 'embed');
      ok(await segOn('xd-embedstyle') === 'reference', 'reference style by default');
      clearDl();
      await exportBtn();
      await dialogGone();
      const { name, buf } = await download(/\.md$/);
      const md = buf.toString('utf8');
      ok(name === 'Export Deck.md', name);
      ok(md.startsWith('---\ntitle: "Export Deck"'), 'front matter');
      ok(slideHeadings(md).join() === '1,2,3,5', `slides ${slideHeadings(md)}`);
      ok(md.includes('- Grow revenue\n  - online **shop** — [link](https://example.com/x)') && md.includes('1. Step one\n2. Step two'), 'lists and link');
      ok(md.includes('$\\pi r^2$') && md.includes('$$\nE = mc^2\n$$'), 'equations');
      ok(md.includes('| Region | Value |\n| --- | --- |\n| North | 42 |'), 'GFM table');
      ok(md.includes('> **Speaker Notes**') && md.includes('> Remember the numbers'), 'notes');
      ok(/!\[Red box\]\[img-slide-03-1\]/.test(md) && /\n\[img-slide-03-1\]: data:image\/png;base64,[A-Za-z0-9+/=]{40,}/.test(md), 'embedded picture (reference definition)');
      ok(/\[img-slide-03-2\]: data:image\/png;base64,/.test(md), 'the chart as an embedded picture');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-004] File › Export › Export as Markdown… with separate files: a .zip with the .md and the pictures folder', async () => {
      await menu('file', 'Export', 'Export as Markdown…');
      await dialogOpen();
      ok(await E(`document.querySelector('#export-doc-overlay .xd-fmt.active').dataset.format`) === 'md', 'Markdown preset');
      await pickSeg('xd-images', 'files');
      clearDl();
      await exportBtn();
      await dialogGone();
      const { name, buf } = await download(/\.zip$/);
      ok(name === 'Export Deck.zip', name);
      const z = await zipOf(buf);
      const names = [...z.keys()];
      ok(names.includes('Export Deck.md') && names.includes('Export Deck_images/slide-03-1.png') && names.includes('Export Deck_images/slide-03-2.png'), names.join(', '));
      const md = dec(z.get('Export Deck.md'));
      ok(md.includes('![Red box](<Export Deck_images/slide-03-1.png>)') && !md.includes('data:image'), 'file references');
      ok(dec(z.get('Export Deck_images/slide-03-1.png').subarray(1, 4)) === 'PNG', 'a PNG file');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-002] File › Export › Export as DOCX Document…: .docx parts, Heading 1 per slide, numbering, table, pictures, equation, contents', async () => {
      await menu('file', 'Export', 'Export as DOCX Document…');
      await dialogOpen();
      ok(await E(`document.querySelector('#export-doc-overlay .xd-fmt.active').dataset.format`) === 'word' && await segOn('xd-kind') === 'document', 'DOCX document preset');
      await clickSel('#export-doc-overlay [data-testid="xd-toc-box"]', { wait: 120 });
      await pickSeg('xd-orient', 'landscape');
      clearDl();
      await exportBtn();
      await dialogGone();
      const { name, buf } = await download(/\.docx$/);
      ok(name === 'Export Deck.docx', name);
      const z = await zipOf(buf);
      for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml', 'docProps/app.xml']) ok(z.has(part), `part ${part}`);
      const doc = dec(z.get('word/document.xml'));
      ok((doc.match(/<w:pStyle w:val="Heading1"\/>/g) || []).length === 4, 'four slide headings (hidden slide out)');
      ok(doc.includes('Plans Slide') && doc.includes('Closing Slide') && !doc.includes('Hidden Slide'), 'titles');
      ok(doc.includes('<w:tbl>') && doc.includes('<w:tblHeader/>') && doc.includes('>Region<'), 'table');
      ok((doc.match(/<w:drawing>/g) || []).length >= 2 && [...z.keys()].some((k) => k.startsWith('word/media/')), 'pictures');
      ok(doc.includes('<m:oMath>') && doc.includes('TOC \\o') && doc.includes('w:orient="landscape"'), 'equation, contents, landscape');
      ok(/<w:numId w:val="1"\/>/.test(doc) && /<w:numId w:val="2"\/>/.test(doc), 'bullet and numbered lists');
      ok(doc.includes('Remember the numbers') && doc.includes('w:val="Notes"'), 'notes');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-006] File › Export › Export as HTML Document…: one self-contained page with data: pictures, sections, MathML, table', async () => {
      await menu('file', 'Export', 'Export as HTML Document…');
      await dialogOpen();
      await pickSeg('xd-images', 'embed');
      clearDl();
      await exportBtn();
      await dialogGone();
      const { buf } = await download(/\.html$/);
      const html = buf.toString('utf8');
      ok(html.startsWith('<!doctype html>') && !/<(script|link)\b/.test(html) && !/ src="(?!data:)/.test(html), 'self-contained');
      ok((html.match(/<section class="slide"/g) || []).length === 4, 'four slides');
      ok(/<img src="data:image\/png;base64,[^"]+" alt="Red box"/.test(html) && html.includes('<math') && html.includes('<th>Region</th>'), 'picture, MathML, table');
      ok(html.includes('@media print') && html.includes('prefers-color-scheme:dark'), 'print and dark CSS');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-005] custom range: a bad range marks the field with a tooltip and disables Export; the picker and the field stay in step; Select All / None', async () => {
      await clickSel('#tb-exportDoc', { wait: 400 });
      await dialogOpen();
      await pickSeg('xd-range', 'custom');
      await p.waitFor('document.querySelectorAll("#export-doc-overlay .xd-thumb").length === 5', 5000);
      await p.waitFor('document.querySelectorAll("#export-doc-overlay .xd-thumb canvas").length === 5', 15000);
      await clickSel('#export-doc-overlay [data-testid="xd-select-none"]', { wait: 150 });
      ok(await E('document.querySelector("#export-doc-overlay #xd-ok").disabled'), 'nothing chosen → disabled');
      await clickSel('#export-doc-overlay [data-testid="xd-range-text"]', { wait: 100 });
      await p.type('2-3, 9');
      await sleep(200);
      const bad = await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); return { invalid: i.classList.contains('invalid'), tip: i.title, dis: document.querySelector('#export-doc-overlay #xd-ok').disabled }; })()`);
      ok(bad.invalid && /Not a valid page range: 9/.test(bad.tip) && bad.dis, JSON.stringify(bad));
      await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); i.select(); return 1; })()`);
      await p.type('2-3');
      await sleep(200);
      const ticked = () => E(`[...document.querySelectorAll('#export-doc-overlay .xd-thumb input')].filter((b) => b.checked).map((b) => +b.dataset.n).join()`);
      ok(await ticked() === '2,3', `picker follows the field: ${await ticked()}`);
      ok(!(await E('document.querySelector("#export-doc-overlay #xd-ok").disabled')), 'valid → enabled');
      await clickSel('#export-doc-overlay .xd-thumb[data-n="5"] input', { wait: 150 });
      ok(await E(`document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]').value`) === '2-3, 5', 'field follows the picker');
      ok(/3 slides/.test(await E(`document.querySelector('#export-doc-overlay [data-testid="xd-count"]').textContent`)), 'count');
      await clickSel('#export-doc-overlay [data-testid="xd-select-all"]', { wait: 150 });
      ok(await ticked() === '1,2,3,4,5', 'select all');
      await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); i.select(); return 1; })()`);
      await p.type('4-');
      await sleep(150);
      ok((await mdNumbers()).join() === '4,5', 'custom "4-" → slides 4 (hidden, named explicitly) and 5');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-003] PDF: slides with a custom range, document (web picture PDF), notes pages and handouts — page counts', async () => {
      const pdfRun = async (kind, setup) => {
        await clickSel('#tb-exportDoc', { wait: 400 });
        await dialogOpen();
        await pickFormat('pdf');
        await pickSeg('xd-kind', kind);
        if (setup) await setup();
        clearDl();
        await exportBtn();
        await dialogGone();
        const { buf } = await download(/\.pdf$/, 90000);
        ok(buf.subarray(0, 5).toString() === '%PDF-', 'a PDF');
        return pdfPages(buf);
      };
      const n1 = await pdfRun('slides', async () => { await pickSeg('xd-range', 'custom'); await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); i.select(); return 1; })()`); await clickSel('#export-doc-overlay [data-testid="xd-range-text"]', { wait: 80 }); await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); i.select(); return 1; })()`); await p.type('1-2, 5'); await sleep(150); });
      ok(n1 === 3, `slides PDF pages ${n1}`);
      const n2 = await pdfRun('notes', async () => { await pickSeg('xd-range', 'all'); });
      ok(n2 === 4, `notes pages ${n2}`);
      const n3 = await pdfRun('handouts', async () => { await pickSeg('xd-perpage', '2'); });
      ok(n3 === 2, `handout pages (2 per page, 4 slides) ${n3}`);
      const n4 = await pdfRun('document');
      ok(n4 >= 1, `document pages ${n4}`);
      noErrors();
    });

    await test('exportdoc', '[F:EXP-007] slide list menu › Export This Slide… → range Current → only that slide', async () => {
      await E('__msm.ui.setView?.("normal"); 1');
      const id3 = await slideId(3);
      await clickSel(thumbRow(id3), { wait: 300 });
      const r = await rect(thumbRow(id3));
      await ctxMenu(r.cx, r.cy, 'Export This Slide…');
      await dialogOpen();
      ok(await segOn('xd-range') === 'current', 'range Current');
      ok((await mdNumbers()).join() === '3', 'only slide 3');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-008] slide sorter: Ctrl+click two slides, menu › Export Selected Slides… → exactly those slides (also from the slide list)', async () => {
      await E('__msm.run("viewSorter"); 1');
      await p.waitFor('document.querySelectorAll("#sorter-view .sorter-item").length === 5', 5000);
      const [id2, id5] = [await slideId(2), await slideId(5)];
      await sleep(500);   // the sorter has drawn its thumbnails
      for (let k = 0; k < 3 && (await E('__msm.store.slideId')) !== id2; k++) await clickSel(`#sorter-view .sorter-item[data-id="${id2}"]`, { wait: 300 });
      ok((await E('__msm.store.slideId')) === id2, 'slide 2 picked');
      await clickSel(`#sorter-view .sorter-item[data-id="${id5}"]`, { wait: 250, ctrl: true });
      ok((await E('__msm.store.slideSelection.length')) === 2, 'two selected');
      const r = await rect(`#sorter-view .sorter-item[data-id="${id5}"]`);
      await ctxMenu(r.cx, r.cy, 'Export Selected Slides…');
      await dialogOpen();
      ok(await segOn('xd-range') === 'selected', 'range Selected');
      const got = (await mdNumbers()).join();
      await E('__msm.ui.setView("normal"); 1');
      ok(got === '2,5', `slides 2 and 5: ${got}`);
      await sleep(300);
      // the same from the slide list
      const id1 = await slideId(1);
      await clickSel(thumbRow(id1), { wait: 250 });
      await clickSel(thumbRow(await slideId(3)), { wait: 250, ctrl: true });
      const r2 = await rect(thumbRow(id1));
      await ctxMenu(r2.cx, r2.cy, 'Export Selected Slides…');
      await dialogOpen();
      const got2 = (await mdNumbers()).join();
      ok(got2 === '1,3', `slides 1 and 3: ${got2}`);
      noErrors();
    });

    await test('exportdoc', '[F:EXP-009] canvas menu and object menu › Export Slide… → the current slide', async () => {
      await E('__msm.ui.setView("normal"); 1');
      await sleep(300);
      const id5 = await slideId(5);
      await clickSel(thumbRow(id5), { wait: 400 });
      // an empty part of the slide (title-only layout: the lower half is empty)
      const s = await rect('#canvas-slide-host');
      await ctxMenu(s.x + s.w * 0.5, s.y + s.h * 0.8, 'Export Slide…');
      await dialogOpen();
      ok(await segOn('xd-range') === 'current', 'range Current');
      ok((await mdNumbers()).join() === '5', 'slide 5');
      // object menu: the table of slide 3
      await clickSel(thumbRow(await slideId(3)), { wait: 400 });
      const tid = await E(`__msm.store.slide.elements.find((e) => e.type === 'table').id`);
      const tr = await rect(`#canvas-slide-host [data-id="${tid}"]`);
      ok(tr, 'table on the canvas');
      await click(tr.cx, tr.y + 6, { wait: 250 });
      await ctxMenu(tr.cx, tr.y + 6, 'More', 'Export Slide…');   // the object menu keeps it under More
      await dialogOpen();
      ok((await mdNumbers()).join() === '3', 'slide 3 from the object menu');
      noErrors();
    });

    await test('exportdoc', '[F:EXP-011] pictures, presentation player and DOCX handouts follow the chosen range', async () => {
      const open = async (fmt, kind) => { await clickSel('#tb-exportDoc', { wait: 400 }); await dialogOpen(); await pickFormat(fmt); if (kind) await pickSeg('xd-kind', kind); await pickSeg('xd-range', 'custom'); await clickSel('#export-doc-overlay [data-testid="xd-range-text"]', { wait: 80 }); await E(`(() => { const i = document.querySelector('#export-doc-overlay [data-testid="xd-range-text"]'); i.select(); return 1; })()`); await p.type('2-3'); await sleep(150); clearDl(); await exportBtn(); await dialogGone(); };
      await open('images');
      const zip = await zipOf((await download(/\.zip$/)).buf);
      ok([...zip.keys()].sort().join() === 'Export Deck-02.png,Export Deck-03.png', [...zip.keys()].join());
      await open('html', 'player');
      const player = (await download(/\.html$/)).buf.toString('utf8');
      ok((player.match(/data:image\/jpeg;base64,/g) || []).length === 2, 'player with two slides');
      await open('word', 'handouts');
      const ho = await zipOf((await download(/\.docx$/)).buf);
      const hx = dec(ho.get('word/document.xml'));
      ok((hx.match(/<w:drawing>/g) || []).length === 2 && hx.includes('Slide 2') && hx.includes('Slide 3') && !hx.includes('Slide 1<'), 'handouts with slides 2 and 3');
      noErrors();
    });
  } finally {
    try { await b.close?.(); } catch { /* */ }
    try { b.kill?.(); } catch { /* */ }
    try { fs.rmSync(dl, { recursive: true, force: true }); } catch { /* */ }
  }
}
