# How MyLaTeX fits together

```
  window (src/, JavaScript)
     │  call(method, arguments, bytes)          crates/latexcore as WebAssembly: texts, formulas, PDF pages
     │  ask(method, arguments, bytes)           files, typesetting, packages
     ├── desktop: src-tauri ──┐
     └── web: crates/server ──┴── crates/texbuild (Desk) ── engine (Tectonic, or an installed TeX)
```

The window is the same everywhere. Only `src/platform/` knows whether it talks to the desktop program or to a server.

## crates/latexcore

One entrance, `App::call(method, arguments, bytes)` in `api.rs`. Everything in it is computed, nothing reads files.

| Module | Work |
|---|---|
| `lex`, `read`, `project` | tokens; headings, labels, packages, mistakes of a file; the files of a project together |
| `complete`, `format`, `count`, `table`, `bib` | completion, tidying, statistics, tables, BibTeX |
| `math`, `formula` | formulas as MathML, and with places for the caret of the formula editor |
| `log`, `synctex` | messages of the engine with their lines; text ↔ page |
| `pdf`, `ps`, `sheets` | drawing pages, words on them; PostScript and EPS; sheets for printing |
| `doc`, `export`, `docx` | the document as a tree, then HTML, Markdown and Word |

`doc.rs` does not typeset. It reads the source, follows the author's own commands, counts sections, figures and formulas, and resolves references. Drawings (TikZ) cannot be read this way: `export_read` returns a small document with all of them, which is typeset, and `export_write` puts its pages in as pictures.

## crates/texbuild

- `desk.rs`: every request that touches the disk. Paths stay inside the project folder. Changed and removed files are kept for a while.
- `build.rs`: one typesetting. Runs the engine, BibTeX and the index as often as needed, reads the log, fetches missing packages and tries again. The output goes to a folder of the program, never beside the sources.
- `store.rs`, `trial.rs`: packages from the TeX Live network archive, checked against their sums.
- `guard.rs`: the engine's process can write only to its output folder (Windows: low integrity; Linux: Landlock; macOS: sandbox). A server refuses to typeset without it.
- `fonts.rs`: the fonts of the system and of the project.
- `ps.rs`: PostScript and EPS → PDF, in Rust.

**Text that is not saved.** The window sends the changed texts along with `build`. They are written into the output folder (`over`), which is searched before the project. Messages and SyncTeX name the project's files again afterwards. So typesetting never saves anything, and closing can still ask.

## crates/server

One program without a database. `keep.rs` holds accounts, sessions (only digests), projects and links in one JSON file; `live.rs` joins those who write in the same text (operational changes in the format of the editor, over a WebSocket); `api.rs` decides who may do what before a request reaches the desk. [doc/Server.en.md](doc/Server.en.md) tells how to run it behind an HTTPS proxy.

## src

| File | Work |
|---|---|
| `app.js` | the documents and what can be done with them |
| `commands.js` | every command once: names, picture, keys, when it can be used; menus and bars are made from it |
| `inserts.js` | what the insert buttons put in, with the packages they need |
| `texeditor.js`, `texlang.js` | the text editor (CodeMirror) and LaTeX in it |
| `preview.js`, `previewwindow.js`, `pages.js`, `pdfview.js` | the pages, beside the text or in a window |
| `windows/` | formula editor, tables, sources, fonts, characters, packages, settings, printing |
| `ui/` | dialogs, menus, tooltips, panels |
| `ai/` | the assistant and its tools; the desktop offers the same tools with MCP |

On the desktop, dialogs and menus are windows of their own (`ui/winbridge.js`); in a browser they lie over the page. Both are drawn by the same code.

## Tests

`cargo xtask test` runs four groups. Everything that can be called has to be tested, and tests make sure of it:

- `crates/latexcore/tests/methods.rs`, `crates/texbuild/tests/fetch.rs` and the tests of `crates/server/src/api.rs` read the list of methods from the source and fail when one is not called.
- `test/checks.js` fails when a command has no check. The checks run in a headless browser on the real server, and again in the built desktop program.
- `crates/latexcore/tests/samples.rs` exports all 48 examples in both languages; `cargo xtask test --only samples` typesets them.

Tests keep their data in folders of their own (`MYLATEX_CONFIG_DIR`, `MYLATEX_DATA`) and print into a folder (`MYLATEX_PRINT_DIR`).
