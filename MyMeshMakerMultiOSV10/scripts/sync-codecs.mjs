// Copies the decoders of compressed glTF (Draco meshes, Basis / KTX2
// textures) from three.js into public/codecs, where the 3D file reader
// (src/lib/formats.js) loads them by URL when a file needs them: offline, in
// dev, in the web build and in the desktop app. Generated (and gitignored).
//
// Usage: node scripts/sync-codecs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  'draco/gltf/draco_wasm_wrapper.js': 'draco/draco_wasm_wrapper.js',
  'draco/gltf/draco_decoder.wasm': 'draco/draco_decoder.wasm',
  'basis/basis_transcoder.js': 'basis/basis_transcoder.js',
  'basis/basis_transcoder.wasm': 'basis/basis_transcoder.wasm',
};

export function syncCodecs() {
  const libs = path.join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs');
  for (const [from, to] of Object.entries(FILES)) {
    const dest = path.join(root, 'public', 'codecs', to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(libs, from), dest);
  }
  return Object.keys(FILES).length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`[codecs] Copied ${syncCodecs()} file(s) to public/codecs`);
}
