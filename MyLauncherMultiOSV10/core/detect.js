// Finding the programs in a repository and deciding how to build them.
//
// discoverProjects(entries) works on the file list of the GitHub tree (no
// download): a folder is a project when it holds a marker file (Tauri's
// src-tauri/tauri.conf.json, package.json, *.sln / *.csproj, Cargo.toml,
// go.mod, CMakeLists.txt, pyproject.toml). The top-most marked folder wins, so
// a project's own sub-packages are not listed again. A new folder pushed to
// the repository therefore shows up at the next scan by itself.
//
// describe(project, files) reads the marker files' text (fetched raw) for the
// name, version, identifier and whether the program runs on this OS.
//
// recipe(app, os) is the build: the commands, the tools they need, and where
// the installer / program appears afterwards.
'use strict';

const crypto = require('crypto');
const path = require('path');

const MAX_DEPTH = 3;
const SKIP_DIR = /(^|\/)(node_modules|\.git|\.github|\.vscode|dist|build|out|target|bin|obj|vendor|third_party|third-party|external|examples?|samples?|tests?|__tests__|docs?|doc-src|fixtures|templates?|sidecar|\.venv|venv|site-packages|packages\/[^/]+\/node_modules)(\/|$)/i;

const KIND_ORDER = ['tauri', 'electron', 'npm', 'dotnet', 'rust', 'go', 'cmake', 'python', 'node'];

const KIND_LABEL = {
  tauri: 'Tauri', electron: 'Electron', npm: 'npm scripts', dotnet: '.NET', rust: 'Rust', go: 'Go', cmake: 'CMake', python: 'Python', node: 'Node.js', custom: 'Custom',
};

/** Which marker a file path is, or null. */
function markerOf(p) {
  const base = p.split('/').pop();
  if (/(^|\/)src-tauri\/(tauri\.conf\.json5?|Tauri\.toml)$/.test(p)) return { kind: 'tauri', dir: path.posix.dirname(path.posix.dirname(p)) };
  if (base === 'package.json') return { kind: 'node', dir: path.posix.dirname(p) };
  if (/\.sln$/i.test(base) || /\.slnx$/i.test(base)) return { kind: 'dotnet', dir: path.posix.dirname(p), sln: p };
  if (/\.(cs|fs|vb)proj$/i.test(base)) return { kind: 'dotnet', dir: path.posix.dirname(p), proj: p };
  if (base === 'Cargo.toml') return { kind: 'rust', dir: path.posix.dirname(p) };
  if (base === 'go.mod') return { kind: 'go', dir: path.posix.dirname(p) };
  if (base === 'CMakeLists.txt') return { kind: 'cmake', dir: path.posix.dirname(p) };
  if (base === 'pyproject.toml') return { kind: 'python', dir: path.posix.dirname(p) };
  return null;
}

function depthOf(dir) { return dir === '.' || dir === '' ? 0 : dir.split('/').length; }
function normDir(dir) { return dir === '.' ? '' : dir; }

const ICONS = [
  'assets/icon.svg', 'public/icon.svg', 'src-tauri/icons/128x128.png', 'src-tauri/icons/icon.png', 'build/icons/png/128x128.png',
  'assets/icon.png', 'build/icon.png', 'icon.png', 'icon.svg', 'resources/icon.png', 'Resources/icon.png', 'src/assets/icon.png', 'app.ico', 'icon.ico', 'Assets/icon.ico', 'assets/icon.ico',
];

// What lies in a project folder without being part of the program: its documents, tutorial videos, tests and
// their results. A commit that only touches these is no update of the program.
const BESIDE_DIR = /^(docs?|tests?|__tests__|e2e|specs?|test-results|coverage|screenshots?|\.github|\.vscode|\.idea)$/i;
const BESIDE_FILE = /(\.(md|markdown|mp4|webm|mov|log)|^\.(gitignore|gitattributes|editorconfig|prettierrc.*|eslintrc.*)|^test\.(cmd|sh|ps1|bat))$/i;

