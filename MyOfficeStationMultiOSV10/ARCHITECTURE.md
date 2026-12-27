# Architecture

## Programs

Front end, back end and camera are separate programs. They share no memory and no files, only the connections below.

```
 browser ──HTTP──► web program ─────HTTP /api──┐
                   (page + proxy, 8716)        │
                                               ▼
 desktop program ──────────HTTP /api──────► server ──► database ──► standby
 (Tauri; starts server and camera)        (API 8717)   (SQLite, MySQL, MariaDB,
                                               ▲ │      PostgreSQL, SQL Server)
 terminals, and the camera program             │ │
 as a face terminal ──HTTP Push /iclock (8718)─┘ │
                                                 ├──ONVIF──► camera program (8719, RTSP 8554)
                                                 │           and other ONVIF cameras
                                                 ├──Web SDK─► Genetec Security Center
                                                 └──HTTPS───► AI service (optional)
```

| Folder | Program or crate | Task |
|---|---|---|
| `net` | library | HTTP server and client, digest sign-in, the words of ONVIF |
| `terminal` | library, `myofficestation-controller` | the words of the Push protocol, a terminal in software (keeps people, decides, reports), OSDP and Wiegand; the program makes a terminal of OSDP readers |
| `face` | library | finds, compares and registers faces; the two networks are in it |
| `backend` | `myofficestation-server` | all rules and data: people, access, terminals, events, search |
| `camera` | library, `myofficestation-camera` | the webcam, and an ONVIF camera made of it; the program has no window, for computers without a screen |
| `camera/app` | `MyOfficeStationCamera` | the window (Tauri): IP camera or face terminal |
| `frontend` | page | HTML, CSS and plain ES modules; no build step |
| `frontend/server` | `myofficestation-web` | serves the page, passes `/api` on to the server |
| `src-tauri` | `MyOfficeStation` | the desktop window; starts the server beside it and the camera program, which has an installer of its own (`Parts::camera_program` finds it), and ends them on closing |
| `xtask` | `cargo xtask` | run, build, test, take the pictures of the documents, draw the camera's icon and background |

The page never decides anything about access: it shows what the API answers. The desktop program and the web program use the same page and the same API.

## The server

One process with a thread for each connection.

- The first start makes the account `admin` / `admin`. `GET state` tells as long as that password is in use, and the page reminds of it. `--reset-admin` brings it back.
- `api.rs` checks the session and the role, then answers. See [doc/API.md](doc/API.md).
- `terminal.rs` speaks with terminals, in the words of `terminal/src/words.rs`.
- `zones.rs`, `visitors.rs`, `attendance.rs`, `recording.rs` hold the rules of those views; `virtuals.rs` the virtual terminals and the certificate.
- `doors.rs` says how a door stands (open, locked, guarded) and what it asks for; `passes.rs` makes and reads QR passes; `plans.rs`, `rules.rs` and `directory.rs` hold floor plans, automatic rules with their outbox and mail, and the LDAP directory.
- `cameras.rs`, `genetec.rs`, `assistant.rs` ask the other systems.
- `db.rs` is the only file that knows databases.
- A virtual terminal is a `Device` of the `terminal` crate. It connects to the terminal port over a real connection.

The page learns of changes by a long poll: `GET /api/live?since=N` answers as soon as something is newer than `N`, at the latest after 20 seconds.

### Terminals

Terminals call the server; the server never calls them.

1. A device introduces itself (`GET /iclock/cdata`). Unknown ones are listed as waiting and get nothing until an operator approves the serial number.
2. After approval it registers and gets a token. Later requests have to show the token or come from the address known at approval. A known serial number from elsewhere waits again.
3. It reports events and door states (`POST /iclock/cdata`) and fetches commands (`GET /iclock/getrequest`), whose results it reports (`POST /iclock/devicecmd`).
4. When a person, group or schedule changes, the server queues only what each terminal has to know. Commands name a person; photo and PIN are written out at the moment of sending, so the queue never holds them.

Terminals decide by themselves at the door, also when the server is away, and report later.

**Asking first.** As soon as there is an area with a rule, an interlock, a guard, a lift, a locked door or a door with a rule of its own, terminals are told to ask before they open (`AutoServerMode`). The server judges, promises the door for a moment so that two people cannot slip through two doors, and counts who went in once the entry is reported. Without an answer the terminal's own rights count, except in a lift.

**How a door stands.** Every 2 seconds and after each change the server works out one state for each door: fire before lock, lock before open hours. For `fire` and `open` the terminal is told to hold the door open; a lock is the server's refusal when it is asked, so the exit button goes on working. Several ways and two people are remembered in memory for 20 seconds.

