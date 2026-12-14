// npm run setup: the packages the build needs (the root's tauri command line, MyChartMaster's and MyDiagram's vite).
// MyDocs and MySpeechMaster need no packages (Rust and plain pages).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { root } from './sync-shared.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
for (const dir of ['.', 'apps/chart', 'apps/diagram']) {
  console.log(`[setup] npm ci in ${dir}`);
  const result = spawnSync(npm, ['ci', '--no-audit', '--no-fund'], { cwd: path.join(root, dir), stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('[setup] done — next: npm run build:debug, npm start');
