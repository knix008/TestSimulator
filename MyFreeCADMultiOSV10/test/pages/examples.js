// Every template, every example, every step of the tutorial.
const checks = {
  'every template has its paper and layers': async () => {
    press('[data-dialog=welcome] [data-b=later]'); const ids = all('[data-card=make] [data-act^=template-]').map((b) => b.dataset.act); must(ids.length === 12, `${ids.length}`);
    for (const id of ids) { await blank(); app.home(); press(`#start [data-act=${id}]`); await until(() => app.view !== 'start', id); await wait(20); if (id === 'template-blank') continue; must(count('text') >= 5 && count('poly') + count('line') >= 4, `${id}: no title block`); must(!app.state.changed, `${id}: changed already`); const { paper } = ask('doc'); const [a, b] = ask('bounds'); const k = paper.scale / view.scene.mm; must(b[0] - a[0] <= paper.width * k && b[1] - a[1] <= paper.height * k, `${id}: larger than its paper`); must(!q('#log .bad'), `${id}: ${q('#log .bad')?.textContent}`); }
  },
  'every example opens in both languages': async () => {
    for (const l of ['ko', 'en']) { app.keep({ language: l }); app.relabel(); for (const s of app.samples) { await sample(s.id); must(app.state.count === s.count, `${s.id}: ${app.state.count} of ${s.count}`); must(app.title() === s[l], `${s.id}: ${app.title()}`); const { paper } = ask('doc'); const [a, b] = ask('bounds'); const k = paper.scale / view.scene.mm; must(b[0] - a[0] <= paper.width * k + 1e-6 && b[1] - a[1] <= paper.height * k + 1e-6, `${s.id}: larger than its paper`); if (l === 'en') must(!/[가-힣]/.test(text('save')), `${s.id}: Korean in the English one`); } }
    app.keep({ language: 'ko' }); app.relabel();
  },
  'every step of the tutorial can be done': async () => {
    await blank(); app.teach(0); await wait(40); for (let i = 0; i < 10; i++) { must(q('[data-t=next]').disabled, `step ${i + 1} is done before it begins`); press('[data-t=make]'); await wait(40); must(!q('[data-t=next]').disabled, `step ${i + 1} is not done: ${q('#tutorial b').textContent}`); must(q('.hint'), `step ${i + 1} points at nothing`); press('[data-t=next]'); await wait(20); } must(!app.tutorial.running && app.s.tutorialDone, 'does not end'); must(count('circle') === 6 && count('hatch') === 1 && count('dim') === 3, `${count('circle')} ${count('hatch')} ${count('dim')}`);
  },
  'the tutorial is done by hand': async () => {
    await blank(); app.keep({ paper: false }); app.teach(0); app.start('rect'); enter('0,0', '160,100'); app.start(''); const next = () => { must(!q('[data-t=next]').disabled, `not seen: ${q('#tutorial b').textContent}`); press('[data-t=next]'); }; next();
    app.start('circle_r'); type('[data-opt=radius]', 20); enter('80,50'); next(); type('[data-opt=radius]', 32); click([80.3, 50.2]); next(); type('[data-opt=radius]', 5); enter('15,15'); app.start(''); next();
    click([20, 15]); app.start('array'); for (const [k, v] of [['cols', 2], ['rows', 2], ['dx', 130], ['dy', 70]]) type(`[data-opt=${k}]`, v); press('[data-act=finish]'); next(); must(count('circle') === 6, `${count('circle')} circles`); app.tutorial.stop();
  },
  'it begins with any step': async () => { await blank(); app.keep({ paper: false }); app.teach(6); await wait(40); must(app.tutorial.at === 6 && count('circle') === 6 && !count('hatch'), `${app.tutorial.at} ${count('circle')}`); app.tutorial.stop(); },
  'the print window gets the sheet': async () => {
    await sample('house'); const real = window.open; let to = ''; window.open = (u) => { to = u; return {}; }; try { key('p', { ctrlKey: true }); await wait(60); } finally { window.open = real; } must(to === 'print.html', 'no print window');
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;inset:0;width:1240px;height:860px;z-index:99;border:0'; f.src = 'print.html'; document.body.append(f); await new Promise((r) => { f.onload = r; }); await until(() => f.contentWindow.__ready, 'does not start'); const d = f.contentDocument; must(d.querySelectorAll('.page svg').length === 1, 'no page');
    const w = f.contentWindow.__print.wanted(); must(w.widthMm === 420 && w.heightMm === 297, JSON.stringify(w)); const s = d.querySelector('.page svg'); must(close(parseFloat(s.getAttribute('width')), 400, 0.5), `drawn ${s.getAttribute('width')} wide`);
    const a = d.querySelector('.asks'); must(a.scrollHeight <= a.clientHeight + 1 && a.scrollWidth <= a.clientWidth, `the settings scroll: ${a.scrollHeight} in ${a.clientHeight}`); let called = 0; f.contentWindow.print = () => { called++; }; d.querySelector('#top [data-act=print]').click(); await wait(40); must(called === 1, 'not printed'); f.remove();
  },
};
