// Web cases of the last Part commands (src/wb/part-gaps.js): selection filters with real clicks, box selection
// of faces with a real drag, Shape info of a selected face, and the section cut made from the visible solids.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function partGapsCases({ W, J, fresh, idle, noErrorPopup }) {
  async function frontBox(app) {
    await fresh(app, 'part');
    await W(app, `(async () => { await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20 } }); api.select([]); w.viewport().setView('front', { fit: true, animate: false }); w.viewport().zoomBy(1.6); return 1; })()`);
    await idle(app); await sleep(250);
    return J(app, `doc.list()[0].name`);
  }
  const screenOf = async (app, p) => J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); const s = w.viewport().toScreen(${JSON.stringify(p)}); return { x: r.left + s.x, y: r.top + s.y }; })()`);
  const sel = (app) => J(app, `api.selection().map((s) => s.sub)`);

  return [
    {
      group: 'part tools', name: 'selection filters: a click on a face picks only what the filter allows; clearing it picks the face again',
      async run(app) {
        await frontBox(app);
        try {
          // Near the front face's lower edge: the face is under the pointer, the edge close by.
          const nearEdge = await screenOf(app, [10, 0, 0.4]);
          await W(app, `(w.run('part.selFilter.edge'), 1)`);
          assert.equal(await J(app, `api.selectionFilter()`), 'edge');
          await app.main.realClick(nearEdge.x, nearEdge.y);
          await sleep(200);
          const e = await sel(app);
          assert.ok(e.length === 1 && e[0].startsWith('Edge'), `an edge (${e})`);
          await W(app, `(w.run('part.selFilter.vertex'), 1)`);
          const corner = await screenOf(app, [0.3, 0, 0.3]);
          await app.main.realClick(corner.x, corner.y);
          await sleep(200);
          const v = await sel(app);
          assert.ok(v.length === 1 && v[0].startsWith('Vertex'), `a vertex (${v})`);
          await W(app, `(w.run('part.selFilter.face'), 1)`);
          await app.main.realClick(nearEdge.x, nearEdge.y);
          await sleep(200);
          assert.ok((await sel(app))[0].startsWith('Face'), 'a face');
          await W(app, `(w.run('part.selFilter.none'), 1)`);
          assert.equal(await J(app, `api.selectionFilter()`), null);
          assert.ok(await J(app, `Boolean(document.querySelector('#toolbar [data-toolbar="part.selFilter"]'))`), 'the Selection filter toolbar');
        } finally { await W(app, `(api.setSelectionFilter(null), 1)`); }
        await noErrorPopup(app, 'selection filter');
      },
    },
    {
      group: 'part tools', name: 'face box selection takes only faces; shape info shows the selected face; the section cut cuts the visible solid',
      async run(app) {
        const a = await frontBox(app);
        const p0 = await screenOf(app, [-6, 0, -6]); const p1 = await screenOf(app, [26, 0, 26]);
        W(app, `(w.run('part.boxSelection'), 1)`);
        await app.main.waitFor(`document.querySelector('#viewport-host').dataset.boxTool === 'element'`, { timeout: 4000 });
        await app.main.drag(p0, p1);
        await sleep(250);
        const faces = await sel(app);
        assert.ok(faces.length >= 1 && faces.every((s) => s.startsWith('Face')), `faces only (${faces})`);
        // Shape info of one face.
        await W(app, `(api.select([{ obj: ${JSON.stringify(a)}, sub: 'Face1' }]), w.run('part.shapeInfo'), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 5000 });
        const text = await J(app, `document.querySelector('#left-panel')?.textContent ?? ''`);
        assert.match(text, /Face1: (Face|면) \(PLANE\)/);
        assert.match(text, /(Area|넓이): 400/);
        await W(app, `(document.querySelector('[data-task-ok]').click(), 1)`);
        // Section cut from the visible solids.
        await W(app, `(api.select([]), Promise.resolve(w.run('part.sectionCutBox')).then(() => 1))`);
        await idle(app);
        const cut = await J(app, `doc.list().find((o) => o.type === 'part.sectionCut')`);
        assert.ok(cut, 'a section cut');
        assert.deepEqual(cut.props.Objects, [a]);
        const bb = await J(app, `doc.shapeInfo(${JSON.stringify(cut.name)}).BoundBox`);
        assert.ok(Math.abs(bb.XMax - 10) < 1e-6, `cut at the middle of X (${bb.XMax})`);
        await noErrorPopup(app, 'part tools');
      },
    },
    {
      group: 'part tools', name: 'set tolerance: the command on a selected box; Set (in the formats worker) writes 0.05, Limit brings it down to 0.01',
      async run(app) {
        const box = await frontBox(app);
        await W(app, `(api.select([${JSON.stringify(box)}]), Promise.resolve(w.run('part.toleranceSet')).then(() => 1))`);
        await idle(app);
        const tol = await J(app, `doc.list().find((o) => o.type === 'part.tolerance')?.name`);
        assert.ok(tol, 'a tolerance object');
        await W(app, `(async () => { doc.transact('tol', () => { doc.setProp(${JSON.stringify(tol)}, 'Mode', 'Set'); doc.setProp(${JSON.stringify(tol)}, 'Tolerance', 0.05); }); await a.recompute(); return 1; })()`);
        await app.main.waitFor(`Math.abs(window.__myopencad.api.doc().get(${JSON.stringify(tol)}).props.EdgeTolerance - 0.05) < 1e-9`, { timeout: 120000 });
        let p = await J(app, `doc.get(${JSON.stringify(tol)}).props`);
        assert.ok(Math.abs(p.VertexTolerance - 0.05) < 1e-9 && Math.abs(p.FaceTolerance - 0.05) < 1e-9, JSON.stringify(p));
        await W(app, `(async () => { doc.transact('tol', () => { doc.setProp(${JSON.stringify(tol)}, 'Mode', 'Limit'); doc.setProp(${JSON.stringify(tol)}, 'MinTolerance', 0.001); doc.setProp(${JSON.stringify(tol)}, 'Tolerance', 0.01); }); await a.recompute(); return 1; })()`);
        await app.main.waitFor(`Math.abs(window.__myopencad.api.doc().get(${JSON.stringify(tol)}).props.EdgeTolerance - 0.001) < 1e-9`, { timeout: 60000 });
        p = await J(app, `doc.get(${JSON.stringify(tol)}).props`);
        assert.ok(Math.abs(p.VertexTolerance - 0.001) < 1e-9, 'a tight box raised to the minimum');
        const vol = await J(app, `doc.shapeInfo(${JSON.stringify(tol)}).Volume`);
        assert.ok(Math.abs(vol - 8000) < 1e-3, `the solid stays (${vol})`);
        await noErrorPopup(app, 'set tolerance');
      },
    },
  ];
}
