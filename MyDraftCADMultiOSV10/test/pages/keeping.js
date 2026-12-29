// Layers, blocks, parts, tabs and files.
const layers = () => ask('layers').layers;
const checks = {
  'a layer is made used hidden and deleted': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await blank(); app.run('tab-layers'); press('#left [data-act=layer_add]'); await wait(40); type('[data-dialog=layer] [data-k=name]', '벽체'); await ok('layer'); must(layers().some((l) => l.name === '벽체'), 'no layer'); app.run('layer-벽체'); enter('li; 0,0; 50,0', '', 'k'); must(shapes()[0].layer === '벽체', shapes()[0].layer);
    press('[data-act="layer_flag-shown-벽체"]'); must(!layers().find((l) => l.name === '벽체').shown && !ask('at', { p: [25, 0], reach: 1 }), 'still seen'); press('[data-act="layer_flag-shown-벽체"]'); press('[data-act="layer_flag-locked-벽체"]'); click([25, 0]); must(!app.state.selection.length, 'a locked line was selected'); press('[data-act="layer_flag-locked-벽체"]');
    app.run('layer_remove-벽체'); await wait(40); must(q('.dialog') && count('line') === 1, 'does not ask'); all('.dialog footer .btn').at(-1).click(); await wait(40); must(!count('line') && layers().length === 1, 'still there');
  },
  'a layer is found by its name': async () => { await sample('house'); app.run('tab-layers'); type('#left [data-filter=layers]', 'wall'); must(all('.layer').filter((x) => x.offsetWidth).length === 1, 'not one'); type('#left [data-filter=layers]', ''); },
  'a block is made inserted edited and named': async () => {
    await blank(); enter('rec; 0,0; 10,10', 'k'); app.run('select-all'); app.start('block_make'); await wait(40); type('[data-dialog=block] [data-k=name]', '상자'); await ok('block'); click([0, 0]); must(ask('blocks').length === 1, 'no block'); app.start('');
    app.run('tab-blocks'); app.block = '상자'; app.run('block_insert'); await wait(20); click([40, 20]); click([70, 20]); app.start(''); must(count('insert') === 3, `${count('insert')} inserts`);
    app.run('block_edit'); await wait(40); must(app.state.tabs.length === 2 && q('[data-act=block_done]'), 'no tab for the block'); enter('ci; 5,5; 3', 'k'); press('[data-act=block_done]'); await wait(20); must(app.state.tabs.length === 1 && ask('blocks')[0].name === '상자', 'not back'); const s = text('print', {}); must((s.match(/<path|<circle|<polyline/g) ?? []).length, 'nothing drawn');
    app.run('block_rename'); await wait(30); type('[data-dialog=rename] [data-k=to]', 'box'); await ok('rename'); must(ask('blocks')[0].name === 'box' && shapes().filter((e) => e.shape.block === 'box').length === 3, 'not renamed');
  },
  'every part can be put into a drawing': async () => {
    await blank(); const { library } = app; must(library.groups.length >= 37 && library.count >= 4300 && library.groups.every((g) => g.count >= 100), `${library.groups.length} kinds, ${library.count} parts`);
    // One of every heading by its button, all others straight through the engine.
    const one = library.groups.flatMap((g) => g.sets.map((s) => s.items[0].id)); let n = 0;
    for (const id of one) { app.run(`part-${id}`); must(app.state.run?.tool === 'insert' && app.block, `${id} cannot be put in`); ask('pick', { p: [n * 100, 0], reach: 1 }); n++; } app.start(''); must(count('insert') === one.length && ask('blocks').length === one.length, `${count('insert')} of ${one.length}`);
    await blank(); const names = new Set(); for (const p of library.of.values()) names.add(ask('block_from', { name: p.ko, part: p.id })); must(names.size === library.count && ask('blocks').length === library.count, `${ask('blocks').length} blocks`); await blank();
  },
  'parts unfold by kind and are found by words': async () => {
    app.keep({ openParts: [], recentParts: [] }); app.run('tab-tools'); app.run('tab-library'); const kinds = () => all('#left [data-kind]'); must(kinds().length === app.library.groups.length && !q('#left .part'), 'not folded');
    press('[data-act=kind-gears]'); must(all('#left .part').length === app.library.groups.find((g) => g.id === 'gears').count, `${all('#left .part').length} gears`); await until(() => all('#left .part img[src]').length > 8, 'no pictures'); must(all('#left .part img[src]').length < 100, 'pictures nobody sees'); await Promise.all(all('#left .part img[src]').map((i) => i.decode()));
    const box = q('#left .scroll'); const last = all('#left .part').at(-1); last.scrollIntoView(); await until(() => last.querySelector('img[src]'), 'no picture after scrolling');
    // Folding keeps the title where it was pressed; placing a part moves nothing.
    q('[data-kind=gears]').scrollIntoView(); const at = box.scrollTop; last.click(); must(box.isConnected && box.scrollTop === at, 'the list moves'); app.start(''); press('[data-act=kind-gears]'); must(!q('#left [data-kind] .part'), 'does not fold');
    app.run('tab-tools'); app.run('tab-library'); must(q('#left .part-group .part')?.dataset.act === last.dataset.act, 'not among the last used');
    const find = (w) => { type('#left [data-filter=library]', w); return all('#left .part').map((b) => b.title); };
    let l = find('m8 볼트 40'); must(l.some((t) => t === '육각 볼트 M8 × 40') && l.every((t) => /M8/.test(t)), l.slice(0, 5).join()); l = find('bearing 6204'); must(l.length >= 2 && l.every((t) => t.includes('6204')), l.join()); must(find('100x100').length > 1, 'x is not ×'); must(!find('없는것').length && q('#left .empty'), 'something was found'); must(find('m').length === 200, 'no limit'); must(!find('').length || q('#left [data-kind]'), 'the kinds do not come back');
  },
  'the name of every part is seen whole': async () => {
    for (const l of ['ko', 'en']) { app.keep({ language: l, openParts: app.library.groups.map((g) => g.id) }); app.relabel(); app.run('tab-library'); await wait(100); const b = all('#left [data-kind] .part'); must(b.length === app.library.count, `${b.length} parts`); const cut = b.filter((x) => { const s = x.lastElementChild; const r = s.getBoundingClientRect(); const o = x.getBoundingClientRect(); return s.scrollWidth > s.clientWidth + 1 || r.bottom > o.bottom || r.height < 10; }); must(!cut.length, `${l}: ${cut.length} are cut, ${cut.slice(0, 3).map((x) => x.title)}`); }
    app.keep({ language: 'ko', openParts: [] }); app.relabel();
  },
  'a block becomes a part of mine': async () => { app.block = ask('blocks')[0].name; await app.run('block_keep'); must(app.mine.length === 1 && q('[data-act^=part-mine]'), 'not kept'); await app.run(`part_drop-${app.mine[0].id}`); must(!app.mine.length, 'not dropped'); },
  'several drawings are open at once': async () => {
    await blank(); enter('li; 0,0; 9,9', '', 'k'); press('#docs [data-act=new]'); must(app.state.tabs.length === 2 && !count('line'), 'no second'); key('Tab', { ctrlKey: true }); must(count('line') === 1, 'not the first'); const id = app.state.tab; const r = app.close(id); await wait(40); must(/저장/.test(q('.dialog')?.textContent ?? ''), 'does not ask'); press('.dialog [data-b=drop]'); await r; must(app.state.tabs.length === 1, 'not closed');
  },
  'a drawing goes out and comes back': async () => {
    await sample('flange'); const n = app.state.count; const { base64 } = await import('/src/ui.js'); const files = Object.fromEntries(['mdc', 'dxf'].map((k) => [k, base64(bytes('save', { kind: k }))])); for (const k of ['mdc', 'dxf']) { await blank(); must(app.openFile(`a.${k}`, files[k]), `${k} does not open`); must(app.state.count === n, `${k}: ${app.state.count} of ${n}`); }
    const got = []; const real = app.save; app.save = async (name, data) => { got.push([name, data.length]); return name; }; try { for (const a of ['export-svg', 'save']) await app.run(a); } finally { app.save = real; } must(got.length === 2 && got.every(([, l]) => l > 2000), JSON.stringify(got)); must(!app.state.changed, 'still unsaved');
  },
  'every release of the exchange formats goes out and in': async () => {
    await sample('flange'); const n = app.state.count; const got = []; const real = app.save; app.save = async (name, data) => { got.push([name, data]); return name; };
    try {
      app.run('export-cad'); await wait(40); const kinds = all('[data-dialog=cad] option').map((o) => o.value); must(kinds.length === 18, `${kinds.length} releases`); press('.dialog [data-x]'); await wait(20);
      for (const k of ['dxf', 'dxf-r12', 'dxf-2004', 'dwg-r14', 'dwg-2018']) { app.run('export-cad'); await wait(30); const s = q('[data-dialog=cad] select'); s.value = k; s.dispatchEvent(new Event('change', { bubbles: true })); await ok('cad'); await wait(20); }
    } finally { app.save = real; }
    must(got.map((g) => g[0].slice(-3)).join() === 'dxf,dxf,dxf,dwg,dwg', got.map((g) => g[0]).join()); const { base64 } = await import('/src/ui.js');
    for (const [name, data] of got) { await blank(); must(app.openFile(name, base64(data)), `${name} does not open`); must(app.state.count >= n, `${name}: ${app.state.count} of ${n}`); }
  },
  'paths for a machine are written': async () => {
    await blank(); enter('rec; 0,0; 60,40', 'k', 'ci; 30,20; 8', 'k'); const got = []; const real = app.save; app.save = async (name, data) => { got.push([name, data]); return name; };
    try { app.run('export-machine'); await wait(40); type('[data-dialog=machine] [data-k=feed]', '750'); await ok('machine'); await wait(20); } finally { app.save = real; }
    must(got.length === 1 && got[0][0].endsWith('.nc') && got[0][1].includes('F750') && /^G3 /m.test(got[0][1]) && got[0][1].trim().endsWith('M2'), JSON.stringify(got).slice(0, 300));
  },
  'a view gets a name and comes back': async () => {
    await sample('flange'); const { x, y, k } = view.at; app.run('view_add'); await wait(40); type('[data-dialog=view] [data-k=name]', '앞'); await ok('view'); view.zoom(3); must(!near(view.at.k, k), 'not zoomed'); app.run('view-앞'); must(near(view.at.k, k) && near(view.at.x, x) && near(view.at.y, y), JSON.stringify(view.at)); app.run('view_drop-앞'); must(!ask('doc').views['앞'], 'still there');
  },
  'a broken file is refused with words': async () => { const n = app.state.tabs.length; must(!app.openFile('x.dxf', btoa('nonsense')) || app.state.count === 0, 'opened'); await wait(20); must(app.state.tabs.length >= n, 'lost a drawing'); app.opened(); },
  'work is kept for the next time': async () => { await blank(); enter('ci; 5,5; 3', 'k'); await app.keepsake.now(); await wait(60); const k = await import('/src/keepsake.js'); const l = await k.last(); must(l?.list?.length && l.list.some((w) => w.text.includes('circle')), 'not kept'); },
  'own words keys and tools': async () => {
    await blank(); app.run('own'); await wait(60); const row = (act) => q(`[data-own=${act}]`); const word = row('tool-line').querySelector('[data-word]'); word.value = '선분'; const hot = row('tool-circle').querySelector('[data-hot]'); hot.focus();
    const down = (el, o) => el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...o })); down(hot, { key: 's', code: 'KeyS', ctrlKey: true }); must(!hot.value, 'a key of the program was taken'); down(hot, { key: 'k', code: 'KeyK', altKey: true }); must(hot.value === 'Alt+K', hot.value);
    for (const id of ['circle', 'line']) row(`tool-${id}`).querySelector('[data-star]').click(); await ok('own'); await wait(30); app.run('tab-tools'); must(q('[data-act=group-mine]'), 'no title'); must(all('#tools [data-set=mine] [data-act^=tool-]').length === 2, 'not two tools');
    enter('선분'); must(app.state.run?.tool === 'line', `the word starts ${app.state.run?.tool}`); app.start(''); down(document.body, { key: 'k', code: 'KeyK', altKey: true }); must(app.state.run?.tool === 'circle', 'the key starts nothing'); app.start('');
    app.run('star-line'); app.run('star-circle'); must(!q('[data-act=group-mine]'), 'the title stays'); app.keep({ words: {}, hot: {} }); ask('own_words', { list: [] });
  },
  'a command file draws': async () => { await blank(); ask('script', { text: '# comment\nrec; 0,0; 60,40\nk\nci; 30,20; 8\nk\n' }); app.refresh(true); must(count('poly') === 1 && count('circle') === 1, 'not drawn'); },
};
