# MyDocs User's Guide

MyDocs is a document editor for Windows, macOS, Linux and the web browser. It combines a word processor's page-by-page editing with documents you start straight from a template. A document engine written in Rust (docscore) reads and writes every file. It runs inside the desktop app, and in the browser the same engine runs as WebAssembly.

## The start page

The start page appears when the program opens.

- **Actions** card: new document, open, settings, the guide.
- **Recent** card: the documents you opened last. Files that no longer exist drop out on their own.
- **Templates** card: about 20 templates, among them blank, letter, report, résumé, minutes, invoice, flyer and certificate. Choose one and a new document opens from it.

When you choose something on the start page, the window moves in 3D to the editor. While editing, **View → Start page** (or the house button on the toolbar) moves back the other way to the start page.

### Screen change

Choose the screen change in either of two places: the **Screen change** card on the start page or the **Settings → Screen change** tab. They hold the same settings. The small preview beside the choices plays a kind as soon as you choose it. **Preview** plays it again.

| Kind | Movement |
|---|---|
| Flip (card), Flip up | The window turns over like a card, sideways or top to bottom |
| Cube, Cube up | The two screens are faces of a cube that turns sideways or upwards |
| Carousel | Both screens ride round a large wheel |
| Door | The start page swings open like a door |
| Swing | The start page swings down from its top edge |
| Page turn | The start page is turned like a book page |
| Fold | The start page folds down and the editor unfolds |
| Zoom through | The start page flies past you and the editor rises from the depth |
| Tilt back | The start page tips back and drops away |
| Spin away | The start page spins away into the distance |
| Slide | The screens slide sideways with depth |
| Random | Another kind each time |
| None | No movement; the editor appears at once |

These settings go with the kind:

- **Speed**: press very slow (1.8 s), slow, normal, fast or very fast (0.25 s).
- **Change duration**: sets the exact time, from 0.2 to 2 seconds in 50 ms steps.
- **Speed curve**: smooth, soft, snappy, spring or even.
- **Depth**: near (strong 3D), normal or far (gentle).
- **Also when going back**: when this is off, the return to the start page does not move.
- **Screen change card on the start page** (in the settings window): shows or hides the start page's card.

### Drag and drop

Drag a file from Explorer or Finder onto the window to open it. Drop a picture on a document you are editing and it is inserted at that spot.

## The window

| Area | What it does |
|---|---|
| Menu bar | File, Edit, Insert, Format, Table, Review, View, Help |
| Toolbar | Frequent commands (icons; hover for the name and shortcut) |
| Format bar | Style, font, size, bold, italic, underline, colours, alignment, lists |
| Document tabs | The open documents; a dot marks one with unsaved changes |
| Ruler | Drag margins and indents |
| Left panel | Outline (headings), page thumbnails, find results |
| Right panel | Format, Layout, Document and Review inspectors |
| Status bar | Page, words, language, track changes, zoom, a resize grip |

Open and close the panels with the toolbar buttons or the **View** menu, and drag the edge between panels to resize them. The window's place and size and the panel layout are kept for next time. The window never gets narrower than its toolbar.

## Files

### Formats MyDocs opens

| Kind | Extensions |
|---|---|
| MyDocs document | `.mdoc` |
| Word | `.docx`, `.docm`, `.dotx`, `.doc` (97–2003) |
| Rich text, OpenDocument | `.rtf`, `.odt`, `.ott` |
| Pages | `.pages` (body text and preview picture) |
| Web, Markdown, text | `.html`, `.htm`, `.md`, `.txt` |
| Spreadsheets | `.csv`, `.tsv`, `.xlsx`, `.xls`, `.ods` (one table per sheet) |
| Presentations | `.pptx`, `.ppt`, `.odp` (a title and content per slide) |
| E-books | `.epub` |
| Pictures | `.png`, `.jpg`, `.gif`, `.bmp`, `.webp`, `.svg` |

### Saving and exporting

