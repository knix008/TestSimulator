// Sheet metal, plastic parts, frames with welds, and inspection, given as one gives them.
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
  'a sheet gets flanges, hems and a flat pattern': async () => {
    q('.dialog .btn')?.click(); await model(); await make('sheet.manage_rules', {}, { name: 'Own', thickness: '1.5', bend_radius: '2' }); const k = await sketch('XY', ['sketch.rectangle.two_point', { p0: [0, 0], p1: [60, 40] }]);
    await make('sheet.flange', { profiles: { type: 'profile', sketch: k, index: 0 } }, { type: 'base' }); const t = (await box())[5]; must(t > 0.5 && t < 4, `${t} thick`);
    await make('sheet.flange', { edges: edge([60, 20, 0]) }, { height: '15' });  { const h = await box(); must(h[5] - h[2] >= 14.9, `${h}`); }
    await make('sheet.hem', { edges: edge([0, 22, 0]) }, { length: '6' }); const bent = await box(); await make('sheet.unfold'); must((await box())[3] > bent[3] + 5, `not flat: ${await box()}`); await make('sheet.refold'); like(await box(), bent, 0.05);
    const flat = (await solid.engine.ask('run', { id: 'sheet.flat_pattern', params: { summary: true } })).result; must(JSON.stringify(flat).length > 40, JSON.stringify(flat)); fine();
  },
  'the corner between two flanges is closed': async () => {
    await model(); const k = await sketch('XY', ['sketch.rectangle.two_point', { p0: [0, 0], p1: [60, 40] }]); await act('sheet.flange', { type: 'base', sketch: k, profiles: 0 }); await act('sheet.flange', { edges: [[60, 20, 0], [30, 0, 0]], height: 15 });
    const [x, , , X] = await box(); const { edges } = (await solid.engine.ask('run', { id: 'model.edges', params: { body: names()[0] } })).result; const up = edges.filter((e) => /^F(\d+):bend\.inner[^|]*\|F\1:(bottom|top)/.test(e.name) || /^F(\d+):bottom[^|]*\|F\1:bend\.inner/.test(e.name)); must(up.length > 1, `${edges.map((e) => e.name).join(' ; ')} ${x} ${X}`);
    let made1 = ''; for (const a of up) for (const b of up) { if (made1 || a === b) continue; await solid.engine.ask('run', { id: 'sheet.corner_join', params: { covering: a.name, covered: b.name } }).then(() => { made1 = [a, b]; }, () => {}); } must(made1, `no two edges make a corner: ${up.map((e) => e.name).join(' ; ')}`);
    await solid.act('edit.undo', {}, true); await made(); const item = (e) => solid.view.items.find((i) => i?.type === 'edge' && i.index === e.index); await make('sheet.corner_join', { covering: item(made1[0]), covered: item(made1[1]) }); must(/Corner/i.test(features()), features()); fine();
  },
  'a sheet is folded, holed and made of a solid': async () => {
    await model(); const k = await sketch('XY', ['sketch.rectangle.two_point', { p0: [0, 0], p1: [80, 40] }]); await act('sheet.flange', { type: 'base', sketch: k, profiles: 0 }); const before = await volume();
    await make('sheet.perforate', {}, { diameter: '4', pitch: '10', cut: 'model' }); must(await volume() < before - 50, 'no holes'); const f = await sketch('XY', line([40, -5], [40, 45])); await make('sheet.fold', { curve: curve('l1', f) }, { angle: '90' }); must((await box())[5] - (await box())[2] > 20, `${await box()}`);
    await model(); await act('solid.box', { corner: [0, 0, 0], length: 60, width: 40, height: 20, operation: 'new' }); await make('sheet.convert', { body: body('Body1'), skip: await face('Body1', [0, 0, 1]), bends: [[30, 0, 0], [30, 40, 0], [0, 20, 0], [60, 20, 0]].map((p) => spot(p)) }); must(await volume() < 60 * 40 * 20 * 0.6, `${await volume()}`); fine();
  },
  'plastic parts get bosses, lips, rests and snap fits': async () => {
    await model(); await act('solid.box', { corner: [0, 0, 0], length: 80, width: 50, height: 25, operation: 'new' }); await act('solid.shell', { faces: [[40, 25, 25]], thickness: 2 }); let v = await volume(); const more = async (what) => { const n = await volume(); must(Math.abs(n - v) > 5, `${what} changes nothing`); v = n; };
    await make('plastic.boss', { position: spot([40, 25, 2]) }, { diameter: '8', height: '12', hole_diameter: '3' }); await more('a boss'); await make('plastic.rest', { position: spot([15, 15, 2]) }, { width: '8', height: '4' }); await more('a rest');
    await make('plastic.snap_fit', { position: spot([65, 25, 2]) }, { length: '12', thickness: '2', width: '6' }); await more('a snap fit'); await make('plastic.lip', { face: { ...await face('Body1', [0, 0, 1], [40, 25, 25]), point: [1, 25, 25] } }, { type: 'lip', width: '1', height: '2' }); await more('a lip');
    await make('plastic.manage_rules', {}, { name: 'Own', draft: '1' }); await make('plastic.assign_rule', { bodies: body('Body1') }, { rule: 'Own' }); fine();
  },
  'a frame is built, trimmed, capped and stiffened': async () => {
    await model(); const k = await sketch('XY', line([0, 0], [300, 0], [300, 200])); await make('frame.member', { lines: [curve('l1', k), curve('l2', k)] }, { profile: 'tube 40x40x3' }); must(names().length === 2, `${names()}`); const [a, b] = names();
    await make('frame.end_cap', { faces: await face(a, [-1, 0, 0]) }, { thickness: '4' }); must(names().length === 3 && close((await box(names()[2]))[0], -4, 1e-6), `${names()} ${await box(names()[2])}`);
    await make('frame.gusset', { supports: [await face(a, [0, 1, 0], [150, 20, 0]), await face(b, [-1, 0, 0], [280, 100, 0])] }, { leg1: '50', leg2: '50', thickness: '5' }); must(names().length === 4 && close(await volume(names()[3]), 50 * 50 / 2 * 5, 2), `${names()} ${await volume(names()[3])}`);
    await make('frame.plate', { face: { ...await face(a, [0, 0, 1], [150, 0, 20]), point: [100, 0, 20] } }, { width: '60', height: '30', thickness: '5' }); must(names().length === 5, `${names()}`);
    await make('frame.rotate_member', { face: await face(b, [0, 0, 1], [300, 100, 20]) }, { angle: '45' }); must((await box(b))[5] > 25, `${await box(b)}`); fine();
  },
  'parts are welded together': async () => {
    await model(); await act('solid.box', { corner: [0, 0, 0], length: 60, width: 40, height: 5, operation: 'new' }); await act('solid.box', { corner: [0, 20, 5], length: 60, width: 5, height: 30, operation: 'new' }); const [a, b] = names();
    await make('weld.create', { picks: [{ ...await face(a, [0, 0, 1]), point: [30, 10, 5] }, { ...await face(b, [0, -1, 0]), point: [30, 20, 15] }] }, { size: '4' }); must(solid.state.welds.length === 1 && !solid.state.welds[0].problem, JSON.stringify(solid.state.welds)); const bead = solid.now.scene.bodies.find((x) => x.weld); must(bead?.corner[1] > 0, 'no bead to be seen');
    await app.run('tab3-tree'); await wait(40); press(`[data-act="weld3-${bead.weld}"]`); await wait(40); must(solid.picked[0]?.type === 'weld' && /용접/.test(q('#right').textContent), q('#right').textContent.slice(0, 80)); await app.run('remove3'); await made(); must(!solid.state.welds.length && !solid.now.scene.bodies.some((x) => x.weld), 'the weld stays'); press('[data-act=undo]'); await wait(80); await made(); must(solid.state.welds.length === 1, 'undo'); fine();
  },
  'everything to inspect tells its answer': async () => {
    await model(); await act('solid.box', { corner: [0, 0, 0], length: 60, width: 40, height: 20, operation: 'new' }); await act('solid.fillet', { edges: [[0, 0, 10]], radius: 5 }); await act('solid.cylinder', { base: [50, 20, 0], diameter: 10, height: 30, axis: 'Z', operation: 'new' }); await act('material.assign', { bodies: ['Body1'], material: 'Steel' });
    const last = () => q('#log').lastElementChild?.textContent ?? ''; const say = async (id, words, picked = []) => { solid.picked = picked; await app.run(`do3-${id}`); await made(); await wait(40); must(words.test(last()), `${id}: ${last()}`); };
    await say('inspect.measure', /mm³/); await say('inspect.center_of_mass', /무게중심/); await say('inspect.interference', /mm³|겹/); await say('inspect.minimum_radius', /5 mm/); await say('inspect.continuity', /G0|G1/i);
    for (const id of ['inspect.zebra', 'inspect.draft', 'inspect.environment_map', 'inspect.curvature_map', 'inspect.accessibility']) { await app.run(`do3-${id}`); await wait(40); must(solid.analysis?.id === id && solid.view.look.mode > 0, `${id} shows nothing`); } await app.run('unlook3'); must(!solid.view.look.mode, 'the stripes stay');
    solid.picked = [await face('Body1', [0, 0, 1])]; await app.run('do3-inspect.isocurve'); await made(); must(solid.isos, 'no lines on the face'); solid.picked = [edge([30, 0, 0])]; await app.run('do3-inspect.curvature_comb'); await made(); must(solid.combs, 'no comb'); await app.run('do3-inspect.section'); must(solid.section, 'no section'); await app.run('unsection3'); fine();
  },
};
