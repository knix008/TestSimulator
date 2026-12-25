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
    app.run('language'); await wait(150); must(document.documentElement.lang === 'en', 'not English'); for (const b of document.querySelectorAll('.sample b, .tile b, .lesson b span')) must(b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 2, `${b.textContent} is cut off`); const h = new Set([...document.querySelectorAll('.sample')].map((x) => Math.round(x.offsetHeight))); must(h.size === 1, 'sizes differ'); app.run('language'); await wait(150);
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
  'cards can be left out': async () => { app.keep({ homeLearn: false, homeAi: false }); app.home(); must(!q('[data-card=learn]') && !q('[data-card=ai]') && q('[data-card=make]'), 'still there'); app.keep({ homeLearn: true, homeAi: true }); app.home(); must(q('[data-card=learn]') && q('[data-card=ai]'), 'gone'); },
  'a browser remembers the latest buildings': async () => {
    const k = await import('/src/keepsake.js'); await k.remember('시험 건물', app.textOf()); app.home(); await until(() => q('#recent b'), 'none listed', 5000); must(q('#recent b').textContent === '시험 건물', q('#recent b').textContent); press('[data-act=recent-0]'); await until(() => app.view !== 'start', 'does not open', 5000); app.saved = true; app.home(); await until(() => q('[data-act=unrecent-0]'), 'gone', 5000); press('[data-act=unrecent-0]'); await until(() => !q('#recent b'), 'still listed', 5000);
  },
  'every ready-made building stands without a problem': async () => {
    const ids = [...document.querySelectorAll('[data-act^=template-]')].map((b) => b.dataset.act); must(ids.length === 11, `${ids.length}`); app.keep({ sizing: false });
    for (const id of ids) { app.saved = true; app.home(); press(`#start [data-act=${id}]`); await until(() => app.view !== 'start', id); const bad = ask0('check').filter((i) => i.level !== 'hint'); must(count('wall') > 3 && count('room') > 0 && count('asset') > 20, `${id}: too little`); must(!bad.length, `${id}: ${bad.length} ${bad[0]?.rule}`); } app.keep({ sizing: true }); app.saved = true; app.home();
  },
  'a wish typed here becomes a building': async () => { q('[data-home-say]').click(); must(q('[data-home-wish]').value.length > 8, 'nothing typed'); q('[data-home-wish]').value = '벽돌로 된 2층 주택'; app.keep({ sizing: false }); press('[data-act=wish]'); await until(() => app.view !== 'start' && count('wall') > 5, 'no building'); await wait(50); must(!q('[data-dialog=design]'), 'the dialog stays'); app.keep({ sizing: true }); app.saved = true; app.home(); },
  'a lesson begins with the house as it stands by then': async () => { press('[data-act=lesson-4]'); await until(() => app.tutorial.running, 'does not start'); must(app.tutorial.at === 4 && count('wall') === 5 && count('door') === 2 && count('window') >= 3 && !count('floor'), `${app.tutorial.at} ${count('wall')} ${count('door')}`); app.tutorial.make(); app.tutorial.next(); must(app.s.lessons.includes(4), 'not marked'); app.tutorial.stop(); app.saved = true; app.home(); must(q('[data-act=lesson-4]').classList.contains('done'), 'no mark'); },
  'the site has a light, a place and a speed': async () => {
    const s = app.site; const eye = () => s.camera.position.length(); s.draw(); const far = eye(); press('[data-home-set=siteView][data-to=near]'); s.draw(); must(eye() < far * 0.8, `${far} → ${eye()}`); press('[data-home-set=siteLight][data-to=night]'); must(s.dark && s.mats.glass.emissiveIntensity > 0.5, 'no night'); must(q('[data-home-set=siteLight][data-to=night]').classList.contains('on'), 'not shown'); await wait(30); type('[data-home-number=siteSpeed]', 200); must(s.speed === 2, `${s.speed}`);
    app.keep({ siteView: 'far', siteLight: 'theme', siteSpeed: 100 }); app.home(); app.theme(); must(app.site.dark === false || app.site.light === 'night', 'odd'); app.site.set({}); 
  },
  'the site follows the theme': async () => { app.keep({ theme: 'dark' }); app.theme(); must(app.site.dark, 'still day'); app.keep({ theme: 'light' }); app.theme(); must(!app.site.dark, 'still night'); },
};
