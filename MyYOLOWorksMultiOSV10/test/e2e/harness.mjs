// Starts the real MyYOLOWorks desktop app for end-to-end tests and drives it
// over the Chrome DevTools Protocol (WebView2 on Windows). It runs in the page
// `cargo xtask test` opens in a headless browser (xtask/page/runner.html).
//
// - The app is the one `cargo xtask test` builds (the page inside it, like the
//   installed app): MYYOLOWORKS_E2E_EXE, else src-tauri/target/e2e/debug.
// - The app runs with its own WebView2 profile, config, data and packages folders, so
//   the user's settings, recent files, installed packages (Python, PyTorch,
//   Ultralytics), models and any installed MyYOLOWorks are untouched.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTargets, Page, sleep, waitTarget } from './cdp.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const exe = process.env.MYYOLOWORKS_E2E_EXE || path.join(root, 'src-tauri', 'target', 'e2e', 'debug', process.platform === 'win32' ? 'MyYOLOWorks.exe' : 'MyYOLOWorks');

export function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

export async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export class App {
  constructor({ ioDelay = 0 } = {}) {
    this.ioDelay = ioDelay;
  }

  async start() {
    if (!fs.existsSync(exe)) throw new Error(`${path.relative(root, exe)} is missing: cargo xtask test builds it (desktop category)`);
    this.work = fs.mkdtempSync(path.join(os.tmpdir(), 'myyoloworks-e2e-'));
    this.files = path.join(this.work, 'files');
    this.profile = path.join(this.work, 'profile');
    this.config = path.join(this.work, 'config');
    this.data = path.join(this.work, 'data');
    this.packages = path.join(this.work, 'packages');
    for (const dir of [this.files, this.profile, this.config, this.data, this.packages]) fs.mkdirSync(dir, { recursive: true });
    await this.launch();
    return this;
  }

  /** Starts the app process with this run's folders and attaches to the main page. */
  async launch(args = [], extraEnv = {}) {
    this.port = await freePort();
    this.env = {
      MYYOLOWORKS_NO_OPEN: '1',
      MYYOLOWORKS_E2E: '1',
      MYYOLOWORKS_TEST_COMMANDS: '1',
      ...process.env,
      MYYOLOWORKS_MULTI: '1',
      MYYOLOWORKS_CONFIG_DIR: this.config,
      MYYOLOWORKS_DATA_DIR: this.data,
      MYYOLOWORKS_PACKAGES_DIR: this.packages,
      MYYOLOWORKS_IO_DELAY_MS: String(this.ioDelay),
      WEBVIEW2_USER_DATA_FOLDER: this.profile,
      // remote-allow-origins: the DevTools connection comes from a page (the test runner), not a program.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${this.port} --remote-allow-origins=*`,
      ...extraEnv,
    };
    delete this.env.ELECTRON_RUN_AS_NODE;
    this.process = spawn(exe, args, { cwd: root, env: this.env, stdio: 'ignore' });
    this.exited = new Promise((resolve) => this.process.once('exit', resolve));
    const target = await waitTarget(this.port, (item) => item.type === 'page' && !String(item.title).startsWith('popup-'), 60000);
    this.main = await new Page(target).open();
    const ready = `Boolean(window.__myyoloworks && document.querySelector('#toolbar .tool-button') && document.querySelector('#statusbar .status-notice'))`;
    try {
      await this.main.waitFor(ready, { timeout: 40000 });
    } catch {
      // A page that did not come up the first time: load it once more.
      await this.main.eval('location.reload(); 1').catch(() => {});
      await sleep(1000);
      await this.main.waitFor(ready, { timeout: 40000 });
    }
  }

  /** Kills the app (like a crash) and starts it again with the same profile. */
  async restart(args = [], extraEnv = {}) {
    this.main?.close();
    await this.kill();
    await this.launch(args, extraEnv);
  }

  async kill() {
    if (!this.process || this.process.exitCode != null) return;
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(this.process.pid), '/T', '/F'], { stdio: 'ignore' });
    else this.process.kill('SIGKILL');
    await Promise.race([this.exited, sleep(5000)]);
    await sleep(600);
  }

  targets() {
    return listTargets(this.port);
  }

  /** Attaches to a popup window ("settings", "menu", …) once it is up and drawn. */
  async popup(kind, timeout = 15000) {
    const end = Date.now() + timeout;
    let last;
    // A popup that was just closed may still be listed: retry on a fresh target.
    while (Date.now() < end) {
      const target = await waitTarget(this.port, (item) => item.title === `popup-${kind}`, Math.max(1000, end - Date.now()));
      const page = await new Page(target).open().catch((error) => { last = error; return null; });
      if (!page) { await sleep(200); continue; }
      try {
        await page.waitFor(`Boolean(window.__myyoloworksPopup && document.querySelector('.popup, .popup-menu'))`, { timeout: Math.max(1000, end - Date.now()) });
        return page;
      } catch (error) {
        last = error;
        page.close();
        if (!/window closed/.test(error.message)) throw error;
        await sleep(200);
      }
    }
    throw last ?? new Error(`popup-${kind} did not open`);
  }

  /** Ends the app the normal way (no questions: quit_app) and waits for it to exit. */
  async quit() {
    await this.main.eval(`window.__TAURI_INTERNALS__.invoke('quit_app').catch(() => 1); 1`).catch(() => {});
    await Promise.race([this.exited, sleep(8000)]);
    this.main?.close();
    await sleep(500);
  }

  async hasPopup(kind) {
    return (await this.targets()).some((item) => item.title === `popup-${kind}`);
  }

  /**
   * Runs PowerShell in ONE long-lived hidden process (started on first use). A new powershell.exe per
   * probe can take the foreground for a moment, and a menu window closes when it loses the focus.
   */
  shell(script) {
    if (!this.psProc || this.psProc.exitCode != null) {
      this.psProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      this.psProc.stdout.setEncoding('utf8');
      this.psBuffer = '';
      this.psQueue = Promise.resolve();
      this.psProc.stdout.on('data', (chunk) => { this.psBuffer += chunk; this.psWake?.(); });
      this.psProc.stdin.write('[Console]::OutputEncoding=[Text.Encoding]::UTF8\n');
    }
    const run = this.psQueue.then(() => new Promise((resolve) => {
      const marker = `@@end${Math.random().toString(36).slice(2)}@@`;
      const check = () => {
        const at = this.psBuffer.indexOf(marker);
        if (at < 0) return;
        const out = this.psBuffer.slice(0, at);
        this.psBuffer = this.psBuffer.slice(at + marker.length).replace(/^\r?\n/, '');
        this.psWake = null;
        resolve(out.trim());
      };
      this.psWake = check;
      this.psProc.stdin.write(`${script.replace(/\r?\n/g, ';')}\nWrite-Output '${marker}'\n`);
    }));
    this.psQueue = run.catch(() => {});
    return run;
  }

  /** Window rectangle and visibility of the windows of this process, by title (Windows). */
  async windowInfo(titlePrefix) {
    const script = `if (-not ('W' -as [type])) { Add-Type -TypeDefinition 'using System;using System.Text;using System.Runtime.InteropServices;public static class W{public delegate bool P(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);[DllImport("user32.dll")]public static extern bool IsZoomed(IntPtr h);[DllImport("user32.dll")]public static extern IntPtr GetForegroundWindow();[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern IntPtr GetWindow(IntPtr h,uint c);[DllImport("user32.dll")]public static extern int GetWindowLong(IntPtr h,int i);[DllImport("user32.dll")]public static extern bool GetClientRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern bool GetLayeredWindowAttributes(IntPtr h,out uint k,out byte a,out uint f);public struct R{public int L,T,Rt,B;}}' }
$pid0=${this.process.pid};$out=@();[W]::EnumWindows({param($h,$l) $p=0;[void][W]::GetWindowThreadProcessId($h,[ref]$p); if($p -eq $pid0){$sb=New-Object System.Text.StringBuilder 256;[void][W]::GetWindowText($h,$sb,256);$r=New-Object W+R;[void][W]::GetWindowRect($h,[ref]$r);$k=0;$a=[byte]255;$f=0;$ex=[W]::GetWindowLong($h,-20);$st=[W]::GetWindowLong($h,-16);if($ex -band 0x80000){[void][W]::GetLayeredWindowAttributes($h,[ref]$k,[ref]$a,[ref]$f)};$script:out+=[pscustomobject]@{title=$sb.ToString();visible=[W]::IsWindowVisible($h);left=$r.L;top=$r.T;right=$r.Rt;bottom=$r.B;owner=[int64][W]::GetWindow($h,4);handle=[int64]$h;layered=[bool]($ex -band 0x80000);alpha=[int]$a;style=[int64]$st;iconic=[W]::IsIconic($h);zoomed=[W]::IsZoomed($h);foreground=([W]::GetForegroundWindow() -eq $h)}};$true},[IntPtr]::Zero)|Out-Null;$out|ConvertTo-Json -Compress`;
    const text = await this.shell(script);
    const list = text ? [].concat(JSON.parse(text)) : [];
    return titlePrefix ? list.filter((item) => item.title.startsWith(titlePrefix)) : list;
  }

  async stop() {
    this.main?.close();
    try { this.psProc?.stdin.end(); this.psProc?.kill(); } catch { /* gone */ }
    await this.kill();
    await sleep(300);
    try { fs.rmSync(this.work, { recursive: true, force: true }); } catch { /* WebView2 may still hold the profile briefly */ }
  }
}
