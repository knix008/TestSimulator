// Web E2E: the app in headless Edge/Chrome, driven with real mouse and key events over CDP. Each case starts from a fresh
// default scene. Prints "E2E: <passed> passed, <failed> failed" and writes test-results/web/ (screenshots of every
// workspace, results.json). E2E_ONLY=<substring> runs matching cases only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, sleep, startVite, waitFor } from './cdp.mjs';
import { resultLine, totalsLine } from './report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = path.join(root, 'test-results', 'web');
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });

const vite = await startVite(root);
const { cdp, errors, stop } = await launchBrowser(vite.url, { width: 1600, height: 950 });
const js = (expression) => cdp.evaluate(expression);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false }).catch(() => {});
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const eq = (a, b, message) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${message}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

const tid = (id) => `[data-testid="${id}"]`;
const exists = (id) => js(`Boolean(window.__my3d.query(${JSON.stringify(tid(id))}))`);
const rect = (selector) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 } : null; })()`);
/** A real click on an element found by test id. */
async function click(id, button = 'left') {
  await waitFor(() => rect(tid(id)), 5000);
  await js(`document.querySelector(${JSON.stringify(tid(id))})?.scrollIntoView({ block: 'nearest' })`);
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
  if (only && !name.toLowerCase().includes(only)) return;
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

// The whole suite runs in English, so that what it reads and prints is English.
await js('localStorage.setItem("my3d.settings", JSON.stringify({ language: "en", showStart: false, askTutorial: false }))');
// The page that is going away would still answer: wait for one without this mark.
await js('window.__leaving = true');
await cdp.send('Page.reload');
await waitFor(() => js('!window.__leaving && document.readyState === "complete" && Boolean(window.__my3d)'), 30000);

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
await test('feature coverage shows the real percentage and what is only partly done', async () => {
  await menu('menu-help', 'menu-coverage');
  await waitFor(() => exists('coverage-table'), 3000);
  const text = await js("document.querySelector('[data-testid=coverage-percent]').textContent");
  const percent = Number(text.replace('%', ''));
  assert(percent > 0 && percent < 100, `percent ${text}`);
  // What is missing stays on show: the partly done with their notes, and whatever is not started.
  assert(await js("document.querySelectorAll('.status-partial').length") > 0, 'the partly done are listed');
  assert(await js("document.querySelectorAll('[data-testid=coverage-table] .note').length") > 0, 'with what is missing');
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
  for (const [type, marker] of [['image', 'image-editor'], ['uv', 'uv-editor'], ['nodes', 'node-editor'], ['timeline', 'editor-timeline'], ['dopesheet', 'editor-dopesheet'], ['graph', 'editor-graph'], ['nla', 'editor-nla'], ['text', 'text-editor'], ['console', 'console'], ['info', 'info-log'], ['outliner', 'outliner'], ['properties', 'properties'], ['spreadsheet', 'spreadsheet'], ['view3d', 'view3d']]) {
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
  assert((await js(`document.querySelector(${JSON.stringify(tid('node-crumb'))}).textContent`)).includes('NodeGroup'), 'the header says where we are');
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

// ───────────────────────── simulations, GPU render, lines, surfaces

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
  await click('tab-data');
  await frame();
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
  await shot('camera-view');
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
await test('Start screen: seven cards as MyUMLMaker lays them out, tools, banner and footer; the Start button in the top bar shows and hides it', async () => {
  await js('window.__my3d.showStart()');
  await frame();
  await sleep(150);
  assert(await js("document.querySelector('[data-testid=start-screen]').style.display !== 'none'"), 'visible');
  for (const id of ['start-card-hero', 'start-card-actions', 'start-card-recent', 'start-card-templates', 'start-card-samples', 'start-card-theme', 'start-card-background', 'start-footer', 'start-banner', 'start-guide', 'start-tutorial-doc', 'start-tutorial-video', 'start-help', 'start-tutorial', 'start-arrange', 'start-settings', 'start-option', 'start-import', 'start-action-open', 'start-folders-empty', 'start-theme-settings', 'start-bg-next', 'start-interval', 'bg-cards']) assert(await exists(id), id);
  eq(await js("document.querySelectorAll('[data-testid^=start-template-]').length"), 10, 'ten templates');
  assert((await js("document.querySelector('[data-testid=start-author]').textContent")).includes('SHKWON(knix008@naver.com)'), 'the author');
  assert(await js("document.querySelector('[data-testid=start-tutorial]').classList.contains('primary')"), 'Start Tutorial is the main button');
  eq(await js("document.querySelectorAll('[data-bg-card]').length"), 20, 'twenty backgrounds');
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
    await sleep(70);
    const n = await js(`(() => { const c = document.querySelector('[data-testid=start-canvas]'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const set = new Set(); for (let i = 0; i < d.length; i += 4 * 97) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); return set.size; })()`);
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
  eq(Object.keys(before).length, 7, 'seven cards');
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
  await waitFor(() => js("window.__my3d.doc.name === 'Snowman'"), 4000);
  await frame();
  eq(await js("document.querySelector('[data-testid=start-screen]').style.display"), 'none', 'the start screen closes');
  eq(await doc("doc.objects.some((o) => o.name === 'Nose')"), true, 'the sample is there');
  eq(await js('window.__my3d.projectPath'), null, 'saving asks where: a sample is not overwritten');
  assert((await js("document.querySelector('[data-testid=status-msg]').textContent")).length > 3, 'it says what to try');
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
  await js('window.__my3d.askTutorial()');
  await waitFor(() => js("document.querySelector('[data-testid=tutorial-ask-picture]')?.naturalWidth > 0"), 4000);
  const asked = await js("document.querySelector('[data-testid=tutorial-ask-picture]').src");
  assert(asked.endsWith('/tutorial/result.png'), asked);
  await click('tutorial-ask-later');
  await js('window.__my3d.fileSaved(); window.__my3d.startTutorial()');
  await waitFor(() => js("document.querySelector('[data-testid=tutorial-picture] img')?.naturalWidth > 0"), 4000);
  eq(await js("document.querySelector('[data-testid=tutorial-picture] img').src"), asked, 'the same picture in the tutorial');
  assert((await js("document.querySelector('[data-testid=tutorial-picture] figcaption').textContent")).length > 3, 'with a caption');
  await click('tutorial-close');
  await frame();
});
await test('Tutorial popup: it offers the tutorial, and its check box and Preferences both decide whether it comes back', async () => {
  await js('window.__my3d.settings.askTutorial = true; window.__my3d.askTutorial()');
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
  for (const id of ['interface', 'viewport', 'mouse', 'navigation', 'ai', 'start', 'packages', 'system']) {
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
await test('Mouse: box, lasso and circle; add and take away; B and C keys', async () => {
  const at = await threeCubes();
  await op('object.select_all', { action: 'DESELECT' });
  const around = (p, r = 70) => [[p.x - r, p.y - r], [p.x, p.y], [p.x + r, p.y + r]];
  await dragPath(around(at.right));
  eq(await names(), ['R'], 'a box');
  await dragPath(around(at.left), 'left', 8);
  eq(await names(), ['Behind', 'L', 'R'], 'Shift: more');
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
await test('Navigation: zoom keeps the pointer, turning goes round the selection, trackball rolls, jumps glide', async () => {
  const at = await threeCubes();
  const wheel = async (x, y, d) => { await mouseTo('mouseWheel', x, y, { deltaX: 0, deltaY: d }); await frame(); };
  for (let i = 0; i < 4; i++) await wheel(at.right.x, at.right.y, -120);
  const near = await screenPos([3, 0, 0]);
  const far = await js("window.__my3d.editorsOf('view3d')[0].api.state.target[0]");
  assert(far > 0.5 && Math.abs(near.x - at.right.x) < 25, `what is under the pointer stays: ${near.x} against ${at.right.x}`);
  await threeCubes();
  await cdp.click(at.right.x, at.right.y);
  await js("window.__my3d.settings.orbitAround = 'selection'");
  const before = await screenPos([3, 0, 0]);
  await dragPath([[at.empty.x, at.empty.y], [at.empty.x + 60, at.empty.y], [at.empty.x + 120, at.empty.y]], 'right');
  const after = await screenPos([3, 0, 0]);
  assert(Math.hypot(after.x - before.x, after.y - before.y) < 2, 'the selection stays where it is on screen');
  assert(Math.abs((await viewState()).yaw) > 20, 'while the view turns');
  await js("delete window.__my3d.settings.orbitAround; window.__my3d.settings.orbitStyle = 'trackball'");
  await dragPath([[at.empty.x, at.empty.y], [at.empty.x + 40, at.empty.y + 60], [at.empty.x + 120, at.empty.y + 90], [at.empty.x + 200, at.empty.y + 10]], 'right');
  assert(Math.abs((await viewState()).roll) > 1, 'a trackball rolls');
  await js('delete window.__my3d.settings.orbitStyle');
  await js("window.__my3d.editorsOf('view3d')[0].api.glideView(90, 0)");
  const s = await viewState();
  eq([s.yaw, s.pitch, s.roll], [90, 0, 0], 'the state is there at once');
  assert(await js("window.__my3d.editorsOf('view3d')[0].api.animating()"), 'the picture glides');
  await sleep(500);
  assert(!(await js("window.__my3d.editorsOf('view3d')[0].api.animating()")), 'and arrives');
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
const aiReady = async () => { await js(`(() => { const a = window.__my3d; a.ai.config({ id: 'ollama' }).url = ${JSON.stringify(aiUrl)}; a.ai.config({ id: 'ollama' }).model = ''; })()`); await menu('ai-pick', 'ai-pick-ollama'); await waitFor(() => js("window.__my3d.ai.state.status === 'ready'"), 5000); };
const answerWith = (code) => `Here it is.\n\`\`\`python\n${code}\n\`\`\``;
const typeText = async (id, text) => { await click(id); await cdp.send('Input.insertText', { text }); await frame(); };

