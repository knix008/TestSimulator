// Project files that must agree with each other: package.json, tauri.conf.json, lib.rs, popups, capabilities, .gitignore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POPUPS } from '../../src/platform/popups.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const pkg = JSON.parse(read('package.json'));
const conf = JSON.parse(read('src-tauri', 'tauri.conf.json'));

test('package.json: name, version and the npm scripts the docs name', () => {
  assert.equal(pkg.productName, 'MyConcept');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  for (const name of ['start', 'dev', 'build:web', 'test', 'build:win', 'build:mac', 'build:linux', 'build:all', 'build:icons', 'build:docs']) assert.ok(pkg.scripts[name], name);
  for (const script of Object.values(pkg.scripts)) {
    const file = /node (scripts\/[\w.-]+\.mjs)/.exec(script)?.[1];
    if (file && !/make-doc-images/.test(file)) assert.ok(fs.existsSync(path.join(root, file)), file);
  }
});

test('tauri.conf.json: identity, version, file associations, bundle', () => {
  assert.equal(conf.identifier, 'com.shkwon.myconcept');
  assert.equal(conf.productName, 'MyConcept');
  assert.equal(conf.version, '../package.json');
  assert.equal(conf.build.devUrl, 'http://localhost:1530');
  const exts = conf.bundle.fileAssociations.flatMap((a) => a.ext);
  assert.deepEqual(exts.sort(), ['mctpl', 'myconcept']);
  for (const iconFile of conf.bundle.icon) assert.ok(fs.existsSync(path.join(root, 'src-tauri', iconFile)), iconFile);
  assert.equal(conf.bundle.windows.nsis.installerHooks, 'windows/hooks.nsh');
  assert.ok(fs.existsSync(path.join(root, 'src-tauri', 'windows', 'hooks.nsh')));
});

test('tauri.conf.json: every bundled resource exists (after npm run build:docs)', () => {
  for (const source of Object.keys(conf.bundle.resources)) assert.ok(fs.existsSync(path.join(root, 'src-tauri', source)), source);
});

test('Cargo.toml version follows package.json', () => {
  const cargo = read('src-tauri', 'Cargo.toml');
  assert.match(cargo, new RegExp(`^version = "${pkg.version.replace(/\./g, '\\.')}"`, 'm'));
});

test('the database drivers are there: SQLite, MySQL/MariaDB, PostgreSQL (sqlx) and SQL Server (tiberius); the API server', () => {
  const cargo = read('src-tauri', 'Cargo.toml');
  const sqlx = /^sqlx = \{[^\n]*features = \[([^\]]*)\]/m.exec(cargo)?.[1] ?? '';
  for (const feature of ['any', 'sqlite', 'mysql', 'postgres']) assert.ok(sqlx.includes(`"${feature}"`), `sqlx feature ${feature}`);
  assert.match(cargo, /^tiberius = /m);
  assert.match(cargo, /^tiny_http = /m);
});

test('Settings › Database and Settings › API: tabs, settings keys and the commands they use', () => {
  const popup = read('src', 'popup.js');
  for (const tab of ["['database', 'database', 'settings.database']", "['api', 'plug', 'settings.api']"]) assert.ok(popup.includes(tab), tab);
  const settings = read('src', 'domain', 'settings.js');
  for (const key of ['dbKind', 'dbFile', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbSavePassword', 'dbPassword', 'dbWorkspace', 'syncEnabled', 'syncSeconds', 'apiEnabled', 'apiPort', 'apiToken']) {
    assert.match(settings, new RegExp(`\\b${key}:`), key);
  }
  const rust = read('src-tauri', 'src', 'lib.rs');
  const native = read('src', 'platform', 'native.js');
  for (const command of ['db_default_file', 'db_test', 'db_list_workspaces', 'db_load_workspace', 'db_save_workspace', 'db_delete_workspace', 'db_changes_since', 'db_presence', 'db_leave', 'db_forget', 'db_create_database', 'api_form_result', 'site_publish', 'api_start', 'api_stop', 'api_status', 'fetch_url_meta', 'write_backup']) {
    const handler = /generate_handler!\[([\s\S]*?)\]/.exec(rust)?.[1] ?? '';
    assert.match(handler, new RegExp(`\\b${command}\\b`), `${command} registered in lib.rs`);
    assert.ok(native.includes(`'${command}'`), `${command} called from native.js`);
  }
});

test('POPUP_KINDS in lib.rs match the popup sizes in platform/popups.js', () => {
  const rust = read('src-tauri', 'src', 'lib.rs');
  const list = /const POPUP_KINDS: &\[&str\] = &\[([\s\S]*?)\];/.exec(rust)[1];
  const kinds = [...list.matchAll(/"([\w-]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(kinds, Object.keys(POPUPS).sort());
});

test('every popup kind has a render function in popup.js', () => {
  const popup = read('src', 'popup.js');
  const table = /render\(\) \{[\s\S]*?\(\{([\s\S]*?)\}\)\[kind\]/.exec(popup)[1];
  for (const kind of Object.keys(POPUPS)) {
    const fn = new RegExp(`\\b${kind}: (\\w+)`).exec(table)?.[1];
    assert.ok(fn, `no renderer for ${kind}`);
    assert.match(popup, new RegExp(`function ${fn}\\(`), fn);
  }
});

test('capabilities cover the main, popup and document windows and the dialogs', () => {
  const caps = JSON.parse(read('src-tauri', 'capabilities', 'default.json'));
  assert.deepEqual(caps.windows, ['main', 'popup-*', 'doc-*']);
  for (const p of ['dialog:allow-open', 'dialog:allow-save', 'core:window:allow-set-min-size', 'core:window:allow-start-dragging']) assert.ok(caps.permissions.includes(p), p);
});

test('every command the page invokes is registered in lib.rs', () => {
  const rust = read('src-tauri', 'src', 'lib.rs');
  const handlers = /generate_handler!\[([\s\S]*?)\]/.exec(rust)[1];
  const registered = new Set(handlers.split(',').map((s) => s.trim()).filter(Boolean));
  const used = new Set();
  const visit = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) visit(p); else if (p.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/invoke\('([a-z_]+)'/g)) used.add(m[1]); } };
  visit(path.join(root, 'src'));
  assert.deepEqual([...used].filter((name) => !registered.has(name)), []);
});

test('.gitignore keeps build output and installers out of git', () => {
  const ignore = read('.gitignore');
  for (const entry of ['node_modules/', 'dist/', 'src-tauri/target/', 'release/', '/MyConcept-*.exe', '/MyConcept-*.dmg', '/MyConcept-*.deb', 'test-results/']) assert.ok(ignore.includes(entry), entry);
});

test('the web page and vite config name MyConcept on its own port', () => {
  assert.match(read('index.html'), /<title>MyConcept<\/title>/);
  assert.match(read('vite.config.js'), /port: 1530/);
});
