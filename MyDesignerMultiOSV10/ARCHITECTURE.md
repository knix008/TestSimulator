# MyDesigner architecture

MyDesigner has three layers:

- **designcore**, a Rust library. It holds the design model, the sizes and the templates, reads the files that become designs (PowerPoint, SVG, pictures, Markdown, CSV, TSV, JSON, text, `.mdsn`) and writes `.mdsn`, PDF, PowerPoint, ZIP and QR codes.
- **A thin desktop host** (Tauri 2, Rust). It handles windows, files, fonts and printing.
- **The interface.** Plain JavaScript modules loaded straight from `src/`, with no bundler and no Node.js. A design is JSON; the page draws it as SVG.

The interface talks to designcore through one call, `core(method, args)`. On the desktop that call goes to the host. In the browser the same Rust code runs as WebAssembly.

![MyDesigner architecture: the JavaScript interface on top, the desktop host and the WebAssembly build below it, designcore at the bottom](doc/images/architecture.svg)

The same picture as text:

```text
            ┌───────────────────────── src/ (JavaScript, the page) ─────────────────────────┐
            │ app.js: state, commands, menus, toolbars, panels, start page, settings        │
            │ design/: stage (pages + pointer input) · render (SVG) · ops · history ·        │
            │          shapes · charts · textlayout · photo · present · exporter · library   │
            │ ui/: side panel, properties, colour popover, dialogs, tutorial, transition, … │
            │ platform/native.js: core(method, args) · files · windows                      │
            └───────────────┬────────────────────────────────────────┬──────────────────────┘
               desktop      │ invoke('core_call')                    │ browser: core.js
                            ▼                                        ▼
            src-tauri (Tauri 2) ── designcore (Rust) ◀── designcore-wasm (JSON ABI) ── designcore.wasm
            files, fonts, printing,   model · presets · templates · import · mdsn · pdf · pptx · qr
            windows, window state
```

## The design model

A design is one JSON object (camelCase), the same on both sides:

- `width`, `height` in CSS pixels (96 per inch), `unit` (the unit it is shown in: px, mm, cm, in or pt), `preset` (the size it was made from), `meta` (title, author), `defaultFont`.
- `pages`: each has an `id`, a `background` (`color`, `gradient`, `pattern`, `image` with `imageFit` and `imageOpacity`), `elements`, `notes`, `transition`, `duration` and `hidden`.
- `elements`: each has an `id`, a `type`, a box (`x`, `y`, `w`, `h`, `rot`, `flipX`, `flipY`), `opacity`, `locked`, `hidden`, `shadow` and `anim` (an entrance animation: kind, duration, delay). The types are `text`, `shape` (a path from `shapes.js`, optionally with text in it), `line` (two ends, a route, end caps), `image` (with `crop`, `filter`, `adjust`), `frame` (a shape that masks a picture), `icon`, `emoji`, `draw` (a freehand path), `table`, `chart`, `qr` and `group`.
- Fills are a colour string or a gradient object (`{ kind, angle, stops }`).
- `video` elements hold the file as a data URL (`src`), its first picture (`poster`), its size (`natW`, `natH`) and `autoplay`, `loop`, `muted`; the page draws the poster with a play sign and the slide show plays the video over it.
- Any element may have `alt` (alt text, drawn as `role="img"` with an `aria-label`) and a `link`.
- A page may have `comments`: `{ id, el, text, at, done }`, where `el` is the element's id or null for the page.
- The design may have `guides` (`{ x: [], y: [] }`, in pixels) and `audio` (`{ src, name, loop, volume }`, the slide show's background sound).

`crates/designcore/src/model.rs` defines it in Rust (and `normalize` fixes up any design that comes in); `src/design/model.js` is the page's side (element defaults, `bounds`, units).

## designcore (crates/designcore)

| Module | Role |
| --- | --- |
| `model.rs` | The model, the 36 size presets in five groups, a new design, `normalize` |
| `templates.rs` | 36 templates (social posts, presentations, print, cards…) built in Korean or English with `el.rs`'s element builders |
| `import.rs` | Pictures and SVG (one page of their size), PowerPoint (slides, text boxes, shapes, pictures, tables), Markdown (a page per top heading), CSV / TSV (a table and a chart), JSON (a design) and text. `lib.rs` detects the kind from the bytes and the name |
| `mdsn.rs` | `.mdsn`: a ZIP holding `mimetype`, `manifest.json`, `design.json` and `media/` (pictures stored once, by hash). Lossless |
| `pdf.rs` | A PDF with a page per design page, each the JPEG the page renders, at the page's size in points, with the title, the author and clickable links |
| `pptx.rs` | PowerPoint. Reading: every slide becomes a page with its shapes, text, pictures (with cropping), lines, theme colours and speaker notes. Writing: the pages as slide pictures, with the speaker notes |
| `qr.rs` | The QR code encoder (all versions, four error-correction levels) |
| `api.rs` | `call(method, json)`: detect, import, export, new, normalize, presets, templates, template, stats, formats, version, qr, csv, pdf, pptx, zip, html, markdownToHtml |

`crates/designcore-wasm` exposes `api::call` to the browser through a small ABI: `dc_alloc`, `dc_call`, `dc_result_len` and `dc_free`, with JSON in and JSON out. `src/platform/core.js` loads it and satisfies the placeholder imports with stubs, so no JavaScript glue is generated.

## The desktop host (src-tauri)

`lib.rs` registers these commands:

- `core_call` (designcore in-process);
- `open_document_file` / `save_document_file`, where the bytes never cross into the page, and `write_base64_file` for exports;
- file reads and writes, whose writes are atomic (`files.rs`);
- `system_fonts` (`fonts.rs`);
- printing (`printing.rs`);
- window state (`window_state.rs`, which keeps the place and size per monitor; `MYDESIGNER_CONFIG_DIR` moves it for tests);
- `http_request` (`http.rs`): the AI requests, sent from Rust so that no service's CORS rules apply (the browser uses `fetch`);
- the dialog, menu and guide windows;
- `quit_app`.

Each window is told what to show by `window.__MYDESIGNER_VIEW__`, set before the page loads: main, `dialog`, `menu` or `guide`. Dialogs (settings, about, forms) are frameless windows owned by the main window (`ui/winbridge.js` and `dialogwindow.js`) that return their answer by event; menus in the menu bar are pooled OS windows (`menuwindow.js`). The print window (`ui/printwindow.js`) is such a dialog too: printer, page setup and a one-sheet preview of the pages as SVG (or of the user guide as HTML), opened from the main window or from the guide window; on the desktop it prints through `print_direct`, `print_pages_to_pdf` or the system dialog (`print_window`). In the browser, both stay inside the page. The design's own dialogs (a new design's size, resize, export, the camera) are always drawn in the page, because they show the design.

