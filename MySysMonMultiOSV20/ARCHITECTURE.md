# Architecture

MySysMon 2.0.0 has two front doors to one Rust sampler:

```text
            ┌──────────── sysmon-core (Rust) ────────────┐
            │ one thread: sysinfo pass → snapshot + history│
            └──────────────┬───────────────────┬──────────┘
                           │                   │
         desktop: Tauri commands        web: mysysmon-web
         sys_snapshot / sys_processes   GET /api/snapshot, /api/processes
                           │                   │
                    the same pages in src/ (vanilla ES modules)
```

The pages have no build step. `scripts/stage-web.js` copies `src/` and `assets/icon.png` into `web-dist/`. Tauri compiles that folder into the desktop executable, and `src-tauri/web/build.rs` compiles the same folder into `mysysmon-web`.

## Cargo workspace (`src-tauri/`)

| Crate | Path | Role |
| --- | --- | --- |
| `mysysmon` | `src-tauri` | the desktop program: windows, tray, dialogs, settings files, commands |
| `sysmon-core` | `src-tauri/core` | the sampler, its history and the battery reader; no UI |
| `sysmon-web` | `src-tauri/web` | the `mysysmon-web` binary: a small HTTP/1.1 server with the pages built in |

The release profile is built for size: `opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`. The web server uses no HTTP framework or async runtime: `http.rs` parses one request per connection on a short-lived thread, which keeps the binary small.

## The sampler (`sysmon-core`)

`Monitor::start(interval)` spawns one thread. Each pass of `Sampler` refreshes only what it reports (CPU, memory, disks, networks, process count, components) and builds one JSON snapshot: `seq`, `time`, `info`, `cpu` with per-core usage and clock, `memory`, `disk` with every drive and read/write rates, `network` with every interface, `processes.count`, `sensors`, `temperature`, `battery`, and `peaks` for the gauges that measure against a recent maximum.

- **History.** `History` is a ring of 600 points with one column per series in `SERIES` (cpu, memory, swap, disk, diskRead, diskWrite, diskIo, netRx, netTx, network, processes, temperature, battery, load). `snapshot(since)` attaches only the points after `since`, so a window that polls every two seconds receives one new point, not the whole ring.
- **One pass for everyone.** Readers never trigger a pass. Any number of windows or browsers read the latest result.
- **Interval.** 500 ms to 60 s (`clamp_interval`). The desktop program keeps each window's requested interval in `State.intervals` and runs the sampler at the fastest one. When nobody has read for 20 s, the thread slows to one pass every 5 s (`next_wait`).
- **Processes.** Each pass refreshes the process table with CPU and memory only, which also gives the process count. `processes(sort, limit, filter)` sorts and trims that table and reads nothing new.
- **Slow readings.** The battery and the temperature sensors change slowly, so they are read on the first pass and then on every fifth pass (`SLOW_EVERY`).
- **Battery.** `battery.rs` asks the OS directly: the power status call on Windows, `/sys/class/power_supply` on Linux, `pmset -g batt` on macOS. Each parser is a plain function with unit tests.

## Pages (`src/`)

- `src/monitor/metrics.js` is the catalog of eleven metrics. Each entry has a kind (percent, rate, count, temp, load, time), a history series, and an optional alert key. `readMetric(snapshot, id, view)` turns a snapshot into `{ text, detail, percent, tone, available }`. `toneFor` gives `ok`, `warn` (within a margin below the alert line), `alert`, or `idle` when there is no value.
- `src/monitor/service.js` holds `createSource`. A local source calls the platform (`sysSnapshot`, `sysProcesses`, `sysInterval`). A remote source fetches `/api/...` from the address the window was given and raises `HOST_UNREACHABLE` or `TOKEN_REQUIRED`. `mergeHistory` adds incoming points by sequence number and starts over when the sequence goes backwards (the other side restarted).
- `src/monitor/browser-probe.js` is what a page opened without the server can see: core count, rounded memory, battery. It marks the snapshot `browserOnly`, and the window shows a hint.
- `src/monitor/format.js` formats bytes (1024 or 1000 steps), rates, percentages, temperatures (°C/°F), clocks and durations in Korean or English.
- `src/ui/monitor-view.js` draws the main window (`renderMonitorHtml`: one gauge or the list of all metrics) and the five panels (`renderPanelHtml`), with SVG gauges and sparklines. Nothing is drawn on a canvas.
- `src/app.js` (`MonitorApp`) owns one window: polling (`pollNow`, `armPoll`, `refreshSoon`), alerts (`checkAlerts`), the board (metrics, selected metric, host), Settings, menus, printing and saving.
- `src/platform` is the boundary between the pages and the host. `host.js` picks `desktop.js` under Tauri and `web.js` otherwise. `tauri-bridge.js` is the only file that calls Tauri.
- `src/index.html` is a monitor window, `popup-host.html` a dialog or panel window, `menu-host.html` a command menu or the tray menu, and `print-host.html` the page the system print dialog opens over.

