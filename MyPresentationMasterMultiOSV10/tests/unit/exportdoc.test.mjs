// Package exportdoc: the readable slide content (reading order, lists, tables with spans, links,
// equations, pictures, notes), the slide range (All / Current / Selected / Custom pages) and the
// Markdown / HTML / Word writers on a sample deck (embedded pictures, picture folders, valid .docx parts).
import assert from 'node:assert/strict';
import { newDoc, makeElement, normalizeDoc, textBody, paragraph, makeTable, makeSlide } from '../../src/js/core/model.js';
import { readZip } from '../../src/js/io/zip.js';
import { deckContent, chooseSlides, rangeText, picturesOf, tableOf, parasOf } from '../../src/js/exportdoc/content.js';
import { buildMarkdown } from '../../src/js/exportdoc/markdown.js';
import { buildHtmlDocument } from '../../src/js/exportdoc/htmldoc.js';
import { buildDocx } from '../../src/js/exportdoc/docx.js';
import { STRINGS } from '../../src/js/core/strings.js';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0));
const text = (u8) => new TextDecoder().decode(u8);
function balanced(xml) {
  const stack = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) { const top = stack.pop(); if (top !== m[2]) return `</${m[2]}> closes <${top}>`; } else stack.push(m[2]);
  }
  return stack.length ? `unclosed ${stack.join(',')}` : '';
}

/** A deck with a title slide, bullets (levels, numbering, link, bold, inline math), a table with spans,
 *  an equation, a picture, a chart, a hidden slide and notes. */
export function sampleDeck() {
  const d = normalizeDoc(newDoc({ title: 'Quarterly Review', author: 'Kim' }));
  const s1 = d.slides[0];
  s1.elements.find((e) => e.placeholder === 'title').text = textBody([paragraph('Quarterly Review')]);
  const s2 = makeSlide(d, 'title-content');
  s2.elements.find((e) => e.placeholder === 'title').text = textBody([paragraph('Results & *Plans*')]);
  const body = s2.elements.find((e) => e.placeholder === 'body');
  body.text = textBody([
    paragraph('Revenue grew', { bullet: { type: 'char', char: '•' }, level: 0 }),
    { ...paragraph('', { bullet: { type: 'char', char: '•' }, level: 1 }), runs: [{ text: 'mostly ' }, { text: 'online', b: true }, { text: ' — see ' }, { text: 'site', link: 'https://example.com/q3' }] },
    paragraph('First step', { bullet: { type: 'num', style: '1.', start: 1 }, level: 0 }),
    paragraph('Second step', { bullet: { type: 'num', style: '1.', start: 1 }, level: 0 }),
    { ...paragraph('', { level: 0 }), runs: [{ text: 'Area ' }, { text: 'πr²', math: { latex: '\\pi r^2' } }, { text: ' and back to ' }, { text: 'the start', link: { kind: 'slide', slide: s1.id } }] },
  ]);
  s2.notes = 'Say hello\nThen thanks';
  s2.notesBody = textBody([paragraph('Say hello'), paragraph('Then thanks')]);
  const s3 = makeSlide(d, 'title-only');
  s3.elements.find((e) => e.placeholder === 'title').text = textBody([paragraph('Data')]);
  const tb = makeElement('table', { x: 60, y: 200, w: 600, h: 120, ...makeTable(3, 3, 600, 120) });
  const cell = (r, c, s) => { tb.rows[r].cells[c].text = textBody([paragraph(s)]); };
  cell(0, 0, 'Region'); cell(0, 1, 'Q3'); cell(0, 2, 'Q4');
  cell(1, 0, 'North'); cell(1, 1, '10 | 11'); cell(1, 2, '12');
  cell(2, 0, 'Total');
  tb.rows[1].cells[2].rowSpan = 2; tb.rows[2].cells[2].merged = true;
  tb.rows[2].cells[0].colSpan = 2; tb.rows[2].cells[1].merged = true;
  const eq = makeElement('equation', { x: 700, y: 200, latex: 'E = mc^2' });
  const img = makeElement('image', { x: 60, y: 400, w: 200, h: 100, media: 'm1', alt: { text: 'Logo picture' } });
  const chart = makeElement('chart', { x: 700, y: 400, chart: { kind: 'column', categories: ['a'], series: [{ name: 's', values: [1] }], title: 'Sales chart', legend: 'none' } });
  s3.elements.push(tb, eq, img, chart);
  const s4 = makeSlide(d, 'title-only', { hidden: true });
  s4.hidden = true;
  s4.elements.find((e) => e.placeholder === 'title').text = textBody([paragraph('Backup')]);
  d.slides.push(s2, s3, s4);
  d.media.m1 = { mime: 'image/png', name: 'logo.png' };
  return d;
}
const fakeFiles = (pics) => { for (const p of pics) p.file = { mime: 'image/png', ext: 'png', data: PNG, pxW: 1, pxH: 1 }; };

