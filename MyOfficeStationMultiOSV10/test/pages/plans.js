// Floor plans in 3D, and finding devices in the network.
const { onStage } = await import('./src/plans.js');
const eye = () => onStage().eye.position.toArray().map((v) => Math.round(v * 100) / 100);
const calm = async () => { await sleep(120); await wait('the view to rest', () => !onStage().flight && !onStage().wanted, 15000); };
/** A pointer that goes from one place of the sheet to another. */
const drag = (from, a, b, button = 0) => { for (const [t, p] of [['pointerdown', a], ['pointermove', [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]], ['pointermove', b], ['pointerup', b]]) (t === 'pointerdown' ? from : $('.sheet')).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 1, button, clientX: b && p[0], clientY: p[1] })); };
const middle = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
HTMLElement.prototype.setPointerCapture = () => {}; HTMLElement.prototype.releasePointerCapture = () => {};
/** Colours in the drawn picture: an empty canvas has one. */
const colours = () => { const s = onStage(); s.frame(); const c = Object.assign(document.createElement('canvas'), { width: 160, height: 100 }); const g = c.getContext('2d'); g.drawImage(s.canvas, 0, 0, 160, 100); const d = g.getImageData(0, 0, 160, 100).data; const all = new Set(); for (let i = 0; i < d.length; i += 4) all.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`); return all.size; };
checks['a floor stands there in 3D'] = async () => {
  await setUp(); korean(); await api('POST', 'cameras', { name: '로비', address: CAMERA, login: 'admin', password: 'camera' });
  await view('plans'); await wait('the marks', () => $$('.spot').length === 8); await calm();
  ok(colours() > 25, `an empty picture: ${colours()}`); eq(onStage().floors.length, 1, 'floors'); eq(layout(), [], 'layout');
  // The marks are where the doors are drawn, all inside.
  const box = $('.sheet').getBoundingClientRect(); for (const s of $$('.spot')) { const [x, y] = middle(s); ok(x > box.left && x < box.right && y > box.top && y < box.bottom, `outside: ${s.title}`); }
};
checks['it turns, moves and comes nearer'] = async () => {
  const start = eye(); act('right'); await calm(); const turned = eye(); ok(Math.abs(turned[0] - start[0]) > 1 && Math.abs(turned[1] - start[1]) < 0.1, `not turned: ${turned}`);
  act('nearer'); await calm(); ok(eye()[1] < turned[1] * 0.85, 'not nearer');
  act('whole'); await calm(); eq(eye(), start, 'home'); const target = onStage().turn.target.clone();
  const c = onStage().canvas; const [x, y] = middle(c); drag(c, [x, y + 60], [x + 160, y + 60]); await calm(); ok(Math.abs(eye()[0] - start[0]) > 1, 'a drag does not turn'); ok(onStage().turn.target.distanceTo(target) < 0.01, 'it moved, too');
  act('moving'); drag(c, [x, y + 60], [x + 160, y + 60]); await calm(); ok(onStage().turn.target.distanceTo(target) > 1, 'a drag does not move'); act('turning');
  $('.sheet').focus(); $('.sheet').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })); await calm(); eq(eye(), start, 'home by key');
  act('above'); await calm(); ok(eye()[1] > start[1], 'not above'); act('glass'); ok(onStage().floors[0].pieces.every((p) => p.material[0].opacity < 0.5), 'walls not clear'); act('glass'); act('whole'); await calm();
};
checks['a door is opened from there'] = async () => {
  const d = $('.spot.k-door'); await wait('online', async () => (await api('GET', 'devices')).every((x) => x.online)); d.click(); await wait('what to do', () => $$('.menu button').length > 3); $$('.menu button')[0].click();
  await wait('the leaf turns', () => onStage().floors[0].things[0].userData.leaf.rotation.y < -0.5); await wait('it closes', () => onStage().floors[0].things[0].userData.leaf.rotation.y > -0.05, 12000);
};
checks['a terminal greets on its display'] = async () => {
  const [d] = await api('GET', 'devices'); const [z] = [onStage().floors[0].things.find((t) => t.userData.body && !t.userData.leaf)]; const display = z.userData.body.userData.display; const before = display.key;
  await api('POST', 'tap', { sn: d.sn, pin: '1001', door: 1 }); await wait('the name', () => /김하늘/.test(display.key) && /good/.test(display.key)); await wait('it ends', () => !/good/.test(display.key), 12000); ok(before, 'nothing was drawn');
};
checks['a camera is put on the wall and looks like one'] = async () => {
  act('put'); (await wait('the camera', () => $$('.menu button').find((b) => /로비/.test(b.textContent)))).click(); await wait('laying', () => $('.laying .spot.k-camera.on') && !$('.props').hidden);
  await calm(); const i = Number($('.spot.k-camera').dataset.spot); const o = () => onStage().floors[0].things[i]; ok(o().userData.body.children.length > 4, 'no body');
  set($('[data-p=model]'), 'ptz'); ok(o().userData.body.children.length > 6, 'another body'); eq($('[data-p=z]').value, '260', 'height');
  // To the wall at the left: it is fixed there and looks into the room.
  const s = onStage(); const v = s.world.position.clone().set(-8.6, 2.6, 4); v.project(s.eye); const r = s.canvas.getBoundingClientRect(); const to = [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  drag($('.spot.k-camera'), middle($('.spot.k-camera')), to); await calm(); eq($('[data-p=turn]').value, '90', 'direction'); ok(Math.abs(o().position.x + 8.73) < 0.06, `not on the wall: ${o().position.x}`); eq(layout(), [], 'layout');
  act('keep'); await wait('saved', () => !$('.laying')); const spot = (await api('GET', 'plans'))[0].spots[i]; eq([spot.model, spot.turn, spot.z, spot.kind], ['ptz', 90, 260, 'camera'], 'kept');
};
checks['walls are drawn and taken away'] = async () => {
  act('lay'); await wait('laying', () => $('.laying')); act('walls'); await calm(); const n = onStage().floors[0].walls.length; const s = onStage(); const at = (x, z) => { const v = s.world.position.clone().set(x, 0, z).project(s.eye); const r = s.canvas.getBoundingClientRect(); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
  drag(s.canvas, at(2, 3), at(6, 3.1)); await wait('one more', () => onStage().floors[0].walls.length === n + 1); const w = onStage().floors[0].walls[n]; ok(Math.abs(w[1] - w[3]) < 0.01 && Math.abs(w[2] - w[0] - 4) < 0.3, `not straight: ${w}`);
  const p = at(4, 3); drag(s.canvas, p, p); await wait('chosen', () => !$('[data-act=off]').disabled); act('off'); await wait('gone', () => onStage().floors[0].walls.length === n); act('stop'); await wait('done', () => !$('.laying'));
};
checks['a device is connected and deleted from the plan'] = async () => {
  await wait('ready', () => $('[data-act=put]')); act('put'); (await wait('new', () => $$('.menu button').find((b) => /새 가상/.test(b.textContent)))).click(); const d = await dialog('virtual'); set($('[data-k=name]', d), '후문 얼굴 단말기'); press('virtual', 'ok');
  await wait('on the plan', () => $('.laying .spot.k-device.on') && /후문/.test($('.spot.on').title)); act('keep'); await wait('saved', () => !$('.laying'));
  (await wait('the mark', () => $$('.spot.k-device').find((b) => /후문/.test(b.title)))).click(); (await wait('delete', () => $$('.menu button').find((b) => /단말기 삭제/.test(b.textContent)))).click(); await dialog('confirm'); press('confirm', 'yes');
  await wait('gone', async () => !(await api('GET', 'devices')).some((x) => /후문/.test(x.name)) && !(await api('GET', 'plans'))[0].spots.some((x) => x.kind === 'device' && !x.sn.startsWith('VIRTUAL')) && !$$('.spot.k-device').some((b) => /후문/.test(b.title)));
};
checks['floor by floor, and all of them'] = async () => {
  act('new'); const d = await dialog('plan'); eq([$('[data-k=name]', d).value, $('[data-k=level]', d).value], ['3층', '3'], 'the next floor'); eq(layout(d), [], 'window'); press('plan', 'ok'); await wait('three', () => $$('[data-plan]').length === 4 && $('[data-plan].on').textContent === '3층');
  $$('.head [data-plan]')[1].click(); await wait('the second', () => $('.head [data-plan].on').textContent === '2층' && $$('.spot').length === 2);
  $('.head [data-plan=all]').click(); await wait('all', () => $$('.spot.floor').length === 3 && onStage().floors.length === 3); await calm(); ok($$('.spot').length === 3 + 9 + 2, `marks: ${$$('.spot').length}`); eq(layout(), [], 'layout');
};
checks['one floor is picked out of all'] = async () => {
  $$('.spot.floor')[2].click(); await wait('the third', () => $('.head [data-plan].on').textContent === '3층'); act('del'); await dialog('confirm'); press('confirm', 'yes'); await wait('two', () => $$('.head [data-plan]').length === 3);
};
checks['a camera near by'] = async () => {
  await wait('marks', () => $('.spot.k-camera')); $('.spot.k-camera').click(); (await wait('go', () => $$('.menu button').find((b) => /가까이/.test(b.textContent)))).click(); await calm(); ok(onStage().eye.position.distanceTo(onStage().turn.target) < 1.1, 'too far');
};
checks['a terminal near by'] = async () => { act('whole'); await calm(); $('.spot.k-device').click(); (await wait('go', () => $$('.menu button').find((b) => /가까이/.test(b.textContent)))).click(); await calm(); ok(colours() > 15, 'nothing to see'); };
checks['devices are found in the network'] = async () => {
  await view('cameras'); const [cam] = await api('GET', 'cameras'); await api('DELETE', `cameras/${cam.id}`); await view('devices'); act('search'); let d = await dialog('search');
  await wait('the camera', () => /ONVIF/.test(text('.results tbody'))); await wait('done', () => /마쳤습니다/.test(text('[data-dialog=search] .hint'))); eq(layout(d), [], 'window');
  set($('[data-range]', d), '8.8.8.8'); act('again', d); await wait('refused', () => /범위/.test(text('[data-dialog=search] .error'))); set($('[data-range]', d), '');
  act('connect', d); const c = await dialog('camera-edit'); eq($('[data-k=address]', c).value, CAMERA, 'address'); set($('[data-k=password]', c), 'camera'); press('camera-edit', 'ok'); await gone('camera-edit'); await wait('known', () => /등록됨/.test(text('.results')));
};
