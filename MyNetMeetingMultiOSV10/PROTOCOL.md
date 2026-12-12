# MyNetMeeting protocol (version 1)

`server/` (MyNetMeetingServer) and `client/` (MyNetMeeting) are separate programs with no shared
code. This document is the only contract between them.

## Transport

- One TCP port (default **47800**) carries HTTP, HTTPS, WebSocket and secure WebSocket. The first byte decides: `0x16` is TLS (a self-signed certificate made by the server; clients pin it by its SHA-256 fingerprint, shown by the server), anything else is plain HTTP.
- `GET /ws` upgrades to a WebSocket. Every message is one **text frame** holding one JSON object with a type field `t`.
- The same port number over **UDP** answers STUN Binding requests (RFC 5389), so WebRTC peers learn their address on the network.
- **LAN discovery:** a client sends the UDP datagram `MYMEET?` to port **47801** (broadcast). Every server answers with JSON `{"t":"here","name":…,"port":…,"tls":…,"fingerprint":…,"version":…}`.
- `GET /api/info` gives the same JSON over HTTP. `POST /files` uploads a chat file (header `X-Meet-Token`, `X-File-Name`), `GET /files/<id>?token=…` downloads it.
- `POST /media/<sid>` (header `X-Meet-Token`): the next piece of a cloud recording or live stream the window makes (WebM or Matroska bytes, in order). Only the client that started session `sid` may send; otherwise `403 {"error":"media.gone"}`.
- `GET /live/<code>?k=<key>` is the live page anyone with the link can watch; `GET /live/<code>/info?k=` answers `{on, title, mime, viewers}`; `GET /live/<code>/stream?k=` streams WebM from the last cluster that begins with a key frame until the live stream ends (no length, `Connection: close`). A wrong code or key is `404 {"error":"live.notFound"}`.
- `GET /recordings/<id>?key=<key>` downloads a cloud recording (`video/webm`); `GET /recordings/<id>.txt?key=` its text (chat, transcript, summary).
- **SIP over UDP** (default port **5060**, `--sip-port`, 0 = off): a phone or a SIP trunk calls `sip:<meeting code digits>*<passcode>@server`. Without a code in the address the server asks with tones: meeting code `#`, then passcode `#`. G.711 µ-law or A-law (RTP payload 0 or 8) and RFC 4733 keypad events; on the keypad `*6` mutes and unmutes, `*9` raises and lowers the hand. A caller is a person with `device: "phone"`.
- `GET /` serves the browser client from the browser client folder (setting `webRoot`, or `--web-root`: the client's web build); without one, a page that says how to join with the app. `GET /admin/` is the server's admin console (built into the server; see below), `GET /pages/…` the server's own small pages and icon.

## Session

| Client → server | Meaning |
|---|---|
| `hello {name, device, version}` | first message; server answers `welcome {id, token, server, version, ice, ai, cloud, sip: {port, number}}` (`ai`: the server has an AI service for summaries and translation; `sip.port` 0: no phone dial-in) |
| `create {title, passcode, settings, name}` | a new meeting now; answer `created {code}` and the sender joins as host |
| `schedule {title, passcode, start, minutes, repeat, settings}` | reserve a code for later; answer `scheduled {code, …}` |
| `join {code, passcode, name, companion, viewer}` | answer `joined {...}`, `waiting {}` or `error {code}` |
| `leave {}` / `end {}` | leave; end the meeting for everyone (host) |
| `signal {to, data}` | WebRTC offer, answer or candidate, relayed as `signal {from, data}` |
| `state {audio, video, screen, screenStream, phoneStream, hand, speaking, room, translate}` | own media state, relayed as `participant {p}`; `phoneStream` is the stream id of the phone callers' sound (the bridge window, see below); `translate` is a language (`ko`, `en`, `ja`, `zh`, `es`, `fr`, `de`, or empty) to have captions translated into |
| `chat {to, text, file}` | `to` 0 = everyone, a person's id = privately, `"hosts"` = the hosts and co-hosts (relayed with `to` = 18446744073709551615); relayed as `chat {id, from, to, name, text, file, at}` |
| `react {emoji}` | relayed as `react {from, emoji}` |
| `caption {text, final, lang}` | live captions, relayed as `caption {from, name, text, final}`; with an AI service, a final line also reaches each person whose `translate` differs as `captionTr {from, name, at, lang, text, source}` |
| `host {action, …}` | host and co-host controls, see below |
| `poll {action, …}`, `qa {action, …}`, `bo {action, …}` | polls, questions, breakout rooms |
| `wb {op}`, `annotate {op}`, `notes {text, base}` | whiteboard, drawing on a shared screen, shared notes |
| `attendance {}` | hosts and co-hosts: answer `attendance {csv}` (name, role, joined, left, minutes, address) |
| `rc {action, to, …}` | remote control requests, grants and input |
| `media {action: "start", record, live, rtmp: {url, key}}` | a cloud recording (`record`), the live page (`live`, hosts) and/or a live stream to an RTMP(S) service (`rtmp`, hosts; H.264 + Opus in Matroska). Answer `media {action: "started", sid, liveUrl}`, then the window sends `POST /media/<sid>`; refusals are `error {code}`: `host.only`, `record.notAllowed`, `live.badUrl`, `live.already`, `cloud.full`, `cloud.disk` |
| `media {action: "stop", sid}` | ends it; the owner gets `media {action: "stopped", sid, recording}` (also when the server ends it: the service failed, the meeting ended) |
| `summary {lang, engine}` | answer `summary {text, engine, error?}`: Markdown by the AI service (`engine: "ai"`) or the built-in summary (`"builtin"`: key points, decisions, action items, questions, polls, who spoke, notes) |
| `phoneAudio {id, d}` | from the bridge window only: `d` is base64 µ-law at 8 kHz, 20 ms, for caller `id` (relayed to the phone line) |
| `cloudList {meetings: [{code, hostKey}]}` | (outside a meeting too) answer `cloudList {items}`: the cloud recordings of those meetings, each `{id, code, title, startedAt, endedAt, bytes, by, url, textUrl, live}` |
| `cloudDelete {id, hostKey}` | answer `cloudDeleted {id}` or `error {code: "cloud.notFound"}` |
| `ping {}` | answer `pong {}` |

Host actions (`host {action}`): `admit {id}`, `admitAll`, `deny {id}`, `remove {id}`, `toWaiting {id}`, `mute {id}`, `muteAll`, `askUnmute {id}`, `stopVideo {id}`, `role {id, role}` (`cohost`, `participant`, `host`), `rename {id, name}`, `lock {on}`, `set {key, value}` (meeting settings), `spotlight {id}`, `pin {id}`, `record {on}`, `allowRecord {id, on}`, `lowerHands`, `captioner {id}`.

The server sends `meeting {m}` whenever the meeting's own state changes (settings, lock, recording, spotlight, breakout rooms, polls, questions, notes) and `participant {p}` / `left {id}` for people. `notice {key, args}` is a message to show; `forced {action}` tells a client the host muted it, stopped its video, asks it to unmute, removed it or ended the meeting.

Meeting codes are ten digits written `xxx-xxxx-xxx`. Passcodes are stored as salted SHA-256.

## Live streams, cloud recordings and phones

`m.live` in `meeting {m}` is `{on, page, rtmp, rtmpError, by}`; `rtmp` is `""`, `connecting`, `live`, `error` or `ended`. Hosts also get `m.liveUrl` (the live page's path with its key). Everyone gets `notice.liveStarted` and `notice.liveEnded`.

**Phone bridge.** The server picks one window per meeting (`m.bridge`, hosts first) and tells it `phoneBridge {on}`. The bridge receives each caller's sound as `phoneAudio {id, d}` (base64 µ-law, 8 kHz) and sends its WebRTC peers the callers' sound as one more stream (its id in `state.phoneStream`). It sends each caller the meeting's sound without that caller's own (`phoneAudio {id, d}`); the server relays it to the line as `phoneOut {d}`. When the bridge leaves, the server picks another.

Cloud recordings are kept in the server's data folder for `keepRecordingsDays` days and within `maxRecordingsGb`; the meeting's host key is the key to list, download and delete them.

## Admin console (server only)

The server's window and its browser admin console (`/admin/`) are one GUI. The window calls the server in its own process; the browser calls the same commands over HTTP. Clients never use these.

- `POST /api/admin/login {password}` → `{token}`; `403 {"error":"admin.noPassword"}` while no admin password is set, `401 {"error":"admin.wrongPassword"}`.
- `POST /api/admin/<command>` with header `X-Admin-Token` and a JSON body of arguments → `{ok: …}` or `{error: "<code>[: detail]"}` (400); without a valid token `401 {"error":"admin.loginNeeded"}`.
- Commands: `status`, `meetings`, `clients`, `logs {after}`, `clearLogs`, `config`, `setConfig {…}`, `start`, `stop`, `restart`, `end {code}`, `kick {id}`, `scheduled`, `unschedule {code}`, `history`, `deleteHistory {code, startedAt}`, `clearHistory`, `recordings`, `deleteRecording {id}`, `summary {code, startedAt}`, `attendance {code, startedAt}`, `certificate`, `newCertificate`, `importCertificate {cert, key}` (PEM), `testAi {aiUrl, aiModel}`, `addresses`.
- `config` and `setConfig` use these settings: `name`, `port`, `public`, `discovery`, `stun`, `webRoot`, `createPolicy` (`anyone` | `password`), `maxParticipants` (2–500), `maxMeetings` (1–10000), `maxMinutes` (0–1440, 0 = no limit), `maxFileMb` (1–4096), `iceServers` (`[{urls, username, credential}]`), `keepFilesHours` (1–720), `keepRecordingsDays` (1–3650), `maxRecordingsGb`, `sipPort` (0 = off), `sipNumber`, `sipAddress` (an IP address or empty), `rtpPortMin` / `rtpPortMax` (0 and 0, or 1024–65535 with the first below the last), `aiUrl`, `aiModel`. Secrets are set but never read back: `adminPassword`, `clearAdminPassword: true`, `createPassword` (empty clears it), `aiKey` (empty clears it); `config` says only `adminPasswordSet`, `createPasswordSet`, `aiKeySet`.
- `setConfig` refuses a bad RTP range (`config.rtpRange`) or SIP address (`config.sipAddress`) as a whole. A change of port, `public` or SIP port opens the sockets again at once; one that cannot be opened is put back and answered with `server.bind: <reason>`. Sockets on the same address and port are kept.
- A stopped server (`stop`) closes every connection, also HTTP connections kept open.
