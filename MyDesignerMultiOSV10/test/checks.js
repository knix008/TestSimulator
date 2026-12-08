// The checks `cargo xtask test` runs inside the app: in a headless browser (gui) and inside the built
// desktop app (desktop). The runner calls run(i) for every check, one at a time, in order.
// Each check is "group › name" and an async function that throws with a one-line reason on failure.
// Modules of the app are loaded from the page's own origin (the desktop app has no test/ folder:
// the runner injects this file as a blob module there).

const mod = (path) => import(new URL(path, location.origin).href);
const app = () => globalThis.__mydesigner;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DESKTOP = Boolean(globalThis.window?.__TAURI_INTERNALS__);
const WEB = { web: true };

function expect(cond, message) {
  if (!cond) throw new Error(typeof message === 'function' ? message() : message);
}

async function until(fn, ms = 5000, what = 'a condition') {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(40);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const settle = async () => { await sleep(60); await frames(); };

// ─────────────────────────────────────────────────────────────────── helpers

/** A new empty design on screen (Instagram post, 1080 × 1080). */
async function fresh(preset = 'instagramPost') {
  const a = app();
  a.stopTutorial?.();
  document.querySelector('.presenter') && a.state.presenter?.end?.();
  // What earlier checks changed counts as saved: closing it does not ask, and few designs stay open.
  for (const doc of a.state.docs) doc.savedSerial = doc.history.at;
  while (a.state.docs.length > 2) await a.commands.closeTab.run();
  await a.newDesign({ preset });
  await until(() => !a.transitionRunning() && a.view() && !document.querySelector('#main-view').hidden, 6000, 'the editor');
  await settle();
  return a.view();
}

const els = () => app().view().page.elements;
const selected = () => app().api.selected();
const last = () => els()[els().length - 1];

/** Adds an item as the library does and returns the new element(s). */
async function add(item) {
  const before = new Set(els().map((el) => el.id));
  await app().addItem(item);
  await settle();
  const added = els().filter((el) => !before.has(el.id));
  expect(added.length, () => `${JSON.stringify(item)} added nothing`);
  return added.length === 1 ? added[0] : added;
}

function select(...list) {
  app().view().select(list.map((el) => el.id));
}

/** Runs a command as the menus do, but waits for it (and fails when it is disabled or throws). */
async function exec(id, anchor) {
  const command = app().commands[id];
  expect(command, `no command ${id}`);
  expect(!command.enabled || command.enabled(), `${id} is disabled`);
  await command.run(anchor);
  await settle();
}

const dialogBox = (id) => until(() => document.querySelector(`.dialog-overlay .popup${id ? `[data-dialog="${id}"]` : ''}`), 4000, `the ${id ?? ''} dialog`);
const press = (box, button) => box.querySelector(`[data-dialog-button="${button}"]`).click();
const noDialog = () => until(() => !document.querySelector('.dialog-overlay .popup'), 4000, 'the dialog to close');
function fill(box, values) {
  for (const [key, value] of Object.entries(values)) {
    const el = box.querySelector(`[data-field="${key}"]`);
    expect(el, `no field ${key}`);
    if (el.type === 'checkbox') el.checked = Boolean(value); else el.value = String(value);
  }
}
/** Answers a form the command opens: fills it and presses OK, then waits for the command. */
async function withForm(id, values) {
  const done = exec(id);
  const box = await dialogBox('form');
  fill(box, values);
  press(box, 'ok');
  await done;
}
const menuItem = (label) => until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.querySelector('.menu-label')?.textContent.trim() === label), 3000, `the menu item "${label}"`);
const closeMenus = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const tr = async (key, params) => (await mod('/src/i18n.js')).t(key, params);

/** Downloads the web build makes (an <a download> clicked): [{ name, bytes }]. */
function catchDownloads() {
  const original = HTMLAnchorElement.prototype.click;
  const files = [];
  const pending = [];
  HTMLAnchorElement.prototype.click = function click() {
    if (!this.download) return original.call(this);
    const name = this.download;
    pending.push(fetch(this.href).then((r) => r.arrayBuffer()).then((b) => files.push({ name, bytes: new Uint8Array(b) })));
    return undefined;
  };
  return { files, settled: () => Promise.all(pending), restore: () => { HTMLAnchorElement.prototype.click = original; } };
}
/** The save picker replaced: what is "saved" is kept here. */
function fakeSave() {
  const saved = [];
  globalThis.showSaveFilePicker = async (options) => {
    const file = { name: options.suggestedName, chunks: [] };
    saved.push(file);
    return { name: file.name, kind: 'file', createWritable: async () => ({ write: async (chunk) => { file.chunks.push(chunk); }, close: async () => {} }), getFile: async () => new File(file.chunks, file.name) };
  };
  const bytes = (file) => new Uint8Array(file.chunks.flatMap((c) => [...(c instanceof Uint8Array ? c : new Uint8Array(c))]));
  return { saved, bytes, restore: () => { delete globalThis.showSaveFilePicker; } };
}
/** The next file chooser gets these files. */
function fakeOpen(files) {
  const original = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click() {
    if (this.type !== 'file') return original.call(this);
    HTMLInputElement.prototype.click = original;
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    this.files = transfer.files;
    this.dispatchEvent(new Event('change'));
    return undefined;
  };
}
/** The clipboard holds `text` or a picture for the next read. */
function fakeClipboard({ text = '', png = null } = {}) {
  const c = navigator.clipboard;
  c.read = async () => [png ? { types: ['image/png'], getType: async () => png } : { types: ['text/plain'], getType: async () => new Blob([text], { type: 'text/plain' }) }];
  c.readText = async () => text;
  c.writeText = async (value) => { text = value; };
  return () => { delete c.read; delete c.readText; delete c.writeText; };
}
async function pngBlob(w = 40, h = 30, color = '#2f5496') {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, w, h);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
const pngFile = async (name = 'square.png') => new File([await pngBlob()], name, { type: 'image/png' });
const head = (bytes, n = 8) => String.fromCharCode(...bytes.slice(0, n));

/** The client point of page coordinates (x, y) on the active page. */
function at(x, y) {
  const v = app().view();
  const box = v.pageBox(v.current).getBoundingClientRect();
  return { clientX: box.left + x * v.zoom, clientY: box.top + y * v.zoom };
}
/** A pointer press, moves and release, as a mouse would send them. */
async function drag(from, to, { target = null, steps = 6, shift = false, alt = false } = {}) {
  const v = app().view();
  const start = at(from.x, from.y);
  const end = at(to.x, to.y);
  const el = target ?? document.elementFromPoint(start.clientX, start.clientY) ?? v.pageBox(v.current).querySelector('.page-overlay');
  const base = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, shiftKey: shift, altKey: alt, pressure: 0.5 };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...base, ...start }));
  for (let i = 1; i <= steps; i += 1) {
    const k = i / steps;
    globalThis.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: start.clientX + (end.clientX - start.clientX) * k, clientY: start.clientY + (end.clientY - start.clientY) * k }));
    await frames();
  }
  globalThis.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, ...end }));
  await settle();
}
const click = (x, y) => drag({ x, y }, { x, y }, { steps: 1 });

const rightPanel = () => document.querySelector('#right-panel');
const leftPanel = () => document.querySelector('#left-panel');
async function rightTab(id) { app().updateSettings({ rightOpen: true, rightTab: id }, { quiet: true }); await settle(); }
async function leftTab(id) { app().updateSettings({ leftOpen: true, leftTab: id }, { quiet: true }); await settle(); }
async function action(name) {
  const button = await until(() => rightPanel().querySelector(`[data-action="${name}"]`), 3000, `the action ${name}`);
  button.click();
  await settle();
}

// ─────────────────────────────────────────────────────────────────── the checks

