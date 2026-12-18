# MyOmniDocs architecture

MyOmniDocs has three layers:

- **Four Rust cores** and a router. **docscore** holds the document model, reads and writes every document format (with HWP and HWPX) and holds the document templates. **sheetcore** is the spreadsheet engine: the workbook, formulas, number formats and spreadsheet files. **slidecore** holds the presentation model and presentation files. **pdfcore** renders and edits PDF files. **omnicore** is the one entry point that sends each call to the right core.
- **A thin desktop host** (Tauri 2, Rust). It handles windows, files, fonts, the clipboard and printing.
- **The interface.** Plain JavaScript modules loaded straight from `src/`, with no bundler and no Node.js. The word processor edits the document as HTML; the spreadsheet, presentation and PDF editors draw their own views.

The interface talks to the cores through one call, `core(method, args)`. On the desktop that call goes to the host, which runs omnicore natively. In the browser the same Rust code runs as one WebAssembly module.

```text
            ┌───────────────────────── src/ (JavaScript, the page) ─────────────────────────┐
            │ app.js: state, tabs, commands, menus, toolbars, panels, start page, settings  │
            │ editor/: the word processor — docview · format · tables · review · find ·     │
            │          history (undo)                                                       │
            │ sheet/: sheeteditor · sheetui · refs      slide/: slideeditor · slideui ·     │
            │ pdf/: pdfeditor · pdfui                          render · slideshow           │
            │ office/: chart · common · panel           ui/: dialogs, inspector, ruler, …   │
            │ platform/native.js: core(method, args) · files · windows                      │
            └───────────────┬────────────────────────────────────────┬──────────────────────┘
               desktop      │ invoke('core_call')                    │ browser: platform/core.js
                            ▼                                        ▼
            src-tauri (Tauri 2) ─────▶ omnicore ◀───── docscore-wasm (JSON ABI) ── docscore.wasm
            files, fonts, printing,        │  method prefix picks the core
            clipboard, windows             │
                     ┌───────────────┬─────┴─────────┬───────────────┐
                     ▼               ▼               ▼               ▼
                 docscore        sheetcore       slidecore        pdfcore
                 (no prefix)     sheet.*         slide.*          pdf.*
                 documents,      workbook,       slides, pptx,    render, text,
                 HWP/HWPX,       formulas,       odp, ppt,        annotations,
                 templates       xlsx/ods/xls/   themes,          pages, merge,
                                 csv/html        layouts          split
```

## omnicore (crates/omnicore)

`omnicore::call(method, args)` is the only door. The method's prefix, the part before the first dot, picks the core:

| Method | Core |
|---|---|
| `pdf.*` | `pdfcore::api::call` |
| `slide.*` | `slidecore::api::call` |
| `sheet.*` | `sheetcore::api::call` |
| anything else (no prefix, or an unknown one) | `docscore::api::call` |

`call_json(request)` takes `{"method", "args"}` as JSON text and answers `{"ok": value}` or `{"error": "message"}`. The WebAssembly module uses it. The desktop host calls `call` directly.

## docscore (crates/docscore)

