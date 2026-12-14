# MyVNCClient user's guide

MyVNCClient is a viewer that shows and controls other computers' screens over the RFB (VNC) protocol. It runs as a desktop program on Windows, macOS and Linux, and as a web edition in a browser. If this is your first time, start with the [tutorial](Tutorial.en.md).

The Windows installer first asks for the installation language, **한국어** (Korean) or **English**. The language chosen there becomes the program's: the first start after installing opens in it. The language can be changed at any time later.

## Contents

1. The window
2. Connecting
3. The address book
4. Viewing and controlling the screen
5. Session features (keys, clipboard, files, chat, screenshots, video)
6. Connection options
7. Security and known servers
8. Listening mode and repeaters
9. Preferences
10. The web edition
11. Keyboard shortcuts
12. Troubleshooting

## 1. The window

![A connected screen](images/en/session.png)

| Part | What it does |
|---|---|
| Title row | The program's name, the menus (**Home**, **Connection**, **View**, **Session**, **Tools**, **Help**), the current screen's state, the window buttons |
| Toolbar | New connection, the address box, disconnect (red ■, only while connected), sizing, view only, special keys, clipboard, files, chat, screenshot, start recording ● and stop recording ■, listening, theme, language, settings |
| Left panel | The address book (search, groups, favourites, list or pictures) and the listening box |
| Middle | Screen tabs and the remote screen. While connecting it shows the steps; after a drop, the reason and a button to connect again |
| Right panel | The current screen's details: address, size, security, encoding, updates per second, data received and sent. Also the view options, what the server offers and the common commands. With no screen, the selected address book entry |
| Bottom panel | **Log** (filter by level, search, copy), **Chat**, **Transfers** (progress, stop) |
| Status bar | The current screen, size, scale, encoding, updates per second, security, open screens, language, clock |

Drag the borders between the panels to resize them. **View › Address book panel**, **View › Log panel**, **View › Details panel** and **View › Status bar** turn them on and off.

### The start page

![The start page](images/en/start.png)

The start page's cards can be dragged and resized (**Arrange cards** puts them back). The screen-change effect and the moving background are picked here too. Turn **Show the start page** off to go without it.

At start a **Start the tutorial** window opens over the start page. Its **Offer the tutorial at start** check, or the same switch in **Preferences › Start page**, decides whether it opens at the next starts. Leaving the start page closes it; **Help › Start the tutorial** opens it again.

With no screen open, the middle shows the address box and the computers you connected to last.

![No screen open](images/en/empty.png)

## 2. Connecting

- **The address box**: type in the toolbar's address box and press Enter (Ctrl+K jumps there). Recent addresses drop down below it. When the address is in the address book, its entry's options and password are used.
- **New connection**: **Connection › New connection…** (Ctrl+N) sets the address and every option, then saves or connects. The address starts as this computer (`127.0.0.1`), so a server started on the same computer can be tried at once. Pressing Enter in an empty address box opens this window too.
- **The address book**: double-click an entry or press its ▶ button. Its right-click menu also offers **Connect, view only**.
- **Connection files**: double-click a `.vnc` file or drop it on the window. **Connection › Import connection files…** adds files to the address book.
- **Command line**: `MyVNCClient office-pc:1` or `MyVNCClient file.vnc`. If the program is already running, the running window opens it. `--listen` starts listening right away.

Writing addresses:

| Written as | Means |
|---|---|
| `host` | port 5900 |
| `host:N` (N < 100) | display N = port 5900+N |
| `host:N` (N ≥ 100) or `host::N` | port N |
| `[IPv6]`, `[IPv6]:N`, `[IPv6]::N` | an IPv6 address |
| `vnc://host:N` | the same as above |

A connection goes through connecting → securing → authenticating. The card in the middle shows the current step; **Cancel** stops it. A server waits only so long for the answer to a password or identity question. If it hangs up meanwhile, the viewer connects once more right after you answer.

## 3. The address book

![The address book as pictures](images/en/book-tiles.png)

- **Search**: names, addresses, groups and notes.
- **List / Pictures**: one line each, or the last screen as a picture.
- **Sort**: name, last connected, group.
- **Favourites** (★) gather in the top group.
- An entry's menu (☰ or right-click): connect, connect view only, edit, duplicate, copy the address, export as a connection file (with or without the password), remove.
- The selected entry's address, group, connection count, last connection, whether a password is saved, its notes and its picture show in the right panel.

The address book is kept in `MyVNCClient/address-book.json` in your settings folder. Saved passwords are obscured the way VNC passwords are. On a shared computer, turn **Remember the password** off.

