# MyOmniDocs — User's Guide

The full guide and a step-by-step tutorial are in two languages:

| | English | 한국어 |
|---|---|---|
| User's guide | [doc/UsersGuide.en.md](doc/UsersGuide.en.md) | [doc/UsersGuide.md](doc/UsersGuide.md) |
| Tutorial | [doc/Tutorial.en.md](doc/Tutorial.en.md) | [doc/Tutorial.md](doc/Tutorial.md) |

Inside the app, **Help → User guide** (F1) shows the guide in a window of its own. The window has a contents list, a text size control and a language switch, and the guide can be printed from it.

## First steps

1. **Start.** The start page offers new documents of every kind, files to open, recent files and templates (documents, spreadsheets and presentations). Choosing any of them moves the window in 3D to the editor.
2. **Open a file.** Use **File → Open…** (Ctrl+O) or drag a file onto the window. Each file opens in a tab, in the editor that fits it:
   - documents (DOCX, DOC, HWP, HWPX, OpenDocument text, RTF, HTML, text, EPUB) in the word processor;
   - spreadsheets (XLSX, XLS, OpenDocument spreadsheets, CSV, TSV) in the spreadsheet editor;
   - presentations (PPTX, PPT, OpenDocument presentations) in the presentation editor;
   - PDF files in the PDF editor;
   - diagrams and drawings (MDG, VSDX) in the diagram editor;
   - Markdown files (MD) in the Markdown editor.
   - LaTeX files (TEX, BIB, STY, CLS) in the LaTeX editor.
3. **Make a new one.** In a document, **File → New document** (Ctrl+N), or **File → New of another kind → New spreadsheet**, **New presentation**, **New PDF**, **New Diagram**, **New Markdown document** or **New LaTeX document**. In the other editors, **File → New document** holds the same seven, and Ctrl+N makes a new file of the same kind (a new document when a PDF is open).
4. **Save.** Ctrl+S keeps the file's format. **File → Save as…** chooses another one, and **File → Export as** writes a copy in another format, or PDF. A file read in a format MyOmniDocs cannot write back is saved in the editor's own format (`.odocx`, `.xlsx`, `.pptx`) the first time.

The menus, the toolbar and the side panels change with the editor of the active tab. **Undo**, **Copy**, **Find**, **Print…** and zoom work the same in every editor.

## Documents

- **Write and format.** The format bar holds the style, the font and the size. The right panel holds everything else about the selected text, paragraph, table, picture or page.
- **Insert.** The **Insert** menu has tables, pictures, shapes, equations, symbols, links, footnotes, comments, captions and a table of contents.
- **Review.** Turn on **Track changes** (Ctrl+Shift+E) and add a **Comment** (Ctrl+Alt+M). Accept or reject the changes in the Review panel.
- **Save.** `.odocx`, MyOmniDocs's own format, keeps everything. **File → Export as** writes DOCX, OpenDocument text, HWPX, HWP, RTF, a document template, HTML, Markdown, text, EPUB or PDF.

## Spreadsheets

- **Type and calculate.** Type into a cell; start with `=` for a formula. **Formulas → Insert function** lists every function with its description, and **AutoSum** (Alt+=) adds a sum.
- **Format.** **Format** holds number formats, fonts, borders, alignment, merging, row height and column width, and **Conditional formatting**.
- **Data.** **Data** has **Sort ascending**, **Sort descending**, **Custom sort…**, **Filter** (Ctrl+Shift+L), **Data validation…** and the **Name manager…**.
- **Charts.** Select the data and choose **Insert → Chart…**.
- **View.** **View → Freeze panes** keeps the headings in view.
- **Save.** XLSX, OpenDocument spreadsheet, CSV or TSV; **File → Export as** also writes HTML or PDF.

## Presentations

