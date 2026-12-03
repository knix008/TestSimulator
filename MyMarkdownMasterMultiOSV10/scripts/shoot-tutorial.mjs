// npm run shoot:tutorial — a picture of every tutorial step, for the tutorial document (doc/Tutorial*.html).
//   doc/images/<ko|en>/tutorial/<step id>.jpg (1200 px wide, JPEG) — scripts/build-docs.mjs puts each under its step.
// Drives the real tutorial in the web build through scripts/smoke-web.mjs (headless Edge, its own Vite):
// for each language, starts the tutorial and presses the card's "next" button, one screenshot per step.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { STEPS } = await import(pathToFileURL(path.join(root, 'src', 'ui', 'tutorial.js')).href);
const work = path.join(tmpdir(), `mymarkdown-tutorial-shots-${process.pid}`);

const waitStep = (i) => `(() => { const s = window.__mymarkdown.tutorial()?.state(); return s && s.active && s.index === ${i} && !s.busy; })()`;

for (const lang of ['ko', 'en']) {
  const raw = path.join(work, lang);
  mkdirSync(raw, { recursive: true });
  const steps = [
    // The language first (the toolbar's switch), then the tutorial from step 1.
    { eval: `return (async () => { const a = window.__mymarkdown; if (a.app.lang() !== '${lang}') { a.run('language'); await new Promise((r) => setTimeout(r, 800)); } a.state.settings.tutorialDone = false; a.run('tutorial'); return a.app.lang(); })()` },
    ...STEPS.flatMap((step, i) => [
      ...(i > 0 ? [{ eval: `return (() => { document.querySelector('#tutorial-layer [data-tour="next"]').click(); return 1; })()` }] : []),
      { until: waitStep(i), timeout: 40000 },
      { wait: 900, shot: step.id },
    ]),
  ];
  const stepsFile = path.join(work, `steps-${lang}.json`);
  writeFileSync(stepsFile, JSON.stringify(steps));
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'smoke-web.mjs'), '--out', raw, '--steps', stepsFile, '--width', '1600', '--height', '960'], { cwd: root, stdio: 'inherit' });
  if (run.status !== 0) console.warn(`[shoot-tutorial] ${lang}: smoke-web reported problems (exit ${run.status}); the pictures it took are kept`);
  const out = path.join(root, 'doc', 'images', lang, 'tutorial');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  let count = 0;
  for (const file of readdirSync(raw).filter((f) => f.endsWith('.png'))) {
    await sharp(path.join(raw, file)).resize({ width: 1200 }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(out, file.replace(/\.png$/, '.jpg')));
    count++;
  }
  console.log(`[shoot-tutorial] ${lang}: ${count}/${STEPS.length} pictures in doc/images/${lang}/tutorial`);
}
rmSync(work, { recursive: true, force: true });
