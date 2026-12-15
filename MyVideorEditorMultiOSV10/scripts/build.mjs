// npm run build:win | build:mac | build:linux | build:web | build:all: the installers, made by the Tauri
// bundler, collected in release/ under fixed names and copied to the project folder.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { at, hostOs, main, NAME, root, size, tauri, version } from './lib.mjs';
import { buildPage } from './web.mjs';
import { buildDocs } from './docs.mjs';
import { zipFolder } from './zip.mjs';

const BUNDLES = { win: 'nsis', mac: 'app,dmg', linux: 'deb,rpm,appimage' };
const OS_NAME = { win: 'Windows', mac: 'macOS', linux: 'Linux' };

/** Stops copies started from this project's target folder (they lock the exe); an installed app keeps running. */
function stopCopiesHere() {
  if (process.platform !== 'win32') return;
  const folder = at('src-tauri', 'target', 'release').replace(/'/g, "''");
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Get-Process -Name '${NAME}' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith('${folder}', 'OrdinalIgnoreCase') } | Stop-Process -Force`], { stdio: 'ignore' });
}

/** One version everywhere: Cargo.toml follows package.json. */
export function syncVersion() {
  const file = at('src-tauri', 'Cargo.toml');
  const text = fs.readFileSync(file, 'utf8');
  const next = text.replace(/^version = "[^"]+"/m, `version = "${version()}"`);
  if (next !== text) fs.writeFileSync(file, next);
}

/** The page must be inside the program (dist/ rebuilt during the compile would leave it out). */
function checkEmbedded() {
  const binary = at('src-tauri', 'target', 'release', process.platform === 'win32' ? `${NAME}.exe` : NAME);
  const bytes = fs.readFileSync(binary);
  const missing = ['/index.html', '/buildinfo.js', '/src/main.js', '/src/app.js', '/src/tools/index.js', '/src/styles.css', '/docs/UsersGuide.html'].filter((f) => !bytes.includes(f));
  if (missing.length) throw new Error(`the program has no page inside (missing ${missing.join(', ')}): build again`);
}

function collect(since) {
  const bundle = at('src-tauri', 'target', 'release', 'bundle');
  const found = [];
  for (const kind of fs.readdirSync(bundle)) {
    const dir = path.join(bundle, kind);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const name of fs.readdirSync(dir)) {
      const ext = path.extname(name).slice(1);
      const file = path.join(dir, name);
      if (!name.includes(version()) || !['exe', 'dmg', 'deb', 'rpm', 'AppImage'].includes(ext) || fs.statSync(file).mtimeMs < since) continue;
      const arch = /aarch64|arm64/.test(name) ? 'arm64' : 'x64';
      const target = ext === 'exe' ? `${NAME}-Setup-${version()}.exe` : `${NAME}-${version()}-${arch}.${ext}`;
      for (const to of [at('release', target), path.join(root, target)]) fs.copyFileSync(file, to);
      found.push(target);
    }
  }
  if (!found.length) throw new Error('no installer was made: see the Tauri output above');
  console.log('\nInstallers (release/ and the project folder):');
  for (const name of found) console.log(`  ${name}  ${size(fs.statSync(at('release', name)).size)}`);
}

main(import.meta.url, () => {
  const target = process.argv[2] ?? hostOs();
  const wanted = target === 'all' ? [hostOs(), 'web'] : [target];
  for (const t of wanted) {
    if (t !== 'web' && !BUNDLES[t]) throw new Error(`unknown target ${t} (win | mac | linux | web | all)`);
    if (t !== 'web' && t !== hostOs()) throw new Error(`${OS_NAME[t]} installers are built on ${OS_NAME[t]} (Tauri does not cross-build)`);
  }
  fs.mkdirSync(at('release'), { recursive: true });
  syncVersion();
  buildDocs({ quiet: true });
  for (const t of wanted) {
    if (t === 'web') {
      buildPage();
      const name = `${NAME}-Web-${version()}.zip`;
      zipFolder(at('dist'), at('release', name));
      fs.copyFileSync(at('release', name), at(name));
      console.log(`\nWeb app: ${name}  ${size(fs.statSync(at(name)).size)} (release/ and the project folder) — unzip it onto any web server.`);
      continue;
    }
    stopCopiesHere();
    const since = Date.now() - 1000;
    tauri(['build', '--bundles', BUNDLES[t]]);
    checkEmbedded();
    collect(since);
  }
});
