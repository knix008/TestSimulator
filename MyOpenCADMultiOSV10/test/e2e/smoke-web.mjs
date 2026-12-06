// A quick look at the web build: starts it in headless Edge/Chrome, opens samples and workbenches, records
// every page error and console error, and saves screenshots to test-results/smoke/.
//   node test/e2e/smoke-web.mjs [--samples all|<id,id>] [--shots]
import fs from 'node:fs';
import path from 'node:path';
import { WebApp } from './web.harness.mjs';
import { root } from './harness.mjs';
import { sleep } from './cdp.mjs';

const args = process.argv.slice(2);
const shots = args.includes('--shots');
const sampleArg = args.includes('--samples') ? args[args.indexOf('--samples') + 1] : null;
const outDir = path.join(root, 'test-results', 'smoke');
fs.mkdirSync(outDir, { recursive: true });

const app = new WebApp();
const errors = [];
const log = (...a) => console.log(...a);
try {
  await app.start();
  const page = app.main;
  await page.send('Runtime.enable');
  page.on('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`));
  page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(`console: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`); });
  const ev = (expr) => page.eval(expr);
  const shot = async (name) => { if (shots) await page.screenshot(path.join(outDir, `${name}.png`)); };
  const notices = () => ev(`JSON.stringify(window.__myopencad.state.report.filter((r) => r.kind === 'error').map((r) => r.text))`);

  await sleep(1500);
  await ev(`window.__myopencad.actions.updateSettings({ showWelcome: false }); Promise.resolve(window.__myopencad.popups.closeAll?.()).then(() => 1)`);
  await sleep(400);
  await shot('01-start');
  log('start page:', await ev(`Boolean(document.querySelector('.start-hero'))`));

  const ids = JSON.parse(await ev(`JSON.stringify((window.__myopencad.samples ?? []).map((s) => s.id))`) || '[]');
  const wanted = sampleArg && sampleArg !== 'all' ? sampleArg.split(',') : ids.length ? (sampleArg === 'all' ? ids : ids.slice(0, 6)) : ['flange'];
  for (const id of wanted) {
    const t0 = Date.now();
    await ev(`window.__myopencad.actions.openSample(${JSON.stringify(id)}).then(() => 1)`);
    await page.waitFor(`!window.__myopencad.state.busy`, { timeout: 60000 }).catch(() => {});
    await sleep(400);
    const info = JSON.parse(await ev(`JSON.stringify((() => { const d = window.__myopencad.api.doc(); return { objects: d?.list().length ?? 0, errors: d ? d.list().filter((o) => d.results.get(o.name)?.error).map((o) => o.name + ': ' + d.results.get(o.name).error) : [], wb: window.__myopencad.state.workbench }; })())`));
    log(`sample ${id}: ${info.objects} objects, wb ${info.wb}, ${Date.now() - t0} ms${info.errors.length ? ` ERRORS ${info.errors.join('; ')}` : ''}`);
    if (info.errors.length) errors.push(`sample ${id}: ${info.errors.join('; ')}`);
    await shot(`sample-${id}`);
  }

  for (const wb of ['part', 'sketcher', 'partdesign', 'spreadsheet', 'scad', 'mesh', 'points', 'draft']) {
    await ev(`window.__myopencad.actions.setWorkbench(${JSON.stringify(wb)}); 1`);
    await sleep(250);
    const w = JSON.parse(await ev(`JSON.stringify({ buttons: document.querySelectorAll('#toolbar .tool-button').length, toolbarH: document.querySelector('#toolbar').getBoundingClientRect().height, scrollW: document.querySelector('#toolbar').scrollWidth, clientW: document.querySelector('#toolbar').clientWidth })`));
    log(`workbench ${wb}: ${w.buttons} buttons, toolbar ${w.toolbarH}px, overflow ${w.scrollW > w.clientW + 1}`);
    await shot(`wb-${wb}`);
  }

  // Popups and menus
  for (const cmd of ['std.settings', 'help.about']) {
    await ev(`window.__myopencad.run(${JSON.stringify(cmd)}); 1`);
    await sleep(1200);
    await shot(`popup-${cmd}`);
    await ev(`window.__myopencad.popups.closeAll?.(); 1`);
    await sleep(300);
  }

  const reportErrors = JSON.parse(await notices() || '[]');
  errors.push(...reportErrors.map((e) => `report: ${e}`));
} catch (error) {
  errors.push(`smoke: ${error.stack ?? error}`);
} finally {
  await app.stop();
}
log(errors.length ? `\n${errors.length} problem(s):\n${errors.map((e) => `  - ${e}`).join('\n')}` : '\nno errors');
process.exit(errors.length ? 1 : 0);
