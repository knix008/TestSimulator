# MySVGEditor — architecture

One page drives everything: `index.html` → `src/main.js` picks the view (the main window, a dialog
window, or the user's guide window) and loads it. The desktop app is the same page in a Tauri 2
webview; `src/platform/native.js` is the only module that knows whether it runs in Tauri or in a
browser.

## The document model

A drawing **is** a live `<svg>` element in the page. Opening a file parses it (`svgdoc.parseSvg`,
scripts and event handlers removed) and imports it into the HTML document; the canvas shows that
element itself. Every tool and command edits the DOM directly; there is no parallel object model,
so anything SVG can express survives editing and saving unchanged.

```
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
here too. Boolean operations, simplify, smooth and flatten use **paper.js** (`editor/boolean.js`,
loaded on first use); stroke to path (`editor/stroke.js`) unites stroke pieces with paper.js;
bitmap tracing (`editor/trace.js`) is k-means colour reduction plus pixel-edge contour tracing.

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

## Export

`editor/exporter.js`: plain SVG (editor data removed), optimized SVG (unused defs, empty groups,
comments and metadata removed, numbers rounded), raster images (the drawing rendered through an
`<img>` onto a canvas at the chosen DPI and background), and PDF (that picture, Flate-compressed
with `CompressionStream`, its alpha as a soft mask, in a hand-written one-page PDF).

## Tests

- `test/*.test.mjs` (node:test): matrices, paths, nodes, shapes, colours, history, settings,
  templates; string parity and coverage, icon coverage, sample and library well-formedness.
- `cargo test`: the Rust side.
- `test/gui.mjs`: the web build in headless Edge / Chrome over the DevTools protocol, with real
  mouse and key input — drawing with the tools, selecting, moving, resizing, grouping, aligning,
  boolean operations, node editing, properties, layers, symbols, the source panel, export,
  dialogs, themes, language and layout rules.
- `test/desktop.mjs` (Windows): the built exe with a throw-away WebView2 profile — its windows, the
  printer list, and printing through the real WebView2 print settings into PDF files (the
  `__MYSVGEDITOR_PRINT_TO__` hook) for A4, Letter landscape and the multi-page guide.
- `npm test` runs all four and prints one summary table (`scripts/test.mjs`).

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
