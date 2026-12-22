// Web E2E: the app in headless Edge/Chrome, driven with real mouse and key events over CDP. Each case starts from a fresh
// default scene. Prints "E2E: <passed> passed, <failed> failed" and writes test-results/web/ (screenshots of every
// workspace, results.json). E2E_ONLY=<substring>[|<substring>…] runs matching cases only;
// E2E_SHARD=<i>/<n> runs every n-th case from the i-th; E2E_OUT=<name> writes to test-results/<name>, so that runs side by side keep apart;
// E2E_SLOW=<rate> slows the page's processor down, to find what depends on its speed.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep, startVite, waitFor } from './cdp.mjs';
import { resultLine, totalsLine } from './report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(root, 'test-results', path.basename(process.env.E2E_OUT || 'web'));
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });

const vite = await startVite(root);
// The whole suite runs in English, so that what it reads and prints is English. The start screen goes at once, but in the tests of the change itself.
const before = 'localStorage.setItem("my3d.settings", JSON.stringify({ language: "en", showStart: false, askTutorial: false, pythonRuntime: "builtin", startChange: "none" }))';
const { cdp, errors, stop } = await launchBrowser(vite.url, { width: 1600, height: 950, before });
const js = (expression) => cdp.evaluate(expression);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false }).catch(() => {});
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const eq = (a, b, message) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${message}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

const tid = (id) => `[data-testid="${id}"]`;
const exists = (id) => js(`Boolean(window.__my3d.query(${JSON.stringify(tid(id))}))`);
const rect = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 } : null; })()`);
/** A real click on an element found by test id. */
async function click(id, button = 'left') {
  await waitFor(() => rect(tid(id)), 5000).catch((error) => { throw new Error(`nothing to click with test id ${id}: ${error.message}`); });
  await js(`document.querySelector(${JSON.stringify(tid(id))})?.scrollIntoView({ block: 'nearest' })`);
  // What slides to its place (the cards of the start screen) is pressed where it comes to rest.
  await js(`(() => { const el = document.querySelector(${JSON.stringify(tid(id))}); return Promise.race([Promise.allSettled(document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.contains(el) && Number.isFinite(a.effect.getComputedTiming().endTime)).map((a) => a.finished)), new Promise((resolve) => { setTimeout(resolve, 1500); })]).then(() => true); })()`);
  const r = await rect(tid(id));
  await cdp.click(r.cx, r.cy, button);
  await frame();
}
const frame = () => js('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
/** Keeps the mouse over a point (hover decides which editor gets keys). */
const moveTo = async (x, y) => { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await frame(); };
const KEY_CODES = { Tab: 9, Enter: 13, Escape: 27, Delete: 46, F3: 114, F12: 123, ' ': 32, Home: 36, ArrowLeft: 37, ArrowRight: 39 };
async function press(key, { ctrl, shift, alt, code } = {}) {
  const modifiers = (alt ? 1 : 0) | (ctrl ? 2 : 0) | (shift ? 8 : 0);
  const text = key.length === 1 && !ctrl && !alt ? (shift ? key.toUpperCase() : key) : undefined;
  const vk = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined);
  const k = shift && key.length === 1 ? key.toUpperCase() : key;
  const finalCode = code ?? (key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : key.length === 1 && /[0-9]/.test(key) ? `Digit${key}` : key);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: finalCode, modifiers, text, windowsVirtualKeyCode: vk });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: finalCode, modifiers, windowsVirtualKeyCode: vk });
  await frame();
}
const doc = (expr) => js(`(() => { const doc = window.__my3d.doc; const active = doc.objects.find((o) => o.id === doc.activeId); return ${expr}; })()`);
const op = (id, props = {}) => js(`window.__my3d.op(${JSON.stringify(id)}, ${JSON.stringify(props)})`);
const screenPos = (p) => js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; const q = v.project(${JSON.stringify(p)}); const r = document.querySelector('[data-testid=view3d]').getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; })()`);
const viewRect = () => rect(tid('view3d'));
/** Hovers the middle of the 3D view, so keys go to it. */
const hoverView = async () => { const r = await viewRect(); await moveTo(r.cx, r.cy); return r; };
/** Average colour and the number of distinct colours in a canvas (a blank or failed canvas has one). */
const canvasStats = (selector = tid('gl-canvas')) => js(`(() => {
  const c = document.querySelector(${JSON.stringify(selector)});
  const small = document.createElement('canvas'); small.width = 64; small.height = 64;
  const g = small.getContext('2d'); g.drawImage(c, 0, 0, 64, 64);
  const d = g.getImageData(0, 0, 64, 64).data;
  const seen = new Set();
  for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 3) + ',' + (d[i+1] >> 3) + ',' + (d[i+2] >> 3));
  return { distinct: seen.size, width: c.width, height: c.height };
})()`);
/** Opens the first-level menu, then clicks a real row with this op id or test id. */
async function menu(title, ...path_) {
  await click(title);
  for (const p of path_) {
    const selector = p.startsWith('op:') ? `.menu [data-op="${p.slice(3)}"]` : `.menu [data-testid="${p}"]`;
    const r = await waitFor(() => rect(selector), 3000);
    await moveTo(r.cx, r.cy);
    await cdp.click(r.cx, r.cy);
    await frame();
  }
}
const menuLabel = async (title, text) => {
  await click(title);
  const r = await waitFor(() => js(`(() => { const row = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes(${JSON.stringify(text)})); if (!row) return null; const q = row.getBoundingClientRect(); return { cx: q.x + q.width / 2, cy: q.y + q.height / 2 }; })()`), 3000);
  await moveTo(r.cx, r.cy);
  return r;
};

const results = [];
const only = process.env.E2E_ONLY?.toLowerCase();
const [shard, shards] = (process.env.E2E_SHARD ?? '1/1').split('/').map(Number);
let turn = 0;
async function reset(workspace = 'layout') {
  await js(`(() => {
    const app = window.__my3d;
    app.closeMenus(); app.closeAllDialogs();
    localStorage.clear();
    if (app.playing) app.togglePlay();
    return import('/src/core/doc.js').then((m) => { app.replaceDocument(m.serialize(m.createDefaultScene()), true); app.renderResult = null; app.projectName = null; app.resetLayouts(); app.setWorkspace(${JSON.stringify(workspace)}); app.editorsOf('view3d')[0]?.api.setTool('select'); });
  })()`);
  await frame();
}
async function test(name, fn, workspace = 'layout') {
  if (only && !only.split('|').some((part) => name.toLowerCase().includes(part))) return;
  if (turn++ % shards !== shard - 1) return;
  const started = performance.now();
  const before = errors.length;
  try {
    await reset(workspace);
    await fn();
    if (errors.length > before) throw new Error(`page errors: ${errors.slice(before).join(' | ').slice(0, 400)}`);
    results.push({ name, ok: true });
    console.log(resultLine({ status: 'pass', name, ms: performance.now() - started }));
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(resultLine({ status: 'fail', name, ms: performance.now() - started, error: error.message }));
    try { await cdp.screenshot(path.join(shots, `fail-${name.replace(/[^\w-]+/g, '_').slice(0, 60)}.png`)); } catch { /* gone */ }
  }
}

if (process.env.E2E_SLOW) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.E2E_SLOW) });

// ───────────────────────── start-up and chrome

const click2bg = async (kind) => { const r = await js(`(() => { const b = document.querySelector('[data-bg-card=${kind}]'); b.scrollIntoView({ block: 'nearest' }); const x = b.getBoundingClientRect(); return { x: x.x + x.width / 2, y: x.y + x.height / 2 }; })()`); await cdp.click(r.x, r.y); };
await test('starts with the default scene and no page errors', async () => {
  eq(await doc('doc.objects.map((o) => o.type)'), ['MESH', 'LIGHT', 'CAMERA'], 'objects');
  assert(await exists('topbar'), 'top bar');
  assert(await exists('statusbar'), 'status bar');
});
await test('the 3D view draws: the canvas is not one flat colour', async () => {
  await frame();
  const s = await canvasStats();
  assert(s.width > 300 && s.height > 200, `canvas size ${s.width}x${s.height}`);
  assert(s.distinct > 3, `only ${s.distinct} colours`);
  await cdp.screenshot(path.join(shots, 'start.png'));
});
await test('every workspace builds its editors, draws and shows no error', async () => {
  const list = await js("[...document.querySelectorAll('[data-testid=workspaces] button')].map((b) => b.dataset.testid)");
  eq(list.length, 14, 'workspace count');
  for (const id of list) {
    await click(id);
    await frame();
    await sleep(120);
    assert(await js(`document.querySelector(${JSON.stringify(tid(id))}).classList.contains('on')`), `${id} is not on`);
    assert(await js("document.querySelectorAll('.area').length") >= 1, `${id} has no area`);
    await cdp.screenshot(path.join(shots, `${id}.png`));
  }
  eq(await js("document.querySelector('[data-testid=status-msg]').classList.contains('status-error')"), false, 'status error');
});
await test('workspaces switch the mode: Modeling edits, Sculpting sculpts', async () => {
  await click('ws-modeling');
  eq(await doc('doc.mode'), 'EDIT', 'Modeling');
  await click('ws-sculpting');
  eq(await doc('doc.mode'), 'SCULPT', 'Sculpting');
  await click('ws-layout');
  eq(await doc('doc.mode'), 'OBJECT', 'Layout');
});
await test('every top menu opens and has rows', async () => {
  for (const id of ['menu-file', 'menu-edit', 'menu-render', 'menu-window', 'menu-help', 'menu-view', 'menu-select', 'menu-add', 'menu-object']) {
    await click(id);
    assert(await js("document.querySelectorAll('.menu .menu-item').length") > 0, `${id} is empty`);
    await press('Escape');
    eq(await js("document.querySelectorAll('.menu').length"), 0, `${id} did not close`);
  }
});
await test('title bar menus: every title has its coloured icon, and every row of every menu and submenu has an icon', async () => {
  const out = await js(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const titles = ['menu-file', 'menu-edit', 'menu-render', 'menu-window', 'menu-help'].map((id) => document.querySelector('[data-testid=' + id + ']'));
    const titled = titles.every((el) => el.querySelector('svg') && el.querySelector('svg').style.color);
    const missing = [];
    let rows = 0;
    for (const title of titles) {
      title.click();
      await sleep(80);
      const walk = async (level, path) => {
        const menu = document.querySelector('.menu[data-level="' + level + '"]');
        if (!menu) return;
        for (const row of [...menu.querySelectorAll(':scope > .menu-item')]) {
          rows++;
          const label = row.querySelector('.menu-label')?.textContent;
          if (!row.querySelector('.menu-icon svg')) missing.push(path + ' > ' + label);
          row.dispatchEvent(new MouseEvent('mouseenter'));
          await sleep(30);
          if (row.classList.contains('sub-open') && document.querySelector('.menu[data-level="' + (level + 1) + '"]')) await walk(level + 1, path + ' > ' + label);
        }
      };
      await walk(0, title.dataset.testid);
      document.body.click();
      await sleep(40);
    }
    return { titled, rows, missing };
  })()`);
  assert(out.titled, 'each title has a coloured icon');
  assert(out.rows > 40, `${out.rows} rows walked`);
  eq(out.missing, [], 'rows without an icon');
  await press('Escape');
});
await test('colour icons: in every workspace, every toolbar, header and tab button draws its icon in its own colour', async () => {
  const left = [];
  for (const ws of ['layout', 'modeling', 'sculpting', 'uv', 'paint', 'shading', 'animation', 'rendering', 'compositing', 'geonodes', 'video', 'tracking', 'assets', 'scripting']) {
    await click(`ws-${ws}`);
    await frame();
    await sleep(150);
    const found = await js(`(() => {
      const out = [];
      for (const b of document.querySelectorAll('button')) {
        if (b.closest('.start') || b.offsetParent === null) continue;
        // A pressed or main button keeps the button's own colour so its icon reads on the accent.
        if (b.matches('.on, .active, .primary, .checked')) continue;
        const svg = b.querySelector(':scope > svg, :scope > .menu-icon > svg');
        // Flags and swatches are pictures in their own colours; the line icons are the ones that take a tone.
        if (!svg || !svg.matches('.ico, .about-mark')) continue;
        const icon = getComputedStyle(svg).color;
        if (icon === getComputedStyle(b).color) out.push((svg.dataset.icon || svg.getAttribute('class')) + ' in ' + (b.dataset.testid || b.className));
      }
      return out;
    })()`);
    for (const f of found) left.push(`${ws}: ${f}`);
  }
  eq(left, [], 'buttons whose icon has no colour of its own');
  await click('ws-layout');
  await frame();
});
await test('Tools & Library panel: on the left of the workspace, sections that fold and remember it, a search, and a click that does the thing', async () => {
  assert(await exists('side-panel-library'), 'the panel');
  const left = await js("(() => { const p = document.querySelector('[data-testid=side-panel-library]').getBoundingClientRect(); const s = document.querySelector('.screen').getBoundingClientRect(); return p.right <= s.left + 1 && p.width > 150; })()");
  assert(left, 'left of the areas');
  for (const id of ['tools', 'add', 'modifiers', 'materials', 'assets', 'physics']) assert(await exists(`library-section-${id}`), id);
  // Add: a click makes the object at the 3D cursor.
  const before = await doc('doc.objects.length');
  await js("document.querySelector('[data-item^=\"op:mesh.primitive_torus_add\"]').click()");
  await frame();
  eq(await doc('doc.objects.length'), before + 1, 'a torus');
  eq(await doc('active.name'), 'Torus', 'and it is active');
  // Modifiers go on the active object; materials on the selection.
  await js("document.querySelector('[data-item=\"modifier:BEVEL\"]').click()");
  await frame();
  eq(await doc("active.modifiers.at(-1).type"), 'BEVEL', 'a bevel');
  await js("document.querySelector('[data-item=\"asset:lib_gold\"]').click()");
  await frame();
  eq(await doc("doc.materials.find((m) => m.id === active.materials[0]).metallic"), 1, 'gold on it');
  // A tool button switches the 3D view's tool.
  await js("document.querySelector('[data-item=\"tool:rotate\"]').click()");
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.tool.name"), 'rotate', 'the rotate tool');
  await js("document.querySelector('[data-item=\"tool:select\"]').click()");
  // Search narrows to what matches and opens the sections it finds things in.
  await js("(() => { const s = document.querySelector('[data-testid=library-search]'); s.value = 'torus'; s.dispatchEvent(new Event('input')); })()");
  await frame();
  const found = await js("[...document.querySelectorAll('.library-item')].map((b) => b.textContent)");
  assert(found.length >= 1 && found.every((x) => x.toLowerCase().includes('torus')), `search: ${found}`);
  await js("(() => { const s = document.querySelector('[data-testid=library-search]'); s.value = ''; s.dispatchEvent(new Event('input')); })()");
  // A section folds, and stays folded.
  await click('library-head-materials');
  await frame();
  eq(await js("document.querySelectorAll('[data-testid=library-section-materials] .library-item').length"), 0, 'folded');
  eq(await js('window.__my3d.settings.libraryClosed.materials'), true, 'remembered');
  await click('library-head-materials');
  // The whole panel folds to a strip and back.
  await click('side-fold-library');
  await frame();
  assert(await js("document.querySelector('[data-testid=side-panel-library]').getBoundingClientRect().width < 40"), 'folded panel');
  await click('side-fold-library');
  await frame();
  // Items that cannot run now are dimmed: with nothing selected, a modifier has nothing to go on.
  await js("window.__my3d.op('object.select_all', { action: 'DESELECT' }); window.__my3d.doc.activeId = null; window.__my3d.touch();");
  await frame();
  await frame();
  assert(await js("document.querySelector('[data-item=\"modifier:BEVEL\"]').classList.contains('dim')"), 'dimmed');
  await js("window.__my3d.op('wm.new')").catch(() => {});
  await js('window.__my3d.fileSaved?.()');
});
await test('Tools & Library: dragging into the 3D view adds the object where it is let go, and a material onto the object under the pointer', async () => {
  await js("window.__my3d.fileSaved(); window.__my3d.op('wm.new')");
  await frame();
  const drop = (payload, x, y) => js(`(() => {
    const c = document.querySelector('[data-testid=gl-canvas]');
    const r = c.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.setData('application/x-my3d-library', ${JSON.stringify(JSON.stringify(payload))});
    const at = { clientX: r.left + r.width * ${x}, clientY: r.top + r.height * ${y}, bubbles: true, cancelable: true, dataTransfer: dt };
    c.dispatchEvent(new DragEvent('dragover', at));
    c.dispatchEvent(new DragEvent('drop', at));
    return true;
  })()`);
  const cursor = await doc('doc.cursor');
  await drop({ kind: 'op', id: 'mesh.primitive_uv_sphere_add', props: {} }, 0.2, 0.75);
  await frame();
  const ball = await doc("doc.objects.find((o) => o.name === 'UV Sphere')?.location");
  assert(ball, 'a sphere');
  assert(Math.hypot(ball[0] - cursor[0], ball[1] - cursor[1]) > 0.5, `away from the cursor: ${ball}`);
  assert(Math.abs(ball[2]) < 0.05, `on the ground: ${ball}`);
  eq(await doc('doc.cursor'), cursor, 'the cursor stays');
  // The default cube is in the middle of the view: gold dropped there goes on it.
  await drop({ kind: 'asset', id: 'lib_gold' }, 0.5, 0.5);
  await frame();
  eq(await doc("doc.materials.find((m) => m.id === doc.objects.find((o) => o.name === 'Cube').materials[0])?.metallic"), 1, 'the cube is gold');
  await js("window.__my3d.fileSaved(); window.__my3d.op('wm.new')");
  await frame();
});
await test('the top bar fits: nothing is cut off at the measured minimum width', async () => {
  const fit = await js(`(() => {
    const bar = document.querySelector('[data-testid=topbar]');
    const box = bar.getBoundingClientRect();
    return { overflow: bar.scrollWidth - bar.clientWidth, right: Math.max(...[...bar.children].map((c) => c.getBoundingClientRect().right)), edge: box.right, min: window.__my3d.minWidth };
  })()`);
  assert(fit.overflow <= 0, `overflow ${fit.overflow}`);
  assert(fit.right <= fit.edge + 0.5, `a button reaches ${fit.right} past ${fit.edge}`);
  assert(fit.min > 600 && fit.min <= 1600, `minimum ${fit.min}`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: fit.min, height: 800, deviceScaleFactor: 1, mobile: false });
  await frame();
  const narrow = await js(`(() => { const bar = document.querySelector('[data-testid=topbar]'); return { overflow: bar.scrollWidth - bar.clientWidth, page: document.documentElement.scrollWidth - innerWidth }; })()`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
  await frame();
  assert(narrow.overflow <= 0, `overflow at the minimum: ${narrow.overflow}`);
  assert(narrow.page <= 0, `page scrolls sideways: ${narrow.page}`);
});
await test('Bars: the panel buttons are left of the window buttons, the tools are at the right end of the toolbar, and none is ever cut', async () => {
  const look = () => js(`(() => {
    const r = (id) => { const b = document.querySelector('[data-testid=' + id + ']').getBoundingClientRect(); return [b.left, b.right, b.top, b.height]; };
    const inside = (id, bar) => Boolean(document.querySelector(bar + ' [data-testid=' + id + ']'));
    const tools = ['scene-menu', 'theme-next', 'theme', 'language', 'settings', 'about'];
    const folds = ['fold-left', 'fold-bottom', 'fold-right'];
    return { tools: tools.map(r), folds: folds.map(r), inBar: tools.every((x) => inside(x, '[data-testid=ws-bar]')), inTop: folds.every((x) => inside(x, '[data-testid=topbar]')), end: innerWidth, compact: document.querySelector('.ws-bar').classList.contains('compact'),
      tabs: [...document.querySelectorAll('.ws-tab')].at(-1).getBoundingClientRect().right, plus: r('ws-add')[1] };
  })()`);
  const min = await js('window.__my3d.minWidth');
  for (const width of [1600, min]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    const m = await look();
    assert(m.inBar && m.inTop, 'each in its bar');
    for (const list of [m.tools, m.folds]) {
      eq([new Set(list.map((x) => x[2])).size, new Set(list.map((x) => x[3])).size], [1, 1], 'one line, one height');
      for (let i = 1; i < list.length; i++) assert(list[i][0] >= list[i - 1][1] - 0.5, `${width}: in order, none over another`);
      const gap = m.end - list.at(-1)[1];
      assert(gap >= 0 && gap < 12, `${width}: at the right end: ${gap}`);
    }
    assert(m.plus <= m.tools[0][0] && m.tabs <= m.tools[0][0], `${width}: the tabs stop before the tools`);
    const rows = await js("['outliner', 'properties', 'timeline'].map((x) => { const f = document.querySelector('[data-testid=area-' + x + '] .area-fold').getBoundingClientRect(); const e = document.querySelector('[data-testid=editor-switch-' + x + ']').getBoundingClientRect(); return Math.abs(f.top + f.height / 2 - e.top - e.height / 2) < 4; })");
    eq(rows, [true, true, true], `${width}: the fold buttons stand on the first line of their headers`);
    await cdp.screenshot(path.join(shots, `bars-${width === 1600 ? 'wide' : 'narrow'}.png`));
  }
  assert((await look()).compact, 'at the least width the tabs are icons');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  assert(!(await look()).compact, 'and names again');
});
await test('Panels: the three buttons of the title bar fold and unfold the left, bottom and right panel; the strips keep the button first', async () => {
  await click('ws-layout');
  await frame();
  const state = () => js("['fold-left', 'fold-bottom', 'fold-right'].map((x) => { const b = document.querySelector('[data-testid=' + x + ']'); return b.disabled ? 'none' : b.classList.contains('folded') ? 'folded' : 'open'; })");
  eq(await state(), ['open', 'open', 'open'], 'all open');
  const red = await js("['side-fold-library', 'bottom-collapse-timeline', 'side-collapse-outliner'].map((x) => { const s = document.querySelector('[data-testid=' + x + '] svg'); return [getComputedStyle(s).color, s.dataset.icon]; })");
  // Level with each other and with every icon beside them, and as far from the panel's edge.
  const levels = (ids) => js(`${JSON.stringify(ids)}.map((x) => { const b = document.querySelector('[data-testid=' + x + ']'); const y = (s) => { const q = s.getBoundingClientRect(); return q.y + q.height / 2; }; const own = y(b.querySelector('svg')); return [own, Math.max(...[...b.parentElement.querySelectorAll('svg')].filter((s) => s.getBoundingClientRect().width).map((s) => Math.abs(y(s) - own))), b.parentElement.getBoundingClientRect().right - b.getBoundingClientRect().right]; })`);
  const open = await levels(['side-fold-library', 'side-collapse-outliner', 'side-collapse-properties', 'bottom-collapse-timeline']);
  assert(Math.abs(open[0][0] - open[1][0]) < 0.6 && open.every(([, off, gap]) => off < 0.6 && Math.abs(gap - open[1][2]) < 0.6), `level: ${JSON.stringify(open)}`);
  eq(red, [['rgb(239, 68, 68)', 'panel-left'], ['rgb(239, 68, 68)', 'panel-bottom'], ['rgb(239, 68, 68)', 'panel-right']], 'the pictures of the title bar, in red');
  for (const x of ['left', 'bottom', 'right']) await click(`fold-${x}`);
  await sleep(100);
  eq(await state(), ['folded', 'folded', 'folded'], 'all folded');
  assert(await exists('side-strip') && await exists('bottom-strip') && !(await exists('area-timeline')), 'strips are left');
  const first = await js("['side-panel-library', 'side-strip'].map((x) => { const p = document.querySelector('[data-testid=' + x + ']'); const b = p.querySelector('.side-fold').getBoundingClientRect(); return [Math.round(b.top - p.getBoundingClientRect().top), [...p.querySelectorAll('svg')].every((s) => s.closest('.side-fold') || !s.getBoundingClientRect().width || s.getBoundingClientRect().top >= b.bottom - 1)]; })");
  assert(first.every(([top, over]) => top <= 6 && over), `the button is at the top: ${JSON.stringify(first)}`);
  const strips = await js("['side-panel-library', 'side-strip'].map((x) => [...document.querySelectorAll('[data-testid=' + x + '] svg')].filter((s) => s.getBoundingClientRect().width).map((s) => { const q = s.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }).sort((a, b) => a[1] - b[1]))");
  assert([0, 1].every((i) => Math.abs(strips[0][i][1] - strips[1][i][1]) < 0.6) && strips.every((list) => list.every(([x]) => Math.abs(x - list[0][0]) < 0.6)), `the strips are level: ${JSON.stringify(strips)}`);
  await cdp.screenshot(path.join(shots, 'panels-folded.png'));
  // Back from the strips and from the title bar.
  await click('bottom-expand');
  await sleep(60);
  assert(await exists('area-timeline'), 'the bottom panel is back');
  await click('bottom-collapse-timeline');
  await sleep(60);
  assert(await exists('bottom-strip'), 'its own button folds it');
  for (const x of ['left', 'bottom', 'right']) await click(`fold-${x}`);
  await sleep(100);
  eq(await state(), ['open', 'open', 'open'], 'open again');
  // Every workspace has a panel at the bottom that the button folds and unfolds.
  for (const id of await js('window.__my3d.workspaces.list.map((w) => w.id)')) {
    await click(`ws-${id}`);
    await sleep(80);
    eq((await state())[1], 'open', `${id}: a panel at the bottom`);
    assert((await js("[...document.querySelectorAll('[data-testid^=bottom-collapse-]')].map((b) => b.closest('.area').getBoundingClientRect()).filter((r) => r.height > 60 && r.width > 200).length")) >= 1, `${id}: and it is seen`);
    await click('fold-bottom');
    await sleep(40);
    assert((await state())[1] === 'folded' && await exists('bottom-strip'), `${id}: folded`);
    await click('fold-bottom');
    await sleep(40);
    eq((await state())[1], 'open', `${id}: open again`);
  }
  // Taken away by joining, a strip is left to open it again.
  await click('ws-modeling');
  await js("(() => { const s = window.__my3d.screens; s.tree.a = s.tree.a.a; s.buildScreen(); })()");
  eq([(await state())[1], await exists('bottom-strip')], ['folded', true], 'a strip is left');
  await click('bottom-expand');
  await sleep(60);
  assert(await exists('area-timeline'), 'and opens');
  // Two columns fold together.
  await click('ws-scripting');
  await sleep(80);
  await click('fold-bottom');
  await sleep(80);
  eq(await js("document.querySelectorAll('[data-testid=bottom-strip]').length"), 2, 'both columns');
  await click('fold-bottom');
  await sleep(80);
  await js('window.__my3d.showStart({ still: true })');
  eq(await state(), ['none', 'none', 'none'], 'nothing to fold on the start screen');
  await js('window.__my3d.hideStart()');
  await click('ws-layout');
  await sleep(80);
});
await test('language button switches the interface to Korean and back', async () => {
  await click('language');
  assert((await js("document.querySelector('[data-testid=menu-file]').textContent")) !== 'File', 'still English');
  await click('language');
  eq(await js("document.querySelector('[data-testid=menu-file]').textContent"), 'File', 'back to English');
});
await test('themes: the list picks one, the palette button steps, colours really change', async () => {
  const bg = () => js("getComputedStyle(document.querySelector('.app')).getPropertyValue('--panel')");
  const first = await bg();
  await click('theme-next');
  assert(await bg() !== first, 'palette button');
  await click('theme');
  await click('theme-paper');
  eq(await js("document.querySelector('.app').dataset.theme"), 'paper', 'theme');
  eq(await js("document.querySelector('.app').dataset.themeMode"), 'light', 'mode');
  await click('theme');
  await click('theme-studio');
});
await test('preferences and about open and close; preferences change the undo limit', async () => {
  await click('settings');
  assert(await exists('dialog-settings'), 'preferences');
  await press('Escape');
  assert(!(await exists('dialog-settings')), 'closed');
  await click('about');
  await waitFor(() => exists('about-body'), 3000);
  await press('Escape');
});
await test('feature coverage shows the real percentage, every feature with its status, and what is only partly done', async () => {
  await menu('menu-help', 'menu-coverage');
  await waitFor(() => exists('coverage-table'), 3000);
  const text = await js("document.querySelector('[data-testid=coverage-percent]').textContent");
  const want = await js("import('/src/core/features.js').then((m) => [m.coverage().percent, m.FEATURES.length, m.FEATURES.filter((f) => f.status !== 'done').length])");
  eq(Number(text.replace('%', '')), want[0], 'the percentage of the checklist');
  eq(await js("document.querySelectorAll('[data-testid=coverage-table] tr[data-feature]').length"), want[1], 'every feature has a row');
  // Whatever is not done stays on show with what it is missing.
  eq(await js("document.querySelectorAll('.status-partial, .status-planned').length"), want[2], 'the partly done are listed');
  eq(await js("document.querySelectorAll('[data-testid=coverage-table] .note.missing').length"), want[2], 'with what is missing');
  assert(await js("document.querySelectorAll('[data-testid=coverage-table] .note').length") > 0, 'notes say what each covers');
  await cdp.screenshot(path.join(shots, 'coverage.png'));
});
await test('operator search (F3) finds and runs an operator', async () => {
  await hoverView();
  await press('F3');
  await waitFor(() => exists('search-input'), 3000);
  await cdp.send('Input.insertText', { text: 'torus' });
  await frame();
  await click('search-mesh.primitive_torus_add');
  eq(await doc('active.name'), 'Torus', 'added');
});

// ───────────────────────── areas

await test('areas: split, join, and the divider drags', async () => {
  const count = () => js("document.querySelectorAll('.area').length");
  const n = await count();
  const header = await rect(`${tid('area-outliner')} .area-header`);
  await cdp.click(header.x + 12, header.cy, 'right');
  await frame();
  await click('area-split-v');
  eq(await count(), n + 1, 'split');
  const again = await rect(`${tid('area-outliner')} .area-header`);
  await cdp.click(again.x + 12, again.cy, 'right');
  await frame();
  await click('area-join');
  eq(await count(), n, 'join');
  const before = (await viewRect()).w;
  const d = await js("(() => { const r = [...document.querySelectorAll('[data-testid=divider]')].map((x) => x.getBoundingClientRect()).find((x) => x.height > 500); return { x: r.x + 1, y: r.y + 200 }; })()");
  await cdp.drag([d.x, d.y], [d.x - 200, d.y]);
  await frame();
  assert((await viewRect()).w < before - 150, 'the divider did not move');
});
await test('every editor type can be switched in; each draws without error', async () => {
  for (const [type, marker] of [['image', 'image-editor'], ['uv', 'uv-editor'], ['nodes', 'node-editor'], ['timeline', 'editor-timeline'], ['dopesheet', 'editor-dopesheet'], ['graph', 'editor-graph'], ['nla', 'editor-nla'], ['text', 'text-editor'], ['console', 'console'], ['info', 'info-log'], ['outliner', 'outliner'], ['properties', 'properties'], ['spreadsheet', 'spreadsheet'], ['files', 'file-browser'], ['view3d', 'view3d']]) {
    const id = await js("document.querySelector('[data-testid=area-timeline] .editor-switch, .area:last-of-type .editor-switch')?.dataset.testid");
    const sw = await js("(() => { const all = [...document.querySelectorAll('.editor-switch')]; const el = all[1]; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
    void id;
    await cdp.click(sw.x, sw.y);
    await frame();
    await click(`set-editor-${type}`);
    await frame();
    assert(await exists(marker), `${type}: ${marker} is missing`);
  }
});
await test('Ctrl+Space maximizes the area under the mouse and restores it', async () => {
  const n = await js("document.querySelectorAll('.area').length");
  await hoverView();
  await press(' ', { ctrl: true, code: 'Space' });
  eq(await js("document.querySelectorAll('.area').length"), 1, 'maximized');
  await hoverView();
  await press(' ', { ctrl: true, code: 'Space' });
  eq(await js("document.querySelectorAll('.area').length"), n, 'restored');
});

// ───────────────────────── objects

await test('Add menu: mesh, light, camera and others through real clicks', async () => {
  await menu('menu-add');
  const row = await js(`(() => { const r = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('Mesh')).getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`);
  await moveTo(row.x, row.y);
  const item = await waitFor(() => rect('.menu [data-op="mesh.primitive_uv_sphere_add"]'), 3000);
  await moveTo(item.cx, item.cy);
  await cdp.click(item.cx, item.cy);
  await frame();
  eq(await doc('active.name'), 'UV Sphere', 'sphere');
  eq(await doc('doc.objects.length'), 4, 'count');
  for (const id of ['object.camera_add', 'object.metaball_add', 'object.armature_add', 'object.lattice_add', 'object.gpencil_add']) assert(await op(id), id);
  eq(await doc('doc.objects.length'), 9, 'count after more');
});
await test('click selects an object, Shift adds, empty space deselects, box selects', async () => {
  const r = await viewRect();
  const p = await screenPos([0, 0, 0]);
  await cdp.click(r.x + 300, r.y + r.h - 40);
  await frame();
  eq(await doc('doc.selected.length'), 0, 'deselected by clicking empty space');
  await cdp.click(p.x, p.y);
  await frame();
  eq(await doc('active.name'), 'Cube', 'clicked');
  eq(await doc('doc.selected.length'), 1, 'one');
  const light = await doc('doc.objects[1].location');
  const q = await screenPos(light);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: q.x, y: q.y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: q.x, y: q.y, button: 'left', clickCount: 1, modifiers: 8 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: q.x, y: q.y, button: 'left', clickCount: 1, modifiers: 8 });
  await frame();
  eq(await doc('doc.selected.length'), 2, 'shift added the light');
  await press('Escape');
  await cdp.click(r.x + 300, r.y + r.h - 40);
  await frame();
  await press('b');
  await cdp.drag([p.x - 60, p.y - 60], [p.x + 60, p.y + 60]);
  await frame();
  assert((await doc('doc.selected.map((id) => doc.objects.find((o) => o.id === id).name)')).includes('Cube'), 'box selected the cube');
});
await test('G moves with the mouse, X limits to an axis, Enter confirms, undo restores', async () => {
  const r = await hoverView();
  await press('g');
  await moveTo(r.cx + 120, r.cy + 40);
  await press('x');
  await moveTo(r.cx + 200, r.cy + 40);
  await press('Enter');
  const loc = await doc('doc.objects[0].location');
  assert(loc[0] !== 0, 'moved along X');
  eq([loc[1], loc[2]], [0, 0], 'only along X');
  await press('z', { ctrl: true });
  eq(await doc('doc.objects[0].location'), [0, 0, 0], 'undo');
  await press('z', { ctrl: true, shift: true });
  assert((await doc('doc.objects[0].location'))[0] !== 0, 'redo');
});
await test('G with a typed value moves exactly that far; Esc cancels', async () => {
  await hoverView();
  await press('g');
  await press('z');
  await press('2');
  await press('.');
  await press('5');
  await press('Enter');
  eq(await doc('doc.objects[0].location'), [0, 0, 2.5], 'typed');
  const r = await viewRect();
  await press('g');
  await moveTo(r.cx + 90, r.cy);
  await press('Escape');
  eq(await doc('doc.objects[0].location'), [0, 0, 2.5], 'cancelled');
});
await test('right mouse cancels a move; R and S work with typed values', async () => {
  const r = await hoverView();
  await press('g');
  await moveTo(r.cx + 60, r.cy);
  await cdp.click(r.cx + 60, r.cy, 'right');
  await frame();
  eq(await doc('doc.objects[0].location'), [0, 0, 0], 'right click');
  await press('Escape');
  await hoverView();
  await press('r');
  await press('z');
  await press('9');
  await press('0');
  await press('Enter');
  const z = await doc('doc.objects[0].rotation[2]');
  assert(Math.abs(Math.abs(z) - 90) < 1e-6, `rotation ${z}`);
  await press('s');
  await press('2');
  await press('Enter');
  eq(await doc('doc.objects[0].scale'), [2, 2, 2], 'scale');
});
await test('R, Z, 360 keeps the full turn, so a keyed spin really spins (the tutorial does this)', async () => {
  await hoverView();
  await press('i');
  await js('window.__my3d.setFrame(121)');
  await hoverView();
  await press('r');
  await press('z');
  for (const key of '360') await press(key);
  await press('Enter');
  eq(Math.round(Math.abs(await doc('doc.objects[0].rotation[2]'))), 360, 'the angle');
  await press('i');
  await js('window.__my3d.setFrame(61)');
  await frame();
  assert(Math.abs(await doc('doc.objects[0].rotation[2]')) > 90, 'halfway through the spin it has turned');
});
await test('the Move gizmo drags the object along an axis', async () => {
  await click('tool-move');
  await frame();
  await sleep(100);
  const origin = await screenPos([0, 0, 0]);
  const axisEnd = await js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; const c = v.camera(); const eye = c.position.clone(); const k = eye.length() * 0.06; const q = v.project([k, 0, 0]); const r = document.querySelector('[data-testid=view3d]').getBoundingClientRect(); return { x: q.x + r.left, y: q.y + r.top }; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: axisEnd.x, y: axisEnd.y });
  await frame();
  await cdp.drag([axisEnd.x, axisEnd.y], [axisEnd.x + 90, axisEnd.y + 20], 6);
  await frame();
  const loc = await doc('doc.objects[0].location');
  assert(Math.abs(loc[0]) > 0.05, `gizmo did not move it: ${JSON.stringify(loc)} from ${JSON.stringify(origin)}`);
  eq([Math.abs(loc[1]) < 1e-6, Math.abs(loc[2]) < 1e-6], [true, true], `axis only: ${JSON.stringify(loc)}`);
  await click('tool-select');
});
await test('object keys: duplicate, delete, hide, show, parent', async () => {
  const r = await hoverView();
  await press('d', { shift: true });
  await moveTo(r.cx + 50, r.cy);
  await press('Enter');
  eq(await doc('active.name'), 'Cube.001', 'duplicate then move');
  await press('h');
  eq(await doc('active.hide'), true, 'hide');
  await press('h', { alt: true });
  eq(await doc('active.hide'), false, 'show');
  await press('x');
  eq(await doc('doc.objects.length'), 3, 'delete');
});
await test('Outliner: click selects, double click renames, the eye hides, filter narrows', async () => {
  await click('outliner-Light');
  eq(await doc('active.name'), 'Light', 'select');
  const row = await rect(tid('outliner-Light'));
  await cdp.click(row.x + 70, row.cy, 'left', 1);
  await cdp.click(row.x + 70, row.cy, 'left', 2);
  await frame();
  await waitFor(() => exists('rename-input'), 2000);
  await js("document.querySelector('[data-testid=rename-input]').select()");
  await cdp.send('Input.insertText', { text: 'Sun Lamp' });
  await press('Enter');
  eq(await doc('active.name'), 'Sun Lamp', 'renamed');
  await click('outliner-filter');
  await cdp.send('Input.insertText', { text: 'cam' });
  await frame();
  eq(await js("document.querySelectorAll('[data-testid^=outliner-]:not([data-testid=outliner-filter]):not([data-testid=outliner])').length"), 1, 'filtered');
});
await test('view: numpad, frame all, shading modes, camera view, statistics', async () => {
  await hoverView();
  await press('7', { code: 'Numpad7' });
  const v = () => js("window.__my3d.editorsOf('view3d')[0].api.state");
  assert((await v()).pitch > 80, 'top view');
  await press('1', { code: 'Numpad1' });
  eq((await v()).pitch, 0, 'front');
  await press('Home', {});
  for (const shading of ['WIRE', 'SOLID', 'MATERIAL', 'RENDERED']) {
    await click(`shading-${shading}`);
    await sleep(80);
    await frame();
    eq((await v()).shading, shading, shading);
    assert((await canvasStats()).distinct >= 2, `${shading} is blank`);
    await cdp.screenshot(path.join(shots, `shading-${shading}.png`));
  }
  await click('shading-SOLID');
  await click('xray');
  eq((await v()).xray, true, 'x-ray');
  await click('nav-camera');
  eq((await v()).camView, true, 'camera view');
  await click('nav-camera');
  await hoverView();
  await press('n');
  eq((await v()).sidebar, true, 'sidebar on');
  await press('n');
  eq((await v()).sidebar, false, 'sidebar off');
});
await test('the nav gizmo aligns the view when an axis is clicked', async () => {
  const dot = await js("(() => { const r = document.querySelector('[data-testid=nav-gizmo] circle[data-axis=Z]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await cdp.click(dot.x, dot.y);
  await frame();
  assert((await js("window.__my3d.editorsOf('view3d')[0].api.state.pitch")) > 80, 'top');
});
await test('orbit, pan and zoom with the middle mouse and wheel', async () => {
  const r = await viewRect();
  const v = () => js("(() => { const s = window.__my3d.editorsOf('view3d')[0].api.state; return { yaw: s.yaw, pitch: s.pitch, dist: s.dist, target: s.target }; })()");
  const before = await v();
  const mid = async (from, to, modifiers = 0) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button: 'middle', clickCount: 1, modifiers });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to[0], y: to[1], button: 'middle', buttons: 4, modifiers });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button: 'middle', clickCount: 1, modifiers });
    await frame();
  };
  await mid([r.cx, r.cy], [r.cx + 80, r.cy + 30]);
  const orbit = await v();
  assert(orbit.yaw !== before.yaw && orbit.pitch !== before.pitch, 'orbit');
  await mid([r.cx, r.cy], [r.cx + 50, r.cy], 8);
  assert(JSON.stringify((await v()).target) !== JSON.stringify(orbit.target), 'pan');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.cx, y: r.cy, deltaX: 0, deltaY: 120 });
  await frame();
  assert((await v()).dist > orbit.dist, 'zoom');
});
await test('the view turns by dragging the nav gizmo and with Alt + left drag', async () => {
  const v = () => js("(() => { const s = window.__my3d.editorsOf('view3d')[0].api.state; return { yaw: s.yaw, pitch: s.pitch }; })()");
  await frame();
  const box = await rect(tid('nav-gizmo'));
  const before = await v();
  // Start between the axis dots' centre and the edge; a drag from anywhere on the gizmo turns the view.
  await cdp.drag([box.cx, box.cy], [box.cx - 60, box.cy + 24], 6);
  await frame();
  const dragged = await v();
  assert(Math.abs(dragged.yaw - before.yaw - 30) < 1, `yaw ${before.yaw} -> ${dragged.yaw}`);
  assert(Math.abs(dragged.pitch - before.pitch - 12) < 1, `pitch ${before.pitch} -> ${dragged.pitch}`);
  // The drag must not count as a click on an axis.
  await sleep(50);
  await frame();
  eq(await v(), dragged, 'still where the drag left it');
  const r = await viewRect();
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.cx, y: r.cy });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.cx, y: r.cy, button: 'left', clickCount: 1, modifiers: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.cx + 50, y: r.cy, button: 'left', buttons: 1, modifiers: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.cx + 50, y: r.cy, button: 'left', clickCount: 1, modifiers: 1 });
  await frame();
  assert((await v()).yaw !== dragged.yaw, 'Alt + left drag turns the view');
});
await test('the Rotate gizmo turns the selected object by dragging its ring', async () => {
  await js(`(() => { const a = window.__my3d; a.op('object.select_set', { id: a.doc.objects.find((o) => o.type === 'MESH').id }); a.doc.objects.find((o) => o.type === 'MESH').rotation = [0, 0, 0]; a.touch(); })()`);
  await hoverView();
  await press('Home', {});
  await click('tool-rotate');
  await frame();
  await sleep(100);
  const name = await doc('active.name');
  const before = await doc('active.rotation');
  const pivot = await doc('active.location');
  // The Z ring lies in the XY plane around the object: find a point on it where the mouse really grabs it.
  const hit = await js(`(() => {
    const v = window.__my3d.editorsOf('view3d')[0].api;
    const c = v.camera();
    const p = ${JSON.stringify(pivot)};
    const eye = c.getWorldPosition(c.position.clone());
    const radius = Math.hypot(eye.x - p[0], eye.y - p[1], eye.z - p[2]) * 0.8 * 0.1428;
    const q = v.project([p[0] + radius * 0.7071, p[1] - radius * 0.7071, p[2]]);
    const r = document.querySelector('[data-testid=view3d]').getBoundingClientRect();
    return { x: q.x + r.left, y: q.y + r.top };
  })()`);
  let turned = false;
  for (const [dx, dy] of [[0, 0], [0, 4], [0, -4], [4, 0], [-4, 0], [0, 8], [0, -8], [8, 0], [-8, 0]]) {
    const [x, y] = [hit.x + dx, hit.y + dy];
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await frame();
    await cdp.drag([x, y], [x + 70, y + 30], 8);
    await frame();
    const now = await doc('active.rotation');
    if (now.some((a, k) => Math.abs(a - before[k]) > 1)) { turned = true; break; }
  }
  assert(turned, `the ring did not turn ${name}: ${JSON.stringify(await doc('active.rotation'))}`);
  await cdp.screenshot(path.join(shots, 'rotate-gizmo.png'));
  await press('z', { ctrl: true });
  await frame();
  eq(await doc('active.rotation'), before, 'undo brings the rotation back');
  await click('tool-select');
});
await test('right click opens the context menu; Shift+A opens Add', async () => {
  const r = await viewRect();
  await cdp.click(r.cx, r.cy, 'right');
  await frame();
  assert(await js("document.querySelectorAll('.menu .menu-item').length") > 5, 'context menu');
  await press('Escape');
  await hoverView();
  await press('a', { shift: true });
  assert(await js("[...document.querySelectorAll('.menu .menu-item')].some((x) => x.textContent.includes('Mesh'))"), 'add menu');
  await press('Escape');
});
await test('3D cursor: Shift+right click places it; a new object appears there', async () => {
  const r = await viewRect();
  const x = r.cx + 100;
  const y = r.cy + 150;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', clickCount: 1, modifiers: 8 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1, modifiers: 8 });
  await frame();
  const cursor = await doc('doc.cursor');
  assert(cursor.some((c) => c !== 0), 'cursor moved');
  await op('mesh.primitive_cube_add');
  eq(await doc('active.location'), cursor, 'at the cursor');
});

// ───────────────────────── edit mode

const faceTop = (mesh = 'active.data') => `${mesh}.faces.findIndex((f) => f.every((i) => ${mesh}.verts[i][2] > 0.99))`;
await test('Tab enters edit mode; 1/2/3 pick the selection mode; A selects all', async () => {
  await hoverView();
  await press('Tab');
  eq(await doc('doc.mode'), 'EDIT', 'edit');
  await press('3');
  eq(await doc('active.data.selMode'), 'face', 'face mode');
  await press('2');
  eq(await doc('active.data.selMode'), 'edge', 'edge mode');
  await press('1');
  eq(await doc('active.data.selMode'), 'vert', 'vertex mode');
  await press('a');
  eq((await doc('active.data.selV')).length, 8, 'all');
  await press('a', { alt: true });
  eq((await doc('active.data.selV')).length, 0, 'none');
  await press('Tab');
  eq(await doc('doc.mode'), 'OBJECT', 'object');
});
await test('clicking a vertex selects the visible one under the mouse', async () => {
  await hoverView();
  await press('Tab');
  await press('a', { alt: true });
  const verts = await doc('active.data.verts');
  // The corner nearest the viewer is certainly not hidden.
  const eye = await js("window.__my3d.editorsOf('view3d')[0].api.camera().position.toArray()");
  let index = 0;
  let best = Infinity;
  verts.forEach((v, i) => { const d = Math.hypot(v[0] - eye[0], v[1] - eye[1], v[2] - eye[2]); if (d < best) { best = d; index = i; } });
  const p = await screenPos(verts[index]);
  await cdp.click(p.x, p.y);
  await frame();
  eq(await doc('active.data.selV'), [index], 'selected');
});
await test('face mode: click a face, E extrudes along its normal with the mouse, Esc undoes it', async () => {
  await hoverView();
  await press('Tab');
  await press('3');
  await press('a', { alt: true });
  await js(`(() => { const doc = window.__my3d.doc; const a = doc.objects.find((o) => o.id === doc.activeId); const f = a.data.faces.findIndex((x) => x.every((i) => a.data.verts[i][2] > 0.99)); window.__topFace = a.data.verts[a.data.faces[f][0]]; })()`);
  const top = await screenPos([0, 0, 1]);
  await cdp.click(top.x, top.y);
  await frame();
  eq((await doc('active.data.selF')).length, 1, 'one face');
  eq(await doc(`active.data.selF[0] === ${faceTop()}`), true, 'the top face');
  await moveTo(top.x, top.y);
  await press('e');
  assert(await js("Boolean(window.__my3d.editorsOf('view3d')[0].api.modal())"), 'extrude is modal');
  await moveTo(top.x, top.y - 90);
  await press('Enter');
  eq(await doc('active.data.faces.length'), 10, 'side walls');
  assert(await doc('Math.max(...active.data.verts.map((v) => v[2]))') > 1.2, 'moved up');
  eq(await doc('active.data.verts.filter((v) => v[0] !== v[0]).length'), 0, 'no NaN');
  await press('e');
  await moveTo(top.x, top.y - 20);
  await press('Escape');
  eq(await doc('active.data.faces.length'), 10, 'cancelled extrude left no geometry');
});
await test('Inset, Bevel, Loop Cut, Bisect from keys and tools change the topology', async () => {
  await op('object.editmode_toggle');
  await hoverView();
  await press('3');
  await press('a');
  await press('i');
  eq(await doc('active.data.faces.length'), 30, 'inset 6 + 24');
  await press('z', { ctrl: true });
  eq(await doc('active.data.faces.length'), 6, 'undo');
  await press('1');
  await press('a');
  await press('b', { ctrl: true });
  eq(await doc('active.data.faces.length'), 26, 'bevel');
  await press('z', { ctrl: true });
  await press('r', { ctrl: true });
  eq(await doc('active.data.faces.length'), 10, 'loop cut');
  await press('z', { ctrl: true });
  await click('tool-bisect');
  eq(await doc('active.data.faces.length'), 10, 'bisect');
});
await test('Adjust Last Operation changes the result in place', async () => {
  await op('object.editmode_toggle');
  await hoverView();
  await press('3');
  await js(`(() => { const doc = window.__my3d.doc; const a = doc.objects.find((o) => o.id === doc.activeId); a.data.selF = [a.data.faces.findIndex((x) => x.every((i) => a.data.verts[i][2] > 0.99))]; a.data.selV = [...a.data.faces[a.data.selF[0]]]; window.__my3d.commitSelection(); })()`);
  await op('mesh.extrude_region', { offset: 1 });
  await frame();
  await js("document.querySelector('[data-testid=adjust-panel] .panel-head').click()");
  await frame();
  assert(await exists('op-offset'), 'the field is there');
  const r = await rect(tid('op-offset'));
  await cdp.click(r.cx, r.cy);
  await frame();
  await js("document.querySelector('[data-testid=op-offset]').select()");
  await cdp.send('Input.insertText', { text: '3' });
  await press('Enter');
  await frame();
  eq(await doc('Math.max(...active.data.verts.map((v) => v[2]))'), 4, 'extruded 3 above the top');
  eq(await doc('active.data.faces.length'), 10, 'still one extrusion');
});
await test('Mesh menu: subdivide, smooth, merge, flip, separate through rows', async () => {
  await op('object.editmode_toggle');
  await op('mesh.select_all', { action: 'SELECT' });
  await frame();
  await click('menu-object');
  const edge = await js(`(() => { const r = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.startsWith('Edge')).getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`);
  await moveTo(edge.x, edge.y);
  const row = await waitFor(() => rect('.menu [data-op="mesh.subdivide"]'), 3000);
  await moveTo(row.cx, row.cy);
  await cdp.click(row.cx, row.cy);
  await frame();
  eq(await doc('active.data.faces.length'), 24, 'subdivide');
  for (const id of ['mesh.vertices_smooth', 'mesh.flip_normals', 'mesh.normals_make_consistent', 'mesh.select_linked', 'mesh.select_less', 'mesh.select_more']) assert(await op(id), id);
  await op('mesh.select_all', { action: 'DESELECT' });
  await js(`(() => { const doc = window.__my3d.doc; const a = doc.objects.find((o) => o.id === doc.activeId); a.data.selMode = 'face'; a.data.selF = [0]; a.data.selV = [...a.data.faces[0]]; })()`);
  await op('mesh.separate');
  eq(await doc('doc.objects.length'), 4, 'separate');
});

// ───────────────────────── properties and modifiers

await test('every Properties tab opens for a mesh', async () => {
  for (const tab of ['render', 'output', 'viewlayer', 'scene', 'world', 'object', 'modifiers', 'particles', 'physics', 'constraints', 'data', 'material']) {
    await click(`tab-${tab}`);
    assert((await js("document.querySelector('[data-testid=props-content]').children.length")) > 0, `${tab} is empty`);
  }
});
await test('Data tab fits every object type', async () => {
  for (const id of ['object.light_add', 'object.camera_add', 'object.empty_add', 'object.curve_add', 'object.text_add', 'object.metaball_add', 'object.armature_add', 'object.lattice_add', 'object.gpencil_add']) {
    await op(id);
    await frame();
    await click('tab-data');
    assert((await js("document.querySelector('[data-testid=props-content]').children.length")) > 1, `${id} data tab`);
  }
});
await test('typing into Location moves the object; dragging the field scrubs it; undo works', async () => {
  await click('tab-object');
  const r = await rect(tid('prop-location-0'));
  await cdp.click(r.cx, r.cy);
  await frame();
  await js("document.querySelector('[data-testid=prop-location-0]').select()");
  await cdp.send('Input.insertText', { text: '3.5' });
  await press('Enter');
  eq(await doc('active.location[0]'), 3.5, 'typed');
  const r2 = await rect(tid('prop-location-1'));
  await cdp.drag([r2.cx, r2.cy], [r2.cx + 20, r2.cy], 4);
  await frame();
  assert(Math.abs(await doc('active.location[1]') - 2) < 1e-6, 'scrubbed 20 steps of 0.1');
  await hoverView();
  await press('z', { ctrl: true });
  eq(await doc('active.location[1]'), 0, 'undo the scrub');
});
await test('Add Modifier menu adds a Subdivision Surface; the view and counts follow; apply and remove', async () => {
  await click('tab-modifiers');
  await click('add-modifier');
  const gen = await js(`(() => { const r = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.includes('Generate')).getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; })()`);
  await moveTo(gen.x, gen.y);
  await click('add-mod-SUBSURF');
  eq(await doc('active.modifiers[0].type'), 'SUBSURF', 'added');
  await frame();
  assert((await js("document.querySelector('[data-testid=status-stats]').textContent")).includes('Faces 96'), 'statistics show the evaluated faces');
  await click('mod-show-0');
  eq(await doc('active.modifiers[0].show'), false, 'hidden');
  await click('mod-show-0');
  await click('mod-apply-0');
  eq(await doc('active.data.faces.length'), 96, 'applied');
  eq(await doc('active.modifiers.length'), 0, 'gone from the stack');
});
await test('all modifier types run in the viewport without an error', async () => {
  const types = await js("import('/src/core/modifiers.js').then((m) => Object.keys(m.MODIFIERS))");
  assert(types.length >= 20, `${types.length} types`);
  for (const type of types) {
    await op('object.modifier_add', { type });
    await frame();
    await op('object.modifier_remove', { index: 0 });
    await frame();
  }
});
await test('the Boolean modifier cuts with another object picked in the panel', async () => {
  await op('mesh.primitive_cube_add', { location: [1, 0, 0], size: 2 });
  const cutter = await doc('active.id');
  await op('object.select_set', { id: await doc('doc.objects[0].id') });
  await op('object.modifier_add', { type: 'BOOLEAN' });
  await frame();
  await click('tab-modifiers');
  await js(`(() => { const s = document.querySelector('[data-testid=prop-object]'); s.value = ${JSON.stringify(cutter)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await frame();
  eq(await doc('active.modifiers[0].object'), cutter, 'picked');
  const volume = await js(`import('/src/core/mesh.js').then(async (m) => { const d = await import('/src/core/doc.js'); const doc = window.__my3d.doc; return m.signedVolume(d.evaluatedMesh(doc, doc.objects[0])); })`);
  assert(Math.abs(volume - 4) < 1e-3, `volume ${volume}`);
});
await test('constraint from the panel: Copy Location follows its target', async () => {
  await click('tab-constraints');
  await click('add-constraint');
  const group = await waitFor(() => rect(tid('con-group-transform')), 3000);
  await moveTo(group.cx, group.cy);
  await click('con-add-COPY_LOCATION');
  await frame();
  const light = await doc('doc.objects[1].id');
  await js(`(() => { const s = document.querySelector('[data-testid=prop-target]'); s.value = ${JSON.stringify(light)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await frame();
  const pos = await js("import('/src/core/doc.js').then((d) => d.worldPosition(window.__my3d.doc, window.__my3d.doc.objects[0]))");
  eq(pos.map((x) => Math.round(x * 100) / 100), [4.08, 1, 5.9], 'copied');
});
await test('material panel: new material, edit, assign; the Material shading uses it', async () => {
  await click('tab-material');
  await click('material-new');
  eq(await doc('doc.materials.length'), 2, 'new');
  const r = await rect(tid('prop-roughness'));
  await cdp.click(r.cx, r.cy);
  await frame();
  await js("document.querySelector('[data-testid=prop-roughness]').select()");
  await cdp.send('Input.insertText', { text: '0.25' });
  await press('Enter');
  eq(await doc('doc.materials[1].roughness'), 0.25, 'roughness');
  await click('shading-MATERIAL');
  await frame();
  eq(await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; const doc = window.__my3d.doc; const m = v.sync.items.get(doc.objects[0].id).mesh.material; return m.roughness; })()"), 0.25, 'view uses it');
});
await test('a video writer makes a real file with what this browser has: frames in, sizes that add up', async () => {
  const info = await js(`(async () => {
    const { createVideoWriter } = await import('/src/ui/video.js');
    const { inspectMP4 } = await import('/src/core/videofile.js');
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48;
    const c = canvas.getContext('2d');
    const writer = await createVideoWriter({ width: 64, height: 48, fps: 24, format: 'MP4' });
    for (let i = 0; i < 12; i++) { c.fillStyle = 'rgb(' + i * 20 + ',80,160)'; c.fillRect(0, 0, 64, 48); await writer.add(canvas); }
    const video = await writer.finish();
    const bytes = new Uint8Array(await video.blob.arrayBuffer());
    if (video.extension !== 'mp4') return { extension: video.extension, frames: video.frames, size: bytes.length, head: String.fromCharCode(...bytes.subarray(0, 4)) };
    const box = inspectMP4(bytes);
    return { extension: video.extension, frames: video.frames, size: bytes.length, count: box.count, width: box.width, sum: box.sizes.reduce((a, b) => a + b, 0), codec: box.codec, seconds: box.duration / box.timescale, codecString: video.codec };
  })()`);
  eq(info.frames, 12, 'twelve frames');
  if (info.extension === 'mp4') {
    eq(info.count, 12, 'twelve samples');
    eq(info.width, 64, 'width');
    assert(Math.abs(info.seconds - 0.5) < 1e-6, 'half a second');
    assert(info.sum > 0 && info.sum < info.size, 'the samples are in the file');
  } else {
    eq(info.head, 'RIFF', 'AVI when there is no encoder');
  }
  const avi = await js(`(async () => {
    const { createVideoWriter } = await import('/src/ui/video.js');
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32;
    canvas.getContext('2d').fillRect(0, 0, 32, 32);
    const writer = await createVideoWriter({ width: 32, height: 32, fps: 24, format: 'AVI' });
    await writer.add(canvas); await writer.add(canvas);
    const v = await writer.finish();
    return { extension: v.extension, frames: v.frames, head: String.fromCharCode(...new Uint8Array(await v.blob.arrayBuffer()).subarray(0, 4)) };
  })()`);
  eq(avi.extension, 'avi', 'AVI');
  eq(avi.frames, 2, 'two pictures');
  eq(avi.head, 'RIFF', 'a RIFF file');
});
await test('physics tab: shapes, joints between two bodies, and baking them to keys', async () => {
  await js(`(() => {
    const a = window.__my3d;
    window.__jointBefore = a.doc.objects.map((o) => o.id);
    a.doc.mode = 'OBJECT';
    a.op('mesh.primitive_cube_add');
    const one = a.doc.objects.find((o) => o.id === a.doc.activeId);
    one.location = [3, 0, 5];
    a.op('mesh.primitive_cube_add');
    const two = a.doc.objects.find((o) => o.id === a.doc.activeId);
    two.location = [5, 0, 5];
    a.doc.selected = [one.id, two.id];
    a.invalidate();
  })()`);
  await frame();
  await click('tab-physics');
  await frame();
  await click('rigid-connect');
  await frame();
  await js(`[...document.querySelectorAll('.menu-popup button, .menu button, .menu-item')].find((b) => /Hinge|HINGE|힌지/i.test(b.textContent)).click()`);
  await frame();
  const joint = await js(`(() => { const o = window.__my3d.doc.objects.find((x) => x.rigidConstraint); return o && { type: o.type, kind: o.rigidConstraint.type, one: o.rigidConstraint.object1, two: o.rigidConstraint.object2, at: o.location }; })()`);
  assert(joint, 'a constraint exists');
  eq(joint.type, 'EMPTY', 'held by an empty');
  eq(joint.kind, 'HINGE', 'hinge');
  assert(joint.one && joint.two && joint.one !== joint.two, 'between two bodies');
  eq(joint.at, [4, 0, 5], 'in the middle');
  await js(`(() => { const a = window.__my3d; const o = a.doc.objects.find((x) => x.rigidConstraint); a.doc.activeId = o.id; a.doc.selected = [o.id]; a.invalidate(); })()`);
  await frame();
  assert(await js("!!document.querySelector('[data-testid=rigid-constraint-remove]')"), 'an empty with a constraint shows its physics tab');
  await js("window.__my3d.doc.frameEnd = 12; window.__my3d.op('ptcache.bake_all');");
  await waitFor(() => js("(() => { const d = window.__my3d.doc; const o = d.objects.find((x) => x.rigidBody?.type === 'ACTIVE'); return Boolean(o?.cache?.transform?.[12]); })()"), 20000, 100);
  await js("window.__my3d.op('rigidbody.bake_to_keyframes');");
  await frame();
  const keyed = await js("(() => { const o = window.__my3d.doc.objects.find((x) => x.anim?.fcurves?.['location.2']); return o ? { keys: o.anim.fcurves['location.2'].length, body: o.rigidBody } : null; })()");
  assert(keyed && keyed.keys >= 12, 'keys for each frame');
  eq(keyed.body, null, 'the body is keys now');
  await js(`(() => {
    const a = window.__my3d;
    a.doc.selected = a.doc.objects.filter((o) => !window.__jointBefore.includes(o.id)).map((o) => o.id);
    a.doc.activeId = a.doc.selected[0];
    a.op('object.delete');
    a.doc.selected = [];
    a.doc.frame = 1;
  })()`);
  await frame();
});
await test('physics tab: rigid bodies baked from the button fall in the timeline', async () => {
  await click('tab-physics');
  await click('phys-rigid');
  eq(await doc('active.rigidBody.type'), 'ACTIVE', 'rigid body');
  await js("window.__my3d.doc.frameEnd = 20");
  await click('bake-all');
  await frame();
  await js('window.__my3d.setFrame(20)');
  await frame();
  assert(await doc('active.location[2]') < -0.5, 'fell');
});

// ───────────────────────── seams, rip, proportional, texture paint, new modifiers

const pixelsOf = (id) => `window.__my3d.imageCache()[${id}]`;
await test('Mesh menu: mark seams, then U unwraps along them and the UV editor shows the islands', async () => {
  await op('object.mode_set', { mode: 'EDIT' });
  await js("(() => { const m = window.__my3d.doc.objects[0].data; m.selV = m.verts.map((_, i) => i); window.__my3d.touch(); })()");
  await frame();
  await click('menu-object');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.startsWith('Edge')).click()");
  await frame();
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.startsWith('Mark Seam')).click()");
  await frame();
  eq(await doc('Object.keys(active.data.marks.seam).length'), 12, 'all the edges of the cube');
  await hoverView();
  await press('u');
  await frame();
  const islands = await js("import('/src/core/unwrap.js').then((u) => u.findIslands(window.__my3d.doc.objects[0].data).length)");
  eq(islands, 6, 'one island per face');
  const distortion = await js("import('/src/core/unwrap.js').then((u) => u.angleDistortion(window.__my3d.doc.objects[0].data))");
  assert(distortion < 0.01, `distortion ${distortion}`);
  await cdp.screenshot(path.join(shots, 'seams.png'));
});
await test('V rips: the torn vertex can be dragged off, and undo sews it back', async () => {
  await op('mesh.primitive_grid_add', { x: 4, y: 4, size: 4 });
  await op('object.mode_set', { mode: 'EDIT' });
  await js("(() => { const m = window.__my3d.doc.objects.at(-1).data; m.selV = [11, 12, 13]; window.__my3d.touch(); })()");
  await frame();
  const before = await doc('active.data.verts.length');
  const r = await hoverView();
  await press('v');
  await moveTo(r.cx + 40, r.cy + 40);
  await frame();
  await press('Enter');
  await frame();
  eq(await doc('active.data.verts.length'), before + 1, 'one vertex was added');
  const moved = await doc('active.data.verts.at(-1)');
  const original = await doc('active.data.verts[12]');
  assert(Math.hypot(moved[0] - original[0], moved[1] - original[1], moved[2] - original[2]) > 0.05, 'the slit opened');
  await press('z', { ctrl: true });
  await press('z', { ctrl: true });
  await frame();
  eq(await doc('active.data.verts.length'), before, 'undone');
});
await test('O turns proportional editing on: G drags the neighbours with falloff, the wheel changes its reach', async () => {
  await op('mesh.primitive_grid_add', { x: 10, y: 1, size: 10 });
  await op('object.mode_set', { mode: 'EDIT' });
  await js("(() => { const a = window.__my3d; const m = a.doc.objects.at(-1).data; m.selV = [5]; a.doc.proportional = { enabled: false, size: 2.5, falloff: 'LINEAR', connected: false }; a.touch(); })()");
  await frame();
  const r = await hoverView();
  await press('o');
  await frame();
  eq(await doc('doc.proportional.enabled'), true, 'on');
  assert(await js(`document.querySelector(${JSON.stringify(tid('proportional-toggle'))}).classList.contains('on')`), 'the header shows it');
  await press('g');
  await press('z');
  await moveTo(r.cx, r.cy - 60);
  await frame();
  const h = (i) => doc(`active.data.verts[${i}][2]`);
  const [centre, next, far] = [await h(5), await h(6), await h(9)];
  assert(centre > 0.1, `the selection moved: ${centre}`);
  assert(Math.abs(next / centre - 0.6) < 0.02, `the neighbour follows by its weight: ${next} of ${centre}`);
  eq(far, 0, 'outside the reach');
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.cx, y: r.cy - 60, deltaX: 0, deltaY: 120 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.cx, y: r.cy - 60, deltaX: 0, deltaY: 120 });
  await frame();
  assert(await doc('doc.proportional.size') > 2.5, 'the wheel grew the reach');
  await press('Escape');
  await frame();
  eq(await h(6), 0, 'cancel puts the followers back');
  eq(await h(5), 0, 'and the selection');
  await js("(() => { const a = window.__my3d; a.doc.proportional.enabled = false; })()");
});
await test('Paint workspace: Add Paint Texture, then a real stroke changes the picture on the model and undo restores it', async () => {
  await click('ws-paint');
  await frame();
  eq(await doc('doc.mode'), 'TEXTURE_PAINT', 'mode');
  await hoverView();
  await press('n');
  await frame();
  await click('paint-add-texture');
  await frame();
  eq(await doc('doc.images.length'), 1, 'image');
  const id = JSON.stringify(await doc('doc.images[0].id'));
  const count = () => js(`(() => { const e = ${pixelsOf(id)}; let n = 0; for (let i = 0; i < e.rgba.length; i += 4) if (e.rgba[i] !== e.rgba[i + 1]) n++; return n; })()`);
  eq(await count(), 0, 'blank');
  const shot = await canvasStats();
  const top = await screenPos([0, 0, 1]);
  // The brush is a disc on the screen: small enough here to stay on the top of the cube.
  await js("window.__my3d.editorsOf('view3d')[0].api.tool.radius = 0.15");
  await cdp.drag([top.x - 15, top.y], [top.x + 15, top.y], 5);
  await frame();
  await sleep(80);
  const painted = await count();
  assert(painted > 100, `the stroke painted ${painted} texels`);
  assert(painted < 1024 * 1024 * 0.2, `one stroke on one side must not cover the whole picture: ${painted}`);
  eq(await js(`document.querySelector(${JSON.stringify(tid('image-source'))}).value`), JSON.parse(id), 'the Image Editor shows the picture being painted');
  const saved = await doc('doc.images[0].dataUrl');
  assert(saved.startsWith('data:image/png'), 'the picture is in the document');
  const view = await js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; const m = v.sync.items.get(window.__my3d.doc.objects[0].id).mesh.material; return { map: Boolean(m.map), w: m.map?.image?.width }; })()`);
  eq(view, { map: true, w: 1024 }, 'the viewport shows the full-size picture');
  await cdp.screenshot(path.join(shots, 'texture-paint.png'));
  void shot;
  await press('z', { ctrl: true });
  await sleep(300);
  await frame();
  eq(await count(), 0, 'undo took the paint off');
  await hoverView();
  await press('n');
});
await test('Image Editor: New Image, the brush paints where the mouse is', async () => {
  await click('ws-paint');
  await frame();
  await click('image-new');
  await sleep(100);
  await frame();
  const id = JSON.stringify(await doc('doc.images.at(-1).id'));
  const box = await rect(tid('image-canvas'));
  // A square picture is fitted inside the area: its centre is the area's centre.
  await cdp.drag([box.cx - 20, box.cy], [box.cx + 20, box.cy], 5);
  await frame();
  const c = await js(`(() => { const e = ${pixelsOf(id)}; const at = (u, v) => { const x = Math.floor(u * e.width); const y = Math.floor((1 - v) * e.height); const i = (y * e.width + x) * 4; return [e.rgba[i], e.rgba[i + 1], e.rgba[i + 2]]; }; return { centre: at(0.5, 0.5), corner: at(0.05, 0.05) }; })()`);
  assert(c.centre[1] < 200, `the middle is painted: ${c.centre}`);
  eq(c.corner, [255, 255, 255], 'the corner is not');
  await cdp.screenshot(path.join(shots, 'image-paint.png'));
});
await test('Properties: every new modifier can be added from the menu and shows on the object', async () => {
  for (const [type, check] of [['REMESH', (o) => o.faces > 100], ['MULTIRES', (o) => o.faces === 24], ['OCEAN', (o) => o.faces === 64 * 64]]) {
    await reset();
    await click('tab-modifiers');
    await click('add-modifier');
    await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.startsWith('Generate')).click()");
    await frame();
    await click(`add-mod-${type}`);
    await frame();
    await sleep(60);
    const info = await js(`(() => { const a = window.__my3d; const o = a.doc.objects[0]; const it = a.editorsOf('view3d')[0].api.sync.items.get(o.id); return { type: o.modifiers[0]?.type, faces: it.evaluated.faces.length }; })()`);
    eq(info.type, type, 'added');
    assert(check(info), `${type}: ${info.faces} faces`);
  }
});
await test('the Multiresolution modifier: Subdivide adds a level from its panel, and a sculpt stroke lands on it', async () => {
  await click('tab-modifiers');
  await op('object.modifier_add', { type: 'MULTIRES' });
  await frame();
  await click('mod-multires-subdivide');
  await frame();
  eq(await doc('active.modifiers[0].total'), 2, 'two levels');
  await op('object.mode_set', { mode: 'SCULPT' });
  const baseBefore = await doc('active.data.verts');
  // Two levels of subdivision round the cube off: aim at its middle, where the surface surely is.
  const p = await screenPos([0, 0, 0]);
  await cdp.drag([p.x - 10, p.y], [p.x + 10, p.y], 4);
  await frame();
  // A cube: 8 vertices, then 26, then 98 at the top level.
  eq(await doc('(active.modifiers[0].detail?.[2]?.length ?? 0) / 3'), 98, 'offsets for each vertex of the top level');
  assert(await doc('active.modifiers[0].detail[2].some((d) => Math.abs(d) > 1e-4)'), 'the stroke really moved something');
  eq(await doc('active.data.verts'), baseBefore, 'the base mesh does not change');
});
await test('dynamic topology adds triangles where the brush goes', async () => {
  await op('mesh.primitive_ico_sphere_add', { subdivisions: 2, radius: 1 });
  await op('object.mode_set', { mode: 'SCULPT' });
  await hoverView();
  await press('n');
  await frame();
  await click('brush-dyntopo');
  await frame();
  const before = await doc('active.data.faces.length');
  const p = await screenPos(await doc('active.location').then((l) => [l[0], l[1], l[2] + 1]));
  await cdp.drag([p.x - 10, p.y], [p.x + 10, p.y], 4);
  await frame();
  assert(await doc('active.data.faces.length') > before, 'more triangles');
  await js('window.__my3d.editorsOf("view3d")[0].api.tool.dyntopo = false');
});

// ───────────────────────── groups, instances, scenes, paths, keys, assets

await test('Node groups: Ctrl+G makes a group, Tab goes in and out, Alt+G undoes it, and the result is the same', async () => {
  await click('ws-shading');
  await frame();
  await click('tab-material');
  await sleep(50);
  await op('material.use_nodes');
  await frame();
  await sleep(80);
  const editor = "window.__my3d.editorsOf('nodes')[0].api";
  await js(`${editor}.addNode('MATH', { x: 0, y: 40 })`);
  await frame();
  const before = await doc("doc.materials[0].nodes.nodes.length");
  const r = await rect(tid('node-editor'));
  await moveTo(r.cx, r.cy);
  await js(`${editor}.selected.clear(); ${editor}.selected.add(window.__my3d.doc.materials[0].nodes.nodes.find((n) => n.type === 'MATH').id)`);
  await press('g', { ctrl: true });
  await frame();
  eq(await doc("doc.materials[0].nodes.nodes.filter((n) => n.type === 'GROUP').length"), 1, 'grouped');
  eq(await doc('doc.nodeGroups.length'), 1, 'remembered');
  assert(await exists('node-GROUP'), 'the group node is drawn');
  await press('Tab', {});
  await frame();
  assert(await exists('node-NG_INPUT'), 'inside the group');
  assert((await js(`document.querySelector(${JSON.stringify(tid('node-crumb'))}).textContent`)).includes('Math'), 'the header says where we are');
  await press('Tab', {});
  await frame();
  assert(await exists('node-GROUP'), 'back outside');
  await js(`${editor}.selected.clear(); ${editor}.selected.add(window.__my3d.doc.materials[0].nodes.nodes.find((n) => n.type === 'GROUP').id)`);
  await press('g', { alt: true });
  await frame();
  eq(await doc('doc.materials[0].nodes.nodes.length'), before, 'ungrouped');
});
await test('A collection instance and instances on faces are drawn', async () => {
  await op('collection.create', { name: 'Props' });
  const col = await doc('doc.collections.at(-1).id');
  await js(`window.__my3d.doc.objects[0].collection = ${JSON.stringify(col)}; window.__my3d.doc.activeCollection = 'col_root'; window.__my3d.touch();`);
  await frame();
  await click('menu-add');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'add-collection-instance').click()");
  await frame();
  await click('add-instance-Props');
  await frame();
  await sleep(50);
  await js('window.__my3d.doc.objects.at(-1).location = [5, 0, 0]; window.__my3d.touch();');
  await frame();
  const count = () => js("window.__my3d.editorsOf('view3d')[0].api.sync.instanceRoot.children.map((c) => c.count)");
  eq(await count(), [1], 'one instance');
  await cdp.screenshot(path.join(shots, 'collection-instance.png'));
  await op('mesh.primitive_cube_add', { size: 4, location: [0, 8, 0] });
  await op('object.instancer_set', { mode: 'FACES' });
  await js(`(() => { const d = window.__my3d.doc; const o = d.objects.at(-1); d.objects.find((x) => x.type === 'EMPTY').parent = null; d.objects[0].collection = 'col_root'; d.objects[0].parent = o.id; window.__my3d.touch(); })()`);
  await frame();
  assert((await count()).includes(6), 'six on the faces');
});
await test('Scenes: new, copy, switch and delete from the top bar', async () => {
  await click('scene-menu');
  await click('scene-new');
  await frame();
  eq(await doc('doc.objects.length'), 0, 'empty');
  eq(await js(`document.querySelector(${JSON.stringify(tid('scene-menu'))}).textContent`), 'Scene.001', 'the top bar names it');
  await click('scene-menu');
  await click('scene-Scene');
  await frame();
  eq(await doc('doc.objects.length'), 3, 'back');
  await click('scene-menu');
  await click('scene-copy');
  await frame();
  eq(await doc('doc.objects.length'), 3, 'a copy');
  eq(await doc('doc.scenes.length'), 3, 'three');
  await click('scene-menu');
  await click('scene-delete');
  await frame();
  eq(await doc('doc.scenes.length'), 2, 'deleted');
  await press('z', { ctrl: true });
  await frame();
  eq(await doc('doc.scenes.length'), 3, 'undo restores it');
});
await test('Motion path and onion ghosts appear in the view', async () => {
  await js(`import('/src/core/anim.js').then((a) => { const o = window.__my3d.doc.objects[0]; a.insertKey(o, 'location.0', 1, -3, 'LINEAR'); a.insertKey(o, 'location.0', 21, 3, 'LINEAR'); })`);
  await js('window.__my3d.setFrame(11)');
  await op('object.paths_calculate', { start: 1, end: 21 });
  await op('object.onion_set', { before: 2, after: 2, every: 3 });
  await frame();
  await sleep(60);
  const kinds = await js("window.__my3d.editorsOf('view3d')[0].api.pathGroup.children.map((c) => c.type)");
  assert(kinds.includes('Line'), 'the path');
  eq(kinds.filter((k) => k === 'Mesh').length, 4, 'four ghosts');
  await cdp.screenshot(path.join(shots, 'motion-path.png'));
});
await test('Keymap editor: a new key runs the operator, the old one stops, reset brings it back', async () => {
  await js('window.__my3d.openKeymap()');
  await frame();
  await sleep(150);
  const query = (sel) => `window.__my3d.query(${JSON.stringify(sel)})`;
  await js(`(() => { const s = ${query(tid('keymap-search'))}; s.value = 'Rip'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await js(`${query(tid('keymap-mesh.rip'))}.click()`);
  await js(`${query(tid('keymap-mesh.rip'))}.ownerDocument.defaultView.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, cancelable: true }))`);
  await frame();
  eq(await js("import('/src/core/ops.js').then((o) => o.getOp('mesh.rip').key)"), 'K', 'the new key shows');
  await js('window.__my3d.closeAllDialogs()');
  await op('mesh.primitive_grid_add', { x: 4, y: 4, size: 4 });
  await op('object.mode_set', { mode: 'EDIT' });
  await js("(() => { const m = window.__my3d.doc.objects.at(-1).data; m.selV = [11, 12, 13]; window.__my3d.touch(); })()");
  await frame();
  const count = await doc('active.data.verts.length');
  await hoverView();
  await press('v');
  await frame();
  eq(await doc('active.data.verts.length'), count, 'V is free now');
  eq(await js('Boolean(window.__my3d.editorsOf("view3d")[0].api.modal())'), false, 'and starts nothing');
  await press('k');
  await frame();
  eq(await doc('active.data.verts.length'), count + 1, 'K rips');
  await js("(() => { const a = window.__my3d; a.settings.keymap = {}; return import('/src/core/keymap.js').then((k) => k.applyKeymap({})); })()");
  eq(await js("import('/src/core/ops.js').then((o) => o.getOp('mesh.rip').key)"), 'V', 'reset');
});
await test('Asset Browser: previews draw, a double-click gives the selection a material and adds an object', async () => {
  await click('ws-assets');
  await frame();
  await sleep(600);
  await waitFor(() => exists('asset-lib_gold'), 3000);
  await click('asset-lib_gold');
  const card = await rect(tid('asset-lib_gold'));
  await cdp.click(card.cx, card.cy, 'left', 1);
  await cdp.click(card.cx, card.cy, 'left', 2);
  await frame();
  eq(await doc('doc.materials.at(-1).metallic'), 1, 'gold');
  eq(await doc('doc.objects[0].materials[0] === doc.materials.at(-1).id'), true, 'on the cube');
  const box = await rect(tid('asset-lib_ring'));
  const before = await doc('doc.objects.length');
  await cdp.click(box.cx, box.cy, 'left', 1);
  await cdp.click(box.cx, box.cy, 'left', 2);
  await frame();
  eq(await doc('doc.objects.length'), before + 1, 'a ring');
  await click('asset-cat-Glass');
  await frame();
  eq(await js("document.querySelectorAll('.asset-card').length"), 3, 'the catalog filters');
  await sleep(400);
  await cdp.screenshot(path.join(shots, 'assets.png'));
});

await test('Asset catalogs: made, named, nested, filled by a drop and undone; tags, My Library in its database, a preview from the 3D view, the shelf in every mode, the outliner, drops on node editors', async () => {
  const library = await js("window.__my3d.ctx.library.ready.then(() => JSON.stringify([window.__my3d.ctx.library.list(), window.__my3d.ctx.library.catalogs()]))");
  const type = async (text) => { await cdp.send('Input.insertText', { text }); await press('Enter'); };
  const paths = () => doc('(doc.assetCatalogs ?? []).map((c) => c.path)');
  await js("window.__my3d.fileSaved(); window.__my3d.op('wm.new')");
  await click('ws-assets');
  await waitFor(() => exists('asset-lib_gold'), 5000);
  await click('asset-mark');
  await click('asset-mark-OBJECT');
  const cube = await doc('doc.objects.find((o) => o.asset).id');
  await waitFor(() => exists(`asset-${cube}`), 5000);
  await click('catalog-bar-new');
  await waitFor(() => exists('catalog-name'), 3000);
  await type('Furniture');
  await click('asset-cat-Furniture', 'right');
  await click('catalog-new');
  await waitFor(() => exists('catalog-name'), 3000);
  await type('Chairs');
  eq(await paths(), ['Furniture', 'Furniture/Chairs'], 'a catalog in a catalog');
  // Dropped on the catalog, the cube is in it.
  await click('asset-cat-all');
  const drag = (from, to) => js(`(() => {
    const [a, b] = [${JSON.stringify(tid(from))}, ${JSON.stringify(tid(to))}].map((s) => document.querySelector(s));
    const dt = new DataTransfer();
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    fire(a, 'dragstart'); fire(b, 'dragover'); fire(b, 'drop'); if (a.isConnected) fire(a, 'dragend');
  })()`);
  await drag(`asset-${cube}`, 'asset-cat-Furniture/Chairs');
  await frame();
  eq(await doc('doc.objects.find((o) => o.asset).asset.catalog === doc.assetCatalogs[1].id'), true, 'in the catalog');
  await click('asset-cat-Furniture');
  eq(await js("document.querySelectorAll('.asset-grid .asset-card').length"), 1, 'a catalog shows what is inside it');
  // A catalog is dragged to the top; undoing catalogs and undoing the document are apart.
  await drag('asset-cat-Furniture/Chairs', 'asset-cat-all');
  await frame();
  eq(await paths(), ['Chairs', 'Furniture'], 'moved');
  await click('catalog-bar-undo');
  eq(await paths(), ['Furniture', 'Furniture/Chairs'], 'and back');
  await js("window.__my3d.op('ed.undo')");
  await frame();
  eq(await doc('[doc.objects.find((o) => o.asset).asset.catalog, doc.assetCatalogs.length]'), ['', 2], 'the drop is undone, the catalogs stay');
  await js("window.__my3d.op('ed.redo')");
  // What it says about itself.
  await click('asset-cat-all');
  await click(`asset-${cube}`);
  await click('asset-tag-add');
  await type('wood');
  eq(await doc('doc.objects.find((o) => o.asset).asset.tags'), ['wood'], 'a tag');
  await js("(() => { const s = document.querySelector('[data-testid=asset-search]'); s.value = 'wood'; s.dispatchEvent(new Event('input')); })()");
  await frame();
  eq(await js("document.querySelectorAll('.asset-grid .asset-card').length"), 1, 'found by its tag');
  await js("(() => { const s = document.querySelector('[data-testid=asset-search]'); s.value = ''; s.dispatchEvent(new Event('input')); })()");
  // A piece of the 3D view becomes its preview.
  await click(`asset-${cube}`);
  await click('asset-shot');
  const view = await viewRect();
  await cdp.drag([view.cx - 60, view.cy - 60], [view.cx + 60, view.cy + 60]);
  await waitFor(() => doc('Boolean(doc.objects.find((o) => o.asset).preview)'), 5000);
  // Into My Library, with a node group; used from there it brings a second cube that shares its mesh's material.
  await click(`asset-${cube}`, 'right');
  await click('asset-menu-save');
  // It is in the program's own database, not in the small storage of the browser.
  const last = await js(`window.__my3d.ctx.library.settled().then(() => import('/src/platform/assetdb.js')).then((m) => m.assetDatabase().read()).then((x) => JSON.parse(x.rows.at(-1).text))`);
  eq(last.tags, ['wood'], 'kept with its tag');
  eq(await js("localStorage.getItem('my3d.assetLibrary')"), null, 'nothing in the small storage');
  const kept = last.id;
  const count = await doc('doc.objects.length');
  await click(`asset-${kept}`);
  await click('asset-use');
  eq(await doc('doc.objects.length'), count + 1, 'another cube');
  // Every width of the area keeps the whole header.
  const cut = await js(`(() => { const hdr = document.querySelector('[data-testid=area-assets] .area-header'); const r = hdr.getBoundingClientRect(); return [...hdr.querySelectorAll('button, select, input')].filter((x) => x.offsetWidth && x.getBoundingClientRect().right > r.right + 1).length; })()`);
  eq(cut, 0, 'nothing is cut off');
  await cdp.screenshot(path.join(shots, 'asset-catalogs.png'));
  // The shelf at the foot of the view while sculpting.
  await js("window.__my3d.op('object.mode_set', { mode: 'SCULPT' })");
  // The mode's headers come in on the next frames and move the tab; it is pressed once it stands still.
  await waitFor(async () => { const a = await rect(tid('asset-shelf-tab')); await frame(); const b = await rect(tid('asset-shelf-tab')); return a?.w > 0 && b && a.cx === b.cx && a.cy === b.cy; }, 3000);
  await click('asset-shelf-tab');
  await waitFor(() => js("document.querySelector('[data-testid=asset-shelf]')?.offsetHeight > 0"), 3000);
  await click('shelf-brush:grab');
  eq(await js("document.querySelector('[data-testid=\"shelf-brush:grab\"]').classList.contains('on')"), true, 'the brush in hand');
  await cdp.screenshot(path.join(shots, 'asset-shelf.png'));
  const search = async (text) => { await js(`(() => { const s = document.querySelector('[data-testid=shelf-search]'); s.value = ${JSON.stringify(text)}; s.dispatchEvent(new Event('input')); })()`); await frame(); return js("[...document.querySelectorAll('.shelf-grid .asset-card')].map((x) => x.textContent)"); };
  await click('shelf-search');
  await cdp.send('Input.insertText', { text: 'snake' });
  await frame();
  const found = await js("[...document.querySelectorAll('.shelf-grid .asset-card')].map((x) => x.textContent)");
  assert(found.length > 0 && found.every((x) => /snake/i.test(x)), `typed into the search: ${found}`);
  eq(await doc('doc.mode'), 'SCULPT', 'letters are not shortcuts there');
  await press('Escape');
  assert((await js("document.querySelectorAll('.shelf-grid .asset-card').length")) > found.length, 'Esc shows all again');
  // Every mode has its own brushes there; the one that is pressed is taken up.
  for (const [mode, prefix] of [['VERTEX_PAINT', 'VERTEX'], ['WEIGHT_PAINT', 'WEIGHT'], ['TEXTURE_PAINT', 'IMAGE']]) {
    await js(`window.__my3d.op('object.mode_set', { mode: '${mode}' })`);
    await frame();
    eq(await doc('doc.mode'), mode, 'the mode');
    const ids = await js("[...document.querySelectorAll('.shelf-grid .asset-card')].map((x) => x.dataset.testid)");
    assert(ids.length > 2, `${mode}: ${ids}`);
    await click(ids.at(-1));
    eq(await js(`import('/src/core/brushes.js').then((m) => 'shelf-brush:' + m.activeBrushId(window.__my3d.doc, '${prefix}'))`), ids.at(-1), `${mode}: the brush in hand`);
    eq(await js("(() => { const r = document.querySelector('[data-testid=asset-shelf]').getBoundingClientRect(); return [...document.querySelectorAll('.shelf-head button, .shelf-head input')].filter((x) => x.offsetWidth && x.getBoundingClientRect().right > r.right + 1).length; })()"), 0, `${mode}: nothing is cut off`);
  }
  await search('');
  await click('shelf-close');
  await js("window.__my3d.op('object.mode_set', { mode: 'OBJECT' })");
  // A geometry node group that is an asset is offered as a modifier.
  await js("window.__my3d.op('node.new_node_tree', { type: 'GEOMETRY', name: 'Rocks' })");
  await js("(() => { const d = window.__my3d.doc; const g = d.nodeGroups.at(-1); window.__my3d.op('asset.mark', { id_type: 'NODETREE', id_name: g.id }); })()");
  const name = await doc('doc.nodeGroups.at(-1).name');
  const had = await doc('active.modifiers.length');
  await js("document.querySelector('[data-testid=tab-modifiers]')?.click()");
  await click('add-modifier');
  await click('add-mod-groups');
  await click(`add-mod-group-${name}`);
  eq(await doc('active.modifiers.length'), had + 1, 'as a modifier');
  // Marking from the outliner.
  await click('ws-layout');
  await js("window.__my3d.op('mesh.primitive_uv_sphere_add')");
  const ball = await doc('active.name');
  await click(`outliner-${ball}`, 'right');
  await click('ol-asset');
  await click('asset.mark');
  eq(await doc('Boolean(active.asset)'), true, 'marked in the outliner');
  await click(`outliner-${ball}`, 'right');
  await click('ol-asset');
  await click('asset.clear');
  eq(await doc('Boolean(active.asset)'), false, 'and cleared');
  // Dropped on a node editor, things of the outliner, assets and picture files become nodes where they were dropped.
  const other = await doc("doc.objects.find((o) => o.type === 'LIGHT')");
  await js("window.__my3d.op('node.new_geometry_nodes_modifier')");
  await click('ws-geonodes');
  await waitFor(() => exists('node-editor'), 5000);
  const drop = (fill) => js(`(async () => {
    const to = document.querySelector('[data-testid=node-editor]');
    const r = to.getBoundingClientRect();
    const dt = new DataTransfer();
    await (${fill})(dt);
    const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    const over = new DragEvent('dragover', at);
    to.dispatchEvent(over);
    to.dispatchEvent(new DragEvent('drop', at));
    await window.__my3d.ctx.dropped;
    return over.defaultPrevented;
  })()`);
  const types = () => doc("active.modifiers.at(-1).graph.nodes.map((n) => n.type)");
  const row = (name) => `(dt) => document.querySelector('[data-testid="outliner-${name}"]').dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))`;
  const asset = (id) => `(dt) => dt.setData('application/x-my3d-library', JSON.stringify({ kind: 'asset', id: '${id}' }))`;
  const picture = "async (dt) => { const c = document.createElement('canvas'); c.width = c.height = 4; dt.items.add(new File([await new Promise((r) => c.toBlob(r))], 'spot.png', { type: 'image/png' })); }";
  eq(await drop(row(other.name)), true, 'it may be dropped there');
  eq((await types()).at(-1), 'GN_OBJECT_INFO', 'an object of the outliner');
  eq(await doc("active.modifiers.at(-1).graph.nodes.at(-1).values.Object"), other.id, 'that object');
  const objects = await doc('doc.objects.length');
  await drop(asset(kept));
  eq([(await types()).at(-1), await doc('doc.objects.length')], ['GN_OBJECT_INFO', objects + 1], 'an object of My Library');
  await drop(picture);
  eq([(await types()).at(-1), await doc('doc.images.at(-1).name')], ['IMAGE_TEXTURE', 'spot.png'], 'a picture file');
  const here = await js("(() => { const list = [...document.querySelectorAll('[data-testid=node-editor] [data-id]')]; const r = list.at(-1).getBoundingClientRect(); const e = document.querySelector('[data-testid=node-editor]').getBoundingClientRect(); return [r.x - e.x - e.width / 2, r.y - e.y - e.height / 2].every((x) => Math.abs(x) < 120); })()");
  eq(here, true, 'where it was dropped');
  await cdp.screenshot(path.join(shots, 'node-drops.png'));
  const n = (await types()).length;
  await js("window.__my3d.op('ed.undo')");
  eq([(await types()).length, await doc('doc.images.length')], [n - 1, 0], 'one step takes it back with its image');
  // A shader tree takes pictures and materials, not objects.
  await js("(() => { const a = window.__my3d; a.op('object.material_slot_add'); a.op('material.new'); a.op('material.use_nodes'); })()");
  await click('ws-shading');
  await waitFor(() => exists('node-editor'), 5000);
  const before = await doc('JSON.stringify(doc.materials.map((m) => m.nodes?.nodes.length))');
  await drop(row(other.name));
  eq([await doc('JSON.stringify(doc.materials.map((m) => m.nodes?.nodes.length))'), /takes images/.test(await js("document.querySelector('[data-testid=statusbar]').textContent"))], [before, true], 'refused with a reason');
  await drop(asset('lib_gold'));
  eq(await doc("doc.materials.find((m) => active.materials.includes(m.id) && /Gold/.test(m.name)) !== undefined"), true, 'a material goes on the object');
  // A library of an earlier version, in a database of its own: taken over, and only then gone from the small storage.
  const moved = await js(`(async () => {
    const [{ createAssetStore }, { assetDatabase }] = await Promise.all([import('/src/ui/assetstore.js'), import('/src/platform/assetdb.js')]);
    const big = 'x'.repeat(3e6);
    localStorage.setItem('my3d.assetLibrary', JSON.stringify([{ id: 'old1', name: 'Old', kind: 'MATERIAL', material: {}, description: big }]));
    localStorage.setItem('my3d.assetCatalogs', JSON.stringify([{ id: 'cat1', path: 'Old' }]));
    const name = 'my3d-assets-check';
    const open = async () => { const s = createAssetStore(localStorage, assetDatabase(indexedDB, name)); await s.ready; return s; };
    const first = await open();
    const left = localStorage.getItem('my3d.assetLibrary');
    // More than the small storage could ever hold.
    for (let i = 0; i < 4; i++) first.save([...first.list(), { id: 'new' + i, name: 'New', kind: 'MATERIAL', material: {}, description: big }]);
    await first.settled();
    const again = await open();
    const out = [left, again.list().map((a) => [a.id, a.description.length]), again.catalogs().map((c) => c.path)];
    indexedDB.deleteDatabase(name);
    return out;
  })()`);
  eq(moved, [null, [['old1', 3e6], ['new0', 3e6], ['new1', 3e6], ['new2', 3e6], ['new3', 3e6]], ['Old']], 'taken over, 15 MB kept');
  await js(`(() => { const [a, b] = ${library}; const l = window.__my3d.ctx.library; l.save(a); l.catalogs().splice(0, Infinity, ...b); l.saveCatalogs(); window.__my3d.fileSaved(); window.__my3d.op('wm.new'); return l.settled(); })()`);
  await frame();
});

// ───────────────────────── simulations, GPU render, lines, surfaces

await test('A button that is held down keeps its place while the scene changes, and its click counts', async () => {
  const r = await rect(tid('tab-physics'));
  const mouse = (type) => cdp.send('Input.dispatchMouseEvent', { type, x: r.cx, y: r.cy, button: 'left', clickCount: 1 });
  await mouse('mousePressed');
  await js("window.__held = document.querySelector('[data-testid=tab-physics]'); window.__my3d.touch(); window.__my3d.invalidate()");
  await frame();
  await frame();
  assert(await js('window.__held.isConnected'), 'not replaced while pressed');
  await mouse('mouseReleased');
  await frame();
  assert(await exists('phys-smoke-domain'), 'the tab opens');
  assert(!(await js('window.__held.isConnected')), 'and the editor is drawn anew after it');
});

await test('Add › Volume draws in the view; a Smoke Domain bakes and shows from the Physics tab', async () => {
  await click('menu-add');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'add-volume').click()");
  await frame();
  await click('add-volume-SPHERE');
  await frame();
  await sleep(60);
  eq(await doc('active.type'), 'VOLUME', 'added');
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.sync.volumeRoot.children.length"), 1, 'drawn');
  await cdp.screenshot(path.join(shots, 'volume.png'));
  await op('object.delete');
  await js("window.__my3d.op('object.select_set', { id: window.__my3d.doc.objects[0].id }); window.__my3d.doc.frameEnd = 5; window.__my3d.doc.objects[0].scale = [2, 2, 2]; window.__my3d.touch();");
  await click('tab-physics');
  await sleep(50);
  await click('phys-smoke-domain');
  await js("window.__my3d.doc.objects[0].smoke.res = 10");
  await op('mesh.primitive_cube_add', { size: 0.5, location: [0, 0, -1] });
  await click('phys-smoke-flow');
  await frame();
  await click('bake-all');
  await frame();
  await js('window.__my3d.setFrame(5)');
  await frame();
  await sleep(60);
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.sync.volumeRoot.children.length"), 1, 'the bake is drawn');
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.sync.items.get(window.__my3d.doc.objects[0].id).mesh.visible"), false, 'the domain is no solid box');
  await op('ptcache.free_all');
});
await test('A liquid domain turns into the liquid when baked', async () => {
  await js("window.__my3d.doc.frameEnd = 4; window.__my3d.doc.objects[0].scale = [2, 2, 2]; window.__my3d.touch();");
  await click('tab-physics');
  await sleep(50);
  await click('phys-fluid-domain');
  await js("window.__my3d.doc.objects[0].fluid.res = 10");
  await op('mesh.primitive_cube_add', { size: 1, location: [0, 0, 0.5] });
  await click('phys-fluid-flow');
  await frame();
  await click('bake-all');
  await js('window.__my3d.setFrame(4)');
  await frame();
  await sleep(100);
  const verts = await js("window.__my3d.editorsOf('view3d')[0].api.sync.items.get(window.__my3d.doc.objects[0].id).evaluated.verts.length");
  assert(verts > 50, `the surface has ${verts} vertices`);
  await op('ptcache.free_all');
});
await test('GPU Path Tracing renders the same scene as the CPU, within noise', async () => {
  const ready = await js("import('/src/ui/gpupath.js').then((g) => g.gpuPathAvailable())");
  assert(ready, 'this browser renders to float textures');
  const mean = (engine) => js(`(async () => {
    const a = window.__my3d;
    const d = a.doc;
    Object.assign(d.render, { engine: ${JSON.stringify(engine)}, width: 48, height: 27, percent: 100, samples: 48, bounces: 3, denoise: false, seed: 1, viewTransform: 'STANDARD' });
    d.world.color = [0.4, 0.45, 0.5];
    const { renderPath } = await import('/src/ui/render.js');
    const r = await renderPath(d, {}).promise;
    let sum = 0;
    for (let i = 0; i < r.linear.data.length; i += 4) sum += r.linear.data[i] + r.linear.data[i + 1] + r.linear.data[i + 2];
    return { mean: sum / (r.linear.data.length * 0.75), width: r.width, centre: Array.from(r.linear.data.subarray((13 * 48 + 24) * 4, (13 * 48 + 24) * 4 + 3)) };
  })()`);
  const gpu = await mean('GPU');
  const cpu = await mean('PATH');
  eq(gpu.width, 48, 'size');
  assert(Math.abs(gpu.mean - cpu.mean) < Math.max(0.05, cpu.mean * 0.2), `GPU ${gpu.mean} against CPU ${cpu.mean}`);
  assert(gpu.centre.some((x, i) => Math.abs(x - cpu.centre[i]) < 0.25), `centre GPU ${gpu.centre} CPU ${cpu.centre}`);
});
await test('Freestyle draws lines on a render from the Render tab setting', async () => {
  const count = (on) => js(`(async () => {
    const a = window.__my3d;
    const d = a.doc;
    Object.assign(d.render, { engine: 'REALTIME', width: 96, height: 54, percent: 100 });
    d.render.freestyle = { enabled: ${on}, thickness: 2, color: [1, 0, 1], crease: 30, silhouette: true, border: true, creases: true };
    const { renderRealtime } = await import('/src/ui/render.js');
    const r = renderRealtime(d, {});
    let n = 0;
    for (let i = 0; i < r.linear.data.length; i += 4) if (r.linear.data[i] > 0.8 && r.linear.data[i + 1] < 0.2 && r.linear.data[i + 2] > 0.8) n++;
    return n;
  })()`);
  eq(await count(false), 0, 'off');
  assert(await count(true) > 30, 'on: magenta lines');
});
await test('NURBS: Add › Surface, Tab shows control points, a click and G moves one and the surface follows', async () => {
  await click('menu-add');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'add-surface').click()");
  await frame();
  await click('add-surface-PATCH');
  await frame();
  eq(await doc('active.type'), 'SURFACE', 'added');
  const before = await doc('active.data.points[5]');
  const r = await hoverView();
  await press('Tab', {});
  await frame();
  eq(await doc('doc.mode'), 'EDIT', 'edit mode');
  const p = await screenPos(before.slice(0, 3));
  await moveTo(p.x, p.y);
  await cdp.click(p.x, p.y);
  await frame();
  await press('g');
  await press('z');
  await moveTo(p.x, p.y - 70);
  await frame();
  await press('Enter');
  await frame();
  const after = await doc('active.data.points[5]');
  assert(after[2] > before[2] + 0.1, `the point rose: ${after}`);
  const top = await js("window.__my3d.editorsOf('view3d')[0].api.sync.items.get(window.__my3d.doc.activeId).evaluated.verts.reduce((m, v) => Math.max(m, v[2]), -9)");
  assert(top > 0.02, 'the surface followed');
  await press('Tab', {});
  void r;
});

// ───────────────────────── Python, add-ons, sequencer, tracking, OSL

await test('Text Editor runs Python: operators work, print goes to the Info log', async () => {
  await click('ws-scripting');
  await frame();
  await js(`window.__my3d.editorsOf('text')[0].api.setText('import bpy\\nfor i in range(3):\\n    bpy.ops.mesh.primitive_cube_add(location=(i * 2, 3, 0))\\nprint(f"count={len(bpy.data.objects)}")\\n', 'test.py')`);
  await click('text-run');
  await frame();
  eq(await doc('doc.objects.length'), 6, 'three more');
  assert(await js("window.__my3d.logLines.some((l) => l.text === 'count=6')"), 'printed');
  await js(`window.__my3d.editorsOf('text')[0].api.setText('import numpy\\n', 'test.py')`);
  await click('text-run');
  await frame();
  assert((await js("document.querySelector('[data-testid=status-msg]').textContent")).includes('ModuleNotFoundError'), 'a missing module is shown');
});
await test('The console speaks Python, keeps its names, and JavaScript is a choice away', async () => {
  await click('ws-scripting');
  await frame();
  const say = async (line) => { await click('console-input'); await cdp.send('Input.insertText', { text: line }); await press('Enter'); await frame(); };
  await say('x = 6 * 7');
  await say('x');
  assert((await js("document.querySelector('[data-testid=console-log]').textContent")).includes('42'), 'python');
  await js("(() => { const s = document.querySelector('[data-testid=console-language]'); s.value = 'JAVASCRIPT'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await say('[1,2].map((n) => n * 100).join("|")');
  assert((await js("document.querySelector('[data-testid=console-log]').textContent")).includes('100|200'), 'javascript');
});
await test('CPython: the first script starts it (from the CDN in a browser), numpy is loaded for it, and pip installs from Preferences › Python', async () => {
  await js("window.__my3d.settings.pythonRuntime = 'auto'");
  try {
    await click('ws-scripting');
    await frame();
    await js(`window.__my3d.editorsOf('text')[0].api.setText('import sys, numpy as np\\nimport bpy\\nbpy.ops.mesh.primitive_cube_add(location=tuple(np.array([1.0, 2.0, 3.0]) * 2))\\nprint("python", *sys.version_info[:2], type(np.zeros(2)).__name__)\\n', 'numbers.py')`);
    await click('text-run');
    await waitFor(() => js("window.__my3d.logLines.some((l) => l.text === 'python 3 14 ndarray')"), 120000);
    eq(await doc('doc.objects.at(-1).location'), [2, 4, 6], 'placed by numpy');
    // The console goes to CPython too, and keeps its names.
    const say = async (line) => { await click('console-input'); await cdp.send('Input.insertText', { text: line }); await press('Enter'); await frame(); };
    await say('import statistics as st; m = st.median([5, 1, 9])');
    await say('m * 2');
    await waitFor(() => js("document.querySelector('[data-testid=console-log]').textContent.includes('10')"), 5000);
    await js("window.__my3d.openSettings('python')");
    await waitFor(() => exists('py-page'), 3000);
    await waitFor(() => js("document.querySelector('[data-testid=py-state]').textContent.startsWith('Running')"), 10000);
    await click('py-pip-name');
    await cdp.send('Input.insertText', { text: 'six' });
    await click('py-pip-install');
    await waitFor(() => exists('py-pkg-six'), 60000);
    eq(await js('window.__my3d.settings.pythonPackages'), ['six'], 'remembered, installed again when CPython starts');
    await cdp.screenshot(path.join(shots, 'preferences-python-running.png'));
    await click('py-uninstall-six');
    await waitFor(async () => !(await exists('py-uninstall-six')), 10000);
    eq(await js('window.__my3d.settings.pythonPackages'), [], 'and forgotten');
    await press('Escape');
  } finally {
    await js("(async () => { window.__my3d.settings.pythonRuntime = 'builtin'; (await import('/src/core/python.js')).setPythonRuntime(null); })()");
  }
});
await test('Add-ons: turning one on adds its operator to the Edit menu and F3; off takes it away', async () => {
  await js('window.__my3d.openAddons()');
  await frame();
  await sleep(150);
  await js("window.__my3d.query('[data-testid=\"addon-toggle-add_mesh_gear\"]').click()");
  await frame();
  await js('window.__my3d.closeAllDialogs()');
  await frame();
  eq(await js("import('/src/core/addons.js').then((m) => m.isEnabled('add_mesh_gear'))"), true, 'on');
  await op('mesh.gear_add', { teeth: 10 });
  eq(await doc('active.name'), 'Gear', 'the operator ran');
  eq(await doc('active.data.verts.length'), 80, 'ten teeth');
  await click('menu-edit');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'menu-addons').click()");
  await frame();
  assert(await js("[...document.querySelectorAll('.menu .menu-item')].some((x) => x.textContent.includes('Gear'))"), 'in the menu');
  await press('Escape');
  await js("import('/src/core/addons.js').then((m) => m.disableAddon('add_mesh_gear'))");
  await js("window.__my3d.settings.addons.enabled = []");
});
await test('Add-on panels: the sidebar shows it, its fields set the operator, the Add menu has its entry', async () => {
  await js("import('/src/core/addons.js').then((m) => { for (const id of ['object_scatter', 'add_mesh_gear']) m.enableAddon(window.__my3d.ctx, m.BUILTIN_ADDONS.find((a) => a.id === id)); })");
  await js("window.__my3d.setWorkspace('layout')");
  await frame();
  await js("(() => { if (getComputedStyle(document.querySelector('[data-testid=sidebar]')).display === 'none') document.querySelector('[data-testid=nav-sidebar]').click(); })()");
  await js("(() => { const o = window.__my3d.doc.objects.find((x) => x.type === 'MESH'); if (o) { window.__my3d.doc.objects.forEach((x) => { x.selected = x === o; }); window.__my3d.doc.activeId = o.id; } else window.__my3d.op('mesh.primitive_cube_add'); window.__my3d.invalidate(); })()");
  await frame();
  await sleep(200);
  assert(await js("Boolean(document.querySelector('[data-panel=addon-VIEW3D_PT_scatter]'))"), 'the panel is there');
  await js("(() => { window.__my3d.doc.customProps.scatter.count = 3; window.__my3d.invalidate(); })()");
  await frame();
  await sleep(200);
  const before = await doc('doc.objects.length');
  await js("document.querySelector('[data-panel=addon-VIEW3D_PT_scatter] [data-testid$=\"object.scatter_copies\"]').click()");
  await frame();
  eq(await doc('doc.objects.length'), before + 3, 'three copies');
  await js("import('/src/core/addons.js').then((m) => { m.disableAddon('object_scatter'); m.disableAddon('add_mesh_gear'); })");
  await js('window.__my3d.invalidate()');
  await frame();
  assert(!(await js("Boolean(document.querySelector('[data-panel=addon-VIEW3D_PT_scatter]'))")), 'and gone');
});
await test('Sequencer: strips go into a meta strip, which opens and closes, and a sound shows its shape', async () => {
  await click('ws-video');
  await frame();
  await js(`(async () => {
    const a = window.__my3d; const d = a.doc;
    const { createStrip, addStrip } = await import('/src/core/sequencer.js');
    const { pcm16 } = await import('/src/core/videofile.js');
    const rate = 8000;
    const data = pcm16({ channels: [Float32Array.from({ length: rate * 2 }, (_, i) => (i < rate ? 0 : 0.9 * Math.sin(i / 3)))] });
    const head = new Uint8Array(44); const v = new DataView(head.buffer);
    const put = (at, s) => [...s].forEach((c, i) => { head[at + i] = c.charCodeAt(0); });
    put(0, 'RIFF'); v.setUint32(4, 36 + data.length, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, data.length, true);
    const dataUrl = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob([head, data], { type: 'audio/wav' })); });
    d.clips = [{ id: 'tone2', name: 'tone', kind: 'SOUND', dataUrl, tracks: [] }];
    d.sequence = { strips: [], channels: 8 };
    addStrip(d.sequence, createStrip('COLOR', { color: [1, 0, 0], start: 1, length: 20 }));
    addStrip(d.sequence, createStrip('COLOR', { color: [0, 0, 1], start: 25, length: 10, channel: 2 }));
    addStrip(d.sequence, createStrip('SOUND', { clip: 'tone2', start: 1, length: 48, channel: 3 }));
    a.invalidate();
  })()`);
  await sleep(400);
  await frame();
  const tl = await rect(tid('seq-timeline'));
  const where = (f, c) => js(`(() => { const s = window.__my3d.editorsOf('sequencer')[0].api; return s.toX(${f}); })()`).then((x) => [tl.x + x, tl.y + tl.h - (c - 0.5) * 24]);
  // Lighter pixels near the foot of the strip: more in its loud half than in its silent one.
  const light = (f) => js(`(() => { const c = document.querySelector('[data-testid=seq-timeline]'); const s = window.__my3d.editorsOf('sequencer')[0].api; const k = c.width / c.clientWidth; const g = c.getContext('2d').getImageData(Math.round(s.toX(${f}) * k), Math.round((c.clientHeight - 2 * 24 - 8) * k), 1, 1).data; return g[0]; })()`);
  assert(await light(40) > await light(20) + 20, `the loud half is drawn taller: ${await light(20)}, ${await light(40)}`);
  const [a, b] = [await where(12, 1), await where(30, 2)];
  await cdp.click(a[0], a[1]);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: b[0], y: b[1], button: 'left', clickCount: 1, modifiers: 8 });
  await click('menu-seq-strip');
  await click('seq-meta-make');
  await frame();
  eq(await doc('doc.sequence.strips.map((s) => s.type).sort()'), ['META', 'SOUND'], 'two went into one');
  await press('Tab');
  await frame();
  eq(await js("window.__my3d.editorsOf('sequencer')[0].api.seq().strips.length"), 2, 'open: its strips on the timeline');
  await cdp.screenshot(path.join(shots, 'meta-strip.png'));
  await press('Tab');
  await frame();
  eq(await js("window.__my3d.editorsOf('sequencer')[0].api.seq().strips.length"), 2, 'and back outside');
  eq(await js("window.__my3d.editorsOf('sequencer')[0].api.opened().length"), 0, 'closed');
  await click('menu-seq-strip');
  await click('seq-meta-separate');
  await frame();
  eq(await doc('doc.sequence.strips.length'), 3, 'taken apart');
});
await test('Sequencer: the exported video has the pictures and the sound', async () => {
  await press('Shift');
  await click('menu-edit');
  await press('Escape');
  const made = await js(`(async () => {
    const a = window.__my3d;
    a.replaceDocument(a.startupText(), true);
    a.setWorkspace('video');
    await new Promise((r) => setTimeout(r, 300));
    const { inspectMP4, pcm16 } = await import('/src/core/videofile.js');
    const { createStrip, addStrip } = await import('/src/core/sequencer.js');
    const { createStripModifier } = await import('/src/core/stripfx.js');
    const rate = 48000;
    const tone = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate));
    const data = pcm16({ channels: [tone] });
    const head = new Uint8Array(44); const v = new DataView(head.buffer);
    const put = (at, s) => [...s].forEach((c, i) => { head[at + i] = c.charCodeAt(0); });
    put(0, 'RIFF'); v.setUint32(4, 36 + data.length, true); put(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, data.length, true);
    const dataUrl = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob([head, data], { type: 'audio/wav' })); });
    const d = a.doc;
    d.fps = 24; d.frameStart = 1; d.frameEnd = 48;
    Object.assign(d.render, { width: 64, height: 48, percent: 100, movieFormat: 'MP4' });
    d.clips = [{ id: 'tone', name: 'tone', kind: 'SOUND', dataUrl, tracks: [] }];
    d.sequence = { strips: [], channels: 8 };
    addStrip(d.sequence, createStrip('COLOR', { color: [1, 0, 0], start: 1, length: 24, modifiers: [createStripModifier('HUE_SATURATION')] }));
    addStrip(d.sequence, createStrip('SOUND', { clip: 'tone', start: 13, length: 12, channel: 8 }));
    a.invalidate();
    d.frame = 1;
    a.togglePlay();
    let heard = false;
    for (let i = 0; i < 60 && !heard; i++) { await new Promise((r) => setTimeout(r, 50)); heard = a.soundPlayer.active; }
    a.togglePlay();
    await new Promise((r) => setTimeout(r, 100));
    const stopped = !a.soundPlayer.active;
    const video = await a.exportSequenceVideo();
    const bytes = new Uint8Array(await video.blob.arrayBuffer());
    const info = video.extension === 'mp4' ? inspectMP4(bytes) : null;
    const back = await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes.buffer.slice(0)).catch((e) => ({ error: String(e) }));
    const level = (from, to) => { const c = back.getChannelData(0).subarray(from * rate, to * rate); return Math.sqrt(c.reduce((s, x) => s + x * x, 0) / c.length); };
    const movie = document.createElement('video');
    movie.muted = true;
    movie.src = URL.createObjectURL(video.blob);
    const length = await new Promise((r) => { movie.onloadedmetadata = () => r(movie.duration); movie.onerror = () => r(-1); });
    return { heard, stopped, extension: video.extension, problems: video.problems, count: info?.count, audio: info?.audio, error: back.error, quiet: back.error ? null : level(0.1, 0.4), loud: back.error ? null : level(0.6, 0.9), length };
  })()`);
  assert(made.heard && made.stopped, `it is heard while playing and stops: ${JSON.stringify(made)}`);
  eq(made.extension, 'mp4', JSON.stringify(made.problems));
  eq(made.count, 24, 'pictures');
  assert(made.quiet < 0.01 && made.loud > 0.25 && made.loud < 0.45, `silent first, then the tone: ${JSON.stringify(made)}`);
  assert(Math.abs(made.length - 1) < 0.1, `the browser plays it: ${made.length}`);
});
await test('Startup scene: saved from the menu, new files start from it, the factory one comes back', async () => {
  await js("(() => { const a = window.__my3d; a.op('wm.read_factory_settings'); a.replaceDocument(a.startupText(), true); a.doc.objects[0].name = 'Mine'; a.op('wm.save_homefile'); a.replaceDocument(a.startupText(), true); })()");
  eq(await doc('doc.objects[0].name'), 'Mine', 'from the saved one');
  await js("(() => { const a = window.__my3d; a.op('wm.read_factory_settings'); a.replaceDocument(a.startupText(), true); a.fileSaved(); })()");
  assert((await doc('doc.objects[0].name')) !== 'Mine', 'the factory scene');
});
await test('Sequencer: strips made from the menu, a real drag moves one, K cuts, the preview shows it', async () => {
  await click('ws-video');
  await frame();
  await sleep(100);
  const api = "window.__my3d.editorsOf('sequencer')[0].api";
  await click('menu-seq-add');
  await click('seq-add-COLOR');
  await frame();
  eq(await doc('doc.sequence.strips.length'), 1, 'a colour strip');
  await js(`${api}.selected().color = [1, 0, 0]; ${api}.selected().length = 40; window.__my3d.touch();`);
  await js('window.__my3d.setFrame(10)');
  await frame();
  await sleep(100);
  const centre = () => js(`(() => { const c = ${api}.preview; ${api}.drawPreview(); const d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data; return [d[0], d[1], d[2]]; })()`);
  eq(await centre(), [255, 0, 0], 'the preview shows the strip');
  const box = await rect(tid('seq-timeline'));
  const x0 = await js(`${api}.toX(window.__my3d.doc.sequence.strips[0].start + 5)`);
  const y = box.y + box.h - 12;
  await cdp.drag([box.x + x0, y], [box.x + x0 + 80, y], 5);
  await frame();
  assert(await doc('doc.sequence.strips[0].start') > 5, 'the drag moved it');
  await js('window.__my3d.setFrame(window.__my3d.doc.sequence.strips[0].start + 10)');
  await moveTo(box.cx, box.cy);
  await press('k');
  await frame();
  eq(await doc('doc.sequence.strips.length'), 2, 'K cut it');
  eq(await centre(), [255, 0, 0], 'the cut changes nothing on screen');
  await click('menu-seq-add');
  await click('seq-add-TEXT');
  await frame();
  await cdp.screenshot(path.join(shots, 'sequencer.png'));
  await press('z', { ctrl: true });
  await frame();
  eq(await doc('doc.sequence.strips.length'), 2, 'undo');
});
await test('Sequencer exports a real MP4 video', async () => {
  await click('ws-video');
  await frame();
  const info = await js(`(async () => {
    const a = window.__my3d;
    const { addStrip, createStrip } = await import('/src/core/sequencer.js');
    addStrip(a.doc.sequence, createStrip('COLOR', { color: [0, 1, 0], start: 1, length: 8 }));
    a.doc.render.width = 64; a.doc.render.height = 36; a.doc.render.percent = 100;
    const { blob } = await a.exportSequenceVideo();
    const head = new Uint8Array(await blob.slice(4, 8).arrayBuffer());
    return { size: blob.size, type: blob.type, head: [...head] };
  })()`);
  assert(info.size > 100, `${info.size} bytes`);
  eq(info.type, 'video/mp4', 'type');
  eq(String.fromCharCode(...info.head), 'ftyp', 'the MP4 signature');
});
await test('Clip Editor: a click adds a marker, Track follows it through the pictures, Solve fills the scene', async () => {
  await click('ws-tracking');
  await frame();
  await sleep(80);
  await js(`(async () => {
    const a = window.__my3d;
    const { createImageBuffer, encodePNGDataUrl, paintDabImage } = await import('/src/core/paint.js');
    const frames = [];
    for (let f = 0; f < 8; f++) {
      const image = createImageBuffer(120, 90, [0.1, 0.1, 0.12, 1]);
      paintDabImage(image, (30 + f * 4) / 120, 1 - 40 / 90, { radius: 6, color: [1, 1, 0.8], strength: 1 });
      paintDabImage(image, (34 + f * 4) / 120, 1 - 43 / 90, { radius: 3, color: [0.2, 0.3, 1], strength: 1 });
      frames.push({ dataUrl: encodePNGDataUrl(image) });
    }
    a.doc.clips = [{ id: 'clipT', name: 'Dots', kind: 'IMAGES', frames, width: 120, height: 90, fps: 24, start: 1, tracks: [] }];
    a.setFrame(1);
  })()`);
  await frame();
  await sleep(200);
  const pos = await js(`(() => { const c = document.querySelector('[data-testid=clip-canvas]'); const r = c.getBoundingClientRect(); const s = Math.min(r.width / c.width, r.height / c.height); return { x: r.left + (r.width - c.width * s) / 2 + 30 * s, y: r.top + (r.height - c.height * s) / 2 + 40 * s }; })()`);
  await cdp.click(pos.x, pos.y);
  await frame();
  eq(await doc('doc.clips[0].tracks.length'), 1, 'a marker');
  assert(!/\bnull\b/.test(await js('document.body.innerText')), 'an unsolved clip prints nothing in place of its error');
  await click('clip-track-forward');
  await sleep(600);
  await frame();
  const pts = await doc('doc.clips[0].tracks[0].points');
  eq(Object.keys(pts).length, 8, 'every frame');
  assert(Math.abs(pts[7][0] - 58) < 2, `it followed: ${pts[7]}`);
  await cdp.screenshot(path.join(shots, 'clip.png'));
  // A solve needs depth: synthetic tracks stand in for a real shot.
  await js(`(() => { const a = window.__my3d; const SHAPE = [[1,1,1],[-1,1,1],[1,-1,1],[-1,-1,1],[1,1,-1],[-1,1,-1],[1,-1,-1],[-1,-1,-1]]; a.doc.clips[0].tracks = SHAPE.map(([x,y,z], i) => { const points = {}; for (let f = 0; f < 8; f++) { const k = f * 0.07; const [x1, z1] = [Math.cos(k) * x + Math.sin(k) * z, -Math.sin(k) * x + Math.cos(k) * z]; points[f] = [60 + x1 * 16, 45 - (Math.cos(0.4) * y - Math.sin(0.4) * z1) * 16]; } return { id: 't' + i, name: 'T' + i, points, score: 1 }; }); a.touch(); })()`);
  await frame();
  const before = await doc('doc.objects.length');
  await click('clip-solve');
  await frame();
  await sleep(80);
  eq(await doc('doc.objects.length'), before + 9, 'eight points and a camera');
  assert(await exists('clip-solve-error'), 'the error is shown');
});
await test('camera view: frame, shift, guides and a background picture', async () => {
  const at = () => js("(() => { const f = document.querySelector('[data-testid=cam-frame]'); const r = f.getBoundingClientRect(); const v = f.parentElement.getBoundingClientRect(); return { shown: getComputedStyle(f).display !== 'none', w: r.width, h: r.height, vw: v.width, vh: v.height, cx: r.x + r.width / 2 - v.x }; })()");
  const pixel = (x, y) => js(`(() => { const c = document.querySelector('[data-testid=gl-canvas]'); const g = document.createElement('canvas'); g.width = c.width; g.height = c.height; const k = g.getContext('2d'); k.drawImage(c, 0, 0); return [...k.getImageData(c.width * ${x}, c.height * ${y}, 1, 1).data]; })()`);
  assert(!(await at()).shown, 'no frame outside the camera view');
  await click('nav-camera');
  await frame();
  const f = await at();
  assert(f.shown && f.w <= f.vw && f.h <= f.vh, 'the frame lies in the view');
  const shape = await doc('doc.render.width / doc.render.height');
  assert(Math.abs(f.w / f.h - shape) < 0.02, 'the frame has the shape of the picture');
  assert(Math.abs(f.cx - f.vw / 2) < 1, 'and stands in the middle');
  await js("(() => { const a = window.__my3d; a.doc.activeId = a.doc.activeCamera; a.doc.selected = [a.doc.activeCamera]; a.changed('test', true); })()");
  // The Properties editor shows the camera's tabs once it has been drawn again.
  await frame();
  await click('tab-data');
  await waitFor(() => js("document.querySelector('[data-testid=tab-data]')?.classList.contains('on')"), 3000);
  await js("(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 64, 18); g.fillStyle = '#00ff00'; g.fillRect(0, 18, 64, 18); const a = window.__my3d; a.doc.images.push({ id: 'bgimg', name: 'plate', dataUrl: c.toDataURL() }); return a.op('view3d.background_image_add', { of: 'bgimg' }); })()");
  await js("(() => { const a = window.__my3d; Object.assign(a.doc.objects.find((o) => o.id === a.doc.activeCamera).data.backgrounds[0], { alpha: 1, depth: 'FRONT' }); a.changed('test', true); })()");
  await sleep(300);
  await frame();
  assert(await exists('background-0'), 'the panel lists it');
  const [top, low] = [await pixel(0.5, 0.35), await pixel(0.5, 0.65)];
  assert(top[0] > 240 && top[1] < 20 && low[1] > 240 && low[0] < 20, `the picture is the right way up and unchanged: ${top} ${low}`);
  const side = await js("(() => { const a = window.__my3d; const d = a.doc.objects.find((o) => o.id === a.doc.activeCamera).data; d.backgrounds[0].depth = 'BACK'; d.guides = ['THIRDS']; d.shiftX = 0.1; a.changed('test', true); return true; })()");
  assert(side, 'set');
  await frame();
  assert(await js("document.querySelector('[data-testid=cam-frame] path').getAttribute('d').length > 10"), 'guides');
  await cdp.screenshot(path.join(shots, 'camera-view.png'));
  await js("(() => { const a = window.__my3d; const d = a.doc.objects.find((o) => o.id === a.doc.activeCamera).data; d.kind = 'PANO'; a.changed('test', true); })()");
  await frame();
  assert(await exists('prop-panorama') && await exists('prop-latitudeMin'), 'panorama settings');
  await op('view3d.background_image_remove');
  await frame();
  assert(!(await exists('background-0')), 'removed');
  await click('nav-camera');
  await frame();
  assert(!(await at()).shown, 'and the frame goes with the view');
});
await test('OSL: the node\'s sockets come from its source, and a typo shows an error instead of breaking', async () => {
  await click('ws-shading');
  await frame();
  await click('tab-material');
  await sleep(50);
  await op('material.use_nodes');
  await frame();
  await sleep(80);
  await js("window.__my3d.editorsOf('nodes')[0].api.addNode('SCRIPT_OSL', { x: -200, y: 300 })");
  await frame();
  assert(await exists('socket-SCRIPT_OSL-out-Color'), 'a socket from the source');
  assert(await exists('socket-SCRIPT_OSL-in-Scale'), 'a parameter');
  const edit = (text) => js(`(() => { const a = document.querySelector('[data-testid=osl-source]'); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await edit('shader Two(float Amount = 1, output float Out = 0) { Out = Amount * 2; }');
  await frame();
  await sleep(60);
  assert(await exists('socket-SCRIPT_OSL-in-Amount'), 'new sockets');
  await edit('shader broken( {');
  await frame();
  await sleep(60);
  assert(await exists('osl-error'), 'the error shows');
  // Closures, text and a text of the document.
  await js("window.__my3d.doc.texts.push({ id: 'txtosl', name: 'glow.osl', body: 'shader Glow(string Layer = \"Col\", closure color Below = 0, output closure color Out = 0) { Out = Below + emission(); }' })");
  await js("window.__my3d.editorsOf('nodes')[0].update?.()");
  await edit('shader Any(output closure color Out = 0) { Out = diffuse(N); }');
  await frame();
  await sleep(60);
  assert(!(await exists('osl-error')), 'the error is gone');
  await js("(() => { const s = document.querySelector('[data-testid=osl-text]'); s.value = 'txtosl'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  await sleep(60);
  assert(await exists('socket-SCRIPT_OSL-in-Below'), 'a closure socket from the text');
  assert(await exists('node-SCRIPT_OSL-Layer'), 'a field for text');
  assert(await exists('osl-update'), 'the button that reads the text again');
});

await test('node editor: settings, ramp, mute, fold, frames, reroutes and cutting links, by mouse and keys', async () => {
  await click('ws-shading');
  await op('material.use_nodes');
  await frame();
  const ed = "window.__my3d.editorsOf('nodes')[0].api";
  await js(`${ed}.addNode('COLOR_RAMP', { x: -400, y: 0 }); ${ed}.addNode('TEX_NOISE', { x: -700, y: 0 })`);
  await js(`(() => { const g = ${ed}.current().graph; g.links.push({ from: g.nodes.find((n) => n.type === 'TEX_NOISE').id, out: 'Fac', to: g.nodes.find((n) => n.type === 'COLOR_RAMP').id, in: 'Fac' }, { from: g.nodes.find((n) => n.type === 'COLOR_RAMP').id, out: 'Color', to: g.nodes.find((n) => n.type === 'BSDF_PRINCIPLED').id, in: 'Base Color' }); window.__my3d.app?.changed?.('Link', true); })()`);
  await js(`${ed}.frameAll()`);
  await sleep(150);
  const node = (type, expr = 'n') => js(`(() => { const g = ${ed}.current().graph; const n = g.nodes.find((x) => x.type === '${type}'); return ${expr}; })()`);
  // the ramp
  await click('ramp-add');
  eq(await node('COLOR_RAMP', 'n.values.stops.length'), 3, 'a stop was added');
  await click('ramp-flip');
  assert((await node('COLOR_RAMP', 'n.values.stops[0].color[0]')) > 0.9, 'light to dark now');
  await click('ramp-remove');
  eq(await node('COLOR_RAMP', 'n.values.stops.length'), 2, 'and one taken out');
  // which sockets there are follows the settings
  await js("(() => { const s = document.querySelector('[data-testid=node-TEX_NOISE-noise_dimensions]'); s.value = '4D'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  assert(await exists('socket-TEX_NOISE-in-W'), 'four dimensions need a W');
  // select by a press on the head, mute and fold by keys
  const head = async (type) => { const r = await rect(`[data-testid="node-${type}"] .node-head`); await cdp.click(r.cx, r.cy); await frame(); return r; };
  await head('COLOR_RAMP');
  await press('m');
  eq(await node('COLOR_RAMP', 'Boolean(n.muted)'), true, 'M mutes');
  await press('m');
  eq(await node('COLOR_RAMP', 'Boolean(n.muted)'), false, 'and again unmutes');
  await press('h');
  assert((await rect(tid('node-COLOR_RAMP'))).h < 40, 'H folds');
  await press('h');
  // links: across the first one
  const middle = async () => { const [a, b] = [await rect(tid('socket-TEX_NOISE-out-Fac')), await rect(tid('socket-COLOR_RAMP-in-Fac'))]; return [(a.cx + b.cx) / 2, (a.cy + b.cy) / 2]; };
  const stroke = async (modifiers, aside = 0) => {
    const [x0, y] = await middle();
    const x = x0 + aside * ((await rect(tid('socket-COLOR_RAMP-in-Fac'))).cx - (await rect(tid('socket-TEX_NOISE-out-Fac'))).cx);
    const at = (dy) => ({ x, y: y + dy, modifiers });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(-40) });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at(-40), button: 'right', buttons: 2, clickCount: 1 });
    for (const dy of [-20, 0, 20, 40]) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at(dy), button: 'right', buttons: 2 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at(40), button: 'right', clickCount: 1 });
    await frame();
  };
  await stroke(8);
  eq(await node('REROUTE', 'n?.values.type'), 'VALUE', 'Shift and the right button put a reroute in');
  eq(await node('REROUTE', 'g.links.filter((l) => l.from === n.id || l.to === n.id).length'), 2, 'joined both ways');
  const before = await node('COLOR_RAMP', 'g.links.length');
  await stroke(2, 0.25);
  assert((await node('COLOR_RAMP', 'g.links.length')) < before, 'Ctrl and the right button cut');
  assert(!(await js("Boolean(document.querySelector('.menu'))")), 'and no menu opens');
  // a frame round the selected, its label, and out again
  await head('TEX_NOISE');
  await press('j', { ctrl: true });
  eq(await node('FRAME', 'g.nodes.filter((x) => x.frame === n.id).length'), 1, 'the node is in the frame');
  await press('F2');
  await js("(() => { const i = document.querySelector('[data-testid=node-label]'); i.value = 'Rocks'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()");
  eq(await node('FRAME', 'n.label'), 'Rocks', 'it is named');
  const x0 = await node('TEX_NOISE', 'n.x');
  const f = await rect('.frame-head');
  await cdp.drag([f.cx, f.cy], [f.cx - 50, f.cy + 10]);
  assert((await node('TEX_NOISE', 'n.x')) < x0 - 20, 'the frame takes its nodes along');
  await head('TEX_NOISE');
  await press('p', { alt: true });
  eq(await node('TEX_NOISE', 'n.frame ?? null'), null, 'Alt+P takes it out');
  const count = await node('TEX_NOISE', 'g.nodes.length');
  await press('d', { shift: true });
  eq(await node('TEX_NOISE', 'g.nodes.length'), count + 1, 'Shift+D doubles it');
});
await test('node editor: an add-on\'s kind of tree is offered, made, filled from its categories and drives the scene', async () => {
  await click('ws-shading');
  await js("import('/src/core/addons.js').then((m) => m.enableAddon(window.__my3d.ctx, m.BUILTIN_ADDONS.find((a) => a.id === 'node_number_tree')))");
  await js('window.__my3d.invalidate()');
  await frame();
  await sleep(100);
  await js("(() => { const s = document.querySelector('[data-testid=node-tree]'); s.value = 'NumberTreeType'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  await click('node-use');
  await frame();
  await sleep(100);
  eq(await js("window.__my3d.doc.nodeGroups.filter((g) => g.graph.kind === 'NumberTreeType').length"), 1, 'a tree of the kind');
  assert(await exists('node-custom-tree'), 'the tree to show is chosen in the header');
  const ed = "window.__my3d.editorsOf('nodes')[0].api";
  await js(`${ed}.addNode('NumberValueNode', { x: 0, y: 0 })`);
  await js(`${ed}.addNode('NumberObjectNode', { x: 320, y: 0 })`);
  await frame();
  await sleep(100);
  assert(await exists('node-NumberValueNode') && await exists('node-NumberObjectNode'), 'both nodes are drawn');
  eq(await js("getComputedStyle(document.querySelector('[data-testid=socket-NumberValueNode-out-Value]')).backgroundColor"), 'rgb(255, 153, 51)', 'the socket has the colour its add-on gave');
  assert(await js("Boolean(document.querySelector('[data-id] [data-testid=node-NumberValueNode-value]'))"), 'what draw_buttons drew is in the node');
  await cdp.screenshot(path.join(shots, 'custom-node-tree.png'));
  await js(`(() => { const g = ${ed}.current().graph; const [v, o] = g.nodes; g.links.push({ from: v.id, out: 'Value', to: o.id, in: 'Value' }); v.values.value = 2; window.__my3d.changed('Link'); })()`);
  await frame();
  eq(await js("window.__my3d.doc.objects.find((o) => o.name === 'Cube').scale"), [2, 2, 2], 'the tree set the cube\'s size');
  await js("import('/src/core/addons.js').then((m) => m.disableAddon('node_number_tree'))");
  await js("(() => { const s = document.querySelector('[data-testid=node-tree]'); s.value = 'SHADER'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
});
await test('node editor: a light has a tree of its own, and an object a colour and properties', async () => {
  await click('ws-shading');
  await js("(() => { const d = window.__my3d.doc; const l = d.objects.find((o) => o.type === 'LIGHT'); d.activeId = l.id; d.selected = [l.id]; })()");
  await op('light.use_nodes');
  await js("(() => { const s = document.querySelector('[data-testid=node-tree]'); s.value = 'LIGHT'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  assert(await exists('node-OUTPUT_LIGHT'), 'the tree shows');
  await js("(() => { const d = window.__my3d.doc; const m = d.objects.find((o) => o.type === 'MESH'); d.activeId = m.id; d.selected = [m.id]; const s = document.querySelector('[data-testid=node-tree]'); s.value = 'SHADER'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await click('tab-object');
  await sleep(80);
  await js("document.querySelector('[data-panel=ob-props].closed .panel-head')?.click()");
  await js("(() => { const i = document.querySelector('[data-testid=custom-name]'); i.value = 'wear'; i.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await js("document.querySelector('[data-testid=custom-add]').click()");
  eq(await doc('active.customProps.wear'), 1, 'a property of its own');
});

// ───────────────────────── the start screen and the samples

/** Cards slide to new places over a moment; measuring in the middle of that sees them overlap. */
const boardSettled = async () => {
  await waitFor(() => js("(() => { const b = document.querySelector('[data-testid=start-board]'); return b.getAnimations({ subtree: true }).length === 0 && document.querySelectorAll('[data-testid=start-card-samples] .sample-card').length > 0; })()"), 6000, 50);
  await sleep(120);
  await waitFor(() => js("document.querySelector('[data-testid=start-board]').getAnimations({ subtree: true }).length === 0"), 6000, 50);
};
await test('Start screen: eight cards as MyUMLMaker lays them out, tools, banner and footer; the Start button in the top bar shows and hides it', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(150);
  assert(await js("document.querySelector('[data-testid=start-screen]').style.display !== 'none'"), 'visible');
  for (const id of ['start-card-hero', 'start-card-actions', 'start-card-recent', 'start-card-templates', 'start-card-samples', 'start-card-theme', 'start-card-background', 'start-card-change', 'start-footer', 'start-banner', 'start-guide', 'start-tutorial-doc', 'start-tutorial-video', 'start-help', 'start-tutorial', 'start-arrange', 'start-settings', 'start-option', 'start-import', 'start-action-open', 'start-folders-empty', 'start-theme-settings', 'start-bg-next', 'start-interval', 'bg-cards']) assert(await exists(id), id);
  eq(await js("document.querySelectorAll('[data-testid^=start-template-]').length"), 10, 'ten templates');
  assert((await js("document.querySelector('[data-testid=start-author]').textContent")).includes('SHKWON(knix008@naver.com)'), 'the author');
  assert(await js("document.querySelector('[data-testid=start-tutorial]').classList.contains('primary')"), 'Start Tutorial is the main button');
  eq(await js("document.querySelectorAll('[data-bg-card]').length"), 30, 'ten 3D scenes and twenty drawn backgrounds');
  // Shortcuts and Recent side by side, New under them, the samples under New.
  await boardSettled();
  const box = (id) => js(`(() => { const r = document.querySelector('[data-testid=start-card-${id}]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, b: r.bottom }; })()`);
  const [actionsBox, recentBox, templatesBox, samplesBox] = [await box('actions'), await box('recent'), await box('templates'), await box('samples')];
  assert(Math.abs(actionsBox.y - recentBox.y) < 2 && recentBox.x > actionsBox.x + actionsBox.w - 2, 'Shortcuts and Recent side by side');
  assert(actionsBox.w > recentBox.w * 1.8, 'Shortcuts takes two columns');
  assert(templatesBox.y >= Math.max(actionsBox.b, recentBox.b) && samplesBox.y >= templatesBox.b && samplesBox.y - templatesBox.b < 60, 'New, then the samples');
  assert(await js("document.querySelectorAll('[data-start-theme]').length") >= 4, 'themes to pick from');
  assert(await js("document.querySelector('[data-testid=start-toggle]').classList.contains('active')"), 'the button is pressed');
  // Nothing sticks out sideways, and every fixed row of buttons is whole.
  eq(await js("(() => { const s = document.querySelector('.start-scroll'); return s.scrollWidth <= s.clientWidth; })()"), true, 'no sideways scroll');
  await cdp.screenshot(path.join(shots, 'start-screen.png'));
  await click('start-toggle');
  await frame();
  eq(await js("document.querySelector('[data-testid=start-screen]').style.display"), 'none', 'the toggle hides it');
  eq(await js("document.querySelector('[data-testid=start-toggle]').classList.contains('active')"), false, 'not pressed');
  await click('start-toggle');
  await frame();
  assert(await js("document.querySelector('[data-testid=start-screen]').style.display !== 'none'"), 'and shows it');
  await click('start-toggle');
});
await test('Start screen: keys do not reach the hidden view, and each background really draws', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(100);
  const count = await doc('doc.objects.length');
  await press('x');
  await frame();
  eq(await doc('doc.objects.length'), count, 'X deleted nothing');
  const kinds = await js("[...document.querySelectorAll('[data-bg-card]')].map((b) => b.dataset.bgCard)");
  for (const kind of kinds) {
    await click2bg(kind);
    await waitFor(() => js(`(() => { const c = document.querySelector('[data-testid=start-canvas]'); return c.dataset.kind === '${kind}' && (c.__background.ready ?? true); })()`), 20000, 40);
    await sleep(70);
    // A 3D scene is drawn and copied at once: its canvas is empty again after the page was shown.
    const n = await js(`(() => { const c = document.querySelector('[data-testid=start-canvas]'); c.__background.draw?.(); const o = document.createElement('canvas'); o.width = 480; o.height = 270; const g = o.getContext('2d'); g.drawImage(c, 0, 0, 480, 270); const d = g.getImageData(0, 0, 480, 270).data; const set = new Set(); for (let i = 0; i < d.length; i += 4 * 97) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return set.size; })()`);
    assert(n > 2, `${kind} shows only ${n} colours`);
  }
  eq(await js("window.__my3d.settings.startBg"), kinds.at(-1), 'the choice is remembered');
  await js('window.__my3d.hideStart()');
});
await test('Start screen: a card moves by its handle, with a ghost and an outline; it resizes by its corner; Auto Arrange puts them back', async () => {
  await js('window.__my3d.settings.startLayout = null; window.__my3d.showStart();');
  await frame();
  await boardSettled();
  const read = () => js("(() => { const out = {}; for (const el of document.querySelectorAll('.start-board > [data-card]')) { const r = el.getBoundingClientRect(); out[el.dataset.card] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; } return out; })()");
  const before = await read();
  eq(Object.keys(before).length, 8, 'eight cards');
  assert(before.hero.y < before.actions.y && before.actions.y === before.recent.y && before.recent.y < before.templates.y && before.templates.y < before.samples.y && before.samples.y < before.theme.y, 'in order, top to bottom');
  // No two cards overlap.
  const clear = (l) => { const c = Object.values(l); return c.every((a, i) => c.every((b, j) => i === j || a.y + a.h <= b.y || b.y + b.h <= a.y || a.x + a.w <= b.x || b.x + b.w <= a.x)); };
  assert(clear(before), 'no overlap');
  // Narrow the New card to one column by its corner.
  const corner = await js("(() => { const r = document.querySelector('[data-card-resize=templates]').getBoundingClientRect(); return { x: r.x + 8, y: r.y + 8 }; })()");
  await cdp.drag([corner.x, corner.y], [before.templates.x + before.templates.w * 0.33, corner.y], 6);
  await frame();
  await boardSettled();
  const narrow = await read();
  assert(narrow.templates.w < before.templates.w * 0.5, `narrower: ${narrow.templates.w}`);
  assert(clear(narrow), 'no overlap after a resize');
  // Move it with the handle: while dragging there is one ghost and an outline; after it the card is elsewhere.
  const handle = await js("(() => { const r = document.querySelector('[data-card-handle=templates]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await cdp.drag([handle.x, handle.y], [handle.x + narrow.templates.w + 20, handle.y], 6);
  await frame();
  await boardSettled();
  const moved = await read();
  assert(moved.templates.x > narrow.templates.x + 100, `moved: ${JSON.stringify(moved.templates)}`);
  assert(clear(moved), 'no overlap after a move');
  eq(await js("document.querySelectorAll('.start-ghost, .card-drop-outline').length"), 0, 'the ghost and outline are gone');
  eq(await js('window.__my3d.settings.startLayout.version'), 2, 'the arrangement is remembered');
  await click('start-arrange');
  await frame();
  await boardSettled();
  eq(await read(), before, 'back to the default');
  await js('window.__my3d.hideStart()');
});
await test('Start screen: card opacity and speed change by their steppers; a theme tile applies the theme', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(120);
  await js("document.querySelector('[data-step=\"start-opacity:down\"]').click()");
  eq(await js('window.__my3d.settings.startCardOpacity'), 80, 'one step down');
  eq(await js("document.querySelector('[data-testid=start-screen]').style.getPropertyValue('--start-card-alpha')"), '80%', 'the cards follow');
  await js("document.querySelector('[data-step=\"start-speed:up\"]').click()");
  eq(await js('window.__my3d.settings.startBgSpeed'), 110, 'faster');
  const theme = await js('window.__my3d.settings.theme');
  const other = await js(`[...document.querySelectorAll('[data-start-theme]')].map((b) => b.dataset.startTheme).find((id) => id !== ${JSON.stringify(theme)})`);
  await js(`document.querySelector('[data-start-theme=${other}]').click()`);
  eq(await js('window.__my3d.settings.theme'), other, 'the theme');
  assert(await js(`document.querySelector('[data-start-theme=${other}]').classList.contains('on')`), 'marked');
  await js(`document.querySelector('[data-start-theme=${theme}]').click()`);
  await js("window.__my3d.settings.startCardOpacity = 85; window.__my3d.settings.startBgSpeed = 100; window.__my3d.hideStart();");
});
await test('Samples: at least 40 in their section on the start screen, grouped by the three levels with their counts; no gaps; a click opens one', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  const count = () => js("document.querySelectorAll('[data-testid=start-card-samples] .sample-card').length");
  await waitFor(async () => (await count()) > 0, 4000);
  const all = await count();
  assert(all >= 40, `${all} samples`);
  await sleep(250);
  // Each level is a group with its heading and count, and every group fills its rows at the usual width.
  for (const level of ['beginner', 'intermediate', 'advanced']) {
    const group = `[data-testid=sample-group-${level}]`;
    const n = await js(`document.querySelectorAll('${group} .sample-card').length`);
    assert(n > 0 && n < all, `${level}: ${n}`);
    eq(await js(`document.querySelector('${group} .sample-count').textContent`), String(n), `${level}: the count`);
    eq(await js(`(() => { const g = document.querySelector('${group} .sample-tiles'); return g.children.length % getComputedStyle(g).gridTemplateColumns.split(' ').length; })()`), 0, `${level}: rows filled`);
    eq(await js(`[...document.querySelectorAll('${group} .sample-card')].filter((c) => /span/.test(c.style.gridColumn)).length`), 0, `${level}: none stretched`);
  }
  await click('sample-snowman');
  await waitFor(() => js("window.__my3d.doc.name === 'Snowman'"), 20000); // the file comes from the dev server
  await frame();
  eq(await js("document.querySelector('[data-testid=start-screen]').style.display"), 'none', 'the start screen closes');
  eq(await doc("doc.objects.some((o) => o.name === 'Nose')"), true, 'the sample is there');
  eq(await js('window.__my3d.projectPath'), null, 'saving asks where: a sample is not overwritten');
  assert((await js("document.querySelector('[data-testid=status-msg]').textContent")).length > 3, 'it says what to try');
});
await test('Print: the button beside File and the File menu open the print window, which lays out what is seen', async () => {
  const [file, print, edit] = [await rect(tid('menu-file')), await rect(tid('print')), await rect(tid('menu-edit'))];
  assert(file.x + file.w <= print.x && print.x + print.w <= edit.x, 'right of File');
  assert(Math.abs(file.cy - print.cy) < 0.6 && file.h === print.h, 'level with it');
  // The window that would open is a page inside this one here, which the test can look into.
  await js(`window.__open = window.open; window.open = (url) => { const f = document.createElement('iframe'); f.id = 'print-frame'; f.src = url; Object.assign(f.style, { position: 'fixed', inset: '0', width: '1240px', height: '860px', zIndex: 999, border: 0 }); document.getElementById('print-frame')?.remove(); document.body.append(f); window.__printUrl = url; return f.contentWindow; }`);
  const inside = (expression) => js(`document.getElementById('print-frame').contentWindow.eval(${JSON.stringify(expression)})`);
  const made = () => waitFor(() => inside('Boolean(window.__print) && !window.__print.state.making && window.__print.state.pages.length > 0'), 30000);
  const id = (name) => `document.querySelector('[data-testid="${name}"]')`;
  const set = (name, index) => inside(`(() => { const s = ${id(name)}; s.selectedIndex = ${index}; s.dispatchEvent(new Event('change')); })()`);
  try {
    await click('print');
    await made();
    eq(await inside('window.__print.state.sources.map((s) => s.id).slice(0, 3)'), ['window', 'view-1', 'editor-view3d-1'], 'what there is to print');
    // The picture is of the program: many colours, and as wide as the window.
    eq(await inside("window.__print.state.pictures.get('window').width"), 1600, 'the whole window');
    const colours = await inside(`(async () => { const im = new Image(); im.src = window.__print.state.pictures.get('window').url; await im.decode(); const c = document.createElement('canvas'); c.width = 80; c.height = 48; const g = c.getContext('2d'); g.drawImage(im, 0, 0, 80, 48); const d = g.getImageData(0, 0, 80, 48).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add((d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3)); return s.size; })()`);
    assert(colours > 20, `a picture of the window: ${colours}`);
    await inside(`${id('print-source-view-1')}.click()`);
    await made();
    eq(await inside('window.__print.sheets()'), 2, 'a page for each');
    // Every tab fits, with its controls in line.
    for (const tab of ['general', 'page', 'lines']) {
      await inside(`${id(`print-tab-${tab}`)}.click()`);
      eq(await inside("(() => { const p = document.querySelector('.panel'); return [p.scrollHeight - p.clientHeight, p.scrollWidth - p.clientWidth]; })()"), [0, 0], `${tab} needs no scrolling`);
      const lefts = await inside("[...new Set([...document.querySelectorAll('.row .control > :first-child')].map((e) => Math.round(e.getBoundingClientRect().left)))]");
      eq(lefts.length, 1, `${tab}: the controls start on one line (${lefts})`);
    }
    const tops = await inside("[...document.querySelectorAll('.foot .btn')].map((b) => { const r = b.getBoundingClientRect(); return [r.top, r.height].join(); })");
    eq(new Set(tops).size, 1, 'the buttons below are level');
    await inside(`${id('print-tab-page')}.click()`);
    await set('print-per-sheet', 1);
    await made();
    eq(await inside('window.__print.sheets()'), 1, 'two on a sheet');
    await inside(`${id('print-tab-general')}.click()`);
    await set('print-mode', 4);
    await inside(`(() => { const i = ${id('print-range')}; i.value = '9-4'; i.dispatchEvent(new Event('input')); })()`);
    eq(await inside(`[${id('print-range')}.className, ${id('print-go')}.disabled]`), ['bad', true], 'a range that makes no sense');
    await inside(`(() => { const i = ${id('print-range')}; i.value = '2'; i.dispatchEvent(new Event('input')); })()`);
    eq(await inside(`[${id('print-range')}.className, ${id('print-go')}.disabled, window.__print.chosen()]`), ['', false, [2]], 'one that does');
    await js("document.getElementById('print-frame').remove()");
    // The File menu, and the start screen: only the window is seen there.
    const first = await js('window.__printUrl');
    await menu('menu-file', 'menu-print');
    await made();
    assert(await js('window.__printUrl') !== first, 'asked again');
    await js("document.getElementById('print-frame').remove(); window.__my3d.showStart()");
    await sleep(300);
    eq(await js('window.__my3d.printSources().map((s) => s.id)'), ['window'], 'on the start screen');
    await js('window.__my3d.hideStart()');
    // The documents: the same window, by themselves.
    await js("void window.open('./print.html?doc=Tutorial.en.html')");
    await made();
    assert(await inside('window.__print.sheets()') >= 5, 'the tutorial course');
    eq(await inside('window.__print.state.cut'), [], 'nothing cut off');
    await set('print-chapter', 2);
    await made();
    const part = await inside('window.__print.sheets()');
    assert(part >= 1 && part < 5, `one part of it: ${part}`);
  } finally {
    await js("document.getElementById('print-frame')?.remove(); window.open = window.__open;");
  }
});
await test('Print: on Windows the button sends the sheets straight to the chosen printer; one that writes a file asks where', async () => {
  // The desktop program is played by a few lines here: nothing reaches a printer. The frame is not looked into before it has loaded:
  // its first, empty window would be kept, and those lines would not run in it.
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.pathname.endsWith('/print.html')) {
    window.__calls = [];
    window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'print' }, currentWebview: { label: 'print' } }, invoke: async (c, a) => {
      if (c === 'print_list') return [{ name: 'Alpha', isDefault: false, fileOutput: false }, { name: 'Beta', isDefault: true, fileOutput: false }, { name: 'To PDF', isDefault: false, fileOutput: true }];
      const root = document.getElementById('print-root');
      window.__calls.push([c, a, root ? root.shadowRoot.querySelectorAll('.sheet').length : 0]);
      if (c === 'plugin:dialog|save') return 'C:/out/guide.pdf';
      if (c === 'print_sheets' && a.job.printer === 'Alpha') throw 'unavailable';
      return null;
    } };
    window.print = () => window.__calls.push(['dialog']);
  }` });
  const inside = (expression) => js(`document.getElementById('print-frame').contentWindow.eval(${JSON.stringify(expression)})`);
  const made = () => waitFor(() => inside('Boolean(window.__print) && !window.__print.state.making && window.__print.state.pages.length > 0'), 30000);
  const calls = () => inside("window.__calls.filter(([c]) => c === 'print_sheets' || c === 'print_pdf' || c === 'dialog' || c.includes('save'))");
  const note = () => inside("document.querySelector('[data-testid=print-note]').textContent");
  const go = async (n) => { await inside("document.querySelector('[data-testid=print-go]').click()"); await waitFor(async () => (await calls()).length === n && !(await inside('window.__print.state.busy')), 8000); };
  try {
    await js("new Promise((done) => { window.__my3d.saveSettings(); const f = document.createElement('iframe'); f.id = 'print-frame'; f.src = './print.html?doc=Tutorial.en.html'; Object.assign(f.style, { position: 'fixed', inset: '0', width: '1240px', height: '860px', zIndex: 999, border: 0 }); f.onload = () => done(); document.body.append(f); })");
    await made();
    await waitFor(() => inside("document.querySelector('[data-testid=print-printer]')?.value === 'Beta (default)'"), 5000).catch(async () => { throw new Error(`the printers: ${await inside("JSON.stringify([document.querySelector('[data-testid=print-panel]').textContent.slice(0, 160), window.__print.state.printers])")}`); });
    await inside("window.__print.state.copies = 3; window.__print.change({ duplex: 'long', color: false, landscape: true, collate: false })");
    await made();
    await go(1);
    const [name, { job }, sheets] = (await calls())[0];
    eq([name, job], ['print_sheets', { printer: 'Beta', copies: 3, collate: false, color: false, duplex: 'long', widthMm: 297, heightMm: 210 }], 'the job, at once and with no dialog');
    eq(sheets, await inside('window.__print.sheets()'), 'every sheet is on the page that is printed');
    assert((await note()).includes('Beta'), 'it says where it went');
    eq(await inside("document.getElementById('print-root')"), null, 'and is gone after');
    await inside("window.__print.change({ printer: 'Alpha' })");
    await made();
    await go(2);
    assert(/not available/.test(await note()), `a printer that is off: ${await note()}`);
    await inside("window.__print.change({ printer: 'To PDF' })");
    await made();
    await go(4);
    const [saved, pdf] = (await calls()).slice(2);
    eq([saved[0], pdf[0], pdf[1].path], ['plugin:dialog|save', 'print_pdf', 'C:/out/guide.pdf'], 'a printer that writes a file');
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await js("document.getElementById('print-frame')?.remove()");
  }
});
await test('Start screen: Help opens its menu, the tutorial video and documents are there, the banner goes once the tutorial is finished', async () => {
  await js('window.__my3d.settings.tutorialDone = false; window.__my3d.showStart()');
  await frame();
  await sleep(300);
  await click('start-help');
  await frame();
  for (const id of ['menu-guide', 'menu-tutorial', 'menu-tutorial-doc', 'menu-tutorial-video', 'menu-about']) assert(await js(`Boolean(window.__my3d.query('[data-testid=${id}]'))`), id);
  await press('Escape');
  for (const page of ['TutorialVideo.html', 'TutorialVideo.en.html', 'Tutorial.html', 'UsersGuide.html']) eq(await js(`fetch('./doc/${page}').then((r) => r.ok)`), true, page);
  assert(await js("fetch('./doc/TutorialVideo.html').then((r) => r.text()).then((t) => t.includes('video/My3DBlender-Tutorial.mp4'))"), 'the page plays the tutorial video');
  eq(await js("fetch('./doc/video/My3DBlender-Tutorial.mp4', { method: 'HEAD' }).then((r) => r.ok)"), true, 'and the video is there');
  assert(await exists('start-banner'), 'the banner is offered');
  await js('window.__my3d.onTutorialFinished(); window.__my3d.hideStart(); window.__my3d.showStart()');
  await frame();
  eq(await exists('start-banner'), false, 'not after the tutorial');
  await js('window.__my3d.settings.tutorialDone = false; window.__my3d.hideStart()');
});
await test('Start screen: New makes a scene for the work and opens its workspace (sculpting, 2D animation, video editing)', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(300);
  await js('window.__my3d.fileSaved()');
  await click('start-template-sculpting');
  await waitFor(() => js("document.querySelector('[data-testid=start-screen]').style.display === 'none'"), 4000);
  await frame();
  eq(await doc('doc.mode'), 'SCULPT', 'sculpt mode');
  assert(await doc('doc.objects.length === 1 && doc.objects[0].data.verts.length > 3000'), 'one dense sphere');
  assert(await js("document.querySelector('[data-testid=ws-sculpting]').classList.contains('on')"), 'the Sculpting workspace');
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(200);
  await js('window.__my3d.fileSaved()');
  await click('start-template-gpencil');
  await waitFor(() => js("document.querySelector('[data-testid=start-screen]').style.display === 'none'"), 4000);
  await frame();
  eq(await doc('doc.mode'), 'PAINT_GPENCIL', 'draw mode');
  assert(await doc("doc.objects.some((o) => o.type === 'GPENCIL') && doc.objects.some((o) => o.type === 'CAMERA')"), 'a grease pencil and a camera');
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(200);
  await js('window.__my3d.fileSaved()');
  await click('start-template-video');
  await waitFor(() => js("document.querySelector('[data-testid=start-screen]').style.display === 'none'"), 4000);
  await frame();
  assert(await js("document.querySelector('[data-testid=ws-video]').classList.contains('on')"), 'the Video workspace');
  await js("window.__my3d.op('object.mode_set', { mode: 'OBJECT' })").catch(() => {});
  await click('ws-layout');
  await js('window.__my3d.fileSaved()');
  await js("window.__my3d.op('wm.new')");
  await frame();
});
await test('Start screen: the background changes on demand, and by itself at the chosen interval', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(200);
  const first = await js('window.__my3d.settings.startBg ?? "wirecubes"');
  await js("document.querySelector('[data-testid=start-bg-next]').click()");
  assert((await js('window.__my3d.settings.startBg')) !== first, 'changed');
  await js("(() => { const s = document.querySelector('[data-testid=start-interval]'); s.value = '10'; s.dispatchEvent(new Event('change')); })()");
  eq(await js('window.__my3d.settings.startBgInterval'), 10, 'the interval');
  await js("document.querySelector('[data-testid=start-shuffle]').click()");
  eq(await js('window.__my3d.settings.startBgShuffle'), true, 'auto change on');
  await js("document.querySelector('[data-testid=start-shuffle]').click()");
  eq(await js('window.__my3d.settings.startBgShuffle'), false, 'and off');
  await js(`window.__my3d.settings.startBg = ${JSON.stringify(first)}; window.__my3d.settings.startBgInterval = 30; window.__my3d.hideStart();`);
});
await test('Start screen: one background fades into the next, and only the new one is left', async () => {
  await js("window.__my3d.settings.startBg = 'aurora'; window.__my3d.showStart()");
  await frame();
  eq(await js("(() => { document.querySelector('[data-bg-card=waves]').click(); return document.querySelectorAll('.start-canvas').length; })()"), 2, 'both while it fades');
  await waitFor(() => js("document.querySelectorAll('.start-canvas').length === 1"), 8000, 50);
  eq(await js("document.querySelector('.start-canvas').dataset.kind"), 'waves', 'the new one stays');
  await js("window.__my3d.settings.startBg = 'wirecubes'; window.__my3d.hideStart()");
  eq(await js("document.querySelectorAll('.start-canvas').length"), 0, 'nothing is drawn behind the workspace');
});
await test('Screen change: the start screen turns into the workspace and back; a new change ends the old one; it can be off', async () => {
  const state = () => js("(() => { const s = document.querySelector('[data-testid=start-screen]'); const w = document.querySelector('.screen-wrap'); return { shown: s.style.display !== 'none', stage: w.classList.contains('transition-stage'), layers: document.querySelectorAll('.transition-layer').length, moving: document.querySelector('.work-area').getAnimations().length }; })()");
  const rest = { stage: false, layers: 0, moving: 0 };
  const over = (shown) => waitFor(async () => JSON.stringify(await state()) === JSON.stringify({ shown, ...rest }), 10000, 40);
  await js("Object.assign(window.__my3d.settings, { startChange: 'none' }); window.__my3d.showStart()");
  eq(await state(), { shown: true, ...rest }, 'off: open at once');
  await js("Object.assign(window.__my3d.settings, { startChange: 'cube', startChangeMs: 1200 }); window.__my3d.hideStart()");
  eq(await state(), { shown: true, stage: true, layers: 2, moving: 1 }, 'both sheets while it plays');
  assert(await js("Boolean(document.querySelector('.work-area .library') && document.querySelector('.work-area .screen'))"), 'the side panels turn with the workspace');
  await over(false);
  await js('window.__my3d.showStart()');
  eq((await state()).stage, true, 'it plays backwards too');
  await over(true);
  // Open again in the middle of leaving: the start screen stays.
  await js('window.__my3d.hideStart()');
  await sleep(150);
  await js('window.__my3d.showStart()');
  await over(true);
  await sleep(200);
  eq((await state()).shown, true, 'the change that was cut short hides nothing');
  // Every kind plays to its end.
  const kinds = await js("[...document.querySelectorAll('[data-change]')].map((b) => b.dataset.change)");
  eq(kinds.length, 21, 'nineteen changes, random and none');
  await js("Object.assign(window.__my3d.settings, { startChangeMs: 60, startChangeBack: false })");
  for (const kind of kinds) {
    await js(`window.__my3d.settings.startChange = ${JSON.stringify(kind)}; window.__my3d.hideStart()`);
    await over(false);
    await js('window.__my3d.showStart()');
    eq(await state(), { shown: true, ...rest }, `${kind}: back at once when that is off`);
  }
  await js("Object.assign(window.__my3d.settings, { startChange: 'none', startChangeMs: 650, startChangeBack: true }); window.__my3d.hideStart()");
});
await test('Screen change: the card chooses it and shows a preview, whole rows and nothing cut off; the preferences show the same', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await boardSettled();
  await js("document.querySelector('[data-testid=start-card-change]').scrollIntoView({ block: 'center' })");
  await frame();
  await js("document.querySelector('[data-change=door]').click()");
  eq(await js('window.__my3d.settings.startChange'), 'door', 'chosen');
  await waitFor(() => js("Boolean(document.querySelector('[data-testid=start-change-preview]').dataset.playing)"), 3000, 20);
  await waitFor(() => js("!document.querySelector('[data-testid=start-change-preview]').dataset.playing"), 15000, 50);
  await js("(() => { const s = document.querySelector('[data-testid=start-change-depth]'); s.value = 'far'; s.dispatchEvent(new Event('change')); })()");
  eq(await js('window.__my3d.settings.startChangeDepth'), 'far', 'the depth');
  for (const id of ['background', 'change']) {
    const bad = await js(`(() => { const out = []; for (const grid of document.querySelectorAll('[data-testid=start-card-${id}] .bg-grid')) { const right = grid.getBoundingClientRect().right; const rows = new Map(); for (const b of grid.children) { const r = b.getBoundingClientRect(); rows.set(Math.round(r.top), Math.max(rows.get(Math.round(r.top)) ?? 0, r.right)); const s = b.querySelector('span'); if (s && s.scrollWidth > s.clientWidth + 1) out.push('cut: ' + s.textContent); } for (const end of rows.values()) if (Math.abs(end - right) > 2) out.push('a short row'); } return out; })()`);
    eq(bad, [], `${id}: whole rows, whole names`);
  }
  await cdp.screenshot(path.join(shots, 'start-change.png'));
  await js('window.__my3d.hideStart()');
  await waitFor(() => js("document.querySelector('[data-testid=start-screen]').style.display === 'none'"), 10000);
  await click('settings');
  await waitFor(() => exists('dialog-settings'), 3000);
  await click('pref-tab-start');
  await waitFor(() => exists('pref-startChange'), 5000);
  const chosen = (id) => js(`window.__my3d.query(${JSON.stringify(tid(id))}).value`);
  eq([await chosen('pref-startChange'), await chosen('pref-startChangeDepth')], ['door', 'far'], 'the preferences show it');
  await press('Escape');
  await frame();
  await js("Object.assign(window.__my3d.settings, { startChange: 'none', startChangeDepth: 'normal' })");
});
await test('Samples: the Menu card opens the gallery window above the start screen', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(600);
  await click('start-action-samples');
  const q = '[data-testid="sample-dialog"] [data-testid="sample-snowman"]';
  await waitFor(() => js(`Boolean(window.__my3d.query(${JSON.stringify(q)}))`), 5000);
  const over = await js(`(() => { const el = window.__my3d.query(${JSON.stringify(q)}); const r = el.getBoundingClientRect(); const at = el.ownerDocument.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return Boolean(at && el.contains(at)); })()`);
  assert(over, 'the window is on top');
  await press('Escape');
  await frame();
  await js('window.__my3d.hideStart()');
});
await test('Tutorial picture: the startup question shows what the tutorial makes, and the tutorial shows the same picture at its first step', async () => {
  await js('window.__my3d.showStart({ still: true }); window.__my3d.askTutorial()');
  await waitFor(() => js("document.querySelector('[data-testid=tutorial-ask-picture]')?.naturalWidth > 0"), 4000);
  const asked = await js("document.querySelector('[data-testid=tutorial-ask-picture]').src");
  assert(asked.endsWith('/tutorial/result.png'), asked);
  await click('tutorial-ask-later');
  await js('window.__my3d.hideStart(); window.__my3d.fileSaved(); window.__my3d.startTutorial()');
  await waitFor(() => js("document.querySelector('[data-testid=tutorial-picture] img')?.naturalWidth > 0"), 4000);
  eq(await js("document.querySelector('[data-testid=tutorial-picture] img').src"), asked, 'the same picture in the tutorial');
  assert((await js("document.querySelector('[data-testid=tutorial-picture] figcaption').textContent")).length > 3, 'with a caption');
  await click('tutorial-close');
  await frame();
});
await test('Tutorial popup: it offers the tutorial, and its check box and Preferences both decide whether it comes back', async () => {
  // Only over the start screen: nothing in the workspace, and it goes when the start screen does.
  await js('window.__my3d.settings.askTutorial = true; window.__my3d.hideStart(); window.__my3d.askTutorial()');
  await sleep(300);
  assert(!(await exists('tutorial-ask')), 'not over the workspace');
  await js('window.__my3d.showStart({ still: true }); window.__my3d.askTutorial()');
  await waitFor(() => exists('tutorial-ask'), 4000);
  await js('window.__my3d.hideStart()');
  await waitFor(async () => !(await exists('tutorial-ask')), 4000);
  await js('window.__my3d.showStart({ still: true }); window.__my3d.askTutorial()');
  await waitFor(() => exists('tutorial-ask'), 4000);
  for (const id of ['tutorial-ask-run', 'tutorial-ask-later', 'tutorial-ask-show']) assert(await exists(id), id);
  await waitFor(() => js("document.querySelector('[data-testid=tutorial-ask-picture]').naturalWidth > 0"), 4000);
  const layout = await js("(() => { const p = document.querySelector('[data-testid=tutorial-ask-picture]').getBoundingClientRect(); const x = document.querySelector('.tutorial-ask-text').getBoundingClientRect(); const b = document.querySelector('[data-testid=dialog-tutorial-ask] .dialog-body'); return { side: p.right <= x.left && p.top < x.bottom && x.top < p.bottom, scrolls: b.scrollHeight > b.clientHeight + 1, items: document.querySelectorAll('.tutorial-ask-text li').length }; })()");
  assert(layout.side, 'the words are beside the picture');
  eq(layout.scrolls, false, 'no scroll bar');
  assert(layout.items >= 4, 'it says what is in it');
  const gap = await js("(() => { const box = document.querySelector('[data-testid=tutorial-ask-show]').closest('label').getBoundingClientRect(); const foot = document.querySelector('[data-testid=dialog-tutorial-ask] .dialog-actions').getBoundingClientRect(); return foot.top - box.bottom; })()");
  assert(gap >= 0 && gap < 26, `little room between the words and the buttons: ${gap}`);
  await cdp.screenshot(path.join(shots, 'tutorial-ask.png'));
  eq(await js("document.querySelector('[data-testid=tutorial-ask-show]').checked"), true, 'on');
  await click('tutorial-ask-show');
  eq(await js('window.__my3d.settings.askTutorial'), false, 'not again');
  eq(await js('JSON.parse(localStorage.getItem("my3d.settings")).askTutorial'), false, 'saved');
  await click('tutorial-ask-later');
  await frame();
  assert(!(await exists('tutorial-ask')), 'closed');
  await js('window.__my3d.hideStart()');
  await click('settings');
  await waitFor(() => exists('dialog-settings'), 3000);
  await click('pref-tab-start');
  eq(await js("document.querySelector('[data-testid=pref-askTutorial]').checked"), false, 'Preferences show the same choice');
  await click('pref-askTutorial');
  eq(await js('window.__my3d.settings.askTutorial'), true, 'and change it');
  await press('Escape');
  await frame();
  await js('window.__my3d.settings.askTutorial = false');
});
await test('Tutorial: starts on a new scene, real input ticks a step off, Do It for Me does the rest, to the end', async () => {
  await js('window.__my3d.startTutorial()');
  await waitFor(() => exists('tutorial-card'), 4000);
  const title = () => js("document.querySelector('[data-testid=tutorial-title]').textContent");
  const nextEnabled = () => js("!document.querySelector('[data-testid=tutorial-next]')?.disabled");
  const steps = await js("import('/src/core/tutorial.js').then((m) => m.TUTORIAL_STEPS.length)");
  eq(await js("document.querySelector('[data-testid=tutorial-count]').textContent"), `1 / ${steps}`, 'the first step');
  await click('tutorial-next');
  await frame();
  assert(await js("document.querySelectorAll('[data-testid=tutorial-spot]').length") >= 2, 'what it talks about is lit');
  await click('tutorial-next');
  await sleep(250);
  // By hand: a real right drag in the 3D view ticks it off, and Next opens.
  eq(await nextEnabled(), false, 'Next waits for the task');
  const box = await js("(() => { const r = window.__my3d.editorsOf('view3d')[0].api.renderer.domElement.getBoundingClientRect(); return { x: r.x + r.width * 0.5, y: r.y + r.height * 0.3 }; })()");
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'right', buttons: 2, clickCount: 1 });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + i * 12, y: box.y, button: 'right', buttons: 2 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x + 60, y: box.y, button: 'right', clickCount: 1 });
  await sleep(300);
  eq(await js("document.querySelector('[data-testid=tutorial-task-turn]').dataset.done"), 'yes', 'the drag ticked it off');
  eq(await nextEnabled(), true, 'Next is open');
  await cdp.screenshot(path.join(shots, 'tutorial-orbit.png'));
  // The rest, with the button. The card never hides a lit part if there is room, and stays on screen.
  for (let i = 3; i < steps - 1; i++) {
    await click('tutorial-next');
    await sleep(60);
    const name = await title();
    if (await exists('tutorial-do')) {
      await click('tutorial-do');
      await waitFor(() => js("!document.querySelector('[data-testid=tutorial-next]').disabled"), 90000, 100);
    }
    const inside = await js("(() => { const r = document.querySelector('[data-testid=tutorial-card]').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()");
    assert(inside, `${name}: the card is on screen`);
    if (name === 'Colour') await cdp.screenshot(path.join(shots, 'tutorial-colour.png'));
  }
  await click('tutorial-next');
  await waitFor(() => exists('tutorial-done'), 3000);
  const final = await js("(() => { const d = window.__my3d.doc; const b = d.objects.find((o) => /sphere/i.test(o.name)); return { smooth: b.data.smooth, z: b.location[2], keys: Object.keys(b.anim.fcurves).length, result: Boolean(window.__my3d.renderResult) }; })()");
  assert(final.smooth && final.keys > 0 && final.result, JSON.stringify(final));
  await cdp.screenshot(path.join(shots, 'tutorial-finish.png'));
  await click('tutorial-done');
  await frame();
  assert(!(await exists('tutorial-card')), 'it closes');
  // Unsaved work is asked about first.
  await op('mesh.primitive_cube_add');
  await js('void window.__my3d.startTutorial()');
  await waitFor(() => exists('ask-no'), 3000);
  await click('ask-no');
  await frame();
  assert(!(await exists('tutorial-card')), 'not started');
});
await test('Knife: K, clicks along the line, Enter cuts the cube; Esc leaves it', async () => {
  await hoverView();
  await op('object.select_set', { id: await doc('doc.objects[0].id') });
  await press('Tab');
  await frame();
  await js("window.__my3d.editorsOf('view3d')[0].api.setView(0, 90)");
  await frame();
  const c = await rect('[data-testid=area-view3d] canvas');
  const faces = () => doc('doc.objects[0].data.faces.length');
  const before = await faces();
  const center = await js("window.__my3d.editorsOf('view3d')[0].api.project([0, 0, 1])");
  const [x, y] = [c.x + center.x, c.y + center.y];
  await moveTo(x, y);
  await press('k');
  assert(await js("Boolean(window.__my3d.editorsOf('view3d')[0].api.knife())"), 'the knife is on');
  await cdp.click(x - 200, y);
  await cdp.click(x + 200, y);
  await press('Escape');
  await frame();
  eq(await faces(), before, 'Esc cut nothing');
  await moveTo(x, y);
  await press('k');
  await cdp.click(x - 200, y);
  await cdp.click(x + 200, y);
  await cdp.screenshot(path.join(shots, 'knife.png'));
  await press('Enter');
  await frame();
  eq(await faces(), before + 1, 'the top face is split');
  await press('z', { ctrl: true });
  await frame();
  eq(await faces(), before, 'and it can be undone');
  await press('Tab');
});
await test('Snapping: the magnet, a target, and G lands on the other object', async () => {
  await click('snap-toggle');
  eq(await doc('doc.snap.enabled'), true, 'on');
  await click('snap-target');
  await click('snap-VERTEX');
  eq(await doc('doc.snap.target'), 'VERTEX', 'the target');
  await op('mesh.primitive_cube_add', { size: 1, location: [5, 0, 0] });
  const moved = await doc('doc.activeId');
  await frame();
  const c = await rect('[data-testid=area-view3d] canvas');
  // Grab the new cube and bring the pointer to a corner of the first one.
  const corner = await js("window.__my3d.editorsOf('view3d')[0].api.project([1, 1, 1])");
  const from = await js("window.__my3d.editorsOf('view3d')[0].api.project([5, 0, 0])");
  await moveTo(c.x + from.x, c.y + from.y);
  await press('g');
  await moveTo(c.x + corner.x + 3, c.y + corner.y + 3);
  await frame();
  eq(await js("document.querySelector('[data-testid=snap-mark]').style.display"), 'block', 'it shows what it found');
  await cdp.click(c.x + corner.x + 3, c.y + corner.y + 3);
  await frame();
  const at = await doc(`doc.objects.find((o) => o.id === ${JSON.stringify(moved)}).location`);
  at.forEach((v, i) => assert(Math.abs(v - 1) < 1e-4, `axis ${i}: ${v}`));
});
await test('Interface: workspaces on their own row with icons, active area outlined, nothing clipped', async () => {
  const bars = await js("(() => { const a = document.querySelector('[data-testid=topbar]').getBoundingClientRect(); const b = document.querySelector('[data-testid=ws-bar]').getBoundingClientRect(); const t = document.querySelector('[data-testid=workspaces]'); return { below: b.top >= a.bottom - 1, tabs: t.children.length, icons: t.querySelectorAll('svg').length, fits: t.scrollWidth <= document.querySelector('[data-testid=ws-bar]').clientWidth }; })()");
  assert(bars.below, 'the tabs are under the menus');
  assert(bars.tabs === 14 && bars.icons === 14, JSON.stringify(bars));
  assert(bars.fits, 'all tabs show');
  assert(await js("getComputedStyle(document.querySelector('.area.active-area'), '::after').borderTopWidth !== '0px'"), 'the active area is outlined');
  await cdp.screenshot(path.join(shots, 'interface.png'));
});
await test('Toolbar: names beside the icons, in every mode, and they can be turned off', async () => {
  const width = () => js("document.querySelector('[data-testid=tool-shelf]').getBoundingClientRect().width");
  assert(await width() > 100, 'with names');
  assert(await js("document.querySelector('[data-testid=tool-move] .tool-name').textContent.length > 1"), 'the name is there');
  assert(await js("(() => { const r = document.querySelector('[data-testid=tool-move] .tool-name'); return r.getBoundingClientRect().width > 10 && r.scrollWidth <= r.clientWidth + 1; })()"), 'and whole');
  await hoverView();
  await press('Tab');
  await frame();
  await sleep(60);
  const clipped = await js("[...document.querySelectorAll('[data-testid=tool-shelf] .tool-name')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent)");
  eq(clipped, [], 'no name is cut off in Edit Mode');
  assert(await exists('tool-knife'), 'the knife is there');
  await press('Tab');
  await frame();
  await js("window.__my3d.settings.toolLabels = false; window.__my3d.invalidate(); window.__my3d.editorsOf('view3d')[0].update?.()");
  await frame();
  await sleep(60);
  assert(await width() < 50, 'without');
  await js("delete window.__my3d.settings.toolLabels; window.__my3d.editorsOf('view3d')[0].update?.()");
  await frame();
  await click('tool-move');
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.tool.name"), 'move', 'a named button still picks its tool');
  await click('tool-select');
});
await test('Properties: the tab says what it is, and a search finds a setting, even in a folded panel', async () => {
  await click('tab-object');
  await frame();
  assert((await js("document.querySelector('[data-testid=props-head] strong').textContent")).length > 1, 'the name of the tab');
  const shown = () => js("[...document.querySelectorAll('[data-testid=area-properties] .panel')].filter((p) => p.style.display !== 'none').length");
  const all = await shown();
  assert(all >= 3, String(all));
  await js("(() => { const i = document.querySelector('[data-testid=props-search]'); i.focus(); i.value = 'rotation'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await frame();
  const some = await shown();
  assert(some >= 1 && some < all, `${some} of ${all}`);
  await js("(() => { const i = document.querySelector('[data-testid=props-search]'); i.value = 'zzzzzz'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await frame();
  assert(await exists('props-none'), 'it says when there is nothing');
  await js("(() => { const i = document.querySelector('[data-testid=props-search]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.blur(); })()");
  await frame();
  eq(await shown(), all, 'clearing it brings them back');
});
await test('3D view: Z opens the shading pie; an empty scene says what to do', async () => {
  await hoverView();
  await press('z');
  await frame();
  assert(await exists('shading-pie'), 'the pie');
  await click('pie-MATERIAL');
  await frame();
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.state.shading"), 'MATERIAL', 'it chooses');
  assert(!(await exists('shading-pie')), 'and closes');
  await hoverView();
  await press('z');
  await press('Escape');
  assert(!(await exists('shading-pie')), 'Esc leaves it');
  await op('object.select_all', { action: 'SELECT' });
  await op('object.delete');
  await frame();
  await sleep(60);
  eq(await js("document.querySelector('[data-testid=view-empty]').style.display"), '', 'the hint shows');
});
await test('Theme menu: two columns side by side, dark and light, each one theme per line', async () => {
  await click('theme');
  await frame();
  const box = (id) => js(`(() => { const r = document.querySelector('[data-testid=${id}]').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const dark = await box('theme-column-dark');
  const light = await box('theme-column-light');
  assert(light.x >= dark.x + dark.w, 'side by side');
  assert(Math.abs(light.y - dark.y) < 1, 'level');
  const lines = await js("[...document.querySelectorAll('[data-testid=theme-column-dark] .theme-item')].map((b) => Math.round(b.getBoundingClientRect().x))");
  assert(lines.length >= 20 && new Set(lines).size === 1, 'one theme per line');
  const clipped = await js("(() => { const p = document.querySelector('.theme-columns'); return p.scrollHeight > p.clientHeight + 1; })()");
  eq(clipped, false, 'all of them show without scrolling');
  await cdp.screenshot(path.join(shots, 'theme-menu.png'));
  await press('Escape');
  await frame();
});
await test('Preferences: the settings button is a gear; every page shows all of itself without a scroll bar', async () => {
  const teeth = await js("document.querySelector('[data-testid=settings] svg path').getAttribute('d').split('L').length");
  assert(teeth >= 32, `a gear has teeth: ${teeth} points`);
  await click('settings');
  await waitFor(() => exists('dialog-settings'), 3000);
  const fields = await js("document.querySelectorAll('[data-testid=dialog-settings] input, [data-testid=dialog-settings] select').length");
  assert(fields >= 20, `many settings: ${fields}`);
  const corner = await js("(() => { const b = document.querySelector('[data-testid=pref-reset]').getBoundingClientRect(); const d = document.querySelector('[data-testid=dialog-settings]').getBoundingClientRect(); return { left: b.left - d.left < 40, bottom: d.bottom - b.bottom < 60 }; })()");
  assert(corner.left && corner.bottom, `Restore Defaults is at the bottom left: ${JSON.stringify(corner)}`);
  for (const id of ['interface', 'viewport', 'mouse', 'navigation', 'ai', 'start', 'packages', 'python', 'system']) {
    await click(`pref-tab-${id}`);
    await frame();
    const over = await js("(() => { const bad = []; for (const n of document.querySelectorAll('[data-testid=dialog-settings], [data-testid=dialog-settings] *')) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1 && n.clientHeight > 0) bad.push(String(n.className) + ':' + n.scrollHeight + '>' + n.clientHeight); } return bad; })()");
    eq(over, [], `${id}: nothing scrolls`);
    await cdp.screenshot(path.join(shots, `preferences-${id}.png`));
  }
  await press('Escape');
  await frame();
});
await test('Preferences: the settings really work: right-drag, speeds, wheel direction, grid, axis widget, left drag', async () => {
  const s = (expr) => js(`(() => { const a = window.__my3d; const st = a.editorsOf('view3d')[0].api.state; return ${expr}; })()`);
  await click('ws-layout');
  await frame();
  const box = await js("(() => { const r = window.__my3d.editorsOf('view3d')[0].api.renderer.domElement.getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.7 }; })()");
  const rightDrag = async (dx, modifiers = 0) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'right', buttons: 2, clickCount: 1, modifiers });
    for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + (dx * i) / 5, y: box.y, button: 'right', buttons: 2, modifiers });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x + dx, y: box.y, button: 'right', clickCount: 1, modifiers });
    await frame();
    await sleep(40);
  };
  const yaw0 = await s('st.yaw');
  await rightDrag(50);
  const turned = yaw0 - (await s('st.yaw'));
  assert(Math.abs(turned - 20) < 3, `right drag turns the view: ${turned}`);
  eq(await js("document.querySelectorAll('.menu').length"), 0, 'a drag opens no menu');
  const target0 = await s('st.target');
  await rightDrag(40, 8);
  assert(JSON.stringify(await s('st.target')) !== JSON.stringify(target0), 'Shift moves the view');
  // The speed setting scales it.
  await js('window.__my3d.settings.orbitSpeed = 200');
  const yaw1 = await s('st.yaw');
  await rightDrag(50);
  const faster = yaw1 - (await s('st.yaw'));
  assert(Math.abs(faster - 40) < 5, `twice the speed: ${faster}`);
  await js('delete window.__my3d.settings.orbitSpeed');
  // The buttons to drag on.
  const pan = await rect(tid('nav-pan'));
  const t0 = await s('st.target');
  await cdp.drag([pan.cx, pan.cy], [pan.cx + 30, pan.cy + 20], 4);
  await frame();
  assert(JSON.stringify(await s('st.target')) !== JSON.stringify(t0), 'the hand button moves the view');
  const zoom = await rect(tid('nav-zoom'));
  const d0 = await s('st.dist');
  await cdp.drag([zoom.cx, zoom.cy], [zoom.cx, zoom.cy + 40], 4);
  await frame();
  assert((await s('st.dist')) > d0, 'the magnifier zooms');
  // Wheel direction.
  const wheel = async () => { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: 120 }); await frame(); await sleep(30); };
  const d1 = await s('st.dist');
  await wheel();
  const d2 = await s('st.dist');
  assert(d2 > d1, 'the wheel zooms out');
  await js('window.__my3d.settings.invertZoom = true');
  await wheel();
  assert((await s('st.dist')) < d2, 'inverted, it zooms in');
  await js('delete window.__my3d.settings.invertZoom');
  // Left drag can orbit.
  await js("window.__my3d.settings.mousePreset = 'custom'; window.__my3d.settings.mouseBindings = { LEFT: 'orbit' }");
  const yaw2 = await s('st.yaw');
  await cdp.drag([box.x, box.y], [box.x + 30, box.y], 4);
  await frame();
  assert(yaw2 !== (await s('st.yaw')), 'left drag orbits when asked to');
  await js("window.__my3d.settings.mousePreset = 'standard'; window.__my3d.settings.mouseBindings = null");
  // The axis widget can be hidden.
  await js('window.__my3d.settings.showNavGizmo = false; window.__my3d.invalidate()');
  await frame();
  await sleep(40);
  eq(await js("document.querySelector('[data-testid=nav-gizmo]').style.display"), 'none', 'hidden');
  await js('delete window.__my3d.settings.showNavGizmo; window.__my3d.invalidate()');
  await frame();
});
// ── Mouse, selection and navigation
const mouseTo = (type, x, y, o = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: o.button ?? 'none', buttons: { left: 1, right: 2, middle: 4 }[o.button] ?? 0, clickCount: o.clickCount ?? (type === 'mouseMoved' ? 0 : 1), modifiers: o.modifiers ?? 0, deltaX: o.deltaX, deltaY: o.deltaY });
const viewApi = "window.__my3d.editorsOf('view3d')[0].api";
const nearTo = (a, b, e, message) => { if (!(Math.abs(a - b) <= e)) throw new Error(`${message}: got ${a}, want ${b} ± ${e}`); };
const dragPath = async (points, button = 'left', modifiers = 0) => {
  await mouseTo('mouseMoved', ...points[0]);
  await mouseTo('mousePressed', ...points[0], { button, modifiers });
  for (const p of points.slice(1)) await mouseTo('mouseMoved', ...p, { button, modifiers });
  await mouseTo('mouseReleased', ...points.at(-1), { button, modifiers });
  await frame();
};
const viewState = () => js("JSON.parse(JSON.stringify(window.__my3d.editorsOf('view3d')[0].api.state))");
/** Two cubes side by side and one behind the first, seen from the front; returns where they are on screen. */
const threeCubes = async () => {
  await op('object.select_all', { action: 'SELECT' });
  await op('object.delete');
  await js("window.__my3d.settings.mousePreset = 'standard'; window.__my3d.settings.mouseBindings = null; window.__my3d.settings.selectButton = 'left'");
  for (const x of [-3, 3]) { await op('mesh.primitive_cube_add', { size: 2 }); await doc(`(active.location = [${x}, 0, 0], active.name = '${x < 0 ? 'L' : 'R'}')`); }
  await op('mesh.primitive_cube_add', { size: 2 });
  await doc("(active.location = [-3, 5, 0], active.name = 'Behind')");
  await js("(() => { const a = window.__my3d; const v = a.editorsOf('view3d')[0].api; a.commit('t'); v.setView(0, 0); v.state.target = [0, 0, 0]; v.state.dist = 18; v.draw(); })()");
  await frame();
  return { left: await screenPos([-3, -1, 0]), right: await screenPos([3, -1, 0]), empty: await screenPos([0, -1, -4]) };
};
const names = () => doc('doc.selected.map((id) => doc.objects.find((o) => o.id === id).name).sort()');
await test('Mouse: presets and cells in Preferences change what the buttons do, and the status bar says so', async () => {
  const gesture = (role) => js(`document.querySelector('[data-testid=mouse-hints] [data-role=${role}]')?.dataset.gesture ?? null`);
  eq(await gesture('orbit'), 'RIGHT', 'standard');
  await click('mouse-hints');
  await waitFor(() => exists('mouse-page'), 3000);
  await click('mouse-preset-classic');
  eq(await gesture('orbit'), 'MIDDLE', 'the hint follows the preset');
  eq(await js("document.querySelector('[data-testid=\"bind-RIGHT\"]').value"), 'none', 'the table too');
  await js("(() => { const s = document.querySelector('[data-testid=\"bind-MIDDLE\"]'); s.value = 'pan'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  assert(await js("document.querySelector('[data-testid=mouse-preset-custom]').classList.contains('on')"), 'one changed cell makes it custom');
  eq(await gesture('pan'), 'MIDDLE', 'and shows');
  const pad = await rect(tid('mouse-try'));
  await dragPath([[pad.cx, pad.cy], [pad.cx + 10, pad.cy], [pad.cx + 20, pad.cy]], 'middle');
  eq(await js("document.querySelector('[data-testid=mouse-try-result]').textContent"), 'Pan', 'the pad tells');
  // Cells stand in straight columns and rows.
  const boxes = await js("[...document.querySelectorAll('.mouse-table tbody tr')].map((r) => [...r.querySelectorAll('select')].map((s) => { const b = s.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; }))");
  for (const r of boxes) { eq(new Set(r.map((b) => b[1])).size, 1, 'level'); eq(r.map((b) => b[0]), boxes[0].map((b) => b[0]), 'in columns'); }
  eq(new Set(boxes.flat().map((b) => b[3])).size, 1, 'one height');
  await cdp.screenshot(path.join(shots, 'preferences-mouse-custom.png'));
  await press('Escape');
  await frame();
  const v = await hoverView();
  const t0 = (await viewState()).target;
  await dragPath([[v.cx, v.cy], [v.cx + 20, v.cy], [v.cx + 40, v.cy]], 'middle');
  assert(JSON.stringify((await viewState()).target) !== JSON.stringify(t0), 'the middle button pans now');
  await js("window.__my3d.settings.mousePreset = 'standard'; window.__my3d.settings.mouseBindings = null; window.__my3d.applyPreferences()");
});
await test('Mouse: clicks select, Shift adds, Ctrl removes, the same spot again goes behind, twice quickly edits', async () => {
  const at = await threeCubes();
  await cdp.click(at.left.x, at.left.y);
  await frame();
  eq(await names(), ['L'], 'the nearest');
  await sleep(450);
  await cdp.click(at.left.x, at.left.y);
  await frame();
  eq(await names(), ['Behind'], 'then the one behind');
  await dragPath([[at.right.x, at.right.y]], 'left', 8);
  eq(await names(), ['Behind', 'R'], 'Shift adds');
  await dragPath([[at.right.x, at.right.y]], 'left', 2);
  eq(await names(), ['Behind'], 'Ctrl removes');
  await cdp.click(at.empty.x, at.empty.y);
  await frame();
  eq(await names(), [], 'empty space deselects');
  await cdp.click(at.right.x, at.right.y);
  await cdp.click(at.right.x, at.right.y);
  await frame();
  eq(await doc('doc.mode'), 'EDIT', 'a double click edits');
  await op('object.editmode_toggle');
});
await test('Mouse: a left drag on the floor turns the view, with Ctrl moves it, and Shift on the way keeps it straight; on an object it selects', async () => {
  const at = await threeCubes();
  const e = at.empty;
  const look = async () => { const v = await viewState(); return { yaw: v.yaw, pitch: v.pitch, target: v.target }; };
  const moved = (a, b) => Math.hypot(...a.target.map((c, i) => c - b.target[i]));
  const before = await names();
  await js("window.__my3d.settings.orbitAround = 'view'"); // the middle of the view: a turn then leaves the target alone
  const v0 = await look();
  await dragPath([[e.x, e.y], [e.x + 20, e.y + 10], [e.x + 50, e.y + 25]]);
  const v1 = await look();
  assert(Math.abs(v1.yaw - v0.yaw) > 5 && Math.abs(v1.pitch - v0.pitch) > 2, 'it turns both ways');
  assert(moved(v0, v1) < 1e-6, 'and does not move');
  await js('delete window.__my3d.settings.orbitAround');
  eq(await names(), before, 'the selection stays');
  // Ctrl from the start moves the view. Up on the screen has nothing to do with left and right there.
  const still = async () => { await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.setView(0, 0); v.state.target = [0, 0, 0]; v.draw(); })()"); await frame(); };
  await still();
  const v2 = await look();
  await dragPath([[e.x, e.y], [e.x + 20, e.y + 10], [e.x + 50, e.y + 25]], 'left', 2);
  const v3 = await look();
  assert(moved(v2, v3) > 0.1 && v3.yaw === v2.yaw && v3.pitch === v2.pitch, 'Ctrl moves it');
  assert(Math.abs(v3.target[0]) > 0.05 && Math.abs(v3.target[2]) > 0.05, 'across and up');
  // Keys pressed on the way: Shift holds it to one direction, Ctrl changes to moving.
  const way = async (steps) => {
    await still();
    await mouseTo('mouseMoved', e.x, e.y);
    await mouseTo('mousePressed', e.x, e.y, { button: 'left' });
    let [x, y] = [e.x, e.y];
    for (const [dx, dy, modifiers] of steps) { x += dx; y += dy; await mouseTo('mouseMoved', x, y, { button: 'left', modifiers }); }
    const held = await look();
    await mouseTo('mouseReleased', x, y, { button: 'left' });
    await frame();
    return held;
  };
  const level = await way([[8, 0, 0], [20, 6, 8], [20, 6, 8]]);
  assert(Math.abs(level.yaw) > 10 && Math.abs(level.pitch) < 1e-6, `level: ${JSON.stringify(level)}`);
  const upright = await way([[0, 8, 0], [6, 20, 8], [6, 20, 8]]);
  assert(Math.abs(upright.pitch) > 10 && Math.abs(upright.yaw) < 1e-6, `upright: ${JSON.stringify(upright)}`);
  const across = await way([[8, 0, 2], [20, 6, 10], [20, 6, 10]]);
  assert(Math.abs(across.target[0]) > 0.1 && Math.abs(across.target[2]) < 1e-6, `straight across: ${JSON.stringify(across)}`);
  // On an object the drag takes the object along (see the next test); a click on the floor deselects.
  await still();
  const s0 = await look();
  await dragPath([[at.right.x, at.right.y], [at.right.x + 15, at.right.y + 15], [at.right.x + 40, at.right.y + 40]]);
  eq(await look(), s0, 'the view stays');
  eq(await names(), ['R'], 'the object it began on is selected');
  await op('ed.undo');
  await cdp.click(e.x, e.y);
  await frame();
  eq(await names(), [], 'a click on the floor deselects');
  // The choice in Preferences.
  await click('mouse-hints');
  await waitFor(() => exists('pref-emptyDrag'), 3000);
  await js("(() => { const s = document.querySelector('[data-testid=pref-emptyDrag]'); s.value = 'select'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await cdp.screenshot(path.join(shots, 'preferences-mouse-empty.png'));
  await press('Escape');
  await frame();
  await dragPath([[at.right.x - 70, at.right.y - 70], [at.right.x, at.right.y], [at.right.x + 70, at.right.y + 70]]);
  eq(await names(), ['R'], 'a box again');
  eq(await look(), s0, 'and the view stays');
  await js('delete window.__my3d.settings.emptyDrag');
});
await test('Mouse: an object is dragged to move it, with Ctrl to turn it; arrows and rings only when asked for, and a click on them picks what is under', async () => {
  const at = await threeCubes();
  const R = () => doc("(({ location, rotation }) => ({ location, rotation }))(doc.objects.find((o) => o.name === 'R'))");
  await op('object.select_all', { action: 'DESELECT' });
  await frame();
  const shown = () => js(`(() => { const out = []; ${viewApi}.scene.traverse((o) => { if (o.isTransformControlsRoot && o.visible) out.push(o.controls.mode); }); return out.sort(); })()`);
  eq(await shown(), [], 'nothing selected, no handles');
  const was = await R();
  const v0 = await viewState();
  // Not selected before: the drag picks it and moves it, as far as the pointer goes.
  const p0 = await screenPos([3, -1, 0]); // the face it is taken by
  await dragPath([[at.right.x + 12, at.right.y + 12], [at.right.x + 40, at.right.y - 10], [at.right.x + 72, at.right.y - 28]]);
  eq(await names(), ['R'], 'picked');
  const moved = await R();
  const p1 = await screenPos([moved.location[0], moved.location[1] - 1, moved.location[2]]);
  nearTo(p1.x - p0.x, 60, 3, 'moved across');
  nearTo(p1.y - p0.y, -40, 3, 'and up');
  eq(moved.rotation, was.rotation, 'not turned');
  eq((await viewState()).yaw, v0.yaw, 'the view stays');
  eq(await shown(), [], 'selected it has its outline only');
  await op('ed.undo');
  eq((await R()).location, was.location, 'one step');
  // With Ctrl from the start it turns where it is, smoothly; pressed again on the way Ctrl snaps.
  await dragPath([[at.right.x - 25, at.right.y + 25], [at.right.x, at.right.y + 25], [at.right.x + 36, at.right.y + 25]], 'left', 2);
  const turned = await R();
  eq(turned.location, was.location, 'in its place');
  assert(Math.abs(turned.rotation[0]) < 1e-3 && Math.abs(turned.rotation[1]) < 1e-3 && turned.rotation[2] > 0, `upright, the near side goes along: ${turned.rotation}`);
  const degrees = Math.hypot(...turned.rotation.map((x, i) => x - was.rotation[i]));
  assert(degrees > 10 && Math.abs(degrees / 5 - Math.round(degrees / 5)) > 0.02, `turned, not in steps: ${degrees}`);
  eq(await names(), ['R'], 'still selected');
  await op('ed.undo');
  await dragPath([[at.right.x - 25, at.right.y + 25], [at.right.x - 25, at.right.y + 45], [at.right.x - 22, at.right.y + 85]], 'left', 2);
  const tipped = await R();
  assert(tipped.rotation[0] > 20 && Math.abs(tipped.rotation[1]) < 1e-3 && Math.abs(tipped.rotation[2]) < 1e-3, `up and down tips it: ${tipped.rotation}`);
  await op('ed.undo');
  // Seen at an angle it goes up, down, left and right with the pointer; with Shift, from the start or on the way, over the ground.
  await js(`(() => { const v = ${viewApi}; v.setView(35, 30); v.draw(); })()`);
  await frame();
  const top = await screenPos([3, 0, 1]);
  for (const [dx, dy] of [[0, -60], [0, 60], [-60, 0], [60, 0], [50, -40]]) {
    await dragPath([[top.x, top.y], [top.x + dx / 2, top.y + dy / 2], [top.x + dx, top.y + dy]]);
    const { location: [x, y, z] } = await R();
    const q = await screenPos([x, y, z + 1]);
    assert(Math.hypot(q.x - top.x - dx, q.y - top.y - dy) < 2, `under the pointer: ${[dx, dy]}`);
    if (!dx) assert(Math.sign(z) === -Math.sign(dy) && Math.hypot(x - 3, y) < Math.abs(z) * 0.12, `up and down is up and down: ${[x, y, z]}`);
    if (!dy) assert(Math.hypot(x - 3, y) > 0.5 && Math.abs(z) < Math.hypot(x - 3, y) * 0.12, `left and right is level: ${[x, y, z]}`);
    await op('ed.undo');
  }
  await dragPath([[top.x, top.y], [top.x - 30, top.y + 20], [top.x - 90, top.y + 50]], 'left', 8);
  const floor = await R();
  eq(floor.location[2], was.location[2], 'on the ground');
  const under = await screenPos([floor.location[0], floor.location[1], floor.location[2] + 1]);
  nearTo(under.x, top.x - 90, 2, 'under the pointer, across');
  nearTo(under.y, top.y + 50, 2, 'under the pointer, down');
  await op('ed.undo');
  await mouseTo('mouseMoved', top.x, top.y);
  await mouseTo('mousePressed', top.x, top.y, { button: 'left' });
  await mouseTo('mouseMoved', top.x - 40, top.y - 30, { button: 'left' });
  await frame();
  const half = await R();
  await mouseTo('mouseMoved', top.x - 40, top.y - 50, { button: 'left', modifiers: 8 });
  await mouseTo('mouseMoved', top.x - 40, top.y - 70, { button: 'left', modifiers: 8 });
  await frame();
  const both = await R();
  assert(half.location[2] > 0.3 && Math.abs(both.location[2] - half.location[2]) < 1e-6 && Math.hypot(both.location[0] - half.location[0], both.location[1] - half.location[1]) > 0.5, `then away at that height: ${both.location}`);
  await mouseTo('mouseReleased', top.x - 40, top.y - 70, { button: 'left' });
  await op('ed.undo');
  eq((await R()).location, was.location, 'one step');
  // From above the ground faces the eye: it moves over it, and Shift lifts.
  await js(`(() => { const v = ${viewApi}; v.setView(0, 89); v.draw(); })()`);
  await frame();
  const seen = await screenPos([3, 0, 1]);
  await dragPath([[seen.x, seen.y], [seen.x + 30, seen.y - 30], [seen.x + 50, seen.y - 50]]);
  const above = (await R()).location;
  assert(above[0] > 3.5 && above[1] > 0.5 && Math.abs(above[2]) < 1e-6, `over the ground from above: ${above}`);
  await op('ed.undo');
  await dragPath([[seen.x, seen.y], [seen.x, seen.y - 30], [seen.x, seen.y - 50]], 'left', 8);
  const raised = (await R()).location;
  assert(Math.abs(raised[2]) > 0.3 && Math.abs(raised[0] - 3) < 1e-6 && Math.abs(raised[1]) < 1e-6, `Shift lifts: ${raised}`);
  await op('ed.undo');
  await js(`(() => { const v = ${viewApi}; v.setView(0, 0); v.state.target = [0, 0, 0]; v.state.dist = 18; v.draw(); })()`);
  // Asked for in Preferences, there are arrows and rings.
  await js("window.__my3d.settings.objectGizmo = 'both'; window.__my3d.invalidate()");
  // A ring turns about its own axis: here the one that faces the eye, about Y, taken by the half that is drawn.
  await op('object.select_set', { id: await doc("doc.objects.find((o) => o.name === 'R').id") });
  await sleep(80);
  eq(await shown(), ['rotate', 'translate'], 'arrows and rings');
  await cdp.screenshot(path.join(shots, 'object-handles.png'));
  const c = await screenPos([3, 0, 0]);
  const ring = await js(`(() => { const v = ${viewApi}; let found = null; v.scene.traverse((o) => { if (o.isTransformControlsRoot && o.visible && o.controls.mode === 'rotate') found = o; }); const mesh = found.controls._gizmo.gizmo.rotate.children.find((x) => x.name === 'Y'); const w = 0.5 * mesh.matrixWorld.getMaxScaleOnAxis(); const q = v.project([3 + w * 0.7071, 0, w * 0.7071]); const o = v.project([3, 0, 0]); return Math.hypot(q.x - o.x, q.y - o.y); })()`);
  const on = (deg) => [c.x + ring * Math.cos((deg * Math.PI) / 180), c.y - ring * Math.sin((deg * Math.PI) / 180)];
  await moveTo(...on(134));
  await dragPath([on(135), on(150), on(165)]);
  const about = await R();
  eq(about.location, was.location, 'the ring moves nothing');
  assert(Math.abs(Math.abs(about.rotation[1] - was.rotation[1]) - 30) < 4 && Math.abs(about.rotation[0]) < 1e-3 && Math.abs(about.rotation[2]) < 1e-3, `about Y: ${JSON.stringify(about)}`);
  await op('ed.undo');
  // Clicked, not dragged, the handles are no obstacle: L is picked under the middle of its own arrows again, and the one behind after it.
  await op('object.select_set', { id: await doc("doc.objects.find((o) => o.name === 'L').id") });
  await sleep(500);
  const l = await screenPos([-3, 0, 0]);
  await moveTo(l.x, l.y);
  for (const want of ['L', 'Behind']) { await cdp.click(l.x, l.y); await sleep(450); if (want === 'Behind') assert((await names()).length === 1, 'one is selected'); }
  eq((await doc("doc.objects.find((o) => o.name === 'L').location")), [-3, 0, 0], 'nothing moved');
  eq(await names(), ['Behind'], 'the one behind');
  await js('delete window.__my3d.settings.objectGizmo');
  // B and Preferences give the box back.
  await op('object.select_all', { action: 'DESELECT' });
  await press('b');
  await dragPath([[at.right.x, at.right.y], [at.right.x + 20, at.right.y + 20], [at.right.x + 40, at.right.y + 40]]);
  eq([await names(), (await R()).location], [['R'], was.location], 'B draws a box on an object');
  await js("window.__my3d.settings.objectDrag = 'select'; window.__my3d.applyPreferences(); window.__my3d.invalidate()");
  await frame();
  await dragPath([[at.right.x, at.right.y], [at.right.x + 20, at.right.y + 20], [at.right.x + 40, at.right.y + 40]]);
  eq((await R()).location, was.location, 'Preferences: a box again');
  await js('delete window.__my3d.settings.objectDrag');
});
await test('Mouse: box, lasso and circle; add and take away; B and C keys', async () => {
  const at = await threeCubes();
  await op('object.select_all', { action: 'DESELECT' });
  const around = (p, r = 70) => [[p.x - r, p.y - r], [p.x, p.y], [p.x + r, p.y + r]];
  await press('b');
  await dragPath(around(at.right));
  eq(await names(), ['R'], 'a box');
  await dragPath(around(at.left), 'left', 8);
  eq(await names(), ['Behind', 'L', 'R'], 'Shift: more');
  await press('b');
  await dragPath(around(at.right), 'left', 2);
  eq(await names(), ['Behind', 'L'], 'Ctrl: less');
  await js("window.__my3d.settings.selectShape = 'lasso'");
  const ring = Array.from({ length: 17 }, (_, i) => [at.right.x + 80 * Math.cos((i / 16) * 2 * Math.PI), at.right.y + 80 * Math.sin((i / 16) * 2 * Math.PI)]);
  await dragPath(ring);
  eq(await names(), ['R'], 'a lasso');
  await js("window.__my3d.settings.selectShape = 'box'");
  await moveTo(at.left.x, at.left.y);
  await press('c');
  assert(await js("window.__my3d.editorsOf('view3d')[0].api.circling()"), 'C begins the circle');
  const r0 = await js('window.__my3d.settings.circleRadius ?? 30');
  await mouseTo('mouseWheel', at.left.x, at.left.y, { deltaX: 0, deltaY: -120 });
  await frame();
  assert((await js('window.__my3d.settings.circleRadius')) > r0, 'the wheel sizes it');
  await js('window.__my3d.settings.circleRadius = 80');
  await dragPath([[at.left.x, at.left.y], [at.left.x + 10, at.left.y]]);
  eq(await names(), ['Behind', 'L', 'R'], 'it adds');
  await press('Escape');
  assert(!(await js("window.__my3d.editorsOf('view3d')[0].api.circling()")), 'Esc ends it');
  await js('delete window.__my3d.settings.circleRadius');
  await press('b');
  await dragPath(around(at.right));
  eq(await names(), ['R'], 'B: one box');
});
await test('Mouse: right-click select: click selects, drag moves, the left click places the cursor, W is the menu', async () => {
  const at = await threeCubes();
  await js("import('/src/core/mouse.js').then((m) => { m.applyMousePreset(window.__my3d.settings, 'rightselect'); window.__my3d.applyPreferences(); })");
  await cdp.click(at.right.x, at.right.y, 'right');
  await frame();
  eq(await names(), ['R'], 'the right button selects');
  eq(await js("document.querySelectorAll('.menu').length"), 0, 'and opens no menu');
  const x0 = await doc("doc.objects.find((o) => o.name === 'L').location[0]");
  await dragPath([[at.left.x, at.left.y], [at.left.x + 30, at.left.y], [at.left.x + 60, at.left.y]], 'right');
  assert((await doc("doc.objects.find((o) => o.name === 'L').location[0]")) > x0 + 0.5, 'a drag moves what it began on');
  eq(await js("window.__my3d.editorsOf('view3d')[0].api.modal()"), null, 'and ends with the button');
  const c0 = await doc('doc.cursor');
  await cdp.click(at.empty.x, at.empty.y);
  await frame();
  assert(JSON.stringify(await doc('doc.cursor')) !== JSON.stringify(c0), 'the left button places the cursor');
  await press('w');
  assert((await js("document.querySelectorAll('.menu').length")) > 0, 'W opens the menu');
  await press('Escape');
  await js("window.__my3d.settings.mousePreset = 'standard'; window.__my3d.settings.selectButton = 'left'; window.__my3d.applyPreferences()");
});
await test('Control style: MyCAD\'s way at first; Preferences switch to Blender\'s and back, for the view and for objects', async () => {
  const at = await threeCubes();
  const e = at.empty;
  const R = () => doc("(({ location, rotation }) => ({ location, rotation }))(doc.objects.find((o) => o.name === 'R'))");
  const on = () => js("[...document.querySelectorAll('.style-card.on')].map((c) => c.dataset.testid)");
  const pick = async (id) => { await click('pref-tab-controls'); await click(`control-style-${id}`); await frame(); };
  await click('mouse-hints');
  await waitFor(() => exists('pref-tab-controls'), 3000);
  await click('pref-tab-controls');
  eq(await on(), ['control-style-direct'], 'what the program begins with');
  // The two cards are as large as each other, and nothing in them is cut off.
  const cards = await js("[...document.querySelectorAll('[data-testid=control-styles] .style-card')].map((c) => { const b = c.getBoundingClientRect(); return [Math.round(b.y), Math.round(b.width), Math.round(b.height), c.scrollWidth <= c.clientWidth && c.scrollHeight <= c.clientHeight]; })");
  eq(cards[0].slice(1), cards[1].slice(1), 'two equal cards');
  assert(cards[0][3], 'nothing is cut off');
  await cdp.screenshot(path.join(shots, 'preferences-style-direct.png'));
  await pick('blender');
  eq(await on(), ['control-style-blender'], 'chosen');
  eq(await js("['pref-emptyDrag', 'pref-objectDrag', 'pref-orbitAround'].map((id) => document.querySelector(`[data-testid=${id}]`).value)"), ['select', 'select', 'view'], 'the other pages go along');
  await cdp.screenshot(path.join(shots, 'preferences-style-blender.png'));
  await click('pref-tab-navigation');
  await js("(() => { const s = document.querySelector('[data-testid=pref-orbitAround]'); s.value = 'pointer'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await cdp.screenshot(path.join(shots, 'preferences-style-navigation.png'));
  eq(await on(), [], 'one option changed: neither style');
  await pick('blender');
  await press('Escape');
  await frame();
  // Blender: a left drag draws a box, on nothing and over an object; nothing moves, the view stays.
  const reset = async () => { await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.state.persp = true; v.state.wasPersp = false; v.setView(20, 20); v.state.target = [0, 0, 0]; v.draw(); })()"); await frame(); };
  const v0 = await viewState();
  const r0 = await R();
  await op('object.select_all', { action: 'DESELECT' });
  await dragPath([[at.right.x, at.right.y], [at.right.x + 20, at.right.y + 20], [at.right.x + 40, at.right.y + 40]]);
  eq([await names(), await R()], [['R'], r0], 'a box over an object');
  await dragPath([[e.x, e.y], [e.x + 20, e.y + 10], [e.x + 50, e.y + 20]]);
  eq([await names(), (await viewState()).yaw], [[], v0.yaw], 'and on nothing, where it deselects');
  // The middle button turns round the middle of the view, Shift moves it.
  await cdp.click(at.right.x, at.right.y);
  await reset();
  await dragPath([[e.x, e.y], [e.x + 20, e.y], [e.x + 60, e.y + 10]], 'middle');
  const v1 = await viewState();
  assert(Math.abs(v1.yaw - 20) > 10 && Math.hypot(...v1.target) < 1e-6, 'turned about the middle, not the selection');
  await dragPath([[e.x, e.y], [e.x + 20, e.y], [e.x + 60, e.y]], 'middle', 8);
  assert(Math.hypot(...(await viewState()).target) > 0.1, 'Shift moves the view');
  // Alt on the way holds it to an axis, flat; without Alt it goes on where it was.
  await reset();
  await mouseTo('mouseMoved', e.x, e.y);
  await mouseTo('mousePressed', e.x, e.y, { button: 'middle' });
  await mouseTo('mouseMoved', e.x + 20, e.y - 20, { button: 'middle' });
  await mouseTo('mouseMoved', e.x + 40, e.y - 40, { button: 'middle', modifiers: 1 });
  const held = await viewState();
  eq([Math.round(held.yaw), Math.round(held.pitch), held.persp], [0, 0, false], 'on the front view');
  await mouseTo('mouseMoved', e.x + 41, e.y - 40, { button: 'middle' });
  const loose = await viewState();
  assert(Math.abs(loose.yaw) > 0.5 && loose.persp, `free again: ${loose.yaw}`);
  await mouseTo('mouseReleased', e.x + 41, e.y - 40, { button: 'middle' });
  // Alt + middle drag: the next axis view. Turned away from it, the perspective comes back.
  await reset();
  await js("window.__my3d.editorsOf('view3d')[0].api.setView(0, 0)");
  eq((await viewState()).persp, false, 'flat along an axis');
  await dragPath([[e.x, e.y], [e.x + 20, e.y], [e.x + 40, e.y]], 'middle', 1);
  await sleep(300);
  const side = await viewState();
  nearTo(((Math.round(side.yaw) % 360) + 360) % 360, 270, 0, 'the scene goes with the pointer, as when it is turned by hand');
  await dragPath([[e.x, e.y], [e.x + 20, e.y + 10], [e.x + 40, e.y + 20]], 'middle');
  eq((await viewState()).persp, true, 'in perspective again');
  // G moves with the pointer until a click; the Move tool drags from anywhere.
  await threeCubes().then(() => js("window.__my3d.editorsOf('view3d')[0].api.setView(0, 0)"));
  await js("import('/src/core/mouse.js').then((m) => { m.applyControlStyle(window.__my3d.settings, 'blender'); window.__my3d.applyPreferences(); })");
  await cdp.click(at.right.x, at.right.y);
  await frame();
  eq(await names(), ['R'], 'chosen');
  const g0 = await R();
  await mouseTo('mouseMoved', e.x, e.y);
  await press('g');
  await mouseTo('mouseMoved', e.x + 20, e.y);
  await mouseTo('mouseMoved', e.x + 60, e.y);
  await cdp.click(e.x + 60, e.y);
  await frame();
  const g1 = await R();
  assert(g1.location[0] > g0.location[0] + 0.5, 'G moves it');
  await click('tool-move');
  await dragPath([[e.x, e.y + 20], [e.x - 20, e.y + 20], [e.x - 60, e.y + 20]]);
  assert((await R()).location[0] < g1.location[0] - 0.5, 'the Move tool from empty space');
  eq(await names(), ['R'], 'with the same selection');
  await click('tool-select');
  // And back: a drag on nothing turns the view again, a drag on an object moves it.
  await click('mouse-hints');
  await waitFor(() => exists('pref-tab-controls'), 3000);
  await pick('direct');
  eq(await on(), ['control-style-direct'], 'back');
  await press('Escape');
  await frame();
  const back = await threeCubes();
  const y0 = (await viewState()).yaw;
  await dragPath([[back.empty.x, back.empty.y], [back.empty.x + 20, back.empty.y], [back.empty.x + 50, back.empty.y]]);
  assert(Math.abs((await viewState()).yaw - y0) > 5, 'the view turns');
  const again = await threeCubes();
  const b0 = await R();
  await dragPath([[again.right.x, again.right.y], [again.right.x + 20, again.right.y], [again.right.x + 50, again.right.y]]);
  assert((await R()).location[0] > b0.location[0] + 0.3, 'the object moves');
});
await test('Navigation: zoom keeps the pointer, turning goes round the selection, trackball rolls, jumps glide', async () => {
  const at = await threeCubes();
  const wheel = async (x, y, d) => { await mouseTo('mouseWheel', x, y, { deltaX: 0, deltaY: d }); await frame(); };
  for (let i = 0; i < 4; i++) await wheel(at.right.x, at.right.y, -120);
  const near = await screenPos([3, 0, 0]);
  const far = await js("window.__my3d.editorsOf('view3d')[0].api.state.target[0]");
  assert(far > 0.5 && Math.abs(near.x - at.right.x) < 25, `what is under the pointer stays: ${near.x} against ${at.right.x}`);
  await threeCubes();
  await cdp.click(at.right.x, at.right.y);
  eq(await js('window.__my3d.settings.orbitAround ?? null'), null, 'nobody chose it: it is what the program does');
  const before = await screenPos([3, 0, 0]);
  await dragPath([[at.empty.x, at.empty.y], [at.empty.x + 60, at.empty.y], [at.empty.x + 120, at.empty.y]], 'right');
  const after = await screenPos([3, 0, 0]);
  assert(Math.hypot(after.x - before.x, after.y - before.y) < 2, 'the selection stays where it is on screen');
  assert(Math.abs((await viewState()).yaw) > 20, 'while the view turns');
  // Nothing selected, or the middle of the view chosen in Preferences: the target stays where it is.
  const target = async () => (await viewState()).target;
  const turn = () => dragPath([[at.empty.x, at.empty.y], [at.empty.x + 60, at.empty.y], [at.empty.x + 120, at.empty.y]], 'right');
  const same = (a, b) => Math.hypot(...a.map((c, i) => c - b[i])) < 1e-6;
  await js("window.__my3d.settings.orbitAround = 'view'");
  let t0 = await target();
  await turn();
  assert(same(await target(), t0), 'round the middle of the view');
  await js('delete window.__my3d.settings.orbitAround');
  await turn();
  assert(!same(await target(), t0), 'round the selection again');
  await op('object.select_all', { action: 'DESELECT' });
  t0 = await target();
  await turn();
  assert(same(await target(), t0), 'nothing selected: round the middle of the view');
  await js("window.__my3d.settings.orbitStyle = 'trackball'");
  await dragPath([[at.empty.x, at.empty.y], [at.empty.x + 40, at.empty.y + 60], [at.empty.x + 120, at.empty.y + 90], [at.empty.x + 200, at.empty.y + 10]], 'right');
  assert(Math.abs((await viewState()).roll) > 1, 'a trackball rolls');
  await js('delete window.__my3d.settings.orbitStyle');
  // Whether the system asks for less motion is the PC's setting (Windows: animation effects); both ways are set here.
  const motion = (value) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
  await motion('no-preference');
  await js("window.__my3d.editorsOf('view3d')[0].api.glideView(90, 0)");
  const s = await viewState();
  eq([s.yaw, s.pitch, s.roll], [90, 0, 0], 'the state is there at once');
  assert(await js("window.__my3d.editorsOf('view3d')[0].api.animating()"), 'the picture glides');
  await sleep(500);
  assert(!(await js("window.__my3d.editorsOf('view3d')[0].api.animating()")), 'and arrives');
  await motion('reduce');
  await js("window.__my3d.editorsOf('view3d')[0].api.glideView(0, 0)");
  assert(!(await js("window.__my3d.editorsOf('view3d')[0].api.animating()")), 'with less motion asked for, it jumps');
  await motion('');
});
// ── AI: a made-up server in the style of a local one, and of a cloud one that wants a key
const aiServer = { models: ['bge-m3:latest', 'tiny:1b', 'little-coder:7b'], answers: [], asked: [], hold: null };
const aiHttp = http.createServer(async (request, response) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  let body = '';
  for await (const part of request) body += part;
  if (request.method === 'OPTIONS') { response.writeHead(204, cors); response.end(); return; }
  if (request.url === '/api/tags') { response.writeHead(200, cors); response.end(JSON.stringify({ models: aiServer.models.map((name) => ({ name })) })); return; }
  if (request.url === '/v1/models') {
    const ok = request.headers.authorization === 'Bearer right-key';
    response.writeHead(ok ? 200 : 401, cors);
    response.end(ok ? '{"data":[{"id":"cloud-1"},{"id":"cloud-2"}]}' : '{"error":{"message":"wrong key"}}');
    return;
  }
  aiServer.asked.push(JSON.parse(body));
  const text = aiServer.answers.shift() ?? 'Hello.';
  response.writeHead(200, cors);
  for (let i = 0; i < text.length; i += 40) response.write(`${JSON.stringify({ message: { content: text.slice(i, i + 40) } })}\n`);
  if (aiServer.hold) await aiServer.hold;
  response.end('{"message":{"content":""},"done_reason":"stop"}\n');
});
await new Promise((resolve) => { aiHttp.listen(0, '127.0.0.1', resolve); });
const aiUrl = `http://127.0.0.1:${aiHttp.address().port}`;
const aiOff = () => js("(() => { const a = window.__my3d; a.ai.disconnect(); a.assistant.talk.clear(); a.toggleAssistant(false); sessionStorage.clear(); })()");
const aiReady = async () => { await js(`(() => { const a = window.__my3d; a.ai.config({ id: 'ollama' }).url = ${JSON.stringify(aiUrl)}; a.ai.config({ id: 'ollama' }).model = ''; })()`); await js("void window.__my3d.ai.select('ollama')"); await waitFor(() => js("window.__my3d.ai.state.status === 'ready'"), 5000); };
const answerWith = (code) => `Here it is.\n\`\`\`python\n${code}\n\`\`\``;
const typeText = async (id, text) => { await click(id); await cdp.send('Input.insertText', { text }); await frame(); };

await test('AI: choosing one in the Preferences connects to it, and the model can be changed; the title bar has nothing of it', async () => {
  eq(await js("document.querySelectorAll('.topbar [data-icon=ai], .ws-bar [data-icon=ai]').length"), 0, 'no AI button in the bars');
  await js(`window.__my3d.ai.config({ id: 'ollama' }).url = ${JSON.stringify(aiUrl)}; window.__my3d.ai.config({ id: 'ollama' }).model = ''; window.__my3d.openSettings('ai')`);
  await waitFor(() => exists('pref-ai-provider'), 3000);
  const pick = (id, value) => js(`(() => { const s = document.querySelector('[data-testid=${id}]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  eq(await js("['', 'ollama', 'claude', 'openai', 'gemini', 'custom'].every((x) => [...document.querySelector('[data-testid=pref-ai-provider]').options].some((o) => o.value === x))"), true, 'all are listed');
  eq(await js("document.querySelector('[data-testid=pref-ai-provider]').value"), '', 'nothing is chosen at first');
  await pick('pref-ai-provider', 'ollama');
  await waitFor(() => js("window.__my3d.ai.state.status === 'ready'"), 5000);
  eq(await js("[window.__my3d.ai.state.models, window.__my3d.settings.ai.providers.ollama.model]"), [['tiny:1b', 'little-coder:7b'], 'little-coder:7b'], 'models that can chat');
  await frame();
  await cdp.screenshot(path.join(shots, 'ai-preferences.png'));
  await pick('pref-ai-model', 'tiny:1b');
  eq(await js('window.__my3d.settings.ai.providers.ollama.model'), 'tiny:1b', 'the other model');
  await click('pref-ai-open');
  eq(await js('window.__my3d.settings.aiOpen'), true, 'the assistant opens from there');
  await click('pref-ai-disconnect');
  eq(await js('[window.__my3d.ai.state.status, window.__my3d.settings.ai.provider]'), ['off', null], 'off again');
  await press('Escape');
  await click('ai-settings');
  await waitFor(() => exists('pref-ai-provider'), 3000);
  await press('Escape');
  await frame();
  await aiOff();
});
await test('AI: a missing key is asked for in a window, and a wrong one is said there', async () => {
  await js(`window.__my3d.ai.config({ id: 'openai' }).url = ${JSON.stringify(`${aiUrl}/v1`)}`);
  await js("void window.__my3d.ai.select('openai')");
  await waitFor(() => exists('ai-key'), 5000);
  await typeText('ai-key', 'bad-key');
  await click('ai-prompt-ok');
  await waitFor(() => js("document.querySelector('[data-testid=ai-problem]').textContent.includes('wrong key')"), 5000);
  await cdp.screenshot(path.join(shots, 'ai-key.png'));
  await js("document.querySelector('[data-testid=ai-key]').value = ''");
  await typeText('ai-key', 'right-key');
  await press('Enter');
  await waitFor(() => js("window.__my3d.ai.state.status === 'ready'"), 5000);
  eq(await exists('ai-key'), false, 'the window is gone');
  eq(await js("JSON.stringify(localStorage).includes('right-key') || JSON.stringify(window.__my3d.settings).includes('right-key')"), false, 'the key is in no setting');
  await aiOff();
  await js("window.__my3d.ai.config({ id: 'openai' }).url = 'https://api.openai.com/v1'");
});
await test('AI: the assistant builds in the scene, corrects itself, and one undo takes it back', async () => {
  await aiReady();
  await waitFor(() => exists('ai-input'), 3000);
  await cdp.screenshot(path.join(shots, 'ai-panel-empty.png'));
  const before = await doc('doc.objects.length');
  aiServer.asked = [];
  aiServer.answers = [answerWith('import bpy\nbpy.ops.mesh.primitive_cone_add()\nbpy.context.object.nonsense = 1'), answerWith("import bpy\nfor i in range(4):\n    bpy.ops.mesh.primitive_cylinder_add(radius=0.1, depth=1, location=(i - 1.5, 2, 0.5))\n    bpy.context.object.name = f'Post{i}'\nprint('posts done')")];
  await typeText('ai-input', 'four posts');
  await press('Enter');
  await waitFor(() => js("!window.__my3d.assistant.talk.busy && window.__my3d.assistant.talk.items.length > 2"), 8000);
  eq(await doc('doc.objects.length'), before + 4, 'four posts and no cone');
  eq(aiServer.asked.length, 2, 'asked, then corrected');
  assert(aiServer.asked[0].messages.at(-1).content.includes('"Cube" MESH'), 'the scene goes along');
  assert(aiServer.asked[1].messages.at(-1).content.includes('nonsense'), 'the error goes back');
  await frame();
  assert((await js("document.querySelector('[data-testid=ai-list]').textContent")).includes('posts done'), 'what it printed is shown');
  eq(await js("[...document.querySelectorAll('.area-header')].flatMap((head) => { const r = head.getBoundingClientRect(); return [...head.querySelectorAll('button, input, select')].filter((x) => x.offsetParent && x.getBoundingClientRect().right > r.right + 0.5).map((x) => x.title || x.dataset.testid || x.className); })"), [], 'no header is cut off beside the panel');
  await cdp.screenshot(path.join(shots, 'ai-panel.png'));
  const fit = await js("(() => { const p = document.querySelector('[data-testid=side-panel-ai]'); const r = p.getBoundingClientRect(); return { clipped: [...p.querySelectorAll('.btn')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent), tall: [...new Set([...p.querySelectorAll('.ai-buttons .btn')].map((b) => Math.round(b.getBoundingClientRect().height)))], right: innerWidth - r.right }; })()");
  eq(fit.clipped, [], 'no button is cut');
  eq(fit.tall.length, 1, 'buttons of one height');
  await click('ai-undo');
  eq(await doc('doc.objects.length'), before, 'one undo');
  await aiOff();
});
await test('AI: an answer can be stopped, and a script waits when running by itself is off', async () => {
  await aiReady();
  await js("window.__my3d.toggleAssistant(true); window.__my3d.settings.ai.autoRun = false");
  let release;
  aiServer.hold = new Promise((resolve) => { release = resolve; });
  aiServer.answers = ['Let me think about that'];
  await typeText('ai-input', 'hm');
  await click('ai-send');
  await waitFor(() => js("document.querySelector('[data-testid=ai-list]').textContent.includes('Let me think')"), 5000);
  await click('ai-stop');
  await waitFor(() => js("!window.__my3d.assistant.talk.busy"), 3000);
  release();
  aiServer.hold = null;
  eq(await js("window.__my3d.assistant.talk.items.at(-1).state"), 'stopped', 'stopped');
  const before = await doc('doc.objects.length');
  aiServer.answers = [answerWith('import bpy\nbpy.ops.mesh.primitive_cube_add()')];
  await typeText('ai-input', 'a cube');
  await press('Enter');
  await waitFor(() => exists('ai-run'), 5000);
  eq(await doc('doc.objects.length'), before, 'nothing ran yet');
  await click('ai-run');
  eq(await doc('doc.objects.length'), before + 1, 'it ran on the button');
  await js('window.__my3d.settings.ai.autoRun = true');
  await aiOff();
});
await test('AI: the Preferences page chooses, connects and says the state', async () => {
  await js(`window.__my3d.ai.config({ id: 'ollama' }).url = ${JSON.stringify(aiUrl)}; window.__my3d.openSettings('ai')`);
  await waitFor(() => exists('pref-ai-provider'), 5000);
  await js("(() => { const s = document.querySelector('[data-testid=pref-ai-provider]'); s.value = 'ollama'; s.dispatchEvent(new Event('change')); })()");
  await waitFor(() => js("document.querySelector('[data-testid=pref-ai-state]')?.textContent === 'Connected'"), 5000);
  await frame();
  await cdp.screenshot(path.join(shots, 'preferences-ai.png'));
  eq(await js("[...document.querySelectorAll('[data-testid=pref-ai-model] option')].map((o) => o.value)"), ['tiny:1b', 'little-coder:7b'], 'its models');
  await js("document.querySelector('[data-testid=pref-ai-sendScene]').click()");
  eq(await js('window.__my3d.settings.ai.sendScene'), false, 'a setting');
  await js("document.querySelector('[data-testid=pref-ai-sendScene]').click(); window.__my3d.closeAllDialogs()");
  await aiOff();
});
/** A right click in the middle of the 3D view: it opens the menu and leaves the selection as it is. */
const contextOpen = async () => { const r = await viewRect(); await cdp.click(r.cx, r.cy, 'right'); await frame(); await waitFor(() => rect('.menu'), 3000); };
/** Rows of the open menus by test id: each hovered, the last clicked. */
async function contextWalk(...ids) {
  for (const [i, id] of ids.entries()) {
    const q = await waitFor(() => rect(`.menu [data-testid="${id}"]`), 3000);
    await moveTo(q.cx, q.cy);
    if (i === ids.length - 1) await cdp.click(q.cx, q.cy);
    await frame();
  }
}
const menuHead = () => js("document.querySelector('.menu .menu-heading')?.textContent ?? null");
await test('Context menu: what is selected comes first, with what its kind needs; with nothing selected, adding', async () => {
  await op('object.select_all', { action: 'DESELECT' });
  await contextOpen();
  eq(await menuHead(), 'Nothing selected', 'the head');
  eq([await exists('quick-add'), await exists('quick-select-all'), await exists('menu-ai')], [true, true, true], 'adding, selecting and the AI');
  eq(await js("Boolean(document.querySelector('.menu [data-op=\"object.delete\"]'))"), false, 'no object tools for nothing');
  await contextWalk('quick-add');
  assert(await js("[...document.querySelectorAll('.menu[data-level=\"1\"] .menu-item')].some((x) => x.textContent.includes('Mesh'))"), 'the Add menu opens beside it');
  await press('Escape');
  await op('mesh.primitive_cube_add');
  await contextOpen();
  eq(await menuHead(), `${await doc('active.name')} · Mesh`, 'a mesh is named');
  eq([await exists('quick-mode-EDIT'), await exists('quick-mode-SCULPT'), await exists('quick-material'), await exists('quick-modifier'), await exists('quick-rename'), await exists('menu-ai')], [true, true, true, true, true, true], 'what a mesh needs');
  eq(await js("Boolean(document.querySelector('.menu [data-op=\"object.delete\"]'))"), true, 'the object tools follow');
  eq(await js("[...document.querySelectorAll('.menu-sep')].length > 0 && !document.querySelector('.menu > .menu-sep:first-child, .menu > .menu-sep:last-child')"), true, 'no separator at an end');
  await cdp.screenshot(path.join(shots, 'context-menu-mesh.png'));
  eq(await js("(() => { const m = document.querySelector('.menu'); return m.scrollHeight <= m.clientHeight + 1 && m.getBoundingClientRect().bottom <= innerHeight; })()"), true, 'the menu fits the window without scrolling');
  await contextWalk('menu-more-tools');
  assert(await js("Boolean(document.querySelector('.menu[data-level=\"1\"] [data-testid=menu-quad-remesh]'))"), 'the rarer tools are one level down');
  await press('Escape');
  await contextOpen();
  await contextWalk('quick-modifier', 'quick-modifier-BEVEL');
  eq(await doc('active.modifiers.map((m) => m.type)'), ['BEVEL'], 'a modifier from the menu');
  await contextOpen();
  await contextWalk('quick-material', 'quick-material-new');
  const made = await doc('doc.materials.find((m) => m.id === active.materials[0])?.name ?? null');
  assert(made, 'a new material on it');
  await op('object.light_add', { kind: 'POINT' });
  const energy = await doc('active.data.energy');
  await contextOpen();
  eq(await menuHead(), `${await doc('active.name')} · Light`, 'a light is named');
  eq([await exists('quick-material'), await exists('quick-modifier')], [false, false], 'a light has no materials or modifiers');
  await cdp.screenshot(path.join(shots, 'context-menu-light.png'));
  await contextWalk('quick-light-type', 'quick-light-SUN');
  eq(await doc('active.data.kind'), 'SUN', 'its type');
  await contextOpen();
  await contextWalk('quick-light-brighter');
  eq(await doc('active.data.energy'), energy * 2, 'twice as bright');
  await js('window.__my3d.undo()');
  eq(await doc('active.data.energy'), energy, 'one undo step');
  await op('object.select_all', { action: 'DESELECT' });
});
await test('Context menu: the AI is asked about the selected object by name; its script is one undo step; "..." waits for words', async () => {
  await aiReady();
  await op('mesh.primitive_cube_add');
  await js("(() => { const d = window.__my3d.doc; d.objects.find((o) => o.id === d.activeId).name = 'Crate'; window.__my3d.commit('Rename'); })()");
  aiServer.asked = [];
  aiServer.answers = [answerWith("import bpy\nbpy.data.objects['Crate'].scale = (2, 2, 2)")];
  await contextOpen();
  await contextWalk('menu-ai');
  await cdp.screenshot(path.join(shots, 'context-menu-ai.png'));
  await contextWalk('ai-ask-material');
  await waitFor(() => js('!window.__my3d.assistant.talk.busy && window.__my3d.assistant.talk.items.length >= 2'), 8000);
  assert(aiServer.asked[0].messages.at(-1).content.includes('"Crate" (mesh)'), 'the selection is named');
  eq(await doc('active.scale'), [2, 2, 2], 'the script ran');
  await click('ai-undo');
  eq(await doc('active.scale'), [1, 1, 1], 'one undo');
  aiServer.asked = [];
  await contextOpen();
  await contextWalk('menu-ai', 'ai-ask-ask');
  eq(await js("document.querySelector('[data-testid=ai-input]').value"), 'About "Crate" (mesh): ', 'written for the user to finish');
  eq(aiServer.asked.length, 0, 'and not sent');
  await js("document.querySelector('[data-testid=ai-input]').value = ''");
  await aiOff();
  // Without an AI the request waits in the box until one is chosen.
  await contextOpen();
  await contextWalk('menu-ai', 'ai-ask-explain');
  eq([await js('window.__my3d.settings.aiOpen'), (await js("document.querySelector('[data-testid=ai-input]').value")).startsWith('What is "Crate" (mesh)')], [true, true], 'the panel opens with it');
  await js("document.querySelector('[data-testid=ai-input]').value = ''; window.__my3d.toggleAssistant(false)");
});
const dblclickAt = async (x, y) => {
  for (const clickCount of [1, 2]) { await mouseTo('mousePressed', x, y, { button: 'left', clickCount }); await mouseTo('mouseReleased', x, y, { button: 'left', clickCount }); }
  await frame();
};
const switchSecondArea = async (type) => {
  const sw = await js("(() => { const el = [...document.querySelectorAll('.editor-switch')][1]; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await cdp.click(sw.x, sw.y);
  await frame();
  await click(`set-editor-${type}`);
  await frame();
};
const fbRows = () => js("[...document.querySelectorAll('[data-testid=fb-list] .fb-row')].map((r) => r.dataset.testid.slice(7))");
await test('File Browser: folders are walked, filtered and searched; a mesh is imported and a script opens as a text', async () => {
  await js(`import('/src/platform/folders.js').then((m) => {
    const tree = { '/proj': [{ name: 'models', dir: true }, { name: 'box.obj', size: 2048 }, { name: 'notes.py', size: 12 }, { name: 'tool.exe' }, { name: '.git', dir: true, hidden: true }], '/proj/models': [{ name: 'tri.obj', size: 30 }] };
    const files = { '/proj/box.obj': 'v 0 0 0\\nv 1 0 0\\nv 0 1 0\\nv 1 1 0\\nf 1 2 4 3\\n', '/proj/notes.py': 'print(1)\\n', '/proj/models/tri.obj': 'v 0 0 0\\nv 1 0 0\\nv 0 1 0\\nf 1 2 3\\n' };
    const full = (e) => ({ dir: false, size: 0, modified: 0, hidden: false, ...e });
    m.useFolderSource({
      list: async (path) => { const p = path || '/proj'; if (!tree[p]) throw new Error('no ' + p); return { path: p, parent: p === '/proj' ? null : '/proj', entries: tree[p].map(full) }; },
      places: async () => [{ name: 'Project', path: '/proj', kind: 'home' }],
      read: (path) => ({ name: path.split('/').pop(), path, text: async () => files[path], bytes: async () => new TextEncoder().encode(files[path]) }),
    });
  })`);
  await switchSecondArea('files');
  await waitFor(() => exists('fb-row-models'), 5000);
  eq(await fbRows(), ['models', 'box.obj', 'notes.py'], 'folders first; what cannot be opened and hidden files are left out');
  assert((await js("document.querySelector('[data-testid=\"fb-row-box.obj\"] .fb-size').textContent")) === '2.0 KB', 'sizes as people read them');
  await cdp.screenshot(path.join(shots, 'file-browser.png'));
  await js("(() => { const s = document.querySelector('[data-testid=fb-filter]'); s.value = 'ALL'; s.dispatchEvent(new Event('change')); })()");
  eq(await fbRows(), ['models', 'box.obj', 'notes.py', 'tool.exe'], 'all files');
  await click('fb-hidden');
  eq((await fbRows())[0], '.git', 'hidden ones on request');
  await click('fb-hidden');
  await typeText('fb-search', 'note');
  eq(await fbRows(), ['notes.py'], 'search');
  await js("(() => { const s = document.querySelector('[data-testid=fb-search]'); s.value = ''; s.dispatchEvent(new Event('input')); })()");
  const models = await rect('[data-testid="fb-row-models"]');
  await dblclickAt(models.cx, models.cy);
  await waitFor(() => exists('fb-row-tri.obj'), 3000);
  eq(await js("[...document.querySelectorAll('[data-testid=fb-crumbs] .fb-crumb')].map((c) => c.textContent)"), ['/', 'proj', 'models'], 'where it is');
  await click('fb-back');
  await waitFor(() => exists('fb-row-box.obj'), 3000);
  const before = await doc('doc.objects.length');
  const box = await rect('[data-testid="fb-row-box.obj"]');
  await dblclickAt(box.cx, box.cy);
  await waitFor(async () => (await doc('doc.objects.length')) === before + 1, 5000);
  const notes = await rect('[data-testid="fb-row-notes.py"]');
  await cdp.click(notes.cx, notes.cy);
  await press('Enter');
  await waitFor(() => doc("doc.texts.some((x) => x.name === 'notes.py' && x.body === 'print(1)\\n')"), 3000);
  await js("import('/src/platform/folders.js').then((m) => m.useFolderSource(null))");
  await switchSecondArea('timeline');
});
await test('Transform: Shift is fine, Shift+Z keeps to the ground plane', async () => {
  const at = await threeCubes();
  await cdp.click(at.right.x, at.right.y);
  const loc = () => doc("[...doc.objects.find((o) => o.name === 'R').location]");
  const slide = async (modifiers, key = null) => {
    await js("window.__my3d.doc.objects.find((o) => o.name === 'R').location = [3, 0, 0]");
    await moveTo(at.empty.x, at.empty.y);
    await press('g');
    if (key) await press(key, { shift: true });
    for (const d of [20, 40, 60]) await mouseTo('mouseMoved', at.empty.x + d, at.empty.y - d, { modifiers });
    await frame();
    const out = await loc();
    await press('Escape');
    return out;
  };
  const coarse = (await slide(0))[0] - 3;
  const fine = (await slide(8))[0] - 3;
  assert(coarse > 0.3 && Math.abs(fine / coarse - 0.1) < 0.02, `a tenth: ${fine} of ${coarse}`);
  await js("window.__my3d.editorsOf('view3d')[0].api.setView(20, 40)");
  await frame();
  const flat = await slide(0, 'z');
  assert(Math.abs(flat[2]) < 1e-6 && Math.hypot(flat[0] - 3, flat[1]) > 0.3, `on the plane: ${flat}`);
});
await test('Grid: five by five, and the spacing follows the zoom by powers of five', async () => {
  const info = () => js("window.__my3d.editorsOf('view3d')[0].api.gridInfo()");
  const zoomTo = async (d) => { await js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.state.dist = ${d}; v.draw(); })()`); await frame(); };
  const seen = [];
  for (const d of [2, 10, 60, 300]) {
    await zoomTo(d);
    const g = await info();
    eq(g.major / g.spacing, 5, 'five cells to a major line');
    assert(g.spacing > d / 25 && g.spacing <= d / 4, `at ${d} the spacing is ${g.spacing}`);
    assert(g.lines > 1000, 'the grid is drawn');
    assert(g.behind, 'it is drawn behind the shapes');
    seen.push(g.spacing);
  }
  eq(seen, [0.2, 1, 5, 25], 'each zoom step redraws it');
  // Looking along an axis, it stands across the view instead of collapsing to a line.
  const planeAt = async (yaw, pitch) => { await js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.setView(${yaw}, ${pitch}); v.draw(); })()`); await frame(); return (await info()).plane; };
  eq(await planeAt(0, 0), 'XZ', 'front');
  const edgeOn = await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; const a = v.project([0, 0, 0]); const b = v.project([0, 1, 0]); return Math.hypot(a.x - b.x, a.y - b.y); })()");
  assert(edgeOn < 1, `looking from the front the Y axis is a point: ${edgeOn}`);
  eq(await planeAt(90, 0), 'YZ', 'side');
  eq(await planeAt(30, 25), 'XY', 'any other view has the floor');
  // Moving along keeps the grid under the view.
  await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.state.dist = 10; v.state.target = [500, -300, 0]; v.draw(); })()");
  const bounds = await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; let reach = null; v.scene.traverse((o) => { if (o.isLineSegments && o.geometry.attributes.position.count > 5000 && !reach) { o.geometry.computeBoundingBox(); reach = o.geometry.boundingBox; } }); return { x0: reach.min.x, x1: reach.max.x }; })()");
  assert(bounds.x0 < 500 && bounds.x1 > 500, `the grid follows: ${JSON.stringify(bounds)}`);
  await js("(() => { const v = window.__my3d.editorsOf('view3d')[0].api; v.state.target = [0, 0, 0]; v.frameAll(); })()");
  await frame();
  await cdp.screenshot(path.join(shots, 'grid.png'));
});
await test('Minimum width: switching language leaves it unchanged, and it holds the wider language', async () => {
  await sleep(120);
  const widths = [await js('window.__my3d.minWidth')];
  for (let i = 0; i < 2; i++) {
    await click('language');
    await frame();
    await sleep(120);
    widths.push(await js('window.__my3d.minWidth'));
  }
  eq(new Set(widths).size, 1, `the same in both languages: ${widths}`);
  eq(await js("document.querySelector('.app').style.minWidth"), `${widths[0]}px`, 'the page holds it');
  assert(widths[0] <= 1600, `it fits: ${widths[0]}`);
});
await test('Top bar: the theme button is left of the theme dropdown', async () => {
  const [a, b] = await Promise.all([rect(tid('theme-next')), rect(tid('theme'))]);
  assert(a.x + a.w <= b.x + 1, `${a.x} and ${b.x}`);
});
await test('About: icon left, description right, the rest in a left-aligned list with the build and the author', async () => {
  await click('about');
  await waitFor(() => exists('about-body'), 3000);
  const out = await js(`(() => { const r = (id) => document.querySelector('[data-testid=' + id + ']').getBoundingClientRect(); const icon = r('about-icon'); const text = r('about-text'); const list = r('about-list'); const lines = [...document.querySelectorAll('.about-line')]; return { side: icon.right <= text.left && icon.top < text.bottom && text.top < icon.bottom, below: list.top >= Math.max(icon.bottom, text.bottom), lefts: new Set(lines.map((l) => Math.round(l.getBoundingClientRect().left))).size, vertical: lines.every((l, i) => !i || l.getBoundingClientRect().top >= lines[i - 1].getBoundingClientRect().bottom), text: document.querySelector('[data-testid=about-list]').textContent, scrolls: (() => { const b = document.querySelector('[data-testid=dialog-about] .dialog-body'); return b.scrollHeight > b.clientHeight + 1; })() }; })()`);
  assert(out.side, 'the icon is left of the description');
  assert(out.below, 'the list is below them');
  eq(out.lefts, 1, 'left aligned');
  assert(out.vertical, 'one above the other');
  assert(out.text.includes('SHKWON(knix008@naver.com)'), 'the author');
  assert(/Built/.test(out.text) && /Build Type/.test(out.text), `the build: ${out.text}`);
  eq(out.scrolls, false, 'no scroll bar');
  await cdp.screenshot(path.join(shots, 'about.png'));
  await click('about-licenses');
  await waitFor(() => exists('licenses'), 3000);
  assert(await js("['three.js', 'Copyright 2018 Intel Corporation', 'Lukas Hosek', 'Apache License', 'Rust libraries'].every((x) => document.querySelector('[data-testid=licenses]').textContent.includes(x))"), 'the notices of what others made');
  await press('Escape');
  await press('Escape');
  await frame();
});
await test('Panels: side panels have an icon, a title and a button to fold them', async () => {
  await click('ws-layout');
  await frame();
  const width = (sel) => js(`document.querySelector('${sel}').getBoundingClientRect().width`);
  // The right column.
  for (const id of ['outliner', 'properties']) {
    assert(await exists(`area-title-${id}`), `${id} has a title`);
    assert(await exists(`side-collapse-${id}`), `${id} can fold`);
    assert(await js(`Boolean(document.querySelector('[data-testid=area-${id}] .area-header svg'))`), `${id} has an icon`);
  }
  const view = '[data-testid=area-view3d]';
  const wide = await width(view);
  await click('side-collapse-outliner');
  await frame();
  await sleep(60);
  assert(await exists('side-strip'), 'a strip is left');
  assert(!(await exists('area-outliner')), 'the column is gone');
  assert((await width(view)) > wide + 100, 'the view takes the room');
  await click('side-expand');
  await frame();
  await sleep(60);
  assert(await exists('area-outliner'), 'it comes back');
  eq(Math.round(await width(view)), Math.round(wide), 'as wide as before');
  // Inside the editors.
  for (const [ws, id] of [['video', 'seq-props'], ['tracking', 'clip-tracks'], ['assets', 'asset-catalogs']]) {
    await click(`ws-${ws}`);
    await frame();
    await sleep(120);
    const sel = `[data-testid=side-panel-${id}]`;
    assert(await js(`Boolean(document.querySelector('${sel} .side-head svg')) && document.querySelector('${sel} .side-title').textContent.length > 0`), `${id}: icon and title`);
    const open = await width(sel);
    await click(`side-fold-${id}`);
    await frame();
    assert((await width(sel)) < 40 && (await width(sel)) < open, `${id} folds`);
    await click(`side-fold-${id}`);
    await frame();
    eq(await width(sel), open, `${id} unfolds`);
  }
  // The 3D view's sidebar.
  await click('ws-layout');
  await frame();
  await sleep(100);
  await click('nav-sidebar');
  await frame();
  await sleep(100);
  assert(await js("document.querySelector('[data-testid=sidebar] .side-title').textContent.length > 0"), 'the sidebar has a title');
  await click('sidebar-fold');
  await frame();
  await sleep(60);
  eq(await js("document.querySelector('[data-testid=sidebar]').style.display"), 'none', 'it folds');
});
await test('Guide: a tree of the structure on the left; text size and language at the top', async () => {
  const out = await js(`(async () => {
    localStorage.removeItem('my3d.docFont');
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:700px;z-index:99;background:#fff';
    f.src = './doc/UsersGuide.html';
    document.body.append(f);
    await new Promise((r) => { f.onload = r; });
    const d = f.contentDocument;
    await new Promise((r) => setTimeout(r, 80));
    const main = d.querySelector('main');
    const fontOf = () => parseFloat(f.contentWindow.getComputedStyle(main).fontSize);
    const tree = d.querySelector('.doc-tree').getBoundingClientRect();
    const mainBox = main.getBoundingClientRect();
    const top = d.querySelector('.doc-top').getBoundingClientRect();
    const result = { treeLeft: tree.right <= mainBox.left + 1, topAbove: top.bottom <= tree.top + 1 && top.bottom <= mainBox.top + 1, l2: d.querySelectorAll('.doc-tree a.l2').length, l3: d.querySelectorAll('.doc-tree a.l3').length };
    const before = fontOf();
    d.getElementById('doc-font-up').click();
    d.getElementById('doc-font-up').click();
    result.grew = fontOf() - before;
    result.value = d.getElementById('doc-font-value').textContent;
    { const down = d.getElementById('doc-font-down').getBoundingClientRect(); const up = d.getElementById('doc-font-up').getBoundingClientRect(); const v = d.getElementById('doc-font-value').getBoundingClientRect(); const mid = (v.left + v.right) / 2; result.between = down.right <= v.left && v.right <= up.left && Math.abs(mid - (down.right + up.left) / 2) < 2; }
    { const width = () => d.querySelector('.doc-tree').getBoundingClientRect().width; const open = width(); d.getElementById('doc-tree-fold').click(); const shut = width(); d.getElementById('doc-tree-fold').click(); result.fold = shut < 60 && width() === open && Boolean(d.querySelector('.doc-tree-head svg')) && d.querySelector('.doc-tree-name').textContent.length > 0; localStorage.removeItem('my3d.docTree'); }
    result.saved = localStorage.getItem('my3d.docFont');
    d.getElementById('doc-font-reset').click();
    result.reset = fontOf() === before;
    const last = [...d.querySelectorAll('.doc-tree a.l2')].at(-1);
    d.getElementById(last.getAttribute('href').slice(1)).scrollIntoView();
    main.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 60));
    result.marked = d.querySelector('.doc-tree a.on')?.getAttribute('href') !== d.querySelector('.doc-tree a').getAttribute('href');
    result.lang = d.getElementById('doc-lang').getAttribute('href');
    result.flag = d.querySelector('#doc-lang svg')?.getAttribute('data-testid');
    const en = await fetch('./doc/UsersGuide.en.html').then((r) => r.text());
    result.flagEn = /id="doc-lang"[^>]*><svg[^>]*data-testid="flag-([a-z]+)"/.exec(en)?.[1];
    result.target = d.getElementById(result.lang.split('#')[1]) !== null;
    f.remove();
    localStorage.removeItem('my3d.docFont');
    return result;
  })()`);
  assert(out.treeLeft, 'the tree is on the left');
  assert(out.topAbove, 'the tools are on top');
  assert(out.l2 >= 10 && out.l3 >= 5, `the tree has both levels: ${out.l2}, ${out.l3}`);
  eq(out.grew, 2, 'two steps larger');
  eq(out.value, '17px', 'the size in px shows');
  assert(out.between, 'between the two buttons, centred');
  assert(out.fold, 'the tree folds and unfolds');
  eq(out.saved, '17', 'remembered');
  assert(out.reset, 'the value resets it');
  assert(out.marked, 'scrolling moves the mark in the tree');
  assert(out.lang.startsWith('UsersGuide.en.html#s') && out.target, `the language link keeps the place: ${out.lang}`);
  eq(out.flag, 'flag-en', 'a Korean page shows the British flag');
  eq(out.flagEn, 'ko', 'an English page shows the Korean flag');
});
await test('Samples: File › Samples opens a gallery; a sample with a simulation bakes itself', async () => {
  await click('menu-file');
  await click('menu-samples');
  await frame();
  await sleep(200);
  await waitFor(() => js("Boolean(window.__my3d.query('[data-testid=\"sample-smoke-plume\"]'))"), 4000);
  await js(`(async () => { const list = await (await fetch('./sample/index.json')).json(); const s = list.find((x) => x.id === 'smoke-plume'); await window.__my3d.openSample({ ...s }); })()`);
  await frame();
  await sleep(300);
  await js('window.__my3d.closeAllDialogs()');
  eq(await js("window.__my3d.doc.name"), 'Smoke Plume', 'opened');
  await waitFor(() => js("import('/src/core/simulation.js').then((m) => m.simBaked(window.__my3d.doc.objects.find((o) => o.smoke)))"), 30000);
  await js('window.__my3d.setFrame(40)');
  await frame();
  await sleep(100);
  await cdp.screenshot(path.join(shots, 'sample-smoke.png'));
  await op('ptcache.free_all');
});

// ───────────────────────── files other programs have to read

await test('the FBX we write is read by another program\'s parser (three.js FBXLoader)', async () => {
  const out = await js(`Promise.all([import('/src/core/formats.js'), import('/src/core/mesh.js'), import('/node_modules/three/examples/jsm/loaders/FBXLoader.js')]).then(([f, m, l]) => {
    const bytes = f.exportFBX([{ name: 'Box', mesh: m.cubeMesh(2), material: { name: 'Red', baseColor: [1, 0, 0] } }]);
    const group = new l.FBXLoader().parse(bytes.buffer, '');
    let triangles = 0;
    const names = [];
    group.traverse((o) => { if (o.isMesh) { names.push(o.name); triangles += o.geometry.getAttribute('position').count / 3; } });
    let box = null;
    group.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); box = o.geometry.boundingBox.max.toArray(); } });
    return { triangles, names, box };
  })`);
  eq(out.triangles, 12, 'a cube is 12 triangles once triangulated');
  eq(out.names, ['Box'], 'name');
  eq(out.box.map((x) => Math.round(Math.abs(x))), [1, 1, 1], 'size');
});
await test('the Collada we write is well-formed XML to a real XML parser', async () => {
  const out = await js(`Promise.all([import('/src/core/formats.js'), import('/src/core/mesh.js')]).then(([f, m]) => {
    const text = f.exportDAE([{ name: 'A & <B>', mesh: m.cubeMesh(2), material: { name: 'Red', baseColor: [1, 0, 0] } }]);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    return { error: doc.querySelector('parsererror')?.textContent ?? null, polylists: doc.getElementsByTagName('polylist').length, name: doc.getElementsByTagName('node')[0].getAttribute('name'), up: doc.getElementsByTagName('up_axis')[0].textContent };
  })`);
  eq(out, { error: null, polylists: 1, name: 'A & <B>', up: 'Z_UP' }, 'parsed');
});
await test('File menu: every new format is offered, for import and for export', async () => {
  await click('menu-file');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'menu-import').click()");
  await frame();
  for (const op of ['import_scene.blend', 'import_scene.fbx', 'wm.usd_import', 'wm.collada_import']) assert(await exists(`op-${op}`), op);
  await press('Escape');
  await click('menu-file');
  await js("[...document.querySelectorAll('.menu .menu-item')].find((x) => x.dataset.testid === 'menu-export').click()");
  await frame();
  for (const op of ['export_scene.fbx', 'wm.usd_export', 'wm.collada_export']) assert(await exists(`op-${op}`), op);
  await press('Escape');
});
await test('a dropped .usda and .dae land in the scene', async () => {
  const count = await js(`(async () => {
    const [f, m] = await Promise.all([import('/src/core/formats.js'), import('/src/core/mesh.js')]);
    const app = window.__my3d;
    const before = app.doc.objects.length;
    await app.importDropped(new File([f.exportUSDA([{ name: 'FromUSD', mesh: m.cubeMesh(1) }])], 'a.usda'));
    await app.importDropped(new File([f.exportDAE([{ name: 'FromDAE', mesh: m.cubeMesh(1) }])], 'b.dae'));
    await app.importDropped(new File([f.exportFBX([{ name: 'FromFBX', mesh: m.cubeMesh(1) }])], 'c.fbx'));
    return { added: app.doc.objects.length - before, names: app.doc.objects.slice(before).map((o) => o.name) };
  })()`);
  eq(count, { added: 3, names: ['FromUSD', 'FromDAE', 'FromFBX'] }, 'imported');
});

// ───────────────────────── sculpt, paint, grease pencil

await test('sculpt: a real stroke raises the surface, undo restores it', async () => {
  await op('mesh.primitive_uv_sphere_add', { segments: 32, rings: 16, radius: 1 });
  await op('object.mode_set', { mode: 'SCULPT' });
  const before = await doc('active.data.verts.map((v) => v.join()).join()');
  const p = await screenPos([0, 0, 1]);
  await cdp.drag([p.x, p.y + 10], [p.x + 40, p.y + 30], 6);
  await frame();
  const after = await doc('active.data.verts.map((v) => v.join()).join()');
  assert(before !== after, 'the stroke changed nothing');
  await hoverView();
  await press('z', { ctrl: true });
  eq(await doc('active.data.verts.map((v) => v.join()).join()'), before, 'undo');
});
await test('sculpt: every brush from the tool shelf runs', async () => {
  await op('mesh.primitive_ico_sphere_add', { subdivisions: 3 });
  await op('object.mode_set', { mode: 'SCULPT' });
  await frame();
  const brushes = await js("import('/src/core/sculpt.js').then((m) => Object.keys(m.SCULPT_BRUSHES))");
  const p = await screenPos([0, 0, 0]);
  for (const brush of brushes) {
    await click(`tool-brush-${brush}`);
    await cdp.drag([p.x, p.y], [p.x + 30, p.y + 10], 3);
    await frame();
  }
});
await test('vertex and weight paint leave data on the mesh', async () => {
  await op('mesh.primitive_ico_sphere_add', { subdivisions: 3 });
  await op('object.mode_set', { mode: 'VERTEX_PAINT' });
  const p = await screenPos([0, 0, 0]);
  await cdp.drag([p.x, p.y], [p.x + 20, p.y + 10], 3);
  await frame();
  assert(await doc('active.data.colors.some((c) => c[1] < 0.9)'), 'colours');
  await op('object.mode_set', { mode: 'WEIGHT_PAINT' });
  await cdp.drag([p.x, p.y], [p.x + 20, p.y + 10], 3);
  await frame();
  assert(await doc('Object.keys(active.data.vgroups[0].w).length') > 0, 'weights');
});
await test('grease pencil: a drag in Draw mode becomes a stroke', async () => {
  await op('object.gpencil_add');
  await op('object.mode_set', { mode: 'PAINT_GPENCIL' });
  const r = await viewRect();
  await cdp.drag([r.cx - 50, r.cy], [r.cx + 50, r.cy + 30], 8);
  await frame();
  assert((await doc('active.data.layers[0].strokes[0].points.length')) > 3, 'stroke');
});

// ───────────────────────── nodes

const useShaderNodes = async () => {
  await click('ws-shading');
  await sleep(100);
  await click('node-use');
  await frame();
};
await test('shader nodes: Use Nodes builds the tree; add a node from the menu', async () => {
  await useShaderNodes();
  assert(await exists('node-BSDF_PRINCIPLED'), 'principled');
  assert(await exists('node-OUTPUT_MATERIAL'), 'output');
  await js("window.__my3d.editorsOf('nodes')[0].api.addNode('TEX_NOISE')");
  await frame();
  assert(await exists('node-TEX_NOISE'), 'added');
  await cdp.screenshot(path.join(shots, 'nodes.png'));
});
await test('shader nodes: dragging from a socket to a socket makes a link', async () => {
  await useShaderNodes();
  await js("window.__my3d.editorsOf('nodes')[0].api.addNode('RGB', { x: -150, y: 50 })");
  await frame();
  const from = await rect(tid('socket-RGB-out-Color'));
  const to = await rect(tid('socket-BSDF_PRINCIPLED-in-Base Color'));
  const links = () => js("window.__my3d.editorsOf('nodes')[0].api.current().graph.links.length");
  const before = await links();
  await cdp.drag([from.cx, from.cy], [to.cx, to.cy], 8);
  await frame();
  eq(await links(), before + 1, 'linked');
  const material = await js("import('/src/core/nodes.js').then((n) => { const g = window.__my3d.editorsOf('nodes')[0].api.current().graph; const rgb = g.nodes.find((x) => x.type === 'RGB'); rgb.values.color = [0, 1, 0]; return n.evalShader(g, {}).baseColor; })");
  eq(material, [0, 1, 0], 'the tree uses the link');
  // Pulling the link off the input removes it.
  await cdp.drag([to.cx, to.cy], [to.cx - 100, to.cy + 200], 5);
  await frame();
  eq(await links(), before, 'unlinked');
});
await test('shader nodes: dragging a head moves the node; X deletes it', async () => {
  await useShaderNodes();
  const head = await rect(`${tid('node-BSDF_PRINCIPLED')} .node-head`);
  const x = () => js("window.__my3d.editorsOf('nodes')[0].api.current().graph.nodes.find((n) => n.type === 'BSDF_PRINCIPLED').x");
  const before = await x();
  await cdp.drag([head.cx, head.cy], [head.cx + 70, head.cy + 20], 4);
  await frame();
  assert(Math.abs(await x() - before) > 30, 'moved');
  await press('x');
  await frame();
  assert(!(await exists('node-BSDF_PRINCIPLED')), 'deleted');
});
await test('geometry nodes workspace builds a tree and the spreadsheet follows it', async () => {
  await click('ws-geonodes');
  await sleep(100);
  await click('node-use');
  await frame();
  assert(await exists('node-GROUP_INPUT'), 'group input');
  await js(`import('/src/core/nodes.js').then((n) => { const api = window.__my3d.editorsOf('nodes')[0].api; const g = api.current().graph; const [input, output] = g.nodes; const sub = n.createNode('SUBDIVISION_SURFACE', 240, 60, { Level: 1 }); g.nodes.push(sub); n.addLink(g, input.id, 'Geometry', sub.id, 'Mesh'); n.addLink(g, sub.id, 'Mesh', output.id, 'Geometry'); window.__my3d.commit('test'); })`);
  await frame();
  await frame();
  eq(await js("document.querySelector('[data-testid=spreadsheet]').dataset.rows"), '26', 'evaluated vertices');
  await cdp.screenshot(path.join(shots, 'geometry-nodes.png'));
});
await test('a gizmo node in the 3D view: dragging its arrow changes the input, Ctrl keeps to steps, the right button gives up, and undo takes it back', async () => {
  await js(`(async () => {
    const [N, D, M, Me, I] = await Promise.all(['nodes', 'doc', 'modifiers', 'mesh', 'gn/index'].map((n) => import('/src/core/' + n + '.js'))); const app = window.__my3d; const { doc } = app;
    const obj = D.addObject(doc, { type: 'MESH', name: 'Pillar', data: Me.cubeMesh(1), materials: [], location: [0, 0, 0] }); doc.objects = doc.objects.filter((o) => o === obj || o.type !== 'MESH');
    const inputs = [{ name: 'Geometry', type: 'GEOMETRY' }, { name: 'Height', type: 'VALUE', def: 2 }]; const outputs = [inputs[0]]; const graph = { kind: 'GEOMETRY', engine: 2, interface: { inputs, outputs }, nodes: [], links: [] };
    const add = (type, values) => { const n = N.createNode(type, 0, 0, values); graph.nodes.push(n); return n; }; const link = (a, out, b, into) => graph.links.push({ from: a.id, out, to: b.id, in: into });
    const start = add('GROUP_INPUT'); const end = add('GROUP_OUTPUT'); start.sockets = structuredClone(inputs); end.sockets = structuredClone(outputs);
    const size = add('COMBINE_XYZ', { X: 1, Y: 1 }); const cube = add('GN_MESH_CUBE'); const arrow = add(I.idOf.get('GeometryNodeGizmoLinear'), { Direction: [0, 0, 1], color_id: 'Z' });
    link(start, 'Height', size, 'Z'); link(size, 'Vector', cube, 'Size'); link(cube, N.nodeSockets(cube).outputs[0].name, end, 'Geometry'); link(start, 'Height', arrow, 'Value');
    const mod = M.createModifier('NODES'); mod.graph = graph; obj.modifiers.push(mod); obj.activeModifier = mod.name; doc.activeId = obj.id; doc.selected = [obj.id]; app.commit('Pillar');
  })()`);
  const height = () => doc("active.modifiers[0].inputs?.Height ?? 2"); const top = () => js("import('/src/core/doc.js').then((D) => { const { doc } = window.__my3d; return Math.max(...D.evaluatedMesh(doc, doc.objects.find((o) => o.name === 'Pillar')).verts.map((v) => v[2])); })");
  const head = await waitFor(() => rect(`${tid('gizmo-linear-value')} .head`), 5000); const [x, y] = [head.cx, head.cy];
  // Moves say which button is held: without it the page does not keep the pointer for the arrow.
  const mouse = (type, dy, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y: y + dy, clickCount: 1, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, ...more });
  const pull = async (dy, more) => { await moveTo(x, y); await mouse('mousePressed', 0); for (let i = 1; i <= 6; i++) await mouse('mouseMoved', (dy * i) / 6, more); await mouse('mouseReleased', dy, more); await frame(); };
  await pull(-60);
  const tall = await height(); assert(tall > 2.05, `the arrow did not pull: ${tall}`); assert(Math.abs(await top() - tall / 2) < 1e-3, 'the cube is as high as its input says');
  await js('window.__my3d.undo()'); await frame(); eq([await height(), await top()], [2, 1], 'undone in one step');
  await pull(-57, { modifiers: 2 });
  const stepped = await height(); assert(stepped > 2.05 && Math.abs(stepped * 10 - Math.round(stepped * 10)) < 1e-6, `Ctrl: tenths, not ${stepped}`); await js('window.__my3d.undo()'); await frame();
  await moveTo(x, y); await mouse('mousePressed', 0); await mouse('mouseMoved', -50); assert(await height() > 2.05, 'held'); await mouse('mousePressed', -50, { button: 'right', buttons: 3 }); await frame(); eq(await height(), 2, 'given up');
  await mouse('mouseReleased', -50, { button: 'right', buttons: 1 }); await mouse('mouseReleased', -50); await frame(); eq([await height(), await js("document.querySelectorAll('.menu').length")], [2, 0], 'nothing changed, and no menu');
});
await test('compositor tree: Use Nodes, then a render passes through it', async () => {
  await click('ws-compositing');
  await sleep(100);
  await click('node-use');
  await frame();
  assert(await exists('node-CMP_RENDER_LAYERS'), 'render layers');
  await js("Object.assign(window.__my3d.doc.render, { width: 32, height: 18, percent: 100, samples: 1, engine: 'PATH', denoise: false })");
  await js(`import('/src/core/nodes.js').then((n) => { const g = window.__my3d.doc.compositor; const [layers, out] = g.nodes; const inv = n.createNode('CMP_INVERT', 240, 60); g.nodes.push(inv); n.addLink(g, layers.id, 'Image', inv.id, 'Image'); n.addLink(g, inv.id, 'Image', out.id, 'Image'); })`);
  await js('window.__my3d.startRender()');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear) && !window.__my3d.isRendering()'), 60000, 100);
  // The world is nearly black, so an inverted corner is nearly white.
  assert(await js('window.__my3d.renderResult.linear.data[0]') > 0.9, 'the compositor inverted the image');
});
await test('compositor nodes: each new one comes from the Add menu with its fields in line, its settings change the picture, and files are downloaded', async () => {
  await click('ws-compositing');
  await sleep(100);
  await click('node-use');
  await frame();
  const pane = await rect(tid('node-editor'));
  const g = 'window.__my3d.doc.compositor';
  const added = ['IMAGE', 'TEXTURE', 'BOKEH_IMAGE', 'TIME', 'SCENE_TIME', 'IMAGE_INFO', 'IMAGE_COORDINATES', 'HUE_CORRECT', 'CONVERT_COLOR_SPACE', 'SEPARATE_YCC', 'COMBINE_YCC', 'SEPARATE_YUV', 'COMBINE_YUV', 'NORMAL', 'VECTOR_CURVES', 'TRANSLATE', 'ROTATE', 'SCALE', 'SPLIT', 'SWITCH_VIEW', 'RELATIVE_TO_PIXEL', 'LEVELS', 'FILE_OUTPUT', 'CRYPTOMATTE_LEGACY', 'GLARE', 'KEYING', 'DEFOCUS', 'CHANNEL_KEY', 'MASK', 'COLOR_BALANCE'].map((x) => `CMP_${x}`);
  const odd = [];
  for (const type of added) {
    await js(`(() => { const x = ${g}; x.nodes.splice(2); x.links = []; window.__my3d.editorsOf('nodes')[0].update?.(); })()`);
    await moveTo(pane.x + pane.w * 0.45, pane.y + 60);
    await press('a', { shift: true });
    const cat = await js(`import('/src/core/nodes.js').then((n) => n.NODE_TYPES.${type}.cat)`);
    const at = await waitFor(() => js(`(() => { const row = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(cat)})); const r = row?.getBoundingClientRect(); return r ? { x: r.x + 20, y: r.y + r.height / 2 } : null; })()`), 3000);
    await moveTo(at.x, at.y);
    await cdp.click(at.x, at.y);
    await frame();
    await click(`add-node-${type}`);
    await frame();
    eq(await js(`${g}.nodes.at(-1).type`), type, 'the node that was added');
    // Names one width, fields one column, nothing past the node's edge, no row over another.
    const wrong = await js(`(() => {
      const box = document.querySelector('[data-testid="node-${type}"]');
      const b = box.getBoundingClientRect();
      const rows = [...box.querySelectorAll('.node-row')].map((r) => [r, r.getBoundingClientRect()]);
      const out = [];
      const lefts = new Set(); const rights = new Set();
      for (const [r, q] of rows) {
        const name = r.querySelector(':scope > .sock-name.with-field');
        for (const c of r.children) { const x = c.getBoundingClientRect(); if (x.width && (x.right > b.right + 8 || x.left < b.left - 8)) out.push('past the edge: ' + r.textContent); }
        if (name && r.children.length > 1) { const f = name.nextElementSibling.getBoundingClientRect(); lefts.add(Math.round(f.left)); rights.add(Math.round(r.lastElementChild.getBoundingClientRect().right)); }
      }
      for (let i = 1; i < rows.length; i++) if (rows[i][1].top < rows[i - 1][1].bottom - 1 && rows[i][0].parentNode === rows[i - 1][0].parentNode) out.push('over another: ' + rows[i][0].textContent);
      if (lefts.size > 1 || rights.size > 1) out.push('columns ' + [...lefts] + ' | ' + [...rights]);
      return out;
    })()`);
    if (wrong.length) odd.push(`${type}: ${wrong.slice(0, 2).join('; ')}`);
    if (['CMP_FILE_OUTPUT', 'CMP_HUE_CORRECT', 'CMP_KEYING', 'CMP_GLARE', 'CMP_DEFOCUS', 'CMP_COLOR_BALANCE'].includes(type)) await cdp.screenshot(path.join(shots, `comp-${type}.png`));
  }
  eq(odd, [], 'nodes that are out of line');
  // A tree of them: the render, turned by a switch, split with the plain one, and written to files.
  await js(`import('/src/core/nodes.js').then((n) => { const x = ${g}; x.nodes.splice(2); x.links = []; const put = (t, px, py) => { const a = n.createNode(t, px, py); x.nodes.push(a); return a; }; const [layers, out] = x.nodes; Object.assign(out, { x: 700, y: 0 });
    const [inv, split, file] = [put('CMP_INVERT', 240, 20), put('CMP_SPLIT', 470, 20), put('CMP_FILE_OUTPUT', 700, 130)];
    n.addLink(x, layers.id, 'Image', inv.id, 'Image'); n.addLink(x, layers.id, 'Image', split.id, 'Image'); n.addLink(x, inv.id, 'Image', split.id, 'Image 2'); n.addLink(x, split.id, 'Image', out.id, 'Image'); n.addLink(x, split.id, 'Image', file.id, 'Image'); window.__my3d.commit('test'); window.__my3d.editorsOf('nodes')[0].update?.(); })`);
  await frame();
  const pick = async (id, value) => { await js(`(() => { const s = window.__my3d.query(${JSON.stringify(tid(id))}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await frame(); };
  await pick('node-CMP_SPLIT-axis', 'Y');
  await pick('node-CMP_FILE_OUTPUT-format', 'TIFF');
  await pick('node-CMP_FILE_OUTPUT-color_depth', '16');
  await click('node-CMP_FILE_OUTPUT-slot-add');
  await pick('node-CMP_FILE_OUTPUT-slot-name', 'bare');
  await click('node-CMP_FILE_OUTPUT-slot-own');
  await pick('node-CMP_FILE_OUTPUT-slot-format', 'OPEN_EXR');
  await js(`import('/src/core/nodes.js').then((n) => { const x = ${g}; n.addLink(x, x.nodes[0].id, 'Image', x.nodes.find((a) => a.type === 'CMP_FILE_OUTPUT').id, 'bare'); })`);
  eq(await js(`${g}.nodes.at(-1).values.slots.map((s) => [s.name, s.own_format ?? false, s.format ?? ''])`), [['Image', false, ''], ['bare', true, 'OPEN_EXR']], 'the file inputs');
  await js("window.__files = []; window.__click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(fetch(this.href).then((r) => r.arrayBuffer()).then((b) => [this.download, [...new Uint8Array(b, 0, 4)]])); else window.__click.call(this); }; undefined");
  await js("Object.assign(window.__my3d.doc.render, { width: 32, height: 18, percent: 100, samples: 1, engine: 'PATH', denoise: false })");
  await js('window.__my3d.startRender()');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear) && !window.__my3d.isRendering()'), 60000, 100);
  const files = await js('Promise.all(window.__files)');
  await js('HTMLAnchorElement.prototype.click = window.__click; undefined');
  eq(files, [['Image0001.tif', [0x49, 0x49, 42, 0]], ['bare0001.exr', [0x76, 0x2f, 0x31, 1]]], 'the files');
  const rows = await js('(() => { const { data, width, height } = window.__my3d.renderResult.linear; return [data[0], data[(height - 1) * width * 4]]; })()');
  assert(Math.abs(rows[0] - rows[1]) > 0.8, `one half is inverted: ${rows}`);
  await cdp.screenshot(path.join(shots, 'compositor-files.png'));
  // Another scene of the file, read by its name: it is rendered beside this one, by its own engine.
  const other = await js(`import('/src/core/scenes.js').then((s) => { const { doc } = window.__my3d; const first = doc.activeScene; s.newScene(doc, { name: 'Sky', copy: true }); if (doc.activeScene !== first) s.switchScene(doc, first); const it = doc.scenes.find((x) => x.name === 'Sky'); it.state.objects = it.state.objects.filter((o) => o.type === 'CAMERA'); Object.assign(it.state.world, { color: [0, 1, 0], strength: 1 }); it.state.render.engine = 'REALTIME'; const x = doc.compositor; x.links = x.links.filter((l) => l.to !== x.nodes[1].id); x.links.push({ from: x.nodes[0].id, out: 'Image', to: x.nodes[1].id, in: 'Image' }); window.__my3d.editorsOf('nodes')[0].update?.(); return it.id; })`);
  await pick('node-CMP_RENDER_LAYERS-scene', other);
  const layerNames = await js(`[...window.__my3d.query(${JSON.stringify(tid('node-CMP_RENDER_LAYERS-layer'))}).options].length`);
  assert(layerNames >= 2, `view layers to choose: ${layerNames}`);
  await js('window.__my3d.renderResult = null; window.__my3d.startRender(); undefined');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear) && !window.__my3d.isRendering()'), 60000, 100);
  const sky = await js('(() => { const { data, width, height } = window.__my3d.renderResult.linear; const o = ((height >> 1) * width + (width >> 1)) * 4; return [...data.slice(o, o + 4)]; })()');
  assert(sky[0] < 0.02 && sky[1] > 0.9 && sky[2] < 0.02, `the other scene is all sky: ${sky}`);
  await cdp.screenshot(path.join(shots, 'compositor-scene.png'));
  // A picture file of two layers with a matte in it: an output for each pass, another layer, and the matte picked from it.
  await js(`(async () => {
    const [n, f, p, pass] = await Promise.all(['/src/core/nodes.js', '/src/core/comp/files.js', '/src/core/picturefile.js', '/src/core/passes.js'].map((x) => import(x)));
    const flat = (c) => ({ width: 32, height: 18, data: Float32Array.from({ length: 32 * 18 * 4 }, (_, i) => c[i % 4]) });
    const slots = [['A.Combined', [0, 1, 0, 1]], ['B.Combined', [0, 0, 1, 1]], ['B.CryptoObject00', [pass.cryptoHash('Cube'), 1, 0, 0]]].map(([name, c]) => ({ name, image: flat(c) }));
    const { doc } = window.__my3d;
    doc.images.push({ id: 'layered', name: 'layered.exr', ...p.keepPicture(await f.encodeLayers(slots, { format: 'OPEN_EXR_MULTILAYER', color_depth: '16', exr_codec: 'ZIP' }, { CryptoObject: { Cube: pass.murmur3('Cube').toString(16).padStart(8, '0') } })) });
    const x = doc.compositor; x.nodes.splice(2); x.links = [];
    const image = n.createNode('CMP_IMAGE', 240, 20, { image: 'layered' }); const matte = n.createNode('CMP_CRYPTOMATTE', 470, 20, { from: 'IMAGE' }); x.nodes.push(image, matte);
    n.addLink(x, image.id, 'Image', x.nodes[1].id, 'Image'); window.__my3d.commit('test'); window.__my3d.editorsOf('nodes')[0].update?.();
  })()`);
  await frame();
  eq(await js(`[${g}.links[0].out, ${g}.nodes[2].values.layer]`), ['Combined', 'A'], 'the wire goes on to the main pass');
  const middle = async () => { await js('window.__my3d.renderResult = null; window.__my3d.startRender(); undefined'); await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear) && !window.__my3d.isRendering()'), 60000, 100); return js('(() => { const { data, width, height } = window.__my3d.renderResult.linear; const o = ((height >> 1) * width + (width >> 1)) * 4; return [...data.slice(o, o + 3)]; })()'); };
  eq(await middle(), [0, 1, 0], 'the first layer');
  await pick('node-CMP_IMAGE-layer', 'B');
  assert(await js(`document.querySelector('[data-testid="node-CMP_IMAGE"]').textContent.includes('CryptoObject00')`), 'an output for each pass');
  eq(await middle(), [0, 0, 1], 'the other layer');
  await pick('node-CMP_CRYPTOMATTE-image', 'layered');
  await pick('node-CMP_CRYPTOMATTE-add', 'Cube');
  eq(await js(`${g}.nodes[3].values.matteId`), 'Cube', 'a name from the file');
  await js(`import('/src/core/nodes.js').then((n) => { const x = ${g}; n.addLink(x, x.nodes[3].id, 'Matte', x.nodes[1].id, 'Image'); window.__my3d.editorsOf('nodes')[0].update?.(); })`);
  eq(await middle(), [1, 1, 1], 'the matte of the file');
  await cdp.screenshot(path.join(shots, 'compositor-layers.png'));
  // A numbered series of such files, opened as files are: each frame has its own light, in the compositor and in the Image Editor.
  await js(`(async () => {
    const [f, n] = await Promise.all(['/src/core/comp/files.js', '/src/core/nodes.js'].map((x) => import(x)));
    const flat = (c, grey) => ({ width: 32, height: 18, data: Float32Array.from({ length: 32 * 18 * 4 }, (_, i) => c[i % 4]), grey });
    const series = await Promise.all([1, 2, 3].map(async (k) => ({ name: 'run_000' + k + '.exr', bytes: await f.encodeLayers([{ name: 'L.Combined', image: flat([0, k * 2, 0, 1]) }, { name: 'L.Depth', image: flat([k * 5, k * 5, k * 5, 1], true) }], { format: 'OPEN_EXR_MULTILAYER', color_depth: '16', exr_codec: 'ZIP' }) })));
    const [image] = await window.__my3d.imageFiles.add(series);
    window.__series = image.id;
    const x = ${g}; x.nodes.splice(3); x.nodes[2].values = { ...x.nodes[2].values, image: image.id }; x.links = []; n.addLink(x, x.nodes[2].id, 'Combined', x.nodes[1].id, 'Image');
    window.__my3d.commit('test');
  })()`);
  const greens = [];
  for (const k of [1, 3]) { await js(`window.__my3d.setFrame(${k})`); greens.push((await middle())[1]); }
  eq(greens, [2, 6], 'the light of each frame');
  await click('ws-rendering');
  await frame();
  await pick('image-source', await js('window.__series'));
  await frame();
  const seen = () => js('window.__my3d.images[window.__series].data?.[1]');
  eq(await seen(), 6, 'the Image Editor has it as well');
  const canvasAt = await rect(tid('image-canvas'));
  await moveTo(canvasAt.cx, canvasAt.cy);
  await press('n');
  await frame();
  await pick('image-side-show-pass', 'Depth');
  await waitFor(async () => (await seen()) === 15, 5000);
  await js('window.__my3d.setFrame(2)');
  await waitFor(async () => (await seen()) === 10, 5000);
  await cdp.screenshot(path.join(shots, 'image-series.png'));
});

// ───────────────────────── rendering

await test('F12 renders with the path tracer into the Image Editor, across workers', async () => {
  await click('ws-rendering');
  await sleep(100);
  await js("Object.assign(window.__my3d.doc.render, { width: 80, height: 45, percent: 100, samples: 4, engine: 'PATH' })");
  await hoverView2();
  await press('F12');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear) && !window.__my3d.isRendering()'), 120000, 100);
  eq(await js('[window.__my3d.renderResult.width, window.__my3d.renderResult.height]'), [80, 45], 'size');
  await frame();
  const s = await canvasStats(tid('image-canvas'));
  assert(s.distinct > 3, `the image has only ${s.distinct} colours`);
  await cdp.screenshot(path.join(shots, 'render-path.png'));
});
async function hoverView2() {
  const r = await rect(tid('image-editor'));
  await moveTo(r.cx, r.cy);
}
await test('the real-time engine renders too', async () => {
  await click('ws-rendering');
  await sleep(100);
  await js("Object.assign(window.__my3d.doc.render, { width: 160, height: 90, percent: 100, engine: 'REALTIME' })");
  await js('window.__my3d.startRender()');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.linear)'), 30000, 100);
  await frame();
  assert((await canvasStats(tid('image-canvas'))).distinct > 3, 'blank image');
  await cdp.screenshot(path.join(shots, 'render-realtime.png'));
});
await test('Cancel stops a render at once', async () => {
  await js("Object.assign(window.__my3d.doc.render, { width: 400, height: 300, percent: 100, samples: 64, engine: 'PATH' })");
  await js('void window.__my3d.startRender()');
  await waitFor(() => js('window.__my3d.isRendering()'), 5000, 50);
  await waitFor(() => exists('progress-cancel'), 5000, 50);
  await click('progress-cancel');
  await waitFor(() => js('!window.__my3d.isRendering()'), 5000, 50);
  eq(await js('Boolean(window.__my3d.renderResult?.linear)'), false, 'no final image');
});

// ───────────────────────── animation

await test('I keys a frame; the timeline scrubs; the object moves between keys', async () => {
  await hoverView();
  await press('i');
  await js('window.__my3d.setFrame(25)');
  await js('window.__my3d.doc.objects[0].location[0] = 6');
  await hoverView();
  await press('i');
  await js('window.__my3d.setFrame(13)');
  await frame();
  const mid = await doc('doc.objects[0].location[0]');
  assert(mid > 2 && mid < 4, `midway ${mid}`);
  const c = await rect(tid('timeline-canvas'));
  await cdp.click(c.x + c.w * 0.5, c.y + 8);
  await frame();
  assert((await doc('doc.frame')) > 100, 'clicked the ruler');
});
await test('Space plays and stops; the frame advances and wraps', async () => {
  await js('window.__my3d.doc.frameEnd = 5');
  await hoverView();
  await press(' ', { code: 'Space' });
  assert(await js('window.__my3d.playing'), 'playing');
  const seen = new Set();
  const until = Date.now() + 1500;
  while (Date.now() < until) { seen.add(await doc('doc.frame')); await sleep(40); }
  await press(' ', { code: 'Space' });
  assert(!(await js('window.__my3d.playing')), 'stopped');
  assert(seen.size >= 3, `frames ${[...seen]}`);
  assert(Math.max(...seen) <= 5, 'stays in the range');
});
await test('the timeline play button pauses while playing (a held press, as a person clicks)', async () => {
  // The icon used to be rebuilt every frame while playing, so the pressed element vanished before the release and no click came.
  const heldClick = async () => {
    const r = await rect(tid('play-timeline'));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.cx, y: r.cy });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.cx, y: r.cy, button: 'left', clickCount: 1 });
    await sleep(150);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.cx, y: r.cy, button: 'left', clickCount: 1 });
    await frame();
  };
  await waitFor(() => rect(tid('play-timeline')), 5000);
  await heldClick();
  assert(await js('window.__my3d.playing'), 'the button starts playback');
  await sleep(400);
  await heldClick();
  assert(!(await js('window.__my3d.playing')), 'the button pauses playback');
  const at = await doc('doc.frame');
  await sleep(300);
  eq(await doc('doc.frame'), at, 'the frame holds after pausing');
});
await test('every transport and view control works with held presses, stopped and while playing', async () => {
  const held = async (id) => {
    const r = await waitFor(() => rect(tid(id)), 5000);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.cx, y: r.cy });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.cx, y: r.cy, button: 'left', clickCount: 1 });
    await sleep(120);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.cx, y: r.cy, button: 'left', clickCount: 1 });
    await frame();
  };
  const frameNow = () => doc('doc.frame');
  // Transport buttons, stopped.
  await js('window.__my3d.doc.frameStart = 1; window.__my3d.doc.frameEnd = 40; window.__my3d.setFrame(10)');
  await held('frame-next-timeline'); eq(await frameNow(), 11, 'next');
  await held('frame-prev-timeline'); eq(await frameNow(), 10, 'previous');
  await held('frame-last-timeline'); eq(await frameNow(), 40, 'jump to end');
  await held('frame-first-timeline'); eq(await frameNow(), 1, 'jump to start');
  // The view's own drag buttons and right-drag navigation, while playing (the header rebuilds every frame then).
  await held('play-timeline');
  assert(await js('window.__my3d.playing'), 'playing');
  const v = () => js("(() => { const s = window.__my3d.editorsOf('view3d')[0].api.state; return { yaw: s.yaw, pitch: s.pitch, dist: s.dist, target: [...s.target] }; })()");
  const dragFrom = async (from, to, button = 'left', modifiers = 0) => {
    const buttons = button === 'right' ? 2 : 1;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0], y: from[1], modifiers });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from[0], y: from[1], button, clickCount: 1, modifiers });
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from[0] + ((to[0] - from[0]) * i) / 6, y: from[1] + ((to[1] - from[1]) * i) / 6, buttons, modifiers });
      await sleep(16);
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to[0], y: to[1], button, clickCount: 1, modifiers });
    await frame();
  };
  let before = await v();
  const pan = await rect(tid('nav-pan'));
  await dragFrom([pan.cx, pan.cy], [pan.cx - 80, pan.cy + 40]);
  assert(JSON.stringify((await v()).target) !== JSON.stringify(before.target), 'the hand button moves the view');
  before = await v();
  const zoom = await rect(tid('nav-zoom'));
  await dragFrom([zoom.cx, zoom.cy], [zoom.cx, zoom.cy + 60]);
  assert((await v()).dist !== before.dist, 'the magnifier button zooms');
  const r = await viewRect();
  before = await v();
  await dragFrom([r.cx, r.cy], [r.cx + 70, r.cy + 30], 'right');
  let now = await v();
  assert(now.yaw !== before.yaw && now.pitch !== before.pitch, 'right drag turns the view');
  before = now;
  await dragFrom([r.cx, r.cy], [r.cx + 60, r.cy], 'right', 8);
  assert(JSON.stringify((await v()).target) !== JSON.stringify(before.target), 'Shift + right drag moves the view');
  before = await v();
  await dragFrom([r.cx, r.cy], [r.cx, r.cy + 60], 'right', 2);
  now = await v();
  assert(now.dist !== before.dist && now.yaw === before.yaw, 'Ctrl + right drag zooms');
  before = now;
  await dragFrom([r.cx, r.cy], [r.cx + 70, r.cy + 30], 'left', 1);
  now = await v();
  assert(now.yaw !== before.yaw, 'Alt + left drag turns the view');
  assert(await js('window.__my3d.playing'), 'still playing after navigating');
  await held('frame-next-timeline');
  await held('play-timeline');
  assert(!(await js('window.__my3d.playing')), 'the play button pauses');
});
await test('Dope Sheet shows channels; dragging a key moves it in time', async () => {
  await click('ws-animation');
  await sleep(100);
  await op('anim.keyframe_insert', { type: 'Location' });
  await frame();
  await sleep(60);
  assert(await js("[...document.querySelectorAll('.channel')].some((c) => c.textContent === 'X Location')"), 'channels');
  const x = await js("window.__my3d.editorsOf('dopesheet')[0].api.frameX(1)");
  const c = await rect(tid('dopesheet-canvas'));
  await cdp.drag([c.x + x, c.y + 29], [c.x + x + 80, c.y + 29], 5);
  await frame();
  assert((await doc('active.anim.fcurves["location.0"][0].f')) > 5, 'the key moved');
  await cdp.screenshot(path.join(shots, 'dopesheet.png'));
});
await test('Graph Editor draws curves; dragging a key changes its value', async () => {
  const sw = await js("(() => { const r = document.querySelector('[data-testid=editor-switch-timeline]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await cdp.click(sw.x, sw.y);
  await frame();
  await waitFor(() => exists('set-editor-graph'), 15000);
  await click('set-editor-graph');
  await frame();
  await op('anim.keyframe_insert', { type: 'Location' });
  await js('window.__my3d.setFrame(11)');
  await js('window.__my3d.doc.objects[0].location[0] = 2');
  await op('anim.keyframe_insert', { type: 'Location' });
  await frame();
  const c = await rect(tid('graph-canvas'));
  const pos = await js(`(() => { const e = window.__my3d.editorsOf('graph')[0].api; const s = e.state; const x = e.frameX(11); const H = ${c.h}; const y = 20 + (1 - (2 - s.vMin) / (s.vMax - s.vMin)) * (H - 20); return { x, y }; })()`);
  await cdp.drag([c.x + pos.x, c.y + pos.y], [c.x + pos.x, c.y + pos.y - 40], 4);
  await frame();
  const k = await doc('active.anim.fcurves["location.0"].find((q) => q.f === 11).v');
  assert(k > 2.2, `value ${k}`);
});
await test('Dope Sheet: a box selects keys, and dragging moves what is selected together; groups fold', async () => {
  await click('ws-animation');
  await sleep(100);
  await op('anim.keyframe_insert', { type: 'Location' });
  await js('window.__my3d.setFrame(21)');
  await op('anim.keyframe_insert', { type: 'Location' });
  await js('window.__my3d.setFrame(41)');
  await op('anim.keyframe_insert', { type: 'Location' });
  await frame();
  await sleep(60);
  const c = await rect(tid('dopesheet-canvas'));
  const api = "window.__my3d.editorsOf('dopesheet')[0].api";
  const [x11, x31, y0, y5] = await js(`[${api}.frameX(11), ${api}.frameX(31), ${api}.rowY(0), ${api}.rowY(5)]`);
  // From the empty space left of frame 21 across it, over all rows.
  await cdp.drag([c.x + x11, c.y + y0 + 2], [c.x + x31, c.y + y5], 5);
  await frame();
  const selected = () => doc('Object.values(active.anim.fcurves).flat().filter((k) => k.sel).map((k) => k.f)');
  const picked = await selected();
  assert(picked.length >= 3 && picked.every((f) => f === 21), `the keys at frame 21: ${picked}`);
  // Dragging one drags them all.
  const x21 = await js(`${api}.frameX(21)`);
  await cdp.drag([c.x + x21, c.y + y0], [c.x + x21 + 40, c.y + y0], 4);
  await frame();
  const moved = await selected();
  assert(moved.every((f) => f > 21) && new Set(moved).size === 1, `moved together: ${moved}`);
  // A group folds.
  const rows = () => js("document.querySelectorAll('[data-testid=dopesheet-channels] .channel').length");
  const before = await rows();
  await js("[...document.querySelectorAll('[data-testid=dopesheet-channels] .channel')].find((e) => e.textContent === 'Object Transforms').click()");
  await frame();
  await sleep(40);
  eq(await rows(), before - 3, 'three rows folded away');
  // Deleting takes what is selected, nothing else.
  const count = await doc('Object.values(active.anim.fcurves).flat().length');
  await op('action.delete_selected');
  eq(await doc('Object.values(active.anim.fcurves).flat().length'), count - moved.length, 'only those');
  await cdp.screenshot(path.join(shots, 'dopesheet-box.png'));
});
await test('Graph Editor: handles drag, a modifier changes the curve, extrapolation and the panel work', async () => {
  await click('ws-animation');
  await sleep(100);
  const sw = await rect(tid('editor-switch-dopesheet'));
  await cdp.click(sw.cx, sw.cy);
  await frame();
  await waitFor(() => exists('set-editor-graph'), 15000);
  await click('set-editor-graph');
  await frame();
  await op('anim.keyframe_insert', { type: 'Location' });
  await js('window.__my3d.setFrame(41)');
  await js('window.__my3d.doc.objects[0].location[0] = 3');
  await op('anim.keyframe_insert', { type: 'Location' });
  await js("window.__my3d.editorsOf('graph')[0].api.state.vMin = -4; window.__my3d.editorsOf('graph')[0].api.state.vMax = 8; window.__my3d.setFrame(41)");
  await frame();
  await sleep(60);
  // A click on the channel makes the curve current, and selects the key by clicking it.
  await js("[...document.querySelectorAll('[data-testid=graph-channels] .channel')].find((e) => e.textContent === 'X Location').click()");
  await frame();
  await sleep(40);
  const c = await rect(tid('graph-canvas'));
  const api = "window.__my3d.editorsOf('graph')[0].api";
  const [kx, ky] = await js(`[${api}.frameX(41), ${api}.valueY(3)]`);
  await cdp.click(c.x + kx, c.y + ky);
  await frame();
  eq(await doc('active.anim.fcurves["location.0"][1].sel'), true, 'the key is selected');
  // Its left handle.
  const hl = await doc('active.anim.fcurves["location.0"][1].hl');
  const [hx, hy] = await js(`[${api}.frameX(${hl[0]}), ${api}.valueY(${hl[1]})]`);
  await cdp.drag([c.x + hx, c.y + hy], [c.x + hx, c.y + hy + 50], 4);
  await frame();
  const after = await doc('active.anim.fcurves["location.0"][1]');
  assert(after.hl[1] < hl[1] - 0.3, `the handle moved: ${after.hl}`);
  eq(after.handleType, 'ALIGNED', 'and it is no longer automatic');
  const opposite = (after.hr[1] - after.v) * (after.hl[0] - after.f) - (after.hl[1] - after.v) * (after.hr[0] - after.f);
  assert(Math.abs(opposite) < 1e-6, 'the other handle stays in line');
  // A modifier from the panel changes the curve past the last key.
  await js("(() => { const s = document.querySelector('[data-testid=fmod-add]'); s.value = 'CYCLES'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  await sleep(60);
  assert(await exists('fmod-0'), 'the panel shows it');
  await js('window.__my3d.setFrame(81)');
  const repeated = await doc('active.location[0]');
  assert(Math.abs(repeated - 3) < 1e-6, `frame 81 repeats frame 41: ${repeated}`);
  await js('window.__my3d.setFrame(61)');
  const middle = await doc('active.location[0]');
  assert(middle > 0 && middle < 3, `and the middle: ${middle}`);
  await cdp.screenshot(path.join(shots, 'graph-editor.png'));
  await click('fmod-remove-0');
  await frame();
  await js('window.__my3d.setFrame(81)');
  eq(await doc('active.location[0]'), 3, 'removed: it holds again');
});
await test('Drivers: the Graph Editor edits them, with variables; an unsafe expression is refused', async () => {
  await click('ws-animation');
  await sleep(100);
  const sw = await rect(tid('editor-switch-dopesheet'));
  await cdp.click(sw.cx, sw.cy);
  await frame();
  await waitFor(() => exists('set-editor-graph'), 15000);
  await click('set-editor-graph');
  await frame();
  await click('graph-mode-DRIVERS');
  await frame();
  await op('object.driver_add', { path: 'location.2', expression: 'other * 2' });
  await sleep(60);
  await frame();
  await js("[...document.querySelectorAll('[data-testid=graph-channels] .channel')].find((e) => e.textContent === 'Z Location').click()");
  await frame();
  await sleep(60);
  assert(await exists('driver-expression'), 'the panel');
  await click('driver-var-add');
  await frame();
  await sleep(60);
  const source = await doc("doc.objects.find((o) => o.name === 'Light').id");
  await js(`(() => { const a = window.__my3d; const d = a.doc.objects.find((o) => o.name === 'Cube').drivers[0]; d.variables[0] = { name: 'other', object: ${JSON.stringify(source)}, path: 'location.0' }; a.setFrame(a.doc.frame); })()`);
  const lx = await doc("doc.objects.find((o) => o.name === 'Light').location[0]");
  const z = await doc("doc.objects.find((o) => o.name === 'Cube').location[2]");
  assert(Math.abs(z - lx * 2) < 1e-6, `driven: ${z} against ${lx * 2}`);
  const evil = await js("(() => { const a = window.__my3d; const d = a.doc.objects.find((o) => o.name === 'Cube').drivers[0]; window.__hacked = 0; d.expression = 'constructor.constructor(\"window.__hacked=1\")()'; a.setFrame(a.doc.frame); return [window.__hacked, d._error]; })()");
  eq(evil, [0, true], 'refused and not run');
  await cdp.screenshot(path.join(shots, 'drivers.png'));
});
await test('NLA: Push Down moves the action to a strip', async () => {
  await op('anim.keyframe_insert', { type: 'Location' });
  const sw = await js("(() => { const r = document.querySelector('[data-testid=editor-switch-timeline]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await cdp.click(sw.x, sw.y);
  await frame();
  await waitFor(() => exists('set-editor-nla'), 15000);
  await click('set-editor-nla');
  await frame();
  await click('nla-push');
  eq(await doc('active.anim.nla.length'), 1, 'strip');
  eq(await doc('Object.keys(active.anim.fcurves).length'), 0, 'action emptied');
});

// ───────────────────────── other editors

await test('UV workspace: projection from the menu draws UVs; dragging a corner moves it', async () => {
  await click('ws-uv');
  await sleep(100);
  await menu('menu-uv', 'uvop-uv.reset');
  eq(await doc('active.data.uvs.length'), 6, 'layer');
  await frame();
  const c = await rect(tid('uv-canvas'));
  const size = Math.min(c.w, c.h) * 0.8;
  const [ox, oy] = [c.x + (c.w - size) / 2, c.y + (c.h - size) / 2];
  // UV (1, 1) of the unit square is at the square's top-right.
  await cdp.drag([ox + size, oy], [ox + size - 60, oy + 40], 4);
  await frame();
  assert(await doc('active.data.uvs.some((f) => f.some((p) => p[0] < 0.95 && p[0] > 0.7))'), 'a UV moved');
});
await test('UV menu: selected corners can be pinned and welded', async () => {
  await click('ws-uv');
  await sleep(100);
  await menu('menu-uv', 'uvop-uv.reset');
  await frame();
  const c = await rect(tid('uv-canvas'));
  const size = Math.min(c.w, c.h) * 0.8;
  const [ox, oy] = [c.x + (c.w - size) / 2, c.y + (c.h - size) / 2];
  await cdp.click(ox + size, oy);
  await frame();
  await menu('menu-uv', 'uvop-uv.pin');
  assert(Object.keys(await doc('active.data.uvPins ?? {}')).length > 0, 'pinned');
  await menu('menu-uv', 'uvop-unpin');
  eq(Object.keys(await doc('active.data.uvPins ?? {}')).length, 0, 'unpinned');
  await menu('menu-uv', 'uvop-uv.weld');
  await menu('menu-uv', 'uvop-uv.minimize_stretch');
  assert(await doc('active.data.uvs.length === 6'), 'the layer is still there');
});
await test('Image Editor: tools and masks in the header change what the brush does', async () => {
  await click('ws-paint');
  await frame();
  await click('image-new');
  await sleep(100);
  await frame();
  const id = JSON.stringify(await doc('doc.images.at(-1).id'));
  const box = await rect(tid('image-canvas'));
  await cdp.drag([box.cx - 40, box.cy], [box.cx - 10, box.cy], 5);
  await frame();
  // How far along the middle row the colour reaches: smearing has to carry it further than it was painted.
  const reach = () => js(`(() => { const e = ${pixelsOf(id)}; const y = Math.floor(e.height / 2); let last = -1; for (let x = 0; x < e.width; x++) if (e.rgba[(y * e.width + x) * 4 + 1] < 250) last = x; return last; })()`);
  const before = await reach();
  assert(before > 0, 'something was painted');
  await js("(() => { const s = document.querySelector('[data-testid=image-tool]'); s.value = 'SMEAR'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await cdp.drag([box.cx - 25, box.cy], [box.cx + 40, box.cy], 12);
  await frame();
  const after = await reach();
  assert(after > before, `colour was dragged along: ${before} to ${after}`);
  assert(await js("Boolean(document.querySelector('[data-testid=image-mask]'))"), 'a mask choice');
});
const chooseIn = (id, value) => js(`(() => { const s = document.querySelector('[data-testid=${id}]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
await test('Image Editor: a selection keeps paint inside, and layers open from the header', async () => {
  await click('ws-paint');
  await frame();
  await click('image-new');
  await sleep(100);
  await frame();
  const id = JSON.stringify(await doc('doc.images.at(-1).id'));
  const box = await rect(tid('image-canvas'));
  await chooseIn('image-tool', 'SELECT');
  await cdp.drag([box.cx, box.cy - 50], [box.cx + 60, box.cy + 50], 6);
  await frame();
  assert(await js("document.querySelectorAll('.image-selection path').length === 2"), 'its outline shows');
  await chooseIn('image-tool', 'DRAW');
  await cdp.drag([box.cx - 40, box.cy], [box.cx + 40, box.cy], 10);
  await frame();
  const sides = () => js(`(() => { const e = ${pixelsOf(id)}; let [l, r] = [0, 0]; for (let y = 0; y < e.height; y++) for (let x = 0; x < e.width; x++) if (e.rgba[(y * e.width + x) * 4 + 1] < 250 && e.rgba[(y * e.width + x) * 4 + 3] > 0) { if (x < e.width / 2 - 4) l++; else r++; } return [l, r]; })()`);
  const [left, right] = await sides();
  eq(left, 0, 'nothing left of the selection');
  assert(right > 50, `painted inside: ${right}`);
  await click('image-more');
  await waitFor(() => exists('paint-layer-add'), 3000);
  await click('paint-layer-add');
  await waitFor(() => exists('paint-layers'), 3000);
  eq(await doc('doc.images.at(-1).layers.length'), 2, 'the picture and a new layer');
  await click('paint-layer-hide-0');
  await sleep(150);
  await frame();
  eq((await sides())[1], 0, 'hiding the first layer hides its paint');
  await cdp.screenshot(path.join(shots, 'image-layers.png'));
  await click('image-select-none');
  eq(await js("document.querySelectorAll('.image-selection path').length"), 0, 'the selection is cleared');
  await press('Escape');
  await frame();
});
await test('Texture paint: layers, a stencil and cloning from the sidebar', async () => {
  await reset();
  await click('ws-paint');
  await frame();
  await hoverView();
  await press('n');
  await frame();
  await click('paint-add-texture');
  await sleep(150);
  await frame();
  const id = JSON.stringify(await doc('doc.images.at(-1).id'));
  const count = () => js(`(() => { const e = ${pixelsOf(id)}; let n = 0; for (let i = 0; i < e.rgba.length; i += 4) if (e.rgba[i] !== e.rgba[i + 1]) n++; return n; })()`);
  await click('paint-layer-add');
  await sleep(200);
  await frame();
  eq(await doc('doc.images.at(-1).layers.length'), 2, 'two layers');
  const top = await screenPos([0, 0, 1]);
  await cdp.drag([top.x - 15, top.y], [top.x, top.y], 4);
  await sleep(200);
  await frame();
  const painted = await count();
  assert(painted > 100, `painted on the new layer: ${painted}`);
  await click('paint-layer-hide-1');
  await sleep(200);
  eq(await count(), 0, 'the paint is on the second layer only');
  await click('paint-layer-hide-1');
  await sleep(200);
  eq(await count(), painted, 'and back');
  await chooseIn('paint-tool', 'CLONE');
  await frame();
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: top.x - 8, y: top.y, button: 'left', clickCount: 1, modifiers: 2 });
  await frame();
  const spot = await screenPos([0.6, 0.6, 1]);
  await cdp.drag([spot.x, spot.y], [spot.x + 8, spot.y], 4);
  await sleep(200);
  const cloned = await count();
  assert(cloned > painted * 1.1, `copied to another place: ${painted} to ${cloned}`);
  await chooseIn('paint-tool', 'DRAW');
  await frame();
  await chooseIn('stencil-image', JSON.parse(id));
  await frame();
  assert(await exists('stencil-size') && await exists('stencil-mode'), 'the settings of the stencil');
  await cdp.screenshot(path.join(shots, 'paint-layers.png'));
  await chooseIn('stencil-image', '');
  // The stencil's rows go away and the sidebar moves up under them: click once it stands still.
  await waitFor(async () => !(await exists('stencil-size')), 3000);
  await frame();
  await click('paint-layer-flatten');
  await waitFor(async () => (await doc('doc.images.at(-1).layers?.length ?? 0')) === 0, 3000).catch(() => {});
  eq(await doc('doc.images.at(-1).layers?.length ?? 0'), 0, 'one picture again');
  await sleep(200);
  eq(await count(), cloned, 'that looks the same');
  await hoverView();
  await press('n');
});
await test('Grease pencil: a hook follows its object, line art from the camera; line sets on the Render tab', async () => {
  await reset();
  await op('object.empty_add');
  await js("window.__my3d.doc.objects.at(-1).name = 'Hand'");
  await op('object.gpencil_add');
  await js("(() => { const a = window.__my3d; const o = a.doc.objects.find((x) => x.id === a.doc.activeId); o.location = [0, 0, 0]; o.data.layers[0].strokes = [{ points: [[0, 0, 0], [1, 0, 0]], width: 4, frame: a.doc.frame }]; a.changed('Draw', true); })()");
  await frame();
  await click('tab-data');
  await frame();
  await op('gpencil.modifier_add', { type: 'HOOK' });
  await frame();
  const hand = await js("window.__my3d.doc.objects.find((o) => o.name === 'Hand').id");
  await waitFor(() => exists('prop-object'), 8000);
  await chooseIn('prop-object', hand);
  await frame();
  assert(await doc('active.data.modifiers[0].bound?.matrix.length === 16'), 'choosing the object holds on from where it is');
  // What the 3D view really draws: the ribbon goes up with the empty.
  const height = () => js("(() => { const a = window.__my3d; const v = a.editorsOf('view3d')[0]; let top = -Infinity; v.api.sync.items.get(a.doc.activeId).grease.forEach((m) => { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) top = Math.max(top, p.getZ(i)); }); return top; })()");
  const before = await height();
  await js("(() => { const a = window.__my3d; a.doc.objects.find((o) => o.name === 'Hand').location[2] += 2; a.changed('Move', true); })()");
  await frame();
  await sleep(200);
  // As far as the hook's strength takes it (0.5 when made, as in Blender).
  const strength = await doc('active.data.modifiers[0].strength');
  assert(strength > 0 && Math.abs(await height() - before - 2 * strength) < 0.1, `drawn higher: ${before}, ${await height()} at strength ${strength}`);
  await click('gp-line-art');
  await frame();
  assert(await doc("active.data.layers.find((l) => l.name === 'Line Art')?.strokes.length > 0"), 'lines of the cube');
  await cdp.screenshot(path.join(shots, 'gp-hook.png'));
  await click('tab-render');
  await frame();
  await js("document.querySelector('[data-panel=r-freestyle].closed .panel-head')?.click()");
  await frame();
  await click('lineset-add');
  await frame();
  eq(await doc('doc.render.freestyle.sets.length'), 1, 'one more set of lines');
  await cdp.screenshot(path.join(shots, 'line-sets.png'));
  const lined = await js("(() => { const x = [...document.querySelectorAll('.panel:not(.closed) > .panel-body > .toggle')].filter((e) => e.offsetParent).map((e) => { const q = e.getBoundingClientRect(); return [q.top, q.bottom, e.parentElement]; }); return x.every((a, i) => !i || a[2] !== x[i - 1][2] || a[0] >= x[i - 1][1]); })()");
  assert(lined, 'each check on a line of its own');
  await click('lineset-remove-0');
  await frame();
  eq(await doc('doc.render.freestyle.sets.length'), 0, 'and gone');
});
await test('Sequencer: a multicam strip switches channels with the number keys', async () => {
  await reset('video');
  await js(`(async () => {
    const a = window.__my3d;
    const { createStrip, addStrip } = await import('/src/core/sequencer.js');
    a.doc.sequence = { strips: [], channels: 8 };
    addStrip(a.doc.sequence, createStrip('COLOR', { color: [1, 0, 0], start: 1, length: 40 }));
    addStrip(a.doc.sequence, createStrip('COLOR', { color: [0, 1, 0], start: 1, length: 40, channel: 2 }));
    a.op('screen.frame_jump', { end: false });
    a.invalidate();
  })()`);
  await frame();
  await click('menu-seq-add');
  await click('seq-add-MULTICAM');
  await frame();
  eq(await doc("doc.sequence.strips.filter((s) => s.type === 'MULTICAM').map((s) => [s.channel, s.source])"), [[3, 1]], 'above the rest, on channel 1');
  await js('(async () => { const a = window.__my3d; const { setFrame } = await import("/src/core/doc.js"); setFrame(a.doc, 15); a.invalidate(); })()');
  await frame();
  const tl = await rect(tid('seq-timeline'));
  await cdp.move?.(tl.x + 40, tl.y + 40);
  await press('2');
  await frame();
  eq(await doc("doc.sequence.strips.filter((s) => s.type === 'MULTICAM').map((s) => [s.start, s.source])"), [[1, 1], [15, 2]], 'cut at the playhead');
  await cdp.screenshot(path.join(shots, 'multicam.png'));
});
await test('Grease pencil: fill, colour and weight by dragging', async () => {
  await reset();
  await op('object.gpencil_add');
  await op('object.mode_set', { mode: 'PAINT_GPENCIL' });
  const r = await viewRect();
  const box = [[-60, -50], [60, -50], [60, 50], [-60, 50]].map(([x, y]) => [r.cx + x, r.cy + y]);
  for (let i = 0; i < 4; i++) await cdp.drag(box[i], box[(i + 1) % 4], 10);
  await frame();
  eq(await doc('active.data.layers[0].strokes.length'), 4, 'four sides');
  await click('tab-data');
  await frame();
  await chooseIn('prop-tool', 'FILL');
  await frame();
  assert(await exists('gp-brush-color'), 'its colour');
  await cdp.drag([r.cx - 20, r.cy], [r.cx - 18, r.cy], 2);
  await frame();
  eq(await doc('active.data.layers[0].strokes.filter((s) => s.area).length'), 1, 'one filled area');
  await cdp.screenshot(path.join(shots, 'gp-fill.png'));
  await chooseIn('prop-tool', 'VERTEX_PAINT');
  await frame();
  await cdp.drag([r.cx - 30, r.cy - 50], [r.cx + 30, r.cy - 50], 6);
  await frame();
  assert(await doc('active.data.layers[0].strokes.some((s) => s.colors?.some((c) => c && c[3] > 0))'), 'points were coloured');
  await chooseIn('prop-tool', 'WEIGHT_PAINT');
  await frame();
  await cdp.drag([r.cx - 30, r.cy + 50], [r.cx + 30, r.cy + 50], 6);
  await frame();
  eq(await doc('active.data.groups'), ['Group'], 'the group was made');
  await op('object.mode_set', { mode: 'OBJECT' });
});
await test('Particles: flocks, targets and swinging hair from the panel', async () => {
  await click('tab-particles');
  await frame();
  await click('add-particles');
  await frame();
  await js("(() => { const a = window.__my3d; const s = a.doc.objects.find((o) => o.id === a.doc.activeId).particles[0]; s.count = 30; s.frameEnd = 1; a.touch(); })()");
  await chooseIn('prop-physics', 'KEYED');
  await frame();
  const camera = await doc("doc.objects.find((o) => o.type === 'CAMERA').id");
  await chooseIn('particle-key-add', camera);
  await frame();
  eq(await doc('active.particles[0].keys'), [camera], 'a target');
  await click('particle-key-remove-0');
  await frame();
  eq(await doc('active.particles[0].keys.length'), 0, 'taken off');
  await chooseIn('prop-physics', 'BOIDS');
  await frame();
  assert(await exists('prop-boidSpeed') && await exists('prop-goal'), 'the settings of a flock');
  await js('(() => { const a = window.__my3d; a.doc.frameEnd = 30; })()');
  await click('particles-bake');
  await sleep(300);
  await js('window.__my3d.setFrame(25)');
  await frame();
  const at = (f) => js(`import('/src/core/physics.js').then((m) => { const d = window.__my3d.doc; const o = d.objects.find((x) => x.id === d.activeId); return m.particlesAt(d, o, o.particles[0], ${f})[0]; })`);
  const [a, b] = [await at(2), await at(25)];
  assert(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.3, `they fly: ${a} to ${b}`);
  await cdp.screenshot(path.join(shots, 'particles.png'));
});
await test('Bones: a constraint from the panel changes the pose, and comes off again', async () => {
  await op('object.armature_add');
  // The tabs change with the object: wait for them before pressing one.
  await frame();
  await click('tab-data');
  await frame();
  await click('bone-con-add-0');
  await frame();
  await js("[...document.querySelectorAll('.menu .menu-item')].find((b) => /Limit Scale|크기 제한/.test(b.textContent)).click()");
  await frame();
  eq(await doc('active.data.bones[0].constraints[0].type'), 'LIMIT_SCALE', 'added');
  await js("window.__my3d.doc.objects.find((o) => o.id === window.__my3d.doc.activeId).data.bones[0].pose.scale = [5, 5, 5]; window.__my3d.touch(); window.__my3d.invalidate();");
  await frame();
  const scale = await js(`(async () => {
    const { evaluatedArmature } = await import('/src/core/doc.js');
    const { bonePoseMatrices } = await import('/src/core/armature.js');
    const d = window.__my3d.doc;
    const e = bonePoseMatrices(evaluatedArmature(d, d.objects.find((o) => o.id === d.activeId)))[0].elements;
    return Math.hypot(e[4], e[5], e[6]);
  })()`);
  assert(Math.abs(scale - 2) < 1e-6, `held to its limit: ${scale}`);
  await click('bone-con-remove-0-0');
  await frame();
  eq(await doc('active.data.bones[0].constraints.length'), 0, 'removed');
});
await test('Grease pencil: fills and ribbons are drawn, and the eraser rubs out by dragging', async () => {
  await op('object.gpencil_add');
  await op('object.mode_set', { mode: 'PAINT_GPENCIL' });
  const r = await viewRect();
  await cdp.drag([r.cx - 80, r.cy], [r.cx + 80, r.cy], 16);
  await frame();
  eq(await doc('active.data.layers[0].strokes.length'), 1, 'a stroke');
  const shown = () => js("(() => { const a = window.__my3d; const v = a.editorsOf('view3d')[0].api.sync.items.get(a.doc.activeId); return (v.grease ?? []).length; })()");
  assert(await shown() >= 1, 'its ribbon is in the scene');
  await click('tab-data');
  await frame();
  assert(await exists('gp-smooth'), 'stroke tools');
  await js("(() => { const s = document.querySelector('[data-testid=prop-tool]'); s.value = 'ERASE'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  eq(await doc('active.data.tool'), 'ERASE', 'eraser chosen');
  const before = await doc('active.data.layers[0].strokes.reduce((n, s) => n + s.points.length, 0)');
  await cdp.drag([r.cx - 10, r.cy], [r.cx + 10, r.cy], 6);
  await frame();
  const after = await doc('active.data.layers[0].strokes.reduce((n, s) => n + s.points.length, 0)');
  assert(after < before, `points went: ${before} to ${after}`);
});
await test('Grease pencil: a sculpt brush pushes strokes, and modifiers and interpolation come from the panel', async () => {
  await op('object.mode_set', { mode: 'OBJECT' });
  await op('object.gpencil_add');
  await op('object.mode_set', { mode: 'PAINT_GPENCIL' });
  const r = await viewRect();
  await cdp.drag([r.cx - 80, r.cy], [r.cx + 80, r.cy], 16);
  await frame();
  await click('tab-data');
  await frame();
  const choose = (id, value) => js(`(() => { const s = document.querySelector('[data-testid=${id}]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await choose('prop-tool', 'SCULPT');
  await frame();
  assert(await exists('prop-sculptTool'), 'brush choice for sculpting');
  await choose('prop-sculptTool', 'PUSH');
  await js('(() => { const d = window.__my3d.doc.objects.find((o) => o.id === window.__my3d.doc.activeId).data; d.sculptRadius = 3; d.sculptStrength = 1; })()');
  await frame();
  const shape = () => doc('active.data.layers[0].strokes[0].points.map((p) => p.map((x) => x.toFixed(3)).join()).join(";")');
  const before = await shape();
  await cdp.drag([r.cx, r.cy], [r.cx, r.cy - 60], 8);
  await frame();
  assert((await shape()) !== before, 'the stroke was pushed');
  eq(await doc('active.data.layers[0].strokes.length'), 1, 'sculpting draws nothing new');
  await click('gp-mod-add');
  const row = await waitFor(() => js("(() => { const x = [...document.querySelectorAll('.menu .menu-item')].find((m) => m.textContent.trim() === 'Array'); if (!x) return null; const q = x.getBoundingClientRect(); return { cx: q.x + q.width / 2, cy: q.y + q.height / 2 }; })()"), 3000);
  await cdp.click(row.cx, row.cy);
  await frame();
  eq(await doc('active.data.modifiers.map((m) => m.type)'), ['ARRAY'], 'an Array modifier');
  assert(await exists('gp-mod-remove-0'), 'its panel');
  // Two drawings, four frames apart: interpolating fills the frames between.
  await js('(() => { const a = window.__my3d; const l = a.doc.objects.find((o) => o.id === a.doc.activeId).data.layers[0]; const s = l.strokes[0]; l.strokes = [{ ...s, frame: 1 }, { ...s, points: s.points.map((p) => [p[0], p[1], p[2] + 1]), frame: 5 }]; l.keyed = true; a.setFrame(3); a.touch(); })()');
  await frame();
  await click('gp-interpolate-seq');
  eq(await doc('[...new Set(active.data.layers[0].strokes.map((s) => s.frame))].sort((a, b) => a - b)'), [1, 2, 3, 4, 5], 'frames 2 to 4 drawn');
  await click('gp-mod-remove-0');
  eq(await doc('active.data.modifiers.length'), 0, 'removed');
  await op('object.mode_set', { mode: 'OBJECT' });
});
await test('Actions: I keys every bone in pose mode, and the Action menu saves, assigns and lays it into the NLA', async () => {
  await click('ws-animation');
  await sleep(100);
  await op('object.armature_add');
  await op('armature.bone_add');
  await op('object.mode_set', { mode: 'POSE' });
  await op('pose.select_all', { action: 'SELECT' });
  await hoverView();
  await press('i');
  eq(await doc('Object.keys(active.data.anim?.fcurves ?? {}).length'), 20, 'two bones keyed');
  await frame();
  assert(await js("[...document.querySelectorAll('.channel')].some((c) => /Pose/.test(c.textContent))"), 'the bone keys show in the Dope Sheet');
  await click('menu-dopesheet-action');
  await click('action-save');
  eq(await doc('doc.actions.map((a) => a.name)'), ['Pose'], 'saved');
  await js('(() => { const a = window.__my3d; a.doc.objects.find((o) => o.id === a.doc.activeId).data.anim.fcurves = {}; a.touch(); })()');
  await click('menu-dopesheet-action');
  const item = await waitFor(() => rect(tid('action-0')), 3000);
  await moveTo(item.cx, item.cy);
  await click('action-assign-0');
  eq(await doc('Object.keys(active.data.anim.fcurves).length'), 20, 'assigned back');
  await click('menu-dopesheet-action');
  const again = await waitFor(() => rect(tid('action-0')), 3000);
  await moveTo(again.cx, again.cy);
  await click('action-strip-0');
  eq(await doc('active.anim.nla.length'), 1, 'a strip on the object');
  assert(await doc('Object.keys(active.anim.nla[0].action).every((p) => p.startsWith("data.bones."))'), 'that moves the bones');
  await op('object.mode_set', { mode: 'OBJECT' });
  await click('ws-layout');
  await sleep(100);
});
await test('Liquid panel: surface tension and foam settings, and the foam material', async () => {
  await op('mesh.primitive_cube_add');
  await op('object.fluid_domain_toggle');
  await click('tab-physics');
  await frame();
  assert(await exists('prop-surfaceTension'), 'surface tension');
  await js("(() => { const c = document.querySelector('[data-testid=prop-foam] input') ?? document.querySelector('[data-testid=prop-foam]'); c.click(); })()");
  await frame();
  eq(await doc('active.fluid.foam'), true, 'foam on');
  await click('fluid-foam-material');
  eq(await doc('doc.materials.find((m) => m.id === active.materials[1])?.name'), 'Foam', 'a white material in the second slot');
  await op('object.fluid_domain_toggle');
});
await test('Constraint menu groups: Shrinkwrap from Relationship, and a Transform Cache that opens an Alembic file', async () => {
  await op('object.mode_set', { mode: 'OBJECT' });
  await op('mesh.primitive_cube_add');
  const cube = await doc('doc.activeId');
  await op('object.empty_add');
  await js(`(() => { const a = window.__my3d; const o = a.doc.objects.find((x) => x.id === a.doc.activeId); o.location = [0.2, 0.1, 6]; const c = a.doc.objects.find((x) => x.id === ${JSON.stringify(cube)}); c.location = [0, 0, 0]; c.rotation = [0, 0, 0]; c.scale = [1, 1, 1]; a.touch(); })()`);
  await frame();
  await click('tab-constraints');
  await frame();
  const open = async (group, type) => {
    await click('add-constraint');
    const g = await waitFor(() => rect(tid(`con-group-${group}`)), 3000);
    await moveTo(g.cx, g.cy);
    await click(`con-add-${type}`);
    await frame();
  };
  await open('relationship', 'SHRINKWRAP');
  await js(`(() => { const s = document.querySelector('[data-testid=prop-target]'); s.value = ${JSON.stringify(cube)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await frame();
  const pos = await js("import('/src/core/doc.js').then((d) => { const doc = window.__my3d.doc; return d.worldPosition(doc, doc.objects.find((o) => o.id === doc.activeId)); })");
  eq(pos.map((x) => Math.round(x * 100) / 100), [0.2, 0.1, 1], 'onto the top of the cube');
  await open('transform', 'TRANSFORM_CACHE');
  assert(await exists('cache-open-1'), 'an Open Cache File button');
  // The file the button would ask for, given straight to the same function.
  await js("Promise.all([import('/src/core/alembic.js'), import('/src/core/mesh.js')]).then(([a, m]) => { const o = window.__my3d.doc.objects.find((x) => x.id === window.__my3d.doc.activeId); window.__my3d.addCacheFile('moved.abc', a.exportABC([{ name: o.name, mesh: m.cubeMesh(1) }])); })");
  await frame();
  assert(await doc('active.constraints[1].cache !== "" && active.constraints[1].objectPath.endsWith("/" + active.name)'), 'the cache and its path filled in');
  assert(await js("[...document.querySelectorAll('[data-testid=prop-objectPath] option')].length >= 2"), 'its paths to choose from');
  await js(`(() => { const a = window.__my3d; a.doc.selected = [a.doc.activeId, ${JSON.stringify(cube)}]; })()`);
  await op('object.delete');
});
await test('Light groups and cryptomatte: a group made in the View Layer, an object put in it, and the passes on the Render Layers node', async () => {
  await op('object.mode_set', { mode: 'OBJECT' });
  await js('(() => { const v = window.__my3d.doc.viewLayers[0]; v.lightGroups = []; v.usePass.cryptoObject = false; window.__my3d.touch(); })()');
  await op('mesh.primitive_cube_add');
  await frame();
  await click('tab-viewlayer');
  await frame();
  await click('lightgroup-add');
  await frame();
  eq(await js('window.__my3d.doc.viewLayers[0].lightGroups.map((g) => g.name)'), ['Lightgroup'], 'one light group');
  await js("document.querySelector('[data-panel=vl-crypto].closed .panel-head')?.click()");
  await click('prop-cryptoObject');
  await frame();
  assert(await js('window.__my3d.doc.viewLayers[0].usePass.cryptoObject === true'), 'cryptomatte by object switched on');
  await click('tab-object');
  await frame();
  await js("document.querySelector('[data-panel=ob-shading] .panel-head')?.click()");
  await js("(() => { const s = document.querySelector('[data-testid=prop-lightGroup]'); s.value = 'Lightgroup'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  eq(await doc('active.lightGroup'), 'Lightgroup', 'the cube adds to the group');
  await click('ws-compositing');
  await sleep(100);
  if (!(await exists('node-CMP_RENDER_LAYERS'))) await click('node-use');
  await waitFor(() => exists('node-CMP_RENDER_LAYERS'), 3000);
  await frame();
  assert(await exists('socket-CMP_RENDER_LAYERS-out-Combined_Lightgroup'), 'a Combined socket for the light group');
  assert(await exists('socket-CMP_RENDER_LAYERS-out-CryptoObject00'), 'the cryptomatte layers');
  // A render gives the group's image and the cryptomatte layers to the compositor.
  await js("Object.assign(window.__my3d.doc.render, { width: 24, height: 16, percent: 100, samples: 2, engine: 'PATH', denoise: false })");
  await js('window.__my3d.startRender()');
  await waitFor(() => js('Boolean(window.__my3d.renderResult?.passes?.lightGroups) && !window.__my3d.isRendering()'), 60000, 100);
  assert(await js("Boolean(window.__my3d.renderResult.passes.lightGroups.Lightgroup && window.__my3d.renderResult.passes.light.CryptoObject00 && window.__my3d.renderResult.passes.light['Diffuse Direct'])"), 'the light group, cryptomatte and light passes came back');
  await click('ws-layout');
  await sleep(100);
  await op('object.delete');
});
await test('Particles as objects are real copies in the view', async () => {
  const count = await js(`(() => {
    const a = window.__my3d;
    const d = a.doc;
    const cube = d.objects.find((o) => o.type === 'MESH');
    a.op('mesh.primitive_plane_add');
    const emitter = d.objects.find((o) => o.id === d.activeId);
    a.op('object.particle_system_add', { kind: 'EMITTER' });
    Object.assign(emitter.particles[0], { count: 30, frameStart: 1, frameEnd: 1, renderAs: 'OBJECT', instanceObject: cube.id, size: 0.1, velocity: 0, randomVelocity: 0 });
    a.setFrame(2);
    a.touch();
    a.invalidate();
    return emitter.id;
  })()`);
  await frame();
  await frame();
  const copies = () => js("window.__my3d.editorsOf('view3d')[0].api.sync.instanceRoot.children.map((c) => ({ count: c.count, materials: Array.isArray(c.material) ? c.material.length : 1 }))");
  eq((await copies()).map((c) => c.count), [30], 'one copy each');
  // A copy wears every material of its object, not only the first.
  await js(`(() => { const a = window.__my3d; const d = a.doc; const cube = d.objects.find((o) => o.id === d.objects.find((x) => x.id === ${JSON.stringify(count)}).particles[0].instanceObject); const one = structuredClone(d.materials[0]); one.id = 'second-material'; one.name = 'Second'; one.baseColor = [1, 0, 0]; d.materials.push(one); window.__had = [cube.id, cube.materials]; cube.materials = [d.materials[0].id, one.id]; a.touch(); })()`);
  await click('shading-MATERIAL');
  await waitFor(async () => (await copies())[0]?.materials === 2, 3000);
  eq(await copies(), [{ count: 30, materials: 2 }], 'with both its materials');
  await click('shading-SOLID');
  await js("(() => { const a = window.__my3d; a.doc.objects.find((o) => o.id === window.__had[0]).materials = window.__had[1]; a.doc.materials = a.doc.materials.filter((m) => m.id !== 'second-material'); a.touch(); a.invalidate(); })()");
  // The panel: which way the copies are turned.
  await click('tab-particles');
  await frame();
  const turned = () => js("import('/src/core/scenes.js').then((m) => m.sceneInstances(window.__my3d.doc).slice(0, 30).map((x) => x.matrix.elements.slice(0, 3).map((v) => v.toFixed(3)).join()))");
  eq(new Set(await turned()).size, 1, 'all the same way');
  await js("(() => { const p = document.querySelector('[data-panel^=ps-turn-]'); if (p.classList.contains('closed')) p.querySelector('.panel-head').click(); p.scrollIntoView({ block: 'center' }); })()");
  await frame();
  await click('particle-rotations');
  await frame();
  await chooseIn('particle-rotationAxis', 'GLOBAL_X');
  await frame();
  await js("(() => { const a = window.__my3d; a.doc.objects.find((o) => o.id === a.doc.activeId).particles[0].phaseRandom = 2; a.touch(); })()");
  await frame();
  assert(new Set(await turned()).size > 20, 'each its own way');
  await click('particle-spinDynamic');
  await frame();
  assert(await exists('particle-spin'), 'and spinning has its axis');
  // A long name of a setting goes on to a second line: it is never cut off.
  eq(await js("[...document.querySelectorAll('.prop-label')].filter((l) => l.offsetParent && (l.scrollWidth > l.clientWidth + 1 || l.scrollHeight > l.parentElement.clientHeight + 1)).map((l) => l.textContent)"), [], 'no name is cut off');
  await cdp.screenshot(path.join(shots, 'particle-rotation.png'));
});
await test('A failing video encoder costs nothing: the next one or AVI still gets every frame', async () => {
  const r = await js(`(async () => {
    const { createVideoWriter } = await import('/src/ui/video.js');
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32;
    canvas.getContext('2d').fillRect(0, 0, 32, 32);
    const Real = window.VideoEncoder;
    const write = async () => { const w = await createVideoWriter({ width: 32, height: 32, fps: 24, format: 'MP4' }); for (let i = 0; i < 4; i++) await w.add(canvas); return w.finish(); };
    // Every encoder fails when flushed, as a busy hardware one does.
    class Broken extends Real { flush() { return Promise.reject(new Error('Flushing error.')); } }
    Broken.isConfigSupported = Real.isConfigSupported.bind(Real);
    window.VideoEncoder = Broken;
    const allFail = await write();
    // Only the first fails.
    let tries = 0;
    class FirstFails extends Real { flush() { return tries++ ? super.flush() : Promise.reject(new Error('Flushing error.')); } }
    FirstFails.isConfigSupported = Real.isConfigSupported.bind(Real);
    window.VideoEncoder = FirstFails;
    const firstFails = await write();
    window.VideoEncoder = Real;
    return { all: { extension: allFail.extension, frames: allFail.frames, fellBack: allFail.fellBack, said: allFail.problems.join() }, first: { extension: firstFails.extension, frames: firstFails.frames, fellBack: firstFails.fellBack, problems: firstFails.problems.length } };
  })()`);
  eq(r.all.extension, 'avi', 'all failing gives AVI');
  eq(r.all.frames, 4, 'with every frame');
  eq(r.all.fellBack, true, 'and says so');
  assert(r.all.said.includes('Flushing error'), 'with the reason');
  eq(r.first.extension, 'mp4', 'one failing gives the next');
  eq(r.first.frames, 4, 'with every frame');
  eq(r.first.fellBack, false, 'no fallback to report');
  assert(r.first.problems >= 1, 'the failure is noted');
});
await test('A volume shader renders in the workers, and baking writes a new image from the panel', async () => {
  const lit = await js(`(async () => {
    const a = window.__my3d;
    const d = a.doc;
    const { createNode, addLink, defaultShaderGraph } = await import('/src/core/nodes.js');
    const { renderPath } = await import('/src/ui/render.js');
    const cube = d.objects.find((o) => o.type === 'MESH');
    const m = d.materials.find((x) => x.id === cube.materials[0]) ?? d.materials[0];
    cube.materials = [m.id];
    m.useNodes = true;
    m.nodes = defaultShaderGraph(m);
    m.nodes.links = [];
    const out = m.nodes.nodes.find((n) => n.type === 'OUTPUT_MATERIAL');
    const v = createNode('VOLUME_PRINCIPLED', 0, 0, { Density: 2, Color: [0.1, 0.1, 0.1], 'Emission Color': [1, 0, 0], 'Emission Strength': 2 });
    m.nodes.nodes.push(v);
    addLink(m.nodes, v.id, 'Volume', out.id, 'Volume');
    d.world.color = [0, 0, 0];
    d.world.useNodes = false;
    Object.assign(d.render, { engine: 'PATH', width: 32, height: 18, percent: 100, samples: 12, bounces: 2, denoise: false, viewTransform: 'STANDARD' });
    const r = (await renderPath(d, {}).promise).linear;
    const c = (9 * 32 + 16) * 4;
    return [r.data[c], r.data[c + 1], r.data[c + 2]];
  })()`);
  assert(lit[0] > 0.2 && lit[0] > lit[1] * 3, `it glows red in the middle: ${lit}`);
  await js(`(() => { const a = window.__my3d; const o = a.doc.objects.find((x) => x.type === 'MESH'); a.doc.activeId = o.id; a.doc.selected = [o.id]; a.op('uv.reset'); })()`);
  const before = await doc('doc.images.length');
  await js("window.__my3d.op('object.bake', { type: 'POSITION', size: 32 })");
  await waitFor(() => js(`window.__my3d.doc.images.length > ${before}`), 8000, 50);
  const image = await doc('doc.images.at(-1).name');
  assert(/POSITION/.test(image), `named for what it holds: ${image}`);
  assert(await doc('doc.images.at(-1).dataUrl.startsWith("data:image/png")'), 'a picture');
  await click('tab-render');
  await frame();
  assert(await js("Boolean(document.querySelector('[data-testid=bake-run]')) || Boolean([...document.querySelectorAll('.panel-title, .panel-head, summary, button')].find((b) => /Bake|베이크/.test(b.textContent)))"), 'a Bake panel');
});
await test('Render passes: motion, a shadow catcher and an AOV reach the compositor', async () => {
  await click('tab-viewlayer');
  await frame();
  const result = await js(`(async () => {
    const a = window.__my3d; const d = a.doc;
    const { createNode, addLink, defaultShaderGraph, defaultCompositorGraph, nodeSockets } = await import('/src/core/nodes.js');
    const { syncRenderLayers } = await import('/src/core/passes.js');
    const { insertKey } = await import('/src/core/anim.js');
    const { renderPath } = await import('/src/ui/render.js');
    const layer = d.viewLayers[0];
    layer.usePass.vector = true; layer.usePass.shadowCatcher = true; layer.aovs = [{ name: 'mark' }];
    const cube = d.objects.find((o) => o.type === 'MESH');
    cube.location = [0, 0, 1];
    insertKey(cube, 'location.0', 1, 0, 'LINEAR'); insertKey(cube, 'location.0', 11, 5, 'LINEAR');
    a.op('mesh.primitive_plane_add', { size: 20 });
    const floor = d.objects.find((o) => o.id === d.activeId);
    floor.shadowCatcher = true; floor.location = [0, 0, 0];
    const m = d.materials.find((x) => x.id === cube.materials[0]);
    m.useNodes = true; m.nodes = defaultShaderGraph(m);
    const out = createNode('OUTPUT_AOV', 0, 0); out.values.name = 'mark'; out.values.Color = [0.25, 0.5, 1];
    m.nodes.nodes.push(out);
    Object.assign(d.render, { engine: 'PATH', width: 64, height: 36, percent: 100, samples: 4, bounces: 2, denoise: false, filmTransparent: true });
    d.frame = 5;
    const r = await renderPath(d, {}).promise;
    const most = (image, c) => { let x = 0; for (let i = c; i < image.data.length; i += 4) x = Math.max(x, Math.abs(image.data[i])); return x; };
    d.compositor = defaultCompositorGraph();
    syncRenderLayers(d);
    const sockets = nodeSockets(d.compositor.nodes.find((n) => n.type === 'CMP_RENDER_LAYERS')).outputs.map((s) => s.name);
    let clear = 0; for (let i = 3; i < r.linear.data.length; i += 4) if (r.linear.data[i] < 0.3) clear++;
    return { vector: most(r.passes.vector, 0), shadow: most(r.passes.shadow, 0), mark: [0, 1, 2].map((c) => most(r.passes.aovs.mark, c)), sockets, clear, frame: d.frame };
  })()`);
  assert(result.vector > 0.5, `the cube moves across pixels: ${result.vector}`);
  assert(result.shadow > 0.5, `its shadow: ${result.shadow}`);
  eq(result.mark, [0.25, 0.5, 1], 'the value of the material');
  assert(['Vector', 'Shadow Catcher', 'AOV mark'].every((s) => result.sockets.includes(s)), `sockets: ${result.sockets}`);
  assert(result.clear > 100, 'the floor itself is not seen');
  eq(result.frame, 5, 'the frame stays');
  await frame();
  assert(await exists('aov-0'), 'the list of AOVs in the panel');
  await cdp.screenshot(path.join(shots, 'passes.png'));
});
await test('Rendering: pictures reach the GPU engine, passes reach the result, and the menu writes a playable MP4', async () => {
  const gpu = await js(`(async () => {
    const a = window.__my3d;
    const d = a.doc;
    const { encodePNGDataUrl, createImageBuffer } = await import('/src/core/paint.js');
    const { createNode, addLink, defaultShaderGraph } = await import('/src/core/nodes.js');
    const { decodeImages, renderPath } = await import('/src/ui/render.js');
    const { gpuPathAvailable } = await import('/src/ui/gpupath.js');
    if (!gpuPathAvailable()) return { missing: true };
    // Left half red, right half blue, on a plane the camera looks down at.
    const picture = createImageBuffer(8, 8, [1, 0, 0, 1]);
    for (let y = 0; y < 8; y++) for (let x = 4; x < 8; x++) picture.rgba.set([0, 0, 255], (y * 8 + x) * 4);
    d.images.push({ id: 'img_split', name: 'Split', dataUrl: encodePNGDataUrl(picture) });
    a.op('mesh.primitive_plane_add', { size: 6 });
    const plane = d.objects.find((o) => o.id === d.activeId);
    plane.location = [0, 0, 1.2];
    plane.data.uvs = plane.data.faces.map((f) => f.map((v) => [plane.data.verts[v][0] / 6 + 0.5, plane.data.verts[v][1] / 6 + 0.5]));
    a.op('material.new');
    const m = d.materials.find((x) => x.id === plane.materials[0]) ?? d.materials.at(-1);
    plane.materials = [m.id];
    m.useNodes = true;
    m.nodes = defaultShaderGraph(m);
    const bsdf = m.nodes.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    const tex = createNode('TEX_IMAGE', 0, 0, { image: 'img_split' });
    m.nodes.nodes.push(tex);
    addLink(m.nodes, tex.id, 'Color', bsdf.id, 'Base Color');
    d.world.color = [1, 1, 1];
    d.world.nodes = null;
    const images = await decodeImages(d, {});
    const run = async (engine) => {
      Object.assign(d.render, { engine, width: 48, height: 27, percent: 100, samples: 32, bounces: 2, denoise: false, seed: 1, viewTransform: 'STANDARD' });
      return (await renderPath(d, images).promise).linear;
    };
    const [cpu, g] = [await run('PATH'), await run('GPU')];
    let [difference, redder, bluer] = [0, 0, 0];
    for (let i = 0; i < g.data.length; i += 4) {
      difference += Math.abs(g.data[i] - cpu.data[i]) + Math.abs(g.data[i + 2] - cpu.data[i + 2]);
      if (g.data[i] > g.data[i + 2] * 2) redder++;
      if (g.data[i + 2] > g.data[i] * 2) bluer++;
    }
    return { difference: difference / (g.data.length / 2), redder, bluer };
  })()`);
  assert(!gpu.missing, 'this browser renders to float textures');
  assert(gpu.redder > 20 && gpu.bluer > 20, `both halves of the picture show: ${JSON.stringify(gpu)}`);
  assert(gpu.difference < 0.2, `the GPU agrees with the CPU: ${JSON.stringify(gpu)}`);
  const made = await js(`(async () => {
    const a = window.__my3d;
    const d = a.doc;
    const { inspectMP4 } = await import('/src/core/videofile.js');
    Object.assign(d.render, { engine: 'PATH', width: 64, height: 48, percent: 100, samples: 1, bounces: 1, denoise: false, movieFormat: 'MP4' });
    d.frameStart = 1; d.frameEnd = 3; d.frameStep = 1;
    const made = [];
    const real = URL.createObjectURL;
    URL.createObjectURL = (b) => { made.push(b); return real.call(URL, b); };
    a.op('render.animation');
    for (let i = 0; i < 400 && !made.length; i++) await new Promise((r) => setTimeout(r, 100));
    URL.createObjectURL = real;
    if (!made.length) return { none: true };
    const bytes = new Uint8Array(await made[0].arrayBuffer());
    // ftyp comes first in an MP4.
    const box = bytes[4] === 0x66 ? inspectMP4(bytes) : null;
    const p = a.renderResult?.passes ?? {};
    const nonzero = (x) => Boolean(x?.data?.some((v, i) => i % 4 !== 3 && v !== 0));
    return { files: made.length, type: made[0].type, count: box?.count, width: box?.width, passes: Object.fromEntries(['position', 'uv', 'albedo', 'materialIndex', 'depth', 'normal'].map((n) => [n, nonzero(p[n])])) };
  })()`);
  assert(!made.none, 'a file came out');
  eq(made.files, 1, 'one file, not a file per frame');
  eq(made.type, 'video/mp4', 'an MP4');
  eq(made.count, 3, 'three frames');
  eq(made.width, 64, 'its size');
  for (const [name, has] of Object.entries(made.passes)) assert(has, `the ${name} pass holds something`);
});
await test('Geometry nodes: the zones are in the add list, and a repeat zone runs on an object', async () => {
  const z = await js(`(async () => {
    const a = window.__my3d;
    const { nodesForKind, createNode, addLink, defaultGeometryGraph } = await import('/src/core/nodes.js');
    const kinds = nodesForKind('GEOMETRY').map((n) => n.type ?? n);
    const d = a.doc;
    const o = d.objects.find((x) => x.type === 'MESH');
    const graph = defaultGeometryGraph();
    const input = graph.nodes.find((n) => n.type === 'GROUP_INPUT');
    const output = graph.nodes.find((n) => n.type === 'GROUP_OUTPUT');
    graph.links = [];
    const [start, grow, end] = [createNode('REPEAT_INPUT', 0, 0, { Iterations: 2 }), createNode('SUBDIVIDE_MESH'), createNode('REPEAT_OUTPUT')];
    graph.nodes.push(start, grow, end);
    addLink(graph, input.id, 'Geometry', start.id, 'Geometry');
    addLink(graph, start.id, 'Geometry', grow.id, 'Mesh');
    addLink(graph, grow.id, 'Mesh', end.id, 'Geometry');
    addLink(graph, end.id, 'Geometry', output.id, 'Geometry');
    o.modifiers.push({ type: 'NODES', name: 'Nodes', show: true, showRender: true, graph });
    const { evaluatedMesh } = await import('/src/core/doc.js');
    return { faces: evaluatedMesh(d, o).faces.length, listed: JSON.stringify(kinds).includes('REPEAT_INPUT') && JSON.stringify(kinds).includes('SIM_OUTPUT') };
  })()`);
  eq(z.faces, 96, 'twice subdivided');
  assert(z.listed, 'in the add list');
});
await test('Text Editor runs a script: bpy.ops adds objects; an error shows in the status bar', async () => {
  await click('ws-scripting');
  await sleep(100);
  await js("window.__my3d.editorsOf('text')[0].api.setText(`bpy.ops.mesh.primitive_cube_add({ location: [0, 5, 0] }); print('done');`, 'script.js')");
  await click('text-run');
  eq(await doc('doc.objects.length'), 4, 'added');
  assert(await js("window.__my3d.logLines.some((l) => l.text === 'done')"), 'print went to the log');
  await frame();
  assert(await js("[...document.querySelectorAll('[data-testid=info-log] .log-line')].some((l) => l.textContent === 'done')"), 'the Info editor shows it');
  await js("window.__my3d.editorsOf('text')[0].api.setText('nope.nope()')");
  await click('text-run');
  assert(await js("document.querySelector('[data-testid=status-msg]').classList.contains('status-error')"), 'error shown');
  await press('z', { ctrl: true });
});
await test('Console evaluates an expression and runs an operator', async () => {
  await click('ws-scripting');
  await sleep(100);
  await click('console-input');
  await cdp.send('Input.insertText', { text: 'bpy.data.objects.length * 2' });
  await press('Enter');
  await frame();
  assert(await js("[...document.querySelectorAll('[data-testid=console-log] .log-line')].some((l) => l.textContent === '6')"), 'result');
  await cdp.send('Input.insertText', { text: 'bpy.ops.object.empty_add()' });
  await press('Enter');
  eq(await doc('doc.objects.length'), 4, 'operator');
});
await test('Spreadsheet lists vertices and faces of the active object', async () => {
  await click('ws-geonodes');
  await sleep(100);
  eq(await js("document.querySelector('[data-testid=spreadsheet]').dataset.rows"), '8', 'vertices');
  await js("(() => { const s = document.querySelector('[data-testid=sheet-domain]'); s.value = 'FACE'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await frame();
  eq(await js("document.querySelector('[data-testid=spreadsheet]').dataset.rows"), '6', 'faces');
});

// ───────────────────────── files and undo

await test('a project saves and loads back intact, with modifiers, materials and keys', async () => {
  await op('object.modifier_add', { type: 'SUBSURF' });
  await op('anim.keyframe_insert');
  await js('window.__my3d.doc.objects[0].location[2] = 3');
  const text = await js("import('/src/core/doc.js').then((d) => d.serialize(window.__my3d.doc))");
  await op('mesh.primitive_cube_add');
  await js(`window.__my3d.replaceDocument(${JSON.stringify(text)}, true)`);
  await frame();
  eq(await doc('doc.objects.length'), 3, 'objects');
  eq(await doc('doc.objects[0].modifiers[0].type'), 'SUBSURF', 'modifier');
  eq(await doc('doc.objects[0].location[2]'), 3, 'location');
  eq(await doc('Object.keys(doc.objects[0].anim.fcurves).length'), 9, 'keys');
  eq(await js('window.__my3d.isDirty()'), false, 'loaded clean');
});
await test('import through drag and drop: OBJ, STL, GLB round trips make objects', async () => {
  const data = await js(`Promise.all([import('/src/core/io.js'), import('/src/core/mesh.js')]).then(async ([io, m]) => {
    const list = [{ name: 'Box', mesh: m.cubeMesh(2) }];
    const app = window.__my3d;
    const before = app.doc.objects.length;
    await app.importDropped(new File([io.exportOBJ(list)], 'a.obj'));
    await app.importDropped(new File([io.exportSTLBinary(list)], 'b.stl'));
    await app.importDropped(new File([io.exportGLB(list)], 'c.glb'));
    await app.importDropped(new File([io.exportPLY(list)], 'd.ply'));
    return app.doc.objects.length - before;
  })`);
  eq(data, 4, 'imported objects');
});
await test('a bad import shows a readable error with Copy, and the app keeps working', async () => {
  await js("window.__my3d.importDropped(new File(['not a model'], 'bad.glb'))");
  await waitFor(() => exists('error-text'), 3000);
  assert((await js("document.querySelector('[data-testid=error-text]').textContent")).length > 0, 'message');
  assert(await exists('error-copy'), 'copy button');
  await press('Escape');
  assert(await op('mesh.primitive_cube_add'), 'still works');
});
await test('Edit menu: undo history lists the steps and jumps', async () => {
  await op('mesh.primitive_cube_add');
  await op('mesh.primitive_torus_add');
  await menuLabel('menu-edit', 'Undo History');
  await frame();
  const n = await js("document.querySelectorAll('.menu[data-level=\"1\"] .menu-item').length");
  eq(n, 3, 'rows');
  await js("document.querySelector('.menu[data-level=\"1\"] .menu-item').click()");
  await frame();
  eq(await doc('doc.objects.length'), 3, 'jumped to the start');
});
await test('undo and redo walk through a long mixed session and end where they started', async () => {
  const start = await js("import('/src/core/doc.js').then((d) => d.serialize(window.__my3d.doc))");
  const steps = [['mesh.primitive_cube_add', {}], ['object.modifier_add', { type: 'MIRROR' }], ['object.editmode_toggle', {}], ['mesh.select_all', {}], ['mesh.subdivide', {}], ['object.editmode_toggle', {}], ['object.duplicate', {}], ['object.delete', {}]];
  for (const [id, props] of steps) assert(await op(id, props), id);
  let guard = 40;
  while (guard-- && await js('window.__my3d.ctx.history.canUndo')) await js('window.__my3d.undo()');
  eq(await js("import('/src/core/doc.js').then((d) => d.serialize(window.__my3d.doc))"), start, 'undone to the start');
  while (guard-- && await js('window.__my3d.ctx.history.canRedo')) await js('window.__my3d.redo()');
  eq(await doc('doc.objects.length'), 4, 'redone');
});

// ───────────────────────── every menu item

await test('every enabled menu row of the viewport in each state runs without a page error', async () => {
  // Rows that open system dialogs or end the program are left out; everything else runs for real.
  const skip = /^(wm\.|import_|export_|render\.|image\.open)/;
  const states = [
    async () => { await reset(); },
    async () => { await reset(); await op('object.editmode_toggle'); await op('mesh.select_all', { action: 'SELECT' }); },
  ];
  let ran = 0;
  for (const prepare of states) {
    await prepare();
    for (const title of ['menu-select', 'menu-add', 'menu-object']) {
      const collect = () => js(`window.__my3d.__rows = null`);
      await collect();
      const ids = await js(`(async () => {
        document.querySelector('[data-testid=${title}]').click();
        await new Promise((r) => requestAnimationFrame(r));
        const out = [];
        const walk = async (level) => {
          const menu = document.querySelectorAll('.menu')[level];
          for (const row of [...menu.querySelectorAll(':scope > .menu-item')]) {
            if (row.dataset.op && !row.disabled) out.push(row.dataset.op);
            if (row.querySelector('.menu-more') && !row.disabled) {
              row.dispatchEvent(new MouseEvent('mouseenter'));
              await new Promise((r) => requestAnimationFrame(r));
              await walk(level + 1);
            }
          }
        };
        await walk(0);
        window.__my3d.closeMenus();
        return [...new Set(out)];
      })()`);
      for (const id of ids) {
        if (skip.test(id)) continue;
        const r = await js(`(() => { try { window.__my3d.op(${JSON.stringify(id)}); return true; } catch (e) { return e.message; } })()`);
        assert(r === true, `${id}: ${r}`);
        ran++;
        await js("window.__my3d.closeMenus()");
        if (!(await doc('doc.objects.length')) || !(await doc('Boolean(active)'))) await prepare();
      }
      await frame();
    }
  }
  assert(ran > 40, `only ${ran} rows ran`);
});

await test('a sample of all 14 editors stays free of errors after heavy document changes', async () => {
  await click('ws-geonodes');
  await sleep(100);
  for (let i = 0; i < 6; i++) await op('mesh.primitive_uv_sphere_add', { location: [i * 2, 0, 0] });
  await frame();
  await click('ws-animation');
  await sleep(100);
  await click('ws-layout');
  await sleep(100);
  await op('object.select_all', { action: 'SELECT' });
  await op('object.delete');
  await frame();
  eq(await doc('doc.objects.length'), 0, 'empty');
  for (const ws of ['ws-modeling', 'ws-sculpting', 'ws-uv', 'ws-paint', 'ws-shading', 'ws-rendering', 'ws-compositing', 'ws-geonodes', 'ws-scripting', 'ws-layout']) {
    await click(ws);
    await frame();
  }
});

// ───────────────────────── preferences: own shortcuts, key configurations, theme files, studio lights, files of a project

const inWindow = (sel) => `window.__my3d.query(${JSON.stringify(sel)})`;
const tapIn = async (id) => { await js(`${inWindow(tid(id))}.click()`); await frame(); };
const setIn = async (id, value, event = 'change') => { await js(`(() => { const x = ${inWindow(tid(id))}; x.value = ${JSON.stringify(value)}; x.dispatchEvent(new Event('${event}', { bubbles: true })); })()`); await frame(); };
/** What sticks out of its box or stands out of line: scroll bars that should not be, and buttons of one row with different heights. */
const untidy = (selector, lists = '') => js(`(() => {
  const root = ${inWindow(selector)};
  const win = root.ownerDocument.defaultView;
  const out = [];
  for (let e = root; e && e !== root.ownerDocument.body; e = e.parentElement) { const s = win.getComputedStyle(e); if (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1) out.push('scrolls: ' + e.className + ' ' + e.scrollHeight + '/' + e.clientHeight); }
  for (const e of root.querySelectorAll('button, select, input, .toggle')) {
    if (${lists ? `e.closest(${JSON.stringify(lists)})` : 'false'}) continue;
    if (e.matches('button') && e.scrollWidth > e.clientWidth + 1) out.push('cut: ' + e.textContent);
  }
  for (const row of root.querySelectorAll('.btn-row, .light-top, .keymap-bar, .files-tools')) {
    const tops = new Map();
    for (const b of row.querySelectorAll('button')) { const r = b.getBoundingClientRect(); const k = [...tops.keys()].find((y) => Math.abs(y - r.top) < 8) ?? r.top; tops.set(k, [...(tops.get(k) ?? []), r]); }
    for (const line of tops.values()) if (line.some((r) => Math.abs(r.top - line[0].top) > 0.6 || Math.abs(r.height - line[0].height) > 0.6)) out.push('uneven: ' + row.className);
  }
  return out;
})()`);
const keptSettings = (keys) => js(`(() => { const s = window.__my3d.settings; for (const k of ${JSON.stringify(keys)}) delete s[k]; s.keymap = {}; window.__my3d.saveSettings(); })()`);

await test('A shortcut of one\'s own runs its operator with its settings, after being set and after a reload', async () => {
  await js('window.__my3d.openKeymap()');
  await frame();
  await tapIn('keyitem-add');
  await waitFor(() => js(`Boolean(${inWindow(tid('keyitem-search'))})`), 5000);
  eq(await js(`${inWindow(tid('keyitem-keep'))}.disabled`), true, 'nothing to keep yet');
  await setIn('keyitem-search', 'primitive_cube_add', 'input');
  await tapIn('keyitem-op-mesh.primitive_cube_add');
  await tapIn('keyitem-key');
  await js(`${inWindow(tid('keyitem-key'))}.ownerDocument.defaultView.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }))`);
  await frame();
  await setIn('keyitem-where', 'view3d');
  await js(`(() => { const f = ${inWindow(tid('op-size'))}; const i = f.matches('input') ? f : f.querySelector('input'); i.value = '5'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
  await frame();
  await cdp.screenshot(path.join(shots, 'prefs-keyitem.png'));
  eq(await untidy(tid('keyitem-side')), [], 'the dialog');
  await tapIn('keyitem-keep');
  eq(await js('window.__my3d.settings.keyItems.map(({ op, key, props, where }) => ({ op, key, props, where }))'), [{ op: 'mesh.primitive_cube_add', key: 'Ctrl+Alt+J', props: { size: 5 }, where: 'view3d' }], 'kept');
  await sleep(150);
  await cdp.screenshot(path.join(shots, 'prefs-keymap.png'));
  eq(await untidy('.keymap-window', '.keymap-list'), [], 'the window');
  await js('window.__my3d.closeAllDialogs()');
  const run = async (when) => {
    const n = await doc('doc.objects.length');
    await hoverView();
    await press('j', { ctrl: true, alt: true });
    await frame();
    eq(await doc('doc.objects.length'), n + 1, when);
    eq(await doc('Math.max(...active.data.verts.map((v) => v[0]))'), 2.5, `${when}: its size`);
  };
  await run('set');
  // The cubes it made are not saved: the page would ask before going, and the reload would wait on that question.
  await js('window.__my3d.saveSettings(); window.__my3d.fileSaved(); window.__leaving = true');
  await cdp.send('Page.reload');
  await waitFor(() => js('!window.__leaving && document.readyState === "complete" && Boolean(window.__my3d)'), 90000);
  await frame();
  await run('after a reload');
  await op('preferences.keyitem_remove', { item_id: 1 });
  const n = await doc('doc.objects.length');
  await hoverView();
  await press('j', { ctrl: true, alt: true });
  eq(await doc('doc.objects.length'), n, 'removed');
  await keptSettings(['keyItems', 'keymaps']);
});

await test('A key configuration is written to a file, read from it, chosen and removed; broken rows are told', async () => {
  await js(`(() => { const a = window.__my3d; a.settings.keymap = { 'mesh.rip': 'K' }; a.op('preferences.keyitem_add', { operator: 'object.shade_smooth', key: 'Ctrl+Alt+U', where: 'view3d' });
    window.__text = null; window.__make = URL.createObjectURL; URL.createObjectURL = (b) => { window.__text = b.text(); return window.__make.call(URL, b); }; a.op('preferences.keyconfig_export'); URL.createObjectURL = window.__make; })()`);
  const text = await js('window.__text');
  eq(Object.keys(JSON.parse(text).keys), ['mesh.rip'], 'the changed key');
  await op('preferences.keymap_restore', { all: true });
  eq(await js('[Object.keys(window.__my3d.settings.keymap).length, window.__my3d.settings.keyItems.length]'), [0, 0], 'restored');
  const file = JSON.parse(text);
  file.keys['mesh.no_such_thing'] = 'K';
  file.items.push({ op: 'text.run_script', key: 'no key' });
  await js(`window.__my3d.op('preferences.keyconfig_import', { text: ${JSON.stringify(JSON.stringify(file))}, filepath: 'C:/x/Mine.json' })`);
  await frame();
  eq(await js(`${inWindow(tid('keymap-left'))}.querySelectorAll('.file-row').length`), 2, 'two rows left out');
  await cdp.screenshot(path.join(shots, 'prefs-keymap-left.png'));
  await js('window.__my3d.closeAllDialogs(); window.__my3d.openKeymap()');
  await frame();
  const name = file.name;
  eq(await js(`${inWindow(tid('keymap-preset'))}.value`), name, 'it is the one in use');
  eq(await js("import('/src/core/ops.js').then((o) => o.getOp('mesh.rip').key)"), 'K', 'its key counts');
  eq(await js('window.__my3d.settings.keyItems.map((x) => x.key)'), ['Ctrl+Alt+U'], 'its shortcut came too');
  await setIn('keymap-preset', '\u0001');
  eq(await js("import('/src/core/ops.js').then((o) => o.getOp('mesh.rip').key)"), 'V', 'the default keys');
  await op('preferences.keyconfig_activate', { name });
  await op('preferences.keyitem_add', { operator: 'object.delete', key: 'K' });
  await op('preferences.keyconfig_test');
  await frame();
  assert((await js('window.__my3d.keyClashes.map((x) => x.key)')).includes('K'), 'K clashes');
  await js('window.__my3d.closeAllDialogs()');
  await op('preferences.keyconfig_remove', { name });
  eq(await js('Object.keys(window.__my3d.settings.keymaps)'), [], 'removed');
  await keptSettings(['keyItems', 'keymaps']);
});

await test('A theme file changes the colors of the interface; the standard theme brings them back', async () => {
  const color = (what = 'document.body') => js(`getComputedStyle(${what}).backgroundColor`);
  await js('window.__my3d.op("preferences.reset_default_theme")');
  const before = await color();
  const xml = '<bpy><Theme><topbar><ThemeTopBar><space><ThemeSpaceGeneric header="#123456ff" /></space></ThemeTopBar></topbar><user_interface><ThemeUserInterface><wcol_tool><ThemeWidgetColors inner_sel="#ff8800ff" /></wcol_tool></ThemeUserInterface></user_interface></Theme></bpy>';
  await js(`window.__my3d.op('preferences.theme_install', { text: ${JSON.stringify(xml)}, filepath: 'Deep_Blue.xml' })`);
  await frame();
  eq(await js("[getComputedStyle(document.querySelector('[data-theme-mode]')).getPropertyValue('--bg').trim(), getComputedStyle(document.querySelector('[data-theme-mode]')).getPropertyValue('--accent').trim()]"), ['#123456', '#ff8800'], 'the colors');
  assert(await color() !== before, 'the page looks another way');
  await js("window.__my3d.openSettings('themes')");
  await frame();
  await sleep(100);
  await cdp.screenshot(path.join(shots, 'prefs-themes.png'));
  eq(await untidy('.pref-buttons'), [], 'the page of themes');
  eq(await js(`window.__my3d.op('preferences.theme_install', { text: ${JSON.stringify(xml)}, filepath: 'Deep_Blue.xml', overwrite: false }); window.__my3d.settings.themes.length`), 1, 'not written over unasked');
  await js('window.__my3d.closeAllDialogs()');
  await op('preferences.reset_default_theme');
  eq(await color(), before, 'as it was');
  await js('window.__my3d.settings.themes = []; window.__my3d.saveSettings()');
});

await test('A studio light of one\'s own changes the pixels of the solid view, and a picture of one\'s own is used as matcap and as surroundings', async () => {
  // The middle of the cube, as red, green and blue.
  const middle = () => js(`new Promise((r) => { window.__my3d.invalidate(); requestAnimationFrame(() => requestAnimationFrame(r)); }).then(() => { const c = document.querySelector('[data-testid=gl-canvas]'); const v = window.__my3d.editorsOf('view3d')[0].api; const k = c.width / c.getBoundingClientRect().width; const p = v.project([0, 0, 0]); const s = document.createElement('canvas'); s.width = s.height = 8; const g = s.getContext('2d'); g.drawImage(c, p.x * k - 4, p.y * k - 4, 8, 8, 0, 0, 8, 8); return [...g.getImageData(4, 4, 1, 1).data.slice(0, 3)]; })`);
  await op('object.select_all', { action: 'DESELECT' });
  await frame();
  const grey = await middle();
  assert(Math.abs(grey[0] - grey[2]) < 25, `grey at first: ${grey}`);
  await js("window.__my3d.openSettings('lights')");
  await frame();
  await sleep(100);
  eq(await untidy(tid('light-page')), [], 'the page of lights');
  await cdp.screenshot(path.join(shots, 'prefs-lights.png'));
  await op('preferences.studiolight_copy_settings', { index: 0 });
  await frame();
  await sleep(60);
  const copied = await middle();
  // The copy of the program's own light looks much like it.
  assert(copied.every((x, i) => Math.abs(x - grey[i]) < 40), `the copy: ${copied} against ${grey}`);
  await js("(() => { const e = window.__my3d.settings.studioEdit; for (const l of e.lamps) { l.color = [1.5, 0, 0]; l.shine = [0, 0, 0]; } e.ambient = [0.1, 0, 0]; })()");
  await setIn('light-name', 'Red');
  await tapIn('light-save');
  await sleep(100);
  eq(await js('[window.__my3d.settings.studioLights.map((x) => x.name), window.__my3d.settings.studioEdit.on]'), [['Red'], false], 'kept');
  const red = await middle();
  assert(red[0] > red[1] + 80 && red[0] > red[2] + 80, `red light: ${red}`);
  await js('window.__my3d.closeAllDialogs()');
  // A picture that is green all over.
  const add = (type) => js(`(async () => { const c = document.createElement('canvas'); c.width = 64; c.height = 32; const g = c.getContext('2d'); g.fillStyle = '#00c000'; g.fillRect(0, 0, 64, 32); const b = new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer()); window.__my3d.op('preferences.studiolight_install', { type: '${type}', files: [{ name: 'green.png', bytes: b }] }); })()`);
  const use = (patch) => js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api; Object.assign(v.state, ${patch}); window.__my3d.invalidate(); })()`);
  const green = async () => { const [r, g, b] = await middle(); return g > r + 40 && g > b + 40; };
  await add('MATCAP');
  await waitFor(() => js('window.__my3d.studioLights.pictures.length === 1'), 5000);
  await use("{ matcap: 'own:' + window.__my3d.studioLights.pictures[0].id }");
  await waitFor(green, 8000);
  await use("{ matcap: null, studio: '', shading: 'MATERIAL' }");
  await sleep(200);
  const plain = await middle();
  await add('WORLD');
  await waitFor(() => js('window.__my3d.studioLights.pictures.length === 2'), 5000);
  await use('{ surround: window.__my3d.studioLights.pictures[1].id }');
  await waitFor(async () => { const now = await middle(); return now[1] - now[0] > plain[1] - plain[0] + 20; }, 8000);
  await js("window.__my3d.openSettings('lights')");
  await frame();
  await sleep(100);
  eq(await untidy(tid('light-page')), [], 'the page with pictures');
  await cdp.screenshot(path.join(shots, 'prefs-lights-used.png'));
  await js('window.__my3d.closeAllDialogs()');
  for (let i = 0; i < 3; i++) await op('preferences.studiolight_uninstall', { index: 1 });
  eq(await js("[window.__my3d.settings.studioLights.length, window.__my3d.studioLights.pictures.length, window.__my3d.editorsOf('view3d')[0].api.state.surround]"), [0, 0, null], 'all removed');
  await use("{ shading: 'SOLID' }");
  await sleep(100);
  eq(await middle(), grey, 'as at first');
  await keptSettings(['studioLights', 'studioEdit']);
});

await test('Files are packed into the project and unpacked again with the same bytes; what is missing is told', async () => {
  await js(`(() => { const a = window.__my3d; window.__files = []; window.__click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(fetch(this.href).then((r) => r.arrayBuffer()).then((b) => [this.download, b.byteLength])); else window.__click.call(this); };
    a.doc.clips = [...(a.doc.clips ?? []), { id: 901, kind: 'SOUND', name: 'hum.wav', dataUrl: 'data:audio/wav;base64,AQIDBAU=' }];
    a.op('image.new', { name: 'Dots', width: 16, height: 16 }); delete a.doc.images.at(-1).generated; })()`);
  await frame();
  eq(await js('window.__my3d.canRun("file.pack_all")'), true, 'there is something to pack');
  await op('file.pack_all');
  await waitFor(() => doc('doc.images.every((i) => i.pack)'), 5000);
  await op('file.show_files');
  await frame();
  await sleep(100);
  eq(await js(`${inWindow(tid('project-files'))}.querySelectorAll('.file-row').length`), 2, 'both are listed');
  eq(await untidy('.files-window'), [], 'the window of files');
  await cdp.screenshot(path.join(shots, 'prefs-files.png'));
  await js('window.__my3d.closeAllDialogs()');
  await op('file.unpack_all', { ask: false });
  await waitFor(() => js('window.__files.length === 2'), 5000);
  const files = await js('Promise.all(window.__files)');
  eq(files.find(([n]) => n === 'hum.wav'), ['hum.wav', 5], 'the sound as it was');
  assert(files.some(([n, size]) => /\.png$/.test(n) && size > 60), `the picture: ${JSON.stringify(files)}`);
  await waitFor(() => doc('doc.images.every((i) => !i.pack)'), 5000);
  await op('file.pack_all');
  await waitFor(() => doc('doc.images.every((i) => i.pack)'), 5000);
  await op('file.autopack_toggle');
  eq(await doc('doc.autopack'), true, 'packed by itself from now on');
  eq(await js("import('/src/core/doc.js').then((m) => m.deserialize(m.serialize(window.__my3d.doc)).autopack)"), true, 'and kept in the project');
  await js("window.__my3d.doc.clips.push({ id: 902, kind: 'VIDEO', name: 'gone.mp4', missing: 'C:/gone.mp4' }); window.__my3d.op('file.report_missing_files')");
  await frame();
  eq(await js(`${inWindow(tid('missing-files'))}.querySelectorAll('.file-row').length`), 1, 'one is missing');
  await js('window.__my3d.closeAllDialogs(); HTMLAnchorElement.prototype.click = window.__click');
});

// ───────────────────────── drawings and notes

const drawingData = (expr) => doc(`((d) => ${expr})(active.data)`);
const ownDrawing = async () => { await op('object.select_all', { action: 'SELECT' }); await op('object.delete'); await op('object.gpencil_add'); await op('object.mode_set', { mode: 'PAINT_GPENCIL' }); await frame(); return viewRect(); };
await test('drawings: the pointer draws a stroke, rubs it out, fills an outline, and brushes another mode', async () => {
  const r = await ownDrawing();
  await cdp.drag([r.cx - 150, r.cy], [r.cx - 30, r.cy - 60], 12);
  await frame();
  eq(await drawingData('d.layers[0].strokes.length'), 1, 'a stroke');
  assert(await drawingData('d.layers[0].strokes[0].points.length > 3'), 'with points along the way');
  await click('tool-gp-ERASE');
  await cdp.drag([r.cx - 90, r.cy - 80], [r.cx - 90, r.cy + 20], 10);
  await frame();
  eq(await drawingData('d.layers[0].strokes.length'), 2, 'rubbed through in the middle: two are left');
  await op('ed.undo');
  eq(await drawingData('d.layers[0].strokes.length'), 1, 'undone');
  await click('tool-gp-CIRCLE');
  await cdp.drag([r.cx - 40, r.cy + 20], [r.cx + 120, r.cy + 160], 8);
  await press('Enter');
  eq(await drawingData('d.layers[0].strokes.length'), 2, 'a circle');
  await click('tool-gp-FILL');
  await cdp.click(r.cx + 40, r.cy + 90);
  await waitFor(() => drawingData('d.layers[0].strokes.length === 3'), 5000);
  await op('object.mode_set', { mode: 'SCULPT_GPENCIL' });
  eq(await doc('doc.mode'), 'SCULPT_GPENCIL', 'another mode');
  await click('tool-gp-GRAB');
  const before = await drawingData('JSON.stringify(d.layers)');
  await cdp.drag([r.cx - 90, r.cy - 30], [r.cx - 90, r.cy + 20], 10);
  await frame();
  assert(await drawingData('JSON.stringify(d.layers)') !== before, 'the brush moved nothing');
  await op('object.mode_set', { mode: 'OBJECT' });
  eq(await doc('doc.mode'), 'OBJECT', 'and back');
});
/** The colour of the 3D view at a place of the scene. */
const viewColour = (p) => js(`(async () => { const v = window.__my3d.editorsOf('view3d')[0].api; const img = new Image(); img.src = v.capture(); await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const q = v.project(${JSON.stringify(p)}); const k = img.width / v.width(); return [...g.getImageData(Math.round(q.x * k), Math.round(q.y * k), 1, 1).data].slice(0, 3); })()`);
await test('drawings: a layer shows only inside its mask, and one that multiplies darkens what is behind', async () => {
  await js(`import('/src/core/doc.js').then((m) => {
    const app = window.__my3d; const d = app.doc; d.objects = [];
    const square = (x0, x1, y) => ({ points: [[x0, y, -1], [x1, y, -1], [x1, y, 1], [x0, y, 1]], cyclic: true, area: true, width: 1 });
    const o = m.addObject(d, { type: 'GPENCIL', name: 'Squares', data: { depthOrder: '2D', activeLayer: 1, modifiers: [], layers: [{ name: 'Under', color: [0, 0, 0], fillColor: [0.8, 0.8, 0.8], strokes: [square(-2, 0.5, 0)] }, { name: 'Over', color: [0, 0, 0], fillColor: [1, 0.5, 0.25], strokes: [square(-1, 2, 0)] }] } });
    d.activeId = o.id; d.selected = [];
    const v = app.editorsOf('view3d')[0].api; Object.assign(v.state, { shading: 'SOLID', grid: false }); app.changed('Test'); v.setView(0, 0);
  })`);
  await sleep(600);
  eq(await viewColour([1.5, 0, 0]), [255, 188, 137], 'the upper layer by itself');
  const under = await viewColour([-1.5, 0, 0]);
  await click('tab-data');
  await js(`(() => { const s = document.querySelector('[data-testid="prop-layerBlend"]'); s.value = 'MULTIPLY'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await frame();
  eq(await drawingData('d.layers[1].blend'), 'MULTIPLY', 'chosen in the panel');
  const both = await viewColour([-0.5, 0, 0]);
  const linear = (x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
  [1, 0.5, 0.25].forEach((k, i) => assert(Math.abs(linear(both[i]) - linear(under[i]) * k) < 0.02, `multiplied: ${both} over ${under}`));
  await js("import('/src/core/gpencil.js'); (() => { const l = window.__my3d.doc.objects[0].data.layers[1]; delete l.blend; l.useMasks = true; l.masks = [{ layer: 'Under' }]; window.__my3d.changed('Mask'); })()");
  await frame();
  eq(await viewColour([-0.5, 0, 0]), [255, 188, 137], 'seen inside the mask');
  assert((await viewColour([1.5, 0, 0])).join() !== '255,188,137', 'and not outside it');
});
/** Draws a note over an editor with D held, by real keys and the real pointer. */
const noteOver = async (id, from, to, quick = true) => {
  const r = await rect(tid(id));
  const at = ([x, y]) => [r.x + r.w * x, r.y + r.h * y];
  await moveTo(...at(from));
  if (quick) await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
  await cdp.drag(at(from), at(to), 8);
  if (quick) await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 });
  await frame();
};
const noteLine = (id) => js(`(() => { const line = document.querySelector('[data-testid=${id}] [data-testid=notes-flat] polyline'); if (!line) return null; const p = line.getAttribute('points').split(' ').map((x) => x.split(',').map(Number)); return { from: p[0], to: p.at(-1), n: p.length }; })()`);
await test('notes over the node editor: drawn, moved and grown with it, rubbed out, undone, saved', async () => {
  await op('material.new').catch(() => {});
  await op('material.use_nodes');
  await js("window.__my3d.setWorkspace('shading')");
  await waitFor(() => exists('node-editor'), 5000);
  await sleep(100);
  const state = "window.__my3d.editorsOf('nodes')[0].api.state";
  const nodes = await doc('JSON.stringify(doc.materials.map((m) => m.nodes?.nodes.map((n) => [n.x, n.y])))');
  await noteOver('node-editor', [0.1, 0.8], [0.4, 0.9]);
  const was = await noteLine('node-editor');
  const why = () => js("(() => { const a = window.__my3d; const f = document.activeElement; const r = document.querySelector('[data-testid=node-editor]').getBoundingClientRect(); const u = document.elementFromPoint(r.x + r.width * 0.1, r.y + r.height * 0.8); return JSON.stringify({ was: " + JSON.stringify(was) + ", focus: f?.tagName + ' ' + (f?.dataset?.testid ?? ''), under: u?.tagName + ' ' + (u?.dataset?.testid ?? u?.className), notes: a.doc.notes ?? null, size: [r.width, r.height], workspace: a.workspace }).slice(0, 900); })()");
  if (!(was?.n > 3)) assert(false, `the note is seen: ${await why()}`);
  eq(await doc('JSON.stringify(doc.materials.map((m) => m.nodes?.nodes.map((n) => [n.x, n.y])))'), nodes, 'no node moved');
  eq(await doc('[doc.notes.active, Object.keys(doc.notes.used)[0].split(":").slice(0, 2).join()]'), [null, 'node,SHADER'], 'kept for this tree, not for the 3D view');
  const zoom = await js(`${state}.zoom`);
  const [x, y] = await js(`[${state}.x, ${state}.y]`);
  const r = await rect(tid('node-editor'));
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.cx, y: r.cy, deltaX: 0, deltaY: -120 });
  await sleep(100);
  const now = await noteLine('node-editor');
  const k = (await js(`${state}.zoom`)) / zoom;
  const [x2, y2] = await js(`[${state}.x, ${state}.y]`);
  assert(Math.abs(k - 1) > 0.05, 'the wheel changed the size');
  assert(Math.abs(now.to[0] - (x2 + (was.to[0] - x) * k)) < 0.3 && Math.abs(now.to[1] - (y2 + (was.to[1] - y) * k)) < 0.3, 'the note went with the nodes');
  await js(`(() => { ${state}.nodeSideCollapsed = false; window.__my3d.invalidate(); })()`);
  await js("window.__my3d.op('gpencil.annotate', { mode: 'ERASER' })");
  await frame();
  const q = await rect(tid('node-editor'));
  const middle = [(now.from[0] + now.to[0]) / 2 / q.w, (now.from[1] + now.to[1]) / 2 / q.h];
  await noteOver('node-editor', [middle[0], middle[1] - 0.1], [middle[0], middle[1] + 0.1], false);
  eq(await js("document.querySelectorAll('[data-testid=node-editor] [data-testid=notes-flat] polyline').length"), 2, 'rubbed through');
  await op('ed.undo');
  await frame();
  eq(await js("document.querySelectorAll('[data-testid=node-editor] [data-testid=notes-flat] polyline').length"), 1, 'undone');
  await js("document.querySelector('[data-testid=note-stop]').click()");
  eq(await js("import('/src/core/doc.js').then((m) => Object.keys(m.deserialize(m.serialize(window.__my3d.doc)).notes.used).length)"), 1, 'in the project file');
  await cdp.screenshot(path.join(shots, 'notes-nodes.png'));
});
await test('notes over the image, the clip and the sequencer stay with what is shown there', async () => {
  await js(`(() => {
    const app = window.__my3d; const c = document.createElement('canvas'); c.width = 64; c.height = 48; c.getContext('2d').fillRect(0, 0, 64, 48); const dataUrl = c.toDataURL();
    app.op('image.new', { name: 'Paper', width: 64, height: 48 });
    app.doc.clips.push({ id: 'clip_note', kind: 'IMAGES', name: 'Film', frames: [dataUrl, dataUrl, dataUrl], width: 64, height: 48, start: 1, tracks: [{ id: 't1', name: 'Track', sel: true, color: [1, 0, 0], points: { 0: [20, 20], 1: [30, 24], 2: [40, 28] } }], activeTrack: 't1' });
    app.doc.activeClip = 'clip_note'; app.changed('Test');
  })()`);
  const first = async (type, id) => { const sw = await js("(() => { const el = document.querySelector('[data-testid=area-view3d] .editor-switch, .editor-switch'); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"); await cdp.click(sw.x, sw.y); await frame(); await click(`set-editor-${type}`); await waitFor(() => exists(id), 5000); await sleep(150); };
  await first('image', 'image-editor');
  await js("(() => { const e = window.__my3d.editorsOf('image')[0].api; e.show(window.__my3d.doc.images.at(-1).id); })()");
  await waitFor(() => js("Boolean(window.__my3d.editorsOf('image')[0].api.place())"), 5000);
  await frame();
  await noteOver('image-editor', [0.35, 0.4], [0.6, 0.6]);
  const inImage = await noteLine('image-editor');
  assert(inImage?.n > 3, `over the image: ${JSON.stringify(inImage)}`);
  await js("(() => { const s = window.__my3d.editorsOf('image')[0].api.state; s.zoom = 4; s.at = [0.5, 0.5]; window.__my3d.invalidate(); })()");
  await frame();
  const uv = await doc("doc.notes.sets.find((s) => s.id === doc.notes.used.image).layers[0].strokes[0].points[0]");
  const r = await rect(tid('image-editor'));
  const nearer = await noteLine('image-editor');
  assert(Math.abs(nearer.from[0] - (r.w / 2 + (uv[0] - 0.5) * 64 * 4)) < 0.6 && Math.abs(nearer.from[1] - (r.h / 2 - (uv[1] - 0.5) * 48 * 4)) < 0.6, `at its place in the picture: ${nearer.from}`);
  await first('clip', 'clip-editor');
  await noteOver('clip-overlay', [0.3, 0.3], [0.5, 0.5]);
  assert((await noteLine('clip-editor'))?.n > 3, 'over the clip');
  eq(await doc("Object.keys(doc.notes.used).sort()"), ['clip:clip_note', 'image'], 'each in its own');
  await js("(() => { window.__my3d.editorsOf('clip')[0].api.state.noteSource = 'TRACK'; window.__my3d.invalidate(); })()");
  await frame();
  eq(await noteLine('clip-editor'), null, 'the track has none yet');
  await noteOver('clip-overlay', [0.3, 0.3], [0.5, 0.5]);
  const here = await noteLine('clip-editor');
  await js('window.__my3d.setFrame(3)');
  await sleep(150);
  const there = await noteLine('clip-editor');
  assert(there.from[0] > here.from[0] + 5 && there.from[1] > here.from[1] + 2, `goes with the marker: ${here.from} → ${there.from}`);
  await first('sequencer', 'sequencer');
  await noteOver('seq-timeline', [0.3, 0.4], [0.5, 0.6]);
  await frame();
  const strip = await js("(() => { const l = document.querySelector('.seq-line [data-testid=notes-flat] polyline'); return l?.getAttribute('points').split(' ')[0].split(',').map(Number); })()");
  assert(strip, 'over the strips');
  await js("(() => { const s = window.__my3d.editorsOf('sequencer')[0].api.state; s.scroll += 5; window.__my3d.editorsOf('sequencer')[0].api.refresh(); })()");
  await sleep(100);
  const moved = await js("[document.querySelector('.seq-line [data-testid=notes-flat] polyline').getAttribute('points').split(' ')[0].split(',').map(Number)[0], window.__my3d.editorsOf('sequencer')[0].api.state.zoom]");
  assert(Math.abs(moved[0] - (strip[0] - 5 * moved[1])) < 0.6, 'goes with the frames');
  await cdp.screenshot(path.join(shots, 'notes-sequencer.png'));
});

// ── The feel of the 3D view: transforms, handles, regions, walking, the locked camera, four views, headers, pictures
const placeOf = () => doc('[...active.location]');
/** Modifier keys as a keyboard sends them: the key that goes down already counts itself. */
const hold = async (key, down) => { await cdp.send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', key, code: `${key}Left`, modifiers: down ? { Control: 2, Shift: 8 }[key] : 0, windowsVirtualKeyCode: { Control: 17, Shift: 16 }[key] }); await frame(); };
await test('Transform: G and an axis with a typed value; the pointer keeps hold of the object, with Shift, Ctrl and beyond the view', async () => {
  const v = await hoverView();
  await press('g');
  await press('x');
  for (const k of ['2', '.', '5']) await press(k);
  await press('Enter');
  eq((await placeOf()).map((x) => +x.toFixed(6)), [2.5, 0, 0], 'G X 2.5');
  await press('g');
  await press('z', { shift: true });
  await press('1');
  await press('Tab');
  await press('3');
  await press('Enter');
  eq((await placeOf()).map((x) => +x.toFixed(6)), [3.5, 3, 0], 'Shift+Z: in the plane, two numbers');
  await op('ed.undo');
  await op('ed.undo');
  eq(await placeOf(), [0, 0, 0], 'two steps back');
  await js('window.__my3d.closeMenus()');
  await moveTo(v.cx, v.cy);
  await press('g');
  const o = await screenPos([0, 0, 0]);
  const gone = async () => { const p = await screenPos(await placeOf()); return [p.x - o.x, p.y - o.y]; };
  await moveTo(v.cx + 1, v.cy);
  nearTo((await gone())[0], 1, 0.2, 'the first pixel counts');
  await moveTo(v.cx + 90, v.cy + 30);
  const g = await gone();
  nearTo(g[0], 90, 2, 'under the pointer, across');
  nearTo(g[1], 30, 2, 'under the pointer, down');
  const still = await placeOf();
  await hold('Shift', true);
  eq(await placeOf(), still, 'Shift alone moves nothing');
  await mouseTo('mouseMoved', v.cx + 190, v.cy + 30, { modifiers: 8 });
  await frame();
  nearTo((await gone())[0], 100, 2, 'with Shift a tenth of the way');
  const slow = await placeOf();
  await hold('Shift', false);
  eq(await placeOf(), slow, 'letting it go moves nothing');
  await hold('Control', true);
  eq((await placeOf()).map((x) => Math.abs(x - Math.round(x)) < 1e-6), [true, true, true], 'Ctrl snaps at once, the pointer at rest');
  await hold('Control', false);
  eq(await placeOf(), slow, 'and lets go again');
  // Over the panels it still follows; a click there ends it and presses nothing.
  await moveTo(v.x + v.w + 60, v.cy);
  assert((await gone())[0] > 200, 'over another editor');
  await cdp.click(v.x + v.w + 60, v.cy);
  await frame();
  eq(await js(`Boolean(${viewApi}.modal())`), false, 'a click outside the view ends it');
  assert((await placeOf())[0] !== 0, 'where it is');
  await op('ed.undo');
  eq(await placeOf(), [0, 0, 0], 'one step');
});
await test('Transform: a handle of the gizmo moves along its axis from the first pixel; Esc puts it back', async () => {
  await js(`${viewApi}.setTool('move')`);
  await frame();
  await sleep(60);
  const [o, t] = [await screenPos([0, 0, 0]), await screenPos([0, 0, 0.5])];
  const l = Math.hypot(t.x - o.x, t.y - o.y);
  const g = [o.x + ((t.x - o.x) / l) * 55, o.y + ((t.y - o.y) / l) * 55];
  await moveTo(g[0] - 1, g[1]);
  await moveTo(...g);
  await mouseTo('mousePressed', ...g, { button: 'left' });
  await frame();
  eq(await placeOf(), [0, 0, 0], 'pressing moves nothing');
  await mouseTo('mouseMoved', g[0], g[1] - 2, { button: 'left' });
  await frame();
  const first = await placeOf();
  assert(first[2] > 0 && first[2] < 0.1 && first[0] === 0 && first[1] === 0, `a little, along Z only: ${first}`);
  await mouseTo('mouseMoved', g[0] + 25, g[1] - 60, { button: 'left' });
  await frame();
  nearTo(o.y - (await screenPos(await placeOf())).y, 60, 3, 'as far as the pointer');
  await press('Escape');
  eq(await placeOf(), [0, 0, 0], 'Esc');
  await mouseTo('mouseReleased', g[0] + 25, g[1] - 60, { button: 'left' });
  await moveTo(...g);
  await dragPath([g, [g[0], g[1] - 20], [g[0], g[1] - 40]]);
  assert((await placeOf())[2] > 0.1, 'dragged and let go');
  await op('ed.undo');
  eq(await placeOf(), [0, 0, 0], 'one step');
  await js(`${viewApi}.setTool('select')`);
});
await test('Selecting in Edit Mode: box, circle and lasso take what is seen, and everything in X-ray', async () => {
  await op('object.editmode_toggle');
  await op('mesh.select_all', { action: 'DESELECT' });
  await doc("(active.data.selMode = 'vert')");
  const v = await viewRect();
  await frame();
  const picked = () => doc('active.data.selV.length');
  const all = [[v.x + 240, v.y + 60], [v.cx, v.cy], [v.x + v.w - 240, v.y + v.h - 60]];
  await dragPath(all);
  eq(await picked(), 7, 'the seven corners in front');
  await op('mesh.select_all', { action: 'DESELECT' });
  await js(`(() => { ${viewApi}.state.xray = true; window.__my3d.invalidate(); })()`);
  await frame();
  await dragPath(all);
  eq(await picked(), 8, 'X-ray: the hidden one too');
  const top = await js("(() => { const a = window.__my3d; const v = a.editorsOf('view3d')[0].api; const m = a.doc.objects.find((o) => o.id === a.doc.activeId).data; const r = document.querySelector('[data-testid=view3d]').getBoundingClientRect(); return m.verts.map((p) => v.project(p)).map((p) => [p.x + r.x, p.y + r.y]).sort((p, q) => p[1] - q[1])[0]; })()");
  await op('mesh.select_all', { action: 'DESELECT' });
  await js("window.__my3d.settings.selectShape = 'lasso'");
  await dragPath(Array.from({ length: 13 }, (_, i) => [top[0] + 25 * Math.cos((i / 12) * 2 * Math.PI), top[1] + 25 * Math.sin((i / 12) * 2 * Math.PI)]));
  eq(await picked(), 1, 'a lasso round one');
  await js("window.__my3d.settings.selectShape = 'circle'");
  await op('mesh.select_all', { action: 'DESELECT' });
  await dragPath([[top[0] - 6, top[1]], [top[0], top[1]], [top[0] + 6, top[1]]]);
  eq(await picked(), 1, 'the circle');
  await js("window.__my3d.settings.selectShape = 'box'");
  await op('ed.undo');
  eq(await picked(), 0, 'the stroke is one step');
  await js(`${viewApi}.state.xray = false`);
  await op('object.editmode_toggle');
});
await test('Walk mode: W goes ahead, looking about turns, a click stays and Esc goes back', async () => {
  const eye = () => js(`${viewApi}.camera().matrixWorld.elements.slice(12, 15)`);
  const ahead = () => js(`${viewApi}.camera().matrixWorld.elements.slice(8, 11).map((x) => -x)`);
  const v = await hoverView();
  await js('window.__my3d.settings.walkFreePointer = true');
  const walk = async (end) => {
    const [was, start] = [await viewState(), await eye()];
    await op('view3d.walk');
    await frame();
    // Looking about: the pointer turns the view.
    await moveTo(v.cx + 60, v.cy + 10);
    await moveTo(v.cx + 120, v.cy + 10);
    await sleep(60);
    assert(Math.abs((await viewState()).yaw - was.yaw) > 5, `looks about: ${was.yaw} → ${(await viewState()).yaw}`);
    const [from, way] = [await eye(), await ahead()];
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'w', code: 'KeyW', text: 'w', windowsVirtualKeyCode: 87 });
    await waitFor(async () => { const at = await eye(); return Math.hypot(...at.map((x, k) => x - from[k])) > 0.3; }, 5000);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87 });
    await sleep(120);
    const by = (await eye()).map((x, k) => x - from[k]);
    const l = Math.hypot(...by);
    assert(by.reduce((s, x, k) => s + x * way[k], 0) / l > 0.98, `straight ahead: ${by}`);
    await end();
    await frame();
    await sleep(60);
    await moveTo(v.cx, v.cy);
    return [was, start];
  };
  await walk(() => cdp.click(v.cx + 120, v.cy + 10));
  await moveTo(v.cx, v.cy);
  const kept = await eye();
  await sleep(100);
  eq(await eye(), kept, 'it has ended');
  const [, from] = await walk(() => press('Escape'));
  const back = await eye();
  assert(back.every((x, k) => Math.abs(x - from[k]) < 1e-4), `Esc: ${back} for ${from}`);
  await js('delete window.__my3d.settings.walkFreePointer');
});
await test('Camera to View: with the lock on, turning and zooming the view moves the camera', async () => {
  const v = await hoverView();
  const cam = () => doc("(() => { const c = doc.objects.find((o) => o.type === 'CAMERA'); return [...c.location, ...c.rotation]; })()");
  await op('view3d.view_camera');
  await sleep(350);
  const a = await cam();
  await dragPath([[v.cx, v.cy], [v.cx + 30, v.cy], [v.cx + 60, v.cy + 10]], 'middle');
  eq(await cam(), a, 'without the lock the camera stays');
  if (!(await viewState()).camView) { await op('view3d.view_camera'); await sleep(350); }
  await js(`(() => { ${viewApi}.state.lockCamera = true; window.__my3d.invalidate(); })()`);
  await dragPath([[v.cx, v.cy], [v.cx + 30, v.cy], [v.cx + 60, v.cy + 10]], 'middle');
  const b = await cam();
  assert(Math.hypot(...b.slice(0, 3).map((x, k) => x - a[k])) > 0.1, `it goes round: ${b}`);
  eq((await viewState()).camView, true, 'still looking through it');
  await mouseTo('mouseWheel', v.cx, v.cy, { deltaX: 0, deltaY: -100 });
  await frame();
  const d = (p) => Math.hypot(...p.slice(0, 3));
  assert(d(await cam()) < d(b) - 0.1, 'the wheel brings it nearer');
  await sleep(450);
  await op('ed.undo');
  await op('ed.undo');
  const back = await cam();
  assert(back.every((x, k) => Math.abs(x - a[k]) < 1e-6), `undone: ${back} for ${a}`);
  await js(`(() => { ${viewApi}.state.lockCamera = false; ${viewApi}.state.camView = false; window.__my3d.invalidate(); })()`);
});
await test('Quad view: four views, the straight ones are moved and not turned, and one view again', async () => {
  await hoverView();
  await op('screen.region_quadview');
  await sleep(250);
  eq(await js("window.__my3d.editorsOf('view3d').length"), 4, 'four views');
  const views = () => js("window.__my3d.editorsOf('view3d').map((e) => { const s = e.api.state; const r = e.api.root().getBoundingClientRect(); return { yaw: s.yaw, pitch: s.pitch, persp: s.persp, target: [...s.target], x: r.x, y: r.y, w: r.width, h: r.height }; })");
  const a = await views();
  eq(a.filter((x) => !x.persp).length, 3, 'three of them straight');
  for (const x of a) assert(x.w > 100 && x.h > 100, 'none is squeezed');
  const i = a.findIndex((x) => !x.persp);
  const p = a[i];
  const mid = [p.x + p.w / 2, p.y + p.h / 2];
  await dragPath([mid, [mid[0] + 20, mid[1]], [mid[0] + 40, mid[1] + 10]], 'middle');
  const b = await views();
  eq([b[i].yaw, b[i].pitch], [p.yaw, p.pitch], 'the direction stays');
  assert(JSON.stringify(b[i].target) !== JSON.stringify(p.target), 'it is moved');
  const k = a.findIndex((x) => x.persp);
  const q = [a[k].x + a[k].w / 2, a[k].y + a[k].h / 2];
  await dragPath([q, [q[0] + 20, q[1]], [q[0] + 40, q[1] + 10]], 'middle');
  assert((await views())[k].yaw !== b[k].yaw, 'the fourth turns');
  await cdp.screenshot(path.join(shots, 'quad-view.png'));
  await op('screen.region_quadview');
  await sleep(250);
  eq(await js("window.__my3d.editorsOf('view3d').length"), 1, 'one view again');
});
await test('Headers fold without clipping: every workspace, English and Korean, from the narrowest window up', async () => {
  const size = async (width, height) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await frame(); };
  const cut = () => js(`(() => {
    const out = [];
    for (const hdr of document.querySelectorAll('.area-header, .topbar, [data-testid=statusbar]')) {
      const box = hdr.getBoundingClientRect();
      if (!box.width) continue;
      for (const el of hdr.querySelectorAll('button, select, input, .menu-title, label')) {
        const b = el.getBoundingClientRect();
        if (!b.width || getComputedStyle(el).visibility === 'hidden') continue;
        let bad = b.right > box.right + 1 || b.left < box.left - 1 || b.right > innerWidth + 1;
        for (let p = el.parentElement; p && p !== hdr.parentElement; p = p.parentElement) { const q = p.getBoundingClientRect(); if (getComputedStyle(p).overflowX !== 'visible' && (b.right > q.right + 1 || b.left < q.left - 1)) bad = true; }
        if (bad) out.push((hdr.closest('.area')?.dataset.editor ?? hdr.dataset.testid ?? hdr.className) + ': ' + (el.dataset.testid ?? el.textContent.trim().slice(0, 16)));
      }
    }
    return out;
  })()`);
  const bad = [];
  try {
    for (const language of ['en', 'ko']) {
      if (await js(`window.__my3d.settings.language !== '${language}'`)) { await click('language'); await sleep(250); }
      const least = Math.ceil(await js('window.__my3d.minWidth'));
      for (const id of await js("[...document.querySelectorAll('[data-testid=workspaces] button')].map((b) => b.dataset.testid)")) {
        await size(1600, 800);
        await js(`document.querySelector(${JSON.stringify(tid(id))}).click()`);
        await sleep(120);
        for (const width of [least, least + 90, least + 200, 1500]) {
          await size(width, 700);
          await sleep(60);
          const found = await cut();
          if (found.length) bad.push(`${language} ${id} ${width}: ${[...new Set(found)].slice(0, 5).join(', ')}`);
        }
      }
    }
  } finally {
    await size(1600, 950);
    if (await js("window.__my3d.settings.language !== 'en'")) await click('language');
  }
  eq(bad, [], 'nothing is cut off');
});
await test('Layered renders are merged and denoised through their file windows, and a viewport render shows its picture', async () => {
  await js(`(async () => {
    const { exr } = await import('/src/core/comp/files.js');
    const { readExr } = await import('/src/core/exr.js');
    const [w, h] = [32, 24];
    window.__layered = async (name, value, samples, data) => {
      const passes = { 'ViewLayer.Combined.R': value, 'ViewLayer.Combined.G': value, 'ViewLayer.Combined.B': value, 'ViewLayer.Combined.A': 1, ...(data ? Object.fromEntries(['Albedo.R', 'Albedo.G', 'Albedo.B', 'Normal.X', 'Normal.Y', 'Normal.Z'].map((n) => ['ViewLayer.Denoising ' + n, n === 'Normal.Z' ? 1 : n.startsWith('Normal') ? 0 : 0.8])) : {}) };
      let seed = 7;
      const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const channels = Object.fromEntries(Object.entries(passes).map(([k, v]) => { const d = new Float32Array(w * h * 4); for (let i = 0; i < w * h; i++) d[i * 4] = k.includes('Combined') && !k.endsWith('A') && data ? v * (0.5 + noise()) : v; return [k, { data: d, at: 0, full: true }]; }));
      return new File([await exr(w, h, channels, { depth: '16', codec: 'ZIP', notes: { 'cycles.ViewLayer.samples': String(samples) } })], name);
    };
    window.__spread = (bytes, name) => { const p = readExr(new Uint8Array(bytes)).parts[0]; const d = p.channels.find((c) => c.name === name).data; const m = d.reduce((s, x) => s + x, 0) / d.length; return [m, Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / d.length)]; };
    window.__files = []; window.__press = HTMLInputElement.prototype.click; window.__link = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(fetch(this.href).then((r) => r.arrayBuffer()).then((b) => [this.download, b])); else window.__link.call(this); };
    // The system's own file window cannot be pressed from here: its answer is given instead.
    HTMLInputElement.prototype.click = function () { if (this.type !== 'file') { window.__press.call(this); return; } window.__asked = [this.accept, this.multiple]; const dt = new DataTransfer(); for (const f of window.__give) dt.items.add(f); this.files = dt.files; this.onchange(); };
  })()`);
  try {
    await js("(async () => { window.__give = [await window.__layered('b.exr', 3, 10), await window.__layered('a.exr', 1, 30)]; })()");
    await menu('menu-render', 'op:cycles.merge_images').catch(() => op('cycles.merge_images'));
    await waitFor(() => js('window.__files.length === 1'), 8000);
    eq(await js('window.__asked'), ['.exr', true], 'asks for layered files');
    const [name, mean] = await js("window.__files[0].then(([n, b]) => [n, window.__spread(b, 'ViewLayer.Combined.R')[0]])");
    eq(name, 'a_merged.exr', 'the name');
    nearTo(mean, 1.5, 1e-3, '30 samples of 1 and 10 of 3');
    await js("(async () => { window.__files = []; window.__give = [await window.__layered('shot_0001.exr', 0.5, 4, true), await window.__layered('shot_0002.exr', 0.5, 4, true)]; })()");
    await op('cycles.denoise_animation');
    await waitFor(() => js('window.__files.length === 2'), 90000);
    const clean = await js("Promise.all(window.__files.map((f) => f.then(([n, b]) => [n, ...window.__spread(b, 'ViewLayer.Combined.R')])))");
    eq(clean.map((x) => x[0]), ['shot_0001_denoised.exr', 'shot_0002_denoised.exr'], 'each file');
    for (const [, m, spread] of clean) { nearTo(m, 0.5, 0.05, 'as bright'); assert(spread < 0.05, `quieter than 0.146: ${spread}`); }
    await waitFor(() => js('!document.querySelector(".progress-dialog, [data-testid^=dialog-progress]")'), 5000);
  } finally {
    await js('(() => { HTMLInputElement.prototype.click = window.__press; HTMLAnchorElement.prototype.click = window.__link; })()');
  }
  await js('Object.assign(window.__my3d.doc.render, { width: 320, height: 180, percent: 100 })');
  await op('render.opengl');
  await waitFor(() => rect(tid('render-picture')), 8000);
  eq(await js("(() => { const c = document.querySelector('[data-testid=render-picture]'); return [c.width, c.height]; })()"), [320, 180], 'the size of the render');
  assert((await canvasStats(tid('render-picture'))).distinct > 3, 'a picture');
  await cdp.screenshot(path.join(shots, 'viewport-render.png'));
  await js('window.__my3d.closeAllDialogs()');
  await frame();
});

stop();
vite.stop();
const failed = results.filter((r) => !r.ok).length;
fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify(results, null, 2));
console.log(totalsLine('E2E', results.length - failed, failed));
process.exit(failed ? 1 : 0);
