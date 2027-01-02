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
| Floor plans | doors, cameras and zones on a picture of the building |
| People | people, cards, PINs, face photos |
| Visitors | expected, arrived, gone |
| Access | which doors, and when |
| Zones | who is inside, interlocks, fire alarm, guards, lifts |
| Terminals | connecting, approving, state |
| Cameras | ONVIF cameras and webcams, recordings |
| Events | searching events |
| Working time | late, early, overtime, leave |
| Automatic | what happens by itself (administrators only) |
| Settings | appearance, accounts, retention, encryption, database, directory, mail, other systems |

The **toolbar** has what every view needs. It shows pictures only; the name appears under the mouse.

| Button | What it does |
|---|---|
| Back, Forward, Refresh | go back to a view, or read it again |
| New | person, visit, access group, schedule, zone, floor plan, automatic rule, virtual terminal, camera |
| Open a door | opens the chosen door from here |
| Keep doors open, schedules | keep doors open, end it, go to the doors by the clock |
| Try to enter | shows a card or face at a virtual terminal |
| Locks and guards | lock and unlock every door, begin and end guards |
| Fire alarm | raise it, drill, end it |
| Ask AI | the panel Ask and find (Ctrl+K) |

The line below holds the tools of the present view. The two blue buttons in the title line fold the menu at the left and the panel Ask and find. Buttons you may not use are not shown.

**The right button:** press it on a door, a terminal, a person, an event or a panel, and what can be done there appears as icons. The name of an icon shows below as the mouse or the arrow keys reach it. What cannot be done now is left out. Fields for text keep their usual menu, with Paste.

![The menu of the right button](images/en/context.webp)

At the right of the toolbar the palette changes the theme and the flag the language. The bar at the bottom shows the state of server, terminals and database.

## Monitor

![Monitor](images/en/monitor.webp)

A click on a number at the top leads to its view. On the card of a door:

