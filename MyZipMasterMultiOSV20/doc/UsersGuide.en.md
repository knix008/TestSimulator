# MyZipMaster User's Guide

## Start screen

![The start screen](images/en/start.png)

Starting the program by itself shows the start screen. Double-clicking an archive opens it straight away, with no start screen. The start-screen button right of the version number on the toolbar shows it; pressing again returns to what you were doing.

- **Top line** (fixed): the program's name, **Auto arrange** and **User's guide**.
- **Get started** card: **New archive**, **Open archive**, **Browse files**, recent files and the supported formats. The x beside a recent file removes it from the list, and **Clear recent list** removes them all (in the **File** menu too). The files themselves stay.
- **Moving background** card: choose from 20 icon cards; on one line below them set the transparency and motion speed with the drag bars or the − and + buttons. **Random at start** picks a different background at random every time the program starts, and **Auto change** switches to another one at the set interval (5 s to 1 hour) while the start screen is open. The **Start screen** tab of Settings has the same options.
- **Bottom line** (fixed): the box for showing this screen at start, and the author.

Move the two cards by their headings and resize them by the triangle of dots at the bottom right. At first they lie one above the other, both wide (Get started on top, Moving background below). When you let go they arrange themselves again: stacked, the lower card follows the upper one, and dragging one below the other swaps them; dragged beside the other card's middle they sit side by side, and the other card fills what is left. **Auto arrange**, or the triangle pressed twice quickly, goes back to the first arrangement. With the focus on a heading's dots, Alt+arrows move a card and Alt+Shift+arrows resize it.

## The window

![Browsing files](images/en/folder.png)

- **Title row**: at the far left the program's icon, name and version, then **Start** (to the start screen and back) and the menu bar (**File, Edit, View, Commands, Tools, Help**). After them the open archive's name, and at the right end the **left, bottom and right panel** buttons and minimize, maximize and close. Drag an empty part to move the window.
- **Menus**: click a menu's name to open it; while one is open, moving the mouse onto another name opens that one. Esc or a click outside closes it. Items have icons and shortcuts, and settings that are on carry a ✓. What cannot be used now is grey.
- **Toolbar**: the icon buttons under the title row. From the left: Open / Compress, Extract (▾: ways to extract), Test / View, Add, Delete, Update / Convert, Repair, Info / Find, Compare, Checksums; on the right: next theme (the palette), the current theme's dropdown, guide, language, settings, about. Rest the mouse on a button for its name.
- **Middle**: only open archives (folders are browsed in the left panel). With nothing open it shows the program's icon and description and the buttons **New archive · Open archive · Extract · Find in archives · Checksums · User's guide**, centred.
- **Tabs**: at the top of the middle, between the panels. There is one tab for each archive you open, so you can move between them. × closes one. When they do not all fit, the ‹ › buttons at the far right scroll them.
- **Address bar**: up, refresh, where you are, find by name.
- **Left panel (Explorer)**: tabs **Folders · Favorites · Recent** (desktop). In Folders, the drive icons at its top switch drives, and the tree below has **Places** (home, desktop, documents and so on) and **Drives**, with a line between them. Picking a folder opens it to show its subfolders and the **archives** in it, each with its format icon; click an archive to open it in a tab in the middle. Favorites holds the folders and archives added with **File → Add to favorites**; Recent, the archives opened lately.
- **Bottom panel**: under the list, between the side panels. Its **Log** tab lists what was done (opening, compressing, extracting, testing …) with the time and how long it took; errors are red. **Search results** shows what **Find in archives** found; type a name (e.g. `*.txt`) in the box on the tabs' line and press Enter to search straight away (where the last search looked, else the open archive or the folder picked on the left). Drag its top edge to change its height. Folded, a strip at the bottom keeps both tabs; click one to open the panel at it.
- **List**: click a heading to sort. Double-click to enter a folder or open a file.
- **Folding panels**: collapse and expand them with the button on their title bars, the panel buttons at the right of the title row, or the **View** menu. Collapsed, they keep their icon and title, running down. Drag the separator between panels to resize. The right panel shows details of what is selected, item by item. Select an archive to see its format, file count, sizes, ratio, parts and encryption without opening it. The **Preview** tab shows the picture or the start of the text of the file selected inside an archive.
- **Status bar**: item count and size; the archive's format, parts and encryption; the log count, theme and language, each a click away. If names in an old ZIP look garbled, choose their encoding here. Drag the triangle of dots in its corner to resize the window.

