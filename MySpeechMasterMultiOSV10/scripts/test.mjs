// MySpeechMaster test runner.
//   node scripts/test.mjs                 all categories
//   node scripts/test.mjs js static       only those categories (js | static | rust | web | features)
//   node scripts/test.mjs features        feature checklist coverage per area (tests/features.mjs)
//   MSM_E2E_ONLY=<regex>                  only the web cases whose name matches
// Live lines and the summary are aligned columns with coloured badges; names wrap, never cut.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const color = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const c = { red: paint('31'), green: paint('32'), yellow: paint('33'), blue: paint('34'), magenta: paint('35'), cyan: paint('36'), gray: paint('90'), bold: paint('1'), dim: paint('2'),
  inverseGreen: paint('30;42'), inverseRed: paint('97;41'), inverseYellow: paint('30;43') };

const CATEGORIES = [
  { id: 'js', title: 'JavaScript unit tests', tint: c.blue },
  { id: 'static', title: 'Static checks (i18n, icons, ids, files)', tint: c.magenta },
  { id: 'rust', title: 'Rust tests (core + desktop)', tint: c.yellow },
  { id: 'web', title: 'Web E2E (headless browser)', tint: c.cyan },
  { id: 'features', title: 'Feature coverage (tests/features.mjs)', tint: c.green },
];
let selected = args.filter((a) => !a.startsWith('-'));
if (!selected.length) selected = CATEGORIES.map((x) => x.id);

