// npm test — every MySVGEditor test, category by category, then the results and a summary.
//
//   npm test                          unit · rust · gui · desktop (Windows)
//   npm test -- --only unit,rust      just those (comma separated)
//   npm test -- --skip desktop        everything except those
//   npm test -- --shots               GUI screenshots in test-results/gui/
//
// Categories: unit (node:test — the Rust core through WebAssembly, matrices, paths, colours, history,
// settings, shapes) · rust (cargo test: crates/svgcore and src-tauri) · gui (a fresh web build in a
// headless Edge / Chrome, real mouse and keys) · desktop (Windows: the built app — windows, printing
// into PDF files, the Rust side's export, geometry, launch arguments).
// While running, each test is printed as it finishes (coloured, in columns). At the end every
// category is listed with its tests aligned (failures first, then slowest first) and a summary box
// follows. test-results/results.json and test-results/report.txt keep the whole run.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { fileURLToPath } from 'node:url';
import { c, line, onLine, liveHeader, liveRow, categoryFooter, resultsTable, summaryTable, formatMs, transcript, splitName } from '../test/format.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });

const CATEGORIES = [
  { id: 'unit', title: 'Unit tests', subtitle: 'node:test — the Rust core through WebAssembly: matrices, paths, nodes, shapes; colours, history, settings, templates', tint: c.purple, run: runUnit },
  { id: 'rust', title: 'Rust tests', subtitle: 'cargo test — crates/svgcore (paths, booleans, curve fitting, stroke, trace, SVG text) and src-tauri (files, export, launch, pictures)', tint: c.magenta, run: runRust },
  { id: 'gui', title: 'GUI · web', subtitle: 'a fresh web build in a headless Edge / Chrome with real mouse and keys: drawing, selecting, paths, text, panels, export, layout', tint: c.blue, run: runGui },
  { id: 'desktop', title: 'Desktop · Windows', subtitle: 'the built app: its windows, printing through WebView2 into PDF files, the Rust side (export, booleans, clean up, pictures, launch arguments)', tint: c.orange, run: runDesktop },
];

// ───────────────────────── arguments

const args = process.argv.slice(2);
const listArg = (name) => {
  const index = args.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  if (index < 0) return null;
  const value = args[index].includes('=') ? args[index].split('=')[1] : args[index + 1];
  return new Set(String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean));
};
let selected = CATEGORIES.map((category) => category.id).filter((id) => id !== 'desktop' || process.platform === 'win32');
const only = listArg('only');
const skip = listArg('skip');
if (only) {
  const unknown = [...only].filter((id) => !CATEGORIES.some((category) => category.id === id));
  if (unknown.length) { console.error(`unknown category: ${unknown.join(', ')} (${CATEGORIES.map((category) => category.id).join(', ')})`); process.exit(2); }
  selected = CATEGORIES.map((category) => category.id).filter((id) => only.has(id));
}
if (skip) selected = selected.filter((id) => !skip.has(id));
const shots = args.includes('--shots');

// ───────────────────────── the spinner (what is going on between results)

let spinnerTimer = null;
let spinnerText = '';
let spinnerStart = 0;
function spin(text) {
  spinnerText = text;
  if (!process.stdout.isTTY || spinnerTimer) return;
  spinnerStart = performance.now();
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let frame = 0;
  spinnerTimer = setInterval(() => process.stdout.write(`\r\x1b[2K  ${c.cyan(frames[frame++ % frames.length])} ${c.dim(spinnerText)} ${c.gray(formatMs(performance.now() - spinnerStart))}`), 90);
}
function stopSpin() {
  if (!spinnerTimer) return;
  clearInterval(spinnerTimer);
  spinnerTimer = null;
  process.stdout.write('\r\x1b[2K');
}
let paused = false;
onLine(() => { paused = Boolean(spinnerTimer); stopSpin(); }, () => { if (paused) spin(spinnerText); });

/** Runs a command quietly (its output kept, not shown); `onText` sees it as it comes. */
function exec(command, commandArgs, { env = {}, shell = false, onText } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, commandArgs, { cwd: root, shell, env: { ...process.env, ...env } });
    let output = '';
    const take = (chunk) => { const text = chunk.toString(); output += text; onText?.(text); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => resolve({ code, output }));
    child.on('error', (error) => resolve({ code: -1, output: String(error) }));
  });
}

const tail = (text, n = 12) => String(text).split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(-n).join('\n');

