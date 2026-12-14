# Create documents (apps/docs) architecture

This is the architecture of **Create documents**, one of the four functions of MyOfficeWorks 1.0.0. The code still uses its old standalone name, MyDocs, in folder, crate and global names (`__MYDOCS_VIEW__`, `__mydocs`). Inside MyOfficeWorks, `src/suite/suite.js` connects the function to the program: Home and closing the last document go back to the MyOfficeWorks start screen (`goHome`), and the common settings (theme, language, start screen, pop-up windows, screen change) are opened in the start screen's settings (`openCommonSettings`).

It has three layers:

- **docscore**, a Rust library. It holds the document model, reads and writes every file format, and holds the templates.
- **A thin desktop host** (Tauri 2, Rust). It handles windows, files, fonts and printing.
- **The interface.** Plain JavaScript modules loaded straight from `src/`, with no bundler and no Node.js. They edit the document as HTML.

The interface talks to docscore through one call, `core(method, args)`. On the desktop that call goes to the host. In the browser the same Rust code runs as WebAssembly.

```
            ┌───────────────────────── src/ (JavaScript, the page) ─────────────────────────┐
            │ app.js: state, commands, menus, toolbars, panels, start page, settings        │
            │ editor/: docview (pages + flowing text) · format · tables · review · find ·   │
            │          history (undo)                                                       │
            │ ui/: dialogs, inspector, navigator, ruler, transition (3D), start board, …    │
            │ platform/native.js: core(method, args) · files · windows                      │
            └───────────────┬────────────────────────────────────────┬──────────────────────┘
               desktop      │ invoke('core_call')                    │ browser: core.js
                            ▼                                        ▼
            src-tauri (Tauri 2) ── docscore (Rust) ◀── docscore-wasm (JSON ABI) ── docscore.wasm
            files, fonts, printing,   model · import/* · export/* · mdoc · editor bridge · templates
            windows, window state
```

## docscore (crates/docscore)

| Module | Role |
|---|---|
| `model.rs` | `Document`: meta, page setup, blocks (paragraph, table, page break, rule, TOC), headers and footers, notes, comments, look. Also the JSON the interface exchanges (camelCase). Lengths are in points and the page is in millimetres |
| `import/` | `docx` (also docm/dotx), `doc` (Word 97 binary through cfb), `rtf`, `odf` (odt/ott/odp/ods), `pages`, `html`, `markdown` (pulldown-cmark), `text`, `csv`, `sheet` (xlsx/xls/ods through calamine), `pptx`, `ppt`, `epub`. `mod.rs` detects the format from the bytes and the name |
| `export/` | `docx`, `odt`, `rtf`, `html`, `markdown`, `text`, `epub` |
| `mdoc.rs` | `.mdoc`: a ZIP holding `mimetype`, `manifest.json`, `document.json` (the model) and `media/` (pictures stored once). Lossless |
| `editor.rs` | `toEditor` / `fromEditor`: the model to the editor's HTML parts and back (body, headers, footers, notes). The markup is what `export/html.rs` writes and `import/html.rs` reads, so styles, fields, notes, comments and tracked changes survive editing |
| `templates.rs` | The start page's templates, as models |
| `api.rs` | `call(method, json)`: detect, import, export, fromHtml, toHtml, toEditor, fromEditor, stats, templates, template, formats, new, version, markdownToHtml |

`crates/docscore-wasm` exposes `api::call` to the browser through a small ABI: `dc_alloc`, `dc_call`, `dc_result_len` and `dc_free`, with JSON in and JSON out. zip and cfb pull in `getrandom` and `web-time` built for wasm-bindgen, which leaves placeholder imports in the module. `src/platform/core.js` satisfies them with stubs (`stubImports`), so no JavaScript glue is generated.

## The desktop host (src-tauri)

`lib.rs` registers these commands:

- `core_call` (docscore in-process);
- `open_document_file` / `save_document_file`, where the bytes never cross into the page;
- file reads and writes, whose writes are atomic (`files.rs`);
- `system_fonts` (`fonts.rs`);
- printing (`printing.rs`): on Windows, WebView2 prints straight to the chosen printer; elsewhere the system print dialog is used;
- window state (`window_state.rs`, which keeps the place and size per monitor);
- the dialog, menu and guide windows;
- `quit_app`.

Each window is told what to show by `window.__MYDOCS_VIEW__`, set before the page loads: main, `dialog`, `menu` or `guide`. Windows are labelled `main`, `menu`, `guide` and `dlg-*`, and `capabilities/default.json` grants them the same permissions.

How the windows work:

- **Dialogs** (settings, about, forms) are frameless windows owned by the main window (`ui/winbridge.js` and `dialogwindow.js`). They return their answer by event. While a dialog is open, the main window is dimmed.
- **Menus** in the menu bar are pooled OS windows (`menuwindow.js`), so they can extend beyond the main window.
- **In the browser**, both stay inside the page.

