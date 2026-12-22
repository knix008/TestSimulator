// Checks for the PDF editor's print production and work over many files: page boxes, printer's marks,
// hairlines, colours, plates, see-through places, headers and footers changed later, Bates numbers over
// files, the action wizard and portfolios. Loaded by test/checks.js; each check: [group, command id,
// what it shows, async fn, opts?].

/** A one-page PDF (612 × 792, base64) drawn by `content`, with `resources` (a dictionary's inside). */
export function drawnPdf(content, resources = '') {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << ${resources} >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.7\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return btoa(out);
}

export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, fill, fakeOpen, fakeSave, closeOffice, textPdf, WEB } = h;
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const ed = () => app().activeEditor('pdf');
  const G = 'pdf print';
  const MM = 72 / 25.4;
  const near = (a, b, d = 0.6) => Math.abs(a - b) <= d;
  async function open(bytes = textPdf(['Alpha page one', 'Second page']), name = 'check.pdf') {
    await closeOffice('pdf');
    await app().openOfficeBytes(name, bytes);
    const e = await until(() => ed(), 5000, 'the PDF editor');
    await until(() => e.pagesEl.querySelector('.pdf-img[src]'), 8000, 'the first page drawn');
    return e;
  }
  /** Runs a command whose form opens, fills it and presses OK. */
  async function form(id, values = {}, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox('form');
    fill(box, values);
    press(box, button);
    await done;
    await settle();
  }
  /** Runs a command whose window opens, does `fn(box)` and presses `button`. */
  async function windowed(id, fn, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox();
    await fn(box);
    press(box, button);
    await done;
    await settle();
  }
  const pdfFile = (b64, name) => new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' });
  const editors = () => app().state.docs.filter((d) => d.type === 'pdf');
  const panel = () => app().panelState('pdf', {});
  const tags = async () => (await core('pdf.tags', { id: ed().doc.id })).tags ?? [];
  const shape = (list) => list.map((x) => (x.children?.length ? `${x.type}[${shape(x.children)}]` : x.type)).join(',');
  const findTag = (list, type) => { for (const x of list) { if (x.type === type) return x; const d = findTag(x.children ?? [], type); if (d) return d; } return null; };
  /** A tag added by the form (after or inside the picked one, or at the end); it is picked then. */
  async function addTag(type, where = 'end') {
    await form('pdf.tagAdd', { type, where });
    return panel().tag;
  }
  /** The pointer pressed at one point of a page, moved to another and let go (points, page space). */
  async function drag(e, page, from, to) {
    const node = e.pagesEl.children[page];
    const box = node.getBoundingClientRect();
    const at = ([x, y]) => ({ clientX: box.left + x * e.scale, clientY: box.top + y * e.scale, bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' });
    const el = document.elementFromPoint(at(from).clientX, at(from).clientY)?.closest('.pdf-page') ?? node;
    el.dispatchEvent(new PointerEvent('pointerdown', { ...at(from), buttons: 1 }));
    for (const p of [[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to]) window.dispatchEvent(new PointerEvent('pointermove', { ...at(p), buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', at(to)));
    await settle();
  }

  // ── view aids, articles, transitions, measures, pictures and media
  const A = 'pdf';
  const notes = async (page) => core('pdf.annots', { id: ed().doc.id, page });
  /** A page with a picture of four colours (red, blue / green, yellow), picked with the picture tool. */
  async function withPicture() {
    const e = await open();
    const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
    const g = c.getContext('2d');
    [['#f00', 0, 0], ['#00f', 20, 0], ['#0f0', 0, 15], ['#ff0', 20, 15]].forEach(([f, x, y]) => { g.fillStyle = f; g.fillRect(x, y, 20, 15); });
    await e.edit('addImage', [{ op: 'addImage', page: 0, rect: [100, 300, 80, 60], data: c.toDataURL('image/png').split(',')[1], kind: 'png' }]);
    e.setTool('editImage');
    await e.pickImage({ page: 0, x: 130, y: 320 });
    expect(e.selectedImage, 'no picture picked');
    return e;
  }
  /** The colour of the picked picture at a place (0–1 across and down): r, g, b, y, k (dark) or ?. */
  async function colourAt(e, fx, fy) {
    const im = e.selectedImage;
    const f = await core('pdf.picture', { id: e.doc.id, page: im.page, name: im.name });
    const img = new Image();
    img.src = `data:image/${f.kind === 'jpeg' ? 'jpeg' : f.kind};base64,${f.data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const [r, gr, b] = g.getImageData(Math.floor(fx * (c.width - 1)), Math.floor(fy * (c.height - 1)), 1, 1).data;
    const hi = (v) => v > 180; const lo = (v) => v < 80;
    if (lo(r) && lo(gr) && lo(b)) return 'k';
    if (hi(r) && hi(gr) && lo(b)) return 'y';
    return hi(r) && lo(gr) && lo(b) ? 'r' : lo(r) && hi(gr) && lo(b) ? 'g' : lo(r) && lo(gr) && hi(b) ? 'b' : '?';
  }
  const quarters = async (e) => [await colourAt(e, 0.1, 0.1), await colourAt(e, 0.9, 0.1), await colourAt(e, 0.1, 0.9), await colourAt(e, 0.9, 0.9)].join('');
  const on = (id) => app().commands[id].checked();

  return [
    [G, 'pdf.tagAdd', 'tags added at the end, after the picked one and inside it make the tag tree', async () => {
      await open();
      await addTag('H1');
      const p = await addTag('P', 'after');
      await addTag('Span', 'inside');
      const got = shape(await tags());
      expect(got.includes('H1,P[Span]'), () => got);
      expect(p !== null && p !== undefined, 'the new tag is not picked');
    }, WEB],
    [G, 'pdf.tagUp', 'the picked tag goes one place up, then down again: the reading order', async () => {
      await open();
      await addTag('H1');
      const p = await addTag('P');
      panel().tag = p;
      await exec('pdf.tagUp');
      { const got = shape(await tags()); expect(got.includes('P,H1'), () => got); }
      await exec('pdf.tagDown');
      { const got = shape(await tags()); expect(got.includes('H1,P'), () => got); }
    }, WEB],
    [G, 'pdf.tagDown', 'the picked tag goes one place down', async () => {
      await open();
      const h = await addTag('H1');
      await addTag('P');
      panel().tag = h;
      await exec('pdf.tagDown');
      { const got = shape(await tags()); expect(got.includes('P,H1'), () => got); }
    }, WEB],
    [G, 'pdf.tagIn', 'the picked tag goes into the one before it, and out again', async () => {
      await open();
      await addTag('Div');
      const p = await addTag('P');
      panel().tag = p;
      await exec('pdf.tagIn');
      { const got = shape(await tags()); expect(got.includes('Div[P]'), () => got); }
      await exec('pdf.tagOut');
      { const got = shape(await tags()); expect(got.includes('Div,P'), () => got); }
    }, WEB],
    [G, 'pdf.tagOut', 'a tag inside another comes out after it', async () => {
      await open();
      await addTag('Div');
      const span = await addTag('Span', 'inside');
      panel().tag = span;
      await exec('pdf.tagOut');
      { const got = shape(await tags()); expect(got.includes('Div,Span'), () => got); }
    }, WEB],
    [G, 'pdf.tagDelete', 'the picked tag goes; its content stays on the page', async () => {
      await open();
      await addTag('H1');
      const p = await addTag('P');
      panel().tag = p;
      await exec('pdf.tagDelete');
      const now = shape(await tags());
      expect(!now.includes('P') && now.includes('H1'), () => now);
      expect((await core('pdf.toText', { id: ed().doc.id }))[0].includes('Alpha'), 'the text went');
    }, WEB],
    [G, 'pdf.tool.tagBox', 'a box drawn round words tags them as the type chosen; the reading order shows it', async () => {
      const e = await open();
      await exec('pdf.tool.tagBox');
      const done = drag(e, 0, [40, 40], [400, 140]);
      const box = await dialogBox('form');
      fill(box, { type: 'H2' });
      press(box, 'ok');
      await done;
      await until(async () => findTag(await tags(), 'H2'), 4000, 'the H2 tag');
      const boxes = await core('pdf.tagBoxes', { id: e.doc.id, page: 0 });
      expect(boxes.some((b) => b.type === 'H2'), () => JSON.stringify(boxes));
      await exec('pdf.tool.select');
    }, WEB],
    [G, 'pdf.readingOrder', 'numbered boxes over the tagged content of the pages, off again', async () => {
      const e = await open();
      await exec('pdf.tool.tagBox');
      const done = drag(e, 0, [40, 40], [400, 140]);
      const box = await dialogBox('form');
      fill(box, { type: 'P' });
      press(box, 'ok');
      await done;
      await exec('pdf.tool.select');
      await exec('pdf.readingOrder');
      await until(() => e.pagesEl.querySelector('.pdf-order .pdf-order-box:not(.untagged)'), 4000, 'the order boxes');
      expect(app().commands['pdf.readingOrder'].checked(), 'not shown as on');
      await exec('pdf.readingOrder');
      expect(!e.pagesEl.querySelector('.pdf-order'), 'the boxes stay');
    }, WEB],
    [G, 'pdf.tableEditor', 'the cells of a table tag: the first row made column headers', async () => {
      await open();
      const table = await addTag('Table');
      for (let r = 0; r < 2; r += 1) {
        panel().tag = table;
        const tr = await addTag('TR', 'inside');
        panel().tag = tr;
        await addTag('TD', 'inside');
        await addTag('TD', 'after');
      }
      panel().tag = table;
      await windowed('pdf.tableEditor', async (box) => {
        expect(box.querySelectorAll('[data-cell]').length === 4, () => `${box.querySelectorAll('[data-cell]').length} cells`);
        press(box, 'firstRow');
        await until(() => box.querySelectorAll('tr:first-child .pdf-tt-cell.head').length === 2, 2000, 'the header row');
      });
      const t2 = await core('pdf.tagTable', { id: ed().doc.id, tag: table });
      expect(t2.rows[0].cells.every((c) => c.type === 'TH' && c.scope === 'Column') && t2.rows[1].cells.every((c) => c.type === 'TD'), () => JSON.stringify(t2));
    }, WEB],
    [G, 'pdf.pageBoxes', 'sets the trim and bleed boxes of a page in millimetres', async () => {
      const e = await open();
      await form('pdf.pageBoxes', { trimOn: true, trimL: 10, trimT: 10, trimW: 190, trimH: 270, bleedOn: true, bleedL: 7, bleedT: 7, bleedW: 196, bleedH: 276, pages: '1' });
      const b = await core('pdf.boxes', { id: e.doc.id, page: 0 });
      expect(b.own.includes('trim') && b.own.includes('bleed') && near(b.trim[0], 10 * MM) && near(b.trim[2], 190 * MM) && near(b.bleed[0], 7 * MM), () => JSON.stringify(b));
      const b2 = await core('pdf.boxes', { id: e.doc.id, page: 1 });
      expect(!b2.own.includes('trim'), 'the second page changed too');
    }, WEB],
    [G, 'pdf.printerMarks', 'crop and bleed marks, registration marks and colour bars round the page on a larger sheet', async () => {
      const e = await open();
      const before = { ...e.doc.pages[0] };
      await form('pdf.printerMarks', { crop: true, bleed: true, registration: true, colorBars: true, pageInfo: true, bleedSize: 3 });
      const p = ed().doc.pages[0];
      expect(p.width > before.width + 20 && p.height > before.height + 20, () => `${before.width}×${before.height} → ${p.width}×${p.height}`);
      const b = await core('pdf.boxes', { id: ed().doc.id, page: 0 });
      expect(b.own.includes('trim'), () => `the page is the trim box: ${JSON.stringify(b)}`);
    }, WEB],
    [G, 'pdf.fixHairlines', 'lines too thin to print are made the width given; it says how many', async () => {
      const e = await open(drawnPdf('0.05 w 0 0 0 RG 100 100 m 400 100 l S 2 w 100 200 m 400 200 l S'));
      await form('pdf.fixHairlines', { below: 0.25, width: 0.5 });
      const n = e.doc.notes?.filter((x) => x.op === 'fixHairlines').pop();
      expect(n?.fixed === 1, () => JSON.stringify(e.doc.notes));
    }, WEB],
    [G, 'pdf.convertColors', 'the colours of the pages are turned into grey: the plates of red show no colour', async () => {
      const e = await open(drawnPdf('1 0 0 rg 100 100 300 300 re f'));
      const inks = async () => (await core('pdf.separations', { id: ed().doc.id, page: 0, scale: 0.2 })).inks;
      const cover = (list, name) => list.find((x) => x.name === name)?.coverage ?? 0;
      const before = await inks();
      expect(cover(before, 'Magenta') > 5, () => JSON.stringify(before));
      await form('pdf.convertColors', { to: 'gray' });
      const after = await inks();
      expect(cover(after, 'Magenta') < 0.5 && cover(after, 'Black') > 1, () => JSON.stringify(after));
      expect(e === ed(), 'another editor');
    }, WEB],
    [G, 'pdf.outputPreview', 'the plates of the page: each ink with its share, inks turned off and on, total ink', async () => {
      await open(drawnPdf('0 0 1 0 k 100 100 300 300 re f'));
      await windowed('pdf.outputPreview', async (box) => {
        const rows = [...box.querySelectorAll('[data-ink]')].map((x) => x.dataset.ink);
        expect(['Cyan', 'Magenta', 'Yellow', 'Black'].every((n) => rows.includes(n)), () => rows.join());
        expect(/\d/.test(box.querySelector('.pdf-sep-tac').textContent), 'no total ink');
        const canvas = box.querySelector('.pdf-sep-view canvas');
        await until(() => canvas.width > 0, 3000, 'the preview');
        const only = box.querySelector('[data-ink="Magenta"]');
        only.checked = false;
        only.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }, WEB],
    [G, 'pdf.flattenPreview', 'shows the see-through places of the page and flattens them into pictures', async () => {
      const e = await open(drawnPdf('/G1 gs 1 0 0 rg 100 100 200 200 re f', '/ExtGState << /G1 << /ca 0.5 /CA 0.5 >> >>'));
      const found = await core('pdf.transparency', { id: e.doc.id, page: 0 });
      expect(found.rects.length >= 1, () => JSON.stringify(found));
      await windowed('pdf.flattenPreview', (box) => {
        expect(box.querySelectorAll('.pdf-flat-box').length === found.rects.length, 'the places are not marked');
      }, 'flatten');
      const n = ed().doc.notes?.filter((x) => x.op === 'flattenTransparency').pop();
      expect(n?.pictures >= 1, () => JSON.stringify(ed().doc.notes));
      const left = await core('pdf.transparency', { id: ed().doc.id, page: 0 });
      expect(!left.rects.length, () => JSON.stringify(left));
    }, WEB],
    [G, 'pdf.editHeaderFooter', 'the header and footer put in before are read back into the form and changed in place', async () => {
      const e = await open();
      await form('pdf.headerFooter', { hc: 'Old head', fc: 'Page {n}' });
      const text = async () => (await core('pdf.toText', { id: e.doc.id })).join('\n');
      expect((await text()).includes('Old head'), 'no header');
      const done = exec('pdf.editHeaderFooter');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="hc"]').value === 'Old head', () => `the form has ${box.querySelector('[data-field="hc"]').value}`);
      fill(box, { hc: 'New head' });
      press(box, 'ok');
      await done;
      await settle();
      const now = await text();
      expect(now.includes('New head') && !now.includes('Old head'), () => now);
    }, WEB],
    [G, 'pdf.batesFiles', 'Bates numbers run on across the files chosen: the second file starts after the first', async () => {
      await closeOffice('pdf');
      const before = editors().length;
      fakeOpen([pdfFile(textPdf(['One a', 'One b']), 'one.pdf'), pdfFile(textPdf(['Two a']), 'two.pdf')]);
      const done = exec('pdf.batesFiles');
      const box = await dialogBox('form');
      fill(box, { prefix: 'CASE-', start: 1, digits: 4 });
      press(box, 'ok');
      await done;
      await until(() => editors().length >= before + 2, 8000, 'the two numbered files');
      const docs = editors().slice(-2);
      const texts = [];
      for (const d of docs) texts.push((await core('pdf.toText', { id: d.editor.doc.id })).join('|'));
      const all = texts.join(' ');
      expect(all.includes('CASE-0001') && all.includes('CASE-0002') && all.includes('CASE-0003'), () => all);
    }, WEB],
    [G, 'pdf.actionWizard', 'steps chosen in turn over this file: a watermark and page numbers in one go', async () => {
      await open();
      const before = editors().length;
      await form('pdf.actionWizard', { watermark: true, mark: 'DRAFT', pageNumbers: true, which: 'this' });
      await until(() => editors().length > before, 8000, 'the finished file');
      const d = editors().at(-1);
      const got = (await core('pdf.toText', { id: d.editor.doc.id })).join('|');
      expect(got.includes('DRAFT') && /1\s*\/\s*2/.test(got), () => got);
    }, WEB],
    [G, 'pdf.makePortfolio', 'files of any kind made into a portfolio: a cover page and each file inside', async () => {
      const before = editors().length;
      fakeOpen([pdfFile(textPdf(['Inside']), 'inside.pdf'), new File(['plain words'], 'notes.txt', { type: 'text/plain' })]);
      await exec('pdf.makePortfolio');
      await until(() => editors().length > before, 8000, 'the portfolio');
      const e = await until(() => ed(), 3000, 'the editor');
      const p = await core('pdf.portfolio', { id: e.doc.id });
      expect(p?.files?.length === 2 && p.files.some((f) => f.name === 'notes.txt'), () => JSON.stringify(p));
    }, WEB],
    [G, 'pdf.portfolio', 'the portfolio\'s files in a table: the view, a column of its own and the values typed in', async () => {
      const r = await core('pdf.portfolioMake', { files: [{ name: 'a.txt', data: btoa('a') }, { name: 'b.txt', data: btoa('b') }], cover: 'Two files' });
      const e = await open(r.data, 'folio.pdf');
      await windowed('pdf.portfolio', (box) => {
        expect(box.querySelectorAll('[data-file]').length === 2, 'not two files');
        box.querySelector('[name="folioView"][value="tile"]').checked = true;
        box.querySelector('[data-new-column]').value = 'Owner';
      });
      const p = await core('pdf.portfolio', { id: e.doc.id });
      expect(p.view === 'tile' && p.fields.some((f) => f.name === 'Owner'), () => JSON.stringify(p));
    }, WEB],
    [A, 'pdf.turnViewRight', 'the view turns a quarter to the right; the file does not change', async () => {
      const e = await open();
      await exec('pdf.turnViewRight');
      await settle();
      expect(e.viewTurn === 90 && on('pdf.turnViewRight'), () => `turned ${e.viewTurn}`);
      expect(!e.dirty, 'the file was changed');
      await exec('pdf.turnViewLeft');
      expect(!e.viewTurn, () => `turned ${e.viewTurn}`);
    }],
    [A, 'pdf.turnViewLeft', 'the view turns a quarter to the left', async () => {
      const e = await open();
      await exec('pdf.turnViewLeft');
      await settle();
      expect(((e.viewTurn % 360) + 360) % 360 === 270, () => `turned ${e.viewTurn}`);
      await exec('pdf.turnViewRight');
    }],
    [A, 'pdf.rulers', 'rulers along each page; a guide pulled out of one, Alt-free', async () => {
      const e = await open();
      await exec('pdf.rulers');
      const ruler = await until(() => e.pagesEl.querySelector('.pdf-ruler.left'), 3000, 'the rulers');
      expect(on('pdf.rulers'), 'not shown as on');
      const r = ruler.getBoundingClientRect(); const page = e.pagesEl.children[0].getBoundingClientRect();
      const at = (x) => ({ clientX: x, clientY: r.top + 40, bubbles: true, button: 0, pointerId: 1 });
      ruler.dispatchEvent(new PointerEvent('pointerdown', { ...at(r.left + 4), buttons: 1 }));
      window.dispatchEvent(new PointerEvent('pointermove', { ...at(page.left + 100 * e.scale), buttons: 1 }));
      window.dispatchEvent(new PointerEvent('pointerup', at(page.left + 100 * e.scale)));
      await settle();
      expect(e.aids.guides.length === 1 && e.aids.guides[0].dir === 'x' && near(e.aids.guides[0].at, 100, 1), () => JSON.stringify(e.aids.guides));
      expect(e.pagesEl.querySelector('.pdf-aids line.guide'), 'the guide is not drawn');
      await exec('pdf.rulers');
      expect(!e.pagesEl.querySelector('.pdf-ruler'), 'the rulers stay');
    }],
    [A, 'pdf.clearGuides', 'takes every guide away', async () => {
      const e = await open();
      await exec('pdf.rulers');
      e.aids.guides.push({ dir: 'y', at: 200 }, { dir: 'x', at: 50 });
      expect(app().commands['pdf.clearGuides'].enabled(), 'off with guides there');
      await exec('pdf.clearGuides');
      expect(!e.aids.guides.length && !e.pagesEl.querySelector('line.guide'), 'guides stay');
      expect(!app().commands['pdf.clearGuides'].enabled(), 'on with no guides');
      await exec('pdf.rulers');
    }],
    [A, 'pdf.grid', 'a grid over the pages, off again', async () => {
      const e = await open();
      await exec('pdf.grid');
      await until(() => e.pagesEl.querySelectorAll('.pdf-aids-svg line').length > 20, 3000, 'the grid lines');
      expect(on('pdf.grid'), 'not shown as on');
      await exec('pdf.grid');
      expect(!e.pagesEl.querySelector('.pdf-aids'), 'the grid stays');
    }],
    [A, 'pdf.gridSize', 'the grid step set in millimetres; snapping on with it', async () => {
      const e = await open();
      await form('pdf.gridSize', { step: 5, snap: true });
      expect(e.aids.grid && near(e.aids.step, 5 * MM, 0.01) && e.aids.snap, () => JSON.stringify(e.aids));
      const lines = e.pagesEl.children[0].querySelectorAll('.pdf-aids-svg line').length;
      expect(lines > Math.floor(612 / (5 * MM)), () => `${lines} lines`);
      await exec('pdf.grid'); await exec('pdf.snap');
    }, WEB],
    [A, 'pdf.snap', 'points keep to the grid and guides while snapping is on', async () => {
      const e = await open();
      await exec('pdf.grid');
      await exec('pdf.snap');
      e.aids.guides.push({ dir: 'x', at: 77 });
      const to = e.snapTo();
      expect(on('pdf.snap') && to && near(to.step, 10 * MM, 0.01) && to.xs.includes(77), () => JSON.stringify(to));
      await exec('pdf.snap');
      expect(e.snapTo() === null, 'still snapping');
      await exec('pdf.grid'); await exec('pdf.clearGuides');
    }],
    [A, 'pdf.loupe', 'a glass shows the page larger under the pointer, gone again', async () => {
      const e = await open();
      await exec('pdf.loupe');
      expect(on('pdf.loupe'), 'not shown as on');
      const page = e.pagesEl.children[0].getBoundingClientRect();
      const move = () => e.pagesEl.children[0].dispatchEvent(new PointerEvent('pointermove', { clientX: page.left + 80 * e.scale, clientY: page.top + 80 * e.scale, bubbles: true }));
      move();
      const glass = await until(() => document.querySelector('canvas.pdf-loupe:not([hidden])'), 3000, 'the glass');
      await until(async () => { move(); await settle(); const d = glass.getContext('2d').getImageData(0, 0, 240, 240).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 120) return true; return false; }, 8000, 'the words drawn in the glass');
      await exec('pdf.loupe');
      expect(!document.querySelector('canvas.pdf-loupe') && !on('pdf.loupe'), 'the glass stays');
    }],
    [A, 'pdf.tool.articleBox', 'boxes drawn one after another make an article thread', async () => {
      const e = await open();
      await exec('pdf.tool.articleBox');
      for (const [from, to, more] of [[[40, 40], [300, 200], true], [[40, 220], [300, 400], false]]) {
        const done = drag(e, 0, from, to);
        const box = await dialogBox('form');
        fill(box, { title: 'Story', more });
        press(box, 'ok');
        await done;
      }
      const list = await until(async () => { const a = await core('pdf.articles', { id: e.doc.id }); return a.length && a; }, 4000, 'the thread');
      expect(list[0].title === 'Story' && list[0].beads.length === 2 && list[0].beads[1].page === 0, () => JSON.stringify(list));
      await exec('pdf.tool.select');
    }, WEB],
    [A, 'pdf.articles', 'the threads listed; Next goes along the boxes', async () => {
      const e = await open();
      await e.edit('addArticle', [{ op: 'addArticle', title: 'Story', beads: [{ page: 0, rect: [40, 40, 200, 100] }, { page: 1, rect: [40, 300, 200, 100] }] }]);
      await windowed('pdf.articles', async (box) => {
        await until(() => e.pagesEl.querySelector('.pdf-bead'), 3000, 'the first box marked');
        expect(box.querySelector('.pdf-article-at').textContent.trim() === '1 / 2', () => box.querySelector('.pdf-article-at').textContent);
        box.querySelector('[data-bead="1"]').click();
        await settle();
        expect(box.querySelector('.pdf-article-at').textContent.trim() === '2 / 2', () => box.querySelector('.pdf-article-at').textContent);
        expect(e.pagesEl.children[1].querySelector('.pdf-bead'), 'the second box is not marked');
      });
      expect(!e.pagesEl.querySelector('.pdf-bead'), 'the marks stay');
    }, WEB],
    [A, 'pdf.transition', 'a page transition kept in the file for full-screen showing', async () => {
      const e = await open();
      await form('pdf.transition', { style: 'Wipe', duration: 2, advance: 5, pages: '2' });
      const list = await core('pdf.transitions', { id: e.doc.id });
      const t2 = list.find((x) => x.page === 1);
      expect(t2 && t2.style === 'Wipe' && near(t2.duration, 2, 0.01) && near(t2.advance, 5, 0.01) && !list.some((x) => x.page === 0), () => JSON.stringify(list));
    }, WEB],
    [A, 'pdf.tool.measurePerimeter', 'measures the length round connected lines', async () => {
      const e = await open();
      await exec('pdf.tool.measurePerimeter');
      for (const p of [[100, 300], [172, 300], [172, 372]]) await drag(e, 0, p, p);
      e.scroll.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await until(async () => (await notes(0)).find((a) => /50\.8 mm/.test(a.contents ?? '')), 4000, 'the perimeter');
      await exec('pdf.tool.select');
    }],
    [A, 'pdf.exportMeasures', 'the measurements of the file saved as a table', async () => {
      const e = await open();
      await exec('pdf.tool.measure');
      await drag(e, 0, [100, 300], [172, 300]);
      await until(async () => (await notes(0)).find((a) => a.measure), 4000, 'the measurement');
      await exec('pdf.tool.select');
      const save = fakeSave();
      try {
        await exec('pdf.exportMeasures');
        const f = await until(() => save.saved[0], 4000, 'the table');
        const text = new TextDecoder().decode(save.bytes(f));
        expect(f.name.endsWith('.csv') && text.split('\r\n').length >= 3 && /"25\.4"/.test(text) && /"mm"/.test(text), text);
      } finally { save.restore(); }
    }, WEB],
    [A, 'pdf.flipImageH', 'the picture mirrored left to right', async () => {
      const e = await withPicture();
      expect(await quarters(e) === 'rbgy', 'the picture is not as drawn');
      await exec('pdf.flipImageH');
      await until(async () => (await quarters(e)) === 'bryg', 5000, 'the picture mirrored');
      e.setTool('select');
    }],
    [A, 'pdf.flipImageV', 'the picture mirrored top to bottom', async () => {
      const e = await withPicture();
      await exec('pdf.flipImageV');
      await until(async () => (await quarters(e)) === 'gyrb', 5000, 'the picture mirrored');
      e.setTool('select');
    }],
    [A, 'pdf.tool.cropPicture', 'a box over the picture keeps only that part of it', async () => {
      const e = await withPicture();
      await exec('pdf.tool.cropPicture');
      await drag(e, 0, [90, 290], [140, 370]);
      await until(() => e.selectedImage && near(e.selectedImage.rect[2], 40, 1.5) && near(e.selectedImage.rect[3], 60, 1.5), 5000, 'the picture cut');
      expect(await quarters(e) === 'rrgg', 'the picture keeps the wrong part');
      e.setTool('select');
    }],
    [A, 'pdf.adjustImage', 'brightness turned down darkens the picture', async () => {
      const e = await withPicture();
      await windowed('pdf.adjustImage', async (box) => {
        const el = box.querySelector('[data-adjust="brightness"]');
        el.value = '0';
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await until(async () => (await quarters(e)) === 'kkkk', 5000, 'the picture darkened');
      e.setTool('select');
    }, WEB],
    [A, 'pdf.insertMedia', 'a film chosen, then its box drawn, plays in the page', async () => {
      const e = await open();
      fakeOpen([new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50])], 'clip.mp4', { type: 'video/mp4' })]);
      await exec('pdf.insertMedia');
      await until(() => e.tool === 'mediaBox', 4000, 'the box tool');
      await drag(e, 0, [100, 300], [300, 450]);
      const m = await until(async () => (await core('pdf.media', { id: e.doc.id })).find((x) => x.name === 'clip.mp4'), 4000, 'the film');
      expect(m.page === 0 && m.kind === 'film' && e.tool === 'select', () => JSON.stringify(m));
    }, WEB],
    [A, 'pdf.tool.mediaBox', 'a box drawn first, then the sound chosen', async () => {
      const e = await open();
      fakeOpen([new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69])], 'tone.wav', { type: 'audio/wav' })]);
      await exec('pdf.tool.mediaBox');
      await drag(e, 0, [100, 300], [200, 340]);
      const m = await until(async () => (await core('pdf.media', { id: e.doc.id })).find((x) => x.name === 'tone.wav'), 4000, 'the sound');
      expect(m.kind === 'sound', () => JSON.stringify(m));
    }, WEB],
    [A, 'pdf.tool.sound', 'a sound comment recorded where the page is pressed', async () => {
      const e = await open();
      const real = navigator.mediaDevices.getUserMedia;
      const ac = new AudioContext();
      const osc = ac.createOscillator(); const dest = ac.createMediaStreamDestination();
      osc.connect(dest); osc.start();
      navigator.mediaDevices.getUserMedia = async () => dest.stream;
      try {
        await exec('pdf.tool.sound');
        const done = drag(e, 0, [200, 200], [200, 200]);
        const box = await dialogBox();
        await new Promise((r) => setTimeout(r, 700));
        press(box, 'ok');
        await done;
        const a = await until(async () => (await notes(0)).find((x) => x.type === 'sound'), 5000, 'the sound comment');
        expect(near(a.rect[0], 190, 2) && near(a.rect[1], 190, 2), () => JSON.stringify(a.rect));
      } finally { navigator.mediaDevices.getUserMedia = real; osc.stop(); await ac.close(); e.setTool('select'); }
    }, WEB],
  ];
}
