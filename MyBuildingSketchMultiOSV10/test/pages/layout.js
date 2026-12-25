// Nothing is cut, nothing stands crooked: every tab, menu and window, in both languages.
const near = (a, b) => Math.abs(a - b) < 1.01;
/** Buttons of a row share their height and top; stacked buttons their edges. */
const straight = (where, row) => { const b = [...document.querySelectorAll(row)].filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect()); for (const r of b) must(b.every((o) => Math.abs(o.top - r.top) > r.height / 2 || (near(o.top, r.top) && near(o.height, r.height))), `${where}: a button stands out of its row`); };
const column = (where, col) => { const b = [...document.querySelectorAll(col)].filter((x) => x.offsetWidth).map((x) => x.getBoundingClientRect()); must(b.every((r) => near(r.left, b[0].left) && near(r.width, b[0].width)), `${where}: buttons of a column differ`); };
const windows = ['types', 'component', 'looks', 'sheet', 'phases', 'options', 'worksets', 'links', 'merge', 'script', 'materials', 'globals', 'params', 'keynotes', 'combos', 'tablespec', 'monitor', 'scan', 'live', 'search'];
const walk = async (word) => {
  for (const t of ['arch', 'struct', 'mep', 'room', 'site', 'edit', 'note', 'detail', 'sheet', 'study', 'work', 'manage']) { tab(t); await wait(20); tidy(`${word} ${t}`); straight(`${word} ${t}`, '#tools .row .btn'); const r = q('#tools .row'); must(r.scrollWidth <= r.clientWidth + 1, `${word} ${t}: tools run out`); }
  for (const w of windows) {
    app.run(w); await wait(120); const d = q('.dialog'); must(d, `${w} does not open`); const r = d.getBoundingClientRect(); must(r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, `${word} ${w}: window outside`);
    tidy(`${word} ${w}`); straight(`${word} ${w}`, '.dialog > footer .btn'); for (const h of d.querySelectorAll('.field > span, th')) must(h.scrollWidth <= h.clientWidth + 1, `${word} ${w}: “${h.textContent}” is cut off`);
    press('.dialog [data-x]'); await wait(30);
  }
  for (const m of ['file', 'edit', 'view', 'help']) { press(`[data-act=menu-${m}]`); const l = [...document.querySelectorAll('.menu button')]; const box = q('.menu').getBoundingClientRect(); must(box.bottom <= innerHeight, `${word} menu ${m} runs out below`); must(l.every((b) => b.querySelector('.icon, .flag')), `${word} menu ${m}: a row has no picture`); const pic = l.map((b) => b.querySelector('.icon, .flag').innerHTML); must(new Set(pic).size === pic.length, `${word} menu ${m}: two rows share a picture: ${l.filter((b, i) => pic.indexOf(pic[i]) !== i).map((b) => b.textContent).join(', ')}`); document.querySelector('.menu')?.remove(); }
  choose(first('wall').id); column(`${word} properties`, '#right .acts .btn'); app.selected.clear(); app.rightPanel();
};
const checks = {
  'every tab window and menu in Korean': async () => { press('[data-dialog=welcome] [data-b=later]'); await wait(40); await box(); await walk('Korean'); },
  'every tab window and menu in English': async () => { app.keep({ language: 'ko' }); press('[data-act=language]'); await wait(200); await walk('English'); must(!/[가-힣]/.test(document.body.textContent.replace(/새 건물|한국어/g, '')), `Korean left: ${document.body.textContent.replace(/새 건물|한국어/g, '').match(/.{0,20}[가-힣]+.{0,20}/)?.[0]}`); },
  'settings fit without a scroll bar': async () => {
    for (const t of ['general', 'home', 'backdrop', 'look', 'drawing', 'space', 'building', 'checks', 'keys', 'ai']) { press('[data-act=settings]'); await wait(40); press(`[data-dialog=settings] [data-tab=${t}]`); const b = q('.dialog .body'); must(b.scrollHeight <= b.clientHeight + 1, `${t} scrolls`); straight(t, '.dialog > footer .btn'); press('.dialog [data-x]'); await wait(20); }
    press('[data-act=settings]'); await wait(40); press('[data-dialog=settings] [data-tab=space]'); type('[data-set=style]', 'xray'); await ok('settings', 'reset'); must(q('[data-set=style]').value !== 'xray', 'defaults do not come back'); await ok('settings', 'cancel');
  },
  '3D stays when the language changes': async () => { press('[data-act=view-split]'); await wait(200); must(app.v3.pick(middle('#three')) > 0, 'nothing before'); press('[data-act=language]'); await wait(200); must(q('#three canvas') && app.v3.pick(middle('#three')) > 0, 'nothing after'); },
};
