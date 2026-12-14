# MyNetMeetingServer User's Guide

MyNetMeetingServer is the meeting server of MyNetMeeting. It runs the meetings, waiting rooms, chat files, cloud recordings, live streaming, joining by phone (SIP) and from room systems (H.323), and AI summaries. Every setting and everything the server is doing is on one set of pages:

- **The program with a window** (Windows, macOS, Linux): the server runs inside the program, and keeps running with its tray icon when the window is closed.
- **The browser admin console** (Web): open `https://<server address>:<port>/admin/` and log in with the admin password. The pages and what they do are the same as in the window.
- **The server without a window** (`mymeetserver`): for computers without a desktop session, managed from the browser admin console.

## 1. The screen

![The start screen](images/en/start.webp)

| Part | What it does |
|---|---|
| Title row | Home (the start screen), the menus (Server · Meetings · View · Tools · Help), the server's name and state dot, the panel buttons |
| Toolbar | Start · Stop · Restart, Apply · Revert, page shortcuts, passwords, the browser console, theme · language · preferences |
| Left panel (Navigation) | The overview pages and the server settings pages; each group folds |
| Centre | The page chosen |
| Right panel (Details) | The meeting or connection chosen, or the server's summary and checks |
| Bottom panel | The server log (level filter, search, copy, save, clear) and the connections |
| Status bar | State, port, meetings and people, connections, language, clock |

The panels are shown and hidden with the buttons on the title row or the **View** menu, and resized by dragging their edges. **View → Arrange** puts the panels and the start screen's cards back as they were at first; **Fold all / Unfold all** work on the groups inside the panels.

The start screen's cards move by dragging and resize from their corner. The moving background and the screen change effects are chosen on the start screen's lower cards and in **Preferences**.

## 2. The overview pages

### Dashboard

![Dashboard](images/en/dashboard.webp)

- **Server**: name, port, SIP port, H.323 port, running time, version, how summaries are made. Start, stop and restart here.
- **Now**: meetings, people, connections, bookings and recordings; each opens its page.
- **Addresses to join at**: the join address on each of this computer's network addresses, and the certificate fingerprint; the copy buttons copy them.
- **Checks**: the server is stopped, no admin password, no meeting creation password, this computer only, no browser client, recordings almost out of space. **Fix** opens the setting.
- **Meetings going on**: the list, with a button to end each.

### Meetings

![Meetings](images/en/meetings.webp)

Each meeting going on shows its code, people (those in the waiting room apart), marks (locked · passcode · recording · live · breakout rooms) and how long it has run.

- A row chosen shows the meeting and its people in the right panel, with Copy the join link, Save the attendance (CSV) and End the meeting.
- Each meeting has a table of its people: name, role, address, microphone · camera · screen sharing, time in the meeting. **Remove** disconnects that person.
- **End every meeting** ends all of them.

Whether the program asks before ending a meeting or removing someone is set in **Preferences → General**.

### Connections

![Connections](images/en/connections.webp)

The apps and browsers connected to the server, also those not in a meeting yet. Disconnecting one also takes that person out of its meeting. The bottom panel's **Connections** tab shows the same list.

### Scheduled

![Scheduled](images/en/scheduled.webp)

Meetings booked from the app: start and length, repeats (once · daily · weekly · monthly · any time), and who booked them. Copy the join link or cancel the booking.

### History

![History](images/en/history.webp)

Past meetings, found by title or code. For each: **Show the summary** (shared notes · captions · AI summary), **Save the attendance (CSV)** and **Delete**; **Clear the history** deletes them all.

### Cloud recordings

![Cloud recordings](images/en/recordings.webp)

The recordings and transcripts a meeting's host kept on the server. The window plays them or opens their folder; the browser console downloads them. Their links carry a key: only those with the link can open them.

## 3. The server settings pages

What you change on a settings page reaches the server when you press **Apply** (Ctrl+S). Changes not applied yet are marked at the foot of the page and in the left panel. **Revert** throws them away; **Defaults for this page** puts that page's settings back to their first values. **Server → Export settings / Import settings** saves all settings to a file and reads them back.

