# MyOmniDocs User's Guide

MyOmniDocs is an office suite for Windows, macOS, Linux and the web browser. One window holds four editors.

| Editor | Files |
|---|---|
| Documents (word processor) | Page-by-page documents. DOCX, ODT, RTF, HWP, HWPX, HTML, Markdown, text, EPUB |
| Spreadsheets | Tables that calculate, with formulas and charts. XLSX, XLS, ODS, CSV, TSV |
| Presentations | Slides with themes, layouts, transitions and animations. PPTX, PPT, ODP |
| PDF | Annotations, page editing, merging and splitting. PDF |

Every file is read and written by engines written in Rust: docscore for documents, sheetcore for spreadsheets, slidecore for presentations and pdfcore for PDF. The desktop app runs them inside the app; the web version runs the same engines as WebAssembly.

New to MyOmniDocs? Work through the [tutorial](Tutorial.en.md). It takes you through each of the four editors by hand. In the app, open it with **Help → Tutorial** or the **Tutorial** quick action on the start page. The user's guide (**Help → User guide**, F1) and the tutorial each open in a window of their own, and that window's **Print** button opens the print window described below.

## The start page

![The start page](images/en/start.png)

The start page appears when the program opens. The large buttons at the top are **Open…** and **New document**. Below them are cards.

| Card | What it holds |
|---|---|
| Quick actions | New document, New spreadsheet, New presentation, New PDF, Open, New from clipboard, User guide, Tutorial, Keyboard shortcuts, the language switch, Settings, Start page settings, About, Exit |
| Recent | Files opened recently. Files that no longer exist drop out by themselves |
| New | Document templates: blank, report, résumé, minutes, invoice, flyer, certificate, letters, postcard-size cards and more. Each tile shows the template's first page |
| Spreadsheet templates | Household budget, Invoice, Weekly schedule, Project schedule, Attendance, Sales report, Grade book, Loan calculator (8) |
| Presentation templates | Business Plan, Quarterly Report, Lecture, Portfolio, Pitch Deck, Project Timeline, Company Introduction, Marketing Plan, Wedding & Event, Photo Album, Research Presentation, Training Session, Product Launch, Weekly Meeting, Thesis Defense, Year in Review (16) |
| Moving background | The animated background behind the start page, pause, auto change |
| Screen change | The 3D movement between the start page and the editor (below) |

![The spreadsheet and presentation template cards](images/en/start-office.png)

- Clicking a template tile opens a new document, spreadsheet or presentation made from it.
- **New PDF** asks for pictures (PNG, JPG) and makes a PDF with one picture on each page.
- Drag a card by the ☰ handle on its header to move it; drag its bottom-right corner to resize it (double-click fits the content). **Auto arrange** puts the cards back where they started.
- When files are open, a bar at the top says "n documents are open" and offers **Back to the documents**.

Choosing anything on the start page moves the window in 3D to the editor. **View → Start page** (or **Home** on the menu bar) moves back the other way.

### Screen change

The **Screen change** card on the start page and **Settings → Screen change** choose the same thing. The small preview plays a kind as soon as you pick it.

| Kind | Movement |
|---|---|
| Flip (card), Flip up | The window turns over sideways, or from top to bottom, like a card |
| Cube, Cube up | The two screens are faces of a cube that turns sideways or upwards |
| Carousel | Both screens ride round a large wheel |
| Door | The start page swings open like a door |
| Swing | The start page swings down from its top edge |
| Page turn | The start page is turned like a book page |
| Fold | The start page folds down, the editor unfolds |
| Zoom through | The start page flies past you, the editor rises from the depth |
| Tilt back | The start page tips back and drops away |
| Spin away | The start page spins away into the distance |
| Slide | The screens slide sideways with depth |
| Random | Another kind each time |
| None | No movement: the editor appears at once |

Also set: **Speed** (very slow, 1.8 s, to very fast, 0.25 s), **Change duration** (0.2–2 s in 50 ms steps), **Speed curve** (smooth, soft, snappy, spring, even), **Depth** (near, normal, far) and **Also when going back** (off: no movement when returning to the start page).

### Dragging files in

Drop files from the file manager onto the window to open them in the right editor. A picture dropped onto a document goes into the text where it lands.

## The window

![The document editor](images/en/editor.png)

The four editors share one frame. Only the menus, toolbar, format bar and panels change from editor to editor.

| Area | What it does |
|---|---|
| Menu bar | Documents: File, Edit, Insert, Format, Table, Review, View, Help. Spreadsheets: File, Edit, Insert, Format, Data, Formulas, View, Help. Presentations: File, Edit, Insert, Format, Design, Slide show, View, Help. PDF: File, Edit, Annotate, Pages, Tools, View, Help |
| Toolbar | Frequent commands (hover for the name and shortcut) |
| Format bar | Font, size, bold, italic, underline, colors, alignment and so on. In the PDF editor, the annotation tools |
| Document tabs | The open files. Documents, spreadsheets, presentations and PDFs share one row; clicking a tab switches to its editor. Changed files have a dot after the name |
| Left panel | Documents: outline, pages, find, insert. Spreadsheets: Functions, Names, Sheets. Presentations: Slides, Outline. PDF: Pages, Bookmarks, Annotations |
| Right panel | The properties of what is selected: format, layout, object, transition, animation, annotation … |
| Bottom panel | Documents: History, Comments, Problems, Statistics. Spreadsheets: Errors, Found. Presentations: Notes, Found. PDF: Found |
| Status bar | Page, cell or slide position, file format, zoom |

