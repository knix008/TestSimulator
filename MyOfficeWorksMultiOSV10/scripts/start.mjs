// npm start: builds the pages and the debug program, then runs it (the start screen).
// Arguments go to the program: `npm start -- path\to\file.docx` opens the file in its program.
import { spawnSync, spawn } from 'node:child_process';
import path from 'node:path';
import { root } from './sync-shared.mjs';

const step = (command, args) => {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
};
step(process.execPath, ['scripts/build-web.mjs']);
step('cargo', ['build', '-p', 'myofficeworks']);
const exe = path.join(root, 'target', 'debug', process.platform === 'win32' ? 'myofficeworks.exe' : 'myofficeworks');
const child = spawn(exe, process.argv.slice(2), { cwd: root, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
