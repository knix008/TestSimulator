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
| `collab.*` | the co-editing text of `crates/collab` (word processor sessions) |
| `spell.*` | `spellcore::api::call` (spelling, `crates/spellcore`) |
| `pkg.extras` / `pkg.embed` | `package.rs`: the macros part (`myomnidocs/macros.json`) of a ZIP package, and the VBA project of a package or a binary file (`vbahost::legacy`) |
| `vba.*` | `vbahost::api::call`: reading and writing a VBA project, and sessions that run its macros. The interpreter (`crates/vba`) works in slices: the page (`src/extras/vba.js`) asks again while the answer is `more`, so any loop can be stopped, and answers what a macro asks (message boxes, files the user picks, forms). User forms are read by `forms/design.rs`, changed by `forms/draft.rs` and written by `forms/write.rs` (controls that did not change keep their bytes); `src/extras/vbadesign.js` is the page's form designer. The spreadsheet's macros work on the open workbook itself; the word processor's and the presentation's on the model that the page sends and gets back. Functions of a project become worksheet functions (`vbahost::sheet::udf`) |
| anything else (no prefix, or an unknown one) | `docscore::api::call` |

`call_json(request)` takes `{"method", "args"}` as JSON text and answers `{"ok": value}` or `{"error": "message"}`. The WebAssembly module uses it. The desktop host calls `call` directly.

## docscore (crates/docscore)

