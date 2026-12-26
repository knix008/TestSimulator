// In every width the window can have: nothing sticks out, nothing is cut, rows are straight.
checks['every view, both languages'] = async () => {
  await setUp(); korean(); await api('POST', 'cameras', { name: 'Lobby', address: CAMERA, login: 'admin', password: 'camera' }); const bad = [];
  for (const l of ['ko', 'en']) { for (const v of ['monitor', 'plans', 'people', 'visitors', 'access', 'zones', 'devices', 'cameras', 'events', 'attendance', 'rules', 'settings', 'help']) { await view(v); await sleep(150); for (const b of layout()) bad.push(`${l} ${v}: ${b}`); if ($('#view').scrollWidth > $('#view').clientWidth + 1) bad.push(`${l} ${v} is too wide`); } act('language'); await wait('', () => $('#view h1')); }
  korean();
  for (const v of ['sums', 'rules']) { location.hash = `#attendance?tab=${v}`; await sleep(250); for (const b of layout()) bad.push(`attendance ${v}: ${b}`); }
  location.hash = '#cameras?tab=films'; await sleep(250); for (const b of layout()) bad.push(`recordings: ${b}`);
  eq(bad, [], 'layout');
};
checks['the windows of zones, visitors and shifts'] = async () => {
  const bad = []; const look = async (id) => { const d = await dialog(id); await sleep(80); for (const b of layout(d)) bad.push(`${id}: ${b}`); return d; };
  await view('zones');
  for (let i = 0; i < 5; i++) { act('new'); (await wait('the kinds', () => $$('.menu button')[i])).click(); await look('zone'); press('zone', 'cancel'); await gone('zone'); }
  await view('visitors'); act('new'); await look('visitor'); press('visitor', ''); await gone('visitor');
  location.hash = '#attendance?tab=rules'; (await wait('the rules', () => $('[data-act=shift-new]'))).click(); await look('shift'); press('shift', ''); await gone('shift'); act('holidays'); await look('holidays'); press('holidays', ''); await gone('holidays'); act('leave'); await look('leave'); $('[data-dialog=leave] [data-b]').click(); await gone('leave');
  await view('devices'); act('happen'); await look('happen'); press('happen', 'ok'); await gone('happen');
  await view('access'); act('group-new'); await look('group'); $('[data-dialog=group] [data-b]').click(); await gone('group');
  eq(bad, [], 'windows');
};
checks['with the chat open'] = async () => { korean(); act('chat'); const bad = []; for (const v of ['monitor', 'people', 'events', 'devices']) { await view(v); await sleep(150); for (const b of layout()) bad.push(`${v}: ${b}`); } act('chat'); eq(bad, [], 'layout'); };
