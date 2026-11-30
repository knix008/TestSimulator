// npm test — runs every MyConcept test and shows the results by category.
//
//   npm test                          js · static · rust · web (+ desktop when the debug exe exists)
//   npm test -- --quick               js + static (no compiler, no browser)
//   npm test -- --only web,js         just those (comma separated)
//   npm test -- --skip rust           everything except those
//   npm test -- --desktop             force the desktop category (src-tauri/target/debug/myconcept.exe, built by cargo build)
//   npm test -- --no-desktop          leave it out even when the exe exists
//
// Categories: js (test/unit, node:test: the domain — rich text, blocks, workspace, databases, formulas,
// Markdown/CSV/HTML, equations, templates, texts, icons) · static (test/static: project files agree) ·
// rust (cargo test) · web (the real app in headless Edge, a build of its own in test-results/web-dist) ·
// desktop (the real debug exe, WebView2 over CDP; own profile, config, data and workspace folders).
// Each test is printed as it finishes (aligned columns, coloured badges); at the end every category is listed
// (failures first, then slowest first) and a summary table follows. Results also go to test-results/.
// MYCONCEPT_E2E_ONLY=<regex> runs only the GUI cases whose "group name" matches.
// Nothing here prints to a printer or runs an installer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const color = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const c = {
  bold: paint('1'), dim: paint('2'), red: paint('31'), green: paint('32'), yellow: paint('33'), blue: paint('34'), magenta: paint('35'),
  cyan: paint('36'), gray: paint('90'), white: paint('97'), inverseGreen: paint('30;42'), inverseRed: paint('97;41'), inverseBlue: paint('97;44'),
  inverseYellow: paint('30;43'), orange: paint('38;5;208'), purple: paint('38;5;141'), teal: paint('38;5;44'),
};
const importLocal = (...parts) => import(pathToFileURL(path.join(root, ...parts)).href);

const exe = path.join(root, 'src-tauri', 'target', 'debug', process.platform === 'win32' ? 'myconcept.exe' : 'myconcept');
const CATEGORIES = [
  { id: 'js', title: 'JS unit tests', subtitle: 'test/unit — rich text, blocks, workspace, databases and formulas, Markdown/CSV/HTML, equations, code colours, emoji, dates, settings, ZIP, templates, texts (ko/en), icons', tint: c.purple, run: runJs('unit') },
  { id: 'static', title: 'Project files', subtitle: 'test/static — package.json, tauri.conf.json, lib.rs popups and commands, capabilities, .gitignore', tint: c.teal, run: runJs('static') },
  { id: 'rust', title: 'Rust tests', subtitle: 'src-tauri: files (atomic writes, backups), window state, instances', tint: c.magenta, run: async (report) => { await runCargo(['test'])(report); } },
  { id: 'web', title: 'E2E · web', subtitle: 'the real app in headless Edge: shell, editor, pages, popups, databases, import/export, tutorial', tint: c.blue, run: runWeb },
  { id: 'desktop', title: 'E2E · desktop', subtitle: 'debug exe + Vite + WebView2 CDP: workspace file, OS popup windows, restart, backups, minimum size', tint: c.yellow, run: runDesktop, optIn: 'desktop' },
];

// ───────────────────────── arguments

const args = process.argv.slice(2);
const listArg = (name) => {
  const index = args.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (index < 0) return null;
  const value = args[index].includes('=') ? args[index].split('=')[1] : args[index + 1];
  return new Set(String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean));
};
// The desktop category joins a full run when the debug exe is there (or with --desktop); --no-desktop leaves it out.
let selected = CATEGORIES.filter((category) => !category.optIn || args.includes(`--${category.optIn}`) || (fs.existsSync(exe) && !args.includes(`--no-${category.optIn}`))).map((category) => category.id);
const only = listArg('only');
const skip = listArg('skip');
if (args.includes('--quick')) selected = ['js', 'static'];
if (only) {
  const unknown = [...only].filter((id) => !CATEGORIES.some((category) => category.id === id));
  if (unknown.length) { console.error(`unknown category: ${unknown.join(', ')} (${CATEGORIES.map((category) => category.id).join(', ')})`); process.exit(2); }
  selected = CATEGORIES.map((category) => category.id).filter((id) => only.has(id));
}
if (skip) selected = selected.filter((id) => !skip.has(id));

