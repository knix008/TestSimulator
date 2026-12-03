// Unit tests for the 'dnd' package: file type detection by content, drop positions (cascade, fit, fill crop),
// CSV / TSV / XLSX → table rows and chart data, web drag payloads, the small picture decoders (checked
// against one picture saved in several formats), the attachment element and the media it keeps.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as D from '../../src/js/dnd/detect.js';
import * as X from '../../src/js/dnd/decoders.js';
import { makeElement, newDoc } from '../../src/js/core/model.js';
import { usedMedia } from '../../src/js/io/document.js';
import { readZip } from '../../src/js/io/zip.js';
import { STRINGS } from '../../src/js/core/strings.js';
import DND from '../../src/js/core/strings/dnd.js';
import { ICONS } from '../../src/js/editor/uiIcons.js';
import * as FX from './dnd.fixtures.mjs';

const read = (n) => new Uint8Array(fs.readFileSync(path.join(FX.FIXTURES, n)));
const mean = (img) => { const s = [0, 0, 0]; const n = img.w * img.h; for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) s[c] += img.data[i * 4 + c]; return s.map((v) => v / n); };

export const tests = [
  { name: 'dnd: pictures are recognised by their bytes, whatever the name', run: () => {
    const cases = { 'animation.gif': 'gif', 'flower.webp': 'webp', 'photo.avif': 'avif', 'phone.heic': 'heic', 'pages.tif': 'tiff', 'camera.dng': 'raw', 'artwork.psd': 'psd', 'scene.jxl': 'jxl', 'scene.dds': 'dds', 'scene.ico': 'ico', 'scene.pcx': 'pcx', 'scene.ppm': 'pnm', 'scene.tga': 'tga', 'drawing.svg': 'svg' };
    for (const [n, f] of Object.entries(cases)) assert.equal(D.sniff(read(n), n), f, n);
    assert.equal(D.sniff(FX.png(2, 2, FX.solid(2, 2, [1, 2, 3])), 'renamed.jpg'), 'png');
    assert.equal(D.sniff(read('pages.tif'), 'pages.dng'), 'raw', 'TIFF-based RAW by name');
    assert.equal(D.sniff(new Uint8Array([1, 0, 0, 0, ...new Array(36).fill(0), 0x20, 0x45, 0x4d, 0x46]), 'x.bin'), 'emf');
    assert.equal(D.sniff(new Uint8Array([0xd7, 0xcd, 0xc6, 0x9a, 0, 0]), 'x'), 'wmf');
    assert.equal(D.sniff(new Uint8Array([0, 0, 2, 0, 1, 0]), 'x.cur'), 'cur');
    assert.equal(D.sniff(new Uint8Array([0xff, 0x0a, 0, 0]), 'a.jxl'), 'jxl');
    assert.equal(D.sniff(new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 0, 0, 0, 0]), 'clip.mp4'), '', 'an MP4 is not a picture');
  } },
  { name: 'dnd: classify routes every kind of file', run: () => {
    const k = (n, b, m) => D.classify(n, b, m).kind;
    assert.equal(k('deck.pptx'), 'presentation'); assert.equal(k('a.spch'), 'presentation'); assert.equal(k('old.ppt'), 'presentation');
    assert.equal(k('doc.pdf', new TextEncoder().encode('%PDF-1.7')), 'pdf');
    assert.equal(k('plan.docx'), 'docx'); assert.equal(k('sales.xlsx'), 'sheet'); assert.equal(k('a.csv'), 'csv'); assert.equal(k('a.tsv'), 'tsv');
    assert.equal(k('notes.md'), 'outline'); assert.equal(k('page.html'), 'html'); assert.equal(k('font.ttf'), 'font'); assert.equal(k('m.glb'), 'model3d');
    assert.equal(k('clip.mp4'), 'video'); assert.equal(k('song.flac'), 'audio'); assert.equal(k('x.unknown', null, 'video/x-foo'), 'video');
    assert.equal(k('data.bin'), 'file'); assert.equal(k('archive.zip'), 'file');
    assert.equal(k('x.svg', read('drawing.svg')), 'image');
    assert.equal(D.classify('pic.heic', read('phone.heic')).fmt, 'heic');
    assert.ok(D.IMAGE_EXTS.length >= 50 && ['emf', 'wmf', 'psd', 'tga', 'jxl', 'heic', 'dng', 'svgz', 'cur', 'pcx', 'ppm', 'dds'].every((e) => D.IMAGE_EXTS.includes(e)));
  } },
  { name: 'dnd: cascade puts the first item on the drop point and steps the next ones, inside the slide', run: () => {
    const b = D.cascade({ x: 400, y: 300 }, [{ w: 200, h: 100 }, { w: 200, h: 100 }, { w: 200, h: 100 }], { w: 1280, h: 720 });
    assert.deepEqual(b.map((r) => [r.x, r.y]), [[300, 250], [330, 280], [360, 310]]);
    const edge = D.cascade({ x: 1270, y: 715 }, [{ w: 300, h: 200 }], { w: 1280, h: 720 });
    assert.deepEqual([edge[0].x, edge[0].y], [980, 520], 'clamped to the slide');
    const centre = D.cascade(null, [{ w: 100, h: 100 }], { w: 1280, h: 720 });
    assert.deepEqual([centre[0].x, centre[0].y], [590, 310]);
    assert.deepEqual(D.fitSize(4000, 2000, { w: 1280, h: 720 }), { w: 1024, h: 512 });
    assert.deepEqual(D.fitSize(100, 50), { w: 100, h: 50 }, 'never enlarged');
    const c = D.fillCrop(200, 100, 100, 100);
    assert.equal(c.l, 0.25); assert.equal(c.r, 0.25); assert.equal(c.t, 0);
  } },
  { name: 'dnd: CSV / TSV → rows (quotes, separators, BOM)', run: () => {
    assert.deepEqual(D.parseDelimited(FX.CSV), [['Fruit', 'Count', 'Price, USD'], ['Apple', '3', '1,20'], ['Banana "big"', '5', '0.5']]);
    assert.deepEqual(D.parseDelimited(FX.TSV), [['Name', 'Score'], ['Ann', '90'], ['Bo', '75']]);
    assert.deepEqual(D.parseDelimited('﻿a;b\n1;2'), [['a', 'b'], ['1', '2']], 'semicolons guessed');
    assert.deepEqual(D.parseDelimited('a,b,c\n1'), [['a', 'b', 'c'], ['1', '', '']], 'rows made square');
  } },
  { name: 'dnd: XLSX → rows (shared, rich and inline strings, numbers, sheet order) and chart data', run: async () => {
    const files = await readZip(FX.xlsx());
    const sheets = D.xlsxSheets(files);
    assert.deepEqual(sheets, [{ name: 'Sales', path: 'xl/worksheets/sheet1.xml' }]);
    const rows = D.xlsxRows(files, sheets[0].path);
    assert.deepEqual(rows, [['Region', 'Q1', 'Q2'], ['North & East', '10', '12.5'], ['South', '8', '7']]);
    const ch = D.chartFromRows(rows);
    assert.deepEqual(ch.categories, ['North & East', 'South']);
    assert.deepEqual(ch.series.map((s) => [s.name, s.values]), [['Q1', [10, 8]], ['Q2', [12.5, 7]]]);
    assert.equal(D.chartFromRows([['a', 'b'], ['x', 'y']]), null, 'no numbers → no chart');
    assert.equal(D.colIndex('AB'), 27);
  } },
  { name: 'dnd: web drags — <img> in text/html, uri-list, links, data: URLs, file names', run: () => {
    const h = D.parseHtmlDrop('<meta charset="utf-8"><a href="/page"><img src="pics/cat.png" srcset="pics/cat.png 1x, pics/cat@2x.png 2x" alt="cat"></a>', 'https://example.com/a/b.html');
    assert.deepEqual(h.images, ['https://example.com/a/pics/cat@2x.png']);
    const l = D.parseHtmlDrop('<a href="https://example.com/x?a=1&amp;b=2">Example &amp; Co</a>');
    assert.deepEqual(l.links, [{ href: 'https://example.com/x?a=1&b=2', text: 'Example & Co' }]);
    assert.equal(D.parseHtmlDrop('<p>one</p><p>two<br>three</p>').text, 'one\ntwo\nthree');
    assert.deepEqual(D.parseUriList('# comment\r\nhttps://a.example/1.png\r\n\r\nhttps://b.example/'), ['https://a.example/1.png', 'https://b.example/']);
    assert.ok(D.IMAGE_URL_RE.test('https://x.example/p.JPG?w=10'));
    assert.ok(!D.IMAGE_URL_RE.test('https://x.example/page.html'));
    const d = D.dataUrlBytes('data:image/png;base64,iVBORw0KGgo=');
    assert.equal(d.mime, 'image/png'); assert.deepEqual([...d.bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(D.nameFromUrl('https://x.example/images/', 'image/webp'), 'image.webp');
    assert.equal(D.nameFromUrl('https://x.example/a/My%20Cat.png?x=1'), 'My Cat.png');
  } },
  { name: 'dnd: TGA, PCX, PPM and DDS of the same picture decode to the same size and colours', run: () => {
    const ref = X.decodeTga(read('scene.tga'));
    assert.deepEqual([ref.w, ref.h], [120, 80]);
    const m = mean(ref);
    for (const [n, dec] of [['scene.pcx', X.decodePcx], ['scene.ppm', X.decodePnm], ['scene.dds', X.decodeDds]]) {
      const img = dec(read(n));
      assert.deepEqual([img.w, img.h], [ref.w, ref.h], n);
      mean(img).forEach((v, c) => assert.ok(Math.abs(v - m[c]) < 1.5, `${n} channel ${c}: ${v} vs ${m[c]}`));
    }
  } },
  { name: 'dnd: Photoshop composite, DXT1, ASCII PGM, RAW preview, CUR, TIFF pages', run: () => {
    const psd = X.decodePsd(read('artwork.psd'));
    assert.deepEqual([psd.w, psd.h], [300, 300]);
    assert.ok(mean(psd).some((v) => v > 10), 'not blank');
    const tiny = X.decodePsd(FX.psdRle());
    assert.deepEqual([...tiny.data], [255, 0, 0, 255, 0, 255, 0, 255]);
    const dxt = X.decodeDds(FX.ddsDxt1());
    assert.deepEqual([dxt.w, dxt.h, ...dxt.data.slice(0, 4)], [4, 4, 255, 0, 0, 255]);
    const pgm = X.decodePnm(new TextEncoder().encode(FX.PGM_ASCII));
    assert.deepEqual([pgm.data[0], pgm.data[4], pgm.data[8]], [0, 128, 255]);
    const jpg = FX.jpegShape();
    const found = X.embeddedJpeg(FX.fakeRaw(jpg));
    assert.equal(found.length, jpg.length);
    assert.ok(X.embeddedJpeg(read('camera.dng')), 'camera.dng carries a JPEG preview');
    assert.equal(X.curToIco(new Uint8Array([0, 0, 2, 0]))[2], 1);
    assert.equal(X.tiffPageCount(read('pages.tif')), 2);
  } },
  { name: 'dnd: attachment element defaults, and the media a document keeps (preview, original, SVG PNG copy)', run: () => {
    const a = makeElement('attachment', { media: 'mF', preview: 'mP', fileName: 'r.pdf', fileSize: 10 });
    for (const k of ['media', 'preview', 'fileName', 'fileSize', 'fileMime', 'display', 'linkPath']) assert.ok(k in a, k);
    assert.equal(a.display, 'preview'); assert.equal(a.w, 240);
    const img = makeElement('image', { media: 'mD', original: 'mO' });
    const svg = makeElement('image', { media: 'mS' });
    assert.equal(makeElement('image').original, null);
    const d = newDoc();
    d.media = { mF: {}, mP: {}, mD: {}, mO: {}, mS: {}, 'mS#png': {} };
    d.slides[0].elements.push(a, img, svg);
    const used = usedMedia(d);
    for (const id of ['mF', 'mP', 'mD', 'mO', 'mS', 'mS#png']) assert.ok(used.has(id), id);
  } },
  { name: 'dnd: file icons, sizes, strings and icons exist', run: () => {
    assert.deepEqual(D.fileTypeStyle('a.PDF'), { label: 'PDF', color: '#d93025', ext: 'pdf' });
    assert.equal(D.fileTypeStyle('x.weird').label, 'WEIR');
    assert.equal(D.formatSize(1536), '1.5 KB'); assert.equal(D.formatSize(5 * 1024 * 1024), '5.0 MB');
    for (const [k, v] of Object.entries(DND)) { assert.ok(STRINGS[k], k); assert.ok(v[0] && v[1], k); }
    for (const k of ['attachFile', 'dndInsert', 'dndReplace', 'dndPages', 'dndLinkFile', 'dndOpenFile', 'dndPreview']) assert.ok(ICONS[k]?.includes('<svg'), k);
  } },
];
