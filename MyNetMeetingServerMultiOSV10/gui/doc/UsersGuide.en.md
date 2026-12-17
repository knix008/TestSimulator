# MyNetMeetingServer User's Guide

MyNetMeetingServer is the meeting server of MyNetMeeting. It runs the meetings, waiting rooms, chat files, cloud recordings, live streaming, joining by phone (SIP) and from room systems (H.323), and AI summaries. Every setting and everything the server is doing is on one set of pages:

- **The program with a window** (Windows, macOS, Linux): the server runs inside the program, and keeps running with its tray icon when the window is closed.
- **The browser admin console** (Web): open `https://<server address>:<port>/admin/` and log in with the admin ID and password. The pages and what they do are the same as in the window.
- **The server without a window** (`mymeetserver`): for computers without a desktop session, managed from the browser admin console.

The admin pages open after signing in with an ID and a password. At first they are **admin / admin**: change them right away in **Tools → Admin ID and password…**.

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

The narrow strips at the left and right edges are always there. The top button of each folds and unfolds the panel on its side. The icons on the left open the pages; those on the right open the parts of the details (the meeting or connection chosen, the server, the address to join, the checks). The number on the checks icon counts what needs attention.

**Log out**, the first button of the toolbar (also **Server → Log out**), goes back to the sign-in screen. The server and the meetings in progress go on. It asks first when some settings are not applied yet.

The sign-in screen has a title bar too (icon, program name and version, minimize, maximize, close) and a status bar. Drag the dotted triangle at the bottom right to resize the window. The window's size and place, and the cards you moved or resized on the dashboard and the start page, are saved and come back as you left them.

### Right-click menus

A right click anywhere opens a menu for that spot: details, copy the link, copy the code and end on a meeting's row; the row's own buttons and copy the name on people, recordings and users; apply, revert and defaults on a settings page; start, stop and restart the server and copy its address on the empty parts and the toolbar; copy and paste in a text field.

## 2. The overview pages

### Dashboard

![Dashboard](images/en/dashboard.webp)

- **Server**: name, port, SIP port, H.323 port, running time, version, how summaries are made. Start, stop and restart here.
- **Now**: meetings, people, connections, bookings and recordings; each opens its page.
- **Addresses to join at**: the join address on each of this computer's network addresses, and the certificate fingerprint; the copy buttons copy them.
- **Checks**: the server is stopped, the console still signs in with admin / admin, no meeting creation password, this computer only, no browser client, recordings almost out of space. **Fix** opens the setting.
- **Meetings going on**: the list, with a button to end each.

### Meetings

![Meetings](images/en/meetings.webp)

Each meeting going on shows its code, people (those in the waiting room apart), marks (locked · passcode · recording · live · breakout rooms) and how long it has run.

- A row chosen shows the meeting and its people in the right panel, with Copy the join link, Save the attendance (CSV) and End the meeting.
- Each meeting has a table of its people: name, role, address, microphone · camera · screen sharing, time in the meeting. **Remove** disconnects that person.
- **Show the picture**: the server's window normally lists the people only. This button on a meeting plays its picture and sound above the list; **Close the picture**, another page or closing the window ends it. The sound can be turned off and the picture made full screen. Meanwhile its people see **Seen on the server**.
- **Record** records the meeting's picture and sound on the server, with or without showing it here. Stopped, it is one ZIP on the **Cloud recordings** page; its people are told of the start and the end.
- **End every meeting** ends all of them.

Video and sound normally go straight between the people. They go through the server's media router only while the picture is shown or recorded, and straight again afterwards. End-to-end encrypted meetings can be neither seen nor recorded on the server.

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

When a host uses **Record everyone separately on the server**, or **Record** is pressed on the **Meetings** page, one recording is one ZIP file: a video and sound file for each person, and a `manifest.json` that says whose each file is and when it started. The media router must be on.

### Users

![Users](images/en/users.webp)

