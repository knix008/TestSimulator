# Architecture

```
 computer A                                              computer B
┌──────────────────────────────┐                ┌──────────────────────────────┐
│ page (main / incoming window)│                │ page                         │
│   WebRTC media ◄─────────────┼── RTP/SRTP ────┼──► WebRTC media              │
│        │ WebSocket (loopback)│   (UDP, LAN)   │        │                     │
│ phone-core ◄─────────────────┼─ MIP/1.0 TCP ──┼──► phone-core                │
│ host: Tauri (tray, windows)  │    port 47554  │ host: Tauri or myfacetalk-web │
└──────────────────────────────┘                └──────────────────────────────┘
```

## Pieces

| Path | Role |
| --- | --- |
| `crates/phone-core` | The core, shared by desktop and web. Peer port (MIP/1.0), UI WebSocket, store. |
| `crates/phone-core/src/mip.rs` | MIP/1.0 message codec (RTSP-shaped: start line, headers, `Content-Length` body). |
| `crates/phone-core/src/link.rs` | One TCP connection carrying requests both ways, responses matched by `CSeq`. |
| `crates/phone-core/src/call.rs` | Call state machine, chat messages, presence, profile cards, the peer listener. |
| `crates/phone-core/src/store.rs` | `phone.json`: profile, contacts, settings, history, chat threads, unread counts. |
| `crates/phone-core/src/ui.rs` | Loopback HTTP: `/ws` for the page; static files in web mode. Origin/token check. |
| `crates/phone-web` | `myfacetalk-web`: the core plus the page for a browser. |
| `src-tauri` | Desktop host: tray (`tray.rs`), windows, camera/mic grant (`permissions.rs`), autostart, single instance. |
| `src/` | The page (vanilla JS + Vite): `app.js` main window, `incoming.js` popup, `call.js` WebRTC, `media-settings.js` resolution/microphone gain, `ringtone.js` synthesized ringtones, `core.js` WebSocket client, `i18n*.js` ko/en/ja. |
| `scripts/` | Icon generator (SDF painter with an SVG-path rasterizer, no dependencies), dev launcher (free ports), web/installer packaging, guide pictures, camera check, clean. |
| `test/` | Runner (live progress, summary, feature coverage gate), `features.mjs` (every feature), unit tests, web and desktop E2E over the DevTools protocol. |

## MIP/1.0

Text messages like RTSP 1.0:

```
RING mip://192.168.0.20:47554/call MIP/1.0
CSeq: 1
Session: 3f2a…
Peer-Port: 47554
Content-Type: application/json
Content-Length: 112

{"profile":{"name":"Kim",…},"video":true}
```

Responses: `MIP/1.0 200 OK`, `486 Busy Here` (busy or do-not-disturb), `454 Session Not Found`,
`455 Method Not Valid In This State`, `405 Method Not Allowed`.

A call:

1. Caller connects and sends **RING** (its profile, whether it wants video). Callee answers 200 at once and rings.
2. The callee's user answers: callee sends **ACCEPT** (or **REJECT**) on the same connection.
3. Caller sends **SETUP** with an SDP offer (`application/sdp`); the 200 response carries the callee's SDP answer.
   ICE gathering is completed before sending, so no candidate trickling is needed. No ICE servers are configured,
   so the SDP lists only host candidates.
4. **SET_PARAMETER** (JSON) carries microphone/camera state during the call.
5. **TEARDOWN** from either side hangs up (or cancels while ringing).

One-off requests on a short connection: **OPTIONS** (presence), **DESCRIBE** (profile card), **MESSAGE** (chat text).

Either side's connection dropping ends the call (`lost`). Ring timeout: callee `ringSeconds` (missed),
caller `ringSeconds + 15` (no answer).

## UI protocol (page ↔ core)