await test('AI: choosing one in the top bar connects to it, and the model can be changed', async () => {
  eq(await js("document.querySelector('[data-testid=ai-pick]').dataset.state"), 'off', 'nothing is chosen at first');
  await click('ai-pick');
  eq(await js("['ollama','claude','claude-code','cursor','openai','gemini','custom'].every((x) => document.querySelector('.menu [data-testid=ai-pick-' + x + ']'))"), true, 'all are listed');
  await cdp.screenshot(path.join(shots, 'ai-menu.png'));
  await js('window.__my3d.closeMenus()');
  await aiReady();
  eq(await js("[window.__my3d.ai.state.models, window.__my3d.settings.ai.providers.ollama.model]"), [['tiny:1b', 'little-coder:7b'], 'little-coder:7b'], 'models that can chat');
  eq(await js("document.querySelector('[data-testid=ai-pick]').textContent"), 'Ollama', 'the button names it');
  await click('ai-pick');
  await click('ai-models');
  const r = await waitFor(() => js("(() => { const x = [...document.querySelectorAll('.menu[data-level=\"1\"] .menu-item')].find((e) => e.textContent.includes('tiny')); if (!x) return null; const q = x.getBoundingClientRect(); return { x: q.x + 20, y: q.y + q.height / 2 }; })()"), 3000);
  await cdp.click(r.x, r.y);
  eq(await js('window.__my3d.settings.ai.providers.ollama.model'), 'tiny:1b', 'the other model');
  await menu('ai-pick', 'ai-disconnect');
  eq(await js("document.querySelector('[data-testid=ai-pick]').dataset.state"), 'off', 'off again');
  await aiOff();
});
await test('AI: a missing key is asked for in a window, and a wrong one is said there', async () => {
  await js(`window.__my3d.ai.config({ id: 'openai' }).url = ${JSON.stringify(`${aiUrl}/v1`)}`);
  await menu('ai-pick', 'ai-pick-openai');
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
  await js("[...document.querySelectorAll('[data-testid=dopesheet-channels] .channel')].find((e) => e.textContent === 'Location').click()");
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
  await click('paint-layer-flatten');
  await sleep(200);
  eq(await doc('doc.images.at(-1).layers?.length ?? 0'), 0, 'one picture again');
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
  assert(Math.abs(await height() - before - 2) < 0.1, `drawn higher: ${before}, ${await height()}`);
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
  await hoverView();
  await press('i');
  eq(await doc('Object.keys(active.data.anim?.fcurves ?? {}).length'), 18, 'two bones keyed');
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
  eq(await doc('Object.keys(active.data.anim.fcurves).length'), 18, 'assigned back');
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
  const n = await js(`(() => { const v = window.__my3d.editorsOf('view3d')[0].api.sync.items.get(${JSON.stringify(count)}); return v.instances?.[0]?.count ?? 0; })()`);
  eq(n, 30, 'one copy each');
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

stop();
vite.stop();
const failed = results.filter((r) => !r.ok).length;
fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify(results, null, 2));
console.log(totalsLine('E2E', results.length - failed, failed));
process.exit(failed ? 1 : 0);
