// Settings › Packages (src/domain/packages.js, src-tauri/src/packages.rs): the built-in Python's release, the
// solver programs the Rust side downloads, what a script's imports need, and what a delete removes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PYODIDE_VERSION, SOLVER_PACKAGES, PYTHON_PACKAGES, solverForFormat, resolveWheels, packagesForImports, scriptImports,
  missingWheels, packageState, wheelInfo, filesToRemove, otherWheels, formatSize, solverMegabytes, solverReasonKey, wheelNameOk, PYODIDE_CDN,
} from '../../src/domain/packages.js';
import { FORMAT_KEYS } from '../../src/wb/fem-external.js';
import { servePackagesFromCache, webInstallWheel, webPackagesStatus, webRemovePackage, listenWebPackages, WEB_PACKAGE_CACHE } from '../../src/platform/web-packages.js';
import { hasIcon } from '../../src/icons.js';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const lock = JSON.parse(read('node_modules/pyodide/pyodide-lock.json'));
const rust = read('src-tauri/src/packages.rs');

test('the Python release: the same version in JS, Rust and node_modules/pyodide', () => {
  assert.equal(PYODIDE_VERSION, JSON.parse(read('node_modules/pyodide/package.json')).version);
  assert.match(rust, new RegExp(`PYODIDE_VERSION: &str = "${PYODIDE_VERSION.replace(/\./g, '\\.')}"`));
  for (const p of PYTHON_PACKAGES) assert.ok(lock.packages[p.name]?.file_name, `${p.name} is a package of this release`);
});

