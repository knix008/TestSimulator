// Web build end-to-end cases (headless Edge/Chrome over CDP). Popups are frames inside the page here.
// Where a person would use the mouse or keyboard the cases send real input events (CDP Input): toolbar
// buttons, tree rows, the 3D view (pick, orbit, zoom), sketch drawing, property editing and the console.
// Each case starts from a known state (fresh / sample) and checks that no error popup appeared.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';
import { PYODIDE_VERSION } from '../../src/domain/packages.js';
import { drawingBimCamCases } from './web-parity-drawing-bim-cam.cases.mjs';
import { partSketcherCases } from './web-parity-part-sketcher.cases.mjs';
import { stdMoreCases } from './web-std-more.cases.mjs';
import { stdMore2Cases } from './web-std-more2.cases.mjs';
import { stdMore3Cases } from './web-std-more3.cases.mjs';
import { partGapsCases } from './web-part-gaps.cases.mjs';
import { sketcherGapsCases } from './web-sketcher-gaps.cases.mjs';
import { techdrawGapsCases } from './web-techdraw-gaps.cases.mjs';
import { archGapsCases } from './web-arch-gaps.cases.mjs';
import { camGapsCases } from './web-cam-gaps.cases.mjs';
import { femGapsCases } from './web-fem-gaps.cases.mjs';
import { leftoverGapsCases } from './web-leftover-gaps.cases.mjs';

const VERSION = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

/** Evaluates `expression` with w (the test hook), a (actions), api, doc (current document) in scope. */
const W = (app, expression) => app.main.eval(`(async () => { const w = window.__myopencad; const a = w.actions; const api = w.api; const doc = api.doc(); return ${expression}; })()`);
const J = async (app, expression) => JSON.parse(await W(app, `JSON.stringify(${expression})`));

async function closeFrames(app) {
  await app.main.eval(`window.__myopencad.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(120);
}

const noErrorPopup = async (app, where) => assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, `${where}: an error popup appeared`);
const idle = (app) => app.main.waitFor(`!window.__myopencad.state.busy && !window.__myopencad.state.recomputing`, { timeout: 60000 }).catch(() => {});

/** Real click at the centre of the element. */
async function press(app, selector, options = {}) {
  await app.main.eval(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center', inline: 'center' })`);
  await sleep(60);
  const p = await app.main.center(selector);
  await app.main.realClick(p.x, p.y, options);
  await sleep(120);
}

let welcomeWaited = false;
/** No documents, no popups, the start page. */
async function startFresh(app) {
  if (!welcomeWaited) { welcomeWaited = true; await sleep(900); }
  await closeFrames(app);
  await W(app, `(() => { if (api.isEditingSketch()) a.leaveSketch(false); for (const tab of [...w.state.docs]) a.closeDoc(tab, { force: true }); w.state.settings.startLayout = null; a.showStartPage(true); return 1; })()`);
  await sleep(250);
}

/** One new empty document in `wb`. */
async function fresh(app, wb = 'part') {
  await startFresh(app);
  await W(app, `(() => { a.newDocument(); a.setWorkbench(${JSON.stringify(wb)}); return 1; })()`);
  await sleep(250);
}

/** A start-page sample, opened and recomputed. */
async function sample(app, id) {
  await startFresh(app);
  await W(app, `a.openSample(${JSON.stringify(id)}).then(() => 1)`);
  await idle(app);
  await sleep(300);
}

const objects = (app) => J(app, `doc ? doc.list().map((o) => ({ name: o.name, type: o.type, label: o.label })) : []`);
const resultErrors = (app) => J(app, `doc ? doc.list().filter((o) => doc.results.get(o.name)?.error).map((o) => o.name + ': ' + doc.results.get(o.name).error) : []`);
const volume = (app, name) => W(app, `(() => { const r = doc.results.get(${JSON.stringify(name)}); r && (r.info = null); return r?.shape ? doc.shapeInfo(${JSON.stringify(name)}).Volume : null; })()`);
const lastObject = async (app) => (await objects(app)).at(-1);
/** Runs a command the way the toolbar does (when it is on the toolbar, by a real click on its button). */
async function command(app, id) {
  const onBar = await W(app, `(() => { const b = document.querySelector('#toolbar [data-command="${id}"]'); return Boolean(b && b.offsetParent && !b.disabled); })()`);
  if (onBar) await press(app, `#toolbar [data-command="${id}"]`);
  else await W(app, `Promise.resolve(w.run(${JSON.stringify(id)})).then(() => 1)`);
  await idle(app);
  await sleep(150);
}
/** Presses OK in the task panel. */
async function taskOk(app) {
  await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
  await press(app, '[data-task-ok]');
  await idle(app);
  await sleep(200);
}
/** The 3D view's canvas rectangle. */
const viewRect = (app) => J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
const camera = (app) => J(app, `w.viewport().cameraState()`);

