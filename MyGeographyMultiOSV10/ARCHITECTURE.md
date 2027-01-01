# How MyGeography is built

One engine in Rust, one page, two shells around it. The engine knows nothing of windows or networks; the page draws and fetches; the shells give it files, printers and a place to keep tiles.

```
 services ──tiles──▶ page (src/*.js) ──bytes──▶ engine (geocore as WebAssembly, in a worker)
                       │  ▲                            │
                       │  └── heights, shadows, lines ─┘
                       ▼
                WebGL 2 and canvas
   shells:  src-tauri (desktop: net.rs, files.rs, printing.rs)   geoserver (web)
```

## The engine: crates/geocore

| File | Does |
|---|---|
| `geo.rs` | web map coordinates, the local plane of an area, distances and areas on the WGS 84 ellipsoid, time zones |
| `sources.rs`, `data/sources.json` | the built-in services and how their addresses are made |
| `dem.rs` | height tiles of four encodings → one regular grid; coarser tiles stand in for missing ones; mends false walls and gaps; fills holes |
| `raster.rs` | the grid: sampling, slopes |
| `sun.rs` | where the sun stands, sunrise, sunset, twilight, energy under a clear sky |
| `shadow.rs` | shadow depth, light of the open sky, hours of sun |
| `archive.rs` | one large file of tiles: where in it a tile lies |
| `mvt.rs`, `town.rs` | vector tiles → houses: which parts belong together, heights that are missing, usual roofs |
| `roofs.rs`, `buildings.rs` | the shapes of roofs, the triangles of houses, names |
| `things.rs` | trees, bridges, walls, masts and wires |
| `build.rs` | buildings and land of the user's own; they join the houses and the grid before light and shadow |
| `ai.rs` | the form an AI fills in, what it is told, the check of its answer, and the rules that stand in without one |
| `tell.rs` | tells the page how far a long calculation has come |
| `contour.rs`, `measure.rs` | contours, sections, areas, volumes, what is seen |
| `import.rs`, `export.rs` | files that come in and go out |
| `synth.rs`, `cityscape.rs` | the 20 made-up lands and 10 cities behind the start page |
| `api.rs` | the one door: a question as JSON with bytes, an answer as JSON with numbers |

An area is a rectangle in metres around its middle, measured at that latitude. Within an area the projection's change of scale is small; lengths and areas that are shown come from the ellipsoid, not from the plane.

**Shadows** are found by walking the grid from the sun's side and carrying the height of the shadow along. The result is how deep each point lies below it, so edges can be drawn soft. Houses are added to the heights that cast shadow. Shadows use true heights even when the view raises them.

**Mending.** A point whose neighbours on both sides, sixty metres away, lie more than six times that distance below or above it is not land. It and what hangs on it are emptied and filled from around. A cliff has one high side and stays.

## The page: src

| Files | Do |
|---|---|
| `app.js` | the document, commands, toolbar, menus |
| `scene.js` | from an area to land: fetches, orders, hands over |
| `engine.js`, `worker.js` | the engine twice: in a worker for the land, on the page for quick questions |
| `progress.js` | how far long work has come: a small bar, and a window for what takes longer |
| `net.js` | everything that is fetched; eight at a time |
| `map2d.js`, `measure.js` | the flat map, rulers, scale bar, grids |
| `gl.js`, `view3d.js` | shaders and buffers; camera, light, labels, picking |
| `ai.js`, `wish.js` | asks a service; the window of the wish and the plan carried out |
| `studies.js`, `panels.js`, `settings.js`, `home.js`, `board.js`, `tutorial.js` | panels, settings, start page, tutorial |
| `sheets.js`, `print.js`, `paginate.js`, `guide.js` | printing and documents |
| `backdrop.js`, `themes.js`, `icons.js`, `flags.js`, `ui.js`, `i18n.js` | looks and words |

There is no bundler: the browser loads the modules as they are.

A land appears in steps: heights, then light, then a coarse map, then the fine map and the houses side by side. Every step asks whether its turn is still the latest, so a new area stops the old one.

**No stand-still.** The land is drawn as equal squares from one small index list, and a city goes to the graphics card in pieces of 6 MB, some with each picture, while the houses from before still stand. Scales along the edges never have more steps than fit the view, however close a corner comes to the eye.

**Houses** come from a file of the whole world, of which only the table and the wanted tiles are fetched. Each edition is kept for two months, so a list is asked for the latest. A tile that fails is made up from the plain houses of the names' service.

**Bridges** are a web of points joined where the ends of lines meet. Where the web ends it lies on the ground; in between it rises by 5.5 % at most to clear what is below, and high pylons lift it further. Pylons are taken out of the houses, and a lump in the heights that stands alone beside one is levelled for the picture. **Trees** are one small shape drawn many times; 90,000 at most, and woods too large for that keep their photo.

**Walls** are drawn by the fragment shader from where a point lies on its wall and the kind, age and tint of the house; nothing is fetched. They fade to one colour where a window is smaller than a pixel. Roofs take the photo of the map from above.

**AI.** The model never draws and never runs commands. It fills in one form (`ai.rs`, as a JSON schema where the service knows them): place, size, light, land and buildings in metres from the middle. The engine clamps every number and leaves out what lies outside; the page looks the place up by name and then builds as if a user had entered it, so undo, saving and editing work the same. A service that refuses the schema is asked again with the form in words.

## The shells

**Desktop** (`src-tauri`, Tauri 2): `net.rs` fetches tiles outside the browser, so services that refuse foreign web pages work too, and keeps them on the disk up to a limit, oldest out first. `ask_service` in `lib.rs` carries questions to an AI for services that refuse web pages. `files.rs` reads and writes only files the user chose. `printing.rs` prints a window without a dialog on Windows and uses the system's dialog elsewhere.

**Web** (`crates/geoserver`): one program with the page inside. Maps come straight from their services to the browser.

## A .mygeo file

JSON: `format`, `version`, `name`, `region` (`lon`, `lat`, `w`, `h` in metres), `map`, `overlays`, `height`, `date`, `minutes`, `zone`, `look`, `camera`, `marks`, `ground`, `relief`, `buildings`, `shapes`, `ways`, `views`. Tiles and heights are not inside; they are fetched again.

The maps in `samples/` are such files. `cargo xtask samples` makes them from the list in `src/examples.js`, with a mark at the highest point, measures and three views taken from the real heights. Names may have an English twin, `en`, which is shown when the program speaks English.

## Tests

`cargo xtask test` runs the groups side by side:

- **engine, server:** `cargo test`; the sun against almanac values, shadows against geometry, distances against known ones
- **page:** each file of `test/pages` in a headless browser with real mouse and key events, on a made-up land from `xtask/src/serve.rs` whose heights are known, without the network
- **desktop:** the real program in a folder of its own, driven through its WebView
- **live** (only when asked for): one tile of every service that needs no key
