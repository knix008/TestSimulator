# MyFileExplorer

A file explorer in the form of a desktop widget, for Windows, macOS and Linux. It is written in
Rust from end to end: no web pages, no browser engine, no other language to install. It draws its
own windows without the graphics card, so it stays small.

![The explorer window](doc/images/main.en.png)

- Tabs, several windows, favorites, drives with their free space
- Eight ways to show files, from extra large icons to details, with a slider for the size of icons
- Search over a folder or all fixed disks from an index that is kept up to date with the disk
- Copy, move, rename, trash, undo and redo; drag and drop inside the program and with others
- Tray icon, start with the system, 40 themes, Korean and English
- Opens again where you left it: windows, tabs and the folder used last

Manuals: [Tutorial](doc/Tutorial.en.md) · [User's guide](doc/UsersGuide.en.md) ·
[튜토리얼](doc/Tutorial.md) · [사용 설명서](doc/UsersGuide.md). How it is built inside:
[ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

Needs [Rust](https://rustup.rs). The Windows installer also needs NSIS 3 (`makensis`).

| Windows | Linux, macOS | What it does |
| --- | --- | --- |
| `run.cmd` | `./run.sh` | Builds the program from source and starts it. A copy that already runs ends first. |
| `test.cmd` | `./test.sh` | All tests. Add `unit`, `project` or `desktop` for one group. |
| `build.cmd` | `./build.sh` | The installer for this system, copied to the project folder. |
| `clean.cmd` | `./clean.sh` | Removes everything builds made: all of `target` and the installers. A copy started from there ends first. |

All but `clean` only call `cargo xtask` with the same name. That has a few more:

| Command | What it does |
| --- | --- |
| `cargo xtask clean` | Removes installers and programs but keeps the compiler's cache, so the next build is quick. |
| `cargo xtask memory` | Says how much memory the finished program takes with every local disk indexed. Takes minutes. |
| `cargo xtask icons` | Renders the icon again. |
| `cargo xtask docs` | Takes the pictures in `doc/images` again. |

Settings are in `%APPDATA%\MyFileExplorer` (Windows), `~/Library/Application Support/MyFileExplorer`
(macOS) or `~/.config/MyFileExplorer` (Linux). The search index is in the system's cache folder.
