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
  /** A page with a red box (100, 100, 60 × 40 from the top) and a thick line beside it. */
  const openDrawings = () => {
    const s = '0.8 0 0 rg 100 702 60 40 re f 0 0 0.8 RG 5 w 300 692 m 400 742 l S';
    return open(btoa(atob(textPdf(['X'])).replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`)));
  };
  async function pickedBox(at = [130, 120]) {
    const e = await openDrawings();
    e.setTool('editShape');
    await pointer(e, 0, at, at);
    await until(() => e.shapes?.list.length === 1, 5000, 'a drawing picked');
    return e;
  }
  const onPanel = (key, value) => { app().showPanel?.('right'); const el = document.querySelector(`#right-panel [data-f="${key}"]`); if (!el) throw new Error(`no ${key} in the panel`); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  const menuItem = (part) => { const el = [...document.querySelectorAll('.popup-menu button')].find((x) => x.textContent.trim().startsWith(part)); if (!el) throw new Error(`no ${part} in the menu`); return el; };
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
    ['pdf', 'pdf.tool.editText', 'the distance of the lines can be chosen', async () => {
      const e = await open(['First line of a long paragraph that goes on\nsecond line of the same paragraph here']);
      const paras = async () => (await core('pdf.paragraphs', { id: e.doc.id, page: 0 }));
      const [p] = await paras();
      await exec('pdf.tool.editText');
      const span = await until(() => e.pagesEl.children[0].querySelector('.pdf-text span'), 5000, 'the text');
      const r = span.getBoundingClientRect();
      span.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: r.left + 4, clientY: r.top + r.height / 2 }));
      const body = await until(() => e.pagesEl.querySelector('.pdf-text-body'), 5000, 'the text box');
      body.focus();
      document.execCommand('insertLineBreak'); document.execCommand('insertText', false, 'third');
      const lead = e.pagesEl.querySelector('[data-text-lead]');
      lead.value = '2'; lead.dispatchEvent(new Event('change', { bubbles: true }));
      body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
      const size = p.runs[0].size;
      const lines = await until(async () => { const y = [...new Set((await core('pdf.text', { id: e.doc.id, page: 0 })).items.filter((i) => i.str.trim()).map((i) => Math.round(i.y)))].sort((a, b) => a - b); return y.length > 1 && y; }, 5000, 'the lines');
      expect(Math.abs(lines[1] - lines[0] - 2 * size) < 2, () => `${lines} with letters of ${size}`);
      e.setTool('select');
    }],
    ['pdf', 'pdf.tool.editText', 'letters are spaced, and what is below goes along', async () => {
      const s = 'BT /F1 12 Tf 14 TL 72 700 Td (The first paragraph of this page has one) Tj T* (line and then another one below it.) Tj 0 -34 Td (Below it stands a second one that goes) Tj T* (along when the first one gets taller.) Tj ET';
      const e = await open(btoa(atob(textPdf(['X'])).replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`)));
      const paras = () => core('pdf.paragraphs', { id: e.doc.id, page: 0 });
      const was = await paras();
      expect(was.length === 2, () => JSON.stringify(was));
      const kept = localStorage.getItem('omnidocs-pdf-flow');
      localStorage.removeItem('omnidocs-pdf-flow');
      try {
        e.setTool('editText');
        await e.ctx.editParagraph(e, { page: 0, x: 80, y: was[0].rect[1] + 5 }, 0);
        const body = e.pagesEl.querySelector('.pdf-text-body');
        const all = document.createRange(); all.selectNodeContents(body);
        getSelection().removeAllRanges(); getSelection().addRange(all);
        const gap = e.pagesEl.querySelector('[data-text-gap]');
        expect(gap.value === '0', gap.value);
        gap.value = '3'; gap.dispatchEvent(new Event('change', { bubbles: true }));
        e.pagesEl.querySelector('.pdf-text-bar [data-text="flow"]').click();
        expect(e.pagesEl.querySelector('[data-text="flow"]').classList.contains('active'), 'the button does not show that it is on');
        e.pagesEl.querySelector('.pdf-text-bar [data-text="ok"]').click();
        const now = await until(async () => { const l = await paras(); return l[0]?.runs[0].spacing === 3 && l; }, 5000, 'the spaced letters');
        const more = (now[0].lines.length - was[0].lines.length) * was[0].pitch;
        expect(more > 10 && now.length === 2 && Math.abs(now[1].baseline - was[1].baseline - more) < 1, () => JSON.stringify([was, now]));
      } finally { if (kept === null) localStorage.removeItem('omnidocs-pdf-flow'); else localStorage.setItem('omnidocs-pdf-flow', kept); e.setTool('select'); }
    }],
    ['pdf', 'copy', 'a drag over two pages selects the text between, copied line by line', async () => {
      const e = await open();
      e.setTool('select'); e.setZoom(0.4); // both pages in view
      const mouse = (type, target, x, y, buttons) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: x, clientY: y, detail: 1 }));
      const run = (page, word) => [...e.pagesEl.children[page].querySelectorAll('.pdf-text span')].find((s) => s.textContent.includes(word));
      // Again while the pages are still being drawn at the new size.
      const got = await until(() => {
        const from = run(0, 'beta'); const to = run(1, 'Second');
        if (!from || !to) return null;
        const [a, b] = [from, to].map((s) => s.getBoundingClientRect());
        mouse('mousedown', from, a.left + 1, a.top + a.height / 2, 1);
        mouse('mousemove', document, b.right + 6, b.top + b.height / 2, 1);
        mouse('mouseup', document, b.right + 6, b.top + b.height / 2, 0);
        return e.selectedText().trim() || null;
      }, 8000, 'a selection over two pages');
      expect(/^beta gamma\n+Second page delta$/.test(got), () => JSON.stringify(got));
    }],
    ['pdf', 'pdf.deleteImage', 'the arrow keys move and Delete removes the picked picture', async () => {
      const e = await withPicture();
      const at = async () => (await core('pdf.images', { id: e.doc.id, page: 0 })).map((i) => i.rect);
      const before = (await at())[0];
      const key = async (k) => { e.scroll.focus({ preventScroll: true }); e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: k !== 'Delete', bubbles: true, cancelable: true })); };
      await key('ArrowRight');
      await until(async () => Math.abs((await at())[0][0] - before[0] - 10) < 0.6, 4000, 'the picture 10 points to the right');
      await until(() => e.selectedImage && !e.imageMoving, 4000, 'the picture still picked');
      await key('Delete');
      await until(async () => !(await at()).length, 4000, 'the picture gone');
      e.setTool('select');
    }],
    ['pdf', 'pdf.deletePage', 'pages picked in the panel go together; undo brings them back in order', async () => {
      const e = await open();
      document.querySelector('#left-panel [data-panel-tab="left:thumbs"]').click();
      const list = await until(() => left().querySelector('[data-pdf-thumbs]'), 4000, 'the pages');
      list.querySelector('[data-thumb="1"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
      await until(() => left().querySelectorAll('.pdf-thumb.picked').length === 2, 4000, 'two pages picked');
      left().querySelector('[data-pdf-thumbs]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      (await dialogBox()).querySelector('[data-dialog-button="yes"], [data-dialog-button="ok"]').click();
      await until(() => ed().pageCount === 1, 4000, 'one page left');
      expect((await text())[0].includes('omega'), 'the wrong page stayed');
      await exec('undo');
      await until(() => ed().pageCount === 3, 4000, 'the pages back');
      expect((await text()).map((s) => s.slice(0, 5)).join() === 'Alpha,Secon,Third', () => JSON.stringify(e.doc.pages));
    }, WEB],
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

    // ── drawings of the page
    ['pdf', 'pdf.tool.editShape', 'picks, pulls, sizes and nudges a drawing', async () => {
      const e = await openDrawings();
      await exec('pdf.tool.editShape');
      await pointer(e, 0, [130, 120], [130, 120]);
      await until(() => e.shapes?.list.length === 1 && e.shapes.list[0].fill === '#cc0000', 5000, 'the box picked');
      await pointer(e, 0, [130, 120], [160, 150]);
      await until(() => e.shapes && Math.abs(e.shapes.rect[0] - 130) < 1 && Math.abs(e.shapes.rect[1] - 130) < 1, 5000, 'the box moved');
      const [x, y, w, hh] = e.shapes.rect;
      await pointer(e, 0, [x + w, y + hh], [x + w * 1.5, y + hh * 1.5]);
      await until(() => e.shapes && Math.abs(e.shapes.rect[2] - 90) < 1.5, 5000, 'the box larger');
      e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
      await until(() => e.shapes && Math.abs(e.shapes.rect[0] - 140) < 1, 5000, 'the box nudged');
      await e.undo();
      expect(!e.shapes, 'undo leaves a stale frame');
      // A frame pulled around drawings picks them all.
      await pointer(e, 0, [90, 90], [420, 260]);
      await until(() => e.shapes?.list.length === 2, 5000, 'both drawings');
      e.setTool('select');
      expect(!e.shapes, 'the frame stays with another tool');
    }, WEB],
    ['pdf', 'pdf.shapeFill', 'recolors a drawing from the panel and the menu', async () => {
      const e = await pickedBox();
      await exec('pdf.shapeFill');
      menuItem('#').click();
      await until(() => e.shapes && e.shapes.list[0].fill !== '#cc0000', 5000, 'another color');
      onPanel('shapeFill', '#00aa00');
      await until(() => e.shapes?.list[0].fill === '#00aa00', 5000, 'the color of the panel');
    }, WEB],
    ['pdf', 'pdf.shapeLine', 'gives a drawing a line and takes it', async () => {
      const e = await pickedBox();
      onPanel('shapeLine', '#0000ff');
      await until(() => e.shapes?.list[0].stroke === '#0000ff', 5000, 'the line');
      await exec('pdf.shapeLine');
      menuItem((await mod('/src/i18n.js')).t('color.none')).click();
      await until(() => e.shapes && e.shapes.list[0].stroke === null, 5000, 'no line');
    }, WEB],
    ['pdf', 'pdf.shapeWidth', 'sets the width of a line', async () => {
      const e = await pickedBox([350, 125]);
      expect(e.shapes.list[0].kind === 'line', JSON.stringify(e.shapes));
      await exec('pdf.shapeWidth');
      menuItem('8 pt').click();
      await until(() => e.shapes?.list[0].width === 8, 5000, 'the width');
    }, WEB],
    ['pdf', 'pdf.turnShape', 'turns a drawing a quarter', async () => {
      const e = await pickedBox();
      await exec('pdf.turnShape');
      await until(() => e.shapes && Math.abs(e.shapes.rect[2] - 40) < 1 && Math.abs(e.shapes.rect[3] - 60) < 1, 5000, 'the box turned');
    }, WEB],
    ['pdf', 'pdf.deleteShape', 'deletes a drawing and brings it back', async () => {
      const e = await pickedBox();
      const count = async () => (await core('pdf.shapes', { id: e.doc.id, page: 0 })).length;
      const before = await count();
      await exec('pdf.deleteShape');
      await until(async () => await count() === before - 1 && !e.shapes, 5000, 'the box gone');
      await e.undo();
      expect(await count() === before, 'undo does not bring it back');
      e.setTool('select');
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
    ['pdf', 'pdf.tabOrder', 'Tab goes round the fields and stays in the document', async () => {
      const e = await form();
      const boxes = () => [...e.pagesEl.querySelectorAll('input.pdf-field, textarea.pdf-field')];
      await until(() => boxes().length > 1, 8000, 'the fields');
      const tab = async (shiftKey = false) => {
        const from = document.activeElement.dataset.widget;
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
        await until(() => document.activeElement.matches('.pdf-field') && document.activeElement.dataset.widget !== from, 4000, 'the next field');
        return document.activeElement.dataset.widget;
      };
      // The screen change that opening starts ends with the document taking the keyboard.
      await until(() => !app().transitionRunning(), 4000, 'the end of the screen change');
      await until(() => { boxes()[0].focus(); return new Promise((k) => { setTimeout(k, 250); }).then(() => document.activeElement === boxes()[0]); }, 4000, 'the keyboard in the first field');
      const first = document.activeElement.dataset.widget;
      const count = e.fields.filter((f) => !f.readOnly).flatMap((f) => f.widgets).length;
      const seen = new Set();
      for (let i = 0; i < count; i += 1) seen.add(await tab());
      expect(seen.size === count && document.activeElement.dataset.widget === first, () => `${[...seen].join()} of ${count}, first ${first}`);
      await tab(true);
      expect(seen.has(document.activeElement.dataset.widget), 'Shift+Tab leaves the fields');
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

    ['pdf', 'pdf.findInFiles', 'lists what several files hold and opens one at the place', async () => {
      await open();
      const file = (name, texts) => new File([Uint8Array.from(atob(textPdf(texts)), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' });
      fakeOpen([file('one.pdf', ['nothing here', 'a walrus']), file('two.pdf', ['Walrus and walrus', 'x']), new File(['not a file of this kind'], 'bad.pdf')]);
      await officeExec('pdf.findInFiles', { values: { query: 'walrus', where: 'files' } });
      const rows = await until(() => { const l = [...document.querySelectorAll('[data-act^="foundIn:"]')]; return l.length === 3 && l; }, 6000, 'three places');
      expect([...document.querySelectorAll('.pdf-found-file b')].map((b) => b.textContent).join() === 'one.pdf,two.pdf', 'the names of the files');
      rows[0].click();
      const e = await until(() => ed()?.doc.name === 'one.pdf' && ed().found.length && ed(), 8000, 'the file open');
      expect(e.page === 1 && e.foundIndex === 0, () => `page ${e.page}, place ${e.foundIndex}`);
      await closeOffice('pdf');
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
