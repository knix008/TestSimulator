import { resolve } from "node:path";
import { defineConfig } from "vite";

// Two pages: the main window and the incoming-call window (desktop). The web version uses only index.html.
// MYFACETALK_CORE: the web core to forward /ws to while developing the web page (scripts/dev.mjs --web).
const core = process.env.MYFACETALK_CORE;

export default defineConfig({
  clearScreen: false,
  build: {
    target: "es2022",
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), incoming: resolve(import.meta.dirname, "incoming.html") },
    },
  },
  server: {
    strictPort: true,
    proxy: core ? { "/ws": { target: core, ws: true } } : undefined,
    watch: { ignored: ["**/target/**", "**/src-tauri/**", "**/crates/**", "**/release/**"] },
  },
  optimizeDeps: { entries: ["index.html", "incoming.html"] },
});
