// Package collab: three-way merge (co-authoring), Compare diff + accept / reject, file encryption,
// password to modify, Inspect Document, compatibility, statistics, model defaults.
import assert from 'node:assert/strict';
import { newDoc, makeSlide, makeElement, normalizeDoc, textBody, paragraph } from '../../src/js/core/model.js';
import { merge3, stable } from '../../src/js/db/merge.js';
import { comparePresentations, applyChange, revertChange, matchSlides } from '../../src/js/db/diff.js';
import { isEncrypted, encryptBytes, decryptBytes, readHeader, hashPassword, verifyPassword, ITERATIONS } from '../../src/js/db/crypto.js';
import { inspectDoc, removeCategory, compatibilityIssues, docStatistics } from '../../src/js/db/inspect.js';
import { Store } from '../../src/js/core/store.js';
import STR from '../../src/js/core/strings/collab.js';
import { dbConfigured, dbSavePlan, coauthorEnabled } from '../../src/js/db/savePolicy.js';
import { DEFAULTS } from '../../src/js/core/settings.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const text = (s) => textBody([paragraph(s)]);
function deck() {
  const d = normalizeDoc(newDoc({ title: 'Deck' }));
  d.slides.push(makeSlide(d, 'title-content'), makeSlide(d, 'blank'));
  d.slides[2].elements.push(makeElement('shape', { id: 'box', shape: 'rect', x: 100, y: 100, w: 200, h: 100, name: 'Box', text: text('hello') }));
  d.slides[2].elements.push(makeElement('text', { id: 'cap', x: 100, y: 300, w: 300, h: 60, name: 'Caption', text: text('caption') }));
  return d;
}
const elText = (e) => e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n');

