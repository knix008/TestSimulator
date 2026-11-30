// Desktop checks (Windows): the built app itself (src-tauri/target/release/MySVGEditor.exe, or
// MYSVGEDITOR_E2E_EXE) with a throw-away WebView2 profile and a DevTools port, so the user's own
// settings and a running copy are never touched. The print window is a window of its own; printing
// goes through the real WebView2 print settings into a PDF file (a test hook) instead of paper.
//   node test/desktop.mjs
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { begin, progress, report } from './reporter.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.env.MYSVGEDITOR_E2E_EXE || path.join(root, 'src-tauri', 'target', 'release', 'MySVGEditor.exe');
if (!fs.existsSync(exe)) {
  console.error(`no desktop build at ${exe}`);
  process.exit(1);
}
const port = 9700 + Math.floor(Math.random() * 200);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mysvgeditor-desktop-'));
const child = spawn(exe, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore' });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
const used = new Set();

/** The window whose view is `view` (main, dialog, guide): all load the same page. */
async function connect(view, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    let targets = [];
    try { targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page' && !used.has(t.id)); } catch { /* not up yet */ }
    for (const target of targets) {
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; }).catch(() => null);
      if (ws.readyState !== 1) continue;
      let id = 0;
      const pending = new Map();
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
        if (d.method === 'Runtime.exceptionThrown') errors.push(`${view}: ${d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text}`);
      };
      const send = (method, params = {}) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
      const ev = async (expr) => {
        const res = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
        if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? 'evaluation failed');
        return res.result?.result?.value;
      };
      await send('Runtime.enable');
      const v = await ev('return String(window.__MYSVGEDITOR_VIEW__ ?? "main");').catch(() => '');
      if (v === view) { used.add(target.id); return { send, ev }; }
      ws.close();
    }
    await wait(200);
  }
  throw new Error(`no ${view} window`);
}

async function until(page, expr, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.ev(`return Boolean(${expr});`).catch(() => false)) return true;
    await wait(150);
  }
  throw new Error(`timed out: ${expr}`);
}

const pdfInfo = (file) => {
  const text = fs.readFileSync(file, 'latin1');
  const box = text.match(/\/MediaBox\s*\[([^\]]+)\]/)?.[1].trim().split(/\s+/).map(Number) ?? [];
  return { pages: (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length, w: Math.round(box[2] ?? 0), h: Math.round(box[3] ?? 0), bytes: fs.statSync(file).size };
};

/** Clicks Print in the print window with the test hook set, and waits for the PDF. */
async function printToPdf(dialog, name) {
  const file = path.join(profile, `${name}.pdf`);
  await dialog.ev(`window.__MYSVGEDITOR_PRINT_TO__ = ${JSON.stringify(file)}; document.querySelector('[data-dialog-button="print"]').click(); return true;`).catch(() => {});
  for (let i = 0; i < 160 && !(fs.existsSync(file) && fs.statSync(file).size > 0); i += 1) await wait(150);
  await wait(400);
  if (!fs.existsSync(file)) throw new Error(`${name}: no PDF was printed`);
  return pdfInfo(file);
}

const checks = [];
const check = (name, fn) => checks.push({ name, fn });
const expect = (value, message) => { if (!value) throw new Error(message); };
let main;

check('desktop: the window starts with its own title bar; the panel buttons sit at its right', async () => {
  main = await connect('main');
  await until(main, 'window.__mysvgeditorBooted && document.querySelector("#menubar .menubar-item")', 30000);
  await main.ev('await window.__mysvgeditor.openSample("logo"); return true;');
  await wait(600);
  const info = await main.ev('return { desktop: window.__mysvgeditor.desktop, controls: document.querySelectorAll(".window-controls button").length, panels: [...document.querySelectorAll("#menubar .titlebar-panels [data-command]")].map((b) => b.dataset.command), order: document.querySelector("#menubar .titlebar-panels")?.nextElementSibling?.className };');
  expect(info.desktop && info.controls === 3, `window ${JSON.stringify(info)}`);
  expect(info.panels.join() === 'leftPanel,bottomPanel,rightPanel' && /window-controls/.test(info.order), `title bar ${JSON.stringify(info)}`);
});

