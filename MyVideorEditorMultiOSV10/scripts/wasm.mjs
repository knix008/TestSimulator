// npm run wasm: the disc crate (src-tauri/disc) as WebAssembly for the browser. The result is kept with
// the sources, so building the web page needs no Rust; a test tells when it is older than the crate.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { at, main } from './lib.mjs';

/** A mark of the crate's sources, the same whatever the line endings. */
export function sourceMark() {
  const dir = at('src-tauri', 'disc');
  const files = ['Cargo.toml', ...fs.readdirSync(path.join(dir, 'src')).sort().map((f) => `src/${f}`)];
  const hash = crypto.createHash('sha256');
  for (const file of files) hash.update(`${file}\n${fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n')}\n`);
  return hash.digest('hex').slice(0, 16);
}

main(import.meta.url, () => {
  const target = at('src-tauri', 'target', 'wasm');
  const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_PROFILE_RELEASE_OPT_LEVEL: '3', CARGO_PROFILE_RELEASE_LTO: 'true', CARGO_PROFILE_RELEASE_PANIC: 'abort', CARGO_PROFILE_RELEASE_STRIP: 'true', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '1' };
  const r = spawnSync('cargo', ['build', '--release', '--lib', '--target', 'wasm32-unknown-unknown', '--manifest-path', at('src-tauri', 'disc', 'Cargo.toml')], { env, stdio: 'inherit' });
  fs.rmSync(at('src-tauri', 'disc', 'Cargo.lock'), { force: true });
  if (r.status) throw new Error('the crate could not be built (rustup target add wasm32-unknown-unknown)');
  fs.copyFileSync(path.join(target, 'wasm32-unknown-unknown', 'release', 'myvideoeditor_disc.wasm'), at('src', 'convert', 'disc.wasm'));
  fs.writeFileSync(at('src', 'convert', 'disc.wasm.json'), `${JSON.stringify({ source: sourceMark() })}\n`);
  console.log(`[wasm] src/convert/disc.wasm: ${Math.round(fs.statSync(at('src', 'convert', 'disc.wasm')).size / 1024)} KB`);
});