## The interface (src)

- **app.js** owns the state:
  - the open designs (each with its `DesignView`, its history and its file), the settings, the brand kit and the uploads;
  - the command table (`C(label, icon, run, {key, enabled, checked})`), which drives the menus, the toolbars, the context menus, the shortcuts and their tooltips; a check in `test/checks.js` exists for every entry;
  - `change(label, fn)` wraps every edit: it runs the change on the active page, redraws, and records an undo step.
- **design/stage.js** is the design area (`DesignView`): the pages one under the other, each an SVG drawn by `render.js` with an overlay for the selection. It turns pointer input into edits: select, marquee, move with snapping and guides, resize, rotate, line ends, the drawing tools (rectangle, ellipse, line, text, sticky note), freehand drawing with pressure (`getCoalescedEvents` for a pen's full detail), the eraser, panning, pinch and Ctrl+wheel zoom, typing text in place, table cells and cropping.
- **design/render.js** draws an element or a page as SVG; the editor, the page strip, the presenter, the templates and every export use the same drawing. **shapes.js** holds the 94 shapes as paths (in six groups, some shared by two), **charts.js** the 56 kinds of chart (in `CHART_GROUPS`), **textlayout.js** breaks text into lines with the browser's own font metrics, so the SVG matches what was typed.
- **design/ops.js** changes selections (align, distribute, order, group, flip, duplicate, copy style…); **history.js** is undo with a snapshot per step; **photo.js** brings pictures in (files, the clipboard, the camera, a URL), and holds the filters, adjustments and background removal; **present.js** is the full-screen slide show; **exporter.js** writes pictures, PDF, PowerPoint, SVG, HTML, GIF, WebM, ZIP and `.mdsn`.
- **design/extras.js** has the helpers with no screen of their own: photo grids (`gridBoxes`), Tidy up (`tidyLayout`), the 30 styles (a palette mapped by role — ground, text, accents — plus a heading/body font pair; `design.style` remembers the last one so that the next maps its colours exactly, and `readableColors` repairs text that no longer shows), bulk create (`parseCsv`, `fieldsOf`, `fillPage`: a page per row, `{{name}}` filled), the texts a translation changes, and the comments.
- **design/transitions.js** holds the 60 page transitions as key frames (`MOVES`), played by the slide show and by the tiles of the Animate tab; **design/blocks.js** builds the ready-made pieces under More.
- **domain/toolprops.js** has what each drawing tool makes its elements with: the defaults, what the settings keep, and the scale to the page.
- **domain/ai.js** knows the AI providers (Anthropic, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq, OpenRouter, Ollama, LM Studio and any OpenAI-compatible URL): `buildRequest` turns a prompt into each one's HTTP request and `readReply` reads its answer. Write with AI, Rewrite and Translate design use it.
- The **ui/** modules:
  - `contextmenu.js`: the menu of each type of element, of a text field and of what is typed; `kinds.js`: the kinds of document and the toolbar buttons of each;
  - `pictures.js`: the coloured pictures of the library (`.tint`: a hue of the theme mixed with its accent); `combobox.js`: the list under every text field with suggestions, in place of the browser's own; `tooltip.js`: `titleAll` gives every item of a panel its name;
  - `sidepanel.js`: the library on the left (templates, elements, text, uploads, draw, background, brand kit, layers, pages);
  - `props.js`: the properties on the right, in three tabs (the selection or the tool in use, animation, the design);
  - `colorpop.js`: the colour chooser (design colours, brand colours, a palette, gradients, the eyedropper);
  - `designdialogs.js`: new design, resize, export and the camera; `appdialogs.js`: settings, about and shortcuts;
  - `tutorial.js`: the five lessons, a spotlight on the real control and a bubble per step; each step's check sees what the user did, and "Show me" does it;
  - `selects.js` (IconSelect, which replaces every native `<select>`), `numeric.js` (the −/+ steppers), `guide.js` (the user's guide).
- **The start page**: `ui/startpage.js` draws the cards (sizes, templates, recent files, the moving background, the screen change); `ui/startboard.js` and `startlayout.js` handle the movable card grid; `ui/background.js` draws the animated backgrounds; `ui/transition.js` plays the 3D change between the start page and the editor with the Web Animations API (13 kinds, random or none, with duration, speed curve and depth).
- **i18n**: `i18n/en.js` and `ko.js` hold the same keys. `t(key, vars)` looks them up; a key missing from the current language is recorded, and the tests fail on it. Unknown icon names are recorded the same way.
- **Themes**: `themes.js` has 20 dark themes, 20 light ones and a custom theme, all as CSS variables.

## Settings and files

Settings, the brand kit and the uploads live in the page's local storage. `domain/settings.js` defines the settings and checks every value as it is loaded: unknown values fall back to their defaults. The desktop app keeps its WebView2 profile in the app data folder.

## Building

`cargo xtask` (`xtask/`) is the only build tool:

- `serve` serves `src/` as it is.
- `wasm` builds `crates/designcore-wasm` for `wasm32-unknown-unknown` with the `wasm` profile, into `public/designcore.wasm`.
- `web` copies `index.html`, `src/`, `doc/`, `public/` and the icons to `dist/`.
- `build` runs `cargo tauri build` with `dist/` as the frontend, then copies the installers to `release/` and to the project folder.
- `icons` renders `assets/icon.svg` and `assets/mdsn.svg` (the file icon) to every size and format the platforms need, and draws the installer's pictures. The `.mdsn` file association is declared in `src-tauri/tauri.conf.json`.

## Tests

`cargo xtask test` (in `xtask/src/test/`) runs three categories:

- **rust**: `cargo test` for designcore, designcore-wasm, the desktop host and xtask. The output is streamed and parsed per test. Each crate is also checked for a build without warnings.
- **gui**: a headless Edge or Chrome over the DevTools protocol (`xtask/src/cdp.rs`) loads the app from `src/` (with the first-start tutorial offer turned off). `test/checks.js` runs one check at a time. The checks use the app's own API (`globalThis.__mydesigner`) and real DOM events: pointer presses, moves and releases for the mouse and the tools, drag events for the library, a fake file chooser, clipboard, save picker and camera. Console errors count as failures.
- **desktop**: `cargo tauri build --no-bundle`, then the release exe is started with a temporary WebView2 profile, a temporary settings folder and a DevTools port. Nothing of the user's own installation is touched. The same `checks.js` runs inside it, injected as a blob module. Then come checks only the desktop has: files written to disk and opened again, and the settings and about dialog windows.
