// Test files for the 'dnd' package, made in code (Word / Excel / CSV / pictures) plus the small picture
// corpus in tests/fixtures/dnd (copied from MyPhotoManager's fixtures: the scene.* files are one picture
// in several formats). writeCorpus(dir) puts every file into a scratch folder for the E2E drops.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { zipStore } from '../../src/js/io/zip.js';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'dnd');
const enc = (s) => new TextEncoder().encode(s);

/** RGBA → PNG (Node zlib). */
export function png(w, h, rgba) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
export function solid(w, h, [r, g, b, a = 255]) { const d = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) d.set([r, g, b, a], i * 4); return d; }

export function docx() {
  const p = (text, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`;
  const li = (text) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p('Quarterly Plan', 'Heading1')}${li('Grow sales')}${li('Hire two people')}${p('Risks', 'Heading1')}${li('Supply chain')}</w:body></w:document>`;
  const styles = '<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>';
  return zipStore([{ name: '[Content_Types].xml', data: enc('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') }, { name: 'word/document.xml', data: enc(doc) }, { name: 'word/styles.xml', data: enc(styles) }]);
}
export function xlsx() {
  const wb = '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  const sst = '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Region</t></si><si><t>Q1</t></si><si><t>Q2</t></si><si><t>North &amp; East</t></si><si><r><t>So</t></r><r><t>uth</t></r></si></sst>';
  const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
    + '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>10</v></c><c r="C2"><v>12.5</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>4</v></c><c r="C3"><v>7</v></c><c r="B3" t="inlineStr"><is><t>8</t></is></c></row>'
    + '</sheetData></worksheet>';
  return zipStore([{ name: 'xl/workbook.xml', data: enc(wb) }, { name: 'xl/_rels/workbook.xml.rels', data: enc(rels) }, { name: 'xl/sharedStrings.xml', data: enc(sst) }, { name: 'xl/worksheets/sheet1.xml', data: enc(sheet) }]);
}
export const CSV = 'Fruit,Count,"Price, USD"\r\nApple,3,"1,20"\r\n"Banana ""big""",5,0.5\r\n';
export const TSV = 'Name\tScore\nAnn\t90\nBo\t75\n';

/** DXT1: 4 × 4, one block: c0 = red, c1 = blue, every pixel index 0 (red). */
export function ddsDxt1() {
  const b = new Uint8Array(128 + 8);
  const dv = new DataView(b.buffer);
  b.set(enc('DDS '), 0); dv.setUint32(4, 124, true); dv.setUint32(12, 4, true); dv.setUint32(16, 4, true);
  dv.setUint32(76, 32, true); dv.setUint32(80, 4, true); b.set(enc('DXT1'), 84);
  dv.setUint16(128, 0xf800, true); dv.setUint16(130, 0x001f, true); dv.setUint32(132, 0, true);
  return b;
}
/** PSD 2 × 1, RGB 8-bit, RLE: pixel 0 red, pixel 1 green. */
export function psdRle() {
  const head = [...enc('8BPS'), 0, 1, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 1, 0, 0, 0, 2, 0, 8, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  // rows (one per channel): literal run of 2 bytes → [1, a, b] = 3 bytes each
  const counts = [0, 3, 0, 3, 0, 3];
  const data = [1, 255, 0, 1, 0, 255, 1, 0, 0];
  return new Uint8Array([...head, ...counts, ...data]);
}
export const PGM_ASCII = 'P2\n# grey\n3 1\n255\n0 128 255\n';
/** A "RAW" file: a TIFF header with a JPEG stream inside (what embeddedJpeg looks for). */
export function fakeRaw(jpeg) { const head = new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0]); const out = new Uint8Array(head.length + jpeg.length + 16); out.set(head); out.set(jpeg, head.length); return out; }
/** A minimal JPEG-shaped stream (SOI, APP0, SOS, data, EOI) of about `n` bytes. */
export function jpegShape(n = 4000) {
  const body = new Uint8Array(n).map((_, i) => (i * 7) & 0x7f);
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2, ...body, 0xff, 0xd9]);
}

/** A placeable WMF (1 inch × 0.5 inch at 1440 per inch = 96 × 48 px): a solid red rectangle. */
export function wmf() {
  const recs = [];
  const rec = (fn, ...words) => recs.push([3 + words.length, fn, words]);
  rec(0x020b, 0, 0);            // SETWINDOWORG y, x
  rec(0x020c, 720, 1440);       // SETWINDOWEXT y, x
  rec(0x02fc, 0, 0x00ff, 0x0000, 0);   // CREATEBRUSHINDIRECT solid, COLORREF 0x000000ff (red) as two words, hatch
  rec(0x012d, 0);               // SELECTOBJECT 0
  rec(0x041b, 720, 1440, 0, 0); // RECTANGLE bottom, right, top, left
  rec(0x0000);                  // EOF
  const bodyWords = recs.reduce((n, r) => n + r[0], 0);
  const out = new DataView(new ArrayBuffer(22 + 18 + bodyWords * 2));
  let p = 0;
  const w16 = (v) => { out.setUint16(p, v & 0xffff, true); p += 2; };
  const w32 = (v) => { out.setUint32(p, v >>> 0, true); p += 4; };
  w32(0x9ac6cdd7); w16(0); w16(0); w16(0); w16(1440); w16(720); w16(1440); w32(0);
  let x = 0; for (let i = 0; i < 20; i += 2) x ^= out.getUint16(i, true); w16(x);
  w16(1); w16(9); w16(0x0300); w32(9 + bodyWords); w16(1); w32(Math.max(...recs.map((r) => r[0]))); w16(0);
  for (const [size, fn, words] of recs) { w32(size); w16(fn); for (const v of words) w16(v); }
  return new Uint8Array(out.buffer);
}

/** Every drop test file into `dir` (copies — the corpus files are never moved). Returns name → path. */
export function writeCorpus(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const f of fs.readdirSync(FIXTURES)) { fs.copyFileSync(path.join(FIXTURES, f), path.join(dir, f)); out[f] = path.join(dir, f); }
  const put = (name, bytes) => { fs.writeFileSync(path.join(dir, name), bytes); out[name] = path.join(dir, name); };
  put('red.png', png(200, 100, solid(200, 100, [220, 30, 30])));
  put('green.png', png(120, 120, solid(120, 120, [30, 200, 60])));
  put('blue.png', png(80, 160, solid(80, 160, [30, 60, 220])));
  put('plan.docx', docx());
  put('sales.xlsx', xlsx());
  put('fruit.csv', enc(CSV));
  put('scores.tsv', enc(TSV));
  put('outline.md', enc('# First\n- one\n- two\n# Second\n- three\n'));
  put('notes.txt', enc('Hello from a text file\nsecond line\n'));
  put('data.bin', new Uint8Array(4096).map((_, i) => i & 255));
  put('report.zip', zipStore([{ name: 'a.txt', data: enc('a') }]));
  put('grey.pgm', enc(PGM_ASCII));
  put('dxt1.dds', ddsDxt1());
  put('tiny.psd', psdRle());
  put('red.wmf', wmf());
  return out;
}
