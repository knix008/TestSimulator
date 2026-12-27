checks['first start: admin and admin'] = async () => {
  await wait('form', () => $('#enter [name=password]'));
  set($('[name=name]'), 'admin'); set($('[name=password]'), 'something else');
  $('#enter button[type=submit]').click();
  await wait('the refusal', () => text('#enter .error')); ok(!$('#view'), 'let in with a wrong password');
  await setUp(false); korean();
  await wait('the hint for an empty station', () => text('.doors .empty'));
};
checks['examples fill the monitor'] = async () => {
  act('demo'); await wait('doors', () => $$('.door').length === 4);
  await wait('the terminal is online', () => /1\/1/.test(text('.tiles')));
  await wait('events', () => $$('.log [data-row]').length > 50);
};
checks['all views open in both languages'] = async () => {
  for (const l of [0, 1]) {
    for (const v of ['plans', 'people', 'visitors', 'access', 'zones', 'devices', 'cameras', 'events', 'attendance', 'rules', 'settings', 'help', 'monitor']) { await view(v); await sleep(120); ok(!$('#view > .empty [data-act=again]'), `${v} failed: ${text('#view')}`); if (l === 1) { const k = $$('#nav button, #view h1, #view .btn').filter((e) => /[가-힣]/.test(e.textContent) && !e.dataset.lang && !e.dataset.plan); eq(k.map((e) => e.textContent), [], `Korean left in ${v}`); } }
    act('language'); await wait('language', () => $('#view'));
  }
  korean();
};
checks['the address keeps the view'] = async () => {
  location.hash = '#events?class=denied'; await wait('filter', () => $('#view.events [data-f=class]')?.value === 'denied');
  await wait('rows', () => $$('#rows [data-row]').length); ok($$('#rows .badge').every((b) => b.textContent === '거부'), 'others than denied');
};
checks['every settings page opens'] = async () => {
  for (const p of ['look', 'accounts', 'keep', 'security', 'database', 'directory', 'mail', 'genetec', 'ai', 'audit', 'logfiles', 'about']) { location.hash = `#settings?page=${p}`; await wait(p, () => $(`.page[data-of=${p}]`)?.children.length); ok(!(p === 'audit' ? /undefined|NaN/ : /실패|undefined|NaN/).test(text('.page')), `${p}: ${text('.page')}`); eq(layout(), [], p); }
};
checks['a theme changes the colours'] = async () => {
  location.hash = '#settings?page=look'; await wait('themes', () => $('[data-theme-id=dark]')); $('[data-theme-id=dark]').click(); eq(document.documentElement.dataset.mode, 'dark', 'mode'); $('[data-theme-id=light]').click(); eq(document.documentElement.dataset.mode, 'light', 'mode');
};
checks['the own account gets another name and password'] = async () => {
  location.hash = '#settings?page=accounts'; await wait('page', () => $('.page[data-of=accounts] [data-act=change]'));
  const change = async (name, old, pw) => { act('change', $('.page')); const d = await dialog('password'); set($('[data-k=name]', d), name); set($('[data-k=old]', d), old); set($('[data-k=password]', d), pw); set($('[data-k=again]', d), pw); press('password', 'ok'); await gone('password'); await wait(name, () => text('#bar [data-act=me]') === name && new RegExp(name).test(text('.page table'))); };
  await change('boss', 'admin', 'boss password'); eq((await api('GET', 'me')).defaultPassword, false, 'still the first password'); await change('admin', 'boss password', '');
};
checks['accounts: a role can be changed'] = async () => {
  act('add', $('.page')); let d = await dialog('account'); eq($$('[data-k=role] option', d).length, 4, 'roles');
  set($('[data-k=name]', d), 'second'); set($('[data-k=password]', d), 'second second'); press('account', 'ok'); await wait('second', () => /second/.test(text('.page')));
  const role = async () => (await api('GET', 'operators')).find((o) => o.name === 'second').role; eq(await role(), 'viewer', 'role');
  const row = () => $$('.page tbody tr').find((r) => /second/.test(r.textContent));
  $('[data-act=change]', row()).click(); d = await dialog('account'); set($('[data-k=role]', d), 'admin'); press('account', 'ok'); await wait('administrator', async () => (await role()) === 'admin');
  await wait('the list', () => /관리자/.test(row()?.textContent)); $('[data-act=change]', row()).click(); d = await dialog('account'); set($('[data-k=role]', d), 'operator'); press('account', 'ok'); await wait('more rights', async () => (await role()) === 'operator'); eq(layout(), [], 'layout');
};
checks['accounts: a user sees less'] = async () => {
  location.hash = '#settings?page=accounts'; await wait('page', () => $('.page[data-of=accounts] [data-act=add]')); act('add', $('.page')); const d = await dialog('account');
  set($('[data-k=name]', d), 'guard'); set($('[data-k=password]', d), 'guard guard'); press('account', 'ok'); await wait('guard', () => /guard/.test(text('.page')));
  act('me'); await wait('menu', () => $('.menu')); $$('.menu button').at(-1).click(); await wait('the door', () => $('#enter'));
  set($('[name=name]'), 'guard'); set($('[name=password]'), 'guard guard'); $('#enter button[type=submit]').click(); await wait('in', () => $('#nav'));
  await view('people'); await wait('rows', () => $$('#rows [data-row]').length); ok(!$('[data-act=new]') && !$('[data-act=import]'), 'a viewer could add people');
  await view('devices'); ok(!$('[data-act=virtual]'), 'a viewer could add terminals'); await view('settings'); eq($$('.settings > nav button').length, 2, 'pages');
};
