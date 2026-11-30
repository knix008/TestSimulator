# MySVGEditor User's Guide

MySVGEditor draws and edits SVG vector graphics. It runs as a desktop app on Windows, macOS and Linux (Tauri) and in a web browser, with the same window. Drawings are standard SVG files, ready for web pages, print and other drawing programs (Inkscape, Illustrator …).

## 1. The window

![The main window](images/en/window.webp)

| Part | What it does |
| --- | --- |
| Menu bar | Home · File · Edit · Object · Path · Text · Effects · View · Help. It is also the title bar (drag to move the window, double click to maximize). |
| Toolbar | Frequent commands: new, open, save, export, print, undo, duplicate, delete, group, order, flip and rotate, align, path operations, zoom, grid, snapping, guides, rulers, panels, theme, language, settings |
| Toolbox (top of the left panel) | The 23 drawing tools; a single column when the left panel is folded |
| Tool options bar (above the canvas) | The current tool's options; with the selector, the selection's X, Y, width and height |
| Canvas | The page on a desk, rulers on top and left |
| Left panel | Layers · Objects (tree) · Symbols (shape library) · Explorer |
| Right panel | The colour palette on top, then Properties · Align and transform · XML attributes · Swatches · History |
| Bottom panel | SVG source · Problems · Log |
| Status bar | Tool, fill and stroke of the selection, pointer position, layer, saved state, zoom, page size. Drag the dotted corner at the bottom right to resize the window |

The left and right panels fold with the arrow in their title bar (icon and name) at the top, the bottom panel with the arrow at the right end of its tab bar; the three buttons at the right of the window's title bar fold and unfold the left, bottom and right panels too. Drag the borders between panels to resize them, and the divider under the toolbox to change its height (double click: automatic). The colour palette has no divider: it is always tall enough to show every colour.

In the desktop app (Windows) menus open as windows of their own, so they show in full even when the app's window is small. Long menus are grouped into submenus: no menu is longer than 18 rows.

## 2. The start page

![The start page](images/en/start.webp)

Cards over a moving background. The program card on top stays where it is; move the others by their handle (≡) and resize them by their corner.

