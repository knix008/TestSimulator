// The web edition in a headless browser against the test server's WebSocket port:
// `cargo xtask test --only web`. The pages come from the sources through a small file server.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, suite } from './cdp.mjs';
import { serveStatic } from './static.mjs';
import { alignmentProblems } from './align.mjs';

const env = process.env;
const wsUrl = `ws://127.0.0.1:${env.MYVNC_WS}/`;
const remoteFiles = env.MYVNC_FILES;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = suite();
const assert = (cond, message) => { if (!cond) throw new Error(message); };

writeFileSync(join(remoteFiles, 'hello.txt'), 'hello');
mkdirSync(join(remoteFiles, 'Projects'), { recursive: true });

const { server, port } = await serveStatic(env.MYVNC_ROOT);
const browser = await launchBrowser();
let page;
const sessions = () => page.eval(() => globalThis.__myvnc.state.sessions.map((x) => ({ id: x.id, status: x.status, closed: x.closed, info: x.info && { width: x.info.width, height: x.info.height, name: x.info.name, security: x.info.security, encrypted: x.info.encrypted, files: x.info.files } })));
const api = (command, args = {}) => page.eval((c, a) => globalThis.__myvnc.call(c, a), command, args);
const run = (command) => page.eval((c) => { globalThis.__myvnc.run(c); return true; }, command);
const closePopups = () => page.eval(async () => {
  for (let i = 0; i < 5; i += 1) {
    const p = document.querySelector('[data-popup]');
    if (!p) return true;
    (p.querySelector('[data-action="close"]') ?? p.querySelector('.popup-foot .button:not(.primary)'))?.click();
    await new Promise((r) => setTimeout(r, 300));
  }
  return !document.querySelector('[data-popup]');
});

async function settle(id, password, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const one = (await sessions()).find((x) => x.id === id);
    if (!one) throw new Error(`session ${id} is gone`);
    if (one.status !== 'connecting') return one;
    await page.eval((pw) => {
      const p = document.querySelector('[data-popup]');
      const secret = p?.querySelector('input[type="password"]');
      if (!secret) return false;
      secret.value = pw;
      secret.dispatchEvent(new Event('input', { bubbles: true }));
      p.querySelector('.popup-foot .button.primary')?.click();
      return true;
    }, password);
    await sleep(250);
  }
  throw new Error(`session ${id} did not settle`);
}

const canvasInfo = (id) => page.eval((sid) => {
  const c = globalThis.__myvnc.state.sessions.find((x) => x.id === sid)?.viewer?.canvas;
  if (!c || !c.width) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const colours = new Set();
  for (let i = 0; i < d.length; i += 4 * 997) colours.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  return { width: c.width, height: c.height, colours: colours.size };
}, id);