// ───────────────────────── live output

/** Terminal cell width: Hangul and other wide characters take two cells. */
const cells = (text) => [...String(text)].reduce((width, ch) => width + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1), 0);
function fit(text, width) {
  let out = '';
  for (const ch of String(text)) {
    if (cells(out + ch) > width - (cells(text) > width ? 1 : 0)) return `${out}…${' '.repeat(Math.max(0, width - cells(out) - 1))}`;
    out += ch;
  }
  return out + ' '.repeat(Math.max(0, width - cells(out)));
}
/** Wraps text to `width` cells (at spaces where it can, mid-word only when a word is longer than the column);
 *  every line is padded to the width so the columns after it stay aligned. Test names are never cut. */
function wrap(text, width) {
  const lines = [];
  let current = '';
  const push = () => { lines.push(current); current = ''; };
  for (const word of String(text).split(/(\s+)/).filter((part) => part !== '')) {
    if (/^\s+$/.test(word)) { if (current) current += ' '; continue; }
    if (current && cells(current + word) > width) { current = current.trimEnd(); push(); }
    for (const ch of word) {
      if (cells(current + ch) > width) push();
      current += ch;
    }
  }
  current = current.trimEnd();
  if (current || !lines.length) push();
  return lines.map((part) => part + ' '.repeat(Math.max(0, width - cells(part))));
}
/** Prints a row whose wrapped columns continue on the next lines under their own column. */
function rows(columns) {
  const wrapped = columns.map((col) => (col.wrap ? wrap(col.text, col.wrap) : [col.text]));
  const height = Math.max(...wrapped.map((w) => w.length));
  for (let i = 0; i < height; i += 1) {
    line(columns.map((col, k) => {
      const part = wrapped[k][i];
      if (part == null) return ' '.repeat(col.wrap ?? col.blank ?? 0);
      return col.color ? col.color(part) : part;
    }).join('').trimEnd());
  }
}

