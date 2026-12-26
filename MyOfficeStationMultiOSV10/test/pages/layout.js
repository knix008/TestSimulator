// In every width the window can have: nothing sticks out, nothing is cut, rows are straight.
checks['every view, both languages'] = async () => {
  await setUp(); korean(); await api('POST', 'cameras', { name: 'Lobby', address: CAMERA, login: 'admin', password: 'camera' }); const bad = [];
  for (const l of ['ko', 'en']) { for (const v of ['monitor', 'people', 'access', 'devices', 'cameras', 'events', 'settings', 'help']) { await view(v); await sleep(150); for (const b of layout()) bad.push(`${l} ${v}: ${b}`); if ($('#view').scrollWidth > $('#view').clientWidth + 1) bad.push(`${l} ${v} is too wide`); } act('language'); await wait('', () => $('#view h1')); }
  eq(bad, [], 'layout');
};
checks['with the chat open'] = async () => { korean(); act('chat'); const bad = []; for (const v of ['monitor', 'people', 'events', 'devices']) { await view(v); await sleep(150); for (const b of layout()) bad.push(`${v}: ${b}`); } act('chat'); eq(bad, [], 'layout'); };
