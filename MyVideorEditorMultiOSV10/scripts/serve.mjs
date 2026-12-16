// npm run web / serve / preview: the web app on http://127.0.0.1:1450 — the sources as they are (reload
// shows every edit), or with --dist the built dist/. Answers byte ranges (seeking in video).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { at, buildInfo, freePort, main, NAME, root } from './lib.mjs';
import { buildPage } from './web.mjs';

const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', ico: 'image/x-icon', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  avi: 'video/x-msvideo', mkv: 'video/x-matroska', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', wasm: 'application/wasm', ttf: 'font/ttf', pdf: 'application/pdf', md: 'text/plain; charset=utf-8',
};

const inside = (dir, file) => { const r = path.relative(dir, file); return Boolean(r) && !r.startsWith('..') && !path.isAbsolute(r); };

/** The file of a URL in the source tree (the folders the page may read, nothing else). */
function sourceFile(url) {
  if (url === '/') return at('index.html');
  const open = ['src', 'samples', 'docs', 'doc', 'assets', 'test'];
  const file = path.join(root, url);
  if (!inside(root, file)) return null;
  if (open.includes(url.split('/')[1])) return file;
  const pub = path.join(at('public'), url);
  return inside(at('public'), pub) ? pub : null;
}

/** Starts the server; `dist` serves that folder, otherwise the sources. Resolves { url, port, close }. */
export async function startServer({ port = 1450, dist = null, host = '127.0.0.1' } = {}) {
  const found = await freePort(port);
  const server = http.createServer((request, response) => {
    let url;
    try { url = decodeURIComponent(new URL(request.url, 'http://x').pathname); } catch { response.writeHead(400).end(); return; }
    const headers = { 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    if (!dist && url === '/buildinfo.js') { response.writeHead(200, { ...headers, 'Content-Type': TYPES.js }).end(buildInfo('development')); return; }
    const file = dist ? path.join(dist, url === '/' ? 'index.html' : url) : sourceFile(url);
    if (!file || (dist && !inside(dist, file))) { response.writeHead(404).end('not found'); return; }
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) { response.writeHead(404).end('not found'); return; }
      headers['Content-Type'] = TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
      let from = 0;
      let to = stat.size - 1;
      if (range && (range[1] || range[2])) {
        from = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
        if (range[1] && range[2]) to = Math.min(to, Number(range[2]));
        if (from > to) { response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
        headers['Content-Range'] = `bytes ${from}-${to}/${stat.size}`;
      }
      headers['Content-Length'] = Math.max(0, to - from + 1);
      response.writeHead(range ? 206 : 200, headers);
      if (request.method === 'HEAD' || !stat.size) { response.end(); return; }
      const stream = fs.createReadStream(file, { start: from, end: to });
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(found, host, resolve); });
  return { url: `http://127.0.0.1:${found}/`, port: found, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }) };
}

main(import.meta.url, async () => {
  const dist = process.argv.includes('--dist');
  if (dist) buildPage();
  const server = await startServer({ dist: dist ? at('dist') : null, host: process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1' });
  console.log(`${NAME} on ${server.url}  (Ctrl+C stops)`);
  if (process.argv.includes('--open')) {
    const [program, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', server.url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [server.url]];
    spawn(program, args, { stdio: 'ignore', detached: true }).unref();
  }
});
