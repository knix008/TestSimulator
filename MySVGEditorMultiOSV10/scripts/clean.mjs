// Removes everything a build or test run produces, leaving sources alone:
//
//   dist/                      web bundle                 (npm run build:web)
//   release/                   installers and web zip     (npm run build:*)
//   MySVGEditor-*.exe/.msi/…   installer copies in root   (npm run build:*)
//   MySVGEditor-Web-*.zip      web app copy in root       (npm run build:webapp)
//   test-results/              test reports, screenshots  (npm test)
//   src-tauri/gen/             generated Tauri schemas    (tauri build/dev)
//
//   npm run clean      — the above
//   npm run clean:all  — also node_modules/ and src-tauri/target/
//                        (then `npm install` again; the next build recompiles Rust)
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const all = process.argv.includes('--all');

const targets = ['dist', 'release', 'test-results', path.join('src-tauri', 'gen')];
const rootArtifact = /^MySVGEditor-.+\.(exe|msi|dmg|deb|rpm|AppImage)$|^MySVGEditor-Web-.+\.zip$/;
for (const name of fs.readdirSync(root)) {
  if (rootArtifact.test(name) && fs.statSync(path.join(root, name)).isFile()) targets.push(name);
}
if (all) targets.push(path.join('src-tauri', 'target'), 'node_modules');

let removed = 0;
for (const rel of targets) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) continue;
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 });
    console.log(`[clean] removed ${rel}`);
    removed += 1;
  } catch (err) {
    console.error(`[clean] could not remove ${rel}: ${err.message}`);
    process.exitCode = 1;
  }
}
console.log(removed ? `[clean] ${removed} item(s) removed.` : '[clean] Nothing to remove.');