// ── output helpers ──
const cells = (text) => [...String(text)].reduce((w, ch) => w + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1), 0);
const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');
function fit(text, width) {
  let out = '';
  for (const ch of String(text)) { if (cells(out + ch) > width) break; out += ch; }
  return out + ' '.repeat(Math.max(0, width - cells(out)));
}
function wrap(text, width) {
  const lines = []; let cur = '';
  for (const word of String(text).split(/(\s+)/).filter(Boolean)) {
    if (/^\s+$/.test(word)) { if (cur) cur += ' '; continue; }
    if (cur && cells(cur + word) > width) { lines.push(cur.trimEnd()); cur = ''; }
    for (const ch of word) { if (cells(cur + ch) > width) { lines.push(cur); cur = ''; } cur += ch; }
  }
  if (cur.trimEnd() || !lines.length) lines.push(cur.trimEnd());
  return lines.map((l) => l + ' '.repeat(Math.max(0, width - cells(l))));
}
const transcript = [];
function line(text = '') { process.stdout.write(`${text}\n`); transcript.push(strip(text)); }
function rows(cols) {
  const wrapped = cols.map((col) => (col.wrap ? wrap(col.text, col.wrap) : [col.text]));
  const height = Math.max(...wrapped.map((w) => w.length));
  for (let i = 0; i < height; i++) line(cols.map((col, k) => { const part = wrapped[k][i]; if (part == null) return ' '.repeat(col.wrap ?? col.blank ?? 0); return col.color ? col.color(part) : part; }).join('').trimEnd());
}
const formatMs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${((ms % 60000) / 1000).toFixed(0)}s` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const timeColor = (ms) => (ms >= 5000 ? c.red : ms >= 1000 ? c.yellow : ms >= 200 ? c.cyan : c.gray);
const GROUP_W = 20;
const bar = (p, n) => { const w = 20; const k = n ? Math.round((p / n) * w) : 0; return (n && p === n ? c.green : c.yellow)('█'.repeat(k)) + c.gray('░'.repeat(w - k)); };
const FIXED = 2 + 9 + 2 + 4 + 2 + 6 + 2 + 9 + 2 + GROUP_W + 2;

function reporter(cat, results, t0) {
  let n = 0;
  return (r) => {
    n++;
    results.push(r);
    const badge = r.skipped ? c.inverseYellow(' SKIP ') : r.ok ? c.inverseGreen(' PASS ') : c.inverseRed(' FAIL ');
    const nameW = Math.max(30, (process.stdout.columns || 150) - FIXED);
    rows([
      { text: '  ', blank: 2 }, { text: c.gray(formatMs(performance.now() - t0).padStart(9)), blank: 9 }, { text: '  ', blank: 2 },
      { text: cat.tint(String(n).padStart(4)), blank: 4 }, { text: '  ', blank: 2 }, { text: badge, blank: 6 }, { text: '  ', blank: 2 },
      { text: timeColor(r.ms)(formatMs(r.ms).padStart(9)), blank: 9 }, { text: '  ', blank: 2 },
      { text: r.group || '', wrap: GROUP_W, color: c.cyan }, { text: '  ', blank: 2 },
      { text: `${r.name}${typeof r.skipped === 'string' ? ` — ${r.skipped}` : ''}`, wrap: nameW, color: r.skipped ? c.gray : r.ok ? (x) => x : c.red },
    ]);
    if (!r.ok && r.error) for (const l of String(r.error).split('\n').slice(0, 10)) line(`        ${c.red(l)}`);
  };
}

// A test that does not finish (a page that never answers) fails after TEST_TIMEOUT instead of stopping the
// whole run; MSM_TEST_TIMEOUT=<ms> changes it.
const TEST_TIMEOUT = Number(process.env.MSM_TEST_TIMEOUT) || 180000;
const SUITE_TIMEOUT = Number(process.env.MSM_SUITE_TIMEOUT) || 1800000;
function withTimeout(promise, ms, what) {
  let tm;
  return Promise.race([promise, new Promise((_, rej) => { tm = setTimeout(() => rej(Object.assign(new Error(`${what} did not finish in ${Math.round(ms / 1000)} s (timed out)`), { timedOut: true })), ms); })]).finally(() => clearTimeout(tm));
}
async function timedLimit(fn, ms = TEST_TIMEOUT) { const t = performance.now(); try { await withTimeout(Promise.resolve().then(fn), ms, 'the test'); return { ok: true, ms: performance.now() - t }; } catch (e) { return { ok: false, ms: performance.now() - t, error: e?.stack || String(e), timedOut: !!e?.timedOut }; } }
async function timed(fn) { const t = performance.now(); try { await fn(); return { ok: true, ms: performance.now() - t }; } catch (e) { return { ok: false, ms: performance.now() - t, error: e?.stack || String(e) }; } }

// ── categories ──
async function runJs(report) {
  const dir = path.join(root, 'tests', 'unit');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.test.mjs')).sort()) {
    let mod;
    try { mod = await import(pathToFileURL(path.join(dir, f)).href); } catch (e) { report({ group: f.replace('.test.mjs', ''), name: 'module loads', ok: false, ms: 0, error: e.stack }); continue; }
    for (const t of mod.tests || []) report({ group: f.replace('.test.mjs', ''), name: t.name, ...(await timed(t.run)) });
  }
}

async function runStatic(report) {
  const mod = await import(pathToFileURL(path.join(root, 'tests', 'static', 'checks.mjs')).href);
  for (const t of mod.tests) report({ group: t.group || 'static', name: t.name, ...(await timed(t.run)) });
}

function runRust(report) {
  for (const [group, dir] of [['core', 'core'], ['desktop', 'src-tauri']]) {
    const cwd = path.join(root, dir);
    if (!fs.existsSync(path.join(cwd, 'Cargo.toml'))) { report({ group, name: 'cargo test', ok: true, skipped: 'no crate', ms: 0 }); continue; }
    const t0 = performance.now();
    const r = spawnSync('cargo', ['test', '--', '--test-threads=4'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' });
    const out = `${r.stdout || ''}\n${r.stderr || ''}`;
    const ms = performance.now() - t0;
    const tests = [...out.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm)];
    if (!tests.length) { report({ group, name: 'cargo test', ok: r.status === 0, ms, error: r.status === 0 ? '' : out.split('\n').filter((l) => /error|panicked|FAILED/.test(l)).slice(0, 12).join('\n') || out.slice(-2000) }); continue; }
    const each = ms / tests.length;
    for (const [, name, res] of tests) report({ group, name: name.replace(/_/g, ' ').replace(/::/g, ' › '), ok: res !== 'FAILED', skipped: res === 'ignored' ? 'ignored' : false, ms: each, error: res === 'FAILED' ? (out.split(`---- ${name} stdout ----`)[1] || '').split('\n').slice(0, 10).join('\n') : '' });
    if (r.status !== 0 && !tests.some(([, , res]) => res === 'FAILED')) report({ group, name: 'cargo test exit status', ok: false, ms: 0, error: out.slice(-1500) });
  }
}

async function runWeb(report) {
  // a free port per run, so several runs (or agents) can test at the same time
  const port = await new Promise((res) => { const sv = net.createServer(); sv.listen(0, '127.0.0.1', () => { const n = sv.address().port; sv.close(() => res(n)); }); });
  const server = spawn(process.execPath, [path.join(root, 'server.js'), String(port)], { cwd: root, stdio: 'ignore', windowsHide: true });
  await new Promise((r) => setTimeout(r, 700));
  try {
    const only = process.env.MSM_E2E_ONLY ? new RegExp(process.env.MSM_E2E_ONLY, 'i') : null;
    const suiteFilter = process.env.MSM_E2E_SUITE ? new RegExp(process.env.MSM_E2E_SUITE, 'i') : null;
    const dir = path.join(root, 'tests', 'e2e');
    const suites = fs.readdirSync(dir).filter((f) => f.endsWith('.suite.mjs')).sort((a, b) => (a === 'web.suite.mjs' ? -1 : b === 'web.suite.mjs' ? 1 : a.localeCompare(b)));
    for (const f of suites) {
      if (suiteFilter && !suiteFilter.test(f)) continue;
      const suite = await import(pathToFileURL(path.join(dir, f)).href);
      const prefix = f === 'web.suite.mjs' ? '' : `${f.replace('.suite.mjs', '')}:`;
      // two tests in a row that time out: the suite's page is stuck — its other tests fail at once, the suite ends
      let timeouts = 0;
      const run = suite.run(`http://127.0.0.1:${port}/`, async (group, name, fn) => {
        // set-up cases (boot, new document) always run so a filtered case has its starting state
        if (only && !only.test(`${prefix}${group} ${name}`) && !['boot', 'document', 'objects', 'text', 'setup'].includes(group)) return;
        if (timeouts >= 2) { report({ group: `${prefix}${group}`, name, ok: false, ms: 0, error: 'not run: the suite stopped answering (two tests in a row timed out)' }); return; }
        const r = await timedLimit(fn);
        timeouts = r.timedOut ? timeouts + 1 : 0;
        report({ group: `${prefix}${group}`, name, ...r });
      });
      try { await withTimeout(run, SUITE_TIMEOUT, `suite ${f}`); } catch (e) {
        report({ group: `${prefix}suite`, name: `${f} finishes`, ok: false, ms: SUITE_TIMEOUT, error: e?.stack || String(e) });
        try { (await import(pathToFileURL(path.join(root, 'tests', 'e2e', 'cdp.mjs')).href)).killAll(); } catch { /* */ }
      }
    }
  } finally {
    try { if (process.platform === 'win32') spawnSync('C:/Windows/System32/taskkill.exe', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }); else server.kill(); } catch { /* */ }
  }
}

