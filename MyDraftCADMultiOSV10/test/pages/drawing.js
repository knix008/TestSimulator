// Drawing with the mouse and by typing: what is clicked is what is drawn.
const checks = {
  'the tutorial is offered at the start': async () => { must(q('[data-dialog=welcome]'), 'no welcome'); press('[data-dialog=welcome] [data-b=later]'); await wait(40); must(!q('.shade'), 'still open'); },
  'lines follow the clicks and close': async () => {
    await blank(); press('[data-act=tool-line]'); must(q('[data-act=tool-line]').classList.contains('on') && /첫|시작|점/.test(q('#command').placeholder), q('#command').placeholder);
    click([0, 0]); click([60, 0]); click([60, 40]); must(app.state.run.picks === 3, `${app.state.run.picks} points`);
    type('[data-opt=closed], #ask input[type=checkbox]', true); press('[data-act=finish]'); type('[data-opt=closed], #ask input[type=checkbox]', false); must(count('line') === 3, `closed: ${count('line')}`);
    const l = shapes().map((e) => e.shape); must(l.every((s) => [...s.a, ...s.b].every((v) => close(v, Math.round(v), 0.11))), JSON.stringify(l)); app.start('');
  },
  'the pointer snaps to centres ends and crossings': async () => {
    await blank(); enter('cc; radius=20; 40,30', 'k', 'li; 0,30; 90,30', '', 'k'); app.start('line');
    hover([40.6, 30.5]); await until(() => view.mouse.why === 'center' && close(view.mouse.at[0], 40) && close(view.mouse.at[1], 30), 'no snap to the center', 4000);
    hover([89.5, 30.6]); await until(() => view.mouse.why === 'end' && close(view.mouse.at[0], 90), 'no snap to the end', 4000);
    hover([60.6, 30.4]); await until(() => view.mouse.why === 'cross' && close(view.mouse.at[0], 60), 'no snap to the cross', 4000);
    click([40.6, 30.5]); click([40.4, 60.2]); press('[data-act=stop]'); must(close(shapes().at(-1).shape.a[0], 40) && close(shapes().at(-1).shape.a[1], 30), `not from the centre: ${JSON.stringify(shapes().map((e) => e.shape))}`); app.start('');
  },
  'coordinates angles and formulas are typed': async () => {
    await blank(); enter('li; 0,0; @50<30; @20,0', '', 'k'); const l = shapes().map((e) => e.shape); must(l.length === 2 && close(l[0].b[0], 50 * Math.cos(Math.PI / 6)) && close(l[1].b[1], 25), JSON.stringify(l));
    enter('ci; 10*2,sqrt(16); 5', 'k'); const c = shapes().at(-1).shape; must(c.kind === 'circle' && close(c.c[0], 20) && close(c.c[1], 4) && close(c.r, 5), JSON.stringify(c));
    enter('cal', '2*pi*10', 'cal'); must(/62\.83/.test(q('#log').textContent), q('#log').textContent); enter('nonsense'); must(q('#log .bad'), 'no word about a wrong command');
  },
  'the command line remembers': async () => { const c = q('#command'); c.focus(); key('ArrowUp'); must(c.value === 'nonsense', c.value); key('ArrowUp'); must(c.value === 'cal' || c.value === 'k', c.value); key('Escape'); must(!c.value, 'not emptied'); },
  'every tool begins says what it wants and ends': async () => {
    await blank(); enter('rec; 0,0; 60,40', 'k', 'ci; 30,20; 8', 'k', 'li; 70,0; 90,40', '', 'k'); must(app.table.tools.length > 110, `${app.table.tools.length} tools`); const bad = [];
    for (const t of app.table.tools) { if (['image', 'text', 'mtext', 'leader', 'block_make', 'insert', 'paste'].includes(t.id) || !t.steps.length) continue; app.start(t.id); if (app.state.run?.tool !== t.id) bad.push(`${t.id}: does not start`); else if (!q('#command').placeholder.includes(': ')) bad.push(`${t.id}: says nothing`); hover([33, 21]); view.over(); app.start(''); if (app.state.run) bad.push(`${t.id}: goes on`); } must(!bad.length, bad.join('; '));
  },
  'every tool has a picture of its own': async () => { const { TOOL_ICONS } = await import('/src/toolicons.js'); const l = app.table.tools; const no = l.filter((t) => !TOOL_ICONS[t.id]); must(!no.length, no.map((t) => t.id).join()); const d = l.map((t) => TOOL_ICONS[t.id].join('|')); const twice = l.filter((t, i) => d.indexOf(d[i]) !== i); must(!twice.length, `the same: ${twice.map((t) => t.id)}`); },
  'text hatch and dimensions': async () => {
    await blank(); enter('rec; 0,0; 60,40', 'k', 'ci; 30,20; 8', 'k'); app.start('hatch'); click([5, 5]); must(count('hatch') === 1, 'no hatch'); app.start('');
    app.start('dim_h'); click([0, 0]); click([60, 0]); click([30, -10]); must(count('dim') === 1, 'no dimension'); app.start('');
    app.start('text'); await wait(40); must(q('[data-dialog=words]'), 'no text window'); type('[data-dialog=words] textarea', 'Ø 확인'); await ok('words'); click([10, 50]); must(count('text') === 1 && shapes().at(-1).shape.text === 'Ø 확인', JSON.stringify(shapes().at(-1).shape)); app.start('');
  },
  'Enter repeats the last tool and Esc steps back': async () => {
    await blank(); app.start('circle'); app.start(''); view.canvas.focus(); key('Enter'); must(app.state.run?.tool === 'circle', 'not again'); click([20, 20]); must(app.state.run.picks === 1, 'no centre'); key('Escape'); must(app.state.run?.picks === 0, 'no step back'); key('Escape'); must(!app.state.run, 'does not end');
  },
  'the wheel zooms where the pointer is': async () => {
    await blank(); const p = at([70, 40]); const before = view.toDrawing(view.where(p)); view.canvas.dispatchEvent(new WheelEvent('wheel', { ...p, deltaY: -120, bubbles: true, cancelable: true })); await wait(300); const after = view.toDrawing(view.where(p)); must(view.at.k > 5 && close(before[0], after[0], 0.2) && close(before[1], after[1], 0.2), `${view.at.k} ${before} ${after}`);
    press('[data-act=zoom-back]'); await wait(300); must(close(view.at.k, 5, 1e-3), `back: ${view.at.k}`);
  },
  'dark ink is seen on a dark background': async () => { app.keep({ theme: 'midnight' }); app.theme(); const l = (c) => (c.match(/\d+/g) ?? []).map(Number).reduce((a, b) => a + b, 0); must(view.ink('#000000') === '#ffffff' && l(view.ink('#1f2937')) > 300, view.ink('#1f2937')); app.keep({ theme: 'light' }); app.theme(); must(view.ink('#1f2937') === '#1f2937', 'changed in the light'); },
};
