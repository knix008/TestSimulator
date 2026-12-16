# MyXWindows

An X11 display server for Windows, Linux, macOS and the web, written in Rust. Graphical programs running on Linux and UNIX computers appear as ordinary windows of this one. The server, the window that manages it, the SSH connection and a few X apps are **one program**.

![MyXWindows](doc/images/en/page-programs.png)

| | |
|---|---|
| X programs | Each window of a program is a window here. RENDER, RANDR, XKB, XInput2, Composite, SYNC, Shape, GLX (drawn by the program's own computer) and others: classic, GTK and Qt programs |
| Other systems | Finds SSH servers on the network, connects, opens a terminal or programs there; WSL |
| Desktops | A whole remote desktop in one window, over SSH or WSL, or a login screen over XDMCP |
| Working together | Text and pictures copied both ways, input methods (Korean and others), several monitors |
| Apps inside | 18: terminal, paint, notes, calculator, clock, calendar, stopwatch, system load, colours, letters, display facts, two games, 3D gears, solids, X logo, eyes, input test |
| One look | The apps, the title bars, GTK programs (light or dark) and classic X programs follow the theme |
| Safety | Address list, key (MIT-MAGIC-COOKIE-1), closed to the network unless you open it |
| Web browser | The pages and the X windows in a browser, with a password: from the settings, or `MyXWindows --web` |

| System | How X windows are shown | State |
|---|---|---|
| Windows 10/11 | Windows of its own (`native/`) | Tested |
| Linux | A web view for each window (`src-tauri/src/xwin.rs`) | Built and tried on Ubuntu 24.04 (X11) |
| macOS 11+ | The same as Linux | The code compiles for it; not yet run on a Mac |
| Web | On the page (`web/`, `src/xwin/`) | Tested in a Chromium browser |

Not included: sound, file transfer, drawing 3D with this computer's graphics card.

Documents: [User's guide](doc/UsersGuide.en.md) · [Tutorial](doc/Tutorial.en.md) · [사용자 설명서](doc/UsersGuide.md) · [튜토리얼](doc/Tutorial.md)

## Layout

| Folder | Contents |
|---|---|
| `core/` | The X server engine (`myx-core`), without anything of the running system in it |
| `native/` | The engine's windows on this computer's screen (`myx-native`) |
| `apps/` | The X apps that are part of the program |
| `remote/` | SSH, finding systems, WSL, XDMCP |
| `web/` | The pages and X windows for a browser: HTTP, WebSocket, signing in |
| `src-tauri/` | The app (Tauri 2): window, tray, and the engine inside it |
| `src/` | The app's page (plain ES modules); `src/xwin/` shows X windows on a page |
| `doc/` | Tutorial and user's guide in Korean and English, with pictures |
| `xtask/` | The project tool (`cargo xtask`) |
| `test/` | Page and app tests, the documents' pictures, `wsl-relay.py` for trying programs of WSL |

## Building and running

You need Rust (stable), `cargo install tauri-cli --version ^2`, and Node.js 22+ for the tests and pictures only.

```
cargo xtask start         # the app from the sources          (run.cmd)
cargo xtask build win     # the installer, copied to this folder   (build.cmd); `linux` and `mac` on those systems
cargo xtask test          # every test: rust, warnings, js, desktop, web (--only rust,js …)
cargo xtask shots         # the documents' pictures (MYX_BROWSER names Edge or Chrome)
cargo xtask icons         # icons from assets/icon.svg
```

Settings live in the user's configuration folder (`MyXWindows/config.json`). `MYX_CONFIG_DIR` points elsewhere, and `MYX_QUIET=1` keeps every window off the screen (used by the tests).

## License

Copyright (c) SHKWON. Parts made by others: [NOTICE.txt](NOTICE.txt).