const checks = [
  ['start page › boots with its cards, the sizes, the templates and the lessons', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await until(() => !a.transitionRunning() && !document.querySelector('#start-page').hidden, 6000, 'the start page');
    await until(() => document.querySelector('#start-page [data-start="preset"]') && document.querySelector('#start-page [data-start="template"]'), 8000, 'the sizes and templates');
    expect(document.querySelectorAll('#start-page [data-start="preset"]').length >= 30, 'fewer than 30 sizes');
    expect(document.querySelectorAll('#start-page [data-start="template"]').length >= 20, 'fewer than 20 templates');
    expect(document.querySelectorAll('#start-page [data-start="lesson"]').length === 5, 'not 5 lessons');
  }],
  ['start page › every moving background (a design tool at work) draws in the theme without errors', async () => {
    const { AnimatedBackground, ANIMATION_KINDS } = await import(new URL('/src/ui/background.js', location.origin).href);
    expect(ANIMATION_KINDS.length === 24, `${ANIMATION_KINDS.length} backgrounds`);
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-9999px;width:320px;height:200px';
    document.body.append(canvas);
    try {
      const bad = [];
      for (const kind of ANIMATION_KINDS) {
        const bg = new AnimatedBackground(canvas, { kind, vivid: true, colors: () => ({ bg: '#f6f7fb', accent: '#4f46e5', text: '#1f2430', dark: false, danger: '#e5484d' }) });
        canvas.width = 320; canvas.height = 200;
        try {
          bg.time = 5; bg.draw();
          const data = canvas.getContext('2d').getImageData(0, 0, 320, 200).data;
          let differ = 0;
          for (let i = 0; i < data.length; i += 4 * 37) if (Math.abs(data[i] - 0xf6) + Math.abs(data[i + 1] - 0xf7) + Math.abs(data[i + 2] - 0xfb) > 12) differ += 1;
          if (differ < 20) bad.push(`${kind} draws nothing`);
          const name = await tr(`animation.${kind}`);
          if (!name || name === `animation.${kind}`) bad.push(`${kind} has no name`);
        } catch (e) { bad.push(`${kind}: ${e.message}`); }
        bg.destroy();
      }
      expect(!bad.length, () => bad.join('; '));
    } finally { canvas.remove(); }
  }],
  ['start page › a size tile opens a new design of that size', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await until(() => !a.transitionRunning(), 6000, 'the start page');
    const tile = await until(() => document.querySelector('#start-page [data-start="preset"][data-value="story"]'), 4000, 'the story tile');
    tile.click();
    await until(() => !a.transitionRunning() && a.design()?.preset === 'story', 6000, 'the story design');
    expect(a.design().width === 1080 && a.design().height === 1920, () => `${a.design().width} × ${a.design().height}`);
  }],
  ['start page › a template card opens the template with its pages', async () => {
    const a = app();
    await a.showStartPage();
    await until(() => !a.transitionRunning(), 6000, 'the start page');
    const card = await until(() => document.querySelector('#start-page [data-start="template"][data-value="pitchDeck"]'), 6000, 'the pitch deck card');
    card.click();
    await until(() => !a.transitionRunning() && a.design()?.pages.length > 1, 6000, 'the template');
    expect(a.design().width === 1920, 'not a 16:9 design');
  }],
  ['templates › every template builds a design with elements on every page', async () => {
    const a = app();
    const native = await mod('/src/platform/native.js');
    expect(a.state.templates.length >= 25, () => `${a.state.templates.length} templates`);
    for (const tpl of a.state.templates) {
      const d = await native.core('template', { id: tpl.id, lang: 'ko' });
      expect(d.pages.length && d.pages.every((p) => p.elements.length), `${tpl.id} has an empty page`);
    }
  }],
  ['templates › the Templates tab adds a template\'s pages to the open design', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    await leftTab('templates');
    const card = await until(() => leftPanel().querySelector('[data-template="quote"]'), 4000, 'a template card');
    card.click();
    await until(() => app().design().pages.length >= 2, 4000, 'the template page after this one');
    expect(app().api.pageIndex() === 1 && app().api.page().elements.length > 1, 'the template page is not shown');
  }],
  ['new design › the dialog makes a custom size in millimetres', async () => {
    const a = app();
    await fresh();
    const done = exec('new');
    const box = await dialogBox('new-design');
    box.querySelector('[data-size="unit"]').value = 'mm';
    box.querySelector('[data-size="unit"]').dispatchEvent(new Event('change', { bubbles: true }));
    box.querySelector('[data-size="w"]').value = '100';
    box.querySelector('[data-size="w"]').dispatchEvent(new Event('input', { bubbles: true }));
    box.querySelector('[data-size="h"]').value = '50';
    box.querySelector('[data-size="h"]').dispatchEvent(new Event('input', { bubbles: true }));
    press(box, 'ok');
    await done;
    await until(() => !a.transitionRunning() && a.design()?.unit === 'mm', 6000, 'the mm design');
    expect(Math.abs(a.design().width - 377.95) < 1 && Math.abs(a.design().height - 188.98) < 1, () => `${a.design().width} × ${a.design().height}`);
  }, WEB],
  ['editing › text: add, change, undo and redo', async () => {
    await fresh();
    const el = await add({ kind: 'text', preset: 'heading' });
    expect(el.type === 'text' && el.text, 'no heading text');
    app().setProp('text', 'Hello 디자인');
    await settle();
    expect(last().text === 'Hello 디자인', 'the text did not change');
    await exec('undo');
    expect(last().text !== 'Hello 디자인', 'undo did not take it back');
    await exec('redo');
    expect(last().text === 'Hello 디자인', 'redo did not put it back');
    expect(app().view().pageBox(0).querySelector('.page-svg').textContent.includes('Hello 디자인'), 'the page does not show the text');
  }],
  ['editing › double-click edits text in place', async () => {
    await fresh();
    const el = await add({ kind: 'text', preset: 'body' });
    const v = app().view();
    v.startTextEdit(el.id);
    const area = await until(() => document.querySelector('.design-view .text-editor'), 2000, 'the text editor');
    area.value = 'Typed in place';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    v.finishTextEdit();
    await settle();
    expect(last().text === 'Typed in place', () => `text is "${last().text}"`);
    expect(!document.querySelector('.design-view .text-editor'), 'the editor stayed');
  }],
  ['mouse › click selects, drag moves, a handle resizes, the round handle rotates', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    app().view().select([]);
    await settle();
    await click(el.x + el.w / 2, el.y + el.h / 2);
    expect(selected()[0]?.id === el.id, 'a click did not select it');
    const x0 = el.x;
    await drag({ x: el.x + el.w / 2, y: el.y + el.h / 2 }, { x: el.x + el.w / 2 + 100, y: el.y + el.h / 2 + 37 });
    expect(Math.abs(last().x - x0 - 100) < 4, () => `moved by ${last().x - x0}`);
    const w0 = last().w;
    const se = document.querySelector('.design-view .sel-handle.h-se');
    expect(se, 'no corner handle');
    await drag({ x: last().x + last().w, y: last().y + last().h }, { x: last().x + last().w + 80, y: last().y + last().h + 80 }, { target: se });
    expect(last().w > w0 + 40, () => `width ${w0} → ${last().w}`);
    const rot = document.querySelector('.design-view .sel-rotate');
    const c = { x: last().x + last().w / 2, y: last().y + last().h / 2 };
    await drag({ x: c.x, y: last().y - 40 }, { x: c.x + 200, y: c.y }, { target: rot });
    expect(Math.abs(last().rot ?? 0) > 10, () => `rotation ${last().rot}`);
  }],
  ['mouse › a marquee selects what it covers; Shift+click adds', async () => {
    await fresh();
    const a1 = await add({ kind: 'shape', shape: 'ellipse' });
    a1.x = 100; a1.y = 100; a1.w = 100; a1.h = 100;
    const a2 = await add({ kind: 'shape', shape: 'star' });
    a2.x = 300; a2.y = 120; a2.w = 100; a2.h = 100;
    const a3 = await add({ kind: 'shape', shape: 'heart' });
    a3.x = 700; a3.y = 700; a3.w = 100; a3.h = 100;
    app().view().refresh();
    app().view().select([]);
    await drag({ x: 50, y: 50 }, { x: 450, y: 260 });
    expect(selected().length === 2, () => `${selected().length} selected`);
    await drag({ x: 750, y: 750 }, { x: 750, y: 750 }, { shift: true, steps: 1 });
    expect(selected().length === 3, () => `${selected().length} selected after Shift+click`);
  }],
  ['mouse › moving snaps to the page centre and shows a guide', async () => {
    await fresh();
    app().updateSettings({ snap: true }, { quiet: true });
    const el = await add({ kind: 'shape', shape: 'rect' });
    el.x = 100; el.y = 100; el.w = 200; el.h = 200; app().view().refresh();
    select(el);
    const v = app().view();
    const start = at(200, 200);
    const target = at(540 - 100 + 100 + 3, 200);
    const box = v.pageBox(0).querySelector('.page-overlay');
    const base = { bubbles: true, pointerId: 9, button: 0, buttons: 1, pointerType: 'mouse' };
    document.elementFromPoint(start.clientX, start.clientY).dispatchEvent(new PointerEvent('pointerdown', { ...base, ...start }));
    for (let i = 1; i <= 6; i += 1) { globalThis.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: start.clientX + (target.clientX - start.clientX) * i / 6, clientY: start.clientY })); await frames(); }
    expect(box.querySelector('.guide.v'), 'no guide while moving');
    globalThis.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, ...target }));
    await settle();
    expect(Math.abs(last().x + last().w / 2 - 540) < 0.5, () => `centre at ${last().x + last().w / 2}`);
  }],
  ['tools › rectangle, ellipse, triangle, star, line, arrow, frame, text and sticky note are drawn by dragging', async () => {
    await fresh();
    const v = app().view();
    const n = els().length;
    for (const [tool, type] of [['shape:rect', 'shape'], ['shape:ellipse', 'shape'], ['shape:triangle', 'shape'], ['shape:star', 'shape'], ['line', 'line'], ['arrow', 'line'], ['frame', 'frame'], ['text', 'text'], ['sticky', 'shape']]) {
      v.select([]);
      v.setTool(tool);
      await drag({ x: 100, y: 100 }, { x: 400, y: 300 });
      expect(last().type === type, () => `${tool} made a ${last().type}`);
      if (tool === 'text') app().view().finishTextEdit();
      if (tool === 'arrow') expect(last().endCap === 'arrow', 'the arrow has no arrow head');
      if (tool.startsWith('shape:')) expect(last().shape === tool.slice(6), () => `drew a ${last().shape}`);
    }
    expect(els().length >= n + 8, () => `${els().length - n} elements drawn`);
  }],
  ['tools › the tool dock in the left panel chooses each tool and shows it on; the side panels start right under the toolbar', async () => {
    const a = app();
    await fresh();
    a.updateSettings({ leftOpen: true, rightOpen: true, leftTab: 'tools' }, { quiet: true });
    await until(() => document.querySelector('#left-panel .tool-dock'), 3000, 'no tool dock');
    expect(document.querySelector('#left-panel .left-titlebar .panel-fold[data-panel-action="closeLeft"]'), 'no fold button in the left title bar');
    const dock = document.querySelector('#left-panel .tool-dock');
    const tools = { toolSelect: 'select', toolHand: 'hand', toolText: 'text', toolSticky: 'sticky', toolRect: 'shape:rect', toolRoundRect: 'shape:roundrect', toolEllipse: 'shape:ellipse', toolTriangle: 'shape:triangle', toolStar: 'shape:star', toolLine: 'line', toolArrow: 'arrow', toolFrame: 'frame', toolDraw: 'draw', toolEraser: 'eraser' };
    for (const [id, tool] of Object.entries(tools)) {
      const button = dock.ownerDocument.querySelector(`#left-panel .tool-dock [data-command="${id}"]`);
      expect(button, `no ${id} in the dock`);
      button.click();
      await until(() => a.api.tool() === tool && document.querySelector(`#left-panel .tool-dock [data-command="${id}"]`)?.classList.contains('active'), 2000, `${id} not on`);
    }
    expect(!document.querySelector('#toolbar [data-command="toolSelect"], #toolbar [data-command="toolRect"]'), 'tools are still on the toolbar');
    const bottom = document.querySelector('#toolbar').getBoundingClientRect().bottom;
    for (const id of ['left-panel', 'right-panel']) {
      const top = document.getElementById(id).getBoundingClientRect().top;
      expect(Math.abs(top - bottom) <= 1.5, () => `${id} starts at ${top}, the toolbar ends at ${bottom}`);
    }
    // Under the tool box: the shapes, lines, frames, icons and emoji by category.
    for (const k of ['shape:basic', 'lines', 'frames']) expect(document.querySelector(`#left-panel .lib-body [data-section-fold="${k}"]`), `no ${k} under the tools`);
    expect(document.querySelector('#left-panel .lib-body [data-section-fold^="icon:"]') && document.querySelector('#left-panel .lib-body [data-section-fold^="emoji:"]'), 'no icons or emoji under the tools');
    // The left panel's own title bar folds the panel and unfolds it again.
    document.querySelector('#left-panel .left-titlebar .panel-fold').click();
    await until(() => !a.state.settings.leftOpen && document.querySelector('#left-panel .left-titlebar .panel-fold[data-panel-action="openLeft"]'), 2000, 'did not fold');
    document.querySelector('#left-panel .left-titlebar .panel-fold').click();
    await until(() => a.state.settings.leftOpen && document.querySelector('#left-panel .tool-dock'), 2000, 'did not unfold');
    a.view().setTool('select');
  }],
  ['tools › the pen draws a stroke and the eraser removes it', async () => {
    await fresh();
    const v = app().view();
    app().api.setTool('draw');
    await drag({ x: 100, y: 500 }, { x: 900, y: 600 }, { steps: 12 });
    const stroke = els().find((el) => el.type === 'draw');
    expect(stroke, 'no stroke');
    expect(stroke.d && stroke.d.length > 20, 'an empty path');
    app().api.setTool('eraser');
    await drag({ x: 500, y: 300 }, { x: 500, y: 800 }, { steps: 12 });
    expect(!els().some((el) => el.type === 'draw'), 'the eraser left the stroke');
    v.setTool('select');
  }],
  ['library › every kind of element can be added', async () => {
    await fresh();
    const kinds = [
      [{ kind: 'shape', shape: 'hexagon' }, 'shape'], [{ kind: 'gradientShape' }, 'shape'], [{ kind: 'line', preset: 4 }, 'line'],
      [{ kind: 'frame', shape: 'heart' }, 'frame'], [{ kind: 'icon', icon: 'rocket' }, 'icon'], [{ kind: 'emoji', char: '🎉' }, 'emoji'],
      [{ kind: 'text', preset: 'quote' }, 'text'], [{ kind: 'table', cols: 4, rows: 3 }, 'table'], [{ kind: 'chart', chart: 'pie' }, 'chart'],
      [{ kind: 'qr' }, 'qr'], [{ kind: 'sticky' }, 'shape'],
    ];
    for (const [item, type] of kinds) {
      const el = await add(item);
      expect(el.type === type, () => `${item.kind} made ${el.type}`);
    }
    const combo = await add({ kind: 'combo', id: 'eventCombo' });
    expect(Array.isArray(combo) && combo.length === 3, 'the event combination is not 3 texts');
    const svg = app().view().pageBox(0);
    expect(svg.querySelectorAll('[data-el]').length >= kinds.length, 'the page does not draw them');
  }],
  ['library › the rail starts with Pages; every category of Elements folds by its title, all fold and unfold at once, and searching opens them', async () => {
    const a = app();
    await fresh();
    const order = [...document.querySelectorAll('#left-panel .rail-tab')].map((b) => b.dataset.leftTab);
    expect(order[0] === 'pages' && order[1] === 'tools' && order[2] === 'elements', () => `rail order ${order.join(',')}`);
    a.updateSettings({ leftOpen: true, leftTab: 'elements', libFolded: [] }, { quiet: true });
    a.state.panelSearch = '';
    await until(() => document.querySelector('#left-panel [data-section-fold="shape:basic"]'), 3000, 'no foldable category');
    const keys = [...document.querySelectorAll('#left-panel [data-section-fold]')].map((b) => b.dataset.sectionFold);
    for (const k of ['shape:basic', 'shape:arrows', 'lines', 'frames', 'tables']) expect(keys.includes(k), `no category ${k}`);
    expect(keys.some((k) => k.startsWith('icon:')) && keys.some((k) => k.startsWith('emoji:')), 'no icon or emoji categories');
    const tilesIn = (k) => document.querySelectorAll(`#left-panel [data-section="${k}"] .lib-tile`).length;
    expect(tilesIn('shape:basic') > 10, 'basic shapes are not shown');
    document.querySelector('#left-panel [data-section-fold="shape:basic"]').click();
    await until(() => tilesIn('shape:basic') === 0 && a.state.settings.libFolded.includes('shape:basic'), 2000, 'did not fold');
    expect(tilesIn('shape:arrows') > 5, 'folding one folded another');
    document.querySelector('#left-panel [data-section-fold="shape:basic"]').click();
    await until(() => tilesIn('shape:basic') > 10, 2000, 'did not unfold');
    document.querySelector('#left-panel [data-fold-all="fold"]').click();
    await until(() => document.querySelectorAll('#left-panel .lib-section.foldable:not(.folded)').length === 0, 2000, 'fold all left some open');
    a.state.panelSearch = 'star';
    a.updateSettings({}, { quiet: true });
    await until(() => document.querySelectorAll('#left-panel .lib-section.foldable:not(.folded) .lib-tile').length > 0, 2000, 'searching did not open the categories');
    a.state.panelSearch = '';
    document.querySelector('#left-panel [data-fold-all="unfold"]').click();
    await until(() => a.state.settings.libFolded.length === 0 && tilesIn('shape:basic') > 10, 2000, 'unfold all');
  }],
  ['library › every shape of every group draws a closed path and goes on the page', async () => {
    await fresh();
    const { SHAPE_GROUPS, SHAPES, shapePath } = await mod('/src/design/shapes.js');
    const ids = [...new Set(Object.values(SHAPE_GROUPS).flat())];
    expect(ids.length >= 80, () => `${ids.length} shapes`);
    for (const id of ids) {
      expect(SHAPES[id], `${id} has no path`);
      const d = shapePath(id, 200, 120);
      expect(/^M/.test(d) && !/NaN|undefined|Infinity/.test(d), `${id}: ${d.slice(0, 40)}`);
    }
    for (const id of ids) await app().addItem({ kind: 'shape', shape: id });
    await settle();
    expect(app().api.count('shape') === ids.length, () => `${app().api.count('shape')} of ${ids.length} on the page`);
    await leftTab('elements');
    expect(leftPanel().querySelectorAll('.lib-tile.shape-tile').length >= ids.length, 'the panel does not list every shape');
  }],
  ['library › each left tab shows its content and the search filters it', async () => {
    await fresh();
    for (const tab of ['templates', 'elements', 'text', 'uploads', 'draw', 'background', 'brand', 'layers', 'pages']) {
      await leftTab(tab);
      expect(leftPanel().querySelector('.lib-body').children.length, `the ${tab} tab is empty`);
    }
    await leftTab('elements');
    const all = leftPanel().querySelectorAll('.lib-tile').length;
    app().state.panelSearch = await tr('shape.heart');
    app().api.renderLeft();
    await settle();
    const some = leftPanel().querySelectorAll('.lib-tile').length;
    expect(some > 0 && some < all, () => `search: ${all} → ${some}`);
    app().state.panelSearch = '';
  }],
  ['library › a tile dropped on the page adds its element there', async () => {
    await fresh();
    await leftTab('elements');
    const tile = leftPanel().querySelector('.lib-tile[data-item]');
    const data = new DataTransfer();
    tile.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data }));
    const p = at(800, 800);
    const target = document.elementFromPoint(p.clientX, p.clientY);
    const n = els().length;
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data, ...p }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, ...p }));
    await settle();
    expect(els().length === n + 1, 'nothing was dropped');
    const b = last();
    expect(Math.abs(b.x + b.w / 2 - 800) < 3 && Math.abs(b.y + b.h / 2 - 800) < 3, () => `dropped at ${b.x + b.w / 2}, ${b.y + b.h / 2}`);
  }],
  ['properties › every tab draws for every kind of element without missing words or icons', async () => {
    await fresh();
    for (const item of [{ kind: 'text', preset: 'body' }, { kind: 'shape', shape: 'star' }, { kind: 'line', preset: 3 }, { kind: 'frame', shape: 'ellipse' }, { kind: 'icon', icon: 'heart' }, { kind: 'emoji', char: '😀' }, { kind: 'table', cols: 2, rows: 2 }, { kind: 'chart', chart: 'line' }, { kind: 'qr' }]) {
      const el = await add(item);
      select(el);
      for (const tab of ['props', 'animate', 'page', 'design']) {
        await rightTab(tab);
        expect(rightPanel().querySelector('.prop-scroll').children.length, `${item.kind}: the ${tab} tab is empty`);
      }
    }
    await rightTab('props');
    expect(!app().missingIcons().length, () => `unknown icons: ${app().missingIcons().join(', ')}`);
    expect(!app().missingText().length, () => `missing words: ${app().missingText().join(', ')}`);
  }],
  ['properties › fill, border, opacity, shadow and effects change the element', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    select(el);
    app().setProp('fill', '#ff0000');
    app().setProp('stroke', '#00ff00');
    app().setProp('strokeWidth', 6);
    app().setProp('opacity', 0.5);
    app().setProp('shadow', { x: 4, y: 4, blur: 10, color: 'rgba(0,0,0,0.3)' });
    await settle();
    const svg = app().view().pageBox(0).querySelector(`[data-el="${el.id}"]`);
    expect(svg?.outerHTML.includes('#ff0000') && svg.outerHTML.includes('#00ff00'), 'the colours are not drawn');
    const text = await add({ kind: 'text', preset: 'heading' });
    select(text);
    for (const kind of ['shadow', 'lift', 'hollow', 'outline', 'neon', 'echo', 'glitch', 'splice', 'background', 'none']) {
      app().setProp('effect', { kind, color: '#ec4899' });
      await settle();
      expect(last().effect.kind === kind, `effect ${kind} not set`);
    }
    app().setProp('curve', 60);
    await settle();
    expect(app().view().pageBox(0).querySelector(`[data-el="${text.id}"] textPath`), 'curved text has no textPath');
  }],
  ['properties › a gradient fill from the colour popover', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'ellipse' });
    select(el);
    await rightTab('props');
    rightPanel().querySelector('[data-color-prop="fill"]').click();
    const pop = await until(() => document.querySelector('.color-pop'), 2000, 'the colour popover');
    pop.querySelector('[data-gradient]').click();
    await settle();
    expect(typeof last().fill === 'object' && last().fill.stops?.length >= 2, () => `fill is ${JSON.stringify(last().fill)}`);
    closeMenus();
  }],
  ['properties › the colour chooser shows the colour and steps R, G, B and alpha with − and +', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    select(el);
    await rightTab('props');
    const button = rightPanel().querySelector('[data-color-prop="fill"]');
    expect(button.querySelector('.color-chip > i'), 'the colour button shows no colour');
    button.click();
    const pop = await until(() => document.querySelector('.color-pop'), 2000, 'the colour popover');
    for (const ch of ['r', 'g', 'b', 'a']) expect(pop.querySelector(`[data-ch-step="${ch}"][data-dir="-1"]`) && pop.querySelector(`[data-ch-input="${ch}"]`) && pop.querySelector(`[data-ch-step="${ch}"][data-dir="1"]`), `no − value + for ${ch}`);
    const r0 = Number(pop.querySelector('[data-ch-input="r"]').value);
    pop.querySelector(`[data-ch-step="r"][data-dir="${r0 < 255 ? 1 : -1}"]`).click();
    pop.querySelector('[data-ch-step="a"][data-dir="-1"]').click();
    await until(() => /^#[0-9a-f]{8}$/i.test(last().fill), 3000, 'the fill with alpha');
    const n = parseInt(last().fill.slice(1, 3), 16);
    expect(n === r0 + (r0 < 255 ? 1 : -1), () => `red is ${n}, not ${r0} ± 1`);
    expect(pop.querySelector('.color-now-code').textContent === last().fill, 'the chooser does not show the colour');
    closeMenus();
  }],
  ['pictures › a picture file is inserted, filtered, adjusted, cropped and its background removed', async () => {
    await fresh();
    fakeOpen([await pngFile()]);
    await exec('picture');
    const pic = await until(() => els().find((el) => el.type === 'image'), 4000, 'the picture');
    select(pic);
    app().setProp('filter', 'vintage');
    app().setProp('adjust.brightness', 30);
    await settle();
    const node = app().view().pageBox(0).querySelector(`[data-el="${pic.id}"]`);
    expect(node?.outerHTML.includes('filter'), 'no filter drawn');
    await exec('crop');
    expect(app().api.cropping(), 'cropping did not start');
    await exec('crop');
    expect(!app().api.cropping(), 'cropping did not end');
    const before = pic.src;
    const done = action('removeBackground');
    const box = await dialogBox('form');
    press(box, 'ok');
    await done;
    await until(() => last().src !== before, 6000, 'the new picture');
    expect(last().src.startsWith('data:image/png'), 'not a PNG');
  }, WEB],
  ['pictures › a picture dropped on a frame fills it', async () => {
    await fresh();
    const frame = await add({ kind: 'frame', shape: 'ellipse' });
    select(frame);
    const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); pngBlob(200, 100).then((b) => f.readAsDataURL(b)); });
    await app().addPicture({ src: url, natW: 200, natH: 100 }, { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 });
    await settle();
    const f = els().find((el) => el.id === frame.id);
    expect(f?.src === url, 'the frame is still empty');
    expect(!els().some((el) => el.type === 'image'), 'a separate picture was added');
  }],
  ['tables › cells, rows and columns', async () => {
    await fresh();
    const table = await add({ kind: 'table', cols: 3, rows: 2 });
    select(table);
    await rightTab('props');
    const rows = table.rows.length;
    await action('table:rowAdd');
    expect(last().rows.length === rows + 1, 'no row added');
    await action('table:colAdd');
    expect(last().rows[0].length === 4, 'no column added');
    await action('table:colDel');
    expect(last().rows[0].length === 3, 'no column deleted');
    const t2 = last();
    app().view().startCellEdit(t2, { x: t2.x + t2.w * 0.5, y: t2.y + t2.h * 0.5 });
    const area = await until(() => document.querySelector('.design-view .cell-editor'), 2000, 'the cell editor');
    area.value = 'Cell!';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(JSON.stringify(last().rows).includes('Cell!'), () => `rows ${JSON.stringify(last().rows)}`);
  }],
  ['charts › every kind draws, and the data comes from CSV', async () => {
    await fresh();
    const chart = await add({ kind: 'chart', chart: 'column' });
    select(chart);
    for (const kind of ['column', 'bar', 'stacked', 'line', 'area', 'pie', 'donut', 'progress']) {
      app().setProp('chart', kind);
      await settle();
      const node = app().view().pageBox(0).querySelector(`[data-el="${chart.id}"]`);
      expect(node && node.querySelectorAll('rect, path, circle, polyline').length > 1, `${kind} draws nothing`);
    }
    app().setProp('chart', 'column');
    await rightTab('props');
    const done = action('chart:csv');
    const box = await dialogBox('csv');
    box.querySelector('textarea').value = 'Name,A,B\nOne,1,2\nTwo,3,4\nThree,5,6';
    press(box, 'ok');
    await done;
    await settle();
    expect(last().labels?.length === 3 && last().series?.length === 2, () => `chart data ${JSON.stringify({ labels: last().labels, series: last().series?.length })}`);
  }, WEB],
  ['qr › the code follows its text', async () => {
    await fresh();
    const el = await add({ kind: 'qr' });
    select(el);
    const first = JSON.stringify(last().qr);
    app().setProp('text', 'https://example.org/other');
    await until(() => JSON.stringify(last().qr) !== first, 4000, 'a new code');
  }],
  ['background › colour, gradient, pattern, picture and all pages', async () => {
    await fresh();
    await leftTab('background');
    leftPanel().querySelector('[data-bg-color="#ef4444"]').click();
    await settle();
    expect(app().api.page().background.color === '#ef4444', 'no colour');
    leftPanel().querySelector('[data-bg-gradient="2"]').click();
    await settle();
    expect(app().api.page().background.gradient, 'no gradient');
    leftPanel().querySelector('[data-bg-pattern="dots"]').click();
    await settle();
    expect(app().api.page().background.pattern === 'dots', 'no pattern');
    await app().pageCommand('add', 0);
    await app().api.goPage(0);
    await leftTab('background');
    leftPanel().querySelector('[data-panel-action="bgAll"]').click();
    await settle();
    expect(app().design().pages.every((p) => p.background.pattern === 'dots'), 'not every page has it');
    expect(app().view().pageBox(0).querySelector('pattern'), 'the pattern is not drawn');
  }],
  ['background › a custom colour, a gradient in detail (kind, angle, centre, colour stops) and 24 patterns', async () => {
    await fresh();
    await leftTab('background');
    expect(leftPanel().querySelectorAll('[data-bg-pattern]').length >= 24, 'fewer than 24 patterns');
    expect(leftPanel().querySelector('[data-bg-custom] .color-chip'), 'no custom colour button');
    leftPanel().querySelector('[data-bg-grad-make]').click();
    await settle();
    const bg = () => app().api.page().background;
    expect(bg().gradient?.stops.length === 2, 'no gradient made');
    leftPanel().querySelector('[data-bg-stop-add]').click();
    await settle();
    expect(bg().gradient.stops.length === 3 && leftPanel().querySelectorAll('.grad-stop').length === 3, 'no third stop');
    const angle = leftPanel().querySelector('[data-bg-grad-angle]');
    angle.value = '45';
    angle.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(bg().gradient.angle === 45, 'the angle did not change');
    leftPanel().querySelector('[data-bg-grad-type="radial"]').click();
    await settle();
    const center = leftPanel().querySelector('[data-bg-grad-center]');
    center.value = 'topLeft';
    center.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(bg().gradient.type === 'radial' && bg().gradient.cx === 0 && bg().gradient.cy === 0, () => JSON.stringify(bg().gradient));
    expect(/radialGradient[^>]*cx="0"/.test(app().view().pageBox(0).innerHTML), 'the radial centre is not drawn');
    leftPanel().querySelector('[data-bg-stop-remove="1"]').click();
    await settle();
    expect(bg().gradient.stops.length === 2, 'the stop was not removed');
    leftPanel().querySelector('[data-bg-pattern="honeycomb"]').click();
    await settle();
    expect(bg().pattern === 'honeycomb', 'no new pattern');
  }],
  ['brand kit › colours are kept and applied, fonts applied to the design', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    select(el);
    const keep = JSON.parse(JSON.stringify(app().state.brand));
    app().api.brandChange((b) => { b.colors = ['#123456']; b.headingFont = 'Georgia'; b.bodyFont = 'Verdana'; });
    await leftTab('brand');
    const swatch = await until(() => leftPanel().querySelector('[data-apply-color="#123456"]'), 2000, 'the brand colour');
    swatch.click();
    await settle();
    expect(last().fill === '#123456', () => `fill ${JSON.stringify(last().fill)}`);
    await add({ kind: 'text', preset: 'heading' });
    leftPanel().querySelector('[data-panel-action="brandFonts"]').click();
    await settle();
    expect(String(last().font).includes('Georgia'), () => `heading font ${last().font}`);
    app().api.brandChange((b) => Object.assign(b, keep));
  }],
  ['uploads › a file goes to Uploads and from there onto the page', async () => {
    await fresh();
    await leftTab('uploads');
    fakeOpen([await pngFile('upload-test.png')]);
    leftPanel().querySelector('[data-panel-action="upload"]').click();
    const tile = await until(() => leftPanel().querySelector('.upload-pic'), 5000, 'the upload');
    tile.click();
    await until(() => els().some((el) => el.type === 'image'), 3000, 'the picture on the page');
  }, WEB],
  ['layers › hide, lock and order from the Layers tab', async () => {
    await fresh();
    const a1 = await add({ kind: 'shape', shape: 'rect' });
    const a2 = await add({ kind: 'shape', shape: 'ellipse' });
    await leftTab('layers');
    const rows = leftPanel().querySelectorAll('.layer-row');
    expect(rows.length === 2, () => `${rows.length} layer rows`);
    app().api.toggleLayer(a1.id, 'hidden');
    app().api.toggleLayer(a2.id, 'locked');
    await settle();
    expect(els().find((e) => e.id === a1.id).hidden && els().find((e) => e.id === a2.id).locked, 'hide or lock did not stick');
    app().api.moveLayer(a2.id, a1.id, 'before');
    await settle();
    expect(els()[0].id === a2.id || els()[1].id === a1.id, 'the order did not change');
  }],
  ['pages › add, duplicate, move, hide and delete, the strip follows', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    await app().pageCommand('duplicate', 0);
    await app().pageCommand('add', 1);
    expect(app().design().pages.length === 3, 'not 3 pages');
    expect(document.querySelectorAll('#page-strip [data-strip-page]').length === 3, 'the strip does not show 3');
    expect(app().design().pages[1].elements.length === 1, 'the copy has no text');
    app().api.movePage(2, 0);
    await settle();
    expect(app().design().pages[0].elements.length === 0, 'the empty page did not move first');
    await app().pageCommand('hide', 0);
    expect(app().design().pages[0].hidden, 'not hidden');
    const done = app().pageCommand('delete', 0);
    const box = await dialogBox('confirm').catch(() => null);
    if (box) press(box, 'yes');
    await done;
    expect(app().design().pages.length === 2, 'not deleted');
    document.querySelector('#page-strip [data-strip-page="1"]').click();
    await settle();
    expect(app().api.pageIndex() === 1, 'the strip did not go to page 2');
  }],
  ['pages › the strip has ‹ › as tall as its pages, and folded it stays as a bar with its name', async () => {
    await fresh('presentation');
    for (let i = 0; i < 12; i += 1) await app().pageCommand('append', 0);
    await settle();
    const strip = document.querySelector('#page-strip');
    const navs = [...strip.querySelectorAll('[data-strip-nav]')];
    expect(navs.length === 2, 'no ‹ › in the strip');
    const pageH = strip.querySelector('.strip-page').getBoundingClientRect().height;
    expect(navs.every((b) => Math.abs(b.getBoundingClientRect().height - pageH) <= 2), () => `‹ › are ${navs.map((b) => b.getBoundingClientRect().height)} high, the pages ${pageH}`);
    const scroller = strip.querySelector('.strip-scroll');
    scroller.scrollLeft = 0;
    await settle();
    const before = scroller.scrollLeft;
    strip.querySelector('[data-strip-nav="1"]').click();
    await until(() => scroller.scrollLeft > before + 20, 3000, 'the strip to turn');
    await exec('bottomPanel');
    await settle();
    expect(!app().state.settings.bottomOpen, 'not folded');
    const bar = document.querySelector('#page-strip .strip-folded');
    expect(bar && bar.getBoundingClientRect().height > 20, 'the folded strip is gone');
    expect(bar.querySelector('.icon') && bar.textContent.includes(await tr('panel.pageStrip')), 'the bar has no icon or name');
    bar.querySelector('[data-command="bottomPanel"]').click();
    await settle();
    expect(app().state.settings.bottomOpen, 'the bar does not unfold it');
  }],
  ['panels › folded, the right panel is a rail of its tabs with their icons and names', async () => {
    await fresh();
    if (app().state.settings.rightOpen) await exec('rightPanel');
    await settle();
    const rail = document.querySelector('#right-panel .right-rail');
    expect(rail && rail.getBoundingClientRect().width >= 40, 'the folded right panel is gone');
    const tabs = [...rail.querySelectorAll('[data-right-tab]')];
    expect(tabs.length === 4 && tabs.every((b) => b.querySelector('.icon') && b.textContent.trim()), 'the rail has not every tab with its icon and name');
    const cut = tabs.filter((b) => { const s = b.querySelector('span'); return s.scrollWidth > s.clientWidth + 1; });
    expect(!cut.length, () => `names cut off: ${cut.map((b) => b.textContent).join(', ')}`);
    tabs.find((b) => b.dataset.rightTab === 'page').click();
    await settle();
    expect(app().state.settings.rightOpen && app().state.settings.rightTab === 'page', 'a tab does not open the panel on it');
  }],
  ['view › the rulers number the design at a step that suits the zoom and mark the pointer in red; the grid draws its dots', async () => {
    await fresh();
    const a = app();
    if (!a.state.settings.showRulers) await exec('showRulers');
    if (!a.state.settings.showGrid) await exec('showGrid');
    await settle();
    const v = a.view();
    const h = v.el.querySelector('.ruler-h');
    expect(h && !h.hidden && h.getBoundingClientRect().height >= 18 && !v.el.querySelector('.ruler-v').hidden, 'no rulers');
    const grid = v.pageBox(v.current).querySelector('.page-grid svg');
    expect(grid && grid.querySelector('pattern circle') && grid.querySelector('pattern path')?.getAttribute('stroke-dasharray'), 'the grid has no dots joined by dashed lines');
    const box = v.pageBox(v.current).getBoundingClientRect();
    expect(Math.abs(grid.getBoundingClientRect().width - box.width) < 2, 'the grid does not cover the page');
    v.setZoom(0.25);
    await settle();
    const far = Number(h.dataset.major);
    v.setZoom(2);
    await settle();
    const near = Number(h.dataset.major);
    expect(near < far, () => `the step did not follow the zoom (${far} at 25 %, ${near} at 200 %)`);
    const r = v.scroller.getBoundingClientRect();
    v.el.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 120, clientY: r.top + 80, bubbles: true }));
    await settle();
    const c = h.getContext('2d');
    const ratio = h.width / h.getBoundingClientRect().width;
    const x = Math.round((r.left + 120 - h.getBoundingClientRect().left) * ratio);
    const [red, green] = c.getImageData(x, Math.round(h.height / 2), 1, 1).data;
    expect(red > 180 && green < 120, () => `no red line at the pointer (${red}, ${green})`);
    await exec('showRulers');
    await exec('showGrid');
    await settle();
    expect(h.hidden && !v.pageBox(v.current).querySelector('.page-grid svg'), 'the rulers or the grid did not go');
  }],
  ['animation › element animations and page transitions are drawn and presented', async () => {
    await fresh();
    const el = await add({ kind: 'text', preset: 'heading' });
    select(el);
    await rightTab('animate');
    rightPanel().querySelector('[data-anim="pop"]').click();
    await settle();
    expect(last().anim?.kind === 'pop', 'no animation');
    rightPanel().querySelector('[data-transition="slide"]').click();
    await settle();
    expect(app().api.page().transition === 'slide', 'no transition');
    const { pageSvg } = await mod('/src/design/render.js');
    expect(pageSvg(app().design(), app().api.page(), { animate: true }).includes('anim-pop'), 'the animation is not drawn');
  }],
  ['present › full screen, next and previous, notes, Esc ends', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    await app().pageCommand('add', 0);
    app().api.page().notes = 'Speaker note';
    await exec('present');
    const p = await until(() => document.querySelector('.presenter'), 3000, 'the presenter');
    expect(p.querySelector('.present-count').textContent.trim() === '1 / 2', () => `count ${p.querySelector('.present-count').textContent}`);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await until(() => p.querySelector('.present-count').textContent.trim() === '2 / 2', 2000, 'page 2');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    await settle();
    expect(p.classList.contains('with-notes') !== app().state.settings.presentNotes || p.querySelector('.present-notes').textContent.includes('Speaker note'), 'notes do not show');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !document.querySelector('.presenter'), 3000, 'the presenter to end');
  }],
  ['export › every format writes a valid file', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    await add({ kind: 'shape', shape: 'star' });
    const el = await add({ kind: 'shape', shape: 'ellipse' });
    select(el);
    app().setProp('anim.kind', 'rise');
    const { exportDesign } = await mod('/src/design/exporter.js');
    const d = app().design();
    const sig = { png: '\x89PNG', jpg: '\xFF\xD8\xFF', webp: 'RIFF', pdf: '%PDF', pptx: 'PK', svg: '<svg', html: '<!doctype', gif: 'GIF89a', mdsn: 'PK', json: '{' };
    for (const [format, magic] of Object.entries(sig)) {
      const out = await exportDesign(d, format, { scale: 0.5, quality: 80 });
      expect(out.bytes?.length > 50, `${format}: no bytes`);
      expect(head(out.bytes, magic.length).toLowerCase() === magic.toLowerCase(), () => `${format}: starts with ${JSON.stringify(head(out.bytes, 6))}`);
    }
    const video = await exportDesign(d, 'webm', { scale: 0.25 });
    expect(video.bytes?.length > 100 && video.bytes[0] === 0x1a && video.bytes[1] === 0x45, 'webm: not a WebM file');
  }],
  ['export › the dialog exports the chosen pages as separate pictures in a ZIP', async () => {
    await fresh();
    await app().pageCommand('add', 0);
    const dl = catchDownloads();
    try {
      const done = exec('export');
      const box = await dialogBox('export');
      box.querySelector('[data-format="jpg"]').click();
      const separate = box.querySelector('[data-x="separate"]');
      separate.checked = false;
      press(box, 'ok');
      await done;
      await until(() => dl.files.length, 8000, 'the download');
      await dl.settled();
      expect(dl.files[0].name.endsWith('.zip') && head(dl.files[0].bytes, 2) === 'PK', () => `downloaded ${dl.files[0].name}`);
    } finally { dl.restore(); }
  }, WEB],
  ['files › the guide\'s Print opens the same print window (a document: page numbers, header and footer)', async () => {
    const { openPrint } = await import(new URL('/src/ui/printwindow.js', location.origin).href);
    const realPrint = globalThis.print;
    globalThis.print = () => {};
    try {
      const done = openPrint({ kind: 'document', title: 'Guide', html: '<!doctype html><html><head></head><body><h1>Guide</h1><p>Text</p></body></html>' });
      await until(() => document.querySelectorAll('.print-dialog .pw-sheet').length >= 1, 8000, 'the guide preview');
      expect(document.querySelector('.print-dialog [data-print="pageNumbers"]'), 'a document has no page numbers setting');
      [...document.querySelectorAll('[data-dialog-button="cancel"]')].at(-1).click();
      expect(await done === 'cancel', 'not cancelled');
    } finally { globalThis.print = realPrint; }
  }, WEB],
  ['files › a design prints with page numbers, a header and a footer, each placed left, centre or right', async () => {
    const { openPrint } = await import(new URL('/src/ui/printwindow.js', location.origin).href);
    const realPrint = globalThis.print;
    globalThis.print = () => {};
    try {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><rect width="100" height="50" fill="#36c"/></svg>';
      const done = openPrint({ kind: 'pages', title: 'Poster', pages: [svg, svg], widthMm: 297, heightMm: 148 });
      await until(() => document.querySelectorAll('.print-dialog .pw-sheet').length === 2, 8000, 'the preview');
      const box = document.querySelector('.print-dialog');
      const set = async (key, value) => { const el = box.querySelector(`[data-print="${key}"]`); expect(el, `no ${key}`); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); await settle(); };
      await set('pageNumbers', 'bottomRight');
      await set('header', 'title');
      await set('footer', 'date');
      box.querySelector('[data-print-seg="headerAlign"] [data-seg="center"]').click();
      await settle();
      const marks = () => [...box.querySelectorAll('.pw-sheet.current .pw-mark')].map((m) => `${m.classList[1]}:${m.textContent}`);
      await until(() => marks().length === 3, 4000, 'the header, the footer and the number');
      expect(marks().includes('bottomRight:1') && marks().includes('topCenter:Poster') && marks().some((m) => m.startsWith('bottomLeft:')), () => marks().join(' | '));
      for (const sel of ['.print-setup', '.pw-preview']) { const el = box.querySelector(sel); expect(el.scrollHeight <= el.clientHeight + 1, () => `${sel} scrolls`); }
      [...document.querySelectorAll('[data-dialog-button="cancel"]')].at(-1).click();
      expect(await done === 'cancel', 'not cancelled');
    } finally { globalThis.print = realPrint; }
  }, WEB],
  ['files › a design saves as .mdsn and opens again the same', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    a.setProp('text', 'Round trip 왕복');
    await add({ kind: 'chart', chart: 'donut' });
    const save = fakeSave();
    try {
      await exec('save');
      expect(save.saved.length === 1 && save.saved[0].name.endsWith('.mdsn'), () => `saved ${save.saved.map((f) => f.name)}`);
      const bytes = save.bytes(save.saved[0]);
      await a.openFile({ file: new File([bytes], 'again.mdsn'), path: 'again.mdsn' });
      await until(() => a.activeDoc().name === 'again.mdsn', 4000, 'the opened file');
      const texts = a.api.texts();
      expect(texts.includes('Round trip 왕복'), () => `texts ${texts}`);
      expect(a.api.count('chart') === 1, 'the chart is gone');
    } finally { save.restore(); }
  }, WEB],
  ['files › PowerPoint, pictures, SVG, Markdown, CSV and JSON open as designs', async () => {
    const a = app();
    await fresh('presentation');
    await add({ kind: 'text', preset: 'heading' });
    a.setProp('text', 'Slide title');
    const { exportDesign } = await mod('/src/design/exporter.js');
    const pptx = await exportDesign(a.design(), 'pptx', { slides: false });
    const json = await exportDesign(a.design(), 'json', {});
    const files = [
      [new File([pptx.bytes], 'deck.pptx'), (d) => d.pages.length >= 1],
      [new File(['# Title\n\nSome **text**.\n\n# Second\n\nMore.'], 'notes.md'), (d) => d.pages.length >= 2],
      [new File(['Name,Score\nKim,90\nLee,85'], 'scores.csv'), (d) => d.pages[0].elements.some((e) => e.type === 'table' || e.type === 'chart')],
      [new File([json.bytes], 'design.json'), (d) => JSON.stringify(d).includes('Slide title')],
    ];
    // A picture (an SVG drawing too) opened while a design is open goes onto its page.
    await a.openFile({ file: await pngFile('photo.png'), path: 'photo.png' });
    await until(() => a.api.count('image') === 1, 5000, 'the picture on the page');
    await a.openFile({ file: new File(['<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="red"/></svg>'], 'drawing.svg', { type: 'image/svg+xml' }), path: 'drawing.svg' });
    await until(() => a.api.count('image') === 2, 5000, 'the SVG drawing on the page');
    for (const [file, ok] of files) {
      await a.openFile({ file, path: file.name });
      await until(() => a.activeDoc()?.name.startsWith(file.name.split('.')[0]), 5000, `${file.name} to open`);
      expect(ok(a.design()), `${file.name} did not open as expected`);
    }
  }, WEB],
  ['clipboard › copy and paste elements, paste text and a picture', async () => {
    await fresh();
    const restore = fakeClipboard();
    try {
      const el = await add({ kind: 'shape', shape: 'star' });
      select(el);
      await exec('copy');
      await exec('paste');
      expect(els().filter((e) => e.shape === 'star').length === 2, 'the copy was not pasted');
      restore();
      const r2 = fakeClipboard({ text: 'Pasted words' });
      await exec('paste');
      expect(app().api.texts().includes('Pasted words'), 'no pasted text');
      r2();
      const r3 = fakeClipboard({ png: await pngBlob() });
      await exec('paste');
      expect(els().some((e) => e.type === 'image'), 'no pasted picture');
      r3();
    } finally { restore(); }
  }, WEB],
  ['find › finds text and replaces it everywhere', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    app().setProp('text', 'apple pie');
    await app().pageCommand('add', 0);
    await add({ kind: 'text', preset: 'body' });
    app().setProp('text', 'green apple');
    await exec('find');
    await rightTab('design');
    const q = rightPanel().querySelector('[data-find="query"]');
    q.value = 'apple';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const r = rightPanel().querySelector('[data-find="replace"]');
    r.value = 'pear';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await action('find:all');
    expect(app().api.texts().join('|') === 'pear pie|green pear', () => `texts ${app().api.texts().join('|')}`);
  }],
  ['resize › the design is resized and its content scaled to fit', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    el.x = 0; el.y = 0; el.w = 1080; el.h = 1080;
    const done = exec('resize');
    const box = await dialogBox('resize');
    box.querySelector('[data-preset="presentation"]').click();
    press(box, 'ok');
    await done;
    const d = app().design();
    expect(d.width === 1920 && d.height === 1080, () => `${d.width} × ${d.height}`);
    expect(Math.abs(last().h - 1080) < 1 && Math.abs(last().x - 420) < 1, () => `rect ${last().x},${last().w}×${last().h}`);
  }, WEB],
  ['context menu › right-click an element shows its commands', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    const p = at(el.x + el.w / 2, el.y + el.h / 2);
    document.elementFromPoint(p.clientX, p.clientY).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...p }));
    await menuItem(await tr('cmd.duplicate'));
    closeMenus();
  }, WEB],
  ['tutorial › every lesson runs to its end with "Show me"', async () => {
    const a = app();
    for (const lesson of ['basics', 'elements', 'pictures', 'pages', 'share']) {
      await fresh();
      if (lesson === 'share') a.stopTutorial();
      const restore = lesson === 'share' ? fakeSave() : null;
      const dl = lesson === 'share' ? catchDownloads() : null;
      try {
        await a.beginLesson(lesson);
        for (let step = 0; step < 20; step += 1) {
          const bubble = document.querySelector('.tut-bubble');
          if (!bubble) break;
          const counter = bubble.querySelector('small')?.textContent;
          const moved = () => !document.querySelector('.tut-bubble') || document.querySelector('.tut-bubble small')?.textContent !== counter;
          const show = bubble.querySelector('[data-tut="show"]');
          // A step that waits for the user is done by "Show me" and passes by itself; the others go on with Next.
          (show ?? bubble.querySelector('[data-tut="next"]')).click();
          for (let k = 0; k < 40 && !moved(); k += 1) {
            await sleep(150);
            const exportBox = document.querySelector('.dialog-overlay [data-dialog="export"]');
            if (exportBox) press(exportBox, 'ok');
            if (document.querySelector('.presenter') && !show) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }
          expect(moved(), () => `${lesson} step ${counter} did not pass`);
          if (document.querySelector('.presenter')) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(200); }
        }
        await until(() => !document.querySelector('.tut-bubble'), 3000, `the ${lesson} lesson to end`);
        expect(a.state.settings.tutorialDone.includes(lesson), `${lesson} is not marked done`);
      } finally { restore?.restore(); dl?.restore(); }
    }
  }, WEB],
  ['language › English has every word and the window switches back', async () => {
    const a = app();
    await fresh();
    a.updateSettings({ language: 'en' });
    await settle();
    for (const tab of ['templates', 'elements', 'text', 'uploads', 'draw', 'background', 'brand', 'layers', 'pages']) await leftTab(tab);
    await add({ kind: 'shape', shape: 'star' });
    for (const tab of ['props', 'animate', 'page', 'design']) await rightTab(tab);
    await a.showStartPage();
    await until(() => !a.transitionRunning(), 6000, 'the start page');
    const missing = a.missingText().filter((k) => k.startsWith('en:'));
    a.updateSettings({ language: 'ko' });
    expect(!missing.length, () => `missing in English: ${missing.slice(0, 8).join(', ')}`);
    expect(document.documentElement.lang === 'ko', 'not Korean again');
  }],
  ['words › no product name of another program in the window', async () => {
    const forbidden = new RegExp(`\\b${['c', 'a', 'n', 'v', 'a'].join('')}\\b`, 'i');
    const { DICTIONARIES } = await mod('/src/i18n.js');
    for (const [lang, dict] of Object.entries(DICTIONARIES)) for (const [key, text] of Object.entries(dict)) expect(!forbidden.test(text), `${lang}:${key}`);
    expect(!forbidden.test(document.body.innerText), 'the window text has it');
  }],
];

