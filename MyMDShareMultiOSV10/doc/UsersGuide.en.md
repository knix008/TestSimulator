# MyMDShare User's Guide

MyMDShare is a program for building up knowledge in Markdown notes. Notes are plain `.md` files in a folder on your computer (a **vault**), and `[[wiki links]]` join them. Backlinks, the graph, canvases, tags, properties, search, daily notes, templates, slides, file recovery and workspaces help you find and organise them; finished notes go out as PDF, HTML or a web site, or on paper. It runs with the same screens as a desktop app on Windows, macOS and Linux and in a web browser.

This guide follows what you do, in order. Menu and button names are written as the program shows them (e.g. **File › Vault › Manage vaults…** is the "Manage vaults…" command in the "Vault" submenu of the "File" menu). The pictures were taken while the tutorial ran. Shortcuts are for Windows and Linux; on macOS use `Cmd` for `Ctrl`. To learn by doing, see the [tutorial document](Tutorial.en.md).

> 한국어: [UsersGuide.md](UsersGuide.md)

## Getting started

### The first start

On the first start the **Welcome to MyMDShare** window opens over the start page.

| Button | What it does |
|---|---|
| **Start the tutorial** | Starts the tutorial, which shows every feature one by one with a sample vault (57 steps) |
| **Open the sample vault** | Opens the "Feature tour" sample vault |
| **Later** | Closes the window. The tutorial is always at **Help › Tutorial** (`F11`) |

Turn off **Show this window at start** at the bottom and it no longer opens. **Settings › Start page › Show the welcome window at start** turns it on again.

![The start page and the tutorial card](images/en/tutorial/01-welcome.jpg)

### The start page

The start page is the first screen: cards over a moving background. The **Start** button on the left of the title row (`Ctrl+Shift+H`) opens it at any time; press it again to go back to the note you were reading. Drag a card to move it, drag its corner to resize it; **Arrange** puts the cards back where they started.

| Card | Contents |
|---|---|
| **Quick actions** | **Open vault**, **New vault**, manage vaults, tutorial, theme, language, settings, exit |
| **Sample vaults** | Twenty sample vaults: Feature tour, Zettelkasten, Project notes, Journal and daily notes, Research notes, Study notes, Recipes, Reading log, Trip planner, Habit tracker, Budget, Novel writing, Lecture notes, Team wiki, Workout log, Vocabulary, Developer docs, Product roadmap, People, Presentation |
| **Recent** | The vaults and notes you opened last. Click to open |
| **Moving background** | Pick a background effect, **Auto change** (change it every so often), random at start, **Background opacity** (10–100 %: fade the background so the cards read better) |
| **Screen change effect** | The effect between the start page and the notes, and when popups open |

**Settings › Start page** sets which cards show.

![The quick actions card](images/en/tutorial/03-startActions.jpg)

### Sample vaults

A sample vault comes with notes in it, so the features can be tried at once. The desktop app makes it once in `Documents\MyMDShare\<sample name>` (and opens it as it is when it is there already); on the web it is made inside the browser. **File › Vault › Sample vaults** opens them too.

![The sample vaults card](images/en/tutorial/04-samples.jpg)

### Several windows

The desktop app can run several times at once. Each start opens one more window, and each window can have a different vault open. Only the first window reopens the vault of last time.

## The screen

![A vault open](images/en/tutorial/07-vault.jpg)

| Part | Contents |
|---|---|
| **Title row** | Program name and version, the **Start** button, the menus (**File · Edit · Insert · View · Go · Tools · Help**), the open vault's name, the left, bottom and right panel buttons, the window buttons |
| **Toolbar** | New note · new canvas · open vault · print · quick switcher · command palette, back · forward, undo · redo, reading view · split, graph · daily note · random note · slides · recording · export, search · bookmark. At the right end: tutorial · theme · language (flag) · settings · about |
| **Left panel** | **Files · Search · Bookmarks · Tags · All properties** |
| **Center** | Notes, canvases, the graph and files such as pictures and PDFs open as tabs. Split it right or down |
| **Right panel** | **Backlinks · Outgoing links · Outline · Properties · Footnotes · Local graph · Inspector** |
| **Bottom panel** | Under the notes: **Tasks · Unresolved links · Log** |
| **Status bar** | Saved state, number of backlinks, words and characters (of the selection, when there is one), vault, theme, language, clock |

The toolbar is never cut off when the window gets narrow: the window's smallest width is the width of the whole toolbar.

### Panels

