// Where Settings › Packages keeps what it installs: the desktop program's package folder (src-tauri/src/packages.rs),
// or in the web version the browser's Cache Storage (web-packages.js, Python packages only). Both answer the same
// calls, so the settings and the automatic installs need not know which one they talk to.
import * as native from './native.js';
import { listenWebPackages, webInstallWheel, webPackagesStatus, webRemovePackage } from './web-packages.js';

/** { dir, auto, pyodide, os, busy, solvers: [{ id, available, reason, installed, … }], python: [{ file, bytes }], web? } */
export const packagesStatus = () => (native.isDesktop() ? native.packagesStatus() : webPackagesStatus());

/** A solver id (desktop only), or "python" with a wheel's file and SHA-256. */
export function packageInstall(id, file = null, sha256 = null) {
  if (native.isDesktop()) return native.packageInstall(id, file, sha256);
  if (id !== 'python') return Promise.reject(new Error('Solver programs run in the desktop program.'));
  return webInstallWheel(file, sha256);
}

/** A solver's id, "python" (every wheel) or one wheel's file name. */
export const packageRemove = (id) => (native.isDesktop() ? native.packageRemove(id) : webRemovePackage(id));

/** Progress events { id, phase, done, total }; resolves to a function that stops listening. */
export const listenPackages = (handler) => (native.isDesktop() ? native.listen('packages-progress', handler) : Promise.resolve(listenWebPackages(handler)));