// ─────────────────────────────────────────────────────────────────── one check per command

const viewToggle = (key) => async () => {
  await fresh();
  const a = app();
  const id = Object.keys(a.commands).find((c) => a.commands[c].checked && String(a.commands[c].run).includes(`${key}:`));
  const before = a.state.settings[key];
  const command = Object.entries(a.commands).find(([, c]) => String(c.run).includes(`${key}: !state.settings.${key}`))?.[0] ?? id;
  await exec(command);
  expect(a.state.settings[key] === !before, `${key} did not change`);
  await exec(command);
  expect(a.state.settings[key] === before, `${key} did not change back`);
};
const toolCheck = (id, tool) => async () => {
  await fresh();
  await exec(id);
  expect(app().api.tool() === tool, () => `tool is ${app().api.tool()}`);
  expect(app().commands[id].checked(), 'not shown as on');
  app().view().setTool('select');
};
/** Two or three shapes at known places, all selected. */
async function three() {
  await fresh();
  const list = [];
  for (const [x, y] of [[100, 100], [400, 300], [800, 600]]) { const el = await add({ kind: 'shape', shape: 'rect' }); el.x = x; el.y = y; el.w = 100; el.h = 80; list.push(el); }
  app().view().refresh();
  select(...list);
  return list;
}
const alignCheck = (id, test) => async () => {
  const list = await three();
  await exec(id);
  expect(test(list), () => `positions ${list.map((e) => `${Math.round(e.x)},${Math.round(e.y)}`).join(' ')}`);
};
const orderCheck = (id, index) => async () => {
  const list = await three();
  select(list[1]);
  await exec(id);
  expect(els()[index].id === list[1].id, () => `the middle shape is at ${els().findIndex((e) => e.id === list[1].id)}`);
};
const addCheck = (id, type) => async () => {
  await fresh();
  const n = app().api.count(type);
  await exec(id);
  expect(app().api.count(type) === n + 1, `no ${type} added`);
};

