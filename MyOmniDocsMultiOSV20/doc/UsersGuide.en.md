# MyOmniDocs User's Guide

MyOmniDocs is an office suite for Windows, macOS, Linux and the web browser. One window holds seven editors.

| Editor | Files |
|---|---|
| Documents (word processor) | Page-by-page documents. DOCX, ODT, RTF, HWP, HWPX, HTML, text, EPUB |
| Spreadsheets | Tables that calculate, with formulas and charts. XLSX, XLS, ODS, CSV, TSV |
| Presentations | Slides with themes, layouts, transitions and animations. PPTX, PPT, ODP |
| PDF | Annotations, page editing, merging and splitting. PDF |
| Diagrams | Flowcharts, organization charts, mind maps and other drawings. MDG, VSDX, SVG |
| Markdown | Text written beside its preview, with tables and pictures. MD |
| LaTeX | Papers, formulas and books written beside their typeset pages. TEX |

Every file is read and written by engines written in Rust: docscore for documents, sheetcore for spreadsheets, slidecore for presentations and pdfcore for PDF. The desktop app runs them inside the app; the web version runs the same engines as WebAssembly.

New to MyOmniDocs? Work through the [tutorial](Tutorial.en.md). It takes you through documents, spreadsheets, presentations, PDF and diagrams by hand. In the app, open it with **Help → Tutorial** or the **Tutorial** quick action on the start page. The user's guide (**Help → User guide**, F1) and the tutorial each open in a window of their own, and that window's **Print** button opens the print window described below.

## The start page

![The start page](images/en/start.png)

The start page appears when the program opens. The large buttons at the top are **Open…** and **New document**. Below them are cards.

| Card | What it holds |
|---|---|
| Quick actions | New document, New spreadsheet, New presentation, New PDF, New Diagram, New Markdown document, New LaTeX document, diagram and LaTeX examples, Open, New from clipboard, User guide, Tutorial, Keyboard shortcuts, the language switch, Settings, Start page settings, About, Exit |
| Recent | Files opened recently. Files that no longer exist drop out by themselves |
| New | 24 templates, each of another kind: 20 documents (blank, report, résumé, minutes, invoice, certificate, letter, invitation and more), 2 in Markdown (weekly report, reading notes) and 2 in LaTeX (calendar, timetable). Each tile shows the template's first page |
| Spreadsheet templates | Household budget, Invoice, Weekly schedule, Project schedule, Attendance, Sales report, Grade book, Loan calculator, Stock list, Expense report, Timesheet, Cash flow, Savings plan, Month calendar, Habit tracker, Survey results (16) |
| Presentation templates | Business Plan, Quarterly Report, Lecture, Portfolio, Pitch Deck, Project Timeline, Company Introduction, Marketing Plan, Wedding & Event, Photo Album, Research Presentation, Training Session, Product Launch, Weekly Meeting, Thesis Defense, Year in Review (16) |
| Diagram Examples | Flowcharts, organization charts, mind maps and other examples by field (16), and **More examples** |
| Markdown examples | A tour, tables, pictures, minutes, a travel plan and more (16) |
| LaTeX examples | An article, a report, a thesis, an exam, a résumé, slides and more (20), and **More examples** |
| Moving background | The animated background behind the start page, pause, auto change |
| Screen change | The 3D movement between the start page and the editor (below) |

![The spreadsheet and presentation template cards](images/en/start-office.png)

![The Diagram Examples card](images/en/start-diagram.png)

- Clicking a template tile opens a new document, spreadsheet or presentation made from it.
- **New PDF** starts with **empty pages** of the paper size you choose, or makes a PDF from **picture files** (PNG, JPG) with one picture on each page.
- Type in **Find a template or document** at the top to leave only the templates and documents whose names match.
- Press the pin of a recent file to keep it at the top of the list. The **Folders** card holds the folders you use often and opens the documents in them.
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

### Tutorial

The start page asks whether to run the tutorial (turn it off with **Show the tutorial popup at every start** in the start page tab of **Settings**). Open it at any time with **Help → Tutorial**.

Choose a document, a spreadsheet, a presentation or a PDF: a practice document opens in a new tab and a card leads you step by step in the real editor.

- The place to press is outlined, and a step you have done is marked.
- **Do it for me** does the step; **Open it** opens the menu, dialog or tool it needs.
- Go to any step from the list of steps. Drag the card by its title bar.
- **Read as a guide** opens the written tutorial in a window of its own.

## The window

![The document editor](images/en/editor.png)

The seven editors share one frame. Only the menus, toolbar, format bar and panels change from editor to editor.

| Area | What it does |
|---|---|
| Menu bar | Documents: File, Edit, Insert, Format, Table, Review, View, Help. Spreadsheets: File, Edit, Insert, Format, Data, Formulas, View, Help. Presentations: File, Edit, Insert, Format, Design, Slide show, View, Help. PDF: File, Edit, Annotate, Pages, Tools, View, Help |
| Toolbar | Frequent commands (hover for the name and shortcut) |
| Format bar | Font, size, bold, italic, underline, colors, alignment and so on. In the PDF editor, the annotation tools |
| Document tabs | The open files. Documents, spreadsheets, presentations and PDFs share one row; clicking a tab switches to its editor. Changed files have a dot after the name |
| Left panel | Every document opens on the first tab, **Structure**: what the document is made of, as a tree. Click a row to go there or to select that object; the arrows fold and unfold. Documents: headings, tables, pictures, shapes and equations (paragraphs when there are no headings). Spreadsheets: the sheets with their tables, pivot tables, charts, pictures and shapes, and the names. Presentations: sections, slides, and the text and objects on them. PDF: bookmarks (or the headings that were found), pages with their fields and annotations, attached files and layers. Diagrams: pages, shapes and what the lines join. Markdown and LaTeX: headings, tables, pictures and more. Other tabs — documents: master document, pages, objects, find, insert. Spreadsheets: Tools, Functions, Names, Sheets. Presentations: Slides, Tools. PDF: Pages, Insert, Bookmarks, Annotations, Form fields, Signatures, attached files and layers. The tab you pick stays until the program ends. The pictures of pages and slides grow as you drag the edge of the panel wider |
| Right panel | The properties of what is selected: format, layout, object, transition, animation, annotation … |
| Bottom panel | Documents: History, Comments, Problems, Statistics. Spreadsheets: Errors, Found. Presentations: Notes, Found. PDF: Found |
| Status bar | Page, cell or slide position, file format, zoom |

![Statistics in the bottom panel](images/en/bottom.png)

Open and close the panels with the three buttons at the right of the title bar (left, bottom, right) or from the **View** menu (**Navigator** Ctrl+Shift+1, **Inspector** Ctrl+Shift+2, **Bottom panel** Ctrl+Shift+3). Drag the border between panels to resize them. The window's place and size and the open panels are kept for next time. The side panels start at their narrowest width each time. The window never gets narrower than its toolbar.

A menu shows at most 18 rows. When it has more commands, related ones are put together in a named submenu, and long lists such as fonts and functions come in parts named "first – last". The same command can therefore be inside a submenu in one editor and not in another.

## Files

### New files

The **File → New document** submenu (in the spreadsheet, presentation and PDF editors) or **File → New of another kind** (in the document editor) holds **New document** (Ctrl+N), **New spreadsheet**, **New presentation**, **New PDF**, **New Diagram** and **New Markdown document**. The New button at the start of the toolbar does the same.

### Formats you can open

Use **File → Open…** (Ctrl+O) or drag a file onto the window. Each file opens in the editor for its kind.

| Editor | Kind | Extensions |
|---|---|---|
| Documents | MyOmniDocs document | `.odocx` |
| Documents | DOCX documents and templates, DOC (97–2003) documents | `.docx`, `.docm`, `.dotx`, `.doc` |
| Documents | OpenDocument text, rich text | `.odt`, `.ott`, `.odm` (master document), `.rtf` |
| Documents | HWP documents, HWPX documents | `.hwp` (5.0), `.hwpx` |
| Documents | Web, text | `.html`, `.htm`, `.txt` |
| Documents | E-books | `.epub` |
| Documents | Pictures (a new document holding the picture) | `.png`, `.jpg`, `.gif`, `.bmp`, `.webp`, `.svg` |
| Spreadsheets | XLSX workbooks (with macros, templates), XLS (97–2003) | `.xlsx`, `.xlsm`, `.xlsb`, `.xltx`, `.xls` |
| Spreadsheets | OpenDocument spreadsheets, delimited text | `.ods`, `.ots`, `.fods`, `.csv`, `.tsv` |
| Spreadsheets | XML spreadsheets (2003), text aligned with spaces, DIF, SYLK, dBASE | `.xml`, `.prn`, `.dif`, `.slk`, `.dbf` |
| Presentations | PPTX presentations, slide shows, templates (with macros too), PPT (97–2003; 95 for reading) | `.pptx`, `.pptm`, `.ppsx`, `.ppsm`, `.potx`, `.potm`, `.ppt`, `.pps`, `.pot` |
| Presentations | OpenDocument presentations, templates, flat XML | `.odp`, `.otp`, `.fodp` |
| PDF | PDF documents (password-protected files ask for the password) | `.pdf` |
| Diagrams | Diagrams and templates, drawings | `.mdg`, `.mdgt`, `.vsdx`, `.vstx` |
| Markdown | Markdown documents | `.md`, `.markdown`, `.mdown` |
| LaTeX | LaTeX documents, bibliographies, packages and classes | `.tex`, `.ltx`, `.bib`, `.sty`, `.cls` |

**Save as text…** (File menu) sets the separator, the encoding (UTF-8, UTF-16, CP949 and others), whether shown values, raw values or formulas are written, the quotes, and whether every sheet goes to a file of its own.

While a large file opens, a small window appears after a moment with the time it took so far and a **Cancel** button (Esc cancels too). In a browser it stops between the steps of reading.

### Saving and exporting

- **Save** (Ctrl+S) keeps the file's format. A file whose format cannot be written back (such as `.pages`) is saved in the editor's own format (`.odocx`, `.xlsx`) the first time.
- **Save as…** (Ctrl+Shift+S) chooses one of the formats in the table below.
- **Save all** saves every changed file.
- **File → Export as** writes a copy in another format and leaves the open file as it is.
- **Autosave**: set how often in **Settings → Files**.

