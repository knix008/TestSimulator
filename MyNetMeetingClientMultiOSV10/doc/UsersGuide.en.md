# MyNetMeetingClient User's Guide

MyNetMeetingClient connects to a meeting server (MyNetMeetingServer) and lets several people meet with video and sound. The desktop app and a web browser show the same screens. Video and sound travel between the participants encrypted end to end (DTLS-SRTP); the server only passes the signals on.

![Start screen](images/en/start.png)

## The window

| Part | What it holds |
| --- | --- |
| Menus and toolbar | Home, Meeting, View, Host, Tools, Help, and the buttons used most. They are never cut off, however narrow the window. |
| Left panel | Pages (Home, Team chat, Documents, Clips, Meeting, Schedule, Recordings, Servers) and the people in the meeting. Folds and unfolds |
| Middle | The meeting (video tiles) and the control bar under it |
| Right panel | Chat, Polls, Q&A, Breakout rooms, Shared notes, Info |
| Bottom panel | Log, Transcript (captions), File transfers, Connection statistics |
| Status bar | Connection, meeting code, people, microphone, connection quality |

Each panel can be hidden (Ctrl+1, Ctrl+J, Ctrl+2) or resized by dragging its edge. **View → Fold all / Unfold all / Arrange panels** (Ctrl+Shift+A) tidies them at once. Each group inside a panel folds when you click its title.

The narrow strips at the left and right edges are always there; the top button of each folds and unfolds the panel on its side. The icons on the left open the pages; those on the right open the chat, polls, Q&A, breakout rooms, shared notes and information. A number on an icon counts unread messages, polls not answered yet or open questions. Drag the dotted triangle at the bottom right to resize the window. The window's size and place are remembered for the next time.

## Connecting to a server

