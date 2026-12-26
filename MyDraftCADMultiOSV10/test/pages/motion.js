// The 3D examples of the start page, made by the real engine, and those that move.
const { solid } = app;
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
/** Every model is closed, then one of the start page or an empty one. */
const model = async (id = '') => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await made(); await wait(450); };
const errors = () => all('#log .bad').map((e) => e.textContent).join(' | ');
const checks = {
  'every example is made without a word of trouble': async () => {
    const { STARTS } = await import('/src/solid/starts.js'); app.run('clearlog'); must(STARTS.filter((t) => t.id).length === 20, `${STARTS.length}`);
    for (const t of STARTS.filter((x) => x.id)) { await model(t.id); const bad = solid.state.features.filter((f) => f.error || f.warning).map((f) => `${f.name}: ${f.error ?? f.warning}`); must(solid.state.bodies.length && !bad.length && !errors(), `${t.id}: ${bad} ${errors()}`); must(Boolean(t.film) === !q('#play3').hidden, `${t.id}: the bar for playing`); must(solid.player.on === Boolean(t.film), `${t.id}: ${solid.player.on ? 'plays' : 'does not play'}`); }
  },
  'mechanisms hold together while they move': async () => {
    const at = (f, k, name, p) => { const m = (k * f.names.length + f.names.indexOf(name)) * 12; must(f.names.includes(name), `no ${name} in ${f.names}`); return [0, 1, 2].map((i) => f.n[m + i * 4] * p[0] + f.n[m + i * 4 + 1] * p[1] + f.n[m + i * 4 + 2] * p[2] + f.n[m + i * 4 + 3]); };
    const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    await model('crank'); let f = await solid.player.frames(); const rod = f.names.find((n) => !['받침', '크랭크', '피스톤'].includes(n)); let reach = [Infinity, -Infinity];
    for (let k = 0; k < f.count; k++) { const pin = at(f, k, '크랭크', [20, 0, 7]); const end = at(f, k, '피스톤', [100, 0, 7]); must(apart(pin, at(f, k, rod, [20, 0, 7])) < 0.01 && apart(end, at(f, k, rod, [100, 0, 7])) < 0.01, `step ${k}: a pin leaves its hole`); must(Math.abs(end[1]) < 0.01 && Math.abs(end[2] - 7) < 0.01, `step ${k}: the piston leaves its way`); reach = [Math.min(reach[0], end[0]), Math.max(reach[1], end[0])]; }
    must(near(reach[0], 60) && near(reach[1], 100), `the stroke is ${reach}`);
    await model('gears'); f = await solid.player.frames(); const turn = (k, i) => Math.atan2(f.n[(k * f.names.length + i) * 12 + 4], f.n[(k * f.names.length + i) * 12]); const wheels = f.names.map((_, i) => i).filter((i) => Math.abs(turn(5, i)) > 1e-4); must(wheels.length === 2, `${wheels.length} turn`); const [a, b] = wheels.map((i) => turn(5, i)).sort((x, y) => Math.abs(y) - Math.abs(x)); must(Math.abs(a / b + 2) < 0.001, `the ratio is ${a / b}`);
  },
  'a mechanism plays, waits, goes where the slider is and rests': async () => {
    await model('scissor'); const p = solid.player; const sum = () => { solid.view.paintNow(); const c = document.createElement('canvas'); c.width = 200; c.height = 120; const g = c.getContext('2d'); g.drawImage(solid.view.canvas, 0, 0, 200, 120); return g.getImageData(0, 0, 200, 120).data.reduce((n, v, i) => (n + v * (i % 9973)) % 1e9, 0); };
    must(p.on, 'does not play when it opens'); const was = p.at; await until(() => p.at !== was, 'stands still'); press('[data-act=play3]'); must(!p.on, 'goes on'); const s = q('[data-at3]'); s.value = 500; s.dispatchEvent(new Event('input', { bubbles: true })); await wait(80); must(near(p.at, 0.5, 0.001), `at ${p.at}`); const high = sum(); press('[data-act=rest3]'); await wait(60); must(!solid.view.poses && sum() !== high, 'does not go back'); const steps = solid.state.features.length; key('p'); await until(() => p.on, 'P does not start it'); must(!solid.state.undo?.includes('Play') && solid.state.features.length === steps, 'the model was changed'); await app.run('do3-solid.box'); must(!p.on && !solid.view.poses, 'plays under a command'); solid.stop(true); app.keep({ play3: false }); await model('door'); must(!p.on && !q('#play3').hidden, 'plays although it should not'); app.keep({ play3: true });
  },
  'an assembly comes apart and goes together again': async () => {
    await model('crank'); await app.run('do3-explode.create'); await wait(200); await solid.finish(); await made(); const p = solid.player;
    await until(() => p.study?.view && p.on, 'does not come apart when it is made'); const f = await p.frames(); const place = (k, i) => [3, 7, 11].map((c) => f.n[(k * f.names.length + i) * 12 + c]); const far = (a, b) => f.names.map((_, i) => Math.hypot(...place(a, i).map((v, c) => v - place(b, i)[c])));
    must(f.count === 4 && Math.max(...far(0, 1)) > 5, `nothing moves apart: ${far(0, 1)}`); must(Math.max(...far(1, 2)) < 1e-6 && Math.max(...far(0, 3)) < 1e-6, 'does not come back'); must(all('[data-study3] option').length === 2, 'the motion is gone from the bar');
    const s = q('[data-study3]'); s.value = String(p.doc.studies[0].id); s.dispatchEvent(new Event('change', { bubbles: true })); await until(() => p.on && p.study.id === p.doc.studies[0].id, 'the motion does not play again'); press('[data-act=rest3]');
  },
  'the way of a point is drawn': async () => {
    await model('crank'); await app.run('do3-motion.trace'); await until(() => solid.form, 'no form'); const f = solid.form; must(f.values.study === solid.player.study.id, 'the motion is not chosen'); f.pick({ type: 'vertex', body: '피스톤', at: [100, 0, 7], point: [100, 0, 7] }); for (const s of all('#form3 select')) s.dispatchEvent(new Event('change', { bubbles: true })); await wait(200); must(!f.missing().length && f.values.occurrence, `still needs ${f.missing().map((x) => x.k)}`); await solid.finish(); await until(() => solid.view.noted?.trace, `not drawn ${errors()}`);
  },
  'the steps are shown one after another': async () => {
    await model('bracket'); const n = solid.state.features.length; const seen = new Set(); let on = true; const done = app.run('do3-timeline.play').finally(() => { on = false; }); while (on) { seen.add(solid.state.marker ?? n); await wait(30); } await done; await made(); must(seen.size >= n - 1, `seen ${[...seen]} of ${n}`); must((solid.state.marker ?? n) === n, `ends at ${solid.state.marker}`);
  },
  'curves in space are drawn': async () => { await model('fourbar'); must(solid.now.scene.sketches.some((k) => k.curves.some((c) => c.wire && c.at[1] > 60)), 'no way of the tip'); must(solid.view.parts.some((x) => x.kind === 'curve'), 'not drawn'); },
};
