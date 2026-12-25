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
      await wait(100); if (!q('.dialog')) continue; for (const t of w === 'settings' ? ['general', 'look', 'drawing', 'space', 'building'] : ['']) { if (t) press(`[data-tab=${t}]`); await wait(20); seen[w + t] = numbers(w + t); } press('.dialog [data-x]'); await wait(20);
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
  'without a model the toolbar leads to the settings': async () => {
    app.keep({ models: [], model: '' }); app.bar(); must(!q('#bar [data-act=models]') && q('#bar [data-act=settings-ai]'), 'something to choose'); press('#bar [data-act=settings-ai]'); await wait(40); must(q('[data-dialog=settings] [data-tab=ai].on'), 'not at the AI page'); press('.dialog [data-x]');
  },
  'unsaved work comes back after a crash': async () => {
    const { last, drop } = await import('/src/keepsake.js'); app.saved = false; await app.keepsake.now(false); const w = await last(); must(w?.text && !w.saved, 'nothing kept'); const n = count('wall'); must(n > 0, 'no walls'); app.do(() => ask0('new', { name: 'x' })); must(count('wall') === 0, 'not empty'); app.recover(w); must(count('wall') === n, 'not the same building'); await drop();
  },
};