| Module | Role |
|---|---|
| `lib.rs` | `detect` (the format from the bytes first, the name second), `import`, `export`, `formats` (what can be read and written) |
| `model.rs` | `Document`: meta, page setup, blocks (paragraph, table, page break, rule, TOC), headers and footers, notes, comments, sources, look. Also the JSON the interface exchanges (camelCase). Lengths are in points and the page is in millimetres |
| `import/` | `docx` (also docm/dotx), `doc` (DOC (97–2003) binary through cfb), `hwp` (HWP 5.0 binary), `hwpx`, `hwpdoc` (what the HWP and HWPX readers share), `rtf`, `odf` (odt/ott/odp), `html`, `markdown` (pulldown-cmark), `text`, `csv`, `sheet` (xlsx/xls/ods through calamine), `pptx`, `ppt`, `epub`, and one more ZIP-package word-processor format. `mod.rs` holds them together |
| `export/` | `docx` (also dotx), `odt` (with `odf_shapes` for drawn shapes), `hwpx`, `hwp` (with `hwpplan`, what the two HWP writers share), `rtf`, `html`, `markdown`, `text` (also CSV of the tables), `epub` |
| `odocx.rs` | `.odocx`: a ZIP holding `mimetype`, `manifest.json`, `document.json` (the model) and `media/` (pictures stored once). Lossless |
| `editor.rs` | `toEditor` / `fromEditor`: the model to the editor's HTML parts and back (body, headers, footers, notes). The markup is what `export/html.rs` writes and `import/html.rs` reads, so styles, fields, notes, comments and tracked changes survive editing |
| `math.rs` | Equations: LaTeX parsed into a small tree, written as MathML for the screen and as the equation markup of DOCX files |
| `shapes.rs` | How a drawn shape looks on a page (HTML export, printing) |
| `citation.rs` | Sources, citations and the bibliography (APA, MLA, Chicago, IEEE) |
| `templates.rs` | The start page's document templates, as models |
| `api.rs` | `call(method, json)`: detect, import, export, fromHtml, toHtml, toEditor, fromEditor, stats, templates, template, formats, new, version, citations, texToMathml, markdownToHtml |

docscore can also read spreadsheets and presentations into a document. The app does not use that path for opening files: it sends `.xlsx`, `.pptx` and the rest to their own editors (see "How app.js hosts the editors").

## sheetcore (crates/sheetcore)

The engine is stateful: `sheet.open` or `sheet.new` returns an `id`, and every later call names it. The core keeps the workbook and its undo history; the page only shows what the core sends back. The methods and the JSON are in [crates/sheetcore/API.md](crates/sheetcore/API.md).

| Module | Role |
|---|---|
| `api.rs` | `call(method, args)`: new, open, templates, template, close, snapshot, apply, undo, save, stats, evaluate, find, replace, functions, formatSample, text, parseClipboard, goalSeek, pivotFields |
| `workbook.rs` | A workbook: the document, its styles, undo history and recalculation |
| `model.rs`, `value.rs`, `addr.rs` | The workbook model, cell values and error codes, A1 addresses |
| `ops.rs` | Editing operations (`sheet.apply`): each change is a list of ops, and the reply is the changed cells (a `Delta`) |
| `formula/` | The formula language: `lexer`, `parser` (text → expression), `print` (expression → text), `adjust` (references moved when rows, columns, cells or sheets change) |
| `eval/` | The evaluator and its functions: `math`, `stats`, `text`, `date`, `logic` (with LET and LAMBDA), `lookup` (with the dynamic-array functions), `fin`, `eng`, `info`, `criteria` |
| `calc.rs` | Dependency index and incremental recalculation, with spilling and cycle detection |
| `numfmt.rs`, `dates.rs` | Number format codes and typed-input parsing; date serial numbers |
| `cf.rs` | Conditional formats: which rule applies to each cell now |
| `pivot.rs` | Pivot tables: the source range, its fields and items, the layout (row, column and page fields, subtotals, totals) and drawing it into cells |
| `whatif.rs` | What-if analysis: goal seek (secant, then bisection, on a scratch copy), data tables (`=TABLE(row,col)`, recomputed after each recalculation) and the scenario summary |
| `outline.rs` | Row and column groups (levels 1‥8), showing and hiding a group or a level, and the Subtotal command's total rows |
| `protect.rs` | Sheet and workbook protection: which ops a protected sheet refuses, locked cells, and the password hashes (the legacy 16-bit hash and salted SHA-256/512) |
| `io/` | Files: `xlsx` (read and write), `ods` (read and write), `xls` (through calamine; in WebAssembly `xls_lite`, a small reader with no platform dependencies), `xls_write` (a BIFF8 writer in its own compound-file container), `csv` (also TSV and text, with encoding and separator detection), `html`. `xlsx/features.rs` reads and writes outline levels, protection, scenarios, sparklines, data tables and pivot tables (cache, records and table parts) |
| `json.rs` | The JSON the page sees, and the lossless `json` file form |
| `funcdoc.rs` | Function descriptions in Korean and English, for the function list |
| `templates.rs` | The start page's spreadsheet templates, each a list of ordinary ops |

