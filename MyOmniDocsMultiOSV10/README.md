# MyOmniDocs

MyOmniDocs is an office suite for Windows, macOS, Linux and the web browser. It has four editors in one window: a word processor, a spreadsheet editor, a presentation editor and a PDF viewer and editor. Each open file is a tab, and the menus, toolbars and panels follow the editor of the active tab. The desktop app is built on Tauri 2. Four Rust cores read and write every file format: **docscore** (documents, also HWP and HWPX), **sheetcore** (spreadsheets), **slidecore** (presentations) and **pdfcore** (PDF). They run inside the desktop app and, in the browser, as one WebAssembly module. No Node.js is needed to build, run or test MyOmniDocs.

## What it does

### Documents (the word processor)

It edits page by page, like a desktop word processor, and starts documents from templates, like a page-layout app.

- **Opens:**
  - DOCX files: `.docx`, `.docm`, `.dotx`, `.dotm`, and DOC (97–2003) binary: `.doc`, `.dot`.
  - HWP documents (`.hwp`, HWP 5.0 binary) and HWPX documents (`.hwpx`).
  - OpenDocument text (`.odt`, `.ott`, `.fodt`) and rich text (`.rtf`).
  - Web and text: `.html`, `.htm`, `.xhtml`, `.md`, `.txt`, `.json`, `.xml`.
  - `.epub` and pictures.
- **Saves as:** its own `.odocx` format, which keeps everything, plus `.docx`, `.dotx`, `.odt`, `.hwpx`, `.hwp`, `.rtf`, `.html`, `.md`, `.txt` and `.epub`. It also exports PDF from the print window.
- **Editing:**
  - Styles you can change (or update from a paragraph), character and paragraph formatting, lists and checklists.
  - Tab stops (left, center, right, decimal, with leaders) set on the ruler or in a dialog.
  - Tables: merge, split and sort.
  - Pictures and shapes, placed in line, wrapped or behind or in front of the text; copied to and from other programs through the clipboard.
  - Equations written in LaTeX in an equation editor that stays open, saved to DOCX files as real equations.
  - Symbols.
  - Drop caps, keep with next, hyphenation.
  - AutoCorrect and AutoFormat as you type: symbols, dashes, quotes, lists and links.
  - Links, bookmarks and cross-references.
  - Footnotes and endnotes.
  - A table of contents, numbered captions and a table of figures, index entries and an index.
  - Sources, citations and a bibliography in APA, MLA, Chicago or IEEE style, kept in DOCX files in that format's own citation fields.
  - Headers and footers with fields, a different first page and different odd and even pages.
  - Page setup: paper, orientation, margins, columns, page color and line numbers; section breaks give part of a document a page setup of its own.
- **Review:** tracked changes, comments with replies, spelling, word count and read aloud (with the word being read highlighted).
- **View:** print or web layout, focus mode, zoom, formatting marks, an outline and page thumbnails, and an inspector panel.

### Spreadsheets

- **Opens:** `.xlsx`, `.xlsm`, `.xltx`, `.xls`, `.ods`, `.csv` and `.tsv`.
- **Saves as:** `.xlsx`, `.xls` (the 97–2003 binary format), `.ods`, `.csv` and `.tsv`. It also exports `.html` (one table per sheet) and PDF from the print window. CSV and TSV hold one sheet: the active one.
- **Editing:**
  - Formulas with several hundred functions (math, statistics, text, date and time, lookup, logic with LET and LAMBDA, financial, engineering, information), dynamic arrays that spill, and a function list with descriptions.
  - Number formats (general, number, currency, accounting, dates, time, percent, fraction, scientific, text, and your own codes).
  - Fonts, fills, borders, alignment, wrapping, merged cells.
  - Rows and columns: insert, delete, height and width, AutoFit, hide.
  - Sheets: add, rename, tab color, duplicate, move, hide, delete.
  - Sort, filter, remove duplicates, text to columns, data validation, defined names.
  - Conditional formatting: rules, color scales, data bars and icons.
  - Charts (column, bar, line, area, pie, doughnut, scatter, radar), pictures, comments and hyperlinks.
  - Freeze panes, gridlines, fill down and right, paste special, the format painter.
  - Pivot tables: rows, columns, values (sum, count, average, minimum, maximum) and filters, on a new or an existing sheet; refresh and change them in the field panel. They are saved in `.xlsx` as real pivot tables.
  - Sparklines (line, column, win/loss) drawn inside a cell.
  - What-if analysis: Goal Seek, the Scenario Manager with a summary report, and one- and two-variable data tables.
  - Grouping rows and columns (outline levels 1–8) with +/− buttons and level buttons, and Subtotal.
  - Sheet protection (with an optional password and the actions still allowed), locked and unlocked cells, and workbook structure protection.
