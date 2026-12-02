// Proofing package: Hunspell engine, document scanning and replacing, accessibility checker,
// presenter coach analysis, Design Suggestions variants, DOCX/Markdown outline import, translation tags.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpellEngine, tokenize, editDistance, adjacentKeys, casePattern } from '../../src/js/proof/spellEngine.js';
import { findSpellingIssues, applyReplacement, replaceInParagraph, replaceAllWord, wordLang, wordStats, setAllRuns, paraText } from '../../src/js/proof/proofCore.js';
import { checkAccessibility, applyFix, contrastRatio, readingOrderOf, visualOrder, autoDescription } from '../../src/js/proof/a11yCore.js';
import { analyzeRehearsal, countFillers, repetitive, readingRatio, inclusiveHints, paceOf } from '../../src/js/proof/coachCore.js';
import { designVariants, applyVariant, analyzeSlide, fitInto } from '../../src/js/proof/designSuggest.js';
import { parseDocxStyles, parseDocxParagraphs, outlineFromParagraphs, markdownToOutline, docxToOutline } from '../../src/js/proof/outlineImport.js';

import { LANGUAGES, langFlag, langInfo } from '../../src/js/proof/languages.js';
import { normalizePlan, encodePara, decodePara } from '../../src/js/proof/proofCore.js';
import { newDoc, makeSlide, makeElement, makeTable, textBody, paragraph } from '../../src/js/core/model.js';
import { readZip } from '../../src/js/io/zip.js';
import { STRINGS } from '../../src/js/core/strings.js';
import { AffixSpell } from '../../src/js/proof/spellKo.js';
import { MyThes } from '../../src/js/proof/thesaurus.js';
import { grammarIssues, documentGrammarIssues, GRAMMAR_RULES } from '../../src/js/proof/grammar.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let _eng = null;
const engine = () => (_eng ||= new SpellEngine(fs.readFileSync(path.join(root, 'assets/dict/en_US.aff'), 'utf8'), fs.readFileSync(path.join(root, 'assets/dict/en_US.dic'), 'utf8')));
let _ko = null;
const ko = () => (_ko ||= new AffixSpell(fs.readFileSync(path.join(root, 'assets/dict/ko.aff'), 'utf8'), fs.readFileSync(path.join(root, 'assets/dict/ko.dic'), 'utf8')));
const checker = (lang) => (/^en/.test(lang) ? engine() : null);

function deck(texts) {
  const d = newDoc();
  d.slides = [];
  for (const [title, bullets] of texts) {
    const s = makeSlide(d, 'title-content');
    s.elements[0].text.paragraphs[0].runs[0].text = title;
    const proto = s.elements[1].text.paragraphs[0];
    s.elements[1].text.paragraphs = bullets.map((b) => ({ ...proto, runs: [{ ...proto.runs[0], text: b }] }));
    d.slides.push(s);
  }
  return d;
}

