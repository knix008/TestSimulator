// npm run tutorial:docs — runs the in-app tutorial in headless Edge / Chrome and
// saves a picture of every step for the tutorial document and the user's guide:
//   doc/tutorial/images/NN-<step>.jpg      (Korean screen)
//   doc/tutorial/images/en/NN-<step>.jpg   (English screen)
// `-- --guide` takes only the guide's own pictures (smart-*.jpg) again.
// then builds the HTML pages (scripts/build-docs.mjs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WebApp } = await import(pathToFileURL(path.join(root, 'test/e2e/web.harness.mjs')).href);
const images = path.join(root, 'doc', 'tutorial', 'images');
const guideOnly = process.argv.includes('--guide');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const app = new WebApp({ gpu: true, width: 1600, height: 960 });
try {
  await app.start();
  for (const lang of ['ko', 'en']) {
    const dir = lang === 'ko' ? images : path.join(images, 'en');
    if (!guideOnly) fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await app.run(`A.actions.updateSettings({ language: '${lang}', theme: 'light', tutorialDone: ${guideOnly}, startShowTutorialBanner: true }); return 1;`);
    const steps = guideOnly ? [] : await app.run(`A.run('tutorial'); await T.until(() => A.tutorial()?.state().active, 10000, 'tutorial'); const { STEPS } = await import('/src/ui/tutorial.js'); return STEPS.map((s) => s.id);`);
    for (const [i, id] of steps.entries()) {
      await app.run(`const tut = A.tutorial(); await tut.go(${i}); await T.until(() => !tut.state().busy, 30000, 'step'); return 1;`, 60000);
      await sleep(id === 'stats' || id === 'charts' ? 1200 : 1600);
      const shot = await app.main.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
      const file = path.join(dir, `${String(i + 1).padStart(2, '0')}-${id}.jpg`);
      fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
      console.log(`${lang} ${path.basename(file)}`);
    }
    await app.run(`await A.tutorial()?.stop(); return 1;`);
    // Pictures of the smart factory section of the user's guide.
    const smart = {
      plan: `await T.sample('jobshop'); A.actions.setViewMode('2d'); await T.sleep(300); A.actions.setSelection([T.byName('Orders').id]); A.actions.setSpeed(60); A.actions.runPause(); await T.sleep(3500); A.actions.runPause(); await T.frames(3); document.querySelector('#properties .list-prop').scrollIntoView({ block: 'center' });`,
      agv: `await T.sample('agv'); A.actions.setViewMode('split'); await T.sleep(300); A.actions.setSpeed(20); A.actions.runPause(); await T.sleep(5000); A.actions.runPause(); A.run('showStats');`,
      live: `T.model().live = { kind: 'opcua', url: 'opc.tcp://192.168.0.20:4840', user: '', security: 'encrypt', interval: 1, tags: [{ address: 'ns=2;s=Cell1.CycleTime', field: '', use: 'set', target: 'Cell 1.time', factor: 1 }, { address: 'ns=2;s=Cell1.Load', field: '', use: 'compare', target: 'Cell 1.utilization', factor: 0.01 }, { address: 'ns=2;s=Cell2.Load', field: '', use: 'compare', target: 'Cell 2.utilization', factor: 0.01 }] }; A.run('showLive');`,
    };
    for (const [id, steps] of Object.entries(smart)) {
      await app.run(`${steps} await T.sleep(500); return 1;`, 40000);
      const shot = await app.main.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
      fs.writeFileSync(path.join(dir, `smart-${id}.jpg`), Buffer.from(shot.result.data, 'base64'));
      console.log(`${lang} smart-${id}.jpg`);
    }
    const errors = app.takeErrors();
    if (errors.length) console.log('page errors:', errors);
  }
  await app.run(`A.actions.updateSettings({ language: 'ko' }); return 1;`);
} finally {
  await app.stop();
}
spawnSync(process.execPath, [path.join(root, 'scripts', 'build-docs.mjs')], { cwd: root, stdio: 'inherit' });
