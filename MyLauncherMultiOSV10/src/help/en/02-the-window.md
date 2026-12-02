# The window

From top to bottom: **menu bar → toolbar → left panel · list · properties panel → jobs panel → status bar**.

![The parts of the window](images/main-window.png)
*Figure: the MyLauncher window*

## Menu bar

The window has no OS title bar: the top row is the title bar. Drag the name or an empty part to move the window; double-click an empty part to maximise it. **Start** (the house) shows the start screen.

| Menu | Contains |
|---|---|
| File | Add repository, refresh, mark new programs as seen, settings, build tools, exit |
| Edit | Undo, redo (program settings) |
| Program | Install · update · build · run · uninstall · cancel of the chosen program, folders, favourite · hide |
| View | The views, grid / list, toolbar · status bar · panels, programs for other OSes · hidden ones |
| Help | User's guide (<kbd>F1</kbd>), GitHub, about |

![The Program menu](images/menu-app.png)
*Figure: the Program menu*

The three panel buttons at the right fold the left, right and bottom panels; then minimise · maximise · close.

## Toolbar

| Button | Does |
|---|---|
| Repository | Add a repository |
| Refresh | Read every repository again for new programs and updates, and compare the installed programs (in the background, <kbd>F5</kbd>) |
| Install / Update / Reinstall | Fetch, build and install the chosen program |
| Build | Build without installing |
| Run · Uninstall · Cancel | Run or uninstall the installed program, cancel the running job |
| Undo · Redo | Program settings |
| Search · kind · sort · grid/list | Filter and lay out the list |
| Theme · language · settings · about | At the right end |

In a narrower window the labels of the less used buttons go first, then all of them; the icons always stay.

The ▾ next to the theme opens the theme list. On the desktop it may reach beyond the window and is moved to stay inside the screen.

![The theme list](images/theme-menu.png)
*Figure: dark and light themes side by side*

## Left panel

At the top the **views**: All programs · New programs · Installed · Updates · Favourites · Jobs, with counts (new programs, updates and jobs as coloured badges). Below them the **repositories**: a click shows only that repository's programs; a right-click scans it again, opens it on GitHub or removes it.

## The list

The programs of the view as cards (grid) or a table (list): icon, name, kind (Tauri · Electron · .NET …), repository version, folder and badges (new · installed · update · running · failed · not for this OS).

![List view](images/catalog-list.png)
*Figure: the list view*

- A click picks a program (shown in the properties panel); an installed one **runs with a double-click**.
- A right-click opens the Program menu.

## Properties and jobs panels

The **properties panel** at the right is the chosen program's state and settings — [Install · build · run](04-install-build-run.md). The **jobs panel** at the bottom shows the jobs and their live log — [Progress window and jobs](05-progress-and-jobs.md). Both fold from their header or from the panel buttons on the menu bar.

## Status bar

A message at the left; at the right the running job (with a progress bar), counts, updates and new programs (a click opens their view), the last and the next check. Drag the dotted grip at the lower right to resize the window.
