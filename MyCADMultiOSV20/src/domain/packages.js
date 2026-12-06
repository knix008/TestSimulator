// Packages MyCAD gets by itself (Settings › Packages; src-tauri/src/packages.rs does the downloads):
// CalculiX for the 3D FEM check, and Python packages for the script console. Python packages are
// the wheels of the built-in Python's own release (Pyodide), resolved from its lock file
// (pyodide-lock.json: file name, SHA-256, what each imports and depends on).

/** The release of node_modules/pyodide: its wheels and lock file belong together (a unit test checks). */
export const PYODIDE_VERSION = '314.0.7';
export const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

/** CalculiX: what Settings shows (the Rust side has the address and the checksum). */
export const CALCULIX = { id: 'calculix', name: 'CalculiX', version: '2.24', glyph: 'fem', megabytes: 44 };

/**
 * The Python packages the settings list. `auto`: installed by itself at start (when automatic
 * installs are on); the others when a script imports them, or from the list.
 */
export const PYTHON_PACKAGES = [
  { name: 'numpy', auto: true, glyph: 'grid' },
  { name: 'sympy', auto: true, glyph: 'kEqual' },
  { name: 'scipy', auto: false, glyph: 'fem' },
  { name: 'shapely', auto: false, glyph: 'polygon' },
  { name: 'networkx', auto: false, glyph: 'link' },
  { name: 'matplotlib', auto: false, glyph: 'scaleBar' },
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
 * The top-level modules a script imports: `import a.b as c, d` and `from e.f import g`
 * (not relative imports). Plain text, so it works before Python is loaded.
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
  return { name: file.split('-')[0], version: '' };
}
