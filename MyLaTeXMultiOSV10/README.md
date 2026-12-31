# MyLaTeX

An editor for LaTeX documents on Windows, macOS, Linux and in the web browser. Write at the left, see the typeset pages beside it. A typesetting engine comes with it, packages are installed by themselves, and Korean works without any preparation.

The core is written in Rust. It runs as WebAssembly in the window and natively in the desktop program and the server.

![The editor](doc/images/en/window.png)

## What it does

- **Editor**: completion, folding, problems shown while you write, find and replace in the whole project, go to a label or a source, properties of what the caret is in.
- **Typesetting**: the Tectonic engine is built in; pdfLaTeX, XeLaTeX and LuaLaTeX of an installed TeX can be chosen. Text that is not saved is typeset, too, and nothing is written to your files.
- **Preview** beside the text or in its own window. Text and pages find each other.
- **Formula editor**: write formulas as they look, with a keyboard or with buttons.
- **Tables, pictures (EPS too), sources (BibTeX), fonts of the system** in windows of their own.
- **Packages**: installed when a document needs them; search, install, reinstall and remove them in the settings.
- **Export**: PDF, PostScript, EPS, PNG, Word, HTML, Markdown, plain text, ZIP.
- **Print window** with the printer, paper, pages, scaling, several pages on a sheet, booklets and a preview.
- **Start page** with 48 examples (journal and conference formats among them) in Korean and English.
- **AI assistant** that changes the text, typesets it and mends the errors; other AI programs can connect with MCP (desktop).
- **Web server** with accounts, sharing and several people writing in the same text.

Read the [User's Guide](doc/UsersGuide.en.md) ([한국어](doc/UsersGuide.md)), the [Tutorial](doc/Tutorial.en.md) ([한국어](doc/Tutorial.md)) and the [server guide](doc/Server.en.md) ([한국어](doc/Server.ko.md)).

## Build

You need Rust (stable) with the target `wasm32-unknown-unknown`, and the Tauri command line tool for installers. Node.js is not needed. The first build downloads the engine and its files.

Scripts in this folder do the usual work: double-click the `.cmd` files on Windows, run the `.sh` files on macOS and Linux.

| Script | Result |
|---|---|
| `run` | builds and starts the desktop program from the sources |
| `run-web` | the web version in your browser |
| `build-win.cmd`, `build-mac.sh`, `build-linux.sh` | the installer of that system, in this folder and in `release/` |
| `build-web` | the server with its page as a zip file |
| `test` | every test |
| `clean` | removes everything builds and tests made |

They call `cargo xtask`, which can do more:

| Command | Result |
|---|---|
| `cargo xtask start` | builds and starts the desktop program |
| `cargo xtask serve` | the web version for yourself |
| `cargo xtask build win` / `mac` / `linux` / `web` | the installer or the server |
| `cargo xtask test` | every test: `rust`, `samples`, `gui`, `desktop` (`--only`, `--skip`, `--filter`) |
| `cargo xtask samples` / `thumbs` / `icons` / `shots` | checks the examples, makes their pictures, the icons, the pictures of the guide |
| `cargo xtask kit` | fetches the engine and its files |

## Folders

| Folder | What is in it |
|---|---|
| `crates/latexcore` | reads LaTeX, logs, BibTeX and SyncTeX; formulas; PDF pages; PS, EPS, Word, HTML and Markdown |
| `crates/latexcore-wasm` | the same for the window |
| `crates/texbuild` | runs the engines, keeps packages, projects and earlier versions |
| `crates/server` | the web server |
| `src` | the window: plain JavaScript modules and CSS |
| `src-tauri` | the desktop program |
| `assets`, `samples`, `doc` | icons and fonts, the 48 examples, the guides |
| `test`, `xtask` | checks and development commands |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it fits together. The licences of what comes with the program are in [doc/licenses](doc/licenses/README.md).
