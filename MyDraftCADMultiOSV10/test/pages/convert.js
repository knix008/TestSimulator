// Between drawings and models, both ways, with the real 3D engine.
const { solid } = app;
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
/** Every model is closed, then one of the start page or an empty one. */
const model = async (id = '') => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await made(); await wait(450); };
const act = async (id, params) => { const r = await solid.act(id, params, true); must(r, `${id}: ${q('#log').lastElementChild?.textContent}`); return r; };

const checks = {
  'both ways to convert stand in either toolbar': async () => {
    const pair = (where, flat, solidToo) => { const b = all('#bar .convert .btn'); must(b.length === 2 && b[0].dataset.act === 'to3' && b[1].dataset.act === 'to2', `${where}: ${b.length} buttons`); must(b[0].disabled === !flat && b[1].disabled === !solidToo, `${where}: to 3D ${!b[0].disabled}, to 2D ${!b[1].disabled}`); };
    for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); }
    await blank(); pair('an empty drawing', false, false); enter('rec', '0,0', '80,50', 'k'); await wait(60); pair('a drawing', true, false);
    press('#bar [data-act=to3]'); await until(() => q('[data-dialog=to3]'), 'no window to 3D'); press('[data-dialog=to3] [data-b=ok]'); await until(() => app.view === 'model' && solid.state?.bodies.length === 1, 'no body', 90000); await made(); pair('the model', true, true);
    const models = solid.docs.length; press('#bar [data-act=to3]'); await until(() => q('[data-dialog=to3]'), 'no window over a model'); press('[data-dialog=to3] [data-b=ok]'); await until(() => solid.docs.length === models + 1 && solid.state?.bodies.length === 1, 'no second model', 90000); await made();
    app.show('draw'); pair('back at the drawing', true, true); const tabs = ask('state').tabs.length;
    press('#bar [data-act=to2]'); await until(() => q('[data-dialog=to2]'), 'no window to 2D'); press('[data-dialog=to2] [data-x]'); await wait(60); must(app.view === 'draw' && ask('state').tabs.length === tabs, 'giving up changes something');
    press('#bar [data-act=to2]'); await until(() => q('[data-dialog=to2]'), 'no window to 2D'); press('[data-dialog=to2] [data-b=ok]'); await until(() => app.view === 'draw' && ask('state').tabs.length === tabs + 1 && shapes().length > 4, 'no new drawing', 90000); await made(); await wait(60); pair('the new drawing', true, true);
    for (const w of [1920, 1280, 1000]) for (const v of ['draw', 'model']) { app.show(v); const bar = q('#bar'); bar.style.width = `${w}px`; app.fitBar(); const b = all('#bar .btn').map((x) => x.getBoundingClientRect()); must(b.every((r) => near(r.top + r.height / 2, b[0].top + b[0].height / 2)) && Math.max(...b.map((r) => r.right)) <= bar.getBoundingClientRect().left + w + 1, `${v} ${w}: not in one row, fit ${bar.dataset.fit}, ${b.length} buttons to ${Math.max(...b.map((r) => r.right)) - bar.getBoundingClientRect().left}`); bar.style.width = ''; app.fitBar(); }
    app.show('model'); await act('sketch.create', { plane: 'XY' }); await made(); const bar = q('#bar'); bar.style.width = '1000px'; app.fitBar(); const mid = all('#bar .btn').map((x) => x.getBoundingClientRect()); must(mid.every((r) => near(r.top + r.height / 2, mid[0].top + mid[0].height / 2)) && Math.max(...mid.map((r) => r.right)) <= bar.getBoundingClientRect().left + 1001, `with a sketch open: ${mid.length} buttons, fit ${bar.dataset.fit}`); bar.style.width = ''; app.fitBar();
    app.show('draw'); for (const d of [...solid.docs]) await solid.close(d.id, true); await blank();
  },
  'a drawing becomes a model': async () => {
    await blank(); enter('rec', '10,10', '110,70', 'k', 'ci', '60,40', '15', 'k'); ask('layer_add', { layer: { name: 'centre', color: '#ff0000', width: 0.18, line: 'center' } }); ask('layer_use', { name: 'centre' }); enter('li', '0,40', '120,40'); app.start(''); app.refresh(true); ask('choose', { ids: [] });
    const size = async () => { const f = (await solid.engine.ask('run', { id: 'inspect.measure', params: {} })).result; return f.bodies.reduce((n, b) => n + b.volume_mm3, 0); };
    const go = async (v) => { app.show('draw'); app.run('to3'); await until(() => q('[data-dialog=to3]'), 'no window'); for (const [k, x] of Object.entries(v)) type(`[data-dialog=to3] [data-k=${k}]`, x); press('[data-dialog=to3] [data-b=ok]'); await until(() => app.view === 'model' && q('#notice.show')?.textContent.match(/3D|스케치|solid/) && !q('#wait3')?.textContent, 'no model', 60000); };
    await go({ how: 'solid', high: 8 }); must(solid.state.bodies.length === 1, `${solid.state.bodies.length} bodies`); const want = (100 * 60 - Math.PI * 225) * 8; let got = await size(); must(Math.abs(got - want) < want * 1e-3, `${got}, not ${want}`);
    q('#notice').className = ''; await go({ how: 'walls', high: 30, wall: 2 }); got = await size(); must(got > 2 * 30 * 300 && got < 2 * 30 * 500, `walls: ${got}`);
    q('#notice').className = ''; await go({ how: 'turned' }); got = await size(); must(got > 1e6, `turned: ${got}`); q('#notice').className = ''; await go({ how: 'sketch' }); must(!solid.state.bodies.length && solid.state.sketches.length === 1, 'not a sketch only');
    await blank(); app.run('to3'); await wait(80); must(!q('[data-dialog=to3]') && q('#notice.show.bad'), 'an empty drawing is converted'); for (const d of [...solid.docs]) await solid.close(d.id, true); await blank();
  },
  'a model becomes a drawing of its real size': async () => {
    await model(); await act('solid.box', { corner: [0, 0, 0], length: 900, width: 500, height: 300 }); await act('solid.cylinder', { base: [300, 250, 0], diameter: 100, height: 300, axis: 'Z', operation: 'cut' }); app.run('to2'); await until(() => q('[data-dialog=to2]'), 'no window'); press('[data-dialog=to2] [data-b=ok]'); await until(() => app.view === 'draw' && q('[data-dialog=to2]') === null, 'no drawing', 60000);
    const { paper, dims } = ask('doc'); must(paper.scale > 1 && dims.scale === paper.scale, `1 : ${paper.scale}`); const l = shapes(); const c = l.filter((e) => e.shape.kind === 'circle'); must(c.length === 1 && close(c[0].shape.r, 50, 1e-3), `${c.length} circles, ${c[0]?.shape.r}`); must(l.filter((e) => e.layer === 'hidden').length >= 4, 'no hidden lines'); must(l.filter((e) => e.layer === 'centre').length === 2, 'no centre lines');
    view.now(); const said = view.scene.texts.flatMap((t) => t.lines).map((l) => (typeof l === 'string' ? l : l.map((c) => c.t ?? c[0] ?? c).join(''))); for (const w of ['900', '500', '300']) must(said.some((t) => t === w), `${w} is not told: ${said}`); must(ask('state').current === undefined || app.state.layer === 'visible', app.state.layer);
    for (const d of [...solid.docs]) await solid.close(d.id, true); await blank();
  },
};
