# MySysMon User's Guide

MySysMon 2.0.0 shows how a computer's resources are being used: CPU (in total and per core), memory and swap, disk space and disk reads and writes, network speed, process count, temperature, battery, load average and uptime. It can watch this computer, or another one that runs the MySysMon web server.

There is a desktop program for Windows, Linux and macOS, and a web server (`mysysmon-web`) for viewing in a browser. Both show the same screens. Korean and English are supported.

New users should start with the [Tutorial](Tutorial.en.md). 한국어: [UsersGuide.md](UsersGuide.md)

## 1. Installing

### Windows

Run `MySysMon_2.0.0_x64-setup.exe` from the project folder.

1. Choose English or Korean for the installer.
2. If MySysMon is already installed, the installer says it will remove the program folder and the old shortcuts, then install again.
3. If earlier settings exist, it asks whether to delete them. Answer No to keep them.
4. Choose a desktop shortcut and a Start menu shortcut separately. You can skip both.

### Linux and macOS

Run `installer/linux/install.sh` or `installer/macos/install.sh`. They ask the same questions as the Windows installer.

### Web server

You only need the single file `mysysmon-web` (`mysysmon-web.exe` on Windows). Nothing is installed, and the pages are built into the file.

## 2. Starting and quitting

The program opens a small window. No taskbar button appears. The program's icon is in the system tray instead. Hover over the tray icon to see the current CPU and memory use.

- The window's close button (×) only hides the window. Measuring goes on.
- Bring hidden windows back from the tray icon with **Show windows**.
- To quit, choose **Exit** from the tray menu.
- Only one copy runs at a time. Starting it again says it is already running and exits.

### Tray menu

| Item | What it does |
| --- | --- |
| Show windows | reopens every hidden window |
| Windows | New window, and the list of open windows (● marks the one in use) |
| Monitor | Refresh, CPU cores, Processes, Disks, Network, System |
| Edit | Undo, Redo, Copy, Paste, Print |
| Settings, About, Exit | run directly |

Monitor and Edit commands act on the window used last.

## 3. The main window

```text
┌──────────────────────────────────────────────┐
│ ▣ MySysMon V2.0 [all][cores][procs][disks][net][sys] ⟳ ⚙ – □ × │
├──────────────────────────────────────────────┤
│   ‹     (gauge)    CPU                     ›  │
│                    37%                       │
│                    8 cores · 3.40 GHz        │
│                    This computer · 12:30:04  │
│                    ╱╲_╱╲__ (recent history)  │
└──────────────────────────────────────────────┘
```

- **Gauge and value**: the metric on screen. Its colour gives its state: green is normal, amber is close to the alert line, red is past it, and grey means the value cannot be read.
- **Detail**: depends on the metric. Memory shows used and total, disk space shows what is free, and network shows download and upload speed.
- **Last line**: which computer the value came from, and when it was read.
- **Small chart**: recent history.

Click the value, or the arrows on either side, to move to the next or previous metric. After the last one it starts again at the first.

Drag the empty part of the top bar, or the value area, to move the window. Drag the dots in the bottom-right corner to resize it. The window opens at the same place and size next time.

### Metrics

| Metric | Value | Alert |
| --- | --- | --- |
| CPU | total use | yes |
| Memory | use, used / total | yes |
| Swap | use | yes |
| Disk space | use across all drives | yes |
| Disk I/O | reads + writes per second | |
| Network | download + upload per second | |
| Processes | running processes | |
| Temperature | the hottest sensor | yes |
| Battery | charge, charging or not, time left | yes (when low) |
| Load average | one-minute average (Linux, macOS) | |
| Uptime | time since boot | |

A new window watches CPU, Memory, Disk space, Network, Disk I/O and Battery. On a computer without a battery, or one whose temperature sensors cannot be read, those metrics show a grey "—".

### Every metric as a list

Set Settings > Metrics > **Window shows** to **Every metric as a list**, and the window shows one row per metric: value, detail and chart. The window's height fits the rows exactly, so nothing is cut off or scrolls. Switch back to **One metric, large** to get the earlier size back.

With **Auto-advance** on (3, 5, 10, 30 or 60 seconds), the large view moves through the metrics by itself.

### Overview of all six (the first screen)

On its first start the program shows six parts at once, one card each: **metrics, CPU cores, processes, disks, network and system**. The window grows as far as the screen allows (up to 1240×860). In a narrower window the cards fold to two columns or one and the window scrolls. Every card starts with a coloured gauge in that part's own colours. A gauge turns amber near its alert line and red past it.