const formatMs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${((ms % 60000) / 1000).toFixed(0)}s` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
const timeColor = (ms) => (ms >= 5000 ? c.red : ms >= 1000 ? c.yellow : ms >= 200 ? c.cyan : c.gray);
let spinnerTimer = null;
let spinnerText = '';
let spinnerStart = 0;

function spin(text) {
  spinnerText = text;
  if (!process.stdout.isTTY) return;
  if (spinnerTimer) return;
  spinnerStart = performance.now();
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let frame = 0;
  spinnerTimer = setInterval(() => {
    process.stdout.write(`\r\x1b[2K  ${c.cyan(frames[frame++ % frames.length])} ${c.dim(spinnerText)} ${c.gray(formatMs(performance.now() - spinnerStart))}`);
  }, 90);
}

function stopSpin() {
  if (spinnerTimer) {
    clearInterval(spinnerTimer);
    spinnerTimer = null;
    process.stdout.write('\r\x1b[2K');
  }
}

/** Everything printed, without colours: written to test-results/report.txt at the end. */
const transcript = [];
function line(text = '') {
  const active = Boolean(spinnerTimer);
  stopSpin();
  process.stdout.write(`${text}\n`);
  // eslint-disable-next-line no-control-regex
  transcript.push(String(text).replace(/\x1b\[[0-9;]*m/g, ''));
  if (active) spin(spinnerText);
}

/** Live line columns: 2 + elapsed 9 + 2 + number 4 + 2 + badge 6 + 2 + time 9 + 2 + group + 2 + name. */
const GROUP_WIDTH = 22;
const LIVE_FIXED = 2 + 9 + 2 + 4 + 2 + 6 + 2 + 9 + 2 + 2;
const liveHeader = (tint) => c.gray(`  ${'Elapsed'.padStart(9)}  ${'#'.padStart(4)}  ${'Result'.padEnd(6)}  ${'Time'.padStart(9)}  ${fit('Group', GROUP_WIDTH)}  Test`) + (tint ? '' : '');

function makeReporter(category, results, categoryStart) {
  let count = 0;
  return (result) => {
    count += 1;
    results.push(result);
    const badge = result.skipped ? c.inverseYellow(' SKIP ') : result.ok ? c.inverseGreen(' PASS ') : c.inverseRed(' FAIL ');
    const nameWidth = Math.max(30, (process.stdout.columns || 160) - LIVE_FIXED - GROUP_WIDTH);
    const name = `${result.name}${result.skipped && typeof result.skipped === 'string' ? ` — ${result.skipped}` : ''}`;
    const elapsed = c.gray(formatMs(performance.now() - categoryStart).padStart(9));
    rows([
      { text: '  ', blank: 2 },
      { text: elapsed, blank: 9 },
      { text: '  ', blank: 2 },
      { text: category.tint(String(count).padStart(4)), blank: 4 },
      { text: '  ', blank: 2 },
      { text: badge, blank: 6 },
      { text: '  ', blank: 2 },
      { text: timeColor(result.ms)(formatMs(result.ms).padStart(9)), blank: 9 },
      { text: '  ', blank: 2 },
      { text: result.group ?? '', wrap: GROUP_WIDTH, color: c.cyan },
      { text: '  ', blank: 2 },
      { text: name, wrap: nameWidth, color: result.skipped ? c.gray : result.ok ? (x) => x : c.red },
    ]);
    for (const note of result.notes ?? []) line(`        ${c.gray(`ℹ ${note}`)}`);
    if (!result.ok && result.error) {
      for (const errorLine of String(result.error).split('\n').slice(0, 12)) line(`        ${c.red(errorLine)}`);
    }
    spin(`${category.title} running… (${count} done)`);
  };
}

// ───────────────────────── runners

function runJs(folder, names = null) {
  return async (report) => {
    const dir = path.join(root, 'test', folder);
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /\.test\.(js|mjs)$/.test(name) && (!names || names.includes(name))).map((name) => path.join(dir, name)) : [];
    if (!files.length) { report({ name: `no tests in test/${folder}`, ok: false, error: `test/${folder} holds no *.test.js files`, ms: 0 }); return; }
    const stream = run({ files, concurrency: 1 });
    for await (const event of stream) {
      if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
      const data = event.data;
      if (data.details?.type === 'suite') continue;
      // A { todo } test is a feature not done yet: listed (yellow, with its reason), never a failure.
      const todo = data.todo ? `TODO${typeof data.todo === 'string' ? `: ${data.todo}` : ''}` : null;
      const error = event.type === 'test:fail' && !todo ? data.details?.error : null;
      report({
        name: data.name,
        group: path.basename(data.file ?? '', '.test.js'),
        ok: event.type === 'test:pass' || Boolean(todo),
        skipped: data.skip ? (typeof data.skip === 'string' ? data.skip : true) : todo ?? false,
        ms: data.details?.duration_ms ?? 0,
        error: error ? String(error.cause?.message ?? error.message ?? error) : null,
      });
    }
  };
}

/** The text check (scripts/i18n-check.mjs) as tests: missing Korean, missing English, keys only in one. */
async function runI18n(report) {
  const start = performance.now();
  const { output, code } = await exec(process.execPath, [path.join(root, 'scripts', 'i18n-check.mjs')]);
  const lineOf = (prefix) => output.split('\n').find((l) => l.startsWith(prefix)) ?? '';
  const ms = performance.now() - start;
  for (const [prefix, name] of [['missing ko', 'no keys missing in Korean'], ['missing en', 'no keys missing in English'], ['only ko', 'no keys only in Korean'], ['only en', 'no keys only in English']]) {
    const text = lineOf(prefix);
    const ok = /\(0\)/.test(text);
    report({ name, group: 'i18n', ok, ms: ms / 4, error: ok ? null : text.slice(0, 600) });
  }
  if (code !== 0 && !output) report({ name: 'run i18n-check', group: 'i18n', ok: false, ms, error: `exit ${code}` });
}

/**
 * cargo test, single-threaded, each test timed from the streamed output. The lib test binary is its own
 * file (target/debug/deps): a running debug app (npm start) is not touched, so nothing is stopped first.
 */
function runCargo(cargoArgs, { env = {}, manifest = 'src-tauri/Cargo.toml' } = {}) {
  return (report) => new Promise((resolve, reject) => {
    spin('compiling… (the first run can take a few minutes)');
    const child = spawn('cargo', [...cargoArgs, '--manifest-path', manifest, '--', '--test-threads=1'], {
      cwd: root,
      env: { ...process.env, ...env, CARGO_TERM_COLOR: 'never', RUST_BACKTRACE: '0' },
    });
    let buffer = '';
    let stderr = '';
    let lastEnd = performance.now();
    const failed = [];
    const failureText = new Map();
    let failureName = null;

    const onLine = (textLine) => {
      const result = textLine.match(/^test (\S+) \.\.\. (ok|FAILED|ignored)\s*$/);
      if (result) {
        const now = performance.now();
        const entry = { name: result[1].split('::').pop(), group: groupOf(result[1]), ms: now - lastEnd };
        lastEnd = now;
        if (result[2] === 'FAILED') failed.push({ ...entry, key: result[1] });
        else report({ ...entry, ok: true, skipped: result[2] === 'ignored' ? 'ignored' : false });
        return;
      }
      if (/^running \d+ tests?/.test(textLine)) lastEnd = performance.now();
      const header = textLine.match(/^---- (\S+) stdout ----$/);
      if (header) { failureName = header[1]; failureText.set(failureName, []); return; }
      if (/^(failures:|test result:)/.test(textLine)) failureName = null;
      if (failureName && textLine.trim()) failureText.get(failureName).push(textLine);
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString().replace(/\r/g, '');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(onLine);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      const compiling = text.match(/Compiling (\S+)/);
      if (compiling) spin(`compiling… ${compiling[1]}`);
      else if (/Blocking waiting for file lock/.test(text)) spin('waiting for another cargo build (npm start …) to finish…');
      else if (/Running /.test(text)) spin('running tests…');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (buffer) onLine(buffer);
      for (const entry of failed) {
        const text = (failureText.get(entry.key) ?? []).join('\n') || 'FAILED';
        report({ name: entry.name, group: entry.group, ok: false, ms: entry.ms, error: text });
      }
      if (code !== 0 && !failed.length) {
        const message = stderr.split('\n').filter((textLine) => /^error/.test(textLine)).slice(0, 12).join('\n') || `cargo exited with ${code}`;
        report({ name: 'compile', group: 'cargo', ok: false, ms: 0, error: message });
      }
      resolve();
    });
  });
}

const groupOf = (name) => (name.includes('::') ? name.split('::').slice(0, -1).filter((part) => part !== 'tests').join('::') : 'integration');

function exec(command, commandArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd: root, env: { ...process.env, CARGO_TERM_COLOR: 'never' }, shell: options.shell ?? false });
    let output = '';
    child.stdout?.on('data', (chunk) => { output += chunk; options.onOutput?.(chunk.toString()); });
    child.stderr?.on('data', (chunk) => { output += chunk; options.onOutput?.(chunk.toString()); });
    child.on('close', (code) => resolve({ code, output }));
  });
}

/**
 * Runs E2E cases one by one. A case fails when it throws, or when the page logged an error
 * (exception, console.error, failed request) while it ran — those are listed with the failure — except the ones the
 * case expects (allowErrors: a RegExp).
 */
async function runCases(report, cases, context, label) {
  const onlyCases = process.env.MYCONCEPT_E2E_ONLY ? new RegExp(process.env.MYCONCEPT_E2E_ONLY) : null;
  for (const testCase of cases) {
    if (onlyCases && !onlyCases.test(`${testCase.group ?? ''} ${testCase.name}`)) continue;
    spin(`${label} · ${testCase.group ? `${testCase.group} › ` : ''}${testCase.name}`);
    const notes = [];
    context.note = (text) => notes.push(text);
    context.takeErrors?.();
    const start = performance.now();
    let error = null;
    try {
      const outcome = await testCase.run(context);
      if (outcome?.skipped) { report({ name: testCase.name, group: testCase.group, ok: true, skipped: outcome.skipped, ms: performance.now() - start, notes }); continue; }
    } catch (caught) {
      error = caught.stack?.split('\n').slice(0, 5).join('\n') ?? String(caught);
    }
    // allowErrors: a case that provokes errors on purpose (a 500 to measure) names the ones it expects
    const logged = (context.takeErrors?.() ?? []).filter((text) => !testCase.allowErrors?.test(String(text)));
    if (logged.length) error = [error, `${logged.length} page error(s):`, ...logged.slice(0, 6).map((text) => `  ${String(text).split('\n').slice(0, 3).join(' | ').slice(0, 400)}`)].filter(Boolean).join('\n');
    report({ name: testCase.name, group: testCase.group, ok: !error, ms: performance.now() - start, error, notes });
    if (error) await context.recover?.();
  }
}

async function runWeb(report) {
  const { WebApp } = await importLocal('test', 'e2e', 'web.harness.mjs');
  const suite = await importLocal('test', 'e2e', 'web.suite.mjs');
  const dbSuite = await importLocal('test', 'e2e', 'web.db.suite.mjs');
  const featuresSuite = await importLocal('test', 'e2e', 'web.features.suite.mjs');
  const contextSuite = await importLocal('test', 'e2e', 'web.context.suite.mjs');
  const outDir = path.join(root, 'test-results', 'web-dist');
  spin('building the web app (test-results/web-dist)…');
  const built = performance.now();
  const build = await exec(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', outDir, '--emptyOutDir']);
  report({ name: 'vite build to test-results/web-dist', group: 'Build', ok: build.code === 0, ms: performance.now() - built, error: build.code === 0 ? null : build.output.slice(-1500) });
  if (build.code !== 0) return;
  const app = new WebApp({ outDir });
  spin('starting vite preview and headless Edge…');
  const launched = performance.now();
  try {
    await app.start();
    await app.main.eval(`location.href = location.origin + '/?nowelcome'; 1`);
    await new Promise((resolve) => setTimeout(resolve, 800));
    await app.main.waitFor(`Boolean(window.__myconcept && document.querySelector('#statusbar .status-notice'))`, { timeout: 20000 });
    report({ name: 'vite preview, headless Edge and the app started', group: 'Launch', ok: true, ms: performance.now() - launched, notes: [app.url] });
  } catch (error) {
    report({ name: 'vite preview, headless Edge and the app started', group: 'Launch', ok: false, ms: performance.now() - launched, error: error.message });
    await app.stop();
    return;
  }
  try {
    app.takeErrors();
    // A failed case may leave popups or panels open: the next one starts from a fresh workspace anyway.
    app.recover = async () => { await app.main.eval(`window.__myconcept?.popups.closeAll(); document.querySelectorAll('.popover').forEach((p) => p.remove()); window.__myconcept?.tutorial()?.stop?.(); 1`).catch(() => {}); };
    await runCases(report, [...suite.cases, ...dbSuite.cases, ...featuresSuite.cases, ...contextSuite.cases], app, 'E2E · web');
  } finally {
    await app.stop();
  }
}

async function runDesktop(report) {
  if (process.platform !== 'win32') { report({ name: 'desktop E2E needs Windows (WebView2 DevTools)', ok: true, skipped: 'not Windows', ms: 0 }); return; }
  if (!fs.existsSync(exe)) { report({ name: 'debug exe present', ok: true, skipped: 'run cargo build in src-tauri first', ms: 0 }); return; }
  const suite = await importLocal('test', 'e2e', 'desktop.suite.mjs');
  await suite.runDesktop(report, runCases, spin);
}

const totalStart = performance.now();
const summary = [];
line();
line(`${c.inverseBlue(c.bold(' MyConcept tests '))} ${c.gray(new Date().toLocaleString('en-US'))}`);
line(c.gray(`  categories: ${selected.join(', ')}   (npm test -- --only web · --skip rust · --quick · --desktop · --no-desktop)`));

for (const category of CATEGORIES.filter((item) => selected.includes(item.id))) {
  line();
  line(`${category.tint('▌')} ${c.bold(category.tint(category.title))} ${c.gray(`— ${category.subtitle}`)}`);
  line(liveHeader());
  const results = [];
  const start = performance.now();
  try {
    await category.run(makeReporter(category, results, start));
  } catch (error) {
    results.push({ name: 'runner error', ok: false, ms: 0, error: error.stack ?? error.message });
    line(`  ${c.red('✖ runner error')} ${c.red(error.stack ?? error.message)}`);
  }
  stopSpin();
  const ms = performance.now() - start;
  const passedCount = results.filter((r) => r.ok && !r.skipped).length;
  const failedCount = results.filter((r) => !r.ok).length;
  const skippedCount = results.filter((r) => r.skipped).length;
  line(`  ${c.gray('└')} ${c.green(`✔ ${String(passedCount).padStart(4)} passed`)}   ${(failedCount ? c.red : c.gray)(`✖ ${String(failedCount).padStart(4)} failed`)}   ${c.yellow(`○ ${String(skippedCount).padStart(4)} skipped`)}   ${c.gray(`⏱ ${formatMs(ms).padStart(9)}`)}`);
  summary.push({ category, results, ms });
}
stopSpin();

// Results: one table per category, columns aligned — failures first, then slowest first.
const width = Math.min(70, Math.max(30, ...summary.flatMap(({ results }) => results.map((r) => cells(r.name)))));
const rule = (text) => c.bold(c.blue(`${'━'.repeat(4)} ${text} ${'━'.repeat(Math.max(4, width + GROUP_WIDTH + 42 - cells(text)))}`));
line();
line(rule('Results (by category · failures first · slowest first)'));
for (const { category, results, ms } of summary) {
  const failed = results.filter((result) => !result.ok);
  const status = failed.length ? c.inverseRed(' FAIL ') : c.inverseGreen(' PASS ');
  line();
  line(`${status} ${c.bold(category.tint(category.title))} ${c.gray(`(${results.length} tests · ${formatMs(ms)})`)}`);
  line(c.gray(`   ${'Result'.padEnd(6)}  ${fit('Group', GROUP_WIDTH)}  ${fit('Test', width)}  ${'Time'.padStart(9)}  Bar`));
  const sorted = [...results].sort((a, b) => Number(a.ok) - Number(b.ok) || Number(Boolean(a.skipped)) - Number(Boolean(b.skipped)) || b.ms - a.ms);
  const slowest = Math.max(1, ...sorted.map((r) => r.ms));
  for (const result of sorted) {
    const mark = result.skipped ? c.inverseYellow(' SKIP ') : result.ok ? c.inverseGreen(' PASS ') : c.inverseRed(' FAIL ');
    const bar = '█'.repeat(Math.max(1, Math.round((result.ms / slowest) * 16)));
    rows([
      { text: '   ', blank: 3 },
      { text: mark, blank: 6 },
      { text: '  ', blank: 2 },
      { text: result.group ?? '', wrap: GROUP_WIDTH, color: c.cyan },
      { text: '  ', blank: 2 },
      { text: result.name, wrap: width, color: result.skipped ? c.gray : result.ok ? (x) => x : c.red },
      { text: '  ', blank: 2 },
      { text: timeColor(result.ms)(formatMs(result.ms).padStart(9)), blank: 9 },
      { text: '  ', blank: 2 },
      { text: timeColor(result.ms)(bar), blank: 0 },
    ]);
  }
}

line();
const B = (text) => c.bold(c.blue(text));
const passBar = (ok, all) => { const n = all ? Math.min(ok < all ? 19 : 20, Math.round((ok / all) * 20)) : 0; const red = all && ok < all ? 20 - n : 0; return c.green('█'.repeat(n)) + c.red('█'.repeat(red)) + ' '.repeat(20 - n - red); };
line(B('┌──────────────────────────────┬────────┬────────┬────────┬────────┬─────────┬──────────────────────┬────────────┐'));
line(B('│') + c.bold(' Category                     ') + B('│') + c.bold('  Pass  ') + B('│') + c.bold('  Fail  ') + B('│') + c.bold('  Skip  ') + B('│') + c.bold('  Total ') + B('│') + c.bold('  Rate   ') + B('│') + c.bold(' Pass bar             ') + B('│') + c.bold('    Time    ') + B('│'));
line(B('├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤'));
let passed = 0;
let failedTotal = 0;
let skippedTotal = 0;
let total = 0;
for (const { category, results, ms } of summary) {
  const skippedCount = results.filter((result) => result.skipped).length;
  const ok = results.filter((result) => result.ok && !result.skipped).length;
  const bad = results.filter((result) => !result.ok).length;
  passed += ok;
  failedTotal += bad;
  skippedTotal += skippedCount;
  total += results.length;
  const rate = ok + bad ? `${((ok / (ok + bad)) * 100).toFixed(1)}%` : '—';
  line(`${B('│')} ${category.tint(fit(category.title, 28))} ${B('│')} ${c.green(String(ok).padStart(6))} ${B('│')} ${(bad ? c.red : c.gray)(String(bad).padStart(6))} ${B('│')} ${c.yellow(String(skippedCount).padStart(6))} ${B('│')} ${String(results.length).padStart(6)} ${B('│')} ${(bad ? c.red : c.green)(rate.padStart(7))} ${B('│')} ${passBar(ok, ok + bad)} ${B('│')} ${timeColor(ms / Math.max(1, results.length))(formatMs(ms).padStart(10))} ${B('│')}`);
}
line(B('├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤'));
const totalRate = passed + failedTotal ? `${((passed / (passed + failedTotal)) * 100).toFixed(1)}%` : '—';
line(`${B('│')} ${c.bold(fit('Total', 28))} ${B('│')} ${c.green(c.bold(String(passed).padStart(6)))} ${B('│')} ${(failedTotal ? c.red : c.gray)(c.bold(String(failedTotal).padStart(6)))} ${B('│')} ${c.yellow(c.bold(String(skippedTotal).padStart(6)))} ${B('│')} ${c.bold(String(total).padStart(6))} ${B('│')} ${(failedTotal ? c.red : c.green)(c.bold(totalRate.padStart(7)))} ${B('│')} ${passBar(passed, passed + failedTotal)} ${B('│')} ${c.bold(formatMs(performance.now() - totalStart).padStart(10))} ${B('│')}`);
line(B('└──────────────────────────────┴────────┴────────┴────────┴────────┴─────────┴──────────────────────┴────────────┘'));
line();
if (failedTotal) {
  line(`${c.inverseRed(c.bold(` ✖ ${failedTotal} failed `))} ${c.red('Failed tests (first line of the reason):')}`);
  for (const { category, results } of summary) for (const result of results.filter((r) => !r.ok)) {
    line(c.red(`   • [${category.id}] ${result.group ? `${result.group} › ` : ''}${result.name}`));
    const reason = String(result.error ?? '').split('\n').map((x) => x.trim()).find(Boolean);
    if (reason) for (const part of wrap(reason, Math.max(60, (process.stdout.columns || 160) - 8))) line(c.gray(`       ${part.trimEnd()}`));
  }
} else {
  line(`${c.inverseGreen(c.bold(` ✔ All tests passed (${passed}${skippedTotal ? `, ${skippedTotal} skipped` : ''}) `))}`);
}

const reportDir = path.join(root, 'test-results');
fs.mkdirSync(reportDir, { recursive: true });
fs.writeFileSync(path.join(reportDir, 'results.json'), JSON.stringify({
  date: new Date().toISOString(),
  selected,
  passed,
  failed: failedTotal,
  skipped: skippedTotal,
  categories: summary.map(({ category, results, ms }) => ({ id: category.id, title: category.title, ms: Math.round(ms), passed: results.filter((r) => r.ok && !r.skipped).length, failed: results.filter((r) => !r.ok).length, results })),
}, null, 2));
fs.writeFileSync(path.join(reportDir, 'report.txt'), `MyConcept test report — ${new Date().toLocaleString('en-US')}\n\n${transcript.join('\n')}\n`);
line(c.gray('  Details: test-results/results.json · test-results/report.txt'));
process.exit(failedTotal ? 1 : 0);
