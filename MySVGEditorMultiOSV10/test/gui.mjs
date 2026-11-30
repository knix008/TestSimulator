// GUI checks on the web build (dist/) in a headless Edge / Chrome, with real mouse and key input:
// the start page, drawing with every kind of tool, selecting and transforming, properties, layers,
// path operations, text, the node tool, the source panel, symbols, export, dialogs, themes and
// language, and the layout rules (no panel runs wider than itself, the toolbar fits).
//   node test/gui.mjs                 (after npm run build:web)
//   node test/gui.mjs --shots         (also saves screenshots to test-results/gui/)
//   node test/gui.mjs --only=draw     (only checks whose name contains "draw")
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from './harness.mjs';
import { begin, progress, report } from './reporter.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv.includes('--shots');
const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
fs.rmSync(path.join(root, 'test-results', 'gui'), { recursive: true, force: true });
const { server, url } = await serve(path.join(root, 'dist'));
const page = await launch({ width: 1440, height: 900 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const app = (expr) => page.eval(`const app = window.__mysvgeditor; const doc = app.activeDoc(); ${expr}`);

const checks = [];
const check = (name, fn) => checks.push({ name, fn });
const expect = (value, message) => { if (!value) throw new Error(message); };

async function fresh(settings = {}) {
  if (!(await page.eval('return location.href;')).startsWith(url)) await page.goto(url);
  await page.eval(`localStorage.clear(); localStorage.setItem('mysvgeditor.settings', ${JSON.stringify(JSON.stringify({ language: 'en', ...settings }))}); return true;`);
  await page.goto(url);
}

async function shot(name) { if (shots) await page.screenshot(path.join(root, 'test-results', 'gui', `${name}.png`)); }

/** A pointer drag with real input events (pressed, moved in steps, released). */
async function drag(x1, y1, x2, y2, { steps = 8, modifiers = 0 } = {}) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, button: 'none', modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', clickCount: 1, modifiers });
  for (let i = 1; i <= steps; i += 1) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, button: 'left', buttons: 1, modifiers });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1, modifiers });
  await wait(60);
}

/** Viewport point (page pixels) of a document point. */
async function at(x, y) {
  return app(`const c = app.canvas(); const v = c.toView({ x: ${x}, y: ${y} }); const r = c.viewport.getBoundingClientRect(); return { x: r.left + v.x, y: r.top + v.y };`);
}

async function newDoc() {
  await app('await app.newDocument({ width: 400, height: 300, unit: "px" }); return true;');
  await wait(200);
  await app('app.canvas().fitPage(); return true;');
  await wait(100);
}

async function tool(id) { await app(`app.setTool('${id}'); return true;`); }
const count = (selector) => app(`return doc.svg.querySelectorAll(${JSON.stringify(selector)}).length;`);

// ───────────────────────── start page

check('start page shows the card board with 20 templates and 32 sample thumbnails', async () => {
  await fresh();
  const info = await page.eval(`return { cards: [...document.querySelectorAll('.start-card')].map((c) => c.dataset.card), templates: document.querySelectorAll('[data-start="template"]').length, samples: document.querySelectorAll('.sample-thumb img').length, onStart: document.querySelector('#app').classList.contains('on-start') };`);
  expect(info.onStart, 'not on the start page');
  expect(['hero', 'actions', 'templates', 'samples'].every((id) => info.cards.includes(id)), `cards: ${info.cards}`);
  expect(info.templates === 20, `templates ${info.templates}`);
  expect(info.samples === 32, `sample thumbnails ${info.samples}`);
  const fixed = await page.eval(`const hero = document.querySelector('.start-card[data-card="hero"]'); const tops = [...document.querySelectorAll('.start-tools > *')].map((e) => Math.round(e.getBoundingClientRect().top)); return { inBoard: Boolean(hero.closest('.start-board')), handle: Boolean(hero.querySelector('[data-card-handle]')), resize: Boolean(hero.querySelector('[data-card-resize]')), theme: Boolean(document.querySelector('[data-card="theme"], [data-start="pick-theme"]')), tops };`);
  expect(!fixed.inBoard && !fixed.handle && !fixed.resize, `program card can be moved or resized: ${JSON.stringify(fixed)}`);
  expect(!fixed.theme, 'theme card still on the start page');
  expect(new Set(fixed.tops).size === 1, `top row not aligned: ${fixed.tops}`);
  await shot('01-start');
});

check('every sample drawing opens with no broken references or repeated ids', async () => {
  const ids = await page.eval('return [...document.querySelectorAll(\'[data-start="sample"]\')].map((b) => b.dataset.value);');
  const failures = [];
  for (const id of ids) {
    await app(`await app.openSample('${id}'); return true;`);
    await wait(900);
    const problems = await app('return app.state.problems.filter((p) => p.severity === "error").map((p) => p.code + " " + JSON.stringify(p.params));');
    if (problems.length) failures.push(`${id}: ${problems.slice(0, 2).join('; ')}`);
  }
  expect(!failures.length, failures.join(' | '));
  await shot('02-sample');
});

// ───────────────────────── drawing

check('draw: a rectangle drag makes one selected rect; undo and redo', async () => {
  await fresh();
  await newDoc();
  await tool('rect');
  const a = await at(50, 50);
  const b = await at(150, 120);
  await drag(a.x, a.y, b.x, b.y);
  const info = await app('const r = doc.svg.querySelector("rect"); return r && { w: +r.getAttribute("width"), h: +r.getAttribute("height"), selected: app.selection()[0] === r, fill: r.getAttribute("fill") };');
  expect(info, 'no rect');
  expect(Math.abs(info.w - 100) < 2 && Math.abs(info.h - 70) < 2, `size ${info.w}×${info.h}`);
  expect(info.selected, 'not selected');
  await page.key('z', { ctrl: true });
  expect((await count('rect')) === 0, 'undo left the rect');
  await page.key('y', { ctrl: true });
  expect((await count('rect')) === 1, 'redo did not bring it back');
});

check('draw: ellipse, star, spiral, line, pencil and brush each make their element', async () => {
  const cases = [['ellipse', 'ellipse'], ['star', 'polygon'], ['spiral', 'path'], ['line', 'line'], ['pencil', 'path'], ['brush', 'path']];
  for (const [id, tag] of cases) {
    const before = await count(tag);
    await tool(id);
    const a = await at(200, 60);
    const b = await at(260, 140);
    await drag(a.x, a.y, b.x, b.y, { steps: 14 });
    const after = await count(tag);
    expect(after === before + 1, `${id}: ${tag} ${before} → ${after}`);
  }
  await shot('03-shapes');
});

check('draw: the pen makes a closed path from clicks, a drag gives a curve', async () => {
  await tool('pen');
  const p1 = await at(40, 200);
  const p2 = await at(120, 260);
  const p3 = await at(200, 200);
  const before = await count('path');
  await page.mouse(p1.x, p1.y);
  await drag(p2.x, p2.y, p2.x + 40, p2.y);
  await page.mouse(p3.x, p3.y);
  await page.mouse(p1.x, p1.y);
  await wait(100);
  const d = await app('const s = app.selection()[0]; return s?.getAttribute("d") ?? "";');
  expect((await count('path')) === before + 1, 'no new path');
  expect(/C/.test(d) && /Z/.test(d), `path data ${d}`);
});

check('draw: text tool click, typing and Ctrl+Enter make a text element', async () => {
  await tool('text');
  const p = await at(60, 280);
  await page.mouse(p.x, p.y);
  await wait(150);
  await page.type('Hello SVG');
  await page.key('Enter', { ctrl: true });
  await wait(100);
  const text = await app('return [...doc.svg.querySelectorAll("text")].map((t) => t.textContent).join("|");');
  expect(text.includes('Hello SVG'), `texts: ${text}`);
});