The accounts that may start meetings. **Add user** makes one with an ID (or an email), a name and a password (8 characters or more); in the table you change the name, email, password and role, disable an account or delete it. People sign in from the client with that ID and password. Joining a meeting needs no account. How accounts are used is set under **Security → User accounts**.

The marks in the table say whether a user signs in in two steps and whether the account belongs to the organization's directory. When a user has lost both the phone and the recovery codes, **Turn the second step off** lets them in again.

### Groups

![Groups](images/en/groups.webp)

Put users together and decide what the meetings they start may do. Press **Add group**, type a name and pick the users.

- **What this group may do**: starting meetings, cloud recording, server recording, live streaming, calling phones, clips and documents can each be turned off.
- **Most people · Longest meeting**: 0 follows the server's limits.
- **Two-step sign-in needed**: these users must turn the two-step sign-in on before they can start meetings, whatever the server's setting.
- **Fixed meeting settings**: keeps settings such as the waiting room, screen sharing or chat always on or always off. Hosts cannot change a fixed setting.
- **Follow the directory**: when the organization's directory has a group of the same name, its people are put in here each time they sign in.

Someone in several groups gets the strictest of their policies. Deleting a group keeps its users.

### Surveys

![Surveys](images/en/surveys.webp)

When a host sets up a survey, people get its questions as they leave, and the answers gather here: counts and averages for each question, to save as CSV or delete. Hosts see the answers of their own meetings in the client too. Anonymous answers carry no name.

After a meeting, **History** also has **Save the poll results (CSV)**, and **Cloud recordings** has the **Caption and chapter files** (SRT, VTT, chapters).

### Clips & documents

![Clips & documents](images/en/content.webp)

What people made on the client's **Clips** and **Documents** pages: whose it is, how large, and with whom it is shared. You can delete it here. The console does not show what is in them. Anything with a lock is on hold and cannot be deleted.

Whether clips and documents are used, the largest clip (300 MB at first) and the space for all clips (20 GB at first) are set under **Clips and documents** on the **Storage** page.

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