| Card | Gauge |
| --- | --- |
| Metrics | the selected metric |
| CPU cores | four rings: CPU use now, and its peak, average and minimum over every reading kept |
| Processes | the number of running processes |
| Disks | one per drive: how full it is, its name and the space left |
| Network | one per interface: traffic against the busiest it has been lately, with the speeds down and up |
| System | memory use |

- The **overview** button at the left of the toolbar (six coloured tiles) turns the overview on and off. Turning it off brings back the earlier view and window size.
- Drag the **three lines (≡)** at the far left of a card's title, before its icon, to move the card; drag the **triangle of dots** in its bottom-right corner to resize it. An empty part of the title bar moves the card too, and any edge or corner — top, bottom, left or right — resizes it from that side when the pointer is over it. Cards land on a 10-pixel grid, and the one touched last comes to the front. The arrangement is kept for the next launch. **Arrange the cards (from where they are)** in a card's menu reads the cards where you left them, groups those at about the same height into rows, and packs each row from the left in the order the cards stand, 10 pixels apart, with no overlaps or gaps, then stretches or shrinks the cards in proportion, keeping the rows and order, to fill the window. When the window changes size this happens by itself, so every card stays in view (it scrolls only when even the smallest cards do not fit). **Reset the card layout** brings back the first arrangement, which folds with the window's width.
- **Save or load a card layout…** in a card's menu saves the arrangement under a name, and loads or deletes one saved before. Saved layouts stay in the settings file for later launches.
- The **status bar** under the cards shows the computer, the last update and the layout in use (automatic, placed by hand, or a saved layout's name); its right end holds the window's resize marker.
- The **own window** button at the top right of a card opens that part in a window of its own.
- Right-click a card to **open it in its own window**, **show only it in this window**, or open any of the other five in a window of its own.
- Shown alone, the part fills the window with larger gauges. The card's overview button, or **Overview of all six** in its menu, goes back.
- The window remembers the last view and opens with it next time.

## 4. Toolbar buttons and panels

Each of the five buttons along the top opens a panel next to the main window. Panels update with each new reading. Pressing the button again brings the open panel to the front. Drag a panel's bottom-right corner to resize it.

| Button | Panel | Contents |
| --- | --- | --- |
| Cores | CPU cores | the total CPU chart, the peak, average and minimum use, and a bar with the clock speed for each logical core |
| Processes | Processes | the busiest processes first. Click Name, PID, CPU or Memory to sort by that column |
| Disks | Disks | each drive's file system, use, free space, and read and write speed |
| Network | Network | the overall speed chart, and each interface's speeds, totals and addresses |
| System | System | computer name, operating system, kernel, CPU model, cores, memory, boot time, uptime |

⟳ at the top right reads again at once (the same as F5). ⚙ opens Settings.

## 5. Alerts

CPU, memory, swap, disk space and temperature go into alert above their line. The battery goes into alert below its line.

- A little below the line the colour turns amber, and past the line it turns red.
- When a metric crosses its line, a notice such as "CPU: 97% — past its alert." appears once at the bottom of the window. It is not repeated while the metric stays past the line.
- When the metric is back to normal, one more notice says so.

The default lines are CPU 90%, memory 90%, swap 80%, disk 90%, temperature 85 °C and battery 15%. Change them in Settings > Alerts. Turning the notices off still leaves the colours.

## 6. Watching another computer

On the other computer, start the web server so that other machines can reach it:

```bash
mysysmon-web --bind 0.0.0.0 --token SECRET
```

Then in this MySysMon, open Settings > Data, type an address such as `192.168.0.5:7878/?token=SECRET` under **Computer to watch**, and press **Test connection**. On success it shows "Connected to 192.168.0.5:7878 (computer name)." Press OK, and the window shows that computer's values. Clear the field to watch this computer again.

- If the connection fails, the window shows "Could not connect to …". Check that the server is running and that a firewall is not blocking port 7878.
- If the server requires a token and the address has none, the window says to add `?token=VALUE`.
- Each window can watch a different computer, for example this computer in the first window and a server in the second.

## 7. The web server (viewing in a browser)

```bash
mysysmon-web --open
```

The browser opens `http://127.0.0.1:7878` with the same screens as the desktop program.

| Option | Meaning |
| --- | --- |
| `--port N` | port (default 7878) |
| `--bind ADDR` | address to listen on (default 127.0.0.1; 0.0.0.0 for every network) |
| `--interval MS` | time between samples, 500 to 60000 (default 2000) |
| `--token VALUE` | values are given only with this token |
| `--dir FOLDER` | serve the pages from a folder instead of the built-in copy |
| `--open` | open the default browser |

By default only this computer (127.0.0.1) can connect, so the process list stays private. When you open the server to the network, use `--token` as well.

If the page files are opened in a browser directly, without the server, only what the browser reports (core count, approximate memory size, battery) can be shown. The window then suggests running `mysysmon-web` and opening its address.

## 8. Several windows

Choose **New window** from the tray's Windows menu or from the window's right-click menu to open another window. Each window keeps its own metrics, computer to watch, place and size. Every window opens again in its place at the next start.

Right-click a metric and choose **Move to a new window** to open a window for that metric alone. The metric is taken out of the first window. Use this to keep one metric you always want to see in a corner of the screen.

Language, theme, transparency, background, fonts, units and alert lines are shared by all windows. Remove any window except the first with **Remove this window** on its right-click menu.

## 9. Right-click menus

On a metric:

- Copy summary: copies one line, such as "CPU 37% (8 cores · 3.40 GHz)", to the clipboard.
- Next metric, Add metric, Remove metric, Move to a new window
- CPU cores, Processes, Disks, Network, System
- Refresh, Save current values, Choose background, Delete background

On a card of the overview: open it in its own window, show only it in this window, open any other part's window, copy summary, refresh, turn the overview on or off, arrange the cards or reset the card layout (after a card was moved or resized), save or load a card layout, settings.

Anywhere else in the window: Refresh, Undo, Redo, Copy, Paste, Print, Save current values, window commands, background, Settings, About, Exit.

## 10. Settings

Settings has six tabs. Changes show in the window at once. **OK** keeps them. **Cancel**, the close button and Esc put everything back as it was when Settings opened. One Undo takes back everything you confirmed with OK. **Reset** returns every tab to its defaults, and nothing is saved until you press OK.

| Tab | Items |
| --- | --- |
| General | language, size units (steps of 1024 or 1000), temperature unit (°C or °F), refresh interval (1 second to 1 minute, default 2 seconds), start with system |
| Metrics | choose and add a metric, this window's metric list (trash button to remove, drag the handle on the right to reorder), window shows, auto-advance, processes shown (10, 15, 20, 30), default process order |
| Alerts | six alert lines (decrease and increase buttons step by 5), show a notice when crossed |
| Data | computer to watch with Test connection, last folder saved to |
| Appearance | background transparency, light, dark and custom themes |
| Background and font | choose or delete a background picture, picture opacity, and for each window and item: font, size, bold, italic, underline, strikethrough |

- The last metric cannot be removed.
- With steps of 1024, 1 GB is 1,073,741,824 bytes; with steps of 1000 it is 1,000,000,000 bytes. Drive makers label capacity in steps of 1000.
- Each window can ask for its own refresh interval. The computer is measured once, at the shortest interval any window asked for. When nobody has looked for 20 seconds, measuring slows to once every 5 seconds.
- Background transparency runs from 0 to 100. Even at 100 the window does not disappear, and text never becomes transparent.

## 11. Saving and printing

**Save current values** (right-click menu) writes the current values, the recent history and the process list to one JSON file, named like `COMPUTER-20261205-1430.json`. Before the first reading it says "There are no values to save yet."

**Print** (Ctrl+P) opens the print window. On the left, choose the scope (this window or all windows), the sections (metrics, CPU cores, disks, network, processes, system), paper, orientation, margin and text size. The preview on the right follows at once. **Print** goes on to the printer dialog.

The metric lists, window places and all settings are saved automatically whenever they change. There are no Open or Save file commands. The settings file is here:

- Windows: `%APPDATA%\MySysMon\settings.json`
- Linux: `~/.config/MySysMon/settings.json`
- macOS: `~/Library/Application Support/MySysMon/settings.json`

## 12. Keyboard shortcuts

| Key | Action |
| --- | --- |
| F5 | read again now |
| Ctrl+Z / Ctrl+Y | undo / redo |
| Ctrl+C | copy the summary of the metric on screen |
| Ctrl+P | print |
| Ctrl+, | Settings |
| Ctrl++ / Ctrl+- / Ctrl+0 | zoom in / out / reset (Ctrl+wheel works too) |
| Esc | close an open menu or Settings |

## 13. Troubleshooting

| Problem | What to check |
| --- | --- |
| No window on screen | tray icon > Show windows |
| Temperature shows "—" | the operating system does not report the sensors on this computer. Some computers need administrator rights to read them |
| Battery shows "—" | the computer has no battery. Remove the metric with Remove metric |
| Load average shows "—" | Windows has no load average |
| Cannot connect to another computer | the other side runs with `--bind 0.0.0.0`, the port is open, and the token matches |
| Almost no values in the browser | the page files were opened directly. Run `mysysmon-web` and open its address |
