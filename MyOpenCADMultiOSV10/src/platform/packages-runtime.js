// Packages installed when something needs them (src/domain/packages.js lists them, src-tauri/src/packages.rs
// downloads them): the Python packages a script imports, and the solver program an external FEM solver runs.
// On the desktop they go to the app's package folder, with the progress popup, when Settings › Packages ›
// "Install automatically when needed" is on (the default); test runs turn automatic installs off
// (MYOPENCAD_NO_AUTO_PACKAGES=1). On the web the built-in Python loads its packages from the CDN of its release,
// and Python packages installed (or installed automatically) are kept in the browser (web-packages.js).
import * as native from './native.js';
import { pyodideBase } from '../py/client.js';
import { missingWheels, packagesForImports, resolveWheels, scriptImports, solverForFormat, solverMegabytes, PYODIDE_CDN } from '../domain/packages.js';
import { listenPackages, packageInstall, packagesStatus } from './package-store.js';
import { webCacheAvailable } from './web-packages.js';

let pythonLock = null;
/** The built-in Python's lock file: every package's file, SHA-256, imports and dependencies. */
export function loadPythonLock() {
  pythonLock ??= fetch(`${pyodideBase()}pyodide-lock.json`).then((response) => {
    if (!response.ok) throw new Error(`pyodide-lock.json: ${response.status}`);
    return response.json();
  }).catch((error) => { pythonLock = null; throw error; });
  return pythonLock;
}

/** Where the built-in Python finds its packages: the app's package folder, or (on the web) the CDN of the same release. */
export const packageBase = () => (native.isDesktop() ? native.packageBaseUrl() : PYODIDE_CDN);

/** May packages download by themselves now? (the setting, and not in a test run) */
async function autoAllowed(api) {
  if (api.state.settings.autoInstallPackages === false) return false;
  if (!native.isDesktop()) return webCacheAvailable();
  const status = await packagesStatus().catch(() => null);
  return Boolean(status?.auto);
}

const tr = (api, ko, en) => (api.lang() === 'ko' ? ko : en);

/** Runs `work(report)` with the progress popup; report({ done, total }) in bytes. */
async function withProgress(api, title, name, work) {
  api.popups.open('progress', { title, name });
  api.popups.post('progress', { type: 'progress', done: 0, total: 0 });
  try {
    return await work((p) => api.popups.post('progress', { type: 'progress', done: p.done, total: p.total }));
  } finally {
    api.popups.close('progress');
  }
}

/** Downloads one package with its progress events: a solver id, or a wheel ({ file, sha256 }). */
async function installOne(id, wheel, report) {
  const key = wheel ? wheel.file : id;
  const unlisten = await listenPackages((p) => { if (p.id === key && p.phase === 'download') report?.({ done: p.done, total: p.total }); });
  try {
    await (wheel ? packageInstall('python', wheel.file, wheel.sha256) : packageInstall(id));
  } finally {
    unlisten?.();
  }
}

/** Downloads wheels one after another. */
export async function installWheels(wheels, report) {
  for (const wheel of wheels) await installOne(null, wheel, report);
}

/**
 * Before a Python script runs: the packages of the built-in Python's release it imports (numpy, sympy …), [] when
 * none. On the desktop those not in the package folder yet are installed there first. null: a package is
 * missing and may not (or could not) be installed; `log(kind, text)` says why.
 */
export async function ensureScriptPackages(api, code, log = () => {}) {
  const imports = scriptImports(code);
  if (!imports.length) return [];
  let lock;
  try { lock = await loadPythonLock(); } catch { return []; }
  const names = packagesForImports(lock, imports);
  if (!names.length) return names;
  const status = await packagesStatus().catch(() => null);
  if (!status) return names;
  const missing = missingWheels(resolveWheels(lock, names), (status.python ?? []).map((wheel) => wheel.file));
  if (!missing.length) return names;
  const list = missing.map((wheel) => wheel.name).join(', ');
  if (!(await autoAllowed(api))) {
    // The web version can always load them from the internet; it only keeps them when allowed to.
    if (!native.isDesktop()) return names;
    log('error', tr(api, `필요한 Python 패키지가 없습니다: ${list} — 설정 › 패키지에서 설치하세요.`, `Python packages needed: ${list} — install them in Settings › Packages.`));
    return null;
  }
  log('result', tr(api, `Python 패키지 설치 중: ${list}`, `Installing Python packages: ${list}`));
  try {
    await withProgress(api, tr(api, 'Python 패키지 설치', 'Installing Python packages'), list, (report) => installWheels(missing, report));
  } catch (error) {
    log('error', tr(api, `패키지를 설치하지 못했습니다: ${native.errorText(error)}`, `The packages could not be installed: ${native.errorText(error)}`));
    return null;
  }
  log('result', tr(api, `설치했습니다: ${list}`, `Installed: ${list}`));
  return names;
}

/**
 * The solver program for a deck format ("inp", "sif", "bdf", "z88"): the one in the package folder, or (desktop,
 * a build for this system, automatic installs on) downloaded now. null when there is none.
 */
export async function ensureSolver(api, format) {
  if (!native.isDesktop()) return null;
  const found = await native.packageSolver(format).catch(() => null);
  if (found) return found;
  const pkg = solverForFormat(format);
  if (!pkg || !(await autoAllowed(api))) return null;
  const status = await packagesStatus().catch(() => null);
  const st = status?.solvers?.find((s) => s.id === pkg.id);
  if (!st?.available) return null;
  const size = solverMegabytes(pkg, st);
  const name = tr(api, `${pkg.ko} (약 ${size} MB)`, `${pkg.en} (about ${size} MB)`);
  try {
    await withProgress(api, tr(api, '해석 프로그램 설치', 'Installing the solver'), name, (report) => installOne(pkg.id, null, report));
  } catch (error) {
    api.notify('error', tr(api, `해석 프로그램을 설치하지 못했습니다: ${native.errorText(error)}`, `The solver could not be installed: ${native.errorText(error)}`));
    return null;
  }
  api.notify('success', tr(api, `설치했습니다: ${pkg.ko}`, `Installed: ${pkg.en}`));
  return native.packageSolver(format).catch(() => null);
}
