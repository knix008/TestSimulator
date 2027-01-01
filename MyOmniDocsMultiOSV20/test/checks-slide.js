// The slide editor's command checks (loaded by test/checks.js, which passes its helpers).
// Each check: [group, command id, what it shows, async fn, opts?] like checks.js's command table.
export default function checks(h) {
  const { app, expect, until, settle, exec, officeExec, dialogBox, press, fill, fakeOpen, pngFile, closeOffice, WEB } = h;
  const ed = () => app().activeEditor('slide');

  /** A new presentation in its own tab (the other presentations closed); returns its editor. */
  async function deck(slides = 1) {
    await closeOffice('slide');
    app().panelState('slide', {}).left = 'slides'; await app().newOffice('slide');
    const e = await until(() => ed(), 5000, 'the presentation');
    await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
    for (let i = 1; i < slides; i += 1) await e.addSlide('titleContent', e.pres.slides.length);
    // Each slide's title says which slide it is.
    e.change('test', () => e.pres.slides.forEach((s, i) => { const title = s.elements.find((el) => el.placeholder === 'title'); if (title) title.text.paragraphs = [{ ...title.text.paragraphs[0], runs: [{ ...(title.text.paragraphs[0]?.runs?.[0] ?? {}), text: `Slide ${i + 1}` }] }]; }));
    e.go(0);
    await settle();
    return e;
  }
  /** A rectangle with two paragraphs of text ("Alpha", "Beta"), selected. */
  function shape(e, extra = {}) {
    return e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 100, fill: { type: 'solid', color: '#4472c4' }, line: { color: '#2f528f', width: 1 }, text: { paragraphs: [{ runs: [{ text: 'Alpha', size: 18 }] }, { runs: [{ text: 'Beta', size: 18 }] }], vAlign: 'middle', wrap: true }, ...extra });
  }
  /** The element with this id as the editor has it now (after an undo the objects are new). */
  const el = (id) => ed().find(id);
  const sel = () => ed().selected[0];
  const runsOf = (x) => x.text.paragraphs.flatMap((p) => p.runs);
  const titles = () => ed().pres.slides.map((s) => s.elements.find((x) => x.placeholder === 'title')?.text?.paragraphs?.map((p) => p.runs.map((r) => r.text).join('')).join('') ?? '');
  /** A slide with three shapes in a row, all selected. */
  async function three() {
    const e = await deck();
    e.change('test', () => { e.slide.elements = []; });
    const a = shape(e, { x: 40, y: 60, w: 100, h: 80 });
    const b = shape(e, { x: 200, y: 160, w: 60, h: 40 });
    const c = shape(e, { x: 500, y: 300, w: 120, h: 100 });
    e.select([a.id, b.id, c.id]);
    await settle();
    return [e, a.id, b.id, c.id];
  }
  /** Picks `item` (index or label) in the submenu of the top menu entry `group` (index). */
  async function pickSub(group, item = 0) {
    const top = await until(() => document.querySelector('.popup-menu[data-depth="0"]'), 4000, 'the menu');
    top.querySelectorAll('.menu-item')[group].click();
    const sub = await until(() => document.querySelector('.popup-menu[data-depth="1"]'), 3000, 'the submenu');
    const items = [...sub.querySelectorAll('.menu-item:not([disabled])')];
    const button = typeof item === 'number' ? items[item] : items.find((b) => b.textContent.includes(item));
    expect(button, `no submenu item ${item}`);
    button.click();
    await settle();
  }
  /** Pointer press, drag and release on the slide, in slide points. */
  async function drag(e, [x1, y1], [x2, y2]) {
    const box = e.frame.getBoundingClientRect();
    const at = (x, y) => ({ clientX: box.left + x * e.scale, clientY: box.top + y * e.scale, button: 0, buttons: 1, pointerId: 1, bubbles: true, cancelable: true });
    e.canvas.dispatchEvent(new PointerEvent('pointerdown', at(x1, y1)));
    window.dispatchEvent(new PointerEvent('pointermove', at((x1 + x2) / 2, (y1 + y2) / 2)));
    window.dispatchEvent(new PointerEvent('pointermove', at(x2, y2)));
    window.dispatchEvent(new PointerEvent('pointerup', at(x2, y2)));
    await settle();
  }
  /** Starts typing in the element and selects the text `word` in it. */
  function editAndSelect(e, id, word) {
    e.startEditing(id);
    const box = e.editing.box;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && !node.textContent.includes(word));
    expect(node, `no text ${word}`);
    const range = document.createRange();
    const at = node.textContent.indexOf(word);
    range.setStart(node, at); range.setEnd(node, at + word.length);
    getSelection().removeAllRanges(); getSelection().addRange(range);
  }
  /** Runs a command that opens a menu and picks its item number `n` (0 = the first). */
  async function menuAt(id, n) {
    await exec(id);
    const box = await until(() => document.querySelector('.popup-menu'), 4000, `the menu of ${id}`);
    const item = [...box.querySelectorAll('.menu-item:not([disabled])')][n];
    expect(item, `${id}: no menu item ${n}`);
    item.click();
    await settle();
  }
  const key = (k, extra = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
  /** Opens a dialog of the presentation (not a form): fills it with `set(box)` and presses `button`. */
  async function inDialog(id, set, button = 'ok') {
    const done = exec(id);
    const box = await dialogBox('office');
    await set(box);
    press(box, button);
    await done;
    await settle();
  }
  const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); };
  /** A slide show started by `id`; returns { done, count() } once the first slide is drawn. */
  async function show(id) {
    const done = exec(id);
    await until(() => document.querySelector('.slideshow .show-slide .sp-slide'), 4000, 'the slide show');
    return { done, count: () => document.querySelector('.slideshow .show-count')?.textContent ?? '', text: () => document.querySelector('.slideshow .show-stage')?.textContent ?? '' };
  }

  /** Runs a command with what its dialog or menu would answer (`{ values }`), as the API does; returns its result. */
  async function run(id, arg) {
    const command = app().commands[id];
    expect(command, `no command ${id}`);
    expect(!command.enabled || command.enabled(), `${id} is disabled`);
    const out = await command.run(arg);
    await settle();
    return out;
  }
  /** The presentation saved as `format` and read back by the core (the model, not a new tab). */
  async function reopen(e, format) {
    const data = await e.bytes(format);
    const back = await e.ctx.core('slide.import', { name: `check.${format}`, data });
    expect(back?.slides?.length, `${format}: nothing read back`);
    return back;
  }
  /** A new presentation with one diagram of this layout, selected. */
  async function diagramDeck(layout) {
    const e = await deck();
    await run('sl.diagram', { values: { layout } });
    expect(sel()?.type === 'diagram', 'no diagram');
    return e;
  }
  const blobBase64 = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  // A few bytes standing for a clip (the checks look at how it is kept, not at its pictures).
  const CLIP = btoa('\u0000\u0000\u0000\u0018ftypmp42\u0000\u0000\u0000\u0000mp42isom-clip-for-the-checks');

  return [
    // ───────────────────────── new presentations
    ['slide', 'newSlide', 'opens a new presentation with one title slide', async () => {
      await closeOffice('slide');
      const before = app().state.docs.length;
      await exec('newSlide');
      const e = await until(() => ed(), 5000, 'the presentation');
      expect(app().state.docs.length === before + 1, 'no new tab');
      expect(e.pres.slides.length === 1 && e.slide.layout === 'title', () => `${e.pres.slides.length} slides, layout ${e.slide.layout}`);
      expect(e.slide.elements.some((x) => x.placeholder === 'title'), 'no title placeholder');
      await until(() => e.canvas.querySelector('.sp-ph-title'), 3000, 'the title drawn');
    }],
    ['slide', 'newMenu', 'lists the new documents; a presentation from it', async () => {
      await closeOffice('slide');
      await officeExec('newMenu', { menu: 2 });
      const e = await until(() => ed(), 5000, 'the presentation');
      expect(e.pres.slides.length === 1, () => `${e.pres.slides.length} slides`);
      // A presentation goes to a .pptx and opens again with the same slides.
      e.change('test', () => { e.slide.elements.find((x) => x.placeholder === 'title').text.paragraphs[0].runs[0].text = 'Round trip'; });
      await e.addSlide('titleContent');
      shape(e, { shape: 'ellipse' });
      e.insert({ type: 'table', w: 300, h: 60, table: { rows: [[{ text: { paragraphs: [{ runs: [{ text: 'A1', size: 14 }] }] } }, { text: { paragraphs: [{ runs: [{ text: 'B1', size: 14 }] }] } }], [{ text: { paragraphs: [{ runs: [{ text: 'A2', size: 14 }] }] } }, { text: { paragraphs: [{ runs: [{ text: 'B2', size: 14 }] }] } }]], colWidths: [150, 150], rowHeights: [30, 30], firstRow: true, bandRows: true } });
      e.insert({ type: 'chart', w: 400, h: 240, chart: { kind: 'column', title: 'Sales', legend: 'bottom', categories: ['Q1', 'Q2'], series: [{ name: 'S1', values: [1, 2] }] } });
      const data = await e.bytes('pptx');
      await app().openOfficeBytes('roundtrip.pptx', data);
      const back = await until(() => (ed() && ed() !== e ? ed() : null), 5000, 'the re-opened file');
      expect(back.pres.slides.length === 2, () => `${back.pres.slides.length} slides`);
      expect(titles().join('|').includes('Round trip'), () => titles().join('|'));
      const types = back.pres.slides[1].elements.map((x) => x.type);
      expect(['table', 'chart'].every((t) => types.includes(t)) && back.pres.slides[1].elements.some((x) => x.shape === 'ellipse'), () => types.join(' '));
      const table = back.pres.slides[1].elements.find((x) => x.type === 'table');
      expect(table.table.rows[1][1].text.paragraphs[0].runs.map((r) => r.text).join('') === 'B2', 'table text lost');
    }, WEB],

    // ───────────────────────── slides
    ['slide', 'sl.newSlide', 'adds a slide after this one and goes to it', async () => {
      const e = await deck();
      await exec('sl.newSlide');
      expect(e.pres.slides.length === 2 && e.index === 1, () => `${e.pres.slides.length} slides, at ${e.index}`);
      expect(e.slide.layout === 'titleContent', () => `layout ${e.slide.layout}`);
      await exec('undo');
      expect(ed().pres.slides.length === 1, 'undo kept the slide');
    }],
    ['slide', 'sl.newSlide', 'a new slide in a template deck looks like the deck’s slides of its layout', async () => {
      await closeOffice('slide');
      await app().newOffice('slide', { template: 'lecture' });
      const e = await until(() => ed(), 5000, 'the template');
      const model = e.pres.slides.find((x) => x.layout === 'titleContent');
      const bar = model.elements.find((x) => !x.placeholder && x.type === 'shape' && !x.text?.paragraphs?.some((p) => p.runs.some((r) => r.text)));
      expect(bar, 'the template has no accent bar');
      e.go(e.pres.slides.length - 1);
      await exec('sl.newSlide');
      const fresh = e.slide;
      expect(fresh.elements.some((x) => x.type === 'shape' && x.x === bar.x && x.y === bar.y && x.w === bar.w && x.fill?.color === bar.fill?.color && x.id !== bar.id), () => JSON.stringify(fresh.elements.map((x) => [x.type, x.x, x.y, x.w])));
      const title = fresh.elements.find((x) => x.placeholder === 'title');
      const mt = model.elements.find((x) => x.placeholder === 'title');
      expect(title.x === mt.x && title.text.paragraphs[0].runs[0].font === mt.text.paragraphs[0].runs[0].font && !title.text.paragraphs[0].runs[0].text, () => JSON.stringify(title.text.paragraphs[0]));
      // A layout the deck has no slide of: a slide whose title is in the same place lends the bar.
      await e.addSlide('titleOnly');
      expect(e.slide.elements.some((x) => x.type === 'shape' && x.x === bar.x && x.w === bar.w), 'no accent bar on a title-only slide');
    }],
    ['slide', 'sl.newSlide', 'the thumbnails fill their boxes at any panel width', async () => {
      await deck();
      const list = await until(() => document.querySelector('#left-panel [data-thumbs]'), 3000, 'the slide list');
      for (const width of ['', '160px', '320px']) {
        list.style.width = width;
        const gap = () => { const box = list.querySelector('.thumb-box'); return Math.abs(box.clientWidth - box.firstElementChild.getBoundingClientRect().width); };
        await until(() => gap() <= 1.5, 2000, () => `the slide to fill its box (${gap()} px off at ${width || 'the panel width'})`);
      }
      list.style.width = '';
    }],
    ['slide', 'sl.newSlide', 'every menu of the presentation opens; the zoom shown follows the fitted slide', async () => {
      const e = await deck();
      const kind = app().kinds.slide;
      const unknown = [];
      const fake = (ids) => ids.map((id) => { if (id !== 'sep' && !app().commands[id]) unknown.push(id); return { id, label: id }; });
      kind.menus(fake);
      for (const row of kind.toolbar) for (const id of row) if (id !== 'zoom' && !app().commands[id]) unknown.push(id);
      expect(!unknown.length, () => `not commands: ${unknown.join(' ')}`);
      // The desktop app opens the menu bar's menus in a window of their own; here they open in the page.
      const inPage = !globalThis.window?.__TAURI_INTERNALS__;
      for (const button of inPage ? document.querySelectorAll('#menubar [data-menu]') : []) {
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        button.click();
        await until(() => document.querySelector('.popup-menu .menu-item'), 2000, `the ${button.dataset.menu} menu`);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settle();
      }
      // Right-click on the slide, on a shape and on a thumbnail.
      shape(e);
      const node = e.canvas.querySelector('.sp-shapebox:last-of-type') ?? e.canvas.querySelector('.sp-el');
      for (const target of inPage ? [e.canvas.querySelector('.sp-slide'), node] : []) {
        const r = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
        await until(() => document.querySelector('.popup-menu .menu-item'), 2000, 'the context menu');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await settle();
      }
      const zoom = () => [document.querySelector('#zoom-value')?.value, document.querySelector('[data-status-zoom]')?.textContent];
      app().updateSettings({ rightOpen: false }, { quiet: true });
      await settle(); await settle();
      const closed = e.zoomPercent();
      app().updateSettings({ rightOpen: true }, { quiet: true });
      await until(() => e.zoomPercent() !== closed, 3000, 'the slide fitted again');
      await until(() => zoom()[0] === `${e.zoomPercent()}%` && zoom()[1] === `${e.zoomPercent()}%`, 3000, `the zoom shown (${zoom()} for ${e.zoomPercent()}%)`);
    }],
    ['slide', 'sl.newSlideMenu', 'adds a slide of the layout picked', async () => {
      const e = await deck();
      await officeExec('sl.newSlideMenu', { menu: 3 });
      await until(() => e.pres.slides.length === 2, 3000, 'the new slide');
      expect(e.slide.layout === 'twoContent' && e.index === 1, () => `layout ${e.slide.layout}`);
      expect(e.slide.elements.filter((x) => x.placeholder === 'body').length === 2, 'two content boxes expected');
    }, WEB],
    ['slide', 'sl.duplicateSlide', 'copies the slide after it', async () => {
      const e = await deck(2);
      e.pres.sections = [{ name: 'A', start: 0 }, { name: 'B', start: 1 }];
      await exec('sl.duplicateSlide');
      expect(e.pres.sections[1].start === 2, () => `section B starts at ${e.pres.sections[1].start}`);
      expect(e.pres.slides.length === 3 && e.index === 1, () => `${e.pres.slides.length} slides at ${e.index}`);
      expect(titles().join(',') === 'Slide 1,Slide 1,Slide 2', () => titles().join(','));
      const ids = new Set(e.pres.slides.flatMap((s) => [s.id, ...s.elements.map((x) => x.id)]));
      expect(ids.size === e.pres.slides.reduce((n, s) => n + 1 + s.elements.length, 0), 'the copy shares ids');
    }],
    ['slide', 'sl.deleteSlide', 'removes the slide; the last one stays', async () => {
      const e = await deck(3);
      e.pres.sections = [{ name: 'A', start: 0 }, { name: 'B', start: 2 }];
      e.go(1);
      await exec('sl.deleteSlide');
      expect(e.pres.sections[1].start === 1, () => `section B starts at ${e.pres.sections[1].start}`);
      expect(titles().join(',') === 'Slide 1,Slide 3' && e.index === 1, () => titles().join(','));
      await exec('sl.deleteSlide');
      await exec('sl.deleteSlide');
      expect(e.pres.slides.length === 1, () => `${e.pres.slides.length} slides`);
    }],
    ['slide', 'sl.hideSlide', 'hides the slide from the show and shows it again', async () => {
      const e = await deck(2);
      await exec('sl.hideSlide');
      expect(e.slide.hidden === true && app().commands['sl.hideSlide'].checked(), 'not hidden');
      expect(e.frame.classList.contains('hidden-slide'), 'the slide does not look hidden');
      await exec('sl.hideSlide');
      expect(!e.slide.hidden, 'still hidden');
    }],
    ['slide', 'sl.moveDown', 'moves the slide one down', async () => {
      const e = await deck(3);
      await exec('sl.moveDown');
      expect(titles().join(',') === 'Slide 2,Slide 1,Slide 3' && e.index === 1, () => titles().join(','));
    }],
    ['slide', 'sl.moveUp', 'moves it back up', async () => {
      const e = ed();
      await exec('sl.moveUp');
      expect(titles().join(',') === 'Slide 1,Slide 2,Slide 3' && e.index === 0, () => titles().join(','));
    }],
    ['slide', 'sl.nextSlide', 'goes to the next slide', async () => {
      const e = await deck(3);
      await exec('sl.nextSlide');
      await exec('sl.nextSlide');
      expect(e.index === 2, () => `at ${e.index}`);
      await exec('sl.nextSlide');
      expect(e.index === 2, 'went past the last slide');
      expect(e.canvas.textContent.includes('Slide 3'), 'slide 3 not drawn');
    }],
    ['slide', 'sl.prevSlide', 'goes to the slide before', async () => {
      const e = ed();
      await exec('sl.prevSlide');
      expect(e.index === 1 && e.canvas.textContent.includes('Slide 2'), () => `at ${e.index}`);
    }],
    ['slide', 'sl.layout', 'changes the layout; typed text stays', async () => {
      const e = await deck(2);
      e.go(1);
      e.change('test', () => { e.slide.elements.find((x) => x.placeholder === 'body').text.paragraphs = [{ runs: [{ text: 'Body text', size: 20 }] }]; });
      await officeExec('sl.layout', { menu: 3 });
      await until(() => e.slide.layout === 'twoContent', 3000, 'the new layout');
      const text = e.slide.elements.map((x) => x.text?.paragraphs?.map((p) => p.runs.map((r) => r.text).join('')).join('') ?? '').join('|');
      expect(text.includes('Slide 2') && text.includes('Body text'), () => text);
      const bodies = e.slide.elements.filter((x) => x.placeholder === 'body');
      expect(bodies.length === 2, 'two content boxes expected');
      // The new box is empty: its prompt is drawn, not stored as text.
      expect(bodies.some((x) => !x.text.paragraphs.some((p) => p.runs.some((r) => r.text))), () => JSON.stringify(bodies.map((x) => x.text.paragraphs)));
      await until(() => e.canvas.querySelector('.sp-placeholder'), 2000, 'the prompt drawn');
    }, WEB],
    ['slide', 'sl.resetSlide', 'puts the placeholders back where the layout has them, text kept', async () => {
      const e = await deck(2);
      e.go(1);
      const title = e.slide.elements.find((x) => x.placeholder === 'title');
      const x0 = title.x;
      e.change('test', () => { title.x += 120; title.w -= 100; title.text.paragraphs[0].runs[0].size = 9; });
      await exec('sl.resetSlide');
      await until(() => e.slide.elements.find((x) => x.placeholder === 'title')?.x === x0, 3000, 'the title back in place');
      const t = e.slide.elements.find((x) => x.placeholder === 'title');
      expect(t.text.paragraphs[0].runs.map((r) => r.text).join('') === 'Slide 2', () => JSON.stringify(t.text.paragraphs));
      expect(t.text.paragraphs[0].runs[0].size !== 9, 'the size was not reset');
    }],
    ['slide', 'sl.background', 'sets a gradient background on every slide; Reset takes it away', async () => {
      const e = await deck(2);
      await inDialog('sl.background', (box) => {
        box.querySelector('[data-b="type"]').value = 'gradient';
        box.querySelector('[data-b="c1"]').value = '#ff0000';
        box.querySelector('[data-b="c2"]').value = '#0000ff';
        box.querySelector('[data-b="angle"]').value = '45';
        box.querySelector('[data-b="all"]').checked = true;
      });
      for (const s of e.pres.slides) expect(s.background?.type === 'gradient' && s.background.stops[0].color === '#ff0000' && s.background.stops[1].color === '#0000ff' && s.background.angle === 45, () => JSON.stringify(s.background));
      expect(/gradient/.test(e.canvas.querySelector('.sp-slide').style.background), 'not drawn');
      await inDialog('sl.background', () => {}, 'reset');
      expect(!e.slide.background, () => `still ${JSON.stringify(e.slide.background)}`);
    }, WEB],
    ['slide', 'sl.size', 'makes the slides 4:3 and scales what is on them', async () => {
      const e = await deck();
      const title = e.slide.elements.find((x) => x.placeholder === 'title');
      const w0 = title.w;
      await officeExec('sl.size', { values: { size: '4:3', scale: 'fit' } });
      expect(e.pres.width === 720 && e.pres.height === 540, () => `${e.pres.width} × ${e.pres.height}`);
      const t = e.slide.elements.find((x) => x.placeholder === 'title');
      expect(Math.abs(t.w - w0 * 0.75) < 0.5 && t.x >= 0 && t.x + t.w <= 720, () => `title ${t.x} ${t.w}`);
      const frame = e.frame.getBoundingClientRect();
      expect(Math.abs(frame.width / frame.height - 4 / 3) < 0.02, () => `frame ${frame.width} × ${frame.height}`);
    }, WEB],
    ['slide', 'sl.theme', 'recolours the presentation with another theme', async () => {
      const e = await deck();
      const before = e.pres.theme.id;
      await officeExec('sl.theme', { menu: 1 });
      await until(() => e.pres.theme.id !== before, 4000, 'the new theme');
      expect(e.pres.theme.colors.accent1, 'no colours');
      await exec('undo');
      expect(ed().pres.theme.id === before, 'undo kept the theme');
    }, WEB],
    ['slide', 'sl.transition', 'shows the transitions; one picked goes on the slide', async () => {
      const e = await deck(2);
      await exec('sl.transition');
      const tile = await until(() => document.querySelector('#right-panel [data-act="transition:fade"]'), 3000, 'the transitions');
      tile.click();
      await settle();
      expect(e.slide.transition?.type === 'fade', () => JSON.stringify(e.slide.transition));
      await until(() => document.querySelector('#right-panel [data-act="trAll"]'), 3000, 'the timing');
      document.querySelector('#right-panel [data-act="trAll"]').click();
      await settle();
      expect(e.pres.slides.every((s) => s.transition?.type === 'fade'), 'not on every slide');
    }],
    ['slide', 'sl.animation', 'shows the animations of the selected shape; one picked is added', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.animation');
      const chip = await until(() => document.querySelector('#right-panel [data-act="anim:entrance:fly"]'), 3000, 'the effects');
      chip.click();
      await settle();
      expect(el(s.id).anim?.[0]?.effect === 'fly' && el(s.id).anim[0].kind === 'entrance', () => JSON.stringify(el(s.id).anim));
      await until(() => document.querySelector('#right-panel [data-act="animDel:0"]'), 3000, 'the animation listed');
    }],
    ['slide', 'sl.fromOutline', 'makes slides from an outline', async () => {
      const e = await deck();
      await inDialog('sl.fromOutline', (box) => { box.querySelector('[data-o="text"]').value = 'First topic\n\tpoint one\n\tpoint two\nSecond topic\n\tpoint three'; });
      expect(e.pres.slides.length === 2, () => `${e.pres.slides.length} slides`);
      expect(titles().join(',') === 'First topic,Second topic', () => titles().join(','));
      const body = e.pres.slides[0].elements.filter((x) => x.placeholder !== 'title').map((x) => x.text?.paragraphs?.map((p) => p.runs.map((r) => r.text).join('')).join('|')).join('|');
      expect(body.includes('point one') && body.includes('point two'), () => body);
    }, WEB],
    ['slide', 'sl.notes', 'shows the speaker notes; typing there goes to the slide', async () => {
      const e = await deck();
      await exec('sl.notes');
      const area = await until(() => document.querySelector('#bottom-panel textarea[data-f="notes"]'), 3000, 'the notes');
      area.value = 'Say hello';
      area.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      expect(e.slide.notes === 'Say hello', () => `notes ${e.slide.notes}`);
    }],

    // ───────────────────────── slide show
    ['slide', 'sl.showStart', 'plays from the first slide full screen; keys go on; Escape ends', async () => {
      const e = await deck(3);
      e.go(2);
      const s = await show('sl.showStart');
      expect(s.count() === '1 / 3' && s.text().includes('Slide 1'), () => `${s.count()} ${s.text()}`);
      key('ArrowRight');
      await until(() => s.count() === '2 / 3' && s.text().includes('Slide 2'), 3000, 'the second slide');
      key('Escape');
      await s.done;
      expect(!document.querySelector('.slideshow'), 'the show is still there');
      expect(e.index === 1, () => `editor at ${e.index}`);
    }],
    ['slide', 'sl.readingView', 'plays from this slide in the window, not full screen, whatever the set-up says', async () => {
      const e = await deck(3);
      e.go(1);
      const s = await show('sl.readingView');
      const root = document.querySelector('.slideshow');
      expect(root.classList.contains('windowed') && !document.fullscreenElement, () => `windowed: ${root.className}`);
      expect(s.text().includes('Slide 2'), () => s.text());
      expect(!e.pres.show?.kind, 'the set-up is left as it was');
      key('Escape');
      await s.done;
      expect(!document.querySelector('.slideshow'), 'the show is still there');
    }],
    ['slide', 'sl.showCurrent', 'plays from this slide, hidden slides left out', async () => {
      const e = await deck(3);
      e.go(1);
      e.pres.slides[2].hidden = true;
      const s = await show('sl.showCurrent');
      expect(s.count() === '2 / 2' && s.text().includes('Slide 2'), () => `${s.count()} ${s.text()}`);
      key('ArrowRight');
      await until(() => document.querySelector('.slideshow .show-end'), 3000, 'the end of the show');
      key('Escape');
      await s.done;
      expect(!document.querySelector('.slideshow'), 'the show is still there');
    }],

    // ───────────────────────── insert
    ['slide', 'sl.textBox', 'adds a text box, ready for typing', async () => {
      const e = await deck();
      const n = e.slide.elements.length;
      await exec('sl.textBox');
      expect(e.slide.elements.length === n + 1 && sel()?.type === 'text', 'no text box');
      expect(e.editing?.id === sel().id && document.activeElement === e.editing.box, 'not typing in it');
      document.execCommand('insertText', false, 'Typed words');
      e.finishEditing();
      expect(runsOf(e.find(e.selection[0])).map((r) => r.text).join('') === 'Typed words', () => JSON.stringify(e.find(e.selection[0]).text));
    }],
    ['slide', 'sl.drawText', 'draws a text box where dragged', async () => {
      const e = await deck();
      await exec('sl.drawText');
      expect(e.tool?.type === 'text', 'no text tool');
      await drag(e, [100, 300], [400, 360]);
      const box = sel();
      expect(box?.type === 'text' && Math.abs(box.x - 100) < 2 && Math.abs(box.w - 300) < 2, () => JSON.stringify(box && { x: box.x, w: box.w }));
      expect(!e.tool && e.editing?.id === box.id, 'not typing in it');
      e.finishEditing();
    }],
    ['slide', 'sl.shape', 'picks a shape; dragging draws it', async () => {
      const e = await deck();
      exec('sl.shape');
      await pickSub(2, 0);
      expect(e.tool?.type === 'shape' && e.tool.shape, () => JSON.stringify(e.tool));
      const kind = e.tool.shape;
      await drag(e, [200, 200], [320, 300]);
      expect(sel()?.type === 'shape' && sel().shape === kind && Math.abs(sel().w - 120) < 2, () => JSON.stringify(sel()));
      expect(e.canvas.querySelector(`.sp-el[data-id="${sel().id}"] .sp-shape path`), 'not drawn');
      // A preset with adjust values is drawn for its own proportions: a wide chevron's notch is half its height.
      const chevron = e.insert({ type: 'shape', shape: 'chevron', x: 100, y: 380, w: 300, h: 60, fill: { type: 'solid', color: '#4472c4' } });
      const path = await until(() => { const d = e.canvas.querySelector(`.sp-el[data-id="${chevron.id}"] .sp-shape path`)?.getAttribute('d') ?? ''; return /L270 0|L270,0/.test(d.replace(/\.0+\b/g, '')) ? d : null; }, 3000, 'the chevron sized to its box');
      expect(e.canvas.querySelector(`.sp-el[data-id="${chevron.id}"] .sp-shape`).getAttribute('viewBox') === '0 0 300 60', () => path);
    }, WEB],
    ['slide', 'sl.line', 'draws a line between the points dragged', async () => {
      const e = await deck();
      await exec('sl.line');
      await drag(e, [100, 400], [300, 300]);
      const line = sel();
      expect(line?.type === 'line' && !line.arrow, () => JSON.stringify(line));
      expect(Math.abs(line.w - 200) < 2 && Math.abs(line.h - 100) < 2 && line.flipV, () => `${line.w} × ${line.h} flipV ${line.flipV}`);
    }],
    ['slide', 'sl.arrow', 'draws an arrow', async () => {
      const e = await deck();
      await exec('sl.arrow');
      await drag(e, [100, 300], [400, 300]);
      const line = sel();
      expect(line?.type === 'line' && line.arrow?.head === 'triangle', () => JSON.stringify(line));
      expect(e.canvas.querySelector(`.sp-el[data-id="${line.id}"] [marker-end]`), 'no arrowhead drawn');
    }],
    ['slide', 'sl.picture', 'puts the chosen picture on the slide', async () => {
      const e = await deck();
      fakeOpen([await pngFile()]);
      await exec('sl.picture');
      const pic = await until(() => (sel()?.type === 'image' ? sel() : null), 4000, 'the picture');
      expect(pic.src.startsWith('data:image/png') && Math.abs(pic.w / pic.h - 4 / 3) < 0.05, () => `${pic.w} × ${pic.h}`);
      await until(() => e.canvas.querySelector(`.sp-el[data-id="${pic.id}"] img`)?.complete, 3000, 'the picture drawn');
    }, WEB],
    ['slide', 'sl.table', 'adds a table of the size asked', async () => {
      const e = await deck();
      await officeExec('sl.table', { values: { rows: 4, cols: 3 } });
      const table = sel();
      expect(table?.type === 'table' && table.table.rows.length === 4 && table.table.rows[0].length === 3, () => JSON.stringify(table?.table?.rows?.length));
      expect(e.canvas.querySelectorAll(`.sp-el[data-id="${table.id}"] td`).length === 12, 'not 12 cells drawn');
      e.startEditing(table.id, [1, 2]);
      document.execCommand('insertText', false, 'cell');
      e.finishEditing();
      expect(e.find(table.id).table.rows[1][2].text.paragraphs[0].runs.map((r) => r.text).join('') === 'cell', 'the cell text was not kept');
    }, WEB],
    ['slide', 'sl.chart', 'adds a chart from the data typed', async () => {
      const e = await deck();
      await inDialog('sl.chart', (box) => {
        box.querySelector('[data-kind="line"]').click();
        box.querySelector('[data-c="title"]').value = 'Visitors';
        change(box.querySelector('[data-c="data"]'), '\tMon\tTue\tWed\nSite\t5\t7\t9');
      });
      const chart = sel();
      expect(chart?.type === 'chart' && chart.chart.kind === 'line' && chart.chart.title === 'Visitors', () => JSON.stringify(chart?.chart));
      expect(chart.chart.categories.join() === 'Mon,Tue,Wed' && chart.chart.series[0].values.join() === '5,7,9', () => JSON.stringify(chart.chart));
      expect(e.canvas.querySelector(`.sp-el[data-id="${chart.id}"] svg`)?.textContent.includes('Visitors'), 'chart not drawn');
    }, WEB],
    ['slide', 'sl.link', 'links the selected shape to an address', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.link', { values: { url: 'https://example.com/' } });
      expect(el(s.id).link === 'https://example.com/' && runsOf(el(s.id)).every((r) => r.link === 'https://example.com/'), () => JSON.stringify(el(s.id)));
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] a.sp-link`), 'link not drawn');
    }, WEB],
    ['slide', 'sl.slideNumber', 'adds the slide number', async () => {
      const e = await deck(2);
      e.go(1);
      await exec('sl.slideNumber');
      const box = sel();
      expect(box?.text.paragraphs[0].runs.some((r) => r.field === 'slidenum'), () => JSON.stringify(box?.text));
      expect(e.canvas.querySelector(`.sp-el[data-id="${box.id}"] .sp-field`)?.textContent === '2', 'the number is not 2');
    }],
    ['slide', 'sl.date', 'adds today’s date', async () => {
      const e = await deck();
      await exec('sl.date');
      const text = runsOf(sel()).map((r) => r.text).join('');
      expect(text.includes(String(new Date().getFullYear())), () => `text ${text}`);
      expect(e.canvas.textContent.includes(text), 'not drawn');
    }],
    ['slide', 'sl.symbol', 'types the symbol picked into the text', async () => {
      const e = await deck();
      const s = shape(e);
      editAndSelect(e, s.id, 'Beta');
      getSelection().collapseToEnd();
      await officeExec('sl.symbol', { menu: '©' });
      e.finishEditing();
      expect(runsOf(el(s.id)).map((r) => r.text).join('').includes('Beta©'), () => JSON.stringify(el(s.id).text));
    }, WEB],

    // ───────────────────────── text
    ['slide', 'sl.bold', 'makes the selected shape’s text bold and back', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.bold');
      expect(runsOf(el(s.id)).every((r) => r.bold) && app().commands['sl.bold'].checked(), 'not bold');
      expect(getComputedStyle(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-run`)).fontWeight === '700', 'not drawn bold');
      await exec('sl.bold');
      expect(runsOf(el(s.id)).every((r) => !r.bold), 'still bold');
    }],
    ['slide', 'sl.italic', 'makes only the selected words italic while typing', async () => {
      const e = await deck();
      const s = shape(e);
      editAndSelect(e, s.id, 'Alpha');
      await exec('sl.italic');
      e.finishEditing();
      const runs = runsOf(el(s.id));
      expect(runs.find((r) => r.text === 'Alpha')?.italic && !runs.find((r) => r.text === 'Beta')?.italic, () => JSON.stringify(runs));
    }],
    ['slide', 'sl.underline', 'underlines the text', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.underline');
      expect(runsOf(el(s.id)).every((r) => r.underline), 'not underlined');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-run`).style.textDecoration.includes('underline'), 'not drawn');
    }],
    ['slide', 'sl.strike', 'strikes the text through', async () => {
      const s = shape(await deck());
      await exec('sl.strike');
      expect(runsOf(el(s.id)).every((r) => r.strike), 'not struck');
      await exec('sl.strike');
      expect(runsOf(el(s.id)).every((r) => !r.strike), 'still struck');
    }],
    ['slide', 'sl.superscript', 'raises the text, and lowers it back', async () => {
      const s = shape(await deck());
      await exec('sl.superscript');
      expect(runsOf(el(s.id)).every((r) => r.baseline > 0), 'not raised');
      await exec('sl.superscript');
      expect(runsOf(el(s.id)).every((r) => !r.baseline), 'still raised');
    }],
    ['slide', 'sl.subscript', 'lowers the text', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.subscript');
      expect(runsOf(el(s.id)).every((r) => r.baseline < 0), 'not lowered');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-run`).style.verticalAlign === 'sub', 'not drawn');
    }],
    ['slide', 'sl.fontGrow', 'makes the text a size bigger', async () => {
      const s = shape(await deck());
      await exec('sl.fontGrow');
      expect(runsOf(el(s.id)).every((r) => r.size === 20), () => JSON.stringify(runsOf(el(s.id))));
    }],
    ['slide', 'sl.fontShrink', 'makes the text a size smaller', async () => {
      const s = shape(await deck());
      await exec('sl.fontShrink');
      await exec('sl.fontShrink');
      expect(runsOf(el(s.id)).every((r) => r.size === 14), () => JSON.stringify(runsOf(el(s.id))));
    }],
    ['slide', 'sl.textColor', 'colours the text', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.textColor', { menu: 1 });
      const c = runsOf(el(s.id))[0].color;
      expect(/^#[0-9a-f]{6}$/i.test(c) && runsOf(el(s.id)).every((r) => r.color === c), () => JSON.stringify(runsOf(el(s.id))));
      // Drawn in that colour, also in a font whose name has a space (its quotes must not end the style).
      e.updateSelected('test', (x) => { for (const r of runsOf(x)) r.font = 'Segoe UI Semibold'; });
      const run = e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-run`);
      const hex = (rgb) => `#${rgb.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
      expect(hex(getComputedStyle(run).color) === c.toLowerCase() && run.style.fontSize, () => `drawn ${getComputedStyle(run).color}, style ${run.getAttribute('style')}`);
      await menuAt('sl.textColor', 0);
      expect(runsOf(el(s.id)).every((r) => !r.color), 'automatic kept the colour');
    }, WEB],
    ['slide', 'sl.highlight', 'marks the text with a colour behind it', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.highlight', { menu: 1 });
      expect(runsOf(el(s.id)).every((r) => /^#/.test(r.highlight ?? '')), () => JSON.stringify(runsOf(el(s.id))));
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-run`).style.background, 'not drawn');
      await menuAt('sl.highlight', 0);
      expect(runsOf(el(s.id)).every((r) => !r.highlight), 'none kept the mark');
    }, WEB],
    ...[['sl.alignCenter', 'center'], ['sl.alignRight', 'right'], ['sl.alignJustify', 'justify'], ['sl.alignLeft', 'left']].map(([id, align]) => ['slide', id, `lines the text up ${align}`, async () => {
      const e = ed()?.selected[0]?.text ? ed() : await deck();
      const s = e.selected[0]?.text ? e.selected[0] : shape(e);
      await exec(id);
      expect(el(s.id).text.paragraphs.every((p) => p.align === align) && app().commands[id].checked(), () => JSON.stringify(el(s.id).text.paragraphs.map((p) => p.align)));
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-para`).style.textAlign === align, 'not drawn');
    }]),
    ['slide', 'sl.bullets', 'puts bullets before the paragraphs, and takes them away', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.bullets');
      expect(el(s.id).text.paragraphs.every((p) => p.bullet?.type === 'char'), 'no bullets');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-para`).dataset.bullet === '•', 'not drawn');
      await exec('sl.bullets');
      expect(el(s.id).text.paragraphs.every((p) => p.bullet?.type !== 'char'), 'bullets stayed');
    }],
    ['slide', 'sl.numbering', 'numbers the paragraphs', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.numbering');
      const paras = [...e.canvas.querySelectorAll(`.sp-el[data-id="${s.id}"] .sp-para`)].map((p) => p.dataset.bullet);
      expect(paras.join(' ') === '1. 2.', () => paras.join(' '));
    }],
    ['slide', 'sl.bulletMenu', 'picks a bullet kind', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.bulletMenu', { menu: '✓' });
      expect(el(s.id).text.paragraphs.every((p) => p.bullet?.char === '✓'), () => JSON.stringify(el(s.id).text.paragraphs[0].bullet));
      await officeExec('sl.bulletMenu', { menu: 'A.' });
      const paras = [...e.canvas.querySelectorAll(`.sp-el[data-id="${s.id}"] .sp-para`)].map((p) => p.dataset.bullet);
      expect(paras.join(' ') === 'A. B.', () => paras.join(' '));
    }, WEB],
    ['slide', 'sl.indentMore', 'moves the list a level in', async () => {
      const e = await deck(2);
      e.go(1);
      const body = e.slide.elements.find((x) => x.placeholder === 'body');
      e.change('test', () => { body.text.paragraphs = [{ ...body.text.paragraphs[0], runs: [{ ...body.text.paragraphs[0].runs[0], text: 'Point' }] }]; });
      e.select(body.id);
      const left = () => e.canvas.querySelector(`.sp-el[data-id="${body.id}"] .sp-para`).getBoundingClientRect().left + parseFloat(getComputedStyle(e.canvas.querySelector(`.sp-el[data-id="${body.id}"] .sp-para`)).paddingLeft);
      const x0 = left();
      await exec('sl.indentMore');
      expect(e.find(body.id).text.paragraphs[0].level === 1, () => JSON.stringify(e.find(body.id).text.paragraphs[0]));
      expect(left() > x0 + 10, () => `text at ${left()} was ${x0}`);
    }],
    ['slide', 'sl.indentLess', 'moves it back out', async () => {
      const e = ed();
      const body = e.selected[0];
      await exec('sl.indentLess');
      const p = e.find(body.id).text.paragraphs[0];
      expect((p.level ?? 0) === 0, () => JSON.stringify(p));
      await exec('sl.indentLess');
      expect((e.find(body.id).text.paragraphs[0].level ?? 0) === 0, 'went below level 0');
    }],
    ['slide', 'sl.lineSpacing', 'spaces the lines', async () => {
      const s = shape(await deck());
      await officeExec('sl.lineSpacing', { menu: '1.5' });
      expect(el(s.id).text.paragraphs.every((p) => p.lineSpacing === 1.5), () => JSON.stringify(el(s.id).text.paragraphs.map((p) => p.lineSpacing)));
    }, WEB],
    ['slide', 'sl.textDirection', 'turns the text vertical', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.textDirection');
      expect(el(s.id).text.vertical === true, 'not vertical');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-text`).style.writingMode === 'vertical-rl', 'not drawn');
    }],
    ['slide', 'sl.valign', 'puts the text at the bottom of the shape', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.valign', { menu: 2 });
      expect(el(s.id).text.vAlign === 'bottom', () => el(s.id).text.vAlign);
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-text`).dataset.valign === 'bottom', 'not drawn');
    }, WEB],

    // ───────────────────────── shape format
    ['slide', 'sl.fill', 'fills the shape with a colour, or nothing', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.fill', { menu: 2 });
      expect(el(s.id).fill?.type === 'solid' && el(s.id).fill.color !== '#4472c4', () => JSON.stringify(el(s.id).fill));
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] path`).getAttribute('fill') === el(s.id).fill.color, 'not drawn');
      await menuAt('sl.fill', 0);
      expect(el(s.id).fill.type === 'none', () => JSON.stringify(el(s.id).fill));
    }, WEB],
    ['slide', 'sl.outline', 'colours the outline, or takes it away', async () => {
      const s = shape(await deck());
      await officeExec('sl.outline', { menu: 2 });
      expect(el(s.id).line?.color && el(s.id).line.color !== '#2f528f' && el(s.id).line.width === 1, () => JSON.stringify(el(s.id).line));
      await menuAt('sl.outline', 0);
      expect(!el(s.id).line, () => JSON.stringify(el(s.id).line));
    }, WEB],
    ['slide', 'sl.outlineWidth', 'makes the outline thicker', async () => {
      const e = await deck();
      const s = shape(e);
      await officeExec('sl.outlineWidth', { menu: '3 pt' });
      expect(el(s.id).line?.width === 3 && el(s.id).line.color === '#2f528f', () => JSON.stringify(el(s.id).line));
      const drawn = Number(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] path`).getAttribute('stroke-width'));
      expect(Math.abs(drawn - 3 * e.scale) < 0.01, () => `drawn ${drawn} px at scale ${e.scale}`);
    }, WEB],
    ['slide', 'sl.shadow', 'gives the shape a shadow and takes it away', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.shadow');
      expect(el(s.id).shadow && app().commands['sl.shadow'].checked(), 'no shadow');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"]`).style.filter.includes('drop-shadow'), 'not drawn');
      await exec('sl.shadow');
      expect(!el(s.id).shadow, 'shadow stayed');
    }],
    ['slide', 'sl.changeShape', 'turns the shape into another, text kept', async () => {
      const e = await deck();
      const s = shape(e);
      exec('sl.changeShape');
      await pickSub(2, 1);
      const now = el(s.id);
      expect(now.type === 'shape' && now.shape && now.shape !== 'rect', () => now.shape);
      expect(runsOf(now).map((r) => r.text).join('') === 'AlphaBeta', 'text lost');
      void e;
    }, WEB],

    // ───────────────────────── arrange
    ['slide', 'sl.bringFront', 'brings the shape in front of the others', async () => {
      const [e, a] = await three();
      e.select(a);
      await exec('sl.bringFront');
      expect(e.slide.elements[e.slide.elements.length - 1].id === a, 'not in front');
      expect(e.canvas.querySelector('.sp-slide').lastElementChild.dataset.id === a, 'not drawn in front');
    }],
    ['slide', 'sl.sendBack', 'sends it behind the others', async () => {
      const e = ed();
      const a = e.selection[0];
      await exec('sl.sendBack');
      expect(e.slide.elements[0].id === a, 'not at the back');
    }],
    ['slide', 'sl.bringForward', 'brings it one step forward', async () => {
      const e = ed();
      const a = e.selection[0];
      await exec('sl.bringForward');
      expect(e.slide.elements[1].id === a, () => `at ${e.indexOf(a)}`);
    }],
    ['slide', 'sl.sendBackward', 'sends it one step back', async () => {
      const e = ed();
      const a = e.selection[0];
      await exec('sl.sendBackward');
      expect(e.slide.elements[0].id === a, () => `at ${e.indexOf(a)}`);
    }],
    ...[['sl.alignObjLeft', (x, box) => x.x === box.x], ['sl.alignObjCenter', (x, box) => Math.abs(x.x + x.w / 2 - (box.x + box.w / 2)) < 0.01], ['sl.alignObjRight', (x, box) => Math.abs(x.x + x.w - (box.x + box.w)) < 0.01], ['sl.alignObjTop', (x, box) => x.y === box.y], ['sl.alignObjMiddle', (x, box) => Math.abs(x.y + x.h / 2 - (box.y + box.h / 2)) < 0.01], ['sl.alignObjBottom', (x, box) => Math.abs(x.y + x.h - (box.y + box.h)) < 0.01]]
      .map(([id, ok]) => ['slide', id, `lines the selected shapes up (${id.slice(10).toLowerCase()})`, async () => {
        const [e, ...ids] = await three();
        const box = { x: 40, y: 60, w: 580, h: 340 };
        await exec(id);
        expect(ids.every((i) => ok(el(i), box)), () => JSON.stringify(ids.map((i) => [el(i).x, el(i).y, el(i).w, el(i).h])));
        // One shape alone lines up with the slide.
        e.select(ids[1]);
        await exec(id);
        expect(ok(el(ids[1]), { x: 0, y: 0, w: e.pres.width, h: e.pres.height }), () => JSON.stringify(el(ids[1])));
      }]),
    ['slide', 'sl.distributeH', 'spaces the shapes evenly across', async () => {
      const [, a, b, c] = await three();
      await exec('sl.distributeH');
      const gap1 = el(b).x - (el(a).x + el(a).w); const gap2 = el(c).x - (el(b).x + el(b).w);
      expect(Math.abs(gap1 - gap2) < 0.01 && el(a).x === 40 && el(c).x === 500, () => `${gap1} ${gap2}`);
    }],
    ['slide', 'sl.distributeV', 'spaces the shapes evenly down', async () => {
      const [, a, b, c] = await three();
      await exec('sl.distributeV');
      const gap1 = el(b).y - (el(a).y + el(a).h); const gap2 = el(c).y - (el(b).y + el(b).h);
      expect(Math.abs(gap1 - gap2) < 0.01 && el(a).y === 60 && el(c).y === 300, () => `${gap1} ${gap2}`);
    }],
    ['slide', 'sl.group', 'makes the selected shapes one group', async () => {
      const [e, a, b, c] = await three();
      await exec('sl.group');
      expect(e.slide.elements.length === 1 && sel().type === 'group' && sel().children.map((x) => x.id).join() === [a, b, c].join(), () => JSON.stringify(e.slide.elements.map((x) => x.type)));
      expect(sel().x === 40 && sel().y === 60 && sel().w === 580 && sel().h === 340, 'wrong box');
      e.updateSelected('move', (g) => { g.x += 10; for (const k of g.children) k.x += 10; });
      expect(e.canvas.querySelectorAll('.sp-group .sp-el').length === 3, 'children not drawn');
    }],
    ['slide', 'sl.ungroup', 'takes the group apart', async () => {
      const e = ed();
      await exec('sl.ungroup');
      expect(e.slide.elements.length === 3 && e.selection.length === 3 && e.slide.elements.every((x) => x.type === 'shape'), () => JSON.stringify(e.slide.elements.map((x) => x.type)));
      expect(e.slide.elements[0].x === 50, () => `x ${e.slide.elements[0].x}`);
    }],
    ['slide', 'sl.rotateRight', 'turns the shape a quarter right', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.rotateRight');
      expect(el(s.id).rot === 90, () => `rot ${el(s.id).rot}`);
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"]`).style.transform.includes('rotate(90deg)'), 'not drawn');
    }],
    ['slide', 'sl.rotateLeft', 'turns it back', async () => {
      const e = ed();
      const s = e.selected[0];
      await exec('sl.rotateLeft');
      await exec('sl.rotateLeft');
      expect(el(s.id).rot === 270, () => `rot ${el(s.id).rot}`);
    }],
    ['slide', 'sl.flipH', 'mirrors the shape left to right', async () => {
      const e = await deck();
      const s = shape(e, { shape: 'rtTriangle' });
      await exec('sl.flipH');
      expect(el(s.id).flipH === true, 'not flipped');
      expect(e.canvas.querySelector(`.sp-el[data-id="${s.id}"]`).style.transform.includes('scaleX(-1)'), 'not drawn');
      expect(getComputedStyle(e.canvas.querySelector(`.sp-el[data-id="${s.id}"] .sp-text`)).transform !== 'none', 'the text is mirrored too');
    }],
    ['slide', 'sl.flipV', 'mirrors it top to bottom', async () => {
      const e = ed();
      const s = e.selected[0];
      await exec('sl.flipV');
      expect(el(s.id).flipV === true, 'not flipped');
    }],
    ['slide', 'sl.lock', 'locks the shape: it does not move or go away', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.lock');
      expect(el(s.id).locked && app().commands['sl.lock'].checked(), 'not locked');
      await drag(e, [150, 150], [300, 300]);
      expect(el(s.id).x === 100 && el(s.id).y === 100, 'it moved');
      e.select(s.id);
      await exec('sl.delete');
      expect(el(s.id), 'it went away');
      e.select(s.id);
      await exec('sl.lock');
      expect(!el(s.id).locked, 'still locked');
    }],
    ['slide', 'sl.duplicate', 'copies the shape beside it', async () => {
      const e = await deck();
      const s = shape(e);
      const n = e.slide.elements.length;
      await exec('sl.duplicate');
      const copy = sel();
      expect(e.slide.elements.length === n + 1 && copy.id !== s.id && copy.x === 112 && copy.y === 112, () => JSON.stringify(copy));
      expect(runsOf(copy).map((r) => r.text).join('') === 'AlphaBeta', 'text not copied');
    }],
    ['slide', 'sl.delete', 'removes the selected shapes', async () => {
      const [e, a, b] = await three();
      e.select([a, b]);
      await exec('sl.delete');
      expect(e.slide.elements.length === 1 && !el(a) && !el(b) && !e.selection.length, () => `${e.slide.elements.length} left`);
      await exec('undo');
      expect(ed().slide.elements.length === 3, 'undo did not bring them back');
    }],
    ['slide', 'sl.editText', 'starts typing in the shape', async () => {
      const e = await deck();
      const s = shape(e);
      await exec('sl.editText');
      expect(e.editing?.id === s.id && e.editing.box.isContentEditable, 'not typing');
      document.execCommand('selectAll');
      document.execCommand('insertText', false, 'New words');
      e.finishEditing();
      expect(runsOf(el(s.id)).map((r) => r.text).join('') === 'New words', () => JSON.stringify(el(s.id).text));
      await exec('undo');
      expect(runsOf(ed().find(s.id)).map((r) => r.text).join('') === 'AlphaBeta', 'undo kept the typing');
      await closeOffice('slide');
    }],
    // ───────────────────────── diagrams
    ['slide', 'sl.diagram', 'inserts a diagram laid out by the core; it goes through .pptx, .odp and .ppt', async () => {
      const e = await deck();
      await run('sl.diagram', { values: { layout: 'basicProcess', colors: 'accent2', style: 'flat' } });
      const d = sel();
      expect(d?.type === 'diagram' && d.diagram.layout === 'basicProcess' && d.diagram.nodes.length >= 3, () => JSON.stringify(d?.diagram));
      expect(d.children.length >= d.diagram.nodes.length, () => `${d.children.length} shapes`);
      expect(d.children.every((c) => c.x >= d.x - 0.5 && c.y >= d.y - 0.5 && c.x + c.w <= d.x + d.w + 0.5 && c.y + c.h <= d.y + d.h + 0.5), 'a shape outside the box');
      await until(() => e.canvas.querySelector('.sp-diagram'), 3000, 'the diagram drawn');
      const words = d.diagram.nodes.map((n) => n.text);
      for (const format of ['pptx', 'odp', 'ppt']) {
        const back = await reopen(e, format);
        const x = back.slides[0].elements.find((k) => k.type === 'diagram' || k.type === 'group');
        expect(x, `${format}: the diagram is gone`);
        const text = JSON.stringify(x);
        expect(words.every((w) => text.includes(w)), () => `${format}: lost text of ${words.join(', ')}`);
        if (format !== 'ppt') expect(x.type === 'diagram' && x.diagram.layout === 'basicProcess' && x.diagram.nodes.length === words.length, () => `${format}: ${JSON.stringify(x.diagram)}`);
      }
      await exec('undo');
      expect(!ed().slide.elements.some((k) => k.type === 'diagram'), 'undo kept the diagram');
    }],
    ['slide', 'sl.diagram', 'the gallery lists every layout by group; a picked one goes in', async () => {
      await deck();
      const done = exec('sl.diagram');
      const box = await dialogBox('office');
      const tiles = box.querySelectorAll('[data-layout]');
      expect(tiles.length >= 20 && box.querySelectorAll('.dg-cat').length === 8, () => `${tiles.length} layouts`);
      box.querySelector('[data-layout="basicCycle"]').click();
      box.querySelector('[data-dg="colors"]').value = 'colorful';
      press(box, 'ok');
      await done;
      await settle();
      expect(sel()?.diagram?.layout === 'basicCycle' && sel().diagram.colors === 'colorful', () => JSON.stringify(sel()?.diagram));
    }, WEB],
    ['slide', 'sl.diagramLayout', 'lays the diagram out again in another layout', async () => {
      await diagramDeck('basicBlockList');
      const before = sel().children.map((c) => `${Math.round(c.x)},${Math.round(c.y)}`).join(' ');
      await run('sl.diagramLayout', { values: { layout: 'orgChart' } });
      expect(sel().diagram.layout === 'orgChart', () => sel().diagram.layout);
      expect(sel().children.map((c) => `${Math.round(c.x)},${Math.round(c.y)}`).join(' ') !== before, 'the shapes did not move');
    }],
    ['slide', 'sl.diagramColors', 'changes the colours and the style of the diagram', async () => {
      await diagramDeck('basicBlockList');
      const fills = () => sel().children.map((c) => JSON.stringify([c.fill, c.line])).join();
      const before = fills();
      await run('sl.diagramColors', { values: { colors: 'accent4', style: 'outline' } });
      expect(sel().diagram.colors === 'accent4' && sel().diagram.style === 'outline', () => JSON.stringify(sel().diagram));
      expect(fills() !== before, 'the colours stayed');
    }],
    ['slide', 'sl.diagramText', 'the text pane sets the items and their levels (tab = one level down)', async () => {
      await diagramDeck('verticalBulletList');
      await run('sl.diagramText', { values: { text: 'Plan\n\tGoals\n\tBudget\nDo\nCheck' } });
      const nodes = sel().diagram.nodes;
      expect(nodes.map((n) => `${n.level ?? 0}${n.text}`).join('|') === '0Plan|1Goals|1Budget|0Do|0Check', () => JSON.stringify(nodes));
      expect(JSON.stringify(sel().children).includes('Budget'), 'the shapes do not show the new text');
    }],
    ['slide', 'sl.diagramText', 'the text pane: Tab and Shift+Tab change the line’s level', async () => {
      await diagramDeck('basicBlockList');
      const done = exec('sl.diagramText');
      const box = await dialogBox('office');
      const area = box.querySelector('[data-dg="text"]');
      area.value = 'One\nTwo';
      area.selectionStart = area.selectionEnd = 6;
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      expect(area.value === 'One\n\tTwo', () => JSON.stringify(area.value));
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
      expect(area.value === 'One\nTwo', () => JSON.stringify(area.value));
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      press(box, 'ok');
      await done;
      await settle();
      expect(sel().diagram.nodes.map((n) => n.level ?? 0).join() === '0,1', () => JSON.stringify(sel().diagram.nodes));
    }, WEB],
    ['slide', 'sl.diagramAddNode', 'adds an item after the chosen one', async () => {
      const e = await diagramDeck('basicBlockList');
      const n = sel().diagram.nodes.length;
      e.diagramNode = 0;
      await exec('sl.diagramAddNode');
      expect(sel().diagram.nodes.length === n + 1 && e.diagramNode === 1, () => `${sel().diagram.nodes.length} items`);
    }],
    ['slide', 'sl.diagramDeleteNode', 'removes the chosen item', async () => {
      const e = await diagramDeck('basicBlockList');
      const first = sel().diagram.nodes.map((x) => x.text);
      e.diagramNode = 0;
      await exec('sl.diagramDeleteNode');
      expect(sel().diagram.nodes.map((x) => x.text).join() === first.slice(1).join(), () => JSON.stringify(sel().diagram.nodes));
    }],
    ['slide', 'sl.diagramDemote', 'moves the item one level down', async () => {
      const e = await diagramDeck('verticalBulletList');
      await run('sl.diagramText', { values: { text: 'A\nB\nC' } });
      e.diagramNode = 1;
      await exec('sl.diagramDemote');
      expect(sel().diagram.nodes.map((x) => x.level ?? 0).join() === '0,1,0', () => JSON.stringify(sel().diagram.nodes));
    }],
    ['slide', 'sl.diagramPromote', 'moves the item one level up', async () => {
      const e = await diagramDeck('verticalBulletList');
      await run('sl.diagramText', { values: { text: 'A\n\tB\nC' } });
      e.diagramNode = 1;
      await exec('sl.diagramPromote');
      expect(sel().diagram.nodes.map((x) => x.level ?? 0).join() === '0,0,0', () => JSON.stringify(sel().diagram.nodes));
    }],

    // ───────────────────────── the master, sections, comments
    ['slide', 'sl.masterView', 'edits the drawing behind every slide; it is saved with the file', async () => {
      const e = await deck(2);
      await exec('sl.masterView');
      expect(e.masterMode && app().commands['sl.masterView'].checked(), 'not in master view');
      const logo = shape(e, { x: 20, y: 20, w: 60, h: 30, name: 'Logo' });
      expect(e.pres.master.elements.some((x) => x.id === logo.id) && !e.pres.slides.some((s) => s.elements.some((x) => x.id === logo.id)), 'the shape is not on the master');
      await exec('sl.masterView');
      expect(!e.masterMode, 'still in master view');
      e.go(1);
      await until(() => e.canvas.querySelector('.sp-master-layer [data-id]'), 3000, 'the master drawn behind the slide');
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        expect(JSON.stringify(back.master?.elements ?? []).includes('Alpha'), () => `${format}: master ${JSON.stringify(back.master)?.slice(0, 300)}`);
      }
    }],
    ['slide', 'sl.hideMaster', 'hides the master’s drawing on this slide only', async () => {
      const e = await deck(2);
      e.change('test', () => { e.pres.master = { elements: [{ id: 'm1', type: 'shape', shape: 'rect', x: 0, y: 0, w: 50, h: 50, fill: { type: 'solid', color: '#ff0000' } }] }; });
      await until(() => e.canvas.querySelector('.sp-master-layer'), 3000, 'the master layer');
      await exec('sl.hideMaster');
      expect(e.slide.hideMaster && !e.pres.slides[1].hideMaster, 'not hidden on this slide only');
      await until(() => !e.canvas.querySelector('.sp-master-layer'), 3000, 'the master layer gone');
      const back = await reopen(e, 'pptx');
      expect(back.slides[0].hideMaster && !back.slides[1].hideMaster, () => back.slides.map((s) => s.hideMaster).join());
    }],
    ['slide', 'sl.addSection', 'starts a section at this slide; sections are saved', async () => {
      const e = await deck(3);
      e.go(1);
      await run('sl.addSection', { values: { name: 'Part B' } });
      expect(e.pres.sections.some((s) => s.start === 1 && s.name === 'Part B'), () => JSON.stringify(e.pres.sections));
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        expect((back.sections ?? []).some((s) => s.start === 1 && s.name === 'Part B'), () => `${format}: ${JSON.stringify(back.sections)}`);
      }
    }],
    ['slide', 'sl.renameSection', 'renames the section of this slide', async () => {
      const e = await deck(2);
      e.go(1);
      await run('sl.addSection', { values: { name: 'Old' } });
      await run('sl.renameSection', { values: { name: 'New name' } });
      expect(e.pres.sections.find((s) => s.start === 1)?.name === 'New name', () => JSON.stringify(e.pres.sections));
    }],
    ['slide', 'sl.removeSection', 'removes the section of this slide', async () => {
      const e = await deck(2);
      e.go(1);
      await run('sl.addSection', { values: { name: 'Gone' } });
      await exec('sl.removeSection');
      expect(!e.pres.sections.some((s) => s.name === 'Gone'), () => JSON.stringify(e.pres.sections));
    }],
    ['slide', 'sl.comment', 'adds a comment with the author; a marker shows it; it is saved', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'Check the numbers' } });
      const c = e.slide.comments?.[0];
      expect(c?.text === 'Check the numbers' && c.author, () => JSON.stringify(e.slide.comments));
      await until(() => e.canvas.querySelector('.sp-comment'), 3000, 'the comment marker');
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        expect(back.slides[0].comments?.[0]?.text === 'Check the numbers', () => `${format}: ${JSON.stringify(back.slides[0].comments)}`);
      }
    }],
    ['slide', 'sl.deleteComments', 'removes the comments of this slide', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'One' } });
      await run('sl.comment', { values: { text: 'Two' } });
      expect(e.slide.comments.length === 2, () => `${e.slide.comments.length} comments`);
      await exec('sl.deleteComments');
      expect(!e.slide.comments.length && !e.canvas.querySelector('.sp-comment'), 'comments left');
    }],

    // ───────────────────────── sound, video, links, zooms
    ['slide', 'sl.video', 'inserts a video clip; it is saved', async () => {
      const e = await deck();
      await run('sl.video', { values: { name: 'clip.mp4', data: CLIP } });
      const v = sel();
      expect(v?.type === 'media' && v.media.kind === 'video' && v.src.startsWith('data:video/mp4;base64,'), () => JSON.stringify(v?.media));
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        const m = back.slides[0].elements.find((x) => x.type === 'media');
        expect(m?.media?.kind === 'video' && m.src?.includes(CLIP.slice(0, 16)), () => `${format}: ${JSON.stringify(m?.media)}`);
      }
    }],
    ['slide', 'sl.audio', 'inserts a sound clip that can start by itself', async () => {
      const e = await deck();
      await run('sl.audio', { values: { name: 'sound.wav', data: CLIP } });
      expect(sel()?.media?.kind === 'audio' && sel().media.mime === 'audio/wav', () => JSON.stringify(sel()?.media));
      e.updateSelected('test', (x) => { x.media.autoplay = true; x.media.loop = true; });
      const back = await reopen(e, 'pptx');
      const m = back.slides[0].elements.find((x) => x.type === 'media');
      expect(m?.media?.kind === 'audio' && m.media.autoplay && m.media.loop, () => JSON.stringify(m?.media));
    }],
    ['slide', 'sl.actionButton', 'inserts an action button that goes to the next slide', async () => {
      const e = await deck(2);
      await run('sl.actionButton', { values: { link: '#next' } });
      expect(sel()?.shape === 'actionButtonForwardNext' && sel().link === '#next', () => JSON.stringify(sel()));
      expect(e.jumpTarget('#next') === 1, 'it does not lead to the next slide');
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        expect(back.slides[0].elements.some((x) => x.link === '#next'), `the action is lost in .${format}`);
      }
    }],
    ['slide', 'sl.zoom', 'inserts a zoom to another slide that shows its picture', async () => {
      const e = await deck(3);
      await run('sl.zoom', { values: { target: e.pres.slides[2].id } });
      expect(sel()?.type === 'zoom' && sel().zoom === e.pres.slides[2].id, () => JSON.stringify(sel()));
      await until(() => e.canvas.textContent.includes('Slide 3'), 3000, 'slide 3 in the zoom');
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        const z = back.slides[0].elements.find((x) => x.type === 'zoom');
        expect(z && z.zoom === back.slides[2].id, () => `${format}: ${JSON.stringify(z)}`);
      }
    }],
    ['slide', 'sl.summaryZoom', 'adds a summary slide with a zoom to each slide (or section)', async () => {
      const e = await deck(3);
      const ids = e.pres.slides.map((s) => s.id);
      await exec('sl.summaryZoom');
      expect(e.pres.slides.length === 4 && e.index === 0, () => `${e.pres.slides.length} slides at ${e.index}`);
      const zooms = e.pres.slides[0].elements.filter((x) => x.type === 'zoom').map((x) => x.zoom);
      expect(zooms.join() === ids.join(), () => zooms.join());
    }],

    // ───────────────────────── animation and the show
    ['slide', 'sl.motionPath', 'gives the shape a motion path; it is saved', async () => {
      const e = await deck();
      shape(e);
      await run('sl.motionPath', { values: { path: 'right' } });
      const a = sel().anim?.[0];
      expect(a?.kind === 'path' && /L\s*240/.test(a.path), () => JSON.stringify(a));
      const back = await reopen(e, 'pptx');
      const b = back.slides[0].elements.find((x) => x.anim?.length)?.anim?.[0];
      expect(b?.kind === 'path' && b.path, () => JSON.stringify(b));
    }],
    ['slide', 'sl.animationPane', 'lists the slide’s animations in order; one moves earlier; a delay is set', async () => {
      const e = await deck();
      const a = shape(e, { name: 'First' });
      e.updateSelected('test', (x) => { x.anim = [{ kind: 'entrance', effect: 'fade', trigger: 'click', duration: 0.5, delay: 0, order: 0 }]; });
      const b = shape(e, { name: 'Second', x: 400 });
      e.updateSelected('test', (x) => { x.anim = [{ kind: 'entrance', effect: 'fly', trigger: 'click', duration: 0.5, delay: 0, order: 1 }]; });
      await exec('sl.animationPane');
      const pane = await until(() => document.querySelector('.anim-pane'), 3000, 'the animation pane');
      expect(pane.querySelectorAll('.anim-pane-item').length === 2 && pane.textContent.indexOf('First') < pane.textContent.indexOf('Second'), () => pane.textContent);
      pane.querySelector('[data-act="animUp:1"]').click();
      await settle();
      expect(el(b.id).anim[0].order === 0 && el(a.id).anim[0].order === 1, 'the order did not change');
      const delay = await until(() => document.querySelector('.anim-pane [data-f="paneDelay:0"]'), 3000, 'the delay field');
      change(delay, '1.5');
      await settle();
      expect(el(b.id).anim[0].delay === 1.5, () => JSON.stringify(el(b.id).anim));
    }],
    ['slide', 'sl.presenterView', 'plays the show with the next slide, the notes and a timer beside it', async () => {
      const e = await deck(2);
      e.change('test', () => { e.pres.slides[0].notes = 'Say hello'; });
      const done = exec('sl.presenterView');
      const root = await until(() => document.querySelector('.slideshow.presenter'), 4000, 'the presenter view');
      await until(() => root.querySelector('.show-next .sp-slide'), 3000, 'the next slide');
      expect(root.querySelector('.show-notes').textContent === 'Say hello' && root.querySelector('.show-timer'), () => root.querySelector('.show-side')?.textContent);
      key('Escape');
      await done;
      expect(!document.querySelector('.slideshow'), 'the show is still there');
    }],
    ['slide', 'sl.rehearse', 'times each slide while showing it and keeps the timings', async () => {
      const e = await deck(2);
      const done = run('sl.rehearse', { values: { keep: true } });
      await until(() => document.querySelector('.slideshow.rehearse .show-timer'), 4000, 'the rehearsal');
      key('ArrowRight');
      await until(() => document.querySelector('.slideshow .show-count')?.textContent === '2 / 2', 3000, 'the second slide');
      key('Escape');
      await done;
      expect(e.pres.slides.every((s) => s.transition?.advanceAfter > 0) && e.pres.show?.useTimings, () => JSON.stringify(e.pres.slides.map((s) => s.transition)));
    }],
    ['slide', 'sl.setupShow', 'sets looping and the use of timings; they are saved', async () => {
      const e = await deck();
      await run('sl.setupShow', { values: { loop: true, useTimings: false } });
      expect(e.pres.show?.loop === true && e.pres.show.useTimings === false, () => JSON.stringify(e.pres.show));
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        expect(back.show?.loop === true && back.show.useTimings === false, () => `${format}: ${JSON.stringify(back.show)}`);
      }
    }],

    // ───────────────────────── pictures, video, handouts, headers and footers
    ['slide', 'sl.exportPictures', 'draws each slide as a PNG picture', async () => {
      await deck(2);
      const files = await run('sl.exportPictures', { keep: true, width: 320 });
      expect(files?.length === 2 && files.every((f) => f.name.endsWith('.png') && f.data.startsWith('iVBOR')), () => JSON.stringify(files?.map((f) => f.name)));
      const img = await new Promise((resolve) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => resolve(null); i.src = `data:image/png;base64,${files[0].data}`; });
      expect(img?.naturalWidth === 320, () => `width ${img?.naturalWidth}`);
    }],
    ['slide', 'sl.exportVideo', 'records the slides as a video', async () => {
      await deck(2);
      const out = await run('sl.exportVideo', { values: { seconds: 0.5 }, keep: true, width: 320 });
      expect(out && (out instanceof Blob ? out.size > 100 && out.type.includes('webm') : out.length === 2), () => String(out?.size ?? out?.length));
    }],
    ['slide', 'sl.handouts', 'lays several slides out on each handout page', async () => {
      await deck(5);
      const pages = await run('sl.handouts', { values: { per: '4', lines: true }, keep: true });
      expect(pages?.length === 2 && pages[0].split('"handout-item"').length - 1 === 4 && pages[1].split('"handout-item"').length - 1 === 1, () => `${pages?.length} pages`);
      const three = await run('sl.handouts', { values: { per: '3', lines: true }, keep: true });
      expect(three[0].includes('handout-lines'), 'no lines for notes with 3 a page');
    }],
    ['slide', 'sl.headerFooter', 'puts the date, a footer and the slide number on the slides', async () => {
      const e = await deck(2);
      await run('sl.headerFooter', { values: { date: true, dateText: '', number: true, footer: true, footerText: 'Company', notOnTitle: true, all: true } });
      const kinds = (s) => s.elements.map((x) => x.placeholder).filter((p) => ['date', 'footer', 'slideNumber'].includes(p)).sort().join();
      expect(kinds(e.pres.slides[0]) === '' && kinds(e.pres.slides[1]) === 'date,footer,slideNumber', () => `${kinds(e.pres.slides[0])} / ${kinds(e.pres.slides[1])}`);
      e.go(1);
      await until(() => e.canvas.textContent.includes('Company'), 3000, 'the footer drawn');
    }],

    // ───────────────────────── spelling, equations, icons, tables, charts, albums, reuse
    ['slide', 'sl.spelling', 'turns spell checking on and off for the text being typed', async () => {
      const e = await deck();
      const was = Boolean(app().state.settings.spellcheck);
      await exec('sl.spelling');
      expect(Boolean(app().state.settings.spellcheck) === !was && app().commands['sl.spelling'].checked() === !was, 'the setting did not change');
      const s = shape(e);
      e.startEditing(s.id);
      expect(e.editing.box.spellcheck === !was, 'the text box does not follow');
      e.finishEditing();
      await exec('sl.spelling');
      expect(Boolean(app().state.settings.spellcheck) === was, 'not back');
    }],
    ['slide', 'sl.equation', 'inserts an equation from LaTeX; it is saved as an equation', async () => {
      const e = await deck();
      await run('sl.equation', { values: { latex: 'E = mc^2' } });
      const m = sel();
      expect(m?.type === 'math' && m.math.latex === 'E = mc^2' && m.math.mathml.includes('<math'), () => JSON.stringify(m?.math));
      await until(() => e.canvas.querySelector('math'), 3000, 'the equation drawn');
      for (const format of ['pptx', 'odp']) {
        const back = await reopen(e, format);
        const x = back.slides[0].elements.find((k) => k.type === 'math');
        expect(x && x.math.latex.replace(/\s/g, '').includes('mc^2'), () => `${format}: ${JSON.stringify(x?.math)}`);
      }
    }],
    ['slide', 'sl.equation', 'the equation dialog shows a preview and inserts a preset', async () => {
      await deck();
      const done = exec('sl.equation');
      const box = await dialogBox('office');
      box.querySelector('.eq-preset').click();
      await until(() => box.querySelector('.eq-preview math'), 3000, 'the preview');
      press(box, 'ok');
      await done;
      await settle();
      expect(sel()?.type === 'math' && sel().math.latex.length > 3, () => JSON.stringify(sel()?.math));
    }, WEB],
    ['slide', 'sl.icons', 'inserts an icon as a picture in the theme’s colour', async () => {
      const e = await deck();
      await run('sl.icons', { values: { name: 'star' } });
      const x = sel();
      expect(x?.type === 'image' && x.src.startsWith('data:image/svg+xml;base64,'), () => JSON.stringify(x)?.slice(0, 200));
      const svg = atob(x.src.split(',')[1]);
      expect(svg.includes(e.pres.theme.colors.accent1), 'not in the accent colour');
    }],
    ['slide', 'sl.tableStyle', 'gives the table another style', async () => {
      const e = await deck();
      e.insert({ type: 'table', w: 300, h: 60, table: { rows: [[{ text: { paragraphs: [{ runs: [{ text: 'A' }] }] } }, { text: { paragraphs: [{ runs: [{ text: 'B' }] }] } }]], colWidths: [150, 150], rowHeights: [30], firstRow: true, style: 'medium2-accent1' } });
      await run('sl.tableStyle', { values: { style: 'light1-accent2' } });
      expect(sel().table.style === 'light1-accent2', () => sel().table.style);
      const back = await reopen(e, 'pptx');
      expect(back.slides[0].elements.find((x) => x.type === 'table')?.table.style === 'light1-accent2', 'the style is lost');
    }],
    ['slide', 'sl.chartData', 'edits the chart’s numbers in a data sheet', async () => {
      await deck();
      ed().insert({ type: 'chart', w: 400, h: 240, chart: { kind: 'column', title: 'Sales', legend: 'bottom', categories: ['Q1', 'Q2'], series: [{ name: 'S1', values: [1, 2] }] } });
      await run('sl.chartData', { values: { data: { categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'S1', values: [3, 4, 5] }, { name: 'S2', values: [1, 1, 1] }] } } });
      expect(sel().chart.categories.length === 3 && sel().chart.series[1].name === 'S2' && sel().chart.series[0].values[2] === 5, () => JSON.stringify(sel().chart));
      await exec('undo');
      expect(ed().slide.elements.find((x) => x.type === 'chart').chart.series.length === 1, 'undo kept the data');
    }],
    ['slide', 'sl.chartData', 'the data sheet: a cell typed in, a series added', async () => {
      await deck();
      ed().insert({ type: 'chart', w: 400, h: 240, chart: { kind: 'column', categories: ['Q1', 'Q2'], series: [{ name: 'S1', values: [1, 2] }] } });
      const done = exec('sl.chartData');
      const box = await dialogBox('office');
      box.querySelector('[data-sheet-add="row"]').click();
      box.querySelector('[data-v="0:1"]').value = '42';
      press(box, 'ok');
      await done;
      await settle();
      expect(sel().chart.series.length === 2 && sel().chart.series[0].values[1] === 42, () => JSON.stringify(sel().chart.series));
    }, WEB],
    ['slide', 'sl.photoAlbum', 'makes a title slide and a slide per picture', async () => {
      const e = await deck();
      const data = await blobBase64(await pngFile());
      await run('sl.photoAlbum', { values: { files: [{ name: 'beach.png', data }, { name: 'hill.png', data }], per: '1', captions: true } });
      expect(e.pres.slides.length === 4, () => `${e.pres.slides.length} slides`);
      expect(e.pres.slides[2].elements.some((x) => x.type === 'image') && JSON.stringify(e.pres.slides[2]).includes('beach'), 'no picture with its caption');
      await exec('undo');
      expect(ed().pres.slides.length === 1, 'undo kept the album');
    }],
    ['slide', 'sl.reuseSlides', 'inserts chosen slides of another presentation', async () => {
      const e = await deck(3);
      const data = await e.bytes('pptx');
      const now = await deck();
      await run('sl.reuseSlides', { values: { file: { name: 'other.pptx', data }, slides: [1, 2] } });
      expect(now.pres.slides.length === 3 && titles().join('|') === 'Slide 1|Slide 2|Slide 3', () => titles().join('|'));
    }],

    // ───────────────────────── views, grid and guides
    ['slide', 'sl.sorterView', 'shows every slide as a picture; a click picks one', async () => {
      const e = await deck(3);
      await exec('sl.sorterView');
      expect(e.view === 'sorter' && e.stage.hidden && !e.viewEl.hidden, 'not the sorter');
      const items = e.viewEl.querySelectorAll('[data-sorter]');
      expect(items.length === 3, () => `${items.length} slides`);
      items[2].click();
      await settle();
      expect(e.index === 2, () => `at ${e.index}`);
      await exec('sl.normalView');
    }],
    ['slide', 'sl.outlineView', 'shows the titles and text to type into', async () => {
      const e = await deck(2);
      await exec('sl.outlineView');
      const input = await until(() => e.viewEl.querySelector('[data-ot="1"]'), 3000, 'the outline');
      expect(input.value === 'Slide 2', () => input.value);
      change(input, 'Renamed');
      await settle();
      expect(titles()[1] === 'Renamed', () => titles().join('|'));
      await exec('sl.normalView');
    }],
    ['slide', 'sl.normalView', 'goes back to editing one slide', async () => {
      const e = await deck();
      await exec('sl.sorterView');
      await exec('sl.normalView');
      expect(e.view === 'normal' && !e.stage.hidden && e.viewEl.hidden && app().commands['sl.normalView'].checked(), 'not the normal view');
    }],
    ['slide', 'sl.grid', 'shows and hides the grid', async () => {
      const e = await deck();
      await exec('sl.grid');
      expect(e.showGrid && e.overlay.querySelector('.sl-grid'), 'no grid');
      await exec('sl.grid');
      expect(!e.showGrid && !e.overlay.querySelector('.sl-grid'), 'the grid stayed');
    }],
    ['slide', 'sl.guides', 'shows and hides the drawing guides', async () => {
      const e = await deck();
      await run('sl.addGuide', { values: { dir: 'v' } });
      expect(e.overlay.querySelector('.sl-drawguide.v'), 'no guide drawn');
      await exec('sl.guides');
      expect(!e.showGuides && !e.overlay.querySelector('.sl-drawguide'), 'the guides stayed');
      await exec('sl.guides');
    }],
    ['slide', 'sl.addGuide', 'adds a guide in the middle; it is saved', async () => {
      const e = await deck();
      await run('sl.addGuide', { values: { dir: 'h' } });
      expect(e.pres.guides?.length === 1 && e.pres.guides[0].dir === 'h' && Math.abs(e.pres.guides[0].pos - e.pres.height / 2) < 1, () => JSON.stringify(e.pres.guides));
      const back = await reopen(e, 'pptx');
      expect(back.guides?.[0]?.dir === 'h' && Math.abs(back.guides[0].pos - e.pres.height / 2) < 1, () => JSON.stringify(back.guides));
      await closeOffice('slide');
    }],
  ];
}
