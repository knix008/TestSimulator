// The context menu of selected text: its text commands are a strip of icons on top, in two rows at most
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
  /** One strip, first in the menu; at most two rows; every button in its row and column, named, and not below again. */
  function measure(box, rows) {
    const strips = [...box.querySelectorAll('.menu-tools')];
    expect(strips.length === 1 && box.firstElementChild === strips[0], () => `${strips.length} strips; selected: “${getSelection()}”; the menu: ${[...box.querySelectorAll('.menu-label')].slice(0, 5).map((x) => x.textContent)}`);
    const buttons = [...strips[0].children];
    const rects = buttons.map((b) => b.getBoundingClientRect());
    const tops = new Set(rects.map((r) => Math.round(r.top)));
    const columns = Number(strips[0].dataset.columns);
    expect(tops.size === rows && columns <= 10, () => `${tops.size} rows, ${columns} columns`);
    rects.forEach((r, i) => {
      expect(Math.abs(r.width - rects[0].width) < 0.5 && Math.abs(r.height - rects[0].height) < 0.5, () => `button ${i} is ${r.width}×${r.height}`);
      expect(Math.abs(r.left - rects[i % columns].left) < 0.5, () => `button ${i} is out of its column`);
      expect(r.right <= innerWidth && r.bottom <= innerHeight, () => `button ${i} is cut off`);
    });
    expect(buttons.every((b) => b.querySelector('svg') && b.getAttribute('aria-label') && (b.title || b.dataset.tip)), 'a button without a picture or a name');
    const label = (b) => b.querySelector('.menu-label').textContent;
    const names = buttons.map(label);
    const below = [...box.querySelectorAll('.menu-item:not(.menu-tool)')].map(label);
    expect(!names.some((n) => below.includes(n)), () => `twice: ${names.filter((n) => below.includes(n))}`);
    expect(box.getBoundingClientRect().width < 420, () => `the menu is ${box.getBoundingClientRect().width} px wide`);
    return (id) => buttons[names.indexOf(translate(app().commands[id].label))] ?? null;
  }
  let translate = null;
  const ready = async () => { translate ??= (await h.mod('/src/i18n.js')).t; };

  return [
    ['format', 'bold', 'selected text: the context menu has its commands in two rows of icons, and they work', async () => {
      await ready();
      const v = await setDoc('<p>One chosen word here</p>');
      const p = v.body.querySelector('p');
      selectText(p, 'chosen');
      let button = measure(await open(p), 2);
      expect(button('bold').getAttribute('aria-checked') === 'false', 'bold is shown as on');
      button('bold').click();
      await until(() => /700|bold/.test(getComputedStyle(pick(v.body, 'chosen')).fontWeight), 3000, 'the word bold');
      const el = pick(v.body, 'chosen');
      button = measure(await open(el), 2);
      expect(button('bold').getAttribute('aria-checked') === 'true', 'bold is not shown as on');
      // The keys go along the rows and from row to row.
      const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      button('cut').focus(); press('ArrowRight');
      expect(document.activeElement === button('copy'), () => `→ went to ${document.activeElement.textContent}`);
      press('ArrowDown');
      expect(document.activeElement === button('italic'), () => `↓ went to ${document.activeElement.textContent}`);
      press('ArrowDown');
      expect(!document.activeElement.matches('.menu-tool'), 'the second ↓ stays in the strip');
      // A colour: its menu opens at the pointer, and the colour goes on the word.
      button('textColor').click();
      const swatch = await until(() => [...document.querySelectorAll('.popup-menu .menu-item:has(.menu-swatch)')][3], 3000, 'the colours');
      const color = swatch.querySelector('.menu-label').textContent.toLowerCase();
      swatch.click();
      await settle();
      const rgb = getComputedStyle(pick(v.body, 'chosen')).color.match(/\d+/g).map((n) => Number(n).toString(16).padStart(2, '0')).join('');
      expect(`#${rgb}` === color, () => `#${rgb}, not ${color}`);
    }, WEB],
    ['format', 'alignCenter', 'a caret without selected text keeps the menu of names; in a table cell the strip works too', async () => {
      await ready();
      const v = await setDoc('<p>Plain text</p><table class="grid" data-borders="grid"><tr><td>cell words</td><td>b</td></tr></table>');
      const p = v.body.querySelector('p');
      h.caretAt(p, 2);
      const r = p.getBoundingClientRect();
      p.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, button: 2 }));
      const plain = await until(menu, 4000, 'the menu');
      expect(!plain.querySelector('.menu-tools'), 'a strip without selected text');
      await esc();
      const td = pick(v.body, 'words');
      const button = measure(await open(td), 2);
      button('alignCenter').click();
      await until(() => [...v.body.querySelectorAll('td, td p')].some((x) => x.textContent.includes('words') && getComputedStyle(x).textAlign === 'center'), 3000, 'the cell centred');
    }, WEB],
    ['slide', 'sl.bold', 'selected text in a shape: the same strip of icons', async () => {
      await ready();
      await closeOffice('slide');
      await app().newOffice('slide');
      const e = await until(() => app().activeEditor('slide'), 5000, 'the presentation');
      await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
      await settle();
      const id = e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 240, h: 100, text: { paragraphs: [{ runs: [{ text: 'Alpha Beta', size: 18 }] }], vAlign: 'middle', wrap: true } }).id;
      await settle();
      e.startEditing(id);
      const button = measure(await open(pick(e.editing.box, 'Beta')), 2);
      button('sl.bold').click();
      await settle();
      e.finishEditing?.();
      await settle();
      const runs = e.find(id).text.paragraphs[0].runs;
      expect(runs.find((x) => x.text === 'Beta')?.bold && !runs.find((x) => x.text.startsWith('Alpha'))?.bold, () => JSON.stringify(runs));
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
      const button = measure(await open(pick(l.editing.box, 'Beta')), 2);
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
      const button = measure(await open(pick(word, 'Alpha')), 1);
      button('pdf.tool.highlight').click();
      const marks = () => e.annots.get(0) ?? [];
      await until(() => marks().length === 1, 5000, () => `${marks().length} marks`);
      expect(e.tool === 'select', () => `the tool is ${e.tool}`);
      await closeOffice('pdf');
    }, WEB],
  ];
}