| Editor | Formats it saves |
|---|---|
| Documents | `.odocx`, `.docx`, `.dotx`, `.odt`, `.odm` (master document), `.hwpx`, `.hwp`, `.rtf`, `.doc` (97–2003), `.html`, `.md`, `.txt`, `.epub`, PDF (from the print window) |
| Spreadsheets | `.xlsx`, `.xltx` (template), `.xls` (97–2003), `.ods`, `.fods`, `.xml` (2003), `.html`, PDF (from the print window); one sheet each: `.csv`, `.tsv`, `.prn`, `.dif`, `.slk`, `.dbf` |
| Presentations | `.pptx`, `.odp`, `.ppt`, `.ppsx`, `.pps` (slide show), `.potx`, `.pot`, `.otp` (template), `.fodp`, `.pptm`, `.ppsm`, `.potm` (with macros), PDF (from the print window), pictures, video and GIF ([exporting](#exporting-a-presentation)) |
| PDF | `.pdf`, `.txt` (Export as text), page pictures (PNG), Convert to editable document |
| Markdown | `.md` (pictures as links or Base64), `.html`, `.odocx`, `.docx`, `.odt`, `.hwpx`, `.rtf`, `.epub`, `.txt`, PDF (from the print window) |
| LaTeX | `.tex`, `.pdf`, `.docx`, `.html`, `.md`, `.txt`; in the desktop app `.ps`, `.eps` and PNG |

A spreadsheet saved as `.xls` (the 97–2003 format) keeps its values, formulas, formatting, names, notes, links, conditional formatting (color scales, data bars and icon sets too), validation, filters, grouping, protection, pictures, shapes, text boxes, lines, groups, form controls, linked pictures, charts and pivot tables. Chart kinds that format does not have (histogram, Pareto, box and whisker, waterfall, funnel, treemap, sunburst) show as pictures in other programs. What the format has no place for, such as sparklines, slicers, queries and scenarios, is kept in a separate part of the file and comes back when this program opens it. Other programs do not show those, and they do not come back from a file that was changed and saved in another program.

`.odocx` is MyOmniDocs's own format. It loses nothing: styles, headers and footers, comments, footnotes, tracked changes and page setup are all kept. After installation `.odocx` files show the MyOmniDocs icon and open in MyOmniDocs on a double-click. Files saved as `.mdoc` by earlier versions still open.

**Help → About MyOmniDocs** lists, under **Supported file formats**, every format each editor (documents, spreadsheets, presentations, PDF) opens and every format it saves or exports to.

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

Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), strikethrough, superscript, subscript, small caps and All caps (Ctrl+Shift+A). Press the same button again to take it off. With the caret inside a word and nothing selected, the whole word is formatted; at the end of a word or between words it is for what you type next. The buttons on the format bar show what the selected text has. In headings, which are bold by themselves, **Bold** makes the chosen words thin again. Pick the font and size on the format bar; Ctrl+] and Ctrl+[ step the size. Text color and highlight are on the color buttons. **Format painter** (Ctrl+Shift+C) copies formatting to other text, and **Clear formatting** (Ctrl+Space) removes it. **Format → Change case** is there too. The format bar shows the formatting of the selected text: a button such as Bold is on when all of the selected text has it, and pressing it again takes it off. With several fonts or sizes selected, that box is empty.

![The right-click menu of selected text](images/en/textmenu.png)

The right-click menu shows **only the commands that apply to what is selected**. Selected text has a **font list showing the current font**, the **size** (type it, or step it with **−** and **+** on its sides) and a **style list** on top, then buttons for bold, colors, alignment and so on, then cut, copy, paste, link and others by name. The menu stays open while you change the font and size. A picture or a shape has crop, styles, turning, order, text wrapping and caption; a table cell has the commands of rows, columns and cells. With nothing selected you see what can be done at that place. The name and key of the command under the pointer stand at the bottom of the menu; the arrow keys move between the icons too. An icon with a small corner opens a list. Spreadsheets, presentations and PDFs work the same way; in a PDF highlight, underline and strikeout go on the selected text at once.

### Letter shape

**Format → Font → Letter shape…** (Ctrl+D) changes everything letters can have in one window. Only what you change is set on the selected text.

- A font for Korean and one for Latin letters, the size, the **width** of the letters (10–600 %), their **spacing**, and how far they are raised or lowered.
- The kind and color of the underline, an overline, one or two lines through, **emphasis marks**, a frame.
- **Hidden text** is not printed and shows only while formatting marks are on.
- The proofing language, and the forms of numbers and ligatures where the font has them.
- **Wider letters** and **Narrower letters** (Alt+Shift+K / Alt+Shift+J) go by 5 %.
- **Edit → Select text with the same look** selects all text with that look. A letter shape set next changes all of it.

### Paragraph shape

**Format → Paragraph → Paragraph shape…** (Ctrl+Alt+P) has everything a paragraph can have: alignment (also distributed, with the letters apart, and shared out, with only the words apart), outline level, indents, space before and after, the kind of line spacing, no single lines at a page's end, Korean lines broken between words or letters, borders for each side and a background.

### Paragraphs

- Alignment: left (Ctrl+L), center (Ctrl+E), right (Ctrl+R), justify (Ctrl+J).
- Increase indent (Ctrl+M) and Decrease indent (Ctrl+Shift+M). Drag the triangles on the ruler to change the first-line, left and right indents (hold Alt to drag without snapping).
- Line spacing is set in the line spacing box of the format bar. Type a number (0.5–5 lines), press ↑ or ↓ to step by 0.1, or pick 1, 1.15, 1.5, 2, 2.5 or 3 from the ▾ menu. **As the style** goes back to the paragraph style's spacing. Paragraphs without their own spacing use 1.15 lines.
- A line is as tall as other word processors make it for that font. Korean fonts give taller lines than Latin ones, and a paragraph that mixes fonts uses the tallest font on each line. So the lines fall the same way when a DOCX or ODT file is opened in another program.
- A font a document asks for that is not on this computer is shown in one of its kind (serif, plain, heavy), with its own letter widths where they are known.
- Space before and after, shading, borders, page break before and right-to-left are on the **Format** tab of the right panel.
- **Keep with next** in the right panel keeps the paragraph on the same page as the next one (on for headings from the start; it can be turned off); **Keep lines together** keeps it on one page.
- **Drop cap** makes the paragraph's first letter 2–5 lines tall.

**Kinds of line spacing.** **Paragraph shape** says what line spacing is measured by.

| Kind | Height of a line |
|---|---|
| Multiple of the font | So many times the font's own line: new documents, DOCX and ODT |
| Multiple of the letter size | So many times the largest letters in the line: HWP and HWPX, where 1.6 means 160 % |
| Only between the lines | The letters and so many points more |
| At least, by the letter size | The given value or the letters' height, whichever is more |
| Exactly, at least | The given value, or at least that much |

**Narrow spaces by up to** lets the spaces of a paragraph get so many percent narrower, for one more word on a line. A paragraph with **All on one line** stays on one line, its letters closer together where they need to be. HWP and HWPX documents keep both.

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

- **Format → Paragraph style → New style…** makes a style of your own: its name, the style it builds on, the style of the next paragraph, and its look. There are paragraph and letter styles. The own styles of DOCX, ODT and HWPX files, and built-in ones that were changed, are read and saved with their names. **Delete style…** gives its paragraphs back the style it builds on.
- **Format → Paragraph style → Import styles…** opens another document or template (DOCX, DOTX, DOC, ODT, RTF, HWP, HWPX and more), lists its styles, and copies the ticked ones in; a style with the same name is replaced.

### Lists

Bulleted list (Ctrl+Shift+L), numbered list and checklist. Pressing the same button again turns the list back into paragraphs. In a list, Tab and Shift+Tab change the level. The right panel chooses the bullet or number style (disc, square, numbers, Roman numerals, letters, Korean letters …) and the starting number. Click a checklist box to tick it.

- **Number and bullet shape…** sets, level by level, the kind of number (1, 가, ㄱ, ①, 一, Roman …), the text around it (such as `Article %1`), the first number, or a bullet of your own.
- **Picture bullet…** uses a picture file as the bullet. It follows the size of the letters and is kept as a picture in HWP, HWPX, DOCX and ODT.
- **Restart at 1** and **Continue numbering** count again from the caret, or go on from the list before.
- **Heading numbers…** numbers Heading 1–6 (such as `1.`, `1.1`). Moved headings are counted again.

### Find and replace

![Find and replace in the left panel](images/en/find.png)

Find (Ctrl+F), Find and replace (Ctrl+H), Find next (F3), Find previous (Shift+F3). Match case, whole words and regular expressions are available. Every match is marked and listed. **Replace all** is undone in one step. The spreadsheet, presentation and PDF editors find with the same keys and list the matches under **Found** in the bottom panel.

### Undo and the clipboard

- Every edit is undone with Ctrl+Z and redone with Ctrl+Y. Click a step in **History** in the bottom panel to go back to it.
- Cut (Ctrl+X), Copy (Ctrl+C), Paste (Ctrl+V), Paste as plain text (Ctrl+Shift+V).
- **Edit → Paste options**: **Keep source formatting**, **Merge formatting** (the copied fonts, colors and sizes go; bold, italics, underlines, links, lists, tables and pictures stay, and the paragraphs take the look of the one pasted into), **Paste as picture** (what was copied, as a picture) and **Paste link** (in the same document a link to the paragraph it was copied from, which gets a bookmark; from another saved document a link to that file; a web address as its link).
- **Paste special…** (Ctrl+Alt+V) lists the forms on the clipboard to choose from: formatted text (HTML), rich text (RTF, put there by another program, on the desktop), unformatted text, unformatted Unicode text (line breaks as breaks within the paragraph), a picture (PNG) and a link. Forms the clipboard does not hold are dimmed.
- After a paste the **paste options button** shows beside it: it pastes the same again keeping the source formatting, merged, as text only or as a picture (one undo step each). It goes away when you do something else.
- **Set default paste…** (or **Settings → Typing**) chooses how Ctrl+V pastes and whether the button shows.
- With a picture, shape or equation selected, Copy copies that object. Pictures also go to the clipboard as PNG for other programs, and equations as LaTeX text.
- **File → New from a template or the clipboard → New from clipboard** makes a new document from what is on the clipboard.

### Inserting

![The tools of the Insert tab#small](images/en/insert.png) ![Emoji in the Insert tab#small](images/en/symbols.png)

The **Objects** tab of the left panel lists the pictures, shapes and equations of the document in order, named by their alternative text or kind. Click a name to select the object; the eye button hides it (it stays in the document, is not shown or printed, and Word sees it hidden too) or shows it again.

The **Insert** tab of the left panel (the star button) gathers the things to insert. The buttons at its top switch between **Tools, Symbols, Emoji, Icons and Shapes**; typing in the search box keeps only what matches. Click an item to insert it at the caret; symbols and emoji you use are kept under **Recently used**. **Tools** lists, by group: objects (table, picture, text box, equation, WordArt…), charts and graphics, drawing and ink, form fields, quick parts and breaks, pages and contents, links, notes and comments, header and footer, and fields. The insert tools are in this tab and the **Insert** menu instead of the toolbar.

| Item | What it does |
|---|---|
| Page break (Ctrl+Enter) | Starts what follows on a new page |
| Section break (next page) | Starts a new section on a new page; each section has its own paper, orientation, margins and columns |
| Section break (continuous) | Starts a new section on the same page, below the one before; columns above it end even. **Starts on the same page** in the right panel's **Layout** tab changes it too |
| Horizontal line | A line between paragraphs |
| Table | Pick rows × columns on the grid, or type them in **Table…** (see "Tables") |
| Picture | From a file, by dragging or by pasting |
| Shape | 40 shapes: basic shapes, arrows, stars, callouts, flowchart, lines and text boxes. A new shape goes **in front of the text** and is selected |
| Equation | Written in LaTeX in the **equation editor** (below) |
| Symbol | Symbols such as ©, ®, →, ① |
| Link (Ctrl+K), Bookmark, Cross-reference | Jumps inside and outside the document |
| Footnote (Ctrl+Alt+F), Endnote (Ctrl+Alt+D) | Numbered automatically, shown at the page foot or the document's end. A footnote too long for the foot of its page goes on at the foot of the next one, in columns too |
| Comment (Ctrl+Alt+M) | A remark attached to the selected text |
| Table of contents | Built from the headings; rebuilt by itself when headings change (**Update table of contents** does it at once) |
| Custom table of contents | **Custom table of contents…** sets the levels from and to, page numbers (on, off, right after the text), the tab leader, links, other styles with their levels (`quote,2`) and marked entries; with the caret in a table of contents it changes that one. `.docx` keeps the options as the TOC field's switches |
| Mark contents entry | **Mark contents entry** (Alt+Shift+O) adds a hidden TC field with the words and level that a table of contents with marked entries lists |
| Caption, Table of figures | Numbered captions (Figure 1, Table 1 …) and their list |
| Mark index entry… (Alt+Shift+X), Index | The marked words with their page numbers, in alphabetical order |
| Citations and bibliography | Manage sources, Insert citation, Bibliography; APA, MLA, Chicago or IEEE style |
| Header and footer, fields | Page number, page count, date (Alt+Shift+D), time (Alt+Shift+T), title, author, file name |

Sources, citations, bibliographies, indexes and equations are saved in DOCX files as that format's own fields and equations, so other word processors can edit them.

#### The equation editor

**Insert → Equations and symbols → Equation…** or the equation button on the toolbar opens the equation editor window. It can stay open beside the document.

- Four ways to type, by the buttons above the input: **Visual** builds the equation up as it looks: type into its slots, move with the arrow keys and Tab, `^` and `_` add scripts, `/` makes a fraction of what stands before the caret, `\alpha` and other names put in symbols, and Backspace at the start of a slot takes its structure apart. **TeX** is the LaTeX text itself. **Linear** is the one-line form (UnicodeMath): `(a+b)/2`, `x^2`, `√(x)`, `∑_(i=1)^n`. **HWP script** is the equation script of HWP files: `a over b`, `sqrt x`. Switching shows the same equation in the other form; the window opens in the mode you used last.
- Two rows of galleries along the top: structures (fraction, script, radical, integral, large operator, bracket, function, accent, limit and log, operator, matrix) and symbols (Greek, Greek capitals, operators, relations, arrows, logic, sets, geometry, other). A button puts its piece at the caret; with something selected, a structure takes it in. The matrix gallery also makes a matrix of any size, with or without brackets.
- On the left are **Common** equations, **Favourites** and **Recent** ones.
- The **Preview** draws the equation as you type; parts it cannot read are shown in red.
- **Insert** (Ctrl+Enter) puts the equation at the caret. Double-click an equation in the document to open it in the editor, where the button becomes **Apply**.

**Insert → Equations and symbols → Equation** and the right-click menu of an equation have:

- **Linear form**: the equation is shown on one line (`(a+b)/2`) instead of built up; again, built up. **All equations linear** and **All equations built up** change every equation of the document. The document remembers which.
- **Numbered equation**: the equation stands centred on its own line with its number at the right margin: (1), (2) … in the order of the document, renumbered when equations are added or numbered no more. **Insert → Links and bookmarks → Cross-reference…** to a numbered equation writes its number, and the reference follows when the numbers change. The numbering is kept in DOCX, ODT, HWPX and HWP files.

#### Pictures and shapes

![Shapes in the Insert tab, and a shape with its eight handles#small](images/en/shapes.png)

Click a picture or shape to show its frame and **eight handles**.

- **Corner handles** resize both ways, **edge handles** only that side. A picture's corners keep its proportions; holding **Shift** does the opposite. Holding **Alt** resizes from the center.
- Objects in front of or behind the text can be dragged anywhere and nudged with the arrow keys (1 pt; Shift: 10 pt). Objects in the text show a caret where they will land. Esc cancels a drag.
- Right-click → **Wrap text** chooses in line with text, square, top and bottom, behind text or in front of text. The right panel sets size, fill and line color, and alternative text.
- The placement survives saving as DOCX or ODT; equations stay equations and shapes stay shapes.

Under a selected object there is a bar with the usual tools, and above it a **handle that turns it** (Shift: by 15°). The rest is in the **Format** menu under **Pictures and objects**, **Turn and mirror** and **Align and order**, in the context menu and in the right panel.

| Command | What it does |
| --- | --- |
| Object properties… | Everything the object has, on tabs: size and turn, position, margins and caption, line, fill, effects, and what belongs to its kind (picture, text box, equation, form field, decorative text). Only what you change is applied |
| Write in the shape | Puts the caret in a shape or text box (double-clicking does the same). Enter starts a new line, Ctrl+A takes only the words of the shape, Esc goes back to the shape |
| Open the embedded file | Opens the file in the object in a tab of its own (a double click does the same); a kind MyOmniDocs does not open is saved |
| Save the object's own file… | Writes the embedded object (a spreadsheet, a chart, a metafile …) as the file it came from, under its own name |
| Play the film, Save the film's file… | Plays a film put in with **Insert → Film…** or found in the document (double-clicking works too). A kind that cannot be played shows its preview and can be saved as a file. Print and PDF show the preview picture |
| Open an object's link | Hold Ctrl and click the picture or shape |
| Crop | Eight handles set the part that shows; dragging inside moves the picture. Enter takes it, Esc leaves it |
| Picture styles… | 16 looks made of a border, round corners, a shadow, a glow or a reflection |
| Picture format… | Brightness, contrast, saturation, tone (grayscale, sepia, black and white), transparency, border, corners, shadow, glow, reflection |
| Size and position… | Millimeters and percent, locked proportions, angle, distance from the text, position measured from the page, margins, column or paragraph |
| Transparent color… | Lets the chosen color and those near it show through |
| Replace picture…, Reset picture | Another picture with the same place and look (an artistic effect stays on it); back to how it was inserted, at the picture's own proportions and size |
| Reset picture look | Colors, effects, crop and shape go; the size it has now stays |
| Remove background… | Finds the background by the colors at the picture's edge and makes it see-through. Paint over the preview with the **Keep** and **Remove** brushes and the boundary is found anew. The picture it was made from is kept, so it can be changed again (the same command) or brought back at any time |
| Artistic effects… | Pencil sketch, line drawing, chalk sketch, watercolor, cutout, blur, mosaic, glowing edges, cement, film grain, relief and photocopy, previewed on this picture, with a strength. **None** brings back the picture itself |
| Crop to shape | Cuts the picture to a star, a heart, a cloud, an arrow and the other shapes, or to rounded corners or an oval. In `.docx` it is that shape's preset |
| Crop to aspect ratio, Crop to fill, Fit whole picture | Crops evenly to 1:1, 3:2, 4:3, 16:9 and more (as wide as before); keeps the box and lets the picture cover it; or the whole uncropped picture as large as fits in the box |
| Save picture as file…, Compress pictures… | As it is shown or the original; fewer pixels, and what is cropped away goes |
| Align and order | Front and back, six ways to align, even spaces, group and ungroup (objects in front of or behind the text). A single object is aligned to the page margins |

Hold **Ctrl** (or Shift) and click to select several objects. The first click on a group selects all of it, a second one the part under the pointer, which you can move, resize and change by itself.

Borders, shadows, glows, reflections, positions, text boxes and groups are kept in `.docx`, `.odt`, `.odocx`, `.hwp`, `.hwpx`, `.rtf` and `.doc`. `.rtf` and `.doc` have no glow or reflection of their own: MyOmniDocs reads them back from its own files, other programs show the object without them.

### Tables

![A table and its context menu](images/en/table.png)

- **Make a table:** click the ▾ next to the table button on the toolbar and drag across the grid to choose rows and columns (up to 20 × 20). The table fills the width between the margins. **Table…** takes the number of rows and columns, the width (as wide as the text, or in mm), the row height and whether the table is treated as a character.
- **Select and merge:** drag from cell to cell, or Shift+click, to select a block, then **Merge cells**. Delete on selected cells clears only their contents.
- The **Table** menu and the right panel insert and delete rows and columns, merge and split cells, sort, and set the table style (plain, grid, striped, header, dark, colorful, minimal), borders, shading, vertical alignment and column widths.
- Drag an inside border to resize that column or row; drag the outer border to resize the whole table in proportion.
- Tab moves to the next cell and adds a row at the last one. **Convert text to table** turns lines split by commas or tabs into a table.

The **Table** menu and the context menu of a cell have these tools too:

| Command | What it does |
| --- | --- |
| Table styles… | 64 designs to choose from; header row, total row, first and last column and bands switch on and off |
| Formula… | For example `=SUM(ABOVE)`, `=AVERAGE(LEFT)` or `=A1*B2`, with SUM, AVERAGE, PRODUCT, MIN, MAX, COUNT and a number format. Worked out again when the document opens and with **Recalculate formulas** |
| Block sum, average, product | Works out the selected cells and puts the results in their empty last row and column |
| Fill series in table | Continues numbers, dates, weekdays or a list of your own through the selected cells |
| Even row heights, Even column widths | Makes rows or columns alike |
| Fit to content, Fit to page width, Fixed column widths | How the table gets its width |
| Split cells…, Split table, Join with the table below | A cell into rows and columns (with rows of equal height, or merged first), a table into two, two tables into one |
| Add or delete rows and columns… | Puts in or takes out as many rows or columns as you say, on the side you say |
| Delete cells… | Clears the selected cells, or takes the cells out too when whole rows or columns are selected |
| Copy with rows and columns swapped | Puts the selected cells on the clipboard turned over; pasting makes a new table |
| Thousands commas, One decimal place more / less | Changes the numbers in the selected cells (rounding them) |
| Table caption | Gives the table a numbered caption, or takes it away |
| Swap rows and columns, Table to text… | Turns the table over, or back into lines of text |
| Sort table… | By up to three keys, as text, numbers or dates; the header stays |
| Cell borders and pattern… | Line, width and color for each side (17 kinds, with dash-dot, thick and thin, wave, raised and sunken lines), diagonal lines, patterns |
| Cell options…, Table options… | Vertical alignment, text direction, cell margins, space between cells, caption position, repeated header rows, rows that do not break across pages |
| Table and cell properties… | Everything about the table and its cells on the six tabs below |
| Select cells with the keyboard, Select rows, Select columns, Select the table | See below |

The tabs of **Table and cell properties**:

| Tab | What it sets |
| --- | --- |
| Size and position | Width and height, a fixed size, treated as a character, text wrap (top and bottom, square, behind, in front), the place measured from the paper, page, column or paragraph |
| Margins and caption | The room around the table; the caption above, below, on the left or on the right, its gap and width |
| Border | Line, width and color for each side, diagonal and middle lines, for **each cell** or for the selected **cells as one** |
| Background | Color, pattern, gradient (straight, round, cone, square), or a picture and how it fills the cell |
| Table | How the table splits at the end of a page (also inside a cell, between rows, not at all), repeated heading rows, space between cells, the margins in all cells, a table that cannot be moved |
| Cell | Size, vertical alignment, text direction, text in one line, margins, heading cell, a cell that cannot be changed, forms, the name of the cell |

A small bar with the most used table commands stands under the selected cells.

**Selecting and sizing cells with the keyboard**

- **F5** selects the cell with the caret, and the arrow keys move it. Press it again and the arrows make the block larger; a third time selects the whole table.
- With cells selected, **Ctrl+arrow** resizes them together with the table, **Alt+arrow** moves the line between them and their neighbours while the table keeps its size, and **Shift+arrow** resizes only the selected cells.
- **Select the table** selects it as one object to copy, delete or drag by the handle at its top left. A table with a set position stays exactly where you drop it.

### Page setup

Change it in **Format → Page setup** or on the **Layout** tab of the right panel.

- Paper (A3, A4, A5, B4, B5, Letter, Legal, Tabloid, Executive), orientation, margins (normal, narrow, moderate, wide, mirrored or your own). Dragging the margin edges on the ruler works too.
- Columns (1–3), page color, line numbers, hyphenation.
- Headers and footers: different first page, different odd and even pages. Double-click the top or bottom margin to edit them.
- Each section has its own page setup. The **Layout** tab changes the section with the caret.

### Section and page look

These are in **Format → Section and page look**.

| Command | What it sets |
|---|---|
| Section settings… | The paper, margins, binding room, facing pages, vertical alignment, page number format and first number of the section with the caret |
| Column settings… | The number of columns, each one's width and gap, the column type (newspaper, balanced, parallel) and the kind, width and colour of the line between them |
| Page borders… | Line and color for each side, the distance from the paper or the text, and which pages |
| Page background…, Background picture… | A page color, a gradient of two, a picture that fills or tiles, its strength, and whether it is on all pages, the first only, or all but the first |
| Watermark… | Text, size, angle, color and strength |
| Line numbers… | A number for each real line: every how many, the first number, counted again per page or section |

- **Insert → Cover pages and breaks → This page only → New header or footer from here…** makes a header or footer that begins on the page with the cursor: for all pages, odd ones or even ones. The pages before it keep the earlier one.
- **Insert → Cover pages and breaks → This page only → Hide on this page…** hides the header, footer, page number, border, background or master page there. **New page number…** counts pages anew from that page.
- A **master page** (Insert → Header and footer) stands behind the text. All pages, odd pages, even pages and the last page can each have one, and a page shows the one that fits it best. HWP and HWPX documents whose sections have master pages of their own show them too.
- Each section can have its own headers and footers. **Header and footer as in the section before** joins them again, and **Different first page of the section** gives its first page its own.
- **Footnote and endnote shape…** sets the number format, the text around the number (such as `Note %1)`), the first number, counting again per page or section, where footnotes stand, the line above them and the room around it.
- **File → About the document → Document information…** has the title, subject, author, manager, company, category, keywords and properties of your own.
- Printing and PDF show headers, footers, page numbers, watermark, borders and master pages exactly as the screen does.
- **File → Print as a booklet…** opens the print window with two pages on each sheet, in the order that reads right when the sheets are folded and stapled. Print on both sides, turned over the short edge.
- **File → Pages as pictures…** makes one PNG picture of each page, at 96, 150 or 300 dpi.
- **File → Export → XPS (.xps)…** saves the pages as they print in the XPS fixed-page format, each page at its own paper size.
- **View → Many pages…** shows all pages side by side. Click one to go to it.
- **View → Grid on the pages** shows a 5 mm grid on the pages. It is never printed.

### View

- **Page view** (page by page) and **Web view** (no page breaks, fits the window).
- **Focus mode** (F11) hides the menus and panels. Esc leaves it.
- **Zoom**: Ctrl+mouse wheel, Ctrl+Alt+= / Ctrl+Alt+-, Actual size (Ctrl+0), Fit page width, Whole page.
- **Formatting marks** (Ctrl+Shift+8) show paragraph ends, spaces and page breaks.

### Review

- **Track changes** (Ctrl+Shift+E): typed text is underlined and colored, deleted text is struck through, with the author and time (the author name is in **Settings → New documents**). Accept or reject them one by one or all at once. The **Review** tab of the right panel lists them.
- **Comment** (Ctrl+Alt+M) attaches a remark to the selected text; reply to it and mark it resolved. **Comment tools** go to the next and previous one. Replies and resolved comments are saved as such in `.docx`, `.odt`, `.rtf` and `.doc`.
- **Markup**: **All markup**, **Simple markup** with only a line beside changed text, **No markup** as the text will be, and **Original** as it was. **Show in balloons** puts deleted text and comments beside the page. Printing and PDF follow the chosen markup; **Print comments and signs too** adds the comments as a list at the end.
- With **Filter the markup…** you choose reviewers and kinds; **Accept (Reject) the shown** then takes only what is shown. **Reviewer name and color…** sets your own, and **Review statistics…** counts what each person changed and said.
- **Lock tracking…** keeps tracking on and stops anyone accepting or rejecting changes (the password is optional). Choose it again to unlock.
- **Proofreading signs**: 16 signs such as space (∨), close up (⌒), change (≈), insert (‸), delete (∅), new paragraph (↵) and transpose (⇆) stand over the selected letters with a note. The right panel lists them, and **Correct as the sign says** changes the text accordingly. Other programs show them as comments that begin with `[∨]`.
- **Check spelling while typing** (F7) and **Spelling…** (Ctrl+F7): see [Spelling](#spelling) below. **Word count…** (Ctrl+Shift+G) shows pages, words, characters, paragraphs and lines.
- **Read aloud** (Ctrl+Alt+Space) reads the selection, or from the paragraph with the caret onwards, with the system voice, highlighting each word. Press it again or Esc to stop.

**File → About the document → Document properties…** holds the title, subtitle, author, company, keywords and description. They go into fields and exported files.

### Spelling

Korean and English are checked with dictionaries that come with the program. No internet is needed, and it works the same in documents, spreadsheets and presentations.

- With **Review → Check spelling while typing** (F7) on, mistakes get a wavy line. Right-click a marked word for corrections, **Ignore all** and **Add to dictionary**.
- **Review → Spelling…** (Ctrl+F7) shows the mistakes one after another with their sentence and the reason. Press **Change**, **Change all**, **Ignore**, **Ignore all** or **Add to dictionary**; **Back** takes back the last decision. Everything is applied at the end, so one Undo takes it all back.
- In a spreadsheet it goes through the text cells of every sheet (not the formulas) and the texts in shapes; in a presentation through the texts, tables, diagrams and notes of every slide.
- Korean words are taken apart into stems, particles and endings, and common mistakes (되/돼, 안/않, 할께, 몇일) and some spacing (할수 있다, 하면 안된다) are found. Mistakes that only the meaning shows are not found, and technical or new words may be marked although they are right: add those to the dictionary.
- **Settings → Proofing** has the languages, whether words in capitals are checked, your own dictionary, the groups of grammar rules and the readability statistics. With **Checked by** set to **The system’s checker** the system draws the wavy lines; the Spelling dialog works all the same.
- **Korean dictionary** on the same tab shows the version in use. **Reinstall (update)** looks for the latest dictionary at its makers’ site, shows its size and licence, and installs it; without the internet, the one that comes with the program can be installed again. **From a file…** installs a ZIP file you downloaded, **Original** goes back to the program’s own. In the web version, download a newer dictionary from the makers’ page and install it with **From a file…**.

### Mailings (mail merge)

The **Mailings** menu makes letters, envelopes and labels for a list of recipients.

1. **Choose recipients**: **Use an existing list…** reads a spreadsheet (`.xlsx`, `.ods`, `.xls`) or a CSV file (the first row holds the field names); **Type a new list…** takes lines of values separated by tabs or commas.
2. **Insert merge field…** puts a field such as «Name» at the caret. **Rule: If… Then… Else…** writes one text or another by a field's value (for example "local" when City = Seoul). **Rule: Record number** and **Rule: Next record** are fields too (Next record puts several records on one page, as on labels).
3. **Edit recipient list…** leaves records out by hand or by rules (=, ≠, <, >, contains, empty…).
4. **Preview results** shows the record's values in place of the «names»; **First, Previous, Next, Last record** move through them.
5. **Finish: edit individual documents** makes a new document (a section a record); **Finish: save each as a file…** writes one file a record, named after it; **Finish: to PDF…** writes the merged letters straight to a PDF file, without the print window (each letter on a new page; the text in the PDF is real text with its fonts embedded, so it can be selected, searched and copied — in a browser, allow the page to read the fonts of the computer when asked; a browser that cannot asks for a font file); **Finish: print…** opens the print window with the merged letters; **Finish: send as e-mail…** (desktop) makes one message for each record with an address, as a formatted message, plain text or an attached document. `«Field»` in the subject is filled in. Before anything is sent a window shows the number of messages and the first recipients; they go through your mail program or the mail server of Settings → **E-mail**.

**Envelopes…** and **Labels…** start a new document of the chosen envelope size or label sheet, with the address fields and the same data. Merge fields are saved in `.docx` files as merge fields, and the recipients stay with the document in `.odocx`.

### Protection, passwords and versions

- **File → Protect → Encrypt with password…** encrypts the `.docx`, `.odocx`, `.odt` or `.doc` file when it is saved; opening it asks for the password. A `.doc` gets the RC4 encryption of its format (128-bit keys), which is much weaker than the others'; locked `.doc` files from other programs open too. Leave the password empty to remove it.
- **Restrict editing…** allows only reading, only comments, only tracked changes or only filling in forms, optionally with a password. **Stop protection…** asks for that password.
- **Inspect document…** finds comments, tracked changes, document properties, hidden text and headers and footers, and removes the kinds you choose.
- **Check compatibility…** picks a format (DOC, RTF, DOCX, ODT, HWP, HWPX, HTML or EPUB) and lists, by part of the document, what other programs will not see when it is saved that way, with how often; **Go to the first** shows the first place. (This program reads all of it back from its own files either way.)
- **File → Versions → Versions…** lists the copies kept at each save; one opens as a new document or replaces the current one. Unsaved documents are kept aside every minute; after a crash, **Recover unsaved documents…** opens them again.

### More review tools

- **Compare documents…** opens another version and makes a new document with the differences as tracked changes. **Combine documents…** adds another copy's revisions to this one.
- **Check accessibility** lists pictures without alternative text, skipped heading levels, tables without a header row, empty headings and links without text. **Readability statistics** counts words, sentences and syllables and gives a reading ease score and grade.

### More to insert

**Column break** (Ctrl+Shift+Enter), **Date and time…** (as text or a field that updates), **Object…** (a file embedded in the document, or a link to it; an embedded file shows as an icon with its name and is written in `.docx`, `.doc`, `.odt`, `.rtf`, `.hwp` and `.hwpx` as a real embedded object, files other programs embedded come in the same way), **Text from file…**, **Signature line…**, **QR code…**, **Bar code…** (Code 128 or EAN-13), **Chart…** (every kind the spreadsheet has, from column, line and pie to waterfall, histogram, box and whisker, treemap, stock, surface and 3-D, with a data sheet to type or paste the numbers into and a preview), **Chart from table** (the table at the caret drawn as a chart below it: the first row names the series, the first column the categories), **Diagram…** (the lists, processes, cycles, hierarchies and other layouts of the presentation editor, from lines of text indented with tabs) and **Drawing canvas…** (pencil, lines, arrows, rectangles and ellipses).

Charts, diagrams and drawings stay editable. Double-click one, or use the right-click menu or **Insert → Objects and charts → Charts and graphics → Edit chart, diagram or drawing…**: its window opens filled in (a chart's data sheet, a diagram's text pane, layout and colours, a drawing's strokes). `.docx` keeps them as a real chart (its data as an embedded workbook), a diagram and a group of shapes, `.odt` as a chart object and a drawing group, and they come back as charts, diagrams and drawings.

A selected chart has its own tools in **Format → Chart**, in its right-click menu and on the **Format** tab of the right panel: **Edit chart data…**, **Chart type**, **Chart styles…** (twelve looks: fills, colours, dark ones with light text), **Chart colors**, **Quick layout**, **Chart elements…** (chart and axis titles, legend, data labels, gridlines, trendline, error bars in one window), **Switch rows and columns**, and the chart element windows of the spreadsheet (series options with a secondary axis and combo charts, trendlines, error bars, data labels, axes, chart options). `.docx`, `.odt`, `.hwp` and `.hwpx` keep all of it.

**Columns**: the number of columns and the gap in the right panel's **Layout** tab show on screen as they print. **Line between** draws a line between the columns. To mix one column and several on a page, divide the text with a **Section break (continuous)** and set the number of columns for each section; `.docx` and `.odt` keep this too. A **Column break** goes on in the next column; when the last column is full the text goes on on the next page.

A long paragraph does not move as a whole: it is split between two lines and goes on in the next column or on the next page (at least two lines stay together). A table is split between two rows, and its heading row is shown again at the top of the next page; a table that stands in a cell goes on over the pages in the same way. The caret, selections, comments and tracked changes work in a split paragraph as in any other. To keep a paragraph in one piece, switch on **Keep lines together** in the right panel.

**Link text boxes**: select a text box, choose **Link to the next text box…** and pick the box that the text runs on into. Text that does not fit flows into the next box after each change and when the document opens. The links are kept in `.hwp`, `.hwpx`, `.docx` and `.odt`, and print and PDF show what the screen shows.

**Table of authorities**: select a citation and choose **Mark citation…** (Alt+Shift+I) with its category (cases, statutes, rules…). **Table of authorities** (Insert → Table of authorities) lists the marked citations by category with their page numbers; it is saved in `.docx` files as a field.

### Hanja, ruby text, synonyms

These are in the **Edit** menu, and under **Hanja and synonyms** in the right-button menu.

- **Convert to Hanja…** (F9) writes the word at the caret, or the selected text, in Chinese characters. The window lists the candidates with their meanings; in a longer text each word is chosen by itself. The result goes in as `漢字`, `漢字(한자)`, `한자(漢字)`, or as ruby text (the Hangul over the Hanja). Add a word the dictionary lacks under **My word**; from then on it comes first.
- **Convert to Hangul** (Alt+F9) reads Hanja back as Hangul. F9 on Hanja does the same. Of `학교(學校)`, only the Hangul stays.
- Both also work in spreadsheet cells (**Edit** menu) and in the text of presentations (**Review** menu).
- **Thesaurus…** (Shift+F7) shows synonyms and opposites of English and Korean words by meaning. Choose one and press **Replace** to change the word in the text (its capitals stay). Double-click a word to look that one up. The Hanja dictionary and the thesaurus come with the program and need no internet.
- **Ruby text…** (Insert menu) puts a small note over or under the selected word. For a Hanja word the reading is filled in. Double-click to change it; an empty note takes it away.
- **Enclosed characters…** (Insert menu) puts letters in a circle, square, triangle or diamond, hollow or filled, or prints letters over one another.

### Decorative text and text effects

- **Insert → Text elements → Decorative text…** inserts decorated text as an object. Start from 12 styles and 28 shapes, and change the font, size, spacing, fill (solid or gradient), outline, shadow, glow, reflection and how far the text bends. Double-click it later to open the window with everything filled in. Resize and place it like a picture.
- **Format → Font → Text effects…** gives the selected text an outline, a shadow or a glow. The first tile, plain text, takes the effects off.

### Quick parts and cover pages

- **Insert → Text elements → Quick parts → Save selection as quick part…** keeps the selection (text, tables, pictures, formatting) under a name and a category.
- **Insert quick part…** opens the gallery, where you also rename and delete parts. Or type a part's name in the text and press **Alt+I**.
- **Export quick parts…** and **Import quick parts…** move them to another computer in a file.
- **Insert → Cover pages and breaks → Cover page → Insert cover page…** puts one of 8 designs before the text. Title, subtitle, author and date are fields: click them and type. Changing the design keeps what you typed. **Remove cover page** removes only the cover.

### Form fields

**Insert → Forms → Form fields** has text, formatted text, check box, drop-down list, combo box and date fields. An empty field shows a grey prompt, which goes away when you type.

- A click turns a check box on and off. A click on a drop-down lists its items; a click on a date opens a date window.
- **Field properties…** sets the name, tag, prompt, items and date format, and locks a field against deleting or changing.
- **Tab** and **Shift+Tab** in a field go to the next and the previous one.
- **Fill in fields only** locks the text, so that only the fields take input. Turn it on and save before you hand out a form. Choose it again to unlock.

**Column types.** Newspaper columns flow from one into the next. Balanced columns also end even on the section's last page. Parallel columns go to the next column at each column break; a break in the last column starts the first one again below the longest, so text on the left and right stays side by side (terms and their explanations). Column types and lines are saved in HWP, HWPX and ODT files and kept in DOCX files.

### Form objects

**Insert → Forms → Form objects** has push buttons, check boxes, radio buttons, combo boxes, list boxes and edit boxes. The form objects of HWP and HWPX documents work the same way and are saved back as they are.

- A click turns a check box on and off. Of the radio buttons of one **group** only one is selected (without a group name: those in the same paragraph).
- A click on a combo box lists its items; a click on an item of a list box selects it. With **Several can be selected** each click adds or removes one.
- A push button runs what **When pressed** names: a macro of the document or a command of the program (such as `print` or `wordCount`). **Press the button** presses the selected one from the keyboard.
- **Form object properties…** (also on the right-click menu) sets the name, caption, group, items, selection, text colour and background, and turns an object off.
- HWP files have no list box of their own: one is saved as a combo box there. HWPX files keep it as a list box.

**Legacy form fields.** The legacy text field, check box and drop-down list of the same menu are saved and read as the older form fields of DOCX files (FORMTEXT, FORMCHECKBOX, FORMDROPDOWN). **Legacy field options…** sets the text type (regular, number, date, current date or time, calculation), the maximum length, the default text and format, a check box's size and default, and a list's items. A number field takes only digits, and no field takes more than its maximum length.

### Drawing a table, ink

- **Table → Draw table**: drag a box to make a table of that size, then draw a line in it to split the cells there. The bar at the top sets the line's style, width and colour.
- **Table → Table eraser**: drag over a line between cells to join them. With **Shift**, the cells stay and only the line is hidden. End with Esc or **Done**.
- **Insert → Ink and drawing → Draw with pen** writes on the page with a pen and a highlighter, by mouse, touch or pen; a pen's pressure changes the width. The eraser takes whole strokes, or only the part it touches. Ink is kept as a drawing over the text.
- **Insert → Ink and drawing → Handwriting to text** reads what was written with the pen (Korean, English, digits) and puts it in the text as a paragraph where it was written. It takes the chosen handwriting, or all on the page; **To text** on the pen bar and the right-button menu of the handwriting do the same. Drawings stay as they are, and one Undo brings the handwriting back. Write clearly, in lines with some room between them, and look through the result: some letters may be misread.
- **Insert → Ink and drawing → Draw** gathers the tools that go with the pen; the pen bar has them too.
  - **Pencil** writes a grainy pencil line; it stays a pencil line when saved.
  - **Lasso select**: draw around strokes to take just those out and select them. Drawing ends, so they can be moved or deleted at once.
  - **Action pen**: scratch over strokes, an object or words to delete them, circle to select, draw a line through text to strike it out.
  - **Ink to shape**: while it is on, hand-drawn circles, rectangles, triangles, polygons, lines and arrows come out clean. In presentations and sheets they become real shapes.
  - **Ink to math** opens the equation window with a handwriting area. What you write is read into TeX (fractions, superscripts and subscripts, operators); **Insert** puts it in.
  - **Ink replay** draws the strokes again in the order they were written. The bar at the top pauses, starts again and closes with **Done**.
  - **Drawing ruler** lays a ruler on the page: drag it to move it, turn it with the mouse wheel (Shift: 15°) or its knob; its angle shows on it. A line drawn along its edge comes out straight.

### Manuscript paper and vertical writing

Both are under **Format → Page setup**.

- **Manuscript paper…** turns the page into Korean manuscript paper of 200, 400 or 1000 squares, or your own number. Each letter has its square, figures and small Latin letters share one in pairs, and a paragraph starts one square in. Choose the colour of the grid, and let the margins be set so the boxes are square. It can be vertical, too.
- **Vertical writing** sets the whole document from the top down, with lines from right to left. Hangul and Hanja stand upright; Latin letters and figures lie on their side.

Everything in these sections prints, and goes into a PDF, as it looks on screen, and `.odocx` keeps all of it. `.docx` and `.odt` get their own ruby text, content controls or form fields, text effects, drawing objects and writing direction. `.hwpx` and `.hwp` keep ruby text, overlapped letters, click-here fields, manuscript paper and vertical writing; decorative text and ink become pictures there.

### Master documents

A long text such as a book or a report can be kept in several files and put together in one **master document** that links them. Page numbers, headings and the table of contents, footnote numbers, cross-references, find, printing and PDF run over all the linked text.

The commands are under **Insert → Objects and charts → Master document** and in the **Master document** tab of the left panel. The tab lists the linked files in order; each row has an arrow that folds it, its page number and a button that opens the file.

- **Link files…** shows the text of the chosen files (`.odocx`, `.docx`, `.odt` and others) after the caret's paragraph. The file's name stands in the margin, and a line runs along the linked text.
- **New sub-document…** moves the text under the heading at the caret to a new file and links it in its place. Without a heading it makes a new file and links it.
- **Open sub-document**: linked text cannot be changed in the master document. Open the file with this command or a double-click on its name, change it and save it; the master document shows the new text at once.
- **Fold or unfold sub-document**, **Fold or unfold all**: the text becomes one line. Folded text is still saved and printed, but the page numbers and the contents on screen leave it out.
- **Move sub-document up / down** changes the order.
- **Read sub-documents again** reads files that were changed elsewhere. They are read by themselves when the document opens.
- **Find the file…** links a file that cannot be found again.
- **Unlink and keep the text…** takes the link away and makes the text part of this document.

When a file is not found, a red bar and a warning in the list say so, and the text read last stays. A sub-document that leads back to the master document is marked and not read. Sub-documents can have sub-documents of their own.

`.odocx`, `.odt` and `.odm` keep the links together with the text read last. `.docx` keeps the links only, so the program asks before saving while a file is missing. Other formats get the whole text. The links are written from the master document's folder, so the folder can be moved as a whole.

A browser cannot read folders and finds the files by name: open the sub-documents first, or choose them with **Find the file…**.

### Advanced find, go to and other views

- **Edit → Find and go to → Advanced find and replace…** (Ctrl+Alt+H) searches with **wildcards** (`?` one character, `*` any text, `<` `>` word start and end, `[a-c]`, `{2,3}`, `( )` groups with `\1` in the replacement), regular expressions or plain text with special characters: `^p` paragraph, `^t` tab, `^#` digit, `^$` letter, `^?` any character, `^w` white space. The find panel also has a **Use wildcards** switch.
- **Go to…** (Ctrl+Alt+G) jumps to a page, section, heading, table, picture, bookmark or comment.
- **View → Ways to view → Outline view** indents paragraphs under their headings; **Promote** (Alt+Shift+Left), **Demote** (Alt+Shift+Right), **Demote to body text** and **Show level…** shape it.
- **Split window** shows the document again in a second pane; **View side by side…** puts another open document beside this one, scrolling together.
- **Read mode** shows the text in columns over the whole window; **Immersive reader** has large text, page colours, line spacing and line focus. Esc closes both.
- **Draft view** shows the text in one column as wide as the page's text, without pages, headers and footers or floating pictures; page, section and column breaks show as dotted lines with their names. **View → Headings → Style area** adds the name of each paragraph's style at the left.
- **Side to side** (print layout) shows the pages one at a time — two at a time when the window is wide enough — and the wheel, Page Down and Page Up or the arrows of the bar at the bottom turn them sideways. Click the page beside to turn to it.
- **Fold headings:** point at a heading and click the triangle before it to fold away its text up to the next heading of its level; click again to unfold. **View → Headings → Collapse all headings** and **Expand all headings** do it for all. Folding changes only the view. **Collapsed by default** marks the heading at the caret so it opens folded (it is kept in the file), and **Collapse headings when opening** opens every document folded.
- **Navigator:** drag a heading in the Structure tab to move it with all its text (a line shows where it goes); right-click a heading for **Move up**, **Move down**, **Promote** and **Demote** (with the headings under it). Undo puts it back.
- **Zoom…** sets the zoom to a number or a preset. **Format → Styles gallery** shows the styles as cards; **Document theme…** gives headings and text a colour set and fonts of their own.

## HWP and HWPX documents

HWP documents (`.hwp`, version 5.0, and the older HWP 3.x files) and HWPX documents (`.hwpx`) open, edit and save in the document editor. The `.doc` (97–2003) binary format opens and saves as well: **Save** keeps an opened `.doc` file in its format, and **File → Export as → Document 97–2003 (.doc)…** writes a copy.

Saving as `.rtf`, `.doc` or `.odt` loses nothing. Heading numbers and lists are written as real numbered lists, and headers or footers that change within a section as sections that run on, so other programs show them right too. An embedded file that stands beside the text is written in line in `.rtf` and `.doc`. What a format has no place for (ruby text, content controls, cell gradients and the like) is stored in a part of the file of its own. MyOmniDocs brings it back when it opens the file; other programs show the nearest thing. What you change and save in another program opens as you changed it.

- **Opening** reads letters (Korean and Latin fonts, size, width, spacing, emphasis marks, underline and overline), paragraphs (four kinds of line spacing, tabs, borders), styles, numbers and bullets, heading numbers, sections and columns, headers and footers, page numbers and what a page hides, master pages, page borders and backgrounds, footnotes and endnotes with their shape, fields, bookmarks, links, comments with replies, tracked changes and proofreading signs.
- **Tables:** merged cells, exact column widths and row heights, inner and outer margins, cell spacing, the kind of line on each side and diagonal lines, color, pattern, gradient and picture backgrounds, backgrounds over several cells, captions, positions measured from the paper or the page, tables treated as characters, how they split over pages, cell names and protection are read, shown on screen, in print and in PDF, and kept when you save. A table treated as a character stands in one line with the text before and after it, and text runs beside a narrow table placed from the page or the paper.
- **Paragraph boxes and list numbers:** paragraphs in a row with the same borders are drawn as one box where the file joins them. Numbers of a list have the size, weight and color the file gives them.
- **A column break** in text of one column begins a new page.
- **Pages** begin with the lines they began with when the document was last saved, where the file keeps the places of its lines. After a change the text flows on by what fits, from the place of the change.
- **Pictures and objects:** PNG, JPEG, GIF, BMP, TIFF, PCX, WMF, EMF, SVG and EPS pictures (what the screen cannot show is converted for showing, and the file itself is kept), linked pictures (a box stands for one that is missing; it is not printed), drawn lines, rectangles, ellipses, arcs, polygons, curves and connectors with line kinds, arrowheads, gradients, patterns, picture fills and shadows, text boxes, groups within groups, captions on all four sides, equations with their script, decorative text, form fields, charts and embedded objects (their preview is shown, their data kept). They keep their place in the text, cells, headers and notes. **Object properties…** changes all of it.
- **Page backgrounds** made of a color, a gradient or a picture are shown and kept.
- Picture bullets, text boxes whose text runs on into the next box, several headers within one section, and films are shown and kept as well. A film of a kind that cannot be played here shows its preview picture. An object that lies wholly outside its cell is not shown, as in the original program; it stays in the file.
- **Saving:** an HWP or HWPX file saved with **Save** (Ctrl+S) stays in its format. Other documents are copied with **File → Export as → HWPX document (.hwpx)…** or **HWP document (.hwp)…**.
- Saving writes the same things in the format's own way. What the format has no place for (hidden text, watermark text, line numbers in HWP) is left out. HWP documents made for distribution open read-only (**Review → Editing protection → Restrict editing**). Save an `.odocx` copy as well to keep everything.
- Spaces in these formats are half a letter wide. **Half-letter spaces** on the **Document** tab of the right panel turns this on or off in any document.

## Spreadsheets

![The spreadsheet editor: the budget template, its chart and the Object tab](images/en/sheet.png)

Start from **New spreadsheet** or a tile of the **Spreadsheet templates** card. Opening an XLSX, ODS or CSV file opens this editor too.

### The window

- The **formula bar** at the top: the name box on the left (type a cell address or a name and press Enter to go there), the ✕ and ✓ buttons and the function button, and the cell's content or formula on the right.
- The cell grid. Click a column header (A, B, …) or row header (1, 2, …) to select the whole column or row; drag a header border to resize, double-click it to fit the content.
- The **sheet tabs** below: click one to show that sheet. **+** adds a sheet (Shift+F11). Right-click a tab to delete, rename, duplicate, move, color or hide it.
- Left panel: it opens on **Structure** (the tables, pivot tables, charts, pictures and shapes of every sheet, and the defined names). **Tools** has everything you can add (as icons: text boxes and lines, connectors, every shape, ink, pictures and objects, charts and pivots, tables and slicers, form controls, rows, columns and sheets, comments and links; point at one for its name). Pick a shape or connector, then drag on the sheet; hold Ctrl to draw several. The picked tool stays lit until it is used or clicked again. The other tabs open when picked: **Functions** (every function by category, with search; click one to insert it), **Names** (defined names), **Sheets** (the list of sheets).
- Right panel: **Format** (the selected cells' number format, font, alignment, borders and conditional formatting, to see and change; shown when no object is picked), **Object** (only while a chart, picture or shape is picked), **Sheet** (sheet settings), **Analysis** (pivot table fields, sparklines, outline, what-if and protection).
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
- There are 578 functions: math and trigonometry, statistical, logical, lookup and reference, text, date and time, financial, information, engineering. The **Formulas** menu lists them by category, and **Insert function** (Shift+F3) opens a window to search for one.
- **AutoSum** (Alt+=) finds the numbers above or to the left and inserts `=SUM(…)`. The same menu has **Average**, **Count numbers**, **Maximum** and **Minimum**.
- Dynamic array functions (FILTER, SORT, UNIQUE, SEQUENCE …) spill their results into the cells next to them.
- A formula that goes wrong shows an error such as `#NAME?`, `#REF!` or `#DIV/0!`, and the cell is listed under **Errors** in the bottom panel.

### More functions: securities, database, forecasting, grouping, regular expressions, pictures in cells

On top of the functions above you can use these. Find them with a description in the **Insert function** window (Shift+F3); they are also listed as you type a name.

- **Securities (financial)**: PRICE, YIELD, DURATION, MDURATION, ACCRINT, ACCRINTM, the six COUP… functions, DISC, INTRATE, RECEIVED, PRICEDISC, PRICEMAT, YIELDDISC, YIELDMAT, ODDFPRICE, ODDFYIELD, ODDLPRICE and ODDLYIELD for bonds with an odd first or last period, and the French depreciation functions AMORDEGRC and AMORLINC. The day-count basis is 0 (US 30/360), 1 (actual/actual), 2 (actual/360), 3 (actual/365) or 4 (European 30/360).
- **Database** (a new category): DSUM, DAVERAGE, DCOUNT, DCOUNTA, DGET, DMAX, DMIN, DPRODUCT, DSTDEV, DSTDEVP, DVAR, DVARP. Give a table whose first row holds headings, and a criteria range with headings and conditions under them. Conditions on one row must all hold (AND); any row may hold (OR). `Apple` finds values that start with "Apple"; `=Apple` finds exactly "Apple".
- **Forecasting**: FORECAST.ETS, FORECAST.ETS.CONFINT, FORECAST.ETS.SEASONALITY, FORECAST.ETS.STAT. They find the trend and the seasonal cycle of a time series (additive triple exponential smoothing), forecast future values, and report the confidence interval, the fitted coefficients (alpha, beta, gamma) and error statistics.
- **Grouping**: `=GROUPBY(A2:A100,C2:C100,SUM)` spills a table that adds column C for each value of column A; `=PIVOTBY(A2:A100,B2:B100,C2:C100,AVERAGE)` spills a summary split by rows and columns. Write a function name alone such as `SUM`, or a `LAMBDA(x, MAX(x)-MIN(x))`. There are arguments for totals and subtotals, sorting and filtering, and `PERCENTOF` gives each group's share of the whole. TRIMRANGE cuts the empty outer rows and columns off a range; a dot does the same: `A1:.B9` (trailing), `A1.:B9` (leading), `A1.:.B9` (both).
- **Text**: REGEXTEST, REGEXEXTRACT and REGEXREPLACE (test, extract and replace with regular expressions), ASC and DBCS (full-width ↔ half-width), BAHTTEXT, ENCODEURL and FILTERXML (values picked from XML by a path).
- **Engineering**: BESSELK, BESSELY and the complex trigonometric, hyperbolic and logarithm functions IMSIN, IMCOS, IMTAN, IMCOT, IMSEC, IMCSC, IMSINH, IMCOSH, IMSECH, IMCSCH, IMLOG10, IMLOG2.
- **Pictures in cells**: `=IMAGE("https://…/logo.png", "Company logo")` draws the picture inside the cell. The third argument is the sizing: 0 fit in the cell (keeping proportions), 1 fill the cell, 2 original size, 3 the given height and width. While the picture loads, and in other programs, the cell shows the alternative text. `data:image/…` addresses work too.
- **Data from outside**: a workbook with WEBSERVICE, IMPORTTEXT or IMPORTCSV shows you the addresses and fetches only after you press **Allow**; otherwise the cells give `#BLOCKED!`. Files on your computer you choose yourself. STOCKHISTORY fetches dates and prices from a public quote service that needs no key when you are online and press **Allow**; offline the cells keep their saved values. TRANSLATE uses the AI connection of **Settings → AI connection** when you have set one, and shows the saved value otherwise. The cube functions, RTD and DDE show the values saved in the file. CALL and REGISTER.ID are not supported: they would run program libraries a file names, which is not safe (`#NAME?`).
- **Korean and East Asian**: NUMBERSTRING (numbers in Korean or Chinese characters), DATESTRING, WON, YEN, JIS, PHONETIC, the THAI… functions, ROUNDBAHTUP, ROUNDBAHTDOWN.
- **Phonetic guide** (**Format → Phonetic guide**, or right-click a cell): **Edit phonetic guide…** takes the reading of the whole text, or part=reading pairs such as `東京=とうきょう 都=と`. **Show phonetic guide** shows the reading small over the text, and **Phonetic guide settings…** sets the type (hiragana, full- or half-width katakana, as typed), alignment, size and colour. PHONETIC returns the reading, or the text itself without a guide. Guides in `.xlsx` files are read and written.
- **Custom table and pivot styles** (**Format → Custom styles**): **New table style…** and **New pivot style…** set the fill, text colour, bold, italic and border of each element (whole table, header row, total row, first and last column, row and column stripes, subtotal rows) with a live preview. **Set as default** makes new tables (or pivot tables without a style) use it. **Custom table and pivot styles…** modifies, duplicates, deletes and sets the default; the table and pivot style galleries list them under **Custom**. The styles are saved in `.xlsx`, `.ods` and this program's format.
- **More**: GETPIVOTDATA, EUROCONVERT, DETECTLANGUAGE and the functions of the open document standard (B, CHISQDIST, EASTERSUNDAY, ISLEAPYEAR, WEEKS, MONTHS, YEARS, LEGACY.…, MULTIPLE.OPERATIONS and others).
- GROUPBY and PIVOTBY take several functions at once (`HSTACK(SUM,AVERAGE)`), and nested groups get subtotals at every level.
- `=CELL("filename")` gives the folder, name and sheet of the saved file, like `C:\folder\[file.xlsx]Sheet1`. It is empty until the file is saved; in the browser there is no folder.

### Function arguments, names and calculation settings

- **Function arguments…** shows the arguments of the function at the cursor one field each, with the present value of every argument and the result of the formula below. Choosing a function in **Insert function** leads on to this window.
- While the window is open, click or drag on the sheet to put the reference into the field. Click a sheet tab to pick cells of another sheet; a click on a heading takes the whole column or row. The **Pick cells** button beside a field folds the window to one line so you see more of the sheet; Enter opens it again.
- A reference can run through several sheets: `=SUM(Jan:Dec!B5)`. Unions `(A1:A3,C1:C3)`, intersections `A1:C3 B2:D4` and `@` (one value only) work too.
- **Name manager…**: give a name a scope (the workbook or one sheet) and a comment, and edit them. There are also **Paste name** (F3), **Create names from selection** (Ctrl+Shift+F3) and **Apply names to formulas**.
- Select part of a formula while typing and press F9 to turn it into its value (**Evaluate the selected part**).
- **Calculation options…**: automatic, automatic except data tables, manual, repeated calculation of circular formulas (with a number of rounds and a smallest change), and precision as shown. In manual mode the status bar says **Needs calculating**; F9 (**Calculate now**) calculates.
- **Other workbooks**: write `=[Budget.xlsx]Sheet1!A1`. In **Data → Linked workbooks…** choose the file to read its values again, point the link at another file, or break it. Other files are never opened on their own.
- Number formats also know `[DBNum1]` to `[DBNum4]` (numbers in Korean or Chinese characters) and numbered colors such as `[Color10]`.

### Formatting

- The format bar: font and size, Bold (Ctrl+B), Italic (Ctrl+I), Underline (Ctrl+U), Strikethrough (Ctrl+5), text color, fill color, borders, horizontal and vertical alignment, Wrap text, **Merge and center**.
- Number formats: General, Number, Currency, Accounting, Short date, Long date, Time, Percentage, Fraction, Scientific, Text, Custom. There are also **Currency format** (Ctrl+Shift+4), **Percent style** (Ctrl+Shift+5), **Comma style**, **Increase decimal** and **Decrease decimal** buttons.
- **Format cells…** (Ctrl+1) sets the number format, alignment, font, border and fill in one window.
- **Format → Rows and columns**: Row height…, Column width…, AutoFit, Hide and Unhide. **Format → Sheet**: rename, tab color, duplicate, move, hide, delete.
- **Format painter** copies the selected cells' formatting to the cells you click next.

#### More cell formatting

- **Format cells…** has double and accounting underlines, superscript and subscript, shrink to fit, distributed alignment, stacked letters, reading order, 18 fill patterns and gradients, 13 border lines and diagonal borders.
- **Formatting part of a cell's text**: while editing a cell, select some letters and press bold, a color, superscript and so on; only those letters change. A right click on selected text shows the font, the size and the text formats, in the formula bar too. Sizes and fonts show while you type. With no letters selected, a format goes on what you type next.
- **Data → Protection → Ranges users may edit…** sets the cells that can still be changed on a protected sheet, each range with its own password if you like.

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

#### Managing rules

- **Format → Manage rules…** shows all rules of the sheet, changes their order, ranges and conditions, and has **Stop if true**.
- **New rule…**: cell values, text (contains, does not contain, begins or ends with), periods (yesterday, last week, this month …), blanks, errors, top and bottom, averages (with standard deviations), duplicates, and formulas. Color scales, data bars and icon sets take their thresholds one by one (minimum, maximum, number, percent, percentile, formula). Data bars have a negative color, an axis, a direction and bars only; icon sets come in 20 kinds, with reversed order and icons only.

### Charts

![The chart window](images/en/sheet-chart.png)

Select the data (first row: series names, first column: categories) and choose **Insert → Charts and sparklines → Chart…**.

- Kinds: Column, Stacked column, Bar, Stacked bar, Line, Line with markers, Area, Stacked area, Pie, Doughnut, Scatter, Radar.
- Set the data range, Chart title, Legend (right, bottom, top, left, none) and **Series in rows**.
- Click a chart to show its handles; drag to move and resize it. Change it on the **Object** tab of the right panel or from its context menu (**Edit chart…**, chart type, delete). The chart follows its data.

### More charts and chart elements

The chart window also offers these kinds, each with its own picture:

- 100% stacked column, bar, line and area, stacked line, exploded pie, filled radar.
- **Combo**: pick column, line or area for each series, and put series on the **secondary axis** (a value axis on the right).
- **Stock**: high-low-close, or open-high-low-close (columns in that order).
- **Histogram** and **Pareto**: the values counted in bins (automatic, bin width, number of bins, overflow and underflow bins). Pareto sorts the bars from the largest and draws the cumulative % on the secondary axis; when the first column is text it uses the values per category.
- **Box and whisker**: quartiles (inclusive or exclusive median), mean markers, outlier points; one box per category of the first column.
- **Waterfall**: increases and decreases build on each other; the points you pick are drawn as total bars.
- **Funnel**, **Treemap**, **Sunburst**: treemap and sunburst take the leading text columns as the levels of the hierarchy (outermost first); a blank cell repeats the item above.
- **Bubble**: series come in pairs of columns (Y value, bubble size); X values come from the first column.
- **Heat map**: the size of each value as the color of its box.
- **Surface**: the values as a plane in space, with a color band for each height. The wireframe kind draws only the lines; the contour kinds look from above. **Chart options…** changes the angle.
- **Insert → Charts and sparklines → Chart sheet…** makes a sheet that is one chart, with a tab of its own; it prints on one page. **Move chart…** takes a chart to a chart sheet and back.

Select a chart and use **Chart elements** in its context menu, or the **Chart elements** section of the **Object** tab:

- **Series options…**: type, secondary axis, colour, markers and smooth lines per series. Mixed types or the secondary axis make a combo chart.
- **Trendline…**: linear, exponential, logarithmic, polynomial (order 2-6), power, moving average; forecast forward and backward, show the equation and the R-squared value.
- **Error bars…**: fixed value, percentage, standard deviation, standard error, custom (positive and negative values as a range or a list of numbers); both, plus or minus.
- **Data labels…**: value, category name, series name, percentage, position, number format.
- **Axes…**: minimum, maximum, major unit, logarithmic scale, values in reverse order, number format, axis title and gridlines of the value, category and secondary value axes.
- **Chart options…**: legend position, chart area and plot area fill, and, by kind, the bins, quartiles or waterfall total points.

**Pivot chart**: select a cell in a pivot table and choose **Insert → Pivots and slicers → Pivot chart**. The chart draws the pivot table and follows it when you refresh it or change its fields; subtotal rows are left out.

Saving: `.xlsx` keeps real charts (histogram, Pareto, box and whisker, waterfall, funnel, treemap and sunburst in the newer chart form, with an ordinary chart beside it for programs that do not know that form). `.ods` keeps charts too; kinds the format has no form for are written as bar charts. This program restores every chart exactly from both. `.xls` keeps real charts as well; only the newer chart kinds, which it has no form for, show as pictures in other programs.

#### The data and look of a chart

- **Select data…** adds, removes and reorders single series. Names, categories and values can be cells of another sheet (`Sheet2!B2:B9`) or numbers separated by commas.
- **Switch rows and columns**, **Lines and points…** (line and fill of one series or point), **Chart colors…** (color sets) and **Move chart…** (to another sheet).
- Column, bar and pie charts can be drawn in 3-D.

### Data

- **Sort ascending**, **Sort descending**, **Custom sort…** (several columns, a header row).
- **Filter** (Ctrl+Shift+L) puts a ▾ button in each header cell. Click it to sort, give a condition (greater than, contains, …) or tick the values to show. **Clear filter** shows everything again.
- **Remove duplicates…**, **Text to columns…** (split by a delimiter).
- **Data validation…**: list, whole number, decimal, date, time, text length or a custom formula. Cells with a list rule offer **Pick from list** in their context menu.
- **Name manager…** (Ctrl+F3), **Define name…**.

#### Sorting, filtering and validation in detail

- The window of a **filter** button filters by color, icon, two conditions (and / or), top 10, above or below average, and period (today, last month, first quarter …); dates are picked from a year-month-day tree. **Reapply filter** tests changed data again.
- **Custom sort…** takes several levels, cell color, text color or icon, custom lists, and sorts from left to right.
- **Text to columns…** splits by delimiters or fixed widths, with a format for every column (general, text, a date order, skip).
- **Data validation…** takes lists from cells or a formula, titles for the prompt and the error, and an error style (stop, warning, information). With warning and information you are asked and may keep the value. **Circle invalid data** marks the cells that break their rules.
- **Data form…** shows one row of a table as a card to add, change and search. **Forecast sheet…** writes future values with confidence bounds and a chart on a new sheet.
- **Data → Get data → Combine several files…** stacks several files of the same kind (or all their sheets) in one table. Columns of the same name go together, and a column can say which file each row came from. The list of files stays with the workbook: **Refresh data** reads them again from their places on the desktop, and asks you to pick them again in the browser.
- **Auto outline** makes groups from the summary formulas. **Compare sheets…** finds the cells that differ between two sheets. **Workbook statistics** counts sheets, cells, formulas, tables and charts.

#### Selecting, filling and pasting in detail

- Drag the **edge of the selection** to move the cells; hold Ctrl to copy them. Drag the fill handle with the right button to choose how to fill.
- **Paste special…** has formulas with number formats, values with formats, comments, validation, column widths, all but borders, add, subtract, multiply and divide, skip blanks and **paste link**. **Paste values** is Ctrl+Shift+V. **Insert copied cells…** pushes the other cells away.
- **Edit → Fill**: four directions, **Fill across sheets…**, **Justify text over rows** (a long text spread over the cells below) and **Convert formulas to values**.
- Ctrl+click or Shift+click sheet tabs to make a **sheet group**: typing and formatting go to all of those sheets.
- **Edit → Select**: the current region (Ctrl+Shift+8), visible cells (Alt+;), differences in rows or columns (Ctrl+\), precedents (Ctrl+[) and dependents (Ctrl+]). F8 extends the selection, Shift+F8 adds to it.
- **Find** also looks in formulas or notes, in this sheet only, or only at cells formatted like the selected one, and knows `*`, `?` and `~`.
- **Hyperlink…** leads to a web address, a place in this workbook or an e-mail address, with a tip of its own.

### Analysis

- **Pivot tables** (**Insert → Pivots and slicers → Pivot table…** or **Data → Pivot table**): pick the source range (its first row names the fields) and where the table goes (a new sheet or a cell).
  - **Placing fields**: choose a role in the field list (**Rows**, **Columns**, **Values**, **Filter**) or drag the field to one of the four areas. Dragging inside an area changes the order; dropping a field outside takes it away. The ▾ button beside a field moves it as well, and **Add once more** puts the same field among the values again. With several values, drag **Σ Values** to the rows or columns to say which way and where they stand. The **Analysis** tab of the right panel has the same list and changes the table under the cursor at once.
  - **Value field settings**: the function (sum, count, average, max, min, product, count numbers, standard deviations and variances), the caption, the number format, and **Show values as** (% of the grand, row, column or parent total, % of an item, difference and % difference, running totals, ranks, index).
  - **Field settings**: sorting (by label, by a value, or by hand; a value can be taken from a chosen column or row instead of the grand total), dates of a period (this month, last quarter …), the items shown, label filters, value filters, the top or bottom few (items, percent or sum), and the subtotal functions of each group. The ▾ button on a field's name in the table sorts and filters too. **Move item up** and **Move item down** order items by hand.
  - **Group**: dates by seconds, minutes, hours, days, months, quarters and years (several at once), numbers by start, end and step. Select several item cells and choose **Group** to make one group of them. **Ungroup** undoes it.
  - A **calculated field** works on the sums of fields (`=Sales-Cost`); a **calculated item** makes a new item from the items of a field (`=East+West`). Names with spaces or signs go in single quotes.
  - **Layout and options**: compact, outline or tabular form, subtotals above, below or none, repeated item labels, blank rows, grand totals, and the text for empty cells and errors. **Pivot style** has 84 color sets and banding.
  - **Expand and collapse**: press the **−**/**+** button before an outer item, or double-click the item. Double-click a value (or **Show the records**) to list the records behind it on a new sheet.
  - **Refresh** reads the source again after it has changed (**Refresh all** does every pivot table); **Delete pivot table** clears it. Pivot charts follow all of this.
  - `.xlsx` keeps every setting as a real pivot table. `.ods` and `.xls` keep real pivot tables too, but what those formats have no place for (`.ods`: calculated fields and items, label and value filters, the compact form, styles, ranks …; `.xls`: label and value filters, repeated labels, the compact form, ranks …) comes back only in this program; other programs show the values as they were saved.
- **Sparklines** (**Insert → Charts and sparklines → Sparklines**): a small line, column or win/loss chart inside a cell. Pick the data range and the location (one cell, or one cell per row or column of the data). Their type, color, negative color and markers (high, low, first, last, negative points) are on the **Analysis** tab. **Clear sparklines** removes them from the selection.
- **What-if analysis** (**Data → What-if analysis**):
  - **Goal seek…**: the cell with the formula, the value it should reach and the cell to change. The answer is shown before it is put in.
  - **Scenario manager…**: save sets of values for the changing cells under a name, **Show** one to put its values in, and **Summary…** makes a report sheet with the current values, each scenario and the result cells.
  - **Merge scenarios…**: adds the scenarios of another sheet of this workbook, or of a sheet of **Another workbook…**, to this sheet. Names already in use get a number, and the comment tells where a scenario came from.
  - **Scenario pivot table report…**: give the result cells (such as `B10,B11`) and a new sheet shows the results of each scenario as a pivot table.
  - **Data table…**: select the table (the formula on its first row or column, the input values along the other edge) and give the row and/or column input cell. One-variable and two-variable tables are recomputed after every change, and their cells cannot be typed over.
- **Outline** (**Data → Outline**): **Group…** and **Ungroup…** the selected rows or columns (up to 8 levels). A band left of the row headers (above the column headers) shows a bracket per group with a **−**/**+** button to hide or show it, and the level buttons **1**, **2**, … show everything up to that level. **Hide detail** and **Show detail** do the same for the group of the active cell. **Subtotal…** works on data sorted by the chosen column: at each change of its value it adds a total row (Sum, Count, Average, Max, Min or Product of the chosen columns) and a grand total, and groups the rows; **Remove subtotals** takes them out again. The summary row is below the details (and the summary column right of them) unless you change it on the **Analysis** tab.
- **Protection** (**Data → Protection**):
  - **Protect sheet…**: an optional password and the actions still allowed (format cells, insert or delete rows and columns, sort, filter, …). On a protected sheet only cells whose **Locked** box is cleared (**Format cells → Protection**, or **Data → Protection → Lock cell**) can be changed. The same command unprotects the sheet, asking for the password.
  - **Protect workbook…**: blocks adding, deleting, renaming, moving and hiding sheets.
  - Protection is saved in `.xlsx`, `.xls` and `.ods`.

#### Quick Analysis, recommended charts and pivot tables, the performance check, merging copies

- **Quick Analysis** (Ctrl+Q, the button at the bottom-right corner of the selection, the cells' right-click menu, the **Insert** and **Data** menus): select two or more cells with data (one cell stands for the data around it) and five tabs show what suits it. Point at a choice to see it on the sheet (nothing goes into the undo history); press it to apply it as one step.
  - **Formatting**: data bars, colour scale, icon set, greater than the average, top 10 %, duplicate and unique values (in a text column), and clearing the conditional formats of these cells.
  - **Charts**: five charts that suit the data (lines for dates or many rows, a pie for a few shares, columns with a line on a second axis for two series of very different sizes, a scatter for two unlabelled number columns …) and **More charts**.
  - **Totals**: sum, average, count, % total and running total as formulas in a row under the data (one per column) or a column beside it (one per row). If those cells hold something, it asks first.
  - **Tables**: makes the data a table, or a recommended pivot table (pointing at one shows what it gives) on a new sheet.
  - **Sparklines**: a line, column or win/loss sparkline for each row, in the column beside the data.
- **Recommended charts…** (**Insert**): draws the charts that suit the data, best first, shows the chosen one large and says why it suits. **Insert** puts it beside the data; **All charts…** opens the ordinary chart dialog.
- **Recommended pivot tables…** (**Insert**): pivot tables built from columns whose items repeat (as rows) and number columns (as values), each with what it shows. The chosen one goes on a new sheet. **Blank pivot table…** opens the pivot table dialog.
- **Check performance…** (**Review**): finds, sheet by sheet, the formatting left past the last row and column in use (empty cells with only a look, whole-row and whole-column formats, conditional formats and validation reaching past the used range). **Clean** a sheet or **Clean all**; the cells in use keep their look, and one undo brings it back.
- **Compare and merge workbooks…** (**Review**): choose one or more copies of this workbook and take the cells they changed. A copy that tracked its changes brings only the changes this workbook does not have, and a cell that was changed here too is a **conflict**. Without such a record every cell that differs is listed, and a cell holding something different on both sides is a conflict. Changes without a conflict are ticked; choose for each whether to take the copy's value, then **Merge**.

### Tables and slicers

- **Format as table** (**Insert → Table → Format as table…**, Ctrl+T): select the data (one cell is enough: the block around it is taken) and say whether its first row holds the headers; without headers a header row is added above. The table gets a name (`Table1`, …), a style, banded rows and filter buttons in its header.
- The **Table Design** tab of the right panel (and **Insert → Table**, or a right click in the table) changes the name, the style (a gallery of light, medium and dark styles, or no style), and the options: **Header row**, **Total row**, **Banded rows**, **Banded columns**, **First column**, **Last column** and **Filter buttons**. **Resize table…** gives it a new range (the header row stays put), **Convert to range** keeps its look but makes it ordinary cells, and **Delete table** clears it.
- The table grows by itself when you type in the row right under it or the column right of it (undo takes the typing and the growth back). **Insert table rows** and **Delete table rows** change only the table's own cells.
- A formula typed into an empty table column fills the whole column (a calculated column), and new rows get it too.
- **Total row**: each column can show Sum, Average, Count, Count numbers, Max, Min, Standard deviation or Variance (**Total of this column…**), or a label. The totals count only the rows the filter shows.
- Formulas can name the table and its columns: `Table1[Qty]` (the data of a column), `Table1[#All]`, `Table1[#Headers]`, `Table1[#Totals]`, `Table1[[#Headers],[Qty]]`, `Table1[[Qty]:[Price]]`, and `[@Qty]` (this row's value) inside the table. They follow when the table or a column is renamed, and when rows are added.
- **Slicers** (**Insert → Pivots and slicers → Slicers → Insert slicer…**, with the cell in a table or a pivot table): one box of buttons per chosen column or field. Click a button to show only that item; Ctrl+click (or **Multi-select**) picks several; **Clear slicer filter** shows everything again. A table's slicer filters the table, a pivot table's slicer changes the pivot table's filter and refreshes it. Slicers move and resize like charts, and their caption, style and button columns are on the **Object** tab.
- **Timelines** (**Insert → Pivots and slicers → Slicers → Insert timeline…**, with the cell in a pivot table) filter a date field by a period. Press a period or drag over several; Shift+click extends the choice. The calendar button in the head changes between years, quarters, months and days.
- **Connected pivot tables…** (right-click a slicer or timeline, or the **Object** tab): one slicer filters several pivot tables that have the same field.
- Files: `.xlsx` keeps tables as real tables (with the total row, calculated columns, the style and the filter); `.ods` keeps them as database ranges; `.xls` keeps the look and an auto-filter on the range. Slicers and timelines are kept in `.xlsx` as real slicers and timelines (with the pivot tables connected to them) and in `.ods` for this program.

### Data analysis

- **Solver** (**Data → What-if analysis → Solver…**, or **Solver** on the right panel's **Analysis** tab):
  - Make the **objective** cell as large as possible (**Max**), as small as possible (**Min**) or equal to a value (**Value of**) by changing the **variable cells** (such as `B2:B4`).
  - **Add** constraints: a cell (or range), a relation (`<=`, `=`, `>=`, `int` (integer), `bin` (0 or 1), `dif` (all different, 1‥n)) and a value (a number, a cell or a range of the same size).
  - Choose **Make unconstrained variables non-negative**, the **method** (Automatic, Simplex LP, GRG nonlinear, Evolutionary), the precision, iterations, maximum time, integer optimality, **Use multistart** and the random seed. Automatic checks whether the model is linear and then uses Simplex LP.
  - **Evolutionary** is for models that are not smooth (IF, ABS, lookups …). Set the **population size**, the **mutation rate**, the **random seed**, the maximum time and **Stop without improvement** (seconds). The same seed gives the same answer. Variables without bounds are searched around their start value, so give them upper and lower limits.
  - **Solve** shows the **Solver Results**: keep the solution or restore the original values, and tick the **Answer**, **Sensitivity** and **Limits** reports to get report sheets after the sheet.
  - The model is saved with the sheet (`.xlsx` and `.json`); Solver models in `.xlsx` files from other spreadsheet programs are read too.
- **Data analysis** (**Data → Data Analysis**): choose the input range, **Labels in the first row**, and the output (a **New sheet**, or an **Output range** starting at a cell).
  - **Descriptive Statistics**: mean, standard error, median, mode, standard deviation, variance, kurtosis, skewness, range, minimum, maximum, sum, count, k-th largest and smallest, confidence level.
  - **Histogram**: frequencies per bin (automatic bins when the bin range is empty), **Pareto** (sorted), **Cumulative percentage**, **Chart output**.
  - **Correlation**, **Covariance**: the matrix between the columns (or rows).
  - **Regression**: Y and X input ranges (several X columns). Multiple R, R Square, standard error, the ANOVA table, coefficients with standard errors, t, p-values and confidence intervals, **Residuals**, **Standardized residuals** and **Line fit plots**.
  - **t-Test** (paired, equal variances, unequal variances), **z-Test** (known variances), **F-Test**.
  - **ANOVA**: single factor, two-factor without replication, two-factor with replication (rows per sample).
  - **Moving Average** (interval, standard errors, chart), **Exponential Smoothing** (damping factor, standard errors, chart).
  - **Random Number Generation**: uniform, normal, Bernoulli, binomial, Poisson, patterned and discrete (a value and probability range). With a random seed the same numbers come again.
  - **Sampling** (periodic or random), **Rank and Percentile**, **Fourier Analysis** (2, 4, 8, … 4096 numbers or complex numbers; inverse).
- **Flash Fill** (Ctrl+E, **Data → Fill → Flash Fill**): type the result you want for one or two rows in the column next to your data, then press Ctrl+E there to fill the rest. It learns splitting and joining names, parts of e-mail addresses, parts of dates and numbers, case changes and initials. After you type an example, the status bar says when Flash Fill can help.
- **Fill Series…** (**Data**): direction (rows, columns), type (linear, growth, date, AutoFill), date unit (day, weekday, month, year), step value, stop value and **Trend** (a line or an exponential fitted through the first values).
- **Custom Lists…** (**Data**): one list per line, items separated by commas. Autofill continues them (`Low` → `Medium`, `High`), and **Custom sort** offers them as orders.
- **Advanced Filter…** (**Data**): a list range and a criteria range (its first row repeats list headers; conditions in one row must all hold (AND), rows are alternatives (OR)). Under an empty header you can write a formula condition such as `=C2>AVERAGE($C$2:$C$20)`, written for the first data row. **Filter the list in place** hides the other rows (**Show all rows** brings them back); **Copy to another location** writes the matching rows at **Copy to** (only the columns whose headers you put in its first row, if any). **Unique records only** drops duplicates.
- **Consolidate…** (**Data**): combines source ranges (one per line, on any sheet) with sum, count, average, max, min, product, count numbers, standard deviation or variance, by position or, with **Labels in the top row** and **Labels in the left column**, by matching labels. **Create links to the source data** writes formulas that point at the sources instead of values, so the result follows them.

### View

**Freeze panes** (above and left of the selected cell), **Freeze top row**, **Freeze first column**, **Unfreeze panes**, **Gridlines**, zoom (Ctrl+wheel). Cells with a comment (**Insert → Comment**) show a red triangle in the top-right corner; hover to read it. **Hyperlink** (Ctrl+K) adds a link.

- **View → Show**: gridlines, headings, zeros, the formula bar, formulas, and the **R1C1 reference style** (`=R[-1]C`).
- **View → Show → Focus cell** tints the row and column of the active cell so it is easy to find; the setting stays for the next time.
- **View → Show → Right-to-left sheet** puts column A at the right edge and the columns run to the left, in print too. It is saved with the file.
- **Named views…** saves zoom, frozen panes, hidden rows and columns, filters and print settings under a name and brings them back.
- **Zoom to selection** fills the window with the selection. **Format → Sheet → Sheet background picture** shows on the screen only; it is not printed.
- With frozen panes, objects move with the part their cells are in.

#### Sparkline options

With a sparkline cell selected, the **Analysis** tab sets the line weight, a color for each kind of point, the axis and its color, the smallest and largest value of the vertical axis (each on its own, the same for all, or your own), a date axis, empty cells (gap, zero, connected), data in hidden rows and columns, and drawing from right to left.

### Formula auditing

In **Formulas → Formula auditing**. The same commands are also on the cell's right-click menu.

- **Trace precedents**, **Trace dependents**: blue arrows come from the cells the selected formula uses (or go to the formulas that use the cell). Ranges get a border, and an arrow from an error is red. Click again to go one level further. Cells on other sheets show as a sheet icon: click it for a list of those cells and pick one to go there. **Remove arrows** clears them.
- **Trace error**: on a cell that shows an error (#DIV/0!, #REF!, #N/A …), red arrows go back through the cells the error comes from to where it starts. It is in the **Formulas** menu and the error cell's right-click menu.
- **Show formulas** (Ctrl+`): cells show their formulas instead of their results. Press again to go back.
- **Evaluate formula…**: the part of the formula that is worked out next is underlined. Each **Evaluate** replaces it with its value. When the underlined part is a cell with a formula, **Step in** shows that formula and **Step out** comes back. At the end, **Restart** shows it again.
- **Error checking…**: finds error values, formulas unlike the ones around them, formulas that leave out adjacent numbers, numbers stored as text and unlocked formula cells, one at a time (**Previous**, **Next**, **Ignore error**, **Edit in formula bar**). Such cells show a green triangle in the top-left corner, turned on and off with **Mark errors in cells**. Ignored errors are saved in the file.
- **Watch window**: a floating window with the sheet, name, cell, value and formula of the cells you watch, updated after every change. **Add watch** adds the active cell or range; double-click a line to go to the cell.
- **Go to special…** (also in **Edit**): selects blanks, constants, formulas (numbers, text, logicals, errors), errors, notes, the current region, the last cell, visible cells only, conditional formats, data validation, precedents and dependents (**All levels**). With a range selected, it looks only inside it.

### Page layout and printing

In **Format → Page layout**. The print window cuts the pages as set here, and all of it is saved in `.xlsx`, `.ods`, `.xls` and `.json`.

- **Set print area**, **Add to print area** (separate areas print on separate pages), **Clear print area**.
- **Print titles…**: rows (e.g. `$1:$2`) and columns (e.g. `$A:$A`) repeated on every page.
- **Page setup…**:
  - **Page**: orientation (portrait, landscape), paper (A4, A3, A5, B4, B5, Letter, Legal, Tabloid), scaling (10–400 % of normal size, or fit to pages wide × tall), first page number.
  - **Margins**: top, bottom, left, right, header, footer (cm), center horizontally and vertically.
  - **Sheet**: print area, rows and columns to repeat, gridlines, row and column headings, black and white, draft, page order (down then over, over then down).
- **Header/Footer…**: the header and the footer each have a left, center and right section. Buttons insert the page number (`&P`), number of pages (`&N`), date (`&D`), time (`&T`), file name (`&F`) and sheet name (`&A`). With **Different first page** and **Different odd and even pages**, those headers and footers are typed separately.
- **Landscape**: switches the orientation at once.
- **Insert page break** (above and left of the selected cell), **Remove page break**, **Reset all page breaks**.
- Three views, chosen in **View**:
  - **Normal**.
  - **Page break preview**: what does not print is grey, and each page shows a large page number. Automatic breaks are blue dashed lines, breaks you put in are solid. Drag a line to move it (it becomes a manual break), or out of the printed area to remove it.
  - **Page layout**: the printed pages with rulers and margins. Click a header or footer section to type in it.

- In **Page setup… → Sheet**, **Notes** prints the notes at the end of the sheet or beside their cells, and **Cell errors as** prints errors as shown, blank, `--` or `#N/A`. Conditional formats, sparklines, letters with their own format, patterns and pictures in cells print as on the screen. **File → Print the selection…** prints only the selected cells, **Print the whole workbook…** every sheet that is not hidden.
- **Picture** (`&G`) in **Header/Footer…** puts a picture such as a logo into a section and sets its height. Codes set the look of the text: `&B` bold, `&I` italic, `&U` underline, `&14` size, `&"Font,Bold"` font, `&KFF0000` color.

### Windows

In **View**.

- **Split**: splits the window into two or four panes above and left of the active cell. The panes scroll on their own; drag a split bar to move it, or to the edge to remove it. Click again to remove the split. Unfreeze panes first if they are frozen.
- **New window**: opens the same workbook again in a new tab (`name:2`). A change in one shows at once in the other, so the two tabs can show different sheets or places.
- **View → Window**: puts open documents (tabs) together in the window. **Arrange all** → **Tiled**, **One above the other**, **Side by side** or **Cascade** shows every document that is not hidden in a pane with a title strip; a press on a pane brings its document to the front, and the same item again shows one. On the desktop the program's other windows are placed on the screen the same way.
- **View side by side**: the current document and another one (or, on the desktop, another window) left and right. Drag the line between them to change their sizes; **Reset window position** makes the two equal again with the document in front on the left. With **Synchronous scrolling** on, scrolling one moves the other by as much (sheets by rows and columns, slides by their number, documents and PDF files by their place).
- **Hide window** takes the document in front out of the tabs and panes without closing it; **Unhide window…** shows it again. **Switch windows** lists the open windows and brings the one you pick to the front. These items are in **View → Window** of documents, presentations and PDF files too.

### Cell styles and themes

- **Format → Cell styles → Cell styles…** opens the gallery: Normal; Good, Bad and Neutral; Calculation, Check Cell, Explanatory Text, Input, Linked Cell, Note, Output and Warning Text; Heading 1–4, Title and Total; the accent styles (20 %, 40 %, 60 % and the full accent colour for Accent 1–6); and the number styles Comma, Comma [0], Currency, Currency [0] and Percent. Click one and **OK** to apply it to the selection. A cell remembers its style.
- **New cell style…** makes a named style from the active cell's look. Tick what the style includes (number format, alignment, font, border, fill, protection). It appears under **Custom**.
- **Modify cell style…** takes the active cell's look into a style (or renames a custom style); every cell with that style changes with it. A changed built-in style is marked *modified*.
- **Delete cell style…** removes a custom style (its cells go back to Normal) or resets a changed built-in style.
- **Format → Themes → Themes…** picks a document theme: twelve colours (two text, two background, six accents, two hyperlink colours) and a heading and a body font. **Theme colors…** and **Theme fonts…** edit them.
- The text colour and fill colour menus have a **Theme colors** submenu: each accent in five lighter and darker shades. A colour picked there follows the theme, so changing the theme recolours those cells and the themed cell styles.
- **Eyedropper** in the colour menus (text, fill, line and the swatches of the dialogs) picks a colour from anywhere on the screen.
- Saved in `.xlsx` (the cell styles and the theme part), in `.ods` (named cell styles) and in `.json`.

### Form controls

**Insert → Form controls**: check box, option button, drop-down list, list box, spin button, scroll bar and button.

- A new control sits next to the selection and is linked to a cell two columns to the right. For a drop-down list or a list box, select the list's range first: it becomes the input range.
- The controls work in the sheet: ticking a check box writes TRUE or FALSE in the linked cell, an option button writes its number in its group (1, 2, …), a list writes the number of the picked item, and the spin button and scroll bar write their value. Formulas can use the linked cell.
- To select a control without using it, Ctrl+click it or click its edge; then drag it to move or resize it. **Format control…** (also on its right-click menu and in the Object panel) sets the caption, cell link, input range, drop-down lines, group, minimum, maximum, step, page change, direction and alternative text. A button also has a **Macro** field; the name is kept with the file so the macro tools can run it.
- Saved in `.xlsx` and `.xls` as the classic form controls, and in `.ods` and `.json` for this program. The macros of buttons and shapes are saved along.

### Developer tools

**Tools → Developer** gathers the tools for building workbooks that act.

- **Controls with properties**: command button, text box, list box, combo box, check box, option button, toggle button, spin button, scroll bar, label and image. A new one is named after its kind (`CommandButton1`, `TextBox1`, …) and **Design mode** turns on: in design mode a press selects a control, drags move and resize it, and nothing runs. Turn design mode off to use the controls.
- **Control properties…** (also on the control's right-click menu) is the property grid: name, caption, linked cell, list fill range, value, minimum, maximum, small and large change, group name of option buttons, several lines of a text box, enabled, visible, back and text colour, font, size, bold, italic, picture and alternative text.
- **Events**: when a control is used, the workbook's VBA procedure named after it runs — `CommandButton1_Click`, `TextBox1_Change`, `CheckBox1_Click`, `SpinButton1_SpinUp`, `ScrollBar1_Scroll` … It may be in any module, the sheet's own module too. A button with no such procedure runs the macro assigned to it. The macros must be allowed (the message bar).
- **Form controls** has the classic ones too, with **Label** and **Group box**.
- **XML**: **Add an XML map…** reads a schema (`.xsd`) or a sample data file (`.xml`) and opens **XML source…**: the elements as a tree, each with the cell it goes to (the button beside a field puts in the active cell). An element inside a repeating one is a list: its cell becomes the heading and the records go into the rows below. **Import XML data…** fills the mapped cells from a data file (one undo step; a shorter file empties the rows a longer one filled), **Export XML data…** writes the mapped cells as a data file of the schema, **Delete an XML map…** removes a map (the cells keep their values). Maps are saved in `.xlsx`, `.ods`, `.xls` and `.json`.
- **Add-ins…** lists your add-ins: files with macros (`.xlam`, `.xlsm`, `.xlsb`) or exported modules (`.bas`). The public `Function` procedures of the add-ins that are ticked can be used in the cells of every workbook, like the built-in functions. Add-ins belong to you, not to a workbook.
- **Use relative references**: while it is ticked, the macro recorder writes cells relative to the active cell — the moves of the active cell, then `sheet.setValue(await sheet.offset(0, 0), …)` — so the macro does the same from wherever it is started.

### Shapes, decorative text and drawing

Draw on a sheet from **Insert → Shapes and drawing** or the shape button of the toolbar. There are the 187 shapes of the presentation editor, text boxes, lines, arrows, diagrams, icons, equations and decorative text.

- Choose a shape and drag on the sheet. Double-click a shape to type in it. With a shape selected, Bold, the text size, the text color, the fill color and the alignment buttons act on the shape, not on the cell.
- **Connector…** joins two shapes. Near a shape its points appear and the line sticks to them; when the shape moves, the line follows.
- Under **Format** there are **Shape format** (fill, outline, shadow, change shape), **Arrange** (order, group, rotate, flip, lock) and **Align objects** (align and distribute). The **Object** tab on the right sets the size and position in numbers.
- With **Select objects** on, a frame drawn over the cells selects everything in it. With **Snap to cells** on, moving and sizing stop at the edges of cells.
- **Placement** says whether an object moves and sizes when rows and columns are added or resized, only moves, or stays.
- **Link text to a cell…** (for example `A1`) makes the shape show that cell's content and follow it.
- **Draw with a pen** writes over the cells with a pen, a highlighter and an eraser. The mouse, a finger and a pen all work; a pen's pressure sets the width.
- **Insert → Draw** gathers the tools that go with the pen; the pen bar has them too.
  - **Pencil** writes a grainy pencil line; it stays a pencil line when saved.
  - **Lasso select**: draw around strokes to take just those out and select them. Drawing ends, so they can be moved or deleted at once.
  - **Action pen**: scratch over strokes, an object or words to delete them, circle to select, draw a line through text to strike it out.
  - **Ink to shape**: while it is on, hand-drawn circles, rectangles, triangles, polygons, lines and arrows come out clean. In presentations and sheets they become real shapes.
  - **Ink to math** opens the equation window with a handwriting area. What you write is read into TeX (fractions, superscripts and subscripts, operators); **Insert** puts it in.
  - **Ink replay** draws the strokes again in the order they were written. The bar at the top pauses, starts again and closes with **Done**.
  - **Drawing ruler** lays a ruler on the page: drag it to move it, turn it with the mouse wheel (Shift: 15°) or its knob; its angle shows on it. A line drawn along its edge comes out straight.
- **Handwriting to text** turns the chosen handwriting, or all on the sheet, into text boxes in its place (Korean, English, digits). **To text** on the pen bar does the same.
- With a picture selected there are **Crop**, **Crop to shape…** and **Brightness, contrast, transparency…**. An outline gives it a border.
- **Picture in a cell…** puts a picture inside a cell: it is sorted and resized with the cell. **Move picture into/out of the cell** changes a floating picture into one in a cell and back.
- **Insert → File object** puts any file on the sheet. Double-click it, or choose **Open object**, to open it in a new tab (a file this program cannot open goes to the save window); **Save object as a file…** takes it out again. The file is kept inside `.xlsx`, `.xlsb`, `.xls` and `.ods` files, and macros put one in with `Shapes.AddOLEObject`.
- Find and Replace also look in shapes. Objects are printed and exported to PDF; turn **Print** off in the Object tab to leave one out.
- They are saved in `.xlsx`, `.ods`, `.xls` and `.json`. Other programs show a diagram as a group of shapes and ink as shapes, and a picture in a cell of an `.xls` file as a picture over the cell. Objects move along when you insert or delete only some cells under them.

### Comments and notes

- **Notes** (**Insert → Comment**) stay as before: a red corner and a yellow tip.
- **Review → New comment…** (Ctrl+Alt+M) starts a threaded comment with your name (from Settings) and the time. A purple mark shows on the cell, and hovering shows the conversation.
- **Reply to comment…**, **Edit comment…**, **Resolve comment** (again to reopen) and **Delete comment** work on the comment of the active cell.
- **Show comments** opens the **Review** panel on the right: every comment of the sheet with its replies, and buttons to go to the cell, reply, resolve, edit and delete (also a single reply).
- **Convert notes to comments** turns every note of the sheet into a threaded comment.
- Saved in `.xlsx` as threaded comments with a person list (programs that only read notes see a note with the text) and in `.json`.

### Tracking changes

- With **Review → Track changes** on, the program notes who changed which cell when, from what to what, and which rows, columns and sheets came or went, which cells got another format, and which macros changed. Changed cells get a border; hover over one to read its changes.
- **Review → List of changes** shows all of them in order. **Accept** or **reject** them one by one or all together. Rejecting brings the old value back.
- Rejecting a format change brings the old look back; rejecting a deleted sheet brings back the sheet and the formulas that used it. Changes of macros are only noted. A sheet of more than 500,000 cells cannot come back. Column widths, row heights, merged cells and conditional formats are not noted.
- `.ods`, `.xlsx` and `.xls` keep them in the change history each format has, and the history other programs leave in a shared workbook (moved cells, notes and names too) is read and shown in the list. What a format has no place for, such as the contents of a deleted sheet, macros, or formatting in `.xls`, and the changes of an `.xlsx` with tables or threaded comments, comes back only in this program.

### Linked pictures

- **Insert → Pictures and camera → Linked picture** puts a live picture of the selected range on the sheet. It shows the cells as they are now and redraws whenever they change. Change the **Source range** in the Object panel.
- **Insert → Pictures and camera → Paste as linked picture** does the same with the range you copied, at the active cell.
- Saved in `.xlsx`, `.xls` and `.ods` as a picture of the range, which other programs show; this program opens it as a linked picture again. `.json` keeps it as a linked picture too.

### Getting data

In **Data → Get data**.

- **From text/CSV…**: pick a file, then set the encoding (or let it detect), delimited (tab, comma, semicolon, space, another character; consecutive delimiters as one; the text qualifier) or fixed width (column breaks such as `10, 25`), the first row, and the type of each column (general, text, three date orders, or skip). The preview follows each change.
- **From workbook…**: pick a workbook (`.xlsx`, `.xls`, `.ods`, `.csv`, `.json`), a sheet and a range or name. **Keep linked** keeps the source so it can be refreshed.
- **From web…**: type the address and **Load**, then pick one of the page's tables. The desktop app loads any page; in the browser, only pages that allow other sites to read them.
- **Refresh** reloads the query under the active cell, **Refresh all** every query. The desktop app reads the files again from where they were; the browser asks you to pick them again. **Queries and connections** lists them in the Review panel, where each can be refreshed or removed.
- The queries are kept with their settings: in `.xlsx` as data connections (those over several files as query formulas). Queries of other programs that simply take a file or a web page can be refreshed; other formulas are kept as they are. They are kept in `.ods` and `.json` for this program.

### Accessibility, inspection and properties

- **Review → Check accessibility** lists, in the Review panel: pictures, charts, controls and linked pictures without alternative text, merged cells, default sheet names (`Sheet1`), text whose colour is hard to read on its fill, tables without a header row and blank rows used for spacing. Each line says how to fix it; click it to go there. **Alternative text…** sets the text of the selected object.
- **Review → Inspect workbook…** counts comments and notes, hidden rows and columns, hidden sheets, document properties, hidden names, external links and data, form controls and personal information (authors). Tick what to remove and press **Remove checked**; undo brings it back.
- **Review → Document properties…** edits the title, author, subject, keywords, comments, category, status, company and manager, saved in `.xlsx` and `.json`.

## Presentations

![The presentation editor: slide thumbnails on the left, a selected shape, the Format tab on the right](images/en/slide.png)

Start from **New presentation** or a tile of the **Presentation templates** card. Opening a PPTX, PPT or ODP file opens this editor too.

### The window

- Left panel, **Structure** (the tab it opens on): the sections and slides, and the text and objects on each slide; click one to go to its slide and select it. **Slides**: thumbnails. Drag them to reorder; right-click for new slide, duplicate, delete and hide. **Tools**: everything you put on a slide: text boxes and lines, connectors (straight, elbow and curved, with arrows), every shape, ink, pictures and objects, media, links and zoom, comments and slide parts, and new slides. Pick a shape or connector, then drag on the slide; hold Ctrl to draw several. The picked tool stays lit until it is used or clicked again, and the search box at the top finds tools and shapes. The insert tools are in this tab and the **Insert** menu instead of the toolbar.
- Center: the slide. Speaker notes go in **Notes** in the bottom panel (**View → Speaker notes**).
- Right panel: **Format** (size and position, fill, outline, effects, text), **Slide** (background, layout, theme, show settings), **Transition**, **Animation**, **Comments** and **Objects** (everything on this slide: change the order and the names, hide with the eye button).

### Slides

- **New slide** (Ctrl+M) adds a slide with the same layout after the current one. **Insert → New slides → New slide with layout** offers nine layouts: Title slide, Title and content, Section header, Two content, Comparison, Title only, Blank, Content with caption, Picture with caption.
- **Duplicate slide**, **Delete slide**, **Hide slide** (skipped in the show), **Move slide up** and **down**.
- **Slides from outline…**: write one slide title per line; lines indented with Tab become that slide's bullet points. The current slides are all replaced.
- Click a placeholder ("Click to add title") and type.
- Ctrl- or Shift+click thumbnails to pick several slides, then move, duplicate or delete them together. **Edit → Copy slides** and **Paste slides** also carry them to another presentation.

### Objects

- **Insert**: Text box, Draw text box, Shape (187 shapes: lines, rectangles, basic shapes, arrows, equation shapes, flowchart, stars, callouts, action buttons …), Line, Arrow, Picture, Table, Chart, Hyperlink, Symbol, Slide number, Date.
- Click an object to show its handles. While dragging, guides appear at the other objects' edges and the slide's center. The round handle on top rotates; the arrow keys nudge. Drag over empty space or Shift+click to select several.
- Text: double-click to edit. Bold, italic, underline, strikethrough, superscript and subscript, Larger text (Ctrl+]) and Smaller text (Ctrl+[), text color, highlight, alignment (Ctrl+L/E/R/J), bulleted and numbered lists, indent, line spacing, Align text (top, middle, bottom), Vertical text.
- **Connector…** joins two shapes with a straight, elbow or curved line. When a shape moves, the line follows.
- **Draw with a pen** writes on the slide with a pen, a highlighter and an eraser (mouse, finger or pen). **Handwriting to text** (also **To text** on the pen bar) turns the chosen handwriting, or all on the slide, into text boxes in its place.
- **Insert → Lines and ink → Draw** gathers the tools that go with the pen; the pen bar has them too.
  - **Pencil** writes a grainy pencil line; it stays a pencil line when saved.
  - **Lasso select**: draw around strokes to take just those out and select them. Drawing ends, so they can be moved or deleted at once.
  - **Action pen**: scratch over strokes, an object or words to delete them, circle to select, draw a line through text to strike it out.
  - **Ink to shape**: while it is on, hand-drawn circles, rectangles, triangles, polygons, lines and arrows come out clean. In presentations and sheets they become real shapes.
  - **Ink to math** opens the equation window with a handwriting area. What you write is read into TeX (fractions, superscripts and subscripts, operators); **Insert** puts it in.
  - **Ink replay** draws the strokes again in the order they were written. The bar at the top pauses, starts again and closes with **Done**.
  - **Drawing ruler** lays a ruler on the page: drag it to move it, turn it with the mouse wheel (Shift: 15°) or its knob; its angle shows on it. A line drawn along its edge comes out straight.
- **Decorative text…** inserts styled lettering as an object; **Format → Font → Text effects…** gives the selected text an outline, a shadow and a glow.
- **Format → Picture**: **Crop** (drag the handles, drag the picture to choose what shows), **Crop to shape…**, **Brightness, contrast, transparency…**.
- **Alt text…** describes an object for someone who cannot see it.
- **Format → Shape format**: Shape fill, Shape outline, Outline weight, Shadow, Change shape.
- **Fill options…**: a solid color, gradients with several colors (place, transparency and direction; linear or radial), a picture, 48 patterns and 14 textures. Table cells and slide backgrounds have the same choices.
- **Shape effects**: shadow, reflection, glow, soft edges, bevel and 3-D rotation. The **Effects** section of the right panel sets the details; a reflection has a size, transparency, distance and blur.
- **Format → Picture**: **Recolor** (grayscale, sepia, black and white, theme colors), **Set transparent color**, **Remove background…** (finds the background by the colors at the edge; where it is wrong, paint with the **Keep** or **Remove** brush and the boundary is found anew) and **Compress pictures…**.
- **Format → Font → Font…**: the kind and color of the underline, double strikethrough, all caps, small caps, spacing. There are also **Format painter**, **Clear formatting**, **Change case** and **Replace fonts…** for all slides.
- **Format → Paragraph → Paragraph…**: indents, space before and after, line spacing (a multiple or exact), distributed text, tabs. **Bullet and number options…** sets the character, picture, size, color and first number. The **Vertical text** menu has 90° and 270° turns and stacked text.
- **Format → Arrange**: Bring to front (Ctrl+Shift+]), Bring forward, Send backward, Send to back (Ctrl+Shift+[), Group and Ungroup, rotate by 90°, flip, Lock. **Format → Align**: left, center, right, top, middle, bottom; Distribute horizontally and vertically.
- **Duplicate** (Ctrl+D), **Delete** (Delete).
- In a table, click a cell to type, and drag to pick several cells. Right-click, or **Format → Table**: insert and delete rows and columns, **Merge cells**, **Split cell…**, cell fill, borders (diagonal ones too), vertical alignment, even rows and columns. Drag the line between cells to resize them.
- Double-click a chart to change its kind and data. **Format → Chart** and the right panel set the kind, the colors, a quick layout, axis titles, minimum and maximum, gridlines, data labels and trendlines, and switch rows and columns.

### Design

- **Theme**: 20 themes, light and dark, change colors, fonts and background together.
- **Theme variants** makes the current theme light, tinted, dark or deep.
- **Theme colors…** and **Theme fonts…** set your own. Everything that uses a theme color follows. **Save current theme…** writes a `.thmx` file; **Browse for themes…** takes the theme of a theme file or of another presentation.
- **Format background…**: Solid, Gradient, Picture, Pattern or Texture, for this slide or all slides.
- **Slide size**: Widescreen (16:9), Standard (4:3), Wide (16:10), Letter, Ledger, A3, A4, B4, B5, 35 mm, Banner, Square, Portrait screen, Custom. Choose landscape or portrait, and whether the content should **Ensure fit**, **Maximize** or stay as it is.
- **Layout** changes the current slide's layout; **Reset slide** puts its placeholders back where the layout has them.

### Transitions and animations

![The Transition tab of the right panel](images/en/slide-transition.png)

- **Transition** tab: about 50 transitions in three groups, subtle, exciting and dynamic content (Fade, Push, Wipe, Curtains, Origami, Honeycomb, Vortex, Morph …). Under **Timing** set the direction, duration, sound, **On mouse click** and **Advance after**. **Apply to all slides** and **Preview** are there too.
- **Animation** tab: select an object and add an effect. There are 51 effects each for entrance and exit, 30 for emphasis and 48 motion paths. Set the effect's options (direction, amount), duration, delay, repeat, rewind, smooth start and end, a sound, and a color or hiding after the animation.
- An animation starts on click, with or after the previous one. **Starts when** can also name an object to click or a bookmark of a sound or video. Text can come all at once, by paragraph, word or letter; a chart by series or category. Select some paragraphs while typing and add an effect: it goes to those paragraphs only (**On paragraph** changes them). With text that comes by paragraph, **Comes together** shows deeper paragraphs with the one above.
- A click on a file you put on a slide asks in the show whether to open or save it. Nothing starts without asking.
- **Animation painter**: select an object with an animation, press it and click another object to give it the same animation. Hold Ctrl to click several; Esc ends it.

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
| G | See all slides and pick one |
| F1 or ? | Show the keys of the show |

Moving the mouse briefly shows ‹ › ✕ buttons and the slide number at the bottom. After the last slide the show says "End of slide show. Click to exit."

#### Tools in the show

Choose them with the buttons of the bar at the bottom or with keys.

| Tool | Key | What it does |
|---|---|---|
| Arrow pointer | Ctrl+A | The usual pointer again |
| Laser pointer | Ctrl+L | Points with a red dot |
| Pen, Highlighter | Ctrl+P, Ctrl+I | Write on the slide, in a color you choose |
| Eraser | Ctrl+E | Removes the strokes it touches. **E** removes all ink on this slide |
| Hide the pointer | Ctrl+H | Hides it. With Ctrl+U it only hides when it rests |
| Zoom into a part | Z, + / − | Click the part to see it twice as large. Drag to move about; Z or Esc goes back |
| Captions | C | Changes or turns off the captions of video and audio |

- Touch: tap to go on, swipe to change slides, spread two fingers to zoom. A pen writes as soon as it touches.
- If there is ink, the show asks at the end whether to keep it on the slides. Kept ink becomes objects you can edit or delete.

The print window prints one slide a page, or slides with their notes.

### Diagrams

- **Insert → Diagram** opens a gallery of more than 100 layouts in eight groups, each with a small preview: List, Process, Cycle, Hierarchy, Relationship, Matrix, Pyramid and Picture (bending process, alternating flow, funnel, gears, segmented cycle, radial Venn, hexagon cluster, table hierarchy, cycle matrix, segmented pyramid and many more). Pick one, its colors and its style. The diagram goes in with sample items.
- Double-click a diagram, or **Format → Diagram → Diagram text pane**, to edit its items as text: one line per item. **Tab** moves a line one level down, **Shift+Tab** one level up.
- Click an item in the diagram, then **Add node**, **Delete node**, **Promote node** or **Demote node**. **Diagram layout** and **Diagram colors and style** lay it out again; the right panel has the same choices. Resizing a diagram lays it out in the new box.
- **Picture** layouts show a picture for every item. Click an item, then **Format → Diagram → Picture for this item…**. An item without a picture shows a light frame. Giving a picture to an item of a layout without pictures switches to a picture layout.
- Select several pictures on a slide and use **Picture layout…**: they become a picture diagram, with their alt texts as captions.
- Select a text box or placeholder and use **Convert text to diagram…**: every paragraph becomes an item, its indent level the item's level, and the diagram takes the text box's place.
- **Convert diagram to shapes** makes it an ordinary group of shapes, **Convert diagram to text** a text box with a bullet for each item, a level a step in. **Ungroup** takes a diagram apart into its shapes.
- A diagram is saved as a real diagram in PPTX (with its items' pictures) and as a group of shapes in ODP and PPT; this program reads all three back as the diagram.

### The slide master, sections and comments

- **Design → Slide master view** edits the drawing behind every slide (a logo, a band, a footer) and how titles and text look. The left panel lists the master and its layouts. **Design → Master tools** makes, duplicates, renames and deletes layouts and masters; **Insert placeholder** adds a place to a layout. Close it with the same command or the status bar. **Hide master graphics** leaves the drawing off the current slide.
- **View → Notes master…** and **Handout master…** set the header, footer, date, page number and background of printed notes and handouts. **Notes page** shows the notes as a sheet of paper.
- **Slides → Sections**: **Add section** starts a section at the current slide. Rename, remove one or all, delete a section with its slides, move it up or down, fold and unfold. The section names show in the thumbnails and the slide sorter.
- **Review → New comment** puts a comment marker on the slide with your name (from Settings). In the **Comments** tab of the right panel you reply, edit and mark a comment as resolved. **Previous comment** and **Next comment** go through all slides; **Show comments** hides the markers.

### Media, links and zooms

- **Insert → Video and audio** inserts video and audio files, links a video from the web with **Online video…** (the show then needs an internet connection), and makes new ones with **Record sound…** and **Screen recording…**.
- The right panel sets how a clip plays: **Start automatically**, **Loop until stopped**, a **Poster frame**, volume, fade in and out, play across slides, hide while not playing, rewind after playing, play full screen. **Bookmarks** name a moment of the clip where animations can start.
- **Format → Video and audio → Trim…** sets where the clip starts and ends. The file is not cut, so you can take it back at any time.
- **Captions…**: write a caption track, or read one from a file (`.vtt`, `.srt`). There can be a track for each language; the show starts with the one in the language of the screen. They are saved in `.pptx` and `.odp`.
- **Hyperlink** (Ctrl+K) links to a web page, an e-mail address or a place in this presentation (next, previous, first, last, last slide viewed, a given slide, a custom show, end show). A shape can also have a screen tip, something to do when pointed at, and a sound when clicked. Ctrl+click follows a link while editing.
- **Action button** adds a button that goes to the next, previous, first or last slide, or ends the show.
- **Slide zoom** inserts a picture of another slide; in the show a click on it goes there. **Section zoom** shows a whole section and comes back. **Summary zoom** adds a first slide with a zoom to each section (or each slide). **Return to this slide** in the right panel changes what happens afterwards.
- **File object** puts any file on the slide. **Open object** (or a double-click) opens it in a new tab; **Save object as a file…** takes it out again.

### More objects

- **Equation**: type LaTeX (presets help); a preview shows the result. Double-click an equation to change it.
- **Icons**: about fifty pictures, drawn in the theme's accent color.
- **Table style…** shows 2 plain styles and 72 themed, light, medium and dark styles in the colours of the current theme. The buttons at the top filter the families; the header row, total row, first and last column and banded rows and columns switch on and off. Saved as `.pptx`, `.odp` or `.ppt` the table looks the same.
- **Draw table** (**Insert** and **Format → Table**): drag on an empty place for a table of that size, or across a table, down or sideways, to split its cells there. The **Table eraser** joins the two cells on each side of a line it crosses. Esc or **Done** ends it.
- **Table style** and **Edit chart data** (a data sheet with series and categories) for the selected table or chart.
- **Photo album**: choose pictures; you get a title slide and one, two or four pictures per slide, with captions.
- **Reuse slides**: pick slides of another presentation to insert after the current one, with or without their look.
- **Header and footer**: the date (today or fixed), a footer text and the slide number, on all slides or this one, not on the title slide if you wish.
- **Date and time…**: thirteen forms. With **Update automatically** the date and time are those of the moment the file is shown.

### Views, grid and guides

- **View → Normal view**, **Slide sorter** (every slide as a picture; drag to reorder, Delete removes, Enter or double-click opens one) and **Outline view** (type titles and text; Tab and Shift+Tab change the level).
- **Gridlines** shows a grid; **Guides** shows the drawing guides and **Add guide** adds a horizontal or vertical one. Objects snap to the grid and guides. Drag a guide off the slide to remove it.
- **Ruler**, **Smart guides** (the lines that appear while dragging) and **Grid and snapping…** (spacing, snapping). The **Color / grayscale** menu shows the slides in grayscale or black and white.

### Motion paths, the animation pane and the show

- **Slides → Motion path** moves the selected object along lines, arcs, shapes and curves in the show. **Draw own path** lets you draw one on the slide; drag its points to change it.
- **Animation pane** lists every animation of the slide in order, with bars for the time: change when it starts, its delay and duration, and move it earlier or later.
- **Presenter view** (Alt+F5): the slide, with the next slide, your notes (in the size you like), a timer that can wait, and the time of day beside it. The **Audience window** button opens a window with only the slide; with two screens it fills the other one.
- **Rehearse timings** times each slide while you rehearse and asks whether to keep the times; they become each slide's **Advance after**.
- **Record slide show…** records your voice (and the camera, if you like) and the time of each slide, and puts them on the slides. **Clear timings and narration…** takes them off.
- **Custom shows…** gathers chosen slides in an order of their own. Make several and start them by name.
- **Set up slide show**: for a speaker, in a window, or a kiosk that runs by itself; which slides or custom show; looping; without narration or animation; whether to use the timings; the colors of pen and laser.
- **View → Reading view** plays the show from the current slide in the window, not full screen; Esc goes back.

- **Print handouts** prints 1, 2, 3, 4, 6 or 9 slides a page (with lines for notes at 3 a page). **Print settings…** chooses slides, notes, handouts or the outline, the range, the order, colors, frames and hidden slides.
- **Review → Check spelling while typing** and **Spelling…** work as in documents (see [Spelling](#spelling)); find and replace also covers diagrams and notes.
- **Save as** also offers **Presentation 97-2003 (.ppt)**; a PPT file you open is saved as PPT again. Other programs open its tables and charts as tables and chart objects. From a file of version 95 texts, colors, boxes, lines, pictures and notes are read (other shapes show as boxes); older files cannot be opened.

### Exporting a presentation

The export commands are in the **Slides** menu.

- **Export slides as pictures**: PNG, JPEG or WebP. Choose the width and the slides (all, this one, numbers). Several pictures are saved in one ZIP file.
- **Export as video**: MP4 or WebM. Choose the size (854 to 3840 pixels), the frames per second and the seconds for each slide. Transitions, animations, narration, video and sound are in it.
- **Export as a moving picture (GIF)…**: a moving picture without sound.
- **Save the outline as rich text…**: the titles and text as `.rtf`.
- **Handouts to the word processor…**: opens a new document with the slides as pictures beside their notes (or empty lines), or with the outline.
- **Package for another computer…**: the presentation, and a show that needs only a browser, in one ZIP file.

### Reviewing and properties

- **Review → Check accessibility** lists slides without a title, pictures without alternative text, video without captions, tables without a header row and text that is hard to tell from its background, in the **Accessibility** tab of the bottom panel. Click a line to go there; a button repairs it.
- **Review → Inspect document…** finds and removes comments, notes, hidden slides, objects outside the slide, hidden objects, properties and personal information, and ink.
- **Review → Compare and merge…**: choose a file with another version, see the changed slides side by side and pick what to take over. Under a changed slide each object lists its text, place and size, look, animation and content, so you can take only some of them.
- **Review → Presentation properties…**: title, author, company, manager, category, status and **Custom properties**, with the number of slides and words.

## PDF

![The PDF editor: pages on the left, an annotated page, the selected annotation on the right](images/en/pdf.png)

Opening a PDF file opens the PDF editor. The engine draws each page as a picture; you select text and annotate on top of it.

### Viewing and moving around

- **View → Go to**: First page (Ctrl+Home), Previous page, Next page, Last page (Ctrl+End), **Go to page…** (Ctrl+G), **Previous view** (Alt+←) and **Next view** (Alt+→). The page box of the format bar takes a number or a page label (iv, A-3).
- **Fit width**, **Fit page**, zoom in and out. Ctrl+wheel zooms while the place under the mouse stays where it is.
- **View → Page layout**: **Single page**, **Continuous scroll**, **Two pages**, **Two pages, continuous** and **First page as a cover**.
- **Full-screen presentation** (F5) shows one page at a time; arrows and Space move on, Esc ends it. **Reading mode** shows the text as one flowing column whose letters and width you can change.
- **Split view** shows two places of the same document side by side. **Paper color**: white, sepia or dark paper; only the screen changes, not the file.
- **Read aloud** reads the selected text, or from the current page on; choose it again to stop.
- Left panel: **Structure** (the tab it opens on: bookmarks or the headings that were found, pages with their fields and annotations, attached files, layers), **Pages** (thumbnails), **Bookmarks** (the PDF's outline), **Annotations** (every annotation), **Form fields**, **Signatures** and **attached files and layers**. The bottom panel has **Search results** and **Differences** (after comparing).
- In the **Pages** panel, Ctrl- or Shift+click picks several pages (Ctrl+A picks all); drag them together to a place before or after another page, or press Delete to remove them.
- Right panel: **Properties** (title, author, subject, keywords, page size, whether it was encrypted), **Annotation** (the selected annotation's comment, color, opacity and author) and **Accessibility** (the tags and what the check found).
- Find (Ctrl+F) searches the PDF's text (match case, whole words, regular expressions); **Find next** (F3) and **Find previous** (Shift+F3) step through the matches.
- **Edit → Find and go to → Find in several PDFs…** searches all open PDFs or files you choose. The bottom panel lists the places file by file; click one to open that file there.

### Selecting and copying

- With **Select text**, drag to select. The selection may run over several pages, and the view scrolls when you drag to its edge. Double-click selects a word, triple-click a line, and Shift+click extends the selection. Copying (Ctrl+C) keeps line ends and spaces.
- The context menu of selected text starts with a strip of icons: copy, highlight, underline, strikethrough, redact and more. Choosing a tool such as **Highlight** while text is selected marks it at once.
- **Edit → Copy the table** copies the table where you clicked, in rows and columns, ready for a spreadsheet or a document. A table inside a cell stays inside that cell. **Copy an area as a picture** copies what is inside the box you drag.
- **Edit → Pictures** copies or saves the selected picture; **Save all pictures…** saves every picture of the document as a file. **Save sounds, films and 3D models…** lists what stands on the pages and saves the one you choose.

### Bookmarks

- **Edit → Bookmarks**: **Add a bookmark…** (Ctrl+Shift+D) makes one for the place you are looking at. You can change its name, color and style, point it somewhere else, move it up, down, in or out, and delete it.
- **Bookmarks from headings…** finds headings by the size of their letters and makes all bookmarks at once.

### Annotations

![The list of annotations in the left panel](images/en/pdf-annots.png)

Pick a tool on the format bar or in the **Annotate** menu and use it on the page.

| Tool | How to use it |
|---|---|
| Select text, Hand tool | Select text to copy; drag the page around |
| Highlight, Underline, Strikethrough, Squiggly underline | Drag over text to mark those lines |
| Insert text mark, Replace text mark | Click between letters, or drag over text, and write what should be there |
| Sticky note | A note icon where you click; hover to read it |
| Text box, Callout | Drag a box and type in it; a callout starts at the place it points to |
| Attach a file to the page | Puts a file where you click |
| Pen | Draw freely. **Annotate → Shapes → Handwriting to text** turns what was written into a text box: the strokes standing together with the chosen one, or all on the page |
| Rectangle, Ellipse, Line, Arrow | Drag to draw |
| Polygon, Connected lines, Cloud | Click each corner; double-click or Enter ends it |
| Stamp | Choose Approved, Rejected, Draft, Confidential, Final, Reviewed, Void or Urgent and stamp it; **My own stamp…** makes one of words or a picture |
| Measure a distance, Measure an area | Drag, or click the corners, to write the length or the area; **Set the drawing scale…** sets the scale of a plan |
| Link | Drag a box and choose a web address or a page |
| Redact | Marks what is to be removed (see **Redaction** below) |
| Eraser | Removes the annotation you click |

- **Tool color** and **Line width** are on the format bar.
- Click an annotation to select it, drag to move it, drag a corner to resize it, press Delete to remove it. Double-click it or choose **Edit annotation…** to change its comment, color, text size and author.
- **Reply…** answers an annotation, and **Set the status** marks it accepted, rejected, completed or cancelled. The left panel's **Annotations** tab finds annotations by text or author, filters by kind and status, and sorts by page, date, author or kind.
- **Annotate → All comments**: **Summarize the comments** (as a new document), **Export the comments…** and **Import comments…** (FDF, XFDF), **Flatten the comments…** and **Delete all comments…**. Both formats carry the picture of a picture stamp.
- Annotations are saved as standard PDF annotations, so other PDF programs show and edit them.

### Redaction

Redacting does more than cover things with a black box: it removes them from the file.

1. In **Annotate → Redaction**, mark what should go: **Redact** (drag a box), **Mark text for redaction**, **Redact whole pages…** or **Search and redact…** (a list of words, e-mail addresses, phone numbers, card numbers, resident registration numbers, dates). Places are only marked at this point, so you can check the list and take some out.
2. **Apply the redactions…** removes the letters, the covered part of pictures, the lines and the annotations in those places from the file. You can choose a text to write on them.
3. What no page shows, such as document information and attached files, is removed with **Tools → Security → Remove hidden information…**. It lists metadata, attached files, scripts, comments, hidden layers, invisible text and more, with how many were found.

### Pages

The **Pages** menu (also the context menu of the page thumbnails):

- **Insert blank page**, **Insert pages from PDF…**, **Insert pictures as pages…**, **Replace pages…** (with pages of another PDF; comments, links and form fields stay), **Duplicate page**, **Delete pages**.
- **Rotate clockwise** (Ctrl+Shift+=), **Rotate counterclockwise** (Ctrl+Shift+-), **Rotate 180°**, **Move page up** and **down**, **Reverse the page order**.
- **Crop by dragging** crops to a box you draw; **Crop pages…** trims the top, bottom, left and right by lengths or cuts white margins automatically. What is cropped is hidden, not removed from the file.
- **Change the page size…** changes the paper and either fits the content to it or keeps its real size.
- **Page numbers…** stamps numbers in a format such as "{n} / {total}" at the position you choose. **Page labels…** sets what pages are called on the screen (i, ii for a preface, A-1 for an appendix).
- **Watermark…** adds text or a picture with its size, color, opacity, angle and place (also tiled, or behind the content). **Background…** puts a color or a picture behind the pages. **Remove watermarks, backgrounds and headers…** removes those added by this editor or another program that marks them the standard way.
- **Layout for print** makes a new PDF: **Several pages on a sheet…**, **Booklet…** (print on both sides and fold) or **Poster (tiles)…** (one page enlarged over several sheets).

### Tools

- **Merge PDFs…** asks for other PDF files and opens a new PDF with them after the current one.
- **Split PDF…** splits into several PDFs: every few pages, by page ranges (`1-3; 4-6; 7-`), by file size, or at each bookmark.
- **Extract pages…** opens a new PDF with only the chosen pages (`1-3, 5`).
- **Attachments, layers, opening**: **Attach files…**; **Show attached files and layers**, where you save or delete attached files and turn layers on and off; **Add a layer…**, **Flatten the layers…**; and **How the file opens…**, which sets the page layout, panel and first page a reader starts with.
- **Create a PDF**: blank pages, pictures, **PDF from the clipboard**, **PDF from the camera…**.
- **PDF print setup…** sets the pages, odd or even pages, several pages on a sheet, booklet, poster, real size or fit to paper, whether comments are printed (also as a list) and last page first; **Next** opens the print window.
- **Document properties…** edits the title, author, subject and keywords.

### Editing text, pictures and links

- **Edit → Text and links of the page → Edit text**: click a paragraph and type in it; its lines are broken again as it grows. You can also change the font, size, bold and italic, color, alignment and line spacing (↕ on the bar), for the paragraph or only for the letters you select. The **Character spacing** box sets the space between the selected letters in points (negative: closer). With **Move what is below in this column when the height changes** on, the text, pictures, drawings, comments and form fields below in the same column go along when the paragraph gets taller or shorter. This stops at a heading over several columns and at the page number, and you are told when the room is not enough. Click elsewhere or press Ctrl+Enter to write it into the page (Esc cancels). It keeps its font when the font has the letters; otherwise it is drawn again with a font that has them, embedded in the file.
- **Edit → Text and links of the page → Add text** writes new text into the page where you click.
  - Text that runs from right to left (Arabic, Hebrew) is written with its letters joined and in the right order, and stands at the right unless you say otherwise. Notes, form fields, headers and footers, and watermarks do the same. Such text can be found, copied and edited again.
- **Edit → Pictures → Add picture…**: choose a picture, then click on the page (or drag a box) to place it.
- **Edit → Pictures → Select picture**: click a picture of the page, then drag it or its corners, move it a little with the arrow keys, or press Delete to remove it. **Replace picture…** and **Turn the picture 90°** are there too (also in its context menu).
- **Sounds and films**: press the round button on the page to play one (Esc closes it). Nothing plays by itself and files outside the document are not opened. Formats that cannot be played, and 3D models, can be saved as files.
- **Edit → Drawings of the page → Select drawing**: click a box, line or other drawing of the page, or drag a frame around several. Drag them or use the arrow keys to move them, pull a corner to resize them, press Delete to remove them. **Fill color of the drawing…**, **Line color of the drawing…**, **Line width of the drawing…** and **Turn the drawing 90°** are in the same menu and in the right panel.
- **Copy, cut and paste**: Ctrl+C or Ctrl+X takes the drawings or the note you picked, Ctrl+V puts them on another page or in another PDF (from the right-click menu, where you clicked). Ctrl+D makes one more. Drag a drawing or a note onto another page, or use **Move to another page…**, to move it there (hold Ctrl while dragging to copy). Other programs get a copied drawing as a picture, and pictures and text of the clipboard can be pasted on a page.
- **Edit → Text and links of the page → Link**: drag a box over the page and choose a web address or a page of this document. Choose the link with the select tool and **Edit annotation…** to change it. **Make links of addresses** turns every web and e-mail address in the text into a link.

### Korean and other scripts

When anything the editor writes into a PDF (edited text, headers and footers, Bates numbers, watermarks, page numbers, form values, text boxes, stamps, signatures) has characters such as Hangul or Hanja, the letters used are taken from a font that has them and embedded in the file. Every PDF reader then shows them, and they can be searched and copied.

- The desktop app uses the fonts installed on the computer.
- In the browser the page reads the computer's fonts when you allow it. Otherwise it asks you to choose a font file (`.ttf`, `.otf`, `.ttc`). **Tools → Print setup, fonts, properties → Add font…** adds one in advance; the browser remembers fonts you choose.

### Forms

A PDF with form fields shows them as boxes you can type in, tick and choose from. Values are saved in the file with their look, so every PDF program shows them. Tab goes to the next field and Shift+Tab to the previous one; after the last field comes the first.

- **Forms → Highlight fields** tints the fields so they are easy to find. The left panel's **Form fields** tab lists them; click one to go there.
- **Forms → Clear form** empties every field. **Flatten form…** makes the values part of the pages and removes the fields (signature fields stay).
- To design a form, pick **Text field**, **Check box**, **Radio button**, **Drop-down list**, **List box**, **Push button** or **Signature field** in the **Forms** menu and drag a box on the page (a click makes one of the usual size). Radio buttons drawn one after another belong to one group.
- **Find form fields…** looks for lines, boxes and squares on the pages and makes fields of them.
- **Move and size fields** lets you drag fields and their corners. **Copy the field…** lays out copies in rows and columns, and **Tab order…** sets the order of the Tab key.
- **Field properties…** (also in a field's context menu) changes the name, description, default value, visibility (only on the screen, only when printed), required and read-only, several lines, maximum length, one letter per box, the choices of a list, the look of text and border, the **format** (number, percentage, date, time, fixed kinds of numbers, allowed range), the **calculation** (sum, product, average, smallest, largest, formula) and a button's **action**. **Delete field** removes it.
- **Form data**: **Export…** and **Import…** (FDF, XFDF, JSON, CSV, text with tabs), and **Collect forms into a table…** (choose filled-in PDFs; their values open as a spreadsheet).
- Scripts in a file are never run; the widely used format and calculation rules are recognized and worked out by the editor itself. A button that would send the data shows its address and offers to save the data as a file; nothing is sent.

### Signatures

- **Forms → Add handwritten signature…**: draw your signature with the mouse or a pen, or type your name, then click on the page to place it. It is a picture on the page; move it with the select tool.
- **Forms → Sign digitally…**: drag a box where the signature should appear (or click an empty signature field), choose the certificate, type its password, and give a reason and location. The signature seals the file as it is: changes made later are added after it, and checking shows them.
- The first signature of a document can **certify** it: **Certify** chooses what may still change without breaking it (nothing; filling forms and signing; also comments). Later signatures do not show the choice.
- In the desktop app the certificate list also shows the identities of the system's certificate store (on Windows, *Personal*), marked *system store*; their keys stay in the store, and a smart card's provider asks for its PIN. **Certificates… → Smart card or token…** adds the certificates of a token through its PKCS #11 module (the file its maker supplies) and signs on the token with the PIN typed in the password box.
- **Create certificate…** makes a self-signed certificate (name, organization, email, years of validity) protected by a password; **Import certificate…** adds a `.p12` or `.pfx` file. **Certificates…** lists them, saves one as a `.p12` file or deletes it. Certificates are kept in the app.
- **Check signatures** opens the left panel's **Signatures** tab: for each signature, whether the document is unchanged since signing, was changed afterwards, or was altered; who signed and when; the reason and the location; the time stamp; and whether the signer is trusted. A self-signed certificate proves the file did not change, not who the signer is: the panel says so.
- **Trust**: a signature whose certificate leads to a certificate you trust is shown as "Confirmed by a trusted certificate". **Forms → Trusted certificates…** adds certificates from certificate files (`.cer`, `.crt`, `.pem`) or from a signed PDF, and removes them; **Trust this certificate** in the Signatures panel adds a signature's certificate directly. The desktop app also uses the root certificates your operating system trusts.
- **Time stamps and long-term checking**: a digital signature puts its certificate chain into the file, so it can be checked later. Turn on **Get a time stamp** in the signing dialog and enter a time-stamp server address (RFC 3161): that server then vouches for the signing time (off by default; the address is remembered). In a browser only servers that permit requests from other sites can be used; if one does not, you are told so and nothing is signed. **Keep validation data** (on by default) also puts the certificates and the answers about their revocation into the file.
- **Revocation**: the **Revocation** row of the Signatures tab shows whether the signer's and the issuers' certificates were withdrawn. What the file and the signature hold is used first; if that is not enough, the authorities named in the certificates (OCSP, revocation lists) are asked, and their answers' signatures and dates are checked. The result is **Not revoked**, **Revoked** (the signature is shown in red), **Revoked after signing** (when a time stamp proves the time of signing) or **Cannot be checked**. A missing or wrong answer always counts as "cannot be checked", with the reason. Only certificates that lead to a trusted authority are asked about.
- **Check signatures again** forgets remembered answers and asks again. **Keep validation data** adds the certificates and answers to a file that is already signed, so that it can be checked later without the internet (save to keep them).
- To ask nobody, turn it off in **Settings → PDF signatures**. An authority learns only a certificate's serial number, nothing of the document. Many authorities do not take requests from web pages, so the browser version relies on what the file holds and says what could not be checked.

### Password protection

- **Tools → Security → Password protection…**: a password to open the file and/or a password for permissions, the encryption (AES-256 or AES-128) and what readers may do (print, copy text, change, comment and fill in forms). It is applied when you save.
- **Protect for certificates…** lets only the holders of the chosen certificates open the file (AES-256). Include your own, too. Certificates with an RSA key or an elliptic-curve key (P-256, P-384) can be used.
- **Remove password protection** saves the file without a password again. A file opened with a password keeps it when saved, until you remove it.

### Text recognition, comparison and file size

- **Tools → Recognize text (OCR)…** reads scanned pages (this page or all of them) and puts an invisible text layer on them, so you can search, select and copy their text. Pages that already have text are left alone. **Language** is automatic, Korean (Hangul only), Chinese or English. It reads all Hangul syllables, Chinese characters in their Korean, traditional and simplified forms, Latin letters, digits and punctuation, also mixed in one line, and in small print (9 pt scanned at 150 dots an inch); at 100 dots an inch somewhat more letters are misread. For documents without Chinese characters, **Hangul only** is the surest. A dense page takes some seconds. Recognition runs on this computer and needs no font or download. Clear handwriting in Korean, English and digits is read too, with more mistakes than print: check it. Running, joined-up letters are often misread, and characters that look almost the same (勺 and 勻, 刀 and 刃) may be mixed up.
- **Tools → Spelling…** checks the words of comments, text boxes and other annotations and the values of text fields, and offers the suggestions; the changes go in as one edit.
- **Compare with another PDF…** compares the texts word by word. The bottom panel's **Differences** tab lists what was added, removed or changed, and the differences are marked on the pages.
- **Compare the look with another PDF…** compares the pages as pictures and also finds changed pictures, drawings, colors and places. They are listed in **Differences** and marked on the pages.
- **Reduce file size…**: choose a **level** (smallest, usual, for print, pictures untouched) or set it yourself. Pictures are compressed again (quality, largest side, resolution), repeated content is stored once, and metadata, bookmarks, attached files and scripts can be left out or form fields and comments flattened. **Compact structure** also writes the file in a smaller form.
- **Save as PDF/A or PDF/X (archive, print)…** saves a copy for long-term archiving or for a printing house in the standard you choose (PDF/A-2b, 2u, 2a, 3b, 3u, 3a, PDF/X-1a, X-3, X-4, or the accessibility standard PDF/UA-1): missing fonts are embedded, things the standard does not allow (such as JavaScript) are removed (attached files stay only in PDF/A-3), and a color profile and XMP metadata are added. Standards that need tags can be chosen after **Fix accessibility**. If anything is left that breaks the rules, you are told.
  - The print standards (PDF/X) add a CMYK print condition (CGATS TR 001, with its profile) and a trim box and leave out notes, form fields and actions (notes that print are drawn into the page). **PDF/X-1a** turns all colors into CMYK and spot inks, **PDF/X-1a** and **PDF/X-3** merge transparent parts into pictures of 300 dpi, and **PDF/X-4** keeps transparency and layers.
  - **Print condition (PDF/X)** is coated paper on a web offset press (CGATS TR 001) unless you say otherwise. If the printing house gave you its CMYK color profile (`.icc`, `.icm`), take **Choose the color profile (ICC) of the printing house…**: colors are turned into the inks of that profile, the profile goes into the file, and next time it stands in the list by its name. A profile of version 4 can only go into PDF/X-4.
- **Check PDF/A and PDF/X rules…** lists which rules of the chosen standard the document breaks (metadata, color profile, fonts not embedded, JavaScript, attached files, transparency, RGB colors, trim box, annotation settings and more) and whether saving in that standard fixes each.

### Headers, footers and conversion

- **Pages → Headers and numbers → Header and footer…** writes text at the left, center and right of the top and bottom of the pages, with `{n}` (page number), `{total}`, `{date}` and `{title}`.
- **Pages → Headers and numbers → Bates numbering…** stamps numbers such as `DOC-000001` with a prefix, start number, digits and suffix where you choose.
- **Tools → Convert and export**:
  - **Convert to editable document** opens the text, tables, pictures, headings and lists as a new document in the document editor.
  - **Convert to spreadsheet (.xlsx)** makes a sheet of each table, or puts all tables on one sheet. On pages without tables, lines become rows.
  - **Convert to presentation (.pptx)…** opens one slide per page, the text as editable text boxes and, if you want, the pictures and drawings as the background.
  - **Export as text (.txt)…** and **Export page as picture…** (choose the resolution and grayscale).

### Accessibility

- **Tools → Accessibility and tags → Check accessibility** checks tags, title, language, alternative text of pictures, the order of headings, heading cells of tables, descriptions of fields, the Tab order and more, and lists the result in the right panel's **Accessibility** tab.
- **Fix accessibility…** makes tags from the look of the text (long documents show how far it is; **Cancel** leaves the document as it was) and fills in the language, title, Tab order and missing descriptions. Write the alternative text of pictures yourself: choose the tag. Heading cells of a table are recognized only when the first row is shaded or bold.

## Diagrams

![The diagram editor](images/en/diagram.png)

Draw flowcharts, organization charts, mind maps, network pictures and more. Start with **File → New document → New Diagram**, or with **New Diagram** or **Diagram Examples** on the start page. You can also draw inside an open document, sheet, slide or PDF (see "Diagrams inside other documents" below).

### Quick diagrams

![An organization chart from text](images/en/diagram-quick.png)

Write one item on each line and it becomes a drawing. Pick the kind under **Quick Diagrams** in the **Tools** tab of the left panel. There are 12: flowchart, organization chart, mind map, fishbone, timeline, cycle, swimlanes, Gantt, sequence, network, pyramid and matrix (SWOT).

- An indented line goes one level below the line above it.
- In a flowchart, a line that ends with a question mark becomes a decision. Below it, `Yes: Pack` puts "Yes" on the connector.
- An arrow, as in `Order -> Shipping: same day`, connects two shapes directly.
- Rows copied from a table work too. The preview on the right follows your typing.
- **Use Example** fills in a sample text for the kind, and **Last Time’s Text** brings back what you wrote last.

### Diagram examples

![Diagram examples by field](images/en/diagram-examples.png)

**Insert → Diagram Examples…** holds examples sorted by field. Type a name in the search box to look through all groups at once. An example goes into the current drawing, and all of it can be changed. The **Diagram Examples** card on the start page has 16 common ones, and its button for more examples shows them all.

### Shapes and connectors

- **Add a shape:** in the **Shapes** tab on the left, click a shape to put it in the middle, or drag it to its place.
- **Write in it:** double-click a shape or a connector, or press F2.
- **Connect:** drag with the **Connector** tool from one shape to another. The connector is glued to both and follows when you move them. The arrows that appear over a shape add the next one, already connected.
- **Connector look:** right-angle, straight or curved. You can also turn on **Line Jumps** and **Route around Shapes**.
- **Tidy up:** **Auto Layout** puts scattered shapes in order in one go. There are also commands to align, space evenly, make the same size, group and lock.
- **Look:** the **Format** tab on the right changes the fill, the line and the text. **Design** changes all colors and lines together.

### Pages, layers and data

- A file can have several pages (Shift+F11 adds one). Turn them with the small pictures in the **Pages** tab on the left or the arrows in the status bar, and drag a picture to change the order. A **New Background Page** lies behind several pages.
- Put shapes on layers to hide or lock them together.
- Give each shape data, and show it with **Show Data on Shapes** and **Color by Data**.
- **Org Chart from a Table…** draws a chart from a table of names and managers. **Link Table Data to Shapes…** puts the values of a table into the shapes with the same names.

### Diagrams inside other documents

![A diagram in a document, with the diagram tools on the left](images/en/diagram-in-document.png)

The left tool panel of documents, spreadsheets, presentations and PDFs has a **Diagrams** group. **Insert → Draw a Diagram** has the same commands.

- Put a diagram in place with **Draw a New Diagram Here**, **Insert a Diagram Example…** or one of the 12 quick diagrams.
- **Diagram from the Selection…** turns the selected text or cells into a diagram.
- Double-click a diagram (or choose **Edit Diagram**) to change it in a tab of its own. **Update the Document and Go Back** puts the changed drawing into the document.
- In spreadsheets and presentations, **Break Diagram into Shapes** turns it into separate shapes.
- The diagram is saved inside DOCX, ODT, HWPX, HWP, XLSX, ODS, PPTX, ODP, PDF and other files, so you can open the file later and edit it again. Other programs show it as a picture.

### Diagram files

A `.mdg` file keeps everything. `.vsdx` drawings can be opened and saved too. You can also export SVG, PNG, JPG, HTML, PDF and the shape data (`.csv`). **Make a Document**, **Make a Spreadsheet**, **Make a Presentation** and **Make a PDF** carry the content into a new file of another editor.

## Markdown

![The Markdown editor: the text on the left, the preview on the right](images/en/markdown.png)

Markdown files (`.md`) open in an editor of their own. You write on the left and the preview on the right follows at once. Start with **File → New document → New Markdown document**, or on the start page with **New Markdown document** or one of the **Markdown examples**.

![The Markdown examples card](images/en/start-markdown.png)

There are 16 examples: a tour, a to-do list, tables, pictures, a recipe, minutes, a résumé, a travel plan, an FAQ, a project README, a change log, a newsletter, a project plan, a lesson, a report and a quotation.

### Writing and the preview

- The **Tools** panel on the left and the format bar have bold, italic, headings, lists, tasks, quotations, code, note boxes, footnotes, equations, a table of contents and foldable parts. The same button again takes the marks away.
- Enter goes on with a list; on an empty entry it ends the list. Tab and Shift+Tab move an entry in and out.
- **Preview on/off** on the toolbar (the eye, Ctrl+Alt+P) hides the preview, and shows it again when pressed once more. **Preview only** beside it hides the text; press it again and the text is back.
- The **View** menu also offers **Text only**, **Text and preview** and **Preview only**. Drag the bar in the middle to change the widths; double-click it for half and half.
- With **Scroll together** on, both sides show the same place. A heading in the **Headings** tab on the left leads there.
- Tick the boxes of a task list in the preview.

### Markdown tables

![The caret in a table](images/en/markdown-table.png)

- **Insert table** asks for the size. A table copied from a spreadsheet or a web page becomes a table when you paste it.
- With the caret in a table, the **Table** tools on the left are on: insert, move and delete rows and columns, align a column, sort. **Tidy the table** lines up the bars.
- Tab goes to the next cell; in the last cell it adds a row.
- Double-click a cell in the preview to change it there. The right panel has the cell's text and alignment too.

### Markdown pictures

![A picture picked](images/en/markdown-picture.png)

- **Insert:** pick files with **Insert pictures…**, drop files on the window, or paste a copied picture. Dropped on the text, a picture goes in at that letter; dropped on the preview, between two paragraphs. A line shows where it will go.
- **Move:** drag the picture in the preview, or use the Up and Down keys or buttons to move it one paragraph at a time.
- **Size:** drag a handle. The 25, 50, 75 and 100% buttons and **Width** in the right panel (pixels or %) set it too. **Original size** takes the width away again.
- **Position:** in line with the text, left (text beside it), centered, or right (text beside it).
- Give it alternative text and a tooltip, replace it, save it as a file, or delete it with Delete.
- The **Pictures** tab at the bottom lists every picture. One that cannot be found is marked; drop its file on the window and it is back.

### How pictures are saved

![The window that asks how to save the pictures](images/en/markdown-saving.png)

The first time you save a document with pictures you are asked how. Change it later in the **Document** tab on the right or in the **File** menu.

| How | What you get |
|---|---|
| Links | The pictures are files in an `images` folder beside the text. The text stays short and a picture can be changed on its own. Move the folder along with the text. If the folder has another picture of the same name, that one stays and yours gets a new name |
| Base64 | The pictures are within the text, so there is one file. It is larger by that much. The editor shows short names |

A browser cannot write into a folder. There, saving with links downloads the text and its pictures as one ZIP file.

### Other formats

Export to HTML, DOCX, ODT, HWPX, RTF, EPUB and text; make a PDF in the print window. **Make a document** and **Make a presentation** under **File → Export as** open the result in a new tab. **Copy as HTML** copies the selection or the whole text for a web editor. Whatever you did not touch stays in the file exactly as it was.

## LaTeX

![The LaTeX editor: the text on the left, the typeset pages on the right](images/en/latex.png)

LaTeX files (`.tex`) open in an editor of their own. You write on the left and see the typeset pages on the right. The desktop app comes with a typesetting engine, so TeX need not be installed, and Korean documents are typeset as they are.

In a browser nothing is typeset: the document is shown as a web page. PDF files with the true pages, PostScript, EPS and pictures of pages are made in the desktop app.

### Making a LaTeX document

![The LaTeX examples card](images/en/start-latex.png)

**LaTeX examples** on the start page has 20: an article, a report, a letter, a two-column paper, a thesis, a research proposal, a conference poster, a Korean engineering journal, a Korean humanities journal, an IEEE paper, homework, an exam, a lab report, lecture notes, a résumé, slides, diagrams, charts, a book and a formula sheet. **More examples** shows all 48.

![The window to choose an example](images/en/latex-new.png)

- **File → New from a template…** starts with the language, the title and the author you give.
- An empty document comes from **New LaTeX document** on the start page or **File → New document → New LaTeX document**.
- A Markdown document becomes LaTeX with **Tools → Make a LaTeX document**; other documents with **Insert from a file** and **Convert**.

### Writing LaTeX

- The **Tools** and **Formulas** tabs on the left and the format bar hold looks, headings, lists, pictures, tables, references, boxes, code and signs. The packages they need are written at the top of the document by themselves.
- Commands are completed as you type (Ctrl+Space). **Tidy the source** (Alt+Shift+F) sets the indents.
- Press a heading in the **Structure** tab to go there. F12 goes to what a `\ref` or an `\input` names.
- With the caret in a picture, a table, a formula or a reference, the **Properties** tab on the right changes its values. The class, the letter size and the paper are changed there too.
- Pictures can be dropped or pasted: PNG, JPG, PDF, EPS, PS and SVG.

### Formulas and LaTeX tables

![The formula editor](images/en/latex-formula.png)

**Formula → Formula editor…** is a window in which formulas are written as they look. Typing `x^2`, `alpha` or `sqrt` gives the signs at once. It can stay open while you work on the document.

![The table window](images/en/latex-table.png)

**Table…** opens a window in which cells are filled as in a sheet. A table that is there already is changed in the same window with **Open in the table editor…**.

### Typesetting and the preview

- **Typeset** (F5) or saving typesets the document. **LaTeX settings → Typesetting** can do it while you type.
- A double click in the preview goes to its line in the text; **Show this line in the preview** (Ctrl+Alt+J) goes the other way.
- Drag the six dots between the text and the preview to change the width of the preview; double-click them for the first width.
- **Preview on the full screen** (F11), on the toolbar and on the bar of the preview, fills the screen with the preview. Esc goes back.
- The preview can have a window of its own (Ctrl+Alt+W). Drag the marker in its bottom right corner to change its size; F11 fills the screen there, too.
- Errors and warnings are explained in the **Problems** tab at the bottom. Press one, or F8, to go to its line. What the engine wrote is in the **Log** tab.
- When TeX is installed on the computer, pdfLaTeX, XeLaTeX and LuaLaTeX can be chosen too.
- A package that is missing is downloaded while typesetting. **LaTeX settings → Packages** finds, installs and removes them.
- **Fonts…** (Alt+L) sets fonts of the computer for the text, sans serif, fixed width, formulas and Korean. With words selected, only those change.

### Saving LaTeX documents

- The app keeps the pictures and other files of a document that was never saved. Saving puts them beside the `.tex` file. It asks before it replaces another file of the same name.
- In a browser a document with such files is downloaded as one ZIP. The desktop app opens it with **Open a ZIP project…**.
- **Export as** makes PDF, PS, EPS, PNG, Word, HTML, Markdown, text and ZIP.
- The **Earlier versions** tab at the bottom compares older texts and brings them back.

## Moving content between editors

### Copy and paste

Anything copied in one editor can be pasted in another. It takes a form you can edit there.

| Copied | What you get |
|---|---|
| Cells | A table in documents and slides, a table of shapes in diagrams |
| Text and tables of a document | Cells in a sheet, text boxes and tables on a slide, shapes in a diagram |
| A diagram | A diagram you can edit again in documents, sheets, slides and PDFs |
| A picture | A picture everywhere |

### Insert from a file

![Choosing how to insert a file](images/en/insert-file.png)

**Insert → Insert from a File…** puts the content of another file into the current one. You can choose several files. It then asks **How to insert it**.

| Into | Ways |
|---|---|
| Document | Text and tables you can edit, a picture of each page, a diagram |
| Spreadsheet | New sheets with their look, values from the selected cell, a picture of each page, a diagram or shapes on the sheet |
| Presentation | New slides, text and tables on this slide, a slide with a picture of each page, a diagram |
| PDF | New pages after this one, a diagram or a picture on this page |
| Diagram | A mind map of its headings, its text and tables as shapes, an organization chart, a picture of each page |
| Markdown | As text, as a table, headings and lists, pages as pictures, a diagram |
| LaTeX | As text, as a table, headings and lists, pages as pictures, a diagram |

Dropping a file onto an open document asks whether to **Insert into This Document** or **Open in a New Tab**.

## The AI assistant

The assistant works with a model server you choose; nothing is sent anywhere until you set one up.

**Tools → AI assistant → AI connection…** (Settings → **AI connection**):

- **Server kind**: a *local model server* (its own chat API; the address is `http://localhost:11434` by default) or a *chat-completions compatible server* (the address usually ends in `/v1`).
- **Address**, **key** (only if the server needs one: the desktop app keeps it in the system's credential store, the browser in this browser's storage) and **model** (**Load models** lists what the server offers).
- **Test connection** asks the server for its models and says how many it found.

**Tools → AI assistant → AI assistant panel** (Ctrl+Alt+A) opens the **AI assistant** tab of the right panel. The tab is always in the panel's row, so you can also simply click it, and the document keeps its width. The same shortcut goes back to the panel's other tab. Participants and chat, and named versions, come up as tabs in the same place when they are needed; **Close** in the panel's title row takes those away. Type a request in its box, then press an action. The answer streams into a preview; nothing changes until you press its button (**Insert at caret**, **Replace selection**, **Put formula in cell**, **Add slides**, …) — one Undo (Ctrl+Z) takes the whole change back. **Copy**, **Discard** and **Stop** do what they say. If no server is set up, the panel says so and offers a button to the settings.

| Editor | Actions (also on the right-click menu → AI assistant) |
|---|---|
| Documents | Write or continue (at the caret), Rewrite selection, Make shorter, Make longer, Change tone, Fix spelling and grammar, Summarize, Translate selection, Table from text, Generate document |
| Markdown, LaTeX | The same text actions as documents |
| Spreadsheets | Explain formula (of the active cell), Write formula (into the active cell), Analyse range and suggest chart, Fill by example (fills the empty cells of the selection's last column), Generate document |
| Presentations | Slides from topic, Slides from document outline (of the open document), Rewrite slide text, Write speaker notes, Generate document |
| PDF | Summarize PDF, Ask about this PDF (answers cite pages as **[p. 3]** — click one to go there), Translate page, Generate document |

On the desktop the app sends the requests itself; in the browser the page asks the server directly, so the server must allow requests from the page.

## Dictation

Writes down what you say: in documents, spreadsheet cells, the text of presentations and the speaker notes. Recognition runs on this computer; the sound is not sent anywhere.

- **Start and stop**: the microphone button in the toolbar or **Tools → Dictation** (Ctrl+Alt+R). The first time you are asked whether to download a speech model, with its size and licence. The dictation bar shows the microphone, the language (automatic, Korean, English), the input level and the text being recognized while you speak.
- **Where it goes**: the text is inserted at the caret. Each phrase is one undo step.
- **Spoken punctuation and line breaks**: say "period", "comma", "question mark", "exclamation mark", "new line" or "new paragraph"; in Korean "마침표", "쉼표", "물음표", "느낌표", "새 줄", "새 문단". Turn it off with **Spoken punctuation** in Settings.
- **Dictate a sound file…** writes down a recording.
- **Models**: **Settings → Dictation** downloads models, checks them (checksum) and deletes them; you can also choose a file you downloaded yourself. Larger models are more accurate and slower. The largest one is for the desktop app only.
- Numbers may be written as words or digits, and noise or several people talking at once cause more errors. In a browser the text follows your speech with some delay.

## Macros

Macros are small scripts that do what you would do by hand. They are written in JavaScript and run in a sandbox: they reach the documents through the calls listed in the [Macro reference](#macro-reference), and nothing else. Macros of other office programs (VBA) can do more, with your permission each time: see [What VBA macros can reach](#what-vba-macros-can-reach).

**Tools → Macros**:

- **Record macro** starts the recorder; the menu item is ticked while it records. Typing, commands and spreadsheet cells you set are written down as calls. Choose **Record macro** again to stop: give the macro a name and choose where to keep it — **This app (all documents)** (kept for you, in this app) or **This document** (saved with the file).
- **Run macro…** lists the macros you can run (yours and the document's) and runs the one you pick.
- **Macro editor** (Alt+F11) — on the desktop a window of its own. The list of macros is on the left; the code (with colours and line numbers) on the right. **Run** (F5), **Step** (F10: stops before each call — the line is highlighted; press Step again to go on), **Continue**, **Stop** (Shift+F5), **Save** (Ctrl+S). What the macro prints (`print(…)`) shows under the code; an error names its line and marks it in red.
- **Assign macro to key or button…** gives a macro a shortcut key (such as `Ctrl+Shift+M`; a key a command already uses is refused) and/or a button on the toolbar's quick-access group. Macros also appear at the end of the Macros menu.
- In a spreadsheet, a **form button** (Insert → Form controls → Button; Format control… → Macro) runs the macro with that name when pressed.

### Where macros are kept

- A macro kept *in this document* is saved inside the file: in `.odocx`, `.docx`, `.docm`, `.xlsx`, `.xlsm`, `.xlsb`, `.pptx`, `.pptm`, `.odt`, `.ods`, `.odp` and `.hwpx` files (as a part of the package other programs ignore).
- Files from other programs can hold a VBA project (`.docm`, `.xlsm`, `.xlsb`, `.pptm`, and the older `.doc`, `.xls`, `.ppt`). You can see it, change it and run it here: see [VBA macros](#vba-macros). Saving in one of these formats keeps the project; the other formats cannot hold one, and the app says so when you save.

### VBA macros

A file made by another office program may carry macros written in VBA. They are off like every macro of an opened file; **Enable** on the message bar allows them until the file is closed. Only then do its opening events run, and only then do cells get the results of its functions.

- **Run:** Tools → Macros → Run macro…, the Macros menu, a shortcut key, a form button of a sheet, a shape in a slide show that has a macro, or **Run** in the macro editor. What a macro does to the document is one undo step. While it runs the page takes no other changes; after a moment a bar shows its name with **Stop** (or press Esc), which ends an endless loop too. A macro that keeps asking gets a **Stop** button in its message and input boxes.
- **Edit:** the macro editor lists the **VBA project** below the other macros: its modules, classes, document modules and forms, and the procedures of the module you look at. The buttons beside the title add a module, a class or a user form, or delete one; in a document without a project the first module makes one. **Save** puts every module into the project and marks lines that are not right. The document itself still has to be saved, in a macro-enabled format. A project holds text in one character set; when yours needs another one the project is changed to it, and letters that fit in none are listed and become `?`.
- **Find mistakes:** click a line number to set a breakpoint. The macro waits there and its variables are listed; **Step** runs one line, **Continue** goes on. An error names the module and the line.
- **Locked projects** run, but their code is shown only after the password. A **signed** project loses its signature when its code is changed.
- **Forms:** the form designs inside the file are shown and work (text boxes, lists, buttons, option buttons, pages and so on). A form's `QueryClose` can refuse to close, `KeyDown` can change or swallow a key, and a form can scroll, take a picture from a file you choose (`LoadPicture`) and go to a print window (`PrintForm`).
- **Draw a form:** **Add user form** in the macro editor, or choose a form in the project and press **Form** (F7) to switch between form and code. Pick a control in the toolbox and drag it out on the form; drag it to move it, pull a handle to size it, use the arrow keys for small steps and Delete to remove it. The property table beside the form changes name, caption, size, colours, font, picture and the rest. A double click on a control opens the code behind it and writes the empty event procedure when there is none. Right click for copy, cut, paste and order. **Run** shows the form. To put a control into another frame or page, cut it and paste it there. Pictures are kept as JPEG.

### What VBA macros can reach

- **Documents:** the workbook, its sheets, cells, formats, charts, names, filters and sorting; the text, its paragraphs, tables, bookmarks, styles, find and replace; the slides, shapes and their text; message boxes, input boxes, dictionaries, collections and regular expressions. A macro may close its documents and quit the app; unsaved changes are asked about.
- **Embedded files:** `AddOLEObject` with a file name puts a file into a document, in the text or placed freely; a link to the file or an empty object of another program is refused with an error.
- **Files:** reading and writing (text, binary and random files), making and copying folders and files. You are asked once for each file or folder in a run. In a browser you pick the file instead.
- **Programs, deleting, moving** (desktop only): starting programs (`Shell`), deleting (`Kill`, `RmDir`), moving and renaming files and folders, their attributes, drives, the environment, and keys for other programs (`SendKeys`, on Windows). These are refused until you set Settings → **Macros** → *Programs, deleting and moving* to **Ask each time**. Then a window names the macro, the action, the program with its arguments and every file with its full path: **Allow once**, **Allow for this run** (the same again needs no question until the macro ends) or **Refuse**. Enter, Esc and closing the window refuse. What is deleted goes to the recycle bin; where there is none, the window says so.
- **Never allowed:** deleting or moving the system's folder, the program folders, the root of a drive, your own user folder itself, or writing program files and scripts.
- **Messages:** `SendMail` and a mail merge to e-mail show the number of messages and the first recipients before anything is sent (see [Sharing](#sharing)).
- **The macro project** (`VBProject`) is open to macros only when you switch on *Access to the macro project* in the settings. What a macro changes there works from the next run on.

System libraries (apart from a few timing calls), objects of other programs, the registry, DDE, add-in libraries (XLL) and the old macro sheets stay closed: such a line stops the macro with an error and its number.

### Security

Macros in a file you open are **off** until you allow them: the message bar over the document says how many there are, with **Enable** and **Macro settings**. **Tools → Macros → Enable macros of this document** does the same. Settings → **Macros**:

| Setting | What it does |
|---|---|
| Disable all (never run) | Macros of opened files never run (Enable is not offered). |
| Ask on the message bar | The message bar asks each time (the default). |
| Run those from trusted folders; ask for others | Files in the folders listed (one per line) run their macros at once; others ask. |

Your own macros (kept for all documents) always run.

### Macro reference

Every call returns a promise: write `await` before it. `print(…)` (or `console.log(…)`) writes to the editor's output. Cells are named as in formulas (`A1`, `B2:C5`, `Sheet2!A1`); paragraphs, slides and PDF pages count from 0.

| Call | What it does |
|---|---|
| `app.run(id)` | Runs a command by its id (as in the menus), e.g. `app.run("bold")`. |
| `app.msgBox(message, title?)` | Shows a message and waits for OK. |
| `app.inputBox(prompt, value?)` | Asks for a text; returns it, or `null` when cancelled. |
| `app.confirm(message)` | Asks Yes / No; returns `true` for Yes. |
| `app.notify(message)` | Shows a short notice. |
| `app.editorType()` | `"word"`, `"sheet"`, `"slide"` or `"pdf"`. |
| `app.documentName()` | The name of the active document. |
| `app.newDocument(type?)` | Opens a new document (`"word"`, `"sheet"`, `"slide"`). |
| `app.wait(ms)` | Waits (at most 10 seconds). |
| `doc.getText()` | The document's text. |
| `doc.paragraphs()` | Every paragraph: `{ index, text, style }`. |
| `doc.paragraphCount()` | How many paragraphs. |
| `doc.getParagraph(i)` | The text of paragraph `i`. |
| `doc.setParagraph(i, text)` | Puts `text` in paragraph `i`. |
| `doc.setStyle(i, style)` | `"p"`, `"h1"` … `"h6"`, `"blockquote"` or `"pre"`. |
| `doc.addParagraph(text, style?)` | Adds a paragraph at the end. |
| `doc.deleteParagraph(i)` | Deletes paragraph `i`. |
| `doc.replaceAll(find, replacement)` | Replaces every occurrence; returns how many. |
| `selection.getText()` | The selected text. |
| `selection.insertText(text)` | Types `text` at the caret. |
| `selection.insertParagraph()` | Starts a new paragraph at the caret. |
| `selection.selectParagraph(i)` | Selects paragraph `i`. |
| `selection.format({ bold, italic, underline, strike, color, highlight })` | Formats the selection. |
| `sheet.getValue(ref)` | A cell's value. |
| `sheet.getFormula(ref)` | A cell's formula (or its value). |
| `sheet.setValue(ref, value)` | Sets a cell. |
| `sheet.setFormula(ref, formula)` | Sets a formula (`"=SUM(A1:A3)"`). |
| `sheet.getValues(range)` | The values of a range, row by row. |
| `sheet.setValues(range, rows)` | Sets a range from rows of values. |
| `sheet.format(range, { bold, italic, underline, strike, color, fill, numFmt, align, fontSize, font, wrap })` | Formats cells. |
| `sheet.select(ref)` | Moves the active cell. |
| `sheet.selection()` | The selected range, as `"A1:B3"`. |
| `sheet.activeCell()` | The active cell, as `"C4"`. |
| `sheet.offset(rows, cols, height?, width?)` | The cell (or range) that many rows and columns from the active cell, as `"C5"` or `"C5:D6"`. |
| `sheet.sheetNames()` | The sheets' names. |
| `sheet.activate(nameOrIndex)` | Shows a sheet. |
| `sheet.apply(label, ops)` | Applies the spreadsheet's own changes (what the recorder writes for other edits). |
| `slides.count()` | How many slides. |
| `slides.current()` | The current slide's number. |
| `slides.go(i)` | Shows slide `i`. |
| `slides.add(layout?)` | Adds a slide after the current one; returns its number. |
| `slides.getTitle(i)` / `slides.setTitle(i, text)` | A slide's title. |
| `slides.elements(i)` | The slide's objects: `{ id, kind, placeholder, text, x, y, w, h }`. |
| `slides.setText(i, id, text)` | Puts text in an object. |
| `slides.addTextBox(i, text, { x, y, w, h }?)` | Adds a text box; returns its id. |
| `slides.deleteElement(i, id)` | Deletes an object. |
| `slides.getNotes(i)` / `slides.setNotes(i, text)` | Speaker notes. |
| `pdf.pageCount()` | How many pages. |
| `pdf.pageText(i)` | The text of page `i`. |
| `pdf.annotations(i?)` | The annotations (of page `i`). |
| `pdf.addNote(page, x, y, text)` | Adds a note; returns its id. |
| `pdf.addHighlight(page, [x, y, w, h], color?)` | Adds a highlight; returns its id. |
| `pdf.removeAnnotation(page, id)` | Removes an annotation. |
| `pdf.goToPage(i)` | Shows page `i`. |

Each change a call makes is one Undo step.

```js
// Number the rows of the selection's first column.
const names = await sheet.sheetNames();
for (let r = 1; r <= 10; r += 1) await sheet.setValue(`A${r}`, r);
await app.msgBox(`Done in ${names[0]}`);
```

## Co-editing on your network

Several people can edit one document at the same time over the local network — no cloud service is involved.

- **Tools → Co-editing → Start co-editing session…** (desktop app): choose your name, the network (**this computer only** or **local network**), the session code and, if you want, a port. The app starts a small server that listens only on that network, only while the session lasts, and lets in only those who give the code.
- **Join co-editing session…**: enter the host's address (such as `192.168.0.10:47800`), the code and your name. A copy of the app on another computer joins this way; so does a browser: open the session's link (`http://address/?join=CODE`) — it asks to join at once.
- **Participants and chat** (the panel's People tab) lists who is in the session and where each one is, with a chat. Each participant's caret and selection show in their colour.
- The host's copy is the reference: everyone who joins gets the document as it is now, changes reach everyone as they are typed, and someone who drops off joins again and gets the document as it is then. **Leave session** leaves; for the host it ends the session for everyone and stops the server.
- Documents are synchronised character by character; spreadsheets cell by cell; presentations object by object; PDF edits (annotations, pages) as they are made.

### Named versions

**Tools → Co-editing → Save named version…** keeps the document as it is now under a name. **Named versions panel** lists them; **Restore** puts one back (one Undo step — in a session, for everyone) and **Delete** removes one. The desktop app keeps versions in its settings folder, the browser in its own storage.

## Cloud drives

**File → Cloud drives** opens and saves documents on a WebDAV drive (many storage services and NAS boxes offer one) or on a synced folder of this computer; the desktop app also on the drives behind `graph.microsoft.com`, `googleapis.com` and `dropboxapi.com`, and on storage that speaks S3.

- **Cloud drives…** (Settings → **Cloud drives**) adds a WebDAV drive (address, user name, password) or, on the desktop, a local synced folder. The password is kept in the system's credential store (in the browser, in this browser's storage). **Test** checks the drive.
- **Add S3 storage…** asks for the server's address, the bucket, its region, the access key and the secret key (kept in the credential store). Requests are signed (signature version 4), so the secret itself is never sent.
- **Services with a sign-in:** press the button with the service's address, enter the client ID of an app you registered there (below) and sign in in your browser. The app gets only a token, kept in the credential store and renewed by itself; **Sign out** forgets it.
- **Open from cloud…** browses the drive's folders and opens the file you pick. The tab remembers where it came from: **Save** (Ctrl+S) writes it back.
- **Save to cloud…** picks a folder and a name (**New folder** makes one).
- If someone else changed the file on the drive since you opened it, saving does not overwrite it silently: choose **Overwrite** or **Save a copy**.
- The start page's **Cloud drives** card lists the drives and the files opened from them lately.

In the browser the drive must allow requests from the page; only WebDAV drives work there.

### Registering an app for a service

The services let only registered apps in, so you register one of your own once (it is free). Give it the redirect address `http://localhost:47831/`; the port can be changed when you add the drive.

| Service | Where | What to choose |
|---|---|---|
| `graph.microsoft.com` | `entra.microsoft.com` → App registrations → New registration | Accounts in any directory and personal accounts; platform *Mobile and desktop applications* with the redirect address; permissions `Files.ReadWrite` and `offline_access`. Copy the *Application (client) ID*. |
| `googleapis.com` | `console.cloud.google.com` → APIs & Services | Switch on the drive API, make the consent screen with yourself as a test user, then Credentials → OAuth client ID → *Desktop app*. Copy the client ID and the client secret. |
| `dropboxapi.com` | `dropbox.com/developers/apps` → Create app | *Scoped access*, full access; add the redirect address; permissions `files.metadata.read`, `files.content.read` and `files.content.write`. Copy the *App key*. |

## Sharing

**File → Share** (also Tools → Share):

- **Share link…** starts a co-editing session (desktop app) and copies its link; whoever opens it on the network joins the document.
- **Send by e-mail** attaches the document (in its format, as it is now) to a new message of the system's mail program. Where the system has no such program the file is saved and shown in its folder, ready to attach. In the browser the file is downloaded.
- **Send as PDF** does the same with a PDF of the document. In the browser the print window opens: choose *Save as PDF*.
- Mail merges and macros send several messages: Settings → **E-mail** chooses between the system's mail program (each message opens ready to send; many are put into a folder) and a mail server (address, port, encryption, user name, password, sender). **Test connection** signs in without sending anything. Without encryption no password is sent.

## Tools of every editor

These tools work in documents, spreadsheets, presentations and PDF files alike.

### Command search

Type part of a name in **Tools → Search commands…** (Alt+Q) to find the commands you can use now, settings, themes, open documents and recent files. Korean and English names are both found. Choose with the up and down arrows, run with Enter, close with Esc.

### Your own shortcuts and buttons

- **Tools → Change shortcuts…**: choose a command, press the new keys and press **Assign**. If another command had those keys it loses them, and you are told which one. **Usual shortcut** and **All usual shortcuts** put them back.
- **Tools → Choose tool bar buttons…**: the commands you choose appear as buttons at the right of the toolbar (at most 12). You can reorder them or take them out.

### Converting, and many files at once

These are in **File → Convert, repair, templates**.

- **Convert to another format…** leaves this document as it is and opens a copy in another format, or in another editor, in a new tab.
- **Convert many files…** turns all the files you choose into one format and saves them next to the originals or in a folder you choose. The originals do not change; a number is added when the name is taken. In the browser the files go to the downloads folder.
- **Print many files…** shows the files you choose one after another in a single print window.
- **Save as a template…** keeps this document so that **My templates** on the start page opens it as a new one. One of them can be the usual template for new documents.
- **Show in its folder** and **Copy the file's path** work on saved files in the desktop app.

### Repairing damaged files

When a file cannot be opened, the program offers to recover what can still be read. You can also choose a file yourself with **Repair a damaged file…**. What is left of a file that was cut short, lost its list of parts or has broken contents is gathered and opened as a new document. Files in .hwp and the older formats (.doc, .xls, .ppt) are also recovered when their inner tables do not agree. The original file does not change.

### Comparing and translating

- **Tools → Compare with another file…** lists what differs: cell by cell in spreadsheets, by slide and object in presentations, by text in PDF files. For documents it makes a new document with the differences as tracked changes.
- **Tools → Translate the whole document…** sends the document's text to the AI server you have set up and opens a translated copy in a new tab. It shows which server the text goes to, and sends nothing until you press **Translate**. Paragraphs that got no answer keep their original text, and you are told how many.

### Final documents and passwords

- **File → Final and password → Mark as final** leaves a mark in the file. Next time it opens read-only, and **Edit anyway** lets you change it. The mark prevents changes by mistake; it is not a password.
- **Password for the presentation…** locks the file with a password from the next save on. An older `.ppt` can be opened and locked too, but the lock of that format is weaker than that of `.pptx`; a notice says so when you save.
- **File password**: spreadsheets (`.xlsx`, `.ods`, `.xls`) are locked the same way. Locked `.xlsx`, `.xls`, `.ods`, `.odp` and `.pptx` files ask for the password when they open. The lock of `.xls` is weaker than that of `.xlsx`, and as that format has it, macros inside are not encrypted. Files locked in the oldest ways (`.xls`, `.ods`) and in the newest one (`.ods`, `.odt`) open too.

### Screen pictures, camera, scanner

These are in **Insert → Screen, camera, scanner**. **Insert a screen picture…** lets you choose a screen or window and drag over the part to insert. **Insert a camera picture…** shows the camera and takes the picture. **Scan a page…** scans with a connected scanner in the Windows desktop app.

### Clipboard history

**Edit → Clipboard history…** (Ctrl+Shift+H) lists what you copied in this program; choosing an item pastes it again. Nothing is written to a file, and the list is gone when the program closes. Turn it off in **Settings → Files**.

### Tabs and windows

- Drag tabs to reorder them. Right-click a tab for **Close the other tabs**, **Close the tabs to the right**, **Show in its folder** and **Copy the file's path**.
- **New window** opens one more window, and **Move the tab to a new window** opens a saved document there.

### Autosave, versions, recovery

In every editor, documents that are not saved are kept aside; after a crash open them again with **Recover unsaved documents…**. Spreadsheets, presentations and PDF files also keep their last 20 versions, one for each save, in **File → Versions**. Turn this off with **Settings → Files → Keep a version at each save**.

### Keyboard, screen readers, small screens

- F6 and Shift+F6 move between the menu bar, the toolbar, the panels, the document and the status bar. Inside the toolbar the arrow keys move.
- Buttons and fields have names that a screen reader reads. Two high-contrast themes, a dark and a light one, are in **Settings → Appearance**. With **Settings → General → Follow the system’s high contrast** on, the app changes along when the computer switches to high contrast.
- **Settings → General → Interface size** draws menus, toolbars, panels, dialogs and every window at 80 to 200 %. The zoom of documents and their font sizes stay as they are.
- On screens up to 900 pixels wide only one side panel opens at a time; the panels come back when the window is wide again.

### The web app

- Where the browser allows it, Save writes back to the file you opened, and Recent opens it again. Other browsers download the file.
- With **Settings → Files → Use without a connection** on, the app's files are kept in the browser so that it opens without a connection.

### Checking for updates

**Help → Check for updates…** looks only at the address set in **Settings → Files**, and only when you run it. Without an address it connects to nothing. When there is a new version you can open its download page; nothing is installed by itself.

## Settings

![The settings window](images/en/settings.png)

**Edit → Settings…** (Ctrl+,) opens the settings window.

| Tab | What it holds |
|---|---|
| General | Language, interface size, following the system’s high contrast, status bar, Navigator, Inspector, ruler, formatting marks, the view to start in (page or web view), zoom |
| Typing | Each AutoCorrect and AutoFormat rule |
| Appearance | Theme (system, custom, 20 dark, 20 light, 2 high-contrast), interface font and size |
| Custom theme | Your own theme colors |
| New documents | Paper, font, font size, units (mm, cm, in, pt), author, track changes and the table-of-contents leader for new documents |
| Files | Default save format, whether double-clicked files open in a window of their own or in a tab of the running window (desktop), autosave interval, reopen last documents, keep a version at each save, clipboard history, use without a connection (browser), address for update checks |
| Start page | Show the start page, number of recent files, moving background and its speed, card opacity, which cards to show |
| Screen change | The kind with its preview, duration, speed curve, depth, also when going back |
| AI connection | The model server: its kind, address, key and model; Test connection |
| Macros | Macro security (disable all, ask, trusted folders only), the trusted folders, programs, deleting and moving (refuse or ask), access to the macro project |
| E-mail | Mail program or mail server for mail merges and macros: server, sign-in, sender, test |
| Cloud drives | WebDAV drives, services with a sign-in, S3 storage and synced folders: add, sign in, test, remove |
| Dictation | Download, check and delete speech models; language, microphone, spoken punctuation, showing the text being recognized, the pause that ends a phrase |
| PDF signatures | Whether to ask online about revoked certificates, and whether to keep validation data when signing |
| Co-editing | Your name, the network a session listens on, its port |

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
| Alt+Q | Search commands |
| Ctrl+Alt+A | AI assistant |
| Ctrl+Shift+H | Clipboard history |
| F6 / Shift+F6 | Move to the next / previous area |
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
| F5 | Select cells with the keyboard (in a table) |
| Ctrl / Alt / Shift+arrow | Resize the selected cells |
| F7 / Ctrl+F7 | Check spelling while typing / the Spelling dialog |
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
| Ctrl+F3 / F3 / Ctrl+Shift+F3 | Name manager / Paste name / Create names from selection |
| F9 | Calculate now (while typing a formula: evaluate the selected part) |
| Ctrl+Shift+V | Paste values |
| F8 / Shift+F8 | Extend the selection / Add to the selection |
| Ctrl+Shift+8 / Alt+; | Select the current region / visible cells |
| Ctrl+[ / Ctrl+] / Ctrl+\ | Select precedents / dependents / row differences |
| Alt+↓ | Pick from list |
| Ctrl+E | Flash Fill |
| Ctrl+Q | Quick Analysis |
| Shift+F11 | New sheet |

### Presentations

| Shortcut | Command |
|---|---|
| Ctrl+M | New slide |
| F5 / Shift+F5 | Slide show from beginning / from current slide |
| Alt+F5 | Presenter view |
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
| F5 | Full-screen presentation |
| Alt+← / Alt+→ | Previous view / next view |
| Ctrl+Shift+D | Add a bookmark |
| Delete | Delete the selected annotation, picture, field or pages |
| Arrow keys | Move the selected picture (Shift: in larger steps) |

### Diagrams

| Shortcut | Command |
|---|---|
| F2 | Edit the text of the selected shape |
| Tab / Shift+Tab | Next shape / previous shape |
| Ctrl+D | Duplicate |
| Ctrl+G / Ctrl+Shift+G | Group / ungroup |
| Ctrl+K | Link |
| Ctrl+Shift+> / Ctrl+Shift+< | Larger text / smaller text |
| Shift+F11 | New page |
| Ctrl+PageUp / Ctrl+PageDown | Previous page / next page |
| F5 | Present full screen |
| Arrow keys | Move the selected shapes |

## Troubleshooting

- **A file will not open**: a password-protected file asks for its password. For a damaged file the program offers to recover what can still be read (**File → Convert, repair, templates → Repair a damaged file…**).
- **Fonts look different**: when a file's font is not on this computer, a similar font is shown. The original font name is kept when saving.
- **The layout differs a little in another program**: paragraphs, character formatting, tables, pictures, headers and footers, footnotes, comments and tracked changes are written in the DOCX format's own way. Features MyOmniDocs does not have, such as macros and form controls, are kept as text or left out when reading. Macros in XLSX files are also dropped on saving.
- **XLS (97–2003) files**: values, formulas, formatting, shapes, form controls, charts, pivot tables and conditional formatting are read and written. In other programs an equation shows as its source text, and the text of a shape has one alignment. A pivot table whose source is not in the workbook gets the source records kept in the file on a hidden sheet **PivotData**, so you can edit it (without such records only the values of its cells stay).
- **PPT (97–2003) files**: text and basic shapes are read.
- **To start again from the default settings**: press **Reset to defaults** at the bottom of the settings window.
