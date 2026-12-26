// The context menus: what applies to the thing selected (text, a picture, a cell, a shape, a chart, a
// page …) as strips of icons, nothing that cannot be used, each command once
// (loaded by test/checks.js, which passes its helpers). Each check: [group, command id, what it shows, fn, opts?].
export default function checks(h) {
  const { app, expect, until, settle, setDoc, selectText, closeOffice, textPdf, WEB } = h;

  const menu = () => document.querySelector('.popup-menu[data-depth="0"]');
  const esc = async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); };
  /** Right click in the middle of the selected text. */
  async function open(target) {
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 2 }));
    const box = await until(menu, 4000, 'the context menu');
    await settle();
    return box;
  }
  /** Selects `word` in the element. */
  function pick(root, word) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && !node.data.includes(word));
    expect(node, `no text ${word}`);
    const at = node.data.indexOf(word);
    getSelection().setBaseAndExtent(node, at, node, at + word.length);
    return node.parentElement;
  }
  /** Strips of one width, first in the menu; every button in its column, named, usable, there once; the name below. */
  function measure(box) {
    const strips = [...box.querySelectorAll('.menu-tools')];
    // (Text: its font, size and style stand above the strips, its commands by name below.)
    const look = box.querySelector('.menu-look');
    expect(strips.length && box.firstElementChild === (look ?? strips[0]) && (!look || look.nextElementSibling === strips[0]), () => `${strips.length} strips; selected: “${getSelection()}”; the menu: ${[...box.querySelectorAll('.menu-label')].slice(0, 5).map((x) => x.textContent)}`);
    const columns = Number(strips[0].dataset.columns);
    expect(columns <= 10 && strips.every((s) => Number(s.dataset.columns) === columns), () => `${strips.map((s) => s.dataset.columns)} columns`);
    const lefts = [];
    for (const strip of strips) {
      [...strip.children].forEach((b, i) => {
        const q = b.getBoundingClientRect();
        lefts[i % columns] ??= q.left;
        expect(Math.abs(q.width - 30) < 0.5 && Math.abs(q.height - 30) < 0.5, () => `${b.textContent} is ${q.width}×${q.height}`);
        expect(Math.abs(q.left - lefts[i % columns]) < 0.5, () => `${b.textContent} is out of its column`);
        expect(q.right <= innerWidth && q.bottom <= innerHeight, () => `${b.textContent} is cut off`);
      });
    }
    const buttons = strips.flatMap((s) => [...s.children]);
    expect(buttons.every((b) => b.querySelector('svg') && b.getAttribute('aria-label') && (b.title || b.dataset.tip)), 'a button without a picture or a name');
    const off = [...box.querySelectorAll('.menu-item:disabled')].map((b) => b.textContent.trim());
    expect(!off.length, () => `cannot be used: ${off}`);
    const names = [...box.querySelectorAll('.menu-item')].map((b) => b.querySelector('.menu-label').textContent);
    expect(new Set(names).size === names.length, () => `twice: ${names.filter((n, i) => names.indexOf(n) !== i)}`);
    // Each button has a picture of its own: no two commands of a menu look the same.
    const pics = buttons.map((b) => b.querySelector('svg').dataset.icon);
    const repeats = buttons.filter((b, i) => pics.indexOf(pics[i]) !== i || pics.lastIndexOf(pics[i]) !== i);
    expect(!repeats.length, () => `the same icon: ${repeats.map((b) => `${b.querySelector('.menu-label').textContent} (${b.querySelector('svg').dataset.icon})`).join(', ')}`);
    expect(box.getBoundingClientRect().width < 420, () => `the menu is ${box.getBoundingClientRect().width} px wide`);
    expect(buttons.every((b) => b.title), 'a button without a name in its tooltip');
    // No empty rows: every row holds something and follows the one before closely.
    const rows = [...box.children].map((x) => ({ x, r: x.getBoundingClientRect() }));
    const blank = rows.filter(({ x, r }, i) => (!x.matches('.menu-sep') && !x.textContent.trim() && !x.querySelector('svg, input')) || (i && r.top - rows[i - 1].r.bottom > 8) || (x.matches('.menu-sep') && (!i || i === rows.length - 1 || rows[i - 1].x.matches('.menu-sep'))));
    expect(!blank.length, () => `empty rows: ${blank.map(({ x, r }) => `${x.className} ${Math.round(r.top)}+${Math.round(r.height)}`).join(', ')}`);
    const of = (id) => [...box.querySelectorAll('.menu-item:not(.menu-combo)')].find((b) => b.querySelector('.menu-label').textContent === translate(app().commands[id].label)) ?? null;
    of.all = (has, not) => {
      const no = has.filter((id) => !of(id)); const yes = not.filter(of);
      expect(!no.length && !yes.length, () => `missing: ${no}; should not be there: ${yes}; there: ${names}`);
    };
    return of;
  }
  /** Right click on an element (or a point of it). */
  async function press(el, dx, dy) {
    const q = el.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, clientX: q.left + (dx ?? q.width / 2), clientY: q.top + (dy ?? q.height / 2), button: 2 };
    const to = document.elementFromPoint(at.clientX, at.clientY) ?? el;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) to.dispatchEvent(new (type[0] === 'p' ? PointerEvent : MouseEvent)(type, { ...at, pointerId: 1 }));
    (document.elementFromPoint(at.clientX, at.clientY) ?? el).dispatchEvent(new MouseEvent('contextmenu', at));
    const box = await until(menu, 4000, 'the context menu');
    await settle();
    return box;
  }
  let translate = null;
  const ready = async () => { translate ??= (await h.mod('/src/i18n.js')).t; };

  return [
    ['format', 'bold', 'selected text: the context menu has its commands in rows of icons, and they work', async () => {
      await ready();
      const v = await setDoc('<p>One chosen word here</p>');
      const p = v.body.querySelector('p');
      selectText(p, 'chosen');
      let button = measure(await open(p));
      expect(button('bold').getAttribute('aria-checked') === 'false', 'bold is shown as on');
      button('bold').click();
      await until(() => /700|bold/.test(getComputedStyle(pick(v.body, 'chosen')).fontWeight), 3000, 'the word bold');
      const el = pick(v.body, 'chosen');
      button = measure(await open(el));
      expect(button('bold').getAttribute('aria-checked') === 'true', 'bold is not shown as on');
      // The keys go along the rows and from row to row.
      const key = (k) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      button('bold').focus(); key('ArrowRight');
      expect(document.activeElement === button('italic'), () => `→ went to ${document.activeElement.textContent}`);
      key('ArrowDown');
      expect(document.activeElement.matches('.menu-tool') && document.activeElement.getBoundingClientRect().top > button('italic').getBoundingClientRect().top, () => `↓ went to ${document.activeElement.textContent}`);
      // The commands of the clipboard, the link and the comment: by name in a list, each on a row of its own.
      const rows = ['cut', 'copy', 'paste', 'link', 'comment'].map((id) => button(id));
      expect(rows.every((x) => x && !x.matches('.menu-tool') && x.querySelector('.menu-label').getBoundingClientRect().width > 20), 'cut, copy, paste, link or comment is not in the list');
      // A colour: its menu opens at the pointer, and the colour goes on the word.
      button('textColor').click();
      const swatch = await until(() => [...document.querySelectorAll('.popup-menu .menu-item:has(.menu-swatch)')][3], 3000, 'the colours');
      const color = swatch.querySelector('.menu-label').textContent.toLowerCase();
      swatch.click();
      await settle();
      const rgb = getComputedStyle(pick(v.body, 'chosen')).color.match(/\d+/g).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
      expect(`#${rgb}` === color, () => `#${rgb}, not ${color}`);
    }, WEB],
    ['format', 'fontGrow', 'selected text: the context menu shows the font, size and style and sets them: lists, a typed size, − and +; the menu stays open', async () => {
      await ready();
      const v = await setDoc('<p>One chosen word here</p>');
      const word = () => getComputedStyle(pickless(v.body, 'chosen'));
      const pickless = (root, text) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && !n.data.includes(text)); return n.parentElement; };
      const pt = (n) => until(() => Math.abs(parseFloat(word().fontSize) - n * 96 / 72) < 0.6, 3000, () => `the word in ${n} pt, not ${word().fontSize}`);
      const size = () => menu().querySelector('.menu-size-value');
      const drop = async (kind) => {
        menu().querySelector(`.menu-${kind}`).click();
        const sub = await until(() => document.querySelector('.popup-menu[data-depth="1"]'), 3000, `the list of ${kind}`);
        const a = sub.getBoundingClientRect(); const f = menu().querySelector(`.menu-${kind}`).getBoundingClientRect();
        expect(a.height <= 342 && (a.top >= f.bottom - 1 || a.bottom <= f.top + 1), () => `the list of ${kind}: ${a.height} high, at ${a.top}, its field ends at ${f.bottom}`);
        return sub;
      };
      const entry = (sub, label) => [...sub.querySelectorAll('.menu-item')].find((b) => b.querySelector('.menu-label').textContent === label);
      selectText(v.body.querySelector('p'), 'chosen');
      measure(await open(v.body.querySelector('p')));
      expect(menu().querySelector('.menu-font .menu-value').textContent && size().value === '11', () => `shown: ${menu().querySelector('.menu-font .menu-value').textContent}, ${size().value}`);
      // The parts of the row: − size + side by side, − on the left, + on the right.
      const [less, more] = menu().querySelectorAll('.menu-step');
      expect(less.getBoundingClientRect().right <= size().getBoundingClientRect().left + 1 && more.getBoundingClientRect().left >= size().getBoundingClientRect().right - 1, '− and + are not on both sides of the size');
      let sub = await drop('font');
      const names = [...sub.querySelectorAll('.menu-item .menu-label')].map((x) => x.textContent);
      expect(!names.some((n) => n.includes(' – ')), 'the fonts are cut into parts');
      expect([...sub.querySelectorAll('.menu-item')].every((x) => x.getBoundingClientRect().height >= 27.5), 'the rows of the list are squeezed');
      const font = names.find((f) => /^(Georgia|Arial|Verdana|Tahoma)$/.test(f));
      expect(font, 'no ordinary font in the list');
      entry(sub, font).click();
      await until(() => word().fontFamily.includes(font), 3000, `the word in ${font}`);
      expect(menu() && !document.querySelector('.popup-menu[data-depth="1"]') && menu().querySelector('.menu-font .menu-value').textContent === font, 'the menu closed or shows another font');
      more.click(); await pt(12); more.click(); await pt(14); less.click(); await pt(12);
      expect(size().value === '12', () => `after + + −: ${size().value}`);
      size().focus(); size().value = '17.5'; size().dispatchEvent(new Event('change', { bubbles: true })); await pt(17.5);
      sub = await drop('size-list'); entry(sub, '20').click(); await pt(20);
      sub = await drop('style');
      for (const key of ['style.p', 'style.title', 'style.h1']) expect(entry(sub, translate(key)), () => `no “${translate(key)}” among the styles`);
      expect(entry(sub, translate('style.p')).getAttribute('aria-checked') === 'true', 'the body style is not ticked');
      entry(sub, translate('style.h1')).click();
      await until(() => pickless(v.body, 'chosen').closest('h1'), 3000, 'the paragraph a heading');
      await esc();
      expect(getSelection().toString() === 'chosen', () => `selected: “${getSelection()}”`);
      // Opened again: the current ones; a typed size and Enter close it.
      await open(pickless(v.body, 'chosen'));
      expect(menu().querySelector('.menu-font .menu-value').textContent === font && size().value === '20' && menu().querySelector('.menu-style .menu-value').textContent === translate('style.h1'), () => `shown: ${[...menu().querySelectorAll('.menu-value')].map((x) => x.textContent)}, ${size().value}`);
      size().focus(); size().value = '30';
      size().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await pt(30); expect(!menu(), 'Enter does not close the menu');
    }, WEB],
    ['format', 'alignCenter', 'a caret has what can be done there (nothing to cut or copy); selected words of a cell have the text and the table', async () => {
      await ready();
      const v = await setDoc('<p>Plain text</p><table class="grid" data-borders="grid"><tr><td>cell words</td><td>b</td></tr></table>');
      const p = v.body.querySelector('p');
      h.caretAt(p, 2);
      const plain = measure(await press(p, 5, 5));
      plain.all(['paste', 'pasteText', 'bold', 'alignCenter', 'link'], ['cut', 'copy', 'rowAbove', 'cellTop']);
      await esc();
      const td = pick(v.body, 'words');
      const button = measure(await open(td));
      button.all(['cut', 'bold'], []);
      const own = [...menu().items].find((x) => x.label === translate('menu.table'));
      for (const id of ['rowAbove', 'deleteCol', 'cellMiddle']) expect(JSON.stringify(own?.items).includes(`"${id}"`), `${id} is not under the table's commands`);
      button('alignCenter').click();
      await until(() => [...v.body.querySelectorAll('td, td p')].some((x) => x.textContent.includes('words') && getComputedStyle(x).textAlign === 'center'), 3000, 'the cell centred');
    }, WEB],
    ['slide', 'sl.bold', 'selected text in a shape: the same strip of icons; its font, size and style lists', async () => {
      await ready();
      await closeOffice('slide');
      await app().newOffice('slide');
      const e = await until(() => app().activeEditor('slide'), 5000, 'the presentation');
      await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
      await settle();
      const id = e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 240, h: 100, text: { paragraphs: [{ runs: [{ text: 'Alpha Beta', size: 18 }] }], vAlign: 'middle', wrap: true } }).id;
      await settle();
      e.startEditing(id);
      const button = measure(await open(pick(e.editing.box, 'Beta')));
      button('sl.bold').click();
      await settle();
      // The size and the style lists of the menu: 28 for “Alpha”, the title style (40, bold) for “Beta”.
      const choose = async (word, kind, label) => {
        measure(await open(pick(e.editing.box, word)));
        menu().querySelector(`.menu-${kind}`).click();
        const sub = await until(() => document.querySelector('.popup-menu[data-depth="1"]'), 3000, `the list of ${kind}`);
        const item = [...sub.querySelectorAll('.menu-item')].find((x) => x.querySelector('.menu-label').textContent === label);
        expect(item, () => `no ${label}`);
        item.click(); await settle(); await esc();
      };
      await choose('Alpha', 'size-list', '28');
      await choose('Beta', 'style', translate('style.title'));
      e.finishEditing?.();
      await settle();
      const runs = e.find(id).text.paragraphs[0].runs;
      expect(runs.find((x) => x.text.includes('Beta'))?.bold && !runs.find((x) => x.text.startsWith('Alpha'))?.bold, () => JSON.stringify(runs));
      expect(runs.find((x) => x.text.startsWith('Alpha'))?.size === 28 && runs.find((x) => x.text.includes('Beta'))?.size === 40, () => `sizes: ${JSON.stringify(runs)}`);
      await closeOffice('slide');
    }, WEB],
    ['sheet', 'sh.bold', 'selected text in a sheet’s shape: the same strip of icons', async () => {
      await ready();
      await closeOffice('sheet');
      await app().newOffice('sheet');
      const s = await until(() => app().activeEditor('sheet'), 5000, 'the workbook');
      const l = await until(() => s.shapes, 4000, 'the shape layer');
      const id = l.insert({ type: 'shape', shape: 'rect', x: 150, y: 60, w: 160, h: 60, text: { paragraphs: [{ runs: [{ text: 'Alpha Beta', size: 11 }] }], vAlign: 'middle', wrap: true } }).id;
      l.startEditing(id);
      await settle();
      const button = measure(await open(pick(l.editing.box, 'Beta')));
      button('sh.italic').click();
      await settle();
      l.finishEditing();
      await settle();
      const runs = l.find(id).text.paragraphs[0].runs;
      expect(runs.find((x) => x.text === 'Beta')?.italic, () => JSON.stringify(runs));
      await l.settled();
      await closeOffice('sheet');
    }, WEB],
    ['pdf', 'pdf.tool.highlight', 'selected text of a page: copy and the marks in one row; a mark goes on at once', async () => {
      await ready();
      await closeOffice('pdf');
      await app().openOfficeBytes('check.pdf', textPdf(['Alpha page one']));
      const e = await until(() => app().activeEditor('pdf'), 5000, 'the PDF editor');
      await until(() => e.pagesEl?.querySelector('.pdf-img[src]'), 8000, 'the first page drawn');
      await h.sleep(300);
      const word = await until(() => [...e.pagesEl.querySelectorAll('span')].find((x) => x.textContent.includes('Alpha')), 8000, 'the text of the page');
      await settle();
      const button = measure(await open(pick(word, 'Alpha')));
      button('pdf.tool.highlight').click();
      const marks = () => e.annots.get(0) ?? [];
      await until(() => marks().length === 1, 5000, () => `${marks().length} marks`);
      expect(e.tool === 'select', () => `the tool is ${e.tool}`);
      await closeOffice('pdf');
    }, WEB],
    ['insert', 'picture', 'a picture: its own commands, none of the text or of a table', async () => {
      await ready();
      const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const v = await setDoc(`<p>Before <img src="${px}" style="width:120px;height:80px" alt=""> after</p>`);
      const button = measure(await press(v.body.querySelector('img')));
      button.all(['cut', 'copy', 'objectProps', 'objectFront', 'rotateRight', 'caption'], ['bold', 'alignJustify', 'rowAbove', 'lineSpacing']);
      await esc();
    }, WEB],
    ['slide', 'sl.delete', 'a shape, a picture, a table and the bare slide each have their own commands', async () => {
      await ready();
      await closeOffice('slide');
      await app().newOffice('slide');
      const e = await until(() => app().activeEditor('slide'), 5000, 'the presentation');
      await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
      await settle();
      const shape = e.insert({ type: 'shape', shape: 'rect', x: 60, y: 60, w: 200, h: 90, text: { paragraphs: [{ runs: [{ text: 'Alpha', size: 18 }] }], vAlign: 'middle', wrap: true } }).id;
      await settle();
      const at = (id) => e.canvas.querySelector(`[data-id="${id}"]`);
      let button = measure(await press(at(shape)));
      button.all(['copy', 'sl.delete', 'sl.editText', 'sl.bringFront', 'sl.link'], ['sl.newSlide', 'sl.cropPicture', 'sl.rowAbove', 'sl.ungroup']);
      await esc();
      const stage = e.canvas.querySelector('.sp-slide').getBoundingClientRect();
      e.select?.([]);
      button = measure(await press(e.canvas.querySelector('.sp-slide'), stage.width - 6, stage.height - 6));
      button.all(['sl.newSlide', 'sl.background', 'sl.transition'], ['cut', 'sl.delete', 'sl.bringFront']);
      await esc();
      await closeOffice('slide');
    }, WEB],
    ['sheet', 'sh.formatCells', 'cells, whole rows and a sheet tab each have their own commands', async () => {
      await ready();
      await closeOffice('sheet');
      await app().newOffice('sheet');
      const s = await until(() => app().activeEditor('sheet'), 5000, 'the workbook');
      s.select(1, 1);
      await settle();
      const cell = () => { const c = s.cellRect(1, 1); return [c.x + 8, c.y + 6]; };
      let button = measure(await press(s.scroller, ...cell()));
      button.all(['cut', 'copy', 'paste', 'sh.formatCells', 'sh.bold', 'sh.fillColor'], ['sh.autoFitRows', 'sh.tabColor', 'sh.editChart', 'sh.pivotRefresh']);
      await esc();
      // The font and size of the cells: − and + and a typed size, with the menu open.
      await press(s.scroller, ...cell()); await until(menu, 3000, 'the menu of the cell');
      const field = menu().querySelector('.menu-size-value'); const styled = () => s.style(s.cell(1, 1))?.size;
      expect(field.value === '11', () => `the size shown is ${field.value}`);
      menu().querySelectorAll('.menu-step')[1].click(); await until(() => styled() === 12, 3000, () => `12, not ${styled()}`);
      field.focus(); field.value = '19'; field.dispatchEvent(new Event('change', { bubbles: true })); await until(() => styled() === 19, 3000, () => `19, not ${styled()}`);
      await esc();
      const tab = document.querySelector('[data-sheet-tab], .sheet-tab');
      button = measure(await press(tab));
      button.all(['sh.insertSheet', 'sh.renameSheet', 'sh.tabColor'], ['cut', 'sh.formatCells', 'sh.deleteSheet', 'sh.unhideSheet']);
      await esc();
      await closeOffice('sheet');
    }, WEB],
    ['pdf', 'pdf.properties', 'a page without a selection: nothing to copy; a thumbnail: the commands of pages', async () => {
      await ready();
      await closeOffice('pdf');
      await app().openOfficeBytes('check.pdf', textPdf(['Alpha page one', 'Beta page two']));
      const e = await until(() => app().activeEditor('pdf'), 5000, 'the PDF editor');
      const page = await until(() => e.pagesEl?.querySelector('.pdf-img[src]'), 8000, 'the first page drawn');
      getSelection().removeAllRanges();
      let button = measure(await press(page.parentElement, 200, 260));
      button.all(['selectAll', 'pdf.tool.note', 'pdf.rotateRight', 'pdf.deletePage'], ['copy', 'cut', 'pdf.replaceImage']);
      await esc();
      // (A check before this one may have left another tab of the panel, or the panel shut.)
      app().updateSettings({ leftOpen: true }, { quiet: true });
      const shown = (selector) => { const el = document.querySelector(`#left-panel ${selector}`); return el?.getClientRects().length ? el : null; };
      (await until(() => shown('[data-panel-tab="left:thumbs"]'), 8000, 'the left panel open')).click();
      const thumb = await until(() => shown('[data-thumb]'), 8000, 'the thumbnails');
      button = measure(await press(thumb));
      button.all(['pdf.insertBlank', 'pdf.deletePage', 'pdf.extract'], ['pdf.tool.note', 'copy']);
      await esc();
      await closeOffice('pdf');
    }, WEB],
    ['pdf', 'pdf.tool.editShape', 'a drawing of the page: cut, copy, duplicate, its colours, line, turn and delete; beside it the commands of the page', async () => {
      await ready();
      await closeOffice('pdf');
      const drawing = '0.8 0 0 rg 100 702 60 40 re f 0 0 0.8 RG 5 w 300 692 m 400 742 l S';
      await app().openOfficeBytes('check.pdf', btoa(atob(textPdf(['X'])).replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, () => `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`)));
      const e = await until(() => app().activeEditor('pdf'), 5000, 'the PDF editor');
      const page = async () => (await until(() => e.pagesEl?.querySelector('.pdf-img[src]'), 8000, 'the page drawn')).parentElement;
      await page();
      e.setTool('editShape');
      await settle();
      let button = measure(await press(await page(), 130 * e.scale, 120 * e.scale));
      expect(e.shapes?.list.length === 1, 'the drawing under the pointer is not picked');
      button.all(['cut', 'copy', 'paste', 'pdf.duplicatePicked', 'pdf.shapeToPage', 'pdf.shapeFill', 'pdf.shapeLine', 'pdf.shapeWidth', 'pdf.turnShape', 'pdf.deleteShape'], ['pdf.replaceImage', 'pdf.deletePage']);
      button('pdf.deleteShape').click();
      await until(() => !e.shapes && e.undoStack.length === 1, 5000, 'the drawing gone');
      button = measure(await press(await page(), 130 * e.scale, 120 * e.scale));
      button.all(['selectAll', 'pdf.tool.select'], ['pdf.shapeFill', 'pdf.deleteShape']);
      await esc();
      await closeOffice('pdf');
    }, WEB],
    ['format', 'bold', 'marks over a selection that starts with a table or an empty paragraph: on, off, on; the format bar shows them', async () => {
      await ready();
      await setDoc('<p><br></p><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table><p>Plain <b>heavy</b> text</p><h2>Heading</h2><p><span style="font-size:20pt">Large</span></p>');
      const body = app().view().body;
      const letters = () => { const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); const out = []; for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim()) out.push(n.parentElement); return out; };
      const all = () => { body.focus(); getSelection().setBaseAndExtent(body, 0, body, body.childNodes.length); };
      const under = (el, kind) => { for (let e = el; e && e !== body; e = e.parentElement) if (getComputedStyle(e).textDecorationLine.includes(kind)) return true; return false; };
      const tests = { bold: (el) => Number(getComputedStyle(el).fontWeight) >= 600, italic: (el) => getComputedStyle(el).fontStyle === 'italic', underline: (el) => under(el, 'underline'), strike: (el) => under(el, 'line-through') };
      for (const [id, has] of Object.entries(tests)) {
        const button = document.querySelector(`#formatbar [data-command="${id}"]`);
        all();
        await until(() => !button.classList.contains('active'), 3000, `${id}: the button off for mixed text`);
        for (const on of [true, false, true, false]) {
          button.click();
          await settle();
          expect(letters().every((el) => has(el) === on), () => `${id} ${on ? 'on' : 'off'}: ${letters().filter((el) => has(el) !== on).map((el) => el.textContent)}`);
          expect(button.classList.contains('active') === on, `${id}: the button is ${on ? 'off' : 'on'}`);
        }
      }
      all();
      await until(() => document.querySelector('#fb-size').value === '', 3000, 'no size shown for several sizes');
      pick(body, 'Large');
      await until(() => document.querySelector('#fb-size').value === '20', 3000, 'the size of the selected word');
    }, WEB],
    ['view', 'leftPanel', 'the pictures of the pages grow and shrink with the left panel', async () => {
      await ready();
      await setDoc(`<h1>Report</h1>${'<p>Some words on the page.</p>'.repeat(60)}`);
      const before = { ...app().state.settings };
      try {
        app().updateSettings({ leftOpen: true, leftTab: 'pages', leftWidth: 240 }, { quiet: true });
        const paper = () => document.querySelector('#left-panel .nav-page-paper');
        const canvas = await until(() => paper()?.querySelector('canvas'), 8000, 'the picture of the first page');
        const ink = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        expect(ink.some((v, i) => i % 4 === 0 && v < 100), 'the picture of the page is empty');
        const splitter = document.querySelector('.splitter[data-split="left"]');
        const panel = document.querySelector('#left-panel');
        const x = splitter.getBoundingClientRect().left;
        const most = document.querySelector('#editor-grid').clientWidth * 0.42 - 2;
        let last = paper().offsetWidth;
        splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: 300 }));
        for (let dx = 20; 240 + dx < most; dx += 20) {
          dispatchEvent(new PointerEvent('pointermove', { clientX: x + dx, clientY: 300 }));
          expect(paper().offsetWidth > last, () => `${panel.offsetWidth} px wide panel: a page of ${paper().offsetWidth} px after ${last} px`);
          last = paper().offsetWidth;
        }
        dispatchEvent(new PointerEvent('pointerup', {}));
        const width = panel.offsetWidth;
        app().updateSettings({ bottomTab: before.bottomTab }, { quiet: true });
        expect(Math.abs(panel.offsetWidth - width) <= 1, `the panel fell back from ${width} to ${panel.offsetWidth} px`);
        await until(() => paper().querySelector('canvas')?.width >= paper().clientWidth - 2, 5000, 'a finer picture for the wider panel');
      } finally { app().updateSettings({ leftOpen: before.leftOpen, leftTab: before.leftTab, leftWidth: before.leftWidth }, { quiet: true }); }
    }, WEB],
  ];
}
