// The start page: the building site goes up behind it, every example has its pictures.
const near = (a, b) => Math.abs(a - b) < 2;
const checks = {
  'a building goes up behind the start page': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(100); const s = app.site; must(s && q('#site canvas'), 'no building site'); const shown = () => { const m = s.columns.instanceMatrix.array; let n = 0; for (let i = 0; i < m.length; i += 16) if (m[i] || m[i + 5]) n++; return n; };
    s.on = false; await wait(60); s.time = 5; s.draw(); const low = shown(); s.time = 40; s.draw(); must(shown() > low * 2, `${low} → ${shown()} columns`); must(s.renderer.info.render.triangles > 5000, 'nothing drawn');
  },
  'it rests while there is work': async () => { app.home(); must(app.site.on, 'does not run'); await blank(); must(!app.site.on && q('#site').hidden, 'runs behind the work'); app.saved = true; app.home(); must(app.site.on && !q('#site').hidden, 'does not come back'); await wait(150); const [h, c] = [q('#site').getBoundingClientRect(), q('#site canvas').getBoundingClientRect()]; must(h.width > 1000 && near(h.width, c.width) && near(h.height, c.height), `${c.width} × ${c.height} in ${h.width} × ${h.height}`); },
  'every example has its pictures': async () => {
    const l = [...document.querySelectorAll('.sample')]; must(l.length === 65, `${l.length}`); const bad = (await Promise.all(l.flatMap((c) => [...c.querySelectorAll('img')]).map((i) => { i.loading = 'eager'; return i.decode().then(() => '', () => i.src); }))).filter(Boolean); must(!bad.length, bad.join(' ')); tidy('start');
  },
  'examples are all of one size and no row has a gap': async () => {
    const full = (what) => { const l = [...document.querySelectorAll('.sample')].filter((b) => b.offsetWidth).map((b) => b.getBoundingClientRect()); must(l.length && l.length % 5 === 0, `${what}: ${l.length}`); for (const r of l) must(near(r.width, l[0].width) && near(r.height, l[0].height), `${what}: ${r.width}×${r.height}, not ${l[0].width}×${l[0].height}`); const rows = {}; for (const r of l) rows[Math.round(r.top)] = (rows[Math.round(r.top)] ?? 0) + 1; must(Object.values(rows).every((n) => n === 5), `${what}: ${Object.values(rows)}`); };
    full('all'); for (const c of [...document.querySelectorAll('[data-home-kind]')].slice(1)) { c.click(); full(c.textContent); } press('[data-home-kind=""]'); full('all again');
  },
  'names of examples and tiles are whole in English': async () => {
    app.run('language'); await wait(150); must(document.documentElement.lang === 'en', 'not English'); for (const b of document.querySelectorAll('.sample b, .tile b, .row1 > span:not(.seg):not(.num), .hero .btn')) must(b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 2, `${b.textContent} is cut off`); const h = new Set([...document.querySelectorAll('.sample')].map((x) => Math.round(x.offsetHeight))); must(h.size === 1, 'sizes differ'); app.run('language'); await wait(150);
  },
  'an example is found by its name': async () => {
    const f = q('[data-home-find]'); f.value = 'hotel'; f.dispatchEvent(new Event('input', { bubbles: true })); const shown = () => [...document.querySelectorAll('.sample')].filter((b) => b.offsetWidth); must(shown().length >= 2 && shown().length < 8, `${shown().length} hotels`);
    f.value = 'zzz'; f.dispatchEvent(new Event('input', { bubbles: true })); must(!shown().length && !q('#start .none').hidden, 'no word about it'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); must(shown().length === 65 && q('#start .none').hidden, 'not all again');
  },
  'tiles stand in line and their words fit': async () => {
    for (const c of ['quick', 'make']) { const l = [...document.querySelectorAll(`[data-card=${c}] .tile`)]; must(l.length === 12, `${c}: ${l.length}`); const r = l.map((t) => t.getBoundingClientRect()); must(r.every((x) => near(x.width, r[0].width) && near(x.height, r[0].height)), `${c}: sizes differ`); must(new Set(r.map((x) => Math.round(x.left))).size === 4, `${c}: not four columns`); for (const t of l) must(t.querySelector('b').scrollWidth <= t.querySelector('b').clientWidth + 1, `${t.textContent} is cut off`); must(new Set(l.map((t) => t.querySelector('path').getAttribute('d'))).size === 12, `${c}: icons repeat`); }
    for (const b of document.querySelectorAll('#start .btn')) must(b.scrollWidth <= b.clientWidth + 1, `${b.textContent} is cut off`);
  },
  'cards that stand side by side end on one line': async () => {
    const r = (c) => q(`[data-card=${c}]`).getBoundingClientRect(); must(near(r('quick').bottom, r('recent').bottom), `${r('quick').bottom} ${r('recent').bottom}`); must(near(r('make').bottom, r('ai').bottom), 'new building and AI');
    const l = [...document.querySelectorAll('.cards > .card')].map((c) => c.getBoundingClientRect()); for (const a of l) for (const b of l) must(a === b || a.right <= b.left || b.right <= a.left || a.bottom <= b.top + 1 || b.bottom <= a.top + 1, 'cards overlap');
  },
  'a card is moved, resized and put back': async () => {
    const box = (c) => q(`[data-card=${c}]`).getBoundingClientRect(); const pull = (el, dx, dy) => { const r = el.getBoundingClientRect(); const at = (x, y) => ({ clientX: r.left + 5 + x, clientY: r.top + 5 + y, bubbles: true, button: 0 }); el.dispatchEvent(new PointerEvent('pointerdown', at(0, 0))); dispatchEvent(new PointerEvent('pointermove', at(dx, dy))); dispatchEvent(new PointerEvent('pointerup', at(dx, dy))); };
    const [a, w] = [box('quick').left, box('quick').width]; const third = box('recent').width + 14; pull(q('[data-card=quick] [data-move]'), third, 0); must(near(box('quick').left, a + third), `at ${box('quick').left}`); must(app.s.homeBoard.cards.quick.col === 1, 'not kept'); app.home(); must(near(box('quick').left, a + third), 'forgotten');
    pull(q('[data-card=quick] [data-size]'), -third, 60); must(near(box('quick').width, w - third), `${box('quick').width} wide`); q('[data-card=quick] [data-size]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); must(app.s.homeBoard.cards.quick.fit, 'does not fit again');
    press('[data-act=tidy]'); must(near(box('quick').left, a) && near(box('quick').width, w) && app.s.homeBoard === null, 'not put back');
  },
  'cards can be left out': async () => { app.keep({ homeRecent: false, homeAi: false }); app.home(); must(!q('[data-card=recent]') && !q('[data-card=ai]') && q('[data-card=make]'), 'still there'); app.keep({ homeRecent: true, homeAi: true }); app.home(); must(q('[data-card=recent]') && q('[data-card=ai]'), 'gone'); },
  'a browser remembers the latest buildings': async () => {
    const k = await import('/src/keepsake.js'); await k.remember('시험 건물', app.textOf()); app.home(); await until(() => q('#recent b'), 'none listed', 5000); must(q('#recent b').textContent === '시험 건물', q('#recent b').textContent); press('[data-act=recent-0]'); await until(() => app.view !== 'start', 'does not open', 5000); app.saved = true; app.home(); await until(() => q('[data-act=unrecent-0]'), 'gone', 5000); press('[data-act=unrecent-0]'); await until(() => !q('#recent b'), 'still listed', 5000);
  },
  'every ready-made building stands without a problem': async () => {
    const ids = [...document.querySelectorAll('[data-act^=template-]')].map((b) => b.dataset.act); must(ids.length === 11, `${ids.length}`); app.keep({ sizing: false });
    for (const id of ids) { app.saved = true; app.home(); press(`#start [data-act=${id}]`); await until(() => app.view !== 'start', id); const bad = ask0('check').filter((i) => i.level !== 'hint'); must(count('wall') > 3 && count('room') > 0 && count('asset') > 20, `${id}: too little`); must(!bad.length, `${id}: ${bad.length} ${bad[0]?.rule}`); } app.keep({ sizing: true }); app.saved = true; app.home();
  },
  'a wish typed here becomes a building': async () => { q('[data-home-say]').click(); must(q('[data-home-wish]').value.length > 8, 'nothing typed'); q('[data-home-wish]').value = '벽돌로 된 2층 주택'; app.keep({ sizing: false }); press('[data-act=wish]'); await until(() => app.view !== 'start' && count('wall') > 5, 'no building'); await wait(50); must(!q('[data-dialog=design]'), 'the dialog stays'); app.keep({ sizing: true }); app.saved = true; app.home(); },
  'the offer of the tutorial shows its steps and begins with any of them': async () => {
    app.welcome(); await wait(60); const l = [...document.querySelectorAll('[data-dialog=welcome] [data-step]')]; must(l.length === 10, `${l.length} steps`); for (const b of l) { const t = b.querySelector('span'); must(t.scrollWidth <= t.clientWidth + 1, `${t.textContent} is cut off`); } const src = q('.offer-look img').src; l[4].click(); await wait(20); must(q('.offer-look img').src !== src && l[4].classList.contains('on'), 'no other picture'); 
    for (const b of l) { b.click(); const i = q('.offer-look img'); await i.decode(); const r = i.getBoundingClientRect(); const f = q('.offer-look').getBoundingClientRect(); must(Math.abs(i.naturalWidth / i.naturalHeight - r.width / r.height) < 0.01, `${b.textContent}: ${i.naturalWidth} × ${i.naturalHeight} in ${r.width} × ${r.height}`); must(i.naturalWidth >= r.width && near(r.left - f.left, f.right - r.right), `${b.textContent}: does not fill its frame`); } l[4].click();
    const box = q('[data-dialog=welcome] .body'); must(box.scrollHeight <= box.clientHeight + 1, 'the window scrolls'); press('[data-dialog=welcome] [data-b=go]'); await until(() => app.tutorial.running, 'does not start');
    must(app.tutorial.at === 4 && count('wall') === 5 && count('door') === 2 && count('window') >= 3 && !count('floor'), `${app.tutorial.at} ${count('wall')} ${count('door')}`); app.tutorial.make(); app.tutorial.next(); must(app.s.lessons.includes(4), 'not marked');
    press('#tutorial [data-step="7"]'); must(app.tutorial.at === 7 && count('room') >= 2 && count('asset') >= 3 && !count('roof'), 'the step chosen in the tutorial'); must(q('#tutorial [data-step="4"]').classList.contains('done'), 'no mark'); app.tutorial.stop(); app.saved = true; app.home(); must(!q('[data-card=learn]'), 'the card is still there');
  },
  'the offer can be put away for good and leads to the examples': async () => { app.welcome(); await wait(40); q('[data-again]').click(); press('[data-dialog=welcome] [data-b=look]'); await wait(60); must(app.s.tutorial === false, 'asks again'); await until(() => q('[data-card=examples]').getBoundingClientRect().top < innerHeight, 'examples not in sight', 4000); app.keep({ tutorial: true }); q('#start').scrollTop = 0; },
  'the program has a whole row to itself': async () => { const [a, b] = [q('[data-card=hero]'), q('.cards')].map((e) => e.getBoundingClientRect()); must(near(a.width, b.width) && a.width > 900, `${a.width} of ${b.width}`); const r = [...document.querySelectorAll('.hero .btn')].map((x) => x.getBoundingClientRect()); must(r.every((x) => near(x.top, r[0].top) && near(x.width, r[0].width)) && r.at(-1).right <= a.right, 'buttons'); },
  'every card is moved by four level lines': async () => { const l = [...document.querySelectorAll('.cards > .card')]; must(l.length >= 6, `${l.length} cards`); for (const c of l) { const d = c.querySelector('[data-move] path').getAttribute('d'); must((d.match(/M4 [\d.]+h16/g) ?? []).length === 4 && !/v|l/.test(d), `${c.dataset.card}: ${d}`); } },
  'there are twenty moving backgrounds': async () => {
    const s = app.site; const b = [...document.querySelectorAll('[data-home-set=siteKind]')]; must(b.length === 20 && new Set(b.map((x) => x.dataset.to)).size === 20 && new Set(b.map((x) => x.textContent)).size === 20, `${b.length} kinds`);
    for (const x of b) { const i = x.querySelector('img'); i.loading = 'eager'; await i.decode(); must(i.naturalWidth === 240, `${x.dataset.to}: no picture`); const n = x.querySelector('span'); must(n.scrollWidth <= n.clientWidth, `${x.dataset.to}: name cut`); }
    const r = b.map((x) => x.getBoundingClientRect()); const per = r.filter((x) => near(x.top, r[0].top)).length; must(20 % per === 0 && r.every((x) => near(x.width, r[0].width) && near(x.height, r[0].height)), `${per} in a row, or not of one size`);
    must(s.kind === 'tower' && s.worlds.tower.group.visible, 'not the tower'); b[1].click(); await until(() => s.kind === 'village', 'no village', 4000); must(!s.worlds.tower.group.visible && s.worlds.village.group.visible && app.s.siteKind === 'village', 'both at once');
    app.keep({ siteKind: 'tower' }); app.applied(false); await until(() => s.kind === 'tower', 'no tower', 4000); must(q('[data-home-set=siteKind][data-to=tower]').classList.contains('on'), 'the button does not tell');
  },
  'something is built in every background': async () => {
    const s = app.site; const { SITES } = await import('/src/home.js'); const on = s.on; s.run(false); const seen = new Set(); const at = (t) => { s.time = t; s.draw(); };
    const houses = () => s.worlds.village.houses.reduce((n, h) => { const m = h.studs.instanceMatrix.array; for (let i = 0; i < m.length; i += 16) if (m[i] || m[i + 5] || m[i + 1]) n++; return n; }, 0);
    try {
      for (const [id] of SITES) {
        s.change(id); must(s.kind === id && Object.values(s.worlds).filter((w) => w.group.visible).length === 1, `${id}: not alone`); const w = s.worlds[id];
        if (id === 'village') { const l = [0, 9, 18, 27, 36, 45].map((t) => { at(t); return houses(); }); must(Math.max(...l) > Math.min(...l), `nothing is built: ${l}`); }
        else if (id === 'tower') { at(1); const low = s.core.scale.y; at(40); must(s.core.scale.y > low * 5, 'the tower does not rise'); }
        else { const l = [0, 0.3, 0.6, 0.88].map((f) => { at(w.round * f); return w.pieces().filter((p) => p.g > 0).length; }); must(l[0] < l[1] && l[1] < l[2] && l[2] <= l[3] && l[3] === w.pieces().length && l[3] >= 40, `${id}: ${l} of ${w.pieces().length}`); must(w.pieces().every((p) => p.g === 1), `${id}: not finished`); at(w.round * 1.9999); must(w.pieces().every((p) => p.g < 0.01), `${id}: does not begin again`); at(w.round * 0.88); }
        const n = s.renderer.info.render.triangles; must(n > 5000 && !seen.has(n), `${id}: ${n} triangles`); seen.add(n);
        for (const light of ['day', 'dusk', 'night']) for (const view of ['far', 'near', 'above', 'street']) { s.set({ view, light }); s.draw(); must(s.camera.position.y > 1 && s.camera.position.length() > 40, `${id} ${view}`); }
      }
      // Only the first two are kept: going through all of them again takes no more memory.
      s.change('tower'); s.draw(); const g = s.renderer.info.memory.geometries; for (const id of ['castle', 'moon', 'lighthouse', 'tower']) { s.change(id); s.draw(); } must(s.renderer.info.memory.geometries === g && Object.keys(s.worlds).length === 2, `${g} → ${s.renderer.info.memory.geometries}`);
    } finally { s.change('tower'); app.applied(false); s.run(on); }
  },
  'the start page settings hold everything about the background': async () => {
    app.run('settings-home'); await wait(50); must(!q('[data-dialog=settings] [data-tab=backdrop]') && q('[data-dialog=settings] [data-tab=home]').classList.contains('on'), 'not on the page of the start screen');
    for (const k of ['moving', 'siteKind', 'siteRate', 'siteClear', 'cardClear', 'siteRandom', 'siteAuto', 'siteEvery', 'siteLight', 'siteView', 'start', 'homeSite', 'recents']) must(q(`[data-dialog=settings] [data-set=${k}]`), `no ${k}`);
    must(q('[data-set=siteKind]').options.length === 20, `${q('[data-set=siteKind]').options.length} to choose from`); for (const e of document.querySelectorAll('.halves .set > span:nth-child(2)')) must(e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().height < 24, `cut or in two lines: ${e.textContent}`);
    type('[data-set=siteKind]', 'dam'); type('[data-set=siteRate]', 80); type('[data-set=siteView]', 'near'); await ok('settings', 'ok'); await until(() => app.site.kind === 'dam', 'no dam', 4000); must(app.s.siteRate === 80 && app.site.speed === 1.6 && app.site.view === 'near' && q('[data-home-set=siteKind][data-to=dam]').classList.contains('on'), 'not taken over');
    app.run('settings-home'); await wait(50); await ok('settings', 'reset'); must(q('[data-set=siteKind]').value === 'tower' && q('[data-set=siteRate]').value === '50', 'no defaults'); await ok('settings', 'ok'); await until(() => app.site.kind === 'tower', 'no tower', 4000);
  },
  'speed and transparency go from 0 to 100': async () => {
    const s = app.site; const look = () => Number(s.renderer.domElement.style.opacity); await wait(30);
    for (const k of ['siteRate', 'siteClear', 'cardClear']) { const e = q(`[data-home-number=${k}]`); must(e.min === '0' && e.max === '100', `${k}: ${e.min} to ${e.max}`); type(e, 150); must(app.s[k] === 100, `${k} ${app.s[k]}`); type(e, 0); must(app.s[k] === 0, `${k} ${app.s[k]}`); }
    must(s.speed === 0 && look() === 1, `${s.speed} ${look()}`); await wait(120); const t = s.time; await wait(200); must(s.time === t, 'moves at speed 0'); type('[data-home-number=siteRate]', 100); await wait(300); must(s.time > t, 'does not start again'); type('[data-home-number=siteClear]', 40); must(near(look() * 100, 60), `${look()}`);
    app.keep({ siteRate: 50, siteClear: 0, cardClear: 12 }); app.applied(false); must(s.speed === 1 && look() === 1, 'not as before');
  },
  'the background changes by itself and may begin with any': async () => {
    const s = app.site; const from = s.kind; app.keep({ siteAuto: true, siteEvery: 1 }); app.applied(false); await until(() => s.kind !== from, 'does not change', 6000); const next = s.kind; await until(() => s.kind !== next, 'does not change again', 6000); app.keep({ siteAuto: false, siteEvery: 30 }); app.applied(false); await wait(700); const k = app.siteNow; await wait(1300); must(app.siteNow === k, 'goes on changing');
    const h = await import('/src/home.js'); const was = Math.random; const got = []; try { app.keep({ siteRandom: true }); for (let i = 0; i < 20; i++) { Math.random = () => (i + 0.5) / 20; app.siteAsked = undefined; h.dressSite(app); got.push(app.siteNow); } } finally { Math.random = was; } must(new Set(got).size === 20 && app.s.siteKind === 'tower', got.join()); app.keep({ siteRandom: false }); app.siteAsked = undefined; h.dressSite(app); await until(() => s.kind === 'tower', 'not the chosen one', 4000);
  },
  'the site has a light and a place': async () => {
    const s = app.site; const eye = () => s.camera.position.length(); s.draw(); const far = eye(); press('[data-home-set=siteView][data-to=near]'); s.draw(); must(eye() < far * 0.8, `${far} → ${eye()}`); press('[data-home-set=siteLight][data-to=night]'); must(s.dark && s.mats.glass.emissiveIntensity > 0.5, 'no night'); must(q('[data-home-set=siteLight][data-to=night]').classList.contains('on'), 'not shown');
    app.keep({ siteView: 'far', siteLight: 'theme' }); app.applied(false); must(!app.site.dark, 'stays night');
  },
  'leaving unsaved work asks whether to save it': async () => {
    await box(); must(!app.saved, 'not seen as changed'); const open = () => q('[data-dialog=unsaved]'); const kept = []; const real = app.save; app.save = (n) => { kept.push(n); }; app.do(() => ask0('info', { name: '물어볼 집' }));
    try {
      for (const [way, left, saves] of [['x', false, 0], ['', false, 0], ['drop', true, 0], ['save', true, 1]]) { app.saved = false; const r = app.leave(); await wait(30); must(open() && /물어볼 집/.test(open().textContent) && open().querySelectorAll('footer .btn').length === 3, 'does not ask'); (way === 'x' ? open().querySelector('[data-x]') : open().querySelector(`[data-b="${way}"]`)).click(); must((await r) === left, `${way}: ${!left}`); must(kept.length === saves, `${way}: ${kept.length} saved`); }
      must(app.saved, 'still unsaved'); must(await app.leave(), 'asks without a change');
    } finally { app.save = real; } app.saved = true; app.home();
  },
  'closing a window with changes asks whether to save them': async () => {
    const start = async () => { press('[data-act=settings]'); await wait(40); }; const box1 = () => q('[data-dialog=settings]'); await start(); press('.dialog [data-x]'); await wait(20); must(!box1() && !q('.dialog'), 'asks without a change');
    await start(); press('[data-tab=look]'); await wait(30); type('[data-set=fontSize]', 15); press('[data-dialog=settings] [data-x]'); await wait(30); must(q('[data-dialog=unsaved]'), 'does not ask'); press('[data-dialog=unsaved] [data-b=""]'); await wait(30); must(box1(), 'closed all the same'); press('[data-dialog=settings] [data-x]'); await wait(30); press('[data-dialog=unsaved] [data-b=drop]'); await wait(30); must(!box1() && app.s.fontSize === 13, 'not dropped');
    await start(); press('[data-tab=look]'); await wait(30); type('[data-set=fontSize]', 15); press('[data-dialog=settings] [data-x]'); await wait(30); press('[data-dialog=unsaved] [data-b=save]'); await wait(60); must(!box1() && app.s.fontSize === 15, 'not saved'); app.keep({ fontSize: 13 }); app.applied(false);
  },
  'the site follows the theme': async () => { app.keep({ theme: 'dark' }); app.theme(); must(app.site.dark, 'still day'); app.keep({ theme: 'light' }); app.theme(); must(!app.site.dark, 'still night'); },
};
