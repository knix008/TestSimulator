// Package textmore: outline edits (Enter / Tab / Shift+Tab / move / merge / paste), rich notes
// model and migration, fields and date formats, UnicodeMath ⇄ LaTeX, AutoCorrect rules, sections,
// named styles, diagram graphic node edits and layout options, symbol search and codes.
import assert from 'node:assert/strict';
import { newDoc, normalizeDoc, makeSlide, plainText } from '../../src/js/core/model.js';
import * as O from '../../src/js/textmore/outlineModel.js';
import { notesBodyOf, setNotesBody, setNotesText, normalizeNotes, notesRich, makeNotesBody } from '../../src/js/textmore/notesModel.js';
import { notesHtml } from '../../src/js/textmore/notesRender.js';
import { formatDate, fieldText, applyFields, refreshDocFields, DATE_FORMATS } from '../../src/js/textmore/fields.js';
import { unicodeMathToLatex, latexToUnicodeMath } from '../../src/js/textmore/unicodeMath.js';
import { correctTyped, listPrefix, smartQuote, splitParagraphs, AC_BUILTIN } from '../../src/js/textmore/autocorrect.js';
import * as S from '../../src/js/textmore/tmModel.js';
import * as SA from '../../src/js/textmore/diagramOps.js';
import { buildDiagram } from '../../src/js/extras/diagram.js';
import { charName, searchChars, parseCharCode, BLOCKS } from '../../src/js/textmore/symbolData.js';
import { STRINGS } from '../../src/js/core/strings.js';
import fs from 'node:fs';

/** A deck: 3 slides with a title and bullets. */
function deck() {
  const d = newDoc({ title: 'T' });
  d.slides = [];
  for (const [title, bullets] of [['One', ['a', 'b']], ['Two', ['c', 'd', 'e']], ['Three', ['f']]]) {
    const s = makeSlide(d, 'title-content');
    O.setTitleRuns(d, s, [{ text: title, b: true }]);
    const body = O.bodyElements(s).find((e) => e.placeholder !== 'title');
    body.text.paragraphs = bullets.map((t, i) => ({ ...body.text.paragraphs[0], level: i === 2 ? 1 : 0, runs: [{ ...body.text.paragraphs[0].runs[0], text: t, ...(t === 'c' ? { i: true, color: '#ff0000' } : {}) }] }));
    d.slides.push(s);
  }
  return normalizeDoc(d);
}
const titles = (d) => d.slides.map((s) => plainText(O.titleOf(s).text));
const bodyText = (s) => O.bodyElements(s).filter((e) => e !== O.titleOf(s)).flatMap((e) => e.text.paragraphs.map((p) => `${'  '.repeat(p.level || 0)}${p.runs.map((r) => r.text).join('')}`)).filter((x) => x.trim());
const key = (d, si, pi) => { const s = d.slides[si]; const b = O.bodyElements(s).find((e) => e !== O.titleOf(s)); return `p:${s.id}:${b.id}:${pi}`; };