WebSocket on a loopback address. Requests `{rq, op, ...args}` → `{re, ok, data | error}`; events `{ev, ...}`:
`call`, `setup`, `param`, `message`, `history`, `historyAll`, `contacts`, `profile`, `settings`, `listen`, `read`,
`cleared`, `resync`. Ops include `hello`, `profile.save`, `contact.save/delete`, `contacts.replace` (undo),
`settings.save`, `messages.get/read/clear`, `message.send`, `presence`, `describe`,
`call.start/accept/reject/setup/answer/param/hangup`.

Access: only loopback clients. Desktop pages present a per-run token (from the `core_endpoint` command) and must
come from the Tauri origin; in web mode the page's own origin is accepted. Other web pages are refused.

## Desktop host

- Windows are created in code: `main` (frameless; remembers position and height) and `incoming`
  (always on top, bottom-right of the work area, pre-loaded hidden). Both share the same WebView2 flags
  (`WebRtcHideLocalIpsWithMdns` off so real LAN addresses are used; autoplay for the ringtone).
- Core hooks (`incoming`, `call_changed`, `message`, `settings_changed`) drive the tray icon
  (idle / ringing / do-not-disturb / unread), the popup, and showing the main window when a call is answered.
- Closing the main window hides it; `ExitRequested` is prevented; only tray **Quit** (`quit`) hangs up and exits.
- `MYFACETALK_DATA_DIR` / `MYFACETALK_PEER_PORT` override the data folder and port; `MYFACETALK_E2E` skips the
  single-instance hand-over so a test copy can run next to the user's (used by tests and scripts).
- The incoming window measures its card and calls `present_incoming(height)` to be sized, placed and shown.
- The tray menu follows the language setting (`settings_changed` hook) and the page (`set_language`).
- Minimum width: the page measures its toolbar with the drag area shrunk to nothing and calls
  `fit_min_width(width)` before the window is first shown; that is the minimum and every start's width.
  A `Resized` handler keeps it even when the size is set programmatically.
- Installer language: the NSIS hook (`windows/hooks.nsh`) writes `install-language.txt` next to the program;
  the app applies it once per install (`installStamp`), a later choice in the app wins until the next install.
- Test hooks (only with `MYFACETALK_E2E`): `tray_menu(id)` picks a tray item, `tray_state()` reports the
  icon state, tooltip and menu texts; autostart is a dry run so tests never change the system's login items.

## Page

`app.js` keeps state `S` (snapshot from `hello`, kept current by events) and re-renders parts on change.
`call.js` (`CallMedia`) owns the camera/microphone and the `RTCPeerConnection`: fixed audio+video transceivers so
camera on/off and screen sharing are `replaceTrack` without renegotiation. Media flows only on the LAN.
The SDP each side sends carries `x-google-start-bitrate=2500;x-google-max-bitrate=6000` for video, so a LAN call
starts in HD instead of ramping up from 320×180. Camera resolution (360p–1080p) and microphone sensitivity
(a Web Audio gain on the sent sound, 0–200 %) come from the settings (`media-settings.js`), the same for the
device test and calls. Do not disturb is reset at every start (`Core::start`).

## Tests

`npm test` (test/run.mjs) builds, then runs Rust, unit, web E2E and desktop E2E, one aligned row per test
(`[n/total] PASS/FAIL name time`), English only, then a summary table. `test/features.mjs` lists every
feature; each JS test names the features it verifies and Rust tests are mapped by name, and the run fails if any
feature lacks a passing test. Web E2E: two `myfacetalk-web` cores + headless Edge/Chrome (fake camera,
`--auto-select-desktop-capture-source` for screen sharing). Desktop E2E: the `target/e2e` exe through WebView2's
DevTools port, own data folder/port/profile, plus a second copy for a real app-to-app call.

## Embedded devices

Another device can join a call by speaking MIP/1.0 on TCP and RTP/SRTP per the SDP it receives in SETUP
(DTLS-SRTP, ICE host candidates, Opus audio, VP8/VP9/H.264 video), e.g. with GStreamer `webrtcbin` or
libdatachannel. `npm run check:camera` is the end-to-end check for a real camera.
