// Free forms, curtain systems, shafts, slabs, parts, trusses, loads, areas, ways, views.
const get = (id) => ask0('get', { ids: [id] })[0];
const tool = (t, tabId) => { tab(tabId); press(`[data-act=tool-${t}]`); };
const area = (t, on, pts) => { tool(t, on); for (const p of pts) click(p); key('Enter'); key('Escape'); };
const four = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const last = (c) => app.all(c).at(-1);
const slide = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
const checks = {
  'a shaft cuts every storey': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); const f = first('floor'); const v = get(f.id).volume; app.run('up'); choose(f.id); app.run('up'); area('shaft', 'arch', four(2000, 2000, 2000, 2000)); must(count('shaft') === 1, 'no shaft');
    const now = app.all('floor').map((e) => get(e.id).volume); must(now.length >= 2 && now.every((x) => x < v * 0.98), `${v} → ${now}`);
  },
  'blended lofted and turned forms': async () => {
    await blank(); tool('form', 'site'); type('#tools [data-value=form]', 'blend'); for (const p of four(0, 0, 5000, 5000)) click(p); key('Enter'); key('Escape'); const b = last('form'); must(b.p.form === 'blend', 'not a blend'); const v = get(b.id).volume; choose(b.id); type('#right [data-key=scale]', '0.2'); must(get(b.id).volume < v, 'the top does not shrink');
    type('#right [data-key=form]', 'revolve'); press('#right [data-act=shape]'); await wait(40); tidy('shape'); await ok('shape'); must(get(b.id).elem.p.profile.length > 3 && get(b.id).volume > 0, 'nothing turned'); type('#right [data-key=arc]', '180'); const half = get(b.id).volume; type('#right [data-key=arc]', '360'); must(Math.abs(get(b.id).volume / half - 2) < 0.05, 'half a turn is not half');
    type('#right [data-key=form]', 'loft'); press('#right [data-act=shape]'); await wait(40); await ok('shape'); must(get(b.id).elem.p.rings.length === 2, 'no sections');
    tool('sweep', 'site'); for (const p of [[7000, 0], [10000, 0], [10000, 4000]]) click(p); key('Enter'); key('Escape'); must(last('form').p.form === 'sweep' && get(last('form').id).volume > 0, 'no sweep');
    const s = app.typesOf('form').find((t) => t.id === 'fm-void'); must(s, 'no void'); app.types.form = 'fm-void'; const before = get(b.id).volume; area('form', 'site', four(1000, 1000, 1500, 1500)); await wait(30); must(get(b.id).volume < before, 'the void cuts nothing'); app.types.form = 'fm-form';
  },
  'a curtain system over sloping faces': async () => {
    await blank(); tool('form', 'site'); type('#tools [data-value=form]', 'blend'); for (const p of four(0, 0, 8000, 8000)) click(p); key('Enter'); key('Escape'); tool('skin', 'site'); click([1500, 4000]); key('Escape'); must(count('skin') === 1, 'no skin'); const s = last('skin'); const v = get(s.id).volume; must(v > 0 || get(s.id).bounds, 'an empty skin');
    choose(s.id); press('#right [data-act=faces]'); await wait(40); const l = [...document.querySelectorAll('[data-face]')]; must(l.length >= 6 && l.filter((x) => x.checked).length === 4, `${l.filter((x) => x.checked).length} of ${l.length}`); const b0 = JSON.stringify(get(s.id).bounds); for (const x of l.filter((x) => x.checked).slice(1)) x.checked = false; await ok('faces'); must(get(s.id).elem.p.faces.length === 1 && JSON.stringify(get(s.id).bounds) !== b0, 'still covers all');
  },
  'slab edges and points': async () => {
    await box(); const f = first('floor'); choose(f.id); const v = get(f.id).volume; type('#right [data-key=edge]', '400'); type('#right [data-key=edgeWidth]', '300'); must(get(f.id).volume > v, 'the edge is not thicker'); tool('floorspot', 'arch'); click([4000, 3000]); await wait(40); type('[data-dialog=floorpoint] [data-k=z]', '-60'); await ok('floorpoint'); key('Escape'); must(get(f.id).elem.p.points.length === 1, 'no point');
    choose(f.id); press('#right [data-act=flatten]'); must(!get(f.id).elem.p.points, 'still there');
  },
  'parts and assemblies': async () => {
    await box(); const w = first('wall'); choose(w.id); press('#tools [data-act], #right [data-act=divide]'.split(', ')[1]); await wait(40); await ok('divide'); must(ask0('pieces', { ids: [w.id] }).length > 5, 'few pieces'); must(app.table().rows.length > 1, 'no list of parts');
    choose(w.id); press('#right [data-act=undivide]'); must(!get(w.id).elem.p.parts, 'still divided'); choose(w.id, first('floor').id); tab('edit'); press('#tools [data-act=assembly]'); await wait(40); type('[data-dialog=assembly] [data-k=name]', 'A-9'); type('[data-dialog=assembly] [data-k=only]', ''); await ok('assembly'); must(app.all('wall').filter((e) => e.p.assembly === 'A-9').length === 1, 'not in the assembly');
    app.selected.clear(); press('#tools [data-act=assembly]'); await wait(40); type('[data-dialog=assembly] [data-k=only]', 'A-9'); await ok('assembly'); must(app.plan.shapes.filter((s) => s.cat === 'wall').every((s) => s.id === w.id), 'others still show');
  },
  'joists trusses loads and combinations': async () => {
    await blank(); area('joists', 'struct', four(0, 0, 6000, 4000)); must(count('joists') === 1 && get(last('joists').id).volume > 0, 'no beams'); const v = get(last('joists').id).volume; choose(last('joists').id); type('#right [data-key=gap]', '300'); must(get(last('joists').id).volume > v, 'the gap does nothing');
    tool('truss', 'struct'); click([0, 6000]); click([12000, 6000]); key('Escape'); const t = last('truss'); must(t && get(t.id).volume > 0, 'no truss'); choose(t.id); for (const s of ['howe', 'warren', 'vierendeel']) { type('#right [data-key=shape]', s); must(get(t.id).elem.p.shape === s && get(t.id).volume > 0, s); }
    app.do(() => { ask0('remove', { ids: [t.id, last('joists').id] }); return true; }); tool('column', 'struct'); click([0, 0]); click([6000, 0]); key('Escape'); press('[data-act=tool-beam]'); click([0, 0]); click([6000, 0]); key('Escape'); tool('load', 'struct'); type('#tools [data-value=fz]', 25); type('#tools [data-value=case]', 'live'); click([3000, 0]); key('Enter'); key('Escape'); const l = last('load'); must(l.p.fz === -25 && l.p.case === 'live', JSON.stringify(l));
    press('#tools [data-act=combos]'); await wait(40); type('[data-dialog=combos] [data-i=windLoad]', 1.2); tidy('combos'); await ok('combos'); must(app.state.info.windLoad === 1.2 && ask0('combos').length > 1, 'not kept'); press('#tools [data-act=solve]'); await wait(300); must(/1\.\d|D|고정|\+/.test(q('#lower').textContent), 'no result');
  },
  'room loads outlets and connections': async () => {
    await box(); tab('room'); press('[data-act=rooms]'); tab('mep'); press('#tools [data-act=spaces]'); await wait(40); must(document.querySelectorAll('#lower tbody tr').length === 1, 'no loads'); press('#tools [data-act=outlets]'); must(app.all('asset').some((a) => a.ty === 'diffuser'), 'no outlet');
    press('[data-act=tool-duct]'); click([500, 500]); click([8500, 500]); key('Enter'); key('Escape'); const n = count('duct'); press('#tools [data-act=connect]'); must(count('duct') > n, 'not connected');
  },
  'areas ratios and room lines': async () => {
    await box(); area('lot', 'room', four(-3000, -3000, 16000, 13000)); press('#tools [data-act=areas]'); must(count('area') === 1, 'no area'); press('#tools [data-act=ratios]'); await wait(30); must(document.querySelectorAll('.gauge').length === 2, 'no ratios'); must(ask0('ratios').coverage > 20, JSON.stringify(ask0('ratios'))); choose(last('area').id); type('#right [data-key=use]', 'none'); must(ask0('ratios').counted === 0, 'still counted');
    tool('divider', 'room'); click([4500, 0]); click([4500, 7000]); key('Escape'); press('#tools [data-act=rooms]'); must(count('room') === 2, `${count('room')} rooms`);
  },
  'the way out is measured': async () => {
    await box(); tab('arch'); press('[data-act=tool-door]'); click([4500, 0]); key('Escape'); tab('room'); press('[data-act=rooms]'); press('#tools [data-act=ways]'); await wait(40); must(app.plan.ways.length === 1 && q('#ways tbody tr'), 'no way'); type('#ways [data-limit]', 2); await wait(30); must(app.plan.ways[0].over, 'not over the limit'); tidy('ways'); press('#ways [data-off]');
    const n = count('note'); press('[data-act=tool-way]'); click([8000, 6000]); key('Escape'); must(count('note') === n + 2, 'not drawn');
  },
  'section box camera and explode': async () => {
    await box(); tab('study'); press('#tools [data-act=cutbox]'); await wait(150); const all = app.v3.pick(middle('#three')); must(all !== undefined, 'no 3D'); slide(q('#cut [data-c="3"]'), 40); await wait(200); must(app.cut && app.cut[1][0] < 9000, 'no box'); tidy('cut'); press('#cut [data-camera]'); await wait(60); const v = app.state.views.find((x) => x.kind === 'camera'); must(v?.box && v.eye, 'the view does not keep the box');
    slide(q('#cut [data-r=explode]'), 6000); await wait(200); must(app.explode === 6000, 'not apart'); press('#cut [data-off]'); must(!app.cut && !app.explode, 'stays cut'); press(`[data-act=saved-${v.id}]`); await wait(100); must(app.cut, 'the kept view is not cut'); must(app.plan.shapes.length > 3 && app.drawing.kind === 'camera', 'no camera drawing');
  },
  'levels and pictures under the plan': async () => {
    await box(); app.do(() => ask0('level', {})); const l = app.state.levels; const up = l.at(-1).id; const n0 = app.plan.shapes.length; press(`[data-act=level-${up}]`); const n = app.plan.shapes.length; tab('sheet'); press('#tools [data-act=underlay]'); [...document.querySelectorAll('.menu button')].find((b) => b.textContent.includes(l.find((x) => x.id !== up && x.z === 0).name)).click(); await wait(40); must(app.under && app.plan.shapes.length > n, `${n0} ${n} ${app.plan.shapes.length}`);
    const c = document.createElement('canvas'); c.width = 200; c.height = 100; c.getContext('2d').fillRect(20, 20, 100, 50); const m = await import('/src/forms.js'); const p = m.lay(app, c.toDataURL()); await wait(120); type('[data-dialog=image] [data-k=w]', 8000); await ok('image'); await p; must(count('image') === 1 && last('image').p.ratio === 0.5, 'no picture'); must(app.plan.shapes.some((s) => s.kind === 'image'), 'not drawn');
  },
};
