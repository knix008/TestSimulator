// The manager with a stand-in GitHub: registering a repository lists its programs, a program pushed later
// shows up as new at the next check, a changed folder of an installed program becomes an update, and a
// program set to automatic update gets an update job. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const gh = require('../core/github');
const osi = require('../core/osinstall');
const { createStore } = require('../core/store');
const { createJobs } = require('../core/jobs');
const { createEvents } = require('../core/events');
const { createManager } = require('../core/manager');

// A fake repository: path → content; folder tree SHAs change when something inside changes.
function fakeRepo(files) {
  let head = 1;
  const state = { files: { ...files } };
  const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
  const treeOf = () => {
    const dirs = new Map();
    for (const [p, text] of Object.entries(state.files)) {
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) {
        const d = parts.slice(0, i).join('/');
        dirs.set(d, (dirs.get(d) || '') + p + text);
      }
    }
    return [...[...dirs].map(([d, acc]) => ({ path: d, type: 'tree', sha: sha(acc) })), ...Object.entries(state.files).map(([p, text]) => ({ path: p, type: 'blob', sha: sha(p + text) }))];
  };
  Object.assign(gh, {
    repoInfo: async () => ({ defaultBranch: 'main', description: 'test', private: false }),
    headSha: async () => ({ changed: true, sha: `c${head}`, etag: `e${head}` }),
    tree: async () => ({ changed: true, etag: '', truncated: false, entries: treeOf() }),
    raw: async (_o, _r, _ref, file) => { if (!(file in state.files)) throw new Error('404'); return Buffer.from(state.files[file]); },
    commitInfo: async (_o, _r, s) => ({ sha: s, date: '2026-12-02T00:00:00Z', message: 'change' }),
    lastCommitFor: async (_o, _r, _b, sub) => ({ sha: 'x', date: state.lastChange[sub] || '2026-01-01T00:00:00Z', message: 'change' }),
  });
  state.lastChange = {};
  return { push(changes) { Object.assign(state.files, changes); head++; } };
}

const tauriApp = (name, version) => ({
  [`${name}/package.json`]: JSON.stringify({ name: name.toLowerCase(), version, scripts: { 'build:win': 'x' }, devDependencies: { '@tauri-apps/cli': '2' } }),
  [`${name}/src-tauri/tauri.conf.json`]: JSON.stringify({ productName: `Zz Test ${name}`, version, identifier: `com.test.${name.toLowerCase()}` }),
  [`${name}/src-tauri/Cargo.toml`]: '[package]\nname = "x"\n',
});

osi.refreshInstalled = async () => true;   // the tests never read this computer's programs

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-mgr-'));
  const store = createStore(dir);
  const events = createEvents();
  const seen = [];
  const emit = events.emit;
  events.emit = (type, data) => { seen.push({ type, ...data }); emit(type, data); };
  const jobs = createJobs({ logDir: path.join(dir, 'logs') });
  const tools = { status: () => ({ status: 'system' }), install: async () => ({}), buildEnv: () => process.env, gitExe: () => null, dotnetMajor: () => 0 };
  const manager = createManager({ store, tools, jobs, events });
  return { store, manager, jobs, seen };
}

test('a registered repository lists its programs; nothing is "new" on the first scan', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0'), ...tauriApp('Beta', '2.0.0') });
  const { manager } = setup();
  const src = await manager.addSource({ url: 'https://github.com/me/mono' });
  assert.equal(src.appCount, 2);
  const apps = manager.listApps();
  assert.deepEqual(apps.map((a) => a.name).sort(), ['Zz Test Alpha', 'Zz Test Beta']);
  assert.ok(apps.every((a) => !a.isNew));
  assert.equal(apps.find((a) => a.path === 'Alpha').version, '1.0.0');
  assert.equal(apps.find((a) => a.path === 'Alpha').kind, 'tauri');
});

