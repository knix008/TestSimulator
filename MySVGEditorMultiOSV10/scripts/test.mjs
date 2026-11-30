// npm test — every check, stage by stage, then one summary table:
//   unit   node:test (matrices, paths, colours, history, settings, strings, icons, samples)
//   rust   cargo test (files, explorer, window state)
//   gui    a fresh web build in a headless Edge / Chrome, driven with real mouse and keys
//   desktop  (Windows) the built app: its windows, the printers, printing through WebView2 into PDF files
//   npm test -- --only unit,gui      some of the stages
//   npm test -- --shots              GUI screenshots in test-results/gui/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg > 0 ? process.argv[onlyArg + 1].split(',') : ['unit', 'rust', 'gui', 'desktop'];
const shots = process.argv.includes('--shots');
const C = { green: '\x1b[32m', red: '\x1b[31m', gray: '\x1b[90m', cyan: '\x1b[36m', bold: '\x1b[1m', reset: '\x1b[0m' };
fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });

/** Runs a command, showing its output as it comes and keeping it for counting. */
function run(command, args, { shell = false, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: root, shell, env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
    child.on('close', (code) => resolve({ ok: code === 0, out }));
    child.on('error', (error) => resolve({ ok: false, out: String(error) }));
  });
}

const stages = [];
async function stage(name, fn) {
  console.log(`\n${C.cyan}${C.bold}━━ ${name}${C.reset}`);
  const started = Date.now();
  const result = await fn();
  stages.push({ name, ...result, s: (Date.now() - started) / 1000 });
}

if (only.includes('unit')) {
  await stage('unit (node:test)', async () => {
    const files = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join('test', f));
    const { ok, out } = await run(process.execPath, ['--test', ...files]);
    const n = (k) => Number(new RegExp(`ℹ ${k} (\\d+)`).exec(out)?.[1] ?? 0);
    const failures = [...out.matchAll(/✖ (.+?) \(\d/g)].map((m) => m[1]).filter((x) => !/^failing tests/.test(x));
    return { ok, passed: n('pass'), failed: n('fail'), skipped: n('skipped'), failures };
  });
}

if (only.includes('rust')) {
  await stage('rust (cargo test)', async () => {
    const { ok, out } = await run('cargo', ['test', '--manifest-path', path.join('src-tauri', 'Cargo.toml')]);
    let passed = 0; let failed = 0;
    for (const m of out.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)) { passed += Number(m[1]); failed += Number(m[2]); }
    const failures = [...out.matchAll(/^test (\S+) \.\.\. FAILED/gm)].map((m) => m[1]);
    return { ok, passed, failed, skipped: 0, failures: failures.length || ok ? failures : ['cargo test did not finish (see the output above)'] };
  });
}

if (only.includes('gui')) {
  await stage('gui (headless browser)', async () => {
    const built = await run('npm', ['run', 'build:web'], { shell: process.platform === 'win32' });
    if (!built.ok) return { ok: false, passed: 0, failed: 1, skipped: 0, failures: ['the web build failed'] };
    const { ok } = await run(process.execPath, [path.join('test', 'gui.mjs'), ...(shots ? ['--shots'] : [])]);
    const file = path.join(root, 'test-results', 'gui-headless-browser-.json');
    const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    return { ok, passed: data?.passed ?? 0, failed: data?.failed ?? (ok ? 0 : 1), skipped: data?.skipped ?? 0, failures: data?.results.filter((r) => !r.ok).map((r) => `${r.name} — ${r.reason}`) ?? [] };
  });
}

if (only.includes('desktop') && process.platform === 'win32') {
  await stage('desktop (Windows app)', async () => {
    const exe = process.env.MYSVGEDITOR_E2E_EXE || path.join(root, 'src-tauri', 'target', 'release', 'MySVGEditor.exe');
    if (!fs.existsSync(exe)) {
      const built = await run('npx', ['tauri', 'build', '--no-bundle'], { shell: true });
      if (!built.ok) return { ok: false, passed: 0, failed: 1, skipped: 0, failures: ['the desktop build failed'] };
    }
    const { ok } = await run(process.execPath, [path.join('test', 'desktop.mjs')]);
    const file = path.join(root, 'test-results', 'desktop-windows-app-.json');
    const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    return { ok, passed: data?.passed ?? 0, failed: data?.failed ?? (ok ? 0 : 1), skipped: data?.skipped ?? 0, failures: data?.results.filter((r) => !r.ok).map((r) => `${r.name} — ${r.reason}`) ?? [] };
  });
}

// ───────────────────────── summary
const width = Math.max(...stages.map((s) => s.name.length), 5);
const line = '─'.repeat(width + 44);
console.log(`\n${C.bold}Summary${C.reset}\n${line}`);
console.log(`${'Stage'.padEnd(width)}  ${'Result'.padEnd(6)}  ${'Pass'.padStart(5)}  ${'Fail'.padStart(5)}  ${'Skip'.padStart(5)}  ${'Time'.padStart(8)}`);
console.log(line);
for (const s of stages) {
  const result = s.ok ? `${C.green}PASS  ${C.reset}` : `${C.red}FAIL  ${C.reset}`;
  console.log(`${s.name.padEnd(width)}  ${result}  ${C.green}${String(s.passed).padStart(5)}${C.reset}  ${s.failed ? C.red : C.gray}${String(s.failed).padStart(5)}${C.reset}  ${C.gray}${String(s.skipped).padStart(5)}${C.reset}  ${`${s.s.toFixed(1)} s`.padStart(8)}`);
}
console.log(line);
const total = stages.reduce((acc, s) => ({ passed: acc.passed + s.passed, failed: acc.failed + s.failed, skipped: acc.skipped + s.skipped }), { passed: 0, failed: 0, skipped: 0 });
console.log(`${'Total'.padEnd(width)}  ${stages.every((s) => s.ok) ? `${C.green}PASS  ${C.reset}` : `${C.red}FAIL  ${C.reset}`}  ${String(total.passed).padStart(5)}  ${String(total.failed).padStart(5)}  ${String(total.skipped).padStart(5)}`);
const failures = stages.flatMap((s) => (s.failures ?? []).map((f) => `${s.name}: ${f}`));
if (failures.length) console.log(`\n${C.red}${C.bold}Failures${C.reset}\n${failures.map((f) => `  ${C.red}✘${C.reset} ${f}`).join('\n')}`);
fs.writeFileSync(path.join(root, 'test-results', 'summary.json'), JSON.stringify({ stages, total }, null, 2));
process.exit(stages.every((s) => s.ok) ? 0 : 1);
