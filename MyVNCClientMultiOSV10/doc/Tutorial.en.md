# MyVNCClient tutorial

This tutorial walks through your first connection to another computer: seeing and controlling its screen, moving files, and keeping the connection in the address book. It takes about 15 minutes.

You need a computer with a VNC server running, its address, and the password set on the server. With MyVNCServer, the server window's first page shows the address and the port.

## 1. Open the program

MyVNCClient opens on the start page.

![The start page](images/en/start.png)

- The **Connect** card: type an address and connect.
- The **Quick actions** card: new connection, listening for servers, known servers, importing connection files and more.
- The **Computers** card: the computers in your address book. Once connected, a computer keeps a picture of its last screen.
- The **Open screens** card: the screens connected now.

At the first start a **Start the tutorial** window opens over the start page. **Start the tutorial** opens this tutorial; **Later** closes the window. Turn off **Offer the tutorial at start** and it no longer opens at the next starts. It opens over the start page only, and **Help › Start the tutorial** brings it back any time.

![Start the tutorial](images/en/popup-welcome.png)

The **Open the viewer** button and **View › Home** in the menu switch between the start page and the viewer.

## 2. Connect to an address

Type the server's address in the toolbar's address box (or the **Connect** card) and press Enter.

| Written as | Means |
|---|---|
| `office-pc` | port 5900 (display 0) |
| `office-pc:1` | display 1 = port 5901 |
| `office-pc::6000` | port 6000 |
| `[fe80::1]:2` | an IPv6 address, display 2 |

### A server seen for the first time

The first time you connect to a server that encrypts, the viewer shows the server's identity (its fingerprint) and asks whether to trust it.

![A server seen for the first time](images/en/identity.png)

If it matches the fingerprint on the server computer's screen or the one your administrator gave you, press **Trust and connect**. A trusted server is remembered and not asked about again. If a fingerprint changes you get a warning: connect only once you know why.

### Password

When the server asks for a password, the log-in window opens. Servers with user accounts also ask for a user name.

![Log in](images/en/login.png)

With **Remember the password** on, a computer in the address book does not ask again (the password is kept encrypted).

## 3. Use the remote screen

Once connected, the remote computer's screen fills the middle.

![A connected screen](images/en/session.png)

- Click the screen and the keyboard and mouse go to the remote computer.
- The **Address book** on the left, **Details** on the right and the **Log / Chat / Transfers** panel below are turned on and off in the **View** menu.
- The right panel changes the size (fit, 1:1, zoom), view only, clipboard sharing, picture quality and colours right away.
- Each computer you connect to gets a tab. Ctrl+Tab goes to the next screen.

### Sizing the screen

| Command | Key | What it does |
|---|---|---|
| **View › Fit to window** | Ctrl+0 | Shrinks or grows the screen to fit the window |
| **View › Actual size (1:1)** | Ctrl+1 | One remote pixel is one pixel here |
| **View › Zoom in** / **View › Zoom out** | Ctrl+= / Ctrl+- | In fixed steps |
| **View › Full screen** | F11 | The whole display, no window frame |

In full screen, move the pointer to the very top and a small bar slides down. The pin button keeps it there.

![The full-screen bar](images/en/fullscreen.png)

### Special keys

Keys this computer catches first, such as Ctrl+Alt+Del, are sent with **Session › Send keys…**.

![Send keys](images/en/send-keys.png)

F8 opens the session menu at any time (even while the remote screen has the keyboard).

![The session menu](images/en/session-menu.png)

## 4. Move files

When the server allows file transfer, **Session › File transfer…** (Ctrl+Shift+F) opens.

![File transfer](images/en/files.png)

- This computer is on the left, the remote computer on the right.
- Pick files and press **Send →** or **← Receive**, or double-click a file. Whole folders go too.
- On the remote side you can make folders, rename and delete.
- The **Transfers** tab of the bottom panel shows the progress; you can stop a transfer at any time.

## 5. Chat

**Session › Chat…** (Ctrl+Shift+C) exchanges messages with the person at the remote computer. Their messages also collect in the **Chat** tab of the bottom panel.

![Chat](images/en/chat.png)

## 6. Keep it in the address book

Keep the computers you use in the address book and connect with a double-click.

1. Open **Connection › New connection…** (Ctrl+N).
2. On the **General** tab, type the address, a name, the password and a group.
3. If needed, pick options on the **Display**, **Encodings**, **Security** and **Advanced** tabs.
4. Press **Save** (or **Connect**).

![New connection](images/en/connection.png)

To keep the screen you are connected to, use **Connection › Save in the address book…**. The address book shows a list or pictures; favourites gather at the top.

![The address book as pictures](images/en/book-tiles.png)

## 7. Let the server connect first (listening)

When a firewall keeps you from reaching the server, the server can connect to this viewer instead.

1. In **Connection › Listen for servers…**, pick a port (usually 5500) and press **Listen**.
2. On the server, "connect to a viewer" with this computer's address and the port.
3. When the connection comes in, a new screen tab opens.

![Listening mode](images/en/listen.png)

## 8. Disconnect

Use the tab's ✕, **Connection › Disconnect** (Ctrl+W) or **Disconnect** in the F8 menu. When the network or the server drops the connection, the viewer connects again after the time set in the preferences.

Next, the [user's guide](UsersGuide.en.md) explains every window and option.
