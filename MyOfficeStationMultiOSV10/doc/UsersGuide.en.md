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
| Access | which doors, and when |
| Terminals | connecting, approving, state |
| Cameras | ONVIF cameras and webcams |
| Events | searching events, working days |
| Settings | appearance, accounts, retention, database, other systems |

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

## Access

![Access](images/en/access.webp)

A **group** says which doors may be used, and on which schedule. A person can be in several groups; one that permits is enough.

A **schedule** has up to three spans for each day of the week. On a day without a span nobody enters. The copy button puts a day's spans on every day. A schedule in use cannot be deleted.

![A schedule](images/en/schedule.webp)

## Terminals

![Terminals](images/en/devices.webp)

### Real terminals

Terminals connect to the server (HTTP Push). **How to connect** shows the address and port to enter.

![How to connect](images/en/connect.webp)

1. In the terminal's communication settings open the cloud server (ADMS).
2. Enter the server address and port. Turn HTTPS and the domain name off.
3. Soon the terminal appears here as **Waiting**. Compare the serial number with the device, then approve.

If nothing appears, check whether the firewall of the server computer blocks port 8718. An approved terminal that calls from another address has to be approved again.

The gear menu renames a terminal, lists its commands, sends everything again, restarts or deletes it.

### Virtual terminals

A practice terminal that talks to the server in the same protocol as a real one. **Try to enter** lets you choose a person and a door and shows what the terminal decided.

![Try to enter](images/en/tap.webp)

## Cameras

![Cameras](images/en/cameras.webp)

Cameras are programs or devices of their own, connected by ONVIF.

- **Webcam, desktop program:** press **Use this computer's webcam** in the Cameras view. The camera program starts minimized.
- **Webcam, otherwise:** start the camera program on the computer with the webcam, and enter the address, user name and password of its window under **Add camera**.
- **Other ONVIF cameras:** **Add camera** searches the network, or takes an address.

![Add a camera](images/en/camera.webp)

There is no continuous recording. Only a picture of the moment something happens at a door is kept. A resting webcam needs about 2 seconds to wake, and the picture is that much later.

### The camera program

![The camera program](images/en/camera-window.webp)

**MyOfficeStation Camera** uses this computer's webcam in one of two ways. Choose at the top right.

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

After approval the people and rights of the server count, and it knows everybody whose photo the server has. When the server is away it goes on with the rights it got last, and sends the events later.

**Lock the menu**

Registration and settings are in a menu that the camera's password opens, at first `admin`. Change it with **Change password**, and press **Lock the menu** when you leave. After a new start the menu is locked.

> **A photo may fool it.** It does not check whether a face is alive. Use it for demonstrations and tests, not to guard a real door.

## Events

![Events](images/en/events.webp)

Filter by date, time, result, door, person and department. The filters are part of the address, so a search can be bookmarked. The latest 500 are shown.

**Working days** shows the first and last entry of each person and day and the time between. Only granted entries count. Breaks and wage rules are not calculated.

![Working days](images/en/days.webp)

## Ask and find

![The chat](images/en/chat.webp)

Press **Ask AI** and ask in your own words. With the answer comes a button to the matching view.

- Denied entries at the main door yesterday
- Entries per person after 18 this week
- People of Development
- Entries per door in the last 14 days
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

Old events and pictures are deleted by themselves. The start values are 365 days for events and 30 for pictures. The time for pictures counts for those taken at doors and for the face photos of people whose time has ended. `0` keeps them for ever.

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
4. Tick **Send events to Genetec** and save.

Events that happen while the connection is down are sent later, in order. Events from Genetec do not come here.

### AI service

![AI service](images/en/ai.webp)

Choose an AI on this computer or network (OpenAI-compatible), OpenAI or Anthropic. It is sent the question and the names of doors and departments. People, events and pictures are never sent, but a name typed in a question goes along with it. Services on the internet may cost money.

## Backup

The server's data folder (Windows desktop: `%APPDATA%\com.shkwon.myofficestation\station`) holds `station.db` (the data) and `station.key` (the key), and `station.dat` (the database addresses) if you changed the database.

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
| No camera picture | Is the camera program running? The password? Does another program use the webcam? |
| A face is not recognised | Does light fall on the face from the front? Looking straight ahead? Glasses or mask different from when registered? Otherwise register the face again |
| Somebody is taken for another person | Tick **Compare more strictly** at the face terminal |
| Administrator's password forgotten | Stop the server and start the server program once with `--reset-admin` and its usual `--data` folder. It is `admin` / `admin` again |

## Limits and cautions

- **The way out in an emergency is the task of the door's hardware.** Fire release, opening without power and emergency buttons have to work without this program.
- **No real terminal has been tested yet.** Parts of the protocol must be checked with the maker's document and a real device. New terminals that only speak the maker's encrypted WebSocket protocol are not supported.
- **The connection to terminals is not encrypted.** Give them a network of their own.
- **For web use from other computers** put a reverse proxy with HTTPS in front.
- **A photo may fool the face terminal.** How well it recognises people was measured with a few pictures only.
- **Face photos and face data are sensitive personal data.** Ask for consent, keep them no longer than needed, and follow the law.
- There is no anti-passback, no zones, visitors, lifts, OSDP or Wiegand controllers, and no video recording.
