# MyVNCClient

A VNC (RFB 3.3 / 3.7 / 3.8) viewer for Windows, macOS and Linux, written in Rust, with a web edition that runs in a browser. It looks and works like MyVNCServer, its companion.

![MyVNCClient](doc/images/en/session.png)

- **Security:**
  - None, VNC password, Tight, VeNCrypt (None / VNC / Plain over TLS, X.509), RSA-AES 128/256, with user names
  - the server's identity is asked about once and remembered; a changed identity is warned about
  - encryption preferred, required or left to the server
- **Encodings:**
  - Raw, CopyRect, RRE, CoRRE, Hextile, Zlib, Tight with JPEG, TRLE, ZRLE
  - 24-, 16- and 8-bit colour, server palettes
  - cursor shape, desktop size and name, extended desktop size, LastRect, Fence, continuous updates, extended clipboard, key positions
- **Features:**
  - several screens in tabs, fit / 1:1 / zoom, full screen with a bar, view only
  - special keys and held modifiers, typed text, clipboard both ways
  - file transfer (folders too), text chat, screenshots
  - an address book with groups, favourites, pictures of the screens and saved passwords
  - `.vnc` connection files: open, import and export
  - listening mode for reverse connections, repeaters
  - connecting again after a drop
- **Web:**
  - the same window in a browser, connecting over WebSocket (`ws://` or `wss://`)

Documents: [User's guide](doc/UsersGuide.en.md) · [Tutorial](doc/Tutorial.en.md) · [사용자 설명서](doc/UsersGuide.md) · [튜토리얼](doc/Tutorial.md)

## Layout

| Folder | Contents |
|---|---|
| `core/` | The viewer engine (`myvncclient-core`): protocol, security, decoders, file transfer, address book, known servers, listening |
| `src-tauri/` | The desktop app (Tauri 2): window, commands, connection files |
| `src/` | The page (plain ES modules), shared by the desktop app and the web edition; `src/web/` is the browser's own engine |
| `testserver/` | `vnc-test-server`: a server with a moving test picture, for the tests and the pictures (uses MyVNCServer's engine from `../MyVNCServerMultiOSV10`) |
| `doc/` | Tutorial and user's guide in Korean and English, with pictures |
| `xtask/` | The project tool (`cargo xtask`) |
| `test/` | Page tests, desktop and browser end-to-end tests, the documents' pictures |

## Building and running

You need:
- Rust (stable) and `cargo install tauri-cli --version ^2`;
- Node.js 18+ (tests only);
- Edge or Chrome (browser tests).

On Linux you also need the WebKitGTK development package (`libwebkit2gtk-4.1-dev`).

Scripts in this folder (`.cmd` on Windows, `.sh` on macOS and Linux):

```
run.cmd                       # the desktop app from the sources   (./run.sh)
run.cmd web [--port N]        # the web edition with a test server to connect to (needs Node.js)
build.cmd [web|all]           # the installer, the web edition's zip, or both   (./build.sh)
clean.cmd                     # back to the sources: target, dist, test-results, built files   (./clean.sh)
```

The same with `cargo xtask`:

```
cargo xtask start                 # the desktop app from the sources
cargo xtask serve                 # the web edition on http://localhost:5810/ with a test server to connect to
cargo xtask build win             # installer (build mac / build linux on those systems), copied to this folder
cargo xtask build web             # the web edition as a zip
cargo xtask test                  # every test (--quick skips the end-to-end tests; --only rust,warnings,js,web,desktop)
cargo xtask shots                 # the documents' pictures
cargo xtask icons                 # icons from assets/icon.svg
```

Command line: `MyVNCClient [address | file.vnc …] [--listen]`.

The address book and known servers live in the user's configuration folder (`MyVNCClient/`); `MYVNCCLIENT_CONFIG_DIR` points elsewhere (and keeps that run apart from a running copy of the program).

## License

Copyright (c) SHKWON.
