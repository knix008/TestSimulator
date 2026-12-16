// The PDF tool without a browser: reading the drawing orders, taking texts out, putting files together.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { countShows, cutOrders, readOrders } from '../../src/pdf/content.js';
import { compose, contentOf, fillMark, linePaths, parseRange, seenSize, wrapText } from '../../src/pdf/compose.js';
import { pictureBox, readPage, textLines } from '../../src/pdf/runs.js';

const vendor = new URL('../../src/vendor/', import.meta.url);
const L = await import(new URL('pdf-lib.js', vendor));
const { default: fontkit } = await import(new URL('fontkit.js', vendor));
const P = await import(new URL('pdfjs/pdf.js', vendor));
P.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.js', vendor).href;

const FILES = { sans: 'NanumGothic-Regular.ttf', sansBold: 'NanumGothic-Bold.ttf', serif: 'NanumMyeongjo-Regular.ttf' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const tools = { L, fontkit, fontBytes: async (id) => new Uint8Array(fs.readFileSync(new URL(`fonts/${FILES[id]}`, vendor))), image: async () => ({ bytes: PNG, png: true }), picture: async () => PNG };
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const textOf = (b) => Buffer.from(b).toString('latin1');
const read = async (bytes) => P.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
const words = async (bytes) => { const doc = await read(bytes); const out = []; for (let n = 1; n <= doc.numPages; n += 1) out.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim()); return out; };

/** A file of pages that say who they are. */
async function sample(names, { form = false, turn = 0 } = {}) {
  const doc = await L.PDFDocument.create();
  const font = await doc.embedFont(L.StandardFonts.Helvetica);
  for (const name of names) { const page = doc.addPage([300, 400]); page.drawText(`${name} first`, { x: 20, y: 350, size: 20, font }); page.drawText(`${name} second`, { x: 20, y: 320, size: 12, font, color: L.rgb(1, 0, 0) }); page.drawImage(await doc.embedPng(PNG), { x: 50, y: 50, width: 100, height: 60 }); page.setRotation(L.degrees(turn)); }
  if (form) { const f = doc.getForm(); f.createTextField('who').addToPage(doc.getPage(0), { x: 20, y: 200, width: 120, height: 20 }); f.createCheckBox('yes').addToPage(doc.getPage(0), { x: 20, y: 170, width: 14, height: 14 }); }
  return doc.save();
}
/** The state as the editor makes it from a file. */
async function stateOf(id, bytes) {
  const doc = await read(bytes);
  const pages = [];
  for (let n = 0; n < doc.numPages; n += 1) { const page = await doc.getPage(n + 1); const [x, y, x2, y2] = page.view; const got = readPage(await page.getOperatorList(), P.OPS, (f) => page.commonObjs.get(f)); pages.push({ id: `${id}${n}`, src: id, n, w: x2 - x, h: y2 - y, box: [x, y, x2 - x, y2 - y], turn: page.rotate, rot: 0, crop: null, items: [], cuts: [], shows: got.shows, drawn: got.drawn, got }); }
  return pages;
}

test('orders: strings, arrays, dictionaries and inline pictures are read whole', () => {
  const stream = bytesOf('q /G1 gs BT /F1 12 Tf (a \\) (b) Tj) Tj [(x) -20 <4142>] TJ T* (n) \' 1 2 (m) " ET /P <</A (Tj) /B [1 2]>> BDC EMC BI /W 1 /H 1 ID \x00EI\xff EI Q /Im1 Do % (c) Tj\n');
  assert.deepEqual(readOrders(stream).map((o) => o.op), ['q', 'gs', 'BT', 'Tf', 'Tj', 'TJ', 'T*', "'", '"', 'ET', 'BDC', 'EMC', 'BI', 'Q', 'Do']);
  assert.equal(countShows(stream), 4);
  const cut = textOf(cutOrders(stream, { texts: new Map([[1, 500], [3, 250.5]]), pictures: new Set([1]), pictureNames: new Set(['Im1']) }));
  assert.match(cut, /\(a \\\) \(b\) Tj\) Tj \[-500\] TJ T\* \(n\) ' 1 Tw 2 Tc T\* \[-250.5\] TJ ET/);
  assert.match(cut, /BI .*EI Q\s+% /s);
});

test('lines wrap by words, then anywhere; ranges and marks are read', () => {
  const measure = (s) => s.length * 10;
  assert.deepEqual(wrapText('one two three\nabcdefghijkl', 80, measure), ['one two', 'three', 'abcdefgh', 'ijkl']);
  assert.deepEqual(wrapText('one two', 0, measure), ['one two']);
  assert.deepEqual([parseRange('1-3, 5,8-', 9), parseRange('', 2), parseRange('-2', 4), parseRange('4-2', 9), parseRange('0', 3), parseRange('a', 3)], [[0, 1, 2, 4, 7, 8], [0, 1], [0, 1], null, null, null]);
  assert.equal(fillMark('{n} / {total} {name}', { n: 2, total: 9, name: 'x' }), '2 / 9 x');
  assert.deepEqual(seenSize({ w: 100, h: 200, turn: 90, rot: 0, crop: [0, 0, 50, 60] }), [60, 50]);
  assert.equal(linePaths({ type: 'arrow', p: [[0, 0], [50, 0]], line: 2 }).length, 2);
});

