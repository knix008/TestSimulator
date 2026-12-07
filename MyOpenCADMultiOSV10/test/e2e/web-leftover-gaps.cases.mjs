// Web cases of the last parity commands (src/wb/leftover-gaps.js), picked from the toolbar drop-downs with real
// clicks: facet info, remesh and a hand-picked segment clicked on a mesh in the 3D view, the deviation under the
// pointer; the CSG tree tools, Draft add-to-construction, auto-group and sub-element moves, a tool shape on a robot
// and its programs in the robot controller language, an active assembly and an object's look.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function leftoverGapsCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }) {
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
  const topView = (app) => W(app, `(() => { w.viewport().setView('top', { fit: true, animate: false }); return 1; })()`);
  /** A real click in the 3D view at a model point. */
  async function clickAt(app, p) {
    const s = await J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); const s = w.viewport().toScreen(${JSON.stringify(p)}); return { x: r.left + s.x, y: r.top + s.y }; })()`);
    await app.main.realClick(s.x, s.y);
    await idle(app); await sleep(250);
  }
  const lastReport = (app) => J(app, `w.state.report.at(-1)?.text ?? ''`);
  const reportCount = (app) => J(app, `w.state.report.length`);
  async function endPicking(app, id) {
    assert.ok(await J(app, `Boolean(document.querySelector('[data-pick-tool="${id}"]'))`), `the ${id} pick hint is shown`);
    await press(app, `[data-pick-tool="${id}"] [data-pick-end]`);
    await sleep(150);
    assert.equal(await J(app, `Boolean(document.querySelector('[data-pick-tool]'))`), false, 'the pick tool ended');
  }
  /** Catches api.saveFile for the length of fn. */
  async function catchSave(app, fn) {
    await W(app, `(() => { api.__saveFile = api.saveFile; window.__saved = null; api.saveFile = async (name, data) => { window.__saved = { name, text: typeof data === 'string' ? data : '' }; return name; }; return 1; })()`);
    try { await fn(); return await J(app, `window.__saved`); } finally { await W(app, `(() => { api.saveFile = api.__saveFile; delete api.__saveFile; return 1; })()`); }
  }

  return [
    {
      group: 'leftover tools', name: 'facet info, remesh and a manual plane segment clicked on a mesh, the deviation under the pointer',
      async run(app) {
        await fresh(app, 'mesh');
        const cube = await W(app, `(async () => { const n = await a.create('mesh.cube'); await a.recompute(); return n; })()`);
        await W(app, `(() => { if (document.querySelector('[data-task-ok]')) a.finishTask(true); return 1; })()`);
        await idle(app);
        await topView(app);
        // Facet info: a click on the top face writes the facet to the report.
        await flyoutCommand(app, 'mesh.facetInfo');
        const before = await reportCount(app);
        await clickAt(app, [3, 7, 10]);
        assert.ok(await reportCount(app) >= before + 2, 'two report lines for the facet');
        const facet = await J(app, `(() => { const f = w.api.lastFacet; return f ? { index: f.index, nz: f.normal[2], area: f.area } : null; })()`);
        assert.ok(facet && Math.abs(facet.nz - 1) < 1e-6 && Math.abs(facet.area - 50) < 1e-6, `the top facet (${JSON.stringify(facet)})`);
        assert.ok(/(facet|면) #\d+/.test(await J(app, `w.state.report.at(-2)?.text ?? ''`)), 'the facet line');
        await endPicking(app, 'facet');
        // Remesh: even triangles of about diagonal / 25.
        await selectNames(app, [cube]);
        await flyoutCommand(app, 'mesh.remesh');
        await taskOk(app);
        const rem = await J(app, `(() => { const o = doc.list().find((x) => x.type === 'mesh.remesh'); const r = doc.results.get(o.name); return { name: o.name, facets: r.mesh.triangles.length / 3, info: r.info, error: r.error?.message ?? null, hidden: doc.get(${JSON.stringify(cube)}).view.Visibility === false }; })()`);
        assert.ok(!rem.error && rem.hidden && rem.facets > 200 && rem.info.maxEdge < 2 * rem.info.target, `remeshed (${JSON.stringify(rem.info)})`);
        // Manual segmentation (reverse engineering): a plane segment grown from the clicked facet.
        await W(app, `(() => { a.setWorkbench('reverse'); return 1; })()`);
        await sleep(250);
        await selectNames(app, []);
        await flyoutCommand(app, 'rev.segmentManual');
        await taskOk(app);
        await topView(app);
        await clickAt(app, [3, 7, 10]);
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'rev.manualSegment')`, { timeout: 15000 });
        await idle(app);
        const seg = await J(app, `(() => { const o = doc.list().find((x) => x.type === 'rev.manualSegment'); const r = doc.results.get(o.name); return { source: o.props.Source, kind: o.props.Kind, facets: r.info?.facets, rms: r.info?.rms, error: r.error?.message ?? null }; })()`);
        const topFacets = await J(app, `(() => { const m = doc.results.get(${JSON.stringify(rem.name)}).mesh; const V = m.vertices; const T = m.triangles; let n = 0; for (let i = 0; i < T.length; i += 3) if ([0, 1, 2].every((k) => Math.abs(V[3 * T[i + k] + 2] - 10) < 1e-4)) n++; return n; })()`);
        assert.equal(seg.source, rem.name); assert.equal(seg.kind, 'Plane'); assert.equal(seg.error, null);
        assert.equal(seg.facets, topFacets, 'every facet of the top face, none of the sides');
        assert.ok(seg.rms < 1e-4, `flat (${seg.rms})`);
        assert.ok(/(facets|면 \d+개)/.test(await lastReport(app)), 'the segment line in the report');
        await endPicking(app, 'seg');
        // Inspection: the deviation of a sphere mesh from a 0.5 mm larger sphere, read under the pointer.
        await W(app, `(async () => { a.setWorkbench('inspection'); let dev; doc.transact('setup', () => {
          const ms = doc.addObject('mesh.sphere', { props: { Radius: 10, Placement: { base: [40, 0, 0], axis: [0, 0, 1], angle: 0 } } }).name;
          const ref = doc.addObject('part.sphere', { props: { Radius: 10.5, Placement: { base: [40, 0, 0], axis: [0, 0, 1], angle: 0 } } }).name;
          dev = doc.addObject('ins.deviation', { props: { Source: ms, Reference: ref, Tolerance: 0.1 } }).name;
          doc.setView(ref, 'Visibility', false); }); await a.recompute(); a.select([]); return dev; })()`);
        await idle(app);
        await topView(app);
        await flyoutCommand(app, 'ins.inspectElement');
        await clickAt(app, [40, 0, 10]);
        const line = await lastReport(app);
        const m = /(?:deviation|편차) ([+-]\d+(?:\.\d+)?) mm/.exec(line);
        assert.ok(m && Math.abs(Number(m[1]) + 0.5) < 0.1, `about −0.5 mm under the pointer: ${line}`);
        assert.ok(/(out of tolerance|공차 밖)/.test(line), 'outside the 0.1 mm tolerance');
        await endPicking(app, 'ins');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'mesh, reverse and inspection picking');
      },
    },
    {
      group: 'leftover tools', name: 'CSG tree tools, Draft construction, auto-group and point moves, a robot tool shape and KRL programs, active assembly, appearance',
      async run(app) {
        await fresh(app, 'scad');
        // Explode a union: its two inputs come back, each coloured.
        const csg = await W(app, `(async () => { let out; doc.transact('setup', () => {
          const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 10 } }).name;
          const cyl = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 20 } }).name;
          const fuse = doc.addObject('part.fuse', { props: { Shapes: [box, cyl] } }).name;
          doc.setView(box, 'Visibility', false); doc.setView(cyl, 'Visibility', false);
          out = { box, cyl, fuse }; }); await a.recompute(); return out; })()`);
        await idle(app);
        await selectNames(app, [csg.fuse]);
        await flyoutCommand(app, 'scad.explodeGroup');
        const ex = await J(app, `({ fuse: Boolean(doc.get(${JSON.stringify(csg.fuse)})), shown: [${JSON.stringify(csg.box)}, ${JSON.stringify(csg.cyl)}].map((n) => doc.get(n).view.Visibility !== false) })`);
        assert.deepEqual(ex, { fuse: false, shown: [true, true] }, 'the union replaced by its members');
        // Colour by kind: solids are green.
        await selectNames(app, [csg.box, csg.cyl]);
        await flyoutCommand(app, 'scad.colorCodeShape');
        assert.deepEqual(await J(app, `[${JSON.stringify(csg.box)}, ${JSON.stringify(csg.cyl)}].map((n) => doc.get(n).view.ShapeColor)`), ['#40c057', '#40c057']);
        // Raise tolerances of the box.
        await selectNames(app, [csg.box]);
        await flyoutCommand(app, 'scad.increaseTolerance');
        await taskOk(app);
        const tol = await J(app, `(() => { const o = doc.list().find((x) => x.type === 'scad.increaseTolerance'); const r = doc.results.get(o.name); return { info: r.info, error: r.error?.message ?? null, name: o.name }; })()`);
        assert.equal(tol.error, null);
        assert.ok(tol.info.vertexTolerance >= 0.001 - 1e-12 && tol.info.edgeTolerance >= 0.001 - 1e-12 && Math.abs(tol.info.volume - 1000) < 1e-6, JSON.stringify(tol.info));
        // Replace the input: a cut of the box by the cylinder, then the cylinder swapped for a sphere.
        const cut = await W(app, `(async () => { let out; doc.transact('setup', () => {
          const sph = doc.addObject('part.sphere', { props: { Radius: 4 } }).name;
          const cut = doc.addObject('part.cut', { props: { Base: ${JSON.stringify(csg.cyl)}, Tool: sph } }).name;
          out = { sph, cut }; }); await a.recompute(); return out; })()`);
        const other = await W(app, `(async () => { let n; doc.transact('setup', () => { n = doc.addObject('part.cone', { props: { Radius1: 4, Radius2: 0, Height: 6 } }).name; }); await a.recompute(); return n; })()`);
        await selectNames(app, [cut.cut, cut.sph, other]);
        await flyoutCommand(app, 'scad.replaceObject');
        assert.equal(await J(app, `doc.get(${JSON.stringify(cut.cut)}).props.Tool`), other, 'the cut uses the cone now');
        // Remove with inputs: the cut and what only it used go; the box (used by the tolerance object) stays.
        await selectNames(app, [cut.cut]);
        await flyoutCommand(app, 'scad.removeSubtree');
        const left = await J(app, `[${JSON.stringify(cut.cut)}, ${JSON.stringify(csg.cyl)}, ${JSON.stringify(other)}, ${JSON.stringify(csg.box)}].map((n) => Boolean(doc.get(n)))`);
        assert.deepEqual(left, [false, false, false, true]);

        // ── Draft: construction group, auto-group, sub-element move.
        await W(app, `(() => { a.setWorkbench('draft'); return 1; })()`);
        await sleep(250);
        const wire = await W(app, `(async () => { let n; doc.transact('setup', () => { n = doc.addObject('draft.wire', { props: { Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0]] } }).name; }); await a.recompute(); return n; })()`);
        await selectNames(app, [wire]);
        await flyoutCommand(app, 'draft.addConstruction');
        const cons = await J(app, `(() => { const l = doc.list().find((o) => o.type === 'draft.layer' && o.props.Construction); return { inLayer: Boolean(l?.props.Group.includes(${JSON.stringify(wire)})), dashed: doc.get(${JSON.stringify(wire)}).view.DrawStyle }; })()`);
        assert.deepEqual(cons, { inLayer: true, dashed: 'Dashed' });
        const group = await W(app, `(() => { let n; doc.transact('setup', () => { n = doc.addObject('app.group', { props: { Group: [] } }).name; }); return n; })()`);
        await selectNames(app, []);
        await flyoutCommand(app, 'draft.autoGroup');
        await app.main.waitFor(`Boolean(document.querySelector('select[data-task-field="target"]'))`, { timeout: 8000 });
        await W(app, `(() => { const s = document.querySelector('select[data-task-field="target"]'); s.value = ${JSON.stringify(group)}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await taskOk(app);
        const circle = await W(app, `(async () => { let n; doc.transact('setup', () => { n = doc.addObject('draft.circle', { props: { Radius: 3 } }).name; }); await a.recompute(); return n; })()`);
        assert.ok(await J(app, `doc.get(${JSON.stringify(group)}).props.Group.includes(${JSON.stringify(circle)})`), 'a new object lands in the auto-group');
        // Sub-elements: every vertex and edge selected; one vertex moved by the default vector (10, 0, 0).
        await selectNames(app, [wire]);
        await flyoutCommand(app, 'draft.subelementHighlight');
        const subs = await J(app, `w.state.selection.map((s) => s.sub)`);
        assert.equal(subs.filter((s) => /^Vertex/.test(s)).length, 3, `three vertices (${subs})`);
        assert.equal(subs.filter((s) => /^Edge/.test(s)).length, 2, 'two edges');
        await W(app, `(() => { a.select([{ obj: ${JSON.stringify(wire)}, sub: ${JSON.stringify(subs.find((s) => /^Vertex/.test(s)))} }]); return 1; })()`);
        const pointsBefore = await J(app, `doc.get(${JSON.stringify(wire)}).props.Points`);
        const onBar = await J(app, `(() => { const b = document.querySelector('#toolbar [data-command="draft.move"]'); return Boolean(b && b.offsetParent); })()`);
        if (onBar) await press(app, '#toolbar [data-command="draft.move"]'); else await W(app, `(w.run('draft.move'), 1)`);
        await taskOk(app);
        const pointsAfter = await J(app, `doc.get(${JSON.stringify(wire)}).props.Points`);
        const moved = pointsAfter.map((p, i) => [p[0] - pointsBefore[i][0], p[1] - pointsBefore[i][1], p[2] - pointsBefore[i][2]]).filter((d) => d.some((x) => Math.abs(x) > 1e-9));
        assert.deepEqual(moved, [[10, 0, 0]], `one point moved (${JSON.stringify(pointsAfter)})`);
        await flyoutCommand(app, 'draft.subelementHighlight');
        assert.deepEqual(await J(app, `w.state.selection.map((s) => s.obj + ':' + s.sub)`), [`${wire}:`], 'back to the whole wire');

        // ── Robot: a tool shape on the flange, then both programs.
        await W(app, `(() => { a.setWorkbench('robot'); return 1; })()`);
        await sleep(250);
        const rob = await W(app, `(async () => { let out; doc.transact('setup', () => {
          const robot = doc.addObject('rob.robot', { props: { J5: 45, ToolLength: 80 } }).name;
          const down = (base) => ({ base, axis: [0, 1, 0], angle: 180 });
          const w1 = doc.addObject('rob.waypoint', { props: { Placement: down([900, -150, 500]), MoveType: 'joint', Speed: 90 } }).name;
          const w2 = doc.addObject('rob.waypoint', { props: { Placement: down([900, 150, 500]), MoveType: 'linear', Speed: 300 } }).name;
          const w3 = doc.addObject('rob.waypoint', { props: { Placement: down([800, 150, 600]), MoveType: 'joint', Speed: 45 } }).name;
          const traj = doc.addObject('rob.trajectory', { props: { Robot: robot, Waypoints: [w1, w2, w3] } }).name;
          const tool = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 80, Placement: { base: [-5, -5, 0], axis: [0, 0, 1], angle: 0 } } }).name;
          out = { robot, traj, tool }; }); await a.recompute(); return out; })()`);
        await idle(app);
        await selectNames(app, [rob.robot, rob.tool]);
        await flyoutCommand(app, 'rob.addToolShape');
        await taskOk(app);
        const tooled = await J(app, `(() => { const r = doc.results.get(${JSON.stringify(rob.robot)}); return { tool: r.toolShape ?? null, length: doc.get(${JSON.stringify(rob.robot)}).props.ToolLength, error: r.error?.message ?? null, hidden: doc.get(${JSON.stringify(rob.tool)}).view.Visibility === false }; })()`);
        assert.deepEqual(tooled, { tool: rob.tool, length: 80, error: null, hidden: true });
        await selectNames(app, [rob.traj]);
        const compact = await catchSave(app, () => flyoutCommand(app, 'rob.exportKrlCompact'));
        assert.ok(compact && /_compact\.src$/.test(compact.name), `compact file (${compact?.name})`);
        assert.ok(/^DEF \w+\( \)/m.test(compact.text) && /\bPTP \{/.test(compact.text) && /\bLIN \{/.test(compact.text) && /^END\b/m.test(compact.text), compact.text.slice(0, 400));
        const full = await catchSave(app, () => flyoutCommand(app, 'rob.exportKrlFull'));
        assert.ok(full && /\.src$/.test(full.name) && !/_compact/.test(full.name), `full file (${full?.name})`);
        assert.ok(/&ACCESS RVP/.test(full.text) && /DECL E6AXIS XHOME_/.test(full.text) && /DECL E6POS XP\d/.test(full.text), full.text.slice(0, 400));

        // ── Assembly: activate, shown in the tree.
        await W(app, `(() => { a.setWorkbench('assembly'); return 1; })()`);
        await sleep(250);
        const asm = await W(app, `(async () => { let n; doc.transact('setup', () => { n = doc.addObject('asm.assembly', { props: { Group: [] } }).name; }); await a.recompute(); return n; })()`);
        await selectNames(app, [asm]);
        await flyoutCommand(app, 'asm.activate');
        assert.equal(await J(app, `doc.meta.activeAssembly`), asm);
        assert.ok(await J(app, `Boolean(document.querySelector('.tree-row.active-body[data-tree-obj="${asm}"]'))`), 'the active assembly is marked in the tree');

        // ── Material: the look of a gold box.
        await W(app, `(() => { a.setWorkbench('material'); return 1; })()`);
        await sleep(250);
        const gold = await W(app, `(async () => { let n; doc.transact('setup', () => { n = doc.addObject('part.box', { props: { Length: 5, Width: 5, Height: 5 } }).name; doc.setView(n, 'ShapeColor', '#d4a838'); }); await a.recompute(); return n; })()`);
        await selectNames(app, [gold]);
        await flyoutCommand(app, 'mat.inspectAppearance');
        await taskOk(app);
        assert.ok(await J(app, `w.state.report.some((r) => /(Nearest look|가까운 외관)/.test(r.text) && /Gold|금/.test(r.text))`), 'the nearest look is gold');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'CSG, Draft, robot, assembly and material tools');
      },
    },
  ];
}
