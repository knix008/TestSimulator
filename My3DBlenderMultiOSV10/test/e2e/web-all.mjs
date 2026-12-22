// The web E2E suite in parts that run side by side, each with a dev server and a browser of its own (web.mjs, E2E_SHARD), put together into
// one result: the lines as they come, one "E2E: …" total, and test-results/web/ with every screenshot and results.json.
//   E2E_SHARDS=<n>   that many parts; otherwise up to three, fewer on a small PC, and one with E2E_ONLY.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resultLine, totalsLine } from './report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', '..', 'test-results');
// A browser draws with the processor here (software GL): about six threads and 3 GB each.
const room = Math.min(3, Math.floor(os.cpus().length / 6), Math.floor(os.freemem() / 3e9));
const asked = Number(process.env.E2E_SHARDS);
const shards = Number.isInteger(asked) && asked > 0 ? asked : process.env.E2E_ONLY ? 1 : Math.max(1, room);
const nameOf = (i) => `web-part${i}`;

const running = new Set();
/** How each part ended: its exit code (or signal), and how many cases it had told of by then. */
const ends = new Map();
process.once('exit', () => { for (const child of running) child.kill(); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1));

function part(i) {
  return new Promise((resolve) => {
    fs.rmSync(path.join(out, nameOf(i)), { recursive: true, force: true });
    const child = spawn(process.execPath, [path.join(here, 'web.mjs')], { env: { ...process.env, E2E_SHARD: `${i}/${shards}`, E2E_OUT: nameOf(i) } });
    running.add(child);
    let told = 0;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      let rest = '';
      // Whole lines only, and those of one message together, so that a reason stays under its test. The parts' own totals are left out.
      const show = (lines) => { told += lines.filter((l) => /(PASS|FAIL)  /.test(l)).length; const text = lines.filter((l) => !/E2E: .*\d+ passed/.test(l)).join('\n'); if (text) process.stdout.write(`${text}\n`); };
      stream.on('data', (chunk) => { const lines = (rest + chunk).split(/\r?\n/); rest = lines.pop(); show(lines); });
      stream.on('end', () => { if (rest) show([rest]); });
    }
    child.on('error', (error) => { console.log(String(error)); });
    child.on('close', (code, signal) => { running.delete(child); ends.set(i, { code, signal, told }); resolve(); });
  });
}

if (shards > 1) console.log(`  in ${shards} parts, side by side`);
await Promise.all(Array.from({ length: shards }, (_, i) => part(i + 1)));

const web = path.join(out, 'web');
fs.rmSync(web, { recursive: true, force: true });
fs.mkdirSync(web, { recursive: true });
const results = [];
for (let i = 1; i <= shards; i++) {
  const from = path.join(out, nameOf(i));
  const end = ends.get(i);
  // results.json is written at the very end: without it the part broke off, and its cases must not go missing in silence.
  try { results.push(...JSON.parse(fs.readFileSync(path.join(from, 'results.json'), 'utf8'))); } catch {
    const broken = { name: `part ${i} of ${shards} stopped before its end`, ok: false, error: `after ${end.told} cases, with ${end.signal ?? `exit code ${end.code}${end.code > 255 ? ` (0x${end.code.toString(16)}: the process itself crashed)` : ''}`}` };
    results.push(broken);
    console.log(resultLine({ status: 'fail', name: broken.name, ms: NaN, error: broken.error }));
  }
  if (fs.existsSync(from)) fs.cpSync(from, web, { recursive: true });
  fs.rmSync(from, { recursive: true, force: true });
}
fs.writeFileSync(path.join(web, 'results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok).length;
console.log(totalsLine('E2E', results.length - failed, failed));
process.exit(failed ? 1 : 0);