async function runFeatures(report) {
  const { FEATURES, COVERAGE, AREAS } = await import(pathToFileURL(path.join(root, 'tests', 'features.mjs')).href);
  const { collectTests, resolveCoverage } = await import(pathToFileURL(path.join(root, 'tests', 'featureCoverage.mjs')).href);
  const t0 = performance.now();
  const tests = await collectTests({ cargo: true });
  const r = resolveCoverage(FEATURES, COVERAGE, tests);
  const ms = performance.now() - t0;
  const perArea = AREAS.map((area) => {
    const rows = r.rows.filter((x) => x.feature.area === area);
    return { area, rows, n: rows.length, covered: rows.filter((x) => x.tests.length).length, links: rows.reduce((a, x) => a + x.tests.length, 0), cmds: rows.filter((x) => x.feature.cmd).length };
  }).filter((a) => a.n);
  for (const a of perArea) {
    const missing = a.rows.filter((x) => !x.tests.length).map((x) => `${x.feature.id} ${x.feature.en}`);
    report({ group: 'features', name: `${a.area}: ${a.covered} of ${a.n} features have a test`, ok: !missing.length, ms: ms / perArea.length, error: missing.join('\n') });
  }
  report({ group: 'features', name: 'every COVERAGE pattern matches a test and every id exists', ok: !r.deadPatterns.length && !r.unknownIds.length, ms: 0, error: [...r.deadPatterns, ...r.unknownIds].join('\n') });
  // the table: one row per area, aligned columns
  const cats = ['js', 'static', 'rust', 'web'];
  const byCat = (a, cat) => new Set(a.rows.flatMap((x) => x.tests.filter((k) => k.startsWith(`${cat}:`)))).size;
  const AW = 16;
  line('');
  line(c.gray(`  ${fit('Area', AW)}  ${'Features'.padStart(8)}  ${'Covered'.padStart(8)}  ${'Commands'.padStart(8)}  ${'JS'.padStart(5)}  ${'Static'.padStart(6)}  ${'Rust'.padStart(5)}  ${'Web'.padStart(5)}  Coverage`));
  let N = 0, C = 0;
  for (const a of perArea) {
    N += a.n; C += a.covered;
    const pct = a.n ? (a.covered / a.n) * 100 : 0;
    line(`  ${c.cyan(fit(a.area, AW))}  ${String(a.n).padStart(8)}  ${(a.covered === a.n ? c.green : c.red)(String(a.covered).padStart(8))}  ${String(a.cmds).padStart(8)}  ${c.blue(String(byCat(a, 'js')).padStart(5))}  ${c.magenta(String(byCat(a, 'static')).padStart(6))}  ${c.yellow(String(byCat(a, 'rust')).padStart(5))}  ${c.cyan(String(byCat(a, 'web')).padStart(5))}  ${bar(a.covered, a.n)} ${(a.covered === a.n ? c.green : c.red)(`${pct.toFixed(1)}%`.padStart(6))}`);
  }
  const tested = new Set(r.rows.flatMap((x) => x.tests)).size;
  line(`  ${c.bold(fit('Total', AW))}  ${c.bold(String(N).padStart(8))}  ${(C === N ? c.green : c.red)(c.bold(String(C).padStart(8)))}  ${String(perArea.reduce((s, a) => s + a.cmds, 0)).padStart(8)}  ${' '.repeat(5)}  ${' '.repeat(6)}  ${' '.repeat(5)}  ${' '.repeat(5)}  ${bar(C, N)} ${(C === N ? c.green : c.red)(c.bold(`${((C / Math.max(1, N)) * 100).toFixed(1)}%`.padStart(6)))}`);
  line(c.gray(`  ${tests.length} tests found (${cats.map((k) => `${k} ${tests.filter((t) => t.cat === k).length}`).join(', ')}); ${tested} of them cover at least one feature.`));
}

