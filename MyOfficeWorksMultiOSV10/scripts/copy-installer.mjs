// After `tauri build`: copies the installers to the project root (the root's .gitignore keeps them
// out of git). Arguments: the bundle kinds (nsis, dmg, deb, appimage, rpm).
import fs from 'node:fs';
import path from 'node:path';
import { root } from './sync-shared.mjs';

const bundle = path.join(root, 'target', 'release', 'bundle');
const kinds = process.argv.slice(2);
const extensions = { nsis: ['.exe'], dmg: ['.dmg'], deb: ['.deb'], appimage: ['.AppImage'], rpm: ['.rpm'], msi: ['.msi'] };
let copied = 0;
for (const kind of kinds) {
  const dir = path.join(bundle, kind);
  if (!fs.existsSync(dir)) { console.error(`[installer] no ${kind} bundle in ${dir}`); process.exitCode = 1; continue; }
  for (const name of fs.readdirSync(dir)) {
    if (!(extensions[kind] ?? []).some((ext) => name.endsWith(ext))) continue;
    fs.copyFileSync(path.join(dir, name), path.join(root, name));
    const size = (fs.statSync(path.join(root, name)).size / 1048576).toFixed(1);
    console.log(`[installer] ${name} (${size} MB) → ${root}`);
    copied += 1;
  }
}
if (!copied) { console.error('[installer] nothing copied'); process.exitCode = 1; }
