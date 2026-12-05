// Document information (front matter, HTML <meta>, the app's store) and the printed page's
// header, footer and page numbers, the symbol palette's data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { META_FIELDS, parseFrontMatter, writeFrontMatter, parseHtmlMeta, writeHtmlMeta, readMeta, writeMeta, metaForSave, defaultMeta, loadStoredMeta, storeMeta, frontMatterRange, metaPlace } from '../src/domain/docmeta.js';
import { numberParts, partsText, partsCss, pageDecorCss, slotTexts, decorFromSettings, fillTemplate, roman, circled, NUMBER_FORMATS, parseFieldPos, formatFieldPos, parseCoverFieldAlign, formatCoverFieldAlign } from '../src/domain/printdecor.js';
import { markdownToHtml, standaloneHtml, titleOf } from '../src/domain/render.js';
import { markdownOutline } from '../src/domain/outline.js';
import { normalizeSettings, DEFAULTS } from '../src/domain/settings.js';
import { SYMBOL_CATEGORIES, SYMBOL_TABS, pushRecentSymbol, loadRecentSymbols } from '../src/domain/symbols.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const meta = { title: '분기 보고서: "1분기"', subtitle: '영업 실적', author: '홍길동', department: '개발팀', organization: '예시 주식회사', version: '1.2', date: '2026-12-05', docNumber: 'DOC-001', keywords: 'a, b' };

test('front matter: written at the top, read back, other keys and the body kept; empty fields dropped', () => {
  const body = '# 제목\n\n본문\n';
  const text = writeFrontMatter(body, meta);
  assert.match(text, /^---\n/);
  assert.ok(text.endsWith('\n# 제목\n\n본문\n'));
  const back = parseFrontMatter(text).meta;
  for (const f of Object.keys(meta)) assert.equal(back[f], meta[f], f);
  // A key we do not know stays; a field emptied goes away; the body is untouched.
  const withOther = text.replace('---\n', '---\nlayout: post\n');
  const again = writeFrontMatter(withOther, { ...back, author: '' });
  assert.match(again, /layout: post/);
  assert.doesNotMatch(again, /author:/);
  assert.equal(again.slice(frontMatterRange(again).end), '\n# 제목\n\n본문\n');
  // Nothing at all: the block goes.
  assert.equal(writeFrontMatter(text, {}), '\n# 제목\n\n본문\n');
});

test('front matter: quoted, single-quoted and list values; a thematic break is not front matter', () => {
  const m = parseFrontMatter("---\ntitle: 'It''s'\nauthor: \"A \\\"B\\\"\"\nkeywords:\n  - one\n  - two\ntags: [x, y]\n---\nbody").meta;
  assert.equal(m.title, "It's");
  assert.equal(m.author, 'A "B"');
  assert.equal(m.keywords, 'one, two');
  assert.equal(frontMatterRange('---\n\nJust a line\n\n---\ntext'), null);
  assert.equal(frontMatterRange('text\n---\ntitle: x\n---'), null);
});

test('HTML: <title> and <meta name> written in the head and read back; other tags kept', () => {
  const html = '<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <title>Old</title>\n  <meta name="author" content="x">\n  <meta name="viewport" content="width=device-width">\n</head>\n<body><p>hi</p></body></html>';
  const out = writeHtmlMeta(html, meta);
  assert.match(out, /<meta charset="utf-8">/);
  assert.match(out, /<meta name="viewport"/);
  assert.equal((out.match(/name="author"/g) ?? []).length, 1);
  assert.match(out, /<meta name="doc-number" content="DOC-001">/);
  assert.match(out, /<title>분기 보고서: &quot;1분기&quot;<\/title>/);
  const back = parseHtmlMeta(out).meta;
  for (const f of Object.keys(meta)) assert.equal(back[f], meta[f], f);
  // A fragment without a head gets one.
  assert.match(writeHtmlMeta('<p>x</p>', { title: 'T', author: 'me' }), /^<head>\n {2}<title>T<\/title>\n {2}<meta name="author" content="me">\n<\/head>\n<p>x<\/p>$/);
});

test('which place each kind uses; plain text keeps its information in the app per path', () => {
  assert.equal(metaPlace('markdown'), 'markdown');
  assert.equal(metaPlace('html'), 'html');
  assert.equal(metaPlace('text'), 'store');
  assert.equal(writeMeta('text', 'abc', meta), 'abc');
  assert.deepEqual(readMeta('markdown', writeMeta('markdown', 'x', meta)).author, '홍길동');
  const storage = memory();
  storeMeta(storage, 'C:/a.txt', meta);
  assert.equal(loadStoredMeta(storage, 'C:/a.txt').department, '개발팀');
  assert.equal(loadStoredMeta(storage, 'C:/b.txt').author, '');
  storeMeta(storage, 'C:/a.txt', {});
  assert.equal(loadStoredMeta(storage, 'C:/a.txt').author, '');
});

