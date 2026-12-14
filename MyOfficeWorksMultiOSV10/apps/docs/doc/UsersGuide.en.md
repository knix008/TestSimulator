# MyOfficeWorks Create documents User's Guide

Create documents is one of the four functions of MyOfficeWorks 1.0.0 (Create documents, Create presentations, Create charts and Create diagrams). It is a document editor for Windows, macOS, Linux and the web browser. It combines a word processor's page-by-page editing with documents you start straight from a template. A document engine written in Rust (docscore) reads and writes every file. It runs inside the desktop app, and in the browser the same engine runs as WebAssembly.

## Getting started

MyOfficeWorks opens on its start screen. The welcome window, too, shows only on that start screen when the program starts. Choose **Create documents** there and a new document opens at once; Create documents has no start page of its own. Choose a file and that document opens. Examples are opened from the **Examples** card of the MyOfficeWorks start screen.

- **New document**: **File → New document** (Ctrl+N).
- **New from template**: **File → New from template** holds 32 templates: documents such as blank, report, résumé, minutes, invoice, flyer and certificate, six letters and four postcard-size cards (birthday, thank-you, invitation, season's greetings). The templates other than letters and cards come with pictures and tables, ready to change.
- **Recent documents**: **File → Recent documents**. Files that no longer exist drop out on their own.

While editing, **Home** (the house button) in the title row, or **View → Start page**, goes back to the MyOfficeWorks start screen. Closing the last document goes back there too. The 3D screen change between the start screen and the editor is set in the start screen's settings (the **Screen change** tab) and is shared by every function.

### Drag and drop

Drag a file from Explorer or Finder onto the window to open it. Drop a picture on a document you are editing and it is inserted at that spot.

## The window

![The editor](images/en/editor.png)

| Area | What it does |
|---|---|
| Menu bar | File, Edit, Insert, Format, Table, Review, View, Help |
| Toolbar | Frequent commands (icons; hover for the name and shortcut) |
| Format bar | Style, font, size, bold, italic, underline, colours, alignment, lists |
| Document tabs | The open documents; a dot marks one with unsaved changes |
| Rulers | A horizontal ruler above the pages and a vertical one beside them (each page measured from its top margin, its top and bottom margins shaded). The mouse position shows as a red line on both. Drag margins and indents on the horizontal ruler. The **Ruler** button on the format bar (or View › Ruler) turns them on and off |
| Left panel | Outline (headings), page thumbnails, find and replace, Insert (tools, symbols, emoji, icons, shapes) |
| Right panel | Format, Layout, Document and Review inspectors |
| Bottom panel | History (undo steps), comments, problems (empty headings, pictures without alt text, broken links …), statistics |
| Status bar | Page, words, language, track changes, zoom, a resize grip |

![Statistics in the bottom panel](images/en/bottom.png)

Open and close the panels with the three buttons at the right of the title bar (left, bottom, right) or the **View** menu; the fold button in a panel’s header folds it too, and drag the edge between panels to resize them. The window's place and size and the panel layout are kept for next time. The window never gets narrower than its toolbar. These buttons are blue and use the same picture in every function of MyOfficeWorks: a window outline with the panel's part shaded.

## Files

### Formats Create documents opens

| Kind | Extensions |
|---|---|
| Create documents document | `.mdoc` |
| Word | `.docx`, `.docm`, `.dotx`, `.doc` (97–2003) |
| Rich text, OpenDocument | `.rtf`, `.odt`, `.ott` |
| Pages | `.pages` (body text and preview picture) |
| Web, Markdown, text | `.html`, `.htm`, `.md`, `.txt` |
| Spreadsheets | `.csv`, `.tsv`, `.xlsx`, `.xls`, `.ods` (one table per sheet) |
| Presentations | `.pptx`, `.ppt`, `.odp` (a title and content per slide) |
| E-books | `.epub` |
| Pictures | `.png`, `.jpg`, `.gif`, `.bmp`, `.webp`, `.svg` |

### Saving and exporting

- **Save** (Ctrl+S) keeps the document's format. Files Create documents cannot write back, such as spreadsheets and slides, ask for a format when saved.
- **Save as** (Ctrl+Shift+S) offers `.mdoc`, `.docx`, `.odt`, `.rtf`, `.html`, `.md`, `.txt`, `.epub` and `.dotx`.
- **Export** offers the same formats plus PDF. A PDF is made from the print window, after its preview.
- **Autosave**: set the interval in minutes in **Settings → Files**.
- `.mdoc` is the own format of Create documents. It keeps everything: styles, headers and footers, comments, notes, tracked changes and page setup. The MyOfficeWorks installer gives `.mdoc` files a document icon, and a double-click opens them in Create documents of MyOfficeWorks.

### Printing

![The print window: settings on the left, the preview on the right](images/en/print.png)

**File → Print** (Ctrl+P) opens the print window. Choose the printer, the number of copies and the page range, check the preview, then print or save as PDF. **Print** is also in the right-click menu of the text and of a tab.

What the print window sets:

- **Printer:** copies, collate (from two copies), pages per sheet (1, 2, 4, 6, 9, 16), two-sided, colour or grey. With **System print dialog** these are chosen in that dialog.
- **Page setup:** the document's own page setup, or the paper, orientation and margins (top, bottom, left, right each) set here. A **gutter** adds room for binding on the inside edge; with **mirror margins** the inside is the left edge on odd pages and the right edge on even ones.
- **Header and footer:** where the page number goes and how it reads, the header and footer text (title, date, both, or your own text), their size, and **Nothing on the first page** (a title page).
- **Layout:** scale, backgrounds, which pages (all, odd, even, a list).

The preview shows each page with its real margins (gutter and mirroring included) and its header and footer, one sheet at a time, with no scroll bars inside the pages.

## Editing

### Character formatting

![The Format panel changes the selected text](images/en/format.png)

Bold (Ctrl+B), italic (Ctrl+I), underline (Ctrl+U), strikethrough, superscript, subscript, small caps and all caps (Ctrl+Shift+A).

- **Font and size:** choose them on the format bar. Ctrl+] and Ctrl+[ change the size one step at a time.
- **Text colour and highlight:** use the colour buttons.
- **Format painter** (Ctrl+Shift+C) copies formatting onto other text. **Clear formatting** (Ctrl+Space) removes all character formatting.
- **Format → Change case** switches text to UPPER, lower, Title Case or Sentence case.

### Paragraphs

- Alignment: left (Ctrl+L), centre (Ctrl+E), right (Ctrl+R) and justify (Ctrl+J).
- Indent (Ctrl+M) and outdent (Ctrl+Shift+M). Dragging the triangles on the ruler sets the first-line, left and right indents. Snapping to the ruler's marks is on; hold Alt while dragging to turn it off.
- Line spacing is set in the line spacing field of the format bar. Type a number of lines (0.5 to 5), change it a tenth of a line at a time with ↑ and ↓ in the field, or pick 1, 1.15, 1.5, 2, 2.5 or 3, **Wider** or **Narrower line spacing** from the ▾ menu. **As the style** in the menu goes back to the paragraph style's spacing. A paragraph without its own spacing has 1.15 lines.
- A line is as tall as Word makes it in that font. A Korean font such as Malgun Gothic has taller lines than a Latin one. A font on this computer that is not in the list is measured the way Word works it out. Where a paragraph mixes fonts, each line is as tall as its tallest font, as in Word. So the lines in the editor fall where they do in other word processors.
- Spacing before and after, shading, borders, start on a new page and right-to-left are on the **Format** tab of the right panel (line spacing is there too).

### Tab stops

Tab puts a tab in the text. The text after it lines up at the paragraph's next tab stop. Without stops of its own, a paragraph has one every 12.7 mm (36 pt).

- **Format → Paragraph → Tabs…** (or the Tab stops row of the right panel) lists the stops of the selected paragraphs. Each stop has:
  - a position, measured from the left margin;
  - an alignment: **Left** (the text starts there), **Center**, **Right** (the text ends there) or **Decimal** (the decimal point sits there);
  - a leader that fills the gap: dots, hyphens or a line.
- **On the ruler:**
  - the stops show below the ticks;
  - a click on the ruler adds a stop of the kind the button at the ruler's left end shows (click the button to change it);
  - drag a stop to move it, or drag it off the ruler to remove it.
- Word files keep the tab stops.
- **Keep with next** puts a paragraph on the same page as the one after it (headings always are). **Keep lines together** never splits a paragraph over two pages.
- **Drop cap** (Format → Paragraph) makes the first letter of a paragraph 2–5 lines tall. Word files keep it.

### AutoCorrect and AutoFormat

As you type, Create documents corrects some things on its own. Each kind can be turned off on the **Typing** tab of the settings.

- **Symbols:**
  - `(c)` → ©, `(r)` → ®, `(tm)` → ™
  - `...` → …
  - `->` → →, `<-` → ←, `=>` → ⇒
  - `!=` → ≠, `+-` → ±
  - `1/2` → ½
- **Dashes:** `word--word` becomes an em dash (—). ` -- ` becomes an en dash (–).
- **Smart quotes** (when on): " and ' become “ ” and ‘ ’.
- **Automatic lists** at the start of a paragraph:
  - `1. ` or `a) ` starts a numbered list;
  - `* ` or `- ` starts a bulleted list;
  - `[ ] ` starts a checklist.
- **Automatic links:** a web address followed by a space becomes a link.
- **Capitalize sentences** (when on): the first letter of a sentence becomes a capital.

### Styles

The styles are Normal, Heading 1–6, Title, Subtitle, Quote, Intense quote, Code and Caption. Headings show in the outline in the left panel and in the table of contents. The style list is at the start of the format bar.

You can change how a style looks. Every paragraph of that style changes with it.

- **Format → Styles → Modify style…** changes the style of the paragraph the cursor is in:
  - font, size and colour;
  - bold, italic and underline;
  - alignment, space before and after, and line spacing.

  Fields left at "As built in" keep the built-in look. **Back to the built-in look** undoes all the changes to the style.
- **Format → Styles → Update style to match selection** gives the style the look of the paragraph the cursor is in.
- Formatting given to a paragraph itself stays on top of its style.
- Word files keep the changed styles. A Word document's own styles (for example its heading colours) are read in the same way.

### Lists

- **Kinds:** bullets (Ctrl+Shift+L), numbering and checklists.
- **Turning a list off:** press the same button again and the list goes back to plain paragraphs.
- **Levels:** in a list, Tab and Shift+Tab change the level.
- **Markers and numbering:** the right panel sets the marker (circle, square, numbers, roman numerals, letters, Korean letters and more) and the start number.
- **Checklists:** click a box to tick it.

### Find and replace

![Find and replace in the left panel](images/en/find.png)

- **Commands:** find (Ctrl+F), replace (Ctrl+H), find next (F3) and find previous (Shift+F3).
- **Options:** match case, whole words and regular expressions.
- **Results:** every match is highlighted and also listed in the left panel.
- **Undo:** one undo reverts a whole **Replace all**.

### Undo

Every edit can be undone with Ctrl+Z and redone with Ctrl+Y. That covers typing, formatting, tables, page setup, comments and accepting or rejecting changes.

### Clipboard

Cut (Ctrl+X), copy (Ctrl+C), paste (Ctrl+V) and paste as text (Ctrl+Shift+V).

- **Copying a picture, shape or equation:** select it, then copy.
  - A picture also goes on the clipboard as a PNG image, so you can paste it into other programs.
  - An equation also goes as its LaTeX text.
- **Pasting:** formatted content is used first, so text copied from Word comes in as text. If the clipboard only holds a picture, the picture comes in.
- **File → New from clipboard** makes a new document of what the clipboard holds.

## Insert

![The Insert tab of the left panel: tools#small](images/en/insert.png) ![Emoji in the Insert tab#small](images/en/symbols.png)

The left panel’s **Insert** tab (the star button) gathers the insert tools. The buttons at the top pick **Tools, Symbols, Emoji, Icons or Shapes**; a click on a group’s name folds or unfolds it (the buttons beside the search box fold or unfold them all). Typing in the search box keeps only what matches. A click puts the item at the caret; symbols and emoji you insert stay under **Recently used**. Icons go in as small pictures in the colour and size you pick.

| Item | What it is |
|---|---|
| Page break (Ctrl+Enter) | What follows starts on a new page |
| Horizontal line | A divider between paragraphs |
| Table | Pick rows × columns in the menu's grid, or type the numbers in **Insert table** |
| Picture | From a file, by drag and drop, or by pasting |
| Shapes | 40 shapes in groups: **Basic shapes** (rectangle, rounded and snipped rectangle, ellipse, triangle, right triangle, diamond, parallelogram, trapezoid, pentagon, hexagon, octagon, cross, cylinder, cube, teardrop, heart, moon, lightning, sun, cloud, wave), **Arrows** (right, left, up, down and left-right arrows, chevron, pentagon arrow), **Stars** (4, 5, 6 and 8 points), **Callouts** (rectangular and oval), **Flowchart** (terminator, document, delay) and **Lines and text boxes**. The menu and the Insert tab show a small drawing of each. A new shape goes **in front of the text** at the caret and is selected, so you can drag it or size it by its handles at once. It takes the theme's accent colour, with a line dark enough to stand out on the paper. The text in a shape sits in its middle |
| Equation | Written in LaTeX in the **equation editor** (below) |
| Symbol | Symbols such as ©, ®, →, ① |
| Link (Ctrl+K), bookmark, cross-reference | Jump within the document or out of it |
| Footnote (Ctrl+Alt+F), endnote (Ctrl+Alt+D) | Numbered automatically, shown at the page foot or the document end |
| Comment (Ctrl+Alt+M) | A remark attached to the selected text |
| Table of contents | Made from the headings, each entry joined to its page number by dots (dashes, a line or nothing in Settings). It remakes **itself** as headings are typed or changed (**Update table of contents** does it at once) |
| Caption | A numbered caption: Figure 1, Figure 2, Table 1… Each label is counted on its own. Right-click a picture, shape, equation or table → **Caption…** puts it under that object, with the right label (Figure, Table, Equation) already chosen |
| Table of figures | The captions of one label with their page numbers: a list of figures, of tables, of equations. It follows as captions are added or moved |
| Mark index entry (Alt+Shift+X) | Marks the selected word (or another entry, with a subentry if you like) for the index. The mark shows only with formatting marks on |
| Index | Every marked entry in alphabetical order with the pages it is marked on; **Update table of contents** remakes it too. Word files keep the entries (XE fields) and the index |
| Citations and bibliography → Manage sources… | The books, articles, reports and web pages the document cites. Each new source gets a tag (its name in citations) from its first author and year, e.g. *Smi20*. Write several authors as `Last, First; Last, First` |
| Citations and bibliography → Insert citation… | A citation of one source, with pages if you like, at the cursor: *(Smith, 2020, p. 12)* in APA |
| Citations and bibliography → Bibliography | The list of the sources the document cites, written in the citation style |
| Citations and bibliography → Style | APA, MLA, Chicago or IEEE: every citation and the bibliography are written again. Word files keep the sources (Word's source list), the citations (CITATION fields) and the bibliography (BIBLIOGRAPHY field) |
| Header and footer | With fields such as the page number, the page count and the date |
| Fields | Page, pages, date, time, title, author, file name |

### Equation editor

**Insert → Equation**, or the toolbar's Equation button, opens the equation editor in a window of its own. It can stay open beside the document while you work. **Close** closes it.

- **Toolbar:** the buttons along the top write LaTeX at the cursor. The tabs are Structures, Calculus, Matrices, Greek, Operators, Relations and Arrows.
  - With text selected, a button wraps it; for example, the selection becomes the top of a fraction.
  - Tab moves to the next empty `{}`.
- **Equations ready to use**, on the left:
  - **Common**: the quadratic formula, Pythagoras, Euler's identity, integrals, a matrix, the normal distribution and more;
  - **Favorites**: added with ☆ Add to favorites;
  - **Recent**: the equations you inserted.
- **Preview:** the equation is drawn as you type. Anything not understood shows in red.
- **Insert** (Ctrl+Enter) puts the equation at the cursor in the main window. The editor stays open.
- **Editing an equation:** double-click it in the document, or select it and press the toolbar's **Edit equation** button or the edit button in the right panel. The equation opens in the editor, and **Apply** changes it.
- **Deleting an equation:** select it in the document and press Delete.
- **Word files:** equations are saved as real Word equations (OMML). Equations made in Word are read back as LaTeX.

![Shapes in the Insert tab, and a shape with its eight handles#small](images/en/shapes.png)

Click a picture or shape to show its frame and **eight handles** (the four corners and the middle of each side). Over a handle the pointer becomes an arrow for the way it drags (↔, ↕, ⤡, ⤢); over the object itself, a move arrow (✥).

- A **corner handle** changes the width and the height together, a **side handle** only that side. The opposite corner or side stays where it is (an object in front of or behind the text moves as much as it grows to the left or up).
- A picture's corners keep its proportions, a shape's are free; hold **Shift** for the other way round (a picture free, a shape in proportion). For an object in front of or behind the text, **Alt** sizes it from its centre.
- Each resize is one undo step (Ctrl+Z).

In the right panel you can set:

- the size;
- the wrapping: in line, left, right or centred;
- the fill and line colours;
- the alternative text.

### Moving and placing pictures, shapes, equations and tables

- **Moving:** a picture, shape or equation in front of or behind the text (a new shape starts in front) goes anywhere on the page when you drag it, or 1 pt at a time with the **arrow keys** once selected (Shift: 10 pt). One in the text shows a blinking caret where it will land as you drag, and goes there when you let go. A text box is typed in when you click inside it, and dragged by its border (where the pointer becomes ✥). A table is dragged by the **move handle** (✥) that appears at its top-left corner when the pointer is over it; a line shows where it will land, and its caption goes with it. Esc while dragging cancels.
- **Wrap text:** right-click → **Wrap text**: in line with text, square (text wraps around), top and bottom, behind text, in front of text, and where it sits (left, centre, right). Objects behind or in front of the text can be dragged anywhere. A table is either alone on its lines or square (the text goes around it), left, centre or right. The same choices are in the right panel.
- The right-click menu's **Insert** puts in a table, picture, shape, text box, equation, symbol, caption, table of contents or table of figures at once.
- Saving as Word (`.docx`) or OpenDocument (`.odt`) keeps the placement. Equations are saved as equations that program can edit, shapes as shapes, and tables the text goes around as tables, and they come back as they were when the file is opened again.

## Tables

![A table and the menu of a cell](images/en/table.png)

**Making a table:** the ▾ beside the toolbar's table button opens a grid of squares. Press on the first square and drag to the number of rows and columns you want, then let go (or point and click): a table of that size goes in. The squares light up as you go and the size shows above ("3 × 4 table"); the grid grows when you reach its edge (up to 20 × 20). The arrow keys and Enter choose too. **Table…** under the grid asks for the numbers. A new table **fills the page width less its margins**, its columns all alike.

**Choosing and merging cells:** drag from one cell to another to choose the block of cells between them (they are shaded), or Shift+click a cell to choose from the caret's cell to it. A merged cell in the way widens the block to take it whole. With cells chosen, **Merge cells** (Table menu, right-click → Table, right panel) makes the rows and columns one cell, keeping each cell's text inside it in turn. Delete empties the chosen cells. Word and OpenDocument files keep the merged cells.

With the caret in a table, the **Table** menu and the right panel can:

- Insert rows above or below, and columns left or right. Delete a row, a column or the whole table.
- Merge the chosen cells, or a cell with the one to its right or below. Split a cell.
- Sort by the caret's column, ascending or descending. Numbers sort as numbers.
- Set the table style (plain, grid, striped, header, dark, colourful, minimal), borders, cell shading, vertical alignment and column widths.
- Size: dragging a border inside the table changes only the columns beside it (or that row). Dragging the table's **outer border** — its right edge, its bottom edge or the bottom-right corner — makes the whole table larger or smaller, and every column and row changes in the same proportion.

In a table, Tab moves to the next cell; in the last cell it adds a row. Shift+Tab moves back one cell.

**Text to table** turns lines separated by commas or tabs into a table.

## Page setup

Use **Format → Page** or the **Layout** tab of the right panel.

- Paper: A3, A4, A5, B4, B5, Letter, Legal, Tabloid, Executive.
- Orientation: portrait or landscape.
- Margins: normal, narrow, moderate, wide, mirrored or your own. Dragging the margin edges on the ruler changes them too.
- Columns (1–3) and the gap between them, the page colour and line numbers.
- Headers and footers:
  - a different first page;
  - different odd and even pages (even pages get a header and footer of their own).

  Double-click the top or bottom margin of a page to edit that page's header or footer.
- Hyphenation: words are broken with a hyphen at line ends, following the document's language.
- **Sections:** **Insert → Section break** starts a new section on a new page. Each section has its own paper size, orientation and margins.
  - The **Layout** tab of the right panel changes the section the cursor is in. It says which section that is, for example "Section 2 of 3".
  - For one landscape page among portrait ones, put a section break before and after it and turn that section to landscape.
  - Word files keep the sections. Printing and PDF use each section's paper.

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
- **Themes:** the palette button on the toolbar picks a light or dark theme. MyOfficeWorks has one theme for all its functions, so a change here changes every function. The rest, such as a random theme, is set in the start screen's settings (the **General** tab).
- **Language:** Korean or English. A change redraws the whole window at once, and every function changes with it.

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

**Read aloud** (Review menu or toolbar, Ctrl+Alt+Space) reads the selection, or the document from the cursor's paragraph to the end, with the system's voices; the word being read is highlighted. Korean text is read with a Korean voice. Press it again or Esc to stop. Reading changes nothing in the document.

## Document properties

**File → Document properties** holds the title, subtitle, author, company, keywords and description. Fields use these values, and so do the exported files (Word, ODT, EPUB, HTML).

## Settings

![The settings window](images/en/settings.png)

**Edit → Settings** (Ctrl+,) opens the settings window, which has a fixed size. It holds the settings of Create documents only.

| Tab | What it holds |
|---|---|
| General | The window's font and font size, status bar, left and right panels, ruler, formatting marks, the view at start, zoom |
| Typing | Spelling, smart quotes, AutoCorrect, automatic lists, automatic links, capitalize sentences |
| New documents | New documents' paper, font and font size, units (mm, cm, in, pt), author, track changes, the contents leader (dots, dashes, line, none) |
| Files | Default save format, autosave interval, reopen the last documents |

The note at the top of the **General** tab has an **Open common settings** button. It goes back to the MyOfficeWorks start screen and opens its settings window (Create documents closes). The common settings, shared by every function, are only there:

| Common settings tab | What it holds |
|---|---|
| General | Theme (including a random theme), language |
| Start screen | Moving background, card opacity, automatic change, arranging the cards |
| Pop-up windows | Show the welcome window at start, open it |
| Screen change | The kind of 3D effect, speed, speed curve, depth, preview |

The theme and language buttons on the toolbar and the status bar are shortcuts to these common values: a change there applies to every function.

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
| Ctrl+Alt+Space | Read aloud (again to stop) |
| Ctrl+0, Ctrl+wheel | 100 %, zoom |
| F11 | Focus mode |
| F1 | The guide |
| Ctrl+, | Settings |

## Troubleshooting

- **A file does not open:** password-protected Office files and damaged files cannot be opened. The notice says why.
- **Fonts look different:** a font the document names but this computer lacks is shown with a similar one. The original font name is kept when saving.
- **A document looks slightly different in Word:** Create documents writes these to Word files:
  - paragraphs and character formatting;
  - tables and pictures;
  - headers and footers;
  - notes, comments and tracked changes.

  Word-only features (macros, form controls and the like) are read as text.
- **Settings back to their defaults:** press **Reset to defaults** at the bottom of the settings window. It resets only the settings of Create documents; the theme and the language stay as they are.
