// `cargo xtask shots`: the documents' pictures (doc/images/ko, doc/images/en). Runs the desktop app
// (debug build, throw-away settings, the test picture, only this computer) and a headless browser as the
// viewer; the computer's name, user and addresses are stand-ins.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach, attachWindow, launchBrowser } from './cdp.mjs';
import { alignmentProblems } from './align.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'myvnc-shots-'));
const rfbPort = 15930 + Math.floor(Math.random() * 40);
const httpPort = rfbPort - 100;
const debugPort = 9400 + Math.floor(Math.random() * 200);
// File transfer sees only a made-up folder.
const files = join(dir, 'files');
for (const sub of ['Projects', 'Photos']) mkdirSync(join(files, sub), { recursive: true });
for (const [name, size] of [['meeting-notes.txt', 2400], ['budget-2026.xlsx', 48210], ['site-plan.pdf', 1834000], ['logo.png', 96400]]) writeFileSync(join(files, name), Buffer.alloc(size, 32));
writeFileSync(join(dir, 'config.json'), JSON.stringify({ port: rfbPort, httpPort, loopbackOnly: true, capture: 'test', desktopName: 'OFFICE-PC', fileRoot: files }));

const app = spawn(process.env.MYVNC_APP, [], {
  env: {
    ...process.env,
    MYVNC_CONFIG_DIR: dir,
    MYVNC_CONFIG: join(dir, 'config.json'),
    MYVNC_TEST_PATTERN: '1',
    MYVNC_HOST_NAME: 'OFFICE-PC',
    MYVNC_USER_NAME: 'kim',
    MYVNC_ADDRESSES: '192.168.0.25',
    WEBVIEW2_USER_DATA_FOLDER: join(dir, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-allow-origins=*`,
  },
  stdio: 'ignore',
});

const browser = await launchBrowser();
let page;
try {
  page = await attach(debugPort, (t) => t.url.startsWith('http://tauri.localhost') || t.url.startsWith('tauri://'));
  await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 30000 });
  const api = (command, args = {}) => page.eval((c, a) => globalThis.__myvnc.call(c, a), command, args);
  // Fired, not awaited: a popup's command finishes only when the popup closes.
  const run = (command) => page.eval((c) => { globalThis.__myvnc.run(c); return true; }, command);
  const settle = (ms = 1400) => sleep(ms);
  const misaligned = [];
  const shot = async (lang, name) => {
    for (const p of await page.eval(`(${alignmentProblems})('#left-panel, #right-panel, #center .card, #center .page-foot, #bottom-panel, [data-popup]')`)) misaligned.push(`${lang} ${name}: ${p}`);
    mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
    writeFileSync(join(root, 'doc', 'images', lang, `${name}.png`), await page.screenshot());
    console.log(`  doc/images/${lang}/${name}.png`);
  };
  const popupShot = async (lang, name) => {
    await page.waitFor(() => document.querySelector('[data-popup]'), { timeout: 5000 });
    await settle(700);
    await shot(lang, name);
    await page.eval(() => document.querySelector('[data-popup] [data-action="close"]')?.click());
    await page.waitFor(() => !document.querySelector('[data-popup]'), { timeout: 5000 }).catch(() => {});
    await settle(300);
  };

  // The server as a reader would set it up.
  await api('setPassword', { kind: 'full', password: 'secret12' });
  await api('setPassword', { kind: 'view', password: 'look1234' });
  const perms = (all) => ({ view: true, keyboard: all, pointer: all, clipboard: all, fileTransfer: all, chat: true, skipQuery: false });
  await api('setConfig', {
    config: {
      auth: 'vnc',
      users: [{ name: 'kim', permissions: perms(true), enabled: true }, { name: 'guest', permissions: perms(false), enabled: true }],
      accessRules: [
        { pattern: '192.168.0.0/24', action: 'allow', enabled: true, note: 'Office LAN' },
        { pattern: '10.8.0.0/16', action: 'query', enabled: true, note: 'VPN' },
        { pattern: '203.0.113.7', action: 'deny', enabled: true, note: '' },
      ],
      defaultAction: 'query',
      chat: true,
      fileTransfer: true,
    },
  });
  await api('setUserPassword', { name: 'kim', password: 'kim-secret' });
  await api('setUserPassword', { name: 'guest', password: 'guest-pass' });
  await api('setConfig', { config: { auth: 'vnc', defaultAction: 'allow' } });
  // The page read the settings when it opened: show the ones just made.
  await page.eval(() => { location.reload(); return true; });
  await sleep(1500);
  await page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 30000 });

  // One browser viewer stays connected for the client pictures.
  const viewer = await browser.page();
  await viewer.size(1280, 800);

  for (const lang of ['ko', 'en']) {
    console.log(lang);
    const current = await page.eval(() => document.documentElement.lang);
    if (current !== lang) { await run('language'); await page.waitFor((l) => document.documentElement.lang === l, {}, lang); }
    await settle();

    // The viewer: its password prompt and the shared screen.
    await viewer.send('Page.bringToFront');
    await viewer.goto(`http://127.0.0.1:${httpPort}/?lang=${lang}`);
    await viewer.waitFor(() => document.querySelector('#pw'), { timeout: 10000 }).catch(async (e) => { throw new Error(`${e.message}: ${await viewer.eval(() => document.body.innerText.slice(0, 300))} / ${JSON.stringify(await api('status'))}`); });
    await sleep(300);
    mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
    writeFileSync(join(root, 'doc', 'images', lang, 'viewer-password.png'), await viewer.screenshot());
    await viewer.clickOn('#pw');
    await viewer.type('secret12');
    await viewer.clickOn('#pwOk');
    await viewer.waitFor(() => document.getElementById('screen').width === 1280 && !document.getElementById('overlay').classList.contains('show'), { timeout: 15000 });
    await sleep(1500);
    writeFileSync(join(root, 'doc', 'images', lang, 'viewer.png'), await viewer.screenshot());
    console.log(`  doc/images/${lang}/viewer-password.png, viewer.png`);

    // The app: start page, then every main page.
    if (!(await page.eval(() => globalThis.__myvnc.state.showStart))) await run('home');
    await settle(1800);
    await shot(lang, 'start');
    // The tutorial offer over the start page (not shown by itself in these runs: lib.rs welcome_script).
    await run('welcome');
    await popupShot(lang, 'popup-welcome');
    for (const p of ['dashboard', 'clients', 'connection', 'security', 'users', 'access', 'sharing', 'input', 'display', 'encodings', 'files', 'web', 'logging', 'startup']) {
      await run(`page:${p}`);
      await settle();
      if (p === 'clients') {
        await page.eval(() => document.querySelector('[data-client]')?.click());
        await settle(600);
      }
      await shot(lang, `page-${p}`);
    }

    // Popups.
    await run('password');
    await popupShot(lang, 'popup-password');
    await run('reverse');
    await popupShot(lang, 'popup-reverse');
    // 설정 and 정보 are windows of their own on the desktop: their pages are the pictures.
    for (const [command, name] of [['preferences', 'popup-preferences'], ['about', 'popup-about']]) {
      await run(command);
      const win = await attachWindow(debugPort, command);
      await settle(900);
      mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
      writeFileSync(join(root, 'doc', 'images', lang, `${name}.png`), await win.screenshot());
      console.log(`  doc/images/${lang}/${name}.png`);
      await win.eval(() => { document.querySelector('[data-win="close"]')?.click(); return true; }).catch(() => {});
      win.close();
      await settle(400);
    }

    // Chat: the viewer writes, the app answers.
    await viewer.send('Page.bringToFront');
    await viewer.eval(() => document.querySelector('[data-act="chat"]').click());
    await viewer.clickOn('#chatText');
    await viewer.type(lang === 'ko' ? '안녕하세요, 화면 잘 보입니다.' : 'Hello, I can see your screen.');
    await viewer.eval(() => document.querySelector('#chatForm button').click());
    await sleep(800);
    await page.eval(() => document.querySelector('[data-client-action="chat"]')?.click() ?? globalThis.__myvnc.run('chatAll'));
    await page.waitFor(() => document.querySelector('[data-popup="chat"] [data-chat-text]'), { timeout: 5000 });
    await page.eval((text) => {
      document.querySelector('[data-popup="chat"] [data-chat-text]').value = text;
      document.querySelector('[data-popup="chat"] [data-chat-send]').click();
    }, lang === 'ko' ? '네, 무엇을 도와드릴까요?' : 'Great — what can I help with?');
    await settle(800);
    await shot(lang, 'popup-chat');
    await page.eval(() => document.querySelector('[data-popup] [data-action="close"]')?.click());
    await sleep(800);
    writeFileSync(join(root, 'doc', 'images', lang, 'viewer-chat.png'), await viewer.screenshot());
    await viewer.eval(() => document.querySelector('[data-act="chat-close"]').click());

    // The viewer's start screen, and the files panel over a connection without its own encryption.
    const third = await browser.page();
    await third.size(1280, 800);
    await third.goto(`http://127.0.0.1:${httpPort}/?lang=${lang}&autoconnect=0`);
    await third.waitFor(() => document.querySelector('#go'), { timeout: 10000 });
    await sleep(500);
    writeFileSync(join(root, 'doc', 'images', lang, 'viewer-start.png'), await third.screenshot());
    await third.eval(() => { document.getElementById('optEncrypt').checked = false; });
    await third.clickOn('#go');
    await third.waitFor(() => document.querySelector('#pw'), { timeout: 10000 });
    await third.clickOn('#pw');
    await third.type('secret12');
    await third.clickOn('#pwOk');
    await third.waitFor(() => !document.querySelector('[data-act="files"]').disabled, { timeout: 15000 });
    await third.eval(() => document.querySelector('[data-act="files"]').click());
    await third.waitFor(() => document.querySelectorAll('#filesList .file-row').length >= 6, { timeout: 10000 });
    await sleep(600);
    writeFileSync(join(root, 'doc', 'images', lang, 'viewer-files.png'), await third.screenshot());
    console.log(`  doc/images/${lang}/viewer-start.png, viewer-files.png`);
    await third.eval(() => localStorage.removeItem('myvnc.viewer.encrypt'));
    third.close();
    await sleep(500);

    // A connection that asks first.
    await api('setConfig', { config: { queryConnect: true, querySeconds: 30 } });
    const second = await browser.page();
    await second.size(1280, 800);
    second.goto(`http://127.0.0.1:${httpPort}/?lang=${lang}`).catch(() => {});
    await second.waitFor(() => document.querySelector('#pw'), { timeout: 10000 });
    await second.clickOn('#pw');
    await second.type('secret12');
    await second.clickOn('#pwOk');
    await page.waitFor(() => document.querySelector('[data-popup^="query"]'), { timeout: 10000 });
    await settle(900);
    await shot(lang, 'popup-query');
    await page.eval(() => document.querySelector('[data-popup^="query"] [data-answer="reject"]')?.click());
    await sleep(500);
    second.close();
    await api('setConfig', { config: { queryConnect: false } });
    await settle(600);
  }
  viewer.close();
  if (misaligned.length) {
    console.log(`\n${misaligned.length} alignment problems:\n${[...new Set(misaligned)].join('\n')}`);
    process.exitCode = 1;
  }
} finally {
  page?.close();
  await browser.close();
  app.kill();
  await sleep(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* still locked */ }
}
