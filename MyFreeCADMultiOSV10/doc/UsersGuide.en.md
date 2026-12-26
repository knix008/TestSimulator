# MyDraftCAD user’s guide

A program for exact two-dimensional drawings that are printed to scale. The programs for Windows, macOS and Linux and the web version share one engine and one page.

If you are new here, begin with the [tutorial](Tutorial.en.md): it draws a bearing plate in ten steps. This text is for looking things up.

## 1. Getting started

### The start page

![Start page](images/en/start.webp)

The program opens with a page of cards.

| Card | What it does |
|---|---|
| Shortcuts | Continue the last work, open a file, command words, settings, keys, themes |
| Recent | Files opened lately. The desktop program opens them where they are, the web version opens the copy the browser kept |
| New drawing | 12 sheets with paper, scale, layers and title block ready |
| Draw by typing | A click runs the command: a good way to learn the command line |
| Example drawings | 25 drawings: machines, buildings, electric, patterns, everyday |
| Moving background | 12 backgrounds, their speed, transparency and change |

Drag the four lines at the top left of a card to move it, the dots at its lower right to resize it. **Tidy** restores the first arrangement. **Start page settings** decides which cards are shown.

![Start page settings](images/en/startsettings.webp)

### The window

![The drawing window](images/en/window.webp)

- **Title row**: menus, the name of the drawing, three blue buttons that show and hide the panels.
- **Toolbar**: from new drawing to print, undo, zoom, grid and rulers, the current layer, colour, width and line type.
- **Tool tabs**: 121 tools in ten groups. Type a name or a command word into **Find a tool** to get there directly.
- **Prompt row**: what the tool waits for, and its settings.
- **Left panel**: layers, blocks, parts.
- **Right panel**: properties of the selection, or of the drawing when nothing is selected.
- **Lower panel**: the command line and its messages.
- **Status bar**: coordinates, distance and angle from the relative zero, snapping, number of entities, zoom.

The red button of a panel folds it; drag its edge to resize it, double-click the edge for the usual size.

### Several drawings

Every drawing has a tab. `Ctrl+Tab` goes to the next one. Closing a tab with unsaved changes asks whether to save them. What is copied in one drawing can be pasted into another.

## 2. Drawing

### Using a tool

1. Press the tool or type its command word.
2. Click the points the prompt row asks for. A blue preview shows what comes next.
3. Change lengths, angles and numbers in the prompt row if needed. The preview follows at once.
4. Tools that take any number of points, such as Line, end with `Enter` or **Apply**.

![Drawing a line](images/en/drawing.webp)

| To | Do this |
|---|---|
| Finish | `Enter`, the right mouse button, or **Apply** |
| Leave the tool | `Esc` or **End**. Lines already clicked stay |
| Take back the last point | `Backspace` |
| Use the last tool again | `Enter` while no tool is in use |
| Close a line | **Closed** in the prompt row, or `c` on the command line |

### Moving around

- **Zoom**: the wheel, around the pointer.
- **Move**: drag with the middle button. `Shift` with the wheel moves sideways.
- **Show everything**: `F`, or double-click the middle button.
- **Zoom to a window** and **Previous view**: in the toolbar.
- **Keep this view**: in the View menu. The right panel lists the kept views.

On a touch screen two fingers move and zoom.

### Snapping

While a tool is in use the pointer jumps to exact points near it and says what they are.

![Snapping to a centre](images/en/snapping.webp)

| Kind | Snaps to |
|---|---|
| Grid | Crossings of the grid |
| End point | Ends of lines and arcs, nodes of polylines |
| Middle | The middle. With a higher number in the settings also thirds, quarters and so on |
| Centre | Centres of circles, arcs and ellipses |
| Quadrant | Top, bottom, left and right of a circle |
| Crossing | Where two entities meet |
| On entity | The nearest point of an entity |
| Distance | A point at a set distance from the end |
| Perpendicular, tangent | The foot of the perpendicular from the last point, and where a line touches |

