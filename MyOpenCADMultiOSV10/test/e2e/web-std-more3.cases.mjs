// Web cases of the third set of common commands (src/wb/std-more3.js): the macro debugger in the editor,
// dragging the transform handle with the mouse, an image mapped on faces, more 3D view windows (tile,
// undock, fullscreen), Customize (a shortcut and a toolbar of one's own) and the document utility's zip.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function stdMore3Cases({ W, J, fresh, idle, noErrorPopup }) {
  async function oneBox(app) {
    await fresh(app, 'part');
    await W(app, `(async () => { await api.create('part.box', { props: { Length: 20, Width: 20, Height: 20 } }); api.select([]); w.viewport().setView('iso', { fit: true, animate: false }); w.viewport().zoomBy(1.4); return 1; })()`);
    await idle(app);
    await sleep(200);
    return J(app, `doc.list()[0].name`);
  }
  const clickEl = async (app, selector) => {
    const r = await J(app, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    assert.ok(r, `${selector} is there`);
    await app.main.realClick(r.x, r.y);
  };
  const submit = (app) => W(app, `(document.querySelector('[data-task-ok]').click(), 1)`);

  return [
    {
      group: 'common commands', name: 'tree with all documents: the other document is listed under the active one; a click on its row switches and selects',
      async run(app) {
        const first = await oneBox(app);
        const firstDoc = await J(app, `doc.label`);
        await W(app, `(async () => { api.newDocument(); await api.create('part.cylinder', { props: { Radius: 5, Height: 10 } }); return 1; })()`);
        await idle(app);
        const keep = await J(app, `Boolean(w.state.settings.treeAllDocs)`);
        try {
          await W(app, `(w.state.leftTab = 'model', a.updateSettings({ showLeftPanel: true, treeAllDocs: true }), api.renderTree?.(), 1)`);
          await sleep(200);
          assert.equal(await J(app, `document.querySelectorAll('#tree-host .tree-other-doc').length`), 1);
          assert.ok(await J(app, `Boolean(document.querySelector('#tree-host .tree-other-doc [data-otree-obj="${first}"]'))`), 'the first document’s box row');
          await clickEl(app, `#tree-host .tree-other-doc [data-otree-obj="${first}"]`);
          await sleep(300);
          assert.equal(await J(app, `doc.label`), firstDoc, 'switched to the first document');
          assert.deepEqual(await J(app, `api.selectedObjects()`), [first]);
          await W(app, `(a.updateSettings({ treeAllDocs: false }), 1)`);
          await sleep(100);
          assert.equal(await J(app, `document.querySelectorAll('#tree-host .tree-other-doc').length`), 0);
        } finally { await W(app, `(a.updateSettings({ treeAllDocs: ${keep} }), 1)`).catch(() => {}); }
        await noErrorPopup(app, 'tree all docs');
      },
    },
    {
      group: 'common commands', name: 'macro debugger: a breakpoint from the gutter stops the macro, shows its variables, steps and continues',
      async run(app) {
        await fresh(app, 'part');
        await W(app, `(() => { a.updateSettings({ consoleLanguage: 'python' }); return 1; })()`);
        try {
          await W(app, `(w.run('macro.edit'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('.py-overlay [data-py-text]'))`, { timeout: 5000 });
          const src = ['def twice(a):', '    b = a * 2', '    return b', 'x = 5', 'y = twice(x)', "print('result', y)"].join('\\n');
          await W(app, `(() => { const ta = document.querySelector('.py-overlay [data-py-text]'); ta.value = "${src}"; ta.dispatchEvent(new Event('input')); return 1; })()`);
          await clickEl(app, '.py-overlay [data-ln="5"]');
          assert.ok(await J(app, `document.querySelector('.py-overlay [data-ln="5"]').classList.contains('bp')`), 'a breakpoint on line 5');
          await clickEl(app, '.py-overlay [data-py-act="debug"]');
          await app.main.waitFor(`document.querySelector('.py-overlay')?.dataset.debug === 'paused'`, { timeout: 90000 });
          assert.equal(await J(app, `api.python.debug.state().paused.line`), 5);
          assert.equal(await J(app, `document.querySelector('.py-overlay [data-var="x"]')?.textContent`), '5');
          assert.ok(await J(app, `document.querySelector('.py-overlay [data-ln="5"]').classList.contains('cur')`), 'the stopped line is marked');
          // Into the function.
          await clickEl(app, '.py-overlay [data-py-act="stepInto"]');
          await app.main.waitFor(`window.__myopencad.api.python.debug.state().paused?.line === 2`, { timeout: 20000 });
          assert.equal(await J(app, `api.python.debug.state().paused.where`), 'twice');
          // F10 in the editor: over to the return line.
          await W(app, `(document.querySelector('.py-overlay [data-py-text]').dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', bubbles: true, cancelable: true })), 1)`);
          await app.main.waitFor(`window.__myopencad.api.python.debug.state().paused?.line === 3`, { timeout: 20000 });
          assert.equal(await J(app, `document.querySelector('.py-overlay [data-var="b"]')?.textContent`), '10');
          await clickEl(app, '.py-overlay [data-py-act="debug"]'); // Continue
          await app.main.waitFor(`!window.__myopencad.api.python.debug.state().running`, { timeout: 20000 });
          assert.match(await J(app, `document.querySelector('#bottom-panel')?.textContent ?? ''`), /result 10/);
          // Stop at the breakpoint ends the run.
          await clickEl(app, '.py-overlay [data-py-act="debug"]');
          await app.main.waitFor(`window.__myopencad.api.python.debug.state().paused?.line === 5`, { timeout: 20000 });
          await clickEl(app, '.py-overlay [data-py-act="stopDebug"]');
          await app.main.waitFor(`!window.__myopencad.api.python.debug.state().running`, { timeout: 20000 });
          assert.equal(await J(app, `document.querySelector('.py-overlay')?.dataset.debug ?? ''`), '');
        } finally {
          await W(app, `(() => { api.python.debug.stop(); document.querySelector('.py-overlay [data-py-act="close"]')?.click(); a.updateSettings({ consoleLanguage: 'js' }); return 1; })()`).catch(() => {});
        }
        await noErrorPopup(app, 'debugger');
      },
    },
    {
      group: 'common commands', name: 'transform handle: a real drag on the X arrow moves the box along X; OK keeps it',
      async run(app) {
        const a = await oneBox(app);
        await W(app, `(api.select([${JSON.stringify(a)}]), w.run('std.transformManip'), 1)`);
        await app.main.waitFor(`document.querySelector('#viewport-host').dataset.gizmo === 'translate'`, { timeout: 5000 });
        await sleep(200);
        // Find a pixel on the X arrow: walk from the handle's centre along the screen direction of +X.
        const spot = await J(app, `(() => {
          const v = w.viewport(); const g = v.gizmo; const c = v.canvas.getBoundingClientRect();
          const o = v.toScreen([0, 0, 0]); const x = v.toScreen([10, 0, 0]);
          const d = [x.x - o.x, x.y - o.y]; const l = Math.hypot(...d); d[0] /= l; d[1] /= l;
          for (let t = 8; t < 260; t += 2) {
            const px = o.x + d[0] * t; const py = o.y + d[1] * t;
            g.controls.camera = v.camera;
            g.controls.pointerHover({ x: (px / c.width) * 2 - 1, y: -(py / c.height) * 2 + 1 });
            if (g.controls.axis === 'X') return { x: c.left + px, y: c.top + py, dx: d[0], dy: d[1] };
          }
          return null;
        })()`);
        assert.ok(spot, 'the X arrow is on the screen');
        await app.main.drag({ x: spot.x, y: spot.y }, { x: spot.x + spot.dx * 80, y: spot.y + spot.dy * 80 });
        await sleep(200);
        const live = await J(app, `w.viewport().gizmo.state().position`);
        assert.ok(live[0] > 1, `the handle moved along X (${live})`);
        assert.ok(Math.abs(live[1]) < 1e-6 && Math.abs(live[2]) < 1e-6, 'and only along X');
        assert.equal((await J(app, `doc.get(${JSON.stringify(a)}).props.Placement.base`))[0], 0, 'not set before OK');
        await submit(app);
        await idle(app);
        const base = await J(app, `doc.get(${JSON.stringify(a)}).props.Placement.base`);
        assert.ok(Math.abs(base[0] - live[0]) < 1e-6, `placement x = ${base[0]}`);
        assert.equal(await J(app, `document.querySelector('#viewport-host').dataset.gizmo ?? ''`), '', 'the handle is gone');
        await W(app, `(api.undo(), 1)`);
        await noErrorPopup(app, 'transform');
      },
    },
    {
      group: 'common commands', name: 'texture mapping puts an image on the faces; more 3D views tile, undock and go fullscreen',
      async run(app) {
        const a = await oneBox(app);
        // A small picture made here stands for the chosen file.
        await W(app, `(() => {
          const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d'); g.fillStyle = '#c03'; g.fillRect(0, 0, 8, 8); g.fillStyle = '#fff'; g.fillRect(0, 0, 4, 4);
          const b64 = c.toDataURL('image/png').split(',')[1]; const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          api.__open = api.openFilesWith; api.openFilesWith = async () => [{ name: 'checker.png', bytes, text: () => '' }];
          return 1; })()`);
        try {
          await W(app, `(api.select([${JSON.stringify(a)}]), w.run('view.textureMapping'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="size"]'))`, { timeout: 5000 });
          await submit(app);
          await sleep(400);
          const tex = await J(app, `doc.get(${JSON.stringify(a)}).view.Texture`);
          assert.equal(tex.mode, 'box'); assert.match(tex.url, /^data:image\/png;base64,/);
          const body = await J(app, `(() => { const b = w.viewport().bodies.get(${JSON.stringify(a)}); return { map: Boolean(b.mesh.material.map), uv: Boolean(b.mesh.geometry.attributes.uv) }; })()`);
          assert.deepEqual(body, { map: true, uv: true });
        } finally { await W(app, `(api.openFilesWith = api.__open, delete api.__open, 1)`); }
        // A second document, then tile: one window per document side by side.
        await W(app, `(async () => { api.newDocument(); await api.create('part.cylinder', { props: { Radius: 5, Height: 10 } }); return 1; })()`);
        await idle(app);
        try {
          const n = await W(app, `Promise.resolve(w.run('window.tile'))`);
          assert.equal(n, 2);
          await sleep(300);
          const wins = await J(app, `api.viewWindows.state()`);
          assert.equal(wins.length, 2);
          assert.ok(wins[0].rect.x + wins[0].rect.w <= wins[1].rect.x + 1, 'side by side');
          assert.equal(await J(app, `document.querySelectorAll('.view-win canvas.vp-canvas').length`), 2, 'each has its own 3D view');
          // A click on the first window's model selects in its document.
          const box = await J(app, `(() => { const win = api.viewWindows.list[0]; const r = win.vp.canvas.getBoundingClientRect(); const c = win.vp.toScreen([10, 10, 10]); return { x: r.left + c.x, y: r.top + c.y, doc: win.doc.label }; })()`);
          const under = await J(app, `(() => { const el = document.elementFromPoint(${box.x}, ${box.y}); return el ? el.tagName + '.' + el.className + ' in ' + (el.closest('.view-win')?.dataset.viewWin ?? 'none') : 'nothing'; })()`);
          await app.main.realClick(box.x, box.y);
          await sleep(200);
          assert.equal(await J(app, `doc.label`), box.doc, `its document is active (clicked ${JSON.stringify(box)} on ${under})`);
          assert.equal((await J(app, `api.selectedObjects()`)).length, 1, 'and the object under the click is selected');
          // Undock, fullscreen, Esc.
          await W(app, `(w.run('view.undock'), 1)`);
          assert.equal(await J(app, `api.viewWindows.active.el.parentElement === document.body && api.viewWindows.active.mode`), 'undocked');
          await W(app, `(w.run('view.winFullscreen'), 1)`);
          await sleep(200);
          const full = await J(app, `(() => { const r = api.viewWindows.active.el.getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; })()`);
          assert.ok(Math.abs(full[0] - full[2]) < 2 && Math.abs(full[1] - full[3]) < 2, `fullscreen ${full}`);
          await W(app, `(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), 1)`);
          await sleep(100);
          assert.equal(await J(app, `api.viewWindows.active.mode`), 'docked');
          await W(app, `(w.run('window.cascade'), 1)`);
          const c = await J(app, `api.viewWindows.state().map((x) => x.rect)`);
          assert.equal(c[1].x - c[0].x, 28);
        } finally {
          await W(app, `(w.run('window.closeViews'), 1)`).catch(() => {});
        }
        assert.equal(await J(app, `document.querySelectorAll('.view-win').length`), 0);
        await noErrorPopup(app, 'views');
      },
    },
    {
      group: 'common commands', name: 'customize: a shortcut of one’s own runs its command; a toolbar of one’s own shows; the document utility zips and rebuilds',
      async run(app) {
        const a = await oneBox(app);
        const keep = await J(app, `({ k: w.state.settings.keyOverrides, t: w.state.settings.customToolbars })`);
        try {
          W(app, `(w.run('std.customize'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="command"]'))`, { timeout: 5000 });
          await W(app, `(() => {
            const set = (k, v) => { const el = document.querySelector('[data-task-field="' + k + '"]'); if (el.type === 'checkbox') el.checked = v; else el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
            set('command', 'std.selectAll'); set('key', 'ctrl+shift+k'); set('tbName', 'Mine'); set('tbItems', 'std.selectAll  # Select all\\n-\\nstd.clearSelection');
            return 1; })()`);
          assert.equal(await J(app, `document.querySelector('[data-task-field="key"]').value`), 'ctrl+shift+k');
          await submit(app);
          await sleep(300);
          assert.equal(await J(app, `w.state.settings.keyOverrides['std.selectAll']`), 'Ctrl+Shift+K');
          assert.ok(await J(app, `Boolean(document.querySelector('#toolbar [data-toolbar="custom.1"] [data-command="std.selectAll"]'))`), 'the toolbar of one’s own');
          await W(app, `(api.select([]), document.querySelector('#viewport-host canvas').focus(), 1)`);
          await app.main.key('K', 10); // Ctrl (2) + Shift (8)
          await sleep(200);
          assert.deepEqual(await J(app, `api.selectedObjects()`), [a], 'Ctrl+Shift+K selected all');
        } finally {
          await W(app, `(a.updateSettings({ keyOverrides: ${JSON.stringify(keep.k ?? {})}, customToolbars: ${JSON.stringify(keep.t ?? [])} }), api.renderToolbar(), 1)`).catch(() => {});
        }
        // Document utility: extract, then create from the zip.
        await W(app, `(() => { api.__saveFile = api.saveFile; window.__zip = null; api.saveFile = async (name, data) => { window.__zip = { name, bytes: Array.from(data) }; return name; }; return 1; })()`);
        try {
          W(app, `(w.run('std.projectUtil'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="action"]'))`, { timeout: 5000 });
          await submit(app);
          await app.main.waitFor(`Boolean(window.__zip)`, { timeout: 5000 });
          assert.match(await J(app, `window.__zip.name`), /-files\.zip$/);
          const docs = await J(app, `api.docCount()`);
          await W(app, `(() => { api.__open = api.openFilesWith; api.openFilesWith = async () => [{ name: 'x.zip', bytes: new Uint8Array(window.__zip.bytes), text: () => '' }]; return 1; })()`);
          W(app, `(w.run('std.projectUtil'), 1)`);
          await app.main.waitFor(`Boolean(document.querySelector('[data-task-field="action"]'))`, { timeout: 5000 });
          await W(app, `(() => { const el = document.querySelector('[data-task-field="action"]'); el.value = 'create'; el.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
          await submit(app);
          await app.main.waitFor(`window.__myopencad.api.docCount() === ${docs + 1}`, { timeout: 8000 });
          await idle(app);
          assert.deepEqual(await J(app, `doc.list().map((o) => o.type)`), ['part.box']);
        } finally {
          await W(app, `(() => { api.saveFile = api.__saveFile; delete api.__saveFile; if (api.__open) { api.openFilesWith = api.__open; delete api.__open; } return 1; })()`);
        }
        await noErrorPopup(app, 'customize');
      },
    },
  ];
}
