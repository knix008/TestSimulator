// The side panels and the lower one: tools on the left, properties on the right, and everything in
// them stands in rows and columns. Measured, in both languages.
const { solid } = app;
const box = (e) => e.getBoundingClientRect();
const seen = (s, root) => all(s, root).filter((e) => e.offsetWidth && getComputedStyle(e).visibility !== 'hidden');
const said = (e) => String(e.title || e.getAttribute('aria-label') || e.textContent || e.getAttribute('class')).trim().slice(0, 30);
const even = (where, what, l, by = 1.01) => { if (l.length) for (const [v, e] of l) must(Math.abs(v - l[0][0]) <= by, `${where}: ${what} of “${said(e)}” is ${v.toFixed(1)}, others ${l[0][0].toFixed(1)}`); };
const mid = (e) => { const r = box(e); return r.top + r.height / 2; };
const model = async (id = '') => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000); await wait(400); };
/** Rows, columns and the ends of a panel. */
const lined = async (where) => {
  await wait(0);
  for (const p of ['#left', '#right', '#lower']) {
    const root = q(p); if (!root || root.classList.contains('folded')) continue; const w = `${where} ${p}`; const edge = box(root);
    for (const row of seen('header.tabs, .panel-bar, .ends3', root)) { const l = seen(':scope > .btn, :scope > button, :scope > b, :scope > input, :scope > .search', row); even(w, 'the middle', l.map((e) => [mid(e), e])); const b = l.filter((e) => e.matches('.btn:not(.fold-button)')); even(w, 'the height', b.map((e) => [box(e).height, e])); for (const e of l) must(box(e).right <= edge.right + 1 && box(e).left >= edge.left - 1, `${w}: “${said(e)}” is cut off`); }
    // One grid: pictures, words and values each begin and end on one line.
    const rows = seen('.scroll .field, .scroll h3', root); const kids = (n) => rows.map((r) => (r.matches('h3') && r.firstElementChild.matches('button') ? r.firstElementChild : r).children[n]).filter((e) => e?.offsetWidth || e?.getBoundingClientRect().width);
    even(w, 'the left edge', kids(0).map((e) => [box(e).left, e])); even(w, 'the words', kids(1).map((e) => [box(e).left, e]));
    const f = seen('.scroll .field:not(.fact)', root).map((r) => r.children[2]).filter(Boolean); even(w, 'the start of the value', f.map((e) => [box(e).left, e])); const wide = f.filter((e) => !e.matches('[type=checkbox]')); even(w, 'the end of the value', wide.map((e) => [box(e).right, e])); even(w, 'the end of what is told', [...wide, ...seen('.scroll .fact b', root)].map((e) => [box(e).right, e]));
    for (const r of [...seen('.scroll .field', root), ...seen('.value-row', root), ...seen('.item', root)]) { const c = [...r.children].filter((e) => box(e).width && !e.matches('textarea')); even(w, 'the middle', c.map((e) => [mid(e), e]), 1.6); }
    for (const n of [0, 1, 2]) { const c = seen('.value-row', root).map((r) => r.children[n]).filter((e) => box(e).width); even(w, 'the column', c.map((e) => [box(e).left, e])); }
    // Tools: squares of one size, in the same columns under every title.
    const t = seen('.toolgrid .btn', root); if (t.length > 1) { even(w, 'the width', t.map((e) => [box(e).width, e])); even(w, 'the height', t.map((e) => [box(e).height, e])); const cols = [...new Set(t.map((e) => Math.round(box(e).left)))].sort((a, b) => a - b); for (let i = 2; i < cols.length; i++) must(Math.abs((cols[i] - cols[i - 1]) - (cols[1] - cols[0])) <= 1.5, `${w}: uneven columns ${cols}`); for (const e of t) must(!e.textContent.trim() && e.title && e.getAttribute('aria-label'), `${w}: ${said(e)} has words, or none for the pointer`); }
    for (const s of seen('.scroll', root)) must(s.scrollWidth <= s.clientWidth + 1, `${w}: wider than the panel`);
  }
  numbers(where);
};
/** Less, the number in the middle, its unit, more. */
const numbers = (where, root = document) => {
  for (const i of seen('input[type=number], input[data-num]', root)) {
    const n = i.parentNode; must(n.matches('.num'), `${where}: ${said(i)} has no buttons`); const [less, more] = ['-1', '1'].map((w) => q(`button[data-by="${w}"]`, n)); const unit = q(':scope > i', n); const slide = q('input[type=range]', n); const l = [less, ...(slide ? [slide] : []), i, ...(unit ? [unit] : []), more].map((e) => box(e));
    for (let k = 1; k < l.length; k++) must(l[k].left >= l[k - 1].right - 1, `${where}: ${said(i)} is out of order`); must(getComputedStyle(i).textAlign === (slide ? 'right' : 'center'), `${where}: ${said(i)} is not in the middle`); must(l[1].width >= 22, `${where}: no room for ${said(i)} (${l[1].width})`); must(near(box(less).height, box(more).height), `${where}: buttons of ${said(i)}`);
  }
};
const checks = {
  'no row under the toolbar tells about the tool': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await sample('flange'); const b = box(q('#bar')).bottom; for (const go of [() => {}, () => app.start('rect'), () => app.start('')]) { go(); await wait(30); must(near(box(q('#work')).top, b), `${box(q('#work')).top - b} px between the toolbar and the drawing`); }
    app.start('rect'); must(q('#command').placeholder.includes('사각형'), q('#command').placeholder); app.start(''); must(!q('#command').placeholder.includes('사각형'), 'the words stay');
  },
  'the tools stand in the left panel': async () => {
    app.run('tab-tools'); const ids = app.table.tools.map((t) => t.id); must(ids.every((id) => q(`#left #tools [data-act="tool-${id}"]`)), 'a tool is missing'); press('#tools [data-act=tool-circle]'); must(app.state.run?.tool === 'circle' && q('#tools [data-act=tool-circle]').matches('.on'), 'the tool does not start'); app.start('');
    press('[data-act=group-dim]'); must(!q('#tools [data-act=tool-dim_h]'), 'a title does not fold its tools'); app.start('dim_h'); must(q('#tools [data-act=tool-dim_h]')?.matches('.on'), 'the tool at work is not shown'); app.start('');
    type('#find-tool', '해치'); must(q('#found [data-act=tool-hatch]') && q('#toolsets').hidden, 'not found'); type('#find-tool', ''); must(!q('#toolsets').hidden, 'the tools do not come back');
  },
  'the right panel changes the tool and what is selected': async () => {
    await blank(); enter('ci; 30,20; 8', 'k'); app.run('select-all'); app.start('rotate'); must(q('#right #ask [data-opt=angle]') && q('#right #ends [data-act=stop]').offsetWidth, 'no settings of the tool'); app.start(''); must(!q('#ask').children.length && q('#ends').hidden, 'they stay'); app.run('select-all'); await wait(40);
    const r = all('#right .field').find((f) => f.textContent.includes('반지름')).querySelector('input'); type(r, 12); must(close(shapes()[0].shape.r, 12), JSON.stringify(shapes()[0].shape)); await wait(0); const more = all('#right .field').find((f) => f.textContent.includes('반지름')).querySelector('button[data-by="1"]'); more.click(); must(close(shapes()[0].shape.r, 13), `the button makes ${shapes()[0].shape.r}`);
  },
  'a body gets its name colour material and size on the right': async () => {
    await model(); await solid.act('solid.box', { length: 40, width: 30, height: 12 }); const pick = async () => { const name = solid.state.bodies[0].name; solid.picked = [{ type: 'body', body: name, name }]; solid.view.choose(solid.picked); solid.right(); await until(() => q('[data-own3=color]'), 'nothing to change'); }; await pick(); await lined('a body');
    const length = all('#right [data-value3]')[0]; must(length?.value === '40' && q('i', length.parentNode).textContent === 'mm', `size ${length?.value}`); type(length, '55'); await until(async () => { const r = (await solid.engine.ask('run', { id: 'inspect.measure', params: {} })).result.bodies[0].bbox; return close(r.max[0] - r.min[0], 55); }, 'the size does not change');
    await pick(); type('[data-own3=color]', '#cc3322'); await until(() => solid.now.about?.look?.color === '#cc3322', 'no colour'); await until(() => q('[data-own3=material]'), 'the body is no longer picked'); type('[data-own3=material]', 'Steel'); await until(async () => (await solid.engine.ask('run', { id: 'inspect.measure', params: {} })).result.bodies[0].material === 'Steel', 'no material'); await pick(); type('[data-own3=name]', '받침'); await until(() => solid.state.bodies[0].name === '받침', 'no name');
  },
  'a formula grows by the buttons beside it': async () => {
    await model(); await solid.act('parameters.add', { name: 'w', expression: '30 mm' }).catch(() => {}); await app.run('do3-solid.box'); await wait(150); const i = q('#form3 [data-f3=length]'); const more = (w) => q(`button[data-by="${w}"]`, i.parentNode).click(); type(i, '10'); more(1); must(i.value === '11', i.value); type(i, 'w/2'); more(1); more(1); must(i.value === 'w/2 + 2', i.value); more(-1); more(-1); must(i.value === 'w/2', i.value); more(-1); must(i.value === 'w/2 - 1', i.value); must(solid.form.values.length === 'w/2 - 1', solid.form.values.length);
    const x = q('#form3 [data-axis3="center:0"]'); type(x, '5'); must(solid.form.values.center === '5, 0, 0', solid.form.values.center); solid.stop(true);
  },
  'everything in the panels stands in rows and columns': async () => {
    for (const l of ['ko', 'en']) {
      app.keep({ language: l, openParts: [] }); app.relabel(); await sample('flange'); app.run('tab-library'); await lined(`${l} library folded`); app.keep({ openParts: ['gears', 'welds'], recentParts: ['spring', 'car'] }); app.run('tab-tools'); for (const t of ['tools', 'layers', 'blocks', 'library']) { app.run(`tab-${t}`); await wait(20); await lined(`${l} ${t}`); } app.run('tab-tools');
      for (const id of app.table.tools.filter((t) => t.opts.length && !['image', 'insert', 'text', 'mtext', 'leader', 'block_make'].includes(t.id)).map((t) => t.id)) { app.start(id); await lined(`${l} ${id}`); } app.start('');
      for (const e of shapes().filter((x, i, a) => a.findIndex((y) => y.shape.kind === x.shape.kind) === i)) { ask('stop'); ask('choose', { ids: [e.id] }); app.refresh(true); await lined(`${l} ${e.shape.kind}`); } app.run('select-all'); await lined(`${l} many`); app.run('select-none');
      await model('housing'); for (const t of ['tools', 'tree', 'values', 'parts']) { await app.run(`tab3-${t}`); await wait(150); await lined(`${l} 3D ${t}`); } await app.run('tab3-tools');
      for (const id of ['solid.extrude', 'solid.hole', 'solid.box', 'solid.fillet', 'solid.move', 'solid.pattern.rectangular', 'joint.create', 'motion.study', 'sheet.flange']) { await app.run(`do3-${id}`); await wait(60); if (q('[data-more3]')) { q('[data-more3]').click(); await wait(30); } await lined(`${l} ${id}`); solid.stop(true); }
      await model('bracket'); await solid.act('sketch.edit', { sketch: solid.state.sketches[0].id }, true); await wait(100); await lined(`${l} a sketch`); for (const id of ['sketch.polygon.inscribed', 'sketch.fillet']) { await app.run(`do3-${id}`); await wait(30); await lined(`${l} ${id}`); solid.stop(true); } await solid.act('sketch.finish', {}, true);
    }
    app.keep({ language: 'ko' }); app.relabel();
  },
  'numbers in every window have less more and a unit': async () => {
    await sample('flange'); let n = 0; for (const w of ['settings-general', 'settings-home', 'settings-look', 'settings-view', 'settings-model', 'settings-snap', 'drawing', 'drawing-dims', 'page', 'layer_add', 'export-picture', 'export-machine']) { app.run(w); await wait(50); numbers(w, q('.dialog')); n += seen('.dialog .num').length; q('.dialog [data-x]')?.click(); await wait(20); } must(n > 15, `only ${n} numbers seen`);
  },
};
