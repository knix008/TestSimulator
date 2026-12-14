// Removes everything a build or a test run produces; sources, samples and documents stay.
//
//   npm run clean      — the web builds of the four functions (apps/*/dist), the program's guide pages
//                        (guide/), the charts function's HTML documents (apps/chart/docs, apps/chart/public/docs),
//                        the installers in the root and in release/, test-results/, Tauri's generated schemas
//                        (gen/) and the presentations function's frontend-extra links
//   npm run clean:all  — also node_modules/ (root and programs) and every Rust target/ folder
//                        (then `npm run setup` again; the next build compiles Rust from the start)
//
// frontend-extra/assets and frontend-extra/samples are links (Windows junctions) to apps/speech's real
// assets/ and samples/: only the links are removed, never what they point at.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const all = process.argv.includes('--all');

const targets = [
  'release',
  'test-results',
  path.join('src-tauri', 'gen'),
  path.join('apps', 'docs', 'dist'),
  path.join('apps', 'docs', 'src-tauri', 'gen'),
  path.join('apps', 'speech', 'src-tauri', 'gen'),
  path.join('apps', 'speech', 'test-results'),
  path.join('apps', 'chart', 'dist'),
  path.join('apps', 'chart', 'docs'),
  path.join('apps', 'chart', 'public', 'docs'),
  path.join('apps', 'chart', 'src-tauri', 'gen'),
  path.join('apps', 'chart', 'test-results'),
  path.join('apps', 'diagram', 'dist'),
  path.join('apps', 'diagram', 'src-tauri', 'gen'),
  path.join('apps', 'diagram', 'test-results'),
  'guide',
];
// Installers copied to the root by scripts/copy-installer.mjs.
for (const name of fs.readdirSync(root)) if (/^MyOfficeWorks[-_].*\.(exe|msi|dmg|deb|rpm|AppImage)$/i.test(name)) targets.push(name);
if (all) {
  targets.push(
    'node_modules',
    'target',
    path.join('apps', 'docs', 'target'),
    path.join('apps', 'docs', 'xtask', 'target'),
    path.join('apps', 'speech', 'node_modules'),
    path.join('apps', 'speech', 'src-tauri', 'target'),
    path.join('apps', 'speech', 'core', 'target'),
    path.join('apps', 'chart', 'node_modules'),
    path.join('apps', 'chart', 'src-tauri', 'target'),
    path.join('apps', 'diagram', 'node_modules'),
    path.join('apps', 'diagram', 'src-tauri', 'target'),
  );
}

let removed = 0;
let failed = 0;
const report = (rel) => { console.log(`[clean] removed ${rel}`); removed += 1; };

/** Removes a link (symlink or junction) itself; refuses anything that is not a link. */
function removeLink(full) {
  const stat = fs.lstatSync(full);
  if (!stat.isSymbolicLink()) throw new Error('not a link — left in place');
  try { fs.rmdirSync(full); } catch { fs.unlinkSync(full); }
}

// MySpeechMaster's links first: a plain recursive removal could walk into them.
const extra = path.join(root, 'apps', 'speech', 'src-tauri', 'frontend-extra');
if (fs.existsSync(extra)) {
  let kept = false;
  for (const name of fs.readdirSync(extra)) {
    const full = path.join(extra, name);
    try { removeLink(full); } catch (error) { kept = true; failed += 1; console.error(`[clean] kept ${path.relative(root, full)}: ${error.message}`); }
  }
  if (!kept) { fs.rmdirSync(extra); report(path.relative(root, extra)); }
}

for (const rel of targets) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) continue;
  try {
    if (fs.lstatSync(full).isSymbolicLink()) removeLink(full);
    else fs.rmSync(full, { recursive: true, force: true, maxRetries: 3 });
    report(rel);
  } catch (error) {
    failed += 1;
    console.error(`[clean] could not remove ${rel}: ${error.message}`);
  }
}
console.log(removed ? `[clean] ${removed} item(s) removed.` : '[clean] Nothing to remove.');
if (failed) process.exitCode = 1;
