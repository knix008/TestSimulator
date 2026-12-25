// The start page: the building site goes up behind it, every example has its pictures.
const near = (a, b) => Math.abs(a - b) < 2;
const checks = {
  'a building goes up behind the start page': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await wait(100); const s = app.site; must(s && q('#site canvas'), 'no building site'); const shown = () => { const m = s.columns.instanceMatrix.array; let n = 0; for (let i = 0; i < m.length; i += 16) if (m[i] || m[i + 5]) n++; return n; };
    s.on = false; await wait(60); s.time = 5; s.draw(); const low = shown(); s.time = 40; s.draw(); must(shown() > low * 2, `${low} → ${shown()} columns`); must(s.renderer.info.render.triangles > 5000, 'nothing drawn');
  },
  'it rests while there is work': async () => { app.home(); must(app.site.on, 'does not run'); await blank(); must(!app.site.on && q('#site').hidden, 'runs behind the work'); app.saved = true; app.home(); must(app.site.on && !q('#site').hidden, 'does not come back'); await wait(150); const [h, c] = [q('#site').getBoundingClientRect(), q('#site canvas').getBoundingClientRect()]; must(h.width > 1000 && near(h.width, c.width) && near(h.height, c.height), `${c.width} × ${c.height} in ${h.width} × ${h.height}`); },
  'every example has its pictures': async () => {
    const l = [...document.querySelectorAll('.sample')]; must(l.length === 40, `${l.length}`); const bad = (await Promise.all(l.flatMap((c) => [...c.querySelectorAll('img')]).map((i) => { i.loading = 'eager'; return i.decode().then(() => '', () => i.src); }))).filter(Boolean); must(!bad.length, bad.join(' ')); tidy('start');
  },
  'the site follows the theme': async () => { app.keep({ theme: 'dark' }); app.theme(); must(app.site.dark, 'still day'); app.keep({ theme: 'light' }); app.theme(); must(!app.site.dark, 'still night'); },
};
