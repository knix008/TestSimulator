# MyOfficeWorks User's Guide

MyOfficeWorks 1.0.0 is an office program for making and editing documents, presentations, charts and diagrams.
It is one program; depending on what you make, it works as one of four **functions**.

| Function | Makes | Own file format | Also opens |
|---|---|---|---|
| Create documents | Reports, letters, books | `.mdoc` | DOCX, DOC, ODT, RTF, HTML, Markdown, text, EPUB |
| Create presentations | Slides and talks | `.spch` | PPTX, PPT, ODP |
| Create charts | Tables of data and charts | `.mychart` | XLSX, XLS, ODS, CSV, TSV, JSON, XML |
| Create diagrams | Flowcharts, org charts, networks, floor plans | `.mdg` | VSDX, VSTX, MDGT |

![The start screen](images/en/start.png)

## 1. Installing and removing

- Windows: run `MyOfficeWorks_1.0.0_x64-setup.exe`. It first asks for the installation language (한국어 or English); the installation and the first start use that language.
- The installer associates the file types above with MyOfficeWorks: double-clicking a file opens the right function.
- Remove it from Windows Settings › Apps. The uninstaller asks whether to delete your settings and recent files as well; the files you made are never deleted.

## 2. The start screen

The program starts with the start screen. It has no menus; from the top:

1. **Title row** — the program's icon, name and version (MyOfficeWorks v1.0.0) and the window buttons. Drag an empty part to move the window; double-click to maximize.
2. **Tool bar** — left: Open, the four functions (new), the user's guide, the tutorial, Arrange. Right end: random theme · choose a theme (▾) · language · settings · about. These four buttons are in the same place in every function.
3. **Cards** — Functions, Shortcuts, Recent, Examples, Screen change, Moving background. Drag a card by its handle (top left) and resize it from its bottom-right corner; **Arrange** puts them back.
4. **Status bar** — notices, the drop hint, the theme, the language and the clock.

