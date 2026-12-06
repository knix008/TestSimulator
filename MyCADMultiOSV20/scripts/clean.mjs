// Removes what builds and test runs leave behind. Sources, samples, docs, settings
// and the tutorial video (MyCAD-Tutorial.mp4) stay.
//
//   npm run clean       dist/               web bundle                    (npm run build:web, start, test)
//                       src-tauri/gen/      generated Tauri schemas       (tauri build/dev)
//                       test-results/       test reports                  (npm test)
//                       *.log               log files at the project root
//
//   npm run clean:all   all of the above, and also
//                       src-tauri/target/   Rust build (the next start or build recompiles it)
//                       release/            installers                    (npm run build:win/mac/linux/all)
//                       MyCAD-*.exe …      installer copies at the project root
//                       node_modules/       packages (run `npm install` again)
//
// Add --dry-run to list what would be removed without removing it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const all = process.argv.includes('--all');
const dryRun = process.argv.includes('--dry-run');

const rootFiles = (test) => fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile() && test(e.name)).map((e) => e.name);

const targets = ['dist', path.join('src-tauri', 'gen'), 'test-results', ...rootFiles((name) => name.endsWith('.log'))];
if (all) {
  targets.push(
    path.join('src-tauri', 'target'),
    'release',
    ...rootFiles((name) => /^MyCAD[-_].*\.(exe|msi|dmg|deb|rpm|AppImage)$/i.test(name)),
    'node_modules',
  );
}

let removed = 0;
for (const rel of targets) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) continue;
  if (dryRun) {
    console.log(`[clean] would remove ${rel}`);
    removed += 1;
    continue;
  }
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    console.log(`[clean] removed ${rel}`);
    removed += 1;
  } catch (err) {
    console.error(`[clean] could not remove ${rel}: ${err.message}`);
    if (err.code === 'EBUSY' || err.code === 'EPERM') console.error('[clean]   a file is in use — close MyCAD (and any dev server or test run) and try again.');
    process.exitCode = 1;
  }
}
const verb = dryRun ? 'would be removed' : 'removed';
console.log(removed ? `[clean] ${removed} item(s) ${verb}.` : '[clean] Nothing to remove.');