check('print window: a window of its own with this computer\'s printers, copies, two-sided, colour and the preview', async () => {
  main.ev('window.__mysvgeditor.run("print"); return true;').catch(() => {});
  const dialog = await connect('dialog');
  await until(dialog, 'document.querySelectorAll(".print-dialog .pw-sheet iframe").length && document.querySelectorAll(".print-dialog [data-print=printer] option").length > 1', 20000);
  const info = await dialog.ev('return { printers: [...document.querySelectorAll(".print-dialog [data-print=printer] option")].map((o) => o.value), copies: Boolean(document.querySelector("[data-print-num=copies]")), duplex: Boolean(document.querySelector("[data-print=duplex]")), color: Boolean(document.querySelector("[data-print-seg=color]")), sheets: document.querySelectorAll(".print-dialog .pw-sheet").length };');
  expect(info.printers.length >= 3 && info.printers.includes('') && info.printers.includes('__dialog__'), `printers ${JSON.stringify(info.printers)}`);
  expect(info.copies && info.duplex && info.color && info.sheets === 1, `setup ${JSON.stringify(info)}`);
  const pdf = await printToPdf(dialog, 'drawing');
  expect(pdf.pages === 1 && pdf.w === 595 && pdf.h === 842 && pdf.bytes > 10000, `A4 drawing ${JSON.stringify(pdf)}`);
});

check('print: Letter landscape with narrow margins prints on that paper', async () => {
  await wait(500);
  main.ev('window.__mysvgeditor.run("print"); return true;').catch(() => {});
  const dialog = await connect('dialog');
  await until(dialog, 'document.querySelectorAll(".print-dialog .pw-sheet iframe").length && document.querySelectorAll(".print-dialog [data-print=printer] option").length > 1', 20000);
  await dialog.ev('const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }; set("[data-print=paper]", "Letter"); document.querySelector("[data-print-seg=landscape] [data-seg=true]").click(); set("[data-print=margin]", "narrow"); return true;');
  await until(dialog, 'parseFloat(document.querySelector(".print-dialog .pw-sheet")?.style.width) > parseFloat(document.querySelector(".print-dialog .pw-sheet")?.style.height)', 8000);
  const pdf = await printToPdf(dialog, 'letter');
  expect(pdf.pages === 1 && pdf.w === 792 && pdf.h === 612, `Letter landscape ${JSON.stringify(pdf)}`);
});

check('guide: a window with a contents list and pictures; Print gives the same pages as its preview', async () => {
  await wait(500);
  main.ev('window.__mysvgeditor.run("userGuide"); return true;').catch(() => {});
  const guide = await connect('guide');
  await until(guide, 'document.querySelector(".guide-toc-list li") && document.querySelector(".guide-frame")?.contentDocument?.images.length', 20000);
  await wait(1000);
  const g = await guide.ev('const doc = document.querySelector(".guide-frame").contentDocument; return { toc: document.querySelectorAll(".guide-toc-item").length, imgs: doc.images.length, loaded: [...doc.images].filter((i) => i.naturalWidth > 0).length, flags: document.querySelectorAll(".guide-flag svg").length };');
  expect(g.toc >= 15 && g.imgs >= 10 && g.loaded === g.imgs && g.flags === 2, `guide ${JSON.stringify(g)}`);
  guide.ev('document.querySelector("[data-guide=print]").click(); return true;').catch(() => {});
  const dialog = await connect('dialog');
  await until(dialog, 'document.querySelectorAll(".print-dialog .pw-sheet").length > 3', 30000);
  await wait(500);
  // Back to A4 portrait (the last check left Letter landscape).
  await dialog.ev('const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }; set("[data-print=paper]", "A4"); document.querySelector("[data-print-seg=landscape] [data-seg=false]").click(); set("[data-print=margin]", "normal"); return true;');
  await wait(2500);
  const sheets = await dialog.ev('return document.querySelectorAll(".print-dialog .pw-sheet").length;');
  const pdf = await printToPdf(dialog, 'guide');
  expect(pdf.w === 595 && pdf.h === 842 && Math.abs(pdf.pages - sheets) <= 1 && pdf.pages > 3, `guide pages: preview ${sheets}, printed ${JSON.stringify(pdf)}`);
});

