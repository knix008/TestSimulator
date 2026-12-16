// npm test [categories…] [--only=text]: js · package · rust · warnings · web · desktop. Results as aligned columns with
// badges; a long name wraps inside its column. Failures are listed again at the end.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run as runTests } from 'node:test';
import { at, c, main, root, tauri, walk } from './lib.mjs';
import { buildPage } from './web.mjs';

const ALL = ['js', 'package', 'rust', 'warnings', 'web', 'desktop'];
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).toLowerCase() ?? '';
const results = [];
const NAME_WIDTH = 78;

function wrap(text, width) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

function report(category, group, name, ok, ms, { error = null, skipped = false } = {}) {
  results.push({ category, group, name, ok, ms, error, skipped });
  const badge = skipped ? c.bgYellow(' SKIP ') : ok ? c.bgGreen(' PASS ') : c.bgRed(' FAIL ');
  const groups = wrap(group, 18);
  const names = wrap(name, NAME_WIDTH);
  for (let i = 0; i < Math.max(groups.length, names.length); i += 1) {
    const a = (groups[i] ?? '').padEnd(18);
    const b = (names[i] ?? '').padEnd(NAME_WIDTH);
    console.log(i ? `${' '.repeat(18)}${c.dim(a)}  ${b}` : `${badge}  ${c.cyan(category.padEnd(8))}  ${c.dim(a)}  ${b}  ${c.dim(`${Math.round(ms)} ms`.padStart(9))}`);
  }
  if (error) for (const l of String(error).split('\n').slice(0, 8)) console.log(`${' '.repeat(38)}${c.red(l)}`);
}

const messageOf = (error) => { const e = error?.cause ?? error; return e?.message ?? String(e); };

