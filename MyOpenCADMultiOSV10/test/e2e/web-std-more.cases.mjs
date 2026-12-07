// Web cases of the common commands (src/wb/std-more.js) that need the window: box selection and box zoom with a
// real drag, the clarify-selection menu, selection history, bounding boxes, stereo, full screen, visibility of
// all objects, links made from the selection, the units calculator, the double-click edit mode and the tree.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function stdMoreCases({ W, J, fresh, idle, noErrorPopup }) {
  /** Two boxes: A at the origin, B 60 mm along X (a known scene for picks), shown front-on and fitted. */
  async function twoBoxes(app) {
    await fresh(app, 'part');
    await W(app, `(async () => {
      await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20 } });
      await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20, Placement: { base: [60, 0, 0], axis: [0, 0, 1], angle: 0 } } });
      api.select([]);
      w.viewport().setView('front', { fit: true, animate: false });
      w.viewport().zoomBy(1.6); // room round the boxes: a drag can start beside them, on the view
      return 1;
    })()`);
    await idle(app);
    await sleep(300);
    return J(app, `doc.list().map((o) => o.name)`);
  }
  const rect = (app) => J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const selection = (app) => J(app, `api.selection().map((s) => s.obj + (s.sub ? '.' + s.sub : ''))`);
  /** The screen point of a world point. */
  const screenOf = async (app, p) => { const r = await rect(app); const s = await J(app, `w.viewport().toScreen(${JSON.stringify(p)})`); return { x: r.x + s.x, y: r.y + s.y }; };

  return [
    {
      group: 'common commands', name: 'box selection: a dragged box selects the objects in it, the element box their faces, edges and vertices',
      async run(app) {
        const [a, b] = await twoBoxes(app);
        // Round box A only.
        const p0 = await screenOf(app, [-8, 0, -8]); const p1 = await screenOf(app, [28, 0, 28]);
        W(app, `(w.run('sel.box'), 1)`);
        await app.main.waitFor(`document.querySelector('#viewport-host').dataset.boxTool === 'select'`, { timeout: 4000 });
        await app.main.drag(p0, p1);
        await sleep(250);
        assert.deepEqual(await selection(app), [a], 'only box A');
        // Round both.
        const q1 = await screenOf(app, [90, 0, 28]);
        W(app, `(w.run('sel.box'), 1)`);
        await sleep(100);
        await app.main.drag(p0, q1);
        await sleep(250);
        assert.deepEqual((await selection(app)).sort(), [a, b].sort(), 'both boxes');
        // Elements of A: its front face, the edges and corners seen inside the box.
        W(app, `(w.run('sel.boxElement'), 1)`);
        await sleep(100);
        await app.main.drag(p0, p1);
        await sleep(250);
        const els = await selection(app);
        assert.ok(els.length >= 12 && els.every((s) => s.startsWith(`${a}.`)), `elements of A only (${els.length})`);
        for (const kind of ['Face', 'Edge', 'Vertex']) assert.ok(els.some((s) => s.includes(`.${kind}`)), kind);
        // A plain drag after the box is used up rotates again (the tool does not stay on).
        assert.equal(await J(app, `document.querySelector('#viewport-host').dataset.boxTool ?? ''`), '');
        await noErrorPopup(app, 'box selection');
      },
    },
    {
      group: 'common commands', name: 'box zoom fills the view with the dragged area; Esc or the right button cancels a box',
      async run(app) {
        await twoBoxes(app);
        const before = await J(app, `w.viewport().cameraState()`);
        const p0 = await screenOf(app, [55, 0, -5]); const p1 = await screenOf(app, [85, 0, 25]);
        W(app, `(w.run('view.boxZoom'), 1)`);
        await sleep(100);
        await app.main.drag(p0, p1);
        await sleep(250);
        const after = await J(app, `w.viewport().cameraState()`);
        assert.ok(after.distance < before.distance * 0.7, `closer (${before.distance.toFixed(1)} → ${after.distance.toFixed(1)})`);
        assert.ok(Math.abs(after.target[0] - 70) < 6, `centred on box B (x = ${after.target[0].toFixed(1)})`);
        // Cancel with a right click: nothing changes.
        W(app, `(w.run('view.boxZoom'), 1)`);
        await sleep(100);
        const r = await rect(app);
        await app.main.realClick(r.x + 50, r.y + 50, { button: 'right' });
        await sleep(200);
        assert.equal(await J(app, `document.querySelector('#viewport-host').dataset.boxTool ?? ''`), '', 'cancelled');
        assert.deepEqual(await J(app, `w.viewport().cameraState().distance`), after.distance);
      },
    },
    {
      group: 'common commands', name: 'clarify selection lists what lies under the pointer, the hidden box too; picking an entry selects it',
      async run(app) {
        await fresh(app, 'part');
        // B right behind A seen from the front: B cannot be clicked.
        await W(app, `(async () => {
          await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20 } });
          await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20, Placement: { base: [0, 40, 0], axis: [0, 0, 1], angle: 0 } } });
          w.viewport().setView('front', { fit: true, animate: false }); return 1; })()`);
        await idle(app); await sleep(300);
        const [a, b] = await J(app, `doc.list().map((o) => o.name)`);
        const p = await screenOf(app, [10, 0, 10]);
        await app.main.mouse('mouseMoved', p.x, p.y, { button: 'none' });
        await sleep(150);
        W(app, `(w.run('sel.clarify'), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('.web-popup-menu'))`, { timeout: 5000 });
        // The menu's frame fills in a moment after it opens: ask until its entries are there.
        let items = null;
        for (let i = 0; i < 30 && !(items?.length >= 2); i++) {
          await sleep(100);
          items = JSON.parse(await app.frame('menu', `JSON.stringify([...document.querySelectorAll('.menu-item')].map((x) => ({ id: x.dataset.id, label: x.querySelector('.menu-label')?.textContent ?? '' })))`).catch(() => 'null') ?? 'null');
        }
        assert.ok(items.length >= 2, `${items.length} entries`);
        const labelOf = (n) => J(app, `doc.get(${JSON.stringify(n)}).label`);
        const bLabel = await labelOf(b);
        assert.ok(items[0].label.startsWith(await labelOf(a)), `nearest first: ${items[0].label}`);
        const hidden = items.find((x) => x.label.startsWith(bLabel));
        assert.ok(hidden, `the hidden box is listed: ${items.map((x) => x.label).join(' | ')}`);
        await app.frame('menu', `(() => { document.querySelector('[data-id="${hidden.id}"]').click(); return 1; })()`);
        await sleep(250);
        assert.ok((await selection(app))[0].startsWith(`${b}.`), 'the hidden box is selected');
      },
    },
    {
      group: 'common commands', name: 'selection history goes back and forward; bounding boxes follow the selection',
      async run(app) {
        const [a, b] = await twoBoxes(app);
        await W(app, `(api.select([${JSON.stringify(a)}]), api.select([${JSON.stringify(b)}]), api.select([${JSON.stringify(a)}, ${JSON.stringify(b)}]), 1)`);
        assert.equal(await J(app, `w.menus.enabled('sel.forward')`), false);
        await W(app, `(w.run('sel.back'), 1)`);
        assert.deepEqual(await selection(app), [b]);
        await W(app, `(w.run('sel.back'), 1)`);
        assert.deepEqual(await selection(app), [a]);
        await W(app, `(w.run('sel.forward'), 1)`);
        assert.deepEqual(await selection(app), [b]);
        const settings = await J(app, `w.state.settings.selBoundingBox`);
        try {
          await W(app, `(w.run('sel.boundingBox'), api.select([${JSON.stringify(a)}, ${JSON.stringify(b)}]), 1)`);
          assert.equal(await J(app, `w.viewport().groups.boxes.children.length`), 2, 'a box round each');
          await W(app, `(api.select([]), 1)`);
          assert.equal(await J(app, `w.viewport().groups.boxes.children.length`), 0);
        } finally { await W(app, `(a.updateSettings({ selBoundingBox: ${settings} }), 1)`); }
      },
    },
    {
      group: 'common commands', name: 'hide all, toggle all, random colours, transparency and selectability change many objects in one step',
      async run(app) {
        const [a, b] = await twoBoxes(app);
        const vis = () => J(app, `doc.list().map((o) => o.view.Visibility !== false)`);
        await W(app, `(w.run('view.hideAll'), 1)`);
        assert.deepEqual(await vis(), [false, false]);
        await W(app, `(doc.setView(${JSON.stringify(a)}, 'Visibility', true), w.run('view.toggleAll'), 1)`);
        assert.deepEqual(await vis(), [false, true]);
        await W(app, `(api.undo(), 1)`);
        assert.deepEqual(await vis(), [true, false], 'one undo step');
        await W(app, `(w.run('view.showAll'), api.select([${JSON.stringify(a)}, ${JSON.stringify(b)}]), w.run('view.randomColor'), 1)`);
        const colors = await J(app, `doc.list().map((o) => o.view.ShapeColor)`);
        assert.notEqual(colors[0], colors[1]);
        assert.ok(colors.every((c) => c !== '#ccccd4'));
        await W(app, `(w.run('view.toggleTransparency'), 1)`);
        assert.deepEqual(await J(app, `doc.list().map((o) => o.view.Transparency)`), [70, 70]);
        await W(app, `(w.run('view.toggleTransparency'), w.run('view.toggleSelectable'), 1)`);
        assert.deepEqual(await J(app, `doc.list().map((o) => [o.view.Transparency, o.view.Selectable])`), [[0, false], [0, false]]);
        assert.equal(await J(app, `[...w.viewport().bodies.values()].every((b) => b.pickable === false)`), true, 'the view cannot pick them');
      },
    },
    {
      group: 'common commands', name: 'skip recompute waits for Ctrl+R; a frozen object keeps its shape',
      async run(app) {
        const [a] = await twoBoxes(app);
        const height = () => J(app, `(() => { const r = doc.results.get(${JSON.stringify(a)}); r.info = null; return Math.round(doc.shapeInfo(${JSON.stringify(a)}).BoundBox.ZLength); })()`);
        await W(app, `(w.run('std.skipRecompute'), 1)`);
        await W(app, `(api.transact('h', () => doc.setProp(${JSON.stringify(a)}, 'Height', 50)), 1)`);
        await sleep(400); await idle(app);
        assert.equal(await height(), 20, 'not rebuilt by itself');
        await W(app, `Promise.resolve(w.run('std.recompute')).then(() => 1)`);
        await idle(app); await sleep(200);
        assert.equal(await height(), 50, 'Recompute builds it');
        await W(app, `(w.run('std.skipRecompute'), api.select([${JSON.stringify(a)}]), w.run('std.toggleFreeze'), 1)`);
        assert.equal(await J(app, `Boolean(document.querySelector('#tree-host [data-tree-obj="${a}"] .tree-mark.frozen'))`), true, 'the tree marks it');
        await W(app, `(api.transact('h', () => doc.setProp(${JSON.stringify(a)}, 'Height', 10)), 1)`);
        await sleep(400); await idle(app);
        assert.equal(await height(), 50, 'frozen');
        await W(app, `(w.run('std.toggleFreeze'), 1)`);
        await sleep(400); await idle(app);
        assert.equal(await height(), 10, 'unfrozen: rebuilt');
      },
    },
    {
      group: 'common commands', name: 'cameras: home view, saved camera, working view, 90° turns and stereo display',
      async run(app) {
        await twoBoxes(app);
        const cam = () => J(app, `w.viewport().cameraState()`);
        const home = await J(app, `w.state.settings.homeCamera`);
        try {
          await W(app, `(w.run('view.setHome'), w.viewport().setView('top', { fit: true, animate: false }), w.run('view.home'), 1)`);
          const c1 = await cam();
          assert.ok(Math.abs(c1.dir[1] + 1) < 1e-6, 'back at the home (front) view');
          const up0 = c1.up;
          await W(app, `(w.run('view.rotateLeft'), 1)`);
          const c2 = await cam();
          assert.ok(Math.abs(c2.up[0] * up0[0] + c2.up[1] * up0[1] + c2.up[2] * up0[2]) < 1e-6, 'up turned 90°');
          await W(app, `(w.run('view.rotateRight'), w.run('view.storeView'), w.viewport().setView('iso', { animate: false }), w.run('view.recallView'), 1)`);
          assert.ok(Math.abs((await cam()).dir[1] + 1) < 1e-6, 'working view recalled');
          for (const mode of ['anaglyph', 'rows', 'columns', 'off']) {
            await W(app, `(w.run('view.stereo.${mode}'), 1)`);
            await sleep(150);
            assert.equal(await J(app, `document.querySelector('#viewport-host').dataset.stereo`), mode);
          }
          await noErrorPopup(app, 'stereo');
        } finally { await W(app, `(a.updateSettings({ homeCamera: ${JSON.stringify(home)} }), 1)`); }
      },
    },
    {
      group: 'common commands', name: 'full-screen 3D view hides the bars and panels; Esc brings them back',
      async run(app) {
        await twoBoxes(app);
        await W(app, `Promise.resolve(w.run('view.fullscreen')).then(() => 1)`);
        await sleep(200);
        const shown = await J(app, `['#menubar', '#toolbar', '#left-panel', '#statusbar'].map((s) => getComputedStyle(document.querySelector(s)).display !== 'none')`);
        assert.deepEqual(shown, [false, false, false, false]);
        const r = await rect(app);
        assert.ok(r.y < 5 && r.x < 5, `the view fills the window (${r.x}, ${r.y})`);
        await app.main.key('Escape');
        await sleep(250);
        assert.equal(await J(app, `document.documentElement.classList.contains('view-fullscreen')`), false);
        assert.equal(await J(app, `getComputedStyle(document.querySelector('#toolbar')).display !== 'none'`), true);
      },
    },
    {
      group: 'common commands', name: 'links: make, select linked, select all links, unlink; a new group takes the selection',
      async run(app) {
        const [a, b] = await twoBoxes(app);
        await W(app, `(api.select([${JSON.stringify(a)}]), 1)`);
        await W(app, `Promise.resolve(w.run('link.make')).then(() => 1)`);
        await idle(app); await sleep(200);
        const link = await J(app, `doc.list().at(-1)`);
        assert.equal(link.type, 'app.link');
        assert.equal(await J(app, `Math.round(doc.shapeInfo(${JSON.stringify(link.name)}).Volume)`), 8000);
        await W(app, `(w.run('link.selectLinked'), 1)`);
        assert.deepEqual(await selection(app), [a]);
        await W(app, `(w.run('link.selectAll'), 1)`);
        assert.deepEqual(await selection(app), [link.name]);
        await W(app, `(api.select([${JSON.stringify(a)}]), w.run('sel.instances'), 1)`);
        assert.deepEqual((await selection(app)).sort(), [a, link.name].sort());
        await W(app, `(api.select([${JSON.stringify(link.name)}]), 1)`);
        await W(app, `Promise.resolve(w.run('link.unlink')).then(() => 1)`);
        await idle(app); await sleep(200);
        const last = await J(app, `doc.list().at(-1)`);
        assert.equal(last.type, 'part.feature');
        assert.equal(await J(app, `Boolean(doc.get(${JSON.stringify(link.name)}))`), false, 'the link is gone');
        await W(app, `(api.select([${JSON.stringify(a)}, ${JSON.stringify(b)}]), 1)`);
        await W(app, `Promise.resolve(w.run('std.group')).then(() => 1)`);
        await sleep(200);
        const group = await J(app, `doc.list().find((o) => o.type === 'app.group')`);
        assert.deepEqual(group.props.Group, [a, b]);
        await noErrorPopup(app, 'links');
      },
    },
    {
      group: 'common commands', name: 'units calculator converts as you type; the double-click edit mode opens the placement',
      async run(app) {
        const [a] = await twoBoxes(app);
        W(app, `(w.run('tools.unitsCalc'), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="result"]'))`, { timeout: 5000 });
        assert.equal(await J(app, `document.querySelector('[data-task-field="result"]').value`), '25.4 mm');
        await W(app, `(() => { const i = document.querySelector('[data-task-field="input"]'); i.value = '3 ft'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); const s = document.querySelector('[data-task-field="to"]'); s.value = 'm'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await sleep(150);
        assert.equal(await J(app, `document.querySelector('[data-task-field="result"]').value`), '0.9144 m');
        await W(app, `(document.querySelector('[data-task-cancel]').click(), 1)`);
        const mode = await J(app, `w.state.settings.userEditMode`);
        try {
          await W(app, `(w.run('std.editMode.transform'), 1)`);
          const p = await screenOf(app, [10, 0, 10]);
          await app.main.realClick(p.x, p.y);
          await app.main.realClick(p.x, p.y, { clickCount: 2 });
          await sleep(500);
          const opened = await J(app, `w.state.task?.form?.en === 'Placement'`);
          assert.ok(opened, 'the placement editor opened');
          assert.deepEqual(await J(app, `api.selectedObjects()`), [a]);
        } finally {
          await W(app, `(a.updateSettings({ userEditMode: ${JSON.stringify(mode)} }), document.querySelector('[data-task-cancel]')?.click(), 1)`).catch(() => {});
        }
      },
    },
  ];
}
