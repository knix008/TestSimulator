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
  await view('attendance'); const from = new Date(Date.now() - 16 * 864e5).toLocaleDateString('sv'); set($('[data-f=from]'), from); await wait('days', () => $$('#rows [data-row]').length > 60 && $('#rows .badge')); await wait('hours', () => $$('#rows td.n').some((x) => /^8:\d\d$|^9:\d\d$/.test(x.textContent)));
  $('[data-tab=sums]').click(); await wait('sums', () => $$('#rows [data-row]').length === 8 && /주간 근무/.test(text('#rows')));
  act('leave'); let d = await dialog('leave'); set($('[data-k=pin]', d), '1001'); $('.primary', d).click(); await gone('leave');
  act('stamp'); d = await dialog('stamp'); $('.primary', d).click(); await wait('the reason', () => /이유/.test(text('[data-dialog=stamp] .error, #notice'))); 
  if ($('[data-dialog=stamp]')) { $('[data-dialog=stamp] [data-b]').click(); await gone('stamp'); }
  $('[data-tab=rules]').click(); await wait('the rules', () => /주간 근무/.test(text('.halves')) && /연차/.test(text('.halves')));
  act('shift-new'); d = await dialog('shift'); set($('[data-k=name]', d), '야간 근무'); set($('[data-k=usual]', d), false); act('break', d); press('shift', 'ok'); await gone('shift'); await wait('both', () => $$('.halves [data-act=shift-edit]').length === 2);
};
checks['who is inside, and a fire'] = async () => {
  const [door] = await api('GET', 'doors'); await api('POST', 'tap', { sn: door.sn, pin: '1002', door: 1 });
  await view('zones'); eq($$('.zone').length, 4, 'zones'); await wait('one more inside', () => /이도윤/.test(text('.folk')));
  act('fire'); await dialog('confirm'); $('.dialog footer .primary').click(); await wait('burning', () => $('.zone.burning') && $('#status .blaze'));
  const left = () => Number(text('.burning .count b')); const n = left(); act('safe', $('.burning')); await wait('one safe', () => left() === n - 1);
  await view('monitor'); await wait('the notice', () => $('.fires .blaze')); act('to-zones'); await wait('back', () => $('.burning')); act('off', $('.burning')); await wait('over', () => !$('.burning') && !$('#status .blaze'));
};
checks['a lift with floors'] = async () => {
  await view('zones'); act('new'); (await wait('the kinds', () => $$('.menu button')[3])).click(); let d = await dialog('zone'); set($('[data-k=name]', d), '승강기'); set($('[data-k=door]', d), $$('[data-k=door] option', d)[3].value); press('zone', 'ok'); await gone('zone'); await wait('five', () => $$('.zone').length === 5);
  await view('access'); await wait('groups', () => $('[data-act=group-new]')); act('group-new'); d = await dialog('group'); set($('[data-k=name]', d), '2층 사람들'); $$('[data-door]', d)[3].click(); $('[data-floor="2"]', d).click(); press('group', 'ok'); await gone('group'); await wait('the floor', () => /승강기2F/.test(text('#view')));
  const g = (await api('GET', 'groups')).find((x) => x.name === '2층 사람들'); const p = (await api('GET', 'people')).find((x) => x.pin === '1005'); await api('PUT', `people/${p.id}`, { ...p, groups: [g.id] });
  await view('devices'); await wait('settled', () => /보낼명령0/.test(text('.device .facts').replace(/\s/g, ''))); act('tap'); d = await dialog('tap'); set($('[data-k=pin]', d), '1005'); set($('[data-k=door]', d), '4'); ok(!$('[data-k=floor]', d).closest('.field').hidden, 'no floors to choose');
  set($('[data-k=floor]', d), '2'); press('tap', 'try'); await wait('up', () => /출입 승인/.test(text('[data-dialog=tap] .result'))); set($('[data-k=floor]', d), '1'); press('tap', 'try'); await wait('not there', () => !/승인/.test(text('[data-dialog=tap] .result'))); press('tap', 'ok'); await gone('tap');
};
checks['a visitor comes and goes'] = async () => {
  await view('visitors'); await wait('the one expected', () => $$('#rows [data-row]').length === 1); act('new'); let d = await dialog('visitor'); set($('[data-k=name]', d), '손님'); set($('[data-k=phone]', d), '010-0000-0000'); set($('[data-k=grp]', d), $$('[data-k=grp] option', d).find((o) => o.textContent === '전 직원').value); press('visitor', 'ok'); await gone('visitor');
  const row = () => $$('#rows [data-row]').find((r) => /손님/.test(r.textContent)); await wait('the row', row); ok(!/010/.test(text('#rows')), 'a phone number in the list'); act('arrive', row()); await wait('here', () => /방문 중/.test(row().textContent)); ok(!$('.dialog'), 'a button opened the row');
  const v = (await api('GET', 'visitors')).find((x) => x.name === '손님'); const [door] = await api('GET', 'doors'); await wait('at the terminal', async () => (await api('POST', 'tap', { sn: door.sn, pin: v.pin, door: 1 })).event === 0); act('leave', row()); await wait('gone', () => !row());
};
checks['something happens at a door'] = async () => {
  await view('devices'); act('happen'); const d = await dialog('happen'); set($('[data-k=what]', d), 'duress'); press('happen', 'try'); await wait('done', () => $('.badge', d)); press('happen', 'ok'); await gone('happen'); await wait('the alarm', async () => (await api('GET', 'events?class=alarm&limit=5')).rows.length);
  await view('events'); set($('[data-f=class]'), 'alarm'); await wait('it is listed', () => /협박/.test(text('#rows')));
};
checks['a controller with OSDP readers'] = async () => {
  await view('devices'); act('virtual'); let d = await dialog('virtual'); set($('[data-k=name]', d), '컨트롤러'); set($('[data-k=osdp]', d), '1'); $('.primary', d).click(); await gone('virtual');
  const row = () => $$('.device').find((x) => /컨트롤러/.test(x.textContent)); await wait('it is there', () => row() && !/오프라인/.test(row().textContent)); act('tap', row()); d = await dialog('tap'); await wait('encrypted', () => /암호화 연결됨/.test(text('[data-dialog=tap] .lines'))); eq(layout(d), [], 'window');
  set($('[data-k=pin]', d), '1002'); press('tap', 'try'); await wait('an answer', () => $('[data-dialog=tap] .result').textContent); press('tap', 'ok'); await gone('tap');
};
checks['a recording around an event'] = async () => {
  const [cam] = await api('GET', 'cameras'); await view('cameras'); set($('[data-record]'), 'event'); await wait('kept', async () => (await api('GET', 'cameras'))[0].record === 'event'); await sleep(3500);
  const [door] = await api('GET', 'doors'); await api('POST', 'tap', { sn: door.sn, pin: '1001', door: 1 });
  await wait('a film', async () => (await api('GET', `recordings?camera=${cam.id}`)).rows[0]?.frames > 5, 40000); $('[data-films=true]').click(); (await wait('the list', () => $('#rows [data-row]'))).click(); const d = await dialog('player'); await wait('it plays', () => $('img', d).naturalWidth && Number($('input', d).value) > 2); act('toggle', d); eq(layout(d), [], 'window'); press('player', 'ok'); await gone('player');
};
checks['the connection is encrypted'] = async () => {
  location.hash = '#settings?page=security'; await wait('the page', () => $('.page[data-of=security] [data-k=on]')); set($('.page [data-k=on]'), true); act('save', $('.page')); await wait('a certificate', () => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(text('.page code'))); eq(layout(), [], 'layout'); ok((await api('GET', 'state')), 'the page still works');
};
checks['a door is locked, all doors, and free again'] = async () => {
  await view('monitor'); const door = () => $$('.door')[1]; await wait('online', () => !$('[data-act=open]', door()).disabled); act('lock', door()); await wait('locked', () => /잠김/.test(text('.badge') + door().textContent)); await wait('the status bar', () => /잠긴 문 1/.test(text('#status')));
  act('unlock', door()); await wait('free', () => !/잠김/.test(door().textContent));
  act('bar-lock'); (await wait('the menu', () => $$('.menu button')[0])).click(); await dialog('confirm'); press('confirm', 'yes'); await wait('all of them', () => $$('.door').every((d) => /잠김/.test(d.textContent)));
  act('bar-lock'); (await wait('the menu', () => $$('.menu button')[1])).click(); await wait('free', () => $$('.door').every((d) => !/잠김/.test(d.textContent)));
};
checks['a door asks for two ways'] = async () => {
  act('door-edit', $$('.door')[0]); let d = await dialog('door'); ok($('[data-k=second]', d).closest('div').hidden, 'second group shown'); set($('[data-way=face]', d), true); set($('[data-way=card]', d), true); eq(layout(d), [], 'window'); press('door', 'ok'); await gone('door');
  await view('devices'); await wait('settled', () => /보낼명령0/.test(text('.device .facts').replace(/\s/g, ''))); act('bar-tap'); d = await dialog('tap'); set($('[data-k=pin]', d), '1003'); set($('[data-k=way]', d), 'face'); press('tap', 'try'); await wait('one more', () => /다른 방법/.test(text('[data-dialog=tap] .result'))); set($('[data-k=way]', d), 'card'); press('tap', 'try'); await wait('in', () => /출입 승인/.test(text('[data-dialog=tap] .result')));
  set($('[data-k=way]', d), 'text'); ok(!$('[data-k=read]', d).closest('.field').hidden, 'nothing to type'); set($('[data-k=read]', d), 'forged'); press('tap', 'try'); await wait('refused', () => /QR/.test(text('[data-dialog=tap] .result'))); eq(layout(d), [], 'window'); press('tap', 'ok'); await gone('tap');
  await view('monitor'); act('door-edit', $$('.door')[0]); d = await dialog('door'); ok($('[data-way=face]', d).checked, 'not kept'); set($('[data-way=face]', d), false); set($('[data-way=card]', d), false); press('door', 'ok'); await gone('door');
};
checks['a guard begins and ends'] = async () => {
  await view('zones'); const g = () => $$('.zone').find((z) => /야간 경비/.test(z.textContent)); act('arm', g()); await wait('it watches', () => /경비 중/.test(text('#status'))); const sn = (await api('GET', 'devices'))[0].sn;
  await api('POST', `devices/${sn}/happen`, { what: 'input', door: 2 }); await wait('the intrusion', () => /침입 경보/.test(g().textContent) && $('#status .blaze')); await view('monitor'); await wait('the notice', () => /누군가/.test(text('.fires'))); act('to-zones'); await wait('back', () => g()); act('disarm', g()); await wait('over', () => $('[data-act=arm]', g()) && !$('#status .blaze'));
};
checks['a plan is laid out'] = async () => {
  await view('plans'); await wait('the marks', () => $$('.spot').length === 6); $$('.spot')[0].click(); await wait('what to do', () => $$('.menu button').length > 3); $('.menu').remove(); act('lay'); await wait('laying', () => $('.laying')); const mark = $$('.spot')[3]; const r = mark.getBoundingClientRect(); const go1 = (t, x, y) => $(`.spot[data-spot="3"]`).dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 1, clientX: x, clientY: y }));
  const host = $('#view'); host.setPointerCapture = () => {}; go1('pointerdown', r.left + 17, r.top + 17); go1('pointermove', r.left - 60, r.top - 40); go1('pointerup', 0, 0); $('.spot.on').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })); act('keep'); await wait('kept', () => !$('.laying'));
  const s = (await api('GET', 'plans'))[0].spots[3]; ok(s.x < 760 && s.y < 460, `not moved: ${JSON.stringify(s)}`); eq(layout(), [], 'layout');
  act('new'); const d = await dialog('plan'); set($('[data-k=name]', d), '2층'); press('plan', 'ok'); await wait('two', () => $$('[data-plan]').length === 2 && $('[data-plan].on').textContent === '2층'); act('lay'); await wait('laying', () => $('.laying')); act('put'); (await wait('the list', () => $('.menu button'))).click(); await wait('it is there', () => $$('.spot').length === 1); act('off'); await wait('gone', () => !$('.spot')); act('stop'); await wait('done', () => !$('.laying'));
  act('del'); await dialog('confirm'); press('confirm', 'yes'); await wait('one', () => !$$('[data-plan]').some((b) => b.textContent === '2층'));
};
checks['a rule is made and does its work'] = async () => {
  await view('rules'); act('new'); const d = await dialog('rule'); set($('[data-k=name]', d), '모르는 사람'); set($('[data-class=alarm]', d), false); $('summary', d).click(); set($('[data-event="27"]', d), true); eq(layout(d), [], 'window'); press('rule', 'ok'); await wait('the reason', () => /메일 주소/.test(text('[data-dialog=rule] .error'))); set($('[data-part=kind]', d), 'lock'); set($('[data-part=door]', d), $$('[data-part=door] option', d)[3].value); press('rule', 'ok'); await gone('rule'); await wait('the card', () => /모르는 사람/.test(text('.cards')));
  const [door, , third] = await api('GET', 'doors'); await api('POST', 'tap', { sn: door.sn, pin: '777', door: 1 }); await wait('it locked', async () => (await api('GET', 'doors')).find((x) => x.id === third.id).mode === 'lock'); await api('POST', 'lockdown', { on: false });
  act('toggle'); await wait('off', () => /꺼짐/.test(text('.cards'))); act('del'); await dialog('confirm'); press('confirm', 'yes'); await wait('none', () => $('.cards .empty'));
};
checks['a pass, and a lost card'] = async () => {
  await view('people'); await wait('rows', () => $$('#rows [data-row]').length > 5); $$('#rows [data-row]').find((r) => /1003/.test(r.textContent)).click(); await dialog('person'); press('person', 'pass'); let d = await dialog('pass'); await wait('the code', () => $('.pass svg path', d)); const until = text('.until'); set($('[data-k=minutes]', d), '1440'); await wait('longer', () => text('.until') !== until); eq(layout(d), [], 'window'); press('pass', 'mail'); await wait('the reason', () => /메일 주소/.test(text('[data-dialog=pass] .error'))); press('pass', 'ok'); await gone('pass');
  act('gone', $('[data-dialog=person]')); await dialog('confirm'); press('confirm', 'yes'); await wait('blocked', async () => (await api('GET', 'blocked')).length === 1); press('person', 'cancel'); await sleep(200); $('[data-dialog=unsaved] [data-b=drop]')?.click(); await gone('person');
  await wait('the list', () => $('[data-act=lost]')); act('lost'); d = await dialog('lost'); await wait('the card', () => $$('.lost [data-row]', d).length === 1); set($('[data-n=card]', d), 'x'); act('block', d); await wait('the reason', () => /숫자/.test(text('[data-dialog=lost] .error'))); act('free', d); await wait('none', () => !$('.lost [data-row]', d)); eq(layout(d), [], 'window'); press('lost', ''); await gone('lost');
};
checks['an account sees only what it was given'] = async () => {
  location.hash = '#settings?page=accounts'; await wait('page', () => $('.page[data-of=accounts] [data-act=add]')); act('add', $('.page')); const d = await dialog('account'); set($('[data-k=name]', d), 'desk'); set($('[data-k=password]', d), 'desk desk'); ok($('.rights', d).hidden, 'rights too early'); set($('[data-k=role]', d), 'custom'); for (const s of $$('[data-area]', d)) set(s, { visitors: '2', events: '1' }[s.dataset.area] ?? '0'); eq(layout(d), [], 'window'); press('account', 'ok'); await gone('account');
  act('me'); await wait('menu', () => $('.menu')); $$('.menu button').at(-1).click(); await wait('the door', () => $('#enter')); set($('[name=name]'), 'desk'); set($('[name=password]'), 'desk desk'); $('#enter button[type=submit]').click(); await wait('in', () => $('#nav'));
  eq($$('#nav [data-view]').map((b) => b.dataset.view), ['visitors', 'events', 'settings', 'help'], 'views'); await view('visitors'); ok($('[data-act=new]'), 'cannot add visits'); ok(!$('[data-act=bar-door]') && !$('[data-act=bar-lock]'), 'doors in the toolbar'); await view('events'); await wait('rows', () => $$('#rows [data-row]').length); act('bar-new'); await wait('only visits', () => $$('.menu button').length === 1); $('.menu').remove(); eq(layout(), [], 'layout');
};
