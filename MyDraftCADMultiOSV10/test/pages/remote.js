// What Cursor and Claude can do in this window (src/ai/remote.js), without the desktop program.
const { solid } = app;
const { answer } = await import('/src/ai/remote.js');
const good = async (tool, args) => { const r = await answer(app, tool, args); must(!r.bad, `${tool}: ${r.text}`); return r.text ?? r.image; };
const bad = async (tool, args, words) => { const r = await answer(app, tool, args); must(r.bad && r.text.includes(words), `${tool} should say “${words}”: ${r.text}`); };
const checks = {
  'another AI draws, looks and takes back': async () => {
    await blank(); app.home(); await good('new', { kind: 'drawing' }); must(app.view === 'draw' && !app.state.count, 'no empty drawing'); must((await good('help', { topic: 'drawing' })).includes('circle'), 'no help');
    must((await good('draw', { lines: ['rect; 0,0; 100,60', 'circle; 50,30; 10'] })).includes('2 new'), 'not drawn'); must(app.state.count === 2, `${app.state.count} entities`);
    await bad('draw', { lines: ['circle; 0,0; 5', 'nonsense; 1,1'] }, 'nonsense'); must(app.state.count === 2, 'something was left');
    must((await good('look')).includes('"on_show":true'), 'does not tell what is open'); const at = JSON.stringify(app.view2d.at); const p = await good('picture'); must(p.startsWith('iVBOR') && p.length > 2000, 'no picture'); must(JSON.stringify(app.view2d.at) === at, 'the view of the user moved');
    await bad('model', { lines: ['solid.box {}'] }, 'drawing is on show'); await bad('save', {}, 'no file'); await bad('fly', {}, 'no such tool'); await bad('constructor', {}, 'no such tool'); await good('undo'); must(app.state.count === 0, 'not taken back');
  },
  'another AI builds a model and turns it into a drawing': async () => {
    must((await good('help', { topic: 'solid.extrude' })).length > 50, 'no help'); await good('new', { kind: 'model' }); must((await good('help', { topic: 'model' })).includes('solid.box'), 'no help for models');
    must((await good('model', { lines: ['solid.box {"corner":[0,0,0],"length":80,"width":50,"height":10,"operation":"new"}', 'solid.hole {"position":[40,25,10],"diameter":9,"through_all":true}'] })).includes('Box1'), 'the box'); must(solid.state.bodies.length === 1, 'no body');
    for (const l of ['file.export {"path":"C:/x.step","format":"step"}', 'file.save {"path":"x"}']) await bad('model', { lines: [l] }, 'not for a design'); must((await good('measure', { lines: ['model.faces {"body":"Body1"}'] })).length > 60, 'no faces'); must((await good('picture')).startsWith('iVBOR'), 'no picture');
    await good('convert', { to: '2d' }); must(app.view === 'draw' && app.state.count > 8, 'no drawing'); const id = /"id":"(m\d+)"/.exec(await good('look'))[1]; await good('show', { id }); must(app.view === 'model', 'does not come back'); await bad('show', { id: 'm999' }, 'no m999');
    await good('new', { kind: 'drawing' }); await good('draw', { lines: ['rect; 0,0; 40,20'] }); await good('convert', { to: '3d', height: 5 }); must(solid.state.bodies.length === 1, 'no solid');
  },
  'questions wait for each other and for an open dialog': async () => {
    await good('new', { kind: 'drawing' }); await Promise.all([1, 2, 3].map((n) => good('draw', { lines: [`circle; ${n * 20},0; 5`] }))); must(app.state.count === 3, `${app.state.count} circles`);
    app.run('settings-link'); await until(() => q('[data-dialog=settings]'), 'no settings'); must(q('.side-tabs .on').textContent.includes('Claude'), 'another tab'); await bad('undo', {}, 'dialog'); press('.dialog [data-b=cancel]'); await until(() => !q('.dialog'), 'does not close');
  },
};
