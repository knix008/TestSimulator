# MyFaceTalk 1.0.0

Chat-style **video and voice calls on an internal network**, for Windows, macOS, Linux and the web browser.
Calls go straight from one computer to the other: no outside server, no account, no internet.

- Lives in the **system tray**; an incoming call pops up a window with the caller's information
  (photo, name, department, position, phone, email, memo — or only the IP address when nothing is known).
  The tray icon shows ringing / do-not-disturb / unread; its menu (with colour icons) follows the language.
- Quit only from the tray menu (**종료 / Quit / 終了**); closing the window keeps it running.
- **Contacts** registered by IP address (and port), with optional photo, name, phone, email, department,
  position and memo. No field is required. "Get their profile" fills a contact from what the other side entered.
  Favourites, search, right-click menu, delete with confirmation, undo/redo.
- **My profile** (same fields) is shown to the people you call.
- Messenger layout: conversations, contacts and recent calls on the left; chat bubbles, call records with
  call-back, voice/video buttons and a details panel on the right. Messages to any address (New call › Message).
- During a call: mute, camera on/off, screen sharing, the chat beside (or below) the video, hang up.
  Video starts in HD on the LAN.
- Settings: theme (system/light/dark), language (Korean/English/Japanese; the installer's choice is the first
  language), 8 synthesized ringtones with preview and volume, ring time, do not disturb (one run only),
  start with the computer, call port, internal-addresses-only, camera/microphone/speaker, **camera resolution**
  (360p–1080p), **microphone sensitivity** (0–200 %) and a device test using both.
- Window: frameless, icon-only toolbar; it always starts at its minimum width (the toolbar's own width) and
  remembers position and height; nothing is cut off at that width. The side panel starts at its minimum and
  can be widened to 1.5×. Every icon is in colour; Close buttons turn red under the mouse.

## How it talks (no outside server)

| Part | How |
| --- | --- |
| Call control | **MIP/1.0** — an RTSP-style text protocol (`RING`, `ACCEPT`, `REJECT`, `SETUP`, `SET_PARAMETER`, `TEARDOWN`, `OPTIONS`, `DESCRIBE`, `MESSAGE`; `CSeq` and `Session` headers) over TCP port **47554**, directly between the two apps |
| Media | RTP/SRTP (WebRTC engine) directly between the two computers; **no STUN/TURN servers**, only the computers' own LAN addresses |
| Internal network only | On by default: only private addresses (10.x, 172.16–31.x, 192.168.x, link-local, loopback) may call or be called |

Allow TCP port 47554 (and UDP for media) in the firewall on each computer.

## Run

```sh
npm install
npm start            # desktop app, live reload (Tauri dev, free dev-server port)
npm run start:web    # web version for development (core + Vite), opens the browser
npm run web          # build the web version and run it (http://localhost:47580/)
```

Build installers / packages (copied into the project root; the web package goes to `release/`):

```sh
npm run build:win    # Windows NSIS setup (Korean / English / Japanese)
npm run build:mac    # macOS dmg (on a Mac)
npm run build:linux  # deb, rpm, AppImage (on Linux)
npm run build:web    # release/web-<os>/: myfacetalk-web server + web/ page
npm run icon         # redraw every icon (app, tray, menu)
npm run guide:images # redraw the user's guide pictures (doc/images) from two running copies of the app
npm run clean        # remove build output, installers, web package, test results, caches
npm run clean:all    # the above + installers copied to the project root + node_modules (then run npm install)
npm run clean -- --dry-run   # list what would be removed, delete nothing
```

The web version is a small server (`myfacetalk-web`) that keeps the phone line open and serves the page to
**this computer only**; keep its browser tab open to receive calls. Options: `--http-port`, `--peer-port`,
`--data-dir`, `--static`.

## Test

```sh
npm test             # every suite, live progress, aligned colour rows with times, summary and feature check
npm run check:camera # two copies of the app: one with this computer's real webcam/microphone
```

`npm test` runs, in English:

| Stage | What |
| --- | --- |
| Build | page, web core, Rust tests, the desktop exe for E2E (`target/e2e`) |
| Rust | MIP/1.0 codec, store, two cores calling each other (answer, decline, busy, cancel, missed after the ring time, unreachable), UI-port security, installer language, tray texts, media permissions |
| Unit | texts in all three languages, colour icons, addresses, caller information |
| Web E2E | two web cores + headless Edge/Chrome with a fake camera: video call (frames and sound both ways, host-only ICE, LAN bitrate), people, photos, messages, history, New call, screen sharing, call chat, do not disturb, every setting incl. resolution and microphone sensitivity, side panel |
| Desktop E2E | the real app (WebView2): minimum width and no clipped button anywhere, tray menu and states, incoming window, **two copies calling each other**, maximize, red close buttons, autostart switch, remembered position, close to tray, quit |

Every feature listed in `test/features.mjs` (66) must be verified by at least one passing test, or the run fails.
Screenshots and `summary.json` go to `test/report/`. Test runs use their own data folders, ports and WebView2
profiles and never touch an installed copy (nor its autostart entry).

Requirements: Node.js 20+, Rust (stable), and the Tauri prerequisites for your platform
(WebView2 on Windows; `libwebkit2gtk-4.1` and GStreamer WebRTC plugins on Linux).

See [ARCHITECTURE.md](ARCHITECTURE.md) and the illustrated user's guide [USERSGUIDE.md](USERSGUIDE.md) (Korean).
