// The end-to-end cases (test/e2e/*.suite.mjs) against the web build in a headless browser or the
// real desktop app, and the tutorial check: every step of the in-app tutorial in the desktop app.
// xtask has built what they need before (dist/ for web, the app for desktop and tutorial).
import { emit } from '../host.js';
import { describeError } from '../node/test.js';

const now = () => performance.now();
const result = (group, name, ok, ms, extra = {}) => emit({ type: 'result', group, name, ok, skipped: false, ms, error: null, ...extra });

async function runCases(cases, context, label, filter) {
  for (const testCase of cases) {
    const full = `${testCase.group ?? ''} ${testCase.name}`;
    if (filter && !filter.test(full)) continue;
    emit({ type: 'spin', text: `${label} · ${testCase.group ? `${testCase.group} › ` : ''}${testCase.name}` });
    // A long case reports where it is (the runner stops a job that says nothing for minutes).
    context.progress = (text) => emit({ type: 'spin', text: `${label} · ${testCase.name} · ${text}` });
    const start = now();
    try {
      const outcome = await testCase.run(context);
      result(testCase.group ?? '', testCase.name, true, now() - start, { skipped: outcome?.skipped ?? false });
    } catch (error) {
      result(testCase.group ?? '', testCase.name, false, now() - start, { error: describeError(error) });
      await context.recover?.();
    }
  }
}

async function runWeb(filter) {
  const { WebApp } = await import('/test/e2e/web.harness.mjs');
  const { cases } = await import('/test/e2e/web.suite.mjs');
  const app = new WebApp();
  const launched = now();
  emit({ type: 'spin', text: 'starting a headless browser with the web build…' });
  try {
    await app.start();
    result('launch', 'browser started, page open', true, now() - launched);
  } catch (error) {
    result('launch', 'browser started, page open', false, now() - launched, { error: describeError(error) });
    await app.stop();
    return;
  }
  await runCases(cases, app, 'E2E · web', filter);
  await app.stop();
}

async function runDesktop(filter) {
  const { App } = await import('/test/e2e/harness.mjs');
  const { cases } = await import('/test/e2e/desktop.suite.mjs');
  emit({ type: 'spin', text: 'starting the app…' });
  const app = new App();
  const launched = now();
  try {
    await app.start();
    result('launch', 'app started, DevTools connected', true, now() - launched);
  } catch (error) {
    result('launch', 'app started, DevTools connected', false, now() - launched, { error: describeError(error) });
    await app.stop();
    return;
  }
  app.recover = async () => {
    try {
      if (app.process.exitCode != null) await app.launch();
      await app.main.eval(`window.__myappdesigner.popups.closeAll().then(() => 1)`);
    } catch {
      await app.restart().catch(() => {});
    }
  };
  await runCases(cases, app, 'E2E · desktop', filter);
  await app.stop();
}

/** Every tutorial step in the real desktop app; a step fails on a page error or an error popup. */
async function runTutorial(filter) {
  const { App } = await import('/test/e2e/harness.mjs');
  const app = new App();
  emit({ type: 'spin', text: 'starting the app…' });
  try {
    await app.start();
  } catch (error) {
    result('launch', 'app started', false, 0, { error: describeError(error) });
    await app.stop();
    return;
  }
  try {
    const P = 'window.__myappdesigner';
    await app.main.eval(`${P}.popups.closeAll().then(() => 1)`);
    const steps = await app.main.eval(`(async () => (await import('/src/ui/tutorial.js')).STEPS.map((s) => ({ id: s.id, chapter: s.chapter })))()`);
    await app.main.eval(`${P}.actions.startTutorial(); 1`);
    for (let i = 0; i < steps.length; i++) {
      const start = now();
      const name = `${String(i + 1).padStart(2, '0')} ${steps[i].id}`;
      emit({ type: 'spin', text: `tutorial ${i + 1}/${steps.length} · ${steps[i].id}` });
      app.main.errors.length = 0;
      try {
        if (i > 0) await app.main.eval(`${P}.tutorial().next(); 1`);
        // active too: before the tour has started, its state already reads "step 0, not busy".
        await app.main.waitFor(`${P}.tutorial().state().active && ${P}.tutorial().state().index === ${i} && !${P}.tutorial().state().busy`, { timeout: 30000 });
        const target = await app.main.waitFor(`Boolean(document.querySelector('.tour-outline'))`, { timeout: 3000 }).then(() => true, () => false);
        const popupError = await app.main.eval(`(() => { const f = document.querySelector('.web-popup-error iframe'); return f?.contentDocument?.querySelector('#error-detail')?.value ?? ''; })()`);
        if (app.main.errors.length) throw new Error(app.main.errors.join('\n'));
        if (popupError) throw new Error(popupError);
        if (!filter || filter.test(`${steps[i].chapter} ${name}`)) result(steps[i].chapter, `${name}${target ? '' : ' (nothing outlined)'}`, target, now() - start, { error: target ? null : 'the step outlines nothing' });
      } catch (error) {
        result(steps[i].chapter, name, false, now() - start, { error: describeError(error) });
      }
    }
    const end = now();
    await app.main.eval(`${P}.tutorial().stop().then(() => 1)`);
    const restored = await app.main.eval(`${P}.state.settings.tutorialDone === true && !document.querySelector('#tutorial-layer.active') && !${P}.popups.inline`);
    result('cleanup', 'afterwards the settings and the screen are as before (tutorial tab closed, popups OS windows again)', restored, now() - end, { error: restored ? null : 'not restored' });
  } finally {
    await app.stop();
  }
}

export async function run(suite, filter) {
  if (suite === 'web') await runWeb(filter);
  else if (suite === 'desktop') await runDesktop(filter);
  else if (suite === 'tutorial') await runTutorial(filter);
  else throw new Error(`unknown suite ${suite}`);
}