The buttons of the status bar switch each kind. `Shift` with the right mouse button opens the same list in the drawing.

![Snap menu](images/en/snapmenu.webp)

**Directions** can be held level, upright, orthogonal or in steps of an angle. `F8` switches orthogonal.

The **relative zero** is the red mark. Relative coordinates count from it. It follows every point you click, unless you lock it.

## 3. The command line

Typing over the drawing goes straight to the command line.

![Drawn by typing](images/en/typing.webp)

### Coordinates

| Typed | Means |
|---|---|
| `10,20` | X 10, Y 20 |
| `@5,0` | 5 to the right of the relative zero |
| `50<30` | 50 from the origin at 30° |
| `@50<30` | 50 from the relative zero at 30° |

Any number can be a formula: `25.4*3/2`, `sqrt(2)*10`, `sin(rad(30))`. Trigonometric functions count in radians; `rad()` converts degrees.

### Settings of a tool

With a tool in use, `name=value` changes a setting. A number alone goes to the first setting that takes one.

```
cc            Circle (centre, radius)
radius=12.5   the radius
0,0           the centre
40,0          the same circle once more
k             leave the tool
```

Use `;` to write several on one line: `rec; 0,0; 120,80`

### Other words

| Word | Means |
|---|---|
| `k` | Leave the tool and forget the points clicked |
| `u`, `r` | Undo, redo |
| `sa`, `tn` | Select all, select nothing |
| `cal` | The calculator; type it again to leave |
| `x=12.5` | Names a value: use `x` in formulas |
| `name=rec; 0,0; 9,9` | Names commands: `\name` runs them |
| `rh` `rv` `rr` `rn` | Level, upright, orthogonal, free |
| `se` `sm` `sc` `si` `sn` `sd` `sg` `os` | Snap to ends, middles, centres, crossings, entities, distance, grid, nothing |

The up and down arrows bring back earlier commands.

### Command files

Write what you do often into a text file, one command a line, and run it with `Tools → Run a command file`. Lines that begin with `#` are remarks. A wrong line stops the file, and its number is shown.

### Finding a command

`Tools → All command words` lists every tool with its words. Click one to use it.

![Command words](images/en/commands.webp)

## 4. Selecting and changing

### Selecting

- Click an entity. With `Shift` a click adds or removes.
- Drag **left to right**: the blue window selects what is entirely inside.
- Drag **right to left**: the green window also selects what it touches.
- The Edit menu selects everything, the opposite, connected entities, the same kind and the same colour.

![Selecting with a window](images/en/selecting.webp)

Select first and then choose a tool, or choose the tool first, select, and press `Enter`.

### Changing by hand

- Drag the selection to move it. Arrow keys move it one step, with `Shift` ten.
- Drag the square grips to change ends, radii and nodes.
- Double-click a text or a dimension to change its words, a block to change the block.

### The panel of properties

![Properties of a circle](images/en/properties.webp)

Layer, colour, width and line type, and the coordinates, radius, length and angle as numbers. Lengths and areas are shown here too. For several entities the panel shows what they share.

### Tools that change

![Rotating copies](images/en/modify.webp)

Move, Rotate, Scale and Mirror have **Keep the original** and **Copies**, so they copy and repeat as well. Three copies make three more at equal steps.

- **Trim / extend**: click the limit, then the line on the side that **stays**. A short line is extended, a long one is cut.
- **Fillet, bevel**: click two sides. Two sides of one polyline change the corner of that polyline.
- **Cut out between crossings**: removes the piece you click up to the crossings on both sides.
- **Stretch**: moves only the ends inside the window; lines that cross it are stretched.
- **Explode**: turns blocks, polylines, dimensions and hatches into single lines.

## 5. Text, hatches, dimensions

### Text

There is **Text** for one line and **Text block** for several. The tool opens a window for the words, with buttons for signs such as Ø ± °. A text block with a **line width** breaks its lines there.

### Hatches