- Templates on the start page.

### Presentations

- **Opens:** `.pptx`, `.pptm`, `.ppsx`, `.potx`, `.ppt` (binary: text, basic shapes, pictures and notes) and `.odp`.
- **Saves as:** `.pptx`, `.odp`, `.ppsx` and `.potx`. It also exports PDF from the print window.
- **Editing:**
  - Nine slide layouts, themes, backgrounds and slide sizes (16:9, 4:3, 16:10, A4).
  - Text boxes, the preset shapes (drawn from the same geometry the file stores), lines and arrows, pictures, tables and charts.
  - Font and paragraph formatting, bullets and numbering, fill, outline and shadow.
  - Arrange, group, rotate, flip, align and distribute, lock.
  - Transitions and click animations, hidden slides, speaker notes.
  - A slide show: full screen, from the beginning (F5) or from the current slide (Shift+F5).
  - Slides from an outline.
- Templates on the start page.

### PDF

- **Opens:** `.pdf`, also password-protected ones.
- **Saves as:** `.pdf`. It also exports the text (`.txt`) and a page as a picture, and can turn a PDF into an editable document.
- **Viewing:** pages drawn by the Rust core, text you can select and copy, search, bookmarks, thumbnails, zoom and fit.
- **Annotating:** highlight, underline, strikethrough, squiggly underline, sticky notes, text boxes, pen, rectangles, ellipses, lines, arrows, stamps, redaction and an eraser. Annotations are saved as real PDF annotations.
- **Pages:** insert blank pages, pages from another PDF or pictures; duplicate, delete, rotate, move and crop; add a watermark or page numbers.
- **Tools:** merge PDFs, split a PDF, extract pages, document properties. **New PDF** makes one from pictures.

### Everywhere

- **Drag and drop:** dropping a file onto the window opens it in the right editor. Dropping a picture onto a document or a slide inserts it.
- **Start page:** new documents of every kind, templates and recent files. Choosing one moves the window in 3D to the editor. There are 13 movements, plus random and none. Each can have its own duration, speed curve and depth. You choose one with a live preview, either on the start page or in Settings.
- **Look and language:** 40 themes plus your own, and Korean or English.
- **Undo and redo** cover every edit in every editor.

The user's guide is [USERSGUIDE.md](USERSGUIDE.md). The full text is [doc/UsersGuide.md](doc/UsersGuide.md) in Korean and [doc/UsersGuide.en.md](doc/UsersGuide.en.md) in English. The app shows it in its own window (F1). A step-by-step tutorial is in [doc/Tutorial.md](doc/Tutorial.md) (Korean) and [doc/Tutorial.en.md](doc/Tutorial.en.md) (English).

## Requirements

- Rust (stable), from https://rustup.rs.
- The Tauri CLI, but only for installers and the desktop tests: `cargo install tauri-cli`.
- The platform's WebView:
  - Windows: WebView2. It comes with Windows 11.
  - macOS: WebKit. Nothing to install.
  - Linux: `libwebkit2gtk-4.1-dev` and the other Tauri prerequisites.
- The browser tests, `shots` and `thumbs` need a headless Chromium-based browser installed.

## Commands

Run every command from this folder. `cargo xtask` is the project's own tool, written in Rust in `xtask/`.

| Command | What it does |
|---|---|
| `cargo xtask start` | The desktop app, its page served from the sources (reload to see an edit) |
| `cargo xtask serve [--dist] [--open]` | The web app in your browser, at http://127.0.0.1:1530 or the next free port (`--dist`: the built `dist/`; `--open`: opens the browser on it) |
| `cargo xtask wasm [--force]` | The Rust cores for the browser → `public/docscore.wasm` |
| `cargo xtask web` | The web build → `dist/` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | Installers, in `release/` and copied to this folder |
| `cargo xtask icons` | `assets/icon.svg` and `assets/odocx.svg` → every icon size and format |
| `cargo xtask shots` | The user's guide pictures → `doc/images/<ko\|en>/*.png` |
| `cargo xtask thumbs` | The start page's template pictures → `public/templates/<ko\|en>/*.png` |
| `cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]` | Every test, with a colored summary |
| `cargo xtask clean [--all]` | Deletes what builds and tests leave behind |