test('saving: a new document gets the defaults, one with information today as modified, none is left alone', () => {
  const settings = { ...DEFAULTS, metaAuthor: '김작성', metaDepartment: '품질팀', metaVersion: '2.0', metaFillDefaults: true };
  assert.equal(metaForSave({}, settings, { create: false }), null);
  const created = metaForSave({}, settings, { create: true, title: '새 문서', date: '2026-12-05' });
  assert.deepEqual([created.title, created.author, created.department, created.version, created.date, created.modified], ['새 문서', '김작성', '품질팀', '2.0', '2026-12-05', '2026-12-05']);
  const updated = metaForSave({ title: 'T', date: '2026-01-01', modified: '2026-01-02' }, settings, { date: '2026-12-05' });
  assert.equal(updated.modified, '2026-12-05');
  assert.equal(updated.date, '2026-01-01');
  assert.equal(updated.author, '김작성');
  assert.equal(metaForSave(updated, settings, { date: '2026-12-05' }), null, 'nothing changes the second time the same day');
  assert.equal(defaultMeta({ metaAuthor: 'x' }, { title: 't', date: '2026-02-03' }).author, 'x');
});

test('rendering: the front matter is a table in the preview, out of the printed page, in the export\'s <meta>', () => {
  const src = writeFrontMatter('# Hello\n\ntext\n', { title: 'Report', author: 'Me' });
  const preview = markdownToHtml(src, { metaLabels: { title: '제목', author: '작성자' } });
  assert.match(preview, /md-frontmatter/);
  assert.match(preview, /<th>작성자<\/th><td>Me<\/td>/);
  // The heading keeps its source line (the block after the front matter).
  assert.match(preview, /data-line="6"><h1/);
  const printed = markdownToHtml(src, { lines: false });
  assert.doesNotMatch(printed, /author|<hr/);
  assert.match(standaloneHtml(src), /<meta name="author" content="Me">\n<title>Report<\/title>/);
  assert.equal(titleOf('markdown', src), 'Report');
  // The outline does not take "author: Me" + "---" for a heading.
  assert.deepEqual(markdownOutline(src).map((h) => h.text), ['Hello']);
});

test('page numbers: every format, Korean and English words, roman and circled, a custom pattern', () => {
  const at = (format, lang = 'ko', template) => partsText(numberParts(format, { lang, template }), 4, 12);
  assert.deepEqual(NUMBER_FORMATS.filter((f) => f !== 'custom').map((f) => at(f)), ['4', '- 4 -', '4 / 12', '4 쪽', '4 / 12 쪽', '(4)', '[4]', '· 4 ·', '〈 4 〉', 'IV', 'iv', '④']);
  assert.equal(at('wordOfTotal', 'en'), 'Page 4 of 12');
  assert.equal(at('custom', 'ko', '제 {page} 쪽 / {pages}'), '제 4 쪽 / 12');
  assert.equal(at('custom', 'ko', '{page:roman}-{pages:circled}'), 'IV-⑫');
  assert.equal(roman(1994), 'MCMXCIV');
  assert.equal(circled(51), '51');
  assert.equal(partsCss(numberParts('ofTotal')), 'counter(page) " / " counter(pages)');
  assert.equal(partsCss(numberParts('roman')), 'counter(page, upper-roman)');
});

