# Architecture

One Rust engine does all the work. The page draws what the engine answers. The same engine runs as WebAssembly in the browser and in the desktop window, and natively in the command line and the tests.

```
 page (src/*.js)  ── engine.js ──►  draftwasm (WebAssembly)  ──►  draftcore
        │
        └── desktop.js ──►  src-tauri: files, printing, windows

 mdc (draftcli)  ──►  draftcore            xtask  ──►  builds, tests, samples, pictures, videos
```

## The drawing

`model.rs` holds a `Doc`: unit, layers, blocks, entities, dimension look, paper and named views. An entity has a shape, a layer and a pen; the pen may follow the layer. A dimension stores its points and works its text out when it is drawn. Coordinates are in the unit of the drawing, y points up; scale matters only for paper.

`session.rs` wraps the document in a `Session`: the drawing, its way back, the selection, the relative zero, snapping and the running tool. The way back is a list of earlier documents that share all their unchanged parts, so undo is a swap.

## Tools

`table.rs` lists every tool: its names in both languages, its command words, the steps it asks for and its settings. The page builds its buttons and the prompt row from this table, the command line its words, and the guide its tables. `tools.rs` turns the finished steps into entities. A click, a typed coordinate and a line of a command file all arrive at the same place in the session, so they cannot behave differently.

To add a tool: a row in `table.rs`, its work in `tools.rs`, a picture in `src/toolicons.js`, a test in `crates/draftcore/tests/tools.rs`, and the output of `mdc tools ko` and `mdc tools en` in the guides. A test fails when the guides lack a tool.

## One door in

`api.rs` takes JSON: `{"do": "type", "text": "li; 0,0; 10,0"}`. The answer is `{"ok": …}`, `{"error": …}`, or bytes for files and scenes. The page and the tests use this door; `mdc` calls the session directly.

## The engine, module by module

| Module | Does |
|---|---|
| `geom` | curves: lengths, crossings, nearest points, splitting, maps |
| `construct` | tangents, touching circles, ellipses from conditions, gears |
| `modify` | trimming, corners, offsets, splitting |
| `hatch` | boundaries from a click, pattern lines, islands |
| `calc` | formulas and typed coordinates |
| `paint` | a drawing as strokes, areas and words; SVG |
| `dxf` | DXF in (text and binary) and out |
| `model`, `session`, `table`, `tools`, `api` | see above |

`features.txt` lists what the program has to do and names the tests that prove it. `tests/features.rs` fails when a named test does not exist.

## The page

The page is plain JavaScript modules without a bundler. `app.js` holds the state and the commands; every button and menu row runs through `App.run`. `view.js` draws on two canvases, the drawing below and the tool's preview above. `panels.js` draws the side panels, `forms.js` the windows of the drawing, `settings.js` the settings, `home.js` the start page with `board.js` for its cards and `scenery.js` for the moving backgrounds. `i18n.js` keeps both languages where the words are used: `L('선', 'Line')`. The content security policy forbids foreign scripts.

`numbers.js` turns every `input[type=number]` into the same field with −, + and a unit. `keepsake.js` keeps a copy of unsaved work in the browser's database, which the start page offers after a crash.

`print.html` and `guide.html` are windows of their own with one kind of top row (`reader.js`). `markdown.js` reads `doc/`, `paginate.js` divides a document into pages, and `print.js` lays pages and drawings on sheets of paper.

## The desktop program

`src-tauri` is a Tauri 2 shell without a system frame. It reads and writes only files the user chose in a dialog, opened with the program, or finds in the list of recent files (`files.rs`). It prints to a chosen printer or into a PDF without the system dialog (`printing.rs`) and remembers its place (`window_state.rs`).

These environment variables keep tests away from real settings: `MYDRAFTCAD_CONFIG_DIR`, and in debug builds `MYDRAFTCAD_PAGE` and `MYDRAFTCAD_DEBUG_PORT`.

## Tests

| Group | Where | What |
|---|---|---|
| engine | `crates/draftcore` | geometry, every tool, files, the feature list, the guides |
| cli, server | `crates/draftcli`, `crates/draftserver` | commands on real files, the page over HTTP |
| page | `test/pages` | the real page in a headless browser, with pointer and key events |
| desktop | `test/desktop` | the real program: files, window, printing into a PDF, closing |

`test/pages/layout.js` opens every tab, menu and window in both languages and measures that nothing is cut off or out of line. No test uses a real printer or the user's files.
