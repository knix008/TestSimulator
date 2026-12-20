// Ends a test browser whose test is gone. On Windows the browser that was started hands over to another process and ends, so the
// browser is found by its own profile folder. Run as: node browserreaper.cjs <test pid> <debugging port> <profile folder>
// (or required, for killProfile).
const { spawnSync } = require('node:child_process');
const path = require('node:path');

/** Ends every process of the browser that uses `profile`, at once. */
function killProfile(profile) {
  if (process.platform === 'win32') {
    const quoted = profile.replace(/'/g, "''");
    const script = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${quoted}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
    spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', windowsHide: true });
  } else {
    spawnSync('pkill', ['-9', '-f', profile], { stdio: 'ignore' });
  }
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function watch(test, port, profile) {
  let gone = 0;
  for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 2000); });
    const up = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false);
    if (!up && ++gone >= 3) return; // the browser is closed
    if (up) gone = 0;
    if (alive(test)) continue;
    killProfile(profile);
    return;
  }
}

if (require.main === module) {
  const [test, port, profile] = process.argv.slice(2);
  watch(Number(test), Number(port), profile).then(() => process.exit(0));
}

module.exports = { killProfile };
