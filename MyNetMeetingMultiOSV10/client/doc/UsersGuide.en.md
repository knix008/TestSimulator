# MyNetMeeting User's Guide

MyNetMeeting connects to a meeting server (MyMeetServer) and lets several people meet with video and sound. The desktop app and a web browser show the same screens. Video and sound travel between the participants encrypted end to end (DTLS-SRTP); the server only passes the signals on.

![Start screen](images/en/start.png)

## The window

| Part | What it holds |
| --- | --- |
| Menus and toolbar | Home, Meeting, View, Host, Tools, Help, and the buttons used most. They are never cut off, however narrow the window. |
| Left panel | Pages (Home, Meeting, Schedule, Recordings, Servers) and the people in the meeting. Folds and unfolds |
| Middle | The meeting (video tiles) and the control bar under it |
| Right panel | Chat, Polls, Q&A, Breakout rooms, Shared notes, Info |
| Bottom panel | Log, Transcript (captions), File transfers, Connection statistics |
| Status bar | Connection, meeting code, people, microphone, connection quality |

Each panel can be hidden (Ctrl+1, Ctrl+J, Ctrl+2) or resized by dragging its edge. **View → Fold all / Unfold all / Arrange panels** (Ctrl+Shift+A) tidies them at once. Each group inside a panel folds when you click its title.

## Connecting to a server