test('a program pushed to the repository later appears as new at the next check', async () => {
  const repo = fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0') });
  const { manager, seen } = setup();
  await manager.addSource({ url: 'me/mono' });
  repo.push(tauriApp('Gamma', '0.1.0'));
  const r = await manager.checkAll();
  assert.equal(r.results[0].newApps.length, 1);
  const gamma = manager.listApps().find((a) => a.path === 'Gamma');
  assert.ok(gamma && gamma.isNew);
  assert.ok(seen.some((e) => e.type === 'new-apps' && e.names.includes('Zz Test Gamma')));
  manager.markSeen([gamma.id]);
  assert.equal(manager.listApps().find((a) => a.path === 'Gamma').isNew, false);
});

test('a changed folder of an installed program is an update; automatic update queues a job', async () => {
  const repo = fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0'), ...tauriApp('Beta', '1.0.0') });
  const { manager, store, jobs, seen } = setup();
  await manager.addSource({ url: 'me/mono' });
  const reg = store.registry();
  const alpha = Object.values(reg.apps).find((a) => a.path === 'Alpha');
  const beta = Object.values(reg.apps).find((a) => a.path === 'Beta');
  // As if MyLauncher had installed both (portable records whose folders exist).
  for (const a of [alpha, beta]) a.installed = { method: 'portable', location: fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-inst-')), exe: '', version: '1.0.0', treeSha: a.treeSha, at: Date.now() };
  manager.updateAppSettings(beta.id, { autoUpdate: 'auto' });
  assert.ok(!manager.listApps().some((a) => a.update));
  repo.push({ 'Alpha/src/main.js': 'changed', 'Beta/src-tauri/tauri.conf.json': JSON.stringify({ productName: 'Zz Test Beta', version: '1.1.0', identifier: 'com.test.beta' }) });
  await manager.checkAll();
  const apps = manager.listApps();
  assert.equal(apps.find((a) => a.path === 'Alpha').update, true);
  assert.ok(seen.some((e) => e.type === 'updates' && e.names.includes('Zz Test Alpha')));
  const betaJob = jobs.list().find((j) => j.appId === beta.id);
  assert.ok(betaJob, 'automatic update job for Beta');
  assert.equal(betaJob.action, 'update');
  assert.ok(!jobs.list().some((j) => j.appId === alpha.id), 'Alpha is set to notify only');
  jobs.shutdown();
});

test('per-program settings: user-data removal and data folders are kept per app', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0'), ...tauriApp('Beta', '1.0.0') });
  const { manager } = setup();
  await manager.addSource({ url: 'me/mono' });
  const [a, b] = manager.listApps().sort((x, y) => x.path.localeCompare(y.path));
  manager.updateAppSettings(a.id, { removeUserData: true, dataPaths: [path.join(os.homedir(), '.mla-test-alpha')] });
  const da = manager.appDetail(a.id);
  const db = manager.appDetail(b.id);
  assert.equal(da.settings.removeUserData, true);
  assert.equal(db.settings.removeUserData, false);
  assert.ok(da.dataPaths.some((p) => p.path.endsWith('.mla-test-alpha')));
  assert.ok(!db.dataPaths.some((p) => p.path.endsWith('.mla-test-alpha')));
});

test('a folder-scoped address (…/tree/main/Folder) lists only that program', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0'), ...tauriApp('Beta', '1.0.0') });
  const { manager } = setup();
  const src = await manager.addSource({ url: 'https://github.com/me/mono/tree/main/Beta' });
  assert.equal(src.appCount, 1);
  const [app] = manager.listApps();
  assert.equal(app.path, 'Beta');
  assert.equal(app.name, 'Zz Test Beta');
});

test('one installation belongs to one folder of a product (V10 / V20 of the same name)', async () => {
  const same = (dir, version) => ({
    [`${dir}/package.json`]: '{}',
    [`${dir}/src-tauri/tauri.conf.json`]: JSON.stringify({ productName: 'Same Product', version, identifier: 'com.test.same' }),
  });
  fakeRepo({ 'package.json': '{}', ...same('SameMultiOSV10', '1.0.0'), ...same('SameMultiOSV20', '2.0.0'), ...same('SameMultiOSV30', '3.0.0') });
  const real = osi.findInstalled;
  osi.findInstalled = (a) => (a.meta && a.meta.productName === 'Same Product' ? { method: 'installer', key: 'HKCU/Same', version: '2.0.0', location: 'C:/Same' } : null);
  try {
    const { manager } = setup();
    await manager.addSource({ url: 'me/mono' });
    const owners = manager.listApps().filter((a) => a.installed).map((a) => a.path);
    assert.deepEqual(owners, ['SameMultiOSV20']);   // its version is the installed one
    const v30 = manager.listApps().find((a) => a.path === 'SameMultiOSV30');
    assert.equal(v30.update, false);   // not installed, so no update either
  } finally { osi.findInstalled = real; }
});

