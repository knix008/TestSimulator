# MyNetMeetingClient ↔ MyNetMeetingServer protocol (version 1)

`server/` (MyNetMeetingServer) and `client/` (MyNetMeetingClient) are separate programs with no shared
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
- **Calling out over SIP:** a host's `dialOut` (below) makes the server send an INVITE (G.711 µ-law/A-law and RFC 4733 keys offered) to `sip:<number>@<trunk>` (setting `sipTrunk`, host[:port]) or straight to a SIP address `user@host[:port]`. The answered line joins like a caller who knew the code, with no passcode, lock or waiting room.
- `GET /calendar/<key>.ics`: the meetings scheduled with that calendar key, as an iCalendar feed (RFC 5545; repeating meetings with RRULE; titles, times, meeting IDs and join links, never passcodes or host keys). `404` for a key no meeting has.
- **Single sign-on** (OpenID Connect, authorization code with PKCE; the server is the OpenID client): `GET /sso/start?state=S` sends the browser to the provider; the provider returns it to `GET /sso/callback?code&state`, where the server trades the code at the token endpoint and checks the ID token (issuer, audience, expiry, nonce; allowed email domains). Settings: `ssoPolicy` (`off`, `optional`, `create`, `required`), `ssoIssuer` (https; http only on loopback), `ssoClientId`, `ssoClientSecret`, `ssoDomains`.
- `GET /` serves the browser client from the browser client folder (setting `webRoot`, or `--web-root`: the client's web build); without one, a page that says how to join with the app. `GET /admin/` is the server's admin console (built into the server; see below), `GET /pages/…` the server's own small pages and icon.

## Session

| Client → server | Meaning |
|---|---|
| `hello {name, device, version, ssoToken}` | first message; server answers `welcome {id, token, server, version, ice, ai, cloud, sip: {port, number}, addresses, sso: {policy, signedIn, name, email}}`; a valid `ssoToken` signs the connection in (its name becomes the provider's) (`ai`: the server has an AI service for summaries and translation; `sip.port` 0: no phone dial-in; `addresses`: this computer's IP addresses toward the network, then 127.0.0.1, for invitation links made on the server's own computer). A meeting link is `https://host:port/#code`, with `?pwd=passcode` after the code when the meeting has one |
| `create {title, passcode, settings, name}` | a new meeting now; answer `created {code}` and the sender joins as host |
| `schedule {title, passcode, start, minutes, repeat, settings, calendar}` | reserve a code for later; answer `scheduled {code, …}`. `calendar` (16–64 letters, digits, `-`, `_`) puts the meeting in the feed `/calendar/<calendar>.ics` |
| `ssoPoll {state}` | (outside a meeting) the sign-in begun with `/sso/start?state=`: `sso {state, done: false}` while it goes on, then once `sso {state, done: true, token, name, email, view}` or `sso {state, done: true, error}` |
| `ssoSignOut {token}` | ends that session; answer `sso {done: true, signedOut: true, view}` |

With `ssoPolicy` `create`, `create` and `schedule` need a signed-in connection; with `required`, `join` too (phone lines excepted): otherwise `error {code: "sso.required"}`.

| Client → server | Meaning |
|---|---|
| `join {code, passcode, name, companion, viewer, regToken}` | answer `joined {...}`, `waiting {}` or `error {code}`; a meeting that asks to register needs the `regToken` of an approved registration (`registration.required`, `registration.pending`, `registration.denied`) and the person comes in under the registered name |
| `register {code, name, email}` | (outside a meeting) register for a meeting whose `settings.registration` is `auto` or `manual`; answer `registered {code, title, token, status, name}` (`status`: `approved`, `pending`, `denied`); registering again with the same email keeps the token. The server sends `registered` again to that connection when a host decides. A personal link is `…/#code?tk=token`, the registration form `…/#register/code` |
| `registration {code, token}` | (outside a meeting) how a registration stands: `registered {…}` or `error {code: "registration.unknown"}` |
| `registrants {code, hostKey?, token?, status?}` | the meeting's host (by its host key) or a host or co-host in it: answer `registrants {code, list: [{token, name, email, status, at}]}`; with `token` and `status` (`approved`, `denied`) it decides first. The hosts in the meeting get the list again whenever it changes |
| `leave {}` / `end {}` | leave; end the meeting for everyone (host) |
| `signal {to, data}` | WebRTC offer, answer or candidate, relayed as `signal {from, data}` |
| `state {audio, video, screen, screenStream, phoneStream, hand, speaking, room, translate, interpLang}` | own media state, relayed as `participant {p}`; `phoneStream` is the stream id of the phone callers' sound (the bridge window, see below); `translate` is a language (`ko`, `en`, `ja`, `zh`, `es`, `fr`, `de`, or empty) to have captions translated into |
| `chat {to, text, file}` | `to` 0 = everyone, a person's id = privately, `"hosts"` = the hosts and co-hosts (relayed with `to` = 18446744073709551615); relayed as `chat {id, from, to, name, text, file, at}`. `text` is at most 4000 characters, or 24000 when it is sealed (`e2ee:…`, see below) |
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

Host actions (`host {action}`): `admit {id}`, `admitAll`, `deny {id}`, `remove {id}`, `toWaiting {id}`, `mute {id}`, `muteAll`, `askUnmute {id}`, `stopVideo {id}`, `role {id, role}` (`cohost`, `participant`, `host`), `rename {id, name}`, `lock {on}`, `set {key, value}` (meeting settings), `spotlight {id}`, `pin {id}`, `record {on}`, `allowRecord {id, on}`, `lowerHands`, `captioner {id}`, `dialOut {number, name}` (call a phone into the meeting: answers `dial {number, state: "calling"}`, then `dial {number, state, reason}` with `ringing`, `answered`, `busy`, `declined`, `noAnswer` or `failed`; refusals `dial.off`, `dial.noTrunk`, `dial.badNumber`, `meeting.e2ee`), `interpretation {on, languages, interpreters: [{id, a, b}]}` (simultaneous interpretation: language channels among ko, en, ja, zh, es, fr, de; each interpreter between two of them).

Meeting settings (`set {key, value}`) include `immersive` (`off` or a scene: `classroom`, `lounge`, `boardroom`, `auditorium`, `cafe`: every client seats the people in that drawn room, at most 25 a page; a shared screen or the whiteboard still goes large), `focusMode` (participants see only the hosts' video and their own; a participant's shared screen reaches the hosts only) and `watermark` (each viewer's name across shared screens); the clients draw both.

End-to-end encryption: `settings.e2ee` is set when the meeting is made (`create` or `schedule`) and cannot change afterwards (`set` answers `error {code: "e2ee.fixed"}`). The server then refuses whatever it would have to read or keep: `caption`, `poll`, `qa`, `wb`, `notes`, `media`, `phoneAudio` and `summary` (`error {code: "e2ee.off"}`), file uploads (`403 {"error":"files.e2ee"}`) and phone callers (`meeting.e2ee`). The clients do the rest among themselves:

- Each pair of people opens a WebRTC data channel labelled `e2ee` (the person with the lower id opens it, the other is offered it), inside the DTLS connection the server cannot read. Every client uses one certificate (ECDSA P-256) for all its connections.
- The first person in the meeting makes the meeting key (AES-GCM, 256 bits); a person who has it sends `{"t":"key","key":base64}` over each channel as it opens. A client that gets a second key keeps both and uses the one whose SHA-256 is smaller, so everyone settles on one key; one who gets no key within 10 s makes one.
- A sealed chat text is `e2ee:` + base64(12-byte IV ‖ AES-GCM ciphertext of the UTF-8 text). Files are not sent.
- The security code is SHA-256(key ‖ the sorted, distinct `a=fingerprint` lines of every connection, joined by \n), read as eight unsigned 32-bit big-endian numbers mod 100000, each written with five digits. Everyone sees the same code only when all hold the same key and see the same certificates.

Interpretation: `m.interpretation` is `{on, languages, interpreters}`; an interpreter's `p.interpLang` is the channel they speak into now (they change it with `state {interpLang}`, one of their two languages). The media still goes to everyone; each client plays the channel its user chose: that channel's interpreter at full volume, the floor at 20 % (or muted), the other interpreters not at all; interpreters hear the floor.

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