- **Admin ID and password**: this window and the browser admin console sign in with the same ones, admin / admin at first. Changing them needs the present password; leave the new password empty to change the ID only.
- **User accounts**: **Required** (the default) lets only registered users start or schedule meetings; **Optional** lets people do so without signing in too; **Off** has no accounts. Anyone may join in every case.
- **Signing up**: who makes accounts: **The admin only** (the default), **Emails of allowed domains** or **Anyone**. With the last two, the client's sign-in window offers **Sign up**.
- **Who may start meetings**: anyone, or those with the meeting creation password.
- **Meeting creation password**: typed twice.
- **Single sign-on (SSO)**: people sign in with the organization's OpenID Connect provider. The **sign-in policy** is off, optional (signed-in people show under their verified name), required to start meetings, or required for everyone. Fill in the **issuer URL** (https; http only on this computer), the **client ID**, the **client secret** and the **email domains let in** (comma-separated; empty: anyone), and register the redirect URI `https://<this server>:<port>/sso/callback` at the provider. Phone callers come in without signing in.
  With **Protocol** set to **SAML 2.0**, fill in the **Provider sign-in URL (SSO URL)**, the **Provider signing certificate** (PEM, copied from the provider's metadata) and, if needed, the **Provider entity ID** and **This server's entity ID** instead of issuer and client. Give the provider this server's metadata address `https://<this server>:<port>/sso/saml/metadata`, or register the reply address (ACS) `https://<this server>:<port>/sso/saml/acs` and the entity ID. The server takes only answers that are signed by that certificate, answer a request it sent, and hold for now and for this server (encrypted answers are not taken).
- **Two-step sign-in**: for **Users**, choose off, those who want it (the default) or needed for everyone. After the password they type the 6-digit code of an authenticator app on their phone. **Turn the second step on** under **This console** asks for the same code when signing in to the console. Scan the QR code and type a code to turn it on, and keep the **recovery codes** somewhere safe: they are shown only then.
- **Certificate**: see and copy its fingerprint, make a new one, or import one (a PEM certificate chain and its private key). After a change, clients check it again as on their first connection.

![Admin ID and password](images/en/admin-password.webp)

#### The organization's directory (LDAP / Active Directory)

With an address here, people sign in to the client with the organization's ID and password. Their account is made the first time they sign in, and the password is not kept on this server.

| Setting | Meaning |
|---|---|
| Directory address | For example `ldaps://ldap.example.org`. With `ldap://`, keep **Encrypt with StartTLS** on; without it passwords cross the network in the clear |
| Where to look (base DN) | Where the search for people starts, for example `ou=people,dc=example,dc=org` |
| Search filter | `{login}` becomes the ID typed. Empty: by uid, sAMAccountName or email |
| Account that searches, and its password | A service account that may search. Empty: an anonymous search |
| Name attribute · Email attribute | Empty: displayName (else cn) and mail |
| Certificate fingerprint | The SHA-256 fingerprint when the directory has a self-signed certificate |

**Look someone up** searches the directory for an ID with the settings typed now and shows the name, email and groups. It does not ask for that person's password.

#### Account provisioning (SCIM 2.0)

The organization's identity service makes and changes people and groups here and disables those who leave. Press **Make a token** and give the service the **service address** (`https://<server address>:<port>/scim/v2`) and the **access token** shown; the token is shown once. The service must be able to reach this server. Names and members of the groups it makes are changed there; their policies are set here.

### Limits

![Limits](images/en/limits.webp)

Most people per meeting (the waiting room counts), meetings at once, the longest meeting (0 = no limit), the largest chat file.

### Network

![Network](images/en/network.webp)

The **Built-in TURN relay** passes video and sound on where clients cannot reach each other directly (company firewalls, mobile networks). It uses the server port itself, over UDP and TCP, so no other port has to be opened, and every connection gets its credentials by itself. Behind a router, put the public IP in **Relay address** (empty: found by itself).

Other TURN servers can be added under **ICE servers**. One row may have several addresses separated by spaces, with a user name and password. This computer's network addresses are listed here too.

With **Use the media router** on, large meetings (from **People before the router takes over**, 5 by default) and webinars send their video and sound through the server: each window sends its video once and the server passes it on, so the clients' lines hold however many join. A camera comes up in three sizes (whole, about 360 lines, about 180 lines) and the server picks one for each viewer: someone shown small is sent small, and a slow line gets a smaller picture until it recovers. There is nothing to set. **Media port (UDP)** is the router's port (0 = the meeting port + 2); open this UDP port in the firewall too. End-to-end encrypted meetings never use the router.

### Storage

![Storage](images/en/storage.webp)

The **Database** keeps the accounts, bookings, history, team chat and the other records. The engine is SQLite3 (the default), MySQL, MariaDB, PostgreSQL or Microsoft SQL Server.

1. Choose the engine. SQLite3 uses one file in the data folder (`mymeet.db`) and needs nothing installed.
2. For the others enter the host, the port (0 = the engine's own), the database name, the user and the password. The database is made when it does not exist. Turn **Encrypted connection (TLS)** on if needed.
3. **Test connection** checks it; nothing has changed yet.
4. **Apply** moves the records to the new database. When it cannot connect, nothing changes and the reason is shown.

If the database goes away while in use, records are kept in files in the data folder meanwhile, and this page shows the last error.

How long chat files and recordings are kept, the most space for recordings, the space in use and the data folder (settings · certificate · bookings · history · chat files · recordings · clips · documents).

### Retention

![Retention](images/en/retention.webp)

How long things are kept, and what nobody may delete.

Under **How long things are kept**, set the days for cloud recordings, team chat (with its files), meeting records, surveys and clips. 0 keeps them for ever. At first recordings stay 30 days and the rest for ever. When you change a number, the page shows how many would be deleted now, before you press **Apply**. Once applied, the server deletes what is too old every minute, and it cannot be brought back. Documents stay until their owner deletes them.

**Holds** keep things for an audit or a dispute. Press **Put a hold on**, choose what to hold and write the reason.

| What | What stays |
|---|---|
| Everything | All there is on the server |
| Person | Their team chat, clips and documents |
| Channel | Its messages and files |
| Meeting | Its recordings, records and surveys |
| Recording · Clip · Document | The one you choose |

What is on hold stays past its time, and neither its owner nor an administrator can delete it. After **Lift the hold**, what is already past its time is deleted within a minute. The **Record** card shows when and how many things were deleted, and who put holds on and lifted them.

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

### Mail

![Mail](images/en/mail.webp)

The SMTP server that sends invitations, registration decisions, password reset codes and meeting reminders. With no host, no mail is sent, and the client does not offer mailed invitations or password resets.

- **SMTP host · Port · Security**: port 0 uses the security's own (STARTTLS 587, TLS 465, none 25).
- **User · SMTP password**: when the mail server asks for a sign-in.
- **From**: `Meetings <meet@example.org>` works too.
- **Test mail**: sends one with the settings as applied.
- **Public address**: the address of this server that meeting links in mails point to. Set it when people join from outside; empty, it is this computer's address.
- **Meeting reminder**: how many minutes before a scheduled meeting the mail goes out (0 = none).

### Integrations

![Integrations](images/en/integrations.webp)

**Webhooks** — when a meeting starts or ends, someone joins, a recording completes and so on, the server POSTs JSON to the addresses given. List the events to get, separated by commas, or leave it empty for all. The receiver checks the `X-MyMeet-Signature` header with the signing secret (HMAC-SHA256 over the value of `X-MyMeet-Timestamp`, a full stop and the body, written `sha256=<hex>`). A failed delivery is tried again after 5 and 30 seconds. **Send a test** checks it.

**REST API keys** — for other programs that call `/api/v1`. A key is shown only once, when it is made. Its access is **Read only** or **Read and write**.

```
curl -H "Authorization: Bearer <key>" https://<server address>:<port>/api/v1/meetings
```

| Address (under `/api/v1`) | What it does |
|---|---|
| `status` | The server's state |
| `meetings`, `meetings/{code}` | See the meetings going on, end one (DELETE) |
| `meetings/{code}/registrants`, `meetings/{code}/invite` | See, add and approve registrants; invite by mail |
| `scheduled`, `scheduled/{code}` | See, make, change and cancel bookings |
| `history`, `recordings` | Past meetings; see and delete recordings |
| `groups`, `groups/{id}` | see, make, change and delete groups and their policies |
| `surveys` | see surveys and their answers (`?code=` for one meeting) |
| `users`, `users/{id}` | See, make, change and delete users |

**Notifications** — with **Push notifications** on, people who turned notifications on in the client hear of team messages, meetings about to start and people waiting, even with the app closed. They go through the browser maker's delivery service, encrypted so that only the device reads them. The server must reach the internet and the client must be open over HTTPS.

**Cluster** — several servers used as one. Joining with the code of a meeting on another server takes the client to that server.

1. Set the same **Shared secret** on every server.
2. On each, enter **This server's address** (the https address the others reach it at).
3. Press **Copy this server's address and fingerprint** on each and paste it into **Add server** on the others.
4. **Apply**: the list shows **Connected**.

With **Balance the load** on, new meetings open on the least busy server. Each server keeps its own database and recordings.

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

Open `https://<server address>:<port>/admin/`. The server uses its own certificate: when the browser warns the first time, check the fingerprint against the dashboard's and go on. Log in with the admin ID and password and the same pages open. What differs:

- **Stop** is not offered (the console runs on that server and could not start it again); Restart works.
- After a change of port the browser moves to the new port.
- Recordings are downloaded. Start with the computer and the tray are in the program with a window only.
- **Log out** logs out this browser tab only.

## 6. The server without a window

```
mymeetserver --port 47800 --admin-user <ID> --admin-password <password> [--accounts off|on|required] [--name name] [--local] [--web-root folder] [--data folder] [--sip-port 5060] [--h323-port 1720]
```

`--accounts` says whether starting meetings needs an account (`required` at first: registered users only). `mymeetserver --help` lists every option.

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
