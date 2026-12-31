# MyLaTeX User's Guide

MyLaTeX is an editor for LaTeX documents that shows the typeset pages beside the text. A typesetting engine comes with it, so TeX need not be installed. Korean documents are typeset as they are.

If you are new here, start with [Help → Tutorial in the editor]. It leads you through the steps on a practice document.

## 1. The start page

![The start page](images/en/start.png)

- **Start**: what you need most often, such as a new document, opening a file, packages and the AI connection.
- **Recent documents**: what you opened before. One click opens it again.
- **48 examples**: papers, formats of Korean and international journals (IEEE, ACM, Elsevier, Springer LNCS, APS), reports, exams, a CV, a poster, slides and more. A click makes a new document from one, so change it as you like.

You can also drop files onto the window: `.tex`, `.zip` (a project), `.pdf`, `.ps` and `.eps`. The cards and the background are chosen in the settings under **Start page**.

### A new document

![A new document](images/en/templates.png)

In **New document** (Ctrl+N) choose an example, then give the language, name, title and author. The title and the author are written into the document.

A document is a folder. Its texts, pictures and sources are kept together in it. The folder is called a **project**.

## 2. The window

![The editor](images/en/window.png)

| Where | What it does |
|---|---|
| Top | The menus and two tool bars. Rest the pointer on a button to see its name and keys |
| Left, **Tools** | Structure, files, insert, formulas, signs, labels and references, pages, find |
| Middle | The text and the preview |
| Right, **Properties** | Properties of what the caret is in, sources, the document, the AI assistant |
| Bottom | Problems, the log, earlier versions, statistics |

Each panel has a button to fold it. Drag a border to change a width. **Focus mode** (F11) leaves only the text.

### Structure

![Structure](images/en/outline.png)

This tab is open at first. It lists the headings, figures, tables and numbered formulas. Click one to go there. A document made of several files is shown as a whole.

### Insert

![Insert](images/en/tools.png)

Buttons for the look of letters, headings, lists, figures and tables, references, boxes, code and more. A package that is needed is added to the preamble by itself.

### Properties

![Properties](images/en/properties.png)

Put the caret into a heading, table, figure, formula or list to see its properties. What you change here changes the text. When you rename a label, the places that refer to it can be changed, too.

### The right-click menu

![The right-click menu](images/en/context.png)

It has only the commands that fit the place: rows and columns in a table, formula commands in a formula.

## 3. Writing

- Begin a command and a **list to complete it** appears. Ctrl+Space opens it by hand
- Select words and press **B** or *I* to wrap them, as in `\textbf{…}`. Press again to take it away
- Choose **chapter, section, subsection** in the list at the left of the tool bar
- **F12** goes to what a `\ref`, `\cite` or `\input` names
- **Find** (Ctrl+F) and **Replace** (Ctrl+H) can search every file of the project
- **Tidy the source** (Alt+Shift+F) indents the text and lines up the `&` of tables

Environments that are not closed, missing labels and labels used twice are shown under **Problems** even before typesetting.

### Table of characters

![Table of characters](images/en/symbols.png)

The **table of characters** (Ctrl+F10) finds characters by name or Unicode number.

## 4. Formulas

### The formula editor

![The formula editor](images/en/formula.png)

In the **formula editor** (Ctrl+Alt+E) you write a formula as it looks. The signs and shapes used most are always at the top.

| You type | You get |
|---|---|
| `x^2` | a superscript |
| `x_1` | a subscript |
| `a/b` | a fraction; what stands before the slash goes on top |
| `sqrt` and a space | a root |
| `alpha` and a space | the Greek letter α |
| `sum` or `int` and a space | a sum or an integral with its limits |
| `<=`, `!=`, `->` | ≤, ≠, → |
| Tab | the next place |
| Enter | a new line |

- The groups at the left have operators, brackets, matrices, arrows and accents. Drag to choose the size of a **matrix**
- You can change the LaTeX in the lower field, and the formula above follows
- At the top right choose a formula in the text, by itself or with a number
- A formula can be copied or saved as LaTeX, a picture or a PDF
- **Insert, write another** puts in several formulas without closing the window

