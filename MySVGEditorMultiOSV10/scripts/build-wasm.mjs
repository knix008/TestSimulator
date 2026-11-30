// Builds the Rust core for the page: crates/svgwasm (svgcore + a small ABI) → public/svgcore.wasm,
// which Vite serves in development and copies into dist/. Needs the wasm32-unknown-unknown target
// (`rustup target add wasm32-unknown-unknown`). Skipped when the .wasm is newer than every Rust
// source of the two crates (pass --force to build anyway).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const crates = path.join(root, 'crates');
const out = path.join(root, 'public', 'svgcore.wasm');

function newest(dir) {
  let t = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'target') continue;
    const p = path.join(dir, entry.name);
    t = Math.max(t, entry.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

if (!process.argv.includes('--force') && existsSync(out) && statSync(out).mtimeMs > newest(crates)) {
  console.log('[wasm] public/svgcore.wasm is up to date');
} else {
  console.log('[wasm] cargo build --release --target wasm32-unknown-unknown (crates/svgwasm)');
  execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], { cwd: path.join(crates, 'svgwasm'), stdio: 'inherit' });
  mkdirSync(path.dirname(out), { recursive: true });
  copyFileSync(path.join(crates, 'svgwasm', 'target', 'wasm32-unknown-unknown', 'release', 'svgwasm.wasm'), out);
  console.log(`[wasm] public/svgcore.wasm ${(statSync(out).size / 1024).toFixed(0)} KB`);
}
