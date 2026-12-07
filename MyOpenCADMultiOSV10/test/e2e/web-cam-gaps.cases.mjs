// Web cases of the last CAM commands (src/wb/cam-gaps.js), from the toolbar drop-downs with real clicks and keys:
// a start point typed into the task panel reorders the drilling, a second fixture, an operation switched off; an
// area operation at its workplane's height, a drag knife dressup on it and the loop of edges through a picked edge.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function camGapsCases({ W, J, press, sample, idle, taskOk, resultErrors, noErrorPopup }) {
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
  /** Types into a task panel field (select all, type, Tab). */
  async function typeInto(app, selector, text) {
    await press(app, selector);
    await app.main.key('a', 2);
    await app.main.type(String(text));
    await app.main.key('Tab');
    await sleep(120);
  }
  /** Waits for a condition; on a time-out tells what the page shows (task, selection, notices, the menu). */
  async function waitShown(app, cond, what) {
    await app.main.waitFor(cond, { timeout: 8000 }).catch(async (error) => {
      const info = await J(app, `({ task: w.state.task ? { kind: w.state.task.kind, keys: (w.state.task.form?.fields ?? []).map((f) => f.key) } : null, sel: w.state.selection, notes: [...document.querySelectorAll('.toast, .notification, [class*=notify]')].map((e) => e.textContent.trim()).filter(Boolean).slice(-4), menu: Boolean(document.querySelector('.web-popup-menu iframe')) })`);
      throw new Error(`${what}: ${error.message} ${JSON.stringify(info)}`);
    });
  }
  const named = (app, type) => J(app, `doc.list().filter((o) => o.type === ${JSON.stringify(type)}).map((o) => o.name)`);
  const select = (app, list) => W(app, `(() => { a.select(${JSON.stringify(list.map((x) => (typeof x === 'string' ? { obj: x } : x)))}); return 1; })()`);
  /** Presses OK when the command opened a task panel (a new object may be made without one). */
  async function okIfTask(app) {
    const shown = await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 1500 }).then(() => true, () => false);
    if (shown) await taskOk(app); else await idle(app);
  }

  return [
    {
      group: 'CAM tools', name: 'a start point typed in the task panel starts the drilling at the nearest hole; a second fixture; an operation switched off',
      async run(app) {
        await sample(app, 'cam-plate-job');
        const [drill] = await named(app, 'cam.drilling'); const [pocket] = await named(app, 'cam.pocket'); const [job] = await named(app, 'cam.job');
        const firstHole = () => J(app, `doc.results.get(${JSON.stringify(drill)}).moves.find((m) => m.k === 'cyc').p.slice(0, 2)`);
        assert.deepEqual(await firstHole(), [55, 12], 'the drilling starts at the first hole');
        await select(app, [drill]);
        await flyoutCommand(app, 'cam.setStartPoint');
        await waitShown(app, `Boolean(document.querySelector('[data-task-field="at"]'))`, 'start point form');
        await typeInto(app, '[data-task-field="at"][data-index="0"]', 80);
        await typeInto(app, '[data-task-field="at"][data-index="1"]', 50);
        await taskOk(app);
        await app.main.waitFor(`window.__myopencad.api.doc().get(${JSON.stringify(drill)}).props.UseStartPoint === true`, { timeout: 8000 });
        await idle(app);
        assert.deepEqual(await J(app, `doc.get(${JSON.stringify(drill)}).props.StartPoint`), [80, 50, 0]);
        assert.deepEqual(await firstHole(), [70, 38], 'now the hole nearest (80, 50) comes first');
        // A second work offset: the G55 box ticked with a real click.
        await flyoutCommand(app, 'cam.fixture');
        await waitShown(app, `Boolean(document.querySelector('[data-task-field="G55"]'))`, 'fixtures form');
        await press(app, '[data-task-field="G55"]');
        await taskOk(app);
        await idle(app);
        assert.deepEqual(await J(app, `doc.get(${JSON.stringify(job)}).props.Fixtures`), ['G54', 'G55']);
        assert.deepEqual(await J(app, `doc.results.get(${JSON.stringify(job)}).job.fixtures`), ['G54', 'G55']);
        // The pocket switched off: no moves, out of the job's program.
        await select(app, [pocket]);
        await flyoutCommand(app, 'cam.opActiveToggle');
        await idle(app);
        assert.equal(await J(app, `doc.get(${JSON.stringify(pocket)}).props.Active`), false);
        assert.equal(await J(app, `doc.results.get(${JSON.stringify(pocket)}).moves.length`), 0);
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'CAM start point');
      },
    },
    {
      group: 'CAM tools', name: 'an area operation cuts only at its workplane height, a drag knife dressup goes on it, and a picked edge completes its loop',
      async run(app) {
        await sample(app, 'cam-plate-job');
        const [job] = await named(app, 'cam.job');
        await select(app, [job]);
        await flyoutCommand(app, 'cam.areaWorkplane');
        await okIfTask(app);
        const [wp] = await named(app, 'cam.areaWorkplane');
        assert.ok(wp, 'a workplane');
        const h = await J(app, `doc.get(${JSON.stringify(wp)}).props.Heights[0]`);
        await select(app, [wp]);
        await flyoutCommand(app, 'cam.area');
        await okIfTask(app);
        const [area] = await named(app, 'cam.area');
        await idle(app);
        const zs = await J(app, `[...new Set(doc.results.get(${JSON.stringify(area)}).moves.filter((m) => m.k === 'f').map((m) => m.p[2]))]`);
        assert.deepEqual(zs, [h], `cuts only at the workplane height ${h}`);
        await select(app, [area]);
        await flyoutCommand(app, 'cam.dressDragKnife');
        await okIfTask(app);
        const [knife] = await named(app, 'cam.dressDragKnife');
        await idle(app);
        const k = await J(app, `(() => { const r = doc.results.get(${JSON.stringify(knife)}); const b = doc.results.get(${JSON.stringify(area)}); return { error: r.error ?? null, swivels: r.moves.filter((m) => m.swivel).length, feeds: r.moves.filter((m) => m.k === 'f').length, base: b.moves.filter((m) => m.k === 'f').length }; })()`);
        assert.equal(k.error, null);
        assert.ok(k.swivels >= 4 && k.feeds > k.base, `swivels at the pocket's corners (${JSON.stringify(k)})`);
        // A top edge of the part, then the loop through it.
        const part = await J(app, `doc.get(${JSON.stringify(job)}).props.Model`);
        const edge = await J(app, `(() => { const s = doc.results.get(${JSON.stringify(part)}).shape; const top = Math.max(...s.edges.map((e) => e.startPoint.z)); const i = s.edges.findIndex((e) => e.geomType === 'LINE' && Math.abs(e.startPoint.z - top) < 1e-6 && Math.abs(e.endPoint.z - top) < 1e-6 && Math.abs(e.startPoint.y - e.endPoint.y) < 1e-6 && Math.abs(e.startPoint.y) < 1e-6); return 'Edge' + (i + 1); })()`);
        await select(app, [{ obj: part, sub: edge }]);
        await flyoutCommand(app, 'cam.selectLoop');
        const picked = await J(app, `w.state.selection.map((s) => s.obj + '.' + s.sub)`);
        assert.equal(picked.length, 4, `the top outline (${picked})`);
        assert.ok(picked.includes(`${part}.${edge}`));
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'CAM area');
      },
    },
  ];
}
