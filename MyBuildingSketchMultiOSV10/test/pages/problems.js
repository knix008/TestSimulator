// The lower panel lists every problem, found beside the page; what can be put right, it puts right.
const list = () => app.review.list.map((x) => x.rule);
const settled = () => until(() => !app.review.busy && Object.keys(app.review.parts).length === 7 && !Object.values(app.review.parts).some((p) => p.old), 'the review does not end');
const checks = {
  'problems stand in the lower panel by themselves': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); app.keep({ bottom: true }); await box(); app.run('rooms'); app.lower(); app.arrange();
    must(!q('#lower').hidden && q('#lower .tabs .on').dataset.act === 'check', 'the panel does not start with the problems'); await settled();
    must(list().includes('no-footing') && list().includes('open-top'), list().join(' ')); must(q('#lower .group.warning'), 'nothing listed'); must(/[0-9]/.test(q('#status .trouble').textContent), 'not in the status line'); tidy('problems');
  },
  'a line opens its elements and finds them': async () => {
    const g = q('#lower [data-group$="no-footing"]'); g.click(); must(q('#lower .item'), 'does not open'); app.selected.clear(); press('#lower .item'); must(app.selected.size === 1 && app.all('wall').some((w) => app.selected.has(w.id)), 'not chosen');
    press('#lower [data-act=severity-warning]'); must(!q('#lower .group.warning'), 'still shown'); press('#lower [data-act=severity-warning]'); must(q('#lower .group.warning'), 'does not come back');
    type('[data-part]', 'energy'); must([...document.querySelectorAll('#lower .group [data-group]')].every((b) => b.dataset.group.startsWith('energy ')), 'other parts are shown'); type('[data-part]', '');
  },
  'every change is checked again': async () => {
    const was = list().length; app.do(() => ask0('add', { elem: { cat: 'column', ty: 'k-rc', level: app.level, path: [[3000, 3000]], p: { offset: 1500 } } })); must(app.review.parts.structure.old, 'still taken as new'); await settled(); must(list().length > was, `${list().length} of ${was}`); app.run('undo'); await settled(); must(list().length === was, 'the problem stays');
  },
  'a building made from words is sized by its analysis': async () => {
    app.saved = true; app.run('ai'); await wait(50); q('[data-wish]').value = '지상 5층 지하 1층 업무 시설'; press('[data-b=go]'); await until(() => !q('[data-dialog=design]') && app.review.sizing, 'sizing does not start'); await until(() => !app.review.sizing, 'sizing does not end'); await settled();
    must(app.review.count('error') === 0, list().join(' ')); must(app.state.count.foundation > 0, 'no footings'); await box(); await settled();
  },
  'the structure is sized beside the page and undone in one step': async () => {
    app.run('strengthen'); await until(() => !app.review.sizing, 'sizing does not end'); must(count('strip') === 4, `${count('strip')} footings`); await settled(); must(!list().includes('no-footing'), 'footings are still missing'); app.run('undo'); must(count('strip') === 0, 'more than one step'); app.run('redo');
  },
  'insulation follows the place': async () => { await settled(); must(list().includes('thin-insulation'), list().join(' ')); app.run('insulate'); await settled(); must(!list().includes('thin-insulation'), 'still too thin'); tidy('insulated'); },
  'an analysis with its storeys, modes and bars': async () => {
    await sample('21'); press('#lower [data-act=analysis]'); await until(() => app.analysis && !app.review.now.has('structure'), 'not solved'); const text = q('#lower .scroll').textContent;
    must(app.analysis.modes.length > 3 && app.analysis.storeys.length > 2 && /D\d+|HD/.test(text), text.slice(0, 300)); must(Math.abs(app.analysis.load - app.analysis.reaction) < app.analysis.load * 0.01, 'the ground takes another load'); must(!app.analysis.forces.some((f) => f.ratio > 1.005), 'an example does not hold'); tidy('structure');
  },
  'measured weather comes in and goes': async () => {
    press('#lower [data-act=energy]'); await until(() => app.energy, 'no year'); const was = app.energy.each; const row = (h, t) => `2001,${h},60,?,${t},60,40,101300,0,0,300,0,0,0,0,0,0,0,180,2,5,5`;
    const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; let l = 'LOCATION,Cold place,-,-,-,1,60.0,25.0,2.0,10\n' + 'X\n'.repeat(7); days.forEach((n, m) => { for (let d = 1; d <= n; d++) for (let h = 1; h <= 24; h++) l += `${row(`${m + 1},${d},${h}`, -8)}\n`; });
    app.do(() => ask0('weatherIn', { text: l })); await until(() => app.energy?.weather.measured, 'the file does not count'); must(app.energy.each > was * 1.5, `${app.energy.each} of ${was}`); must(/Cold place/.test(q('#lower').textContent), 'its name is missing'); press('#lower [data-act=climate]'); await until(() => app.energy?.weather.measured === false, 'does not go'); tidy('energy');
  },
  'every rule has its words in both languages': async () => {
    const m = await import('/src/rules.js'); for (const l of ['ko', 'en']) { app.keep({ language: l }); const i = await import('/src/i18n.js'); i.setLanguage(l); for (const x of app.lib.rules) { must(m.known().includes(x), `${x} has no words`); must(m.advice(x), `${x} has no advice`); } } app.keep({ language: 'ko' });
  },
};
