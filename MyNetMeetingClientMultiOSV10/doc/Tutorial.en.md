# MyNetMeetingClient Tutorial

A first walk through the program: open a meeting, invite people, try the meeting tools and end the meeting — about ten minutes.

## 1. Connect to a server

You need a meeting server (MyNetMeetingServer). Run `mymeetserver` on the server computer; it listens on port 47800.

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

While sharing, press **A part** on the bar at the top to draw a box around what the others should see, and **Me on top** to lay your camera over the material. Play a video with its sound through **Tools → Share a video file**. With **Let someone turn the slides** another person turns them for you.

![Me over the material](images/en/share-face.png)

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

To go on with the board in the next meeting, open **Keep · open** on the whiteboard, type a name and press **Keep**. In the next meeting, **Open** in the same window brings it back.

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

## 12. Bigger meetings, safer meetings

1. With people of other languages, set interpreters and languages in **Host → Interpretation**; participants pick what to hear with the **Interpretation** button.
2. **Host → Immersive view** seats everyone in one room, such as a classroom or a lounge.
3. Someone who can only take a phone call: **Host → Call a phone** rings them into the meeting.
4. For a sensitive meeting, turn on **End-to-end encryption** when making it, and read the security code under **E2EE** on the meeting bar aloud to compare.
5. For an event with many outside guests, turn on **Registration** when scheduling, so only approved people come in. Put the **Calendar sync** address from the Schedule page into your calendar and the meetings follow there.

## 13. A survey after the meeting

1. During the meeting open **Host → Set up a survey**, write the questions and save.
2. People get the survey when they leave.
3. Open **Survey results** at the recent meeting on the start page to read the answers and save them as CSV.

![Survey results](images/en/survey-results.png)

## 14. A safer account, and news at once

1. In **Meeting → Two-step sign-in** scan the QR code with the authenticator app on your phone and write the 6-digit code. Keep the recovery codes somewhere safe.
2. In a browser, turn **Tools → Notifications** on to hear of team chat messages and meetings beginning even with the page closed.

## 15. Work together without a meeting

1. In **View → Documents** press **New document** and write. In **Share**, give the people you work with **Can edit**, and you write at the same time. In a meeting, press **Share with this meeting**.
2. In **View → Clips** choose **Screen + camera** and press **Start recording**. When you have finished, press **Stop**, then **Put it on the server**.
3. On the clip, **Post to chat** puts its link into a conversation. Viewers comment on moments of the film.

![A document written together](images/en/docs.png)

## Learn more

Background blur, avatars, noise suppression, push to talk and more are in **Tools → Preferences**. Every feature is described in **Help → User's Guide** (F1).

![Preferences](images/en/preferences.png)
