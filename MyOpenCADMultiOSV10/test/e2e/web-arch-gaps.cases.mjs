// Web cases of the last BIM commands (src/wb/arch-gaps.js) with real clicks and keys: a structural system from the
// "More elements" drop-down, a wall nudged with the real Ctrl+→ and turned with Ctrl+], moved to the trash and the
// trash emptied, the plain background; the project manager's dialog answered with the mouse, plan views made for
// its levels, a classification picked in its task panel and the preflight checks listed.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function archGapsCases({ W, J, press, fresh, idle, taskOk, resultErrors, noErrorPopup }) {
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
      group: 'BIM tools', name: 'a structural system on an axis grid, a wall nudged with Ctrl+→ and turned with Ctrl+], trash and empty trash, plain background',
      async run(app) {
        await fresh(app, 'arch');
        const made = await W(app, `(async () => { let out; doc.transact('setup', () => {
          const grid = doc.addObject('arch.grid', { props: { XSpacings: [4000, 4000], YSpacings: [3000] } }).name;
          const col = doc.addObject('arch.structure', { props: { Role: 'Column', Width: 300, Depth: 300, Length: 3000 } }).name;
          const wall = doc.addObject('arch.wall', { props: { Length: 2000, Placement: { base: [0, 6000, 0], axis: [0, 0, 1], angle: 0 } } }).name;
          out = { grid, col, wall }; }); await a.recompute(); return out; })()`);
        await selectNames(app, [made.col, made.grid]);
        await flyoutCommand(app, 'arch.structuralSystem');
        await app.main.waitFor(`window.__myopencad.api.doc().list().some((o) => o.type === 'arch.structuralSystem')`, { timeout: 10000 });
        await idle(app);
        const sys = await J(app, `(() => { const o = doc.list().find((x) => x.type === 'arch.structuralSystem'); const r = doc.results.get(o.name); return { count: r?.info?.count, error: r?.error?.message ?? null, hidden: doc.get(${JSON.stringify(made.col)}).view.Visibility === false }; })()`);
        assert.deepEqual(sys, { count: 6, error: null, hidden: true }, 'a column on each of the 3 × 2 crossings');
        // Nudge: the real Ctrl+→ moves the wall one grid step along the plane axis nearest screen-right.
        await selectNames(app, [made.wall]);
        await W(app, `(() => { w.viewport().setView('top', { animate: false }); return 1; })()`);
        await sleep(200);
        const step = await J(app, `Number(w.state.settings.bimNudge) || 0`);
        const before = await J(app, `doc.get(${JSON.stringify(made.wall)}).props.Placement.base`);
        await selectNames(app, [made.wall]);
        await W(app, `(() => { document.activeElement?.blur?.(); return 1; })()`);
        await app.main.key('ArrowRight', 2);
        await idle(app); await sleep(200);
        const after = await J(app, `doc.get(${JSON.stringify(made.wall)}).props.Placement.base`);
        const dx = after[0] - before[0];
        assert.ok(dx > 0 && Math.abs(after[1] - before[1]) < 1e-9 && Math.abs(after[2] - before[2]) < 1e-9, `moved right along X (${before} → ${after}, step ${step || 'grid'})`);
        await app.main.key(']', 2);
        await idle(app); await sleep(200);
        const turned = await J(app, `(() => { const p = doc.get(${JSON.stringify(made.wall)}).props.Placement; return { angle: p.angle, axis: p.axis, base: p.base }; })()`);
        assert.ok(Math.abs(Math.abs(turned.angle) - 90) < 1e-6 && Math.abs(Math.abs(turned.axis[2]) - 1) < 1e-9, `turned a quarter about Z (${JSON.stringify(turned)})`);
        assert.deepEqual(turned.base, after, 'about its own base point');
        // Trash: hidden in a trash group, then deleted.
        await selectNames(app, [made.wall]);
        await flyoutCommand(app, 'bim.trash');
        const trash = await J(app, `(() => { const t = doc.list().find((o) => o.type === 'app.group' && o.props.BimTrash); return { group: t?.props.Group ?? null, hidden: doc.get(${JSON.stringify(made.wall)}).view.Visibility === false }; })()`);
        assert.deepEqual(trash, { group: [made.wall], hidden: true });
        await flyoutCommand(app, 'bim.emptyTrash');
        assert.equal(await J(app, `Boolean(doc.get(${JSON.stringify(made.wall)}))`), false, 'deleted with Empty trash');
        // Plain background on and off.
        await flyoutCommand(app, 'bim.background');
        assert.equal(await J(app, `document.documentElement.classList.contains('vp-plain')`), true);
        assert.equal(await J(app, `(() => { const b = w.viewport().background; return b.top === b.bottom; })()`), true, 'one colour');
        await flyoutCommand(app, 'bim.background');
        assert.equal(await J(app, `document.documentElement.classList.contains('vp-plain')`), false);
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'BIM tools');
      },
    },
    {
      group: 'BIM tools', name: 'project manager dialog, plan views per level, a classification from the task panel and the preflight list',
      async run(app) {
        await fresh(app, 'arch');
        await flyoutCommand(app, 'bim.projectManager');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        await taskOk(app);
        await app.main.waitFor(`window.__myopencad.api.doc().ofType('arch.level').length === 3`, { timeout: 10000 });
        const proj = await J(app, `(() => { const s = doc.ofType('arch.site')[0]; const b = doc.ofType('arch.building')[0]; return { levels: doc.ofType('arch.level').map((l) => l.props.Elevation), inBuilding: b.props.Group.length, siteHas: s.props.Group.length, grid: doc.ofType('arch.grid').length }; })()`);
        assert.deepEqual(proj, { levels: [0, 3000, 6000], inBuilding: 3, siteHas: 2, grid: 1 });
        // A wall in the first level, then plan views for every level.
        const wall = await W(app, `(async () => { let n; doc.transact('wall', () => { const ls = doc.ofType('arch.level'); for (const i of [0, 1]) { const m = doc.addObject('arch.wall', { props: { Length: 5000, Placement: { base: [0, 0, i * 3000], axis: [0, 0, 1], angle: 0 } } }).name; if (!i) n = m; doc.setProp(ls[i].name, 'Group', [...ls[i].props.Group, m]); } }); await a.recompute(); return n; })()`);
        await flyoutCommand(app, 'bim.create2DViews');
        await app.main.waitFor(`window.__myopencad.api.doc().ofType('td.page').length === 2`, { timeout: 15000 });
        await idle(app);
        const views = await J(app, `doc.list().filter((o) => o.type === 'td.archView').map((o) => ({ plane: doc.get(o.props.SectionPlane)?.props.Placement.base[2], error: doc.results.get(o.name)?.error?.message ?? null }))`);
        assert.deepEqual(views.map((v) => v.plane), [1100, 4100], 'the empty top level gets no view');
        assert.ok(views.every((v) => !v.error), JSON.stringify(views));
        // Classification: pick from the list in the task panel (a real click on the select, then the keyboard).
        await W(app, `(() => { a.setWorkbench('arch'); a.select([{ obj: ${JSON.stringify(wall)} }]); return 1; })()`);
        await flyoutCommand(app, 'bim.classification');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        const field = await J(app, `(() => { const s = document.querySelector('select[data-task-field="pick"]'); if (!s) return null; const r = s.getBoundingClientRect(); const i = [...s.options].findIndex((o) => o.value.startsWith('Uniclass 2015: EF_25_10')); return { x: r.left + r.width / 2, y: r.top + r.height / 2, i }; })()`);
        assert.ok(field && field.i > 0, 'the code list is in the task panel');
        await W(app, `(() => { const s = document.querySelector('select[data-task-field="pick"]'); s.focus(); s.selectedIndex = ${field.i}; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await taskOk(app);
        assert.match(await J(app, `doc.get(${JSON.stringify(wall)}).props.Classification`), /^Uniclass 2015: EF_25_10 /);
        // Preflight: its list opens in the task panel; the wall is in a level, so only materials, quantities and the like fail.
        await flyoutCommand(app, 'bim.preflight');
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 8000 });
        const notes = await J(app, `[...document.querySelectorAll('.task-note')].map((e) => e.textContent.trim()).filter(Boolean)`);
        assert.ok(notes.length >= 10, `ten checks listed (${notes.length})`);
        assert.ok(notes.some((t) => t.startsWith('✔')) && notes.some((t) => t.startsWith('✖')), notes.join(' | '));
        await taskOk(app);
        assert.ok((await J(app, `w.state.selection.map((s) => s.obj)`)).includes(wall), 'the failing elements are selected');
        const errs = await resultErrors(app);
        if (errs.length) {
          const info = await J(app, `doc.list().filter((o) => o.type === 'arch.sectionPlane').map((p) => ({ p: p.name, objs: p.props.Objects, z: p.props.Placement.base[2], r: doc.results.get(p.name)?.info, boxes: p.props.Objects.map((n) => doc.results.get(n)?.info?.box ?? doc.results.get(n)?.error?.message ?? null) }))`);
          assert.deepEqual(errs, [], JSON.stringify(info));
        }
        await noErrorPopup(app, 'BIM project');
      },
    },
  ];
}
