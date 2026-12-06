// Web E2E cases of the drawing, BIM, assembly and CAM parity commands: real mouse clicks and keys on the new
// toolbar flyouts, task panels and fields. The suite passes its helpers in (see web.suite.mjs).
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function drawingBimCamCases({ W, J, press, fresh, sample, idle, taskOk, resultErrors, noErrorPopup }) {
  /** Real click at the centre of an element inside a popup frame. */
  async function pressInFrame(app, kind, selector) {
    const p = await J(app, `(() => { const f = document.querySelector('.web-popup-${kind} iframe'); const e = f?.contentDocument.querySelector(${JSON.stringify(selector)}); if (!e) return null; const a = f.getBoundingClientRect(); const b = e.getBoundingClientRect(); return { x: a.left + b.left + b.width / 2, y: a.top + b.top + b.height / 2 }; })()`);
    assert.ok(p, `${kind}: ${selector} is missing`);
    await app.main.realClick(p.x, p.y);
    await sleep(150);
  }

  /** Opens the toolbar flyout that holds `id` (a real click on its ▾) and picks `id` from it. */
  async function flyoutCommand(app, id) {
    const keys = await J(app, `[...document.querySelectorAll('#toolbar [data-flyout-open]')].map((b) => b.dataset.flyoutOpen)`);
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
    if (!(await W(app, `Boolean(document.querySelector(${JSON.stringify(row)}))`))) await W(app, `(() => { const keep = w.state.selection; a.select([{ obj: ${JSON.stringify(name)} }], { reveal: true }); a.select(keep); return 1; })()`);
    await press(app, row, { modifiers });
    await sleep(150);
  }

  /** Types a value into a task panel field with the mouse and keyboard (select all, type, Tab). */
  async function typeInto(app, selector, text) {
    await press(app, selector);
    await app.main.key('a', 2);
    await app.main.type(String(text));
    await app.main.key('Tab');
    await idle(app);
    await sleep(150);
  }

  return [
    {
      group: 'parity: drawing, BIM, assembly, CAM', name: 'an offset section view goes on a page from the views flyout',
      async run(app) {
        await sample(app, 'td-projection');
        await W(app, `(() => { a.setWorkbench('techdraw'); return 1; })()`);
        await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 });
        await W(app, `(() => { a.select([{ obj: doc.list().find((o) => o.type === 'td.projGroup' || o.type === 'td.view').name }]); return 1; })()`);
        await sleep(200);
        await flyoutCommand(app, 'td.complexSection');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="label"]'))`, { timeout: 8000 });
        await typeInto(app, '[data-task-field="label"]', 'Q');
        await taskOk(app);
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'td.complexSection')`, { timeout: 20000 });
        await idle(app);
        const s = await J(app, `(() => { const o = doc.list().find((x) => x.type === 'td.complexSection'); const r = doc.results.get(o.name); return { label: o.props.SectionLabel, error: r?.error ?? null, cut: r?.value ?? 0 }; })()`);
        assert.equal(s.error, null);
        assert.equal(s.label, 'Q', 'the label typed in the task panel');
        assert.ok(s.cut > 0, 'the cut faces are hatched');
        await app.main.waitFor(`[...document.querySelectorAll('.pv-canvas svg text')].some((t) => t.textContent.trim() === 'Q')`, { timeout: 10000 });
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'offset section');
      },
    },
    {
      group: 'parity: drawing, BIM, assembly, CAM', name: 'a BIM stair from the toolbar follows its step count typed in the task',
      async run(app) {
        await fresh(app, 'arch');
        const onBar = await W(app, `Boolean(document.querySelector('#toolbar [data-command="arch.stairs"]')?.offsetParent)`);
        if (onBar) await press(app, '#toolbar [data-command="arch.stairs"]'); else await flyoutCommand(app, 'arch.stairs');
        await idle(app);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        const stairs = await W(app, `doc.list().find((o) => o.type === 'arch.stairs')?.name ?? null`);
        assert.ok(stairs, 'a stair was made');
        const field = `[data-scope][data-obj="${stairs}"][data-key="NumberOfSteps"]`;
        await app.main.waitFor(`Boolean(document.querySelector(${JSON.stringify(field)}))`, { timeout: 8000 });
        await typeInto(app, field, '12');
        await taskOk(app);
        await idle(app);
        const r = await J(app, `(() => { const o = doc.get(${JSON.stringify(stairs)}); const r = doc.results.get(o.name); return { steps: o.props.NumberOfSteps, height: o.props.Height, riser: o.props.Riser, error: r?.error ?? null, solid: Boolean(r?.shape) }; })()`);
        assert.equal(r.error, null);
        assert.equal(r.steps, 12);
        assert.ok(r.solid);
        assert.ok(Math.abs(r.riser * 12 - r.height) < 0.1, `riser ${r.riser} × 12 = height ${r.height}`);
        await noErrorPopup(app, 'stairs');
      },
    },
    {
      group: 'parity: drawing, BIM, assembly, CAM', name: 'a gears coupling turns the second gear when a simulation drives the first',
      async run(app) {
        await fresh(app, 'assembly');
        // Two pins in a plate, each in a revolute joint (set up directly; the new commands are then used by mouse).
        const names = JSON.parse(await W(app, `(async () => {
          const add = (type, props, label) => doc.transact('setup', () => doc.addObject(type, { props, ...(label ? { label } : {}) }).name);
          const at = (x, y, z) => ({ base: [x, y, z], axis: [0, 0, 1], angle: 0 });
          const box = add('part.box', { Length: 60, Width: 20, Height: 5 });
          const h1 = add('part.cylinder', { Radius: 3, Height: 20, Placement: at(15, 10, -5) });
          const h2 = add('part.cylinder', { Radius: 3, Height: 20, Placement: at(45, 10, -5) });
          const c1 = add('part.cut', { Base: box, Tool: h1 });
          const plate = add('part.cut', { Base: c1, Tool: h2 }, 'Plate');
          const tab = add('part.box', { Length: 6, Width: 2, Height: 10, Placement: at(-3, -1, 0) });
          const shaft = add('part.cylinder', { Radius: 3, Height: 10 });
          const gear = add('part.fuse', { Shapes: [shaft, tab] }, 'Gear');
          await a.recompute();
          const asm = add('asm.assembly', {});
          const parts = [plate, gear, gear].map((s, i) => add('asm.part', { Source: s, Placement: at([0, 15, 45][i], [0, 10, 10][i], 0) }));
          doc.transact('setup', () => { doc.setProp(asm, 'Group', parts); for (const s of [box, h1, h2, c1, plate, tab, shaft, gear]) doc.setView(s, 'Visibility', false); });
          await a.recompute();
          const face = (n, x) => 'Face' + (doc.results.get(n).shape.faces.findIndex((f) => (f.geomType === 'CYLINDRE' || f.geomType === 'CYLINDER') && (x === null || Math.abs(f.center.x - x) < 4)) + 1);
          const joint = (n, x) => add('asm.joint', { JointType: 'revolute', Ref1: { obj: parts[0], subs: [face(parts[0], x)] }, Ref2: { obj: n, subs: [face(n, null)] }, Angle: 0, Drive: true });
          const j1 = joint(parts[1], 15); const j2 = joint(parts[2], 45);
          doc.transact('setup', () => doc.setProp(asm, 'Group', [...parts, j1, j2]));
          await a.recompute();
          return JSON.stringify({ asm, g1: parts[1], g2: parts[2], j1, j2 });
        })()`));
        await pickInTree(app, names.j1);
        await pickInTree(app, names.j2, 2);
        await sleep(200);
        assert.equal(await W(app, `w.menus.enabled('asm.joint.gears')`), true, `gears enabled: ${await W(app, `JSON.stringify({ sel: w.api.selectedObjects?.(), types: doc.list().map((o) => o.type + ':' + o.name), errors: doc.list().filter((o) => doc.results.get(o.name)?.error).map((o) => o.name + ' ' + doc.results.get(o.name).error) })`)}`);
        await flyoutCommand(app, 'asm.joint.gears');
        const coupling = await W(app, `doc.list().find((o) => o.type === 'asm.coupling')?.name ?? null`);
        assert.ok(coupling, 'a gears coupling was made');
        const ratio = `[data-scope][data-obj="${coupling}"][data-key="Ratio"]`;
        await app.main.waitFor(`Boolean(document.querySelector(${JSON.stringify(ratio)}))`, { timeout: 8000 });
        await typeInto(app, ratio, '2');
        await taskOk(app);
        assert.equal(await W(app, `doc.get(${JSON.stringify(coupling)}).props.Ratio`), 2);
        // The simulation: driven by the first joint, from 0 to 45° in a few steps typed in the form.
        await pickInTree(app, names.j1);
        await sleep(200);
        await flyoutCommand(app, 'asm.simulation');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="To"]'))`, { timeout: 8000 });
        await typeInto(app, '[data-task-field="To"]', '45');
        await typeInto(app, '[data-task-field="Steps"]', '3');
        await press(app, '[data-task-ok]');
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'asm.simulation')`, { timeout: 20000 });
        await app.main.waitFor(`Math.abs(window.__myopencad.api.doc().get(${JSON.stringify(names.j1)}).props.Angle - 45) < 1e-6`, { timeout: 30000 });
        await idle(app);
        const s = await J(app, `({ a1: doc.get(${JSON.stringify(names.j1)}).props.Angle, a2: doc.get(${JSON.stringify(names.j2)}).props.Angle, errors: doc.list().filter((o) => doc.results.get(o.name)?.error).length })`);
        assert.equal(s.a1, 45);
        assert.equal(s.a2, -90, 'the second gear turns twice as far the other way');
        assert.equal(s.errors, 0);
        await noErrorPopup(app, 'gear simulation');
      },
    },
    {
      group: 'parity: drawing, BIM, assembly, CAM', name: 'an adaptive clearing op from the flyout is simulated without gouges',
      async run(app) {
        await sample(app, 'cam-plate-job');
        await W(app, `(() => { a.setWorkbench('cam'); a.select([{ obj: doc.list().find((o) => o.type === 'cam.tool' && o.props.ToolType === 'endmill').name }]); return 1; })()`);
        await sleep(200);
        await flyoutCommand(app, 'cam.adaptive');
        await taskOk(app);
        const op = await W(app, `doc.list().filter((o) => o.type === 'cam.adaptive').at(-1)?.name ?? null`);
        assert.ok(op, 'an adaptive op was made');
        const r = await J(app, `(() => { const r = doc.results.get(${JSON.stringify(op)}); return { error: r?.error ?? null, moves: r?.moves?.length ?? 0 }; })()`);
        assert.equal(r.error, null);
        assert.ok(r.moves > 10, `${r.moves} moves`);
        await W(app, `(() => { a.select([{ obj: doc.list().find((o) => o.type === 'cam.job').name }]); return 1; })()`);
        await sleep(200);
        await press(app, '#toolbar [data-command="cam.simulate"]');
        await idle(app);
        await taskOk(app);
        await idle(app);
        const sim = await J(app, `(() => { const o = doc.list().filter((x) => x.type === 'cam.simulation').at(-1); const r = doc.results.get(o.name); return { error: r?.error ?? null, removed: r?.info?.removed ?? 0, gouges: r?.info?.gouges ?? null }; })()`);
        assert.equal(sim.error, null);
        assert.ok(sim.removed > 0, 'material is removed');
        assert.equal(sim.gouges, 0);
        await noErrorPopup(app, 'adaptive simulation');
      },
    },
  ];
}
