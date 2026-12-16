// npm run clean / clean:all [-- --dry-run]: removes what builds and test runs leave (all: node_modules, Rust output and installers too; then npm install); the sources stay.
import fs from 'node:fs';
import { at, main, NAME, root } from './lib.mjs';

main(import.meta.url, () => {
  const all = process.argv.includes('--all');
  const dry = process.argv.includes('--dry-run');
  const here = (test) => fs.readdirSync(root).filter(test);
  const targets = ['dist', 'src-tauri/gen', 'test-results', ...here((n) => n.endsWith('.log'))];
  if (all) targets.push('node_modules', 'src-tauri/target', 'release', ...here((n) => n.startsWith(`${NAME}-`) && /\.(exe|msi|dmg|deb|rpm|AppImage|zip)$/.test(n)));
  let n = 0;
  for (const rel of targets.filter((t) => fs.existsSync(at(t)))) {
    if (!dry) fs.rmSync(at(rel), { recursive: true, force: true });
    console.log(`[clean] ${dry ? 'would remove' : 'removed'} ${rel}`);
    n += 1;
  }
  console.log(n ? `[clean] ${n} item(s).` : '[clean] Nothing to remove.');
});
