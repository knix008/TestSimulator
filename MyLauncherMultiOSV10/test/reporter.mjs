// `npm test` reporter. Everything in English, coloured, in aligned columns.
//
//   while running   a heading per suite (its category and file), then one line per finished test:
//                     #  STATUS  test name ...................................  time
//   at the end      a summary table — one row per suite (category, suite, tests, pass, fail, skip, time,
//                   result) and the total —, the skipped tests with their reason (grey: a skip is not a
//                   warning), and the failures with the first line of their reason (expected / got for an
//                   assertion). The same report without colours goes to test/last-report.txt.
// Run the files one after another (--test-concurrency=1) so the lines of one suite stay together.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const COLOR = !process.env.NO_COLOR && process.env.FORCE_COLOR !== '0';
const paint = (code) => (s) => (COLOR ? `\u001b[${code}m${s}\u001b[0m` : String(s));
const C = { green: paint('32'), red: paint('31'), grey: paint('90'), bold: paint('1'), cyan: paint('36'), magenta: paint('35'), yellow: paint('33'), blue: paint('34'), white: paint('97') };
const strip = (s) => String(s).replace(/\u001b\[[0-9;]*m/g, '');
const wide = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;
const width = (s) => [...strip(s)].reduce((n, ch) => n + (wide.test(ch) ? 2 : 1), 0);
const padEnd = (s, n) => s + ' '.repeat(Math.max(0, n - width(s)));
const padStart = (s, n) => ' '.repeat(Math.max(0, n - width(s))) + s;
const fit = (s, n) => { let out = ''; for (const ch of String(s)) { if (width(out + ch) > n - 1) return `${out}…`; out += ch; } return out; };
const ms = (d) => (d >= 1000 ? `${(d / 1000).toFixed(2)} s` : `${Math.round(d)} ms`);

// Which part of MyLauncher each suite checks.
const CATEGORY = {
  'core.test.mjs': 'Core',
  'manager.test.mjs': 'Manager',
  'pipeline.test.mjs': 'Pipeline',
  'server.test.mjs': 'Server / API',
  'gui.test.mjs': 'GUI (web)',
  'gui-layout.test.mjs': 'GUI layout',
  'ui.test.mjs': 'UI code',
  'jsx-imports.test.mjs': 'UI code',
};
const NAME_W = 72;
const STATUS = { pass: C.green('PASS'), fail: C.red('FAIL'), skip: C.grey('SKIP') };
const MARK = { pass: C.green('✔'), fail: C.red('✘'), skip: C.grey('–') };

function failReason(err) {
  const e = (err && err.cause) || err;
  if (!e) return 'failed';
  const first = String(e.message || e).split('\n').find((l) => l.trim()) || 'failed';
  if (e.code === 'ERR_ASSERTION' && ('expected' in e || 'actual' in e)) {
    const short = (v) => { const s = JSON.stringify(v); return s && s.length > 140 ? `${s.slice(0, 137)}...` : s; };
    return `${first.replace(/:$/, '')} — expected ${short(e.expected)}, got ${short(e.actual)}`;
  }
  return first;
}

export default async function* reporter(source) {
  const suites = new Map();
  const order = [];
  let current = '';
  let n = 0;
  const started = Date.now();
  yield `\n${C.bold(C.white('MyLauncher test run'))}  ${C.grey(new Date().toISOString().replace('T', ' ').slice(0, 19))}\n`;
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const d = ev.data || {};
    if (d.details && d.details.type === 'suite') continue;
    const file = d.file ? path.basename(d.file) : 'tests';
    const fileLevel = d.nesting === 0 && (String(d.name || '') === d.file || /\.(mjs|js|cjs)$/.test(String(d.name || '')));
    // The file itself: only reported when it failed (a syntax error, a crash before its tests ran) — a
    // suite that could not run must never disappear from the summary.
    if (fileLevel && (ev.type === 'test:pass' || (suites.has(file) && suites.get(file).some((x) => x.status === 'fail')))) continue;
    if (fileLevel) d.name = 'the suite could not run';
    const skip = d.skip || (d.details && d.details.skip);
    const status = ev.type === 'test:fail' ? 'fail' : skip ? 'skip' : 'pass';
    const reason = status === 'fail' ? failReason(d.details && d.details.error) : status === 'skip' ? (typeof skip === 'string' ? skip : 'skipped') : '';
    const t = { name: String(d.name), status, duration: (d.details && d.details.duration_ms) || 0, reason };
    if (!suites.has(file)) { suites.set(file, []); order.push(file); }
    suites.get(file).push(t);
    let out = '';
    if (file !== current) {
      current = file;
      const cat = CATEGORY[file] || 'Other';
      out += `\n${C.bold(C.cyan(`▶ ${padEnd(cat, 13)}`))}${C.grey(file)}\n`;
    }
    n++;
    const line = `  ${C.grey(padStart(String(n), 3))}  ${MARK[status]} ${STATUS[status]}  ${padEnd(status === 'skip' ? C.grey(fit(t.name, NAME_W)) : fit(t.name, NAME_W), NAME_W)}  ${C.grey(padStart(ms(t.duration), 9))}`;
    out += `${line}\n`;
    if (status === 'fail') out += `${' '.repeat(13)}${C.red(`↳ ${t.reason}`)}\n`;
    if (status === 'skip') out += `${' '.repeat(13)}${C.grey(`↳ ${t.reason}`)}\n`;
    yield out;
  }

  // ── Summary ──
  const rows = order.map((file) => {
    const list = suites.get(file);
    const count = (s) => list.filter((x) => x.status === s).length;
    return { cat: CATEGORY[file] || 'Other', file, tests: list.length, pass: count('pass'), fail: count('fail'), skip: count('skip'), time: list.reduce((a, x) => a + x.duration, 0) };
  });
  const total = rows.reduce((a, r) => ({ tests: a.tests + r.tests, pass: a.pass + r.pass, fail: a.fail + r.fail, skip: a.skip + r.skip }), { tests: 0, pass: 0, fail: 0, skip: 0 });
  const cols = [['Category', 13, 'l'], ['Suite', Math.max(5, ...rows.map((r) => width(r.file))), 'l'], ['Tests', 6, 'r'], ['Pass', 6, 'r'], ['Fail', 6, 'r'], ['Skip', 6, 'r'], ['Time', 10, 'r'], ['Result', 8, 'l']];
  const cell = (v, [, w, al]) => (al === 'r' ? padStart(v, w) : padEnd(v, w));
  const rule = `  ${C.grey(cols.map(([, w]) => '─'.repeat(w)).join('──'))}`;
  const row = (vals) => `  ${vals.map((v, i) => cell(v, cols[i])).join('  ')}`;
  let out = `\n${C.bold(C.white('Summary'))}\n${rule}\n${row(cols.map(([h]) => C.bold(h)))}\n${rule}\n`;
  for (const r of rows) {
    const result = r.fail ? C.red('FAIL') : r.pass ? C.green('PASS') : C.grey('SKIP');
    out += `${row([C.cyan(r.cat), r.file, String(r.tests), C.green(String(r.pass)), r.fail ? C.red(String(r.fail)) : C.grey('0'), r.skip ? C.grey(String(r.skip)) : C.grey('0'), ms(r.time), result])}\n`;
  }
  out += `${rule}\n${row([C.bold('Total'), C.grey(`${rows.length} suites`), C.bold(String(total.tests)), C.bold(C.green(String(total.pass))), total.fail ? C.bold(C.red(String(total.fail))) : C.grey('0'), total.skip ? C.grey(String(total.skip)) : C.grey('0'), ms(Date.now() - started), total.fail ? C.bold(C.red('FAIL')) : C.bold(C.green('PASS'))])}\n${rule}\n`;
  const skipped = rows.flatMap((r) => suites.get(r.file).filter((x) => x.status === 'skip').map((x) => ({ file: r.file, ...x })));
  if (skipped.length) {
    out += `\n${C.grey(`Skipped (${skipped.length})`)}\n`;
    for (const s of skipped) out += C.grey(`  – ${padEnd(s.file, 22)} ${s.name}\n      ${s.reason}\n`);
  }
  const failures = rows.flatMap((r) => suites.get(r.file).filter((x) => x.status === 'fail').map((x) => ({ file: r.file, ...x })));
  if (failures.length) {
    out += `\n${C.red(C.bold(`Failures (${failures.length})`))}\n`;
    for (const f of failures) out += `  ${C.red('✘')} ${padEnd(f.file, 22)} ${f.name}\n      ${C.red(f.reason)}\n`;
  } else {
    out += `\n${C.green(C.bold(`All ${total.pass} tests passed`))}${total.skip ? C.grey(` (${total.skip} skipped)`) : ''}\n`;
  }
  try { fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'last-report.txt'), strip(out)); } catch { /* read-only */ }
  yield out;
}