const commandChecks = [
  // ── file
  ['file', 'new', 'asks for a size and opens a new design', async () => {
    const a = app();
    await fresh();
    const n = a.state.docs.length;
    const done = exec('new');
    const box = await dialogBox('new-design');
    box.querySelector('[data-preset="youtubeThumbnail"]').click();
    press(box, 'ok');
    await done;
    await until(() => a.state.docs.length === n + 1 && a.design().preset === 'youtubeThumbnail', 4000, 'the new design');
  }, WEB],
  ['file', 'newQuick', 'opens a new design in the last size', async () => {
    const a = app();
    await fresh();
    const n = a.state.docs.length;
    await exec('newQuick');
    await until(() => a.state.docs.length === n + 1, 4000, 'the new design');
  }],
  ['file', 'open', 'opens the chosen file', async () => {
    const a = app();
    await fresh();
    fakeOpen([new File(['# Opened\n\nText.'], 'opened.md')]);
    await exec('open');
    await until(() => a.activeDoc().name.startsWith('opened'), 4000, 'the opened file');
  }, WEB],
  ['file', 'save', 'writes the design as .mdsn', async () => {
    await fresh();
    const save = fakeSave();
    try { await exec('save'); expect(save.saved[0]?.name.endsWith('.mdsn') && head(save.bytes(save.saved[0]), 2) === 'PK', 'no .mdsn written'); } finally { save.restore(); }
  }, WEB],
  ['file', 'saveAs', 'writes it again under a new name', async () => {
    await fresh();
    const save = fakeSave();
    try { await exec('save'); await exec('saveAs'); expect(save.saved.length === 2, () => `${save.saved.length} files`); } finally { save.restore(); }
  }, WEB],
  ['file', 'export', 'opens the export dialog and writes the format chosen', async () => {
    await fresh();
    const dl = catchDownloads();
    try {
      const done = exec('export');
      const box = await dialogBox('export');
      box.querySelector('[data-format="svg"]').click();
      press(box, 'ok');
      await done;
      await until(() => dl.files.length, 5000, 'the file');
      await dl.settled();
      expect(dl.files[0].name.endsWith('.svg'), () => dl.files[0].name);
    } finally { dl.restore(); }
  }, WEB],
  ...[['exportPng', 'png', '\x89PNG'], ['exportPdf', 'pdf', '%PDF'], ['exportPptx', 'pptx', 'PK']].map(([id, ext, magic]) => ['file', id, `writes a .${ext} file`, async () => {
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    const dl = catchDownloads();
    try {
      await exec(id);
      await until(() => dl.files.length, 8000, 'the file');
      await dl.settled();
      expect(dl.files[0].name.endsWith(`.${ext}`) && head(dl.files[0].bytes, magic.length) === magic, () => `${dl.files[0].name} ${JSON.stringify(head(dl.files[0].bytes, 4))}`);
    } finally { dl.restore(); }
  }, WEB]),
  ['file', 'print', 'the print window: printer, page setup, one sheet per page in a preview with no scroll bar, nothing cut off; Print prints', async () => {
    await fresh('presentation');
    await add({ kind: 'text', preset: 'heading' });
    await app().pageCommand('append', 0);
    const pages = app().design().pages.filter((p) => !p.hidden).length;
    expect(pages >= 2, 'needs two pages');
    const realPrint = globalThis.print;
    let printed = 0;
    globalThis.print = () => { printed += 1; };
    try {
      app().run('print');
      await until(() => document.querySelectorAll('.print-dialog .pw-sheet').length === pages, 8000, 'the preview sheets');
      const box = document.querySelector('.print-dialog');
      for (const key of ['printer', 'paper', 'margin', 'fit', 'range']) expect(box.querySelector(`[data-print="${key}"]`), `no ${key} setting`);
      expect(box.querySelector('[data-print-seg="landscape"]'), 'no orientation');
      for (const sel of ['.print-setup', '.pw-preview']) { const el = box.querySelector(sel); expect(el.scrollHeight <= el.clientHeight + 1, () => `${sel} scrolls: ${el.scrollHeight} > ${el.clientHeight}`); }
      const edge = box.getBoundingClientRect();
      const cut = [...box.querySelectorAll('button, select, input, .print-label')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.bottom > edge.bottom + 1 || r.right > edge.right + 1); });
      expect(!cut.length, () => `cut off: ${cut.map((e) => e.className || e.tagName).join(', ')}`);
      // A slide is wide: it starts on landscape paper. One sheet shows at a time; › turns to the next.
      expect(box.querySelector('[data-print-seg="landscape"] .segment.active')?.dataset.seg === 'true', 'a wide design is not landscape');
      const shown = () => [...box.querySelectorAll('.pw-sheet')].findIndex((s) => s.classList.contains('current'));
      expect(shown() === 0, 'the first sheet is not shown');
      box.querySelector('[data-pw-nav="1"]').click();
      await until(() => shown() === 1, 2000, 'did not turn the sheet');
      const button = [...document.querySelectorAll('[data-dialog-button="print"]')].at(-1);
      button.click();
      await until(() => printed === 1 && !document.querySelector('.print-dialog'), 5000, 'did not print and close');
    } finally {
      globalThis.print = realPrint;
      document.querySelector('.print-dialog')?.closest('.dialog-layer, .popup, .dialog')?.querySelector('[data-dialog-button="cancel"]')?.click();
    }
  }, WEB],
  ['file', 'designProps', 'keeps the title and author', async () => {
    await fresh();
    await withForm('designProps', { title: 'Poster', author: 'Tester' });
    expect(app().design().meta.title === 'Poster' && app().design().meta.author === 'Tester', 'not kept');
  }, WEB],
  ['file', 'resize', 'resizes the design to a preset', async () => {
    await fresh();
    const done = exec('resize');
    const box = await dialogBox('resize');
    box.querySelector('[data-preset="a4"]').click();
    press(box, 'ok');
    await done;
    expect(app().design().unit === 'mm' && Math.round(app().design().width) === 794, () => `${app().design().width}`);
  }, WEB],
  ['file', 'closeTab', 'closes the design', async () => {
    const a = app();
    await fresh();
    const n = a.state.docs.length;
    await exec('closeTab');
    expect(a.state.docs.length === n - 1, 'still open');
  }],
  ['file', 'prevTab', 'the ‹ button beside the tabs turns to the design on the left, round to the last', async () => {
    const a = app();
    await fresh();
    await fresh();
    const ids = a.state.docs.map((d) => d.id);
    const button = document.querySelector('#tabs .tab-tools [data-command="prevTab"]');
    expect(button && !button.disabled, 'no ‹ button');
    expect(a.state.activeId === ids.at(-1), 'the new design is not active');
    button.click();
    await until(() => a.state.activeId === ids.at(-2), 3000, 'did not turn left');
    a.commands.nextTab.run();
    await until(() => a.state.activeId === ids.at(-1), 3000, 'did not turn back');
    a.commands.nextTab.run();
    await until(() => a.state.activeId === ids[0], 3000, 'did not wrap round to the first');
  }],
  ['file', 'nextTab', 'the › button beside the tabs turns to the design on the right, round to the first', async () => {
    const a = app();
    await fresh();
    await fresh();
    const ids = a.state.docs.map((d) => d.id);
    await a.commands.prevTab.run();
    await until(() => a.state.activeId === ids.at(-2), 3000, 'did not turn left');
    document.querySelector('#tabs .tab-tools [data-command="nextTab"]').click();
    await until(() => a.state.activeId === ids.at(-1), 3000, 'did not turn right');
    expect(document.querySelector('#tabs .tab-tools [data-command="new"]'), 'no + button');
  }],
  ['file', 'closeAll', 'closes every design and shows the start page', async () => {
    const a = app();
    await fresh();
    await fresh();
    await exec('closeAll');
    await until(() => a.state.docs.length === 0 && !a.transitionRunning(), 6000, 'no designs');
  }],
  ['file', 'home', 'turns to the start page and back', async () => {
    const a = app();
    await fresh();
    await exec('home');
    await until(() => a.state.showStart && !a.transitionRunning(), 6000, 'the start page');
    await exec('home');
    await until(() => !a.state.showStart && !a.transitionRunning(), 6000, 'the editor');
  }],
  ['file', 'exit', 'asks about unsaved changes before quitting', async () => {
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    const done = exec('exit');
    const box = await dialogBox('confirm');
    press(box, 'cancel');
    await done;
    expect(app().activeDoc(), 'the design was closed');
  }, WEB],
  // ── edit
  ['edit', 'undo', 'takes back the last change', async () => {
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    await exec('undo');
    expect(els().length === 0, 'still there');
  }],
  ['edit', 'redo', 'puts it back', async () => {
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    await exec('undo');
    await exec('redo');
    expect(els().length === 1, 'not back');
  }],
  ['edit', 'cut', 'removes the selection and keeps it for pasting', async () => {
    await fresh();
    const restore = fakeClipboard();
    try {
      select(await add({ kind: 'shape', shape: 'rect' }));
      await exec('cut');
      expect(els().length === 0, 'not removed');
      await exec('paste');
      expect(els().length === 1, 'not pasted');
    } finally { restore(); }
  }],
  ['edit', 'copy', 'keeps a copy for pasting', async () => {
    await fresh();
    const restore = fakeClipboard();
    try {
      select(await add({ kind: 'shape', shape: 'rect' }));
      await exec('copy');
      await exec('paste');
      expect(els().length === 2, 'no copy');
    } finally { restore(); }
  }],
  ['edit', 'paste', 'pastes text from the clipboard as a text box', async () => {
    await fresh();
    const restore = fakeClipboard({ text: 'From the clipboard' });
    try { await exec('paste'); expect(app().api.texts().includes('From the clipboard'), 'no text'); } finally { restore(); }
  }],
  ['edit', 'copyPicture', 'puts a PNG on the clipboard', async () => {
    await fresh();
    select(await add({ kind: 'shape', shape: 'star' }));
    const c = navigator.clipboard;
    let size = 0;
    c.write = async (items) => { size = (await items[0].getType('image/png')).size; };
    try { await exec('copyPicture'); await until(() => size > 100, 3000, 'the picture'); } finally { delete c.write; }
  }, WEB],
  ['edit', 'copyStyle', 'remembers the style of the selection', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    select(el);
    app().setProp('fill', '#abcdef');
    await exec('copyStyle');
    expect(app().state.styleClip, 'no style kept');
  }],
  ['edit', 'pasteStyle', 'gives another element that style', async () => {
    await fresh();
    const a1 = await add({ kind: 'shape', shape: 'rect' });
    select(a1);
    app().setProp('fill', '#abcdef');
    await exec('copyStyle');
    const a2 = await add({ kind: 'shape', shape: 'ellipse' });
    select(a2);
    await exec('pasteStyle');
    expect(last().fill === '#abcdef', () => `fill ${JSON.stringify(last().fill)}`);
  }],
  ['edit', 'duplicate', 'makes an offset copy', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'rect' });
    select(el);
    await exec('duplicate');
    expect(els().length === 2 && last().x > el.x, 'no offset copy');
  }],
  ['edit', 'delete', 'removes the selection', async () => {
    await fresh();
    select(await add({ kind: 'shape', shape: 'rect' }));
    await exec('delete');
    expect(!els().length, 'still there');
  }],
  ['edit', 'selectAll', 'selects every element of the page', async () => {
    await three();
    app().view().select([]);
    await exec('selectAll');
    expect(selected().length === 3, () => `${selected().length}`);
  }],
  ['edit', 'deselect', 'clears the selection', async () => {
    await three();
    await exec('deselect');
    expect(!selected().length, 'still selected');
  }],
  ['edit', 'find', 'opens find and replace in the Design tab', async () => {
    await fresh();
    await exec('find');
    await until(() => rightPanel().querySelector('[data-find="query"]'), 2000, 'the find field');
  }],
  ['edit', 'group', 'groups the selection', async () => {
    await three();
    await exec('group');
    expect(els().length === 1 && els()[0].type === 'group', 'not one group');
  }],
  ['edit', 'ungroup', 'breaks a group apart', async () => {
    await three();
    await exec('group');
    await exec('ungroup');
    expect(els().length === 3, () => `${els().length} elements`);
  }],
  ['edit', 'lock', 'locks and unlocks', async () => {
    await fresh();
    select(await add({ kind: 'shape', shape: 'rect' }));
    await exec('lock');
    expect(last().locked, 'not locked');
    await exec('lock');
    expect(!last().locked, 'not unlocked');
  }],
  ['edit', 'crop', 'starts and ends cropping a picture', async () => {
    await fresh();
    await app().api.addSamplePicture();
    await settle();
    select(last());
    await exec('crop');
    expect(app().api.cropping(), 'not cropping');
    await exec('crop');
    expect(!app().api.cropping(), 'still cropping');
  }],
  ['edit', 'editText', 'opens the text editor on the selection', async () => {
    await fresh();
    select(await add({ kind: 'text', preset: 'body' }));
    await exec('editText');
    await until(() => document.querySelector('.design-view .text-editor'), 2000, 'the editor');
    app().view().finishTextEdit();
  }],
  // ── arrange
  ['arrange', 'bringFront', 'moves the selection to the front', orderCheck('bringFront', 2)],
  ['arrange', 'bringForward', 'moves it one step forward', orderCheck('bringForward', 2)],
  ['arrange', 'sendBackward', 'moves it one step back', orderCheck('sendBackward', 0)],
  ['arrange', 'sendBack', 'moves it to the back', orderCheck('sendBack', 0)],
  ['arrange', 'alignLeft', 'lines up the left edges', alignCheck('alignLeft', (l) => l.every((e) => Math.abs(e.x - 100) < 0.5))],
  ['arrange', 'alignCenter', 'lines up the centres', alignCheck('alignCenter', (l) => l.every((e) => Math.abs(e.x + 50 - l[0].x - 50) < 0.5))],
  ['arrange', 'alignRight', 'lines up the right edges', alignCheck('alignRight', (l) => l.every((e) => Math.abs(e.x - 800) < 0.5))],
  ['arrange', 'alignTop', 'lines up the tops', alignCheck('alignTop', (l) => l.every((e) => Math.abs(e.y - 100) < 0.5))],
  ['arrange', 'alignMiddle', 'lines up the middles', alignCheck('alignMiddle', (l) => l.every((e) => Math.abs(e.y - l[0].y) < 0.5))],
  ['arrange', 'alignBottom', 'lines up the bottoms', alignCheck('alignBottom', (l) => l.every((e) => Math.abs(e.y - 600) < 0.5))],
  ['arrange', 'distributeH', 'spaces them evenly across', alignCheck('distributeH', (l) => Math.abs((l[1].x - l[0].x) - (l[2].x - l[1].x)) < 0.5)],
  ['arrange', 'distributeV', 'spaces them evenly down', alignCheck('distributeV', (l) => Math.abs((l[1].y - l[0].y) - (l[2].y - l[1].y)) < 0.5)],
  ['arrange', 'flipH', 'mirrors left to right', async () => { await fresh(); select(await add({ kind: 'shape', shape: 'arrowRight' })); await exec('flipH'); expect(last().flipX, 'not flipped'); }],
  ['arrange', 'flipV', 'mirrors top to bottom', async () => { await fresh(); select(await add({ kind: 'shape', shape: 'arrowUp' })); await exec('flipV'); expect(last().flipY, 'not flipped'); }],
  ['arrange', 'rotateRight', 'turns 90° clockwise', async () => { await fresh(); select(await add({ kind: 'shape', shape: 'rect' })); await exec('rotateRight'); expect(last().rot === 90, () => `${last().rot}`); }],
  ['arrange', 'rotateLeft', 'turns 90° anticlockwise', async () => { await fresh(); select(await add({ kind: 'shape', shape: 'rect' })); await exec('rotateLeft'); expect(last().rot === 270, () => `${last().rot}`); }],
  // ── tools
  ['tools', 'toolSelect', 'chooses the select tool', toolCheck('toolSelect', 'select')],
  ['tools', 'toolHand', 'chooses the hand', toolCheck('toolHand', 'hand')],
  ['tools', 'toolText', 'chooses the text tool', toolCheck('toolText', 'text')],
  ['tools', 'toolRect', 'chooses the rectangle', toolCheck('toolRect', 'shape:rect')],
  ['tools', 'toolEllipse', 'chooses the ellipse', toolCheck('toolEllipse', 'shape:ellipse')],
  ['tools', 'toolLine', 'chooses the line', toolCheck('toolLine', 'line')],
  ['tools', 'toolDraw', 'chooses the pen', toolCheck('toolDraw', 'draw')],
  ['tools', 'toolEraser', 'chooses the eraser', toolCheck('toolEraser', 'eraser')],
  ['tools', 'toolSticky', 'chooses the sticky note', toolCheck('toolSticky', 'sticky')],
  ['tools', 'toolRoundRect', 'chooses the rounded rectangle', toolCheck('toolRoundRect', 'shape:roundrect')],
  ['tools', 'toolTriangle', 'chooses the triangle', toolCheck('toolTriangle', 'shape:triangle')],
  ['tools', 'toolStar', 'chooses the star', toolCheck('toolStar', 'shape:star')],
  ['tools', 'toolArrow', 'chooses the arrow', toolCheck('toolArrow', 'arrow')],
  ['tools', 'toolFrame', 'chooses the picture frame', toolCheck('toolFrame', 'frame')],
  ['tools', 'toolMarker', 'chooses the pen with the marker', async () => { const before = app().state.settings.brush; await toolCheck('toolMarker', 'draw')(); expect(app().state.settings.brush === 'marker', 'not the marker'); app().updateSettings({ brush: before }, { quiet: true }); }],
  ['tools', 'toolHighlighter', 'chooses the pen with the highlighter', async () => { const before = app().state.settings.brush; await toolCheck('toolHighlighter', 'draw')(); expect(app().state.settings.brush === 'highlighter', 'not the highlighter'); app().updateSettings({ brush: before }, { quiet: true }); }],
  ['tools', 'shapes', 'lists every shape as a tool', async () => {
    await fresh();
    await exec('shapes');
    (await menuItem(await tr('shapegroup.stars'))).click();
    const item = await menuItem(await tr('shape.heart'));
    item.click();
    await settle();
    expect(app().api.tool() === 'shape:heart', () => `tool ${app().api.tool()}`);
    app().view().setTool('select');
  }, WEB],
  // ── insert
  ['insert', 'addText', 'adds a text box', addCheck('addText', 'text')],
  ['insert', 'addHeading', 'adds a heading', addCheck('addHeading', 'text')],
  ['insert', 'picture', 'adds the chosen picture', async () => {
    await fresh();
    fakeOpen([await pngFile()]);
    await exec('picture');
    await until(() => app().api.count('image') === 1, 4000, 'the picture');
  }, WEB],
  ['insert', 'camera', 'takes a photo with the camera', async () => {
    await fresh();
    const md = navigator.mediaDevices;
    const original = md?.getUserMedia;
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 240;
    const g = canvas.getContext('2d');
    const paint = setInterval(() => { g.fillStyle = `hsl(${Date.now() % 360} 70% 50%)`; g.fillRect(0, 0, 320, 240); }, 30);
    if (md) md.getUserMedia = async () => canvas.captureStream(30);
    try {
      const done = exec('camera');
      const box = await dialogBox('camera');
      await until(() => box.querySelector('video')?.videoWidth > 0, 4000, 'the camera picture');
      press(box, 'take');
      await done;
      await until(() => app().api.count('image') === 1, 4000, 'the photo');
    } finally { clearInterval(paint); if (md) md.getUserMedia = original; }
  }, WEB],
  ['insert', 'pictureUrl', 'adds a picture from an address', async () => {
    await fresh();
    const url = URL.createObjectURL(await pngBlob());
    await withForm('pictureUrl', { url });
    await until(() => app().api.count('image') === 1, 4000, 'the picture');
  }, WEB],
  ['insert', 'table', 'adds a 3 × 3 table', addCheck('table', 'table')],
  ['insert', 'chart', 'adds a chart', addCheck('chart', 'chart')],
  ['insert', 'qr', 'adds a QR code', addCheck('qr', 'qr')],
  ['insert', 'frame', 'adds a picture frame', addCheck('frame', 'frame')],
  ['insert', 'sticky', 'adds a sticky note', async () => { await fresh(); await exec('sticky'); expect(last()?.type === 'shape' && last().fill === '#fef08a', 'no sticky note'); }],
  ['insert', 'addPage', 'adds a page after this one', async () => { await fresh(); await exec('addPage'); expect(app().design().pages.length === 2 && app().api.pageIndex() === 1, 'no new page'); }],
  ['insert', 'duplicatePage', 'copies this page', async () => { await fresh(); await add({ kind: 'shape', shape: 'rect' }); await exec('duplicatePage'); expect(app().design().pages[1]?.elements.length === 1, 'no copy'); }],
  ['insert', 'deletePage', 'deletes this page', async () => {
    await fresh();
    await exec('addPage');
    const done = exec('deletePage');
    const box = await dialogBox('confirm').catch(() => null);
    if (box) press(box, 'yes');
    await done;
    expect(app().design().pages.length === 1, 'not deleted');
  }],
  ['insert', 'prevPage', 'goes to the page before', async () => { await fresh(); await exec('addPage'); await exec('prevPage'); expect(app().api.pageIndex() === 0, 'not on page 1'); }],
  ['insert', 'nextPage', 'goes to the page after', async () => { await fresh(); await exec('addPage'); await exec('prevPage'); await exec('nextPage'); expect(app().api.pageIndex() === 1, 'not on page 2'); }],
  // ── view
  ['view', 'zoomIn', 'zooms in', async () => { await fresh(); const z = app().view().zoom; await exec('zoomIn'); expect(app().view().zoom > z, 'no zoom'); }],
  ['view', 'zoomOut', 'zooms out', async () => { await fresh(); const z = app().view().zoom; await exec('zoomOut'); expect(app().view().zoom < z, 'no zoom'); }],
  ['view', 'zoom100', 'shows the page at its real size', async () => { await fresh(); await exec('zoom100'); expect(app().view().zoom === 1, 'not 100%'); }],
  ['view', 'zoomFit', 'fits the page in the window', async () => {
    await fresh();
    await exec('zoom100');
    await exec('zoomFit');
    const area = () => app().view().scroller.getBoundingClientRect();
    const fits = () => { const box = app().view().pageBox(0).getBoundingClientRect(); return box.width <= area().width + 1 && box.height <= area().height + 1; };
    await until(fits, 3000, 'the page to fit').catch(() => {
      const box = app().view().pageBox(0).getBoundingClientRect();
      throw new Error(`page ${Math.round(box.width)} × ${Math.round(box.height)} in ${Math.round(area().width)} × ${Math.round(area().height)} at ${app().view().zoom.toFixed(3)}`);
    });
  }],
  ['view', 'leftPanel', 'folds and unfolds the library', viewToggle('leftOpen')],
  ['view', 'rightPanel', 'folds and unfolds the properties', viewToggle('rightOpen')],
  ['view', 'bottomPanel', 'folds and unfolds the page strip', viewToggle('bottomOpen')],
  ['view', 'statusBar', 'hides and shows the status bar', viewToggle('showStatusBar')],
  ['view', 'showRulers', 'shows and hides the rulers', viewToggle('showRulers')],
  ['view', 'showGrid', 'shows and hides the grid', viewToggle('showGrid')],
  ['view', 'snap', 'turns snapping off and on', viewToggle('snap')],
  ['view', 'keepTool', 'keeps a tool after use, or not', viewToggle('keepTool')],
  ['present', 'present', 'presents from the first page', async () => {
    await fresh();
    await exec('addPage');
    await exec('present');
    const p = await until(() => document.querySelector('.presenter'), 3000, 'the presenter');
    expect(p.querySelector('.present-count').textContent.startsWith('1 /'), 'not from page 1');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !document.querySelector('.presenter'), 3000, 'the end');
  }],
  ['present', 'presentHere', 'presents from this page', async () => {
    await fresh();
    await exec('addPage');
    await exec('presentHere');
    const p = await until(() => document.querySelector('.presenter'), 3000, 'the presenter');
    expect(p.querySelector('.present-count').textContent.startsWith('2 /'), 'not from page 2');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !document.querySelector('.presenter'), 3000, 'the end');
  }],
  ['present', 'presentNotes', 'shows the speaker notes when presenting, or not', viewToggle('presentNotes')],
  ['present', 'presentLoop', 'starts again after the last page, or not', viewToggle('presentLoop')],
  // ── settings and help
  ['settings', 'theme', 'opens the theme picker', async () => {
    await fresh();
    await exec('theme');
    await until(() => document.querySelector('[data-pick-theme], .theme-picker'), 2000, 'the theme picker');
    closeMenus();
  }, WEB],
  ['settings', 'themeMenu', 'picks a dark theme', async () => {
    const a = app();
    await fresh();
    const before = a.state.settings.theme;
    await exec('themeMenu');
    const tile = await until(() => document.querySelector('[data-pick-theme="dark"], [data-theme-id="dark"]'), 2000, 'a theme tile');
    tile.click();
    await settle();
    expect(a.state.settings.theme === 'dark', () => `theme ${a.state.settings.theme}`);
    a.updateSettings({ theme: before });
    closeMenus();
  }, WEB],
  ['settings', 'language', 'switches between Korean and English', async () => {
    await fresh();
    await exec('language');
    expect(app().state.settings.language === 'en', 'not English');
    await exec('language');
    expect(app().state.settings.language === 'ko', 'not Korean');
  }],
  ['settings', 'settings', 'opens every settings tab and a change applies', async () => {
    const a = app();
    await fresh();
    const done = exec('settings');
    const box = await dialogBox('settings');
    for (const tab of box.querySelectorAll('[data-settings-tab]')) { tab.click(); await settle(); expect(box.querySelector('.settings-pane').children.length, `${tab.dataset.settingsTab} is empty`); }
    box.querySelector('[data-settings-tab="editing"]').click();
    await settle();
    const snap = box.querySelector('[data-setting="snap"]');
    const before = a.state.settings.snap;
    snap.checked = !before;
    snap.dispatchEvent(new Event('change', { bubbles: true }));
    expect(a.state.settings.snap === !before, 'snap did not change');
    snap.checked = before;
    snap.dispatchEvent(new Event('change', { bubbles: true }));
    const pane = box.querySelector('.settings-pane');
    expect(pane.scrollHeight <= pane.clientHeight + 2, 'the pane needs a scroll bar');
    press(box, 'close');
    await done;
  }, WEB],
  ['help', 'tutorial', 'lists the lessons and starts one', async () => {
    await fresh();
    const done = exec('tutorial');
    const box = await dialogBox('tutorial');
    box.querySelector('[data-lesson="basics"]').click();
    await done;
    await until(() => document.querySelector('.tut-bubble'), 3000, 'the lesson');
    app().stopTutorial();
  }, WEB],
  ['help', 'userGuide', 'opens the user\'s guide', async () => {
    const opened = [];
    const original = globalThis.open;
    globalThis.open = (url) => { opened.push(String(url)); return null; };
    try { await exec('userGuide'); await until(() => opened.length || document.querySelector('.guide-frame, [data-dialog="guide"]'), 3000, 'the guide'); } finally { globalThis.open = original; }
  }, WEB],
  ['help', 'shortcuts', 'lists the keys of the commands', async () => {
    const done = exec('shortcuts');
    const box = await dialogBox('shortcuts');
    expect(box.querySelectorAll('.shortcut-row').length > 30, 'too few keys');
    press(box, 'ok');
    await done;
  }, WEB],
  ['help', 'about', 'shows the version', async () => {
    const done = exec('about');
    const box = await dialogBox('about');
    expect(box.querySelector('.about-version')?.textContent.startsWith('v'), 'no version');
    press(box, 'ok');
    await done;
  }, WEB],
];

