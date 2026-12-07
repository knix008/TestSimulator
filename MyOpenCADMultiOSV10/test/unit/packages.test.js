// Settings › Packages (src/domain/packages.js, src-tauri/src/packages.rs): the built-in Python's release, the
// solver programs the Rust side downloads, what a script's imports need, and what a delete removes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PYODIDE_VERSION, SOLVER_PACKAGES, PYTHON_PACKAGES, solverForFormat, resolveWheels, packagesForImports, scriptImports,
  missingWheels, packageState, wheelInfo, filesToRemove, otherWheels, formatSize,
} from '../../src/domain/packages.js';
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
  const ids = [...rust.matchAll(/id: "(solver-[a-z]+)",\s*format: "([a-z]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(ids, SOLVER_PACKAGES.map((p) => [p.id, p.format]));
  assert.equal(new Set(SOLVER_PACKAGES.map((p) => p.format)).size, SOLVER_PACKAGES.length);
  assert.equal(solverForFormat('sif')?.id, 'solver-sif');
  assert.equal(solverForFormat('z88'), null, 'the compact decks have no package');
  for (const p of SOLVER_PACKAGES) assert.ok(p.ko && p.en && p.noteKo && p.noteEn && p.megabytes > 0, p.id);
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
