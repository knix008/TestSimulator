// Opens the web build, runs the expressions given on the command line (one after another) and prints their results.
//   node test/e2e/probe-web.mjs "expr1" "expr2" …   (async expressions are awaited)
import { WebApp } from './web.harness.mjs';
import { sleep } from './cdp.mjs';
const app = new WebApp();
try {
  await app.start();
  await app.main.eval(`window.__myopencad.actions.updateSettings({ showWelcome: false }); Promise.resolve(window.__myopencad.popups.closeAll?.()).then(() => 1)`);
  for (const expr of process.argv.slice(2)) {
    const out = await app.main.eval(`Promise.resolve((async () => { try { return JSON.stringify(await (${expr})); } catch (e) { return 'THROW ' + (e?.stack ?? e); } })())`);
    console.log('>', expr.slice(0, 80), '\n ', out);
    await sleep(300);
  }
} finally { await app.stop(); }