async function nodeTests(category, dir) {
  const files = walk(at(dir)).filter((f) => f.endsWith('.test.js')).map((f) => at(dir, f));
  await new Promise((resolve) => {
    const stream = runTests({ files, concurrency: true, ...(only ? { testNamePatterns: new RegExp(only.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } : {}) });
    const fileOf = (d) => (d.file ? path.basename(d.file, '.test.js') : '');
    stream.on('test:pass', (d) => { if (d.nesting === 0 && !d.name.endsWith('.js') && !d.skip) report(category, fileOf(d), d.name, true, d.details.duration_ms); });
    stream.on('test:fail', (d) => { if (d.nesting === 0) report(category, fileOf(d), path.basename(d.name), false, d.details.duration_ms, { error: messageOf(d.details.error) }); });
    stream.on('end', resolve);
    stream.resume();
  });
}

async function cases(category, app, list) {
  const launched = performance.now();
  try { await app.start(); report(category, 'launch', 'started, the page is ready', true, performance.now() - launched); } catch (error) {
    report(category, 'launch', 'started, the page is ready', false, performance.now() - launched, { error: messageOf(error) });
    await app.stop();
    return;
  }
  for (const test of list.filter((x) => !only || `${x.group} ${x.name}`.toLowerCase().includes(only))) {
    const start = performance.now();
    try {
      const outcome = await test.run(app);
      report(category, test.group ?? '', test.name, true, performance.now() - start, { skipped: Boolean(outcome?.skipped) });
    } catch (error) {
      report(category, test.group ?? '', test.name, false, performance.now() - start, { error: messageOf(error) });
      await app.recover?.();
    }
  }
  await app.stop();
}

const RUN = {
  js: () => nodeTests('js', 'test/unit'),
  package: () => nodeTests('package', 'test/static'),
  async rust() {
    if (!fs.existsSync(at('dist', 'index.html'))) buildPage({ quiet: true });
    const start = performance.now();
    // The app, and the disc crate it shares with the browser.
    const runs = [['src-tauri', 'Cargo.toml'], ['src-tauri', 'disc', 'Cargo.toml']].map((file) => spawnSync('cargo', ['test', '--manifest-path', at(...file), '--lib'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, CARGO_TARGET_DIR: at('src-tauri', 'target', ...(file.length > 2 ? ['wasm'] : [])) } }));
    fs.rmSync(at('src-tauri', 'disc', 'Cargo.lock'), { force: true });
    const r = { status: runs.find((x) => x.status !== 0)?.status ?? 0, stdout: runs.map((x) => x.stdout).join('\n'), stderr: runs.map((x) => x.stderr).join('\n') };
    const lines = [...(r.stdout ?? '').matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm)];
    for (const [, name, state] of lines) { const parts = name.split('::'); report('rust', parts[0], parts.slice(1).filter((x) => x !== 'tests').join(' ').replace(/_/g, ' '), state !== 'FAILED', 0, { skipped: state === 'ignored' }); }
    if (!lines.length || r.status !== 0) report('rust', 'cargo', 'cargo test', r.status === 0, performance.now() - start, { error: r.status === 0 ? null : `${r.stderr}\n${r.stdout}`.split('\n').filter((l) => /error|panicked|assert/.test(l)).join('\n') });
  },
  async warnings() {
    const start = performance.now();
    fs.utimesSync(at('src-tauri', 'src', 'lib.rs'), new Date(), new Date());
    const r = spawnSync('cargo', ['check', '--manifest-path', at('src-tauri', 'Cargo.toml'), '--all-targets'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
    const found = (r.stderr ?? '').split('\n').filter((l) => /^(warning|error)/.test(l));
    report('warnings', 'cargo', 'cargo check says nothing', r.status === 0 && !found.length, performance.now() - start, { error: found.join('\n') || null });
  },
  async web() {
    buildPage({ quiet: true });
    const { WebApp } = await import('../test/e2e/web.harness.mjs');
    const { cases: list } = await import('../test/e2e/web.suite.mjs');
    const { cases: tools } = await import('../test/e2e/tools.suite.mjs');
    const { cases: clips } = await import('../test/e2e/clips.suite.mjs');
    const { cases: services } = await import('../test/e2e/services.suite.mjs');
    const { cases: recorder } = await import('../test/e2e/recorder.suite.mjs');
    const { cases: burner } = await import('../test/e2e/burner.suite.mjs');
    const { cases: pdf } = await import('../test/e2e/pdf.suite.mjs');
    const { cases: packs } = await import('../test/e2e/packs.suite.mjs');
    const { cases: people } = await import('../test/e2e/people.suite.mjs');
    const { cases: upload } = await import('../test/e2e/upload.suite.mjs');
    await cases('web', new WebApp(), [...list, ...tools, ...clips, ...services, ...recorder, ...burner, ...pdf, ...packs, ...people, ...upload].filter((x) => !x.desktopOnly));
  },
  async desktop() {
    tauri(['build', '--debug', '--no-bundle'], { env: { CARGO_TARGET_DIR: at('src-tauri', 'target', 'e2e') } });
    const { App } = await import('../test/e2e/harness.mjs');
    const { cases: list } = await import('../test/e2e/desktop.suite.mjs');
    await cases('desktop', new App(), list);
  },
};

main(import.meta.url, async () => {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  for (const name of wanted) if (!RUN[name]) throw new Error(`unknown category ${name} (${ALL.join(' · ')})`);
  const start = performance.now();
  for (const name of ALL.filter((x) => !wanted.length || wanted.includes(x))) {
    console.log(`\n${c.bgBlue(` ${name.toUpperCase()} `)}`);
    await RUN[name]();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${c.bold('Summary')}`);
  for (const name of ALL) {
    const mine = results.filter((r) => r.category === name);
    if (mine.length) console.log(`  ${name.padEnd(10)} ${c.green(String(mine.filter((r) => r.ok && !r.skipped).length).padStart(5))} passed ${c.red(String(mine.filter((r) => !r.ok).length).padStart(4))} failed ${c.yellow(String(mine.filter((r) => r.skipped).length).padStart(4))} skipped`);
  }
  for (const r of failed) console.log(`${c.bgRed(' FAIL ')}  ${r.category} · ${r.group} · ${r.name}`);
  console.log(`  ${((performance.now() - start) / 1000).toFixed(1)} s`);
  process.exit(failed.length ? 1 : 0);
});