## slidecore (crates/slidecore)

slidecore is stateless: the page owns the presentation JSON (`Pres`) and its undo. The core converts files and builds slides from layouts, themes and templates. The methods and the JSON are in [crates/slidecore/API.md](crates/slidecore/API.md).

| Module | Role |
|---|---|
| `api.rs` | `call(method, args)`: new, import, export, themes, applyTheme, layouts, addSlide, templates, template, outline, fromOutline, shapes, shapePath |
| `lib.rs` | `import(name, bytes)`: picks the reader from the bytes (binary, ZIP package, JSON, flat XML) |
| `model.rs` | `Pres`: slides, elements (shapes, text, pictures, tables, charts, lines, groups), notes, transitions, animations. Every struct reads leniently, so the page may send partial objects |
| `pptx/` | PPTX files (also pptm, ppsx, potx): `read` (placeholder inheritance resolved, so every element has its final position and font), `write`, `dml` (colors, fills, lines, text bodies), `chart`, `anim` |
| `odp/` | OpenDocument presentations: `read` (also flat `.fodp`) and `write` |
| `ppt.rs` | PPT (97–2003) binary presentations through cfb: slides, text, basic shapes, pictures and notes |
| `geom/` | The preset shape geometries (`presets.txt`), evaluated into SVG paths, so the screen draws what the file stores |
| `layouts.rs`, `themes.rs`, `templates.rs` | The nine slide layouts, the built-in themes, the starter decks in Korean and English |

## pdfcore (crates/pdfcore)

pdfcore is stateful: `pdf.open` returns an `id`. Rendering is pure Rust (the `hayro` crates, with bundled standard fonts). Editing uses the crate's own small object model and writer. Coordinates sent to the page are points from the page's top-left corner, after rotation and crop, so highlights lie straight over the picture. Page indices start at 0. The methods and the JSON are in [crates/pdfcore/API.md](crates/pdfcore/API.md).

| Module | Role |
|---|---|
| `api.rs` | `call(method, args)`: open, close, info, render, thumb, text, search, annots, edit, bytes, extract, merge, split, fromImages, toText, outline |
| `load.rs` | The editable model, built from a parsed (and, if needed, decrypted) file |
| `obj.rs` | A small mutable PDF object model and its writer |
| `edit.rs` | The ops of `pdf.edit`, applied all or nothing: add, update and remove annotations, insert blank pages or pages from a PDF, duplicate, delete, reorder, rotate, crop, redact, watermark, page numbers, document properties |
| `annot.rs` | Annotations read as JSON and written as real annotation dictionaries with appearance streams |
| `text.rs` | Text with positions, for selection and search |
| `content.rs` | Writing content streams: the standard sans font, colors, text encoding |
| `geom.rs` | User space (y up) to view space (top-left origin, rotation applied) and back |
| `meta.rs` | The document information and the outline (bookmarks) |
| `images.rs` | A PDF built from pictures, one per page |

## docscore-wasm (crates/docscore-wasm)

It exposes `omnicore::call_json` to the browser through a small ABI: `dc_alloc`, `dc_call`, `dc_result_len` and `dc_free`, with JSON in and JSON out. So all four cores are in one module, `public/docscore.wasm`. zip and cfb pull in `getrandom` and `web-time` built for wasm-bindgen, which leaves placeholder imports in the module. `src/platform/core.js` satisfies them with stubs (`stubImports`), so no JavaScript glue is generated. sheetcore reads `.xls` with its own small reader there, because calamine would pull in more of that glue.

## The desktop host (src-tauri)

`lib.rs` registers these commands:

- `core_call` (omnicore in-process, off the main thread);
- `open_document_file` / `save_document_file`, where the bytes never cross into the page;
- file reads and writes as text or base64, whose writes are atomic (`files.rs`);
- the clipboard, with HTML and pictures;
- `system_fonts` (`fonts.rs`);
- printing (`printing.rs`): on Windows, WebView2 prints straight to the chosen printer or to a PDF file; elsewhere the system print dialog is used;
- window state (`window_state.rs`, which keeps the place and size per monitor);
- the dialog, menu and guide windows;
- `quit_app`.

