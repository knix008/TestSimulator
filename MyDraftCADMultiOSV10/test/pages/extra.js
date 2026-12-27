// Places found from others, own coordinates, looks of dimensions, parts of drawings as files.
const { base64 } = await import('/src/ui.js');
const { L } = await import('/src/i18n.js');
const menu = (words) => { const b = all('.menu button').find((x) => x.textContent.includes(words)); must(b, `no ${words} in the menu: ${all('.menu button').map((x) => x.textContent).join(', ')}`); return b; };
/** What is saved while `f` runs: names and bytes. */
const saved = async (f) => { const got = []; const real = app.save; app.save = async (name, data) => { got.push([name, typeof data === 'string' ? data : new Uint8Array(data)]); return name; }; try { await f(); } finally { app.save = real; } return got; };
const inside = (where, box, rows) => { const b = box.getBoundingClientRect(); for (const r of rows) { const a = r.getBoundingClientRect(); must(a.width && a.bottom <= b.bottom + 1 && a.right <= b.right + 1, `${where}: ${r.textContent.trim().slice(0, 40)} is cut off`); } };
const JWW = 'SAMPLE_JWW';

const checks = {
  'a place is found from two others': async () => {
    await blank(); const aids = () => all('#status [data-act^=aid-]'); must(aids().length === 2 && aids().every((b) => b.disabled), 'the buttons wait without a tool');
    enter('li', '0,0', '10,0', '', 'li', '40,10', '40,30', ''); app.start('line'); await wait(60); must(aids().every((b) => !b.disabled), 'the buttons are off while a point is wanted');
    press('#status [data-act=aid-mid]'); await wait(60); must(aids()[0].classList.contains('on') && ask('state').run.aid === 'mid', 'not on'); click([0, 0]); click([40, 30]); await wait(60); must(!ask('state').run.aid, 'it stays on');
    app.snapMenu({ x: 300, y: 300 }); must(all('.menu button').length === 13, `${all('.menu button').length} entries`); menu(L('두 선의 교점', 'Where two lines meet')).click(); await wait(60); click([5, 0]); click([40, 20]); enter(''); app.start(''); await wait(60);
    const s = shapes().at(-1).shape; const p = JSON.stringify(s); must(p.includes('20') && p.includes('15') && p.includes('40'), p); const pts = s.kind === 'line' ? [s.a, s.b] : s.nodes?.map((n) => n.p ?? n); must(pts && close(pts[0][0], 20) && close(pts[0][1], 15) && close(pts[1][0], 40) && close(pts[1][1], 0), p);
    app.start('line'); await wait(40); press('#status [data-act=aid-mid]'); await wait(40); press('#status [data-act=aid-mid]'); await wait(40); must(!ask('state').run.aid, 'a second press does not switch it off'); app.start('');
  },
  'a system of coordinates is made, used and left': async () => {
    await blank(); must(!q('#frame')?.offsetWidth, 'a name without a system'); enter('ucs', '10,10', '10,40'); app.start(''); await wait(80); const { frame, frames } = ask('doc'); must(frame && close(frames[frame][2], Math.PI / 2), JSON.stringify(frames)); must(q('#frame').offsetWidth && q('#frame').textContent.includes(frame), 'the status bar does not tell it');
    enter('li', '0,0', '20,0', ''); const s = shapes().at(-1).shape; must(JSON.stringify(s).includes('30'), JSON.stringify(s)); hover([10, 30]); await wait(60); const said = q('#at').textContent.match(/-?[\d.]+/g).map(Number); must(close(said[0], 20, 0.3) && close(said[1], 0, 0.3), q('#at').textContent);
    app.start(''); ask('select', { what: 'none' }); app.refresh(); await wait(60); const pick = q('[data-frame]'); must(pick && pick.value === frame, 'no choice in the right panel'); type(pick, ''); await wait(60); must(ask('doc').frame === '', 'still in use'); hover([10, 30]); await wait(60); must(close(Number(q('#at').textContent.match(/-?[\d.]+/)[0]), 10, 0.3), q('#at').textContent);
    app.run('frames'); await wait(40); menu(frame).click(); await wait(60); must(ask('doc').frame === frame, 'not used again'); tidy('with a system'); enter('wcs'); await wait(40); must(ask('doc').frame === '', 'wcs does not leave it');
    app.run(`frame-${frame}`); app.run('frames'); await wait(40); menu(L('지금 것 지우기', 'Delete the one in use')).click(); await wait(60); must(!Object.keys(ask('doc').frames).length && !q('[data-frame]'), 'not deleted');
  },
  'dimensions get looks with names': async () => {
    await blank(); app.start('dim_aligned'); for (const p of [[0, 0], [40, 0], [20, 10]]) click(p); app.start(''); must(count('dim') === 1, `${count('dim')} dimensions`);
    app.run('drawing'); await wait(60); const pane = () => q('[data-dialog=drawing] .body'); const D = '[data-dialog=drawing] ';
    for (const t of all(`${D}[data-tab]`).map((b) => b.dataset.tab)) { press(`${D}[data-tab=${t}]`); await wait(20); inside(`tab ${t}`, pane(), all(`${D}.sets > .set`)); }
    const tabs = all(`${D}[data-tab]`).map((b) => b.dataset.tab).filter((t) => { press(`${D}[data-tab=${t}]`); return q(`${D}[data-look]`); }); must(tabs.length === 2, tabs.join());
    press(`${D}[data-tab=${tabs[0]}]`); press(`${D}[data-look-add]`); await wait(20); type(`${D}[data-look-name]`, 'Small'); await wait(20); must(q(`${D}[data-look]`).value === 'Small', 'not named');
    for (const t of tabs) { press(`${D}[data-tab=${t}]`); await wait(20); inside(`tab ${t} with a look`, pane(), all(`${D}.sets > .set`)); const h = all(`${D}.sets > .set > :last-child:not([type=checkbox])`).map((b) => b.getBoundingClientRect()); must(h.every((r) => near(r.right, h[0].right) && near(r.left, h[0].left)), 'fields out of line'); straight(`tab ${t}`, `${D}.looks .btn`); }
    press(`${D}[data-tab=${tabs[0]}]`); const field = q(`${D}[data-k="dims.scale"]`) ?? q(`${D}.sets input[type=number]`); type(field, 0.5); await ok('drawing'); const d = ask('doc'); must(d.style === 'Small' && Object.keys(d.styles).join() === 'Small', JSON.stringify(d.styles)); must(JSON.stringify(d.styles.Small) !== JSON.stringify(d.dims), 'the usual look changed instead');
    must((shapes()[0].shape.style ?? '') === '', 'an old dimension got the look'); ask('select', { what: 'all' }); app.refresh(); await wait(60); const look = all('#right select, aside select').find((s) => [...s.options].some((o) => o.value === 'Small') && !s.dataset.doc); must(look, 'no look among the properties'); type(look, 'Small'); await wait(60); must(shapes()[0].shape.style === 'Small', 'the look is not taken');
    app.run('drawing'); await wait(60); press(`${D}[data-tab=${tabs[0]}]`); type(`${D}[data-look-name]`, 'Tiny'); await ok('drawing'); must(shapes()[0].shape.style === 'Tiny', 'the dimension lost its look with the name');
    app.run('drawing'); await wait(60); press(`${D}[data-tab=${tabs[0]}]`); press(`${D}[data-look-drop]`); await ok('drawing'); must(!Object.keys(ask('doc').styles).length && (shapes()[0].shape.style ?? '') === '', 'not deleted'); must(ask('state').undo, 'no way back');
  },
  'a part and the points go to files': async () => {
    await blank(); enter('li', '0,0', '10,0', '', 'ci', '30,30', '5', ''); ask('layer_add', { layer: { name: 'walls', color: '#ff0000', width: 0.5, line: 'continuous' } }); ask('layer_use', { name: 'walls' }); enter('li', '0,20', '10,20', '', 'po', '3,4', ''); app.start(''); await wait(40); const n = shapes().length; must(n === 4, `${n} entities`);
    const part = async (what, kind) => (await saved(async () => { app.run('part_out'); await wait(40); type('[data-dialog=part] [data-k=what]', what); type('[data-dialog=part] [data-k=kind]', kind); await ok('part'); await wait(40); }))[0];
    const wall = await part('layer:walls', 'mdc'); must(wall[0].endsWith('.mdc') && JSON.parse(new TextDecoder().decode(wall[1])).entities.length === 2, wall[0]);
    ask('select', { what: 'kind', kind: 'circle' }); if (ask('state').selection.length !== 1) { ask('select', { what: 'none' }); app.start(''); click([35, 30]); } app.refresh(); must(ask('state').selection.length === 1, 'the circle is not selected'); const one = await part('selected', 'dxf'); must(one[0].endsWith('.dxf'), one[0]);
    app.run('part_out-walls'); await wait(40); must(q('[data-dialog=part] [data-k=what]').value === 'layer:walls', 'the layer is not offered'); press('.dialog [data-x]'); await wait(20);
    ask('select', { what: 'none' }); app.refresh(); const pts = async (nodes) => (await saved(async () => { app.run('points_out'); await wait(40); type('[data-dialog=pointsout] [data-k=nodes]', nodes); await ok('pointsout'); await wait(40); }))[0]; const few = await pts(false); must(few[0].endsWith('.csv') && String(few[1]).trim() === '3,4', String(few[1])); must(String((await pts(true))[1]).trim().split('\n').length >= 5, 'no ends');
    must(shapes().length === n, 'the drawing changed'); await blank(); must(app.openFile('one.dxf', base64(one[1])) && app.state.count === 1, 'the part does not open');
  },
  'a JWW drawing opens and stays as it is': async () => {
    await blank(); must(app.openFile('plan.jww', JWW), 'does not open'); await wait(80); must(app.state.count > 5, `${app.state.count} entities`); must(app.file('mdc').endsWith('plan.mdc'), app.file('mdc')); const got = await saved(() => app.run('save')); must(got.length === 1 && got[0][0].endsWith('.mdc'), JSON.stringify(got.map((g) => g[0])));
    must(!app.openFile('bad.jww', btoa('JwwData. but nothing more')), 'a broken file opens'); await wait(30); app.opened();
  },
  'the new entries of the menus work': async () => {
    await blank(); enter('li', '0,0', '10,0', '', 'li', '0,0', '10,0', '', 'po', '3,4', ''); app.start(''); app.run('select-double'); await wait(40); must(app.state.selection.length === 1, `${app.state.selection.length} doubles`); app.run('select-points'); await wait(40); must(app.state.selection.length === 1 && shapes().find((e) => e.id === app.state.selection[0])?.shape.kind !== 'line', 'not the point');
    for (const m of ['file', 'edit', 'view']) { q('.menu')?.remove(); press(`[data-act=menu-${m}]`); await wait(40); const r = q('.menu').getBoundingClientRect(); must(r.bottom <= innerHeight + 1 && r.top >= 0, `the menu ${m} runs out of the window`); const b = all('.menu button'); must(b.every((x) => q('svg', x)), `${m}: an entry without a picture`); const icons = b.map((x) => q('svg', x).innerHTML); must(new Set(icons).size === icons.length, `${m}: a picture is there twice: ${b.filter((x, i) => icons.indexOf(icons[i]) !== i).map((x) => x.textContent)}`); }
    q('.menu')?.remove(); for (const id of ['parabola_4p', 'parabola_fd', 'spline_add', 'segment_arc', 'gap', 'duplicate', 'delete_area', 'paste_points', 'frame', 'info_inside']) { if (!app.tool[id]) throw new Error(`no tool ${id}`); app.start(id); await wait(10); } app.start('');
  },
};
