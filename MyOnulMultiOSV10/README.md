# MyOnul 1.0.0

MyOnul ("my today") puts today on one screen: headlines from Naver, Daum and 15 other sites, sorted into areas, with the date, weather, trending searches, markets, bestselling books and this day in history. Each area is a card.

It runs in four places:

- **Windows, Linux, macOS**: a desktop program built with [Tauri 2](https://tauri.app). It lives in the tray.
- **Web**: `myonul-web`, a single executable that serves the same pages to any browser and reads the sites for them.

Author: SHKWON (<knix008@naver.com>)

## Areas and sites

News areas: top stories, most read, politics, economy, society, world, life & culture, tech & science, sports, entertainment.

Information areas: today (lunar date, days ahead), weather and fine dust, trending searches, markets, bestselling books, on this day.

Every area and every site is on to begin with. Settings turns areas on and off for a window, and sites on and off for each area.

| Site | Areas | Read from |
| --- | --- | --- |
| Naver | all ten | news pages, sports and entertainment answers |
| Daum | all but most read and sports | news pages |
| Google News | seven | RSS |
| Nate | most read, sports, entertainment | ranking pages |
| Yonhap, SBS, JTBC, Chosun, Dong-A, Hankyoreh, Kyunghyang, Maeil Business, Korea Economic, ETNews, ZDNet Korea, BBC, New York Times | where the site has the section | RSS |

Weather comes from Open-Meteo, trends from Google Trends, markets from Yahoo Finance, books from YES24, and history from Wikipedia.

Daum's sports pages are drawn by script and offer no list that can be read, so Daum is missing from the sports area.

Only titles, pictures and links are shown. A click opens the article on its own site.

## Use

Building and installing needs only [Rust](https://rustup.rs). No Node.js, no Python. The Tauri command line is a Rust program too; it is installed by itself the first time.

| Windows | Linux, macOS | What it does |
| --- | --- | --- |
| `start.cmd` | `./start.sh` | run the desktop program from the sources |
| `build-win.cmd` | `./build-linux.sh`, `./build-mac.sh` | build the installer and copy it to this folder |
| `build-web.cmd` | `./build-web.sh` | build `myonul-web`, one file, and copy it to this folder |
| `test.cmd` | `./test.sh` | run every test |
| `clean.cmd` | `./clean.sh` | remove everything builds and tests leave behind (`--dry-run` only lists it) |

They call the project's own tool, `cargo xtask`, which also has `web` (the web server from the sources), `icons` (draw the icon again) and `check-sites`.

`myonul-web --help` lists its options. It listens on 127.0.0.1:7979 unless told otherwise.

## Tests

`test.cmd logic,gui` runs some of the parts: `logic`, `gui`, `rust`, `desktop`. The tests of the pages and of the running program are written for Node.js; this is the only thing here that uses it. The desktop part builds a copy of its own in `src-tauri/target-test` with its own settings folder, so it never touches an installed copy.

Sites change their pages. When a site stops showing up, `cargo xtask check-sites` names it. Its reader is in `src-tauri/core/src/parse.rs` and its addresses are in `src/today/catalog.js`. Run it sparingly, because some sites stop answering for a few minutes after many requests.

See [UsersGuide.md](UsersGuide.md) for how to use the program and [ARCHITECTURE.md](ARCHITECTURE.md) for how it is built.
