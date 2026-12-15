// npm start: the desktop app with the development server on a port nobody else uses. A reload (F5)
// shows every edit of the page; Rust edits rebuild the app (tauri dev watches src-tauri/).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { at, main, NAME, root, tauriCli } from './lib.mjs';
import { startServer } from './serve.mjs';

main(import.meta.url, async () => {
  if (!fs.existsSync(tauriCli())) throw new Error('Run "npm install" first.');
  const server = await startServer({ port: 1450 });
  console.log(`${NAME} development server: ${server.url}`);
  // The address goes to tauri dev in a file (no quoting troubles on any shell).
  const config = at('src-tauri', 'target', 'dev-config.json');
  fs.mkdirSync(at('src-tauri', 'target'), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ build: { devUrl: server.url.replace(/\/$/, ''), beforeDevCommand: '' } }));
  const env = { ...process.env, MYVIDEOEDITOR_MULTI: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(process.execPath, [tauriCli(), 'dev', '--config', config, ...process.argv.slice(2)], { cwd: root, stdio: 'inherit', env });
  child.on('exit', (code) => process.exit(code ?? 0));
});
