import { execSync, spawn } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
})();

/**
 * The source modules that never import the program's core (app.js and the store), directly or through others,
 * and are not loaded on demand. They make a chunk of their own: since nothing in it imports the core chunk, the
 * two never wait on each other in a loop, and the core stays under the size warning.
 */
function independentModules() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (full.endsWith('.js')) files.push(full);
    }
  };
  walk(path.join(root, 'src'));
  const deps = new Map();
  const lazy = new Set();
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const local = (spec) => path.resolve(path.dirname(file), spec);
    deps.set(file, [
      ...[...text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+['"](\.[^'"]+\.js)['"]/g)].map((match) => local(match[1])),
      ...[...text.matchAll(/(?:^|\n)\s*import\s+['"](\.[^'"]+\.js)['"]/g)].map((match) => local(match[1])),
    ]);
    for (const match of text.matchAll(/import\(\s*['"](\.[^'"]+\.js)['"]\s*\)/g)) lazy.add(local(match[1]));
  }
  const core = new Set([path.join(root, 'src', 'app.js'), path.join(root, 'src', 'domain', 'store.js')]);
  const known = new Map();
  const reachesCore = (file, stack = new Set()) => {
    if (known.has(file)) return known.get(file);
    if (core.has(file)) return true;
    if (stack.has(file)) return false;
    stack.add(file);
    const out = (deps.get(file) || []).some((dep) => reachesCore(dep, stack));
    stack.delete(file);
    known.set(file, out);
    return out;
  };
  // What a page loads at the start: its entry and everything it imports, short of what is loaded on demand.
  const loadedBy = (entry) => {
    const seen = new Set();
    const visit = (file) => { if (seen.has(file) || lazy.has(file)) return; seen.add(file); for (const dep of deps.get(file) || []) visit(dep); };
    visit(entry);
    return seen;
  };
  const mainEntry = path.join(root, 'src', 'main.js');
  const main = loadedBy(mainEntry);
  // A chunk runs all of its modules when it loads, so this one holds only what the main window loads anyway,
  // and nothing the talk window loads (that window never fetches it).
  const talk = loadedBy(path.join(root, 'src', 'talk', 'main.js'));
  const key = (file) => file.replace(/\\/g, '/').toLowerCase();
  // What both windows load goes in a chunk of its own; its imports are loaded by both windows too, so it stays
  // whole and never reaches into the main window's chunks.
  return {
    lib: new Set([...main].filter((file) => file !== mainEntry && !talk.has(file) && !reachesCore(file)).map(key)),
    shared: new Set([...main].filter((file) => talk.has(file)).map(key)),
  };
}

const independent = independentModules();

// Tauri expects a fixed dev server port (tauri.conf.json → build.devUrl).
// The web build is relative (base './') so dist/ can be served from any folder.
export default defineConfig({
  base: './',
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_NAME__: JSON.stringify(pkg.productName),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    __BUILD_COMMIT__: JSON.stringify(commit),
  },
  server: {
    host: true,
    port: 1480,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/test-results/**', '**/data/**'] },
    proxy: { '/api': { target: 'http://127.0.0.1:1481', changeOrigin: true } },
  },
  plugins: [{
    name: 'myworkspace-data',
    configureServer(server) {
      const child = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
      const stop = () => { if (!child.killed) child.kill(); };
      return () => server.httpServer?.once('close', stop);
    },
  }],
  optimizeDeps: { entries: ['index.html', 'chat.html'] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        main: path.resolve(root, 'index.html'),
        talk: path.resolve(root, 'chat.html'),
      },
      output: {
        // Separate, cacheable pieces: the libraries, the guide texts and the page templates. Modules that import
        // the store stay with the program so no chunk waits on another in a loop.
        manualChunks(id) {
          const file = id.replace(/\\/g, '/');
          if (file.includes('/node_modules/')) return 'vendor';
          if (/\.md(\?raw)?$/.test(file)) return 'docs';
          if (/\/src\/domain\/(page-templates|tutorial)\.js$/.test(file)) return 'templates';
          // Windows drive letters may come in either case, so the paths compare in lower case.
          if (independent.shared.has(file.toLowerCase())) return 'shared';
          if (independent.lib.has(file.toLowerCase())) return 'lib';
          return undefined;
        },
      },
    },
  },
});
