// The whole life of a program through the API (core/api.js), with a stand-in GitHub and no network:
// register a repository → build → install (copied program) → verify → update detected → update →
// a failing build → a cancelled build → uninstall with the user data. Nothing outside temporary folders
// is touched (MLA_NO_SHORTCUTS: no Start-menu entry; MLA_NO_DEFAULT_SOURCE: no default repository).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

process.env.MLA_NO_DEFAULT_SOURCE = '1';
process.env.MLA_NO_SHORTCUTS = '1';
const require = createRequire(import.meta.url);
const gh = require('../core/github');
const { createApi } = require('../core/api');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-pipe-'));
const dataBase = process.platform === 'win32' ? process.env.LOCALAPPDATA : path.join(os.homedir(), '.cache');
const dataDir = path.join(dataBase, `mla-test-userdata-${process.pid}`);

// The stand-in repository: a Node program whose build writes out/hello.txt.
const files = {
  'README.md': '# repo',
  'HelloApp/package.json': JSON.stringify({ name: 'hello-app', productName: 'Hello App', version: '1.0.0', description: 'A test program' }),
  'HelloApp/build.js': "require('fs').mkdirSync('out', { recursive: true }); require('fs').writeFileSync('out/hello.txt', 'v1');",
  'HelloApp/fail.js': 'process.exit(3);',
  'HelloApp/slow.js': 'setTimeout(() => {}, 60000);',
};
let head = 1;
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
function treeEntries() {
  const dirs = new Map();
  for (const [p, text] of Object.entries(files)) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) { const d = parts.slice(0, i).join('/'); dirs.set(d, (dirs.get(d) || '') + p + text); }
  }
  return [...[...dirs].map(([d, acc]) => ({ path: d, type: 'tree', sha: sha(acc) })), ...Object.entries(files).map(([p, text]) => ({ path: p, type: 'blob', sha: sha(p + text) }))];
}
function checkout({ dir, sub }) {
  const root = sub ? path.join(dir, sub) : dir;
  for (const [p, text] of Object.entries(files)) {
    if (sub && !p.startsWith(`${sub}/`)) continue;
    const out = path.join(dir, p);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text);
  }
  return { commit: `c${head}`, root };
}
Object.assign(gh, {
  repoInfo: async () => ({ defaultBranch: 'main', description: 'test', private: false }),
  headSha: async () => ({ changed: true, sha: `c${head}`, etag: '' }),
  tree: async () => ({ changed: true, etag: '', truncated: false, entries: treeEntries() }),
  raw: async (_o, _r, _ref, file) => { if (!(file in files)) throw new Error('404'); return Buffer.from(files[file]); },
  commitInfo: async (_o, _r, s) => ({ sha: s, date: '', message: '' }),
  gitCheckout: async (o) => checkout(o),
  tarballCheckout: async (o) => checkout(o),
});

let api;
let appId;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitJob(id, timeout = 240000) {   // a busy computer reads the installed programs slowly
  const end = Date.now() + timeout;
  for (;;) {
    const j = (await api.call('jobs.list')).find((x) => x.id === id);
    if (j && j.status !== 'running' && j.status !== 'queued') return j;
    if (Date.now() > end) throw new Error(`job ${id} did not finish`);
    await sleep(100);
  }
}
const app = async () => (await api.call('apps.list')).find((a) => a.id === appId);

