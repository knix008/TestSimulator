# Architecture

Two Rust engines do the work: `draftcore` for drawings, and `solid/` for 3D models. The page draws what they answer. The drawing engine runs as WebAssembly in the browser and in the desktop window, and natively in the command line and the tests.

```
 page (src/*.js)  ── engine.js ──►  draftwasm (WebAssembly)  ──►  draftcore
        │
        ├── src/solid/engine.js ──►  worker.js: solid/ (WebAssembly)  ──►  public kernel crates
        │
        └── desktop.js ──►  src-tauri: files, printing, windows

 mdc (draftcli)  ──►  draftcore            xtask  ──►  builds, tests, samples, pictures, videos
```

## The drawing

`model.rs` holds a `Doc`: unit, layers, blocks, entities, dimension look, paper and named views. An entity has a shape, a layer and a pen; the pen may follow the layer. A dimension stores its points and works its text out when it is drawn. Coordinates are in the unit of the drawing, y points up; scale matters only for paper.

`session.rs` wraps the document in a `Session`: the drawing, its way back, the selection, the relative zero, snapping and the running tool. The way back is a list of earlier documents that share all their unchanged parts, so undo is a swap.

## Tools

`table.rs` lists every tool: its names in both languages, its command words, the steps it asks for and its settings. The page builds its buttons and the fields of the right panel from this table, the command line its words, and the guide its tables. `tools.rs` turns the finished steps into entities. A click, a typed coordinate and a line of a command file all arrive at the same place in the session, so they cannot behave differently.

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
| `parts` | the library of parts: tables of sizes and short strokes by kind, turned into a drawing when a part is asked for |
| `regions` | areas between lines, joined to outlines whose arcs stay arcs; lines given a width |
| `convert`, `solids` | drawings to models: heights kept in a drawing (`pieces`), views put together, profiles about a centre line; the views of a model on a sheet |
| `calc` | formulas and typed coordinates |
| `paint` | a drawing as strokes, areas and words; SVG |
| `dxf` | DXF in (text and binary) and out |
| `exchange` | DWG in and out, other releases of DXF, PIC in |
| `machine` | G-code |
| `strokes` | stroke fonts: texts to lines |
| `model`, `session`, `table`, `tools`, `api` | see above |

`features.txt` lists what the program has to do and names the tests that prove it. `tests/features.rs` fails when a named test does not exist.

## 3D models

`solid/` is a workspace of its own because the kernel it depends on needs a newer Rust. The kernel is a public library under the MIT or Apache 2.0 licence; its notices are in `public/licences.txt`. `cargo xtask solid` builds it to WebAssembly and packs it into `public/solid.bin`. The page unpacks it in a worker when the first model opens, so drawings never wait for it.

`solid/src/lib.rs` answers requests in JSON: `run` a command, the `state` of the model, its `scene` as triangles and curves, `frames` of a motion or an exploded view, files in and out. A model is the list of its steps; undo, changing a step and the own file `.sc` rest on that.

| `src/solid/` | Does |
|---|---|
| `commands.js`, `words.json` | the commands on show, names and explanations in both languages |
| `model.js` | the open models, tools in use, keys, menus |
| `form.js`, `fields.js` | builds the fields of a command from its description, and picks from the view |
| `side.js` | the left and right panels |
| `view.js` | draws with WebGL and finds what is under the pointer |
| `play.js` | motion, exploded views, the play bar |
| `draw.js` | sketching by the pointer |
| `starts.js` | the examples, made by the same commands a user gives |

A command without a button is still found by its name. To give it one, add it to `commands.js`.

## The page

The page is plain JavaScript modules without a bundler. `app.js` holds the state and the commands; every button and menu row runs through `App.run`. `view.js` draws on two canvases, the drawing below and the tool's preview above. `panels.js` draws the side panels: `parts.js` the library of parts, whose pictures the engine draws when they come in sight, `toolbox.js` the tools on the left, and on the right the settings of the tool in use or the properties of the selection. What a tool waits for stands on the command line. `forms.js` the windows of the drawing, `settings.js` the settings, `home.js` the start page with `board.js` for its cards and `scenery.js` for the moving backgrounds. `i18n.js` keeps both languages where the words are used: `L('선', 'Line')`. The content security policy forbids foreign scripts.

`numbers.js` turns every number field into the same field with −, + and a unit. `keepsake.js` keeps a copy of unsaved work in the browser's database, which the start page offers after a crash.

`print.html` and `guide.html` are windows of their own with one kind of top row (`reader.js`). `markdown.js` reads `doc/`, `paginate.js` divides a document into pages, and `print.js` lays pages and drawings on sheets of paper.

## Design with AI

An AI never touches the drawing. It answers with a list of commands, and the engine carries out all of them or none.

| `src/ai/` | Does |
|---|---|
| `services.js` | asks each service in its own format and reads the answer while it arrives |
| `design.js` | tells the AI the commands and what is there now, reads its design, has it carried out, sends errors back, three tries at most |
| `talk.js` | the AI tab, the toolbar buttons, the card of the start page |
| `setup.js` | the settings of the models |

For drawings, `Session::design` in `design.rs` runs the lines as one step of undo. For models, `build` sets a checkpoint first and goes back to it when a line fails. `allowed` in `design.js` keeps out every command that reads or writes files. In a model the AI can look up any command and ask about faces, edges and joints before it designs.

On the desktop the request goes through `src-tauri/src/ai.rs`. It alone reads the keys, which are in the system's credential store, and sends them only over https or to this computer. In a browser the key is in the page's storage. The page tests use made-up services (`test/pages/ai.js`), so they need no key and no network.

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
