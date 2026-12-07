// Packages MyOpenCAD gets by itself (Settings › Packages; src-tauri/src/packages.rs does the downloads on the
// desktop, src/platform/web-packages.js keeps the Python packages in the browser): the solver programs the FEM
// workbench's external solver runs (one per deck format, for Windows, Linux and macOS), and Python
// packages for scripts. Python packages are the wheels of the built-in Python's own release (Pyodide),
// resolved from its lock file (pyodide-lock.json: file name, SHA-256, what each imports and depends on).
// Nothing downloads at start: a package installs itself when something needs it (a script imports it,
// an external solver runs with no program given), when automatic installs are on (the default).

/** The release of node_modules/pyodide: its wheels and lock file belong together (a unit test checks). */
export const PYODIDE_VERSION = '314.0.8';
export const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

/**
 * The solver programs, by the deck format each solves (fem-external.js FORMAT_KEYS). What the settings show;
 * the Rust side has each system's build (addresses, checksums, the download's size: status().solvers[].download).
 * megabytes: the Windows download, shown until the status says otherwise.
 */
export const SOLVER_PACKAGES = [
  { id: 'solver-inp', format: 'inp', glyph: 'pkgSolverInp', megabytes: 44, ko: '구조 해석 프로그램', en: 'Structural solver', noteKo: '구조 입력 데크(.inp): 정적·비선형·고유 진동·좌굴·열 해석', noteEn: 'Structural decks (.inp): static, nonlinear, modal, buckling and thermal' },
  { id: 'solver-sif', format: 'sif', glyph: 'pkgSolverSif', megabytes: 122, ko: '다중 물리 해석 프로그램', en: 'Multiphysics solver', noteKo: '다중 물리 케이스(.sif): 열·유동·전기·자기·연성 해석', noteEn: 'Multiphysics cases (.sif): heat, flow, electric, magnetic and coupled' },
  { id: 'solver-bdf', format: 'bdf', glyph: 'pkgSolverBdf', megabytes: 23, ko: '벌크 데이터 해석 프로그램', en: 'Bulk data solver', noteKo: '벌크 데이터 데크(.bdf): 정적·고유 진동 해석', noteEn: 'Bulk data decks (.bdf): static and modal' },
  { id: 'solver-z88', format: 'z88', glyph: 'pkgSolverZ88', megabytes: 1, ko: '간결 데크 해석 프로그램', en: 'Compact deck solver', noteKo: '간결 텍스트 데크(z88i1·i2·i5): 선형 정적 해석', noteEn: 'Compact text decks (z88i1, i2, i5): linear static' },
];

/** The download of a solver for this system in MB (the status's, else the Windows one); 0.1 MB at least. */
export const solverMegabytes = (pkg, st) => Math.max(0.1, Math.round(((st?.download || pkg.megabytes * 1048576) / 1048576) * 10) / 10);

/** Why a solver cannot be installed here (status().solvers[].reason), as an i18n key; '' when it can. */
export const solverReasonKey = (reason) => ({ system: 'packages.noBuild', flatpak: 'packages.needsFlatpak', web: 'packages.desktopOnly' })[reason] ?? '';

/** A wheel's file name as Pyodide's lock file has it: no folders, nothing odd (packages.rs wheel_name_ok). */
export const wheelNameOk = (name) => typeof name === 'string' && name.length > 0 && name.length < 200 && /\.(whl|zip)$/.test(name) && !name.startsWith('.') && /^[A-Za-z0-9._+-]+$/.test(name);
export const solverPackage = (id) => SOLVER_PACKAGES.find((p) => p.id === id) ?? null;
export const solverForFormat = (format) => SOLVER_PACKAGES.find((p) => p.format === format) ?? null;

/** The Python packages the settings list; others install when a script imports them. */
export const PYTHON_PACKAGES = [
  { name: 'numpy', glyph: 'pkgNumpy', ko: '배열·행렬 계산', en: 'Arrays and matrices' },
  { name: 'sympy', glyph: 'pkgSympy', ko: '기호 수학(식 풀기·미적분)', en: 'Symbolic maths (equations, calculus)' },
  { name: 'scipy', glyph: 'pkgScipy', ko: '과학 계산(최적화·보간·적분)', en: 'Scientific computing (optimisation, interpolation, integration)' },
  { name: 'shapely', glyph: 'pkgShapely', ko: '2D 도형 연산', en: '2D geometry operations' },
  { name: 'networkx', glyph: 'pkgNetworkx', ko: '그래프·네트워크', en: 'Graphs and networks' },
  { name: 'matplotlib', glyph: 'pkgMatplotlib', ko: '그래프 그리기', en: 'Plotting' },
];

