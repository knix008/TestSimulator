// Shapes, text boxes, lines, diagrams, ink, decorative text and pictures on a sheet: their command checks
// (loaded by test/checks.js, which passes its helpers). Each check: [group, command id, what it shows, fn, opts?].
export default function checks(h) {
  const { app, expect, until, settle, exec, pngFile, closeOffice, WEB } = h;
  const ed = () => app().activeEditor('sheet');
  const layer = () => ed().shapes;
  const sel = () => layer().selected[0];
  const shapes = () => ed().sheet.shapes ?? [];
  const quoted = () => (/^[A-Za-z_]\w*$/.test(ed().sheet.name) ? ed().sheet.name : `'${ed().sheet.name}'`);
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;

  async function fresh(rows = [['Name', 'Qty'], ['Apple', '3'], ['Pear', '5']]) {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => ed(), 6000, 'the sheet editor');
    await e.apply('test', [{ op: 'setMany', sheet: 0, r: 0, c: 0, rows }]);
    e.select(0, 0);
    await settle();
    return e;
  }
  /** What the core has now, after everything is sent. */
  async function stored(id) {
    await layer().settled();
    await settle();
    const s = ed().sheet;
    return (s.shapes ?? []).find((x) => x.id === id) ?? (s.images ?? []).find((x) => x.id === id) ?? null;
  }
  async function run(id, arg) {
    const command = app().commands[id];
    expect(command, `no command ${id}`);
    expect(!command.enabled || command.enabled(), `${id} is disabled`);
    const out = await command.run(arg);
    await settle();
    return out;
  }
  const box = (extra = {}) => layer().insert({ type: 'shape', shape: 'rect', x: 150, y: 60, w: 120, h: 60, fill: { type: 'solid', color: '#4472c4' }, line: { color: '#2f528f', width: 1 }, text: { paragraphs: [{ align: 'center', runs: [{ text: 'Alpha', size: 11, color: '#ffffff' }] }], vAlign: 'middle', wrap: true }, ...extra });
  const three = async () => {
    await fresh();
    const ids = [box({ x: 30, y: 60, w: 60, h: 40 }), box({ x: 120, y: 110, w: 30, h: 20 }), box({ x: 260, y: 170, w: 70, h: 50 })].map((x) => x.id);
    layer().select(ids);
    await settle();
    return ids;
  };
  const dataUrl = async (file) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); });
  const picture = async () => {
    const e = await fresh();
    e.select(4, 2);
    await app().kinds.sheet.hooks.insertPicture(await pngFile());
    await until(() => sel()?.type === 'image', 4000, 'the picture selected');
    return sel().id;
  };
  /** Press, drag and release over the sheet, in points of the sheet. */
  async function drag([x1, y1], [x2, y2], { pointerType = 'mouse', target = null } = {}) {
    const l = layer();
    const r = l.canvas.querySelector('.sp-slide').getBoundingClientRect();
    const at = (x, y, extra = {}) => ({ clientX: r.left + x * l.scale, clientY: r.top + y * l.scale, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType, pressure: 0.6, bubbles: true, cancelable: true, ...extra });
    const on = target ?? document.elementFromPoint(at(x1, y1).clientX, at(x1, y1).clientY) ?? l.canvas;
    on.dispatchEvent(new PointerEvent('pointerdown', at(x1, y1)));
    const to = target ?? window;
    for (const k of [0.3, 0.6, 1]) to.dispatchEvent(new PointerEvent('pointermove', at(x1 + (x2 - x1) * k, y1 + (y2 - y1) * k)));
    to.dispatchEvent(new PointerEvent('pointerup', at(x2, y2, { buttons: 0 })));
    await settle();
  }
  /** Opens the command's menu and picks a path of items (numbers or texts). */
  async function pick(id, ...path) {
    await exec(id);
    for (let depth = 0; depth < path.length; depth += 1) {
      const menu = await until(() => document.querySelector(`.popup-menu[data-depth="${depth}"]`), 4000, `the menu of ${id}`);
      const items = [...menu.querySelectorAll('.menu-item:not([disabled])')];
      const item = typeof path[depth] === 'number' ? items[path[depth]] : items.find((b) => b.textContent.includes(path[depth]));
      expect(item, `${id}: no item ${path[depth]}`);
      item.click();
      await settle();
    }
  }
  async function reopen(format) {
    const e = ed();
    const data = await e.bytes(format);
    return e.ctx.core('sheet.open', { name: `check.${format}`, data });
  }
  /** Picks the first colour of a colour menu. */
  async function colour(id) {
    await exec(id);
    const b = await until(() => document.querySelector('.popup-menu .menu-item:has(.menu-swatch)'), 3000, 'the colours');
    b.click();
    await settle();
  }
  /** A command that changes the selected shape: `test` looks at the stored shape. */
  const changes = (id, what, start, go, test) => ['sheet', id, what, async () => {
    await fresh();
    const { id: key } = box(start);
    await layer().settled();
    await settle();
    await go();
    const now = await stored(key);
    expect(now && test(now), () => JSON.stringify(now));
    await ed().undo();
    await settle();
    expect(JSON.stringify(shapes().find((x) => x.id === key) ?? null) !== JSON.stringify(now), 'undo changed nothing');
  }, WEB];

  return [
    ['sheet', 'sh.textBox', 'draws a text box and types in it', async () => {
      const e = await fresh();
      await run('sh.textBox');
      await drag([160, 70], [300, 120]);
      const l = layer();
      expect(l.editing, 'not typing');
      document.execCommand('insertText', false, 'Note 한글');
      l.finishEditing();
      await l.settled();
      await settle();
      const s = shapes()[0];
      expect(s?.type === 'text' && s.text.paragraphs[0].runs[0].text === 'Note 한글' && near(s.x, 160, 3) && near(s.w, 140, 4), () => JSON.stringify(s));
      expect(s.text.paragraphs[0].runs[0].size === 11, 'the cells’ text size');
      expect(e.el.querySelector('.sheet-shapes').textContent.includes('Note'), 'not drawn');
    }],
    ['sheet', 'sh.shape', 'draws a shape from the gallery; it moves with its cells, saves and comes back', async () => {
      const e = await fresh();
      await pick('sh.shape', 1, 0);
      await drag([170, 80], [290, 150]);
      const s = await stored(sel().id);
      expect(s?.type === 'shape' && near(s.w, 120, 3) && near(s.h, 70, 3), () => JSON.stringify(s));
      await e.apply('test', [{ op: 'insertRows', sheet: 0, at: 0, count: 2 }]);
      const moved = shapes()[0];
      expect(near(moved.y - s.y, 33, 1.5), () => `moved by ${moved.y - s.y}`);
      for (const format of ['xlsx', 'ods', 'xls']) {
        const back = await reopen(format);
        const b = back.sheets[0].shapes?.[0];
        expect(b?.shape === s.shape && near(b.x, moved.x, 1.5) && near(b.w, moved.w, 1.5), () => `${format}: ${JSON.stringify(b)}`);
      }
    }, WEB],
    ['sheet', 'sh.line', 'draws a line', async () => {
      await fresh();
      await run('sh.line');
      await drag([160, 80], [280, 140]);
      const s = await stored(sel().id);
      expect(s?.type === 'line' && near(s.w, 120, 3) && near(s.h, 60, 3), () => JSON.stringify(s));
    }],
    ['sheet', 'sh.arrow', 'draws an arrow', async () => {
      await fresh();
      await run('sh.arrow');
      await drag([160, 80], [280, 140]);
      const s = await stored(sel().id);
      expect(s?.type === 'line' && s.arrow?.head && s.arrow.head !== 'none', () => JSON.stringify(s));
    }],
    ['sheet', 'sh.connector', 'joins two shapes and follows when one is moved', async () => {
      await fresh();
      const a = box({ x: 160, y: 60, w: 60, h: 40 }); const b = box({ x: 300, y: 160, w: 60, h: 40 });
      layer().select([]);
      await run('sh.connector', { values: { kind: 'elbow', ends: 'end' } });
      await drag([220, 80], [300, 180]);
      const line = sel();
      expect(line?.conn?.start?.id === a.id && line.conn.end?.id === b.id && line.shape === 'bentConnector3', () => JSON.stringify(line));
      const was = { x: line.x, w: line.w };
      await drag([330, 165], [370, 165]);
      const now = await stored(line.id);
      expect(now.conn?.end?.id === b.id && near(now.x + now.w - was.x - was.w, 40, 4), () => `${JSON.stringify(was)} → ${JSON.stringify(now)}`);
    }],
    ['sheet', 'sh.selectObjects', 'a frame drawn over the cells selects the shapes in it', async () => {
      const ids = await three();
      layer().select([]);
      await run('sh.selectObjects');
      await drag([20, 50], [170, 140]);
      expect(layer().selection.length === 2 && layer().selection.includes(ids[0]), () => JSON.stringify(layer().selection));
      await run('sh.selectObjects');
      expect(!document.querySelector('.sheet-shapes-catch'), 'the tool stays in hand');
    }],
    ['sheet', 'sh.snapCells', 'a moved shape stops at the edges of cells', async () => {
      const e = await fresh();
      const s = box({ x: 150, y: 60 });
      layer().select(s.id);
      if (!layer().snapCells) await run('sh.snapCells');
      const edge = e.geo.x(4) / layer().scale;
      await drag([s.x + 60, s.y + 10], [edge + 62, s.y + 10]);
      const now = await stored(s.id);
      expect(near(now.x, edge, 0.6), () => `${now.x}, the edge ${edge}`);
      await run('sh.snapCells');
      expect(!layer().snapCells, 'still on');
    }],
    ['sheet', 'sh.placement', 'says whether a shape moves and sizes with the cells', async () => {
      const e = await fresh();
      const s = box();
      await run('sh.placement', { values: { anchor: 'absolute' } });
      const was = await stored(s.id);
      expect(was.anchor === 'absolute', () => JSON.stringify(was.anchor));
      await e.apply('test', [{ op: 'insertRows', sheet: 0, at: 0, count: 3 }]);
      expect(near(shapes()[0].y, was.y, 0.1), 'it moved');
      await pick('sh.placement', 1);
      expect((await stored(s.id)).anchor === 'oneCell', 'not changed from the menu');
    }, WEB],
    ['sheet', 'sh.cellLink', 'shows the content of a cell as the text', async () => {
      const e = await fresh();
      const s = box();
      await run('sh.cellLink', { values: { ref: 'B2' } });
      expect((await stored(s.id)).textLink === `=${quoted()}!$B$2`, () => shapes()[0].textLink);
      const shown = () => e.el.querySelector('.sheet-shapes').textContent;
      await until(() => shown().includes('3'), 3000, 'the cell’s value');
      await e.apply('test', [{ op: 'set', sheet: 0, r: 1, c: 1, input: '77' }]);
      await until(() => shown().includes('77'), 3000, 'the new value');
      const back = await reopen('xlsx');
      expect(/\$?B\$?2/.test(back.sheets[0].shapes[0].textLink), () => JSON.stringify(back.sheets[0].shapes[0].textLink));
      await run('sh.cellLink', { values: { ref: '' } });
      expect(!(await stored(s.id)).textLink, 'still linked');
    }],
    ['sheet', 'sh.symbol', 'types a symbol into the cell, or into the shape', async () => {
      const e = await fresh();
      e.select(1, 0);
      await run('sh.symbol', { values: { text: '★' } });
      await e.commitEdit(0, 0);
      expect(e.cell(1, 0).d === 'Apple★', () => e.cell(1, 0).d);
      const s = box();
      layer().select(s.id);
      await run('sh.symbol', { values: { text: '☎' } });
      layer().finishEditing();
      const now = await stored(s.id);
      expect(now.text.paragraphs[0].runs.map((r) => r.text).join('').includes('☎'), () => JSON.stringify(now.text));
    }],
    ['sheet', 'sh.cellPicture', 'puts a picture in a cell; it is saved and read back there', async () => {
      const e = await fresh();
      e.select(3, 2);
      const src = await dataUrl(await pngFile());
      await run('sh.cellPicture', { values: { src, alt: 'A dot' } });
      const c = e.cell(3, 2);
      expect(c?.img?.cell && c.img.alt === 'A dot' && c.img.src === src, () => JSON.stringify({ ...c, img: { ...c?.img, src: '…' } }));
      e.beginEdit('edit', e.cellInput(3, 2));
      expect(e.input.value === 'A dot', 'the description is what is edited');
      await e.commitEdit(0, 0);
      expect(e.cell(3, 2)?.img?.src === src, 'the picture went away');
      for (const format of ['xlsx', 'ods', 'xls']) {
        const back = await reopen(format);
        const b = back.sheets[0].cells.find((x) => x.r === 3 && x.c === 2);
        expect(b?.img?.cell && b.img.alt === 'A dot', () => `${format}: ${JSON.stringify(b)?.slice(0, 200)}`);
      }
    }],
    ['sheet', 'sh.pictureSwap', 'moves a picture into the cell under it and out again', async () => {
      await picture();
      const e = ed();
      await run('sh.pictureSwap');
      expect(!(e.sheet.images ?? []).length && e.cell(4, 2)?.img?.cell, 'not in the cell');
      await run('sh.pictureSwap');
      expect(e.sheet.images.length === 1 && !e.cell(4, 2)?.img, 'not over the cells');
    }],

    // ───────────────────────── diagrams, icons, equations, decorative text, ink
    ['sheet', 'sh.diagram', 'puts a diagram on the sheet, kept in the file', async () => {
      await fresh();
      await run('sh.diagram', { values: { layout: 'process' } });
      expect(sel()?.type === 'diagram' && sel().children?.length, () => JSON.stringify(sel())?.slice(0, 200));
      await layer().settled();
      for (const format of ['xlsx', 'ods']) {
        const b = (await reopen(format)).sheets[0].shapes?.[0];
        expect(b && (b.children?.length ?? 0) > 0, () => `${format}: ${JSON.stringify(b)?.slice(0, 200)}`);
      }
    }],
    ...[['sh.diagramLayout', 'changes the layout', { layout: 'cycle' }], ['sh.diagramColors', 'changes the colours', { colors: 'accent2' }]].map(([id, what, values]) => ['sheet', id, what, async () => {
      await fresh();
      await run('sh.diagram', { values: { layout: 'process' } });
      const was = JSON.stringify(sel());
      await run(id, { values });
      await until(() => JSON.stringify(sel()) !== was, 4000, 'a change');
    }]),
    ['sheet', 'sh.diagramText', 'edits the texts of a diagram', async () => {
      await fresh();
      await run('sh.diagram', { values: { layout: 'process' } });
      const done = app().commands['sh.diagramText'].run();
      const dialog = await h.dialogBox('office');
      expect(dialog.querySelector('textarea, input[type="text"], [contenteditable]'), 'no text to edit');
      h.press(dialog, 'cancel');
      await done;
    }, WEB],
    ...[['sh.diagramAddNode', 'adds a part', (n) => n + 1], ['sh.diagramDeleteNode', 'removes a part', (n) => n - 1]].map(([id, what, want]) => ['sheet', id, what, async () => {
      await fresh();
      await run('sh.diagram', { values: { layout: 'process' } });
      const n = sel().diagram.nodes.length;
      await run(id);
      await until(() => sel().diagram.nodes.length === want(n), 4000, 'the other number of parts');
    }]),
    ...[['sh.diagramDemote', 'lowers a part'], ['sh.diagramPromote', 'raises it again']].map(([id, what]) => ['sheet', id, what, async () => {
      await fresh();
      await run('sh.diagram', { values: { layout: 'process' } });
      const levels = () => sel().diagram.nodes.reduce((n, x) => n + (x.level ?? 0), 0);
      layer().diagramNode = 2;
      const was = levels();
      await run('sh.diagramDemote');
      const low = levels();
      expect(low === was + 1, () => `${was} → ${low}`);
      if (id === 'sh.diagramPromote') { await run(id); expect(levels() === was, () => `${low} → ${levels()}`); }
    }]),
    ['sheet', 'sh.icons', 'puts an icon over the cells', async () => {
      await fresh();
      await run('sh.icons', { values: { name: 'star' } });
      expect(await stored(sel()?.id), 'nothing stored');
    }],
    ['sheet', 'sh.equation', 'puts an equation over the cells', async () => {
      const e = await fresh();
      await run('sh.equation', { values: { latex: '\\frac{a}{b}' } });
      const s = await stored(sel()?.id);
      expect(s?.type === 'math', () => JSON.stringify(s));
      expect(e.el.querySelector('.sheet-shapes math, .sheet-shapes .katex, .sheet-shapes svg'), 'not drawn');
    }],
    ['sheet', 'sh.wordArt', 'puts decorative text over the cells, kept in the file', async () => {
      await fresh();
      await run('sh.wordArt', { values: { text: 'Big sale' } });
      const s = await stored(sel().id);
      expect(s?.type === 'wordart' && s.art.text === 'Big sale' && s.w > 40, () => JSON.stringify(s));
      for (const format of ['xlsx', 'ods']) {
        const b = (await reopen(format)).sheets[0].shapes?.[0];
        expect(b?.type === 'wordart' && b.art?.text === 'Big sale', () => `${format}: ${JSON.stringify(b)?.slice(0, 200)}`);
      }
    }],
    ['sheet', 'sh.textEffects', 'gives the text of a shape an outline', async () => {
      await fresh();
      const s = box();
      await run('sh.textEffects', { values: { effect: 'outline:#ff0000:1' } });
      const now = await stored(s.id);
      expect(now.text.paragraphs[0].runs[0].effect === 'outline:#ff0000:1', () => JSON.stringify(now.text));
    }],
    ['sheet', 'sh.ink', 'a pen and a finger write over the cells; the ink is kept in the file', async () => {
      await fresh();
      await run('sh.ink');
      const surface = await until(() => document.querySelector('.ink-surface'), 3000, 'the ink surface');
      await drag([160, 80], [260, 130], { pointerType: 'pen', target: surface });
      await drag([160, 130], [260, 80], { pointerType: 'touch', target: surface });
      await run('sh.ink');
      await layer().settled();
      await settle();
      const ink = shapes().filter((x) => x.type === 'ink');
      const strokes = ink.reduce((n, x) => n + x.ink.strokes.length, 0);
      expect(strokes === 2, () => `${strokes} strokes in ${ink.length}`);
      for (const format of ['xlsx', 'ods']) {
        const b = (await reopen(format)).sheets[0].shapes ?? [];
        expect(b.some((x) => x.type === 'ink' && x.ink?.strokes?.length), () => `${format}: ${JSON.stringify(b)?.slice(0, 200)}`);
      }
    }, WEB],
    ['sheet', 'sh.inkToText', 'handwriting over the cells becomes a text box in its place', async () => {
      const { written } = await import(h.partUrl('penstrokes.js'));
      await fresh();
      for (const s of written(120, 60, 40)) layer().addStroke({ tool: 'pen', color: '#1f4e9c', width: 2, points: s.map(([x, y]) => ({ x, y })) });
      await layer().settled();
      await run('sh.inkToText');
      await layer().settled();
      const made = shapes().filter((x) => x.type === 'text');
      expect(made.length === 1 && made[0].text.paragraphs[0].runs[0].text === '우리 나라' && !shapes().some((x) => x.type === 'ink'), () => JSON.stringify(shapes()).slice(0, 400));
      expect(Math.abs(made[0].x - 113) < 12 && Math.abs(made[0].y - 57) < 12, () => `at ${made[0].x}, ${made[0].y}`);
    }, WEB],

    // ───────────────────────── the look of a shape
    changes('sh.shapeFill', 'fills a shape with a colour', { fill: { type: 'none' } }, () => colour('sh.shapeFill'), (s) => s.fill?.type === 'solid'),
    changes('sh.shapeOutline', 'colours the outline', { line: null }, () => colour('sh.shapeOutline'), (s) => Boolean(s.line?.color)),
    changes('sh.shapeOutlineWidth', 'sets the weight of the outline', {}, () => pick('sh.shapeOutlineWidth', 6), (s) => s.line?.width === 3),
    changes('sh.shapeShadow', 'gives a shadow', {}, () => run('sh.shapeShadow'), (s) => Boolean(s.shadow)),
    changes('sh.changeShape', 'turns it into another shape', {}, () => pick('sh.changeShape', 2, 1), (s) => s.shape !== 'rect'),
    changes('sh.rotateRight', 'turns it right', {}, () => run('sh.rotateRight'), (s) => s.rot === 90),
    changes('sh.rotateLeft', 'turns it left', {}, () => run('sh.rotateLeft'), (s) => s.rot === 270),
    changes('sh.flipH', 'mirrors it', {}, () => run('sh.flipH'), (s) => s.flipH === true),
    changes('sh.flipV', 'turns it upside down', {}, () => run('sh.flipV'), (s) => s.flipV === true),
    changes('sh.lockShape', 'locks it in place', {}, () => run('sh.lockShape'), (s) => s.locked === true),
    changes('sh.shapeBullets', 'makes a bulleted list', {}, () => run('sh.shapeBullets'), (s) => s.text.paragraphs[0].bullet?.type === 'char'),
    changes('sh.shapeNumbering', 'makes a numbered list', {}, () => run('sh.shapeNumbering'), (s) => s.text.paragraphs[0].bullet?.type === 'number'),
    changes('sh.shapeLetter', 'sets a wavy underline and the spacing of the letters', {}, () => run('sh.shapeLetter', { values: { under: 'wavy', spacing: 3 } }), (s) => /wavy/.test(JSON.stringify(s.text)) && /"spacing":3/.test(JSON.stringify(s.text))),
    changes('sh.shapeParagraph', 'sets the space above a paragraph', {}, () => run('sh.shapeParagraph', { values: { before: 6, after: 8 } }), (s) => /:6[,}]/.test(JSON.stringify(s.text.paragraphs[0])) && /:8[,}]/.test(JSON.stringify(s.text.paragraphs[0]))),
    changes('sh.shapeListOptions', 'makes a list with its own sign', {}, () => run('sh.shapeListOptions', { values: { type: 'char', char: '★' } }), (s) => s.text.paragraphs[0].bullet?.char === '★'),
    ['sheet', 'sh.duplicateShape', 'makes a copy', async () => {
      await fresh();
      box();
      await run('sh.duplicateShape');
      await layer().settled();
      expect(shapes().length === 2 && shapes()[0].id !== shapes()[1].id, () => `${shapes().length}`);
    }],
    ['sheet', 'sh.deleteShape', 'deletes it, and undo brings it back', async () => {
      const e = await fresh();
      const s = box();
      await layer().settled();
      await run('sh.deleteShape');
      await layer().settled();
      expect(!shapes().length, 'still there');
      await e.undo();
      await settle();
      expect(shapes().length === 1 && layer().find(s.id) && e.el.querySelector('.sheet-shapes').textContent.includes('Alpha'), 'not back');
    }],
    ['sheet', 'sh.editShapeText', 'types into a shape', async () => {
      await fresh();
      const s = box();
      await run('sh.editShapeText');
      expect(layer().editing, 'not typing');
      getSelection().selectAllChildren(layer().editing.box);
      document.execCommand('insertText', false, 'New words');
      layer().finishEditing();
      expect((await stored(s.id)).text.paragraphs[0].runs[0].text === 'New words', () => JSON.stringify(shapes()[0].text));
    }],

    ['sheet', 'sh.formatCells', 'the right panel is about the selected cells; the object tab only while one is picked; the structure and the tools come first on the left', async () => {
      await fresh();
      app().updateSettings({ leftOpen: true, rightOpen: true }, { quiet: true });
      await settle();
      const tabs = (side) => [...document.querySelectorAll(`#${side}-panel [data-panel-tab^="${side}:"]`)].map((b) => b.dataset.panelTab.split(':')[1]);
      const active = () => document.querySelector('#right-panel .panel-tab.active')?.dataset.panelTab;
      expect(tabs('left').slice(0, 2).join() === 'structure,tools', () => `left tabs: ${tabs('left')}`);
      expect(!tabs('right').includes('object') && active() === 'right:format', () => `right tabs: ${tabs('right')}, open: ${active()}`);
      expect(document.querySelector('#right-panel [data-f="numFmt"], #right-panel [data-f="font"]'), 'the format of the cells is not shown');
      expect(!document.querySelector('[data-panel-open="left:tools"]'), 'a button to open the tools tab is still there');
      const s = box();
      layer().select(s.id);
      await until(() => active() === 'right:object', 3000, 'the object tab for the picked shape');
      layer().select([]);
      await until(() => active() === 'right:format' && !tabs('right').includes('object'), 3000, 'the cells again');
    }],

    // ───────────────────────── order, groups, lining up
    ...[['sh.bringFront', 0, [1, 2, 0]], ['sh.bringForward', 0, [1, 0, 2]], ['sh.sendBackward', 2, [0, 2, 1]], ['sh.sendBack', 2, [2, 0, 1]]].map(([id, which, want]) => ['sheet', id, 'changes what lies over what', async () => {
      const ids = await three();
      layer().select(ids[which]);
      const before = { order: layer().slide.elements.map((el) => ids.indexOf(el.id)), sel: layer().selection.map((x) => ids.indexOf(x)), pending: layer().pending, waiting: layer().waiting };
      await run(id);
      await layer().settled();
      await settle();
      const now = layer().slide.elements.map((el) => ids.indexOf(el.id));
      expect(JSON.stringify(now) === JSON.stringify(want), () => `${JSON.stringify(now)}, before the command ${JSON.stringify(before)}`);
    }]),
    ...[['Left', (b) => b.x], ['Center', (b) => b.x + b.w / 2], ['Right', (b) => b.x + b.w], ['Top', (b) => b.y], ['Middle', (b) => b.y + b.h / 2], ['Bottom', (b) => b.y + b.h]].map(([how, of]) => ['sheet', `sh.alignObj${how}`, 'lines shapes up', async () => {
      await three();
      await run(`sh.alignObj${how}`);
      const at = layer().selected.map(of);
      expect(at.every((v) => near(v, at[0], 0.05)), () => JSON.stringify(at));
    }]),
    ...[['sh.distributeH', 'x', 'w'], ['sh.distributeV', 'y', 'h']].map(([id, p, size]) => ['sheet', id, 'spaces shapes evenly', async () => {
      await three();
      await run(id);
      const s = [...layer().selected].sort((a, b) => a[p] - b[p]);
      const gaps = [s[1][p] - s[0][p] - s[0][size], s[2][p] - s[1][p] - s[1][size]];
      expect(near(gaps[0], gaps[1], 0.1), () => JSON.stringify(gaps));
    }]),
    ['sheet', 'sh.groupShapes', 'makes one object of several', async () => {
      await three();
      await run('sh.groupShapes');
      await layer().settled();
      expect(shapes().length === 1 && shapes()[0].type === 'group' && shapes()[0].children.length === 3, () => JSON.stringify(shapes().map((s) => s.type)));
      for (const format of ['xlsx', 'ods']) expect((await reopen(format)).sheets[0].shapes?.[0]?.children?.length === 3, `${format}: the group is lost`);
    }],
    ['sheet', 'sh.ungroupShapes', 'takes a group apart', async () => {
      await three();
      await run('sh.groupShapes');
      await run('sh.ungroupShapes');
      await layer().settled();
      expect(shapes().length === 3, () => `${shapes().length}`);
    }],

    // ───────────────────────── pictures
    ['sheet', 'sh.cropPicture', 'crops a picture with its handles', async () => {
      const id = await picture();
      await run('sh.cropPicture');
      const handle = await until(() => ed().el.querySelector('[data-crop="e"]'), 3000, 'the crop handles');
      const r = handle.getBoundingClientRect();
      const at = (dx) => ({ clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2, button: 0, buttons: 1, pointerId: 1, bubbles: true, cancelable: true });
      handle.dispatchEvent(new PointerEvent('pointerdown', at(0)));
      for (const dx of [-5, -10]) window.dispatchEvent(new PointerEvent('pointermove', at(dx)));
      window.dispatchEvent(new PointerEvent('pointerup', at(-10)));
      await settle();
      document.querySelector('[data-crop-act="done"]').click();
      const now = await stored(id);
      expect(now.crop?.r > 0.1 && now.w < 40, () => JSON.stringify({ ...now, src: '' }));
      expect((await reopen('xlsx')).sheets[0].images[0].crop?.r > 0.1, 'the crop is not in the file');
    }],
    ['sheet', 'sh.cutShape', 'cuts a picture to a shape', async () => {
      const id = await picture();
      await run('sh.cutShape', { values: { shape: 'ellipse' } });
      expect((await stored(id)).shape === 'ellipse', 'not cut');
    }],
    ['sheet', 'sh.pictureLook', 'changes brightness, contrast and transparency', async () => {
      const id = await picture();
      await run('sh.pictureLook', { values: { bright: 0.2, contrast: -0.2, opacity: 0.5 } });
      const now = await stored(id);
      expect(now.bright === 0.2 && now.contrast === -0.2 && now.opacity === 0.5, () => JSON.stringify({ ...now, src: '' }));
      for (const format of ['xlsx', 'ods']) {
        const b = (await reopen(format)).sheets[0].images[0];
        expect(near(b.bright, 0.2, 0.01) && near(b.opacity, 0.5, 0.01), () => `${format}: ${JSON.stringify({ ...b, src: '' })}`);
      }
    }],

    // ───────────────────────── the sheet's own commands on a shape, the panel, finding, printing
    ['sheet', 'sh.bold', 'bold, size and alignment act on the selected shape, not on the cell', async () => {
      const e = await fresh();
      const s = box();
      await settle();
      for (const id of ['sh.bold', 'sh.alignRight', 'sh.alignTop', 'sh.fontGrow']) await exec(id);
      const now = await stored(s.id);
      const p = now.text.paragraphs[0];
      expect(p.runs[0].bold && p.align === 'right' && now.text.vAlign === 'top' && p.runs[0].size > 11, () => JSON.stringify(now.text));
      expect(!e.activeStyle().bold, 'the cell became bold');
      e.select(0, 0);
      expect(!layer().selection.length, 'the shape stays selected');
      await exec('sh.bold');
      await until(() => e.activeStyle().bold, 2000, 'the bold cell');
    }, WEB],
    ['sheet', 'sh.altText', 'the object panel edits the shape and how it sits on the sheet', async () => {
      await fresh();
      app().updateSettings({ rightOpen: true }, { quiet: true });
      const s = box();
      const field = (k) => until(() => document.querySelector(`#right-panel [data-f="${k}"]`), 3000, `the field ${k}`);
      const set = async (k, v) => { const f = await field(k); if (f.type === 'checkbox') f.checked = v; else f.value = v; f.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
      await set('w', '200'); await set('spAnchor', 'oneCell'); await set('spPrint', false); await set('spLink', 'A2');
      const now = await stored(s.id);
      expect(near(now.w, 200, 0.1) && now.anchor === 'oneCell' && now.noPrint && now.textLink === `=${quoted()}!$A$2`, () => JSON.stringify(now));
      const bad = [...document.querySelectorAll('#right-panel [data-command^="sl."], #right-panel [data-act^="sl."]')];
      expect(!bad.length, () => bad.map((b) => b.outerHTML.slice(0, 80)).join());
    }],
    ['sheet', 'sh.shape', 'the object panel lines up for every kind of object, in both languages', async () => {
      const { alignmentProblems } = await import(h.partUrl('align.js'));
      const before = app().state.settings.language;
      const out = [];
      const look = (where, name, opts) => out.push(...alignmentProblems(where, opts).map((p) => `${name}: ${p}`));
      for (const language of ['ko', 'en']) {
        await picture();
        app().updateSettings({ language, rightOpen: true }, { quiet: true });
        await settle();
        look('#right-panel', `${language} picture`);
        box();
        await settle();
        look('#right-panel', `${language} shape`);
        layer().select([]);
        await settle();
        look('#right-panel', `${language} nothing selected`);
      }
      app().updateSettings({ language: before }, { quiet: true });
      expect(!out.length, () => `${out.length} problems: ${out.slice(0, 10).join(' · ')}`);
    }],
    ['sheet', 'replace', 'find and replace reach the texts of shapes on every sheet', async () => {
      const e = await fresh();
      await e.apply('test', [{ op: 'addSheet', at: 1 }, { op: 'shapes', sheet: 1, set: [{ id: 's9', type: 'text', x: 20, y: 20, w: 100, h: 30, text: { paragraphs: [{ runs: [{ text: 'An apple a day', size: 11 }] }] } }] }]);
      const kind = app().kinds.sheet;
      const found = await kind.find('apple', {});
      expect(found.length === 2 && found.some((f) => f.shape === 's9' && f.sheet === 1), () => JSON.stringify(found));
      const n = await kind.replaceInShapes('apple', 'pear', {});
      expect(n === 1 && e.book.sheets[1].shapes[0].text.paragraphs[0].runs[0].text === 'An pear a day', () => JSON.stringify(e.book.sheets[1].shapes));
    }],
    ['sheet', 'print', 'prints shapes, pictures in cells and charts where they are', async () => {
      const e = await fresh();
      box();
      const src = await dataUrl(await pngFile());
      await layer().settled();
      await e.apply('test', [{ op: 'cellImage', sheet: 0, r: 5, c: 0, src, alt: 'dot' }, { op: 'chart', sheet: 0, id: 'c1', chart: { id: 'c1', type: 'column', data: 'A1:B3', x: 400, y: 200, w: 300, h: 180 } }]);
      const { withObjects } = await h.mod('/src/sheet/printobjects.js');
      const p = await withObjects(e, { sheet: 0, sheets: [0], file: 'check' });
      const doc = new DOMParser().parseFromString(p.html, 'text/html');
      const over = [...doc.querySelectorAll('.sp-obj')];
      expect(over.some((o) => o.textContent.includes('Alpha')), 'no shape');
      expect(over.some((o) => o.querySelector('svg')), 'no chart');
      expect([...doc.querySelectorAll('.sp-cells image')].some((x) => x.getAttribute('href') === src), 'no picture in the cell');
    }],
  ];
}
