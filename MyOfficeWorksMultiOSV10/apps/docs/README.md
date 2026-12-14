# Create documents (apps/docs)

This folder is **Create documents** (문서 만들기), one of the four functions of MyOfficeWorks 1.0.0 (with Create presentations, Create charts and Create diagrams). Users know the program only as MyOfficeWorks; the old standalone name MyDocs remains in folder, crate, test and build names here. It is a word processor for Windows, macOS, Linux and the web browser. It edits page by page, like a desktop word processor, and starts documents from templates, like a page-layout app. The desktop app is built on Tauri 2. A Rust document engine, **docscore**, reads and writes every file format. It runs inside the desktop app and, in the browser, as WebAssembly. No Node.js is needed to build, run or test it.

## What it does

- **Opens these formats:**
  - Word: `.docx`, `.docm`, `.dotx` and `.doc` (97–2003).
  - Other word processors: `.rtf`, `.odt`, `.ott` and `.pages`.
  - Web and text: `.html`, `.md`, `.txt`.
  - Spreadsheets: `.csv`, `.tsv`, `.xlsx`, `.xls` and `.ods`.
  - Presentations: `.pptx`, `.ppt` and `.odp`.
  - `.epub` and pictures.
- **Saves as:** its own `.mdoc` format, which keeps everything, plus `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, `.epub` and `.dotx`. It also exports PDF from the print window.
- **Drag and drop:** dropping a file onto the window opens it. Dropping a picture onto a document inserts it.
- **Editing:**
  - Styles you can change (or update from a paragraph), character and paragraph formatting, lists and checklists.
  - Tab stops (left, center, right, decimal, with leaders) set on the ruler or in a dialog.
  - Tables: merge, split and sort.
  - Pictures and shapes, placed in line, wrapped or behind or in front of the text; copied to and from other programs through the clipboard.
  - Equations written in LaTeX in an equation editor that stays open, saved to Word as real equations.
  - Symbols.
  - Drop caps, keep with next, hyphenation.
  - AutoCorrect and AutoFormat as you type: symbols, dashes, quotes, lists and links.
  - Links, bookmarks and cross-references.
  - Footnotes and endnotes.
  - A table of contents, numbered captions and a table of figures, index entries and an index.
  - Sources, citations and a bibliography in APA, MLA, Chicago or IEEE style, kept in Word files as Word's own.
  - Headers and footers with fields, a different first page and different odd and even pages.
  - Page setup: paper, orientation, margins, columns, page colour and line numbers; section breaks give part of a document a page setup of its own.
- **Review:** tracked changes, comments with replies, spelling, word count and read aloud (with the word being read highlighted).
- **View:** print or web layout, focus mode, zoom, formatting marks, an outline and page thumbnails, and an inspector panel.
- **Inside MyOfficeWorks:** the function's own start page is never shown. It opens straight to a new or opened document; Home in the title row, or closing the last document, goes back to the MyOfficeWorks start screen, whose Examples card opens the examples. Templates and recent files are in the File menu. The welcome window shows only on the MyOfficeWorks start screen.
- **Settings:** the function's Settings window holds only its own items (General, Typing, New documents, Files). Theme (including a random theme), language, the start screen, pop-up windows and the 3D screen change are common settings in the start screen's Settings window; **Open common settings** at the top of the General tab goes there. **Reset to defaults** resets only the function's own items. There is no custom theme; the toolbar and status bar theme and language buttons change the common value for every function.
- **Look and language:** 40 themes, and Korean or English, shared by every function.
- **Undo and redo** cover every edit.

The user's guide is [USERSGUIDE.md](USERSGUIDE.md). The full text is [doc/UsersGuide.md](doc/UsersGuide.md) in Korean and [doc/UsersGuide.en.md](doc/UsersGuide.en.md) in English. The program shows it in its own window (Help → User guide, F1).

## Requirements

- Rust (stable), from https://rustup.rs.
- The Tauri CLI, but only for installers and the desktop tests: `cargo install tauri-cli`.
- The platform's WebView:
  - Windows: WebView2. It comes with Windows 11.
  - macOS: WebKit. Nothing to install.
  - Linux: `libwebkit2gtk-4.1-dev` and the other Tauri prerequisites.
- The browser tests need Microsoft Edge or Google Chrome.

## Commands

Run every command from this folder. `cargo xtask` is the project's own tool, written in Rust in `xtask/`.

| Command | What it does |
|---|---|
| `cargo xtask start` | The desktop app, its page served from the sources (reload to see an edit) |
| `cargo xtask serve [--dist]` | The web app in your browser, at http://127.0.0.1:1530 or the next free port |
| `cargo xtask wasm [--force]` | The Rust core for the browser → `public/docscore.wasm` |
| `cargo xtask web` | The web build → `dist/` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | Installers, in `release/` and copied to this folder |
| `cargo xtask icons` | `assets/icon.svg` and `assets/mdoc.svg` → every icon size and format |
| `cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]` | Every test, with a coloured summary |
| `cargo xtask clean [--all]` | Deletes what builds and tests leave behind |

The same jobs as double-clickable scripts:

| Script | Builds |
|---|---|
| `build-win.cmd` | Windows installer (`MyDocs-Setup-<version>.exe`, NSIS) |
| `build-mac.sh` | macOS app and `.dmg` (run on a Mac) |
| `build-linux.sh` | `.deb`, `.rpm` and `.AppImage` (run on Linux) |
| `build-web.cmd`, `build-web.sh` | The web app as a zip for any static web server |
| `clean.cmd`, `clean.sh` | Back to the sources. These need no Rust; they delete the folders themselves |

## Tests

`cargo xtask test` runs three categories and ends with one summary table. Results are also written to `test-results/results.json` and `test-results/report.txt`.

- **rust**: the docscore unit and integration tests, plus the WebAssembly ABI, the desktop backend and the xtask tool. Each one also checks that it builds without warnings. The Office fixtures in `crates/docscore/tests/fixtures` are real Word, Excel and PowerPoint files. `scripts/make-office-fixtures.ps1` made them.
- **gui**: the app runs from its sources in a headless Edge or Chrome. `test/checks.js` drives it with about 175 checks. Every command in the menus and toolbars has a check of its own (`cmd <group> › <id>`), and a coverage check fails if a command is added without one. The rest cover editing, reviewing, layout, files, the start page, the screen change and the window.
- **desktop** (Windows): the release app is built and started with a throw-away WebView2 profile. The same checks run inside it. Checks that drive in-page dialogs only run in the browser, because the desktop shows those dialogs as windows of their own; the desktop shows them as SKIP. Then it writes files to disk in every format and reads them back, and checks the dialog windows. Set `MYDOCS_E2E_EXE` to test an exe that is already built.

## Layout

| Folder | Contents |
|---|---|
| `crates/docscore` | The document model, every importer and exporter, templates, the editor bridge |
| `crates/docscore-wasm` | docscore for the browser (a JSON ABI) |
| `src-tauri` | The desktop app: windows, files, fonts, printing, window state |
| `src` | The interface (plain JavaScript modules, no bundler) |
| `doc` | The user's guide (Korean and English) |
| `assets` | The program icon and the `.mdoc` file icon (SVG sources and every generated size) |
| `test` | The GUI checks |
| `xtask` | The project tool: dev server, builds, icons, tests |

How the parts fit together is described in [ARCHITECTURE.md](ARCHITECTURE.md).
