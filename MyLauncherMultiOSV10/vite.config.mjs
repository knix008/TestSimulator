// .mjs: the package has no "type": "module" (core/, host/ and server/ are CommonJS).
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Tauri shell and the web server both load dist/index.html from their own origin: every asset path is relative.
// `npm run dev` (scripts/dev.mjs web) starts the API server on a free port and hands it over in MLA_API_PORT.
const apiPort = process.env.MLA_API_PORT;

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    strictPort: true,
    proxy: apiPort ? { '/api': `http://127.0.0.1:${apiPort}` } : undefined,
    watch: { ignored: ['**/dist/**', '**/build/**', '**/src-tauri/**', '**/core/**', '**/host/**', '**/server/**', '**/test/**'] },
    warmup: { clientFiles: ['./src/main.jsx', './src/App.jsx', './src/PopupWindow.jsx'] },
  },
  optimizeDeps: { entries: ['index.html'] },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