/** Every command has its check: a new command without one fails here. */
const coverageCheck = ['commands › every command of the app has a check above', async () => {
  const ids = Object.keys(app().commands);
  const tested = new Set(commandChecks.map(([, id]) => id));
  const missing = ids.filter((id) => !tested.has(id));
  const unknown = [...tested].filter((id) => !ids.includes(id));
  expect(!missing.length, () => `commands without a check: ${missing.join(', ')}`);
  expect(!unknown.length, () => `checks of unknown commands: ${unknown.join(', ')}`);
}];

const finalCheck = ['window › no unknown icons, missing words or page errors after every check', async () => {
  expect(!app().missingIcons().length, () => `unknown icons: ${app().missingIcons().join(', ')}`);
  const missing = app().missingText();
  expect(!missing.length, () => `missing words: ${missing.slice(0, 10).join(', ')}`);
  const errors = globalThis.__mydesignerErrors ?? [];
  expect(!errors.length, () => `page errors: ${errors.slice(0, 3).join(' | ')}`);
}];

const allChecks = [
  ...checks,
  ...commandChecks.map(([group, id, what, fn, opts]) => [`cmd ${group} › ${id}: ${what}`, fn, opts]),
  coverageCheck,
  finalCheck,
];

export const names = () => allChecks.map(([name]) => name);

/** Runs check `i`: { ok, ms, reason? } or { skipped } (a check of an in-page dialog, in the desktop app). */
export async function run(i) {
  const [, fn, opts] = allChecks[i];
  if (opts?.web && DESKTOP) return { skipped: 'browser only: in the desktop app this opens a window of its own' };
  const start = performance.now();
  try {
    await fn();
    return { ok: true, ms: performance.now() - start };
  } catch (error) {
    // A dialog or menu left open by a failed check is closed, so the next check starts clean.
    for (const box of document.querySelectorAll('.dialog-overlay .popup [data-dialog-button="cancel"]')) box.click();
    closeMenus();
    app().stopTutorial?.();
    if (document.querySelector('.presenter')) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error).split('\n')[0] };
  }
}
