// Web build: copies the page (src/) and the root assets/ and samples/ folders into dist-web/, ready to put on
// any static web server (the same files the desktop app embeds).
//   node scripts/build-web.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-web');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'src'), out, { recursive: true });
fs.cpSync(path.join(root, 'assets'), path.join(out, 'assets'), { recursive: true });
fs.cpSync(path.join(root, 'samples'), path.join(out, 'samples'), { recursive: true });   // the sample presentations (index.json, .spch, thumbs)

let files = 0, bytes = 0;
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { files++; bytes += fs.statSync(f).size; } } };
walk(out);
console.log(`[build-web] ${files} files, ${(bytes / 1048576).toFixed(1)} MB → ${path.relative(root, out)}/`);
