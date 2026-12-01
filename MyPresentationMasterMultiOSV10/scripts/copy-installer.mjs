// Copies the installer a build:* just made to the project root (gitignored there).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = { nsis: '.exe', msi: '.msi', dmg: '.dmg', deb: '.deb', appimage: '.AppImage' };
const kind = String(process.argv[2] || 'nsis').toLowerCase();
const dir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', kind);
let files = [];
try { files = fs.readdirSync(dir).filter((n) => n.endsWith(EXT[kind])).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t); } catch { /* */ }
if (!files.length) { console.error(`[copy-installer] no ${EXT[kind]} in ${path.relative(root, dir)}`); process.exit(1); }
fs.copyFileSync(path.join(dir, files[0].n), path.join(root, files[0].n));
console.log(`[copy-installer] ${files[0].n} (${(fs.statSync(path.join(root, files[0].n)).size / 1048576).toFixed(1)} MB) → project root`);
