# MyVNCServer User's Guide

MyVNCServer shares this computer's screen over the VNC (RFB) protocol. From another computer, a VNC viewer shows the screen and controls it with its mouse and keyboard. Without a viewer program, a web browser works too.

- **Systems:** Windows 10/11, macOS 11 or later, Linux (X11). A browser can connect and administer from any system.
- **Protocol:** RFB 3.3, 3.7 and 3.8. Any standard VNC viewer can connect.
- **What is included:**
  - The desktop app `MyVNCServer`, with a window and a tray icon.
  - The window-less server `myvncserver`, for servers and remote administration.
  - A browser viewer and a browser admin console.

If this is your first time, follow the [tutorial](Tutorial.en.md) first.

## Contents

1. [Installing and first start](#installing-and-first-start)
2. [The window](#the-window)
3. [The start page](#the-start-page)
4. [The pages](#the-pages)
5. [Connecting with a viewer](#connecting-with-a-viewer)
6. [The browser viewer](#the-browser-viewer)
7. [Connection requests, chat and file transfer](#connection-requests-chat-and-file-transfer)
8. [Security](#security)
9. [Browser admin console and the window-less server](#browser-admin-console-and-the-window-less-server)
10. [Keyboard shortcuts](#keyboard-shortcuts)
11. [Features](#features)
12. [Troubleshooting](#troubleshooting)

## Installing and first start

| System | Installer | Notes |
|---|---|---|
| Windows | `MyVNCServer_<version>_x64-setup.exe` | Installs for the current user; no administrator rights are needed. |
| macOS | `MyVNCServer_<version>_<arch>.dmg` | On first start, allow **Screen Recording** and **Accessibility**; without them the server cannot send the screen or take remote input. |
| Linux | `.deb`, `.rpm`, `.AppImage` | Works in X11 sessions. In a Wayland session only windows shown through XWayland are shared. |

The installers are made from the source folder with `cargo xtask build win` (`build mac` on macOS, `build linux` on Linux). The result is copied to the top of the project folder.

The Windows installer first asks for the installation language, **한국어** (Korean) or **English**. The language chosen there becomes the program's: the first start after installing opens in it. The language can be changed at any time later.

On first start the server begins listening at once. **There is no password yet, so nobody can log in.** First set a VNC password with **Tools › Set the password…**.

By default the window's close button hides the window to the tray, and the server keeps running. To end the program, use **Server › Exit** or Exit in the tray menu.

## The window

![Dashboard](images/en/page-dashboard.png)

- **Title row**, from the left:
  - the icon, name and version
  - the Home, Server, Clients, View, Tools and Help menus
  - the computer's name; a green dot before it means the server is running
  - three panel buttons: navigation, log, details
  - the window buttons: minimize, maximize, close

  Drag an empty part to move the window; double-click it to maximize.
- **Toolbar:**
  - start, stop and restart the server
  - apply or revert the settings
  - the pages used most
  - reverse connection, chat with everyone, disconnect all
  - at the right end: theme, language, preferences, about
- **Navigation panel (left):** the overview (dashboard, clients) and the server settings pages. Folded, it becomes a 40-pixel rail of icons.
- **Centre:** the chosen page. Changed values reach the server only when you press **Apply** at the bottom of a settings page. Until then a ● follows the computer's name in the title row.
- **Details panel (right):** the chosen viewer's address, security, encoding, frame rate, traffic and permissions. With no viewer chosen, it shows a summary of the server. The left and right panels share one width (at least 300 pixels).
- **Log panel (bottom)** has three tabs:
  - **Log:** filter by level, search, copy or clear.
  - **Chat:** every conversation in one place.
  - **Transfers:** the progress of file transfers.
- **Status bar:** whether the server runs, the VNC port, the web port, the number of viewers, the encryption policy, the last notice, the language and a clock.

## The start page

![Start page](images/en/start.png)

**Home** in the title row switches between the start page and the normal window. The top card stays fixed; it has buttons for the user's guide, the tutorial and the dashboard. The cards below can be dragged elsewhere and resized from their corner.

| Card | Shows |
|---|---|
| Server | Whether it runs and for how long, the address to connect to (with a copy button), the identity phrase, start and stop |
| Quick actions | Buttons for the common tasks |
| Connected | The viewers connected now |
| Shared screen | A preview of what viewers see |
| Screen change | The 3D effect used when the page changes |
| Background | The kind of moving background and how often it changes |

**Arrange cards** puts the cards back in their first places. With **Show the start page** off, the dashboard opens directly from the next start.

At start a **Start the tutorial** window opens over the start page. Its **Offer the tutorial at start** check, or the same switch in **Preferences › Start page**, decides whether it opens at the next starts. Leaving the start page closes it; **Help › Start the tutorial** opens it again.

## The pages

### Dashboard

The server's state, the addresses to connect to, a preview of the shared screen and a list of checks. The checks point out what to fix, such as a missing password or no encryption. **Fix** next to an item goes to the setting.

### Clients

![Clients](images/en/page-clients.png)

One row per connected viewer, with its address, user, security type, state, encoding, frames per second and traffic. Three buttons end each row:

- **Make view-only / Allow control:** blocks or allows this viewer's mouse and keyboard.
- **Chat:** opens a chat with this viewer.
- **Disconnect:** ends this viewer's connection.

Pick a row to see its values and permissions in the details panel on the right.

### Connection

![Connection](images/en/page-connection.png)

| Setting | Meaning |
|---|---|
| Listen when the program starts | Takes connections as soon as the program starts. |
| VNC port | The port viewers connect to; 5900 by default. In a viewer, write `address::port` or `address:display` (port 5900 + display). |
| Only this computer | Listens on 127.0.0.1 only. Use it when connections must come through an SSH tunnel. |
| IPv6 as well | Also listens on IPv6 addresses. |
| Listen on address | Listens on one of several networks only. |
| Extra ports (part of the screen) | Each extra port shares only a rectangle of the screen, for example one monitor on its own port. |
| Reverse connection | The server connects to a listening viewer. **Clients › Connect to a listening viewer** opens it too. |
| Repeater ID | The ID used through a repeater. It is sent as `ID:number` on reverse connections. |

![Reverse connection](images/en/popup-reverse.png)

### Security

![Security](images/en/page-security.png)

| Setting | Meaning |
|---|---|
| Login method | **Password** (a full-control password and a view-only password), **User accounts** (names and passwords, with permissions per user) or **No login (anyone)**. |
| This computer without a password (for testing) | On by default. While no password or user account is set, connections from this computer (127.0.0.1) come in without a login, so a viewer on the same computer can try the server right after installing. Other computers need a password. Once a password is set, this computer logs in too. |
| Encryption | **Always encrypt**: only encrypted types are allowed. **Prefer encryption**: encrypted types are offered first. **Prefer no encryption**: unencrypted types are offered first. |
| TLS (VeNCrypt) | The connection wrapped in X.509 TLS. The certificate is made on first start; its fingerprint is shown under the server identity. |
| RSA-AES | Protects the password and the screen with an RSA key exchange and AES. |
| Tight security type | For viewers that use the Tight extensions (file transfer and others). |
| Classic VNC password | The most widely supported type. Only 8 characters count, and the screen is not encrypted. |
| Block repeated failures | Blocks an address for a while after too many failed logins. **Clients › Unblock all** lifts the blocks. |
| Ask the admin password to change settings | Asks for the admin password even for changes made on this computer. |

The **Tools** menu sets the three passwords:

- **Tools › Set the password…**: the password that controls everything
- **Tools › Set the view-only password…**: the password that can only watch
- **Tools › Set the admin password…**: for the browser admin console and protected settings

![Setting the password](images/en/popup-password.png)

The **Server identity** shows:

- a six-word identity phrase
- the TLS certificate's fingerprint
- the RSA key's fingerprint

When a viewer shows one of these values, compare it with the server's. Only when they match can you be sure no other computer is posing as this server.

### Users

![Users](images/en/page-users.png)

The accounts used when the login method is **User accounts**. **Add a user** sets a name and a password; each user has these permissions:

- See the screen
- Keyboard
- Mouse
- Clipboard
- File transfer
- Chat
- Not asked first: skips asking the person at this computer.

To lock an account for a while without deleting it, switch off its row. Logging in with a user name needs a viewer that can send one, for example through VeNCrypt Plain or RSA-AES.

### Access control

![Access control](images/en/page-access.png)

Each address is set to **Allow**, **Ask** or **Refuse**.

- Rules are matched from the top down. The up and down buttons change their order.
- Example patterns:
  - `192.168.0.25`
  - `192.168.0.0/24`
  - `10.0.0.1-10.0.0.50`
  - `fe80::/10`
  - `*`
- **Addresses no rule matches** sets what happens to addresses no rule matches.
- Enter an address in **Tools › Test an address** to see which rule applies.

With **Ask before every connection**, each connection opens a question on this computer.

- When nobody answers within **Time to answer**, **When nobody answers** decides.
- With **Offer "view only"**, the question can also let the viewer in for watching only.

### Sharing

| Setting | Meaning |
|---|---|
| Several viewers | **As the viewer asks** follows each viewer's request. The other choices are **Always share** and **Never share**. |
| A viewer that wants the screen alone | **Disconnect the others** or **Refuse the new viewer**. |
| Most viewers at once | How many viewers can be connected at the same time. |
| Disconnect idle viewers after | Disconnects a viewer that sent no input for this long. |
| When the last viewer leaves | **Nothing**, **Lock the computer** or **Log off**. |
| Notify when a viewer connects | Shows a notice when viewers come and go. |

### Input & clipboard

| Setting | Meaning |
|---|---|
| View only (nobody controls) | Blocks input from all viewers. |
| Keyboard from viewers / Mouse from viewers | Block remote keyboard and mouse separately. |
| Send key positions | Sends key positions (scan codes) instead of characters; better for games and different keyboard layouts. |
| Pause remote input while the local user types | When the person at this computer types, remote input waits for the quiet time. |
| Block local keyboard and mouse | Blocks this computer's input while viewers are connected (Windows). |
| Clipboard | Text copying from this computer to viewers, and from viewers to this computer, each on or off. |

### Display

![Display](images/en/page-display.png)

| Setting | Meaning |
|---|---|
| Screen | All monitors as one screen, or one monitor. |
| Picture source | **This computer's screen** by default. **Test picture** tests connections on a server without a screen. |
| Desktop name | The name shown in the viewer's title. |
| Share only a rectangle | Sends only a rectangle (left, top, width, height). |
| Look for changes every / Most frames per second | How often the screen is checked, and a limit on the update rate. |
| Send the pointer shape | Sends the pointer's shape separately when the viewer supports it; otherwise the pointer is drawn into the picture. |
| Hide the wallpaper while viewers are connected | Less to send (Windows). |

### Encodings

Of the encodings both sides know, the one highest in the list is used first. Unticked encodings are never used.

| Encoding | Good for |
|---|---|
| Tight | JPEG for photos, zlib for the rest; the best choice over the internet. |
| ZRLE / TRLE | Lossless; screens with much text and many icons. |
| Hextile, Zlib, RRE, CoRRE | Older viewers. |
| CopyRect | Reuses what was already sent when windows move or scroll. |
| Raw | No compression; for use on the same computer. |

When a viewer asks for no quality or compression level, **Default JPEG quality** and **Default compression level** are used.

### Files & chat

- With **File transfer** on, viewers that support Tight file transfer can upload and download files.
  - **Viewers may upload** and **Viewers may download** are set separately.
  - With a **Folder viewers see**, viewers cannot leave that folder.
- **Text chat** lets the server and the viewers talk in writing.

### Web

![Web](images/en/page-web.png)

| Setting | Meaning |
|---|---|
| Web port / Web port number | The port for browsers (5800 by default). |
| Browser viewer | Watch the screen in a browser at `http://address:5800/`. |
| Browser admin console | Manage the server at `http://address:5800/admin/`, in the same window as this one. It needs the admin password. |
| HTTPS on the same port | Also takes `https://` on the same port (with the server's certificate). |

### Logging

Sets the log level (Errors, Warnings, Information, Details) and writing the log to a file. Without a file name the log goes to `myvncserver.log` in the settings folder.

### Start-up

![Start-up](images/en/page-startup.png)

| Setting | Meaning |
|---|---|
| Start when I log in | Starts in the tray, without a window, when you log in. |
| Listen when the program starts | Takes connections as soon as it starts. |
| Close to the tray | The close button hides the window to the tray. |
| Service mode | Installs, starts, stops and removes the Windows service, and sends this window's settings to it. See below. |
| Without a window | Shows example commands for the window-less server. |

#### Service mode (Windows)

Installed as a service, the server works like this:

- It starts with the computer, before anyone signs in.
- It also shows, and lets you use, the sign-in screen, the lock screen and administrator prompts (UAC).
- **Ctrl+Alt+Del** from a viewer opens the real security screen.
- When users switch or sign out, it follows the session that owns the screen.

| Button | Does |
|---|---|
| Install | Copies the program to `Program Files\MyVNCServer Service`, registers it as a service and starts it. The first time, it also copies the current settings and the server identity (the catchphrase) to the service folder. |
| Start / Stop | Starts or stops the service. |
| Copy settings | Gives the service this window's current settings and restarts it. |
| Remove | Stops the service and removes its registration and its copy. |

- Windows asks for administrator rights for each button.
- The service keeps its settings in `%ProgramData%\MyVNCServer`, which only administrators and the system can change.
- While the service runs, this window does not start a second server, so the two do not compete for the same port.
- The command line does the same: `myvncserver service install | uninstall | start | stop | copy-settings | status`
- The service turns on the `SoftwareSASGeneration` policy so that it can send Ctrl+Alt+Del. It does so only when the policy is not set, and takes it back out when it is removed.

On Linux, start the window-less server with `packaging/linux/myvncserver.service` (systemd); on macOS, with `packaging/macos/com.shkwon.myvncserver.plist` (launchd).

## Connecting with a viewer

1. Read the **Addresses to connect to** on the dashboard or the start page, for example `192.168.0.25:5900`.
2. Enter it in a VNC viewer on the other computer. Depending on the viewer, write `192.168.0.25::5900` or `192.168.0.25:0`.
3. Enter the password. With the view-only password you can only watch.

To connect across the internet, the router must forward port 5900 to this computer. Then **Encryption** set to **Always encrypt** is the safe choice. If the router cannot be changed, use a **Reverse connection**: the viewer listens and the server connects to it.

## The browser viewer

![Browser viewer password](images/en/viewer-password.png)

Open **Tools › Open the web viewer** or `http://address:5800/` in a browser; it asks for the password. When the server signs in user accounts, it asks for the user name too.

The browser viewer knows these sign-ins:

- **RSA-AES** (128 and 256 bits): with the VNC password or a user account. The viewer encrypts the whole session itself, so this works on a plain `http://` page too.
- **Tight:** the VNC password, plus file transfer.
- **The VNC password** and **no login**.

![Browser viewer start screen](images/en/viewer-start.png)

The start screen appears after a disconnect, or when the address ends in `?autoconnect=0`.

- **Encrypt the connection (RSA-AES)** is on by default for `http://` pages, and the viewer remembers your choice.
- File transfer needs Tight security, so turn this option off when you want to send files.
- On `https://` pages the connection is already encrypted, so the option is not shown.
- The status bar shows the security in use, with a lock when the session is encrypted.

![Browser viewer](images/en/viewer.png)

| Tool | Does |
|---|---|
| Ctrl+Alt+Del | Sends Ctrl+Alt+Del to the remote computer. |
| Send keys | Sends keys the browser keeps for itself: the Windows key, Esc, Tab, Alt+Tab. |
| Quality | Low, Medium, High, Best |
| Fit to window / Actual size | Fits the screen to the window, or shows it at its own size. |
| Full screen | Turns the browser full screen. |
| View only | This viewer sends no input. |
| Clipboard | Shows the remote clipboard's text and sends it back after editing. Text in any language (UTF-8) goes both ways when the server allows the extended clipboard. |
| Chat | Chats with the server. |
| Files | Opens the files panel (Tight connections only). |
| Disconnect | Ends the connection. |

![Browser viewer files panel](images/en/viewer-files.png)

The files panel shows the remote computer's folders. When **Folder viewers see** is set on the **Files & chat** page, the panel shows only that folder.

- **Open a folder:** click its name. Use **Up one folder** to go back.
- **Upload:** use the **Upload files** button, or drop files on the panel.
- **Download:** use a file's **Download** button, or double-click the file.
- **Other actions:** **New folder**, **Rename** and **Delete** do what they say.

A bar at the bottom of the panel shows each transfer's progress. The server's **Viewers may upload** and **Viewers may download** settings apply.

## Connection requests, chat and file transfer

![Connection request](images/en/popup-query.png)

With **Ask before every connection** on, or an access rule set to **Ask**, this window appears for every connection. The answers are **Reject**, **View only** and **Accept**. When time runs out, the default answer is used.

![Chat](images/en/popup-chat.png)

There are two ways to open a chat:

- **Clients › Chat with everyone** writes to every viewer.
- The chat button on a client's row talks with that viewer only.

Received lines also collect in the Chat tab of the log panel. On the viewer's side it looks like this:

![Chat on the viewer](images/en/viewer-chat.png)

## Security

| Security type | Screen encrypted | Login | Use |
|---|---|---|---|
| VeNCrypt (X509Vnc, X509Plain) | Yes | VNC password or user account | ✔ internet |
| RSA-AES | Yes | VNC password or user account | ✔ internet |
| Tight | No | VNC password | local network |
| VNC password | No | VNC password (8 characters) | local network |
| None | No | none | testing |

Some recommendations:

- When open to the internet, set **Encryption** to **Always encrypt**.
- Use access rules to allow only known addresses.
- Keep **Block repeated failures** on.
- If you use the admin console, make the admin password different from the VNC password.

## Browser admin console and the window-less server

To manage this server from another computer, do two things:

1. Set an admin password with **Tools › Set the admin password…**.
2. Turn on **Browser admin console** on the **Web** page.

Then open `http://address:5800/admin/` and log in with the admin password. It is the same window as the desktop app, with every page and setting.

For a server without a monitor, or a service that runs before anyone logs in, use the window-less server `myvncserver`:

```
myvncserver --password PASSWORD --admin-password ADMINPW --web-admin
myvncserver --display 1 --port 5901
myvncserver control status --admin-password ADMINPW
myvncserver control reverse 203.0.113.10:5500
```

| Option | Meaning |
|---|---|
| `--config FILE` | The settings file; by default the user's configuration folder. |
| `--port N`, `--http-port N` | The VNC port and the web port |
| `--password`, `--view-password`, `--admin-password` | Save the passwords |
| `--web-admin` | Turn on the browser admin console (saved) |
| `--display all\|N` | All displays, or display N |
| `--test-pattern` | A test picture instead of the screen |
| `--loopback`, `--no-http` | Only this computer / no web port |
| `--open`, `--verbose` | Open the browser / also print the log to the terminal |
| `control status\|stop\|disconnect-all\|reverse HOST[:PORT]` | Commands for a running server |

The desktop app and the window-less server use the same settings file. Do not run both on the same ports at once.

## Keyboard shortcuts

| Key | Does |
|---|---|
| F5 | Start the server |
| Shift+F5 | Stop the server |
| Ctrl+Shift+F5 | Restart the server |
| Ctrl+S | Apply the settings |
| Ctrl+Z | Revert the settings |
| Ctrl+R | Connect to a listening viewer |
| Ctrl+1 / Ctrl+J / Ctrl+2 | Navigation / log / details panel |
| Ctrl+L | Switch the language |
| Ctrl+, | Preferences |
| F1 | User's guide |
| Alt+1 … Alt+9 | The pages from Dashboard to Display |
| Esc | Close a popup or menu |

## Features

- **Protocol:** RFB 3.3 / 3.7 / 3.8, shared and exclusive sessions, reverse connections, repeater IDs
- **Security types:** None, VNC, Tight, VeNCrypt (X509None, X509Vnc, X509Plain, Plain), RSA-AES (128 and 256 bit, fully encrypted or login only)
- **Encodings:** Raw, CopyRect, RRE, CoRRE, Hextile, ZlibHex, Zlib, Tight (JPEG, palette, gradient), ZRLE, TRLE
- **Pseudo-encodings:**
  - quality (JPEG) and compression levels
  - cursor shape (Cursor, XCursor) and cursor position
  - desktop size, extended desktop size, desktop name
  - LastRect, Fence, continuous updates
  - extended clipboard, QEMU key events
- **Features:**
  - several monitors and part of the screen, extra ports
  - view-only, per-user permissions, access rules, connection requests, blocking repeated failures
  - clipboard (with the UTF-8 extension), Tight file transfer, text chat
  - lock or log off when the last viewer leaves, hiding the wallpaper, blocking local input
  - browser viewer (WebSocket; RSA-AES encryption, user-account login, UTF-8 clipboard, file transfer), browser admin console, HTTPS
  - start at login, tray icon, Windows service mode (sign-in screen, UAC, Ctrl+Alt+Del)

## Troubleshooting

| Problem | What to check |
|---|---|
| The viewer cannot connect | Is the server running (green dot in the title row)? Does the firewall allow port 5900? Is **Only this computer** off? |
| The password is refused | The address may be blocked after repeated failures. See the log and use **Clients › Unblock all**. |
| "No matching security type" | The viewer's security types are turned off. On the **Security** page, turn on **Classic VNC password** or set **Encryption** to **Prefer encryption**. |
| The screen is black | On macOS check the Screen Recording permission; on Linux check that the session is X11. Capture errors are written to the log. |
| Remote input does nothing | Check view-only, the user's permissions and, on macOS, Accessibility. On Windows, windows run as administrator accept input only from a server with the same rights. |
| The browser viewer cannot log in | The browser viewer signs in with RSA-AES, Tight, the VNC password or no login. VeNCrypt is for installed viewers only: allow RSA-AES on the **Security** page. |
| The browser viewer has no files panel | File transfer needs Tight security. Turn off **Encrypt the connection** on the viewer's start screen, and check that file transfer is on and allowed for the user. |
