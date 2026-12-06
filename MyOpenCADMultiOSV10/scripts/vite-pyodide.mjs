// Vite plugin: the Python runtime (Pyodide) for Python scripting comes with the app, never from the network.
// The files of the `pyodide` package are served at ./pyodide/ by the dev server and copied to dist/pyodide/ by
// the build (the desktop installer packs dist/, so the desktop app works offline). The app loads them only when
// Python is first used (src/py/client.js), so the first start is not slower.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(root, 'node_modules', 'pyodide');
/** What Pyodide needs to start Python with its standard library (no extra packages). */
export const PYODIDE_FILES = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'];
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.zip': 'application/zip', '.json': 'application/json' };

export function pyodideAssets() {
  return {
    name: 'myopencad-pyodide',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/pyodide\/([^/?#]+)(?:[?#].*)?$/.exec(req.url ?? '');
        if (!m || !PYODIDE_FILES.includes(m[1])) return next();
        const file = path.join(SOURCE, m[1]);
        if (!fs.existsSync(file)) return next();
        res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-cache');
        fs.createReadStream(file).pipe(res);
        return undefined;
      });
    },
    generateBundle() {
      for (const name of PYODIDE_FILES) {
        const file = path.join(SOURCE, name);
        if (!fs.existsSync(file)) { this.warn(`pyodide: ${name} is missing (npm install)`); continue; }
        this.emitFile({ type: 'asset', fileName: `pyodide/${name}`, source: fs.readFileSync(file) });
      }
    },
  };
}
