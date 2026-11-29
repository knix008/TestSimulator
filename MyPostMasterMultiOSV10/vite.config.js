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

export default defineConfig({
  base: './',
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_NAME__: JSON.stringify(pkg.productName),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    __BUILD_COMMIT__: JSON.stringify(commit),
  },
  // MYPM_NO_HMR: test servers — an edit while tests run must not reload the app under test.
  // The port is chosen by scripts/start.mjs / dev-web.mjs (a free one from 5760); 5760 is the default for `vite` alone.
  server: {
    port: Number(process.env.MYPM_DEV_PORT) || 5760,
    strictPort: true,
    host: '127.0.0.1',
    hmr: process.env.MYPM_NO_HMR ? false : undefined,
    // Only the UI sources: Rust, tests and build output are not the page's (and are big).
    watch: { ignored: ['**/src-tauri/**', '**/test/**', '**/test-results/**', '**/doc/**', '**/release/**', '**/dist/**', '**/samples/**'] },
  },
  preview: { port: 4196, strictPort: true, host: '127.0.0.1' },
  // Only the app page is an entry: Vite must not scan src-tauri/target or samples/ for imports.
  optimizeDeps: {
    entries: ['index.html'],
    // libraries the app imports on demand: bundled up front, so the dev server never answers 504 (outdated optimize dep) mid-session
    include: ['@codemirror/lang-html', '@codemirror/lang-javascript', '@codemirror/lang-json', '@codemirror/lang-markdown', '@codemirror/lang-xml', '@codemirror/lang-yaml', '@tauri-apps/api', 'ajv', 'chai', 'cheerio', 'crypto-js', 'dompurify', 'fast-xml-parser', 'graphql', 'handlebars', 'jsonpath-plus', 'lodash', 'marked', 'moment', 'protobufjs', 'tv4', 'uuid', 'yaml', '@tauri-apps/api/core', '@tauri-apps/api/event', '@tauri-apps/api/window', '@tauri-apps/api/webview', 'protobufjs/ext/descriptor', 'pagedjs'],
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1000,
    rollupOptions: { output: { manualChunks: chunkOf } },
  },
  // the script sandbox (a module worker) bundles chai, lodash, moment, cheerio, ajv …: one chunk per library there too
  worker: { format: 'es', rollupOptions: { output: { manualChunks: libraryChunk } } },
});

/**
 * The chunk a module goes into (undefined: Rollup's choice). Imports only run downwards:
 *   vendor           — the Tauri API, the Markdown renderer and Vite's preload helper (every window needs them; imports nothing)
 *   editor           — CodeMirror's core (state, view, language, commands …). Each language's grammar or stream mode
 *                      (@codemirror/lang-*, legacy-modes, the @lezer grammars) is left to Rollup: its own chunk, loaded on demand
 *   i18n, icons      — the texts and the pictures (the language flags of flags.js too)
 *   shared           — the rest of the UI (shell, ui helpers, the Markdown engine)
 *   app, popup, viewer, render — each window's own entry module (main.js loads one of them), left to Rollup.
 * paged.js, the Word writer and the render window are loaded on demand and left to Rollup too.
 */
function chunkOf(id) {
  const file = id.replace(/\\/g, '/');
  // the helper of every dynamic import: in a chunk that imports nothing (in shared it closed shared → editor → shared)
  if (file.includes('vite/preload-helper') || file.includes('vite/modulepreload-polyfill')) return 'vendor';
  if (file.includes('/node_modules/')) {
    if (/\/node_modules\/@codemirror\/(lang-[^/]+|legacy-modes)\//.test(file)) return undefined;
    if (/\/node_modules\/@lezer\/(?!common\/|highlight\/|lr\/)[^/]+\//.test(file)) return undefined;
    if (/\/node_modules\/(@codemirror|@lezer|codemirror|crelt|style-mod|w3c-keyname|@marijn)\//.test(file)) return 'editor';
    if (/\/node_modules\/(@tauri-apps|marked|dompurify)\//.test(file)) return 'vendor';
    return libraryChunk(id);
  }
  if (!file.includes('/src/')) return undefined;
  if (/\/src\/(app|popup|viewer|main|render)\.js$/.test(file) || file.includes('/src/editor/')) return undefined;
  if (file.includes('/src/i18n')) return 'i18n';
  // icons.js draws the flags: flags.js in shared made icons → shared → icons a circle
  if (file.includes('/src/icon') || /\/src\/flags\.js$/.test(file)) return 'icons';
  return 'shared';
}

/** Every other library in a chunk of its own (lib-graphql, lib-protobufjs …): libraries import no app code, so these
 *  chunks make no cycles, and no chunk grows past the size limit (all of them in shared made it 1.4 MB). A library
 *  only loaded on demand stays on demand in its own chunk. */
function libraryChunk(id) {
  const file = id.replace(/\\/g, '/');
  const m = file.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  if (!m || file.includes('?raw')) return undefined;
  return `lib-${m[1].replace('@', '').replace('/', '-')}`;
}