/** A real click (pressed and released) in one window. */
async function clickIn(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

check('menus: in the smallest window the View menu opens in a window of its own, below its name, and its items work', async () => {
  // The smallest window the app allows.
  await main.ev('const min = Math.ceil(window.__mysvgeditor.state.minWidth || 900); await window.__TAURI_INTERNALS__.invoke("plugin:window|set_size", { label: "main", value: { Logical: { width: min, height: 640 } } }); return true;');
  await wait(600);
  const size = await main.ev('return { w: innerWidth, h: innerHeight };');
  expect(size.h <= 660, `window not at its smallest: ${JSON.stringify(size)}`);
  const view = await main.ev('const b = document.querySelector("#menubar [data-menu=view]").getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, bottom: b.bottom };');
  const before = await main.ev('return window.__mysvgeditor.settings().showRulers;');
  await clickIn(main, view.x, view.y);
  const menu = await connect('menu', 15000);
  await until(menu, 'document.querySelector(".menu-layer .popup-menu") && document.visibilityState === "visible"', 10000);
  const placed = await menu.ev('const panel = document.querySelector(".menu-layer .popup-menu"); const r = panel.getBoundingClientRect(); return { rows: panel.querySelectorAll(".menu-item").length, top: r.top + window.screenY, bottom: r.bottom, inner: innerHeight, sx: window.screenX, sy: window.screenY };');
  const mainTop = await main.ev('return window.screenY;');
  expect(placed.rows <= 18, `View menu has ${placed.rows} rows`);
  expect(placed.top >= mainTop + view.bottom - 2, `the menu covers the View name: menu top ${placed.top}, name bottom ${mainTop + view.bottom}`);
  expect(placed.bottom <= placed.inner, 'the menu is cut off by its window');
  // A submenu (Zoom) opens beside it, still in the menu window.
  const zoom = await menu.ev('const b = document.querySelector(".menu-layer .popup-menu .menu-item.has-sub").getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 };');
  await menu.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: zoom.x, y: zoom.y, button: 'none' });
  await until(menu, 'document.querySelectorAll(".menu-layer .popup-menu").length === 2', 5000);
  // An item runs in the main window, and the menu window goes away.
  const rulers = await menu.ev('const items = [...document.querySelectorAll(".menu-layer .popup-menu")][0].querySelectorAll(".menu-item"); const item = [...items].find((b) => b.getAttribute("role") === "menuitemcheckbox"); const r = item.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2, label: item.textContent.trim() };');
  await menu.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rulers.x, y: rulers.y, button: 'none' });
  await wait(250);
  await clickIn(menu, rulers.x, rulers.y);
  await until(main, `window.__mysvgeditor.settings().showRulers !== ${before}`, 5000);
  await until(menu, 'document.visibilityState === "hidden" || !document.querySelector(".menu-layer .popup-menu")', 5000);
  await main.ev(`window.__mysvgeditor.updateSettings({ showRulers: ${before} }); return true;`);
});

// ───────────────────────── the Rust side (export, trace, geometry, SVG text, launch arguments)

/** Page helpers: a fresh document with markup in its layer; fill / stroke membership in document coordinates. */
async function rustHelpers() {
  await main.ev(`
    const app = window.__mysvgeditor;
    window.__fresh = async (markup) => {
      await app.newDocument({ width: 200, height: 150, unit: 'px' });
      await new Promise((r) => setTimeout(r, 150));
      const doc = app.activeDoc();
      doc.svg.querySelector('g').insertAdjacentHTML('beforeend', markup);
      app.commit('test');
      return doc;
    };
    const local = (el, x, y) => { const m = el.transform?.baseVal?.consolidate()?.matrix; return m ? new DOMPoint(x, y).matrixTransform(m.inverse()) : new DOMPoint(x, y); };
    window.__inFill = (el, x, y) => el.isPointInFill(local(el, x, y));
    // Near an edge of any of the elements (those points are not judged: fitted outlines are within ~0.1).
    window.__near = (els, x, y, w = 1.6) => els.some((el) => {
      const sw = el.getAttribute('stroke-width'); const st = el.getAttribute('stroke');
      el.setAttribute('stroke', '#000'); el.setAttribute('stroke-width', String(w));
      const hit = el.isPointInStroke(local(el, x, y));
      if (sw === null) el.removeAttribute('stroke-width'); else el.setAttribute('stroke-width', sw);
      if (st === null) el.removeAttribute('stroke'); else el.setAttribute('stroke', st);
      return hit;
    });
    window.__grid = () => { const out = []; for (let x = 2.3; x < 200; x += 3.1) for (let y = 1.7; y < 150; y += 3.1) out.push([x, y]); return out; };
    return true;`);
}

