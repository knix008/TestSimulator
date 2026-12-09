// The jobs of runner.html, chosen by ?job=:
//
//   folder&folder=unit|static               every test/<folder>/*.test.js, each file in its own frame
//                                           (its own modules, as its own process had them before)
//   file&path=test/unit/x.test.js           one test file (inside the frame of a folder job)
//   e2e&suite=web|desktop|tutorial          the end-to-end cases (test/e2e/)
//   hooks                                   the installer hooks against a fake installation (test/installer/)
//   samples                                 the sample designs and templates → samples/
//   tutorial&mode=docs|video|check          the tutorial in the real app → pictures + documents, MyAppDesigner-Tutorial.mp4
//
// &filter=<regex> keeps only the tests (or cases) whose "group name" matches. Results, log lines and
// progress go to xtask as they happen (emit); the job ends with { type: 'done' }.
import { emit, info } from './host.js';
import { describeError, run as runTests } from './node/test.js';
import path from './node/path.js';

const FILE_LIMIT_MS = 15 * 60 * 1000;

export async function main(params) {
  const job = params.get('job');
  const filterText = params.get('filter') || '';
  const filter = filterText ? new RegExp(filterText, 'i') : null;
  if (job === 'file') {
    await runFile(params.get('path'), filter);
    return;
  }
  emit({ type: 'hello', job });
  try {
    if (job === 'folder') await runFolder(params.get('folder'), filterText);
    else if (job === 'e2e') await (await import('./jobs/e2e.js')).run(params.get('suite'), filter);
    else if (job === 'hooks') await (await import('./jobs/hooks.js')).run();
    else if (job === 'samples') await (await import('./jobs/samples.js')).run();
    else if (job === 'tutorial') await (await import('./jobs/tutorial.js')).run(params.get('mode') || 'docs');
    else throw new Error(`unknown job ${job}`);
    emit({ type: 'done' });
  } catch (error) {
    emit({ type: 'done', error: describeError(error) });
  }
}

/** One test file: import it (its tests register themselves), then run them. */
async function runFile(file, filter) {
  const group = path.basename(file, '.test.js');
  try {
    await import(`/${file}`);
  } catch (error) {
    emit({ type: 'result', group, name: 'the test file loads', ok: false, skipped: false, ms: 0, error: describeError(error) });
    window.parent.postMessage({ kind: 'file-done' }, '*');
    return;
  }
  await runTests((result) => emit({ type: 'result', group, ...result }), filter);
  window.parent.postMessage({ kind: 'file-done' }, '*');
}

/** Every *.test.js of test/<folder>, one frame each, one after another. */
async function runFolder(folder, filterText) {
  const { readdirSync } = await import('./node/fs.js');
  const files = readdirSync(path.join(info.root, 'test', folder)).filter((name) => name.endsWith('.test.js'));
  for (const name of files) {
    emit({ type: 'spin', text: `${folder} · ${name}` });
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:1280px;height:800px;border:0;position:absolute;left:0;top:0';
    const finished = new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ error: `no answer after ${FILE_LIMIT_MS / 60000} minutes` }), FILE_LIMIT_MS);
      const listener = (event) => {
        if (event.source !== frame.contentWindow || event.data?.kind !== 'file-done') return;
        clearTimeout(timer);
        window.removeEventListener('message', listener);
        resolve(event.data);
      };
      window.addEventListener('message', listener);
    });
    frame.src = `runner.html?job=file&path=${encodeURIComponent(`test/${folder}/${name}`)}${filterText ? `&filter=${encodeURIComponent(filterText)}` : ''}`;
    document.body.append(frame);
    const answer = await finished;
    if (answer.error) emit({ type: 'result', group: path.basename(name, '.test.js'), name: 'the test file runs', ok: false, skipped: false, ms: 0, error: String(answer.error) });
    frame.remove();
  }
}
