// Print package: page setup math and settings (src/js/io/printSetup.js), the web PDF writer
// (src/js/io/printPdf.js) and the document's saved print settings (model.normalizeDoc).
import assert from 'node:assert/strict';
import {
  PAPERS, DEFAULT_SETUP, normalizeSetup, resolveSetup, appDefaultOf, docSetupOf, sameSetup, paperMm, marginsMm, contentBox,
  placeSlide, parseRange, nUpGrid, nUpLayout, logicalPaper, gridCells, handoutGrid, sheetCount, formatDate, fillFields,
  hfApplies, pickSlides, toUnit, fromUnit, showUnit, colorFilter, PX_PER_MM, splitToFit, flowBreaks,
} from '../../src/js/io/printSetup.js';
import { pdfFromJpegPages, pdfPageSizes } from '../../src/js/io/printPdf.js';
import { newDoc, makeSlide, normalizeDoc } from '../../src/js/core/model.js';

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const S = (o = {}) => normalizeSetup(o);

export const tests = [
  { name: 'range parser: lists, spans, open ends, backwards, order kept, duplicates once', run: () => {
    assert.deepEqual(parseRange('1-3, 5, 8-', 10).pages, [1, 2, 3, 5, 8, 9, 10]);
    assert.deepEqual(parseRange('-2', 5).pages, [1, 2]);
    assert.deepEqual(parseRange('5-3', 6).pages, [5, 4, 3]);
    assert.deepEqual(parseRange('4, 1, 4, 2-3; 1', 6).pages, [4, 1, 2, 3]);
    assert.deepEqual(parseRange(' 2 – 4 ', 6).pages, [2, 3, 4]);
    assert.deepEqual(parseRange('', 6), { pages: [], errors: [] });
  } },
  { name: 'range parser: words, zero and numbers past the end are errors', run: () => {
    const r = parseRange('1, x, 0, 9, 2-12, 3', 6);
    assert.deepEqual(r.pages, [1, 3]);
    assert.deepEqual(r.errors, ['x', '0', '9', '2-12']);
    assert.deepEqual(parseRange('-', 4).errors, ['-']);
  } },
  { name: 'paper sizes: every common size, orientation turns the sheet, slide-sized and custom', run: () => {
    for (const k of ['a3', 'a4', 'a5', 'b4', 'b5', 'letter', 'legal', 'tabloid', 'executive']) assert.ok(PAPERS[k] && PAPERS[k].w < PAPERS[k].h, k);
    assert.deepEqual(paperMm(S({ paper: 'a4', orient: 'portrait' })), { w: 210, h: 297 });
    assert.deepEqual(paperMm(S({ paper: 'a4', orient: 'landscape' })), { w: 297, h: 210 });
    const slide = paperMm(S({ paper: 'slide', orient: 'landscape' }), { w: 1280, h: 720 });
    near(slide.w, 338.67); near(slide.h, 190.5);   // 13.333 × 7.5 in, the standard widescreen size
    assert.deepEqual(paperMm(S({ paper: 'custom', customW: 100, customH: 150, orient: 'portrait' })), { w: 100, h: 150 });
    assert.deepEqual(paperMm(S({ paper: 'custom', customW: 100, customH: 150, orient: 'landscape' })), { w: 150, h: 100 });
  } },
  { name: 'units: mm ⇄ inches for custom paper and margins', run: () => {
    near(toUnit(25.4, 'in'), 1); near(fromUnit(8.5, 'in'), 215.9); assert.equal(toUnit(10, 'mm'), 10);
    assert.equal(showUnit(215.9, 'in'), 8.5); assert.equal(showUnit(12.66, 'mm'), 12.7);
  } },
  { name: 'margins: presets, custom sides, never more than three quarters of the paper', run: () => {
    const a4 = { w: 210, h: 297 };
    assert.deepEqual(marginsMm(S({ margin: 'none' }), a4), { top: 0, bottom: 0, left: 0, right: 0 });
    near(marginsMm(S({ margin: 'wide' }), a4).left, 25.4);
    near(marginsMm(S({ margin: 'narrow' }), a4).top, 6.35);
    assert.deepEqual(marginsMm(S({ margin: 'custom', mTop: 10, mBottom: 20, mLeft: 5, mRight: 15 }), a4), { top: 10, bottom: 20, left: 5, right: 15 });
    const m = marginsMm(S({ margin: 'custom', mLeft: 200, mRight: 200 }), a4);
    near(m.left + m.right, 210 * 0.75);
    assert.deepEqual(contentBox(a4, { top: 10, bottom: 20, left: 5, right: 15 }, { headerBand: 7, footerBand: 7 }), { x: 5, y: 17, w: 190, h: 253 });
  } },
  { name: 'scale: fit to page fills the box, percent is of the actual size, centring is optional', run: () => {
    const box = { x: 10, y: 10, w: 277, h: 190 };
    const nat = { w: 1280 / PX_PER_MM, h: 720 / PX_PER_MM };
    const fit = placeSlide(box, nat, { scaleMode: 'fit', center: true });
    near(fit.w, 277); near(fit.h, 277 * 9 / 16); near(fit.y, 10 + (190 - fit.h) / 2); near(fit.x, 10);
    const half = placeSlide(box, nat, { scaleMode: 'percent', scale: 50, center: true });
    near(half.w, nat.w / 2); near(half.x, 10 + (277 - nat.w / 2) / 2); near(half.k, 0.5);
    const corner = placeSlide(box, nat, { scaleMode: 'percent', scale: 25, center: false });
    assert.deepEqual([corner.x, corner.y], [10, 10]);
  } },
  { name: 'n-up: grids for 1/2/4/6/9/16, turned pages for 2 and 6, both reading orders', run: () => {
    const port = { w: 210, h: 297 }, land = { w: 297, h: 210 };
    assert.deepEqual(nUpGrid(2, port), { cols: 1, rows: 2 });
    assert.deepEqual(nUpGrid(2, land), { cols: 2, rows: 1 });
    assert.deepEqual(nUpGrid(6, port), { cols: 2, rows: 3 });
    assert.deepEqual(nUpGrid(6, land), { cols: 3, rows: 2 });
    for (const [n, c] of [[1, 1], [4, 2], [9, 3], [16, 4]]) assert.deepEqual(nUpGrid(n, port), { cols: c, rows: c });
    assert.deepEqual(logicalPaper(port, 2), { w: 297, h: 210 });
    assert.deepEqual(logicalPaper(port, 4), port);
    const box = { x: 0, y: 0, w: 100, h: 100 };
    const h4 = gridCells(box, { cols: 2, rows: 2 }, 'horizontal').map((c) => [c.x, c.y]);
    const v4 = gridCells(box, { cols: 2, rows: 2 }, 'vertical').map((c) => [c.x, c.y]);
    assert.deepEqual(h4, [[0, 0], [50, 0], [0, 50], [50, 50]]);
    assert.deepEqual(v4, [[0, 0], [0, 50], [50, 0], [50, 50]]);
    const L = nUpLayout(2, port, 'horizontal', 4);
    assert.equal(L.cells.length, 2);
    for (const c of L.cells) { assert.ok(L.page.w * c.k <= c.w + 1e-6 && L.page.h * c.k <= c.h + 1e-6); near(c.px - c.x, (c.w - L.page.w * c.k) / 2); }
    assert.ok(L.cells[1].y > L.cells[0].y, 'second page below the first on a portrait sheet');
    assert.deepEqual(nUpLayout(1, port).cells[0].k, 1);
    assert.equal(sheetCount(7, 4), 2); assert.equal(sheetCount(8, 1), 8);
  } },
  { name: 'handouts: 1/2/3/4/6/9 per page, lines only with 3', run: () => {
    const port = { w: 180, h: 260 };
    const g = (n) => handoutGrid(n, port);
    assert.deepEqual([g(1).cols * g(1).rows, g(2).cols * g(2).rows, g(3).cols * g(3).rows, g(4).cols * g(4).rows, g(6).cols * g(6).rows, g(9).cols * g(9).rows], [1, 2, 3, 4, 6, 9]);
    assert.ok(g(3).lines && !g(6).lines);
    assert.deepEqual(handoutGrid(6, { w: 260, h: 180 }), { cols: 3, rows: 2, lines: false });
  } },
  { name: 'header & footer: date formats, fields, scope', run: () => {
    const d = new Date(2026, 2, 4, 9, 5);
    assert.equal(formatDate(d, 'iso'), '2026-03-04');
    assert.equal(formatDate(d, 'mdy'), '03/04/2026');
    assert.equal(formatDate(d, 'dmy'), '04/03/2026');
    assert.equal(formatDate(d, 'ymd'), '2026. 3. 4.');
    assert.ok(formatDate(d, 'long', 'en').includes('2026'));
    assert.equal(fillFields('{title} – {page}/{pages} ({date})', { title: 'Deck', page: 2, pages: 9, date: 'today' }), 'Deck – 2/9 (today)');
    assert.equal(hfApplies(S({ hfScope: 'handouts' }), 'slides'), false);
    assert.equal(hfApplies(S({ hfScope: 'handouts' }), 'notes'), true);
    assert.equal(hfApplies(S({ hfScope: 'all' }), 'slides'), true);
    assert.equal(colorFilter('color'), ''); assert.ok(colorFilter('gray').includes('grayscale')); assert.ok(colorFilter('bw').includes('contrast'));
  } },
  { name: 'settings: bad values fall back, numbers clamp, unknown keys go', run: () => {
    const o = S({ copies: 5000, scale: 1, perPage: 5, nup: 3, paper: 'zz', color: 'pink', what: 'x', notesFont: 200, junk: 1 });
    assert.equal(o.copies, 999); assert.equal(o.scale, 10); assert.equal(o.perPage, 6); assert.equal(o.nup, 1);
    assert.equal(o.paper, 'a4'); assert.equal(o.color, 'color'); assert.equal(o.what, 'slides'); assert.equal(o.notesFont, 48);
    assert.ok(!('junk' in o));
    assert.deepEqual(Object.keys(S()).sort(), Object.keys(DEFAULT_SETUP).sort());
  } },
  { name: 'persistence: app default ← document, range never kept, printer not in the document', run: () => {
    const job = S({ printer: 'Front Desk', range: 'custom', rangeText: '1-2', what: 'notes', paper: 'letter', copies: 3 });
    const app = appDefaultOf(job), doc = docSetupOf(job);
    assert.equal(app.printer, 'Front Desk'); assert.ok(!('range' in app) && !('rangeText' in app));
    assert.ok(!('printer' in doc) && !('range' in doc)); assert.equal(doc.what, 'notes');
    // JSON round trip (saved in localStorage / the .myspeech file)
    const back = resolveSetup({ appDefault: JSON.parse(JSON.stringify({ ...app, paper: 'a3', margin: 'wide' })), docSaved: JSON.parse(JSON.stringify(doc)) });
    assert.equal(back.paper, 'letter', 'the document wins over the app default');
    assert.equal(back.what, 'notes');
    assert.equal(back.printer, 'Front Desk', 'the printer comes from the app default'); assert.equal(back.range, 'all');
    // an older / partial document setup: the app default fills what it does not say
    const part = resolveSetup({ appDefault: { margin: 'wide', paper: 'a3' }, docSaved: { paper: 'b5' } });
    assert.deepEqual([part.paper, part.margin], ['b5', 'wide']);
    assert.equal(resolveSetup({ docPortrait: true }).orient, 'portrait');
    assert.equal(resolveSetup({}).orient, 'landscape');
    assert.equal(resolveSetup({ docSaved: { range: 'current' } }).range, 'all');
    assert.ok(sameSetup(job, { ...job, printer: 'Other', range: 'all' }));
    assert.ok(!sameSetup(job, { ...job, paper: 'a5' }));
    assert.ok(!sameSetup(null, job));
  } },
  { name: 'the document keeps its print settings (normalizeDoc keeps doc.print, defaults to null)', run: () => {
    const d = newDoc();
    normalizeDoc(d);
    assert.equal(d.print, null);
    d.print = docSetupOf(S({ what: 'handouts', perPage: 3 }));
    const again = normalizeDoc(JSON.parse(JSON.stringify(d)));
    assert.equal(again.print.perPage, 3);
  } },
  { name: 'which slides: all, current, selection, custom range, custom show, hidden', run: () => {
    const d = newDoc();
    for (let i = 0; i < 5; i++) d.slides.push(makeSlide(d, 'blank'));
    d.slides[2].hidden = true;
    const ids = d.slides.map((s) => s.id);
    d.customShows = [{ id: 'cs1', name: 'Short', slides: [ids[4], ids[0]] }];
    const n = (setup, o) => pickSlides(d, S(setup), o).map((s) => ids.indexOf(s.id) + 1);
    assert.deepEqual(n({}), [1, 2, 4, 5, 6]);
    assert.deepEqual(n({ hidden: true }), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(n({ range: 'current' }, { currentId: ids[2] }), [3]);
    assert.deepEqual(n({ range: 'selection' }, { selection: [ids[5], ids[1]] }), [2, 6]);
    assert.deepEqual(n({ range: 'custom', rangeText: '6, 1-3' }), [6, 1, 2]);
    assert.deepEqual(n({ range: 'custom', rangeText: '6, 1-3', hidden: true }), [6, 1, 2, 3]);
    assert.deepEqual(n({ range: 'show', show: 'cs1' }), [5, 1]);
    assert.deepEqual(n({ range: 'show', show: 'nope' }), []);
  } },
  { name: 'web PDF: one page per sheet with the paper size as MediaBox', run: () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const bytes = pdfFromJpegPages([{ jpeg, width: 2, height: 1, widthMm: 297, heightMm: 210 }, { jpeg, width: 1, height: 2, widthMm: 215.9, heightMm: 279.4 }], { title: 'Deck (1)' });
    const text = new TextDecoder('latin1').decode(bytes);
    assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
    assert.ok(text.includes('/Count 2'));
    const sizes = pdfPageSizes(bytes);
    assert.equal(sizes.length, 2);
    near(sizes[0].w, 841.89); near(sizes[0].h, 595.28); near(sizes[1].w, 612); near(sizes[1].h, 792);
    const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
    assert.ok(text.slice(xref).startsWith('xref'), 'xref offset');
  } },
  { name: 'long notes: split into pieces that fit, less room on the first page, cut at spaces, nothing lost', run: () => {
    const text = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ') + '\nlast line';
    const room = (s, i) => s.length <= (i === 0 ? 40 : 120);
    const parts = splitToFit(text, room);
    assert.ok(parts.length >= 3, `parts ${parts.length}`);
    assert.ok(parts[0].length <= 40 && parts.slice(1).every((p) => p.length <= 120));
    assert.ok(parts.slice(0, -1).every((p) => /word\d+$/.test(p)), 'cut between words');
    assert.equal(parts.join(' ').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
    assert.deepEqual(splitToFit('short', room), ['short']);
    assert.deepEqual(splitToFit('', room), ['']);
    assert.ok(splitToFit('x'.repeat(100), (s) => s.length <= 30).every((p) => p.length <= 30), 'no spaces: hard cuts');
  } },
  { name: 'document paging: breaks between blocks, never after a heading, tall blocks are cut', run: () => {
    const b = (top, bottom, keepNext = false) => ({ top, bottom, keepNext });
    // three 300 px paragraphs on 700 px pages: two per page
    assert.deepEqual(flowBreaks([b(0, 300), b(310, 610), b(620, 920)], 920, 700), [{ start: 0, end: 620 }, { start: 620, end: 920 }]);
    // a heading at the bottom of a page moves to the next page with its paragraph
    assert.deepEqual(flowBreaks([b(0, 500), b(510, 540, true), b(550, 900)], 900, 700), [{ start: 0, end: 510 }, { start: 510, end: 900 }]);
    // one block taller than a page is cut at the page edge
    assert.deepEqual(flowBreaks([b(0, 1500)], 1500, 700), [{ start: 0, end: 700 }, { start: 700, end: 1400 }, { start: 1400, end: 1500 }]);
    assert.deepEqual(flowBreaks([], 0, 700), [{ start: 0, end: 0 }]);
    const many = Array.from({ length: 50 }, (_, i) => b(i * 100, i * 100 + 90));
    const pages = flowBreaks(many, 5000, 1000);
    assert.ok(pages.every((p) => p.end - p.start <= 1000) && pages.at(-1).end === 5000 && pages.every((p, i) => !i || p.start === pages[i - 1].end));
  } },
];
