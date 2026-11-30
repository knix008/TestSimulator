// A coloured, aligned summary of a test stage, saved as JSON in test-results/ for scripts/test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = { green: '\x1b[32m', red: '\x1b[31m', gray: '\x1b[90m', bold: '\x1b[1m', reset: '\x1b[0m' };

/** results: [{ name, ok, ms, reason?, skipped? }] */
export function report(stage, results) {
  const passed = results.filter((r) => r.ok && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed = results.filter((r) => !r.ok).length;
  const ms = results.reduce((s, r) => s + (r.ms ?? 0), 0);
  console.log(`\n${C.bold}${stage}${C.reset}`);
  console.log(`  ${C.green}PASS ${String(passed).padStart(4)}${C.reset}   ${failed ? C.red : C.gray}FAIL ${String(failed).padStart(4)}${C.reset}   ${C.gray}SKIP ${String(skipped).padStart(4)}   ${(ms / 1000).toFixed(1)} s${C.reset}`);
  for (const r of results.filter((x) => !x.ok)) console.log(`  ${C.red}✘ ${r.name}${C.reset}\n    ${C.gray}${r.reason ?? ''}${C.reset}`);
  fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
  const file = path.join(root, 'test-results', `${stage.replace(/[^\w]+/g, '-').toLowerCase()}.json`);
  fs.writeFileSync(file, JSON.stringify({ stage, passed, failed, skipped, ms, results }, null, 2));
}
