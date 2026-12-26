# User's guide

This page is enough to start. Everything is explained in the full guide:

| | English | 한국어 |
|---|---|---|
| Tutorial | [doc/Tutorial.en.md](doc/Tutorial.en.md) | [doc/Tutorial.md](doc/Tutorial.md) |
| Full guide | [doc/UsersGuide.en.md](doc/UsersGuide.en.md) | [doc/UsersGuide.md](doc/UsersGuide.md) |

The program shows the same documents under **Help**. The video `MyOfficeStation-Tutorial.en.mp4` (Korean: `MyOfficeStation-Tutorial.mp4`) shows how to use it.

## Starting

The programs without an installer are in the folder `release`.

- **Desktop:** run the installer, for example `MyOfficeStation-Setup-1.0.0.exe`, and open MyOfficeStation. It starts its own server.
- **OSDP readers:** `MyOfficeStation-Controller-1.0.0-win.exe` makes a terminal of them.
- **Browser:** start `MyOfficeStation-Server-1.0.0-win.exe`, then `MyOfficeStation-Web-1.0.0-win.exe`, and open the address the second one prints.
- **Camera:** it has an installer of its own, `MyOfficeStation-Camera-Setup-1.0.0.exe`, or start `MyOfficeStation-Camera-1.0.0-win.exe` without installing. Open MyOfficeStation Camera. Choose **IP camera** to let the station watch the webcam, or **Face terminal** to register and recognise faces.
- **From the sources:** `run` or `run-web` in this folder.

Sign in with the name `admin` and the password `admin`, then change both in the account menu at the top right. **Add examples** on the monitor fills an empty system.

## The first steps

1. **Terminals:** connect one (**How to connect** shows the address and port to enter at the device) and approve it, or add a virtual one.
2. **Access:** make a group: which doors, and when.
3. **People:** add somebody with a card, a PIN or a face photo, and tick the group.
4. **Monitor:** watch what happens. **Floor plans** show the same on a picture of the building. **Ask AI** finds the rest.

## Computers and ports

| Program | Port | Who connects |
|---|---|---|
| Server | 8717, this computer only | the web program, the desktop program |
| Server | 8718 | terminals |
| Web program | 8716, this computer only | browsers |
| Controller for OSDP readers | none | it connects to port 8718 of the server, and to the readers |
| Camera program as an IP camera | 8719 (ONVIF), 8554 (RTSP) | the server; other computers only when allowed in its window |
| Camera program as a face terminal | none | it connects to port 8718 of the server itself |

## Keep safe

The server's data folder holds the database `station.db` and the key `station.key`. Without the key, photos and PINs cannot be read: back up both, and keep the copies apart. The folder `recordings` needs the same key. The same goes for `terminal.dat` and `terminal.key` of the face terminal, in the folder of the camera program.