## 4. Viewing and controlling the screen

| Feature | How |
|---|---|
| Fit to window / 1:1 / zoom | The right panel, the **View** menu, Ctrl+0 / Ctrl+1 / Ctrl+= / Ctrl+- |
| Smooth scaling | A scaled screen looks smooth (off: crisp pixels) |
| Full screen | F11 or Ctrl+Alt+Shift+F. The bar at the top edge has the commands |
| Resize the remote screen | When the server supports it, in fit mode, asks the server to make its screen the size of this window |
| View only | No keyboard, mouse or clipboard goes to the server |
| Pointer | The server's pointer shape is drawn here, so it moves without delay. The pointer drawn when there is no shape (a small dot, arrow, crosshair, none) is a connection option |
| Wheel | Up, down, left and right scrolling go across |
| Refresh the screen | F5: the whole screen is sent again |
| Screen tabs | **<** and **>** at the right of the tab row, or Ctrl+Tab / Ctrl+Shift+Tab, move between them; **+** opens a new connection. A tab's red ■ disconnects it; the × of a closed tab closes the tab. A tab's menu (▾) or F8 opens the session menu |

The keyboard: while the remote screen has the keyboard, nearly every key goes to the remote computer. With **All keys go to the screen** off in the preferences, the window's shortcuts work first. F8 (the session menu), Ctrl+Alt+Shift+F (full screen) and Ctrl+Alt+Shift+Q (disconnect) always stay with the window.

![The session menu](images/en/session-menu.png)

## 5. Session features

### Send keys

![Send keys](images/en/send-keys.png)

- **Combinations**: Ctrl+Alt+Del, Ctrl+Shift+Esc, Alt+Tab, Alt+F4, Win, Win+L, Win+D, Win+R, Esc, Print Screen, Ctrl+Esc, the menu key.
- **Function keys**: F1–F12.
- **Hold down**: keeps Ctrl, Alt, Shift or Win pressed (press again to let go).
- **Key combination**: names joined by +, such as `Ctrl+Shift+F10`.
- **Type text**: types characters one by one, for places that do not take pasted text, such as log-in screens.

### Clipboard

With **Share the clipboard** on, copied text crosses both ways by itself (as Unicode when the server supports the extended clipboard). **Session › Clipboard…** shows the text last copied on the remote computer and sends text you type.

![Clipboard](images/en/clipboard.png)

### File transfer

![File transfer](images/en/files.png)

Available only when the server allows it. Send and receive files and folders; on the remote side make folders, rename and delete. Ctrl and Shift pick more than one. A received file never replaces one here: it gets a new name such as `name (2).ext`. The **Transfers** tab of the bottom panel keeps the progress and any reasons for failure.

### Chat

![Chat](images/en/chat.png)

When the server supports chat, exchange messages with the person at the remote computer. **End the chat** closes their chat window too. New messages put a count on the tab.

### Screenshots

**Session › Save a screenshot…** (Ctrl+Shift+S) saves the whole remote screen as a PNG, at its real size whatever the current scale.

### Video recording

**Start recording** (●) on the toolbar or **Session › Record video** (Ctrl+Shift+R) saves the screen of the tab you are looking at as a video (WebM) while it changes. The program asks where to save the file first and adds to it every second, so a long recording does not fill the memory. While it runs, the status bar shows **REC** with the time; click it or **Stop recording** (■) on the toolbar, or choose **Session › Stop recording** (Ctrl+Shift+R again), to finish the file. Closing or losing the connection also finishes it. In the browser edition the video is downloaded when the recording stops.

### Connection details

**Session › Connection details…** shows the server's name, the protocol, the security type, the pixel format, the features, rectangles per encoding and the data received.

![Connection details](images/en/session-info.png)

## 6. Connection options

Set in **New connection** and in **Session › Session options…**; session options apply to the current screen at once.

![Session options](images/en/session-options.png)

| Tab | Options |
|---|---|
| General | Address, name, user name, password and remembering it, group, favourite, notes |
| Display | Scale (fit / 1:1 / zoom), zoom, smooth, the pointer without a shape, colours (full colour, thousands, 256 colours, server palette), pointer drawn here, view only |
| Encodings | Which encodings and in what order (Tight, ZRLE, TRLE, Hextile, Zlib, CoRRE, RRE, Raw; CopyRect always), allow JPEG and its quality, the compression level |
| Security | Encryption (prefer encryption, always encrypt, as the server prefers, prefer no encryption) |
| Advanced | Shared session, sharing the clipboard, sending key positions, resizing the remote screen, continuous updates, repeater and server ID, connection timeout |

