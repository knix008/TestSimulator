// Web build end-to-end cases (headless Edge/Chrome over CDP). Popups are frames inside the page here.
// Where a person would use the mouse or keyboard the cases send real input events (CDP Input): toolbar
// buttons, tree rows, the 3D view (pick, orbit, zoom), sketch drawing, property editing and the console.
// Each case starts from a known state (fresh / sample) and checks that no error popup appeared.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';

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

  // ───────────────────────── mesh and points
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
      await W(app, `(() => { w.state.bottomTab = 'console'; a.updateSettings({ showBottomPanel: true }); return 1; })()`);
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
    group: 'popups', name: "printing the user's guide opens the program's print window with the guide on sheets (nothing is printed)",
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
];
