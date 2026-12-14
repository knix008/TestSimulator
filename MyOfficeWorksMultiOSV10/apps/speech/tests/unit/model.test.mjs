// Document model, history, text markers, outline parsing, store changes.
import assert from 'node:assert/strict';
import { newDoc, makeSlide, makeElement, LAYOUTS, SLIDE_SIZES, normalizeDoc, cloneSlide, findElement, resizeDoc, applyDeckTheme, docStats, resolveColor, plainText } from '../../src/js/core/model.js';
import { History } from '../../src/js/core/history.js';
import { markers, numberLabel, setRunProps, commonRunProp } from '../../src/js/render/text.js';
import { DECK_THEMES } from '../../src/js/core/deckThemes.js';
import { Store } from '../../src/js/core/store.js';
import { parseOutline } from '../../src/js/editor/ops.js';
import { STRINGS } from '../../src/js/core/strings.js';

export const tests = [
  { name: 'a new document has one title slide with title and subtitle placeholders', run: () => {
    const d = newDoc();
    assert.equal(d.slides.length, 1);
    assert.deepEqual(d.slides[0].elements.map((e) => e.placeholder).sort(), ['subtitle', 'title']);
    assert.equal(d.format, 'myspeech');
  } },
  { name: 'every layout builds placeholders inside the slide for every size', run: () => {
    for (const preset of Object.keys(SLIDE_SIZES)) {
      const d = newDoc({ preset });
      for (const l of LAYOUTS) {
        const s = makeSlide(d, l.id);
        for (const e of s.elements) assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= d.size.w + 1 && e.y + e.h <= d.size.h + 1, `${preset}/${l.id}/${e.placeholder}`);
      }
    }
  } },
  { name: 'poster, card and letter sizes exist in both orientations', run: () => {
    for (const k of ['poster-portrait', 'poster-landscape', 'card-portrait', 'card-landscape', 'a4-portrait', 'a4']) assert.ok(SLIDE_SIZES[k], k);
    assert.ok(SLIDE_SIZES['poster-portrait'].h > SLIDE_SIZES['poster-portrait'].w);
    assert.ok(SLIDE_SIZES['poster-landscape'].w > SLIDE_SIZES['poster-landscape'].h);
  } },
  { name: 'every element type can be made and normalised', run: () => {
    const d = newDoc();
    for (const type of ['shape', 'text', 'line', 'image', 'table', 'chart', 'media', 'freeform', 'icon', 'group']) d.slides[0].elements.push(makeElement(type));
    const n = normalizeDoc(JSON.parse(JSON.stringify(d)));
    assert.equal(n.slides[0].elements.length, 12);
  } },
  { name: 'a duplicated slide keeps match ids for Transform and remaps animation targets', run: () => {
    const d = newDoc();
    const s = d.slides[0];
    s.animations.push({ id: 'a', target: s.elements[0].id, kind: 'entrance', effect: 'fade', start: 'click' });
    const c = cloneSlide(s);
    assert.notEqual(c.elements[0].id, s.elements[0].id);
    assert.equal(c.elements[0].match, s.elements[0].id);
    assert.equal(c.animations[0].target, c.elements[0].id);
  } },
  { name: 'resizing to a portrait poster keeps elements on the slide', run: () => {
    const d = newDoc();
    resizeDoc(d, 1080, 1528, 'poster-portrait', 'fit');
    for (const e of d.slides[0].elements) assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= 1081 && e.y + e.h <= 1529);
  } },
  { name: 'theme colours resolve and themes switch', run: () => {
    const d = newDoc();
    assert.equal(resolveColor('theme:accent1', d.theme), d.theme.colors.accent1);
    applyDeckTheme(d, DECK_THEMES.at(-1).id);
    assert.equal(d.theme.id, DECK_THEMES.at(-1).id);
  } },
  { name: 'history undoes and redoes changes and shares unchanged slides', run: () => {
    const d = newDoc();
    d.slides.push(makeSlide(d, 'blank'));
    const h = new History();
    h.reset(d);
    d.title = 'A';
    h.record(d, 'title');
    assert.equal(h.last.slides[0].json, h.undoStack[0].snap.slides[0].json);
    const back = h.undo();
    assert.equal(back.doc.title, '');
    const fwd = h.redo();
    assert.equal(fwd.doc.title, 'A');
  } },
  { name: 'numbering markers count per level and restart', run: () => {
    const p = (lv, b, text = 'x') => ({ level: lv, bullet: b, runs: [{ text }] });
    const num = { type: 'num', style: '1.' };
    assert.deepEqual(markers([p(0, num), p(0, num), p(1, { type: 'num', style: 'a.' }), p(0, num), p(0, null), p(0, num)]), ['1.', '2.', 'a.', '3.', null, '1.']);
    assert.equal(numberLabel('I.', 4), 'IV.');
    assert.equal(markers([p(0, { type: 'char', char: '•' }, '')])[0], null, 'empty paragraphs show no bullet');
  } },
  { name: 'run formatting applies to all runs and reports mixed values', run: () => {
    const tb = { paragraphs: [{ runs: [{ text: 'a', b: true }, { text: 'b' }] }] };
    assert.equal(commonRunProp(tb, 'b'), undefined);
    setRunProps(tb, { b: true, size: 30 });
    assert.equal(commonRunProp(tb, 'b'), true);
    assert.equal(commonRunProp(tb, 'size'), 30);
  } },
  { name: 'outline text becomes slides with nested bullets', run: () => {
    const items = parseOutline('# Intro\n- one\n  - sub\n# Next\nplain title\n- x');
    assert.equal(items.length, 3);
    assert.deepEqual(items[0].bullets.map((b) => b.level), [0, 1]);
    assert.equal(items[2].title, 'plain title');
  } },
  { name: 'store changes are undoable and mark the document dirty', run: () => {
    const s = new Store();
    s.load(newDoc());
    assert.equal(s.dirty, false);
    s.change('t', (d) => { d.title = 'X'; });
    assert.equal(s.dirty, true);
    s.undo();
    assert.equal(s.doc.title, '');
    assert.ok(findElement(s.slide, s.slide.elements[0].id));
  } },
  { name: 'a change that changes nothing keeps a saved document saved (no question on exit); a real one stamps the time', run: () => {
    const s = new Store();
    s.load(newDoc());
    s.change('t', (d) => { d.title = 'X'; });
    s.setDirty(false);   // saved
    const m0 = s.doc.modified;
    s.change('refit', (d) => { d.title = 'X'; });   // the same value again
    assert.equal(s.dirty, false);
    assert.equal(s.doc.modified, m0);
    s.change('noop', () => {});
    assert.equal(s.dirty, false);
    s.change('t2', (d) => { d.title = 'Y'; });
    assert.equal(s.dirty, true);
    s.setDirty(false);
    s.change('again', (d) => { d.title = 'Y'; });   // the stamp of the real change is part of the last state
    assert.equal(s.dirty, false);
    assert.equal(s.history.undoStack.length, 2);
  } },
  { name: 'document statistics count slides, words and elements', run: () => {
    const d = newDoc();
    d.slides[0].elements[0].text.paragraphs[0].runs[0].text = 'hello big world';
    const st = docStats(d);
    assert.equal(st.slides, 1);
    assert.equal(st.words, 3);
    assert.equal(plainText(d.slides[0].elements[0].text), 'hello big world');
  } },
  { name: 'the string table is large and complete', run: () => {
    assert.ok(Object.keys(STRINGS).length > 500);
  } },
];
