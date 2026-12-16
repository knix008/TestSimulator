// The browser access (`MyXWindows --web`): signing in, and X windows on the page in a headless browser.
// And X windows as windows of the system that hold a page (Linux, macOS), tried here with WebView2.
import { alignmentProblems } from './align.mjs';
import { sleep, startApp, startWeb, xProgram } from './app.mjs';
import { attach, launchBrowser, suite } from './cdp.mjs';

const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };
const eq = (a, b, what) => assert(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const web = await startWeb([], { MYX_WEB_PASSWORD: 'open sesame' });
const browser = await launchBrowser();
try {
  await s.test('--web prints the address and says who may use it', () => assert(web.address && web.out().includes('Whoever has this address'), web.out()));

  await s.test('without signing in nothing but the sign-in page is given', async () => {
    const get = (path, headers = {}) => fetch(web.origin + path, { headers, redirect: 'manual' }).then(async (r) => [r.status, (await r.text()).includes('type="password"')]);
    eq(await get('/'), [200, true], 'the page');
    for (const path of ['/src/app.js', '/ws', '/buildinfo.js', '/xwindow.html']) eq((await get(path))[0], 401, path);
    eq((await get('/', { Origin: 'http://evil.example' }))[0], 403, 'another page asking');
    eq((await get('/?key=0000'))[1], true, 'a wrong key');
  });

  const page = await browser.page();
  await page.size(1400, 900);
  const api = (command, args = {}) => page.eval((c, a) => globalThis.__myx.call(c, a), command, args);
  const wins = () => page.eval(() => [...document.querySelectorAll('.xw')].map((e) => { const r = e.getBoundingClientRect(); return { title: e.querySelector('.xw-title span')?.textContent ?? '', active: e.classList.contains('active'), hidden: e.hidden, at: [r.x, r.y, r.width, r.height].map(Math.round) }; }));
  const active = async () => (await wins()).find((w) => w.active);
  const box = (q) => page.eval((x) => { const r = document.querySelector(x).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; }, q);
  const drag = async (x, y, dx, dy) => {
    const mouse = (type, px, py, buttons) => page.send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', buttons, clickCount: 1 });
    await mouse('mouseMoved', x, y, 0);
    await mouse('mousePressed', x, y, 1);
    for (let i = 1; i <= 5; i += 1) { await mouse('mouseMoved', x + (dx * i) / 5, y + (dy * i) / 5, 1); await sleep(30); }
    await mouse('mouseReleased', x + dx, y + dy, 0);
    await sleep(300);
  };

  await s.test('signing in with the password in the browser: the same pages as in the program', async () => {
    await page.goto(`${web.origin}/`);
    const enter = (p) => page.eval((v) => { document.querySelector('input').value = v; document.querySelector('form').requestSubmit(); }, p);
    await enter('wrong');
    await page.waitFor(() => document.querySelector('output')?.textContent, { message: 'a wrong password is not answered' });
    await enter('open sesame');
    await page.waitFor(() => document.documentElement.classList.contains('ready'), { message: 'the pages do not open' });
    assert((await api('status')).running, 'its X server does not run');
    eq(await page.eval(() => document.querySelector('.window-controls')), null, 'window buttons in a browser');
  });

  await s.test('matters of the computer itself cannot be changed from a browser', async () => {
    for (const command of ['setAutostart', 'webAddress']) assert((await api(command, { enabled: true }).catch((e) => e.message)).includes('notHere'), command);
  });

  await s.test('a program opens as a window on the page, with its picture, and is on the bar', async () => {
    await api('openApp', { id: 'calc', language: 'en' });
    await page.waitFor(() => document.querySelector('.xw.framed canvas'), { message: 'no window' });
    await sleep(500);
    const w = await active();
    eq([w.title, w.at[2]], ['Calculator', 260], 'the window');
    const colours = await page.eval(() => { const c = document.querySelector('.xw canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return new Set(new Uint32Array(d.buffer)).size; });
    assert(colours > 10, `only ${colours} colours: it is not drawn`);
    eq(await page.eval(() => [...document.querySelectorAll('#xw-bar button')].map((b) => b.innerText)), ['MyXWindows', 'Calculator'], 'the bar');
    const bad = await page.eval(`(${alignmentProblems})('#xw-bar, .xw-title')`);
    assert(!bad.length, bad.join('\n'));
  });

  await s.test('moved by its title, sized by its corner, maximized and back', async () => {
    const from = (await active()).at;
    await drag(from[0] + 60, from[1] + 15, 200, 80);
    const moved = (await active()).at;
    eq([moved[0] - from[0], moved[1] - from[1]], [200, 80], 'moved by');
    await api('openApp', { id: 'clock', language: 'en' });
    await page.waitFor(() => [...document.querySelectorAll('.xw')].some((e) => e.innerText.includes('Clock')), { message: 'no clock' });
    await sleep(300);
    const a = (await active()).at;
    await drag(a[0] + a[2] + 3, a[1] + a[3] + 3, 123, 77);
    const b = (await active()).at;
    assert(b[2] - a[2] > 100 && b[3] - a[3] > 60, `${a} → ${b}`);
    await page.clickOn('.xw.active [data-xw="max"]');
    await sleep(300);
    eq((await active()).at.slice(0, 3), [0, 0, 1400], 'maximized');
    await page.clickOn('.xw.active [data-xw="max"]');
    await sleep(300);
    eq((await active()).at, b, 'back');
  });

  await s.test('put down to the bar and brought back; closing ends the program', async () => {
    await page.clickOn('.xw.active [data-xw="min"]');
    await sleep(200);
    eq((await wins()).filter((w) => w.hidden).map((w) => w.title), ['Clock'], 'put down');
    await page.clickOn('#xw-bar button:last-child');
    await sleep(200);
    eq([(await active()).title, (await active()).hidden], ['Clock', false], 'brought back');
    await page.clickOn('.xw.active [data-xw="close"]');
    await page.waitFor(() => document.querySelectorAll('.xw').length === 1, { message: 'not closed' });
  });

  await s.test('mouse and keys reach the program: the calculator adds', async () => {
    await page.eval(() => document.querySelector('#xw-bar button:last-child').click());
    const [x, y, w, h] = await box('.xw canvas');
    const shown = () => page.eval(() => { const c = document.querySelector('.xw canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, 90).data; let n = 0; for (let i = 0; i < d.length; i += 4) n = (n * 31 + d[i]) | 0; return n; });
    const before = await shown();
    await page.click(x + w / 8, y + h * 0.48); // 7
    await sleep(250);
    const clicked = await shown();
    assert(clicked !== before, 'a click changes nothing');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Digit8', key: '8', text: '8', windowsVirtualKeyCode: 56 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Digit8', key: '8', windowsVirtualKeyCode: 56 });
    await sleep(250);
    assert(await shown() !== clicked, 'a key changes nothing');
  });

  await s.test('every X window is there again after the page is loaded anew', async () => {
    await page.goto(`${web.origin}/`);
    await page.waitFor(() => document.querySelector('.xw canvas'), { message: 'the window is gone' });
    eq((await wins()).map((w) => w.title), ['Calculator'], 'the windows');
  });

  await s.test('eyes follow the mouse also beside their window', async () => {
    await api('openApp', { id: 'eyes', language: 'en' });
    await page.waitFor(() => [...document.querySelectorAll('.xw')].some((w) => w.innerText.includes('Eyes')), { message: 'no eyes' });
    const look = () => page.eval(() => { const c = [...document.querySelectorAll('.xw')].find((w) => w.innerText.includes('Eyes')).querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let [x, n] = [0, 0]; for (let i = 0; i < d.length; i += 4) if (d[i] === 0x2a && d[i + 2] === 0xd7) { x += (i / 4) % c.width; n += 1; } return x / n; });
    const at = async (x, y) => { for (const d of [9, 0]) { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + d, y }); await sleep(120); } await sleep(300); return look(); };
    const [left, right] = [await at(5, 400), await at(1380, 400)];
    assert(right > left + 20, `the pupils are at ${left} and ${right}`);
  });

  await s.test('signing out closes the way in', async () => {
    assert(!page.errors.length, page.errors.join('\n'));
    await page.goto(`${web.origin}/logout`);
    await page.waitFor(() => document.querySelector('input[type="password"]'), { message: 'still inside' });
  });
} finally {
  await browser.close();
  await web.stop();
}

// ───────────────────────── X windows as web views

const app = await startApp({ display: 64 }, { MYX_QUIET: 'app', MYX_WEBVIEW_WINDOWS: '1', MYX_NO_WSL: '1' });
try {
  const size = (p) => p.eval(() => { const c = document.querySelector('canvas'); return c && [c.width, c.height, Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)]; });

  await s.test('X windows in windows with a page (as on Linux and macOS): title, size, picture, closing', async () => {
    const { port } = await app.api('status');
    const program = await xProgram(port, { name: 'sketch' });
    // Two windows are kept ready for menus: this is the third.
    const view = await attach(app.debug, (t) => t.url.endsWith('s=3'));
    await view.waitFor(() => document.querySelector('canvas'));
    await sleep(700);
    eq(await size(view), [300, 200, 300, 200], 'the content');
    view.close();
    program.end();
    await app.page.waitFor(() => !globalThis.__myx.state.clients.length);
    await sleep(500);
    const left = (await (await fetch(`http://127.0.0.1:${app.debug}/json`)).json()).filter((t) => t.url.endsWith('s=3'));
    eq(left.length, 0, 'windows left');
  });

  await s.test('such a window takes the mouse and shows what the program draws', async () => {
    await app.api('openApp', { id: 'calc', language: 'en' });
    const view = await attach(app.debug, (t) => t.title === 'Calculator');
    await view.waitFor(() => document.querySelector('canvas'));
    await sleep(700);
    const shown = () => view.eval(() => { const c = document.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, 90).data; let n = 0; for (let i = 0; i < d.length; i += 4) n = (n * 31 + d[i]) | 0; return n; });
    const before = await shown();
    const [w, h] = await size(view);
    const r = await view.eval(() => devicePixelRatio);
    await view.click(w / 8 / r, (h * 0.48) / r);
    await sleep(400);
    assert(await shown() !== before, 'a click changes nothing');
    // The program wears the theme, and changes with it while it runs.
    const corner = () => view.eval(() => '#' + [...document.querySelector('canvas').getContext('2d').getImageData(1, 1, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join(''));
    const ground = () => app.page.eval(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
    const first = await ground();
    eq(await corner(), first, 'the first theme');
    for (let i = 0; i < 20 && await ground() === first; i += 1) { await app.run('theme'); await sleep(150); }
    await sleep(700);
    eq(await corner(), await ground(), 'the next theme');
    assert(!view.errors.length, view.errors.join('\n'));
    view.close();
  });
} finally {
  app.page.close();
  await app.stop();
}
process.exit(s.failed ? 1 : 0);
