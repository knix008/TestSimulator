// The build environment. Every tool a build may need is listed here with
//   detect  — the managed copy (MyLauncher's own tools folder) or a system one, and its version
//   install — download and set up a managed copy (portable archives where the vendor offers one),
//             or run the vendor's installer / the system package manager (asks for administrator
//             rights: that is the user's step)
//   reinstall — the same with { reinstall: true }: a managed copy is made anew (the old one comes back when
//             that fails), the system's packages go through the package manager's / vendor's repair
//   env     — the PATH entries and variables a build gets for the managed copy
// The settings window (빌드 도구 tab) shows this list and installs / removes tools; a build asks
// for the tools of its recipe first and installs the missing ones when 자동 설치 is on.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { IS_WIN, IS_MAC, OS_KEY, ARCH, which, runSync, runStream, download, httpJson, isFile, isDir, exists, childEnv, checkCancel, humanSize, dirSize, removeWithProgress } = require('./util');
const { extractAny, extractZip } = require('./archive');

const NODE_ARCH = ARCH === 'arm64' ? 'arm64' : 'x64';

// ── Windows PATH as it is now (an installer may have changed it after this process started) ──

let pathCache = { at: 0, value: '' };
function systemPath() {
  if (!IS_WIN) {
    const extra = [path.join(os.homedir(), '.cargo', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/local/go/bin', path.join(os.homedir(), '.dotnet')];
    return [process.env.PATH || '', ...extra].join(path.delimiter);
  }
  if (Date.now() - pathCache.at < 5000) return pathCache.value;
  const read = (key) => {
    const r = runSync('reg', ['query', key, '/v', 'Path'], { timeout: 5000 });
    const m = /Path\s+REG_(?:EXPAND_)?SZ\s+(.*)$/im.exec(r.stdout);
    return m ? m[1].trim().replace(/%([^%]+)%/g, (_, v) => process.env[v] || `%${v}%`) : '';
  };
  const parts = [process.env.PATH || process.env.Path || '', read('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'), read('HKCU\\Environment'), path.join(os.homedir(), '.cargo', 'bin')];
  const seen = new Set();
  const value = parts.join(';').split(';').filter((p) => { const k = p.trim().toLowerCase(); if (!k || seen.has(k)) return false; seen.add(k); return true; }).join(';');
  pathCache = { at: Date.now(), value };
  return value;
}

function firstLine(s) { return String(s || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || ''; }

function versionOf(exe, args = ['--version'], env) {
  if (!exe) return '';
  const r = runSync(exe, args, { timeout: 15000, env: env || childEnv({}, [], undefined), shell: IS_WIN && /\.(cmd|bat)$/i.test(exe) });
  if (r.code !== 0 && !r.stdout) return '';
  return firstLine(r.stdout || r.stderr);
}

function findIn(dirs, names) {
  for (const d of dirs) for (const n of names) { const p = path.join(d, n); if (isFile(p)) return p; }
  return null;
}

/** Runs an installer that needs administrator rights (UAC prompt on Windows), waiting for it. */
async function runElevated(exe, args, { log, signal }) {
  if (IS_WIN) {
    const list = args.map((a) => `'${String(a).replace(/'/g, "''")}'`).join(',');
    const ps = `$p = Start-Process -FilePath '${exe.replace(/'/g, "''")}' ${args.length ? `-ArgumentList ${list}` : ''} -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
    log(`(administrator) ${exe} ${args.join(' ')}`);
    return runStream('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { onLine: log, signal });
  }
  if (IS_MAC) {
    const cmd = [exe, ...args].map((a) => `'${String(a).replace(/'/g, "'\\''")}'`).join(' ');
    return runStream('osascript', ['-e', `do shell script "${cmd.replace(/"/g, '\\"')}" with administrator privileges`], { onLine: log, signal });
  }
  const sudo = which('pkexec') ? 'pkexec' : 'sudo';
  log(`$ ${sudo} ${exe} ${args.join(' ')}`);
  return runStream(sudo, [exe, ...args], { onLine: log, signal });
}

// install / reinstall arguments of each package manager. `dnf reinstall` refuses packages that are not there,
// so `install` follows it.
const LINUX_PM = {
  'apt-get': { install: (pk) => ['install', '-y', ...pk], reinstall: (pk) => [['install', '--reinstall', '-y', ...pk]] },
  dnf: { install: (pk) => ['install', '-y', ...pk], reinstall: (pk) => [['reinstall', '-y', ...pk], ['install', '-y', ...pk]] },
  pacman: { install: (pk) => ['-S', '--needed', '--noconfirm', ...pk], reinstall: (pk) => [['-S', '--noconfirm', ...pk]] },
  zypper: { install: (pk) => ['--non-interactive', 'install', ...pk], reinstall: (pk) => [['--non-interactive', 'install', '--force', ...pk]] },
};
/** Linux: the system package manager (apt / dnf / pacman / zypper), with a password prompt. */
function linuxPm() {
  if (which('apt-get')) return { pm: 'apt-get', ...LINUX_PM['apt-get'] };
  for (const pm of ['dnf', 'pacman', 'zypper']) if (which(pm)) return { pm, ...LINUX_PM[pm] };
  return null;
}

async function linuxInstall(pkgs, ctx) {
  const pm = linuxPm();
  if (!pm) throw new Error('No supported package manager (apt, dnf, pacman, zypper) was found. Install the packages yourself.');
  const list = pkgs[pm.pm] || pkgs.default || [];
  if (pm.pm === 'apt-get') await runElevated('apt-get', ['update'], ctx).catch(() => {});
  let code = 0;
  for (const args of ctx.reinstall ? pm.reinstall(list) : [pm.install(list)]) code = await runElevated(pm.pm, args, ctx);
  if (code !== 0) throw new Error(`${pm.pm} failed (exit ${code})`);
}

async function githubLatestAsset(repo, match, token) {
  const headers = { accept: 'application/vnd.github+json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const rel = await httpJson(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
  const asset = (rel.assets || []).find((a) => match.test(a.name));
  if (!asset) throw new Error(`No ${match} asset in the latest ${repo} release`);
  return { url: asset.browser_download_url, name: asset.name, version: String(rel.tag_name || '').replace(/^v/, '') };
}

/**
 * Runs `work` with the folder `dir` out of the way (an installer that only adds to a folder then starts clean).
 * The old folder is deleted when it succeeds and comes back when it fails or is cancelled.
 */
async function replacingDir(dir, work) {
  if (!exists(dir)) return work();
  const old = `${dir}.old`;
  fs.rmSync(old, { recursive: true, force: true });
  try { fs.renameSync(dir, old); } catch (err) { throw new Error(`${dir} is in use. Close the programs that use it and try again. (${err.code || err.message})`); }
  try {
    const r = await work();
    fs.rm(old, { recursive: true, force: true }, () => {});
    return r;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(old, dir);
    throw err;
  }
}

/** Downloads `url` to the tools cache and unpacks it into `dest` (replacing it). */
async function fetchAndExtract(ctx, url, name, dest, opts = {}) {
  const cache = path.join(ctx.toolsDir, '.downloads');
  const file = path.join(cache, name);
  ctx.log(`Downloading ${url}`);
  await download(url, file, { signal: ctx.signal, onProgress: (got, total) => ctx.progress(total ? got / total : 0, `${name} ${humanSize(got)}${total ? ` / ${humanSize(total)}` : ''}`) });
  checkCancel(ctx.signal);
  ctx.log(`Unpacking ${name}`);
  ctx.progress(-1, `Unpacking ${name}`);
  const tmp = `${dest}.new`;
  fs.rmSync(tmp, { recursive: true, force: true });
  await extractAny(file, tmp, opts);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  try { fs.rmSync(file, { force: true }); } catch { /* cache cleanup is optional */ }
}

// ── The tools ────────────────────────────────────────────

function managedDir(ctx, id) { return path.join(ctx.toolsDir, id); }

const TOOLS = [
  {
    id: 'git', label: 'Git', os: ['win', 'linux', 'mac'], portable: IS_WIN,
    hint: { ko: '저장소의 소스를 받습니다 (없으면 압축 파일로 받음).', en: 'Fetches the sources (falls back to a tarball without it).' },
    bins: (ctx) => (IS_WIN ? [path.join(managedDir(ctx, 'git'), 'cmd')] : []),
    managedExe: (ctx) => findIn([path.join(managedDir(ctx, 'git'), 'cmd')], ['git.exe']),
    systemExe: () => which('git', systemPath()),
    version: (exe) => versionOf(exe).replace(/^git version\s*/i, ''),
    async install(ctx) {
      if (IS_WIN) {
        const a = await githubLatestAsset('git-for-windows/git', ARCH === 'arm64' ? /^MinGit-[\d.]+(?:\.windows\.\d+)?-arm64\.zip$/ : /^MinGit-[\d.]+(?:\.windows\.\d+)?-64-bit\.zip$/, ctx.token);
        await fetchAndExtract(ctx, a.url, a.name, managedDir(ctx, 'git'));
        return;
      }
      if (IS_MAC) return xcodeInstall(ctx);
      return linuxInstall({ default: ['git'] }, ctx);
    },
  },
  {
    id: 'node', label: 'Node.js', os: ['win', 'linux', 'mac'], portable: true,
    hint: { ko: 'Tauri · Electron · npm 프로젝트 (LTS).', en: 'Tauri, Electron and npm projects (LTS).' },
    bins: (ctx) => [IS_WIN ? managedDir(ctx, 'node') : path.join(managedDir(ctx, 'node'), 'bin')],
    managedExe: (ctx) => findIn([IS_WIN ? managedDir(ctx, 'node') : path.join(managedDir(ctx, 'node'), 'bin')], [IS_WIN ? 'node.exe' : 'node']),
    systemExe: () => which('node', systemPath()),
    version: (exe) => versionOf(exe).replace(/^v/, ''),
    async install(ctx) {
      const index = await httpJson('https://nodejs.org/dist/index.json');
      const lts = index.find((v) => v.lts);
      const plat = IS_WIN ? 'win' : IS_MAC ? 'darwin' : 'linux';
      const ext = IS_WIN ? 'zip' : 'tar.gz';
      const name = `node-${lts.version}-${plat}-${NODE_ARCH}.${ext}`;
      await fetchAndExtract(ctx, `https://nodejs.org/dist/${lts.version}/${name}`, name, managedDir(ctx, 'node'), { strip: 1 });
    },
  },
  {
    id: 'rust', label: 'Rust (rustup)', os: ['win', 'linux', 'mac'], portable: true, inPlace: true,
    hint: { ko: 'Tauri · Rust 프로젝트 (stable 툴체인).', en: 'Tauri and Rust projects (stable toolchain).' },
    bins: (ctx) => [path.join(managedDir(ctx, 'rust'), 'cargo', 'bin')],
    env: (ctx) => ({ CARGO_HOME: path.join(managedDir(ctx, 'rust'), 'cargo'), RUSTUP_HOME: path.join(managedDir(ctx, 'rust'), 'rustup') }),
    managedExe: (ctx) => findIn([path.join(managedDir(ctx, 'rust'), 'cargo', 'bin')], [IS_WIN ? 'cargo.exe' : 'cargo']),
    systemExe: () => which('cargo', systemPath()),
    version: (exe, ctx, managed) => versionOf(exe, ['--version'], managed ? childEnv(TOOLS_BY_ID.rust.env(ctx)) : undefined).replace(/^cargo\s*/i, ''),
    async install(ctx) {
      const triple = IS_WIN ? `${ARCH === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc` : IS_MAC ? `${ARCH === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin` : `${ARCH === 'arm64' ? 'aarch64' : 'x86_64'}-unknown-linux-gnu`;
      const exeName = IS_WIN ? 'rustup-init.exe' : 'rustup-init';
      const file = path.join(ctx.toolsDir, '.downloads', exeName);
      ctx.log(`Downloading rustup-init (${triple})`);
      await download(`https://static.rust-lang.org/rustup/dist/${triple}/${exeName}`, file, { signal: ctx.signal, onProgress: (g, t) => ctx.progress(t ? g / t : 0, `rustup-init ${humanSize(g)}`) });
      if (!IS_WIN) fs.chmodSync(file, 0o755);
      const env = childEnv(TOOLS_BY_ID.rust.env(ctx));
      ctx.progress(-1, 'rustup: stable toolchain');
      const code = await runStream(file, ['-y', '--no-modify-path', '--profile', 'minimal', '--default-toolchain', 'stable'], { env, onLine: ctx.log, signal: ctx.signal });
      if (code !== 0) throw new Error(`rustup-init failed (exit ${code})`);
    },
  },
  {
    id: 'msvc', label: 'Visual C++ Build Tools', os: ['win'], admin: true,
    hint: { ko: 'Windows 에서 Rust · CMake 컴파일러 (관리자 권한 필요).', en: 'The C/C++ compiler Rust and CMake need on Windows (administrator).' },
    detect() {
      const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
      if (!isFile(vswhere)) return null;
      const r = runSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { timeout: 15000 });
      const p = firstLine(r.stdout);
      if (!p) return null;
      const v = runSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'catalog_productDisplayVersion'], { timeout: 15000 });
      return { path: p, version: firstLine(v.stdout) };
    },
    async install(ctx) {
      const found = ctx.reinstall && TOOLS_BY_ID.msvc.detect();
      const setup = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'setup.exe');
      if (found && isFile(setup)) {
        ctx.progress(-1, 'Visual Studio Installer (repair) — confirm the administrator prompt');
        const code = await runElevated(setup, ['repair', '--installPath', `"${found.path}"`, '--passive', '--norestart'], ctx);
        if (code !== 0 && code !== 3010) throw new Error(`The Visual Studio Installer ended with ${code}`);
        return;
      }
      const file = path.join(ctx.toolsDir, '.downloads', 'vs_BuildTools.exe');
      await download('https://aka.ms/vs/17/release/vs_BuildTools.exe', file, { signal: ctx.signal, onProgress: (g, t) => ctx.progress(t ? g / t : 0, `vs_BuildTools ${humanSize(g)}`) });
      ctx.progress(-1, 'Visual Studio Installer — confirm the administrator prompt');
      const code = await runElevated(file, ['--passive', '--wait', '--norestart', '--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended'], ctx);
      if (code !== 0 && code !== 3010) throw new Error(`Build Tools installer ended with ${code}`);
    },
  },
  {
    id: 'webview2', label: 'WebView2 Runtime', os: ['win'], admin: false,
    hint: { ko: 'Tauri 앱이 화면을 그리는 런타임.', en: 'The runtime Tauri apps draw their window with.' },
    detect() {
      const keys = [
        'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
        'HKCU\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
      ];
      for (const k of keys) {
        const r = runSync('reg', ['query', k, '/v', 'pv'], { timeout: 5000 });
        const m = /pv\s+REG_SZ\s+([\d.]+)/i.exec(r.stdout);
        if (m && m[1] !== '0.0.0.0') return { path: k, version: m[1] };
      }
      return null;
    },
    async install(ctx) {
      const file = path.join(ctx.toolsDir, '.downloads', 'MicrosoftEdgeWebview2Setup.exe');
      await download('https://go.microsoft.com/fwlink/p/?LinkId=2124703', file, { signal: ctx.signal, onProgress: (g, t) => ctx.progress(t ? g / t : 0, `WebView2 ${humanSize(g)}`) });
      const code = await runStream(file, ['/silent', '/install'], { onLine: ctx.log, signal: ctx.signal });
      // Over an installation that is already current the setup ends with an error code and changes nothing.
      if (code !== 0 && ctx.reinstall && TOOLS_BY_ID.webview2.detect()) { ctx.log(`(setup ended with ${code}: the installed runtime is current)`); return; }
      if (code !== 0) throw new Error(`WebView2 setup ended with ${code}`);
    },
  },
  {
    id: 'dotnet', label: '.NET SDK', os: ['win', 'linux', 'mac'], portable: true, inPlace: true,
    hint: { ko: '.NET (C# · WinForms · WPF) 프로젝트.', en: '.NET (C#, WinForms, WPF) projects.' },
    bins: (ctx) => [managedDir(ctx, 'dotnet')],
    env: (ctx) => ({ DOTNET_ROOT: managedDir(ctx, 'dotnet'), DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' }),
    managedExe: (ctx) => findIn([managedDir(ctx, 'dotnet')], [IS_WIN ? 'dotnet.exe' : 'dotnet']),
    systemExe: () => which('dotnet', systemPath()),
    version(exe) {
      const r = runSync(exe, ['--list-sdks'], { timeout: 15000 });
      const sdks = r.stdout.split(/\r?\n/).map((l) => l.split(' ')[0]).filter(Boolean);
      return sdks.length ? sdks.join(', ') : '';
    },
    /** A project targeting net10.0 needs a 10.x SDK. */
    satisfies(version, need) {
      if (!need) return !!version;
      return String(version).split(', ').some((v) => Number(v.split('.')[0]) >= Number(need));
    },
    async install(ctx) {
      const channels = ctx.majors && ctx.majors.length ? ctx.majors.map((m) => `${m}.0`) : [ctx.need ? `${ctx.need}.0` : 'LTS'];
      const dir = managedDir(ctx, 'dotnet');
      const script = path.join(ctx.toolsDir, '.downloads', IS_WIN ? 'dotnet-install.ps1' : 'dotnet-install.sh');
      await download(`https://dot.net/v1/${path.basename(script)}`, script, { signal: ctx.signal });
      for (const channel of channels) {
        checkCancel(ctx.signal);
        ctx.progress(-1, `.NET SDK ${channel}`);
        const code = IS_WIN
          ? await runStream('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Channel', channel, '-InstallDir', dir], { onLine: ctx.log, signal: ctx.signal })
          : await runStream('bash', [script, '--channel', channel, '--install-dir', dir], { onLine: ctx.log, signal: ctx.signal });
        if (code !== 0) throw new Error(`dotnet-install failed (exit ${code})`);
      }
    },
  },
  {
    id: 'go', label: 'Go', os: ['win', 'linux', 'mac'], portable: true,
    hint: { ko: 'Go 프로젝트.', en: 'Go projects.' },
    bins: (ctx) => [path.join(managedDir(ctx, 'go'), 'bin')],
    managedExe: (ctx) => findIn([path.join(managedDir(ctx, 'go'), 'bin')], [IS_WIN ? 'go.exe' : 'go']),
    systemExe: () => which('go', systemPath()),
    version: (exe) => (versionOf(exe, ['version']).match(/go(\d+\.\d+(?:\.\d+)?)/) || [])[1] || '',
    async install(ctx) {
      const list = await httpJson('https://go.dev/dl/?mode=json');
      const rel = list.find((r) => r.stable) || list[0];
      const goos = IS_WIN ? 'windows' : IS_MAC ? 'darwin' : 'linux';
      const goarch = ARCH === 'arm64' ? 'arm64' : 'amd64';
      const f = rel.files.find((x) => x.os === goos && x.arch === goarch && x.kind === 'archive');
      if (!f) throw new Error(`No Go archive for ${goos}/${goarch}`);
      await fetchAndExtract(ctx, `https://go.dev/dl/${f.filename}`, f.filename, managedDir(ctx, 'go'), { strip: 1 });
    },
  },
  {
    id: 'cmake', label: 'CMake', os: ['win', 'linux', 'mac'], portable: true,
    hint: { ko: 'C / C++ (CMake) 프로젝트.', en: 'C / C++ (CMake) projects.' },
    bins: (ctx) => [IS_MAC ? path.join(managedDir(ctx, 'cmake'), 'CMake.app', 'Contents', 'bin') : path.join(managedDir(ctx, 'cmake'), 'bin')],
    managedExe: (ctx) => findIn(TOOLS_BY_ID.cmake.bins(ctx), [IS_WIN ? 'cmake.exe' : 'cmake']),
    systemExe: () => which('cmake', systemPath()),
    version: (exe) => versionOf(exe).replace(/^cmake version\s*/i, ''),
    async install(ctx) {
      const re = IS_WIN ? (ARCH === 'arm64' ? /^cmake-[\d.]+-windows-arm64\.zip$/ : /^cmake-[\d.]+-windows-x86_64\.zip$/)
        : IS_MAC ? /^cmake-[\d.]+-macos-universal\.tar\.gz$/ : (ARCH === 'arm64' ? /^cmake-[\d.]+-linux-aarch64\.tar\.gz$/ : /^cmake-[\d.]+-linux-x86_64\.tar\.gz$/);
      const a = await githubLatestAsset('Kitware/CMake', re, ctx.token);
      await fetchAndExtract(ctx, a.url, a.name, managedDir(ctx, 'cmake'), { strip: 1 });
    },
  },
  {
    id: 'python', label: 'Python', os: ['win', 'linux', 'mac'], portable: IS_WIN,
    hint: { ko: 'Python 프로젝트 (PyInstaller).', en: 'Python projects (PyInstaller).' },
    bins: (ctx) => (IS_WIN ? [managedDir(ctx, 'python'), path.join(managedDir(ctx, 'python'), 'Scripts')] : []),
    managedExe: (ctx) => (IS_WIN ? findIn([managedDir(ctx, 'python')], ['python.exe']) : null),
    // `python3` may be the Microsoft Store stub that does nothing: only a binary that answers "Python 3…" counts.
    systemExe() {
      for (const n of IS_WIN ? ['python'] : ['python3', 'python']) {
        const exe = which(n, systemPath());
        if (exe && /WindowsApps/i.test(exe)) continue;
        if (exe && /^Python 3/.test(versionOf(exe))) return exe;
      }
      return null;
    },
    version: (exe) => versionOf(exe).replace(/^Python\s*/i, ''),
    async install(ctx) {
      if (IS_WIN) {
        const idx = await httpJson('https://api.nuget.org/v3-flatcontainer/python/index.json');
        const ver = idx.versions.filter((v) => /^\d+\.\d+\.\d+$/.test(v)).pop();
        await fetchAndExtract(ctx, `https://api.nuget.org/v3-flatcontainer/python/${ver}/python.${ver}.nupkg`, `python.${ver}.zip`, managedDir(ctx, 'python'), { prefix: 'tools' });
        const py = path.join(managedDir(ctx, 'python'), 'python.exe');
        await runStream(py, ['-m', 'ensurepip', '--upgrade'], { onLine: ctx.log, signal: ctx.signal });
        return;
      }
      if (IS_MAC) return xcodeInstall(ctx);
      return linuxInstall({ 'apt-get': ['python3', 'python3-pip', 'python3-venv'], dnf: ['python3', 'python3-pip'], pacman: ['python', 'python-pip'], default: ['python3', 'python3-pip'] }, ctx);
    },
  },
  {
    id: 'linux-deps', label: 'WebKitGTK / build libraries', os: ['linux'], admin: true,
    hint: { ko: 'Linux 에서 Tauri 빌드에 필요한 시스템 라이브러리 (암호 입력).', en: 'System libraries Tauri builds need on Linux (asks for the password).' },
    detect() {
      const r = runSync('pkg-config', ['--modversion', 'webkit2gtk-4.1'], { timeout: 5000 });
      return r.code === 0 && which('cc') ? { path: 'pkg-config webkit2gtk-4.1', version: firstLine(r.stdout) } : null;
    },
    install: (ctx) => linuxInstall({
      'apt-get': ['libwebkit2gtk-4.1-dev', 'build-essential', 'curl', 'wget', 'file', 'libxdo-dev', 'libssl-dev', 'libayatana-appindicator3-dev', 'librsvg2-dev', 'pkg-config'],
      dnf: ['webkit2gtk4.1-devel', 'openssl-devel', 'curl', 'wget', 'file', 'libappindicator-gtk3-devel', 'librsvg2-devel', 'libxdo-devel', 'gcc', 'gcc-c++', 'make', 'pkgconf-pkg-config'],
      pacman: ['webkit2gtk-4.1', 'base-devel', 'curl', 'wget', 'file', 'openssl', 'appmenu-gtk-module', 'libappindicator-gtk3', 'librsvg', 'xdotool'],
      zypper: ['webkit2gtk3-devel', 'libopenssl-devel', 'curl', 'wget', 'file', 'libappindicator3-1', 'librsvg-devel', 'gcc', 'gcc-c++', 'make'],
    }, ctx),
  },
  {
    id: 'build-essential', label: 'C / C++ compiler', os: ['linux'], admin: true,
    hint: { ko: 'Linux 의 gcc · make.', en: 'gcc and make on Linux.' },
    detect() { const cc = which('cc') || which('gcc'); return cc && which('make') ? { path: cc, version: versionOf(cc) } : null; },
    install: (ctx) => linuxInstall({ 'apt-get': ['build-essential'], dnf: ['gcc', 'gcc-c++', 'make'], pacman: ['base-devel'], zypper: ['gcc', 'gcc-c++', 'make'] }, ctx),
  },
  {
    id: 'xcode', label: 'Xcode Command Line Tools', os: ['mac'], admin: true,
    hint: { ko: 'macOS 의 컴파일러 · git (설치 창이 뜹니다).', en: 'The compiler and git on macOS (opens the installer).' },
    detect() { const r = runSync('xcode-select', ['-p'], { timeout: 5000 }); return r.code === 0 ? { path: firstLine(r.stdout), version: '' } : null; },
    install: (ctx) => xcodeInstall(ctx),
  },
];

