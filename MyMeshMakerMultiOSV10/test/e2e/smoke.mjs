#!/usr/bin/env node
// `npm run smoke`: the web build in headless Edge / Chrome against a running
// engine — start screen, opening an image, converting it, the 3D view's grid /
// axes / rulers / lights, dragging a light with the mouse, saving in every
// format and reading it back, opening a 3D file, switching language and theme.
//
// Needs: the dev server (`npm run dev`, port 5197) and the engine
// (`npm run engine`, or ENGINE_URL=http://127.0.0.1:<port>). The sample image
// is one of the project's own examples
// (samples/images/robot.png), or SAMPLE_IMAGE.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, hasBrowser } from './cdp.mjs';
import { register } from 'node:module';

// The app's own defaults: settings.js reads a JSON file, which Node wants marked as such.
register('data:text/javascript,' + encodeURIComponent("export const load = (u, c, n) => n(u, u.endsWith('.json') ? { ...c, importAttributes: { type: 'json' } } : c);"));
const { DEFAULT_LIGHTS, DEFAULT_VIEW } = await import('../../src/lib/settings.js');
import { fileURLToPath } from 'node:url';

const APP = process.env.APP_URL || 'http://localhost:5197/';
const ENGINE = process.env.ENGINE_URL || 'http://127.0.0.1:57670';
const SHOTS = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'mymeshmaker-smoke');
const sample = process.env.SAMPLE_IMAGE
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'samples', 'images', 'robot.png');

