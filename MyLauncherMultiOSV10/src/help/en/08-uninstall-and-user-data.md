# Uninstalling and user data

## Uninstalling

Pick an installed program and press **Uninstall** (<kbd>Delete</kbd>); a confirmation opens.

![Uninstall](images/uninstall.png)
*Figure: the confirmation — whether the user data goes too, and its folders*

- A program installed by an installer runs its **uninstaller**; go through its window. MyLauncher waits until the program has left the list of installed programs.
- A copied program loses its folder and shortcut.
- On macOS the app goes to the Trash; Linux packages are removed with the package manager.

## Deleting the user data (per program)

Whether the settings, history and caches a program left go too is set **per program**:

| Where | What |
|---|---|
| Properties › Uninstall › Delete the user data when uninstalling | The program's default |
| The confirmation › Delete the user data too | This time only |
| The confirmation › Make this the default for this program | Keep this choice |
| Settings › Updates › New programs delete their user data when uninstalled | The default of new programs |

## Data folders

MyLauncher finds the data folders from the program's identifier and name and lists them (with their size) in the properties panel.

| OS | Looks in |
|---|---|
| Windows | `%APPDATA%\<name>`, `%LOCALAPPDATA%\<identifier>` |
| macOS | `~/Library/Application Support`, `Caches`, `Preferences`, `WebKit` |
| Linux | `~/.config`, `~/.local/share`, `~/.cache` |

Add a folder that is not listed with **Add folder**; remove an added one with ×.

> **Protected paths**: the home folder, the base folders themselves (`AppData`, `.config` …), Desktop, Documents, Downloads and system folders are marked "protected" and never deleted. A program's install folder is never taken as a data folder.
