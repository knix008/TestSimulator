// package master: slide masters, layouts, placeholder inheritance, layout change re-mapping,
// notes / handout masters (core/masters.js).
import assert from 'node:assert/strict';
import { newDoc, makeSlide, normalizeDoc, LAYOUTS, resizeDoc, applyDeckTheme, makeElement } from '../../src/js/core/model.js';
import { History } from '../../src/js/core/history.js';
import { Store } from '../../src/js/core/store.js';
import {
  syncMasters, applyLayout, getMaster, layoutOf, masterOf, makeMaster, underlay, backgroundOf, slideElementsFor, pseudoSlide,
  linkMasterAlias, masterElementLists, defaultTextStyles, inheritInto, elementSpec, fieldText, setPageOrientation, defaultNotesMaster, promptFor,
} from '../../src/js/core/masters.js';

const title = (s) => s.elements.find((e) => e.placeholder === 'title');
const run0 = (e) => e.text.paragraphs[0].runs[0];
/** An old (pre-master) document: one doc.master, fixed layout ids, no masters / phType / phSync. */
function oldDoc() {
  const d = newDoc({ title: 'old' });
  const decor = makeElement('shape', { name: 'Decoration', x: 0, y: 0, w: 1280, h: 10, locked: true });
  const slides = [makeSlide(d, 'title'), makeSlide(d, 'title-content'), makeSlide(d, 'two-content')];
  const o = JSON.parse(JSON.stringify({ ...d, slides }));
  delete o.masters; delete o.notesMaster; delete o.handoutMaster; delete o.headerFooter;
  o.master = { background: { type: 'solid', color: '#123456' }, elements: [decor] };
  for (const s of o.slides) { delete s.master; for (const e of s.elements) { delete e.phType; delete e.phIdx; delete e.phSync; } }
  o.slides[1].elements[0].text.paragraphs[0].runs[0].text = 'Hello';
  return o;
}

