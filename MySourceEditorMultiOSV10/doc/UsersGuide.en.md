# MySourceEditor User's Guide

MySourceEditor is a **source code editor and code browser**. It brings together Source Insight's code browsing (a symbol database, jump to definition, references, the call graph, the class hierarchy, the context window, smart rename) and UltraEdit's editing (column mode, multiple carets, hex mode, find and replace in files, compare, encoding and line ending conversion, sort, case and white-space tools, macros, scripts, user tools). It runs as a desktop app on Windows, macOS and Linux (Tauri) and in a web browser with the same screens; the part that reads code is written in Rust.

## 1. The window

| Part | What it does |
| --- | --- |
| Menu bar | File, Edit, Search, Project, Format, View, Tools, Help. The buttons on the right fold the left, bottom and right panels. |
| Toolbar | Frequent commands and a button for **every tool window**. In a narrow window the rest go behind ». |
| Left panel (explorer) | Project files (a folder tree with a name filter), favorites, my folders and drives, open documents |
| Centre | Document tabs. Above each, the **document bar** shows the language, encoding, line ending, indentation and the function the caret is in. |
| Right panel | **Symbol window**, **relation window**, bookmarks, clips and templates, file information |
| Bottom panel | Messages, **search results**, the **context window**, tool output, information |
| Status bar | Line and column, selection, carets, language, encoding, line ending, INS/OVR, project — most can be clicked. |

![The window: explorer, editor, symbol window, context window](images/en/guide-overview.webp)

The start page has cards for actions, recent files and projects, the **sample project**, the tools and the moving background. Cards can be moved and resized.

![The start page](images/en/guide-start.webp)

## 2. Opening and saving

- **Open** (Ctrl+O) opens several files at once; dropping files on the window works too. Dropping a folder offers to open it as a project.
- Opening **detects the encoding**: BOM → UTF-16 without a BOM → valid UTF-8 → the setting "Encoding when a file is not UTF-8" (Windows-1252, or EUC-KR in Korean). The line ending (CRLF, LF, CR) is detected and kept; mixed endings are reported and made one kind.
- Files that are not text are offered in the **hex view**. Very large files are confirmed first.
- **Save** (Ctrl+S) writes in the document's encoding, BOM and line ending, through a temporary file that is swapped in, so a failed write leaves the old file. Settings add `.bak` backups, trimming trailing spaces and a final newline.
- Characters the encoding cannot store are reported before saving, with the choice to save as UTF-8.
- Files changed or removed by another program are reported when you come back to the window (reload / keep mine).
- **Reopen with encoding** (File menu) reads the bytes again in another encoding — for text that looks garbled.
- **Print** (Ctrl+P) shows pages with syntax colours and line numbers in the print window: choose a printer and print at once, or save a PDF. **Export as HTML** writes the same colours to an HTML file.

![The print window: printer, page setup, preview](images/en/guide-print.webp)

## 3. Editing

- **Syntax colours** for about fifty languages, chosen by extension, file name or the first line (`#!`); changing it in the document bar or View › Language is remembered for the file.
- **Symbol colours** (Source Insight): functions, types, macros, constants and fields the project knows are coloured by kind. View › Syntax colours picks a scheme (Source Insight, UltraEdit, Monokai …).
- **Multiple carets**: Ctrl+D the next occurrence, Ctrl+Shift+L all of them, Ctrl+Alt+↑↓ carets above and below, Alt+Shift+I a caret on every selected line, Ctrl+Alt+click adds a caret.
- **Column (block) mode** (Alt+C) or Alt+drag selects a rectangle and edits many lines at one column. With several carets, pasting as many lines as carets puts one line at each.
- Duplicate line (Ctrl+Shift+D), delete line (Ctrl+Shift+K), move lines (Alt+↑↓), join lines (Ctrl+Shift+J), line comment (Ctrl+/), block comment (Shift+Alt+A), indent (Ctrl+] / Ctrl+[), matching bracket (Ctrl+B), folding (Ctrl+Shift+[ ]).
- **Overwrite mode** (Insert), read-only, completion (Ctrl+Space; project symbols and clip triggers), date and time (F7), insert a file.
- Paste from the clipboard history (Ctrl+Shift+V), copy append.
- **Split view** (Ctrl+\\) shows one document twice. **Hex mode** (Ctrl+Shift+X) shows the document as its encoded bytes, editable, and turns them back into text.

