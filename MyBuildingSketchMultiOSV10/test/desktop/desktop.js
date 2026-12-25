// Run inside the real desktop program (cargo xtask test --only desktop).
const app = window.__app;
const invoke = window.__TAURI__.core.invoke;
const own = window.__TAURI__.window.getCurrentWindow();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (await f()) return; await wait(50); } throw new Error(what); };
const q = (s) => document.querySelector(s);
const must = (ok, text) => { if (!ok) throw new Error(text); };
const disk = async () => JSON.parse(new TextDecoder().decode(await invoke('read_file', { path: FILE })));
const checks = {
  'the file it was started with is open': async () => {
    must(app.path === FILE, `path ${app.path}`); must(app.state.count.wall > 10, 'empty'); must(q('#doc').title === FILE, 'the title does not tell where it is');
  },
  'a building is saved and opened again': async () => {
    app.do(() => app.selected.clear()); const { ask } = await import('/src/engine.js');
    app.do(() => ask('info', { name: '바꾼 이름' })); must(!app.saved, 'not seen as changed');
    dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await until(() => app.saved, 'not saved'); must((await disk()).name === '바꾼 이름', 'the file is as before');
    app.home(); await until(() => q('#recent b'), 'no recent files'); must(q('#recent b').textContent === '집 1', q('#recent b').textContent);
    q('[data-act=recent-0]').click(); await until(() => app.view !== 'start', 'does not open'); must(app.state.name === '바꾼 이름' && app.path === FILE, 'another building');
  },
  'only chosen files are read and written': async () => {
    for (const call of [() => invoke('read_file', { path: 'C:/Windows/win.ini' }), () => invoke('save_file', new Uint8Array([1]), { headers: { path: encodeURIComponent(`${FILE}.other`) } })]) { let no = false; try { await call(); } catch { no = true; } must(no, 'a file nobody chose'); }
  },
  'window buttons stand at the end and nothing is cut off': async () => {
    const b = [...document.querySelectorAll('#title button')].map((x) => x.dataset.act).slice(-6);
    must(b.join() === 'side-left,side-bottom,side-right,win-min,win-max,win-close', b.join());
    must(['#left', '#right', '#lower'].every((p) => q(`${p} .fold-button`)), 'a panel without its fold button');
    const was = await own.innerSize();
    const { LogicalSize } = window.__TAURI__.window;
    for (const l of ['ko', 'en']) {
      if (app.s.language !== l) await app.run('language'); await wait(200);
      await own.setSize(new LogicalSize(500, 400)); await wait(400);
      must(innerWidth > 850, `the window gets ${innerWidth} wide`);
      for (const x of document.querySelectorAll('#title button, #bar .btn, #tabs button, #tools .row .btn')) { const r = x.getBoundingClientRect(); must(r.right <= innerWidth + 1, `${l}: ${x.title || x.textContent} is outside`); }
    }
    await app.run('language'); await own.setSize(was); await wait(300);
  },
  'the window is maximized and comes back': async () => {
    await app.run('win-max'); await until(() => own.isMaximized(), 'not maximized'); const w = innerWidth;
    await wait(300); must(await own.isMaximized(), 'does not stay maximized');
    await app.run('win-max'); await until(async () => !(await own.isMaximized()), 'stays maximized'); await wait(200); must(innerWidth < w, 'keeps its size');
  },
  'services are asked past the browser': async () => {
    const { http } = await import('/src/desktop.js');
    const r = await http(`${PAGE}index.html`, { method: 'GET', headers: { 'x-test': 'a' } }); must(r.ok && (await r.text()).includes('MyBuildingSketch'), 'no answer');
    const none = await http(`${PAGE}nothing`, {}); must(none.status === 404, `${none.status}`);
    let e = ''; try { await http('http://127.0.0.1:9/', {}); } catch (x) { e = String(x); } must(e.includes('cannot be reached'), e);
    const stop = new AbortController(); setTimeout(() => stop.abort(), 30); e = ''; try { await http('http://192.0.2.1/', { signal: stop.signal }); } catch (x) { e = x.name; } must(e === 'AbortError', e);
  },
  'rooms open on this computer': async () => {
    const list = await invoke('host_rooms'); must(list.at(-1).startsWith('http://127.0.0.1:'), list.join());
    const r = await fetch(`${list.at(-1)}/live/r1/open`, { method: 'POST', body: JSON.stringify({ key: 'secret', id: 'a', name: 'a', text: JSON.stringify(await disk()) }) }); must((await r.json()).rev === 1, 'no room');
    must((await invoke('host_rooms')).at(-1) === list.at(-1), 'a second server');
  },
  'closing with changes asks whether to save': async () => {
    const { ask } = await import('/src/engine.js'); app.do(() => ask('info', { name: '닫기 시험' })); must(!app.saved, 'not seen as changed');
    await app.run('win-close'); await until(() => q('[data-dialog=unsaved]'), 'does not ask'); must(q('[data-dialog=unsaved]').querySelectorAll('footer .btn').length === 3, 'not three answers'); q('[data-dialog=unsaved] [data-b=""]').click(); await wait(300); must(await own.isVisible() && !app.saved, 'closed all the same');
    await own.close(); await until(() => q('[data-dialog=unsaved]'), 'does not ask again'); q('[data-dialog=unsaved] [data-x]').click(); await wait(100); app.saved = true;
  },
  'about tells the build': async () => {
    await app.run('about'); await until(() => q('[data-dialog=about]'), 'no window'); must(/Tauri 2/.test(q('[data-dialog=about]').textContent), 'no build'); q('[data-dialog=about] [data-x]').click();
  },
};
