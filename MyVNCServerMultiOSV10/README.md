# MyVNCServer

A VNC (RFB 3.3 / 3.7 / 3.8) server for Windows, macOS and Linux, written in Rust. It comes with a desktop app (window and tray icon), a window-less server, a browser viewer and a browser admin console.

![MyVNCServer](doc/images/en/page-clients.png)

- **Security:**
  - None, VNC password and view-only password, user accounts with per-user permissions
  - Tight, VeNCrypt (X.509 TLS), RSA-AES 128/256
  - access rules (allow / ask / refuse), asking the local user, blocking repeated failures
- **Encodings:**
  - Raw, CopyRect, RRE, CoRRE, Hextile, ZlibHex, Zlib, Tight with JPEG, ZRLE, TRLE
  - cursor shape and position, desktop size and name, LastRect, Fence, continuous updates, extended clipboard
- **Features:**
  - several monitors, part of the screen, extra ports for parts of the screen
  - view-only, clipboard, Tight file transfer, text chat
  - reverse connections and repeater IDs
  - lock or log off when the last viewer leaves, hiding the wallpaper, blocking local input
  - start at login
- **Web:**
  - one port serves the browser viewer (WebSocket), the admin console and HTTPS
  - the desktop app and the browser admin console are the same page

Documents: [User's guide](doc/UsersGuide.en.md) · [Tutorial](doc/Tutorial.en.md) · [사용자 설명서](doc/UsersGuide.md) · [튜토리얼](doc/Tutorial.md)

## Layout

| Folder | Contents |
|---|---|
| `core/` | The server engine (`myvnc-core`): protocol, security, encodings, screen capture and input per system, HTTP/WebSocket, admin API |
| `server/` | `myvncserver`, the window-less server and its `control` commands |
| `src-tauri/` | The desktop app (Tauri 2): window, tray, start at login |
| `src/` | The page (plain ES modules): the app window and the browser admin console; `src/viewer/` is the browser viewer |
| `doc/` | Tutorial and user's guide in Korean and English, with pictures |
| `xtask/` | The project tool (`cargo xtask`) |
| `test/` | Page tests, viewer tests, browser tests, the documents' pictures |

## Building and running

You need Rust (stable), `cargo install tauri-cli --version ^2`, Node.js 18+ (tests only) and Edge or Chrome (browser tests and pictures). On Linux you also need the WebKitGTK and X11 development packages (`libwebkit2gtk-4.1-dev libxtst-dev libxrandr-dev libxfixes-dev`).

Scripts in this folder (`.cmd` on Windows, `.sh` on macOS and Linux):

```
run.cmd   [--test-pattern]          # the desktop app from the sources   (./run.sh)
run.cmd   server [--test-pattern]   # the window-less server + admin console in the browser
build.cmd [web]                     # installer + window-less server, or the web zip   (./build.sh)
clean.cmd                           # back to the sources: target, dist, test-results, built files   (./clean.sh)
```

The same with `cargo xtask`:

```
cargo xtask start                 # the desktop app from the sources
cargo xtask start --test-pattern  # … sharing a test picture instead of the screen
cargo xtask serve                 # the window-less server with the admin console in the browser
cargo xtask build win             # installer (build mac / build linux on those systems), copied to this folder
cargo xtask test                  # every test (--quick skips the browser tests; --only rust,js,viewer,web,warnings)
cargo xtask shots                 # the documents' pictures
cargo xtask icons                 # icons from assets/icon.svg
```

The window-less server:

```
myvncserver --password PASSWORD --admin-password ADMINPW --web-admin
myvncserver control status --admin-password ADMINPW
```

Settings live in the user's configuration folder (`MyVNCServer/config.json`); `MYVNC_CONFIG_DIR` points elsewhere.

## License

Copyright (c) SHKWON.