## Polling

`pollNow` asks the window's source for `snapshot(lastSeq(history))`, merges the history, redraws the reading, refreshes the panels that are open, and runs `checkAlerts`. A metric that crosses its alert line shows a message once, and shows a second one when it is back below the line. The tone is red either way. Only one reading is in flight at a time. `force` replaces one that is running, and `refreshSoon` merges a burst of edits (added metric, new host) into one reading 60 ms later. The process list is read only while the Processes panel is open, or when a snapshot is saved.

## Desktop shell (`src-tauri/src`)

- `lib.rs` owns the windows, the tray, the dialogs, settings.json and window.json, and every command. The sampler is a `OnceLock<Monitor>` started on first use. `on_sample` updates the tray tooltip (CPU, memory) in the saved language.
- `placement.rs` (window and tray menu placement), `hub.rs` (one dialog per kind per window, waiting for answers) and `store.rs` (merging a window's save into settings.json) are plain Rust with unit tests.
- Every window is created with the same web view switches (`BROWSER_ARGS`): `--process-per-site --renderer-process-limit=1` makes one renderer serve every window, and `--disable-gpu` drops the GPU process. The desktop tests enforce one renderer and less than 180 MB of private memory.
- Monitor windows are frameless and transparent, and skip the taskbar. The tray icon opens the tray menu. The close button hides a window; only Exit ends the program. A single-instance lock makes a second launch report that the program is running, then exit. In debug builds `--multi` / `MYSYSMON_MULTI` skips the lock.

## Several windows

Each monitor window is a slot. The first one is `main`, and its board is `settings.defaultBoard`. The others are kept in `settings.windows` as `{ id, board, bounds }`. A board is `{ host, metrics, activeMetric }`, so each window watches its own computer and its own list of metrics. `read_settings` gives each window the shared settings with its own board and rectangle filled in. After a write, Rust sends `settings-changed` to the other windows, which apply it with `takeSharedSettings` without writing back. "Move to a new window" on the metric menu opens a slot with only that metric and removes it from the first window.

## Settings

Settings has six pages: General (language, size units, temperature unit, update interval, start at login), Metrics (add, remove and reorder metrics, one-or-all view, auto-advance, process count and sort), Alerts (six alert lines, alert messages on/off), Data (the computer to watch, Test connection, last save folder), Appearance (transparency, light/dark/custom themes) and Background (picture, its opacity, fonts per surface).

Opening Settings saves a copy of the settings, the board and the undo stacks (`beginSettingsSession`). Every change is shown at once (`previewSettingsForm`), but nothing is written until the window closes. OK goes through `applySettingsForm`, so one Undo takes back the whole visit. Cancel, the close button and Escape restore the saved copy (`revertSettingsSession`).

Settings live in `%APPDATA%\MySysMon`, `~/.config/MySysMon`, or `~/Library/Application Support/MySysMon`. `MYSYSMON_CONFIG_DIR` moves them; the tests use it.

## Saving and printing

"Save current values" writes `{ format: "mysysmon-snapshot", board, snapshot, history, processes }` as JSON under a name built from the host and the time (`suggestedSnapshotName`). Print opens one window with page settings on the left and a full-size preview on the right. `buildPrintModel` lays out the sections in `PRINT_SECTIONS` (metrics, CPU cores, disks, network, processes, system) for the current window or for every window.

## Installer

`installer/plan.js` is the shared install policy: language first, an existing copy removed completely, saved data deleted only when the user says yes, and desktop and Start menu shortcuts as two separate choices. `src-tauri/windows/hooks.nsh` applies the same policy in the NSIS installer. `installer/cli.js` and the `install.sh` scripts apply it on Linux and macOS. There is no document type and no file association.

## Tests

`test/run-all.js` runs four groups (`TEST_ONLY=logic,gui,rust,desktop`):

- **logic** runs in Node.
- **gui** runs the whole `MonitorApp` in jsdom. `test/support.js` supplies a fake sampler (`createFakeSampler`), with snapshots shaped exactly like the Rust ones, and `remoteFetch` for another computer's server.
- **rust** runs `cargo test --workspace`.
- **desktop** builds the debug executable and drives it over the DevTools protocol (`test/e2e/harness.js`), in its own settings folder and on a free debug port.
