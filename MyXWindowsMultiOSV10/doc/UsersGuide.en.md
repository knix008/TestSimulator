# MyXWindows user's guide

MyXWindows is an X11 display server. Graphical programs running on Linux and UNIX computers appear as windows of this one. The server, the window that manages it, the SSH connection and a few basic apps are all in one program. If you are new to it, start with the [tutorial](Tutorial.en.md).

## Contents

- [What works and what does not](#what-works-and-what-does-not)
- [The window](#the-window)
- [The pages](#the-pages)
- [Copy and paste, input methods](#copy-and-paste-input-methods)
- [The theme of X programs](#the-theme-of-x-programs)
- [Using it from a web browser](#using-it-from-a-web-browser)
- [On Linux and macOS](#on-linux-and-macos)
- [Staying safe](#staying-safe)
- [Preferences](#preferences)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Solving problems](#solving-problems)

## What works and what does not

| Works | Does not |
|---|---|
| Classic programs such as xterm, and GTK and Qt apps | Sound |
| One window of this computer for each window of an X program, on several monitors | File transfer |
| A whole remote desktop in one window (SSH, WSL, XDMCP) | 3D acceleration by this computer's graphics card |
| Connecting to another system over SSH and opening a terminal or programs there | |
| Copying text and pictures both ways, input methods | |
| Use from a web browser | |

OpenGL programs run, but the processor of the computer they run on draws the picture. That suits light 3D.

## The window

![Dashboard](images/en/page-dashboard.png)

- **Title row**: the start page, the menus, this computer's name, the panel buttons and the window buttons
- **Toolbar**: starting and stopping the server, applying settings, the pages, the theme and the language
- **Navigation panel** on the left: the pages
- **Details panel** on the right: the server's state, or the chosen program
- **Log panel** at the bottom: connections, refusals and errors, with a filter and a search
- **Status bar**: the state, the display number, the port and the number of programs

The red button of each panel folds and unfolds it. Folded, the panels at the sides keep their icons and the one at the bottom keeps its tabs. Rest the mouse on an icon to see its name and value.

### Start page

![Start page](images/en/start.png)

- **X server**: start and stop, the address to copy, and the server's settings that are on or off. They count at once.
- **Open now**: the 18 apps that come along, and other systems
- **Quick actions**: all pages, the documents and the preferences
- **Screen change**, **Background**: 18 effects and 18 moving backgrounds, with their speed and transparency

Drag the cards to move them, or their corners to resize them. **Arrange cards** puts them back.

The window's close button only hides the window: the server keeps running in the tray.

## The pages

### Dashboard

The server's state, the DISPLAY values to give to other computers, and what needs attention. The button beside each point opens the page where it is put right.

### Apps

![Apps](images/en/page-apps.png)

X apps that are part of this program. They show that the server works without any other computer.

- **Terminal**: commands on this computer. The terminal of a system connected over SSH opens in the same kind of window.
- **Paint**, **Notes**: pictures and text are gone when the window closes. Ctrl+Z takes back; copy the text with Ctrl+A, Ctrl+C to keep it.
- **Calculator**, **Clock**, **Calendar**, **Stopwatch**
- **System load**: the use of this computer's processor and memory as graphs.
- **Colours**, **Letters**: a click copies the value of a colour, or a letter.
- **Display facts**: the X server's protocol, the size of the screen, the list of extensions.
- **Number puzzle**, **Mines**: in Mines the right mouse button puts a flag.
- **3D gears**, **Solids**: drag to turn them. In Solids the space key shows another shape.
- **X logo**, **Eyes**: the eyes follow the mouse, also outside of their window.
- **Input test**: shows how the keys and the mouse arrive.

Programs of connected systems are opened here too.

### Find systems

![Find systems](images/en/page-systems.png)

1. Check the address range and press **Search**: computers that accept SSH are listed.
2. Press **Connect** and enter the account with its password or key file. For a system you have not used before, its fingerprint is shown and you are asked whether to trust it.
3. Once connected, open a terminal or a program of that system. X11 travels inside the encrypted SSH connection.

If you know the address, enter it with **Connect to…** and save it under a name. Passwords are never saved. Systems named in your SSH configuration file and the WSL systems of this computer are listed too.

The search asks every address of the network this computer is in. On a company network, get the administrator's permission first.

### Desktops

![Desktops](images/en/page-desktops.png)

Shows the whole desktop of another system in one window. Each desktop has an X server of its own.

- **Open desktop**: choose a desktop environment of a system connected over SSH or WSL. This is encrypted, and the way to prefer.
- **Open login screen**: calls the system's login screen over XDMCP. XDMCP must be on at that system, and it is not encrypted. If no login screen appears, check whether the firewall of this computer blocks incoming connections.

**Ctrl+Alt+Enter** changes between full screen and window.

### Programs

![Programs](images/en/page-programs.png)

Six basic programs to open at once stand below the list. The list shows the name, address, visible windows, requests and connection time of each connected program. **Disconnect** closes all windows of a program. The program is not asked first, so what it had not saved is lost.

### Connect a program

![Connect a program](images/en/page-connect.png)

What to type on the other computer, made from your settings. Each line has a copy button.

- **SSH tunnel**: the way to prefer. Other computers need not be accepted for it.
- **Direct connection**: for computers on the same network. It is not encrypted.
- **Linux on this computer (WSL)**: opens programs of WSL on this server.

With an access key, a step that registers the key with `xauth` is added.

### Display

![Display](images/en/page-display.png)

| Setting | Meaning |
|---|---|
| Display number | The number after `:` in the DISPLAY value. The port is 6000 plus this number |
| Use the next number when it is taken | Starts on the next free number when another X server has this one |
| Accept other computers | Opens the port to the network. When off, only this computer and SSH tunnels can connect |
| Open to browsers | See [Using it from a web browser](#using-it-from-a-web-browser) |

Changes are kept when you press **Apply**. The settings of this page count when the server starts again; with no program connected, applying them restarts it for you.

### Access control

![Access control](images/en/page-access.png)

- **Control access**: only this computer and the IP addresses of the list may connect.
- **Only programs that know the key**: only programs that show the key (MIT-MAGIC-COOKIE-1) may connect. The address list is not used then, and programs of this computer need the key too.

Register the key on the other computer as below. Copy the real command from the **Connect a program** page.

```
xauth add localhost:10 . KEY
```

Changes on this page count from the next connection.

### Windows & log

![Windows & log](images/en/page-windows.png)

- **Bring new windows to the front**: a new window appears in front and takes the keyboard.
- **X programs follow the theme**: X windows and programs take the theme of this program. See [The theme of X programs](#the-theme-of-x-programs).
- **Share copy and paste**: turns copying and pasting between this computer and X programs on and off.
- **Type with this computer's input method**: the input method of this computer writes into X programs.
- **Log the programs' protocol errors**: writes the X errors given to programs into the log. Turn it on only to find a problem.

### Start-up

![Start-up](images/en/page-startup.png)

- **Start when I log in**: starts in the tray, without a window.
- **Start the server with the program**: when off, the server runs only after **Server › Start**.

## Copy and paste, input methods

Text and pictures copied on this computer can be pasted into X programs, and the other way round. The keys for pasting depend on the program: in terminals it is usually Ctrl+Shift+V or Shift+Insert. To have text copied as soon as it is selected in an X program, turn on **Selecting is copying** in **View › Windows & log**.

Korean and other languages are typed with the input method of this computer. None is needed on the remote system.

## The theme of X programs

X programs change along with the theme. What changes, and when, depends on the program.

| What | Takes | Changes |
|---|---|---|
| The 18 apps that come along | All colours of the theme | At once |
| Title bars | The theme's colours on Windows 11 and in the browser; light or dark on Windows 10, Linux and macOS | At once |
| GTK programs | Light or dark | At once (newer GTK 4 apps may not follow) |
| Classic programs such as xterm, xclock, xcalc | Ground, text and accent colour | When opened next |

A program that sets colours of its own keeps them. Inside the window of a whole remote desktop that desktop's own theme is used. To keep the original colours, turn off **X programs follow the theme** in **View › Windows & log**.

## Using it from a web browser

![Browser](images/en/browser.png)

The pages and X windows can be used in a web browser. Browsers have an X server of their own, so programs opened as windows of this computer do not appear there.

1. In **View › Display**, under **Use from a web browser**, turn on **Open to browsers** and apply.
2. On this computer, press **Open in browser**.
3. For other computers, set a password, turn on **Other computers too**, and enter the address shown in the browser of that computer.

> Whoever signs in can open a terminal on this computer. The connection is not encrypted, so open it only on a network you trust. From elsewhere, the safe way is a tunnel: `ssh -L 8460:127.0.0.1:8460 user@computer`, then open `http://127.0.0.1:8460/`.

It can also run as a server only, without a window. The address to open is printed in the command window.

```
MyXWindows --web --port 8460
MyXWindows --web --everyone
```

`--everyone` accepts other computers too. The environment variable `MYX_WEB_PASSWORD` sets the password.

## On Linux and macOS

Each X program window is a window of the system there too. These things differ from Windows:

- On Linux the windows are shown through X11 (XWayland on a Wayland system).
- Instead of **Ctrl+Alt+Enter**, maximise the window of a desktop.
- Printing goes through the print dialog of the system.

## Staying safe

In X11, a connected program can see the keys typed into other X programs and what their windows show. Connect only programs you trust.

- Prefer an SSH tunnel. X11 itself is not encrypted.
- Accept other computers only while you need it.
- Keep access control or the key on while you do.

## Preferences

**Tools › Preferences** holds the language, theme, text size, screen changes and the start page's background.

![Preferences](images/en/window-preferences.png)

**Server › Export settings…** saves the settings to a file. The access key and the password for browsers are left out of it. **Server › Import settings…** reads it again.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| F5 / Shift+F5 / Ctrl+Shift+F5 | Start / stop / restart the server |
| Ctrl+S / Ctrl+Z | Apply / revert the settings |
| Alt+1 … Alt+9, Alt+0 | Open a page, from Dashboard to Start-up |
| Ctrl+Alt+Enter | Full screen and back, in the window of a desktop |
| Ctrl+1 / Ctrl+J / Ctrl+2 | Navigation / log / details panel |
| Ctrl+L | Change the language |
| Ctrl+, | Preferences |
| F1 | User's guide |
| Esc | Close a menu or popup |

## Solving problems

| What you see | What to check |
|---|---|
| `cannot open display` | The server is running and the number in DISPLAY is right. For an SSH tunnel, its SSH window must stay open |
| `Connection refused` | For a direct connection, **Accept other computers** is on, and the server was restarted after applying it |
| The log shows refused programs | Add the address it names in **Access control**, or register the key |
| SSH says `remote port forwarding failed` | Port 6010 of the server is taken. Raise both numbers by one: 6011 and `localhost:11` |
| The display number is used by another program | Stop the other X server, or turn on **Use the next number when it is taken** |
| Connected to a system, but its programs do not appear | Its SSH server has `X11Forwarding yes`, and `xauth` is installed there |
| The address does not open in a browser | **Other computers too** is on, and the firewall allows that port |
