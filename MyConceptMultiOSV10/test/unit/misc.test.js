// Small domain modules: equations (math.js), code colouring (codehl.js), emoji, dates, settings, ZIP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { texToMathml } from '../../src/domain/math.js';
import { highlightCode } from '../../src/domain/codehl.js';
import { EMOJIS, EMOJI_GROUPS, isEmoji, randomEmoji, searchEmoji } from '../../src/domain/emoji.js';
import { addDays, addMonths, daysBetween, formatDate, isoDate, monthGrid, parseDate, parseLooseDate, timeAgo, weekStartOf } from '../../src/domain/dates.js';
import { defaultSettings, normalizeSettings, zoomStep } from '../../src/domain/settings.js';
import { crc32, zip } from '../../src/export/files.js';
import { inflate, unzip } from '../../src/export/unzip.js';

test('TeX: fractions, roots, scripts, big operators with limits, matrices, Greek, text', () => {
  assert.ok(texToMathml('\\frac{a}{b}').includes('<mfrac><mi>a</mi><mi>b</mi></mfrac>'));
  assert.ok(texToMathml('\\sqrt{x}').includes('<msqrt>'));
  assert.ok(texToMathml('\\sqrt[3]{x}').includes('<mroot>'));
  assert.ok(texToMathml('x^2_i').includes('<msubsup>'));
  assert.ok(texToMathml('\\sum_{i=1}^n i').includes('<munderover>'));
  assert.ok(texToMathml('\\int_0^1 x').includes('<msubsup>'));
  assert.ok(texToMathml('\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}').match(/<mtr>/g).length === 2);
  assert.ok(texToMathml('\\alpha + \\Omega').includes('α'));
  assert.ok(texToMathml('\\text{if } x').includes('<mtext>if</mtext>'));
  assert.ok(texToMathml('\\mathbb{R}').includes('ℝ'));
  assert.ok(texToMathml('x', true).includes('display="block"'));
  assert.equal(texToMathml(''), '');
  assert.ok(texToMathml('\\unknowncmd').includes('mathcolor'));
});

test('code colouring per language family, always HTML-escaped', () => {
  const js = highlightCode('function f(x) { return "s" + 1; } // c', 'javascript');
  assert.ok(js.includes('<span class="hl-k">function</span>'));
  assert.ok(js.includes('<span class="hl-s">"s"</span>'));
  assert.ok(js.includes('<span class="hl-c">// c</span>'));
  assert.ok(js.includes('<span class="hl-f">f</span>'));
  assert.ok(highlightCode('# note\ndef f(): pass', 'python').includes('<span class="hl-c"># note</span>'));
  assert.ok(highlightCode('SELECT a FROM t -- x', 'sql').includes('<span class="hl-k">SELECT</span>'));
  assert.ok(highlightCode('{"a": true}', 'json').includes('<span class="hl-a">"a"</span>'));
  assert.ok(highlightCode('<div class="x">', 'html').includes('<span class="hl-t">div</span>'));
  assert.equal(highlightCode('<script>', 'plain'), '&lt;script&gt;');
  assert.ok(!highlightCode('a < b && "<x>"', 'javascript').includes('<x>'));
});

test('emoji: groups, search in English and Korean, random, isEmoji', () => {
  assert.ok(EMOJIS.length > 500);
  for (const group of EMOJI_GROUPS) assert.ok(EMOJIS.some((e) => e.group === group), group);
  assert.ok(searchEmoji('heart').some((e) => e.char === '❤️'));
  assert.ok(searchEmoji('사과').some((e) => e.char === '🍎'));
  assert.equal(searchEmoji('zzzzqq').length, 0);
  assert.ok(isEmoji(randomEmoji()));
  assert.equal(isEmoji('file:abc'), false);
});