test('the default repository is registered once per installation; one the user removed stays removed', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0') });
  const { manager, store } = setup();
  manager.ensureDefaultSource('https://github.com/knix008/TestSimulator.git');
  await new Promise((r) => setTimeout(r, 300));
  const [src] = manager.listSources();
  assert.equal(src.id, 'knix008-testsimulator');
  assert.equal(src.isDefault, true);
  manager.removeSource(src.id);
  const again = createManager({ store, tools: { status: () => ({ status: 'system' }), gitExe: () => null, buildEnv: () => process.env }, jobs: createJobs({ logDir: path.join(store.dir, 'logs2') }), events: createEvents() });
  again.ensureDefaultSource('https://github.com/knix008/TestSimulator');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(again.listSources().length, 0);
});

test('a default repository whose first add failed (rate limit, offline) is added at the next check', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Alpha', '1.0.0') });
  const ok = gh.repoInfo;
  gh.repoInfo = async () => { throw Object.assign(new Error('GitHub API rate limit reached'), { code: 'ERATELIMIT' }); };
  const { manager, store } = setup();
  await manager.ensureDefaultSource('https://github.com/knix008/TestSimulator');
  assert.equal(manager.listSources().length, 0);
  gh.repoInfo = ok;
  // An older registry marked it added although the add failed: that must not keep it away.
  store.registry().defaultSourceAdded = true;
  await manager.checkAll();
  const [src] = manager.listSources();
  assert.equal(src && src.id, 'knix008-testsimulator');
  assert.equal(src.isDefault, true);
});

test('installed from elsewhere: a folder changed after the installation is an update, even with the same version', async () => {
  fakeRepo({ 'package.json': '{}', ...tauriApp('Gamma', '1.0.0'), ...tauriApp('Delta', '1.0.0') });
  const realFind = osi.findInstalled;
  const installedAt = Date.parse('2026-11-10T00:00:00Z');
  osi.findInstalled = (a) => (a.meta && /Gamma|Delta/.test(a.meta.productName) ? { method: 'installer', key: `K-${a.meta.productName}`, version: '1.0.0', location: `C:/${a.meta.productName}`, installedAt } : null);
  try {
    const { manager } = setup();
    // Gamma's folder changed after the installation, Delta's before it.
    const g = gh;
    const orig = g.lastCommitFor;
    g.lastCommitFor = async (_o, _r, _b, sub) => ({ sha: 'x', date: sub.startsWith('Gamma') ? '2026-11-20T00:00:00Z' : '2026-11-01T00:00:00Z', message: '' });
    await manager.addSource({ url: 'me/mono' });
    manager.refresh();
    await new Promise((r) => setTimeout(r, 400));
    const by = Object.fromEntries(manager.listApps().map((a) => [a.path, a.compare]));
    assert.equal(by.Gamma.state, 'update');
    assert.equal(by.Gamma.by, 'date');
    assert.equal(by.Delta.state, 'latest');
    g.lastCommitFor = orig;
  } finally { osi.findInstalled = realFind; }
});

