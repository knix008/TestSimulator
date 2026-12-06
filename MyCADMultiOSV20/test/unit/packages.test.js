// Packages MyCAD downloads itself: which wheels a Python package needs, what a script imports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { missingWheels, packagesForImports, packageState, PYODIDE_VERSION, PYTHON_PACKAGES, resolveWheels, scriptImports, wheelInfo } from '../../src/domain/packages.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const lock = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'pyodide', 'pyodide-lock.json'), 'utf8'));

test('packages: one Python release everywhere (JS, Rust, node_modules/pyodide)', () => {
  const installed = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'pyodide', 'package.json'), 'utf8')).version;
  assert.equal(PYODIDE_VERSION, installed);
  const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'packages.rs'), 'utf8');
  assert.match(rust, new RegExp(`PYODIDE_VERSION: &str = "${PYODIDE_VERSION.replace(/\./g, '\\.')}"`));
});

test('packages: every listed package is in the lock file, with its dependencies first', () => {
  for (const p of PYTHON_PACKAGES) {
    const wheels = resolveWheels(lock, [p.name]);
    assert.ok(wheels.length >= 1, p.name);
    assert.equal(wheels.at(-1).name, p.name, `${p.name} comes after what it needs`);
    for (const wheel of wheels) {
      assert.match(wheel.sha256, /^[0-9a-f]{64}$/, wheel.file);
      assert.match(wheel.file, /^[A-Za-z0-9._+-]+\.(whl|zip)$/, 'a plain file name (the Rust side accepts nothing else)');
    }
  }
  assert.deepEqual(resolveWheels(lock, ['sympy']).map((w) => w.name), ['mpmath', 'sympy']);
  assert.deepEqual(resolveWheels(lock, ['scipy', 'numpy']).map((w) => w.name), ['numpy', 'scipy'], 'each once');
  assert.deepEqual(resolveWheels(lock, ['no-such-package']), []);
  assert.ok(PYTHON_PACKAGES.some((p) => p.auto), 'a basic set installs itself');
});

test('packages: a script\'s imports → the packages to load', () => {
  const code = 'import numpy as np, os\nfrom sympy import symbols  # comment\n  import scipy.linalg\nfrom . import local\nimport FreeCAD, Part\n# import shapely';
  assert.deepEqual(scriptImports(code).sort(), ['FreeCAD', 'Part', 'numpy', 'os', 'scipy', 'sympy']);
  assert.deepEqual(packagesForImports(lock, scriptImports(code)), ['numpy', 'scipy', 'sympy'], 'FreeCAD / Part / os are not packages');
  assert.deepEqual(packagesForImports(lock, ['mycad']), []);
});

test('packages: what is installed, missing, and how big', () => {
  const sympy = resolveWheels(lock, ['sympy']);
  const installed = [{ file: sympy[0].file, bytes: 1000 }];
  const shared = packageState(lock, 'sympy', installed);
  assert.equal(shared.installed, false);
  assert.equal(shared.partly, false, 'only what it depends on: not partly sympy');
  assert.deepEqual(missingWheels(sympy, installed.map((w) => w.file)).map((w) => w.name), ['sympy']);
  const partly = packageState(lock, 'sympy', [{ file: sympy[1].file, bytes: 2000 }]);
  assert.equal(partly.partly, true, 'its own file without mpmath');
  const whole = packageState(lock, 'sympy', [...installed, { file: sympy[1].file, bytes: 2000 }]);
  assert.equal(whole.installed, true);
  assert.equal(whole.bytes, 3000);
  assert.equal(wheelInfo(lock, sympy[0].file).name, 'mpmath');
  assert.equal(wheelInfo(lock, 'unknown-1.0-py3-none-any.whl').name, 'unknown');
});