test('dates: parsing, arithmetic, month grid, formatting', () => {
  assert.equal(isoDate(parseDate('2026-03-05')), '2026-03-05');
  assert.equal(parseDate('2026-03-05T10:30').getHours(), 10);
  assert.equal(parseDate('nope'), null);
  assert.equal(parseLooseDate('2026.3.5'), '2026-03-05');
  assert.equal(parseLooseDate('3/5/2026'), '2026-03-05');
  assert.equal(parseLooseDate('2026년 3월 5일'), '2026-03-05');
  assert.equal(parseLooseDate('today'), isoDate(new Date()));
  assert.equal(parseLooseDate('내일'), isoDate(addDays(new Date(), 1)));
  assert.equal(daysBetween('2026-01-01', '2026-03-01'), 59);
  assert.equal(isoDate(addMonths('2026-01-31', 1)), '2026-02-28');
  const grid = monthGrid(2026, 1);
  assert.equal(grid.length, 42);
  assert.equal(grid.filter((d) => d.inMonth).length, 28);
  assert.equal(weekStartOf('2026-11-30', 1), '2026-11-30');
  assert.equal(formatDate('2026-11-30', { language: 'ko' }), '2026년 11월 30일');
  assert.equal(formatDate('2026-11-30', { language: 'en' }), 'November 30, 2026');
  assert.equal(formatDate('2026-11-30', { language: 'en', style: 'iso' }), '2026-11-30');
  assert.equal(timeAgo(Date.now() - 5 * 60000, 'en'), '5 minutes ago');
});

test('settings: defaults per language, repair of bad values, zoom steps', () => {
  assert.equal(defaultSettings('en').defaultPaper, 'Letter');
  const s = normalizeSettings({ language: 'en', theme: 'nope', zoom: 999, peekMode: 'x', backupMinutes: 7, leftWidth: 5, unknownKey: 1, spellcheck: 'yes' });
  assert.equal(s.language, 'en');
  assert.equal(s.theme, 'light');
  assert.equal(s.zoom, 200);
  assert.equal(s.peekMode, 'side');
  assert.equal(s.backupMinutes, 60);
  assert.equal(s.leftWidth, 220);
  assert.equal('unknownKey' in s, false);
  assert.equal(s.spellcheck, false);
  assert.equal(zoomStep(100, 1), 110);
  assert.equal(zoomStep(50, -1), 50);
});

test('ZIP: what zip() writes, unzip() reads back (stored entries)', () => {
  const bytes = zip([{ name: 'a.txt', data: 'hello' }, { name: '폴더/b.md', data: '# 안녕' }, { name: 'bin', data: new Uint8Array([0, 1, 2, 255]) }]);
  const entries = unzip(bytes);
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', '폴더/b.md', 'bin']);
  assert.equal(new TextDecoder().decode(entries[1].data), '# 안녕');
  assert.deepEqual([...entries[2].data], [0, 1, 2, 255]);
  assert.throws(() => unzip(new Uint8Array(30)), /notZip/);
});

/** A one-file ZIP with a deflated entry (method 8), written by hand. */
function deflatedZip(name, text) {
  const data = new TextEncoder().encode(text);
  const packed = new Uint8Array(deflateRawSync(data));
  const nameBytes = new TextEncoder().encode(name);
  const crc = crc32(data);
  const local = new Uint8Array(30 + nameBytes.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, 8, true);
  lv.setUint32(14, crc, true); lv.setUint32(18, packed.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  const central = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint16(10, 8, true);
  cv.setUint32(16, crc, true); cv.setUint32(20, packed.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, nameBytes.length, true); cv.setUint32(42, 0, true);
  central.set(nameBytes, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, 1, true); ev.setUint16(10, 1, true); ev.setUint32(12, central.length, true); ev.setUint32(16, local.length + packed.length, true);
  const out = new Uint8Array(local.length + packed.length + central.length + end.length);
  out.set(local, 0); out.set(packed, local.length); out.set(central, local.length + packed.length); out.set(end, local.length + packed.length + central.length);
  return out;
}

test('ZIP: deflated entries are inflated (dynamic Huffman)', () => {
  const text = `${'Notion export line with some repetition. '.repeat(200)}끝 — 한글도 ✓`;
  const [entry] = unzip(deflatedZip('page.md', text));
  assert.equal(entry.name, 'page.md');
  assert.equal(new TextDecoder().decode(entry.data), text);
  assert.equal(new TextDecoder().decode(inflate(new Uint8Array(deflateRawSync(Buffer.from('short'))))), 'short');
});
