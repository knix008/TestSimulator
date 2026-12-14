// Builds core/ for wasm32-unknown-unknown (release: opt-level "s", LTO) and copies
// myspeech_core.wasm to src/wasm/. Usage: node scripts/build-wasm.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const core = join(root, 'core');
const target = join(core, 'target');
const env = {
  ...process.env,
  CARGO_TARGET_DIR: target,
  CARGO_PROFILE_RELEASE_OPT_LEVEL: 's',
  CARGO_PROFILE_RELEASE_LTO: 'true',
  CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '1',
  CARGO_PROFILE_RELEASE_PANIC: 'abort',
  CARGO_PROFILE_RELEASE_STRIP: 'symbols',
  CARGO_PROFILE_RELEASE_DEBUG: 'false',
};
delete env.ELECTRON_RUN_AS_NODE;

const r = spawnSync('cargo', ['build', '--release', '--lib', '--target', 'wasm32-unknown-unknown'], { cwd: core, env, stdio: 'inherit', shell: process.platform === 'win32' });
if (r.status !== 0) {
  console.error('wasm build failed');
  process.exit(r.status || 1);
}
const built = join(target, 'wasm32-unknown-unknown', 'release', 'myspeech_core.wasm');
const outDir = join(root, 'src', 'wasm');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'myspeech_core.wasm');
copyFileSync(built, out);
const size = statSync(out).size;
console.log(`src/wasm/myspeech_core.wasm  ${size.toLocaleString('en-US')} bytes (${(size / 1024).toFixed(1)} KiB)`);
