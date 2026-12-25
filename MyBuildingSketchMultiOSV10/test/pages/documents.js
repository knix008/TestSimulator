// Annotation, views, sheets and the print window.
const checks = {
  'dimensions tags texts and details': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); press('[data-act=tool-door]'); click([4500, 0]); key('Escape'); tab('note');
    press('[data-act=tool-dim]'); click([0, 0]); click([9000, 0]); key('Enter'); must(count('note') === 1, 'no dimension');
    press('[data-act=tool-text]'); click([4500, 3500]); await wait(40); type('[data-dialog=text] [data-k=text]', '확인'); await ok('text');
    press('[data-act=tool-tag]'); click([4500, 0]); tab('detail'); press('[data-act=tool-pen]'); click([1000, 1000]); click([2000, 2000]); key('Enter');
    press('[data-act=tool-region]'); for (const p of [[6000, 1000], [8000, 1000], [8000, 3000]]) click(p); key('Enter');
    press('[data-act=tool-cloud]'); for (const p of [[1000, 4000], [3000, 4000], [3000, 6000], [1000, 6000]]) click(p); key('Enter'); key('Escape');
    tab('note'); must(count('note') === 6, `${count('note')} notes`); const n = count('note'); press('[data-act=autodim]'); must(count('note') > n, 'no dimensions by itself');
    press('[data-act=tagall]'); const list = [...document.querySelectorAll('.menu button')]; must(list.length >= 2, 'what to tag'); list.at(-1).click(); must(count('note') > n + 1, 'no tags');
  },
  'sections callouts and drafting views': async () => {
    tab('sheet'); press('[data-act=tool-section]'); click([-1000, 3500]); click([10000, 3500]); await wait(80); must(app.drawing.kind === 'section' && app.plan.shapes.length > 5, 'empty section');
    press('[data-act=tool-callout]'); must(app.drawing.kind === 'plan', 'not in a plan'); app.plan.origin = [5000, 3500]; app.plan.scale = 0.05; click([3000, -1000]); click([6000, 2000]); await wait(60); must(app.drawing.kind === 'callout', 'no callout');
    press('[data-act=draft]'); await wait(60); must(app.drawing.kind === 'draft', 'no drafting view'); tab('detail'); press('[data-act=tool-pen]'); app.plan.origin = [0, 0]; click([0, 0]); click([3000, 1000]); key('Enter'); key('Escape');
    must(app.all('note').at(-1).p.view === app.drawing.id, 'the line is not in the drafting view'); must(app.plan.shapes.length >= 1, 'nothing drawn'); app.run(`level-${app.level}`);
  },
  'view rules hide and colour': async () => {
    tab('sheet'); const n = app.plan.shapes.filter((s) => s.cat === 'door').length; must(n > 0, 'no door in the plan'); press('[data-act=looks]'); await wait(40);
    press('[data-dialog=looks] [data-f] [data-plus]'); type('[data-dialog=looks] [data-k=key]', ''); type('[data-h=door]', true); type('[data-fine]', true);
    press('[data-keep]'); await wait(40); await ok('name'); must(app.state.views.some((v) => v.kind === 'template'), 'no template'); await ok('looks');
    must(!app.plan.shapes.some((s) => s.cat === 'door'), 'the door is still there'); must(app.plan.shapes.some((s) => s.cat === 'wall' && s.color), 'no wall is coloured');
    press('[data-act=looks]'); await wait(40); tidy('view rules'); await ok('looks', 'reset'); must(app.plan.shapes.some((s) => s.cat === 'door'), 'the door does not come back');
  },
  'rooms in colours with a legend': async () => {
    tab('room'); press('[data-act=rooms]'); press('[data-act=colours]'); [...document.querySelectorAll('.menu button')].at(2).click(); await wait(40); must(q('#key') && app.plan.tones.size > 0, 'no colours');
    press('[data-act=colours]'); document.querySelector('.menu button').click(); await wait(40); must(!q('#key'), 'the legend stays');
    tab('sheet');
  },
  'a sheet is laid out by hand': async () => {
    press('[data-act=sheet]'); await wait(150); must(q('[data-paper] svg'), q('[data-paper]').textContent);
    press('[data-dialog=sheet] [data-a] [data-plus]'); press('[data-dialog=sheet] [data-b] [data-plus]'); type('[data-dialog=sheet] [data-b] [data-k=text]', '문 위치 변경'); must(q('[data-paper]').textContent.includes('문 위치 변경'), 'the revision is not on the sheet'); tidy('sheet');
    await ok('sheet'); must(app.state.views.some((v) => v.kind === 'sheet' && v.places.length === 2 && v.revisions.length === 1), 'not kept');
  },
  'a whole set of sheets': async () => { press('[data-act=sheetset]'); await wait(200); const l = app.state.views.filter((v) => v.kind === 'sheet'); must(l.length >= app.state.levels.length + 4, `${l.length} sheets`); app.left = 'browser'; app.leftPanel(); },
  'printing hands the pages to their own window': async () => {
    const real = window.open; let to = ''; window.open = (u) => { to = u; return {}; };
    try { key('p', { ctrlKey: true }); await wait(100); } finally { window.open = real; }
    must(to === 'print.html', 'no print window'); const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;border:0'; f.src = 'print.html'; document.body.append(f); await new Promise((r) => { f.onload = r; }); await wait(250);
    const d = f.contentDocument; must(d.querySelectorAll('.page svg').length === 1, 'no page'); must(d.querySelector('[data-act=print]').disabled === false, 'cannot print');
    let called = 0; f.contentWindow.print = () => { called++; }; const s = d.querySelector('[data-k=paper]'); s.value = 'A3'; s.dispatchEvent(new Event('input', { bubbles: true })); must(/size: 420mm 297mm/.test(d.head.lastElementChild.textContent), d.head.lastElementChild.textContent);
    d.querySelector('[data-act=print]').click(); await wait(40); must(called === 1, 'not printed'); window.__frame = f;
  },
  'the print window closes': async () => { window.__frame.remove(); must(!q('iframe'), 'open'); },
};
