// The PDF editor: ways of looking at a file, the comment tools with their list, answers and files,
// redaction, and whole pages (size, order, labels, watermarks, several on a sheet, printing).
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, officeExec, dialogBox, press, fill, fakeSave, fakeOpen, pngFile, closeOffice, textPdf, WEB } = h;
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const ed = () => app().activeEditor('pdf');
  const TEXTS = ['Alpha page one\nbeta gamma', 'Second page delta\nalpha again', 'Third page omega'];
  async function open(texts = TEXTS, name = 'check.pdf') {
    await closeOffice('pdf');
    await app().openOfficeBytes(name, Array.isArray(texts) ? textPdf(texts) : texts);
    const e = await until(() => ed(), 5000, 'the PDF editor');
    await until(() => e.pagesEl.querySelector('.pdf-img[src]'), 8000, 'the first page drawn');
    return e;
  }
  const text = async () => core('pdf.toText', { id: ed().doc.id });
  const notes = async (page) => core('pdf.annots', { id: ed().doc.id, page });
  const on = (id) => Boolean(app().commands[id].checked());
  const left = () => document.querySelector('#left-panel');
  const right = () => document.querySelector('#right-panel');

  /** The pointer pressed at one point of a page, moved to another and let go (points, page space). */
  async function drag(e, page, from, to, { target = null } = {}) {
    const node = e.pagesEl.children[page];
    const box = node.getBoundingClientRect();
    const at = ([x, y]) => ({ clientX: box.left + x * e.scale, clientY: box.top + y * e.scale, bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' });
    const el = target ?? document.elementFromPoint(at(from).clientX, at(from).clientY)?.closest('.pdf-page') ?? node;
    el.dispatchEvent(new PointerEvent('pointerdown', { ...at(from), buttons: 1 }));
    if (to) {
      const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      for (const p of [mid, to]) window.dispatchEvent(new PointerEvent('pointermove', { ...at(p), buttons: 1 }));
    }
    window.dispatchEvent(new PointerEvent('pointerup', at(to ?? from)));
    await settle();
  }
  const click = (e, page, at) => drag(e, page, at, null);
  async function selectWords(e, page, words) {
    const span = await until(() => [...e.pagesEl.children[page].querySelectorAll('.pdf-text span')].find((s) => s.textContent.includes(words)), 5000, `the text "${words}"`);
    const at = span.textContent.indexOf(words);
    const range = document.createRange();
    range.setStart(span.firstChild, at); range.setEnd(span.firstChild, at + words.length);
    getSelection().removeAllRanges(); getSelection().addRange(range);
    return span;
  }
  const tool = (id, what, draw, want) => ['pdf', `pdf.tool.${id}`, what, async () => {
    const e = await open();
    await exec(`pdf.tool.${id}`);
    expect(e.tool === id && e.el.dataset.tool === id, () => `tool ${e.tool}`);
    await draw(e);
    const a = await until(async () => (await notes(0)).find(want), 4000, `the ${id}`);
    e.setTool('select');
    return a;
  }];
  const closeForm = async () => { const box = await dialogBox(); press(box, 'ok'); await settle(); };
  const folder = async (fn) => {
    // The browser has no folders: what would be saved is caught as downloads.
    const made = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function go() { if (this.download) made.push({ name: this.download, href: this.href }); else click.call(this); };
    try { await fn(made); } finally { HTMLAnchorElement.prototype.click = click; }
  };
  const mm = (v) => (v * 25.4) / 72;

  return [
    // ── views
    ['pdf', 'pdf.view.single', 'shows one page at a time', async () => {
      const e = await open();
      await exec('pdf.view.single');
      const shown = () => [...e.pagesEl.children].filter((n) => !n.hidden).map((n) => Number(n.dataset.page));
      expect(on('pdf.view.single') && shown().join() === '0', () => shown().join());
      await exec('pdf.nextPage');
      expect(shown().join() === '1', () => shown().join());
      await until(() => e.pagesEl.children[1].querySelector('.pdf-img[src]'), 5000, 'the second page drawn');
    }],
    ['pdf', 'pdf.view.two', 'shows two pages side by side', async () => {
      const e = await open();
      await exec('pdf.view.two');
      const [a, b, c] = [...e.pagesEl.children];
      expect(!a.hidden && !b.hidden && c.hidden && Math.abs(a.offsetTop - b.offsetTop) < 2 && b.offsetLeft > a.offsetLeft + a.offsetWidth, () => `${a.offsetLeft} ${b.offsetLeft} ${c.hidden}`);
    }],
    ['pdf', 'pdf.view.cover', 'puts the first page alone, as a cover', async () => {
      const e = ed() ?? await open();
      await exec('pdf.view.twoScroll');
      await exec('pdf.view.cover');
      const [a, b, c] = [...e.pagesEl.children];
      expect(on('pdf.view.cover') && a.offsetTop < b.offsetTop && Math.abs(b.offsetTop - c.offsetTop) < 2, () => `${a.offsetTop} ${b.offsetTop} ${c.offsetTop}`);
      await exec('pdf.view.cover');
    }],
    ['pdf', 'pdf.view.twoScroll', 'two pages beside each other, all in one scroll', async () => {
      const e = ed() ?? await open();
      await exec('pdf.view.twoScroll');
      expect(on('pdf.view.twoScroll') && [...e.pagesEl.children].every((n) => !n.hidden) && e.pagesEl.children[2].offsetTop > e.pagesEl.children[0].offsetTop, 'not two columns');
    }],
    ['pdf', 'pdf.view.scroll', 'goes back to one page under the other', async () => {
      const e = ed() ?? await open();
      await exec('pdf.view.scroll');
      expect(on('pdf.view.scroll') && e.pagesEl.children[1].offsetTop > e.pagesEl.children[0].offsetTop + 100, 'not one column');
    }],
    ['pdf', 'pdf.present', 'shows the pages full screen and turns them with the keys', async () => {
      const e = await open();
      await exec('pdf.present');
      const el = await until(() => document.querySelector('.pdf-present img')?.closest('.pdf-present'), 8000, 'the presentation');
      const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      key('ArrowRight'); key('ArrowRight');
      expect(el.dataset.page === '2', () => `page ${el.dataset.page}`);
      key('Escape');
      expect(!document.querySelector('.pdf-present') && e.page === 2, () => `page ${e.page}`);
    }],
    ['pdf', 'pdf.reading', 'sets the text as one column to read', async () => {
      const e = await open();
      await exec('pdf.reading');
      const frame = await until(() => e.el.querySelector('.pdf-reading iframe'), 5000, 'the reading view');
      await until(() => /Alpha page one[\s\S]*Second page delta/.test(frame.contentDocument?.body?.textContent ?? ''), 5000, 'the text');
      expect(!frame.sandbox.contains('allow-scripts'), 'scripts may run');
      e.el.querySelector('[data-read="bigger"]').click();
      expect(e.el.querySelector('.pdf-reading output').textContent === '110%', 'not larger');
      await exec('pdf.reading');
      expect(!e.el.querySelector('.pdf-reading'), 'still open');
    }],
    ['pdf', 'pdf.splitView', 'shows the file twice, each view with its own place', async () => {
      const e = await open();
      await exec('pdf.splitView');
      const pane = await until(() => e.el.querySelector('.pdf-split img[src]')?.closest('.pdf-split'), 8000, 'the second view drawn');
      const [one, two] = [e.scroll.getBoundingClientRect(), pane.getBoundingClientRect()];
      expect(Math.abs(one.width - two.width) < 12 && two.left >= one.right - 2 && one.height > 200 && Math.abs(one.bottom - two.bottom) < 4, () => JSON.stringify([one, two]));
      await exec('pdf.insertBlank');
      expect(pane.querySelectorAll('.pdf-split-page').length === 4, 'the second view did not follow the change');
      await exec('pdf.splitView');
      expect(!e.el.querySelector('.pdf-split'), 'still open');
    }],
    ['pdf', 'pdf.readAloud', 'reads the page, marking the paragraph being read', async () => {
      const e = await open();
      const real = globalThis.speechSynthesis;
      const said = [];
      const fake = { speak: (u) => { said.push(u.text); fake.now = u; }, cancel: () => {}, getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {}, pause: () => {}, resume: () => {}, speaking: false };
      Object.defineProperty(globalThis, 'speechSynthesis', { value: fake, configurable: true });
      try {
        const done = app().commands['pdf.readAloud'].run();
        await until(() => said.length && e.pagesEl.querySelector('.pdf-speaking'), 5000, 'the first paragraph read and marked');
        expect(/Alpha/.test(said[0]), () => said[0]);
        e.drawAnnots(e.page);
        expect(e.pagesEl.querySelector('.pdf-speaking'), 'the mark is gone when the page is drawn again');
        await exec('pdf.readAloud');
        fake.now?.onend?.();
        await Promise.race([done, new Promise((r) => { setTimeout(r, 1500); })]);
        expect(!on('pdf.readAloud') && !e.pagesEl.querySelector('.pdf-speaking'), 'still reading');
      } finally { Object.defineProperty(globalThis, 'speechSynthesis', { value: real, configurable: true }); }
    }],
    ...[['sepia', 'sepia'], ['dark', 'dark'], ['white', '']].map(([id, value]) => ['pdf', `pdf.paper.${id}`, `${id} paper`, async () => {
      const e = ed() ?? await open();
      await exec(`pdf.paper.${id}`);
      expect(e.el.dataset.paper === value && on(`pdf.paper.${id}`), () => `paper "${e.el.dataset.paper}"`);
    }]),
    ['pdf', 'pdf.back', 'goes back to the place a jump came from', async () => {
      const e = await open();
      e.go(2);
      await exec('pdf.back');
      expect(e.page === 0, () => `page ${e.page}`);
    }],
    ['pdf', 'pdf.forth', 'and forward again', async () => {
      const e = ed();
      if (!e.forth?.length) { e.go(2); await exec('pdf.back'); }
      await exec('pdf.forth');
      expect(e.page === 2, () => `page ${e.page}`);
    }],
    ['pdf', 'pdf.spelling', 'finds the misspelt words of the comments and changes the chosen ones', async () => {
      const e = await open();
      await e.edit('annot', [{ op: 'addAnnot', annot: { id: 'n1', type: 'text', page: 0, rect: [100, 100, 20, 20], contents: 'Teh quick note is fine.' } }]);
      await settle();
      const issues = await app().commands['pdf.spelling'].run(null, { quiet: true });
      const at = issues.findIndex((x) => x.word === 'Teh');
      expect(at >= 0, () => `Teh found: ${JSON.stringify(issues)}`);
      expect(!issues.some((x) => ['quick', 'note', 'fine'].includes(x.word)), 'the right words are left alone');
      await app().commands['pdf.spelling'].run(null, { changes: [[at, 'The']] });
      await settle();
      e.annotsLoaded = -1;
      await e.loadAllAnnots();
      const note = [...e.annots.values()].flat().find((a) => a.id === 'n1' || a.contents?.includes('quick note'));
      expect(note?.contents === 'The quick note is fine.', () => `changed: ${note?.contents}`);
    }],
    ['pdf', 'pdf.tool.select', 'a click on a link goes to its page; an address is asked about first', async () => {
      const e = await open();
      await e.edit('annot', [{ op: 'addAnnot', annot: { id: 'l1', type: 'link', page: 0, rect: [300, 300, 100, 20], dest: 2 } }, { op: 'addAnnot', annot: { id: 'l2', type: 'link', page: 0, rect: [300, 400, 100, 20], uri: 'https://example.com/x' } }]);
      await until(() => (e.annots.get(0) ?? []).length === 2, 4000, 'the links');
      await click(e, 0, [340, 410]);
      const box = await dialogBox();
      expect(box.textContent.includes('https://example.com/x'), 'the address is not shown');
      press(box, 'cancel');
      await settle();
      await click(e, 0, [340, 310]);
      expect(e.page === 2, () => `page ${e.page}`);
    }, WEB],

    // ── comment tools
    tool('polygon', 'draws a polygon corner by corner', async (e) => { for (const p of [[100, 300], [200, 300], [200, 380]]) await click(e, 0, p); e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, (a) => a.type === 'polygon' && a.points[0].length === 3),
    tool('polyLine', 'draws connected lines', async (e) => { for (const p of [[100, 300], [200, 340], [260, 300]]) await click(e, 0, p); e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, (a) => a.type === 'polyLine' && a.points[0].length === 3),
    tool('cloud', 'draws a cloud', async (e) => { for (const p of [[100, 300], [220, 300], [220, 400], [100, 400]]) await click(e, 0, p); e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, (a) => a.type === 'polygon' && a.cloud),
    tool('measure', 'measures a distance', (e) => drag(e, 0, [100, 300], [172, 300]), (a) => a.measure && /25\.4 mm/.test(a.contents)),
    tool('measureArea', 'measures an area', async (e) => { for (const p of [[100, 300], [172, 300], [172, 372], [100, 372]]) await click(e, 0, p); e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, (a) => /645(\.\d+)? mm²/.test(a.contents ?? '')),
    ['pdf', 'pdf.tool.callout', 'puts a box with a line to the place it is about', async () => {
      const e = await open();
      await exec('pdf.tool.callout');
      const drawn = drag(e, 0, [100, 300], [260, 360]);
      const box = await dialogBox('office');
      box.querySelector('textarea').value = 'Look here';
      press(box, 'ok');
      await drawn;
      const a = await until(async () => (await notes(0)).find((x) => x.contents === 'Look here'), 4000, 'the callout');
      expect(a.type === 'freeText' && a.callout?.length >= 2, () => JSON.stringify(a));
      e.setTool('select');
    }, WEB],
    ['pdf', 'pdf.tool.caret', 'marks where text is to go in', async () => {
      const e = await open();
      await exec('pdf.tool.caret');
      await selectWords(e, 0, 'Alpha');
      e.scroll.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      e.markSelection('caret');
      await closeForm();
      await until(async () => (await notes(0)).some((a) => a.type === 'caret'), 4000, 'the mark');
      e.setTool('select');
    }, WEB],
    ['pdf', 'pdf.tool.replaceText', 'strikes words out and marks what comes instead', async () => {
      const e = await open();
      await exec('pdf.tool.replaceText');
      await selectWords(e, 0, 'beta');
      e.markSelection('replaceText');
      const box = await dialogBox('office');
      box.querySelector('textarea').value = 'zeta';
      press(box, 'ok');
      await until(async () => { const l = await notes(0); return l.some((a) => a.type === 'caret' && a.contents === 'zeta') && l.some((a) => a.type === 'strikeout' && a.group); }, 4000, 'both marks');
      e.setTool('select');
    }, WEB],
    ['pdf', 'pdf.tool.redactText', 'marks selected words for redaction', async () => {
      const e = await open();
      await exec('pdf.tool.redactText');
      await selectWords(e, 0, 'beta');
      e.markSelection('redactText');
      await until(async () => (await notes(0)).some((a) => a.type === 'redact'), 4000, 'the mark');
      expect((await text())[0].includes('beta'), 'the text went before it was applied');
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.attachNote', 'pins a file to the page', async () => {
      const e = await open();
      await exec('pdf.tool.attachNote');
      fakeOpen([new File(['pinned words'], 'pinned.txt', { type: 'text/plain' })]);
      await click(e, 0, [200, 300]);
      await until(async () => (await notes(0)).some((a) => a.type === 'file'), 5000, 'the pinned file');
      const list = await core('pdf.attachments', { id: e.doc.id });
      expect(list[0].name === 'pinned.txt' && list[0].page === 0, () => JSON.stringify(list));
    }, WEB],

    // ── answers, list, files
    ['pdf', 'pdf.replyAnnot', 'answers a note', async () => {
      const e = await open();
      await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 20, 20], contents: 'a question' });
      await officeExec('pdf.replyAnnot', { values: { text: 'an answer' } });
      const list = await notes(0);
      const q = list.find((a) => a.contents === 'a question');
      expect(list.some((a) => a.replyTo === q.id && a.contents === 'an answer'), () => JSON.stringify(list));
      await until(() => right().textContent.includes('an answer'), 3000, 'the answer in the panel');
    }, WEB],
    ['pdf', 'pdf.noteState', 'marks a note as accepted', async () => {
      const e = await open();
      await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 20, 20], contents: 'a question' });
      await officeExec('pdf.noteState', { menu: 0 });
      await until(async () => (await notes(0)).some((a) => a.state === 'Accepted'), 4000, 'the state');
      const words = (await mod('/src/i18n.js')).t('pdf.state.Accepted');
      app().kinds.pdf.onAct('tab'); // nothing to do: an act no part knows is ignored
      app().panelTab?.('left', 'annots');
      expect(words.length > 0, 'no word for the state');
    }, WEB],
    ['pdf', 'pdf.exportNotes', 'writes the comments as a file', async () => {
      const e = await open();
      await e.addAnnot({ page: 1, type: 'text', rect: [100, 100, 20, 20], contents: 'travels' });
      const save = fakeSave();
      try {
        await officeExec('pdf.exportNotes', { values: { format: 'xfdf' } });
        const f = await until(() => save.saved[0], 4000, 'the file');
        const xml = new TextDecoder().decode(save.bytes(f));
        expect(f.name.endsWith('.xfdf') && xml.includes('travels') && /page="1"/.test(xml), xml);
        globalThis.__notesFile = xml;
      } finally { save.restore(); }
    }, WEB],
    ['pdf', 'pdf.importNotes', 'reads them into another copy', async () => {
      const e = await open();
      fakeOpen([new File([globalThis.__notesFile ?? ''], 'notes.xfdf', { type: 'text/xml' })]);
      await exec('pdf.importNotes');
      await until(async () => (await core('pdf.annots', { id: e.doc.id, page: 1 })).some((a) => a.contents === 'travels'), 4000, 'the comment');
      await until(() => left().textContent.includes('travels'), 4000, 'the comment in the list');
      delete globalThis.__notesFile;
    }, WEB],
    ['pdf', 'pdf.noteSummary', 'makes a page that lists the comments', async () => {
      const e = await open();
      await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 20, 20], contents: 'first remark' });
      await e.addAnnot({ page: 2, type: 'square', rect: [100, 100, 60, 40], contents: 'second remark' });
      await exec('pdf.noteSummary');
      await until(() => app().view()?.body.textContent.includes('second remark') && app().view().body.querySelector('table'), 8000, 'the summary');
    }],
    ['pdf', 'pdf.flattenNotes', 'makes the comments part of the pages', async () => {
      const e = await open();
      await e.addAnnot({ page: 0, type: 'freeText', rect: [100, 300, 200, 30], contents: 'Flat remark', fontSize: 14, color: '#000000' });
      await officeExec('pdf.flattenNotes', { values: true });
      expect(!(await notes(0)).length && (await text())[0].includes('Flat remark'), 'not in the page');
    }, WEB],
    ['pdf', 'pdf.deleteNotes', 'removes every comment', async () => {
      const e = await open();
      await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 20, 20], contents: 'one' });
      await e.addAnnot({ page: 1, type: 'text', rect: [100, 100, 20, 20], contents: 'two' });
      await officeExec('pdf.deleteNotes', { values: true });
      expect(!(await notes(0)).length && !(await notes(1)).length, 'comments left');
    }, WEB],
    ['pdf', 'pdf.measureScale', 'measures in the scale of the drawing', async () => {
      const e = await open();
      await officeExec('pdf.measureScale', { values: { paper: 1, real: 0.1, unit: 'm' } });
      e.setTool('measure');
      await drag(e, 0, [100, 300], [172, 300]);
      await until(async () => (await notes(0)).some((a) => /2\.54 m$/.test(a.contents)), 4000, 'the real length');
      e.setTool('select');
      await officeExec('pdf.measureScale', { values: { paper: 1, real: 1, unit: 'mm' } });
    }, WEB],
    ['pdf', 'pdf.ownStamp', 'stamps words of one’s own', async () => {
      const e = await open();
      const kept = localStorage.getItem('myomnidocs.pdf.stamps');
      try {
        await officeExec('pdf.ownStamp', { values: { text: 'CHECKED' } });
        expect(e.tool === 'stamp', () => `tool ${e.tool}`);
        await click(e, 0, [300, 300]);
        await until(async () => (await notes(0)).some((a) => a.type === 'stamp' && a.contents === 'CHECKED'), 4000, 'the stamp');
      } finally { if (kept === null) localStorage.removeItem('myomnidocs.pdf.stamps'); else localStorage.setItem('myomnidocs.pdf.stamps', kept); e.setTool('select'); }
    }, WEB],

    // ── redaction
    ['pdf', 'pdf.redactSearch', 'marks every place the words stand', async () => {
      const e = await open();
      await officeExec('pdf.redactSearch', { values: { words: 'alpha' } });
      const all = await core('pdf.annots', { id: e.doc.id });
      expect(all.filter((a) => a.type === 'redact').length === 2, () => JSON.stringify(all));
    }, WEB],
    ['pdf', 'pdf.redactSearch', 'marks what a pattern finds, and says when the pattern is wrong', async () => {
      const e = await open();
      await officeExec('pdf.redactSearch', { values: { what: 'regex', words: 'a(lph|mm)a\\b' } });
      const marks = async () => (await core('pdf.annots', { id: e.doc.id })).filter((a) => a.type === 'redact').length;
      expect(await marks() === 3, await marks());
      await officeExec('pdf.redactSearch', { values: { what: 'regex', words: '(' } });
      expect(await marks() === 3, 'a wrong pattern marked something');
    }, WEB],
    ['pdf', 'find', 'finds with a regular expression', async () => {
      const e = await open();
      await officeExec('find', { values: { query: 'a[lp]+ha', regex: true } });
      expect(e.found.length === 2 && e.foundIndex === 0, () => JSON.stringify(e.found));
      await officeExec('find', { values: { query: 'a[lp]+ha' } });
      expect(!e.found.length, 'a plain search took the words as a pattern');
    }, WEB],
    ['pdf', 'pdf.applyRedactions', 'takes what is marked out of the file', async () => {
      const e = await open();
      const [f] = await core('pdf.search', { id: e.doc.id, query: 'beta' });
      await e.edit('redactMark', [{ op: 'addAnnot', annot: e.stampOf({ type: 'redact', page: 0, rect: f.rects[0], color: '#e53935', fill: '#000000' }) }]);
      await officeExec('pdf.applyRedactions', { values: true });
      const now = await text();
      expect(!now[0].includes('beta') && now[0].includes('gamma') && now[0].includes('Alpha'), () => JSON.stringify(now));
      expect(!atob(await core('pdf.bytes', { id: e.doc.id })).includes('beta'), 'the word is still in the file');
      expect(!(await notes(0)).length, 'the mark stayed');
    }, WEB],
    ['pdf', 'pdf.redactPages', 'marks whole pages', async () => {
      const e = await open();
      await officeExec('pdf.redactPages', { values: { pages: '2-3' } });
      const all = await core('pdf.annots', { id: e.doc.id });
      expect(all.length === 2 && all.every((a) => a.type === 'redact' && a.rect[2] > 590), () => JSON.stringify(all));
    }, WEB],

    // ── pages
    ['pdf', 'pdf.deletePage', '"Cancel" keeps the page', async () => {
      const e = await open();
      const done = exec('pdf.deletePage');
      press(await dialogBox(), 'cancel');
      await done;
      expect(e.pageCount === 3, () => `${e.pageCount} pages`);
    }, WEB],
    ['pdf', 'pdf.resizePages', 'sets the pages on another paper', async () => {
      await open();
      await officeExec('pdf.resizePages', { values: { paper: 'A5', width: 148, height: 210 } });
      const p = ed().doc.pages;
      expect(p.every((q) => Math.abs(mm(q.width) - 148) < 1 && Math.abs(mm(q.height) - 210) < 1), () => JSON.stringify(p));
      expect((await text())[0].includes('Alpha page one'), 'text lost');
    }, WEB],
    ['pdf', 'pdf.replacePages', 'puts another file’s page in place of one', async () => {
      const e = await open();
      fakeOpen([new File([Uint8Array.from(atob(textPdf(['Fresh page'])), (c) => c.charCodeAt(0))], 'new.pdf', { type: 'application/pdf' })]);
      await officeExec('pdf.replacePages', { values: { pages: '2', from: '1' } });
      const now = await text();
      expect(e.pageCount === 3 && now[1].includes('Fresh page') && now[2].includes('Third'), () => JSON.stringify(now));
    }, WEB],
    ['pdf', 'pdf.reversePages', 'turns the order of the pages round', async () => {
      await open();
      await exec('pdf.reversePages');
      const now = await text();
      expect(now[0].includes('Third') && now[2].includes('Alpha'), () => JSON.stringify(now));
    }],
    ['pdf', 'pdf.tool.cropBox', 'crops the page to the box drawn', async () => {
      const e = await open();
      await exec('pdf.tool.cropBox');
      const drawn = drag(e, 0, [50, 40], [400, 240]);
      press(await dialogBox(), 'yes');
      await drawn;
      await until(() => Math.abs(e.doc.pages[0].width - 350) < 3 && Math.abs(e.doc.pages[0].height - 200) < 3, 4000, 'the cropped page');
    }, WEB],
    ['pdf', 'pdf.crop', 'trims the white margins by itself', async () => {
      const e = await open();
      await officeExec('pdf.crop', { values: { auto: true, pages: '1' } });
      const p = e.doc.pages[0];
      expect(p.width < 300 && p.height < 120, () => `${p.width} × ${p.height}`);
    }, WEB],
    ['pdf', 'pdf.pageLabels', 'numbers the pages i, ii, iii', async () => {
      const e = await open();
      await officeExec('pdf.pageLabels', { values: { page: 1, style: 'r', prefix: '', start: 1 } });
      expect(e.labelOf(2) === 'iii', () => e.labelOf(2));
      const box = document.querySelector('#pdf-page');
      box.value = 'ii';
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(e.page === 1, () => `page ${e.page}`);
    }, WEB],
    ['pdf', 'pdf.background', 'puts a colour behind the pages', async () => {
      const e = await open();
      await officeExec('pdf.background', { values: { what: 'color', color: '#ffe0b2' } });
      const have = await core('pdf.artifacts', { id: e.doc.id });
      expect(have.background === 3, () => JSON.stringify(have));
    }, WEB],
    ['pdf', 'pdf.removeMarks', 'takes the watermark out again, not the text', async () => {
      const e = await open();
      await e.edit('watermark', [{ op: 'watermark', text: 'DRAFT COPY', size: 50, color: '#c00000', opacity: 0.3, angle: 45 }]);
      expect((await text())[0].includes('DRAFT COPY'), 'no watermark');
      await officeExec('pdf.removeMarks', { values: true });
      const now = await text();
      expect(!now.join().includes('DRAFT') && now[0].includes('Alpha'), () => JSON.stringify(now));
    }, WEB],
    ['pdf', 'pdf.nup', 'sets four pages on a sheet', async () => {
      await open();
      await officeExec('pdf.nup', { values: { cols: 2, rows: 2 } });
      await until(() => ed()?.pageCount === 1, 6000, 'the new file');
      const now = await text();
      expect(/Alpha/.test(now[0]) && /Third/.test(now[0]), () => JSON.stringify(now));
    }, WEB],
    ['pdf', 'pdf.booklet', 'sets the pages as a booklet', async () => {
      await open();
      await officeExec('pdf.booklet', { values: { paper: 'A4' } });
      await until(() => ed()?.pageCount === 2, 6000, 'a sheet of two sides');
      expect(ed().doc.pages[0].width > ed().doc.pages[0].height && (await text())[0].includes('Alpha'), 'not a booklet');
    }, WEB],
    ['pdf', 'pdf.poster', 'spreads a page over several sheets', async () => {
      await open();
      await officeExec('pdf.poster', { values: { scale: 200, pages: '1' } });
      await until(() => ed()?.pageCount >= 4, 6000, 'the sheets');
    }, WEB],
    ['pdf', 'pdf.split', 'cuts the file at its bookmarks', async () => {
      const e = await open();
      await e.edit('outline', [{ op: 'setOutline', items: [{ title: 'One', page: 0, children: [] }, { title: 'Two', page: 1, children: [] }] }]);
      const before = app().state.docs.length;
      await officeExec('pdf.split', { values: { mode: 'outline' } });
      await until(() => app().state.docs.length === before + 2, 6000, 'two files');
      expect(app().state.docs.some((d) => /Two\.pdf$/.test(d.name)), () => app().state.docs.map((d) => d.name).join());
    }, WEB],
    ['pdf', 'pdf.exportImage', 'writes several pages as JPEG pictures', async () => {
      await open();
      await folder(async (made) => {
        await officeExec('pdf.exportImage', { values: { pages: '1-3', type: 'jpg', dpi: 72 } });
        expect(made.length === 3 && made.every((m) => m.name.endsWith('.jpg')), () => JSON.stringify(made));
      });
    }, WEB],
    ['pdf', 'pdf.printSetup', 'prepares two pages on a sheet for printing', async () => {
      const e = await open();
      const plan = await app().kinds.pdf.printPlan(e, { layout: '2x1', paper: 'A4', notes: 'none' });
      expect(plan.count === 2 && (plan.html.match(/<section/g) ?? []).length === 2 && plan.html.includes('data:image/png'), () => `${plan.count} sheets`);
      const odd = await app().kinds.pdf.printPlan(e, { odd: 'odd' });
      expect(odd.count === 2 && Math.abs(odd.width - 210) < 1, () => `${odd.count} pages ${odd.width}`);
      const done = exec('pdf.printSetup');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="layout"]') && box.querySelector('[data-field="notes"]'), 'choices missing');
      fill(box, { layout: 'booklet' });
      press(box, 'cancel');
      await done;
    }, WEB],
  ];
}