// ───────────────────────── the categories

/** The Rust core as WebAssembly (the unit tests and the page need it); built when the Rust sources changed. */
async function wasm(report) {
  spin('building the Rust core as WebAssembly (when changed)…');
  const start = performance.now();
  const r = await exec(process.execPath, [path.join('scripts', 'build-wasm.mjs')]);
  if (r.code !== 0) report({ group: 'build', name: 'the Rust core builds as WebAssembly (crates/svgwasm)', ok: false, ms: performance.now() - start, reason: tail(r.output) });
  return r.code === 0;
}

async function runUnit(report) {
  if (!(await wasm(report))) return;
  const files = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(root, 'test', f));
  spin('running the unit tests…');
  for await (const event of run({ files, concurrency: 1 })) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const data = event.data;
    if (data.details?.type === 'suite') continue;
    const error = event.type === 'test:fail' ? data.details?.error : null;
    // "matrix: multiply …" in core.test.mjs → group "core › matrix".
    const file = path.basename(data.file ?? '', '.test.mjs');
    const split = splitName(data.name);
    report({
      group: split.group ? `${file} › ${split.group}` : file,
      name: split.name,
      ok: event.type === 'test:pass',
      skipped: data.skip ? (typeof data.skip === 'string' ? data.skip : true) : false,
      ms: data.details?.duration_ms ?? 0,
      reason: error ? String(error.cause?.message ?? error.message ?? error) : null,
    });
  }
}

/** cargo test, single-threaded, each test timed from the streamed output. */
function cargo(manifest, prefix) {
  return (report) => new Promise((resolve) => {
    spin(`compiling ${prefix}… (the first run takes a while)`);
    const child = spawn('cargo', ['test', '--manifest-path', manifest, '--', '--test-threads=1'], { cwd: root, env: { ...process.env, CARGO_TERM_COLOR: 'never', RUST_BACKTRACE: '0' } });
    let buffer = '';
    let stderr = '';
    let last = performance.now();
    const failed = [];
    const failureText = new Map();
    let failureName = null;
    const group = (name) => `${prefix}${name.includes('::') ? ` › ${name.split('::').slice(0, -1).filter((p) => p !== 'tests').join('::')}` : ''}`;
    const onText = (textLine) => {
      const m = textLine.match(/^test (\S+) \.\.\. (ok|FAILED|ignored)\s*$/);
      if (m) {
        const now = performance.now();
        const entry = { group: group(m[1]), name: m[1].split('::').pop().replace(/_/g, ' '), ms: now - last };
        last = now;
        if (m[2] === 'FAILED') failed.push({ ...entry, key: m[1] });
        else report({ ...entry, ok: true, skipped: m[2] === 'ignored' ? 'ignored' : false });
        return;
      }
      if (/^running \d+ tests?/.test(textLine)) last = performance.now();
      const header = textLine.match(/^---- (\S+) stdout ----$/);
      if (header) { failureName = header[1]; failureText.set(failureName, []); return; }
      if (/^(failures:|test result:)/.test(textLine)) failureName = null;
      if (failureName && textLine.trim()) failureText.get(failureName).push(textLine);
    };
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString().replace(/\r/g, '');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(onText);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      const compiling = text.match(/Compiling (\S+)/);
      if (compiling) spin(`compiling ${prefix}… ${compiling[1]}`);
      else if (/Running /.test(text)) spin(`running ${prefix} tests…`);
    });
    child.on('close', (code) => {
      if (buffer) onText(buffer);
      for (const entry of failed) report({ ...entry, ok: false, reason: (failureText.get(entry.key) ?? []).join('\n') || 'FAILED' });
      if (code !== 0 && !failed.length) report({ group: prefix, name: 'compiles', ok: false, ms: 0, reason: stderr.split('\n').filter((l) => /^error/.test(l)).slice(0, 12).join('\n') || `cargo exited with ${code}` });
      resolve();
    });
  });
}

async function runRust(report) {
  await cargo(path.join('crates', 'svgcore', 'Cargo.toml'), 'core')(report);
  await cargo(path.join('src-tauri', 'Cargo.toml'), 'desktop')(report);
}