![Editing every occurrence with multiple carets](images/en/guide-editing.webp)

![Column mode and carets on several lines](images/en/guide-column.webp)

![Split view](images/en/guide-split.webp)

![Hex mode](images/en/guide-hex.webp)

## 4. Projects and code browsing (Source Insight)

**Project › New project** reads every source file below a folder into a symbol database (on several threads on the desktop; through Chrome's or Edge's folder access in the browser). Each project has file names (`*.c;*.h`) and exclusions (`node_modules;.git`); the index follows every save and edit. Right-click a folder in the explorer to open it as a project or add it.

- **Symbol window** (right): the functions, classes, structs, enums, macros, variables … of the file, by position or by name, filtered by kind. The caret's symbol is marked.
- **Jump to definition** (F12, Ctrl+click) and **references** (Shift+F12): the uses in code (not comments or strings), by file. **Back / forward** (Alt+← / Alt+→).
- **Relation window**: callers, callees, references, class hierarchy. Expanding a node loads the next level; the lock keeps it from following the caret.
- **Context window** (bottom): the definition of the symbol at the caret without opening its file; step through several definitions.
- **Browse project symbols** (Ctrl+T): by part of the name or initials (gun → getUserName). **Go to symbol in file** (Ctrl+R), **open project file** (Ctrl+Shift+O).
- **Smart rename** (Ctrl+Shift+R): renames every use in the project's code, previewed by file; open documents can be undone.

![The symbol window](images/en/guide-symbols.webp)

![References](images/en/guide-references.webp)

![Relation window: the callers tree](images/en/guide-relations.webp)

![Relation window: class hierarchy and members](images/en/guide-classes.webp)

![The context window](images/en/guide-context.webp)

![Browse project symbols](images/en/guide-browse.webp)

![Smart rename](images/en/guide-rename.webp)

## 5. Find and replace

- **Find** (Ctrl+F) / **Replace** (Ctrl+H): match case, whole word, regular expressions, in selection, wrap around. Next and previous (F3 / Shift+F3), count, mark all, **list all** (the lines in the bottom panel), **select all** (a caret at every match). The replacement takes `$1`, `$&`, `\n`, `\t`.
- Ctrl+F3 finds the word at the caret without the window.
- **Find in files** (Ctrl+Shift+F) / **Replace in files** (Ctrl+Shift+H): in the project, a folder with sub-folders (desktop) or the open documents; file names and exclusions; `.bak` backups. Each file is rewritten in its own encoding and line endings. Results appear in the bottom panel by file; a click opens the place.
- **Go to** (Ctrl+G): `line`, `line:column`, `+10`, `-5`.
- **Bookmarks**: click beside a line number or press Ctrl+F2; F2 / Shift+F2 move; the right panel lists the bookmarks of every document.

![The find window with marks](images/en/guide-find.webp)

![Find in files and its results](images/en/guide-findfiles.webp)

## 6. Format and text tools (UltraEdit)

The Format menu works on the selection (or the whole document) at once, one undo step each.

- **Case**: upper (Ctrl+U), lower (Ctrl+Shift+U), title, sentence, invert, camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE
- **White space**: trim trailing or leading spaces, remove or collapse blank lines, tabs ↔ spaces
- **Lines**: sort (ascending, descending, numeric, natural, by length), reverse, shuffle, remove duplicates, number and unnumber lines, hard wrap
- **Encode and escape**: Base64, URL, HTML, JSON and C strings, hex, ROT13, full and half width
- **Format code**: format, minify and sort JSON; format and minify XML/HTML; re-indent by brackets; CSV ↔ tabs; align on a separator
- **Line endings**: convert to CRLF, LF, CR; **convert the encoding** (applied when saving); BOM

Tool windows: **Sort** (by column, ignoring leading spaces, without duplicates), **Column editing** (insert text or numbers at a column, fill, delete), **Encoding**, **Word count**, **Character map**, **Checksums** (CRC-32, MD5, SHA-1, SHA-256, SHA-512).

![The sort window](images/en/guide-sort.webp)

![Column editing](images/en/guide-columns.webp)

