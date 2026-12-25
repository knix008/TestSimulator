# MyBuildingSketch

MyBuildingSketch models buildings. You draw a building once, and its plans, sections, 3D views, sheets and schedules all come from that one model. It covers architecture, structure and services, designs whole buildings from a sentence, and lets several people work on one building. It runs on Windows, macOS and Linux as a desktop program, in a browser, and on the command line. The engine is written in Rust; there is no Node.js anywhere.

![The program](doc/images/en/window.webp)

## What it does

- **Architecture:** layered, curved, stacked and gable walls, curtain walls with single panels, doors that open in six ways, windows, skylights, dormers, floors, ceilings, roofs with a slope for every edge, stairs with railings, ramps, shafts, model text, parking.
- **Structure:** columns, beams, braces, footings, trusses, beam systems, reinforcement, welded fabric, bar bending schedules, steel connections. A 3D finite element analysis with P-delta, earthquake modes, wind and code combinations checks every member, slab and footing, and can choose their sizes.
- **Services:** ducts, pipes, conduits and trays with automatic routes, fittings, valves and fire dampers, peak loads of each room, pressure loss of each run, sizes from the flow, electric circuits, clash detection.
- **Rooms and site:** rooms found from the walls, colour plans, area ratios, distances to the exits, masses turned into storeys, terrain with cut and fill.
- **Drawings:** plans, sections, elevations, ceiling plans, callouts, detail items and symbols, dimensions, tags, keynotes, view templates, split plans, sheets with revisions, and a print window of its own.
- **Schedules:** built-in and self-made tables with formulas and filters. Edited cells change the model. CSV goes out and comes back.
- **Problems in one list:** the lower panel gathers what every check and analysis finds, keeps it up to date while you draw, leads to the element, and can fix weak members, thin insulation and missing fire dampers.
- **Studies:** energy of a year, hour by hour and room by room, sun and shadow, section boxes, walking through, soft-light rendering, a search for alternative shapes.
- **Design with AI:** describe a building and it is built; describe a change and it is made. Any number of models can be set up (Ollama on your own computer, Anthropic, OpenAI, Google Gemini, OpenAI-compatible servers) in the settings; the toolbar offers the ones that are ready. Built-in rules work without any AI.
- **Teamwork:** live rooms, worksets, phases, design options, linked buildings, comparing and merging versions, issues as BCF, point clouds.
- **65 example buildings** on the start page and in `samples/`, and a library of 3,718 pieces in 34 categories plus your own parametric components.
- **Files:** `.mbs` projects; IFC and DXF in and out; glTF, OBJ, STL and gbXML out.
- **A window you can arrange:** panels that fold and stretch, themes, fonts, shortcuts and drawing habits in the settings, and recovery of work that was not saved.
- **A tutorial inside the program**, two tutorial videos in this folder, and documents in Korean and English.

Read next: the [user's guide](USERSGUIDE.md), the [tutorial](doc/Tutorial.en.md), and [how it is built](ARCHITECTURE.md).

## Limits

- **RVT and RFA files cannot be opened.** They are closed formats. Exchange goes through IFC.
- **The analyses do not replace an engineer.** Structure is elastic with cracked stiffness and rigid floors, follows Korean design standards, and assumes the soil unless you enter it. The strength of timber and steel decks is not checked; the list says so. Weather is made from the climate of the place unless you load an EPW file. A licensed engineer has to confirm anything that will be built.
- **IFC keeps common elements, not everything.** Layered walls with doors and windows come back as walls. Gable walls and free shapes come back as shapes without their parameters.
- **Installers are built on the system they are for.** Only the Windows installer has been built and only Windows has been tested so far. The code and settings for macOS and Linux are there but have not been run.
- **The program is not signed.** Windows may warn before the first start.
- **AI answers were tested with stand-in servers**, not with every live service.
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
| `cargo xtask samples [ids]` | builds the example files and their pictures |
| `cargo xtask backdrops [ids]` | takes the small pictures of the moving backgrounds |
| `cargo xtask shots [scenes]` | takes the pictures of the documents |
| `cargo xtask video [--lang ko\|en]` | records the tutorial videos |

## Command line

```
cargo run --release -p bimcli -- help
```

builds and runs `mbs`, which converts, counts, checks, compares, merges and generates buildings without a window.

## Folders

| Folder | Contents |
|---|---|
| `crates/bimcore` | the engine |
| `crates/bimwasm` | the engine for the page |
| `crates/bimcli` | the command line, `mbs` |
| `crates/bimserver` | the web server and the live rooms |
| `src`, `index.html`, `print.html`, `guide.html` | the page |
| `src-tauri` | the desktop program |
| `samples` | the 65 examples and their pictures |
| `doc` | tutorial and user's guide with pictures |
| `test` | page and desktop tests |
| `xtask` | the project tool |

## Author

SHKWON (knix008@naver.com)

The 3D view uses three.js (MIT licence, `src/vendor`).