test('the solver programs: one per deck format, the same ids and formats as the Rust side, pinned there', () => {
  const ids = [...rust.matchAll(/id: "(solver-[a-z0-9]+)",\s*format: "([a-z0-9]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(ids, SOLVER_PACKAGES.map((p) => [p.id, p.format]));
  assert.equal(new Set(SOLVER_PACKAGES.map((p) => p.format)).size, SOLVER_PACKAGES.length);
  assert.equal(solverForFormat('sif')?.id, 'solver-sif');
  assert.equal(solverForFormat('z88')?.id, 'solver-z88');
  assert.deepEqual(SOLVER_PACKAGES.map((p) => p.format).sort(), Object.values(FORMAT_KEYS).sort(), 'every deck format has a package');
  for (const p of SOLVER_PACKAGES) assert.ok(p.ko && p.en && p.noteKo && p.noteEn && p.megabytes > 0, p.id);
  // The size shown is this system's download when the status knows it.
  assert.equal(solverMegabytes(SOLVER_PACKAGES[0], { download: 26.7 * 1048576 }), 26.7);
  assert.equal(solverMegabytes(SOLVER_PACKAGES[0], {}), SOLVER_PACKAGES[0].megabytes);
  assert.equal(solverMegabytes({ megabytes: 1 }, { download: 2000 }), 0.1);
  for (const reason of ['system', 'flatpak', 'web']) assert.ok(ko[solverReasonKey(reason)] && en[solverReasonKey(reason)], reason);
  assert.equal(solverReasonKey(''), '');
});

test('each system has a build of each solver, or the card says why not (Rust table)', () => {
  const block = (id) => { const at = rust.indexOf(`id: "${id}"`); const next = rust.indexOf('id: "solver-', at + 5); return rust.slice(at, next < 0 ? undefined : next); };
  const builds = (id) => [...block(id).matchAll(/os: "([a-z]+)",\s*arch: "([a-z0-9_]+)"/g)].map((m) => `${m[1]}-${m[2]}`);
  for (const id of ['solver-inp', 'solver-bdf']) assert.deepEqual(builds(id).sort(), ['linux-aarch64', 'linux-x86_64', 'macos-aarch64', 'macos-x86_64', 'windows-x86_64'], id);
  assert.deepEqual(builds('solver-z88').sort(), ['linux-x86_64', 'macos-x86_64', 'windows-x86_64']);
  assert.deepEqual(builds('solver-sif').sort(), ['linux-aarch64', 'linux-x86_64', 'windows-x86_64'], 'no macOS build: the card says so');
  // Every conda part is pinned.
  const parts = [...rust.matchAll(/Part \{ url: "([^"]+)", sha256: "([0-9a-f]{64})", bytes: (\d+) \}/g)];
  assert.ok(parts.length > 60, String(parts.length));
  assert.ok(parts.every((m) => m[1].startsWith('https://')));
});

test('web version: Python packages kept in the browser, installed with their SHA-256 checked, deleted again', async () => {
  // Cache Storage and fetch as a browser has them.
  const stores = new Map();
  const store = (name) => { if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name); return {
    put: async (url, response) => { m.set(String(url), response); },
    match: async (url) => m.get(typeof url === 'string' ? url : url.url)?.clone(),
    keys: async () => [...m.keys()].map((url) => ({ url })),
    delete: async (url) => m.delete(String(url)),
  }; };
  const bytes = new TextEncoder().encode('a wheel');
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const saved = { caches: globalThis.caches, fetch: globalThis.fetch };
  let fetched = 0;
  globalThis.caches = { open: async (name) => store(name), delete: async (name) => stores.delete(name) };
  globalThis.fetch = async (url) => { fetched++; return new Response(bytes, { headers: { 'content-length': String(bytes.length) } }); };
  try {
    const events = [];
    const stop = listenWebPackages((e) => events.push(e.phase));
    const before = await webPackagesStatus();
    assert.equal(before.web, true);
    assert.ok(before.solvers.every((x) => x.available === false && x.reason === 'web'), 'solvers are for the desktop program');
    assert.deepEqual(before.python, []);
    await webInstallWheel('demo-1.0-py3-none-any.whl', sha);
    assert.deepEqual((await webPackagesStatus()).python, [{ file: 'demo-1.0-py3-none-any.whl', bytes: bytes.length }]);
    assert.ok(events.includes('download') && events.at(-1) === 'done');
    await assert.rejects(webInstallWheel('bad-1.0-py3-none-any.whl', '0'.repeat(64)), /SHA-256/);
    assert.equal((await webPackagesStatus()).python.length, 1, 'a damaged download is not kept');
    await assert.rejects(webInstallWheel('../x.whl', sha), /Not a package/);
    // The Python's fetch of a kept wheel answers from the cache, not the network.
    servePackagesFromCache();
    const n = fetched;
    const r = await globalThis.fetch(`${PYODIDE_CDN}demo-1.0-py3-none-any.whl`);
    assert.equal(await r.text(), 'a wheel');
    assert.equal(fetched, n, 'no download');
    await globalThis.fetch(`${PYODIDE_CDN}other-1.0-py3-none-any.whl`);
    assert.equal(fetched, n + 1, 'a wheel not kept comes from the network');
    await webRemovePackage('demo-1.0-py3-none-any.whl');
    assert.deepEqual((await webPackagesStatus()).python, []);
    await webInstallWheel('demo-1.0-py3-none-any.whl', sha);
    await webRemovePackage('python');
    assert.ok(!stores.has(WEB_PACKAGE_CACHE), 'delete all drops the whole cache');
    stop();
  } finally {
    globalThis.caches = saved.caches;
    globalThis.fetch = saved.fetch;
  }
  assert.ok(wheelNameOk('numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl') && !wheelNameOk('a/b.whl') && !wheelNameOk('.x.whl') && !wheelNameOk('x.exe'));
});

test('a package brings what it depends on, dependencies first and each once', () => {
  const w = resolveWheels(lock, ['scipy', 'numpy']);
  const names = w.map((x) => x.name);
  assert.ok(names.indexOf('numpy') < names.indexOf('scipy'));
  assert.equal(names.filter((n) => n === 'numpy').length, 1);
  assert.ok(w.every((x) => /^[0-9a-f]{64}$/.test(x.sha256) && x.file.endsWith('.whl')), 'every wheel has its SHA-256');
  assert.deepEqual(resolveWheels(lock, ['no-such-package']), []);
  assert.ok(resolveWheels(lock, ['sympy']).some((x) => x.name === 'mpmath'));
});

test('a script\'s imports: top-level modules, also indented, not comments; and the packages that provide them', () => {
  const code = 'import numpy as np, Part\nfrom scipy.optimize import minimize\n# import pandas\ndef f():\n    import sympy\nfrom . import local\nx = "import nothing"';
  assert.deepEqual(scriptImports(code).sort(), ['Part', 'numpy', 'scipy', 'sympy']);
  assert.deepEqual(packagesForImports(lock, scriptImports(code)), ['numpy', 'scipy', 'sympy']);
  assert.deepEqual(packagesForImports(lock, ['math', 'os', 'App']), [], 'the standard library and the app modules need nothing');
});

test('installed state, what is missing, and what a delete removes (shared dependencies stay)', () => {
  const file = (name) => lock.packages[name].file_name;
  const have = (names) => names.map((n) => ({ file: file(n), bytes: 1000 }));
  const installed = have(['numpy', 'scipy']);
  assert.equal(packageState(lock, 'scipy', installed).installed, true);
  assert.equal(packageState(lock, 'numpy', installed).installed, true);
  const sympy = packageState(lock, 'sympy', have(['sympy']));
  assert.deepEqual([sympy.installed, sympy.partly], [false, true], 'its own file without mpmath');
  assert.deepEqual(missingWheels(resolveWheels(lock, ['scipy']), installed.map((w) => w.file)), []);
  assert.deepEqual(filesToRemove(lock, 'scipy', installed), [file('scipy')], 'numpy stays: numpy itself is installed and needs it');
  assert.deepEqual(filesToRemove(lock, 'numpy', have(['numpy'])), [file('numpy')]);
  const extra = [...installed, { file: file('pyyaml'), bytes: 5 }];
  assert.deepEqual(otherWheels(lock, extra), [file('pyyaml')]);
  assert.equal(wheelInfo(lock, file('pyyaml')).name, 'pyyaml');
  assert.equal(formatSize(3 * 1048576), '3.0 MB');
  assert.equal(formatSize(2048), '2 KB');
});

test('every package has its own icon, and the settings texts are in both languages', () => {
  const glyphs = [...SOLVER_PACKAGES.map((p) => p.glyph), ...PYTHON_PACKAGES.map((p) => p.glyph), 'packages', 'pkgInstall', 'pkgInstallAgain', 'pkgRemove', 'pkgRemoveAll', 'pkgFolder', 'pkgOthers'];
  for (const g of glyphs) assert.ok(hasIcon(g), g);
  assert.equal(new Set(glyphs).size, glyphs.length, 'no icon is used twice');
  const keys = Object.keys(ko).filter((k) => k.startsWith('packages.') || k === 'settings.packages' || k === 'settings.autoInstallPackages');
  assert.ok(keys.length >= 20);
  for (const k of keys) assert.ok(en[k], `${k} in English`);
});

test('the uninstaller deletes the package folder, an update keeps it', () => {
  const hooks = read('src-tauri/windows/hooks.nsh');
  const post = hooks.slice(hooks.indexOf('!macro NSIS_HOOK_POSTUNINSTALL'));
  const keep = post.indexOf('${If} $UpdateMode <> 1');
  const rm = post.indexOf('RMDir /r "$APPDATA\\${BUNDLEID}\\packages"');
  assert.ok(keep >= 0 && rm > keep && rm < post.indexOf('${EndIf}', keep) + 1000, 'inside the not-an-update branch');
});
