// The jobs of runner.html, chosen by ?job=:
//
//   unit                              every test/*.test.js(x), each file in a frame (modules) of its own
//   file&path=test/x.test.js          one of them (inside its frame)
//   print3d&app=…                     test/e2e/print3d-menus.mjs against the web version at `app`
//   web&app=…&engine=…                test/e2e/smoke.mjs, with the engine at `engine`
//   desktop&exe=…                     test/e2e/desktop.mjs: the real app
//   samples&what=…&engine=…           jobs/samples.js
//   guide&only=…&app=…&engine=…       jobs/guide.js
//
// &filter=<regex> keeps only the tests whose "group name" matches. Results, log lines and progress
// go to xtask as they happen (emit); the job ends with { type: 'done' }.
import { emit, info } from './host.js';
import path from './node/path.js';
import { afterEach, beforeEach, run as runTests } from './vitest.js';

const describeError = (e) => String(e?.stack ?? e);
const E2E = { print3d: 'print3d-menus', web: 'smoke', desktop: 'desktop' };

export async function main(params) {
  const job = params.get('job');
  const filter = params.get('filter') ? new RegExp(params.get('filter'), 'i') : null;
  if (job === 'file') return runFile(params.get('path'), filter);
  emit({ type: 'hello', job });
  const given = Object.fromEntries(params);
  const log = (text) => emit({ type: 'log', text });
  try {
    if (job === 'unit') await runUnit(params.get('filter') || '');
    else if (E2E[job]) await runSteps(job, given, filter);
    else if (job === 'samples' || job === 'guide') await (await import(`./jobs/${job}.js`)).run({ ...given, log });
    else throw new Error(`unknown job ${job}`);
    emit({ type: 'done' });
  } catch (error) {
    emit({ type: 'done', error: describeError(error) });
  }
  return undefined;
}

/** The end-to-end steps: each builds on the ones before, so a filter only hides the others' results. */
async function runSteps(job, given, filter) {
  const step = async (name, fn) => {
    emit({ type: 'spin', text: `${job} · ${name}` });
    const start = performance.now();
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    if (error || !filter || filter.test(`${job} ${name}`)) emit({ type: 'result', group: job, name, ok: !error, skipped: false, ms: performance.now() - start, error: error && describeError(error) });
  };
  await (await import(`/test/e2e/${E2E[job]}.mjs`)).run({ ...given, step });
}

/** One test file: import it (its tests register themselves), then run them. */
async function runFile(file, filter) {
  const group = path.basename(file).replace(/\.test\.jsx?$/, '');
  const { cleanup } = await import('./testing-library.js');
  beforeEach(() => { localStorage.clear(); });
  afterEach(cleanup);
  try {
    await import(`/${file}`);
    await runTests((r) => emit({ type: 'result', ...r, group, name: r.group ? `${r.group} › ${r.name}` : r.name }), filter);
  } catch (error) {
    emit({ type: 'result', group, name: 'the test file loads', ok: false, skipped: false, ms: 0, error: describeError(error) });
  }
  window.parent.postMessage({ kind: 'file-done' }, '*');
}

async function runUnit(filter) {
  const { readdirSync } = await import('./node/fs.js');
  for (const name of readdirSync(path.join(info.root, 'test')).filter((n) => /\.test\.jsx?$/.test(n))) {
    emit({ type: 'spin', text: name });
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:1280px;height:800px;border:0;position:absolute;left:0;top:0';
    const finished = new Promise((resolve) => {
      const listener = (event) => {
        if (event.source !== frame.contentWindow || event.data?.kind !== 'file-done') return;
        window.removeEventListener('message', listener);
        resolve(event.data.error);
      };
      window.addEventListener('message', listener);
    });
    frame.src = `runner.html?job=file&path=${encodeURIComponent(`test/${name}`)}&filter=${encodeURIComponent(filter)}`;
    document.body.append(frame);
    const error = await finished;
    if (error) emit({ type: 'result', group: name, name: 'the test file runs', ok: false, skipped: false, ms: 0, error });
    frame.remove();
  }
}
