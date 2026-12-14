// Makes the pictures of doc/UsersGuide*.md and doc/Tutorial*.md: doc/images/<ko|en>/*.png.
//
// Drives the debug program (npm run build:debug first) in a sandbox of its own: the user's settings,
// recent files and data are never read or written. The pictures are the pages' own pixels (CDP
// Page.captureScreenshot), never a capture of the screen.
//
//   node scripts/make-doc-images.mjs            both languages
//   node scripts/make-doc-images.mjs ko         one language
import fs from 'node:fs';
import path from 'node:path';
import * as d from './lib/desktop.mjs';
import { root } from './sync-shared.mjs';
import { sleep, connect } from './lib/browser.mjs';

const THEME = 'light';
const PROGRAMS = ['docs', 'speech', 'chart', 'diagram'];
/** The example each function's picture shows (an id of samples/index.json). */
const EXAMPLES = { docs: 'invoice', speech: null, chart: 'monthly-sales', diagram: null };
const index = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'index.json'), 'utf8'));
const languages = process.argv.slice(2).filter((a) => ['ko', 'en'].includes(a));
const LANGS = languages.length ? languages : ['ko', 'en'];

const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = color('32'), red = color('31'), dim = color('2'), bold = color('1');

/** The example file of `program` in `lang` (absolute). */
function exampleFile(program, lang) {
  const items = index.programs[program].items;
  const item = items.find((entry) => entry.id === EXAMPLES[program]) ?? items[0];
  return path.join(root, 'samples', item.files[lang] ?? Object.values(item.files)[0]);
}

/** A picture of part of the page: `rect` in CSS pixels, grown by `pad`. */
async function shotOf(page, file, rect, pad = 0) {
  const [w, h] = await page.evaluate('[innerWidth, innerHeight]');
  const x = Math.max(0, rect.x - pad), y = Math.max(0, rect.y - pad);
  const clip = { x, y, width: Math.min(w - x, rect.width + 2 * pad), height: Math.min(h - y, rect.height + 2 * pad), scale: 1 };
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}
const rectOf = (page, selector) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);

const made = [];
async function step(name, run) {
  const started = Date.now();
  try { await run(); made.push([name, true, Date.now() - started]); console.log(`  ${green('✔')} ${name.padEnd(34)} ${dim(`${Date.now() - started} ms`)}`); }
  catch (error) { made.push([name, false]); console.log(`  ${red('✘')} ${name.padEnd(34)} ${red(error.message)}`); }
}

for (const lang of LANGS) {
  const out = path.join(root, 'doc', 'images', lang);
  console.log(bold(`\n${lang === 'ko' ? 'Korean' : 'English'} pictures → doc/images/${lang}`));
  const box = d.sandbox(`docimages-${lang}`);
  fs.writeFileSync(path.join(box.env.MYOFFICEWORKS_CONFIG_DIR, 'suite.json'), JSON.stringify({ theme: THEME, language: lang, recent: [], welcome: false }));
  try {
    // The start screen.
    await step(`${lang}/start.png`, async () => {
      const t0 = Date.now();
      d.launch(box);
      const page = await d.attach(box, 'home', { since: t0 });
      await d.waitFor(page, 'globalThis.__officeworksStart && document.querySelector("#toolbar") && true');
      await sleep(2500);
      await d.screenshot(page, path.join(out, 'start.png'));
      const bar = await rectOf(page, '#toolbar');
      await shotOf(page, path.join(out, 'start-toolbar.png'), { x: 0, y: 0, width: bar.x + bar.width, height: bar.y + bar.height });
      const examples = await page.evaluate(`(() => { const r = document.querySelector('.sample-group')?.closest('.start-card')?.getBoundingClientRect(); return r && { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
      if (!examples) throw new Error('no Examples card');
      await shotOf(page, path.join(out, 'start-examples.png'), examples, 4);
      // The settings window: its first tab and the start screen tab (background and screen change).
      await page.evaluate('document.querySelector("#toolbar [data-start=settings]").click()');
      await sleep(700);
      for (const [tab, name] of [['general', 'settings.png'], ['start', 'settings-transition.png']]) {
        await page.evaluate(`document.querySelector('[data-start=settings-tab][data-value=${tab}]').click()`);
        await sleep(500);
        const box = await rectOf(page, '.modal');
        if (!box) throw new Error('the settings window did not open');
        await shotOf(page, path.join(out, name), box, 12);
      }
      await page.evaluate('document.querySelector("[data-settings-close]")?.click()');
      await d.killAll();
    });
    // Each function with an example; the documents function also gives the frame, switcher and about pictures.
    for (const program of PROGRAMS) {
      await step(`${lang}/${program}.png`, async () => {
        const t0 = Date.now();
        d.launch(box, [], { MYOFFICEWORKS_MODULE: program, MYOFFICEWORKS_ACTION: `sample:${exampleFile(program, lang)}` });
        const page = await d.attach(box, program, { since: t0 });
        await d.waitFor(page, 'document.querySelector("[data-suite-switcher]") && true', { timeout: 30000 });
        await sleep(5000);
        await d.screenshot(page, path.join(out, `${program}.png`));
        if (program === 'docs') {
          await d.screenshot(page, path.join(out, 'frame.png'));
          await page.evaluate('globalThis.__officeworksSuite.openSwitcher()');
          await sleep(700);
          const menu = await page.evaluate(`(() => { const m = document.querySelector('[data-ow-menu]'); const r = m?.getBoundingClientRect(); return r && { x: 0, y: 0, width: r.right + 16, height: r.bottom + 16 }; })()`);
          if (!menu) throw new Error('the switcher did not open');
          await shotOf(page, path.join(out, 'switcher.png'), menu);
          await page.evaluate('globalThis.__officeworksSuite.closeSwitcher()');
          await sleep(300);
          await page.evaluate('globalThis.__officeworksSuite.showAbout()');
          await sleep(800);
          const about = await rectOf(page, '.ow-about');
          if (!about) throw new Error('the about window did not open');
          await shotOf(page, path.join(out, 'about.png'), about, 12);
        }
        if (program === 'chart') {
          // A function's own settings (its window): the common settings are the start screen's.
          await page.evaluate('document.querySelector(\'#toolbar [data-command="settings"]\').click()');
          await sleep(2500);
          const target = (await d.pagesOf(box, program)).find((t) => t.title === 'popup-settings');
          if (!target) throw new Error('the chart settings window did not open');
          const settings = await connect(target.webSocketDebuggerUrl);
          // No tooltip where the pointer happens to be.
          await settings.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style>.app-tooltip{display:none!important}</style>')`);
          await d.screenshot(settings, path.join(out, 'settings-function.png'));
          settings.close();
        }
        await d.killAll();
      });
    }
  } finally {
    await d.killAll();
    await d.removeSandbox(box);
  }
}
const failed = made.filter(([, ok]) => !ok).length;
console.log(`\n${failed ? red(bold(`${failed} of ${made.length} failed`)) : green(bold(`${made.length} pictures made`))}`);
process.exit(failed ? 1 : 0);