const TOOLS_BY_ID = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

const CLT_DIR = '/Library/Developer/CommandLineTools';
async function xcodeInstall(ctx) {
  // Reinstalling: macOS offers the installer only while the tools are missing, so the old folder steps aside.
  if (ctx.reinstall && isDir(CLT_DIR)) {
    const old = `${CLT_DIR}.old`;
    if (await runElevated('mv', [CLT_DIR, old], ctx) !== 0) throw new Error('The Command Line Tools could not be moved aside');
    try { await xcodeInstall({ ...ctx, reinstall: false, wait: CLT_DIR }); } catch (err) {
      await runElevated('mv', [old, CLT_DIR], ctx).catch(() => {});
      throw err;
    }
    await runElevated('rm', ['-rf', old], ctx).catch(() => {});
    return;
  }
  await runStream('xcode-select', ['--install'], { onLine: ctx.log, signal: ctx.signal });
  ctx.progress(-1, 'Finish the Command Line Tools installer window');
  for (let i = 0; i < 720; i++) {   // up to an hour
    checkCancel(ctx.signal);
    if (runSync('xcode-select', ['-p'], { timeout: 5000 }).code === 0 && (!ctx.wait || isFile(`${ctx.wait}/usr/bin/clang`))) return;
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error('The Command Line Tools were not installed');
}

/** Required .NET major version from a target framework moniker (net8.0-windows → 8). */
function dotnetMajor(tfm) {
  const m = /^net(\d+)\.\d/i.exec(String(tfm || ''));
  return m ? Number(m[1]) : 0;
}

function createTools({ toolsDir, getSettings = () => ({}) }) {
  fs.mkdirSync(toolsDir, { recursive: true });
  let cache = null;
  const busy = new Set();

  function ctxFor(extra = {}) {
    return { toolsDir, token: getSettings().githubToken || '', log: () => {}, progress: () => {}, signal: null, ...extra };
  }

  function detectOne(tool, need) {
    const ctx = ctxFor();
    if (!tool.os.includes(OS_KEY)) return { id: tool.id, label: tool.label, status: 'unsupported' };
    const base = { id: tool.id, label: tool.label, hint: tool.hint, admin: !!tool.admin, portable: !!tool.portable, managedDir: tool.portable ? managedDir(ctx, tool.id) : '' };
    if (tool.detect) {
      const d = tool.detect(ctx);
      return d ? { ...base, status: 'system', path: d.path, version: d.version || '' } : { ...base, status: 'missing' };
    }
    const prefer = getSettings().preferManagedTools !== false;
    const m = tool.managedExe && tool.managedExe(ctx);
    const s = tool.systemExe && tool.systemExe();
    const mv = m ? tool.version(m, ctx, true) : '';
    const sv = s && (!m || !prefer) ? tool.version(s, ctx, false) : '';
    const okM = m && mv && (!tool.satisfies || tool.satisfies(mv, need));
    const okS = s && sv && (!tool.satisfies || tool.satisfies(sv, need));
    if (okM && (prefer || !okS)) return { ...base, status: 'managed', path: m, version: mv, size: 0 };
    if (okS) return { ...base, status: 'system', path: s, version: sv, managedInstalled: !!m };
    if (m || s) return { ...base, status: 'outdated', path: m || s, version: mv || sv, need: need ? String(need) : '' };
    return { ...base, status: 'missing' };
  }

  function list({ refresh = false } = {}) {
    if (cache && !refresh) return cache.map((t) => ({ ...t, busy: busy.has(t.id) }));
    cache = TOOLS.filter((t) => t.os.includes(OS_KEY)).map((t) => detectOne(t));
    return cache.map((t) => ({ ...t, busy: busy.has(t.id) }));
  }

  // The same list without holding up the service: a worker runs the version commands of every tool (seconds in all).
  let listing = null;
  function listAsync({ refresh = false } = {}) {
    if (cache && !refresh) return Promise.resolve(list());
    if (!listing) {
      listing = new Promise((resolve, reject) => {
        const { preferManagedTools } = getSettings();
        const w = new Worker(__filename, { workerData: { listTools: { toolsDir, settings: { preferManagedTools } } } });
        w.once('message', resolve);
        w.once('error', reject);
        w.once('exit', () => reject(new Error('The tool check stopped')));
      }).then((r) => { cache = r; }, () => { list({ refresh: true }); }).finally(() => { listing = null; });
    }
    return listing.then(() => list());
  }

  function status(id, need) {
    const tool = TOOLS_BY_ID[id];
    if (!tool) return { id, status: 'unsupported' };
    return detectOne(tool, need);
  }

  /** Installs a tool; ctx: { log, progress, signal, need, reinstall }. */
  async function install(id, ctx = {}) {
    const tool = TOOLS_BY_ID[id];
    if (!tool) throw new Error(`Unknown tool: ${id}`);
    if (!tool.os.includes(OS_KEY)) throw new Error(`${tool.label} is not needed on this OS`);
    busy.add(id);
    const c = ctxFor(ctx);
    const dir = tool.portable ? managedDir(c, id) : '';
    const existed = !!dir && exists(dir);
    try {
      c.log(`── ${tool.label}: ${c.reinstall ? 'reinstalling' : 'installing'}`);
      try {
        if (c.reinstall && tool.inPlace) {
          // Every SDK that was there comes back, not only the default one.
          const m = id === 'dotnet' && tool.managedExe(c);
          if (m) c.majors = [...new Set(tool.version(m).split(', ').map((v) => Number(v.split('.')[0])).filter(Boolean))];
          await replacingDir(dir, () => tool.install(c));
        } else await tool.install(c);
      } catch (err) {
        // Cancelled: the partial download, the half-unpacked folder and a tool folder this install created go.
        if ((c.signal && c.signal.cancelled) || (err && err.code === 'ECANCELLED')) {
          if (ctx.onCleanup) ctx.onCleanup();
          const targets = [path.join(toolsDir, '.downloads'), dir && `${dir}.new`, dir && !existed ? dir : ''].filter(Boolean);
          for (const target of targets) {
            await removeWithProgress(target, (done, total, name) => c.progress(total ? done / total : -1, name ? `${done + 1} / ${total} · ${name}` : '')).catch(() => {});
          }
          c.log(`── ${tool.label}: the partial download was removed`);
        }
        throw err;
      }
      pathCache.at = 0;
      cache = null;
      const st = status(id, ctx.need);
      if (st.status === 'missing' || st.status === 'outdated') throw new Error(`${tool.label} still not found after the installation`);
      c.log(`── ${tool.label} ${st.version || ''} ready (${st.path || ''})`);
      return st;
    } finally { busy.delete(id); }
  }

  /** Removes the managed copy (system installations are left to the OS). */
  function remove(id) {
    const tool = TOOLS_BY_ID[id];
    if (!tool || !tool.portable) throw new Error('Only tools MyLauncher downloaded itself can be removed here');
    fs.rmSync(managedDir(ctxFor(), id), { recursive: true, force: true });
    cache = null;
    return true;
  }

  /** PATH entries and variables for a build: managed tools first, then the current system PATH. */
  function buildEnv(extra = {}) {
    const ctx = ctxFor();
    const bins = [];
    let env = {};
    for (const t of TOOLS) {
      if (!t.portable || !t.os.includes(OS_KEY) || !t.managedExe || !t.managedExe(ctx)) continue;
      bins.push(...t.bins(ctx));
      if (t.env) env = { ...env, ...t.env(ctx) };
    }
    const base = childEnv({}, []);
    const key = Object.keys(base).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    base[key] = [...bins, systemPath()].join(path.delimiter);
    return { ...base, ...env, ...extra };
  }

  function gitExe() {
    const ctx = ctxFor();
    const m = TOOLS_BY_ID.git.managedExe(ctx);
    return m || TOOLS_BY_ID.git.systemExe();
  }

  function usage() { return { dir: toolsDir, size: dirSize(toolsDir) }; }

  return { list, listAsync, status, install, remove, buildEnv, gitExe, usage, ids: TOOLS.map((t) => t.id), dotnetMajor };
}

// In the worker of listAsync().
if (!isMainThread && workerData && workerData.listTools) {
  const { toolsDir, settings } = workerData.listTools;
  parentPort.postMessage(createTools({ toolsDir, getSettings: () => settings }).list());
}

module.exports = { createTools, TOOLS, TOOLS_BY_ID, LINUX_PM, dotnetMajor, systemPath, runElevated, linuxInstall, replacingDir };
