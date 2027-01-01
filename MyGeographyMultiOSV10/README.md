# MyGeography

MyGeography turns maps into 3D. Choose any place on earth: the program fetches its heights and a map from one of many sites, builds the land, and lights it with the sun of the date and hour you set, with true shadows. It runs on Windows, macOS and Linux as a desktop program and in a browser. The engine is written in Rust; there is no Node.js anywhere.

![The program](doc/images/en/window.webp)

## What it does

- **Maps of many sites:** 23 base maps (18 without a key), 6 overlays and 5 sources of heights are built in, and you can add your own tile servers.
- **3D with AI:** say what you would like, and a model of your choice plans the place, land, buildings and light. Ollama, Claude, OpenAI, Gemini, Grok, Mistral, DeepSeek, OpenRouter and compatible servers.
- **Your own buildings and land,** on real or empty ground.
- **3D land:** up to 2049 × 2049 points, with the map, height colours, steepness, slope direction or hours of sun on it, buildings with their heights, parts, windows and roofs, trees, bridges, walls and masts, and names of places and peaks.
- **Scale and rulers:** rulers, a scale bar, grids of distance, latitude and longitude, and scales along the edges of the 3D block. Metres or feet.
- **The sun:** height and direction for any place, date and hour; sunrise, sunset and twilight; the day as a film; a map of sun hours.
- **Shading and shadows:** land and buildings cast shadows by their true heights, on the map as well as in 3D.
- **Measuring:** distances on the map and along the ground, areas, cut and fill, sections, and what can be seen from a point.
- **Files:** GPX, KML, GeoJSON, GeoTIFF, HGT and ASC come in; STL for 3D printers, GLB, OBJ, GeoTIFF, ASC, PNG, DXF, GeoJSON and CSV go out.
- **Printing to scale** in a window of its own.
- **65 example maps,** 33 of them cities, in `samples/`, shown with pictures on the start page; a tutorial inside the program, documents in Korean and English, 40 themes.

Read next: the [user's guide](USERSGUIDE.md), the [tutorial](doc/Tutorial.en.md), and [how it is built](ARCHITECTURE.md).

## Limits

- **Maps and heights need the internet.** The desktop program keeps what it has fetched; there is no way to fetch a whole region in advance.
- **Heights are as good as the public data:** about 30 m between points for most of the world, some metres of error. Not for surveying or navigation.
- **Mountains outside the area cast no shadow into it.**
- **The maps of services that need a key have not been tried,** because no keys were available: VWorld, Mapbox, MapTiler and Thunderforest.
- **Every service has its own terms.** Read them before you publish or sell pictures, or send many users to a service.
- **Only Windows has been built and tested.** The code and settings for macOS and Linux are there; their installers have to be built on those systems.
- **The program is not signed.** Windows may warn before the first start.

- **Walls are drawn, not photographed.** Windows and storeys follow from the size of a building. GLB and OBJ files have plain buildings and no trees.
- **Not every height is measured.** Buildings without one are estimated from their storeys, size and neighbours; the log counts them. The decks of bridges and the single trees of woods are estimates too.
- **The heights of the land have false hills beside some tall buildings,** because they were measured from the air. They are removed under buildings and around the pylons of bridges only.
- **AI services that need a key have been tried only against a stand-in,** because no keys were available. Ollama was tried for real. What an AI builds is imagined.

## Requirements

- Rust 1.96 or later with the target `wasm32-unknown-unknown`
- For the desktop program: the [system libraries of Tauri 2](https://tauri.app/start/prerequisites/); for installers also `cargo install tauri-cli`
- For the page tests and pictures: Edge or Chrome

## Commands

Each command is a script in this folder: `.cmd` for Windows, `.sh` for macOS and Linux.

| Script | Does |
|---|---|
| `run` | starts the desktop program from the sources |
| `run-web` | serves the web version from the sources |
| `test` | runs every test; `--only engine,server,page,desktop,live` chooses, `--shots` keeps pictures |
| `build-win.cmd`, `build-mac.sh`, `build-linux.sh` | make the installer and copy it here |
| `build-web` | makes the web version as one program |
| `clean` | deletes everything that builds and tests leave behind |

They call `cargo xtask`, which also has `samples [ids]` for the example maps, `pictures [ids]` for the pictures on the start page, and `shots [scenes]` for those of the documents. All of them use the real maps.

## Folders

| Folder | Contents |
|---|---|
| `crates/geocore` | the engine: heights, sun, shadows, measuring, files |
| `crates/geowasm` | the engine for the page |
| `crates/geoserver` | the web server with the page inside |
| `src`, `index.html`, `guide.html`, `print.html` | the page |
| `src-tauri` | the desktop program |
| `samples` | the 65 example maps, [listed here](samples/README.md) |
| `assets`, `doc` | pictures and documents |
| `test`, `xtask` | tests and the project tool |
