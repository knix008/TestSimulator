// The PDF editor: text set anew on the page, tables and pictures copied, form design and form data,
// bookmarks, attached files, layers, hidden data, accessibility, size, certificates, new files.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
/** A test key on the curve P-256 (password: test). */
const EC_P12 = 'MIIEPAIBAzCCA/IGCSqGSIb3DQEHAaCCA+MEggPfMIID2zCCAooGCSqGSIb3DQEHBqCCAnswggJ3AgEAMIICcAYJKoZIhvcNAQcBMF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBBVPp1SXLp2AhJ8/EKMusQkAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQqcG7CuejrScZjrBZaf8e4ICCAgCbKgijuo4IggOBl8yHA6XcVQH6gV1bXKn+432MFkDB/GR+qOm+fGYTMymsBqPevv2CrgHmA3y+xDy3ZNSZsSu3MQ6TTOzmwZvbzMJHy+8lDCQIYhyydeU7/4bvAkvnt0wPjbL3gOJJL6h9LgpGJ0V9riQI/q0fVoWeYcB9/Idgx+2g4Haf6Iq4bJyUzncYJ6qOyv5dGvRlsQQJW1ct4jFhGWczWhgnrhx2H58hm+/WODga878C1cac0ADfCKJS4fs47E7mVaFuBPb4UdGUQxfWAnkSkYpEoOnouQm+3Gu6CwJs/WYaMNzuUF66s6SNtKd5TUFYwXbS2nh3w4KA/dJtRGNut+gNANq7hk7ipV1No/a2xjfRRB2i+28DlRtKAVhfcJQkOjjgpsEB6cqdMce2466fuN+8UnA/zhQxwX7wDd9qlDI3K3ng2g8HpYW9UlbEJzDg/VzKOiDjryLOAbPwtmP55DV3LcGO6IEEmZKFghkKMA0RuqW1cw2lVcZOg4ZXWLUEJ59e01jGFJ18PZg/MSIif62b+0mSgqbsya9W4yvZ1b8HW3NeT0kmNfkdZRFP+wxVM/YWq+i+13KoOodVeuQe9KKA69HQLxpDVMOYNXSnIIORhDfAofvYOGjYI4BmW/GZTuKHowM2wzqMuMN1OeTFOLrMa8LiqNPWYYkI9DCCAUkGCSqGSIb3DQEHAaCCAToEggE2MIIBMjCCAS4GCyqGSIb3DQEMCgECoIH3MIH0MF8GCSqGSIb3DQEFDTBSMDEGCSqGSIb3DQEFDDAkBBCIGu4uS5SXHMoEiptBTAHjAgIIADAMBggqhkiG9w0CCQUAMB0GCWCGSAFlAwQBKgQQw8z8Hg+H80gKY11VBJcr3QSBkCk1oDpddGZpmjMV2UDYF8JLvFt9S8oQfwLAqJfKY19J+IhTyxrM0CG/VTJMyCKqkm+L3pAYng9Ak1Xs4OW7cbkLV9qbQqB40bx4TWhInxR/50ASPu2vvGzWrQNZ/+r3H4crL9kfh+4/caOj7YG5ujJZP6JMs1zHa4T0zh7jT4FGxIvGinG+FLA19TxYKcLAqDElMCMGCSqGSIb3DQEJFTEWBBTgE/3mMQA7dl04LiJEyUHlGgoVUTBBMDEwDQYJYIZIAWUDBAIBBQAEIHYyzQb0eq/GtUMRopwXm7OICPYS4wICaT7nPw8qZ+YABAh5l9glaoSi7QICCAA=';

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
  const drawings = (fill0 = '0.8 0 0 rg') => {
    const s = `${fill0} 100 702 60 40 re f 0 0 0.8 RG 5 w 300 692 m 400 742 l S`;
    return btoa(atob(textPdf(['X'])).replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`));
  };
  const openDrawings = () => open(drawings());
  /** A page with a sound of half a second, a film no browser can play and a 3D model. */
  const mediaPdf = () => {
    const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
    const parts = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Annots [<< /Type /Annot /Subtype /Sound /Rect [60 700 90 730] /Sound 4 0 R >> << /Type /Annot /Subtype /Screen /Rect [100 400 400 600] /A << /S /Rendition /R << /S /MR /C << /S /MCD /CT (video/mp4) /D << /Type /Filespec /F (clip.mp4) /EF << /F 5 0 R >> >> >> >> >> >> << /Type /Annot /Subtype /3D /Rect [100 100 300 300] /3DD 6 0 R >>] >>',
      stream('/Type /Sound /R 8000 /C 1 /B 8 /E /Raw', '\x80'.repeat(4000)), stream('', 'no film at all'), stream('/Type /3D /Subtype /U3D', 'U3D\0model')];
    let out = '%PDF-1.7\n';
    const at = parts.map((p, i) => { const n = out.length; out += `${i + 1} 0 obj\n${p}\nendobj\n`; return n; });
    const xref = out.length;
    out += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return btoa(out);
  };
  async function pickedBox(at = [130, 120]) {
    const e = await openDrawings();
    e.setTool('editShape');
    await pointer(e, 0, at, at);
    await until(() => e.shapes?.list.length === 1, 5000, 'a drawing picked');
    return e;
  }
  const shapesOf = (e, page) => core('pdf.shapes', { id: e.doc.id, page, back: true });
  const near = (a, b, by = 1) => a.every((v, i) => Math.abs(v - b[i]) <= by);
  /** A key on the page, and the event the browser makes of it (copy, cut). */
  const key = (e, name, mods = {}, then = '') => {
    e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...mods }));
    if (then) e.scroll.dispatchEvent(new ClipboardEvent(then, { bubbles: true, cancelable: true, clipboardData: new DataTransfer() }));
  };
  const paste = (e, html) => { const data = new DataTransfer(); data.setData('text/html', html); e.scroll.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); };
  const onPanel = async (key, value) => { app().showPanel?.('right'); const el = await until(() => document.querySelector(`#right-panel [data-f="${key}"]`), 5000, `${key} in the panel`); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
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
      const lines = await until(async () => { const y = [...new Set((await core('pdf.text', { id: e.doc.id, page: 0 })).items.filter((i) => i.str.trim()).map((i) => Math.round(i.y)))].sort((a, b) => a - b); return y.length > 1 && Math.abs(y[1] - y[0] - 2 * size) < 2 && y; }, 5000, 'the lines');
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
        // The whole bar can be seen, at any width.
        const bar = e.pagesEl.querySelector('.pdf-text-bar');
        await until(() => { const r = bar.getBoundingClientRect(); const v = e.scroll.getBoundingClientRect(); return r.left >= v.left && r.right <= v.left + e.scroll.clientWidth; }, 3000, 'the bar inside the view');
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
    ['pdf', 'pdf.tool.addText', 'text that runs from the right stands at the right, with its letters joined', async () => {
      const e = await open();
      const type = async (words, box) => {
        await exec('pdf.tool.addText');
        await e.placeBox('addText', 0, box);
        const body = await until(() => e.pagesEl.querySelector('.pdf-text-body'), 4000, 'the text box');
        body.focus();
        const all = document.createRange(); all.selectNodeContents(body);
        getSelection().removeAllRanges(); getSelection().addRange(all);
        document.execCommand('insertText', false, words);
        const on = e.pagesEl.querySelector('[data-text="align-right"]').classList.contains('active');
        e.pagesEl.querySelector('[data-text="ok"]').click();
        await until(async () => (await text())[0].includes(words), 8000, `${words} in the page`);
        return on;
      };
      expect(await type('שלום עולם 25', [72, 500, 240, 20]), 'the box does not turn to the right');
      expect(await type('السلام عليكم', [72, 560, 240, 20]), 'the second box does not turn to the right');
      expect(!(await type('Plain words', [72, 620, 240, 20])), 'Latin words turned to the right');
      const { items } = await core('pdf.text', { id: e.doc.id, page: 0 });
      for (const words of ['שלום עולם 25', 'السلام عليكم']) {
        const it = items.find((x) => x.str === words);
        expect(it?.dir === 'rtl' && Math.abs(it.x + it.w - 312) < 6, () => JSON.stringify(items));
      }
      const span = await until(() => [...e.pagesEl.querySelectorAll('.pdf-text span')].find((x) => x.textContent === 'שלום עולם 25'), 4000, 'the letters to select');
      expect(getComputedStyle(span).direction === 'rtl', 'the letters to select run the other way');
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
    ['pdf', 'pdf.copyTable', 'a table in a cell is copied in that cell', async () => {
      const grid = (xs, ys) => [...xs.map((x) => `${x} ${ys[0]} m ${x} ${ys.at(-1)} l S`), ...ys.map((y) => `${xs[0]} ${y} m ${xs.at(-1)} ${y} l S`)].join(' ');
      const s = `1 w ${grid([50, 250, 550], [700, 660, 500])} ${grid([270, 390, 530], [620, 590, 560])} ${[[60, 675, 'Name'], [260, 675, 'Values'], [60, 640, 'Left'], [260, 640, 'Before'], [280, 600, 'a1'], [400, 600, 'b1'], [280, 570, 'a2'], [400, 570, 'b2'], [260, 530, 'After']].map(([x, y, w]) => `BT /F1 11 Tf ${x} ${y} Td (${w}) Tj ET`).join(' ')}`;
      await open(btoa(atob(textPdf(['X'])).replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => `<< /Length ${s.length} >>\nstream\n${s}\nendstream`)));
      const caught = catchClipboardWrites();
      const write = navigator.clipboard.writeText;
      try {
        await exec('pdf.copyTable');
        const box = document.createElement('div');
        box.innerHTML = caught.written[0]?.['text/html'] ?? '';
        const inner = box.querySelector('td table');
        expect(box.querySelectorAll('table').length === 2 && inner?.rows.length === 2 && /^Before.*After$/s.test(inner.closest('td').textContent), () => box.innerHTML);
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
      await onPanel('shapeFill', '#00aa00');
      await until(() => e.shapes?.list[0].fill === '#00aa00', 5000, 'the color of the panel');
    }, WEB],
    ['pdf', 'pdf.shapeLine', 'gives a drawing a line and takes it', async () => {
      const e = await pickedBox();
      await onPanel('shapeLine', '#0000ff');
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

    // ── drawings and notes on the clipboard
    ['pdf', 'copy', 'copies a drawing as a picture too and pastes it on another page and in another file', async () => {
      const clip = catchClipboardWrites();
      let restore = () => {};
      try {
        let e = await pickedBox();
        await e.edit('insertBlank', [{ op: 'insertBlank', at: 1, width: 400, height: 300 }]);
        await pointer(e, 0, [130, 120], [130, 120]);
        await until(() => e.shapes, 5000, 'the box picked');
        const steps = e.undoStack.length;
        key(e, 'c', { ctrlKey: true }, 'copy');
        await until(() => clip.written.length, 8000, 'something on the clipboard');
        const [w] = clip.written;
        expect(w['image/png'] > 100 && /data-pdf-drawing="/.test(w['text/html']) && (w['image/svg+xml'] === undefined || w['image/svg+xml'] > 50), () => Object.keys(w).join());
        e.go(1);
        await until(() => e.page === 1, 4000, 'the second page');
        paste(e, w['text/html']);
        await until(() => e.shapes?.page === 1, 8000, 'the drawing on the second page');
        expect(e.undoStack.length === steps + 1 && near(e.shapes.rect, [100, 100, 60, 40]) && e.shapes.list[0].fill === '#cc0000', () => JSON.stringify(e.shapes));
        expect((await shapesOf(e, 0)).length === 2, 'the first page changed');
        // Once more on the same page: a little aside.
        paste(e, w['text/html']);
        await until(async () => (await shapesOf(e, 1)).length === 2, 8000, 'the second copy');
        await e.undo(); await e.undo();
        expect(!(await shapesOf(e, 1)).length, 'undo leaves something');
        // Another file, through the menu command: what the system's clipboard holds.
        e = await open();
        restore = fakeClipboard('', w['text/html']);
        await exec('paste');
        await until(() => e.shapes?.list.length === 1, 8000, 'the drawing in the other file');
        expect(e.tool === 'editShape' && near(e.shapes.rect, [100, 100, 60, 40]), () => JSON.stringify(e.shapes));
        e.setTool('select');
      } finally { restore(); clip.restore(); }
    }, WEB],
    ['pdf', 'cut', 'cuts a drawing; a note is copied and pasted whole', async () => {
      const clip = catchClipboardWrites();
      try {
        const e = await pickedBox();
        await exec('cut');
        await until(async () => (await shapesOf(e, 0)).length === 1, 8000, 'the box gone');
        paste(e, clip.written[0]['text/html']);
        await until(async () => (await shapesOf(e, 0)).length === 2, 8000, 'the box back');
        e.setTool('select');
        await e.addAnnot({ type: 'square', page: 0, rect: [300, 300, 80, 50], color: '#0000ff', contents: 'A box to copy' });
        expect(app().commands.cut.enabled(), 'a note cannot be cut');
        key(e, 'c', { ctrlKey: true }, 'copy');
        await until(() => clip.written.length === 2, 5000, 'the note on the clipboard');
        expect(clip.written[1]['text/plain'] === 'A box to copy', JSON.stringify(clip.written[1]));
        paste(e, clip.written[1]['text/html']);
        const list = await until(async () => { const l = await core('pdf.annots', { id: e.doc.id, page: 0 }); return l.length === 2 && l; }, 5000, 'the second note');
        expect(list[1].contents === 'A box to copy' && list[0].id !== list[1].id && near(list[1].rect, [312, 312, 80, 50]), () => JSON.stringify(list));
      } finally { clip.restore(); }
    }, WEB],
    ['pdf', 'paste', 'puts a picture and words of the clipboard on the page', async () => {
      const e = await open();
      const restore = fakeClipboard('', '', `data:image/png;base64,${await pngB64()}`);
      try { await exec('paste'); } finally { restore(); }
      expect((await core('pdf.images', { id: e.doc.id, page: 0 })).length === 1, 'no picture');
      const words = fakeClipboard('Pasted words\nand a second line');
      try { await exec('paste'); } finally { words(); }
      const now = (await text())[0];
      expect(now.includes('Pasted words') && now.includes('and a second line'), now);
    }, WEB],
    ['pdf', 'pdf.duplicatePicked', 'makes one more of a drawing', async () => {
      const e = await pickedBox();
      key(e, 'd', { ctrlKey: true });
      await until(async () => (await shapesOf(e, 0)).length === 3 && e.shapes, 8000, 'the copy');
      expect(near(e.shapes.rect, [112, 112, 60, 40]) && e.undoStack.length === 1, () => JSON.stringify(e.shapes));
      e.setTool('select');
    }, WEB],
    ['pdf', 'pdf.shapeToPage', 'takes a drawing to another page: pulled there, or by its number', async () => {
      const e = await pickedBox();
      await e.edit('insertBlank', [{ op: 'insertBlank', at: 1, width: 400, height: 300 }]);
      await pointer(e, 0, [130, 120], [130, 120]);
      await until(() => e.shapes, 5000, 'the box picked');
      await officeExec('pdf.shapeToPage', { values: { page: 2, keep: true } });
      await until(() => e.shapes?.page === 1, 8000, 'a copy on the second page');
      expect((await shapesOf(e, 0)).length === 2 && near(e.shapes.rect, [100, 100, 60, 40]), () => JSON.stringify(e.shapes));
      // Pulled from the second page to the first, over the gap between them.
      const steps = e.undoStack.length;
      e.setZoom(0.5);
      await settle();
      const [a, b] = [0, 1].map((p) => e.pagesEl.children[p].getBoundingClientRect());
      e.pagesEl.children[0].scrollIntoView({ block: 'end' });
      await settle();
      const up = (b.top - a.top) / e.scale;
      const aim = [120, 150 - up + (e.doc.pages[0].height - 300)];
      await pointer(e, 1, [130, 120], aim);
      const moved = await until(() => e.shapes?.page === 0 && e.shapes, 8000, 'the drawing on the first page');
      expect(e.undoStack.length === steps + 1 && !(await shapesOf(e, 1)).length && Math.abs(moved.rect[2] - 60) < 1, () => JSON.stringify(moved));
      await e.undo();
      expect((await shapesOf(e, 1)).length === 1 && (await shapesOf(e, 0)).length === 2, 'undo takes more than one step');
      e.setTool('select');
    }, WEB],

    // ── files for print
    ['pdf', 'pdf.checkArchive', 'the print standards: what breaks them in words, and a copy that keeps them', async () => {
      const e = await openDrawings();
      for (const level of ['x1a', 'x3', 'x4']) {
        const found = (await core('pdf.archiveCheck', { id: e.doc.id, level })).map((i) => i.code);
        expect(['xVersion', 'xIntent', 'trapped', 'boxes', level === 'x1a' ? 'rgb' : 'rgbNoProfile'].every((c) => found.includes(c)), () => `${level}: ${found}`);
        const tr = (await mod('/src/i18n.js')).t;
        for (const c of found) expect(tr(`pdf.pdfa.${c}`) !== `pdf.pdfa.${c}`, `no words for ${c}`);
        const after = await core('pdf.archiveCheck', { id: e.doc.id, level, converted: true, time: 1766188800 });
        expect(!after.length, () => `${level}: ${JSON.stringify(after)}`);
      }
      const save = fakeSave();
      try {
        await officeExec('pdf.saveArchive', { values: { level: 'x1a' } });
        const file = await until(() => save.saved[0], 20000, 'the saved file');
        const data = new TextDecoder('latin1').decode(save.bytes(file));
        expect(file.name.endsWith('-PDFX-1a.pdf') && data.startsWith('%PDF-1.4') && data.includes('/GTS_PDFX') && data.includes('/TrimBox') && !data.includes('/DeviceRGB'), () => `${file.name} ${data.slice(0, 20)}`);
        // The profile of a printing house: asked for once, offered the next time.
        const { kv } = await mod('/src/suite/store.js');
        await kv('press').remove('last');
        const own = await core('pdf.ownPress');
        const bytes = Uint8Array.from(atob(own), (c) => c.charCodeAt(0));
        const at = new TextDecoder('latin1').decode(bytes).indexOf('Coated paper');
        bytes.set(new TextEncoder().encode('House FOGRA52 for uncoated paper       '), at);
        fakeOpen([new File([bytes], 'house.icc')]);
        await officeExec('pdf.saveArchive', { values: { level: 'x1a', press: 'file' } });
        const second = await until(() => save.saved[1], 20000, 'the file for the printing house');
        expect(new TextDecoder('latin1').decode(save.bytes(second)).includes('/OutputConditionIdentifier (FOGRA52)'), 'another print condition is in the file');
        expect((await kv('press').get('last'))?.name.includes('FOGRA52'), 'the profile is not kept');
        await kv('press').remove('last');
      } finally { save.restore(); }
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
    ['pdf', 'pdf.compareLook', 'finds what looks different though the words are the same', async () => {
      const e = await openDrawings();
      const other = Uint8Array.from(atob(drawings('0 0.6 0 rg')), (c) => c.charCodeAt(0));
      fakeOpen([new File([other], 'other.pdf', { type: 'application/pdf' })]);
      await exec('pdf.compareLook');
      const [c, ...more] = e.changes?.changes ?? [];
      expect(c?.kind === 'look' && !more.length && c.rects.length === 1 && Math.abs(c.rects[0][0] - 100) < 8 && Math.abs(c.rects[0][1] - 100) < 8, () => JSON.stringify(e.changes));
      await until(() => e.pagesEl.querySelector('.pdf-change.look'), 4000, 'the place marked');
      await until(() => document.querySelector('#bottom-panel .bottom-item'), 4000, 'the list');
      fakeOpen([new File([Uint8Array.from(atob(drawings()), (x) => x.charCodeAt(0))], 'same.pdf', { type: 'application/pdf' })]);
      await exec('pdf.compareLook');
      expect(e.changes.same && !e.changes.changes.length, () => JSON.stringify(e.changes));
      expect(!document.querySelector('.progress-layer'), 'the progress window stayed');
    }, WEB],
    ['pdf', 'pdf.saveMedia', 'a sound plays on a press, a broken film offers to be saved, a model is saved', async () => {
      const e = await open(mediaPdf());
      await until(() => e.pagesEl.querySelectorAll('.pdf-media-play').length === 3, 5000, 'the three buttons');
      const play = (k) => [...e.pagesEl.querySelectorAll('.pdf-media-play')].find((b) => b.pdfMedia.kind === k);
      const real = HTMLMediaElement.prototype.play;
      let played = null;
      HTMLMediaElement.prototype.play = function go() { played = this; return Promise.resolve(); };
      try {
        play('sound').click();
        await until(() => played?.matches('audio.pdf-media-player') && played.readyState >= 1, 5000, 'the sound ready to play');
        expect(Math.abs(played.duration - 0.5) < 0.05 && !e.undoStack.length, () => `${played.duration} s`);
        played.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await until(() => play('sound'), 2000, 'the button again');
        play('film').click();
        const ask = await until(() => document.querySelector('.dialog-overlay .popup'), 8000, 'the question about the film');
        const save = fakeSave();
        try {
          press(ask, 'yes');
          await until(() => save.saved[0]?.name === 'clip.mp4' && save.saved[0].chunks.length, 5000, 'the film saved');
        } finally { save.restore(); }
      } finally { HTMLMediaElement.prototype.play = real; }
      const again = fakeSave();
      try {
        await officeExec('pdf.saveMedia', { menu: 'u3d' });
        await until(() => /\.u3d$/.test(again.saved[0]?.name) && again.saved[0].chunks.length, 5000, 'the model saved');
      } finally { again.restore(); }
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
    ['pdf', 'pdf.accessFix', 'stops at once when cancelled and leaves the file as it was', async () => {
      const e = await open(Array.from({ length: 40 }, (_, i) => `Page number ${i + 1}`));
      const stop = new MutationObserver(() => document.querySelector('.progress-cancel')?.click());
      stop.observe(document.body, { childList: true });
      try { await officeExec('pdf.accessFix', { values: { title: 'Stopped', lang: 'en-US' } }); } finally { stop.disconnect(); }
      expect(!document.querySelector('.progress-layer') && !e.undoStack.length && !(await core('pdf.tags', { id: e.doc.id })).tags, 'the file was changed');
      // The check in the panel: stopped, and started again.
      await exec('pdf.access');
      e.access = null; e.accessStopped = null;
      app().renderPanels?.('right');
      const halt = right().querySelector('[data-act="accessStop"]');
      if (halt) {
        halt.click();
        (await until(() => right().querySelector('[data-act="accessAgain"]'), 5000, 'the stopped check')).click();
      }
      await until(() => right().querySelectorAll('.pdf-check').length > 5, 8000, 'the checks');
    }, WEB],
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
    ['pdf', 'pdf.protectCert', 'an elliptic-curve certificate through every dialog: locked, opened, signed', async () => {
      const store = {};
      globalThis.__pdfCertStore = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
      const p12 = () => new File([Uint8Array.from(atob(EC_P12), (c) => c.charCodeAt(0))], 'curve.p12');
      const answer = async (values) => { const box = await dialogBox(); fill(box, values); press(box, 'ok'); await until(() => !box.isConnected, 4000, 'the dialog closed'); };
      try {
        const e = await open();
        fakeOpen([p12()]);
        const locking = exec('pdf.protectCert');
        await answer({ password: 'test' });
        await answer({ c0: true });
        await locking;
        const data = await e.bytes('pdf');
        await closeOffice('pdf');
        fakeOpen([p12()]);
        const opening = app().openOfficeBytes('locked.pdf', data);
        press(await dialogBox(), 'yes');
        await until(() => document.querySelector('.dialog-overlay [data-field="password"]'), 4000, 'the password asked');
        await answer({ password: 'test' });
        await opening;
        const again = await until(() => ed(), 5000, 'the locked file open');
        expect(again.pageCount === 3 && (await text())[0].includes('Alpha'), 'the words are lost');
        again.protection = null;
        fakeOpen([p12()]);
        const adding = exec('pdf.importCertificate');
        await answer({ password: 'test' });
        await adding;
        const plain = await open();
        await exec('pdf.sign');
        const signing = plain.placeBox('sign', 0, [300, 600, 200, 60]);
        await answer({ password: 'test' });
        await signing;
        await until(() => ed().doc.signatures === 1, 8000, 'the signature');
        const [s] = await core('pdf.signatures', { id: ed().doc.id });
        expect(s.valid, () => JSON.stringify(s));
      } finally { delete globalThis.__pdfCertStore; }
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
