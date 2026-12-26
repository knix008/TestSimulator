// Surfaces, given as one gives them: a command, picks in the view, values in the form.
const { solid } = app;
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
const model = async (id = '') => { app.run('clearlog'); q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await made(); await wait(450); };
const act = async (id, params) => { const r = await solid.act(id, params, true); must(r, `${id}: ${q('#log').lastElementChild?.textContent}`); return r; };
const size = async () => (await solid.engine.ask('run', { id: 'inspect.measure', params: {} })).result;
const features = () => solid.state.features.map((f) => f.name).join(' ');
const errors = () => all('#log .bad').map((e) => e.textContent).join(' | ');
/** A face of a body whose plane looks this way, nearest to a place. */
const face = async (body, normal, near = [0, 0, 0]) => { const l = (await solid.engine.ask('run', { id: 'model.faces', params: { body } })).result.faces.filter((f) => (normal ? f.plane_normal?.every((v, i) => Math.abs(v - normal[i]) < 1e-4) : true)); const far = (f) => Math.hypot(...f.centroid.map((v, i) => v - near[i])); const f = l.sort((a, b) => far(a) - far(b))[0]; must(f, `no face ${normal} of ${body}`); return { type: 'face', body, index: f.index, point: f.point, normal: f.plane_normal }; };
/** The edge whose middle is nearest to a place, as the view knows it. */
const edge = (near, body) => { const far = (i) => Math.hypot(...i.point.map((v, k) => v - near[k])); const e = solid.view.items.filter((i) => i?.type === 'edge' && (!body || i.body === body)).sort((a, b) => far(a) - far(b))[0]; must(e, 'no edges'); return e; };
const curve = (id, sketch) => { const c = solid.view.items.find((i) => i?.type === 'curve' && i.id === id && (sketch === undefined || i.sketch === sketch)); must(c, `no curve ${id}`); return c; };
const body = (name) => ({ type: 'body', body: name, name });
const spot = (point, name = solid.state.bodies[0].name) => ({ type: 'vertex', body: name, point });
/** A command as one gives it: from the panel, with picks in the view and values in its form. */
const make = async (id, picks = {}, values = {}) => {
  solid.picked = []; await app.run(`do3-${id}`); await until(() => solid.form?.command.id === id, `${id} has no form`); const F = solid.form;
  for (const [k, l] of Object.entries(picks)) { must(F.field(k), `${id} has no ${k}`); F.aimAt(k); for (const i of [l].flat()) { F.at = k; F.pick(i); } }
  for (const [k, v] of Object.entries(values)) { must(F.field(k), `${id} has no ${k}`); F.set(k, v); }
  must(!F.missing().length, `${id} still wants ${F.missing().map((f) => f.k)}`); const asked = JSON.stringify(F.params()); await wait(120); await made(); await solid.finish(); await made(); await wait(30);
  must(!solid.form, `${id}: ${solid.form?.error || q('#log .bad:last-child')?.textContent} — ${asked}`);
};
const sketch = async (plane, ...steps) => { await act('sketch.create', { plane, ...(plane === 'XZ' ? { flip: true } : {}) }); const k = solid.state.sketch; for (const [id, p] of steps) await act(id, p); await act('sketch.finish', {}); return k; };
const line = (...points) => ['sketch.line', { points }];
const names = () => solid.state.bodies.map((b) => b.name);
const volume = async (name) => (await size()).bodies.find((b) => b.name === (name ?? names()[0]))?.volume_mm3 ?? 0;
const box = async (name) => { const b = (await size()).bodies.find((x) => x.name === (name ?? names()[0])).bbox; return [...b.min, ...b.max]; };
const like = (a, b, by = 0.01) => must(a.every((v, i) => Math.abs(v - b[i]) <= by), `${a.map((v) => +v.toFixed(3))} instead of ${b}`);
const fine = () => must(!errors(), errors());

