# MyDraftCAD

MyDraftCAD draws exact two-dimensional drawings and prints them to scale: machine parts, floor plans, wiring diagrams, laser cuts. It runs on Windows, macOS and Linux as a desktop program, in a browser, and on the command line. The engine is written in Rust; there is no Node.js anywhere.

![The program](doc/images/en/window.webp)

## What it does

- **121 drawing tools** in ten groups: lines, circles, arcs, ellipses, splines, polylines, text, hatches, dimensions, blocks, and measuring.
- **A command line** that knows coordinates, polar coordinates, formulas and names, and runs command files.
- **Exact points:** ten ways to snap, held directions, a lockable relative zero.
- **Changing:** trim, extend, fillet, bevel, stretch, arrays, offsets, grips, and a panel of properties with numbers.
- **Layers** with colour, width and line type; shown, locked, printed or construction.
- **Blocks and 50 parts:** furniture, electric symbols, machine elements, and your own.
- **24 hatch patterns** that find their boundary, eleven kinds of dimensions.
- **Paper and scale**, sheets side by side, and a print window of its own that also makes PDF files.
- **Files:** its own `.mdc`, DXF in and out, SVG and pictures out, points from text files.
- **25 example drawings** and 12 ready sheets on a start page with moving backgrounds.
- **A window you can arrange:** folding panels, 40 themes, Korean and English, recovery of unsaved work.
- **A tutorial inside the program**, two tutorial videos in this folder, and documents in Korean and English.

Read next: the [user's guide](USERSGUIDE.md), the [tutorial](doc/Tutorial.en.md), and [how it is built](ARCHITECTURE.md).

## Limits

- **There is no 3D modelling yet.** Sketches, solids, assemblies and drawings of them are planned. [features.txt](crates/draftcore/features.txt) lists what is done and what is missing, with the tests that prove it.
- **DWG files cannot be opened.** Save them as DXF in the program they come from.
- **Installers are built on the system they are for.** Only Windows has been tested so far. The code and settings for macOS and Linux are there but have not been run.
- **The program is not signed.** Windows may warn before the first start.
- **The web server is for a computer or a local network.** It has no encryption of its own.

## Requirements

- Rust 1.96 or later with the target `wasm32-unknown-unknown`
- For the desktop program: the [system libraries of Tauri 2](https://tauri.app/start/prerequisites/); for installers also `cargo install tauri-cli`
- For the page tests and pictures: Edge or Chrome
- For the tutorial videos: ffmpeg

## Commands

Each command is a script in this folder: `.cmd` for Windows, `.sh` for macOS and Linux.

| Script | Does |
|---|---|
| `run` | starts the desktop program from the sources |
| `run-web` | serves the web version from the sources |
| `test` | runs every test; `--only engine,cli,server,page,desktop` chooses, `--shots` keeps pictures |
| `build-win.cmd`, `build-mac.sh`, `build-linux.sh` | make the installer and copy it here |
| `build-web` | makes the web version as one program |
| `clean` | deletes everything that builds and tests leave behind |

They call `cargo xtask`, which also has:

| Command | Does |
|---|---|
| `cargo xtask samples` | draws the examples and the parts again |
| `cargo xtask shots [scenes]` | takes the pictures of the documents |
| `cargo xtask video [--lang ko\|en]` | records the tutorial videos |

## Command line

```
cargo run --release -p draftcli -- help
```

builds and runs `mdc`, which converts drawings, runs command files and lists the tools without a window.

## Folders

| Folder | Contents |
|---|---|
| `crates/draftcore` | the engine |
| `crates/draftwasm` | the engine for the page |
| `crates/draftcli` | the command line, `mdc` |
| `crates/draftserver` | the web server |
| `src`, `index.html`, `print.html`, `guide.html` | the page |
| `src-tauri` | the desktop program |
| `samples` | the examples, the parts and their pictures |
| `doc` | tutorial and user's guide with pictures |
| `test` | page and desktop tests |
| `xtask` | the project tool |

## Author

SHKWON (knix008@naver.com)
