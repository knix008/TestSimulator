# MySourceEditor Tutorial

This document follows the in-app tutorial (Help › Tutorial, Shift+F1) step by step on the sample project. Every step uses the **sample documents** of the start page only, never your files.

## Chapter 1. Start

### 1. The start page
The start page comes first. At the top: the user's guide, this tutorial document and the button that starts the tour.

![The start page](images/en/tutorial-welcome.webp)

### 2. Actions
Open files, a new file, a new file in a language, a **new project** (indexing a folder), managing projects, find in files and compare start here.

![The actions card](images/en/tutorial-actions.webp)

### 3. The sample project
Samples in C, C++, Java, Python, JavaScript, Go, Rust, HTML, SQL, Markdown, JSON and a Korean text. **Opening one indexes them all as one project**, so definitions and references across files work at once. Open `main.c`.

![The samples card](images/en/tutorial-samples.webp)

### 4. Tools
Symbols, find in files, compare, sort, column editing, encodings, word count, character map, checksums, macros, scripts and clips. The same tools are on the toolbar.

![The tools card](images/en/tutorial-toolsCard.webp)

## Chapter 2. The editor

### 5. Syntax and symbol colours
On top of the syntax colours for keywords, strings and comments, the functions, types and macros the project knows are **coloured by kind** (Source Insight). The gutter holds line numbers, bookmarks and folding.

![The editor](images/en/tutorial-editor.webp)

### 6. The document bar
The bar below the tabs shows and changes the language, encoding, line ending and indentation. On the right: the function the caret is in; a click lists the file's symbols.

![The document bar](images/en/tutorial-docbar.webp)

### 7. Column mode
Open `안내문.txt` and press **Alt+C**: dragging now selects a rectangle. Select one column of the table and delete or change it. Alt+drag does the same.

![Column mode](images/en/tutorial-column.webp)

### 8. Multiple carets
Put the caret on a word and press **Ctrl+D**: each press adds the next occurrence. **Ctrl+Shift+L** selects them all. Typing changes every one of them.

![Multiple carets](images/en/tutorial-carets.webp)

### 9. The explorer
The top of the left panel is the project's file tree, with a name filter; below it favorites, my folders and the open documents. On the desktop, right-click a folder to open it as a project.

![The explorer](images/en/tutorial-explorer.webp)

## Chapter 3. Browsing code

### 10. The symbol window
The symbol window on the right lists every symbol of the file — by position or name, filtered by kind chips. A click goes there.

![The symbol window](images/en/tutorial-symbols.webp)

### 11. Jump to definition
Put the caret on `list_push` in `main.c` and press **F12** (or Ctrl+click): the definition in `list.c` opens. **Alt+←** comes back.

![Jump to definition](images/en/tutorial-jump.webp)

### 12. References
**Shift+F12** on `list_sum` lists every use in the project in the bottom panel, by file — comments and strings left out.

![References](images/en/tutorial-references.webp)

### 13. The relation window
In the relation window, **Callers** shows the functions that call this one and **Calls** the ones it calls, as a tree; expanding a node follows one more level.

![The relation window](images/en/tutorial-relations.webp)

### 14. Class hierarchy
On `Rect` in `shapes.hpp`, the **Types** tab shows the base class (Shape), the derived class (Square) and the members.

![Class hierarchy](images/en/tutorial-classTree.webp)

### 15. The context window
The **Context** tab at the bottom shows the definition of the symbol at the caret, so you read a function's body without opening its file.

![The context window](images/en/tutorial-context.webp)

### 16. Browse project symbols
**Ctrl+T** finds any symbol of the project — by part of the name like `list`, or by initials like `tdl` (TodoList). Enter opens it.

![Browse project symbols](images/en/tutorial-symbolBrowse.webp)

## Chapter 4. Find and replace

### 17. Find and replace
In the **Ctrl+F** window choose case, whole word or regular expressions, then try next, count, mark all, list all and select all (carets).

![The find window](images/en/tutorial-find.webp)

### 18. Find in files
**Ctrl+Shift+F** searches the project, a folder or the open documents, with file names (`*.c;*.h`) and exclusions. Click a result to open the place.

![Find in files](images/en/tutorial-findFiles.webp)

### 19. Smart rename
Rename `list_sum` with **Ctrl+Shift+R**: Find previews the uses by file, Rename changes the name in code only.

![Smart rename](images/en/tutorial-rename.webp)

## Chapter 5. Tools

### 20. Sort
The sort window sorts ascending, descending, numerically, naturally or by length, by a column, without duplicates — the selected lines, or the whole document.

![Sort](images/en/tutorial-sort.webp)

### 21. Encodings
The encoding window converts to EUC-KR, Shift_JIS, UTF-16 and more, or rereads a garbled file in another encoding. Line endings and the BOM are set here too.

![Encodings](images/en/tutorial-encoding.webp)

### 22. Compare
Two documents side by side with the changed lines and characters marked. **F8** goes to the next difference; Apply puts a side back into its tab.

![Compare](images/en/tutorial-compare.webp)

### 23. Macros
Start recording with **Ctrl+Shift+M**, type a few things, press it again, then play with **Ctrl+Shift+G**. The macro window repeats, saves and edits the steps.

![Macros](images/en/tutorial-macros.webp)

### 24. Hex mode
**Ctrl+Shift+X** shows the document as its encoded bytes — a Korean syllable is three bytes in UTF-8 (EC 95 88 …). Edit bytes and come back to text.

![Hex mode](images/en/tutorial-hex.webp)

### 25. Remote files and consoles
Make an FTP, FTPS or SFTP account in **Remote files** (Ctrl+Alt+F) on the toolbar and **Connect**: the server's folders appear. Click a file to open it as a document; saving writes it back to the server. **Console** on an SSH or Telnet account opens a terminal in the bottom panel (desktop).

![Remote files](images/en/tutorial-remote.webp)

### 26. User languages
In the **User languages** window, import an UltraEdit wordfile (.uew) or start from the **Sample**. Once saved, files with its extensions get keyword colours and a function list.

![User languages](images/en/tutorial-userLang.webp)

### 27. Overview strip and change bar
The **Overview strip** (View › Display) draws the whole file small at the right; click or drag to go there. Edited lines are marked by the line numbers: orange before saving, green after.

![Overview strip](images/en/tutorial-overview.webp)

## Chapter 6. Finish

### 28. The status bar
Line and column, selection, language, encoding, line ending, insert/overwrite and the project. Click the language, encoding or line ending to change it.

![The status bar](images/en/tutorial-status.webp)

### 29. Themes
The theme button on the right of the toolbar picks a light or dark theme. Syntax colour schemes are in View › Syntax colours.

![Themes](images/en/tutorial-theme.webp)

### 30. Settings
The settings window sets the editor font and size, tabs and indentation, wrapping, encodings, backups, project filters and more.

![Settings](images/en/tutorial-settings.webp)

### 31. Done
The tutorial is always in the Help menu. The user's guide has the details.

![Done](images/en/tutorial-finish.webp)
