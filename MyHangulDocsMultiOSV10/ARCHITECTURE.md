# How MyHangulDocs is built

MyHangulDocs is a desktop and web word processor for HWP and HWPX documents. It also edits Markdown, shows PDF
files, and converts between these and other formats.

```
src/            the window: menus, bars, panels, start page, dialogs (plain JavaScript modules, no bundler)
crates/hangulcore       the engine, written from scratch in Rust
crates/hangulcore-wasm  the engine as one WebAssembly file, used by the desktop and by the web version
src-tauri/      the desktop program: files, fonts, printing, keys, AI connections, the MCP server
xtask/          build, test, pictures (`cargo xtask <task>`)
test/           the checks that run in a browser and in the built program
```

## The engine

| Module | Does |
|---|---|
| `model` | The document. Values keep the meaning they have in an HWP 5 file, so nothing is lost on a round trip |
| `hwp` | Reads and writes HWP 5 (compound file, records); passwords; distribution documents |
| `hwp3` | Reads the older HWP 3 files |
| `hwpx` | Reads and writes HWPX (zip, XML) |
| `font` | Character widths and outlines, substitutes for missing fonts |
| `layout` | Breaks lines, places tables and objects, fills columns and pages; the result is a display list |
| `eqn` | Reads and sets equations |
| `edit` | Every change to a document, with undo |
| `pdf` | Writes PDF; draws PDF pages; turns a PDF into an editable document |
| `metafile` | Plays WMF and EMF pictures |
| `convert` | Markdown, HTML, DOCX, ODT, RTF, TXT, CSV, EPUB; reads the older XML form of HWP (`hml`) |
| `samples` | The documents of the start page |
| `api` | One entry: a method name and JSON arguments |

Rules:

- **Units** are 1/7200 inch, as in the file format. Paragraph margins are stored doubled, as in the file.
- **A place in the text** is a JSON array: `[section, paragraph, control, list, paragraph, …, paragraph, offset]`.
- **Paragraphs are shared** (`Arc`). A copy of the whole document costs little, so undo keeps whole documents.
- **The page is a display list.** The window draws it on a canvas and the PDF writer writes it to a file; both show the same.
- **Commands are the only way to change a document.** Menus, keys, the AI assistant, the MCP server and the tests all call
  the same methods of `api`.

## Recorded changes

`DocInfo` holds the list of changes (who, when, inserted or deleted) and the text points to it. HWP, HWPX and DOCX
keep them. Every other format is written as the text reads after the changes: deleted words are left out.
The author record of HWP 5 is not published; `hwp` writes the form that fits the known records.

## Windows

On the desktop, dialogs, menus and the print window are windows of their own (`src/windows.js`, `src/ui/winbridge.js`).
In a browser the same pages open inside the page. The print window serves documents, Markdown, PDF and the guide.

## Checks

| Command | Checks |
|---|---|
| `cargo xtask test --only rust` | the engine, the desktop code and `xtask` |
| `cargo xtask test --only gui` | the page in a browser without a window: `test/checks.js` |
| `cargo xtask test --only desktop` | the built program, with a settings folder of its own and no real printing |
| `cargo xtask shots` | makes the pictures of `doc/` from `test/guide-shots.js` |
