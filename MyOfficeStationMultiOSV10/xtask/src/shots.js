const shots = {};
const ko = LANG === 'ko'; const T = (k, e) => (ko ? k : e);
const close = async (id) => { $(`[data-dialog="${id}"] [data-x]`).click(); await gone(id); };
const page = async (p, ready) => { location.hash = `#settings?page=${p}`; await wait(p, () => $(`.page[data-of=${p}]`)?.children.length && (!ready || $(ready))); };
const quiet = () => { const n = $('#notice'); if (n) n.className = ''; };
let sn;
shots.start = async () => { await wait('form', () => $('#enter')); if ((document.documentElement.lang === 'ko') !== ko) { act('language'); await sleep(300); } window.__app.setLook({ theme: 'light' }); };
shots.empty = async () => { await setUp(false); await wait('hint', () => $('.doors .empty')); };
shots.monitor = async () => {
  act('demo'); await wait('doors', () => $$('.door').length === 4); await wait('online', async () => { const [d] = await api('GET', 'devices'); sn = d.sn; return d.online && !d.waiting; });
  await api('POST', 'cameras', { name: T('로비 카메라', 'Lobby camera'), address: CAMERA, login: 'admin', password: 'camera' }); const [cam] = await api('GET', 'cameras'); const [door] = await api('GET', 'doors'); await api('PUT', `doors/${door.id}`, { ...door, camera: cam.id });
  for (const [pin, d] of [['1001', 1], ['1003', 2], ['1005', 1], ['1006', 3], ['1002', 3], ['1004', 1], ['999999999', 1], ['1001', 3]]) { await api('POST', 'tap', { sn, pin, door: d }); await sleep(250); }
  await sleep(2600); quiet();
};
shots.people = async () => { await view('people'); await wait('rows', () => $$('#rows [data-row]').length === 8); };
shots.person = async () => { $$('#rows [data-row]')[1].click(); await dialog('person'); };
shots.access = async () => { await close('person'); await view('access'); await wait('groups', () => $('.item')); };
shots.schedule = async () => { act('time-new'); const d = await dialog('schedule'); set($('[data-k=name]', d), T('야간 근무', 'Night shift')); };
shots.devices = async () => { await close('schedule').catch(() => {}); const u = $('[data-dialog=unsaved] [data-b=drop]'); if (u) u.click(); await wait('closed', () => !$('.shade')); await view('devices'); await wait('cards', () => $('.device')); };
shots.connect = async () => { act('how'); const d = await dialog('how'); $$('code', d)[0].textContent = '192.168.0.10'; for (const c of $$('li:nth-child(2) code', d).slice(1)) c.remove(); $('li:nth-child(2)', d).lastChild.nodeType === 3 && ($('li:nth-child(2)', d).innerHTML = $('li:nth-child(2)', d).innerHTML.replace(/<\/code>.*$/, '</code>')); $('li:nth-child(3) code', d).textContent = '8718'; };
shots.tap = async () => { press('how', 'ok'); await gone('how'); act('tap'); const d = await dialog('tap'); set($('[data-k=pin]', d), '1002'); press('tap', 'try'); await wait('answer', () => $('.result .badge', d)); };
shots.cameras = async () => { press('tap', 'ok'); await gone('tap'); await view('cameras'); await wait('picture', () => $('.cam img')?.naturalWidth); };
shots.camera = async () => { act('new'); await dialog('camera-edit'); };
shots.events = async () => { await close('camera-edit'); location.hash = '#events?class=denied'; await wait('rows', () => $('#view.events [data-row]')); };
shots.event = async () => { location.hash = '#events?picture=1'; await wait('rows', () => $('[data-f=picture]')?.checked && $('#rows [data-row]')); $('#rows [data-row]').click(); const d = await dialog('event'); await wait('picture', () => $('.faces img', d)); };
shots.days = async () => { press('event', 'ok'); await gone('event'); location.hash = '#events?tab=days'; await wait('rows', () => $('[data-days=true].on') && $('#rows [data-row]')); };
shots.chat = async () => {
  await view('monitor'); if ($('#chat').hidden) act('chat');
  const ask = async (q) => { const n = $$('.answer:not(.wait)').length; set($('#chat textarea'), q); $('#chat form button').click(); await wait(q, () => $$('.answer:not(.wait)').length > n); };
  await ask(T('최근 14일간 문별 출입 횟수', 'Entries per door in the last 14 days')); await ask(T('개발팀 직원 목록', 'People of Development'));
};
shots.look = async () => { act('chat'); await page('look'); };
shots.accounts = async () => { for (const [name, role] of [['manager', 'admin'], ['reception', 'operator'], ['guard', 'viewer']]) await api('POST', 'operators', { name, password: 'Example-1', role }); await page('accounts', '#rows, [data-act=add]'); await wait('accounts', () => $$('[data-act=change]').length === 4); };
shots.account = async () => { act('add'); const d = await dialog('account'); set($('[data-k=name]', d), 'guard2'); };
shots.database = async () => { $('[data-dialog=account] [data-x]').click(); await sleep(300); $('[data-dialog=unsaved] [data-b=drop]')?.click(); await wait('closed', () => !$('.shade')); await page('database'); };
shots.genetec = async () => { await page('genetec'); };
shots.ai = async () => { await page('ai', '[data-k=kind]'); set($('[data-k=kind]'), 'local'); };
shots.dark = async () => { await view('monitor'); await page('look'); $('[data-theme-id=dark]').click(); await view('monitor'); await wait('doors', () => $('.door')); };
