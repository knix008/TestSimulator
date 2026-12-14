# MyMDShare tutorial

A hands-on guide for first-time users of MyMDShare. It follows the in-app **Tutorial** through its 57 steps: each step has a screenshot, what it shows, and something to do yourself (**Try it**). Every feature is described in detail in the [User's guide](UsersGuide.en.md).

> 한국어: [Tutorial.md](Tutorial.md)

## Before you start

- Open MyMDShare as the desktop app (Windows · macOS · Linux) or in a web browser. The screens and steps are the same everywhere.
- The tutorial runs in the **Feature tour** sample vault, kept only in memory. Your own notes and folders are not touched, and the theme, language and panels it changes are put back when it ends.
- To start it: **Start the tutorial** on the start page, the tutorial toolbar button, **Help › Tutorial**, or `F11`.
- In its card: **Next / Previous** one step at a time, the play button to run to the end, the chapter list to jump to a chapter, **✕** or `Esc` to stop at any time.
- Do the **Try it** tasks after the tutorial, in a sample vault (**File › Vault › Sample vaults**) or in your own vault.

The pictures were taken from the real app running the tutorial (`cargo xtask tutorial docs` makes them again).

## Contents

1. [Start page](#1-start-page)
2. [Vaults and files](#2-vaults-and-files)
3. [Writing](#3-writing)
4. [Links](#4-links)
5. [Organizing](#5-organizing)
6. [Views](#6-views)
7. [Tools](#7-tools)
8. [Sharing](#8-sharing)
9. [Customizing](#9-customizing)
10. [Help](#10-help)

## 1. Start page

### 1. Welcome to MyMDShare

A program for writing Markdown notes and linking them into a knowledge base. The tour uses a sample vault that lives only in memory, so your own files are never touched.

![Welcome to MyMDShare](images/en/tutorial/01-welcome.jpg)

**Try it:** Press **Start the tutorial** on the start page, or `F11`. The tutorial uses a sample vault kept only in memory, so click around freely.

### 2. The Start button

The Start button in the title row opens this page any time; pressed again, it takes you back to your notes (Ctrl+Shift+H).

![The Start button](images/en/tutorial/02-home.jpg)

**Try it:** Press **Start** at the left of the title bar to open the start page, and press it again to go back to your notes (`Ctrl+Shift+H`).

### 3. Quick actions

Open a vault, make a new one, manage vaults, the tutorial, theme, language and settings, one click each.

![Quick actions](images/en/tutorial/03-startActions.jpg)

**Try it:** In the **Quick actions** card, use **Open vault** (`Ctrl+Shift+O`) to open a folder of notes, or **New vault** to make an empty one.

### 4. Sample vaults

Guide, Zettelkasten, project, journal, research and study — six sample vaults to start from.

![Sample vaults](images/en/tutorial/04-samples.jpg)

**Try it:** In the **Sample vaults** card press **Feature tour**: the notes of this tutorial open. Open another sample too.

### 5. Recent vaults and notes

The vaults and notes you opened lately gather here; one click opens them.

![Recent vaults and notes](images/en/tutorial/05-recent.jpg)

**Try it:** Open a vault, come back with the **Start** button and check that it and its notes appear in the **Recent** card; click one to open it again.

### 6. Moving background

Pick the background of the start page, change it on a timer, or use a picture.

![Moving background](images/en/tutorial/06-background.jpg)

**Try it:** In the **Moving background** card choose a background and change **Auto change**. `Ctrl+Shift+B` changes the background at once.

## 2. Vaults and files

### 7. The vault

A vault is just a folder of Markdown files. Files and search are on the left, the notes in the middle, backlinks and the outline on the right.

![The vault](images/en/tutorial/07-vault.jpg)

**Try it:** In the sample vault open the **Start here** note. Look at the left panel (files, search), the note in the middle and the right panel (backlinks, outline).

### 8. The file list

Expand folders, drag to move, F2 or double-click to rename. The right-click menu has every file action.

![The file list](images/en/tutorial/08-files.jpg)

**Try it:** In the file list pick a note, rename it with `F2` and drag it into another folder. Try **Duplicate** in its right-click menu. Links to a renamed note are updated with it.

### 9. Managing vaults

Switch between vaults, make new ones (in Documents, a folder you pick, or inside the browser) and remove them from the list.

![Managing vaults](images/en/tutorial/09-manageVaults.jpg)

**Try it:** Open **File › Vault › Manage vaults…**, choose another vault in the list and open it.

### 10. Quick switcher

Ctrl+O opens a note from a few letters of its name; Shift+Enter makes it when it does not exist.

![Quick switcher](images/en/tutorial/10-quickSwitcher.jpg)

**Try it:** Press `Ctrl+O` and type part of a note name (for example "link"). Choose with the arrow keys and open with `Enter`. A name that does not exist becomes a new note with `Shift+Enter`.

### 11. Command palette

Ctrl+P finds and runs any command by name; the ones you used lately come first.

![Command palette](images/en/tutorial/11-palette.jpg)

**Try it:** Press `Ctrl+P`, type "graph" and run **Open graph view**. Commands with a shortcut show their keys on the right.

### 12. New note

Ctrl+N makes a note with its title selected, ready for its name.

![New note](images/en/tutorial/12-newNote.jpg)

**Try it:** Make a new note with `Ctrl+N`, type "My first note" over the selected title and press `Enter`.

## 3. Writing

### 13. Live preview

Formatting shows as you type; only the line with the cursor shows its Markdown marks.

![Live preview](images/en/tutorial/13-livePreview.jpg)

**Try it:** Type `# Heading` and `**bold**` in your note, then move the cursor to another line: the Markdown marks hide and only the formatting stays.

### 14. The Markdown bar

Every note tab has a Markdown bar on top: headings (#), bold (**), italic (*), strikethrough (~~), highlight (==), code (`), math ($), links ([[ ]]), tags (#), lists, checklists, quotes, callouts, tables, code blocks, diagrams and footnotes, one button each.

![The Markdown bar](images/en/tutorial/14-formatToolbar.jpg)

**Try it:** Select a word and press the `**` button on the Markdown bar, then `Ctrl+I`. Make a to-do list with the bar's `- [ ]` button and tick an item with `Ctrl+L`.

### 15. Slash commands

Type / to insert headings, tables, callouts, math, diagrams or templates; type [[ to pick a note to link.

![Slash commands](images/en/tutorial/15-slash.jpg)

**Try it:** On an empty line type `/` and choose **Table**. Then type `[[` and pick another note from the list to link it.

### 16. Insert

The … button at the end of the Markdown bar (or the Insert menu) adds code blocks, math, tables, callouts, footnotes, mermaid diagrams, embedded queries, date and time.

![Insert](images/en/tutorial/16-insertMenu.jpg)

**Try it:** Use the **…** button at the end of the Markdown bar (or **Insert › Blocks**) to add a **Callout** and a **Math block**.

### 17. Pictures and table sizes

Drop a picture on a note or use Insert a picture. Drag a picture's bottom-right corner to size it, or the picture itself to move it. Drag a table's column border to set the column width, or its bottom-right corner to set the table's width. Files that are not pictures go in as links that open in their own program.

![Pictures and table sizes](images/en/tutorial/17-pictures.jpg)

**Try it:** In **Start here** drag the picture's corner to size it and drag the picture to another line. Then drag a column border of **A sized table** below.

### 18. Reading view

Ctrl+E switches between editing and reading. Math (LaTeX), diagrams and code highlighting are drawn.

![Reading view](images/en/tutorial/18-reading.jpg)

**Try it:** Open the **Math and diagrams** note and switch to the reading view with `Ctrl+E` to see the math and diagrams drawn. `Ctrl+E` again goes back to editing.

### 19. Source mode

Source mode shows the plain Markdown.

![Source mode](images/en/tutorial/19-source.jpg)

**Try it:** Turn on **View › Source mode** to see the plain Markdown, and choose it again to go back to live preview.

### 20. Find and replace

Ctrl+F finds in the note, Ctrl+H replaces; Ctrl+Shift+F searches the whole vault.

![Find and replace](images/en/tutorial/20-find.jpg)

**Try it:** Find a word in the note with `Ctrl+F` and replace it with `Ctrl+H`. `Ctrl+Shift+F` searches the whole vault.

### 21. Multiple cursors

Alt+click or Ctrl+Alt+Down adds a cursor; Ctrl+D picks the next same word. What you type goes to every cursor at once; Esc goes back to one.

![Multiple cursors](images/en/tutorial/21-multiCursor.jpg)

**Try it:** On a few list lines add cursors with `Ctrl+Alt+Down` and type. On a word press `Ctrl+D` a couple of times to pick the same word again and change them together. `Esc` goes back to one cursor.

## 4. Links

### 22. Wiki links

[[Note name]] links another note; [[Note#Heading]], [[Note|alias]] and ![[Note]] (embed) work too. Renaming a note updates its links.

![Wiki links](images/en/tutorial/22-wikilinks.jpg)

**Try it:** Type `[[Start here]]` in a note and follow it with `Ctrl`+click (a plain click in the reading view). Embed the note with `![[Start here]]`.

### 23. Backlinks

The notes linking here. Unlinked mentions below name this note without a link; one click turns them into links.

![Backlinks](images/en/tutorial/23-backlinks.jpg)

**Try it:** In the **Backlinks** pane of the right panel click a note that links here. Open **Unlinked mentions** and press **Link** to turn a mention into a link.

### 24. Outgoing links

The notes this one links to; ones that do not exist yet are made with a click.

![Outgoing links](images/en/tutorial/24-outgoing.jpg)

**Try it:** In **Outgoing links** click a dimmed name (a note that does not exist yet) to create it.

### 25. Graph view

Notes are dots, links are lines. Drag, zoom with the wheel, click a dot to open its note.

![Graph view](images/en/tutorial/25-graph.jpg)

**Try it:** Open the graph with `Ctrl+G` and drag a dot. Zoom with the wheel, hover a dot to highlight its neighbours and click it to open the note.

### 26. Graph settings

Filters, colour groups (by query), display (arrows, labels, sizes) and forces (centre, repel, link distance).

![Graph settings](images/en/tutorial/26-graphSettings.jpg)

**Try it:** In **Tools › Graph settings…** add a **Groups** entry with a search (for example `path:Templates`) and a colour, and change the forces to reshape the graph.

### 27. Local graph

Only the current note and its neighbours; raise the depth to see further.

![Local graph](images/en/tutorial/27-localGraph.jpg)

**Try it:** Open **Local graph** in the right panel and raise **Depth** to 2 to see the neighbours of the neighbours.

## 5. Organizing

### 28. Tags

Tags from #tag and the tags property, with counts; nest them as #parent/child.

![Tags](images/en/tutorial/28-tags.jpg)

**Try it:** Click a tag in the **Tags** pane of the left panel to search for it. Type `#newtag` in a note and see it join the list.

### 29. Search

Search the whole vault with tag:, path:, file:, line:, section:, [property:value], "phrases", -exclusions and /regex/.

![Search](images/en/tutorial/29-search.jpg)

**Try it:** Open the search with `Ctrl+Shift+F` and type a word. Narrow the results with `tag:`, `path:`, `"an exact phrase"` and `-word`.

### 30. Bookmarks

Bookmark notes, folders and searches you use often.

![Bookmarks](images/en/tutorial/30-bookmarks.jpg)

**Try it:** Open a note, press **Bookmark / unbookmark** on the toolbar, then open it from the **Bookmarks** pane in the left panel.

### 31. Properties

The YAML front matter at the top of the note: text, list, number, checkbox, date and tag properties.

![Properties](images/en/tutorial/31-properties.jpg)

**Try it:** In the **Properties** pane press **Add property** and give it a name and a value. It is saved as YAML front matter at the top of the note.

### 32. Inspector

Edit the element at the caret — heading, link, image, tag, task, list item, callout, code or math block, table cell — right in the right panel. On a canvas it edits the selected card or connection.

![Inspector](images/en/tutorial/32-inspector.jpg)

**Try it:** Put the caret in a table cell of **Formatting** and change the cell and the column alignment in the **Inspector**, then press **Row below**. On a heading you can change its level (H1–H6).

### 33. Outline

The note's headings as a table of contents; click one to go there.

![Outline](images/en/tutorial/33-outline.jpg)

**Try it:** Open a note with several headings (for example **Formatting**) and click a heading in **Outline** to jump there.

## 6. Views

### 34. Splits

Split right or down to see notes side by side; drag tabs between panes.

![Splits](images/en/tutorial/34-split.jpg)

**Try it:** Split the view with **View › Split right** and open another note on the right. Drag a tab to the other side.

### 35. Canvas

Place text cards, notes, images and web pages freely and connect them. Right-click the background to add cards.

![Canvas](images/en/tutorial/35-canvas.jpg)

**Try it:** Press **New canvas** on the toolbar and right-click an empty spot to add a card and a note. Drag the dot on a card's edge to another card to connect them.

### 36. Bases

A base (.base) shows the notes a filter finds as a table, cards or a list by their properties. Click a column header to sort, double-click a cell to change the note's property. The buttons above change columns, sort, grouping and the filter, and a base can keep several views.

![Bases](images/en/tutorial/36-bases.jpg)

**Try it:** Open the **Note list** base, switch to the **List** view, then sort by a column header in the table view and add a column with **Columns**.

### 37. Tabs

Each note gets a tab. Ctrl+click opens a new tab, Ctrl+Tab moves on, pinned tabs stay.

![Tabs](images/en/tutorial/37-tabs.jpg)

**Try it:** Open notes in new tabs with `Ctrl`+click in the file list and move between them with `Ctrl+Tab`. Right-click a tab and choose **Pin tab**.

### 38. Stacked tabs

Stack tabs (View › Tabs) lays a pane's tabs side by side; covered tabs stay as strips with their titles. Tabs can also be linked, or moved to a window of their own.

![Stacked tabs](images/en/tutorial/38-stackedTabs.jpg)

**Try it:** Right-click a tab, choose **Stack tabs** and scroll sideways. Right-click another tab for **Link with another tab…**, and use **Move to new window** to give a tab a window of its own.

## 7. Tools

### 39. Daily notes

Alt+D opens or makes today's note; its format, folder and template are in Settings.

![Daily notes](images/en/tutorial/39-daily.jpg)

**Try it:** Open today's daily note with `Alt+D`. Move to the previous and next days with **Go › Daily notes**.

### 40. Templates

Insert a note from the template folder; {{title}}, {{date}} and {{time}} are filled in.

![Templates](images/en/tutorial/40-templates.jpg)

**Try it:** In a note press `Alt+T` and choose a template. Check that `{{date}}` and `{{title}}` became today's date and the note's title.

### 41. File recovery

Copies are kept as notes are saved; preview an older state and restore it.

![File recovery](images/en/tutorial/41-recovery.jpg)

**Try it:** Change a note a few times, then choose it in **Tools › File recovery…**, preview an older copy and press **Restore this copy**.

### 42. Workspaces

Save the open tabs, splits and panes under a name and bring them back.

![Workspaces](images/en/tutorial/42-workspaces.jpg)

**Try it:** Split the view, change the panels and save the layout under a name with **Tools › Save workspace…**. Change the layout, then load it again from **Tools › Workspaces**.

### 43. Slides

A note split at --- becomes a slide show (F5). Arrows move, Esc ends.

![Slides](images/en/tutorial/43-slides.jpg)

**Try it:** Open the **Slides example** note, whose parts are separated by `---` lines, and press `F5`. Move on with the arrow keys or `Space`, stop with `Esc`.

### 44. Sort data

Right-click inside a table to sort it by that column or another one, ascending or descending. Whole rows move, and one Ctrl+Z undoes it. A list or selected lines sort A to Z, by number or by length.

![Sort data](images/en/tutorial/44-sortData.jpg)

**Try it:** Right-click inside the table of the **Formatting** note and choose **Sort data › Sort by "Price" · Descending**. The rows go most expensive first, and one `Ctrl+Z` brings them back. Inside a list the same menu sorts the lines A to Z or by number.

### 45. Chart windows

A table, selected rows or "name: value" lines become a chart window (Ctrl+Alt+C). Switch between columns, bars, line, area, pie and scatter, turn series off, edit the data, save it as a picture or print it. Open as many windows as you like.

![Chart windows](images/en/tutorial/45-chartWindow.jpg)

**Try it:** Click inside the table and press `Ctrl+Alt+C` (or **Tools › Chart from selection**). In the chart window switch the form to a line or a pie, and under **Data** turn a series off or change a value. Select just two rows and press it again: another chart window opens.

## 8. Sharing

### 46. Export and web site

Export a note, its linked notes, a folder or the whole vault as PDF, HTML or Markdown, or as a web site with search and backlinks.

![Export and web site](images/en/tutorial/46-export.jpg)

**Try it:** In **File › Export › Share as a web site…** choose the whole vault and a folder. Open the `index.html` it makes in a browser and try the links and the search.

### 47. Print

Choose the paper (or a custom size), orientation, margins on each side, scale, header and footer, page numbers, page range, two-sided and black and white, and print with a preview.

![Print](images/en/tutorial/47-print.jpg)

**Try it:** Open **File › Print…** (or the toolbar Print button) and change the paper size, margins (custom too), header and footer and page numbers while watching the preview. **Print** sends it straight to the chosen printer.

## 9. Customizing

### 48. Themes

The dice picks a random theme, the arrow lists them all; you can also make your own colours.

![Themes](images/en/tutorial/48-theme.jpg)

**Try it:** Change the theme with the dice button at the right of the toolbar, and open the theme list with the arrow beside it to choose one.

### 49. Language

Switches between Korean and English (Ctrl+Shift+L).

![Language](images/en/tutorial/49-language.jpg)

**Try it:** Switch to Korean with the flag button on the toolbar (`Ctrl+Shift+L`) and back to English.

### 50. Panels

Fold and unfold the side panels; drag their edges to resize them.

![Panels](images/en/tutorial/50-panels.jpg)

**Try it:** Collapse and expand the left and right panels with `Ctrl+Shift+1` and `Ctrl+Shift+2`. Drag a panel edge to change its width.

### 51. Bottom panel

The panel under the notes. Tasks gathers every checklist of the vault and ticks them in place, Unresolved links lists the notes not made yet, and Log shows what the app reported in this session.

![Bottom panel](images/en/tutorial/51-bottomPanel.jpg)

**Try it:** Open the bottom panel with `Ctrl+Shift+3` and tick a box under **Tasks**: the note's `- [ ]` becomes `- [x]`. Click a name under **Unresolved links** to create that note.

### 52. Settings

The editor (font, line numbers, folding), files & links (where new notes and attachments go, link format), daily notes, screen effects.

![Settings](images/en/tutorial/52-settings.jpg)

**Try it:** Open the settings with `Ctrl+,` and turn on line numbers under **Editor**. Changes apply at once.

### 53. Core plugins

Turn off what you do not use; it disappears from the menus and panes.

![Core plugins](images/en/tutorial/53-plugins.jpg)

**Try it:** In **Tools › Core plugins…** turn **Slides** off, check that it left the **Tools** menu, and turn it on again.

### 54. Hotkeys

Change the hotkey of any command; clashes are shown.

![Hotkeys](images/en/tutorial/54-hotkeys.jpg)

**Try it:** In **Tools › Hotkeys…** find a command by name and press a new key for it. A key used by another command is marked.

## 10. Help

### 55. About

The ⓘ button shows the version, build information and the author (SHKWON, knix008@naver.com). Errors open a popup with every detail, ready to copy.

![About](images/en/tutorial/55-about.jpg)

**Try it:** Open the About window with `F1` or the ⓘ toolbar button to see the version and build.

### 56. Tutorial document

The tutorial document and the user's guide in the Help menu explain every feature with pictures.

![Tutorial document](images/en/tutorial/56-tutorialDoc.jpg)

**Try it:** Open **Help › Tutorial document** and **Help › User's guide**. At the top you can jump to a chapter, search the document and print it.

### 57. Done

That is the tour. Run it again any time with F11 or Help › Tutorial. Now make a vault of your own!

![Done](images/en/tutorial/57-finish.jpg)

**Try it:** Make your own vault with **New vault** on the start page and write your first note. Any feature can be found by name in the `Ctrl+P` command palette.