| Module | Role |
|---|---|
| `lib.rs` | `detect` (the format from the bytes first, the name second), `import`, `export`, `formats` (what can be read and written) |
| `model.rs` | `Document`: meta, page setup, blocks (paragraph, table, page break, rule, TOC), headers and footers, notes, comments, sources, look. Also the JSON the interface exchanges (camelCase). Lengths are in points and the page is in millimetres |
| `import/` | `docx` (also docm/dotx), `doc` (DOC (97–2003) binary through cfb), `hwp` (HWP 5.0 binary), `hwpx`, `hwpdoc` (what the HWP and HWPX readers share), `hwp_lines` (where the pages began when the file was last laid out), `rtf`, `odf` (odt/ott/odp), `html`, `markdown` (pulldown-cmark), `text`, `csv`, `sheet` (xlsx/xls/ods through calamine), `pptx`, `ppt`, `epub`, and one more ZIP-package word-processor format. `mod.rs` holds them together |
| `export/` | `docx` (also dotx), `odt` (with `odf_shapes` for drawn shapes), `hwpx`, `hwp` (with `hwpplan`, what the two HWP writers share), `rtf`, `html`, `markdown`, `text` (also CSV of the tables), `epub` |
| `export/doc.rs` | DOC (97–2003) binary writer: a compound file with the WordDocument stream (FIB, text, piece table), the table stream (character and paragraph properties, style sheet, fonts, section table) and the summary information. Tables, pictures, lists, headers and footers, notes, fields and comments (with their authors and ranges) are written |
| `keep.rs` | What `.docx`, `.odt`, `.rtf` and `.doc` have no words for. After a file is written it is read again; what differs from the document is stored where other programs pass it over (a part of the package, an ignorable destination, a stream), each piece with a hash of what it changes, so what another program edited stays edited. `export_words` writes without it. `tests/coverage.rs` sends every field of the model through the four formats |
| `embedded.rs` | Files embedded in a document: a picture with the object's storage beside it (`fx.obj.ole`, a compound file). Makes and reads that storage (an office file as a package, any other in a packager's object) and gives each format what it writes: `word/embeddings` with an OLE object, an object part, `\object\objemb`, the object pool of `.doc`. slidecore uses it too |
| `lists.rs` | The numbered lists of a document and the numbers of its headings as the list tables of `.rtf` and `.doc`, written and read |
| `graphics.rs` | Charts, diagrams and drawings kept as data on their picture (`Image.graphic`: `{kind, data}`). A drawing (pen strokes, lines, arrows, rectangles, ellipses) is written here: in `.docx` as a group of shapes (`wpg:wgp`, inside `mc:AlternateContent` with the picture as the fallback), in `.odt` as a drawing group, and read back from both. Charts and diagrams are written by the presentation core through `Hooks` that omnicore installs (docscore cannot depend on slidecore): a chart becomes a chart part (`c:chartSpace` with its data as an embedded workbook) in `.docx` and a chart object in `.odt`; a diagram becomes the five diagram parts (data, layout, quick style, colours, drawing) in `.docx`. MyOmniDocs's own attributes (`omd:graphic`, `omd:data`) keep the data exactly in `.odt` |
| `import/hwp3.rs` | HWP 3.x binary reader (the older HWP format): paragraphs, character shapes, tables and pictures |
| `crypt.rs` | Password encryption of `.docx` and `.odocx` (agile encryption with AES-256 and SHA-512 in a compound file); `PASSWORD_REQUIRED` and `PASSWORD_WRONG` errors |
| `merge.rs` | Mail merge: the data (CSV, typed lists, spreadsheets through `import/sheet`), filters and left-out records, merge, IF, record number and next record fields; one document of all records or one a record; envelopes and label sheets |
| `crypt_odf.rs` | Passwords of OpenDocument packages: AES-256-CBC with PBKDF2 is written; Blowfish and AES-256-GCM with Argon2id are read too (omnicore uses it for `.ods` and `.odp`) |
| `compare.rs` | Compare (word by word, the differences as tracked changes) and combine |
| `inspect.rs` | The document inspector, the accessibility checker and readability statistics |
| `codes.rs` | QR codes (all versions, error levels L–H), Code 128 and EAN-13, drawn as PNG |
| `odocx.rs` | `.odocx`: a ZIP holding `mimetype`, `manifest.json`, `document.json` (the model) and `media/` (pictures stored once). Lossless |
| `editor.rs` | `toEditor` / `fromEditor`: the model to the editor's HTML parts and back (body, headers, footers, notes). The markup is what `export/html.rs` writes and `import/html.rs` reads, so styles, fields, notes, comments and tracked changes survive editing |
| `math.rs` | Equations: LaTeX parsed into a small tree (fractions stacked, skewed `\sfrac` and linear; scripts, radicals, large operators, fences, accents, stacks `\overset`/`\underset`/`\xrightarrow`, matrices, cases), written as MathML for the screen and as the equation markup of DOCX files, and read back from both |
| `unimath.rs` | UnicodeMath, the linear form of equations: `to_tex` reads it ((a+b)/2, x^2, √(x), ∑_(i=1)^n, ■(…), brackets that grow, ⁡ for functions, `\name` for symbols) and `from_tex` writes it; the equation window's Linear mode and an equation shown linear in the text use it |
| `hwpeq.rs` | The HWP equation script (a over b, sqrt x …) to TeX and back |
| `shapes.rs` | How a drawn shape looks on a page (HTML export, printing) |
| `citation.rs` | Sources, citations and the bibliography (APA, MLA, Chicago, IEEE) |
| `templates.rs` | The start page's document templates, as models |
| `api.rs` | `call(method, json)`: detect, import, export, fromHtml, toHtml, toEditor, fromEditor, stats, templates, template, formats, new, version, citations, texToMathml, equationLinear (UnicodeMath ⇄ TeX), equationScript (HWP script ⇄ TeX), markdownToHtml, markdownView, mergeData, merge, mergeEach, mergeValues, mergeLayouts, envelope, labels, compare, combine, protect, checkProtection, readability, accessibility, inspect, clean, qrCode, barcode |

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
| `eval/bond.rs`, `eval/db.rs`, `eval/ets.rs`, `eval/group.rs`, `eval/more.rs` | Securities (coupons, prices, yields, durations, odd periods, French depreciation); database D-functions; exponential-smoothing forecasts (AAA, parameters fitted by least squares); GROUPBY, PIVOTBY, PERCENTOF, TRIMRANGE and function names passed as lambdas; regular expressions, full/half-width text, BAHTTEXT, ENCODEURL, FILTERXML, WEBSERVICE (always `#VALUE!`) and IMAGE (a picture value: `value::image_value`, shown by the page, written to files as its alternative text) |
| `calc.rs` | Dependency index and incremental recalculation, with spilling and cycle detection |
| `numfmt.rs`, `dates.rs` | Number format codes and typed-input parsing; date serial numbers |
| `cf.rs` | Conditional formats: which rule applies to each cell now |
| `filters.rs`, `validity.rs`, `paste.rs`, `looks.rs`, `view.rs` | Filter criteria and sorting; data validation; copying with every way of paste special; rich text in cells; headings, zeros, named views, ranges open on a protected sheet, automatic outline, statistics |
| `moreops.rs`, `links.rs`, `changes.rs`, `hfpics.rs`, `cjknum.rs` | Calculation settings, outside data; references to other workbooks with their last values; recorded changes, accepted or rejected; looks and pictures in headers and footers; numbers in East Asian writing |
| `pivot.rs`, `pivot/` | Pivot tables: the source records and their groups (`data.rs`), sums, filters, sorting and values shown as something else (`engine.rs`), calculated fields and items (`calc.rs`), the layout (`layout.rs`), styles (`look.rs`), the ops and what the page asks (`edit.rs`), the records as files keep them (`cache.rs`); files: `io/xlsx/pivot_*.rs`, `io/ods_pivot.rs`, `io/xls_read/pivot.rs`, `io/xls_write/pivot.rs` |
| `whatif.rs` | What-if analysis: goal seek (secant, then bisection, on a scratch copy), data tables (`=TABLE(row,col)`, recomputed after each recalculation) and the scenario summary |
| `outline.rs` | Row and column groups (levels 1‥8), showing and hiding a group or a level, and the Subtotal command's total rows |
| `tables.rs` | Formatted tables and slicers: binding structured references (`formula/structured.rs` parses `Table1[[#Headers],[Col]]`, `[@Col]` …; each reference is bound to a plain range that evaluation, dependencies, row and column shifts and the xls/ods writers use), the 60 built-in styles as looks the page paints, header and total rows, calculated columns, growing as the user types, renames that follow into formulas, convert to range, table filters, and slicer items and selection (a table column filter, or a pivot filter followed by a redraw). `io/xlsx/tables.rs` writes and reads `xl/tables/tableN.xml`; `io/ods_tables.rs` writes and reads `table:database-ranges` |
| `protect.rs` | Sheet and workbook protection: which ops a protected sheet refuses, locked cells, and the password hashes (the legacy 16-bit hash and salted SHA-256/512) |
| `io/` | Files: `xlsx` (read and write), `ods` (read and write), `xls_read` (the BIFF8 reader on every platform: cells, formula tokens, styles, layout, names, notes, links, rules, validation, filters, protection), `xls` (calamine) and `xls_lite` (fallbacks for older BIFF versions), `xls_write` (a BIFF8 writer in its own compound-file container; `xls_write/feat.rs` writes names, filters, rules, validation, links, tab colours and allowed actions), `xls_draw` (pictures, notes and charts as pictures in the drawing layer, both ways), `csv` (also TSV and text, with encoding and separator detection), `html`. `xlsx/features.rs` reads and writes outline levels, protection, scenarios, sparklines, data tables and pivot tables (cache, records and table parts); `ods_features.rs` does the same for ods: data pilot tables, scenario tables and the allowed actions of a protected sheet |
| `io/journal.rs`, `io/xlsx/revisions.rs`, `io/xls_revisions.rs` | Recorded changes as the history parts of shared workbooks |
| `io/xlsx/objects.rs`, `io/xls_draw.rs` (`file_data`, `with_files`) | Files put on sheets as objects: the parts and old drawing shapes of .xlsx and .xlsb, the storages of .xls; the files themselves are packed and opened by slidecore's `embed.rs` |
| `io/xlsb/pivot.rs` | Pivot tables and their caches from the records of .xlsb to the parts of .xlsx |
| `io/xlsx/mashup.rs`, `io/pivot_records.rs` | Queries as formulas of the data-mashup part; pivot tables over data outside of the workbook |
| `json.rs` | The JSON the page sees, and the lossless `json` file form |
| `chartx.rs` | Charts beyond the basic kinds: what the page needs computed from the cells (treemap and sunburst levels from the leading text columns, values of custom error bars, under `computed`), and pivot charts (a chart with `pivot` follows its pivot table: its data range is set from the table's layout after every redraw, subtotal rows left out). `io/xlsx/chartx.rs` writes and reads the extended classic chart parts (combo with a secondary axis, stock, bubble, filled radar, contour, percent-stacked, trendlines, error bars, data labels, axis options, fills) and the newer `cx:chartSpace` parts with a classic fallback; `io/ods_charts.rs` writes and reads chart objects in ods |
| `funcdoc.rs` | Function descriptions in Korean and English, for the function list |
| `templates.rs` | The start page's spreadsheet templates, each a list of ordinary ops |
| `solver.rs`, `analysis.rs`, `flashfill.rs`, `anaops.rs` | Data analysis. `solver.rs`: the Solver (a model kept per sheet; linearity found by finite differences on a scratch copy, then a two-phase simplex, or an augmented Lagrangian with projected-gradient steps and multistart; branch and bound for integer and binary cells; permutations for all-different groups; answer, sensitivity and limits reports; the xlsx `solver_*` names). `analysis.rs`: the analysis tools (descriptive statistics, histogram, correlation, covariance, regression, t/z/F tests, ANOVA, moving average, exponential smoothing, random numbers, sampling, rank and percentile, FFT) with their own t, F and normal distributions. `flashfill.rs`: Flash Fill programs (constants and pieces of neighbouring columns, cheapest first). `anaops.rs`: the ops `solverModel`, `solve`, `analysis`, `flashFill`, `fillSeries`, `advancedFilter`, `consolidate`, the methods `sheet.solve`, `sheet.flashFillPreview`, `sheet.setLists`, and the custom lists autofill uses |
| `recommend.rs`, `bookcheck.rs` | Quick Analysis and recommendations: the kinds of a selection's columns, and the conditional formats, charts (drawn), totals, table, pivot tables (with a preview built on a scratch copy) and sparklines that suit it, each as ops (`sheet.recommend`); `sheet.previewOps` applies ops to a scratch copy. `bookcheck.rs`: looks beyond the used cells (`sheet.excessFormats`, op `cleanExcess`) and the changes of copies of a workbook — from their record of changes, else from differing cells — with conflicts (`sheet.mergeCopy`) |
| `xmlmap.rs`, `io/xlsx/devext.rs` | XML maps: the elements of a schema (an XSD with its named types, references, groups and attributes, or the shape of a sample file: an element seen twice under a parent repeats) tied to cells (`BookMisc.xmlMaps`, op `xmlMap`); `sheet.xmlImport` gives the `set` ops that put a data file into the mapped cells (single elements, and lists whose records go below the heading cell), `sheet.xmlExport` writes the cells as a data file. `devext.rs` keeps the maps and the controls with properties and events (`Control.kind` `ax…`) in our own extension of the .xlsx workbook; .ods and .xls keep them with the rest of the sheet's JSON |
| `calcx.rs` | Merging scenarios from another sheet or workbook, the scenario pivot report (a source block and a pivot table on a new sheet), custom table and pivot styles (parts with fill, text colour, bold, italic and border; the default styles; xlsx `tableStyles` with dxfs) and phonetic guides of cells (runs over a base text, shown or not, the sheet's kana and alignment; xlsx `rPh` and `phoneticPr`), which PHONETIC returns |

### Formula auditing and page layout (sheetcore)

| Module | Role |
|---|---|
| `audit.rs` | Formula auditing: one level of precedents or dependents as arrows (names, ranges and other sheets resolved), the steps of a formula (the innermost part that is ready is evaluated next, and the formula is shown with its value in place; cells with formulas can be stepped into), error checking (errors, inconsistent formulas, ranges that stop before adjacent numbers, numbers stored as text, unlocked formula cells; ignored errors kept per sheet), Go To Special and the watch window's values. The methods `sheet.trace`, `sheet.evalSteps`, `sheet.errorCheck`, `sheet.goToSpecial`, `sheet.watch`, `sheet.printHtml`, `sheet.pageLayout` |
| `pagesetup.rs` | The page setup kept per sheet (paper, orientation, margins, centering, scale or fit to pages, page order, what prints, headers and footers, print area, print titles, manual breaks). It cuts the print area into pages (automatic breaks from the paper and scale, manual breaks, page order), expands the header and footer codes, and writes the printed pages as HTML the print window and the page layout view show. The ops `pageSetup`, `printArea`, `printTitles`, `pageBreak`, `showFormulas`, `ignoreError`; inserting and deleting rows and columns moves what they keep |
| `pagefiles.rs` | The page setup in files: xlsx (page setup, margins, print options, header and footer, breaks, ignored errors, the print area and titles names), ods (page layouts and master pages, print ranges, breaks before rows and columns) and xls (the print names and the page records). The xlsx, ods and xls readers and writers call it at one place each |

## slidecore (crates/slidecore)

slidecore is stateless: the page owns the presentation JSON (`Pres`) and its undo. The core converts files and builds slides from layouts, themes and templates. The methods and the JSON are in [crates/slidecore/API.md](crates/slidecore/API.md).

| Module | Role |
|---|---|
| `api.rs` | `call(method, args)`: new, import, export, themes, applyTheme, layouts, addSlide, templates, template, outline, fromOutline, shapes, shapePath, diagramLayouts, diagramSample, layoutDiagram, diagramText, diagramFromText, pack |
| `lib.rs` | `import(name, bytes)`: picks the reader from the bytes (binary, ZIP package, JSON, flat XML) |
| `model.rs` | `Pres`: slides, elements (shapes, text, pictures, tables, charts, lines, groups, diagrams, sound and video, equations, zooms), the master's drawing, sections, comments, guides, show settings, notes, transitions, animations (with motion paths). Every struct reads leniently, so the page may send partial objects |
| `pptx/` | PPTX files (also pptm, ppsx, potx): `read` (placeholder inheritance resolved, so every element has its final position and font), `write`, `dml` (colors, fills, lines, text bodies), `chart`, `anim` (also motion paths), `diagram` (the diagram parts: data model, layout, style, colours, drawing) |
| `odp/` | OpenDocument presentations: `read` (also flat `.fodp`) and `write` |
| `ppt.rs` | PPT (97–2003) binary presentations through cfb: slides, text, basic shapes, pictures and notes |
| `ppt95.rs`, `pict.rs` | Presentations of the 1995 format; PICT pictures drawn as SVG |
| `ppt_write.rs` | Writes PPT (97–2003): the compound file with its document, current-user and pictures streams; slides, master drawing, text, shapes, groups, pictures, notes, links and actions, animations, transitions |
| `diagram.rs`, `diagram_more.rs` | The diagram layouts (106 in 8 groups, pictures among them): sample items, the text pane's text, and the layout of the items into shapes in a box, in the theme's colours. Many layouts are another layout's algorithm with another node shape, turned or mirrored (`VARIANTS`); `diagram_more.rs` holds the newer algorithms and the turning and mirroring |
| `geom/` | The preset shape geometries (`presets.txt`), evaluated into SVG paths, so the screen draws what the file stores |
| `tablestyles.rs` | The 74 built-in table styles: ids, standard GUIDs and names, the parts of each (whole table, bands, header and total rows, first and last column) and the look of each cell, used by the pptx `tblStyleLst`, the odp cell styles and the ppt cells |
| `layouts.rs`, `themes.rs`, `templates.rs` | The nine slide layouts, the built-in themes, the starter decks in Korean and English |

## pdfcore (crates/pdfcore)

pdfcore is stateful: `pdf.open` returns an `id`. Rendering is pure Rust (the `hayro` crates, with bundled standard fonts). Editing uses the crate's own small object model and writer. Coordinates sent to the page are points from the page's top-left corner, after rotation and crop, so highlights lie straight over the picture. Page indices start at 0. The methods and the JSON are in [crates/pdfcore/API.md](crates/pdfcore/API.md).

| Module | Role |
|---|---|
| `api.rs` | `call(method, args)`: open, close, info, render, thumb, text, search, annots, edit, bytes, save, extract, merge, split, fromImages, toText, outline, fields, images, certCreate, certInfo, certFile, timestampReply, sign, signatures, ocr, compare, tables, fontAdd, fontStatus, archiveCheck |
| `load.rs` | The editable model, built from a parsed (and, if needed, decrypted) file |
| `obj.rs` | A small mutable PDF object model and its writers: the whole file (classic cross-reference table, or object streams with a cross-reference stream), encrypted, or an incremental update appended to the old bytes |
| `edit.rs` | The ops of `pdf.edit`, applied all or nothing: add, update and remove annotations, insert blank pages or pages from a PDF, duplicate, delete, reorder, rotate, crop, redact, watermark, page numbers, headers and footers with Bates numbers, document properties, and the ops of the modules below |
| `forms.rs` | Interactive forms: fields read as JSON, filled with new appearance streams, reset, flattened into the page, designed (added, changed, removed) |
| `sign.rs` | Certificates (`certCreate` self-signed or issued by another, `certInfo`, `certFile`), signing as an incremental update with a detached CMS signature, a visible appearance, the certificate chain in the document security store and an optional RFC 3161 time stamp, and checking every signature (integrity, time stamp, the path to a trusted certificate) |
| `crypto/` | Pure Rust: DER, X.509 certificates, PKCS #12 read and write, CMS signed data (sign and verify; RSA and ECDSA P-256 / P-384), RFC 3161 time stamps (`tsp.rs`: request, token check, a small authority for tests) and certificate path checking to trust anchors, a deterministic random generator fed by the caller's entropy (WebAssembly has no system random source here) |
| `sfnt.rs` | TrueType / OpenType reader (collections too: cmap, metrics, names, style) and the subsetter: `glyf`/`loca` cut to the glyphs used with the original glyph ids, composite glyphs followed |
| `cffglyph.rs` | Glyphs of fonts with CFF outlines (the Korean fonts of Linux and macOS) turned into TrueType ones, so that those fonts are cut down too |
| `fonts.rs` | Fonts for the text the core writes: the standard sans font when WinAnsi has every character, otherwise a `Type0` / `Identity-H` font embedded as a subset with widths and `ToUnicode`, grown as more text comes; where fonts come from (added, host provider, system), word wrapping |
| `sysfonts.rs` | Native only: the computer's font folders indexed from table headers; a face chosen by coverage, weight, italic, style and (for stand-ins) the widths it must match |
| `host.rs` | What a native host may hand over: a font provider, the system's trusted root certificates, a time-stamp client |
| `pdfa.rs` | The PDF/A-2b checks (`archiveCheck`) and the fixes Save as PDF/A applies: forbidden actions and entries removed, annotation flags and appearances, missing fonts embedded (metric-matched stand-ins), XMP metadata |
| `builtin.rs` | The standard fonts the renderer brings along (BSD licence), embedded when no other font is at hand, and always for Symbol and ZapfDingbats |
| `pdfx/` | Files for print (PDF/X-1a, X-3, X-4): `mod.rs` writes them, `rules.rs` checks them, `paint.rs` turns the colors of content, pictures, patterns and blends into inks, `flat.rs` merges what is see-through into pictures, `icc.rs` reads the profile a printing house hands out, `ink.rs` is the color table of the inks both ways and the profile made from it (`assets/cmyk.icc`, public domain, see `assets/NOTICE.txt`) |
| `shape.rs` | Letters that join or run from right to left: which glyphs of a font show them and where each stands; the order such a line is read in |
| `shapes.rs`, `shapes/copy.rs` | The drawings of a page: found, changed, copied out as a small PDF (with a picture and an SVG for other programs) and put on a page |
| `encrypt.rs` | The standard security handler for writing: AES-256 (revision 6) and AES-128 (revision 4), permissions |
| `cstream.rs` | Content streams parsed into instructions and written back: the pictures a page draws (list, add, replace, remove) and editing a run of text in its own font |
| `ocr.rs`, `ocr/`, `ocr_layer.rs` | Text recognition for scanned pages: the page made black and white, levelled and cut into blocks and lines; every line is a picture that `readcore` reads (automatic, Korean, Chinese or English per call); the words are placed by the gaps in the ink; and the invisible text layer it adds (a font without shapes, so none of the computer's is needed). `ocr/measure.rs` (an ignored test) measures how well pages in given fonts are read |
| `crypto/revocation.rs`, `revoke.rs` | OCSP and revocation lists: reading, checking and (for the tests) making them; which evidence counts for each certificate of a signature, what is still to be asked (`needs`, fetched by the host), and the validation data put into the file |
| `compare.rs` | Word-by-word comparison of two documents, and a page's text laid out in rows and columns (for spreadsheets) |
| `optimize.rs` | Smaller files: pictures re-encoded and downsampled, streams compressed, duplicates merged; the archival (PDF/A-2B style) metadata and output intent |
| `annot.rs` | Annotations read as JSON and written as real annotation dictionaries with appearance streams |
| `text.rs` | Text with positions, for selection and search |
| `content.rs` | Writing content streams: the standard sans font, colors, text encoding |
| `geom.rs` | User space (y up) to view space (top-left origin, rotation applied) and back |
| `meta.rs` | The document information and the outline (bookmarks) |
| `images.rs` | A PDF built from pictures, one per page |

omnicore adds `pdf.toXlsx` and `pdf.toPptx`: they read with pdfcore (`pdf.tables`, `pdf.text`, `pdf.render` without text) and write with sheetcore or slidecore, so the cores stay independent of each other. In the same way `graphics.rs` installs docscore's chart and diagram hooks (on the first call): slidecore's chart part and diagram writers and readers (`slidecore::pptx::parts`), its OpenDocument chart object (`slidecore::odp::chart_object`, `read_chart`) and sheetcore's xlsx writer for a chart's embedded data.

## docscore-wasm (crates/docscore-wasm)

It exposes `omnicore::call_json` to the browser through a small ABI: `dc_alloc`, `dc_call`, `dc_result_len` and `dc_free`, with JSON in and JSON out. So all four cores are in one module, `public/docscore.wasm`. zip and cfb pull in `getrandom` and `web-time` built for wasm-bindgen, which leaves placeholder imports in the module. `src/platform/core.js` satisfies them with stubs (`stubImports`), so no JavaScript glue is generated. sheetcore reads `.xls` with its own small reader there, because calamine would pull in more of that glue.

## spellcore (crates/spellcore)

Spelling for every editor, stateless apart from the dictionaries it holds. `spell.load {lang, aff, dic}` takes a dictionary (gzip, base64), `spell.loaded` says which are in, `spell.check {texts, user, ignore, langs, skipUpper}` answers `[[{at, len, word, kind, write?}]]` (places in UTF-16 units), `spell.suggest {word, user}` gives corrections.

- English uses the `spellbook` crate. Korean has its own engine (`ko.rs`): the stems and the endings of the dictionary in compact tables over jamo (about 39 MB for both languages), so a word is right when a stem and allowed endings make it.
- `rules.rs` holds the mistakes that a dictionary cannot see or explains better: 되/돼, 안/않, 할께, 몇일, spacing around 수, 것 and the like, and words judged with their neighbours. Each says why (`kind`, the texts `spelling.why.*`).
- `tests/rates.rs` measures the rates over word lists in `tests/data` (wrong and right words in both languages, words that were not looked at while writing the rules, and the user's guides as running text) and fails when they get worse.
- `src/ui/spell.js` loads the dictionaries from `public/spell` when they are first needed, marks mistakes with the highlight registry (nothing is written into the document) and gathers what the dialog (`src/ui/spellwindow.js`) goes through. `src/spelling.js` knows the texts of each kind of document and how a correction is written back. Where the engine has no highlight registry, or the setting says so, the system's checker marks the text instead.
- `src/ui/spelldict.js` (Settings → Typing) installs a newer Korean dictionary: `spell.unpack {zip}` reads the published ZIP file, tries it on a few words and answers it packed with its version; it is kept in IndexedDB and loaded before the program's own, unless that is newer.

## readcore (crates/readcore)

Reads a line of text from its picture, print or handwriting: Hangul, Chinese characters (Korean, traditional and simplified forms), kana, Latin letters, digits and marks, 21,444 characters in all.

- `net.rs` is the network: convolutions over a picture 48 pixels high, then two attention blocks and a score for every character at each 8 pixels along the line. The matrix products are speechcore's (`math`). `lib.rs` prepares the picture (long lines are cut at their widest gaps), takes the best characters, drops repeats and sets the spaces it missed by the width of the gaps; `Only` leaves scripts out.
- `model.bin` (4.8 MB, weights in 8 bits) is part of the program: no download. It was trained on lines drawn from free fonts, bitmap faces and handwritten letters; `NOTICE.txt` says from what (its copy in `public/readcore` goes with the program).
- `ink.rs` turns pen strokes into lines (the rows with little ink between them, the slope taken out) and draws each for the reader. `pdf.inkText` calls it; `src/ui/inktext.js` groups the strokes of a page, leaves drawings alone and gives the text its place and size in the four editors.
- `tests/read.rs` reads small print in Korean and Chinese and written strokes.

## speechcore and speech-wasm (crates/speechcore, crates/speech-wasm)

Dictation's recogniser: an encoder-decoder speech model (the file format and weights of openly published MIT-licensed models, quantized) run by own code. `model.rs` reads the weights, makes the spectrogram and runs the layers, `session.rs` cuts the sound into phrases at the pauses, `math.rs` holds the matrix products (gemm with threads natively, an own SIMD kernel in WebAssembly), `text.rs` turns spoken punctuation and line commands into characters. `speech-wasm` wraps it for a worker as `public/speech.wasm`. The models are not shipped: `src/extras/packs.js` lists address, size, SHA-256 and licence, and downloads one when the user agrees (desktop: `src-tauri/src/packs.rs`, into the app's local data; browser: IndexedDB).

## collab (crates/collab)

Co-editing. `rga.rs` is a replicated text sequence (each character has an id; inserts name the character they follow, deletes leave tombstones), so every copy that applies the same operations, in any order the server allows, ends with the same text. `wdoc.rs` is a word-processor document as blocks of those sequences with block attributes; `api.rs` exposes it to omnicore as `collab.*` (`wordOpen`, `wordLocal`, `wordApply`, `wordState`, …). With the `server` feature, `server.rs` is the session server the desktop host runs: one tokio task, HTTP for the page (a browser joins at `http://host:port/?join=CODE`) and a WebSocket at `/collab`. A client says `hello` with the session code (or the owner's token); the server answers `welcome` with the latest snapshot and every operation since, numbers each operation it relays (`seq`), keeps the chat and the participants, and answers `denied` to a wrong code. `tests/` holds the convergence tests (random concurrent edits on several copies) and the server tests (two WebSocket clients through a real server on 127.0.0.1).

## The desktop host (src-tauri)

`lib.rs` registers these commands:

- `core_call` (omnicore in-process, off the main thread);
- `open_document_file` / `save_document_file`, where the bytes never cross into the page;
- file reads and writes as text or base64, whose writes are atomic (`files.rs`);
- the clipboard, with HTML and pictures (and on Windows the rich text other programs put there, read for Paste Special);
- `system_fonts` (`fonts.rs`);
- the PDF core's desktop services (`pdfhost.rs`): the operating system's trusted root certificates for signature checking and an HTTP client for RFC 3161 time stamps;
- printing (`printing.rs`): on Windows, WebView2 prints straight to the chosen printer or to a PDF file; elsewhere the system print dialog is used;
- window state (`window_state.rs`, which keeps the place and size per monitor);
- the co-editing host (`collab_host.rs`): `collab_start` binds the session server to 127.0.0.1 or the chosen LAN address, with the session code, only when the user starts a session; `collab_stop` ends it; `collab_status`, `collab_interfaces`;
- AI requests (`ai.rs`): `ai_models` and `ai_chat` to a local model server (`/api/tags`, `/api/chat`, NDJSON) or a chat-completions server (`/v1/models`, `/v1/chat/completions`, SSE), the answer streamed to the page by event; the key comes from the credential store;
- the credential store (`secrets.rs`: the system's store on Windows, an encrypted file elsewhere) for the AI key and drive passwords;
- WebDAV (`cloud.rs`: PROPFIND, GET, PUT with `If-Match`, MKCOL; a 412 answer is reported as a conflict) and local synced folders; the drive services with a sign-in (`drives.rs`; `oauth.rs`: authorization code with PKCE, the answer to a listener on 127.0.0.1, tokens in the credential store) and S3 storage (`s3.rs`, signature version 4). `fakedrives.rs` stands in for all of them in the tests;
- what macros do to the computer (`macroact.rs`: programs, deleting to the recycle bin, moving, attributes, drives, environment, keys): every path is resolved here, places of the system are refused, and `permit.rs` opens the permission window (label `permit-…`) and takes the answer from that window only, so the page cannot answer for the user;
- messages of mail merges and macros (`mail.rs`: MIME, SMTP with TLS or STARTTLS, or `.eml` files for the mail program), sent only after the same permission window;
- named versions (`versions.rs`, kept under the settings folder) and sharing (`share.rs`: a temporary copy, then the system's mail program with the attachment where there is one, else the folder is shown). With `MYOMNIDOCS_CONFIG_DIR` set (the tests) nothing is started outside the app;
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
- **wordtools.js** adds the word processor's further tools to the command table (`wordTools(ctx)` returns `{commands, menus, api}`): mail merge (the data lives in `model.mailMerge`; the preview asks docscore's `mergeValues` for each field's text), passwords and restricted editing (`api.blocks(label)` refuses an `edit()` that the protection does not allow), compare and combine, the inspector, accessibility and readability reports, the date and time, objects, signature lines, QR and bar codes, charts (drawn by `office/chart.js`), diagrams (the presentation editor's layouts drawn by `slide/slidemore.js`), the drawing canvas (`ui/wordwindows.js`), charts, diagrams and drawings kept editable (`data-graphic` and `data-graphic-data` on the picture; Edit chart, diagram or drawing or a double click opens their dialog filled in; a chart or diagram read from a file without its picture is drawn when the document is shown), linked text boxes (`data-name` / `data-next`, the text flowed after each change and when the document is shown), merge to PDF without a print window (desktop: the print view's pages written by the host; browser: `htmlPages` lays the merged HTML out in a hidden frame, cuts it into pages between lines, draws each with SVG `foreignObject` and `pdf.fromImages` makes the PDF), the table of authorities (`ta:` fields), advanced find and go to, the outline view, split and side-by-side views, read mode, the immersive reader, the zoom dialog, the styles gallery, document themes, versions (kept at each save in IndexedDB) and recovery (unsaved documents kept every minute). `wordtools.css` holds their styles.
- **wordviews.js** adds the draft view (DocView `view === 'draft'`: one column as wide as the page's text, breaks labelled, floating objects left out, an optional style area), pages side by side (print layout with the scroll replaced by turning a page or two at a time; the page beside is a copy of the pages), headings folded in the text (`data-folded` on a heading and `data-fold` on what it hides are the view's and are left out of the saved HTML; "collapsed by default" is `ParaX::collapsed`, `data-px="collapsed"`, read from `w15:collapsed` and kept beside other formats by keep.rs) and the navigator's heading commands.
- **wordplus.js** adds the writing tools the same way (`wordPlus(ctx)` returns `{commands, menus, api}`); its texts are `i18n/*-plus.js`, its icons `icons-plus.js`, its styles `wordplus.css`, its checks `test/checks-wordplus.js`. What it puts in the text is plain markup the core reads and writes (docscore `effects.rs`): `.ruby[data-ruby]`, `.enclose[data-enclose]`, `[data-fx]` (outline, shadow, glow), `.ctl[data-ctl]` (form fields), and `img[data-graphic]` for decorative text and ink. The parts:
  - `ui/wordart.js` draws decorative text from its data (28 warps) and `ui/ink.js` is the stroke engine; the spreadsheet and the presentation editor use both. `ink.js` also holds the Draw tools every editor shares: the pencil, the lasso and action pen gestures (`actionGesture`: scratch, loop, line), the shape reader (`recognizeShape`: line, arrow, triangle, rectangle, ellipse, polygon), the drawing ruler (`rulerSnap`) and Ink replay (`inkReplay`), all pure functions or self-contained views; `ui/inkmath.js` reads strokes into TeX by where they lie (fractions, scripts; the symbols through `pdf.inkText`) and is the handwriting pad of the equation window. `editor/pagemodes.js` applies the lasso and action pen to the page (`lassoInk`, `actionInk`). `ui/wordartwindow.js` and `ui/pluswindows.js` are the dialogs.
  - `domain/hanja.js`, `domain/thesaurus.js` read the word lists in `public/lexicon` (made by `scripts/lexicon.py`; sources and licences in `public/lexicon/NOTICE.txt`) when first used. `texthost.js` gives Hanja conversion the text of a spreadsheet's cells or a presentation's text boxes. `domain/quickparts.js` keeps quick parts in local storage, `domain/covers.js` draws the cover pages.
  - `editor/controls.js` is how form fields behave, `editor/pagemodes.js` the modes that lay a surface over the pages (draw table, eraser, ink), `editor/tabledraw.js` the table work behind it.
  - `editor/papers.js` lays out manuscript paper (each letter in its box, by screen-only `[data-ms]` spans that `cleanHtml` drops) and vertical writing (CSS columns, one a page). `editor/paged.js` cuts such a document into one element a page for printing; the core's `pagestyle.rs` writes the boxes and logical margins of the exported HTML. `editor/pdfplus.js` writes all of this into the PDFs made in the page (`pdfpages.js`).
- **editor/docview.js** draws one open document:
  - The paper sheets sit behind a single contenteditable flow (the body, then the notes).
  - A block that would cross a page's bottom margin is pushed to the next page. The push is a margin rule in a style sheet of its own, so it never reaches the saved HTML.
  - Sections with columns: their blocks get a column's width and side margins that put them in their column; a block that does not fit goes to the top of the next column (a top margin below zero), after the last column to the next page. A column break starts the next column; above a continuous section break (`PageSetup.continuous`) the columns of the last page are balanced, and the next section goes on below them. The HTML export prints the same with CSS columns.
  - Headers and footers are separate editable parts, edited in place.
  - Zoom is a CSS scale.
- **editor/flowlayout.js** cuts the text into pages: it measures the lines, rows and notes once, works their places out and writes them as one style sheet. Rows and long footnotes go on on the next page, and laying out again gives the same pages. Columns come in three kinds (`pagex.rs` PageX::column_kind): newspaper, balanced (the section's last page ends even, as above a continuous section break) and parallel (a column break in the last column goes on in the first, under the deepest one); the line between them has its kind, width and colour (`column_rule_*`), drawn under the text and written to HWP (the column definition's kind bits and line), HWPX (`colPr type`, `colLine`) and ODT (`style:column-sep`); DOCX keeps them through keep.rs. `linehints.js` lets the pages of an opened .hwp or .hwpx file begin with the lines they began with (`data-ln`), as long as the text before them is as high as it was; what a change made stale is left out of print and saved copies. `tableflow.js` draws the parts of divided tables, also of tables in their cells, `tableline.js` the tables that are letters of a line.
- **editor/format.js** holds character and paragraph formatting, styles, lists and inserting. Lists are rearranged in the DOM, not with the browser's list commands, which nest lists inside paragraphs and cannot take a checklist apart. **tables.js** handles rows and columns, merge and split, sort and Tab. **review.js** handles tracked changes (`beforeinput` while tracking) and comments. **find.js** is find and replace, shown with the CSS Highlight API. **history.js** is undo: snapshots of the editor's parts and settings, with typing grouped by pauses. The other modules handle AutoFormat, the clipboard, tab stops, drawn shapes, how objects sit in the text and move, table resizing, changed styles and read aloud.
- **pastetools.js** pastes in every way (wordobjects.js joins it): keeping the source's look, merged with the paragraph pasted into (`mergedHtml`: marks, links, lists, tables and pictures stay; each paragraph takes the look of the one pasted into), the text only, a picture of what was copied (drawn through an SVG foreignObject), rich text (imported by docscore's RTF reader), Unicode text, or a link to where the text was copied (a bookmark on its paragraph, another saved document's file, a web address). The setting `pasteMode` is how Ctrl+V pastes; the button after a paste undoes it and pastes the same clipboard another way.
- **wordcharts.js** is the word processor's charts (wordobjects.js joins it). A chart is a picture that keeps its data (`data-graphic-data`) in the presentation model's form (`slide/chartdata.js`), so every kind and option of the chart engine (`office/chartx.js`) is drawn and the files get the chart itself (omnicore `graphics.rs`: a chart part with its workbook in `.docx`, a chart object in `.odt`, an OLE chart in `.hwp`/`.hwpx`; options a format has no words for ride along as our own copy in the part). It has the chart dialog (the kinds of the chart engine, a data sheet that takes pasted rows, a preview), the chart element dialogs of `sheet/chx.js` (`chartsPart` with the prefix `wd.`), a style gallery, colour sets, quick layouts, rows and columns swapped, a chart from the table at the caret, the chart's rows of the right panel and its right-click strip.
- **wordequations.js** is the word processor's equation commands (wordobjects.js joins it): an equation shown in its linear form or built up (`obj.eq.linear` in its `data-ix`, `drawx.rs` EqX; the HTML writer then draws the UnicodeMath text, `ui/mathedit.js` equationLook), one or all at once, and numbered display equations: the paragraph gets a centre stop in the middle and a right stop at the margin, the equation between two tabs and `(n)` as a `seq:` field the document numbers in order (app.js renumberCaptions), with a bookmark `eq_…` a cross-reference points to and says `(n)`. Stops, tabs and the SEQ field are the formats' own, so DOCX, ODT, HWPX and HWP keep it (`tests/equations.rs`).
- **ui/mathedit.js** is the equation window's visual editor: the TeX read into rows of items (symbols and structures with slots), drawn as boxes, typed into at a caret (arrows, Tab, ^ _ /, `\name`, Backspace that takes a structure apart, copy and paste as TeX) and written back as TeX; and the symbol palettes. `ui/equationwindow.js` has the four input modes (visual, TeX, linear, HWP script; the TeX box is always the one the others follow), the template galleries and the matrix of any size.
- **formobjects.js** is the word processor's form objects (wordobjects.js joins it): push buttons, check boxes, radio buttons in groups, combo boxes, list boxes and edit boxes. Each is a drawn shape whose `data-ix` holds `obj.form` (`drawx.rs` FormX, kinds button, check, radio, combo, list, edit), the same the HWP and HWPX readers make of a file's form objects (`import/hwp_form.rs`) and the writers write back (`export/hwp_drawing.rs`, `export/hwpx_drawing.rs`; the binary format has no list box and writes one as a combo box). A click works an object on the page; a radio button's group is `more.ButtonSet.RadioGroupName`, a push button's action `more.CommonSet.Command` (a macro of the document, or a command of the program). The same file makes the older form fields of DOCX files: content controls marked `legacy` (`model::Control`: text type, maximum length, default text, check box size), written as FORMTEXT, FORMCHECKBOX and FORMDROPDOWN fields with their `w:ffData` (`wordml.rs` form_field_start) and read back.
- **picturemore.js** has the picture tools that change pixels or the cut: remove background (slide/pixels.js `withoutBackground` with the brush marks, the boundary found by slidecore `cutout.rs`), artistic effects (`editor/artistic.js`: twelve pixel effects with a fixed noise seed), crop to a shape (ImageX `form` names an outline of shapes.js; the page and the core's HTML mask the picture with the same SVG, `.docx` writes the shape's preset), crop to a proportion, fill and fit, and reset look. What is drawn into the pixels is made again from ImageX `original` in one order — the colour shown through, the background taken out (`cutout`), the effect (`effect`, `effectAmount`) — so each can be changed or taken away later (`artistic.js rebake`).
- The **ui/** modules are the panels and dialogs:
  - `inspector.js`: the right panel, with tabs for format, layout, document and review.
  - `navigator.js`: the structure (headings, tables, pictures, shapes, equations), pages, find results and the Insert tab (`insertpanel.js`); `pagethumbs.js`: the pictures of the pages in it.
  - `navigator.js` also drags headings in the outline: `editor/sections.js` says what a heading's part is (the heading and what stands under it up to the next heading of its level or a higher one) and moves, promotes and demotes it.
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
| `more.js`, `rules.js`, `editing.js`, `panes.js` | The later commands: names, calculation, selection, filling, views, data form, forecast, comparing sheets; conditional format manager, validation, filter and sort windows; keys, sheet groups, dragging the edge of the selection; objects over frozen panes |
| `richedit.js`, `celltext.js`, `cellformat.js`, `fnargs.js`, `cellpick.js` | Typing with looks for parts of the text (also the strip of text commands); drawing such text, patterns and borders; the Format cells window; the window for function arguments, and pointing at cells for it |
| `mirror.js`, `chartsheet.js` | Sheets from right to left; sheets that are one chart |
| `spark.js`, `changes.js`, `files.js`, `printcells.js`, `vectorctx.js` | Sparklines; recorded changes; text files, passwords, what is printed; the cells of a printed page as vector drawings, painted by the same code as the grid |
| `refs.js` | A1 references: column letters, cell and range names, for what the page shows and selects (formulas are parsed by the core) |
| `tables.js` | Formatted tables and slicers: their commands, the Table Design tab, the style gallery, how tables are painted under the cells (bands, header and total rows, filter buttons) and the slicer objects (item buttons, multi-select, clear) |
| `shapes.js` | Shapes on a sheet: the commands `sh.*` for shapes, text boxes, lines, connectors, diagrams, icons, equations, ink, decorative text and pictures. They are the presentation editor's own (`slide/slideui.js`, through a proxy of the app object) under the sheet's names, plus what only a sheet has: how an object sits on the cells, text linked to a cell, snapping to cells, pictures in cells |
| `shapelayer.js` | The layer over the cells that holds the shapes: a slide editor whose slide is the sheet. Its changes go to the core as `shapes` and `image` ops, so undo is the workbook's |
| `printobjects.js` | What lies over the cells, as HTML for `sheet.printHtml` |
| `cellimage.js` | Pictures in cells (IMAGE): each source loaded once and cached, the sheets repainted when it arrives, drawn fit, filled, at natural size or at a given size |
| `chx.js` | Chart elements and the extra chart kinds: the kind gallery and icons, series options (type, secondary axis, colour, markers, smoothing — mixed types make a combo chart), trendlines, error bars, data labels, axes, chart options (fills, bins, quartiles, waterfall totals), pivot charts, the chart's context menu and the Chart elements section of the Object panel |
| `pivots.js` | Pivot tables: the field list with its four areas (in the dialog and the panel), the settings dialogs, grouping, calculations, folding, the buttons drawn on the cells and the double click that lists records. Timelines and the slicers’ connections are in `tables.js` |
| `analysis.js` | Data analysis: the Solver dialog (constraint rows) and its results, the Data → Analysis tools' forms, Flash Fill (Ctrl+E, and a hint after typing next to data), Fill Series, custom lists (kept in the page's storage, sent to the core, offered in Sort), the advanced filter, Consolidate, and the Solver part of the Analysis panel |

### Auditing, page layout and windows (src/sheet)

| Module | Role |
|---|---|
| `audit.js` | Trace precedents and dependents (arrows drawn over the cells; an icon for other sheets that opens a list to jump to), show formulas (Ctrl+`), the Evaluate Formula dialog (evaluate, step in, step out), error checking (green triangles, the error checking dialog, ignore), the watch window (a floating panel updated after every change) and Go To Special |
| `pagelayout.js` | Page setup and Header/Footer dialogs, print area, print titles and manual breaks, the page break preview (pages outside the print area greyed, page numbers, automatic breaks dashed and manual ones solid, breaks moved by dragging) and the page layout view (the pages from `sheet.printHtml`, with rulers, margins and headers and footers typed into in place) |
| `windows.js` | Split window (two or four panes that scroll on their own; the bars are dragged, and dragged to the edge to remove) and New Window (another tab on the same workbook in the core; every change is sent to all its views) |

The editor calls the parts through `SheetEditor.hooks` (`cells`, `over`, `down`, `wheel`, `hover`), and `axes()` gives the frozen and split panes the same layout.

| Module | Role |
|---|---|
| `quick.js` | Quick Analysis (the button at the selection's corner, Ctrl+Q; tabs of formats, charts, totals, tables and sparklines), recommended charts and pivot tables, the performance check and merging copies. The core reads the data and makes every choice's ops (`crates/sheetcore/src/recommend.rs`, `bookcheck.rs`); a choice pointed at is shown by swapping in the sheet `sheet.previewOps` returns (a scratch copy, no undo step) and put back when the pointer leaves |

### Styles, themes, controls, comments and data (src/sheet)

| Module | Role |
|---|---|
| `misc.js` | Cell styles (the gallery, new, modify, delete), document themes (the theme gallery, theme colours and fonts, the theme rows of the colour menus), form controls (inserted next to the selection, drawn as live HTML controls over the cells that write their linked cells; the Format Control dialog), threaded comments (purple cell marks, the hover tip, the Comments section of the Review panel, notes converted), linked pictures (a canvas drawing of the source range, redrawn when its cells change, sent as PNG pictures when saving xlsx), Get Data (the text import wizard with its preview, another workbook's range, a web page's tables; refresh), the accessibility checker, the workbook inspector and document properties. The core part is `crates/sheetcore/src/misc/` |

`developer.js` (Tools › Developer): controls with properties and events (`axButton` … `axImage`, drawn through `misc.js`'s `controlTypes`; values go to the linked cell or the control; a use runs the VBA procedure `<Name>_<Event>` found in the project's procedures, else the assigned macro), design mode (`e.designMode`: presses select, nothing runs), the property grid, the form controls label and group box, XML maps (add from a schema, the XML source window, import, export, delete) and the add-in manager. `addins.js` keeps the user's add-ins (browser storage); `extras/vba.js` gives them to `vba.load`, and `vba.functions` (crates/vbahost `api.rs`: `addin_modules` reads the modules of an .xlam/.xlsm/.xlsb, a vbaProject.bin or a .bas) makes their functions the cells' for workbooks without macros. The macro recorder (`extras/macros.js`) records with relative references when asked: moves of the active cell and `sheet.offset`.

`calcx.js`: merging scenarios (from another sheet, or from another workbook through `sheet.peekScenarios`) and the scenario pivot report, the custom table and pivot style editor (parts listed on the left, the chosen part's look and a live preview on the right) and the manager (modify, duplicate, delete, set as default), phonetic guides (edit by parts, show, settings; `paintPhonetics` draws the shown ones over the cells), and the answers for STOCKHISTORY (a public quote service that needs no key; nothing when offline, so the cell keeps its value) and TRANSLATE (the AI connection of the settings). `tables.js` paints a custom table style's parts through `customCellLook`; the table and pivot style galleries list the workbook's own styles first.

The desktop host's `webfetch.rs` (`fetch_web_page`) reads a web page for the web import; the browser build uses `fetch`, which only works for pages that allow it.

### The presentation editor (src/slide)

| Module | Role |
|---|---|
| `slideeditor.js` | One slide on a stage, with elements that can be selected, moved, resized, rotated and typed into. It owns the `Pres` JSON and its undo |
| `slideui.js` | The commands (`sl.*`), menus, toolbars, panels and dialogs: layouts, themes, transitions, animations, shapes, charts |
| `slidemore.js` | More `sl.*` commands and their panels: diagrams and the text pane, the master view, sections, comments, sound and video, action buttons, zooms, motion paths and the animation pane, the presenter view, rehearsed timings, set up show, pictures and video of the slides, handouts, header and footer, equations, icons, table styles, the chart data sheet, photo albums, reused slides, the sorter and outline views, grid and guides. A command run with `{ values }` takes them instead of opening its dialog or menu |
| `diagramgap.js` | Diagrams from and to other things: text to a diagram, pictures to a picture diagram, a diagram to shapes or to text, a picture for one item |
| `connect.js` | Connectors: the points of a shape, routes, and how they follow the shapes they join |
| `crop.js`, `clip.js`, `vtt.js` | Cropping on the slide; playing the kept part of a clip with its captions; WebVTT and SRT |
| `drawing.js` | The commands for connectors, ink, decorative text, text effects, pictures, the animation painter, captions and trimming (also used on sheets) |
| `inkcommands.js`, `inkdraw.js` | The Draw commands (`sl.inkPencil`, `sl.inkLasso`, `sl.inkActionPen`, `sl.inkToShape`, `sl.inkRuler`, `sl.inkReplay`, `sl.inkToMath`; the sheet maps them to `sh.*`) and what the lasso, the action pen and Ink to shape do to the slide's elements (`inkHooks(editor)` given to the ink surface) |
| `showtools.js` | The slide show's pointer, laser, pen, highlighter, eraser, zoom, and touch and pen input |
| `tablestyles.js`, `tablestylewindow.js`, `tablepen.js` | Table styles painted cell by cell as slidecore's `tablestyles.rs` does; the style gallery (families, previews in the theme, the parts to show); Draw table and the table eraser (split cells along a drawn line, merge across an erased one) |
| `render.js` | Slides to HTML. The editor, the thumbnails, the slide show and printing all draw a slide with it, so they look the same. Shapes use the paths from `slide.shapes` |
| `slideshow.js` | The slide show: full screen, transitions (morph moves matching shapes) and click animations with motion paths, keys to go on, back, to a slide, black or white; links and zooms jump; clips play; the presenter view (timer, next slide, notes), rehearsal and timed advance |

### The PDF editor (src/pdf)

| Module | Role |
|---|---|
| `pdfeditor.js` | Pages drawn by pdfcore as PNG, a text layer for selecting and copying, an annotation layer, and the form's fields as HTML controls over the page. Tools that draw a box add form fields, links, pictures and signatures; the text tool edits a run in place. Undo keeps the document's bytes before each change and opens them again; saving goes through `pdf.save` with the password protection and compact form chosen |
| `pdfshapes.js` | The drawings of a page: picking, moving and sizing them, also to another page |
| `pdfclip.js` | Copy, cut, paste and duplicate for drawings and notes; on the system's clipboard also as a picture and SVG |
| `pdfui.js` | The commands (`pdf.*`), menus, toolbars, panels and dialogs: annotation tools, pages, forms (design, fill, reset, flatten), signatures (handwritten pictures, digital signatures, certificates kept in the app's storage as PKCS #12, the Signatures panel), password protection, text recognition, headers, footers and Bates numbers, comparison (the Differences panel), file size, PDF/A, merge, split, extract, conversion to documents, spreadsheets and presentations |

### The diagram editor (src/diagram)

A drawing is plain data in JavaScript (pages, shapes, connectors, layers); it is saved as `.mdg` (JSON). No Rust core is needed for it, except where a diagram goes into a PDF.

| Module | Role |
|---|---|
| `core/*` | The drawing model and what works on it without a screen: geometry, routing of connectors, layouts, designs, the shape collections, SVG, `.mdg`/`.vsdx`/`.csv` reading and writing, templates and examples, undo |
| `canvas.js` | The page on the screen: drawing, picking, dragging, connecting, editing text |
| `diagrameditor.js` | The editor the app hosts: selection, `change(name, fn)` with undo, pages, clipboard, bytes in each format |
| `diagramui.js`, `diagrampanels.js` | The kind (`diagramKind`): commands (`dia.*`), menus, bars and panels |
| `makers.js`, `makerdialog.js` | Quick diagrams: `parseOutline` reads lines, indents, answers and arrows; `drawMaker` draws one of 12 kinds |
| `gallery.js` | The examples, their pictures and the dialog |
| `picture.js` | A page as SVG or PNG that carries its drawing, and reading it back (`readDiagram`) |
| `embed.js`, `tools.js` | Diagrams inside the other editors: the `diagram.*` commands, insert, edit in a tab of its own, write back (`editor.link`), the right panel's section. `tools.js` is only the list for the left panels, apart from `embed.js` so that the editors can import it without a cycle |
| `exchange.js`, `files.js` | A drawing as text, tables, slides or a document, and the other way |

**A diagram in a file.** The picture put into a document carries the drawing in itself, so every format that keeps the picture keeps the diagram. In a PDF it is a stamp annotation (`pdf.annotDiagram`) with the drawing beside its look.

### The Markdown editor (src/markdown)

The text is the document: a `<textarea>` over a mirror that draws the colours. docscore's `markdownView` (`mdview.rs`) turns it into the preview's HTML (made safe there) with the places of every block, picture, task and table row in the text, so that a change made in the preview is written into the text.

| Module | Role |
|---|---|
| `mdeditor.js` | The editor the app hosts: undo steps, lines and signs, the preview (blocks that did not change stay), both sides scrolling as one, finding, pictures (picking, dragging, sizing), cells written in place, copy and paste |
| `mdui.js` | The kind (`markdownKind`): commands (`md.*`), menus, bars, the right-click menu and panels |
| `table.js` | A table found around the caret, changed (`DEEDS`) and written back with its bars in line |
| `pictures.js` | Pictures by name with their bytes beside the text; Base64 taken out of a text and put back; the marks for size and side; the ZIP a browser saves |
| `paint.js` | The colours of one line |
| `mdfiles.js` | Opening (any encoding), saving with links or Base64, other formats, the pages for printing |
| `samples.js` | The examples (`public/markdown/<language>/*.md`) and their looks on the start page |
| `page.css` | The look of a page: preview, printing, HTML files |

**Saving pictures.** `saving(editor, target)` runs before a `.md` is written. With links it writes the pictures into `images/` beside the file; a different picture of the same name there is never replaced. A copy kept for recovery carries the pictures in Base64 together with their names.

### The LaTeX editor (src/latex)

The text is the document. What is known about it (outline, labels, problems, formulas, tables, sources, other formats) comes from `crates/latexcore`, which runs as `public/latexcore.wasm` in the page on every platform. Typesetting, packages, fonts and the files of a project are `crates/texbuild`, reached through one command, `tex` (`src-tauri/src/tex.rs`; question and answer are `[length: u32][JSON][bytes]`, progress is the event `tex-progress`). In a browser `webdesk.js` answers the file questions from memory and nothing is typeset.

| Module | Role |
|---|---|
| `latexui.js` | The kind (`latexKind`): commands (`tex.*`), menus, bars, status |
| `desk.js` | The open documents and their projects: making, opening, saving with companions, typesetting, exports |
| `latexeditor.js`, `texeditor.js`, `texlang.js` | The editor the app hosts, its text (CodeMirror, `vendor/codemirror.js`) and colours |
| `commands.js`, `inserts.js` | Every command, once; what the buttons put in |
| `panels.js`, `item.js`, `contextmenu.js` | The panels, what the caret stands in, the right-click menu |
| `preview.js`, `pages.js`, `previewwindow.js` | The pages beside the text or in a window |
| `windows/` | Settings, templates, tables, formulas, fonts, sources, packages |
| `project.js`, `backend.js`, `webdesk.js` | A project's files, on the disk or in the page |
| `samples.js`, `words.js` | The examples (`public/latex`); the words of a text for spelling and translation |

**Never saved.** A new document lives in a folder of the app (`latex_drafts`). `saving()` copies its companions beside the target; a different file of the same name is asked about first.

**The engine.** `src-tauri/bin` holds the engine (a sidecar) and `tex-cache.zip`, all it needs for the samples and the menus; it is unpacked on the first run, so that the first document is typeset without a network. `cargo xtask kit` makes both.

### Shared by the office editors (src/office)

| Module | Role |
|---|---|
| `chart.js` | Charts as SVG, for a chart over the cells and a chart on a slide |
| `chartx.js` | The extended chart renderer `chart.js` hands over to when a chart has a newer kind or option: combo charts with a secondary axis, stock, histogram (automatic, width or count bins, overflow and underflow), Pareto, box and whisker, waterfall, funnel, squarified treemap, sunburst, bubble, filled radar, heat map, 100 % stacked kinds and the exploded pie; trendlines (least squares, with equation and R²), error bars, data labels, axis options and fills |
| `common.js` | Color menus, font lists, dialogs with custom bodies, and `typeOfName`, which picks the editor from a file name |
| `panel.js` | The side and bottom panels, with the same look as the word processor's navigator and inspector |
| `structure.js` | The **Structure** tab every editor's left panel opens with: `structureBody(groups)` draws groups and a tree of rows that fold; `nested` makes a tree of rows with levels; `keepPlace` keeps the scroll place when the panel is drawn again. What is listed comes from the editor: `ui/navigator.js` (text), `sheet/structure.js`, `slideui.js`, `pdfdoc.js`, `diagrampanels.js`, `mdui.js` (LaTeX draws its own in `latex/panels.js`) |

### How app.js hosts the editors

Every tab is a document of one type: `word`, `sheet`, `slide`, `pdf`, `diagram`, `markdown` or `latex`.

- **Opening.** `openFile` asks `typeOfName` (`office/common.js`) for the type. Spreadsheet, presentation and PDF files go to `openOfficeFile`, which reads the bytes and calls `sheet.open`, `slide.import` or `pdf.open` (asking for a password when one is needed). Everything else goes through docscore's `import` into the word processor. `newOffice(type)` makes a new one of each type.
- **Kinds.** `sheetui.js`, `slideui.js`, `pdfui.js`, `diagramui.js`, `mdui.js` and `latexui.js` each export a kind (`sheetKind`, `slideKind`, `pdfKind`, `diagramKind`, `markdownKind`, `latexKind`). A kind brings its commands, menus, toolbar, format bar, left, right and bottom panels, status bar, file formats and `create(host, ctx, data)`, which makes the editor. `boot()` merges every kind's commands into the one command table.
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

### The extras (src/extras)

Macros, co-editing, the AI assistant, cloud drives, versions and sharing, added to every editor through small hooks in `app.js` (`initExtras(host, C)` fills `host.js`'s `H` with what they need of the app and adds their commands to the command table). The assistant, the participants and the named versions are tabs of the right panel: `renderRightPanel` draws the editor's own panel, then `decorateAssist` adds the AI tab (always) and the other open ones to its row and fills the body when one of them is on top.

- **macros.js**: where macros are kept (the user's in local storage, the document's in `doc.macros`, written into packages by `pkg.embed`), the security (`adoptExtras` after a file is opened: macros off until enabled, unless the file is in a trusted folder; the message bar), the recorder (commands through `run()`, typing through `onInput`, spreadsheet changes by wrapping the editor's `apply`), the object model (`API`, one function per call) and running. **sandbox.js** is the source of the dedicated Worker a macro runs in: network, storage and worker APIs are removed, the macro's code is wrapped in an async function whose parameters shadow them, and every object-model call is a message to the page (which can pause before each one for Step and can stop the worker).
- **macroeditor.js**: the editor (highlighting, gutter, Run/Step/Continue/Stop, output). On the desktop it is a dialog window that asks the main window through **bridge.js** (`call`/`handle` over window events).
- **collab.js** + **wordsync.js**: a session's client. The word processor maps its blocks to collab's sequences (`wordsync.js` turns the DOM into atoms and back); spreadsheets send their `apply` operations, presentations a diff of objects, PDFs their edits. The owner's copy is the reference: late joiners get its snapshot and the operations since; presence (carets, cells, objects, pages) is drawn over the document.
- **ai.js**: the actions (`ACTIONS`: what each one reads, asks and how its answer goes in), streaming from the host (desktop) or straight from the page (browser), the panel's AI tab, and `insertAnswer` (one undo step).
- **vbaacts.js**, **mailsend.js**, **permitwindow.js**: what a macro asks of the computer (refused unless `macroActions` is `ask`; then the desktop program asks the user), the messages of a mail merge or a macro, and the permission window itself.
- **cloud.js**: drives (WebDAV from the page or the program; services with a sign-in and S3 through the program only), the browser of a drive's folders, open and save with ETags (a conflict asks Overwrite / Save a copy), the start page's Cloud card. **versions.js**, **share.js**, **settingspanes.js** (their Settings tabs).

### Around the editors (src/suite)

Tools that belong to no single editor. `index.js` adds their commands to the menus and exposes them as `suite`. Their texts are in `src/i18n/{ko,en}-suite.js`, their icons in `src/icons-suite.js`.

| File | What it does |
|---|---|
| `palette.js`, `customize.js`, `keys.js` | Command search (Alt+Q); own shortcuts and tool bar buttons |
| `convert.js` | Conversion between the formats of `TARGETS`, many files at once, printing many files as one job |
| `repair.js`, `protect.js` | Opening damaged files (`pkg.repair`); mark as final (`pkg.final`) and the password of a presentation |
| `session.js` | Recovery, versions and automatic saving for every kind of document |
| `compare.js`, `translate.js` | Differences of workbooks, presentations and PDF files; translation of a whole document |
| `capture.js`, `cliphistory.js` | Screen, camera and scanner pictures; what was copied lately (memory only) |
| `start.js`, `tabs.js`, `newpdf.js` | Folders, pins, filter and own templates of the start page; tab order and windows; a new PDF |
| `arrange.js` | The document windows: the open tabs arranged as panes of `#doc-host` (tiled, one above the other, side by side, cascade), two side by side with a line to drag and scrolling together (a sheet by rows and columns, `sheet/arrange.js`; a slide by its number; pages by pixels), reset, hidden windows (`doc.windowHidden`, left out of the tab strip) and the list to switch. On the desktop also the program's other windows (each its own process), through the host's `program_windows`, `arrange_program_windows` and `focus_program_window` (`src-tauri/src/arrange.rs`: the largest top-level window of every process of the same program, placed on the work area of the asking window's monitor; other systems than Windows know only the asking window) |
| `a11y.js`, `narrow.js` | F6 between the parts of the window, names of controls; one side panel at a time on small screens |
| `webfiles.js`, `update.js` | Files opened with a handle in the browser, the service worker (`public/sw.js`); the update check |

In omnicore `repair.rs` rebuilds a package from the local headers of the parts that are left and closes broken XML, and has `cfbmend.rs` in docscore write a compound file (.hwp, .doc, .xls, .ppt) whose sector tables do not agree anew (import does this too), and `finished.rs` reads and writes the "final" mark.

### Interface size, high contrast, double-clicked files, large files

- `uizoom.js`: the interface size is the page zoom of each window (`set_window_zoom` on the desktop, the zoom of the frame made by `uiframe.js` in a browser). Editors divide their document's zoom by `uiZoom()` and multiply what they show by it.
- `themes.js`: `themeNow(settings)` is the theme in use; with `followContrast` the system's `forced-colors` or `prefers-contrast: more` picks one of `CONTRAST_THEMES`.
- `src-tauri/src/handover.rs`: with "in a tab of the running window" the window that had the focus last listens on the loopback address; its port and a random word stand in `open-in.json` in the settings folder. A second start hands its files over and ends.
- `sheetcore/src/packed.rs` and `platform/packedcells.js`: the plain cells of a sheet travel as one text, not as objects.
- `ui/progress.js`: the window with Cancel while a file is read; a late result is closed again.
- Style rules whose last part is `*` and custom properties set on an outer element make the browser take the style of every element of a document anew: avoid both, they cost half a second in a long text.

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

- **rust**: `cargo test -p` for docscore, pdfcore, sheetcore, slidecore, omnicore, collab (with its `server` feature), docscore-wasm and the desktop host, then xtask. The output is streamed and parsed per test. Each crate is also checked for a build without warnings. The crates' tests are in `crates/*/tests/` (and in-module unit tests); the reader fixtures are in `crates/docscore/tests/fixtures` and `crates/sheetcore/tests/fixtures`.
- **gui**: a headless Chromium-based browser over the DevTools protocol (`xtask/src/cdp.rs`) loads the app from `src/`, after the WebAssembly module is built when its sources changed. The fixture files are handed to the page as base64. `test/checks.js` runs one check at a time. It loads its parts (`test/checks-sheet*.js`, `test/checks-slide.js`, `test/checks-word.js`, `test/checks-share.js`), which take its helpers and return command checks; `checks-share.js` covers the extras against stand-ins that the test's web server answers under `/__fake/` (`xtask/src/fake.rs`: a model server in both APIs and a WebDAV drive), so nothing leaves the computer; the PDF command checks are in `checks.js` itself. Each check uses the app's own API (`globalThis.__myomnidocs`) and real DOM events, and console errors count as failures. The last two checks fail when a command has no check, or when two commands of one office editor share an icon.
- **desktop**: `cargo tauri build --no-bundle`, then the release exe is started with a temporary WebView2 profile (`WEBVIEW2_USER_DATA_FOLDER`) and a DevTools port. Nothing of the user's own installation is touched. The same `checks.js` runs inside it, injected as a blob module; its parts are handed over as blobs too. Then come checks only the desktop has: documents written to disk and read back in every word-processor format, and the Settings and About dialog windows.