**QR passes.** `MOS1.<who>.<until>.<signature>`: the signature is HMAC-SHA256 with a key derived from `station.key`, so nothing has to be stored. A terminal sends the text with its question (`AuthType=device`, `qr=`); the server alone decides, and without an answer the door stays shut. This is an addition of ours to the protocol.

**Automatic rules.** They read events in order from the database and remember the last one, so none is missed. Mails and calls wait in the table `outbox` and are tried up to six times. Doors move only for events of the last two minutes. An opening by order never opens a door again.

**Encryption.** One port takes HTTP and HTTPS; the first byte tells which. "Only encrypted" sends plain connections away, except those of this computer to the API. The certificate and its key are kept encrypted in `certificate.dat`; the key is never shown. Another program can be told to trust exactly that one certificate.

**OSDP.** `osdp.rs` is both ends: the panel that asks its readers in turn, and a reader in software. The secure channel (AES-128) is made with the key given; one reader falls silent alone, the others go on. A card's bits become a number by `wiegand.rs`: for 26 bits facility × 65536 + number. Then the controller is a terminal like any other.

Two kinds of firmware exist: access control (`acc`) and time attendance (`att`). What is not confirmed by published material is marked `TO CONFIRM` in `words.rs`.

A terminal may register people too: it sends them as `tabledata` of the table `user` with `enrolled=1` and `consent=1`, then the photo. The server makes the person, without any access until a group is chosen, and passes the photo to the other terminals. A number that belongs to another name is refused and noted in the audit log. This is an addition of ours; other terminals neither need nor know it.

**All at once.** Our own face terminal says `Bundle=1` when it connects. The server then sends people, rights and face numbers in one packed answer (`/iclock/bundle`) instead of one command each, and takes the same the other way. `MOF FETCH` and `MOF SEND` start it. The server finds the face in a photo by the same networks as the terminal, so what it sends is ready to compare. The terminal also hands over its log (`terminallog`), each entry once.

**Departments** are rows with a parent; a person holds the full way (`Head office/Technology/Development`), so filters, terminals and files work with plain text. Renaming one rewrites the ways below it.

**Logs.** `audit` holds what people did, `device_logs` what face terminals sent, `events` what happened at doors. `logfiles.rs` remembers for each the last row written and adds what is new to `<kind>-YYYYMMDD-NNN.csv`.

**The master** is a setting that names one administrator. The first account has it; it can be handed over but never be empty.

### Database

Statements are written once and translated for SQLite, MySQL and MariaDB, PostgreSQL and SQL Server. The tables are made at the first start.

**Standby.** Every change is written to a journal within the same transaction, and a follower carries the journal to the second database.

- A new or long absent standby is filled completely first, then follows.
- When the connection breaks, the server tries the same database again and otherwise takes the standby.
- Each takeover raises a number (the epoch). At a start with both databases the one with the higher epoch, then the longer journal, is used; the other one becomes the standby and is brought up to date.
- Replication is asynchronous: changes of the last moment before a failure can be lost. A switch by hand waits until both hold the same.
- One server uses the pair. Two servers on one database are not supported.

### Secrets

| What | How |
|---|---|
| Passwords of accounts | Argon2 |
| Sessions | random token, only its SHA-256 is stored, 12 hours |
| PINs, face photos, pictures at doors, camera, Genetec, AI, mail and directory credentials | XChaCha20-Poly1305 with the key in `station.key` |
| Database addresses saved in the settings | encrypted in `station.dat` |
| People, face numbers and logs in the face terminal | `terminal.db` (SQLite), the contents by XChaCha20-Poly1305 with the key in `terminal.key` beside it |
| The camera program's own password | readable in its `camera.json`: ONVIF sign-in needs the password itself |

Five wrong passwords in a row block a name for 30 seconds. Whoever has both the database and the key can read everything.

Not encrypted until HTTPS is turned on: the terminal port and the API. The API therefore listens on this computer only unless `--host` says otherwise.

### Chat

A question becomes a plan: a view, filters, perhaps a count. The plan comes from rules in `assistant.rs` or from the chosen AI service. Either way `check` lets through only known views and filters, and the server runs the search itself. The service gets the question and the names of doors and departments. It never gets people, events or pictures, and it cannot change anything. When it does not answer, the rules do.

### Genetec

Through the Web SDK. Each event at a matched door raises the custom event with the configured number and, with a matched camera, a bookmark. A position is kept, so events that happened while Genetec was away are sent later, in order.

The other way round the server subscribes to event types of the matched doors and to alarms, and keeps the stream open. What comes in becomes an event of the device `Genetec`; events that began here are not sent back. A redirect to another host is not followed.

### Recording