![Statistics in the bottom panel](images/en/bottom.png)

Open and close the panels with the three buttons at the right of the title bar (left, bottom, right) or from the **View** menu (**Navigator** Ctrl+Shift+1, **Inspector** Ctrl+Shift+2, **Bottom panel** Ctrl+Shift+3). Drag the border between panels to resize them. The window's place and size and the panel layout are kept for next time. The window never gets narrower than its toolbar.

## Files

### New files

The **File → New document** submenu (in the spreadsheet, presentation and PDF editors) or **File → New of another kind** (in the document editor) holds **New document** (Ctrl+N), **New spreadsheet**, **New presentation** and **New PDF**. The New button at the start of the toolbar does the same.

### Formats you can open

Use **File → Open…** (Ctrl+O) or drag a file onto the window. Each file opens in the editor for its kind.

| Editor | Kind | Extensions |
|---|---|---|
| Documents | MyOmniDocs document | `.odocx` |
| Documents | DOCX documents and templates, DOC (97–2003) documents | `.docx`, `.docm`, `.dotx`, `.doc` |
| Documents | OpenDocument text, rich text | `.odt`, `.ott`, `.rtf` |
| Documents | HWP documents, HWPX documents | `.hwp` (5.0), `.hwpx` |
| Documents | Web, Markdown, text | `.html`, `.htm`, `.md`, `.txt` |
| Documents | E-books | `.epub` |
| Documents | Pictures (a new document holding the picture) | `.png`, `.jpg`, `.gif`, `.bmp`, `.webp`, `.svg` |
| Spreadsheets | XLSX workbooks (with macros, templates), XLS (97–2003) | `.xlsx`, `.xlsm`, `.xltx`, `.xls` |
| Spreadsheets | OpenDocument spreadsheets, delimited text | `.ods`, `.csv`, `.tsv` |
| Presentations | PPTX presentations, slide shows, templates, PPT (97–2003) | `.pptx`, `.pptm`, `.ppsx`, `.potx`, `.ppt` |
| Presentations | OpenDocument presentations | `.odp` |
| PDF | PDF documents (password-protected files ask for the password) | `.pdf` |

### Saving and exporting

- **Save** (Ctrl+S) keeps the file's format. A file whose format cannot be written back (such as `.doc`, `.xls`, `.ppt`) is saved in the editor's own format (`.odocx`, `.xlsx`, `.pptx`) the first time.
- **Save as…** (Ctrl+Shift+S) chooses one of the formats in the table below.
- **Save all** saves every changed file.
- **File → Export as** writes a copy in another format and leaves the open file as it is.
- **Autosave**: set how often in **Settings → Files**.

| Editor | Formats it saves |
|---|---|
| Documents | `.odocx`, `.docx`, `.dotx`, `.odt`, `.hwpx`, `.hwp`, `.rtf`, `.html`, `.md`, `.txt`, `.epub`, PDF (from the print window) |
| Spreadsheets | `.xlsx`, `.xls` (97–2003), `.ods`, `.csv`, `.tsv` (one sheet), `.html`, PDF (from the print window) |
| Presentations | `.pptx`, `.odp`, `.ppsx` (slide show), `.potx` (template), PDF (from the print window) |
| PDF | `.pdf`, `.txt` (Export as text), page pictures (PNG), Convert to editable document |

`.odocx` is MyOmniDocs's own format. It loses nothing: styles, headers and footers, comments, footnotes, tracked changes and page setup are all kept. After installation `.odocx` files show the MyOmniDocs icon and open in MyOmniDocs on a double-click. Files saved as `.mdoc` by earlier versions still open.

### Printing

![The print window: settings on the left, the preview on the right](images/en/print.png)

