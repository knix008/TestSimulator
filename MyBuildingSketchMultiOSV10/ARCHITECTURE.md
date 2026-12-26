# Architecture

One Rust engine does all the work. The page draws what the engine answers. The same engine runs as WebAssembly in the browser and in the desktop window, and natively in the command line and the tests.

```
 page (src/*.js)  ── engine.js ──►  bimwasm (WebAssembly)  ──►  bimcore
        │
        ├── desktop.js ──►  src-tauri: files, printing, windows, requests to AI services
        └── live.js ─────►  bimserver: the page itself, and rooms for several people

 mbs (bimcli)  ──►  bimcore            xtask  ──►  builds, tests, samples, pictures, videos
```

## The model

`crates/bimcore/src/model.rs` holds a `Doc`: levels, grids, types and elements. An element has a category (wall, door, duct …), a type, a level, a path of points and its own parameters. A door names its wall as host. Nothing else is stored: solids, drawings, quantities and schedules are worked out from these when they are needed. Lengths are millimetres, z points up.

`edit.rs` wraps the document in a `Session`. Every change goes through `Session::change`, which keeps the way back for undo.

## One door in

`api.rs` and `calls.rs` take JSON: `{"do": "add", "elem": {…}}`. The answer is `{"ok": …}`, `{"error": …}`, or bytes for files and 3D scenes. The page, `mbs call` and the tests all use this door, so what works in one works in the others. Scenes travel as packed numbers, not JSON.

## The engine, module by module

| Module | Does |
|---|---|
| `geom`, `mesh`, `csg` | polygons, solids, cutting |
| `build` | turns elements into solids, with wall joins and holes |
| `forms`, `component`, `assets`, `framing`, `parts`, `terrain` | free shapes, user components, the interior library, trusses, parts, ground |
| `library` | reads `library.bin`, the packed shapes of the larger library; `tools/library.mjs` makes that file |
| `furnish` | reads `furnish.txt`: families of pieces written as parts, each in several sizes and colours; every category of the library holds at least a hundred |
| `roofs`, `runs`, `parking` | roof planes from the slope of every edge, skylights, dormers; flexible lines, insulation, valves, dampers; stalls |
| `views`, `notes`, `drafting`, `sheet`, `seen` | drawings, annotations, detail items and units, sheets, what a view shows |
| `rooms`, `spaces`, `travel` | rooms, their loads, the way out |
| `schedule`, `tables`, `bending` | built-in and self-made schedules, bar bending |
| `standards` | key schedules; standards from another project |
| `fem`, `structure`, `analysis` | the finite element solver; the building as frames, shells and plates with its loads; the results |
| `design`, `ground`, `size` | strength of members, slabs and footings; soil; sizes that hold |
| `weather`, `shade`, `thermal`, `energy` | hours of a year, shadows, heat in each room, the energy report and insulation |
| `mep` | flow, pressure loss and sizes of services |
| `check`, `review` | mistakes and clashes; every problem from every module in one list |
| `tools`, `rules` | drawing tools; formulas and locked dimensions |
| `gen`, `ai`, `search`, `samples`, `script` | buildings from a scheme, from words, by search; examples; visual scripts |
| `import`, `export`, `gbxml`, `bcf`, `cloud` | IFC, DXF, glTF, OBJ, STL; energy exchange; issues; scans |
| `merge`, `compare` | two versions into one; what differs |

The examples in `samples/` are built, sized by the analysis and marked. A test compares the marks, and fails when the generator has changed and the files have not.

`features.txt` lists what the program has to do and names the tests that prove it. `tests/features.rs` fails when a named test does not exist.

## From words to a building

An AI never writes geometry or code. It fills in a scheme: a few wings with a use, a size, storeys, a façade and a roof. `gen::tidy` limits the numbers and `gen::build` makes levels, structure, rooms, furniture and services. `ai::offline` reads the same scheme from words by rules, for use without a model. Changes in words come back as a short list of engine calls; only a few harmless calls are allowed, and all of them together are one undo step.

`src/ai.js` speaks to each service by plain HTTP. In the desktop program the request goes through Rust, because browsers may not call local servers of another origin.

## The page

The page is plain JavaScript modules without a bundler. `app.js` holds the state and the commands; every button and menu row runs through `App.run`. `tools.js` lists the ribbon, `panels.js` draws the side panels, their folding and the library, `settings.js` the settings, `extra.js` the smaller tools. `plan.js` draws on a canvas, `view3d.js` with three.js. `i18n.js` keeps both languages where the words are used: `L('벽', 'Wall')`. The content security policy forbids foreign scripts.

`numbers.js` watches the page and turns every `input[type=number]` into the same field with −, + and a unit, so no window has to build one. `keepsake.js` keeps a copy of unsaved work in the browser's database, which the start page offers after a crash.

`review.js` fills the Problems tab. When the building has changed and the hands rest, it sends a copy of the document to workers (`worker.js`), each with an engine of its own, so that drawing never waits for an analysis. `rules.js` holds the words and the advice for each rule in `review::RULES`.

`print.html` and `guide.html` are windows of their own with one kind of top row (`reader.js`: text size, language, print). `markdown.js` reads `doc/`, `paginate.js` divides a document into pages, and `print.js` lays pages and drawings on sheets of paper. `measure.js` draws the rulers and the scale bar over drawings and over the 3D view; the grid on the ground of the 3D view is a shader in `view3d.js`. `site.js` draws the twenty moving backgrounds of the start page: sky, light, camera and the tower site; `village.js` is the timber village and `scenes.js` the other eighteen, put together from the pieces of `kit.js`. A place is made when it is first shown and given back when another takes over; `cargo xtask backdrops` takes their small pictures (`assets/backdrops/`). `home.js` holds the cards on it, chooses the background, and `board.js` arranges the cards: three columns, moved and resized with the mouse.

`modes.js` holds the ways to show the 3D model (materials, light, lines) and the window that offers them. `orbit.js` lets the camera go over the poles.

## The desktop program

`src-tauri` is a Tauri 2 shell without a system frame. It reads and writes only files the user chose in a dialog, opened with the program, or finds in the list of recent files (`files.rs`). It prints to a chosen printer or into a PDF without the system dialog (`printing.rs`), remembers its place (`window_state.rs`) and can open rooms for others on the network.

These environment variables keep tests away from real settings: `MYBUILDINGSKETCH_CONFIG_DIR`, and in debug builds `MYBUILDINGSKETCH_PAGE` and `MYBUILDINGSKETCH_DEBUG_PORT`.

## The server and the rooms

`bimserver` serves the page, which is inside the program file, and the rooms. A room has a name and a key. Someone who changes the building sends the new state with the revision it is based on. If others were faster, the engine merges both versions and sends again. Undo takes back only one's own changes.

## Tests

| Group | Where | What |
|---|---|---|
| engine | `crates/bimcore` | geometry, exchange, all 65 examples, the feature list |
| cli, server | `crates/bimcli`, `crates/bimserver` | commands on real files, rooms over HTTP |
| page | `test/pages` | the real page in a headless browser, with pointer and key events |
| desktop | `test/desktop` | the real program: files, window, printing into a PDF, closing |

`test/pages/layout.js` opens every tab, menu and window in both languages and measures that nothing is cut off or out of line. No test uses a real printer, the user's files or a real AI service.

## The project tool

`xtask` has a workspace of its own, so building it never waits for the program. `serve.rs` serves the sources as they are, and a reload shows an edit. `cdp.rs` drives a headless browser for tests, pictures and videos; the videos are made of the browser's own frames, never of the screen.
