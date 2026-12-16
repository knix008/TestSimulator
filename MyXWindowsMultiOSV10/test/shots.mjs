// `cargo xtask shots`: the documents' pictures (doc/images/ko, doc/images/en), made from the app's own page.
// The computer's name, user and addresses are stand-ins.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, startApp, startWeb, xProgram } from './app.mjs';
import { attachWindow, launchBrowser } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const app = await startApp({}, { MYX_HOST_NAME: 'OFFICE-PC', MYX_USER_NAME: 'kim', MYX_ADDRESSES: '192.168.0.25', MYX_NO_WSL: '1' });
const { page, run } = app;
try {
  const save = (lang, name, png) => {
    mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
    writeFileSync(join(root, 'doc', 'images', lang, `${name}.png`), png);
    console.log(`  doc/images/${lang}/${name}.png`);
  };
  const { port } = await app.api('status');
  const programs = [];
  for (const [name, host, user] of [['build-server', '192.168.0.40', 'kim'], ['lab', '192.168.0.51', 'student']]) await app.api('saveSystem', { system: { name, host, user, port: 22 }, replace: '' });
  await page.eval(() => globalThis.__myx.reload());
  for (const name of ['xterm', 'xclock', 'gedit']) programs.push(await xProgram(port, { name }));
  // The real mouse may lie over the window: no hover marks or tool tips in the pictures.
  await page.eval(() => { document.documentElement.style.pointerEvents = 'none'; globalThis.__myx.state.settings.animationInterval = 0; return true; });
  for (const lang of ['ko', 'en']) {
    if ((await page.eval(() => document.documentElement.lang)) !== lang) await run('language');
    if (!(await page.eval(() => globalThis.__myx.state.showStart))) await run('home');
    await sleep(2000);
    save(lang, 'start', await page.screenshot());
    for (const id of ['dashboard', 'apps', 'systems', 'desktops', 'programs', 'connect', 'display', 'access', 'windows', 'startup']) {
      await run(`page:${id}`);
      await sleep(1300);
      if (id === 'programs') { await page.eval(() => document.querySelector('[data-client]').click()); await sleep(400); }
      save(lang, `page-${id}`, await page.screenshot());
    }
    for (const kind of ['preferences', 'about']) {
      await run(kind);
      const win = await attachWindow(app.debug, kind);
      await win.eval(() => { document.documentElement.style.pointerEvents = 'none'; return true; });
      await sleep(600);
      save(lang, `window-${kind}`, await win.screenshot());
      await win.eval(() => { setTimeout(() => document.querySelector('[data-win="close"]').click(), 50); return true; });
      win.close();
      await sleep(400);
    }
  }
  for (const p of programs) p.end();
} finally {
  page.close();
  await app.stop();
}

// The same in a browser, with X windows on the page.
if (process.env.MYX_BROWSER) {
  const web = await startWeb([], { MYX_HOST_NAME: 'OFFICE-PC', MYX_USER_NAME: 'kim', MYX_ADDRESSES: '192.168.0.25' });
  const browser = await launchBrowser();
  try {
    const p = await browser.page();
    await p.size(1400, 880);
    await p.goto(web.address);
    await p.waitFor(() => document.documentElement.classList.contains('ready'));
    const call = (c, a) => p.eval((x, y) => globalThis.__myx.call(x, y), c, a);
    await p.eval(() => { globalThis.__myx.state.settings.animationInterval = 0; return true; });
    for (const lang of ['ko', 'en']) {
      if ((await p.eval(() => document.documentElement.lang)) !== lang) await p.eval(() => { globalThis.__myx.run('language'); });
      for (const id of ['calc', 'clock', 'input']) { await call('openApp', { id, language: lang }); await sleep(900); }
      await sleep(800);
      mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
      writeFileSync(join(root, 'doc', 'images', lang, 'browser.png'), await p.screenshot());
      console.log(`  doc/images/${lang}/browser.png`);
      await call('disconnectAll', {});
      await sleep(600);
    }
  } finally {
    await browser.close();
    await web.stop();
  }
}
process.exit(0);
