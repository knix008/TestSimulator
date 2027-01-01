# MyTextMaster User's Guide

MyTextMaster is an editor for **Markdown**, **HTML** and **plain text** documents. It has the editing features of Notepad++ and TextMate (tabs, syntax highlighting, find and replace, find in files, bookmarks, macros, multiple cursors, snippets, encoding conversion) plus a Markdown preview and **WYSIWYG** editing, **CSV as a spreadsheet (like Excel)**, picture, video, audio and PDF viewers, a **hex editor** and English and Korean **spell checking**. It runs as a desktop program (Tauri) on Windows, macOS and Linux and in a web browser, with the same screens.

![The MyTextMaster start page](images/en/start.webp)

*The start page — quick actions, recent items, new documents, samples and a moving background*

## 1. Install and run

| Platform | Installer | Built with |
| --- | --- | --- |
| Windows | `MyTextMaster-Setup-<version>.exe` | `npm run build:win` |
| macOS | `MyTextMaster-<version>-<arch>.dmg` | `npm run build:mac` |
| Linux | `.deb` / `.rpm` / `.AppImage` | `npm run build:linux` |
| Web | `MyTextMaster-Web-<version>.zip` | `npm run build:webapp` |

- `npm run build:all` builds this operating system's installers and the web app. The files are copied to `release/` and to the project folder.
- While developing, `npm start` opens the desktop window and `npm run dev` the browser version (<http://localhost:1472>).
- `npm run clean` removes build and test output, `npm run clean:all` also `node_modules` (`-- --dry-run` only lists what would go).
- Unzip the web app onto any web server (static hosting). Features that work on the disk directly, such as the explorer and find in files, are in the desktop version only.
- Several copies can run at once. The Windows installer lets `.md` files open with MyTextMaster.

## 2. The window

The window has no system title bar: the top row is the title bar.

![The editing window](images/en/window.webp)

*Menu bar and toolbar, outline on the left, document tabs, editor and preview, information on the right, the Problems panel below, the status bar*

| Part | What it does |
| --- | --- |
| **Menu bar** | The program's icon, name and version, Home, the File, Edit, Format, Insert, Tools, Macro, View and Help menus, and minimise / maximise / close on the right. Drag an empty spot to move the window; double-click it to maximise, and again to restore, as with any window. `Alt` alone opens the File menu. |
| **Toolbar** | Buttons for common commands; pointing at one shows its name and shortcut at once. The window has a minimum width so no button is ever cut off. |
| **Left panel** | Explorer · Outline · Open documents |
| **Document tabs** | One tab per open document; `●` marks unsaved changes. |
| **Editing area** | Editor and preview side by side, WYSIWYG, the CSV grid, or a viewer (picture, video, PDF, hex) |
| **Right panel** | Information (line counter, statistics, file details, hashes) · Bookmarks · Find in files |
| **Bottom panel** | The **Problems** and **Log** tabs |
| **Status bar** | Document kind and syntax, line counter (line / lines, column), words and characters, problems, save state, spelling dictionaries, indentation, line endings, encoding |
| **Resize marker** | The dots at the bottom right: drag to resize the window. |

### Collapsing and expanding the panels

![Side panels collapsed and the Log tab of the bottom panel](images/en/panels.webp)

*Collapsed side panels leave a narrow bar of icons. The bottom panel has the Problems · Log tabs*

- The **Left panel**, **Bottom panel** and **Right panel** buttons at the right end of the top row, just left of **Minimize**, turn them on and off (`Ctrl+Shift+B`, `Ctrl+Shift+J`, `Ctrl+Alt+B`). The button of an open panel is highlighted.
- Each panel's title bar ends with a **collapse** button (a window with an arrow). A collapsed side panel becomes a narrow bar of icons; its **expand** button or a tab icon opens it again.
- The bottom panel has the **Problems / Log** tabs on the left, each with a count, and on the right the problem counts (errors, warnings, notes) or **Clear the log**.
- Drag a panel's edge to change its width or height. Sizes and open panels are remembered.

## 3. The start page

The start page appears when the program starts (Settings can turn it off). **Home** in the menu bar shows it again at any time; pressing it once more goes back to the document.

- **Program card** (top): the icon, name and version on the left, the user's guide, keyboard shortcuts, help and New Markdown buttons on the right. This card is fixed: it cannot be moved or resized.
- **Quick actions**: open, new Markdown / HTML / text, new from the clipboard, open a folder (explorer), the user's guide, theme settings, switch language, settings, start page settings, about, exit.
- **Recent**: recent files and folders; a folder opens in the explorer. `×` only removes it from the list.
- **New**: 10 templates (blank Markdown, HTML and text, README, meeting notes, blog post, to-do list, changelog, web page, letter).
- **Sample documents**: 10 Markdown, 10 HTML and 10 text and code files (Python, SQL, YAML, INI, CSS, CSV, TSV, JSON, a log …). Save one to keep your own copy.
- **Moving background**: 24 backgrounds (three rows of eight), shuffle, pause, **speed** (0–100: 50 is normal, 100 twice as fast), **card opacity** (0–100), random and an automatic change interval.

![Sample documents and the moving background on the start page](images/en/start-cards.webp)

*Sample documents (10 each of Markdown, HTML and text) and the 24 moving backgrounds with the speed and opacity sliders*

The top row has **Show the start page at start**, **Start page settings** and **Auto arrange**. Drag the other cards by their `≡` handle and resize them from the bottom-right corner; double-click the corner to fit the contents. **Auto arrange** restores the first layout.

## 4. The explorer (left panel)

![The explorer](images/en/explorer.webp)

*Drives and Home, Desktop, Documents and Downloads, the tool row and the folder tree (desktop version)*

- At the top are the **system drives** (`C:` `D:` … on Windows, `/` and mounted volumes on macOS and Linux) and **Home · Desktop · Documents · Downloads**, lined up in columns of equal width. Click one to make it the explorer's root. These buttons and the tool row stay in view while the tree scrolls.
- Below is the chosen folder's **tree** (only the tree scrolls). Click a folder to expand it (folders and files with their sizes); click a file to open it. A folder stays where it is on screen when you expand or collapse it; only what is below it changes. The current document is highlighted.
- The tool row: parent folder, choose a folder (`Ctrl+Shift+F2`), the current document's folder, refresh, show hidden files, collapse all.
- Right-click a file to open it, open it in the hex editor, with the default program or in the file manager, copy its path or name, or search in its folder.
- Right-click a folder to expand / collapse it, show it at the top of the explorer, open it in the file manager, search in it, copy its path or name, or refresh it. Empty space in the tree offers the toolbar's commands (up, choose folder, refresh, hidden files, collapse all).
- At the bottom of the left panel are the **Symbols** palette and, under it, the **Emoji** palette (see *Symbols* and *Emoji* below).
- A tab's right-click menu › **Show in explorer** expands the document's folder.
- The same panel's **Outline** tab lists the document's headings — for code files (JavaScript, TypeScript, Python, C/C++, Java, C#, Go, Rust, PHP, Ruby, shell, PowerShell, CSS, SQL, INI, YAML, Lua, Kotlin, Swift) it is a **function list** (classes, functions and methods, nested by indentation; click to go to the line) — the **Open documents** tab the open documents. The web version shows an **Open…** button instead of the explorer.

### Symbols

- Click a character in the **Symbols** palette, just above the emoji palette, and it is typed at the cursor (with no editable document it is copied). They are drawn with a text font, so ☀ ⚠ ♠ stay plain characters rather than colour emoji.
- Categories (15, plus recently used): punctuation (… ※ § † ‰), brackets (「」 【】 《》), math (± × ÷ ≠ ≤ ∑ ∫ √ ∞ ∈), fractions and super/subscripts (½ ¾ ² ₂), arrows (← → ⇒ ↻), currency (₩ € £ ¥ ₿), units (℃ ㎏ ㎡ № ™), Greek (Α–Ω α–ω), Latin extended (é ñ ü ß), circled and parenthesized numbers and Roman numerals (① ⑴ ❶ Ⅻ ⓐ), Hangul jamo and circled Hangul (ㄱ ㅏ ㉠ ㉮ ㈜), shapes, stars and card suits (■ ▲ ◆ ● ★ ♠), box drawing and blocks (┌ ┼ ═ ▒ █), keyboard, technical and check marks (⌘ ⇧ ⏎ ✓ ☑), music, zodiac, chess and more (♪ ♯ ♈ ♔ ⚀).
- Its recently used list is kept apart from the emoji one. The right-click menu, folding and the splitter above it work as in the emoji palette.

### Emoji

- Click an emoji in the **Emoji** palette at the bottom of the left panel and it is typed at the cursor (editor or WYSIWYG). With no editable document it is copied to the clipboard.
- Categories: recently used, smileys & emotion, hands & people, hearts & flowers, animals & nature, food, activities, travel & places, objects, symbols, **text symbols** (★ ※ → ① ㉠ 「」 and other special characters), flags. Hover a character to see its Unicode code (`U+1F600`).
- Right-click: insert, copy, copy code, copy HTML character reference (`&#x1F600;`), clear recently used, fold. Click its title bar or the button at its right end (an arrow down while open, up while folded) to fold or unfold it. Drag the splitter above the palette up or down to change its height, which is kept. A line separates the category buttons from the characters.

### Each panel has its own right-click menu

| Where | Menu |
|---|---|
| Editor | spelling (suggestions, replace everywhere, add to dictionary, ignore all), add selected words to dictionary, undo, cut / copy / paste, find, bookmark, formatting, case, encode, Spelling submenu |
| Explorer | different for a file, a folder and empty space (see above) |
| Outline / Structure | go to, copy text, copy this line, fold / unfold all |
| Problems | go to, (spelling) suggestions / add to dictionary / ignore all, copy, copy all |
| Log | copy this line, copy all, clear log |
| Bookmarks | go to, copy this line, remove bookmark, previous / next, clear all |
| Find in files results | open, show in the Explorer panel, copy this line, copy path |
| Information | copy value, copy all information, compute hashes |
| Preview | copy selection, select all, copy link address, copy / export HTML, print, sync scrolling, close preview |
| Tab / empty tab row | the tab menu / new, open, close all |

## 5. Documents

![Several documents in tabs and the open documents list](images/en/tabs.webp)

*Every document gets a tab; the left panel's **Open documents** tab lists them*

### New and open

- **New** (`Ctrl+N`): the kind in Settings ("New document kind": plain text `.txt` by default; Markdown or HTML can be chosen). The `+` on the tab row or a double-click on its empty part does the same.
- **New from template** and **New from clipboard** (the kind is guessed).
- **Open…** (`Ctrl+O`): several files at once. Files dropped on the window from a file manager open too.
- The kind comes from the extension: Markdown (`.md` …), HTML (`.html` …), text (`.txt` and code and configuration files), **CSV / TSV** (as a grid), **pictures**, **video**, **audio**, **PDF** (in a viewer) and binary files (in the hex editor).

### Save

- **Save** (`Ctrl+S`), **Save as…** (`Ctrl+Shift+S`), **Save all** (`Ctrl+Alt+S`).
- A document keeps its **encoding** (UTF-8, UTF-8 with BOM, UTF-16 LE/BE, EUC-KR) and **line endings** (LF, CRLF); change them on the status bar.
- **Character sets** (Encoding menu, desktop): 34 sets — Western and Central European, Cyrillic, Greek, Turkish, Hebrew, Arabic, Baltic, Nordic, Vietnamese, Thai, Japanese (Shift_JIS, EUC-JP, ISO-2022-JP), Chinese (GBK, GB18030, Big5), Korean and more. **Reopen with character set** reads a file that looks garbled again in that set; **Convert to character set (save)** saves the text in it (characters it cannot hold are reported).
- **Sessions** (File menu): **Save session…** keeps the open files and the current one in a `.mtsession` file; **Load session…** opens them all again (missing files are reported).
- Saving writes a temporary file first and then replaces the original, so the original is never left half-written.
- When another program changes the file, you are told when you come back to the window. There is **auto-save** (Settings › Files) and **reopen last documents** (unsaved text included).

### Tabs

- `×`, the middle button or **Close tab** (`Ctrl+W`). Only a document with unsaved changes asks **Save / Don't save / Cancel**. With no change (a new document from a template or a paste left as it was, or edits undone) it closes without asking, and quitting does the same. **Undo / Redo** on the toolbar and in the Edit menu are on only when there is something to undo or redo.
- The right-click menu: close others, close to the right, close all, save, rename, open in the hex editor, copy the path or name, open the containing folder, show in explorer.
- `Ctrl+Tab` / `Ctrl+Shift+Tab` move between tabs. `‹` `›` are always at the right end of the tab row to scroll it when there are many tabs (greyed while every tab fits); the mouse wheel over the tab row scrolls it too. `+` next to the last tab opens a new document. Right-click empty space in the tab row for new, open and close all.

## 6. Editing

![Find and replace](images/en/find.webp)

*`Ctrl+H` — every match is marked; match case, regular expressions and whole words can be chosen*

| Feature | How |
| --- | --- |
| Find / replace | `Ctrl+F` / `Ctrl+H` — match case, whole word, regular expression, replace all |
| Find and replace in files | `Ctrl+Shift+F` — the right panel: folder, extensions, case and whole word; click a result to go to its line. Write **Replace with** and press **Replace all** to replace in every file found (it asks first). Open documents change in the editor (undo works; save them), the other files change on disk at once (encoding and line endings kept) (desktop) |
| Go to line | `Ctrl+G` or the line counter on the status bar |
| Multiple cursors | `Alt+click`, select the next occurrence `Ctrl+D`, rectangular selection `Alt+drag` |
| Move / duplicate lines | `Alt+↑/↓`, `Shift+Alt+↓` |
| Indent · comment | `Tab` / `Shift+Tab`, `Ctrl+]` / `Ctrl+[`, `Ctrl+/` |
| Folding | `⌄` by the line numbers, **Fold all** `Alt+0`, **Unfold all** `Alt+Shift+0`, **Fold / unfold level** `Alt+1…8` / `Alt+Shift+1…8` (in Markdown the heading levels) |
| Find all | The search bar's **Find all** / **Find all in open documents** buttons, the Edit menu (`Alt+F7` / `Alt+Shift+F7`) — the search bar's query (with its case, regex and whole-word options), else the selected word. Listed in the bottom panel's **Find results** tab |
| Hide lines | Select lines, `Alt+H` — they go behind a grey bar (the text stays); click the bar or `Alt+Shift+H` to show them |
| Bookmarks | `Ctrl+F2` toggles (or click left of the line numbers), `F2` next, `Shift+F2` previous; listed in the right panel's **Bookmarks** tab. **Edit › Bookmarks** also cuts, copies, replaces with the clipboard or deletes the bookmarked lines, deletes the lines without a bookmark, and inverts the bookmarks |
| Mark with a style | **Edit › Mark with a style**: every place the selected text (or the word at the cursor) appears gets one of five colours, and keeps it as you edit. **Next mark** `Ctrl+Alt+N`, **Previous mark** `Ctrl+Alt+P`, clear one style or all |
| Column editor | `Alt+C` — puts the same text or a **number sequence** (start, increase, repeat; decimal, hex, octal or binary; leading zeros or spaces) at the cursor's column on each line: on the selected lines (or an `Alt+drag` box selection), otherwise from the cursor's line to the end |
| Completion · snippets | Words in the document complete. In Markdown type `h1` `link` `img` `table` `code` `task` `details` `front` …, in HTML `html5` `a` `img` `div` `ul` `table` `form` … and pick from the list for a template with fields; `Tab` goes to the next field |
| Read-only | **Edit › Read-only** |

![The Edit menu](images/en/edit-menu.webp)

*The Edit menu — undo, cut, copy and paste, find and replace, find in files, go to line, line commands, bookmarks, read-only*

The right-click menu has spelling suggestions, undo, cut / copy / paste, find, bookmarks, bold, link, case and encoding.

### Macros (as in Notepad++)

1. **Macro › Start recording** (`Ctrl+Shift+R`); a red **REC** blinks in the menu bar.
2. Type and press keys (Enter, arrows, delete, `Ctrl+…` commands).
3. **Stop recording** (`Ctrl+Shift+T`).
4. **Play** (`Ctrl+Shift+P`) once, or **Play several times…** with a count.
5. **Save the macro…** keeps the last macro under a name. Run it later — also after a restart — from **Macro › Saved macros**; **Delete a saved macro** removes it.

## 7. Format and insert

Format commands put **Markdown marks into Markdown documents and HTML tags into HTML documents**; a second press removes them. In WYSIWYG they apply to the text you see.

![The Format menu](images/en/format-menu.webp)

*The Format menu — bold, italic, strikethrough and code, headings, lists, quotes, links, pictures and code blocks*

| Command | Key | Markdown | HTML |
| --- | --- | --- | --- |
| Bold / italic / strikethrough | `Ctrl+B` / `Ctrl+I` / `Ctrl+Shift+X` | `**` / `*` / `~~` | `<strong>` / `<em>` / `<del>` |
| Inline code | ``Ctrl+` `` | `` ` `` | `<code>` |
| Heading 1–4, paragraph | `Ctrl+1`…`Ctrl+4`, `Ctrl+0` | `#`…`####` | `<h1>`…`<h4>`, `<p>` |
| Bulleted / numbered / task list | `Ctrl+Shift+8` / `7` / `9` | `-` / `1.` / `- [ ]` | `<ul>` / `<ol>` |
| Quote | `Ctrl+Shift+Q` | `>` | `<blockquote>` |
| Link / picture / code block | `Ctrl+K` / `Ctrl+Shift+I` / `Ctrl+Shift+C` | `[text](url)` / `![alt](path)` / ```` ``` ```` | `<a>` / `<img>` / `<pre><code>` |

The **Insert** menu also has a table (columns and rows), a horizontal rule, a footnote and the date and time (`F5`).

![The insert table dialog](images/en/insert-table.webp)

*Insert › Table — choose the columns and rows for a table with a header*

## 8. Pictures like characters

![A picture shown in the editor](images/en/pictures.webp)

*A small picture right under `![alt](images/chart.png)`; the preview shows it at its own size*

- After `![alt](path)` or `<img>` in a Markdown or HTML document, **the picture shows small, in the text** (View › Show pictures in the editor). Delete it like a character and the picture goes too.
- **Drop a picture file** from a file manager onto the document to put it where you drop it, or **paste** a screenshot (`Ctrl+V`).
  - A saved document: the picture is copied to an `images/` folder next to it and `![name](images/name.png)` goes in (`-2`, `-3` … when the name is taken).
  - An unsaved document and the web version: the picture is embedded as data (a data URL).
- In WYSIWYG, too, a picture is selected, deleted, dropped and pasted like one character.

## 9. Preview and WYSIWYG

![An HTML document with its preview](images/en/preview.webp)

*Side by side — edit the source on the left and the preview on the right follows at once*

- **View › Editor only / Side by side / Preview only / WYSIWYG**; `Ctrl+\` goes through them (WYSIWYG is for Markdown). Drag the middle edge to share the width.
- **Preview on / off**: the toolbar's preview button (also in the View menu) closes the preview, leaving the editor alone; pressing it again brings back the last layout (side by side or preview only). The **Close** button at the top right of the preview closes it too.
- **Sync scrolling**: side by side, scrolling one side shows the same place on the other. The paragraph with the cursor gets an orange mark at the left of the preview.
- **Preview styles**: GitHub, Document, Paper, Plain.
- **Safety**: the Markdown preview and WYSIWYG never run scripts and remove dangerous attributes. HTML documents do not run scripts either, unless turned on in Settings › Preview (the preview is then kept apart from the program).

![WYSIWYG editing and the Markdown element bar](images/en/wysiwyg.webp)

*WYSIWYG — the Markdown element bar under the tabs applies headings, text, paragraph and HTML elements*

- **WYSIWYG** (`Ctrl+Shift+W`): edit the text the way the preview shows it. The toolbar and shortcuts (bold, headings, lists, links, tables, pictures …) apply to what you see, and every change goes straight into the Markdown source. Task list boxes can be ticked; `Ctrl+click` opens a link. The first edit may tidy the source into standard Markdown once (`-` bullets, `#` headings …).
- **Markdown element bar**: each button shows an icon and the Markdown it writes (`#`, `**B**`, `- [ ]` …) and applies to the selection or the cursor. The formats at the cursor show as pressed buttons; pressing a pressed one removes it.
  - **Headings**: heading 1–6, paragraph
  - **Text**: bold, italic, bold + italic, strikethrough, inline code, link, picture, line break (inside a paragraph), clear formatting
  - **Paragraphs**: bulleted, numbered and task lists, quote, code block, table, horizontal rule
  - **HTML** (tags allowed in Markdown): `<kbd>` key, `<mark>` highlight, `<u>` underline, `<sup>` superscript, `<sub>` subscript

## 10. CSV as a spreadsheet (like Excel)

`.csv` and `.tsv` files open as a **grid**. Editing a cell changes the CSV text at once, so saving, undo (`Ctrl+Z`) and the text view all work on the same content. The delimiter (comma, tab, semicolon or `|`) is detected, and rows you did not change are saved exactly as they were.

![The CSV grid](images/en/csv-grid.webp)

*Column letters and row numbers, the name box and formula bar, a header row that stays on top. With several cells selected the status line shows the average, count and sum*

- **No fixed size**: the grid is drawn a little larger than the data and keeps adding rows and columns as you scroll to the bottom or the right edge (up to Excel's 1,048,576 rows × 16,384 columns, column `XFD`). Only the cells in view are drawn, so files with tens of thousands of rows stay quick.
- **Switching views**: the **Text view** button at the right of the grid bar, **View › Grid view (CSV)**, the grid button on the toolbar, or `Ctrl+Shift+G`.
- **Cells**: click, drag or `Shift`+arrows to select; the column letters, row numbers and the top-left corner select columns, rows or everything. Type to replace a cell (Korean input works too) or press `F2` / double-click to edit; `Enter` / `Tab` keep it and move down / right. `Alt+Enter` is a line break inside the cell, `Esc` cancels, `Delete` clears, `Ctrl+arrow` jumps to the edge of the data.
- **Name box and formula bar**: the active cell's address and its text (the formula). Type `B12` or `A1:C5` in the name box and press `Enter` (or `Ctrl+G`) to go there.

![Formulas and filters](images/en/csv-formula.webp)

*Editing `=SUM(D2:D5)`. The filter row above gives every column a condition*

- **Formulas** start with `=`: `+ - * / ^ & %`, comparisons (`= <> < > <= >=`), cells (`A1`, `$A$1`), ranges (`A1:B5`, `B:B`). Clicking a cell while typing a formula puts its address in; lower case is written in capitals (`=SUM(A1:A3)`) and parentheses left open are closed. Common functions: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTIF, SUMIF, AVERAGEIF, IF, IFERROR, AND, OR, NOT, ROUND(UP/DOWN), INT, ABS, SQRT, POWER, MOD, MEDIAN, STDEV, LEN, LEFT, RIGHT, MID, UPPER, LOWER, PROPER, TRIM, CONCAT, TEXTJOIN, SUBSTITUTE, FIND, SEARCH, TEXT, VALUE, VLOOKUP, HLOOKUP, INDEX, MATCH, TODAY, NOW, DATE, YEAR, MONTH, DAY … Errors show as `#DIV/0!` `#VALUE!` `#REF!` `#NAME?` `#N/A` `#CIRC!`.
- **Copy and paste**: `Ctrl+C` / `Ctrl+X` / `Ctrl+V` work with Excel (tab-separated text). Formulas copied inside the grid get addresses that fit where they are pasted (`$` stays). One value pasted on several cells fills them all.
- **Fill**: `Ctrl+D` down, `Ctrl+R` right. Dragging the **fill handle** at the bottom right of the selection continues a series (1, 2, 3 → 4, 5); formulas follow.
- **AutoSum** `Alt+=` (the Σ button) adds the numbers above (or to the left) with `=SUM(…)`.
- **Rows and columns**: insert above / below, left / right, delete (`Ctrl+Shift++`, `Ctrl+-`). Formula addresses move with them.
- **Editing a cell**: double-click a cell to put the cursor where you clicked (`F2` puts it at the end). The **symbol** and **emoji** palettes in the left panel, the clipboard history and the date (`F5`) go into the selected cell at its cursor. `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`) undo and redo and select the cell that changed; while you are typing in a cell they first undo inside that cell.
- **Alignment**: the align left / center / right buttons (also in the right-click menu) apply to the selected cells, to whole columns picked by their letters, or to whole rows picked by their numbers. Press the same button again to remove it (numbers right, text left). CSV has no place for alignment, so the program remembers it for each file.
- **Sort and filter**: sort by the active column ascending or descending (a header row is kept on top). With several rows selected, only those rows are sorted and the others stay where they are (whole rows move). The filter button (`Ctrl+Shift+L`) gives every column a condition — text (contains), `=value`, `>100`, `<>Seoul`; the right-click menu also has **Filter by value**.
- **Find** `Ctrl+F` marks matching cells and `Enter` / `Shift+Enter` go to the next or previous one.
- **More functions (about 170)**: SUMIFS, COUNTIFS, AVERAGEIFS, MAXIFS, MINIFS, IFS, SWITCH, CHOOSE, IFNA, XOR, XLOOKUP, XMATCH, LOOKUP, ROW, COLUMN, SUMPRODUCT, SUBTOTAL, LARGE, SMALL, RANK, PERCENTILE, QUARTILE, MODE, STDEV.P/S, VAR.P/S, CORREL, CEILING, FLOOR, MROUND, TRUNC, LOG, LN, EXP, trigonometry, GCD, LCM, FACT, COMBIN, RAND, RANDBETWEEN, TEXTBEFORE, TEXTAFTER, REPLACE, EXACT, CHAR, CODE, CLEAN, FIXED, EDATE, EOMONTH, DATEDIF, WEEKDAY, WEEKNUM, NETWORKDAYS, WORKDAY, TIME, HOUR, MINUTE, SECOND, DAYS and the finance functions PMT, FV, PV, NPER, RATE, NPV, IRR. Typing `=` in the formula bar lists them.
- **Find and replace** `Ctrl+H` opens a replace box right of the formula bar. **Replace** (`Enter`) changes the current cell and goes on; **Replace all** (`Ctrl+Enter`) changes every match.
- **Paste values** `Ctrl+Shift+V`, **Paste transposed** and **Convert formulas to values** are in the right-click menu and on the grid bar.
- **Hide rows / columns** `Ctrl+9` / `Ctrl+0`, **Unhide** in the right-click menu. A coloured line on the headers marks where something is hidden. Hiding is on screen only; the CSV keeps every value.
- **Freeze first column**: column A stays at the left while you scroll sideways (the header row is the frozen first row).
- **Remove duplicate rows**: with several columns selected, rows equal in those columns; with one cell selected, rows equal in every column (the first one stays).
- **Text to columns** splits the current column at a comma, tab, semicolon, space, `|`, `-` or `/` into new columns on its right (nothing is overwritten).
- **Date and time**: `Ctrl+;` today's date, `Ctrl+Shift+;` the time now.
- With several cells selected, the bottom line shows average, count, **min, max** and sum.
- **Formatting** (font and fill colours, merged cells, charts) **is not saved in a CSV**, so the grid does not offer it.
- **Header row**: a first row of names stays on top in bold (a button turns it on or off). Drag a column edge to change its width, double-click it to fit the contents.
- A value typed far away leaves the empty rows in between as empty lines; rows with values get as many delimiters as the used columns, as Excel writes CSV.

## 11. Viewers and the hex editor

Many kinds of file open as **tabs in the main window**, not in pop-up windows.

![The picture viewer](images/en/viewer.webp)

*The picture viewer — fit or actual size, zoom, rotate, copy, save and print*

| File | Shown as |
| --- | --- |
| Pictures (png, jpg, gif, webp, bmp, ico, avif) | Fit (`0`) / actual size (`1`), zoom (`+` `−`, `Ctrl+wheel`, 5 %–3200 %), drag to pan, double-click fit ⇄ actual, rotate (`R` / `Shift+R`), copy the picture, save as PNG, JPEG, WebP or BMP, print |
| Video (mp4, webm, mkv, mov …) · audio (mp3, wav, flac, ogg …) | A player (play, seek, volume, full screen), `←` `→` 5 seconds, `M` mute; resolution, length and size shown |
| PDF | The built-in PDF viewer |
| Binary files | The **hex editor** |

### The hex editor

![The hex editor](images/en/hex.webp)

*Offset · 16 bytes · ASCII. The status bar shows the value at the cursor in decimal, hex and binary*

- Offset · 16 bytes (8 + 8) · ASCII columns. There is no size limit (desktop: above 10 MB only the visible part is read).
- Click a byte or character and type hex digits (hex column) or characters (ASCII column) to change it; `Tab` switches columns.
- `Insert` switches overwrite (OVR) / insert (INS), `Delete` / `Backspace` delete bytes, `Shift`+arrows or a drag select, `Ctrl+Z` / `Ctrl+Y` undo and redo.
- `Ctrl+G` goes to an offset (`0x1F` or `31`), `Ctrl+F` finds bytes (`DE AD BE EF`) or text, `Ctrl+C` copies the selected bytes as hex.
- Any text document can be seen as bytes with **File › Open in the hex editor**.

### An icon for each file type

Every supported type has an icon of its own (Markdown, HTML, text, log, CSV, JSON, XML, YAML, CSS, JavaScript, Python, C++ … 45 types). The program shows them in its Explorer panel, tabs and recent files. Windows Explorer shows them for the extensions that open in MyTextMaster.

- Setup connects Markdown, sessions (`.mtsession`), projects (`.mtproj`) and the text files no program opened. Extensions of other programs are left alone.
- **Settings › General › Text and code file icons** opens all of `.txt`, `.log`, `.json`, `.xml`, `.css`, `.js`, `.py` and the like in MyTextMaster, with an icon for each type. Off gives them back to their former programs.
- Extensions whose program you chose in Windows yourself, and HTML, CSV, pictures, videos and PDF, are changed with the **Windows default apps…** button (or right-click a file › Open with).

### Large files

There is no size limit (desktop).

- **Markdown and HTML with pictures inside**: a picture embedded in the text (`data:image/…`) is shown in the editor as a short name such as `embedded-image/….png`, and as the picture in the preview, WYSIWYG and print. Saving, exporting and copying put the original data back, so the file does not change. Deleting the name deletes the picture; do not edit the name, or the picture is not found.
- **Files with more than 10 MB of text** (logs, data) open as **Large text**. The file stays on the disk and only the visible part is read, so files of many GB open at once and take little memory. Typing, undo, find and replace (`Ctrl+F`, `Ctrl+H`; regular expressions in UTF-8 files), go to line (`Ctrl+G`) and saving work. The bar on the right is the place in the whole file. A long search or replacement shows its progress in the status bar; `Esc` stops it.
- **Progress window**: when opening or saving a file takes a while, a window shows its name, size and progress (%), and closes by itself at the end. **Stop** (`Esc`) gives up; a stopped save leaves the old file as it was.
- Large text has no preview, syntax colours, grid, spell checking, select all or auto save. A very long line is shown in several rows (`↩`); the file is not changed by that. Saving needs as much free disk space as the file is big.

## 12. Spell checking and the user dictionary

![Spell checking and the right-click menu](images/en/spelling.webp)

*A red wavy underline under a misspelled word — right-click for suggestions and **Add to dictionary**. It is listed under Problems too*

- **English** (Hunspell en_US) and **Korean** (Hunspell ko, with particles and endings) dictionaries. In the desktop app the Hunspell engine runs inside the program (Rust), so it costs the screen almost no memory. Misspelled words get a red wavy underline and are listed under **Problems**. Code, addresses, tags, `CamelCase` names and words mixing Hangul and Latin letters (`Tauri를`) are not checked.
- The web version checks English only (Korean is in the desktop app).
- The toolbar's **AB** button, **View › Spell check** or `F7` turn checking as you type on and off; **Tools › Spelling dictionaries** chooses English + Korean, English or Korean.
- **Right-click** a marked word for: suggestions (replace this one), **Replace everywhere in the document**, **Add to dictionary**, **Ignore all** (not marked until the app closes; not added to the dictionary). Right-click a word you added for **Remove from dictionary**.
- **Select words, then add them**: with several words selected, right-click shows **Add selected words to dictionary: …**; **Tools › Add selected words to dictionary** does the same.
- **Next / previous misspelling**: `F8` / `Shift+F8` (Tools menu, right-click › Spelling) select the marked words on screen in turn.
- Right-click a spelling line in the **Problems** panel for the same suggestions, add to dictionary and ignore all.

![The Spelling tab of the settings with the added words](images/en/dictionary.webp)

*Settings › Spelling — every word you added; add (`Enter`), find or remove (×) them here*

- **Settings › Spelling** lists every word you added. Type a word (several: commas or spaces) and press `Enter` or **Add**; `×` removes one.
- **Manage the dictionary…** (or **Tools › User dictionary…**) imports and exports a text file (one word per line) and clears the dictionary.

## 13. Tools

![The Tools menu](images/en/tools-menu.webp)

*The Tools menu — case, lines, tabs and spaces, encode and decode, HTML tidy, statistics, syntax, document kind, encoding, line endings*

- **Case**, **Lines** (sort ascending, descending or by length, reverse, remove duplicates, trim leading, trailing or both, remove empty lines, join `Ctrl+J`, number lines), **Tabs and spaces**.
- **Encode / decode**: Base64, URL, HTML entities, **hashes** (SHA-1/256/512).
- **Tidy HTML** (`Shift+Alt+F`), **Document statistics**.
- **Syntax (language)**: choose from more than 100 languages (automatic goes by the extension); the document kind on the status bar does the same.
- **Document kind**, **Encoding**, **Line endings**.
- **Define your language…** (top of the Syntax menu): your own language — name, extensions, four keyword groups (each its own colour), line comment, block comment (open, close), string quotes and escape character, operators, numbers, ignore case. The preview below follows at once and everything is saved as you type. Files with those extensions are highlighted with it on their own, and the Syntax menu lists it too.
- **Compare two documents…**: choose two open text documents (ignore case or white space if you like) and they open side by side in a tab. Changed lines are amber (with the changed words marked), removed lines red, added lines green. The bar shows the counts, **previous / next difference** (`Shift+F8` / `F8`), ignore case and white space, swap the sides and compare again; a click on a line number opens that document at that line. **Compare with the saved file** compares a changed document with what is saved.
- **Run › Run…** (`Ctrl+F5`, desktop): a command line through the system shell. `$(FULL_CURRENT_PATH)` `$(CURRENT_DIRECTORY)` `$(FILE_NAME)` `$(NAME_PART)` `$(EXT_PART)` `$(CURRENT_WORD)` `$(CURRENT_LINE)` `$(CURRENT_COLUMN)` become the current document's values. With **Show the output in the log** it waits until the command ends (at most 2 minutes) and puts its output and exit code in the **Log** tab below; without, it only starts the program. Recent commands are in the **Run** menu to run again.
- **Plugins**: **Manage plugins…** adds a JavaScript plugin file (**Add from a file…**, or **Add the sample plugin**), turns plugins on and off and removes them. The commands of the plugins that are on appear under **Tools › Plugins**. A plugin runs in a worker of its own: it gets the document's text and selection and gives back changed text or a message — it cannot touch files, windows or the program, and it is stopped after 15 seconds. To write one: **Tools › Plugins › New plugin (template)**, edit, then **Install this document as a plugin**; the whole interface (what a plugin gets and returns, shortcut keys, `onOpen` / `onSave`) is in the **Plugin developer guide** (`doc/PluginGuide.en.md`). A plugin file looks like this:

  ```js
  export default {
    name: 'Line tools',
    commands: [
      { id: 'reverse', label: 'Reverse the lines', run: (ctx) => ({ text: ctx.text.split(ctx.eol).reverse().join(ctx.eol) }) },
    ],
  };
  ```

  `run(ctx)` gets `{ text, selection: { from, to, text }, selections, fileName, language, eol }` and returns any of `{ text }` (the whole document), `{ replaceSelection }`, `{ insert }`, `{ message }`, `{ log }`.

## 14. Information, Problems and Log

![The Information panel](images/en/info-panel.webp)

*The Information tab — line counter, document details, statistics and hashes*

- **Information** (right): the **line counter** (line, lines, column, selected lines), location, kind, syntax and encoding, words, characters, paragraphs, reading time and bookmarks, the file's size, created / modified / accessed dates and attributes, **hashes** (MD5, SHA-1, SHA-256; SHA only for unsaved documents) and Copy all information.

![The Problems tab of the bottom panel](images/en/problems.webp)

*Problems — a skipped heading level and a picture without alternative text; click a row to go there*

- **Problems** (bottom): Markdown (skipped heading levels, empty headings, `#heading` links to nothing, pictures without alt text, unclosed code blocks …), HTML (unclosed tags, stray closing tags, duplicate ids, `<title>` and `<!doctype>` …), JSON syntax errors, trailing spaces, mixed indentation and spelling.
- **Log** (bottom): a record of opening, saving, auto-save, searches and errors, with **Clear the log**.
- **Find results** (bottom): what **Find all** and plugins list, by document with the line and the match; a click selects it.
- **Clipboard history** (right): up to 40 texts copied while the program runs (in other programs too), newest first; a click inserts one at the cursor.
- **Character codes** (right): 0–255 with decimal, hex, the character and its HTML name (128–159 are the Windows-1252 letters). A click inserts the character; right-click for its HTML name.
- **Projects** (left): named groups of files and folders. `+` makes one; right-click it to add the current document, the open documents, files or folders. A file opens with a click, a folder shows in the Explorer. **Save as project file…** (`.mtproj`) and **Open project file…** share them.
- **Structure** (right, Markdown documents only): the headings as a tree, and under each heading its paragraphs, lists (item count), task lists (done count), tables (columns × rows), code blocks (lines), quotes, pictures and rules. The top shows how many of each there are, the section with the cursor is highlighted, and a click goes to that line. It follows your typing. **View › Structure** turns it on and off; for other documents the tab is greyed out.

## 15. Export and print

![The print window](images/en/print.webp)

*The print window — printer, page setup, document parts (cover, contents, figures, header, footer, page numbers) and print options on the left, a preview page by page on the right*

- **Export**: the toolbar's export button (or **File › Export**) offers the formats.
  - **HTML** (`Ctrl+Shift+E`): an HTML file that looks like the preview.
  - **Markdown**: the Markdown text (an HTML document is turned into Markdown).
  - **PDF**: the pages with the last print settings (paper, orientation, margins, scale), saved straight away without a window. On the web, use "Save as PDF" in the print dialog.
  - **DOCX**: a DOCX document with headings 1–6, bold, italic, strikethrough, code, links, bulleted / numbered / task lists (nested too), quotes, code blocks, tables, rules and pictures in the standard styles (Heading 1 …) of word processors.
  - **Plain text**: only the words a reader sees, without Markdown marks or tags.
- **Copy as HTML**, **Open with the default program** (HTML, PDF, pictures and video in the system's programs).
- **Print…** (`Ctrl+P`) opens a **print window** of its own.
  - **Printer**: the printers of this computer (the default one chosen first), **copies**, **pages** (empty for all, e.g. `1-3, 5` — a wrong range turns red) and **collate**.
  - **Page setup**: paper (A3, A4, A5, A6, B4, B5, Letter, Legal, Tabloid), orientation, margins (normal, narrow, wide, none, custom in mm), scale (50 %–200 %), pages per sheet (1, 2, 4, 6, 9, 16).
  - **Document**: cover page, contents, list of figures, header (left, center, right), footer (left, center, right) and page numbers (form and place), on or off for this print only. They start from **Settings › Printing**.
  - **Information**: the cover alignment (left, center, right), field names on or off, and for each field this document has (version, date, author, department …) its alignment on the cover and where it prints on every page, for this print only.
  - **Print options**: colour (printer default, colour, black and white), two-sided (one-sided, flip on long edge, flip on short edge), background colours, browser header (date and file address — apart from your own header).
  - The preview on the right shows one paper per page, with the header, footer and page number in the margins as they print (the first 60 pages). It follows at once and shows the number of pages. The choices are remembered.
  - **Print** prints **straight to the chosen printer**, with no other dialog. A printer that writes files (PDF, XPS) asks for a file name and saves a PDF. **System dialog…** opens the operating system's print dialog (on the web, **Print…** always uses it).
  - Markdown and HTML print as previewed, text in a fixed-width font, pictures on their own.

### Document information

- **File › Document info…** sets the title, subtitle, author, department, organization, version, date, modified date, document number, status, keywords and summary. The first time it is filled with the defaults from **Settings › Document** (author, department, organization, version, status) and today's date.
- Where it is kept depends on the format:
  - **Markdown**: the front matter at the top of the document (YAML, the `title: …` lines between `---`). The preview shows it as a small table at the top; the outline and the printed text leave it out. Editing in WYSIWYG keeps it.
  - **HTML**: `<title>` and `<meta>` tags such as `<meta name="author" …>`.
  - **Text and code files**: they have no place for it, so the program keeps it for the file's path (the file is not changed).
- **Create and update document info on save** (Settings › Document, on by default): the first save of a new Markdown or HTML document adds the default information, and a document that has information gets today as its modified date on every save. **Fill empty fields with the defaults** puts the defaults into an empty author, department, organization or version. Existing files without information are left alone.
- Exported HTML carries it as `<meta>` tags too.

### Cover, contents, list of figures, header, footer, page numbers

Set the defaults in **Settings › Printing** and change them for one print in the print window's **Document** section. They go into printing and PDF export; DOCX export gets the cover, contents and list of figures.

- **Cover page**: the title (the document's title, else its first heading or file name), the subtitle and summary, and a table of the fields ticked in the **Cover** column of **Settings › Document › Printed information and where it goes** (author, department, organization, version, date, modified, document number, status, keywords). **Cover alignment** (Settings › Printing) puts the title and the table on the left, in the center or on the right; the **Cover align** column lines each field up on its own (as the cover, left, center, right — e.g. only the version on the right). A field's name and value ("Version 1.2") always move together.
- **Information on every page**: in the **On each page** column of the same table, give each field — version, date, author, department, organization, document number, status … — one of six places (top or bottom × left, center, right) or none, and it prints in that margin of every page (e.g. "Version 1.2" top left, "Date 2026-12-05" top right). With **Field names before values** off only the value prints. Fields, header, footer and page number that share a place go side by side on one line; fields without a value are skipped.
- **Contents**: the headings down to the chosen level (1–6), with dot leaders and page numbers. The page numbers are measured by laying the document out on the chosen paper, margins and scale.
- **List of figures**: every picture gets a numbered caption ("Figure 1. text", from its alt text or figcaption) under it, and the list with page numbers gets a page of its own.
- The cover, contents, list of figures and the text each start on a new page.
- **Header / footer**: on or off, place (left, center, right) and text. The text can use `{title}` `{subtitle}` `{author}` `{department}` `{organization}` `{version}` `{date}` `{modified}` `{docNumber}` `{status}` `{file}` `{today}` `{page}` `{pages}` (e.g. `{title} · {department}`). A document without author, department, organization or version uses the defaults from Settings.
- **Page numbers**: on or off, place (top or bottom × left, center, right), form — `4`, `- 4 -`, `4 / 12`, `Page 4`, `Page 4 of 12`, `(4)`, `[4]`, `· 4 ·`, `〈 4 〉`, `IV`, `iv`, `④`, or **Custom** (`{page}`, `{pages}`, forms such as `{page:roman}` and `{page:circled}`, e.g. `p. {page}`). Sharing a place with the header or footer puts them side by side on one line.
- **Header, footer and number on the cover too**: off (the default) leaves the cover blank; the cover still counts as page 1.
- The header, footer and page numbers print in the margins: with the margin **None** they do not show.

## 16. View and settings

![The View menu](images/en/view-menu.webp)

*The View menu — views, panels, word wrap, spell check, line numbers, text size, themes, focus mode*

- **Minimap** (a toolbar button): a small picture of the whole document at the right of the editor, just left of the vertical scroll bar. Headings (`#`) show their names and the part you see is a grey box; click or drag in it to scroll there. Settings › Editor turns it on or off too.

![The minimap](images/en/minimap.webp)

*The minimap at the editor's right edge — heading names and the part you see (the grey box)*

- **Column ruler** (a toolbar button, View menu): a faint vertical line at column 80 of the editor, so long lines stand out. **Settings › Editor › Column ruler** turns it on or off and sets the column (20–400).

- **Clone / Move to other view** (View menu): Clone shows the current document in the right-hand view too; Move sends it there and shows the next tab on the left.
- **Text direction** (View menu): right to left `Ctrl+Alt+R`, left to right `Ctrl+Alt+L` — for Arabic and Hebrew, per document.
- **Explorer right-click menu** (Windows, **Settings › General**): right-clicking a file in Windows Explorer shows **Edit with MyTextMaster**, a folder (or empty space inside one) **Open folder in MyTextMaster** (on Windows 11 under "Show more options"). The installer adds them, Settings switches them off and on, uninstalling removes them. No administrator rights are needed.
- **Changing shortcuts** (**Help › Shortcuts**): every command with its key. Click a key and press the new combination (`Backspace`: no key, `Esc`: keep); a key another command had moves here. Each row has **Back to the default key** and **Remove the key**, below is **Reset all to defaults**, and **OK** saves.
- **Split editor (other view)**: a second editor opens at the right of the editor. The list at its top picks the document it shows. With the same document both views edit one text (**Scroll together** if you like); with another you edit two documents side by side. **Close** closes it.
- **Monitor the file (tail -f)** (desktop): the document is read again every second, what was added shows and the view stays at the end (for log files). Editing is locked meanwhile and the tab shows a monitor icon; press it again to stop.
- **Indent guides**: a faint vertical line for each indentation step (blank lines inside a block too). **Changed lines**: a bar beside the line numbers — amber for changes not saved yet, green for saved ones. Both are in **Settings › Editor** too.
- **Word wrap** (`Alt+Z`, a toolbar button), **Spell check** (`F7`), **Line numbers**, **Highlight current line**, **Show whitespace**, **Show pictures in the editor**, text size (`Ctrl+=` / `Ctrl+-` / `Ctrl+Alt+0`), **Focus mode** (`F11`), **Always on top**.
- **Themes**: the toolbar's palette button picks a random theme, `▾` opens the theme menu: **Custom** and **Custom theme settings…** at the top, then **20 dark themes** on the left and **20 light themes** on the right. The **System setting** theme follows the operating system's light or dark mode.

![The theme menu](images/en/themes.webp)

*The theme menu — 20 dark and 20 light themes*

![A dark theme](images/en/dark.webp)

*A dark theme — the editing area has the panels' colour, so it never looks like a tinted block*

- **Language**: the flag button; open documents stay as they are.
- **Settings…** (`Ctrl+,`): General (language, new document kind, panels, always on top, hidden files), Appearance (small buttons for the system setting, custom and the 40 themes, interface font), **Custom theme** (a theme to start from, dark or light, 12 colours and a preview), Editor, Spelling (with the added words), Preview, Files, **Document** (default author, department, organization, version and status, creating it on save, what the cover shows), **Printing** (cover, contents, list of figures, header, footer, page numbers) and Start page (background, speed and opacity 0–100). The settings window has a fixed size and every tab fits without scrolling. **Changes apply at once**; **Reset to defaults** restores every setting (recent files and open documents stay).

![The settings window](images/en/settings.webp)

*Settings › Appearance — the system setting, custom and 40 themes, the interface font*

- **Windows**: settings, about, print, statistics, keyboard shortcuts, the user dictionary, hashes and questions all open as **windows of their own** in the desktop version, so they can be moved outside the program window. A window's × or `Alt+F4` is the same as Cancel. (The web version shows them on the page.)

## 17. Reading this guide

![The user's guide window](images/en/guide.webp)

*The guide window — contents on the left, text size and language at the top*

**Help › User's guide** (`F1`) opens this guide in a **window of its own** (a new browser window on the web), so it can stay open beside your work; pressing it again brings the open window forward. The contents are on the left; the bar at the top changes the **text size** (− / + / 100%) and the **language** (한국어 / English buttons with their flags). Both are remembered, and the guide follows the program's theme. **Print** opens the same print window as for documents, over the guide window, and prints the guide (the program's window is not brought forward).

## 18. Keyboard shortcuts

![The keyboard shortcuts window](images/en/shortcuts.webp)

*Help › Keyboard shortcuts — every key in one list*

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| `Ctrl+N` / `Ctrl+O` / `Ctrl+S` | New / open / save | `Ctrl+F` / `Ctrl+H` | Find / replace |
| `Ctrl+W` | Close tab | `Ctrl+Shift+F` | Find in files |
| `Ctrl+P` | Print | `Ctrl+G` | Go to line (grid: go to cell) |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+K` | Bold / italic / link | `Ctrl+\` | Switch view |
| `Ctrl+F2` / `F2` | Bookmark / next bookmark | `Ctrl+Shift+W` | WYSIWYG |
| `Ctrl+Shift+R` / `T` / `P` | Record / stop / play macro | `F7` | Spell check |
| `F8` / `Shift+F8` | Next / previous misspelling | `Alt+F7` / `Alt+Shift+F7` | Find all (document / open documents) |
| `Alt+1…8` / `Alt+Shift+1…8` | Fold / unfold level | `Alt+H` / `Alt+Shift+H` | Hide lines / show all |
| `Ctrl+Alt+R` / `Ctrl+Alt+L` | Text direction right to left / left to right | | |
| `Ctrl+Shift+B` / `J`, `Ctrl+Alt+B` | Left / bottom / right panel | `F1` | User's guide |
| `Alt+Z` | Word wrap | `Ctrl+Shift+G` | CSV grid ⇄ text |
| `Ctrl+D` / `Ctrl+R` (grid) | Fill down / right | `Alt+=` (grid) | AutoSum |
| `Alt+C` | Column editor | `Ctrl+F5` | Run |
| `Ctrl+Alt+N` / `P` | Next / previous mark | `F8` / `Shift+F8` (compare) | Next / previous difference |

On macOS use `⌘` instead of `Ctrl`.

## 19. Troubleshooting

| Problem | What to do |
| --- | --- |
| Korean text looks garbled | The file may be neither UTF-8 nor EUC-KR. Save it as UTF-8 in another editor and open it again. |
| "Characters that cannot be saved as EUC-KR" | Change the encoding to UTF-8 on the status bar and save. |
| A picture does not show | Save the document first: relative paths are found from the saved document's folder. |
| Spelling marks come late | The Korean dictionary is read once, the first time Hangul is checked (about a second). |
| A CSV shows as one column | The delimiter was not found. Check in the **Text view** that the values are split by commas, tabs or semicolons. |
| A video does not play | The operating system may lack the codec (e.g. some mkv, avi). |
| A large file has no preview or syntax colours | A file with more than 10 MB of text opens as **Large text**: see "Large files". |
| The line numbers of a large file are `…` | Its lines are still being counted. You can read and edit meanwhile. |

## 20. About

- Made by SHKWON (<knix008@naver.com>)
- Libraries: CodeMirror 6, marked, DOMPurify, Turndown, Hunspell 1.7 (dictionaries en_US and ko), similar (compare), Tauri 2, Vite
- Version and build: Help › **About MyTextMaster**
- The pictures in this guide are made again with `npm run doc:images`.
