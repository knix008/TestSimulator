// Results of a test script (test/gui.mjs, test/desktop.mjs). Under npm test (MYSVGEDITOR_TEST_EVENTS=1)
// each finished test goes to scripts/test.mjs as one "@@result {json}" line and that runner draws
// it; run on its own, the script draws the same coloured, aligned lines itself (test/format.mjs).
// The results are also saved as JSON in test-results/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { c, line, liveHeader, liveRow, categoryFooter, resultsTable, summaryTable, splitName } from './format.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const events = process.env.MYSVGEDITOR_TEST_EVENTS === '1';
let started = 0;
let count = 0;

/** Call once before the first test: the title and the column header (standalone only). */
export function begin(stage) {
  started = performance.now();
  count = 0;
  if (events) return;
  line();
  line(`${c.cyan('▌')} ${c.bold(c.cyan(stage))}`);
  liveHeader();
}

/** A test just finished: { name, ok, ms, reason?, skipped? }. */
export function progress(result) {
  count += 1;
  const shown = { ...result, ...splitName(result.name, 'general') };
  if (events) {
    process.stdout.write(`@@result ${JSON.stringify(shown)}\n`);
    return;
  }
  liveRow(shown, count, performance.now() - started);
}

/** results: [{ name, ok, ms, reason?, skipped? }] */
export function report(stage, results) {
  const shown = results.map((r) => ({ ...r, ...splitName(r.name, 'general') }));
  const ms = results.reduce((s, r) => s + (r.ms ?? 0), 0);
  if (!events) {
    categoryFooter(shown, ms);
    resultsTable(stage, shown, ms);
    summaryTable([{ id: stage, title: stage, results: shown, ms }], performance.now() - started);
  }
  const passed = results.filter((r) => r.ok && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed = results.filter((r) => !r.ok).length;
  fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
  const file = path.join(root, 'test-results', `${stage.replace(/[^\w]+/g, '-').toLowerCase()}.json`);
  fs.writeFileSync(file, JSON.stringify({ stage, passed, failed, skipped, ms, results }, null, 2));
}