## The interface (src)

- **app.js** owns the state:
  - the documents, the settings and the open panels;
  - the command table (`C(label, icon, run, {key, enabled, checked})`), which drives the menus, the toolbars, the shortcuts and their tooltips;
  - all rendering of the chrome.

  `edit(label, fn)` wraps every change. It saves the selection, runs the change, then records an undo step.
- **editor/docview.js** draws one open document:
  - The paper sheets sit behind a single contenteditable flow (the body, then the notes).
  - A block that would cross a page's bottom margin is pushed to the next page. The push is a margin rule in a style sheet of its own, so it never reaches the saved HTML.
  - Headers and footers are separate editable parts, edited in place.
  - Zoom is a CSS scale.
- **editor/format.js** holds character and paragraph formatting, styles, lists and inserting. Lists are rearranged in the DOM, not with the browser's list commands, which nest lists inside paragraphs and cannot take a checklist apart. **tables.js** handles rows and columns, merge and split, sort and Tab. **review.js** handles tracked changes (`beforeinput` while tracking) and comments. **find.js** is find and replace, shown with the CSS Highlight API. **history.js** is undo: snapshots of the editor's parts and settings, with typing grouped by pauses.
- The **ui/** modules are the panels and dialogs:
  - `inspector.js`: the right panel, with tabs for format, layout, document and review.
  - `navigator.js`: outline, pages and find results.
  - `ruler.js`: margins and indents, dragged on a canvas.
  - `appdialogs.js`: settings, about and shortcuts. The settings window holds only the function's own tabs (General, Typing, New documents, Files); the General tab starts with the common-settings note and its **Open common settings** button, and **Reset to defaults** leaves theme and language alone.
  - `selects.js`: IconSelect, which replaces every native `<select>`.
  - `numeric.js`: the −/+ steppers.
  - `guide.js`: the user's guide, rendered from `doc/UsersGuide*.md` by docscore's Markdown reader.
- **The start page** (never shown inside MyOfficeWorks, which opens the function straight to a document and uses its own start screen):
  - `ui/startpage.js` draws the cards: actions, recent files, templates, the moving background and the screen change.
  - `ui/startboard.js` and `startlayout.js` handle the movable, resizable card grid. Its layout is saved in the settings.
  - `ui/background.js` draws the animated backgrounds.
  - `ui/transition.js` plays the 3D change between the start page and the editor with the Web Animations API. The two layers (`#start-page`, and `#main-view` with the format bar, panels, pages and status bar) are stacked in `#workspace` under a CSS perspective. The menu bar and the toolbar sit outside `#workspace`, so they stay still while the layers turn. Each kind is a pair of keyframe lists, one for the layer leaving and one for the layer arriving. The settings choose the kind (13 movements, random or none), the duration, the speed curve and the depth. `playPreview` plays the same keyframes at a smaller scale in the preview boxes. The system's reduced-motion flag is ignored on purpose: WebView2 reports it whenever Windows' animations are off, and the movement is the user's own choice in Settings.
- **i18n**: `i18n/en*.js` and `ko*.js` hold the same keys. `t(key, vars)` looks them up, and changing the language redraws everything.
- **Themes**: `themes.js` has 20 dark themes and 20 light ones as CSS variables. Inside MyOfficeWorks the theme and the language are common values: the toolbar's theme menu has no custom theme entry, and the theme and language buttons change the value for every function.

### Editor HTML conventions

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
- `wasm` builds `crates/docscore-wasm` for `wasm32-unknown-unknown` with the `wasm` profile, into `public/docscore.wasm`.
- `web` copies `index.html`, `src/`, `doc/`, `public/` and the icons to `dist/`.
- `build` runs `cargo tauri build` with `dist/` as the frontend, then copies the installers to `release/` and to the project folder.
- `icons` renders `assets/icon.svg` and `assets/mdoc.svg` (the file icon) to every size and format the platforms need. The `.mdoc` file association is declared in `src-tauri/tauri.conf.json`.

## Tests

`cargo xtask test` (in `xtask/src/test/`) runs three categories:

- **rust**: `cargo test` for docscore, docscore-wasm, the desktop host and xtask. The output is streamed and parsed per test. Each crate is also checked for a build without warnings.
- **gui**: a headless Edge or Chrome over the DevTools protocol (`xtask/src/cdp.rs`) loads the app from `src/`. The fixture files are handed to the page as base64. `test/checks.js` runs one check at a time. Each check uses the app's own API (`globalThis.__mydocs`) and real DOM events, and console errors count as failures.
- **desktop**: `cargo tauri build --no-bundle`, then the release exe is started with a temporary WebView2 profile (`WEBVIEW2_USER_DATA_FOLDER`) and a DevTools port. Nothing of the user's own installation is touched. The same `checks.js` runs inside it, injected as a blob module. Then come checks only the desktop has: files written to disk and read back in every format, and the settings and about dialog windows.