Each window is told what to show by `window.__MYOMNIDOCS_VIEW__`, set before the page loads: main, `dialog`, `menu` or `guide`. Windows are labelled `main`, `menu`, `guide` and `dlg-*`, and `capabilities/default.json` grants them the same permissions.

How the windows work:

- **Dialogs** (settings, about, forms) are frameless windows owned by the main window (`ui/winbridge.js` and `dialogwindow.js`). They return their answer by event. While a dialog is open, the main window is dimmed.
- **Menus** in the menu bar are pooled OS windows (`menuwindow.js`), so they can extend beyond the main window.
- **In the browser**, both stay inside the page.

## The interface (src)

- **app.js** owns the state:
  - the open files (one tab each), the settings and the open panels;
  - the command table (`C(label, icon, run, {key, enabled, checked})`), which drives the menus, the toolbars, the shortcuts and their tooltips;
  - all rendering of the chrome.

  In the word processor, `edit(label, fn)` wraps every change. It saves the selection, runs the change, then records an undo step.
- **editor/docview.js** draws one open document:
  - The paper sheets sit behind a single contenteditable flow (the body, then the notes).
  - A block that would cross a page's bottom margin is pushed to the next page. The push is a margin rule in a style sheet of its own, so it never reaches the saved HTML.
  - Headers and footers are separate editable parts, edited in place.
  - Zoom is a CSS scale.
