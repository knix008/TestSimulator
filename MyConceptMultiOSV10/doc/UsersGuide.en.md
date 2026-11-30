# MyConcept User's Guide

MyConcept is an all-in-one workspace for notes, documents, wikis and databases. You write in **blocks** and organize with **databases**. It works the same as a desktop app on Windows, macOS and Linux and in a web browser.

![The MyConcept window](images/en/window.png)

New here? Follow the [Tutorial](Tutorial.en.md) first. Inside the program, **Help › Tutorial** (F11) gives a guided tour over the real window.

**Tutorial video**: a silent, captioned video walks through the main features — [MyConcept-Tutorial.en.mp4](video/MyConcept-Tutorial.en.mp4). Run `npm run tutorial:video` to make it again.

## 1. Installing and running

### Building the installers

Building from source needs Node.js 20 or later and Rust (rustup). In the project folder run:

```
npm install
npm run build:win     (Windows: NSIS installer .exe)
npm run build:mac     (macOS: .dmg)
npm run build:linux   (Linux: .deb · .rpm · .AppImage)
npm run build:all     (everything this operating system can build)
```

The installers are copied to `release/` and to the project root with names like `MyConcept-Setup-<version>.exe` and `MyConcept-<version>-<arch>.dmg`. Tauri does not cross-compile: build Windows installers on Windows, macOS on macOS and Linux on Linux.

### Installing

- **Windows**: run the installer and choose its language (한국어/English). An earlier MyConcept is removed completely first, and the installer asks whether to delete the earlier user data (settings, recent files, background pictures, window position). **The workspace in your Documents folder (`MyConcept\workspace.db`, an earlier `workspace.myconcept`, backups) is never deleted.**
- **macOS**: open the `.dmg` and drag MyConcept to Applications.
- **Linux**: install the `.deb` (`sudo apt install ./MyConcept-….deb`) or `.rpm`, or make the `.AppImage` executable.

`.myconcept` (workspace) and `.mctpl` (page template) files open in MyConcept on a double-click.

### On the web

Serve `npm run dev` (development server) or the `dist/` folder made by `npm run build:web`. On the web the workspace is kept in the browser's storage (IndexedDB) and popups open as floating panels in the page.

## 2. The window

![Start page](images/en/start-page.png)

