# MyDraftCAD

MyDraftCAD draws exact two-dimensional drawings and prints them to scale: machine parts, floor plans, wiring diagrams, laser cuts. It also makes 3D parts and mechanisms that move. It runs on Windows, macOS and Linux as a desktop program, in a browser, and on the command line. The engines are written in Rust; there is no Node.js anywhere.

![The program](doc/images/en/window.webp)

## What it does

- **183 drawing tools** in ten groups: lines, circles, arcs, ellipses, splines, polylines, text, hatches, dimensions, blocks, and measuring.
- **A command line** that knows coordinates, polar coordinates, formulas and names, and runs command files.
- **Exact points:** ten ways to snap, held directions, a lockable relative zero.
- **Changing:** trim, extend, fillet, bevel, stretch, arrays, offsets, grips, and a panel of properties with numbers.
- **Layers** with colour, width and line type; shown, locked, printed or construction.
- **Blocks and more than 4,300 parts** in 37 kinds: machine elements, piping, electric symbols, building and furniture, drawing marks, and your own.
- **24 hatch patterns** that find their boundary, eleven kinds of dimensions.
- **Design with AI:** say what you want and get a drawing, a 3D model or a mechanism that moves. Ollama on your own computer, Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible server; set up several and choose in the toolbar.
- **Paper and scale**, sheets side by side, and a print window of its own that also makes PDF files.
- **3D models** made of steps that can be changed later: sketches with constraints, extrusions, revolutions, sweeps, lofts, holes, fillets, surfaces, sheet metal, frames, plastic parts, parameters with formulas.
- **Assemblies:** joints, gears, cams, motion with a play bar, exploded views, the way of a point.
- **Inspecting:** measures, mass, sections, collisions, curvature and stripes.
- **3D files:** STEP, IGES, STL, OBJ, 3MF and GLB in and out; FCStd, 3DM, PLY and GLTF in; drawings of a model.
- **Files:** its own `.mdc`, DXF (R12 to 2018) and DWG (R13 to 2018) in and out, JWW and PIC in, SVG and pictures out, G-code for mills and lasers, points from text files, stroke fonts.
- **Your own** command words, keys and a set of favourite tools.
- **45 examples:** 25 drawings and 20 3D models, ten of which move; 12 ready sheets; a start page with moving backgrounds.
- **Tools on the left, properties on the right:** the settings of a tool and everything selected are changed in the same place.
- **A window you can arrange:** folding panels, 40 themes, Korean and English, recovery of unsaved work.
- **A tutorial inside the program**, two tutorial videos in this folder, and documents in Korean and English.

Read next: the [user's guide](USERSGUIDE.md), the [tutorial](doc/Tutorial.en.md), and [how it is built](ARCHITECTURE.md).

## Limits

- **3D is not complete.** The 3D engine knows 1,181 commands. About 280 have a button; the others are found by name, and some of those need values typed by hand or have results the window cannot show. There are no windows yet for sculpting free forms, rendering pictures, and editing sheets of a model. [features.txt](crates/draftcore/features.txt) lists what is done and what is missing, with the tests that prove it.
- **A drawing made from a model does not follow the model.** Make it again after a change.
- **The 3D engine is large:** 64 MB, loaded the first time a model is opened.
- **An AI can be wrong.** It needs a service or a model of your own, and the quality depends on that model. The program checks that a design can be built, not that it is right.
- **DWG has gaps.** Entities the program does not know are left out and named when a file opens.
- **Installers are built on the system they are for.** Only Windows has been tested so far. The code and settings for macOS and Linux are there but have not been run.
- **The program is not signed.** Windows may warn before the first start.
- **The web server is for a computer or a local network.** It has no encryption of its own.

## Requirements

- Rust 1.96 or later with the target `wasm32-unknown-unknown`. The 3D engine is built with the newer Rust that `solid/rust-toolchain.toml` names; `rustup` fetches it
- For the first build of the 3D engine: about 2 GB to download and half an hour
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
| `cargo xtask solid --fast` | builds the 3D engine into `public/`; the other commands do it when it is missing. Without `--fast` it is made smaller, which can take hours |
| `cargo xtask licences` | writes the notices of the parts used; run it after changing dependencies |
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
| `solid` | the 3D engine for the page, a workspace of its own |
| `src`, `index.html`, `print.html`, `guide.html` | the page |
| `src-tauri` | the desktop program |
| `samples` | the examples, the parts and their pictures |
| `doc` | tutorial and user's guide with pictures |
| `test` | page and desktop tests |
| `xtask` | the project tool |

## Author

SHKWON (knix008@naver.com)
