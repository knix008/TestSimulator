// Nothing is cut, nothing stands crooked: every tab, menu and window, in both languages.
const windows = ['settings', 'keys', 'commands', 'about', 'drawing', 'drawing-dims', 'page', 'layer_add', 'layer_edit', 'view_add', 'block_new', 'snapset', 'export-picture'];
const inside = (where, r) => must(r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, `${where}: outside`);
const walk = async (word) => {
  for (const b of all('#tabs [data-act^=group-]').map((x) => x.dataset.act)) { press(`[data-act=${b}]`); tidy(`${word} ${b}`); straight(`${word} ${b}`, '#tools .row .btn'); const r = q('#tools .row'); must(r.scrollWidth <= r.clientWidth + 1, `${word} ${b}: tools run out`); }
  for (const w of windows) {
    app.run(w); await wait(60); const d = q('.dialog'); must(d, `${w} does not open`); inside(`${word} ${w}`, d.getBoundingClientRect()); tidy(`${word} ${w}`); straight(`${word} ${w}`, '.dialog > footer .btn'); for (const h of all('.dialog .field > span, .dialog .set > span:nth-child(2)')) if (h.offsetWidth) must(h.scrollWidth <= h.clientWidth + 1, `${word} ${w}: “${h.textContent}” is cut off`);
    if (w !== 'commands') { const b = q('.dialog .body'); must(b.scrollHeight <= b.clientHeight + 1, `${word} ${w} scrolls`); } press('.dialog [data-x]'); await wait(20);
  }
  for (const m of ['file', 'edit', 'view', 'draw', 'help']) { press(`[data-act=menu-${m}]`); inside(`${word} menu ${m}`, q('.menu').getBoundingClientRect()); const l = all('.menu button'); const pic = l.map((b) => b.querySelector('.icon, .flag')?.innerHTML); must(pic.every(Boolean), `${word} menu ${m}: a row has no picture`); const twice = l.filter((b, i) => pic.indexOf(pic[i]) !== i).map((b) => b.textContent); must(!twice.length, `${word} menu ${m}: share a picture: ${twice}`); q('.menu').remove(); }
  for (const t of ['layers', 'blocks', 'library']) { app.run(`tab-${t}`); tidy(`${word} ${t}`); straight(`${word} ${t}`, '#left .panel-bar .btn'); }
};
const checks = {
  'every tab window and menu in Korean': async () => { press('[data-dialog=welcome] [data-b=later]'); await sample('house'); await walk('Korean'); },
  'every tab window and menu in English': async () => { press('[data-act=language]'); await wait(80); await sample('house'); await walk('English'); const t = document.body.cloneNode(true); t.querySelectorAll('#log, [data-act=language], svg').forEach((x) => x.remove()); const w = t.textContent.replace(/한국어/g, ''); must(!/[가-힣]/.test(w), `Korean left: ${w.match(/.{0,20}[가-힣]+.{0,20}/)?.[0]}`); },
  'settings fit without a scroll bar': async () => {
    for (const l of ['en', 'ko']) { app.keep({ language: l }); app.relabel(); for (const t of ['general', 'home', 'look', 'view', 'snap']) { app.run(`settings-${t}`); await wait(30); const b = q('.dialog .body'); must(b.scrollHeight <= b.clientHeight + 1, `${l} ${t} scrolls`); straight(t, '.dialog > footer .btn'); const s = all('.dialog .set').filter((x) => x.offsetWidth); must(s.length >= 4, `${t}: ${s.length}`); for (const x of s) { const w = x.children[1]; must(w.scrollWidth <= w.clientWidth + 1 && w.getBoundingClientRect().height < 26, `${l} ${t}: ${w.textContent}`); } press('.dialog [data-x]'); await wait(20); } }
  },
  'the toolbar stays in one row at every width': async () => {
    await sample('house'); const bar = q('#bar'); for (const l of ['ko', 'en']) { app.keep({ language: l }); app.relabel(); for (const w of [1920, 1440, 1280, 1100, 1000]) { q('#bar').style.width = `${w}px`; app.fitBar(); const b = all('#bar .btn').map((x) => x.getBoundingClientRect()); must(b.every((r) => near(r.top + r.height / 2, b[0].top + b[0].height / 2)), `${l} ${w}: two rows`); must(Math.max(...b.map((r) => r.right)) <= bar.getBoundingClientRect().left + w + 1, `${l} ${w}: cut off`); must(q('#bar').scrollWidth <= q('#bar').clientWidth + 1, `${l} ${w}: scrolls`); } } app.keep({ language: 'ko' }); app.relabel(); q('#bar').style.width = ''; app.fitBar();
  },
  'panels fold and come back': async () => { for (const p of ['left', 'right', 'bottom']) { const wide = view.canvas.clientWidth * view.canvas.clientHeight; press(`[data-act=side-${p}]`); await wait(60); must(view.canvas.clientWidth * view.canvas.clientHeight > wide, `${p} does not fold`); press(`[data-act=side-${p}]`); await wait(60); must(near(view.canvas.clientWidth * view.canvas.clientHeight / wide, 1), `${p} does not come back`); } },
  'every cross that closes turns red under the mouse': async () => { const rule = [...document.styleSheets].flatMap((s) => [...s.cssRules]).find((r) => r.selectorText?.includes('.cross') && r.selectorText.includes(':hover')); must(rule, 'no rule'); for (const w of ['settings', 'keys', 'page']) { app.run(w); await wait(40); must(q('.dialog > header .cross'), `${w}: no cross`); press('.dialog [data-x]'); await wait(20); } },
  'every theme keeps its words readable': async () => {
    const { THEMES } = await import('/src/themes.js'); const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; must(THEMES.length >= 10, `${THEMES.length}`);
    for (const t of THEMES) { app.keep({ theme: t.id }); app.theme(); const s = getComputedStyle(q('#left')); const [a, b] = [lum(s.color), lum(s.backgroundColor)].sort((x, y) => y - x); must((a + 0.05) / (b + 0.05) > 4.5, `${t.id}: ${s.color} on ${s.backgroundColor}`); } app.keep({ theme: 'light' }); app.theme();
  },
};
