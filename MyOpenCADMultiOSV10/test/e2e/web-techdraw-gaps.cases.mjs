// Web cases of the last drawing commands (src/wb/techdraw-gaps.js), on real pages with real mouse clicks: a
// cosmetic vertex where two clicked edges meet, a clicked edge decorated (restyled) through the task panel, a view
// locked in place against dragging, a dimension given a ⌀ prefix from the toolbar drop-down and a bolt circle drawn
// through three clicked holes.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';

export function techdrawGapsCases({ W, J, press, sample, idle, taskOk, resultErrors, noErrorPopup }) {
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
  const PV = `document.querySelector('.pv-root').pageView`;
  /** The edges of a view frame with their screen ends (and circles with their centre and radius on screen). */
  const frameGeometry = (app, key) => J(app, `(() => {
    const v = ${PV}; const f = v.model.frames.get(${JSON.stringify(key)}); if (!f) return null;
    const r = v.canvas.getBoundingClientRect(); const S = (uv) => { const s = v.toScreen(f.T.toPage(uv)); return [r.left + s[0], r.top + s[1]]; };
    return {
      lines: f.proj.lines.map((l) => ({ ref: l.obj + '.' + l.sub, a: l.a, b: l.b, sa: S(l.a), sb: S(l.b) })),
      circles: (f.proj.circles ?? []).map((c) => ({ ref: c.obj + '.' + c.sub, c: c.c, r: c.r, sc: S(c.c), sr: Math.hypot(...S([c.c[0] + c.r, c.c[1]]).map((x, i) => x - S(c.c)[i])), full: c.full })),
    };
  })()`);
  const at = (l, t) => ({ x: l.sa[0] + (l.sb[0] - l.sa[0]) * t, y: l.sa[1] + (l.sb[1] - l.sa[1]) * t });
  const len = (l) => Math.hypot(l.sb[0] - l.sa[0], l.sb[1] - l.sa[1]);
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;

  return [
    {
      group: 'technical drawing tools', name: 'a vertex where two clicked edges meet, a clicked edge decorated through the task panel, a locked view that does not drag, a ⌀ prefix',
      async run(app) {
        await sample(app, 'td-projection');
        await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 });
        await W(app, `(() => { ${PV}.fit(); return 1; })()`);
        await sleep(300);
        const group = await J(app, `doc.list().find((o) => o.type === 'td.projGroup').name`);
        const key = `${group}|Front`;
        const geo = await frameGeometry(app, key);
        assert.ok(geo, 'the front view is on the page');
        // A horizontal and a vertical edge, both long on screen, that share an end.
        const flat = (l, i) => Math.abs(l.a[i] - l.b[i]) < 1e-6;
        let pair = null;
        for (const h of geo.lines.filter((l) => flat(l, 1) && len(l) > 50)) {
          for (const v of geo.lines.filter((l) => flat(l, 0) && len(l) > 50)) {
            const corner = [h.a, h.b].find((p) => same(p, v.a) || same(p, v.b));
            if (corner) { pair = { h, v, corner }; break; }
          }
          if (pair) break;
        }
        assert.ok(pair, 'a corner of the front view');
        // Vertex at intersection: two real clicks on the edges.
        const cosmetics = () => J(app, `doc.list().filter((o) => o.type === 'td.cosmetic').map((o) => ({ name: o.name, kind: o.props.Kind, pts: o.props.Points, view: o.props.View }))`);
        const before = (await cosmetics()).length;
        await flyoutCommand(app, 'td.vertexAtIntersection');
        let p = at(pair.h, 0.4); await app.main.realClick(p.x, p.y); await sleep(200);
        p = at(pair.v, 0.4); await app.main.realClick(p.x, p.y);
        await app.main.waitFor(`window.__myopencad.api.doc().list().filter((o) => o.type === 'td.cosmetic').length > ${before}`, { timeout: 10000 });
        await idle(app);
        const made = (await cosmetics()).at(-1);
        assert.equal(made.kind, 'Vertex'); assert.equal(made.view, group);
        assert.ok(made.pts.some((q) => Math.hypot(q[0] - pair.corner[0], q[1] - pair.corner[1]) < 1e-3), `the vertex sits on the corner (${JSON.stringify(made.pts)} vs ${pair.corner})`);
        // Decorate the horizontal edge: click, Enter, OK in the task panel.
        await flyoutCommand(app, 'td.decorateLine');
        p = at(pair.h, 0.6); await app.main.realClick(p.x, p.y); await sleep(200);
        await app.main.key('Enter');
        await taskOk(app);
        await app.main.waitFor(`String(window.__myopencad.api.doc().get(${JSON.stringify(group)}).props.EdgeStyles ?? '').includes(${JSON.stringify(pair.h.ref)})`, { timeout: 8000 });
        const decorated = await J(app, `${PV}.model.prims.filter((x) => x.owner === ${JSON.stringify(group)} && x.decorated).length`);
        assert.ok(decorated >= 1, 'the decorated edge is drawn in its own style');
        // Lock the view, then try to drag it by an edge: it stays.
        await W(app, `(() => { a.select([{ obj: ${JSON.stringify(group)} }]); return 1; })()`);
        await flyoutCommand(app, 'td.lockView');
        assert.equal(await J(app, `doc.get(${JSON.stringify(group)}).props.LockPosition`), true);
        const xy = () => J(app, `(() => { const o = doc.get(${JSON.stringify(group)}); return [Number(o.props.X), Number(o.props.Y)]; })()`);
        const was = await xy();
        const from = at(pair.v, 0.5);
        await app.main.drag(from, { x: from.x + 60, y: from.y + 40 });
        await idle(app); await sleep(300);
        assert.deepEqual(await xy(), was, 'a locked view does not move');
        await W(app, `(() => { a.select([{ obj: ${JSON.stringify(group)} }]); return 1; })()`);
        await flyoutCommand(app, 'td.lockView');
        assert.equal(await J(app, `doc.get(${JSON.stringify(group)}).props.LockPosition`), false, 'unlocked again');
        // A ⌀ prefix on a dimension, from the "Dimension layout" drop-down.
        const dim = await J(app, `doc.list().find((o) => o.type === 'td.dimension').name`);
        await W(app, `(() => { a.select([{ obj: ${JSON.stringify(dim)} }]); return 1; })()`);
        await flyoutCommand(app, 'td.prefixDiameter');
        assert.equal(await J(app, `doc.get(${JSON.stringify(dim)}).props.Prefix`), '⌀');
        await app.main.waitFor(`[...document.querySelectorAll('.pv-canvas svg g[data-owner=${JSON.stringify(dim)}] text')].some((t) => t.textContent.startsWith('⌀'))`, { timeout: 8000 });
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'drawing tools');
      },
    },
    {
      group: 'technical drawing tools', name: 'a bolt circle through three clicked holes: a centre-line circle and a radial centre line per hole',
      async run(app) {
        await sample(app, 'td-section-detail');
        await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 });
        await W(app, `(() => { ${PV}.fit(); return 1; })()`);
        await sleep(300);
        const keys = await J(app, `[...${PV}.model.frames.keys()]`);
        // The view with the most equal small full circles (the holes).
        let best = null;
        for (const k of keys) {
          const g = await frameGeometry(app, k);
          const holes = (g?.circles ?? []).filter((c) => c.full !== false && c.sr > 4);
          const byR = new Map();
          for (const c of holes) { const r = c.r.toFixed(3); byR.set(r, [...(byR.get(r) ?? []), c]); }
          for (const list of byR.values()) {
            const distinct = list.filter((c, i) => list.findIndex((d) => same(d.c, c.c)) === i);
            if (distinct.length >= 3 && (!best || distinct.length > best.holes.length)) best = { key: k, holes: distinct };
          }
        }
        assert.ok(best, `a view with three or more equal holes (${keys})`);
        const name = best.key.split('|')[0];
        const before = await J(app, `doc.list().filter((o) => o.type === 'td.cosmetic').length`);
        await flyoutCommand(app, 'td.holeCircle');
        for (const h of best.holes.slice(0, 3)) {
          // On the hole's rim, away from its centre (where centre marks would be picked).
          const a = Math.PI / 4;
          await app.main.realClick(h.sc[0] + Math.cos(a) * h.sr, h.sc[1] - Math.sin(a) * h.sr);
          await sleep(200);
        }
        await app.main.key('Enter');
        await app.main.waitFor(`window.__myopencad.api.doc().list().filter((o) => o.type === 'td.cosmetic').length >= ${before + 4}`, { timeout: 10000 });
        await idle(app);
        const made = await J(app, `doc.list().filter((o) => o.type === 'td.cosmetic').slice(${before}).map((o) => ({ kind: o.props.Kind, style: o.props.Style, view: o.props.View, r: Number(o.props.Radius), c: o.props.Points[0] }))`);
        const circle = made.find((m) => m.kind === 'Circle');
        assert.ok(circle, 'a centre-line circle');
        assert.equal(circle.style, 'Center'); assert.equal(circle.view, name);
        for (const h of best.holes.slice(0, 3)) {
          const d = Math.hypot(h.c[0] - circle.c[0], h.c[1] - circle.c[1]);
          assert.ok(Math.abs(d - circle.r) < 1e-2, `hole centre on the bolt circle (${d} vs ${circle.r})`);
        }
        assert.equal(made.filter((m) => m.kind === 'Line' && m.style === 'Center').length, 3, 'a radial centre line per hole');
        assert.deepEqual(await resultErrors(app), []);
        await noErrorPopup(app, 'bolt circle');
      },
    },
  ];
}
