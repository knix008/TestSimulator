# MyOfficeWorks Create charts User's Guide

Create charts, a function of MyOfficeWorks, draws tables of data as 108 kinds of chart. Type data into the grid or import it from CSV, TSV, xlsx
(xlsx, xls), OpenDocument (ods), JSON, XML, HTML and Markdown files; choose the chart type and refine titles, axes, legends,
labels and palettes; then export PNG, JPEG, WebP, GIF, AVIF or SVG pictures, PDF, HTML, DOCX or Markdown documents,
or CSV and xlsx data, and print. It runs in a web browser and as a desktop program on Windows, macOS and Linux.

This guide covers every part of the program. To try the features hands-on, follow the [tutorial](Tutorial.en.md).
한국어 설명서는 [UserGuide.md](UserGuide.md)입니다.

> Every picture in this guide was taken from the program itself (web version, 1600 × 1000 window, *Light* theme)
> with the bundled sample charts. The desktop program looks the same, with window buttons at the right of the title row.

## At a glance

| Part | Contents |
| --- | --- |
| [Start screen](#start-screen) | Opening from the MyOfficeWorks start screen, examples, going home |
| [Main window](#main-window) | Title row, menus, toolbar, tabs, status bar |
| [Data editor](#the-data-editor-the-main-windows-layout) | The sheet with its workbook and cell panels, Formulas and Review menus |
| [The chart view](#the-chart-view) | Chart types panel, chart, data grid, properties panel |
| [Chart types](#chart-types) | The 108 charts, the columns each uses, chart themes |
| [The data grid](#the-data-grid) | Editing, pasting, rows and columns, sorting, statistics |
| [Properties panel](#properties-panel) | Data, Style, Axes, Series and More tabs |
| [Importing](#importing-data) | File formats, preview, sheets, encodings |
| [Saving and exporting](#saving-and-exporting) | .mychart, pictures, documents, data |
| [Printing](#printing) | Paper, preview, printing at once |
| [Settings](#settings) | Settings tabs, common settings (theme, language) |
| [Reference](#keyboard-shortcuts) | Shortcuts, file format, troubleshooting, building |

## Start screen

Create charts is one of the four functions of MyOfficeWorks 1.0.0 (Create documents, Create presentations, Create charts
and Create diagrams). The program opens on the **MyOfficeWorks start screen** (the welcome window, too, shows only there,
when the program starts). Create charts has no start page of its own.

- Click **Create charts** on the start screen's functions card and a new chart with example data opens at once. Opening a
  `.mychart` file or a recent file opens that chart straight away.
- Open the sample charts from the start screen's **Examples** card (they open as untitled copies; the example files stay
  as they are). While a chart is open, **File › Sample charts** also offers all 30 samples in submenus by subject
  (business, finance, science, society).
- **Home** in the title row (Ctrl+Shift+H) or **File › Start page** goes back to the MyOfficeWorks start screen, and so
  does closing the last chart. A new chart you have not touched (still with its example data) does not count as unsaved,
  so leaving does not ask to save it.

## Main window

![The chart view](images/en/02-chart-view.png)

- **Title row**: the program icon and name, Home, the menus (File, Edit, View, Data, Chart, Help), the open chart's
  name (● when unsaved), three panel buttons (chart types, data grid, properties), and on the desktop the window
  buttons. Drag an empty part to move the window; double-click to maximize.
- **Toolbar** (icons only; hover for the name): new chart, open, save, close, print / undo, redo / import, paste, **Export**, copy picture / add row
  and column, sort, swap rows and columns, statistics / previous and next chart type, data labels, legend, palette /
  zoom out, zoom in, fit to window (the zoom level is in the status bar). On the right: theme, language, settings, about (the tutorial is in the **Help** menu). The theme and language buttons are shortcuts that change the MyOfficeWorks common setting, so every function changes with them. The window's minimum width
  follows the toolbar, so no button is ever cut off. The menus always show their icon and name (a narrow window hides only the
  program name and version). Long menus are split into submenus by group (for example Format › Font, Data › Sort and filter), so every menu fits on the screen. The buttons that show and hide the left, bottom and right panels
  in the title row (top right) and the fold buttons on the panels use the same picture in every function (a window
  outline with that panel's part shaded) and are blue.
- **Tabs**: one per open chart; the icon shows the chart type, ● unsaved changes. Right-click to close others,
  save, duplicate, export or print. Ctrl+Tab goes to the next tab.
- **Status bar**: notices, chart type, table size (rows × columns), chart size (pixels), zoom, modified, theme,
  language, clock.

## The data editor (the main window's layout)

The main window is a **spreadsheet for entering and working with data**. The sheet (cells, formula bar, the sheet's
menus and toolbar) fills the window, with the sheet's own panels on each side. The chart gallery, the chart and the
properties panel are in the **chart window** (Ctrl+Alt+D, the chart window button on the toolbar). To keep a chart in
the main window as before, turn off **View › Data editor layout**.

This layout's toolbar keeps only what is used most: new, open, save, print / undo, redo / cut, copy, paste, format
painter / bold, italic, underline, font colour, fill colour / **Alignment** (a drop-down: left, center, right, justify,
top, middle, bottom, indent) · wrap text · merge / borders, conditional formatting, cell styles / number format
(currency and percent included) · more and fewer decimals / **Sort & Filter** (a drop-down), find / AutoSum, insert function / make
chart, chart window. Everything else is in the menus.

- **Left — Workbook panel** (Ctrl+Shift+1): the file's **sheets** (click to go there, double-click to rename; buttons
  to add, rename, duplicate, move and delete), **defined names** (click to select the range), the **function library**
  (8 categories and a search; each function on one line with its name and description, and the search shows the
  matching names and descriptions as each letter is typed; a click starts the formula), and the **sheet objects** (notes, links, validation,
  merges, frozen panes, protection; a click goes to the cell).
- **Right — Cell properties panel** (Ctrl+Shift+2): the selection (address, content, count, sum, average), number format
  and decimals, font (name, size, bold, italic, underline, strikethrough, text colour, fill), alignment (horizontal,
  vertical, indent, wrap, merge), borders, 20 cell styles and conditional formats, data validation, note and link (saved
  when you leave the field), row height, column width, hiding, inserting and deleting cells, frozen panes, locked cells
  and sheet protection. Drag the edge of a panel to size it; double-click it to fold the panel.
- **Making a chart**: select a range in the sheet and press **F11** (Insert › Chart) or the toolbar's **Chart the
  selection in the chart window**: the range becomes the chart's data range and the chart window opens.

### The sheet's menus (with Formulas and Review)

| Menu | Main commands |
| --- | --- |
| Edit | Format painter (click or drag over the cells to paint), fill series (linear, growth, dates by day, weekday, month or year), select current region (Ctrl+Shift+8) |
| View | Workbook and cell properties panels, freeze panes (above and left of the cell), freeze top row, freeze first column, unfreeze, show all notes |
| Insert | Insert cells (shift down or right), delete cells (shift up or left), pivot table, chart (F11), note (Shift+F2), link (Ctrl+K) |
| Format | Bigger and smaller font (Ctrl+Shift+. / ,), top, middle and bottom alignment, indent, wrap text, merge and center, merge across, merge cells, unmerge, cell styles, row height, AutoFit, hide (Ctrl+9) and unhide (Ctrl+Shift+9) rows, column width, hide (Ctrl+0) and unhide columns |
| Formulas | AutoSum, insert function, define name, name manager (Ctrl+F3), trace precedents and dependents (arrows), remove arrows, show formulas, go to next error, calculate now (F9) |
| Data | Sort by up to 3 keys, filter by selected value, filter conditions (equals, contains, begins or ends with, greater or less than, between, top or bottom N, above or below average, blank), data validation (list, whole number, decimal, date, text length, custom formula; stop or warning), circle invalid data, subtotals, pivot table (to a new sheet), goal seek |
| Review | Insert, delete, previous, next and show all notes; insert, open (Ctrl+click) and remove links; lock cells; protect sheet (optional password) |

- **Merged cells** are selected and moved over as one cell; only the upper-left value is kept.
- **Hidden rows and columns** leave a mark between the headers. Drag the bottom edge of a row number to set the row's
  height; double-click it to fit the row to its text.
- **List validation**: pick from the list with the ▾ button at the cell's right or **Alt+↓**. A *stop* rule refuses a
  wrong value (Retry or Cancel); a *warning* rule tells and keeps it.
- **Defined names**: type a name in the name box and press Enter to name the selection; an existing name goes to its
  range. Formulas use the name in place of the address (`=SUM(Sales)`); a name can hold a value (`0.1`) too.
- **Sheet protection**: locked cells (the default) cannot be changed, and inserting, deleting, sorting and merging are
  refused. Turn off **Lock cells** first on the cells left open for input.
- **Saving and opening xlsx**: merges, hidden rows and columns, row heights, frozen panes, defined names, data
  validation, links, sheet protection and cell formats (font, size, colour, fill, borders, alignment, indent, wrap, locked
  cells) are written into the file and come back when it is opened. Notes are not saved.
- **Functions**: math and trig, statistics (normal distribution, correlation, regression, percentiles …), logical,
  text (TEXTBEFORE, TEXTAFTER …), date and time (EOMONTH, NETWORKDAYS, WORKDAY, DATEDIF …), lookup and reference (XMATCH,
  LOOKUP, INDIRECT, OFFSET …), financial (PMT, IPMT, PPMT, PV, FV, NPER, RATE, NPV, IRR, SLN, SYD) and information:
  215 in all, plus LET.

### Tables (Insert › Table, Ctrl+T)

Make a range a **table** and it gets a name (Table1 …), a header row and banded rows. Picking a colour in Format › Format
as table opens the same dialog; inside a table it only changes that table's colours.

- **Tables grow**: type a value in the row just under a table, or the column just right of it, and the table takes it in.
- **Calculated columns**: a formula typed in an empty column of a table fills the whole column, and new rows get it too.
- **Table references** in formulas: `=[@Qty]*[@Price]` (the same row), `=SUM(Table1[Qty])` (the whole column),
  `Table1[#Totals]`, `Table1[[#Headers],[Jan]:[Mar]]`, or the table name alone (`=ROWS(Table1)`). Tables of other sheets
  are read by their names too.
- **Table design** (Format menu, or right-click inside a table): table name, resize, select the table, the **total row**
  (sum, average, count, max, min, standard deviation, variance — hidden rows left out), banded rows and columns, first and
  last column, filter button, and **Convert to range** (table references become cell addresses such as `$B2`).
- Saved as xlsx, tables open as tables in other spreadsheet programs, and their tables open as tables here.

### Reference operators and calculation options

- `=SUM(B2:INDEX(B:B,10))` (a range to the reference a function gives), `=SUM((B2:B4,D2:D4))` (union), `=B2:D9 C1:C20`
  (a space: the intersection, #NULL! when they do not meet), `=@B2:B9` (the cell in the formula's row),
  `=SUM(Sheet1:Sheet3!B2)` (3-D reference), `=SUM(A1:.C999)` (blank rows and columns at the end left out), and
  `INDIRECT("R2C3",FALSE)` (R1C1 text). `INDEX(range,0,2)` is the whole second column.
- **Iterative calculation** (Formulas menu): formulas that refer to themselves are worked out again, up to the maximum
  iterations or until no value changes more than the maximum change, instead of showing #CIRC!. **Calculate sheet**
  (Shift+F9) calculates only this sheet.
- **Create names from selection** (Ctrl+Shift+F3): the labels of the top row, left column, bottom row or right column name
  the cells beside them.
- Also: **double underline, superscript, subscript, shrink to fit, justify and distributed** (Format menu), **hide formula**
  (its formula is not shown in the formula bar while the sheet is protected) and **workbook statistics** (Review menu),
  **zoom to selection** and **headings** (View menu).

### Objects, drawing and arranging (Insert, Draw and Page Layout menus)

- **Diagram graphics**: choose a list, process, cycle, hierarchy, pyramid, Venn, matrix or radial layout and type one item a
  line in the text pane (two spaces of indent: a lower level). Double-click it, or **Edit Object**, to change it.
- **Icons** (search, colour), **3D models** (OBJ and STL files; **3D Model Views** turns, tilts and gives front, top … views),
  **Screenshot** (a screen or window as a picture), **Art text** (fill, outline, gradient, shadow, glow, reflection, gold, neon),
  **Signature line** (signer and title; **Sign** puts a typed name or a picture of the signature and the date on it) and
  **Object (embedded file)** (any file kept in the sheet; **Open Embedded File** gives it back).
- **Draw** menu: pen, pencil and highlighter draw over the sheet (strokes drawn one after another make one ink object); the
  eraser takes strokes away one at a time. Eight ink colours and three thicknesses. **Select Objects** ends drawing.
- **Arrange**: choose several objects with Shift (or Ctrl) + click, then align left, center, right, top, middle or bottom,
  distribute horizontally or vertically, **Group** (they move together) or ungroup, rotate 90°, flip, or **Size and Rotation**
  (angle, size, name, alt text). The **Selection Pane** (Alt+F10) lists the sheet's objects by name: the eye hides or shows one,
  the arrows change the order, a double-click renames.
- **Themes** (default, ocean, sunset, forest, slate, violet) change the colours of diagram graphics and art text and the
  sheet's font; **Theme Fonts** chooses the headings and body fonts. **Background** puts a picture behind the sheet.
- Saved as xlsx, these objects (other programs show them as shapes), the theme, the edit ranges and the background come back.

### The other review, view and file tools

- **Thesaurus** (Shift+F7): words of like meaning for the cell's word (built-in lists, more from the web when connected);
  the chosen word replaces it.
- **Allow Edit Ranges**: ranges that can still be changed on a protected sheet, each with a title and an optional password.
  Editing a cell of a range with a password asks for it (**Unlock Range**).
- **Hide Window, Unhide Window**, **View Side by Side** (another sheet in a second pane that scrolls along), **Switch Windows**
  (the open files) and **Focus Cell** (the active cell's row and column lit).
- **Quick Analysis** (Ctrl+Shift+Q): for the chosen range, formatting (data bars, colour scale, icons, greater than, top 10), charts,
  **totals** (sum, average, count, % total, running total, and a sum column on the right, as formulas), tables and PivotTables,
  sparklines.
- File menu: **Properties** (title, subject, author, tags, category, comments, status — the document properties of an xlsx
  file) and **Inspect Document** (finds comments, properties, hidden sheets, rows, columns and objects, links, macros and
  change history, and **Remove All**).
- Formulas menu: **R1C1 Reference Style** — the column headings become numbers and formulas show and are typed as
  `=R[-1]C*2`.
- **Links to other workbooks**: formulas such as `=[Budget.xlsx]Sheet1!B2` read the values kept in Data › **Edit Links**
  (Update Values from the file, Change Source, Break Link). In an xlsx file they are external links that other programs open
  as links too.
- **PY** function: `=PY("sum(xl('B2:B9'))")` runs Python code in a cell (`xl("A1:C9", headers=True)` gives a table). The first
  time the Python runtime is fetched from the web (#BUSY! meanwhile); errors show #PYTHON!.
- **COPILOT** function: `=COPILOT("Group these by type", A2:A9)` asks a language model server on this computer about the text
  and cells and writes the answer (several lines spill down). The server address and model are set in Formulas ›
  **AI Function Settings**; without a server it shows #CONNECT!.
- **Header Row** (Table Design) off keeps the column names with the table and empties the header row; on writes them back.
  Renaming a table renames it in the other sheets' formulas too.

## The chart view

A chart tab has four parts.

| Part | What it does |
| --- | --- |
| Chart types panel (left) | The 108 types by group. Click one and the same data is drawn as that type. The box at the top finds a type by name. |
| Data (centre, by default) | The chart's data (an spreadsheet sheet). Change it and the chart follows at once. |
| Chart (panel below or on the right) | The picture. The bar above shows the size and zoom, and buttons for labels, legend, palette, copy, export and **own window**. The swap button puts the chart in the centre instead. |
| Properties panel (right) | Every setting of the chart (Data, Style, Axes, Series, More). |

On the chart you can:

- point at a bar, point or slice to see a **value tip** (can be turned off in Settings);
- click a bar or point to **select its series** (thick outline) and go to its row in the grid; click empty space to clear it;
- click a **legend entry** to hide or show that series (or that slice of a pie);
- **double-click the title** (or the subtitle) to edit it; double-click an axis title to open the Axes tab;
- zoom with **Ctrl + mouse wheel**, and **Fit** (Ctrl+0) to fit the window;
- right-click for title, labels, legend, grid lines, trend line, palette, background, reset formatting, copy, export,
  print, and on a series: hide series, series colour.

Drag the borders to resize the panels; fold and unfold them with the buttons in their title rows or with Ctrl+Shift+1
(chart types), Ctrl+J (the bottom panel: the chart by default, the data grid once swapped) and Ctrl+Shift+2
(properties). **View › Panels** puts the grid below the chart, on
its right, or hides it (chart only).

![Grid on the right](images/en/15-grid-right.png)

### The chart window (detached)

![The chart window](images/en/27-chart-window.png)

The **Chart in its own window** button at the right of the chart's bar, the same icon on the data's title bar, or
**View › Panels › Chart in its own window** (Ctrl+Alt+D) pops the chart out into a **window of its own**. On the
desktop it has its own taskbar button, so it can sit large on another screen; meanwhile the main window gives all its
room to the data.

- **What the chart window does**: the chart types panel on the left (108 types, find box), the chart in the middle
  (value tips, picking a series, hiding one from the legend, dragging the legend, double-clicking the title to edit
  it, Ctrl+wheel zoom) and the properties panel on the right (every tab: Data, Style, Axes, Series, More).
- **Toolbar**: undo, redo / previous and next chart type / title, data labels, legend position, grid lines, trend
  line / palette, reset formatting, duplicate chart / copy picture, copy SVG, export, print, save, and the panel
  buttons. Keys: Ctrl+Z, Ctrl+Y (undo, redo), Ctrl+S (save), Ctrl+P (print), Ctrl+E (export).
- **Bottom panel — data editor**: the bottom of the chart window holds the sheet for the chart's data (with its menus,
  toolbar, formula bar, workbook and cell properties panels). A value changed there goes straight into the chart and
  the main window's sheet, and one changed in the main window shows there. The **fold / unfold** button on the panel's
  head (˅ / ˄, or a double-click on the head) or the bottom panel button on the toolbar folds and unfolds it; drag the
  line above it to change its height. Folded, only its head stays and the chart takes the room.
- **Right-click menus**: the chart window shows the program's own menus. Where you click decides the first commands
  (legend, axis, title, a series' bar or point, the plot); then come copy picture, copy SVG, export, export as and
  **print**. The properties panel and the bar over the chart show the chart's menu, the chart types panel that type's
  menu, and text boxes cut, copy and paste. The menu opens over the chart window without bringing the main window forward.
- Both windows show the same chart: what is changed in the chart window goes straight into the main window's document
  (one undo history), and when the data is edited or another tab is chosen in the main window, the chart window
  follows.
- **Dock chart window** (top right of the chart window), closing the window, or the dock icon on the data's title bar
  brings the chart back into the main window.

## Chart types

| Group | Type | What it shows | Columns |
| --- | --- | --- | --- |
| Bars | Column | Compare values across categories | category + several value series |
| Bars | Bar | Compare categories with long names | category + several value series |
| Bars | Stacked column | Totals and their parts | category + several value series |
| Bars | Stacked bar | Parts stacked sideways | category + several value series |
| Bars | 100% stacked column | Share within each category | category + several value series |
| Bars | 100% stacked bar | Shares, sideways | category + several value series |
| Bars | Combo | First series as bars, the rest as lines | category + several value series |
| Bars | Rounded column | Columns with round tops | category + several value series |
| Bars | Gradient column | Columns shaded top to bottom | category + several value series |
| Bars | Diverging bar | Positive and negative in two colours | category + one value |
| Bars | Butterfly (pyramid) | Two series back to back | category + several value series |
| Bars | Small multiples | One small chart per series | category + several value series |
| Bar variants | Lollipop | Bars drawn as dots on sticks | category + several value series |
| Bar variants | Horizontal lollipop | Lollipops lying down | category + several value series |
| Bar variants | Dot plot | Only the dots, no bars | category + several value series |
| Bar variants | Dumbbell | The gap between two values | category + several value series |
| Bar variants | Range column | From a low to a high value | category + low · high |
| Bar variants | Range bar | Ranges sideways | category + low · high |
| Bar variants | Bullet | Actual against a target, with bands | category + actual (+ target) |
| Bar variants | Progress bars | Progress toward a maximum | category + one value |
| Bar variants | Radial bar | Bars bent into rings | category + one value |
| Bar variants | Radial column | Columns around a circle | category + several value series |
| Bar variants | Mean with error bars | Mean ± standard deviation per column | several number columns (one distribution each) |
| Bar variants | Pareto | Sorted bars and a cumulative share | category + one value |
| Lines & time | Line | Change over time | category + several value series |
| Lines & time | Smooth line | A smoothed line | category + several value series |
| Lines & time | Step line | Changes as steps | category + several value series |
| Lines & time | Dashed line | Trends in dashes | category + several value series |
| Lines & time | Points only | Points without lines | category + several value series |
| Lines & time | Stacked line | Lines stacked up | category + several value series |
| Lines & time | Slope chart | Change between two points in time | category + several value series |
| Lines & time | Bump chart | Rankings over time | category + several value series |
| Lines & time | Sparklines | One mini line per series | category + several value series |
| Lines & time | Cumulative line | Running totals | category + several value series |
| Lines & time | Moving average | Values with a moving average | category + several value series |
| Lines & time | Timeline | Events in time order | date (category) + event |
| Areas | Area | Change and volume together | category + several value series |
| Areas | Smooth area | A smoothed area | category + several value series |
| Areas | Step area | An area in steps | category + several value series |
| Areas | Overlapping areas | Light areas drawn over each other, with points | category + several value series |
| Areas | Stacked area | Areas stacked up | category + several value series |
| Areas | Smooth stacked area | Smoothed areas stacked up | category + several value series |
| Areas | Stacked step area | Areas stacked in steps | category + several value series |
| Areas | 100% stacked area | Shares over time | category + several value series |
| Areas | Smooth 100% area | Smoothed shares of the whole | category + several value series |
| Areas | Cumulative area | Running totals as areas | category + several value series |
| Areas | Streamgraph | Stacked areas around a centre | category + several value series |
| Areas | Range area | A band between low and high | category + low · high |
| Part of whole | Pie | Share of a whole | category + one value |
| Part of whole | Donut | Pie with the total in the middle | category + one value |
| Part of whole | Half donut | Shares on a half ring | category + one value |
| Part of whole | Half pie | A pie cut in half | category + one value |
| Part of whole | Exploded pie | Slices pulled apart | category + one value |
| Part of whole | Nested donut | One ring per series | category + several value series |
| Part of whole | Polar area | Equal angles, radius by value | category + one value |
| Part of whole | Funnel | Stages that narrow | category + one value |
| Part of whole | Pyramid | Stages widening downwards | category + one value |
| Part of whole | Waffle | Shares in a 10 × 10 grid | category + one value |
| Part of whole | Dot array | Shares as 100 dots | category + one value |
| Part of whole | Parliament | Seats on a half circle | category + one value |
| Hierarchies & flows | Treemap | Areas by size, grouped | (group) + category + one value |
| Hierarchies & flows | Sunburst | A hierarchy as rings | (group) + category + one value |
| Hierarchies & flows | Icicle | A hierarchy as stacked layers | (group) + category + one value |
| Hierarchies & flows | Packed circles | Circles sized by value, packed | (group) + category + one value |
| Hierarchies & flows | Tree | Branches from groups to items | (group) + category + one value |
| Hierarchies & flows | Sankey | Flows from sources to targets | source · target · amount |
| Hierarchies & flows | Chord diagram | Flows across a circle | source · target · amount |
| Hierarchies & flows | Arc diagram | Arcs between points on a line | source · target · amount |
| Hierarchies & flows | Network graph | Nodes and links | source · target · amount |
| Hierarchies & flows | Marimekko | Width by total, height by share | category + several value series |
| Hierarchies & flows | Word cloud | Bigger words for bigger values | category + one value |
| Hierarchies & flows | Waterfall | How increases and decreases add up | category + one value |
| Distribution | Histogram | How values spread | several number columns (one distribution each) |
| Distribution | Cumulative histogram | Counts up to the end of each bin | several number columns (one distribution each) |
| Distribution | Frequency polygon | Bin counts as a line | several number columns (one distribution each) |
| Distribution | Dot histogram | One dot per value, stacked in bins | several number columns (one distribution each) |
| Distribution | Box plot | Median, quartiles and outliers | several number columns (one distribution each) |
| Distribution | Violin | The shape of each distribution | several number columns (one distribution each) |
| Distribution | Ridgeline | Distribution curves stacked like ridges | several number columns (one distribution each) |
| Distribution | Strip plot | One dot per value | several number columns (one distribution each) |
| Distribution | Beeswarm | Dots spread so they do not overlap | several number columns (one distribution each) |
| Distribution | Rug plot | A short tick per value | several number columns (one distribution each) |
| Distribution | Density | Smooth distribution curves | several number columns (one distribution each) |
| Distribution | Cumulative distribution | Share of values at or below | several number columns (one distribution each) |
| Correlation & comparison | Scatter | Relation of two values | X values + Y series (+ label) |
| Correlation & comparison | Connected scatter | Points joined in order | X values + Y series (+ label) |
| Correlation & comparison | Regression scatter | Points with a regression line | X values + Y series (+ label) |
| Correlation & comparison | Quadrant | Four areas split at the means | X values + Y series (+ label) |
| Correlation & comparison | Bubble | A third value as size | X · Y · size (+ label, group) |
| Correlation & comparison | Heatmap | A table shaded by value | category + several value series |
| Correlation & comparison | Punch card | A table of sized dots | category + several value series |
| Correlation & comparison | Calendar heatmap | Daily values on a calendar | category + one value |
| Correlation & comparison | Correlation matrix | Correlation between number columns | several number columns (one distribution each) |
| Correlation & comparison | Scatter matrix | Every pair of number columns | several number columns (one distribution each) |
| Correlation & comparison | Radar | Several measures at a glance | category + several value series |
| Correlation & comparison | Radar lines | Radar without fill | category + several value series |
| Finance, plans & KPIs | Candlestick | Open, high, low, close | date + open · high · low · close |
| Finance, plans & KPIs | OHLC bars | Prices with open and close ticks | date + open · high · low · close |
| Finance, plans & KPIs | Heikin-Ashi | Averaged candles | date + open · high · low · close |
| Finance, plans & KPIs | Price band | High-low band with the close | date + open · high · low · close |
| Finance, plans & KPIs | Bollinger bands | Moving average ± 2 standard deviations | category + one value |
| Finance, plans & KPIs | Gantt | Tasks from start to end | task + start · end (dates or numbers) (+ team) |
| Finance, plans & KPIs | Gauge | One value against its range | category + one value |
| Finance, plans & KPIs | Solid gauge | A filled ring without a needle | category + one value |
| Finance, plans & KPIs | Gauge grid | One gauge per row | category + one value |
| Finance, plans & KPIs | Linear gauge | A bar that fills like a thermometer | category + one value |
| Finance, plans & KPIs | KPI cards | A big number per row, with change | category + one value |
| Finance, plans & KPIs | Activity rings | Rings filled toward a goal | category + one value |

Changing the type maps the columns again for the new type, keeping what still fits (the category column, the value
series). **Chart › Previous / Next chart type** (Ctrl+[ and Ctrl+]) steps through the types.

![Line](images/en/03-gallery-line.png)

![Donut](images/en/04-donut.png)

![Scatter with a trend line](images/en/08-scatter.png)

![Bubble](images/en/09-bubble.png)

![Treemap](images/en/11-treemap.png)

![Sankey](images/en/12-sankey.png)

![Candlestick](images/en/13-candles.png)

### Chart themes

Each chart has its own **chart theme** (top of Inspector › Style, **Chart › Chart theme**, or the chart's right-click
menu). It is set apart from the program's theme (light, dark …) and changes the palette, the font, the grid and its
own paper together. The Style tab shows **25 light** and **25 dark** themes, grouped, as small swatches (the name on
hover); a click applies one at once. The **Custom** swatch at the end is a theme of your own: paper, text, muted text,
grid and axis colours, palette and font (saved with the chart).

The chart's **background follows the program's theme by default**: in a dark theme the chart paper turns dark, text,
axes and grid lines turn light, and series colours are lightened or darkened as needed to keep at least 3:1 contrast
with the paper. The background can also be the **chart theme paper**, **white**, **transparent** or **any colour**.
Settings › New charts sets the chart theme of new charts.

## The data grid

By default the large middle of the main window holds the **data, as an spreadsheet sheet**, and the chart is drawn in
the panel under it: the same editor as the separate data editor window (menus, toolbar, name box, formula bar, A·B·C
column letters and row numbers) is the main area, so data is typed and edited in the main window just as in a
spreadsheet. Row 1 holds the column names and the
data starts at row 2; every change shows in the chart at once. It does everything the
[data editor window](#the-data-editor-window-detached) below does.

- **Swap chart and data**: the swap button on the chart panel's bar or the data's title bar (or **View › Swap chart and
  data**) puts the chart back in the middle and the data in the panel below, as before; pressing it again swaps back.
  The sheet is not reloaded: its selection, zoom and filter stay.
- **The chart panel**: drag the line between data and chart to change the chart's height; the fold button at the right
  end of the chart's bar (or Ctrl+J) folds the chart to give the data more room. **View › Chart on the right** puts the
  chart beside the data. While the data is in its own window the chart comes back to the middle.
- **Own window**: the **Own window** button at the right of the sheet's menu row, the detach icon on the panel's title
  bar, or Ctrl+Shift+D pops the sheet out into a window of its own, carrying on from the selected cells. Closing that
  window (or **Dock window**) brings it back into the panel, on the cells selected in the window.
- **Main window keys**: inside the sheet, the main window's shortcuts still work — Ctrl+S (save the chart), Ctrl+O,
  Ctrl+N (new chart), Ctrl+P (print the chart), Ctrl+Tab, Ctrl+J. To save or print the data as a file, use the sheet's
  **File** menu.
- **Changing the look**: the table icon on the panel's title bar (or **View › Data as a simple table**) switches to the
  earlier simple table; the sheet icon (**View › Data as an spreadsheet sheet**) switches back. The list below is about
  the simple table.
- In a narrow panel (the grid beside the chart) the sheet's toolbar wraps onto more rows; no button is hidden.

![The spreadsheet data panel](images/en/17-sheet-panel.png)

### Sheet tabs (several sheets in one file)

![Sheet tabs](images/en/28-sheet-tabs.png)

A file can hold **several sheets**. Each **sheet tab** under the data has its own data and **its own chart** (type,
title, colours, axes and every other setting): clicking a tab changes both the data and the chart below it. Each sheet
has its own undo history too.

- **Opening a file of several sheets**: an xlsx or xls or OpenDocument (ods) workbook, or an HTML or Markdown file
  with several tables, opens with a tab for every sheet that has values, each drawn as a chart that suits its data
  (empty sheets are left out).
- **New sheet**: the **+** at the end of the tab row, **Data › Sheets › New sheet**, or Shift+F11.
- **Renaming a sheet**: double-click its tab, or right-click › **Rename sheet** (as in spreadsheets, \ / ? * [ ] : are not
  allowed, at most 31 characters).
- The tab's right-click menu: new sheet, rename, **duplicate sheet**, move left / right, **delete sheet** (the last sheet
  cannot be deleted).
- **Moving between sheets**: Ctrl+PageDown (next) and Ctrl+PageUp (previous). With many tabs, the < > buttons or the
  wheel scroll the tab row.
- The **data editor window** (detached) has the same sheet tabs; clicking one shows that sheet's data and chart in the
  main window.
- **Saving**: a `.mychart` keeps every sheet (and opens at the sheet last shown); **Export data › Workbook (xlsx)** writes a
  workbook with one worksheet per sheet. CSV and the other data formats write the sheet shown.

### The simple table

![Editing a cell](images/en/14-grid-edit.png)

The grid works like a spreadsheet. Only the rows on screen are drawn, so 100 000 rows scroll smoothly.

- **Selecting**: click, the arrows, Tab, Enter, Page Up/Down, Home/End (with Ctrl: to the very end). Hold Shift while
  moving or drag to select a range. A row number selects the row, a header the column, the top-left corner everything.
- **Editing**: select a cell and type, or press F2, double-click or Enter. Enter moves down and Tab right, saving the
  value; Esc cancels. Typing in the **+** row at the bottom adds a row.
- **Clearing**: Delete or Backspace empties the selected cells.
- **Copy and paste**: Ctrl+C copies the range as tab-separated text (it pastes straight into a spreadsheet program); Ctrl+V pastes a
  range copied from a spreadsheet program or a web page from the selected cell (rows and columns are added as needed).
- **Renaming a column**: double-click its header, or **Data › Rename column**.
- **Header badges**: each column's type icon (# number, T text, calendar date) and its role in the chart (X category,
  Y1, Y2 … in the series colours, S size, G group, O/H/L/C candles …).
- **Column type**: number, text and date are found from the values. Right-click › Column type changes it (for example
  numeric codes as text). Values that are not numbers in a number column show in red italics.
- **Grid tools** (the grid's title row): add row, add column, delete selected rows/columns, sort ascending/descending
  (by the selected column), swap rows and columns, paste as new chart, import, data statistics, **Find rows** (only rows
  with that text show in the grid; the chart stays as it is).
- **Right-click**: use this column as the category (X), add/remove it as a series, copy, paste, clear, add/delete
  rows and columns, rename, column type, sort, swap rows and columns, statistics.

Numbers are read the way people write them: `1,234.5`, `1.234,5`, `12%` (0.12), `$3.20`, `₩1,000`, `(42)` (−42),
`1.2k`. Dates are recognised as `2024-03-01`, `2024/3` and `2024년 3월 1일`.

![Data statistics](images/en/24-datastats.png)

**Data › Data statistics** (Ctrl+Shift+I) shows each column's type, values, empty cells, distinct values, sum, mean,
median, minimum, maximum and standard deviation. Click a header to sort; **Copy table** pastes into a spreadsheet program.

Every edit can be **undone** (Ctrl+Z) and **redone** (Ctrl+Y) — 200 steps per chart.

### The data editor window (detached)

![The data editor window](images/en/26-sheet-window.png)

The **detach** icon at the right of the grid's title bar, the same icon on the toolbar, or **Data › Detach data
editor window** (Ctrl+Shift+D) takes the data grid out into a **window of its own** that works like spreadsheets. On the
desktop it has its own taskbar button, so it can sit on another monitor; on the web it is a second browser
window. What you change there is drawn in the chart at once, and undo (Ctrl+Z) shares the main window's history.

![The grid panel while the editor is detached](images/en/27-sheet-detached.png)

While it is detached the grid panel says so: **Show editor** brings the window to the front, **Dock data editor
window** (or **Dock window** in the editor, or closing it) puts the grid back into the main window.

The editor is laid out like spreadsheets:

- **Menus**: File · Edit · View · Insert · Format · Data. The **toolbar**: new, open, save, print; undo, redo; cut,
  copy, paste; bold, italic, underline, font and fill colour; alignment; number format (General, Number, Comma,
  Currency, Percent, Scientific, Date, Text) and decimals; insert and delete rows and columns; sort, filter, find;
  AutoSum and Insert function; and the **Make chart** button.
- **Name box and formula bar**: the cell's address on the left (type B5 or A1:C9 to go there), its value or
  formula on the right, editable.
- **Row 1 holds the column names** (the chart's series and category names). The data starts at row 2; typing to
  the right or below the data makes the table larger.
- **Formulas** start with `=`: `=SUM(B2:B13)`, `=AVERAGE(B:B)`, `=IF(C2>100,"high","low")`, `=VLOOKUP(...)`,
  absolute references such as `$B$2`, formulas reading other formulas — more than a hundred functions. While a
  formula is typed, clicking or dragging over cells puts their address in, and typing a function name lists the
  functions (Tab picks one). Errors show as `#DIV/0!`, `#REF!`, `#NAME?`; a formula that reads itself is `#CIRC!`.
  The main window's grid takes `=` formulas too, and changing a value recalculates them and the chart.
- **Fill handle**: drag the small square at the selection's corner — formulas move their references, numbers keep
  their step, text such as `Q1` counts on. Ctrl+D (down) and Ctrl+R (right) do the same.
- **Keyboard**: arrows, Tab, Enter, Ctrl+arrows (to the edge of the data), Ctrl+Home/End, F2 (edit), Delete
  (clear), Esc (cancel), Alt+Enter (line break in a cell), Ctrl+B/I/U, Ctrl+F (find), Ctrl+H (replace), Ctrl+G
  (go to), Alt+= (AutoSum), Ctrl+Shift+L (filter). Korean input starts right away in the selected cell.
- **Copy and paste**: Ctrl+C/X/V use tab-separated text, as spreadsheet programs do. Cells copied inside the program keep their
  formulas and formats; **Paste values** (Ctrl+Shift+V) and **Paste formats** are there too.
- **Column widths**: drag a column letter's border, or double-click it to fit the contents. A column letter selects
  the column, a row number the row; the right-click menus insert, delete, sort and more.
- **Sort and filter**: sorting with one cell selected sorts the whole table by its column (formulas and formats move
  with their rows). **Filter** puts ▼ buttons in row 1 to choose the values to show, or to sort.
- **Status bar**: Ready / Enter / Edit / Point, the selection's average, count, sum, min and max, the data size, and
  zoom (Ctrl+wheel).
- **Sheet tabs**: the tabs at the top (under the toolbar) are the charts open in the main window; a tab switches the
  main window to that chart, its × closes that chart (asking to save), **+** makes a new blank chart. With many tabs, **<**
  **>** at the right end of the tab row move through them; the main window's chart tabs work the same way.
- **Number formats (spreadsheet format codes)**: **Custom…** in the number format list, or Ctrl+1, takes spreadsheet format codes —
  `0.00`, `#,##0`, `#,##0;[Red]-#,##0`, `0.0%`, `0.00E+00`, `"$"#,##0.00`, `#,##0,"K"`, `# ?/?`, `000000`, `yyyy-mm-dd`,
  `h:mm AM/PM`, `[h]:mm`, `@` and so on, with a list of common codes and a preview. xlsx files keep them both ways.
- **Carries on with your work**: the editor opens on the chart and cells you were on in the main window (a cell being
  typed in is kept); with no chart open it makes a new one. Closing the editor (Dock window, or closing it) puts the data
  back in the main window's data grid (unfolding it if it was folded), carrying on from the editor's selection.
- **No count limits**: rows, columns and imported rows have no limit (a 150 000-row file is read whole).
- **Make chart**: with a range selected it makes a new chart tab from those cells (the first row names them); with
  one cell selected it uses the whole sheet (F11). **Chart only the selection** makes the current chart draw just
  the selected range.
- **Open and save**: **Open** (Ctrl+O) opens xlsx, CSV, TSV, ODS, JSON, XML, HTML, Markdown files and
  .mychart as a new sheet (a new chart tab); a workbook with several sheets asks which one. **Import a file into
  this sheet** replaces this sheet's data. **Save** (Ctrl+S) and **Save as** write xlsx, CSV, TSV, JSON, Markdown
  or HTML. xlsx files keep the formulas, formats and column widths, and formulas made in other spreadsheet programs are read back.
  **Save chart** saves the chart and its data as .mychart (formulas and formats included).
- **Print**: **Print** (Ctrl+P) and **Print selection** show the cells on pages in the program's print window, with
  paper, orientation, margins, fit to page, **Gridlines** and **Row and column headings**.

#### More spreadsheet tools

- **Borders** (Borders ▾ on the toolbar, **Format** menu): all borders, outside, top, bottom, left, right, thick bottom,
  no border. xlsx files keep the borders.
- **Conditional formatting** (Conditional formatting ▾): data bars, colour scales (red-yellow-green, white-blue),
  above / below average, top 10 / bottom 10, duplicate / unique values, negative numbers in red. The colours follow
  the values as they change; rules can be cleared from the selected cells or the whole sheet. With one cell selected a
  rule covers all the data (saved in .mychart).
- **Format as table** (Format as table ▾): blue, green, orange, gray — a coloured bold header row, banded rows, borders.
- **Data tools** (**Data** menu): **Remove duplicates** (case and surrounding spaces ignored, the header row stays),
  **Text to columns** (split at a comma, tab, semicolon, space, |, /, - or a delimiter you type, into the columns to
  the right), **Trim spaces** (text that reads as a number becomes one), **UPPERCASE · lowercase · Capitalize Each Word**.
- **Paste transposed** (Edit menu, right-click): pastes the copied range turned on its side.
- **Keys**: Ctrl+; (today's date), Ctrl+Shift+; (the time), Ctrl+Space (whole column), Shift+Space (whole row),
  Ctrl+Enter (the entry into every selected cell).

#### Still more spreadsheet tools (functions, paste special, outline, Flash Fill)

- **About 420 functions**: besides the earlier ones, matrices (MMULT, MINVERSE, MDETERM), engineering (number bases,
  bits, CONVERT, ERF), distributions and tests (BINOM, POISSON, GAMMA, BETA, chi-squared, t and F; T.TEST, F.TEST,
  CHISQ.TEST, Z.TEST), regression (LINEST, LOGEST, TREND, GROWTH, FREQUENCY), database functions (DSUM, DAVERAGE,
  DCOUNT, DGET …), regular expressions (REGEXTEST, REGEXEXTRACT, REGEXREPLACE), TEXTSPLIT, GROUPBY and PIVOTBY,
  finance (XNPV, XIRR, MIRR, DB, DDB, VDB, CUMIPMT …), NETWORKDAYS.INTL, WORKDAY.INTL, DAYS360, CELL, FORMULATEXT,
  AGGREGATE and the older names. A bare function name works as a LAMBDA (`=GROUPBY(A2:A9, B2:B9, SUM)`).
- **Paste special** (Ctrl+Alt+V, Edit menu, right-click): all, formulas, values, formats, all except borders; an
  operation (add, subtract, multiply, divide — formula cells become `=(old formula)+n`); skip blanks; transpose.
- **Conditional formatting** adds icon sets (arrows, traffic lights, check marks), greater than, less than, between,
  equal to and text-contains rules, and **Use a formula** (cells where a formula written for the first cell is true,
  e.g. `=B2>100`), each with one of five looks.
- **Group and outline** (Data menu): group (Alt+Shift+→) and ungroup (Alt+Shift+←) rows, group and ungroup columns,
  hide and show detail, clear outline. The [−] / [+] on the header just after a group folds and unfolds it. Up to
  seven levels, kept in the file.
- **Flash fill** (Ctrl+E): type one or two results in a column and it fills the rest the same way (`John Smith` →
  `J. Smith`, first and last name → `john.smith@…`).
- **Go to special** (Edit menu): blanks, constants, numbers, text, formulas, errors, notes, data validation,
  conditional formats, merged cells.
- **Orientation** (Format menu): angle counterclockwise or clockwise, rotate text up or down, vertical text, none.
- **F4** while typing a formula cycles the reference at the cursor: `A1 → $A$1 → A$1 → $A1`.

#### What-if analysis, data tools, pictures and shapes, page layout

- **Calculation options** (Formulas menu): automatic or manual. In manual mode the status bar shows "Calculate"
  and formula cells keep their values until F9 (Calculate now). A formula you just typed is worked out at once.
  The mode is saved in xlsx files too.
- **References to other sheets**: `=Sheet2!B3`, `=SUM('Sales 2024'!B2:B13)`. When the other sheet changes, this
  sheet is worked out again when it is shown.
- **Sheet tabs**: right-click › Tab color (eight colors or none), Hide, Unhide. The last visible sheet cannot be
  hidden. In the workbook panel hidden sheets are greyed; click one to show it again.
- **Data table** (Data › What-if analysis): select the table, give the row and/or column input cell; every input
  value gets the formula's result (one or two variables).
- **Scenario manager**: keeps named sets of values for the changing cells; Show puts them back in and recalculates;
  **Summary** makes a new sheet comparing the result cells across scenarios.
- **Consolidate** (Data menu): several ranges (other sheets too) put together with Sum, Count, Average, Max, Min,
  Product, StdDev or Var, by position or by the labels in the top row / left column; written from the active cell.
- **Advanced filter**: a criteria range (column names on top; one row is AND, rows are OR) hides rows in place or
  copies the rows that pass elsewhere; unique records only is an option. **Show all rows** undoes it.
- **Sparklines** (Insert menu): line, column and win/loss — one small chart per row of the data in a location cell.
- **Pictures, shapes and text boxes** (Insert menu): a picture file; rectangle, rounded rectangle, oval, arrow, line;
  a text box. Drag to move, drag the bottom-right corner to resize; double-click (or right-click › Edit text) for the
  text and fill. Bring to front / send to back; Delete removes it. They stay on their cell when rows or columns go in.
- **Print area and print titles** (File menu): print only the selected range (shown with a dashed line) and repeat
  rows (`1:1`) at the top and columns (`A:A`) at the left of every page.
- **Evaluate formula** (Formulas menu): steps through a formula — references replaced by values, then the innermost
  functions one by one, then the result.
- **Watch window**: add cells to watch; a small window keeps showing their address, value and formula.
- **Spelling** (F7, Review menu): English words are checked against the built-in word list; unknown words are shown
  with suggestions — click one or edit the text, then **Change**, or **Ignore**. Korean text is not checked.
- **xlsx files** keep outline levels, tab colors, hidden sheets, manual calculation, print area and titles,
  sparklines, and pictures and shapes, and read them back.

#### View, page layout, insert, review, developer and data tools

The menu bar has ten menus: **File · Edit · View · Insert · Page Layout · Format · Formulas · Data · Review ·
Developer**. In the main window's data editor layout the same menus are in the main window's menu bar.

- **View**: **Split** (four panes at the active cell, each scrolling on its own), **New Window** (a second view of the
  sheet beside it; a click there selects the cell), **Arrange All** (side by side ↔ stacked), **Synchronous
  Scrolling**, **Normal · Page Break Preview · Page Layout** views ("Page n" on each page, solid lines for breaks put by
  hand, headers and footers shown), **Custom Views** (hidden rows and columns, frozen panes, zoom, print area and page
  setup saved under a name and shown again).
- **Page Layout**: **Page Setup** (paper A3 · A4 · A5 · B5 · Letter · Legal · Tabloid, orientation, scale or fit to
  pages, first page number, margins, center horizontally · vertically, print gridlines · headings, page order),
  margins **Normal · Wide · Narrow**, **Fit to One Page**, **Header/Footer** (left · center · right; `&P` page, `&N`
  pages, `&D` date, `&T` time, `&F` file, `&A` sheet), **Insert · Remove · Reset Page Breaks**. The print window and
  xlsx files keep all of it.
- **Insert**: **Symbol** (Latin, Greek, arrows, math, shapes, currency and more, plus special characters; double-click
  inserts), **Equation** (text such as `(a+b)/(c)`, `x^2`, `sqrt(x)`, `sum_(i=1)^n` drawn as math; a gallery), cell
  **Checkboxes** (TRUE/FALSE, click to switch), **Form Controls** (button, check box, option button, combo box, list
  box, spin button, scroll bar, group box, label; linked cell, input range, minimum, maximum, step, assigned macro), a
  **Chart on the sheet** (the selection as a chart floating over the cells, redrawn when values change), **Slicer ·
  Timeline** (click items, or years · quarters · months · days, to filter the rows), **PivotChart**, **3D Map** (country
  names or latitude · longitude on a globe or a flat map as columns, stacked or clustered columns, bubbles, a heat
  map, filled regions or dots; drag to turn, a time slider for one moment or a running total, scenes played as a tour
  and saved as a video; see below).
- **Review**: **New Comment** (threads with replies, `@name` mentions, resolve · reopen, previous · next, the comments
  pane), **Convert Notes to Comments**, **Track Changes** (who changed what and when; accept or reject one by one or
  all, the history as a new sheet), **Compare and Merge** (cell by cell against another sheet or a file, differences
  marked; fill empty cells or take their values), **Check Accessibility** (pictures without alternative text, merged
  cells, empty headers, low-contrast text, default sheet names …; a click goes to the cell), **Translate** (a
  `=TRANSLATE(…)` formula in the next column, filled when the answer arrives), **Protect Workbook** (a password stops
  adding, deleting and renaming sheets), **Share Workbook** (several people open and save one file; their changes are
  merged cell by cell three ways, a cell both changed is kept as a conflict; every sheet, on the desktop and the web; see below).
- **Developer**: **Macros** (run, edit, delete, new), the **Macro Editor** (Sub · Function · classes, If · For · Do ·
  Select Case, the Range · Cells · Worksheets · Workbook objects, events, MsgBox, running commands; **Check** tests the
  syntax, **Run Sub**, the Immediate pane; a Function can be used in sheet formulas; see below), **Record Macro** (entries and commands become a Sub), **Control Properties**, **Design
  Mode**.
- Macros, queries, the data model, the change history, workbook protection and 3D Map scenes are saved in .mychart
  files, and also inside xlsx and xlsm files: opened here again, they come back as they were. Macros, queries, workbook
  protection and custom views also go in the form other spreadsheet programs read (see below).
- **Data**: **Solver** (an objective cell to maximum, minimum or a value; variable cells; constraints ≤ · ≥ · = ·
  integer · binary · all different; simplex LP, GRG nonlinear, evolutionary), **Data Analysis** (descriptive
  statistics, regression, correlation · covariance, t · z · F tests, three kinds of ANOVA, histogram · Pareto, moving
  average, exponential smoothing, rank and percentile, sampling, random numbers, Fourier analysis — to a new sheet or a
  cell), **Forecast Sheet** (exponential smoothing with confidence bounds, a new sheet with a line chart), **Get Data**
  (a web table, a CSV / JSON / XML file, a sheet range, another query or a blank query; steps such as promote
  headers, remove · rename columns, change type, filter, sort, remove duplicates, replace values, split · merge
  columns, add column, index, group by, merge · append queries, unpivot, pivot, transpose, fill, keep top rows — with a
  preview), the **Queries pane · Refresh All**, the **Data Model** (relationships, measures, formula measures, calculated columns, KPIs) with a **Model
  Pivot** (CUBEMEMBER · CUBEVALUE formulas), **Linked Data Types** (stocks, currencies, geography; read fields as
  `=A2.Price`; **Insert Field** · **Refresh Data Types**).
- Tools that need the internet (web queries, stocks, currencies, translation, WEBSERVICE) keep the answers they got on
  this computer; without a connection they use those and say so ("No connection: showing the answer kept from …").
  Only an address never fetched gives an error. Geography fills in name, latitude and longitude from the built-in
  map data.

#### Macros, queries, the data model, sharing and 3D Maps

- **The macro language**: one module holds Subs, Functions, `Class … End Class` (Property Get · Let · Set) and
  `Sheet "name" … End Sheet` (that sheet's events); Dim · Const · Type · Enum · arrays (ReDim Preserve) · collections ·
  dictionaries, With, On Error (Resume Next · GoTo), ByRef arguments, text · math · date · format functions,
  WorksheetFunction, the Application · Workbook · Worksheets · Range objects (Value · Formula · formats · Offset · Resize ·
  End · CurrentRegion · Find · Replace · Sort · AutoFilter · Copy · comments · hyperlinks …), MsgBox · InputBox ·
  Debug.Print.
- **The whole workbook**: a macro reads and changes every sheet, and adds, deletes, renames, moves, hides and colours
  sheets and protects the workbook — all undone in one step.
- **Events**: Workbook_Open · Workbook_BeforeSave (Cancel = True stops the save) · Workbook_SheetChange, Worksheet_Change ·
  Worksheet_SelectionChange · Worksheet_Activate. A file opened for the first time asks first (**Enable macros**); events
  run only once allowed or after running one of its macros. Macros cannot touch files, programs or the network.
- **xlsm**: **Macro-enabled workbook (xlsm)** writes the macros as the macro project other spreadsheet programs open
  (each sheet with its code name), and the modules, classes and sheet modules of an xlsm another program saved are read.
- **Data model formulas**: measures are formulas (`SUM`, `CALCULATE`, `FILTER`, `ALL`, `RELATED`, `SUMX`, `DIVIDE`,
  `VAR … RETURN`, `SWITCH`, `IFERROR` …). **Calculated columns** add a column to a table with a formula per row.
  Filters follow the relationships, and CUBEVALUE uses them as they are. A wrong formula is refused with the reason.
- **Queries for other programs**: saved as xlsx, queries are also written in other spreadsheet programs' query formula
  language, so they appear in that program's query list and run there (a sheet range is read through a name). Their
  queries are read step by step and run here. A step this program does not have stops the run there; the whole query
  is kept and written back as it was (the queries pane says "partly here").
- **Share Workbook**: the saved file is watched; when someone else saves it, **every sheet** is merged cell by cell three
  ways and sheets they added come in. On the web the file's handle does the same, and windows of one browser sharing
  the same file send each other every edit at once.
- **3D Maps**: a globe or a flat map; seven layers (columns, stacked, clustered, bubbles, heat map, regions, dots);
  colours by category; a **time** slider (one moment, or adding up earlier times); **Add scene** (view, layer, columns
  and moment kept in the workbook); **Play tour** (flies between scenes, playing time); **Save video** (the tour as a
  WebM video). Opened again, the map starts at the first scene.
- **Another program's data model**: opening an xlsx another spreadsheet program made brings its model's
  **relationships** and **table names** (which sheet each table is on) into this program's data model; its
  **measures** show in CUBEVALUE by name with the values that program saved (their formulas only that program can work
  out, so they are kept, not shown). Saved as xlsx again, the model goes back **byte for byte**, the table ranges it
  reads written as the sheets are now — opened there, the model, measures and CUBE cells are all there; refresh it there
  after changing the data. When a sheet or column name the model reads is gone, the model is left out rather than
  writing a damaged file.
- **CUBE cells of a model made here**: other programs cannot read this model, so the xlsx gets those cells as
  **values** (numbers show there too) and keeps the formulas for this program, which turns them back into formulas when
  it opens the file.

#### Drag and drop

- **Moving cells**: over the **edge** of the selection the pointer turns into a move pointer; dragging shows where the
  cells go as a dashed box (its address in the name box). Dropped, values, formulas, formats, notes and links move
  together and other formulas that read them follow. When there is data at the place you are asked first; references
  to cells written over become `#REF!`.
- Hold **Ctrl** to **copy** (formulas move their relative references as in a paste); hold **Shift** to **insert** at the
  thick line (the cells there move down or right, the place the cells left closes up). Whole rows or columns dragged
  this way change their order. **Esc** while dragging cancels; pressing the edge without dragging selects that cell.
- **Sheet tabs**: drag a tab to reorder (a line shows where it goes); with Ctrl held a copy of the sheet goes there.
  The sheet list in the left workbook panel can be dragged up and down the same way.
- **PivotTable**: drag the field chips at the top of the dialog onto **Rows, Columns or Values** (the lists still
  choose too).
- **From outside**: text or a table dropped on a cell is pasted from that cell; **picture files** (PNG, JPG, GIF, WebP,
  SVG, BMP) dropped on a cell go in as a picture there. Data files still open as new charts.

### Picking an element of the chart to style it on its own

Anything drawn on the chart can be clicked: one bar, point or slice, the title, subtitle, legend, an axis title, the
axis and its labels, the grid lines, the plot area, the data labels, the chart's background. The picked element is
outlined on the chart and **its own properties** appear at the top of the properties panel — always with a **colour**
box, and size, weight, text, outline or opacity as the element has them. One bar (point, slice) gets its own fill
colour, outline colour, outline width and opacity (**Clear this item's own settings** takes them back), and the whole
series' colour is right there too. All of it is saved with the chart and shows in exported pictures and prints. × or a
click on an empty spot lets the element go.

## Properties panel

The right panel never gets narrower than its controls need (340 px in Korean, 390 px in English): no control is cut
or pushed onto a second line. A label longer than its column ends in "…"; hovering shows all of it.

### Data tab

- **Chart type**: also a dropdown; the type's description shows below it.
- **Column roles**: the roles the type needs — the category (X axis, names) column, the value series (one series per
  ticked number column; the dot shows its colour), X for scatter, X / Y / size / label / group for bubbles, open /
  high / low / close for candles, the group of treemaps and sunbursts, source and target for Sankey.
- **Sort**: table order, largest first, smallest first, by name (by the first series; the table keeps its order).
- **At most**: draws only that many items from the start (with sorting: "top 10").

### Data to draw (Data tab)

- **Chart the selected cells** (Ctrl+Shift+R): drag over cells in the table below and press it to draw only that part. The
  range shows as "A4:C8" and the cells outside it fade. **Chart the whole table** goes back.
- **New chart from the selection** opens a new chart with a copy of the chosen cells.
- **Series in**: **Columns (vertical)** makes each column a series (data typed down), **Rows (horizontal)** each row (data typed
  across: names in the first column, categories in the header).
- The cells can be edited at any time; the chart changes at once.

### Style tab

![Style tab](images/en/06-style-tab.png)

- **Titles**: title, subtitle, alignment (left, centre, right), note (source etc., bottom right).
- **Legend**: top, bottom, left, right, hidden. The legend button on the chart bar (Ctrl+Shift+G) steps through them.
- **Colours**: palette (20: Vivid, Classic, Balanced 10, Category 10, Pastel, Earth, Ocean, Sunset, Forest, Berry, Neon,
  Mono blue, Grayscale, Warm, Cool, Colour-blind safe, Retro, Corporate, Candy, Night sky), background (white, theme
  colour, transparent, own colour), border.
- **Text**: text size (0.6×–2×) and font (empty: the default font).

![Palettes](images/en/23-palette.png)

#### Fine look (Style tab)

- **Titles**: size, colour and weight of the title and subtitle.
- **Legend**: position (top, bottom, left, right, **own spot**, hidden), across / down of the own spot (%), text size and colour,
  marker (square, circle, line), a box. **Drag the legend** on the chart with the mouse to put it anywhere (own spot).
- **Plot area**: background, border, outer margin. **Text**: size and colour of the text in the chart.
- **Auto** next to a colour brings back the colour of the chart theme and the program theme.
- Every number is a **[−] value unit [+]** field: hold a button to keep stepping, or type the value. Some may be left empty
  for "automatic" (minimum, maximum, tick step …).

### Axes tab

![Combo chart and the Axes tab](images/en/05-combo-axes.png)

- **Axis titles**: X and Y axis titles, the second axis title of combo charts. Scatter and bubble charts use the X
  column's name when the X title is empty.
- **Value range**: minimum and maximum (empty: automatic), start at zero, scale (linear or log), lines on a second
  axis (combo).
- **Grid and labels**: horizontal and vertical grid lines, category label angle (Auto tilts labels 45° or 90° when
  they would overlap, and skips some when there are still too many).
- **Number format**: auto, plain, compact (12K), percent, scientific; decimals; prefix (₩, $) and suffix (%, °C, kg).
  Labels, ticks and value tips all use it.

Charts without axes (pie, treemap, Sankey …) show only the number format.

#### Axis look (Axes tab)

- **Axis titles**: X, Y (and second axis) titles, shown or not, size, colour. **Double-click** an axis title on the chart to
  edit it (empty brings back the automatic title).
- **Range**: minimum, maximum, **tick step**, begin at zero, linear or log scale.
- **Axis look**: axis line colour and width, tick label colour and size, X and Y tick labels shown or not.
- **Grid**: horizontal and vertical grid lines, grid colour, width and style (as the chart theme, solid, dashed, dotted), label angle.

### Series tab

![Series tab](images/en/07-series-tab.png)

- **Series** (**Slices** for pies): pick a colour, rename (= the column name), show or hide, back to the palette colour.
- **Lines and points**: line width, points, point size, smooth curve, area opacity, **trend line** (linear
  regression; point at it for the equation and R²).
- **Bars**: corner radius, gap between bars.
- **Data labels**: show values; label position for pies (outside: name and share / inside: share).

#### Mixed charts (Series tab)

Choose for each series how it is drawn (chart default, columns, line, smooth line, step line, area, points, lollipops) and its
**value axis** (left, right) to draw two or more charts in one (for example columns + line + area with a right axis). Column, line,
smooth, step, area, combo and lollipop charts can be mixed; choosing a mix on a chart that cannot (pie, stacked or sideways
charts) opens a window that says why. **Clear the mix** goes back. **Marks** sets the opacity and outline of every mark.

#### Right-click menus

The menu fits what was clicked: the legend (hide a series, its colour, legend position, box), an axis title (edit, show, axis
settings), an axis or its labels (axis settings, grid lines, tick labels), the title (edit, title look), a mark (hide its series,
colour, how it is drawn, labels, trend line) or an empty spot (the whole chart). Chart, table and tab menus always offer
**Copy · Export · Print**.

### More tab

![Heat map and the More tab](images/en/10-heatmap.png)

Settings of particular types: the donut's hole size; the start angle of pies, polar areas and sunbursts; the gap
between slices; the histogram's bins; the heat map's colour ramp (blues, greens, reds, purples, oranges, viridis,
diverging, heat); the gauge's minimum and maximum; the waterfall's total bar; increase and decrease colours. And the
**chart size** (width and height in pixels, with common sizes). The chart size is the export's default size.

## Importing data

![Import window](images/en/21-import.png)

**Data › Import data** (Ctrl+I) picks a file and opens a preview window.

| Format | Extensions | Notes |
| --- | --- | --- |
| CSV · text | .csv .txt .dat .prn | Delimiter found by itself (comma, semicolon, tab, pipe, spaces), commas and line breaks inside quotes, `sep=;` first line |
| TSV | .tsv .tab | Tab-separated |
| Workbook | .xlsx .xlsm | Sheet choice (opened: a tab per sheet), shared strings, date formats, tables that do not start at A1 |
| .xls (97-2003) | .xls | The older workbook format (BIFF8): a tab per sheet; text, numbers, dates, TRUE / FALSE and the calculated results of formulas (hidden sheets left out) |
| OpenDocument | .ods | Sheet choice, repeated rows and cells |
| JSON | .json .geojson | Arrays of objects, arrays of arrays, `{columns, rows}`, Chart.js `{labels, datasets}`, column objects `{A:[…]}`, `{name: value}`, `data` / `values` / `records` wrappers, GeoJSON properties, nested objects (a.b) |
| XML | .xml | The most repeated element as rows, its attributes and child elements as columns |
| HTML | .html .htm | One per table on the page (chosen like sheets), colspan |
| Markdown | .md | Pipe tables, the heading above names the table |
| MyOfficeWorks Create charts | .mychart | Opens the chart as it is |

The preview window's choices (the preview follows at once):

- **Sheet / table**, when there are several.
- **Header row**: auto (the first row is a header when it is all text and numbers follow), first row, none (A, B, C …).
- **Delimiter**, **encoding** (auto: UTF-8, else EUC-KR (CP949), then Windows-1252; UTF-16 with a BOM), **decimal
  mark** (auto, `1,234.5`, `1.234,5`).
- **Import into**: a new chart, or this chart (its data is replaced; its settings stay).

The chart type is guessed from the data: scatter for two or more number columns and no text, line for many rows, pie
for one value and a few rows, column otherwise.

Other ways in:

- **Open** (Ctrl+O) a data file: a new chart with the default import settings (Settings › Data import), no preview.
- **Drag and drop** files: drop CSV, TSV, xlsx, xls, ODS, JSON, .mychart and the other files from the file
  manager on any window of the program (the main window, its data area, the data editor window, the chart window) and
  each opens as a new chart tab in the main window. A dashed border shows while dragging; several files at once are
  fine.
- **Paste as new chart** (Ctrl+Shift+V): a new chart from the table on the clipboard (spreadsheet range, CSV, Markdown or
  HTML table, JSON).

### The clipboard (copy, cut and paste)

Copy and paste go through the **system clipboard**, to and from other programs.

- **Data → other programs**: select cells in the sheet or the table and press Ctrl+C (cut: Ctrl+X): both **tab-separated
  text** and an **HTML table** go on the clipboard, so spreadsheets, word processors and mail keep the cells apart.
- **Other programs → data**: a spreadsheet range, and also **a table copied from a web page or a document** (an HTML
  table), pastes cell by cell with Ctrl+V.
- **Chart → other programs**: Ctrl+C outside the table (on the chart or a panel) copies the **chart's picture (PNG)**,
  as Ctrl+Shift+C does. The chart window does the same.
- **Ctrl+V outside the table**: the table on the clipboard goes into the open chart's data (from the cell selected in
  the table). With no chart open, it becomes a new chart. In the chart window it goes into the main
  window's data.
- On the desktop, **Open with** from the file manager (.mychart is registered by the installer).

## Saving and exporting

- **Save** (Ctrl+S) and **Save as** (Ctrl+Shift+S) write a `.mychart` file (JSON) with the data and the chart
  settings. A chart made from a data file asks where to save the first time.

![Export window](images/en/20-export.png)

**File › Export** (Ctrl+E) opens a window with a preview.

| Format | Content | Transparent background |
| --- | --- | --- |
| PNG | The safe choice | yes |
| JPEG | Compressed photo picture, quality | no (white) |
| WebP | Small web picture, quality | yes |
| GIF | 256-colour picture | yes (hard edges) |
| AVIF | The smallest modern picture (the desktop program encodes it itself), quality | yes |
| SVG | Vector picture (sharp at any size; values on hover) | yes |
| PDF | The chart on page 1, the data table after it; paper and orientation | no (white) |
| HTML | The chart (a page with value tips) and the data table | yes |
| DOCX (.docx) | The chart picture and the data table | no (white) |
| Markdown | Markdown with the picture inside, and the data table | no (white) |

Choose the size (width and height, common sizes), scale (1×–4×; the real pixels are shown), background (as the
chart's setting, program theme, white, and **transparent** for the formats that keep it — a small checkerboard on a
format button marks them; with transparent chosen, switching to JPEG and the like makes it white and switching back
makes it transparent again) and whether to include the data table. **Copy** puts the picture
with these settings on the clipboard. To skip the window, pick the format in **File › Export as**.

- **Copy chart picture** (Ctrl+Shift+C) copies the chart as PNG (as SVG code where the clipboard takes no pictures).
- **Edit › Copy**: SVG code, the whole table (tab-separated), the selected cells.
- **File › Export data**: CSV (comma, with a BOM for spreadsheet programs), TSV, JSON (array of objects), Markdown table, HTML table,
  Workbook (xlsx), Macro-enabled workbook (xlsm).

## Printing

![Print window](images/en/22-print.png)

**File › Print** (Ctrl+P) opens its own window, every setting in one column on the left: printer and copies (Windows), paper (A3, A4, A5, B4, B5, Letter, Legal,
Tabloid or a **custom size**: width and height in mm), orientation, margins (none, narrow, normal, wide or **custom**:
top, bottom, left and right in mm each), size (fit to page, actual size or a **scale** of 10–400 %), **centring**
(across and down; off puts it at the top left), the **page range** (from and to page; to page 0 = to the last page),
header and footer and their text, the **date in the header and page numbers in the footer**, the **header and footer
text size** (6–18 pt), a **watermark** (faint slanted text across the middle of each page, such as Confidential), and the
data table on the next pages. Every change shows in the preview at once and is kept for the next print (printer and
copies aside). The page preview is right beside them; **Print** prints at once on the chosen printer, without a system
dialog (where no printer list is available, the system dialog opens). In the browser, the browser's print dialog opens.

Wherever Print is pressed, the same separate print window opens: the toolbar, the File menu, Ctrl+P, the right-click menus of
the chart, the table and the tabs, and **Print in the user's guide and tutorial document windows** (Ctrl+P). A document is laid
out on pages of the chosen paper, orientation and margins (a heading stays with what follows, long tables split with their
head repeated); the chart-only choices (size, data table) are not shown.

## Settings

![Settings window](images/en/25-settings.png)

Theme, language, the start screen, pop-up windows and the screen change are **common settings**. They are changed only in
the **Settings** window of the MyOfficeWorks start screen and apply to all four functions at once. Create charts has no
program theme of its own.

- **General**: theme (random theme included), language.
- **Start screen**: moving background, card opacity, auto change, arranging the cards.
- **Pop-up windows**: show the welcome window at start, open it.
- **Screen change**: the kind of 3D effect, speed, speed curve, depth, preview.

**Edit › Settings** (Ctrl+Shift+P) in Create charts holds only this function's own items. Its tabs:

- **General**: at the top, a note on the common settings with the button **Open common settings** (goes to the start
  screen and opens its settings; this function closes). Below it: reopen last files at start, ask before deleting rows
  and columns, status bar clock, status bar, last folder used, tutorial.
- **Font**: interface font, size, weight, italic, interface zoom.
- **Workspace**: grid position, the three panels, grid row height, value tips on charts, chart animation.
- **New charts**: default palette, background, legend position, data labels, bar corners, width and height, chart font.
- **Data import**: header row, delimiter, encoding, decimal mark (every row is read, with no limit).
- **Recent**: manage the recent files and folders.
- **Shortcuts**: every keyboard shortcut.

**Defaults** puts back only this function's settings; the theme and the language stay as they are.

The **theme** buttons (the palette button on the toolbar for a random theme, the arrow next to it to choose, the status
bar) and the **language** buttons (the flag button or Ctrl+Shift+L, 한국어 ↔ English) are shortcuts to the common
settings: what you change there changes for every function. The theme list holds only the themes; there is no custom
theme of your own. The chart's own palette and chart theme (see [Chart themes](#chart-themes)) are a separate matter,
set per chart. With the chart background set to "Theme colour" the chart follows the theme.

![Dark theme](images/en/16-dark.png)

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+N | New chart |
| Ctrl+O | Open |
| Ctrl+S / Ctrl+Shift+S | Save / Save as |
| Ctrl+W | Close chart |
| Ctrl+P | Print |
| Ctrl+I | Import data |
| Ctrl+E | Export |
| Ctrl+Shift+C | Copy chart picture |
| Ctrl+Shift+V | Paste as new chart |
| Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) | Undo / Redo |
| Ctrl+Enter / Ctrl+Shift+Enter | Add row / Add column |
| Ctrl+Shift+T | Swap rows and columns |
| Ctrl+Shift+R | Chart the selected cells |
| Ctrl+Shift+I | Data statistics |
| Ctrl+Shift+D | Detach the data editor window |
| Ctrl+Alt+D | Chart in its own window |
| Ctrl+PageDown / Ctrl+PageUp | Next / previous sheet |
| Shift+F11 | New sheet |
| Ctrl+L | Data labels |
| Ctrl+Shift+G | Move legend |
| Ctrl+K | Colour palette |
| Ctrl+[ / Ctrl+] | Previous / next chart type |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / out / fit |
| Ctrl+Shift+1 / Ctrl+J / Ctrl+Shift+2 | Chart types / data grid / properties panel |
| Ctrl+Tab | Next chart |
| Ctrl+Shift+L | Switch language (every function) |
| Ctrl+Shift+H | MyOfficeWorks start screen |
| Ctrl+Shift+P | Settings |
| F11 | Tutorial |
| F1 | About |
| F10 | Open the menus — ← → move to the next menu; with a menu open, pointing at another opens it, and submenus open when pointed at |
| Arrows · Tab · Enter · F2 · Delete · Ctrl+C · Ctrl+X · Ctrl+V | Move, edit, clear, copy, cut and paste in the data grid (system clipboard) |
| Ctrl+C / Ctrl+V (outside the table) | Copy the chart's picture / paste the clipboard's table into the data |

## File format

`.mychart` is UTF-8 JSON:

```json
{
  "format": "mychart", "version": 1, "app": "MyOfficeWorks",
  "created": "…", "modified": "…",
  "chart": { "type": "column", "title": "…", "subtitle": "…",
             "mapping": { "category": 0, "values": [1, 2] },
             "options": { "palette": "vivid", "legend": "bottom", "width": 1024, "height": 640, "…": "…" } },
  "data": { "columns": [{ "name": "Month", "type": "text" }, { "name": "Sales", "type": "number" }],
            "rows": [["Jan", 120], ["Feb", 141]] }
}
```

The numbers in `mapping` are positions in `data.columns` (from 0). A file of several sheets also has
`"sheets": [{ "name", "chart", "data", "sheet"? }, …]` and `"activeSheet"` (the sheet shown); the top `chart` and `data`
are that sheet's (older versions open it). The installation folder (for the web version, the
repository) has the 30 samples as `.mychart` in `samples/`, and in `samples/data/` the same table as CSV, TSV, JSON,
xlsx, Markdown, HTML and XML.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Korean text looks garbled | In the import window, set the encoding to EUC-KR (CP949) or UTF-8. |
| Numbers come in as text | Set the decimal mark, or right-click the header › Column type › Number. |
| The header row comes in as data | Set the header row to "First row" in the import window. |
| The chart says "Choose at least one number column" | Tick one or more value series on the Data tab. |
| Exported JPEG or PDF has a white background | Those formats have no transparency. Use PNG, WebP, AVIF or SVG. |
| AVIF fails in the browser | The browser has no AVIF encoder: use the desktop program. |
| Copying the picture pastes SVG text | The clipboard takes no pictures there. Export a PNG instead. |

## Installing and building

- Web: `npm install`, then `npm run dev` (development server at `http://localhost:1476`) or `npm run build:webapp`.
- Windows setup: the installer first opens an **installation language** window (titled "MyOfficeWorks 1.0.0", the program
  icon in its title bar). Choose Korean or English and press OK: the installation runs in that language and the program opens
  in it at its first start afterwards (a language chosen later in the start screen's Settings is kept). Cancel ends without changing anything.
- Installers: `npm run build:win` (NSIS .exe), `npm run build:mac` (.dmg), `npm run build:linux` (.deb, .rpm,
  .AppImage), `npm run build:all` (everything this OS can build). They are copied to `release/` and the project root.
- Tests: `npm test` (unit, texts, Rust, web E2E, tutorial, desktop E2E + the installation language window); quickly:
  `npm run test:quick`. The results end in an aligned colour table (pass, fail, skip, total, pass-rate bar, time per category).
- One installation at a time: installing removes an earlier one and asks whether to delete the old user data.
  Several copies of the program can run at once.
