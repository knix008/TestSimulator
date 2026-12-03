// Writes today's build number into package.json; checks that every version says the same.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const now = new Date();
const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.buildNumber = stamp;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
if (conf.version !== pkg.version) { console.error(`[stamp] tauri.conf.json ${conf.version} ≠ package.json ${pkg.version}`); process.exit(1); }
console.log(`[stamp] MySpeechMaster ${pkg.version} build ${stamp}`);