**Hatch (inside point)** finds the boundary around the place you click and leaves islands empty. **Hatch (selected boundary)** fills what you selected before. There are 24 patterns.

![Hatch patterns](images/en/hatching.webp)

The scale counts in units of the drawing, not of the paper: on a sheet at 1:50 use about 50.

### Dimensions

![A shaft with dimensions](images/en/dimensions.webp)

Click two points and the place of the dimension line. **Continued** and **baseline dimensions** begin with an existing dimension and then take one point each. In the text of a dimension `<>` is the measured value: `4×<>` gives 4×25.

Their look is set in `Edit → Drawing settings` for all dimensions of the drawing.

![Look of the dimensions](images/en/dimsettings.webp)

Set the **overall scale** to the scale of the sheet: with 50 on a sheet at 1:50 the text is 2.5 mm high on paper. Lengths can be shown as decimal, engineering, architectural (feet and inches) or fractions; angles as degrees, degrees with minutes and seconds, radians or gradians.

## 6. Layers, blocks, parts

### Layers

![Layers](images/en/layers.webp)

Every layer has a colour, a width and a line type, which new entities follow. The pictures in each row mean **shown, locked, printed, construction**.

- Click the name to make a layer the current one, double-click it to change it.
- What is on a locked layer is seen but cannot be selected.
- Lines on a construction layer go on for ever and are not printed.

![Changing a layer](images/en/layerform.webp)

### Blocks

A block is several entities as one. Select them, choose **Make a block** and click its reference point.

![Blocks](images/en/blocks.webp)

Changing a block changes every place it is used. **Change the block** opens it in a tab of its own, **Block is done** returns. When you insert it you can give factors, a rotation, columns and rows.

`File → Import a file as a block` brings in another drawing.

### Parts

![Parts](images/en/parts.webp)

There are 50 parts: electric symbols, furniture and bathroom, machine elements and more. Click one and then the drawing. Parts are made in millimetres and converted to the unit of the drawing. **Add to my parts** keeps a block of yours for other drawings.

## 7. Measuring

![Distance of two points](images/en/measuring.webp)

The tools of the **Measure** tab tell distances, angles, total lengths, areas and circumferences, and keep them among the messages. **Data of entities** shows everything about the selection.

## 8. Paper and printing

### Paper and scale

![Paper and scale](images/en/paper.webp)

Things are always drawn in their real size. How much smaller they are on paper is set in `File → Paper and scale`. **Fit the drawing** finds a usual scale that fits. More sheets split a large drawing.

`F4` shows the paper on the drawing, `View → Move the paper` drags it. `F3` shows line widths as they will be printed.

![The drawing on its paper](images/en/onpaper.webp)

### The print window

`Ctrl+P` opens the print window, a window of its own.

![Print window](images/en/printing.webp)

Printer, paper, orientation, size, margins, header, footer and pages are on the left, the result is on the right.

- **True to scale** prints at the scale of the sheet, **Fit the paper** as large as the paper allows.
- The Windows program prints straight to the printer chosen here and saves PDF files. On macOS, Linux and the web the print dialog of the system follows.

The guide and the tutorial print from the same window, with several pages on one sheet if you like.

![Printing the guide](images/en/printguide.webp)

## 9. Files

| Format | Opens | Saves |
|---|---|---|
| MDC | Yes | Yes. The program’s own file, which holds everything |
| DXF | Yes, text and binary | Yes, release 2000 |
| SVG | - | Yes |
| PNG, JPEG, WebP | As a picture in the drawing | Yes |
| Point files (txt, csv) | As points, a polyline or a curve | - |

If a DXF file holds entities that cannot be read, their kinds and numbers are shown. DWG files cannot be read yet: save them as DXF in the program they come from.

Your work is kept aside every few minutes. If the program ended unexpectedly, press **Continue** on the start page.

### Without a window

The `mdc` command handles drawings without a window.

```
mdc convert part.dxf part.svg
mdc run commands.txt plan.mdc
mdc info plan.dxf
mdc tools
```

