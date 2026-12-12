# MyNetMeeting Tutorial

A first walk through the program: open a meeting, invite people, try the meeting tools and end the meeting — about ten minutes.

## 1. Connect to a server

You need a meeting server (MyMeetServer). Run `mymeetserver` on the server computer; it listens on port 47800.

- **Desktop app**: on the **Servers** page on the left, press **Search the LAN** or type the address (for example `192.168.0.10:47800`) and add it. The app remembers the certificate fingerprint of a server the first time and warns you if it ever changes.
- **Web browser**: open `https://192.168.0.10:47800/`.

Once connected, the server's name shows in the status bar.

![Start screen](images/en/start.png)

## 2. Open a meeting

1. Press **New meeting** on the toolbar.
2. Type `Weekly sync` as the title and set a passcode if you want one.
3. Press **Start**: the meeting opens and you see your camera.

![New meeting](images/en/new-meeting.png)

## 3. Invite people

Press **Invite** and copy the link to send it. The people you invite open the link in a browser or paste it into **Join** in the app.

![Invite](images/en/invite.png)

When the server has phone dial-in (SIP) on, the invite also shows a `sip:` address. Calling it from a SIP phone joins with sound.

Before they go in, they check their name, microphone and camera.

![Join](images/en/join.png)

## 4. Let people in from the waiting room

With **Host → Waiting room** on, newcomers wait. When they show up under **Waiting room** in the people list, press **Admit**.

![People in the waiting room](images/en/waiting-host.png)

## 5. Talk, show, chat

- Turn the microphone (Ctrl+D) and the camera (Ctrl+E) on and off.
- In **Chat** on the right, say hello to everyone. Change who gets it to write to one person only.

![The meeting](images/en/meeting.png)

- To ask to speak, **raise your hand** (Alt+Y); for a quick answer, send a **reaction**.

![Raised hands and reactions](images/en/hand.png)

## 6. Share your screen

Press **Share screen** (Alt+S) and choose a screen or a window. The others see it large. Press it again to stop. In **Layout**, the **Speaker** view shows the one talking large.

![Speaker view](images/en/speaker.png)

## 7. Polls and Q&A

1. In **Host → New poll**, type `Lunch today?` with three answers and press **Launch**.
2. Votes come in as people answer. After **End**, **Share results** shows them to everyone.

![Polls](images/en/polls.png)

3. In the **Q&A** tab, participants ask and upvote questions. The host answers with **Answer**.

![Q&A](images/en/qa.png)

## 8. Write and draw together

- **Notes** tab: write the agenda together.

![Shared notes](images/en/notes.png)

- **Whiteboard** (Alt+W): draw ideas with shapes and sticky notes. **Open the whiteboard for all** opens it for everyone.

![Whiteboard](images/en/whiteboard.png)

## 9. Split into breakout rooms

1. In the **Rooms** tab, set two rooms named `Planning` and `Engineering`, assigned **Auto**.
2. **Open rooms** moves everyone into their room.
3. **Message all rooms** sends "Five minutes left"; **Close rooms** brings everyone back to the main meeting.

![Breakout rooms](images/en/rooms.png)

## 10. Change what people may do

**Security** locks the meeting or lets only hosts share, chat or draw — right during the meeting.

![Security](images/en/security.png)

## 11. Record and finish

1. **Record** (Alt+R) starts recording; everyone sees the recording badge.
2. Press it again to stop and save the file (the desktop app saves the chat, transcript and notes next to it).
3. To keep it on the server, use **Meeting → Record to the cloud**; download or delete it on the Recordings page.
4. **Meeting → Meeting summary** shows the key points, decisions and action items so far, and posts them to the chat.

![Meeting summary](images/en/summary.png)

5. To show the meeting to people outside it, share the live page link or stream to a service in **Host → Live stream**.
6. **Host → Save attendance** keeps who came and when they joined and left, as CSV.
7. **Leave → End the meeting for all** ends the meeting.

## Learn more

Background blur, noise suppression, push to talk and more are in **Tools → Preferences**. Every feature is described in **Help → User's Guide** (F1).

![Preferences](images/en/preferences.png)