const TWO_SHAPES = '<circle id="A" cx="70" cy="75" r="45" fill="#e11d48"/><rect id="B" x="80" y="40" width="90" height="70" fill="#2563eb" transform="rotate(15 125 75)"/>';

check('rust: launch arguments — one renderer for all windows, no GPU process of its own', async () => {
  const tree = execFileSync('powershell', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); do { $n = $ids.Count; $ids = @($ids + ($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId })) } while ($ids.Count -ne $n); ($all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { if ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'main' } }) -join ','`], { encoding: 'utf8' }).trim().split(',');
  const renderers = tree.filter((t) => t === 'renderer').length;
  expect(renderers === 1 && !tree.includes('gpu-process'), `processes ${tree.join(' ')}`);
  const options = await main.ev('return window.__TAURI_INTERNALS__.invoke("launch_options");');
  expect(options.hardwareAcceleration === true, `launch options ${JSON.stringify(options)}`);
});

check('rust: path booleans match the shapes point by point (union, difference, intersection, exclusion)', async () => {
  await rustHelpers();
  const rules = { union: 'a || b', difference: 'a && !b', intersection: 'a && b', exclusion: 'a !== b' };
  for (const [op, rule] of Object.entries(rules)) {
    const r = await main.ev(`
      const app = window.__mysvgeditor;
      const doc = await window.__fresh(${JSON.stringify(TWO_SHAPES)});
      const A = doc.svg.querySelector('#A'); const B = doc.svg.querySelector('#B');
      const grid = window.__grid().filter(([x, y]) => !window.__near([A, B], x, y));
      const want = grid.map(([x, y]) => { const a = window.__inFill(A, x, y); const b = window.__inFill(B, x, y); return ${rule}; });
      app.select([A, B]);
      await app.commands['${op}'].run();
      const out = app.selection();
      let wrong = 0;
      grid.forEach(([x, y], i) => { if (out.some((p) => window.__inFill(p, x, y)) !== want[i]) wrong += 1; });
      const d = out[0]?.getAttribute('d') ?? '';
      return { pieces: out.length, tested: grid.length, wrong, curves: d.includes('C'), nodes: (d.match(/[MLCZ]/g) ?? []).length, fill: out[0]?.getAttribute('fill') };`);
    expect(r.pieces === 1 && r.tested > 2000 && r.wrong === 0, `${op}: ${JSON.stringify(r)}`);
    expect(r.curves && r.nodes < 40 && r.fill === '#e11d48', `${op}: curves stay curves, style of the bottom shape: ${JSON.stringify(r)}`);
  }
});

check('rust: division gives pieces covering the bottom shape without overlap; cut gives open pieces', async () => {
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    let doc = await window.__fresh(${JSON.stringify(TWO_SHAPES)});
    const A = doc.svg.querySelector('#A'); const B = doc.svg.querySelector('#B');
    const grid = window.__grid().filter(([x, y]) => !window.__near([A, B], x, y));
    const inA = grid.map(([x, y]) => window.__inFill(A, x, y));
    app.select([A, B]);
    await app.commands.division.run();
    const pieces = app.selection();
    let wrong = 0; let overlap = 0;
    grid.forEach(([x, y], i) => { const n = pieces.filter((p) => window.__inFill(p, x, y)).length; if ((n > 0) !== inA[i]) wrong += 1; if (n > 1) overlap += 1; });
    doc = await window.__fresh(${JSON.stringify(TWO_SHAPES)});
    app.select([doc.svg.querySelector('#A'), doc.svg.querySelector('#B')]);
    await app.commands.cutPath.run();
    const cut = app.selection();
    return { pieces: pieces.length, tags: pieces.map((p) => p.localName).join(), wrong, overlap, cut: cut.length, open: cut.every((p) => !/Z/i.test(p.getAttribute('d'))) };`);
  expect(r.pieces === 2 && r.tags === 'path,path' && r.wrong === 0 && r.overlap === 0, `division ${JSON.stringify(r)}`);
  expect(r.cut === 2 && r.open, `cut ${JSON.stringify(r)}`);
});