- **Open** opens the door for the time set.
- **Look** shows its camera, when the door has one.
- **Lock, Unlock**: nobody comes in through a locked door. The exit button and the fire alarm work as before.
- **Keep it open** holds the door [open](#keeping-doors-open). Meanwhile the button reads **End keeping it open**.
- **Door settings**: name, seconds open, camera and [rules of the door](#rules-of-a-door). With a camera, each event at the door keeps a picture.
- **Silence** appears while there is an alarm.

A click on an event opens its details and picture.

![An event](images/en/event.webp)

### Rules of a door

![Door settings](images/en/door.webp)

- **Stands open:** at these times everybody passes without showing anything. With **Only after the first person came in** the door stays shut on a day when nobody comes.
- **Locked:** at these times nobody comes in, whatever their rights.
- **Showing who one is:** everything chosen, a face and a card for example, has to be shown within 20 seconds.
- **Two people:** the door opens when two people show up within 20 seconds. One of them can be asked to belong to a group.

### Keeping doors open

![Keeping doors open](images/en/hold.webp)

For an event or a move, when doors have to stand open. Begin at the card of a door, in the toolbar, on a floor plan, or under **Access**, **Doors by the clock**.

1. Choose the doors, or **Every door**.
2. Choose how long: 10 minutes to 8 hours, **Until it is ended by hand**, or **At a date and time** to set it beforehand.
3. It ends by itself when the time is over. **End keeping it open** ends it earlier.

Anybody can pass meanwhile. When several rules meet, they count in this order: fire alarm, locked by hand, kept open by hand, the schedule that locks, the schedule that opens. Locking a door ends keeping it open. Doors tied by an interlock cannot be kept open together, and doors whose terminal is away are not opened but named.

## Floor plans

![Floor plans](images/en/plans.webp)

The building in 3D, floor by floor. Doors, terminals, cameras and zones stand in their places, look much like the real ones and show their state. Drag to turn, drag with the right button to move, and use the wheel to come nearer. With several floors, look at one or at **All floors**. Click a door to open or lock it, a camera to see its picture.

### Drag things into place

![Changing the layout](images/en/layout.webp)

Drag from the panel **Things to place** at the left onto the plan. A click puts a thing in the middle of the floor. The layout can be changed from then on; **Save** keeps it.

| Group | What is in it |
|---|---|
| Doors and devices | doors, cameras, terminals and zones that are not on this plan yet |
| Connect new | a new camera, a virtual terminal, a search of the network |
| Planned devices | places for devices you do not have yet. Choose the real one later under **Is really** |
| Building | plain doors, windows, gates, pillars, stairs, fire extinguishers |
| Office and break room | desks, meeting tables, bookshelves, sofas, plants and more |

- Drag things about. What hangs on a wall goes to a wall near by; doors and windows go into it.
- Looks, height, direction and size of the chosen thing are at the top right.
- Keys: the arrows move, R turns, Ctrl+D makes another one, Delete takes it off. Esc gives up while dragging.
- Taking a door or device off the plan does not delete it. To do that, click it and choose **Delete**.

### A building out of a drawing

![A floor out of a drawing](images/en/drawing.webp)

1. Press **Make a new floor of a drawing** and choose a floor plan (JPEG, PNG, WebP, SVG).
2. Enter name, floor and the real width of the picture. If you do not know it, guess.
3. Dark strokes become walls; where a wall is broken, a door or a window goes in. Compare with the drawing, correct and save.
4. If you guessed the width, click a wall and enter its real length. The whole floor is scaled to it.

![The building it makes](images/en/built.webp)

This works with clean drawings that are straight. Slanted and round walls are not found: use **Draw walls**. Where furniture or dimension lines crowd the drawing, walls may be missing or too many. For a floor that is there already, use **Choose a picture** while changing the layout.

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

**From a camera** takes the picture of a connected IP camera as the photo. The server looks at each photo at once and says when there is no face, when it is too dark, or when the face belongs to somebody else already. Saving sends the face to the face terminals.

### Departments

The tree at the left holds the departments as the company has them: `Head office › Technology › Development`, up to 12 levels, with a name for the kind of level (division, team) and a code if wanted. Choosing one shows everybody in it and below it.

- When a department gets another name or place, its people go along.
- When one is deleted, its people and departments move one level up.
- Mark several people and press **Move the marked to a department** to move them together.

### Many people at once

![Importing people](images/en/import.webp)

**Import or update many** takes a CSV file (comma, semicolon or tab) or JSON. **Get a template** shows its shape.

- The column `pin` is needed. Known numbers are changed, new ones added.
- Columns that are not there stay as they are. Write departments as `Head office/Laboratory/Team 1`, or in columns `department1`, `department2`. Missing departments are made.
- First you see how many are new and changed, and why a line cannot be taken. Nothing changes before **Import**.
- **Stop everybody who is not in the file** shuts out all who have left, in one go.

**Export** saves the marked people, those in the list or everybody, as CSV or JSON. JSON can hold the face photos and face numbers too. The file is not encrypted: delete it after use.

**Register many faces** takes photos whose names begin with the number of the person, such as `1001.jpg`.

**Send to terminals** sends data, rights and faces of the marked people, or of everybody, again. The face terminal of the camera program takes all of them in one go. The other way round, **Bring its faces here** in the gear menu under **Terminals** fetches everybody registered at that face terminal.

When a card shows a facility code and a number, such as `123,45678`, use **From the printed numbers**. It makes the number that readers read.

### QR passes

Open a person or a visit and press **QR pass**. Save the code as a picture, or send it by mail, which needs a [mail server](#mail) in the settings.

![A QR pass](images/en/pass.webp)

- The pass of a person is good for 10 minutes up to a day, and opens the doors that person may use.
- The pass of a visitor is good during the visit. Shown in that time it checks the visitor in, without anybody at the desk.
- The camera program as a face terminal and virtual terminals read passes. They have to be connected to the server.
- Whoever has the code can use it: send it to that person only.

### Lost cards

![Lost cards](images/en/lost.webp)

Press **Lost** in the window of the person, or enter the number under **Lost cards**. The card opens nothing any more, and an alarm is raised when somebody shows it. When it is found, free it in the list.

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

### Doors by the clock

![Doors by the clock](images/en/clock.webp)

The tab **Doors by the clock** shows when doors open and lock by themselves. Choose for each door the schedule by which it **stands open** and the one by which it is **locked**; it counts at once. In the bar **Today** green is open, red is locked, and the line is now. Doors can be kept open from here as well.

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

**Guard:** watches doors while nobody should be there.

![A guard](images/en/guard.webp)

1. Choose the doors, and the groups that may end the guard. Terminal inputs with detectors can be added.
2. Press **Guard it**, or choose a schedule. It begins to watch after the **time to leave**.
3. Nobody gets in now. A door forced open or a detector raises the alarm **Intrusion**.
4. Somebody who may end it just shows up at a door: the guard ends and the door opens. **End the guard** does it too.

**Lift:** the door of the terminal in the lift, and its floors. Who may go to which floor is set in the groups under **Access**.

With rules of zones or doors terminals ask the server before they open. When the server is away they decide by themselves: entering twice, interlocks, locks, guards, two ways and two people are not enforced then, and a lift takes nobody to a floor.

## Terminals

![Terminals](images/en/devices.webp)

### Real terminals

Terminals connect to the server (HTTP Push). **How to connect** shows the address and port to enter.

![How to connect](images/en/connect.webp)

1. In the terminal's communication settings open the cloud server (ADMS).
2. Enter the server address and port. Turn the domain name off, and HTTPS on only after turning on [Encryption](#encryption).
3. Soon the terminal appears here as **Waiting**. Compare the serial number with the device, then press **Approve**.
4. Choose who may come in there: everybody registered now, the people of access groups, or later. Their data and faces are sent to the terminal.

If nothing appears, check whether the firewall of the server computer blocks port 8718. An approved terminal that calls from another address has to be approved again.

**Find devices in the network** lists cameras and terminals of the same network. ONVIF cameras are connected right there; for terminals it shows how to connect them. Terminals that only speak a protocol their maker keeps to itself are found but cannot be connected.

### Giving a terminal its people

![Giving a terminal its people](images/en/give.webp)

People are kept at the server. Somebody registered at a face terminal is sent there too, so nobody has to register again when a terminal is added or replaced.

1. Choose **Give it people** in the gear menu of the terminal, or in the menu of the right button.
2. Choose everybody, or access groups.
3. They may now enter at the doors of that terminal. Who was there already stays.

Choosing everybody makes an access group with the name of the terminal; People registered later are not in it by themselves: add them to that group, or send again. What describes a face differs from maker to maker: at a terminal of another maker only people with a photo can enter by face.

The gear menu renames a terminal, lists its commands, sends everything again, restarts or deletes it.

### Virtual terminals

A practice terminal that talks to the server in the same protocol as a real one. **Try to enter** lets you choose a way, a person and a door, and shows what the terminal decided. A card number or the text of a QR code can be typed as well.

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

The slider in the toolbar makes the pictures smaller or larger, from 50% to 300%. The buttons at its sides go by 10%, and a click on the number returns to 100%. The size is kept for the next time.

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

**MyOfficeStation Camera** is installed on its own (`MyOfficeStation-Camera-Setup`). It uses this computer's webcam in one of two ways. Choose in the toolbar.

| Mode | What it does |
|---|---|
| **IP camera** | other programs watch the webcam by ONVIF |
| **Face terminal** | registers faces, recognises who comes and decides whether they may enter |

The two never work at the same time. Switching to the face terminal ends the ONVIF connection.

**Themes:** the palette button in the toolbar changes the theme by itself with each press. The menu beside it shows colour and name of the present theme and opens the 20 light and 20 dark ones. **Settings**, the gear button, holds the language, the themes and the colours of **My own** theme. Everything shows at once; **Cancel** brings back what was there, **Default** what was there after the installation. **About this program**, to its right, shows the version.

![The menu of themes](images/en/camera-themes.webp)

![Settings of the camera program](images/en/camera-settings.webp)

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

In the toolbar, **Send … to the server** sends the people registered here, their face numbers and the logs in one go; **Fetch … from the server** brings all people and faces of the server. Changes travel by themselves as well.

**Logs**

Visits, what administrators did and how the program ran are kept together with the people in an encrypted database on this computer (`terminal.db`). **See and export the logs** in the toolbar searches them and saves CSV. A connected server gets them too. **Log files** sets how often they are written to files, and how large a file may be.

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

## Automatic

![Automatic rules](images/en/rules.webp)

“When this happens, do that.” For administrators only.

![Making a rule](images/en/rule.webp)

1. Under **New rule** choose what sets it off: every alarm, say, or only an intrusion.
2. Narrow it down by doors and a schedule. **Not again for** is the pause when the same happens again at that door.
3. Add what to do: send a mail, tell another system (webhook), lock, unlock or open a door, begin or end a guard, raise the fire alarm.

**What went out** keeps the result of mails and calls. When one fails it is tried up to six times, with growing pauses. For what happened while the server was off, mails and calls still go out, but no door moves.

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

Language and theme: 20 light and 20 dark ones, or whatever the system uses. What you choose shows and is kept at once. **Cancel** brings back what was there when you opened the page, **Default** what was there after the installation. At the right of the toolbar stand the palette that changes the theme by itself, the menu with the present theme, the language, the settings and About this program. The menu of themes in the toolbar and in the camera program works the same way.

**My own** starts from the present theme and lets you set 12 colours. It tells you when text would be hard to read.

![A theme of one's own](images/en/own.webp)

![A dark theme](images/en/dark.webp)

### Accounts

![Accounts](images/en/accounts.webp)

These sign in to the program. People who pass the doors are kept under **People**. There can be several administrators; one of them is the **master administrator**, at first the one made first.

- Only the master adds, changes and deletes other administrators. The others look after user accounts.
- The crown button hands this over to another administrator. Who handed it over stays an administrator.

| Role | May |
|---|---|
| User | see doors, events and cameras |
| User who may manage access | also manage people and access, and open doors |
| User, chosen view by view | what is chosen for each view: hidden, look or change. The chat works only when every view may be seen |
| Administrator | everything |

![Rights view by view](images/en/rights.webp)

![Add an account](images/en/account.webp)

Nobody can change their own role, so there is always an administrator.

### Audit log

![The audit log](images/en/audit.webp)

What administrators and operators did, and when, is kept apart from the events of doors. Failed sign-ins and exports are there too. Search by person, action and day, and export as CSV or JSON. **Face terminals** shows the logs these have sent. Nothing can be changed or deleted in the program; old entries go only when a retention period is set.

### Log files

![Log files](images/en/logfiles.webp)

Turned on, events, the audit log and the logs of face terminals are also written to CSV files. Choose how often (every minute up to every week), how large a file may be, how many to keep, and the folder. A new day or a full file begins a new one. The files are not encrypted: choose a folder that only the right people can read.

### Retention

Old events and pictures are deleted by themselves. The start values are 365 days for events, 30 for pictures and past visits, 14 days or 20 GB for recordings and 365 days for the logs of terminals; the audit log is kept for ever. The time for pictures counts for those taken at doors and for the face photos of people whose time has ended. `0` keeps them for ever.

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

### Directory

![Directory](images/en/directory.webp)

Brings people in from an Active Directory or another LDAP server. The directory is only read.

1. Enter address, user, password and base. Without `ldaps://` or STARTTLS the password travels unencrypted.
2. Give the names of the attributes with number, name, department and card. The number has 1 to 9 digits.
3. **Look first**, then **Bring them in now**. With a number of hours it happens by itself.

Somebody with the same number gets the new name and department, others are added. **Stop people who are gone** applies only to people who came from the directory.

### Mail

![Mail](images/en/mail.webp)

The mail server (SMTP) for automatic rules and QR passes. Save, then try it with **Send a test mail**.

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
- **No real terminal has been tested yet.** Parts of the protocol must be checked with the maker's document and a real device. What is not supported at all is listed under [Not made](#not-made). OSDP was tried with virtual readers only.
- **The fire alarm link is no certified fire safety system.** It is a convenience.
- **Until HTTPS is on, the connection to terminals is not encrypted.** Give them a network of their own.
- **For web use from other computers** start the web program with `--tls`, or put a reverse proxy with HTTPS in front.
- **The face terminal can be fooled.** How well it recognises people was measured with a few pictures only.
- **Face photos and face data are sensitive personal data.** Ask for consent, keep them no longer than needed, and follow the law.

## Not made

Other access control systems may have these functions; this program does not.

| Not made | Why, and what it would take |
|---|---|
| Enrolling fingerprints and palms | Needs an enrolment reader and its maker's SDK; the templates are closed. Events by finger or palm from a terminal are understood |
| Phones as keys (NFC, Bluetooth) | Needs an app for phones and the makers' own specifications |
| Updating the firmware of terminals | Needs the maker's files and specification. The version is shown |
| The encrypted WebSocket protocol of newer terminals | The specification is not public |
| Device protocols that a maker keeps to itself | The specification or SDK of the maker, and a device |
| Writing smart cards | Needs a card writer, and the keys and layout of the cards. Card numbers are used as they are read |
| Designing and printing ID cards | Not begun; possible without special hardware documents |
| Text messages (SMS) | Not begun; needs an SMS service. Mail and webhooks are there |
| An app for phones | Not begun. The page works in the browser of a phone, but is made for larger screens |
| Intercom and calls from the door | Not begun; needs terminals with sound to try it with |
| A second step at sign-in (one-time codes) | Not begun |
| Reports as XLSX or PDF, reports of one's own design | Not begun. Lists are exported as CSV |
| Parking and number plates | Not begun |
| Video with sound, and recording as H.264 | Not begun. Recordings are pictures, about three a second |