- **Actions**: open, new drawing, new drawing of a size, new drawing from pasted SVG, open folder, guide, keyboard shortcuts, language, settings
- **New drawing (templates)**: blank canvas, A4 / A3 / Letter, Full HD and 4K UHD, 16:9 slide, icons (16, 24, 48, 512), social square, portrait 4:5 and story, banner, business card, postcard, poster, phone screen — 20 in all
- **Sample drawings**: landscape, night city, mandala, robot, cat, logo, icon set, app icon, business card, charts, flowchart, map, technical drawing, floor plan, typography, patterns, clip and mask, filter effects, under the sea, flower garden, web banner, event ticket, line chart, timeline, circuit, gears … 32 in all (8 per category); click a thumbnail to open it
- **Recent files**, **moving background**, 24 kinds (with Bézier curves, floating shapes, low poly and selections) (the theme is picked with the toolbar's theme button or in the settings)

The **Home** button of the menu bar switches between the start page and the drawings.

## 3. Tools

Pick a tool in the **toolbox** at the top of the left panel, or press its key.

![The toolbox](images/en/toolbox.webp)

| Tool | Key | How |
| --- | --- | --- |
| Select and transform | S | Click to select, Shift+click to add or remove, drag on empty space to select a range (Alt: touching is enough). Drag to move (Ctrl: only across or down). Eight handles resize (Shift: keep ratio, Alt: from the centre). Click the selection again for **rotate and skew handles**; move the + mark to change the centre of rotation (Ctrl: 15° steps). Alt+click: the object below; Ctrl+click: an object inside a group. Double click a group to enter it |
| Edit nodes | N | Drag nodes (□ corner, ○ smooth) and their handles. Dragging a segment moves both its nodes. Double click a segment: add a node; double click a node: corner ↔ smooth; Delete: remove; arrows: nudge. The options bar has node types (corner, smooth, symmetric, auto), straight / curved segments, join, break and close |
| Rectangle | R | Drag (Shift: square, Alt: from the centre). Option: rounded corners |
| Circle and ellipse | E | Shift: circle |
| Star and polygon | * | Drag from the centre. Options: corners, inner ratio, rounding — editable later in the Properties panel |
| Spiral | I | Options: turns, divergence, inner radius |
| Line | L | Shift: 15° steps |
| Shapes | U | 18 shapes: triangle, right triangle, diamond, parallelogram, trapezoid, hexagon, octagon, cross, arrow, double arrow, chevron, heart, cloud, speech bubble, ring, crescent, lightning, cylinder. Pick one with the picture buttons or the ▾ list in the options bar, then drag (Shift: keep proportions, Alt: from the centre) |
| Arc and pie | F | Drag a pie slice, chord or arc (line only); start and end angles in the options bar |
| Table and grid | J | Drag a table of rows × columns (set in the options bar); the frame and the lines in one group |
| Connector | O | Drag from one object to another for an arrow that joins them (straight, elbow or curve, arrow at the end). It follows when the objects move |
| Pen (Bézier) | B | Click: corner node, drag: smooth curve node. Click the first node to close, Enter or double click to finish, Backspace: remove the last node, Esc: cancel |
| Pencil | P | Drag freehand. Options: smoothing, close when ending at the start |
| Brush (calligraphy) | C | A filled stroke whose width follows the nib angle and the speed |
| Text | T | Click to type in a text box (Enter: new line, Esc or Ctrl+Enter: done). Click a text to edit it |
| Gradient | G | Drag over the selected object for a linear gradient; drag the end handles for direction and position (radial: centre and radius) |
| Eyedropper | D | Puts the clicked object's fill and stroke on the selection (or makes them the default style). Shift: stroke only, Alt: fill only |
| Spray | A | Scatters copies of the selection where you drag (random size and rotation) |
| Paint bucket | K | Paints the clicked object with the current fill colour (Shift: its stroke with the stroke colour) |
| Eraser | Shift+E | Deletes the objects you drag over |
| Knife | Y | Drag a line across shapes to cut them into pieces along it (Shift: a straight cut). With a selection only it is cut, otherwise every shape the line crosses. The pieces keep the shape's fill and stroke; curves stay curves |
| Measure | M | Length, angle, Δx and Δy between two points |
| Zoom | Z | Click: in, Alt/Shift+click: out, drag: zoom to that area |
| Hand | H | Pan. With any tool: Space+drag, a middle button drag, the wheel (Shift+wheel: sideways) or the scroll bars at the canvas's bottom and right edges (drag the thumb, or press the track to move a screen at a time); Ctrl+wheel zooms |

With **snapping** on, drawing and moving stick to the grid, guides, the page and the edges and centres of other objects (a red dashed line shows where).

## 4. Working with objects

**Select inside groups** (Settings › Drawing, on by default): a click picks the single element inside its groups (one star, one window of a sample drawing), Ctrl+click the whole group; a band selection picks the elements inside groups too. The rulers show the pointer's place as a red line.

![A selected object and its handles](images/en/select.webp)

- **Object menu**: group (Ctrl+G), ungroup (Ctrl+Shift+G), order (PageUp / PageDown / Home / End), move to the layer above or below, rotate 90°, flip (Shift+H / V), align and distribute, transform, lock and hide, clip and mask, convert to symbol, objects to pattern, add link
- **Duplicate** (Ctrl+D) copies in place; a **clone** (Alt+D) follows its original; unlink it (Shift+Alt+D) to make it an ordinary object
- **Clip**: select two objects and set a clip — the top one's shape cuts the one below. A **mask** shows the object as bright as the top one (white: shown, black: hidden)
- **Align and transform panel**: six alignments and eight distributions relative to the selection, the first or last selected, the biggest or smallest, the page or the whole drawing; below, move, scale (%), rotate and skew by numbers (optionally each object separately)
- **Arrow keys** nudge by 1 px (Shift: 10 px, Alt: one screen pixel); the step is in the settings
- **Find and replace** (Ctrl+F) searches ids, names, text, attributes or kinds, selects every match and can replace

## 5. Paths

![The node tool](images/en/nodes.webp)

| Command | Key | Result |
| --- | --- | --- |
| Object to path | Shift+Ctrl+C | Rectangles, circles, polygons and lines become equal paths |
| Stroke to path | | The area the stroke paints becomes a filled path |
| Union / Difference / Intersection / Exclusion | Ctrl+= / Ctrl+- / Ctrl+* / Ctrl+^ | Join overlapping shapes, cut the upper ones out of the bottom one, keep only the overlap, or remove it |
| Division / Cut path | Ctrl+/ / Ctrl+Alt+/ | The top shape cuts the one below into pieces, or cuts its outline |
| Combine / Break apart | Ctrl+K / Ctrl+Shift+K | Several paths into one, or a path's subpaths into separate paths |
| Reverse, Simplify (Ctrl+L), Smooth, Flatten curves | | |
| Trace bitmap | | Turns a picture (PNG, JPEG …) into vector paths of its main colours |

## 6. Fill and stroke (the Properties panel)

![The Properties panel](images/en/properties.webp)

- **Position and size**: X, Y, width, height (lock ratio), rotation. Every number has −/+ buttons; type a value and press Enter
- **Fill / stroke paint**: none, flat colour, linear or radial gradient, pattern, unset; colour and #code; opacity. Gradients: stops (colour, position, opacity) added and removed, reverse, angle or radius, what happens outside (pad, reflect, repeat), ten ready-made gradients. Patterns: stripes, dots, checker, grid, crosshatch, waves, bricks, triangles
- **Stroke style**: width, dashes (eight kinds or your own) and their offset, ends, corners, miter limit, start / middle / end markers (eight arrow heads), paint order, keep width when scaled
- **Text**: content, font (the fonts installed on the computer), size, bold, italic, underline, strikethrough, alignment, letter spacing, line spacing, start on a path
- **Effects**: opacity, 16 blend modes, 16 filters (blur, drop shadow, inner shadow, glow, greyscale, sepia, invert, saturation, hue, brightness, contrast, noise, emboss, roughen, pixelate, outline) and their values

The **colour palette** at the top of the right panel: the **Custom colour** button in its first row opens the colour chooser; the colour you pick is applied and stays in that row (up to 24, kept between runs) to use again. The standard palette is below it. Click for the fill, Shift+click or right click for the stroke; the red slash is "none". With nothing selected, a click sets the colour of new objects. The **Swatches** panel collects the document's colours and your own. Shift+X swaps fill and stroke.

## 7. Layers and the object tree

![The Layers panel](images/en/layers.webp)

- **Layers**: add, duplicate, raise, lower, merge down, delete; eye (show) and lock; double click a name to rename it; layer opacity and blend mode. New objects go into the selected layer
- **Objects**: every element of the document as a tree. Click to select (also inside groups), eye and lock, double click to rename or enter a group, right click for a menu
- Layers are Inkscape layers (`inkscape:groupmode="layer"`), so Inkscape shows them as layers too

## 8. Symbols

![The Symbols panel](images/en/symbols.webp)

The **Symbols** panel holds about 90 shapes: basic shapes, arrows, flowchart, callouts and banners, icons, nature and weather, signs, decorations. A click puts one in the middle of the view; drag one onto the canvas to drop it there (in the current default fill and stroke). The document's own `<symbol>`s are listed too and are placed as `<use>`.

## 9. View

- Zoom: Ctrl+wheel, + / −, 1 (100%), 2 (200%), 3 (fit selection), 4 (fit drawing), 5 (fit page)
- Rulers (Ctrl+R): drag from a ruler onto the canvas for a **guide**; drag a guide to move it and off the canvas to delete it. "Guides around selection"
- Grid (#), guides (|), snapping (%) and what to snap to (grid, guides, objects, nodes, page)
- Outline view (Ctrl+Alt+K): only the shapes' lines, no fill or effects
- Focus mode (F11), always on top, 40 themes and a custom one, Korean and English

## 10. SVG source and XML

![The SVG source panel](images/en/source.webp)

- **Split view** (Ctrl+Alt+U, View menu and toolbar): the drawing on the left, its SVG source on the right; drag the divider to change the width. While split, the bottom panel has no SVG source (only problems and the log).
- **SVG source** (Ctrl+U, bottom panel): the whole document as code. Edits go into the drawing after a short pause (or with Apply / Ctrl+Enter when Live is off); an XML error is shown with its line in the Problems panel and the drawing stays as it was. Format re-indents. Selecting an object on the canvas selects its code
- **XML attributes**: edit, remove and add the attributes of the selected element (or of `<svg>` with nothing selected); the path at the top leads to the parents

## 11. Files

- **Open** (Ctrl+O): SVG, SVGZ (compressed) and pictures such as PNG, JPEG, WebP, GIF and BMP (as a new SVG holding the picture). Files can be dropped on the window — dropped on a drawing, they are **imported** where they land
- **Import** (Ctrl+I): another SVG or a picture into the current drawing (pictures are embedded)
- **Save** (Ctrl+S): Inkscape SVG by default (keeps layer names and guides); plain SVG in the settings. Save a copy; save a copy as plain or optimized SVG (without unused definitions, empty groups and comments, with shorter numbers)
- **Export…** (Ctrl+Shift+E; in the File menu and next to Save on the toolbar): PNG, JPEG, WebP, AVIF, GIF, BMP, TIFF, ICO, PDF, SVG (JPEG and BMP have no transparency and get a white background; GIF has 256 colours; AVIF is written by the desktop program, and on the web only where the browser can write it, such as Chrome); the page, the whole drawing or the selection; resolution (DPI); background (transparent, white, page colour, black); quality. Export PNG / PDF now; copy as a PNG picture
- **Print** (Ctrl+P, the toolbar's Print button, File › Print): a print window of its own. On the left choose the **printer** (copies, two-sided, colour or black & white), the **page setup** (paper A3 to Tabloid or a custom size, orientation, preset margins or each side on its own) and the **layout** (fit to page, actual size or a custom scale, centred, backgrounds, which pages); the **preview** on the right shows every page at once. **Print** prints straight away on the chosen printer (Windows desktop app). A file printer such as "Microsoft Print to PDF" saves a PDF; in a web browser, or with "System print dialog", the system's print dialog opens with the same page setup

![The print window](images/en/print.webp)

![The export window](images/en/export.webp)
- **Document properties** (Ctrl+Shift+D): page width, height and unit (px, mm, cm, in, pt, pc), scale the content too, page colour. With nothing selected the Properties panel also edits the viewBox, title and description Where nothing is drawn the picture is transparent, shown on the canvas as a faint checker (the page colour is only an editing hint, not part of the drawing).
- **Clean up document** removes unused definitions, empty groups, comments and metadata
- A file changed outside is offered to reload. Auto save and reopening the last session are in Settings › Files

## 12. Undo and history

Every change is one step (the last 150 are kept): Ctrl+Z / Ctrl+Y, or click a step in the **History** panel to go back to it.

## 13. Problems

The document is checked for repeated ids, references to missing definitions, pictures that point at outside files (missing from PNG / PDF), objects with no fill and no stroke, zero-size objects, empty groups and texts, and source errors. Click a row to go to the object.

## 14. Settings (Ctrl+,)

![The settings window](images/en/settings.webp)

General · Appearance · Custom theme · Canvas (rulers, grid spacing, major lines, guides, page, snapping and its distance) · Drawing (arrow key step, apply transforms to shapes, scale stroke width, box includes stroke, decimal places, new drawing size and unit) · Files (save format, auto save, reopen the last session) · Start page. Changes apply at once; "Reset to defaults" goes back.

## 15. Keys (the frequent ones)

| Key | Command | Key | Command |
| --- | --- | --- | --- |
| Ctrl+N | New drawing | Ctrl+G / Ctrl+Shift+G | Group / ungroup |
| Ctrl+O / Ctrl+S | Open / save | PageUp / PageDown | Raise / lower |
| Ctrl+Shift+E | Export | Home / End | To top / to bottom |
| Ctrl+Z / Ctrl+Y | Undo / redo | Ctrl+[ / Ctrl+] | Rotate 90° |
| Ctrl+C / X / V | Copy / cut / paste | [ / ] | Rotate 15° |
| Ctrl+Alt+V | Paste in place | Shift+H / Shift+V | Flip |
| Ctrl+Shift+V | Paste style | Ctrl+= / Ctrl+- | Union / difference |
| Ctrl+D / Alt+D | Duplicate / clone | Ctrl+K | Combine |
| Delete | Delete | Tab / Shift+Tab | Next / previous object |
| Ctrl+A / Ctrl+Alt+A | Select all / in all layers | Esc | Deselect, leave a group |
| F2 | Rename | F1 | User's guide |

The full list is in Help › Keyboard shortcuts.