test('texts and pictures are found where they are, and their lines joined', async () => {
  const [page] = await stateOf('a', await sample(['A']));
  const lines = textLines(page.got.runs, page.box);
  assert.deepEqual(lines.map((l) => [l.text, Math.round(l.x), Math.round(l.y), Math.round(l.size), l.color]), [['A first', 20, 50, 20, '#000000'], ['A second', 20, 80, 12, '#ff0000']]);
  assert.deepEqual(pictureBox(page.got.pictures[0], page.box).map(Math.round), [50, 290, 100, 60]);
});

test('a text taken out is gone from the file, the one beside it stays; new Hangul can be read', async () => {
  const bytes = await sample(['A']);
  const [page] = await stateOf('a', bytes);
  const [first] = textLines(page.got.runs, page.box);
  page.cuts = first.cuts;
  page.pictureCuts = [0];
  page.items = [{ type: 'text', text: '새 제목\n둘째 줄', x: 20, y: 30, w: 200, h: 60, size: 20, font: 'sans', color: '#0000ff', align: 'left' }, { type: 'mark', style: 'highlight', color: '#ffff00', rects: [[20, 70, 80, 14]] }, { type: 'note', x: 5, y: 5, text: '메모', color: '#ffcc00' }, { type: 'link', x: 0, y: 0, w: 50, h: 50, page: 1 }, { type: 'stamp', text: '승인', x: 150, y: 200, w: 100, h: 40, color: '#c00000', angle: 12 }];
  const out = await compose({ pages: [page], forms: {} }, new Map([['a', { bytes }]]), tools);
  assert.deepEqual(await words(out), ['A second 새 제목 둘째 줄 승인']);
  const doc = await L.PDFDocument.load(out);
  assert.doesNotMatch(textOf(contentOf(doc.getPage(0), L)), /Image\S* Do/);
  const notes = await (await (await read(out)).getPage(1)).getAnnotations();
  assert.deepEqual(notes.map((a) => [a.subtype, a.contentsObj?.str || Boolean(a.dest)]), [['Text', '메모'], ['Link', true]]);
});

test('pages of two files in a new order, one twice, a blank one; what was left out is not in the file', async () => {
  const [one, two] = [await sample(['A', 'B', 'C']), await sample(['X', 'Y'], { turn: 90 })];
  const a = await stateOf('a', one);
  const b = await stateOf('b', two);
  const pages = [a[2], b[1], { src: null, w: 200, h: 100, box: [0, 0, 200, 100], turn: 0, rot: 0, items: [] }, a[0], { ...a[0], rot: 90 }];
  const out = await compose({ pages, forms: {} }, new Map([['a', { bytes: one }], ['b', { bytes: two }]]), tools);
  assert.deepEqual(await words(out), ['C first C second', 'Y first Y second', '', 'A first A second', 'A first A second']);
  const doc = await L.PDFDocument.load(out);
  assert.deepEqual(doc.getPages().map((p) => p.getRotation().angle), [0, 90, 0, 0, 90]);
  assert.equal(doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFDict && String(o.get(L.PDFName.of('Type'))) === '/Page').length, 5);
});

test('watermark, page numbers and cropping; a form is filled and flattened', async () => {
  const bytes = await sample(['A', 'B'], { form: true });
  const pages = await stateOf('a', bytes);
  pages[1].crop = [10, 20, 200, 300];
  const out = await compose({ pages, forms: { a: { who: '홍길동', yes: true } }, marks: { watermark: { text: 'DRAFT', color: '#888888', opacity: 20, size: 80, angle: 45 }, lines: { head: ['', '', '{name}'], foot: ['', '{n} / {total}', ''] } }, meta: { title: '계획' } }, new Map([['a', { bytes }]]), tools, { name: 'plan' });
  const said = await words(out);
  assert.match(said[0], /DRAFT.*plan.*1 \/ 2/);
  const doc = await L.PDFDocument.load(out);
  assert.equal(doc.getTitle(), '계획');
  assert.deepEqual(doc.getPage(1).getCropBox(), { x: 10, y: 80, width: 200, height: 300 });
  assert.deepEqual([doc.getForm().getTextField('who').getText(), doc.getForm().getCheckBox('yes').isChecked()], ['홍길동', true]);
  const flat = await compose({ pages, forms: { a: { who: '홍길동' } }, flatten: true }, new Map([['a', { bytes }]]), tools);
  assert.equal((await L.PDFDocument.load(flat)).getForm().getFields().length, 0);
  assert.match((await words(flat))[0], /홍길동/);
});

test('a blacked out page becomes its picture: the text is nowhere in the file', async () => {
  const bytes = await sample(['A', 'B']);
  const pages = await stateOf('a', bytes);
  pages[0].items = [{ type: 'redact', x: 10, y: 10, w: 200, h: 50, color: '#000000' }];
  let asked = null;
  const jpeg = fs.readFileSync(new URL('../../samples/media/still-4x3.jpg', import.meta.url));
  const out = await compose({ pages, forms: {} }, new Map([['a', { bytes }]]), { ...tools, rasterize: async (_, list) => { asked = list; return list.map(() => jpeg); } });
  assert.deepEqual(asked, [0]);
  assert.deepEqual(await words(out), ['', 'B first B second']);
});
