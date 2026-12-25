// Building parts: every tool and editor of the ribbon, by mouse and dialog.
const checks = {
  'curved and stacked walls': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box();
    press('[data-act=tool-arcwall]'); click([0, 9000]); click([9000, 9000]); click([4500, 11000]); key('Escape');
    must(count('wall') === 5, `${count('wall')} walls`);
    const w = app.all('wall').at(-1); must(Math.abs(Math.abs(w.p.bulge) - 2000) < 60, `bulge ${w.p.bulge}`);
    press('[data-act=tool-window]'); const n = count('window'); click([4500, 11000]); must(count('window') === n + 1, 'no window in the curve'); key('Escape');
    choose(first('wall').id); press('#right [data-act=stack]'); await wait(50);
    press('[data-dialog=stack] [data-a] [data-plus]'); press('[data-dialog=stack] [data-a] [data-plus]'); press('[data-dialog=stack] [data-b] [data-plus]');
    must(document.querySelectorAll('[data-dialog=stack] [data-row]').length === 3, 'rows'); await ok('stack');
    must(first('wall').p.stack.length === 2 && first('wall').p.sweeps.length === 1, 'not kept');
  },
  'curtain wall panels are painted': async () => {
    press('[data-act=tool-curtain]'); click([12000, 0]); click([21000, 0]); key('Escape'); key('Escape');
    choose(first('curtain').id); press('#right [data-act=panels]'); await wait(50);
    const cells = document.querySelectorAll('[data-cell]'); must(cells.length > 8, `${cells.length} cells`);
    press('[data-kind=door]'); cells[cells.length - 2].click(); press('[data-kind=louver]'); cells[0].click(); await ok('panels');
    must(Object.values(first('curtain').p.panels).sort().join() === 'door,louver', 'panels not kept');
  },
  'roofs change their shape': async () => {
    press('[data-act=tool-roof]'); for (const p of [[0, 0], [9000, 0], [9000, 7000], [0, 7000]]) click(p); key('Enter'); key('Escape');
    choose(first('roof').id); type('#right [data-key=shape]', 'hip'); must(first('roof').p.shape === 'hip', 'no hip');
    press('#right [data-act=profile]'); await wait(50); type('[data-peak]', 2600); await ok('profile');
    must(first('roof').p.shape === 'profile' && first('roof').p.peak === 2600, 'no profile');
  },
  'spiral stairs and sliding doors': async () => {
    press('[data-act=tool-stair]'); click([3000, 2500]); click([6000, 2500]); key('Escape'); key('Escape');
    choose(first('stair').id); type('#right [data-key=shape]', 'spiral'); must(first('stair').p.shape === 'spiral', 'no spiral');
    press('[data-act=tool-door]'); click([4500, 0]); key('Escape'); choose(first('door').id); type('#right [data-key=op]', 'slide'); must(first('door').p.op === 'slide', 'not sliding'); type('#right [data-key=op]', ''); must(first('door').p.op === undefined, 'its own way stays');
  },
  'terrain with points and level pads': async () => {
    tab('site'); press('[data-act=tool-terrain]'); for (const p of [[-4000, -4000], [24000, -4000], [24000, 15000], [-4000, 15000]]) click(p); key('Enter'); must(count('terrain') === 1, 'no terrain');
    press('[data-act=tool-spot]'); click([22000, 13000]); await wait(40); type('[data-dialog=ground] [data-k=z]', 2500); await ok('ground');
    press('[data-act=tool-pad]'); for (const p of [[-500, -500], [9500, -500], [9500, 7500], [-500, 7500]]) click(p); key('Enter'); await wait(40); type('[data-dialog=ground] [data-k=z]', -200); await ok('ground'); key('Escape');
    const t = first('terrain'); must(t.p.points.length === 1 && t.p.pads.length === 1, 'not graded');
    choose(t.id); const [cut, fill] = ask0('earthwork', { ids: [t.id] }); must(cut + fill > 5 && q('#right').textContent.includes(`${cut.toFixed(1)} m³`), `earthwork ${cut} ${fill}`);
  },
  'a mass becomes storeys': async () => {
    press('[data-act=tool-mass]'); const m = [[30000, 0], [45000, 0], [45000, 12000], [30000, 12000]]; for (const p of m) click(p); key('Enter'); key('Escape');
    choose(first('mass').id); type('#right [data-key=height]', 14400); const f = count('floor'); press('#right [data-act=frommass]'); await wait(40); await ok('frommass');
    must(count('floor') >= f + 4 && count('curtain') > 4, `${count('floor') - f} floors`);
  },
  'structure with connections and bars': async () => {
    await blank(); tab('struct');
    press('[data-act=tool-column]'); for (const p of [[0, 0], [6000, 0], [0, 5000], [6000, 5000]]) click(p); key('Escape');
    press('[data-act=tool-beam]'); for (const [a, b] of [[[0, 0], [6000, 0]], [[0, 5000], [6000, 5000]], [[0, 0], [0, 5000]], [[6000, 0], [6000, 5000]]]) { click(a); click(b); key('Escape'); if (app.tool !== 'beam') press('[data-act=tool-beam]'); }
    key('Escape'); key('Escape'); must(count('column') === 4 && count('beam') === 4, `${count('column')} columns, ${count('beam')} beams`);
    press('[data-act=tool-joint]'); click([5700, 0]); press('[data-act=tool-joint]'); press('[data-act=tool-rebar]'); click([3000, 0]); key('Escape');
    must(count('joint') === 1 && count('rebar') === 1, `${count('joint')} joints, ${count('rebar')} bars`);
  },
  'the frame is analysed and coloured': async () => {
    tab('arch'); press('[data-act=tool-floor]'); for (const p of [[0, 0], [6000, 0], [6000, 5000], [0, 5000]]) click(p); key('Enter'); key('Escape');
    const f = first('floor'); app.do(() => ask0('set', { ids: [f.id], key: 'offset', value: 3000 }));
    tab('struct'); press('[data-act=solve]'); await until(() => app.analysis, 'not solved');
    must(app.analysis?.forces.length >= 8, 'not solved'); must(Math.abs(app.analysis.load - app.analysis.reaction) < app.analysis.load * 0.01, 'loads and reactions differ');
    press('#lower [data-act=tint]'); await wait(300); must(app.tint && app.v3.root.children.some((o) => String(o.userData.mat)[0] === '#'), 'not coloured');
    press('#lower tr[data-find]'); must(app.selected.size === 1, 'a row does not choose its element'); tidy('analysis'); press('[data-act=view-plan]');
  },
  'ducts route themselves and get their size': async () => {
    await box(); tab('mep'); press('[data-act=tool-routeduct]'); click([1000, 1000]); click([7000, 5500]); key('Escape');
    must(count('duct') >= 1, 'no duct'); choose(first('duct').id); press('#right [data-act=size]'); await wait(50); must(/L\/s/.test(q('#notice').textContent), q('#notice').textContent);
  },
  'circuits from a panel': async () => {
    const lib = app.lib.assets.filter((a) => /panel|light|lamp/.test(a.id)).map((a) => a.id); must(lib.some((x) => /panel/.test(x)), lib.join());
    app.do(() => ask0('add', { elem: { cat: 'asset', ty: lib.find((x) => /panel/.test(x)), level: app.level, path: [[300, 300]] } }));
    app.do(() => ask0('many', { elems: [[2000, 2000], [4000, 2000], [2000, 5000], [4000, 5000]].map((p) => ({ cat: 'asset', ty: lib.find((x) => /light|lamp/.test(x)), level: app.level, path: [p] })) }));
    press('[data-act=circuits]'); await wait(50); must(app.scheduleOf === 'circuit' && document.querySelectorAll('#lower tbody tr').length > 0, q('#notice').textContent);
  },
  'types are copied and changed': async () => {
    tab('manage'); press('[data-act=types]'); await wait(40); press('[data-ty="w-brick"]'.replace('w-brick', app.state.types.find((t) => t.cat === 'wall').id)); const n = app.state.types.length;
    press('[data-dialog=types] [data-b=copy]'); await wait(40); must(app.state.types.length === n + 1, 'not copied'); type('[data-dialog=types] [data-name]', '시험 벽'); type('[data-dialog=types] [data-layers] [data-k=t]', 77); press('[data-dialog=types] [data-b=save]'); await wait(40);
    const t = app.state.types.at(-1); must(t.name === '시험 벽' && t.layers[0].t === 77, JSON.stringify(t)); tidy('types'); await ok('types', 'close');
  },
  'a component is made and placed': async () => {
    press('[data-act=component]'); await wait(80); const c = q('.preview canvas'); must(c.getContext('2d').getImageData(150, 150, 1, 1).data[3] > 0, 'no preview'); type('[data-dialog=component] [data-name]', '낮은 책장'); await ok('component');
    must(app.state.components.length === 1 && q('canvas[data-component]'), 'not in the library'); press(`[data-piece="${app.state.components[0].id}"]`); click([3000, 3000]); key('Escape');
    const a = app.all('asset').at(-1); choose(a.id); type('#right [data-key=w]', 2600); must(app.all('asset').at(-1).p.w === 2600, 'its measure does not change');
  },
  'groups and arrays': async () => {
    const a = app.all('asset').at(-1); const b = app.all('asset')[0]; choose(a.id, b.id); press('#right [data-act=group]'); must(app.all('asset').at(-1).p.group, 'no group');
    app.selected.clear(); app.pick(a.id); must(app.selected.size === 2, 'not chosen together');
    const n = count('asset'); press('#right [data-act=array]'); await wait(40); type('[data-dialog=array] [data-k=n]', 2); type('[data-dialog=array] [data-k=x]', 4000); await ok('array'); must(count('asset') === n + 4, `${count('asset') - n} more`);
    app.pick(a.id); press('#right [data-act=ungroup]'); must(!app.all('asset').find((x) => x.id === a.id).p.group, 'still a group');
  },
};
