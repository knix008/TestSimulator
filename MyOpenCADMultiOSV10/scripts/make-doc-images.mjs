// npm run doc:images — the screen pictures of the user's guide and the tutorial (doc/images/{ko,en}/*.webp).
// Drives the web build in headless Edge/Chrome (the same harness as the web E2E tests), sets up each scene
// through the app's test hook and real input, and saves one picture per scene and language.
//   node scripts/make-doc-images.mjs [--only name,name] [--lang ko|en] [--no-build]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { sleep } from '../test/e2e/cdp.mjs';
import { root } from '../test/e2e/harness.mjs';
import { WebApp } from '../test/e2e/web.harness.mjs';

const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const only = arg('--only')?.split(',') ?? null;
const languages = arg('--lang') ? [arg('--lang')] : ['ko', 'en'];
if (!args.includes('--no-build')) {
  const built = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const W = (app, expression) => app.main.eval(`(async () => { const w = window.__myopencad; const a = w.actions; const api = w.api; const doc = api.doc(); return ${expression}; })()`);
const idle = (app) => app.main.waitFor(`!window.__myopencad.state.busy`, { timeout: 60000 }).catch(() => {});

async function reset(app) {
  await W(app, `w.popups.closeAll().then(() => 1)`).catch(() => {});
  await W(app, `(() => { api.addons?.close?.(); if (api.isEditingSketch()) a.leaveSketch(false); w.tutorial()?.state?.().active && w.tutorial().stop(); for (const tab of [...w.state.docs]) a.closeDoc(tab, { force: true }); a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true, displayStyle: 'shadedEdges', showRulers: true, showGrid: true, showScaleBar: true, scaleBarPos: null }); return 1; })()`);
  await sleep(250);
}
async function sample(app, id, { select = null } = {}) {
  await reset(app);
  await W(app, `a.openSample(${JSON.stringify(id)}).then(() => 1)`);
  await idle(app);
  if (select) await W(app, `(() => { a.select(${JSON.stringify(select)}.map((s) => typeof s === 'string' ? { obj: s, sub: '' } : s)); return 1; })()`);
  await sleep(700);
}
const lastOf = (app, type) => W(app, `doc.list().filter((o) => o.type === ${JSON.stringify(type)}).at(-1)?.name ?? null`);
const view = (app, name) => W(app, `(() => { w.viewport().setView(${JSON.stringify(name)}, { animate: false, fit: true }); return 1; })()`);
const frameOpen = (app, kind) => app.waitFrame(kind, 'true', 15000).then(() => sleep(700));

/** A part made step by step in the tutorial (new → body → sketch → pad → pocket → fillet). */
async function tutorialPart(app, upTo) {
  await reset(app);
  await W(app, `(() => { a.newDocument(); a.setWorkbench('partdesign'); return 1; })()`);
  await W(app, `Promise.resolve(w.run('pd.body')).then(() => 1)`);
  if (await W(app, `Boolean(document.querySelector('[data-task-ok]'))`)) await W(app, `(() => { document.querySelector('[data-task-ok]').click(); return 1; })()`);
  await idle(app);
  if (upTo === 'plane') { W(app, `a.newSketch().then(() => 1)`).catch(() => {}); await app.main.waitFor(`Boolean(document.querySelector('[data-task-ok]'))`); await sleep(500); return; }
  const sk = await W(app, `(async () => { const m = w.sketchKit; const g = m.createSketchGeometry(); m.addRectangle(g, -30, -20, 30, 20); const n = await a.create('sketch', { props: { MapMode: 'XY', Geometry: g }, body: true }); return n; })()`);
  if (upTo === 'sketch') { await W(app, `a.editSketch(${JSON.stringify(sk)}).then(() => 1)`); await sleep(900); return; }
  await W(app, `(() => { a.select([{ obj: ${JSON.stringify(sk)} }]); return 1; })()`);
  await W(app, `Promise.resolve(w.run('pd.pad')).then(() => 1)`);
  await idle(app);
  if (upTo === 'pad') { await view(app, 'iso'); await sleep(700); return; }
  await W(app, `(() => { document.querySelector('[data-task-ok]')?.click(); return 1; })()`);
  await idle(app);
  const pad = await lastOf(app, 'pd.pad');
  const hole = await W(app, `(async () => { const m = w.sketchKit; const g = m.createSketchGeometry(); m.addCircle(g, 0, 0, 8); const n = await a.create('sketch', { props: { MapMode: 'XY', AttachmentOffset: { base: [0, 0, 10], axis: [0, 0, 1], angle: 0 }, Geometry: g }, body: true }); return n; })()`);
  await W(app, `(() => { a.select([{ obj: ${JSON.stringify(hole)} }]); return 1; })()`);
  await W(app, `Promise.resolve(w.run('pd.pocket')).then(() => 1)`);
  await idle(app);
  if (upTo === 'pocket') { await view(app, 'iso'); await sleep(700); return; }
  await W(app, `(() => { document.querySelector('[data-task-ok]')?.click(); return 1; })()`);
  await idle(app);
  const pocket = await lastOf(app, 'pd.pocket');
  await W(app, `(() => { a.select([{ obj: ${JSON.stringify(pocket)}, sub: 'Edge1' }, { obj: ${JSON.stringify(pocket)}, sub: 'Edge3' }, { obj: ${JSON.stringify(pocket)}, sub: 'Edge5' }, { obj: ${JSON.stringify(pocket)}, sub: 'Edge7' }]); return 1; })()`);
  await W(app, `Promise.resolve(w.run('pd.fillet')).then(() => 1)`);
  await idle(app);
  await view(app, 'iso');
  await sleep(900);
  void pad;
}

/** name → scene. Names starting with "t-" belong to the tutorial, the others to the user's guide. */
const SHOTS = {
  'start': async (app) => { await reset(app); await W(app, `(() => { a.showStartPage(true); document.querySelector('.start-scroll') && (document.querySelector('.start-scroll').scrollTop = 0); return 1; })()`); await sleep(1500); },
  'window': async (app) => { await sample(app, 'flange'); await view(app, 'iso'); await sleep(500); },
  'workbench-menu': async (app) => { await sample(app, 'flange'); await W(app, `(() => { document.querySelector('[data-workbench-picker]').click(); return 1; })()`); await frameOpen(app, 'menu'); },
  'menu-file': async (app) => { await sample(app, 'flange'); await W(app, `(() => { document.querySelector('#menubar [data-menu]').click(); return 1; })()`); await frameOpen(app, 'menu'); },
  'pick-face': async (app) => {
    await sample(app, 'bracket'); await view(app, 'iso'); await sleep(400);
    const top = await W(app, `(() => { const n = doc.list().filter((o) => doc.results.get(o.name)?.shape && o.view.Visibility !== false).at(-1).name; return { n, faces: doc.results.get(n).shape.faces.length }; })()`);
    await W(app, `(() => { a.select([{ obj: ${JSON.stringify(top.n)}, sub: 'Face1' }]); return 1; })()`);
    await sleep(500);
  },
  'guides': async (app) => {
    await sample(app, 'bracket'); await view(app, 'top'); await sleep(500);
    const r = await W(app, `(() => { const b = document.querySelector('#viewport-host .vp-canvas').getBoundingClientRect(); return { x: b.left + b.width * 0.42, y: b.top + b.height * 0.9 }; })()`);
    await app.main.mouse('mouseMoved', r.x, r.y, { button: 'none' });
    await sleep(400);
  },
  'styles-wireframe': async (app) => { await sample(app, 'hex-nut'); await W(app, `(() => { a.updateSettings({ displayStyle: 'hiddenVisible' }); return 1; })()`); await view(app, 'iso'); await sleep(600); },
  'part-primitives': async (app) => { await sample(app, 'primitives'); await view(app, 'iso'); },
  'part-boolean': async (app) => { await sample(app, 'csg-block'); await view(app, 'iso'); },
  'part-revolve': async (app) => { await sample(app, 'revolved-vase'); await view(app, 'front'); },
  'part-loft': async (app) => { await sample(app, 'part-loft'); await view(app, 'iso'); },
  'sketch-edit': async (app) => { await sample(app, 'plate-pattern'); const s = await lastOf(app, 'sketch'); await W(app, `a.editSketch(${JSON.stringify(s)}).then(() => 1)`); await sleep(1000); },
  'pd-pad-task': async (app) => { await sample(app, 'bracket'); const p = await lastOf(app, 'pd.pad'); await W(app, `(() => { api.openTask(${JSON.stringify(p)}); return 1; })()`); await sleep(800); },
  'pd-features': async (app) => { await sample(app, 'pd-shell-cup'); await view(app, 'iso'); },
  'pd-hole': async (app) => { await sample(app, 'pd-counterbore'); await view(app, 'iso'); },
  'pd-pattern': async (app) => { await sample(app, 'plate-pattern'); await view(app, 'iso'); },
  'pd-gear': async (app) => { await sample(app, 'pd-gear-blank'); await view(app, 'iso'); },
  'scad-code': async (app) => { await sample(app, 'scad-module'); const s = await lastOf(app, 'scad.code'); if (s) await W(app, `(() => { a.select([{ obj: ${JSON.stringify(s)} }]); return 1; })()`); await view(app, 'iso'); await sleep(400); },
  'scad-extrude': async (app) => { await sample(app, 'scad-extrude'); await view(app, 'iso'); },
  'sheet': async (app) => { await sample(app, 'sheet-table'); await sleep(600); },
  'sheet-driven': async (app) => { await sample(app, 'sheet-driven-box'); await view(app, 'iso'); },
  'draft-plan': async (app) => { await sample(app, 'draft-plan'); },
  'draft-arrays': async (app) => { await sample(app, 'draft-arrays'); },
  'mesh': async (app) => { await sample(app, 'mesh-from-shape'); await view(app, 'iso'); },
  'points': async (app) => { await sample(app, 'points-sampled'); await view(app, 'iso'); },
  'wb-surface': async (app) => { await sample(app, 'srf-filling-sections'); await idle(app); await sleep(600); },
  'wb-sheetmetal': async (app) => { await sample(app, 'sm-enclosure'); await idle(app); await sleep(600); },
  'wb-arch': async (app) => { await sample(app, 'arch-house'); await idle(app); await sleep(600); },
  'wb-reverse': async (app) => { await sample(app, 'rev-fit-cloud'); await idle(app); await sleep(600); },
  'wb-assembly': async (app) => { await sample(app, 'asm-pivot-arm'); await idle(app); await sleep(600); },
  'wb-cam': async (app) => { await sample(app, 'cam-plate-job'); await idle(app); await sleep(600); },
  'wb-fem': async (app) => { await sample(app, 'fem-cantilever'); await idle(app); await sleep(600); },
  'wb-material': async (app) => { await sample(app, 'mat-mass-table'); await idle(app); await sleep(600); },
  'wb-inspection': async (app) => { await sample(app, 'ins-worn-shaft'); await idle(app); await sleep(600); },
  'wb-robot': async (app) => { await sample(app, 'rob-pick-place'); await idle(app); await sleep(600); },
  'wb-render': async (app) => { await sample(app, 'render-still-life'); await idle(app); await W(app, `Promise.resolve(w.run('render.preview')).then(() => 1)`).catch(() => {}); await app.main.waitFor(`(() => { const j = window.__myopencadRender?.currentJob(); return Boolean(j && j.status === 'done'); })()`, { timeout: 60000 }).catch(() => {}); await sleep(1200); },
  'wb-image': async (app) => { await sample(app, 'image-trace'); await idle(app); await view(app, 'top'); await sleep(900); },
  'wb-plot': async (app) => { await sample(app, 'plot-measurements'); await idle(app); await app.main.waitFor(`Boolean(document.querySelector('.pl-stage svg .plot-series'))`, { timeout: 20000 }).catch(() => {}); await sleep(800); },
  'addons': async (app) => { await sample(app, 'flange'); W(app, `Promise.resolve(w.run('tools.addonManager')).then(() => 1)`).catch(() => {}); await app.main.waitFor(`Boolean(document.querySelector('.addon-manager [data-addon]'))`, { timeout: 10000 }).catch(() => {}); await sleep(600); },
  'wb-techdraw': async (app) => { await sample(app, 'td-projection'); await idle(app); await app.main.waitFor(`Boolean(document.querySelector('.pv-canvas svg'))`, { timeout: 20000 }).catch(() => {}); await sleep(1200); },
  'console': async (app) => {
    await sample(app, 'csg-block');
    await W(app, `(() => { w.state.bottomTab = 'console'; a.updateSettings({ showBottomPanel: true }); return 1; })()`);
    await W(app, `a.runScript("doc.list().map((o) => o.label).join(', ')").then(() => 1)`);
    await W(app, `a.runScript("app.create('part.sphere', { props: { Radius: 6, Placement: { base: [70, 20, 10], axis: [0, 0, 1], angle: 0 } } })").then(() => 1)`);
    await idle(app); await sleep(600);
  },
  'settings': async (app) => { await sample(app, 'flange'); W(app, `Promise.resolve(w.run('std.settings')).then(() => 1)`).catch(() => {}); await frameOpen(app, 'settings'); },
  'settings-view': async (app) => { await sample(app, 'flange'); W(app, `w.popups.open('settings', { tab: 'view3d' }).then(() => 1)`).catch(() => {}); await frameOpen(app, 'settings'); },
  'print': async (app) => { await sample(app, 'bracket'); await view(app, 'iso'); W(app, `Promise.resolve(w.run('std.print')).then(() => 1)`).catch(() => {}); await frameOpen(app, 'print'); await sleep(800); },
  'about': async (app) => { await sample(app, 'flange'); W(app, `Promise.resolve(w.run('help.about')).then(() => 1)`).catch(() => {}); await frameOpen(app, 'about'); },
  'tutorial-tour': async (app) => { await reset(app); await W(app, `Promise.resolve(a.startTutorial()).then(() => 1)`); await app.main.waitFor(`window.__myopencad.tutorial().state().active && !window.__myopencad.tutorial().state().busy`, { timeout: 30000 }); await W(app, `(() => { w.tutorial().next(); return 1; })()`); await sleep(2500); },
  't-new': async (app) => { await reset(app); await W(app, `(() => { a.newDocument(); a.setWorkbench('partdesign'); return 1; })()`); await sleep(600); },
  't-plane': async (app) => tutorialPart(app, 'plane'),
  't-sketch': async (app) => tutorialPart(app, 'sketch'),
  't-pad': async (app) => tutorialPart(app, 'pad'),
  't-pocket': async (app) => tutorialPart(app, 'pocket'),
  't-fillet': async (app) => tutorialPart(app, 'fillet'),
  't-scad': async (app) => { await reset(app); await W(app, `(() => { a.newDocument(); a.setWorkbench('scad'); return 1; })()`); await W(app, `a.create('scad.code', { props: { Code: 'difference() {\\n  cube([40, 30, 10]);\\n  for (x = [10 : 10 : 30]) translate([x, 15, -1]) cylinder(h = 12, r = 3, $fn = 32);\\n}' } })`); await idle(app); await view(app, 'iso'); await sleep(600); },
  't-sheet': async (app) => { await sample(app, 'sheet-driven-box'); await view(app, 'iso'); },
};

const outRoot = path.join(root, 'doc', 'images');
const app = new WebApp();
const made = [];
try {
  await app.start();
  await sleep(1200);
  await W(app, `(() => { a.updateSettings({ showWelcome: false, tutorialOffered: true }); return w.popups.closeAll().then(() => 1); })()`);
  for (const lang of languages) {
    // A fresh report per language: lines written in the other language would show in the pictures.
    await W(app, `(() => { a.updateSettings({ language: ${JSON.stringify(lang)} }); document.querySelector('[data-report-clear]')?.click(); return 1; })()`);
    fs.mkdirSync(path.join(outRoot, lang), { recursive: true });
    for (const [name, scene] of Object.entries(SHOTS)) {
      if (only && !only.includes(name)) continue;
      try {
        await scene(app);
        const png = path.join(outRoot, lang, `${name}.png`);
        await app.main.screenshot(png);
        const webp = png.replace(/\.png$/, '.webp');
        await sharp(png).webp({ quality: 82 }).toFile(webp);
        fs.rmSync(png);
        made.push(path.relative(root, webp));
        console.log(`  ${lang}/${name}.webp`);
      } catch (error) {
        console.log(`  ${lang}/${name}: FAILED ${error.message}`);
      }
    }
  }
  await reset(app);
} finally {
  await app.stop();
}
console.log(`${made.length} pictures in doc/images/`);