![Encodings](images/en/connection-encodings.png)

On slow networks, fewer colours and a lower JPEG quality are faster. On a fast local network, ZRLE or Hextile are light without losing any detail.

## 7. Security and known servers

![The Security tab](images/en/connection-security.png)

Security types: none, VNC password, Tight, VeNCrypt (None, VNC or Plain over TLS, with certificates checked), RSA-AES (128 and 256 bit, with user names). With **Always encrypt**, servers without encryption are not connected to.

The identity of a server that encrypts (the SHA-256 fingerprint of its TLS certificate or RSA key) is asked about the first time and remembered. When a fingerprint changes, the warning shows the old one too. **Connection › Known servers…** lists the remembered servers and forgets them.

![Known servers](images/en/known-servers.png)

## 8. Listening mode and repeaters

![Listening mode](images/en/listen.png)

**Listening**: the server connects to this viewer (a reverse connection). Pick a port (5500 by default) and press **Listen**; every incoming connection opens as a new screen tab. **View only** opens them view only. **Listen when the program starts** is there too. The **Listening mode** box at the bottom of the left panel shows the state.

**Repeaters**: when the server and the viewer cannot reach each other directly, a repeater sits between them. On the **Advanced** tab of the connection options, type the repeater's `host:port` and the server ID (`ID:1234`, or the server's address behind the repeater).

## 9. Preferences

**Tools › Preferences** (Ctrl+,) opens in a window of its own; changes apply to the program at once. (The browser edition opens it inside the page.)

![Preferences](images/en/preferences.png)

| Tab | Contents |
|---|---|
| General | Language, font size, asking before disconnecting, the status-bar clock |
| Screens | How new screens are shown, connecting again after a drop (off / 3 / 5 / 10 / 30 s), the clipboard following by itself, the full-screen bar, all keys going to the screen |
| New connections | The options new connections and typed addresses start with |
| Appearance | Theme (light and dark themes), card opacity |
| Start page | Showing the start page, offering the tutorial at start, the moving background and how often it changes |
| Effects | Screen-change and popup effects and speeds, motion speed |

Preferences stay in this computer's program data. **Reset** goes back to the first values.

## 10. The web edition

The web edition is the same window in a browser. It connects to the server's WebSocket port (MyVNCServer's web port). Type `host:port`, `ws://host:port/` or `wss://host:port/` in the address box.

- The address book stays in that browser.
- Received files go to the browser's downloads; files to send are picked in a file dialog.
- Listening, browsing this computer's folders and importing connection files need the desktop program.

The web edition comes as `MyVNCClient-Web_<version>.zip`: unpack it on any web server.

## 11. Keyboard shortcuts

| Key | Command |
|---|---|
| Ctrl+N | New connection |
| Ctrl+K | Type an address |
| Ctrl+W | Disconnect |
| Ctrl+0 / Ctrl+1 | Fit to window / actual size |
| Ctrl+= / Ctrl+- | Zoom in / out |
| F11, Ctrl+Alt+Shift+F | Full screen |
| F8 | The session menu |
| F5 | Refresh the screen |
| Ctrl+Shift+F | File transfer |
| Ctrl+Shift+C | Chat |
| Ctrl+Shift+S | Save a screenshot |
| Ctrl+Shift+R | Record video / stop recording |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous screen |
| Ctrl+Shift+1 / Ctrl+J / Ctrl+Shift+2 | Address book / log / details panel |
| Ctrl+L | Switch the language |
| Ctrl+, | Preferences |
| F1 | The user's guide |
| Ctrl+Q | Exit |

**Help › Keyboard shortcuts** lists them too.

## 12. Troubleshooting

| Symptom | What to check |
|---|---|
| "The server could not be reached" | The address and port, whether the server runs, the firewall. Display numbers (`:1`) and ports (`::5901`) are easy to mix up |
| "Wrong password or user name" | The password (a VNC password uses only its first 8 characters), the user name. After several failures the server blocks for a while |
| "The server offers no encryption" | Pick **Prefer encryption** instead of **Always encrypt** on the Security tab, or turn encryption on at the server |
| A changed-identity warning | Ask the administrator whether the server was reinstalled or its certificate changed. Do not connect until you know |
| The screen is slow | Fewer colours, lower JPEG quality, the Tight encoding, 1:1 instead of fit |
| Keys come out differently | Turn **Send key positions** on so the server's keyboard layout decides |
| File transfer is greyed out | The server does not allow file transfer |

The **Log** in the bottom panel records every step. Copy it when you ask for help.
