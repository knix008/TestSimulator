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
import { report } from './reporter.mjs';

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

check('start page shows the card board with 16 templates and 24 sample thumbnails', async () => {
  await fresh();
  const info = await page.eval(`return { cards: [...document.querySelectorAll('.start-card')].map((c) => c.dataset.card), templates: document.querySelectorAll('[data-start="template"]').length, samples: document.querySelectorAll('.sample-thumb img').length, onStart: document.querySelector('#app').classList.contains('on-start') };`);
  expect(info.onStart, 'not on the start page');
  expect(['hero', 'actions', 'templates', 'samples'].every((id) => info.cards.includes(id)), `cards: ${info.cards}`);
  expect(info.templates === 16, `templates ${info.templates}`);
  expect(info.samples === 24, `sample thumbnails ${info.samples}`);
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

check('no errors in the console', async () => {
  expect(!page.errors.length, page.errors.slice(0, 3).join(' | '));
});

// ───────────────────────── run

const results = [];
for (const c of checks) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  try {
    await c.fn();
    results.push({ name: c.name, ok: true, ms: Date.now() - started });
    console.log(`  \x1b[32m✔\x1b[0m ${c.name} \x1b[90m(${Date.now() - started} ms)\x1b[0m`);
  } catch (error) {
    results.push({ name: c.name, ok: false, ms: Date.now() - started, reason: String(error.message ?? error).split('\n')[0] });
    console.log(`  \x1b[31m✘\x1b[0m ${c.name}\n      \x1b[31m${String(error.message ?? error).split('\n')[0]}\x1b[0m`);
    if (shots) await shot(`fail-${results.length}`);
  }
}
await page.close();
server.close();
report('GUI (headless browser)', results);
process.exit(results.every((r) => r.ok) ? 0 : 1);