### Server

![Server](images/en/server.webp)

| Setting | Meaning |
|---|---|
| Server name | The name in LAN discovery and on the join page |
| Port | The TCP and UDP port of HTTPS, WSS and STUN (47800 by default). The server moves to a new port at once; a port that is taken is refused, and the reason shown |
| Listen on every address | Off: only this computer can connect |
| Answer LAN discovery | Apps on the same network find this server (UDP 47801) |
| Answer STUN | Clients learn their public address |
| Browser client folder | The client's web build: with it, people join from the link without the app |

### Security

![Security](images/en/security.webp)

- **Admin password**: the password of the browser admin console. Without one nobody can use the console. The browser console can change it but not clear it.
- **Who may start meetings**: anyone, or those with the meeting creation password.
- **Meeting creation password**: typed twice.
- **Single sign-on (SSO)**: people sign in with the organization's OpenID Connect provider. The **sign-in policy** is off, optional (signed-in people show under their verified name), required to start meetings, or required for everyone. Fill in the **issuer URL** (https; http only on this computer), the **client ID**, the **client secret** and the **email domains let in** (comma-separated; empty: anyone), and register the redirect URI `https://<this server>:<port>/sso/callback` at the provider. Phone callers come in without signing in.
  With **Protocol** set to **SAML 2.0**, fill in the **Provider sign-in URL (SSO URL)**, the **Provider signing certificate** (PEM, copied from the provider's metadata) and, if needed, the **Provider entity ID** and **This server's entity ID** instead of issuer and client. Give the provider this server's metadata address `https://<this server>:<port>/sso/saml/metadata`, or register the reply address (ACS) `https://<this server>:<port>/sso/saml/acs` and the entity ID. The server takes only answers that are signed by that certificate, answer a request it sent, and hold for now and for this server (encrypted answers are not taken).
- **Certificate**: see and copy its fingerprint, make a new one, or import one (a PEM certificate chain and its private key). After a change, clients check it again as on their first connection.

![Admin password](images/en/admin-password.webp)

### Limits

![Limits](images/en/limits.webp)

Most people per meeting (the waiting room counts), meetings at once, the longest meeting (0 = no limit), the largest chat file.

### Network

![Network](images/en/network.webp)

The ICE servers (TURN relays) handed to clients, needed where clients cannot reach each other directly (company firewalls, mobile networks). One row may have several addresses separated by spaces, with a user name and password. This computer's network addresses are listed here too.

With **Use the media router** on, large meetings (from **People before the router takes over**, 5 by default) and webinars send their video and sound through the server: each window sends its video once and the server passes it on, so the clients' lines hold however many join. **Media port (UDP)** is the router's port (0 = the meeting port + 2); open this UDP port in the firewall too. End-to-end encrypted meetings never use the router.

### Storage

![Storage](images/en/storage.webp)

How long chat files and recordings are kept, the most space for recordings, the space in use and the data folder (settings · certificate · bookings · history · chat files · recordings).

### Phone

![Phone](images/en/phone.webp)

- **SIP port**: the UDP port phones and SIP trunks call (0 = off, 5060 by default).
- **Phone number**: the number a SIP trunk brings to this server, shown in invitations.
- **H.323 port**: the TCP port H.323 room systems call (0 = off, 1720 by default).
- **H.323 gatekeeper**: the gatekeeper to register with (host[:port], UDP 1719 by default). Empty: no registration. The registration's state (registering, registered, refused, no answer) shows just below.
- **H.323 aliases**: the names registered with the gatekeeper, comma-separated (digits: a number, anything else an H.323 ID). Empty: the server name.
- **SIP trunk for calling out**: where calls go when a host uses **Call a phone** with a phone number (host[:port]). Empty: only SIP addresses (name@host) can be called.
- **Address for the sound**: behind NAT, the public IP; empty, the address the call came in on.
- **First and last RTP port**: the UDP range for the calls' sound (0, 0 = any free port). A range the wrong way round is not applied.

Phones join by calling the meeting's code and passcode. A real phone number comes from a SIP trunk provider pointed at this port. The calls hosts place from a meeting go out from this port too, and the answered line comes into that meeting without passcode or waiting room. End-to-end encrypted meetings take no phones.

Video phones and room systems (H.264) send and get video too: theirs shows in the meeting as a tile, and the meeting as the phone bridge window draws it goes back to them. Video RTP uses the same RTP port range.

H.323 room systems call `<meeting code>*<passcode>` (as a number, an H.323 ID or `h323:<meeting code>*<passcode>@<server>`), or the server's address alone and then enter the meeting code and passcode on the keypad when the tones ask. Room systems that use Fast Connect and those that open their channels by H.245 after the call connects are both taken (H.245 tunnelled in the call or in its own connection); they send and get G.711 sound and H.264 video. It shows in the people list under its H.323 ID (or display name), and on its keypad `*6` turns the microphone on and off and `*9` raises or lowers the hand. The address for the sound and the RTP range are shared with SIP.

Hosts can call a room system into the meeting from **Call a phone** with `h323:name@host` or `h323:host`. Registered with a gatekeeper, `h323:name` alone is enough (the gatekeeper says where the room system is), and every call in and out is admitted by the gatekeeper.

The server also gives the scheduled meetings as calendar feeds (`/calendar/<key>.ics`). The app that scheduled them picks the key; only titles, times and links are in them (never passcodes or host keys).

For a calendar the app connects with **Two-way sync (CalDAV)** the server talks to the calendar itself: it writes meetings scheduled, changed or cancelled, and reads the calendar every minute to follow meetings moved or deleted there. The calendar addresses and accounts are kept in `caldav.json` in the data folder; sync problems go to the server log.

### AI

![AI](images/en/ai.webp)

The address, model and API key of a chat-completions AI service for meeting summaries and caption translation. The **Speech-to-text model** is what the server uses to write captions from people's microphones where their browser cannot recognise speech (the same service's transcription; empty: its default). The key is kept on the server only and never shown again. **Try the AI service** checks its answer. Without a service the server makes a simple summary from the shared notes and captions.

