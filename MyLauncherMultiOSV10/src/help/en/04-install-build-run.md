# Install · build · run

## Installing

Pick a program and press **Install** on the toolbar or in the properties panel. A job has five steps.

| Step | Does |
|---|---|
| Build tools | Checks the tools this program needs and installs the missing ones ([Build tools](06-build-tools.md)) |
| Source | Fetches only that folder (a Git sparse checkout, a tarball without Git); later builds fetch only what changed |
| Build | Runs the kind's commands (Tauri: `npm ci` → `npm run build:win` or `tauri build`) |
| Install | Runs the installer, or copies a program that has none |
| Verify | Finds the program among the installed ones and records its version and place |

Programs with an installer (Tauri, Electron) run the OS installer (.exe/.msi, .dmg, .deb/.AppImage). **When its window appears, go through it.** The progress window flashes "Go through the installer window" and MyLauncher asks for your attention in the taskbar.

Programs without one (.NET, Rust, Go, CMake) are copied to the **folder for copied programs** (Settings › General) with a Start-menu (Linux: .desktop) shortcut.

## The properties panel

![Properties panel](images/properties.png)
*Figure: the properties of the chosen program*

| Part | Contents |
|---|---|
| Head | Icon, name, kind, repository version, the repository folder (opens on GitHub), description |
| Buttons | Install (Update / Reinstall) · Run · Build only · Uninstall (Cancel while a job runs) |
| Status | Installed version, how and where (a click opens the folder), repository version, last build, OSes |
| Updates | Automatic update (Off · Notify · Install), without the installer window |
| Uninstall | Delete the user data too, the data folders |
| Build | Steps and tools, build command and output pattern, source folder |
| Other | Favourite, hidden |

## Building differently

When the automatic build does not fit, give your own in **Properties › Build**:

- **Build command**: run in the program's folder by the shell, e.g. `npm ci && npm run dist`
- **Output pattern**: where the installer or the program appears, e.g. `release/*.exe`, `**/*.AppImage`

Empty means automatic again. <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes a change.

## Build only

**Build** makes the output without installing. The files are listed with `→` at the end of the log and are in the **source folder** of the properties panel.

## Running

**Installed** gathers the installed programs as tiles. **Double-click** a tile (or press <kbd>Enter</kbd>) to run it; right-click for its menu. A blue dot on the icon means an update.

![Installed](images/installed.png)
*Figure: installed programs — double-click to run*

Programs installed outside MyLauncher are found by name and shown too ("installed outside MyLauncher"). When several folders share a name (V10 · V20), the installation belongs to the one whose version it is.