| Part | What it does |
|---|---|
| Menu bar | Program name, version and workspace name, **Home**, the File, Edit, Insert, Format, Page, View and Help menus, and the window buttons. Drag an empty part to move the window; double-click to maximize. |
| Toolbar | Frequent commands: new page, export, print, undo, search, templates, insert blocks, formatting, favorite, comments, right panel, and at the right end tutorial, theme, language, settings and about. Hover an icon to see its name and shortcut at once. |
| Sidebar | The workspace menu and every page (chapter 3). `Ctrl+\` hides and shows it. |
| Tabs | One tab per open page. Middle-click closes a tab; the mouse wheel scrolls them. |
| Top bar | Back and forward, the page's path, when it was last edited, comments, page history, favorite and the ⋯ page menu. |
| Right panel | Outline, comments, backlinks and info (chapter 9). |
| Status bar | Notices, words/characters/blocks, the save state, workspace, theme, language, zoom and clock. |

![Toolbar](images/en/toolbar.png)

![Top bar](images/en/topbar.png)

![Status bar](images/en/statusbar.png)

### The start page

The start page (**Home**, or `Alt+Home`) shows cards over a moving background: **Quick actions** (new page, search, templates, import, open workspace, trash, tutorial, theme, language, settings, about, exit), **Continue** (recent pages, favorites, recent workspaces), **Start from a template**, **Theme** and **Moving background**. Drag a card by its handle; drag the lower right corner to resize it. **Arrange cards** places them again without gaps. Turn off **Show this page at start** to start on your last pages instead.

![Template card](images/en/start-templates.png)

## 3. Workspaces

A workspace holds every page, database and uploaded picture or file.

- **Desktop**: stored in a **database**. By default that is the **SQLite3** file `Documents\MyConcept\workspace.db` (`~/Documents/MyConcept/` on macOS and Linux); Settings › **Database** switches to **MySQL, MariaDB, PostgreSQL or SQL Server**. One database can hold several workspaces. A `workspace.myconcept` file of an earlier version moves into the database on the first start (the file stays).
- **Web**: saved in the browser's IndexedDB. The browser keeps one workspace, so download a copy now and then with **File › Save workspace as…**.

### Automatic saving and backups

There is no save button to press. Every change is saved about a second later (only the pages that changed are written); the status bar shows **Unsaved → Saving… → Saved**. `Ctrl+S` (**Save now**) saves at once. Closing the window finishes saving first.

At an interval (60 minutes by default, **Automatic backup** in Settings › Workspace or Settings › Database) the desktop app writes the whole workspace as a `.myconcept` file into `Documents\MyConcept\backups\` (20 kept by default), whichever database you use. Settings › Workspace has **Back up now** and **Restore** for each backup; restoring keeps the current contents as a new backup. A damaged file is kept aside as `….damaged-<time>` and never overwritten.

### Opening, switching, creating

Click the workspace name at the top of the sidebar for its menu: **Workspace settings**, **Members**, **Switch workspace…**, **New workspace…**, **Open workspace file…**, **Save as…**, **Export everything (ZIP)…**. The same commands are in the **File** menu (`Ctrl+O` open workspace, `Ctrl+Shift+S` save workspace as).

- **Switch workspace** lists the workspaces in the current database.
- **New workspace** asks for a name and creates one in the same database.
- **Open workspace file** **imports** a `.myconcept` file into the database (as a new workspace).
- **Save as** **exports** the whole workspace to a `.myconcept` file; the database stays as it is.

### Database (Settings › Database)

| Item | What it does |
|---|---|
| Kind | SQLite3 (default), MySQL, MariaDB, PostgreSQL, SQL Server |
| SQLite file | The file. **Browse** picks a new or existing file; **Default file** goes back to `Documents\MyConcept\workspace.db`. |
| Server, port, database name, user, password | A server database's connection. An empty port means the default (3306, 5432, 1433). |
| Save the password | On: kept on this computer. Off: remembered for this run only, and asked for at the next start. |
| Test connection | Connects and shows the server version; the tables are created if missing. |
| Create database | Creates the named database on the server when it does not exist (utf8mb4 on MySQL/MariaDB). |
| Connect to this database | Switches to the database above: opens its workspace; when it has none, asks whether to move the current one there or create a new one. |
| Move current workspace to this database | Copies the whole current workspace there and continues there. The copy in the earlier database stays. |
| Workspaces in this database | **Open**, delete forever (the trash button; not the open one), **New workspace**, **Import file**, **Export to file**, **Refresh** |
| Live sync | Receive changes from other windows and people (on), check every 1–60 s (2 s by default) |
| Backups | Automatic backup, backups to keep, Back up now |

Changing the values alone does not move anything: the workspace keeps being saved to "In use" until you press **Connect** or **Move**. When the database cannot be reached at start, that run uses the default SQLite file and the status bar shows **Temporary storage** (click it for Settings › Database).

### Several windows, several people (live sync)

Several MyConcept windows, or several people on the same database (the same SQLite file or the same server), can **edit one workspace at the same time**.

- What another window or person saves shows up here within seconds (every sync interval). Only changed pages travel.
- The right of the top bar shows **who else is here**; people on the page you are looking at get a highlighted ring.
- When two people change the same page at once, yours stays and theirs goes into that page's **history**, where you can bring it back.
- Inbox notifications made on both sides are all kept. "This is me", favourites and recently visited are kept per person (per computer).

### Local API and web clipper (Settings › API)

A REST API like Notion's that lets other programs read and write the workspace. It is off by default; when on, only this computer (`127.0.0.1`) can reach it (port 17650 by default).

- Every request needs an `Authorization: Bearer <token>` header. The token is made when you first turn the API on; **New token** replaces it.
- Endpoints: `GET /v1/workspace`, `GET /v1/search?query=…`, `GET/PATCH/DELETE /v1/pages/{id}`, `POST /v1/pages`, `GET/PATCH /v1/blocks/{id}/children`, `POST /v1/databases/{id}/query`, `POST /v1/clip`. Blocks and properties use the Notion API's shapes (`paragraph`, `heading_1`, `to_do`, `rich_text` …).
- What the API writes shows up in open windows right away through live sync.
- **Web clipper**: save the address copied with **Copy bookmarklet** as a browser bookmark; pressing it on a web page brings that page (or the selected text) in as a new page.
- **Shared forms**: answers from a shared database form page arrive without a token at `POST /v1/forms/{database}/{view}` and become rows (required fields are checked).
- A site **published to the web** can be read at `http://127.0.0.1:17650/site/<address>/` while the API is on (its files are in `Documents\MyConcept\sites\<address>`).

Example:

```
curl -X POST http://127.0.0.1:17650/v1/pages -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d "{\"parent\":{\"section\":\"private\"},\"title\":\"Hello\"}"
```

### Members

People added in Settings › Workspace › **Members** are used for `@` mentions, Person properties, comment authors and created/edited by. **This is me** picks the current user.

## 4. Pages

![Sidebar](images/en/sidebar.png)

The sidebar has **Favorites**, **Workspace** and **Private** sections. ▸ before a page shows its sub-pages; hovering a row shows ⋯ (page menu) and + (add a page inside).

| To… | Do this |
|---|---|
| Make a page | **New page** at the bottom of the sidebar, the toolbar's new page, `Ctrl+N`. + beside a section title makes one there. |
| Make a sub-page | + on a page row, or `/page` inside a page. A sub-page shows as a link block in its parent. |
| Move | Drag in the sidebar: between two pages (order), onto a page (inside it), onto a section title, onto Favorites. Or ⋯ › **Move to…**, **Move to section**. |
| Rename | Click the title and edit. Double-click a sidebar row or ⋯ › **Rename** also works. |
| Favorite | ☆ in the top bar, `Ctrl+Shift+F`, ⋯ › **Add to favorites**. |
| Duplicate | ⋯ › **Duplicate**: sub-pages and databases are copied too. |
| Delete, restore | ⋯ › **Delete** moves to the trash. The sidebar's **Trash** has **Restore**, **Delete forever** and **Empty the trash**. |
| Open in a new tab | `Ctrl`+click, ⋯ › **Open in new tab**. |

![Trash](images/en/popup-trash.png)

