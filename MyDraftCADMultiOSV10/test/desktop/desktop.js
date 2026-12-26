// Run inside the real desktop program (cargo xtask test --only desktop).
const app = window.__app;
const invoke = window.__TAURI__.core.invoke;
const own = window.__TAURI__.window.getCurrentWindow();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (await f()) return; await wait(50); } throw new Error(what); };
const q = (s) => document.querySelector(s);
const must = (ok, text) => { if (!ok) throw new Error(text); };
const { ask } = await import('/src/engine.js');
const disk = async () => JSON.parse(new TextDecoder().decode(await invoke('read_file', { path: FILE })));
const path = () => app.paths.get(app.state.tab);
const checks = {
  'the file it was started with is open': async () => { must(path() === FILE, `path ${path()}`); must(app.state.count > 40, `${app.state.count} entities`); must(app.view === 'draw', app.view); },
  'a drawing is saved and opened again': async () => {
    const n = app.state.count; app.do(() => ask('script', { text: 'circle; 0,0; 5\nk' })); must(app.state.changed, 'not seen as changed'); dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true })); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await until(() => !app.state.changed, 'not saved'); must((await disk()).entities.length === n + 1, 'the file is as before');
    await app.close(app.state.tab); app.home(); await until(() => q('[data-act=recent-0]'), 'no recent files'); must(q('[data-card=recent]').textContent.includes('도면 1'), q('[data-card=recent]').textContent);
    q('[data-act=recent-0]').click(); await until(() => app.view !== 'start', 'does not open'); must(app.state.count === n + 1 && path() === FILE, `another drawing: ${path()}`);
  },
  'only chosen files are read and written': async () => {
    for (const call of [() => invoke('read_file', { path: 'C:/Windows/win.ini' }), () => invoke('save_file', new Uint8Array([1]), { headers: { path: encodeURIComponent(`${FILE}.other`) } })]) { let no = false; try { await call(); } catch { no = true; } must(no, 'a file nobody chose'); }
  },
  'window buttons stand at the end and nothing is cut off': async () => {
    const b = [...document.querySelectorAll('#title button')].filter((x) => x.offsetWidth).map((x) => x.dataset.act).slice(-6); must(b.join() === 'side-left,side-bottom,side-right,win-min,win-max,win-close', b.join());
    const was = await own.innerSize(); const { LogicalSize } = window.__TAURI__.window;
    for (const l of ['ko', 'en']) {
      if (app.s.language !== l) await app.run('language'); await wait(200); await own.setSize(new LogicalSize(500, 400)); await wait(400); must(innerWidth > 850, `the window gets ${innerWidth} wide`);
      for (const x of document.querySelectorAll('#title button, #bar .btn, #left .btn, #left header button, #right .btn')) { const r = x.getBoundingClientRect(); must(r.right <= innerWidth + 1, `${l}: ${x.title || x.textContent} is outside`); }
    }
    await app.run('language'); await own.setSize(was); await wait(300);
  },
  'the window is maximized and comes back': async () => {
    await app.run('win-max'); await until(() => own.isMaximized(), 'not maximized'); const w = innerWidth; await wait(300); must(await own.isMaximized(), 'does not stay maximized');
    await app.run('win-max'); await until(async () => !(await own.isMaximized()), 'stays maximized'); await wait(200); must(innerWidth < w, 'keeps its size');
  },
  'a model is opened, changed and saved': async () => {
    const m = app.solid; const slow = async (f, what) => { for (let i = 0; i < 600; i++) { if (await f()) return; await wait(50); } throw new Error(what); };
    const d = m.docs.find((x) => x.path === MODEL); must(d, `the model it was started with is not there: ${m.docs.map((x) => x.path)}`); await m.go(d.id); await slow(() => m.state && !m.engine.busy, 'still reading'); must(m.state.bodies.length === 1 && m.state.features.length === 1, `${m.state.bodies.length} bodies`);
    const was = (await invoke('read_file', { path: MODEL })).byteLength; await m.act('solid.cylinder', { diameter: 10, height: 30, operation: 'join' }); must(m.state.changed && m.state.features.length === 2, 'not changed'); await app.run('save'); await slow(() => !m.state.changed, 'not saved'); const now = await invoke('read_file', { path: MODEL }); must(now.byteLength !== was, 'the file is as before');
    await m.close(d.id, true); await m.open('again.sc', btoa(Array.from(new Uint8Array(now), (c) => String.fromCharCode(c)).join('')), null); must(m.state.features.length === 2, 'the change is not in the file'); await m.close(m.now.id, true);
  },
  'a mechanism plays in the window': async () => {
    const m = app.solid; await app.run('start3-crank'); for (let i = 0; i < 600 && !m.player.on; i++) await wait(50); must(m.player.on, 'does not play'); const at = m.player.at; let n = 0; const end = performance.now() + 1000; while (performance.now() < end) { await new Promise(requestAnimationFrame); n++; } must(m.player.at !== at, 'stands still'); must(n > 15, `only ${n} pictures in a second`);
    m.view.paintNow(); const g = m.view.gl; const px = new Uint8Array(4 * 100 * 100); g.readPixels((g.drawingBufferWidth - 100) / 2, (g.drawingBufferHeight - 100) / 2, 100, 100, g.RGBA, g.UNSIGNED_BYTE, px); must(new Set(new Uint32Array(px.buffer)).size > 3, 'nothing is drawn'); m.state.changed = false; await m.close(m.now.id, true);
  },
  'an AI is asked through the program, which keeps its key': async () => {
    await app.run('settings-ai'); await until(() => q('[data-ai-add=server]'), 'no services'); q('[data-ai-add=server]').click(); await wait(60);
    const put = (k, v) => { const i = q(`[data-ai=${k}]`); i.value = v; for (const e of ['input', 'change']) i.dispatchEvent(new Event(e, { bubbles: true })); }; put('url', AI); put('key', 'wrong'); q('.ai-test').click(); await until(() => q('.result.bad'), 'a wrong key is good enough');
    put('key', 'kept-secret'); q('.ai-test').click(); await until(() => q('.result.good'), 'no connection'); q('.dialog [data-b=ok]').click(); await until(() => !q('.dialog'), 'does not close');
    const m = app.s.models[0]; must(m.kept && !m.key && m.model === 'made-up' && !JSON.stringify(localStorage).includes('kept-secret'), JSON.stringify(m));
    await app.run('new'); await app.run('ai'); const i = q('#wish'); i.value = '원'; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await until(() => q('#talk .did'), 'nothing is drawn'); must(app.state.count === 1 && q('#talk').textContent.includes('원입니다.'), q('#talk').textContent);
    await app.run('undo'); await app.run('settings-ai'); await until(() => q('.ai-drop'), 'no model'); q('.ai-drop').click(); await wait(40); q('.dialog [data-b=ok]').click(); await until(() => !q('.dialog'), 'does not close'); app.lowerTab('command');
    const r = await invoke('ai_ask', { question: { model: m.id, key: null, op: 'x', url: `${AI}/models`, headers: [['authorization', 'Bearer {{key}}']], body: null, stream: false }, lines: new window.__TAURI__.core.Channel() }); must(r.status === 401, 'the key is still kept'); const c = app.close(app.state.tab); await wait(80); q('.dialog [data-b=drop]')?.click(); await c; app.home();
  },
  'it tells its version and how it was built': async () => { const i = await invoke('app_info'); must(i.version === app.version && i.rustc.startsWith('rustc'), JSON.stringify(i)); await app.run('about').catch(() => {}); await until(() => q('[data-dialog=about]'), 'no window'); must(q('[data-dialog=about]').textContent.includes('Tauri'), 'no Tauri version'); q('.dialog [data-x]').click(); await wait(40); },
};