![Encoding conversion](images/en/guide-encoding.webp)

![Character map](images/en/guide-charmap.webp)

## 7. Compare

**Compare** (Ctrl+K) puts two documents (or a document and a file) side by side with the changed lines and characters marked. Unchanged parts can be folded; F8 / Shift+F8 move between differences; the arrows in the middle copy a block across and **Apply** puts a side back into its tab. On the desktop, **Folder compare** lists the same, different and one-sided files of two folders; click a different file to open the pair.

![Two documents compared](images/en/guide-compare.webp)

## 8. Macros, scripts, user tools, clips

- **Macros**: Ctrl+Shift+M starts and stops recording, Ctrl+Shift+G plays. The macro window repeats a macro n times or to the end of the document, saves it, and edits the steps as text (`Text "…"`, `Key Ctrl+Home`, `Command upper`).
- **Scripts** (Ctrl+Shift+Y): JavaScript over the document — `editor.text`, `editor.selection`, `editor.replaceSelection()`, `editor.find()`, `editor.replaceAll()`, `app.run(command)`, `print()` and more.
- **User tools** (desktop): register compilers and scripts and run them from the toolbar's "Run tool". Arguments take `%f` (file), `%n` (name), `%e` (extension), `%p` (folder), `%l` (line), `%c` (column), `%s` (selection), `%w` (word), `%r` (project folder). Output goes to the bottom panel, a new document, the selection or the caret.
- **Clips and templates**: save code you reuse with a name and a trigger; insert it from the right panel or through completion. `$SELECTION$`, `$CURSOR$`, `$DATE$`, `$TIME$`, `$FILE$`, `$PATH$`.
- **Preview** (Ctrl+Shift+W): HTML and Markdown in a tab, updated while you type.

![The macro window](images/en/guide-macros.webp)

![The script window](images/en/guide-script.webp)

![User tools](images/en/guide-usertools.webp)

![Clips and templates](images/en/guide-snippets.webp)

![Markdown preview](images/en/guide-preview.webp)

## 9. Remote files, consoles, Git, user languages, encryption

### Remote files (FTP · FTPS · SFTP)

**Remote files** (Ctrl+Alt+F, the cloud button on the toolbar) works like UltraEdit's FTP account manager. Each account keeps a name, the protocol (SFTP, FTP, FTPS with explicit TLS, FTPS implicit on port 990), server and port, user, a password or a private key (ed25519, ECDSA, RSA, with its passphrase) and a start folder. A password is stored only when **Remember** is on; otherwise it is asked when connecting.

- **Connect** shows the server's folders on the right. Click a folder to enter it; use **Up**, the path box, **New folder**, **Rename** and **Delete** (after a question).
- Click a file to open it as a document. Its encoding (EUC-KR, UTF-16 …) and line endings are detected, and **Save** (Ctrl+S) writes it back to the server in the same encoding. SFTP uploads under a temporary name and swaps it in, so a broken upload leaves the old file whole.
- **Upload the current document here** (File › Remote › Save to a server) puts the current document in that folder; from then on it saves to the server.
- A new SSH server shows its **key fingerprint** (SHA256) and asks whether to trust it. A trusted key is remembered; if it later changes, you are warned and nothing is sent. FTPS checks public certificates; for a self-signed server turn on **Accept any certificate**.

![The remote window: accounts and a server folder](images/en/guide-remote.webp)

### SSH and Telnet console

**Console** (Ctrl+Alt+T) opens a terminal in the **Console** tab of the bottom panel. Press **Console** on an SSH or Telnet account, or on an SFTP account (SSH on the same server). Colours, cursor keys, Tab, Ctrl+C and resizing reach the server, and several sessions are tabs.

![An SSH console in the bottom panel](images/en/guide-console.webp)

### Git

The **Git** window (toolbar) and the Tools › Git menu work in the repository of the current file (desktop, through the git program).