### How a page looks

Hover above the title for **Add icon**, **Add cover** and **Add comment**.

- **Icon**: an emoji (search, groups, recent, random) or an uploaded picture. Click the icon again to change or remove it.
- **Cover**: a colour, a gradient, a picture link or an uploaded picture. **Reposition** on the cover drags the picture up or down.
- The **Page** menu: **Full width**, **Small text**, **Font** (Default, Serif, Mono), **Lock page** (a locked page cannot be edited).

![Icon picker](images/en/popup-emoji.png)

### History, backlinks, comments

- **Page history** (the clock in the top bar): while a page is edited, its earlier state is kept at an interval (10 minutes by default; up to 40 per page). Pick a version, preview it and **Restore this version**. A restore can be undone with `Ctrl+Z`.
- **Backlinks**: when other pages mention or link this page, "n backlinks" shows under the title.
- **Comments**: on the whole page (**Add comment** under the title) or on a block (block menu › **Comment**, `Ctrl+Shift+M`). Reply, **Resolve** and delete. The right panel's **Comments** tab lists them all.
- **Copy link**: ⋯ › **Copy link** copies a `myconcept://page/…` address. Pasted as a link in a page, it opens that page.

## 5. The block editor

Pages are made of blocks. Click anywhere and type; `Enter` makes a new block.

![Block examples](images/en/blocks-examples.png)

### Adding blocks

- Type `/` on an empty line for every block. Keep typing to filter (`/table`, `/todo`), then `↑` `↓` `Enter`.
- **+** left of a block adds a line below and opens the `/` menu (`Alt`+click adds above).
- The toolbar's block buttons and the **Insert** menu add below the block with the caret.

![The / menu](images/en/slash-menu.png)

