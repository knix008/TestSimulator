// Run inside the real desktop program (cargo xtask test --only desktop), on the land of serve.rs.
const app = window.__app;
const invoke = window.__TAURI__.core.invoke;
const own = window.__TAURI__.window.getCurrentWindow();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 300; i++) { if (await f()) return; await wait(50); } throw new Error(what); };
const q = (s) => document.querySelector(s);
const must = (ok, text) => { if (!ok) throw new Error(text); };
const disk = async () => JSON.parse(new TextDecoder().decode(new Uint8Array(await invoke('read_file', { path: FILE }))));
const checks = {
  'the file it was started with is open and made': async () => { must(app.path === FILE, `path ${app.path}`); must(q('#doc').title === FILE, 'the title does not tell where it is'); await until(() => !app.stale && !app.making, 'no land'); must(app.scene.land.max > 400, `${app.scene.land.max} m`); },
  'a map is saved and opened again': async () => {
    app.change((d) => { d.name = '바꾼 이름'; }); must(!app.saved, 'not seen as changed');
    dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
    await until(() => app.saved, 'not saved'); must((await disk()).name === '바꾼 이름', 'the file is as before');
    app.home(); await until(() => q('[data-act=recent-0]'), 'no recent files'); q('[data-act=recent-0]').click(); await until(() => app.view !== 'start', 'does not open'); must(app.doc.name === '바꾼 이름' && app.path === FILE, 'another map');
  },
  'only chosen files are read and written': async () => {
    for (const call of [() => invoke('read_file', { path: 'C:/Windows/win.ini' }), () => invoke('save_file', new Uint8Array([1]), { headers: { path: encodeURIComponent(`${FILE}.other`) } })]) { let no = false; try { await call(); } catch { no = true; } must(no, 'a file nobody chose'); }
  },
  'tiles are fetched past the browser and kept': async () => {
    const url = `${PAGE}fake/map/10/5/5`; const a = new Uint8Array(await invoke('fetch_bytes', { url, keep: true })); must(a[1] === 80 && a.length > 500, 'no picture'); await wait(200); const i = await invoke('store_info'); must(i.files > 0 && i.bytes >= a.length, JSON.stringify(i)); const b = new Uint8Array(await invoke('fetch_bytes', { url, keep: true })); must(b.length === a.length, 'another answer');
    let e = ''; try { await invoke('fetch_bytes', { url: `${PAGE}nothing`, keep: true }); } catch (x) { e = String(x); } must(/404/.test(e), e);
    for (const bad of ['file:///C:/Windows/win.ini', 'ftp://a/b']) { e = ''; try { await invoke('fetch_bytes', { url: bad, keep: false }); } catch (x) { e = String(x); } must(e, `${bad} was fetched`); }
    await invoke('store_clear'); must((await invoke('store_info')).files === 0, 'not empty');
  },
  'only web addresses are handed to the browser': async () => { for (const url of ['file:///C:/Windows', 'calc.exe', 'https://a b', 'javascript:alert(1)']) { let no = false; try { await invoke('open_link', { url }); } catch { no = true; } must(no, url); } },
  'window buttons stand at the end and nothing is cut off': async () => {
    await until(() => !app.stale, 'no land'); const b = [...document.querySelectorAll('#title button')].map((x) => x.dataset.act).slice(-6);
    must(b.join() === 'side-left,side-bottom,side-right,win-min,win-max,win-close', b.join());
    const was = (await own.innerSize()).toLogical(await own.scaleFactor()); const { LogicalSize } = window.__TAURI__.window;
    for (const l of ['ko', 'en']) { if (app.s.language !== l) await app.run('language'); await wait(200); await own.setSize(new LogicalSize(500, 400)); await wait(400); must(innerWidth > 850, `the window gets ${innerWidth} wide`); for (const x of document.querySelectorAll('#title button, #bar .btn')) { const r = x.getBoundingClientRect(); must(r.right <= innerWidth + 1, `${l}: ${x.title || x.textContent} is outside at ${innerWidth}`); } }
    if (app.s.language !== 'ko') await app.run('language'); await own.setSize(new LogicalSize(was.width, was.height)); await wait(300);
  },
  'the window is maximized and comes back': async () => {
    await app.run('win-max'); await until(() => own.isMaximized(), 'not maximized'); const w = innerWidth; await wait(300); must(await own.isMaximized(), 'does not stay maximized');
    await app.run('win-max'); await until(async () => !(await own.isMaximized()), 'stays maximized'); await wait(300); must(innerWidth < w, 'keeps its size');
  },
  'an AI service is asked outside the browser': async () => {
    const a = await import('/src/desktop.js'); const r = await a.http(`${PAGE}/fake/search`, { headers: { 'x-test': '1' } }); must(r.ok && r.status === 200 && (await r.text()).includes('시험산'), `${r.status}`); const no = await a.http(`${PAGE}/nothing`, { method: 'POST', headers: {}, body: '{}' }); must(no.status === 404 && !no.ok, `${no.status}`);
  },
  'settings show the kept tiles': async () => { app.run('settings-store'); await until(() => /MB/.test(q('[data-dialog=settings]')?.textContent ?? ''), 'no size'); q('[data-dialog=settings] [data-x]').click(); await wait(50); },
  'closing with changes asks whether to save': async () => {
    app.change((d) => { d.name = '닫기 시험'; }); await app.run('win-close'); await until(() => q('[data-dialog=unsaved]'), 'does not ask'); must(q('[data-dialog=unsaved]').querySelectorAll('footer .btn').length === 3, 'not three answers'); q('[data-dialog=unsaved] [data-x]').click(); await wait(300); must(await own.isVisible() && !app.saved, 'closed all the same'); app.saved = true;
  },
  'about tells the build': async () => { await app.run('about'); await until(() => q('[data-dialog=about]'), 'no window'); must(/Tauri 2/.test(q('[data-dialog=about]').textContent), 'no build'); q('[data-dialog=about] [data-x]').click(); },
};