const checks = {
  'curves become surfaces': async () => {
    q('.dialog .btn')?.click(); await model(); const k = await sketch('XY', line([0, 0], [40, 0])); await make('surface.extrude', { curves: curve('l1', k) }, { distance: '20' }); like(await box(), [0, 0, 0, 40, 0, 20]);
    const r = await sketch('XZ', line([60, 0], [70, 30])); await make('surface.revolve', { curves: curve('l1', r), axis: { type: 'axis', name: 'Z' } }, { angle: '180' }); must(names().length === 2, `${names()}`);
    await model(); const a = await sketch('XY', line([0, 0], [40, 0])); await act('construct.plane.offset', { base: 'XY', offset: 30, name: 'Up' }); const b = await sketch('Up', line([0, 10], [40, 20]));
    await make('surface.boundary', { u: [curve('l1', a), curve('l1', b)] }); like(await box(), [0, 0, 0, 40, 20, 30]); fine();
  },
  'a surface is offset, made longer and thick': async () => {
    await model(); const k = await sketch('XY', line([0, 0], [40, 0])); await act('surface.extrude', { sketch: k, curves: ['l1'], distance: 20 });
    await make('surface.extend', { edges: edge([40, 0, 10]) }, { distance: '10' }); like(await box(), [0, 0, 0, 50, 0, 20]);
    await make('surface.offset', { faces: await face('Body1') }, { distance: '5' }); must(names().length === 2 && Math.abs(Math.abs((await box(names()[1]))[1]) - 5) < 1e-6, `${await box(names()[1])}`);
    await make('surface.ruled', { edges: edge([25, 0, 20], 'Body1') }, { distance: '8' }); must(names().length === 3, `${names()}`);
    await make('surface.thicken', { bodies: body('Body1') }, { thickness: '2' }); must(close(await volume(names().at(-1)), 50 * 20 * 2, 0.01) || close(await volume('Body1'), 2000, 0.01), `${JSON.stringify((await size()).bodies.map((b) => [b.name, b.volume_mm3]))}`); fine();
  },
  'a surface is cut, filled and closed': async () => {
    await model(); const k = await sketch('XZ', line([10, 0], [20, 30])); await act('surface.revolve', { sketch: k, curves: ['l1'], axis: 'Z' }); await act('construct.plane.offset', { base: 'XY', offset: 15, name: 'Up' });
    await make('surface.trim', { body: body('Body1'), plane: { type: 'plane', name: 'Up' }, keep: spot([10, 0, 0]) }); like((await box()).slice(4), [15, 15], 0.05);
    await make('surface.patch', { edges: edge([-10, 0, 0]) }); must(names().length === 2, `${names()}`); like(await box(names()[1]), [-10, -10, 0, 10, 10, 0], 0.05);
    await make('surface.patch', { edges: edge([-15, 0, 15], 'Body1') }); await make('surface.stitch', { bodies: names().map(body) }); must(names().length === 1 && close(await volume(), Math.PI * 15 / 3 * (100 + 150 + 225), 30), `${names()} ${await volume()}`); fine();
  },
  'a surface is trimmed by curves and by another one': async () => {
    await model(); const k = await sketch('XY', ['sketch.rectangle.two_point', { p0: [0, 0], p1: [40, 40] }]); await act('surface.patch', { sketch: k, profiles: 0 }); const c = await sketch('XY', ['sketch.circle.center', { center: [20, 20], radius: 8 }]);
    const area = async () => (await size()).bodies.reduce((a, b) => a + (b.area_mm2 ?? b.surface_area_mm2 ?? b.area ?? 0), 0);
    await make('surface.trim', { body: body('Body1'), curves: curve(solid.view.items.find((i) => i?.type === 'curve' && i.sketch === c).id, c), keep: spot([2, 2, 0]) }); const cut = await area(); must(close(cut, 1600 - 64 * Math.PI, 2) || close(cut, 2 * (1600 - 64 * Math.PI), 4), `${cut} ${JSON.stringify((await size()).bodies[0])}`);
    await make('surface.untrim', { face: await face('Body1') }); must(await area() > cut + 100, 'the hole is still there');
    await model(); const a = await sketch('XY', line([0, 0], [40, 0])); await act('surface.extrude', { sketch: a, curves: ['l1'], distance: 20 }); const b = await sketch('XY', line([15, -10], [15, 10])); await act('surface.extrude', { sketch: b, curves: ['l1'], distance: 20 });
    await make('surface.trim', { body: body('Body1'), tool: body('Body2'), keep: spot([5, 0, 10]) }); like(await box('Body1'), [0, 0, 0, 15, 0, 20]); fine();
  },
  'surfaces are joined with a soft one between them': async () => {
    await model(); const a = await sketch('XY', line([0, 0], [40, 0])); await act('surface.extrude', { sketch: a, curves: ['l1'], distance: 20 }); await act('construct.plane.offset', { base: 'XY', offset: 40, name: 'Up' }); const b = await sketch('Up', line([0, 15], [40, 15])); await act('surface.extrude', { sketch: b, curves: ['l1'], distance: 20 });
    await make('surface.blend', { from: edge([20, 0, 20], 'Body1'), to: edge([20, 15, 40], 'Body2') }); must(names().length === 3, `${names()}`); const x = await box(names()[2]); like([x[2], x[5]], [20, 40], 0.05);
    await model(); const k = await sketch('XY', line([0, 0], [40, 0], [40, 30])); await act('surface.extrude', { sketch: k, curves: ['l1'], distance: 20 }); await act('surface.extrude', { sketch: k, curves: ['l2'], distance: 20 }); const [one, two] = names();
    await make('surface.fillet', { a: { ...await face(one), point: [20, 0, 10] }, b: { ...await face(two), point: [40, 15, 10] } }, { radius: '4' }); await make('surface.reverse_normal', { body: body(names()[0]) }); fine();
  },
  'bodies are taken apart into their surfaces': async () => {
    await model(); await act('solid.box', { length: 30, width: 20, height: 4, operation: 'new' }); await make('surface.midsurface', { body: body('Body1') }); must(names().length === 2, `${names()}`); const b = await box(names()[1]); like([b[2], b[5]], [2, 2], 1e-6);
    await model(); await act('solid.box', { length: 30, width: 20, height: 4, operation: 'new' }); await make('surface.unstitch', { body: body('Body1') }); must(names().length === 6, `${names()}`); fine();
  },
};
