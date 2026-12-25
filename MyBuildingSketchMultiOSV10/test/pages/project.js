// Materials, parameters, keynotes, more dimensions, schedules of one's own, clearing, alternatives.
const get = (id) => ask0('get', { ids: [id] })[0];
const last = (c) => app.all(c).at(-1);
const note = (t, ...pts) => { tab('note'); press(`[data-act=tool-${t}]`); for (const p of pts) click(p); key('Escape'); return last('note'); };
const text = (id) => app.plan.shapes.filter((s) => s.id === id).map((s) => s.text ?? '').join(' ');
const checks = {
  'a material is made and used': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); app.run('materials'); await wait(60); press('[data-dialog=materials] [data-b=copy]'); await wait(20); type('[data-dialog=materials] [data-t]', '테라코타'); type('[data-dialog=materials] [data-c]', '#b4552d'); type('[data-dialog=materials] [data-n=density]', 1900); tidy('materials'); await ok('materials');
    const m = app.lib.materials.find((x) => x.ko === '테라코타'); must(m && m.color === 0xb4552d, 'not kept'); tab('arch'); app.do(() => ask0('add', { elem: { cat: 'column', ty: app.typeOf('column'), level: app.level, path: [[4000, 3000]], p: { height: 3000 } } })); choose(first('column').id); type('#right [data-key=material]', m.id); must(first('column').p.material === m.id, 'not used'); for (let i = 0; i < 3; i++) press('[data-act=undo]'); must(!app.lib.materials.some((x) => x.ko === '테라코타'), 'undo leaves the material');
  },
  'fields of ones own stand in the properties': async () => {
    app.run('params'); await wait(40); press('[data-dialog=params] [data-plus]'); await wait(20); type('[data-dialog=params] [data-k=name]', '시공사'); type('[data-dialog=params] [data-k=cat]', 'wall'); await ok('params'); const p = app.state.info.params[0]; must(p.name === '시공사' && p.cats[0] === 'wall', JSON.stringify(p));
    choose(first('wall').id); type(`#right [data-key="${p.key}"]`, '가온'); must(first('wall').p[p.key] === '가온', 'not written'); choose(first('floor').id); must(!q(`#right [data-key="${p.key}"]`), 'stands at floors too');
  },
  'keynotes in the plan and in a legend': async () => {
    app.run('keynotes'); await wait(40); press('[data-dialog=keynotes] [data-plus]'); await wait(20); type('[data-dialog=keynotes] [data-k=key]', 'K-01'); type('[data-dialog=keynotes] [data-k=text]', '방수 2회'); await ok('keynotes'); choose(first('wall').id); type('#right [data-key=keynote]', 'K-01'); must(first('wall').p.keynote === 'K-01', 'not written');
    const w = first('wall').path; const n = note('keynote', [(w[0][0] + w[1][0]) / 2, (w[0][1] + w[1][1]) / 2], [2000, -2000]); must(n.p.kind === 'keynote' && /K-01/.test(app.plan.shapes.filter((s) => s.id === n.id).map((s) => s.text).join()), 'no key in the plan');
    tab('sheet'); press('#tools [data-act=legend]'); [...document.querySelectorAll('.menu button')][1].click(); await wait(60); must(app.plan.shapes.some((s) => /방수 2회/.test(s.text ?? '')), 'not in the legend'); press('#tools [data-act=legend]'); [...document.querySelectorAll('.menu button')][0].click(); await wait(60); must(app.plan.shapes.length > 3, 'no materials legend');
  },
  'angles radii heights and slopes': async () => {
    await blank(); tab('arch'); press('[data-act=tool-arcwall]'); click([0, 6000]); click([6000, 6000]); click([3000, 8000]); key('Escape'); tab('note'); press('[data-act=tool-angle]'); click([0, 0]); click([4000, 0]); click([0, 4000]); key('Escape'); must(/90/.test(text(last('note').id)), text(last('note').id));
    press('[data-act=tool-radius]'); const w = first('wall'); const s = app.plan.shapes.find((x) => x.id === w.id); must(s, 'no wall'); const top = Math.max(...s.pts.map((p) => p[1])); click([3000, top - 60]); key('Escape'); must(/R|\d{4}/.test(text(last('note').id)) && last('note').p.kind === 'radius', `${last('note').p.kind} ${text(last('note').id)}`);
    const h = note('height', [1000, 1000], [2000, 2000]); must(h.p.kind === 'height' && /0/.test(text(h.id)), text(h.id));
    tab('arch'); press('[data-act=tool-ramp]'); click([8000, 0]); click([8000, 6000]); key('Escape'); const g = note('slope', [8000, 3000]); must(/%|1:|°/.test(text(g.id)), `slope: ${text(g.id)}`);
  },
  'a schedule of ones own is edited in place': async () => {
    await box(); tab('arch'); press('[data-act=tool-door]'); click([3000, 0]); click([6000, 0]); key('Escape'); app.run('tablespec'); await wait(60); type('[data-dialog=tablespec] [data-cat]', 'door'); press('[data-dialog=tablespec] [data-a] [data-plus]'); await wait(20); const f = [...document.querySelectorAll('[data-dialog=tablespec] [data-a] [data-k=formula]')].at(-1); const i = [...document.querySelectorAll('[data-dialog=tablespec] [data-a] [data-k=id]')].at(-1); type(i, ''); type(f, 'width*height/1000000'); const n = [...document.querySelectorAll('[data-dialog=tablespec] [data-a] [data-k=name]')].at(-1); type(n, '면적'); type('[data-dialog=tablespec] [data-each]', true); tidy('tablespec'); press('[data-dialog=tablespec] [data-b=ok]'); await wait(60); must(!q('[data-dialog=tablespec]'), q('[data-dialog=tablespec] [data-error]')?.textContent);
    must(document.querySelectorAll('#lower tbody tr').length === 2 && /면적/.test(q('#lower thead').textContent), 'no table'); type('#lower [data-cell-key=width]', '1200'); must(app.all('door').some((d) => get(d.id).values.width === 1200), 'the door does not change'); must(/2\.52|2\.4|2\.5/.test(q('#lower tbody').textContent), q('#lower tbody').textContent);
  },
  'tables go out and come back': async () => {
    const out = new TextDecoder().decode(bytes0('tableOut', { spec: { ...app.state.views.find((v) => v.kind === 'table').spec, columns: [{ id: 'id' }, { id: 'width' }, { id: 'mark' }] } })); const rows = out.trim().split(/\r?\n/); must(rows.length >= 3, out); const c = rows.map((r, k) => (k ? r.replace(/,[^,]*$/, `,D${k}`) : r)).join('\r\n'); const n = app.do(() => ask0('tableIn', { text: c })); must(n >= 2 && app.all('door').every((d) => /^D\d/.test(d.p.mark)), `${n}: ${c}`);
  },
  'what nothing uses is cleared': async () => { const n = app.state.types.length; app.run('purge'); await wait(40); must(q('[data-dialog=purge]'), 'nothing to clear'); tidy('purge'); await ok('purge'); must(app.state.types.length < n && app.state.types.some((t) => t.id === first('wall').ty), 'cleared too much or nothing'); press('[data-act=undo]'); must(app.state.types.length === n, 'undo does not bring it back'); },
  'alternatives are searched and built': async () => {
    app.saved = true; app.run('search'); await wait(40); type('[data-dialog=search] [data-w=count]', 8); press('[data-dialog=search] [data-b=go]'); for (let i = 0; i < 200 && !q('.alt'); i++) await wait(50); const l = document.querySelectorAll('.alt'); must(l.length >= 4, `${l.length}: ${q('[data-dialog=search] [data-error]').textContent}`); tidy('search'); must([...l].every((x) => x.scrollWidth <= x.clientWidth + 1), 'an alternative is cut off'); l[0].click(); await ok('search'); await wait(100); must(count('wall') + count('curtain') > 4 && count('floor') > 0, 'nothing built');
  },
};
