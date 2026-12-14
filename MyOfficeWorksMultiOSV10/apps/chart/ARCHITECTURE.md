# MyOfficeWorks — Create charts (`apps/chart`) — architecture

Create charts (차트 만들기) is one of the four functions of **MyOfficeWorks 1.0.0**; it makes charts from tables for
**Web, Windows, macOS and Linux** (Tauri 2). The window chrome: frameless window, brand + Home + menus in the title row,
coloured icon toolbar never clipped, tabs, status bar, popups as OS windows on the desktop and frames on the web.

Inside MyOfficeWorks (`src/suite/suite.js`, a copy of `shared/suite.js`; outside the program every function of it does
nothing):

- The function never shows its own start page: it opens straight to a new chart (starter data) or the chart opened.
  Home in the title row, Ctrl+Shift+H, File › Start page and closing the last chart call `suite.goHome()` (back to the
  MyOfficeWorks start screen, after the function's own "save changes?" questions). A new chart nobody has touched is
  not dirty, so leaving does not ask to save it. Examples are opened from the start screen's Examples card.
- The welcome window shows only on the start screen when the program starts; the function's own welcome window opens
  only from Help.
- Theme (random theme included), language, the start screen, pop-up windows and the screen change are common settings,
  set only in the start screen's Settings window and applied to every function. The function's Settings window
  (`renderSettings` in `popup.js`) keeps General (topped by `suite.commonSettingsNote()`, whose **Open common
  settings** button calls `openCommonSettings()`), Font, Workspace, New charts, Data import, Recent and Shortcuts; its
  Defaults keep theme and language. The theme drop-down has no custom-theme entry; the toolbar and status bar theme
  and language buttons change the common value. Chart themes and palettes of the charts themselves are separate.
- The panel show / hide buttons in the title row and the fold buttons on the panels use one blue picture in every
  function (a window outline with the panel's part shaded).

Identifiers of this folder's own build and code: product name `MyChartMaster` and identifier
`com.shkwon.myofficeworks.chart` (`src-tauri/tauri.conf.json`, the function built alone for development), package
`mychartmaster`, localStorage prefix `mychartmaster.`, env prefix `MYCHARTMASTER_`, dev server port **1476**, file type
`.mychart`.

## Folders

```text
src/
  main.js app.js popup.js viewer.js styles.css chart.css themes.js icons.js icons-net.js icons-chart.js icons-chart-more.js
  icon-tones.js i18n.js i18n/{ko,en,chart-ko,chart-en}.js popups-chart.js stepper.js flags.js
  ui/        shell helpers (dom, tooltip, dropdown, startboard, startlayout, startpage, background, tutorial)
  views/     chartview.js (gallery + stage + panels), datagrid.js (virtual grid), inspector.js (five tabs)
  platform/  native.js (Tauri / web boundary), popups.js (popup windows), idb.js (web file handles)
  domain/
    settings.js recent.js helpdocs.js
    data/      table.js importers.js exporters.js xls.js zip.js xml.js
    chart/     types.js render.js palettes.js doc.js samples.js
    export/    chartexport.js docexport.js images.js
src-tauri/   Rust: windows, popups, files, printing, fonts, instances, AVIF (ravif)
test/        unit (node:test), e2e (CDP: web.harness/suite, desktop.harness/suite, features.mjs)
doc/         Tutorial.md, Tutorial.en.md, UserGuide.md, UserGuide.en.md, images/{ko,en}
samples/     generated .mychart samples and data files (npm run samples)
```

All domain modules are plain ES modules without DOM (except `chartexport.js`'s raster path, which needs a canvas),
runnable under Node 22 (`node --test`).

## Contracts between modules

### Table — `src/domain/data/table.js`

```js
Table = { columns: [{ name: string, type: 'number' | 'text' | 'date' }], rows: Cell[][] }   // every row as long as columns
Cell  = number | string | null

createTable(names | [{ name, type }], rows) → Table      // pads rows, infers types
fromMatrix(rows, { header: 'auto'|'yes'|'no', decimal: 'auto'|'.'|',', maxRows }) → Table   // header detection, numbers coerced
parseNumber(text, { decimal }) → number | null           // "1,234.5", "1.234,5", "12%", "$3", "₩1,000", "(42)", "1.2k"
parseDate(text) → ms | null                              // ISO, slashes, "2024년 3월 1일"
inferTypes(table) / coerceNumbers(table)                 // in place
setCell, renameColumn, insertRow, deleteRows, insertColumn, deleteColumns, moveColumn, sortRows, transpose → new Table
matchingRows(table, text) → row indices; columnStats(table, c) → { count, numbers, empty, distinct, sum, mean, median, … }
```

Edits never change their input; `ChartDoc.setTable` keeps the old one for undo.

### Importers and exporters — `src/domain/data/importers.js`, `exporters.js`

```js
importData(bytes | string, name, { header, delimiter, encoding, decimal, sheet, maxRows, format? })
  → Promise<{ format, table, sheets?, sheet?, delimiter?, document? /* .mychart JSON */ }>
importPasted(text, options) → same   // tab-separated, CSV, Markdown, HTML or JSON as it looks
importSheets(bytes, name, options, first?) → Promise<[{ name, table, extras }] | null>  // every sheet with data
detectFormat(name, bytes) → 'mychart'|'csv'|'tsv'|'text'|'json'|'xlsx'|'xls'|'ods'|'xml'|'html'|'markdown'
clipboardText(plain, html) → string   // a table copied as HTML only → tab-separated rows; clipboardHtml(rows)
decodeText(bytes, 'auto' | encoding)  // BOM, UTF-8 (fatal), EUC-KR, Windows-1252
exportData(table, 'csv'|'tsv'|'json'|'markdown'|'html', { title }) → string;  toXlsx(table) → Promise<Uint8Array>
toXlsxBook([{ name, table, sheet }]) → Promise<Uint8Array>   // one worksheet per sheet, strings and styles shared
```

`xls.js` reads Excel 97-2003 files: the compound file (FAT, DIFAT, mini stream) and the BIFF8 records of its
`Workbook` stream (SST with CONTINUE, LABELSST, NUMBER, RK, MULRK, LABEL, BOOLERR, FORMULA results, FORMAT / XF for
dates, the 1904 date system).

**Sheets** (`domain/chart/doc.js`): a `ChartDoc` holds `pages`; the active sheet's state is in `table` / `chart` /
`sheet` / the undo stacks (what everything else reads), the others wait in their page. `selectPage`, `addPage`,
`duplicatePage`, `removePage`, `renamePage`, `movePage`, `allPages`; `.mychart` adds `sheets` and `activeSheet`.
The tab bar is `ui/sheettabs.js` (in the chart view's data panel and in the data window, which sends
`{ type: 'sheet', action, index }`; its edits carry `page` and are dropped if another sheet is shown meanwhile).
`ui/dropfiles.js` hands files dropped on the data and chart windows to the main window (`drop-paths` on the desktop,
`drop-files` with the bytes on the web).

Errors are thrown as `new Error('import.empty')` etc.; the app shows `t('error.<code>')`.
`zip.js` reads stored / deflated entries (DecompressionStream `deflate-raw`) and writes archives; `xml.js` is a
forgiving XML / HTML reader (`parseXml(text, { html })`, `findAll`, `textOf`, `attr`).

### Charts — `src/domain/chart/`

```js
CHART_TYPES: [{ id, group, ko, en, koDesc, enDesc, roles: [{ id, kind: 'any'|'number', multi?, optional? }], icon }]
autoMapping(table, type, previous?) → mapping       // keeps what still fits; category from text, values from numbers
Chart = { type, title, subtitle, mapping: { category, values[], x, y, size, label, group, open, high, low, close,
          source, target }, options: defaultOptions() }   // mapping numbers are column positions

renderChart({ table, chart }, { width, height, language, theme, titles, animate })
  → { svg, width, height, marks, legend: [{ name, color, hidden }], warnings, chart /* normalized */, error }
```

`render.js` is pure: text widths are estimated (CJK wider), scales use `niceTicks` (or log decades), category labels
rotate or thin out when crowded. Marks are `class="mark …" data-s data-r data-tip`; legend items `data-legend`.
With `titles: true` (exports) each mark also gets an SVG `<title>`. A chart that cannot be drawn (no rows, no number
column) returns `error` and an SVG with the message. `palettes.js` has 20 categorical palettes, 8 ramps and colour
helpers (`seriesColor` honours `options.colors[i]`).

`ChartDoc` (doc.js): `{ id, name, path, handle, table, chart, dirty, undoStack, redoStack, selection, source? }`;
`setTable`, `setChart(patch, { merge })` (a run of edits with the same merge key within 1.2 s is one undo step),
`setType`, `undo`, `redo`, `toJSON` / `serialize` / `ChartDoc.fromJSON`. `.mychart` = `{ format: 'mychart', version: 1,
app, created, modified, chart, data }`.

`starters.js`: `STARTERS`, the starter table of each type that has no sample (low/high, flows, tasks, dates, raw
measurements …); `starterFor(type)` takes the type's sample, else its starter, else its base type's sample.
`samples.js`: `SAMPLES` (31; `build(language)` → `{ name, table, chart }`), `SAMPLE_GROUPS`,
`starterFor(type)` (the data a new chart of a type opens with), `blankTable()`.

### Exports — `src/domain/export/chartexport.js`

`exportChart(doc, format, { width, height, scale, background, includeData, language, theme, paper, orientation,
quality, avif })` → `{ content, ext, mime }` for png, jpg, webp, gif, avif (`images.js`, AVIF through the Rust
`encode_avif` command on the desktop), svg, pdf (`chartPdf`: JPEG picture page + monospaced data pages with the
reader's Korean CID font), html (`chartHtml`: inline SVG with a tooltip script and the data table), docx and markdown
(`docexport.js` with the picture and `chartDataTable`).

### App, views and popups

- `app.js` holds the tabs (`state.docs`), the command table (menus, toolbar, shortcuts, context menus and the
  tutorial all run commands by id), file I/O through `platform/native.js`, and the popup message handlers.
- `views/chartview.js` mounts once per active tab and is refreshed on changes (`update({ inspector, grid })`); the
  inspector is not re-rendered while the user is typing in it (live `input` events), only on `change`.
- `views/datagrid.js` draws only the visible rows; edits go back through the app (`changeTable`) so they are undoable.
  An edit in progress belongs to the tab it started in (switching tabs drops it).
- `popups-chart.js` (export, import, print, palette, datastats + Settings tabs Layout, Charts, Data) asks the main
  window for data with actions (`chart-preview`, `import-preview`, `print-request`, `stats-request`) and gets
  `{ type: … }` messages back. Popup kinds must match `POPUP_KINDS` in `src-tauri/src/lib.rs` (a unit test checks).
- `sheet.js` (+ `sheet.css`, `icons-sheet.js`, `i18n/sheet-{ko,en}.js`) is the **data editor window**: the active chart's table as an
  Excel-like sheet in a window of its own (desktop `doc-sheet` through `open_doc_window`; web `index.html?viewer=sheet&ch=…`).
  The main window owns the data and the undo history: it sends `{ type: 'doc' | 'state' | 'none' | 'close' | 'ping' }`
  (Tauri event `sheet-to-window` / BroadcastChannel `mychartmaster-sheet-<ch>`), the window answers with `edit`, `undo`,
  `redo`, `activate`, `make-chart`, `chart-range`, `open-data`, `open-chart`, `print`, `dock`, `closed` (`sheet-to-main`).
  `domain/data/formula.js` (parser, ~110 functions, reference moves, number formats) and `domain/data/sheet.js`
  (sheet rows = header row + table rows; formulas / formats / widths in `doc.sheet`, saved in .mychart and .xlsx).
  `domain/data/sheet-tools.js` adds borders (`bd`), conditional formats (`cf`), table styles, remove duplicates, text tools,
  text to columns and transposed paste — all as pure functions over the same model.
- The same `sheet.js` also runs **embedded** in the chart view's data panel (`?viewer=sheet&embed=1`, an iframe made by
  `views/chartview.js` when `settings.gridStyle === 'sheet'`, the default). It talks to the app over its own
  BroadcastChannel (`embedLink` in app.js, on the desktop too), reports its selection (`selection`) so the main window's row
  and column commands act on it, asks for its own window with `detach`, hides its tabs, wraps its toolbar, and passes the
  main window's keys (Ctrl+S, Ctrl+N, Ctrl+Tab …) on to the parent document. While the data window is open the frame is
  kept but hidden and gets no messages; docking re-sends the data and the window's selection to it.
- `settings.dataMain` (default on) swaps the panes: the data panel fills the middle and the chart stage becomes the
  panel (`.ch-view.data-main`, CSS `order` only — the frame is never moved, which would reload it). `bottomHeight` /
  `gridWidth`, the splitter and Ctrl+J then size and fold the chart (`fold-chart`); the stage bar carries the chart
  panel's name, swap and fold buttons. `dataMainShown()` in app.js is off while the data window is open or in
  "chart only", so the chart returns to the middle then. Tests pin `dataMain: false` except `layout.dataMain`.
- `ui/background.js` draws the twenty-four chart animations on a canvas (30 fps, paused while hidden).
- `chartwin.js` is the **chart window** (`doc-chart`, `?viewer=chart&ch=`): a `ChartView` in chart-only layout with no
  grid (`api.chartWindow`) on a copy of the active document. The main window sends `{ type: 'doc' }` after every change
  (`scheduleChartSync` from `renderToolbarState`; the table only when it changed); the window sends back the view and
  panel callbacks (`{ type: 'call', scope, name, args }`, a whitelist in `CHART_WINDOW_CALLS`) and commands
  (`{ type: 'run', id }`), which the main window carries out on the active chart — one undo history. Tauri events
  `chart-to-window` / `chart-to-main` on the desktop (lib.rs emits `closed` when the window is destroyed), a
  BroadcastChannel on the web, a `.web-chart` frame while popups are frames. While it is open the main view has
  `.chart-detached` (the data takes all the room).

### Tests — `scripts/test.mjs`

The same runner and look as the other projects: a live line per test (`[elapsed] N ✔ group › name
(time)` with a spinner), then per category a table (failures first, slowest first, time bars), a boxed summary
(Category / Pass / Fail / Skip / Total / Time), the failed list, `test-results/results.json` and `report.txt`.

| Category | What runs |
| --- | --- |
| `unit` | node:test over `test/unit/*.test.mjs` (data, charts, the 108 types and their starters, chart themes, documents, settings, texts) |
| `i18n` | `scripts/i18n-check.mjs` as four checks |
| `rust` | `cargo test --lib` (own target folder `src-tauri/target/test`) |
| `web` | `test/e2e/web.suite.mjs` on `web.harness.mjs` (build in `test-results/web/dist`, own headless Edge): every feature of `features.mjs` must have a passing case; `commandCases()` adds one case per chart-type, chart-theme, palette, background and legend command |
| `tutorial` | every tutorial step in the web build, clicked through the card's own Next button |
| `desktop` | `test/e2e/desktop.suite.mjs` on `desktop.harness.mjs` (Windows: the debug build over WebView2 CDP, own profile and data folders, closes only its own process; nothing is printed). Skipped when there is no debug build; `MYCHARTMASTER_E2E_EXE` points at a build of its own, e.g. one built with `CARGO_TARGET_DIR=src-tauri/target/e2e` while `npm start` holds `target/debug` |
