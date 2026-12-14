// Builds the pages the executable embeds (npm run build:web; build:win / build:mac / build:linux run it first):
//   1. the shared files (scripts/sync-shared.mjs)
//   2. MyDocs:         apps/docs/dist        (cargo xtask web: the sources as they are + the core as WebAssembly)
//   3. MyChartMaster:  apps/chart/dist       (vite) and apps/chart/docs (the HTML documents the program opens)
//   4. MySpeechMaster: its help pages (scripts/sync-docs.mjs); the pages themselves are src/ as they are
//   5. MyDiagram:      apps/diagram/dist     (vite)
//   6. the start screen: launcher/ as it is (no build)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { root, syncShared } from './sync-shared.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(title, command, args, cwd) {
  const started = Date.now();
  console.log(`\n[build] ${title}`);
  const result = spawnSync(command, args, { cwd: path.join(root, cwd), stdio: 'inherit', shell: process.platform === 'win32' && command.endsWith('.cmd') });
  if (result.status !== 0) {
    console.error(`[build] ${title} failed (exit ${result.status ?? result.error?.message})`);
    process.exit(result.status || 1);
  }
  console.log(`[build] ${title} — ${((Date.now() - started) / 1000).toFixed(1)} s`);
}

syncShared();
for (const [name, dir] of [['MyChartMaster', 'apps/chart'], ['MyDiagram', 'apps/diagram']]) {
  if (!fs.existsSync(path.join(root, dir, 'node_modules'))) run(`${name} packages`, npm, ['ci', '--no-audit', '--no-fund'], dir);
}
run('MyOfficeWorks guide', process.execPath, ['scripts/build-guide.mjs'], '.');
run('Documents pages', 'cargo', ['xtask', 'web'], 'apps/docs');
run('Charts guide', process.execPath, ['scripts/build-docs.mjs'], 'apps/chart');
run('Charts pages', process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], 'apps/chart');
run('Presentations help pages', process.execPath, ['scripts/sync-docs.mjs'], 'apps/speech');
run('Diagrams guide', process.execPath, ['scripts/build-docs.mjs'], 'apps/diagram');
run('Diagrams pages', process.execPath, [path.join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'], 'apps/diagram');
console.log('\n[build] the pages are ready');
