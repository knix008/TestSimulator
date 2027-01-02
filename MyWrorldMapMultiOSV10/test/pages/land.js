const R = Math.PI / 180;
/** The land of the test server (xtask/src/serve.rs). */
const truth = (lon, lat) => { const s = Math.sin(lat * R); const x = (lon + 180) / 360 * 40075016; const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 40075016; return 500 + 260 * Math.sin(x / 2600) * Math.cos(y / 3100) + 130 * Math.sin(x / 900 + y / 1300) + 40 * Math.sin(x / 310) * Math.sin(y / 270); };
const checks = {
  'heights of the service stand in 3D at their places': async () => {
    await land();
    for (const p of [[127.5, 37.5], [127.48, 37.49], [127.52, 37.515], [127.47, 37.48]]) { const [x, y] = app.xy(p); close(app.v3.heightAt(x, y), truth(...p), 3, `height at ${p}`); }
  },
  'the map, houses and names lie on it': async () => {
    must(app.v3.painter.hasMap && app.scene.cloth.width > 500, 'no map'); must(app.scene.houses > 100, `${app.scene.houses} houses`); must(app.v3.names.length && app.v3.names[0].say === '시험마을', 'no names');
    must(app.v3.painter.g.getError() === 0, 'a WebGL error');
  },
  'every building has its roof and its parts': async () => {
    const t = app.scene.told; must(t.measured > 50 && t.storeys > 10 && t.guessed > 10, JSON.stringify(t)); must(app.scene.houses > t.measured + t.storeys + t.guessed, 'no parts');
    must(app.log.some((l) => /건물 .*채|buildings:/.test(JSON.stringify(l))), 'nobody is told how the heights were found');
  },
  'trees, bridges, walls and masts stand on it': async () => {
    const t = app.scene.stand; must(t.trees > 100 && t.bridges && t.walls && t.masts && app.v3.painter.treeN === t.trees, JSON.stringify(t)); app.v3.frame(); must(app.v3.painter.g.getError() === 0, 'a WebGL error');
    press('[data-doc="look.things"]'); await until(() => app.scene.stand.trees === 0 && !app.v3.painter.treeN, 'they stay'); must(app.scene.houses > 100, 'the houses went too'); key('z', { ctrlKey: true }); await until(() => app.scene.stand.trees > 100, 'they do not come back');
  },
  'the picture shows the land': async () => {
    const c = await app.v3.picture(600, false); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 400) seen.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4); must(seen.size > 25, `only ${seen.size} colours`);
  },
  'a click finds the place in both views': async () => {
    await tap([127.495, 37.505]); await until(() => app.spot?.z !== undefined, 'nothing found'); close(app.spot.lon, 127.495, 0.0005, 'longitude'); close(app.spot.z, truth(127.495, 37.505), 4, 'height');
    const [x, y] = app.xy([127.505, 37.5]); const [u, v] = app.v3.place(x, y, app.v3.heightAt(x, y)); const r = q('#three canvas').getBoundingClientRect(); app.spot = null;
    await tap({ clientX: r.left + u, clientY: r.top + v }, q('#three canvas')); await until(() => app.spot?.z !== undefined, 'nothing found in 3D'); close(app.spot.lat, 37.5, 0.004, 'latitude in 3D');
  },
  'every surface can be chosen': async () => {
    for (const o of all('[data-doc="look.mode"] option').map((e) => e.value)) { type('[data-doc="look.mode"]', o); await wait(60); must(app.doc.look.mode === o && app.v3.looks.mode === o, o); app.v3.frame(); must(app.v3.painter.g.getError() === 0, `${o}: a WebGL error`); }
    type('[data-doc="look.mode"]', 'heat'); await until(() => app.heat, 'no hours of sun'); must(app.heat.most > 10 && app.heat.most < 15, `${app.heat.most} hours`); type('[data-doc="look.mode"]', 'map');
  },
  'contours are drawn at round heights': async () => {
    press('#bar [data-act=toggle-contours]'); await until(() => app.flat.contours, 'no contours'); must(app.flat.contours.data.length > 100, 'empty'); must(q('[data-doc="look.step"]'), 'no field'); type('[data-doc="look.step"]', 25); await until(() => app.flat.contours?.step === 25, 'other step'); press('#bar [data-act=toggle-contours]'); await until(() => !app.flat.contours, 'they stay');
  },
  'moving the area makes new land and can be undone': async () => {
    const was = app.doc.region.lon; type('[data-doc="region.lon"]', '127.52'); must(app.stale, 'not stale'); await made(); close(app.scene.land.region.lon, 127.52, 1e-6, 'land'); key('z', { ctrlKey: true }); await made(); close(app.scene.land.region.lon, was, 1e-6, 'undone');
  },
  'the frame is drawn and pulled with the mouse': async () => {
    press('[data-act=tool-area-new]'); const c = q('#flat canvas'); const [a, b] = [spotOf([127.485, 37.51]), spotOf([127.515, 37.49])];
    send(c, 'pointerdown', a); for (const t of [0.3, 0.7, 1]) send(c, 'pointermove', { clientX: a.clientX + (b.clientX - a.clientX) * t, clientY: a.clientY + (b.clientY - a.clientY) * t }); send(c, 'pointerup', b); await wait(50);
    close(app.doc.region.w, 2650, 60, 'width'); close(app.doc.region.lon, 127.5, 0.001, 'middle'); must(app.tool === 'select', 'the tool stays'); await made();
  },
  'heights times raises the picture, not the numbers': async () => {
    const z = app.scene.land.max; type('[data-doc="look.up"]', 3); await wait(60); must(app.v3.looks.up === 3 && app.scene.land.max === z, 'the land changed'); press('[data-act=look-usual]'); must(app.doc.look.up === 1, 'not reset');
  },
  'missing tiles are told, not hidden': async () => {
    const keep = globalThis.__MYWORLD_FAKE__; globalThis.__MYWORLD_FAKE__ = `${location.origin}/none/`; app.saved = true;
    await app.opened(app.fresh({ region: { lon: 10, lat: 50, w: 4000, h: 4000 } })); globalThis.__MYWORLD_FAKE__ = keep;
    must(app.log.some((l) => l.kind === 'error'), 'nothing was said'); must(app.stale, 'pretends to have land'); app.log = [];
  },
};
