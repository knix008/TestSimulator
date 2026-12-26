// The frame of the program: panels that fold and stretch, one kind of number field everywhere,
// themes, settings, and only the AI models that are set up.
const near = (a, b) => Math.abs(a - b) < 2;
const same = (list, of, text) => { const v = [...list].filter((x) => x.getBoundingClientRect().width).map((x) => Math.round(of(x.getBoundingClientRect()))); if (!v.length && text === 'words') return; must(v.length && Math.max(...v) - Math.min(...v) <= 1, `${text}: ${[...new Set(v)]}`); };
const drag = async (s, by) => { const r = q(s).getBoundingClientRect(); const p = { bubbles: true, pointerId: 1, button: 0, buttons: 1 }; const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]; q(s).setPointerCapture = () => {}; q(s).dispatchEvent(new PointerEvent('pointerdown', { ...p, clientX: x, clientY: y })); for (const t of [document.elementFromPoint(x, y) ?? q(s)]) { q(s).dispatchEvent(new PointerEvent('pointermove', { ...p, clientX: x + by[0], clientY: y + by[1] })); q(s).dispatchEvent(new PointerEvent('pointerup', { ...p, clientX: x + by[0], clientY: y + by[1] })); void t; } await wait(40); };
/** − at the left, the number in the middle, its unit, + at the right. */
const numbers = (where) => {
  const fields = [...document.querySelectorAll('input[type=number]')].filter((i) => i.offsetWidth);
  for (const i of fields) {
    const box = i.parentNode; const name = `${where}: ${i.closest('label')?.textContent.trim() || i.dataset.k || i.dataset.key || i.outerHTML.slice(0, 80)}`;
    must(box.classList.contains('num'), `${name} is a plain field`);
    const [b, v, less, more] = [box, i, box.querySelector('[data-by="-1"]'), box.querySelector('[data-by="1"]')].map((x) => x.getBoundingClientRect()); const unit = box.querySelector('i')?.getBoundingClientRect();
    must(less.left - b.left < 2 && b.right - more.right < 2, `${name}: buttons are not at the ends`); must(less.right <= v.left + 1 && v.right <= more.left + 1, `${name}: the number is not between them`);
    must(getComputedStyle(i).textAlign === 'center', `${name}: not centred`); must(v.width > 20, `${name}: no room for the number (${v.width})`);
    if (unit) must(unit.left >= v.right - 1 && unit.right <= more.left + 1, `${name}: the unit is not left of +`);
  }
  return fields.length;
};
const checks = {
  'panels fold and unfold by their red button': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); app.keep({ left: true, right: true, bottom: true }); app.arrange(); app.lower();
    for (const p of ['left', 'right', 'bottom']) {
      const b = `[data-act=panel-${p}]`; const el = () => q(p === 'bottom' ? '#lower' : `#${p}`); const side = p === 'bottom' ? 'height' : 'width'; const was = el().getBoundingClientRect()[side];
      const [r, g, u] = getComputedStyle(q(`${b} .icon`)).color.match(/\d+/g).map(Number); const tone = getComputedStyle(q(`${b} .icon`)).getPropertyValue('--tone'); must(/d5342a/i.test(tone) || (r > 150 && g < 90 && u < 90), `${p}: the button is not red (${tone})`);
      const t = q(b).getBoundingClientRect(); const top = el().getBoundingClientRect(); must(t.top - top.top < 12, `${p}: not in the title bar`);
      press(b); await wait(60); must(el().getBoundingClientRect()[side] < 50, `${p} does not fold: ${el().getBoundingClientRect()[side]}`); must(q(b), `${p}: no way back`); tidy(`${p} folded`);
      press(b); await wait(60); must(Math.abs(el().getBoundingClientRect()[side] - was) < 2, `${p} comes back at another size`);
    }
  },
  'blue buttons in the title bar fold the panels too': async () => {
    app.keep({ left: true, right: true, bottom: true }); app.arrange(); const all = [...document.querySelectorAll('#title .side-button')]; must(all.map((b) => b.dataset.act).join() === 'side-left,side-bottom,side-right', all.map((b) => b.dataset.act).join());
    same(all, (r) => r.top, 'side buttons'); must(all[0].getBoundingClientRect().left > innerWidth * 0.6, 'not at the right end');
    for (const [p, id] of [['left', '#left'], ['bottom', '#lower'], ['right', '#right']]) {
      const b = `[data-act=side-${p}]`; must(/2f6fed/i.test(getComputedStyle(q(`${b} .icon`)).getPropertyValue('--tone')), `${p} is not blue`);
      press(b); await wait(40); must(q(id).classList.contains('folded') && q(b).ariaPressed === 'false', `${p} does not fold`); tidy(`${p} folded`);
      press(`${id} .fold-button`); await wait(40); must(!q(id).classList.contains('folded') && q(b).classList.contains('on'), `${p}: the red button and the blue one disagree`);
    }
    const v = app.view; app.saved = true; app.home(); await wait(40); must(!q('#sides').offsetWidth, 'nothing to fold on the start page'); app.show(v); await wait(60); must(q('#sides').offsetWidth, 'they do not come back');
  },
  'the tabs stand left of the Plan button and the tools above the panels': async () => {
    await box(); app.keep({ left: true, right: true, bottom: true }); app.arrange(); await wait(30); const r = (s) => q(s).getBoundingClientRect(); const under = r('#tools').bottom; must(near(r('#tools').top, r('#bar').bottom) && near(r('#tools').width, innerWidth), 'the tools do not reach across the window');
    must(near(r('#left').top, under) && near(r('#right').top, under) && near(r('#views').top, under), `${under}: ${r('#left').top} ${r('#right').top} ${r('#views').top}`);
    for (const w of [2400, 1920, 1440, 1280, 1100, 920]) {
      q('#bar').style.width = `${w}px`; app.fitBar(); const plan = r('[data-act=view-plan]'); const l = [...document.querySelectorAll('#tabs button')].map((b) => b.getBoundingClientRect());
      must(l.length === 12 && l.every((x) => x.right <= plan.left && Math.abs(x.top - plan.top) < 4), `${w}: the tabs are not left of Plan`); for (const b of document.querySelectorAll('#bar button')) { const x = b.getBoundingClientRect(); must(x.right <= w + 1, `${w}: ${b.title || b.textContent} runs out`); }
      if (w >= 1920) must([...document.querySelectorAll('#tabs span')].every((x) => x.offsetWidth), `${w}: a tab without its words`);
    } q('#bar').style.width = ''; app.fitBar();
    for (const wide of [250, 420]) { app.keep({ leftWide: wide, rightWide: 270 + wide - 250 }); app.arrange(); await wait(40); for (const t of ['arch', 'struct', 'sheet', 'edit']) { tab(t); await wait(20); tidy(`${wide} ${t}`); for (const s of ['#tools', '#tabs']) for (const c of [r(s)]) for (const b of document.querySelectorAll(`${s} button`)) { const x = b.getBoundingClientRect(); must(x.right <= c.right + 1 && x.bottom <= c.bottom + 1, `${wide} ${t}: ${b.textContent} runs out`); } } }
    app.keep({ leftWide: 300, rightWide: 316 }); app.arrange(); tab('arch');
  },
  'rulers and the 5 by 5 grid are switched in the toolbar': async () => {
    await box(); app.keep({ rulers: true, grid: true }); app.options(); app.bar(); app.show('plan'); await wait(60); const p = app.plan; const d = devicePixelRatio;
    for (const scale of [0.0005, 0.003, 0.02, 0.05, 0.11, 0.6, 2]) { p.scale = scale; const px = p.step() * scale; must(px >= 50 && px < 260, `a square of ${px} pixels at ${scale}`); } p.scale = 0.05; p.draw();
    const red = (x, y, w, h) => { const v = p.canvas.getContext('2d').getImageData(x * d, y * d, w * d, h * d).data; for (let i = 0; i < v.length; i += 4) if (v[i] > 190 && v[i + 1] < 90 && v[i + 2] < 90) return true; return false; };
    const all = () => { const c = p.canvas; return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.reduce((a, b) => a + b, 0); };
    const b = p.canvas.getBoundingClientRect(); send('pointermove', { clientX: b.left + 300, clientY: b.top + 200 }); await wait(60);
    must(red(296, 2, 8, 19) && red(2, 196, 19, 8), 'the mouse is not marked'); must(!red(340, 2, 60, 19) && !red(2, 240, 19, 60), 'red elsewhere');
    p.canvas.dispatchEvent(new PointerEvent('pointerleave')); await wait(60); must(!red(23, 0, 500, 20), 'the mark stays');
    const full = all(); press('[data-act=switch-grid]'); await wait(60); const less = all(); must(!app.s.grid && less !== full && !q('[data-act=switch-grid]').classList.contains('on'), 'the grid stays');
    press('[data-act=switch-rulers]'); await wait(60); must(!app.s.rulers && all() !== less, 'the rulers stay'); press('[data-act=switch-grid]'); press('[data-act=switch-rulers]'); await wait(60); must(app.s.grid && app.s.rulers && all() === full, 'they do not come back');
  },
  'kinds of the library stand in columns': async () => {
    app.keep({ left: true, leftWide: 300 }); app.arrange(); press('[data-act=tab-library]'); await wait(40); if (!q('.kinds button')) { press('[data-shelf]'); await wait(60); }
    const b = [...document.querySelectorAll('.kinds button')].map((x) => x.getBoundingClientRect()); must(b.length > 3, 'no kinds'); must(new Set(b.map((x) => Math.round(x.width))).size === 1 && new Set(b.map((x) => Math.round(x.height))).size === 1, 'different sizes');
    const p = [...document.querySelectorAll('.pieces .piece')].map((x) => Math.round(x.getBoundingClientRect().left)); must([...new Set(b.map((x) => Math.round(x.left)))].join() === [...new Set(p)].join(), 'not in the columns of the pieces'); for (const wide of [250, 300, 430]) {
      app.keep({ leftWide: wide }); app.arrange(); const ids = [...document.querySelectorAll('[data-shelf]')].map((x) => x.dataset.shelf); must(ids.length > 30, `${ids.length} groups`);
      for (const id of ids) {
        const s = `[data-shelf="${id}"]`; if (q(s).getAttribute('aria-expanded') !== 'true') { press(s); await wait(5); }
        const k = q(s).nextElementSibling; const g = k?.matches('.kinds') ? k.nextElementSibling : k; const at = (box, sel) => [...(box?.querySelectorAll(sel) ?? [])].map((x) => x.getBoundingClientRect()); const [bs, ps] = [k?.matches('.kinds') ? at(k, 'button') : [], at(g, '.piece')];
        for (const [name, l] of [['kinds', bs], ['pieces', ps]]) { if (!l.length) continue; const n = new Set(l.map((x) => Math.round(x.left))).size; must(l.every((x, i) => near(x.width, l[0].width) && near(x.height, l[0].height) && near(x.left, l[i % n].left) && near(x.top, l[i - (i % n)].top)), `${wide} ${id}: ${name} out of line`); }
        if (q(s).getAttribute('aria-expanded') === 'true') { press(s); await wait(5); }
      }
    }
    app.keep({ leftWide: 300 }); app.arrange(); press('[data-act=tab-browser]');
  },
  'version and home button stand beside the name': async () => {
    await box(); app.saved = true; const [name, home, menu] = ['.logo', '.home-button', '#menus'].map((s) => q(s).getBoundingClientRect());
    must(/v\d+\.\d+\.\d+$/.test(q('.logo').textContent), q('.logo').textContent); must(name.right <= home.left && home.right <= menu.left, 'not beside the name'); must(!q('.home-button').classList.contains('on'), 'on while drawing');
    const n = count('wall'); press('.home-button'); await wait(40); must(app.view === 'start' && q('#start').offsetHeight && q('.home-button').classList.contains('on'), 'not on the start page'); tidy('home');
    app.show('plan'); await wait(60); must(count('wall') === n, 'the work is gone');
  },
  'the bar between the plan and 3D moves': async () => {
    const w = (s) => q(s).getBoundingClientRect().width; press('[data-act=view-plan]'); await wait(50); const bar = q('[data-split=middle]'); must(bar.hidden && near(w('#plan'), w('#views')), 'a bar without 3D'); press('[data-act=view-split]'); await wait(300);
    must(!bar.hidden && bar.getBoundingClientRect().height > 200 && near(w('#plan'), w('#three')), `${w('#plan')} and ${w('#three')}`); const [p, t] = [w('#plan'), w('#three')];
    await drag('[data-split=middle]', [90, 0]); await wait(100); must(near(w('#plan'), p + 90) && near(w('#three'), t - 90), `plan ${w('#plan')} not ${p + 90}`); must(near(q('#three canvas').getBoundingClientRect().width, w('#three')) && Math.abs(app.v3.camera.aspect - w('#three') / q('#three').clientHeight) < 0.02, '3D is stretched');
    const s = app.s.share; must(s > 50 && JSON.parse(localStorage.getItem('mybuildingsketch.settings')).share === s, 'not remembered'); press('[data-act=view-3d]'); await wait(50); must(bar.hidden && near(w('#three'), w('#views')), '3D does not fill'); press('[data-act=view-split]'); await wait(100); must(near(w('#plan'), p + 90), 'forgotten');
    await drag('[data-split=middle]', [-2000, 0]); must(w('#plan') > 150, `plan ${w('#plan')}`); await drag('[data-split=middle]', [4000, 0]); must(w('#three') > 150, `3D ${w('#three')}`);
    bar.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); must(app.s.share === 50 && near(w('#plan'), w('#three')), 'not halves again'); bar.focus(); bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); must(app.s.share === 48, `${app.s.share} by key`); app.keep({ share: 50 }); app.arrange();
  },
  'panels are stretched by their splitters': async () => {
    const w = (s) => q(s).getBoundingClientRect(); const [l, r, b] = [w('#left').width, w('#right').width, w('#lower').height];
    await drag('[data-split=left]', [40, 0]); must(near(w('#left').width, l + 40), `left ${w('#left').width} not ${l + 40}`);
    await drag('[data-split=right]', [-30, 0]); must(near(w('#right').width, r + 30), `right ${w('#right').width} not ${r + 30}`);
    await drag('[data-split=bottom]', [0, -50]); must(near(w('#lower').height, b + 50), `bottom ${w('#lower').height} not ${b + 50}`);
    await drag('[data-split=left]', [-2000, 0]); must(w('#left').width >= 200, 'the left panel vanishes'); tidy('narrow'); await drag('[data-split=left]', [2000, 0]); must(w('#center').width >= 300, 'no room for the drawing'); tidy('wide');
    app.keep({ leftWide: l, rightWide: r, tall: b }); app.arrange();
  },
  'rows of the side panels stand in line': async () => {
    choose(first('wall').id); await wait(60);
    const at = (s) => [...document.querySelectorAll(s)]; must(at('#right .field').every((f) => f.querySelector('.icon') || f.textContent), 'no rows');
    for (const f of at('#right .field, #right .check')) must(f.querySelector(':scope > .icon'), `no picture: ${f.textContent.trim()}`);
    same(at('#right .field > .icon, #right .check > .icon'), (r) => r.left, 'pictures of the properties'); same(at('#right .field > .icon + span'), (r) => r.left, 'words of the properties'); same(at('#right .field > :last-child:not(b)'), (r) => r.left, 'values start'); same(at('#right .field > :last-child'), (r) => r.right, 'values end');
    must(numbers('properties') > 2, 'no numbers'); app.selected.clear(); app.rightPanel();
    press('#left [data-act=tab-browser]'); await wait(30); for (const i of at('#left .item')) must(i.querySelector('.icon'), `no picture: ${i.textContent}`); same(at('#left .item .icon:first-child'), (r) => r.left, 'pictures of the browser'); same(at('#left .item > button:first-child span'), (r) => r.left, 'words of the browser'); same(at('#left .check .icon'), (r) => r.left, 'pictures of the categories'); must(numbers('browser') > 0, 'no heights');
  },
  'every number is typed in the same kind of field': async () => {
    const seen = {};
    for (const w of ['types', 'component', 'sheet', 'materials', 'globals', 'keynotes', 'combos', 'tablespec', 'scan', 'search', 'units', 'cutheight', 'splitplan', 'letters', 'array', 'settings']) {
      if (w === 'array') choose(first('wall').id); if (w === 'letters') { tab('site'); press('[data-act=tool-letters]'); click([2000, 2000]); } else app.run(w);
      await wait(100); if (!q('.dialog')) continue; for (const t of w === 'settings' ? ['general', 'home', 'look', 'drawing', 'space', 'building'] : ['']) { if (t) press(`[data-tab=${t}]`); await wait(20); seen[w + t] = numbers(w + t); } press('.dialog [data-x]'); await wait(20);
    }
    key('Escape'); key('Escape'); must(Object.values(seen).filter(Boolean).length > 9, JSON.stringify(seen));
    app.run('energy'); await wait(200); must(numbers('energy') > 6, 'no fields of energy'); app.run('analysis'); await wait(100); numbers('analysis'); tab('note'); press('[data-act=tool-dim]'); await wait(20); must(numbers('options') > 0, 'no distance of the dimension'); key('Escape');
  },
  'less and more change a number': async () => {
    choose(first('wall').id); await wait(20); const f = () => q('#right [data-key=height]'); const was = Number(f().value); f().parentNode.querySelector('[data-by="1"]').click(); await wait(40); const more = Number(f().value); must(more > was && first('wall').p.height === more, `${was} → ${more}`);
    f().parentNode.querySelector('[data-by="-1"]').click(); await wait(40); must(Number(f().value) === was, `back to ${f().value}`); app.selected.clear(); app.rightPanel();
  },
  'the lower panel stands in columns': async () => {
    app.run('check'); await until(() => !app.review.busy && app.review.groups?.length, 'no problems'); await wait(60);
    const at = (s) => [...document.querySelectorAll(`#lower ${s}`)]; for (const [s, w] of [['.fold > .icon', 'pictures'], ['.fold > b', 'names'], ['.fold > .pill', 'counts'], ['.fold > span', 'words'], ['.fold > small', 'kinds']]) same(at(s), (r) => (s.includes('pill') ? r.right : r.left), w);
    at('[data-group]')[0].click(); await wait(40); same(at('.issue.item span'), (r) => r.left, 'elements'); same(at('.issue.item small:last-child'), (r) => r.right, 'amounts');
    for (const t of ['schedule', 'spaces', 'ratios', 'energy', 'analysis', 'issues', 'versions']) { app.run(t); await wait(60); tidy(`lower ${t}`); const s = at('.study > .btn'); if (s.length) same(s, (r) => r.height, `buttons of ${t}`); must(q('#lower .scroll').scrollWidth <= q('#lower .scroll').clientWidth + 1, `${t} is wider than the panel`); }
    app.keep({ bottom: false }); app.lower(); app.arrange();
  },
  'the palette button takes the next theme': async () => {
    const word = () => q('#bar [data-act=themes], #bar [data-act=theme]')?.textContent.trim(); const back = () => getComputedStyle(document.body).backgroundColor; const [t, w, c] = [app.s.theme, word(), back()]; must(w, 'no theme in the toolbar');
    press('#bar [data-act=nexttheme]'); await wait(40); must(app.s.theme !== t && word() !== w, `still ${word()}`); const b = q('#bar [data-act=nexttheme]').getBoundingClientRect(); must(b.width, 'no palette button'); press('#bar [data-act=nexttheme]'); await wait(30); must(back() !== c || app.s.theme !== t, 'nothing changes');
    press('#bar [data-act=themes], #bar [data-act=theme]'); await wait(30); must(document.querySelectorAll('.menu button').length >= 4, 'no list of themes'); q('.menu')?.remove(); app.keep({ theme: t }); app.theme(); app.bar();
  },
  'settings take effect and come back': async () => {
    press('[data-act=settings]'); await wait(40); press('[data-tab=look]'); type('[data-set=fontSize]', 15); press('[data-tab=drawing]'); type('[data-set=snapStep]', 250); await ok('settings');
    must(getComputedStyle(document.body).fontSize === '15px', getComputedStyle(document.body).fontSize); must(app.plan.o.step === 250, 'the grid step'); tidy('larger letters');
    press('[data-act=settings]'); await wait(40); for (const t of ['look', 'drawing']) { press(`[data-tab=${t}]`); press('[data-dialog=settings] [data-b=reset]'); await wait(30); } await ok('settings'); must(app.plan.o.step === 100 && getComputedStyle(document.body).fontSize === '13px', 'defaults do not come back');
  },
  'without a model the toolbar says so': async () => {
    app.keep({ models: [], model: '' }); app.bar(); must(!q('#bar [data-act=settings-ai]') && /설정 없음|None set up/.test(q('#bar [data-act=models]').textContent), 'something to choose'); press('#bar [data-act=models]'); await wait(20); must(document.querySelectorAll('.menu button').length === 1 && q('.menu button').disabled, 'an empty list'); key('Escape'); document.querySelector('.menu')?.remove();
  },
  'unsaved work comes back after a crash': async () => {
    const { last, drop } = await import('/src/keepsake.js'); app.saved = false; await app.keepsake.now(false); const w = await last(); must(w?.text && !w.saved, 'nothing kept'); const n = count('wall'); must(n > 0, 'no walls'); app.do(() => ask0('new', { name: 'x' })); must(count('wall') === 0, 'not empty'); app.recover(w); must(count('wall') === n, 'not the same building'); await drop();
  },
};
