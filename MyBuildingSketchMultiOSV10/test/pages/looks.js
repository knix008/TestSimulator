// Ways to look: view modes, turning over the top, the scale bar, the numbers of the rulers, the tool row, the library.
const near = (a, b) => Math.abs(a - b) < 1.5;
const checks = {
  'without a tool there is no line of advice': async () => {
    press('[data-dialog=welcome] [data-b=later]'); await box(); app.tool = ''; app.tools(); await wait(20); must(!q('#options')?.offsetHeight, 'an empty line stays'); must(!/끌면 이동|휠로 확대/.test(q('#tools').textContent), 'the advice stays');
    press('[data-act=tool-wall]'); await wait(20); must(q('#options')?.offsetHeight, 'a tool has no options'); press('[data-act=tool-wall]');
  },
  'names of groups stand above their buttons, which keep their words': async () => {
    for (const t of ['arch', 'struct', 'edit', 'sheet', 'manage']) { tab(t); await wait(20); const l = [...document.querySelectorAll('#tools .pack')]; must(l.length, `${t}: no groups`); for (const p of l) { const n = p.querySelector('small').getBoundingClientRect(); for (const b of p.querySelectorAll('.btn')) { const r = b.getBoundingClientRect(); must(n.bottom <= r.top + 2, `${t}: ${p.querySelector('small').textContent} is not above`); must(r.height <= 40, `${b.textContent}: ${r.height} high`); must(b.querySelector('span')?.offsetWidth, `${b.title} has no word`); } } } tab('arch');
  },
  'the tabs stand between redo and Plan in one line': async () => {
    for (const w of [1920, 1440, 1280, 1010]) { q('#bar').style.width = `${w}px`; app.fitBar(); const r = (a) => q(`#bar [data-act=${a}]`).getBoundingClientRect(); const l = [...document.querySelectorAll('#tabs button')].map((b) => b.getBoundingClientRect()); must(l[0].left >= r('redo').right && l.at(-1).right <= r('view-plan').left, `${w}: not between`); must(['new', 'open', 'save', 'switch-grid', 'settings'].every((a) => Math.abs(r(a).top - l[0].top) < 5), `${w}: more than one line, fit ${q('#bar').dataset.fit}: ${['new', 'open', 'save', 'switch-grid', 'settings'].map((a) => Math.round(r(a).top - l[0].top))} ${[...q('#bar').children].map((c) => Math.round(c.getBoundingClientRect().right)).join(' ')}`); } q('#bar').style.width = ''; app.fitBar();
  },
  'the building turns all the way over the top and round': async () => {
    app.show('3d'); await wait(300); const v = app.v3; v.look(); const c = v.controls; const eye = () => v.camera.position.clone().sub(c.target); const from = eye(); const f = from.length(); let heads = 0; let most = 0; let last = from.clone();
    for (let i = 0; i < 72; i++) { c._sphericalDelta.set(0, (Math.PI / 36) * 1, 0); const was = c.over; c.update(); if (c.over !== was) heads++; const e = eye(); must(near(e.length() / f, 1) && Math.abs(e.length() - f) < f * 0.01, 'comes nearer'); most = Math.max(most, last.angleTo(e)); last = e; }
    must(heads === 2, `over the poles ${heads} times`); must(eye().angleTo(from) < 0.12, `${eye().angleTo(from)} off after a full turn`); must(most < 0.2, `jumps by ${most}`); must(!c.over && v.camera.up.z === 1, 'stays on its head');
    c._sphericalDelta.set(0, -2.4, 0); c.update(); must(c.over || eye().z !== from.z, 'does not turn back'); v.look(); must(!c.over, 'a set view is on its head');
  },
  'every way to show it draws a picture of its own': async () => {
    const { MODES } = await import('/src/modes.js'); const ids = Object.keys(MODES); must(ids.length === 25 && ['night', 'sketch', 'frame', 'xray'].every((m) => MODES[m]), `${ids.length}`); app.show('3d'); const v = app.v3; v.look(); const seen = new Map();
    const small = document.createElement('canvas'); small.width = 40; small.height = 28; const g = small.getContext('2d', { willReadFrequently: true });
    for (const id of ids) { v.restyle(id); await wait(10); const i = new Image(); i.src = v.picture(400); await i.decode(); g.drawImage(i, 0, 0, 40, 28); const d = [...g.getImageData(0, 0, 40, 28).data]; must(new Set(d).size > 12, `${id}: nothing to see`); for (const [o, e] of seen) must(d.reduce((a, x, k) => a + Math.abs(x - e[k]), 0) > 900, `${id} looks like ${o}`); seen.set(id, d); }
    const light = (e) => e.reduce((a, b) => a + b, 0); must(light(seen.get('night')) < light(seen.get('day')) * 0.75, 'the night is bright'); v.restyle('shaded');
  },
  'ways to show it are chosen from pictures': async () => {
    press('[data-act=modes]'); await wait(80); const l = [...document.querySelectorAll('#modes [data-mode]')]; must(l.length === 25, `${l.length} cards`); must(new Set(l.map((x) => x.innerHTML)).size === 25, 'cards repeat'); const r = q('#modes').getBoundingClientRect(); must(r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, 'runs out'); const b = l.map((x) => x.getBoundingClientRect()); must(b.every((x) => near(x.width, b[0].width) && near(x.height, b[0].height)), 'sizes differ');
    q('#modes [data-mode=night]').click(); await wait(60); must(app.s.style === 'night' && /야간|Night/.test(q('[data-act=modes]').textContent + q('[data-act=modes]').title), 'not chosen'); app.keep({ style: 'shaded' }); app.v3.restyle('shaded'); app.bar();
  },
  'numbers of the rulers stand well apart': async () => {
    app.show('plan'); await wait(60); const p = app.plan; const P = CanvasRenderingContext2D.prototype; const real = P.fillText; for (const scale of [0.004, 0.02, 0.05, 0.13, 0.6]) { const xs = []; P.fillText = function (t, x, y) { if (y === 3 && this.getTransform().b === 0 && /^[-\d.,’'" mft]+$/.test(t)) xs.push(this.getTransform().e / devicePixelRatio + x); return real.apply(this, arguments); }; p.scale = scale; p.draw(); await wait(40); P.fillText = real; const s = [...new Set(xs.map(Math.round))].sort((a, b) => a - b); must(s.length > 1, `${scale}: ${s.length} numbers`); for (let i = 1; i < s.length; i++) must(s[i] - s[i - 1] >= 120, `${scale}: ${s[i] - s[i - 1]} px apart`); } p.scale = 0.05; p.draw();
  },
  'the scale stands on the plan, is dragged and switched': async () => {
    app.show('plan'); app.setTool(''); app.tool = ''; app.keep({ scaleBar: true, scaleAt: null }); app.options(); await wait(60); const p = app.plan; const [g, s] = ['switch-grid', 'switch-scaleBar'].map((a) => q(`[data-act=${a}]`).getBoundingClientRect()); must(s.left >= g.right - 1 && s.left - g.right < 12 && near(s.top, g.top), 'not right of the grid button');
    const [x, y, w, h] = p.bar; const r = p.canvas.getBoundingClientRect(); const e = (a, b) => ({ clientX: r.left + a, clientY: r.top + b }); must(w > 100 && y > r.height / 2, `at ${x} ${y}`); send('pointerdown', e(x + 20, y + 20)); send('pointermove', e(x + 170, y - 130)); send('pointerup', e(x + 170, y - 130)); await wait(60); must(near(p.bar[0], x + 150) && near(p.bar[1], y - 150), `went to ${p.bar[0] - x} ${p.bar[1] - y}`); must(app.s.scaleAt, 'not kept'); send('pointerdown', e(p.bar[0] + 20, p.bar[1] + 20)); send('pointermove', e(-900, -900)); send('pointerup', e(-900, -900)); await wait(40); must(p.bar[0] >= 0 && p.bar[1] >= 0, 'leaves the plan');
    const px = () => { const c = p.canvas; const d = devicePixelRatio; return c.getContext('2d').getImageData(p.bar[0] * d, p.bar[1] * d, w * d, h * d).data.reduce((a, b) => a + b, 0); }; p.canvas.dispatchEvent(new PointerEvent('pointerleave')); p.draw(); await wait(60); const on = px(); press('[data-act=switch-scaleBar]'); await wait(60); must(!app.s.scaleBar && Math.abs(px() - on) > on * 0.01, 'still there'); press('[data-act=switch-scaleBar]'); await wait(60); must(Math.abs(px() - on) < on * 0.002, 'does not come back'); app.keep({ scaleAt: null }); app.options();
  },
  'every group of the library holds a hundred pieces or more': async () => {
    const n = {}; for (const a of app.lib.assets) n[a.group] = (n[a.group] ?? 0) + 1; const few = Object.entries(n).filter(([, k]) => k < 100); must(Object.keys(n).length > 30 && !few.length, few.join(' ')); must(new Set(app.lib.assets.map((a) => a.id)).size === app.lib.assets.length, 'an id twice');
  },
};
