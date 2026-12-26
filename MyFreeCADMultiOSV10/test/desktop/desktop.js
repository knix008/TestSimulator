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
      for (const x of document.querySelectorAll('#title button, #bar .btn, #tabs button, #tools .row .btn')) { const r = x.getBoundingClientRect(); must(r.right <= innerWidth + 1, `${l}: ${x.title || x.textContent} is outside`); }
    }
    await app.run('language'); await own.setSize(was); await wait(300);
  },
  'the window is maximized and comes back': async () => {
    await app.run('win-max'); await until(() => own.isMaximized(), 'not maximized'); const w = innerWidth; await wait(300); must(await own.isMaximized(), 'does not stay maximized');
    await app.run('win-max'); await until(async () => !(await own.isMaximized()), 'stays maximized'); await wait(200); must(innerWidth < w, 'keeps its size');
  },
  'it tells its version and how it was built': async () => { const i = await invoke('app_info'); must(i.version === app.version && i.rustc.startsWith('rustc'), JSON.stringify(i)); await app.run('about').catch(() => {}); await until(() => q('[data-dialog=about]'), 'no window'); must(q('[data-dialog=about]').textContent.includes('Tauri'), 'no Tauri version'); q('.dialog [data-x]').click(); await wait(40); },
};