In the desktop app, add the server's address (for example `192.168.0.10:47800`) on the **Servers** page; **Search the LAN** finds the ones on your network. On the first connection the app remembers the fingerprint of the server's certificate and from then on checks it is the same server. If the fingerprint changes, a warning comes up and the app connects only after **Trust the new certificate** (the server's info shows its fingerprint).

In a web browser, open the server's address (`https://server:47800/`) and this same screen appears.

### Signing in to the server, accounts

When the server has accounts, **Meeting → Sign in to the server** takes your ID (or email) and password. On a server where only registered users start meetings, sign in before starting or scheduling one. Joining needs no account.

- **Sign up**: if the server allows it, make an account in the sign-in window with your name, email and a password. Otherwise the admin gives you one.
- **Forgot the password**: when the server can send mail, it mails your account a code, good for 30 minutes, to set a new password.
- **Meeting → Change the password**: your other devices are signed out.
- **Meeting → My personal room**: opens a room of your own, as its host; its code never changes.

Where several servers work as one, the app goes to the right server by itself when you join a meeting on another server or start a new one.

When the server is connected to the organization's directory (LDAP / Active Directory), sign in with the ID and password you use at work. The password of such an account is changed in the organization, not here.

#### Two-step sign-in

With **Meeting → Two-step sign-in** on, the password is followed by the 6-digit code of an authenticator app on your phone. A stolen password alone lets nobody in.

![Two-step sign-in](images/en/two-step.png)

1. Scan the QR code with the authenticator app. If you cannot scan it, type the key shown into the app.
2. Write the 6 digits the app shows and press **Turn on**.
3. Save the **recovery codes** or write them down. Each works once in place of a code if you lose the phone.

The same window makes new recovery codes or turns it off. Where the server or your group requires it, you cannot start meetings until it is on. If you have lost the recovery codes as well, ask the admin to turn the second step off.

## Starting a meeting

Press **New meeting** (Ctrl+N), give a title and, if you like, a passcode. Settings such as the waiting room, mute on entry and join before host are set here too. With **Most people** set (hosts included; 0 means only the server's limit), a full meeting turns newcomers away with "The meeting is full". The host can raise or lower it during the meeting in **Security**, and the people list shows `present / most`.

![New meeting](images/en/new-meeting.png)

The meeting gets a code (like `123-4567-890`) and the **Invite** window opens at once: copy the link, the code or the whole invitation and send it. The link (`https://server:47800/#123-4567-890?pwd=passcode`) carries the passcode, so opening it is all a guest does. Connected to a server on your own computer, the link names this computer's network address that others reach, not localhost. Later, **Invite** (Ctrl+I) or **Copy link** copies it again, and the desktop app saves a calendar file (.ics).

A new meeting **starts with the waiting room on**: people who come by the link wait there, and the host is asked at once with **Admit · Deny · See who is waiting**. Change these defaults in **Preferences → Meeting**: "New meetings start with the waiting room on" and "Show the invitation after creating a meeting".

![Invite](images/en/invite.png)

When the server has mail set up, type emails separated by commas or spaces into **Invite by mail** in the same window and press **Send**: the server mails the link and the calendar entry.

## Joining a meeting

In **Join** (Ctrl+O), paste the meeting code, the invitation link or the whole invitation you received: the server, the code and the passcode are filled in. Opening the invitation link in a browser opens the same join window, filled in. With a code typed in, the meeting's title and whether it is running show at once. Before you go in, the camera preview lets you turn the microphone and the camera on or off.

![Join](images/en/join.png)

- **Passcode**: type it if the meeting has one; a wrong one is asked again.
- **Companion mode**: a second device, such as a room display, joins without sound or camera (no echo).
- **Join as a viewer**: watch only, without microphone or camera (a webinar). If the host makes you a participant, you can talk.

In a meeting with a waiting room you wait until the host lets you in. In a scheduled meeting where "join before host" is off, you wait until the host comes.

![Waiting room](images/en/waiting.png)

## In the meeting

![The meeting](images/en/meeting.png)

The control bar:

| Button | What it does | Shortcut |
| --- | --- | --- |
| Microphone | Mute / unmute | Ctrl+D |
| Camera | Start / stop video | Ctrl+E |
| Share screen | A screen, a window or a tab (with its sound if you like) | Alt+S |
| Record | Record on this computer (can pause) | Alt+R |
| React | Emoji reactions and feedback (yes, no, slower, faster, away, coffee) | |
| Raise hand | Raise / lower; hands show in the order they went up | Alt+Y |
| Captions | Show / hide captions | Alt+C |
| Whiteboard | A board to draw on together | Alt+W |
| Layout | Auto, gallery, speaker, sidebar, focus | |
| People, Chat, Polls, Q&A, Rooms | Open that panel | Alt+U, Alt+H |
| Security | Lock the meeting, permissions (hosts) | |
| Leave | Leave; the host can also end the meeting for everyone | Ctrl+Shift+L |

In a narrow window the button names go first; if it is still too narrow, the buttons used less go into the **More (…)** menu.

**Push to talk**: turned on in the preferences, you talk only while you hold Space when muted.

### Other ways to share

While you share, a bar of **sharing tools** shows at the top. The **Tools** menu has the same commands.

- **Share a part of the screen**: draw a box on the shared picture and the others see only what is inside. Drag it or use the arrow keys; Shift with the arrows resizes it. **Share all of it** goes back.

![Share a part of the screen](images/en/share-part.png)

- **Share a video file**: pick a video on the computer and play it to everyone with its sound. Play, pause and move through it on the bar. **Hear it myself** plays the sound on your speaker too.
- **Me over the material**: puts your camera on top of the shared screen. Choose the shape (circle, rectangle, cut out), the corner and the size. The camera must be on.

![Me over the material](images/en/share-face.png)

- **Let someone turn the slides**: one person you pick can turn your slides. A viewer can also **Ask to turn the slides**. They can press next, previous, first and last only, no mouse and no other key, and you can end it at any time. The desktop app presses the keys in your presentation window; a browser cannot press keys in other programs, so it tells you "next" instead. The slide program must be in front.

### Layouts and views

- **Gallery**: everyone the same size. Choose how many fit on a page (4, 9, 16, 25, 49) and turn the pages.
- **Speaker**: the one talking (or the one pinned) large.
- **Sidebar / Focus**: a large picture with a strip beside it, or one person only.
- **Side by side**: the shared screen and the people's video next to each other; drag the divider between them to change the split. With nothing shared it shows as the gallery.
- **Video order**: in the gallery, drag a tile to where you want it. A host can make everyone see the same order with **Host → Everyone follows my video order**; **View → Reset the video order** goes back to the usual order.
- **Pin**: from a tile's menu (…), on your own screen. **Spotlight** is the host pinning someone for everyone.
- **Hide self view**, **mirror my video**, **full screen** (F11), **picture in picture**, and in the desktop app the **mini window**.

**Picture in picture** (View menu, toolbar) floats the large video in a small window above other programs, so you see who is talking while you work elsewhere; press it again or close the small window to bring it back.

![Speaker view](images/en/speaker.png)

## Chat

Choose who gets the message: **everyone**, **the hosts only**, or one person. You can send files and emoji and reply to a message. Send files with **Send a file** (several at once), by **dragging** them from the file explorer onto the chat, or by **pasting** a copied picture or file into the message box (Ctrl+V). Pictures show small in the chat; click one to see it large and save it. **Chat in its own window** opens the chat in a separate window, where sending, dropping and pasting work too; close that window and the chat returns to the right panel. **React** beside a message adds an emoji reaction (click it again to take it back), and **Edit the message** changes one you sent; an edited message is marked **(edited)** (not in end-to-end encrypted meetings). Hosts can delete messages and decide who may chat (everyone, to the hosts only, nobody), whether private chat is on and whether files may be sent. **Meeting → Save chat** keeps it as a text file.

## Raised hands and reactions

![Raised hands and reactions](images/en/hand.png)

A raised hand tells the host and moves you up the people list. The host can **lower all hands**. A reaction shows on your tile for a few seconds.

With **Hand signs send reactions** (Preferences → Video) on, holding 👍 👎 ✌️ ✊ ☝️ 🤟 to the camera for a moment sends that reaction (🤟 goes as ❤️), and an open palm raises your hand. Hand signs are read on this computer only; no picture is sent anywhere.

## Polls

The host makes a poll and starts it at once or keeps it as a draft. A poll may allow several answers, be anonymous, or be a quiz with the right answer marked. After it closes, the host shares the results with everyone, runs it again or deletes it.

![Polls](images/en/polls.png)

**Host → Save the poll results** keeps the meeting's polls and answers as a CSV file. Anonymous polls carry no names.

### A survey after the meeting

Write questions in **Host → Set up a survey** and people get them when they leave. There are four kinds: choose one, choose several, stars and text, and a question can be one that must be answered. People may answer **Without my name**.

![Set up a survey](images/en/survey-edit.png)

Only the hosts see the answers. **Survey results**, during the meeting or later at the recent meeting on the start page, shows counts and averages for each question; save them as CSV or delete them.

![Survey results](images/en/survey-results.png)

## Q&A

Participants ask questions (anonymously if allowed) and upvote others' questions (👍). Hosts answer, mark as answered, dismiss and reopen. Questions sort by newest or by votes and filter by state.

![Q&A](images/en/qa.png)

## Shared notes

Notes everyone writes together. If someone changed them first, you are told and see the newest text. The host can let only hosts edit them. Copy them or save them to a file.

![Shared notes](images/en/notes.png)

## Breakout rooms

The host chooses how many rooms and their names and assigns people automatically or by hand. Participants may be allowed to choose a room or to come back to the main meeting, and the rooms can have a time limit.

![Breakout rooms](images/en/rooms.png)

- While the rooms are open, people see, hear and chat with the people in their own room only.
- A participant can **ask for help** to call the host; the host can **Message all rooms**.
- **Close rooms** counts down the seconds chosen and brings everyone back to the main meeting.

## Whiteboard

Draw together with the pen, lines, arrows, rectangles, ellipses, text, sticky notes and pictures. There are an eraser, undo, clear all and saving as a picture; you see the others' cursors. The host can **Open the whiteboard for all** and let only hosts draw.

![Whiteboard](images/en/whiteboard.png)

While someone shares a screen, **Annotate** draws on the shared screen (when the host allows it).

**Tools → Share a second camera** shares another camera (a document camera, one pointed at a whiteboard) in place of a screen; with several cameras you pick one. Your face video goes on as before.

### Pages, and keeping a whiteboard

Add a **New page** at the foot of the whiteboard and move between pages. Pages can be renamed and removed, and a host brings everyone along with **Everyone to this page**. Undo and clear all act on the page you are looking at.

**Keep · open** (View → Kept whiteboards) keeps the whiteboard on the server under a name and opens it again in another meeting. If something is drawn already, you choose between replacing it and adding new pages. Only you can open what you keep, unless you choose **Let everyone on the server open it**. Only its maker renames or deletes it.

![Kept whiteboards](images/en/boards.png)

## Captions and the transcript

**Caption my speech** turns on speech recognition (the browser's speech service is needed). Choose Korean, English, Japanese, Chinese, Spanish, French or German. Where speech cannot be recognised, the host can name a **captioner** who types the captions. Every caption stays in the **Transcript** of the bottom panel and can be saved.

Where the browser has no speech recognition (or with Preferences → Meeting → **Captions made by** set to **The server**), the microphone goes to the server a few seconds at a time and the server's AI speech to text writes it out as your captions. The server needs an AI service for this.

Choose a language in **Translate captions** (Preferences → Meeting) and other people's captions get a translated line beneath them. When the server has an AI service, the server translates; otherwise the browser does, if it can translate.

## Meeting summary

**Meeting → Meeting summary** sums up the transcript, chat, Q&A, polls and shared notes so far. With an AI service on the server the AI writes it; otherwise the server's built-in summary shows the key points, decisions, action items, questions, poll results and who spoke. Copy it, save it as Markdown, **Post to chat** or **Regenerate**. When the meeting ends, the built-in summary is also kept in the server's meeting history.

![Meeting summary](images/en/summary.png)

### Ask about the meeting

In **Tools → Ask about the meeting**, ask things like "What was said so far?" or "What was decided?" and the answer is made from the captions and the chat so far. It helps when you come in late. Only you see the answers. With an AI service on the server the AI writes them (it can be wrong); without one, you get the lines that match. What was said is known only when captions are on.

![Ask about the meeting](images/en/ask.png)

## Recording

**Record** records the meeting's picture and sound on your computer. The desktop app saves it in the recordings folder and puts the chat, the transcript and the shared notes next to it; a browser downloads the file. While anyone records, everyone sees the recording badge.

A participant needs the host's permission to record: pressing Record asks the host, and once allowed, the recording starts by itself. The host can stop anyone's recording.

**Record to the cloud** records on the meeting server. When you stop, or the meeting ends, the server keeps a WebM file together with the meeting's chat, transcript and summary as text. Under **Cloud recordings** on the Recordings page you can download, copy the link to and delete the recordings of meetings you hosted. The server removes recordings older than its limit (30 days by default) or over its space (20 GB by default).

**Record everyone separately on the server** (Meeting and Host menus) is for hosts and co-hosts: the server records each person to a file of their own and keeps them in one ZIP, handy for editing. Everyone sees the **Server recording** badge meanwhile, and the finished recording is under **Cloud recordings**. It is not available in end-to-end encrypted meetings.

The server's admin can watch or record a meeting in the server's window too. While they watch, **Seen on the server** shows above the meeting, and a notice tells of the start and the end. An end-to-end encrypted meeting cannot be seen on the server.

### Chapters and caption files

While recording, a host writes a name in **Host → Mark a chapter** and that moment becomes a chapter. A recording also keeps its captions as files: **Caption and chapter files** on the Recordings page downloads the captions (SRT, VTT) and the chapters for a video player or editor. For a recording on your computer, the desktop app puts the same files in the folder.

## Live streaming

**Host → Live stream** has two parts:

- **Live page**: the server makes a watch link. Anyone with it can watch the meeting in a browser (without taking part).
- **Streaming service (RTMP)**: enter the `rtmp://` or `rtmps://` address and the stream key the service gives you and press **Go live**. The server sends H.264 video and Opus sound. The state (connecting, live, error) shows in the popup and the meeting bar.

While live, everyone sees the **Live** badge. Keep the window that streams open.

![Live stream](images/en/live.png)

## Joining by phone

When SIP is on at the server (UDP 5060 by default), people join from a SIP phone, a softphone, or a phone line through a SIP trunk. The **Invite** popup and the invitation show the address `sip:meetingID*passcode@server`. Without a meeting ID in the address, the tones ask for the meeting ID and `#`, then the passcode and `#`.

A caller shows in the people list with a phone mark; the host mutes or removes callers like anyone else. On the phone, `*6` mutes and unmutes and `*9` raises and lowers the hand. One window of the meeting (a host's first) is the **phone bridge**: it plays the callers into the meeting and sends the meeting to the callers.

### Calling a phone

A host calls someone from **Host → Call a phone** with a phone number or a SIP address (`name@host`). Phone numbers go out through the **SIP trunk** in the server settings; SIP addresses are called directly. H.323 room systems are called with `h323:name@host` or `h323:host`, or `h323:name` when the server is registered with a gatekeeper. The status bar tells whether it rings, was answered, is busy or got no answer. Whoever answers comes straight in, without passcode or waiting room.

Participants can have the server call them too: **Tools → Call my phone**. When you answer, the phone comes into the meeting under your name and the computer's microphone goes off, so there is no echo. The number you used last is filled in next time.

### Video phones and room systems

A SIP video phone or room system (H.264) that calls in shows its picture in the meeting as a tile, like anyone else's. The window that is the phone bridge draws the meeting (whoever is talking) and sends it back, so the room sees the people too. Phones without video still join with sound only.

H.323 room systems join too. When the server has H.323 on (TCP 1720 by default), the **Invite** window and the invitation text show an `h323:meetingID*passcode@server` address. A room system that calls it (or the number `meetingID*passcode`) comes in with video and sound; one that calls only the server's address enters the meeting ID and passcode on its keypad when the tones ask.

## Remote control

Ask the one sharing a screen for **remote control**; when they allow it, you work their screen with your mouse and keyboard. They can take it back at any time. The one controlled must use the desktop app.

Depending on the computer that is controlled, permission is needed the first time.

- **Windows**: nothing to do. Programs run as administrator may not react.
- **macOS**: allow this program under System Settings → Privacy & Security → **Accessibility**.
- **Linux**: on X11 the package `libxtst6` is needed (the installer brings it). On Wayland the desktop asks whether to allow remote control, and must be one that offers it (xdg-desktop-portal).

## Host tools

![Managing people](images/en/waiting-host.png)

From a person's menu (…) in the people list:

- Mute, ask to unmute, stop video, ask to start video, stop sharing
- Rename, make co-host, make host, make viewer (someone who is no longer co-host loses the host's rights on the server at once, also after joining again)
- Spotlight, allow recording, put in the waiting room, remove
- Waiting room: Admit, turn away, admit all, **Message the waiting room**

Participants report someone with **Report to the host…** in that person's menu, choosing a reason (inappropriate content, harassment, spam, disruption, other) and adding a note. Reports reach only the hosts and co-hosts, who can put the person in the waiting room or remove them right there.

The **Host** menu has lock meeting, waiting room, mute all, lower all hands, new poll, breakout rooms and **Save attendance** (who came, when they joined and left, as CSV).

The **Security** window changes permissions during the meeting: lock, waiting room, unmute and start video by themselves, rename, reactions, ask to record, screen sharing (everyone or hosts, several at once), annotation, whiteboard, chat, private chat, files, shared notes, Q&A, anonymous questions, captions, **focus mode**, **watermark**, the **waiting room message** (shown to the people waiting), and, when the server uses the organization's sign-in, **Signed-in people only** and **Alternative hosts**.

**Suspend participant activities** at the foot of the Security window stops everything at once when something goes wrong: everyone's microphone, video and screen sharing go off, the meeting locks, chat, reactions, renaming, annotation and recording requests are blocked, and sharing, the whiteboard and notes are left to the hosts. To lift it, turn things back on one by one in the Security window.

- **Signed-in people only**: whoever has not signed in with the organization cannot come in and is offered the sign-in (except someone with the host key and phones the meeting called).
- **Alternative hosts**: email addresses separated by commas (up to 20). Whoever signs in with one of them becomes a host on joining. Also set in the new meeting and schedule popups.

- **Focus mode**: participants see only the hosts' and co-hosts' video and their own (and whoever is spotlighted); other participants' tiles show their names only. A participant's shared screen reaches the hosts only. Hosts see everyone as usual.
- **Watermark**: each viewer's own name is drawn faintly across a shared screen, so a picture taken of it names who took it.

![Security](images/en/security.png)

### Simultaneous interpretation

In **Host → Interpretation** the host picks the languages (Korean, English, Japanese, Chinese, Spanish, French, German) and the interpreters (a participant and their two languages). Participants pick the channel to listen to with the **Interpretation** button on the control bar: that channel's interpreter is loud, the original sound quiet (or off). Interpreters switch the language they speak into with the same button.

### Sign language

Choose up to four interpreters in **Host → Sign language** and their videos stay large in a window of their own, whoever speaks. Participants hide or show that window with **Tools → Sign language**.

![Sign language](images/en/sign.png)

### Immersive view

**Host → Immersive view** puts everyone in one drawn room (classroom, lounge, boardroom, auditorium, café): each person's video sits in a seat of the same picture, up to 25 a page; a shared screen or the whiteboard still goes large. Turn it off in the same menu and everyone gets their own layout back.

### End-to-end encryption

Turn on **End-to-end encryption** in the new meeting or schedule popup and the meeting key is shared only between the participants, over their direct connections. The server cannot read the chat (it passes on sealed text), and what has to go through the server is off: cloud recording, live streaming, captions, polls, Q&A, whiteboard, shared notes, files, meeting summary and joining by phone. Click **E2EE** on the meeting bar for the **security code** (eight groups of five digits): when everyone sees the same digits, nobody listens in between. It cannot be switched on or off once the meeting is made.

### Webinars

Turn on **Webinar** in the new meeting or schedule popup and only panelists talk and show video. The **Invite** popup then has two links: the meeting link for attendees and the **Panelist link** for panelists. Attendees watch and listen, raise hands, chat and ask questions, and do not see one another (hosts see everyone). Hosts can **Make panelist** or **Make attendee**. With **Start with a practice session** on, only the hosts and panelists come in at first to get ready, while attendees wait on a "The webinar starts soon" screen; **Start the webinar** in the status bar or the Host menu lets them all in at once. Webinars and large meetings send their video and sound through the server's media router, so each window sends its video only once.

## Scheduled meetings

**Schedule** (Ctrl+Shift+S) sets the date, time, length and repeat (daily, weekly, monthly, always open). Scheduled meetings show on the Schedule page and the start screen. The one who scheduled it comes in with the host key and is the host.

### Calendar sync

**Calendar sync** on the Schedule page shows the feed address (`…/calendar/<key>.ics`) of the meetings scheduled in this app. Add it to a calendar program as an internet calendar subscription: the meetings (repeats included) show in the calendar and follow every change. Anyone with the address sees the titles, times and links, so keep it to yourself. Passcodes are never in it.

In the same popup, **Two-way sync (CalDAV)** takes the calendar address of a calendar service, a user name and a password (an app password where the service offers one); **Connect** and the server talks to that calendar itself. Meetings scheduled, changed or cancelled here are written to the calendar at once, and moving, resizing, renaming or deleting them in the calendar program changes the meetings within a minute. **Sync now** syncs at once; **Turn off** stops it. The password is kept on the meeting server only.

### Meetings that ask people to register

When scheduling, set **Registration** to **Approve automatically** or **Host approves**: the invitation then carries a registration link instead of the meeting link. People register with a name and an email and, once approved, get a join link of their own. The host approves or declines in **Host → Registrants** (before the meeting, from the Schedule page). Nobody gets in without an approved registration, and people show under the name they registered.

## Signing in with your organization (SSO)

When the server uses the organization's sign-in (OpenID Connect or SAML 2.0), **Meeting → Sign in with your organization** is on. It opens the organization's sign-in page in the browser; when you are done, the app notices by itself. Signed in, you show in meetings under the name the organization gives. Depending on the server's settings, signing in is needed to start or schedule meetings, or to join any meeting; when it is, the app offers it. A sign-in lasts 30 days; sign out from the same menu.

## Preferences

**Tools → Preferences** (Ctrl+,)

- **General**: language, name, font size, status bar clock, confirm leaving, close to tray (closing the window in a meeting asks whether to leave it or stay in it from the tray)
- **Audio**: microphone and speaker with tests, noise suppression (off, low, high), echo cancellation, automatic gain, microphone volume, push to talk
- **Video**: camera, quality (360p, 720p, 1080p), mirror, light adjustment, touch up my appearance, video filters, background blur, dim or picture (the person's own outline is found in every frame, so the head, shoulders and hands stay and only the background changes; it learns the person and the room in the first seconds and gets sharper), **avatar** (cat, bear, fox, panda, robot, bunny: a drawn character goes out instead of the camera; its head follows where your face is in the camera and its mouth moves as you speak; the camera picture never leaves the computer)
- **Meeting**: microphone and camera on joining, layout, people per page, hide self view and people without video, captions and their language, caption translation, Enter sends, screen sharing quality and sound, notification sounds
- **Appearance, Start screen, Effects**: themes, the start screen's cards, window effects

**Original sound (music)** on the Audio tab sends what the microphone hears, untouched and in higher quality. Use it for instruments and singing; **Stereo** sends left and right apart. Wear headphones, because echo cancellation is off too. The Tools menu switches it as well.

Besides blur, dim and a picture, the backgrounds on the Video tab include **moving backgrounds** (northern lights, soft lights, the sea) and **Choose a video…**, which repeats your own video without sound.

![Preferences](images/en/preferences.png)

## Team chat

**View → Team chat** is chat outside meetings. People who use the same server show under **Contacts** with their status (available, away, busy, do not disturb, or "in a meeting"). **New channel** makes a public channel (anyone on the server can read and join) or a private one (only the people you pick); pick a person for a direct conversation. Messages are kept on the server, so earlier ones are there when you come back. **Meet now** starts a meeting from the conversation and calls the others in. Signed in with your organization, you are known by that account; otherwise by a key this app keeps.

- **Attach a file**: puts a file into the conversation. Only the people in it can download it.
- **Edit · Delete the message**: changes or deletes your own message; an edited one is marked. The maker of a channel can delete other people's messages too.
- **React**: adds an emoji to a message.
- **Reply in a thread**: keeps the answers to one message together at the side.

![A thread in team chat](images/en/team.png)

## Documents

**View → Documents** has documents that several people write in at once. Press **New document** and begin to write. It saves by itself; **Saved** shows beside the title. The cursors of the others show with their names. You can go on writing when the connection drops; what you wrote is put together with the rest when it is back.

![A document written together](images/en/docs.png)

- **Formatting**: headings 1 to 3; bold, italic, underline, strikethrough, code; text and highlight colours; links; bulleted, numbered and check lists; quotes; code blocks; indents; alignment. Click the box before an item to tick it. Hold Ctrl and click a link to open it. Undo takes back only what you wrote.
- **Share**: the owner lets everyone on the server, or the people they pick, **view** or **edit**. In a meeting, **Share with this meeting** lets the people there write in it at once.
- **Versions**: the server keeps a version every ten minutes of writing and when everyone has left (up to 50). You can also keep one under a name. Pick a version to read it, and **Restore this version** to go back to it.
- **More** (⋯): save as Markdown or HTML, print or PDF, copy all the text, make a copy, delete.

## Clips

**View → Clips** is for recording short films and sharing them without a meeting.

1. Choose **Screen**, **Screen + camera** (your face in a corner) or **Camera**, and whether to record the microphone and the computer's sound.
2. Press **Start recording**. It goes on while you use other pages, with the time on the status bar. You can pause it.
3. Press **Stop**, look at it, give it a title and press **Put it on the server**. You can also save it as a file or record again.

![A clip with comments](images/en/clips.png)

At first only you can see a clip. **Share** shows it to everyone on the server, to the people you pick, or to **anyone with the link** (in a browser, without signing in). Turning the link off and on again makes a new one, and the old link stops working. **Post to chat** puts the link into team chat. Viewers comment on a moment of the film; click the time of a comment to go there.

The server sets how large a clip may be (300 MB at first). Screens are recorded on computers; a device that cannot make WebM video can only play clips.

The administrator can turn documents and clips off. What the administrator put **on hold** cannot be deleted, not even by its owner; and when there is a time limit, old clips and team chat messages are deleted by themselves.

## Notifications

With **Tools → Notifications** on, this device tells you about team chat messages, meetings about to begin and people in the waiting room, even with the page closed. Clicking a notification opens that conversation or meeting. **Try it** sends a test. It works in a browser (or the page installed as an app) when the server is on HTTPS and the browser allows notifications. The contents are encrypted so that only your device reads them. Notifications of meetings and the waiting room come to the account that made the meeting.

## When the connection drops

After a short network drop the app connects again and goes back into the same meeting (keeping your name and role). See the connection's quality in the status bar and in the bottom panel's **Statistics** (delay, loss, bitrate).

When a meeting grows (to the number set on the server, 5 by default) its video and sound move to the server's media router by themselves: from then on each window sends its video only once, so the line holds however many join. The quality you receive adjusts by itself: someone shown large comes in full quality, someone shown small comes as a small picture, and on a slow line the quality goes down and comes back when the line recovers. The route in Statistics then reads **WebRTC through the server's media router**.

## Phones, tablets and installing as an app

The browser client opens on phones and tablets too. On a narrow screen the side panels start closed and the buttons grow for fingers. When the server is on HTTPS, **Help → Install as an app** (or the browser's "Add to home screen") puts an icon on the home screen and opens it in a window of its own. The installed app still takes the newest screens from the same server.

### The Android and iOS apps

The same program can be built as an Android or iOS app. Its screens are those of the phone's browser. Paste an invitation link into **Join** to enter that meeting; a link of the form `mynetmeeting://server:47800/#meetingcode` opens the app by itself. Build it in the project folder with `cargo xtask android` (needs the Android SDK, NDK and a JDK) or `cargo xtask ios` (needs a Mac with Xcode); when something is missing, the command says what and how to get it. On a phone there is no being controlled, no pressing of slide keys and no tray, and the system may pause a meeting while the app is in the background. For notifications while it is closed, use the page added to the home screen from the phone's browser.

## Shortcuts

| Keys | What they do |
| --- | --- |
| Ctrl+N / Ctrl+O | New meeting / Join |
| Ctrl+D / Ctrl+E | Microphone / Camera |
| Alt+S / Alt+R | Share screen / Record |
| Alt+Y / Alt+H / Alt+U | Raise hand / Chat / People |
| Alt+C / Alt+W | Captions / Whiteboard |
| Space (hold) | Push to talk |
| Ctrl+1 / Ctrl+J / Ctrl+2 | Left / bottom / right panel |
| Ctrl+L | Switch language |
| F11 / F1 | Full screen / User's Guide |
