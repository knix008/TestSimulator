// `cargo xtask tutorial <docs|check>`: the screens of the user's guide and the tutorial, in the real
// desktop app (the app `cargo xtask` builds, with its own profile, data and packages folders —
// nothing of the user's is shown or touched). The steps are test/e2e/doc-steps.mjs.
//
//   docs    every step in Korean and in English → doc/images/ko/NN-<id>.png and doc/images/en/NN-<id>.png
//           (xtask then makes the HTML pages: cargo xtask docs)
//   check   every step once, fails on page errors
import { emit } from '../host.js';
import fs from '../node/fs.js';
import path from '../node/path.js';
import { info } from '../host.js';

const root = info.root;

export async function run(mode) {
  if (!['docs', 'check'].includes(mode)) throw new Error(`unknown mode ${mode} (docs | check)`);
  const { App } = await import('/test/e2e/harness.mjs');
  const { STEPS, prepare } = await import('/test/e2e/doc-steps.mjs');
  const app = new App();
  emit({ type: 'spin', text: 'starting the app…' });
  await app.start();
  const errors = [];
  app.main.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  try {
    for (const language of mode === 'docs' ? ['ko', 'en'] : ['ko']) {
      const outDir = path.join(root, 'doc', 'images', language);
      if (mode === 'docs') { fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true }); }
      await prepare(app, language);
      for (let i = 0; i < STEPS.length; i++) {
        const step = STEPS[i];
        emit({ type: 'spin', text: `${language} ${i + 1}/${STEPS.length} · ${step.id}` });
        const target = await step.run(app);
        if (await app.hasPopup('error')) {
          const popup = await app.popup('error', 5000).catch(() => null);
          const detail = await popup?.eval(`document.querySelector('#error-detail')?.value ?? document.querySelector('.popup')?.innerText ?? ''`).catch(() => '');
          throw new Error(`${step.id}: an error popup\n${detail}`);
        }
        if (mode !== 'docs') { if (target !== 'main') target.close(); continue; }
        const page = target === 'main' ? app.main : target;
        // A tooltip left by where the mouse happens to rest is not part of the screen being shown.
        await page.eval(`(() => { let s = document.getElementById('capture-no-tooltips'); if (!s) { s = document.createElement('style'); s.id = 'capture-no-tooltips'; s.textContent = '.app-tooltip { display: none !important; }'; document.head.append(s); } return 1; })()`).catch(() => {});
        // A capture can come back empty while the page is busy (a popup loading): try again.
        let shot = null;
        for (let attempt = 0; attempt < 5 && !shot?.result?.data; attempt++) {
          if (attempt) await new Promise((r) => setTimeout(r, 600));
          shot = await page.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
        }
        if (!shot?.result?.data) throw new Error(`${step.id}: no screenshot (${shot?.error?.message ?? 'empty'})`);
        const file = path.join(outDir, `${String(i + 1).padStart(2, '0')}-${step.id}.png`);
        fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
        if (target !== 'main') target.close();
        emit({ type: 'log', text: `doc/images/${language}/${path.basename(file)}` });
      }
    }
    if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`);
  } finally {
    await app.stop();
  }
}