## 10. Settings

![Settings](images/en/viewsettings.webp)

| Tab | Holds |
|---|---|
| General | Language, recovery copies, notices, recent files, the offer of the tutorial |
| Start page | What to show at the start, the cards, the moving background |
| Appearance | Theme, font, text size, names of the tools, status bar, panel widths |
| Drawing area | Grid, rulers, line widths, long cross hairs, the wheel |
| Selecting, snapping | How near the pointer must be, the colour of the selection, steps of the arrow keys |

On a dark theme black lines are shown white and dark colours are lifted. The colours in the file stay as they are, and so do prints.

![A dark theme](images/en/dark.webp)

## 11. Keys

| Key | Does | Key | Does |
|---|---|---|---|
| `Ctrl+N` | New drawing | `Ctrl+Z` | Undo |
| `Ctrl+O` | Open | `Ctrl+Y` | Redo |
| `Ctrl+S` | Save | `Ctrl+X` `Ctrl+C` `Ctrl+V` | Cut, copy, paste |
| `Ctrl+Shift+S` | Save as | `Ctrl+A` | Select all |
| `Ctrl+W` | Close the tab | `Ctrl+I` | Invert the selection |
| `Ctrl+Tab` | Next tab | `Del` | Delete |
| `Ctrl+P` | Print | `Enter` | Finish, last tool again |
| `F` | Show everything | `Esc` | Step back, stop |
| `+` `-` | Zoom in, out | `Space` | To the command line |
| `F1` | User’s guide | `F2` | Draft display |
| `F3` | Line widths | `F4` | Paper |
| `F7` | Grid | `F8` | Orthogonal |
| `F9` | Snap to the grid | | |

## 12. Every tool

With the words for the command line. Where there are several, any of them will do.

### Lines

| Tool | Words | Settings |
|---|---|---|
| Line | `l`, `li`, `line` | Closed `closed` |
| Line at an angle | `la`, `lineangle` | Angle `angle`, Length `length`, Placed by `from` |
| Horizontal line | `hor`, `horizontal` | Length `length`, Placed by `from` |
| Vertical line | `ver`, `vertical` | Length `length`, Placed by `from` |
| Rectangle | `rec`, `rect`, `rectangle` | Rotation `angle`, Corners `corner`, Corner size `size` |
| Rectangle by size | `rectsize` | Width `width`, Height `height`, Rotation `angle`, Placed by its middle `middle` |
| Parallel through a point | `pp`, `ptp` | Number `count` |
| Parallel | `o`, `pa`, `offset`, `parallel` | Distance `distance`, Number `count` |
| Bisector | `bi`, `bisect` | Length `length`, Number `count` |
| Tangent from a point | `tanpc`, `tangentpc` |  |
| Tangent of two circles | `tancc`, `tangentcc` |  |
| Tangent at a right angle | `tanortho` | Length `length` |
| Perpendicular | `ortho`, `perp` | Length `length` |
| Perpendicular from a point | `drop` |  |
| Line at a relative angle | `relangle` | Angle `angle`, Length `length` |
| Polygon (centre, corner) | `poly`, `polygon` | Sides `sides` |
| Polygon (centre, side) | `polyct`, `polygonct` | Sides `sides` |
| Polygon (two corners) | `poly2`, `polygon2v` | Sides `sides` |
| Star | `star` | Points `sides`, Inner ratio `ratio` |
| Freehand line | `fhl`, `free` |  |
| Centre mark | `cl`, `cross` | Overhang `over` |

### Circles

| Tool | Words | Settings |
|---|---|---|
| Circle (centre, point) | `ci`, `circle` |  |
| Circle (centre, radius) | `cc`, `circlecr` | Radius `radius` |
| Circle (2 points) | `c2`, `circle2` |  |
| Circle (2 points, radius) | `c2pr` | Radius `radius` |
| Circle (3 points) | `c3`, `circle3` |  |
| Concentric circle | `cco` |  |
| Touching one, through 2 points | `ct2p` |  |
| Touching two, through a point | `ct2`, `tan2` |  |
| Touching two, with a radius | `ctr`, `ttr` | Radius `radius` |
| Touching three | `ct3`, `tan3` |  |
| Circle inside a polygon | `ic` |  |