The same jobs as double-clickable scripts:

| Script | Does |
|---|---|
| `run.cmd`, `run.sh` | Runs the desktop app straight from the sources (`cargo xtask start`) |
| `run-web.cmd`, `run-web.sh` | Runs the web app and opens it in your browser (`cargo xtask serve --open`) |
| `build-win.cmd` | Windows installer (`MyOmniDocs-Setup-<version>.exe`, NSIS) |
| `build-mac.sh` | macOS app and `.dmg` (run on a Mac) |
| `build-linux.sh` | `.deb`, `.rpm` and `.AppImage` (run on Linux) |
| `build-web.cmd`, `build-web.sh` | The web app as a zip for any static web server |
| `clean.cmd`, `clean.sh` | Back to the sources. These need no Rust; they delete the folders themselves |

## Tests

`cargo xtask test` runs three categories and ends with one summary table. Results are also written to `test-results/results.json` and `test-results/report.txt`. `--only` and `--skip` pick categories; `--filter text` runs only the GUI and desktop checks whose name contains the text.

- **rust**: `cargo test` for each crate: docscore (every reader and writer, the editor's HTML, templates), pdfcore, sheetcore, slidecore, omnicore (the router), docscore-wasm, the desktop host and the xtask tool. Each one also checks that it builds without warnings. The fixtures in `crates/docscore/tests/fixtures` are real DOCX, DOC, RTF, ODT, XLSX, XLS, ODS, PPTX, PPT and ODP files made by desktop office programs (`scripts/make-office-fixtures.ps1`).
- **gui**: the app runs from its sources in a headless Chromium-based browser. `test/checks.js` drives it one check at a time, and loads the spreadsheet and presentation command checks from `test/checks-sheet.js` and `test/checks-slide.js`. Every command in the menus and toolbars of every editor has a check of its own (`cmd <group> › <id>`), and a coverage check fails if a command is added without one. Another check fails if two commands of the same office editor share an icon. The rest cover editing, reviewing, layout, files, the start page, the screen change and the window.
- **desktop** (Windows): the release app is built and started with a throw-away WebView2 profile. The same checks run inside it. Checks that drive in-page dialogs only run in the browser, because the desktop shows those dialogs as windows of their own; the desktop shows them as SKIP. Then it writes documents to disk in every word-processor format (`.odocx`, `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, `.epub`) and reads them back, and checks the Settings and About windows. Set `MYOMNIDOCS_E2E_EXE` to test an exe that is already built.

## Layout

| Folder | Contents |
|---|---|
| `crates/docscore` | The document model, every document importer and exporter (with HWP and HWPX), templates, the editor bridge |
| `crates/sheetcore` | The workbook model, the formula engine, number formats, editing operations with undo, spreadsheet files ([API.md](crates/sheetcore/API.md)) |
| `crates/slidecore` | The presentation model, presentation files, themes, layouts, templates, preset shape geometry ([API.md](crates/slidecore/API.md)) |
| `crates/pdfcore` | PDF rendering, text, search, annotations, page editing, merge and split ([API.md](crates/pdfcore/API.md)) |
| `crates/omnicore` | One `{method, args}` entry point that routes each call to the right core |
| `crates/docscore-wasm` | omnicore for the browser (a JSON ABI) → `public/docscore.wasm` |
| `src-tauri` | The desktop app: windows, files, fonts, printing, clipboard, window state |
| `src` | The interface (plain JavaScript modules, no bundler): `app.js` and the shell |
| `src/editor` | The word processor: pages, formatting, tables, review, find, undo |
| `src/sheet` | The spreadsheet editor and its commands |
| `src/slide` | The presentation editor, slide drawing, the slide show and its commands |
| `src/pdf` | The PDF editor and its commands |
| `src/office` | What the spreadsheet, presentation and PDF editors share: charts, panels, dialogs |
| `src/ui` | Panels, dialogs, menus, the ruler, the start page, the 3D change |
| `src/i18n` | The Korean and English words |
| `src/domain` | Settings and the symbol history |
| `src/platform` | `core(method, args)`, files and windows, desktop or browser |
| `doc` | The user's guide and the tutorial (Korean and English), with their pictures |
| `assets` | The program icon and the `.odocx` file icon (SVG sources and every generated size) |
| `test` | The GUI checks, and the scenes for `shots` and `thumbs` |
| `xtask` | The project tool: dev server, builds, icons, pictures, tests |

How the parts fit together is described in [ARCHITECTURE.md](ARCHITECTURE.md).
