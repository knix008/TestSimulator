# MyFileExplorer user's guide

New here? Start with the [tutorial](Tutorial.en.md). On macOS, `⌘` works in place of `Ctrl`.

## Windows and tabs

- You can open 8 windows, each with up to 30 tabs.
- Drag the title bar to move a window; double-click it to maximize. Drag an edge or the mark at the lower right to resize.
- When there are many tabs, `<` and `>` buttons appear. A middle click closes a tab.
- Closing the last window hides it; the program stays in the tray.

**Opening again.** Windows return with their place, size, tabs, view and the folder you used last. A new window also
opens on that folder. If it was deleted, the nearest folder above it opens. If its disk is not connected,
the program tells you and remembers the place.

## Toolbar

From left to right. Buttons that cannot be used now are dimmed.

- Undo, redo
- New folder, new text file
- Cut, copy, paste
- Rename, delete, copy path, properties
- Select all, show hidden items, add to or remove from favorites, open a terminal here
- List view, icon view

When one folder is selected, paste, new folder, new file, favorites and terminal apply to that folder; otherwise they
apply to the open one.

## Looking at files

The last two buttons of the toolbar switch between list and icon view. Click a column title to sort by it, and again to
reverse the order. When another program changes the folder, the window follows.

Each drive at the left shows how much of it is used (%) and its `free / total` space. Above 92% the bar turns red.

![Icon view](images/icons.en.png)

## Search

Press `Ctrl+F` and type. The button at the left of the search box switches between this folder and all disks.
Searching a folder includes the folders inside it.

| Type | To find |
| --- | --- |
| `report 2026` | Names containing both words, in any order |
| `"report draft"` | Names containing exactly this text |
| `*.pdf` | Names ending in .pdf |
| `photo?.jpg` | Names with any one character in place of `?` |

Upper and lower case are the same. Search looks at names, not inside files. The best 5,000 hits are listed.

**The index.** The names on fixed disks are kept in memory. Reading them for the first time can take several minutes;
after that only changed folders are read again. One million files take about 30 MB of memory. The list is stored only
on this computer. Network drives are not in the index: open a folder there and search it, and the program
reads the folders directly.

![Search settings](images/settings-search.en.png)

## Working with files

- **Copy and move**: use `Ctrl+C`, `Ctrl+X` and `Ctrl+V`, or drag. Dragging moves within a disk and copies to another one. `Ctrl` always copies, `Shift` always moves.
- **When a name is already in use**: choose to replace, keep both or skip.
- **With other programs**: drag files out of the window or into it. When you drop files from outside, the program asks whether to copy or move them.
- **Delete**: `Delete` moves to the trash. `Shift+Delete` deletes for good, and always asks first.
- **Undo and redo**: `Ctrl+Z` takes back the last action; `Ctrl+Y` or `Ctrl+Shift+Z` does it again. Up to 50 steps are remembered. A new action empties the list of steps to redo. Files deleted for good cannot be brought back. On macOS, take files out of the trash yourself; undo cannot.

## Shortcuts

| Key | Action |
| --- | --- |
| `Enter` / `Ctrl+Enter` | Open / open in a new tab |
| `Alt+←` `Alt+→` `Alt+↑` | Back, forward, up |
| `Backspace` | Up |
| `Ctrl+L` / `Ctrl+F` | Type an address / search |
| `Ctrl+T` `Ctrl+W` `Ctrl+Tab` | New tab, close tab, next tab |
| `Ctrl+N` | New window |
| `F2` / `F5` | Rename / refresh |
| `Ctrl+Shift+N` | New folder |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+A` | Select all |
| `Ctrl+H` | Show hidden items |
| `Ctrl+Shift+C` | Copy path |
| `Alt+Enter` | Properties |
| `Ctrl+,` | Settings |

Typing letters jumps to the file that starts with them.

## Settings

**OK** saves. **Cancel** puts everything back.

**General**: language, window layer (normal, always on top, always at the bottom), the folder for new tabs, start with
the system, and staying in the tray when started that way

![General settings](images/settings-general.en.png)

**Look**: 20 light and 20 dark themes, your own colors, transparency, a background picture and the text size

**Files**: hidden items, file extensions, folders first, opening with a single click, asking before moving to the trash

![File settings](images/settings-files.en.png)

## Tray menu

Click the tray icon to show the windows. Its right-click menu has show, hide, new window, settings, about and exit.
On Linux a click opens the menu.

## If something goes wrong

- **No window to be seen**: click the tray icon or start the program again. The hidden windows appear.
- **Search misses a file**: if the bottom of the window says that disks are being read, wait until that ends. If the file is still missing, press **Settings > Search > Rebuild**.
- **Back to the original settings**: press **Settings > Defaults**. Language, favorites, new tab folder and start with the system stay as they are.