Open it with the caret in a formula of the document to change that formula.

### The Formulas tab

![The Formulas tab](images/en/formulas-tab.png)

The buttons of the **Formulas** tab put shapes straight into the text. The **Signs** tab has Greek letters, relations, operators and arrows.

## 5. Tables and pictures

### Tables

![A new table](images/en/table.png)

Press the **table** button and write into the cells. Cells copied from a spreadsheet can be pasted. Choose the lines, header rows, alignment, merged cells, caption and label. The LaTeX is shown below.

Use **Table → Open in the table editor** for a table that is already there. Rows and columns can also be added and deleted in the Table menu and the right-click menu.

### Pictures

![A figure](images/en/picture.png)

PNG, JPG, PDF, **EPS**, PS, SVG, GIF and WebP all work. Choose a file with the button, drop it onto the text or paste it. The picture is copied into the project. A format that LaTeX cannot read is converted by itself. Its width, caption and label are in the properties.

## 6. Sources

![Add a source](images/en/source.png)

In **Add a source** choose the kind and fill in the fields. BibTeX copied from a website can be pasted. The sources are kept in a `.bib` file.

![Sources](images/en/sources.png)

Click a source in the **Sources** tab at the right to put in its `\cite`. Only the sources that are cited are printed.

## 7. Typesetting and the preview

**Typeset** (F5) makes the PDF. It also happens whenever you save. In the settings under **Typesetting** you can have it happen as you type, or only with F5.

It uses what you have typed, saved or not. **Typesetting never saves your files.**

- Double-click a page to go to its place in the text. **Show this line in the preview** (Ctrl+Alt+J) goes the other way
- Words on the pages can be selected and copied. **Choose an area** copies a part of a page as a picture
- The button in the tool bar or Ctrl+Alt+P switches the preview on and off
- Contents, references, sources and the index are settled in one go, however many runs that takes

### The preview window

![The preview window](images/en/preview-window.png)

**Preview in its own window** (Ctrl+Alt+W) moves it into a window, for example on a second screen.

- The pages grow and shrink with the window
- Drag an empty place of the title row to move the window. Drag the dots at the bottom right to resize it
- Its buttons typeset, print, turn pages and zoom
- The status bar shows the state, the page, the paper size and the zoom
- Closing the window switches the preview off. The button in the tool bar brings it back

### Problems

![Problems](images/en/problems.png)

Errors and warnings are listed under **Problems** with an explanation. Click one to go to its line. **F8** goes to the next one. What the engine wrote itself is under **Log**.

### Documents of several files

If the document is divided with `\input` or `\include`, you can typeset from any of its files: the main file is found by itself. If the wrong one is found, choose **Typeset from this file**.

### Engines

![Typesetting settings](images/en/engine.png)

The default is Tectonic (of the XeTeX family), which comes with the program. If TeX Live or MiKTeX is installed, you can also choose pdfLaTeX, XeLaTeX or LuaLaTeX. A first line `% !TeX program = lualatex` chooses the engine for one document.

## 8. Fonts

![Fonts](images/en/fonts.png)

**Fonts** (Alt+L) lists the fonts installed on the computer. Choose them for the text, sans serif, monospaced, formulas and Korean separately. If words are selected, only those are changed.

- NanumMyeongjo and NanumGothic come with the program
- Font files in a folder `fonts` of the project work, too. This is the safe way for a document that goes to another computer
- On the web, the fonts are those of the server

When a text has Korean letters but no Korean package, `kotex` is added by itself.

## 9. Packages

![Packages](images/en/packages.png)

A package that is missing is downloaded and installed while typesetting. Under **Packages** in the settings you manage them yourself.

- **Installed**: see, remove, reinstall or try a package
- **Catalogue**: find packages by name, purpose or file name and install them. Press **Renew the catalogue** once at first
- **Add a file**: put in `.sty` or `.cls` files of your own, or a ZIP

On a server only the administrator changes packages.

## 10. Saving, closing, earlier versions

**Save** (Ctrl+S) saves this text, **Save all** every open one.

![Save the changes?](images/en/closing.png)