test('header, footer, page number: their places, shared places, the cover without them, {fields}', () => {
  const d = decorFromSettings({ ...DEFAULTS, printHeader: true, printHeaderText: '{title} — {author}', printHeaderAlign: 'right', printFooter: true, printFooterText: '{organization} · {file}', printFooterAlign: 'center', printPageNumberPos: 'bottom-center', printPageNumberFormat: 'dash', printCover: true }, meta, { file: 'a.md' });
  assert.deepEqual(slotTexts(d, 2, 5), { 'top-right': '분기 보고서: "1분기" — 홍길동', 'bottom-center': '예시 주식회사 · a.md   - 2 -' });
  assert.deepEqual(slotTexts(d, 1, 5), {}, 'the cover carries nothing');
  const css = pageDecorCss(d);
  assert.match(css, /@top-right\{content:"분기 보고서: \\"1분기\\" — 홍길동"/);
  assert.match(css, /@bottom-center\{content:"예시 주식회사 · a.md" "   " "- " counter\(page\) " -"/);
  assert.match(css, /@page:first\{@top-right\{content:none\}@bottom-center\{content:none\}\}/);
  // On the cover too when asked; nothing at all when everything is off.
  assert.deepEqual(Object.keys(slotTexts({ ...d, onCover: true }, 1, 5)), ['top-right', 'bottom-center']);
  const off = decorFromSettings({ ...DEFAULTS, printPageNumber: false });
  assert.doesNotMatch(pageDecorCss(off), /@page/);
  assert.deepEqual(fillTemplate('{title} {page}', { title: 'T' }), ['T ', { page: 'decimal' }]);
});

test('information on every page: each field in its own place, with or without its name; fields without a value skipped', () => {
  const settings = { ...DEFAULTS, printFieldPos: 'version:top-left,date:top-right,author:bottom-left,department:bottom-left,status:top-center', printPageNumberPos: 'bottom-left', printPageNumberFormat: 'plain' };
  const d = decorFromSettings(settings, meta);
  d.labels = { fields: { version: '버전', date: '작성일', author: '작성자', department: '부서', status: '상태' } };
  assert.deepEqual(slotTexts(d, 3, 9), { 'top-left': '버전 1.2', 'top-right': '작성일 2026-12-05', 'bottom-left': '작성자 홍길동   부서 개발팀   3' }, 'status has no value: nothing at top-center');
  d.fieldLabels = false;
  assert.deepEqual(slotTexts(d, 3, 9)['top-left'], '1.2');
  assert.match(pageDecorCss(d), /@top-right\{content:"2026-12-05"/);
  assert.equal(decorFromSettings({ ...DEFAULTS, printFieldLabels: false }).fieldLabels, false);
  // The text form: unknown fields and places dropped, order of META_FIELDS.
  assert.deepEqual(parseFieldPos('date:top-right, bogus:top-left, version:middle ,author:bottom-center'), { date: 'top-right', author: 'bottom-center' });
  assert.equal(formatFieldPos({ date: 'top-right', author: 'bottom-center', x: 'top-left' }), 'author:bottom-center,date:top-right');
  const s = normalizeSettings({ printFieldPos: 'date:top-right,zzz:top-left', printCoverAlign: 'middle', printFieldLabels: 'no' });
  assert.equal(s.printFieldPos, 'date:top-right');
  assert.equal(s.printCoverAlign, 'center');
  assert.equal(s.printFieldLabels, true);
  assert.equal(normalizeSettings({ printCoverAlign: 'right' }).printCoverAlign, 'right');
  // Each cover field lined up on its own (the title follows the cover).
  assert.deepEqual(parseCoverFieldAlign('version:right, date:left,title:left,author:middle'), { version: 'right', date: 'left' });
  assert.equal(formatCoverFieldAlign({ date: 'left', version: 'right' }), 'version:right,date:left');
  assert.equal(normalizeSettings({ printCoverFieldAlign: 'version:right,bogus:left' }).printCoverFieldAlign, 'version:right');
  assert.deepEqual(decorFromSettings({ ...DEFAULTS, printCoverFieldAlign: 'version:center' }).coverFieldAlign, { version: 'center' });
});

test('settings: the print and document-info keys are checked like the others', () => {
  const s = normalizeSettings({ printPageNumberFormat: 'nope', printHeaderAlign: 'middle', printTocDepth: 99, printShowFields: 'author,bogus,date', metaAuthor: 'a\nb', printCover: 'yes' });
  assert.equal(s.printPageNumberFormat, DEFAULTS.printPageNumberFormat);
  assert.equal(s.printHeaderAlign, DEFAULTS.printHeaderAlign);
  assert.equal(s.printTocDepth, 6);
  assert.equal(s.printShowFields, 'author,date');
  assert.equal(s.metaAuthor, 'a b');
  assert.equal(s.printCover, false);
  assert.ok(META_FIELDS.includes('docNumber'));
});

test('symbol palette: 15 categories of single characters, no duplicates within one, a recent list of its own', () => {
  assert.equal(SYMBOL_CATEGORIES.length, 15);
  assert.deepEqual(SYMBOL_TABS[0], 'recent');
  for (const c of SYMBOL_CATEGORIES) {
    assert.ok(c.items.length >= 20, `${c.id} has ${c.items.length}`);
    assert.ok(c.items.every((ch) => [...ch].length === 1), `${c.id}: one code point each`);
    assert.equal(new Set(c.items).size, c.items.length, `${c.id}: duplicates`);
  }
  const storage = memory();
  let recent = pushRecentSymbol(storage, [], '∑');
  recent = pushRecentSymbol(storage, recent, '→');
  recent = pushRecentSymbol(storage, recent, '∑');
  assert.deepEqual(loadRecentSymbols(storage), ['∑', '→']);
});