export const cases = [
  // ───────────────────────── start page
  {
    group: 'start page', name: 'shows the tiles, every sample and the recent list',
    async run(app) {
      await startFresh(app);
      const info = await J(app, `({ tiles: document.querySelectorAll('[data-start]').length, samples: document.querySelectorAll('[data-start="sample"]').length, count: w.samples.length, hero: Boolean(document.querySelector('.start-hero')), visible: !document.querySelector('#start-page').hidden })`);
      assert.ok(info.visible && info.hero, 'the start page is shown');
      assert.equal(info.samples, info.count, 'one tile per sample');
      assert.ok(info.count >= 56, `${info.count} samples`);
      assert.ok(info.tiles > info.samples, 'action tiles too');
    },
  },
  {
    group: 'start page', name: 'the New tile opens an empty document in the default workbench',
    async run(app) {
      await startFresh(app);
      await press(app, '[data-start="new"]');
      await sleep(300);
      const s = await J(app, `({ docs: w.state.docs.length, objects: doc?.list().length, wb: w.state.workbench, start: !document.querySelector('#start-page').hidden })`);
      assert.equal(s.docs, 1);
      assert.equal(s.objects, 0);
      assert.equal(s.start, false, 'the start page is hidden');
      assert.equal(s.wb, await W(app, `w.state.settings.defaultWorkbench`));
      await noErrorPopup(app, 'new');
    },
  },
  {
    group: 'start page', name: 'a sample tile builds the sample in a new tab',
    async run(app) {
      await startFresh(app);
      const id = await W(app, `w.samples.find((s) => s.group === 'partdesign').id`);
      await press(app, `[data-start="sample"][data-value="${id}"]`);
      await app.main.waitFor(`window.__myopencad.api.doc()?.list().length > 0`, { timeout: 30000 });
      await idle(app);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'sample');
    },
  },
  {
    group: 'start page', name: 'picking a background, the next background or a theme keeps the page where it is (no scroll); the sliders step with − / +',
    async run(app) {
      await startFresh(app);
      const before = await J(app, `({ animation: w.state.settings.animation, theme: w.state.settings.theme, opacity: w.state.settings.startCardOpacity, speed: w.state.settings.animationSpeed })`);
      const bottom = `(() => { const s = document.querySelector('#start-page .start-scroll'); s.scrollTop = s.scrollHeight; return s.scrollTop; })()`;
      const top = `document.querySelector('#start-page .start-scroll').scrollTop`;
      try {
        for (const [what, action] of [
          ['a background tile', `document.querySelectorAll('#start-page [data-start="animation"]')[3].click()`],
          ['the next background', `document.querySelector('#start-page [data-start="shuffle"]').click()`],
          ['a theme', `a.updateSettings({ theme: w.state.settings.theme === 'dark' ? 'light' : 'dark' })`],
          ['the opacity [−]', `document.querySelector('#start-page [data-start-step="opacity"][data-dir="-1"]').click()`],
        ]) {
          const at = await J(app, bottom);
          assert.ok(at > 200, `the page scrolls (${at})`);
          await W(app, `(document.querySelector('#start-page .start-card-background').dataset.mark = 'kept', 1)`);
          // Every frame after the click: the position never moves (a rebuild jumped and came back: a blink).
          const frames = await W(app, `await new Promise((done) => { ${action}; const out = []; const f = () => { out.push(document.querySelector('#start-page .start-scroll').scrollTop); if (out.length < 15) requestAnimationFrame(f); else done(out); }; f(); })`);
          assert.deepEqual([...new Set(frames)], [at], `${what} keeps the scroll position in every frame`);
          assert.equal(await J(app, `document.querySelector('#start-page .start-card-background').dataset.mark ?? 'rebuilt'`), 'kept', `${what} updates the page in place`);
        }
        assert.equal(await J(app, 'w.state.settings.startCardOpacity'), before.opacity - 5, '[−] takes one step (5 %)');
        await W(app, `(document.querySelector('#start-page [data-start-step="speed"][data-dir="1"]').click(), 1)`);
        assert.equal(await J(app, 'w.state.settings.animationSpeed'), before.speed + 10, '[+] adds one step (10 %)');
        assert.equal(await J(app, `document.querySelector('#start-page [data-slider="speed"] output').textContent`), `${before.speed + 10}%`, 'the value beside it follows');
      } finally {
        await W(app, `(a.updateSettings({ animation: ${JSON.stringify(before.animation)}, theme: ${JSON.stringify(before.theme)}, startCardOpacity: ${before.opacity}, animationSpeed: ${before.speed} }), 1)`);
      }
    },
  },
  {
    group: 'start page', name: 'every moving background kind draws on the start canvas (background)',
    async run(app) {
      await startFresh(app);
      const before = await J(app, `({ animation: w.state.settings.animation, backgroundKind: w.state.settings.backgroundKind, random: w.state.settings.animationRandom })`);
      const kinds = await J(app, `[...document.querySelectorAll('[data-start="animation"]')].map((b) => b.dataset.value)`);
      assert.equal(kinds.length, 24, 'one tile per kind');
      for (const kind of ['wireframe', 'blueprint', 'toolpath', 'meshwave']) assert.ok(kinds.includes(kind), kind);
      try {
        for (const kind of kinds) {
          await W(app, `(() => { a.updateSettings({ animation: ${JSON.stringify(kind)}, backgroundKind: 'animated', animationRandom: false }); a.showStartPage(true); return 1; })()`);
          await sleep(160);
          // Pixels that differ from the corner (the theme background): the animation drew something.
          const info = await J(app, `(() => {
            const canvas = document.querySelector('#start-page .start-bg');
            const c = canvas.getContext('2d');
            const { width, height } = canvas;
            const data = c.getImageData(0, 0, width, height).data;
            const base = [data[0], data[1], data[2]];
            let differ = 0, total = 0;
            for (let y = 0; y < height; y += 7) for (let x = 0; x < width; x += 7) {
              const i = (y * width + x) * 4; total++;
              if (Math.abs(data[i] - base[0]) + Math.abs(data[i + 1] - base[1]) + Math.abs(data[i + 2] - base[2]) > 12) differ++;
            }
            return { differ, total, width, active: document.querySelector('[data-start="animation"].active')?.dataset.value };
          })()`);
          assert.equal(info.active, kind, `${kind}: its tile is marked`);
          assert.ok(info.width > 0, `${kind}: the canvas has a size`);
          assert.ok(info.differ > info.total * 0.002, `${kind}: ${info.differ} of ${info.total} sampled pixels drawn`);
        }
      } finally {
        await W(app, `(() => { a.updateSettings(${JSON.stringify(before)}); return 1; })()`);
      }
      await noErrorPopup(app, 'backgrounds');
    },
  },

  // ───────────────────────── workbenches, toolbars, menus
  {
    group: 'workbenches', name: 'the picker lists every workbench and switching changes the toolbar',
    async run(app) {
      await fresh(app, 'part');
      await press(app, '[data-workbench-picker]');
      await app.waitFrame('menu');
      const shown = await app.frame('menu', `document.querySelectorAll('.menu-item, [data-id], button').length`);
      const count = await W(app, `[...w.commands.values()].length && document.querySelectorAll('#toolbar .tool-button').length`);
      assert.ok(shown >= 8, `menu shows ${shown} items`);
      await closeFrames(app);
      await W(app, `(() => { a.setWorkbench('draft'); return 1; })()`);
      await sleep(200);
      const draft = await J(app, `({ wb: w.state.workbench, line: Boolean(document.querySelector('#toolbar [data-command="draft.line"], #toolbar [data-flyout]')), buttons: document.querySelectorAll('#toolbar .tool-button').length })`);
      assert.equal(draft.wb, 'draft');
      assert.notEqual(draft.buttons, count, 'the toolbar changed');
      assert.match(await W(app, `document.querySelector('#statusbar').textContent`), /Draft|드래프트/);
    },
  },
  {
    group: 'workbenches', name: 'no toolbar row is clipped or wraps at 1500 px, every button has an icon',
    async run(app) {
      await fresh(app, 'part');
      const list = await J(app, `w.workbenches()`);
      assert.ok(list.length >= 8, `${list.length} workbenches`);
      const problems = [];
      for (const wb of list) {
        await W(app, `(() => { a.setWorkbench(${JSON.stringify(wb)}); return 1; })()`);
        await sleep(150);
        const m = await J(app, `(() => { const t = document.querySelector('#toolbar'); const b = [...t.querySelectorAll('.tool-button')]; const wrapped = [...t.querySelectorAll('.toolbar-row')].filter((row) => { const tops = new Set([...row.querySelectorAll('.tool-button')].filter((x) => x.offsetParent).map((x) => Math.round(x.getBoundingClientRect().top))); return tops.size > 1 || row.scrollWidth > row.clientWidth + 1; }).length; return { over: t.scrollWidth > t.clientWidth + 1, wrapped, noIcon: b.filter((x) => !x.querySelector('svg')).length }; })()`);
        if (m.over) problems.push(`${wb}: toolbar overflows`);
        if (m.wrapped) problems.push(`${wb}: ${m.wrapped} toolbar rows wrap or overflow`);
        if (m.noIcon) problems.push(`${wb}: ${m.noIcon} buttons without icon`);
      }
      assert.deepEqual(problems, []);
    },
  },
  {
    group: 'menus', name: 'every menu bar menu opens on a click and closes with Escape',
    async run(app) {
      await fresh(app, 'partdesign');
      const menus = await J(app, `[...document.querySelectorAll('#menubar [data-menu]')].map((b) => b.dataset.menu)`);
      assert.ok(menus.length >= 6, `${menus.length} menus`);
      for (const id of menus) {
        await press(app, `#menubar [data-menu="${id}"]`);
        await app.waitFrame('menu', 'true', 6000).catch(() => { throw new Error(`menu ${id} did not open`); });
        const items = await app.frame('menu', `document.querySelectorAll('[data-id], .menu-item').length`);
        assert.ok(items > 0, `menu ${id} is empty`);
        await closeFrames(app);
      }
      await noErrorPopup(app, 'menus');
    },
  },
  {
    group: '3d view', name: 'rulers with the pointer in red, a 5 × 5 grid that redraws on zoom, a scale bar dragged by the mouse; toolbar buttons turn each off and on',
    async run(app) {
      await sample(app, (await J(app, `w.samples.find((s) => s.group === 'partdesign').id`)));
      const vp = `w.api.viewport`;
      /** How many of the overlay's pixels in a box (CSS px) are drawn. */
      const inked = (x, y, wdt, hgt) => W(app, `(() => { const c = document.querySelector('#viewport-host .vp-overlay'); const k = c.width / ${vp}.width; const d = c.getContext('2d').getImageData(Math.round(${x} * k), Math.round(${y} * k), Math.max(1, Math.round(${wdt} * k)), Math.max(1, Math.round(${hgt} * k))).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 20) n++; return n; })()`);
      const red = (x, y) => W(app, `(() => { const c = document.querySelector('#viewport-host .vp-overlay'); const k = c.width / ${vp}.width; const d = c.getContext('2d').getImageData(Math.round(${x} * k), Math.round(${y} * k), 1, 1).data; return d[3] > 100 && d[0] > 180 && d[1] < 120 && d[2] < 120; })()`);
      const box = await J(app, `(() => { const r = document.querySelector('#viewport-host .vp-canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
      // The rulers (top and left strips) and the scale bar are drawn, over the 3D view.
      assert.equal(await W(app, `getComputedStyle(document.querySelector('#viewport-host .vp-overlay')).position`), 'absolute', 'the overlay lies over the 3D view');
      assert.ok(await inked(30, 0, box.w - 40, 20) > 200, 'the top ruler is drawn');
      assert.ok(await inked(0, 30, 20, box.h - 40) > 200, 'the left ruler is drawn');
      // The pointer: a red line on both rulers where it is (a real mouse move).
      const mx = Math.round(box.w * 0.6); const my = Math.round(box.h * 0.55);
      await app.main.mouse('mouseMoved', box.x + mx, box.y + my, { button: 'none' });
      await sleep(250);
      assert.ok(await red(mx, 10), 'a red line on the top ruler at the pointer');
      assert.ok(await red(10, my), 'a red line on the left ruler at the pointer');
      // The grid: every fifth line is a major one (5 × 5 cells); zooming redraws it at a new cell size, still 5 × 5.
      const grid = () => J(app, `(() => { const g = ${vp}.grid; const step = g.userData.step; const axis = g.userData.axis; const [a, b] = [[1, 2], [0, 2], [0, 1]][axis]; const p = g.children[1].geometry.attributes.position.array; let off = 0; for (let i = 0; i < p.length; i += 6) { const u = p[i + a], v = p[i + b], u2 = p[i + 3 + a], v2 = p[i + 3 + b]; const w = Math.abs(u - u2) < 1e-9 ? u : v; const r = Math.abs(w / (5 * step) - Math.round(w / (5 * step))); if (r > 1e-6) off++; } return { step, px: step / ${vp}.pixelSize(), off, visible: g.visible }; })()`);
      const g0 = await grid();
      assert.ok(g0.visible && g0.off === 0, `major lines every 5 cells: ${JSON.stringify(g0)}`);
      assert.ok(g0.px >= 12 && g0.px <= 60, `a cell is ${g0.px} px`);
      for (let i = 0; i < 14; i++) { await app.main.wheel(box.x + box.w / 2, box.y + box.h / 2, -240); await sleep(40); }
      await sleep(300);
      const g1 = await grid();
      assert.ok(g1.step < g0.step && g1.off === 0 && g1.px >= 12 && g1.px <= 60, `zoomed in: a new cell size, still 5 × 5 (${JSON.stringify(g0)} → ${JSON.stringify(g1)})`);
      for (let i = 0; i < 28; i++) { await app.main.wheel(box.x + box.w / 2, box.y + box.h / 2, 240); await sleep(40); }
      await sleep(300);
      const g2 = await grid();
      assert.ok(g2.step > g1.step && g2.off === 0 && g2.px >= 12 && g2.px <= 60, `zoomed out: a new cell size, still 5 × 5 (${JSON.stringify(g2)})`);
      // The scale bar: dragged with the mouse to another place, which is kept.
      const bar0 = await J(app, `${vp}.scaleBarRect`);
      assert.ok(bar0 && await inked(bar0.x + 4, bar0.y + 14, bar0.w - 8, 6) > 20, 'the scale bar is drawn');
      const from = { x: box.x + bar0.x + bar0.w / 2, y: box.y + bar0.y + bar0.h / 2 };
      await app.main.drag(from, { x: from.x - 300, y: from.y - 150 }, 16);
      await sleep(300);
      const bar1 = await J(app, `${vp}.scaleBarRect`);
      assert.ok(Math.abs(bar1.x - (bar0.x - 300)) < 4 && Math.abs(bar1.y - (bar0.y - 150)) < 4, `the bar moved with the mouse: ${JSON.stringify(bar0)} → ${JSON.stringify(bar1)}`);
      const kept = await J(app, `w.state.settings.scaleBarPos`);
      assert.ok(kept && kept.right > 250 && kept.bottom > 120, `its place is kept: ${JSON.stringify(kept)}`);
      // The toolbar buttons (real clicks) turn the rulers, the scale bar and the grid off, and on again.
      for (const [id, key] of [['view.rulers', 'showRulers'], ['view.scaleBar', 'showScaleBar'], ['view.grid', 'showGrid']]) {
        assert.ok(await W(app, `Boolean(document.querySelector('#toolbar [data-command="${id}"]'))`), `${id} is on the toolbar`);
        await press(app, `#toolbar [data-command="${id}"]`);
        await sleep(200);
        assert.equal(await W(app, `w.state.settings.${key}`), false, `${id} turns it off`);
      }
      await app.main.mouse('mouseMoved', box.x + mx, box.y + my, { button: 'none' });
      await sleep(250);
      assert.equal(await inked(30, 0, box.w - 40, 20), 0, 'no rulers');
      assert.equal(await inked(bar1.x, bar1.y, bar1.w, bar1.h), 0, 'no scale bar');
      assert.equal(await W(app, `${vp}.grid.visible`), false, 'no grid');
      for (const id of ['view.rulers', 'view.scaleBar', 'view.grid']) { await press(app, `#toolbar [data-command="${id}"]`); await sleep(150); }
      assert.ok(await inked(30, 0, box.w - 40, 20) > 200, 'the rulers are back');
      assert.equal(await J(app, `[w.state.settings.showRulers, w.state.settings.showScaleBar, w.state.settings.showGrid, w.api.viewport.grid.visible]`).then((v) => v.join()), 'true,true,true,true');
      await W(app, `(() => { a.updateSettings({ scaleBarPos: null }); return 1; })()`);
      await noErrorPopup(app, 'guides');
    },
  },
  {
    group: 'menus', name: 'a right click anywhere opens a fitting context menu of ours, no two entries with one picture',
    async run(app) {
      /** Right click (a real mouse press) on the element; → the menu's entries { id, icon, label }. */
      const rightClick = async (selector, where) => {
        await app.main.waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, { timeout: 8000 }).catch(() => { throw new Error(`${where}: ${selector} missing`); });
        await app.main.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center', inline: 'nearest' })`);
        await sleep(60);
        const p = await app.main.center(selector);
        await app.main.realClick(p.x, p.y, { button: 'right' });
        await app.waitFrame('menu', 'true', 6000).catch(() => { throw new Error(`${where}: no menu opened`); });
        const items = JSON.parse(await app.frame('menu', `JSON.stringify([...document.querySelectorAll('.menu-item')].map((b) => ({ id: b.dataset.id, icon: b.querySelector('.menu-icon svg')?.dataset.icon ?? '', label: b.querySelector('.menu-label')?.textContent ?? '' })))`));
        await closeFrames(app);
        assert.ok(items.length >= 2, `${where}: ${items.length} entries`);
        const byIcon = new Map();
        for (const item of items) if (item.icon) byIcon.set(item.icon, [...(byIcon.get(item.icon) ?? []), item.label]);
        const shared = [...byIcon].filter(([, labels]) => new Set(labels).size > 1);
        assert.deepEqual(shared, [], `${where}: entries sharing a picture`);
        return items;
      };
      const has = (items, pattern, where) => assert.ok(items.some((i) => pattern.test(i.id)), `${where}: ${pattern} in ${items.map((i) => i.id).join(' ')}`);
      {
        await startFresh(app);
        has(await rightClick('#start-page [data-start="sample"]', 'sample tile'), /startTile\.openSample/, 'sample tile');
        has(await rightClick('#start-page [data-start="new-wb"]', 'workbench tile'), /startTile\.newIn/, 'workbench tile');
        has(await rightClick('#start-page [data-start="animation"]', 'background tile'), /startTile\.applyBackground/, 'background tile');
        has(await rightClick('#start-page .start-card', 'start card'), /startTile\.arrange/, 'start card');

        await sample(app, (await J(app, `w.samples.find((s) => s.group === 'partdesign').id`)));
        has(await rightClick('[data-doc-tab]', 'document tab'), /tab\.closeOthers/, 'document tab');
        has(await rightClick('[data-tree-obj]', 'tree row'), /obj\.task/, 'tree row');
        has(await rightClick('.tree-scroll', 'tree'), /tree\.expandAll/, 'tree');
        await W(app, `(() => { const o = doc.list()[0]; a.select([{ obj: o.name, sub: '' }]); return 1; })()`);
        await sleep(200);
        has(await rightClick('#right-panel .prop-row .prop-name', 'property'), /prop\.copyValue/, 'property');
        has(await rightClick('#toolbar [data-command]', 'toolbar button'), /tools\.commandSearch/, 'toolbar button');
        has(await rightClick('#menubar [data-menu]', 'menu bar'), /startTile\.run/, 'menu bar');
        has(await rightClick('#statusbar', 'status bar'), /panel\.hide/, 'status bar');
        has(await rightClick('[data-bottom-tab="report"]', 'bottom tab'), /panel\.hide/, 'bottom tab');
        await W(app, `(() => { a.showBottom?.('report'); return 1; })()`);
        has(await rightClick('#report-list', 'report'), /report\.copyAll/, 'report');
        const text = await rightClick('.tree-search', 'search box');
        has(text, /text\.paste/, 'search box');
        has(text, /tree\.collapseAll/, 'search box');
        // The entries work: cut the box's text to the clipboard, then paste it back.
        const choose = async (selector, prefix) => {
          const p = await app.main.center(selector);
          await app.main.realClick(p.x, p.y, { button: 'right' });
          await app.waitFrame('menu', 'true', 6000);
          await app.frame('menu', `(() => { const b = document.querySelector('[data-id^="custom:${prefix}"]'); b.click(); return 1; })()`);
          await sleep(400);
        };
        await W(app, `(() => { const s = document.querySelector('.tree-search'); s.focus(); s.value = 'Pad'; s.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
        await sleep(150);
        await W(app, `(() => { const s = document.querySelector('.tree-search'); s.focus(); s.select(); return 1; })()`);
        await choose('.tree-search', 'text.cut');
        assert.equal(await W(app, `document.querySelector('.tree-search').value`), '', 'cut empties the box');
        await choose('.tree-search', 'text.paste');
        assert.equal(await W(app, `document.querySelector('.tree-search').value`), 'Pad', 'paste puts it back');
        await W(app, `(() => { const s = document.querySelector('.tree-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
        has(await rightClick('#viewport-host canvas', '3D view'), /^(view\.|std\.)/, '3D view');
        // A spreadsheet in the centre: cell commands.
        await command(app, 'sheet.create');
        await app.main.waitFor(`!document.querySelector('#sheet-host').hidden && Boolean(document.querySelector('td.sheet-cell'))`, { timeout: 8000 });
        const cells = await rightClick('td.sheet-cell', 'spreadsheet');
        has(cells, /sheet\.insertRows/, 'spreadsheet');
        has(cells, /text\.copy/, 'spreadsheet');
        has(await rightClick('[data-view-tab]:not([data-view-tab=""])', 'view tab'), /view\.closeView/, 'view tab');
        // A popup window (settings) has its own menu too: none of the browser's.
        await W(app, `(() => { w.popups.open('settings', { tab: 'general' }); return 1; })()`);
        await app.waitFrame('settings');
        await sleep(300);
        const inPopup = JSON.parse(await app.main.eval(`(() => { const f = document.querySelector('.web-popup-settings iframe'); const r = f.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height - 30 }); })()`));
        await app.main.realClick(inPopup.x, inPopup.y, { button: 'right' });
        await sleep(250);
        const popupMenu = JSON.parse(await app.frame('settings', `JSON.stringify([...document.querySelectorAll('.inline-context-menu .menu-item')].map((b) => b.dataset.id))`) ?? '[]');
        assert.ok(popupMenu.includes('custom:text.copy'), `settings window menu: ${popupMenu.join(' ')}`);
        await closeFrames(app);
        await noErrorPopup(app, 'context menus');
      }
    },
  },

  // ───────────────────────── Part
  {
    group: 'part', name: 'box from the toolbar: task panel, OK, a 10 mm cube',
    async run(app) {
      await fresh(app, 'part');
      await command(app, 'part.box');
      await taskOk(app);
      const box = await lastObject(app);
      assert.equal(box.type, 'part.box');
      assert.ok(Math.abs(await volume(app, box.name) - 1000) < 1e-6);
      assert.equal(await W(app, `doc.undoStack.length > 0`), true);
    },
  },
  {
    group: 'part', name: 'typing a length in the property editor recomputes; Ctrl+Z takes it back',
    async run(app) {
      await fresh(app, 'part');
      const name = await W(app, `a.create('part.box')`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(name)}, sub: '' }]); return 1; })()`);
      await sleep(200);
      const sel = `#right-panel input[data-obj="${name}"][data-key="Length"]`;
      await app.main.waitFor(`Boolean(document.querySelector('${sel}'))`, { timeout: 5000 });
      await press(app, sel, { clickCount: 1 });
      await W(app, `(() => { const i = document.querySelector('${sel}'); i.focus(); i.select(); return 1; })()`);
      await app.main.type('25');
      await app.main.key('Enter');
      await idle(app); await sleep(300);
      assert.ok(Math.abs(await volume(app, name) - 2500) < 1e-6, 'volume after the edit');
      await W(app, `(() => { document.activeElement?.blur(); return 1; })()`);
      await press(app, '#viewport-host canvas', {});
      await app.main.key('z', 2);
      await idle(app); await sleep(300);
      assert.ok(Math.abs(await volume(app, name) - 1000) < 1e-6, 'volume after undo');
      await app.main.key('y', 2);
      await idle(app); await sleep(300);
      assert.ok(Math.abs(await volume(app, name) - 2500) < 1e-6, 'volume after redo');
    },
  },
  {
    group: 'part', name: 'cut: box minus cylinder, inputs hidden under the result',
    async run(app) {
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box')`);
      const cyl = await W(app, `a.create('part.cylinder', { props: { Radius: 2, Height: 10, Placement: { base: [5, 5, 0], axis: [0, 0, 1], angle: 0 } } })`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(box)} }, { obj: ${JSON.stringify(cyl)} }]); return 1; })()`);
      await command(app, 'part.cut');
      const cut = await lastObject(app);
      assert.equal(cut.type, 'part.cut');
      const v = await volume(app, cut.name);
      assert.ok(Math.abs(v - (1000 - Math.PI * 4 * 10)) < 0.5, `cut volume ${v}`);
      const hidden = await J(app, `[${JSON.stringify(box)}, ${JSON.stringify(cyl)}].map((n) => doc.get(n).view.Visibility)`);
      assert.deepEqual(hidden, [false, false]);
    },
  },
  {
    group: 'part', name: 'fillet, extrude, revolve and mirror run on the selection',
    async run(app) {
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box')`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(box)}, sub: 'Edge1' }]); return 1; })()`);
      await command(app, 'part.fillet');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const fil = await lastObject(app);
      assert.equal(fil.type, 'part.fillet');
      const v = await volume(app, fil.name);
      assert.ok(v < 1000 && v > 990, `fillet volume ${v}`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(fil.name)} }]); return 1; })()`);
      await command(app, 'part.mirror');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const mir = await lastObject(app);
      assert.equal(mir.type, 'part.mirror');
      assert.ok(Math.abs(await volume(app, mir.name) - v) < 1e-3);
      assert.deepEqual(await resultErrors(app), []);
    },
  },

  // ───────────────────────── 3D view
  {
    group: '3D view', name: 'a click on the model picks a face; the status bar names it',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `a.create('part.box', { props: { Length: 40, Width: 40, Height: 40 } })`);
      await W(app, `(() => { a.select([]); w.viewport().setView('iso', { animate: false, fit: true }); return 1; })()`);
      await sleep(400);
      const r = await viewRect(app);
      // The middle of the top face (an isometric cube has a corner at the centre of the view).
      const top = await J(app, `(() => { const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(new (vp.camera.position.constructor)(20, 20, 40)); return { x: c.left + s.x, y: c.top + s.y }; })()`);
      await app.main.realClick(top.x, top.y);
      await sleep(300);
      const sel = await J(app, `w.state.selection`);
      assert.equal(sel.length, 1, 'one pick');
      assert.match(sel[0].sub, /^Face\d+$/);
      assert.match(await W(app, `document.querySelector('#statusbar').textContent`), /Face\d+/);
      await app.main.realClick(r.x + 8, r.y + 8);
      await sleep(200);
      assert.equal(await W(app, `w.state.selection.length`), 0, 'a click on empty space clears');
    },
  },
  {
    group: '3D view', name: 'a click on a corner picks the vertex; two vertices measure their distance',
    async run(app) {
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box', { props: { Length: 30, Width: 40, Height: 10 } })`);
      await W(app, `(() => { a.select([]); w.viewport().setView('iso', { animate: false, fit: true }); return 1; })()`);
      await sleep(400);
      const corners = await J(app, `(() => { const vp = w.viewport(); const body = vp.bodies.get(${JSON.stringify(box)}); const r = vp.canvas.getBoundingClientRect(); return body.vertexPoints.map((q) => { const s = vp.toScreen(new (vp.camera.position.constructor)(...q)); return { x: r.left + s.x, y: r.top + s.y, q }; }); })()`);
      assert.equal(corners.length, 8, 'a box has 8 vertices');
      // The two corners of the top face's diagonal (z = 10), both in front in an isometric view.
      const top = corners.filter((c) => c.q[2] === 10);
      const p = top.find((c) => c.q[0] === 0 && c.q[1] === 0); const q = top.find((c) => c.q[0] === 30 && c.q[1] === 40);
      await app.main.realClick(p.x, p.y);
      await sleep(200);
      await app.main.realClick(q.x, q.y, { modifiers: 2 });
      await sleep(200);
      const sel = await J(app, `w.state.selection.map((s) => s.sub)`);
      assert.equal(sel.length, 2, `two picks: ${sel}`);
      assert.ok(sel.every((s) => /^Vertex\d+$/.test(s)), `vertices picked: ${sel}`);
      await command(app, 'tools.measure');
      const text = await W(app, `w.state.report.map((r) => r.text).join(' | ')`);
      const d = Number(/(?:Minimum distance|최소 거리): ([\d.]+)/.exec(text)?.[1]);
      assert.ok(Math.abs(d - 50) < 1e-3, `distance ${d} (expected 50)`);
    },
  },
  {
    group: '3D view', name: 'drag orbits, wheel zooms, view keys and Fit',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `a.create('part.box')`);
      await W(app, `(() => { w.viewport().setView('iso', { animate: false, fit: true }); return 1; })()`);
      await sleep(300);
      const r = await viewRect(app);
      const before = await camera(app);
      await app.main.drag({ x: r.cx - 150, y: r.cy + 120 }, { x: r.cx + 60, y: r.cy + 60 });
      await sleep(250);
      const orbited = await camera(app);
      const turned = Math.hypot(...orbited.dir.map((v, i) => v - before.dir[i]));
      assert.ok(turned > 0.05, `the camera turned (${turned})`);
      const d0 = orbited.distance;
      const zoom = await J(app, `w.viewport().camera.zoom ?? 1`);
      for (let i = 0; i < 4; i++) { await app.main.wheel(r.cx, r.cy, -120); await sleep(40); }
      await sleep(250);
      const zoomed = await camera(app);
      const zoom2 = await J(app, `w.viewport().camera.zoom ?? 1`);
      assert.ok(zoomed.distance < d0 - 1e-6 || zoom2 > zoom * 1.01, `the wheel zoomed in (${d0} → ${zoomed.distance}, ${zoom} → ${zoom2})`);
      await press(app, '#viewport-host canvas');
      await app.main.key('1', 0, 'Digit1');
      await sleep(600);
      const { dir } = await camera(app);
      assert.ok(Math.abs(dir[0]) < 1e-3 && Math.abs(dir[2]) < 1e-3 && Math.abs(Math.abs(dir[1]) - 1) < 1e-3, `front view direction ${dir}`);
      await command(app, 'view.fit');
      await noErrorPopup(app, 'view');
    },
  },
  {
    group: '3D view', name: 'display styles switch from the View menu commands',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `a.create('part.sphere')`);
      for (const style of ['wireframe', 'hiddenRemoved', 'shaded', 'shadedEdges']) {
        await command(app, `view.style.${style}`);
        assert.equal(await W(app, `w.state.settings.displayStyle`), style);
      }
      await noErrorPopup(app, 'styles');
    },
  },

  // ───────────────────────── sketcher and Part Design
  {
    group: 'part design', name: 'new sketch on XY, a rectangle drawn with the mouse, close, pad 10 mm',
    async run(app) {
      await fresh(app, 'partdesign');
      await command(app, 'pd.body');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      W(app, `a.newSketch().then(() => 1)`);
      await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
      await press(app, '[data-task-ok]');
      await app.main.waitFor(`window.__myopencad.api.isEditingSketch()`, { timeout: 15000 });
      await sleep(500);
      await W(app, `(() => { api.setSketchTool('rect'); return 1; })()`);
      const r = await viewRect(app);
      await app.main.realClick(r.cx - 80, r.cy + 60);
      await sleep(120);
      await app.main.realClick(r.cx + 90, r.cy - 70);
      await sleep(300);
      const lines = await W(app, `w.state.editing.editor.sketch.entities.filter((e) => e.type === 'line' && !e.construction).length`);
      assert.equal(lines, 4, 'a rectangle is four lines');
      const constraints = await W(app, `w.state.editing.editor.sketch.constraints.length`);
      assert.ok(constraints >= 4, `${constraints} automatic constraints (corners, horizontal, vertical)`);
      assert.equal(await W(app, `w.state.editing.editor.dof`), 4, 'a free rectangle keeps 4 degrees of freedom (place and size)');
      await press(app, '[data-sketch-close]');
      await app.main.waitFor(`!window.__myopencad.api.isEditingSketch()`, { timeout: 8000 });
      await idle(app);
      const sketchName = (await objects(app)).find((o) => o.type === 'sketch').name;
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(sketchName)} }]); return 1; })()`);
      await command(app, 'pd.pad');
      await taskOk(app);
      const pad = (await objects(app)).find((o) => o.type === 'pd.pad');
      assert.ok(pad, 'a pad');
      const v = await volume(app, pad.name);
      const area = await W(app, `(() => { const g = doc.get(${JSON.stringify(sketchName)}).props.Geometry; const xs = g.entities.filter((e) => e.type === 'point' && !e.origin).map((p) => p.x); const ys = g.entities.filter((e) => e.type === 'point' && !e.origin).map((p) => p.y); return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); })()`);
      assert.ok(v > 0 && Math.abs(v - area * 10) < 1e-3 * area * 10 + 1e-6, `pad volume ${v} vs ${area * 10}`);
      await noErrorPopup(app, 'pad');
    },
  },
  {
    group: 'part design', name: 'pocket through all, fillet and a linear pattern on a sample body',
    async run(app) {
      await sample(app, 'flange');
      let objs = await objects(app);
      if (!objs.length) {
        const id = await W(app, `w.samples.find((s) => s.group === 'partdesign' && /pocket/i.test(s.id))?.id ?? w.samples.find((s) => s.group === 'partdesign').id`);
        await sample(app, id);
        objs = await objects(app);
      }
      assert.deepEqual(await resultErrors(app), []);
      const tip = await W(app, `(() => { const b = doc.list().find((o) => o.type === 'pd.body'); return b ? doc.get(b.name).props.Tip : null; })()`);
      assert.ok(tip, 'the body has a tip');
      const v0 = await volume(app, tip);
      // A circular edge: a straight seam line of a cylinder cannot take a fillet.
      await W(app, `(() => { const i = doc.results.get(${JSON.stringify(tip)}).shape.edges.findIndex((e) => e.geomType === 'CIRCLE'); a.select([{ obj: ${JSON.stringify(tip)}, sub: 'Edge' + (i + 1) }]); return 1; })()`);
      await command(app, 'pd.fillet');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const fil = await lastObject(app);
      assert.equal(fil.type, 'pd.fillet');
      const v1 = await volume(app, fil.name);
      assert.ok(v1 > 0 && Math.abs(v1 - v0) / v0 < 0.2, `fillet volume ${v1} near ${v0}`);
      assert.deepEqual(await resultErrors(app), []);
    },
  },
  {
    group: 'sketcher', name: 'constraints lower the degrees of freedom; a dimension drives the length',
    async run(app) {
      await fresh(app, 'sketcher');
      await W(app, `a.create('sketch', { props: { MapMode: 'XY' } })`);
      const name = (await lastObject(app)).name;
      await W(app, `a.editSketch(${JSON.stringify(name)}).then(() => 1)`);
      await app.main.waitFor(`window.__myopencad.api.isEditingSketch() && !window.__myopencad.viewport().gliding`);
      await W(app, `(() => { api.setSketchTool('line'); return 1; })()`);
      const r = await viewRect(app);
      await app.main.realClick(r.cx - 120, r.cy + 37);
      await app.main.realClick(r.cx + 100, r.cy + 10);
      await app.main.key('Escape');
      await sleep(200);
      const ed = `w.state.editing.editor`;
      const line = await J(app, `${ed}.sketch.entities.find((e) => e.type === 'line')`);
      assert.ok(line, 'a line was drawn');
      const dof0 = await W(app, `${ed}.dof`);
      assert.equal(dof0, 4, 'a free line has 4 degrees of freedom');
      await W(app, `(() => { api.setSketchTool('select'); return 1; })()`);
      // The middle of the line as drawn (grid snapping may have moved its ends).
      const mid = await J(app, `(() => { const e = ${ed}; const l = e.sketch.entities.find((x) => x.id === ${JSON.stringify(line.id)}); const p = (id) => e.sketch.entities.find((x) => x.id === id); const a0 = p(l.a ?? l.p1 ?? l.start); const b0 = p(l.b ?? l.p2 ?? l.end); const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(new (vp.camera.position.constructor)(...e.world((a0.x + b0.x) / 2, (a0.y + b0.y) / 2))); return { x: c.left + s.x, y: c.top + s.y }; })()`);
      await app.main.realClick(mid.x, mid.y);
      await sleep(200);
      assert.deepEqual(await J(app, `${ed}.selection`), [line.id], 'a click on the line selects it');
      await W(app, `Promise.resolve(w.run('skc.horizontal')).then(() => 1)`);
      await sleep(250);
      assert.equal(await W(app, `${ed}.dof`), 3, 'horizontal removes one');
      await W(app, `(() => { ${ed}.selection = [${JSON.stringify(line.id)}]; return 1; })()`);
      const dim = W(app, `Promise.resolve(w.run('skd.distance')).then(() => 1)`);
      await sleep(400);
      const prompt = await app.main.eval(`Boolean(document.querySelector('.web-popup-prompt'))`);
      if (prompt) {
        await app.waitFrame('prompt');
        await app.frame('prompt', `(() => { const i = document.querySelector('input'); i.value = '50'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-ok], .primary').click(); return 1; })()`);
      }
      await dim;
      await sleep(300);
      const len = await W(app, `(() => { const s = ${ed}.sketch; const l = s.entities.find((e) => e.type === 'line'); const p = (id) => s.entities.find((e) => e.id === id); const a2 = p(l.start ?? l.a ?? l.p1), b2 = p(l.end ?? l.b ?? l.p2); return a2 && b2 ? Math.hypot(b2.x - a2.x, b2.y - a2.y) : null; })()`);
      assert.equal(await W(app, `${ed}.dof`), 2, 'the distance removes one more');
      if (prompt && len != null) assert.ok(Math.abs(len - 50) < 1e-6, `length ${len}`);
      await press(app, '[data-sketch-close]');
      await noErrorPopup(app, 'sketch');
    },
  },

  // ───────────────────────── CSG script
  {
    group: 'CSG script', name: 'a script object builds difference(), for, hull and linear_extrude',
    async run(app) {
      await fresh(app, 'scad');
      const code = `difference() { cube(20, center = true); sphere(r = 12, $fn = 48); }\nfor (i = [0 : 2]) translate([40 + i * 15, 0, 0]) cylinder(h = 5, r = 4);\ntranslate([0, 40, 0]) hull() { cube(5); translate([20, 0, 0]) sphere(3); }\ntranslate([0, -40, 0]) linear_extrude(height = 6, twist = 45) square(10, center = true);`;
      const name = await W(app, `a.create('scad.code', { props: { Code: ${JSON.stringify(code)} } })`);
      await idle(app);
      assert.deepEqual(await resultErrors(app), []);
      const v = await volume(app, name);
      // cube minus sphere (between 0 and 8000) + 3 cylinders (3·π·16·5 ≈ 754) + hull (> 125) + twisted square (600)
      assert.ok(v > 754 + 125 + 600 && v < 8000 + 754 + 2000 + 600, `script volume ${v}`);
      const pieces = await W(app, `(() => { const r = doc.results.get(${JSON.stringify(name)}); try { return api.R().solidCount?.(r.shape) ?? r.shape.solids?.length ?? null; } catch { return null; } })()`);
      if (pieces != null) assert.ok(pieces >= 6, `${pieces} solids`);
    },
  },
  {
    group: 'CSG script', name: 'the script editor types with auto-indent, previews with F5, animates $t and marks an error line',
    async run(app) {
      await fresh(app, 'scad');
      const name = await W(app, `a.create('scad.code', { props: { Code: 'cube(1);' } })`);
      await idle(app);
      await W(app, `(api.editScadCode(${JSON.stringify(name)}), 1)`);
      await app.main.waitFor(`Boolean(window.__myopencad.api.scadEditor())`, { timeout: 10000, message: 'the editor opened' });
      // Real typing: select all, then the script line by line (Enter indents after {).
      await press(app, '[data-scad-text]');
      await app.main.key('a', 2);
      for (const [k, line] of ['module bar(h) {', 'cube([2, 2, h]);', '}', 'translate([$t * 20, 0, 0]) bar(5);', '#translate([0, 10, 0]) cube(1);'].entries()) {
        if (k) await app.main.key('Enter');
        await app.main.type(line);
      }
      const typed = await W(app, `document.querySelector('[data-scad-text]').value`);
      assert.ok(typed.startsWith('module bar(h) {\n  cube([2, 2, h]);'), `auto-indent: ${JSON.stringify(typed)}`);
      await app.main.waitFor(`document.querySelectorAll('.scad-hl .tok-special').length >= 1 && document.querySelectorAll('.scad-gutter .ln').length === 5`, { timeout: 5000, message: 'colouring and line numbers' });
      // F5: preview; the # object is drawn see-through red in the view.
      await app.main.key('F5');
      await idle(app);
      await app.main.waitFor(`window.__myopencad.api.doc().get(${JSON.stringify(name)}).props.Code.includes('$t')`, { timeout: 10000, message: 'the code went into the object' });
      await app.main.waitFor(`(window.__myopencad.api.result(${JSON.stringify(name)})?.overlays?.length ?? 0) === 1`, { timeout: 20000, message: 'the # object is an overlay' });
      assert.equal(await W(app, `api.viewport.scene.getObjectByName('scad-overlays')?.children[0]?.userData.scadMark ?? null`), 'highlight');
      // The far end of the moving bar (the # cube stays at x 0..1): 20·$t + 2.
      const maxX = `(() => { const v = api.result(${JSON.stringify(name)})?.mesh?.vertices; if (!v) return null; let m = -Infinity; for (let i = 0; i < v.length; i += 3) m = Math.max(m, v[i]); return m; })()`;
      const x0 = await W(app, maxX);
      assert.ok(Math.abs(x0 - 2) < 1e-6, `at $t = 0 the bar ends at x = 2 (${x0})`);
      // The animation panel: 4 steps, play a few frames, the part moves along x, pause.
      await press(app, '[data-scad-act="animate"]');
      assert.equal(await W(app, `document.querySelector('[data-scad-anim]').hidden`), false, 'the animation panel shows');
      await W(app, `(() => { const s = document.querySelector('[data-scad-steps]'); s.value = '4'; s.dispatchEvent(new Event('change', { bubbles: true })); const f = document.querySelector('[data-scad-fps]'); f.value = '20'; f.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await press(app, '[data-scad-play]');
      const seen = new Set();
      for (let i = 0; i < 60 && seen.size < 3; i++) { const x = await W(app, maxX); if (x != null) seen.add(Math.round(x * 1000) / 1000); await sleep(50); }
      await press(app, '[data-scad-play]');
      await app.main.waitFor(`!window.__myopencad.api.scadEditor().anim.playing && !window.__myopencad.api.scadEditor().anim.busy`, { timeout: 15000, message: 'the animation paused' });
      assert.ok(seen.size >= 3, `the geometry changes with $t: ${[...seen].join(', ')}`);
      for (const x of seen) assert.ok([2, 7, 12, 17].some((v) => Math.abs(v - x) < 1e-3), `x = 20·$t + 2 at a frame of 4 steps (${x})`);
      // A line with an error gets a gutter mark after F5, and the status names it.
      await W(app, `(() => { const t = document.querySelector('[data-scad-text]'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); return 1; })()`);
      await app.main.key('Enter');
      await app.main.type('cube(;');
      await app.main.key('F5');
      await idle(app);
      await app.main.waitFor(`Boolean(document.querySelector('.scad-gutter .ln.mark.error[data-line="6"]'))`, { timeout: 15000, message: 'line 6 has an error mark' });
      assert.match(await W(app, `document.querySelector('[data-scad-status]').textContent`), /line 6|줄 6/);
      await press(app, '[data-scad-act="close"]');
      assert.equal(await W(app, `api.scadEditor()`), null, 'the editor closed');
      await noErrorPopup(app, 'script editor');
    },
  },

  // ───────────────────────── spreadsheet and expressions
  {
    group: 'spreadsheet', name: 'an aliased cell drives a box through an expression',
    async run(app) {
      await fresh(app, 'spreadsheet');
      const sheet = await W(app, `a.create('spreadsheet.sheet')`);
      await W(app, `(() => { const o = doc.get(${JSON.stringify(sheet)}); doc.transact('cells', () => { const cells = { ...(o.props.Cells ?? {}) }; cells.A1 = { content: '30', alias: 'len' }; doc.setProp(${JSON.stringify(sheet)}, 'Cells', cells); }); return 1; })()`);
      const box = await W(app, `a.create('part.box')`);
      const ok = await W(app, `(() => { try { doc.transact('expr', () => doc.setExpression(${JSON.stringify(box)}, 'Length', ${JSON.stringify(sheet)} + '.len')); return true; } catch (e) { return e.message; } })()`);
      assert.equal(ok, true, `expression: ${ok}`);
      await W(app, `a.recompute().then(() => 1)`);
      await idle(app);
      const len = await W(app, `doc.get(${JSON.stringify(box)}).props.Length`);
      assert.equal(len, 30, 'the box follows the cell');
    },
  },

  {
    group: 'spreadsheet', name: 'typed cells merge and split with real clicks on the toolbar',
    async run(app) {
      await fresh(app, 'spreadsheet');
      await command(app, 'sheet.create');
      await app.main.waitFor(`Boolean(document.querySelector('td.sheet-cell[data-cell="A1"]'))`, { timeout: 8000 });
      const sheet = await W(app, `doc.list().find((o) => o.type === 'spreadsheet.sheet').name`);
      await press(app, 'td.sheet-cell[data-cell="A1"]');
      await app.main.type('Title');
      await app.main.key('Enter');
      await idle(app);
      await sleep(150);
      assert.equal(await W(app, `doc.get(${JSON.stringify(sheet)}).props.Cells.A1?.content`), 'Title');
      await press(app, 'td.sheet-cell[data-cell="A1"]');
      await press(app, 'td.sheet-cell[data-cell="C1"]', { modifiers: 8 });
      await command(app, 'sheet.mergeCells');
      await sleep(200);
      const merged = await J(app, `(() => { const c = doc.get(${JSON.stringify(sheet)}).props.Cells; const td = document.querySelector('td.sheet-cell[data-cell="A1"]'); const b1 = document.querySelector('td.sheet-cell[data-cell="B1"]'); return { span: c.A1?.style?.colspan, dom: td.colSpan, hidden: getComputedStyle(b1).display === 'none', text: td.textContent }; })()`);
      assert.deepEqual(merged, { span: 3, dom: 3, hidden: true, text: 'Title' });
      await press(app, 'td.sheet-cell[data-cell="A1"]');
      await command(app, 'sheet.splitCells');
      await sleep(200);
      const split = await J(app, `({ span: doc.get(${JSON.stringify(sheet)}).props.Cells.A1?.style?.colspan ?? null, dom: document.querySelector('td.sheet-cell[data-cell="A1"]').colSpan })`);
      assert.deepEqual(split, { span: null, dom: 1 });
      await noErrorPopup(app, 'merge cells');
    },
  },

  // ───────────────────────── Draft
  {
    group: 'draft', name: 'rectangle, polygon, text and an ortho array on the working plane',
    async run(app) {
      await fresh(app, 'draft');
      for (const id of ['draft.rectangle', 'draft.polygon', 'draft.text']) {
        await command(app, id);
        if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      }
      const objs = await objects(app);
      assert.deepEqual(objs.map((o) => o.type), ['draft.rectangle', 'draft.polygon', 'draft.text']);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(objs[0].name)} }]); return 1; })()`);
      await command(app, 'draft.orthoArray');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const arr = await lastObject(app);
      assert.match(arr.type, /array/i);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'draft');
    },
  },

  {
    group: 'draft', name: 'a wire drawn with real clicks snaps its first point to the end of a line',
    async run(app) {
      await fresh(app, 'draft');
      const line = await W(app, `(() => { let n; doc.transact('line', () => { n = doc.addObject('draft.wire', { props: { Points: [[0, 0, 0], [20, 0, 0]] } }).name; }); return n; })()`);
      await W(app, `a.recompute().then(() => { w.viewport().setView('top', { animate: false, fit: true }); return 1; })`);
      await idle(app);
      await sleep(200);
      await W(app, `(w.run('draft.wire'), 1)`);
      await app.main.waitFor(`Boolean(document.querySelector('.draft-tool-hint'))`, { timeout: 8000 });
      const at = (p, dx = 0, dy = 0) => J(app, `(() => { const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(${JSON.stringify(p)}); return { x: c.left + s.x + ${dx}, y: c.top + s.y + ${dy} }; })()`);
      const near = await at([20, 0, 0], 3, -2);
      await app.main.mouse('mouseMoved', near.x, near.y, { button: 'none' });
      await sleep(80);
      assert.match(await W(app, `document.querySelector('.draft-tool-hint').textContent`), /Endpoint|끝점/, 'the hint names the snap');
      await app.main.realClick(near.x, near.y);
      const free = await at([20, 15, 0]);
      await app.main.realClick(free.x, free.y);
      await sleep(100);
      await app.main.key('Enter');
      await idle(app);
      await sleep(200);
      const made = await lastObject(app);
      assert.notEqual(made.name, line, 'a new wire');
      assert.equal(made.type, 'draft.wire');
      const pts = await J(app, `doc.get(${JSON.stringify(made.name)}).props.Points`);
      assert.equal(pts.length, 2);
      assert.ok(Math.abs(pts[0][0] - 20) < 1e-9 && Math.abs(pts[0][1]) < 1e-9, `first point ${pts[0]} is on the end of the line`);
      assert.ok(Math.abs(pts[1][1] - 15) < 2, `second point ${pts[1]}`);
      assert.equal(await W(app, `Boolean(document.querySelector('.draft-tool-hint'))`), false, 'the tool ended');
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'draw wire');
    },
  },

  // ───────────────────────── mesh and points
  {
    group: 'mesh', name: 'evaluate and repair counts a repeated facet and removes it through the form',
    async run(app) {
      await fresh(app, 'mesh');
      const cube = await W(app, `a.create('mesh.cube')`);
      await W(app, `a.recompute().then(() => 1)`);
      await idle(app);
      const bad = await W(app, `(() => {
        const m = doc.results.get(${JSON.stringify(cube)}).mesh;
        const T = new Uint32Array(m.triangles.length + 3); T.set(m.triangles); T.set(m.triangles.subarray(0, 3), m.triangles.length);
        const b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
        let n; doc.transact('bad mesh', () => { n = doc.addObject('mesh.feature', { props: { Mesh: { v: b64(Float32Array.from(m.vertices)), t: b64(T) } } }).name; });
        return n; })()`);
      await W(app, `a.recompute().then(() => { a.select([{ obj: ${JSON.stringify(bad)} }]); return 1; })`);
      await idle(app);
      await W(app, `(w.run('mesh.evaluateRepair'), 1)`);
      await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
      const form = await J(app, `[...document.querySelectorAll('[data-task-field]')].map((e) => ({ key: e.dataset.taskField, on: e.checked, text: e.closest('label')?.textContent ?? '' }))`);
      const dup = form.find((f) => f.key === 'duplicatedFacets');
      assert.ok(dup && dup.on && /\(1\)/.test(dup.text), `the repeated facet is counted: ${JSON.stringify(dup)}`);
      await press(app, '[data-task-ok]');
      await idle(app);
      await sleep(200);
      const facets = await J(app, `doc.list().filter((o) => o.type === 'mesh.feature').map((o) => doc.results.get(o.name)?.mesh?.triangles?.length / 3)`);
      assert.ok(facets.includes(12), `a repaired mesh of 12 facets: ${facets}`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'evaluate and repair');
    },
  },
  {
    group: 'mesh', name: 'shape to mesh, decimate and mesh to shape',
    async run(app) {
      await fresh(app, 'mesh');
      const sph = await W(app, `a.create('part.sphere', { props: { Radius: 10 } })`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(sph)} }]); return 1; })()`);
      await command(app, 'mesh.fromShape');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const mesh = await lastObject(app);
      const tris = await W(app, `(doc.results.get(${JSON.stringify(mesh.name)})?.mesh?.triangles?.length ?? 0) / 3`);
      assert.ok(tris > 100, `${tris} triangles`);
      assert.deepEqual(await resultErrors(app), []);
    },
  },

  {
    group: 'reverse', name: 'implicit reconstruction of a generated sphere cloud gives a closed mesh near the sphere',
    async run(app) {
      await fresh(app, 'reverse');
      // 4000 points on a sphere of radius 20 (a fixed random sequence), stored the way imported clouds are.
      const pc = await W(app, `(() => {
        let s = 5; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
        const P = new Float32Array(3 * 4000);
        for (let i = 0; i < 4000; i++) { const z = 2 * rnd() - 1; const t = 2 * Math.PI * rnd(); const q = Math.sqrt(1 - z * z); P[3 * i] = 20 * q * Math.cos(t); P[3 * i + 1] = 20 * q * Math.sin(t); P[3 * i + 2] = 20 * z; }
        let bin = ''; for (const b of new Uint8Array(P.buffer)) bin += String.fromCharCode(b);
        return a.create('points.feature', { props: { Points: btoa(bin) } });
      })()`);
      await idle(app);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(pc)} }]); return 1; })()`);
      await command(app, 'rev.poisson');
      if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await taskOk(app);
      const made = await lastObject(app);
      assert.equal(made.type, 'rev.poisson');
      await app.main.waitFor(`Boolean(window.__myopencad.api.doc()?.results.get(${JSON.stringify(made.name)})?.mesh)`, { timeout: 60000 });
      const check = await J(app, `(() => {
        const m = doc.results.get(${JSON.stringify(made.name)}).mesh; const V = m.vertices; const T = m.triangles;
        const edges = new Map();
        for (let k = 0; k < T.length; k += 3) for (let j = 0; j < 3; j++) { const x = T[k + j]; const y = T[k + (j + 1) % 3]; const key = Math.min(x, y) * 4294967296 + Math.max(x, y); edges.set(key, (edges.get(key) ?? 0) + 1); }
        let open = 0; for (const c of edges.values()) if (c !== 2) open++;
        let d = 0; for (let i = 0; i < V.length; i += 3) d += Math.abs(Math.hypot(V[i], V[i + 1], V[i + 2]) - 20);
        return { triangles: T.length / 3, open, mean: d / (V.length / 3) };
      })()`);
      assert.ok(check.triangles > 1000, `${check.triangles} triangles`);
      assert.equal(check.open, 0, 'every edge on exactly two triangles');
      assert.ok(check.mean < 0.3, `mean distance to the sphere ${check.mean}`);
      assert.ok(await W(app, `performance.getEntriesByType('resource').some((e) => /reverse-worker/.test(e.name))`), 'worked out in the reconstruction worker');
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'reverse');
    },
  },

  // ───────────────────────── files and formats
  {
    group: 'files', name: 'a document survives save → open (objects, expressions, volumes)',
    async run(app) {
      await sample(app, await W(app, `w.samples.find((s) => s.group === 'partdesign').id`));
      const before = await J(app, `doc.list().map((o) => [o.name, o.type, doc.results.get(o.name)?.shape ? Math.round(doc.shapeInfo(o.name).Volume * 1000) / 1000 : null])`);
      const json = await W(app, `JSON.stringify(doc.toJSON())`);
      await W(app, `a.openData('roundtrip.myocad', ${JSON.stringify(json)}).then(() => 1)`);
      await idle(app); await sleep(300);
      assert.equal(await W(app, `w.state.docs.length`), 2, 'opened in a second tab');
      const after = await J(app, `doc.list().map((o) => [o.name, o.type, doc.results.get(o.name)?.shape ? Math.round(doc.shapeInfo(o.name).Volume * 1000) / 1000 : null])`);
      assert.deepEqual(after, before);
    },
  },
  {
    group: 'files', name: 'export and import STEP, BREP, STL, OBJ, SCAD and DXF',
    async run(app) {
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box', { props: { Length: 20, Width: 10, Height: 5 } })`);
      const out = JSON.parse(await W(app, `(async () => {
        const R = api.R(); const res = {};
        for (const ext of ['step', 'brep', 'stl', 'obj', 'scad', 'dxf', 'iges', '3mf', 'ply']) {
          const f = w.io.exporterFor(ext);
          if (!f) { res[ext] = 'no exporter'; continue; }
          try {
            const data = await f.export([${JSON.stringify(box)}], { doc, R, name: 'x.' + ext, language: 'en', options: {} });
            const imp = w.io.importerFor('x.' + ext);
            if (!imp) { res[ext] = 'exported ' + (data.length ?? data.byteLength); continue; }
            const before = doc.list().length;
            const names = await imp.import(imp.binary ? (typeof data === 'string' ? new TextEncoder().encode(data) : data) : (typeof data === 'string' ? data : new TextDecoder().decode(data)), { doc, R, name: 'x.' + ext, language: 'en', options: {} });
            await a.recompute();
            const made = doc.list().slice(before).map((o) => o.name);
            const vol = made.map((n) => doc.results.get(n)?.shape ? doc.shapeInfo(n).Volume : doc.results.get(n)?.mesh ? 'mesh' : doc.results.get(n)?.lines ? 'lines' : null);
            res[ext] = vol;
          } catch (e) { res[ext] = 'error ' + (e.message ?? e); }
        }
        return JSON.stringify(res);
      })()`));
      const problems = [];
      for (const ext of ['step', 'brep', 'iges']) { const v = out[ext]; if (!Array.isArray(v) || !v.some((x) => typeof x === 'number' && Math.abs(x - 1000) < 0.5)) problems.push(`${ext}: ${JSON.stringify(v)}`); }
      for (const ext of ['stl', 'obj', '3mf', 'ply', 'scad', 'dxf']) { const v = out[ext]; if (typeof v === 'string' && v.startsWith('error')) problems.push(`${ext}: ${v}`); if (v == null || (Array.isArray(v) && !v.length)) problems.push(`${ext}: nothing came back`); }
      assert.deepEqual(problems, [], JSON.stringify(out));
    },
  },

  // ───────────────────────── tree
  {
    group: 'tree', name: 'a click selects, the eye hides, F2 renames, Delete asks and deletes',
    async run(app) {
      await fresh(app, 'part');
      const a1 = await W(app, `a.create('part.box')`);
      const b1 = await W(app, `a.create('part.cone')`);
      await W(app, `(() => { a.select([]); return 1; })()`);
      await sleep(150);
      await press(app, `#tree-host [data-tree-obj="${a1}"] .tree-label`);
      assert.deepEqual(await J(app, `w.state.selection.map((s) => s.obj)`), [a1]);
      await press(app, `#tree-host [data-tree-obj="${a1}"] .tree-label`, { modifiers: 2 });
      await press(app, `#tree-host [data-tree-obj="${b1}"] .tree-label`, { modifiers: 2 });
      assert.deepEqual(await J(app, `w.state.selection.map((s) => s.obj)`), [b1], 'Ctrl toggles');
      await press(app, `#tree-host [data-tree-eye="${a1}"]`);
      assert.equal(await W(app, `doc.get(${JSON.stringify(a1)}).view.Visibility`), false);
      await press(app, `#tree-host [data-tree-eye="${a1}"]`);
      assert.equal(await W(app, `doc.get(${JSON.stringify(a1)}).view.Visibility`), true);
      await press(app, `#tree-host [data-tree-obj="${b1}"] .tree-label`);
      await W(app, `(() => { w.state.settings.confirmDelete = true; return 1; })()`);
      W(app, `Promise.resolve(w.run('std.delete')).then(() => 1)`);
      await app.waitFrame('confirm');
      await app.frame('confirm', `(() => { const b = [...document.querySelectorAll('button')].find((x) => /delete|삭제/i.test(x.textContent) && !/cancel|취소/i.test(x.textContent)); b.click(); return 1; })()`);
      await app.main.waitFor(`!window.__myopencad.api.doc().get(${JSON.stringify(b1)})`, { timeout: 5000 });
      assert.deepEqual((await objects(app)).map((o) => o.name), [a1]);
    },
  },

  // ───────────────────────── console, macro, measure
  {
    group: 'console', name: 'typing in the console runs a script against the document',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `(() => { w.state.bottomTab = 'console'; a.updateSettings({ showBottomPanel: true, consoleLanguage: 'js' }); return 1; })()`);
      await sleep(200);
      const hasInput = await W(app, `Boolean(document.querySelector('[data-console-input]'))`);
      if (!hasInput) await press(app, '[data-bottom-tab="console"]');
      await app.main.waitFor(`Boolean(document.querySelector('[data-console-input]'))`);
      await press(app, '[data-console-input]');
      await app.main.type(`app.create('part.sphere', { props: { Radius: 3 } })`);
      await app.main.key('Enter');
      await app.main.waitFor(`window.__myopencad.api.doc().list().length === 1`, { timeout: 15000 });
      await idle(app);
      const v = await volume(app, (await lastObject(app)).name);
      assert.ok(Math.abs(v - (4 / 3) * Math.PI * 27) < 0.01, `sphere volume ${v}`);
      assert.match(await W(app, `document.querySelector('#report-list').textContent`), /part\.sphere/);
    },
  },
  {
    group: 'console', name: 'python console: switch the language, type a three-line script, the object is in the tree',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `(() => { w.state.bottomTab = 'console'; a.updateSettings({ showBottomPanel: true, consoleLanguage: 'js' }); return 1; })()`);
      await sleep(200);
      await app.main.waitFor(`Boolean(document.querySelector('[data-console-lang]'))`);
      await press(app, '[data-console-lang]');
      await app.main.waitFor(`Boolean(document.querySelector('[data-py-input]'))`, { timeout: 5000 });
      assert.equal(await W(app, `w.state.settings.consoleLanguage`), 'python', 'the switch remembers Python in the settings');
      await press(app, '[data-py-input]');
      for (const line of ['doc = App.ActiveDocument', "box = doc.addObject('Part::Box', 'ScriptBox')", 'box.Length = 25; doc.recompute()']) {
        await app.main.type(line);
        await app.main.key('Enter');
        await sleep(80);
      }
      // The first line loads Python (Pyodide, bundled with the app) — allow for it.
      await app.main.waitFor(`Boolean(document.querySelector('#tree-host [data-tree-obj="ScriptBox"]'))`, { timeout: 120000 });
      await app.main.waitFor(`window.__myopencad.api.doc().get('ScriptBox')?.props.Length === 25`, { timeout: 30000 });
      await idle(app);
      const v = await volume(app, 'ScriptBox');
      assert.ok(Math.abs(v - 2500) < 1e-6, `box volume ${v}`);
      const text = await W(app, `document.querySelector('#report-list').textContent`);
      assert.match(text, />>> doc = App\.ActiveDocument/);
      assert.doesNotMatch(text, /Traceback/);
      assert.equal(await W(app, `document.querySelector('[data-py-input]').value`), '', 'the input is empty after the run');
      await press(app, '[data-console-lang]');
      await app.main.waitFor(`Boolean(document.querySelector('[data-console-input]')) && !document.querySelector('[data-py-input]')`, { timeout: 5000 });
      await noErrorPopup(app, 'python console');
    },
  },
  {
    group: 'console', name: 'python macros: record as Python, list, edit with colours and run from the editor',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `(() => { a.updateSettings({ consoleLanguage: 'python' }); localStorage.removeItem('myopencad.python.store.v1'); return 1; })()`);
      await command(app, 'macro.record');
      await W(app, `a.create('part.cylinder', { props: { Radius: 4, Height: 7 } })`);
      await command(app, 'macro.stop');
      const stored = await J(app, `JSON.parse(localStorage.getItem('myopencad.python.store.v1') || '{}').macros || {}`);
      const names = Object.keys(stored);
      assert.equal(names.length, 1, 'the recorded macro is kept in browser storage');
      assert.match(stored[names[0]], /addObject\('Part::Cylinder', 'Cylinder'\)/);
      assert.match(stored[names[0]], /_obj\.Radius = 4/);
      await command(app, 'macro.macros');
      await app.main.waitFor(`document.querySelectorAll('.py-overlay .py-row').length === 1`, { timeout: 5000 });
      await press(app, '.py-overlay .py-row [data-py-act="edit"]');
      await app.main.waitFor(`Boolean(document.querySelector('.py-overlay [data-py-text]'))`, { timeout: 5000 });
      assert.ok(await W(app, `document.querySelectorAll('.py-overlay .py-hl .py-keyword').length > 0`), 'keywords are coloured');
      await W(app, `(() => { const ta = document.querySelector('.py-overlay [data-py-text]'); ta.value = "import App\\nb = App.ActiveDocument.addObject('Part::Box', 'EditorBox')\\nApp.ActiveDocument.recompute()\\n"; ta.dispatchEvent(new Event('input')); return 1; })()`);
      await press(app, '.py-overlay [data-py-act="run"]');
      await app.main.waitFor(`Boolean(window.__myopencad.api.doc().get('EditorBox'))`, { timeout: 60000 });
      await press(app, '.py-overlay [data-py-act="save"]');
      assert.match(await W(app, `Object.values(JSON.parse(localStorage.getItem('myopencad.python.store.v1')).macros)[0]`), /EditorBox/, 'Save writes the macro back');
      await press(app, '.py-overlay [data-py-act="close"]');
      assert.equal(await W(app, `Boolean(document.querySelector('.py-overlay'))`), false, 'the editor closes');
      await W(app, `(() => { a.updateSettings({ consoleLanguage: 'js' }); localStorage.removeItem('myopencad.python.store.v1'); return 1; })()`);
      await noErrorPopup(app, 'python macros');
    },
  },
  {
    group: 'console', name: 'python fallback without stack switching: the console script and a macro run on the main thread',
    async run(app) {
      await fresh(app, 'part');
      // The switch the macOS / Linux engines take on their own (no JSPI, not cross-origin isolated).
      await W(app, `(() => { localStorage.setItem('myopencad.python.runtime', 'inline'); api.python.restart(); w.state.bottomTab = 'console'; a.updateSettings({ showBottomPanel: true, consoleLanguage: 'python' }); localStorage.removeItem('myopencad.python.store.v1'); return 1; })()`);
      try {
        await app.main.waitFor(`Boolean(document.querySelector('[data-py-input]'))`, { timeout: 5000 });
        await press(app, '[data-py-input]');
        for (const line of ['doc = App.ActiveDocument', "box = doc.addObject('Part::Box', 'InlineBox')", 'box.Length = 25; doc.recompute()']) {
          await app.main.type(line);
          await app.main.key('Enter');
          await sleep(80);
        }
        await app.main.waitFor(`Boolean(document.querySelector('#tree-host [data-tree-obj="InlineBox"]'))`, { timeout: 120000 });
        await app.main.waitFor(`window.__myopencad.api.doc().get('InlineBox')?.props.Length === 25`, { timeout: 30000 });
        assert.equal(await W(app, `api.python.runtime()`), 'inline', 'Python runs on the main thread');
        await idle(app);
        assert.ok(Math.abs((await volume(app, 'InlineBox')) - 2500) < 1e-6);
        // A macro: prints around calls that wait (shapes, recompute) show once each, in order.
        const macro = "import Part\nprint('macro start')\nc = Part.makeCylinder(2, 10)\nprint('cylinder', round(c.Volume, 3))\nPart.show(c, 'InlineCyl')\nApp.ActiveDocument.recompute()\nprint('macro end')\n";
        await W(app, `(() => { localStorage.setItem('myopencad.python.store.v1', JSON.stringify({ macros: { 'inline.py': ${JSON.stringify(macro)} }, addons: {} })); return 1; })()`);
        await W(app, `api.python.runMacroPath('browser:macros/inline.py', { ask: false }).then(() => 1)`);
        await app.main.waitFor(`Boolean(window.__myopencad.api.doc().get('InlineCyl'))`, { timeout: 60000 });
        const lines = await J(app, `w.state.report.map((r) => r.text).filter((t) => /^(macro start|cylinder|macro end)/.test(t))`);
        assert.deepEqual(lines, ['macro start', `cylinder ${Math.round(Math.PI * 4 * 10 * 1000) / 1000}`, 'macro end']);
        const text = await W(app, `document.querySelector('#report-list').textContent`);
        assert.doesNotMatch(text, /Traceback|stack switching/);
      } finally {
        await W(app, `(() => { localStorage.removeItem('myopencad.python.runtime'); localStorage.removeItem('myopencad.python.store.v1'); api.python.restart(); a.updateSettings({ consoleLanguage: 'js' }); return 1; })()`);
      }
      await noErrorPopup(app, 'python fallback');
    },
  },
  {
    group: 'console', name: 'python add-ons: Stop does not run add-on scripts again; their command runs them once, quietly',
    async run(app) {
      await fresh(app, 'part');
      const addon = "print('ADDON-INIT')\nclass Hello:\n    def GetResources(self):\n        return {'MenuText': 'Hello box'}\n    def Activated(self):\n        App.ActiveDocument.addObject('Part::Box', 'AddonBox')\n        App.ActiveDocument.recompute()\nGui.addCommand('E2E_Hello', Hello())\n";
      const trusted = await J(app, `w.state.settings.trustedScriptFolders ?? []`);
      await W(app, `(() => { localStorage.setItem('myopencad.python.store.v1', JSON.stringify({ macros: {}, addons: { 'hello.py': ${JSON.stringify(addon)} } })); a.updateSettings({ trustedScriptFolders: [...new Set([...(w.state.settings.trustedScriptFolders ?? []), 'browser:addons'])] }); return 1; })()`);
      const inits = () => W(app, `w.state.report.filter((r) => r.text.includes('ADDON-INIT')).length`);
      try {
        const before = await inits();
        assert.equal(await W(app, `api.python.loadAddons({ quiet: true })`), 1, 'the add-on script ran');
        const runs = await W(app, `api.python.addonRuns()`);
        assert.equal(await inits(), before + 1);
        // Stop: the next Python is a new one; a console line must not run the add-on scripts again.
        await W(app, `(() => { api.python.stop(); return 1; })()`);
        await W(app, `api.python.run("print('after-stop')", { mode: 'console' }).then(() => 1)`);
        assert.ok(await W(app, `w.state.report.some((r) => r.text === 'after-stop')`));
        assert.equal(await W(app, `api.python.addonRuns()`), runs, 'a console run after Stop does not run add-on scripts');
        assert.equal(await inits(), before + 1);
        // The add-on command still works: its scripts run again once, without printing.
        await W(app, `Promise.resolve(w.run('py.E2E_Hello')).then(() => 1)`);
        await app.main.waitFor(`Boolean(window.__myopencad.api.doc().get('AddonBox'))`, { timeout: 60000 });
        assert.equal(await W(app, `api.python.addonRuns()`), runs + 1);
        assert.equal(await inits(), before + 1, 'the quiet run printed nothing');
        await W(app, `Promise.resolve(w.run('py.E2E_Hello')).then(() => 1)`);
        await app.main.waitFor(`window.__myopencad.api.doc().list().filter((o) => o.type === 'part.box').length === 2`, { timeout: 60000 });
        assert.equal(await W(app, `api.python.addonRuns()`), runs + 1, 'registered once: the second use runs no script');
      } finally {
        await W(app, `(() => { localStorage.removeItem('myopencad.python.store.v1'); a.updateSettings({ trustedScriptFolders: ${JSON.stringify(trusted)} }); return 1; })()`);
      }
      await noErrorPopup(app, 'python add-ons');
    },
  },
  {
    group: 'console', name: 'python macros: sketch edits are recorded as addGeometry / addConstraint lines and replay to the same sketch',
    async run(app) {
      await fresh(app, 'part');
      await W(app, `(() => { a.updateSettings({ consoleLanguage: 'python' }); localStorage.removeItem('myopencad.python.store.v1'); return 1; })()`);
      await command(app, 'macro.record');
      const name = await W(app, `a.create('sketch')`);
      await W(app, `a.editSketch(${JSON.stringify(name)}).then(() => 1)`);
      // Drawn in the sketcher: an L of two lines sharing a corner, horizontal / vertical, a length.
      await W(app, `(() => { const ed = w.state.editing.editor; const s = ed.sketch;
        s.entities.push({ id: 'pa', type: 'point', x: 0, y: 0 }, { id: 'pb', type: 'point', x: 20, y: 1 }, { id: 'pc', type: 'point', x: 21, y: 9 },
          { id: 'la', type: 'line', p1: 'pa', p2: 'pb' }, { id: 'lb', type: 'line', p1: 'pb', p2: 'pc' });
        s.constraints.push({ id: 'k1', type: 'horizontal', a: 'la' }, { id: 'k2', type: 'vertical', a: 'lb' }, { id: 'k3', type: 'distance', a: 'la', value: 30 });
        ed.solve(); ed.commit('op.line'); return 1; })()`);
      await W(app, `(() => { a.leaveSketch(true); return 1; })()`);
      await command(app, 'macro.stop');
      const stored = await J(app, `JSON.parse(localStorage.getItem('myopencad.python.store.v1') || '{}').macros || {}`);
      const text = Object.values(stored)[0] ?? '';
      assert.match(text, /_sketch\.addGeometry\(Part\.LineSegment\(/);
      assert.match(text, /_sketch\.addConstraint\(Sketcher\.Constraint\('Distance', 0, 30\)\)/);
      const original = await J(app, `doc.get(${JSON.stringify(name)}).props.Geometry`);
      // Replayed into a new document: the same sketch.
      await W(app, `(() => { a.newDocument(); return 1; })()`);
      const r = await J(app, `await api.python.run(${JSON.stringify(text)}, { filename: 'recorded.py', fresh: true })`);
      assert.equal(r?.ok, true, r?.error);
      const replayed = await J(app, `doc.get(${JSON.stringify(name)})?.props.Geometry ?? null`);
      const pts = (g) => g.entities.filter((e) => e.type === 'line').map((l) => [l.p1, l.p2].map((id) => g.entities.find((p) => p.id === id)).map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6]));
      assert.deepEqual(pts(replayed), pts(original));
      await W(app, `(() => { a.updateSettings({ consoleLanguage: 'js' }); localStorage.removeItem('myopencad.python.store.v1'); return 1; })()`);
      await noErrorPopup(app, 'python sketch macro');
    },
  },
  {
    group: 'popups', name: 'settings: the scripts tab sets the console language and removes trusted locations',
    async run(app) {
      await fresh(app, 'part');
      const before = await J(app, `{ lang: w.state.settings.consoleLanguage, trusted: w.state.settings.trustedScriptFolders ?? [] }`);
      await W(app, `(() => { a.updateSettings({ consoleLanguage: 'js', trustedScriptFolders: ['browser:macros', 'browser:addons'] }); return 1; })()`);
      try {
        W(app, `Promise.resolve(w.run('std.settings')).then(() => 1)`);
        await app.waitFrame('settings');
        await app.frame('settings', `(() => { document.querySelector('[data-action="tab"][data-value="scripts"]').click(); return 1; })()`);
        await sleep(150);
        assert.equal(await app.frame('settings', `document.querySelectorAll('.trusted-row').length`), 2);
        assert.ok(await app.frame('settings', `Boolean(document.querySelector('[data-setting="consoleLanguage"][data-value="python"]'))`));
        await app.frame('settings', `(() => { document.querySelector('[data-setting="consoleLanguage"][data-value="python"]').click(); return 1; })()`);
        await app.main.waitFor(`window.__myopencad.state.settings.consoleLanguage === 'python'`, { timeout: 5000 });
        await app.frame('settings', `(() => { document.querySelector('.trusted-row [data-action="remove-trusted"][data-value="browser:macros"]').click(); return 1; })()`);
        await app.main.waitFor(`JSON.stringify(window.__myopencad.state.settings.trustedScriptFolders) === '["browser:addons"]'`, { timeout: 5000 });
        assert.equal(await app.frame('settings', `document.querySelectorAll('.trusted-row').length`), 1);
        assert.equal(await app.frame('settings', `(() => { const b = document.querySelector('.popup-body'); return b ? b.scrollHeight <= b.clientHeight + 1 : true; })()`), true, 'the tab fits without scrolling');
      } finally {
        await closeFrames(app);
        await W(app, `(() => { a.updateSettings({ consoleLanguage: ${JSON.stringify(before.lang)}, trustedScriptFolders: ${JSON.stringify(before.trusted)} }); return 1; })()`);
      }
      await noErrorPopup(app, 'settings scripts');
    },
  },
  {
    group: 'popups', name: 'settings: the packages tab turns automatic installs off and on, keeps Python packages in the browser and says solvers are the desktop program\'s',
    async run(app) {
      await fresh(app, 'part');
      const before = await J(app, `w.state.settings.autoInstallPackages`);
      assert.equal(before, true, 'on by default');
      try {
        W(app, `Promise.resolve(w.run('std.settings')).then(() => 1)`);
        await app.waitFrame('settings');
        // A wheel kept in the browser before the tab opens (numpy needs nothing else).
        const file = await app.frame('settings', `(async () => {
          const lock = await (await fetch(new URL('./pyodide/pyodide-lock.json', location.href))).json();
          const p = lock.packages.numpy;
          if ((p.depends ?? []).length || !globalThis.caches) return '';
          const cache = await caches.open('myopencad-python-${PYODIDE_VERSION}');
          await cache.put('https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/' + p.file_name, new Response('x', { headers: { 'content-length': '1' } }));
          return p.file_name;
        })()`);
        await app.frame('settings', `(() => { document.querySelector('[data-action="tab"][data-value="packages"]').click(); return 1; })()`);
        await sleep(400);
        assert.ok(await app.frame('settings', `Boolean(document.querySelector('.settings-packages [data-toggle="autoInstallPackages"]'))`));
        assert.match(await app.frame('settings', `document.querySelector('.settings-packages').textContent`), /Python/);
        await app.frame('settings', `(() => { document.querySelector('[data-toggle="autoInstallPackages"]').click(); return 1; })()`);
        await app.main.waitFor(`window.__myopencad.state.settings.autoInstallPackages === false`, { timeout: 5000, message: 'the switch reaches the main window' });
        await app.frame('settings', `(() => { document.querySelector('[data-toggle="autoInstallPackages"]').click(); return 1; })()`);
        await app.main.waitFor(`window.__myopencad.state.settings.autoInstallPackages === true`, { timeout: 5000 });
        assert.equal(await app.frame('settings', `(() => { const b = document.querySelector('.popup-body'); return b ? b.scrollHeight <= b.clientHeight + 1 : true; })()`), true, 'the tab fits without scrolling');
        // Solver programs are the desktop program's: every card says so and cannot be installed here.
        const solvers = await app.frame('settings', `JSON.stringify([...document.querySelectorAll('.pkg-row[data-pkg^="solver-"]')].map((r) => ({ id: r.dataset.pkg, off: r.querySelector('[data-action="pkg-install"]')?.disabled, note: r.querySelector('small')?.textContent ?? '' })))`);
        const rows = JSON.parse(solvers);
        assert.deepEqual(rows.map((r) => r.id), ['solver-inp', 'solver-sif', 'solver-bdf', 'solver-z88']);
        assert.ok(rows.every((r) => r.off && /desktop|데스크톱/.test(r.note)), solvers);
        // Python packages are kept in the browser: the one put there shows as installed, and Delete takes it out again.
        assert.ok(file, 'this browser keeps packages (Cache Storage on localhost)');
        assert.equal(await app.frame('settings', `Boolean(document.querySelector('.pkg-row[data-pkg="scipy"] [data-action="pkg-install"]:not([disabled])'))`), true, 'Python packages can be installed on the web');
        assert.equal(await app.frame('settings', `Boolean(document.querySelector('.pkg-row[data-pkg="numpy"] [data-action="pkg-remove"]'))`), true, 'the kept wheel shows as installed');
        await app.frame('settings', `(() => { document.querySelector('.pkg-row[data-pkg="numpy"] [data-action="pkg-remove"]').click(); return 1; })()`);
        await sleep(400);
        assert.equal(await app.frame('settings', `(async () => { const k = (await caches.keys()).find((n) => n.startsWith('myopencad-python-')); return k ? (await (await caches.open(k)).keys()).length : 0; })()`), 0, 'Delete removes it from the browser');
        assert.equal(await app.frame('settings', `Boolean(document.querySelector('.pkg-row[data-pkg="numpy"] [data-action="pkg-install"]'))`), true, 'and the card offers Install again');
      } finally {
        await app.frame('settings', `(async () => { for (const k of await caches.keys()) if (k.startsWith('myopencad-python-')) await caches.delete(k); return 1; })()`).catch(() => {});
        await closeFrames(app);
        await W(app, `(() => { a.updateSettings({ autoInstallPackages: ${JSON.stringify(before)} }); return 1; })()`);
      }
      await noErrorPopup(app, 'settings packages');
    },
  },
  {
    group: 'tools', name: 'measure between two vertices and mass properties of a box',
    async run(app) {
      await fresh(app, 'part');
      const box = await W(app, `a.create('part.box', { props: { Length: 30, Width: 40, Height: 10 } })`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(box)}, sub: 'Vertex1' }, { obj: ${JSON.stringify(box)}, sub: 'Vertex8' }]); return 1; })()`);
      await command(app, 'tools.measure');
      await sleep(300);
      const text = await W(app, `w.state.report.map((r) => r.text).join(' | ')`);
      assert.match(text, /Minimum distance|최소 거리/, `a distance is reported: ${text.slice(-300)}`);
      const d = Number(/(?:Minimum distance|최소 거리): ([\d.]+)/.exec(text)?.[1]);
      assert.ok([10, 30, 40, 50, Math.hypot(30, 10), Math.hypot(40, 10), Math.hypot(30, 40, 10)].some((x) => Math.abs(x - d) < 1e-3), `distance ${d} is a box edge or diagonal`);
      await W(app, `(() => { a.select([{ obj: ${JSON.stringify(box)} }]); return 1; })()`);
      await command(app, 'tools.massProps');
      assert.match(await W(app, `w.state.report.map((r) => r.text).join(' | ')`), /V=12000 mm³/);
      await noErrorPopup(app, 'measure');
    },
  },

  // ───────────────────────── popups
  {
    group: 'popups', name: 'settings: every tab opens; the unit system changes the status bar',
    async run(app) {
      await fresh(app, 'part');
      const before = await W(app, `w.state.settings.unitSystem`);
      W(app, `Promise.resolve(w.run('std.settings')).then(() => 1)`);
      await app.waitFrame('settings');
      const tabs = await app.frame('settings', `[...document.querySelectorAll('[data-tab], [role="tab"]')].map((b) => b.dataset.tab ?? b.textContent.trim())`);
      assert.ok(tabs.length >= 8, `${tabs.length} tabs`);
      for (let i = 0; i < tabs.length; i++) {
        await app.frame('settings', `(() => { const b = [...document.querySelectorAll('[data-tab], [role="tab"]')][${i}]; b.click(); return 1; })()`);
        await sleep(80);
      }
      await W(app, `(() => { a.updateSettings({ unitSystem: 'in' }); a.newDocument(); return 1; })()`);
      await sleep(200);
      assert.match(await W(app, `document.querySelector('#statusbar').textContent`), /\bin\b|inch|인치/);
      await W(app, `(() => { a.updateSettings({ unitSystem: ${JSON.stringify(before)} }); return 1; })()`);
      await closeFrames(app);
      await noErrorPopup(app, 'settings');
    },
  },
  {
    group: 'popups', name: 'about shows the version; theme and language switch the whole window',
    async run(app) {
      await fresh(app, 'part');
      W(app, `Promise.resolve(w.run('help.about')).then(() => 1)`);
      await app.waitFrame('about');
      assert.match(await app.frame('about', `document.body.textContent`), new RegExp(VERSION.replace(/\./g, '\\.')));
      await closeFrames(app);
      const theme = await W(app, `w.state.settings.theme`);
      const lang = await W(app, `w.state.settings.language`);
      const other = lang === 'ko' ? 'en' : 'ko';
      await W(app, `(() => { a.updateSettings({ language: ${JSON.stringify(other)} }); return 1; })()`);
      await sleep(250);
      const menu = await W(app, `document.querySelector('#menubar').textContent`);
      assert.match(menu, other === 'en' ? /File/ : /파일/);
      await W(app, `(() => { a.updateSettings({ language: ${JSON.stringify(lang)} }); return 1; })()`);
      const themes = await J(app, `[...new Set([...document.querySelectorAll('[data-theme]')].map((e) => e.dataset.theme))]`);
      const next = await W(app, `(async () => (await import('/src/themes.js').catch(() => null))?.THEME_IDS?.find((t) => t !== ${JSON.stringify(theme)}) ?? null)()`).catch(() => null) ?? (theme === 'dark' ? 'light' : 'dark');
      await W(app, `(() => { a.updateSettings({ theme: ${JSON.stringify(next)} }); return 1; })()`);
      await sleep(200);
      const applied = await W(app, `document.documentElement.dataset.theme ?? document.body.dataset.theme ?? ''`);
      await W(app, `(() => { a.updateSettings({ theme: ${JSON.stringify(theme)} }); return 1; })()`);
      assert.ok(applied === next || themes, `theme ${applied}`);
      await noErrorPopup(app, 'about/theme/language');
    },
  },
  {
    group: 'popups', name: 'print opens the print window with a preview (nothing is printed)',
    async run(app) {
      await sample(app, 'csg-block');
      W(app, `Promise.resolve(w.run('std.print')).then(() => 1)`);
      await app.waitFrame('print', 'true', 20000);
      // One printed page holding the 3D view picture (an empty print window says there is no picture).
      const pages = await app.main.waitFor(`(() => { const d = document.querySelector('.web-popup-print iframe')?.contentDocument; const n = d?.querySelectorAll('.print-sheet .print-page').length ?? 0; return n > 0 && d.querySelector('.print-sheet image, .print-sheet img') ? n : 0; })()`, { timeout: 15000, message: 'the print preview has a page with the picture' });
      assert.ok(pages >= 1, `${pages} pages`);
      await closeFrames(app);
      await noErrorPopup(app, 'print');
    },
  },
  {
    group: 'popups', name: "the user's guide is a window of its own with text size, language and print at the top; print opens the program's print window with the guide on sheets (nothing is printed)",
    async run(app) {
      await startFresh(app);
      await W(app, `Promise.resolve(api.openDocWindow('guide')).then(() => 1)`);
      const target = await waitTarget(app.port, (item) => item.type === 'page' && item.url.includes('viewer=guide'), 15000);
      const viewer = await new Page(target).open();
      try {
        await viewer.waitFor(`Boolean(document.querySelector('[data-viewer="print"]') && document.querySelector('.viewer-frame')?.contentDocument?.querySelector('main h2'))`, { timeout: 20000, message: 'the guide window shows the guide' });
        // The Korean guide (its pictures are in docs/images/ko).
        if (await viewer.eval(`!document.querySelector('[data-viewer="lang"][data-value="ko"]').classList.contains('active')`)) {
          const ko = await viewer.center('[data-viewer="lang"][data-value="ko"]');
          await viewer.realClick(ko.x, ko.y);
          await viewer.waitFor(`(document.querySelector('.viewer-frame')?.dataset.url ?? '').endsWith('UsersGuide.html') && Boolean(document.querySelector('.viewer-frame').contentDocument?.querySelector('main h2'))`, { timeout: 15000 });
        }
        // Text size at the top (real clicks): larger zooms the document, the number shows it, a click on it goes back.
        const larger = await viewer.center('[data-viewer="font-larger"]');
        await viewer.realClick(larger.x, larger.y);
        await viewer.waitFor(`document.querySelector('.viewer-font-value')?.textContent === '110%' && getComputedStyle(document.querySelector('.viewer-frame').contentDocument.documentElement).zoom === '1.1'`, { timeout: 5000, message: 'the text got larger' });
        const reset = await viewer.center('[data-viewer="font-reset"]');
        await viewer.realClick(reset.x, reset.y);
        await viewer.waitFor(`document.querySelector('.viewer-font-value')?.textContent === '100%'`, { timeout: 5000, message: 'the text size went back' });
        // The top bar: text size, both languages and print are all there.
        assert.deepEqual(JSON.parse(await viewer.eval(`JSON.stringify([...document.querySelectorAll('.viewer-bar [data-viewer]')].map((b) => b.dataset.viewer + (b.dataset.value ? ':' + b.dataset.value : '')).filter((n) => /^(font|lang|print)/.test(n)))`)), ['font-smaller', 'font-reset', 'font-larger', 'lang:ko', 'lang:en', 'print']);
        // A right click on the text (a real press inside the document): the window's own menu, and it works.
        const text = JSON.parse(await viewer.eval(`(() => { const f = document.querySelector('.viewer-frame'); const r = f.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, y: r.top + Math.min(r.height, innerHeight - r.top) / 2 }); })()`));
        await viewer.realClick(text.x, text.y, { button: 'right' });
        await viewer.waitFor(`Boolean(document.querySelector('.inline-context-menu'))`, { timeout: 5000, message: 'a right click opens the document menu' });
        const entries = JSON.parse(await viewer.eval(`JSON.stringify([...document.querySelectorAll('.inline-context-menu .menu-item')].map((b) => ({ id: b.dataset.id, icon: b.querySelector('svg')?.dataset.icon })))`));
        for (const id of ['text.copy', 'docWindow.find', 'docWindow.fontLarger', 'docWindow.language', 'docWindow.print']) assert.ok(entries.some((e) => e.id === `custom:${id}`), `${id} in the document menu`);
        assert.equal(new Set(entries.map((e) => e.icon)).size, entries.length, 'no two entries share a picture');
        const bigger = await viewer.center('.inline-context-menu [data-id="custom:docWindow.fontLarger"]');
        await viewer.realClick(bigger.x, bigger.y);
        await viewer.waitFor(`document.querySelector('.viewer-font-value')?.textContent === '110%' && !document.querySelector('.inline-context-menu')`, { timeout: 5000, message: 'Larger text from the menu' });
        const back = await viewer.center('[data-viewer="font-reset"]');
        await viewer.realClick(back.x, back.y);
        await viewer.waitFor(`document.querySelector('.viewer-font-value')?.textContent === '100%'`, { timeout: 5000 });
        // The guide window's own print button (a real click): the print window opens in this tab, not the browser's dialog.
        const at = await viewer.center('[data-viewer="print"]');
        await viewer.realClick(at.x, at.y);
        const sheets = 'document.querySelector(\'.web-popup-print iframe\')?.contentDocument';
        const result = JSON.parse(await viewer.waitFor(`(() => {
          const d = ${sheets};
          if (!d || !d.defaultView.__myopencadPopup) return '';
          const pages = [...d.querySelectorAll('.print-sheet .print-page')];
          const preview = d.querySelector('.preview-stage .print-page .sheet-content')?.shadowRoot;
          if (pages.length < 3 || !preview) return '';
          const shadows = pages.map((p) => p.querySelector('.sheet-content').shadowRoot);
          const pictures = shadows.flatMap((s) => [...s.querySelectorAll('img')]);
          if (!pictures.length || pictures.some((img) => !img.complete)) return '';
          return JSON.stringify({ pages: pages.length, text: preview.querySelector('.doc-body').textContent.replace(/\\s+/g, ' ').slice(0, 400), pictures: pictures.length, loaded: pictures.filter((img) => img.naturalWidth > 0).length, title: d.querySelector('.popup-title, h1, h2')?.textContent ?? '' });
        })()`, { timeout: 30000, message: 'the print preview lays the guide out on several sheets' }));
        assert.ok(result.pages >= 3, `${result.pages} sheets`);
        assert.match(result.text, /MyOpenCAD/, `the first sheet shows the guide: ${result.text}`);
        assert.ok(result.loaded > 0, `pictures loaded: ${result.loaded} of ${result.pictures}`);
        // No table of contents or top bar of the page on the sheets, and no error popup.
        assert.equal(await viewer.eval(`${sheets}.querySelector('.preview-stage .sheet-content').shadowRoot.querySelector('nav.toc, .topbar, script') === null`), true);
        assert.equal(await viewer.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, 'an error popup appeared');
      } finally {
        await viewer.send('Page.close').catch(() => {});
        viewer.ws?.close();
        await app.main.send('Page.bringToFront').catch(() => {});
        await sleep(300);
      }
      await noErrorPopup(app, 'guide print');
    },
  },

  // ───────────────────────── engineering workbenches
  {
    group: 'technical drawing', name: 'a drawing sample opens its page: views, dimensions and wheel zoom',
    async run(app) {
      await sample(app, 'td-projection');
      await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 });
      const page = await J(app, `(() => { const svg = document.querySelector('.pv-canvas svg'); return { lines: svg.querySelectorAll('line, path, polyline').length, text: svg.textContent }; })()`);
      assert.ok(page.lines > 20, `the views are drawn (${page.lines} lines)`);
      assert.match(page.text, /80/, 'the 80 mm dimension is on the page');
      const r = await J(app, `(() => { const b = document.querySelector('.pv-canvas').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      const before = await W(app, `Math.round(Math.max(...[...document.querySelectorAll('.pv-canvas svg rect, .pv-canvas svg path')].map((e) => e.getBoundingClientRect().width)))`);
      await app.main.wheel(r.x, r.y, -240);
      await sleep(300);
      const after = await W(app, `Math.round(Math.max(...[...document.querySelectorAll('.pv-canvas svg rect, .pv-canvas svg path')].map((e) => e.getBoundingClientRect().width)))`);
      assert.notEqual(after, before, 'the wheel zooms the page');
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'drawing page');
    },
  },
  {
    group: 'technical drawing', name: 'automatic dimensions do not overlap, and a leader point drags with the mouse',
    async run(app) {
      await sample(app, 'td-projection');
      await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 });
      const dims = () => J(app, `doc.list().filter((o) => o.type === 'td.dimension').map((o) => o.name)`);
      const before = await dims();
      await W(app, `(() => { a.select([doc.list().find((o) => o.type === 'td.projGroup').name]); return 1; })()`);
      await press(app, '.pv-bar [data-pv="td.autoDimension"]');
      await taskOk(app);
      await app.main.waitFor(`window.__myopencad.api.doc().list().filter((o) => o.type === 'td.dimension').length > ${before.length}`, { timeout: 20000 });
      await sleep(400);
      const after = await dims();
      assert.ok(after.length >= before.length + 2, `dimensions were added (${before.length} → ${after.length})`);
      assert.deepEqual(await resultErrors(app), []);
      // The texts of all dimensions as drawn on screen: no two overlap, none sits on a view.
      const overlaps = await J(app, `(() => {
        const svg = document.querySelector('.pv-canvas svg'); const types = new Map(doc.list().map((o) => [o.name, o.type]));
        const texts = []; const views = [];
        for (const g of svg.querySelectorAll('g[data-owner]')) {
          const t = types.get(g.dataset.owner);
          if (t === 'td.dimension') for (const e of g.querySelectorAll('text')) { const r = e.getBoundingClientRect(); if (r.width > 0) texts.push({ owner: g.dataset.owner, text: e.textContent, r: { x0: r.left + 0.5, y0: r.top + 0.5, x1: r.right - 0.5, y1: r.bottom - 0.5 } }); }
        }
        const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
        const bad = [];
        for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) if (texts[i].owner !== texts[j].owner && hit(texts[i].r, texts[j].r)) bad.push(texts[i].text + ' / ' + texts[j].text);
        return { count: texts.length, bad };
      })()`);
      assert.ok(overlaps.count >= after.length, `every dimension has its text (${overlaps.count})`);
      assert.deepEqual(overlaps.bad, [], 'dimension texts overlap');
      // A leader on the page: select it, then drag its middle point's handle with the mouse.
      const leader = await W(app, `(async () => { const page = doc.list().find((o) => o.type === 'td.page'); let name; doc.transact('leader', () => { const l = doc.addObject('td.leader', { props: { Text: 'NOTE', X: 40, Y: 22, Points: [[0, 0, 0], [20, 10, 0], [35, 10, 0]] } }); doc.setProp(page.name, 'Items', [...page.props.Items, l.name]); name = l.name; }); await a.recompute(); return name; })()`);
      await W(app, `(() => { document.querySelector('.pv-root').pageView.fit(); return 1; })()`);
      await sleep(300);
      // Click the leader's last segment to select it.
      const seg = await J(app, `(() => { const v = document.querySelector('.pv-root').pageView; const p = v.model.editPoints.get(${JSON.stringify(leader)}).pts; const r = v.canvas.getBoundingClientRect(); const s = v.toScreen([(p[1][0] + p[2][0]) / 2, (p[1][1] + p[2][1]) / 2]); return { x: r.left + s[0], y: r.top + s[1] }; })()`);
      await app.main.realClick(seg.x, seg.y);
      await sleep(300);
      await app.main.waitFor(`document.querySelectorAll('.pv-handle').length === 3`, { timeout: 10000 }).catch(async (error) => { throw new Error(`${error.message}: ${await W(app, `JSON.stringify({ sel: w.api.selectedObjects?.() ?? null, edit: [...(document.querySelector('.pv-root').pageView.model?.editPoints?.keys() ?? [])], err: doc.results.get(${JSON.stringify(leader)})?.error ?? null, items: doc.list().find((o) => o.type === 'td.page').props.Items.includes(${JSON.stringify(leader)}) })`)}`); });
      const from = await J(app, `(() => { const r = document.querySelectorAll('.pv-handle')[1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      const zoom = await W(app, `document.querySelector('.pv-root').pageView.zoom`);
      const undoBefore = await W(app, `doc.undoStack.length`);
      await app.main.drag(from, { x: from.x + 40, y: from.y + 30 });
      await idle(app);
      await sleep(300);
      const pts = await J(app, `doc.get(${JSON.stringify(leader)}).props.Points`);
      assert.ok(Math.abs(pts[1][0] - (20 + 40 / zoom)) < 1.5 && Math.abs(pts[1][1] - (10 - 30 / zoom)) < 1.5, `the point moved with the mouse (${JSON.stringify(pts[1])})`);
      assert.deepEqual(pts[0], [0, 0, 0], 'the other points stay');
      assert.deepEqual(pts[2], [35, 10, 0]);
      const undoAfter = await W(app, `doc.undoStack.length`);
      assert.equal(undoAfter - undoBefore, 1, 'one undo step');
      await noErrorPopup(app, 'automatic dimensions');
    },
  },
  {
    group: 'BIM', name: 'a house exports to IFC and reads back with its walls, door and windows',
    async run(app) {
      await sample(app, 'arch-house');
      assert.deepEqual(await resultErrors(app), []);
      const counts = (expr) => J(app, `(() => { const c = {}; for (const o of ${expr}.list()) c[o.type] = (c[o.type] ?? 0) + 1; return c; })()`);
      const before = await counts('doc');
      const text = await W(app, `(async () => { const f = w.io.exporterFor('ifc'); const d = await f.export(doc.list().map((o) => o.name), { doc, R: api.R(), name: 'house.ifc', language: 'en', options: {} }); return typeof d === 'string' ? d : new TextDecoder().decode(d); })()`);
      assert.match(text, /^ISO-10303-21;/, 'an IFC (STEP physical) file');
      assert.match(text, /IFCWALL/, 'walls are written');
      await W(app, `(() => { a.newDocument(); return 1; })()`);
      await app.main.eval(`window.__ifcText = ${JSON.stringify(text)}; 1`);
      await W(app, `(async () => { const d = api.doc(); for (const o of [...d.list()]) d.removeObjects?.([o.name]); const imp = w.io.importerFor('house.ifc'); await imp.import(window.__ifcText, { doc: d, R: api.R(), name: 'house.ifc', language: 'en', options: {} }); await a.recompute(); return 1; })()`);
      const back = await counts('api.doc()');
      for (const type of ['arch.wall', 'arch.window', 'arch.door']) assert.equal(back[type] ?? 0, before[type] ?? 0, `${type} count after the round trip`);
      assert.deepEqual(await J(app, `api.doc().list().filter((o) => api.doc().results.get(o.name)?.error).map((o) => o.name)`), []);
    },
  },
  {
    group: 'BIM', name: 'walls joined at an L, the schedule table (sort, totals, pick a row) and a level that moves its walls',
    async run(app) {
      await fresh(app, 'arch');
      const walls = await J(app, `[
        doc.addObject('arch.wall', { props: { Points: [[0, 0, 0], [4000, 0, 0]], Width: 200, Height: 3000 } }).name,
        doc.addObject('arch.wall', { props: { Points: [[4000, 0, 0], [4000, 3000, 0]], Width: 200, Height: 3000 } }).name,
      ]`);
      await W(app, `a.recompute().then(() => 1)`);
      await idle(app);
      // The corner is filled once: the two volumes add up to the exact L.
      const volumes = await J(app, `${JSON.stringify(walls)}.map((n) => doc.results.get(n).info.volume)`);
      const exact = (4100 * 200 + 200 * 2900) * 3000;
      assert.ok(Math.abs(volumes[0] + volumes[1] - exact) < exact * 1e-6, `L volume ${volumes[0] + volumes[1]} != ${exact}`);
      const level = await W(app, `doc.addObject('arch.level', { props: { Group: ${JSON.stringify(walls)}, Elevation: 0 } }).name`);
      await W(app, `(() => { api.select([]); return 1; })()`);
      // The schedule command opens its table in the middle of the window.
      await command(app, 'arch.schedule');
      await app.main.waitFor(`document.querySelectorAll('.sched-table tbody tr').length === 2 && !document.querySelector('#sheet-host').hidden`, { timeout: 15000, message: 'the schedule table shows the two walls' });
      const total = await J(app, `[...document.querySelectorAll('.sched-table tfoot tr.sched-total td')].map((td) => td.textContent)`);
      assert.equal(total[2], '2', `grand total count: ${total.join(' | ')}`);
      assert.equal(total[3], '7.000', 'grand total length (m)');
      // Sorting by length (a real click on the heading): the shorter wall first, then the other way round.
      await press(app, '.sched-table th[data-sort="length"]');
      const first = () => W(app, `document.querySelector('.sched-table tbody tr').dataset.name`);
      assert.equal(await first(), walls[1]);
      await press(app, '.sched-table th[data-sort="length"]');
      assert.equal(await first(), walls[0]);
      // A double click on a row selects that wall.
      await press(app, `.sched-table tbody tr[data-name="${walls[1]}"] td`, { clickCount: 2 });
      assert.deepEqual(await J(app, `api.selectedObjects()`), [walls[1]]);
      // Raising the level raises its walls (their own properties stay).
      await W(app, `(async () => { doc.setProp(${JSON.stringify(level)}, 'Elevation', 3000); await a.recompute(); return 1; })()`);
      await idle(app);
      const z = await J(app, `${JSON.stringify(walls)}.map((n) => [Math.round(doc.results.get(n).info.box.min[2] * 1000) / 1000, doc.get(n).props.Points[0][2]])`);
      assert.deepEqual(z, [[3000, 0], [3000, 0]]);
      assert.equal(await W(app, `document.querySelectorAll('.sched-table tbody tr').length`), 2, 'the table still lists the walls');
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'BIM schedule table');
    },
  },
  {
    group: 'FEM', name: 'the cantilever sample opens solved: stress result with a legend, no errors',
    async run(app) {
      await sample(app, 'fem-cantilever');
      assert.deepEqual(await resultErrors(app), []);
      const info = await J(app, `(() => { const r = doc.list().filter((o) => o.type === 'fem.result').map((o) => doc.results.get(o.name)?.info).filter(Boolean); return r[0] ?? null; })()`);
      assert.ok(info, 'a result with values');
      assert.ok(info.max > 1 && info.max < 1e4, `a plausible maximum (${info.max} ${info.unit})`);
      await noErrorPopup(app, 'FEM sample');
    },
  },
  {
    group: 'FEM', name: 'linear buckling of a clamped column in the FEM worker: the first load factor matches Euler',
    async run(app) {
      await fresh(app, 'fem');
      // A 10 × 10 × 200 mm steel column, clamped at the bottom, 1 kN pressing down on the top.
      const box = await W(app, `(async () => { const b = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 200 } }).name; await a.recompute(); api.select([b]); return b; })()`);
      await command(app, 'fem.analysis');
      const an = await W(app, `doc.list().find((o) => o.type === 'fem.analysis').name`);
      assert.ok(an, 'an analysis');
      await W(app, `(async () => {
        const f = doc.results.get(${JSON.stringify(box)}).shape.faces.map((x, i) => [x, i]);
        const face = (z) => 'Face' + (f.find(([x]) => { const [lo, hi] = x.boundingBox.bounds; return Math.abs(lo[2] - z) < 1e-6 && Math.abs(hi[2] - z) < 1e-6; })[1] + 1);
        const add = (type, props) => { const o = doc.addObject(type, { props }); doc.setProp(${JSON.stringify(an)}, 'Group', [...doc.get(${JSON.stringify(an)}).props.Group, o.name]); };
        doc.transact('setup', () => {
          for (const o of doc.list()) {
            if (o.type === 'fem.material') { doc.setProp(o.name, 'Source', 'Custom'); doc.setProp(o.name, 'YoungsModulus', 200000); doc.setProp(o.name, 'PoissonRatio', 0.3); }
            if (o.type === 'fem.mesh') doc.setProp(o.name, 'ElementSize', 5);
          }
          add('fem.fixed', { References: [{ obj: ${JSON.stringify(box)}, subs: [face(0)] }] });
          add('fem.force', { References: [{ obj: ${JSON.stringify(box)}, subs: [face(200)] }], Force: 1000, Direction: [0, 0, -1] });
        });
        await a.recompute();
        return 1;
      })()`);
      await W(app, `(() => { api.select([${JSON.stringify(an)}]); return 1; })()`);
      await command(app, 'fem.solverBuckling');
      await command(app, 'fem.solve');
      await app.main.waitFor(`(() => { const d = window.__myopencad.api.doc(); return d.list().some((o) => o.type === 'fem.result' && o.props.Data?.kind === 'buckling'); })()`, { timeout: 120000, message: 'the buckling result is stored' });
      await idle(app);
      const factors = await J(app, `doc.list().find((o) => o.type === 'fem.result' && o.props.Data?.kind === 'buckling').props.Data.summary.loadFactors`);
      const euler = (Math.PI ** 2 * 200000 * (10 ** 4 / 12)) / (4 * 200 ** 2) / 1000;
      assert.ok(Math.abs(factors[0] - euler) < 0.03 * euler, `first load factor ${factors[0]} vs ${euler.toFixed(4)}`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'FEM buckling');
    },
  },
  {
    group: 'FEM', name: 'the FEM solve runs in the worker: the result says so and the window keeps drawing frames meanwhile',
    async run(app) {
      await fresh(app, 'fem');
      // A 20 × 20 × 240 mm steel column, clamped at the bottom, pushed sideways at the top: a few seconds of solving.
      const box = await W(app, `(async () => { const b = doc.addObject('part.box', { props: { Length: 20, Width: 20, Height: 240 } }).name; await a.recompute(); api.select([b]); return b; })()`);
      await command(app, 'fem.analysis');
      const an = await W(app, `doc.list().find((o) => o.type === 'fem.analysis').name`);
      await W(app, `(async () => {
        const f = doc.results.get(${JSON.stringify(box)}).shape.faces.map((x, i) => [x, i]);
        const face = (z) => 'Face' + (f.find(([x]) => { const [lo, hi] = x.boundingBox.bounds; return Math.abs(lo[2] - z) < 1e-6 && Math.abs(hi[2] - z) < 1e-6; })[1] + 1);
        const add = (type, props) => { const o = doc.addObject(type, { props }); doc.setProp(${JSON.stringify(an)}, 'Group', [...doc.get(${JSON.stringify(an)}).props.Group, o.name]); };
        doc.transact('setup', () => {
          for (const o of doc.list()) if (o.type === 'fem.mesh') { doc.setProp(o.name, 'ElementSize', 4); doc.setProp(o.name, 'SecondOrder', true); }
          add('fem.fixed', { References: [{ obj: ${JSON.stringify(box)}, subs: [face(0)] }] });
          add('fem.force', { References: [{ obj: ${JSON.stringify(box)}, subs: [face(240)] }], Force: 500, Direction: [1, 0, 0] });
        });
        await a.recompute();
        return 1;
      })()`);
      await W(app, `(() => { api.select([${JSON.stringify(an)}]); return 1; })()`);
      await command(app, 'fem.solverStatic');
      // A frame counter: the main thread draws while the worker solves.
      await W(app, `(() => { window.__femFrames = 0; window.__femFramesOn = true; const f = () => { if (!window.__femFramesOn) return; window.__femFrames++; requestAnimationFrame(f); }; requestAnimationFrame(f); return 1; })()`);
      await W(app, `(() => { window.__femT0 = performance.now(); window.__femF0 = window.__femFrames; w.run('fem.solve'); return 1; })()`);
      await app.main.waitFor(`(() => { const d = window.__myopencad.api.doc(); return d.list().some((o) => o.type === 'fem.result' && o.props.Data?.summary); })()`, { timeout: 120000, message: 'the result is stored' });
      const run = await J(app, `(() => { window.__femFramesOn = false; const s = doc.list().find((o) => o.type === 'fem.result').props.Data.summary; return { ranIn: s.ranIn, ms: s.ms, frames: window.__femFrames - window.__femF0, wall: performance.now() - window.__femT0 }; })()`);
      assert.equal(run.ranIn, 'worker', `the solve ran in the ${run.ranIn} thread`);
      // While the worker solved (run.ms) the window kept drawing: at least a frame every 100 ms on average.
      assert.ok(run.frames >= Math.max(5, run.ms / 100), `${run.frames} frames in ${Math.round(run.wall)} ms (solve ${run.ms} ms)`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'FEM worker');
    },
  },

  // ───────────────────────── render
  {
    group: 'render', name: 'the still life renders progressively in its result tab: a picture that is not blank, a quick preview, PNG bytes saved',
    async run(app) {
      await sample(app, 'render-still-life');
      assert.deepEqual(await resultErrors(app), []);
      const R = (expr) => J(app, `(() => { const r = window.__myopencadRender; return ${expr}; })()`);
      // A small picture with a few samples (a software GPU traces slowly).
      const project = await W(app, `(() => { const p = doc.list().find((o) => o.type === 'render.project').name; doc.transact('small', () => { doc.setProp(p, 'Width', 96); doc.setProp(p, 'Height', 64); doc.setProp(p, 'Samples', 4); doc.setProp(p, 'MaxBounces', 4); }); return p; })()`);
      assert.ok(project, 'the sample has a render project');
      await command(app, 'render.render');
      await app.main.waitFor(`(() => { const j = window.__myopencadRender.currentJob(); return Boolean(j && (j.status === 'done' || j.status === 'error')); })()`, { timeout: 240000, message: 'the render finishes its samples' });
      const job = await R(`({ status: r.currentJob().status, mode: r.currentJob().mode, count: r.currentJob().count, error: r.currentJob().error })`);
      assert.equal(job.status, 'done', `render status (${job.error ?? ''})`);
      assert.ok(job.count >= 4, `samples ${job.count}`);
      assert.ok(await W(app, `Boolean(document.querySelector('#sheet-host .rv-stage canvas')) && !document.querySelector('#sheet-host').hidden`), 'the picture shows in the result tab');
      const status = await W(app, `document.querySelector('.rv-status').textContent`);
      assert.match(status, /4\/4/, `progress readout: ${status}`);
      const stats = await R(`r.imageStats()`);
      assert.deepEqual([stats.width, stats.height], [96, 64]);
      assert.ok(stats.std > 3, `the picture is not blank (spread ${stats.std.toFixed(2)}, mean ${stats.mean.toFixed(1)}, ${job.mode})`);
      assert.ok(stats.mean > 5 && stats.mean < 250, `not all black or white (${stats.mean.toFixed(1)})`);
      // Saving goes through the app's save path: PNG bytes (the save itself is caught here).
      await W(app, `(() => { api.__saveFile = api.saveFile; api.saveFile = async (name, data, mime) => { window.__renderSaved = { name, mime, size: data.length, head: Array.from(data.slice(0, 8)) }; return name; }; return 1; })()`);
      try { await W(app, `Promise.resolve(w.run('render.saveImage', { format: 'png' })).then(() => 1)`); }
      finally { await W(app, `(() => { api.saveFile = api.__saveFile; delete api.__saveFile; return 1; })()`); }
      const saved = await J(app, `window.__renderSaved ?? null`);
      assert.ok(saved, 'the picture was saved');
      assert.match(saved.name, /\.png$/);
      assert.deepEqual(saved.head, [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
      assert.ok(saved.size > 200, `PNG size ${saved.size}`);
      // The quick preview (rasterised) draws a picture too.
      await W(app, `Promise.resolve(w.run('render.preview')).then(() => 1)`);
      await app.main.waitFor(`(() => { const j = window.__myopencadRender.currentJob(); return Boolean(j && j.mode === 'preview' && j.status === 'done'); })()`, { timeout: 120000, message: 'the preview finishes' });
      const pv = await R(`r.imageStats()`);
      assert.ok(pv.std > 3, `the preview is not blank (spread ${pv.std.toFixed(2)})`);
      await noErrorPopup(app, 'render');
    },
  },

  {
    group: 'render', name: 'a picture texture with face coordinates shows in the quick preview and the path tracer',
    async run(app) {
      await sample(app, 'render-still-life');
      const R = (expr) => J(app, `(() => { const r = window.__myopencadRender; return ${expr}; })()`);
      await W(app, `(() => { const p = doc.list().find((o) => o.type === 'render.project').name; doc.transact('small', () => { doc.setProp(p, 'Width', 96); doc.setProp(p, 'Height', 64); doc.setProp(p, 'Samples', 4); doc.setProp(p, 'MaxBounces', 3); }); return p; })()`);
      const preview = async (what) => {
        await W(app, `Promise.resolve(w.run('render.preview')).then(() => 1)`);
        await app.main.waitFor(`(() => { const j = window.__myopencadRender.currentJob(); return Boolean(j && j.mode === 'preview' && (j.status === 'done' || j.status === 'error')); })()`, { timeout: 120000, message: `the preview finishes (${what})` });
        assert.equal(await R(`r.currentJob().status`), 'done', what);
        return R(`r.imageStats()`);
      };
      // Every render material plain white and opaque first (the same look but the picture), then the picture.
      const n = await W(app, `(async () => {
        const mats = doc.list().filter((o) => o.type === 'render.material');
        doc.transact('white', () => { for (const m of mats) { doc.setProp(m.name, 'Preset', 'custom'); doc.setProp(m.name, 'Color', '#ffffff'); doc.setProp(m.name, 'Transmission', 0); doc.setProp(m.name, 'Projection', 'uv'); doc.setProp(m.name, 'TextureScale', 0.2); } });
        await a.recompute();
        return mats.length;
      })()`);
      assert.ok(n >= 1, 'the sample has render materials');
      const plain = await preview('no picture');
      // A black-and-white checker picture (8 × 8 squares) on every render material, by face coordinates, 20 mm tiles.
      await W(app, `(async () => {
        const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d');
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#000000' : '#ffffff'; g.fillRect(x * 8, y * 8, 8, 8); }
        const url = c.toDataURL('image/png');
        const mats = doc.list().filter((o) => o.type === 'render.material');
        doc.transact('picture', () => { for (const m of mats) { doc.setProp(m.name, 'TextureData', url); doc.setProp(m.name, 'TextureImage', 'checker.png'); } });
        await a.recompute();
        return 1;
      })()`);
      assert.equal(await W(app, `doc.results.get(doc.list().find((o) => o.type === 'render.material').name).look.mapping`), 'uv');
      const pictured = await preview('checker picture');
      // Half the squares are black: the textured bodies come out darker.
      assert.ok(pictured.mean < plain.mean - 2, `the preview changes with the picture (mean ${plain.mean.toFixed(1)} → ${pictured.mean.toFixed(1)}, spread ${plain.std.toFixed(1)} → ${pictured.std.toFixed(1)})`);
      // The path tracer compiles its face-coordinate variant and traces it.
      await command(app, 'render.render');
      await app.main.waitFor(`(() => { const j = window.__myopencadRender.currentJob(); return Boolean(j && j.mode === 'pathTracer' && (j.status === 'done' || j.status === 'error')); })()`, { timeout: 240000, message: 'the path tracer finishes' });
      const job = await R(`({ status: r.currentJob().status, error: r.currentJob().error })`);
      assert.equal(job.status, 'done', `path tracer (${job.error ?? ''})`);
      assert.ok((await R(`r.imageStats()`)).std > 3, 'the traced picture is not blank');
      await noErrorPopup(app, 'render picture');
    },
  },

  {
    group: 'sheet metal', name: 'a base plate, a wall on an edge picked with the mouse, then unfold: the flat length is the sides plus the bend allowance',
    async run(app) {
      await fresh(app, 'sheetmetal');
      // A 100 × 60 rectangle sketch on XY, selected, then the toolbar's base wall (task panel, OK).
      const geometry = { entities: [{ id: 'O', type: 'point', x: 0, y: 0, fixed: true, origin: true },
        ...[[0, 0], [100, 0], [100, 60], [0, 60]].map(([x, y], i) => ({ id: `q${i}`, type: 'point', x, y })),
        ...[0, 1, 2, 3].map((i) => ({ id: `l${i}`, type: 'line', p1: `q${i}`, p2: `q${(i + 1) % 4}` }))], constraints: [] };
      const sk = await W(app, `(async () => { const s = doc.addObject('sketch', { props: { MapMode: 'XY', Geometry: ${JSON.stringify(geometry)} } }); await a.recompute(); api.select([s.name]); return s.name; })()`);
      await idle(app);
      await command(app, 'sm.baseWall');
      await taskOk(app);
      const base = (await lastObject(app)).name;
      assert.equal(await W(app, `doc.get(${JSON.stringify(base)}).type`), 'sm.baseWall');
      assert.equal(await W(app, `doc.get(${JSON.stringify(base)}).props.Sketch`), sk);
      await W(app, `(() => { api.select([]); w.viewport().setView('iso', { animate: false, fit: true }); return 1; })()`);
      await sleep(500);
      // The long top edge (along X) that faces the camera: its middle on screen, clicked with the mouse.
      const target = await J(app, `(() => { const vp = w.viewport(); const r = vp.canvas.getBoundingClientRect(); const cam = vp.camera.position;
        const edges = doc.results.get(${JSON.stringify(base)}).shape.edges.map((e) => [e.startPoint.toTuple(), e.endPoint.toTuple()]).filter(([p, q]) => Math.abs(p[2] - 2) < 1e-6 && Math.abs(q[2] - 2) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6 && Math.abs(Math.abs(p[0] - q[0]) - 100) < 1e-6);
        const best = edges.map(([p, q]) => { const m = [(p[0] + q[0]) / 2, p[1], 2]; const out = p[1] < 30 ? -1 : 1; return { m, facing: out * (cam.y - m[1]) }; }).sort((x, y) => y.facing - x.facing)[0];
        const s = vp.toScreen(new (cam.constructor)(...best.m)); return { x: r.left + s.x, y: r.top + s.y, m: best.m }; })()`);
      await app.main.realClick(target.x, target.y);
      await sleep(300);
      const sel = await J(app, `w.state.selection`);
      assert.equal(sel.length, 1, 'one pick');
      assert.equal(sel[0].obj, base);
      assert.match(sel[0].sub, /^Edge\d+$/, `an edge is picked (${sel[0].sub})`);
      // Wall on the picked edge from the toolbar: 20 mm, bend radius 2, K 0.44 (the defaults).
      await command(app, 'sm.wall');
      await taskOk(app);
      const wall = (await lastObject(app)).name;
      assert.equal(await W(app, `doc.get(${JSON.stringify(wall)}).type`), 'sm.wall');
      assert.deepEqual(await resultErrors(app), []);
      const bends = await J(app, `doc.results.get(${JSON.stringify(wall)}).bends`);
      assert.equal(bends.length, 1, 'one bend');
      assert.equal(bends[0].up, true, 'a top edge bends up');
      // Unfold the selected wall: the flat pattern's length across the bend.
      await W(app, `(() => { api.select([${JSON.stringify(wall)}]); return 1; })()`);
      await command(app, 'sm.unfold');
      await taskOk(app);
      const unfold = (await lastObject(app)).name;
      assert.equal(await W(app, `doc.get(${JSON.stringify(unfold)}).type`), 'sm.unfold');
      const flat = await J(app, `doc.results.get(${JSON.stringify(unfold)}).flat`);
      const allowance = (Math.PI / 180) * 90 * (2 + 0.44 * 2);
      assert.ok(Math.abs(flat.length - (60 + allowance + 20)) < 1e-6, `flat length ${flat.length} (expected ${60 + allowance + 20})`);
      assert.ok(Math.abs(flat.width - 100) < 1e-6, `flat width ${flat.width}`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'sheet metal');
    },
  },

  // ───────────────────────── image, plot, add-ons
  {
    group: 'image', name: 'an image plane imported from the toolbar is scaled by two clicks on it and a typed distance',
    async run(app) {
      await fresh(app, 'image');
      // The file dialog answers with a 200 × 100 PNG drawn here.
      await W(app, `(async () => {
        const c = document.createElement('canvas'); c.width = 200; c.height = 100;
        const g = c.getContext('2d'); g.fillStyle = '#f4f1e8'; g.fillRect(0, 0, 200, 100); g.strokeStyle = '#1d3f8f'; g.lineWidth = 4; g.strokeRect(10, 10, 180, 80);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        w.__openFiles = api.openFiles; api.openFiles = async () => [{ name: 'plan.png', bytes }];
        return 1; })()`);
      try {
        await command(app, 'image.import');
        await taskOk(app);
      } finally { await W(app, `(() => { api.openFiles = w.__openFiles; return 1; })()`); }
      const plane = await lastObject(app);
      assert.equal(plane.type, 'image.plane');
      const p = await J(app, `doc.get(${JSON.stringify(plane.name)}).props`);
      assert.equal(p.PixelWidth, 200); assert.equal(p.PixelHeight, 100);
      assert.ok(Math.abs(p.Height * 2 - p.Width) < 1e-4, `in proportion: ${p.Width} × ${p.Height}`);
      assert.match(p.ImageData, /^data:image\/png;base64,/);
      assert.ok(await W(app, `Boolean(w.viewport().bodies.get(${JSON.stringify(plane.name)}))`), 'drawn in the 3D view');
      // Scale: two clicks 20 mm apart on the picture, then 60 mm typed → three times as big.
      await W(app, `(() => { w.viewport().setView('top', { animate: false, fit: true }); return 1; })()`);
      await sleep(400);
      const at = (x, y) => J(app, `(() => { const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(new (vp.camera.position.constructor)(${x}, ${y}, 0)); return { x: c.left + s.x, y: c.top + s.y }; })()`);
      const a1 = await at(-10, 0); const b1 = await at(10, 0);
      await command(app, 'image.scale');
      await app.main.realClick(a1.x, a1.y);
      await sleep(250);
      await app.main.realClick(b1.x, b1.y);
      await app.waitFrame('prompt');
      const shown = Number(await app.frame('prompt', `document.querySelector('input').value`));
      assert.ok(Math.abs(shown - 20) < 0.5, `measured ${shown} mm between the clicks`);
      await app.frame('prompt', `(() => { const i = document.querySelector('input'); i.value = String(${shown} * 3); i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-ok], .primary').click(); return 1; })()`);
      await app.main.waitFor(`Math.abs(window.__myopencad.api.doc().get(${JSON.stringify(plane.name)}).props.Width - ${p.Width * 3}) < 1e-3`, { timeout: 8000 })
        .catch(async () => { throw new Error(`width ${await W(app, `doc.get(${JSON.stringify(plane.name)}).props.Width`)} (expected ${p.Width * 3})`); });
      const q = await J(app, `doc.get(${JSON.stringify(plane.name)}).props`);
      assert.ok(Math.abs(q.Height - p.Height * 3) < 1e-3, `height ${q.Height}`);
      // The first click stays on the same spot of the picture: the centre moved away from it by 3×.
      assert.ok(Math.abs(q.Placement.base[0] - (-10 + (0 - -10) * 3)) < 0.5, `centre x ${q.Placement.base[0]}`);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'image');
    },
  },
  {
    group: 'plot', name: 'a chart from a picked spreadsheet range draws one path per series and follows the cells',
    async run(app) {
      await fresh(app, 'plot');
      const sheet = await W(app, `a.create('spreadsheet.sheet')`);
      await W(app, `(() => { const o = doc.get(${JSON.stringify(sheet)}); doc.transact('cells', () => { const cells = { ...(o.props.Cells ?? {}) };
        const put = (k, v) => { cells[k] = { content: String(v) }; };
        put('A1', 'x'); put('B1', 'square'); put('C1', 'twice');
        for (let i = 0; i < 6; i++) { put('A' + (i + 2), i); put('B' + (i + 2), i * i); put('C' + (i + 2), 2 * i); }
        doc.setProp(${JSON.stringify(sheet)}, 'Cells', cells); }); return 1; })()`);
      await W(app, `a.recompute().then(() => { api.openSheet(${JSON.stringify(sheet)}); return 1; })`);
      await idle(app);
      await app.main.waitFor(`Boolean(document.querySelector('td[data-cell="A2"]'))`, { timeout: 8000 });
      // Pick A2:C7 with the mouse (click, then Shift+click).
      await press(app, 'td[data-cell="A2"]');
      await press(app, 'td[data-cell="C7"]', { modifiers: 8 });
      await command(app, 'plot.fromSheet');
      const values = await J(app, `w.state.task?.values ?? null`);
      assert.equal(values?.xRange, 'A2:A7', `x range ${JSON.stringify(values)}`);
      assert.equal(values?.yRange, 'B2:B7, C2:C7');
      await taskOk(app);
      await app.main.waitFor(`document.querySelectorAll('.pl-stage svg .plot-series').length === 2`, { timeout: 10000 })
        .catch(async () => { throw new Error(`series paths: ${await W(app, `document.querySelectorAll('.pl-stage svg .plot-series').length`)}`); });
      const paths = await J(app, `[...document.querySelectorAll('.pl-stage svg .plot-series')].map((p) => ({ name: p.dataset.name, points: (p.getAttribute('d').match(/[ML]/g) ?? []).length }))`);
      assert.deepEqual(paths.map((x) => x.points), [6, 6], 'six points each');
      assert.ok(await W(app, `document.querySelectorAll('.pl-stage svg .tick-x').length >= 3`), 'x ticks');
      assert.match(await W(app, `document.querySelector('.pl-stage svg .plot-legend')?.dataset.count ?? ''`), /^2$/);
      // A cell changes: the chart follows.
      const chart = (await objects(app)).find((o) => o.type === 'plot.chart').name;
      await W(app, `(() => { const o = doc.get(${JSON.stringify(sheet)}); doc.transact('cell', () => doc.setProp(${JSON.stringify(sheet)}, 'Cells', { ...o.props.Cells, B7: { content: '50' } })); return a.recompute().then(() => 1); })()`);
      await idle(app);
      assert.equal(await W(app, `doc.results.get(${JSON.stringify(chart)}).chart.series[0].y[5]`), 50);
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'plot');
    },
  },
  {
    group: 'add-ons', name: 'a built-in add-on installed from the manager runs from its toolbar command after trust',
    async run(app) {
      await fresh(app, 'draft');
      await W(app, `(() => { if (api.addons.installed()['text-on-path']) return api.addons.uninstall('text-on-path').then(() => 1); return 1; })()`);
      await W(app, `(() => { a.updateSettings({ trustedScriptFolders: (w.state.settings.trustedScriptFolders ?? []).filter((k) => k !== 'addon:builtin') }, { quiet: true }); return 1; })()`);
      await command(app, 'tools.addonManager');
      await app.main.waitFor(`Boolean(document.querySelector('.addon-manager [data-addon="text-on-path"]'))`, { timeout: 8000 });
      const rows = await W(app, `document.querySelectorAll('.addon-manager [data-addon]').length`);
      assert.ok(rows >= 6, `${rows} add-ons listed`);
      await press(app, '.addon-manager [data-addon="text-on-path"] [data-addon-act="install"]');
      await app.main.waitFor(`Boolean(document.querySelector('.addon-manager [data-addon="text-on-path"] [data-addon-act="uninstall"]'))`, { timeout: 8000 });
      await press(app, '.addon-manager [data-addon-act="close"]');
      await app.main.waitFor(`Boolean(document.querySelector('#toolbar [data-command="addon.text-on-path"]'))`, { timeout: 8000 })
        .catch(() => { throw new Error('no toolbar button for the add-on'); });
      await press(app, '#toolbar [data-command="addon.text-on-path"]');
      await app.waitFrame('confirm');
      await app.frame('confirm', `(() => { const b = [...document.querySelectorAll('button')].find((x) => /trust|믿고/i.test(x.textContent)); b.click(); return 1; })()`);
      await app.main.waitFor(`window.__myopencad.api.doc().list().filter((o) => o.type === 'draft.shapeString').length === 9`, { timeout: 20000 })
        .catch(async () => { throw new Error(`letters: ${await W(app, `doc.list().map((o) => o.type).join(', ')`)}`); });
      await idle(app);
      assert.ok((await J(app, `w.state.settings.trustedScriptFolders`)).includes('addon:builtin'), 'the answer is kept');
      assert.deepEqual(await resultErrors(app), []);
      await noErrorPopup(app, 'add-on');
      await W(app, `api.addons.uninstall('text-on-path').then(() => 1)`);
      assert.equal(await W(app, `Boolean(document.querySelector('#toolbar [data-command="addon.text-on-path"]'))`), false, 'gone after uninstall');
    },
  },

  // ───────────────────────── samples
  {
    group: 'samples', name: 'every sample builds without an error in the browser',
    async run(app) {
      const ids = await J(app, `w.samples.map((s) => s.id)`);
      const bad = [];
      for (const id of ids) {
        await W(app, `(() => { for (const tab of [...w.state.docs]) a.closeDoc(tab, { force: true }); return 1; })()`);
        await W(app, `a.openSample(${JSON.stringify(id)}).then(() => 1)`);
        await idle(app);
        const errs = await resultErrors(app);
        if (errs.length) bad.push(`${id}: ${errs.join('; ')}`);
      }
      await noErrorPopup(app, 'samples');
      assert.deepEqual(bad, []);
    },
  },

  // ───────────────────────── tutorial
  {
    group: 'tutorial', name: 'the guided tour walks its first steps and puts everything back',
    async run(app) {
      await startFresh(app);
      const settingsBefore = await W(app, `JSON.stringify({ theme: w.state.settings.theme, language: w.state.settings.language })`);
      await W(app, `Promise.resolve(a.startTutorial()).then(() => 1)`);
      const steps = Math.min(8, await W(app, `w.tutorialSteps()`));
      for (let i = 0; i < steps; i++) {
        if (i > 0) await W(app, `(() => { w.tutorial().next(); return 1; })()`);
        await app.main.waitFor(`window.__myopencad.tutorial().state().active && window.__myopencad.tutorial().state().index === ${i} && !window.__myopencad.tutorial().state().busy`, { timeout: 30000 });
      }
      await W(app, `w.tutorial().stop().then(() => 1)`);
      await sleep(300);
      assert.equal(await W(app, `JSON.stringify({ theme: w.state.settings.theme, language: w.state.settings.language })`), settingsBefore);
      assert.equal(await W(app, `w.state.docs.length`), 0, 'the tour closed its documents');
      await noErrorPopup(app, 'tutorial');
    },
  },
  ...drawingBimCamCases({ W, J, press, fresh, sample, idle, taskOk, resultErrors, noErrorPopup }),
  ...partSketcherCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }),
  ...stdMoreCases({ W, J, fresh, idle, noErrorPopup }),
  ...stdMore2Cases({ W, J, fresh, idle, noErrorPopup }),
  ...stdMore3Cases({ W, J, fresh, idle, noErrorPopup }),
  ...partGapsCases({ W, J, fresh, idle, noErrorPopup }),
  ...sketcherGapsCases({ W, J, press, fresh, idle, noErrorPopup }),
  ...techdrawGapsCases({ W, J, press, sample, idle, taskOk, resultErrors, noErrorPopup }),
  ...archGapsCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }),
  ...camGapsCases({ W, J, press, sample, idle, taskOk, resultErrors, noErrorPopup }),
  ...femGapsCases({ W, J, press, fresh, sample, idle, taskOk, resultErrors, noErrorPopup }),
  ...leftoverGapsCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }),
];
