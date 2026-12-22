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
/** A model that answers without the network: records the requests, replies like the service asked. */
function fakeAi(answer = 'Hello from the model') {
  const sent = [];
  const before = globalThis.__MYDESIGNER_AI_SEND__;
  globalThis.__MYDESIGNER_AI_SEND__ = async (req) => {
    sent.push({ ...req, body: JSON.parse(req.body) });
    const text = typeof answer === 'function' ? answer(JSON.parse(req.body)) : answer;
    const reply = req.url.includes('/messages') ? { content: [{ type: 'text', text }] }
      : req.url.includes(':generateContent') ? { candidates: [{ content: { parts: [{ text }] } }] }
        : { choices: [{ message: { content: text } }] };
    return { status: 200, body: JSON.stringify(reply) };
  };
  return { sent, restore: () => { globalThis.__MYDESIGNER_AI_SEND__ = before; } };
}
function useAi(provider = 'openai', extra = {}) {
  const a = app();
  const before = a.state.settings.ai;
  a.updateSettings({ ai: { ...before, provider, providers: { ...before.providers, [provider]: { key: 'test-key', url: '', model: '', ...extra } } } }, { quiet: true });
  return () => a.updateSettings({ ai: before }, { quiet: true });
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
/** A short recorded video (a square moving over blue) as a File. */
async function webmFile() {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 90;
  const g = c.getContext('2d');
  const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm' });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.start(100);
  for (let k = 0; k < 16; k += 1) {
    g.fillStyle = '#2f5496';
    g.fillRect(0, 0, 160, 90);
    g.fillStyle = '#f59e0b';
    g.fillRect(k * 8, 30, 24, 24);
    await new Promise((r) => setTimeout(r, 40));
  }
  rec.stop();
  await stopped;
  return new File(chunks, 'clip.webm', { type: 'video/webm' });
}
/** Half a second of a tone as a WAV File. */
function wavFile() {
  const n = 4000;
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, text) => [...text].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(i / 4) * 6000), true);
  return new File([v.buffer], 'tone.wav', { type: 'audio/wav' });
}
/** The model's answer to a translation: each string of the asked array with a prefix. */
const translateAnswer = (prefix) => (body) => {
  const prompt = (body.messages ?? []).map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n');
  const list = JSON.parse(prompt.slice(prompt.lastIndexOf('['), prompt.lastIndexOf(']') + 1));
  return JSON.stringify(list.map((x) => `${prefix}${x}`));
};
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
  ['start page › boots with its cards, the sizes and the templates', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await until(() => !a.transitionRunning() && !document.querySelector('#start-page').hidden, 6000, 'the start page');
    await until(() => document.querySelector('#start-page [data-start="preset"]') && document.querySelector('#start-page [data-start="template"]'), 8000, 'the sizes and templates');
    expect(document.querySelectorAll('#start-page [data-start="preset"]').length >= 30, 'fewer than 30 sizes');
    expect(document.querySelectorAll('#start-page [data-start="template"]').length >= 20, 'fewer than 20 templates');
    const { PANEL_WIDTH } = await mod('/src/domain/settings.js');
    expect(PANEL_WIDTH.rightMin === PANEL_WIDTH.rail + PANEL_WIDTH.min, 'the narrowest right panel is not as wide as the narrowest left panel');
    expect(a.state.settings.leftWidth === PANEL_WIDTH.min, () => `the left panel starts at ${a.state.settings.leftWidth}`);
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
  ['start page › the shortcuts and screen changes fill whole rows; a picture file makes a new design', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await until(() => !a.transitionRunning() && !document.querySelector('#start-page').hidden, 6000, 'the start page');
    const tiles = [...document.querySelectorAll('#start-page .start-actions > [data-start]')];
    expect(tiles.length === 12, `${tiles.length} shortcuts`);
    const rowsFull = (grid) => { const g = grid.getBoundingClientRect(); const last = [...grid.children].at(-1).getBoundingClientRect(); return Math.abs(last.right - g.right) < 2; };
    expect(rowsFull(document.querySelector('#start-page .start-actions')), 'the last row of shortcuts is not full');
    const chips = document.querySelector('#start-page .transition-chips');
    if (chips) expect(rowsFull(chips), 'the last row of screen changes is not full');
    expect(tiles.some((b) => b.dataset.start === 'picture-new' && b.querySelector('.icon') && b.querySelector('b').textContent.trim()), 'no picture shortcut');
    const before = a.state.docs.length;
    await a.pictureNew([{ file: await pngFile('start.png'), path: 'start.png' }]);
    await until(() => !a.transitionRunning() && a.state.docs.length === before + 1, 6000, 'the new design');
    expect(a.design().pages[0].elements.some((e) => e.type === 'image'), 'the picture is not in the new design');
  }],
  ['start page › every screen change has a name, an icon and a movement that plays in the preview', async () => {
    const tr2 = await mod('/src/ui/transition.js');
    const { TRANSITIONS } = await mod('/src/domain/settings.js');
    expect(TRANSITIONS.length === 21 && tr2.TRANSITION_KINDS.join() === TRANSITIONS.join(), () => `${TRANSITIONS.length} kinds`);
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:0;top:0;width:280px;height:180px;z-index:-1';
    box.innerHTML = tr2.previewHtml();
    document.body.append(box);
    const bad = [];
    try {
      for (const kind of TRANSITIONS) {
        const name = await tr(`transition.${kind}`);
        if (!name || name === `transition.${kind}`) bad.push(`${kind} has no name`);
        if (!(await tr(`transition.${kind}Tip`)) || (await tr(`transition.${kind}Tip`)) === `transition.${kind}Tip`) bad.push(`${kind} has no tip`);
        if (!tr2.TRANSITION_ICONS[kind]) bad.push(`${kind} has no icon`);
        if (kind === 'random' || kind === 'none') continue;
        const done = tr2.playPreview(box.firstElementChild, { kind, duration: 60 });
        await until(() => box.firstElementChild.dataset.playing === kind || !tr2.previewRunning(box.firstElementChild), 1000, `${kind} starts`);
        if (box.firstElementChild.dataset.playing !== kind) bad.push(`${kind} does not play`);
        await done;
      }
    } finally { box.remove(); }
    expect(!bad.length, () => bad.join('; '));
  }],
  ['right panel › the tabs are plain buttons: the chosen one is marked by colour, with no lines above or below', async () => {
    await fresh();
    app().updateSettings({ rightOpen: true }, { quiet: true });
    const strip = await until(() => document.querySelector('#right-panel .prop-tabs'), 3000, 'the tabs');
    const cs = getComputedStyle(strip);
    expect(cs.borderBottomStyle === 'none' && cs.borderTopStyle === 'none', 'the tab row has a line');
    const on = strip.querySelector('.tab.active');
    const c = getComputedStyle(on);
    expect(c.boxShadow === 'none' && c.borderTopStyle === 'none' && c.borderBottomStyle === 'none', () => `the chosen tab has lines: ${c.boxShadow} ${c.borderTop} ${c.borderBottom}`);
    expect(c.backgroundColor !== getComputedStyle(strip.querySelector('.tab:not(.active)')).backgroundColor, 'the chosen tab is not coloured');
  }],
  ['settings › the Screen change tab fits its window: every kind in full rows, no name cut, every row in sight', async () => {
    const { openSettings } = await mod('/src/ui/appdialogs.js');
    openSettings(app().api, 'transition');
    const pane = await until(() => document.querySelector('.settings-dialog .settings-transition-chips') && document.querySelector('.settings-dialog .settings-pane'), 3000, 'the settings');
    try {
      const chips = pane.querySelector('.settings-transition-chips');
      const cut = [...chips.querySelectorAll('.anim-chip span')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent);
      expect(!cut.length, () => `cut: ${cut.join(', ')}`);
      const last = [...chips.children].at(-1).getBoundingClientRect();
      expect(Math.abs(last.right - chips.getBoundingClientRect().right) < 2, 'the last row of kinds is not full');
      const bottom = Math.max(...[...pane.querySelectorAll('.row, .transition-side')].map((e) => e.getBoundingClientRect().bottom));
      expect(bottom <= pane.getBoundingClientRect().bottom + 1, () => `the tab ends at ${Math.round(bottom)}, below the window (${Math.round(pane.getBoundingClientRect().bottom)})`);
    } finally { document.querySelector('.settings-dialog [data-dialog-button="close"]')?.click(); await settle(); }
  }, { web: true }],
  ['brand › the style buttons name their style in the size of the category titles, none cut, every row full', async () => {
    await fresh();
    app().updateSettings({ leftOpen: true, leftTab: 'brand' }, { quiet: true });
    const grid = await until(() => document.querySelector('#left-panel .style-grid'), 3000, 'the styles');
    await settle();
    const tiles = [...grid.children];
    const title = getComputedStyle(grid.closest('.lib-section').querySelector('h3')).fontSize;
    expect(getComputedStyle(tiles[0]).fontSize === title, () => `names are ${getComputedStyle(tiles[0]).fontSize}, the category titles ${title}`);
    const cut = tiles.filter((b) => { const n = b.querySelector('span'); return n.scrollWidth > n.clientWidth; }).map((b) => b.textContent.trim());
    expect(!cut.length, () => `cut: ${cut.join(', ')}`);
    expect(Math.abs(tiles.at(-1).getBoundingClientRect().right - grid.getBoundingClientRect().right) < 2, 'the last row is not full');
  }],
  ['draw › every brush draws its own look; the tab shows icon buttons in full rows and a custom colour', async () => {
    await fresh();
    const a = app();
    const { BRUSHES, BRUSH_ICONS } = await mod('/src/design/brushes.js');
    const { drawElement } = await mod('/src/design/stage.js');
    const { pageSvg } = await mod('/src/design/render.js');
    expect(BRUSHES.length + 1 === 12, () => `${BRUSHES.length} brushes and the eraser do not make two rows of 6`);
    const looks = new Set();
    for (const b of BRUSHES) {
      const pts = Array.from({ length: 20 }, (_, k) => [100 + k * 15, 300 + Math.sin(k / 2) * 30, 0.5]);
      const el = drawElement(pts, { color: '#123456', size: 10, brush: b }, false);
      expect(el.type === 'draw' && el.d && el.w > 0 && el.h > 0, `${b} makes no stroke`);
      const svg = pageSvg(a.design(), { ...a.view().page, elements: [el] });
      expect(svg.includes('#123456'), `${b} is not drawn in its colour`);
      looks.add(`${el.mode} ${el.size} ${(svg.match(/<path/g) ?? []).length} ${/dasharray/.test(svg)} ${/opacity/.test(svg)} ${/[CQ]/.test(el.d)}`);
      expect(BRUSH_ICONS[b] && (await tr(`brush.${b}`)) !== `brush.${b}` && (await tr(`brush.${b}Tip`)) !== `brush.${b}Tip`, `${b} has no icon, name or tip`);
    }
    expect(looks.size === BRUSHES.length, () => `only ${looks.size} different looks for ${BRUSHES.length} brushes`);
    const straight = drawElement([[0, 0, 0.5], [50, 80, 0.5], [100, 0, 0.5]], { color: '#000', size: 4, brush: 'straight' }, false);
    expect(!/[CQ]/.test(straight.d), 'the straight line bends');
    a.updateSettings({ leftOpen: true, leftTab: 'draw' }, { quiet: true });
    const tools = await until(() => document.querySelector('#left-panel .draw-tools'), 3000, 'the draw tab');
    const buttons = [...tools.children];
    expect(buttons.length === 12 && buttons.every((b) => b.title && b.querySelector('.icon') && !b.querySelector('span')), 'the tools are not icon buttons with tooltips');
    expect(Math.abs(buttons.at(-1).getBoundingClientRect().right - tools.getBoundingClientRect().right) < 2, 'the last row of tools is not full');
    tools.querySelector('[data-brush="neon"]').click();
    await settle();
    expect(a.api.tool() === 'draw' && a.state.settings.brush === 'neon', 'a brush button does not choose it');
    document.querySelector('#left-panel [data-pen-color-custom]').click();
    await until(() => document.querySelector('.color-pop, [class*="color-pop"]'), 2000, 'the custom colour does not open the colour editor');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  }],
  ['library › the tables end in a Custom tile, in full rows, that opens the size grid', async () => {
    await fresh();
    app().updateSettings({ leftOpen: true, leftTab: 'tools' }, { quiet: true });
    const tile = await until(() => document.querySelector('#left-panel [data-table-custom]'), 3000, 'no custom table tile');
    const grid = tile.parentElement;
    expect(Math.abs(grid.lastElementChild.getBoundingClientRect().right - grid.getBoundingClientRect().right) < 2, 'the last row of tables is not full');
    tile.click();
    await until(() => document.querySelector('.table-pick [data-table-grid]'), 2000, 'the size grid does not open');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(!document.querySelector('.table-pick'), 'Escape does not close the size grid');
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
    const tools = { toolSelect: 'select', toolHand: 'hand', toolText: 'text', toolSticky: 'sticky', toolRect: 'shape:rect', toolRoundRect: 'shape:roundrect', toolEllipse: 'shape:ellipse', toolTriangle: 'shape:triangle', toolStar: 'shape:star', toolDiamond: 'shape:diamond', toolHexagon: 'shape:hexagon', toolHeart: 'shape:heart', toolSpeech: 'shape:speech', toolLine: 'line', toolArrow: 'arrow', toolFrame: 'frame', toolDraw: 'draw', toolEraser: 'eraser' };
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
  ['library › the rail starts with Tools (pages live in the bottom panel); every category of Elements folds by its title, all fold and unfold at once, and searching opens them', async () => {
    const a = app();
    await fresh();
    const order = [...document.querySelectorAll('#left-panel .rail-tab')].map((b) => b.dataset.leftTab);
    expect(order[0] === 'tools' && !order.includes('elements') && !order.includes('pages'), () => `rail order ${order.join(',')}`);
    const right = [...document.querySelectorAll('#right-panel [data-right-tab]')].map((b) => b.dataset.rightTab);
    expect(!right.includes('page') && right.includes('props'), () => `right tabs ${right.join(',')}`);
    a.updateSettings({ leftOpen: true, leftTab: 'tools', libFolded: [] }, { quiet: true });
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
    await leftTab('tools');
    expect(leftPanel().querySelectorAll('.lib-tile.shape-tile').length >= ids.length, 'the panel does not list every shape');
  }],
  ['library › each left tab shows its content and the search filters it', async () => {
    await fresh();
    for (const tab of ['templates', 'tools', 'text', 'uploads', 'draw', 'background', 'brand', 'layers', 'pages']) {
      await leftTab(tab);
      expect(leftPanel().querySelector('.lib-body').children.length, `the ${tab} tab is empty`);
    }
    await leftTab('tools');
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
    await leftTab('tools');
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
    area.blur();
    area.dispatchEvent(new FocusEvent('blur')); // (a window without the keyboard sends none itself)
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
    const right = navs[1].getBoundingClientRect();
    expect(Math.abs(right.right - strip.getBoundingClientRect().right) <= 10, () => `› is not at the right edge (${right.right} of ${strip.getBoundingClientRect().right})`);
    const head = strip.querySelector('.strip-head');
    expect(head && head.querySelector('[data-command="present"]') && head.getBoundingClientRect().bottom <= right.top + 1, 'the strip\'s buttons are not on a row of their own above ‹ ›');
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
  ['pages › a page is deleted from the strip, renamed from its menu, and pages picked with Ctrl/Shift+click go at once', async () => {
    const a = app();
    await fresh('presentation');
    for (let i = 0; i < 5; i += 1) await a.pageCommand('append', 0);
    await settle();
    expect(a.design().pages.length === 6, 'not 6 pages');
    const clickPage = async (sel, opts = {}) => { const el = document.querySelector(sel); expect(el, `no ${sel}`); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...opts })); await settle(); };
    // one page from the strip (its delete button)
    const del = document.querySelector('#page-strip [data-strip-delete="5"]');
    expect(del, 'the strip pages have no delete button');
    del.click();
    await settle();
    expect(a.design().pages.length === 5, 'the strip did not delete the page');
    // one more with the Delete key on a strip page
    const fifth = document.querySelector('#page-strip [data-strip-page="4"]');
    fifth.focus();
    fifth.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await settle();
    expect(a.design().pages.length === 4, 'the Delete key did not delete the page');
    // pick 1–2 with Shift and 3 with Ctrl in the strip, then delete them at once
    await clickPage('#page-strip [data-strip-page="1"]');
    await clickPage('#page-strip [data-strip-page="2"]', { shiftKey: true });
    await clickPage('#page-strip [data-strip-page="3"]', { ctrlKey: true });
    expect(JSON.stringify(a.pagePicks()) === '[1,2,3]', () => `picked ${JSON.stringify(a.pagePicks())}`);
    expect(document.querySelectorAll('#page-strip .strip-page.picked').length === 3, 'the picked pages are not marked');
    const all = document.querySelector('#page-strip [data-pages-delete]');
    expect(all && all.textContent.includes('3'), 'no "delete 3 pages" button');
    all.click();
    await settle();
    expect(a.design().pages.length === 1 && a.pagePicks().length === 0, () => `${a.design().pages.length} pages left`);
    expect(!document.querySelector('#page-strip [data-strip-delete]'), 'the last page can be deleted');
  }],
  ['panels › the left panel has a menu for what is under the pointer: a layer, a library item, the panel; a strip page has its own', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    const menuOn = async (sel) => {
      closeMenus();
      const el = document.querySelector(sel);
      expect(el, `no ${sel}`);
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 5, clientY: r.top + 5 }));
      await settle();
      return [...document.querySelectorAll('.popup-menu .menu-item .menu-label')].map((x) => x.textContent.trim());
    };
    a.updateSettings({ leftOpen: true, bottomOpen: true, bottomTab: 'pages' }, { quiet: true });
    await settle();
    let labels = await menuOn('#page-strip [data-strip-page="0"]');
    expect(labels.includes(await tr('page.rename')) && labels.includes(await tr('page.duplicate')) && labels.includes(await tr('page.delete')), () => `page menu: ${labels}`);
    (await menuItem(await tr('page.rename'))).click();
    const box = await dialogBox();
    fill(box, { name: 'Cover' });
    press(box, 'ok');
    await until(() => a.design().pages[0].name === 'Cover', 3000, 'the page was not renamed');
    a.updateSettings({ leftTab: 'layers' }, { quiet: true });
    await settle();
    labels = await menuOn('#left-panel [data-layer]');
    expect(labels.includes(await tr('cmd.bringFront')) && labels.includes(await tr('layers.lock')), () => `layer menu: ${labels}`);
    a.updateSettings({ leftTab: 'tools' }, { quiet: true });
    await settle();
    labels = await menuOn('#left-panel [data-item]');
    expect(labels.includes(await tr('lib.insert')), () => `item menu: ${labels}`);
    const before = a.api.count('shape');
    (await menuItem(await tr('lib.insert'))).click();
    await settle();
    expect(a.api.count('shape') === before + 1, 'the item menu did not add it');
    labels = await menuOn('#left-panel .left-titlebar, #left-panel .lib-fold-all');
    expect(labels.includes(await tr('panel.close')), () => `panel menu: ${labels}`);
    closeMenus();
  }, WEB],
  ['properties › the colours of the design show as chips with their uses, and editing one changes it everywhere', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    a.setProp('fill', '#123456');
    await add({ kind: 'shape', shape: 'ellipse' });
    a.setProp('fill', '#123456');
    a.updateSettings({ rightTab: 'design', rightOpen: true }, { quiet: true });
    await settle();
    const row = await until(() => document.querySelector('#right-panel .dc-row [data-replace-color="#123456"]')?.closest('.dc-row'), 3000, 'the colour row');
    const chip = row.querySelector('.color-chip i');
    expect(chip && getComputedStyle(chip).backgroundColor === 'rgb(18, 52, 86)', () => `the chip is ${chip && getComputedStyle(chip).backgroundColor}`);
    expect(row.textContent.includes('#123456') && row.textContent.includes(await tr('props.colorUses', { n: 2 })), () => `row: ${row.textContent}`);
    expect(row.querySelector('[data-color-copy]') && row.querySelector('[data-color-brand]'), 'no copy or brand button');
    row.querySelector('[data-replace-color]').click();
    const code = await until(() => document.querySelector('.color-pop .color-code'), 3000, 'the colour editor');
    code.value = '#654321';
    document.querySelector('.color-pop [data-apply-code]').click();
    await until(() => a.view().page.elements.filter((e) => e.fill === '#654321').length === 2, 3000, 'both shapes to change');
    closeMenus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }],
  ['settings › the AI tab connects a model service: tiles, key, address, model, and a check that asks it', async () => {
    const a = app();
    const before = a.state.settings.ai;
    const ai = fakeAi('OK');
    const done = exec('settings');
    try {
      const box = await dialogBox('settings');
      box.querySelector('[data-settings-tab="ai"]').click();
      await settle();
      const tiles = [...box.querySelectorAll('[data-ai-provider]')].map((b) => b.dataset.aiProvider);
      for (const id of ['none', 'anthropic', 'openai', 'gemini', 'ollama', 'custom']) expect(tiles.includes(id), `no ${id} tile`);
      box.querySelector('[data-ai-provider="gemini"]').click();
      await settle();
      expect(a.state.settings.ai.provider === 'gemini', 'the tile did not choose it');
      const key = box.querySelector('[data-ai="key"]');
      expect(key.type === 'password', 'the key is shown as typed');
      expect(box.querySelector('[data-ai-test]').disabled, 'the check works without a key');
      key.value = 'g-key';
      key.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(a.state.settings.ai.providers.gemini.key === 'g-key', 'the key is not kept');
      box.querySelector('[data-ai-test]').click();
      await until(() => box.querySelector('[data-ai-result]').classList.contains('ok'), 4000, 'the check to answer');
      expect(ai.sent[0].url.includes('gemini-2.5-pro:generateContent') && ai.sent[0].headers['x-goog-api-key'] === 'g-key', () => `asked ${ai.sent[0]?.url}`);
      const pane = box.querySelector('.settings-pane');
      expect(pane.scrollHeight <= pane.clientHeight + 1, 'the AI tab scrolls');
      press(box, 'close');
      await done;
    } finally { ai.restore(); a.updateSettings({ ai: before }, { quiet: true }); }
  }, WEB],
  ['elements › My items keeps pictures and elements of the user, with copy, cut, paste and a menu', async () => {
    const a = app();
    await fresh();
    a.updateSettings({ leftTab: 'tools', leftOpen: true }, { quiet: true });
    for (const m of [...a.state.mine]) await a.mineAction('delete', m.id);
    // a picture file (the formats offered include BMP, GIF, WebP and AVIF)
    const n = await a.addMineFiles([await pngFile()]);
    expect(n === 1 && a.state.mine[0]?.type === 'image', 'the picture was not added');
    // the selection as an item
    const el = await add({ kind: 'shape', shape: 'star' });
    a.view().select([el.id]);
    await a.mineFromElements([el]);
    expect(a.state.mine[0]?.type === 'elements', 'the elements were not added');
    await settle();
    const tiles = document.querySelectorAll('#left-panel [data-section="mine"] [data-mine]');
    expect(tiles.length === 2 && tiles[0].querySelector('img'), 'the items are not shown with their pictures');
    // a click adds it to the design
    const before = a.api.count('shape');
    tiles[0].click();
    await settle();
    expect(a.api.count('shape') === before + 1, 'clicking the item did not add it');
    // copy and paste: a copy of it in My items; cut: it is gone and pastes back
    await a.copyMine(a.state.mine[0].id);
    await a.pasteMine();
    expect(a.state.mine.length === 3 && a.state.mine[0].type === 'elements', () => `after paste ${a.state.mine.map((m) => m.type)}`);
    const id = a.state.mine[0].id;
    await a.copyMine(id, true);
    expect(!a.state.mine.some((m) => m.id === id) && a.state.mine.length === 2, 'cut did not take it out');
    await a.pasteMine();
    expect(a.state.mine.length === 3, 'the cut item did not paste back');
    // the menu of an item has cut, copy and paste
    closeMenus();
    const tile = document.querySelector('#left-panel [data-section="mine"] [data-mine]');
    const r = tile.getBoundingClientRect();
    tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 4, clientY: r.top + 4 }));
    await settle();
    const labels = [...document.querySelectorAll('.popup-menu .menu-item .menu-label')].map((x) => x.textContent.trim());
    for (const k of ['cmd.cut', 'cmd.copy', 'cmd.paste', 'mine.delete']) expect(labels.includes(await tr(k)), () => `menu: ${labels}`);
    closeMenus();
    for (const m of [...a.state.mine]) await a.mineAction('delete', m.id);
  }, WEB],
  ['pages › the bottom panel has tabs: the pages, the page\'s speaker notes, and the history to go back to a step', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    await add({ kind: 'shape', shape: 'ellipse' });
    const strip = document.querySelector('#page-strip');
    strip.querySelector('[data-bottom-tab="notes"]').click();
    await settle();
    const area = strip.querySelector('.strip-notes textarea');
    expect(area, 'no notes tab');
    area.value = 'Say hello first';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(a.view().page.notes === 'Say hello first', 'the notes are not kept on the page');
    strip.querySelector('[data-bottom-tab="history"]').click();
    await settle();
    const steps = [...strip.querySelectorAll('[data-history]')];
    expect(steps.length >= 3 && steps.at(-1).classList.contains('on'), () => `${steps.length} steps`);
    expect(steps.every((b) => b.querySelector('.history-label').textContent.trim()), 'a step has no name');
    const shapes = a.api.count('shape');
    steps.at(-3).click();
    await settle();
    expect(a.api.count('shape') === shapes - 1 || a.api.count('shape') < shapes, 'going back in the history did not undo');
    strip.querySelector('[data-bottom-tab="pages"]').click();
    await settle();
    expect(strip.querySelector('[data-strip-page]'), 'the pages tab does not come back');
  }],
  ['panels › folded, the right panel is a rail of its tabs with their icons and names', async () => {
    await fresh();
    if (app().state.settings.rightOpen) await exec('rightPanel');
    await settle();
    expect(document.querySelector('#right-panel .right-titlebar .panel-fold[aria-expanded="false"]'), 'no unfold button in the folded title bar');
    const rail = document.querySelector('#right-panel .right-rail');
    expect(rail && rail.getBoundingClientRect().width >= 40, 'the folded right panel is gone');
    const tabs = [...rail.querySelectorAll('[data-right-tab]')];
    expect(tabs.length === 3 && tabs.every((b) => b.querySelector('.icon') && b.textContent.trim()), 'the rail has not every tab with its icon and name');
    const cut = tabs.filter((b) => { const s = b.querySelector('span'); return s.scrollWidth > s.clientWidth + 1; });
    expect(!cut.length, () => `names cut off: ${cut.map((b) => b.textContent).join(', ')}`);
    tabs.find((b) => b.dataset.rightTab === 'design').click();
    await settle();
    expect(app().state.settings.rightOpen && app().state.settings.rightTab === 'design', 'a tab does not open the panel on it');
    const bar = document.querySelector('#right-panel .right-titlebar');
    expect(bar && bar.querySelector('h2 .icon') && bar.textContent.trim() === await tr('panel.rightTitle'), 'the right panel has no title bar with its icon and name');
    const fold = bar.querySelector('.panel-fold');
    expect(fold && fold.getBoundingClientRect().right > bar.getBoundingClientRect().right - 12, 'the fold button is not at the right end of the title bar');
    expect(Math.abs(bar.getBoundingClientRect().height - document.querySelector('#left-panel .left-titlebar').getBoundingClientRect().height) < 1, 'the two title bars differ in height');
    fold.click();
    await settle();
    expect(!app().state.settings.rightOpen, 'the fold button does not fold the panel');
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
  ['animation › every kind has a canvas style and a finite video frame', async () => {
    await fresh();
    const el = await add({ kind: 'shape', shape: 'star' });
    select(el);
    await rightTab('animate');
    const { ANIMATIONS } = await mod('/src/design/library.js');
    const { animateElement } = await mod('/src/design/exporter.js');
    expect(ANIMATIONS.length >= 24, () => `only ${ANIMATIONS.length} animations`);
    const rules = [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules]; } catch { return []; } }).map((r) => r.cssText).join('\n');
    const shape = app().design().pages[0].elements.find((e) => e.id === el.id);
    for (const kind of ANIMATIONS.filter((k) => k !== 'none')) {
      expect(rules.includes(`.anim-${kind} `), `${kind}: no canvas style`);
      expect(rules.includes(`.demo-${kind} `), `${kind}: no preview on its tile`);
      for (const p of [0, 0.3, 0.7, 1]) {
        const f = animateElement(shape, kind, p);
        for (const key of ['x', 'y', 'w', 'h']) expect(Number.isFinite(f[key]), () => `${kind} at ${p}: ${key} is ${f[key]}`);
        expect(f.opacity === undefined || (f.opacity >= 0 && f.opacity <= 1), () => `${kind} at ${p}: opacity ${f.opacity}`);
      }
      expect(animateElement(shape, kind, 1) === shape, `${kind}: the last frame is not the element`);
      app().setProp('anim.kind', kind);
      await settle();
      expect(document.querySelector(`#right-panel [data-anim="${kind}"].on`), `${kind}: its tile is not marked`);
    }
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
  ['files › a design with a video, its first picture, a sound and comments saves and opens again', async () => {
    const a = app();
    await fresh();
    const video = await a.insertVideo({ file: await webmFile(), path: 'clip.webm', web: true });
    await a.chooseAudio({ file: wavFile(), path: 'tone.wav', web: true });
    select(video);
    await a.addCommentFlow('Shorter clip?');
    const src = video.src;
    const save = fakeSave();
    try {
      await exec('save');
      const bytes = save.bytes(save.saved[0]);
      await a.openFile({ file: new File([bytes], 'media.mdsn'), path: 'media.mdsn' });
      await until(() => a.activeDoc().name === 'media.mdsn', 4000, 'the opened file');
      const el = els().find((x) => x.type === 'video');
      expect(el?.src === src && String(el.poster).startsWith('data:image/jpeg'), 'the video or its picture changed');
      expect(a.design().audio?.src.startsWith('data:audio/wav') && a.design().audio.name === 'tone.wav', 'the sound is gone');
      expect(a.view().page.comments?.[0]?.text === 'Shorter clip?', 'the comment is gone');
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
  ['tutorial › the popup at start says what the program is, offers the tutorial and can stop showing itself', async () => {
    const a = app();
    a.updateSettings({ tutorialAtStart: true }, { quiet: true });
    const done = a.offerTutorial();
    const box = await dialogBox('tutorialOffer');
    expect(box.querySelector('.intro-text')?.textContent === await tr('tut.introText'), 'no description of the program');
    expect(box.querySelectorAll('.intro-points li').length === 4, 'no feature points');
    const again = box.querySelector('[data-tutorial-again]');
    expect(again?.checked, '"show this at start" is not on');
    for (const sel of ['.popup-body']) { const el = box.querySelector(sel); expect(el.scrollHeight <= el.clientHeight + 1, () => `${sel} scrolls`); }
    again.click();
    press(box, 'no');
    const result = await done;
    expect(result.answer === 'no' && result.show === false, () => JSON.stringify(result));
    expect(a.state.settings.tutorialAtStart === false, 'the setting stayed on');
    a.updateSettings({ tutorialAtStart: true }, { quiet: true });
  }, WEB],
  ['text › text added with the Text button is picked and moved by dragging it', async () => {
    await fresh();
    await exec('addText');
    await settle();
    const v = app().view();
    if (v.editing) { v.finishTextEdit(); await settle(); }
    const el = last();
    expect(el?.type === 'text', 'no text added');
    v.select([]);
    await settle();
    const x0 = el.x;
    const y0 = el.y;
    await click(el.x + el.w / 2, el.y + el.h / 2);
    expect(selected()[0]?.id === el.id, () => `a click did not select it (tool ${v.tool}, editing ${Boolean(v.editing)})`);
    if (v.editing) { v.finishTextEdit(); await settle(); }
    await drag({ x: el.x + el.w / 2, y: el.y + el.h / 2 }, { x: el.x + el.w / 2 + 120, y: el.y + el.h / 2 + 60 });
    const moved = last();
    expect(Math.abs(moved.x - x0 - 120) < 4 && Math.abs(moved.y - y0 - 60) < 4, () => `moved by ${moved.x - x0}, ${moved.y - y0}`);
  }],
  ['text › text placed with the Text tool and typed in is picked and moved by dragging it', async () => {
    await fresh();
    await exec('toolText');
    await click(200, 200);
    const v = app().view();
    await until(() => v.editing, 3000, 'the text editor');
    const box = document.querySelector('.design-view textarea, .design-view [contenteditable]');
    expect(box, 'no text box');
    if (box.tagName === 'TEXTAREA') box.value = 'Hello'; else box.textContent = 'Hello';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    v.finishTextEdit();
    await settle();
    const el = last();
    expect(el?.type === 'text' && el.text === 'Hello', () => `no text: ${JSON.stringify(el?.text)}`);
    v.select([]);
    await settle();
    const x0 = el.x;
    await click(el.x + Math.min(20, el.w / 2), el.y + el.h / 2);
    expect(selected()[0]?.id === el.id, () => `a click did not select it (tool ${v.tool})`);
    await drag({ x: el.x + Math.min(20, el.w / 2), y: el.y + el.h / 2 }, { x: el.x + Math.min(20, el.w / 2) + 150, y: el.y + el.h / 2 + 40 });
    expect(Math.abs(last().x - x0 - 150) < 4, () => `moved by ${last().x - x0} (tool ${v.tool}, editing ${Boolean(v.editing)})`);
  }],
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
    for (const tab of ['templates', 'tools', 'text', 'uploads', 'draw', 'background', 'brand', 'layers', 'pages']) await leftTab(tab);
    await add({ kind: 'shape', shape: 'star' });
    for (const tab of ['props', 'animate', 'page', 'design']) await rightTab(tab);
    await a.showStartPage();
    await until(() => !a.transitionRunning(), 6000, 'the start page');
    const missing = a.missingText().filter((k) => k.startsWith('en:'));
    a.updateSettings({ language: 'ko' });
    expect(!missing.length, () => `missing in English: ${missing.slice(0, 8).join(', ')}`);
    expect(document.documentElement.lang === 'ko', 'not Korean again');
  }],
  ['guides › a guide dragged from the ruler stays, moves and goes when dragged off the page', async () => {
    const a = app();
    const v = await fresh();
    if (!a.state.settings.showRulers) await exec('showRulers');
    const ruler = v.el.querySelector('.ruler-h');
    const r = ruler.getBoundingClientRect();
    const to = at(0, 300);
    const base = { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
    ruler.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: to.clientX + 80, clientY: r.top + r.height / 2 }));
    globalThis.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: to.clientX + 80, clientY: to.clientY }));
    globalThis.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, clientX: to.clientX + 80, clientY: to.clientY }));
    await settle();
    expect(a.design().guides?.y?.length === 1 && Math.abs(a.design().guides.y[0] - 300) < 30, () => `guides ${JSON.stringify(a.design().guides)}`);
    expect(v.el.querySelectorAll('[data-guide="y"]').length === 1, 'the guide is not drawn');
    await exec('undo');
    expect(!a.design().guides?.y?.length, 'undo kept the guide');
    await exec('showMargins');
    expect(v.el.querySelector('.guide-margin'), 'no margin box');
    await exec('showMargins');
  }],
  ['alt text › a picture or shape gets a description that the page reads out', async () => {
    await fresh();
    await add({ kind: 'shape', shape: 'rect' });
    await rightTab('props');
    const area = await until(() => rightPanel().querySelector('textarea[data-prop="alt"]'), 3000, 'the alt text box');
    area.value = 'A red box';
    area.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(selected()[0].alt === 'A red box', () => `alt ${selected()[0].alt}`);
    expect(app().view().el.querySelector('[role="img"][aria-label="A red box"]'), 'the page does not read it out');
  }],
  ['comments › a comment on an element shows a pin, opens the tab, resolves and goes', async () => {
    const a = app();
    await fresh();
    const box = await add({ kind: 'shape', shape: 'rect' });
    select(box);
    a.updateSettings({ bottomOpen: true, bottomTab: 'pages' }, { quiet: true });
    await a.addCommentFlow('Make it blue');
    await settle();
    const pin = await until(() => document.querySelector(`.comment-pin[data-comment-pin="${box.id}"]`), 3000, 'the pin');
    expect(pin.textContent === '1', 'the pin does not count');
    a.view().select([]);
    a.updateSettings({ bottomTab: 'pages' }, { quiet: true });
    pin.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 3 }));
    await settle();
    expect(a.state.settings.bottomTab === 'comments' && selected()[0]?.id === box.id, 'the pin did not open the comment');
    const item = await until(() => document.querySelector('.comment-item.on'), 3000, 'the comment');
    expect(item.textContent.includes('Make it blue'), 'not the comment');
    // typed in the tab
    const area = document.querySelector('[data-comment-text]');
    area.value = 'And bigger';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-comment-form]').requestSubmit();
    await until(() => a.view().page.comments.length === 2, 3000, 'the second comment');
    document.querySelector(`[data-comment-done="${a.view().page.comments[0].id}"]`).click();
    await settle();
    expect(a.view().page.comments[0].done && document.querySelector('.comment-pin').textContent === '1', 'not resolved');
    document.querySelector(`[data-comment-delete="${a.view().page.comments[1].id}"]`).click();
    await settle();
    expect(a.view().page.comments.length === 1 && !document.querySelector('.comment-pin'), 'not deleted');
    await exec('undo');
    expect(a.view().page.comments.length === 2, 'undo did not bring it back');
  }],
  ['styles › a style tile recolours the design and sets its fonts; the check boxes choose which', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'text', preset: 'heading' });
    await leftTab('brand');
    const fontsBox = leftPanel().querySelector('[data-style-part="fonts"]');
    fontsBox.checked = false;
    fontsBox.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const font = selected()[0]?.font ?? els()[0].font;
    (await until(() => leftPanel().querySelector('[data-style-apply="night"]'), 3000, 'the Night tile')).click();
    await settle();
    expect(a.view().page.background.color === '#0f172a', () => `background ${a.view().page.background.color}`);
    expect(els()[0].font === font, 'the font changed with fonts off');
    a.state.styleParts = { colors: true, fonts: true };
    a.applyStylePreset('elegant');
    expect(els()[0].font === "'Times New Roman'", () => `font ${els()[0].font}`);
  }],
  ['toolbar › the two rows fit and follow the kind of design; a table button in every kind, no tutorial button', async () => {
    const a = app();
    const { KIND_TOOLS } = await mod('/src/ui/kinds.js');
    const seen = new Set();
    for (const [preset, kind] of [['instagramPost', 'social'], ['presentation', 'presentation'], ['a4Portrait', 'print'], ['naverBlogTitle', 'social'], ['daumCafeCover', 'social']]) {
      const known = a.state.presets.find((p) => p.id === preset) ?? a.state.presets.find((p) => (preset.startsWith('naver') ? p.group === 'naver' : preset.startsWith('daum') ? p.group === 'daum' : p.group === kind));
      await fresh(known.id);
      const first = [...document.querySelectorAll('#toolbar [data-kind-insert] [data-command]')].map((b) => b.dataset.command);
      expect(first.join() === KIND_TOOLS[kind].insert.join(), () => `${known.id}: ${first.join()}`);
      expect(first.includes('table'), `${kind}: no table button`);
      expect(!document.querySelector('#toolbar [data-command="tutorial"]'), 'a tutorial button on the toolbar');
      const second = document.querySelector('#formatbar');
      for (const id of KIND_TOOLS[kind].page) expect(second.querySelector(`[data-command="${id}"], [data-action="${id}"]`) || id === 'animate', `${kind}: ${id} is not in the second row`);
      expect(second.scrollWidth <= second.clientWidth + 1, () => `${kind}: the second row is ${second.scrollWidth - second.clientWidth} px too wide`);
      seen.add(first.join());
    }
    expect(seen.size === 3, () => `${seen.size} different rows for 3 kinds`);
  }],
  ['start page › no tutorial card; six Naver and six Daum examples fill a row each', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await until(() => !a.transitionRunning() && document.querySelector('#start-page [data-start="template"]'), 8000, 'the templates');
    await settle();
    expect(!document.querySelector('#start-page [data-start="lesson"]'), 'the tutorial card is still there');
    for (const group of ['naver', 'daum']) {
      const ids = a.state.templates.filter((tpl) => tpl.category === group).map((tpl) => tpl.id);
      expect(ids.length === 6, () => `${ids.length} ${group} examples`);
      const tops = new Set(ids.map((id) => Math.round(document.querySelector(`#start-page .template-all [data-value="${id}"]`).getBoundingClientRect().top)));
      if (innerWidth >= 1200) expect(tops.size === 1, () => `the ${group} examples stand on ${tops.size} rows`);
      expect(a.state.presets.filter((p) => p.group === group).length === 6, `not 6 ${group} sizes`);
    }
  }],
  ['context menu › a text has its font, size, style and alignment at once, and they work', async () => {
    const a = app();
    await fresh();
    const el = await add({ kind: 'text', preset: 'heading' });
    const p = at(el.x + el.w / 2, el.y + el.h / 2);
    document.elementFromPoint(p.clientX, p.clientY).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...p }));
    const menu = await until(() => document.querySelector('.popup-menu'), 3000, 'the menu');
    const words = menu.textContent;
    for (const key of ['props.font', 'props.size', 'submenu.textStyle', 'submenu.textAlign']) expect(words.includes(await tr(key)), () => `no "${key}" in ${words.slice(0, 200)}`);
    expect(document.querySelectorAll('.popup-menu').length === 1, 'more than one menu');
    closeMenus();
    await until(() => !document.querySelector('.popup-menu'), 2000, 'the menu to close');
    // The page itself, and an element of another type, have menus of their own.
    const menus = new Set([words]);
    for (const item of [{ kind: 'shape', shape: 'rect' }, { kind: 'table', cols: 3, rows: 2 }, { kind: 'chart', chart: 'pie' }]) {
      a.view().page.elements.length = 0;
      const other = await add(item);
      const q = at(other.x + other.w / 2, other.y + other.h / 2);
      document.elementFromPoint(q.clientX, q.clientY).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, ...q }));
      menus.add((await until(() => document.querySelector('.popup-menu'), 3000, `the menu of ${item.kind}`)).textContent);
      closeMenus();
      await until(() => !document.querySelector('.popup-menu'), 2000, 'the menu to close');
    }
    expect(menus.size === 4, () => `${menus.size} different menus for 4 types`);
  }, WEB],
  ['library › shapes, lines, frames, grids and graphics are in colours that follow the theme', async () => {
    const a = app();
    await fresh();
    await leftTab('tools');
    const before = { theme: a.state.settings.theme, folded: a.state.settings.libFolded };
    a.updateSettings({ libFolded: [] }, { quiet: true });
    await settle();
    const colours = () => [...leftPanel().querySelectorAll('.lib-tile > svg.tint')].slice(0, 60).map((el) => getComputedStyle(el).color);
    try {
      const sets = [];
      for (const theme of ['light', 'dark']) {
        a.updateSettings({ theme }, { quiet: true });
        await settle();
        const now = colours();
        expect(now.length === 60, () => `${now.length} coloured tiles`);
        expect(new Set(now).size >= 8, () => `${theme}: only ${new Set(now).size} colours`);
        sets.push(now.join());
      }
      expect(sets[0] !== sets[1], 'the colours are the same in both themes');
      const cut = [...leftPanel().querySelectorAll('.lib-tile > svg')].filter((el) => { const s = el.getBoundingClientRect(); const t = el.parentElement.getBoundingClientRect(); return s.width < 14 || s.right > t.right + 0.5 || s.left < t.left - 0.5 || s.bottom > t.bottom + 0.5; });
      expect(!cut.length, () => `${cut.length} pictures cut off, first ${cut[0].parentElement.title}`);
      const loose = [...leftPanel().querySelectorAll('.lib-body .lib-grid')].filter((grid) => { const last = grid.lastElementChild.getBoundingClientRect(); return last.right < grid.getBoundingClientRect().right - 3; });
      expect(!loose.length, () => `${loose.length} sets with an unfilled last row: ${loose[0].className}`);
    } finally { a.updateSettings({ theme: before.theme, libFolded: before.folded }, { quiet: true }); }
  }],
  ['library › every ready-made block of "More" is added with its parts inside the page', async () => {
    const a = app();
    await fresh();
    const { BLOCK_IDS } = await mod('/src/design/blocks.js');
    expect(BLOCK_IDS.length >= 48, () => `${BLOCK_IDS.length} blocks`);
    for (const id of BLOCK_IDS) {
      a.view().page.elements.length = 0;
      await a.addItem({ kind: 'block', block: id });
      const el = last();
      expect(el, `${id}: nothing added`);
      expect(el.x >= -1 && el.y >= -1 && el.x + el.w <= 1081 && el.y + el.h <= 1081, () => `${id}: ${Math.round(el.x)},${Math.round(el.y)} ${Math.round(el.w)}×${Math.round(el.h)}`);
    }
  }],
  ['text › a list leaves room between its marker and the words, with two figures too', async () => {
    const { layoutText, listIndentOf } = await mod('/src/design/textlayout.js');
    const g = document.createElement('canvas').getContext('2d');
    for (const [list, count] of [['bullet', 3], ['number', 3], ['number', 12], ['number', 120]]) {
      const el = { type: 'text', list, size: 40, w: 600, lineHeight: 1.3, font: '', text: Array(count).fill('word').join('\n') };
      const { lines } = layoutText(el);
      g.font = '40px sans-serif';
      const marker = lines.at(-1).marker;
      const gap = listIndentOf(el, count, 40, '40px sans-serif') - g.measureText(marker).width;
      expect(gap >= 40 * 0.5, () => `${list} "${marker}": ${gap.toFixed(1)} px between the marker and the text`);
    }
  }],
  ['tools › the right panel shows the properties of the tool, and what it draws has them', async () => {
    const a = app();
    await fresh();
    const kept = a.state.settings.toolProps;
    a.updateSettings({ toolProps: {} }, { quiet: true });
    try {
      for (const tool of ['text', 'shape:star', 'line', 'arrow', 'sticky', 'frame', 'draw', 'eraser', 'hand', 'select']) {
        await rightTab('animate');
        a.api.setTool(tool);
        await settle();
        const panel = rightPanel();
        expect(a.state.settings.rightTab === 'props' || tool === 'select', `${tool}: the properties are not in front`);
        if (!['eraser', 'hand', 'select'].includes(tool)) expect(panel.querySelector('[data-prop], [data-fb-pen-size], [data-color-prop], [data-color]'), `${tool}: no properties`);
      }
      a.api.setTool('shape:star');
      await settle();
      a.setProp('fill', '#123456');
      a.setProp('strokeWidth', 7);
      await drag({ x: 200, y: 200 }, { x: 500, y: 500 });
      expect(last()?.shape === 'star' && last().fill === '#123456' && last().strokeWidth === 7, () => `drawn ${JSON.stringify(last())?.slice(0, 200)}`);
      a.api.setTool('shape:ellipse');
      await settle();
      await drag({ x: 600, y: 600 }, { x: 800, y: 800 });
      expect(last().fill === '#123456', 'the tool forgot its fill');
    } finally { a.api.setTool('select'); a.updateSettings({ toolProps: kept ?? {} }, { quiet: true }); }
  }],
  ['tooltips › everything in both side panels says what it is, in every tab and for every kind of element', async () => {
    const a = app();
    await fresh();
    const { titleAll } = await mod('/src/ui/tooltip.js');
    expect(typeof titleAll === 'function', 'no titleAll');
    const bare = (panel) => [...panel.querySelectorAll('button, input, select, textarea, .prop-label, .layer-name, .lib-tile')].filter((el) => !el.closest('[title]:not([title=""]), [data-tip]') && el.getClientRects().length);
    for (const tab of [...leftPanel().querySelectorAll('[data-left-tab]')].map((b) => b.dataset.leftTab)) {
      await leftTab(tab);
      const left = bare(leftPanel());
      expect(!left.length, () => `left ${tab}: ${left.length} without a tooltip, first ${left[0].outerHTML.slice(0, 140)}`);
    }
    for (const item of [{ kind: 'text', preset: 'heading' }, { kind: 'shape', shape: 'star' }, { kind: 'table', cols: 3, rows: 2 }, { kind: 'chart', chart: 'pie' }, null]) {
      if (item) select(await add(item)); else a.view().select([]);
      for (const tab of ['props', 'animate', 'design']) {
        await rightTab(tab);
        const right = bare(rightPanel());
        expect(!right.length, () => `right ${tab} (${item?.kind ?? 'page'}): ${right.length} without a tooltip, first ${right[0].outerHTML.slice(0, 140)}`);
      }
    }
  }],
  ['transitions › sixty kinds: each has a tile, moves the pages both ways and ends on the new one', async () => {
    const a = app();
    await fresh();
    await rightTab('animate');
    const { PAGE_TRANSITIONS, TRANSITION_GROUPS, playTransition } = await mod('/src/design/transitions.js');
    expect(PAGE_TRANSITIONS.length >= 60 && new Set(PAGE_TRANSITIONS).size === PAGE_TRANSITIONS.length, () => `${PAGE_TRANSITIONS.length} kinds`);
    for (const [group, kinds] of Object.entries(TRANSITION_GROUPS)) expect(kinds.length % 3 === 0, `${group}: its last row is not full`);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-3000px;top:0;width:320px;height:180px';
    host.innerHTML = '<div style="position:absolute;inset:0"></div><div style="position:absolute;inset:0"></div>';
    document.body.append(host);
    try {
      const [leaving, incoming] = host.children;
      for (const kind of PAGE_TRANSITIONS) {
        expect(rightPanel().querySelector(`[data-transition="${kind}"]`), `${kind}: no tile`);
        if (kind === 'none') continue;
        for (const dir of [1, -1]) {
          const played = playTransition(kind, incoming, leaving, { w: 320, h: 180, dir });
          expect(played?.animations.length === 2, `${kind}: nothing plays`);
          const looks = () => [incoming, leaving].map((el) => { const s = getComputedStyle(el); return [s.transform, s.opacity, s.clipPath, s.filter, s.maskImage, s.maskSize, s.maskPosition].join('|'); }).join('/');
          for (const anim of played.animations) { anim.pause(); anim.currentTime = 0; }
          const first = looks();
          for (const anim of played.animations) anim.currentTime = played.ms * 0.5;
          expect(looks() !== first, `${kind} (${dir}): the pages do not move`);
          for (const anim of played.animations) anim.finish();
          const end = getComputedStyle(incoming);
          expect(Number(end.opacity) > 0.99, `${kind}: the new page ends at opacity ${end.opacity}`);
          expect(new DOMMatrix(end.transform === 'none' ? '' : end.transform).toFloat64Array().every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 0.01), () => `${kind} (${dir}): ends at ${end.transform}`);
          for (const anim of played.animations) anim.cancel();
        }
      }
    } finally { host.remove(); }
  }],
  ['styles › every style works on every template: its background, readable text, its fonts, one after another', async () => {
    const a = app();
    const { STYLE_PRESETS, applyStyle, contrast } = await mod('/src/design/extras.js');
    const { walk } = await mod('/src/design/model.js');
    const HEX = /^#[0-9a-f]{6}$/i;
    const templates = a.state.templates.filter((tpl) => tpl.design);
    expect(STYLE_PRESETS.length >= 30 && templates.length >= 48, () => `${STYLE_PRESETS.length} styles, ${templates.length} templates`);
    const bad = [];
    for (const [k, tpl] of templates.entries()) {
      const d = structuredClone(tpl.design);
      for (let i = 0; i < STYLE_PRESETS.length; i += 1) {
        const style = STYLE_PRESETS[(i + k) % STYLE_PRESETS.length];
        applyStyle(d, style);
        const own = new Set(style.colors.map((c) => c.toLowerCase()));
        const grounds = d.pages.flatMap(({ background: bg }) => (bg.image ? [] : bg.gradient ? bg.gradient.stops.map((s) => s[1]) : [bg.color]));
        if (!grounds.every((c) => own.has(String(c).slice(0, 7).toLowerCase()))) bad.push(`${tpl.id} · ${style.id}: background ${grounds.join()}`);
        for (const page of d.pages) {
          const bg = page.background;
          const over = (el, u) => u.x < el.x + el.w && u.x + u.w > el.x && u.y < el.y + el.h && u.y + u.h > el.y;
          // Words that stand on the page itself (nothing under them).
          for (const [at, el] of page.elements.entries()) if (el.type === 'text' && !bg.image && !bg.gradient && HEX.test(el.color) && el.effect?.kind !== 'background' && !page.elements.slice(0, at).some((u) => over(el, u)) && contrast(el.color, bg.color) < 3) bad.push(`${tpl.id} · ${style.id}: text ${el.color} on ${bg.color}`);
          walk(page.elements, (el) => {
            if (['text', 'shape', 'table', 'chart'].includes(el.type) && ![style.heading, style.body].includes(el.font)) bad.push(`${tpl.id} · ${style.id}: font ${el.font}`);
            if (el.type === 'shape' && el.text && HEX.test(el.fill) && HEX.test(el.color) && contrast(el.fill, el.color) < 3) bad.push(`${tpl.id} · ${style.id}: ${el.color} on ${el.fill}`);
          });
        }
        const once = JSON.stringify(d);
        applyStyle(d, style);
        if (JSON.stringify(d) !== once) bad.push(`${tpl.id} · ${style.id}: a second time changes it again`);
      }
    }
    expect(!bad.length, () => `${bad.length} problems: ${bad.slice(0, 8).join(' ; ')}`);
  }],
  ['fonts › every font field opens a list in the colours of the theme, each name in its own font', async () => {
    const a = app();
    await fresh();
    await leftTab('brand');
    expect(!document.querySelector('input[list]'), 'a field still opens the list of the browser');
    const theme = a.state.settings.theme;
    try {
      for (const next of ['light', 'dark']) {
        a.updateSettings({ theme: next }, { quiet: true });
        await settle();
        for (const key of ['headingFont', 'bodyFont']) {
          const input = await until(() => leftPanel().querySelector(`[data-brand-font="${key}"]`), 2000, key);
          input.scrollIntoView({ block: 'center' });
          await settle();
          input.focus();
          input.click();
          const list = await until(() => document.querySelector('.combo-list'), 2000, 'the list');
          const surface = getComputedStyle(list).backgroundColor;
          const [r, g, b] = surface.match(/[\d.]+/g).map(Number);
          const light = (surface.startsWith('color(') ? 255 : 1) * (r + g + b) / 3;
          expect(next === 'dark' ? light < 110 : light > 200, () => `${next}: the list is ${surface}`);
          const item = [...list.querySelectorAll('[data-combo-value]')].find((x) => x.dataset.comboValue.includes('Georgia'));
          expect(item, 'no Georgia in the list');
          expect(/georgia/i.test(item.outerHTML) && [item, ...item.querySelectorAll('*')].some((x) => /georgia/i.test(getComputedStyle(x).fontFamily)), 'a name is not drawn in its font');
          item.click();
          await settle();
          expect(!document.querySelector('.combo-list'), 'the list stays open');
          expect(leftPanel().querySelector(`[data-brand-font="${key}"]`).value.includes('Georgia'), 'the choice is not in the field');
        }
      }
    } finally { a.updateSettings({ theme }, { quiet: true }); }
  }],
  ['video › a video shows its first picture, and the slide show plays it with the background sound', async () => {
    const a = app();
    await fresh();
    const el = await a.insertVideo({ file: await webmFile(), path: 'clip.webm', web: true });
    expect(el?.type === 'video' && el.natW === 160 && el.natH === 90, () => `video ${el?.natW}×${el?.natH}`);
    expect(String(el.poster).startsWith('data:image/jpeg'), 'no first picture');
    expect(a.view().el.querySelector('.video-badge'), 'no play sign on the page');
    await rightTab('props');
    expect(rightPanel().querySelector('[data-toggle="loop"]'), 'no video properties');
    await a.chooseAudio({ file: wavFile(), path: 'tone.wav', web: true });
    await exec('present');
    const p = await until(() => document.querySelector('.presenter'), 3000, 'the presenter');
    const video = await until(() => p.querySelector('.slide-media video'), 3000, 'the playing video');
    expect(video.src.startsWith('data:video/webm'), 'not the video');
    expect(a.state.presenter?.audio?.src.startsWith('data:audio/wav'), 'no background sound');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !document.querySelector('.presenter'), 3000, 'the end');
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
  ['edit', 'translateDesign', 'translates every text with the AI, here or in a copy', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'text', preset: 'body' });
    a.setProp('text', 'Hello');
    const ai = fakeAi(translateAnswer('KO:'));
    const back = useAi('openai');
    try {
      await withForm('translateDesign', { to: 'ko', scope: 'all', copy: false });
      await until(() => els()[0].text === 'KO:Hello', 4000, 'the translation');
      const docs = a.state.docs.length;
      await withForm('translateDesign', { to: 'ja', scope: 'page', copy: true });
      await until(() => a.state.docs.length === docs + 1, 4000, 'the copy');
      expect(els()[0].text === 'KO:KO:Hello', () => `copy ${els()[0].text}`);
      expect(ai.sent[1].body.messages.at(-1).content.includes('Japanese'), 'not into Japanese');
    } finally { ai.restore(); back(); }
  }, WEB],
  ['edit', 'styles', 'opens the styles in the Brand tab', async () => {
    await fresh();
    await exec('styles');
    expect(app().state.settings.leftTab === 'brand', 'not the brand tab');
    await until(() => leftPanel().querySelectorAll('.style-tile').length >= 10, 3000, 'the style tiles');
  }],
  ['edit', 'addComment', 'adds a comment to the selected element', async () => {
    const a = app();
    await fresh();
    const box = await add({ kind: 'shape', shape: 'rect' });
    select(box);
    await withForm('addComment', { text: 'Fix the colour' });
    const c = a.view().page.comments?.[0];
    expect(c?.text === 'Fix the colour' && c.el === box.id, () => `comment ${JSON.stringify(c)}`);
    expect(a.state.settings.bottomTab === 'comments', 'the Comments tab is not open');
  }, WEB],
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
  ['arrange', 'tidyUp', 'puts the selection in even rows with even gaps', async () => {
    await fresh();
    const list = [];
    for (const [x, y] of [[100, 100], [330, 130], [520, 90]]) { const el = await add({ kind: 'shape', shape: 'rect' }); Object.assign(el, { x, y, w: 120, h: 120 }); list.push(el); }
    app().view().refresh();
    select(...list);
    await exec('tidyUp');
    const l = [...list].sort((p, q) => p.x - q.x);
    expect(Math.abs((l[1].x - l[0].x) - (l[2].x - l[1].x)) < 0.5, 'gaps differ');
    expect(l.every((el) => Math.abs(el.y - l[0].y) < 0.5), 'not in one row');
  }],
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
  ['tools', 'toolDiamond', 'chooses the diamond', toolCheck('toolDiamond', 'shape:diamond')],
  ['tools', 'toolHexagon', 'chooses the hexagon', toolCheck('toolHexagon', 'shape:hexagon')],
  ['tools', 'toolHeart', 'chooses the heart', toolCheck('toolHeart', 'shape:heart')],
  ['tools', 'toolSpeech', 'chooses the speech bubble', toolCheck('toolSpeech', 'shape:speech')],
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
  ['insert', 'aiWrite', 'asks the AI for a text and adds it in a new text box', async () => {
    await fresh();
    const ai = fakeAi('Summer Sale');
    const back = useAi('openai');
    try {
      const n = app().api.count('text');
      await withForm('aiWrite', { what: 'a summer sale', kind: 'headline', tone: 'bold' });
      await until(() => app().api.count('text') === n + 1, 4000, 'the new text');
      expect(selected()[0]?.text === 'Summer Sale', () => `text ${selected()[0]?.text}`);
      expect(ai.sent.length === 1 && ai.sent[0].url.endsWith('/chat/completions') && ai.sent[0].body.messages.at(-1).content.includes('a summer sale'), 'not asked as asked');
    } finally { ai.restore(); back(); }
  }, WEB],
  ['insert', 'aiRewrite', 'rewrites the selected text with the AI (shorter, translate …)', async () => {
    await fresh();
    await add({ kind: 'text', preset: 'body' });
    app().setProp('text', 'A very long sentence that should be shorter');
    const ai = fakeAi('Shorter');
    const back = useAi('anthropic');
    try {
      exec('aiRewrite');
      (await menuItem(await tr('ai.rewrite.shorter'))).click();
      await until(() => selected()[0]?.text === 'Shorter', 4000, 'the rewritten text');
      expect(ai.sent[0].url.endsWith('/messages') && ai.sent[0].headers['x-api-key'] === 'test-key' && ai.sent[0].body.messages[0].content.includes('A very long sentence'), 'not asked as asked');
    } finally { ai.restore(); back(); closeMenus(); }
  }, WEB],
  ['insert', 'video', 'adds a video (its first picture on the page)', async () => {
    await fresh();
    // The file as the chooser gives it in a browser (a desktop chooser cannot be answered from here).
    await app().insertVideo({ file: await webmFile(), path: 'clip.webm', web: true });
    await until(() => app().api.count('video') === 1, 6000, 'the video');
  }],
  ['insert', 'photoGrid', 'fills the page with a grid of frames', async () => {
    const a = app();
    await fresh();
    exec('photoGrid');
    (await menuItem(await tr('grid.four'))).click();
    await until(() => a.api.count('frame') === 4, 3000, 'four frames');
    const right = Math.max(...els().map((el) => el.x + el.w));
    const bottom = Math.max(...els().map((el) => el.y + el.h));
    expect(Math.abs(right - a.design().width) < 1 && Math.abs(bottom - a.design().height) < 1, 'the grid does not fill the page');
    closeMenus();
  }, WEB],
  ['insert', 'bulkCreate', 'makes a page per row of a table, {{fields}} filled', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'text', preset: 'body' });
    a.setProp('text', 'Hello {{name}}');
    await withForm('bulkCreate', { data: 'name\nKim\nLee' });
    expect(a.design().pages.length === 3, () => `pages ${a.design().pages.length}`);
    expect(a.design().pages[1].elements[0].text === 'Hello Kim' && a.design().pages[2].elements[0].text === 'Hello Lee', 'not filled');
    expect(a.design().pages[1].elements[0].id !== a.design().pages[0].elements[0].id, 'the same ids');
  }, WEB],
  ['insert', 'bulkCreateFile', 'reads the table from a CSV file', async () => {
    const a = app();
    await fresh();
    await add({ kind: 'text', preset: 'body' });
    a.setProp('text', 'Hi {{name}} ({{city}})');
    fakeOpen([new File(['name,city\n"Park, J",Busan\n'], 'list.csv', { type: 'text/csv' })]);
    const done = exec('bulkCreateFile');
    const box = await dialogBox('form');
    expect(box.querySelector('[data-field="data"]').value.includes('Busan'), 'the file is not in the form');
    press(box, 'ok');
    await done;
    await until(() => a.design().pages.length === 2, 3000, 'the new page');
    expect(a.design().pages[1].elements[0].text === 'Hi Park, J (Busan)', () => `text ${a.design().pages[1].elements[0].text}`);
  }, WEB],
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
  ['insert', 'table', 'opens the size grid; a drag over it adds a table of that size', async () => {
    await fresh();
    const a = app();
    const before = a.api.count('table');
    await exec('table', document.querySelector('#toolbar [data-command="table"]'));
    const grid = await until(() => document.querySelector('.table-pick [data-table-grid]'), 2000, 'no size grid');
    const cell = (c, r) => grid.querySelector(`[data-c="${c}"][data-r="${r}"]`).getBoundingClientRect();
    const at = (c, r) => ({ clientX: cell(c, r).left + 5, clientY: cell(c, r).top + 5, bubbles: true, pointerId: 1 });
    grid.querySelector('[data-c="1"][data-r="1"]').dispatchEvent(new PointerEvent('pointerdown', at(1, 1)));
    grid.dispatchEvent(new PointerEvent('pointermove', at(5, 3)));
    expect(grid.querySelectorAll('.on').length === 15, () => `${grid.querySelectorAll('.on').length} cells marked for 5 × 3`);
    expect(document.querySelector('.table-pick-size').textContent.includes('5 × 3'), 'the size is not shown');
    grid.querySelector('[data-c="5"][data-r="3"]').dispatchEvent(new PointerEvent('pointerup', at(5, 3)));
    await settle();
    expect(!document.querySelector('.table-pick'), 'the grid stays open');
    expect(a.api.count('table') === before + 1, 'no table added');
    const el = a.api.selected()[0];
    expect(el?.type === 'table' && el.rows.length === 3 && el.rows[0].length === 5, () => `the table is ${el?.rows?.[0]?.length} × ${el?.rows?.length}`);
  }],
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
  ['view', 'showMargins', 'shows and hides the safe margins', viewToggle('showMargins')],
  ['view', 'showBleed', 'shows and hides the bleed line', viewToggle('showBleed')],
  ['view', 'clearGuides', 'removes every guide', async () => {
    const a = app();
    const v = await fresh();
    a.design().guides = { x: [100], y: [200, 300] };
    v.drawGuides();
    expect(v.el.querySelectorAll('[data-guide]').length === 3, 'the guides are not drawn');
    await exec('clearGuides');
    expect(!v.el.querySelectorAll('[data-guide]').length && !a.design().guides.x.length, 'guides left');
  }],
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
  ['present', 'backgroundAudio', 'sets a sound that plays through the slide show', async () => {
    const a = app();
    await fresh();
    await a.chooseAudio({ file: wavFile(), path: 'tone.wav', web: true });
    await until(() => a.design().audio?.name === 'tone.wav', 3000, 'the sound');
    expect(a.commands.backgroundAudio.checked(), 'not checked in the menu');
  }],
  ['present', 'removeAudio', 'takes the background sound away', async () => {
    const a = app();
    await fresh();
    await a.chooseAudio({ file: wavFile(), path: 'tone.wav', web: true });
    await exec('removeAudio');
    expect(!a.design().audio, 'the sound is still there');
    await exec('undo');
    expect(a.design().audio?.name === 'tone.wav', 'undo did not bring it back');
  }],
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
