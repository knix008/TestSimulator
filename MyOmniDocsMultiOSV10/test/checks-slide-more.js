// The presentation's views and pages: several slides at once, sections, notes pages, the list of objects,
// rulers and snapping, tones, printed pages (loaded by test/checks.js, which passes its helpers).
import { kit } from './checks-slide-plus.js';

export default function checks(h) {
  const { expect, until } = h;
  const { app, settle, near, textOf, ed, deck, shape, run, reopen, same } = kit(h);
  const G = 'slide views';
  const thumb = (i) => document.querySelector(`#left-panel [data-thumb="${i}"]`);
  const click = async (node, more = {}) => { node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...more })); await settle(); };
  const named = async (n) => { const e = await deck(n, true); e.change('test', () => { e.pres.slides.forEach((s, i) => { s.name = `s${i}`; s.layout = 'titleContent'; }); }); await settle(); return e; };
  const names = (e) => e.pres.slides.map((s) => s.name).join(' ');
  const parts = async (n = 6) => { const e = await named(n); e.change('test', () => { e.pres.sections = [{ name: 'A', start: 0 }, { name: 'B', start: 2 }, { name: 'C', start: 4 }]; }); e.go(2); await settle(); return e; };
  const secs = (e) => e.pres.sections.map((s) => `${s.name}${s.start}`).join(' ');

  return [
    // ───────────────────────── several slides at once
    [G, 'sl.deleteSlide', 'Ctrl and Shift pick several slides in the list; delete, hide, duplicate and move act on all of them', async () => {
      const e = await named(6);
      await click(thumb(1)); await click(thumb(3), { ctrlKey: true });
      expect(document.querySelectorAll('#left-panel .slide-thumb.picked').length === 2, 'not two slides picked');
      await run('sl.hideSlide');
      expect(e.pres.slides.filter((s) => s.hidden).map((s) => s.name).join() === 's1,s3', () => JSON.stringify(e.pres.slides.map((s) => s.hidden)));
      await run('sl.moveDown');
      expect(names(e) === 's0 s2 s4 s1 s3 s5', () => names(e));
      await run('sl.duplicateSlide');
      expect(names(e) === 's0 s2 s4 s1 s3 s1 s3 s5', () => names(e));
      await run('sl.deleteSlide');
      expect(names(e) === 's0 s2 s4 s1 s3 s5', () => names(e));
      await click(thumb(1)); await click(thumb(3), { shiftKey: true });
      await run('sl.deleteSlide');
      expect(names(e) === 's0 s3 s5', () => names(e));
      e.undo(); await settle();
      expect(e.pres.slides.length === 6, 'one step did not bring them back');
    }],
    [G, 'sl.copySlides', 'copies the picked slides; they come back after the slide shown, in another presentation with their own look', async () => {
      const e = await named(3);
      e.change('test', () => { e.pres.slides[1].background = { type: 'solid', color: '#123456' }; });
      await click(thumb(1)); await click(thumb(2), { ctrlKey: true });
      const { slidesOut, slidesIn } = await import(new URL('./slide/viewparts.js', document.querySelector('script[type="module"]').src).href);
      const clip = slidesOut(e, [1, 2]);
      const stop = h.catchClipboardWrites(); try { await run('sl.copySlides'); } finally { stop.restore(); }
      await e.paste({ html: clip }); await settle();
      expect(names(e) === 's0 s1 s2 s1 s2' && new Set(e.pres.slides.map((s) => s.id)).size === 5, () => names(e));
      const other = { ...slidesIn(clip), deck: 'other' };
      other.items[0].look = { background: { type: 'solid', color: '#00ff00' }, elements: [{ id: 'm', type: 'shape', shape: 'rect', x: 0, y: 0, w: 10, h: 10 }] };
      e.pasteSlides(other);
      expect(e.slide.background.color === '#00ff00' && e.slide.hideMaster && e.slide.elements[0].w === 10, () => JSON.stringify(e.slide));
    }],
    [G, 'sl.pasteSlides', 'takes slides from the clipboard', async () => {
      const e = await named(2);
      const stop = h.catchClipboardWrites(); try { await run('sl.copySlides'); } finally { stop.restore(); }
      await run('sl.pasteSlides');
      await until(() => e.pres.slides.length === 3, 4000, 'the slide pasted');
    }],
    [G, 'sl.pickAllSlides', 'picks every slide', async () => {
      const e = await named(3); await run('sl.pickAllSlides');
      expect(e.picks.length === 3 && document.querySelectorAll('#left-panel .slide-thumb.picked').length === 3, () => e.picks.join());
      await run('sl.hideSlide');
      expect(e.pres.slides.every((s) => s.hidden), 'not all of them');
    }],
    [G, 'sl.sorterView', 'picks with Ctrl and Shift, deletes with the key, folds a section', async () => {
      const e = await parts(); await run('sl.sorterView');
      const item = (i) => e.viewEl.querySelector(`[data-sorter="${i}"]`);
      await click(item(1)); await click(item(3), { shiftKey: true });
      expect(e.viewEl.querySelectorAll('.sorter-item.picked').length === 3, 'not three');
      e.viewEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); await settle();
      expect(names(e) === 's0 s4 s5', () => names(e));
      const n = e.viewEl.querySelectorAll('.sorter-item').length;
      await click(e.viewEl.querySelector('[data-fold]'));
      expect(e.viewEl.querySelectorAll('.sorter-item').length < n, 'not folded');
      await run('sl.normalView');
    }],
    [G, 'sl.outlineView', 'Enter in a title makes a slide, Shift+Tab a slide of a line, Tab puts a title into the slide before', async () => {
      const e = await named(1); await run('sl.outlineView');
      const key = async (node, k, at, more = {}) => { node.focus(); node.setSelectionRange(at, at); node.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...more })); await settle(); };
      const q = (s) => e.viewEl.querySelector(s);
      const type = async (node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); await settle(); };
      await type(q('[data-ot="0"]'), 'One'); await type(q('[data-ob="0"]'), 'a\nb\nc');
      await key(q('[data-ob="0"]'), 'Tab', 2, { shiftKey: true });
      await until(() => e.pres.slides.length === 2, 3000, 'a second slide');
      await until(() => q('[data-ot="1"]')?.value === 'b' && q('[data-ob="1"]').value === 'c' && q('[data-ob="0"]').value === 'a', 3000, 'the line as a slide');
      await key(q('[data-ot="1"]'), 'Tab', 0);
      await until(() => e.pres.slides.length === 1 && q('[data-ob="0"]').value === 'a\nb\n\tc', 3000, 'the slide joined');
      await key(q('[data-ot="0"]'), 'Enter', 3);
      await until(() => e.pres.slides.length === 2 && q('[data-ob="1"]').value.startsWith('a'), 3000, 'a slide from the title');
      await run('sl.normalView');
    }],
    // ───────────────────────── sections
    [G, 'sl.sectionUp', 'moves a section with its slides', async () => {
      const e = await parts(); await run('sl.sectionUp');
      expect(names(e) === 's2 s3 s0 s1 s4 s5' && secs(e) === 'B0 A2 C4' && e.slide.name === 's2', () => `${names(e)} · ${secs(e)}`);
    }],
    [G, 'sl.sectionDown', 'moves a section down', async () => {
      const e = await parts(); await run('sl.sectionDown');
      expect(names(e) === 's0 s1 s4 s5 s2 s3' && secs(e) === 'A0 C2 B4', () => `${names(e)} · ${secs(e)}`);
    }],
    [G, 'sl.deleteSectionSlides', 'deletes a section with its slides', async () => {
      const e = await parts(); await run('sl.deleteSectionSlides', { values: {} });
      expect(names(e) === 's0 s1 s4 s5' && secs(e) === 'A0 C2', () => `${names(e)} · ${secs(e)}`);
    }],
    [G, 'sl.dropSections', 'takes the sections away, the slides stay', async () => {
      const e = await parts(); await run('sl.dropSections');
      expect(e.pres.sections.length === 0 && e.pres.slides.length === 6, 'sections left');
    }],
    [G, 'sl.foldSections', 'folds every section in the list', async () => {
      await parts(); await run('sl.foldSections');
      expect(document.querySelectorAll('#left-panel .slide-thumb').length === 0 && document.querySelectorAll('#left-panel .slide-section-head').length === 3, 'slides still shown');
    }],
    [G, 'sl.unfoldSections', 'shows them again; a button folds one', async () => {
      await parts(); await run('sl.foldSections'); await run('sl.unfoldSections');
      expect(document.querySelectorAll('#left-panel .slide-thumb').length === 6, 'slides missing');
      await click(document.querySelector('#left-panel [data-act="fold:A"]'));
      expect(document.querySelectorAll('#left-panel .slide-thumb').length === 4, 'the section is not folded');
    }],
    // ───────────────────────── objects
    [G, 'sl.objects', 'lists the objects: pick, hide, rename, reorder; a hidden object is kept in the files', async () => {
      const e = await deck(); const a = shape(e, { name: 'Alpha' }); const b = shape(e, { x: 400, name: 'Beta' });
      await run('sl.objects');
      const rows = () => [...document.querySelectorAll('#right-panel [data-obj]')];
      expect(rows().map((r) => r.textContent.trim()).join() === 'Beta,Alpha', () => rows().map((r) => r.textContent.trim()).join());
      await click(rows()[1].querySelector('[data-obj-pick]'));
      expect(e.selection.join() === a.id, 'not picked');
      await until(() => rows()[1]?.classList.contains('active'), 2000, 'the row marked');
      rows()[1].querySelector('.obj-name').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await settle();
      const input = document.querySelector('#right-panel .obj-edit'); input.value = 'First';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
      expect(e.find(a.id).name === 'First', 'not renamed');
      app().kindOf?.('slide');
      await click(document.querySelector('#right-panel [data-act="objUp"]'));
      expect(e.slide.elements.map((x) => x.id).join() === [b.id, a.id].join(), 'not in front');
      await click(rows()[0].querySelector('[data-obj-eye]'));
      expect(e.find(a.id).invisible && !e.canvas.querySelector(`[data-id="${a.id}"]`), () => JSON.stringify([e.slide.elements.map((x) => [x.id, x.name, x.invisible]), a.id, rows().map((r) => r.outerHTML.slice(0, 200)), e.canvas.innerHTML.slice(0, 900)]));
      await same((x) => x.slides[0].elements.some((q) => q.invisible) || JSON.stringify(x.slides[0].elements.map((q) => [q.name, q.invisible])), 'the hidden object');
      await click(document.querySelector('#right-panel [data-act="objShowAll"]'));
      expect(!e.find(a.id).invisible, 'not shown again');
    }],
    // ───────────────────────── views
    [G, 'sl.notesView', 'shows the notes page; notes typed and formatted there are kept in the files', async () => {
      const e = await named(2); e.change('test', () => { e.slide.notes = 'say hello'; });
      await run('sl.notesView');
      const box = e.viewEl.querySelector('[data-notes-text]');
      expect(box?.textContent.includes('say hello') && e.viewEl.querySelector('.np-slide .sp-slide'), 'no notes page');
      box.focus(); await settle();
      const range = document.createRange(); range.selectNodeContents(box); const s = getSelection(); s.removeAllRanges(); s.addRange(range);
      await run('sl.bold');
      e.finishEditing(); await settle();
      expect(e.pres.slides[0].notes === 'say hello' && e.pres.slides[0].notesBody.paragraphs[0].runs[0].bold, () => JSON.stringify(e.pres.slides[0].notesBody));
      e.go(1); await settle();
      expect(!e.viewEl.textContent.includes('say hello'), 'the other slide shows the same notes');
      await run('sl.notesView');
      expect(e.view === 'normal', 'the view stayed');
      await same((x) => (x.slides[0].notes === 'say hello' && x.slides[0].notesBody?.paragraphs[0].runs[0].bold === true) || x.slides[0].notesBody || x.slides[0].notes, 'the formatted notes');
    }],
    [G, 'sl.ruler', 'shows rulers in centimetres with the selection marked', async () => {
      const e = await deck(); shape(e); await run('sl.ruler');
      const [a, b] = e.el.querySelectorAll('.slide-ruler');
      expect(!a.hidden && !b.hidden && a.querySelector('.rl-sel') && a.querySelectorAll('text').length > 5, 'no ruler');
      const on = a.querySelector('.rl-on'); const fr = e.frame.getBoundingClientRect(); const st = e.stage.getBoundingClientRect();
      expect(near(Number(on.getAttribute('x')), fr.left - st.left, 1.5) && near(Number(on.getAttribute('width')), fr.width, 1.5), 'the ruler does not fit the slide');
      await run('sl.ruler'); expect(a.hidden, 'still there');
    }],
    [G, 'sl.gridOptions', 'sets the spacing of the grid and what to snap to', async () => {
      const e = await deck(); shape(e, { x: 100, y: 100, w: 50, h: 50 });
      await run('sl.gridOptions', { values: { spacing: 2.54, showGrid: true, snapGrid: true, snapObjects: false, smart: true } });
      expect(e.showGrid && e.snapTargets(new Set()).xs.includes(72) && !e.snapTargets(new Set()).xs.includes(125), () => e.snapTargets(new Set()).xs.join());
      await run('sl.gridOptions', { values: { spacing: 0.5, showGrid: false, snapGrid: true, snapObjects: true, smart: true } });
      expect(e.snapTargets(new Set()).xs.includes(125), 'objects are not snapped to');
    }],
    [G, 'sl.smartGuides', 'turns the lines shown while dragging off and on', async () => {
      await deck(); const was = app().commands['sl.smartGuides'].checked(); await run('sl.smartGuides');
      expect(app().commands['sl.smartGuides'].checked() !== was, 'no change'); await run('sl.smartGuides');
    }],
    [G, 'sl.toneGray', 'shows the slides in grey', async () => {
      const e = await deck(); await run('sl.toneGray');
      expect(getComputedStyle(e.canvas.querySelector('.sp-slide')).filter.includes('grayscale'), 'not grey'); await run('sl.toneColor');
    }],
    [G, 'sl.toneBw', 'shows the slides in black and white', async () => {
      const e = await deck(); shape(e); await run('sl.toneBw');
      expect(getComputedStyle(e.canvas.querySelector('.sp-shape path')).fill === 'rgb(255, 255, 255)', () => getComputedStyle(e.canvas.querySelector('.sp-shape path')).fill); await run('sl.toneColor');
    }],
    [G, 'sl.toneColor', 'goes back to colour', async () => {
      const e = await deck(); await run('sl.toneBw'); await run('sl.toneColor');
      expect(!/tone-/.test(e.el.className), () => e.el.className);
    }],
    // ───────────────────────── printed pages
    [G, 'sl.notesMaster', 'header, footer, date and direction of notes pages; kept in the files', async () => {
      const e = await named(2); e.change('test', () => { e.pres.slides[0].notes = Array.from({ length: 90 }, (_, i) => `line ${i}`).join('\n'); });
      await run('sl.notesMaster', { values: { header: 'Head', footer: 'Foot', date: true, dateText: '1 May', number: true, landscape: false, color: '#ffffee' } });
      const p = await run('sl.printOptions', { values: { what: 'notes' }, keep: true });
      expect(p.pages.length > 2 && p.pages[0].includes('Head') && p.pages[0].includes('1 May') && p.pages.some((x) => x.includes('line 89')) && near(p.width, 210), () => `${p.pages.length} pages, ${p.width}`);
      await same((x) => (x.notesMaster?.header === 'Head' && x.notesMaster.footer === 'Foot' && x.notesMaster.date === true) || JSON.stringify(x.notesMaster ?? null), 'the notes master');
    }],
    [G, 'sl.handoutMaster', 'sets handout pages; kept in the files', async () => {
      await named(5);
      await run('sl.handoutMaster', { values: { header: 'Top', footer: 'Low', date: false, dateText: '', number: true, landscape: true, per: 4, color: '' } });
      const p = await run('sl.printOptions', { values: { what: 'handouts' }, keep: true });
      expect(p.pages.length === 2 && p.pages[0].includes('Top') && p.width > p.height, () => `${p.pages.length} ${p.width}`);
      await same((x) => (x.handoutMaster?.header === 'Top' && x.handoutMaster.per === 4) || JSON.stringify(x.handoutMaster ?? null), 'the handout master');
    }],
    [G, 'sl.printOptions', 'prints a range, hidden slides or not, frames, tones and the outline', async () => {
      const e = await named(6); e.change('test', () => { e.pres.slides[3].hidden = true; e.pres.slides[0].elements.find((x) => x.placeholder === 'title').text.paragraphs[0].runs = [{ text: 'Opening' }]; });
      const plan = (values) => run('sl.printOptions', { values, keep: true });
      expect((await plan({ what: 'slides', range: '1,3-5' })).pages.length === 3, 'the range or the hidden slide');
      const all = await plan({ what: 'slides', range: '3-', hidden: true, frame: true, tone: 'gray' });
      expect(all.pages.length === 4 && all.html.includes('class="tone-gray"') && all.pages[0].includes('outline:'), () => `${all.pages.length}`);
      const out = await plan({ what: 'outline' });
      expect(out.pages.length === 1 && out.pages[0].includes('Opening'), () => out.pages.join().slice(0, 300));
      const down = await plan({ what: 'handouts', per: 6, order: 'down', hidden: true });
      expect(down.pages[0].split('"handout-item"').length === 7, 'not six a page');
      void [textOf, reopen, ed];
    }],
  ];
}
