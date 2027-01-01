const near = (d) => d / 6371008.8 * 180 / Math.PI;
const checks = {
  'the scale bar and the rulers tell the truth': async () => {
    await land(); const { scale } = app.flat; const s = app.flat.scale(); const [a, b] = [app.flat.toScreen(127.49, 37.5), app.flat.toScreen(127.51, 37.5)]; const { ask } = await import('/src/engine.js'); const d = ask('distance', { points: [[127.49, 37.5], [127.51, 37.5]] }).length; close((b[0] - a[0]) / s, d, d * 0.002, 'metres from pixels'); must(app.flat.bar, 'no scale bar'); must(scale, 'no scale');
    must(/^1:[\d,]+$/.test(q('#ratio').textContent), q('#ratio').textContent);
  },
  'a distance follows the ground': async () => {
    press('[data-act=tool-line]'); await tap([127.48, 37.5]); await tap([127.52, 37.5]); key('Enter'); const s = app.doc.shapes[0]; must(s?.points.length === 2, 'not drawn'); await until(() => app.results[s.id], 'not measured'); const r = app.results[s.id]; close(r.length, 3537, 25, 'length'); must(r.surface > r.length * 1.002, 'the ground is no longer'); must(r.up > 100 && r.down > 0, 'no climbing');
  },
  'an area and its earth are measured': async () => {
    press('[data-act=tool-area]'); for (const p of [[127.49, 37.49], [127.51, 37.49], [127.51, 37.51], [127.49, 37.51]]) await tap(p); key('Enter'); const s = app.doc.shapes.find((x) => x.kind === 'area'); await until(() => app.results[s.id]?.cut !== undefined, 'not measured'); const r = app.results[s.id]; close(r.area, 3.93e6, 0.05e6, 'area'); must(r.surface > r.area, 'the surface is smaller');
    const was = r.cut; type('[data-item=level]', 300); await until(() => app.results[s.id]?.cut > was, 'the level does nothing');
  },
  'a section is drawn and read': async () => {
    press('[data-act=tool-cut]'); await tap([127.48, 37.49]); await tap([127.52, 37.51]); await until(() => q('[data-section]'), 'no graph'); const svg = q('[data-section]'); const r = svg.getBoundingClientRect(); svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + 50 })); must(/m/.test(q('[data-read]').textContent) && app.cross, 'nothing is read'); close(app.cross[0], 127.5, 0.003, 'the place on the map');
    document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })); must(!app.cross, 'the cross stays');
  },
  'what a viewpoint sees is lit': async () => {
    press('[data-act=tool-sight]'); await tap([127.5, 37.5]); const s = app.doc.shapes.at(-1); await until(() => app.results[s.id]?.share !== undefined && app.seen, 'nothing seen'); const r = app.results[s.id].share; must(r > 0.005 && r < 0.99, `${r}`); type('[data-item=eye]', 300); await until(() => app.results[s.id].share > r, 'a tower sees no more'); key('Escape'); key('Escape'); must(!app.seen, 'stays dark');
  },
  'marks have names, colours and heights': async () => {
    press('[data-act=tool-mark]'); await tap([127.505, 37.505]); const m = app.doc.marks[0]; must(m && m.z > 0, 'no mark'); type('[data-item=name]', '전망대'); press('[data-color="#1a8fc4"]'); must(app.doc.marks[0].name === '전망대' && app.doc.marks[0].color === '#1a8fc4', 'not kept'); must(app.v3.marks.length === 1, 'not in 3D'); key('Escape'); key('Escape');
  },
  'things are picked, listed and deleted': async () => {
    await tap([127.5, 37.49]); must(app.sel?.kind === 'shape', 'the edge of the area is not taken'); press('[data-act=measures]'); must(all('#lower tbody tr').length === 4, `${all('#lower tbody tr').length} rows`); key('Delete'); must(app.doc.shapes.length === 3, 'not deleted'); key('z', { ctrlKey: true }); must(app.doc.shapes.length === 4, 'not back');
  },
  'feet and miles': async () => { app.keep({ units: 'ft' }); app.applied(); await wait(60); must(/mi|ft/.test(q('#lower').textContent), 'still metres'); app.keep({ units: 'm' }); app.applied(); await wait(60); must(!/ mi| ft/.test(q('#lower').textContent), 'still feet'); },
  'units of one degree': async () => { const { ask } = await import('/src/engine.js'); close(ask('distance', { points: [[0, 0], [near(1000), 0]] }).length, 1001, 1.5, 'a kilometre on the equator'); },
};
