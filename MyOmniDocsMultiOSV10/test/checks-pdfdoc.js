// The PDF editor: text set anew on the page, tables and pictures copied, form design and form data,
// bookmarks, attached files, layers, hidden data, accessibility, size, certificates, new files.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, officeExec, dialogBox, press, fill, fakeSave, fakeOpen, fakeClipboard, catchClipboardWrites, pngFile, closeOffice, textPdf, WEB } = h;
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
  const fields = async () => core('pdf.fields', { id: ed().doc.id });
  const left = () => document.querySelector('#left-panel');
  const right = () => document.querySelector('#right-panel');
  const b64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  const pngB64 = async () => { const b = new Uint8Array(await (await pngFile()).arrayBuffer()); return btoa(String.fromCharCode(...b)); };
  /** A page with a ruled table of 3 × 2 cells. */
  const tablePdf = () => {
    const rows = [['Name', 'Price'], ['Apple', '12'], ['Pear', '7']];
    let s = '0.8 w ';
    for (let r = 0; r <= 3; r += 1) s += `72 ${700 - r * 24} m 312 ${700 - r * 24} l S `;
    for (const x of [72, 192, 312]) s += `${x} 700 m ${x} 628 l S `;
    rows.forEach((row, r) => row.forEach((c, k) => { s += `BT /F1 12 Tf ${80 + k * 120} ${684 - r * 24} Td (${c}) Tj ET `; }));
    const data = atob(textPdf(['X']));
    const stream = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`;
    return btoa(data.replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => stream));
  };
  async function withPicture() {
    const e = await open();
    await e.edit('addImage', [{ op: 'addImage', page: 0, rect: [100, 300, 80, 60], data: await pngB64(), kind: 'png' }]);
    e.setTool('editImage');
    await e.pickImage({ page: 0, x: 130, y: 320 });
    expect(e.selectedImage, 'no picture picked');
    return e;
  }
  async function pointer(e, page, from, to, more = {}) {
    const node = e.pagesEl.children[page];
    const box = node.getBoundingClientRect();
    const at = ([x, y]) => ({ clientX: box.left + x * e.scale, clientY: box.top + y * e.scale, bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', ...more });
    node.dispatchEvent(new PointerEvent('pointerdown', { ...at(from), buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { ...at(to), buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', at(to)));
    await settle();
  }
  async function form() {
    const e = await open();
    await e.edit('addField', [
      { op: 'addField', type: 'text', page: 0, rect: [72, 300, 120, 20], name: 'Price' },
      { op: 'addField', type: 'text', page: 0, rect: [72, 330, 120, 20], name: 'Count' },
      { op: 'addField', type: 'text', page: 0, rect: [72, 360, 120, 20], name: 'Total' },
    ]);
    return e;
  }
  const type = async (name, value) => {
    const el = await until(() => ed().pagesEl.querySelector(`.pdf-field[data-field-name="${name}"]`), 4000, `the field ${name}`);
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  };
  const value = async (name) => (await fields()).find((f) => f.name === name)?.value;
  const act = async (panel, a) => { const b = await until(() => panel().querySelector(`[data-act="${a}"]`), 4000, `the button ${a}`); b.click(); await settle(); };
  const marks = async (items) => { const e = await open(); await e.edit('outline', [{ op: 'setOutline', items }]); await exec('pdf.parts'); app().panelTab?.('left', 'outline'); return e; };
  const three = () => ['One', 'Two', 'Three'].map((title, page) => ({ title, page, children: [] }));
  const pick = async (path) => { app().kinds.pdf.onAct(`mark:${path}`); await settle(); };
  const shape = (l) => (l ?? []).map((o) => (o.children?.length ? `${o.title}(${shape(o.children)})` : o.title)).join(' ');

  return [
    // ── text of the page
    ['pdf', 'pdf.tool.editText', 'a click opens the paragraph to type in; Ctrl+Enter writes it', async () => {
      const e = await open();
      await exec('pdf.tool.editText');
      const span = await until(() => [...e.pagesEl.children[0].querySelectorAll('.pdf-text span')].find((s) => s.textContent.includes('Alpha')), 5000, 'the text');
      const r = span.getBoundingClientRect();
      span.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + 4, clientY: r.top + r.height / 2 }));
      const body = await until(() => e.pagesEl.querySelector('.pdf-text-body'), 5000, 'the text box');
      expect(body.textContent.includes('Alpha page one'), () => body.textContent);
      const all = document.createRange(); all.selectNodeContents(body);
      getSelection().removeAllRanges(); getSelection().addRange(all);
      document.execCommand('insertText', false, 'Omega sentence');
      body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      await until(async () => { const now = (await text())[0]; return /Omega\s+sentence/.test(now) && !now.includes('Alpha page one'); }, 5000, 'the new text');
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.addText', 'writes new text where a box is drawn', async () => {
      const e = await open();
      await exec('pdf.tool.addText');
      await e.placeBox('addText', 0, [72, 500, 240, 20]);
      const body = await until(() => e.pagesEl.querySelector('.pdf-text-body'), 4000, 'the text box');
      body.focus();
      const all = document.createRange(); all.selectNodeContents(body);
      getSelection().removeAllRanges(); getSelection().addRange(all);
      document.execCommand('insertText', false, 'Added words');
      e.pagesEl.querySelector('[data-text="bold"]').click();
      e.pagesEl.querySelector('[data-text="ok"]').click();
      await until(async () => (await text())[0].includes('Added words'), 5000, 'the words in the page');
      expect(!e.pagesEl.querySelector('.pdf-text-box'), 'the box stayed');
    }],
    ['pdf', 'pdf.autoLinks', 'makes links of the addresses in the text', async () => {
      const e = await open(['See https://example.com/help for more']);
      await exec('pdf.autoLinks');
      const list = await core('pdf.annots', { id: e.doc.id, page: 0 });
      expect(list.some((a) => a.type === 'link' && a.uri === 'https://example.com/help'), () => JSON.stringify(list));
    }],
    ['pdf', 'pdf.copyTable', 'copies a table as a table', async () => {
      await open(tablePdf());
      const caught = catchClipboardWrites();
      const write = navigator.clipboard.writeText;
      try {
        await exec('pdf.copyTable');
        const item = caught.written[0];
        expect(/<table[\s\S]*<td[^>]*>Apple<\/td>/.test(item?.['text/html'] ?? '') && item['text/plain'].includes('Apple\t12'), () => JSON.stringify(caught.written));
      } finally { caught.restore(); navigator.clipboard.writeText = write; }
    }, WEB],
    ['pdf', 'pdf.tool.copyArea', 'copies a part of the page as a picture', async () => {
      const e = await open();
      const caught = catchClipboardWrites();
      try {
        await exec('pdf.tool.copyArea');
        await e.placeBox('copyArea', 0, [60, 60, 200, 60]);
        expect(caught.written[0]?.['image/png'] > 100, () => JSON.stringify(caught.written));
      } finally { caught.restore(); }
    }, WEB],

    // ── pictures of the page
    ['pdf', 'pdf.tool.editImage', 'pulls a picture to another place and size', async () => {
      const e = await withPicture();
      await pointer(e, 0, [130, 320], [230, 360]);
      await until(() => e.selectedImage && Math.abs(e.selectedImage.rect[0] - 200) < 2 && Math.abs(e.selectedImage.rect[1] - 340) < 2, 5000, 'the picture moved');
      const [x, y, w, hh] = e.selectedImage.rect;
      await pointer(e, 0, [x + w, y + hh], [x + w * 2, y + hh * 2]);
      await until(() => e.selectedImage && Math.abs(e.selectedImage.rect[2] - 160) < 3 && Math.abs(e.selectedImage.rect[3] - 120) < 3, 5000, 'the picture twice as large');
      e.setTool('select');
    }],
    ['pdf', 'pdf.turnImage', 'turns the picture a quarter', async () => {
      const e = await withPicture();
      await exec('pdf.turnImage');
      await until(() => e.selectedImage && Math.abs(e.selectedImage.rect[2] - 60) < 2 && Math.abs(e.selectedImage.rect[3] - 80) < 2, 5000, 'the picture turned');
      e.setTool('select');
    }],
    ['pdf', 'pdf.savePicture', 'saves the picture picked', async () => {
      await withPicture();
      const save = fakeSave();
      try {
        await exec('pdf.savePicture');
        const f = await until(() => save.saved[0], 4000, 'the file');
        expect(/\.(png|jpg)$/.test(f.name) && save.bytes(f).length > 60, f.name);
      } finally { save.restore(); }
    }, WEB],
    ['pdf', 'pdf.copyPicture', 'copies the picture picked', async () => {
      await withPicture();
      const caught = catchClipboardWrites();
      try { await exec('pdf.copyPicture'); expect(caught.written[0]?.['image/png'] > 50, () => JSON.stringify(caught.written)); } finally { caught.restore(); }
    }, WEB],
    ['pdf', 'pdf.allPictures', 'saves every picture of the file', async () => {
      await withPicture();
      const made = [];
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function go() { if (this.download) made.push(this.download); else click.call(this); };
      try { await exec('pdf.allPictures'); } finally { HTMLAnchorElement.prototype.click = click; }
      expect(made.length === 1, () => JSON.stringify(made));
    }, WEB],

    // ── forms
    ['pdf', 'pdf.tool.pushButton', 'draws a push button', async () => {
      const e = await open();
      await exec('pdf.tool.pushButton');
      await e.placeBox('pushButton', 0, [72, 300, 90, 24]);
      expect((await fields())[0]?.type === 'push', 'no button');
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.fieldDesign', 'pulls a field to another place', async () => {
      const e = await form();
      await exec('pdf.tool.fieldDesign');
      const el = await until(() => e.pagesEl.querySelector('.pdf-field[data-field-name="Price"]'), 4000, 'the field');
      const r = el.getBoundingClientRect();
      const at = (x, y) => ({ clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, pointerId: 1 });
      el.dispatchEvent(new PointerEvent('pointerdown', at(r.left + 8, r.top + 5)));
      window.dispatchEvent(new PointerEvent('pointermove', at(r.left + 8 + 50 * e.scale, r.top + 5)));
      window.dispatchEvent(new PointerEvent('pointerup', at(r.left + 8 + 50 * e.scale, r.top + 5)));
      await until(async () => Math.abs((await fields()).find((f) => f.name === 'Price').widgets[0].rect[0] - 122) < 2, 4000, 'the field moved');
      e.setTool('select');
    }],
    ['pdf', 'pdf.fieldProps', 'a field calculates from others, and refuses what is out of range', async () => {
      const e = await form();
      e.selectedField = 'Total';
      await officeExec('pdf.fieldProps', { values: { calc: 'product', calcFields: 'Price\nCount', format: 'number', decimals: 2 } });
      e.selectedField = 'Count';
      await officeExec('pdf.fieldProps', { values: { format: 'number', decimals: 0, min: '1', max: '10' } });
      await type('Price', '2.5');
      await type('Count', '4');
      await until(async () => Number(await value('Total')) === 10, 5000, 'the total');
      await type('Count', '99');
      await settle();
      expect(Number(await value('Count')) === 4, async () => `count ${await value('Count')}`);
    }, WEB],
    ['pdf', 'pdf.copyField', 'copies a field in rows', async () => {
      const e = await form();
      e.selectedField = 'Price';
      await officeExec('pdf.copyField', { values: { rows: 3, cols: 1, dy: 100 } });
      expect((await fields()).length === 5, async () => `${(await fields()).length} fields`);
    }, WEB],
    ['pdf', 'pdf.detectFields', 'finds the blanks of a paper form', async () => {
      await open(['Name: ______________________\nDate: ______________']);
      await officeExec('pdf.detectFields', { values: true });
      const list = await fields();
      expect(list.length === 2 && list.every((f) => f.type === 'text'), () => JSON.stringify(list));
    }, WEB],
    ['pdf', 'pdf.tabOrder', 'orders the fields for the Tab key', async () => {
      await form();
      await officeExec('pdf.tabOrder', { values: { by: 'list', names: 'Total\nPrice\nCount' } });
      const list = (await fields()).sort((a, b) => a.widgets[0].tab - b.widgets[0].tab).map((f) => f.name);
      expect(list.join() === 'Total,Price,Count', () => list.join());
    }, WEB],
    ['pdf', 'pdf.exportData', 'writes the form’s values as a file', async () => {
      const e = await form();
      await e.setFieldValues({ Price: '7' });
      const save = fakeSave();
      try {
        await officeExec('pdf.exportData', { values: { format: 'fdf' } });
        const f = await until(() => save.saved[0], 4000, 'the file');
        const s = new TextDecoder('latin1').decode(save.bytes(f));
        expect(s.startsWith('%FDF') && s.includes('Price'), s);
      } finally { save.restore(); }
    }, WEB],
    ['pdf', 'pdf.importData', 'fills the form from a table’s row', async () => {
      await form();
      fakeOpen([new File(['Price,Count\n5,6\n8,9\n'], 'data.csv', { type: 'text/csv' })]);
      await officeExec('pdf.importData', { values: { row: 2 } });
      await until(async () => await value('Price') === '8' && await value('Count') === '9', 4000, 'the values');
    }, WEB],
    ['pdf', 'pdf.collectData', 'collects filled forms into one table', async () => {
      const e = await form();
      const files = [];
      for (const v of ['11', '22']) { await e.setFieldValues({ Price: v }); files.push(new File([Uint8Array.from(atob(await core('pdf.bytes', { id: e.doc.id })), (c) => c.charCodeAt(0))], `f${v}.pdf`, { type: 'application/pdf' })); }
      fakeOpen(files);
      await exec('pdf.collectData');
      const s = await until(() => app().activeEditor('sheet'), 8000, 'the table');
      const cells = JSON.stringify(await core('sheet.values', { id: s.book?.id ?? s.id }).catch(() => ''));
      await until(() => s.el.textContent.includes('11') || cells.includes('11') || /11/.test(JSON.stringify(s.book ?? {})), 4000, 'the values');
      await closeOffice('sheet');
    }, WEB],

    // ── bookmarks
    ['pdf', 'pdf.addBookmark', 'adds a bookmark to this page', async () => {
      const e = await open();
      e.go(1);
      await officeExec('pdf.addBookmark', { values: { title: 'Here' } });
      expect(e.doc.outline.length === 1 && e.doc.outline[0].title === 'Here' && e.doc.outline[0].page === 1, () => JSON.stringify(e.doc.outline));
      await until(() => left().textContent.includes('Here'), 3000, 'the bookmark in the panel');
    }, WEB],
    ['pdf', 'pdf.editBookmark', 'renames it', async () => {
      const e = await marks(three());
      await pick('1');
      expect(e.page === 1, () => `page ${e.page}`);
      await officeExec('pdf.editBookmark', { values: { title: 'Renamed', bold: true } });
      expect(e.doc.outline[1].title === 'Renamed' && e.doc.outline[1].bold, () => JSON.stringify(e.doc.outline));
    }, WEB],
    ['pdf', 'pdf.bookmarkDown', 'moves it down', async () => {
      const e = await marks(three());
      await pick('0');
      await exec('pdf.bookmarkDown');
      expect(shape(e.doc.outline) === 'Two One Three', () => shape(e.doc.outline));
    }],
    ['pdf', 'pdf.bookmarkUp', 'and up again', async () => {
      const e = ed();
      await exec('pdf.bookmarkUp');
      expect(shape(e.doc.outline) === 'One Two Three', () => shape(e.doc.outline));
    }],
    ['pdf', 'pdf.bookmarkIn', 'puts it under the one above', async () => {
      const e = await marks(three());
      await pick('1');
      await exec('pdf.bookmarkIn');
      expect(shape(e.doc.outline) === 'One(Two) Three', () => shape(e.doc.outline));
    }],
    ['pdf', 'pdf.bookmarkOut', 'and takes it out again', async () => {
      const e = ed();
      await exec('pdf.bookmarkOut');
      expect(shape(e.doc.outline) === 'One Two Three', () => shape(e.doc.outline));
    }],
    ['pdf', 'pdf.bookmarkHere', 'points it at the page in view', async () => {
      const e = await marks(three());
      await pick('0');
      e.go(2);
      await exec('pdf.bookmarkHere');
      expect(e.doc.outline[0].page === 2, () => JSON.stringify(e.doc.outline[0]));
    }],
    ['pdf', 'pdf.deleteBookmark', 'removes it', async () => {
      const e = await marks(three());
      await pick('1');
      await exec('pdf.deleteBookmark');
      expect(shape(e.doc.outline) === 'One Three', () => shape(e.doc.outline));
    }],
    ['pdf', 'pdf.autoBookmarks', 'makes bookmarks of the headings', async () => {
      const e = await open();
      const runs = (t, size) => [{ text: t, font: '', size, bold: size > 20, color: '#000000' }];
      const body = 'A long paragraph of plain text that is the body of this chapter and says nothing of importance. '.repeat(3);
      await e.edit('addText', [0, 1].flatMap((page) => [{ op: 'setText', page, rect: [72, 400, 450], runs: runs(`Chapter ${page + 1}`, 30) }, { op: 'setText', page, rect: [72, 450, 450], runs: runs(body, 10) }]));
      await exec('pdf.autoBookmarks');
      expect(JSON.stringify(e.doc.outline).includes('Chapter 2'), () => JSON.stringify(e.doc.outline));
    }],

    // ── attached files, layers, opening
    ['pdf', 'pdf.attach', 'attaches a file and lists it', async () => {
      const e = await open();
      fakeOpen([new File(['attached words'], 'note.txt', { type: 'text/plain' })]);
      await exec('pdf.attach');
      await until(() => left().textContent.includes('note.txt'), 5000, 'the file in the panel');
      const f = await core('pdf.attachment', { id: e.doc.id, index: 0 });
      expect(atob(f.data) === 'attached words', () => atob(f.data));
      const done = act(left, 'fileDrop:0');
      press(await dialogBox(), 'yes');
      await done;
      await until(async () => !(await core('pdf.attachments', { id: e.doc.id })).length, 4000, 'the file removed');
    }, WEB],
    ['pdf', 'pdf.parts', 'shows attached files and layers', async () => {
      const e = await open();
      await e.edit('attach', [{ op: 'attachFile', name: 'a.csv', data: b64('1,2') }]);
      await exec('pdf.parts');
      await until(() => left().querySelector('.pdf-part-row')?.textContent.includes('a.csv'), 4000, 'the file');
    }],
    ['pdf', 'pdf.addLayer', 'adds a layer that can be hidden', async () => {
      const e = await open();
      await officeExec('pdf.addLayer', { values: { name: 'Notes layer' } });
      const row = await until(() => left().querySelector('.pdf-part-row.layer'), 4000, 'the layer');
      expect(row.textContent.includes('Notes layer'), () => row.textContent);
      const [l] = await core('pdf.layers', { id: e.doc.id });
      await act(left, `layerShow:${l.id}`);
      await until(async () => (await core('pdf.layers', { id: e.doc.id }))[0].visible === false, 4000, 'the layer hidden');
    }, WEB],
    ['pdf', 'pdf.flattenLayers', 'merges the layers', async () => {
      const e = await open();
      await e.edit('layer', [{ op: 'addLayer', name: 'L' }]);
      await officeExec('pdf.flattenLayers', { values: true });
      expect(!(await core('pdf.layers', { id: e.doc.id })).length, 'layers left');
    }, WEB],
    ['pdf', 'pdf.opening', 'keeps how the file opens', async () => {
      const e = await open();
      await officeExec('pdf.opening', { values: { layout: 'TwoPageLeft', page: 3, zoom: 'fit' } });
      const data = await core('pdf.bytes', { id: e.doc.id });
      const again = await open(data, 'again.pdf');
      await until(() => again.columns === 2 && !again.continuous && again.page === 2, 3000, 'two pages at page 3');
    }, WEB],

    // ── hidden data, accessibility, size
    ['pdf', 'pdf.sanitize', 'removes properties and comments', async () => {
      const e = await open();
      await e.edit('meta', [{ op: 'setMeta', meta: { title: 'Secret title', author: 'Somebody' } }]);
      await e.addAnnot({ page: 0, type: 'text', rect: [100, 100, 20, 20], contents: 'secret note' });
      await officeExec('pdf.sanitize', { values: { metadata: true, comments: true } });
      const raw = atob(await core('pdf.bytes', { id: e.doc.id }));
      expect(!raw.includes('Secret title') && !raw.includes('Somebody') && !raw.includes('secret note'), 'still in the file');
    }, WEB],
    ['pdf', 'pdf.access', 'lists what hinders a screen reader', async () => {
      await open();
      await exec('pdf.access');
      await until(() => right().querySelectorAll('.pdf-check').length > 5, 5000, 'the checks');
      expect(right().querySelector('.pdf-check.bad'), 'nothing found in a file without tags');
    }],
    ['pdf', 'pdf.accessFix', 'adds tags, a title and the language', async () => {
      const e = await open();
      await officeExec('pdf.accessFix', { values: { title: 'Readable', lang: 'en-US' } });
      const t = await core('pdf.tags', { id: e.doc.id });
      expect(t.tags?.length && t.lang === 'en-US' && e.doc.meta.title === 'Readable', () => JSON.stringify(t).slice(0, 300));
      const bad = (await core('pdf.accessCheck', { id: e.doc.id })).filter((c) => !c.ok).map((c) => c.code);
      expect(!bad.includes('tagged') && !bad.includes('language') && !bad.includes('title'), () => bad.join());
      const tag = await until(() => right().querySelector('.pdf-tag'), 4000, 'the tags in the panel');
      tag.click();
      await until(() => right().querySelector('[data-f="tagType"]'), 3000, 'the properties of the tag');
    }, WEB],
    ['pdf', 'pdf.saveArchive', 'writes an accessible file (PDF/UA) once it is tagged', async () => {
      const e = await open();
      await e.edit('access', [{ op: 'fixAccess', lang: 'en-US', title: 'Readable' }]);
      const save = fakeSave();
      try {
        await officeExec('pdf.saveArchive', { values: { level: 'ua' } });
        const f = await until(() => save.saved[0], 6000, 'the file');
        const raw = new TextDecoder('latin1').decode(save.bytes(f));
        expect(/PDFUA\.pdf$/.test(f.name) && raw.includes('pdfuaid:part'), f.name);
      } finally { save.restore(); }
    }, WEB],

    // ── certificates, other formats, new files
    ['pdf', 'pdf.protectCert', 'locks the file for the holder of a certificate', async () => {
      const e = await open();
      const c = await core('pdf.certCreate', { name: 'Reader', password: 'pw', bits: 1024, seed: btoa('reader'), time: Math.floor(Date.now() / 1000) });
      fakeOpen([new File([Uint8Array.from(atob(c.cert), (x) => x.charCodeAt(0))], 'reader.cer')]);
      await officeExec('pdf.protectCert', { values: { c0: true, copy: false } });
      const data = await e.bytes('pdf');
      let refused = '';
      try { await core('pdf.open', { name: 'x.pdf', data }); } catch (error) { refused = String(error?.message ?? error); }
      expect(/certificate/.test(refused), () => `opened without the certificate (${refused})`);
      const doc = await core('pdf.open', { name: 'x.pdf', data, certificate: { p12: c.p12, password: 'pw' } });
      expect(doc.pages.length === 3, 'pages lost');
      await core('pdf.close', { id: doc.id });
    }, WEB],
    ['pdf', 'pdf.toWord', 'a table of the page comes out as a table', async () => {
      await open(tablePdf());
      await officeExec('pdf.toWord', { values: { format: 'docx' } });
      await until(() => [...(app().view()?.body.querySelectorAll('td, th') ?? [])].some((c) => c.textContent.includes('Apple')), 8000, 'the table in the document');
    }, WEB],
    ['pdf', 'pdf.fromClipboard', 'makes a PDF of copied text', async () => {
      await closeOffice('pdf');
      const restore = fakeClipboard('Copied line one\nCopied line two');
      try {
        await exec('pdf.fromClipboard');
        await until(() => ed(), 8000, 'the new PDF');
        const now = (await text()).join('\n');
        expect(now.includes('Copied line one') && now.includes('Copied line two') && ed().pageCount === 1, () => now);
      } finally { restore(); }
    }],
    ['pdf', 'pdf.fromClipboard', 'and of a copied picture', async () => {
      await closeOffice('pdf');
      const restore = fakeClipboard('', '', `data:image/png;base64,${await pngB64()}`);
      try { await exec('pdf.fromClipboard'); const e = await until(() => ed(), 8000, 'the new PDF'); expect((await core('pdf.images', { id: e.doc.id, page: 0 })).length === 1, 'no picture'); } finally { restore(); }
    }],
    ['pdf', 'pdf.fromCamera', 'makes a PDF of what the camera sees', async () => {
      await closeOffice('pdf');
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 240;
      const g = canvas.getContext('2d');
      const timer = setInterval(() => { g.fillStyle = '#d8d4cc'; g.fillRect(0, 0, 320, 240); g.fillStyle = '#222'; g.fillText('paper', 100, 100); }, 40);
      const media = navigator.mediaDevices;
      const real = media.getUserMedia;
      media.getUserMedia = async () => canvas.captureStream(25);
      try {
        const done = exec('pdf.fromCamera');
        const box = await dialogBox('camera');
        await until(() => box.querySelector('video')?.videoWidth > 0, 6000, 'the picture of the camera');
        press(box, 'shot');
        press(box, 'ok');
        await done;
        const e = await until(() => ed(), 8000, 'the new PDF');
        expect(e.pageCount === 1 && e.doc.pages[0].width > e.doc.pages[0].height, () => JSON.stringify(e.doc.pages));
      } finally { clearInterval(timer); media.getUserMedia = real; }
      await closeOffice('pdf');
    }, WEB],
  ];
}
