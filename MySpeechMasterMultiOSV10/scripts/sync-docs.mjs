// Copies doc/ (user's guide, tutorial, pictures) into src/help/ so the app's help window and
// the installer carry the same documents. Run by npm run start / web / build:*.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'doc');
const to = path.join(root, 'src', 'help');
if (!fs.existsSync(from)) { console.log('[sync-docs] no doc/ folder'); process.exit(0); }
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
let n = 0;
const copy = (a, b) => {
  for (const d of fs.readdirSync(a, { withFileTypes: true })) {
    const s = path.join(a, d.name), t = path.join(b, d.name);
    if (d.isDirectory()) { if (d.name === 'video') continue; fs.mkdirSync(t, { recursive: true }); copy(s, t); }
    else if (/\.(md|png|jpg|jpeg|webp|gif|svg)$/i.test(d.name)) { fs.copyFileSync(s, t); n++; }
  }
};
copy(from, to);
console.log(`[sync-docs] ${n} files → src/help`);
