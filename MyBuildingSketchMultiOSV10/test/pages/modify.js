// The editing tools, locked dimensions, formulas, matching.
const get = (id) => ask0('get', { ids: [id] })[0];
const tool = (t, tabId) => { tab(tabId); press(`[data-act=tool-${t}]`); };
const line = (a, b, t = 'wall', on = 'arch') => { tool(t, on); click(a); click(b); key('Enter'); key('Escape'); return Math.max(...app.all(t).map((e) => e.id)); };
const xs = (id) => get(id).elem.path.map((p) => Math.round(p[0]));
const checks = {
  'walls are aligned and offset by mouse': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await blank();
    const a = line([0, 0], [0, 5000]); const b = line([3000, 0], [3400, 5000 - 5000 + 0].map((v, i) => (i ? 5000 : 3000)));
    tool('align', 'edit'); click([0, 2500]); click([3000, 2500]); key('Escape'); must(xs(b)[0] === 0 || Math.abs(xs(b)[0]) <= 200, `aligned at ${xs(b)}`); app.run('undo');
    tool('offset', 'edit'); type('#tools [data-value=by]', 2000); const n = count('wall'); click([3080, 2500]); key('Escape'); must(count('wall') === n + 1, 'no copy'); const c = Math.max(...app.all('wall').map((e) => e.id)); must(xs(c)[0] === 5000, `the copy stands at ${xs(c)}`); must(a, '');
  },
  'trim extend split and round': async () => {
    await blank(); const a = line([0, 0], [6000, 0]); const b = line([4000, -2000], [4000, 3000]);
    tool('trim', 'edit'); click([1000, 0]); click([4000, 2000]); key('Escape'); must(Math.max(...xs(a)) === 4000 && Math.min(...get(b).elem.path.map((p) => p[1])) === 0, 'no corner');
    const c = line([0, 5000], [2500, 5000]); tool('extend', 'edit'); click([4000, 1500]); click([2300, 5000]); key('Escape'); must(Math.abs(Math.max(...xs(c)) - 4000) <= 200, `extended to ${xs(c)}`);
    const n = count('wall'); tool('split', 'edit'); click([1500, 5000]); key('Escape'); must(count('wall') === n + 1, 'not divided');
    tool('round', 'edit'); type('#tools [data-value=r]', 800); click([1000, 0]); click([4000, 2000]); key('Escape'); must(count('wall') === n + 2 && app.all('wall').some((w) => w.p.bulge), 'no round corner');
    press('[data-act=undo]'); must(count('wall') === n + 1, 'one step does not undo it');
  },
  'types are matched and alike are chosen': async () => {
    await blank(); const [t1, t2] = app.state.types.filter((t) => t.cat === 'wall').map((t) => t.id); tab('arch'); app.types.wall = t2; const a = line([0, 0], [4000, 0]); app.types.wall = t1; const b = line([0, 3000], [4000, 3000]); must(get(b).elem.ty !== get(a).elem.ty, 'the same from the start');
    tool('match', 'edit'); click([2000, 0]); click([2000, 3000]); key('Escape'); must(get(b).elem.ty === get(a).elem.ty, 'not matched');
    choose(a); press('#tools [data-act=similar]'); must(app.selected.size === 2, `${app.selected.size} chosen`);
  },
  'a dimension holds its distance': async () => {
    await blank(); const a = line([0, 0], [0, 4000]); const b = line([3000, 0], [3000, 4000]); tool('dim', 'note'); click([0, 2000]); click([3000, 2000]); key('Enter'); key('Escape');
    const d = app.all('note').find((n) => n.p.kind === 'dim'); choose(d.id); press('#right [data-act=lock]'); await wait(40); type('[data-dialog=lock] [data-k=v]', '4500'); await ok('lock');
    must(Math.abs(xs(b)[0] - xs(a)[0]) === 4500, `${xs(a)} ${xs(b)}`); choose(d.id); must(q('#right [data-act=unlock]'), 'no way to unlock'); press('#right [data-act=unlock]'); must(!get(d.id).elem.p.lock, 'still locked');
  },
  'named values drive heights and levels': async () => {
    await blank(); const a = line([0, 0], [4000, 0]); app.run('globals'); await wait(40); press('[data-dialog=globals] [data-a] [data-plus]'); await wait(20); type('[data-dialog=globals] [data-a] [data-k=name]', 'storey'); type('[data-dialog=globals] [data-a] [data-k=f]', '3300'); await ok('globals'); must(app.state.info.globals.length === 1, 'not kept');
    choose(a); press('#right [data-act=formula]'); await wait(40); type('[data-dialog=formula] [data-f=height]', 'storey*2'); await ok('formula'); must(get(a).values.height === 6600, `height ${get(a).values.height}`);
    app.run('globals'); await wait(40); type('[data-dialog=globals] [data-a] [data-k=f]', '3000'); await ok('globals'); must(get(a).values.height === 6000, `height ${get(a).values.height}`); must(q('#right .tied'), 'the panel does not show the tie');
    app.run('globals'); await wait(40); type('[data-dialog=globals] [data-a] [data-k=f]', 'nothing+1'); press('[data-dialog=globals] [data-b=ok]'); await wait(40); must(q('[data-dialog=globals] [data-error]').textContent, 'a broken formula is taken'); press('.dialog [data-x]');
  },
};