### Curves

| Tool | Words | Settings |
|---|---|---|
| Arc (centre, point, angles) | `arcc` | Clockwise `reverse` |
| Arc (3 points) | `a`, `ar`, `arc` |  |
| Arc (2 points, radius) | `a2r` | Radius `radius`, Clockwise `reverse` |
| Arc (2 points, angle) | `a2a` | Angle `angle`, Clockwise `reverse` |
| Arc (2 points, length) | `a2l` | Length of the arc `length`, Clockwise `reverse` |
| Arc (2 points, height) | `a2h` | Height `height`, Clockwise `reverse` |
| Concentric arc | `aco` | Distance `distance` |
| Arc tangent to a line | `at` | Set by `by`, Radius `radius`, Angle `angle` |
| Spline (control points) | `spl`, `spline` | Degree `degree`, Closed `closed` |
| Spline through points | `stp`, `spline2` | Closed `closed` |
| Ellipse arc | `ea` | Clockwise `reverse` |
| Plot of a function | `plot` | x(t) `x`, y(t) `y`, t from `first`, t to `last`, Steps `steps`, As `as` |
| Gear | `gear` | Module `module`, Teeth `teeth`, Pressure angle `pressure`, Rotation `angle`, Pitch circle `pitch` |

### Ellipses

| Tool | Words | Settings |
|---|---|---|
| Ellipse (axes) | `el`, `ellipse` |  |
| Ellipse (foci, point) | `ef` |  |
| Ellipse (4 points) | `e4` |  |
| Ellipse (centre, 3 points) | `ec3` |  |
| Ellipse inside 4 lines | `ei`, `ie` |  |

### Polylines

| Tool | Words | Settings |
|---|---|---|
| Polyline | `pl`, `polyline` | Segment `seg`, Radius `radius`, Angle `angle`, Clockwise `reverse`, Closed `closed` |
| Add a node | `pna` |  |
| Append nodes | `pne` |  |
| Delete a node | `pnd` |  |
| Delete between two nodes | `pnb` |  |
| Join two segments | `pst` |  |
| Parallel polylines | `ppa` | Distance `distance`, Number `count` |
| Polyline from pieces | `pj`, `join` | Largest gap `reach` |

### Text, hatch

| Tool | Words | Settings |
|---|---|---|
| Point | `po`, `point` |  |
| Text | `txt`, `text` | Text `text`, Height `height`, Rotation `angle`, Aligned `along`, Vertical `up`, Letter width `stretch`, Font `font` |
| Text block | `mtxt`, `mtext` | Text `text`, Height `height`, Line width `width`, Rotation `angle`, Aligned `along`, Vertical `up`, Line spacing `spacing`, Font `font` |
| Hatch (inside point) | `ha`, `hatch` | Pattern `pattern`, Scale `scale`, Rotation `angle` |
| Hatch (selected boundary) | `hs` | Pattern `pattern`, Scale `scale`, Rotation `angle` |
| Picture | `image` | Width `width`, Rotation `angle` |
| Filled polygon | `so`, `solid` |  |

### Dimensions

| Tool | Words | Settings |
|---|---|---|
| Aligned dimension | `da` | Text (<> = measured) `label` |
| Linear dimension | `dr` | Rotation `angle`, Text (<> = measured) `label` |
| Horizontal dimension | `dh` | Text (<> = measured) `label` |
| Vertical dimension | `dv` | Text (<> = measured) `label` |
| Radial dimension | `dimradial` | Text (<> = measured) `label` |
| Diametric dimension | `dimdiameter` | Text (<> = measured) `label` |
| Angular dimension | `dimangular` | Text (<> = measured) `label` |
| Arc length dimension | `dimarc` | Text (<> = measured) `label` |
| Ordinate dimension | `dor` | Origin X `ox`, Origin Y `oy`, Text (<> = measured) `label` |
| Baseline dimensions | `dbl` | Distance `distance` |
| Continued dimensions | `dco` |  |
| Leader | `ld`, `leader` | Text `text` |