![The start screen's tool bar](images/en/start-toolbar.png)

### Choosing a function

Click a function on the **Functions** card: its editor opens at once with a new document. The small button at the card's top right opens the function in a **new window** (the start screen stays).
Keys: `Ctrl+1` documents, `Ctrl+2` presentations, `Ctrl+3` charts, `Ctrl+4` diagrams, `Ctrl+O` open.

### Opening files

- **Open…** lists every supported format and opens each chosen file with the right function.
- The **Open a file (…)** buttons on the Shortcuts card list one function's formats.
- You can also drop files from the file manager on the start screen.
- **Recent** lists the files opened in all four functions. Missing files are dimmed and can be removed from the list.

### Examples

The **Examples** card holds 20 examples per function, 80 in all, grouped by kind (letters, business, reports…, pitches, teaching…, sales, finance…, flowcharts, org charts…).
Clicking one first changes the screen to its function, then opens the example there as an **untitled copy**: saving asks where, and the example stays as it is.

![The Examples card](images/en/start-examples.png)

### Settings

**Settings** on the tool bar opens a window with three tabs. It holds the **common settings** of the whole program: what you change there applies at once to all four functions.

| Tab | What it changes |
|---|---|
| **General** | The theme (random included) and the language |
| **Start screen** | The moving background's kind and speed, card opacity, automatic change and its interval, arranging the cards. Below them, the **Screen change**: the 3D effect when you go between the start screen and a function, or from one function to another (effect, speed, speed curve and depth). **Preview** plays it at once |
| **Pop-up windows** | Whether the **welcome window** shows when the program starts; opening it again |

**Defaults** puts back the first values of the tab you are looking at only.

![The settings window](images/en/settings.png)

The start screen's **Screen change** card sets it too: pick the effect with its buttons, and set the speed and the depth with sliders, as for the moving background (the speed is faster to the right, with the time it takes beside it). The settings window and the card share the same values.

There is one screen change for the whole program.
The menus, the tool bar and the work area move together as one piece, and no blank screen shows while they move: the screen as it was when you clicked turns straight into the new one, with no redraw in between.

![The screen change on the Start screen tab](images/en/settings-transition.png)

The **welcome window** opens over the start screen when the program starts. Click one of the four functions to make something new at once, or open the tutorial, the user's guide or the settings. Clear **Show this window at start** and it no longer opens.

#### A function's settings and the common settings

Each function's **Settings** hold only what belongs to that function (for example the documents' typing, new document and files tabs, or the charts' work area and data import). Theme, language, the start screen, pop-up windows and the screen change are not set function by function.
**Open common settings**, at the top of a function's settings window, goes back to the start screen and opens this settings window. A function's **Defaults** leaves the common settings as they are.

![A function's settings window](images/en/settings-function.png)

## 3. The frame every function shares

The four functions share one frame; only the menus and the tool bar's contents differ.

![A function's screen](images/en/frame.png)

| Place | What is there |
|---|---|
| Title row, left | MyOfficeWorks' icon, name and version. Click it for the **function switcher**. |
| Title row | **Home** (to the start screen) and the function's menus |
| Title row, right | The **panel buttons** — show/hide the left, bottom and right panels (`Ctrl+Shift+1` · `3` · `2`) — and the window buttons |
| Tool bar, right end | Random theme · choose a theme · language · settings · about (as on the start screen) |
| Middle | The editing area and its tabs |
| Left, right and bottom panels | Navigation and tools / properties / history, comments, problems, statistics… |
| Status bar | Left: position (page, slide, cell…) and zoom. Right end: theme · language · clock (where the start screen has them; click to choose a theme or switch the language) |

Drag the edge of the left or right panel to change its width. Within one function both panels have **the same minimum width** (the value itself can differ from function to function). At the narrowest the names in a panel still keep to one line, so the rows stay level.

The window keeps its size and place when you switch functions. Closing the last document of a function takes you back to the start screen.

### Copying and pasting between functions

What you copy in one function can be pasted after you switch to another.

| Copied | Pasted in | Comes in as |
|---|---|---|
| Shapes in Create diagrams | Documents · presentations | A picture |
| Shapes, pictures, tables, charts on a slide | Documents · diagrams | A picture (text boxes alone come in as text) |
| A chart in Create charts | Documents · presentations · diagrams | A picture |
| Text or a table in a document | Presentations / charts / diagrams | A text box / a data table / shapes holding the text |

Within the same function a paste stays editable, as it was. Other programs get the same picture and text.

### Switching functions, and Home

- Click the icon or the name at the left of the title row to open the **function switcher**. Choosing the start screen or another function switches in this window; the small button on the right opens it in a new window.
- **Home** goes back to the start screen.
- If there is unsaved work, you are asked whether to save it first.

![The function switcher](images/en/switcher.png)

### Theme and language

There is one theme and one language for the whole program. They are set in the start screen's settings; the theme and language buttons on a function's tool bar and status bar are shortcuts that change the same common values. Wherever you change them, the start screen and every function use them, and no function has a theme of its own (custom themes included).
At first the theme is **System setting**: it follows Windows' light or dark mode.

### About

**About** opens the same MyOfficeWorks window in every function: the version, the four functions, the function in use and the author.

![About MyOfficeWorks](images/en/about.png)

## 4. The functions

Each function's own **Help › User's guide** and **Tutorial** describe it in detail.

### 4.1 Create documents

A page-based editor with headers and footers, footnotes and endnotes, tables, pictures, shapes, equations, a table of contents, comments and tracked changes.
The bottom panel holds **History · Comments · Problems · Statistics**. Exports DOCX, ODT, PDF, HTML, Markdown and EPUB.

![Create documents](images/en/docs.png)

### 4.2 Create presentations

Build slides, style them (designs, animations, transitions) and present with a presenter view. The bottom panel holds **Speaker notes · Comments · Check · Versions**. Exports PPTX, PDF and video.

![Create presentations](images/en/speech.png)

### 4.3 Create charts

Put data in a sheet and draw any of 108 kinds of chart. The left panel is the workbook (sheets, names, functions), the bottom panel the chart, the right panel the cell and chart properties. Exports pictures (PNG, SVG…) and documents (PDF, HTML…).

![Create charts](images/en/chart.png)

### 4.4 Create diagrams

Drag shapes from the stencils and join them with connectors. The left panel holds the shapes, the right panel the properties and the bottom panel **History · Comments · Problems · Statistics**. The Problems tab finds connectors with a loose end, shapes on top of each other and empty pages; click one to go to it. Exchanges VSDX; exports PNG, SVG and PDF.

![Create diagrams](images/en/diagram.png)

## 5. Where the data is

| What | Where (Windows) |
|---|---|
| Theme, language, recent files | `%APPDATA%\com.shkwon.myofficeworks\suite.json` |
| Each function's settings | `%APPDATA%\com.shkwon.myofficeworks.docs` · `.speech` · `.chart` · `.diagram` |
| The presentation library | `Documents\MySpeechMaster\library.db` (the place it has always used) |

## 6. Troubleshooting

- **Double-clicking a file opens another program** — right-click the file, choose *Open with › MyOfficeWorks* and turn on *Always use this app*.
- **Switching does nothing** — look for a "save changes?" window behind another window.
- **No examples are shown** — check that `samples\index.json` is in the installation folder.

© SHKWON (knix008@naver.com)
