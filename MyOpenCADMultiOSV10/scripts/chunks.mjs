// The production build's chunks (vite.config.js → manualChunks), in a module of its own so a unit test
// can check them.
//
//   three, kernel, vendor — third-party code (never imports the app); the OpenCASCADE glue (replicad-opencascadejs)
//                           is left to Rollup: it is reached only through the kernel's dynamic import;
//   cad                   — the modelling core (sketch solver, features, assembly, drawings: no DOM) and the document
//                           model under it (src/core: cad imports it, so apart they would import each other);
//   i18n, icons           — the texts and pictures;
//   parity                — the workbench list (src/wb/index.js) and the late additions it loads (parity-more.js, the
//                           *-gaps files, the FEM examples and external solvers): they import 'shared', and nothing in
//                           'shared' or 'cad' imports them, so 'shared' stays under the size limit without a cycle;
//   shared                — the rest of the app's code (view, ui, platform);
//   app, popup, viewer    — each window's own entry module (main.js loads one of them), left to Rollup.
export function chunkOf(id) {
  const file = id.replace(/\\/g, '/');
  // Vite's dynamic-import helper: left to Rollup it can land in 'cad', and then the entry loads 'cad' first,
  // 'shared' runs before 'cad' (they import each other) and reads its constants too early.
  if (file.includes('vite/preload-helper')) return 'vendor';
  if (file.includes('/node_modules/replicad-opencascadejs/')) return undefined;
  if (file.includes('/node_modules/replicad/')) return 'kernel';
  if (file.includes('/node_modules/three/examples/')) return 'three-extras';
  if (file.includes('/node_modules/three')) return 'three';
  if (file.includes('/node_modules/')) return 'vendor';
  if (!file.includes('/src/')) return undefined;
  if (/\/src\/(app|popup|viewer|main)\.js$/.test(file)) return undefined;
  if (/\/src\/wb\/(index|parity-more|[a-z0-9-]+-gaps|fem-examples|fem-external)\.js$/.test(file)) return 'parity';
  // These two use the workbenches' mesh, robot and toolpath helpers, so they cannot sit in 'cad'.
  if (/\/src\/cad\/(cam|leftover)-gaps\.js$/.test(file)) return 'parity';
  if (file.includes('/src/cad/') || file.includes('/src/core/')) return 'cad';
  if (file.includes('/src/i18n')) return 'i18n';
  if (file.includes('/src/icon')) return 'icons';
  return 'shared';
}