const results = [];
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  ok    ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log(`  FAIL  ${name}: ${err.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  if (!hasBrowser()) {
    console.log('[smoke] No Edge / Chrome found (set CHROME_PATH); skipped.');
    return 0;
  }
  try {
    const h = await (await fetch(`${ENGINE}/api/health`)).json();
    assert(h.service === 'mymeshmaker', 'not the MyMeshMaker engine');
  } catch (err) {
    console.log(`[smoke] The engine does not answer at ${ENGINE} (${err.message}). Start it with \`npm run engine\`.`);
    return 1;
  }
  assert(fs.existsSync(sample), `sample image missing: ${sample}`);
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = (n) => path.join(SHOTS, n);

  const b = await launch({ port: 9561 });
  try {
    await b.open(APP, `localStorage.clear(); localStorage.setItem('mymeshmaker-state', JSON.stringify({ engineUrl: ${JSON.stringify(ENGINE)}, lang: 'ko', showStartPage: true, tutorialAsk: false }));`);

    await step('start screen with engine and models', async () => {
      await b.waitFor(`!!document.querySelector('.start .engine-card')`);
      await b.waitFor(`document.querySelectorAll('.start .model-link').length >= 2`, 20000);
      const text = await b.eval(`document.querySelector('.start').textContent`);
      assert(text.includes('Stable Fast 3D') && text.includes('TripoSR'), 'models not listed');
      await b.shot(shot('01-start.png'));
    });

    await step('start screen: no panels, their buttons off, background moving', async () => {
      const s = await b.eval(`(() => ({
        panels: document.querySelectorAll('.info-panel, .log-panel').length,
        disabled: ['입력 패널', '설정 패널', '로그'].map((l) => document.querySelector('.title-bar .panel-toggles .tbtn[aria-label="' + l + '"]')?.disabled),
        frames: Number(document.querySelector('.start canvas.start-bg')?.dataset.frames || 0),
      }))()`);
      await sleep(700);
      const later = await b.eval(`Number(document.querySelector('.start canvas.start-bg')?.dataset.frames || 0)`);
      assert(s.panels === 0, `${s.panels} panels under the start screen`);
      assert(s.disabled.every(Boolean), `panel buttons not disabled: ${s.disabled}`);
      assert(later > s.frames, 'the background does not move');
      await b.eval(`document.querySelector('.bg-chip[data-bg="galaxy"]').click(); true`);
      await b.waitFor(`document.querySelector('.start canvas.start-bg')?.dataset.scene === 'galaxy'`, 3000);
    });

    await step('Home is left of the File menu, Open file left of Save', async () => {
      const r = await b.eval(`(() => { const x = (s) => document.querySelector(s)?.getBoundingClientRect(); const at = (s) => { const q = x(s); return q ? [q.left, q.right, q.top] : null; }; return { home: at('.title-bar [aria-label="홈"]'), file: at('.title-bar [aria-label="파일"]'), open: at('.tool-bar [aria-label="파일 열기"]'), save: at('.tool-bar [aria-label="저장"]') }; })()`);
      const beside = (p, q) => p && q && p[2] === q[2] && q[0] >= p[1] && q[0] - p[1] < 12;
      assert(beside(r.home, r.file) && beside(r.open, r.save), JSON.stringify(r));
    });

    await step('labels stay under the start screen', async () => {
      const covered = await b.eval(`(() => {
        const s = document.querySelector('.start').getBoundingClientRect();
        const el = document.elementFromPoint(s.left + s.width / 2, s.top + s.height - 40);
        return !!el.closest('.start');
      })()`);
      assert(covered, 'something shows through the start screen');
    });

    await step('start cards snap to the grid and push the others aside', async () => {
      const centre = (sel, dx = 0, dy = 0) => b.eval(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.left + r.width / 2 + ${dx}, y: r.top + r.height / 2 + ${dy} }; })()`);
      const from = await centre('[data-card-move="how"]');
      const to = await centre('[data-card="recent"]', 0, -100);
      await b.mouse('mousePressed', from.x, from.y, 'left', 1);
      for (let i = 1; i <= 10; i++) {
        await b.mouse('mouseMoved', from.x + (to.x - from.x) * i / 10, from.y + (to.y - from.y) * i / 10, 'left', 1);
        await sleep(20);
      }
      await sleep(300);
      const mid = await b.eval(`({ ghost: !!document.querySelector('[data-card-ghost]'), tip: !!document.querySelector('.tooltip, [role=tooltip]') && getComputedStyle(document.querySelector('.tooltip, [role=tooltip]')).opacity !== '0' })`);
      await b.mouse('mouseReleased', to.x, to.y, 'left', 0);
      await sleep(400);
      assert(mid.ghost, 'no silhouette while dragging');
      assert(!mid.tip, 'the handle tooltip rides along the drag');
      const boxes = await b.eval(`[...document.querySelectorAll('.start-card')].map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.card, r.left, r.top, r.right, r.bottom]; })`);
      const clash = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((c) => a[1] < c[3] && c[1] < a[3] && a[2] < c[4] && c[2] < a[4]).map((c) => `${a[0]}/${c[0]}`));
      assert(!clash.length, `cards overlap: ${clash}`);
      assert(!(await b.eval(`!!document.querySelector('[data-card-ghost]')`)), 'the silhouette stayed');
      await b.eval(`document.querySelector('[data-start-arrange]').click(); true`);
    });

    await step('open an image by dropping it', async () => {
      await b.drop([sample]);
      await b.waitFor(`!!document.querySelector('.input-figure img') && !document.querySelector('.start')`);
      const n = await b.eval(`document.querySelectorAll('.info-panel, .log-panel').length`);
      assert(n === 3, `expected the two side panels and the log, found ${n}`);
      const full = await b.eval(`(() => { const l = document.querySelector('.info-panel.side-left').getBoundingClientRect();
        const s = document.querySelector('.statusbar').getBoundingClientRect(); return Math.abs(l.bottom - s.top) < 2; })()`);
      assert(full, 'the side panels do not reach the status bar');
    });

    await step('convert with the selected model', async () => {
      await b.click('.convert-group .tbtn.primary');
      await b.waitFor(`!!document.querySelector('.convert-overlay')`, 10000);
      await b.waitFor(`!document.querySelector('.convert-overlay') && !!window.__mymeshmakerViewer?.model`, 300000);
      await sleep(800);
      const st = await b.eval(`document.querySelector('.statusbar').textContent`);
      assert(/정점|vertices/.test(st), 'no geometry in the status bar');
      await b.shot(shot('02-converted.png'));
    });

    await step('conversion settings window: groups, refine, reset to defaults', async () => {
      await b.click('.convert-group .tbtn[aria-label="변환 설정"]');
      await b.waitFor(`!!document.querySelector('.convert-settings-modal')`, 5000);
      const groups = await b.eval(`[...document.querySelectorAll('.convert-settings-grid > .form-section')].map((s) => s.querySelectorAll('.field, .check').length)`);
      assert(groups.length === 3 && groups.every((n) => n > 0), `groups/fields: ${groups}`);
      assert(groups[2] === 4, `${groups[2]} surface options`);
      const before = await b.eval(`window.__mymeshmakerViewer.stats?.faces ?? document.querySelector('.statusbar').textContent`);
      // Smoothing off and no subdividing: a quarter of the faces.
      const setRange = (label, value) => b.eval(`(() => {
        const f = [...document.querySelectorAll('.convert-settings-modal .range-field')].find((x) => x.querySelector('.field-label').textContent.startsWith(${JSON.stringify(label)}));
        const input = f.querySelector('input[type=range]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(String(value))});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return input.value;
      })()`);
      await setRange('면 세분화', 0);
      await setRange('표면 다듬기', 0);
      await b.waitFor(`!document.querySelector('.convert-settings-modal .modal-foot .btn').disabled`, 2000);
      await b.shot(shot('03-convert-settings.png'));
      await b.eval(`[...document.querySelectorAll('.convert-settings-modal .modal-foot .btn')].find((x) => x.textContent.includes('결과에 다시 적용')).click(); true`);
      await b.waitFor(`document.querySelector('.statusbar').textContent.includes('표면을 다시 다듬었습니다')`, 60000);
      const after = await b.eval(`document.querySelector('.statusbar').textContent`);
      assert(String(before) !== after, 'the result did not change');
      // A model of the same size replaced: the axis / ruler labels must be
      // sized again (left at 1 × 1 m they cover the whole view), and the
      // texture must still be there.
      await sleep(400);
      const scene = await b.eval(`(() => { const v = window.__mymeshmakerViewer; const s = []; let maps = 0, vertex = 0;
        v.scene.traverse((o) => { if (o.isSprite && o.visible) s.push(o.scale.y); });
        v.model.traverse((o) => { if (o.isMesh && [].concat(o.material).some((m) => m.map)) maps++; if (o.isMesh && o.geometry.getAttribute('color')) vertex++; });
        return { big: s.filter((h) => h > 0.5).length, maps, vertex }; })()`);
      assert(scene.big === 0, `${scene.big} label sprites left unsized after the refine`);
      assert(scene.maps + scene.vertex > 0, 'the refined result lost its colours');
      await b.eval(`document.querySelector('.convert-settings-modal .modal-foot .btn').click(); true`);
      await b.waitFor(`document.querySelector('.convert-settings-modal .modal-foot .btn').disabled`, 2000);
      // Saving is debounced: wait for the stored options to empty.
      await b.waitFor(`Object.values(JSON.parse(localStorage.getItem('mymeshmaker-state')).convertOptions || {}).every((v) => !Object.keys(v).length)`, 3000);
      await b.eval(`[...document.querySelectorAll('.convert-settings-modal .modal-foot .btn')].pop().click(); true`);
      await b.waitFor(`!document.querySelector('.convert-settings-modal')`, 2000);
    });

    await step('grid is 5×5, axes and rulers are drawn', async () => {
      const v = await b.eval(`(() => { const v = window.__mymeshmakerViewer; return {
        div: v.grid.material.uniforms.uDivisions.value, grid: v.grid.visible,
        axes: v.axes.children.length, rulers: v.rulers.children.length, labels: v.rulers.children.filter((c) => c.isSprite).length }; })()`);
      assert(v.grid && v.div === 5, `grid ${JSON.stringify(v)}`);
      // One sun: only directional lights get the rayed handle.
      const suns = await b.eval(`(() => { const v = window.__mymeshmakerViewer; let rayed = 0, dir = 0;
        for (const [, e] of v.lights) { if (e.spec.type === 'directional') dir++;
          const r = e.handle?.children.find((c) => c.userData.rays); if (r && r.geometry.attributes.position.count === 24) rayed++; }
        return { rayed, dir }; })()`);
      assert(suns.rayed === suns.dir, `sun-shaped handles ${suns.rayed}, directional lights ${suns.dir}`);
      assert(v.axes >= 9 && v.rulers > 5 && v.labels > 3, `helpers ${JSON.stringify(v)}`);
    });

    await step('drag a light with the mouse', async () => {
      const p = await b.eval(`(() => {
        const v = window.__mymeshmakerViewer; const h = v.lights.get('key').handle;
        const q = h.position.clone().project(v.camera); const r = v.renderer.domElement.getBoundingClientRect();
        return { x: r.left + (q.x + 1) / 2 * r.width, y: r.top + (1 - q.y) / 2 * r.height, before: h.position.toArray() };
      })()`);
      await b.mouse('mouseMoved', p.x, p.y, 'none', 0);
      await b.mouse('mousePressed', p.x, p.y);
      for (let i = 1; i <= 8; i++) { await b.mouse('mouseMoved', p.x - i * 12, p.y + i * 5); await sleep(30); }
      await b.mouse('mouseReleased', p.x - 96, p.y + 40);
      await sleep(600);
      const after = await b.eval(`(() => { const st = JSON.parse(localStorage.getItem('mymeshmaker-state'));
        return { saved: st.lights.find((l) => l.id === 'key').position, tab: st.rightTab }; })()`);
      const moved = after.saved.some((n, i) => Math.abs(n - [0.9, 1.4, 0.8][i]) > 0.01);
      assert(moved, `light did not move: ${JSON.stringify(after)}`);
      assert(after.tab === 'lights', 'the lights tab did not open');
      await b.shot(shot('03-light.png'));
    });

    await step('save in every format and read it back', async () => {
      const rt = await b.eval(`(async () => {
        const f = await import('/src/lib/formats.js');
        const v = window.__mymeshmakerViewer; const tris = f.modelStats(v.model).triangles; const out = { tris };
        out.verts = 0;
        v.model.traverse((o) => { if (o.isMesh) out.verts += o.geometry.getAttribute('position').count; });
        for (const fmt of f.EXPORT_FORMATS) {
          const bytes = await f.exportModel(v.exportRoot(), fmt.id);
          if (fmt.id === 'usdz') { out[fmt.id] = bytes.length; continue; }
          const s = f.modelStats((await f.loadModel('x.' + fmt.ext, bytes)).object);
          out[fmt.id] = fmt.points ? s.points : s.triangles;
        }
        return out;
      })()`);
      for (const k of ['glb', 'gltf', 'obj', 'stl', 'stl-ascii', 'ply', 'ply-ascii', '3mf', 'amf', 'dae', 'wrl', 'vtk', 'off', 'x3d', 'dxf', 'fbx', 'obj-zip']) {
        assert(rt[k] === rt.tris, `${k}: ${rt[k]} triangles, expected ${rt.tris}`);
      }
      for (const k of ['pcd', 'xyz']) assert(rt[k] === rt.verts, `${k}: ${rt[k]} points, expected ${rt.verts}`);
      assert(rt.usdz > 1000, 'usdz is empty');
    });

    await step('open a 3D file (OBJ with its MTL)', async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mymeshmaker-obj-'));
      fs.writeFileSync(path.join(tmp, 'cube.mtl'), 'newmtl red\nKd 0.9 0.1 0.1\n');
      fs.writeFileSync(path.join(tmp, 'cube.obj'), ['mtllib cube.mtl', 'usemtl red',
        'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'v 0 0 1', 'v 1 0 1', 'v 1 1 1', 'v 0 1 1',
        'f 1 2 3 4', 'f 5 8 7 6', 'f 1 5 6 2', 'f 2 6 7 3', 'f 3 7 8 4', 'f 5 1 4 8'].join('\n'));
      await b.drop([path.join(tmp, 'cube.obj'), path.join(tmp, 'cube.mtl')]);
      const colour = `(() => { let col = null; window.__mymeshmakerViewer.model?.traverse((o) => { if (o.isMesh) col = [].concat(o.material)[0].color?.getHexString(); }); return col; })()`;
      await b.waitFor(`document.querySelector('.statusbar').textContent.includes('cube.obj') && ${colour} !== 'ffffff'`, 10000).catch(() => {});
      const c = await b.eval(colour);
      assert(c && c.startsWith('e6'), `MTL colour not applied (${c})`);
    });

    await step('print dialog draws a preview', async () => {
      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true })); true`);
      await b.waitFor(`!!document.querySelector('.print-modal img.print-preview-canvas')`, 15000);
      const n = await b.eval(`document.querySelectorAll('.print-modal .print-scope').length`);
      assert(n === 4, `${n} print layouts`);
      await b.shot(shot('06-print.png'));
      await b.eval(`[...document.querySelectorAll('.print-modal .modal-foot .btn')].find((x) => /취소|Cancel/.test(x.textContent)).click(); true`);
    });

    await step('save for 3D printing: watertight check, mm size, 3MF and STL', async () => {
      // The OBJ cube from the step before: closed, 1 × 1 × 1.
      await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true })); true`);
      await b.waitFor(`!!document.querySelector('.print3d-modal [data-watertight]')`, 15000);
      const r = await b.eval(`({
        watertight: document.querySelector('.print3d-modal [data-watertight]').dataset.watertight,
        dims: document.querySelector('.print3d-modal [data-print3d-dims]').textContent,
        save: !!document.querySelector('.print3d-modal [data-print3d-save]:not(:disabled)'),
      })`);
      assert(r.watertight === 'yes', `cube not watertight: ${JSON.stringify(r)}`);
      assert(/100 × 100 × 100 mm/.test(r.dims), `size ${r.dims}`);
      assert(r.save, 'save button disabled');
      await b.shot(shot('06b-print3d.png'));
      const files = await b.eval(`(async () => {
        const p = await import('/src/lib/print3d.js');
        const { collectMeshes } = await import('/src/lib/exporters.js');
        const f = await import('/src/lib/formats.js');
        const prepared = p.preparePrint(collectMeshes(window.__mymeshmakerViewer.exportRoot()), { size: 40, format: '3mf' });
        const back = (await f.loadModel('x.3mf', p.writePrint(prepared, 'cube'))).object;
        const stl = p.writePrint(p.preparePrint(collectMeshes(window.__mymeshmakerViewer.exportRoot()), { size: 40, format: 'stl' }));
        return { tris3mf: f.modelStats(back).triangles, size: f.modelStats(back).size, stl: stl.length };
      })()`);
      assert(files.tris3mf === 12, `3MF read back with ${files.tris3mf} triangles`);
      assert(files.stl === 84 + 12 * 50, `STL is ${files.stl} bytes`);
      await b.eval(`[...document.querySelectorAll('.print3d-modal .modal-foot .btn')].find((x) => /취소|Cancel/.test(x.textContent)).click(); true`);
    });

    await step('right-click menus have an icon on every item', async () => {
      const r = await b.eval(`(() => { const c = document.querySelector('.viewer3d-canvas').getBoundingClientRect(); return { x: c.left + 40, y: c.top + 40 }; })()`);
      await b.mouse('mousePressed', r.x, r.y, 'right', 2);
      await b.mouse('mouseReleased', r.x, r.y, 'right', 0);
      await b.waitFor(`!!document.querySelector('.ctxmenu')`, 3000);
      const items = await b.eval(`[...document.querySelectorAll('.ctxmenu .ctxmenu-item')].map((x) => !!x.querySelector('.ci-icon svg'))`);
      assert(items.length >= 10 && items.every(Boolean), `menu items/icons: ${items}`);
      await b.shot(shot('07-context.png'));
      await b.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`);
    });

    await step('the 3D view comes back after the graphics context is lost', async () => {
      const ink = `(() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.drawImage(document.querySelector('.viewer3d-canvas'), 0, 0, 64, 64); return new Set(new Uint32Array(g.getImageData(0, 0, 64, 64).data.buffer)).size; })()`;
      const before = await b.eval(ink);
      assert(before > 20, `only ${before} colours in the view`);
      // Restored by the browser …
      await b.eval(`(() => { const x = window.__mymeshmakerViewer.renderer.getContext().getExtension('WEBGL_lose_context'); x.loseContext(); setTimeout(() => x.restoreContext(), 600); return true; })()`);
      await b.waitFor(`!!document.querySelector('.view-lost')`, 3000);
      assert(await b.eval(`window.__mymeshmakerViewer.lost`), 'the context is not lost');
      await b.waitFor(`!document.querySelector('.view-lost')`, 4000);
      await sleep(400);
      const back = await b.eval(ink);
      assert(back > 20, `${back} colours after the context was restored`);
      // … and never restored: a new canvas takes its place.
      await b.eval(`(() => { window.__oldCanvas = document.querySelector('.viewer3d-canvas'); window.__mymeshmakerViewer.renderer.getContext().getExtension('WEBGL_lose_context').loseContext(); return true; })()`);
      await b.waitFor(`!!document.querySelector('.view-lost')`, 3000);
      await b.waitFor(`!document.querySelector('.view-lost') && document.querySelector('.viewer3d-canvas') !== window.__oldCanvas`, 8000);
      await sleep(400);
      const anew = await b.eval(ink);
      assert(anew > 20 && Math.abs(anew - before) < before, `${anew} colours on the new canvas, ${before} before`);
      await b.shot(shot('09-revived.png'));
    });

    await step('the light shapes the model: a lit side, a shaded side, a shadow', async () => {
      const r = await b.eval(`(async () => {
        const v = window.__mymeshmakerViewer; const old = { ...v.view }; const lights = v.lightSpecs;
        const shot = async (more, specs) => {
          v.apply({ ...old, material: 'clay', background: 'color', bgColor: '#ffffff', grid: false, axes: false, rulers: false, showLightHelpers: false, wireframe: false, ...more }, specs);
          const img = new Image(); img.src = v.capture({ width: 200, height: 200, helpers: true }); await img.decode();
          const c = document.createElement('canvas'); c.width = c.height = 200; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, 200, 200).data; const out = []; for (let i = 0; i < d.length; i += 4) out.push(d[i]); return out;
        };
        const def = ${JSON.stringify(DEFAULT_LIGHTS)};
        const on = await shot({ envIntensity: ${DEFAULT_VIEW.envIntensity}, shadows: true }, def);
        const off = await shot({ envIntensity: ${DEFAULT_VIEW.envIntensity}, shadows: false }, def);
        v.apply(old, lights);
        const model = on.filter((n) => n < 250).sort((p, q) => p - q); const at = (f) => model[Math.floor(model.length * f)];
        return { dark: at(0.1), bright: at(0.9), burnt: on.filter((n) => n >= 250 && n < 255).length, shadow: on.filter((n, i) => off[i] - n > 12).length };
      })()`);
      assert(r.bright - r.dark > 50 && r.shadow > 200, JSON.stringify(r));
    });

    await step('right panel: one left edge, one right edge, equal columns', async () => {
      const bad = [];
      const tabs = await b.eval(`document.querySelectorAll('.side-right .panel-tab').length`);
      const lang = await b.eval(`import('/src/i18n.js').then((m) => (window.__i18n = m).default.language)`);
      const wide = await b.eval(`document.querySelector('.side-right').style.cssText`);
      for (const [lng, width] of [['ko', 330], ['en', 330], ['ko', 220], ['en', 220]]) {
      await b.eval(`document.querySelector('.side-right').style.cssText = 'width:${width}px;flex:0 0 ${width}px'; true`);
      for (let i = 0; i < tabs; i++) {
        await b.eval(`document.querySelectorAll('.side-right .panel-tab')[${i}].click(); true`);
        await sleep(80);
        // After the click: the app puts its own language back when settings change.
        await b.eval(`window.__i18n.setLanguage('${lng}'); true`);
        await sleep(80);
        bad.push(...await b.eval(`(() => {
          const out = []; const near = (p, q) => Math.abs(p - q) <= 1; const tab = document.querySelector('.side-right .panel-tab.active').textContent;
          const body = document.querySelector('.side-right .info-body'); const q = body.getBoundingClientRect(); const cs = getComputedStyle(body);
          const L = q.left + parseFloat(cs.paddingLeft); const R = q.left + body.clientWidth - parseFloat(cs.paddingRight);
          const name = (e) => tab + ': ' + (e.textContent || e.className).trim().slice(0, 30);
          for (const e of document.querySelectorAll('.side-right .form-section > *')) {
            const r = e.getBoundingClientRect(); if (!r.width || e.matches('.light-list')) continue;
            if (!near(r.left, L) || !near(r.right, R)) out.push(name(e) + ' edges ' + [r.left - L, r.right - R].map(Math.round));
          }
          for (const g of document.querySelectorAll('.side-right :is(.panel-tabs, .btn-grid, .seg-row, .tool-grid)')) {
            const all = [...g.children].filter((e) => !e.matches('.span')).map((e) => [e, e.getBoundingClientRect()]);
            for (const [e, r] of all) if (!near(r.width, all[0][1].width) || !near(r.height, all[0][1].height)) out.push(name(e) + ' size');
          }
          for (const e of document.querySelectorAll('.side-right button, .side-right button > span')) if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth) out.push(name(e) + ' is cut off');
          for (const e of document.querySelectorAll('.side-right .numbox-field')) if (e.clientWidth && e.clientWidth < 28) out.push(tab + ': number box only ' + e.clientWidth + ' wide');
          const firsts = [...document.querySelectorAll('.side-right .check input, .side-right .light-list li > input')].map((e) => e.getBoundingClientRect().left);
          if (firsts.some((x) => !near(x, L))) out.push(tab + ': check boxes at ' + firsts.map((x) => Math.round(x - L)));
          return out.map((s) => '${lng} ${width} ' + s);
        })()`));
      }
      }
      await b.eval(`window.__i18n.setLanguage('${lang}'); document.querySelector('.side-right').style.cssText = ${JSON.stringify(wide)}; true`);
      assert(!bad.length, bad.join(' | '));
    });

    await step('settings list every component, in straight columns', async () => {
      await b.eval(`document.querySelectorAll('.toolbar-right .tbtn')[document.querySelectorAll('.toolbar-right .tbtn').length - 2].click(); true`);
      await b.waitFor(`!!document.querySelector('.settings-modal')`);
      const tall = await b.eval(`document.querySelector('.settings-modal').offsetHeight`);
      const wide = await b.eval(`document.querySelector('.settings-modal').offsetWidth`);
      assert(tall <= 580 && wide >= 1100, `the window is ${wide} x ${tall}`);
      await b.eval(`document.querySelectorAll('.settings-modal .tab')[2].click(); true`);
      await b.waitFor(`document.querySelectorAll('.comp').length === 10`, 10000);
      const lang = await b.eval(`import('/src/i18n.js').then((m) => (window.__i18n = m).default.language)`);
      const bad = [];
      for (const lng of ['ko', 'en']) {
        await b.eval(`window.__i18n.setLanguage('${lng}'); true`);
        await sleep(300);
        bad.push(...await b.eval(`(() => {
          const out = []; const rows = [...document.querySelectorAll('.comp-row')].map((r) => { const o = r.getBoundingClientRect().left; return [...r.children].map((c) => { const q = c.getBoundingClientRect(); return { left: q.left - o, width: q.width }; }); });
          // The cards stand in two columns that start on one line.
          const [one, two] = [...document.querySelectorAll('.comp-pane .settings-side')].map((c) => ({ q: c.getBoundingClientRect(), first: c.querySelector('.comp').getBoundingClientRect().top }));
          if (Math.abs(one.first - two.first) > 1 || Math.abs(one.q.width - two.q.width) > 1 || two.q.left < one.q.right) out.push('the two columns of cards do not match');
          rows.forEach((r, i) => r.forEach((c, k) => { if (Math.abs(c.left - rows[0][k].left) > 1 || (k > 1 && Math.abs(c.width - rows[0][k].width) > 1)) out.push(\`row \${i} column \${k}\`); }));
          for (const e of document.querySelectorAll('.settings-modal .tab, .comp-row button, .comp-status, .comp-size, .comp-name > *')) if (e.scrollWidth > e.clientWidth + 1) out.push('cut off: ' + e.textContent);
          for (const e of document.querySelectorAll('.settings-modal .btn, .theme-name, .bg-chip span')) if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push('cut off: ' + e.textContent);
          // The background's controls: both columns end where the chips do.
          const box = (s) => document.querySelector('.settings-modal .bg-picker ' + s).getBoundingClientRect();
          const [chips, opacity, speed, shuffle, interval] = ['.bg-chips', '.bg-slider .range-stepper', '.bg-slider + .bg-slider .range-stepper', '.bg-shuffle', '.bg-interval .stepper'].map(box);
          for (const [what, a, z] of [['speed end', speed.right, chips.right], ['interval end', interval.right, chips.right], ['shuffle start', shuffle.left, opacity.left], ['shuffle end', shuffle.right, opacity.right], ['interval start', interval.left, speed.left]]) if (Math.abs(a - z) > 1) out.push(what + ' is off by ' + Math.round(a - z));
          const tops = new Set([...document.querySelectorAll('.settings-modal .bg-chip')].map((c) => Math.round(c.getBoundingClientRect().top))); if (tops.size !== 3) out.push('the backgrounds stand in ' + tops.size + ' rows');
          const pane = document.querySelector('.comp-pane'); if (pane.scrollHeight > pane.clientHeight + 1) out.push('the components scroll');
          return out;
        })()`));
      }
      await b.eval(`window.__i18n.setLanguage('${lang}'); true`);
      // Deleting asks first; saying no changes nothing.
      await b.eval(`document.querySelector('[data-component="triposr"] [data-do="remove"]').click(); true`);
      await b.waitFor(`!!document.querySelector('[data-component="triposr"] .comp-confirm')`, 3000);
      await b.shot(shot('components.png'));
      await b.eval(`document.querySelector('.comp-confirm [data-do="no"]').click(); true`);
      await sleep(200);
      const after = await b.eval(`({ asks: !!document.querySelector('.comp-confirm'), here: document.querySelector('[data-component="triposr"]').matches('.here'), tall: document.querySelector('.settings-modal').offsetHeight })`);
      await b.eval(`document.querySelector('.settings-modal .modal-x').click(); true`);
      assert(!bad.length && !after.asks && after.here && after.tall === tall, JSON.stringify({ bad, after, tall }));
    });

    await step('every icon on a button is coloured', async () => {
      const grey = await b.eval(`[...document.querySelectorAll('button svg.ico')].filter((s) => s.getBoundingClientRect().width).filter((s) => { const [r, g, l] = getComputedStyle(s).color.match(/[\\d.]+/g).map(Number); return Math.max(r, g, l) - Math.min(r, g, l) < (Math.max(r, g, l) <= 1 ? 0.15 : 38); }).map((s) => s.closest('button').title)`);
      assert(!grey.length, `without colour: ${grey.join(', ')}`);
    });

    await step('pointing at a library row keeps its border', async () => {
      await b.waitFor(`!!document.querySelector('.history-list li.active')`, 3000);
      const r = await b.eval(`(() => { const li = document.querySelector('.history-list li.active'); li.scrollIntoView({ block: 'center' }); const q = li.querySelector('.history-item').getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
      await b.mouse('mouseMoved', r.x, r.y, 'none', 0);
      await sleep(200);
      const css = await b.eval(`(() => { const li = document.querySelector('.history-list li.active'); const a = getComputedStyle(li); return { hover: li.matches(':hover'), width: a.borderTopWidth, same: a.borderTopColor === a.backgroundColor, inner: getComputedStyle(li.querySelector('.history-item')).backgroundColor }; })()`);
      assert(css.hover && css.width === '1px' && !css.same && css.inner === 'rgba(0, 0, 0, 0)', JSON.stringify(css));
      await b.shot(shot('10-library-hover.png'));
    });

    await step('the tutorial runs through every step', async () => {
      await b.eval(`document.querySelector('[data-help-tutorial]') || document.querySelector('.menu-help .tbtn').click(); true`);
      await new Promise((r) => setTimeout(r, 300));
      await b.eval(`document.querySelector('[data-help-tutorial]').click(); true`);
      await b.waitFor(`!!window.__mymeshmakerTutorial?.active`, 3000);
      await b.eval(`window.__mymeshmakerTutorial.go(0); true`);
      const missing = [];
      const total = await b.eval(`window.__mymeshmakerTutorial.total`);
      for (let i = 0; i < total; i++) {
        await b.waitFor(`window.__mymeshmakerTutorial.index === ${i} && !window.__mymeshmakerTutorial.busy`, 15000);
        const st = await b.eval(`({ id: window.__mymeshmakerTutorial.id, missing: window.__mymeshmakerTutorial.missing })`);
        if (st.missing) missing.push(st.id);
        if (st.id === 'light-drag') await b.shot(shot('08-tutorial.png'));
        if (i < total - 1) await b.eval(`window.__mymeshmakerTutorial.next(); true`);
      }
      await b.eval(`window.__mymeshmakerTutorial.stop(true); true`);
      assert(!missing.length, `steps without their target: ${missing.join(', ')}`);
    });

    await step('English and a light theme', async () => {
      await b.eval(`document.querySelector('.toolbar-right .tbtn[aria-label="English"]').click(); true`);
      await b.waitFor(`document.querySelector('.convert-group').textContent.includes('Convert')`);
      await b.eval(`(() => { const st = JSON.parse(localStorage.getItem('mymeshmaker-state')); return true; })()`);
      await b.eval(`document.querySelector('.toolbar-right .menu-wrap.split .tbtn').click(); true`);
      await sleep(400);
      await b.shot(shot('04-en-theme.png'));
    });

    await step('settings dialog shows the engine tab', async () => {
      await b.eval(`document.querySelector('.toolbar-right .tbtn[aria-label="Settings"]').click(); true`);
      await b.waitFor(`!!document.querySelector('.settings-modal')`);
      await b.eval(`[...document.querySelectorAll('.settings-modal .tab')][1].click(); true`);
      const txt = await b.eval(`document.querySelector('.settings-modal').textContent`);
      assert(txt.includes('Stability AI API (paid)') && txt.includes('This computer'), 'engine tab incomplete');
      await b.shot(shot('05-settings.png'));
    });

    const errors = b.logs.filter((l) => /\[(error|exception)\]/i.test(l) && !/Context Lost/i.test(l));
    await step('no console errors', async () => { assert(!errors.length, errors.join('\n')); });
  } finally {
    b.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[smoke] ${results.length - failed.length}/${results.length} passed — screenshots in ${SHOTS}`);
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code), (err) => { console.error(err); process.exit(1); });
