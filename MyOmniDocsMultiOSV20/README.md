# MyOmniDocs

MyOmniDocs is an office suite for Windows, macOS, Linux and the web browser. It has seven editors in one window: a word processor, a spreadsheet editor, a presentation editor, a PDF viewer and editor, a diagram editor, a Markdown editor, and a LaTeX editor. Each open file is a tab, and the menus, toolbars and panels follow the editor of the active tab. The desktop app is built on Tauri 2. Four Rust cores read and write every file format: **docscore** (documents, also HWP and HWPX), **sheetcore** (spreadsheets), **slidecore** (presentations) and **pdfcore** (PDF). They run inside the desktop app and, in the browser, as one WebAssembly module. No Node.js is needed to build, run or test MyOmniDocs.

## What it does

### Documents (the word processor)

It edits page by page, like a desktop word processor, and starts documents from templates, like a page-layout app.

- **Opens:**
  - DOCX files: `.docx`, `.docm`, `.dotx`, `.dotm`, and DOC (97–2003) binary: `.doc`, `.dot`.
  - HWP documents (`.hwp`, HWP 5.0 binary and the older HWP 3.x files) and HWPX documents (`.hwpx`).
  - OpenDocument text (`.odt`, `.ott`, `.fodt`) and rich text (`.rtf`).
  - Web and text: `.html`, `.htm`, `.xhtml`, `.md`, `.txt`, `.json`, `.xml`.
  - `.epub` and pictures.
- **Saves as:** its own `.odocx` format, which keeps everything, plus `.docx`, `.dotx`, `.doc` (97–2003 binary), `.odt`, `.hwpx`, `.hwp`, `.rtf`, `.html`, `.md`, `.txt` and `.epub`. It also exports PDF from the print window.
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
  - Page setup: paper, orientation, margins, columns, page color and line numbers; section breaks (next page or continuous) give part of a document a page setup of its own. Columns show on screen as they print: column breaks, and even columns above a continuous section break.
- **Review:** tracked changes, comments with replies, spelling, word count and read aloud (with the word being read highlighted).
  - Compare two versions (the differences become tracked changes) and combine the revisions of another copy.
  - Restrict editing (read only, comments only, tracked changes only, filling in forms), with an optional password; kept in `.docx` and `.odocx`.
  - Password encryption of `.docx` and `.odocx` files (agile encryption, AES-256) and of `.odt` files (AES-256).
  - Accessibility checker, readability statistics and a document inspector that removes comments, tracked changes, properties and hidden text.