- **editor/format.js** holds character and paragraph formatting, styles, lists and inserting. Lists are rearranged in the DOM, not with the browser's list commands, which nest lists inside paragraphs and cannot take a checklist apart. **tables.js** handles rows and columns, merge and split, sort and Tab. **review.js** handles tracked changes (`beforeinput` while tracking) and comments. **find.js** is find and replace, shown with the CSS Highlight API. **history.js** is undo: snapshots of the editor's parts and settings, with typing grouped by pauses. The other modules handle AutoFormat, the clipboard, tab stops, drawn shapes, how objects sit in the text and move, table resizing, changed styles and read aloud.
- The **ui/** modules are the panels and dialogs:
  - `inspector.js`: the right panel, with tabs for format, layout, document and review.
  - `navigator.js`: outline, pages, find results and the Insert tab (`insertpanel.js`).
  - `bottompanel.js`: the edit history, comments and problems.
  - `ruler.js`: margins and indents, dragged on a canvas.
  - `appdialogs.js`: settings, about and shortcuts. `printwindow.js` is the print window with its preview.
  - `menu.js`, `dialog.js`, `tooltip.js`: the in-page menus, dialogs and tooltips.
  - `selects.js`: IconSelect, which replaces every native `<select>`.
  - `numeric.js`: the −/+ steppers.
  - `equationwindow.js`, `symbolwindow.js`, `sourceswindow.js`, `tabswindow.js`: tool windows that stay open beside the document.
  - `guide.js`: the user's guide, rendered from `doc/UsersGuide*.md` by docscore's Markdown reader.
- **The start page**:
  - `ui/startpage.js` draws the cards: actions, recent files, document, spreadsheet and presentation templates, the moving background and the screen change.
  - `ui/startboard.js` and `startlayout.js` handle the movable, resizable card grid. Its layout is saved in the settings.
  - `ui/background.js` draws the animated backgrounds.
  - `ui/transition.js` plays the 3D change between the start page and the editor with the Web Animations API. The two layers (`#start-page`, and `#main-view` with the format bar, panels, pages and status bar) are stacked in `#workspace` under a CSS perspective. The menu bar and the toolbar sit outside `#workspace`, so they stay still while the layers turn. Each kind is a pair of keyframe lists, one for the layer leaving and one for the layer arriving. The settings choose the kind (13 movements, random or none), the duration, the speed curve and the depth. `playPreview` plays the same keyframes at a smaller scale in the preview boxes. The system's reduced-motion flag is ignored on purpose: WebView2 reports it whenever Windows' animations are off, and the movement is the user's own choice in Settings.
- **i18n**: `i18n/en*.js` and `ko*.js` hold the same keys (`en.js`, `en-doc.js` for the word processor, `en-office.js` for the other editors, `en-extra.js`). `t(key, vars)` looks them up, and changing the language redraws everything.
- **Themes**: `themes.js` has 20 dark themes, 20 light ones, one that follows the system and a custom theme, all as CSS variables.
- **domain/**: `settings.js` (below) and `symbolhistory.js`, the symbols used last.
- **platform/**: `native.js` is files, windows and `core()` on the desktop and in the browser; `core.js` loads the WebAssembly module; `tauriapi.js` is the Tauri API of the window.

### The spreadsheet editor (src/sheet)

| Module | Role |
|---|---|
| `sheeteditor.js` | One open workbook. The cells are drawn on a canvas (only what is in view); a native scroll box gives the scroll bars; a textarea over the active cell takes the typing (also Korean composition); the formula bar mirrors it. Every change is an ops list sent to `sheet.apply`, and the reply is merged in |
| `sheetui.js` | The commands (`sh.*`), menus, toolbars, panels and dialogs. It turns each command into ops for the core |
| `refs.js` | A1 references: column letters, cell and range names, for what the page shows and selects (formulas are parsed by the core) |

### The presentation editor (src/slide)

| Module | Role |
|---|---|
| `slideeditor.js` | One slide on a stage, with elements that can be selected, moved, resized, rotated and typed into. It owns the `Pres` JSON and its undo |
| `slideui.js` | The commands (`sl.*`), menus, toolbars, panels and dialogs: layouts, themes, transitions, animations, shapes, charts |
| `render.js` | Slides to HTML. The editor, the thumbnails, the slide show and printing all draw a slide with it, so they look the same. Shapes use the paths from `slide.shapes` |
| `slideshow.js` | The slide show: full screen, transitions and click animations, keys to go on, back, to a slide, black or white |

### The PDF editor (src/pdf)

| Module | Role |
|---|---|
| `pdfeditor.js` | Pages drawn by pdfcore as PNG, a text layer for selecting and copying, and an annotation layer. Undo keeps the document's bytes before each change and opens them again |
| `pdfui.js` | The commands (`pdf.*`), menus, toolbars, panels and dialogs: annotation tools, pages, merge, split, extract, export |

### Shared by the office editors (src/office)

| Module | Role |
|---|---|
| `chart.js` | Charts as SVG, for a chart over the cells and a chart on a slide |
| `common.js` | Color menus, font lists, dialogs with custom bodies, and `typeOfName`, which picks the editor from a file name |
| `panel.js` | The side and bottom panels, with the same look as the word processor's navigator and inspector |

### How app.js hosts the editors

Every tab is a document of one type: `word`, `sheet`, `slide` or `pdf`.

- **Opening.** `openFile` asks `typeOfName` (`office/common.js`) for the type. Spreadsheet, presentation and PDF files go to `openOfficeFile`, which reads the bytes and calls `sheet.open`, `slide.import` or `pdf.open` (asking for a password when one is needed). Everything else goes through docscore's `import` into the word processor. `newOffice(type)` makes a new one of each type.
- **Kinds.** `sheetui.js`, `slideui.js` and `pdfui.js` each export a kind (`sheetKind`, `slideKind`, `pdfKind`). A kind brings its commands, menus, toolbar, format bar, left, right and bottom panels, status bar, file formats and `create(host, ctx, data)`, which makes the editor. `boot()` merges every kind's commands into the one command table.
- **Hosting.** `addOfficeDocument` makes the kind's editor in `#doc-host` and gives it a context (`officeCtx`: `core`, `notify`, `changed`, `refresh` and so on). A word processor tab has `doc.view` (a docview); the other tabs have `doc.editor`.
- **Switching.** When the active tab changes type, `syncBars` redraws the toolbar and the format bar, and the menus come from the kind. The File and Help menus are shared; the File menu's **Export as** lists the kind's formats.
- **Shared commands.** `routeGenericCommands` sends undo, redo, cut, copy, paste, select all, find, replace, print, PDF and zoom to the active editor, and to the word processor when its tab is active.
- **Saving and printing.** `saveOffice` asks the editor for the bytes in the chosen format (`editor.bytes(format)`). `printOffice` turns a sheet (its HTML), slides or PDF pages into HTML for the print window, which also writes PDF.

### Editor HTML conventions

These are the word processor's.

| Thing | Markup |
|---|---|
| Footnote / endnote reference | `sup.fn-ref[data-note]` |
| Note body | `div.note[data-note-body][data-label]` in `.doc-notes` |
| Comment | `span[data-comment][data-comment-text][data-comment-author]…` |
| Tracked change | `ins[data-author][data-date]`, `del[data-author][data-date]` |
| Checklist | `ul.task-list > li[data-checked] > input[type=checkbox]` |
| Field | `span.field[data-field]` (page, pages, date, time, title, author, file) |
| Table of contents | `div.toc[data-toc][data-levels]` |

## Settings and files

Settings live in the page's local storage, one JSON object. `domain/settings.js` defines it and checks every value as it is loaded: unknown values fall back to their defaults. The desktop app keeps its WebView2 profile in the app data folder.

## Building

`cargo xtask` (`xtask/`) is the only build tool:

- `serve` serves `src/` as it is.
- `wasm` builds `crates/docscore-wasm` (omnicore and the four cores) for `wasm32-unknown-unknown` with the `wasm` profile, into `public/docscore.wasm`.
- `web` copies `index.html`, `src/`, `doc/`, `public/` and the icons to `dist/`.
- `build` runs `cargo tauri build` with `dist/` as the frontend, then copies the installers to `release/` and to the project folder.
- `icons` renders `assets/icon.svg` and `assets/odocx.svg` (the file icon) to every size and format the platforms need. The `.odocx` file association is declared in `src-tauri/tauri.conf.json`.
- `shots` runs `test/guide-shots.js` in a headless Chromium-based browser, in Korean and in English, and saves each scene as a picture for the user's guide in `doc/images/<ko|en>/`.
- `thumbs` runs `test/template-thumbs.js` the same way and saves the first page of each template in `public/templates/<ko|en>/`. The pictures are checked in.

## Tests

`cargo xtask test` (in `xtask/src/test/`: `mod.rs`, `gui.rs`, `desktop.rs`) runs three categories:

- **rust**: `cargo test -p` for docscore, pdfcore, sheetcore, slidecore, omnicore, docscore-wasm and the desktop host, then xtask. The output is streamed and parsed per test. Each crate is also checked for a build without warnings. The crates' tests are in `crates/*/tests/` (and in-module unit tests); the reader fixtures are in `crates/docscore/tests/fixtures` and `crates/sheetcore/tests/fixtures`.
- **gui**: a headless Chromium-based browser over the DevTools protocol (`xtask/src/cdp.rs`) loads the app from `src/`, after the WebAssembly module is built when its sources changed. The fixture files are handed to the page as base64. `test/checks.js` runs one check at a time. It loads its parts, `test/checks-sheet.js` and `test/checks-slide.js`, which take its helpers and return the spreadsheet and presentation command checks; the PDF command checks are in `checks.js` itself. Each check uses the app's own API (`globalThis.__myomnidocs`) and real DOM events, and console errors count as failures. The last two checks fail when a command has no check, or when two commands of one office editor share an icon.
- **desktop**: `cargo tauri build --no-bundle`, then the release exe is started with a temporary WebView2 profile (`WEBVIEW2_USER_DATA_FOLDER`) and a DevTools port. Nothing of the user's own installation is touched. The same `checks.js` runs inside it, injected as a blob module; its parts are handed over as blobs too. Then come checks only the desktop has: documents written to disk and read back in every word-processor format, and the Settings and About dialog windows.
