// Development launcher. Ports are picked free on both IPv4 and IPv6, so another
// program's server is never what the window shows.
//
//   node scripts/dev.mjs desktop   `npm start`: Vite on a free port + `tauri dev` pointed at it
//                                  (the shell starts the Node service from host/desktop.js)
//   node scripts/dev.mjs web       `npm run dev`: the API server (server/server.js) + Vite proxying /api to it
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] === 'web' ? 'web' : 'desktop';
const children = [];
const bin = (...p) => path.join(root, 'node_modules', ...p);

function run(cmd, args, env = {}) {
  const e = { ...process.env, ...env };
  delete e.ELECTRON_RUN_AS_NODE;
  const child = spawn(cmd, args, { cwd: root, stdio: 'inherit', env: e });
  children.push(child);
  child.on('exit', (code) => { if (!child.stopped) shutdown(code ?? 0); });
  return child;
}

function shutdown(code) {
  for (const c of children) {
    if (c.stopped || c.exitCode !== null) continue;
    c.stopped = true;
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      else c.kill();
    } catch { /* gone */ }
  }
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const vitePort = await freePort(5280);
const vite = [bin('vite', 'bin', 'vite.js'), '--port', String(vitePort), '--strictPort', '--host', '127.0.0.1'];

if (mode === 'desktop') {
  console.log(`[dev] Vite on http://127.0.0.1:${vitePort}`);
  const config = { build: { devUrl: `http://127.0.0.1:${vitePort}`, beforeDevCommand: '' } };
  run(process.execPath, vite);
  run(process.execPath, [bin('@tauri-apps', 'cli', 'tauri.js'), 'dev', '--config', JSON.stringify(config), ...process.argv.slice(3)]);
} else {
  const apiPort = await freePort(5290);
  console.log(`[dev] API on http://127.0.0.1:${apiPort}, UI on http://127.0.0.1:${vitePort}`);
  run(process.execPath, [path.join(root, 'server', 'server.js'), '--port', String(apiPort), '--no-open']);
  run(process.execPath, [...vite, '--open'], { MLA_API_PORT: String(apiPort) });
}
