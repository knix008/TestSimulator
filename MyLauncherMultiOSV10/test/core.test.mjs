// Unit tests of the platform-independent core: archives, GitHub addresses, project discovery and
// build recipes, data-path safety, artifacts, the job queue and the store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const archive = require('../core/archive');
const gh = require('../core/github');
const detect = require('../core/detect');
const osi = require('../core/osinstall');
const { createJobs } = require('../core/jobs');
const { createStore } = require('../core/store');
const { cmpVersion } = require('../core/manager');

const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `mla-test-${name}-`));

// ── archive ──────────────────────────────────────────────

function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text, method] of entries) {
    const data = Buffer.from(text);
    const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const nameBuf = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE((0o100755 << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function tarHeader(name, size, type = '0') {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0);
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257); h.write('00', 263);
  let sum = 0; for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
function makeTarGz(files) {
  const parts = [];
  for (const [name, text] of files) {
    const data = Buffer.from(text);
    if (name.length > 100) { const long = Buffer.from(name + '\0'); parts.push(tarHeader('././@LongLink', long.length, 'L'), long, Buffer.alloc((512 - (long.length % 512)) % 512)); }
    parts.push(tarHeader(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts));
}

test('zip: stored and deflated members, strip of the top folder', () => {
  const dir = tmp('zip');
  const file = path.join(dir, 'a.zip');
  fs.writeFileSync(file, makeZip([['top/', '', 0], ['top/readme.txt', 'hello', 0], ['top/bin/tool.txt', 'x'.repeat(5000), 8]]));
  const out = path.join(dir, 'out');
  const n = archive.extractZip(file, out, { strip: 1 });
  assert.equal(n, 2);
  assert.equal(fs.readFileSync(path.join(out, 'readme.txt'), 'utf8'), 'hello');
  assert.equal(fs.readFileSync(path.join(out, 'bin', 'tool.txt'), 'utf8').length, 5000);
});

test('zip: a member climbing out of the folder is not written', () => {
  const dir = tmp('zipslip');
  const file = path.join(dir, 'bad.zip');
  fs.writeFileSync(file, makeZip([['../evil.txt', 'no', 0], ['ok.txt', 'yes', 0]]));
  archive.extractZip(file, path.join(dir, 'out'));
  assert.ok(!fs.existsSync(path.join(dir, 'evil.txt')));
  assert.ok(fs.existsSync(path.join(dir, 'out', 'ok.txt')));
});

test('tar.gz: only the requested sub-folder is written (prefix), long names', async () => {
  const dir = tmp('tar');
  const file = path.join(dir, 'src.tar.gz');
  const longName = `repo-abc/AppA/${'deep/'.repeat(22)}file.txt`;
  fs.writeFileSync(file, makeTarGz([['repo-abc/AppA/package.json', '{"name":"a"}'], ['repo-abc/AppB/package.json', '{"name":"b"}'], [longName, 'long']]));
  const out = path.join(dir, 'out');
  const n = await archive.extractTar(file, out, { strip: 1, prefix: 'AppA' });
  assert.equal(n, 2);
  assert.ok(fs.existsSync(path.join(out, 'package.json')));
  assert.ok(!fs.existsSync(path.join(out, '..', 'AppB')));
  assert.equal(fs.readFileSync(path.join(out, ...longName.split('/').slice(2)), 'utf8'), 'long');
});

test('mapName: strip and prefix', () => {
  assert.equal(archive.mapName('repo-x/a/b.txt', { strip: 1 }), 'a/b.txt');
  assert.equal(archive.mapName('repo-x/a/b.txt', { strip: 1, prefix: 'a' }), 'b.txt');
  assert.equal(archive.mapName('repo-x/c/b.txt', { strip: 1, prefix: 'a' }), null);
  assert.equal(archive.mapName('repo-x', { strip: 1 }), null);
});

// ── GitHub addresses ─────────────────────────────────────

test('parseRepoUrl: the address forms people paste', () => {
  assert.deepEqual(gh.parseRepoUrl('https://github.com/knix008/TestSimulator'), { owner: 'knix008', repo: 'TestSimulator', branch: '', path: '' });
  assert.deepEqual(gh.parseRepoUrl('https://github.com/knix008/TestSimulator.git'), { owner: 'knix008', repo: 'TestSimulator', branch: '', path: '' });
  assert.deepEqual(gh.parseRepoUrl('github.com/a/b/tree/dev/apps/MyApp/'), { owner: 'a', repo: 'b', branch: 'dev', path: 'apps/MyApp' });
  assert.deepEqual(gh.parseRepoUrl('git@github.com:a/b.git'), { owner: 'a', repo: 'b', branch: '', path: '' });
  assert.deepEqual(gh.parseRepoUrl('a/b'), { owner: 'a', repo: 'b', branch: '', path: '' });
  assert.equal(gh.parseRepoUrl('https://gitlab.com/a/b'), null);
  assert.equal(gh.parseRepoUrl(''), null);
});

// ── discovery ────────────────────────────────────────────

const tree = (paths) => {
  const dirs = new Set();
  for (const p of paths) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/')); }
  return [...[...dirs].map((d) => ({ path: d, type: 'tree', sha: `t-${d}` })), ...paths.map((p) => ({ path: p, type: 'blob', sha: `b-${p}` }))];
};

test('discoverProjects: a monorepo — top-most marked folder wins, build output and sidecars skipped', () => {
  const list = detect.discoverProjects(tree([
    'package.json',
    'AppTauri/package.json', 'AppTauri/package-lock.json', 'AppTauri/src-tauri/tauri.conf.json', 'AppTauri/src-tauri/Cargo.toml', 'AppTauri/assets/icon.svg',
    'AppTauri/src/package.json', 'AppTauri/node_modules/x/package.json', 'AppTauri/src-tauri/sidecar/package.json',
    'WinTool/WinTool.sln', 'WinTool/WinTool/WinTool.csproj', 'WinTool/Tests/Tests.csproj',
    'Group/ClientA/package.json', 'Group/ServerB/go.mod',
    'Native/CMakeLists.txt', 'Native/build/CMakeLists.txt',
    'docs/package.json', 'samples/demo/package.json',
  ]));
  const by = Object.fromEntries(list.map((p) => [p.path, p]));
  assert.deepEqual(Object.keys(by).sort(), ['AppTauri', 'Group/ClientA', 'Group/ServerB', 'Native', 'WinTool']);
  assert.equal(by.AppTauri.kind, 'tauri');
  assert.equal(by.AppTauri.treeSha, 't-AppTauri');
  assert.equal(by.AppTauri.icon.path, 'AppTauri/assets/icon.svg');
  assert.ok(by.AppTauri.hasLock);
  assert.equal(by.WinTool.kind, 'dotnet');
  assert.deepEqual(by.WinTool.markers.projs, ['WinTool/WinTool/WinTool.csproj']);   // Tests/ is left out
  assert.equal(by['Group/ServerB'].kind, 'go');
});

test('discoverProjects: a single-program repository is its root', () => {
  const list = detect.discoverProjects(tree(['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src/main.js']));
  assert.equal(list.length, 1);
  assert.equal(list[0].path, '');
  assert.equal(list[0].kind, 'tauri');
});

test('discoverProjects: a folder added to the repository is found by the next scan', () => {
  const before = detect.discoverProjects(tree(['A/package.json', 'A/src-tauri/tauri.conf.json']));
  const after = detect.discoverProjects(tree(['A/package.json', 'A/src-tauri/tauri.conf.json', 'NewApp/package.json', 'NewApp/src-tauri/tauri.conf.json']));
  assert.deepEqual(before.map((p) => p.path), ['A']);
  assert.deepEqual(after.map((p) => p.path).sort(), ['A', 'NewApp']);
});

test('describe: Tauri name / version / identifier, Electron and npm scripts', () => {
  const tauri = detect.describe({ path: 'X', kind: 'tauri', hasSrcTauriCargo: true }, {
    pkg: JSON.stringify({ name: 'x', version: '0.1.0', scripts: { 'build:win': 'node b.mjs win' } }),
    tauriConf: JSON.stringify({ productName: 'My X', version: '1.2.3', identifier: 'com.me.x' }),
  });
  assert.equal(tauri.displayName, 'My X');
  assert.equal(tauri.version, '1.2.3');
  assert.equal(tauri.identifier, 'com.me.x');
  assert.ok(tauri.scripts.includes('build:win'));
  const el = detect.describe({ path: 'E', kind: 'node' }, { pkg: JSON.stringify({ name: 'e', productName: 'Ele', devDependencies: { electron: '^30' }, build: { appId: 'com.e' } }) });
  assert.equal(el.kind, 'electron');
  assert.equal(el.identifier, 'com.e');
  const lib = detect.describe({ path: 'L', kind: 'node' }, { pkg: JSON.stringify({ name: 'lib' }) });
  assert.equal(lib.buildable, false);
});

test('describe: .NET — Windows-only WinForms, MSBuild variables are not names, libraries are not buildable', () => {
  const win = detect.describe({ path: 'W', kind: 'dotnet', markers: {} }, { proj: '<Project><PropertyGroup><OutputType>WinExe</OutputType><TargetFramework>net10.0-windows</TargetFramework><UseWindowsForms>true</UseWindowsForms><Product>$(AssemblyName)</Product><AssemblyName>WinTool</AssemblyName></PropertyGroup></Project>' });
  assert.deepEqual(win.os, ['win']);
  assert.equal(win.displayName, 'WinTool');
  assert.deepEqual(win.frameworks, ['net10.0-windows']);
  const lib = detect.describe({ path: 'L', kind: 'dotnet', markers: {} }, { proj: '<Project><PropertyGroup><OutputType>Library</OutputType><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>' });
  assert.equal(lib.buildable, false);
  assert.deepEqual(lib.os, ['win', 'linux', 'mac']);
});

test('recipe: each kind on each OS — steps, tools and output', () => {
  const app = (kind, extra = {}) => ({ meta: { kind, name: 'x', scripts: [], ...extra.meta }, project: { path: 'x', hasLock: true, markers: { projs: ['x/x.csproj'] }, specs: [], ...extra.project }, settings: extra.settings || {} });
  const tw = detect.recipe(app('tauri'), 'win');
  assert.deepEqual(tw.steps.map((s) => s.label), ['npm ci', 'tauri build']);
  assert.ok(tw.tools.includes('msvc') && tw.tools.includes('rust') && tw.tools.includes('node'));
  assert.equal(tw.output.type, 'installer');
  const tl = detect.recipe(app('tauri', { meta: { scripts: ['build:linux'] } }), 'linux');
  assert.deepEqual(tl.steps.map((s) => s.label), ['npm ci', 'npm run build:linux']);
  assert.ok(tl.tools.includes('linux-deps'));
  assert.ok(detect.recipe(app('tauri'), 'mac').tools.includes('xcode'));
  assert.equal(detect.recipe(app('electron'), 'win').steps.at(-1).args.includes('--win'), true);
  const dn = detect.recipe(app('dotnet'), 'win');
  assert.equal(dn.steps[0].cmd, 'dotnet');
  assert.equal(dn.output.type, 'portable');
  assert.equal(detect.recipe(app('rust'), 'linux').output.binariesOnly, true);
  assert.deepEqual(detect.recipe(app('go'), 'win').steps[0].args, ['build', '-o', '.mylauncher-out/', './...']);
  assert.equal(detect.recipe(app('python'), 'win'), null);
  const custom = detect.recipe(app('node', { settings: { buildCommand: 'make dist', artifact: 'dist/*.exe' } }), 'win');
  assert.equal(custom.kind, 'custom');
  assert.equal(custom.steps[0].shell, true);
});

// ── installs, data, artifacts ────────────────────────────

test('isSafeDataPath: only folders inside per-user data folders, never the bases themselves', () => {
  const home = os.homedir();
  assert.equal(osi.isSafeDataPath(home), false);
  assert.equal(osi.isSafeDataPath(path.parse(home).root), false);
  assert.equal(osi.isSafeDataPath(path.join(home, 'Desktop', 'x')), false);
  assert.equal(osi.isSafeDataPath(path.join(home, 'Documents')), false);
  assert.equal(osi.isSafeDataPath(''), false);
  if (process.platform === 'win32') {
    assert.equal(osi.isSafeDataPath(process.env.APPDATA), false);
    assert.equal(osi.isSafeDataPath(process.env.LOCALAPPDATA), false);
    assert.equal(osi.isSafeDataPath(path.join(process.env.APPDATA, 'My App')), true);
    assert.equal(osi.isSafeDataPath('C:\\Windows\\System32'), false);
  } else {
    assert.equal(osi.isSafeDataPath(path.join(home, '.config')), false);
    assert.equal(osi.isSafeDataPath(path.join(home, '.config', 'my-app')), true);
    assert.equal(osi.isSafeDataPath('/etc/passwd'), false);
  }
});

test('removeDataPaths: removes safe folders, refuses the rest', () => {
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA : path.join(os.homedir(), '.cache');
  const dir = path.join(base, `mla-test-data-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
  const r = osi.removeDataPaths([dir, os.homedir()]);
  assert.deepEqual(r.removed, [dir]);
  assert.deepEqual(r.refused, [os.homedir()]);
  assert.ok(fs.existsSync(os.homedir()));
  assert.ok(!fs.existsSync(dir));
});

test('findArtifacts: the installer this build made, not an older one', () => {
  const root = tmp('art');
  const bundle = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  fs.mkdirSync(bundle, { recursive: true });
  const ext = { win32: 'exe', darwin: 'dmg', linux: 'deb' }[process.platform];
  const old = path.join(bundle, `Old_0.9.0_x64-setup.${ext}`);
  fs.writeFileSync(old, 'old');
  const past = (Date.now() - 3600e3) / 1000;
  fs.utimesSync(old, past, past);
  const since = Date.now();
  fs.writeFileSync(path.join(bundle, `App_1.0.0_x64-setup.${ext}`), 'new');
  fs.writeFileSync(path.join(bundle, `App_1.0.0_x64-setup.${ext}.sig`), 'sig');
  const found = osi.findArtifacts(root, { search: ['src-tauri/target/release/bundle', '.'] }, since);
  assert.deepEqual(found.map((f) => path.basename(f.path)), [`App_1.0.0_x64-setup.${ext}`]);
  const pattern = osi.findArtifacts(root, { search: ['src-tauri/target/release/bundle'], pattern: `**/Old_*.${ext}` }, 0);
  assert.deepEqual(pattern.map((f) => path.basename(f.path)), [`Old_0.9.0_x64-setup.${ext}`]);
});

test('globToRe and cmpVersion', () => {
  assert.ok(osi.globToRe('dist/*.exe').test('dist/My App.exe'));
  assert.ok(!osi.globToRe('dist/*.exe').test('dist/sub/a.exe'));
  assert.ok(osi.globToRe('**/*.deb').test('a/b/c.deb'));
  assert.equal(cmpVersion('1.0.10', '1.0.9'), 1);
  assert.equal(cmpVersion('v2.0.0', '2.0.0'), 0);
  assert.equal(cmpVersion('1.0.0', '1.1.0'), -1);
});

// ── jobs and store ───────────────────────────────────────

test('jobs: one at a time in order, log long-poll, cancel', async () => {
  const jobs = createJobs({ logDir: tmp('jobs') });
  const order = [];
  const a = jobs.add({ action: 'build', title: 'A', stages: [{ id: 'build' }], run: async (j) => { j.setStage('build'); order.push('a-start'); j.log('hello'); await new Promise((r) => setTimeout(r, 80)); order.push('a-end'); return { ok: 1 }; } });
  const b = jobs.add({ action: 'build', title: 'B', run: async (j) => { order.push('b'); await new Promise((r, rej) => { j.signal.onCancel = () => rej(Object.assign(new Error('x'), { code: 'ECANCELLED' })); }); } });
  const log = await jobs.log({ id: a.id, since: 0, wait: 2000 });
  assert.ok(log.lines.some((l) => l.text === 'hello') || log.lines.some((l) => l.text.startsWith('▶')));
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(order, ['a-start', 'a-end', 'b']);
  assert.equal(jobs.get(a.id).status, 'done');
  assert.equal(jobs.get(a.id).stages[0].status, 'done');
  assert.ok(jobs.cancel(b.id));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(jobs.get(b.id).status, 'cancelled');
});

test('jobs: a failure keeps its message and marks the running stage', async () => {
  const jobs = createJobs({ logDir: tmp('jobs2') });
  const j = jobs.add({ action: 'install', title: 'F', stages: [{ id: 'tools' }, { id: 'build' }], run: async (x) => { x.setStage('tools'); x.setStage('build'); throw new Error('npm ci failed (exit 1)'); } });
  await new Promise((r) => setTimeout(r, 60));
  const s = jobs.get(j.id);
  assert.equal(s.status, 'failed');
  assert.equal(s.error, 'npm ci failed (exit 1)');
  assert.deepEqual(s.stages.map((x) => x.status), ['done', 'failed']);
});

test('store: defaults, saved settings and the registry survive a restart', () => {
  const dir = tmp('store');
  const s1 = createStore(dir);
  assert.equal(s1.settings().checkInterval, 60);
  s1.saveSettings({ language: 'en', checkInterval: 30 });
  s1.registry().sources.push({ id: 'a-b' });
  s1.commit();
  const s2 = createStore(dir);
  assert.equal(s2.settings().language, 'en');
  assert.equal(s2.settings().checkInterval, 30);
  assert.equal(s2.registry().sources[0].id, 'a-b');
});

// ── drop-down placement (the desktop theme list) ────────

test('placeDropdown: below the button, above it near the bottom, inside the screen at the edges', async () => {
  const { placeDropdown } = await import('../src/lib/dropdown-place.js');
  const area = { left: 0, top: 0, right: 1920, bottom: 1040 };
  const size = { width: 418, height: 560 };
  assert.deepEqual(placeDropdown({ left: 1000, right: 1020, top: 40, bottom: 60 }, size, area), { x: 1000, y: 62, width: 418, height: 560 });
  const low = placeDropdown({ left: 1000, right: 1020, top: 900, bottom: 920 }, size, area);
  assert.equal(low.y + low.height, 898);   // above the button
  const right = placeDropdown({ left: 1800, right: 1820, top: 40, bottom: 60 }, size, area);
  assert.equal(right.x + right.width, 1916);   // pushed in from the right edge
  const mid = placeDropdown({ left: 10, right: 30, top: 500, bottom: 520 }, size, { left: 0, top: 0, right: 1920, bottom: 900 });
  assert.ok(mid.y >= 4 && mid.y + mid.height <= 896, 'neither below nor above fits: kept inside');
  const small = placeDropdown({ left: 10, right: 30, top: 10, bottom: 30 }, size, { left: 0, top: 0, right: 800, bottom: 400 });
  assert.equal(small.height, 392);   // a screen shorter than the list: as tall as the work area
  const second = placeDropdown({ left: 2000, right: 2020, top: 40, bottom: 60 }, size, { left: 1920, top: 0, right: 3840, bottom: 1080 });
  assert.equal(second.x, 2000);   // a second monitor keeps its own coordinates
});

test('log colours: red only for errors, cargo / npm progress on stderr is not', async () => {
  const { lineKind } = await import('../src/lib/logline.js');
  assert.equal(lineKind('   Compiling regex v1.10.0', 'err'), 'dim');
  assert.equal(lineKind('    Finished `release` profile [optimized] target(s) in 1m 15s', 'err'), 'dim');
  assert.equal(lineKind("Cloning into 'C:/work/x'...", 'err'), 'dim');
  assert.equal(lineKind('npm warn deprecated inflight@1.0.6', 'err'), 'warn');
  assert.equal(lineKind('warning: unused variable `x`', 'err'), 'warn');
  assert.equal(lineKind('error[E0425]: cannot find value `x` in this scope', 'err'), 'error');
  assert.equal(lineKind('npm ERR! code ELIFECYCLE', 'err'), 'error');
  assert.equal(lineKind('✘ npm ci failed (exit 1)', 'err'), 'error');
  assert.equal(lineKind('$ npm ci', 'out'), 'cmd');
  assert.equal(lineKind('✔ Finished', 'out'), 'ok');
  assert.equal(lineKind('■ Cancelled', 'err'), 'warn');
  assert.equal(lineKind('added 78 packages in 11s', 'out'), 'plain');
});

test('popupBox: over the main window, inside the work area of its screen, whatever the scale factors', async () => {
  const { popupBox } = await import('../src/lib/dropdown-place.js');
  const screen = (x, y, width, height, scaleFactor = 1) => ({ position: { x, y }, size: { width, height }, scaleFactor, workArea: { position: { x, y }, size: { width, height: height - 48 } } });
  const about = { width: 600, height: 360 };
  assert.deepEqual(popupBox(about, { x: 100, y: 100, width: 1400, height: 800 }, screen(0, 0, 1920, 1080)), { x: 500, y: 320, width: 600, height: 360 });
  // A 150 % screen to the right of a 100 % one.
  const right = popupBox(about, { x: 1920, y: 0, width: 2880, height: 1620 }, screen(1920, 0, 2880, 1620, 1.5));
  assert.deepEqual(right, { x: 1920 + (2880 - 900) / 2, y: (1620 - 540) / 2, width: 600, height: 360 });
  // The main window hangs over the left edge / its place is unknown (minimized): still fully on the screen.
  assert.equal(popupBox(about, { x: -900, y: 0, width: 1000, height: 600 }, screen(0, 0, 1920, 1080)).x, 0);
  assert.equal(popupBox(about, null, screen(0, 0, 1920, 1080)).x, 660);
  const small = popupBox({ width: 1040, height: 780 }, null, screen(0, 0, 1366, 768));
  assert.deepEqual([small.y, small.height], [0, 720]);   // never taller than the work area
});

test('a tool is reinstalled: the old folder comes back when that fails', async () => {
  const { replacingDir } = require('../core/tools');
  const dir = path.join(tmp('tool'), 'rust');
  const put = (text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'a'), text); };
  put('old');
  await assert.rejects(replacingDir(dir, async () => { put('half'); throw new Error('offline'); }), /offline/);
  assert.equal(fs.readFileSync(path.join(dir, 'a'), 'utf8'), 'old');
  assert.equal(fs.existsSync(`${dir}.old`), false);
  await replacingDir(dir, async () => { assert.equal(fs.existsSync(dir), false); put('new'); });
  assert.equal(fs.readFileSync(path.join(dir, 'a'), 'utf8'), 'new');
});

test('reinstall goes through every Linux package manager; tool jobs pass it on', async () => {
  const { LINUX_PM, createTools, TOOLS_BY_ID } = require('../core/tools');
  assert.deepEqual(LINUX_PM['apt-get'].reinstall(['git']), [['install', '--reinstall', '-y', 'git']]);
  assert.deepEqual(LINUX_PM.dnf.reinstall(['git']).map((a) => a[0]), ['reinstall', 'install']);
  assert.ok(!LINUX_PM.pacman.reinstall(['git'])[0].includes('--needed'));
  assert.ok(LINUX_PM.zypper.reinstall(['git'])[0].includes('--force'));
  const tools = createTools({ toolsDir: tmp('tools') });
  const real = TOOLS_BY_ID.go.install;
  let seen = null;
  TOOLS_BY_ID.go.install = async (ctx) => { seen = ctx.reinstall; throw new Error('stop here'); };
  try { await assert.rejects(tools.install('go', { reinstall: true }), /stop here/); } finally { TOOLS_BY_ID.go.install = real; }
  assert.equal(seen, true);
});

test('the tool list is made in the background and is the same as the direct one', async () => {
  const { createTools } = require('../core/tools');
  const tools = createTools({ toolsDir: tmp('tools') });
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 20);
  const list = await tools.listAsync({ refresh: true });
  clearInterval(timer);
  assert.ok(ticks > 2, `the service kept running (${ticks})`);
  assert.deepEqual(list.map((x) => [x.id, x.status]), tools.list({ refresh: true }).map((x) => [x.id, x.status]));
});

test('settings window: the defaults it puts back are the ones of a new installation', async () => {
  const { SETTINGS_DEFAULTS } = await import('../src/lib/settings-defaults.js');
  const { START_SCREEN_DEFAULTS } = await import('../src/lib/startscenes.js');
  const { DEFAULTS } = require('../core/store.js');
  for (const [k, v] of Object.entries(SETTINGS_DEFAULTS)) assert.deepEqual(v, DEFAULTS[k], k);
  assert.deepEqual(START_SCREEN_DEFAULTS, DEFAULTS.startScreen);
});

test('start screen: another background at random or in turn, and an interval within range', async () => {
  const { START_SCENE_IDS, otherScene, sceneEvery } = await import('../src/lib/startscenes.js');
  for (const r of [0, 0.5, 0.999]) assert.notEqual(otherScene('repo', 'random', () => r), 'repo');
  let id = START_SCENE_IDS[0];
  const seen = new Set();
  for (let i = 0; i < START_SCENE_IDS.length; i++) { seen.add(id); id = otherScene(id, 'next'); }
  assert.equal(seen.size, START_SCENE_IDS.length);
  assert.equal(id, START_SCENE_IDS[0]);
  assert.deepEqual([undefined, 0, 1, 90, 99999].map(sceneEvery), [60, 60, 5, 90, 3600]);
});

test('printing: page ranges and paper sizes', async () => {
  const { pageRange, paperSize } = await import('../src/lib/print-pages.js');
  assert.deepEqual(pageRange('', 3), [1, 2, 3]);
  assert.deepEqual(pageRange('1-3, 5, 3', 9), [1, 2, 3, 5]);
  assert.deepEqual(pageRange('8-', 9), [8, 9]);
  assert.deepEqual(pageRange('-2', 9), [1, 2]);
  for (const bad of ['a', '3-1', '0', '-', '1,,2', '12']) assert.equal(pageRange(bad, 9), null, bad);
  assert.deepEqual(paperSize({ paper: 'A4', landscape: true }), { width: 297, height: 210 });
});

test('installed programs: the list of the last run answers until this run has read its own', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-inv-'));
  const file = path.join(dir, 'inventory.json');
  const { OS_KEY } = require('../core/util.js');
  const run = (code) => JSON.parse(spawnSync(process.execPath, ['-e', `const o=require(${JSON.stringify(require.resolve('../core/osinstall.js'))});o.rememberIn(${JSON.stringify(file)});${code}`], { encoding: 'utf8' }).stdout);
  assert.equal(run('console.log(JSON.stringify(o.inventoryState()))').ready, false, 'nothing kept yet');
  fs.writeFileSync(file, JSON.stringify({ os: OS_KEY, list: [{ key: 'K', name: 'Alpha' }] }));
  const s = run('console.log(JSON.stringify(o.inventoryState()))');
  assert.deepEqual([s.ready, s.stale], [true, true]);
  fs.writeFileSync(file, JSON.stringify({ os: 'other', list: [{}] }));
  assert.equal(run('console.log(JSON.stringify(o.inventoryState()))').ready, false, 'of another system');
  fs.rmSync(dir, { recursive: true, force: true });
});