/** The parts of a project folder that make the program, and one hash over them: { parts: [names], codeSha }. */
function programParts(list) {
  let own = list.filter((c) => !(c.dir ? BESIDE_DIR : BESIDE_FILE).test(c.name));
  if (!own.length) own = list;
  own.sort((a, b) => (a.dir === b.dir ? (a.name < b.name ? -1 : 1) : a.dir ? -1 : 1));
  return { parts: own.map((c) => c.name), codeSha: crypto.createHash('sha1').update(own.map((c) => `${c.name} ${c.sha}`).join('\n')).digest('hex') };
}

/**
 * entries: GitHub tree entries [{ path, type, sha }]. Returns
 * [{ path, kind, markers: { pkg, tauriConf, sln, projs[], cargo, gomod, cmake, pyproject }, treeSha, icon, files:Set }].
 */
function discoverProjects(entries) {
  const blobs = entries.filter((e) => e.type === 'blob');
  const trees = new Map(entries.filter((e) => e.type === 'tree').map((e) => [e.path, e.sha]));
  const byDir = new Map();
  for (const e of blobs) {
    if (SKIP_DIR.test(e.path) && !/(^|\/)src-tauri\//.test(e.path)) continue;
    const m = markerOf(e.path);
    if (!m) continue;
    const dir = normDir(m.dir);
    if (depthOf(dir) > MAX_DEPTH) continue;
    if (SKIP_DIR.test(dir + '/')) continue;
    const rec = byDir.get(dir) || { path: dir, kinds: new Set(), markers: { projs: [] } };
    rec.kinds.add(m.kind);
    if (m.kind === 'tauri') rec.markers.tauriConf = e.path;
    else if (m.kind === 'node') rec.markers.pkg = e.path;
    else if (m.sln) rec.markers.sln = rec.markers.sln || e.path;
    else if (m.proj) rec.markers.projs.push(e.path);
    else if (m.kind === 'rust') rec.markers.cargo = e.path;
    else if (m.kind === 'go') rec.markers.gomod = e.path;
    else if (m.kind === 'cmake') rec.markers.cmake = e.path;
    else if (m.kind === 'python') rec.markers.pyproject = e.path;
    rec.markers[`${m.kind}Sha`] = rec.markers[`${m.kind}Sha`] || e.sha;
    byDir.set(dir, rec);
  }
  // The top-most folder wins: anything inside a project is part of it. The repository root is a project when it
  // holds a program of its own (Tauri, a solution, Cargo, Go, CMake …) or when nothing else was found; a root with
  // only a package.json next to other projects is the tooling of a monorepo and is left out.
  const dirs = [...byDir.keys()].sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b));
  const chosen = [];
  const root = byDir.get('');
  const rootStrong = !!root && [...root.kinds].some((k) => k !== 'node');
  const others = dirs.some((d) => d !== '' && d !== 'src-tauri' && !d.startsWith('src-tauri/'));
  for (const dir of dirs) {
    if (dir === '' && !rootStrong && others) continue;
    if (chosen.includes('')) break;   // the root program owns the whole repository
    if (chosen.some((c) => c !== '' && (dir === c || dir.startsWith(c + '/')))) {
      // A .sln folder's projects (or a Tauri app's src-tauri/Cargo.toml) fold into the parent.
      const parent = chosen.find((c) => dir.startsWith(c + '/'));
      const rec = byDir.get(parent);
      const inner = byDir.get(dir);
      if (rec && inner) {
        if (inner.markers.projs.length && rec.kinds.has('dotnet')) rec.markers.projs.push(...inner.markers.projs);
        if (inner.markers.tauriConf && !rec.markers.tauriConf && dir === `${parent}/src-tauri`) rec.markers.tauriConf = inner.markers.tauriConf;
      }
      continue;
    }
    chosen.push(dir);
  }
  const children = new Map();   // folder → what lies directly in it
  for (const e of entries) {
    const at = e.path.lastIndexOf('/');
    const dir = at < 0 ? '' : e.path.slice(0, at);
    if (!children.has(dir)) children.set(dir, []);
    children.get(dir).push({ name: e.path.slice(at + 1), dir: e.type === 'tree', sha: e.sha });
  }
  const files = new Set(blobs.map((e) => e.path));
  const blobSha = new Map(blobs.map((e) => [e.path, e.sha]));
  return chosen.map((dir) => {
    const rec = byDir.get(dir);
    const kind = KIND_ORDER.find((k) => rec.kinds.has(k)) || 'node';
    const pre = dir ? `${dir}/` : '';
    const iconRel = ICONS.find((rel) => files.has(pre + rel));
    const has = (rel) => files.has(pre + rel);
    return {
      path: dir,
      kind,
      markers: rec.markers,
      treeSha: dir ? trees.get(dir) || '' : '',
      ...programParts(children.get(dir) || []),
      icon: iconRel ? { path: pre + iconRel, sha: blobSha.get(pre + iconRel) } : null,
      hasLock: has('package-lock.json'),
      hasYarnLock: has('yarn.lock'),
      hasPnpmLock: has('pnpm-lock.yaml'),
      hasSrcTauriCargo: has('src-tauri/Cargo.toml'),
      specs: [...files].filter((f) => f.startsWith(pre) && /\.spec$/i.test(f) && depthOf(path.posix.dirname(f.slice(pre.length))) === 0).map((f) => f.slice(pre.length)),
    };
  });
}