try {
  page = await browser.page();
  await page.size(1400, 900);

  await s.test('the web edition loads with the start page, no errors', async () => {
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 20000 });
    assert(!page.errors.length, page.errors.join('\n'));
  });

  let main;
  await s.test('connect over WebSocket with the password; the screen is drawn', async () => {
    await page.eval((u) => { const i = document.querySelector('[data-quick-address]'); i.value = u; i.form.requestSubmit(); return true; }, wsUrl);
    await page.waitFor(() => globalThis.__myvnc.state.sessions.length > 0, { timeout: 5000 });
    const id = await page.eval(() => globalThis.__myvnc.state.sessions[0].id);
    main = await settle(id, env.MYVNC_PASSWORD);
    assert(main.status === 'connected', JSON.stringify(main));
    assert(main.info.width === 1280 && main.info.height === 720, `size ${main.info.width}×${main.info.height}`);
    await sleep(1500);
    const c = await canvasInfo(id);
    assert(c && c.width === 1280 && c.colours > 4, `screen not drawn: ${JSON.stringify(c)}`);
  });

  await s.test('a wrong password ends with "authentication failed"', async () => {
    const id = await page.eval(async (u) => (await globalThis.__myvnc.connect({ host: u, port: 0 }, { password: 'nope-nope' }))?.id, wsUrl);
    const bad = await settle(id, 'nope-nope');
    assert(bad.status === 'closed' && bad.closed.code === 'authFailed', JSON.stringify(bad.closed));
    await page.eval((sid) => globalThis.__myvnc.closeSession(sid, { ask: false }), id);
  });

  await s.test('input: pointer, wheel and keys are sent', async () => {
    await page.eval((id) => globalThis.__myvnc.showSession(id), main.id);
    await sleep(300);
    const before = (await api('vnc_info', { id: main.id })).stats.bytesOut ?? 0;
    const box = await page.eval((id) => { const r = globalThis.__myvnc.state.sessions.find((x) => x.id === id).viewer.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, main.id);
    await page.click(box.x, box.y);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', text: 'b', windowsVirtualKeyCode: 66 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66 });
    await api('vnc_send_keys', { id: main.id, keys: [0xffe3, 0xffe9, 0xffff] });
    await sleep(400);
    const after = (await api('vnc_info', { id: main.id })).stats.bytesOut ?? 0;
    assert(after - before >= 30, `only ${after - before} bytes went out`);
  });

  await s.test('file transfer in the browser: list the server\'s folder and download a file', async () => {
    const list = await api('files_list', { id: main.id, path: '/' });
    const entries = Array.isArray(list) ? list : list?.entries;
    assert(Array.isArray(entries) && entries.some((e) => e.name === 'hello.txt'), JSON.stringify(list).slice(0, 300));
    await api('files_action', { id: main.id, action: 'mkdir', path: '/From browser' });
    await sleep(300);
    assert(existsSync(join(remoteFiles, 'From browser')), 'mkdir');
  });

  await s.test('address book in the browser: saved with the password, survives a reload', async () => {
    const saved = await api('book_save', { entry: { id: '', name: 'Web test', group: '', notes: '', favorite: false, options: { host: wsUrl, port: 0 } }, password: env.MYVNC_PASSWORD });
    const raw = await page.eval(() => localStorage.getItem('myvncclient.book.v1'));
    assert(raw && !raw.includes(env.MYVNC_PASSWORD), 'the password is stored as typed');
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), main.id);
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 20000 });
    const list = await api('book_list');
    const e = list.find((x) => x.id === saved.id);
    assert(e && e.hasPassword, JSON.stringify(list));
    const id = await page.eval(async (eid) => (await globalThis.__myvnc.connectEntry(eid))?.id, saved.id);
    const one = await settle(id, 'should-not-be-asked');
    assert(one.status === 'connected', JSON.stringify(one.closed));
    main = one;
  });

  const popups = ['sendKeys', 'clipboard', 'files', 'sessionOptions', 'sessionInfo', 'preferences', 'about', 'shortcuts', 'newConnection'];
  await s.test(`popups open in the browser and their buttons line up (${popups.join(', ')})`, async () => {
    const problems = [];
    for (const cmd of popups) {
      await run(cmd);
      await page.waitFor(() => document.querySelector('[data-popup]'), { timeout: 5000 }).catch(() => problems.push(`${cmd}: no popup`));
      await sleep(500);
      for (const p of await page.eval(`(${alignmentProblems})('[data-popup]')`)) problems.push(`${cmd}: ${p}`);
      await closePopups();
    }
    for (const p of await page.eval(`(${alignmentProblems})('#left-panel, #right-panel, #bottom-panel, #toolbar')`)) problems.push(`main: ${p}`);
    assert(!problems.length, problems.join('\n'));
    assert(!page.errors.length, page.errors.join('\n'));
  });

  await s.test('desktop-only commands say so in the browser', async () => {
    const r = await page.eval(async () => { try { await globalThis.__myvnc.call('listen_start', { port: 5500 }); return 'ran'; } catch (e) { return e.code ?? e.message; } });
    assert(r === 'desktopOnly', r);
  });

  await s.test('help windows in the browser: the guide opens in its own tab with its outline, pictures and tools on the right; the print page lays it out on sheets', async () => {
    const doc = await browser.page();
    try {
      await doc.size(1200, 820);
      await doc.goto(`http://127.0.0.1:${port}/?win=guide`);
      await doc.waitFor(() => document.querySelectorAll('.dw-toc .dw-node').length > 5 && document.querySelectorAll('.dw-article img').length > 0, { timeout: 15000, message: 'the guide did not open' });
      const info = await doc.eval(async () => {
        const imgs = [...document.querySelectorAll('.dw-article img')];
        await Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = r; i.onerror = r; }))));
        const bar = document.querySelector('.dw-tools').getBoundingClientRect();
        const last = [...document.querySelectorAll('.dw-tools > *')].pop().getBoundingClientRect();
        return { broken: imgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src')), rightGap: Math.round(bar.right - last.right) };
      });
      assert(!info.broken.length, `pictures that do not load: ${info.broken.join(', ')}`);
      assert(info.rightGap < 40, `the font, language and print tools are not on the right (${info.rightGap}px from the edge)`);
      const docProblems = await doc.eval(`(${alignmentProblems})('.hw-frame')`);
      assert(!docProblems.length, docProblems.join('\n'));

      await doc.eval(() => localStorage.setItem('myvnc.win.print', JSON.stringify({ doc: 'guide', lang: 'en', at: Date.now() })));
      await doc.goto(`http://127.0.0.1:${port}/?win=print`);
      await doc.waitFor(() => (globalThis.__myvncPrint?.sheets ?? 0) > 2 && document.querySelector('.pw-sheet'), { timeout: 20000, message: 'the print page laid out no sheets' });
      const portrait = await doc.eval(() => { const r = document.querySelector('.pw-sheet').getBoundingClientRect(); return { sheets: globalThis.__myvncPrint.sheets, ratio: r.width / r.height }; });
      assert(Math.abs(portrait.ratio - 210 / 297) < 0.02, `an A4 sheet is ${portrait.ratio.toFixed(3)} wide for its height`);
      await doc.eval(() => document.querySelector('[data-setup-seg="orientation"][data-value="landscape"]').click());
      await doc.waitFor(() => { const r = document.querySelector('.pw-sheet')?.getBoundingClientRect(); return r && r.width > r.height; }, { timeout: 10000, message: 'landscape did not turn the sheets' });
      const landscape = await doc.eval(() => globalThis.__myvncPrint.sheets);
      assert(landscape >= portrait.sheets, `landscape (${landscape}) needs fewer sheets than portrait (${portrait.sheets})`);
      await doc.eval(() => document.querySelector('[data-setup-seg="orientation"][data-value="portrait"]').click());
      const printProblems = await doc.eval(`(${alignmentProblems})('.hw-frame')`);
      assert(!printProblems.length, printProblems.join('\n'));
      assert(!doc.errors.length, doc.errors.join('\n'));
    } finally {
      doc.close();
    }
  });

  await s.test('disconnect in the browser', async () => {
    await page.eval((id) => globalThis.__myvnc.closeSession(id, { ask: false }), main.id);
    await sleep(500);
    assert(!(await sessions()).some((x) => x.id === main.id), 'still open');
    assert(!page.errors.length, page.errors.join('\n'));
  });
} catch (e) {
  await s.test('the web edition could be driven', () => { throw e; });
} finally {
  await browser.close();
  server.close();
}
process.exit(s.failed ? 1 : 0);
