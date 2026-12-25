// Elements and commands beyond walls and floors: roof windows, runs, signs, details, standards.
const roofed = async () => { await box(); tab('arch'); press('[data-act=tool-roof]'); for (const p of [[0, 0], [9000, 0], [9000, 7000], [0, 7000]]) click(p); key('Enter'); key('Escape'); key('Escape'); choose(first('roof').id); type('#right [data-key=shape]', 'hip'); app.selected.clear(); };
const tool = (t, on, ...pts) => { tab(on); press(`[data-act=tool-${t}]`); for (const p of pts) click(p); };
const done = () => { key('Enter'); key('Escape'); key('Escape'); };
const checks = {
  'skylights and dormers sit on a roof': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await roofed(); tool('skylight', 'arch', [2000, 3500]); done(); must(count('skylight') === 1 && first('skylight').host === first('roof').id, 'no skylight on the roof');
    tool('dormer', 'arch', [4500, 1500]); done(); must(count('dormer') === 1, 'no dormer'); choose(first('dormer').id); type('#right [data-key=shape]', 'shed'); must(first('dormer').p.shape === 'shed', 'its shape stays'); choose(first('skylight').id); type('#right [data-key=curb]', 200); must(first('skylight').p.curb === 200, 'its curb stays');
  },
  'every edge of a roof has its slope': async () => {
    choose(first('roof').id); app.run('eaves'); await wait(60); must(document.querySelectorAll('[data-dialog=eaves] [data-e]').length === 4, 'not four edges'); type('[data-dialog=eaves] [data-e="0"]', 0); tidy('eaves'); await ok('eaves'); must(first('roof').p.eaves[0] === 0 && first('roof').p.eaves[1] > 0, JSON.stringify(first('roof').p.eaves));
  },
  'walls reach up to the roof and let go': async () => {
    const top = () => ask0('get', { ids: [first('wall').id] })[0].bounds[1][2]; const was = top(); choose(...app.all('wall').map((w) => w.id)); app.run('attach'); await wait(40); must(first('wall').p.attach && top() !== was, `not attached: ${was} → ${top()}`); choose(...app.all('wall').map((w) => w.id)); app.run('detach'); await wait(40); must(!first('wall').p.attach && top() === was, 'still attached');
  },
  'doors open in six ways and windows have lights': async () => {
    tool('door', 'arch', [2500, 0]); tool('window', 'arch', [7000, 0]); done(); choose(first('door').id); const v = {}; for (const o of ['swing', 'slide', 'pocket', 'fold', 'revolve', 'overhead']) { type('#right [data-key=op]', o); v[o] = ask0('get', { ids: [first('door').id] })[0].volume; must(v[o] > 0, `${o}: nothing there`); }
    choose(first('window').id); type('#right [data-key=cols]', 3); type('#right [data-key=rows]', 2); must(first('window').p.cols === 3 && first('window').p.rows === 2, 'no lights');
  },
  'stairs with railings through several storeys': async () => { tool('stair', 'arch', [1500, 3000], [5000, 3000]); done(); choose(first('stair').id); const v = () => ask0('get', { ids: [first('stair').id] })[0].volume; const a = v(); type('#right [data-key=rail]', 'both'); const b = v(); must(b > a, 'no railing'); type('#right [data-key=storeys]', 3); must(v() > b * 2, 'only one storey'); },
  'fabric in a floor and a bending table': async () => {
    choose(first('stair').id); key('Delete'); tool('fabric', 'struct', [4500, 4500]); done(); must(count('fabric') === 1, 'no fabric'); choose(first('fabric').id); type('#right [data-key=face]', 'both'); must(first('fabric').p.face === 'both', 'one layer only');
    app.do(() => ask0('add', { elem: { cat: 'column', ty: app.typeOf('column'), level: app.level, path: [[4000, 5200]], p: { height: 3000 } } })); tool('rebar', 'struct', [4000, 5200]); done(); must(count('rebar') === 1, 'no bars'); const t = ask0('schedule', { cat: 'bending' }); must(t.rows.length, 'no bending table'); app.keep({ bottom: true }); app.scheduleOf = 'bending'; app.run('schedule'); await wait(40); must(q('#lower td'), 'not shown'); must(![...document.querySelectorAll('#lower th')].some((h) => /^[a-z]+$/.test(h.textContent)), 'a column without a word'); app.keep({ bottom: false }); app.lower();
  },
  'pipes with valves insulation and conduits': async () => {
    tool('pipe', 'mep', [500, 1000], [8000, 1000]); done(); tool('inline', 'mep', [3000, 1000]); done(); must(count('inline') === 1 && first('inline').host === first('pipe').id, 'no valve on the pipe'); choose(first('pipe').id); type('#right [data-key=insul]', 40); must(first('pipe').p.insul === 40, 'no insulation');
    tool('conduit', 'mep', [500, 2000], [6000, 2000], [6000, 6000]); done(); must(count('conduit') === 1, 'no conduit');
  },
  'signs letters lines and parking': async () => {
    tool('letters', 'site', [500, 500]); await wait(40); type('[data-dialog=letters] [data-k=text]', '가온 OA'); await ok('letters'); key('Escape'); must(count('letters') === 1 && first('letters').p.glyphs.length > 4, 'no letters'); must(first('letters').p.glyphs.some((g) => g.holes.length), 'no holes in O and A'); const n = first('letters').p.glyphs.length; choose(first('letters').id); type('#right [data-key=text]', '문'); must(first('letters').p.glyphs.length !== n, 'the outlines stay');
    tool('mline', 'site', [0, 9000], [4000, 9000]); done(); must(count('mline') === 1, 'no line'); tool('parking', 'site', [0, 12000], [12500, 12000]); done(); must(count('parking') === 1, 'no parking'); choose(first('parking').id); type('#right [data-key=accessible]', 1); must(/5|4/.test(JSON.stringify(ask0('schedule', { cat: 'parking' }).rows)), 'stalls are not counted');
    const c = document.createElement('canvas'); c.width = 60; c.height = 30; const { putDecal } = await import('/src/extra.js'); const wall = first('wall'); putDecal(app, wall.id, [(wall.path[0][0] + wall.path[1][0]) / 2, (wall.path[0][1] + wall.path[1][1]) / 2], c); must(count('decal') === 1 && first('decal').p.height === 750, 'no picture on the wall');
    app.show('split'); await wait(500); must(app.v3.root.children.length > 5, 'nothing in 3D'); app.show('plan');
  },
  'details symbols and dimensions of three kinds': async () => {
    const notes = () => app.all('note').map((n) => n.p.kind); app.selected.clear();
    tool('detail', 'detail', [11000, 1000]); done(); tool('north', 'detail', [11000, 3000]); done(); tool('scalebar', 'detail', [11000, 5000]); done(); tool('batting', 'detail', [10000, 6000], [13000, 6000]); done(); tool('breakline', 'detail', [10000, 7000], [13000, 7000]); done(); tool('matchline', 'detail', [10000, 8000], [13000, 8000]); done(); tool('mask', 'detail', [10000, 9000], [11000, 9000], [11000, 10000]); done(); tool('coord', 'note', [0, 0], [-1500, -1500]); done();
    for (const k of ['detail', 'north', 'scalebar', 'batting', 'break', 'match', 'mask', 'spot']) must(notes().includes(k), `no ${k}: ${notes()}`);
    for (const m of ['', 'base', 'ord']) { tab('note'); press('[data-act=tool-dim]'); type('#options [data-value=mode]', m); for (const x of [0, 4000, 9000]) click([x, -2000]); done(); } const d = app.all('note').filter((n) => n.p.kind === 'dim'); must(d.length === 3 && d.some((n) => n.p.mode === 'ord') && d.some((n) => n.p.mode === 'base'), 'not three kinds'); app.values['dim.mode'] = ''; choose(d[0].id); type('#right [data-key=suffix]', ' ±5'); must(app.plan.shapes.some((s) => /±5/.test(s.text ?? '')), 'no words after the number');
  },
  'units base point and cut height': async () => {
    app.selected.clear(); app.run('units'); await wait(40); type('[data-dialog=units] [data-k=units]', 'm'); type('[data-dialog=units] [data-k=e]', 200000); tidy('units'); await ok('units'); must(app.state.info.units === 'm' && app.state.info.base.e === 200000, 'not kept'); app.run('cutheight'); await wait(40); type('[data-dialog=cutheight] [data-k=z]', 500); await ok('cutheight'); must(app.state.info.cutAt[app.level] === 500, 'not cut there');
  },
  'a key schedule gives its values': async () => {
    app.run('keyed'); await wait(40); type('[data-dialog=keyed] [data-cat]', 'wall'); await wait(20); press('[data-dialog=keyed] [data-plus]'); await wait(20); type('[data-dialog=keyed] [data-k=row]', 'A'); type('[data-dialog=keyed] [data-k=k]', 'height'); type('[data-dialog=keyed] [data-k=v]', '2500'); await ok('keyed'); must(app.state.info.keyed?.wall?.A?.height === 2500, JSON.stringify(app.state.info.keyed)); choose(first('wall').id); type('#right [data-key=style]', 'A'); must(first('wall').p.style === 'A', 'not named'); must(ask0('get', { ids: [first('wall').id] })[0].values.height === 2500, `height ${ask0('get', { ids: [first('wall').id] })[0].values.height}`);
  },
  'a large plan is split and listed': async () => { app.selected.clear(); app.run('splitplan'); await wait(40); await ok('splitplan'); must(app.state.views.filter((v) => v.kind === 'callout').length === 2, 'not two parts'); must(ask0('schedule', { cat: 'viewlist' }).rows.length >= 2, 'no list of views'); app.run(`level-${app.state.levels[0].id}`); },
  'standards come from another building': async () => { const { take } = await import('/src/extra.js'); const t = new TextDecoder().decode(bytes0('save')); await blank(); must(!app.state.info.keyed, 'already there'); const w = take(app, 'other.mbs', t); await wait(80); must(q('[data-dialog=transfer]'), 'no window'); tidy('transfer'); await ok('transfer'); await w; must(app.state.info.keyed?.wall?.A, 'the rows did not come'); },
};