// ── Metadata ─────────────────────────────────────────────

function safeJson(text) {
  try { return JSON.parse(String(text).replace(/^﻿/, '')); } catch { return null; }
}

function xmlTag(text, tag) {
  const m = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i').exec(String(text || ''));
  const v = m ? m[1].trim() : '';
  return v.includes('$(') ? '' : v;   // an MSBuild property ($(Product)) is not a value
}

function tomlValue(text, section, key) {
  const lines = String(text || '').split(/\r?\n/);
  let inSec = !section;
  for (const l of lines) {
    const s = /^\s*\[([^\]]+)\]/.exec(l);
    if (s) { inSec = s[1].trim() === section; continue; }
    if (!inSec) continue;
    const m = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`).exec(l);
    if (m) return m[1];
  }
  return '';
}

const DEPS = (pkg) => ({ ...(pkg && pkg.dependencies), ...(pkg && pkg.devDependencies) });

/**
 * Builds the app description from the project and the marker texts
 * (`texts`: { pkg, tauriConf, proj, cargo, gomod, pyproject }).
 */
function describe(project, texts = {}) {
  const dirName = project.path ? project.path.split('/').pop() : '';
  const pkg = texts.pkg ? safeJson(texts.pkg) : null;
  const conf = texts.tauriConf ? safeJson(texts.tauriConf) : null;
  const deps = DEPS(pkg);
  const scripts = (pkg && pkg.scripts) || {};
  let kind = project.kind;
  if (kind === 'node' && pkg) {
    if (deps.electron || deps['electron-builder'] || deps['@electron-forge/cli']) kind = 'electron';
    else if (deps['@tauri-apps/cli'] && project.hasSrcTauriCargo) kind = 'tauri';
    else if (scripts['build:win'] || scripts['build:linux'] || scripts['build:mac'] || scripts.dist) kind = 'npm';
  }
  const out = {
    kind,
    name: dirName || '',
    productName: '',
    version: '',
    identifier: '',
    description: '',
    mainBinary: '',
    os: ['win', 'linux', 'mac'],
    scripts: Object.keys(scripts),
    windowsOnlyReason: '',
    frameworks: [],
    buildable: true,
    note: '',
  };
  if (pkg) {
    out.productName = pkg.productName || (pkg.build && pkg.build.productName) || '';
    out.version = pkg.version || '';
    out.description = pkg.description || '';
    if (!out.name) out.name = pkg.name || '';
  }
  if (kind === 'tauri' && conf) {
    const pkgSec = conf.package || {};
    out.productName = conf.productName || pkgSec.productName || out.productName;
    out.version = conf.version && !/\.json$/.test(conf.version) ? conf.version : (pkgSec.version || out.version);
    out.identifier = conf.identifier || (conf.tauri && conf.tauri.bundle && conf.tauri.bundle.identifier) || '';
    out.mainBinary = conf.mainBinaryName || '';
    if (!out.description) out.description = (conf.bundle && (conf.bundle.shortDescription || conf.bundle.longDescription)) || '';
  }
  if (kind === 'electron' && pkg) {
    out.identifier = (pkg.build && pkg.build.appId) || '';
  }
  if (kind === 'dotnet') {
    const proj = texts.proj || '';
    out.productName = xmlTag(proj, 'Product') || xmlTag(proj, 'AssemblyName') || out.productName;
    out.version = xmlTag(proj, 'Version') || xmlTag(proj, 'AssemblyVersion') || out.version;
    out.mainBinary = xmlTag(proj, 'AssemblyName') || '';
    const tfm = xmlTag(proj, 'TargetFramework') || xmlTag(proj, 'TargetFrameworks').split(';')[0];
    out.frameworks = tfm ? [tfm] : [];
    const winOnly = /<UseWindowsForms>\s*true/i.test(proj) || /<UseWPF>\s*true/i.test(proj) || /-windows/i.test(tfm) || /^net4\d/i.test(tfm) || /^v4\./i.test(xmlTag(proj, 'TargetFrameworkVersion'));
    if (winOnly) { out.os = ['win']; out.windowsOnlyReason = /WPF/i.test(proj) ? 'WPF' : 'Windows Forms'; }
    const outputType = xmlTag(proj, 'OutputType');
    if (outputType && !/exe/i.test(outputType)) { out.buildable = false; out.note = `OutputType ${outputType}`; }
    if (!proj) out.note = out.note || 'project file not read';
  }
  if (kind === 'rust' && texts.cargo) {
    out.name = tomlValue(texts.cargo, 'package', 'name') || out.name;
    out.version = tomlValue(texts.cargo, 'package', 'version') || out.version;
    if (/^\s*\[workspace\]/m.test(texts.cargo) && !/^\s*\[package\]/m.test(texts.cargo)) out.note = 'Cargo workspace';
  }
  if (kind === 'python' && texts.pyproject) {
    out.name = tomlValue(texts.pyproject, 'project', 'name') || tomlValue(texts.pyproject, 'tool.poetry', 'name') || out.name;
    out.version = tomlValue(texts.pyproject, 'project', 'version') || tomlValue(texts.pyproject, 'tool.poetry', 'version') || out.version;
    if (!project.specs || !project.specs.length) out.note = 'PyInstaller spec not found — a custom build command is needed';
  }
  if (kind === 'node' && pkg) {
    out.buildable = false;
    out.note = 'No desktop packaging found (Electron, Tauri or build:<os> scripts) — set a custom build command';
  }
  out.displayName = out.productName || out.name || dirName || 'app';
  return out;
}

// ── Build recipes ────────────────────────────────────────

const TAURI_BUNDLES = { win: 'nsis', linux: 'deb,appimage', mac: 'app,dmg' };
const INSTALLER_EXT = { win: /\.(exe|msi)$/i, linux: /\.(deb|rpm|AppImage)$/i, mac: /\.(dmg|pkg)$/i };

function npmInstall(project) {
  if (project.hasPnpmLock) return { cmd: 'npx', args: ['--yes', 'pnpm', 'install', '--frozen-lockfile'], label: 'pnpm install' };
  if (project.hasYarnLock) return { cmd: 'npx', args: ['--yes', 'yarn', 'install', '--frozen-lockfile'], label: 'yarn install' };
  return project.hasLock ? { cmd: 'npm', args: ['ci', '--no-audit', '--no-fund'], label: 'npm ci' } : { cmd: 'npm', args: ['install', '--no-audit', '--no-fund'], label: 'npm install' };
}

/**
 * steps: [{ cmd, args, shell, label }] run in the project folder.
 * tools: ids from core/tools.js. output: { type: 'installer'|'portable', search: [dirs], pattern }.
 */
function recipe(app, osKey) {
  const meta = app.meta || {};
  const project = app.project || {};
  const scripts = new Set(meta.scripts || []);
  const custom = app.settings && app.settings.buildCommand && app.settings.buildCommand.trim();
  const artifactGlob = (app.settings && app.settings.artifact) || '';
  if (custom) {
    return {
      kind: 'custom',
      steps: [{ cmd: custom, args: [], shell: true, label: custom }],
      tools: guessTools(meta.kind, osKey),
      output: { type: artifactGlob && !INSTALLER_EXT[osKey].test(artifactGlob) ? 'portable' : 'auto', search: ['.', 'dist', 'release', 'out', 'build', 'bin', 'src-tauri/target/release/bundle'], pattern: artifactGlob },
    };
  }
  const osScript = `build:${osKey}`;
  switch (meta.kind) {
    case 'tauri': {
      const steps = [npmInstall(project)];
      if (scripts.has(osScript)) steps.push({ cmd: 'npm', args: ['run', osScript], label: `npm run ${osScript}` });
      else steps.push({ cmd: 'npx', args: ['--no-install', 'tauri', 'build', '--bundles', TAURI_BUNDLES[osKey]], label: 'tauri build' });
      return { kind: 'tauri', steps, tools: guessTools('tauri', osKey), output: { type: 'installer', search: ['src-tauri/target/release/bundle', '.'], pattern: artifactGlob } };
    }
    case 'electron': {
      const steps = [npmInstall(project)];
      const target = { win: ['--win', 'nsis'], linux: ['--linux', 'AppImage', 'deb'], mac: ['--mac', 'dmg'] }[osKey];
      if (scripts.has(osScript)) steps.push({ cmd: 'npm', args: ['run', osScript], label: `npm run ${osScript}` });
      else if (scripts.has('dist')) steps.push({ cmd: 'npm', args: ['run', 'dist'], label: 'npm run dist' });
      else {
        if (scripts.has('build')) steps.push({ cmd: 'npm', args: ['run', 'build'], label: 'npm run build' });
        steps.push({ cmd: 'npx', args: ['--yes', 'electron-builder', ...target, '--publish', 'never'], label: 'electron-builder' });
      }
      return { kind: 'electron', steps, tools: guessTools('electron', osKey), output: { type: 'installer', search: ['release', 'dist', 'out', '.'], pattern: artifactGlob } };
    }
    case 'npm': {
      const script = scripts.has(osScript) ? osScript : 'dist';
      return { kind: 'npm', steps: [npmInstall(project), { cmd: 'npm', args: ['run', script], label: `npm run ${script}` }], tools: guessTools('npm', osKey), output: { type: 'installer', search: ['.', 'release', 'dist', 'out', 'build', 'src-tauri/target/release/bundle'], pattern: artifactGlob } };
    }
    case 'dotnet': {
      const target = project.markers && (project.markers.projs || []).length === 1 ? rel(project, project.markers.projs[0]) : (project.markers && project.markers.sln ? rel(project, project.markers.sln) : '');
      const args = ['publish'];
      if (target && /proj$/i.test(target)) args.push(target);
      else if (project.markers && project.markers.projs && project.markers.projs.length) args.push(rel(project, pickMainProj(project, meta)));
      args.push('-c', 'Release', '-o', '.mylauncher-out', '--nologo');
      return { kind: 'dotnet', steps: [{ cmd: 'dotnet', args, label: 'dotnet publish' }], tools: guessTools('dotnet', osKey), output: { type: 'portable', search: ['.mylauncher-out'], pattern: artifactGlob, main: meta.mainBinary } };
    }
    case 'rust':
      return { kind: 'rust', steps: [{ cmd: 'cargo', args: ['build', '--release'], label: 'cargo build --release' }], tools: guessTools('rust', osKey), output: { type: 'portable', search: ['target/release'], pattern: artifactGlob, main: meta.name, binariesOnly: true } };
    case 'go':
      // -o <dir>/ with ./... writes every main package of the module (the root one or cmd/<name>) into the folder.
      return { kind: 'go', steps: [{ cmd: 'go', args: ['build', '-o', '.mylauncher-out/', './...'], label: 'go build -o .mylauncher-out/ ./...' }], tools: guessTools('go', osKey), output: { type: 'portable', search: ['.mylauncher-out'], pattern: artifactGlob, main: meta.name } };
    case 'cmake':
      return {
        kind: 'cmake',
        steps: [
          { cmd: 'cmake', args: ['-S', '.', '-B', '.mylauncher-build', '-DCMAKE_BUILD_TYPE=Release'], label: 'cmake configure' },
          { cmd: 'cmake', args: ['--build', '.mylauncher-build', '--config', 'Release', '--parallel'], label: 'cmake build' },
        ],
        tools: guessTools('cmake', osKey),
        output: { type: 'portable', search: ['.mylauncher-build/Release', '.mylauncher-build'], pattern: artifactGlob, binariesOnly: true },
      };
    case 'python': {
      const spec = (project.specs || [])[0];
      if (!spec) return null;
      return { kind: 'python', steps: [{ cmd: 'python', args: ['-m', 'pip', 'install', '--user', 'pyinstaller'], label: 'pip install pyinstaller' }, { cmd: 'python', args: ['-m', 'PyInstaller', '--noconfirm', spec], label: `pyinstaller ${spec}` }], tools: guessTools('python', osKey), output: { type: 'portable', search: ['dist'], pattern: artifactGlob } };
    }
    default:
      return null;
  }
}

function rel(project, p) { return project.path ? p.slice(project.path.length + 1) : p; }

function pickMainProj(project, meta) {
  const projs = project.markers.projs || [];
  const named = projs.find((p) => meta.mainBinary && p.toLowerCase().includes(meta.mainBinary.toLowerCase()));
  return named || projs.find((p) => !/test|setup|installer|sample/i.test(p)) || projs[0];
}

/** The tools a kind of build needs on this OS (ids of core/tools.js). */
function guessTools(kind, osKey) {
  const t = ['git'];
  if (['tauri', 'electron', 'npm', 'node'].includes(kind)) t.push('node');
  if (kind === 'tauri') {
    t.push('rust');
    if (osKey === 'win') t.push('msvc', 'webview2');
    if (osKey === 'linux') t.push('linux-deps');
    if (osKey === 'mac') t.push('xcode');
  }
  if (kind === 'rust') { t.push('rust'); if (osKey === 'win') t.push('msvc'); if (osKey === 'mac') t.push('xcode'); }
  if (kind === 'dotnet') t.push('dotnet');
  if (kind === 'go') t.push('go');
  if (kind === 'cmake') { t.push('cmake'); if (osKey === 'win') t.push('msvc'); if (osKey === 'mac') t.push('xcode'); if (osKey === 'linux') t.push('build-essential'); }
  if (kind === 'python') t.push('python');
  return [...new Set(t)];
}

module.exports = { discoverProjects, describe, recipe, guessTools, markerOf, tomlValue, xmlTag, KIND_LABEL, INSTALLER_EXT, TAURI_BUNDLES, SKIP_DIR };
