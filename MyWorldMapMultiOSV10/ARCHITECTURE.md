# How MyWorldMap is built

One engine in Rust, one page, two shells around it. The engine knows nothing of windows or networks; the page draws and fetches; the shells give it files, printers and a place to keep tiles.

```
 services ──tiles──▶ page (src/*.js) ──bytes──▶ engine (worldcore as WebAssembly, in a worker)
                       │  ▲                            │
                       │  └── heights, shadows, lines ─┘
                       ▼
                WebGL 2 and canvas
   shells:  src-tauri (desktop: net.rs, files.rs, printing.rs)   worldserver (web)
```

## The engine: crates/worldcore

| File | Does |
|---|---|
| `geo.rs` | web map coordinates, the local plane of an area, distances and areas on the WGS 84 ellipsoid, time zones |
| `sources.rs`, `data/sources.json` | the built-in services and how their addresses are made |
| `atlas.rs`, `data/atlas.bin` | the world inside the program: countries, towns, seas, lakes, rivers; finding them, and painting tiles of them |
| `dem.rs` | height tiles of four encodings → one regular grid; coarser tiles stand in for missing ones; mends false walls and gaps; fills holes |
| `raster.rs` | the grid: sampling, slopes |
| `sun.rs` | where the sun stands, sunrise, sunset, twilight, energy under a clear sky |
| `shadow.rs` | shadow depth, light of the open sky, hours of sun |
| `archive.rs` | one large file of tiles: where in it a tile lies |
| `mvt.rs`, `town.rs` | vector tiles → houses: which parts belong together, heights that are missing, usual roofs |
| `roofs.rs`, `buildings.rs` | the shapes of roofs, the triangles of houses, names |
| `things.rs` | trees, bridges, walls, masts and wires |
| `inside.rs` | whether a point lies in a shape; colours |
| `tell.rs` | tells the page how far a long calculation has come |
| `contour.rs`, `measure.rs` | contours, sections, areas, volumes, what is seen |
| `import.rs`, `export.rs` | files that come in and go out |
| `api.rs` | the one door: a question as JSON with bytes, an answer as JSON with numbers |

An area is a rectangle in metres around its middle, measured at that latitude. Within an area the projection's change of scale is small; lengths and areas that are shown come from the ellipsoid, not from the plane.

**Shadows** are found by walking the grid from the sun's side and carrying the height of the shadow along. The result is how deep each point lies below it, so edges can be drawn soft. Houses are added to the heights that cast shadow. Shadows use true heights even when the view raises them.

**The atlas** is made by `cargo xtask atlas` from Natural Earth (public domain, scale 1:50 million; towns 1:10 million) and packed into one file of about 600 KB. Tiles are painted by the engine at any zoom in three sets of colours. They are maps of their own and stand in wherever a service gives no picture.

**Mending.** A point whose neighbours on both sides, sixty metres away, lie more than six times that distance below or above it is not land. It and what hangs on it are emptied and filled from around. A cliff has one high side and stays.

## The page: src

| Files | Do |
|---|---|
| `app.js` | the document, commands, toolbar, menus |
| `scene.js` | from an area to land: fetches, orders, hands over |
| `engine.js`, `worker.js` | the engine twice: in a worker for the land, on the page for quick questions |
| `progress.js` | how far long work has come: a small bar, and a window for what takes longer |
| `net.js` | everything that is fetched; eight at a time |
| `globe.js` | the globe: its tiles, borders, light, hands; also the earth behind the start page |
| `names.js` | names over the globe and the flat map, from the atlas |
| `places.js` | the forty places and the ways to begin |
| `map2d.js`, `measure.js` | the flat map, rulers, scale bar, grids |
| `gl.js`, `view3d.js` | shaders and buffers; camera, light, labels, picking |
| `context.js` | the menus of the right button on the globe of the start page and in the left panels |
| `studies.js`, `panels.js`, `settings.js`, `home.js`, `board.js`, `tutorial.js` | panels, settings, start page, tutorial |
| `sheets.js`, `print.js`, `paginate.js`, `guide.js` | printing and documents |
| `themes.js`, `icons.js`, `flags.js`, `ui.js`, `i18n.js` | looks and words |

There is no bundler: the browser loads the modules as they are.

A land appears in steps: heights, then light, then a coarse map, then the fine map and the houses side by side. Every step asks whether its turn is still the latest, so a new area stops the old one.

**The globe** draws tiles of the web map on a ball in WebGL 2. Every tile is a small net around its own middle, and its place is sent relative to the camera, so that nothing trembles close to the ground. Tiles are split until they are about as fine as the picture; coarser ones stand in until the fine ones come. Borders are strips as wide on the screen as wished. Names and marks are written on a canvas above.

**No area yet.** A new map has no area (`picked` is false) and nothing is fetched for 3D. Drawing an area, choosing a place or a file sets it.

**No stand-still.** The land is drawn as equal squares from one small index list, and a city goes to the graphics card in pieces of 6 MB, some with each picture, while the houses from before still stand. Scales along the edges never have more steps than fit the view, however close a corner comes to the eye.

**Houses** come from a file of the whole world, of which only the table and the wanted tiles are fetched. Each edition is kept for two months, so a list is asked for the latest. A tile that fails is made up from the plain houses of the names' service.

**Bridges** are a web of points joined where the ends of lines meet. Where the web ends it lies on the ground; in between it rises by 5.5 % at most to clear what is below, and high pylons lift it further. Pylons are taken out of the houses, and a lump in the heights that stands alone beside one is levelled for the picture. **Trees** are one small shape drawn many times; 90,000 at most, and woods too large for that keep their photo.

**Walls** are drawn by the fragment shader from where a point lies on its wall and the kind, age and tint of the house; nothing is fetched. They fade to one colour where a window is smaller than a pixel. Roofs take the photo of the map from above.

## The shells

**Desktop** (`src-tauri`, Tauri 2): `net.rs` fetches tiles outside the browser, so services that refuse foreign web pages work too, and keeps them on the disk up to a limit, oldest out first. `files.rs` reads and writes only files the user chose. `printing.rs` prints a window without a dialog on Windows and uses the system's dialog elsewhere.

**Web** (`crates/worldserver`): one program with the page inside. Maps come straight from their services to the browser.

## A .myworld file

JSON: `format`, `version`, `name`, `region` (`lon`, `lat`, `w`, `h` in metres), `map`, `overlays`, `height`, `date`, `minutes`, `zone`, `look`, `camera`, `picked`, `marks`, `shapes`, `ways`, `views`. Tiles and heights are not inside; they are fetched again.

## Tests

`cargo xtask test` runs the groups side by side:

- **engine, server:** `cargo test`; the sun against almanac values, shadows against geometry, distances against known ones, countries against places that lie in them
- **page:** each file of `test/pages` in a headless browser with real mouse and key events, on a made-up land from `xtask/src/serve.rs` whose heights are known, without the network
- **desktop:** the real program in a folder of its own, driven through its WebView
- **live** (only when asked for): one tile of every service that needs no key, and whether two places give two pictures: a service that has closed may send “key required” everywhere
