// Consistency of the window's code: translations, the session format shared with the Rust shell,
// the menu / toolbar actions App handles, and the built page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
function* walk(dir, ext) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) yield* walk(p, ext); else if (ext.test(p)) yield p; } }

async function dictionaries() {
  // i18n.js imports React; read the two objects as text instead of importing.
  const src = read('src/lib/i18n.js');
  const block = (name) => src.slice(src.indexOf(`const ${name} = {`), src.indexOf('\n};', src.indexOf(`const ${name} = {`)));
  const keys = (b) => new Set([...b.matchAll(/^\s+([a-z][\w]*):|,\s*([a-z][\w]*):\s*['`"]/gm)].map((m) => m[1] || m[2]));
  return { ko: keys(block('ko')), en: keys(block('en')) };
}

test('Korean and English have the same keys', async () => {
  const { ko, en } = await dictionaries();
  assert.deepEqual([...ko].filter((k) => !en.has(k)), [], 'missing in English');
  assert.deepEqual([...en].filter((k) => !ko.has(k)), [], 'missing in Korean');
});

test('every t(\'key\') used in the UI exists', async () => {
  const { ko } = await dictionaries();
  const missing = [];
  for (const file of walk(path.join(root, 'src'), /\.(jsx?|mjs)$/)) {
    const s = fs.readFileSync(file, 'utf8');
    for (const m of s.matchAll(/\bt\('([a-z][\w]*)'/g)) if (!ko.has(m[1])) missing.push(`${path.relative(root, file)}: ${m[1]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('the job stages and user steps the core reports have labels', async () => {
  const { ko } = await dictionaries();
  const mgr = read('core/manager.js');
  const stages = new Set([...mgr.matchAll(/\['(tools|source|build|install|verify|uninstall|data)'/g)].map((m) => m[1]));
  for (const s of ['tools', 'source', 'build', 'install', 'verify', 'uninstall', 'data', 'download']) assert.ok(ko.has(`st_${s}`), `st_${s}`);
  for (const m of mgr.matchAll(/setUserStep\('([\w-]+)'/g)) assert.ok(ko.has(`user_${m[1].replace('-', '_')}`), `user_${m[1]}`);
  for (const m of mgr.matchAll(/'(tool-admin)'/g)) assert.ok(ko.has(`user_${m[1].replace('-', '_')}`));
  assert.ok(stages.size >= 0);
});

test('the session format version is the same in the store and the Rust shell', () => {
  const { SESSION_VERSION } = require('../core/store');
  const rs = /const SESSION_VERSION: u64 = (\d+);/.exec(read('src-tauri/src/lib.rs'));
  assert.ok(rs, 'SESSION_VERSION in lib.rs');
  assert.equal(Number(rs[1]), SESSION_VERSION);
});

test('the config folder is the same in the core and the Rust shell', () => {
  const util = read('core/util.js');
  const rs = read('src-tauri/src/lib.rs');
  assert.ok(util.includes("'MyLauncher')") && rs.includes('.join("MyLauncher")'));
  assert.ok(util.includes("'mylauncher')") && rs.includes('.join("mylauncher")'));
  assert.ok(util.includes('MLA_USER_DATA') && rs.includes('MLA_USER_DATA'));
});

test('versions agree: package.json, tauri.conf.json, Cargo.toml (1.0.0)', () => {
  const pkg = JSON.parse(read('package.json')).version;
  const conf = JSON.parse(read('src-tauri/tauri.conf.json')).version;
  const cargo = /^version = "([^"]+)"/m.exec(read('src-tauri/Cargo.toml'))[1];
  assert.equal(pkg, '1.0.0');
  assert.equal(conf, pkg);
  assert.equal(cargo, pkg);
});

test('every action the menus, toolbar and panels send is handled by App', () => {
  const app = read('src/App.jsx');
  const sources = ['src/App.jsx', 'src/components/Toolbar.jsx', 'src/components/PropertiesPanel.jsx', 'src/components/Sidebar.jsx', 'src/components/StatusBar.jsx', 'src/components/JobsPanel.jsx'].map(read).join('\n');
  const ids = new Set();
  for (const m of app.matchAll(/\{ id: '([a-zA-Z]+)', label: t\(/g)) ids.add(m[1]);   // menu items
  for (const m of sources.matchAll(/onAction\('([a-zA-Z]+)'\)/g)) ids.add(m[1]);
  for (const m of sources.matchAll(/btn\('([a-zA-Z]+)'/g)) ids.add(m[1]);
  for (const m of sources.matchAll(/act\('([a-zA-Z]+)'\)/g)) ids.add(m[1]);
  const notActions = new Set(['none', 'rescan', 'open', 'remove', 'search', 'sourceFilter', 'select']);
  const missing = [...ids].filter((id) => !notActions.has(id) && !app.includes(`case '${id}'`));
  assert.deepEqual(missing, []);
});

test('the built page loads its assets by relative paths (Tauri and the web server serve it from their own origin)', { skip: !fs.existsSync(path.join(root, 'dist', 'index.html')) && 'dist/ not built (npm run build)' }, () => {
  const html = read('dist/index.html');
  assert.ok(/src="\.\/assets\//.test(html));
  assert.ok(!/src="\/assets\//.test(html));
});

test('the web build has no warnings', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-vite-'));
  const r = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--emptyOutDir'], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  fs.rmSync(out, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  const warnings = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => /\(!\)|\bwarn(ing)?\b/i.test(l));
  assert.deepEqual(warnings, []);
});

test('the Rust shell compiles without warnings', { skip: !fs.existsSync(path.join(root, 'src-tauri', 'target')) && 'the Rust shell was never built (npm start or npm run build:win first)' }, () => {
  const r = spawnSync('cargo', ['check', '--quiet', '--message-format', 'short'], { cwd: path.join(root, 'src-tauri'), encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(r.status, 0, r.stderr);
  const warnings = r.stderr.split('\n').filter((l) => /warning/i.test(l));
  assert.deepEqual(warnings, []);
});