before(() => {
  api = createApi({ configDir: tmp });
  api.call('session.save', { installRoot: path.join(tmp, 'apps'), workDir: path.join(tmp, 'work'), autoInstallTools: false });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), '{}');
});
after(async () => {
  await api.shutdown();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('register a repository: its program is listed with name, version and kind', async () => {
  const src = await api.call('sources.add', { url: 'https://github.com/test/mono' });
  assert.equal(src.appCount, 1);
  const [a] = await api.call('apps.list');
  appId = a.id;
  assert.equal(a.name, 'Hello App');
  assert.equal(a.version, '1.0.0');
  assert.equal(a.kind, 'node');
  assert.equal(a.installed, null);
});

test('per-program settings: build command, output pattern, user data', async () => {
  const d = await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node build.js', artifact: 'out/*.txt', removeUserData: true, dataPaths: [dataDir] } });
  assert.equal(d.settings.buildCommand, 'node build.js');
  assert.ok(d.dataPaths.some((p) => p.path === dataDir && p.exists && p.safe));
  assert.deepEqual(d.recipe.steps, ['node build.js']);
});

test('build: tools → source → build, the output is found', async () => {
  const job = await api.call('jobs.start', { id: appId, action: 'build' });
  const done = await waitJob(job.id);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(done.stages.map((s) => s.status), ['done', 'done', 'done']);
  assert.ok(done.result.artifacts.some((x) => x.path.endsWith('hello.txt')));
  const log = await api.call('jobs.log', { id: job.id, since: 0 });
  assert.ok(log.lines.some((l) => l.text.startsWith('$ node build.js')));
});

test('install: a program without an installer is copied, verified and recorded', async () => {
  const job = await api.call('jobs.start', { id: appId, action: 'install' });
  const done = await waitJob(job.id);
  assert.equal(done.status, 'done', done.error);
  const a = await app();
  assert.ok(a.installed, 'installed');
  assert.equal(a.installed.method, 'portable');
  assert.ok(fs.existsSync(path.join(a.installed.location, 'out', 'hello.txt')));
  const ev = await api.call('events.poll', { since: 0 });
  assert.ok(ev.events.some((e) => e.type === 'installed' && e.id === appId));
});

test('a change in the program folder is an update; updating installs it', async () => {
  assert.equal((await app()).update, false);
  files['HelloApp/build.js'] = files['HelloApp/build.js'].replace("'v1'", "'v2'");
  head++;
  await api.call('apps.check');
  assert.equal((await app()).update, true);
  const done = await waitJob((await api.call('jobs.start', { id: appId, action: 'update' })).id);
  assert.equal(done.status, 'done', done.error);
  const a = await app();
  assert.equal(a.update, false);
  assert.equal(fs.readFileSync(path.join(a.installed.location, 'out', 'hello.txt'), 'utf8'), 'v2');
});

test('a failing build stops with its exit code and keeps the installed version', async () => {
  await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node fail.js' } });
  const done = await waitJob((await api.call('jobs.start', { id: appId, action: 'build' })).id);
  assert.equal(done.status, 'failed');
  assert.match(done.error, /exit 3/);
  assert.equal(done.stages.find((s) => s.id === 'build').status, 'failed');
  assert.ok((await app()).installed);
});

test('cancelling removes everything the job downloaded and built, with a clean-up stage', async () => {
  await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node slow.js' } });
  const job = await api.call('jobs.start', { id: appId, action: 'install' });
  const work = (await api.call('apps.get', { id: appId })).sourceDir;
  await sleep(1500);
  assert.ok(fs.existsSync(work), 'the source was fetched');
  assert.equal(await api.call('jobs.cancel', { id: job.id }), true);
  const done = await waitJob(job.id, 15000);
  assert.equal(done.status, 'cancelled');
  assert.equal(fs.existsSync(work), false, 'the work folder is gone');
  assert.deepEqual(done.stages.map((s) => `${s.id}:${s.status}`), ['tools:done', 'source:done', 'build:cancelled', 'install:pending', 'verify:pending', 'cleanup:done']);
  const log = await api.call('jobs.log', { id: job.id, since: 0 });
  assert.ok(log.lines.some((l) => /^Removed \d+ items/.test(l.text)));
  assert.ok((await app()).installed, 'the installed version is kept');
  await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node build.js' } });
});

test('only one job per program at a time', async () => {
  await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node slow.js' } });
  const job = await api.call('jobs.start', { id: appId, action: 'build' });
  await assert.rejects(() => api.call('jobs.start', { id: appId, action: 'build' }), /already queued or running/);
  await api.call('jobs.cancel', { id: job.id });
  await waitJob(job.id, 15000);
  await api.call('apps.settings', { id: appId, patch: { buildCommand: 'node build.js' } });
});

test('uninstall with the user data: program folder and data folder are gone', async () => {
  const location = (await app()).installed.location;
  const done = await waitJob((await api.call('jobs.uninstall', { id: appId, removeData: true })).id);
  assert.equal(done.status, 'done', done.error);
  assert.equal(fs.existsSync(location), false);
  assert.equal(fs.existsSync(dataDir), false);
  assert.equal((await app()).installed, null);
});

test('API errors: an unknown method and an unknown program', async () => {
  await assert.rejects(() => api.call('no.such.method'), (e) => e.code === 'ENOMETHOD');
  await assert.rejects(() => api.call('apps.get', { id: 'nope' }), (e) => e.code === 'ENOAPP');
});

test('build tools: the list is detected and Node.js is available', async () => {
  const list = await api.call('tools.list', { refresh: true });
  const node = list.find((t) => t.id === 'node');
  assert.ok(node);
  assert.ok(['system', 'managed'].includes(node.status), node.status);
  assert.ok(list.every((t) => ['system', 'managed', 'missing', 'outdated'].includes(t.status)));
});

test('settings and status: saved settings come back, status counts the repository', async () => {
  await api.call('session.save', { checkInterval: 30 });
  assert.equal((await api.call('session.get')).checkInterval, 30);
  const st = await api.call('status.get');
  assert.equal(st.sources, 1);
  assert.equal(st.apps, 1);
});