check('rust: stroke to path covers exactly what the stroke painted (round caps and joins)', async () => {
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    const doc = await window.__fresh('<path id="S" d="M20 100 C60 20 120 20 170 100" fill="none" stroke="#16a34a" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>');
    const S = doc.svg.querySelector('#S');
    const stroked = (x, y, w) => { S.setAttribute('stroke-width', String(w)); const hit = S.isPointInStroke(new DOMPoint(x, y)); S.setAttribute('stroke-width', '12'); return hit; };
    const grid = window.__grid().filter(([x, y]) => stroked(x, y, 13.6) === stroked(x, y, 10.4));
    const want = grid.map(([x, y]) => S.isPointInStroke(new DOMPoint(x, y)));
    app.select([S]);
    await app.commands.strokeToPath.run();
    const outline = app.selection().find((p) => p.getAttribute('fill') === '#16a34a');
    let wrong = 0;
    grid.forEach(([x, y], i) => { if (outline.isPointInFill(new DOMPoint(x, y)) !== want[i]) wrong += 1; });
    return { tested: grid.length, wrong, nodes: outline.getAttribute('d').match(/[MLCZ]/g).length, originalGone: !doc.svg.querySelector('#S') };`);
  expect(r.tested > 2000 && r.wrong === 0 && r.originalGone && r.nodes < 60, `stroke ${JSON.stringify(r)}`);
});

check('rust: simplify keeps the look with fewer nodes; smooth makes curves; flatten makes lines', async () => {
  const wobble = `<path id="P" d="M10 75 ${Array.from({ length: 60 }, (_, i) => `L${10 + i * 3} ${(75 + Math.sin(i * 0.25) * 30).toFixed(2)}`).join(' ')}" fill="none" stroke="#000"/>`;
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    const nodes = (el) => (el.getAttribute('d').match(/[MLCZ]/g) ?? []).length;
    let doc = await window.__fresh(${JSON.stringify(wobble)});
    let P = doc.svg.querySelector('#P');
    const L0 = P.getTotalLength(); const samples = Array.from({ length: 51 }, (_, i) => P.getPointAtLength(L0 * i / 50));
    const before = nodes(P);
    app.select([P]); await app.commands.simplify.run(); P = app.selection()[0];
    const L1 = P.getTotalLength(); const pts = Array.from({ length: 400 }, (_, i) => P.getPointAtLength(L1 * i / 399));
    const dev = Math.max(...samples.map((s) => Math.min(...pts.map((q) => Math.hypot(q.x - s.x, q.y - s.y)))));
    const simplified = { before, after: nodes(P), dev };
    doc = await window.__fresh('<path id="Q" d="M40 40 L160 40 L160 110 L40 110 Z" fill="#999"/>');
    app.select([doc.svg.querySelector('#Q')]); await app.commands.smooth.run();
    const smooth = app.selection()[0].getAttribute('d');
    doc = await window.__fresh('<circle id="C" cx="100" cy="75" r="50" fill="#999"/>');
    app.select([doc.svg.querySelector('#C')]); await app.commands.flatten.run();
    const flat = app.selection()[0].getAttribute('d');
    return { simplified, smooth: (smooth.match(/C/g) ?? []).length, flatCurves: flat.includes('C'), flatLines: (flat.match(/L/g) ?? []).length };`);
  expect(r.simplified.after < r.simplified.before / 3 && r.simplified.dev < 3, `simplify ${JSON.stringify(r.simplified)}`);
  expect(r.smooth === 4 && !r.flatCurves && r.flatLines > 8, `smooth / flatten ${JSON.stringify(r)}`);
});