export const tests = [
  // ── merge ──
  { name: 'merge: changes to different slides and elements are combined without conflicts', run: () => {
    const base = deck();
    const mine = clone(base), theirs = clone(base);
    mine.slides[0].notes = 'my notes';
    mine.slides[2].elements[0].x = 150;                       // I move the box
    theirs.slides[2].elements[0].text = text('their text');   // they edit its text
    theirs.slides[1].hidden = true;
    const r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    assert.equal(r.doc.slides[0].notes, 'my notes');
    assert.equal(r.doc.slides[1].hidden, true);
    const box = r.doc.slides[2].elements.find((e) => e.id === 'box');
    assert.equal(box.x, 150);
    assert.equal(elText(box), 'their text');
    assert.ok(r.fromTheirs >= 2);
  } },
  { name: 'merge: added and deleted slides / elements on both sides, order kept', run: () => {
    const base = deck();
    const mine = clone(base), theirs = clone(base);
    const mySlide = makeSlide(mine, 'blank'); mySlide.id = 'mine1';
    mine.slides.splice(1, 0, mySlide);                         // I insert after slide 1
    const theirSlide = makeSlide(theirs, 'blank'); theirSlide.id = 'their1';
    theirs.slides.push(theirSlide);                            // they add at the end
    theirs.slides[2].elements = theirs.slides[2].elements.filter((e) => e.id !== 'cap'); // they delete the caption
    mine.slides[3].elements.push(makeElement('text', { id: 'new1', x: 0, y: 0, w: 10, h: 10, text: text('new') }));
    const r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    assert.deepEqual(r.doc.slides.map((s) => s.id), [base.slides[0].id, 'mine1', base.slides[1].id, base.slides[2].id, 'their1']);
    assert.deepEqual(r.doc.slides[3].elements.map((e) => e.id), ['box', 'new1']);
  } },
  { name: 'merge: the same field changed differently is a conflict; resolutions pick a side', run: () => {
    const base = deck();
    const mine = clone(base), theirs = clone(base);
    mine.slides[2].elements[0].text = text('mine');
    theirs.slides[2].elements[0].text = text('theirs');
    mine.title = 'My title'; theirs.title = 'Their title';
    let r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 2);
    const c = r.conflicts.find((x) => x.scope === 'element');
    assert.equal(c.elId, 'box'); assert.equal(c.key, 'text'); assert.equal(c.slideId, base.slides[2].id);
    assert.equal(elText(r.doc.slides[2].elements[0]), 'mine', 'default keeps mine');
    r = merge3(base, mine, theirs, { [c.id]: 'theirs' });
    assert.equal(elText(r.doc.slides[2].elements[0]), 'theirs');
    assert.equal(r.doc.title, 'My title');
  } },
  { name: 'merge: deleted by one side and changed by the other is a conflict', run: () => {
    const base = deck();
    const mine = clone(base), theirs = clone(base);
    mine.slides[2].elements[0].x = 999;
    theirs.slides[2].elements = theirs.slides[2].elements.filter((e) => e.id !== 'box');
    let r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 1);
    assert.equal(r.conflicts[0].kind, 'deletedTheirs');
    assert.ok(r.doc.slides[2].elements.some((e) => e.id === 'box'), 'kept by default');
    r = merge3(base, mine, theirs, { [r.conflicts[0].id]: 'theirs' });
    assert.ok(!r.doc.slides[2].elements.some((e) => e.id === 'box'));
  } },
  { name: 'merge: comment threads merge replies from both sides; edit time never conflicts', run: () => {
    const base = deck();
    base.slides[0].comments.push({ id: 'c1', author: 'kim', text: 'Q?', time: 't', x: 1, y: 1, target: null, resolved: false, mentions: [], replies: [] });
    const mine = clone(base), theirs = clone(base);
    mine.slides[0].comments[0].replies.push({ id: 'r1', author: 'kim', text: 'mine', time: 't1', mentions: [] });
    theirs.slides[0].comments[0].replies.push({ id: 'r2', author: 'lee', text: 'theirs', time: 't2', mentions: [] });
    theirs.slides[0].comments[0].resolved = true;
    mine.properties.editMinutes = 5; theirs.properties.editMinutes = 9;
    const r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    const c = r.doc.slides[0].comments[0];
    assert.deepEqual(c.replies.map((x) => x.id).sort(), ['r1', 'r2']);
    assert.equal(c.resolved, true);
    assert.equal(r.doc.properties.editMinutes, 9);
  } },
  { name: 'merge: identical edits and reordering by one side', run: () => {
    const base = deck();
    const mine = clone(base), theirs = clone(base);
    mine.slides[1].notes = 'same'; theirs.slides[1].notes = 'same';
    theirs.slides.reverse();
    const r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    assert.deepEqual(r.doc.slides.map((s) => s.id), theirs.slides.map((s) => s.id));
    assert.equal(stable({ b: 1, a: 2 }), stable({ a: 2, b: 1 }));
  } },

  { name: 'merge: table cells merge one by one (text in one cell, fill in another, same cell = conflict)', run: () => {
    const base = deck();
    const cell = (s) => ({ text: text(s), fill: null, rowSpan: 1, colSpan: 1, merged: false });
    base.slides[2].elements.push(makeElement('table', { id: 'tbl', x: 0, y: 0, w: 300, h: 100, cols: [150, 150], rows: [{ h: 40, cells: [cell('a'), cell('b')] }, { h: 40, cells: [cell('c'), cell('d')] }] }));
    const mine = clone(base), theirs = clone(base);
    const T = (d) => d.slides[2].elements.find((e) => e.id === 'tbl');
    T(mine).rows[0].cells[0].text = text('A mine');
    T(theirs).rows[1].cells[1].text = text('D theirs');
    T(theirs).rows[0].cells[0].fill = { type: 'solid', color: '#ff0000' };   // same cell, other field
    let r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    const tb = T(r.doc);
    assert.equal(elText(tb.rows[0].cells[0]), 'A mine');
    assert.equal(tb.rows[0].cells[0].fill.color, '#ff0000');
    assert.equal(elText(tb.rows[1].cells[1]), 'D theirs');
    // both change the text of the same cell
    T(theirs).rows[0].cells[0].text = text('A theirs');
    r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 1);
    assert.equal(r.conflicts[0].row, 0); assert.equal(r.conflicts[0].col, 0);
    r = merge3(base, mine, theirs, { [r.conflicts[0].id]: 'theirs' });
    assert.equal(elText(T(r.doc).rows[0].cells[0]), 'A theirs');
    // a row added on one side: that side's rows win, the other side's cell edit there is a conflict only if it also changed
    const m2 = clone(base), t2 = clone(base);
    T(t2).rows.push({ h: 40, cells: [cell('e'), cell('f')] });
    r = merge3(base, m2, t2);
    assert.equal(r.conflicts.length, 0);
    assert.equal(T(r.doc).rows.length, 3);
  } },
  { name: 'merge: group children merge per child element, recursively, by id', run: () => {
    const base = deck();
    const kid = (id, x) => makeElement('shape', { id, shape: 'rect', x, y: 0, w: 10, h: 10, text: text(id) });
    base.slides[2].elements.push(makeElement('group', { id: 'g', x: 0, y: 0, w: 100, h: 100, children: [kid('k1', 0), makeElement('group', { id: 'g2', x: 0, y: 0, w: 50, h: 50, children: [kid('k2', 10), kid('k3', 20)] })] }));
    const mine = clone(base), theirs = clone(base);
    const G = (d) => d.slides[2].elements.find((e) => e.id === 'g');
    G(mine).children[0].x = 99;                                   // I move k1
    G(theirs).children[1].children[1].text = text('k3 theirs');   // they edit k3 inside the inner group
    G(theirs).children[1].children.push(kid('k4', 30));           // and add k4 there
    G(mine).children[1].children = G(mine).children[1].children.filter((e) => e.id !== 'k2'); // I delete k2
    let r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 0);
    const g = G(r.doc);
    assert.equal(g.children[0].x, 99);
    assert.deepEqual(g.children[1].children.map((e) => e.id), ['k3', 'k4']);
    assert.equal(elText(g.children[1].children[0]), 'k3 theirs');
    // both move k1 differently → one conflict on that child
    G(theirs).children[0].x = 5;
    r = merge3(base, mine, theirs);
    assert.equal(r.conflicts.length, 1);
    assert.equal(r.conflicts[0].elId, 'k1');
  } },

  // ── compare ──
  { name: 'compare: added / removed / moved slides, element and text / format changes are found', run: () => {
    const cur = deck();
    const rev = clone(cur);
    rev.slides[2].elements[0].text = text('changed text');
    rev.slides[2].elements[1].x = 500;
    rev.slides[2].elements[1].fill = { type: 'solid', color: '#ff0000' };
    rev.slides[2].elements.push(makeElement('shape', { id: 'star', shape: 'star5', x: 0, y: 0, w: 50, h: 50 }));
    rev.slides[0].notes = 'new notes';
    const s3 = makeSlide(rev, 'blank'); s3.id = 'added';
    rev.slides.push(s3);
    rev.slides.splice(1, 1);                                   // remove slide 2
    const ch = comparePresentations(cur, rev);
    const kinds = ch.map((c) => c.kind).sort();
    for (const k of ['slideAdded', 'slideRemoved', 'notes', 'textChanged', 'elementMoved', 'formatChanged', 'elementAdded']) assert.ok(kinds.includes(k), `${k} in ${kinds}`);
    // accept everything → equals the revision (slides, texts)
    const work = clone(cur);
    const recs = ch.map((c) => [c, applyChange(work, c)]);
    assert.deepEqual(work.slides.map((s) => s.id), rev.slides.map((s) => s.id));
    assert.equal(elText(work.slides[1].elements[0]), 'changed text');
    assert.equal(work.slides[1].elements[1].x, 500);
    assert.equal(work.slides[1].elements[1].fill.color, '#ff0000');
    assert.equal(work.slides[0].notes, 'new notes');
    // reject (revert) everything → back to the original
    for (const [c, rec] of recs.reverse()) revertChange(work, c, rec);
    assert.equal(stable(work.slides), stable(cur.slides));
  } },
  { name: 'compare: moved slides and decks re-imported with new ids are matched by content', run: () => {
    const cur = deck();
    cur.slides[0].elements[0].text = text('Welcome');
    cur.slides[1].elements[0].text = text('Agenda today');
    const rev = clone(cur);
    rev.slides = [rev.slides[1], rev.slides[0], rev.slides[2]];
    let ch = comparePresentations(cur, rev);
    assert.equal(ch.filter((c) => c.kind === 'slideMoved').length, 1);
    const w = clone(cur);
    for (const c of ch) applyChange(w, c);
    assert.deepEqual(w.slides.map((s) => s.id), rev.slides.map((s) => s.id));
    // new ids everywhere (as after a round trip through another presentation program)
    const pp = clone(cur);
    pp.slides.forEach((s, i) => { s.id = `x${i}`; s.elements.forEach((e, k) => { e.id = `y${i}_${k}`; }); });
    const pairs = matchSlides(cur, pp);
    assert.equal(pairs.size, 3);
    ch = comparePresentations(cur, pp);
    assert.ok(!ch.some((c) => ['slideAdded', 'slideRemoved', 'elementAdded', 'elementRemoved'].includes(c.kind)), ch.map((c) => c.kind).join());
  } },

  // ── encryption ──
  { name: 'encryption: AES-256-GCM round trip, header, wrong password, tampering', run: async () => {
    const plain = new TextEncoder().encode('PK\u0003\u0004 a .myspeech zip 한글');
    const enc = await encryptBytes(plain, 'p@ss 암호', { iterations: 1000 });
    assert.ok(isEncrypted(enc));
    assert.ok(!isEncrypted(plain));
    const { header } = readHeader(enc);
    assert.equal(header.cipher, 'AES-256-GCM'); assert.equal(header.kdf, 'PBKDF2-SHA256'); assert.equal(header.iter, 1000);
    assert.equal(atob(header.salt).length, 16); assert.equal(atob(header.iv).length, 12);
    assert.deepEqual(await decryptBytes(enc, 'p@ss 암호'), plain);
    await assert.rejects(() => decryptBytes(enc, 'wrong'), (e) => e.code === 'badPassword');
    const bad = enc.slice(); bad[bad.length - 3] ^= 1;
    await assert.rejects(() => decryptBytes(bad, 'p@ss 암호'), (e) => e.code === 'badPassword');
    const badHead = enc.slice(); badHead[14] ^= 1; // inside the authenticated header
    await assert.rejects(() => decryptBytes(badHead, 'p@ss 암호'));
    assert.ok(ITERATIONS >= 200000, 'default PBKDF2 iterations');
  } },
  { name: 'password to modify: salted PBKDF2 hash verifies only the right password', run: async () => {
    const rec = await hashPassword('secret', { iter: 1000 });
    assert.ok(rec.salt && rec.hash && rec.iter === 1000);
    assert.ok(!JSON.stringify(rec).includes('secret'));
    assert.equal(await verifyPassword('secret', rec), true);
    assert.equal(await verifyPassword('Secret', rec), false);
    assert.equal(await verifyPassword('secret', null), false);
    assert.notEqual((await hashPassword('secret', { iter: 1000 })).hash, rec.hash, 'a new salt each time');
  } },

  // ── inspect / compatibility / statistics ──
  { name: 'inspect document finds and removes every category', run: () => {
    const d = deck();
    d.author = 'Kim'; d.properties.company = 'ACME'; d.properties.custom = [{ name: 'Project', type: 'text', value: 'X' }];
    d.slides[0].notes = 'secret notes';
    d.slides[0].comments.push({ id: 'c', author: 'kim', text: 'hi', time: '', x: 0, y: 0, target: null, resolved: false, mentions: [], replies: [{ id: 'r', author: 'lee', text: 'yo', time: '', mentions: [] }] });
    d.slides[1].hidden = true;
    d.slides[2].elements.push(makeElement('shape', { id: 'off', shape: 'rect', x: 2000, y: 10, w: 50, h: 50 }));
    d.slides[2].elements.push(makeElement('shape', { id: 'inv', shape: 'rect', x: 10, y: 10, w: 50, h: 50, hidden: true }));
    d.slides[2].elements[0].tags = { k: 'v' }; d.customData = { a: 1 };
    d.slides[2].recording = { media: 'm1', kind: 'audio', duration: 3 };
    const found = Object.fromEntries(inspectDoc(d).map((c) => [c.id, c.count]));
    assert.deepEqual(found, { comments: 2, properties: 3, notes: 1, hiddenSlides: 1, offSlide: 1, invisible: 1, customData: 2, recordings: 1 });
    for (const id of Object.keys(found)) removeCategory(d, id);
    assert.ok(inspectDoc(d).every((c) => c.count === 0), JSON.stringify(inspectDoc(d)));
    assert.equal(d.slides.length, 2);
    assert.equal(d.author, '');
  } },
  { name: 'compatibility lists what the PPTX format loses; statistics count words, notes and media', run: () => {
    const d = deck();
    d.slides[2].elements.push(makeElement('icon', { icon: 'star', x: 0, y: 0, w: 10, h: 10 }));
    d.slides[2].animations.push({ id: 'a', target: 'box', kind: 'entrance', effect: 'typewriter', start: 'click', duration: 1, delay: 0 });
    d.slides[1].transition.effect = 'transform';
    d.protection.final = true;
    const f = compatibilityIssues(d).map((x) => x.feature);
    for (const k of ['icon', 'animation', 'transition2010', 'markFinal']) assert.ok(f.includes(k), k);
    d.slides[0].notes = 'one two three';
    const media = new Map([['m1', { mime: 'image/png', data: new Uint8Array(2048) }]]);
    d.media.m1 = { mime: 'image/png', name: '' };
    const st = docStatistics(d, media);
    assert.equal(st.slides, 3); assert.equal(st.notesSlides, 1); assert.equal(st.notesWords, 3);
    assert.equal(st.words, 2); assert.equal(st.mediaBytes, 2048);
  } },
  { name: 'model: protection, properties and comment threads get defaults; read-only store refuses changes', run: () => {
    const d = normalizeDoc({ slides: [{ comments: [{ id: 'c', author: 'a', text: 't', x: 0, y: 0 }] }] });
    assert.deepEqual(d.protection, { final: false, readOnlyRecommended: false, modify: null });
    assert.equal(d.properties.editMinutes, 0);
    assert.deepEqual(d.properties.custom, []);
    const c = d.slides[0].comments[0];
    assert.deepEqual([c.replies, c.resolved, c.target, c.mentions], [[], false, null, []]);
    const s = new Store();
    s.load(newDoc());
    let blocked = 0;
    s.on('readOnlyBlocked', () => blocked++);
    s.readOnly = true;
    s.change('x', (doc) => { doc.title = 'changed'; });
    assert.equal(s.doc.title, '');
    assert.equal(blocked, 1);
    s.change('x', (doc) => { doc.title = 'forced'; }, { force: true });
    assert.equal(s.doc.title, 'forced');
    s.undo();
    assert.equal(blocked, 2);
  } },
  { name: 'save policy: file only by default (library decks too); with the setting on and a DB: a new row, then the same row', run: () => {
    assert.equal(DEFAULTS.saveAlsoToDb, false, 'default: do not save to the DB');
    assert.equal(dbSavePlan({}), 'none');
    assert.equal(dbSavePlan({ alsoToDb: false, configured: true }), 'none');
    assert.equal(dbSavePlan({ alsoToDb: true, configured: false }), 'none', 'no database: file only');
    assert.equal(dbSavePlan({ alsoToDb: true, configured: true }), 'create');
    assert.equal(dbSavePlan({ alsoToDb: true, configured: true, dbRef: { id: 'd1', revision: 1 } }), 'update', 'second save: the same row');
    assert.equal(dbSavePlan({ alsoToDb: false, configured: true, dbRef: { id: 'd1' } }), 'none', 'setting off: Save never writes the DB, even for a library deck');
    assert.equal(dbSavePlan({ alsoToDb: true, configured: false, dbRef: { id: 'd1' } }), 'none');
    assert.equal(coauthorEnabled({}), false, 'co-authoring idle by default');
    assert.equal(coauthorEnabled({ alsoToDb: true, configured: false }), false);
    assert.equal(coauthorEnabled({ alsoToDb: false, configured: true }), false);
    assert.equal(coauthorEnabled({ alsoToDb: true, configured: true }), true);
    assert.equal(dbConfigured({}, false), true, 'web: IndexedDB');
    assert.equal(dbConfigured({ kind: 'sqlite', file: '' }, true), true, 'desktop SQLite (default file)');
    assert.equal(dbConfigured({ kind: 'mysql', host: 'db', database: '' }, true), false);
    assert.equal(dbConfigured({ kind: 'postgres', host: 'db', database: 'x' }, true), true);
    assert.equal(dbConfigured({ kind: 'mssql', host: ' ', database: 'x' }, true), false);
  } },
  { name: 'every collab string has Korean and English', run: () => {
    for (const [k, v] of Object.entries(STR)) assert.ok(Array.isArray(v) && v[0] && v[1], k);
    assert.ok(Object.keys(STR).length > 200);
  } },
];
