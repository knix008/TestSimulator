# MySVGEditor — architecture

One page drives everything: `index.html` → `src/main.js` picks the view (the main window, a dialog
window, or the user's guide window) and loads it. The desktop app is the same page in a Tauri 2
webview; `src/platform/native.js` is the only module that knows whether it runs in Tauri or in a
browser.

No Node.js, no bundler: the page is plain ES modules the browser loads itself (`index.html` links the
style sheets; `buildinfo.js` carries the version), CodeMirror is one vendored module
(`vendor/codemirror.js`), and the Tauri API is the `window.__TAURI__` object Tauri puts into every
window (`app.withGlobalTauri`, used through `src/platform/tauriapi.js`). Everything around the app —
the development server, the web build (`dist/` = the sources copied), installers, samples, icons,
guide pictures and the test runner — is the Rust project tool `xtask/` (`cargo xtask …`). The build
scripts in the project root are thin wrappers over it: `build-win.cmd`, `build-web.cmd` / `build-web.sh`,
`build-mac.sh`, `build-linux.sh` (`cargo xtask build <target>`) and `clean.cmd` / `clean.sh`, which delete
every build output themselves, Rust `target` folders included — also `xtask/target`, which
`cargo xtask clean --all` cannot remove while running from it. `.gitattributes` keeps `.sh` files LF and `.cmd` files CRLF.

## The Rust core (`crates/`)

The logic is Rust; the page draws and wires events.

- `crates/svgcore` — path data and the node model (parse, normalize, arcs, serialize, transform,
  bounds, flatten, length, nodes, insert / delete / node kinds, reverse, shapes, freehand), matrices
  (multiply, invert, decompose, transform attributes, angle snapping, the number format), boolean
  operations with curve fitting, simplify / smooth / flatten, stroke to path, tracing, SVG text
  (lossless tree, cleaning, indenting, the problems check), colours (`colors.rs`: CSS colours, HSL,
  the palette), the shape tool's 18 shapes, arcs, tables and connectors (`shapes.rs`), the 32 sample
  drawings (`samples.rs`, written number for number as the former JavaScript wrote them), Markdown
  for the user's guide (`markdown.rs`, pulldown-cmark: heading ids, the outline, raw HTML shown as
  text) and picture files from pixels (`raster.rs`: PNG, BMP, GIF with a median-cut palette, TIFF,
  ICO and a one-page PDF). Pure Rust, no Tauri.
- `crates/svgwasm` — that crate as WebAssembly for the page (`cargo xtask wasm` →
  `public/svgcore.wasm`). Three interfaces: `svg_call` (JSON, for everything), a binary one for
  what runs while drawing and dragging (segments, nodes and points written as numbers straight
  into its memory; see the comments in `svgwasm/src/lib.rs`), and `svg_encode` (RGBA pixels in,
  file bytes out). Matrix multiply / invert take plain numbers.
