# MyDesigner

MyDesigner is a graphic design app for Windows, macOS, Linux and the web browser. You make posters, social media posts, presentations, cards, banners and documents: start from a size or a template, then add text, shapes, pictures, charts and drawings, and export the result as a picture, a PDF, a slide deck or a video.

The desktop app is built on Tauri 2. A Rust core, **designcore**, holds the design model, the templates and the file readers and writers. It runs inside the desktop app and, in the browser, as WebAssembly. No Node.js is needed to build, run or test MyDesigner.

## What it does

- **Start anywhere.** 48 sizes in seven groups (social media, presentations, print, video and web, other, Naver, Daum) or a custom size in px, mm, cm, in or pt. 48 templates, which come in the size of the open design when added to it.
- **Many kinds of element:**
  - text boxes with presets (heading, subheading, body, quote, list…) and ready-made text combinations;
  - 94 shapes in six groups (basic, stars and symbols, arrows, callouts, flowchart, math), lines and arrows (straight, elbow, curved, with ends), picture frames in 24 shapes;
  - icons, emoji, sticky notes;
  - tables, 56 kinds of chart with data typed in or read from CSV, QR codes, 48 ready-made pieces (cards, badges, timelines, device frames…);
  - photo grids (10 layouts of frames over the page), videos that play in the slide show, and a background sound for it.
- **Many ways in:**
  - 20 tools for the mouse, pen and touch: select, hand, text, rectangle, rounded rectangle, ellipse, triangle, star, diamond, hexagon, heart, speech bubble, line, arrow, picture frame, pen, marker, highlighter, eraser and sticky note, in a dock at the top of the left panel (a pen's pressure changes the stroke's width);
  - drag from the library panel onto the page; drag files from the desktop onto the window;
  - pictures from a file, the camera, a web address or the clipboard; an Uploads library keeps them;
  - **My items**: your own pictures (BMP, JPG, GIF, PNG, WEBP, AVIF) and elements, with copy, cut and paste through the clipboard and a right-click menu;
  - **bulk create**: one page per row of a table or CSV file, `{{field}}` filled in each;
  - open PowerPoint, SVG, pictures, Markdown, CSV, TSV, JSON and text as designs.