// ── main ──
const totalStart = performance.now();
const summary = [];
line(c.bold(`MySpeechMaster test run — ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`));
for (const cat of CATEGORIES.filter((x) => selected.includes(x.id))) {
  line('');
  line(cat.tint(c.bold(`▶ ${cat.title}`)));
  line(c.gray(`  ${'Elapsed'.padStart(9)}  ${'#'.padStart(4)}  ${'Result'.padEnd(6)}  ${'Time'.padStart(9)}  ${fit('Group', GROUP_W)}  Test`));
  const results = [];
  const t0 = performance.now();
  const report = reporter(cat, results, t0);
  try {
    if (cat.id === 'js') await runJs(report);
    if (cat.id === 'static') await runStatic(report);
    if (cat.id === 'rust') runRust(report);
    if (cat.id === 'web') await runWeb(report);
    if (cat.id === 'features') await runFeatures(report);
  } catch (e) { report({ group: cat.id, name: 'category crashed', ok: false, ms: 0, error: e.stack }); }
  summary.push({ cat, results, ms: performance.now() - t0 });
}

const B = c.gray;
line('');
line(B(`┌${'─'.repeat(42)}┬────────┬────────┬────────┬────────┬─────────┬──────────────────────┬────────────┐`));
line(`${B('│')} ${c.bold(fit('Category', 40))} ${B('│')}${c.bold('  Pass  ')}${B('│')}${c.bold('  Fail  ')}${B('│')}${c.bold('  Skip  ')}${B('│')}${c.bold(' Total  ')}${B('│')}${c.bold('  Rate   ')}${B('│')}${c.bold(' Pass bar             ')}${B('│')}${c.bold('    Time    ')}${B('│')}`);
line(B(`├${'─'.repeat(42)}┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤`));
let P = 0, F = 0, S = 0;
for (const { cat, results, ms } of summary) {
  const p = results.filter((r) => r.ok && !r.skipped).length, f = results.filter((r) => !r.ok).length, s = results.filter((r) => r.skipped).length;
  P += p; F += f; S += s;
  const rate = p + f ? `${((p / (p + f)) * 100).toFixed(1)}%` : '—';
  line(`${B('│')} ${cat.tint(fit(cat.title, 40))} ${B('│')} ${c.green(String(p).padStart(6))} ${B('│')} ${(f ? c.red : c.gray)(String(f).padStart(6))} ${B('│')} ${c.yellow(String(s).padStart(6))} ${B('│')} ${String(results.length).padStart(6)} ${B('│')} ${(f ? c.red : c.green)(rate.padStart(7))} ${B('│')} ${bar(p, p + f)} ${B('│')} ${formatMs(ms).padStart(10)} ${B('│')}`);
}
line(B(`├${'─'.repeat(42)}┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤`));
const rate = P + F ? `${((P / (P + F)) * 100).toFixed(1)}%` : '—';
line(`${B('│')} ${c.bold(fit('Total', 40))} ${B('│')} ${c.green(c.bold(String(P).padStart(6)))} ${B('│')} ${(F ? c.red : c.gray)(c.bold(String(F).padStart(6)))} ${B('│')} ${c.yellow(c.bold(String(S).padStart(6)))} ${B('│')} ${c.bold(String(P + F + S).padStart(6))} ${B('│')} ${(F ? c.red : c.green)(c.bold(rate.padStart(7)))} ${B('│')} ${bar(P, P + F)} ${B('│')} ${c.bold(formatMs(performance.now() - totalStart).padStart(10))} ${B('│')}`);
line(B(`└${'─'.repeat(42)}┴────────┴────────┴────────┴────────┴─────────┴──────────────────────┴────────────┘`));
if (F) {
  line('');
  line(c.red(c.bold('Failures:')));
  for (const { results } of summary) for (const r of results.filter((x) => !x.ok)) line(`  ${c.red('✗')} ${c.cyan(r.group)} › ${r.name}`);
}
fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
fs.writeFileSync(path.join(root, 'test-results', 'report.txt'), transcript.join('\n'));
fs.writeFileSync(path.join(root, 'test-results', 'results.json'), JSON.stringify(summary.map(({ cat, results, ms }) => ({ id: cat.id, ms: Math.round(ms), results })), null, 1));
process.exit(F ? 1 : 0);