check('rust: clean up removes comments, unused defs and empty groups, keeps layers, one undo step', async () => {
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    const doc = await window.__fresh('<!-- note --><rect id="R" x="10.123456" y="10" width="50" height="40" fill="url(#gUsed)"/><g id="emptyGroup"></g>');
    const defs = doc.svg.querySelector('defs') ?? doc.svg.insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'defs'), doc.svg.firstChild);
    defs.insertAdjacentHTML('beforeend', '<linearGradient id="gUsed"><stop offset="0" stop-color="#f00"/></linearGradient><linearGradient id="gUnused"/>');
    app.commit('test');
    await app.commands.cleanup.run();
    const text = new XMLSerializer().serializeToString(app.activeDoc().svg);
    const after = { unusedGone: !text.includes('gUnused'), usedKept: text.includes('gUsed'), commentGone: !text.includes('note'), emptyGone: !text.includes('emptyGroup'), rounded: text.includes('x="10.123"'), layerKept: Boolean(app.activeDoc().svg.querySelector('g')) };
    app.undo();
    return { ...after, undone: new XMLSerializer().serializeToString(app.activeDoc().svg).includes('gUnused') };`);
  expect(Object.values(r).every(Boolean), `clean up ${JSON.stringify(r)}`);
});

check('rust: export writes every picture format and vector PDF; trace (native) and SVG text (WebAssembly core) work', async () => {
  await main.ev('await window.__mysvgeditor.openSample("logo"); return true;');
  await wait(600);
  const out = fs.mkdtempSync(path.join(profile, 'export-'));
  const magic = { png: '89504e47', jpeg: 'ffd8ff', webp: '52494646', avif: '000000', gif: '47494638', bmp: '424d', tiff: '49492a00', ico: '00000100', pdf: '25504446' };
  for (const format of Object.keys(magic)) {
    const file = path.join(out, `logo.${format}`).replace(/\\/g, '/');
    const r = await main.ev(`
      const doc = window.__mysvgeditor.activeDoc(); const vb = doc.svg.viewBox.baseVal;
      const c = doc.svg.cloneNode(true); c.setAttribute('width', 320); c.setAttribute('height', Math.round(320 * vb.height / vb.width));
      return await window.__TAURI_INTERNALS__.invoke('export_document', { request: { svg: new XMLSerializer().serializeToString(c), format: '${format}', quality: 0.9, title: 'logo' }, path: ${JSON.stringify(file)} });`);
    const head = fs.readFileSync(file).subarray(0, 4).toString('hex');
    expect(head.startsWith(magic[format]) && r.bytes > 100, `${format}: ${head} ${JSON.stringify(r)}`);
    if (format === 'avif') expect(fs.readFileSync(file).subarray(4, 12).toString() === 'ftypavif', 'avif brand');
    if (format === 'pdf') expect(!fs.readFileSync(file, 'latin1').includes('/Subtype /Image'), 'the PDF is vector');
  }
  const t = await main.ev(`
    const c = document.createElement('canvas'); c.width = 60; c.height = 40; const x = c.getContext('2d');
    x.fillStyle = '#ff0000'; x.fillRect(0, 0, 60, 40); x.fillStyle = '#0000ff'; x.fillRect(20, 10, 20, 20);
    const r = await window.__TAURI_INTERNALS__.invoke('trace_image', { request: { href: c.toDataURL('image/png'), colors: 2, detail: 160 } });
    // SVG text: the Rust core as WebAssembly in the page.
    const core = window.__mysvgeditor.core;
    const o = core('optimize', { text: '<svg xmlns="http://www.w3.org/2000/svg"><metadata/><g><path d="M0.12345 1L2 3"/></g></svg>', precision: 2, indent: true });
    const p = core('pretty', { text: '<svg><g><rect/></g></svg>' });
    return { fills: r.paths.map((q) => q.fill), size: [r.width, r.height], o: o.text, p };`);
  expect(t.fills.join() === '#ff0000,#0000ff' && t.size.join() === '60,40', `trace ${JSON.stringify(t)}`);
  expect(t.o.includes('d="M0.12 1L2 3"') && !t.o.includes('metadata') && t.p === '<svg>\n  <g>\n    <rect/>\n  </g>\n</svg>', `svg text ${JSON.stringify(t)}`);
});

check('rust: the problems panel — repeated ids, broken references, outside pictures, empty groups (Rust) and invisible shapes (page)', async () => {
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    await window.__fresh('<rect id="dup" x="5" y="5" width="20" height="20" fill="url(#missing)"/><rect id="dup" x="40" y="5" width="20" height="20" fill="#000"/><image href="photo.png" x="0" y="0" width="10" height="10"/><g id="emptyG"></g><rect id="ghost" x="70" y="5" width="20" height="20" fill="none" stroke="none"/>');
    const start = Date.now();
    while (Date.now() - start < 5000 && !app.state.problems.some((p) => p.code === 'invisible')) await new Promise((r) => setTimeout(r, 100));
    return app.state.problems.map((p) => ({ code: p.code, where: p.where }));`);
  const codes = r.map((p) => p.code);
  for (const code of ['duplicateId', 'brokenRef', 'externalImages', 'emptyGroup', 'invisible']) expect(codes.includes(code), `${code} missing: ${JSON.stringify(r)}`);
  expect(r.find((p) => p.code === 'duplicateId').where === '<rect> #dup' && r.some((p) => p.code === 'invisible' && p.where === '<rect> #ghost'), `elements ${JSON.stringify(r)}`);
});