If you close a tab or the program with changes that are not saved, you are asked whether to save them. **Cancel** keeps it open. If the program ended unexpectedly, unsaved text can be brought back the next time you open the file.

On the web everything is saved as you write.

The **Earlier versions** tab at the bottom compares an earlier text with this one and brings it back. Deleted files can be restored there, too.

### Progress

![Progress](images/en/progress.png)

When opening, saving, exporting or typesetting takes a while, a card shows how far it is. Typesetting can be stopped there.

## 11. Exporting

![Export](images/en/export.png)

Choose a format in **File → Export**.

| Format | Good to know |
|---|---|
| PDF | Exactly as typeset |
| PostScript (PS) | You can choose pages. Pages with transparency go in as pictures |
| EPS | One page as a picture; its empty edges can be cut off |
| PNG | One file for each page, 96 to 600 dpi |
| Word (DOCX) | Headings, lists, tables, footnotes, references and formulas become Word's own. Formulas can be edited in Word |
| HTML | One file with its pictures inside |
| Markdown | Formulas stay as `$…$` |
| Plain text | The words without commands |
| ZIP | The whole project |

Word, HTML and Markdown carry the contents over, so their pages do not look exactly like the PDF. Drawings made with TikZ are typeset and go in as pictures. You are told about pictures that could not be carried over.

Open a Markdown file and choose **Turn into LaTeX** to make a LaTeX document of it. PS and EPS files can be opened and viewed.

## 12. Printing

![Printing](images/en/print.png)

**Print** (Ctrl+P) has the printer, copies, colour, both sides, pages, paper, orientation, scaling, margins, several pages on a sheet, booklets, borders and a watermark. The right side shows the sheets as they will be printed. **Save as PDF** writes them into a file.

On the web, the finished PDF goes to the browser's print function.

## 13. The AI assistant

![The AI assistant](images/en/ai.png)

Write what you want in the **AI assistant** tab at the right. The assistant changes the text, typesets it and mends the errors. It asks before it changes something, and its changes can be undone.

![AI connection](images/en/ai-settings.png)

In the settings under **AI** choose a service and a model and give the API key. Claude is the default. Other services and models on your own computer work, too. The key is kept in the password store of the system. On the web it is remembered only while the tab is open.

What the assistant needs of your document is sent to the service you chose.

On the desktop, **Links** in the settings lets other AI programs use MyLaTeX (MCP).

## 14. Writing together (web)

With the web server, several people can write in the same text at once. You see the carets of the others with their names.

- **File → Share** adds users or makes a link to invite people, who **may edit** or **may read**
- A link can be renewed or switched off. The old one then no longer works
- The administrator manages the users in **Tools → Account**

[The server guide](Server.en.md) tells how to start the server.

## 15. Settings

![Settings](images/en/settings.png)

Language (Korean, English), size of the window's contents, themes, the font of the editor, typesetting, packages, AI, the start page and transitions. Changes take effect at once.

## 16. Shortcuts

![Shortcuts](images/en/shortcuts.png)

All of them are in **Help → Shortcuts** (Ctrl+F1).

| Keys | What they do |
|---|---|
| Ctrl+N, Ctrl+O, Ctrl+S | New document, open, save |
| F5, Shift+F5 | Typeset, stop |
| Ctrl+Alt+P, Ctrl+Alt+W | Preview on/off, in a window |
| Ctrl+Alt+J | This line in the preview |
| Ctrl+Alt+E | Formula editor |
| F8, Shift+F8 | Next problem, previous problem |
| F12 | Go to what it names |
| Ctrl+P | Print |

## 17. When something goes wrong

| What you see | What to try |
|---|---|
| A package is not found | Check the network and the setting that keeps the program off it |
| Korean letters are missing | See in **Fonts** whether the chosen font has Korean letters |
| A change does not show | Choose **Typeset from the beginning** |
| Typesetting does not end | Stop it with Shift+F5. The settings have a time after which it stops by itself |
| References are printed as `??` | Look for the missing label under **Problems** |
| The engine behaves oddly | Press **Empty the cache** under **Packages** in the settings. It is fetched again with the next typesetting |