export const tests = [
  { name: 'migration: the old doc.master becomes masters[0] with the 12 built-in layouts', run: () => {
    const d = normalizeDoc(oldDoc());
    assert.equal(d.masters.length, 1);
    const m = d.masters[0];
    assert.equal(m.layouts.length, LAYOUTS.length);
    assert.deepEqual(m.layouts.map((l) => l.id), LAYOUTS.map((l) => l.id));
    assert.equal(m.background.color, '#123456');
    assert.ok(m.elements.some((e) => e.name === 'Decoration' && !e.placeholder));
    assert.ok(m.elements.some((e) => e.phType === 'title') && m.elements.some((e) => e.phType === 'body') && m.elements.some((e) => e.phType === 'sldNum'));
    assert.ok(!Object.keys(d).includes('master'), 'doc.master is not saved any more');
    assert.equal(d.master, d.masters[0], 'doc.master stays as an alias of the first master');
    for (const s of d.slides) { assert.equal(s.master, m.id); assert.ok(m.layouts.some((l) => l.id === s.layout)); }
    assert.equal(title(d.slides[1]).phType, 'title');
    assert.ok(title(d.slides[1]).phSync, 'placeholders get their sync record');
    assert.equal(run0(title(d.slides[1])).text, 'Hello');
    assert.ok(d.notesMaster?.elements.some((e) => e.phType === 'sldImg') && d.handoutMaster?.perPage === 6);
    // a second normalisation changes nothing
    const again = JSON.stringify(normalizeDoc(JSON.parse(JSON.stringify(d))));
    assert.equal(again, JSON.stringify(d));
  } },
  { name: 'master text styles reach every slide title; a slide\'s own font stays', run: () => {
    const d = newDoc();
    d.slides.push(makeSlide(d, 'title-content'), makeSlide(d, 'section'), makeSlide(d, 'two-content'));
    run0(title(d.slides[2])).font = 'Courier New';   // the user's own font on slide 3
    d.masters[0].textStyles.title.font = 'Georgia';
    d.masters[0].textStyles.title.color = '#ff0000';
    assert.ok(syncMasters(d));
    for (const [i, s] of d.slides.entries()) {
      assert.equal(run0(title(s)).font, i === 2 ? 'Courier New' : 'Georgia', `slide ${i + 1}`);
      assert.equal(run0(title(s)).color, '#ff0000', `slide ${i + 1} colour`);
    }
    // the layout placeholders took it too, and nothing changes on a second pass
    assert.equal(run0(d.masters[0].layouts.find((l) => l.id === 'title-only').elements[0]).font, 'Georgia');
    assert.equal(syncMasters(d), false);
  } },
  { name: 'body levels: a level-2 style change reaches level-2 paragraphs only', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    const body = s.elements.find((e) => e.placeholder === 'body');
    body.text.paragraphs = [{ ...body.text.paragraphs[0], level: 0, runs: [{ ...run0(body), text: 'one' }] }, { ...body.text.paragraphs[0], level: 1, runs: [{ ...run0(body), text: 'two', size: 20 }] }];
    body.phSync.lv[1] = { ...d.masters[0].textStyles.body[1] };   // as if made at level 2
    d.masters[0].textStyles.body[1].size = 31;
    syncMasters(d);
    assert.equal(body.text.paragraphs[1].runs[0].size, 31);
    assert.equal(body.text.paragraphs[0].runs[0].size, 24);
  } },
  { name: 'moving a master placeholder moves the layouts that follow it and their slides', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    const agenda = makeSlide(d, 'agenda'); d.slides.push(agenda);
    const mt = d.masters[0].elements.find((e) => e.phType === 'title');
    const before = title(agenda).y;
    mt.y += 40;
    syncMasters(d);
    assert.equal(title(s).y, mt.y, 'title-content follows the master title');
    const mb = d.masters[0].elements.find((e) => e.phType === 'body');
    const agendaBody = agenda.elements.find((e) => e.placeholder === 'body');
    const ab = agendaBody.x;
    mb.x += 30;
    syncMasters(d);
    assert.equal(s.elements.find((e) => e.placeholder === 'body').x, mb.x);
    assert.equal(agendaBody.x, ab, 'the agenda body has its own place (overridden on the layout)');
    assert.equal(title(agenda).y, before + 40);
  } },
  { name: 'a placeholder moved on the slide keeps its place; Reset puts it back', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    title(s).x = 333;
    const lt = d.masters[0].layouts.find((l) => l.id === 'title-content').elements.find((e) => e.placeholder === 'title');
    lt.w -= 50;
    syncMasters(d);
    assert.equal(title(s).x, 333);
    applyLayout(d, s, s.master, s.layout, { reset: true });
    assert.equal(title(s).x, lt.x);
    assert.equal(title(s).w, lt.w);
  } },
  { name: 'layout change re-maps placeholders by type and keeps text, pictures and ids', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    run0(title(s)).text = 'Title';
    const tid = title(s).id;
    const body = s.elements.find((e) => e.placeholder === 'body');
    run0(body).text = 'Body text';
    run0(body).b = true;   // the user's own bold
    applyLayout(d, s, s.master, 'two-content');
    assert.equal(s.layout, 'two-content');
    assert.equal(run0(title(s)).text, 'Title');
    assert.equal(title(s).id, tid);
    const b1 = s.elements.find((e) => e.placeholder === 'body');
    assert.equal(run0(b1).text, 'Body text');
    assert.equal(run0(b1).b, true);
    assert.ok(s.elements.some((e) => e.placeholder === 'body2'));
    // onto a layout without a body: the text stays on the slide as an ordinary text box
    applyLayout(d, s, s.master, 'title-only');
    const loose = s.elements.find((e) => !e.placeholder && e.text && e.text.paragraphs[0].runs[0].text === 'Body text');
    assert.ok(loose, 'nothing is lost');
    // pictures go into picture placeholders
    const s2 = makeSlide(d, 'picture-caption'); d.slides.push(s2);
    s2.elements.find((e) => e.type === 'image').media = 'm1';
    applyLayout(d, s2, s2.master, 'photo-3');
    assert.equal(s2.elements.find((e) => e.type === 'image' && e.placeholder).media, 'm1');
  } },
  { name: 'a custom layout with an inserted placeholder: new slides get it, Reset adds it', run: () => {
    const d = newDoc();
    const m = d.masters[0];
    const l = { id: 'custom1', name: 'Mine', type: 'cust', background: null, hideMasterShapes: false, showTitle: true, showFooters: false, preserve: false,
      elements: [makeElement('text', { placeholder: 'title', phType: 'title', phIdx: 0, x: 10, y: 10, w: 600, h: 80, text: { paragraphs: [{ align: 'left', level: 0, runs: [{ text: '' }] }], vAlign: 'top', inset: { l: 10, t: 6, r: 10, b: 6 }, autofit: 'none', wrap: true, columns: 1 } })] };
    m.layouts.push(l);
    syncMasters(d);
    const s = makeSlide(d, 'custom1'); d.slides.push(s);
    assert.equal(s.layout, 'custom1');
    assert.equal(run0(title(s)).font, 'theme:heading', 'the layout title inherits the master title style');
    l.elements.push(makeElement('image', { placeholder: 'ph13', phType: 'pic', phIdx: 13, x: 700, y: 100, w: 400, h: 300 }));
    syncMasters(d);
    assert.ok(!s.elements.some((e) => e.placeholder === 'ph13'), 'existing slides keep their placeholders');
    assert.ok(makeSlide(d, 'custom1').elements.some((e) => e.placeholder === 'ph13'));
    applyLayout(d, s, s.master, s.layout, { reset: true });
    assert.ok(s.elements.some((e) => e.placeholder === 'ph13' && e.type === 'image'));
  } },
  { name: 'a custom prompt typed into a layout placeholder shows on its slides', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    const lt = d.masters[0].layouts.find((l) => l.id === 'title-content').elements.find((e) => e.placeholder === 'title');
    lt.text.paragraphs[0].runs[0].text = 'Name of the product';
    syncMasters(d);
    assert.equal(title(s).prompt, 'Name of the product');
    assert.equal(promptFor(title(s), 'en'), 'Name of the product');
    assert.equal(run0(title(s)).text, '', 'the slide itself stays empty');
  } },
  { name: 'several masters: slides use their master\'s layouts, theme and background', run: () => {
    const d = newDoc();
    const m2 = makeMaster(d.size, { name: 'Second', background: { type: 'solid', color: '#00ff00' } });
    m2.theme = { ...d.theme, id: 'other', colors: { ...d.theme.colors, accent1: '#abcdef' } };
    d.masters.push(m2);
    syncMasters(d);
    const s = makeSlide(d, 'title-only', { master: m2.id }); d.slides.push(s);
    assert.equal(s.master, m2.id);
    assert.equal(masterOf(d, s), m2);
    assert.equal(layoutOf(d, s).id, 'title-only');
    assert.equal(backgroundOf(d, s).color, '#00ff00');
    m2.layouts.find((l) => l.id === 'title-only').background = { type: 'solid', color: '#0000ff' };
    assert.equal(backgroundOf(d, s).color, '#0000ff', 'the layout background wins over the master');
    // moving a slide to the other master
    applyLayout(d, d.slides[0], m2.id, 'title');
    assert.equal(d.slides[0].master, m2.id);
  } },
  { name: 'underlay: master shapes unless hidden (layout or slide), layout shapes, never placeholders', run: () => {
    const d = newDoc({ theme: 'corporate' });
    const m = d.masters[0];
    const deco = m.elements.filter((e) => !e.placeholder);
    assert.ok(deco.length > 0, 'the corporate theme has decoration');
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    assert.equal(underlay(d, s).length, deco.length);
    const l = m.layouts.find((x) => x.id === 'title-content');
    l.elements.push(makeElement('shape', { name: 'L' }));
    assert.equal(underlay(d, s).length, deco.length + 1);
    l.hideMasterShapes = true;
    assert.equal(underlay(d, s).length, 1);
    s.hideMaster = true;
    assert.equal(underlay(d, s).length, 0);
    assert.ok(underlay(d, s).every((e) => !e.placeholder));
  } },
  { name: 'master view pseudo slides edit the master / layout in place (also after undo)', run: () => {
    const store = new Store();
    store.load(newDoc());
    const mid = store.doc.masters[0].id;
    const ps = pseudoSlide(() => store.doc, { master: mid, layout: 'title-content' });
    store.change('add', () => { ps.elements.push(makeElement('shape', { name: 'Mark' })); });
    assert.ok(store.doc.masters[0].layouts.find((l) => l.id === 'title-content').elements.some((e) => e.name === 'Mark'));
    store.change('del', () => { ps.elements = ps.elements.filter((e) => e.name !== 'Mark'); });
    assert.ok(!store.doc.masters[0].layouts.find((l) => l.id === 'title-content').elements.some((e) => e.name === 'Mark'));
    store.undo();
    assert.ok(ps.elements.some((e) => e.name === 'Mark'), 'after undo the pseudo slide shows the restored document');
    assert.equal(store.doc.master, store.doc.masters[0], 'the alias is back after undo');
  } },
  { name: 'store.change pushes master changes to the slides in the same undo step', run: () => {
    const store = new Store();
    store.load(newDoc());
    store.change('font', (d) => { d.masters[0].textStyles.title.font = 'Impact'; });
    assert.equal(run0(title(store.doc.slides[0])).font, 'Impact');
    store.undo();
    assert.equal(run0(title(store.doc.slides[0])).font, 'theme:heading');
  } },
  { name: 'resizing the slide scales masters, layouts and the inheritance records', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'title-content'); d.slides.push(s);
    resizeDoc(d, 960, 720, '4:3', 'scale');
    const lt = d.masters[0].layouts.find((l) => l.id === 'title-content').elements.find((e) => e.placeholder === 'title');
    assert.ok(Math.abs(title(s).w - lt.w) < 1);
    d.masters[0].elements.find((e) => e.phType === 'title').y += 10;
    syncMasters(d);
    assert.ok(Math.abs(title(s).y - lt.y) < 1, 'still inherits after the resize');
  } },
  { name: 'the deck theme still swaps the first master\'s decoration (doc.master alias)', run: () => {
    const d = newDoc({ theme: 'basic-white' });
    applyDeckTheme(d, 'corporate');
    assert.ok(d.masters[0].elements.some((e) => e.name === 'Decoration'));
    assert.ok(d.masters[0].elements.some((e) => e.phType === 'title'), 'placeholders stay');
    assert.equal(linkMasterAlias(JSON.parse(JSON.stringify(d))).master.id, d.masters[0].id);
  } },
  { name: 'every master / layout / notes / handout element list is walked (media, fonts)', run: () => {
    const d = newDoc();
    assert.equal(masterElementLists(d).length, 1 + LAYOUTS.length + 2);
    assert.deepEqual(slideElementsFor(d, d.masters[0].id, 'blank'), []);
    assert.equal(defaultTextStyles(720).body.length, 9);
  } },
  { name: 'inheritInto: 3-way merge keeps own values and takes new parent values', run: () => {
    const child = { x: 0, y: 0, w: 10, h: 10, text: { paragraphs: [{ level: 0, align: 'left', runs: [{ text: 'a', size: 20, font: 'A' }] }], vAlign: 'top' } };
    inheritInto(child, { g: { x: 0, y: 0, w: 10, h: 10 }, b: { vAlign: 'top' }, lv: [{ size: 20, font: 'A', align: 'left' }] });
    child.text.paragraphs[0].runs[0].font = 'Mine';
    inheritInto(child, { g: { x: 5, y: 0, w: 10, h: 10 }, b: { vAlign: 'middle' }, lv: [{ size: 30, font: 'B', align: 'center' }] });
    assert.deepEqual([child.x, child.text.vAlign, child.text.paragraphs[0].align, child.text.paragraphs[0].runs[0].size, child.text.paragraphs[0].runs[0].font], [5, 'middle', 'center', 30, 'Mine']);
    assert.equal(elementSpec(child).lv[0].font, 'Mine');
  } },
  { name: 'notes / handout masters: header & footer texts and page orientation', run: () => {
    const hf = { header: true, headerText: 'Hdr', date: true, dateMode: 'fixed', dateText: '2026', number: true, footer: false, footerText: 'x' };
    assert.equal(fieldText('header', hf), 'Hdr');
    assert.equal(fieldText('date', hf), '2026');
    assert.equal(fieldText('number', hf, { number: 7 }), '7');
    assert.equal(fieldText('footer', hf), '');
    const pm = defaultNotesMaster({ w: 1280, h: 720 });
    const img = pm.elements.find((e) => e.phType === 'sldImg');
    setPageOrientation(pm, 'landscape');
    assert.deepEqual(pm.size, { w: 960, h: 720 });
    assert.ok(img.x + img.w <= 960 && img.y + img.h <= 720);
  } },
  { name: 'history snapshots carry the masters (meta) and restore them', run: () => {
    const d = newDoc();
    const h = new History();
    h.reset(d, null);
    getMaster(d).name = 'Renamed';
    assert.ok(h.record(d, 'rename', null));
    const r = h.undo();
    assert.equal(r.doc.masters[0].name, null);
  } },
];