- **Status**: the branch, ahead and behind, the changed files. Per file **Stage** / **Unstage**, **Diff**, **Open**. **Pull** and **Push**.
- **Compare with HEAD**: the committed version and the document side by side in a compare tab (read in the file's encoding).
- **Log**: the file's commits; **Compare with this revision** on each.
- **Blame**: commit, author and date per line. Unsaved lines show "Not committed"; click a line to go there.
- **Commit**: write the message and commit the staged files (or **All changed files**).

![The Git window: status and changed files](images/en/guide-git.webp)

### User languages (UltraEdit wordfiles)

In the **User languages** window (toolbar), **Import** an UltraEdit wordfile (.uew) or start from the **Sample** and edit it. It reads the `/L` line's comments (`Line Comment`, `Block Comment On/Off`), string characters, escape, `File Extensions`, `Nocase`, `/Delimiters`, the keyword groups `/C1`…`/C8` (with `**` prefixes) and `/Function String` (UltraEdit regular expressions, or `/Regexp Type = Perl` and `/TGBegin` groups). Once saved, files with its extensions open in the language, keywords take their group's colour and the function strings fill the symbol window. It is listed in View › Language too.

![The user languages window and a document coloured by a wordfile](images/en/guide-languages.webp)

### File encryption

**File › Encryption › Encrypt file** saves the document encrypted with a password (typed twice) using AES-256-GCM (the key from PBKDF2-SHA-256). Opening an encrypted file asks for the password, again if it is wrong. Saving after edits keeps it encrypted; **Change password** and **Decrypt file** (save as plain text) are there too. The document's own encoding is encrypted, so decrypting gives back the original bytes. Without the password the file cannot be opened.

![Encrypt file: the password twice](images/en/guide-encrypt.webp)

### Change bar and overview strip

The **Change bar** (View › Display) marks the lines edited since the file was opened next to the line numbers: orange before saving, green after. The **Overview strip** draws the whole file small at the right of the editor with changed lines, bookmarks, find marks and the visible part; click or drag to go there. **Compare with the saved version** and **Compare with the backup (.bak)** (Tools › Compare) show what changed side by side.

![Changed lines (orange, green) and the overview strip](images/en/guide-changes.webp)

### Importing Source Insight projects

**Project › Import a Source Insight project** reads a Source Insight 4 `.siproj` (its source folder and file list), a Source Insight 3.x `.PR` (the file paths stored in it) or a file list (`.txt`, one path per line), makes a project of the same files and indexes it. Relative paths start at the project file's folder. **Save the project file list** writes the current project's files in Source Insight's "Add from list" format.

## 10. Settings

Settings (Ctrl+,) has General, **Editor** (font, size, line height, syntax colours, rulers, Ctrl+click, display options), Editing (tab width and indentation, closing brackets, completion, date format), **Files** (encoding and line ending of new files, reading encoding, auto-save, backups, change detection), **Project and tools** (automatic indexing, the context window, project filters, find defaults, printing), Themes, Font, Start page, Background, Recent and Shortcuts.

![The settings window](images/en/guide-settings.webp)

## 11. Shortcuts

| Key | Does | Key | Does |
| --- | --- | --- | --- |
| F12 / Ctrl+click | Jump to definition | Shift+F12 | References |
| Alt+← / → | Back / forward | Ctrl+T | Project symbols |
| Ctrl+R | Symbol in file | Ctrl+Shift+O | Project file |
| Ctrl+F / Ctrl+H | Find / replace | Ctrl+Shift+F / H | Find / replace in files |
| Ctrl+G | Go to | Ctrl+F2, F2 | Bookmarks |
| Ctrl+D, Ctrl+Shift+L | Next / all occurrences | Alt+C | Column mode |
| Ctrl+Shift+R | Smart rename | Ctrl+K | Compare |
| Ctrl+Shift+M / G | Record / play macro | Ctrl+Shift+X | Hex mode |
| Ctrl+Alt+F | Remote files (FTP, SFTP) | Ctrl+Alt+T | SSH / Telnet console |

Every shortcut is listed in Settings › Shortcuts.

## 12. In a web browser

The web version has the same screens and the same Rust core (WebAssembly). Files open through the browser's file picker or by dropping them; Chrome and Edge save back to the same file. Projects are made by opening a folder; find in files searches the indexed files and the open documents. Browsing folders, user tools, folder compare, remote files and consoles (a browser cannot open FTP or SSH connections) and Git need the desktop app. Remote accounts can be made on the web too; user languages, file encryption, the change bar, the overview strip and importing Source Insight projects (you pick the project folder as well) work on the web.
