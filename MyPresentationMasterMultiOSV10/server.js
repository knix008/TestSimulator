// MySpeechMaster web build: a small static server for src/ (no dependencies).
//   node server.js [port]      → http://127.0.0.1:5280/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, process.env.MSM_WEB_ROOT || 'src');
// the icons, dictionaries and other assets live at the project root (/assets), not under src/
const ASSETS = fs.existsSync(path.join(ROOT, 'assets')) ? path.join(ROOT, 'assets') : path.join(HERE, 'assets');
// the sample presentations too (/samples: index.json, *.spch, thumbs/)
const SAMPLES = fs.existsSync(path.join(ROOT, 'samples')) ? path.join(ROOT, 'samples') : path.join(HERE, 'samples');
const MOUNTS = [['/assets/', ASSETS], ['/samples/', SAMPLES]];
const PORT = Number(process.argv[2] || process.env.PORT || 5280);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.spch': 'application/x-myspeech', '.md': 'text/markdown; charset=utf-8', '.webm': 'video/webm', '.mp4': 'video/mp4' };

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const mount = MOUNTS.find(([prefix]) => p.startsWith(prefix));
  const base = mount ? mount[1] : ROOT;
  const file = path.normalize(path.join(base, mount ? p.slice(mount[0].length - 1) : p));
  if (!file.startsWith(base)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`MySpeechMaster (web) → http://127.0.0.1:${PORT}/`));
