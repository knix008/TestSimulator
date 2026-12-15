// Moves and sizes a program's window the way the window manager does (no mouse), and reads where it is.
// Windows only; `null` elsewhere, and the tests that need it skip that part.
import { execFileSync } from 'node:child_process';

// The program's window is the biggest one on the screen of that process (it has small helper windows too).
const CODE = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition '
using System; using System.Runtime.InteropServices;
public static class W {
  public struct R { public int L; public int T; public int Right; public int B; }
  public delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  public static IntPtr Biggest(uint pid) {
    IntPtr best = IntPtr.Zero; int size = 200 * 200;
    EnumWindows((h, p) => { uint q; R r; GetWindowThreadProcessId(h, out q);
      if (q == pid && IsWindowVisible(h) && GetWindowRect(h, out r) && (r.Right - r.L) * (r.B - r.T) > size) { best = h; size = (r.Right - r.L) * (r.B - r.T); }
      return true; }, IntPtr.Zero);
    return best;
  }
}'
[void][W]::SetProcessDpiAwarenessContext([IntPtr](-4))
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 60 -and $h -eq [IntPtr]::Zero; $i++) { $h = [W]::Biggest($env:WIN_PID); if ($h -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 150 } }
if ($h -eq [IntPtr]::Zero) { throw 'the program has no window on the screen' }
if ($env:WIN_AT) { $a = $env:WIN_AT.Split(','); [void][W]::SetWindowPos($h, [IntPtr]::Zero, $a[0], $a[1], $a[2], $a[3], 0x14) }
$r = New-Object W+R
[void][W]::GetWindowRect($h, [ref]$r)
"$($r.L),$($r.T),$($r.Right - $r.L),$($r.B - $r.T)"
`;

/** Where the window of `pid` is ([x, y, width, height] in screen pixels), after moving it to `to`. */
export function windowPlace(pid, to = null) {
  if (process.platform !== 'win32') return null;
  const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', CODE], { env: { ...process.env, WIN_PID: String(pid), WIN_AT: to ? to.join(',') : '' }, encoding: 'utf8', windowsHide: true });
  return out.trim().split(',').map(Number);
}
