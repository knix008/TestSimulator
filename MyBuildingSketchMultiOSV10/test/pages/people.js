// Work of several people and other programs, scripts, and changes in words.
const file = () => new TextDecoder().decode(bytes0('save'));
const checks = {
  'phases options and worksets': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); tab('work'); press('[data-act=phases]'); await wait(40); press('[data-dialog=manage] [data-tab=options]'); press('[data-dialog=manage] [data-plus]'); press('[data-dialog=manage] [data-tab=worksets]'); press('[data-dialog=manage] [data-plus]'); await ok('manage');
    const i = app.state.info; must(i.phases.length === 2 && i.options.length === 1 && i.worksets.length === 1, JSON.stringify(i));
    const w = first('wall'); choose(w.id); type('#right [data-key=phase]', '1'); must(first('wall').p.phase === 1, `phase ${first('wall').p.phase}`);
    press('[data-act=phases]'); await wait(40); type('[data-phase]', '0'); await ok('manage'); must(!app.plan.shapes.some((s) => s.id === w.id), 'the new wall shows in the first phase');
    press('[data-act=phases]'); await wait(40); type('[data-phase]', ''); await ok('manage'); must(app.plan.shapes.some((s) => s.id === w.id), 'the wall does not come back');
  },
  'two versions come together': async () => {
    const base = file(); const [a, b] = app.all('wall'); app.do(() => ask0('set', { ids: [a.id], key: 'height', value: 4000 })); const theirs = file();
    app.do(() => ask0('undo')); app.do(() => ask0('set', { ids: [b.id], key: 'height', value: 5000 }));
    const m = await import('/src/share.js'); must(m.merged(app, base, theirs), 'not merged'); const h = (x) => app.all('wall').find((e) => e.id === x).p.height; must(h(a.id) === 4000 && h(b.id) === 5000, `${h(a.id)} ${h(b.id)}`);
  },
  'another building is linked': async () => {
    const text = file(); app.do(() => ask0('link', { text, name: '별동', format: '' })); press('[data-act=links]'); await wait(40); type('[data-dialog=links] [data-k=x]', 20000); await ok('links'); must(app.state.links[0].x === 20000, 'not moved');
    must(app.plan.shapes.some((s) => s.pts.some((p) => p[0] > 19000)), 'not in the plan');
  },
  'files of other programs come in': async () => {
    const ifc = new TextDecoder().decode(bytes0('export', { format: 'ifc', level: app.level })); const n = count('wall'); app.saved = true; await app.openFile('a.ifc', ifc); await wait(100); must(count('wall') === n, `${count('wall')} walls`);
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'WALLS', '10', '0', '20', '9000', '11', '5000', '21', '9000', '0', 'ENDSEC', '0', 'EOF'].join('\n'); const p = app.openFile('b.dxf', dxf); await wait(60); type('[data-dialog=dxf] [data-k=walls]', 'WALLS'); await ok('dxf'); await p; must(count('wall') === n + 1, 'no wall from the drawing');
  },
  'a script builds a pavilion': async () => {
    await blank(); tab('manage'); press('[data-act=script]'); await wait(150); must(document.querySelectorAll('.node').length === 7 && document.querySelectorAll('.board > svg path').length === 4, 'nodes and wires');
    await ok('script', 'run'); must(count('curtain') >= 15 && count('column') === 8, `${count('curtain')} ${count('column')}: ${q('[data-dialog=script] [data-error]').textContent}`); tidy('script');
  },
  'the building changes in words': async () => {
    await ok('script', 'save'); const real = window.fetch; const id = first('column').id; let asked;
    app.keep({ models: [{ id: 'm1', kind: 'ollama', name: '내 모델', url: 'http://localhost:11434', key: '', model: 'first' }], model: 'm1' }); app.bar();
    window.fetch = async (u, o) => { asked = JSON.parse(o.body); return new Response(JSON.stringify({ message: { content: JSON.stringify({ say: '기둥을 높였습니다.', steps: [{ do: 'set', ids: [id], key: 'height', value: 5200 }] }) }, done_reason: 'stop' })); };
    try { choose(id); press('[data-act=aiedit]'); await wait(40); type('[data-dialog=aiedit] [data-wish]', '기둥을 5.2m로'); await ok('aiedit', 'go'); await wait(150); } finally { window.fetch = real; }
    must(!q('[data-dialog=aiedit]'), q('[data-dialog=aiedit] [data-error]')?.textContent); must(app.all('column').find((c) => c.id === id).p.height === 5200, 'not changed'); must(JSON.stringify(asked).includes('5.2m'), 'the wish was not sent');
  },
};