- **Mailings:** mail merge from a spreadsheet, a CSV file or a typed list; merge fields, IF fields, record number and next record fields; preview record by record; filtering and leaving records out; finishing to a new document, to one file a record, straight to a PDF file (no print window), to the printer or to e-mail messages (the system's mail program or a mail server); envelopes and label sheets. Merge fields are kept in `.docx` as real merge fields.
- **More to insert:** column breaks, the date and time (as text or a field), embedded or linked files, text from another file, signature lines, QR codes and bar codes (Code 128, EAN-13), charts from a data sheet, diagrams (the presentation editor's layouts), a drawing canvas, linked text boxes (text runs on from one box into the next) and a table of authorities with marked citations. Charts, diagrams and drawings stay editable (double-click one): `.docx` gets real chart parts (with the data as an embedded workbook), diagram parts and a group of shapes, `.odt` a chart object and a drawing group, and they come back as charts, diagrams and drawings. Linked text boxes are kept in `.docx` and `.odt` too. `.doc` files keep comments.
- **Find:** wildcards, regular expressions and special characters (`^p`, `^t`, `^#`, `^$`…); go to a page, section, heading, table, picture, bookmark or comment.
- **View:** print or web layout, focus mode, zoom (also a zoom dialog), formatting marks, an outline and page thumbnails, and an inspector panel.
  - Outline view with promote and demote, and showing only some heading levels; split window; side by side with another document; read mode; an immersive reader (large text, page colours, line focus); a styles gallery and document themes.
  - Versions are kept at each save and can be opened again; unsaved documents are kept aside every minute and offered for recovery after a crash.

### Spreadsheets

- **Opens:** `.xlsx`, `.xlsm`, `.xlsb`, `.xltx`, `.xls`, `.ods`, `.fods`, `.csv`, `.tsv`, the 2003 XML form (`.xml`), `.prn`, `.dif`, `.slk` and `.dbf`.
- **Saves as:** `.xlsx`, `.xltx`, `.xls` (the 97–2003 binary format), `.ods`, `.fods`, `.xml` and, one sheet each, `.csv`, `.tsv`, `.prn`, `.dif`, `.slk` and `.dbf`. `.xlsx` and `.ods` can be locked with a password. It also exports `.html` (one table per sheet) and PDF from the print window. CSV and TSV hold one sheet: the active one.
- **Editing:**
  - Formulas with several hundred functions (math, statistics, text, date and time, lookup, logic with LET and LAMBDA, financial, engineering, information), dynamic arrays that spill, and a function list with descriptions.
  - Number formats (general, number, currency, accounting, dates, time, percent, fraction, scientific, text, and your own codes).
  - Fonts, fills, borders, alignment, wrapping, merged cells.
  - Rows and columns: insert, delete, height and width, AutoFit, hide.
  - Sheets: add, rename, tab color, duplicate, move, hide, delete.
  - Sort, filter, remove duplicates, text to columns, data validation, defined names.
  - Conditional formatting: rules, color scales, data bars and icons.
  - Charts (column, bar, line, area, pie, doughnut, scatter, radar), pictures, comments and hyperlinks.
  - More charts: 100 % stacked column, bar, line and area, stacked line, combo charts with a secondary axis, stock (high-low-close and open-high-low-close), histogram, Pareto, box and whisker, waterfall, funnel, treemap, sunburst, bubble, filled radar, heat map and exploded pie. Chart elements: trendlines (linear, exponential, logarithmic, polynomial, power, moving average, with equation and R²), error bars (fixed, percentage, standard deviation, standard error, custom ranges), data labels, axis bounds, units, log scale, reverse order, number format, titles and gridlines, legend position, fills, series colours, markers and smooth lines. Pivot charts follow their pivot table. Charts are saved as real charts in `.xlsx` (the newer kinds in the newer chart part with a classic fallback) and `.ods`, and as pictures in `.xls`.
  - Freeze panes, gridlines, fill down and right, paste special, the format painter.
  - References over several sheets and to other workbooks, names of one sheet, manual and iterative calculation, R1C1 style, a window for function arguments (cells are picked with the mouse, on other sheets too), sheets from right to left, surface charts and chart sheets, rich text in cells, a conditional format manager, filters and sorting by color, named views, a data form, a forecast sheet, recorded changes that are accepted or rejected, pictures in headers, and printing of the selection or the whole workbook.
  - Pivot tables: fields dragged between rows, columns, values and filters; grouping of numbers, dates and chosen items; calculated fields and items; 11 functions and values shown as shares, differences, running totals or ranks; sorting, label, value and top filters; compact, outline and tabular forms, 84 styles; folding and listing the records behind a value; slicers and timelines that filter several tables. They are saved in `.xlsx` as real pivot tables.
  - Sparklines (line, column, win/loss) drawn inside a cell.
  - Formatted tables (Ctrl+T): 60 built-in styles, header and total rows (SUBTOTAL per column), banded rows and columns, filter buttons, calculated columns, growth as you type next to them, and structured references in formulas (`Table1[Qty]`, `[@Qty]`, `Table1[#Totals]` …). Slicers filter a table or a pivot table with buttons. Tables are saved as real tables in `.xlsx`, as database ranges in `.ods` and as a styled, filtered range in `.xls`; slicers are kept in the `.json` workbook.
  - What-if analysis: Goal Seek, the Scenario Manager with a summary report, and one- and two-variable data tables.
  - Data analysis:
    - The Solver (Data → What-if → Solver): maximize, minimize or reach a value of an objective cell by changing variable cells, subject to ≤, =, ≥, integer, binary and all-different constraints. Linear models use the simplex method; others a nonlinear method (with multistart). It keeps or restores the values and writes answer, sensitivity and limits reports. The model is saved with the sheet (`.xlsx` and `.json`).
    - Data → Analysis: descriptive statistics, histogram (Pareto, cumulative %, chart), correlation, covariance, regression (coefficients, standard errors, t, p, R², ANOVA, residuals, line fit charts), t-tests (paired, equal and unequal variances), z-test, F-test, ANOVA (single factor, two-factor with and without replication), moving average, exponential smoothing, random numbers (seven distributions, with a seed), sampling, rank and percentile, and Fourier analysis. Results go to a new sheet or a range.
    - Flash Fill (Ctrl+E) learns from an example typed next to your data (names, parts of e-mail addresses, dates, numbers, case changes) and fills the column; it offers itself after you type.
    - Fill Series (linear, growth, dates by day, weekday, month or year, AutoFill; step, stop value, trend), custom lists for autofill and sort, the advanced filter (AND/OR criteria rows, formula criteria, in place or copied, unique records) and Consolidate (by position or by labels, with links).
  - Grouping rows and columns (outline levels 1–8) with +/− buttons and level buttons, and Subtotal.
  - Sheet protection (with an optional password and the actions still allowed), locked and unlocked cells, and workbook structure protection.
  - More functions: securities (PRICE, YIELD, DURATION, odd periods, all day-count bases), the database D-functions, BESSELK/BESSELY and the complex trigonometric functions, FORECAST.ETS forecasts, GROUPBY and PIVOTBY summaries with a function name or a LAMBDA, regular expressions (REGEXTEST, REGEXEXTRACT, REGEXREPLACE), ASC, DBCS, BAHTTEXT, ENCODEURL, FILTERXML, TRIMRANGE, PERCENTOF, and IMAGE, which draws a picture inside a cell. WEBSERVICE always returns `#VALUE!` (formulas stay offline).
  - Formula auditing (Formulas → Formula auditing): trace precedents and dependents with arrows (again for the next level; an icon for cells on other sheets), remove arrows, show formulas (Ctrl+`), Evaluate Formula step by step (step in and step out), error checking (errors, inconsistent formulas, formulas that leave out adjacent cells, numbers stored as text, unlocked formula cells) with green triangles and Ignore error, a watch window, and Go To Special (blanks, constants, formulas, errors, notes, current region, last cell, visible cells, conditional formats, validation, precedents, dependents).
  - Page layout (Format → Page layout): print area (set, add, clear), print titles, page setup (orientation, paper, margins, centering, a percent or fit to pages wide and tall, page order, gridlines, headings, black and white, draft), headers and footers (left, center and right sections; page, pages, date, time, file and sheet codes; a different first page; different odd and even pages), manual page breaks (insert, remove, reset), the page break preview (dragging the breaks) and the page layout view (rulers, margins, headers and footers typed in place). The print window prints this way, and all of it is saved in `.xlsx`, `.ods`, `.xls` and `.json`.
  - Windows (View): split the window into two or four panes that scroll on their own, and a new window on the same workbook that follows every change.
  - Cell styles: the built-in gallery (Good, Bad, Neutral, headings, Title, Total, Input, Output, Calculation, Check Cell, Note, Warning Text, Explanatory Text, Linked Cell, accent styles, number styles), and your own styles; cells remember their style and follow it when it changes. Document themes (twelve colours, heading and body fonts, a gallery of eight) with theme colours in the colour menus, so a theme change recolours the workbook. Saved in `.xlsx`, `.ods` (named styles) and `.json`.
  - Form controls (check box, option button, drop-down, list box, spin button, scroll bar, button with a macro name) linked to cells and usable in the sheet; threaded comments with replies, resolve and a Comments panel, next to the classic notes (and a converter); linked pictures of a range that follow its cells; Get Data from text/CSV (a wizard with encodings, delimiters, fixed width, column types), from another workbook (linked and refreshable) and from web page tables (desktop app), with refresh; an accessibility checker, a workbook inspector that removes hidden and personal content, and document properties. Controls and threaded comments are saved in `.xlsx`; queries are kept in `.json`.
- Templates on the start page.

### Presentations

- **Opens:** `.pptx`, `.pptm`, `.ppsx`, `.potx`, `.ppt` (binary: text, basic shapes, pictures and notes) and `.odp`.
- **Saves as:** `.pptx`, `.odp`, `.ppsx`, `.potx` and `.ppt` (97–2003; an opened `.ppt` is saved as `.ppt`). It also exports PDF from the print window, the slides as PNG pictures (a ZIP) and as a WebM video, and prints handouts.
- **Editing:**
  - Nine slide layouts, themes, backgrounds and slide sizes (16:9, 4:3, 16:10, A4).
  - Text boxes, the preset shapes (drawn from the same geometry the file stores), lines and arrows, pictures, tables and charts.
  - Font and paragraph formatting, bullets and numbering, fill, outline and shadow.
  - Arrange, group, rotate, flip, align and distribute, lock.
  - Transitions (also morph) and click animations with motion paths, an animation pane with order and timing, hidden slides, speaker notes.
  - Diagrams: a gallery of 27 layouts (list, process, cycle, hierarchy, relationship, matrix, pyramid), a text pane (Tab / Shift+Tab sets the level), items added, removed, promoted and demoted, layout, colours and style changed. Saved as real diagrams in `.pptx` and as shape groups in `.odp`.
  - Slide master view, sections, comments, sound and video, hyperlinks and action buttons, slide zooms and a summary zoom, equations (LaTeX), icons, table styles, a chart data sheet, photo albums, reusing slides of another file.
  - Header and footer (date, footer text, slide number), find and replace, spell checking while typing (follows the setting).
  - Normal, slide sorter, outline and master views; gridlines and drawing guides.
  - Slide show from the start or this slide, presenter view (timer, next slide, notes), rehearsed timings and automatic advance, set up show (loop, use timings).
  - A slide show: full screen, from the beginning (F5) or from the current slide (Shift+F5).
  - Slides from an outline.
- Templates on the start page.

### PDF

- **Opens:** `.pdf`, also password-protected ones.
- **Saves as:** `.pdf`, also password-protected (AES-256 or AES-128, with print, copy, change and comment permissions), in a compact form, as PDF/A for archiving or as PDF/X-1a, X-3 or X-4 for print (with a check of the rules that lists what fails and what saving fixes). It also exports the text (`.txt`) and a page as a picture, and converts a PDF into an editable document, a spreadsheet (`.xlsx`, tables become cells, one sheet per page) or a presentation (`.pptx`, one slide per page with editable text boxes).
- **Viewing:** pages drawn by the Rust core, text you can select and copy, search, bookmarks, thumbnails, zoom and fit.
- **Annotating:** highlight, underline, strikethrough, squiggly underline, sticky notes, text boxes, pen, rectangles, ellipses, lines, arrows, stamps, links, redaction and an eraser. Annotations are saved as real PDF annotations.
- **Editing:** change a line of the page's text (across several text runs; in its own font when the font has the letters), add, replace and delete pictures, add links to web addresses or pages.
- **Korean and other scripts:** every text the editor writes (edited text, headers and footers, Bates numbers, watermarks, page numbers, form values, text boxes, stamps, signatures) embeds a subset of a font that has the characters, so Hangul, Hanja and other Unicode text shows in every reader and stays searchable. The desktop app uses the computer's fonts; in the browser the page reads the computer's fonts when allowed, or you add a font file (**Tools › Add font**), which the browser keeps.
- **Forms:** fill in text fields, check boxes, radio buttons, drop-down and list boxes; clear or flatten the form. Design forms: draw text fields, check boxes, radio buttons, drop-down lists, list boxes and signature fields, and set their properties.
- **Signing:** put a drawn or typed signature on the page; sign digitally with a certificate you create (self-signed, kept in the app with a password) or import (`.p12`, `.pfx`), in a box you draw or in a signature field; check every signature in the Signatures panel (unchanged, changed after signing, or broken; who signed and when; trusted or not). Trust comes from your list of trusted certificates (added from `.cer`/`.crt`/`.pem` files, a signed PDF or a checked signature) and, in the desktop app, the operating system's trusted root certificates. Signing embeds the certificate chain for long-term checking and, in the desktop app, can add an RFC 3161 time stamp from a server you enter (off by default); time stamps in signatures are checked.
- **Pages:** insert blank pages, pages from another PDF or pictures; duplicate, delete, rotate, move and crop; add a watermark, page numbers, headers and footers or Bates numbers.
- **Tools:** text recognition (OCR) that makes scanned pages searchable, in Korean, Chinese and English (automatic or chosen), handwriting to text, comparing two PDFs (differences listed and marked on the page), reducing the file size, merge PDFs, split a PDF, extract pages, document properties. **New PDF** makes one from pictures.

### Diagrams

- **Opens:** `.mdg`, `.mdgt`, `.vsdx`, `.vstx`, and SVG or PNG pictures that carry a diagram.
- **Saves as:** `.mdg`, `.mdgt`, `.vsdx`, SVG, PNG, JPG, HTML, shape data (`.csv`) and PDF. The whole drawing can also become a new document, spreadsheet or presentation.
- **Quick diagrams:** 12 kinds drawn from an outline or a pasted table (flowchart, organization chart, mind map, fishbone, timeline, cycle, swimlanes, Gantt, sequence, network, pyramid, matrix).
- **Drawing:** shapes sorted by field, connectors that stay attached and route themselves, automatic layout, designs, pages with backgrounds, layers, shape data, and over 200 examples.
- **Inside every other editor:** documents, sheets, slides and PDFs have a **Diagrams** tool group. A diagram stays editable there, also after saving in DOCX, ODT, HWP, HWPX, XLSX, ODS, PPTX, ODP or PDF.

### Markdown

- **Opens and saves:** `.md`, `.markdown`, `.mdown`. What was not touched stays in the file exactly as it was. Exports HTML, ODOCX, DOCX, ODT, HWPX, RTF, EPUB, text and PDF, or makes a new document or presentation.
- **Preview:** the text on the left, the page on the right, scrolling as one; either can be shown alone. Tasks are ticked and table cells changed in the preview.
- **Tables:** rows and columns inserted, moved, deleted, aligned and sorted; Tab from cell to cell; tables pasted from spreadsheets and web pages.
- **Pictures:** chosen, dropped or pasted; moved with the mouse or the keys; sized with handles or in pixels or percent; in line, left, centered or right.
- **Saving pictures:** as links (files in an `images` folder beside the text; one ZIP in a browser) or as Base64 within the text.
- **Examples:** 16 on the start page, in Korean and English.

### LaTeX

- **Opens and saves:** `.tex`, `.ltx`, `.bib`, `.sty`, `.cls`, and a folder or a ZIP with a whole document. The pictures and texts a document takes in are saved beside it (as one ZIP in a browser).
- **Typesetting (desktop):** the engine comes with the app, so TeX need not be installed; pdfLaTeX, XeLaTeX and LuaLaTeX of an installed TeX can be chosen. Korean works without any setup. Packages that are missing are downloaded. Errors are explained in Korean or English and lead to their line.
- **Preview:** the typeset pages beside the text or in a window of their own; a double click goes from the page to the text and back. In a browser nothing is typeset: the document is shown as a web page.
- **Writing:** completion, structure, find and replace, a formula editor that shows formulas as they look, a table window, sources, fonts of the computer, earlier versions.
- **Exports:** PDF, PostScript, EPS, PNG, DOCX, HTML, Markdown, text and ZIP. Markdown and documents of the other editors become LaTeX.
- **Examples:** 20 on the start page and 48 in all, each in Korean and English.

### Everywhere

- **Copy and paste between editors:** text, tables, cells, pictures and diagrams paste into any other editor in a form that can be edited there.
- **Insert from a file:** the content of any supported file goes into the open one, as text and tables, sheets, slides, pages, shapes or pictures.

- **Drag and drop:** dropping a file onto the window opens it in the right editor. Dropping a picture onto a document or a slide inserts it.
- **Start page:** new documents of every kind, templates and recent files. Choosing one moves the window in 3D to the editor. There are 13 movements, plus random and none. Each can have its own duration, speed curve and depth. You choose one with a live preview, either on the start page or in Settings.
- **Look and language:** 40 themes plus your own, and Korean or English.
- **Undo and redo** cover every edit in every editor.
- **AI assistant:** a tab always in the right panel and right-click actions in every editor (write, rewrite, shorten, expand, change tone, fix grammar, summarize, translate, table from text; explain and write formulas, analyse a range, fill by example; slides from a topic or a document's outline, slide text, speaker notes; summarize, ask (with page citations) and translate a PDF; generate a document). It uses a model server you choose in Settings → AI connection: a local model server (`http://localhost:11434` by default) or a chat-completions compatible server. Answers stream into a preview and go into the document as one undo step.
- **Macros:** a recorder, an editor with colours, Run, Step and Stop (a window of its own on the desktop), and a JavaScript sandbox with an object model for each editor. Macros are kept for the user or inside the document (`.odocx`, `.docx`/`.docm`, `.xlsx`/`.xlsm`, `.pptx`/`.pptm`, OpenDocument, `.hwpx`); VBA projects of `.docm`, `.xlsm`, `.pptm`, `.doc`, `.xls` and `.ppt` files are shown, edited (modules, classes, breakpoints, variables) and run in an interpreter of the app's own against its spreadsheet, document and presentation; starting programs, deleting and moving files is off until the user lets macros ask, and then needs a yes in a window that names the action and every file. Macros of opened files stay off until enabled on the message bar; Settings → Macros sets the trust (disable all, ask, trusted folders). A macro can have a shortcut key, a quick-access toolbar button or a spreadsheet form button.
- **Co-editing on the local network:** the desktop app hosts a session (a WebSocket server that listens only while the session lasts, on the chosen network, behind a session code); other copies of the app and browsers join. Participants, their carets, chat and live changes in every editor; named versions with restore.
- **Cloud drives:** open and save on WebDAV drives, on the drive services behind `graph.microsoft.com`, `googleapis.com` and `dropboxapi.com` (sign-in in the browser with an app the user registered), on S3 storage (all with conflict detection) and in synced folders, from the File menu and the start page's Cloud card. Passwords and tokens are kept in the system's credential store.
- **Share:** a co-editing link, the document by e-mail as an attachment, or as a PDF.

The user's guide is [USERSGUIDE.md](USERSGUIDE.md). The full text is [doc/UsersGuide.md](doc/UsersGuide.md) in Korean and [doc/UsersGuide.en.md](doc/UsersGuide.en.md) in English. The app shows it in its own window (F1). A step-by-step tutorial is in [doc/Tutorial.md](doc/Tutorial.md) (Korean) and [doc/Tutorial.en.md](doc/Tutorial.en.md) (English).

## Requirements

- Rust (stable), from https://rustup.rs.
- The Tauri CLI, but only for installers and the desktop tests: `cargo install tauri-cli`.
- The platform's WebView:
  - Windows: WebView2. It comes with Windows 11.
  - macOS: WebKit. Nothing to install.
  - Linux: `libwebkit2gtk-4.1-dev` and the other Tauri prerequisites, and `libasound2-dev` (the microphone for dictation).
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
| `cargo xtask kit [--anew]` | The typesetting engine and its files → `src-tauri/bin` (done by the builds when they are missing) |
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

`cargo xtask test` runs three categories and ends with one summary table. Results are also written to `test-results/results.json` and `test-results/report.txt`. `--only` and `--skip` pick categories; `--filter text` runs only the GUI and desktop checks whose name contains the text. `GUI_PART=2/5` runs only the second fifth of them, so five runs side by side go through all of them sooner. The output is in English, in color and in columns that fit the terminal (`NO_COLOR=1` turns the color off); on Windows `test.cmd` does the same with a double click.

- **rust**: `cargo test` for each crate: docscore (every reader and writer, the editor's HTML, templates), pdfcore, sheetcore, slidecore, omnicore (the router), latexcore, texbuild (with the real engine; every LaTeX sample is typeset in both languages), collab (convergence and the session server), docscore-wasm, the desktop host and the xtask tool. Each one also checks that it builds without warnings. The fixtures in `crates/docscore/tests/fixtures` are real DOCX, DOC, RTF, ODT, XLSX, XLS, ODS, PPTX, PPT and ODP files made by desktop office programs (`scripts/make-office-fixtures.ps1`).
- **gui**: the app runs from its sources in a headless Chromium-based browser. `test/checks.js` drives it one check at a time, and loads the spreadsheet, presentation, word-processor and extras command checks from `test/checks-sheet*.js`, `test/checks-slide.js`, `test/checks-word.js` and `test/checks-share.js`. The AI and cloud checks run against a stand-in model server and a stand-in WebDAV drive that the test's own web server answers (`xtask/src/fake.rs`); nothing is sent outside this computer. Every command in the menus and toolbars of every editor has a check of its own (`cmd <group> › <id>`), and a coverage check fails if a command is added without one. Another check fails if two commands of the same office editor share an icon. The rest cover editing, reviewing, layout, files, the start page, the screen change and the window.
- **desktop** (Windows): the release app is built and started with a throw-away WebView2 profile. The same checks run inside it. Checks that drive in-page dialogs only run in the browser, because the desktop shows those dialogs as windows of their own; the desktop shows them as SKIP. Then it writes documents to disk in every word-processor format (`.odocx`, `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, `.epub`) and reads them back, and checks the Settings and About windows. Set `MYOMNIDOCS_E2E_EXE` to test an exe that is already built.

## Layout

| Folder | Contents |
|---|---|
| `crates/docscore` | The document model, every document importer and exporter (with HWP and HWPX), templates, the editor bridge |
| `crates/sheetcore` | The workbook model, the formula engine, number formats, editing operations with undo, spreadsheet files ([API.md](crates/sheetcore/API.md)) |
| `crates/slidecore` | The presentation model, presentation files, themes, layouts, templates, preset shape geometry ([API.md](crates/slidecore/API.md)) |
| `crates/pdfcore` | PDF rendering, text, search, annotations, page editing, forms, signatures and trust, time stamps, font embedding and subsetting, PDF/A checks, encryption, text recognition, revocation checks, comparison, merge and split ([API.md](crates/pdfcore/API.md)) |
| `crates/spellcore` | Spelling for every editor, Korean and English (dictionaries and their licences in `public/spell`) |
| `crates/vba` | VBA: reading and writing projects, the language (lexer, parser, compiler, a machine that runs in slices) and its function library |
| `crates/vbahost` | The objects VBA macros use (spreadsheet, word processor, presentation, user forms) and the `vba.*` calls |
| `crates/omnicore` | One `{method, args}` entry point that routes each call to the right core; macros and VBA projects in packages (`pkg.*`) |
| `crates/readcore` | Reading lines of print and handwriting (scanned pages, pen strokes) with a small network |
| `crates/speechcore`, `crates/speech-wasm` | Dictation: the speech recogniser, for the desktop app and (as `public/speech.wasm`) for the browser |
| `crates/collab` | Co-editing: the text sequence that converges (word processor), the session's document copy and, with the `server` feature, the session server |
| `crates/docscore-wasm` | omnicore for the browser (a JSON ABI) → `public/docscore.wasm` |
| `crates/latexcore`, `crates/latexcore-wasm` | LaTeX: the outline and problems of a document, tables, sources, formulas, other formats, the drawing of typeset pages → `public/latexcore.wasm` (used by the desktop app too) |
| `crates/texbuild` | Typesetting: the engine, packages, projects on the disk, SyncTeX |
| `src-tauri` | The desktop app: windows, files, fonts, printing, clipboard, window state; the co-editing host, AI requests, WebDAV, the credential store, versions, sharing |
| `src/extras` | Macros (recorder, editor, sandbox), co-editing, the AI assistant, dictation, files downloaded on demand, cloud drives, versions and sharing |
| `src/suite` | Command search, own shortcuts, conversion of many files, repair, recovery, comparison, translation, screen pictures, tabs and windows, the web app offline |
| `src` | The interface (plain JavaScript modules, no bundler): `app.js` and the shell |
| `src/editor` | The word processor: pages, formatting, tables, review, find, undo |
| `src/sheet` | The spreadsheet editor and its commands |
| `src/slide` | The presentation editor, slide drawing, the slide show and its commands |
| `src/pdf` | The PDF editor and its commands |
| `src/diagram` | The diagram editor, quick diagrams, examples, and diagrams inside other documents |
| `src/markdown` | The Markdown editor, its tables and pictures, its files and examples |
| `src/latex` | The LaTeX editor: text, preview, panels, windows |
| `vendor` | The code editor the LaTeX editor is made with (built once, checked in) |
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
