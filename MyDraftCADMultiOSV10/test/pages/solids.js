// Drawings become parts one can recognise: from their views, about an axis, by the heights they carry.
const { solid } = app;
const { toModel, toDrawing } = await import('/src/convert.js');
const run = (id, params) => solid.engine.ask('run', { id, params });
const bodies = async () => (await run('inspect.measure', {})).result.bodies;
const volume = async () => (await bodies()).reduce((n, b) => n + b.volume_mm3, 0);
const clear = async () => { for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } };
const errors = () => all('#log .bad').map((e) => e.textContent).join(' | ');
const convert = async (how = 'best') => { must(await toModel(app, { how }), `not converted: ${errors()}`); must(!errors(), errors()); };
const cyl = (base, diameter, height, axis, operation) => ['solid.cylinder', { base, diameter, height, axis, operation, ...(operation === 'new' ? { body_name: 'A' } : { targets: ['A'] }) }];
const box = (corner, length, width, height, operation) => ['solid.box', { corner, length, width, height, operation, ...(operation === 'new' ? { body_name: 'A' } : { targets: ['A'] }) }];
const PARTS = {
  'a boss on a plate': [box([0, 0, 0], 100, 60, 20, 'new'), cyl([40, 30, 20], 30, 25, 'Z', 'join'), cyl([40, 30, 0], 12, 45, 'Z', 'cut'), cyl([85, 15, 0], 8, 20, 'Z', 'cut')],
  'an angle': [box([0, 0, 0], 80, 50, 10, 'new'), box([0, 40, 10], 80, 10, 50, 'join'), cyl([25, 40, 40], 14, 10, 'Y', 'cut'), cyl([20, 15, 0], 9, 10, 'Z', 'cut')],
  'a stepped hole': [box([0, 0, 0], 60, 40, 30, 'new'), cyl([30, 20, 15], 16, 15, 'Z', 'cut'), cyl([30, 20, 0], 8, 15, 'Z', 'cut'), box([0, 0, 20], 60, 8, 10, 'cut')],
  'a turned part': [cyl([0, 0, 0], 80, 12, 'Z', 'new'), cyl([0, 0, 12], 40, 30, 'Z', 'join'), cyl([0, 0, 0], 20, 42, 'Z', 'cut'), cyl([30, 0, 0], 8, 12, 'Z', 'cut'), cyl([-30, 0, 0], 8, 12, 'Z', 'cut')],
  'a slot': [box([0, 0, 0], 90, 40, 16, 'new'), box([20, 14, 0], 50, 12, 16, 'cut'), box([0, 0, 10], 12, 40, 6, 'cut')],
};

