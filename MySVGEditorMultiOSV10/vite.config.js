import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const commit = (() => {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
})();

// The dev server port: scripts/start.mjs picks a free one (IPv4 and IPv6) and hands it over in
// MYSVGEDITOR_PORT; tauri dev then loads that address (its config is overridden on the command line).
const port = Number(process.env.MYSVGEDITOR_PORT) || 1496;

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
  // MYSVGEDITOR_NO_HMR: a test run's own server — an edit while the tests run must not reload the app under test.
  server: {
    port,
    strictPort: true,
    host: '127.0.0.1',
    hmr: process.env.MYSVGEDITOR_NO_HMR ? false : undefined,
    watch: { ignored: ['**/src-tauri/**', '**/test-results/**', '**/samples/**', '**/release/**', '**/doc/*.png'] },
  },
  optimizeDeps: { entries: ['index.html'] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: chunkOf } },
  },
});

/** The chunk a source module goes into (null: the chunk Rollup picks, e.g. the app shell). */
function chunkOf(id) {
  const file = id.replace(/\\/g, '/');
  if (file.includes('/node_modules/@codemirror/') || file.includes('/node_modules/@lezer/') || /\/node_modules\/(style-mod|w3c-keyname|crelt)\//.test(file)) return 'codemirror';
  if (file.includes('/node_modules/paper/')) return 'paper';
  if (file.includes('/node_modules/')) return 'vendor';
  if (file.includes('/src/i18n/')) return 'i18n';
  if (file.includes('/src/icons')) return 'icons';
  if (file.includes('/src/domain/samples')) return 'samples';
  if (file.includes('/doc/')) return 'docs';
  return null;
}