Each recorded camera has a thread that asks for about three pictures a second. For `event` it keeps five seconds in memory; an event at a door of that camera writes them and goes on until ten seconds after the last event. A file holds at most five minutes, in `recordings/`, each picture encrypted with the station's key. The rows in the database say what is where. Old ones go by age and by total size.

## The camera program

`mode` in `camera.json` says what it is. Changing it ends one part and starts the other; both never run together.

### IP camera

It offers the ONVIF device and media services with signed requests, a snapshot, an RTSP stream (JPEG), and answers to WS-Discovery. The webcam runs only while somebody looks, the preview in the window included. After waking it, black pictures are dropped for up to 2.5 seconds, until the webcam has found its exposure.

Without a choice it uses the first webcam. When there is none, or the chosen one is gone, it says so; the test picture appears only when chosen. It answers this computer only, until “other computers may connect” is ticked; then it can also be found by a search of the network. Settings are kept in `camera.json` (Windows: `%LOCALAPPDATA%\MyOfficeStationCamera`), which the program with a window and the one without read.

The desktop program starts it minimized for **Use this computer's webcam**, or uses the one that already runs, and then connects to it by ONVIF like to any other camera.

The server treats every ONVIF camera alike. It uses the camera's snapshot, so a camera without one cannot be shown.

### Face terminal

`camera/app/src/gate.rs` puts three parts together: the webcam, the `Reader` of the `face` crate and a `Device` of the `terminal` crate.

1. **Find.** YuNet finds faces and five points in each: eyes, nose, corners of the mouth. A face that is too small, too dark, turned or tilted gets a hint instead of an answer.
2. **Compare.** The face is turned upright by those points, and SFace makes 128 numbers of it. They are compared with those of everybody registered. The best one counts when it is similar enough (0.45, or 0.55 with **Compare more strictly**) and clearly ahead of the second (0.05). On our few test pictures the same person reached 0.45 to 0.73, others at most 0.26.
3. **Decide.** The device decides as every terminal does: by itself it lets in everybody registered; once a server has approved it, only that server's rights count, also while the server is away. Events wait until it can be reached.

Registering takes several good pictures of one face, refuses a face that is known under another number, and needs the consent ticked. The networks run on the processor in plain Rust (`tract`), about 15 ms to find and 40 ms to compare. No picture leaves the program except the photo that goes to the connected server.

People and settings are behind the camera's password. The window only shows this lock; the commands in Rust enforce it. Five wrong passwords make it wait for 30 seconds.

**Liveness** (`face/src/alive.rs`, off at first). Whoever is recognised and may enter is asked for two turns of the head, to sides chosen by chance, looking ahead after each. What counts is where the nose lies along the line between the eyes: tilting a photo squeezes both sides alike, so there it stays in the middle. Every picture must look like the person recognised, at nearly the same place, without a gap of more than half a second. Otherwise the event is 901. A film that happens to turn the same way, a face made by a computer or a mask can pass.

## The page

`app.js` holds the frame, session and address; one module for each view; `look.js` (themes) and `logs.js` serve the camera window too. `stage.js` and `gear.js` build floors and devices for three.js, `plans.js` is the view around them. The address carries view and filters (`#events?class=denied&door=Main`), which is how the chat links to views. Texts are pairs in the code: `L('한국어', 'English')`. Colours come from CSS variables set by `themes.js`; depth and light are defined once at the top of `styles.css`. `scene.js` draws the office behind the sign-in window from boxes.

`assets/icon.svg` is the source of all icons: `cargo tauri icon frontend/assets/icon.svg -o <folder>`, then copy the ones that `src-tauri/icons` has. The camera program has an icon of its own: `cargo xtask art` computes it and the hall behind the device from solid shapes with light, shadow and reflections (`xtask/src/art.rs`). The hall is grey; the theme gives it its colour.

## Tests

`cargo xtask test`, or parts of it with `--only net,terminal,face,camera,server,web,page,desktop`.

- **terminal, face:** deciding, queues and storage; the real networks on public domain pictures.
- **server:** rules, and the whole way over real connections with a terminal, a camera, a stand-in for Genetec and one for the AI.
- **page:** departments, bulk import, themes, master and logs (`manage`), the 3D plans (`plans`), every view in both languages at three widths, in a headless browser; also that buttons line up and nothing is cut off.
- **desktop:** starts the real program with a folder and ports of its own, beside an installed copy. The camera window is used in both modes, up to a face that the station lets in. Tests never open the real webcam.

Real database servers are used when named (empty databases):

```
STATION_TEST_DB="postgres://user:password@127.0.0.1:5432/a mysql://user:password@127.0.0.1:3306/a" cargo test -p station
STATION_TEST_FLOW="postgres://user:password@127.0.0.1:5432/b" cargo test -p station
```

`?tls=0` switches the encryption off for a SQL Server on the same computer.