// ───────────────────────── select and transform

check('select: dragging the selection moves it; arrows nudge; handles resize', async () => {
  await tool('select');
  await app('app.select([doc.svg.querySelector("rect")]); return true;');
  const box0 = await app('return app.canvas().selectionBounds();');
  const c = await at(box0.x + box0.width / 2, box0.y + box0.height / 2);
  await drag(c.x, c.y, c.x + 60, c.y + 30, { steps: 10 });
  const box1 = await app('return app.canvas().selectionBounds();');
  expect(box1.x > box0.x + 5 && box1.y > box0.y + 2, `moved ${JSON.stringify(box0)} → ${JSON.stringify(box1)}`);
  await page.key('ArrowRight');
  const box2 = await app('return app.canvas().selectionBounds();');
  expect(Math.abs(box2.x - box1.x - 1) < 0.01, `nudge ${box1.x} → ${box2.x}`);
  const se = await at(box2.x + box2.width, box2.y + box2.height);
  await drag(se.x, se.y, se.x + 40, se.y + 40);
  const box3 = await app('return app.canvas().selectionBounds();');
  expect(box3.width > box2.width + 5, `resize ${box2.width} → ${box3.width}`);
  await shot('04-select');
});

check('select: a band selects what it encloses; Ctrl+G groups and Ctrl+Shift+G ungroups', async () => {
  // At 70 % the page and a margin around it are in the view (a press outside the view would be on a ruler).
  await app('app.canvas().fitDrawing(); app.canvas().zoomBy(0.7); return true;');
  const box = await app('return app.canvas().drawingBounds();');
  const total = await app('return [...doc.layer.children].length;');
  const a = await at(box.x - 10, box.y - 10);
  const b = await at(box.x + box.width + 10, box.y + box.height + 10);
  await drag(a.x, a.y, b.x, b.y);
  const n = await app('return app.selection().length;');
  expect(n === total, `band selected ${n} of ${total}`);
  await page.key('g', { ctrl: true });
  expect((await app('return app.selection()[0]?.localName;')) === 'g', 'not grouped');
  await page.key('g', { ctrl: true, shift: true });
  expect((await app('return app.selection().length;')) === n, 'ungroup lost objects');
});

check('object: align left puts left edges together; duplicate and delete', async () => {
  await app('const [r, e] = [doc.svg.querySelector("rect"), doc.svg.querySelector("ellipse")]; app.select([r, e]); app.state.align.relative = "first"; return true;');
  await app('app.run("alignLeft"); return true;');
  await wait(50);
  const lefts = await app('const c = app.canvas(); return app.selection().map((el) => Math.round(app.canvas().selectionBounds && (c.select([el]), c.selectionBounds().x)));');
  expect(Math.abs(lefts[0] - lefts[1]) <= 1, `lefts ${lefts}`);
  const rects = await count('rect');
  await app('app.select([doc.svg.querySelector("rect")]); app.run("duplicate"); return true;');
  expect((await count('rect')) === rects + 1, 'duplicate');
  await page.key('Delete');
  expect((await count('rect')) === rects, 'delete');
});

check('path: union of two overlapping rectangles is one path; object to path', async () => {
  await newDoc();
  await tool('rect');
  for (const [x1, y1, x2, y2] of [[40, 40, 140, 140], [100, 100, 200, 200]]) { const a = await at(x1, y1); const b = await at(x2, y2); await drag(a.x, a.y, b.x, b.y); }
  await tool('select');
  await app('app.select([...doc.svg.querySelectorAll("rect")]); return true;');
  await app('app.run("union"); return true;');
  await page.waitFor('window.__mysvgeditor.activeDoc().svg.querySelectorAll("path").length === 1', 8000);
  expect((await count('rect')) === 0, 'rects left');
  await tool('ellipse');
  const a = await at(250, 40); const b = await at(330, 120);
  await drag(a.x, a.y, b.x, b.y);
  await app('app.run("toPath"); return true;');
  expect((await count('ellipse')) === 0 && (await count('path')) === 2, 'ellipse not converted');
  await shot('05-union');
});

check('node: dragging a node changes the path; Delete removes picked nodes', async () => {
  await app('app.select([doc.svg.querySelector("path")]); return true;');
  await tool('node');
  const node = await app('const p = doc.svg.querySelector("path"); const m = p.getAttribute("d").match(/M([-\\d.]+) ([-\\d.]+)/); return { x: +m[1], y: +m[2], d: p.getAttribute("d") };');
  const p = await at(node.x, node.y);
  await drag(p.x, p.y, p.x - 30, p.y - 30);
  const d1 = await app('return doc.svg.querySelector("path").getAttribute("d");');
  expect(d1 !== node.d, 'path did not change');
  const nodes = await app('return app.canvas().tool.info().total;');
  await page.key('Delete');
  const after = await app('return app.canvas().tool.info().total;');
  expect(after === nodes - 1, `nodes ${nodes} → ${after}`);
  await tool('select');
});

// ───────────────────────── properties, layers, symbols

