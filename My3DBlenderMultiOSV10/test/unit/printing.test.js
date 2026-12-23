import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { DEFAULTS, MARGINS, PAPERS, PER_SHEET, chosenPages, defaultsFor, fillTokens, jobOf, marginPreset, normalize, pageRange, pageSize, placePicture, sheetOf, sheetsOf } from '../../src/print/layout.js';

const near = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);

describe('printing: the paper', () => {
  test('a page is held upright or on its side, and a custom size is taken as given', () => {
    assert.deepEqual(pageSize(normalize({ paper: 'A4' })), { width: 210, height: 297 });
    assert.deepEqual(pageSize(normalize({ paper: 'A4', landscape: true })), { width: 297, height: 210 });
    assert.deepEqual(pageSize(normalize({ paper: 'CUSTOM', customWidth: 300, customHeight: 100 })), { width: 100, height: 300 });
  });
  test('the screen is printed on its side at first, a document upright', () => {
    assert.equal(defaultsFor('view').landscape, true);
    assert.equal(defaultsFor('doc').landscape, false);
    assert.equal(DEFAULTS.landscape, false);
  });
  test('settings that make no sense are put right', () => {
    assert.deepEqual(normalize(null), normalize(DEFAULTS));
    const o = normalize({ paper: 'nope', perSheet: 5, duplex: 'x', margins: { top: 9999, left: -3, right: 'a' }, header: 'x', percent: 0, color: 'yes', fontSize: null });
    assert.equal(o.paper, 'A4');
    assert.equal(o.perSheet, 1);
    assert.equal(o.duplex, 'off');
    assert.equal(o.color, true);
    assert.equal(o.fontSize, 10.5);
    assert.deepEqual(o.header, DEFAULTS.header);
    near(o.margins.top, 297 * 0.4);
    assert.equal(o.margins.left, 0);
    assert.equal(o.margins.right, DEFAULTS.margins.right);
  });
  test('margins leave room on the smallest paper too', () => {
    for (const paper of Object.keys(PAPERS)) {
      for (const landscape of [false, true]) {
        const o = normalize({ paper, landscape, customWidth: 50, customHeight: 50, margins: { top: 200, right: 200, bottom: 200, left: 200 } });
        const { width, height } = pageSize(o);
        assert.ok(width - o.margins.left - o.margins.right > 5, paper);
        assert.ok(height - o.margins.top - o.margins.bottom > 5, paper);
      }
    }
  });
  test('margins are known by their preset', () => {
    for (const [name, [top, right, bottom, left]] of Object.entries(MARGINS)) assert.equal(marginPreset({ top, right, bottom, left }), name);
    assert.equal(marginPreset({ top: 1, right: 2, bottom: 3, left: 4 }), 'custom');
    assert.equal(marginPreset(DEFAULTS.margins), 'normal');
  });
});