### Start-up

![Start-up](images/en/startup.webp)

- **Start with the computer**: the program starts in the tray when you sign in (the program with a window only).
- **Start the server when the program opens**: off, no connections until you press Start.
- The close button (and Alt+F4) always only hides the window; the server keeps running. The program ends only with **Exit** in the tray menu.
- **Without a window**: the command line for a computer without a desktop session.

## 4. The tray

With its window closed the server keeps running with its tray icon. The tray menu: Open window, Start or Stop server, Open in browser, Server settings, Language, User's guide, About, Exit. The icon shows whether the server is running or stopped.

## 5. The browser admin console

![Log in](images/en/login.webp)

Open `https://<server address>:<port>/admin/`. The server uses its own certificate: when the browser warns the first time, check the fingerprint against the dashboard's and go on. Log in with the admin password and the same pages open. What differs:

- **Stop** is not offered (the console runs on that server and could not start it again); Restart works.
- After a change of port the browser moves to the new port.
- Recordings are downloaded. Start with the computer and the tray are in the program with a window only.
- **Log out** logs out this browser tab only.

## 6. The server without a window

```
mymeetserver --port 47800 --admin-password <password> [--name name] [--local] [--web-root folder] [--data folder] [--sip-port 5060] [--h323-port 1720]
```

Once it runs, every setting is changed from the browser admin console. On Linux, the `mymeetserver.service` file that comes with it installs it as a system service.

## 7. Keys

| Key | What it does |
|---|---|
| F5 / Shift+F5 / Ctrl+Shift+F5 | Start / stop / restart the server |
| Ctrl+S / Ctrl+Z | Apply / revert |
| Alt+1 … Alt+9 | Pages |
| Ctrl+1 / Ctrl+2 / Ctrl+J | Left / right / bottom panel |
| Ctrl+L | Change the language |
| F1 | User's guide |

**Help → Keyboard shortcuts** lists them all.
