# MyHangulDocs

An editor for HWP and HWPX documents on Windows, macOS, Linux and in the web browser. It also edits Markdown, reads and writes PDF, converts between them and other formats, and lets AI models do the work with the same commands the menus use.

The document engine is written from scratch in Rust. It runs as WebAssembly in the window, so the desktop program and the web version behave the same.

![The editor](doc/images/en/window.png)

## What it does

- **HWP and HWPX**: reads and writes both, HWP 3.0 and the older XML form (HML) can be read. Text, styles, numbering, tables, pictures (WMF and EMF too), shapes, text art, equations, charts, fields, forms, notes, columns, sections, headers, master pages, memos, recorded changes, passwords.
- **Other formats**: DOCX, ODT, RTF, HTML, EPUB, Markdown, plain text and PDF, both ways. CSV can be opened.
- **Markdown editor** with preview, tables, equations and pictures.
- **Start page** with 40 examples (also in `samples/`).
- **Panels** at the left, right and bottom, each with a button to fold it.
- **Print window** of its own: printer, paper, range, scaling, several pages on a sheet, booklet, watermark, preview. Printing starts at once.
- **AI assistant**: Claude by default; OpenAI, Gemini, Mistral, DeepSeek, OpenRouter, Ollama, LM Studio or any address that speaks the same language. Keys are kept in the password store of the system.
- **MCP server** (desktop): other AI programs can read and change the open documents.
- Korean and English, light, dark and high-contrast themes, macros, mail merge.

Read the [User's Guide](doc/UsersGuide.en.md) ([한국어](doc/UsersGuide.md)) and the [Tutorial](doc/Tutorial.en.md) ([한국어](doc/Tutorial.md)).

## Build

You need Rust (stable) with the target `wasm32-unknown-unknown`, and the Tauri command line tool for installers. Node.js is not needed.

Scripts in this folder do the usual work: double-click the `.cmd` files on Windows, run the `.sh` files on macOS and Linux.

| Script | Result |
|---|---|
| `run` | builds and starts the desktop program from the sources |
| `run-web` | the web version in your browser |
| `build-win.cmd`, `build-mac.sh`, `build-linux.sh` | the installer of that system, in this folder and in `release/` |
| `build-web` | the web version as a zip file |
| `test` | every test |
| `clean` | removes everything builds and tests made, installers too; the sources, `samples/`, `assets/` and `doc/` stay |

They call `cargo xtask`, which can do more:

| Command | Result |
|---|---|
| `cargo xtask start` | builds and starts the desktop program |
| `cargo xtask serve` | the web version at <http://127.0.0.1:1546> |
| `cargo xtask build win` | the Windows installer, copied to this folder |
| `cargo xtask build mac` / `linux` | the same on those systems |
| `cargo xtask web` | the web version as files in `dist/` |
| `cargo xtask test` | every test: engine, page, desktop (`--only rust`, `gui` or `desktop`) |
| `cargo xtask samples` / `thumbs` / `icons` / `shots` | makes `samples/`, the pictures of the start page, the icons, the pictures of the guide |

## Folders

| Folder | What is in it |
|---|---|
| `crates/hangulcore` | the engine: formats, layout, drawing, editing |
| `crates/hangulcore-wasm` | the engine for the window |
| `src` | the window: plain JavaScript modules and CSS |
| `src-tauri` | the desktop program: files, fonts, printing, keys, AI connection, MCP |
| `assets` | icons, fonts, pictures of the examples |
| `samples` | the 40 examples as files |
| `doc` | guide and tutorial |
| `test`, `xtask` | checks and development commands |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it fits together.

## Good to know

- Lines can break differently when the fonts of a document are not installed.
- Recorded changes in HWP files are written after the known form of the records, which is not fully published. They are kept in HWPX and DOCX files as the open standards say.