**File → Print…** (Ctrl+P) opens the print window, a window of its own (the **Print** button of the user's guide and tutorial windows opens it too). Choose the printer, copies and pages, check the preview, then print or save as PDF. A spreadsheet prints its sheet; a presentation prints its slides that are not hidden, one to a page; a PDF prints its pages.

- **Printer:** copies, collate, pages per sheet (1, 2, 4, 6, 9, 16), two-sided, color or black and white. With **System print dialog** these are set in that dialog.
- **Page setup:** use the document's own page setup, or set paper, orientation and margins here. **Gutter** and **Mirror margins** too.
- **Header and footer:** page number position and style, header and footer text, size, **Not on the first page**.
- **Layout:** scale, print background colors, page range (all, odd, even, custom).

## Editing documents

### Character formatting

![Formatting the selected text in the right panel](images/en/format.png)

Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), strikethrough, superscript, subscript, small caps and All caps (Ctrl+Shift+A). Pick the font and size on the format bar; Ctrl+] and Ctrl+[ step the size. Text color and highlight are on the color buttons. **Format painter** (Ctrl+Shift+C) copies formatting to other text, and **Clear formatting** (Ctrl+Space) removes it. **Format → Change case** is there too.

### Paragraphs

- Alignment: left (Ctrl+L), center (Ctrl+E), right (Ctrl+R), justify (Ctrl+J).
- Increase indent (Ctrl+M) and Decrease indent (Ctrl+Shift+M). Drag the triangles on the ruler to change the first-line, left and right indents (hold Alt to drag without snapping).
- Line spacing is set in the line spacing box of the format bar. Type a number (0.5–5 lines), press ↑ or ↓ to step by 0.1, or pick 1, 1.15, 1.5, 2, 2.5 or 3 from the ▾ menu. **As the style** goes back to the paragraph style's spacing. Paragraphs without their own spacing use 1.15 lines.
- A line is as tall as other word processors make it for that font. Korean fonts give taller lines than Latin ones, and a paragraph that mixes fonts uses the tallest font on each line. So the lines fall the same way when a DOCX or ODT file is opened in another program.
- Space before and after, shading, borders, page break before and right-to-left are on the **Format** tab of the right panel.
- **Keep with next** in the right panel keeps the paragraph on the same page as the next one; **Keep lines together** keeps it on one page.
- **Drop cap** makes the paragraph's first letter 2–5 lines tall.

### Tab stops

The Tab key puts a tab into the text; the text after it lines up at the next tab stop. Paragraphs without tab stops of their own have one every 12.7 mm.

- In **Format → Paragraph → Tabs…** (or the tab stops row of the right panel), set each stop's position, alignment (left, center, right, decimal) and leader (dots, hyphens, underline).
- Click the ruler to add a stop of the kind shown by the button at the ruler's left end (click the button to change the kind). Drag a stop to move it, or off the ruler to remove it.
- Tab stops and drop caps are kept in DOCX files.

### AutoCorrect and AutoFormat

MyOmniDocs corrects as you type. Each rule can be turned off on the **Typing** tab of Settings.

- Symbols: `(c)` → ©, `(r)` → ®, `(tm)` → ™, `...` → …, `->` → →, `<-` → ←, `=>` → ⇒, `!=` → ≠, `+-` → ±, `1/2` → ½.
- Dashes: `word--word` gives an em dash (—), ` -- ` an en dash (–).
- Smart quotes (when on): " and ' become “ ” and ‘ ’.
- Automatic lists: `1. ` or `a) ` at the start of a paragraph starts a numbered list, `* ` or `- ` a bulleted list, `[ ] ` a checklist.
- Automatic links: a web address followed by a space becomes a link.
- Capitalise the first letter of sentences (when on).

### Styles

There are Body text, Heading 1–6, Title, Subtitle, Quote, Intense quote, Code, Caption and No spacing. Headings appear in the outline of the left panel and in tables of contents. The style list is at the start of the format bar (Body text Ctrl+Shift+N, Heading 1–3 Ctrl+Alt+1–3).

- **Format → Paragraph style → Modify style…** changes the style of the paragraph with the caret: font, size, color, bold, italic, underline, alignment and spacing. Every paragraph in that style changes with it.
- **Update style to match selection** makes the paragraph's look the style's look.
- Formatting given to a paragraph directly wins over its style. Changed styles are saved in DOCX files, and a DOCX document's own styles are read.

### Lists

Bulleted list (Ctrl+Shift+L), numbered list and checklist. Pressing the same button again turns the list back into paragraphs. In a list, Tab and Shift+Tab change the level. The right panel chooses the bullet or number style (disc, square, numbers, Roman numerals, letters, Korean letters …) and the starting number. Click a checklist box to tick it.

### Find and replace

![Find and replace in the left panel](images/en/find.png)

Find (Ctrl+F), Find and replace (Ctrl+H), Find next (F3), Find previous (Shift+F3). Match case, whole words and regular expressions are available. Every match is marked and listed. **Replace all** is undone in one step. The spreadsheet, presentation and PDF editors find with the same keys and list the matches under **Found** in the bottom panel.

### Undo and the clipboard

- Every edit is undone with Ctrl+Z and redone with Ctrl+Y. Click a step in **History** in the bottom panel to go back to it.
- Cut (Ctrl+X), Copy (Ctrl+C), Paste (Ctrl+V), Paste as plain text (Ctrl+Shift+V).
- With a picture, shape or equation selected, Copy copies that object. Pictures also go to the clipboard as PNG for other programs, and equations as LaTeX text.
- **File → New from clipboard** makes a new document from what is on the clipboard.

### Inserting

![The tools of the Insert tab#small](images/en/insert.png) ![Emoji in the Insert tab#small](images/en/symbols.png)

The **Insert** tab of the left panel (the star button) gathers the things to insert. The buttons at its top switch between **Tools, Symbols, Emoji, Icons and Shapes**; typing in the search box keeps only what matches. Click an item to insert it at the caret; symbols and emoji you use are kept under **Recently used**.

| Item | What it does |
|---|---|
| Page break (Ctrl+Enter) | Starts what follows on a new page |
| Section break (next page) | Starts a new section on a new page; each section has its own paper, orientation and margins |
| Horizontal line | A line between paragraphs |
| Table | Pick rows × columns on the grid, or type them in **Table…** (see "Tables") |
| Picture | From a file, by dragging or by pasting |
| Shape | 40 shapes: basic shapes, arrows, stars, callouts, flowchart, lines and text boxes. A new shape goes **in front of the text** and is selected |
| Equation | Written in LaTeX in the **equation editor** (below) |
| Symbol | Symbols such as ©, ®, →, ① |
| Link (Ctrl+K), Bookmark, Cross-reference | Jumps inside and outside the document |
| Footnote (Ctrl+Alt+F), Endnote (Ctrl+Alt+D) | Numbered automatically, shown at the page foot or the document's end |
| Comment (Ctrl+Alt+M) | A remark attached to the selected text |
| Table of contents | Built from the headings; rebuilt by itself when headings change (**Update table of contents** does it at once) |
| Caption, Table of figures | Numbered captions (Figure 1, Table 1 …) and their list |
| Mark index entry… (Alt+Shift+X), Index | The marked words with their page numbers, in alphabetical order |
| Citations and bibliography | Manage sources, Insert citation, Bibliography; APA, MLA, Chicago or IEEE style |
| Header and footer, fields | Page number, page count, date (Alt+Shift+D), time (Alt+Shift+T), title, author, file name |

Sources, citations, bibliographies, indexes and equations are saved in DOCX files as that format's own fields and equations, so other word processors can edit them.

#### The equation editor

**Insert → Equation…** or the equation button on the toolbar opens the equation editor window. It can stay open beside the document.

- The buttons along the top (structures, calculus, matrices, Greek letters, operators, relations, arrows) insert LaTeX at the caret. With text selected, a button wraps it. Tab jumps to the next empty `{}`.
- On the left are **Common** equations, **Favourites** and **Recent** ones.
- The **Preview** draws the equation as you type; parts it cannot read are shown in red.
- **Insert** (Ctrl+Enter) puts the equation at the caret. Double-click an equation in the document to open it in the editor, where the button becomes **Apply**.

#### Pictures and shapes

![Shapes in the Insert tab, and a shape with its eight handles#small](images/en/shapes.png)

Click a picture or shape to show its frame and **eight handles**.

- **Corner handles** resize both ways, **edge handles** only that side. A picture's corners keep its proportions; holding **Shift** does the opposite. Holding **Alt** resizes from the center.
- Objects in front of or behind the text can be dragged anywhere and nudged with the arrow keys (1 pt; Shift: 10 pt). Objects in the text show a caret where they will land. Esc cancels a drag.
- Right-click → **Wrap text** chooses in line with text, square, top and bottom, behind text or in front of text. The right panel sets size, fill and line color, and alternative text.
- The placement survives saving as DOCX or ODT; equations stay equations and shapes stay shapes.

### Tables

![A table and its context menu](images/en/table.png)

- **Make a table:** click the ▾ next to the table button on the toolbar and drag across the grid to choose rows and columns (up to 20 × 20). The table fills the width between the margins. **Table…** takes the numbers typed in.
- **Select and merge:** drag from cell to cell, or Shift+click, to select a block, then **Merge cells**. Delete on selected cells clears only their contents.
- The **Table** menu and the right panel insert and delete rows and columns, merge and split cells, sort, and set the table style (plain, grid, striped, header, dark, colorful, minimal), borders, shading, vertical alignment and column widths.
- Drag an inside border to resize that column or row; drag the outer border to resize the whole table in proportion.
- Tab moves to the next cell and adds a row at the last one. **Convert text to table** turns lines split by commas or tabs into a table.

### Page setup

Change it in **Format → Page setup** or on the **Layout** tab of the right panel.

- Paper (A3, A4, A5, B4, B5, Letter, Legal, Tabloid, Executive), orientation, margins (normal, narrow, moderate, wide, mirrored or your own). Dragging the margin edges on the ruler works too.
- Columns (1–3), page color, line numbers, hyphenation.
- Headers and footers: different first page, different odd and even pages. Double-click the top or bottom margin to edit them.
- Each section has its own page setup. The **Layout** tab changes the section with the caret.

### View

- **Page view** (page by page) and **Web view** (no page breaks, fits the window).
- **Focus mode** (F11) hides the menus and panels. Esc leaves it.
- **Zoom**: Ctrl+mouse wheel, Ctrl+Alt+= / Ctrl+Alt+-, Actual size (Ctrl+0), Fit page width, Whole page.
- **Formatting marks** (Ctrl+Shift+8) show paragraph ends, spaces and page breaks.

### Review

- **Track changes** (Ctrl+Shift+E): typed text is underlined and colored, deleted text is struck through, with the author and time (the author name is in **Settings → New documents**). Accept or reject them one by one or all at once. The **Review** tab of the right panel lists them.
- **Comment** (Ctrl+Alt+M) attaches a remark to the selected text; reply to it and mark it resolved.
- **Check spelling** (F7) uses the system dictionary. **Word count…** (Ctrl+Shift+G) shows pages, words, characters, paragraphs and lines.
- **Read aloud** (Ctrl+Alt+Space) reads the selection, or from the paragraph with the caret onwards, with the system voice, highlighting each word. Press it again or Esc to stop.

**File → Document properties…** holds the title, subtitle, author, company, keywords and description. They go into fields and exported files.

## HWP and HWPX documents

HWP documents (`.hwp`, version 5.0) and HWPX documents (`.hwpx`) open, edit and save in the document editor.

- **Opening** reads paragraphs and character shapes (font, size, bold, italic, underline, color), paragraph styles, alignment, indents and spacing, tables (with merged cells), pictures, and the page size and margins.
- **Saving:** an HWP or HWPX file saved with **Save** (Ctrl+S) stays in its format. Other documents are copied with **File → Export as → HWPX document (.hwpx)…** or **HWP document (.hwp)…**.
- In HWP files, lists are written with their bullets and numbers as text. Comments, tracked changes, footnotes and other things the format cannot hold are kept as text or left out. Save an `.odocx` copy as well to keep everything.

## Spreadsheets

![The spreadsheet editor: the budget template, its chart and the Object tab](images/en/sheet.png)

Start from **New spreadsheet** or a tile of the **Spreadsheet templates** card. Opening an XLSX, ODS or CSV file opens this editor too.

### The window

- The **formula bar** at the top: the name box on the left (type a cell address or a name and press Enter to go there), the ✕ and ✓ buttons and the function button, and the cell's content or formula on the right.
- The cell grid. Click a column header (A, B, …) or row header (1, 2, …) to select the whole column or row; drag a header border to resize, double-click it to fit the content.
- The **sheet tabs** below: click one to show that sheet. **+** adds a sheet (Shift+F11). Right-click a tab to delete, rename, duplicate, move, color or hide it.
- Left panel: **Functions** (every function by category, with search; click one to insert it), **Names** (defined names), **Sheets** (the list of sheets).
- Right panel: **Format** (number format, font, alignment, borders, conditional formatting), **Object** (the selected chart or picture), **Sheet** (sheet settings), **Analysis** (pivot table fields, sparklines, outline, what-if and protection).
- Bottom panel: **Errors** (cells showing errors such as #DIV/0!) and **Found**.

### Typing and moving

- Select a cell and type to replace its content. F2 or a double-click edits inside the cell. Enter finishes and moves down, Tab moves right, Esc cancels.
- The arrow keys move; Shift+arrow extends the selection; Ctrl+arrow jumps to the edge of the data. Ctrl+A selects all; **Go to** (Ctrl+G) jumps to an address.
- Numbers, dates (2026-01-15), percentages (15%) and currency amounts get a matching number format by themselves.
- Drag the **fill handle** at the bottom-right of the selection to fill. Values with a pattern, such as 1, 2 or January or Monday, continue the series. **Fill down** (Ctrl+D) and **Fill right** (Ctrl+R) are there too.
- **Paste special…** (Ctrl+Alt+V) pastes only values, only formats or only formulas, or transposed.
- **Edit → Clear** clears all, contents, formats or comments. **Insert cells** and **Delete cells** shift the neighbours.

### Formulas and functions

![Typing a formula lists the matching functions](images/en/sheet-formula.png)

A formula starts with `=`. As you type a function name, the matching functions are listed with a description; Tab or Enter takes one and adds the `(`. Inside the brackets a tip shows the function's arguments.

- While typing a formula, click or drag over cells to insert their address. F4 cycles `A1` → `$A$1` → `A$1` → `$A1`.
- Refer to another sheet as `Sheet2!A1`. Make names with **Define name…** and use them in formulas (**Name manager…** Ctrl+F3).
- There are 435 functions: math and trigonometry, statistical, logical, lookup and reference, text, date and time, financial, information, engineering. The **Formulas** menu lists them by category, and **Insert function** (Shift+F3) opens a window to search for one.
- **AutoSum** (Alt+=) finds the numbers above or to the left and inserts `=SUM(…)`. The same menu has **Average**, **Count numbers**, **Maximum** and **Minimum**.
- Dynamic array functions (FILTER, SORT, UNIQUE, SEQUENCE …) spill their results into the cells next to them.
- A formula that goes wrong shows an error such as `#NAME?`, `#REF!` or `#DIV/0!`, and the cell is listed under **Errors** in the bottom panel.

### Formatting

- The format bar: font and size, Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), Strikethrough (Ctrl+5), text color, fill color, borders, horizontal and vertical alignment, Wrap text, **Merge and center**.
- Number formats: General, Number, Currency, Accounting, Short date, Long date, Time, Percentage, Fraction, Scientific, Text, Custom. There are also **Currency format** (Ctrl+Shift+4), **Percent style** (Ctrl+Shift+5), **Comma style**, **Increase decimal** and **Decrease decimal** buttons.
- **Format cells…** (Ctrl+1) sets the number format, alignment, font, border and fill in one window.
- **Format → Rows and columns**: Row height…, Column width…, AutoFit, Hide and Unhide. **Format → Sheet**: rename, tab color, duplicate, move, hide, delete.
- **Format painter** copies the selected cells' formatting to the cells you click next.

### Conditional formatting

![A data bar rule and the conditional formatting menu](images/en/sheet-conditional.png)

Select a range and choose **Format → Conditional formatting**.

| Rule | What it does |
|---|---|
| Greater than, Less than, Between, Equal to | Cells whose value meets the condition get the chosen format (e.g. light red fill with dark red text) |
| Text that contains, Duplicate values | Cells holding the text, or values that repeat |
| Top items, Bottom items, Above average, Below average | Rank within the range, or compared with its average |
| Data bar | A bar in each cell as long as its value |
| Color scale (red-yellow-green), Color scale (white-blue) | The cell color follows the value |

**Clear rules from selected cells** and **Clear rules from entire sheet** remove them. The **Format** tab of the right panel lists the sheet's rules.

### Charts

![The chart window](images/en/sheet-chart.png)

Select the data (first row: series names, first column: categories) and choose **Insert → Chart…**.

- Kinds: Column, Stacked column, Bar, Stacked bar, Line, Line with markers, Area, Stacked area, Pie, Doughnut, Scatter, Radar.
- Set the data range, Chart title, Legend (right, bottom, top, left, none) and **Series in rows**.
- Click a chart to show its handles; drag to move and resize it. Change it on the **Object** tab of the right panel or from its context menu (**Edit chart…**, chart type, delete). The chart follows its data.

### Data

- **Sort ascending**, **Sort descending**, **Custom sort…** (several columns, a header row).
- **Filter** (Ctrl+Shift+L) puts a ▾ button in each header cell. Click it to sort, give a condition (greater than, contains, …) or tick the values to show. **Clear filter** shows everything again.
- **Remove duplicates…**, **Text to columns…** (split by a delimiter).
- **Data validation…**: list, whole number, decimal, date, time, text length or a custom formula. Cells with a list rule offer **Pick from list** in their context menu.
- **Name manager…** (Ctrl+F3), **Define name…**.

### Analysis

- **Pivot tables** (**Insert → Pivot table…** or **Data → Pivot table**): pick the source range (its first row names the fields) and where the table goes (a new sheet or a cell). Give each field a role: **Rows**, **Columns**, **Values** (Sum, Count, Average, Min, Max) or **Filter** (tick the items to keep). Subtotals and grand totals can be turned off. **Edit pivot table…** opens the same dialog again, and the **Analysis** tab of the right panel changes the fields of the pivot table under the cursor. **Refresh** reads the source again after it has changed (**Refresh all** does every pivot table); **Delete pivot table** clears it. In `.xlsx` files pivot tables are saved as real pivot tables, with their values also in the cells.
- **Sparklines** (**Insert → Sparklines**): a small line, column or win/loss chart inside a cell. Pick the data range and the location (one cell, or one cell per row or column of the data). Their type, color, negative color and markers (high, low, first, last, negative points) are on the **Analysis** tab. **Clear sparklines** removes them from the selection.
- **What-if analysis** (**Data → What-if analysis**):
  - **Goal seek…**: the cell with the formula, the value it should reach and the cell to change. The answer is shown before it is put in.
  - **Scenario manager…**: save sets of values for the changing cells under a name, **Show** one to put its values in, and **Summary…** makes a report sheet with the current values, each scenario and the result cells.
  - **Data table…**: select the table (the formula on its first row or column, the input values along the other edge) and give the row and/or column input cell. One-variable and two-variable tables are recomputed after every change, and their cells cannot be typed over.
- **Outline** (**Data → Outline**): **Group…** and **Ungroup…** the selected rows or columns (up to 8 levels). A band left of the row headers (above the column headers) shows a bracket per group with a **−**/**+** button to hide or show it, and the level buttons **1**, **2**, … show everything up to that level. **Hide detail** and **Show detail** do the same for the group of the active cell. **Subtotal…** works on data sorted by the chosen column: at each change of its value it adds a total row (Sum, Count, Average, Max, Min or Product of the chosen columns) and a grand total, and groups the rows; **Remove subtotals** takes them out again. The summary row is below the details (and the summary column right of them) unless you change it on the **Analysis** tab.
- **Protection** (**Data → Protection**):
  - **Protect sheet…**: an optional password and the actions still allowed (format cells, insert or delete rows and columns, sort, filter, …). On a protected sheet only cells whose **Locked** box is cleared (**Format cells → Protection**, or **Data → Protection → Lock cell**) can be changed. The same command unprotects the sheet, asking for the password.
  - **Protect workbook…**: blocks adding, deleting, renaming, moving and hiding sheets.
  - Protection is saved in `.xlsx`, `.xls` and `.ods`.

### View

**Freeze panes** (above and left of the selected cell), **Freeze top row**, **Freeze first column**, **Unfreeze panes**, **Gridlines**, zoom (Ctrl+wheel). Cells with a comment (**Insert → Comment**) show a red triangle in the top-right corner; hover to read it. **Hyperlink** (Ctrl+K) adds a link.

## Presentations

![The presentation editor: slide thumbnails on the left, a selected shape, the Format tab on the right](images/en/slide.png)

Start from **New presentation** or a tile of the **Presentation templates** card. Opening a PPTX, PPT or ODP file opens this editor too.

### The window

- Left panel, **Slides**: thumbnails. Drag them to reorder; right-click for new slide, duplicate, delete and hide. **Outline**: the titles and text of every slide as text.
- Center: the slide. Speaker notes go in **Notes** in the bottom panel (**View → Speaker notes**).
- Right panel: **Format** (size and position, fill, outline, text), **Slide** (background, layout), **Transition**, **Animation**.

### Slides

- **New slide** (Ctrl+M) adds a slide with the same layout after the current one. **Insert → New slide with layout** offers nine layouts: Title slide, Title and content, Section header, Two content, Comparison, Title only, Blank, Content with caption, Picture with caption.
- **Duplicate slide**, **Delete slide**, **Hide slide** (skipped in the show), **Move slide up** and **down**.
- **Slides from outline…**: write one slide title per line; lines indented with Tab become that slide's bullet points. The current slides are all replaced.
- Click a placeholder ("Click to add title") and type.

### Objects

- **Insert**: Text box, Draw text box, Shape (187 shapes: lines, rectangles, basic shapes, arrows, equation shapes, flowchart, stars, callouts, action buttons …), Line, Arrow, Picture, Table, Chart, Hyperlink, Symbol, Slide number, Date.
- Click an object to show its handles. While dragging, guides appear at the other objects' edges and the slide's center. The round handle on top rotates; the arrow keys nudge. Drag over empty space or Shift+click to select several.
- Text: double-click to edit. Bold, italic, underline, strikethrough, superscript and subscript, Larger text (Ctrl+]) and Smaller text (Ctrl+[), text color, highlight, alignment (Ctrl+L/E/R/J), bulleted and numbered lists, indent, line spacing, Align text (top, middle, bottom), Vertical text.
- **Format → Shape format**: Shape fill, Shape outline, Outline weight, Shadow, Change shape.
- **Format → Arrange**: Bring to front (Ctrl+Shift+]), Bring forward, Send backward, Send to back (Ctrl+Shift+[), Group and Ungroup, rotate by 90°, flip, Lock. **Format → Align**: left, center, right, top, middle, bottom; Distribute horizontally and vertically.
- **Duplicate** (Ctrl+D), **Delete** (Delete).
- In a table, click a cell to type; right-click to insert and delete rows and columns. Double-click a chart to change its data and kind.

### Design

- **Theme**: 20 themes, light and dark, change colors, fonts and background together.
- **Format background…**: Solid, Gradient or Picture, for this slide or all slides.
- **Slide size**: Widescreen (16:9), Standard (4:3), Wide (16:10), A4 paper, Custom.
- **Layout** changes the current slide's layout; **Reset slide** puts its placeholders back where the layout has them.

### Transitions and animations

![The Transition tab of the right panel](images/en/slide-transition.png)

- **Transition** tab: None, Fade, Push, Wipe, Split, Reveal, Cover, Uncover, Zoom, Flip, Cube, Morph. Under **Timing** set the Direction, Duration, **On mouse click** and **Advance after**. **Apply to all slides** and **Preview** are there too.
- **Animation** tab: select an object and add an effect. Entrance, emphasis and exit effects (Appear, Fade, Fly, Wipe, Zoom, Float, Split, Bounce, Spin, Pulse, Grow), when it starts (On click, With previous, After previous), duration and delay. Reorder them in the **Animation order** list.

### The slide show

![The slide show](images/en/slide-show.png)

**Slide show from beginning** (F5) or **Slide show from current slide** (Shift+F5) fills the screen with one slide at a time. Hidden slides are skipped.

| Key or mouse | What it does |
|---|---|
| →, ↓, Space, Enter, N, Page Down, click, wheel down | Next animation or next slide |
| ←, ↑, Backspace, P, Page Up, right-click, wheel up | Previous slide |
| Home / End | First slide / last slide |
| A number, then Enter | That slide |
| B or . | Black screen (again to come back) |
| W or , | White screen (again to come back) |
| Esc | End the show |

Moving the mouse briefly shows ‹ › ✕ buttons and the slide number at the bottom. After the last slide the show says "End of slide show. Click to exit."

The print window prints one slide a page, or slides with their notes.

## PDF

![The PDF editor: pages on the left, an annotated page, the selected annotation on the right](images/en/pdf.png)

Opening a PDF file opens the PDF editor. The engine draws each page as a picture; you select text and annotate on top of it.

### Viewing and moving around

- **View → Go to**: First page (Ctrl+Home), Previous page, Next page, Last page (Ctrl+End), **Go to page…** (Ctrl+G). Typing a number in the page box of the format bar works too.
- **Fit width**, **Fit page**, zoom from 50 % to 400 %.
- Left panel: **Pages** (thumbnails; drag them to reorder, Ctrl- or Shift+click to pick several), **Bookmarks** (the PDF's outline), **Annotations** (every annotation; click one to go there).
- Right panel: **Properties** (title, author, subject, keywords, page size, whether it was encrypted) and **Annotation** (the selected annotation's comment, color, opacity and author).
- Find (Ctrl+F) searches the PDF's text; **Find next** (F3) and **Find previous** (Shift+F3) step through the matches.

### Annotations

![The list of annotations in the left panel](images/en/pdf-annots.png)

Pick a tool on the format bar or in the **Annotate** menu and use it on the page.

| Tool | How to use it |
|---|---|
| Select text, Hand tool | Select text to copy; drag the page around |
| Highlight, Underline, Strikethrough, Squiggly underline | Drag over text to mark those lines |
| Sticky note | A note icon where you click; hover to read it |
| Text box | Drag a box and type in it |
| Pen | Draw freely |
| Rectangle, Ellipse, Line, Arrow | Drag to draw |
| Stamp | Choose Approved, Rejected, Draft, Confidential, Final, Reviewed, Void or Urgent and stamp it |
| Redact | Covers the dragged area with a black box and removes what is under it |
| Eraser | Removes the annotation you click |

- **Tool color** and **Line width** are on the format bar.
- Click an annotation to select it, drag to move it, press Delete to remove it. Double-click it or choose **Edit annotation…** to change its comment, color, text size and author.
- Annotations are saved as standard PDF annotations, so other PDF programs show and edit them.

### Pages

The **Pages** menu (also the context menu of the page thumbnails):

- **Insert blank page**, **Insert pages from PDF…**, **Insert pictures as pages…**, **Duplicate page**, **Delete pages**.
- **Rotate clockwise** (Ctrl+Shift+=), **Rotate counterclockwise** (Ctrl+Shift+-), **Rotate 180°**, **Move page up** and **down**.
- **Crop pages…** trims the top, bottom, left and right.
- **Watermark…** writes text across every page, with its size, color, opacity and angle.
- **Page numbers…** stamps numbers in a format such as "{n} / {total}" at the position you choose.

### Tools

- **Merge PDFs…** asks for other PDF files and opens a new PDF with them after the current one.
- **Split PDF…** splits into several PDFs, every few pages or by page ranges (`1-3; 4-6; 7-`).
- **Extract pages…** opens a new PDF with only the chosen pages (`1-3, 5`).
- **Convert to editable document** opens the text of the pages as a new document in the document editor.
- **Export as text (.txt)…**, **Export page as picture…** (PNG).
- **Document properties…** edits the title, author, subject and keywords.

## Settings

![The settings window](images/en/settings.png)

**Edit → Settings…** (Ctrl+,) opens the settings window.

| Tab | What it holds |
|---|---|
| General | Language, status bar, Navigator, Inspector, ruler, formatting marks, the view to start in (page or web view), zoom |
| Typing | Each AutoCorrect and AutoFormat rule |
| Appearance | Theme (system, custom, 20 dark, 20 light), interface font and size |
| Custom theme | Your own theme colors |
| New documents | Paper, font, font size, units (mm, cm, in, pt), author, track changes and the table-of-contents leader for new documents |
| Files | Default save format, autosave interval, reopen last documents |
| Start page | Show the start page, number of recent files, moving background and its speed, card opacity, which cards to show |
| Screen change | The kind with its preview, duration, speed curve, depth, also when going back |

The palette button on the toolbar picks a theme directly. The flag button or Ctrl+Shift+K switches the language (한국어, English) and redraws everything at once. **Reset to defaults** puts every setting back (recent files and open documents stay).

## Keyboard shortcuts

**Help → Keyboard shortcuts** lists every shortcut of the current editor. Hovering over a toolbar button shows its shortcut too.

### Every editor

| Shortcut | Command |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S / Ctrl+Shift+S | New document / Open / Save / Save as |
| Ctrl+P | Print |
| Ctrl+W | Close document |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Ctrl+X / Ctrl+C / Ctrl+V | Cut / Copy / Paste |
| Ctrl+A | Select all |
| Ctrl+F / Ctrl+H | Find / Find and replace |
| Ctrl+Shift+1 / 2 / 3 | Navigator / Inspector / Bottom panel |
| Ctrl+Shift+K | Language |
| F1 | User guide |
| Ctrl+, | Settings |

### Documents

| Shortcut | Command |
|---|---|
| F3 / Shift+F3 | Find next / Find previous |
| Ctrl+G | Go to page |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / Italic / Underline |
| Ctrl+Shift+A | All caps |
| Ctrl+] / Ctrl+[ | Larger text / Smaller text |
| Ctrl+Space | Clear formatting |
| Ctrl+Shift+C | Format painter |
| Ctrl+L / Ctrl+E / Ctrl+R / Ctrl+J | Align left / Center / Align right / Justify |
| Ctrl+Shift+L | Bulleted list |
| Ctrl+M / Ctrl+Shift+M | Increase indent / Decrease indent |
| Ctrl+Shift+N, Ctrl+Alt+1 / 2 / 3 | Body text, Heading 1 / 2 / 3 |
| Ctrl+Enter | Page break |
| Shift+Enter | Line break (same paragraph) |
| Ctrl+K | Link |
| Ctrl+Alt+F / Ctrl+Alt+D | Footnote / Endnote |
| Ctrl+Alt+M | Comment |
| Alt+Shift+X | Mark index entry |
| Alt+Shift+D / Alt+Shift+T | Date / Time field |
| Ctrl+Shift+E | Track changes |
| F7 | Check spelling |
| Ctrl+Shift+G | Word count |
| Ctrl+Alt+Space | Read aloud (again to stop) |
| Ctrl+Alt+= / Ctrl+Alt+- / Ctrl+0 | Zoom in / Zoom out / Actual size |
| Ctrl+Shift+8 | Formatting marks |
| F11 | Focus mode |

### Spreadsheets

| Shortcut | Command |
|---|---|
| F2 | Edit the cell |
| F4 (while typing a formula) | Cycle absolute and relative references |
| Ctrl+G | Go to |
| Ctrl+D / Ctrl+R | Fill down / Fill right |
| Ctrl+Alt+V | Paste special |
| Ctrl+1 | Format cells |
| Ctrl+B / Ctrl+I / Ctrl+U / Ctrl+5 | Bold / Italic / Underline / Strikethrough |
| Ctrl+Shift+. / Ctrl+Shift+, | Larger text / Smaller text |
| Ctrl+Shift+4 / Ctrl+Shift+5 | Currency format / Percent style |
| Alt+= | AutoSum |
| Shift+F3 | Insert function |
| Ctrl+K | Hyperlink |
| Ctrl+Shift+L | Filter |
| Ctrl+F3 | Name manager |
| Shift+F11 | New sheet |

### Presentations

| Shortcut | Command |
|---|---|
| Ctrl+M | New slide |
| F5 / Shift+F5 | Slide show from beginning / from current slide |
| Ctrl+D | Duplicate |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / Italic / Underline |
| Ctrl+] / Ctrl+[ | Larger text / Smaller text |
| Ctrl+L / Ctrl+E / Ctrl+R / Ctrl+J | Align left / Center / Align right / Justify |
| Ctrl+Shift+] / Ctrl+Shift+[ | Bring to front / Send to back |
| Ctrl+K | Hyperlink |

The keys inside the slide show are listed under "The slide show" above.

### PDF

| Shortcut | Command |
|---|---|
| Ctrl+Home / Ctrl+End | First page / Last page |
| Ctrl+G | Go to page |
| Ctrl+Shift+= / Ctrl+Shift+- | Rotate clockwise / Rotate counterclockwise |
| F3 / Shift+F3 | Find next / Find previous |
| Delete | Delete the selected annotation |

## Troubleshooting

- **A file will not open**: password-protected DOCX, XLSX and PPTX files and damaged files cannot be opened; the notice says why. A password-protected PDF asks for its password.
- **Fonts look different**: when a file's font is not on this computer, a similar font is shown. The original font name is kept when saving.
- **The layout differs a little in another program**: paragraphs, character formatting, tables, pictures, headers and footers, footnotes, comments and tracked changes are written in the DOCX format's own way. Features MyOmniDocs does not have, such as macros and form controls, are kept as text or left out when reading. Macros in XLSX files and videos in PPTX files are also dropped on saving.
- **XLS and PPT (97–2003) files**: values, formulas, text and basic shapes are read. They are saved as XLSX or PPTX.
- **To start again from the default settings**: press **Reset to defaults** at the bottom of the settings window.