test('documents, videos and tests pushed after the installation are no update; a program file is', async () => {
  const repo = fakeRepo({ 'package.json': '{}', ...tauriApp('Gamma', '1.0.0'), 'Gamma/README.md': 'a', 'Gamma/Tutorial.mp4': 'a', 'Gamma/test/a.test.js': 'a' });
  const realFind = osi.findInstalled;
  const orig = gh.lastCommitFor;
  const at = Date.parse('2026-11-10T00:00:00Z');
  osi.findInstalled = (a) => (a.path === 'Gamma' ? { method: 'installer', key: 'K', version: '1.0.0', location: 'C:/Gamma', installedAt: at } : null);
  const dates = { Gamma: '2026-11-20', 'Gamma/README.md': '2026-11-20', 'Gamma/src-tauri': '2026-11-01', 'Gamma/package.json': '2026-11-01' };
  gh.lastCommitFor = async (_o, _r, _b, sub) => ({ sha: 'x', date: `${dates[sub]}T00:00:00Z`, message: '' });
  try {
    const { manager } = setup();
    const { id } = await manager.addSource({ url: 'me/mono' });
    const state = () => manager.listApps().find((a) => a.path === 'Gamma').compare;
    const check = async () => { manager.refresh(); while (manager.status().refreshing) await new Promise((r) => setTimeout(r, 20)); };
    await check();
    assert.equal(state().state, 'latest');
    assert.equal(state().changedAt, Date.parse('2026-11-01T00:00:00Z'));   // the program's change, not the document's
    repo.push({ 'Gamma/src-tauri/Cargo.toml': '[package]\nname = "y"\n' });
    dates['Gamma/src-tauri'] = '2026-11-21';
    await check();
    assert.equal(state().state, 'update');
    assert.ok(id);
  } finally { osi.findInstalled = realFind; gh.lastCommitFor = orig; }
});

test('a program MyLauncher built stays up to date when only its documents change', async () => {
  const repo = fakeRepo({ 'package.json': '{}', ...tauriApp('Gamma', '1.0.0'), 'Gamma/README.md': 'a' });
  const realFind = osi.findInstalled;
  osi.findInstalled = (a) => (a.path === 'Gamma' ? { method: 'installer', key: 'K', version: '1.0.0', location: 'C:/Gamma', installedAt: Date.now() } : null);
  try {
    const { manager, store } = setup();
    const src = await manager.addSource({ url: 'me/mono' });
    const app = () => manager.listApps().find((a) => a.path === 'Gamma');
    const rec = store.registry().apps[app().id];
    rec.installed = { method: 'installer', key: 'K', treeSha: rec.treeSha, codeSha: rec.codeSha, at: Date.now() };
    repo.push({ 'Gamma/README.md': 'b' });
    await manager.scanSource(src.id);
    assert.equal(app().compare.by, 'commit');
    assert.equal(app().compare.state, 'latest');
    repo.push({ 'Gamma/src-tauri/Cargo.toml': '[package]\nname = "y"\n' });
    await manager.scanSource(src.id);
    assert.equal(app().compare.state, 'update');
  } finally { osi.findInstalled = realFind; }
});

test('the list of installed programs: registry text is read, a product without a name is found by its folder', () => {
  const root = 'HKEY_CURRENT_USER\\Software\\Uninstall';
  const list = osi.parseRegFile(['Windows Registry Editor Version 5.00', '', `[${root}]`, '', `[${root}\\{1}]`, '"DisplayName"="한글 프로그램"', '"DisplayVersion"="1.2.3"', '"EstimatedSize"=dword:00000010', '"UninstallString"="\\"C:\\\\Apps\\\\a b\\\\un.exe\\" /S"',
    '"InstallLocation"=hex(2):25,00,4d,00,4c,00,41,00,5f,00,\\', '  54,00,25,00,5c,00,78,00,00,00', '', `[${root}\\{1}\\Sub]`, '"DisplayName"="Inner"', '', `[${root}\\{2}]`, '"Publisher"="Nobody"', ''].join('\r\n'), root);
  assert.deepEqual(list, [{ key: `${root}\\{1}`, name: '한글 프로그램', version: '1.2.3', uninstall: '"C:\\Apps\\a b\\un.exe" /S', location: '%MLA_T%\\x' }]);
  const names = (path, meta = {}) => osi.namesOf({ path, meta });
  assert.ok(names('MyDeskSearchMultiOSV10', { name: 'x' }).includes('MyDeskSearch'));
  assert.ok(names('a/MyToolMutlOSV20').includes('MyTool'));
  assert.ok(names('FileToolWinV10').includes('FileTool'));
  assert.ok(!names('MyHomeMultiOSV10', { productName: 'MyHomeMaker' }).includes('MyHome'));
});