### Modify

| Tool | Words | Settings |
|---|---|---|
| Move / copy | `mv`, `move` | Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate | `ro`, `rotate` | Angle `angle`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate by pointing | `rp` | Keep the original `keep`, Use the current pen `pen`, To the current layer `layer` |
| Scale | `sz`, `scale` | Factor X `x`, Factor Y `y`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Mirror | `mi`, `mirror` | Keep the original `keep`, Use the current pen `pen`, To the current layer `layer` |
| Move and rotate | `mr` | Angle `angle`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate about two centres | `r2` | Angle `angle`, Spin `spin`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rectangular array | `arr`, `array` | Columns `cols`, Rows `rows`, Distance X `dx`, Distance Y `dy`, Rotation `angle` |
| Polar array | `arp` | In all `copies`, Whole angle `angle`, Turn them `turn` |
| Align by two points | `al`, `align` | Scale as well `scale`, Keep the original `keep` |
| Reverse the direction | `revert` |  |
| Trim / extend | `tm`, `trim` |  |
| Trim both | `t2`, `tm2` |  |
| Lengthen | `le`, `lengthen` | Amount `amount`, As the whole length `total` |
| Offset | `of` | Distance `distance`, Number `count` |
| Bevel | `ch`, `bevel` | Length 1 `a`, Length 2 `b`, Trim the corner `cut` |
| Fillet | `fi`, `fillet` | Radius `radius`, Trim the corner `cut` |
| Divide at a point | `di`, `divide`, `cut` |  |
| Divide evenly | `dive` | Pieces `count`, Make `as`, Tick size `size` |
| Cut out between crossings | `bo` |  |
| Stretch | `ss`, `stretch` |  |
| Same properties | `sp`, `matchprop` |  |
| Give the current pen | `cp` | To the current layer `layer` |
| Explode | `xp`, `explode` |  |
| Text into letters | `xt` |  |
| Delete | `er`, `delete` |  |
| To the front | `top` |  |
| To the back | `bot` |  |
| In front of | `raise` |  |
| Behind | `lower` |  |

### Blocks

| Tool | Words | Settings |
|---|---|---|
| Make a block | `bc`, `block` | Name `name`, Replace by the block `keep` |
| Insert a block | `in`, `insert` | Block `block`, Factor X `x`, Factor Y `y`, Rotation `angle`, Columns `cols`, Rows `rows`, Distance X `dx`, Distance Y `dy` |
| Copy with a reference point | `cb` |  |
| Cut with a reference point | `cx` |  |
| Paste | `pt`, `paste` | Rotation `angle`, Factor `scale` |

### Measure

| Tool | Words | Settings |
|---|---|---|
| Coordinates | `id` |  |
| Distance of points | `dpp`, `dist` |  |
| Distance to an entity | `dpe` |  |
| Angle of lines | `ang`, `angle` |  |
| Angle of points | `ang3` |  |
| Total length | `le2`, `totallength` |  |
| Area and circumference | `ar2`, `area` |  |
| Area of the selection | `as` |  |
| Data of entities | `ls`, `list` |  |

## 13. Questions

**The line does not snap to the point I want.** See whether that kind of snapping is on in the status bar. In a crowded drawing switch on only what you need.

**The hatch does not work.** The boundary must be closed. Close small gaps with Trim / extend, or with Fillet and a radius of 0.

**The text of the dimensions is too small or too large.** Set the **overall scale** in `Drawing settings → Dimensions` to the scale of the sheet.

**Something cannot be selected.** Its layer may be locked.

**Some lines are missing on paper.** Printing is switched off for their layer, or it is a construction layer.
