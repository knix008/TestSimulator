// The end-to-end cases (test/e2e/*.suite.mjs) against the web build in a headless browser or the
// real desktop app, and the documents check: every screen of the guide and the tutorial in the desktop app.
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
      await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`);
    } catch {
      await app.restart().catch(() => {});
    }
  };
  await runCases(cases, app, 'E2E · desktop', filter);
  await app.stop();
}

/** Every screen of the user's guide and the tutorial (test/e2e/doc-steps.mjs) in the real desktop app; a step fails on a page error or an error popup. */
async function runTutorial(filter) {
  const { App } = await import('/test/e2e/harness.mjs');
  const { STEPS, prepare, closePopups } = await import('/test/e2e/doc-steps.mjs');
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
    await prepare(app, 'ko');
    for (let i = 0; i < STEPS.length; i++) {
      const step = STEPS[i];
      const name = `${String(i + 1).padStart(2, '0')} ${step.id}`;
      if (filter && !filter.test(`documents ${name}`)) continue;
      emit({ type: 'spin', text: `documents ${i + 1}/${STEPS.length} · ${step.id}` });
      const start = now();
      app.main.errors.length = 0;
      try {
        const target = await step.run(app);
        if (target !== 'main') target.close();
        if (await app.hasPopup('error')) throw new Error('an error popup');
        if (app.main.errors.length) throw new Error(app.main.errors.join('\n'));
        result('documents', name, true, now() - start);
      } catch (error) {
        result('documents', name, false, now() - start, { error: describeError(error) });
        await closePopups(app).catch(() => {});
      }
    }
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
