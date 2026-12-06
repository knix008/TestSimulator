# MySysMon 2.0.0

MySysMon watches a computer's resources: CPU (in total and per core), memory and swap, disk space and disk reads and writes, network traffic, process count, temperature, battery, load average and uptime. It can watch this computer or another one that runs the MySysMon web server.

It runs in four places:

- **Windows, Linux, macOS**: a desktop program built with [Tauri 2](https://tauri.app). A small Rust program hosts the pages in `src/` in the system web view.
- **Web**: `mysysmon-web`, a single Rust executable that samples the computer it runs on and serves the same pages, with a small JSON API, to any browser.

The measuring is all Rust. `src-tauri/core` (crate `sysmon-core`) samples the machine on its own thread, keeps a 600-point history, and answers in JSON. Both the desktop program and the web server use it. The pages only draw what it returns.

Author: SHKWON (<knix008@naver.com>)

## What the window shows

The main window shows one metric at a time as a gauge, a value, a detail line and a short chart. Clicking the reading moves to the next metric. Settings can switch the window to a list of every watched metric, and the window is then sized to fit its rows. A metric that passes its alert line turns red and shows a short message once. When it comes back below the line, a second message says so.

It opens on an **overview**: six cards on one screen (metrics, CPU cores, processes, disks, network, system), each led by a coloured gauge. The CPU card shows its use now with its peak, average and minimum. The disks card has one gauge per drive and the network card one per interface. A card's button, or its right-click menu, opens that part in a window of its own or shows it alone in the main window. The leftmost toolbar button turns the overview on and off.

Five toolbar buttons open panels beside the window:

| Panel | Contents |
| --- | --- |
| CPU cores | the total CPU chart and one bar per logical core with its clock |
| Processes | the busiest processes, sortable by name, PID, CPU or memory |
| Disks | each drive's file system, space used, and read and write speed |
| Network | the traffic chart and each interface's speed, totals and addresses |
| System | host, operating system, kernel, CPU model, cores, memory, boot time and uptime |

Each window keeps its own list of metrics and its own computer to watch. Several windows can be open at once.

## Requirements

- Node.js 20 or later and npm
- Rust (stable) with Cargo
- Python 3, for `npm test` (it regenerates the icons first)
- Windows: the system web view, already present on Windows 10 and 11. Linux: the `webkit2gtk-4.1` development packages that Tauri lists.

## Run

```bash
npm install
npm start          # the desktop program (tauri dev)
npm run start:web  # builds mysysmon-web and opens it in the browser
```

`npm start` stages `src/` into `web-dist/` (`scripts/stage-web.js`), picks a free dev port and rebuilds the Rust program, so every run shows the latest code.

## The web server

```bash
npm run build:web          # builds mysysmon-web(.exe) and copies it to the project root
./mysysmon-web --open      # http://127.0.0.1:7878
```

| Option | Meaning |
| --- | --- |
| `--port N` | port to listen on (default 7878) |
| `--bind ADDR` | address to listen on (default 127.0.0.1; `0.0.0.0` for every interface) |
| `--interval MS` | time between samples, 500 to 60000 (default 2000) |
| `--token TEXT` | require this token from API clients (`?token=TEXT` or `Authorization: Bearer TEXT`) |
| `--dir PATH` | serve pages from a folder instead of the built-in copy |
| `--open` | open the page in the default browser |

The pages are compiled into the executable, so it is one file to copy. It listens only on 127.0.0.1 unless `--bind` says otherwise, because a process list should not be offered to the whole network by accident. When you open it to the network, use `--token`.

The API:

- `GET /api/snapshot?since=SEQ`: the newest reading, plus the history points after `SEQ`
- `GET /api/processes?sort=cpu|memory|name|pid&limit=N&filter=TEXT`
- `GET /api/info`: host, operating system, CPU model and core count
- `GET /api/health`: version, sampler interval, and whether a token is required
- `GET /api/interval?ms=N`: change the sampler interval

To watch that computer from another MySysMon, enter its address (for example `192.168.0.5:7878`, or `192.168.0.5:7878/?token=TEXT`) on the Data page of Settings.

A page opened straight from the files, without the server, can read only what a browser exposes (core count, rounded memory size, battery). It says so and suggests running the server.

## Test

```bash
npm test
TEST_ONLY=logic,gui npm test   # only some categories
```

The command regenerates the icons, runs every category, and prints a summary:

- **logic**: settings, formatting, metrics, print, layout, installer and icons in Node.
- **gui**: the real app in jsdom with a pretend sampler: readings, alerts, panels, Settings, menus, other computers, saving and printing.
- **rust**: `cargo test --workspace` for window placement, the dialog hub, the settings store, the sampler, the history, the battery reader and the web server's request parser (`npm run test:rust` runs only these).
- **desktop**: builds the debug executable and drives the real windows through the DevTools protocol. Each run uses its own settings folder (`MYSYSMON_CONFIG_DIR`) and a free debug port (`MYSYSMON_DEBUG_PORT`), so an installed copy and its settings are never touched. These tests also enforce a resource budget: one renderer process for all windows, and under 180 MB of private memory.

## Build the installers

```bash
npm run build:win     # NSIS installer, copied to the project root
npm run build:linux   # deb and AppImage
npm run build:mac     # dmg
npm run build:web     # mysysmon-web, copied to the project root
```

`npm run build:win` writes `src-tauri/target/release/bundle/nsis/MySysMon_2.0.0_x64-setup.exe` and copies it to the project root. The release profile is built for size (`opt-level = "z"`, LTO, one codegen unit, stripped, abort on panic).

During setup the user can:

- choose Korean or English
- remove an existing installation completely before the new copy is written
- keep or delete saved settings (`%APPDATA%\MySysMon`)
- create a desktop shortcut, a Start menu shortcut, both, or neither

The Linux and macOS setup scripts in `installer/linux` and `installer/macos` ask the same questions and call `installer/cli.js`.

## Clean

```bash
npm run clean        # web-dist/, src-tauri/target/, src-tauri/gen/, the root installer and mysysmon-web, test leftovers
npm run clean:all    # the above + node_modules/ (run npm install afterwards)
npm run clean:dry    # list what clean:all would remove, delete nothing
```

Only git-ignored build and test output is removed. Sources, documents, icons and saved settings are never touched. Quit MySysMon and `mysysmon-web` first, because Windows keeps a running program's files locked.

## Documents

- `doc/Tutorial.md`, `doc/Tutorial.en.md`: a first walk through the program
- `doc/UsersGuide.md`, `doc/UsersGuide.en.md`: every window, setting and option
- `UsersGuide.md`: the short guide that ships next to the installer
- `ARCHITECTURE.md`: how the pieces fit together
