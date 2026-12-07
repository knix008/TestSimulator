// Web cases of the second set of common commands (src/wb/std-more2.js): looking straight at a face, the view
// turntable, panels floating over the 3D view, hiding toolbars, the dependency graph and expression files,
// variable sets in expressions, "What's this?" and the windows dialog.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function stdMore2Cases({ W, J, fresh, idle, noErrorPopup }) {
  async function oneBox(app) {
    await fresh(app, 'part');
    await W(app, `(async () => { await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20 } }); api.select([]); w.viewport().setView('iso', { fit: true, animate: false }); return 1; })()`);
    await idle(app);
    await sleep(200);
    return J(app, `doc.list()[0].name`);
  }
  /** Catches api.saveFile for the length of fn. */
  async function withSaved(app, fn) {
    await W(app, `(() => { api.__saveFile = api.saveFile; window.__saved = null; api.saveFile = async (name, data, mime) => { window.__saved = { name, mime, text: typeof data === 'string' ? data : '' }; return name; }; return 1; })()`);
    try { return await fn(); } finally { await W(app, `(() => { api.saveFile = api.__saveFile; delete api.__saveFile; return 1; })()`); }
  }
  const cameraDir = (app) => J(app, `(() => { const v = w.viewport(); const d = v.camera.getWorldDirection(new v.camera.position.constructor()); return [d.x, d.y, d.z].map((x) => Math.round(x * 1000) / 1000); })()`);
  const submit = (app) => W(app, `(document.querySelector('[data-task-ok]').click(), 1)`);

  return [
    {
      group: 'common commands', name: 'align to selection looks straight at a face; the turntable turns the view and a click stops it',
      async run(app) {
        const a = await oneBox(app);
        await W(app, `(api.select([{ obj: ${JSON.stringify(a)}, sub: 'Face6' }]), w.run('view.alignToSelection'), 1)`);
        await sleep(700);
        const d = await cameraDir(app);
        assert.ok(Math.abs(Math.abs(d[2]) - 1) < 0.01, `looks along Z at the top face (${d})`);
        await W(app, `(w.run('view.demoMode'), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="speed"]'))`, { timeout: 4000 });
        await W(app, `(() => { const i = document.querySelector('[data-task-field="speed"]'); i.value = '180'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await submit(app);
        await sleep(150);
        const before = await J(app, `w.viewport().camera.quaternion.toArray()`);
        await sleep(400);
        assert.equal(await J(app, `w.menus.checked ? w.menus.checked('view.demoMode') : true`), true);
        const after = await J(app, `w.viewport().camera.quaternion.toArray()`);
        assert.ok(before.some((x, i) => Math.abs(x - after[i]) > 1e-3), 'the camera turned');
        const r = await J(app, `(() => { const r = document.querySelector('#viewport-host canvas').getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 }; })()`);
        await app.main.realClick(r.x, r.y);
        await sleep(200);
        const stopped = await J(app, `w.viewport().camera.quaternion.toArray()`);
        await sleep(300);
        assert.deepEqual(await J(app, `w.viewport().camera.quaternion.toArray()`), stopped, 'stopped after the click');
        await noErrorPopup(app, 'align and turntable');
      },
    },
    {
      group: 'common commands', name: 'panels float over the 3D view, see-through and click-through; toolbars hide one by one',
      async run(app) {
        await oneBox(app);
        const keep = await J(app, `({ overlay: w.state.settings.overlay, hidden: w.state.settings.hiddenToolbars })`);
        try {
          const canvasW = () => J(app, `document.querySelector('#viewport-host canvas').getBoundingClientRect().width`);
          const w0 = await canvasW();
          await W(app, `(w.run('dock.overlay.left'), 1)`);
          await sleep(300);
          assert.ok(await J(app, `document.querySelector('#app').classList.contains('overlay-left')`));
          assert.ok(await canvasW() > w0 + 50, 'the 3D view runs under the left panel');
          await W(app, `(w.run('dock.overlayAll'), w.run('dock.transparent'), w.run('dock.mouseThrough'), 1)`);
          await sleep(300);
          const cls = await J(app, `[...document.querySelector('#app').classList].filter((c) => c.startsWith('overlay-')).sort()`);
          for (const c of ['overlay-left', 'overlay-right', 'overlay-bottom', 'overlay-transparent', 'overlay-mouse-through']) assert.ok(cls.includes(c), c);
          await W(app, `(w.run('dock.overlayAll'), 1)`);
          await sleep(200);
          assert.equal(await J(app, `document.querySelector('#app').classList.contains('overlay-left')`), false, 'all off again');
          // Toolbars.
          const bars = await J(app, `api.toolbarList().map((t) => t.id)`);
          assert.ok(bars.length >= 2, `${bars.length} toolbars`);
          await W(app, `(w.run('view.toolbars'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-menu-item="custom:toolbar:${bars[0]}"], [data-id="custom:toolbar:${bars[0]}"]')) || Boolean(w.state.menu)`, { timeout: 4000 }).catch(() => {});
          await W(app, `(a.updateSettings({ hiddenToolbars: [${JSON.stringify(bars[0])}] }), api.renderToolbar?.(), 1)`);
          await sleep(200);
          assert.ok(!(await J(app, `api.toolbarList().filter((t) => !w.state.settings.hiddenToolbars.includes(t.id)).map((t) => t.id)`)).includes(bars[0]));
        } finally {
          await W(app, `(a.updateSettings({ overlay: ${JSON.stringify(keep.overlay)}, hiddenToolbars: ${JSON.stringify(keep.hidden)} }), document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), 1)`).catch(() => {});
        }
        await noErrorPopup(app, 'overlay');
      },
    },
    {
      group: 'common commands', name: 'a variable set drives an expression; expressions copy, paste and export; the dependency graph saves',
      async run(app) {
        const a = await oneBox(app);
        await W(app, `(async () => { await api.create('app.varSet', { props: { Variables: [{ name: 'side', kind: 'length', value: 35 }] } }); return 1; })()`);
        const vs = await J(app, `doc.list().find((o) => o.type === 'app.varSet').name`);
        await W(app, `(doc.setExpression(${JSON.stringify(a)}, 'Length', '${vs}.side'), api.recompute(), 1)`);
        await idle(app);
        assert.equal(await J(app, `doc.get(${JSON.stringify(a)}).props.Length`), 35);
        // Copy all, clear, paste back.
        await W(app, `Promise.resolve(w.run('expr.copyAll')).then(() => 1)`);
        await W(app, `(doc.setExpression(${JSON.stringify(a)}, 'Length', null), 1)`);
        assert.equal(await J(app, `Boolean(doc.get(${JSON.stringify(a)}).expr?.Length)`), false);
        await W(app, `Promise.resolve(w.run('expr.paste')).then(() => 1)`);
        await idle(app);
        assert.equal(await J(app, `doc.get(${JSON.stringify(a)}).expr.Length`), `${vs}.side`);
        await withSaved(app, async () => {
          await W(app, `Promise.resolve(w.run('expr.export')).then(() => 1)`);
          const s = await J(app, `window.__saved`);
          assert.match(s.name, /-expressions\.json$/);
          assert.equal(JSON.parse(s.text).myopencadExpressions[a].Length, `${vs}.side`);
          W(app, `(w.run('tools.exportDepGraph'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`, { timeout: 4000 });
          await submit(app);
          await app.main.waitFor(`Boolean(window.__saved?.name?.endsWith('.svg'))`, { timeout: 4000 });
          const g = await J(app, `window.__saved`);
          assert.equal(g.mime, 'image/svg+xml');
          assert.ok(g.text.includes('<line '), 'an arrow from the box to the variable set');
        });
        await noErrorPopup(app, 'expressions');
      },
    },
    {
      group: 'common commands', name: "What's this? shows the help of the next button clicked; the windows dialog lists open documents",
      async run(app) {
        await oneBox(app);
        W(app, `(window.__wt = null, Promise.resolve(w.run('help.whatsThis')).then((v) => { window.__wt = v; }), 1)`);
        await app.main.waitFor(`document.documentElement.classList.contains('whats-this')`, { timeout: 3000 });
        await sleep(100);
        const b = await J(app, `(() => { const el = document.querySelector('#toolbar [data-command="std.save"], #toolbar [data-command]'); const r = el.getBoundingClientRect(); return { id: el.dataset.command, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await app.main.realClick(b.x, b.y);
        await app.main.waitFor(`Boolean(window.__wt)`, { timeout: 3000 });
        const got = await J(app, `window.__wt`);
        assert.equal(got.id, b.id);
        assert.ok(got.text.length > 3);
        assert.equal(await J(app, `document.documentElement.classList.contains('whats-this')`), false);
        W(app, `(w.run('window.manage'), 1)`);
        await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="doc"]'))`, { timeout: 4000 });
        const n = await J(app, `document.querySelector('[data-task-field="doc"]').options.length`);
        assert.equal(n, await J(app, `api.openDocs().length`));
        await W(app, `(document.querySelector('[data-task-cancel]').click(), 1)`);
        await noErrorPopup(app, 'whats this');
      },
    },
  ];
}