check('rust: a very large picture is imported scaled to 4096 px (memory), a small one unchanged', async () => {
  const big = path.join(profile, 'big-photo.png').replace(/\\/g, '/');
  const small = path.join(profile, 'small.png').replace(/\\/g, '/');
  await main.ev(`
    const inv = window.__TAURI_INTERNALS__.invoke;
    const svg = (w, h) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="#3b82f6"/><circle cx="' + w / 2 + '" cy="' + h / 2 + '" r="' + h / 3 + '" fill="#f59e0b"/></svg>';
    await inv('export_document', { request: { svg: svg(6000, 3000), format: 'png' }, path: ${JSON.stringify(big)} });
    await inv('export_document', { request: { svg: svg(300, 200), format: 'png' }, path: ${JSON.stringify(small)} });
    return true;`);
  const r = await main.ev(`
    const app = window.__mysvgeditor;
    await window.__fresh('');
    const sizeOf = (href) => new Promise((res) => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight]); i.src = href; });
    await app.importFile({ path: ${JSON.stringify(big)} });
    const bigEl = app.selection()[0];
    await app.importFile({ path: ${JSON.stringify(small)} });
    const smallEl = app.selection()[0];
    const href = (el) => el.getAttribute('href') ?? el.getAttribute('xlink:href');
    return { big: await sizeOf(href(bigEl)), small: await sizeOf(href(smallEl)), bigBox: [bigEl.getAttribute('width'), bigEl.getAttribute('height')], log: app.state.log.slice(-3).map((l) => l.text) };`);
  expect(r.big.join() === '4096,2048' && r.small.join() === '300,200', `sizes ${JSON.stringify(r)}`);
  expect(r.log.some((l) => /6000/.test(l) && /4096/.test(l)), `the scaling is logged ${JSON.stringify(r.log)}`);
});

check('rust: paper.js is never loaded on the desktop', async () => {
  const r = await main.ev('return { paper: performance.getEntriesByType("resource").filter((e) => /paper/i.test(e.name)).map((e) => e.name), global: typeof window.paper };');
  expect(r.paper.length === 0 && r.global === 'undefined', `paper ${JSON.stringify(r)}`);
});

check('desktop: no errors in any window', async () => {
  expect(!errors.length, errors.slice(0, 3).join(' | '));
});

const results = [];
begin('Desktop (Windows app)');
for (const c of checks) {
  const started = Date.now();
  try {
    await c.fn();
    results.push({ name: c.name, ok: true, ms: Date.now() - started });
    progress(results[results.length - 1]);
  } catch (error) {
    results.push({ name: c.name, ok: false, ms: Date.now() - started, reason: String(error.message ?? error).split('\n')[0] });
    progress(results[results.length - 1]);
  }
}
child.kill();
setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still held */ } }, 1500);
report('Desktop (Windows app)', results);
setTimeout(() => process.exit(results.every((r) => r.ok) ? 0 : 1), 1800);
