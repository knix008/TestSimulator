# MyOfficeStation user's guide

MyOfficeStation manages who may open which door, and when, and shows what happens at the doors as it happens. It is made for demonstration and tests. Read [Limits and cautions](#limits-and-cautions) before connecting a real door.

New here? Follow the tutorial first. With the virtual terminal everything can be tried without hardware.

## Starting

The desktop program starts its server by itself. For the web version start the server program, then the web program, and open the address it prints in a browser.

![The first page](images/en/start.webp)

The first name and password are `admin` / `admin`. Everybody knows them, so change them: **Change my account** in the account menu at the top right. The name can be changed there as well, and a reminder stays until the password is new. You stay signed in for 12 hours. After five wrong passwords in a row the name is blocked for 30 seconds.

| View | What it is for |
|---|---|
| Monitor | the doors and what happens now |
| People | people, cards, PINs, face photos |
| Visitors | expected, arrived, gone |
| Access | which doors, and when |
| Zones | who is inside, interlocks, fire alarm, lifts |
| Terminals | connecting, approving, state |
| Cameras | ONVIF cameras and webcams, recordings |
| Events | searching events |
| Working time | late, early, overtime, leave |
| Settings | appearance, accounts, retention, encryption, database, other systems |

At the top right the palette changes the theme and the flag the language. The bar at the bottom shows the state of server, terminals and database.

## Monitor

![Monitor](images/en/monitor.webp)

A click on a number at the top leads to its view. On the card of a door:

- **Open** opens the door for the time set.
- **Look** shows its camera, when the door has one.
- **Door settings**: name, seconds open, camera. With a camera, each event at the door keeps a picture.
- **Silence** appears while there is an alarm.

A click on an event opens its details and picture.

![An event](images/en/event.webp)

## People

![People](images/en/people.webp)

Press **New person**, or click a line to open somebody.

![A person](images/en/person.webp)

- **Number** is how terminals know a person. It can be used only once.
- **Terminal password** has 4 to 6 digits. Once saved it is never shown again.
- **Face photo** can be added only after ticking that the person consents. Taking the consent back removes the photo.
- **From** and **Until** may stay empty: no limit.
- Somebody without an **access group** can open no door.

Saving sends the change to the terminals that need it. One that is off gets it when it is back.

**Import CSV** takes a file whose first line has the columns `pin` and `name`. Follow the shape of a file made by **Export CSV**. Known numbers are changed, new ones added. You are asked before anything happens.

When a card shows a facility code and a number, such as `123,45678`, use **From the printed numbers**. It makes the number that readers read.

## Visitors

![Visitors](images/en/visitors.webp)

1. **Register a visit**: name, host, time and access group. Without a group they open no door.
2. When they come press **Arrived**. Then they are registered at the terminals, with the card you lend them if there is one.
3. When they go press **Left**. If nobody does, they are removed when their time is over.

![A visit](images/en/visitor.webp)

The phone number is kept encrypted and shown only when the visit is opened. Past visits are deleted after the time set.

## Access

![Access](images/en/access.webp)

A **group** says which doors may be used, and on which schedule. A person can be in several groups; one that permits is enough.

A **schedule** has up to three spans for each day of the week. On a day without a span nobody enters. The copy button puts a day's spans on every day. A schedule in use cannot be deleted.

![A schedule](images/en/schedule.webp)

## Zones

![Zones](images/en/zones.webp)

Rules across several doors. **New zone** asks which kind.

**Area:** choose the doors that lead in and out, and see who is inside now.

- **Stop who enters twice** (anti-passback): whoever has not left cannot enter again. Or choose **Alarm when somebody enters twice**.
- **Forget after:** after this time somebody counts as gone. Needed when there is no door out.
- **At most:** nobody enters above this number.
- For somebody who forgot to show their card on leaving, press **Count as not inside** beside the name.

**Interlock:** only one of the chosen doors opens at a time.

**Fire alarm:** choose the doors kept open, the assembly point and the terminal input the fire panel hangs on.

![A fire alarm](images/en/fire.webp)

1. When the input goes on, or somebody presses **Raise the alarm**, the doors stay open. Doors that could not be reached are named.
2. Everybody who was inside is listed. They are marked as safe at the terminal of the assembly point, or by **Safe**.
3. **End the alarm** puts the doors back.

A **Drill** makes the list without opening doors.

**Lift:** the door of the terminal in the lift, and its floors. Who may go to which floor is set in the groups under **Access**.

With such rules terminals ask the server before they open. When the server is away they decide by themselves: entering twice and the interlock are not stopped then, and a lift takes nobody to a floor.

## Terminals

![Terminals](images/en/devices.webp)

### Real terminals

Terminals connect to the server (HTTP Push). **How to connect** shows the address and port to enter.

![How to connect](images/en/connect.webp)

1. In the terminal's communication settings open the cloud server (ADMS).
2. Enter the server address and port. Turn the domain name off, and HTTPS on only after turning on [Encryption](#encryption).
3. Soon the terminal appears here as **Waiting**. Compare the serial number with the device, then approve.

If nothing appears, check whether the firewall of the server computer blocks port 8718. An approved terminal that calls from another address has to be approved again.

The gear menu renames a terminal, lists its commands, sends everything again, restarts or deletes it.

### Virtual terminals

A practice terminal that talks to the server in the same protocol as a real one. **Try to enter** lets you choose a person and a door and shows what the terminal decided.

![Try to enter](images/en/tap.webp)

**Make it happen** plays a forced door, duress, a fire input and more.

![Make it happen](images/en/happen.webp)

### OSDP card readers

Doors with nothing but a card reader need a controller. Choose **Controller with OSDP card readers** when adding a **Virtual terminal** to try it: the card travels through an encrypted OSDP connection.

![OSDP](images/en/osdp.webp)

For real readers there is `MyOfficeStation-Controller`, a program without a window. It reaches readers by TCP, so one on RS-485 needs a converter.

`MyOfficeStation-Controller --server http://server:8718 --reader 192.168.0.50:4001/0/key`

It then waits for approval under Terminals. The order of `--reader` gives the door numbers.

## Cameras

![Cameras](images/en/cameras.webp)

Cameras are programs or devices of their own, connected by ONVIF.

- **Webcam, desktop program:** install the camera program, then press **Use this computer's webcam** in the Cameras view. The camera program starts minimized.
- **Webcam, otherwise:** start the camera program on the computer with the webcam, and enter the address, user name and password of its window under **Add camera**.
- **Other ONVIF cameras:** **Add camera** searches the network, or takes an address.

![Add a camera](images/en/camera.webp)

When a door has a camera, each of its events keeps a picture. A resting webcam needs about 2 seconds to wake, and the picture is that much later.

### Recordings

Choose for each camera when it records.

- **Around events:** when something happens at a door with this camera, from 5 seconds before until 10 seconds after.
- **All the time.**

Under **Recordings** search by day and camera, play, and **Save as AVI**. An event leads there too, by **Recording**.

![The player](images/en/player.webp)

These are about three pictures a second, without sound. The files are encrypted, and the oldest go when the days or the size set are exceeded. Tell people that they are filmed, and follow the law.

### The camera program

![The camera program](images/en/camera-window.webp)

**MyOfficeStation Camera** is installed on its own (`MyOfficeStation-Camera-Setup`). It uses this computer's webcam in one of two ways. Choose at the top right.

| Mode | What it does |
|---|---|
| **IP camera** | other programs watch the webcam by ONVIF |
| **Face terminal** | registers faces, recognises who comes and decides whether they may enter |

The two never work at the same time. Switching to the face terminal ends the ONVIF connection.

### As an IP camera

- **Webcam:** at first the first one. Without a webcam a test picture can be chosen.
- **ONVIF:** address and password, at first `admin` / `admin`. After changing them here, enter the new ones in the camera's settings at the station too.
- **Let other computers connect:** until this is ticked, only this computer can connect. Change the password first.
- **Connected:** who is looking now. Closing the window asks first while somebody looks.
- **Stop the preview:** when nobody else looks either, the webcam goes off after a moment.

For computers without a screen there is `MyOfficeStation-Camera-Headless`, without a window. `--list` lists the webcams, `--help` the options. It works as an IP camera only.

### As a face terminal

![The face terminal](images/en/face-window.webp)

**Register a face**

1. Press **Register a face** and enter name and number. The next free number is filled in.
2. Make sure the person agrees, and tick the consent.
3. Press **Start** and look at the screen. If the face is too far away or too dark, a hint appears below the picture.

![Registering a face](images/en/face-register.webp)

A face known under another number is not registered twice. In the list the pen registers the face again and the bin deletes it.

**Recognise**

When somebody registered stands before the camera, corners appear around the face and a green greeting below. Red tells why somebody may not enter. **Latest visits** keeps the results.

**Connect to a server**

Without a server everybody registered here is let in. To make it a terminal of the server:

1. Tick **Work as a terminal of a MyOfficeStation server** and enter its address. On the same computer `http://127.0.0.1:8718` is right.
2. In MyOfficeStation open **Terminals**, compare the serial number and approve it.
3. People registered here appear under **People** at the server. They can enter once they have an access group.

If the server uses HTTPS with a certificate it made itself, enter an `https://` address and paste the certificate exported there under **Enter the server’s certificate**.

After approval the people and rights of the server count, and it knows everybody whose photo the server has. When the server is away it goes on with the rights it got last, and sends the events later.

**Lock the menu**

Registration and settings are in a menu that the camera's password opens, at first `admin`. Change it with **Change password**, and press **Lock the menu** when you leave. After a new start the menu is locked.

**Ask for a turn of the head**

With **Ask for a turn of the head** the door opens only after two turns of the head to the side the screen shows, looking ahead after each. A printed photo cannot do that.

> **It can still be fooled** by a film of the person or a good mask. Use it for demonstrations and tests, not to guard a real door.

## Events

![Events](images/en/events.webp)

Filter by date, time, result, door, person and department. The filters are part of the address, so a search can be bookmarked. The latest 500 are shown.

## Working time

![Working time](images/en/days.webp)

Worked out from the entries: the first of a day is the arrival, the last the end of work. Only granted entries count.

- **By day:** fine, late, left early, absent or on leave, with hours worked, overtime, night and holiday hours.
- **Sums** for the time chosen.
- **Add an entry** for one that was forgotten, with a reason. It is marked as corrected and kept in the audit log.
- **Add leave:** annual leave, half days, sick leave, trips.

![Sums](images/en/sums.webp)

**Rules** holds shifts, holidays and leave. A shift has hours for each day, breaks, and what counts as late, early or overtime. An end before the start means the next day. Somebody with another shift gets it under **People**.

![A shift](images/en/shift.webp)

This is no payroll. Check the rules against your law and contracts before using the sums for pay.

## Ask and find

![The chat](images/en/chat.webp)

Press **Ask AI** and ask in your own words. With the answer comes a button to the matching view.

- Denied entries at the main door yesterday
- Entries per person after 18 this week
- People of Development
- Entries per door in the last 14 days
- Who is inside now, who was late this month
- State of the terminals, show the cameras

It only finds: the chat cannot open a door or change anything. The filters below an answer show how the question was understood; check them.

It works by built-in rules without any AI service. For freer questions set up an [AI service](#ai-service).

## Settings

### Appearance

![Appearance](images/en/look.webp)

40 themes, a theme of your own, and the font.

![A dark theme](images/en/dark.webp)

### Accounts

![Accounts](images/en/accounts.webp)

These sign in to the program. People who pass the doors are kept under **People**. An administrator can add any number of accounts and change their names, passwords and roles.

| Role | May |
|---|---|
| User | see doors, events and cameras |
| User who may manage access | also manage people and access, and open doors |
| Administrator | everything |

![Add an account](images/en/account.webp)

Nobody can change their own role, so there is always an administrator.

The **audit log** keeps who changed what, and when.

### Retention

Old events and pictures are deleted by themselves. The start values are 365 days for events, 30 for pictures and past visits, and 14 days or 20 GB for recordings. The time for pictures counts for those taken at doors and for the face photos of people whose time has ended. `0` keeps them for ever.

### Encryption

![Encryption](images/en/security.webp)

Tick **Turn HTTPS on** and save. A certificate for this computer is made, and terminals and other computers can connect encrypted. The same ports go on taking HTTP.

1. **Export the certificate** and make terminals and other computers trust it. If your company has one, enter that instead.
2. Change the terminals to HTTPS one by one and see that they connect.
3. When all are done tick **Refuse unencrypted connections**.

The desktop program on another computer takes the `https://` address and the certificate in the server window of the account menu. The web program serves HTTPS when started with `--tls folder`.

### Database

![Database](images/en/database.webp)

At first one file (SQLite) is used. MySQL, MariaDB, PostgreSQL and SQL Server work too: make an empty database and enter its address. The program makes the tables.

**Standby:** with a standby every change is copied to it, and it takes over by itself when the first database is lost. The copy follows a moment later, so changes just before a failure can be lost. Keep the two on different computers.

**Moving to another database**

1. Enter the new one as **Standby**, save, and start the server again. Close and open the desktop program.
2. Wait until its state is **Ready**.
3. Press **Switch to the standby**.
4. Enter the new one as **Primary** and save.

### Genetec

![Genetec](images/en/genetec.webp)

The connection uses the Web SDK of Genetec Security Center. Genetec needs its Web SDK role and an application ID in its licence.

1. In Genetec's Config Tool make custom events for granted, denied and alarm.
2. Enter address, user, password, application ID and the numbers of the events.
3. **Get the lists from Genetec**, then match our doors with the doors and cameras there.
4. Tick **Work with Genetec** and save.

Events that happen while the connection is down are sent later, in order.

With **Hear events of Genetec**, events of the matched doors and Genetec's alarms are kept here too. Name the kinds by Genetec's EventType.

### AI service

![AI service](images/en/ai.webp)

Choose an AI on this computer or network (OpenAI-compatible), OpenAI or Anthropic. It is sent the question and the names of doors and departments. People, events and pictures are never sent, but a name typed in a question goes along with it. Services on the internet may cost money.

## Backup

The server's data folder (Windows desktop: `%APPDATA%\com.shkwon.myofficestation\station`) holds `station.db` (the data) and `station.key` (the key), and `station.dat` (the database addresses) if you changed the database. The folder `recordings` holds the recordings, `certificate.dat` the certificate.

- Stop the server before copying.
- Without the key, photos and PINs cannot be read. Back it up too, but keep it apart from the data.
- A standby is no backup: what is deleted by mistake is deleted there as well.

## When something is wrong

| What you see | What to check |
|---|---|
| Server not reachable | Is the server program running? Does another program use port 8717? |
| A terminal does not appear | address and port at the terminal, port 8718 in the firewall |
| An approved terminal waits again | its address changed: check the serial number and approve it |
| Somebody cannot enter | the column "What" of the event, the person's dates and groups, the group's schedule, the terminal's commands |
| Somebody cannot come back in | Do they count as inside under **Zones**? Press **Count as not inside** |
| A door does not open from the screen | Is another door of its interlock open? |
| No camera picture | Is the camera program running? The password? Does another program use the webcam? |
| A face is not recognised | Does light fall on the face from the front? Looking straight ahead? Glasses or mask different from when registered? Otherwise register the face again |
| Somebody is taken for another person | Tick **Compare more strictly** at the face terminal |
| Administrator's password forgotten | Stop the server and start the server program once with `--reset-admin` and its usual `--data` folder. It is `admin` / `admin` again |

## Limits and cautions

- **The way out in an emergency is the task of the door's hardware.** Fire release, opening without power and emergency buttons have to work without this program.
- **No real terminal has been tested yet.** Parts of the protocol must be checked with the maker's document and a real device. New terminals that only speak the maker's encrypted WebSocket protocol, and Suprema's own protocol, are not supported: their makers do not publish them. OSDP was tried with virtual readers only.
- **The fire alarm link is no certified fire safety system.** It is a convenience.
- **Until HTTPS is on, the connection to terminals is not encrypted.** Give them a network of their own.
- **For web use from other computers** start the web program with `--tls`, or put a reverse proxy with HTTPS in front.
- **The face terminal can be fooled.** How well it recognises people was measured with a few pictures only.
- **Face photos and face data are sensitive personal data.** Ask for consent, keep them no longer than needed, and follow the law.
