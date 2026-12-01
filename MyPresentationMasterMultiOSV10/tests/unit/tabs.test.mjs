// Several open documents (core/sessions.js): each tab keeps its own document, media, undo
// history, selection, slide, view, path, DB binding and dirty flag; the store always shows
// the active one.
import assert from 'node:assert/strict';
import { store, Store, SHARED_KEYS } from '../../src/js/core/store.js';
import { sessions } from '../../src/js/core/sessions.js';
import { newDoc, makeSlide } from '../../src/js/core/model.js';

function reset() {
  while (sessions.list.length) sessions.close(sessions.list[0]);
  assert.equal(store.doc, null);
}
/** A document in a new tab (like files.js does). */
function open(title, { path = null, origin = 'file', slides = 1 } = {}) {
  sessions.forOpen();
  const d = newDoc();
  d.title = title;
  for (let i = 1; i < slides; i++) d.slides.push(makeSlide(d, 'blank'));
  store.load(d, { path });
  sessions.active.origin = origin;
  return sessions.active;
}
const addSlide = () => store.change('add', (d) => { d.slides.push(makeSlide(d, 'blank')); });

export const tests = [
  { name: 'the first opened document becomes a tab; the store shows it', run: () => {
    reset();
    const a = open('A');
    assert.equal(sessions.count, 1);
    assert.equal(sessions.active, a);
    assert.equal(store.doc.title, 'A');
    assert.equal(a.doc, store.doc);
  } },
  { name: 'a second document opens in a new tab and both keep their own document', run: () => {
    reset();
    const a = open('A');
    const b = open('B');
    assert.equal(sessions.count, 2);
    assert.notEqual(a, b);
    assert.equal(store.doc.title, 'B');
    assert.equal(a.doc.title, 'A');
    sessions.activate(a);
    assert.equal(store.doc.title, 'A');
    assert.equal(b.doc.title, 'B');
    assert.equal(sessions.indexOf(b), 1);
  } },
  { name: 'undo history, dirty flag, selection and current slide are per tab', run: () => {
    reset();
    const a = open('A', { slides: 3 });
    store.goto(store.doc.slides[2].id);
    const aSlide = store.slideId;
    const b = open('B');
    addSlide(); addSlide();
    assert.equal(store.doc.slides.length, 3);
    assert.ok(store.history.canUndo());
    assert.equal(store.dirty, true);
    sessions.activate(a);
    assert.equal(store.dirty, false, 'A was not changed');
    assert.equal(store.history.canUndo(), false, 'A has no undo steps of B');
    assert.equal(store.slideId, aSlide, 'A keeps its current slide');
    store.undo();                               // nothing to undo in A
    assert.equal(store.doc.slides.length, 3);
    sessions.activate(b);
    store.undo();
    assert.equal(store.doc.slides.length, 2, 'undo works on B only');
    sessions.activate(a);
    assert.equal(store.doc.slides.length, 3, 'A untouched by B\'s undo');
  } },
  { name: 'switching tabs tells every view (doc, slide, selection, dirty, session events)', run: () => {
    reset();
    const a = open('A');
    open('B');
    const seen = [];
    const offs = ['doc', 'slide', 'selection', 'slideSelection', 'dirty', 'session'].map((ev) => store.on(ev, () => seen.push(ev)));
    sessions.activate(a);
    offs.forEach((f) => f());
    for (const ev of ['doc', 'slide', 'selection', 'dirty', 'session']) assert.ok(seen.includes(ev), ev);
  } },
  { name: 'opening replaces an untouched blank document, never a changed or saved one', run: () => {
    reset();
    const blank = open('', { origin: 'blank' });
    assert.ok(sessions.isUntouched(blank));
    const f = open('File', { path: 'C:/x/File.myspeech' });
    assert.equal(f, blank, 'the untouched blank tab was reused');
    assert.equal(sessions.count, 1);
    const b2 = open('', { origin: 'blank' });
    assert.notEqual(b2, f);
    addSlide();
    assert.equal(sessions.isUntouched(b2), false, 'changed');
    const g = open('G');
    assert.notEqual(g, b2);
    assert.equal(sessions.count, 3);
  } },
  { name: 'an open file is found again by its path (case and slashes ignored)', run: () => {
    reset();
    const a = open('A', { path: 'C:\\Docs\\Talk.myspeech' });
    open('B');
    assert.equal(sessions.findByPath('c:/docs/talk.MYSPEECH'), a);
    assert.equal(sessions.findByPath('C:/Docs/Other.myspeech'), null);
  } },
  { name: 'closing the active tab shows its right neighbour, then the left one; the last one empties the store', run: () => {
    reset();
    const a = open('A'), b = open('B'), c = open('C');
    sessions.activate(b);
    sessions.close(b);
    assert.equal(sessions.active, c);
    assert.equal(store.doc.title, 'C');
    sessions.close(c);
    assert.equal(sessions.active, a);
    assert.equal(store.doc.title, 'A');
    sessions.close(a);
    assert.equal(sessions.active, null);
    assert.equal(store.doc, null);
    assert.equal(sessions.count, 0);
  } },
  { name: 'closing an inactive tab keeps the active one', run: () => {
    reset();
    const a = open('A'), b = open('B');
    sessions.close(a);
    assert.equal(sessions.active, b);
    assert.equal(store.doc.title, 'B');
    assert.deepEqual(sessions.list, [b]);
  } },
  { name: 'tabs reorder and Ctrl+Tab cycles (wrapping)', run: () => {
    reset();
    const a = open('A'), b = open('B'), c = open('C');
    sessions.move(c, 0);
    assert.deepEqual(sessions.list.map((s) => s.doc.title), ['C', 'A', 'B']);
    sessions.activate(b);
    sessions.cycle(1);
    assert.equal(sessions.active, c, 'wraps to the first');
    sessions.cycle(-1);
    assert.equal(sessions.active, b, 'wraps to the last');
    void a;
  } },
  { name: 'fields of other modules on the store (e.g. pptxSource) belong to each document', run: () => {
    reset();
    const a = open('A');
    store.pptxSource = 'C:/x/deck.pptx';
    store.view = 'sorter';
    store.dbRef = { id: 'd1', revision: 3 };
    const b = open('B');
    assert.equal(store.pptxSource, undefined, 'B starts without it');
    assert.equal(store.view, 'normal');
    assert.equal(store.dbRef, null);
    assert.equal(sessions.findByDb('d1'), a);
    assert.equal(sessions.findByPath('c:/x/deck.pptx'), a, 'found by its PPTX source too');
    sessions.activate(a);
    assert.equal(store.pptxSource, 'C:/x/deck.pptx');
    assert.equal(store.view, 'sorter');
    void b;
  } },
  { name: 'event listeners stay shared; per-document fields never include them', run: () => {
    reset();
    open('A');
    assert.ok(SHARED_KEYS.has('_h'));
    assert.equal('_h' in store.takeState(), false);
    const fresh = Store.freshState();
    assert.equal(fresh.doc, null);
    assert.ok(fresh.history && !fresh.history.canUndo());
    let n = 0;
    const off = store.on('doc', () => n++);
    open('B');
    sessions.cycle(1);
    off();
    assert.ok(n >= 2, 'listeners survive switches');
  } },
  { name: 'patch() reaches an inactive tab (a save that ends after a switch); dirtyList lists all', run: () => {
    reset();
    const a = open('A');
    addSlide();
    const b = open('B');
    assert.deepEqual(sessions.dirtyList(), [a]);
    a.patch({ dirty: false, filePath: 'C:/saved/A.myspeech' });
    assert.equal(a.dirty, false);
    assert.equal(a.filePath, 'C:/saved/A.myspeech');
    assert.equal(store.filePath, null, 'the active tab B is unchanged');
    assert.deepEqual(sessions.dirtyList(), []);
    void b;
  } },
  { name: 'titles: document title, file name, else "Untitled n"', run: () => {
    reset();
    const a = open('Deck');
    const b = open('', { path: 'C:/p/Plan.myspeech' });
    const c = open('', { origin: 'built' });
    assert.equal(sessions.titleOf(a), 'Deck');
    assert.equal(sessions.titleOf(b), 'Plan.myspeech');
    assert.match(sessions.titleOf(c, 'Untitled'), /^Untitled \d+$/);
  } },
  { name: 'withActive runs code on another tab and comes back', async run() {
    reset();
    const a = open('A');
    const b = open('B');
    const title = await sessions.withActive(a, () => store.doc.title);
    assert.equal(title, 'A');
    assert.equal(sessions.active, b);
    reset();
  } },
];
