# MyCAD 1.0.2 User's Guide

> Open it with Help › User's guide, in a window of its own — the bar at its top has the contents, text size, 한국어/English and Print. The [tutorial document](Tutorial.en.html) shows the same features step by step with pictures.

## 1. The screen

![The main window: title bar (menus, panel buttons), toolbar, tool panel on the left, canvas, properties on the right, bottom panel (problems, script console), status bar](images/en/guide-main.webp)

*The main window: title bar (menus, panel buttons), toolbar, tool panel on the left, canvas, properties on the right, bottom panel (problems, script console), status bar*

- **Title bar**: `MyCAD V1.0.2 — drawing name` (the whole version number). Right next to the **Minimise** button are three **panel buttons**: open or fold the left panel, the bottom panel (`Ctrl+J`) and the right panel.
- **Window size**: the smallest window width is measured from the toolbar and the title bar, so no toolbar button is ever hidden when the window is made narrow (it is measured again when the toolbar switches to two rows).
- **Icons**: every icon is drawn in a colour that follows its meaning (save = indigo, open = amber, delete = red …), lighter or darker to suit the dark or light theme.
- **Menus**: the **house button** at the far left (start page) · File · Edit · View · Draw · Modify · Parts · 3D Solids · Help. Menus are windows of their own, so they can open beyond the main window; they show only their items, with no header.
- **Toolbar**: every button has a tooltip. The rows button at the right end (`Toolbar in two rows`) gives two rows; the second holds every 3D shape, extrude, revolve, boolean, section and projection button, like FreeCAD's Part toolbar. With one row, the `3D ▾` button opens the same menu.
- **Left panel**: Draw · Dimensions · Modify · 3D Solids · Parts (6 groups) · Layers. **Right panel**: the properties of the selection (number fields take expressions such as `25.4*2`). The **red fold button** in a panel header (the same picture as the title bar's panel button) folds the panel into a narrow strip with its icon and its name written vertically; clicking the strip opens it again. The tab row and the panel headers have the same height, so their bottom lines run as one line.
- **Bottom panel** (`Ctrl+J`, the title bar's bottom panel button): below the canvas, with the tabs **Problems** (with their count) and **Script console**. Drag its top edge to change its height; folded with its red fold button, it keeps its tab row, and clicking a tab opens it again.
- **Canvas**: Ctrl+wheel zooms, the middle button pans. At any zoom the grid shows 5×5 fine cells in each coarse cell; the cross-hair is dotted. Rulers: `Ctrl+R`.
- **Length unit**: Settings › General › **Length unit** (mm · cm · m · in · ft). Drawings are always stored in mm; property fields, the rulers (unit in their top-left corner), status bar coordinates, dimension text and the 3D axis ticks use the chosen unit. A value typed with another unit is converted: `1in`, `2.5cm`, `5'3"`, coordinates `1in,20mm`.
- **Scale bar** (`Ctrl+Shift+B`, toolbar button): over the 2D canvas, how long the bar really is in mm (or the chosen unit) and the screen scale (100 % = 1:1). Drag the bar to move it, drag its start or end line to change its length; a double click rounds it to a whole length (1·2·5×10ⁿ). It does not show in the 3D view.
- **Problems** (`Ctrl+Shift+M`, toolbar button, View menu, the error and warning counts in the status bar): the **Problems** tab of the bottom panel lists what is wrong in the drawing. It checks again a moment after every change.
  - **Errors**: zero-length objects, closed outlines with no area, dimensions measuring zero, booleans without parts, extrusions without an outline, coordinates far too large (a unit or scale mistake).
  - **Warnings**: identical objects on top of each other, end points that do not meet, nearly closed outlines, empty text, hatches with no area. "Do not meet" means a gap above 1/10 000 of the drawing size (0.01–0.5 mm).
  - **Notes**: repeated vertices, objects on a layer that does not exist.
  - Clicking a line selects the object and shows it (a gap is zoomed in). The Errors · Warnings · Notes buttons in the header filter by kind.

![Panels folded: the sides become narrow strips (icon and vertical name), the bottom keeps only its tab row](images/en/guide-folded.webp)

*Panels folded: the sides become narrow strips (icon and vertical name), the bottom keeps only its tab row*

![The settings window (fixed size, tabs: General · Drawing · Start page …): changes apply at once](images/en/l15-s1-dialog.webp)

*The settings window (fixed size, tabs: General · Drawing · Start page …): changes apply at once*
- The **right-click menu** fits the place clicked: the drawing (object · empty space), the 3D view (views · styles), the model tree (object · drawing), layers, the tool panel, the properties panel, problems (go to · copy · filter by kind), the script console (run · save · record · clear), the bottom panel tabs, a drawing tab and the tab row, the toolbar, the menu bar, the status bar, the start page and input fields. Every menu item has an icon of its own (the same command has the same icon everywhere).

## 2. 2D drawing

Line (L) · polyline · rectangle · circle · arc · ellipse · regular polygon · text · centre line, dimensions (linear · aligned · radius · diameter · angle).
The command line below the canvas takes `10,20` (absolute) · `@30,0` (relative) · `@50<30` (distance<angle). F3 snap, F7 grid, F8 ortho, F9 grid snap.

![A 2D production drawing: dimensions, tolerances, surface finish and sections; properties of the selection on the right](images/en/guide-2d.webp)

*A 2D production drawing: dimensions, tolerances, surface finish and sections; properties of the selection on the right*

## 3. Parts library

In the left panel › Parts, pick a group icon (fasteners · pins, keys, rings · gears, pulleys · bearings, shafts · springs · sections) and click a tile: the dimensions window opens.
Choose the nominal size (M3–M24), the kind (regular / thin / nylon nut, plain / large / spring washer, through / counterbored / countersunk / tapped hole …) and the view (top / side / front / section), click `Place`, then click in the drawing. A tile dragged onto the drawing is placed at once with its default size.

![The part window (gear): the preview follows the group, kind, dimensions and view at once](images/en/l7-s1-dialog.webp)

*The part window (gear): the preview follows the group, kind, dimensions and view at once*

## 4. 3D solids (FreeCAD Part workbench)

![3D view: solids, axis ticks, the light (sun) and the view bar (views, styles, move/rotate handle)](images/en/guide-3d.webp)

*3D view: solids, axis ticks, the light (sun) and the view bar (views, styles, move/rotate handle)*

![The solid window (cylinder): dimensions, position and rotation with a shaded preview and the volume](images/en/l8-s2-dialog.webp)

*The solid window (cylinder): dimensions, position and rotation with a shaded preview and the volume*

| To do | How |
| --- | --- |
| Add a shape | 3D Solids › box · cylinder · sphere · cone · torus · tube · wedge · prism · ellipsoid · helix. The window sets its dimensions, position (X·Y·Z) and rotation (X·Y·Z) with a shaded preview and the volume. |
| 2D → 3D | Select a closed outline (rectangle, circle, closed polyline, part outline …) and **Extrude** (inner outlines become holes; a **taper angle** + narrows upwards, holes too, like FreeCAD's TaperAngle) · **Revolve** (axis: Y · X · left edge · bottom edge) · **Loft** (select two or more outlines in order — spaced evenly from bottom to top; faces: ruled · smooth) · **Sweep** (a round tube along a line / polyline path; with a closed outline selected too, that profile) |
| Pocket · groove · hole | Select a 2D outline together with a solid › **Pocket** (down from the solid's top by a depth, or through) · **Groove** (cut the outline turned round an axis) · **Hole** (per circle: diameter (from the circle) · depth · simple / counterbored / countersunk · flat / drill point 118°). The result is a cut tree: explode it to get the parts back. |
| Simplify a mesh | Select a solid › **Simplify mesh**: almost the same shape with about half the triangles (still a closed mesh). |
| Booleans | Select two or more solids (the first selected is the base) › union · cut · intersection. The result stays a tree: **Explode** gives the original solids back. |
| Fillet · chamfer · thickness · offset | Select one box, extrusion, prism, cylinder (360°) or tube solid › 3D Solids › **Fillet (3D)** · **Chamfer (3D)** (size + edges: all · top rim · vertical · top + vertical · bottom rim), **Thickness** (hollow, top open), **3D offset** (+ grows, − shrinks). It takes the original's place; **Explode** gives the original back. |
| Steel sections · stairs · railings · grids · pipes | **Columns and beams**: profile (rectangle · round · H · C · L · T · box · pipe); the **standard profiles** list (IPE · HEA · HEB · UPN · L · T · RHS · SHS · CHS) fills in the dimensions; bent beams meet on the bisecting plane. **Stairs**: straight · L-shaped · U-shaped (landing) · spiral. **Railings**: rail only · balusters (at most 120 apart) · glass. **Grids**: rectangular · radial (angle steps, round rows). **Pipes**: bend radius (elbows); kinds: pipe · cable · square duct. |
| Shaped rebar · quantities CSV · panel cutting | With no structure, select a line or polyline and **Rebar**: bars bent to that shape (count · spacing). Architecture menu › **Quantities as CSV**: one row per object (name · kind · storey · material · count · length · area · volume), Korean text intact in Excel. **Panel cutting**: lays the selected panels (or closed outlines) out on 2440 × 1220 sheets on a cutting layer right of the drawing, with the use of every sheet. |
| Check geometry · repair mesh | 3D Solids › **Check geometry**: for the selected solids (or all), whether each is closed, open and non-manifold edges, flipped orientation, inside-out shells, self-intersections, degenerate and duplicate triangles. Tick the ones that can be fixed and **Repair** (or the **Repair mesh** command): T-junctions joined, holes filled and orientation made consistent, as a mesh solid. BIM objects are checked block by block. |
| Balloons · geometric tolerances · datums | Dimensions › **Balloon** (the part to point at → where the balloon goes; numbered 1, 2, 3 … by itself), **Geometric tolerance** (the face → where the frame goes; in the properties: 14 symbols · value · ⌀ · Ⓜ/Ⓛ · datums A\|B\|C), **Datum** (the datum face → the letter box; A, B, C … by itself). A leader's **Kind** property switches between note · balloon · tolerance · datum. They come out in DXF, SVG and printing as they are. |
| Construction geometry | Select objects › **Construction** in the sketch constraints group (or the check box in the properties): they turn into blue dashes, used for snapping and constraints but left out of extrusions, pockets, CAM, FEM, export and printing. |
| Sketch constraints | The **Sketch constraints** group on the left (or the Modify menu): select lines, circles, arcs or points (two: one after the other) and click **Coincident · Horizontal · Vertical · Parallel · Perpendicular · Equal · Tangent · Concentric · Point on line · Symmetric (two points + a third, the line) · Fixed · Distance · Horizontal distance · Vertical distance (signed) · Radius · Diameter · Angle**; the solver moves the shapes. Purple (geometric) and red (dimensional) marks show on the drawing, and the object's **Constraints** list in the properties edits or removes them. Status: n degrees of freedom · fully constrained · redundant · conflicting. Dragging an end point or editing an object keeps that object; the rest follows. |
| FEM frame analysis | Draw the frame as lines (or polylines) in elevation (where ends meet are nodes) and 3D Solids › **FEM — frame analysis**. Material (steel · aluminium · wood · concrete · custom), section (rectangle · round · tube · I · A·I), the distributed load on the beams (N/mm), self weight, a support per node (free · pinned · fixed · roller) and loads Fx · Fy (N) · M (N·m): on the right the deformed shape (red dashes) and the bending moment (blue), below the largest displacement · moment · stress · ratio to yield, at once. **Draw results** puts the picture and a summary on the FEM layer (again: replaced); **Save setup** keeps only the conditions in the drawing. Linear static, 2D beam elements (direct stiffness method). |
| Script console · macros | View › **Script console** (`Ctrl+Shift+J`). Write JavaScript on the right and **Run** (`Ctrl+Enter`; history `Ctrl+↑/↓`). The `cad` object: `line(x1,y1,x2,y2)` · `circle(cx,cy,r)` · `arc` · `rect` · `polyline([[x,y]…], closed)` · `point` · `text` · `solid(kind, params, place)` · `add(type, data)` · `update(id, patch)` · `remove(ids)` · `move/copy/rotate/scale` · `constrain(type, refs, value)` · `entities(type)` · `get(id)` · `measure(id)` · `select(ids)` · `run(command)` · `commands()` · `print(…)`. Every change is one undo step. **Record macro**, draw or run commands, stop: `cad.*` lines appear in the editor; **Save as macro** with a name → run · load · delete from the list (kept in the settings). |
| CAM (G-code) | Select 2D outlines (or none: everything visible) › File › **CAM — make G-code**. Operations: **Profile** (outside / inside; holes always inside), **Pocket** (zigzag + finishing pass, islands kept), **Drill** (G83 peck / G81 at circle centres), **Engrave** (along the lines). Tool diameter · depth · step down · step over · feed / plunge rate · spindle speed · safe height · climb milling: the path (blue) and rapid moves (dashes) show on the right, the cutting length and estimated time below. **Save G-code** → .nc (mm, G21 G90; LinuxCNC · GRBL). |
| Clones | Select objects › Modify › **Clone**: copies that change with the original (FreeCAD Draft Clone). A clone has only its own move · rotate · scale · mirror (in its properties) and may have its own colour and layer. Properties: **Select original**, **Make independent** (an ordinary object). When the original is deleted, its clones stay as ordinary objects. |
| Working plane | Modify › **Working plane**: the origin → a point the X axis points to. From then on, command line coordinates (`10,0`, `@30,0`, `@50<30`), the grid, grid snap, ortho and the status bar coordinates are on this plane. With nothing selected, the properties panel edits its origin · angle · **height Z** (new solids and extrusions sit at this height) or goes **Back to global**. |
| 2D trim · extend · fillet · chamfer | Modify › **Trim** (X, cuts the clicked part up to the lines it meets) · **Extend** (W, click near an end: up to the next line) · **Fillet** (J) · **Chamfer** (K): click the two lines on the sides to keep, or one corner of a polyline or rectangle. Radius / distance on the command line. |
| Sections | Select solids (or none: all) › Make section › height Z → the section outlines are drawn as 2D polylines. |
| Projections | Make projections › front · top · right · isometric → placed right of the drawing in third-angle projection, hidden lines dashed (hidden layer). |
| Editing | Select a solid and change its dimensions, position, rotation or scale in the right panel, or `Edit solid…`. The 2D move · rotate · mirror · scale · array work on solids too. |
| Seeing it in 3D | The cube on the toolbar (`Ctrl+Shift+3`). Drag to turn, wheel to zoom, views (isometric · top · front · right), drag the sun to move the light (the sun keeps its size on screen at any zoom), light on/off (off: no sun and no shadows, an even light that follows the view — the light button on the 3D bar or `Ctrl+Shift+G` turns it back on), wireframe, `2D as plates` (closed 2D outlines as plates of the thickness). The light (sun) is only for the screen: it is not in the drawing file, printing, PNG, STL/3MF/STEP/FCStd or any other output. |

## 4-1. Architecture (BIM)

![Architecture (BIM): walls, windows, doors, roof and slabs are one 3D model; in 2D it is the floor plan of the same model](images/en/guide-bim.webp)

*Architecture (BIM): walls, windows, doors, roof and slabs are one 3D model; in 2D it is the floor plan of the same model*

Like FreeCAD's BIM workbench, a building is made of **3D objects**; the 2D view shows that model cut 1 m above the floor as a **floor plan**. In the same drawing, the 3D view (Ctrl+Shift+3) shows it in three dimensions.

- **Walls**: draw lines, polylines or rectangles, select them and *Architecture (BIM) › Wall* — one wall per line (a closed outline gives a ring of walls with matching corners). Thickness · height · alignment (centre / left / right).
- **Windows and doors**: select a wall and *Add window* / *Add door* — in the edit window's *Windows · doors · openings*, click a chip and change its kind (window · door · double door · sliding · opening) · start · width · sill height · height · opening side · hinge. The wall is cut and the frame, glass or door leaf goes in.
- **Slabs · roofs · spaces**: select a closed outline and run. Roofs: gable · hip · shed · flat, with slope · overhang · thickness. Spaces show their name (properties panel) and floor area on the plan.
- **Curtain walls · beams · railings**: select a line and run. **Columns · stairs · furniture and fixtures · grids**: an insert window.
- **Quantities**: wall length · area · volume, window and door counts, slab and roof areas, room areas as a text table right of the drawing.
- **IFC**: *Export 3D › IFC 4* writes IfcWall · IfcWindow · IfcDoor · IfcSlab · IfcSpace … (openings and quantities included). An IFC written by MyCAD opens again as parametric objects; IFC from other programs opens as named meshes.
- **Storeys**: the first architectural object makes *Site › Building › Storey 1*. In the left panel's **Building (BIM)**: add storeys, choose the storey new objects go to (✓), the storeys shown on the plan (drawing icon) and the visible storeys (eye). Changing a storey's name · elevation · height in the *Building · storeys · materials…* window moves its objects with it. The 3D view shows every storey.
- **Materials**: set colours and hatches in the same window's *Materials* tab and pick an object's material in the properties panel. In a wall's edit window, the *Material layers* tab stacks layers from outside to inside (brick · insulation · concrete · plasterboard …) into a layered wall (thickness = the sum of the layers, the plan hatches each layer).
- **Roofs**: a hip roof sits on any closed outline. In the roof's edit window, *Slope per edge* gives each edge its slope; 90° makes a gable.
- **Windows**: a window is split into columns × rows. Draw a window shape in 2D (the largest outline = the frame, inner outlines = glass), select it with a wall and *Window from sketch* makes a window of that shape.
- **Rebar · trusses · panels · pipes**: select columns, beams or slabs and *Add rebar* (main bars · stirrups · two-way mesh, the weight in the quantities); select a line and *Truss* / *Pipe*; select a closed outline and *Panel* (a wave length gives corrugated sheet).
- On a 1:100 drawing, dash patterns and line weights grow to paper size (Drawing › Scale).

The 3D axis ticks use a unit that suits the size (m for buildings, mm for parts), written short, with the unit in the axis name. The colour and width of the dotted 2D cross-hair are in Settings › Drawing (red, 1 px by default).

The **Style** button on the 3D view bar (also in the View menu) chooses default · shaded · no lighting · clay · hidden line · X-ray · sketch · wireframe · mesh · points. The chosen style is kept for next time.

## 5. Files

- **Open** (`Ctrl+O`): .mcad, **2D CAD: DXF (R12–2018, binary, cp949 and other ANSI code pages) · SVG · IGES · HP-GL (.plt) · Gerber (.gbr/.gtl…) · Excellon (.drl)**, **3D: .FCStd · .step/.stp · .stl · .obj · .ply · .off · .amf · .3mf**. Other formats open in a new tab; saving asks for a .mcad name. Dragging from the file manager works too (SVG opens as a drawing).
- **Import 2D CAD drawing**: an Open window for the 2D formats above only. The full list: Help › About › **Supported file formats** tab.
- **Import 3D model** (`Ctrl+I`): adds the solids to the current drawing.
- **Export**: DXF R12 · **DXF 2000** · SVG · **IGES** · **HP-GL/2** · PNG, and in 3D: STL (3D printing window) · 3MF · AMF · OBJ · PLY · OFF · **VRML 2.0 (.wrl)** · **COLLADA (.dae)** · STEP · **BREP (.brep, OpenCASCADE)** · **OpenSCAD (.scad/.csg)** · **FreeCAD document (.FCStd)**. BREP is written as closed solids with plane faces (FreeCAD reads them as they are); when reading, plane · cylinder · cone · sphere · torus faces are taken and gaps closed. OpenSCAD writes boxes · cylinders · spheres · extrusions · revolutions · booleans as those commands (FreeCAD's OpenSCAD workbench opens the .csg as parametric objects); reading understands variables · for · if · extruded 2D shapes · transforms · booleans (user modules not yet). VRML and DAE keep colours; reading applies transforms (Transform / node) · units · the up axis (Y_UP).
  - FCStd is saved parametrically (a box as Part::Box, an extrusion as a sketch + Part::Extrusion, booleans as Part::Cut …), so FreeCAD opens and edits it. If a shape looks empty there, `Recompute (Ctrl+R)` in FreeCAD.
  - An FCStd made by FreeCAD opens its boxes · cylinders · spheres · cones · tori · wedges · prisms · ellipsoids · extrusions · revolutions · lofts · helices / sweeps · booleans · mirrors · meshes · sketches. Objects it cannot read are named in the notice.
- **Print** (`Ctrl+P`): the tabs at the top left of the print window — **General · Page · Header & footer** — show the settings in one column (no scrolling); the preview is on the right.
  - **General › Printer**: the computer's printers (`Default printer (name)` first) · **Copies** (1–99) · **Collate** · **Two-sided** (one-sided / flip on long edge / flip on short edge) · **Colour** (colour / greyscale) · **Pages per sheet** (1 · 2 · 4 · 6 · 9 · 16). 'As the printer is set' keeps the printer's own setting. When the printers cannot be read (the web version, for example), Print opens the system print window.
  - **General › Print range**: all open drawings · current drawing · custom (layers to print · selected objects only).
  - **General › Pages to print**: all pages · the page in the preview · pages from–to · odd pages · even pages, with a **Summary** of the sheets. A page that will not print is dimmed in the preview.
  - **Page › Paper**: A4 · A3 … or **Custom** (paper width and height in mm; changing either makes the paper custom) · orientation (portrait / landscape) · scale (fit to paper, or 10:1 – 1:100; larger than the paper means several pages).
  - **Page › Margins**: narrow 5 / normal 10 / wide 20 mm, or **top · bottom · left · right** each on its own (changing one makes them custom). Margins shrink so they never take more than half the paper.
  - **Page › What to print**: border · title block · black and white.
  - **Header & footer**: **header text** centred at the top of each page; the footer's **title** (left) · **date** (centre) · **page numbers** (right, `3 / 12`). On drawings they go small in the margin outside the border.
  - The page setup (paper, margins, header…) is remembered for the next print; the pages to print start at 'all pages' every time.
  - Page through the preview with the bar below; **Print** prints on the chosen printer, paper and copies, with no dialog.

![The print window: the tabs (General · Page · Header & footer) with printer, print range and pages to print on the left, the preview on the right](images/en/l14-s1-dialog.webp)

*The print window: the tabs (General · Page · Header & footer) with printer, print range and pages to print on the left, the preview on the right*

## 6. Start page · tutorial

![Start page: the fixed program card and the card board (start, recent files, what you can do, samples, background)](images/en/start-page.webp)

*Start page: the fixed program card and the card board (start, recent files, what you can do, samples, background)*

- **Start page**: opens at start. The **Home** button at the far left of the menu bar brings it back any time. The start page has no tab row; the drawing tabs come back with the drawings. Behind it a 3D scene moves (choose the scene on the background card or in the settings; with Windows' 'animation effects' off, the view stands still).
  - The tools row at the top: **Show at start** (on/off) · **Start page settings** · **Arrange cards**.
  - Below the fixed **program card** is the card board: **Start** (new drawing · open · import DXF / 3D · tutorial · shortcuts · settings · language · about · exit), **Recent files**, 12 **things you can do** (tutorial lesson and sample buttons), 40 **samples** (thumbnails; a click opens one in a new tab), **Background**. At the bottom, the tip of the day.
  - Drag a card by the ✥ handle in its header and resize it by its lower-right corner. The arrangement is kept; Arrange cards goes back to the first layout. The cards' opacity is in Settings › Start page.
- **Interactive tutorial** (Help menu · start page): 33 lessons, 158 steps. **Watch** works the real interface with a cursor and highlights (play · speed · previous/next); **Practice** shows what to do and where to click, and moves on when you have done it. The tutorial panel is a **window of its own** (belonging to the main window): drag its header anywhere, even outside the main window; `Esc` or × closes it.
- **Welcome window**: when the program opens on the start page, a window asks whether to start the tutorial — **Start the tutorial** · **Tutorial document** · **Later**. Turn it off or on with its "Show this window at start" box or with **Show the tutorial welcome** in Settings › Start page; Help › Welcome window opens it any time. It does not open when files are opened at start or the start page is turned off.
- **Tutorial document**: the same lessons step by step with pictures (Help › Tutorial document). Video: `MyCAD-Tutorial.mp4`.

![Tutorial, Watch: the cursor works the real interface while the panel explains the step](images/en/tutorial-watch.webp)

*Tutorial, Watch: the cursor works the real interface while the panel explains the step*

## 6-1. Help windows (user's guide · tutorial document)

- The **user's guide** (Help › User's guide, the User's guide button on the start page) and the **tutorial document** are **windows of their own**, apart from the main window. They can go behind it and have their own taskbar button; choosing the same document again brings its window to the front. Their place and size are remembered.
- The bar at the top: **Contents** (follows where you read; choose a chapter to go there) · **Text size** (− / + / 100 %, `Ctrl+-` · `Ctrl++` · `Ctrl+0`) · **한국어 / English** (flag buttons; only the document's language changes) · **Print** (`Ctrl+P`) · **Open in browser**.
- **Print** opens MyCAD's **print window**, not the browser's print dialog: in the same tabs as for drawings (General · Page · Header & footer) choose the printer, copies and pages to print, the paper (custom sizes too), orientation (portrait by default for documents), all four margins, and for the **Body** the text size (60–160 %), whether to include pictures and their width (%). The document is laid out on that paper (a picture stays on one page, a heading stays with what follows, long lists and tables fill the rest of a page and go on over the next — tables repeat their head, numbered lists keep counting) and previewed, and **Print** prints on the chosen printer at once. A document's footer starts with the title and page numbers on.
- The help windows follow the program's theme colours; click a picture to see it larger.

## 6-2. Packages (Settings › Packages)

![Settings › Packages: download, reinstall or delete CalculiX and the Python packages; automatic installs on or off](images/en/guide-packages.webp)

- Tools the program does not carry are downloaded as **packages** into the program's data folder (`packages`). Nothing is installed into the system.
- **CalculiX 2.24**: the solver that checks 3D FEM results (official Windows build, about 44 MB). Once it is there, **Check with CalculiX** in 3D FEM runs without any other program.
- **Python packages**: numpy, sympy, scipy, shapely, networkx and matplotlib for the Python of the script console, each with the packages it needs. Packages that are not in the list are downloaded when a script `import`s them and gather in one **package(s) scripts installed** row.
- **Install needed packages automatically** (on by default): at start the basic packages (CalculiX, numpy, sympy) are downloaded in the background, and a package is fetched by itself when a script `import`s it or CalculiX is needed. Off: packages come only from this tab.
- Every row shows its state (not installed · installed · partly there) with **Download**, **Reinstall** and **Delete**, and the progress while it downloads. The bottom row has **Install basic packages**, **Delete all**, **Open folder** and the space in use.
- Every download is checked against the SHA-256 of its source before it is kept. Uninstalling the program deletes the packages folder too.
- The web version loads the Python packages straight from the internet; CalculiX is not available there.

## 7. When something goes wrong

- Every error opens the **error window** with the message · the action · the time · program information · details (stack); **Copy error** copies all of it. When no popup window can be opened, the same report shows inside the main window.
- A serious internal error (a backend panic) also shows in the error window with its place and thread, and is written to `crash.log` (data folder). When the program cannot go on, a Windows message box shows it first (`Ctrl+C` copies it).
- Even when the program ended **without a word** — killed, power cut, crash — the next start opens a "The last run did not end normally" error window with that run's `crash.log` entries.
- The 3D axis numbers and names keep the same size on screen at any zoom (13 px at 100 %) and shrink when far away so that they are never larger than the tick spacing.
- The size of the 3D axis tick numbers is in Settings › Drawing › **3D axis tick number size** (40–250 %).

## 8. Feature table

Help › **Feature table** (or the feature table icon in the left panel's 3D Solids header). It sets MyCAD beside FreeCAD feature by feature: one tab per workbench, every feature marked `supported · partly supported · not supported`; hovering an item shows the MyCAD command that does it.

![The feature table: per FreeCAD workbench, every feature supported, partly supported or not supported](images/en/l16-s1-dialog.webp)

*The feature table: per FreeCAD workbench, every feature supported, partly supported or not supported*

## 9. Samples (samples/)

| File | Contents |
| --- | --- |
| 01–05 | Gear pair, flange, stepped shaft, bracket (+DXF), bolt and nut |
| 06-cover-plate | Hole pattern · counterbored bolt circle · slots |
| 07-shaft-assembly | Assembly of a shaft · two bearings · gear · key · retaining ring |
| 08-parts-catalog | All 36 parts |
| 09-solids-showcase | Every 3D solid (rotation · mirror · scale included) |
| 10-mounting-block | A block made as a boolean tree |
| 11-springs-pipes | Helical spring · bent pipe (sweep) · hopper (loft) |
| 12-gearbox | Housing · shafts · gears extruded from gear outlines |
| 13-drawing-views | Bracket with projections (hidden lines) |
| 14-sections | Pulley · sleeve with sections |
| 15-annotations | 8 hatch patterns · leaders · splines · elliptical arcs · points · centre lines |
| 16-imperial-plate | A plate designed in inches (switch the length unit to in) |
| 17-house-plan | **Architecture (BIM)** house ground floor plan 1:100 — walls · windows and doors · stairs · rooms · furniture · grids are all BIM objects, the plan cut at 1 m (roof layer off) · dimension chains · the same house in 3D · IFC export sample |
| 18-house-3d | **Architecture (BIM)** the same house + gable roof · gable walls · porch canopy — elevations and roof plan projected from the model, IFC/FCStd/STEP export |
| 19-office-plan | **Architecture (BIM)** office typical floor 1:200 — 24 columns · grids · curtain wall · core walls (2 stairs · 2 lifts · toilets) · meeting rooms · desks, room areas |
| 24-two-storey-house | **Architecture (BIM)** two-storey house — ground and first floor (plan per storey), layered walls (brick · insulation · concrete · plaster), L-shaped roof (slope per edge, gable ends), first-floor slab rebar, truss and corrugated carport, gas pipe, arched window from a sketch |
| 20-gear-reducer | Two-stage reducer — housing · cover · 3 shafts · 4 gears · bearings · oil plug |
| 21-shaft-detail | Shaft production drawing — sections · keyway · fits · surface finish · notes |
| 22-machine-vise | Machine vise — body · fixed / moving jaws · screw · handle · work piece on parallels |
| 23-steel-frame | Steel frame — H-section columns · beams, bracing, base plates |
| drawings/ | IGES · SVG · DXF written by FreeCAD, Inkscape-style SVG, HP-GL/2, PCB Gerber · Excellon |
| dxf/ | DXF R12 · 2000 · 2018 written by ezdxf, binary DXF, cp949 DXF |
| exports/ | The 3D samples (09–13, 18, 20, 22, 23) as FCStd · STEP · STL · 3MF (09 also OBJ · PLY · OFF · AMF), 01 · 02 · 04 as DXF 2000 · SVG · IGES · HP-GL/2 |
| freecad/ | FCStd · STEP · IGES · BREP · STL · OBJ · PLY · OFF · 3MF · VRML · DAE made by FreeCAD 1.1 itself, with the volumes FreeCAD computed |

## 10. Keyboard shortcuts

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| Ctrl+N / O / S | New / open / save | Ctrl+I | Import 3D model |
| Ctrl+Z / Y | Undo / redo | Ctrl+Shift+P | STL (3D printing) |
| Ctrl+X / C / V | Cut / copy / paste | Ctrl+Shift+3 | 3D view |
| Ctrl+P | Print | Ctrl+R | Rulers |
| Ctrl+J | Bottom panel | Ctrl+Shift+M | Problems tab |
| (help window) Ctrl+P | Print the document | (help window) Ctrl+ + / − / 0 | Text size |
| Home | Zoom to fit | Ctrl+Shift+E | Explode |
| F1 | About | Ctrl+, | Settings |
