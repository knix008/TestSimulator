// A building is furnished out of the panel at the left, and made of a drawing.
const { onStage } = await import('./src/plans.js');
HTMLElement.prototype.setPointerCapture = () => {}; HTMLElement.prototype.releasePointerCapture = () => {};
const calm = async () => { await sleep(120); await wait('the view to rest', () => !onStage().flight && !onStage().wanted, 15000); };
const middle = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
/** Where a place of the floor, in metres from its middle, is on the screen. */
const at = (x, z) => { const s = onStage(); const v = s.world.position.clone().set(x, 0, z).project(s.eye); const r = s.canvas.getBoundingClientRect(); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
const point = (t, el, [x, y]) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 1, clientX: x, clientY: y }));
const thing = (name) => wait(name, () => $$('.thing').find((b) => b.textContent.trim().startsWith(name)));
const spots = () => $$('.spot[data-spot]').length;
const plan = async (id) => (await api('GET', 'plans')).find((p) => p.id === id);
/** Carries something from the panel to places on the screen; lets it go at the last one unless told not to. */
const carry = async (b, places, end = true) => { b.scrollIntoView({ block: 'nearest' }); point('pointerdown', b, middle(b)); for (const p of places) { point('pointermove', document.body, p); await sleep(20); } if (end) point('pointerup', document.body, places.at(-1)); };
let id;
checks['the panel shows what can be placed'] = async () => {
  await setUp(); korean(); await view('plans'); await wait('pictures', () => $$('.thing img').length > 30); await calm(); [{ id }] = await api('GET', 'plans').then((l) => l.filter((p) => p.level === 1));
  eq($$('.thing').filter((b) => b.scrollWidth > b.clientWidth + 2 || $('span', b).scrollHeight > $('span', b).clientHeight + 2 || $('span', b).scrollWidth > $('span', b).clientWidth + 1).map((b) => b.textContent), [], 'cut names'); ok($$('.thing img').every((i) => i.naturalWidth > 20), 'an empty picture'); ok($('.stocks').scrollWidth <= $('.stocks').clientWidth, 'the panel is too wide');
  act('shelf'); await wait('closed', () => !$('.stocks')); act('shelf'); await wait('open', () => $('.stocks .thing')); await calm();
};
checks['furniture is dragged in and stays where it is let go'] = async () => {
  const before = (await plan(id)).spots.length; const b = await thing('책상'); const to = at(2, 1); await carry(b, [[to[0] - 200, to[1]], to]);
  await wait('laying', () => $('.laying .spot.k-item.on')); ok($$('.stocks .thing').length > 30, 'the panel is empty'); await calm(); const s = onStage(); const i = Number($('.spot.on').dataset.spot); const o = s.floors[0].things[i].position;
  const now = at(o.x, o.z); ok(Math.hypot(now[0] - to[0], now[1] - to[1]) < 6, `not under the pointer: ${now}, ${to}`); ok(!$('.carried'), 'the ghost stays');
  act('keep'); await wait('saved', () => !$('.laying')); const p = await plan(id); ok(p.spots.length > before, 'not kept'); ok(p.spots.some((x) => x.kind === 'item' && x.model === 'desk' && Math.abs(x.x - 500 - o.x * 50) < 5), 'not kept at its place');
};
checks['dragged out again, or Esc: nothing stays'] = async () => {
  const b = await thing('책상'); const to = at(0, 1); const n = (await plan(id)).spots.length; const out = middle($('.stocks header'));
  await carry(b, [[to[0] - 100, to[1]], to, out]); await wait('not laying', () => !$('.laying')); ok(!$('.carried'), 'the ghost stays'); await sleep(300);
  await carry(await thing('책상'), [[to[0] - 100, to[1]], to], false); await wait('laying', () => $('.laying')); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await wait('not laying', () => !$('.laying')); eq((await plan(id)).spots.length, n, 'spots'); await sleep(300);
};
checks['a click places, R turns, Ctrl+D makes another'] = async () => {
  (await thing('소파')).click(); await wait('laying', () => $('.laying .spot.on')); const n = spots(); const key = (k, o = {}) => $('.sheet').dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
  key('r'); eq($('[data-p=turn]').value, '45', 'turned'); key('d', { ctrlKey: true }); await wait('two', () => spots() === n + 1); set($('[data-p=size]'), '150'); eq(layout(), [], 'layout');
  key('Delete'); await wait('one', () => spots() === n); act('stop'); await wait('done', () => !$('.laying'));
};
checks['a window goes into the wall'] = async () => {
  const s = onStage(); const w = s.floors[0].walls[2]; const mid = [(w[0] + w[2]) / 2, (w[1] + w[3]) / 2]; const to = at(mid[0] - 3, mid[1] - 0.3); await carry(await thing('창문'), [[to[0], to[1] - 60], to]); await wait('laying', () => $('.spot.on')); await calm();
  const o = s.floors[0].things[Number($('.spot.on').dataset.spot)].position; ok(Math.abs(o.z - mid[1]) < 0.05, `not in the wall: ${o.z}, wall ${mid[1]}`); act('stop'); await wait('done', () => !$('.laying'));
};
checks['a planned camera becomes a real one'] = async () => {
  await api('POST', 'cameras', { name: '현관 카메라', address: CAMERA, login: 'admin', password: 'camera' }); await view('events'); await view('plans'); await calm();
  await wait('planned', () => $('details[data-g=gear] .thing')); $('details[data-g=gear] .thing').click(); await wait('link', () => $('[data-p=link]')); const o = $$('[data-p=link] option').find((x) => /현관/.test(x.textContent)); ok(o, 'not offered'); set($('[data-p=link]'), o.value);
  await wait('real', () => $('.spot.k-camera')); act('keep'); await wait('saved', () => !$('.laying')); ok((await plan(id)).spots.some((x) => x.kind === 'camera'), 'not kept');
};
checks['the right button helps while laying out'] = async () => {
  act('lay'); await wait('laying', () => $('.laying')); await sleep(450); const b = $('.spot.k-item'); const [x, y] = middle(b); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  const names = (await wait('menu', () => $('.menu.strip') && $$('.menu button'))).map((m) => m.getAttribute('aria-label') || m.title || m.textContent); ok(names.some((n) => /45/.test(n)) && names.some((n) => /하나 더/.test(n)) && names.some((n) => /빼기/.test(n)), names.join());
  document.body.click(); $('.menu')?.remove(); act('stop'); await wait('done', () => !$('.laying'));
};
/** A drawing 20 m wide, 50 points to a metre: outer walls, one wall inside with a door, a window in front. */
const drawn = (style) => {
  const c = Object.assign(document.createElement('canvas'), { width: 1000, height: 600 }); const g = c.getContext('2d'); g.fillStyle = style === 'blue' ? '#123a6b' : '#fff'; g.fillRect(0, 0, 1000, 600); g.fillStyle = g.strokeStyle = style === 'blue' ? '#fff' : '#111';
  const wall = (x, y, w, h) => { if (style === 'double') { g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, h - 2); } else g.fillRect(x, y, w, h); };
  wall(50, 50, 900, 10); wall(50, 540, 350, 10); wall(500, 540, 450, 10); wall(50, 50, 10, 500); wall(940, 50, 10, 500); wall(500, 55, 10, 200); wall(500, 300, 10, 245);
  if (style === 'double') g.fillRect(400, 544, 100, 2); else { g.fillRect(400, 541, 100, 2); g.fillRect(400, 547, 100, 2); } g.font = '20px sans-serif'; g.fillText('회의실 12.5', 200, 300); g.fillText('Office', 680, 300); return c;
};
checks['walls, a door and a window are found in a drawing'] = async () => {
  const { trace } = await import('./src/trace.js');
  for (const style of ['solid', 'double', 'blue']) {
    const c = drawn(style); const r = trace(c.getContext('2d').getImageData(0, 0, 1000, 600), 20); const n = (m) => r.items.filter((i) => i.model === m).length; const say = `${style}: ${JSON.stringify(r)}`;
    ok(r.walls.length >= 5 && r.walls.length <= 7, say); eq([n('entry'), n('window')], [1, 1], say); const d = r.items.find((i) => i.model === 'entry'); ok(Math.abs(d.x - 505) < 8 && Math.abs(d.y - 462) < 12 && d.turn === 90, say);
  }
};
checks['a new floor is made of a drawing'] = async () => {
  const blob = await new Promise((r) => { drawn('solid').toBlob(r, 'image/png'); }); const click = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function pick() { if (this.type !== 'file') { click.call(this); return; } const t = new DataTransfer(); t.items.add(new File([blob], 'plan.png', { type: 'image/png' })); this.files = t.files; this.dispatchEvent(new Event('change', { bubbles: true })); };
  act('intake'); const d = await dialog('drawing'); HTMLInputElement.prototype.click = click; eq(layout(d), [], 'window'); set($('[data-k=name]', d), '새 건물'); set($('[data-k=width]', d), '20'); press('drawing', 'ok');
  await wait('built', () => $('.laying') && onStage().floors[0].walls.length >= 5 && $$('.spot.k-item').length === 2); await calm(); eq(layout(), [], 'layout');
  // The real length of a wall gives the whole floor its size.
  const walls = onStage().floors[0].walls; const k = walls.findIndex((w) => Math.abs(w[1] - w[3]) < 0.01 && Math.abs(w[2] - w[0]) > 17); const w = walls[k]; const c = onStage().canvas; const p = at((w[0] + w[2]) / 2 - 3, w[1]); point('pointerdown', c, p); point('pointerup', c, p); c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: p[0], clientY: p[1] }));
  const f = await wait('the length', () => $('[data-p=length]')); const was = Number(f.value); set(f, String(was * 2)); await wait('larger', () => Math.abs(onStage().floors[0].w - 40) < 0.5); act('keep'); await wait('saved', () => !$('.laying'));
  const made = (await api('GET', 'plans')).find((x) => x.name === '새 건물'); ok(made.walls.length >= 5 && Math.abs(made.width - 40) < 0.5 && made.spots.length === 2, JSON.stringify(made).slice(0, 300));
};
