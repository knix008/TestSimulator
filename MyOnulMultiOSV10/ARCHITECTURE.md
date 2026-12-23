# Architecture

Rust reads the sites and prepares every card; the pages only draw. The pages are vanilla ES modules with no bundler. `cargo xtask stage` copies `src/` and the icon into `web-dist/`; Tauri and `myonul-web` both carry that folder inside their executable.

## Layout

- `src-tauri/core` (crate `onul-core`) knows the world.
  - `catalog.rs`: the areas, sites, cities and markets, compiled in from `src/today/catalog.js`, which the pages import too.
  - `fetch.rs`: reads one page of a known site as UTF-8 text and trims it.
  - `parse.rs`: turns a site's answer into headlines. RSS is read with patterns, so one stray `&` does not lose a feed. HTML goes through `scraper`.
  - `info.rs`: the information cards.
  - `reader.rs`: fills a card: limits how many pages at once and merges headlines.
- `src-tauri/src`: windows, tray, dialogs, menus, settings files, and `keeper.rs`, which keeps cards filled while windows rest.
- `src-tauri/web`: `myonul-web`, a small HTTP server with `/api/load`.
- `src/today`: the catalog, and the date card, which needs no network.
- `src/core`: settings, card places, themes, fonts, texts (Korean and English), the printed briefing, undo, errors.
- `src/ui`: `today-view.js` draws the cards and holds no state. `popups.js` builds every dialog. `menus.js` and `tray-menu.js` list the commands.
- `src/app.js`: the one object that holds state and answers what the reader does.
- `src/platform`: `desktop.js` over `tauri-bridge.js`, or `web.js`.
- `xtask`: the project tool (start, builds, icons).
- `test`: tests of the pages and the running program, for Node.js.

The window shell (Rust windows, tray, dialogs as windows, themes) comes from MySysMon V20.

## Reading

`load(areas)` in `app.js` asks Rust for each area (`load_area`). For a news area the reader fetches every chosen site, at most 8 pages at once and 2 from one host. A 429 answer is asked again once. Headlines older than 36 hours are dropped, each site gives up to the chosen number, and the lists are dealt out one from each site in turn (or sorted by time). The same headline from two sites is shown once.

- A card with nothing to show fills up as its sites answer (an IPC channel on the desktop, lines of JSON on the web). A card that already has content changes once, when all have answered.
- Each card remembers the choices it was read with (`signature`). When settings change, only cards whose signature changed are read again.
- A failed reading keeps the old headlines and marks them as old. Failed cards are tried again after 3 minutes, and as soon as the network is back.
- The last content is kept in `cache.json` (in the browser: `localStorage`), so the next start shows something at once.
- A tick every minute looks at the clock: a new day, or the chosen interval, reads everything again.

## Memory

Nearly all of the memory is WebView2; the Rust program itself takes about 20 MB.

- Pages are read and taken apart in Rust, at most 8 at a time, and are gone right after. The web view gets only finished cards.
- Only the cards on screen or within 500 pixels of it are drawn (`setNear`). A card that is scrolled away gives its rows and pictures back and keeps its place in the list.
- A card draws only the headlines it has room for (`FIRST_ROWS`, `fillRows`) and more as it is scrolled.
- A hidden or minimized window puts its web view on WebView2's low memory target.
- A window hidden for 20 seconds (`REST_AFTER`) gives its web view back (`rest_window`). With the last one gone, the WebView2 processes end. The keeper goes on reading what those windows showed, at the chosen interval. Showing the window builds it again (`wake_window`) and fills it from the keeper; nothing is read again unless it is due. Undo steps and an area shown alone do not outlive the rest.

## Safety

Headlines and links come from other people's pages.

- `onul-core` reads only https addresses on the hosts in `SITES`. A test checks that list against the catalog. A page names an area and sites, never an address, so `myonul-web` cannot be used as an open proxy.
- Titles become plain text in `parse.rs` and are escaped again when drawn. Links that are not http(s) are dropped.
- `open_external` refuses anything that is not http(s), so a headline can never start a program.
- Pictures load over https, without a referrer. Several papers name the original picture, up to 5000 pixels wide; `small_picture` asks for their small copy.

## Board and settings

A window's board is `{ hidden, off, layout, width }`. It lists what is left out, so an area or a site added in a later version shows up by itself. `layout` is null while the cards follow the folding grid. The first move or resize gives every card a place; a hidden area keeps its place. `width` is the room the cards had then: at any other width `reflowCards` arranges them in the same order to fill the window, live while it is being resized, and the saved places are not changed. Back at the old width they stand where the reader put them.

`gridSpans` shares the cards over the rows so that no row is partly empty: 16 cards three across would stand in rows of 3, 3, 3, 3, 2 and 2.

Settings live in `settings.json` and `window.json` in `%APPDATA%\MyOnul`, `~/.config/MyOnul` or `~/Library/Application Support/MyOnul`. `MYONUL_CONFIG_DIR` moves them. Each window has its own board, place and fonts; the rest is shared (`WINDOW_FIELDS`, the same list in `store.rs`).

While Settings is open every change is shown but not saved. OK saves it as one undo step; Cancel puts everything back.

## Windows

Every dialog, area window and menu on the desktop is an OS window (`popup-host.html`, `menu-host.html`). In a browser the same markup is drawn inside the page. The close button hides a window; the program ends from the tray or the menu. A second start brings up a message and leaves.

All windows share one WebView2 renderer process and are drawn in software (`BROWSER_ARGS`), as in MyWeather and MySysMon.

## Installer

`src-tauri/windows/hooks.nsh` asks for the language, removes an earlier copy, asks whether to delete saved data, and offers two shortcuts. Linux gets a .deb and an AppImage, macOS a .dmg.
