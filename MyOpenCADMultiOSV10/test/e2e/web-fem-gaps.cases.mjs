// Web cases of the last FEM commands (src/wb/fem-gaps.js) with real clicks: a T pipe network solved from the Flow
// drop-down (mass balance at the tee), and the electric force on a capacitor plate picked from the Analysis type
// drop-down and solved (½ε₀E²A), then a histogram and a stress-free result table from the Post drop-down.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function femGapsCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }) {
  async function pressInFrame(app, kind, selector) {
    const p = await J(app, `(() => { const f = document.querySelector('.web-popup-${kind} iframe'); const e = f?.contentDocument.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const a = f.getBoundingClientRect(); const b = e.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2, win: window.innerHeight, inner: f.contentWindow.innerHeight, itemBottom: b.bottom }; })()`);
    assert.ok(p, `${kind}: ${selector} is missing`);
    assert.ok(p.y < p.win && p.itemBottom <= p.inner + 0.5, `${selector} is visible in the menu`);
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
  const selectNames = (app, names) => W(app, `(() => { a.select(${JSON.stringify(names)}.map((obj) => ({ obj }))); return 1; })()`);

  return [
    {
      group: 'FEM tools', name: 'a T pipe network solved from the Flow drop-down: flow rates on the sections and mass balance at the tee',
      async run(app) {
        await fresh(app, 'fem');
        const an = await W(app, `(async () => { let an; doc.transact('setup', () => {
          const line = (s, e) => doc.addObject('part.line', { props: { Start: s, End: e } }).name;
          const main = line([0, 0, 0], [1000, 0, 0]), left = line([1000, 0, 0], [1000, 800, 0]), right = line([1000, 0, 0], [1000, -600, 0]);
          const members = [
            doc.addObject('fem.fluidSection', { props: { References: [{ obj: main, subs: ['Edge1'] }], SectionType: 'Pipe', Diameter: 25 } }).name,
            doc.addObject('fem.fluidSection', { props: { References: [{ obj: left, subs: ['Edge1'] }], SectionType: 'Valve', Diameter: 20, Opening: 0.6 } }).name,
            doc.addObject('fem.fluidSection', { props: { References: [{ obj: right, subs: ['Edge1'] }], SectionType: 'Pipe', Diameter: 20 } }).name,
            doc.addObject('fem.fluidBoundary', { props: { References: [{ obj: main, subs: ['Vertex1'] }], BoundaryType: 'Pressure', Pressure: 200000 } }).name,
            doc.addObject('fem.fluidBoundary', { props: { References: [{ obj: left, subs: ['Vertex2'] }], BoundaryType: 'Pressure', Pressure: 100000 } }).name,
            doc.addObject('fem.fluidBoundary', { props: { References: [{ obj: right, subs: ['Vertex2'] }], BoundaryType: 'Pressure', Pressure: 100000 } }).name,
          ];
          an = doc.addObject('fem.analysis', { props: { Group: members } }).name;
        }); await a.recompute(); return an; })()`);
        await selectNames(app, [an]);
        await flyoutCommand(app, 'fem.solveNetwork');
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'fem.fluidSection' && o.props.FlowRate > 0)`, { timeout: 10000, message: 'flow rates written' });
        const q = await J(app, `doc.list().filter((o) => o.type === 'fem.fluidSection').map((o) => o.props.FlowRate)`);
        assert.equal(q.length, 3);
        assert.ok(Math.abs(q[0] - q[1] - q[2]) <= 1e-5 * q[0], `what comes in leaves (${q})`);
        assert.ok(q[2] > q[1], 'the open pipe carries more than the throttled valve');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'FEM pipe network');
      },
    },
    {
      group: 'FEM tools', name: 'electric force on a capacitor plate from the Analysis type drop-down, then a histogram and a result table from the Post drop-down',
      async run(app) {
        await fresh(app, 'fem');
        const made = await W(app, `(async () => {
          const box = doc.addObject('part.box', { props: { Length: 20, Width: 20, Height: 1 } }).name; await a.recompute();
          const f = doc.results.get(box).shape.faces.map((x, i) => [x, i]);
          const face = (z) => 'Face' + (f.find(([x]) => { const [lo, hi] = x.boundingBox.bounds; return Math.abs(lo[2] - z) < 1e-6 && Math.abs(hi[2] - z) < 1e-6; })[1] + 1);
          let an; doc.transact('setup', () => {
            const mat = doc.addObject('fem.material', { props: { Source: 'Custom', RelativePermittivity: 1 } }).name;
            const mesh = doc.addObject('fem.mesh', { props: { Source: box, ElementSize: 2 } }).name;
            const solver = doc.addObject('fem.solver', { props: { AnalysisType: 'Static' } }).name;
            const p0 = doc.addObject('fem.electricPotential', { props: { References: [{ obj: box, subs: [face(0)] }], Potential: 0 } }).name;
            const p1 = doc.addObject('fem.electricPotential', { props: { References: [{ obj: box, subs: [face(1)] }], Potential: 1000 } }).name;
            an = doc.addObject('fem.analysis', { props: { Group: [mat, mesh, solver, p0, p1] } }).name;
          });
          await a.recompute(); return { box, an };
        })()`);
        await selectNames(app, [made.an]);
        await flyoutCommand(app, 'fem.solverElectricForce');
        assert.equal(await J(app, `doc.list().find((o) => o.type === 'fem.solver').props.AnalysisType`), 'Electric force');
        await W(app, `Promise.resolve(w.run('fem.solve')).then(() => 1)`);
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'fem.result' && o.props.Data?.summary?.electricForces)`, { timeout: 120000, message: 'the electric force result is stored' });
        await idle(app);
        const forces = await J(app, `doc.list().find((o) => o.type === 'fem.result').props.Data.summary.electricForces.map((x) => x.magnitude)`);
        const exact = 0.5 * 8.8541878128e-12 * 1e6 ** 2 * 400e-6;
        assert.equal(forces.length, 2);
        for (const f of forces) assert.ok(Math.abs(f - exact) < 0.05 * exact, `plate force ${f} N vs ${exact.toExponential(4)} N`);
        const result = await J(app, `doc.list().find((o) => o.type === 'fem.result').name`);
        await selectNames(app, [result]);
        // Each post opens its task panel; OK keeps it.
        await flyoutCommand(app, 'fem.postHistogram');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        await taskOk(app);
        await selectNames(app, [result]);
        await flyoutCommand(app, 'fem.postTable');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        await taskOk(app);
        const post = await J(app, `(() => { const h = doc.list().find((o) => o.type === 'fem.postHistogram'), t = doc.list().find((o) => o.type === 'fem.postTable'); return { h: Boolean(h) && !doc.results.get(h.name)?.error, t: Boolean(t) && !doc.results.get(t.name)?.error }; })()`);
        assert.deepEqual(post, { h: true, t: true }, 'histogram and table built');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'FEM electric force');
      },
    },
  ];
}
