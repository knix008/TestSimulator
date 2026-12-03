// package master: writes core/tests/fixtures/masters_doc.json (a document with two slide masters,
// custom layouts with every placeholder type, changed text styles, notes / handout masters) for the
// Rust PPTX round-trip tests (core/tests/master_tests.rs). Run: node scripts/make-master-fixture.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newDoc, makeSlide, makeElement, textBody, paragraph } from '../src/js/core/model.js';
import { makeMaster, syncMasters, applyLayout, applySlideFooters } from '../src/js/core/masters.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const d = newDoc({ title: 'Masters Fixture', theme: 'corporate' });
d.id = 'dFixture';
const m1 = d.masters[0];
m1.textStyles.title.font = 'Georgia';
m1.textStyles.title.size = 50;
m1.textStyles.body[1].size = 21;
m1.textStyles.body[0].bullet = { type: 'char', char: '■' };
// a custom layout: title + picture + chart + table placeholders, its own background, no master shapes
const ph = (key, phType, phIdx, x, y, w, h, props = {}) => makeElement('text', { placeholder: key, phType, phIdx, x, y, w, h, name: key, text: textBody([paragraph('', {}, { size: 18 })]), ...props });
m1.layouts.push({
  id: 'lCustom', name: 'Photo Layout', type: 'cust', background: { type: 'solid', color: '#fff7ed' }, hideMasterShapes: true, showTitle: true, showFooters: false, preserve: true,
  elements: [
    ph('title', 'title', 0, 60, 30, 1160, 90),
    makeElement('image', { placeholder: 'ph13', phType: 'pic', phIdx: 13, x: 60, y: 150, w: 560, h: 500, name: 'Picture Placeholder' }),
    ph('ph14', 'chart', 14, 660, 150, 560, 240),
    ph('ph15', 'tbl', 15, 660, 410, 560, 240),
    makeElement('shape', { name: 'Layout Band', x: 0, y: 690, w: 1280, h: 30, fill: { type: 'solid', color: '#0b5cad' }, text: null }),
  ],
});
m1.layouts.find((l) => l.id === 'title-only').elements[0].text.paragraphs[0].runs[0].text = 'Product name';   // custom prompt
// a second master with its own theme colour and background
const m2 = makeMaster(d.size, { name: 'Dark Master', background: { type: 'solid', color: '#111827' } });
m2.id = 'mSecond';
m2.preserve = true;
m2.theme = { ...JSON.parse(JSON.stringify(d.theme)), id: 'dark', name: 'Dark', colors: { ...d.theme.colors, bg: '#111827', text: '#f9fafb', accent1: '#f59e0b' } };
m2.textStyles.title.size = 44;
m2.layouts = m2.layouts.filter((l) => ['title', 'title-content', 'blank'].includes(l.id));
d.masters.push(m2);
syncMasters(d, { force: true });
d.slides.push(makeSlide(d, 'title-content'), makeSlide(d, 'lCustom'), makeSlide(d, 'title-content', { master: 'mSecond' }), makeSlide(d, 'title-only'));
d.slides.forEach((s, i) => { s.id = `s${i + 1}`; const t = s.elements.find((e) => e.placeholder === 'title'); if (t) t.text.paragraphs[0].runs[0].text = `Slide ${i + 1}`; });
d.slides[0].notes = 'Notes of the first slide';
d.notesMaster.textStyle.size = 16;
d.notesMaster.elements.find((e) => e.phType === 'sldImg').y += 20;
d.handoutMaster.perPage = 4;
d.headerFooter.notes = { ...d.headerFooter.notes, header: true, headerText: 'Handout header' };
applyLayout(d, d.slides[1], m1.id, 'title-content');
// Header & Footer on the slides: automatic date, slide number, footer text (not on the title slide)
d.headerFooter = { ...d.headerFooter, date: true, dateMode: 'auto', slideNumber: true, footer: true, footerText: 'Confidential', noTitle: true };
applySlideFooters(d, d.slides.map((s) => s.id), d.headerFooter);
fs.writeFileSync(path.join(root, 'core', 'tests', 'fixtures', 'masters_doc.json'), JSON.stringify(d, null, 1));
console.log('masters_doc.json', d.masters.length, 'masters', d.masters.map((m) => m.layouts.length).join('+'), 'layouts');
