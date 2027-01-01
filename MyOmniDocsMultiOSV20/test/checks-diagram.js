// The diagram editor and the diagrams inside the other editors: every tool and command, the quick
// diagrams, the examples on the start page, the files it reads and writes, a diagram in a document
// edited and put back, any file put into any editor, and what is copied in one editor pasted into the
// others. Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, sleep, exec, dialogBox, press, fill, menuItem, closeOffice, tr, setDoc, fakeSave, fakeOpen, pngFile, WEB, catchClipboardWrites } = h;
  const ed = () => app().activeEditor('diagram');
  const D = () => mod('/src/diagram/core/diagram.js');
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const shapes = () => ed().page().shapes;
  const boxes = () => shapes().filter((s) => s.type !== 'connector' && s.type !== 'group');
  const lines = () => shapes().filter((s) => s.type === 'connector');

  /** A new diagram; `text`: a flowchart of these lines on it. */
  async function drawing(text = 'one\ntwo\nthree') {
    await closeOffice();
    await app().newOffice('diagram');
    const e = await until(ed, 5000, 'the diagram editor');
    await until(() => e.el.clientWidth > 0 && e.drawn, 3000, 'the drawing on the screen');
    if (text) { app().kinds.diagram.addDrawing(e, await made('flow', text)); await settle(); e.select([]); }
    return e;
  }
  const made = async (kind, text) => { const m = await mod('/src/diagram/makers.js'); return m.makeDiagram(kind, text ?? m.exampleText(kind), { language: 'en', title: `A ${kind}` }); };
  const pickBoxes = async (n = 99) => { ed().select(boxes().slice(0, n).map((s) => s.id)); await settle(); return ed().boxes; };
  const pickLines = async () => { ed().select(lines().map((s) => s.id)); await settle(); };
  const state = () => JSON.stringify(ed().drawing);
  /** Runs the command; the drawing must be another one, and the same again after Undo. */
  async function changes(id, seen = null) {
    const before = state();
    await exec(id);
    await until(() => state() !== before, 2000, `a change by ${id}`);
    if (seen) expect(seen(), () => `${id}: not what was expected`);
    await exec('undo');
    expect(state() === before, () => `${id}: Undo does not bring the drawing back`);
  }
  const row = (group, id, what, fn, opts) => [group, id, what, fn, ...(opts ? [opts] : [])];
  /** Answers the menu a command opens with its nth item. */
  async function menuNth(id, n = 0) {
    const done = exec(id);
    const items = await until(() => { const l = [...document.querySelectorAll('.popup-menu .menu-item, .popup-menu [data-color], .popup-menu .swatch')].filter((x) => x.offsetParent && !x.disabled); return l.length ? l : null; }, 3000, `the menu of ${id}`);
    (items[n] ?? items.at(-1)).click();
    await done.catch(() => {});
    await settle();
  }
  async function flips(id, read) { const was = read(); await exec(id); expect(read() !== was, `${id} did not change`); await exec(id); expect(read() === was, `${id} did not change back`); }

  const out = [];
  const add = (...args) => out.push(row(...args));

  // ───────────────────────── tools
  for (const id of ['pointer', 'pan', 'lasso', 'zoom', 'connector', 'text', 'rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'line', 'arrowLine', 'curve', 'polyline', 'pencil', 'paint', 'eraser']) {
    add('diagram tools', `dia.tool.${id}`, 'is chosen, and lit in the left panel', async () => {
      const e = await drawing('one');
      await exec(`dia.tool.${id}`);
      expect(e.toolId === id, () => `the tool is ${e.toolId}`);
      expect(app().commands[`dia.tool.${id}`].checked(), 'the command is not ticked');
      await exec('dia.tool.pointer');
    });
  }

  // ───────────────────────── quick diagrams (the tools of the diagram editor and of every other one)
  add('diagram quick', 'dia.make.flow', 'a flowchart: the branches of a question meet again at the next line; an end stays an end', async () => {
    const lines = async (text) => { const page = (await made('flow', text)).pages[0]; const name = (id) => page.shapes.find((x) => x.id === id)?.text; return page.shapes.filter((x) => x.type === 'connector').map((c) => `${name(c.from.id)}>${name(c.to.id)}`).sort().join(' '); };
    const joined = await lines('Order\nStock?\n  Yes: Pack\n  No: Buy\nShip\nDone');
    expect(joined === 'Buy>Ship Order>Stock? Pack>Ship Ship>Done Stock?>Buy Stock?>Pack', joined);
    const ended = await lines('Stock?\n  Yes: Pack\n  No: End\nShip');
    expect(ended === 'Pack>Ship Stock?>End Stock?>Pack', ended);
  });
  const KINDS = ['flow', 'org', 'mind', 'fishbone', 'timeline', 'cycle', 'lanes', 'gantt', 'sequence', 'network', 'pyramid', 'matrix'];
  for (const kind of KINDS) {
    add('diagram quick', `dia.make.${kind}`, 'the window draws its text at once and puts the diagram on the page', async () => {
      const e = await drawing('');
      const done = exec(`dia.make.${kind}`);
      const box = await dialogBox();
      const picture = await until(() => box.querySelector('.dg-maker-preview svg'), 4000, 'the picture');
      expect(picture.querySelectorAll('g, path, text').length > 3, 'the picture is empty');
      expect(box.querySelector(`[data-kind="${kind}"]`).classList.contains('active'), 'the kind is not lit');
      press(box, 'ok');
      await done;
      await until(() => shapes().length > 2, 3000, 'the shapes');
      expect(e.dirty, 'the document is not changed');
    }, WEB);
    add('diagram quick', `diagram.make.${kind}`, 'puts the diagram into a document as a picture that opens again', async () => {
      const v = await word('<p>Before</p>');
      await exec(`diagram.make.${kind}`, { values: { drawing: await made(kind) } });
      const img = await until(() => v.body.querySelector('img'), 5000, 'the picture');
      const { readDiagram } = await mod('/src/diagram/picture.js');
      const d = await readDiagram(img.getAttribute('src'));
      expect(d.pages[0].shapes.length > 2, () => `${d.pages[0].shapes.length} shapes in the picture`);
      await until(() => img.naturalWidth, 3000, 'the picture drawn');
      const [w, hgt] = [parseFloat(img.style.width), parseFloat(img.style.height)];
      expect(Math.abs(w / hgt / (img.naturalWidth / img.naturalHeight) - 1) < 0.03, () => `${w} × ${hgt} for ${img.naturalWidth} × ${img.naturalHeight}`);
    });
  }
  async function word(html) { await closeOffice(); return setDoc(html); }

  // ───────────────────────── insert
  const grows = (id, arg) => async () => { const e = await drawing('one'); const n = e.page().shapes.length; await exec(id, arg); await until(() => e.page().shapes.length > n, 3000, 'a new shape'); e.view.finishTextEdit(); };
  add('diagram insert', 'dia.text', 'puts a text box down and starts typing in it', async () => {
    const e = await drawing('one'); const n = e.page().shapes.length;
    await exec('dia.text');
    await until(() => e.view.editing, 2000, 'the caret in it');
    e.view.finishTextEdit();
    expect(e.page().shapes.length >= n, 'the text box is gone');
  });
  add('diagram insert', 'dia.picture', 'puts a picture from a file on the page', async () => {
    const e = await drawing('one'); const n = e.page().shapes.length;
    fakeOpen([await pngFile()]);
    await exec('dia.picture');
    await until(() => e.page().shapes.length === n + 1 && e.page().shapes.at(-1).src?.startsWith('data:image/'), 3000, 'the picture');
  }, WEB);
  add('diagram insert', 'dia.container', 'goes around the shapes selected, behind them', async () => {
    const e = await drawing(); await pickBoxes(2);
    const held = e.boxes.map((s) => ({ ...s }));
    await exec('dia.container');
    const c = e.boxes[0];
    expect(held.every((s) => s.x >= c.x && s.y >= c.y && s.x + s.w <= c.x + c.w && s.y + s.h <= c.y + c.h), 'the shapes stand outside');
    expect(shapes().indexOf(c) < shapes().findIndex((s) => s.id === held[0].id), 'it covers them');
  });
  add('diagram insert', 'dia.callout', 'points at the shape selected', async () => { await drawing('one'); await pickBoxes(1); await exec('dia.callout'); expect(ed().boxes[0].master === 'roundCallout' && ed().boxes[0].params.tail, 'no callout with a tail'); });
  add('diagram insert', 'dia.titleBlock', 'frames every page through one background page', async () => {
    const e = await drawing('one'); await exec('dia.titleBlock');
    const bg = e.drawing.pages.find((p) => p.background);
    expect(bg?.shapes.length === 2 && e.page().backgroundId === bg.id, 'no background page with the block');
  });
  add('diagram insert', 'dia.field', 'puts a field (date, page …) into the shape selected', async () => { await drawing('one'); const [s] = await pickBoxes(1); await menuNth('dia.field'); expect(/\{\w+\}/.test((await D()).findShape(ed().page(), s.id).text), () => s.text); }, WEB);
  add('diagram insert', 'dia.comment', 'opens the notes of the page in the right panel', async () => { await drawing('one'); await exec('dia.comment'); expect(await until(() => document.querySelector('#right-panel [data-f="commentNew"]'), 2000, 'the note field'), 'no field'); });
  add('diagram insert', 'dia.link', 'links the shapes selected to an address', async () => {
    await drawing('one'); await pickBoxes(1);
    const done = exec('dia.link'); const box = await dialogBox(); fill(box, { href: 'https://example.com/a' }); press(box, 'ok'); await done;
    expect(ed().boxes[0].hyperlink === 'https://example.com/a', () => ed().boxes[0].hyperlink);
  }, WEB);
  add('diagram insert', 'dia.orgData', 'draws an organization chart from the rows of a table', async () => {
    await drawing('');
    const done = exec('dia.orgData'); const box = await dialogBox(); box.querySelector('[data-o="text"]').value = 'Name,Title,Manager\nAnn,CEO,\nBob,CTO,Ann\nCid,CFO,Ann'; press(box, 'ok'); await done;
    expect(boxes().length === 3 && lines().length === 2, () => `${boxes().length} boxes, ${lines().length} lines`);
  }, WEB);
  add('diagram insert', 'dia.shapesFromList', 'makes a shape of every line', async () => {
    await drawing('');
    const done = exec('dia.shapesFromList'); const box = await dialogBox(); const area = box.querySelector('textarea'); area.value = 'red\ngreen\nblue'; area.dispatchEvent(new Event('input', { bubbles: true })); press(box, 'ok'); await done;
    expect(['red', 'green', 'blue'].every((x) => boxes().some((s) => s.text === x)), () => boxes().map((s) => s.text).join());
  }, WEB);
  const throughGallery = async (id, then) => {
    const done = app().commands[id].run();
    const box = await dialogBox();
    const search = box.querySelector('input[type="search"]'); search.value = 'swot'; search.dispatchEvent(new Event('input', { bubbles: true }));
    const tile = await until(() => box.querySelector('[data-example="swot"]'), 3000, 'the example found');
    await until(() => tile.querySelector('img').naturalWidth > 0, 6000, 'its picture');
    tile.click(); await settle(); press(box, 'ok');
    await done; await settle(); await then();
  };
  add('diagram insert', 'dia.gallery', 'finds an example and puts it into this drawing', async () => { await drawing(''); await throughGallery('dia.gallery', () => until(() => shapes().length > 4, 3000, 'the shapes')); }, WEB);
  add('diagram insert', 'dia.saveShape', 'keeps the shapes selected as one of the user\'s own', async () => {
    const kept = localStorage.getItem('myomnidocs.diagram.myShapes');
    await drawing(); await pickBoxes(2);
    const { myShapes, storeMyShapes } = await mod('/src/diagram/diagrameditor.js');
    const n = myShapes().length;
    const done = exec('dia.saveShape'); const box = await dialogBox(); fill(box, { name: 'Pair' }); press(box, 'ok'); await done;
    expect(myShapes().length === n + 1 && myShapes().at(-1).name === 'Pair', 'not kept');
    storeMyShapes(myShapes().slice(0, n)); if (kept === null) localStorage.removeItem('myomnidocs.diagram.myShapes');
  }, WEB);

  // ───────────────────────── edit and look
  add('diagram edit', 'dia.duplicate', 'a copy beside the shapes, selected', async () => { await drawing('one'); await pickBoxes(1); const n = shapes().length; await exec('dia.duplicate'); expect(shapes().length === n + 1 && ed().boxes.length === 1, 'no copy'); });
  add('diagram edit', 'dia.delete', 'takes the shape and the lines on it away; Undo brings them back', async () => { await drawing(); await pickBoxes(1); await changes('dia.delete', () => boxes().length === 2); });
  add('diagram edit', 'dia.editText', 'opens the text of the shape', async () => { const e = await drawing('one'); await pickBoxes(1); await exec('dia.editText'); expect(e.view.editing, 'no caret in it'); e.view.finishTextEdit(true); });
  add('diagram edit', 'dia.selectShapes', 'all shapes, no lines', async () => { await drawing(); await exec('dia.selectShapes'); expect(ed().boxes.length === 3 && !ed().connectors.length, () => `${ed().boxes.length}`); });
  add('diagram edit', 'dia.selectConnectors', 'all lines, no shapes', async () => { await drawing(); await exec('dia.selectConnectors'); expect(ed().connectors.length === 2 && !ed().boxes.length, () => `${ed().connectors.length}`); });
  add('diagram edit', 'dia.selectSame', 'every shape of the same kind', async () => { await drawing('a?\nb?\nc'); await pickBoxes(1); const m = ed().boxes[0].master; await exec('dia.selectSame'); expect(ed().boxes.length === boxes().filter((s) => s.master === m).length && ed().boxes.every((s) => s.master === m), 'not those'); });
  add('diagram edit', 'dia.selectNone', 'nothing is selected', async () => { await drawing(); await pickBoxes(); await exec('dia.selectNone'); expect(!ed().selection().length && !ed().picked.ids.length, 'still selected'); });
  add('diagram edit', 'dia.copyPicture', 'the drawing goes on the clipboard as a picture', async () => {
    await drawing(); const c = catchClipboardWrites();
    try { await exec('dia.copyPicture'); await until(() => c.written.length, 4000, 'the picture'); expect(c.written.at(-1)['image/png'] > 500 || /data:image/.test(c.written.at(-1)['text/html'] ?? ''), () => JSON.stringify(c.written).slice(0, 200)); } finally { c.restore(); }
  }, WEB);
  add('diagram edit', 'dia.formatPainter', 'takes the look of a shape for the next one', async () => { const e = await drawing(); await pickBoxes(1); await exec('dia.formatPainter'); expect(e.painter, 'no look taken'); e.setTool?.('pointer'); });
  add('diagram edit', 'dia.clearFormat', 'back to the look of the design', async () => { const e = await drawing(); await pickBoxes(1); e.setStyle({ fill: '#ff0000' }); await settle(); await changes('dia.clearFormat', () => e.boxes[0].style?.fill !== '#ff0000'); });
  const look = (id, key, value, both = false) => add('diagram look', id, 'changes the shapes selected; once more it is off', async () => {
    await drawing(); await pickBoxes(2); await exec(id);
    expect(ed().boxes.every((s) => s.style[key] === value), () => `${key}: ${ed().boxes.map((s) => s.style[key])}`);
    if (both) { await exec(id); expect(ed().boxes.every((s) => !s.style[key]), 'it does not go off'); }
  });
  for (const key of ['bold', 'italic', 'underline', 'strike', 'shadow']) look(`dia.${key}`, key, true, true);
  look('dia.textLeft', 'align', 'left'); look('dia.textCenter', 'align', 'center'); look('dia.textRight', 'align', 'right');
  look('dia.textTop', 'valign', 'top'); look('dia.textMiddle', 'valign', 'middle'); look('dia.textBottom', 'valign', 'bottom');
  for (const [id, dir] of [['dia.fontGrow', 1], ['dia.fontShrink', -1]]) add('diagram look', id, 'one size on', async () => { await drawing('one'); await pickBoxes(1); const was = ed().styleOf().fontSize; await exec(id); expect((ed().styleOf().fontSize - was) * dir > 0, () => `${was} → ${ed().styleOf().fontSize}`); });
  for (const id of ['dia.fill', 'dia.line', 'dia.textColor', 'dia.lineWeight', 'dia.lineDash']) add('diagram look', id, 'its menu changes the shapes selected', async () => { await drawing(); await pickBoxes(2); const was = state(); await menuNth(id, 4); expect(state() !== was, 'nothing changed'); }, WEB);
  for (const id of ['dia.arrowStart', 'dia.arrowEnd']) add('diagram look', id, 'its menu changes the end of the lines selected', async () => { await drawing(); await pickLines(); const was = state(); await menuNth(id, 3); expect(state() !== was, 'nothing changed'); }, WEB);
  add('diagram look', 'dia.quickStyle', 'opens the design\'s colours by kinds of fill', async () => { await drawing(); await pickBoxes(1); const done = exec('dia.quickStyle'); await until(() => document.querySelectorAll('.popup-menu .menu-item').length >= 5, 2000, 'the menu'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.querySelector('.menu-layer')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await done; }, WEB);

  // ───────────────────────── lines, order, arrangement
  for (const [id, route] of [['dia.routeStraight', 'straight'], ['dia.routeCurved', 'curved']]) add('diagram lines', id, 'the lines selected run that way', async () => { await drawing(); await pickLines(); await changes(id, () => lines().every((c) => c.route === route)); });
  add('diagram lines', 'dia.routeOrtho', 'the lines selected run at right angles', async () => { await drawing(); await pickLines(); await exec('dia.routeCurved'); await changes('dia.routeOrtho', () => lines().every((c) => c.route === 'orthogonal')); });
  add('diagram lines', 'dia.reverse', 'the lines point the other way', async () => { await drawing('one\ntwo'); await pickLines(); const was = lines()[0].from.id; await changes('dia.reverse', () => lines()[0].to.id === was); });
  add('diagram lines', 'dia.clearBends', 'takes the bends of the user away', async () => { const e = await drawing('one\ntwo'); await pickLines(); const { id } = lines()[0]; e.change('bend', (doc, page) => { page.shapes.find((s) => s.id === id).waypoints = [{ x: 10, y: 10 }]; }); await changes('dia.clearBends', () => !lines()[0].waypoints?.length); });
  const order = (id, at) => add('diagram arrange', id, 'the shape changes its place in the pile', async () => { await drawing(); ed().select([boxes()[1].id]); await settle(); const { id: s } = ed().boxes[0]; const was = shapes().findIndex((x) => x.id === s); await changes(id, () => at(shapes().findIndex((x) => x.id === s), was, shapes().length)); });
  order('dia.bringFront', (i, was, n) => i === n - 1); order('dia.bringForward', (i, was) => i > was); order('dia.sendBackward', (i, was) => i < was); order('dia.sendBack', (i) => i === 0);
  const spread = async () => { const e = await drawing(); e.change('move', () => { boxes().forEach((s, i) => { Object.assign(s, { x: 40 + i * i * 90, y: 40 + i * i * 70, w: 80 + i * 20, h: 40 + i * 10 }); }); }); await pickBoxes(); };
  const same = (f) => () => { const l = ed().boxes.map(f); return l.every((v) => Math.abs(v - l[0]) < 0.6); };
  for (const [id, f] of [['dia.alignLeft', (s) => s.x], ['dia.alignCenter', (s) => s.x + s.w / 2], ['dia.alignRight', (s) => s.x + s.w], ['dia.alignTop', (s) => s.y], ['dia.alignMiddle', (s) => s.y + s.h / 2], ['dia.alignBottom', (s) => s.y + s.h]]) add('diagram arrange', id, 'the shapes line up', async () => { await spread(); await changes(id, same(f)); });
  for (const [id, a, w] of [['dia.distributeH', 'x', 'w'], ['dia.distributeV', 'y', 'h']]) add('diagram arrange', id, 'the gaps between the shapes are equal', async () => { await spread(); await changes(id, () => { const l = [...ed().boxes].sort((p, q) => p[a] - q[a]); return Math.abs((l[1][a] - l[0][a] - l[0][w]) - (l[2][a] - l[1][a] - l[1][w])) < 1; }); });
  add('diagram arrange', 'dia.sameSize', 'the shapes are as large as the first', async () => { await spread(); await changes('dia.sameSize', () => same((s) => s.w)() && same((s) => s.h)()); });
  add('diagram arrange', 'dia.group', 'the shapes are one', async () => { await drawing(); await pickBoxes(2); await changes('dia.group', () => shapes().some((s) => s.type === 'group')); });
  add('diagram arrange', 'dia.ungroup', 'the group is its shapes again', async () => { await drawing(); await pickBoxes(2); await exec('dia.group'); await exec('dia.ungroup'); expect(!shapes().some((s) => s.type === 'group') && boxes().length === 3, 'still a group'); });
  for (const [id, by] of [['dia.rotateRight', 90], ['dia.rotateLeft', 270]]) add('diagram arrange', id, 'a quarter turn', async () => { await drawing(); await pickBoxes(1); await changes(id, () => ((ed().boxes[0].angle ?? 0) + 360) % 360 === by); });
  for (const id of ['dia.flipH', 'dia.flipV']) add('diagram arrange', id, 'the shape is mirrored', async () => { await drawing(); await pickBoxes(1); await changes(id); });
  add('diagram arrange', 'dia.layout', 'its menu lays the shapes out again', async () => { await spread(); ed().select([]); const was = state(); await menuNth('dia.layout'); expect(state() !== was, 'nothing moved'); }, WEB);
  add('diagram pages', 'dia.pageNext', 'one row of tabs only (the documents): pages are in the Pages panel and the status bar', async () => {
    const e = await drawing(); e.addPage(); await settle();
    const host = document.querySelector('.dg-canvas-host');
    expect(!host.querySelector('[role="tablist"], [role="tab"]') && document.querySelectorAll('#tabs .tab-strip').length === 1, 'a second row of tabs');
    expect(Math.abs(host.getBoundingClientRect().top - document.querySelector('#tabs').getBoundingClientRect().bottom) < 3, 'something stands between the tabs and the drawing');
    const at = () => e.drawing.pages.indexOf(e.page()); const press = (sel) => document.querySelector(`#statusbar ${sel}`).click();
    const was = at(); press('[data-command="dia.pageNext"]'); await settle(); expect(at() !== was, 'the arrow of the status bar does not turn the page');
    press('[data-panel-open="left:pages"]'); await settle();
    const cards = () => [...document.querySelectorAll('#left-panel .dg-page-card')];
    expect(cards().length === e.drawing.pages.length, `${cards().length} cards`);
    const [first, second] = e.drawing.pages.map((x) => x.id); const data = new DataTransfer();
    cards()[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
    cards()[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); await settle();
    expect(e.drawing.pages[0].id === second && e.drawing.pages[1].id === first, 'dragging a card does not move the page');
    cards()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 300 }));
    const menu = await until(() => document.querySelector('.popup-menu'), 2000, 'the page menu');
    expect(e.page().id === second && menu.querySelectorAll('.menu-item').length >= 6, 'the menu of the page');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle();
  }, WEB);
  add('diagram arrange', 'dia.fishbone', 'a mind map becomes a cause and effect diagram', async () => { const e = await drawing(''); app().kinds.diagram.addDrawing(e, await made('mind')); await settle(); e.select([]); await changes('dia.fishbone'); });
  add('diagram arrange', 'dia.lock', 'a locked shape does not move', async () => { await drawing('one'); await pickBoxes(1); await exec('dia.lock'); expect(ed().boxes[0].locked?.move, 'not locked'); await exec('dia.lock'); expect(!ed().boxes[0].locked?.move, 'still locked'); });

  // ───────────────────────── design, data, pages, view
  add('diagram design', 'dia.design', 'its menu changes the colours of the whole drawing', async () => { const e = await drawing(); const was = e.drawing.design; await menuNth('dia.design', 3); expect(e.drawing.design !== was, () => e.drawing.design); }, WEB);
  add('diagram design', 'dia.variant', 'the next set of colours of the design', async () => { await drawing(); await changes('dia.variant'); });
  add('diagram design', 'dia.pageColor', 'its menu colours the page', async () => { const e = await drawing(); await menuNth('dia.pageColor', 6); expect(e.page().color, 'no colour'); }, WEB);
  for (const id of ['dia.lineJumps', 'dia.avoidShapes', 'dia.glue', 'dia.dataGraphics']) add('diagram design', id, 'goes off and on', async () => { await drawing(); await flips(id, () => Boolean(app().commands[id].checked())); });
  add('diagram data', 'dia.showData', 'the data of the shape are seen beside it', async () => { await drawing('one'); await pickBoxes(1); await exec('dia.showData'); expect(ed().boxes[0].showData, 'not shown'); });
  add('diagram data', 'dia.linkData', 'rows of a table become the data of the shapes with their names', async () => {
    await drawing('Ann\nBob');
    const done = exec('dia.linkData'); const box = await dialogBox(); box.querySelector('[data-o="text"]').value = 'Name,Phone\nAnn,100\nBob,200'; press(box, 'ok'); await done;
    expect(JSON.stringify(boxes().map((s) => s.data)).includes('200'), () => JSON.stringify(boxes().map((s) => s.data)));
  }, WEB);
  add('diagram data', 'dia.newLayer', 'a new layer with the shapes selected', async () => { const e = await drawing(); await pickBoxes(1); const n = e.page().layers.length; await exec('dia.newLayer'); expect(e.page().layers.length === n + 1, 'no layer'); });
  const pages = () => ed().drawing.pages;
  add('diagram pages', 'dia.pageNew', 'an empty page after this one', async () => { await drawing(); await exec('dia.pageNew'); expect(pages().length === 2 && !shapes().length, () => `${pages().length}`); });
  add('diagram pages', 'dia.backgroundNew', 'a background page', async () => { await drawing(); await exec('dia.backgroundNew'); expect(pages().some((p) => p.background), 'none'); });
  add('diagram pages', 'dia.pageDuplicate', 'the page once more', async () => { await drawing(); const n = shapes().length; await exec('dia.pageDuplicate'); expect(pages().length === 2 && shapes().length === n, 'not the same shapes'); });
  add('diagram pages', 'dia.pageDelete', 'the page is gone; Undo brings it back', async () => {
    await drawing(); await exec('dia.pageDuplicate');
    const done = exec('dia.pageDelete');
    const box = await Promise.race([done.then(() => null), until(() => document.querySelector('.dialog-overlay .popup'), 1500, 'x').catch(() => null)]);
    if (box) press(box, 'yes');
    await done; expect(pages().length === 1, () => `${pages().length} pages`); await exec('undo'); expect(pages().length === 2, 'not back');
  }, WEB);
  add('diagram pages', 'dia.pageRename', 'the page has the name typed', async () => { await drawing(); const done = exec('dia.pageRename'); const box = await dialogBox(); const f = box.querySelector('input'); f.value = 'Plan'; f.dispatchEvent(new Event('input', { bubbles: true })); press(box, 'ok'); await done; expect(ed().page().name === 'Plan', () => ed().page().name); }, WEB);
  const two = async () => { const e = await drawing(); await exec('dia.pageNew'); return e; };
  add('diagram pages', 'dia.pageLeft', 'the page goes one place to the front', async () => { await two(); const p = ed().page().id; await exec('dia.pageLeft'); expect(pages()[0].id === p, 'not first'); });
  add('diagram pages', 'dia.pageRight', 'the page goes one place back', async () => { await two(); await exec('dia.pagePrev'); const p = ed().page().id; await exec('dia.pageRight'); expect(pages()[1].id === p, 'not second'); });
  add('diagram pages', 'dia.pagePrev', 'shows the page before', async () => { await two(); await exec('dia.pagePrev'); expect(ed().page() === pages()[0], 'another page'); });
  add('diagram pages', 'dia.pageNext', 'shows the page after', async () => { await two(); await exec('dia.pagePrev'); await exec('dia.pageNext'); expect(ed().page() === pages()[1], 'another page'); });
  add('diagram pages', 'dia.pageSetup', 'the paper and the size of the page in the right panel', async () => { await drawing(); await exec('dia.pageSetup'); expect(app().panelState && document.querySelector('#right-panel select'), 'no fields'); });
  add('diagram pages', 'dia.autoSize', 'the page grows with the drawing, or not', async () => { await drawing(); await flips('dia.autoSize', () => Boolean(ed().page().autoSize)); });
  add('diagram pages', 'dia.fitToDrawing', 'the page is as large as what is on it', async () => { await drawing('one'); await changes('dia.fitToDrawing'); });
  add('diagram view', 'dia.fitHeight', 'the page fits the height', async () => { const e = await drawing(); await exec('zoom100'); const was = e.zoom ?? e.view.zoom; await exec('dia.fitHeight'); expect((e.zoom ?? e.view.zoom) !== was, 'the zoom stays'); });
  add('diagram view', 'dia.zoomSelection', 'the shapes selected fill the window', async () => { const e = await drawing(); await exec('fitPage'); await pickBoxes(1); const was = e.zoom ?? e.view.zoom; await exec('dia.zoomSelection'); expect((e.zoom ?? e.view.zoom) > was, 'not nearer'); });
  for (const id of ['rulers', 'grid', 'guides', 'pageBreaks', 'connectionPoints', 'minimap', 'snapGrid', 'smartGuides', 'autoConnect']) add('diagram view', `dia.${id}`, 'goes off and on', async () => { await drawing('one'); await flips(`dia.${id}`, () => Boolean(app().commands[`dia.${id}`].checked())); });
  add('diagram view', 'dia.present', 'the pages over the whole window; Esc comes back', async () => { await drawing(); await exec('dia.present'); const el = await until(() => document.querySelector('.dg-present'), 2000, 'the pages'); expect(el.querySelector('svg'), 'no drawing'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => !document.querySelector('.dg-present'), 2000, 'the way back'); });

  // ───────────────────────── to and from the other editors
  const elsewhere = (id, type, seen) => add('diagram exchange', id, 'every page in a new document of that editor', async () => {
    await drawing(); await exec(id);
    await until(() => { const d = app().activeDoc(); return d && (d.editor ? d.type : 'word') === type; }, 10000, 'the new document');
    await settle(); await seen(); await closeOffice();
  });
  elsewhere('dia.toWord', 'word', () => until(() => app().view().body.querySelector('img'), 4000, 'the drawing'));
  elsewhere('dia.toSheet', 'sheet', () => expect(JSON.stringify(app().activeEditor('sheet').sheet).includes('two') || app().activeEditor('sheet').cell(2, 2)?.d === 'two', 'no words of the shapes'));
  elsewhere('dia.toSlides', 'slide', () => expect(JSON.stringify(app().activeEditor('slide').pres.slides).includes('two'), 'no shapes with their words'));
  elsewhere('dia.toPdf', 'pdf', () => expect(app().activeEditor('pdf').doc.pages.length === 1, 'not one page'));

  const PDF = { values: { from: 'blank', paper: 'a4', landscape: false, pages: 1 } };
  const HOSTS = ['word', 'sheet', 'slide', 'pdf'];
  async function host(type) {
    if (type === 'word') { await word('<p>Before</p><p>After</p>'); return app().activeDoc(); }
    await closeOffice(); await app().newOffice(type, type === 'pdf' ? PDF : {});
    await until(() => app().activeDoc()?.type === type, 6000, `the ${type} editor`); await settle();
    return app().activeDoc();
  }
  /** Picks the diagram of the document. */
  async function pick(type) {
    if (type === 'word') app().view().selectObject(await until(() => app().view().body.querySelector('img'), 4000, 'the picture'));
    if (type === 'sheet') { const e = app().activeEditor('sheet'); await until(() => e.sheet.images?.length, 4000, 'the picture'); e.shapes.select([e.sheet.images.at(-1).id]); }
    if (type === 'slide') { const e = app().activeEditor('slide'); e.select([e.slide.elements.filter((x) => x.type === 'image').at(-1).id]); }
    if (type === 'pdf') { const e = app().activeEditor('pdf'); await e.loadAllAnnots(); e.selectAnnot(e.allAnnots().find((a) => a.diagram)); }
    await settle();
    expect((await mod('/src/diagram/embed.js')).pickedDiagram(), `${type}: what is picked is no diagram`);
  }
  const put = async (text = 'one\ntwo') => { await exec('diagram.make.flow', { values: { drawing: await made('flow', text) } }); await sleep(150); };
  add('diagram inside', 'diagram.edit', 'in a document, workbook, presentation and PDF: opens in a tab, and Save puts the changed diagram back in its place', async () => {
    for (const type of HOSTS) {
      const doc = await host(type);
      await put(); await pick(type);
      await exec('diagram.edit');
      const e = await until(ed, 4000, `${type}: the diagram's tab`);
      expect(boxes().length === 2 && e.link?.name === doc.name, () => `${type}: ${boxes().length} shapes`);
      e.setShapeText(boxes()[0].id, 'changed');
      expect(await app().saveDocument(app().activeDoc()), `${type}: not saved`);
      expect(!e.dirty, `${type}: still changed after Save`);
      await exec('dia.done');
      await until(() => app().activeDoc() === doc, 4000, `${type}: the document in front again`);
      await pick(type);
      await exec('diagram.edit');
      await until(() => ed() && boxes().some((s) => s.text === 'changed'), 4000, `${type}: the change in the document`);
      await app().closeDocument(app().activeDoc(), { force: true });
    }
    await closeOffice();
  });
  add('diagram inside', 'dia.done', 'a new diagram goes into the document it was begun from', async () => {
    const doc = await host('word');
    await exec('diagram.new'); await until(ed, 4000, 'the diagram editor');
    app().kinds.diagram.addDrawing(ed(), await made('flow', 'a\nb')); await settle();
    await exec('dia.done');
    await until(() => app().activeDoc() === doc && app().view().body.querySelector('img'), 5000, 'the diagram in the document');
  });
  add('diagram inside', 'diagram.new', 'opens an empty diagram tied to the document; the right panel offers its commands afterwards', async () => {
    await host('word'); await exec('diagram.new');
    expect(ed()?.link && !shapes().length, 'not empty or not tied');
    await app().closeDocument(app().activeDoc(), { force: true });
    await put(); await pick('word');
    expect(document.querySelector('#right-panel [data-command="diagram.edit"]'), 'no button to edit it');
  });
  add('diagram inside', 'diagram.open', 'opens a copy as a document of its own', async () => { await host('slide'); await put(); await pick('slide'); await exec('diagram.open'); expect(ed() && !ed().link && boxes().length === 2, 'no copy of its own'); await closeOffice(); });
  add('diagram inside', 'diagram.examples', 'an example of the gallery goes into the document', async () => { await host('word'); await throughGallery('diagram.examples', () => until(() => app().view().body.querySelector('img'), 5000, 'the example')); }, WEB);
  add('diagram inside', 'diagram.fromSelection', 'the list selected becomes the text of the diagram', async () => {
    const v = await word('<ul><li>Top<ul><li>First</li><li>Second</li></ul></li></ul>');
    const r = document.createRange(); r.selectNodeContents(v.body); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const done = exec('diagram.fromSelection');
    const box = await dialogBox();
    expect(box.querySelector('textarea').value.trim() === 'Top\n  First\n  Second', () => JSON.stringify(box.querySelector('textarea').value));
    press(box, 'ok'); await done;
    await until(() => v.body.querySelector('img'), 4000, 'the diagram');
  }, WEB);
  add('diagram inside', 'diagram.toShapes', 'on a slide and a sheet the diagram becomes shapes', async () => {
    await host('slide'); await put(); await pick('slide'); await exec('diagram.toShapes');
    const text = JSON.stringify(app().activeEditor('slide').slide.elements); expect(text.includes('"one"') && text.includes('"two"') && !text.includes('data:image/png'), 'not shapes with their words');
    await host('sheet'); await put(); await pick('sheet'); await exec('diagram.toShapes');
    const { sheet } = app().activeEditor('sheet'); expect(JSON.stringify(sheet.shapes ?? []).includes('"two"') && !(sheet.images ?? []).length, 'no shapes on the sheet');
    await closeOffice();
  });
  add('diagram inside', 'diagram.edit', 'every file format keeps the diagram inside the document', async () => {
    const { isDiagramPicture } = await mod('/src/diagram/picture.js');
    const kept = (x) => (JSON.stringify(x).match(/data:image\/png;base64,[A-Za-z0-9+/=]+/g) ?? []).some(isDiagramPicture);
    const bad = [];
    await host('word'); await put();
    const model = await app().modelOf(app().activeDoc());
    for (const format of ['odocx', 'docx', 'doc', 'odt', 'hwpx', 'hwp', 'rtf']) if (!kept(await core('import', { name: `a.${format}`, data: await core('export', { doc: model, format }) }))) bad.push(format);
    await host('sheet'); await put();
    for (const format of ['xlsx', 'ods', 'xls']) { const book = await core('sheet.open', { name: `a.${format}`, data: await app().activeEditor('sheet').bytes(format) }); if (!kept(book)) bad.push(format); await core('sheet.close', { id: book.id }); }
    await host('slide'); await put();
    for (const format of ['pptx', 'odp', 'ppt']) if (!kept(await core('slide.import', { name: `a.${format}`, data: await app().activeEditor('slide').bytes(format) }))) bad.push(format);
    await host('pdf'); await put();
    const pdf = await core('pdf.open', { name: 'a.pdf', data: await app().activeEditor('pdf').bytes('pdf') });
    if (!JSON.stringify(await core('pdf.annots', { id: pdf.id, page: 0 })).includes('"diagram":true')) bad.push('pdf');
    await core('pdf.close', { id: pdf.id });
    expect(!bad.length, () => `lost in ${bad.join(', ')}`);
    await closeOffice();
  });

  // ───────────────────────── files
  add('diagram files', 'newDiagram', 'an empty diagram of its own', async () => { await closeOffice(); await exec('newDiagram'); expect(ed() && !shapes().length && !ed().link, 'no empty diagram'); });
  add('diagram files', 'newDiagramExample', 'a new diagram from an example of the gallery', async () => { await closeOffice(); await throughGallery('newDiagramExample', () => until(() => ed() && shapes().length > 4, 4000, 'the example')); }, WEB);
  add('diagram files', 'newDiagram', 'reads back what it writes: .mdg, .vsdx; writes SVG, PNG, JPG, web page', async () => {
    const e = await drawing('one\ntwo?\n  yes: three\n  no: four');
    const F = await mod('/src/diagram/files.js');
    for (const format of ['mdg', 'vsdx']) {
      const back = await F.openDiagram(`a.${format}`, await F.writeDiagram(e, format));
      const text = back.pages[0].shapes.map((s) => s.text).join('|');
      expect(['one', 'two?', 'three', 'four'].every((x) => text.includes(x)) && back.pages[0].shapes.filter((s) => s.type === 'connector').length === lines().length, () => `${format}: ${text}`);
    }
    const head = { svg: 'PHN2Zy', png: 'iVBOR', jpg: '/9j/', html: 'PCFkb2' };
    for (const [format, start] of Object.entries(head)) { const data = await F.writeDiagram(e, format); expect(data.startsWith(start) || (format === 'svg' && data.startsWith('PD94')), () => `${format}: ${data.slice(0, 12)}`); }
  });
  add('diagram files', 'newDiagram', 'becomes a document, workbook, presentation and PDF through the converter', async () => {
    const e = await drawing('one\ntwo');
    const F = await mod('/src/diagram/files.js'); const C = await mod('/src/suite/convert.js');
    const data = await F.writeDiagram(e, 'mdg');
    for (const ext of ['pdf', 'docx', 'odt', 'hwpx', 'xlsx', 'ods', 'csv', 'pptx', 'odp', 'svg', 'vsdx']) expect((await C.convertBytes('a.mdg', data, ext))?.length > 40, `nothing as ${ext}`);
  });
  add('diagram files', 'newDiagram', 'the start page has as many diagram examples as workbooks and presentations; each has a picture and opens', async () => {
    await closeOffice();
    app().showStartPage(); await until(() => document.querySelector('.start-card-diagramExamples'), 4000, 'the card');
    const count = (id) => document.querySelectorAll(`.start-card-${id} .template-tile`).length;
    expect(count('diagramExamples') === count('sheetTemplates') && count('diagramExamples') === count('slideTemplates'), () => `${count('diagramExamples')}, ${count('sheetTemplates')}, ${count('slideTemplates')}`);
    const thumbs = [...document.querySelectorAll('[data-diagram-thumb]')];
    await until(() => thumbs.every((i) => i.naturalWidth > 0), 15000, 'the pictures');
    document.querySelector('.start-card-diagramExamples .template-tile').click();
    await until(() => ed() && shapes().length > 3, 6000, 'the example in the editor');
    await until(() => !app().transitionRunning(), 4000, 'the change of the screen');
    await closeOffice();
  });
  add('diagram files', 'newDiagram', 'all examples of the gallery can be drawn', async () => {
    const g = await mod('/src/diagram/gallery.js'); const { SAMPLE_GROUPS } = await mod('/src/diagram/core/sample-names.js');
    const bad = [];
    for (const { id } of SAMPLE_GROUPS.flatMap((x) => x.items)) { const d = await g.buildExample(id).catch((error) => ({ error })); if (d.error || !d.pages[0].shapes.length) bad.push(id); }
    expect(!bad.length, () => bad.join(', '));
  });

  // ───────────────────────── any file into any editor
  const b64 = (text) => { let s = ''; for (const b of new TextEncoder().encode(text)) s += String.fromCharCode(b); return btoa(s); };
  let files = null;
  async function samples() {
    if (files) return files;
    const { convertBytes } = await mod('/src/suite/convert.js'); const F = await mod('/src/diagram/files.js');
    const html = b64('<h1>Report</h1><h2>Part</h2><p>First words.</p><table><tr><td>Name</td><td>Value</td></tr><tr><td>a</td><td>10</td></tr></table>');
    const d = await made('org');
    files = {
      word: { name: 'report.docx', data: await convertBytes('a.html', html, 'docx') }, sheet: { name: 'staff.xlsx', data: await convertBytes('a.csv', b64('Name,Title,Manager\nAnn,CEO,\nBob,CTO,Ann\n'), 'xlsx') },
      slide: { name: 'talk.pptx', data: await convertBytes('a.html', html, 'pptx') }, pdf: { name: 'paper.pdf', data: await convertBytes('a.html', html, 'pdf') },
      diagram: { name: 'chart.mdg', data: await F.writeDiagram({ drawing: d, page: () => d.pages[0] }, 'mdg') }, picture: { name: 'square.png', data: await new Promise((r) => { pngFile().then((f) => { const reader = new FileReader(); reader.onload = () => r(reader.result.split(',')[1]); reader.readAsDataURL(f); }); }) },
      markdown: { name: 'notes.md', data: b64('# Report\n\n## Part\n\nFirst words.\n\n| Name | Value |\n|---|--:|\n| a | 10 |\n') },
      latex: { name: 'paper.tex', data: b64('\\documentclass{article}\n\\begin{document}\n\\section{Report}\nFirst words.\n\n\\begin{tabular}{lr}Name & Value \\\\ a & 10\\end{tabular}\n\\end{document}\n') },
    };
    return files;
  }
  const looks = {
    word: () => app().view().body.innerHTML,
    sheet: () => { const e = app().activeEditor('sheet'); return JSON.stringify([e.book.sheets.length, e.sheet.images?.length, e.sheet.shapes?.length, e.cell(0, 0)?.d]); },
    slide: () => { const e = app().activeEditor('slide'); return JSON.stringify(e.pres.slides).length; },
    pdf: () => { const e = app().activeEditor('pdf'); return `${e.doc.pages.length} ${e.editCount ?? 0} ${e.dirty}`; },
    diagram: () => state(),
    markdown: () => app().activeEditor('markdown').text,
    latex: () => app().activeEditor('latex').text,
  };
  for (const type of [...HOSTS, 'diagram', 'markdown', 'latex']) add('diagram exchange', 'insertFromFile', `every kind of file goes into the ${type} editor, in each of its ways`, async () => {
    const list = await samples(); const { WAYS } = await mod('/src/suite/interchange.js');
    const bad = [];
    for (const [kind, ways] of Object.entries(WAYS[type])) for (const way of ways) {
      if (type === 'diagram') await drawing(''); else await host(type);
      const before = looks[type]();
      const ok = await app().commands.insertFromFile.run({ values: { file: list[kind], way } }).catch((error) => { bad.push(`${kind} as ${way}: ${error.message ?? error}`); return true; });
      await settle();
      if (!ok || looks[type]() === before) bad.push(`${kind} as ${way}: nothing came in`);
    }
    expect(!bad.length, () => bad.join(' | '));
    await closeOffice();
  });
  add('diagram exchange', 'insertFromFile', 'asks how when there is more than one way', async () => {
    await host('sheet'); const list = await samples();
    const done = app().commands.insertFromFile.run({ values: { file: list.sheet } });
    const box = await dialogBox('form'); fill(box, { way: 'cells' }); press(box, 'ok'); await done; await settle();
    expect(app().activeEditor('sheet').cell(0, 0)?.d === 'Name' && app().activeEditor('sheet').book.sheets.length === 1, 'not in the cells');
    await closeOffice();
  }, WEB);

  // ───────────────────────── copied here, pasted there
  /** The clipboard of the check: what is written is what the next paste reads. */
  function board() {
    let held = {};
    const kept = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      write: async (items) => { held = {}; for (const it of items) for (const type of it.types) held[type] = await it.getType(type); }, writeText: async (s) => { held = { 'text/plain': new Blob([s], { type: 'text/plain' }) }; },
      readText: async () => held['text/plain']?.text() ?? '', read: async () => [{ types: Object.keys(held), getType: async (type) => held[type] }],
    } });
    return { held: () => held, restore: () => { if (kept) Object.defineProperty(navigator, 'clipboard', kept); else delete navigator.clipboard; } };
  }
  const copies = {
    'a diagram': async () => { await drawing(); await exec('selectAll'); },
    'the shapes of a slide': async () => { await host('slide'); app().activeEditor('slide').insertAll([{ type: 'shape', shape: 'ellipse', x: 50, y: 50, w: 120, h: 60, fill: { type: 'solid', color: '#ff0000' }, text: { paragraphs: [{ runs: [{ text: 'one' }] }] } }]); await settle(); },
    'the cells of a sheet': async () => { await host('sheet'); await app().activeEditor('sheet').pasteText('', '<table><tr><td>one</td><td>2</td></tr><tr><td>three</td><td>4</td></tr></table>'); await settle(); },
    'a diagram in a document': async () => { await host('word'); await put(); await pick('word'); },
    'a diagram in a PDF': async () => { await host('pdf'); await put(); await pick('pdf'); },
  };
  const targets = {
    word: () => /<img|<table/.test(app().view().body.innerHTML), sheet: () => { const e = app().activeEditor('sheet'); return Boolean(e.sheet.images?.length || e.sheet.shapes?.length || e.cell(0, 0)?.d === 'one'); },
    slide: () => app().activeEditor('slide').slide.elements.some((x) => ['image', 'table', 'shape', 'group'].includes(x.type)), pdf: () => app().activeEditor('pdf').dirty, diagram: () => shapes().length > 0,
  };
  for (const [what, copy] of Object.entries(copies)) add('diagram exchange', 'copy', `${what} pastes into every editor`, async () => {
    const b = board(); const bad = [];
    try {
      await copy(); await exec('copy'); await until(() => Object.keys(b.held()).length, 4000, 'what was copied');
      const from = app().activeDoc().editor ? app().activeDoc().type : 'word';
      for (const to of [...HOSTS, 'diagram']) {
        if (to === from) continue;
        if (to === 'diagram') await drawing(''); else await host(to);
        await app().commands.paste.run();
        await until(targets[to], 4000, 'it').catch(() => bad.push(`${from} → ${to}`));
        if (what.startsWith('a diagram') && to === 'diagram' && !boxes().some((s) => s.text === 'one')) bad.push('its shapes in a diagram');
      }
    } finally { b.restore(); }
    expect(!bad.length, () => `did not arrive: ${bad.join(', ')}`);
    await closeOffice();
  }, WEB);

  // ───────────────────────── the shared tools with a diagram
  const ai = async (id, prompt) => {
    app().updateSettings({ aiKind: 'local', aiUrl: `${String(globalThis.__fakeServer).replace(/\/?$/, '/')}__fake/ai`, aiModel: 'fake-model' }, { quiet: true });
    const x = app().extras.ai; if (prompt !== undefined) x.ai.prompt = prompt;
    await exec(id); await until(() => !x.ai.busy, 10000, 'the answer'); expect(!x.ai.error && x.ai.answer, () => x.ai.error || 'no answer');
    expect(await x.insertAnswer(), 'nothing was put in'); await settle();
  };
  add('ai', 'ai.diagramFromTopic', 'an outline of the model becomes a diagram, in the drawing and in a document', async () => {
    await drawing(''); await ai('ai.diagramFromTopic', 'a company'); expect(boxes().some((s) => s.text === 'Fake CEO') && lines().length === 2, () => boxes().map((s) => s.text).join());
    await host('word'); await ai('ai.diagramFromTopic', 'a company'); await until(() => app().view().body.querySelector('img'), 4000, 'the diagram in the document');
  });
  add('ai', 'ai.explainDiagram', 'explains the drawing in a new document', async () => { await drawing(); await ai('ai.explainDiagram'); await until(() => !app().activeDoc().editor && app().view().body.textContent.includes('Fake'), 4000, 'the explanation'); await closeOffice(); });
  add('diagram files', 'app.compare', 'two versions of a diagram: what is new, gone and changed', async () => {
    const e = await drawing(); const F = await mod('/src/diagram/files.js'); const data = await F.writeDiagram(e, 'mdg');
    e.setShapeText(boxes()[0].id, 'first'); await exec('dia.pageNew'); await ed().insertBlocks([{ type: 'text', runs: [{ text: 'more' }] }]);
    const { compareFiles } = await mod('/src/suite/compare.js');
    const { changes: list } = await compareFiles({ name: 'old.mdg', data });
    expect(list.some((c) => c.kind === 'changed' && c.after === 'first') && list.some((c) => c.kind === 'pageAdded'), () => JSON.stringify(list));
    await closeOffice();
  });
  return out;
}
