// Pictures for the user's guide (doc/UsersGuide*.md), the tutorial (doc/Tutorial*.md) and the in-app tour: the web
// build in headless Edge (the E2E harness) against the local test servers (test/servers/run.mjs), every scene in
// Korean and English, saved as WebP in doc/images/{ko,en}/:
//   guide-<name>.webp     one or more per chapter of the user's guide (GUIDE below)
//   tutorial-<name>.webp  one per step of the tutorial document (TUTORIAL below)
//   tour-<step>.webp      every step of the in-app tour (src/ui/tutorial.js)
// Only data the script makes (a collection and an environment for the local server, the built-in samples) — never
// the user's files; the browser has its own temporary profile. The print window is only shown, never printed.
// At the end every picture the four documents reference is checked to exist.
//   npm run docs:images                      all pictures, then npm run build:docs puts them in the pages
//   npm run docs:images -- --only guide|tutorial|tour
//   MYPM_DOC_SCENES=<regex>                  only the scenes whose name matches (e.g. after fixing one)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';
import { startServers, stopServers } from '../test/servers/run.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const pick = process.env.MYPM_DOC_SCENES ? new RegExp(process.env.MYPM_DOC_SCENES) : null;
const WIDTH = 1440;
const HEIGHT = 900;

import { GUIDE, HELPERS, R, TUTORIAL } from './doc-scenes.mjs';

async function shot(app, file) {
  const response = await app.main.send('Page.captureScreenshot', { format: 'webp', quality: 82 });
  if (response.error) throw new Error(response.error.message);
  const { data } = response.result;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

/** Every picture the four documents reference that is not in doc/. */
export function missingPictures() {
  const missing = [];
  for (const name of ['UsersGuide.md', 'UsersGuide.en.md', 'Tutorial.md', 'Tutorial.en.md']) {
    const text = fs.readFileSync(path.join(root, 'doc', name), 'utf8');
    for (const [, src] of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!fs.existsSync(path.join(root, 'doc', src))) missing.push(`${name}: ${src}`);
  }
  return missing;
}

const { urls } = await startServers();
const app = new WebApp({ width: WIDTH, height: HEIGHT });
app.urls = urls;
const made = [];
const proto = fs.readFileSync(path.join(root, 'test', 'servers', 'echo.proto'), 'utf8');
try {
  await app.start();
  await app.run(`window.__proto = ${JSON.stringify(proto)}; return 1;`);
  await app.main.eval(HELPERS);
  for (const lang of ['ko', 'en']) {
    const dir = path.join(root, 'doc', 'images', lang);
    await app.run(`await T.reset(); A.app.updateSettings({ language: ${JSON.stringify(lang)}, theme: 'paper', animationSpeed: 0, showWelcome: false }); await T.frames(3); await window.__d.setup(${JSON.stringify(lang)}); return 1;`, 30000);
    const scenes = [...(only && only !== 'guide' ? [] : Object.entries(GUIDE).map(([n, s]) => [`guide-${n}`, s])), ...(only && only !== 'tutorial' ? [] : Object.entries(TUTORIAL).map(([n, s]) => [`tutorial-${n}`, s]))];
    for (const [name, script] of scenes) {
      if (pick && !pick.test(name)) continue;
      try {
        await app.run(R(script), 60000);
        await app.run('await T.frames(4); await T.sleep(250); return 1;');
        await shot(app, path.join(dir, `${name}.webp`));
        made.push(`${lang}/${name}`);
      } catch (error) { console.error(`[docs:images] ${lang} ${name}: ${error.message}`); process.exitCode = 1; }
      app.takeErrors();
    }
    if ((!only || only === 'tour') && (!pick || pick.test('tour'))) {
      const steps = await app.run('await T.reset(); return (await import("/src/ui/tutorial.js")).STEPS.map((s) => s.id);');
      await app.run(`A.state.settings.tutorialDone = false; A.run('tutorial'); await T.until(() => A.tutorial()?.state().active, 15000, 'tutorial'); return 1;`);
      for (const [index, id] of steps.entries()) {
        try {
          await app.run(`const tu = A.tutorial(); await tu.go(${index}); await T.until(() => !tu.state().busy && tu.state().index === ${index}, 20000, 'step'); await T.sleep(700); return 1;`, 30000);
          await shot(app, path.join(dir, `tour-${id}.webp`));
          made.push(`${lang}/tour-${id}`);
        } catch (error) { console.error(`[docs:images] ${lang} tour ${id}: ${error.message}`); process.exitCode = 1; }
      }
      await app.run('if (A.tutorial()?.state().active) await A.tutorial().stop(); return 1;');
    }
  }
} finally {
  await app.stop();
  await stopServers();
}
const counts = ['ko', 'en'].map((lang) => `${lang} ${made.filter((m) => m.startsWith(`${lang}/`)).length}`).join(', ');
console.log(`[docs:images] ${made.length} pictures in doc/images/{ko,en}/ (${counts})`);
const missing = missingPictures();
if (missing.length) { console.error(`[docs:images] ${missing.length} referenced pictures are missing:\n  ${missing.join('\n  ')}`); process.exitCode = 1; } else console.log('[docs:images] every picture the documents reference exists');
