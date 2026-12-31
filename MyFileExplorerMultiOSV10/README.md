# MyFileExplorer

A file explorer in the form of a desktop widget, for Windows, macOS and Linux. The program is
written in Rust (Tauri 2); its windows are plain HTML, CSS and JavaScript without a framework.

![The explorer window](doc/images/main.en.png)

- Tabs, several windows, list and icon view, favorites, drives with their free space
- Search over a folder or all fixed disks from an index in memory, kept up to date with the disk
- Copy, move, rename, trash, undo and redo; drag and drop inside the program and with others
- Tray icon, start with the system, 40 themes, Korean and English
- Opens again where you left it: windows, tabs and the folder used last

Manuals: [Tutorial](doc/Tutorial.en.md) · [User's guide](doc/UsersGuide.en.md) ·
[튜토리얼](doc/Tutorial.md) · [사용 설명서](doc/UsersGuide.md). How it is built inside:
[ARCHITECTURE.md](ARCHITECTURE.md).

## Commands

Needs Node.js 22+, Rust, and the [system packages Tauri asks for](https://tauri.app/start/prerequisites/).

| Command | What it does |
| --- | --- |
| `npm install` | Fetches the build tool. Needed once. |
| `npm start` | Runs the program from source. |
| `npm test` | All tests. `test:rust`, `test:pages` and `test:desktop` run one group. |
| `npm run build:win` | Windows installer, copied to the project root. Also `build:linux`, `build:mac`; each on its own system. |
| `npm run clean` | Removes everything a build made: installers in the root, bundles, programs, staged pages, generated schemas and test reports. The compiler's cache stays, so the next build is quick. |
| `npm run clean:all` | Also removes the compiler's cache (all of `src-tauri/target`) and `node_modules`. |
| `npm run icons` | Renders the icon again (Python with Pillow and NumPy). |
| `npm run docs` | Takes the pictures in `doc/images` again. |

Settings are in `%APPDATA%\MyFileExplorer` (Windows), `~/Library/Application Support/MyFileExplorer`
(macOS) or `~/.config/MyFileExplorer` (Linux). The search index is in the system's cache folder.