`Ctrl+Shift+1`, `Ctrl+Shift+2`, `Ctrl+Shift+3` or the three panel buttons at the right of the title row fold and unfold the left, right and bottom panels. Drag the edge between a panel and the notes to change its width (the bottom panel's height); the size is kept for the next start. The three panels are made alike: the icon row and title row at the top have one height, the contents have one inset, the icons of every row sit in one column, and the buttons have one size. The icons at the top of a panel choose what it shows (files, search …); **View › Side panes** chooses too. **View › Show** turns the status bar, line numbers, readable line length and spell check on and off.

The left and right panels can be split to show two things at once. **Show another pane below** on the panel's top row adds a lower pane, whose icons choose what it shows (backlinks above and the outline below, for example). Drag the bar between them to share the height; the lower pane's × closes it.

![Folding the panels](images/en/tutorial/50-panels.jpg)

### The bottom panel

The bottom panel under the notes (`Ctrl+Shift+3`, **View › Show › Bottom panel**) shows three views of the whole vault.

| Tab | Contents |
|---|---|
| **Tasks** | Every `- [ ]` checklist item in the vault, grouped by note. Ticking a box turns the note's `- [ ]` into `- [x]` at once; clicking a task's text opens the note at that line. The buttons at the top are **Show finished tasks** and **Collapse or expand all**, and the filter box finds tasks and note names. The number of open and finished tasks shows at the top |
| **Unresolved links** | Links to notes that do not exist yet, with the notes that use them. Click a name to create that note; click a note under it to open it |
| **Log** | What this session reported on the status bar (saves, exports, errors …), newest first, with the time. **Copy the log**, **Clear the log** |

**View › Side panes › Tasks (pane)** opens it too.

![The bottom panel](images/en/tutorial/51-bottomPanel.jpg)

### Menus

| Menu | What is in it |
|---|---|
| **File** | New (note, note split right, canvas, base, folder, unique note, daily note), Vault (open, new vault, manage vaults, sample vaults, close), start page, quick switcher, File (rename, move, duplicate, delete, copy path, open in the default app, show in the file manager), export, print, close tab, exit |
| **Edit** | Undo, redo, find in note, replace, search the vault, select all, Lines (move up / down, duplicate, delete, toggle checkbox), Folding, Sort data (ascending, descending), merge into another note, extract selection to a new note |
| **Insert** | Link, embed a file, insert a picture, attach a file, heading, text format, lists, checklist, quote, Blocks (code, math, table, callout, diagram, query, horizontal rule, footnote), today's date, current time, template |
| **View** | Reading view / editing, source mode, split, close pane, tabs, side panes, Show, zoom, theme, language and background |
| **Go** | Quick switcher, command palette, back, forward, graph, local graph, daily notes, random note, reveal in the file list, bookmarks |
| **Tools** | Slides, recording, open a web page, chart from selection, new chart window, file recovery, workspaces, graph settings, core plugins, hotkeys, settings |
| **Help** | Tutorial, tutorial document, user's guide, hotkeys, welcome window, settings, about |

The commands of a core plugin that is turned off leave the menus and the toolbar. A right click on a note, file, tab, folder or panel item gives the commands for it. Inside a table or a list of a note, the sorting and chart commands come too.

## Vaults and files

### Vaults

A vault is one folder of notes. Its `.md` files are notes, its `.canvas` files are canvases, and other files (pictures, PDFs, sound …) are attachments. Each vault keeps its own settings (bookmarks, workspaces …) in a `.mymdshare` folder inside it. Notes are ordinary Markdown files: edit them in any other editor too; MyMDShare sees changes made outside and redraws.

| Kind of vault | Where | When |
|---|---|---|
| **Documents folder** | Desktop: `Documents\MyMDShare\<name>` | **New vault** in the desktop app |
| **A folder you pick** | The folder itself | **Open vault…** (`Ctrl+Shift+O`): the desktop app, and browsers that open folders (Chrome and Edge families) |
| **This browser** | The browser's storage (IndexedDB) | **New vault** on the web. Clearing the browser's data deletes it too: back up important notes by exporting them |

**File › Vault › Manage vaults…** lists the vaults you opened. Pick one and **Open** it, make a **New vault**, or **Remove from the list** (the files stay). Dropping a folder of notes on the window opens it as a vault too.

![Managing vaults](images/en/tutorial/09-manageVaults.jpg)

### The file list

**Files** in the left panel (`Ctrl+Shift+E`) shows the folders and files of the vault.

- Click to open; `Ctrl`+click opens in a new tab. Click a folder to unfold or fold it.
- Drag to another folder to move. `F2`, or clicking the name twice, renames.
- Renaming or moving a note fixes every link to it (**Settings › Files & links › Update links on rename**).
- Right click: new note · new canvas · new folder, rename, move to another folder, duplicate, bookmark, copy path, open in the default app, show in the file manager, delete.
- The buttons at the top make a new note or folder, sort, fold everything, and **Reveal in file list** (unfolds the folder of the open note and flashes its row).
- Right click › **Change icon…** gives a file or folder an icon or emoji of its own. The icon picker shows about 500 program icons (files and folders, writing and format, data and charts, media, arrows, shapes, diagrams, code and tools, screen and status, other) and about 1,500 emoji (smileys, people, animals and nature, food, travel, activities, objects, symbols, flags) by category, finds them by name or category, sets the icon colour, and keeps the recently used ones first. The icon shows in the file list, bookmarks and tabs, and follows renames and moves. **Default icon** puts the usual one back.
- Files dropped from outside are copied into the vault, and while a note is being edited a link to them goes in at that place.

**Settings › Files & links › Deleted files** chooses where deleted files go: the system trash, the vault's `.trash` folder, or deleted for good. Turn off **Ask before deleting files** to delete without asking.

![The file list](images/en/tutorial/08-files.jpg)

### New notes and attachments

`Ctrl+N` makes a new note with its title selected, so you type the name at once. Where new notes go (the top of the vault, the current note's folder, a folder you choose) and where attachments go (the top of the vault, the note's folder, a subfolder under it, a folder you choose) are set under **Settings › Files & links**. **Insert › Insert a picture…** copies a picture into the vault and shows it in the note (`![[picture.png]]`); **Insert › Attach a file…** copies any file and puts a link in (`[[report.pdf]]`). You can also drop files from the file manager onto a note or paste them: pictures are shown, other files go in as links, right where you drop them. Clicking a file link opens the file in its own program on the desktop and downloads it on the web. **Insert › Embed a file…** embeds a file of the vault with `![[ ]]`.

![A new note](images/en/tutorial/12-newNote.jpg)

## Writing notes

### Three views

| View | What you see | How |
|---|---|---|
| **Live preview** | The formatting shows as you write. Only the line with the cursor shows its Markdown marks | The default |
| **Source mode** | The Markdown, plain | **View › Source mode** |
| **Reading view** | The finished look, not editable. Math, diagrams and query blocks are drawn, and links are followed with a click | `Ctrl+E` |

**Settings › Editor › Default view of a note** sets the view a note opens in.

![Live preview](images/en/tutorial/13-livePreview.jpg)

### The Markdown bar and shortcuts

Every note tab has a **Markdown bar** on top. One button each puts in headings (`#` `##` `###`, the heading menu), bold `**`, italic `*`, strikethrough `~~`, highlight `==`, inline code `` ` ``, inline math `$`, comment `%%`, internal link `[[ ]]`, web link `[ ]( )`, embed `![[ ]]`, tag `#`, bullet list `-`, numbered list `1.`, task `- [ ]`, quote `>`, callout `> [!]`, table, code block ` ``` `, math block `$$`, mermaid, query, rule `---`, footnote `[^1]`, date, template and **…** (the Insert menu). Each button shows its syntax beside the icon; when the tab is narrow, **<** **>** at the right end of the bar scroll it. It hides in the reading view. **Settings › Editor › Markdown bar** (icons and syntax, icons only, hidden) or **View › Show › Markdown bar** change it.

The **Insert** menu holds the same formatting. It applies to the selected text; with nothing selected it puts the marks in and the cursor between them.

| Format | Shortcut | Markdown |
|---|---|---|
| Bold | `Ctrl+B` | `**text**` |
| Italic | `Ctrl+I` | `*text*` |
| Strikethrough | | `~~text~~` |
| Highlight | | `==text==` |
| Inline code | | `` `code` `` |
| Insert link | `Ctrl+K` | `[[note]]` or `[text](address)` |
| Heading 1–4 | `Ctrl+1` … `Ctrl+4` | `#` … `####` |
| Comment | `Ctrl+/` | `%%hidden text%%` |
| Checklist | `Ctrl+L` ticks | `- [ ] task` |

![The Markdown bar](images/en/tutorial/14-formatToolbar.jpg)

### / commands and [[ completion

Typing `/` on an empty line or in a line lists the blocks you can insert: headings, lists, checklist, quote, table, callout, code block, math, diagram, query, footnote, horizontal rule, date and time, template. Type part of a name to filter and press `Enter` to insert.

Typing `[[` lists the note names; pick one and it becomes a link. After `#` comes a heading, after `^` a block, after `|` the text shown (an alias). When you start a tag with `#`, the tags already in use are offered.

![/ commands](images/en/tutorial/15-slash.jpg)

### Insert

**Insert** on the toolbar and **Insert › Blocks** put in a code block, a math block, a table, a callout, a diagram (mermaid), a query, a horizontal rule or a footnote. **Insert › Today's date / Current time** use the formats of the template settings.

![The insert menu](images/en/tutorial/16-insertMenu.jpg)

### The editor

- **Smart lists**: `Enter` in a list starts the next item; `Enter` on an empty item ends the list. `Tab` / `Shift+Tab` change the indent.
- **Auto-pair brackets and quotes**: typing an opening bracket puts in the closing one too.
- **Folding**: the arrows next to headings and indented lists fold and unfold. **Edit › Folding** has fold all and unfold all.
- **Lines**: **Edit › Lines** moves lines up and down, duplicates and deletes them (`Ctrl+Shift+K`).
- **Following links**: `Ctrl`+click while editing, a plain click in reading view. Hover a link to preview its note (page preview).
- **Back / Forward**: `Alt+Left` and `Alt+Right` go to the notes you saw before.
- **Spell check**, **Line numbers**, **Indent guides**, the font, font size and line height are set under **Settings › Editor**.
- Changes are saved by themselves after a moment. The status bar shows **Modified / Saved**. `Ctrl+S` saves at once.
- **Follow link under cursor**: with the cursor on a link, tag or web address, `Alt+Enter` opens it and `Ctrl+Alt+Enter` opens it in a new tab (**Go** menu).
- **Add property** (`Ctrl+;`) puts a new property in the front matter; **Edit › Properties › Clear properties** empties it.
- **Extract this heading to a new note** (**Edit**) moves the heading at the cursor, with everything under it, to a new note and leaves a link in its place.

### Multiple cursors

Edit several places at once. Typed text, deleting, `Enter` and `Tab` go to every cursor alike, and one undo takes it all back. `Esc` goes back to one cursor.

| How | What it does |
|---|---|
| `Alt`+click | Adds a cursor there, or takes it away |
| `Alt`+drag | Selects a rectangle (a cursor on each line) |
| `Ctrl+Alt+Up` / `Ctrl+Alt+Down` | Adds a cursor on the line above or below |
| `Ctrl+D` | Selects the word at the cursor; again, the next occurrence as well |
| `Ctrl+Shift+D` | Selects every occurrence |

Arrows, `Home` / `End`, `Shift` to extend and `Ctrl` for whole words move every cursor together. Copying with several selections copies one line each; pasting as many lines as there are cursors puts one line at each. The menu is **Edit › Multiple cursors**.

![Multiple cursors](images/en/tutorial/21-multiCursor.jpg)

### Vim key bindings

Turn on **Settings › Editor › Vim key bindings** (or **View › Show**) and the editor works the Vim way. The status bar shows the mode (**NORMAL · INSERT · VISUAL · VISUAL LINE**); in normal mode the cursor is a block.

- **Motions**: `h j k l`, `w b e`, `W B E`, `0 ^ $`, `gg G`, `{ }`, `%`, `f t F T ; ,`, `H M L`; a number in front repeats them (`3w`, `5j`)
- **Changes**: `d c y` with a motion or text object (`iw aw i" a( ip` …): `dw`, `ci"`, `yap`. `dd cc yy >> << ~ gU gu`, `x X s S D C J r p P`, `u` undo, `Ctrl+R` redo, `.` repeats the last change, `Ctrl+A` / `Ctrl+X` add to or take from a number
- **Insert mode**: `i a I A o O`; `Esc` back to normal mode
- **Visual mode**: `v` (characters) · `V` (lines), then `d y c > < ~ U u`
- **Search**: `/` and `?`, `n N` for the next and previous match, `*` `#` for the word at the cursor
- **Command line** (`:`): `:w` save, `:q` close the tab, `:wq`, `:e note name`, `:sp` `:vs` split, `:bn` `:bp` next and previous tab, `:s/find/replace/g`, `:%s/…/…/g`, `:line number`, `:noh`, `:set nu`

With a Korean (or other) input method on, normal-mode keys are read by their place on the keyboard.

### Sizing and moving pictures and tables

In the live preview, pictures and tables change with the mouse. The sizes are written into the note's text, so other programs keep them.

| To | Do | Text in the note |
|---|---|---|
| Size a picture | Drag its bottom-right corner (or its right edge) | `![[picture.png\|320]]`, `![alt\|320](picture.png)` |
| Move a picture | Drag it above or below another line. The blue line shows where it lands | It moves to that line |
| Edit a picture's text | Double-click the picture: the caret goes to its text | |
| Column width | Drag a column border of a table. It shares the width with the next column (the last column changes the table's width) | `<!-- table: width=80% cols=25,40,35 -->` right above the table |
| Table width | Drag the table's bottom-right corner | `width=` of the same line |

The size line is an HTML comment, so other Markdown programs do not show it. It shows as text only while the caret is in the table; delete it and the table goes back to its natural size. `Ctrl+Z` undoes each change in one step.

![Pictures and table sizes](images/en/tutorial/17-pictures.jpg)

### Find and replace

`Ctrl+F` finds in the note and `Ctrl+H` replaces. Match case, whole words and regular expressions can be chosen, and there is **Replace all**. To search the whole vault use `Ctrl+Shift+F` ([Search](#search)).

![Find and replace](images/en/tutorial/20-find.jpg)

## Markdown

The Markdown MyMDShare draws. Notes are saved as plain text in this syntax.

| Write | Result |
|---|---|
| `# Heading` … `###### Heading` | Headings 1–6 |
| `**bold**`, `*italic*`, `~~strikethrough~~`, `==highlight==` | Text formats |
| `` `code` `` | Inline code |
| `- item`, `1. item` | Bulleted and numbered lists (indent to nest) |
| `- [ ] task`, `- [x] done` | Checklist |
| `> quote` | Quote |
| `> [!note] Title` | Callout: note, info, tip, success, question, warning, failure, danger, bug, example, quote, abstract, todo. `[!tip]-` starts folded, `[!tip]+` unfolded |
| `---` | Horizontal rule (a slide break in slides) |
| `[[note]]`, `[[note\|shown text]]`, `[[note#heading]]`, `[[note#^block]]` | Wiki links ([Links and the graph](#links-and-the-graph)) |
| `![[note]]`, `![[picture.png]]`, `![[picture.png\|200]]` | Embeds (notes, pictures, sound, video, PDF, canvas). The number after a picture is its width |
| `[text](https://…)`, `![description](picture.png)` | Markdown links and pictures |
| `#tag`, `#parent/child` | Tags |
| `sentence ^block-name` | A name for a block (pointed to by `[[note#^block-name]]`) |
| `footnote[^1]` and `[^1]: text` | Footnotes |
| `$x^2$`, `$$ … $$` | Math (LaTeX) |
| ` ```language ` … ` ``` ` | Code blocks (colours per language, a copy button) |
| ` ```mermaid ` | Diagrams (flowchart, sequence, Gantt …) |
| ` ```query ` | Query block: the results of the search written inside are drawn as a list |
| `%%comment%%` | Text that reading view and exports do not show |
| `\| a \| b \|` and `\|---\|:--:\|` | Tables (with alignment) |
| YAML between `---` lines at the very top | Properties (front matter, [Properties](#properties)) |

HTML works too, without scripts and event attributes. With **Settings › Editor › Strict line breaks** on, only an empty line starts a paragraph; off, line breaks show as they are.

![Source mode](images/en/tutorial/19-source.jpg)

### Reading view

`Ctrl+E` switches between editing and reading view. Math is drawn as MathML, ` ```mermaid ` as a diagram, code in the colours of its language. Embedded notes open in place, and checkboxes can be ticked in reading view too.

![Reading view](images/en/tutorial/18-reading.jpg)

## Links and the graph

### Wiki links

`[[note name]]` links to another note. A note that does not exist yet can be linked too; clicking the link makes it.

| Form | Goes to |
|---|---|
| `[[note]]` | The note (no extension; add the path when names clash) |
| `[[note#heading]]` | That heading of the note |
| `[[note#^block]]` | The paragraph named `^block` |
| `[[note\|alias]]` | Shows other text for the link |
| `![[note]]` | Embeds the note (`![[note#heading]]` only that section) |

The other names in a note's `aliases` property link to it as well. Under **Settings › Files & links**, turning off **Use [[wiki links]]** makes new links Markdown links `[text](path.md)`, and **New link format** chooses the path (shortest, relative to the note, absolute in the vault).

![Wiki links](images/en/tutorial/22-wikilinks.jpg)

### Backlinks and outgoing links

**Backlinks** in the right panel lists the notes that link to the current note, with their lines. **Unlinked mentions** under it are places that write the note's name without a link; **Link** makes that text a link. The number of backlinks on the status bar opens this panel too.

![Backlinks](images/en/tutorial/23-backlinks.jpg)

**Outgoing links** lists the notes the current note links to. Notes that do not exist yet are dimmed; a click creates them.

With **Settings › Editor › Show backlinks at the end of the note** (or **View › Show › Backlinks in document**) on, the backlinks are listed under the note's text as well. A click on a line opens that note at that line.

![Outgoing links](images/en/tutorial/24-outgoing.jpg)

### The graph

**Go › Open graph view** (`Ctrl+G`) shows the whole vault as dots (notes) and lines (links). Drag a dot to move it, zoom with the wheel, drag the empty space to move the view. Hovering a dot highlights its neighbours; a click opens the note.

![The graph](images/en/tutorial/25-graph.jpg)

**Tools › Graph settings…** changes:

| Group | Settings |
|---|---|
| **Filters** | Filter notes by a search, tags, attachments, existing files only, orphans |
| **Groups** | Colour the notes that match a search (e.g. `tag:#work`, `path:Daily`). Add as many as you like |
| **Display** | Arrows, text fade, dot size, line thickness, animation |
| **Forces** | Centre force, repel force, link force, link distance |

![Graph settings](images/en/tutorial/26-graphSettings.jpg)

### The local graph

**Local graph** in the right panel (or **Go › Open local graph**) shows only the current note and its neighbours. A higher **Depth** shows the neighbours' neighbours too; incoming links, outgoing links and links between neighbours turn on and off separately.

![The local graph](images/en/tutorial/27-localGraph.jpg)

## Finding and organising

### Quick switcher and command palette

The **Quick switcher** (`Ctrl+O`) opens a note from part of its name. It matches letters in a row first, then the first letters of words. `Enter` opens, `Ctrl+Enter` opens in a new tab, and for a name that does not exist `Shift+Enter` makes it.

![The quick switcher](images/en/tutorial/10-quickSwitcher.jpg)

The **Command palette** (`Ctrl+P`) finds any command by name and runs it. Commands used lately come first, and commands with a shortcut show their keys.

![The command palette](images/en/tutorial/11-palette.jpg)

### Search

**Search** in the left panel (`Ctrl+Shift+F`) searches the whole vault. Results show per file with the matching lines; click a line to open that place.

| Operator | Meaning |
|---|---|
| `word word` | Both are there |
| `"exact phrase"` | This phrase as it is |
| `-word` | Without this word |
| `A OR B` | Either one |
| `tag:#tag` | By tag |
| `path:folder` | In the path |
| `file:name` | In the file name |
| `line:(a b)` | All on one line |
| `section:(a b)` | All under one heading |
| `task-todo:word` | Unfinished tasks |
| `[property:value]` | By property value |
| `/regex/` | A regular expression |

Results sort by name, modified or created date; **Copy the results as a list of links** and **Bookmark this search** are there too. The same search in a ` ```query ` block of a note draws the results inside the note.

![Search](images/en/tutorial/29-search.jpg)

### Tags

Tags written as `#tag` or listed in the `tags` property gather under **Tags** in the left panel, with counts. `#parent/child` makes nested tags, shown as a tree. Click a tag to search for it.

![Tags](images/en/tutorial/28-tags.jpg)

### Bookmarks

Bookmark notes, folders, searches and headings, and open them from **Bookmarks** in the left panel. The bookmark button on the toolbar or **Go › Bookmark / unbookmark** adds and removes the current note.

Bookmarks can go in **groups**. The **New bookmark group** button above the pane makes one; a click on the group's row folds and unfolds it, and its **Open all** opens each bookmark in a tab. **Bookmark all tabs** (right click on a tab, **View › Tabs**) bookmarks every tab of the pane as one group.

![Bookmarks](images/en/tutorial/30-bookmarks.jpg)

### Properties

The YAML front matter between `---` lines at the top of a note holds its properties. See and edit them under **Properties** in the right panel.

- **Add property** puts in a new one; the icon next to a name changes its type: text, list, number, checkbox, date, date and time, tags.
- `tags`, `aliases` and `cssclasses` are special (tags, other names).
- **All properties in the vault** shows every property name with the number of notes using it; renaming one renames it in every note.
- **Settings › Editor › Properties in the note** (show, hide, source) sets how properties show in the note.

![Properties](images/en/tutorial/31-properties.jpg)

### Inspector

The **Inspector** in the right panel (**View › Panes › Inspector**) shows the element at the caret as fields to edit. Change a field and press `Enter` (`Ctrl+Enter` in a multi-line field) or click elsewhere: the note changes and the caret stays where it was.

| Element | What can be changed |
|---|---|
| Heading | Level (H1–H6), text, block ID |
| Internal link, embed | Target note, heading or block, shown text or size |
| Web link, image | Text (alt text), address, title |
| Tag, inline math, footnote reference | Name, formula, footnote name |
| Task, list item | Done, text, indent, bullet, number or task |
| Callout, quote | Type, folding, title, body |
| Code block, math block | Language, code, formula |
| Table | Cell, column alignment, row above or below, column left or right, delete row or column |
| Footnote, rule, paragraph | Name and text, style, text |

When a line has a link inside a list item, both show (the inner element first). On a canvas it edits the selected card (text, file, address or group label, colour, position, size, bring to front, delete) or connection (label, colour, arrows). The note's properties (front matter) are edited in **Properties**.

![Inspector](images/en/tutorial/32-inspector.jpg)

### Footnotes and all properties

- **Footnotes** in the right panel lists the open note's footnotes (`[^1]` with `[^1]: text`, and inline `^[text]`) in order. Click a row to go to the footnote; the number on the right is how often the text refers to it. A footnote without text shows in red. The button at the top inserts a new footnote.
- **All properties** in the left panel lists every property name of the vault with the number of notes that use it. Click a name to find the notes that have it (`[property]`), or open it and click a value to find the notes with that value (`[property:value]`).

### Outline and word count

**Outline** in the right panel shows the note's headings as a table of contents. Click one to go there; the filter box finds headings. The status bar shows the note's words and characters (of the selection, when there is one).

![The outline](images/en/tutorial/33-outline.jpg)

## Tabs, splits and workspaces

### Tabs

Every note gets a tab. The note's name shows only on its tab; the right end of the tab row has **Reading view · Source view · More** (⋯), **<** **>** (previous and next tab) and **+** (new tab). **Back · Forward**, to go between the notes you have seen, are on the toolbar. `Ctrl+T` opens a new tab, `Ctrl+W` closes one, `Ctrl+Tab` / `Ctrl+Shift+Tab` go to the next and previous tab. Drag tabs to reorder them or into another pane. **Pin tab** (right click on a tab) keeps it from closing; links opened in that pane then open in a new tab.

- **Reopen closed tab** (`Ctrl+Shift+T`) brings back the last tab closed (the last 20).
- `Alt+1` … `Alt+8` go to that tab, `Alt+9` to the last one.
- The tab's right-click menu also has **Close tabs to the right**, **Close other tabs** and **Bookmark all tabs**. Every tab command is in **View › Tabs**.

### Stacked tabs

With **Stack tabs** on (**View › Tabs**, right click on a tab, or the pane's **More** menu) the tabs of the pane lie side by side instead of in a tab row. Scrolling sideways slides each tab over the one before; a covered tab stays as a strip with its title written upright. A click on a strip brings its tab forward; its × closes it. Following links adds new tabs on the right, so the way you came stays in view.

![Stacked tabs](images/en/tutorial/38-stackedTabs.jpg)

### Linked tabs

**Link with another tab…** (right click on a tab) joins two tabs: when a note opens in one, the other follows. Link a local graph in the right pane with the note on the left, for example, and the graph changes to each note you go to. Linked tabs carry a link mark; **Unlink tab** separates them.

### New windows

Drag a tab out of the program window, or choose **Move to new window**, and the tab gets a window of its own. **Open in new window** leaves the tab where it is and opens a copy in a new window. Tabs, splits and the menu shortcuts work there the same way, and the theme and settings change with the main window. **Move to main window** sends every tab of that window back and closes it. Windows are saved with the workspace and open again in the same place next time. The menu is **View › Windows**.

![Tabs](images/en/tutorial/37-tabs.jpg)

### Splitting the view

**View › Split right / Split down** divides the view so notes sit side by side. Each pane has its own tab row; drag the edge between panes to resize them. The **Close pane** button at the right end of a pane's tab row, or **View › Close pane**, removes a pane (its tabs move to the pane beside). **File › New › New note (split right)** opens a new note in the pane beside.

![A split view](images/en/tutorial/34-split.jpg)

### Workspaces

**Tools › Save workspace…** saves the open tabs, split panes and panel layout under a name. **Tools › Workspaces** loads or deletes them. The desktop app remembers the last layout and restores it the next time the vault opens (**Settings › General › Reopen last files when starting**).

![Workspaces](images/en/tutorial/42-workspaces.jpg)

## Canvas

A canvas (`.canvas`) is a wide board where cards sit freely, joined by lines. **New canvas** (toolbar, **File › New**) makes one.

- Right click or double-click the empty space to add a card: **Text card** (Markdown), **Note card…** (a note of the vault), **Image / media card…**, **Web page card…**, **Group**.
- Drag a card to move it, drag its corner to resize it. Drag the dot on a card's side to another card to join them.
- Click a connection to set its **Connection label**, arrow direction and colour. Cards have colours too.
- Zoom with the wheel, drag the empty space to move, **Zoom to fit** shows every card. `Ctrl+Z` undoes.
- **File › Export › Export as PNG image / Export as SVG image** (or the canvas's right-click menu) saves the whole canvas as one picture. Note cards show the start of their note.
- Canvases are saved in the JSON Canvas format (.canvas), so they go to and from other programs that use it. Installing the desktop app gives `.canvas` files the MyMDShare icon; double-clicking one opens its folder as a vault and shows the canvas.

![Canvas](images/en/tutorial/35-canvas.jpg)

## Bases

A base (`.base`) shows notes like a database: one row per note that matches its filter, with columns for the notes' properties (front matter) or file details. Make one with **File › New › New base** or the folder menu of the file list.

| Part | What it does |
|---|---|
| **View tabs** | A base can keep several views. **+** adds one; right click to rename, duplicate, give it a filter of its own or delete it |
| **Table · Cards · List** | The view's shape. Cards use the note's `cover` property or first picture as the cover |
| **Columns** | Which properties and file details (name · folder · extension · size · modified · created · tags · outgoing links · backlinks · tasks) show |
| **Sort · Group by** | Sort by a column (in a table, click a column header for ascending, again for descending); group rows by a column's values |
| **Filter** | The search syntax: `tag:#cooking`, `path:Projects`, `[status:active]`, `-file:index`. Empty means every note |
| **Find box** | Narrows this view only (not saved) |
| **New note** | A note in the base's folder with the shown columns as properties |
| **Formulas** | Adds columns worked out from the properties (below) |
| **Summary row** | A click on a cell of the table's last row picks the column's count · filled · empty · unique · sum · average · median · min · max · range · earliest/latest date · checked/unchecked |

A **formula column** works its value out from a note's properties. Give a name and an expression in **Formulas** › **New formula…** on the bar and a `formula.name` column appears; it sorts, groups and sums like any other column. The same menu changes a formula, or removes it when the expression is left empty.

- Arithmetic `+ - * / %`, comparisons `== != < <= > >=`, logic `&& || !`, joining text `"Value: " + price`
- Functions: `if(condition, then, else)`, `round(value, digits)`, `floor` `ceil` `abs` `min` `max` `sum` `avg`, `len` `lower` `upper` `trim` `concat` `join` `contains` `startsWith` `endsWith` `replace`, `today()` `now()` `date` `year` `month` `day` `dateAdd(date, n, "days")` `dateDiff(date, date, "days")` `format(date, "YYYY-MM-DD")`, `number` `string` `list` `empty`
- A property with spaces in its name is `prop("cook time")`; file information is `file.name` · `file.size` · `file.mtime` …; another formula is `formula.name`. A value with a unit, like `30 min`, counts as its number.
- Examples: `round(time / servings, 1)`, `if(dateDiff(due, today(), "days") < 0, "late", "")`

A formula with a mistake gets a warning mark in its column header; hovering it shows why.

Double-click a property cell of the table (or press `Enter`) to change it in place. The value is saved in that note's front matter (numbers, lists and true/false keep their kind). Drag the right border of a column header to set its width. Views are saved in the `.base` file (YAML). Inside a note, a ` ```base ` code block with the same YAML shows its first view, read only. The sample vaults **Feature tour · Recipes · Reading log · Contacts** have bases.

![Bases](images/en/tutorial/36-bases.jpg)

## Daily notes, templates and tools

### Daily notes

**Today's daily note** (`Alt+D`) opens or makes the note named after today. **Go › Daily notes** moves to the day before or after. **Settings › Daily notes & templates** sets the name format (`YYYY-MM-DD` and so on: YYYY year · MM month · DD day · ddd weekday), the folder, the template and **Open today's note when the vault opens**.

![Daily notes](images/en/tutorial/39-daily.jpg)

### Templates

Notes in the template folder (`Templates` by default) are templates. **Insert › Insert template…** (`Alt+T`) puts the one you pick at the cursor. `{{title}}` becomes the note's title, `{{date}}` and `{{time}}` the date and time now (a format can follow, as in `{{date:YYYY-MM}}`). A template's properties are merged into the note's.

![Templates](images/en/tutorial/40-templates.jpg)

### Unique notes, random note

**File › New › New unique note** makes a note named by the time now (`YYYYMMDDHHmm`), for writing down one short idea at a time as in a Zettelkasten. Its folder, name format and template are set under **Settings › Daily notes & templates**. **Go › Random note** opens any note.

### Merging and extracting notes

**Edit › Merge into another note…** appends the current note to the note you pick and deletes the current note (links now go to the merged note). **Edit › Extract selection to a new note…** moves the selection into a new note and leaves a link in its place.

### Recording

**Start / stop recording** on the toolbar records the microphone, saves it as an attachment and puts `![[recording.webm]]` into the note. The format (webm, wav) is chosen under **Settings › Files & links**.

### File recovery

Saving a note keeps copies every so often. Pick a note in **Tools › File recovery…** to see its copies; preview one, then **Copy** it or **Restore this copy**. The interval and how long copies are kept are set under **Settings › Files & links**, and **Delete all copies** empties them. The desktop app keeps the copies in the user data folder, the web inside the browser — never in the vault folder.

![File recovery](images/en/tutorial/41-recovery.jpg)

### Slides

A note split by `---` lines is a slide show. **Start slides** (`F5`) shows one slide at a time on the whole screen. `→`, `Space` or a click go on, `←` goes back, `Home` / `End` go to the first and last, and `Esc` ends the show. The front matter (properties) is not a slide.

![Slides](images/en/tutorial/43-slides.jpg)

### Web viewer

**Tools › Open a web page…** opens a web page in a tab of the program, with an address box, back · forward · reload, **Save as a note** (a note with the title and a link) and **Open in the browser**. Turn on **Open web links of notes in a web viewer tab** in **Settings › Core plugins** to open the web links of notes there too. Sites that do not let other programs show them stay empty: open those in the browser.

## Sorting data and charts

### Sorting data

The right-click menu's **Sort data** sorts a table or a list of a note, in the editor and in the reading view.

- **Inside a table**: sorting by the clicked column (in the editor, the column of the cursor) **Ascending** or **Descending** comes first, then every column by name with both directions. A number column sorts by value (`1,200`, `12%`, `$1,000` count as numbers), a text column alphabetically (numbers inside the text in order of size). Empty cells go last both ways. Whole source lines move, so links, formatting and the alignment row (`:---:`) stay as they are, and in the editor one `Ctrl+Z` undoes it.
- **In a list or selected lines**: the selected lines (without a selection, the paragraph or list at the cursor) go **A to Z**, **Z to A**, **Smallest number first**, **Largest number first**, **Shortest line first**, **Reverse order** or **Remove repeated lines**. List marks and task boxes (`- [ ]`) are left out of the comparison, and a numbered list is numbered again.
- **Edit › Sort data › Sort data ascending / descending** sorts the table column at the cursor, else the selected lines (also in the command palette).

![Sorting data](images/en/tutorial/44-sortData.jpg)

### Chart windows

Part of a table, or all of it, is drawn as a chart of its own. **Tools › Chart from selection** (`Ctrl+Alt+C`) or the right-click menu:

- Run it with the cursor in a table for the **whole table**, or with a few rows selected for **those rows** only (the menu's **Chart of the whole table** and **Chart of the selected rows**).
- Selected text that is not a table is read for data: a Markdown table, tab-, comma- or semicolon-separated values, `name: value` lines, `name value` lines, a list of numbers. A first column of words gives the item names and every number column becomes a series. A first line of words above numbers is the header.
- The chart's title is the nearest heading (`#`) above the table, else the note's name.

Every run opens a **new chart window**. Keep as many open as you like, each moved and sized on its own (on the desktop each is an OS window of its own, on the web a window in the page). In a chart window:

| Tool | What it does |
| --- | --- |
| Title box | Changes the title of the chart and its window |
| Form buttons | **Columns**, **Bars**, **Line**, **Area**, **Pie** (the first series; from the ninth item on, folded into Other), **Scatter** (x from number names or the first series) |
| Stacked · legend · values | Stacks bars and areas, shows the legend, writes the values on bars and dots |
| Order | Original order, name ascending or descending, value ascending or descending (the note is not changed) |
| **Data** | Opens the series list (on and off) and the data box at the right. Change a value or paste another table and the chart follows at once. **Copy table** copies a Markdown table, **Insert in note** puts the table at the cursor of the current note |
| **New chart window** | Opens another window with the same data and form (change the form and compare side by side) |
| Copy picture · PNG · SVG | Copies the chart to the clipboard as a picture (`Ctrl+Shift+C`), saves a PNG (`Ctrl+S`) or SVG file |
| Print | Sends the chart and its data table to the print window (`Ctrl+P`) |

Point at a bar, dot or slice for its name and value; on a line or area, every series' value at that place shows. Click a series in the legend to turn it off and on. **Tools › New chart window** opens an empty chart window to paste data into.

![Chart window](images/en/tutorial/45-chartWindow.jpg)

## Export, printing and web sites

### Export

**Choose an export format** on the toolbar, or **File › Export**, opens the export window for the format you pick.

| Format | Result |
|---|---|
| **Export to PDF…** | One PDF file, with paper size and margins of your choice |
| **Export to HTML…** | An HTML file with its pictures and style (several notes: a ZIP) |
| **Export Markdown…** | The Markdown as it is (several notes: a ZIP) |
| **Share as a web site…** | A static web site with a list, search, backlinks and tags (ZIP). Put it on any web server |

**What** chooses this note, this note and the notes it links to, this folder, or the whole vault. The note titles, pictures inside the file and the site title can be set too. In a web site the wiki links become page links, and `index.html`, with the graph and search, is the first page.

![Export and web sites](images/en/tutorial/46-export.jpg)

### Printing

**File › Print…** or the **Print** button on the toolbar opens the print window. On the left:

| Group | Settings |
|---|---|
| **Printer** | Printer, copies, pages (e.g. `1-3, 5`), two-sided (one side, long edge, short edge), pages per sheet (1, 2, 4, 6, 9, 16), collate, colour or black and white |
| **Page setup** | Paper (A3, A4, A5, B4, B5, Letter, Legal, Tabloid, or a custom width and height), orientation, scale (25–400 %), margins (none, narrow, normal, wide, or custom top, bottom, left and right in mm) |
| **Header and footer** | Header (top centre), footer (bottom left), where the page number goes (none, bottom centre, bottom right, top right), its format (`1` or `1 / 3`). Headers and footers can use `{title}` `{date}` `{time}` `{page}` `{pages}` |
| **Content** | Font size (pt), print note titles, start each note on a new page, keep blocks on one page, print background colours, print link addresses |

**Defaults** puts every setting back. The bottom row shows about how many pages it takes. Then, on the right the pages show as they will be on paper. **Print** sends them straight to the chosen printer (without a dialog). Where the list of printers cannot be read (the web), the system print dialog opens. The **Print** button of the user's guide and tutorial document windows and of chart windows uses the same print window; it then opens over that window, and the main window does not come forward.

![Printing](images/en/tutorial/47-print.jpg)

## Look and settings

### Theme and language

The dice button at the right of the toolbar picks a theme at random; the arrow next to it opens the list of light and dark themes. **Settings › Theme** makes your own colours with **Custom theme** and tells you at once whether text stays readable (contrast).

![Themes](images/en/tutorial/48-theme.jpg)

The flag button (`Ctrl+Shift+L`) switches between Korean and English. Flags also show in the language choice of the settings, on the status bar and in the menus.

![Language](images/en/tutorial/49-language.jpg)

### Background and screen changes

The moving background of the start page is one of several effects; it can change every so often or be picked at random at start (`Ctrl+Shift+B` changes it at once). **Settings › Background** uses a picture as the background (fit, fill, stretch, center, tile) with an opacity. Dropping a picture file on the window makes it the background too. The **Screen change** tab sets the effect and time when screens and popups change.

![The moving background](images/en/tutorial/06-background.jpg)

### Settings

**Settings…** (`Ctrl+,`) is a window of tabs. Changes apply at once, and every tab has a way back to the defaults.

| Tab | Contents |
|---|---|
| **General** | Language, reopen last files when starting, clock on the status bar, zoom |
| **Editor** | Vim key bindings, backlinks at the end of the note, default view of a note, Markdown bar, readable line length, the title above the note, line numbers, indent guides, spell check, fold headings, fold indented lists, auto-pair brackets and quotes, smart lists, indent with tabs, tab size, strict line breaks, properties in the note, font size, line height, editor font |
| **Files & links** | Update links on rename, use [[wiki links]], new link format, where new notes go, where attachments go, deleted files, ask before deleting, show all files, excluded files, file recovery interval and keeping, recording format |
| **Daily notes & templates** | Daily note name format, folder and template, template folder, `{{date}}` and `{{time}}` formats, unique note folder, name format and template |
| **Core plugins** | Turn features on and off (the table below), open web links in the web viewer |
| **CSS snippets** | Your own CSS rules added to the screen. **Add a snippet**, then change its name, on/off and rules. Only snippets that are on apply |
| **Hotkeys** | The shortcut of every command ([Shortcuts](#shortcuts)) |
| **Theme · Font · Background · Screen change · Start page** | How the screens look |

![Settings](images/en/tutorial/52-settings.jpg)

### Core plugins

Features you do not use can be turned off; they leave the menus, the toolbar and the panels.

| Plugin | What it does |
|---|---|
| File explorer | The folders and files of the vault as a tree |
| Search | Find text, tags and properties in the whole vault |
| Quick switcher | Open a note by name |
| Command palette | Run any command by name |
| Backlinks · Outgoing links · Outline · Properties · Tags · Bookmarks | The parts of the right and left panels |
| Graph view | Notes and links as a graph (global and local) |
| Canvas | Lay out ideas as cards and connections |
| Page preview | Hover a link to preview the note |
| Daily notes · Unique note creator · Random note · Templates | Tools for making notes |
| Note composer | Merge notes, or extract a selection to a new note |
| Audio recorder | Record audio into the note |
| File recovery | Keeps older copies of notes to restore |
| Workspaces | Save the open tabs and panes under a name |
| Slides | Show a note as a slide show |
| Share as a site | Export notes as a static web site |
| Word count | Words and characters on the status bar |
| Bases | Notes as tables, cards and lists by their properties (.base) |
| Footnotes view · All properties | Footnotes in the right panel, all properties in the left |
| Web viewer | Web pages in a tab |

![Core plugins](images/en/tutorial/53-plugins.jpg)

## Shortcuts

**Tools › Hotkeys…** (or **Settings › Hotkeys**) changes the shortcut of every command. Find a command by name and press the new keys; a clash with another command is marked. **Changed only** and resetting one or all to the defaults are there too.

![Hotkeys](images/en/tutorial/54-hotkeys.jpg)

The default shortcuts (on macOS `Cmd` for `Ctrl`):

| Shortcut | Command |
|---|---|
| `Ctrl+N` | New note |
| `Ctrl+S` | Save |
| `Ctrl+Shift+O` | Open vault… |
| `Ctrl+Shift+H` | Start page |
| `F2` | Rename |
| `Ctrl+W` | Close tab |
| `Ctrl+Q` | Exit |
| `Ctrl+F` | Find in note |
| `Ctrl+H` | Replace |
| `Ctrl+Shift+F` | Search the vault |
| `Ctrl+L` | Toggle checkbox |
| `Ctrl+Shift+K` | Delete line |
| `Ctrl+B` | Bold |
| `Ctrl+I` | Italic |
| `Ctrl+/` | Comment |
| `Ctrl+K` | Insert link |
| `Ctrl+1` | Heading 1 |
| `Ctrl+2` | Heading 2 |
| `Ctrl+3` | Heading 3 |
| `Ctrl+4` | Heading 4 |
| `Alt+T` | Insert template… |
| `Ctrl+E` | Reading view / editing |
| `Ctrl+T` | New tab |
| `Ctrl+Tab` | Next tab |
| `Ctrl+Shift+Tab` | Previous tab |
| `Ctrl+Shift+T` | Reopen closed tab |
| `Alt+1` … `Alt+8` | Go to tab 1 … 8 |
| `Alt+9` | Go to last tab |
| `Alt+Enter` | Follow link under cursor |
| `Ctrl+Alt+Enter` | Open link under cursor in new tab |
| `Ctrl+Alt+Up` | Add cursor above |
| `Ctrl+Alt+Down` | Add cursor below |
| `Ctrl+D` | Select next occurrence |
| `Ctrl+Shift+D` | Select all occurrences |
| `Ctrl+;` | Add property |
| `Alt+Left` | Back |
| `Alt+Right` | Forward |
| `Ctrl+Shift+1` | Left panel |
| `Ctrl+Shift+2` | Right panel |
| `Ctrl+Shift+3` | Bottom panel |
| `Ctrl+Alt+C` | Chart from selection (a new chart window) |
| `Ctrl+=` | Zoom in |
| `Ctrl+-` | Zoom out |
| `Ctrl+0` | Zoom 100% |
| `Ctrl+Shift+L` | Switch language |
| `Ctrl+Shift+B` | Change moving background |
| `Ctrl+O` | Quick switcher… |
| `Ctrl+P` | Command palette… |
| `Ctrl+G` | Open graph view |
| `Alt+D` | Today's daily note |
| `Ctrl+Shift+E` | Files |
| `F5` | Start slides |
| `Ctrl+,` | Settings… |
| `F11` | Tutorial |
| `F1` | About… |

In the editor `Ctrl+Z` / `Ctrl+Y` (undo · redo), `Ctrl+A` (select all) and `Tab` / `Shift+Tab` (indent) work too.

## Help

| Menu | What it does |
|---|---|
| **Tutorial** (`F11`) | Shows every feature in 57 steps with a sample vault. **Next / Previous** on the card, play, the chapter list, **✕** or `Esc`. Your files are not touched, and the theme, language and panels it changes come back afterwards |
| **Tutorial document** | Every step of the tutorial with its picture and a "Try it" |
| **User's guide** | This document |
| **Hotkeys** | The hotkeys window |
| **Welcome window** | The window of the first start |
| **About** (`F1`) | Version, build information, platform, author |

![The tutorial](images/en/tutorial/02-home.jpg)

### Document windows

The user's guide and the tutorial document open in windows of their own (a new tab on the web). The bar at the top has **Go to chapter**, **Find in document** (`Ctrl+F`, `F3` for the next), 한국어 / English, **Print** (to the print window) and **Open in browser**. Choosing an open document again brings its window to the front.

![The tutorial document](images/en/tutorial/56-tutorialDoc.jpg)

### About and errors

**About** shows the version, build date, commit, platform, runtime and author. When something goes wrong an error window opens; **Copy** takes everything in it, to report it.

![About](images/en/tutorial/55-about.jpg)

## Installation and data

### Installing

| OS | Installer | Notes |
|---|---|---|
| Windows | `MyMDShare_<version>_x64-setup.exe` | Installs for your account (no administrator rights needed) |
| macOS | `MyMDShare_<version>.dmg` | Drag the program into Applications |
| Linux | `.deb`, `.rpm`, `.AppImage` | Registers the `.canvas` file type and its icon |
| Web | `index.html` on a web server | Runs in the browser without installing. Vaults live in the browser or in a folder you pick |

The Windows installer works like this:

1. At the start it asks for **한국어** or **English** (every time). The program also opens in that language on its first start.
2. If MyMDShare was installed before, it asks whether to remove the earlier program completely and install again. MyMDShare is installed once per computer.
3. It asks whether to delete the user data from earlier use (settings, shortcuts, the list of vaults, recent vaults and notes, file recovery copies, background pictures, tutorial history, window position). **Yes** deletes it all and starts fresh; **No** keeps the data, and only the preferences go back to their defaults at the next start. **The notes in your vault folders are not deleted either way.**
4. If MyMDShare is running, it asks whether it may close it.
5. A shortcuts page chooses desktop and Start menu shortcuts (with a shortcut to the user's guide).

Unattended installs (`/S`, `/P`) ask nothing and keep the data. The install folder holds the program, the user's guide and the tutorial document (HTML, Korean and English, with pictures) and the sample vaults.

![Recent](images/en/tutorial/05-recent.jpg)

### Where the data is

| What | Where |
|---|---|
| Notes and attachments | The vault folders (desktop default: `Documents\MyMDShare`). Ordinary files: back them up and sync them as they are |
| Per-vault settings (bookmarks, workspaces …) | The `.mymdshare` folder inside the vault |
| Deleted files (as set) | The vault's `.trash` folder or the system trash |
| Program settings, recent items | Windows: `%LOCALAPPDATA%\com.shkwon.mymdshare` · macOS: `~/Library/WebKit/com.shkwon.mymdshare` · Linux: `~/.local/share/com.shkwon.mymdshare` |
| File recovery copies, background pictures, window position | Windows: `%APPDATA%\com.shkwon.mymdshare` · macOS: `~/Library/Application Support/com.shkwon.mymdshare` · Linux: `~/.local/share/com.shkwon.mymdshare` |
| Web: browser vaults, settings | That browser's storage for the site |