- **Slides.** **Insert → New slide** (Ctrl+M) adds a slide; **New slide with layout** picks one of nine layouts.
- **Content.** The **Insert** menu has text boxes, shapes, lines, arrows, pictures, tables, charts, links and slide numbers.
- **Design.** **Design → Theme** changes the colors and fonts of every slide; the background, the slide size and the layout are in the same menu.
- **Movement.** **Slide show → Transition** and **Animation** open their panels.
- **Show.** **Slide show → Slide show from beginning** (F5) or **Slide show from current slide** (Shift+F5). Esc ends the show.
- **Save.** PPTX, OpenDocument presentation, slide show (`.ppsx`) or presentation template (`.potx`); **File → Export as** also writes PDF.

## PDF

- **Read.** Scroll the pages, select and copy text, and find words with Ctrl+F. The left panel shows the pages and the bookmarks.
- **Annotate.** The **Annotate** menu has **Highlight**, **Underline**, **Strikethrough**, **Squiggly underline**, **Sticky note**, **Text box**, **Pen**, shapes, **Stamp**, **Redact** and **Eraser**.
- **Pages.** The **Pages** menu inserts, duplicates, deletes, rotates, moves and crops pages, and adds a watermark or page numbers.
- **Tools.** **Merge PDFs…**, **Split PDF…**, **Extract pages…**, **Convert to editable document**, **Export as text (.txt)…** and **Export page as picture…**.
- **New PDF** makes a PDF from pictures.

## Diagrams

- **Quick diagrams.** Pick a kind under **Quick Diagrams** in the **Tools** tab of the left panel and write one item on each line; indent a line to put it one level down.
- **Examples.** **Insert → Diagram Examples…**, or **Diagram Examples** on the start page.
- **Draw.** Drag shapes from the **Shapes** tab and connect them with the **Connector** tool. **Auto Layout** tidies them up, **Design** changes the colors.
- **In other documents.** The **Diagrams** tools in the left panel of every editor put a diagram in place. Double-click it to edit it.
- **Save.** `.mdg` keeps everything; `.vsdx`, SVG, PNG and PDF are there too.

## Markdown

- **Write.** The text is on the left and the preview on the right. The left panel has every mark; the **View** menu shows either side alone.
- **Tables.** Put the caret in a table and use the **Table** tools. Double-click a cell in the preview to change it there.
- **Pictures.** Drop or paste them, or use **Insert pictures…**. In the preview, drag a picture to move it and drag a handle to size it.
- **Save.** Choose **links** (files in an `images` folder beside the text) or **Base64** (everything in one file).
- **Examples.** 16 of them are on the start page.

## LaTeX

- **Start.** Take one of the 20 examples on the start page (**More examples** shows 48), or **New LaTeX document**.
- **Write.** The text is on the left; the left panel and the format bar put in looks, formulas, tables and references with the packages they need.
- **Typeset.** F5 or saving. The desktop app has the engine inside; in a browser the document is shown as a web page instead.
- **Problems.** They are explained at the bottom; F8 goes to the next one.
- **Save and export.** Pictures are saved beside the `.tex` file. **Export as** makes PDF, PS, EPS, PNG, DOCX, HTML, Markdown and text.

## Moving content between editors

- **Copy and paste** works from any editor to any other: cells become tables, text becomes cells or shapes, and diagrams stay editable.
- **Insert → Insert from a File…** puts the content of another file into the current one, and asks how. Dropping a file onto an open document offers the same.

## Changing the screen change

The movement between the start page and the editor is yours to choose. It can be set in two places:

- the **Screen change** card on the start page;
- **Settings → Screen change**.

There are 13 kinds:

- flip and flip up;
- cube and cube up;
- carousel and door;
- swing and page turn;
- fold and zoom through;
- tilt back, spin away and slide.

**Random** picks a different kind each time, and **None** turns the movement off. A small preview plays the kind as soon as you pick it. You can also set:

- the speed (five presets from very slow to very fast) and the exact duration;
- the speed curve: smooth, soft, snappy, spring or even;
- the depth: near, normal or far;
- whether it also plays when going back to the start page.

## Getting help

- **Help → Keyboard shortcuts** lists every shortcut.
- Hover over any toolbar button for its name and shortcut.
- **Settings → Reset to defaults** brings every setting back to its default.