const checks = {
  'views of a part become the same part again': async () => {
    q('.dialog .btn')?.click();
    for (const [n, steps] of Object.entries(PARTS)) for (const first of n === 'an angle' ? ['', '1'] : [n === 'a slot' ? '1' : '']) {
      await solid.make('part'); for (const [id, p] of steps) await run(id, p); await solid.took(await solid.engine.ask('state')); const want = await bodies();
      must(await toDrawing(app, { what: 'all', first, hidden: true, sizes: true, frame: true }), `${n}: no drawing`); must(ask('ways').best === 'views', `${n}: ${JSON.stringify(ask('ways'))}`);
      await convert(); const got = await bodies(); must(got.length === 1 && close(got[0].volume_mm3, want[0].volume_mm3, want[0].volume_mm3 * 1e-3), `${n}${first && ', first angle'}: ${got.map((b) => b.volume_mm3)}, not ${want[0].volume_mm3}`);
      // Not its mirror image either: the centre of mass lies as far from the corner.
      const mid = (b) => b.center_of_mass.map((c, i) => c - b.bbox.min[i]); must(mid(got[0]).every((c, i) => close(c, mid(want[0])[i], 0.05)), `${n}: ${mid(got[0])}, not ${mid(want[0])}`); await clear();
    }
  },
  'the side view of a model is seen from the right': async () => {
    await solid.make('part'); await run(...box([0, 0, 0], 80, 50, 10, 'new')); await run(...box([0, 40, 10], 80, 10, 50, 'join')); await solid.took(await solid.engine.ask('state')); await toDrawing(app, { what: 'right', first: '', hidden: false, sizes: false, frame: false });
    const xs = shapes().filter((e) => e.shape.kind === 'line').flatMap((e) => [e.shape.a, e.shape.b]); const [a, b] = [Math.min(...xs.map((p) => p[0])), Math.max(...xs.map((p) => p[0]))]; const top = Math.max(...xs.map((p) => p[1])); const high = xs.filter((p) => close(p[1], top, 0.01)).map((p) => p[0]);
    must(close(b - a, 50, 0.01) && close(Math.max(...high), b, 0.01) && close(Math.min(...high), b - 10, 0.01), `the wall at the back stands at ${high} between ${a} and ${b}`); await clear();
  },
  'the window offers the ways a drawing allows': async () => {
    await sample('bracket'); app.run('to3'); await until(() => q('[data-dialog=to3]'), 'no window'); const how = q('[data-dialog=to3] [data-k=how]'); must(how.value === 'views' && [...how.options].map((o) => o.value).join() === 'views,axis,solid,walls,turned,sketch', `${how.value} of ${[...how.options].map((o) => o.value)}`);
    press('[data-dialog=to3] [data-b=ok]'); await until(() => app.view === 'model' && solid.state?.bodies.length === 1 && !q('#wait3')?.textContent && !solid.engine.busy, 'no model', 60000); const want = 120 * 60 * 14 - 2 * Math.PI * 36 * 14 + (28 * 56 + (Math.PI * 14 ** 2) / 2 - Math.PI * 49) * 16; const got = await volume(); must(close(got, want, want * 1e-3), `${got}, not ${want}`); await clear();
    await sample('shaft'); const main = shapes().filter((e) => (e.shape.kind === 'poly' && e.layer === 'visible' && e.shape.nodes.every((n) => Math.abs(n.p[1]) < 30)) || (e.layer === 'centre' && e.shape.a[1] === 0 && e.shape.b[1] === 0)).map((e) => e.id); ask('choose', { ids: main }); app.refresh(true);
    must(ask('ways', { selected: true }).best === 'axis', JSON.stringify(ask('ways', { selected: true }))); await convert(); const round = [[45, 15], [55, 20], [70, 27.5], [45, 20], [50, 14]].reduce((n, [l, r]) => n + Math.PI * r * r * l, 0); must(close(await volume(), round, round * 1e-3), `${await volume()}, not ${round}`); await clear();
  },
  'every example becomes a model one can recognise': async () => {
    const least = { flange: [1, 150, 150, 50], gears: [2, 0, 0, 28], shaft: [1, 265, 55, 55], bolt: [2, 80, 18, 20], house: [50, 10200, 7700, 2550], front: [20, 15200, 13000, 6300], stairs: [4, 5000, 2200, 3700], roof: [10, 13000, 10000, 3300], site: [28, 80, 50, 13], motor: [50, 200, 100, 16], wiring: [50, 10200, 7700, 2500], amplifier: [30, 150, 100, 10], panel: [40, 600, 200, 800], logic: [12, 200, 60, 10], rosette: [40, 150, 150, 13], snowflake: [4, 120, 120, 20], stars: [60, 300, 170, 17], curves: [12, 290, 180, 16], cubes: [24, 72, 72, 72], clock: [60, 230, 230, 21], box: [10, 200, 130, 150], court: [10, 30, 19, 3.9], chair: [14, 460, 490, 860], board: [30, 690, 330, 17] };
    const slow = [];
    for (const [id, [n, ...size]] of Object.entries(least)) {
      await sample(id); const t = performance.now(); await convert(); const k = ['site', 'court'].includes(id) ? 1000 : 1; const l = await bodies(); must(l.length >= n, `${id}: ${l.length} bodies`);
      const got = [0, 1, 2].map((i) => (Math.max(...l.map((b) => b.bbox.max[i])) - Math.min(...l.map((b) => b.bbox.min[i]))) / k); must(got.every((g, i) => g >= size[i] * 0.98), `${id}: ${got} is less than ${size}`); if (performance.now() - t > 20000) slow.push(id); await clear();
    }
    must(!slow.length, `too slow: ${slow}`); await blank();
  },
};
