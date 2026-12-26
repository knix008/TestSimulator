checks['the server beside it answers'] = async () => { ok(window.__TAURI__, 'not the desktop program'); await setUp(); korean(); await wait('online', () => /1\/1/.test(text('.tiles'))); };
checks['window buttons and layout'] = async () => { eq($$('.window button').length, 3, 'buttons'); for (const v of ['monitor', 'people', 'events', 'cameras', 'settings']) { await view(v); await sleep(150); eq(layout(), [], v); } };
checks['pages of the guide are inside'] = async () => { await view('help'); await wait('the guide', () => $$('.reader article h2').length > 3); };
checks['another server can be chosen'] = async () => {
  await window.__TAURI__.core.invoke('choose_server', { server: 'ftp://x' }).then(() => { throw new Error('took ftp'); }, (e) => eq(e, 'bad-address', 'answer'));
  eq((await window.__TAURI__.core.invoke('choice')).server, '', 'server');
};