export const tests = [
  { name: '[F:TXM-047] outline rows: every slide title then every paragraph of its text placeholders', run() {
    const d = deck();
    const rows = O.outlineRows(d);
    assert.equal(rows.filter((r) => r.kind === 'title').length, 3);
    assert.equal(rows.filter((r) => r.kind === 'body').length, 6);
    assert.equal(rows[0].key, `t:${d.slides[0].id}`);
    assert.equal(rows[1].para.runs[0].text, 'a');
  } },
  { name: '[F:TXM-047] Enter in a title makes a new slide (the text after the caret goes along); in a bullet a new paragraph', run() {
    const d = deck();
    const r = O.splitRow(d, `t:${d.slides[0].id}`, [{ text: 'On' }], [{ text: 'e!' }]);
    assert.equal(d.slides.length, 4);
    assert.deepEqual(titles(d).slice(0, 2), ['On', 'e!']);
    assert.equal(r.key, `t:${d.slides[1].id}`);
    const k = key(d, 2, 0);
    const r2 = O.splitRow(d, k, [{ text: 'c', i: true }], [{ text: 'x', b: true }]);
    assert.deepEqual(bodyText(d.slides[2]), ['c', 'x', 'd', '  e']);
    const p1 = O.bodyElements(d.slides[2]).find((e) => e !== O.titleOf(d.slides[2])).text.paragraphs[1];
    assert.equal(p1.runs[0].b, true, 'formatting of the runs is kept');
    assert.ok(r2.key.endsWith(':1'));
  } },
  { name: '[F:TXM-002] Tab on a title merges the slide into the one before (bullets one level deeper)', run() {
    const d = deck();
    const r = O.demote(d, `t:${d.slides[1].id}`);
    assert.equal(d.slides.length, 2);
    assert.deepEqual(bodyText(d.slides[0]), ['a', 'b', 'Two', '  c', '  d', '    e']);
    const merged = O.bodyElements(d.slides[0]).find((e) => e !== O.titleOf(d.slides[0])).text.paragraphs;
    assert.equal(merged.find((p) => p.runs[0].text === 'c').runs[0].color, '#ff0000', 'run formatting kept');
    assert.ok(r.key.startsWith(`p:${d.slides[0].id}`));
  } },
  { name: '[F:TXM-001] Shift+Tab on a top bullet splits the slide: it becomes the next slide title', run() {
    const d = deck();
    O.promote(d, key(d, 1, 1));   // "d"
    assert.equal(d.slides.length, 4);
    assert.deepEqual(titles(d), ['One', 'Two', 'd', 'Three']);
    assert.deepEqual(bodyText(d.slides[1]), ['c']);
    assert.deepEqual(bodyText(d.slides[2]), ['  e']);
    // a deeper bullet goes one level up
    const d2 = deck();
    O.promote(d2, key(d2, 1, 2));
    assert.deepEqual(bodyText(d2.slides[1]), ['c', 'd', 'e']);
  } },
  { name: '[F:TXM-003][F:TXM-004] Alt+Shift+Up/Down move paragraphs (across slides) and slides', run() {
    const d = deck();
    O.moveRow(d, key(d, 1, 0), -1);   // "c" up: to the end of slide 1
    assert.deepEqual(bodyText(d.slides[0]), ['a', 'b', 'c']);
    assert.deepEqual(bodyText(d.slides[1]), ['d', '  e']);
    O.moveRow(d, key(d, 0, 0), 1);
    assert.deepEqual(bodyText(d.slides[0]), ['b', 'a', 'c']);
    O.moveRow(d, `t:${d.slides[2].id}`, -1);
    assert.deepEqual(titles(d), ['One', 'Three', 'Two']);
  } },
  { name: '[F:TXM-047] Backspace at the start joins rows; an empty slide is deleted', run() {
    const d = deck();
    O.mergeWithPrevious(d, key(d, 0, 1));
    assert.deepEqual(bodyText(d.slides[0]), ['ab']);
    const s = makeSlide(d, 'title-content');
    d.slides.push(s);
    O.mergeWithPrevious(d, `t:${s.id}`);
    assert.equal(d.slides.length, 3);
  } },
  { name: '[F:TXM-047] paste of an outline: indented lines → bullets, unindented / # lines → new slides', run() {
    const items = O.parseOutlineText('Intro\n  first\n    deeper\n# Next\n- bullet');
    assert.deepEqual(items.map((x) => x.level), [-1, 1, 2, -1, 0]);
    const d = deck();
    O.insertOutline(d, `t:${d.slides[0].id}`, [{ level: -1, text: 'Alpha' }, { level: 0, text: 'x' }, { level: -1, text: 'Beta' }, { level: 1, text: 'y' }]);
    assert.ok(titles(d).includes('Beta'));
    const d2 = deck();
    O.insertOutline(d2, key(d2, 0, 0), [{ level: 0, text: 'p' }, { level: 1, text: 'q' }]);
    assert.deepEqual(bodyText(d2.slides[0]), ['a', 'p', '  q', 'b']);
  } },
  { name: '[F:TXM-047] drag a paragraph / a slide', run() {
    const d = deck();
    O.moveParagraphTo(d, key(d, 0, 0), key(d, 2, 0), true);
    assert.deepEqual(bodyText(d.slides[2]), ['f', 'a']);
    O.moveSlideBefore(d, d.slides[2].id, d.slides[0].id);
    assert.deepEqual(titles(d), ['Three', 'One', 'Two']);
  } },
  { name: '[F:TXM-048] notes: old string notes migrate to a body; the plain-text mirror follows; other modules writing notes still work', run() {
    const d = normalizeDoc({ slides: [{ id: 's1', elements: [], notes: 'line 1\nline 2' }] });
    const s = d.slides[0];
    assert.equal(s.notesBody.paragraphs.length, 2);
    setNotesBody(s, { ...s.notesBody, paragraphs: [{ ...s.notesBody.paragraphs[0], runs: [{ text: 'line ', b: true }, { text: '1' }] }, s.notesBody.paragraphs[1]] });
    assert.equal(s.notes, 'line 1\nline 2');
    assert.ok(notesRich(s));
    s.notes = 'line 1\nline 2\nadded by AI';   // a module that only knows the string
    const b = notesBodyOf(s);
    assert.equal(b.paragraphs.length, 3);
    assert.equal(b.paragraphs[0].runs[0].b, true, 'unchanged paragraphs keep their formatting');
    setNotesText(s, 'fresh');
    assert.equal(plainText(notesBodyOf(s)), 'fresh');
    const n2 = normalizeNotes({ notes: { paragraphs: [{ runs: [{ text: 'tb' }] }] } });
    assert.equal(n2.notes, 'tb');
  } },
  { name: '[F:TXM-049] notes HTML: bold, colour, list markers, links (presenter, print, export)', run() {
    const body = makeNotesBody('');
    body.paragraphs = [{ align: 'left', level: 0, bullet: { type: 'num', style: '1.', start: 1 }, runs: [{ text: 'Hi', b: true, color: '#ff0000', size: 24 }, { text: ' web', link: 'https://x.y/' }] }];
    const html = notesHtml(body, {});
    assert.match(html, /font-weight:700/);
    assert.match(html, /color:#ff0000/);
    assert.match(html, /font-size:2\.000em/);
    assert.match(html, /list-style-type:'1\. '/);
    assert.match(html, /href="https:\/\/x\.y\/"/);
  } },
  { name: '[F:TXM-051] date formats (13 OOXML formats) in English and Korean; fields show the current value', run() {
    const dt = new Date(2026, 11, 2, 14, 5, 9);
    assert.equal(DATE_FORMATS.length, 13);
    assert.equal(formatDate('datetime1', dt, 'en-US'), '12/2/2026');
    assert.equal(formatDate('datetime4', dt, 'en-US'), 'December 2, 2026');
    assert.equal(formatDate('datetime12', dt, 'en-US'), '2:05 PM');
    assert.equal(formatDate('datetime1', dt, 'ko-KR'), '2026-12-02');
    assert.equal(formatDate('datetime3', dt, 'ko-KR'), '2026년 12월 2일');
    assert.equal(formatDate('datetime1', dt, 'en-GB'), '02/12/2026');
    assert.equal(fieldText({ kind: 'slidenum' }, { slideNo: 7 }), '7');
    assert.equal(fieldText({ kind: 'slidecount' }, { slideCount: 12 }), '12');
    const tb = { paragraphs: [{ runs: [{ text: 'p ' }, { text: '1', field: { kind: 'slidenum' } }, { text: '/' }, { text: '1', field: { kind: 'slidecount' } }] }] };
    assert.equal(plainText(applyFields(tb, { slideNo: 3, slideCount: 9 })), 'p 3/9');
    const d = deck();
    O.bodyElements(d.slides[2])[0].text.paragraphs[0].runs.push({ text: '?', field: { kind: 'slidenum' } });
    refreshDocFields(d);
    assert.ok(plainText(O.bodyElements(d.slides[2])[0].text).endsWith('3'));
  } },
  { name: '[F:TXM-054] UnicodeMath → LaTeX: fractions, scripts, roots, n-ary, matrices, functions, control words', run() {
    const u = unicodeMathToLatex;
    assert.equal(u('(a+b)/c'), '\\frac{a+b}{c}');
    assert.equal(u('x=(-b±√(b^2-4ac))/2a'), 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}');
    assert.equal(u('√(3&x)'), '\\sqrt[3]{x}');
    assert.equal(u('∑_(i=1)^n▒x_i'), '\\sum_{i=1}^{n}{x_{i}}');
    assert.equal(u('\\alpha+\\beta≤\\infty'), '\\alpha+\\beta\\le\\infty');
    assert.equal(u('(■(1&0@0&1))'), '\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}');
    assert.equal(u('sin⁡θ'), '\\sin\\theta');
    assert.equal(u('x̂'), '\\hat{x}');
  } },
  { name: '[F:TXM-054] LaTeX → UnicodeMath and back gives the same equation', run() {
    for (const tex of ['\\frac{a+b}{c}', '\\sqrt[3]{x}', 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}', 'A=\\pi r^{2}', '\\begin{pmatrix}1&0\\\\0&1\\end{pmatrix}', '\\hat{x}', '\\overline{AB}']) {
      const um = latexToUnicodeMath(tex);
      assert.equal(unicodeMathToLatex(um), tex, `${tex} → ${um}`);
    }
    assert.equal(latexToUnicodeMath('\\frac{a+b}{c}'), '(a+b)/c');
    assert.equal(latexToUnicodeMath('\\alpha\\le\\infty'), 'α≤∞');
  } },
  { name: '[F:TXM-055] AutoCorrect: smart quotes, dashes, (c), fractions, ordinals, lists, URLs, sentence case, list entries', run() {
    assert.deepEqual(correctTyped('He said "', '"'), { kind: 'replace', del: 1, ins: '“' });
    assert.deepEqual(correctTyped('He said "hi"', '"'), { kind: 'replace', del: 1, ins: '”' });
    assert.equal(smartQuote('n', "'"), '’');
    assert.equal(correctTyped('word--word ', ' ').ins, 'word—word ');
    assert.equal(correctTyped('(c)', ')').ins, '©');
    assert.equal(correctTyped('1/2 ', ' ').ins, '½ ');
    assert.deepEqual(correctTyped('it is 21st ', ' '), { kind: 'super', from: 8, to: 10 });
    assert.deepEqual(correctTyped('- ', ' ').bullet, { type: 'char', char: '–' });
    assert.deepEqual(listPrefix('3. '), { type: 'num', style: '1.', start: 3 });
    assert.equal(correctTyped('see www.example.com ', ' ').url, 'http://www.example.com');
    assert.equal(correctTyped('done. next ', ' ').ins, 'Next ');
    assert.equal(correctTyped('e.g. next ', ' '), null);
    assert.equal(correctTyped('teh ', ' ').ins, 'The ');
    assert.equal(correctTyped('그건 몇일 ', ' ').ins, '며칠 ');
    assert.equal(correctTyped('x', 'x', { enabled: false }), null);
    assert.ok(AC_BUILTIN.some(([a]) => /[가-힣]/.test(a)) && AC_BUILTIN.some(([a]) => /^[a-z]+$/.test(a)), 'Korean and English entries');
    assert.equal(correctTyped('xyz ', ' ', { list: [['xyz', 'Zyx']] }).ins, 'Zyx ', 'the user list');
  } },
  { name: '[F:TXM-056] AutoFit: Split Text Between Two Slides halves the paragraphs by length', run() {
    const p = (t) => ({ runs: [{ text: t }] });
    const [a, b] = splitParagraphs([p('aaaa'), p('bbbb'), p('cccc'), p('dddd')]);
    assert.equal(a.length, 2); assert.equal(b.length, 2);
  } },
  { name: '[F:TXM-014][F:TXM-015][F:TXM-016][F:TXM-017][F:TXM-057] sections: remove with slides, remove all, move up / down with their slides, drag before', run() {
    const d = deck();
    d.slides.push(makeSlide(d, 'title-content'));
    const ids = d.slides.map((s) => s.id);
    d.sections = [{ id: 'A', name: 'A', start: ids[0] }, { id: 'B', name: 'B', start: ids[2] }];
    assert.deepEqual(S.sectionRange(d, 'B'), [2, 4]);
    assert.ok(S.moveSection(d, 'B', -1));
    assert.deepEqual(d.slides.map((s) => s.id), [ids[2], ids[3], ids[0], ids[1]]);
    assert.equal(S.orderedSections(d)[0].id, 'B');
    S.moveSectionBefore(d, 'A', 'B');
    assert.deepEqual(d.slides.map((s) => s.id), ids);
    S.removeSectionAndSlides(d, 'B');
    assert.equal(d.slides.length, 2);
    S.removeAllSections(d);
    assert.equal(d.sections.length, 0);
    // a block before the first section that moves down gets a "Default Section"
    const d2 = deck();
    d2.sections = [{ id: 'X', name: 'X', start: d2.slides[1].id }];
    S.moveSection(d2, 'X', -1, 'Default');
    assert.equal(d2.sections.length, 2);
    assert.equal(S.sectionColor(d2, d2.sections[0]).startsWith('#'), true);
  } },
  { name: '[F:TXM-028][F:TXM-029][F:TXM-030][F:TXM-031] named styles: defaults, apply, create from selection, update everywhere, delete keeps formatting', run() {
    const d = deck();
    assert.ok(d.namedStyles.paragraph.length >= 5 && d.namedStyles.character.length >= 3 && d.namedStyles.list.length >= 4);
    const p = O.bodyElements(d.slides[0])[0].text.paragraphs[0];
    S.applyParagraphStyle(p, S.findStyle(d, 'paragraph', 'ps-heading'));
    assert.equal(p.pStyle, 'ps-heading'); assert.equal(p.runs[0].b, true);
    const st = S.styleFromParagraph({ align: 'center', runs: [{ text: 'x', size: 40, color: '#123456' }] }, 'Big');
    d.namedStyles.paragraph.push(st);
    S.applyParagraphStyle(p, st);
    st.run.color = '#654321';
    assert.equal(S.reapplyStyle(d, 'paragraph', st), 1);
    assert.equal(p.runs[0].color, '#654321');
    const r = p.runs[0];
    S.applyCharacterStyle(r, S.findStyle(d, 'character', 'cs-code'));
    assert.equal(r.font, 'Consolas'); assert.equal(r.cStyle, 'cs-code');
    p.level = 1;
    S.applyListStyle(p, S.findStyle(d, 'list', 'ls-harvard'));
    assert.deepEqual(p.bullet, { type: 'num', style: 'A.', start: 1 });
    const ls = S.listStyleFromParagraphs([{ level: 0, bullet: { type: 'char', char: '★' } }], 'Stars');
    assert.equal(ls.levels.length, 9);
    S.deleteStyle(d, 'paragraph', st.id);
    assert.equal(p.pStyle, undefined); assert.equal(p.runs[0].color, '#654321');
  } },
  { name: '[F:TXM-032][F:TXM-033][F:TXM-034][F:TXM-035][F:TXM-036] Diagram Graphic Add Shape after / before / above / below / assistant', run() {
    const n = [{ text: 'A', level: 0 }, { text: 'B', level: 1 }, { text: 'C', level: 0 }];
    assert.deepEqual(SA.addNode(n, 0, 'after').nodes.map((x) => `${x.level}${x.text}`), ['0A', '1B', '0', '0C']);
    assert.deepEqual(SA.addNode(n, 2, 'before').nodes.map((x) => `${x.level}${x.text}`), ['0A', '1B', '0', '0C']);
    assert.deepEqual(SA.addNode(n, 0, 'above').nodes.map((x) => `${x.level}${x.text}`), ['0', '1A', '2B', '0C']);
    assert.deepEqual(SA.addNode(n, 0, 'below').nodes.map((x) => `${x.level}${x.text}`), ['0A', '1B', '1', '0C']);
    const a = SA.addNode(n, 0, 'assistant');
    assert.equal(a.nodes[1].assistant, true); assert.equal(a.index, 1);
  } },
  { name: '[F:TXM-037][F:TXM-038][F:TXM-039][F:TXM-040][F:TXM-041] Diagram Graphic Promote / Demote / Move Up / Move Down / Delete keep the subtree', run() {
    const n = [{ text: 'A', level: 0 }, { text: 'B', level: 1 }, { text: 'C', level: 0 }, { text: 'D', level: 1 }];
    assert.deepEqual(SA.demoteNode(n, 2).nodes.map((x) => x.level), [0, 1, 1, 2]);
    assert.deepEqual(SA.promoteNode(n, 1).nodes.map((x) => x.level), [0, 0, 0, 1]);
    const up = SA.moveNode(n, 2, -1);
    assert.deepEqual(up.nodes.map((x) => x.text), ['C', 'D', 'A', 'B']); assert.equal(up.index, 0);
    const dn = SA.moveNode(n, 0, 1);
    assert.deepEqual(dn.nodes.map((x) => x.text), ['C', 'D', 'A', 'B']); assert.equal(dn.index, 2);
    assert.deepEqual(SA.deleteNode(n, 0).nodes.map((x) => `${x.level}${x.text}`), ['0B', '0C', '1D']);
  } },
  { name: '[F:TXM-042][F:TXM-044][F:TXM-045][F:TXM-046][F:TXM-058] Diagram Graphic relayout keeps colours, style, right-to-left; reset clears them; layouts switch', run() {
    const g = buildDiagram('basicProcess', [{ text: 'A', level: 0 }, { text: 'B', level: 0 }, { text: 'C', level: 0 }], { x: 100, y: 100, w: 800, h: 300 });
    const xs = g.children.filter((c) => c.saItem != null).sort((a, b) => a.saItem - b.saItem).map((c) => c.x);
    const ng = SA.relayout(g, SA.nodesOf(g), { colors: 'accent2', style: 'intense', rtl: true });
    const items = ng.children.filter((c) => c.saItem != null).sort((a, b) => a.saItem - b.saItem);
    assert.ok(items.every((c) => c.fill.color === 'theme:accent2'));
    assert.ok(items.every((c) => c.shadow?.blur === 12));
    assert.ok(items[0].x > items[2].x && xs[0] < xs[2], 'right to left mirrors the order');
    assert.equal(ng.id, g.id);
    const again = SA.relayout(ng, SA.nodesOf(ng), {});
    assert.equal(again.diagram.colors, 'accent2', 'kept on the next layout');
    const reset = SA.relayout(ng, SA.nodesOf(ng), { reset: true });
    assert.equal(reset.diagram.colors, null); assert.equal(reset.diagram.rtl, false);
    for (const lay of SA.SA_LAYOUTS) assert.equal(SA.relayout(g, SA.nodesOf(g), { variant: lay.id }).diagram.variant, lay.id);
    assert.equal(SA.nodeIndexOfShape(g, g.children.find((c) => c.saItem === 1)), 1);
  } },
  { name: '[F:TXM-053] symbols: names (table + Hangul / CJK), search by name / code, character codes, blocks', run() {
    const names = JSON.parse(fs.readFileSync(new URL('../../src/js/textmore/unicodeNames.json', import.meta.url), 'utf8'));
    assert.equal(charName(0xA9, names), 'COPYRIGHT SIGN');
    assert.equal(charName(0xAC00, names), 'HANGUL SYLLABLE GA');
    assert.equal(charName(0xD55C, names), 'HANGUL SYLLABLE HAN');
    assert.equal(charName(0x4E00, names), 'CJK UNIFIED IDEOGRAPH-4E00');
    assert.ok(searchChars('copyright', names).includes(0xA9));
    assert.ok(searchChars('rightwards arrow', names).includes(0x2192));
    assert.equal(searchChars('U+2192', names)[0], 0x2192);
    assert.equal(parseCharCode('00A9'), 0xA9);
    assert.equal(parseCharCode('169', 'ascii'), 169);
    assert.equal(parseCharCode('zz'), null);
    assert.ok(BLOCKS.length >= 50);
  } },
  { name: 'textmore strings exist in both languages', run() {
    for (const k of ['cmd.olPromote', 'cmd.pasteSpecial', 'cmd.reuseSlides', 'dt.title', 'sym.search', 'ac.title', 'sty.menu', 'cmd.saTextPane', 'af.split']) {
      assert.ok(STRINGS[k]?.[0] && STRINGS[k]?.[1], k);
    }
  } },
];
