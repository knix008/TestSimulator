// npm start — `tauri dev` on a dev server port nobody else uses.
// The port is picked here: the first one from 1496 up that is free on BOTH 127.0.0.1 and ::1
// (another project's Vite may listen on IPv6 only). It goes to Vite (MYSVGEDITOR_PORT) and to
// tauri dev (its devUrl and beforeDevCommand are overridden on the command line), so the app
// always loads its own page, never another program's.
//   npm start                 the desktop app with live reload
//   npm start -- --release    (any other tauri dev options pass through)
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 1496;

/** True when nothing answers on host:port and the port can be bound there. */
function free(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(400);
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    const tryBind = () => {
      socket.destroy();
      const server = net.createServer();
      server.once('error', (error) => resolve(error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT'));
      server.listen({ host, port, exclusive: true }, () => server.close(() => resolve(true)));
    };
    socket.once('timeout', tryBind);
    socket.once('error', tryBind);
  });
}

export async function freePort(base = BASE) {
  for (let port = base; port < base + 200; port += 1) {
    if ((await free('127.0.0.1', port)) && (await free('::1', port))) return port;
  }
  throw new Error(`No free port in ${base}–${base + 199}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = await freePort();
  console.log(`MySVGEditor dev server: http://127.0.0.1:${port}`);
  // This workspace's terminals may carry ELECTRON_RUN_AS_NODE; it must not reach the app.
  const env = { ...process.env, MYSVGEDITOR_PORT: String(port) };
  delete env.ELECTRON_RUN_AS_NODE;
  const config = JSON.stringify({ build: { devUrl: `http://127.0.0.1:${port}`, beforeDevCommand: 'npm run dev' } });
  const child = spawn(process.execPath, [path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'dev', '--config', config, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env });
  child.on('exit', (code) => process.exit(code ?? 0));
}
