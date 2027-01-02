# MyOfficeStation

MyOfficeStation manages who may open which door, and when. It connects face, card and PIN terminals and ONVIF cameras, shows what happens at the doors as it happens, and answers questions in everyday words. It runs in a browser and as a desktop program on Windows, macOS and Linux. Server, camera program, web server and desktop program are written in Rust; there is no Node.js anywhere.

![The monitor](doc/images/en/monitor.webp)

**It is made for demonstration and tests.** Read [the limits](#limits) before connecting a real door.

## What it does

- **Doors, live:** state, entries, refusals and alarms the moment they happen; a door opens from the screen.
- **People:** card, PIN and face photo (only with recorded consent), validity dates, departments in as many as 12 levels. Thousands are added, updated and exported at once as CSV or JSON, with a report before anything changes. Faces are registered at the server or at the terminal and travel both ways in one go.
- **Access:** groups say which doors, schedules say when, with up to three spans for each day of the week.
- **Card readers:** `myofficestation-controller` makes doors of readers that speak OSDP, encrypted by its secure channel; Wiegand formats of 26, 34 and 37 bits are understood. Virtual readers let you try it.
- **Terminals:** they connect to the server by the HTTP Push protocol that many face terminals speak. A new terminal has to be approved first; the people registered at the server, wherever that was, are then sent to it. A virtual terminal speaks the same protocol, so everything can be tried without hardware.
- **Finding devices:** cameras and terminals in the network are found and listed; ONVIF cameras are connected from there.
- **Cameras:** connected by ONVIF. A door with a camera keeps a picture of each event.
- **The camera program** has a window of its own and works in one of two modes. As an **IP camera** it turns this computer's webcam into an ONVIF camera. As a **face terminal** it registers faces, recognises them and decides who may enter, by itself or connected to the server like any other terminal.
- **Doors with rules:** open or locked by schedule, open only after the first person came, two ways of showing who one is, two people together; every door locked with one button. Doors can be kept open by hand, for a time, until it is ended, or from a time set beforehand.
- **Floor plans in 3D:** each floor, or all of them, to turn and move; doors, terminals and cameras look much like the real ones, show their state, and are placed, connected, opened and deleted from there. Furniture, windows, gates and devices not bought yet are dragged in from a panel. A drawing of the floor becomes a building: walls, doors and windows are found in it.
- **Guards:** areas watched while nobody should be there; an intrusion raises an alarm, and people with the key end the guard at the door.
- **QR passes** for people and visitors, on the screen or by mail; a visitor's pass checks them in without a desk. Lost cards are blocked and reported when shown.
- **Automatic rules:** when something happens, send a mail, call another system, lock or open doors, begin a guard, raise the fire alarm.
- **Directory:** people come in from Active Directory or another LDAP server and are kept up to date.
- **Zones:** who is inside now, anti-passback, the most people allowed; airlocks where only one door opens; a fire alarm that keeps doors open and lists who has not been seen since; lifts with floors for each group.
- **Visitors:** announced, arrived, gone. Doors open for them only until their time is over.
- **Working time:** shifts, breaks, holidays and leave; late, early, absent, overtime and night hours, per day and in sums.
- **Recordings:** a camera is recorded around events or all the time, played in the program and exported as AVI.
- **Events:** search by time, door, person, department and result; CSV.
- **Chat:** "who was denied at the main door yesterday" gives the answer and a button to the matching view. It works by built-in rules, or with an AI service: a local one, OpenAI or Anthropic.
- **Databases:** SQLite by default; MySQL, MariaDB, PostgreSQL and SQL Server. A standby of any of these kinds follows and takes over when the first one is lost.
- **Genetec Security Center:** events become custom events and camera bookmarks there; people can be sent as cardholders; its door events and alarms are shown here.
- **Encryption:** HTTPS for terminals, the API and the web program, with a certificate made here or your own.
- **Accounts:** administrators and users, with rights chosen view by view if wanted. One of the administrators is the master, who alone manages the others.
- **Logs:** a separate audit log of what administrators did, and the logs of the face terminals, both searched and exported; all logs also go to files at an interval and size you choose.
- **The right button** opens a menu on every item and panel, with what can be done there.
- **Looks:** 20 light and 20 dark themes and one of your own, Korean and English.

## Start

| | |
|---|---|
| Desktop | `run.cmd` or `./run.sh` |
| Browser | `run-web.cmd` or `./run-web.sh`, then open the address it prints |

Sign in with `admin` and the password `admin`; change both in the account menu at the top. Then press **Add examples** on the monitor: people, a virtual terminal with four doors and two weeks of events.

The tutorial video `MyOfficeStation-Tutorial.en.mp4` ([한국어](MyOfficeStation-Tutorial.mp4)) shows all of it in a few minutes.

Read next: the [user's guide](USERSGUIDE.md), the [tutorial](doc/Tutorial.en.md), [how it is built](ARCHITECTURE.md) and the [API](doc/API.md).

## Building and testing

| | Windows | macOS, Linux |
|---|---|---|
| Main program: its installer | `build-main-win.cmd` | `./build-main-mac.sh`, `./build-main-linux.sh` |
| Camera program: its installer | `build-camera-win.cmd` | `./build-camera-mac.sh`, `./build-camera-linux.sh` |
| Both, each with its own installer | `build-win.cmd` | `./build-mac.sh`, `./build-linux.sh` |
| Without installers: web server, server, OSDP controller, camera | `build-web.cmd` | `./build-web.sh` |
| All tests | `test.cmd` | `./test.sh` |
| Back to the sources, both programs; your data stays | `clean.cmd` | `./clean.sh` |

The two installers land in this folder and in `release/`; the programs without an installer only in `release/`. An installer can only be built on the system it is for.

Needed: Rust 1.96 or later; for the desktop program the [system libraries of Tauri 2](https://tauri.app/start/prerequisites/); for installers `cargo install tauri-cli`; for page tests and pictures Edge or Chrome; for the tutorial video (`cargo xtask video`) also ffmpeg.

## Limits

- **The face terminal can be fooled.** It can ask for turns of the head, which stopped a still photo in tests; a film of the person or a good mask may still pass. That needs a camera that sees depth or infrared. Turning a real head was tried with simulated faces only. Without that setting a photo is enough. How well it tells people apart was measured with a handful of pictures. Use it for demonstrations, not to guard a door.
- **The first password is known to everybody.** `admin` / `admin` opens a new station and a new camera program. Change both before other computers can reach them.
- **No real terminal has been connected yet.** Parts of the Push protocol are known only second hand: the order of the parts of the token, the time zone and time values, the door command, event numbers and the face photo command. They are marked `TO CONFIRM` in [words.rs](terminal/src/words.rs). Check them with a real device and its maker's document. 
- **OSDP was tried with virtual readers only**, written from the published standard. A reader on a serial line needs a converter to TCP. Wiegand readers need a controller that sends on the bits.
- **Walls are found in straight, clean drawings.** It was tried with drawings made for the tests, not with plans from architects. Slanted and round walls have to be drawn by hand.
- **The search of the network** was tried with stand-ins, not among many real devices.
- **Terminals talk without encryption unless you turn it on** under Settings › Encryption and at each terminal. Whether a given terminal accepts a certificate made here has to be tried.
- **The standby follows a moment later.** When the first database is lost, the last changes may be missing.
- **Zones need the server.** Terminals ask it before they open. When it cannot be reached they decide by themselves: anti-passback, the number of people, interlocks, locks, guards, two ways and two people are then not enforced. Whether a given real terminal asks at all has to be tried; lifts then take nobody to a floor.
- **The fire alarm link is a convenience**, not a certified fire safety system. Doors behind a terminal that is offline do not open; the program names them.
- **QR passes** are read by the camera program as a face terminal and by virtual terminals. They work until their time is over; a pass that was passed on opens the door for whoever holds it.
- **Mail and directory** were tried with small stand-ins, not with a real mail server or Active Directory.
- **Recordings are pictures**, about three a second, without sound; not H.264 and not carried over to the standby database.
- **Working time is no payroll.** Check the rules against your law and contracts.
- **Tested with stand-ins only:** Genetec (both directions) and the AI services. One real webcam was tried, on Windows.
- **SQL Server** was tested over an unencrypted local connection. Encrypted sign-in over a network is untested. MySQL, MariaDB and PostgreSQL were tested with real servers.
- **Only Windows has been built and tested.** The code and settings for macOS and Linux are there but have not been run.
- **The camera program without a window** is an IP camera only.
- **The programs are not signed.** Windows may warn before the first start.
- **The web program speaks HTTP** unless it is started with `--tls <folder>` or a certificate of your own. Use one of them, or a reverse proxy with HTTPS, when other computers use it.
- **A door must open without this program.** Emergency exits, fire release and locks that open without power are the task of the door's hardware.

## Not made

What other access control systems offer and this one does not. The list is from general knowledge of such systems, not from a comparison with one maker's list of functions.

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

## Parts by others

The two networks that find and compare faces come from the OpenCV model zoo: YuNet (MIT) and SFace (Apache 2.0). Their licences lie beside them in [face/models](face/models/README.md). The tests use public domain pictures of NASA, listed in [test/faces](test/faces/README.md). The floor plans are drawn with three.js (MIT), kept in `frontend/src/three` with its licence.