/** A test script (test/gui.mjs, test/desktop.mjs) whose results come as "@@result {json}" lines. */
function script(file, scriptArgs, report, label, env = {}) {
  return new Promise((resolve) => {
    spin(`${label}: starting…`);
    const child = spawn(process.execPath, [path.join('test', file), ...scriptArgs], { cwd: root, env: { ...process.env, ...env, MYSVGEDITOR_TEST_EVENTS: '1', FORCE_COLOR: '' } });
    let buffer = '';
    let other = '';
    let seen = 0;
    const onText = (textLine) => {
      if (textLine.startsWith('@@result ')) {
        try { report(JSON.parse(textLine.slice(9))); seen += 1; spin(`${label}: ${seen} done…`); } catch { other += `${textLine}\n`; }
      } else if (textLine.trim()) other += `${textLine}\n`;
    };
    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString().replace(/\r/g, '');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(onText);
    });
    child.stderr.on('data', (chunk) => { other += chunk.toString(); });
    child.on('close', (code) => {
      if (buffer) onText(buffer);
      // The script stopped before its tests (no browser, no build …): one failed test with its words.
      if (code !== 0 && !seen) report({ group: 'run', name: `${file} runs`, ok: false, ms: 0, reason: tail(other) || `exited with ${code}` });
      resolve();
    });
  });
}

async function runGui(report) {
  if (!(await wasm(report))) return;
  spin('building the web app (vite build)…');
  const start = performance.now();
  const built = await exec(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build']);
  if (built.code !== 0) { report({ group: 'build', name: 'the web app builds (vite build)', ok: false, ms: performance.now() - start, reason: tail(built.output) }); return; }
  await script('gui.mjs', shots ? ['--shots'] : [], report, 'GUI');
}

async function runDesktop(report) {
  const exe = process.env.MYSVGEDITOR_E2E_EXE || path.join(root, 'src-tauri', 'target', 'release', 'MySVGEditor.exe');
  if (!fs.existsSync(exe)) {
    spin('building the desktop app (tauri build --no-bundle)…');
    const start = performance.now();
    const built = await exec('npx', ['tauri', 'build', '--no-bundle'], { shell: true, onText: (text) => { const m = text.match(/Compiling (\S+)/); if (m) spin(`building the desktop app… ${m[1]}`); } });
    if (built.code !== 0) { report({ group: 'build', name: 'the desktop app builds (tauri build)', ok: false, ms: performance.now() - start, reason: tail(built.output) }); return; }
  }
  await script('desktop.mjs', [], report, 'Desktop');
}

// ───────────────────────── run

const totalStart = performance.now();
const summary = [];
line();
line(`${c.inverseBlue(c.bold(' MySVGEditor tests '))} ${c.gray(new Date().toLocaleString('en-US'))}`);
line(c.gray(`  categories: ${selected.join(', ')}   (npm test -- --only unit,rust · --skip desktop · --shots)`));

for (const category of CATEGORIES.filter((item) => selected.includes(item.id))) {
  line();
  line(`${category.tint('▌')} ${c.bold(category.tint(category.title))} ${c.gray(`— ${category.subtitle}`)}`);
  liveHeader();
  const results = [];
  const start = performance.now();
  const report = (result) => { results.push(result); liveRow(result, results.length, performance.now() - start, category.tint); };
  try {
    await category.run(report);
  } catch (error) {
    report({ group: 'runner', name: 'runner error', ok: false, ms: 0, reason: error.stack ?? error.message });
  }
  stopSpin();
  const ms = performance.now() - start;
  categoryFooter(results, ms);
  summary.push({ ...category, results, ms });
}
stopSpin();

const width = 120;
line();
line(c.bold(c.blue(`${'━'.repeat(4)} Results (by category · failures first · slowest first) ${'━'.repeat(width - 60)}`)));
for (const { title, tint, results, ms } of summary) resultsTable(title, results, ms, tint);
const totals = summaryTable(summary, performance.now() - totalStart);

fs.writeFileSync(path.join(root, 'test-results', 'results.json'), JSON.stringify({
  date: new Date().toISOString(),
  selected,
  ...totals,
  categories: summary.map(({ id, title, results, ms }) => ({ id, title, ms: Math.round(ms), passed: results.filter((r) => r.ok && !r.skipped).length, failed: results.filter((r) => !r.ok).length, results })),
}, null, 2));
fs.writeFileSync(path.join(root, 'test-results', 'report.txt'), `MySVGEditor test report — ${new Date().toLocaleString('en-US')}\n\n${transcript.join('\n')}\n`);
line(c.gray('  Details: test-results/results.json · test-results/report.txt'));
process.exit(totals.failed ? 1 : 0);