/** The packages that come with Python itself and need no file. */
const BUILT_IN = new Set(['pyodide', 'micropip-built-in']);

/**
 * The files `names` need, their dependencies first, each once: [{ name, version, file, sha256 }].
 * Names the lock file does not know are left out (they are not Pyodide packages).
 */
export function resolveWheels(lock, names) {
  const packages = lock?.packages ?? {};
  const out = [];
  const seen = new Set();
  const visit = (raw) => {
    const name = String(raw).toLowerCase();
    if (seen.has(name) || BUILT_IN.has(name)) return;
    seen.add(name);
    const entry = packages[name];
    if (!entry?.file_name) return;
    for (const dependency of entry.depends ?? []) visit(dependency);
    out.push({ name, version: entry.version ?? '', file: entry.file_name, sha256: entry.sha256 ?? '' });
  };
  for (const name of names) visit(name);
  return out;
}

/** The packages that provide the top-level modules a script imports (numpy, sympy …). */
export function packagesForImports(lock, imports) {
  const packages = lock?.packages ?? {};
  const wanted = new Set([...imports].map((name) => String(name).split('.')[0]));
  const found = [];
  for (const [name, entry] of Object.entries(packages)) {
    if (entry.package_type === 'cpython_module') continue;
    if ((entry.imports ?? []).some((module) => wanted.has(module))) found.push(name);
  }
  return found.sort();
}

/**
 * The top-level modules a script imports: `import a.b as c, d` and `from e.f import g` (not relative
 * imports), also indented ones (inside functions or try blocks). Plain text, so it works before Python loads.
 */
export function scriptImports(code) {
  const found = new Set();
  for (const raw of String(code ?? '').split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    let match = /^import\s+(.+)$/.exec(line);
    if (match) {
      for (const part of match[1].split(',')) {
        const name = part.trim().split(/\s+/)[0];
        if (/^[A-Za-z_][\w.]*$/.test(name)) found.add(name.split('.')[0]);
      }
      continue;
    }
    match = /^from\s+([A-Za-z_][\w.]*)\s+import\b/.exec(line);
    if (match) found.add(match[1].split('.')[0]);
  }
  return [...found];
}

/** The wheels of `wanted` not among the installed files. */
export const missingWheels = (wanted, installedFiles) => {
  const have = new Set(installedFiles);
  return wanted.filter((wheel) => !have.has(wheel.file));
};

/** For a list row: is `name` there (with all it depends on), and how many bytes its files take. */
export function packageState(lock, name, installed) {
  const wheels = resolveWheels(lock, [name]);
  const sizes = new Map(installed.map((item) => [item.file, item.bytes]));
  const own = wheels.find((wheel) => wheel.name === name);
  return {
    known: Boolean(own),
    version: own?.version ?? '',
    installed: Boolean(own) && wheels.every((wheel) => sizes.has(wheel.file)),
    // Its own file is there but something it needs is not (a shared dependency alone does not count).
    partly: Boolean(own) && sizes.has(own.file) && !wheels.every((wheel) => sizes.has(wheel.file)),
    bytes: wheels.reduce((sum, wheel) => sum + (sizes.get(wheel.file) ?? 0), 0),
    wheels,
  };
}

/** A wheel file's package name and version, as the lock file has it (for files no listed package uses). */
export function wheelInfo(lock, file) {
  for (const [name, entry] of Object.entries(lock?.packages ?? {})) if (entry.file_name === file) return { name, version: entry.version ?? '' };
  return { name: String(file).split('-')[0], version: '' };
}

/**
 * The files deleting listed package `name` removes: its own and what it depends on, except what another
 * installed listed package still needs.
 */
export function filesToRemove(lock, name, installed) {
  const have = new Set(installed.map((w) => w.file));
  const keep = new Set(PYTHON_PACKAGES.filter((p) => p.name !== name && packageState(lock, p.name, installed).installed)
    .flatMap((p) => resolveWheels(lock, [p.name]).map((w) => w.file)));
  return resolveWheels(lock, [name]).map((w) => w.file).filter((file) => have.has(file) && !keep.has(file));
}

/** Installed files that no installed listed package owns (a script imported them). */
export function otherWheels(lock, installed) {
  const owned = new Set(PYTHON_PACKAGES.flatMap((p) => { const st = packageState(lock, p.name, installed); return st.installed || st.partly ? st.wheels.map((w) => w.file) : []; }));
  return installed.map((w) => w.file).filter((file) => !owned.has(file));
}

/** "12.3 MB" / "45 KB". */
export const formatSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