| Block | Name in the / menu | Markdown shortcut |
|---|---|---|
| Text | Text | — |
| Page (sub-page) | Page | — |
| To-do list | To-do list | `[]` + space (`[x]` checked) |
| Heading 1 · 2 · 3 | Heading 1 · Heading 2 · Heading 3 | `#` · `##` · `###` + space |
| Table (simple) | Table | — |
| Bulleted list | Bulleted list | `-` `*` `+` + space |
| Numbered list | Numbered list | `1.` + space |
| Toggle list | Toggle list | `>` + space |
| Quote | Quote | `"` + space |
| Divider | Divider | `---` |
| Link to page | Link to page | — |
| Callout | Callout | — |
| Toggle heading 1 · 2 · 3 | Toggle heading 1 · 2 · 3 | `>#` `>##` `>###` + space |
| Image · Video · Audio · File | Image · Video · Audio · File | — |
| Code | Code | ` ``` ` |
| Web bookmark · Embed | Web bookmark · Embed | — |
| Database views | Table view · Board view · Gallery view · List view · Calendar view · Timeline view · Chart view | — |
| Linked database | Linked view of database | — |
| Full-page database | Database - Full page | — |
| Table of contents | Table of contents | — |
| Block equation | Block equation | `$$` + space |
| Columns | 2 columns · 3 columns · 4 columns | — |
| Breadcrumb | Breadcrumb | — |
| Button | Button | — |
| Synced block | Synced block | — |
| Inline: Mention a page · Date or reminder · Mention a person · Inline equation · Emoji | same names | `@`, `[[`, `$$…$$`, `:name` |

Markdown shortcuts can be turned off in Settings › Editor › **Markdown shortcuts**.

### Formatting text

Formatting happens as you type: `**bold**`, `*italic*` (or `_italic_`), `` `code` ``, `~~strike~~`, `$$x^2$$` (inline equation), `[text](https://address)` (link). With Settings › Editor › **Close brackets and quotes automatically** on, `->` `<-` `=>` `<=` `>=` `!=` `(c)` `--` become → ← ⇒ ≤ ≥ ≠ © —.

Select text and the **selection toolbar** appears above it: Turn into (block type), Link, Bold, Italic, Underline, Strikethrough, Inline code, Make an equation, Text and background color, Clear formatting, Comment.

![Selection toolbar](images/en/selection-toolbar.png)

| Shortcut | Formatting |
|---|---|
| `Ctrl+B` · `Ctrl+I` · `Ctrl+U` | Bold · Italic · Underline |
| `Ctrl+Shift+S` | Strikethrough |
| `Ctrl+E` | Inline code |
| `Ctrl+K` | Link (paste a URL or search pages) |
| `Ctrl+Shift+H` | Apply the last colour used |

### Mentions, page links, emoji

- `@`: mention a page, a person or a date (Today, Tomorrow, Yesterday, Pick a date…). If the page doesn't exist, **New sub-page "…"** creates it.
- `[[`: insert a link to a page.
- `:` followed by two or more letters (`:smile`, `:heart`): choose an emoji.

A page mention shows the page's current title and icon; click it to go there.

![@ menu](images/en/mention-menu.png)

### Block handle and selecting blocks

Hover a block to see **+** and the **⋮⋮** handle on its left.

- **Click ⋮⋮** for the block menu: Delete, Duplicate, Turn into, Turn into page, Copy link to block, Copy as Markdown, Move to (another page), Comment, Color. The search box at the top filters the menu.
- **Drag ⋮⋮** to move the block; a blue line shows where it goes. Drop at the **left or right edge** of another block to make **columns**; drop inside a toggle to put it there; drop on a page in the sidebar to move it to the end of that page.
- **Select several blocks**: drag a rectangle from the page margin, or `Esc` (select the current block), `Shift+↑/↓`, `Shift`+click, `Ctrl+A` twice. Selected blocks take `Delete`, `Ctrl+C`/`Ctrl+X` (also copied as Markdown), `Ctrl+D`, `Tab`, colours and Turn into together.

![Block menu](images/en/block-menu.png)

### Keyboard

| Key | Action |
|---|---|
| `Enter` / `Shift+Enter` | Split the block / line break inside it |
| `Enter` on an empty list item | End the list (turn into text or outdent) |
| `Backspace` at the start | Turn into text → outdent → join with the line above |
| `Delete` at the end | Join the next line |
| `Tab` / `Shift+Tab` | Indent / outdent |
| `Ctrl+Enter` | Check a to-do, open or close a toggle |
| `Ctrl+D` | Duplicate the block |
| `Ctrl+Shift+↑` / `↓` | Move the block up / down |
| `Ctrl+Alt+0` … `9` | Turn into: 0 text, 1·2·3 headings, 4 to-do, 5 bullet, 6 numbered, 7 toggle, 8 code, 9 page |
| `↑` `↓` `←` `→` | At a block's edge, move to the next block |
| `Esc` | Select the block (again to clear) |

### Block by block

- **To-do list**: click the box or press `Ctrl+Enter`.
- **Toggle / toggle heading**: ▸ opens and closes it. `Enter` at the end of an open toggle makes a line inside it.
- **Callout**: click the icon to change it; block menu › Color sets the background.
- **Table**: click a cell to type. `Tab` moves to the next cell (a new row after the last), `Enter` to the cell below. Hovering shows add-column and add-row buttons, and handles on the first row and column for insert, move, duplicate, clear, delete and **Header row / Header column**. Drag a column border to resize it.
- **Code**: the language button (Plain text, Bash, C, C++, C#, CSS, Diff, Go, HTML, Java, JavaScript, JSON, Kotlin, LaTeX, Lua, Markdown, Mermaid, PHP, PowerShell, Python, R, Ruby, Rust, Scala, Shell, SQL, Swift, TOML, TypeScript, XML, YAML) colours the code. `Tab`/`Shift+Tab` indent; **Wrap lines** and **Copy code** buttons; block menu › **Add caption**.
- **Block equation**: click it and type TeX; the preview draws as you type (fractions `\frac{a}{b}`, roots `\sqrt[3]{x}`, scripts `x_i^2`, Greek letters, `\sum` `\int` `\lim`, matrices `\begin{pmatrix}…\end{pmatrix}`, `cases`, `aligned`, `\mathbb{R}`, `\text{…}` …).
- **Image · Video · Audio · File**: **Choose a file** to upload, or paste a link. Dropping files on the page or pasting a picture works too. Drag an image's side handles to resize it; its ⋯ menu aligns, captions, replaces, downloads and deletes. Double-click an image to view it large. YouTube and Vimeo links play as video.
- **Web bookmark · Embed**: a web address becomes a bookmark card (title, description, address) or a framed web page. Pasting just an address into a page offers **Keep as a link / Create bookmark / Create embed**.
- **Columns**: drag the gap between columns to resize them; block menu › **Unwrap columns** puts them back in one line.
- **Table of contents · Breadcrumb**: show the headings and the page's location automatically.
- **Button**: in ⚙ (Button settings) name it and turn on **Show template blocks (edit them)** to write the blocks it inserts. Pressing the button adds a copy of them below it.
- **Synced block**: write inside the original, press **Copy and sync**, and paste it into another page: the same content shows there (edit it in the original).

### Pasting and undo

- Text pasted from other apps (HTML, Markdown, several lines) becomes headings, lists, tables and code blocks.
- `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) undo and redo across the workspace. Continuous typing undoes in one step.
- `Ctrl+F` (**Find in page**) highlights matches in the page.

## 6. Databases

A database is **a table whose rows are pages**. The same data can be shown in several **views**: table, board, list, gallery, calendar, timeline and chart.

- **Inline database**: a block in a page (`/table view`, `/board view` …). Change its title and icon at its top left.
- **Full-page database**: a page that is a database (`/database - full page`, **File › New database**).
- **Linked view of database**: shows a database from elsewhere in this page with views (filters, sorts) of its own. The data is the same.

![Board view](images/en/db-board.png)

### The toolbar

![Database toolbar](images/en/db-toolbar.png)

View tabs (drag to reorder, double-click to rename, + **Add a view**), then **Filter**, **Sort**, **Group** (boards), search, **View settings**, the ⋯ database menu and **New** ▾ (templates). Active filters and sorts show as small pills under the toolbar; click one to change it.

### Rows

- **New**, or **+ New** at the bottom of a table or a board column, adds a row. A row made in a filtered view starts with the filter's values (for example the status "In progress").
- **Open** beside a row title opens the row page beside the page (**Side peek**), in the middle (**Center peek**) or as a full page (Settings › Editor › **Open database items in**, view settings › **Open pages in**). Properties are at the top of a row page; below them write blocks as on any page.
- In a table, drag a row by its handle to reorder (when the view has no sorts). Select a cell and move with the arrow keys; `Enter` edits, `Delete` clears, `Ctrl+C`/`Ctrl+V` copy and paste values.

![A row opened in side peek](images/en/db-peek.png)

### Property types

Click a column header (or a property name on a row page) for its name, type, type settings, filter and sorts, Hide in view, Insert left/right, Duplicate property and Delete property. Changing the type converts the values.

| Type | Holds |
|---|---|
| Title | The row's name (one per database) |
| Text | Formatted text |
| Number | Format (number, comma, percent, won, dollar, euro, yen, pound, yuan, rupee), decimal places, show as number, bar or ring |
| Select · Multi-select | Coloured options. Type a new name in a cell and "Create" it. Each option: name, colour, delete |
| Status | Options in To-do / In progress / Complete groups |
| Date | Calendar picker, end date, include time, date format |
| Person | Workspace members |
| Files & media | Uploaded files or links, picture previews |
| Checkbox | Click to toggle |
| URL · Email · Phone | Button to open, mail or call |
| Formula | Computed from other properties (below) |
| Relation | Links rows of another (or the same) database, optionally two-way |
| Rollup | Collects a property of the related rows and computes |
| Created time · Created by · Last edited time · Last edited by | Filled in automatically |
| ID | A prefix and a running number (BUG-12), automatic |

### Views

| View | Highlights |
|---|---|
| Table | Column widths, wrap cells, **Calculate** at the bottom, groups |
| Board | Columns by status, select and more. Drag a card to another column to change its value; drag columns to reorder; hide and collapse groups |
| List | One line per row |
| Gallery | Card preview (None, Page cover, Page content, Files & media), card size |
| Calendar | A month by a date property. Drag a card to another day; + on a day adds a row for it |
| Timeline | Bars from start to end dates. Drag a bar to move it, its ends to change the dates; scale Day/Week/Month; today line |
| Chart | Vertical bar, Horizontal bar, Line, Pie, Donut. X axis property, Y axis (count, or sum/average/min/max of a number), sort, legend |

![Table view](images/en/db-table.png)

![Calendar view](images/en/db-calendar.png)

![Timeline view](images/en/db-timeline.png)

![Gallery view](images/en/db-gallery.png)

![Chart view](images/en/db-chart.png)

**View settings** (⚙) set the layout, which properties show and in what order, grouping, card preview, the calendar's date property, the timeline's start and end dates and scale, chart settings, how pages open, wrapping, page icons and the load limit.

### Filter, sort, group, calculate

- **Filter**: a property, a condition (contains, is, is empty, >, ≤, is before, is after, is within …) and a value. Dates also take relative values (today, tomorrow, yesterday, one week ago …). With several rules choose **And / Or**.
- **Sort**: several sorts; drag to change their priority. Empty values always come last.
- **Group**: the group property, the date unit (day, week, month, year), hide empty groups.
- **Calculate**: click the cell under a table column: count all, count values, count unique, count empty, percentages, sum, average, median, min, max, range, checked, earliest/latest date, date range.

![A table with calculations](images/en/db-calc.png)

### Formulas

A formula property computes a value from the row's other properties. `prop("Name")` reads a property. In the formula editor, click a property or a function to insert it; the first row's result shows as a preview.

```
prop("Price") * prop("Qty")
if(prop("Done"), "✅", "⏳")
dateBetween(prop("Due"), today(), "days")
prop("Tags").length()
lets(a, 2, b, 3, a * b)
```

Operators: `+ - * / % ^`, comparisons `== != > < >= <=`, logic `and or not` (or `&& || !`), `condition ? a : b`, lists `[1, 2, 3]`. `x.f(a)` is the same as `f(x, a)`.

| Group | Functions |
|---|---|
| Logic | `if` `ifs` `and` `or` `not` `empty` `equal` `unequal` |
| Text | `length` `concat` `join` `contains` `test` `match` `replace` `replaceAll` `lower` `upper` `trim` `repeat` `substring` `slice` `split` `format` `toNumber` `link` `style` |
| Numbers | `add` `subtract` `multiply` `divide` `mod` `pow` `abs` `sqrt` `cbrt` `exp` `ln` `log10` `log2` `sign` `ceil` `floor` `round` `min` `max` `sum` `mean` `median` `pi` `e` |
| Lists | `at` `first` `last` `sort` `reverse` `unique` `includes` `count` `map` `filter` `find` `some` `every` (`current` and `index` name the item) |
| Dates | `now` `today` `date` `day` `week` `month` `year` `hour` `minute` `dateAdd` `dateSubtract` `dateBetween` `formatDate` `parseDate` `timestamp` `fromTimestamp` `dateStart` `dateEnd` |
| Other | `prop` `let` `lets` `id` |

Date units: `"years" "quarters" "months" "weeks" "days" "hours" "minutes" "seconds"`; `formatDate` patterns use `YYYY MM DD dddd HH mm A` and more. A formula with an error shows ⚠ in its cells and the reason in the editor (A quote is not closed, Unknown function …).

### Relations and rollups

A **Relation** links rows of another database. In its settings choose **Related to**; turning on **Show on … (two-way)** adds the matching relation property to the other database, kept in step. Click a cell to search, link or create rows there.

A **Rollup** collects one property of the related rows and computes (Show original, Show unique values, Count all, Sum, Average, Percent checked …). Example: a project's progress = the share of its linked tasks that are "Done".

![Relation and rollup (Projects & tasks template)](images/en/db-relation.png)

### Database templates

▾ beside **New** lists row templates. **New template** makes a template row whose property values and body (say, a meeting agenda) are filled in ahead; **Set as default** makes every new row start from it. Templates can be edited, duplicated and deleted.

### The database menu (⋯)

**View as full page**, **Duplicate database**, **Export as CSV**, **Merge with CSV** (values go into columns of the same name; missing columns are created with a guessed type), **Lock database** (no property changes), **Delete database**.

## 7. Templates

![Templates](images/en/popup-templates.png)

**Templates** (sidebar, toolbar, start page) shows cards by category (All, Personal, Work, School, Basic). Preview one, then **Create a new page** or **Insert into this page**. There are 18 templates.

| Template | What it has |
|---|---|
| Getting started | Blocks, shortcuts and databases on one page |
| To-do list | Board by status, table, calendar, chart |
| Projects & tasks | Two databases with a relation and a progress rollup |
| Meeting notes | Type, date, attendees and a meeting template |
| Product roadmap | Timeline, board by status, table by team |
| Reading list | Gallery with covers, ratings |
| Journal | Date and mood, calendar and list |
| Team wiki | A wiki of columns and sub-pages |
| Weekly planner | A column of to-dos per day |
| Habit tracker | Checkboxes and a score formula |
| Budget | Income and spending, sums, donut chart by category |
| Content calendar | Publish-date calendar, pipeline board |
| Personal CRM | Contacts and a days-since formula |
| Bug tracker | IDs (BUG-n), severity, board |
| Travel planner | Itinerary table, packing list, booking toggles |
| Lecture notes | Notes by course, a Cornell-style template |
| Recipes | A gallery of dishes |
| Empty database | A table to start from scratch |

To keep a page as a template file use **File › Save page as template file…** (`.mctpl`); opening a `.mctpl` makes a new copy of the page.

## 8. Search

`Ctrl+P` (or **Search** in the sidebar) searches the titles and contents of every page. Results show the path, a snippet and the edit time. `Enter` opens, `Ctrl+Enter` opens in a new tab, and **New page "…"** makes a page when nothing matches.

![Search](images/en/popup-search.png)

## 9. The right panel

The right panel button in the toolbar (`Ctrl+Alt+\`) opens it.

- **Outline**: the heading blocks; click to go there
- **Comments**: every comment of the page (resolved ones too); click to go to the block
- **Backlinks**: pages that mention this page
- **Info**: words, characters (no spaces), blocks, created, created by, last edited, saved versions, sub-pages, the page ID

![Right panel](images/en/right-panel.png)

## 10. Import and export

### Import

**File › Import…**: pick a format, then one or more files. On the desktop you can also drop files on the window.

| Format | Becomes |
|---|---|
| Markdown (.md) | A page. The first `#` heading is its title; tables, code, to-dos, `<details>` toggles, `> 💡` callouts and `$$` equations work |
| Text (.txt) | A text block per line |
| HTML | A page of blocks |
| CSV | A database (the first column is the title; the others get guessed types: number, date, checkbox, URL, email, select, multi-select) |
| ZIP archive | A Notion or Markdown export ZIP; folders become sub-pages, pictures are kept |
| MyConcept workspace (.myconcept) | Every page of that workspace, under a new page |

![Import](images/en/popup-import.png)

### Export

A page's ⋯ › **Export…** (or the toolbar's export) asks for a format.

| Format | Result |
|---|---|
| Markdown | `.md` (works with other apps) |
| HTML | A document for the browser, pictures included |
| PDF | Through the print window to a PDF printer |
| Plain text | `.txt` without formatting |
| CSV | Database rows and properties (for a database) |
| Workspace | Everything in one `.myconcept` |

**Include sub-pages (ZIP)** puts the page and its sub-pages into a ZIP with the sidebar's folders; **Include pictures and files** adds a `files/` folder. **File › Export whole workspace (ZIP)…** saves every page as Markdown and CSV plus the workspace file.

![Export](images/en/popup-export.png)

## 11. Printing

**File › Print…** (`Ctrl+Alt+P`, page ⋯ › Print) opens the print window. On the left choose the printer, copies, range (All pages, This page, Pages), header & footer (title, page numbers, date), paper, orientation, margins and scale; the right side previews the pages. On the Windows desktop **Print** prints straight to the chosen printer with no system dialog; elsewhere the system print dialog opens. Printing from the user's guide and tutorial windows uses the same print window.

![Print window](images/en/popup-print.png)

## 12. Settings

`Ctrl+,` or ⚙ in the toolbar. Changes apply to every window at once; **Restore defaults** puts the settings back.

![Settings](images/en/popup-settings.png)

| Tab | Items |
|---|---|
| General | Language (한국어/English), Reopen the last pages at start, Show the start page at start, Confirm before deleting, Clock in the status bar, Show the status bar, Zoom, Last folder, Start the tutorial |
| Start page | Open the start page, welcome window, recent pages card and count, templates card, moving background, tutorial banner, card opacity |
| Theme | 20 light themes, 20 dark themes, Custom (your own colours with a contrast check) |
| Font | Font of menus, panels and windows; size, weight, style |
| Background | Start page background: 20 moving backgrounds (speed, a different one at every start, change automatically) or a picture (opacity, fit) |
| Editor | Font of new pages, Small text on new pages, Full width on new pages, Spell check, Markdown shortcuts, Close brackets and quotes automatically, Show backlinks on pages, Show page comments, Dates, Week starts on, Open database items in, Page history interval |
| Workspace | Name, icon, size, stored in (Open folder, Export to file, Open another workspace), Export everything, Members, Backups (automatic backup, backups to keep, Back up now, Restore) |
| Database | Kind (SQLite3, MySQL, MariaDB, PostgreSQL, SQL Server), file or server connection, save password, Test connection, Create database, Connect, Move current workspace, workspaces in this database, live sync, backups (see chapter 3) |
| API | Local REST API on/off, port, token, endpoints and a curl example, web clipper (see chapter 3) |
| Recent files | Recently opened workspace files |
| Shortcuts | Every keyboard shortcut |

## 13. Keyboard shortcuts

| Key | Action |
|---|---|
| `Ctrl+N` | New page |
| `Ctrl+P` | Search |
| `Ctrl+O` | Open workspace |
| `Ctrl+S` | Save now |
| `Ctrl+Shift+S` | Save workspace as (strikethrough inside text) |
| `Ctrl+Alt+P` | Print |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+F` | Find in page |
| `Ctrl+\` / `Ctrl+Alt+\` | Sidebar / right panel |
| `Ctrl+[` / `Ctrl+]` | Back / forward |
| `Ctrl+W` / `Ctrl+Tab` | Close tab / next tab |
| `Ctrl+Shift+F` | Favorite |
| `Ctrl+Shift+M` | Comments (a block comment inside text) |
| `Ctrl+Shift+L` | Light / dark |
| `Ctrl+Shift+K` | Switch language |
| `Ctrl+=` · `Ctrl+-` · `Ctrl+0` | Zoom in · out · actual size (`Ctrl`+wheel too) |
| `Ctrl+,` | Settings |
| `Ctrl+/` | Shortcut list |
| `Alt+Home` | Start page |
| `F1` | User guide |
| `F11` | Tutorial |

Editor keys are in the table of chapter 5.

## 14. Troubleshooting

- **"Save failed" shows.** For SQLite, check that the file's folder can be written (a sync program's lock, disk space); for a server, that it runs and the connection is right (Settings › Database › **Test connection**). The app tries again every 10 seconds; clicking the save state in the status bar saves at once. In a hurry, keep a copy with **Export to file**.
- **The status bar says "Temporary storage".** The database could not be reached at start, so this run saves to the default SQLite file. Start the server, then Settings › Database › **Connect to this database**.
- **I do not see other people's changes.** Check that **Live sync** is on in Settings › Database and that both use the same database ("In use").
- **I deleted something by mistake.** `Ctrl+Z`; or **Restore** from the trash; or restore an earlier version in Page history; or, last, **Restore** a backup in Settings › Workspace.
- **My web workspace is gone.** Clearing the browser's data clears its IndexedDB too. On the web, keep a file with **Save workspace as** and open it again with **Open workspace**.
- **A bookmark shows only its address.** Some sites refuse to be read by other sites, so their title cannot be fetched. Keep the bookmark as it is or use a link.
- **A formula cell shows ⚠.** Click the column header to read the error in the formula editor. After renaming a property, update the name inside `prop("…")`.
- **The window cannot get narrower.** The window keeps a minimum width so that no toolbar button is ever hidden. A smaller zoom (`Ctrl+-`) lowers that minimum.

## 15. Working together

### Members, guests and roles
**Workspace menu › Members and guests…** lists everyone in the workspace. Each person has a role:

| Role | What they can do |
| --- | --- |
| Workspace owner | Everything, in every teamspace and page. |
| Member | Edit the teamspaces they belong to; view the other teamspaces. |
| Guest | Only the pages shared with them, at the level they were given. |

A workspace always keeps at least one owner. The eye button (**View as**) shows the workspace exactly as that person sees it — their sidebar, their inbox, what they may change. **Back to me** returns.

### Teamspaces
The sidebar has one section per teamspace, then **Private**. **New teamspace…** (sidebar, File menu or workspace menu) asks for a name. The **⋯** button on a teamspace's header opens its settings: name, icon, description, members and their teamspace role (owner or member), **Leave**, **Archive** (archived teamspaces leave the sidebar; **Workspace menu › Archived teamspaces…** brings them back) and **Delete** (its pages move to Private). Drag a page onto a section header to move it there, or use **Page menu › Move to section**.

### Sharing a page
**Share** in the top bar (or **Page › Share…**) opens the Share panel:
- **Invite**: type a name, choose *Member* or *Guest* and the access level, then **Invite**.
- **People with access**: every person and their level — *Full access*, *Can edit*, *Can comment*, *Can view*, *No access* or *Inherited* (from a parent page or their role). A level set on a page applies to its sub-pages too.
- **Follow this page**: followers get a notification for new comments.
- **Copy link** copies `myconcept://page/…`.

Pages shared with you that you would not see otherwise appear under **Shared** in the sidebar. When your access does not allow a change, the change is refused and the status bar says why; read-only pages show their level in the top bar.

### Inbox
**Inbox** in the sidebar (Ctrl+Alt+U) has a red count of unread notifications: mentions (`@name` in a page or comment), comments and replies on pages you follow, pages shared with you, reminders and database automations. Filter **Unread / All / Archived**; click a notification to open the page at that block (it becomes read); the buttons beside it mark it read or unread and archive it.

### Suggested edits
**Page › Suggest edits** (or the page menu) turns on suggesting: your changes are applied but marked in green (deletions in red, struck through) with the author's name. People who may edit the page press **✓ Accept** or **✗ Reject** on each mark, or **Accept all / Reject all suggestions** in the page menu. Members with *Can comment* access always suggest instead of editing.

### Verified pages, customizing, analytics
- **Page › Verify page** marks a page verified for 7, 30 or 90 days or with no expiry; the top bar shows *Verified* (or *Verification expired*).
- **Page › Customize page…**: backlinks shown in the page, on click, or off; page discussions shown or off; a sticky table of contents beside the page; empty properties of a database row shown or hidden.
- **Right panel › Info** shows page analytics: views and edits of the last 30 days as a chart, totals, viewers, verification, followers and your access.

### Synced blocks
A synced block shows the same content in several places. In a copy you can edit directly: the change is made in the original and shows everywhere at once. The block's header shows how many places use it (click for the list), **Edit original** opens the original page, and **Unsync** turns a copy into ordinary blocks (on the original, **Unsync all** does it for every copy).

## 16. AI

MyConcept AI uses Claude with **your own Anthropic API key**. Enter it once in **File › AI settings…** (or the gear in any AI panel): the key, and the model (Claude Opus 5.5 by default). The key stays on this computer and is sent only to Anthropic. **Test** checks it.

- **Ask AI** (Ctrl+J, the ✨ button in the top bar, *Ask AI* in the selection toolbar or the block menu): writing actions on the selected text or blocks — continue writing, summarize, translate, fix spelling and grammar, make shorter or longer, change tone, simplify, explain, find action items. Or type any request. The answer streams in; then **Replace**, **Insert below**, **Copy**, **Try again** or **Discard** (a follow-up request refines the answer).
- **Space on an empty line** opens Ask AI for writing something new there (brainstorm ideas, an outline, …).
- **AI block** (`/AI`): a block with a prompt whose answer is kept in the page; **Regenerate** writes it again, clicking the prompt changes it.
- **Ask AI about the workspace** (sidebar, Page menu): a question answered from your pages, with numbered citations that open the pages they came from.

AI can make mistakes; check important information. Without a key, the panels explain how to add one.

## 17. Calendar, reminders and e-mail

### Calendar
**Calendar** in the sidebar (Ctrl+Alt+C, View menu) shows everything with a date: the date properties of every database and the date mentions in pages. Switch **Month / Week / Day**, move with ◀ ▶ and **Today**. Click an event to open it (database rows open beside the page); drag it to another day — or, in the week and day views, another hour — to reschedule it. Double-click a day or use **New event** to add a row to a database with a date property (or to a new calendar database). Right-click an event for its reminder. **Calendars** chooses which databases show.

**Import .ics** reads events from another calendar into a database; **Export .ics** saves every dated item; on the desktop **Subscribe file** keeps an .ics file up to date after every change, so other calendar apps can subscribe to it.

### Reminders
Type `@` and choose **Remind me**, or click a date mention: set the date, time and a reminder (at the time, 5 minutes … 1 week before; a date without a time reminds at 9:00). Date properties carry a reminder too (calendar menu). When it is due, the reminder appears in the Inbox, in the status bar and as a system notification. `@Today` and `@Now` (always current) mentions always show today's date.

### E-mail
**Page › Send page by e-mail** opens your mail program with the page's text. **File › Import e-mail (.eml)…** makes a page from each message: sender, recipients and date at the top, the message, pictures and attachments.

## 18. Publishing to the web

**Share › Publish** turns a page and its sub-pages into a web site: one page per page with a navigation tree, a search box, pictures and files. Set the site title, the address (folder name), an emoji icon and whether search engines may index it. **Preview** shows the site over the app (try the phone-size button); **Publish** writes it to a folder you choose on the desktop, or saves a ZIP in the browser — upload either to any web host. **Publish again** updates it after changes.

## 19. Notion import, code blocks and phones

- **Import › ZIP** reads a Notion export (Markdown & CSV, or HTML; ZIPs inside ZIPs too): the page tree, databases with their row pages and properties (dates, checkboxes, selects, numbers recognised), relations between databases, pictures and files, links between pages, callouts and toggles.
- **Code blocks**: the language list has **Auto** (detected from the code) and the bar has a **line numbers** button.
- **Block menu › Turn into toggle** turns a sub-page into a toggle with its content; *Turn into › Page* goes back.
- **`@` mentions** also find databases.
- **Phones and tablets**: the web version adapts to small screens — the sidebar becomes a drawer (the round button at the bottom left), the toolbar wraps onto more rows, touch targets grow. In a browser it can be installed as an app (Add to Home screen) and opens offline after the first visit. Native iOS and Android apps would need those platforms' SDKs and are not part of MyConcept.