- **Editing.** Move, resize and rotate with handles, snapping to the page and to other elements with guides; group, lock, align, distribute, flip and order; copy and paste style; tidy up into even rows; undo and redo for every change (the bottom panel's History tab goes back to any step); find and replace across pages; guides dragged from the rulers, safe margins and bleed; alt text for screen readers.
- **Styles.** 30 palette-and-font-pair styles that restyle the whole design at once.
- **Comments.** Comments on elements or pages, with pins on the page and a Comments tab to go to, resolve or delete them.
- **AI.** Settings → AI connects Claude, OpenAI, Gemini, Mistral, xAI, DeepSeek, Groq, OpenRouter, Ollama, LM Studio or any OpenAI-compatible service (Cursor has no public model API: use its model's provider or a custom address). Write with AI, rewrite a text, and translate a whole design into 16 languages, in place or as a copy.
- **Looks.** Solid colours or gradients, borders, corner radius, opacity, shadows; text effects (shadow, lift, hollow, outline, neon, echo, glitch, splice, background) and curved text; picture filters (13), adjustments, cropping and background removal; page backgrounds with colours, gradients, 24 patterns or a picture; a brand kit of colours, fonts and logos.
- **Pages and presenting.** Pages are added, copied, hidden, reordered and renamed and deleted in the page strip of the bottom panel; Ctrl/Shift+click picks several to delete at once. Strip pages, layers, library items, templates and uploads have right-click menus. Elements have entrance animations (24 kinds: fade, rise, pop, wipe, typewriter, flip, reveal, swing, elastic…) and pages have 60 transitions. Present full screen with speaker notes, a page counter and looping.
- **Export.** PNG, JPG, WebP (all pages or a range, at 0.5× to 4×, transparent backgrounds), PDF, PowerPoint, SVG, HTML, an animated GIF or a WebM video; several pictures come as one ZIP. **File → Print** (or the toolbar's Print) opens a print window of its own: printer, detailed page setup (paper, orientation, margins, fit, page numbers, header and footer with their positions) and a one-sheet preview. The user guide prints through the same window.
- **Rulers and grid.** Rulers in the design's unit that follow the zoom and mark the pointer in red; a grid of dots joined by faint dashed lines.
- **Colours.** Every colour shows as a swatch; the chooser steps R, G, B and alpha with − and +. The design's colours are listed with swatches and how often each is used, and change everywhere at once with a live preview. Page backgrounds take a custom colour, gradients edited stop by stop (linear or radial) and 24 patterns.
- **The tutorial.** A welcome popup at start introduces the program and offers the tutorial ("Show this at start" can be turned off, also in Settings). Five lessons: basics, elements, pictures, pages and presenting, drawing and exporting. Each step points at the part of the window it is about, notices when you have done it, and can show you how ("Show me").
- **Start page and window.** A start page of cards (sizes, templates, recent files, moving backgrounds) that moves in 3D to the editor (13 movements). 40 themes plus your own; Korean and English.

The user's guide is [USERSGUIDE.md](USERSGUIDE.md). The full text is [doc/UsersGuide.md](doc/UsersGuide.md) in Korean and [doc/UsersGuide.en.md](doc/UsersGuide.en.md) in English. The app shows it in its own window (F1).

## Requirements

- Rust (stable), from https://rustup.rs.
- The Tauri CLI, but only for installers and the desktop tests: `cargo install tauri-cli`.
- The platform's WebView:
  - Windows: WebView2. It comes with Windows 11.
  - macOS: WebKit. Nothing to install.
  - Linux: `libwebkit2gtk-4.1-dev` and the other Tauri prerequisites.
- The browser tests need Microsoft Edge or Google Chrome.

## Commands

Run every command from this folder. `cargo xtask` is the project's own tool, written in Rust in `xtask/`.

| Command | What it does |
| --- | --- |
| `cargo xtask start` | The desktop app, its page served from the sources (reload to see an edit) |
| `cargo xtask serve [--dist]` | The web app in your browser, at http://127.0.0.1:1530 or the next free port |
| `cargo xtask wasm [--force]` | The Rust core for the browser → `public/designcore.wasm` |
| `cargo xtask web` | The web build → `dist/` |
| `cargo xtask build <win\|mac\|linux\|web\|all>` | Installers, in `release/` and copied to this folder |
| `cargo xtask icons` | `assets/icon.svg` and `assets/mdsn.svg` → every icon size and format |
| `cargo xtask test [--only rust,gui,desktop] [--skip …] [--filter text]` | Every test, with a coloured summary |
| `cargo xtask clean [--all]` | Deletes what builds and tests leave behind |

The same jobs as double-clickable scripts:

| Script | Does |
| --- | --- |
| `run-web.cmd`, `run-web.sh` | Runs the app in your browser straight from the sources: no build, the browser opens by itself |
| `run.cmd`, `run.sh` | Runs the desktop app from the sources: no installer (the first run compiles the desktop host once) |
| `build-win.cmd` | Windows installer (`MyDesigner-Setup-<version>.exe`, NSIS) |
| `build-mac.sh` | macOS app and `.dmg` (run on a Mac) |
| `build-linux.sh` | `.deb`, `.rpm` and `.AppImage` (run on Linux) |
| `build-web.cmd`, `build-web.sh` | The web app as a zip for any static web server |
| `clean.cmd`, `clean.sh` | Back to the sources. These need no Rust; they delete the folders themselves |

## Tests

`cargo xtask test` runs three categories and ends with one summary table. Results are also written to `test-results/results.json` and `test-results/report.txt`.

- **rust**: the designcore tests (the model, sizes, templates, the readers and the PDF, PowerPoint, GIF and `.mdsn` writers), the WebAssembly ABI, the desktop backend and the xtask tool. Each one also checks that it builds without warnings.
- **gui**: the app runs from its sources in a headless Edge or Chrome. `test/checks.js` drives it with about 140 checks, using real pointer events for the mouse, the tools and drag and drop. Every command in the menus and toolbars has a check of its own (`cmd <group> › <id>`), and a coverage check fails if a command is added without one. A final check fails on any unknown icon, missing translation or page error.
- **desktop** (Windows): the release app is built and started with a throw-away WebView2 profile and settings folder. The same checks run inside it. Checks that drive in-page dialogs only run in the browser, because the desktop shows those dialogs as windows of their own; the desktop shows them as SKIP. Then it writes `.mdsn`, JSON, PowerPoint, PDF, PNG and SVG files to disk, opens them again, and checks the dialog windows. Set `MYDESIGNER_E2E_EXE` to test an exe that is already built.

## Layout

| Folder | Contents |
| --- | --- |
| `crates/designcore` | The design model, sizes, templates, file readers, the PDF / PowerPoint / `.mdsn` writers, QR codes |
| `crates/designcore-wasm` | designcore for the browser (a JSON ABI) |
| `src-tauri` | The desktop app: windows, files, fonts, printing, window state, AI requests |
| `src` | The interface (plain JavaScript modules, no bundler) |
| `doc` | The user's guide (Korean and English) |
| `assets` | The program icon and the `.mdsn` file icon (SVG sources and every generated size) |
| `test` | The GUI checks and the guide's pictures |
| `xtask` | The project tool: dev server, builds, icons, tests |

How the parts fit together is described in [ARCHITECTURE.md](ARCHITECTURE.md), with a diagram of the whole ([doc/images/architecture.svg](doc/images/architecture.svg)).