## Deleting

Deleting a file you are browsing (Del, or Delete on the right-click menu) asks first, then sends it to the recycle bin. Deleting items inside an archive cannot be undone. Buttons and menu items you cannot use right now are grey.

## Compressing

![The compress dialog](images/en/create.png)

Select files or folders and press **Compress** (Ctrl+N), or drop files on the window.

| Option | What it does |
|---|---|
| Save as | Where the archive goes. Changing the format changes the extension. |
| Format | ZIP, 7Z, RAR, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, TAR.ZST, GZ, BZ2, XZ, ZST, LZMA, AppImage. GZ, BZ2, XZ, ZST and LZMA hold one file. |
| Method | ZIP: Deflate, Store, BZip2, LZMA, XZ, Zstandard, PPMd. 7z: LZMA2, LZMA, BZip2, Deflate, PPMd, Copy. AppImage: Zstandard, Deflate. |
| Level | Store, Fastest, Fast, Normal, High, Maximum. Zstandard has levels too (one fast level on the web). |
| Part size | See below. |
| Password | Must match its confirmation. 7z and RAR can encrypt the file names too. |
| Encryption (ZIP) | AES-256 is recommended. ZipCrypto is weak: use it only for old programs. |
| Solid (7z, RAR) | Much smaller when many files are alike, but extracting one file means unpacking what precedes it. |
| Recovery record (RAR) | Spare data against damage, as a percentage. |
| Comment (ZIP, RAR) | Text attached to the archive. |
| Put in folder | Everything goes under this folder inside the archive. |
| Include | With `*.docx; *.xlsx`, only files with these names go in. Empty: everything. |
| Leave out | Patterns separated by semicolons: `*.tmp; node_modules`. |
| Modified | Only files changed from one day, to another, or both. |
| Paths | **Relative** (from the chosen folders), **Names only** (no folders), **Full paths** (without the drive). |
| Test after compressing | Reads the new archive back whole and says how it went in the result window. |
| Estimate size | The button at the bottom. Compresses the start of each file for real and judges the final size and the time it takes. |
| Store already compressed files (ZIP) | Spends no time on JPG, MP4, ZIP and the like. |
| Self-extracting (ZIP, desktop) | A program that unpacks itself, for this operating system. |
| Send the originals to the trash afterwards (desktop) | Only after the new archive has been read back whole. Unavailable when names are excluded or when the archive is made inside the originals. |
| Compress with the installed WinRAR (RAR, desktop) | Offered only when WinRAR is there. The password then appears on the command line while it runs. |

## Making an AppImage

![The compress dialog with AppImage chosen](images/en/appimage.png)

With **AppImage** as the **Format**, a folder with a Linux program becomes a single file that runs. It can be made on Windows and on the web too.

1. Add the one folder that holds the program with **Add folder**. What is in it becomes the top of the AppImage.
2. Check the **Program to start**. When there is only one it is chosen for you. An `AppRun` in the folder is used as it is.
3. Set the **Application name**, **Icon** (PNG, SVG, XPM) and **Architecture** if you need to, and press **Compress**.

- `AppRun`, the `.desktop` file and the icon are made when missing.
- Libraries the program needs are not looked for. Put them in the folder first, in `usr/lib` for instance.
- A folder extracted on Windows may have lost its symbolic links. Make the AppImage on Linux when the program uses them.
- After copying a file made on Windows to Linux, allow it to run: `chmod +x name`.
- The contents of a finished AppImage cannot be edited. Change the folder and make it again.

## Splitting

![Setting the part size](images/en/split.png)

Tick **Split into volumes** to make the archive in several parts (shown only for formats that can be split). Pick a **Part size**, or choose **Custom** and set a number and unit (B, KB, MB, GB). The − and + buttons move 10 MB at a time in MB, or type in the box. No part will be larger.

