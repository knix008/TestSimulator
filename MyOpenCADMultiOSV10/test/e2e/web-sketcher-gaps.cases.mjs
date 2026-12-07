// Web cases of the last Sketcher commands (src/wb/sketcher-gaps.js): the B-spline information labels switched on
// from the toolbar drop-down, the periodic spline by interpolation drawn with real clicks, copy and paste of
// elements between two sketches with the real Ctrl+C / Ctrl+V keys, the virtual space hiding a dimension, the
// horizontal axis and malformed constraints selected.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function sketcherGapsCases({ W, J, press, fresh, idle, noErrorPopup }) {
  async function pressInFrame(app, kind, selector) {
    const p = await J(app, `(() => { const f = document.querySelector('.web-popup-${kind} iframe'); const e = f?.contentDocument.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const a = f.getBoundingClientRect(); const b = e.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2, frameTop: a.top, frameBottom: a.bottom, win: window.innerHeight, inner: f.contentWindow.innerHeight, itemBottom: b.bottom }; })()`);
    assert.ok(p, `${kind}: ${selector} is missing`);
    assert.ok(p.y < p.win && p.itemBottom <= p.inner + 0.5, `${selector} is visible in the menu (${JSON.stringify(p)})`);
    await app.main.realClick(p.x, p.y);
    await sleep(150);
  }
  /** Opens the toolbar drop-down that holds `id` (a real click on its ▾) and picks `id` from it. */
  async function flyoutCommand(app, id) {
    const keys = await J(app, `[...document.querySelectorAll('#toolbar [data-flyout-open]')].filter((b) => b.offsetParent).map((b) => b.dataset.flyoutOpen)`);
    for (const key of keys) {
      await press(app, `#toolbar [data-flyout-open="${key}"]`);
      await app.waitFrame('menu', 'true', 6000);
      const has = await app.frame('menu', `Boolean(document.querySelector('.menu-item[data-id="custom:fly:${id}"]'))`);
      if (has) { await pressInFrame(app, 'menu', `.menu-item[data-id="custom:fly:${id}"]`); await idle(app); await sleep(200); return; }
      await app.main.key('Escape');
      await sleep(150);
    }
    throw new Error(`no toolbar drop-down holds ${id}`);
  }
  /** A real click in a task form field, select all, type, Tab. */
  async function typeInto(app, selector, text) {
    await press(app, selector);
    await app.main.key('a', 2);
    await app.main.type(String(text));
    await app.main.key('Tab');
    await sleep(120);
  }
  async function taskOk(app) {
    await press(app, '[data-task-ok]');
    await app.main.waitFor(`!document.querySelector('[data-task-ok]')`, { timeout: 8000 });
    await idle(app);
  }
  const ED = 'w.state.editing.editor';
  /** A sketch on XY with the given geometry, opened for editing. */
  async function openSketch(app, geometry) {
    const name = await W(app, `(() => { const s = doc.addObject('sketch', { props: { MapMode: 'XY', Geometry: ${JSON.stringify(geometry)} } }); return s.name; })()`);
    await W(app, `a.editSketch(${JSON.stringify(name)}).then(() => 1)`);
    await app.main.waitFor(`window.__myopencad.api.isEditingSketch() && !window.__myopencad.viewport().gliding`, { timeout: 15000 });
    await sleep(300);
    return name;
  }
  async function closeSketch(app) {
    await press(app, '[data-sketch-close]');
    await app.main.waitFor(`!window.__myopencad.api.isEditingSketch()`, { timeout: 8000 });
    await idle(app);
  }
  const O = { id: 'O', type: 'point', x: 0, y: 0, fixed: true, origin: true };
  const P = (id, x, y, extra = {}) => ({ id, type: 'point', x, y, ...extra });
  const rect = {
    entities: [O, P('a', 0, 0), P('b', 20, 0), P('c', 20, 10), P('d', 0, 10),
      { id: 'l1', type: 'line', p1: 'a', p2: 'b' }, { id: 'l2', type: 'line', p1: 'b', p2: 'c' }, { id: 'l3', type: 'line', p1: 'c', p2: 'd' }, { id: 'l4', type: 'line', p1: 'd', p2: 'a' }],
    constraints: [{ id: 'k1', type: 'horizontal', a: 'l1' }, { id: 'k2', type: 'vertical', a: 'l2' }, { id: 'k3', type: 'horizontal', a: 'l3' }, { id: 'k4', type: 'vertical', a: 'l4' }, { id: 'k5', type: 'distance', a: 'l1', value: 20 }],
  };
  const spline = {
    entities: [O, P('s0', -30, 0), P('s1', -15, 20, { construction: true }), P('s2', 15, -20, { construction: true }), P('s3', 30, 0),
      { id: 'bs', type: 'spline', pts: ['s0', 's1', 's2', 's3'], bspline: { degree: 3 } }],
    constraints: [],
  };

  return [
    {
      group: 'sketcher tools', name: 'B-spline degree, knots and weights appear as labels from the drop-down; a periodic spline drawn with clicks closes on Enter',
      async run(app) {
        await fresh(app, 'sketcher');
        await openSketch(app, spline);
        {
          await flyoutCommand(app, 'sk.bsShowDegree');
          await flyoutCommand(app, 'sk.bsShowKnots');
          await flyoutCommand(app, 'sk.bsShowWeights');
          const labels = await J(app, `[...document.querySelectorAll('.vp-label.bs-label')].map((e) => ({ cls: e.className, text: e.textContent, r: e.getBoundingClientRect().toJSON() }))`);
          const of = (k) => labels.filter((l) => l.cls.includes(k));
          assert.deepEqual(of('bs-degree').map((l) => l.text), ['3']);
          assert.deepEqual(of('bs-knot').map((l) => l.text), ['(4)', '(4)'], 'two end knots of multiplicity 4');
          assert.equal(of('bs-weight').length, 4, 'a weight per pole');
          const canvas = await J(app, `document.querySelector('#viewport-host canvas').getBoundingClientRect().toJSON()`);
          for (const l of labels) assert.ok(l.r.left >= canvas.left && l.r.right <= canvas.right && l.r.top >= canvas.top && l.r.bottom <= canvas.bottom, `label ${l.text} lies in the view`);
          // Two labels never on the same spot (they are placed, not stacked).
          assert.notDeepEqual(of('bs-knot')[0].r, of('bs-knot')[1].r);
          await flyoutCommand(app, 'sk.bsShowAll');
          assert.equal(await J(app, `document.querySelectorAll('.vp-label.bs-label').length`), 7, 'all on: the same labels');
          await flyoutCommand(app, 'sk.bsShowAll');
          assert.equal(await J(app, `document.querySelectorAll('.vp-label.bs-label').length`), 0, 'all off');
          // The control polygon is on by default: back on.
          await flyoutCommand(app, 'sk.bsShowPolygon');
          // Periodic spline by interpolation.
          await flyoutCommand(app, 'sk.splinePeriodic');
          assert.equal(await W(app, `api.sketchTool()`), 'splinePeriodic');
          const r = await J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
          for (const [dx, dy] of [[-60, 100], [60, 100], [0, 160]]) { await app.main.realClick(r.cx + dx, r.cy + dy); await sleep(120); }
          await app.main.key('Enter');
          await sleep(300);
          const made = await J(app, `${ED}.sketch.entities.filter((e) => e.type === 'spline' && !e.bspline)`);
          assert.equal(made.length, 1, 'one spline');
          assert.equal(made[0].pts.length, 4); assert.equal(made[0].pts[0], made[0].pts.at(-1), 'closed');
        }
        await closeSketch(app);
        await noErrorPopup(app, 'B-spline information');
      },
    },
    {
      group: 'sketcher tools', name: 'Ctrl+C in one sketch and Ctrl+V in another copy the rectangle with its constraints; virtual space hides a dimension; axis and malformed selection',
      async run(app) {
        await fresh(app, 'sketcher');
        await openSketch(app, rect);
        await W(app, `(() => { ${ED}.selection = ['l1', 'l2', 'l3', 'l4']; ${ED}.render(); return 1; })()`);
        await app.main.key('c', 2);
        await sleep(200);
        // The dimension: shown, then moved to the virtual space (gone from the view), then the view switched to that space.
        assert.equal(await J(app, `document.querySelectorAll('.vp-label.dim-label').length`), 1);
        await W(app, `(() => { ${ED}.selection = ['k5']; ${ED}.render(); return 1; })()`);
        await flyoutCommand(app, 'sk.switchVirtualSpace');
        assert.equal(await J(app, `document.querySelectorAll('.vp-label.dim-label').length`), 0, 'the dimension went to the virtual space');
        await flyoutCommand(app, 'sk.switchVirtualSpace');
        assert.equal(await J(app, `document.querySelectorAll('.vp-label.dim-label').length`), 1, 'shown in the virtual space');
        // The horizontal axis can be selected; a broken constraint is found.
        await flyoutCommand(app, 'sk.selectHorizontalAxis');
        assert.deepEqual(await J(app, `${ED}.selection`), ['HAxis']);
        await W(app, `(() => { ${ED}.sketch.constraints.push({ id: 'bad', type: 'radius', a: 'l1', value: 4 }); return 1; })()`);
        await flyoutCommand(app, 'sk.selectMalformed');
        assert.deepEqual(await J(app, `${ED}.selection`), ['bad']);
        await W(app, `(() => { ${ED}.sketch.constraints = ${ED}.sketch.constraints.filter((c) => c.id !== 'bad'); ${ED}.selection = []; return 1; })()`);
        await closeSketch(app);
        // The second sketch: empty, then Ctrl+V.
        await openSketch(app, { entities: [O], constraints: [] });
        await app.main.key('v', 2);
        await app.main.waitFor(`window.__myopencad.state.editing?.editor?.sketch.entities.some((e) => e.type === 'line')`, { timeout: 5000 });
        const got = await J(app, `(() => { const s = ${ED}.sketch; return { lines: s.entities.filter((e) => e.type === 'line').length, cons: s.constraints.map((c) => c.type).sort(), sel: ${ED}.selection.length, ids: s.entities.filter((e) => e.type === 'line').map((e) => e.id) }; })()`);
        assert.equal(got.lines, 4, 'four lines pasted');
        assert.deepEqual(got.cons, ['distance', 'horizontal', 'horizontal', 'vertical', 'vertical'], 'their constraints too');
        assert.equal(got.sel, 4, 'the pasted lines are selected');
        assert.ok(!got.ids.includes('l1'), 'new ids');
        await closeSketch(app);
        await noErrorPopup(app, 'sketch clipboard');
      },
    },
    {
      group: 'sketcher tools', name: 'control point weight: the spline picked, pole 2 set to 0.7071 in the form stores the weight; its weight label shows the value',
      async run(app) {
        await fresh(app, 'sketcher');
        const R = 30;
        await openSketch(app, {
          entities: [O, P('q0', R, 0), P('q1', R, R, { construction: true }), P('q2', 0, R),
            { id: 'qs', type: 'spline', pts: ['q0', 'q1', 'q2'], bspline: { degree: 2 } }],
          constraints: [],
        });
        await W(app, `(() => { ${ED}.selection = ['qs']; ${ED}.render(); return 1; })()`);
        await flyoutCommand(app, 'sk.bsPoleWeight');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="pole"]')) && Boolean(document.querySelector('[data-task-field="w"]'))`, { timeout: 8000 });
        await typeInto(app, '[data-task-field="pole"]', 2);
        await typeInto(app, '[data-task-field="w"]', 0.70710678);
        await taskOk(app);
        await app.main.waitFor(`Boolean(window.__myopencad.state.editing?.editor?.sketch.entities.find((e) => e.id === 'qs')?.bspline?.weights)`, { timeout: 8000 });
        const got = await J(app, `${ED}.sketch.entities.find((e) => e.id === 'qs').bspline.weights`);
        assert.equal(got.length, 3);
        assert.equal(got[0], 1); assert.equal(got[2], 1);
        assert.ok(Math.abs(got[1] - Math.SQRT1_2) < 1e-6, `weight ${got[1]}`);
        await flyoutCommand(app, 'sk.bsShowWeights');
        const labels = await J(app, `[...document.querySelectorAll('.vp-label.bs-weight')].map((e) => e.textContent)`);
        assert.equal(labels.length, 3, 'a weight label per pole');
        assert.ok(labels.some((t) => t.includes('0.707')), `the middle weight is shown: ${labels.join(' ')}`);
        await flyoutCommand(app, 'sk.bsShowWeights');
        await closeSketch(app);
        await noErrorPopup(app, 'control point weight');
      },
    },
  ];
}
