// Web E2E cases of the Part, Part Design and Sketcher parity commands: real mouse clicks and keys on the toolbar
// flyouts, the sketch view and the task panels. The suite passes its helpers in (see web.suite.mjs).
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function partSketcherCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }) {
  /** Real click at the centre of an element inside a popup frame. */
  async function pressInFrame(app, kind, selector) {
    const p = await J(app, `(() => { const f = document.querySelector('.web-popup-${kind} iframe'); const e = f?.contentDocument.querySelector(${JSON.stringify(selector)}); if (!e) return null; const a = f.getBoundingClientRect(); const b = e.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2 }; })()`);
    assert.ok(p, `${kind}: ${selector} is missing`);
    await app.main.realClick(p.x, p.y);
    await sleep(150);
  }

  /** Opens the toolbar flyout that holds `id` (a real click on its ▾) and picks `id` from it. */
  async function flyoutCommand(app, id) {
    const keys = await J(app, `[...document.querySelectorAll('#toolbar [data-flyout-open]')].filter((b) => b.offsetParent).map((b) => b.dataset.flyoutOpen)`);
    for (const key of keys) {
      await press(app, `#toolbar [data-flyout-open="${key}"]`);
      await app.waitFrame('menu', 'true', 6000);
      const has = await app.frame('menu', `Boolean(document.querySelector('.menu-item[data-id="custom:fly:${id}"]'))`);
      if (has) {
        await pressInFrame(app, 'menu', `.menu-item[data-id="custom:fly:${id}"]`);
        await idle(app);
        await sleep(200);
        return;
      }
      await app.main.key('Escape');
      await sleep(150);
    }
    throw new Error(`no toolbar flyout holds ${id}`);
  }

  /** Selects an object by a real click on its model tree row (modifiers 2: Ctrl, to add to the selection). */
  async function pickInTree(app, name, modifiers = 0) {
    const row = `[data-tree-obj="${name}"]`;
    // A row inside a closed body or group: open its parents first (the selection stays as it was).
    if (!(await W(app, `Boolean(document.querySelector(${JSON.stringify(row)}))`))) await W(app, `(() => { const keep = w.state.selection; a.select([{ obj: ${JSON.stringify(name)} }], { reveal: true }); a.select(keep); return 1; })()`);
    await app.main.waitFor(`Boolean(document.querySelector(${JSON.stringify(row)}))`, { timeout: 8000 });
    await press(app, row, { modifiers });
    await sleep(150);
  }

  /** Screen position of a sketch point (x, y in the sketch plane) in the 3D view. */
  const sketchToScreen = (app, x, y) => J(app, `(() => { const e = w.state.editing.editor; const vp = w.viewport(); const c = vp.canvas.getBoundingClientRect(); const s = vp.toScreen(new (vp.camera.position.constructor)(...e.world(${x}, ${y}))); return { x: c.left + s.x, y: c.top + s.y }; })()`);

  return [
    {
      group: 'parity: Part, Part Design, Sketcher', name: 'a B-spline drawn by control points gets a knot inserted from the flyout',
      async run(app) {
        await fresh(app, 'sketcher');
        await W(app, `a.create('sketch', { props: { MapMode: 'XY' } })`);
        const name = await W(app, `doc.list().at(-1).name`);
        await W(app, `a.editSketch(${JSON.stringify(name)}).then(() => 1)`);
        await app.main.waitFor(`window.__myopencad.api.isEditingSketch() && !window.__myopencad.viewport().gliding`, { timeout: 15000 });
        await sleep(300);
        await flyoutCommand(app, 'sk.bspline');
        assert.equal(await W(app, `api.sketchTool()`), 'bspline', 'the B-spline tool is on');
        const r = await J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
        for (const [dx, dy] of [[-150, 60], [-60, -80], [60, -80], [150, 60]]) { await app.main.realClick(r.cx + dx, r.cy + dy); await sleep(120); }
        await app.main.key('Enter');
        await sleep(300);
        const ed = 'w.state.editing.editor';
        const spline = await J(app, `${ed}.sketch.entities.find((e) => e.type === 'spline' && e.bspline)`);
        assert.ok(spline, 'a B-spline was made');
        assert.equal(spline.pts.length, 4, 'four control points');
        // Select it again with a real click on the curve's middle (a cubic on four points is a Bézier: (P0 + 3P1 + 3P2 + P3) / 8).
        await W(app, `(() => { api.setSketchTool('select'); ${ed}.selection = []; ${ed}.render(); return 1; })()`);
        const mid = await J(app, `(() => { const s = ${ed}.sketch; const e = s.entities.find((x) => x.id === ${JSON.stringify(spline.id)}); const p = e.pts.map((id) => s.entities.find((x) => x.id === id)); const k = [1, 3, 3, 1]; return [p.reduce((t, q, i) => t + k[i] * q.x, 0) / 8, p.reduce((t, q, i) => t + k[i] * q.y, 0) / 8]; })()`);
        const at = await sketchToScreen(app, mid[0], mid[1]);
        await app.main.realClick(at.x, at.y);
        await sleep(200);
        assert.deepEqual(await J(app, `${ed}.selection`), [spline.id], 'a click on the curve selects it');
        await flyoutCommand(app, 'sk.bsInsertKnot');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="t"]'))`, { timeout: 8000 });
        await taskOk(app);
        await sleep(200);
        const after = await J(app, `(() => { const s = ${ed}.sketch; const e = s.entities.find((x) => x.id === ${JSON.stringify(spline.id)}); const p = (id) => s.entities.find((x) => x.id === id); return { pts: e.pts.length, knots: e.bspline.knots?.length ?? 0, first: [p(e.pts[0]).x, p(e.pts[0]).y], last: [p(e.pts.at(-1)).x, p(e.pts.at(-1)).y] }; })()`);
        assert.equal(after.pts, 5, 'one more control point');
        assert.equal(after.knots, 9, 'one more knot');
        const ends = await J(app, `(() => { const s = ${ed}.sketch; return ${JSON.stringify(spline.pts)}.map((id) => s.entities.find((x) => x.id === id)).filter(Boolean).map((q) => [q.x, q.y]); })()`);
        assert.deepEqual(after.first, ends[0], 'the start stays');
        await press(app, '[data-sketch-close]');
        await app.main.waitFor(`!window.__myopencad.api.isEditingSketch()`, { timeout: 8000 });
        await idle(app);
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'B-spline knot');
      },
    },
    {
      group: 'parity: Part, Part Design, Sketcher', name: 'a hole with an ISO metric thread is set up in its task panel',
      async run(app) {
        await fresh(app, 'partdesign');
        // A 20 × 20 × 10 block and a sketch with one circle on its top, in a body (set up through the API).
        const sk = await W(app, `(async () => {
          const body = doc.addObject('pd.body', {}); doc.meta.activeBody = body.name;
          const mk = (z, draw) => { const g = { entities: [{ id: 'O', type: 'point', x: 0, y: 0, fixed: true, origin: true }], constraints: [] }; draw(g); const s = doc.addObject('sketch', { props: { MapMode: 'XY', AttachmentOffset: { base: [0, 0, z], axis: [0, 0, 1], angle: 0 }, Geometry: g } }); doc.setProp(body.name, 'Group', [...doc.get(body.name).props.Group, s.name]); return s.name; };
          const rect = mk(0, (g) => { const p = [[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y], i) => ({ id: 'r' + i, type: 'point', x, y })); g.entities.push(...p, ...p.map((q, i) => ({ id: 'l' + i, type: 'line', p1: q.id, p2: p[(i + 1) % 4].id }))); });
          const pad = doc.addObject('pd.pad', { props: { Profile: rect, Length: 10 } });
          doc.setProp(body.name, 'Group', [...doc.get(body.name).props.Group, pad.name]); doc.setProp(body.name, 'Tip', pad.name);
          const c = mk(10, (g) => { g.entities.push({ id: 'cc', type: 'point', x: 10, y: 10 }, { id: 'c', type: 'circle', c: 'cc', r: 1 }); });
          await a.recompute(); return c; })()`);
        await idle(app);
        assert.deepEqual(await resultErrors(app), []);
        await pickInTree(app, sk);
        await press(app, '#toolbar [data-command="pd.hole"]');
        await idle(app);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="ThreadType"]'))`, { timeout: 8000 });
        // The thread: tick "Threaded", then pick the ISO metric standard with the keyboard.
        await press(app, '[data-task-field="Threaded"]');
        await press(app, '[data-task-field="ThreadType"]');
        await app.main.key('ArrowDown');
        await app.main.key('Enter');
        await sleep(200);
        assert.equal(await W(app, `document.querySelector('[data-task-field="ThreadType"]').value`), 'ISOMetricProfile');
        await taskOk(app);
        const hole = await W(app, `doc.list().find((o) => o.type === 'pd.hole')?.name ?? null`);
        assert.ok(hole, 'a hole was made');
        const r = await J(app, `(() => { const o = doc.get(${JSON.stringify(hole)}); const r = doc.results.get(${JSON.stringify(hole)}); r.info = null; return { type: o.props.ThreadType, size: o.props.ThreadSize, threaded: o.props.Threaded, threads: r.threads ?? [], volume: doc.shapeInfo(${JSON.stringify(hole)}).Volume, depth: o.props.Depth, error: r.error ?? null }; })()`);
        assert.equal(r.error, null);
        assert.equal(r.type, 'ISOMetricProfile');
        assert.equal(r.threaded, true);
        assert.equal(r.threads.length, 1, 'a cosmetic thread');
        assert.ok(Math.abs(r.threads[0].major - 6) < 1e-9, `M6: ${r.threads[0].major}`);
        const removed = 4000 - r.volume;
        const minor = r.threads[0].minor;
        assert.ok(Math.abs(removed - Math.PI * (minor / 2) ** 2 * Math.min(r.depth, 10)) < 1e-3, `drilled at the minor diameter: removed ${removed}`);
        await noErrorPopup(app, 'threaded hole');
      },
    },
    {
      group: 'parity: Part, Part Design, Sketcher', name: 'boolean fragments of two boxes picked in the tree, from the toolbar flyout',
      async run(app) {
        await fresh(app, 'part');
        const [a1, b1] = await J(app, `(() => { const a1 = doc.addObject('part.box', {}).name; const b1 = doc.addObject('part.box', { props: { Placement: { base: [5, 0, 0], axis: [0, 0, 1], angle: 0 } } }).name; return [a1, b1]; })()`);
        await W(app, `a.recompute().then(() => 1)`);
        await idle(app);
        await pickInTree(app, a1);
        await pickInTree(app, b1, 2);
        assert.equal(await W(app, `api.selectedObjects().length`), 2, 'both boxes are selected');
        await flyoutCommand(app, 'part.booleanFragments');
        const frag = await W(app, `doc.list().find((o) => o.type === 'part.booleanFragments')?.name ?? null`);
        assert.ok(frag, 'a fragments object was made');
        const r = await J(app, `(() => { const r = doc.results.get(${JSON.stringify(frag)}); r.info = null; return { solids: r.shape.solids.length, volume: doc.shapeInfo(${JSON.stringify(frag)}).Volume, hidden: [${JSON.stringify(a1)}, ${JSON.stringify(b1)}].every((n) => doc.get(n).view.Visibility === false) }; })()`);
        assert.equal(r.solids, 3, 'three pieces: the overlap and the two rests');
        assert.ok(Math.abs(r.volume - 1500) < 1e-6, `volume ${r.volume}`);
        assert.ok(r.hidden, 'the inputs are hidden');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'boolean fragments');
      },
    },
  ];
}