export const tests = [
  { name: '[F:EXP-005] slide range: All skips hidden slides unless asked; Current; Selected; Custom page text "1-3, 5, 8-" and the picker', run: () => {
    const d = sampleDeck();
    assert.deepEqual(chooseSlides(d, { range: 'all' }).numbers, [1, 2, 3]);
    assert.deepEqual(chooseSlides(d, { range: 'all', hidden: true }).numbers, [1, 2, 3, 4]);
    assert.deepEqual(chooseSlides(d, { range: 'current', currentId: d.slides[2].id }).numbers, [3]);
    assert.deepEqual(chooseSlides(d, { range: 'selected', selection: [d.slides[3].id, d.slides[1].id] }).numbers, [2, 4]);
    assert.deepEqual(chooseSlides(d, { range: 'custom', text: '2-' }).numbers, [2, 3, 4]);
    assert.deepEqual(chooseSlides(d, { range: 'custom', text: '1, 3-4' }).numbers, [1, 3, 4]);
    assert.deepEqual(chooseSlides(d, { range: 'custom', text: '9, x' }).errors, ['9', 'x']);
    assert.deepEqual(chooseSlides(d, { range: 'custom', text: '' }).errors, ['empty']);
    assert.deepEqual(chooseSlides(d, { range: 'custom', text: '1', picked: [4, 2] }).numbers, [2, 4], 'the picker wins over the text');
    assert.equal(rangeText([1, 2, 3, 5, 8, 9, 10]), '1-3, 5, 8-10');
    assert.equal(rangeText([]), '');
  } },
  { name: '[F:EXP-001] content: reading order, list levels and numbers, runs with links / bold / inline math, table spans, equation, pictures', run: () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 3));
    assert.equal(deck.slides.length, 3);
    const s2 = deck.slides[1];
    assert.equal(s2.title, 'Results & *Plans*');
    const ps = s2.blocks.filter((b) => b.t === 'p');
    assert.deepEqual(ps.map((p) => [p.list, p.level, p.number]), [['ul', 0, null], ['ul', 1, null], ['ol', 0, 1], ['ol', 0, 2], [null, 0, null]]);
    assert.equal(ps[1].runs.find((r) => r.b).text, 'online');
    assert.equal(ps[1].runs.find((r) => r.href).href, 'https://example.com/q3');
    assert.equal(ps[4].runs.find((r) => r.math).math, '\\pi r^2');
    assert.equal(ps[4].runs.find((r) => r.slideRef).slideRef, d.slides[0].id);
    assert.deepEqual(s2.notes.map((p) => p.runs[0].text), ['Say hello', 'Then thanks']);
    const s3 = deck.slides[2];
    assert.deepEqual(s3.blocks.map((b) => b.t), ['table', 'math', 'pic', 'pic'], 'reading order: top row left to right, then the next row');
    const tb = s3.blocks[0];
    assert.deepEqual(tb.rows.map((r) => r.map((c) => (c.t === 'vcont' ? 'v' : `${c.colSpan}x${c.rowSpan}`))), [['1x1', '1x1', '1x1'], ['1x1', '1x1', '1x2'], ['2x1', 'v']]);
    assert.equal(s3.blocks[2].req, 'media');
    assert.equal(s3.blocks[2].alt, 'Logo picture');
    assert.equal(s3.blocks[3].req, 'element');
    assert.equal(s3.blocks[3].alt, 'Sales chart');
    assert.equal(picturesOf(deck).length, 2);
    assert.equal(picturesOf(deck, { slidesOnly: true }).length, 3);
    assert.equal(parasOf(textBody([paragraph('')])).length, 0, 'empty paragraphs are dropped');
    assert.ok(tableOf(makeElement('table', makeTable(1, 2, 100, 20))).rows[0].length === 2);
  } },
  { name: '[F:EXP-004] Markdown: headings per slide, nested lists, GFM table, links, $LaTeX$, notes as quotes, front matter, embedded data: pictures (reference style)', run: () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 3));
    fakeFiles(picturesOf(deck));
    const { text: md, files } = buildMarkdown(deck, { images: 'embed', labels: { notes: 'Notes' } });
    assert.equal(files.length, 0);
    assert.ok(md.startsWith('---\ntitle: "Quarterly Review"\nauthor: "Kim"\ndate: '), md.slice(0, 80));
    assert.ok(md.includes('# Quarterly Review'));
    assert.ok(md.includes('## 2. Results & \\*Plans\\*'), 'title escaped');
    assert.ok(md.includes('\n- Revenue grew\n  - mostly **online** — see [site](https://example.com/q3)\n1. First step\n2. Second step\n'), md);
    assert.ok(md.includes('Area $\\pi r^2$ and back to [the start](#slide-1)'));
    assert.ok(md.includes('<a id="slide-1"></a>'));
    assert.ok(md.includes('| Region | Q3 | Q4 |\n| --- | --- | --- |\n| North | 10 \\| 11 | 12 |\n| Total |   |   |'), md);
    assert.ok(md.includes('$$\nE = mc^2\n$$'));
    assert.ok(md.includes('> **Notes**\n>\n> Say hello\n>\n> Then thanks'), md);
    assert.ok(/!\[Logo picture\]\[img-slide-03-1\]/.test(md));
    assert.ok(/\n\[img-slide-03-1\]: data:image\/png;base64,iVBOR/.test(md), 'reference definitions at the end');
    const inline = buildMarkdown(deck, { images: 'embed', embedStyle: 'inline', frontMatter: false, notes: false, slideNumbers: false }).text;
    assert.ok(/!\[Sales chart\]\(data:image\/png;base64,/.test(inline));
    assert.ok(!inline.startsWith('---') && !inline.includes('Say hello') && inline.includes('## Data'));
  } },
  { name: '[F:EXP-004] Markdown: separate picture files in <name>_images/ and slide pictures only', run: () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 3));
    fakeFiles(picturesOf(deck));
    const r = buildMarkdown(deck, { images: 'files', folder: 'My Deck_images' });
    assert.deepEqual(r.files.map((f) => f.name), ['My Deck_images/slide-03-1.png', 'My Deck_images/slide-03-2.png']);
    assert.ok(r.text.includes('![Logo picture](<My Deck_images/slide-03-1.png>)'), r.text);
    assert.ok(!r.text.includes('data:image'));
    const deck2 = deckContent(d, d.slides.slice(0, 3));
    fakeFiles(picturesOf(deck2, { slidesOnly: true }));
    const r2 = buildMarkdown(deck2, { images: 'files', slidesOnly: true, folder: 'x_images' });
    assert.deepEqual(r2.files.map((f) => f.name), ['x_images/slide-01.png', 'x_images/slide-02.png', 'x_images/slide-03.png']);
    assert.ok(!r2.text.includes('Revenue grew') && r2.text.includes('Say hello'), 'slide pictures replace the content; notes stay');
  } },
  { name: '[F:EXP-006] HTML document: self-contained page (data: pictures), theme CSS with dark and print rules, nested lists, table spans, MathML, notes, contents', run: () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 3));
    fakeFiles(picturesOf(deck));
    const { html, files } = buildHtmlDocument(deck, { images: 'embed', lang: 'en' });
    assert.equal(files.length, 0);
    assert.ok(html.startsWith('<!doctype html>') && html.includes('<meta name="viewport"'));
    assert.ok(html.includes('prefers-color-scheme:dark') && html.includes('@media print') && html.includes('break-before:page'));
    assert.ok(!/<(script|link)\b/.test(html) && !/src="(?!data:)/.test(html), 'self-contained');
    assert.ok(html.includes('<ul><li><span>Revenue grew</span><ul><li><span>mostly <strong>online</strong>'), html.match(/<ul>.{0,200}/)?.[0]);
    assert.ok(html.includes('<ol><li><span>First step</span></li><li><span>Second step</span></li></ol>'));
    assert.ok(html.includes('<a href="https://example.com/q3" target="_blank" rel="noopener">site</a>') && html.includes('<a href="#slide-1">the start</a>'));
    assert.ok(html.includes('<td rowspan="2">12</td>') && html.includes('<td colspan="2">Total</td>') && html.includes('<thead><tr><th>Region</th>'));
    assert.ok(html.includes('<div class="math"><math') && html.includes('<math'), 'MathML');
    assert.ok(html.includes('<aside class="notes"><h3>Notes</h3><p>Say hello</p>'));
    assert.ok(html.includes('<nav class="toc">') && html.includes('href="#slide-3">Data</a>'));
    assert.ok(/<img src="data:image\/png;base64,[^"]+" alt="Logo picture" width="200"/.test(html));
    const folder = buildHtmlDocument(deck, { images: 'files', folder: 'Deck_files' });
    assert.deepEqual(folder.files.map((f) => f.name), ['Deck_files/slide-03-1.png', 'Deck_files/slide-03-2.png']);
    assert.ok(folder.html.includes('src="Deck_files/slide-03-1.png"'));
    const frag = buildHtmlDocument(deck, { images: 'embed', fragment: true }).html;
    assert.ok(!frag.includes('<html') && frag.includes('<section class="slide"'));
  } },
  { name: '[F:EXP-002] Word document: valid parts, Heading 1 per slide with bookmarks, numbering, tables with gridSpan / vMerge, OMML, pictures, notes, TOC, page setup', run: async () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 3));
    fakeFiles(picturesOf(deck));
    const bytes = buildDocx(deck, { toc: true, paper: 'letter', orient: 'landscape', margins: 'narrow', lang: 'en', labels: { notes: 'Speaker notes', contents: 'Contents' } });
    const files = Object.fromEntries(await readZip(bytes));
    for (const p of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/settings.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml', 'docProps/app.xml', 'word/media/image1.png', 'word/media/image2.png']) assert.ok(files[p], `part ${p}`);
    for (const [n, data] of Object.entries(files)) if (n.endsWith('.xml') || n.endsWith('.rels')) assert.equal(balanced(text(data)), '', `${n} well formed`);
    const doc = text(files['word/document.xml']);
    assert.equal((doc.match(/<w:pStyle w:val="Heading1"\/>/g) || []).length, 3);
    assert.ok(doc.includes('<w:bookmarkStart w:id="1" w:name="slide_2"/>'));
    assert.ok(doc.includes('TOC \\o "1-1" \\h \\z \\u') && doc.includes('<w:hyperlink w:anchor="slide_3"'));
    assert.ok(/<w:numPr><w:ilvl w:val="1"\/><w:numId w:val="1"\/><\/w:numPr>/.test(doc), 'level-2 bullet');
    assert.ok(/<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="2"\/><\/w:numPr>/.test(doc), 'numbered list');
    assert.ok(doc.includes('<w:tbl>') && doc.includes('<w:gridSpan w:val="2"/>') && doc.includes('<w:vMerge w:val="restart"/>') && doc.includes('<w:vMerge/>') && doc.includes('<w:tblHeader/>'));
    assert.ok(doc.includes('<m:oMathPara>') && doc.includes('<m:oMath>'), 'equations as OMML');
    assert.equal((doc.match(/<w:drawing>/g) || []).length, 2);
    assert.ok(doc.includes('<w:pStyle w:val="Notes"/>') && doc.includes('Say hello') && doc.includes('Speaker notes'));
    assert.ok(doc.includes('<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>') && doc.includes('w:top="720"'));
    const rels = text(files['word/_rels/document.xml.rels']);
    assert.ok(rels.includes('Target="https://example.com/q3" TargetMode="External"') && rels.includes('relationships/numbering'));
    const num = text(files['word/numbering.xml']);
    assert.ok(num.includes('<w:numFmt w:val="bullet"/>') && num.includes('<w:numFmt w:val="decimal"/>') && num.includes('<w:startOverride w:val="1"/>'));
    assert.ok(text(files['[Content_Types].xml']).includes('/word/numbering.xml'));
    assert.ok(text(files['docProps/core.xml']).includes('<dc:title>Quarterly Review</dc:title>'));
  } },
  { name: '[F:EXP-002] Word document: slide pictures only, page breaks, no notes', run: async () => {
    const d = sampleDeck();
    const deck = deckContent(d, d.slides.slice(0, 2), { notes: false });
    fakeFiles(picturesOf(deck, { slidesOnly: true }));
    const files = Object.fromEntries(await readZip(buildDocx(deck, { slidesOnly: true, pageBreaks: true })));
    const doc = text(files['word/document.xml']);
    assert.equal((doc.match(/<w:drawing>/g) || []).length, 2);
    assert.ok(doc.includes('SlidePicture') && doc.includes('<w:pageBreakBefore/>') && !doc.includes('Say hello'));
  } },
  { name: '[F:EXP-001] every exportdoc string has Korean and English', run: async () => {
    const S = (await import('../../src/js/core/strings/exportdoc.js')).default;
    assert.ok(Object.keys(S).length > 40);
    for (const [k, v] of Object.entries(S)) { assert.ok(Array.isArray(v) && v.length === 2 && v[0] && v[1], k); assert.ok(STRINGS[k], `${k} merged`); }
  } },
];
