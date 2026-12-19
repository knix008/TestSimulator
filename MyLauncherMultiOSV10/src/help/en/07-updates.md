# Updates

## Checking

MyLauncher checks every repository at the interval in **Settings › Updates** (60 minutes by default) and at start (can be turned off). **Refresh** on the toolbar or a view's head, or <kbd>F5</kbd>, checks at any time. The installed programs are also compared with the repositories in the background every minute.

![Update settings](images/settings-updates.png)
*Figure: Settings › Updates*

- When a repository did not change, a check sends GitHub one short question.
- When it did, the file list is read again for **new programs** and **changed programs**.
- A program MyLauncher installed has an **update** when the program files in its folder differ from the ones installed.
- A program installed another way is compared by version number; with the same number, by when it was installed and when it last changed in the repository. A change within 15 minutes after the installation counts as the one installed.
- Changes to documents (`.md`, `doc`), videos and tests only are no update.

## The Updates view

![Updates](images/updates.png)
*Figure: programs with updates*

The buttons in the head choose how the programs are shown.

| Way | Shows |
|---|---|
| Large icons | Icon and name only |
| Tiles | Icon, name, versions, the update button |
| List | One per row with versions, date and automatic update (default) |
| Details | A table with columns |

The **slider** next to them (or − / +) changes the size; each way remembers its own.

Every row of the list shows installed version → repository version, when it changed, its automatic update and an **Update** button. **Update all** goes through them one after another.

## Automatic update

Chosen per program in Properties › Updates:

| Setting | Does |
|---|---|
| Off | No notice (still listed under Updates) |
| Notify | The Updates view and a notice (default) |
| Install | Fetched, built and installed right at the check — the progress window opens |

With **Automatic updates install without the installer window**, installers that allow it (NSIS `/S`, MSI `/passive`) run without their window; otherwise you go through it.

The default of new programs is in **Settings › Updates › Automatic update of new programs**.