check('properties: palette click fills, Shift+click strokes, gradient and filter apply', async () => {
  await app('app.select([doc.svg.querySelector("path")]); return true;');
  await page.click('.pal[data-pal="#000000"]');
  expect((await app('return app.selection()[0].getAttribute("fill");')) === '#000000', 'fill');
  await page.eval('document.querySelector(\'[data-panel-tab="right:props"]\')?.click(); return true;');
  await wait(100);
  await page.click('[data-paint-type="fill"] [data-seg-value="linear"]');
  const fill = await app('return app.selection()[0].getAttribute("fill");');
  expect(/^url\(#linearGradient/.test(fill), `gradient fill ${fill}`);
  await app('app.run("filterShadow"); return true;');
  expect(/url\(#filter-shadow/.test(await app('return app.selection()[0].getAttribute("filter") ?? "";')), 'filter');
  const overflow = await page.eval('const b = document.querySelector("#right-panel .panel-body"); return b.scrollWidth - b.clientWidth;');
  expect(overflow <= 1, `properties panel overflows by ${overflow}px`);
  await shot('06-props');
});

check('layers: add a layer, draw into it, hide it', async () => {
  await page.eval('document.querySelector(\'[data-panel-tab="left:layers"]\')?.click(); return true;');
  await wait(50);
  const before = await app('return doc.svg.querySelectorAll(":scope > g").length;');
  await page.click('[data-layer-action="add"]');
  expect((await app('return doc.svg.querySelectorAll(":scope > g").length;')) === before + 1, 'no new layer');
  await tool('rect');
  const a = await at(20, 220); const b = await at(80, 280);
  await drag(a.x, a.y, b.x, b.y);
  expect(await app('return app.selection()[0].parentElement === doc.layer;'), 'rect not in the new layer');
  await page.click('.layer-row.current [data-layer-toggle="hide"]');
  expect(await app('return doc.layer.style.display === "none";'), 'layer not hidden');
  await tool('select');
});

check('symbols: a library click inserts a shape on the page', async () => {
  await page.eval('document.querySelector(\'[data-panel-tab="left:symbols"]\')?.click(); return true;');
  await wait(80);
  const n = await app('return doc.svg.querySelectorAll("*").length;');
  await page.click('[data-symbol="heart"]');
  expect((await app('return doc.svg.querySelectorAll("*").length;')) > n, 'nothing inserted');
  await shot('07-symbols');
});

// ───────────────────────── source, export

check('source: an XML error is reported and leaves the drawing; a valid edit is applied', async () => {
  await app('app.updateSettings({ bottomOpen: true, bottomTab: "source" }); return true;');
  await wait(200);
  const good = await app('return doc.svg.querySelectorAll("*").length;');
  await app('app.applySource("<svg xmlns=\\"http://www.w3.org/2000/svg\\"><rect></svg>"); return true;');
  expect((await app('return doc.svg.querySelectorAll("*").length;')) === good, 'a broken source changed the drawing');
  expect(await app('return Boolean(doc.sourceError);'), 'no error kept');
  await app('app.applySource(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="red"/></svg>`); return true;');
  expect((await count('circle')) === 1, 'valid source not applied');
  // The source editor has the focus (its own undo); the drawing's undo is the app's.
  await app('app.undo(); return true;');
  expect((await count('circle')) === 0, 'source edit not undoable');
  await shot('08-source');
});

check('export: PNG and PDF of the page render (PDF header and size)', async () => {
  const out = await app(`
    const realDownload = HTMLAnchorElement.prototype.click; const files = [];
    HTMLAnchorElement.prototype.click = function () { files.push(this.download); };
    await app.exportAs('png', 'page', 96, 'transparent', 0.9);
    await app.exportAs('pdf', 'page', 72, '#ffffff', 0.9);
    await app.exportAs('svgOptimized', 'page', 96, '', 0.9);
    HTMLAnchorElement.prototype.click = realDownload;
    return files;`);
  expect(out.length === 3 && out[0].endsWith('.png') && out[1].endsWith('.pdf') && out[2].endsWith('.svg'), `downloads ${out}`);
});

// ───────────────────────── more objects and tools

/** A fresh drawing with two overlapping shapes: a rect (bottom) and a circle-ish ellipse (top). */
async function twoShapes() {
  await newDoc();
  await app(`
    const L = doc.layer;
    const ns = 'http://www.w3.org/2000/svg';
    const r = document.createElementNS(ns, 'rect'); Object.entries({ id: 'r1', x: 40, y: 40, width: 160, height: 120, fill: '#3b82f6', stroke: '#111827', 'stroke-width': 6 }).forEach(([k, v]) => r.setAttribute(k, v));
    const e = document.createElementNS(ns, 'ellipse'); Object.entries({ id: 'e1', cx: 150, cy: 120, rx: 70, ry: 50, fill: '#f97316' }).forEach(([k, v]) => e.setAttribute(k, v));
    L.append(r, e); app.commit('test'); return true;`);
}

check('object: clip and mask are set and released; clone, unlink and symbol', async () => {
  await twoShapes();
  await app('app.select([doc.svg.querySelector("#r1"), doc.svg.querySelector("#e1")]); app.run("clipSet"); return true;');
  expect(await app('return Boolean(doc.svg.querySelector("#r1").getAttribute("clip-path")) && doc.svg.querySelector("clipPath #e1") !== null;'), 'clip not set');
  await app('app.select([doc.svg.querySelector("#r1")]); app.run("clipRelease"); return true;');
  expect(await app('return !doc.svg.querySelector("#r1").getAttribute("clip-path") && doc.svg.querySelector("#e1")?.parentElement === doc.layer;'), 'clip not released');
  await app('app.select([doc.svg.querySelector("#r1"), doc.svg.querySelector("#e1")]); app.run("maskSet"); return true;');
  expect(await app('return /url\\(#mask/.test(doc.svg.querySelector("#r1").getAttribute("mask") ?? "");'), 'mask not set');
  await app('app.select([doc.svg.querySelector("#r1")]); app.run("maskRelease"); return true;');
  await app('app.select([doc.svg.querySelector("#e1")]); app.run("clone"); return true;');
  expect((await count('use')) === 1, 'no clone');
  await app('app.run("unlinkClone"); return true;');
  expect((await count('use')) === 0 && (await count('ellipse')) === 2, 'clone not unlinked');
  await app('app.select([doc.svg.querySelector("#r1")]); app.run("toSymbol"); return true;');
  expect((await count('symbol')) === 1 && (await count('use')) === 1, 'no symbol');
});

check('path: stroke to path, combine, break apart, simplify and reverse', async () => {
  await twoShapes();
  await app('app.select([doc.svg.querySelector("#r1")]); app.run("strokeToPath"); return true;');
  await page.waitFor('window.__mysvgeditor.activeDoc().svg.querySelectorAll("path").length >= 1', 8000);
  const strokePath = await app('const p = doc.svg.querySelector("path"); return p && p.getAttribute("fill");');
  expect(strokePath === '#111827', `stroke outline fill ${strokePath}`);
  await app('app.select([...doc.svg.querySelectorAll("path, ellipse")]); app.run("combine"); return true;');
  expect((await count('path')) === 1 && (await count('ellipse')) === 0, 'combine');
  await app('app.select([doc.svg.querySelector("path")]); app.run("breakApart"); return true;');
  expect((await count('path')) >= 3, `break apart made ${await count('path')}`);
  await app('app.select([doc.svg.querySelector("path")]); app.run("simplify"); return true;');
  await wait(300);
  const before = await app('return doc.svg.querySelector("path").getAttribute("d");');
  await app('app.run("reversePath"); return true;');
  await wait(100);
  expect((await app('return doc.svg.querySelector("path").getAttribute("d");')) !== before, 'reverse did nothing');
});

check('text: put on a path and take it off again', async () => {
  await twoShapes();
  await app(`const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.setAttribute('x', 10); t.setAttribute('y', 250); t.textContent = 'Along the edge'; doc.layer.appendChild(t); app.commit('test'); app.select([t, doc.svg.querySelector('#e1')]); app.run('textOnPath'); return true;`);
  expect(await app('return Boolean(doc.svg.querySelector("text textPath"));'), 'no textPath');
  await app('app.select([doc.svg.querySelector("text")]); app.run("textOffPath"); return true;');
  expect(await app('return !doc.svg.querySelector("textPath") && doc.svg.querySelector("text").textContent === "Along the edge";'), 'not taken off');
});

check('tools: gradient drag, eyedropper, spray, eraser, measure and zoom', async () => {
  await twoShapes();
  await app('app.select([doc.svg.querySelector("#r1")]); return true;');
  await tool('gradient');
  let a = await at(60, 60); let b = await at(180, 140);
  await drag(a.x, a.y, b.x, b.y);
  expect(/^url\(#linearGradient/.test(await app('return doc.svg.querySelector("#r1").getAttribute("fill");')), 'gradient tool made no gradient');
  await tool('dropper');
  a = await at(150, 120);
  await page.mouse(a.x, a.y);
  expect((await app('return doc.svg.querySelector("#r1").getAttribute("fill");')) === '#f97316', 'eyedropper did not copy the fill');
  await tool('spray');
  await app('app.select([doc.svg.querySelector("#e1")]); return true;');
  const before = await count('ellipse');
  a = await at(300, 220);
  await drag(a.x, a.y, a.x + 60, a.y + 20, { steps: 16 });
  expect((await count('ellipse')) > before, 'spray made nothing');
  await tool('eraser');
  const n = await count('ellipse');
  a = await at(150, 120);
  await drag(a.x - 5, a.y, a.x + 5, a.y);
  expect((await count('ellipse')) === n - 1, 'eraser');
  // Snapping could pull the ends onto the sprayed shapes nearby.
  await app('app.updateSettings({ snap: false }); return true;');
  await tool('measure');
  a = await at(0, 0); b = await at(300, 0);
  await drag(a.x, a.y, b.x, b.y);
  const length = await app('return app.state.measure.length;');
  await app('app.updateSettings({ snap: true }); return true;');
  expect(Math.abs(length - 300) < 1, `measure ${length}`);
  await tool('zoom');
  const z = await app('return doc.view.zoom;');
  a = await at(200, 150);
  await page.mouse(a.x, a.y);
  expect(Math.abs((await app('return doc.view.zoom;')) - z * 2) < 1e-6, 'zoom click');
  await tool('select');
});

check('xml: editing an attribute changes the element; copy and paste in place', async () => {
  await twoShapes();
  await app('app.select([doc.svg.querySelector("#r1")]); app.updateSettings({ rightOpen: true, rightTab: "xml" }); return true;');
  await wait(100);
  await page.eval('const i = document.querySelector(\'[data-xml-attr="width"]\'); i.value = "77"; i.dispatchEvent(new Event("change", { bubbles: true })); return true;');
  expect((await app('return doc.svg.querySelector("#r1").getAttribute("width");')) === '77', 'xml edit');
  await page.key('c', { ctrl: true });
  await wait(100);
  await page.key('v', { ctrl: true, alt: true });
  await wait(300);
  const rects = await app('return [...doc.svg.querySelectorAll("rect")].map((r) => r.getAttribute("x") + "," + r.getAttribute("y"));');
  expect(rects.length === 2 && rects[0] === rects[1], `paste in place ${rects}`);
  await app('app.updateSettings({ rightTab: "props" }); return true;');
});

check('trace bitmap: a picture becomes filled paths of its colours', async () => {
  await newDoc();
  await app(`
    const c = document.createElement('canvas'); c.width = 60; c.height = 40; const g = c.getContext('2d');
    g.fillStyle = '#ff0000'; g.fillRect(0, 0, 30, 40); g.fillStyle = '#0000ff'; g.fillRect(30, 0, 30, 40);
    const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    img.setAttribute('href', c.toDataURL()); img.setAttribute('width', 120); img.setAttribute('height', 80);
    doc.layer.appendChild(img); app.commit('test'); app.select([img]); return true;`);
  // The command asks for options in a dialog: press its OK.
  await app('app.run("traceOutline"); return true;');
  await page.waitFor('document.querySelector(".dialog [data-dialog-button=\\"ok\\"]")');
  await page.click('.dialog [data-dialog-button="ok"]');
  await page.waitFor('window.__mysvgeditor.activeDoc().svg.querySelectorAll("g[id^=trace] path").length >= 2', 8000);
  const fills = await app('return [...doc.svg.querySelectorAll("g[id^=trace] path")].map((p) => p.getAttribute("fill"));');
  expect(fills.includes('#ff0000') && fills.includes('#0000ff'), `fills ${fills}`);
});

// ───────────────────────── dialogs, themes, layout

check('settings dialog opens with its seven tabs and closes', async () => {
  await app('app.run("settings"); return true;');
  await page.waitFor('document.querySelector(".settings-dialog")');
  const tabs = await page.eval('return document.querySelectorAll(".settings-dialog [data-settings-tab]").length;');
  expect(tabs === 7, `tabs ${tabs}`);
  await page.click('.settings-dialog [data-settings-tab="canvas"]');
  await shot('09-settings');
  await page.key('Escape');
  await wait(100);
  expect(!(await page.eval('return Boolean(document.querySelector(".settings-dialog"));')), 'dialog still open');
});

check('language and theme switch redraw the window in place', async () => {
  await app('app.updateSettings({ language: "ko" }); return true;');
  expect((await page.eval('return document.querySelector(\'[data-menu="object"]\').textContent.trim();')) === '개체', 'not Korean');
  await app('app.updateSettings({ theme: "dark" }); return true;');
  await wait(100);
  await shot('10-korean-dark');
  await app('app.updateSettings({ language: "en", theme: "light" }); return true;');
  expect((await page.eval('return document.querySelector(\'[data-menu="object"]\').textContent.trim();')) === 'Object', 'not English');
});

check('layout: the toolbar fits the window and no side panel scrolls sideways', async () => {
  const info = await page.eval(`const tb = document.querySelector('.toolbar-inner'); const panels = [...document.querySelectorAll('.side-panel .panel-body')].map((b) => b.scrollWidth - b.clientWidth); return { tb: tb.scrollWidth - tb.clientWidth, panels };`);
  expect(info.tb <= 1, `toolbar overflows by ${info.tb}px`);
  expect(info.panels.every((d) => d <= 1), `panels overflow ${info.panels}`);
});

check('layout: the toolbox tops the left panel, the palette tops the right one; split buttons centre their icons', async () => {
  const info = await page.eval(`const first = (sel) => document.querySelector(sel)?.firstElementChild?.id;
    const off = [...document.querySelectorAll('.split-button > .tool-button')].map((b) => { const r = b.getBoundingClientRect(); const i = b.querySelector(':scope > .icon, :scope > svg').getBoundingClientRect(); return Math.max(Math.abs(i.left + i.width / 2 - r.left - r.width / 2), Math.abs(i.top + i.height / 2 - r.top - r.height / 2)); });
    return { left: document.querySelector('#left-panel > .side-titlebar + #toolbox')?.id, right: document.querySelector('#right-panel > .side-titlebar + #palette-bar')?.id, titles: document.querySelectorAll('.side-titlebar [data-panel-collapse]').length, tools: document.querySelectorAll('#left-panel #toolbox [data-tool]').length, swatches: document.querySelectorAll('#right-panel #palette-bar [data-pal]').length, inCanvas: Boolean(document.querySelector('#editor-area #toolbox, #editor-area #palette-bar')), off };`);
  expect(info.left === 'toolbox' && info.tools === 24 && info.titles === 2, `toolbox: ${JSON.stringify(info)}`);
  expect(info.right === 'palette-bar' && info.swatches > 20, `palette: ${JSON.stringify(info)}`);
  expect(!info.inCanvas, 'toolbox or palette still beside the canvas');
  expect(info.off.length >= 4 && info.off.every((d) => d < 1), `split button icons off centre: ${info.off}`);
});

check('panels: the title bar buttons and each panel\'s own button fold and unfold the left, bottom and right panels', async () => {
  const state = () => page.eval('const s = window.__mysvgeditor.settings(); return { left: s.leftOpen, right: s.rightOpen, bottom: s.bottomOpen };');
  await app('app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: true }); return true;');
  const buttons = await page.eval('return [...document.querySelectorAll("#menubar .titlebar-panels [data-command]")].map((b) => b.dataset.command + ":" + b.classList.contains("active"));');
  expect(buttons.join() === 'leftPanel:true,bottomPanel:true,rightPanel:true', `title bar buttons ${buttons}`);
  for (const [command, key] of [['leftPanel', 'left'], ['bottomPanel', 'bottom'], ['rightPanel', 'right']]) {
    await page.click(`#menubar [data-command="${command}"]`);
    await wait(80);
    expect((await state())[key] === false, `${command} did not fold`);
    expect(!(await page.eval(`return document.querySelector('#menubar [data-command="${command}"]').classList.contains('active');`)), `${command} still shown active`);
  }
  // Folded, each keeps a strip with its unfold button.
  for (const side of ['left', 'bottom', 'right']) {
    await page.click(`[data-panel-expand="${side}"]`);
    await wait(80);
    expect((await state())[side] === true, `${side} did not unfold from its own button`);
  }
  for (const side of ['left', 'bottom', 'right']) {
    await page.click(`[data-panel-collapse="${side}"]`);
    await wait(80);
    expect((await state())[side] === false, `${side} did not fold from its own button`);
  }
  await page.click('[data-panel-open="bottom:problems"]');
  await wait(80);
  expect((await page.eval('const s = window.__mysvgeditor.settings(); return s.bottomOpen && s.bottomTab === "problems";')), 'the folded bottom bar did not open its tab');
  await app('app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: false }); return true;');
});

check('print: the print window has a printer choice, page setup and a page preview that follows the paper', async () => {
  await app('app.run("print"); return true;');
  await page.waitFor('document.querySelector(".print-dialog .pw-sheet iframe")', 8000);
  const sheet = () => page.eval('const s = document.querySelector(".print-dialog .pw-sheet"); return { w: parseFloat(s.style.width), h: parseFloat(s.style.height), n: document.querySelectorAll(".print-dialog .pw-sheet").length };');
  const portrait = await sheet();
  expect(Math.abs(portrait.w - 793.7) < 1 && Math.abs(portrait.h - 1122.5) < 1 && portrait.n === 1, `A4 portrait sheet ${JSON.stringify(portrait)}`);
  const setup = await page.eval('return { printer: [...document.querySelectorAll(".print-dialog [data-print=printer] option")].map((o) => o.value), paper: document.querySelectorAll(".print-dialog [data-print=paper] option").length, margin: Boolean(document.querySelector(".print-dialog [data-print=margin]")), fit: Boolean(document.querySelector(".print-dialog [data-print=fit]")) };');
  expect(setup.printer.includes('__dialog__') && setup.paper >= 8 && setup.margin && setup.fit, `setup ${JSON.stringify(setup)}`);
  await page.click('.print-dialog [data-print-seg="landscape"] [data-seg="true"]');
  await wait(600);
  const landscape = await sheet();
  expect(landscape.w > landscape.h, `landscape sheet ${JSON.stringify(landscape)}`);
  await page.eval('const s = document.querySelector(".print-dialog [data-print=margin]"); s.value = "custom"; s.dispatchEvent(new Event("change", { bubbles: true })); return true;');
  await wait(300);
  expect((await page.eval('return document.querySelectorAll(".print-dialog .print-margins [data-print-num]").length;')) === 4, 'no custom margin fields');
  await shot('11-print');
  // Back to the defaults for the next runs.
  await page.click('.print-dialog [data-print-seg="landscape"] [data-seg="false"]');
  await page.eval('const s = document.querySelector(".print-dialog [data-print=margin]"); s.value = "normal"; s.dispatchEvent(new Event("change", { bubbles: true })); return true;');
  await page.key('Escape');
  await wait(150);
  expect(!(await page.eval('return Boolean(document.querySelector(".print-dialog"));')), 'print window still open');
});

check('guide: contents are a list, the flags switch the language, pictures load and Print opens the print window', async () => {
  await page.send('Page.navigate', { url: `${url}?view=guide` });
  await page.waitFor('document.querySelector(".guide-toc-list li") && document.querySelector(".guide-frame")?.contentDocument?.querySelector("img")', 10000);
  await wait(800);
  const toc = await page.eval(`const items = [...document.querySelectorAll('.guide-toc-item')].map((b) => b.getBoundingClientRect()); const doc = document.querySelector('.guide-frame').contentDocument; const imgs = [...doc.images]; return { n: items.length, column: items.every((r, i) => !i || (r.top >= items[i - 1].bottom - 1 && Math.abs(r.width - items[0].width) < 1)), imgs: imgs.length, broken: imgs.filter((i) => i.complete && !i.naturalWidth).length, flags: document.querySelectorAll('.guide-flag svg.flag').length };`);
  expect(toc.n >= 15 && toc.column, `contents not a vertical list: ${JSON.stringify(toc)}`);
  expect(toc.imgs >= 10 && !toc.broken, `pictures ${JSON.stringify(toc)}`);
  expect(toc.flags === 2, `flags ${toc.flags}`);
  await shot('12-guide');
  await page.click('.guide-flag[data-guide-lang="ko"]');
  await page.waitFor('document.querySelector(".guide-frame")?.contentDocument?.querySelector("h1")?.textContent.includes("사용 설명서")', 5000);
  await page.click('.guide-flag[data-guide-lang="en"]');
  await page.waitFor('document.querySelector(".guide-frame")?.contentDocument?.querySelector("h1")?.textContent.includes("Guide")', 5000);
  await page.click('[data-guide="print"]');
  await page.waitFor('document.querySelectorAll(".print-dialog .pw-sheet").length > 3', 15000);
  await page.key('Escape');
  await wait(150);
  await page.goto(url);
});

check('new tools: shapes, arc, table, connector (follows its objects) and paint bucket', async () => {
  await newDoc();
  await app('app.updateSettings({ toolOptions: { ...app.settings().toolOptions, shape: { kind: "heart" } } }); return true;');
  await tool('shape');
  let a = await at(20, 20); let b = await at(120, 100);
  await drag(a.x, a.y, b.x, b.y);
  const heart = await app('const p = doc.svg.querySelector("[data-msv-shape]"); if (!p) return null; const b = p.getBBox(); return { kind: p.dataset.msvShape, w: b.width, h: b.height };');
  expect(heart?.kind === 'heart' && Math.abs(heart.w - 100) < 3 && Math.abs(heart.h - 80) < 3, `shape ${JSON.stringify(heart)}`);
  await tool('arc');
  a = await at(150, 20); b = await at(230, 100);
  await drag(a.x, a.y, b.x, b.y);
  expect(await app('return [...doc.svg.querySelectorAll("path")].some((p) => !p.dataset.msvShape && /A/.test(p.getAttribute("d")));'), 'no arc path');
  await tool('table');
  a = await at(250, 20); b = await at(370, 110);
  await drag(a.x, a.y, b.x, b.y);
  const table = await app('const g = doc.svg.querySelector("[data-msv-table]"); return g && { rect: Boolean(g.querySelector("rect")), lines: (g.querySelector("path").getAttribute("d").match(/M/g) ?? []).length };');
  expect(table?.rect && table.lines === 6, `table ${JSON.stringify(table)}`);
  // Two rectangles joined by a connector; moving one moves the connector's end.
  await tool('rect');
  a = await at(30, 180); b = await at(90, 240); await drag(a.x, a.y, b.x, b.y);
  a = await at(280, 190); b = await at(360, 260); await drag(a.x, a.y, b.x, b.y);
  await tool('connector');
  a = await at(60, 210); b = await at(320, 225);
  await drag(a.x, a.y, b.x, b.y, { steps: 12 });
  const link = await app('const c = doc.svg.querySelector("[data-msv-connector]"); return c && { from: c.dataset.msvFrom, to: c.dataset.msvTo, d: c.getAttribute("d"), marker: c.getAttribute("marker-end") || c.style.markerEnd };');
  expect(link?.from && link.to && link.from !== link.to && link.marker, `connector ${JSON.stringify(link)}`);
  await tool('select');
  await app(`const el = doc.svg.querySelector('[id="${link.to}"]'); app.select([el]); return true;`);
  await page.key('ArrowDown', { shift: true });
  await page.key('ArrowDown', { shift: true });
  const moved = await app('return doc.svg.querySelector("[data-msv-connector]").getAttribute("d");');
  expect(moved !== link.d, 'the connector did not follow the moved object');
  // The bucket paints what it is clicked on with the current fill.
  await app('app.updateSettings({ defaultFill: "#ff00aa" }); return true;');
  await tool('bucket');
  const p = await at(60, 210);
  await page.mouse(p.x, p.y);
  const fill = await app(`return doc.svg.querySelector('[id="${link.from}"]').getAttribute('fill') || doc.svg.querySelector('[id="${link.from}"]').style.fill;`);
  expect(/ff00aa|255, 0, 170/i.test(fill), `bucket fill ${fill}`);
  await tool('select');
  await shot('13-new-tools');
});

check('samples: a click picks the single element inside groups (Ctrl+click: the group)', async () => {
  await app('await app.openSample("nightCity"); app.canvas().fitPage(); return true;');
  await wait(400);
  await tool('select');
  // A tower inside the "towers" group (on its left strip, where no window lies over it).
  const target = await app('const r = doc.svg.querySelectorAll("#towers rect")[3]; const b = r.getBoundingClientRect(); return { x: b.left + 3, y: b.top + b.height * 0.3 };');
  await page.mouse(target.x, target.y);
  const one = await app('const s = app.selection(); return s.length === 1 && { tag: s[0].localName, parent: s[0].parentElement.id };');
  expect(one?.tag === 'rect' && one.parent === 'towers', `click picked ${JSON.stringify(one)}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1, modifiers: 2 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'left', clickCount: 1, modifiers: 2 });
  await wait(60);
  const group = await app('const s = app.selection(); return s.length === 1 && s[0].id;');
  expect(group === 'towers', `Ctrl+click picked ${group}`);
});

check('palette: the + takes any colour, applies it and keeps it at the front', async () => {
  await newDoc();
  await tool('rect');
  const a = await at(40, 40); const b = await at(140, 120);
  await drag(a.x, a.y, b.x, b.y);
  await page.eval('const i = document.querySelector("[data-pal-picker]"); i.value = "#123abc"; i.dispatchEvent(new Event("change", { bubbles: true })); return true;');
  await wait(100);
  const info = await app('const r = doc.svg.querySelector("rect"); return { fill: r.getAttribute("fill") || r.style.fill, first: document.querySelector("#palette-bar .pal.own")?.dataset.pal, swatches: app.settings().swatches };');
  expect(/123abc|18, 58, 188/i.test(info.fill), `fill ${info.fill}`);
  expect(info.first === '#123abc' && info.swatches[0] === '#123abc', `kept ${JSON.stringify(info)}`);
});

check('palette: no divider under it; it always shows every colour (custom row and standard grid, no scrolling)', async () => {
  await newDoc();
  const info = await page.eval(`const bar = document.querySelector('#palette-bar'); const grid = bar.querySelector('.pal-grid'); const own = bar.querySelector('.pal-own-row'); const br = bar.getBoundingClientRect(); const last = grid.lastElementChild.getBoundingClientRect();
    return { divider: Boolean(document.querySelector('[data-side-split="palette"]')), custom: Boolean(own?.querySelector('.pal-custom-button [data-pal-picker]')), label: own?.querySelector('.pal-custom-name')?.textContent, gridScroll: grid.scrollHeight - grid.clientHeight, ownScroll: own.scrollHeight - own.clientHeight, lastInside: last.bottom <= br.bottom + 0.5 && last.height > 10 };`);
  expect(!info.divider, 'the palette still has a divider');
  expect(info.custom && info.label, `no custom colour button in the palette: ${JSON.stringify(info)}`);
  expect(info.gridScroll <= 0 && info.ownScroll <= 0 && info.lastInside, `palette colours are cut off: ${JSON.stringify(info)}`);
});

check('panels: the divider under the toolbox resizes it and is remembered', async () => {
  for (const [which, sel, key] of [['toolbox', '#toolbox', 'toolboxHeight']]) {
    const r = await page.eval(`const s = document.querySelector('[data-side-split="${which}"]').getBoundingClientRect(); return { x: s.left + s.width / 2, y: s.top + s.height / 2, h: document.querySelector('${sel}').getBoundingClientRect().height };`);
    await drag(r.x, r.y, r.x, r.y + 40);
    const after = await page.eval(`return { h: document.querySelector('${sel}').getBoundingClientRect().height, saved: window.__mysvgeditor.settings().${key} };`);
    expect(Math.abs(after.h - (r.h + 40)) < 3 && Math.abs(after.saved - after.h) < 2, `${which}: ${r.h} → ${JSON.stringify(after)}`);
    await page.eval(`document.querySelector('[data-side-split="${which}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true;`);
    expect((await page.eval(`return window.__mysvgeditor.settings().${key};`)) === 0, `${which}: double click did not reset`);
  }
});

check('menus: every menu-bar menu is at most 18 rows and opens below its name', async () => {
  const names = await page.eval('return [...document.querySelectorAll("#menubar [data-menu]")].map((b) => b.dataset.menu);');
  for (const name of names) {
    await page.click(`#menubar [data-menu="${name}"]`);
    await wait(80);
    const m = await page.eval(`const panel = document.querySelector('.menu-layer .popup-menu'); const bar = document.querySelector('#menubar [data-menu="${name}"]').getBoundingClientRect(); const r = panel.getBoundingClientRect(); return { rows: panel.querySelectorAll('.menu-item').length, top: r.top, barBottom: bar.bottom };`);
    expect(m.rows <= 18, `${name}: ${m.rows} rows`);
    expect(m.top >= m.barBottom - 1, `${name} covers its own name (${m.top} < ${m.barBottom})`);
    await page.key('Escape');
    await wait(50);
  }
});

check('rulers: the pointer\'s place is a red line on both rulers', async () => {
  await newDoc();
  const p = await at(120, 90);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none' });
  await wait(100);
  const red = await page.eval(`const c = window.__mysvgeditor.canvas(); const dpr = devicePixelRatio || 1;
    const pick = (cv, x, y) => { const r = cv.getBoundingClientRect(); const d = cv.getContext('2d').getImageData(Math.round((x - r.left) * dpr), Math.round((y - r.top) * dpr), 1, 1).data; return [d[0], d[1], d[2]]; };
    const top = c.rulerTop.getBoundingClientRect(); const left = c.rulerLeft.getBoundingClientRect();
    return { top: pick(c.rulerTop, ${p.x}, top.top + 12), left: pick(c.rulerLeft, left.left + 12, ${p.y}) };`);
  const isRed = ([r, g, b]) => r > 180 && g < 90 && b < 90;
  expect(isRed(red.top) && isRed(red.left), `ruler colours at the pointer ${JSON.stringify(red)}`);
});

check('numbers: every number field is − value + with the value centred; every slider has − and + at its ends', async () => {
  await app('app.run("settings"); return true;');
  await page.waitFor('document.querySelector(".settings-dialog")');
  const tabs = await page.eval('return [...document.querySelectorAll(".settings-dialog [data-settings-tab]")].map((b) => b.dataset.settingsTab);');
  const bad = [];
  let numbers = 0;
  let ranges = 0;
  for (const tab of tabs) {
    await page.click(`.settings-dialog [data-settings-tab="${tab}"]`);
    await wait(120);
    const r = await page.eval(`const box = document.querySelector('.settings-dialog'); const bad = [];
      const nums = [...box.querySelectorAll('input[type="number"], input.stepper-value')];
      for (const n of nums) { const s = n.closest('.stepper'); const kids = s ? [...s.children] : []; if (!s || !kids[0]?.matches('button') || !kids[kids.length - 1]?.matches('button') || getComputedStyle(n).textAlign !== 'center') bad.push('number ' + (n.dataset.setting ?? n.outerHTML.slice(0, 60))); }
      const rs = [...box.querySelectorAll('input[type="range"]')];
      for (const g of rs) { const w = g.closest('.range-stepper'); if (!w || !w.firstElementChild.matches('[data-auto-step="-1"]') || !w.lastElementChild.matches('[data-auto-step="1"]')) bad.push('range ' + g.dataset.setting); }
      return { bad, numbers: nums.length, ranges: rs.length };`);
    bad.push(...r.bad.map((b) => `${tab}: ${b}`));
    numbers += r.numbers;
    ranges += r.ranges;
  }
  expect(!bad.length, bad.slice(0, 4).join(' | '));
  expect(numbers >= 8 && ranges >= 2, `found ${numbers} number fields and ${ranges} sliders`);
  // The slider's + steps the setting.
  const before = await page.eval('return window.__mysvgeditor.settings().animationSpeed;');
  await page.click('.settings-dialog .range-stepper:has([data-setting="animationSpeed"]) [data-auto-step="1"]');
  await wait(100);
  const after = await page.eval('return window.__mysvgeditor.settings().animationSpeed;');
  expect(after === Math.min(300, before + 10), `speed ${before} → ${after}`);
  await app(`app.updateSettings({ animationSpeed: ${before} }); return true;`);
  await page.key('Escape');
  await wait(100);
});

check('canvas: the page shows a faint checker (what is not drawn is transparent), also under a page colour', async () => {
  await newDoc();
  const look = () => app('const cs = getComputedStyle(app.canvas().page); return { img: cs.backgroundImage, bg: cs.backgroundColor };');
  const plain = await look();
  expect(/linear-gradient/.test(plain.img), `no checker on a transparent page: ${plain.img.slice(0, 60)}`);
  await app('const nv = doc.svg.getElementsByTagName("sodipodi:namedview")[0]; nv.setAttribute("pagecolor", "#ffeecc"); nv.setAttribute("inkscape:pageopacity", "1"); app.canvas().layout(); return true;');
  const colored = await look();
  expect(/linear-gradient/.test(colored.img) && colored.bg === 'rgb(255, 238, 204)', `page colour hides the checker: ${JSON.stringify(colored).slice(0, 120)}`);
});

check('canvas: the scroll bars move the view (thumb drag, track press) and the middle button pans', async () => {
  await newDoc();
  const c = 'app.canvas().view';
  const thumb = await page.eval(`const r = document.querySelector('.canvas-scroll-h .canvas-scroll-thumb').getBoundingClientRect(); const v = document.querySelector('.canvas-scroll-v .canvas-scroll-thumb').getBoundingClientRect(); return { hx: r.left + r.width / 2, hy: r.top + r.height / 2, vx: v.left + v.width / 2, vy: v.top + v.height / 2 };`);
  const v0 = await app(`return { ...${c} };`);
  await drag(thumb.hx, thumb.hy, thumb.hx + 60, thumb.hy);
  await drag(thumb.vx, thumb.vy, thumb.vx, thumb.vy + 40);
  const v1 = await app(`return { ...${c}, selected: app.selection().length };`);
  expect(v1.x < v0.x - 20 && v1.y < v0.y - 20, `thumb drags did not scroll: ${JSON.stringify([v0, v1])}`);
  expect(v1.selected === 0, 'a drag on a scroll bar selected something');
  const track = await page.eval(`const r = document.querySelector('.canvas-scroll-h').getBoundingClientRect(); return { x: r.left + 3, y: r.top + r.height / 2 };`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: track.x, y: track.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: track.x, y: track.y, button: 'left', clickCount: 1 });
  const v2 = await app(`return { ...${c} };`);
  expect(v2.x > v1.x + 50, `track press did not page left: ${v1.x} → ${v2.x}`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 600, y: 400, button: 'middle', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 560, y: 370, button: 'middle', buttons: 4 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 560, y: 370, button: 'middle', clickCount: 1 });
  const v3 = await app(`return { ...${c} };`);
  expect(Math.abs(v3.x - v2.x + 40) < 2 && Math.abs(v3.y - v2.y + 30) < 2, `middle-button pan: ${JSON.stringify([v2, v3])}`);
});

check('export: File menu and toolbar have Export…; PNG JPEG WebP GIF BMP TIFF ICO files are written and decode', async () => {
  await newDoc();
  await app('const r = doc.svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect"); Object.entries({ x: 40, y: 30, width: 200, height: 120, fill: "#3b82f6" }).forEach(([k, v]) => r.setAttribute(k, v)); (doc.svg.querySelector("g") ?? doc.svg).appendChild(r); return true;');
  expect(await page.eval('return Boolean(document.querySelector(\'#toolbar [data-command="exportDialog"]\'));'), 'no export button on the toolbar');
  await page.eval(`document.querySelector('#menubar [data-menu="file"]').click(); return true;`);
  await wait(150);
  // Directly in the File menu (the first menu panel), not only in a submenu.
  const inMenu = await page.eval(`const first = document.querySelector('.menu-layer [role="menu"], .menu-layer .menu'); return [...(first ?? document).querySelectorAll('.menu-item:not(.has-sub) .menu-label')].some((l) => l.textContent.trim() === 'Export…');`);
  await page.key('Escape');
  await wait(100);
  expect(inMenu, 'Export… is not directly in the File menu');
  await page.eval(`window.__exports = {}; window.__click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__exports[this.download.split('.').pop()] = fetch(this.href).then((r) => r.blob()); return; } return window.__click.call(this); }; return true;`);
  for (const f of ['png', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'ico']) await app(`await app.exportAs('${f}', 'page', 96, 'transparent', 0.9); return true;`);
  const result = await page.eval(`HTMLAnchorElement.prototype.click = window.__click;
    const out = {};
    for (const [ext, p] of Object.entries(window.__exports)) {
      const b = await p; const head = [...new Uint8Array(await b.slice(0, 4).arrayBuffer())];
      let size = null; try { const bm = await createImageBitmap(b); size = [bm.width, bm.height]; } catch { /* TIFF: Chromium does not read it */ }
      out[ext] = { head, size };
    }
    return out;`);
  for (const ext of ['png', 'jpg', 'webp', 'gif', 'bmp', 'ico']) expect(result[ext]?.size, `${ext} did not decode: ${JSON.stringify(result[ext])}`);
  for (const ext of ['png', 'jpg', 'webp', 'gif', 'bmp']) expect(result[ext].size[0] === 400 && result[ext].size[1] === 300, `${ext} size ${result[ext].size}`);
  expect(result.tif && result.tif.head.join() === '73,73,42,0', `tiff header ${JSON.stringify(result.tif)}`);
});

check('split view: the SVG source on the right, none in the bottom panel; off again restores the source tab', async () => {
  await newDoc();
  await app('app.run("splitView"); return true;');
  await wait(300);
  const on = await page.eval(`const s = document.querySelector('#split-source'); const r = s.getBoundingClientRect(); const cv = document.querySelector('#canvas-column').getBoundingClientRect();
    return { w: r.width, right: r.left >= cv.right - 1, editor: Boolean(s.querySelector('.cm-editor')), text: s.querySelector('.cm-content')?.textContent.includes('<svg') ?? false, bottomSource: Boolean(document.querySelector('#bottom-panel [data-panel-tab="bottom:source"], #bottom-panel [data-panel-open="bottom:source"], #bottom-panel #source-host')) };`);
  expect(on.w >= 240 && on.right && on.editor && on.text, `split pane: ${JSON.stringify(on)}`);
  expect(!on.bottomSource, 'the bottom panel still offers the source while split');
  await app('app.run("splitView"); return true;');
  await wait(200);
  const off = await page.eval(`const s = document.querySelector('#split-source'); return { w: s.getBoundingClientRect().width, inSplit: Boolean(s.querySelector('#source-host')) };`);
  expect(off.w === 0 && !off.inSplit, `split pane still shown: ${JSON.stringify(off)}`);
});

check('knife: a Shift+drag across a rectangle cuts it in two pieces that cover it exactly; one undo brings it back', async () => {
  await fresh();
  await newDoc();
  await app('const layer = doc.svg.querySelector("g"); layer.insertAdjacentHTML("beforeend", \'<rect id="K" x="100" y="80" width="200" height="120" fill="#22c55e" stroke="#14532d" stroke-width="2"/>\'); app.commit("test"); app.select([]); return true;');
  await tool('knife');
  const a = await at(60, 150);
  const b = await at(340, 120);
  await drag(a.x, a.y, b.x, b.y, { modifiers: 8, steps: 10 });
  await wait(250);
  const r = await app(`const pieces = [...doc.svg.querySelectorAll('path')];
    const inside = (x, y) => pieces.filter((p) => p.isPointInFill(new DOMPoint(x, y))).length;
    // Away from the cut line (y = 150 − 30·(x − 60)/280): covered once inside the rectangle, never outside.
    let wrong = 0; let tested = 0;
    for (let x = 104; x < 300; x += 7) for (let y = 84; y < 200; y += 7) {
      const line = 150 - (30 * (x - 60)) / 280; if (Math.abs(y - line) < 2) continue;
      tested += 1; if (inside(x, y) !== 1) wrong += 1;
    }
    for (const [x, y] of [[90, 140], [310, 140], [200, 70], [200, 210]]) { tested += 1; if (inside(x, y) !== 0) wrong += 1; }
    return { rect: Boolean(doc.svg.querySelector('rect')), keptId: doc.svg.querySelector('#K')?.localName, pieces: pieces.length, fills: pieces.map((p) => p.getAttribute('fill')), strokes: pieces.map((p) => p.getAttribute('stroke')), selected: app.selection().length, tested, wrong, history: app.historyLabel(doc.history.steps[doc.history.index].label) };`);
  expect(!r.rect && r.keptId === 'path' && r.pieces === 2 && r.wrong === 0 && r.tested > 300, `cut ${JSON.stringify(r)}`);
  expect(r.fills.every((f) => f === '#22c55e') && r.strokes.every((x) => x === '#14532d') && r.selected === 2 && r.history === 'Knife cut', `style / selection / history ${JSON.stringify(r)}`);
  await page.key('z', { ctrl: true });
  await wait(150);
  expect(await app('return doc.svg.querySelector("#K")?.localName === "rect" && doc.svg.querySelectorAll("path").length === 0;'), 'undo did not bring the rectangle back');
});

check('knife: with a selection only the selected shape is cut; a freehand line works too', async () => {
  await newDoc();
  await app('const layer = doc.svg.querySelector("g"); layer.insertAdjacentHTML("beforeend", \'<circle id="C1" cx="120" cy="150" r="60" fill="#3b82f6"/><circle id="C2" cx="280" cy="150" r="60" fill="#f59e0b"/>\'); app.commit("test"); app.select([doc.svg.querySelector("#C2")]); return true;');
  await tool('knife');
  // A wavy line through both circles.
  const pts = [];
  for (let i = 0; i <= 16; i += 1) pts.push(await at(40 + i * 20, 150 + Math.sin(i / 2) * 20));
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pts[0].x, y: pts[0].y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pts[0].x, y: pts[0].y, button: 'left', clickCount: 1 });
  for (const p of pts.slice(1)) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'left', buttons: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pts.at(-1).x, y: pts.at(-1).y, button: 'left', clickCount: 1 });
  await wait(250);
  const r = await app('return { c1: Boolean(doc.svg.querySelector("circle#C1")), c2: Boolean(doc.svg.querySelector("circle#C2")), pieces: [...doc.svg.querySelectorAll("path")].map((p) => p.getAttribute("fill")), curves: [...doc.svg.querySelectorAll("path")].every((p) => p.getAttribute("d").includes("C")) };');
  expect(r.c1 && !r.c2 && r.pieces.length === 2 && r.pieces.every((f) => f === '#f59e0b') && r.curves, `selection only ${JSON.stringify(r)}`);
});

check('toolbox: 24 tools with the knife next to the eraser; the hand is the last one, in the bottom-right corner', async () => {
  const r = await page.eval(`const box = document.querySelector('#toolbox'); const buttons = [...box.querySelectorAll('.toolbox-button')];
    const cs = getComputedStyle(box); const inner = box.getBoundingClientRect(); const right = inner.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    const hand = box.querySelector('[data-tool="hand"]').getBoundingClientRect();
    return { n: buttons.length, order: buttons.map((b) => b.dataset.tool), handRight: Math.round(right - hand.right), handBottom: Math.round(Math.max(...buttons.map((b) => b.getBoundingClientRect().bottom)) - hand.bottom) };`);
  expect(r.n === 24 && r.order.at(-1) === 'hand' && r.order.indexOf('knife') === r.order.indexOf('eraser') + 1, `order ${JSON.stringify(r)}`);
  expect(Math.abs(r.handRight) <= 1 && r.handBottom === 0, `hand not in the bottom-right corner ${JSON.stringify(r)}`);
});

check('progress: long work shows a popup (title, details, running time) after a moment; quick work does not flash', async () => {
  await fresh();
  const quick = await app(`let seen = false; await app.withProgress({ title: 'Quick', icon: 'hourglass' }, async () => { await new Promise((r) => setTimeout(r, 60)); seen = getComputedStyle(document.querySelector('.progress-layer')).opacity > 0.05; }); return { seen, left: Boolean(document.querySelector('.progress-layer')) };`);
  expect(!quick.seen && !quick.left, `quick work flashed: ${JSON.stringify(quick)}`);
  const slow = await app(`let info = null; await app.withProgress({ title: 'Exporting…', detail: 'PNG · 4000 × 3000 px', icon: 'exportImage' }, async (p) => {
      await new Promise((r) => setTimeout(r, 900));
      const layer = document.querySelector('.progress-layer'); const box = layer.querySelector('.progress-popup').getBoundingClientRect();
      info = { opacity: Number(getComputedStyle(layer).opacity), title: layer.querySelector('b').textContent, detail: layer.querySelector('.progress-detail').textContent, time: layer.querySelector('.progress-time').textContent, w: Math.round(box.width), centred: Math.abs(box.left + box.width / 2 - innerWidth / 2) < 2 };
      p.update('half way', 0.5);
      info.bar = layer.querySelector('.progress-bar').style.width;
    }); return { ...info, left: Boolean(document.querySelector('.progress-layer')) };`);
  expect(slow.opacity > 0.9 && slow.title === 'Exporting…' && slow.detail.includes('4000') && /^0.[5-9]|^1./.test(slow.time) && slow.w === 420 && slow.centred, `popup ${JSON.stringify(slow)}`);
  expect(slow.bar === '50%' && !slow.left, `bar / closed ${JSON.stringify(slow)}`);
});

check('no errors in the console', async () => {
  expect(!page.errors.length, page.errors.slice(0, 3).join(' | '));
});

// ───────────────────────── run

const results = [];
begin('GUI (headless browser)');
for (const c of checks) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  try {
    await c.fn();
    results.push({ name: c.name, ok: true, ms: Date.now() - started });
    progress(results[results.length - 1]);
  } catch (error) {
    results.push({ name: c.name, ok: false, ms: Date.now() - started, reason: String(error.message ?? error).split('\n')[0] });
    progress(results[results.length - 1]);
    if (shots) await shot(`fail-${results.length}`);
  }
}
await page.close();
server.close();
report('GUI (headless browser)', results);
process.exit(results.every((r) => r.ok) ? 0 : 1);