- **Save** (Ctrl+S) keeps the document's format. Files MyDocs cannot write back, such as spreadsheets and slides, ask for a format when saved.
- **Save as** (Ctrl+Shift+S) offers `.mdoc`, `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, `.epub` and `.dotx`.
- **Export** offers the same formats plus PDF. A PDF is made from the print window, after its preview.
- **Autosave**: set the interval in minutes in **Settings → Files**.
- `.mdoc` is MyDocs's own format. It keeps everything: styles, headers and footers, comments, notes, tracked changes and page setup. The installer gives `.mdoc` files the MyDocs icon, and a double-click opens them in MyDocs.

### Printing

**File → Print** (Ctrl+P) opens the print window. Choose the printer, the number of copies and the page range, check the preview, then print or save as PDF.

## Editing

### Character formatting

Bold (Ctrl+B), italic (Ctrl+I), underline (Ctrl+U), strikethrough, superscript, subscript, small caps and all caps (Ctrl+Shift+A).

- **Font and size:** choose them on the format bar. Ctrl+] and Ctrl+[ change the size one step at a time.
- **Text colour and highlight:** use the colour buttons.
- **Format painter** (Ctrl+Shift+C) copies formatting onto other text. **Clear formatting** (Ctrl+Space) removes all character formatting.
- **Format → Change case** switches text to UPPER, lower, Title Case or Sentence case.

### Paragraphs

- Alignment: left (Ctrl+L), centre (Ctrl+E), right (Ctrl+R) and justify (Ctrl+J).
- Indent (Ctrl+M) and outdent (Ctrl+Shift+M). Dragging the triangles on the ruler sets the first-line, left and right indents. Snapping to the ruler's marks is on; hold Alt while dragging to turn it off.
- Line spacing, spacing before and after, shading, borders, start on a new page and right-to-left are on the **Format** tab of the right panel.

### Styles

The styles are Normal, Heading 1–6, Title, Subtitle, Quote, Intense quote, Code and Caption. Headings show in the outline in the left panel and in the table of contents. The style list is at the start of the format bar.

### Lists

- **Kinds:** bullets (Ctrl+Shift+L), numbering and checklists.
- **Turning a list off:** press the same button again and the list goes back to plain paragraphs.
- **Levels:** in a list, Tab and Shift+Tab change the level.
- **Markers and numbering:** the right panel sets the marker (circle, square, numbers, roman numerals, letters, Korean letters and more) and the start number.
- **Checklists:** click a box to tick it.

### Find and replace

- **Commands:** find (Ctrl+F), replace (Ctrl+H), find next (F3) and find previous (Shift+F3).
- **Options:** match case, whole words and regular expressions.
- **Results:** every match is highlighted and also listed in the left panel.
- **Undo:** one undo reverts a whole **Replace all**.

### Undo

Every edit can be undone with Ctrl+Z and redone with Ctrl+Y. That covers typing, formatting, tables, page setup, comments and accepting or rejecting changes.

## Insert

| Item | What it is |
|---|---|
| Page break (Ctrl+Enter) | What follows starts on a new page |
| Horizontal line | A divider between paragraphs |
| Table | Pick rows × columns in the menu's grid, or type the numbers in **Insert table** |
| Picture | From a file, by drag and drop, or by pasting |
| Shapes | Rectangle, rounded rectangle, ellipse, triangle, diamond, arrow, star, callout, line, text box |
| Equation | LaTeX-like input (`x^2`, `\frac{a}{b}`, `\sqrt{x}`, Greek letters) |
| Symbol | Symbols such as ©, ®, →, ① |
| Link (Ctrl+K), bookmark, cross-reference | Jump within the document or out of it |
| Footnote (Ctrl+Alt+F), endnote (Ctrl+Alt+D) | Numbered automatically, shown at the page foot or the document end |
| Comment (Ctrl+Alt+M) | A remark attached to the selected text |
| Table of contents | Made from the headings, with page numbers; **Update table of contents** remakes it |
| Header and footer | With fields such as the page number, the page count and the date |
| Fields | Page, pages, date, time, title, author, file name |

Click a picture or shape to show its frame and handles. Drag a handle to resize it. In the right panel you can set:

- the size;
- the wrapping: in line, left, right or centred;
- the fill and line colours;
- the alternative text.

## Tables

With the caret in a table, the **Table** menu and the right panel can:

- Insert rows above or below, and columns left or right. Delete a row, a column or the whole table.
- Merge a cell with the one to its right or below. Split a cell.
- Sort by the caret's column, ascending or descending. Numbers sort as numbers.
- Set the table style (plain, grid, striped, header, dark, colourful, minimal), borders, cell shading, vertical alignment and column widths.

In a table, Tab moves to the next cell; in the last cell it adds a row. Shift+Tab moves back one cell.

**Text to table** turns lines separated by commas or tabs into a table.

## Page setup

Use **Format → Page** or the **Layout** tab of the right panel.

- Paper: A3, A4, A5, B4, B5, Letter, Legal, Tabloid, Executive.
- Orientation: portrait or landscape.
- Margins: normal, narrow, moderate, wide, mirrored or your own. Dragging the margin edges on the ruler changes them too.
- Columns (1–3) and the gap between them, the page colour and line numbers.
- Headers and footers: a different first page. Double-click the top or bottom margin of a page to edit its header or footer.

## View

- **Print layout** shows the document page by page. This is the default.
- **Web layout** drops page breaks and fits the text to the window.
- **Focus mode** (F11) hides the menus and panels and leaves only the text. Esc leaves it.
- **Zoom** has several controls:
  - Ctrl+mouse wheel;
  - Ctrl+Alt+= and Ctrl+Alt+-;
  - 100 % (Ctrl+0);
  - fit width and fit page.
- **Formatting marks** show paragraph ends, spaces and page breaks.
- **Themes:** the palette button on the toolbar picks a light or dark theme. Settings can make your own.
- **Language:** Korean or English. A change redraws the whole window at once.

## Review

### Track changes

Turn it on with **Review → Track changes** (Ctrl+Shift+E).

- **What is marked:** typed text shows underlined and coloured, and deleted text stays with a strikethrough.
- **Author and time:** each change records its author and time. The author's name is set in **Settings → Document**.
- **Accepting and rejecting:** accept or reject changes one at a time or all at once, and step to the next or previous change.
- **The list of changes:** it is on the **Review** tab of the right panel.

### Comments

Select text and choose **Comment** (Ctrl+Alt+M) to attach a remark. On the Review tab you can reply to a comment, mark it resolved or delete it. Clicking a comment jumps to its text.

### Spelling and word count

The spelling check uses the system dictionary (**Review → Spelling**). **Word count** (Ctrl+Shift+G) shows pages, words, characters with and without spaces, paragraphs and lines.

## Document properties

**File → Document properties** holds the title, subtitle, author, company, keywords and description. Fields use these values, and so do the exported files (Word, ODT, EPUB, HTML).

## Settings

**Edit → Settings** (Ctrl+,) opens the settings window, which has a fixed size.

| Tab | What it holds |
|---|---|
| General | Language, status bar, panels, ruler, formatting marks, view, zoom, spelling, smart quotes |
| Appearance | Theme (system, custom, 20 dark, 20 light), the window's font and font size |
| Custom | Your own theme colours |
| Document | New documents' paper, font and font size, units (mm, cm, in, pt), author, track changes |
| Files | Default save format, autosave interval, reopen the last documents |
| Start page | Show the start page, the number of recent files, the moving background and its speed, card opacity |
| Screen change | The kind (15 of them) with a preview, duration, speed curve, depth, also when going back, the start page's card |

## Keyboard shortcuts

**Help → Keyboard shortcuts** lists them all. These are the common ones:

| Shortcut | Command |
|---|---|
| Ctrl+N / Ctrl+O / Ctrl+S | New / Open / Save |
| Ctrl+P | Print |
| Ctrl+W | Close the document |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Ctrl+F / Ctrl+H / F3 | Find / Replace / Find next |
| Ctrl+G | Go to page |
| Ctrl+B / Ctrl+I / Ctrl+U | Bold / Italic / Underline |
| Ctrl+] / Ctrl+[ | Larger / smaller text |
| Ctrl+L / Ctrl+E / Ctrl+R / Ctrl+J | Align left / centre / right / justify |
| Ctrl+Shift+L | Bullets |
| Ctrl+M / Ctrl+Shift+M | Indent / outdent |
| Ctrl+Enter | Page break |
| Shift+Enter | Line break (same paragraph) |
| Ctrl+K | Link |
| Ctrl+Alt+F / Ctrl+Alt+D | Footnote / endnote |
| Ctrl+Alt+M | Comment |
| Ctrl+Shift+E | Track changes |
| Ctrl+Shift+G | Word count |
| Ctrl+0, Ctrl+wheel | 100 %, zoom |
| F11 | Focus mode |
| F1 | The guide |
| Ctrl+, | Settings |

## Troubleshooting

- **A file does not open:** password-protected Office files and damaged files cannot be opened. The notice says why.
- **Fonts look different:** a font the document names but this computer lacks is shown with a similar one. The original font name is kept when saving.
- **A document looks slightly different in Word:** MyDocs writes these to Word files:
  - paragraphs and character formatting;
  - tables and pictures;
  - headers and footers;
  - notes, comments and tracked changes.

  Word-only features (macros, form controls and the like) are read as text.
- **Settings back to their defaults:** press **Reset** at the bottom of the settings window.