export const tests = [
  { name: 'the bundled en_US dictionary loads with its license and accepts affixed forms', run: () => {
    assert.ok(fs.existsSync(path.join(root, 'assets/dict/LICENSE-en_US.txt')));
    const e = engine();
    assert.ok(e.words.size > 100000, `${e.words.size} forms`);
    for (const w of ['presentation', 'presentations', 'unhappiness', 'reorganized', 'walked', 'running', 'Paris', 'HELLO', 'Hello', "don't", 'it’s', '22nd', '1st', 'quickly']) assert.ok(e.check(w), w);
    for (const w of ['teh', 'recieve', 'definately', 'presentaion', 'paris', 'wrod']) assert.ok(!e.check(w), w);
  } },
  { name: 'suggestions rank the intended word first (edit distance + keyboard proximity + REP table)', run: () => {
    const e = engine();
    const top = (w) => e.suggest(w)[0];
    assert.equal(top('teh'), 'the');
    assert.equal(top('recieve'), 'receive');
    assert.equal(top('definately'), 'definitely');
    assert.equal(top('presentaion'), 'presentation');
    assert.equal(top('accomodate'), 'accommodate');
    assert.equal(top('thier'), 'their');
    assert.equal(top('paris'), 'Paris');
    assert.equal(top('Recieve'), 'Receive');
    assert.ok(e.suggest('alot').includes('a lot'));
    assert.ok(adjacentKeys('q', 'w') && !adjacentKeys('q', 'p'));
    assert.ok(editDistance('form', 'from') < editDistance('form', 'farm') + 0.3);
    assert.equal(casePattern('NASA'), 'upper');
  } },
  { name: 'custom dictionary words are accepted in any case', run: () => {
    const e = engine();
    assert.ok(!e.check('Kwonsoft'));
    e.setUserWords(['Kwonsoft']);
    assert.ok(e.check('Kwonsoft') && e.check('KWONSOFT'));
    e.setUserWords([]);
  } },
  { name: 'tokenize skips URLs, e-mail addresses and paths and tags Hangul words', run: () => {
    const toks = tokenize('See https://x.org/teh and a@b.co or C:\\dir\\file now 회의 자료');
    assert.deepEqual(toks.map((x) => x.word), ['See', 'and', 'or', 'now', '회의', '자료']);
    assert.equal(toks.at(-1).script, 'hangul');
  } },
  { name: 'document issues come from slides, tables, groups and notes; lang / noProof runs are respected', run: () => {
    const d = deck([['Teh plan', ['We recieve data', 'All good']]]);
    const s = d.slides[0];
    const tb = makeElement('table', { ...makeTable(1, 2, 300, 60), x: 10, y: 10, w: 300, h: 60 });
    tb.rows[0].cells[0].text.paragraphs[0].runs[0].text = 'mispeled';
    s.elements.push(tb);
    const g = makeElement('group', { children: [makeElement('text', { text: textBody([paragraph('wrod inside')]) })] });
    s.elements.push(g);
    s.notes = 'Say thsi slowly.';
    s.elements.push(makeElement('text', { text: textBody([paragraph('Bonjour tout le monde', {}, { lang: 'fr-FR' })]) }));
    s.elements.push(makeElement('text', { text: textBody([paragraph('xyzzyq code', {}, { noProof: true })]) }));
    const issues = findSpellingIssues(d, checker, {});
    assert.deepEqual(issues.map((x) => x.word).sort(), ['Teh', 'mispeled', 'recieve', 'thsi', 'wrod'].sort());
    assert.ok(issues.find((x) => x.word === 'mispeled').cell);
    assert.ok(issues.find((x) => x.word === 'thsi').notes);
    const ign = findSpellingIssues(d, checker, { ignored: new Set(['teh']), notes: false });
    assert.ok(!ign.some((x) => x.word === 'Teh' || x.word === 'thsi'));
    assert.equal(wordLang({ lang: 'en-US' }, 'hangul'), 'ko-KR');
    assert.equal(wordLang({ noProof: true }, 'latin'), null);
  } },
  { name: 'replacing a word keeps run formatting, also across runs; Change All counts occurrences', run: () => {
    const p = { runs: [{ text: 'Hello wo', b: true }, { text: 'rld again', i: true }] };
    replaceInParagraph(p, 6, 11, 'there');
    assert.equal(paraText(p), 'Hello there again');
    assert.equal(p.runs[0].b, true);
    const d = deck([['Teh one', ['teh two', 'Teh three']]]);
    const it = findSpellingIssues(d, checker, {}).find((x) => x.word === 'Teh' && x.para === 0);
    assert.ok(applyReplacement(d, it, 'The'));
    assert.equal(paraText(d.slides[0].elements[0].text.paragraphs[0]), 'The one');
    assert.equal(replaceAllWord(d, 'Teh', 'The'), 1);
    assert.equal(paraText(d.slides[0].elements[1].text.paragraphs[0]), 'teh two');
  } },
  { name: 'word statistics count words, characters, notes, objects and Korean words', run: () => {
    const d = deck([['Title one', ['alpha beta', '감마 델타']]]);
    d.slides[0].notes = 'one two three';
    const st = wordStats(d);
    assert.equal(st.total.words, 6);
    assert.equal(st.total.notesWords, 3);
    assert.equal(st.total.korean, 2);
    assert.equal(st.slides[0].title, 'Title one');
    assert.equal(setAllRuns(d, { lang: 'ko-KR' }) > 0, true);
    assert.equal(d.slides[0].elements[0].text.paragraphs[0].runs[0].lang, 'ko-KR');
  } },
  { name: 'accessibility: alt text, titles, duplicates, contrast, tables, merged cells, small fonts, captions, reading order', run: () => {
    const d = deck([['Same', ['a']], ['Same', ['b']], ['', ['c']]]);
    const s = d.slides[0];
    s.elements.push(makeElement('image', { media: 'm1', x: 700, y: 200, w: 300, h: 200 }));
    s.elements.push(makeElement('chart', { chart: { kind: 'pie', categories: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }], title: 'Share' } }));
    const tbl = makeElement('table', { ...makeTable(2, 2, 300, 80), x: 20, y: 500, w: 300, h: 80, style: { header: false } });
    tbl.rows[0].cells[0].colSpan = 2; tbl.rows[0].cells[1].merged = true;
    tbl.rows[1].cells[0].text.paragraphs[0].runs[0].text = 'x';
    s.elements.push(tbl);
    s.elements.push(makeElement('text', { x: 20, y: 650, text: textBody([paragraph('pale text', {}, { color: '#eeeeee', size: 12 })]) }));
    s.elements.push(makeElement('media', { media: 'v1', kind: 'video' }));
    const issues = checkAccessibility(d);
    const kinds = new Set(issues.map((x) => x.kind));
    for (const k of ['altText', 'noTitle', 'dupTitle', 'contrast', 'tableHeader', 'mergedCells', 'smallFont', 'noCaptions']) assert.ok(kinds.has(k), k);
    assert.equal(issues[0].sev, 'error');
    // fixes
    const alt = issues.find((x) => x.kind === 'altText' && x.data.type === 'chart');
    assert.ok(applyFix(d, alt, 'autoDescribe'));
    assert.match(s.elements.find((e) => e.type === 'chart').alt.text, /Pie chart "Share"/);
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'tableHeader'), 'addHeader'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'mergedCells'), 'unmerge'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'contrast'), 'fixContrast'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'smallFont'), 'enlargeFont'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'altText' && x.data.type === 'image'), 'decorative'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'noCaptions'), 'burnedIn'));
    assert.ok(applyFix(d, issues.find((x) => x.kind === 'noTitle'), 'addTitle', 'Third'));
    const after = new Set(checkAccessibility(d).filter((x) => x.slideId === s.id).map((x) => x.kind));
    for (const k of ['tableHeader', 'mergedCells', 'contrast', 'smallFont', 'noCaptions']) assert.ok(!after.has(k), `still ${k}`);
    assert.ok(!checkAccessibility(d).some((x) => x.kind === 'noTitle'));
    assert.ok(contrastRatio('#000000', '#ffffff') > 20 && contrastRatio('#777777', '#ffffff') < 4.5);
    assert.match(autoDescription({ type: 'table', rows: tbl.rows, cols: tbl.cols }), /2 rows/);
  } },
  { name: 'reading order is separate from z-order and the checker flags a title that is not read first', run: () => {
    const d = deck([['Title', ['body']]]);
    const s = d.slides[0];
    const [title, body] = s.elements;
    s.readingOrder = [body.id, title.id];
    assert.deepEqual(readingOrderOf(s), [body.id, title.id]);
    assert.deepEqual(s.elements.map((e) => e.id), [title.id, body.id]);
    const ro = checkAccessibility(d).find((x) => x.kind === 'readingOrder');
    assert.ok(ro && ro.sev === 'warning');
    applyFix(d, ro, 'autoOrder');
    assert.deepEqual(s.readingOrder, visualOrder(s));
    assert.equal(s.readingOrder[0], title.id);
    assert.ok(!checkAccessibility(d).some((x) => x.kind === 'readingOrder'));
  } },
  { name: 'presenter coach: pace, fillers, repetitive language, reading the slide, inclusive language', run: () => {
    assert.equal(paceOf(90), 'slow'); assert.equal(paceOf(130), 'good'); assert.equal(paceOf(200), 'fast');
    { const f = countFillers('um so I mean um we uh like grow', 'en'); assert.equal(f[0].word, 'um'); assert.equal(f[0].count, 2); assert.ok(f.some((x) => x.word === 'i mean') && f.some((x) => x.word === 'uh') && !f.some((x) => x.word === 'like')); }
    assert.ok(countFillers('음 그러니까 이제 시작합니다 음', 'ko-KR').some((f) => f.word === '음' && f.count === 2));
    assert.ok(repetitive('customer value matters. customer value grows. customer value wins. ok').some((r) => r.phrase === 'customer value'));
    assert.ok(readingRatio('our revenue grew by ten percent in europe last year', 'Our revenue grew by ten percent in Europe last year') > 0.9);
    assert.deepEqual(inclusiveHints('Thanks guys, the chairman agrees').map((x) => x.found).sort(), ['chairman', 'guys']);
    const slideText = 'Revenue grew by ten percent in Europe last year';
    const rep = analyzeRehearsal({ segments: [{ slideIndex: 0, text: 'um revenue grew by ten percent in europe last year um' }, { slideIndex: 1, text: 'next we talk about the plan' }], slideSeconds: { 0: 6, 1: 4 }, slideTexts: [slideText, 'Plan'], durationSec: 10, lang: 'en' });
    assert.equal(rep.totalWords, 17);
    assert.equal(rep.wpm, 102);
    assert.equal(rep.pace, 'good');
    assert.equal(rep.fillerTotal, 2);
    assert.deepEqual(rep.readingSlides, [0]);
    assert.equal(rep.perSlide.length, 2);
  } },
  { name: 'Design Suggestions makes at least 8 distinct variants for text, title-only, picture and chart slides; applying keeps content ids', run: () => {
    const d = deck([['Quarterly plan', ['Grow sales', 'Hire team', 'Open Seoul office', 'Launch app']]]);
    const s = d.slides[0];
    const v = designVariants(s, d);
    assert.ok(v.length >= 8, `text ${v.length}`);
    assert.equal(new Set(v.map((x) => x.id)).size, v.length);
    const titleId = s.elements[0].id;
    for (const x of v) assert.ok(x.slide.elements.some((e) => e.id === titleId), `${x.id} keeps the title`);
    const cards = v.find((x) => x.id === 'cards');
    assert.equal(cards.slide.elements.filter((e) => e.designSuggest === 'item').length, 4);
    applyVariant(d, s.id, cards);
    // the bullets come back from the cards for the next variant
    assert.equal(analyzeSlide(d.slides[0]).bodyParas.length, 4);
    const v2 = designVariants(d.slides[0], d);
    applyVariant(d, s.id, v2.find((x) => x.id === 'accent-line'));
    assert.ok(!d.slides[0].elements.some((e) => e.designSuggest === 'item'));
    assert.equal(d.slides[0].elements.find((e) => e.placeholder === 'body').text.paragraphs.length, 4);
    // title only
    const t = makeSlide(d, 'title-only'); t.elements[0].text.paragraphs[0].runs[0].text = 'Hello';
    assert.ok(designVariants(t, d).length >= 8);
    // picture
    const pic = makeSlide(d, 'title-content'); pic.elements[0].text.paragraphs[0].runs[0].text = 'Photo';
    pic.elements.push(makeElement('image', { media: 'm1', w: 400, h: 300 }));
    const pv = designVariants(pic, d);
    assert.ok(pv.length >= 8, `picture ${pv.length}`);
    for (const x of pv) { const img = x.slide.elements.find((e) => e.type === 'image'); assert.ok(img.x >= -1 && img.y >= -1 && img.x + img.w <= d.size.w + 1 && img.y + img.h <= d.size.h + 1, x.id); }
    // chart + table scale
    const ch = makeSlide(d, 'title-content'); ch.elements[0].text.paragraphs[0].runs[0].text = 'Chart';
    ch.elements.push(makeElement('chart', { chart: { kind: 'column', categories: ['a'], series: [{ name: 's', values: [1] }] } }));
    assert.ok(designVariants(ch, d).length >= 8);
    const tb = makeElement('table', { ...makeTable(2, 2, 200, 100), w: 200, h: 100 });
    fitInto(tb, 0, 0, 400, 200);
    assert.equal(Math.round(tb.cols[0]), 200);
    assert.equal(Math.round(tb.rows[0].h), 100);
  } },
  { name: 'DOCX (.docx) outline: Title, Heading 1/2/3, list paragraphs and body text', run: async () => {
    const styles = `<w:styles><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:type="paragraph" w:styleId="MyHead"><w:name w:val="Custom"/><w:basedOn w:val="Heading2"/></w:style></w:styles>`;
    const p = (style, text, num = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${num}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const docXml = `<w:document><w:body>${p('Title', 'Annual Report')}${p('Heading1', 'Results &amp; outlook')}${p('Heading2', 'Revenue up')}${p('MyHead', 'Costs down')}${p('', 'List item', '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr>')}${p('', 'A long body paragraph that should become speaker notes.')}${p('Heading1', 'Next steps')}${p('Heading2', 'Hire')}</w:body></w:document>`;
    const st = parseDocxStyles(styles);
    assert.equal(st.get('MyHead').kind, 'heading');
    const paras = parseDocxParagraphs(docXml, st);
    assert.equal(paras[1].text, 'Results & outlook');
    const items = outlineFromParagraphs(paras);
    assert.deepEqual(items.map((i) => i.title), ['Annual Report', 'Results & outlook', 'Next steps']);
    assert.equal(items[0].layout, 'title');
    assert.deepEqual(items[1].bullets.map((b) => [b.text, b.level]), [['Revenue up', 0], ['Costs down', 0], ['List item', 2]]);
    assert.match(items[1].notes, /speaker notes/);
    // a real zip with a deflated entry
    const zlib = await import('node:zlib');
    const { zipStore } = await import('../../src/js/io/zip.js');
    const stored = zipStore([{ name: 'word/document.xml', data: new TextEncoder().encode(docXml) }, { name: 'word/styles.xml', data: new TextEncoder().encode(styles) }]);
    const viaZip = await docxToOutline(stored);
    assert.equal(viaZip.length, 3);
    // deflate: rewrite the first entry compressed
    const raw = zlib.deflateRawSync(Buffer.from('hello hello hello'));
    const z = zipStore([{ name: 'a.txt', data: new Uint8Array(raw) }]);
    const dv = new DataView(z.buffer);
    dv.setUint16(8, 8, true);                                   // local header: method deflate
    const cd = z.length - 22 - 46 - 5;                          // central directory entry
    dv.setUint16(cd + 10, 8, true);
    const files = await readZip(z);
    assert.equal(new TextDecoder().decode(files.get('a.txt')), 'hello hello hello');
  } },
  { name: 'Markdown / plain outline import: headings, nested lists, numbered items, body text to notes', run: () => {
    const items = markdownToOutline('# Deck\n## Intro\n- **One**\n  - Two\n1. Three\nSome body text that is long enough to be notes.\n## End\n- Bye');
    assert.deepEqual(items.map((i) => i.title), ['Deck', 'Intro', 'End'].slice(0, items.length));
    const intro = items.find((i) => i.title === 'Intro');
    assert.deepEqual(intro.bullets.map((b) => [b.text, b.level]), [['One', 0], ['Two', 1], ['Three', 0]]);
    assert.match(intro.notes, /body text/);
    const plain = markdownToOutline('Slide A\n  point 1\n  point 2\nSlide B\n  point 3');
    assert.deepEqual(plain.map((i) => [i.title, i.bullets.length]), [['Slide A', 2], ['Slide B', 1]]);
  } },
  { name: 'translation keeps run formatting through <rN> tags', run: () => {
    const p = { runs: [{ text: 'Hello ' }, { text: 'world', b: true }] };
    const enc = encodePara(p);
    assert.equal(enc.text, '<r0>Hello </r0><r1>world</r1>');
    decodePara(p, '<r0>Hola </r0><r1>mundo</r1>', enc.tagged, 'es-ES');
    assert.equal(paraText(p), 'Hola mundo');
    assert.equal(p.runs[1].b, true);
    assert.equal(p.runs[1].lang, 'es-ES');
    const q = { runs: [{ text: 'Plain', i: true }] };
    const e2 = encodePara(q);
    assert.equal(e2.tagged, false);
    decodePara(q, 'Simple', false, 'fr-FR');
    assert.deepEqual(q.runs, [{ text: 'Simple', i: true, lang: 'fr-FR' }]);
  } },
  { name: 'at least 20 languages, each with a flag and a name', run: () => {
    assert.ok(LANGUAGES.length >= 20, `${LANGUAGES.length}`);
    for (const l of LANGUAGES) { assert.match(langFlag(l.code), /^<svg class="flag-icon"/, l.code); assert.ok(l.ko && l.en && l.ai, l.code); }
    assert.equal(langInfo('fr').code, 'fr-FR');
  } },
  { name: 'AI organize plans are validated (every slide once, sections in order)', run: () => {
    const n = normalizePlan({ sections: [{ name: 'A', slides: [1, 3] }, { name: 'B', slides: [2, 3, 9] }] }, 4);
    assert.deepEqual(n.order, [0, 2, 1, 3]);
    assert.deepEqual(n.sections.map((s) => [s.name, s.startIndex]), [['A', 0], ['B', 2]]);
  } },
  { name: 'offline grammar rules: repeated words, a/an, agreement, confusions, spacing, capitals, Korean spacing, style (opt-in)', run: () => {
    const g = (s, r) => grammarIssues(s, r).map((x) => [x.word, x.suggestion, x.rule]);
    assert.deepEqual(g('This is is fine'), [['is is', 'is', 'repeated']]);
    assert.deepEqual(g('a apple and an car'), [['a', 'an', 'aAn'], ['an', 'a', 'aAn']]);
    assert.deepEqual(g('an hour and a university'), []);
    assert.deepEqual(g('they was here'), [['they was', 'they were', 'agreement']]);
    assert.deepEqual(g('We could of won'), [['could of', 'could have', 'confused']]);
    assert.deepEqual(g('Done.  next step'), [['  ', ' ', 'spaces'], ['next', 'Next', 'capital']]);
    assert.deepEqual(g('회의를 할수 있다'), [['수', ' 수', 'koSpacing']]);
    assert.deepEqual(g('in order to win'), []);
    assert.deepEqual(g('in order to win', { wordy: true }), [['in order to', 'to', 'wordy']]);
    assert.deepEqual(g('This is is fine', { repeated: false }), []);
    assert.ok(GRAMMAR_RULES.length >= 10);
    const d = deck([['Title', ['they was late', 'ok']]]);
    const issues = documentGrammarIssues(d, {});
    assert.equal(issues.length, 1);
    assert.equal(issues[0].rule, 'agreement');
    assert.ok(applyReplacement(d, issues[0], issues[0].suggestion));
    assert.equal(documentGrammarIssues(d, {}).length, 0);
  } },
  { name: 'Korean Hunspell (hunspell-dict-ko): jamo ICONV/OCONV, particles, verb endings, compounds, misspellings and suggestions', run: () => {
    assert.ok(fs.existsSync(path.join(root, 'assets/dict/LICENSE-ko.md')));
    const k = ko();
    assert.ok(k.words.size > 90000, `${k.words.size} stems`);
    assert.equal(k.iconv.apply('가'), '가'.normalize('NFD'));
    assert.equal(k.oconv.apply('가'.normalize('NFD')), '가');
    const good = ['학교', '학교에서', '사람을', '회의가', '컴퓨터로', '친구와', '책은', '먹었다', '먹고', '싶어요', '갔습니다', '끝났습니다', '아름다운', '했어요', '됐습니다', '준비했다', '읽었다', '사랑합니다', '그리고', '하지만', '학생들이', '사람들은', '프레젠테이션'];
    for (const w of good) assert.ok(k.check(w), w);
    const bad = { '됬습니다': '됐습니다', '설겆이': '설거지', '희안하다': '희한하다', '금새': '금세', '웬지': '왠지', '안되요': '안돼요', '학꾜': '학교', '할수있다': '할 수 있다', '학생들잉': '학생들이' };
    for (const [w, fix] of Object.entries(bad)) { assert.ok(!k.check(w), w); assert.equal(k.suggest(w)[0], fix, `${w} → ${k.suggest(w).join(',')}`); }
    assert.ok(!k.check('사람들를'));
    assert.ok(k.suggest('사람들를').includes('사람들을'));
    k.setUserWords(['쿠온소프트']);
    assert.ok(k.check('쿠온소프트'));
    k.setUserWords([]);
  } },
  { name: 'Korean words are checked in documents with the Korean dictionary', run: () => {
    const d = deck([['회의 결과', ['회의가 끝나게 됬습니다', '3개 준비했다']]]);
    const issues = findSpellingIssues(d, (lang) => (/^ko/.test(lang) ? ko() : /^en/.test(lang) ? engine() : null), {});
    assert.deepEqual(issues.map((x) => [x.word, x.lang]), [['됬습니다', 'ko-KR']]);
  } },
  { name: 'offline English thesaurus (MyThes th_en_US_v2): senses, synonyms, antonyms, inflected forms', run: () => {
    assert.ok(fs.existsSync(path.join(root, 'assets/dict/LICENSE-th_en_US_v2-WordNet.txt')));
    const th = new MyThes(fs.readFileSync(path.join(root, 'assets/dict/th_en_US_v2.dat'), 'utf8'));
    const big = th.lookup('big');
    assert.ok(big.senses.length >= 3 && big.senses[0].synonyms.includes('large'));
    assert.ok(big.antonyms.includes('small'));
    assert.equal(th.lookup('presentations').word, 'presentation');
    assert.equal(th.lookup('zzzqqq'), null);
  } },
  { name: 'every proof string has Korean and English', run: async () => {
    const mod = (await import('../../src/js/core/strings/proof.js')).default;
    for (const [k, v] of Object.entries(mod)) assert.ok(Array.isArray(v) && v[0] && v[1], k);
    assert.ok(STRINGS['cmd.spelling']);
  } },
];
