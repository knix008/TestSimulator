// Long work: its window, and that the program never stands still. Moving the 3D view.
const three = () => q('#three canvas');
const real = window.fetch; let slow = 0;
window.fetch = async (...a) => { if (slow && String(a[0]).includes('fake/')) await wait(slow); return real(...a); };
const drag = async (dx, dy, more = {}) => { const a = middle('#three canvas'); send(three(), 'pointerdown', a, more); for (let i = 1; i <= 8; i++) send(three(), 'pointermove', { clientX: a.clientX + dx * i / 8, clientY: a.clientY + dy * i / 8 }, more); send(three(), 'pointerup', { clientX: a.clientX + dx, clientY: a.clientY + dy }, more); await wait(50); };
const spot3 = () => app.v3.place(0, 0, app.v3.heightAt(0, 0));
const win = () => q('#work-window');
const checks = {
  'ctrl and drag moves the view to the sides and up and down': async () => {
    await land(); app.show('3d'); await wait(100);
    for (const [tilt, turn] of [[42, 20], [12, 200], [80, 300]]) for (const [dx, dy] of [[90, 0], [0, 60], [0, -60], [-70, 40]]) {
      app.v3.home({ tilt, turn, far: 1.3 }); await wait(30); const a = spot3(); await drag(dx, dy, { ctrlKey: true }); const b = spot3(); const c = app.v3.camera;
      must(Math.abs(c.turn - turn) < 1e-6 && Math.abs(c.tilt - tilt) < 1e-6, `it turned at ${tilt}`); close(b[0] - a[0], dx, 9, `to the side at ${tilt}°`); close(b[1] - a[1], dy, 9, `up and down at ${tilt}°`);
    }
  },
  'without ctrl it turns, home takes the lift back': async () => {
    app.v3.home({ tilt: 30, turn: 10 }); await drag(0, 60, { ctrlKey: true }); must(Math.abs(app.v3.camera.lift) > 0.01, 'not lifted'); const c = app.v3.camera; const { turn } = c; await drag(80, 0); must(Math.abs(c.turn - turn) > 5, 'it does not turn'); const keep = JSON.parse(app.textOf()).camera; close(keep.lift, c.lift, 1e-9, 'kept lift'); app.v3.home(); must(c.lift === 0, 'still lifted');
  },
  'in the flat map ctrl and drag moves over the area as well': async () => {
    app.show('split'); await wait(80); const { lon, lat } = app.doc.region; const was = { ...app.flat.camera }; const at = spotOf([lon, lat]); const o = { ctrlKey: true }; const c = q('#flat canvas'); send(c, 'pointerdown', at, o); send(c, 'pointermove', { clientX: at.clientX + 40, clientY: at.clientY + 30 }, o); send(c, 'pointerup', { clientX: at.clientX + 40, clientY: at.clientY + 30 }, o); await wait(40); must(app.doc.region.lon === lon && app.doc.region.lat === lat, 'the area was moved'); must(app.flat.camera.lon !== was.lon, 'the map was not moved');
  },
  'the scales stay quick however close a corner is': async () => {
    app.show('3d'); await wait(80); const P = CanvasRenderingContext2D.prototype; const write = P.fillText; let n = 0; let worst = 0; let slowest = 0; P.fillText = function (...a) { n++; return write.apply(this, a); };
    try { for (const far of [0.3, 0.45, 0.6, 0.9]) for (const tilt of [3, 9, 20]) for (let turn = 0; turn < 360; turn += 3) { Object.assign(app.v3.camera, { x: 0, y: 0, lift: 0, far, tilt, turn }); app.v3.limit(); n = 0; const t = performance.now(); app.v3.paint(); slowest = Math.max(slowest, performance.now() - t); worst = Math.max(worst, n); } } finally { P.fillText = write; app.v3.home(); }
    must(worst < 400, `${worst} texts in one picture`); must(slowest < 120, `one picture took ${Math.round(slowest)} ms`);
  },
  'short work opens no window': async () => { let seen = false; const look = new MutationObserver(() => { seen ||= Boolean(win()); }); look.observe(q('#views'), { childList: true }); app.again(); await made(); await wait(80); look.disconnect(); must(!seen, 'a window for a moment'); must(q('#progress').hidden, 'the bar stays'); },
  'long work tells its steps in a window': async () => {
    slow = 350; const shares = []; const tell = app.work.tell; app.work.tell = function (s, ...a) { if (s < 1) shares.push(s); return tell.call(this, s, ...a); };
    try {
      app.change((d) => { d.region = { ...d.region, lon: 127.9 }; }); app.again(); await until(win, 'no window'); const b = win(); must(all('#work-window .steps li').length === 5 && /%/.test(q('#work-window .part').textContent), 'no steps'); must(!q('#work-window .steps').hidden && !q('#work-window [data-act=stop]').hidden, 'nothing to stop');
      const r = b.getBoundingClientRect(); const v = q('#views').getBoundingClientRect(); must(r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom, 'outside the view'); must(b.scrollHeight <= b.clientHeight + 1, 'cut off');
      await until(() => q('#work-window li.done') || !win(), 'no step is done'); press('[data-act=work-fold]'); must(!win() && !q('#progress').classList.contains('under') && !q('#progress').hidden, 'not folded'); await wait(300); must(!win(), 'it comes back by itself'); press('[data-act=work-open]'); must(win(), 'not opened again');
      await made(); await until(() => !win() && q('#progress').hidden, 'it stays'); must(Math.max(...shares) > 0.9, 'it ends too early'); must(Object.values(app.scene.steps).every((x) => x === 1), JSON.stringify(app.scene.steps));
    } finally { slow = 0; app.work.tell = tell; }
  },
  'the steps of the window stand in line, whatever they are doing': async () => {
    app.progress(0.5, 'x', { stop: true, steps: { heights: 1, land: 1, light: 0.5, map: 0.2 } }); app.work.from -= 2000; app.work.draw(); must(win() && q('#work-window li.now') && q('#work-window li.done'), 'no window');
    for (const [s, side] of [['li .icon', 'left'], ['li span', 'left'], ['li small:not(:empty)', 'right']]) { const at = all('#work-window ' + s).map((e) => Math.round(e.getBoundingClientRect()[side])); must(new Set(at).size === 1, s + ' ' + at); }
    const gaps = all('#work-window li').map((e) => Math.round(e.getBoundingClientRect().top)).map((y, i, l) => y - l[i - 1]).slice(1); must(new Set(gaps).size === 1, 'rows ' + gaps); app.progress(1, '');
  },
  'long work can be stopped': async () => { slow = 500; try { app.change((d) => { d.region = { ...d.region, lon: 128.3 }; }); app.again(); await until(win, 'no window'); press('#work-window [data-act=stop]'); await wait(60); must(!win() && !app.making, 'it goes on'); } finally { slow = 0; } await land(); },
  'the engine tells how far it is': async () => {
    const { land: ask3 } = await import('/src/engine.js'); const heard = []; await ask3('hours', { from: Date.UTC(2026, 5, 20, 15), minutes: 20 }, undefined, (k) => heard.push(k)); must(heard.length > 20 && heard.every((k, i) => !i || k >= heard[i - 1]) && heard.at(-1) > 0.9, heard.join());
    app.run('tab-sun'); app.progress(0.2, 'x', { title: 'T' }); app.work.from -= 1500; app.work.draw(); must(win() && q('#work-window .steps').hidden && q('#work-window [data-act=stop]').hidden && q('#work-window h2').textContent === 'T', 'wrong window'); app.progress(null, 'y'); must(win().classList.contains('run') && !q('#work-window .part').textContent, 'a number nobody knows'); app.progress(1, ''); must(!win(), 'it stays');
  },
  'a big city goes to the card in pieces, the newest wins': async () => {
    const p = app.v3.painter; const n = 3e6 - 3e6 % 11; const v = new Float32Array(n); const ix = new Uint32Array(30); let turn = 0; const before = p.townN; const first = p.town(v, ix, () => turn === 0); await wait(0); must(p.townN === before, 'the old houses are gone too early'); turn = 1; await p.town(new Float32Array(44), new Uint32Array(6)); await first; must(p.townN === 6, `${p.townN}`); must(p.g.getError() === 0, 'a WebGL error'); await p.town(v, new Uint32Array()); must(p.townN === 0, 'not emptied');
  },
};
