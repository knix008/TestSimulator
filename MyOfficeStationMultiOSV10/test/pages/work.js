checks['a person is added with a photo'] = async () => {
  await setUp(); korean(); await view('people'); await wait('rows', () => $$('#rows [data-row]').length === 8);
  act('new'); const d = await dialog('person');
  set($('[data-k=name]', d), '홍길동'); set($('[data-k=pin]', d), '0'); press('person', 'ok');
  await wait('the reason', () => /번호/.test(text('[data-dialog=person] .error')));
  set($('[data-k=pin]', d), '2001'); set($('[data-k=department]', d), '개발팀'); set($('[data-k=card]', d), '99887766'); $$('[data-g]', d)[0].click();
  ok($('[data-act=file]', d).disabled, 'photo without consent'); set($('[data-k=consent]', d), true); ok(!$('[data-act=file]', d).disabled, 'photo after consent');
  eq(layout(d), [], 'window'); press('person', 'ok'); await gone('person'); await wait('the row', () => $$('#rows [data-row]').length === 9);
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); c.getContext('2d').fillRect(0, 0, 64, 64);
  const p = (await api('GET', 'people')).find((x) => x.pin === '2001');
  await api('PUT', `people/${p.id}`, { ...p, consent: true, photo: c.toDataURL('image/jpeg').split(',')[1] });
  ok((await api('GET', 'people')).find((x) => x.pin === '2001').face, 'no face kept');
};
checks['people are found and changed'] = async () => {
  await view('events'); await view('people'); await wait('rows', () => $$('#rows [data-row]').length === 9);
  set($('[data-f=text]'), '길동'); await wait('one', () => $$('#rows [data-row]').length === 1); $('#rows [data-row]').click(); const d = await dialog('person');
  await wait('photo', () => $('.photo img', d)); set($('[data-k=active]', d), false); press('person', 'ok'); await gone('person'); await wait('off', () => /중지/.test(text('#rows')));
};
checks['people come in as CSV'] = async () => {
  const { csv, readCsv } = await import('./src/kit.js');
  eq(readCsv(csv([['a', 'b"c'], ['x,y', '줄\n둘']])), [['a', 'b"c'], ['x,y', '줄\n둘']], 'CSV both ways'); ok(csv([['=1+1']]).includes("'=1+1"), 'a formula went out');
};
checks['a schedule and a group'] = async () => {
  await view('access'); await wait('groups', () => $$('.halves .item').length === 5);
  act('time-new'); let d = await dialog('schedule'); set($('[data-k=name]', d), '야간'); const t = $$('[data-day="1"] input', d); set(t[0], '19:00'); press('schedule', 'ok'); await wait('the reason', () => /시간/.test(text('[data-dialog=schedule] .error')));
  set($$('[data-day="1"] input', d)[1], '23:30'); act('span-copy', $('[data-day="1"]', d)); eq($$('[data-n]', d).length, 7, 'spans'); eq(layout(d), [], 'window'); press('schedule', 'ok'); await gone('schedule'); await wait('the schedule', () => /야간/.test(text('#view')));
  act('group-new'); d = await dialog('group'); set($('[data-k=name]', d), '경비'); $$('[data-door]', d)[0].click(); eq(layout(d), [], 'window'); press('group', 'ok'); await gone('group'); await wait('the group', () => /경비/.test(text('#view')));
};
checks['someone enters at a virtual terminal'] = async () => {
  await view('devices'); await wait('settled', () => $('.device') && /보낼명령0/.test(text('.device .facts').replace(/\s/g, ''))); act('tap'); const d = await dialog('tap');
  set($('[data-k=pin]', d), '1001'); press('tap', 'try'); await wait('let in', () => /출입 승인/.test(text('[data-dialog=tap] .result'))); set($('[data-k=pin]', d), '999999999'); press('tap', 'try'); await wait('kept out', () => /등록되지 않은/.test(text('[data-dialog=tap] .result'))); press('tap', 'ok');
  await view('monitor'); await wait('both in the log', () => $$('.log [data-row]').slice(0, 2).map((r) => r.children[1].textContent).join() === '거부,승인');
};
checks['a door is opened'] = async () => {
  await view('monitor'); await wait('online', () => !$('.door [data-act=open]').disabled); act('open'); await wait('the notice', () => /열기 명령/.test(text('#notice')));
  await view('devices'); await wait('done', async () => (await api('GET', `devices/${$('.device').dataset.sn}/commands`)).some((c) => c.topic === 'door' && c.state === 'done'));
};
checks['a camera is added and watched'] = async () => {
  await view('cameras'); act('new'); const d = await dialog('camera-edit');
  set($('[data-k=address]', d), CAMERA); set($('[data-k=password]', d), 'wrong'); press('camera-edit', 'ok'); await wait('refused', () => /받아들이지/.test(text('[data-dialog=camera-edit] .error')));
  set($('[data-k=password]', d), 'camera'); eq(layout(d), [], 'window'); press('camera-edit', 'ok'); await gone('camera-edit');
  const img = await wait('a picture', () => $('.cam img')?.naturalWidth && $('.cam img')); const first = img.src; await wait('it moves', () => $('.cam img').src !== first);
};
checks['an event keeps its picture'] = async () => {
  const [door] = await api('GET', 'doors'); const [cam] = await api('GET', 'cameras'); await api('PUT', `doors/${door.id}`, { ...door, camera: cam.id });
  await api('POST', 'tap', { sn: door.sn, pin: '2001', door: 1 }); await view('events'); set($('[data-f=picture]'), true); await wait('the event', () => $$('#rows [data-row]').length === 1); $('#rows [data-row]').click(); const d = await dialog('event');
  await wait('the picture', () => $$('.faces img', d).length >= 1); eq(layout(d), [], 'window'); press('event', 'ok');
};
checks['working days'] = async () => {
  await view('events'); $('[data-days=true]').click(); await wait('days', () => $$('#rows [data-row]').length > 20); ok(/\d+:\d\d/.test($('#rows [data-row]').children[5].textContent), 'time between'); const name = $('#rows [data-row]').children[2].textContent; $('#rows [data-row]').click(); await wait('that day', () => $('[data-f=person]')?.value === name && $('[data-f=from]').value);
};
