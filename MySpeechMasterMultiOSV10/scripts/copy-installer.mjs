// Copies the installer a build:* just made to the project root (gitignored there).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = { nsis: '.exe', msi: '.msi', dmg: '.dmg', deb: '.deb', appimage: '.AppImage' };
const kind = String(process.argv[2] || 'nsis').toLowerCase();
// target/release/bundle/<kind>, or target/<triple>/release/bundle/<kind> after --target
// (e.g. universal-apple-darwin): the newest installer of either.
const targetDir = path.join(root, 'src-tauri', 'target');
const dirs = [path.join(targetDir, 'release', 'bundle', kind)];
try { for (const t of fs.readdirSync(targetDir)) dirs.push(path.join(targetDir, t, 'release', 'bundle', kind)); } catch { /* */ }
let files = [];
for (const dir of dirs) {
  try { files.push(...fs.readdirSync(dir).filter((n) => n.endsWith(EXT[kind])).map((n) => ({ n, dir, t: fs.statSync(path.join(dir, n)).mtimeMs }))); } catch { /* */ }
}
files.sort((a, b) => b.t - a.t);
if (!files.length) { console.error(`[copy-installer] no ${EXT[kind]} in ${path.relative(root, dirs[0])}`); process.exit(1); }
fs.copyFileSync(path.join(files[0].dir, files[0].n), path.join(root, files[0].n));
console.log(`[copy-installer] ${files[0].n} (${(fs.statSync(path.join(root, files[0].n)).size / 1048576).toFixed(1)} MB) → project root`);