- `src/editor/rustcore.js` loads it once (top-level await, before the app runs; found next to
  index.html from the module's own address) and calls it synchronously. `pathdata.js`, `geom.js`,
  `boolean.js`, `stroke.js`, `trace.js`, `colors.js`, `shapes.js`, `rasterformats.js`,
  `exporter.js`, `svgdoc.js`, `domain/samples.js` and `ui/guide.js` are its JavaScript faces with
  the old names and object shapes (the node tool keeps its node objects: insertNode / setNodeKind
  write the results back into them). `domain/settings.js` loads before the core, so it keeps its own
  list of the shape ids (a unit test compares it with the core's).
- `src-tauri` links `svgcore` too (tracing), and does what needs the system: files, rendering and
  encoding exports (resvg, image, ravif, svg2pdf), decoding pictures, the clipboard, windows.

What stays JavaScript on purpose: one-line arithmetic that runs constantly (apply a matrix to a point,
lerp, constructors, `fmt`) — a call into WebAssembly costs more than that arithmetic; the DOM
(the live `<svg>`, the canvas overlay, panels) and the browser's own measurements (computed
styles, `getBBox`, text layout). Measured against the former JavaScript (200-curve path): normalize
107 → 32 µs, toNodes 149 → 50 µs, bounds 15 → 9 µs, serialize 143 → 148 µs, freehand 37 → 21 µs.

## The document model

A drawing **is** a live `<svg>` element in the page. Opening a file parses it (`svgdoc.parseSvg`,
scripts and event handlers removed) and imports it into the HTML document; the canvas shows that
element itself. Every tool and command edits the DOM directly; there is no parallel object model,
so anything SVG can express survives editing and saving unchanged.

```text
doc = { svg, history, view: { zoom, x, y }, selection: [elements], layer, context, path, … }
```

- **Layers** are Inkscape layers (`<g inkscape:groupmode="layer">`); guides live in
  `<sodipodi:namedview>`; lock = `sodipodi:insensitive`. Files round-trip with Inkscape.
- **Undo** (`editor/history.js`): each finished change (`app.commit(label)`) stores the whole
  document as text plus the selection as index paths. Undo re-parses that text. Snapshots never
  drift from the drawing, and drawings are small next to memory. A serial number per step tells
  whether the document is saved.

## Coordinates

`editor/geom.js` has the matrix algebra (SVG order a–f). `ops.docMatrix(el)` is an element's
user space → document (root viewBox) space: the product of the transforms on the way up. The
canvas maps document space to viewport pixels with `zoom × userUnit` and a pan offset.

Transforming the selection (`ops.transformElements`) takes a matrix **T in document space** and
writes, for each element, `P⁻¹ · T · P · L` (P its parent's matrix, L its own). `setLocalMatrix`
then either keeps that as a `transform` or — when "apply transforms to shapes" is on and it is
exact — bakes it into the geometry (path data, points, x/y/width/height, cx/cy/r…), scaling the
stroke width when asked. During a drag only the `transform` attribute changes; the final, baked
write happens once on release.

## Paths

`editor/pathdata.js` parses path data (packed numbers, arc flags), normalizes it to absolute
`M L C Z` (arcs → cubics per the SVG implementation notes, quadratics → cubics), serializes it,
transforms it, computes exact bounds (cubic extrema), and converts to and from the **node model**
the node tool edits: subpaths of `{ x, y, hin, hout, kind }`. Shapes (rounded rectangles,
ellipses, stars, spirals, freehand strokes via Ramer–Douglas–Peucker and Catmull–Rom) are made
here too. All of it is the Rust core's (`crates/svgcore/src/pathdata.rs`), as are boolean operations,
simplify, smooth and flatten (`editor/boolean.js` → `geometry.rs`), stroke to path
(`editor/stroke.js`) and the pixel part of bitmap tracing (`editor/trace.js` → `trace.rs`).

## The canvas and the tools

`editor/canvas.js` owns the viewport: the page, the document's `<svg>` in a positioned holder,
rulers drawn on canvases, an overlay `<svg>` in screen pixels (grid pattern, guides, selection box
and handles, the hover outline, snap lines, what the tool draws), snapping (to grid, guides, page,
object edges and centres, nodes), zoom and pan, guides dragged from the rulers, and hit testing
(`document.elementsFromPoint`, then up to the child of the current layer or entered group).

`editor/tools.js` defines the 23 tools as plain objects (`down / drag / up / move / dblclick /
keyDown / overlay / cancel`). They never touch the app directly: they call `canvas.hooks`
(new element with the default style, tool options, text editing, transform preferences) and end
each change with `canvas.changed(label)`, which becomes one undo step.

## Styles

`editor/style.js` reads and writes presentation properties (the style attribute wins, as in CSS),
interprets paint (none, colour, gradient, pattern), edits gradient stops (forking a gradient that
other objects share), makes patterns, markers (`orient="auto-start-reverse"`), filters (one
`<filter>` per element with its parameters in `data-msv-filter` so the panel can edit it again)
and removes unused definitions.

## The app shell

`src/app.js` holds the state, the command table (each command: icon, label, key, enabled,
checked, run — used by menus, toolbar, toolbox, context menus and keys alike), the menus, the
rendering of the shell, documents (open, save, session), clipboard, export and the panels' event
handling. Panels are drawn as HTML strings from state (`ui/panels.js`, `ui/props.js`) and redrawn
after each change; inputs carry `data-*` attributes saying what they change. The source panel is
a CodeMirror 6 XML editor (`ui/source.js`) that applies edits back after a pause when they parse.

Dialogs (`ui/dialog.js`, `ui/appdialogs.js`) are layers over the page in the browser and windows of
their own on the desktop (`ui/winbridge.js` → Rust `open_dialog_window` → `dialogwindow.js`).

## Rust (`src-tauri/`)

Files in their encoding with safe writes (`files.rs`), the explorer, file details and hashes
(`explorer.rs`), the remembered window placement (`window_state.rs`), and in `lib.rs` the window
itself (frameless; the page shows it once drawn), dialog and guide windows, window dragging and
the minimum size the toolbar needs, clipboard text and command-line documents.

The desktop's heavy work is the Rust side's; the page draws and edits:

- `export.rs` — export: resvg renders the drawing (system fonts through fontdb), image / ravif
  encode PNG, JPEG, WebP (lossless), AVIF, GIF, BMP, TIFF and ICO, svg2pdf writes vector PDF, and
  the file is written there (`export_document`); `copy_drawing` puts the rendered picture on
  the clipboard. No canvas in the page, so a big export does not grow its memory.
- `trace.rs` — trace bitmap: decodes the picture (data: URL or file) and hands the pixels to the
  core's tracer (`trace_image`); the page only places the paths.
- In the core (`crates/svgcore`, run by the page as WebAssembly): `geometry.rs` — booleans
  (union, difference, intersection, exclusion, division, cut) the way Inkscape does them: curves
  flattened finely, combined robustly by i_overlay, smooth curves fitted back (original nodes and
  sharp corners stay nodes, straight sides stay straight); simplify, smooth, flatten; stroke to path
  (i_overlay's stroke offsetting with the stroke's joins and caps). `svgtext.rs` — a small
  lossless XML tree (names, prefixes and escaped values as written); the safe optimizing (Clean up,
  optimized SVG), indenting (the source panel's Format) and the problems check.
- `picture.rs` — pictures put into a drawing: read, measured from the header and made a data: URL
  in one step; a picture over 4096 px on its longer side is scaled down first (a JPEG stays JPEG,
  anything else becomes PNG) — embedded at full size it would cost the page its decoded size.
- The problems panel: the core checks the text (repeated ids, broken references, outside pictures,
  empty groups and texts, each with its element's index in document order); the page adds the
  checks that need computed styles and geometry (invisible and zero-size shapes).
- `launch.rs` — the WebView2 arguments all windows share, for low memory: one renderer for every
  window, GPU work inside the browser process (or no GPU, `launch.json` / Settings → GPU
  acceleration, next start), the network service in-process, no background networking. Measured
  ~430 MB in 8 processes with WebView2's defaults, ~225 MB in 5 with these.

The web build runs the same core (WebAssembly); only what needs the desktop side differs: pictures
and PDF are rendered through a canvas and encoded by `editor/rasterformats.js`, and pictures are
decoded by the browser before the core traces them.

The desktop checks (`xtask/src/test/desktop.rs`) check the Rust side in the real app: booleans and
stroke to path against the browser's own isPointInFill / isPointInStroke of the original shapes on a
grid of ~3000 points, every export format by its file signature, trace, clean up with undo, the
launch arguments (one renderer, no GPU process), and that no npm library is loaded.

## Export

Desktop: the Rust side (above). Web: `editor/exporter.js`: plain SVG (editor data removed), optimized SVG (unused defs, empty groups,
comments and metadata removed, numbers rounded), raster images (the drawing rendered through an
`<img>` onto a canvas at the chosen DPI and background; PNG, JPEG and WebP by the canvas, BMP, GIF,
TIFF and ICO by the Rust core from its pixels), and PDF (that picture, Flate-compressed, its alpha as
a soft mask, in a one-page PDF written by the Rust core).

## Tests

`cargo xtask test` runs four categories and prints one summary table (`xtask/src/test/`; a test
report in `test-results/`):

- unit — `test/unit/*.test.js`, ES modules run in a headless Edge / Chrome (`test/unit/index.html`,
  a small `test` / `assert` harness): matrices, paths, nodes, shapes, colours, history, settings,
  templates; string parity and coverage, icon coverage, sample and library well-formedness.
- rust — `cargo test` of `crates/svgcore`, `src-tauri` and `xtask`.
- gui (`gui.rs`) — the web build in headless Edge / Chrome over the DevTools protocol (`xtask/src/cdp.rs`,
  a WebSocket client), with real mouse and key input — drawing with the tools, selecting, moving,
  resizing, grouping, aligning, boolean operations, node editing, properties, layers, symbols, the
  source panel, export, dialogs, themes, language and layout rules.
- desktop (`desktop.rs`, Windows) — the built exe with a throw-away WebView2 profile — its windows,
  the printer list, and printing through the real WebView2 print settings into PDF files (the
  `__MYSVGEDITOR_PRINT_TO__` hook) for A4, Letter landscape and the multi-page guide.

## Printing

`ui/printwindow.js` is the print window (a window of its own on the desktop). Content is a drawing
(svg sized in mm: fit, actual size or a scale) or a document (the guide, zoomed by the scale). The
preview measures the content once in a hidden frame as wide as the printable area and draws every
page as its own sheet. Print mounts the job in a shadow root (`#print-job`) that print media alone
shows, with an `@page` rule, then calls `print_direct` (`src-tauri/src/printing.rs`: WebView2
`ICoreWebView2_16::Print` with printer, paper, margins, copies, duplex, colour, page ranges).
File printers (port FILE:/PORTPROMPT:) save a PDF instead; without printers (macOS, Linux, web) the
system dialog opens with the same page rule.

## Number fields

`ui/numeric.js` watches every window: a plain number field becomes − value (unit) +, a slider gets −
and + at its ends; the buttons send the input and change events typing would.

## Shapes, connectors and menus

- `editor/shapes.js` (pure): the 18 ready-made shapes as path data inside any box (their previews
  are the same data), arcs (pie / chord / arc), table grids, and connector geometry.
- `editor/connectors.js`: a connector is a path with `data-msv-connector` (style) and
  `data-msv-from` / `data-msv-to` (ids). `commit()` calls `updateConnectors` before every history
  step, so connectors follow the objects they join.
- Selection inside groups: `Canvas.deepPick(modifier)` — the setting `selectInGroups` (on by
  default) flipped by Ctrl; band selection takes the leaves of groups in that mode.
- Menus on the Windows desktop: `ui/menu.js` sends the menu as data to one pooled, transparent,
  always-on-top window over the work area of the owner's monitor (`open_menu_window`, `menuwindow.js`),
  which draws it with the same in-page menu code and answers with `menu-event` (choose / close /
  side / switch). That window must ignore its own resize (it is sized just before a menu is drawn).
- Installed fonts come from Rust (`system_fonts`, fontdb) on the desktop — `queryLocalFonts` would
  show a permission prompt at every start; a browser uses it only when it was granted already.
