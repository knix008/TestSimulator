// Desktop checks (Windows): the built app itself (src-tauri/target/release/MySVGEditor.exe, or
// MYSVGEDITOR_E2E_EXE) with a throw-away WebView2 profile and a DevTools port, so the user's own
// settings and a running copy are never touched. The print window is a window of its own; printing
// goes through the real WebView2 print settings into a PDF file (a test hook) instead of paper.
//   node test/desktop.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { report } from './reporter.mjs';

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

check('desktop: no errors in any window', async () => {
  expect(!errors.length, errors.slice(0, 3).join(' | '));
});

const results = [];
for (const c of checks) {
  const started = Date.now();
  try {
    await c.fn();
    results.push({ name: c.name, ok: true, ms: Date.now() - started });
    console.log(`  \x1b[32m✔\x1b[0m ${c.name} \x1b[90m(${Date.now() - started} ms)\x1b[0m`);
  } catch (error) {
    results.push({ name: c.name, ok: false, ms: Date.now() - started, reason: String(error.message ?? error).split('\n')[0] });
    console.log(`  \x1b[31m✘\x1b[0m ${c.name}\n      \x1b[31m${String(error.message ?? error).split('\n')[0]}\x1b[0m`);
  }
}
child.kill();
setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still held */ } }, 1500);
report('Desktop (Windows app)', results);
setTimeout(() => process.exit(results.every((r) => r.ok) ? 0 : 1), 1800);