| Format | Files made |
|---|---|
| ZIP, WinZip style | `name.z01`, `name.z02`, …, `name.zip` (64 KB or more) |
| ZIP, 7-Zip style | `name.zip.001`, `name.zip.002`, … |
| 7z, TAR family, GZ, BZ2, XZ, ZST | `name.7z.001`, `name.7z.002`, … |
| RAR | `name.part1.rar`, `name.part2.rar`, … |

WinZip-style ZIP and RAR parts can come out slightly under the size because of their headers. The others are exactly that size, except the last.

Opening **any** part opens the whole set. They must be in one folder; in the web version, select all the parts together. A split archive is read-only: convert it to one file to change it.

## Extracting

![The extract dialog](images/en/extract.png)

**Extract** (Ctrl+E) asks where and what. The ▾ beside it has **Extract here** and **Extract to named folder**. You can also select several archives in the file list and extract them all.

- **If a file exists**: ask, overwrite, skip, keep both renamed, rename the existing file, or only with newer.
- **Skip a doubled top folder**: when the archive holds a single top folder named like the destination, `report\report\…` is not made. **Extract to named folder** follows this setting too.
- **No subfolders**: everything into one folder.
- **Keep damaged files**: normally they are removed.

Paths trying to leave the destination are skipped and links are not created; the result window counts them.

Linux **AppImage** programs and the **SquashFS** images they are built on (.sqsh, .sfs, .snap) open and extract too (read-only). The program is never run: only the files inside are taken out.

## Changing an archive

![An open archive](images/en/archive.png)

With an archive open: **Add**, **Delete** (Del), rename (F2), **New folder** on the right-click menu, and the comment under **Info**. The whole archive is rewritten, so big ones take a while. If that fails or you cancel, the original is untouched.

## Update

![The update dialog](images/en/update.png)

**Commands → Update** (Ctrl+U) refreshes the open archive from files on disk. Add files or folders and choose a mode.

| Mode | What it does |
|---|---|
| Add and replace | Puts every file in, replacing those with the same name. |
| Newer only | Puts in files the archive lacks, and those newer than its copy. |
| Existing only | Replaces files already in the archive with newer copies. |
| Synchronize | Makes the archive match the disk, deleting entries no longer there. |

When nothing changes, the archive is left untouched. Afterwards it tells how many were added, replaced and deleted.

## Find and compare

![Search results](images/en/find.png)

- **Find in archives** (Ctrl+Shift+F): searches archives, or folders (and the archives in their subfolders), by name (`*`, `?`) or by **containing text**. Results go to the Search results tab of the bottom panel; double-click one to go to it inside its archive, selected.
- **Compare**: two archives, or an archive and a folder. Contents are compared by CRC and shown as same, different, left only and right only.

## Test and repair

- **Test** (Ctrl+T) unpacks everything to check it, writing nothing to disk.
- **Repair**: for ZIP, scans what is left and writes what it can save to `name.repaired.zip`. RAR needs a recovery record. The original is left alone.

## Convert

**Convert** remakes the open archive in another format. You can set new splitting and a new password.

## Tools

![The tools menu](images/en/tools.png)

- **Checksums**: CRC32, CRC64, MD5, SHA-1, SHA-256, SHA-512, BLAKE3 for files or folders.
- **Checksums inside the archive**: of the files in an archive (the selected ones, or all), without extracting.
- **Save listing report** (File menu): the archive's listing as HTML, text or CSV.
- **Split / join a file**: cuts any file into `.001`, `.002` … and back. 7-Zip can join them too.
- **Benchmark**: measures compression speed in memory.
- **Make self-extracting**.

## Keys

| Key | Action | Key | Action |
|---|---|---|---|
| Ctrl+O | Open | Enter | View |
| Ctrl+N | Compress | Backspace | Up |
| Ctrl+E | Extract | Del | Delete |
| Ctrl+T | Test | F2 | Rename |
| Ctrl+F | Find by name | F5 | Refresh |
| Ctrl+A | Select all | Alt+Enter | Info |
| Ctrl+I | Invert selection | Esc | Select none |
| Ctrl+U | Update | Ctrl+W | Close the archive |
| Ctrl+Shift+F | Find in archives | Ctrl+, | Settings |
| F1 | User's guide | Ctrl+Shift+N | New window (separate copy) |