In the desktop app, add the server's address (for example `192.168.0.10:47800`) on the **Servers** page; **Search the LAN** finds the ones on your network. On the first connection the app remembers the fingerprint of the server's certificate and from then on checks it is the same server. If the fingerprint changes, a warning comes up and the app connects only after **Trust the new certificate** (the server's info shows its fingerprint).

In a web browser, open the server's address (`https://server:47800/`) and this same screen appears.

## Starting a meeting

Press **New meeting** (Ctrl+N), give a title and, if you like, a passcode. Settings such as the waiting room, mute on entry and join before host are set here too.

![New meeting](images/en/new-meeting.png)

The meeting gets a code (like `123-4567-890`). **Invite** (Ctrl+I) copies the link or an invitation text, and the desktop app saves a calendar file (.ics).

![Invite](images/en/invite.png)

## Joining a meeting

In **Join** (Ctrl+O), paste the meeting code or the invitation link. With a code typed in, the meeting's title and whether it is running show at once. Before you go in, the camera preview lets you turn the microphone and the camera on or off.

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

### Layouts and views

- **Gallery**: everyone the same size. Choose how many fit on a page (4, 9, 16, 25, 49) and turn the pages.
- **Speaker**: the one talking (or the one pinned) large.
- **Sidebar / Focus**: a large picture with a strip beside it, or one person only.
- **Pin**: from a tile's menu (…), on your own screen. **Spotlight** is the host pinning someone for everyone.
- **Hide self view**, **mirror my video**, **full screen** (F11), **picture in picture**, and in the desktop app the **mini window**.

![Speaker view](images/en/speaker.png)

## Chat

Choose who gets the message: **everyone**, **the hosts only**, or one person. You can send files and emoji and reply to a message. Hosts can delete messages and decide who may chat (everyone, to the hosts only, nobody), whether private chat is on and whether files may be sent. **Meeting → Save chat** keeps it as a text file.

## Raised hands and reactions

![Raised hands and reactions](images/en/hand.png)

A raised hand tells the host and moves you up the people list. The host can **lower all hands**. A reaction shows on your tile for a few seconds.

## Polls

The host makes a poll and starts it at once or keeps it as a draft. A poll may allow several answers, be anonymous, or be a quiz with the right answer marked. After it closes, the host shares the results with everyone, runs it again or deletes it.

![Polls](images/en/polls.png)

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

## Captions and the transcript

**Caption my speech** turns on speech recognition (the browser's speech service is needed). Choose Korean, English, Japanese, Chinese, Spanish, French or German. Where speech cannot be recognised, the host can name a **captioner** who types the captions. Every caption stays in the **Transcript** of the bottom panel and can be saved.

Choose a language in **Translate captions** (Preferences → Meeting) and other people's captions get a translated line beneath them. When the server has an AI service, the server translates; otherwise the browser does, if it can translate.

## Meeting summary

**Meeting → Meeting summary** sums up the transcript, chat, Q&A, polls and shared notes so far. With an AI service on the server the AI writes it; otherwise the server's built-in summary shows the key points, decisions, action items, questions, poll results and who spoke. Copy it, save it as Markdown, **Post to chat** or **Regenerate**. When the meeting ends, the built-in summary is also kept in the server's meeting history.

![Meeting summary](images/en/summary.png)

## Recording

**Record** records the meeting's picture and sound on your computer. The desktop app saves it in the recordings folder and puts the chat, the transcript and the shared notes next to it; a browser downloads the file. While anyone records, everyone sees the recording badge.

A participant needs the host's permission to record: pressing Record asks the host, and once allowed, the recording starts by itself. The host can stop anyone's recording.

**Record to the cloud** records on the meeting server. When you stop, or the meeting ends, the server keeps a WebM file together with the meeting's chat, transcript and summary as text. Under **Cloud recordings** on the Recordings page you can download, copy the link to and delete the recordings of meetings you hosted. The server removes recordings older than its limit (30 days by default) or over its space (20 GB by default).

## Live streaming

**Host → Live stream** has two parts:

- **Live page**: the server makes a watch link. Anyone with it can watch the meeting in a browser (without taking part).
- **Streaming service (RTMP)**: enter the `rtmp://` or `rtmps://` address and the stream key the service gives you and press **Go live**. The server sends H.264 video and Opus sound. The state (connecting, live, error) shows in the popup and the meeting bar.

While live, everyone sees the **Live** badge. Keep the window that streams open.

![Live stream](images/en/live.png)

## Joining by phone

When SIP is on at the server (UDP 5060 by default), people join from a SIP phone, a softphone, or a phone line through a SIP trunk. The **Invite** popup and the invitation show the address `sip:meetingID*passcode@server`. Without a meeting ID in the address, the tones ask for the meeting ID and `#`, then the passcode and `#`.

A caller shows in the people list with a phone mark; the host mutes or removes callers like anyone else. On the phone, `*6` mutes and unmutes and `*9` raises and lowers the hand. One window of the meeting (a host's first) is the **phone bridge**: it plays the callers into the meeting and sends the meeting to the callers.

## Remote control

Ask the one sharing a screen for **remote control**; when they allow it, you work their screen with your mouse and keyboard. They can take it back at any time. The one controlled must use the desktop app.

## Host tools

![Managing people](images/en/waiting-host.png)

From a person's menu (…) in the people list:

- Mute, ask to unmute, stop video, ask to start video, stop sharing
- Rename, make co-host, make host, make viewer
- Spotlight, allow recording, put in the waiting room, remove
- Waiting room: Admit, turn away, admit all

The **Host** menu has lock meeting, waiting room, mute all, lower all hands, new poll, breakout rooms and **Save attendance** (who came, when they joined and left, as CSV).

The **Security** window changes permissions during the meeting: lock, waiting room, unmute and start video by themselves, rename, reactions, ask to record, screen sharing (everyone or hosts, several at once), annotation, whiteboard, chat, private chat, files, shared notes, Q&A, anonymous questions, captions.

![Security](images/en/security.png)

## Scheduled meetings

**Schedule** (Ctrl+Shift+S) sets the date, time, length and repeat (daily, weekly, monthly, always open). Scheduled meetings show on the Schedule page and the start screen. The one who scheduled it comes in with the host key and is the host.

## Preferences

**Tools → Preferences** (Ctrl+,)

- **General**: language, name, font size, status bar clock, confirm leaving, close to tray
- **Audio**: microphone and speaker with tests, noise suppression (off, low, high), echo cancellation, automatic gain, microphone volume, push to talk
- **Video**: camera, quality (360p, 720p, 1080p), mirror, light adjustment, touch up my appearance, video filters, background blur, dim or picture
- **Meeting**: microphone and camera on joining, layout, people per page, hide self view and people without video, captions and their language, caption translation, Enter sends, screen sharing quality and sound, notification sounds
- **Appearance, Start screen, Effects**: themes, the start screen's cards, window effects

![Preferences](images/en/preferences.png)

## When the connection drops

After a short network drop the app connects again and goes back into the same meeting (keeping your name and role). See the connection's quality in the status bar and in the bottom panel's **Statistics** (delay, loss, bitrate).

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