describe('printing: the pages', () => {
  test('ranges are read, and nonsense is refused', () => {
    assert.deepEqual(pageRange('1-3, 5, 9-', 11), [1, 2, 3, 5, 9, 10, 11]);
    assert.deepEqual(pageRange('-2', 9), [1, 2]);
    assert.deepEqual(pageRange('4,4,2', 9), [2, 4]);
    assert.deepEqual(pageRange('3-99', 5), [3, 4, 5]);
    for (const bad of ['', '-', 'a', '3-1', '0', '1,,2', '1-2-3', '77']) assert.equal(pageRange(bad, 9), null, bad);
  });
  test('all, the one in view, odd, even, chosen, and from the last', () => {
    assert.deepEqual(chosenPages({ mode: 'all' }, 4), [1, 2, 3, 4]);
    assert.deepEqual(chosenPages({ mode: 'all' }, 4, true), [4, 3, 2, 1]);
    assert.deepEqual(chosenPages({ mode: 'current', current: 3 }, 4), [3]);
    assert.deepEqual(chosenPages({ mode: 'odd' }, 5), [1, 3, 5]);
    assert.deepEqual(chosenPages({ mode: 'even' }, 5), [2, 4]);
    assert.deepEqual(chosenPages({ mode: 'range', text: '2-3' }, 5, true), [3, 2]);
    assert.equal(chosenPages({ mode: 'range', text: 'x' }, 5, true), null);
  });
  test('pages on a sheet stay on the paper, do not touch, and are as large as they can be', () => {
    for (const perSheet of PER_SHEET) {
      for (const landscape of [false, true]) {
        const o = normalize({ perSheet, landscape });
        const page = pageSize(o);
        const s = sheetOf(o);
        assert.equal(s.cells.length, perSheet);
        const boxes = s.cells.map((c) => ({ l: c.x, t: c.y, r: c.x + page.width * s.scale, b: c.y + page.height * s.scale }));
        for (const b of boxes) assert.ok(b.l >= -1e-6 && b.t >= -1e-6 && b.r <= s.width + 1e-6 && b.b <= s.height + 1e-6, `${perSheet} ${landscape}`);
        boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, 'overlap')));
        assert.ok(s.scale > { 1: 0.99, 2: 0.6, 4: 0.45, 6: 0.32, 9: 0.28 }[perSheet], `${perSheet}: ${s.scale}`);
      }
    }
  });
  test('sheets hold the pages in order', () => {
    assert.deepEqual(sheetsOf([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(sheetsOf([], 4), []);
  });
  test('the job says the size of the sheet, not of the page, and a sane number of copies', () => {
    const job = jobOf(normalize({ perSheet: 2, color: false, duplex: 'long', printer: 'P' }), 0);
    assert.deepEqual(job, { printer: 'P', copies: 1, collate: true, color: false, duplex: 'long', widthMm: 297, heightMm: 210 });
  });
});

describe('printing: pictures and lines', () => {
  const box = { width: 180, height: 260 };
  const wide = { width: 1600, height: 900 };
  test('a picture fits, fills or keeps its size', () => {
    const fit = placePicture(wide, box, { fit: 'fit', place: 'center' });
    near(fit.width, 180); near(fit.height, 101.25); near(fit.y, (260 - 101.25) / 2); assert.equal(fit.cut, false);
    const fill = placePicture(wide, box, { fit: 'fill', place: 'center' });
    near(fill.height, 260); assert.ok(fill.x < 0 && fill.cut);
    const own = placePicture({ width: 96, height: 96 }, box, { fit: 'percent', percent: 200, place: 'corner' });
    near(own.width, 50.8); assert.deepEqual([own.x, own.y], [0, 0]);
    near(placePicture(wide, box, { fit: 'fit', place: 'top' }).y, 0);
  });
  test('headers and footers are filled in', () => {
    assert.equal(fillTokens('{title}: {page} / {pages} {other}', { title: 'Mug', page: 2, pages: 9 }), 'Mug: 2 / 9 {other}');
    assert.equal(fillTokens('{name}|{date}|{time}', {}), '||');
  });
});

describe('printing: the windows', () => {
  const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  test('the guide and the tutorial course have a Print button in both languages, the video has none', () => {
    for (const [file, word] of [['UsersGuide', '인쇄'], ['UsersGuide.en', 'Print'], ['Tutorial', '인쇄'], ['Tutorial.en', 'Print']]) {
      const page = read(`public/doc/${file}.html`);
      assert.match(page, new RegExp(`id="doc-print"[^>]*>.*?<span>${word}</span></button>`), file);
    }
    assert.doesNotMatch(read('public/doc/TutorialVideo.html'), /doc-print/);
  });
  test('the print window is built with the program and may use its commands', () => {
    assert.match(read('vite.config.js'), /print: 'print\.html'/);
    assert.ok(JSON.parse(read('src-tauri/capabilities/default.json')).windows.includes('print'));
    const lib = read('src-tauri/src/lib.rs');
    for (const command of ['open_print_window', 'print_list', 'print_sheets', 'print_pdf']) assert.ok(lib.includes(`printing::${command}`), command);
  });
});