**Help → Keyboard shortcuts** lists them too.

## Right-click menus

Right-click almost anywhere for a menu that fits the spot.

- **Left panel**: a folder (open, compress, find here, favorites, show in folder, copy path), an archive in the tree (open, extract, extract here, extract to named folder, test, repair, favorites, show in folder, copy path), favorites and recent files (open, new window, remove from the list, copy path). On an empty spot: refresh, show hidden files, fold the panel.
- **Center list** (an open archive): on an item, open, extract, rename, delete and so on; on an empty spot, new folder, add files or a folder, extract all, test, select all, invert selection, up one level, refresh, copy path.
- **Right panel**: copy the selected text, copy all properties or the preview, open with the default program, switch between properties and preview, fold the panel.
- **Bottom panel**: copy a log line or the whole log, go to a search result, copy its entry or archive path, clear, fold the panel.

## Printing

**Print** at the top of the user's guide window opens the print window. On the left choose the printer, copies, paper (A4, A3, A5, B5, Letter, Legal), orientation, margins (narrow, normal, wide or custom: top, bottom, left and right in mm), scale, text size, page range, colour or greyscale, header and footer, page numbers and background colours; the preview on the right changes at once and shows exactly the pages that will print. **Print** sends them straight to the chosen printer; **Save as PDF** saves the same pages as a PDF file.

## Several copies at once

You can run several copies of the program at once, each window in a process of its own. Start it again from its shortcut, or use **File → New window** (Ctrl+Shift+N). Closing one window leaves the others running.

## Settings

![The settings window: General](images/en/settings-general.png)

Settings is a window of its own, and changes apply at once. Every number is set with − value unit +, or typed into its box.

- **General**: language, interface size, confirm deletes, show hidden files, the file manager's right-click menu, open Windows default apps.
- **Start screen**: show it at start, reset the card arrangement, the moving background, transparency, motion speed, random at start, auto change and its interval.
- **Extracting**: when a file exists, name encoding, making a folder, opening it afterwards, keeping damaged files.
- **Compressing**: default format, level and part size, ZIP split style and encryption, solid, already compressed files.
- **Appearance**: the custom theme's colours and the 40 themes.

![The settings window: Start screen](images/en/settings-start.png)

## Themes

![The theme menu](images/en/themes.png)

The palette button on the toolbar goes to the next theme. The dropdown beside it shows the current theme's name and opens the full list, which can reach past the window's edge. From the top: **Automatic** (follows the system), **Custom theme** and **Settings**, the 20 dark themes, the 20 light themes; dark and light each in two columns.

![The settings window: Appearance](images/en/settings.png)

Choose the custom theme's background, panel, text and accent colours in the top row of **Settings → Appearance**. Each choice applies to every window at once.

## The web version

Your files never leave the browser. It works in memory, so jobs above about 1.5 GB may fail. Results are saved as downloads; extracted files can be downloaded as one ZIP or, in browsers that allow it, saved to a folder. Folder browsing and self-extracting archives are desktop only.

## File associations

Installing registers ZIP, 7Z, RAR, TAR, GZ, BZ2, XZ, ZST, CAB, ISO and 001, each with its own icon. If another program is already your default, Windows keeps that choice: right-click a file and use **Open with** to choose MyZipMaster.

## The right-click menu and default app

Installing adds **Compress with MyZipMaster** to the Windows File Explorer's right-click menu, and on archives a **MyZipMaster** item with Open, Extract here, Extract to a folder and Test. On Windows 11 they are under **Show more options**. Turn them off and on in **Settings → General**. On Linux (Dolphin, Nautilus) and macOS (Finder Quick Actions) they appear when that setting is turned on; turn it off before removing the program.

Windows does not let a program make itself the default. Press **Settings → General → Open Windows default apps** and choose it there.

## When something goes wrong

![The error window](images/en/error.png)

A window shows what happened in detail. **Copy the error details** copies the program version, the time, the system, the error code and the details, ready to paste.

## Not supported

PKWARE strong encryption in ZIP, some rare 7-Zip filters, and changing split sets without converting them first.
