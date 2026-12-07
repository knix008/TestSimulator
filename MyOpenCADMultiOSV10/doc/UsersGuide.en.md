# MyOpenCAD User's Guide

MyOpenCAD is a **parametric 3D CAD** program for the web, Windows, macOS and Linux. You constrain sketches, stack features such as pads and pockets into parts, write models as code in CSG scripts, and work with 2D drawings, meshes, point clouds and spreadsheets in one document. There are also workbenches for surfaces, BIM (IFC), reverse engineering, assemblies, technical drawings, CAM (G-code), FEM analysis, materials, inspection and robots. Every dimension is a property: change it at any time and the model is recomputed.

This guide walks through the screen and the features. To build a part step by step, see the [tutorial](Tutorial.en.md).

## Installing and starting

| Platform | Installation |
| --- | --- |
| Windows | Run `MyOpenCAD-Setup-<version>.exe`. Pick the installer language (한국어 or English); an earlier installation is removed completely first, and you are asked whether to delete your user data (settings, recent files). |
| macOS | Open the `.dmg` and drag MyOpenCAD into Applications. |
| Linux | Use the `.deb` (Debian, Ubuntu), `.rpm` (Fedora, openSUSE) or the `.AppImage`. |
| Web | Open the web build in a browser (Edge, Chrome, Firefox, Safari). Files go through the browser's open and save dialogs. |

The installer associates `.myocad` documents and CAD files such as STEP, IGES, BREP, STL, 3MF, DXF, DWG and SCAD with MyOpenCAD, so a double click opens them. You can run several copies of the program at once.

## The window

![The MyOpenCAD window](images/en/window.webp)

| Area | What it holds |
| --- | --- |
| Title bar and menus | The program icon and version, Home (the start page), File, Edit, View, the workbench menus, Tools, Macro, Window, Help. The buttons at the right end show and hide the left, bottom and right panels. |
| Toolbars | The first row is always the standard tools (new, open, save, undo, view directions, display style, workbench picker, theme, language, settings); the second row holds the current workbench's tools. Toolbars are never clipped: the window keeps the width they need. |
| Left panel | **Model** lists every object of the document as a tree; **Tasks** shows what you are doing (a feature's values, a sketch's constraints). Commands are on the toolbar, once. |
| 3D view | Where the model is drawn, with the axis triad at the bottom left. Each document has its tab. |
| Right panel | **Properties**: the data properties and the view properties (colour, transparency, line width, display mode) of the selection. |
| Bottom panel | **Report** (recompute times, warnings, errors) and **Console** (JavaScript on the document). |
| Status bar | The face, edge or vertex under the pointer and its coordinates, object count, document unit, workbench, theme and clock. |

Drag a panel border to resize it; sizes and places are kept for the next start.

### Context menus

A right click anywhere opens a menu that fits the place (never the browser's own menu).

| Where | Menu |
| --- | --- |
| 3D view | With a selection: fit, hide, rename, placement, colour, measure, copy, delete; without: view directions, draw styles, paste. While editing a sketch: the drawing and constraint tools |
| An object in the model tree | Open / edit, edit parameters, show, isolate, fit, rename, placement, expression, colour, cut, copy, paste, duplicate, delete, mark to recompute, dependencies |
| Empty tree area, tree search box | Paste, select all, expand and collapse all, recompute, object list, project info |
| Document tab | Save, save as, save a copy, revert, rename the document, copy path, show in folder, close other tabs, close tabs to the right, close |
| Properties | Copy value, copy property name, expression, placement, rename, expand and collapse all groups |
| Report and console | Copy this line, copy all, save log, clear |
| Text boxes | Undo, redo, cut, copy, paste, delete, select all |
| Toolbar and menu bar | The command itself, command search, add a toolbar button, shortcuts |
| Status bar and panel tabs | Units, workbench, theme, language, hide this panel, the other panels |
| Spreadsheet cells | Cut, copy, paste, clear contents, insert and remove rows and columns, merge, fill, format, alias, CSV and XLSX export |
| Drawing pages, render, picture, chart and schedule views | The view's own tools (fit, update, views, dimensions, annotations, export, print, render, save, zoom …), back to the 3D view, close this view |
| Start page | Open the sample, new document in this workbench, open a recent file, copy its path, remove it from the list, use a background, random background, arrange the cards, start page settings |
| Guide and tutorial windows | Copy, select all, find, larger, smaller and default text, switch language, print |
| Popup windows such as Settings | Text box editing, copy, select all, close |

Every menu entry has its own picture; a picture is shared only by entries that mean the same thing (copying text and copying objects). Submenus and toolbar groups show their first tool's picture small, on stacked cards and in another colour, so they never look like a command inside them.

## Start page

![Start page](images/en/start.webp)

The start page shows when the program starts (Settings › Start page turns it off).

- **Run the tutorial?**: when the start page opens, a window asks whether to run the tutorial: **Start the tutorial**, **Open the sample** or **Later**. It opens on the start page only, not when the last documents are reopened. Turn off **Show this window at start** at its bottom, or **Settings › Start page › Ask at start whether to run the tutorial**, and it no longer opens.
- **Tutorial banner**: **Start** at the top opens the tutorial.
- **Shortcuts** (12): open, new document, import, start the tutorial, theme settings, language, settings, command search, add-ons, start page settings, about, exit.
- **New**: **From template** (.myocadt), **New macro**, and a tile per workbench for an empty document in it.
- **Samples**: 84 samples for Part, Part Design, CSG scripts, 2D drafting, meshes, points, spreadsheets, assemblies, analysis, materials, inspection, machining, robots, technical drawings, buildings, surfaces and reverse engineering, in groups. A click builds the sample by code in a new tab.
- **Recent files and folders**: missing files are dimmed; × removes them from the list.
- **Background**: 24 moving pictures, a photo or a plain colour. Right under the picture buttons, **Card opacity** and **Motion speed** are short sliders with **−** / **+** on either side for one step (opacity 5%, speed 10%). Move a card by its ✥ handle and resize it by its corner.

All tiles of a card have one width, and the number of columns follows the window width so that no row ends with a gap.

The Home button on the title bar (Ctrl+Shift+H) brings the start page back at any time.

## Documents and files

### Documents

A MyOpenCAD document (`.myocad`) is one file with every object, property, expression and view setting. Several documents open as tabs; Ctrl+Tab switches between them. Closing an unsaved document or quitting asks whether to save. An auto-save interval can be set in the settings.

| Command | Key | What it does |
| --- | --- | --- |
| New | Ctrl+N | An empty document in the default workbench. |
| Open | Ctrl+O | Opens a `.myocad` document or a file in one of the formats below, in a new tab. Dropping files on the window works too. |
| Import | Ctrl+I | Adds the objects of a file to the current document. |
| Export | Ctrl+E | Saves the selected objects (or every visible object) in another format. |
| Save / Save as | Ctrl+S / Ctrl+Shift+S | |
| Revert | | Discards unsaved changes and reads the file again. |

### File formats

| Kind | Formats | Read | Write |
| --- | --- | --- | --- |
| Solids (B-rep) | STEP (.step .stp), IGES (.iges .igs), BREP (.brep .brp), XT (.x_t .x_b) | ✔ | ✔ |
| Documents | FCStd (.fcstd) | ✔ | ✔ |
| Meshes | STL, OBJ, OFF, PLY, AMF, 3MF, glTF (.gltf .glb), VRML (.wrl), SMF | ✔ | ✔ |
| Scripts | SCAD (.scad), CSG (.csg) | ✔ | ✔ |
| 2D drawings | DXF, DWG, SVG | ✔ | ✔ |
| Point clouds | ASC/XYZ/PTS, PCD, PLY | ✔ | ✔ |
| Buildings | IFC (.ifc, IFC2X3, IFC4) | ✔ | ✔ |
| Machining | G-code (.gcode .ngc) | | ✔ |
| Pictures and print | PNG (screenshot), PDF | | ✔ |

STEP keeps colours and names; IGES and BREP keep the exact surfaces. Mesh exports are triangulated with the mesh quality from the settings. A SCAD file opens as a script object whose code you can keep editing.

## The 3D view

### Mouse and keys

| Action | Result |
| --- | --- |
| Left click | Picks a face, edge or vertex. Ctrl+click adds or removes; a click on empty space clears the selection. |
| Left drag | Orbit (turntable or trackball, chosen in the settings) |
| Middle drag / Shift+left drag | Pan |
| Wheel | Zoom about the pointer (the direction can be inverted in the settings) |
| Right click | A context menu for the selection (fit, hide, rename, placement, colour, measure, copy, delete …) |
| 0 · 1 · 2 · 3 · 4 · 5 · 6 | Isometric · front · top · right · rear · bottom · left |
| V F / V S | Fit all / fit selection |
| Space | Show or hide the selected objects |

### Picking and measuring

![Picking a face](images/en/pick-face.webp)

Faces, edges and vertices light up under the pointer, and the status bar shows their names (`Face3`, `Edge7`, `Vertex2`) and coordinates. Picked elements are the inputs of features (the face a sketch goes on, the edges to fillet …).

**Tools › Measure** reports the length, area or volume of one picked element (or the coordinates of a vertex) and the minimum distance between two. **Mass properties** reports volume, area, centre of mass and bounding box, and the mass when a material is assigned.

### Box selection, clarify selection, selection history

- **Edit › Selection › Box selection** (Shift+B): drag a box in the 3D view to select every object it touches. **Box element selection** (Shift+E) selects the faces, edges and vertices wholly inside the box. The right button or Esc cancels.
- **View › Box zoom** (Ctrl+B): zooms so that the dragged box fills the view.
- **Clarify selection** (Alt+G): a menu of every face, edge and vertex under the pointer, nearest first — pick one that another hides.
- **Selection back / forward**: each change of the selection is kept (50 of them) to go back and forth. Whether tree clicks count is set by **View › Tree view actions › Record selection**.
- **Selection bounding box** draws a box round each selected object, **Select all instances** selects a source with all its links and clones, and **Send to console** puts the selection into the console as `sel`, `obj` and `sub`.

### Visibility and look of many objects

**Hide all**, **Toggle all objects** (shown ones hide, hidden ones show), **Show selection**, **Toggle selectability** (not pickable in the 3D view), **Toggle transparency** (70 % and back) and **Random color** (a colour of its own for each selected object) are in the View menu; each is one undo step.

### Cameras, home view, stereo and full screen

- **Standard views › Home view** (Home) goes to the camera set with **Set home view** (the isometric view until one is set). **Rotate left / right** turn the view 90° about the line of sight.
- **View › Cameras**: **Store / Recall working view** keeps one camera per document tab; **Save / Restore camera** keeps named cameras in the document file. **Issue camera position** writes the camera to the report and the clipboard.
- **View › Stereo**: **red/cyan** for anaglyph glasses, **interleaved rows / columns** for line- or column-interleaved 3D monitors, and **Stereo off**.
- **Fullscreen 3D view** (Shift+F11) hides menus, toolbars and panels until Esc. **Window › Fullscreen** (Alt+F11) makes the whole window full screen.
- **Standard views › Align to selection** turns the view to look straight at the selected face (or the placement plane of the selected object). **View › View turntable** keeps the model turning at a set speed about the world Z or the screen's vertical, for shows and talks; a click in the 3D view stops it.

### Panels over the 3D view, toolbars

- **View › Overlay** lets the left, right, bottom panels and the toolbar float over the 3D view, so the model uses the whole window. **Toggle overlay** (F3) floats or docks the panel under the pointer. **Transparent overlay** makes the floating panels see-through, and **Bypass mouse events** (Ctrl+Shift+T) lets clicks pass through them to the model.
- **View › Toolbars…** shows or hides each toolbar; hidden ones stay hidden after a restart.

### More 3D views

- **Window › New 3D view** opens another window on the document with its own camera and display; selections are shared. **Window › Document window** docks it inside the 3D area, undocks it to float over the whole program, or makes it fill the window (Esc or a double click on its title returns). **Tile** lays the windows side by side (one per open document when there are none) and **Cascade** stacks them; **Close 3D view windows** closes them all.

### Display styles

![Hidden lines visible](images/en/styles-wireframe.webp)

Choose shaded with edges, shaded, hidden lines removed, hidden lines visible or wireframe (the display style button on the toolbar or the View menu). Perspective or orthographic projection, the section view, the axes and the grid are in the View menu too.

### Rulers, grid and scale bar

![Rulers and scale bar](images/en/guides.webp)

- **Rulers** run along the top and left of the 3D view in the document's unit. The pointer's place shows as a **red line** on both rulers, with its coordinates under the top ruler.
- **Grid**: each large cell is split into **5 × 5** small ones (every fifth line is darker). When zooming makes the cells too small or too large, the grid is redrawn at the next 1·2·5 cell size, so it is always 5 × 5.
- **Scale bar**: the bar at the lower right shows a length at the current zoom and the screen scale (1 : n). **Drag it with the mouse** to put it anywhere; its place is kept for the next start.

The **Grid**, **Rulers** and **Scale bar** buttons on the toolbar (also in the View menu and in Settings › 3D view) turn each on and off.

## Model tree and properties

- **Tree**: objects are listed in the order they were made; an object built from others (a boolean, a pad …) holds them as children. The eye toggles visibility, a double click edits, F2 renames, Delete deletes (asking first, if the settings say so). The search box filters by name. Objects whose recompute failed show ⚠, those that need a recompute ↻.
- **Properties**: the Data tab holds the dimensions and links, the View tab display properties such as colour, transparency and line width. Numbers may carry units (`25 mm`, `1 in`, `30°`).
- **Expressions**: a value starting with `=` is an expression. `=Box.Length * 2`, `=Sheet.width + 5` or `=Spreadsheet.A1` refer to other objects' properties or spreadsheet cells and follow them when they change. Fields with an expression show ƒ.
- **Undo**: every change can be undone and redone with Ctrl+Z / Ctrl+Y. One drag or one dialog is one step.

### Tree view actions, skip recompute, freeze

- **View › Tree view actions › All documents** lists every open document in the tree, the active one first; a click on another document's object switches to it and selects the object.
- **View › Tree view actions**: **Go to selection** expands and scrolls the tree to the selected object (picks in the 3D view do it too). **Expand / Collapse selected item** and **Pre-selection** (hovering a row lights the object in the 3D view) are there as well.
- **Edit › Skip recomputes**: while editing a large document, nothing is recomputed on each change; only **Recompute** (Ctrl+R) builds.
- **Edit › Toggle freeze**: freezes the selected objects as they are. The tree marks them and recomputes pass them by until they are unfrozen.
- **Edit › Double-click edit mode**: what a double click on an object opens — its editor (default), the placement dialog, a cut through the object, or the colour picker.

### Groups, text documents, links, units calculator

- **Tools › New group** makes a folder-like group and moves the selected objects into it. A **Text document** keeps notes in the document; double click to edit it.
- **Tools › Links**: **Make link** makes a light copy that follows its source, with a placement, scale, colour and visibility of its own. A **sub-link** shows only the selected faces or edges, and **Link to another document** points at an object of another open document. A **link group** moves several links by one placement; **Replace with link** puts a link to the second selected object in place of the first. **Unlink** turns a link into a plain object with the current shape, and **Import link** copies the source from the other document into this one. **Select linked object**, **Select deepest linked object** and **Select all links** move between them.
- **Tools › Units calculator**: type a value with a unit (`12.5 in`, `3 ft`, `45 deg`, `2 kN`) to see it in the chosen unit as you type.

### Variable sets, expressions, alignment, merging

- **Tools › Variable set** keeps named values (length, angle, number, true/false, text). Use them in any expression as `VarSet.width`; double click the set to change or add values, and everything that uses them follows.
- **Edit › Expression actions** copies the expressions of the selected objects or of the whole document, pastes them onto objects of the same name, and exports or imports them as a JSON file.
- **Tools › Export dependency graph…** saves the graph of what each object is built from as an SVG picture or Graphviz text.
- **Tools › Alignment…** moves the selected object by point pairs: for each pair click a point on it, then the point on another object where it should go. One pair moves it, two match a line, three or more match place and direction.
- **File › Merge document…** brings every object of another document file into this one, still parametric.
- **Edit › Transform** shows arrow and ring handles on the selected object in the 3D view: drag an arrow or a plane to move it, a ring to turn it (in world or object directions, with optional steps). OK keeps the new placement, Cancel puts it back.
- **View › Texture mapping…** puts an image (wood grain, a logo …) on the faces of the selected objects: box, planar or cylinder projection, the size of one copy and a rotation. The image is saved in the document.
- **Tools › Customize…** changes the shortcut of any command (a shortcut taken from another command is cleared there) and makes toolbars of your own: one command per line, `-` for a separator; **Add the command chosen above** appends one.
- **Tools › Document utility…** extracts the document to a zip with one JSON file per object, to edit in a text editor, and creates a document from such a zip.
- **Edit › Parameter editor…** shows every stored setting as text for direct editing (advanced); values out of range return to their defaults.

## Workbenches

A workbench is a set of toolbars and menus for one kind of work. Pick one with the workbench button on the toolbar or under **New** on the start page; you can switch workbenches while working on one document.

![Choosing a workbench](images/en/workbench-menu.webp)

### Part

Primitive solids and their combinations.

![Primitives](images/en/part-primitives.webp)

- **Primitives**: box, cylinder, sphere, cone, torus, tube, prism, wedge, ellipsoid, plane, regular polygon, circle, ellipse, line, point, helix, spiral. Position and size are properties.
- **Booleans**: cut, fuse, common, section, compound. Select two objects and press the command; the inputs move under the result and are hidden.
- **Split and join** (the ▾ button next to them): boolean fragments (every piece where shapes overlap, as standard, split or compsolid), slice to compound, slice apart (one object per piece), XOR (keeps what an odd number of shapes cover), connect, embed and cutout for walls and pipes, explode compound and compound filter (keeps pieces by volume, area, length, count or kind).

![Boolean](images/en/part-boolean.webp)

- **Making shapes**: extrude, revolve, mirror, fillet, chamfer, loft (join sections), sweep (along a path), offset, 2D offset, thickness (hollow), refine, scale, ruled surface, face from wires, reverse, cross-sections (several parallel cuts), convert to solid, defeaturing (pick faces such as a hole or a fillet; they are removed and the gap is closed), projection on surface.
- **Shape builder**: makes an edge from two points, a wire, a face, a shell or a solid from the objects you pick.
- **Copies**: simple copy, transformed copy (keeps the placement), element copy (a picked face, edge or vertex on its own).
- **Check geometry**: reports whether the shape is valid and counts its solids, faces, edges and vertices. In its form you can also ask for the content (volume, area, free edges) and for a boolean check, which tells you if booleans on the shape may fail.
- **Colour per face**: pick faces and give each its own colour; the colours are saved with the document.
- **Attachment**: any primitive can be attached to faces, edges or vertices of other objects (Map mode in its properties): flat face, tangent plane, normal to edge, Frenet frames, concentric, section of revolution, plane or normal by three points, inertial axes, the object's own XY / XZ / YZ, translate only, and the six axis orders O-X-Y … O-Y-X. The attachment offset then moves it from there.
- **Measure**: linear (distance with X, Y and Z parts) and angular measurements stay in the view as dimensions; clear all, show / hide all and the X, Y, Z toggle act on every measurement.
- **Import and export options**: STEP, IGES and BREP. The options set the length unit and whether imported parts are merged into one.
- **Selection filters** (Selection filter toolbar): pick only vertices, only edges or only faces; Clear filter picks anything again. With a filter on, a click on a face picks the nearest edge or vertex. *Box selection of faces* picks only the faces inside a dragged rectangle.
- **Shape info**: kind, area or length, center, normal, radius, axis, end points and bounding box of the selected (or the next clicked) face, edge or vertex, also written to the report view.
- **Set tolerance**: pick a shape and give a tolerance. *Mode* chooses what happens: *Sew, closing gaps* sews gaps up to that size shut again and makes a closed shell a solid (to mend a slightly open shape before a boolean); *Set the value* writes the tolerance to all vertices, edges or faces (*Sub-shapes*); *Limit* keeps every tolerance between *Minimum tolerance* and the tolerance, lowering loose ones and raising tight ones. The vertex, edge and face tolerances of the result are shown as properties.
- **Section cut**: an object made from the visible solids (or the selected objects) with the part beyond an X, Y or Z plane taken away. Each plane's on/off, position and flip are properties you can change later; it starts at the middle of the model.
- **Curve network**: an object made of the picked edges only (following the source), or of the edges of a BREP, STEP or IGES file.

![Revolve](images/en/part-revolve.webp)

### Sketcher

A sketch is 2D geometry on a plane and the constraints that hold it. Sketches are the profiles of features such as pad, pocket and revolution.

![Editing a sketch](images/en/sketch-edit.webp)

- **New sketch**: with a planar face selected the sketch goes on that face; with nothing selected you pick the XY, XZ or YZ plane and an offset. While you edit a sketch the view looks straight at it.
- **Geometry**: point, line, centre line, polyline, arcs (centre, three points, tangent), circles (centre, three points), ellipse (centre or by its axis), partial ellipse, arc of hyperbola, parabola, conic, rectangles (corner, centre, three points, rounded, parallelogram), triangle, square, pentagon, hexagon, heptagon, octagon and a polygon with any number of sides, slot, arc slot, spline through points, B-spline by control points (open or periodic), equation curve, text. Snapping to an end point adds a coincident constraint; horizontal and vertical lines get theirs automatically.
- **Polyline and B-spline**: click point after point; Enter or Esc ends. While drawing a polyline, *Switch polyline mode* makes the next piece a line, a tangent arc or a perpendicular arc.
- **B-spline tools**: insert knot (the curve keeps its shape and gets one more control point), increase or decrease the degree, increase or decrease knot multiplicity, convert lines, arcs and other curves to B-splines, join two curves that meet, and B-spline information (degree, knots, control points).
- **B-spline information on the canvas** (B-spline tools › Show / hide B-spline information): the degree next to each B-spline, the control polygon, the curvature comb, each knot's multiplicity as (m) and each control point's weight as [w], one by one or all together. The curves here are polynomial, so every weight is 1.
- **Periodic spline by interpolation**: click the points; Enter or Esc closes a smooth loop through all of them.
- **Internal geometry**: *Show / hide internal geometry* adds the axes and foci of a selected ellipse, or a circle on every control point of a selected B-spline; used again, it removes them.
- **Editing**: fillet, chamfer, trim, extend, split, offset, mirror, rectangular and polar arrays, construction toggle, move, copy, clone (copies stay equal to the original), rotate (with copies around a point) and scale.
- **External geometry**: project edges of another object onto the sketch plane, or add the outline where an object crosses the plane. Carbon copy brings in another sketch with its constraints.
- **Constraints**: coincident, point on object, horizontal, vertical, horizontal or vertical (whichever is closer), parallel, perpendicular, tangent, equal, symmetric, concentric, midpoint, collinear, lock (fix), block (holds a whole element where it is), refraction (Snell's law between two rays and a boundary) and internal alignment (axes and foci of an ellipse as construction lines).
- **Dimensions**: distance, horizontal and vertical distance, radius, diameter, radius or diameter (diameter for circles, radius for arcs), angle, arc length. A dimension that would over-constrain the sketch becomes a reference (non-driving) dimension.
- **Driving and reference**: *Toggle driving/reference* switches a dimension between driving the geometry and only measuring it. *Activate/deactivate* switches a constraint off without deleting it.
- **Expressions**: a named dimension can take its value from an expression, set on the sketch as `Constraints.<name>` (for example `Constraints.Width = Spreadsheet.W * 2`).
- **Selection and clean-up**: select unconstrained elements, conflicting or redundant constraints, the origin, the constraints of the selected elements or the elements of the selected constraints; remove axes alignment, delete all geometry, delete all constraints, remove redundant constraints and auto constraints.
- **More selection**: the horizontal and vertical axes (fixed helper lines you can put constraints on), malformed constraints (pointing at missing elements or the wrong kind; they can only be deleted) and partially redundant constraints (part of what they say is already said by others).
- **Copy between sketches**: Ctrl+C (Copy) and Ctrl+X (Cut) in an open sketch take the selected elements and the constraints among them; Ctrl+V (Paste) in any open sketch puts them in, with new names. Pasted into the same sketch, the copy is moved a little.
- **What is drawn**: *Arc overlay* draws the whole circle of every arc as a dashed line; *Rendering order* chooses whether normal, construction or external geometry is drawn on top; *Switch virtual space* moves the selected constraints to a second space (they keep working but are not shown), and with nothing selected switches which space you see.
- **Snapping and layers**: snap to the grid and snap to objects can each be switched on or off. Elements can be put on layers 0, 1, 2 …; a hidden layer stays in the sketch but is not drawn.
- **Whole sketches**: merge several sketches into one, mirror a sketch about its X axis, Y axis or origin, and reorient it onto another plane.
- The **task panel** shows the remaining degrees of freedom and the constraint list. Zero degrees of freedom means fully constrained. Constraints can be edited or deleted in the list.
- Close (OK) keeps the sketch; Cancel restores it as it was.

### Part Design

Features are stacked inside one body to make one solid; each feature adds to or removes from the result of the one before.

![The pad task panel](images/en/pd-pad-task.webp)

- **Body** and **active body**: new features go into the active body. The body's Tip is its final shape.
- **Additive**: pad, revolution, loft, pipe (sweep), helix and additive primitives (box, cylinder, sphere, cone, ellipsoid, torus, prism, wedge).
- **Subtractive**: pocket, groove, hole, and subtractive loft, pipe, helix and primitives.
- **Pad and pocket**: length, two lengths, through all, up to first, up to last, up to face and up to shape (a whole object or picked faces); with symmetric to plane, reversed, offset, taper angle and a custom direction.
- **Revolution and groove**: angle, two angles, through all and up to face.
- **Loft, pipe and helix**: loft through sections (ruled or smooth, closed). Pipe modes: standard, fixed, Frenet, auxiliary path and fixed binormal; the profile can stay constant or change through sections (multisection). The **fixed** mode keeps the profile's orientation all along the path, in a frame you pick: **profile as drawn**, **given directions** (a profile normal and an X direction vector) or a **reference frame** (a datum plane, a local coordinate system or a flat face). The profile is first turned about the path's start to that frame and then does not turn, even along a helix. **Frenet** turns the profile with the path's curvature frame. In **auxiliary** mode, **auxiliary curvilinear equivalence** on pairs the path and the auxiliary path by their length fractions (their ends meet even when the auxiliary path is longer); off, each section pairs with where its plane cuts the auxiliary path. Helix by pitch and height, pitch and turns, height and turns, or height, turns and growth (a spiral helix), left- or right-handed.
- **Hole**: thread standards ISO metric coarse and fine, UNC, UNF, UNEF, NPT, BSPP and BSPT with their sizes; clearance fits (close, standard, wide) for holes that are not threaded; counterbore, countersink, counterdrill and screw head presets (ISO 4762, ISO 7380, ISO 10642, ISO 2009, ASME B18.3.1A); flat or angled drill point, with the depth to the shoulder or to the tip; tapered holes (pipe threads taper by themselves); thread depth (whole hole, a dimension, or tapped to DIN 76), left- or right-hand thread, and a modelled thread when you need the real helix.

![Hole](images/en/pd-hole.webp)

- **Dress-up**: fillet, chamfer, draft, thickness (shell).

![A cup made with thickness](images/en/pd-features.webp)

- **Transformations**: mirrored, linear pattern, polar pattern (spread over an overall angle, or a fixed angle between copies), multi-transform.

![Pattern](images/en/pd-pattern.webp)

- **Datums**: datum plane, line and point, local coordinate system, shape binder, sub-shape binder (brings picked faces, edges or vertices of another body in), clone, body boolean.
- **Sub-shape binder bind modes**: **synchronized** follows the source when it changes; **frozen** keeps the shape copied when it was frozen and stops following; **detached** also drops the links after copying. **Refresh binder** (Machine elements, binder, split ▾) copies the current source into a frozen binder again. **Relative placement** on brings the copy in where the source is (it follows when the source moves); off takes it in the source's own coordinates, its placement undone. **Offset** moves it further; with **trace support** the offset is taken along the source's own axes, so it turns and moves with the source.
- **Machine elements**: involute gear (teeth, module, pressure angle, external or internal ring), sprocket for roller chains (ANSI, ISO 606, bicycle and motorcycle chains) and the shaft design wizard (a table of lengths and diameters). Gear and sprocket are flat outlines: pad them to give them thickness.
- **Involute gear root**: the root fillet is exactly what the standard basic rack's (ISO 53) tip rounding cuts (0.38 × module by default), so it joins the involute smoothly (the same tangent); internal rings use the same value. A **profile shift** x makes the root diameter m(z − 2.5) + 2xm and changes the tooth thickness. With few teeth the rack digs into the involute (undercut, with a warning) and the outline switches where the cut curve meets the involute; a larger profile shift reduces it. The **head fillet coefficient** rounds the tip corners with an arc tangent to both the involute and the tip circle.
- **Sprocket tooth form**: drawn with the ANSI tooth form (seating curve, working curve, straight line, topping curve), the tips cut at the turned outside diameter P(0.6 + cot(180°/N)). The chain table has ANSI 25 to 240, ISO 606, bicycle and motorcycle chains; **Custom** lets you enter the pitch and roller diameter.
- **Shaft wizard loads**: segments are `length x diameter`, and `length x diameter/bore` makes a hollow section. Give the **supports** (two bearings, or fixed at the start), the **bearing positions**, the **loads** (`position:force` in N, several separated by commas) and **Young's modulus** to get the shear force, bending moment, deflection and bending stress. **Shaft charts** (Machine elements, binder, split ▾) makes charts of the selected shaft's shear force, bending moment and deflection and opens them in tabs.
- **Split**: cuts the body with a datum plane or a flat face and keeps the front, the back or both.
- **Body tools**: set tip (the body ends at the chosen feature; new features go in after it), insert before, move a feature after another, move it to another body, and migrate (puts features that are outside any body into a new body).

Double-click a feature to change its values in the task panel. The preview updates at once; OK keeps the change, Cancel takes it back.

![Gear blank](images/en/pd-gear.webp)

### CSG scripts

Models are written as scripts in the SCAD language. One script object is one shape; changing the code recomputes it.

![CSG script](images/en/scad-code.webp)

- Primitives `cube` `sphere` `cylinder` `polyhedron`, 2D `square` `circle` `polygon` `text`
- Transformations `translate` `rotate` `scale` `resize` `mirror` `multmatrix` `color` `offset` `hull` `minkowski`
- Booleans `union` `difference` `intersection`, extrusions `linear_extrude` (twist, scale) and `rotate_extrude` (angle), `projection`
- The language: variables, `module`, `function`, `for` (ranges and lists), `if`/`else`, `let`, `each`, list comprehensions, recursion, `$fn` `$fa` `$fs` `$t` and other special variables, `children()`, `echo`, `assert`, strings, math functions, `include`, `use`, `import`, `surface`
- **Customizer**: the variables at the top of a script (with ranges and choices from their comments) become editable like properties.
- `.scad` files open and save, and any object can be exported as SCAD or CSG.
- **CSG tree tools** (a sub-menu and the transforms drop-down): **Colour shapes by kind** (invalid red, solid green, several solids teal, open shell yellow, faces blue, wires violet), **Expand placements** (pushes link-group placements down to the leaves and resets the groups; the shapes stay put), **Explode group** (removes a union, compound or group and puts its inputs in its parents, each in its own colour), **Increase tolerance** (a copy whose vertex, edge and face tolerances are at least the given values, keeping vertex ≥ edge ≥ face), **Remove with inputs** (the selection and every input nothing else uses), **Replace object** (pick a parent, one of its inputs and a new object: the parent uses the new one).

![Extrusions](images/en/scad-extrude.webp)

#### The code editor

Double-click a script object, or press **Edit code**, and the code editor opens at the left of the 3D view. Drag its right edge to change its width.

- Syntax colours, line numbers and matching brackets. A line with an error gets a red dot in the line-number column and a line with a warning a yellow mark; hover over the line to read the message. The messages and the call trace (TRACE) also go to the Report tab.
- Enter keeps the indent and adds a step after `{` `(` `[`; typing `}` on an empty line steps back. Tab / Shift+Tab indent and outdent the selected lines.
- **Ctrl+/** toggles comments, **Ctrl+F** finds, **Ctrl+H** replaces (match case, replace all), **Ctrl+G** goes to a line, **Ctrl+S** puts the code in and saves the document.
- **F5 Preview**: a quick run with `$preview` true. Objects marked `#` are drawn on top in see-through red, `%` in see-through grey; `!` shows only that object and `*` leaves it out.
- **F6 Render**: `$preview` false, no modifier display, computed fully into a solid.

#### Animation

**Animate** opens a panel under the editor. `$t` is the frame number divided by the number of steps (from 0, below 1).

- Set **FPS** (frames per second) and **Steps**, then play, pause, step back and step forward; drag the slider to go to a time.
- While playing only the mesh is rebuilt; when it stops, the frame shown becomes a solid.
- **PNG (zip)**: every frame of one cycle is captured from the 3D view and saved in one zip. **WebM**: the same frames saved as a video at the FPS set.

#### Export, files and help

- **Export result**: a 3D result as STL, OFF, AMF or 3MF, a 2D result as SVG, DXF or PDF, any result as its CSG tree or as a picture of the 3D view (PNG).
- **Open external .scad file** (desktop): a file on disk becomes a linked script. When another editor saves the file it is read again and previewed within a second (turn this off with the **Reload on change** property); code changed in the editor is written back to the file.
- **Library folders**: folders, one per line, where `include` / `use` / `import` look for files — the linked file's folder first, then these folders in order (desktop). On the web, **Add included files** puts files into the object.
- **SCAD language cheat sheet**: the syntax, modules and functions on one page with examples; click an example to put it at the editor's cursor.

### Spreadsheet

Cells hold values, numbers with units and `=` formulas. Give a cell an alias (for example `width`) and use it in model expressions as `=Spreadsheet.width`; change the table and the models that use it recompute.

![Spreadsheet](images/en/sheet.webp)

- Formulas: arithmetic, cell and range references (`A1`, `$A$1`, `A1:B4`), `sum`, `average`, `min`, `max`, `count` and math functions, other objects' properties.
- Bold, italic, underline, horizontal alignment (left, center, right) and vertical alignment (top, middle, bottom), text and background colours, borders (all, outline, one side, none).
- **Merge cells**: select several cells and merge them; they show as the top-left cell. **Split cells** undoes it.
- Insert and remove rows and columns (formula references follow), **fill down and fill right** (the first row or column is copied; references without `$` move one cell at a time), copy and paste ranges.
- **Units**: show cell values in a unit such as mm, cm, in or deg.
- **Bind property**: links the current cell to a property of a chosen object (for example a box's Height). That property's expression becomes `Sheet.cell`.
- **Configuration table**: select a table with parameter names in its first row and configuration names (for example Small, Large) in its first column, then pick a configuration: the cells of that row get the parameter aliases. Switching the configuration rebuilds the model with those values.
- CSV and XLSX import and export (XLSX: the first sheet, formulas with their computed values, merges, column widths), grid zoom in, out and reset.

![A box driven by a table](images/en/sheet-driven.webp)

### Draft (2D drafting)

2D shapes and annotations on a working plane. Drawing samples open in the top view.

![A floor plan](images/en/draft-plan.webp)

- **Drawing**: line, polyline, circle, arc, arc by 3 points, ellipse, rectangle, polygon, B-spline, cubic Bézier curve, Bézier curve, point, ShapeString (text as shapes), facebinder.
- **Drawing with the mouse**: lines, polylines, curves, 3-point arcs and points are drawn by clicking points in the 3D view. Enter finishes, Escape cancels, Backspace removes the last point and C closes. Clicking the first point again closes the shape; clicking the last point again finishes. With **continue mode** on, the same tool starts again.
- **Snaps**: endpoint, midpoint, center, angle, intersection, perpendicular, extension, parallel, special points, near, ortho, grid and working plane. Turn each on or off on the snap toolbar; while drawing you see which snap was used and the length and angle. Toggle grid and grid spacing are there too.
- **Annotation**: text (with a font choice), dimensions (linear, chained, radial, angular), leader labels, hatches (lines, cross, steel, brick and dash patterns), annotation styles (named sets of text and arrow sizes), annotation scale (for example 50 for a 1:50 drawing).
- **Editing**: move, rotate, scale, offset, mirror, stretch, trim and extend (Trimex), join, split, add and delete points, edit, flip dimension, heal, set slope, upgrade and downgrade, to B-spline, to sketch and back, 2D fillet, apply style.
- **Arrays**: ortho, polar, circular, path, twisted path and point arrays, each also as a link array (the copies are not fused, so it stays light), clone, 2D projection (Shape2DView).
- **Layers** and the layer manager (colour, line width, visibility, the active layer), construction mode, the default style, toggle display mode, add to group and select group.
- **Working plane**: XY, XZ, YZ, a picked face, facing the view, the previous plane, working plane proxies and named views (the camera is saved too).
- Files: DXF, DWG, SVG and OCA import and export; airfoil DAT import.
- **Add to construction group** moves the selection to the construction layer, drawn in the construction colour and dashed. **Auto-group** picks the layer or group new objects go into (empty turns it off). **Highlight sub-elements** selects every vertex and edge of the picked wires and shapes; Ctrl-pick some of them and **Move**, **Rotate** or **Scale** moves only those points (an edge stands for both ends). Press it again to finish.

![Arrays](images/en/draft-arrays.webp)

### Mesh

Make and repair triangle meshes; mesh files such as STL, OBJ and 3MF are handled here.

![Mesh](images/en/mesh.webp)

- Mesh primitives, shape to mesh (with a quality), mesh to shape.
- Shape to mesh lets you choose standard (deviation), maximum edge length or fineness (very coarse … very fine).
- Decimate, refine (split long edges), smooth, harmonize and flip normals, fill holes, close one hole, add a triangle, remove components (by size or at a picked point), scale, merge, mesh booleans, split.
- **Evaluate and repair**: counts duplicated points, duplicated facets, degenerate facets, non-manifolds, orientation errors, self-intersections, folds and bad indices, and repairs only the kinds you pick. Check solid, bounding box info and analyse are there too.
- **Cutting**: cut or trim with a closed wire (polygon), trim with a plane, a section at a plane, cross sections.
- Curvature plot and curvature at a point, segmentation by curvature or by best-fit surfaces (plane, cylinder, sphere), unwrap a mesh or a face.
- Files: STL (binary and ASCII), OBJ, OFF, PLY, AMF, 3MF, SMF, VRML, glTF, X3D and X3DZ, NAS and BDF are read and written; Asymptote drawings and Python scripts can be exported.
- **Facet info**: click a triangle of a mesh to write its index, corners, normal, area and neighbours to the report and highlight it (Esc ends). **Segment by polygon**: with a mesh and a closed wire picked, colours the facets inside the wire as a named segment (the painted mesh or the segment only). **Remesh** rebuilds a mesh with even triangles of a target edge length (by default the diagonal ÷ 25), keeping sharp edges and open borders and putting the points back on the input surface.

### Points

Import and export point clouds (ASC, XYZ, PCD, PLY, E57), make points from shapes, merge clouds and turn them into structured grids. **Polygon cut**: select a cloud and a closed wire; the points the wire covers are removed (or only they are kept).

![Point cloud](images/en/points.webp)

### Surface

Make and join free-form surfaces. The results are faces (shells); give them a thickness or sew them in Part to make solids.

![Surfaces](images/en/wb-surface.webp)

- **Filling**: fills a smooth face inside a closed loop of edges (lines, arcs, splines or edges of other faces). Choose the continuity (position or tangent) with the faces along the boundary.
- **Sections**: a face through several section curves in order.
- **Ruled surface**: joins two curves with straight lines.
- **Extend face**: lengthens a face in U and V.
- **Sew faces**: sews touching faces into one shell; a closed shell becomes a solid.
- **Cut faces**: cuts faces with curves or other shapes.
- **Blend curve**: a curve joining the ends of two edges with matching tangent and curvature.
- **Fill boundary curves**: pick 2 to 4 joined edges and a face fills the space between them. Three fill styles: stretch, Coons and curved.
- **Curve on mesh**: points picked on a mesh are pulled onto its surface and joined as a spline or a polyline.

### Sheet metal

Parts bent from thin sheet (brackets, enclosures, covers), with the flat pattern written to DXF for laser cutting or punching. The material, thickness, default bend radius and K-factor belong to the base wall made first; every feature after it uses them.

![Sheet metal](images/en/wb-sheetmetal.webp)

- **Base wall**: select a sketch and press it. A closed outline becomes a plate with a thickness (holes included); open lines become a bent profile with a bend at each corner (you set the width).
- **Wall (flange)**: click an edge of the sheet in the 3D view and press it. A top edge bends up, a bottom edge down. Set the length and how it is measured (straight part, outer or inner size), the angle, the radius, the bend position (material outside, material inside, thickness outside or an offset), gaps and extensions at both ends and the bend relief (rectangular or round end, width and depth).
- **Extend face**: pick an edge (or side face) of a wall to push it out by a length (in, when negative).
- **Fold on a line**: folds the sheet along a sketch line drawn on it. Choose whether the line is the middle, the start or the end of the bend.
- **Jog**: two opposite bends at a sketch line step one side of a wall up or down by a height.
- **Hem**: folds an edge back over the sheet: an open hem (with a gap), a closed hem (almost flat) or a teardrop hem.
- **Corner relief**: cuts a round or square hole at each corner where two bends meet and pulls the bends back from it.
- **Corner**: where two 90° walls meet, one wall reaches over the other's end (closed corner), or both stop short with a gap (open corner).
- **Form tool**: pick a face of the sheet to press an emboss or a dimple, a louver or a lance into it. The flat pattern only marks where they are.
- **Solid to sheet metal**: pick the bottom face of a shelled, box-like solid; each side wall becomes a wall with a bend (the outer size stays).
- **Junction (rip)**: splits edges of a solid with a narrow gap so that the corners come apart when the solid becomes sheet metal.
- **Unfold**: makes the flat pattern as a solid. Each bend adds its bend allowance = π/180 × angle × (radius + K × thickness). The K-factor comes from the part, from the material or from a K table by radius/thickness, and the unfold can use its own. Move it aside with its placement.
- **Flat pattern sketch**: the outline and bend lines of the flat pattern as a line object.
- **Export DXF and SVG**: select an unfold (or any sheet metal) and press it to save at full size. The DXF has the outline (OUTLINE), bend-up lines (BEND_UP), bend-down lines (BEND_DOWN), bend notes (BEND_NOTES: direction, angle, radius, allowance) and form tool marks (FORMS) on separate layers.
- **Bend table**: writes the angle, radius, K-factor, bend allowance and length of each bend to the report.

The samples **Sheet metal bracket** and **Sheet metal enclosure** show the features step by step.

### BIM

Building elements such as walls, windows, doors and roofs as parametric objects, exchanged with IFC.

![A building](images/en/wb-arch.webp)

- **Wall**: follows a line, wire or sketch, or is made from a length only. Width, height and alignment (left, centre, right) are properties; the corners of one axis are mitred. A closed axis gives a ring with a hole.
- **Walls joining each other**: where the axis ends of two separate walls meet (an L) both are cut along the mitre, and where one wall stops on another (a T) it ends at that wall's face. Nothing overlaps and no gap is left, so volumes and quantities are right. This happens on its own; turn a wall's **Join other walls** off, or list object names in **Join with**, to choose its partners.
- **Window** and **Door**: fixed, casement or sliding windows; single or double doors. With a wall selected the opening is placed in its middle, and it cuts every wall listed in **Hosts**. **Add host** and **Remove host** change the walls it cuts.
- **Column** and **Beam**: rectangular, I, H, C, L, T, round or tube profiles; with a line selected they follow it.
- **Rebar**: select a column, beam, slab or wall and press **Straight rebar** or **Stirrups** to put bars inside it, held in by the cover. **Rebar layer on a face** lays one layer along the picked face. Shape (straight, L hook, U, closed stirrup), diameter, cover, direction, side and spacing or count are properties, and the bars follow the member when it moves or changes size. The number of bars, their total length and weight (diameter² × 0.00617 kg/m) are computed, and IFC files get them as reinforcing bars (IfcReinforcingBar).
- **Slab**, **Ceiling**, **Panel**, **Roof** (a slope per edge of a closed wire, 90° makes a gable), **Stairs** (straight, with an optional middle landing; riser and tread are computed and shown read-only), **Railing**, **Equipment** (table, chair, bed, cabinet, desk, box).
- **Space**: computes its area (m²) and volume (m³) and writes the area in the 3D view.
- **Site**, **Building**, **Level** and **Building part** group the elements; **Axis** and **Axis system** draw grids with numbered and lettered bubbles. Changing a level's **Elevation** moves every wall, slab, stair, space and piece of equipment in it up or down by the difference, and windows and doors go with their walls. The elements keep their own properties, so one undo puts it back, it is saved with the file, and the IFC storey height changes with it.
- **Section plane** makes red section lines of the selected objects (or of everything shown); **Cut view** clips the 3D view at that plane. It is the same state as **Clipping plane** in the View menu, so either one turns it off, and the status bar shows it while it is on (click it to turn it off).
- **Schedule** opens a table in the middle of the window with count, length, area, volume and rebar weight per element (double-clicking a schedule in the model tree opens it too). Click a column heading to sort by it, again for the other way; totals per type and a grand total are at the bottom. **Save CSV** writes it to a file, and double-clicking a row selects that element.
- **More elements** (Elements and rebar ▾): curtain wall (glass panels and mullions), pipe and pipe connector (elbow, tee, cross), helical rebar, U and L rebar, a profile list (I, H, channel, angle, T, tube, round, rectangle) and a **frame** that sweeps a profile along a line, fence, truss (Pratt, Howe, Warren), terrain (ground shaped from points, put in a site), project, and an external file reference.
- **Modification** (▾): add to or remove from another element, merge walls, clone (with a scale), **panel cut** (a panel laid flat) and **panel sheet** (cuts packed onto sheets), multi-material (a thickness per layer; a wall takes their total), material, layer.
- **Tools** (▾): window and door library, views manager (show only one level), survey (a list of lengths, areas, volumes), check model (build errors, non-solids, no IFC class), IFC properties (write `Set.Name=Value` lines on an element and they go out as IFC property sets), IFC explorer (the schema and element count of an IFC file).
- **Import IFC** and **Export IFC**: IFC2X3 and IFC4. Walls, slabs and spaces are written as extrusions and windows and doors with their openings, so walls read back as editable walls. IFC is also in the format list of **Export** (Ctrl+E).
- **Components and conversion**: **Component** makes any selected shape a building element with an IFC class and a material; **Convert to BIM type** does the same as a wall, column, beam, slab, roof or equipment. **Custom rebar** places bars of a sketched shape along a host member at a spacing. **Structural system** puts a copy of a column on every crossing of the selected axes; **Structures from selection** makes one beam or column per selected edge. **Component library** inserts furniture, sanitary fittings, a car and the like, or a STEP / BREP file.
- **Shape tools**: **Cut with plane** cuts away one side of a flat face or a section plane (kept as a subtraction, so it can be undone); **Close holes** closes the open boundaries of an element with new faces; **Remove shape** turns a box-shaped imported element into a parametric wall or column; **Toggle subcomponents** shows or hides an element's additions and subtractions; **Glue** fuses shapes into one static element; **Re-extrude** makes a new extrusion of a picked flat face; **Rewire** joins selected edges into new wires.
- **Organise**: **Unclone** makes a clone an independent copy, **Reset clone colours** gives clones their originals' colours, **Remove from group**, **Reorder children** (by number), **Move to trash** (hidden in a trash group) and **Empty trash**.
- **Nudge** (keyboard): Ctrl+arrows move the selection one grid step along the working plane axis nearest the screen direction; Ctrl+[ and Ctrl+] turn it 90°; Ctrl+Shift+↑ / ↓ lengthen or shorten it; Ctrl+/ switches the arrows to the working plane's own axes. The step is set in **BIM setup**.
- **IFC data**: **IFC elements** (class and material of every element in one table), **IFC quantities** (length, width, height, area and volume written as quantities), **Classification** (a code of a classification system, written as a classification reference), **IFC properties spreadsheet** (the property sets in a sheet; select it and press again to write the edits back), **Doors and windows** (sizes and materials in one table), **Toggle IFC BREP flag** (export as faceted boundaries), **Select non-solid elements** and **Preflight checks** (site, levels, solids, classes, names, materials, quantities, before an export).
- **IFC compare and snapshot**: **IFC diff** compares the model with an IFC file and lists added, removed and changed elements. **Convert document to IFC** makes the document an IFC document: each element shows its GlobalId, ObjectType, Tag, PredefinedType and description in the **IFC** group of the property editor to edit, and the values are written to the IFC file as they are (an imported IFC file keeps its GlobalIds, so writing it again keeps the same entities). It also attaches an IFC snapshot; **IFC diff since snapshot** shows what changed since then; **Make IFC project** writes the selected objects as an IFC project and keeps it as the snapshot; **Expand IFC element** splits an element of several solids into one element per solid.
- **Project and views**: **Project manager** makes a site, a building, several levels and an axis system in one dialog; **BIM setup** sets the author, default sizes, grid and nudge steps and the background; **Create 2D views** makes a plan page for every level with elements; **Working plane view** looks straight at the working plane; **Toggle background** switches between a plain and a gradient background. **BIM welcome** introduces the workbench, and **BIM tutorial** builds a small building step by step.

### Reverse engineering

Find exact geometry in scanned point clouds and meshes.

![Reverse engineering](images/en/wb-reverse.webp)

- **Fit plane**, **Fit cylinder**, **Fit sphere**, **Fit cone**: least-squares fits to a point cloud, mesh or shape, or only around a picked point. RMS, maximum error, centre, axis, radius and angle are read-only properties; **Fit report** sums them up in the report panel.
- **Fit B-spline surface**: a free-form surface with a set number of control points, degree and smoothing.
- **Mesh to shape**: splits a mesh by curvature into planes, cylinders and spheres and builds a solid. **Segment by curvature** makes a mesh coloured by region.
- **Approximate B-spline curve**: puts a long row of points in order and fits one smooth curve through them. **Approximate polygon** turns the same points into a few straight pieces (as few corners as it can).
- **Mesh sections**, **Points from mesh** (vertices, surface samples or triangle centres) and **Surface from points** (a triangle mesh from a small set of points).
- **Fitted polynomial surface** (degree 1–6, RMS and max error), **Wire from mesh boundary** (one closed wire per open border, with count and length), **Structured cloud triangulation** (joins a grid scan neighbour to neighbour into a mesh, skipping too-long edges and empty points).
- **Manual segmentation**: choose a kind (plane, cylinder, sphere) and a tolerance, then click facets of a mesh: each click collects the facets on that kind around it into a coloured segment (Esc ends).

**Surfaces from point clouds** (the Points to surface toolbar). Large scans are worked out in the background, so the window does not freeze.

1. **Remove outliers**: removes points that are much farther from their neighbours than the others (noise). Set the **Neighbours** and the **Standard deviations** (smaller removes more); the count is in the **Removed** property.
2. **Voxel downsample**: cuts space into small cubes and replaces the points in each by their average (colours too). A **Voxel size** of 0 means twice the point spacing.
3. **Estimate normals**: finds a normal at every point from the plane its nearest neighbours lie in, then passes the direction from neighbour to neighbour so they all face one way (outward by default). They show as short green lines in the 3D view; **Flip normals** turns them inward.
4. **Ball-pivoting surface**: rolls a ball over the points and makes a triangle wherever it rests on three of them, so the mesh passes through the points themselves. A **Ball radius** of 0 picks it from the point spacing (a small, a middle and a large ball in turn); add **Larger radii** to fill more holes. Sparse places stay open; the **Open edges** property counts what is left.
5. **Closed surface (Poisson)**: solves, on a grid, for a function that tells inside from outside using the points and their normals, and turns its boundary into a mesh. The result is always closed, without holes. **Depth** is the resolution (the longest side cut into 2^depth cells: 5 is quick and coarse, 7 fine and slow), **Screening** how closely the surface keeps to the points (0 is smoother), and **Trim sparse parts** (%) cuts away faces made where there are no points (the mesh is then no longer closed).

A cloud without normals can go straight into the surface commands: its normals are found first. Carry on with the mesh in the Mesh workbench (decimate, smooth, convert to shape).

### Assembly

Join parts with joints and move them.

![Assembly](images/en/wb-assembly.webp)

1. Make a **New assembly**, put objects of the document in with **Insert part**, or shapes from other files with **Insert part from file**. **Ground** one part.
2. Select faces or edges of two parts together with Ctrl and press a joint. **Fixed**, **Revolute**, **Cylindrical**, **Slider**, **Ball** and **Planar** joints set how parts move; **Distance**, **Parallel**, **Perpendicular** and **Angle** joints set relations.
3. **Solve assembly** places the parts. **Animate joint** runs a revolute or slider joint through its values.
4. **Activate assembly** makes the selected assembly the active one: it is shown in bold in the tree and inserted parts and joints go into it. On the active one it turns it off.

- **Exploded view**: stack explode steps (parts, direction, distance) and toggle the view.
- **Bill of materials**: part names and counts in the report panel, saved as CSV.
- **Interference check**: finds overlapping pairs of parts and the overlapping volume.
- **Couplings** (▾): select two joints and press **Gears** (opposite way, by the ratio), **Belt** (same way, by the ratio), **Rack and pinion** (turning to sliding, by the pitch radius) or **Screw** (turning to sliding, by the lead). Change the first joint's value and solve: the second joint follows.
- **Simulation**: select a joint, type the start and end values and the number of steps, and it moves that joint step by step, solving each time. Coupled joints move along. **Run simulation** plays it again.
- **Joint limits** (Moving joints ▾): with a revolute or cylindrical joint selected, set its smallest and largest angle; with a slider, cylindrical or distance joint, its smallest and largest length. A driven value is held inside the limits and a free turn or slide stops at them (a distance joint is free inside its range). Animate joint, simulations and couplings stand still when they reach a limit. The joint's task panel and the **Limits** group of its properties edit them too.
- **New part** puts an empty box part straight into the assembly, and **BOM spreadsheet** writes the parts list into a new spreadsheet.

### Technical drawing

Drawing pages with projections, sections, dimensions and annotations from the 3D model. Opening a page shows a page editor as a tab in place of the 3D view.

![A drawing page](images/en/wb-techdraw.webp)

- **New drawing page**: paper (A4–A0, Letter), orientation, scale, first or third angle projection and a title block. The title block's title, drawing number, author, date and so on are page properties.
- **Insert view** (front, top, side, isometric or a custom direction), **Projection group** (top, sides, rear and isometric placed around the front by the projection angle), **Section view** (hatching, cutting line with arrows and letters), **Detail view** (the part inside a circle, rectangle or rounded rectangle, enlarged). **Toggle hidden lines**.
- **Dimensions**: length, horizontal, vertical, radius, diameter and angle. Select edges or vertices in the 3D view and press the command, or pick the tool in the page editor and click vertices, edges and circles of a view. A dimension attached to the model's vertices and edges follows changes of the model. Double-click it to set tolerances, prefix and decimals.
- **Automatic dimensions**: select a view and press it (on a projection group it does every view) to add the overall size (once per direction), hole diameters (each size once, "4×⌀8" when it repeats), fillet and arc radii, and hole positions from the left and bottom edges. Hole positions are **Baseline** (all from one edge) or **Chain** (one after the other). The dimensions go outside the view without overlapping, and follow model changes like dimensions placed by hand. Pressing it again does not add dimensions that are already there.
- **Dimensions on a section's cut**: a dimension made by clicking the cut outline of a section view (the edges and corners of the hatched face) follows the model too. When a model change removes that edge, the dimension keeps its last value and shows a red warning mark in the editor (not in exported files).
- **Align views**: select two or more views and press **Align views horizontally** (same height) or **Align views vertically** (same column): they line up with the first one and stay locked in line. They follow it when it moves, and a locked view moves only along its line. **Unlock view alignment** frees them.
- **Annotations**: text, balloons (five shapes), leader lines, centre lines, face hatch (pick faces, or click an area and press Enter), surface finish, weld and datum symbols, bill of materials.
- In the page editor: zoom with the wheel; pan by dragging the background, with the middle button or with Alt+drag; drag views and annotations to move them (one undo step each); F fits the page; Esc cancels a tool.
- While you drag a view, an orange guide shows when it lines up with another view's centre, and it snaps there (hold Shift while dragging to move it freely). Dragging the front view of a projection group moves the whole group; its other views move only along their projection line (views above and below move up and down, side views move across), so they stay aligned.
- A selected leader or centre line shows a small square handle on each point. Drag a handle to move that point (one undo step), double-click a leader's segment to add a point, and click a handle then press Delete to remove that point (a leader keeps at least two).
- **Special views** (▾): a view along the current 3D view direction, **broken view** (the middle of a long part cut out; dimensions still give the true length), **offset section** (a stepped cutting line through several features), **aligned section** (a cutting line of two legs bent at one point: the second leg's side is turned about the line of sight into the first leg's plane, so holes on a bolt circle and arms at an angle show at their true distance; the points are "end 1; bend; end 2", and **Flip the looking direction** turns the arrows round), **clip group** (only what is inside a rectangle shows).
- **Other views** (▾): a view of sketches and 2D shapes, a view of a BIM section plane, a spreadsheet range as a table, a picture (PNG, JPEG, SVG), and an SVG line drawing as drawing lines.
- **More dimensions**: angle by three points, arc length, overall width and height, chain dimensions, coordinate dimensions, and **hole and shaft fit** (pick an ISO fit such as H7 or g6 and its upper and lower limits go on the dimension).
- **More annotations**: rich text (headings, bullets, bold), feature control frames (GD&T), cosmetic points, lines, circles and arcs, midpoints and quadrant points, a centre line through two points, thread marks (hole or bolt), pattern hatches (grid, brick, dots and more), a highlight circle, and an area note.
- **Stacking order**: to the top, one up, one down, to the bottom. **Show view frames** turns the frames around views on and off, and **Print all pages** sends every page of the document to the print window at once.
- **Placing views**: **Align vertices horizontally / vertically** turns a view so that two clicked vertices (or one clicked edge) lie level or upright. **Lock / unlock view** keeps the selected views from being dragged. **Move view** takes a view with its dimensions and annotations to another page; **Share view** shows the same view on another page as well. **Add view to / remove view from clip group** puts selected views into a clip group or takes them out.
- **Cosmetic geometry by clicks** (Cosmetic geometry ▾): an **offset vertex** from a clicked vertex, vertices where two clicked edges cross, a line parallel or perpendicular to a clicked edge through a clicked vertex, a circle by two points (the diameter) or three points, **Bolt circle centre lines** (click three or more holes, then Enter: a centre-line circle through their centres and a radial centre line through each hole) and **Face centre line** (the centre line of a clicked face along its longer direction, such as a cylinder seen from the side).
- **Decorate line**: click edges of a view, then Enter: the selected edges get their own line style, colour and width, or are hidden. **Change line attributes** (in the Cosmetic geometry ▾ list) changes the style, colour and width of selected cosmetic lines; **Line attribute defaults** sets what new cosmetic lines get. **Extend / shorten line** lengthens or shortens cosmetic and centre lines at both ends.
- **More dimensions** (More dimensions ▾): oblique chain and oblique coordinate dimensions, horizontal and vertical **chamfer** dimensions (written as "2 × 45°"), an **axonometric length** (the true 3D length of an edge seen at a slant) and **Repair dimension** (points a dimension whose edge has gone back at the nearest edge of the view).
- **Arranging dimensions** (Dimension layout ▾): line up the selected horizontal, vertical or oblique dimensions on the first one, or **cascade** them evenly outward. The **dimension text** commands in the same list: one more or one fewer decimal, a ⌀, □ or count (n×) in front, or remove those signs.
- **Templates** (Template ▾): **New page from SVG template** puts an SVG title block on a new page (its editable texts become fields); **Fill template fields** fills the title block of the page in a form.
- **Export page as SVG**, **DXF** or **PDF**, and **Print page** (Ctrl+P too). The PDF keeps lines and text as vectors. In the desktop app, Korean text is drawn as glyph outlines from a Korean system font; the web build writes such a page as a high-resolution picture.

### CAM

Toolpaths and G-code for machine tools.

![Toolpaths](images/en/wb-cam.webp)

1. Select the model and press **Job**. Set the stock (a box with allowances or a round bar), the work origin (G54), the machine, the units and the G-code dialect.
2. **Tool controller** sets the tool (flat, ball and bull-nose end mills, face mill, drill, spot drill, tap; for turning, turning, boring, grooving and threading tools) with its speed and feed; suggested values come from the material and the tool.
3. Add operations: **Facing**, **Profile**, **Profile with tabs**, **Chamfer / deburr**, **Pocket**, **Adaptive clearing**, **Drilling**, **Helix**, **Thread milling**, **Engrave**, **3D surface** and **Waterline**. The selected faces and edges are what they machine.
4. **Dressups** refine the paths: tabs, ramp entry, lead in/out arcs and dogbones.
5. **Machining simulation** cuts the stock step by step; **Estimate cycle time** adds up tool changes, feeds and rapid moves. **Show G-code** and **Export G-code** save the program.

- More operations (▾): **3D pocket** (the stock left above the model, layer by layer), **slot** (a straight groove between two points), **profile along curves** (inside, outside or on the picked curves), **V-carve** (a V bit, shallower towards the edges of a shape), **tapping** (G84, feed = speed × pitch), **probe** (measure a grid of points with G38.2) and **custom G-code** (your lines, as written).
- More dressups (▾): **boundary** (cutting outside a rectangle is dropped and lifted over), **axis map** (Y becomes the rotary A axis, to wrap a path around a cylinder), **Z correction** (Z fixed from measured heights) and **array** (the same path repeated on a grid).
- The **tool library** adds common tools (taps and thread mills too), the **setup sheet** sends the tool and operation list to the print window, and the **sanity check** finds problems such as missing tools, errors or a drill used for side cutting.
- **Stock from a solid** (CAM tools ▾): select the job and the body to use as stock (a casting, the shape an earlier setup left) and press it: that body becomes the stock, optionally grown all round by an **offset**. The clearance and safe heights stand on its top, and the machining simulation starts from its material. Setting the job's **Stock type** to solid (existing solid) and choosing the **Stock solid** does the same.
- **Area** and **Area workplane** (More operations ▾): an area operation slices any selected shape (the job model when none is selected) at every step down and cuts round the section (**profile**, outside or inside) or clears it (**pocket**). An area workplane holds the heights to slice at; linked to an area operation, only those heights are cut.
- **Path from shape** follows the edges of the selected shapes as they are, with no tool offset, using the job's first tool; **Path from shape with tool controller** asks which tool controller to use. **Height offset** moves the path up or down.
- **Drag knife dressup** (More dressups ▾): the blade trails its swivel axis, so the axis runs one **blade offset** ahead and swivels round corners sharper than the **smallest corner to swivel at** (lifted by **Lift while swivelling** if set). **Boundary dressup by a solid** keeps only the cuts inside the selected solid (or outside it, with **Keep the cuts inside** off).
- Toolpath tools (More dressups ▾): **Toggle operation active** switches operations off (left out of the G-code and the simulation) and back on; **Copy operations to another job** copies them with the tool controllers that job lacks; **Set start point** makes each selected operation start as near a point as it can at its first depth (select a vertex too to use it); **Select loop** completes the closed loop of edges through one or two selected edges.
- Job setup (CAM tools ▾): **Fixtures** chooses the work offsets G54–G59, and the whole program repeats at each; **Property bag** makes an object of named values for expressions (for example a tool's feed rate `=PropertyBag.feed`); **Export job template** saves the job's settings, tool controllers and operations without the model, and **Job from template** makes the same job for the selected model.
- Toolbits (CAM tools ▾): **Create toolbit** makes a tool shape (kind, diameter, flutes, lengths, material, speed and feeds) not tied to a job; **Save toolbit** / **Save toolbit as** write it, or a tool controller, to a `.mytoolbit` file; **Load toolbit** adds such files to the job as tool controllers. **Toolbit library** keeps your own libraries in the settings (starting from the standard tools): add tools to the job, add the selected tools, remove one, make a new library, and import or export a library as a `.mytoollib` file.

### FEM

Finite element analysis of stress, deformation, natural frequencies and temperature.

![FEM result](images/en/wb-fem.webp)

1. Select the solid to analyse and press **New analysis**.
2. Set a **Solid material** (from the material library) and make a tetrahedral mesh with **FEM mesh** and **Generate mesh**.
3. Select faces and add **Fixed**, **Symmetry** or **Displacement constraints** and a **Force**, **Pressure** or **Self weight**; for heat, **Temperature**, **Heat flux** and **Convection**.
4. Add a **Static**, **Frequency** or **Steady thermal analysis** and press **Run analysis**.
5. **Show result** colours displacement, von Mises stress or temperature and shows the deformation magnified. **Result summary**, **Export result as CSV** and **Purge results**.

The meshing and solving run in the background (a separate worker thread), so the window stays responsive during a long analysis. The result summary records where it was solved.

**Analysis types** (the **Analysis type** button of the Solve toolbar):

| Analysis | What it gives | Needs |
| --- | --- | --- |
| Static | Displacement, von Mises and principal stresses, safety factor, reactions | Constraints and loads |
| Frequency | Natural frequencies and mode shapes; with **Prestress** on, the load's stress stiffens or softens the part | Constraints |
| Linear buckling | Load factors (the multiple of the load that buckles the part) and the buckled shapes. Solids, beams and **shells** (the plate's in-plane forces give the geometric stiffness: a simply supported square plate in compression matches the theory, k = 4, within 1 %) | Constraints and a compressive load |
| Steady thermal / Transient thermal | Temperatures; the transient one keeps every time step from the **Initial temperature** | Temperature, heat flux, convection, body heat source |
| Thermo-mechanical | Solves the temperature, then the stress of the thermal expansion (reference: the initial temperature, 20 °C when not set) | Temperatures and constraints |
| Nonlinear | Elastic–plastic material (bilinear: yield strength and **Tangent modulus**) and large deflection, by load increments and Newton iterations; equivalent plastic strain | Constraints and loads |
| Harmonic response | Amplitude over a frequency sweep and the resonance peak | Constraints and loads |
| Electrostatic / Current flow | Potential, electric field, capacitance (two electrodes) or resistance, current density and Joule heat | **Electric potential** on two faces; charges or current sources |
| Viscous flow | Slow (Stokes) flow, or laminar Navier–Stokes flow with the solver's **Inertia** on: velocity, pressure, flow rates, Reynolds number | **Fluid**, inlet **Flow velocity** or **Flow pressure**, walls |
| Magnetostatic (2D) | Magnetic vector potential and flux density of a 2D face | A **2D mesh**, a **Magnetic vector potential** on boundary edges (none: 0 on the whole outer boundary), a **Current density** on the whole face or **Magnetic regions (current, magnet)** |

**Elements.** Besides the tetrahedral mesh (linear or second order: second-order elements are much more accurate in bending), **Beam section** solves edges or wire objects as beams (rectangle, circle, pipe or I section), **Shell thickness** solves faces as thin walls, and the two mix with solids in a static analysis (a beam welded to a plate shares its nodes). **2D mesh** solves one planar face as plane stress, plane strain or an axisymmetric section (the face's plane holds the axis), and runs 2D viscous flow and magnetostatics; its constraints pick edges.

**2D magnetostatics.** **Magnetic vector potential** sets A_z (Wb/m) on the picked boundary edges (0: no flux crosses them). **Magnetic region (current, magnet)** picks other faces lying in the plane of the 2D face (a conductor's cross-section, say) and gives them a current density (A/mm²), a relative permeability (an iron core) or a permanent magnet's coercivity (kA/m) and magnetisation direction. The region's outline becomes mesh edges, so the boundary is exact. Without picked faces it applies to the whole 2D face. Checked: the flux density around a long straight conductor in air matches B = μ0·I/(2πr) within 1 %.

**More constraints and loads.** **Contact** (two bodies push but do not pull), **Tie** (glued), **Spring** (support of a stiffness per area), **Local coordinate constraint** (a displacement in a rotated or cylindrical frame: radial, circumferential, axial), **Plane rotation** (a face stays plane), **Centrifugal load**, **Load per length** on beams, **Section forces** (the force and moment through a face, in the summary), **Initial temperature** and **Body heat source**. Pressure acts on shells too.

**Mesh tools.** **Mesh refinement** makes elements smaller near faces, edges, vertices or inside a box. **Mesh group** names face nodes for export. **Mesh quality** reports aspect ratios, Jacobian ratios, dihedral angles and inverted elements. **Export mesh** writes an INP input deck, UNV, VTK or VTU file; **Import mesh** reads one back and shows it (coloured by its point data). With several point-data fields, the result type list offers every one of them.

**Post-processing** (the **Post-processing** button of the Results toolbar) adds objects that draw from a result: **Clip by plane**, **Clip by value**, **Cut plane**, **Contour surfaces**, **Vector arrows**, **Warp by vector**, **Data along a line** (the **Line chart** command plots it and saves it as CSV), **Probe point** (every value at a point), **Field calculator** (an expression such as `vm / 250` or `sqrt(ux^2 + uy^2)`) and **Combine results** (factored sum, max / min envelope or square root of the sum of squares of results on the same mesh). **Animate result** swings a mode or buckling shape or steps through the transient time steps; **Export result as VTK** saves every field as a VTK or VTU file. The colour legend shows the field, its unit, the mode's frequency or load factor and the time step. Post-processing objects work on beam, shell and 2D results as well as solids: a cut plane draws the line it cuts through shells and 2D faces (and the points where it crosses beams), contours draw iso-lines, a clip keeps the faces and beams on one side, and probes and line data read the nearest face or beam. Large solid results (up to 500,000 corner nodes) are post-processed quickly through a search grid.

**Machine loads and supports.** **Bearing support** holds a cylindrical face radially (axial and turning free or held). **Gear load** puts the tooth force of a gear on its hub face: tangential Ft = 2T/d, radial Ft·tan α / cos β and axial Ft·tan β at the pitch point. **Pulley load** pulls with both belt strands (T1 − T2 = 2T/D, T1 = T2·e^{μθ}). **Rigid body** makes faces move as one, free or with a given motion and rotation. **Magnetization** makes bodies permanent magnets (or only a box region of an air body); **Vacuum permittivity constant** changes ε₀.

**Materials.** **Nonlinear material** adds a multilinear yield curve (stress, plastic strain pairs) or a neo-Hookean law to a material; **Large deformation (hyperelastic)** sets up a nonlinear analysis with it. **Reinforced material** mixes a matrix and rebar ratios in X, Y and Z (rule of mixtures).

**More analysis types.** **Electric force analysis** solves electrostatics, then the force on each electrode (Maxwell stress); checked: a capacitor plate matches ½ε₀E²A within 3 %. **Magnetostatic analysis (3D)** gives the field of permanent magnets. **Magnetodynamic analysis (2D harmonic)** solves eddy currents at a frequency (skin depth and losses; checked against √(2/ωμσ)). **Magnetodynamic analysis (3D eddy currents)** solves 3D harmonic eddy currents on edge elements: put **Conductor or coil regions** (a box, sphere, cylinder or a whole body, with a conductivity, relative permeability and coil current density) inside the air body, and drive them with an **Applied magnetic field** B₀ or coil currents; you get the flux density, eddy-current density, time-average loss and skin depth. Checked: the skin effect in a slab (field and loss within 2 %), the low-frequency loss of a sphere πσω²B₀²a⁵/15 (within 3 %) and the field at the centre of a ring coil. The solve is direct, so a mesh that is too large asks for larger elements. **Transient flow analysis** steps viscous flow in time from an **Initial flow velocity** and **Initial pressure**.

**1D pipe networks.** **Fluid section (1D)** turns edges into pipes, bends, orifices, valves, nozzles, entrances or exits; **Fluid boundary (1D)** sets a pressure or flow rate at a vertex. **Solve the 1D network** writes flow rate, velocity, pressure loss and Reynolds number to each section (Darcy–Weisbach and minor losses; laminar pipes match Hagen–Poiseuille).

**Meshing and sets.** **Mesh by fineness** (very coarse … very fine), **Mesh by size range** (minimum, maximum, growth rate), **Mesh boundary layer** (prism layers on the picked faces from a first thickness and a growth rate; each prism is 3 tetrahedra), **Clear FEM mesh** and **FEM mesh to mesh** (the mesh surface as a mesh object). With **Recombine into hexahedra** on an FEM mesh (**Recombine into quadrilaterals** on a 2D mesh) every tetrahedron becomes 4 hexahedra (every triangle 3 quadrilaterals); they are shown and written to mesh files as such, and the analysis solves them split into tetrahedra (triangles). **Node set (box, sphere)**, **Node set by polygon**, **Element set by polygon** and **Erase elements (box, sphere)** name or drop parts of the mesh for the decks.

**External solvers.** **External structural solver (.inp)**, **External bulk data solver (.bdf)**, **External compact deck solver (text files)** and **External multiphysics solver (.sif)** write the input decks of the analysis. **Solver job control** shows the deck, saves it, runs the program (desktop build: enter its path, or a name found on PATH; a timeout stops it) and reads the answer back as a result; **External structural solve in one step** writes, runs and reads in one go (on the web it saves the deck). The 3D eddy-current analysis can also be written as a case through **External multiphysics solver (.sif)**. With the external solver's **Program** left empty, the solver for its deck format comes from **Settings › Packages**, downloaded first if it is not there (desktop version on Windows, Linux or macOS, with automatic installs on). To use a program you installed yourself, enter its path or a name on PATH. The four solvers from Settings › Packages were checked to give the built-in answers for static, frequency, heat (flux and convection) and electrostatic analyses. On Windows the compact deck solver is a window program: it runs out of sight and its closing message is copied to the report. A multiphysics answer (SI units) is read back in mm, °C and MPa, and natural frequencies are listed in the report.

**More post-processing.** **Pipeline branch** starts a chain of filters, **Filter function** (plane, sphere, cylinder, box) feeds **Region clip** and **Function cut**, **Stress linearization** splits a through-wall line into membrane, bending and peak (**Linearization chart** plots it), **Histogram** counts values per bin, **Value table** lists the largest values (CSV), **Data visualisation** shows these as charts, **Flux** integrates a vector field through faces and **Clipping plane on face** cuts the view at a picked face. **FEM examples** opens 24 ready analyses.

The **Cantilever static analysis** sample also draws the stress along the beam's top fibre: select it and press **Line chart**.

### Material

Pick materials (metals, plastics, wood and more) from the library and assign them to objects.

![Materials](images/en/wb-material.webp)

- **Material library** and **Material editor**: view and edit density, Young's modulus, Poisson's ratio, yield strength, thermal conductivity, colour and more. **New material** makes your own.
- **Assign material** and **Remove material**: an object with a material takes its colour, and FEM and CAM use its values.
- **Mass from material** gives mass and centre of mass from volume × density; **Material list** shows the assignments of the document. The library exports as CSV.
- **Material models**: add fluid values (viscosity) and electromagnetic values (permittivity, permeability, electrical conductivity). **Appearance** paints a ready look such as gold, copper or rubber, and **Inspect material** shows the material and values of the selected object.
- **Export and import a material card**: one material saved as an INI text file (`Name=Value` lines in sections) and read back.
- **Inspect appearance** shows the selected object's colours, line colour and transparency, its material's metallic and roughness values and the nearest look, in the report and a window.

### Inspection

Compare the model with measured data (meshes, point clouds) and analyse its geometry.

![Deviation](images/en/wb-inspection.webp)

- **Deviation analysis**: colours the distance between a reference shape and a measured mesh or points; places out of tolerance show red or blue. **Deviation statistics** (mean, standard deviation, maximum) and **Save deviations as CSV**.
- **Visual inspection**: lays the nominal and the actual shape over each other and paints extra material red, missing material blue and the common part grey, with each volume and the share.
- **Inertia properties** (volume, mass, centre of mass, moments of inertia), **Section properties** (area, centroid, second moments of area), **Detailed geometry check** (validity, free edges, small edges) and **Measure**.
- **Inspect element**: point at a deviation analysis to see the deviation there; a click writes the point index, position, deviation and whether it is within tolerance to the report and marks it (Esc ends).

### Robot

Place a 6-axis robot arm, teach waypoints and play trajectories.

![Robot](images/en/wb-robot.webp)

- **6-axis robot**: a robot whose DH parameters and joint limits are properties. **Home position** puts it back; **Tool centre pose** shows the current position and orientation.
- **Teach waypoint** stores the current pose; **Move to waypoint (IK)** finds the joint angles by inverse kinematics.
- Two more robot models: a large industrial six-axis arm and a small collaborative one. **Set home** makes the current pose the home pose.
- **Waypoint defaults** (move type, speed, tool orientation), **waypoint at the picked point** (a point clicked in the 3D view), **edge trajectory** (picked edges as evenly spaced points), **trajectory dressup** (speed, orientation or move type changed for a whole trajectory), **trajectory compound** (several trajectories one after another) and **import robot program** (MOVEJ and MOVEL lines read back as a trajectory).
- **Import URDF robot**: pick a robot description file (URDF) together with its mesh files (STL, OBJ, DAE), or one ZIP holding them all. Links and joints (revolute, continuous, prismatic, fixed) are read with their origins (xyz, rpy), axes and limits, and the links' shapes (box, cylinder, sphere, mesh); the chain with the most moving joints from the root link becomes the robot's joints (fixed joints fold into the next origin, side-branch links ride on the link they hang from). Forward and inverse kinematics, waypoints and trajectories work with any number of joints. Prismatic joint values are in mm (from the seventh on in **Joints 7 and on**). Mesh files that were not given are named and only their shapes are left out.
- **Export URDF**: saves the robot as a URDF. An imported robot is written with its links and joints as read; a DH robot as a joint chain (base_link, link1 … link6, tool0) with the same forward kinematics.
- **Trajectory** joins waypoints with linear or joint moves, and **Play trajectory** shows the motion. **Export robot program** saves the trajectory as a text program of MOVEJ and MOVEL lines.
- **Add tool shape**: with a robot and a shape picked, attaches the shape to the flange as the tool (its origin is the flange, +Z the tool direction); the tool tip can become the TCP, and the tool moves along in trajectory playback.
- **Export KRL program (compact / full)** saves the trajectory as a subroutine in the robot controller language (KRL) (.src): compact has PTP and LIN lines with inline positions; full declares the points, sets tool and base frames, speeds and accelerations, and starts and ends at home.

### Rendering

Draw the model like a photograph. The program's own renderer draws the picture on the graphics card.

![Rendering](images/en/wb-render.webp)

- **Render project**: holds the camera (the current view or a saved camera, perspective or parallel projection, field of view, and focus distance and aperture for depth of field), picture size, samples, maximum bounces, noise removal, background and ground. The background is a plain colour, a gradient, a sky (the time of day places the sun) or an all-round picture (**Load environment picture**: HDR, EXR, PNG or JPG). The ground can also be a plate that only catches shadows.
- **Camera from view** saves the current view as a camera.
- **Render material**: gives the selected objects a look. Pick a preset (plastic, glossy and matte paint, metals, glass, rubber, wood, ceramic) or edit colour, metalness, roughness, transmission and glow yourself. **Load texture picture** puts a picture on it, with a size. **Texture projection** says how patterns and pictures are laid on: face coordinates (plane and cylinder faces use their own coordinates, other faces three sides), three sides (triplanar), box, cylinder (Z axis), sphere or plane (from above). The path tracer and the quick preview lay them on the same way. Without a render material, an object uses the look of the material assigned in the Material workbench.
- **Point light**, **Spot light**, **Area light** and **Sun light**: shown as shapes in the 3D view; change power (W), colour and position in the properties.
- **Render** draws the picture with path tracing, getting cleaner as it goes. The result tab shows the progress, and **Stop rendering** stops it at any time. You can keep working while it draws. **Quick preview** shows a fast picture with shadows at once (texture pictures included).
- **Save rendered picture** (PNG, JPEG, WEBP), **Copy rendered picture** and **Print rendered picture** (preview and print in the print window). **Turntable animation** saves pictures with the camera going once round the model as a ZIP of PNG pictures or a WebM video.

### Image

Put a picture (a drawing, a photo, a scanned plan) in the 3D view as a plane of real size and trace over it. The picture is stored inside the document, so one file is all you need to move.

![Image](images/en/wb-image.webp)

- **Import image plane**: pick a PNG, JPEG, BMP, WEBP or SVG file, then the plane to put it on (XY, XZ, YZ), its offset from the plane, its real width, the aspect lock and the transparency. The first width counts 96 pixels to the inch.
- **Image plane** properties: **Width** and **Height** (mm), **Lock aspect ratio** (when on, changing one side makes the other follow the picture's proportion), **Transparency** and the position. The pixel size and the file name are shown too.
- **Scale by two points**: click two points on the picture one after the other and type the real distance between them: the whole picture grows or shrinks by that ratio. The first point stays where it is. Esc stops.
- **Open image in a tab**: opens the picture large in a tab of its own. Drag to move, use the wheel to zoom. There are **Fit** and **1:1** buttons, and the pointer position is shown in pixels and in mm.
- **Sketch on image**: makes a sketch attached to the picture's plane and opens it at once. Draw lines and circles over the picture to take its outline.
- **Change picture**: puts another picture file on the plane. The width stays; the height follows the new picture's proportion. **Toggle aspect lock** switches the aspect lock.

### Plot

Draw data as line, scatter, bar and histogram charts. A chart is an object in the document and is shown in a tab (an SVG picture).

![Plot](images/en/wb-plot.webp)

- Make a **New chart** and put data in with **Add series**. A series takes its data from typed values, a spreadsheet range or a formula of x (for example `sin(x) * 2`, with a range and a number of points).
- **Chart from spreadsheet**: pick a range in the sheet tab first; the first column becomes x and every other column a series. Change a cell and the chart follows.
- Each series has a kind (line, scatter, bar, histogram, step, area), a colour, a line style (solid, dashed, dotted, none), a line width and a marker (circle, square, triangle, diamond, cross, plus) with its size. A histogram has a number of bins.
- Chart properties (**Title and labels**, **Axes and scales**, **Toggle grid**, **Toggle legend**): title, X and Y axis labels, axis limits (automatic or typed), log scale, grid, legend and its position, picture size and background.
- **Save chart** saves it as PNG or SVG; **Print chart** previews and prints it in the print window.
- Scripts can draw charts too. In the JavaScript console write `app.plot([0, 1, 2], [0, 1, 4], { name: 'y' })`; in Python, `import Plot` and then `Plot.plot(x, y)`, `Plot.xlabel('x')`, `Plot.legend(True)`, `Plot.yscale('log')`, `Plot.save('chart.svg')`.

## Console and macros

![Console](images/en/console.webp)

The **Console** in the bottom panel runs JavaScript on the document (Ctrl+\`). `app` (commands and the screen), `doc` (the current document) and `R` (the geometry kernel) are available.

```js
await app.create('part.box', { props: { Length: 40, Width: 20, Height: 10 } })
doc.list().map((o) => o.label)
doc.shapeInfo('Box').Volume
```

**Macro › Record** collects what you do from then on as a script; **Stop** saves it and **Run** plays it again.

## Python scripting

Python scripts drive the program through a set of modules: `App` (documents and objects), `Gui` (the window: selection, view, commands), `Part` (shapes), `Sketcher`, `Spreadsheet`, `Mesh`, `Draft` and `Units`. Python (Pyodide, WebAssembly) comes with the program; nothing is downloaded. It loads the first time a script runs (a progress window shows it, a few seconds) and runs beside the window, so the window does not freeze while a script works.

### The Python console

- Click **JS** at the left of the console line (or **Tools › Python console**) to switch the console to Python. The choice is remembered.
- **Enter** runs the input. A line ending in `:`, an open bracket or a backslash goes on with `...`; an empty line ends a block. **Shift+Enter** adds a line, **Ctrl+Enter** runs at once.
- **↑ / ↓** go through the history, **Tab** completes names and attributes (`App.Act` → `App.ActiveDocument`), **Esc** clears the input and **Ctrl+C** stops a running script.
- An error prints a traceback with the line numbers of your script; the console's own lines are left out.

```python
import App, Part
doc = App.ActiveDocument or App.newDocument('Demo')
box = doc.addObject('Part::Box', 'Box')
box.Length = 30
hole = doc.addObject('Part::Cylinder', 'Hole')
hole.Radius = 4; hole.Height = 20
cut = doc.addObject('Part::Cut', 'Cut')
cut.Base = box; cut.Tool = hole
doc.recompute()
print(cut.Shape.Volume)
```

### API overview

| Module | What it gives |
| --- | --- |
| `App` | `newDocument`, `openDocument`, `ActiveDocument`, `getDocument`, `listDocuments`, `setActiveDocument`, `closeDocument`; `Vector`, `Rotation`, `Placement`, `Matrix`, `BoundBox`; `Console.PrintMessage / PrintWarning / PrintError`; `Version`, `getUserMacroDir`, `supportedTypes` |
| Document | `addObject(type, name)`, `getObject`, `getObjectsByLabel`, `findObjects`, `removeObject`, `copyObject`, `recompute`, `openTransaction / commitTransaction / abortTransaction`, `undo / redo`, `save / saveAs`, `Objects`, `RootObjects`, `Label` |
| Object | every property by name (lengths in mm, angles in degrees, text with units such as `'2 in'`), `Name`, `Label`, `TypeId`, `Shape`, `ViewObject` (`Visibility`, `ShapeColor`, `Transparency` …), `setExpression`, `InList / OutList`, `touch`, `addObject` (groups) |
| `Part` | `makeBox`, `makeCylinder`, `makeSphere`, `makeCone`, `makeTorus`, `makePlane`, `makePolygon`, `makeCircle`, `makeLine`, `makeHelix`, `makeCompound`, `show`, `read`, `export`; shape methods `fuse`, `cut`, `common`, `makeFillet`, `makeChamfer`, `extrude`, `revolve`, `translate`, `rotate`, `scale`, `mirror`, `transformed`, `copy`, `removeSplitter`, `distToShape`, `isInside`, `tessellate`, `exportStep`, `exportStl`, `exportBrep`, `exportIges`; properties `Volume`, `Area`, `Length`, `CenterOfMass`, `BoundBox`, `ShapeType`, `Faces`, `Edges`, `Wires`, `Vertexes`, `Solids` |
| `Sketcher` | `addGeometry(Part.LineSegment / Part.Circle / Part.ArcOfCircle / Part.Point)`, `addConstraint(Sketcher.Constraint('Coincident', 0, 2, 1, 1))` (`Horizontal`, `Vertical`, `Parallel`, `Perpendicular`, `Tangent`, `Equal`, `Distance`, `DistanceX`, `DistanceY`, `Radius`, `Diameter`, `Angle` …), `setDatum`, `getDatum`, `solve`, `delGeometry`, `delConstraint`, `toggleConstruction`, `GeometryCount`, `ConstraintCount`, `DegreesOfFreedom` |
| `Spreadsheet` | `set('A1', '=B1*2')`, `get`, `getContents`, `setAlias`, `clear` |
| `Mesh` | `Mesh.Mesh(triangles or a shape)`, `Volume`, `Area`, `BoundBox`, `Points`, `Facets`, `write` (STL), `show`, `read`, `meshFromShape`, `createBox`, `createSphere`, `createCylinder` … |
| `Draft` | `make_line`, `make_wire`, `make_rectangle`, `make_circle`, `make_polygon`, `make_point`, `make_ortho_array`, `make_polar_array`, `move`, `rotate`, `scale` (and the same names in camelCase) |
| `Gui` | `Selection.getSelection / getSelectionEx / addSelection / removeSelection / clearSelection`, `ActiveDocument.ActiveView` (`viewIsometric`, `viewTop`, `viewFront` …, `fitAll`, `saveImage`), `runCommand`, `SendMsgToActiveView`, `addCommand`, `addWorkbench`, `activateWorkbench`, `listCommands` |
| `Units` | `Quantity('12.5 mm')`, `Value`, `Unit`, `UserString`, `getValueAs('in')` |

Type names such as `Part::Box`, `Part::Cut`, `PartDesign::Pad`, `Sketcher::SketchObject`, `Spreadsheet::Sheet`, `Mesh::Feature`, `Points::Feature` and `App::DocumentObjectGroup` map to the program's own objects; `App.typeTable()` lists them all. The program's own type ids (`part.box`) work too.

```python
import App, Part, Sketcher
doc = App.ActiveDocument
sk = doc.addObject('Sketcher::SketchObject', 'Profile')
sk.addGeometry(Part.LineSegment(App.Vector(0, 0, 0), App.Vector(40, 0, 0)))
sk.addGeometry(Part.LineSegment(App.Vector(40, 0, 0), App.Vector(40, 20, 0)))
sk.addConstraint(Sketcher.Constraint('Coincident', 0, 2, 1, 1))
sk.addConstraint(Sketcher.Constraint('Horizontal', 0))
doc.openTransaction('two boxes')
for i in range(2):
    b = doc.addObject('Part::Box', 'Block')
    b.Placement = App.Placement(App.Vector(i * 15, 0, 0), App.Rotation())
doc.commitTransaction()
doc.recompute()
```

### Macros

- **Macro › Record macro** collects what you do (objects made, properties changed, commands run, what you draw in sketches) and **Stop recording** saves it. When the console is in Python the macro is Python (`App` / `Gui`), otherwise JavaScript. The web version keeps recorded macros in browser storage.
- **Macro › Macro editor** writes, opens, saves and runs macros with colouring, line numbers and automatic indentation (Tab / Shift+Tab, F5 runs, Ctrl+S saves). **Stop** (or **Macro › Stop script**) ends a script that runs too long.
- **Macro › Run macro…** runs a Python (`.py`, macro files) or JavaScript (`.js`) file. **Macro › Macros…** lists the macros of the macro folder (chosen there) to run, edit or put on the toolbar; **Add macro button…** makes a toolbar button for one macro.
- Sketch edits are recorded at once when you leave the sketch. New lines, circles, arcs and points become `_sketch.addGeometry(...)` lines, new constraints and dimensions `_sketch.addConstraint(Sketcher.Constraint(...))` lines (a JavaScript macro uses `app.sketch('Sketch').addGeometry({...})` / `.addConstraint('Distance', 0, 30)`). Lines that share an end point are joined with `Coincident` constraints. Before the lines are kept they are replayed on a copy of the sketch as it was and must give the same shape and the same degrees of freedom; edits they cannot say (deleting, trimming, splines and text, dragging a point, constraints scripts do not have) are recorded as the sketch's whole geometry (`_sketch.Geometry = {...}`).
- **Debugging** (Macro › Debug macro, F6 in the editor): click a line number to set a breakpoint (F9 at the caret line). The macro stops there: the line is marked and the panel under the code shows its variables. **Step over** (F10) runs to the next line, **Step into** (F11) goes into the functions it calls, **Step out** (Shift+F11) finishes the current function, **Continue** (F6) runs to the next breakpoint and **Stop debugging** (Shift+F6) ends the run.
- **Delete** in **Macros…** deletes, in the desktop version, only macro files (`.py`, macro files, `.js`) inside the macro folder; the program refuses any file outside it.
- The first time scripts from a folder run, the program asks whether you trust the folder; the answer is remembered. **Settings › Scripts** removes trusted locations one by one or all at once (a removed one asks again at its next run).

### Script settings

The **Settings › Scripts** tab sets the console language (JavaScript / Python), the macro folder and the add-on script folder (desktop version: **Choose folder…**, **Clear**; the web version uses browser storage) and the list of trusted script locations.

### Add-on scripts

**Macro › Add-on scripts…** chooses a folder whose `.py` scripts run when the program starts. They can add commands and workbenches:

```python
import App, Gui, Part

class MakeCube:
    def GetResources(self):
        return {'MenuText': 'Cube 10 mm', 'ToolTip': 'Adds a 10 mm cube'}
    def Activated(self):
        Part.show(Part.makeBox(10, 10, 10), 'Cube')
        App.ActiveDocument.recompute()

Gui.addCommand('MakeCube', MakeCube())

class MyTools(Gui.Workbench):
    MenuText = 'My tools'
    def Initialize(self):
        self.appendToolbar('My tools', ['MakeCube', 'Std_ViewFitAll'])
        self.appendMenu('My tools', ['MakeCube'])

Gui.addWorkbench(MyTools())
```

`Gui.addCommand` / `Gui.addWorkbench` replace what has the same name, so running add-on scripts again never doubles a command. After **Stop** Python starts afresh, but running the console or a macro does not run the add-on scripts again: the registered commands stay in the menus and toolbars, and the first time one of them is used its scripts run once more, quietly (nothing printed). **Add-on scripts… › Run now** runs them again on request.

### Where Python runs

In the Windows version and current Chromium-based browsers Python runs apart from the window (a worker) and waits for the program with WebAssembly stack switching (or a shared buffer on a cross-origin isolated page). Where neither exists, as in the macOS and Linux versions (WebKit), Python runs on the window's thread and scripts are written the same way (no `await`).

- Calls the program answers at once (objects, properties, sketches, selection …) run as they are. When a call has to wait (recompute, shapes from the geometry kernel, files), the script runs again from the start once the answer is there; calls it already made get their recorded answers instead of running twice, and what it already printed is not printed again.
- Limits: pure Python work before a wait is done again on each run (long computations can get slow); a script whose calls before a wait depend on chance (`random`) or the time stops with an error; changing an existing console object (a list, say) before a wait can change it twice; an endless pure-Python loop holds the window, and **Stop** acts when a script waits for the program; shape handles a script used are released when Python restarts.

## Add-on manager

**Tools › Add-on manager…** installs, updates, removes, enables and disables macros and Python workbenches.

![Add-on manager](images/en/addons.webp)

- The list holds the add-ons that come with the program: spur gear, a fasteners workbench (hex bolts, nuts and washers), a box with a lid (sized from a spreadsheet), text on a path, export all bodies as STL (in one ZIP), bill of materials to a spreadsheet, a honeycomb plate and an involute spline shaft. Each row shows the description, version, author, what it needs (dependencies) and whether it is a macro or a workbench.
- **Install** makes a macro a command button on the **Add-ons** toolbar; press it, or **Run** in the manager, to run it. A workbench runs when it is installed and adds its commands and workbench, then runs again each time Python starts.
- Scripts ask once before they first run. Choose **Trust and run** and the answer is kept in the trusted scripts of the settings, so it is not asked again. Scripts can change documents and files: run only those from a place you trust.
- **Disable** and **Enable** take the commands and workbench away and put them back without removing anything. **Uninstall** removes the add-on. When a newer version is there, an **Update** button appears.
- **Install from URL**: write the address of a script file (.py or .js) or of a git repository. A repository is downloaded as a ZIP and unpacked. With an `init_gui.py` it is a workbench, otherwise its first script is a macro. The name, version and description come from `addon.json`, `package.xml` or the script's `__Name__`, `__Version__`, `__Author__` and `__Comment__` lines (`// @name`, `// @version` … in JavaScript).
- Installed add-ons are kept in the program's storage (the browser's storage on the web).

## Printing and pictures

![Print](images/en/print.webp)

**File › Print** (Ctrl+P) opens a print window of its own. Choose the printer, paper (A4, A3, Letter …), orientation, margins, size (fit to page, actual size, scale) and header and footer, and print from the preview. **Export PDF** and **Save screenshot** (PNG) are in the File menu too.

## Settings

![Settings](images/en/settings.webp)

**Preferences** (Ctrl+,) has these tabs:

| Tab | Contents |
| --- | --- |
| General | Language, what to do at start, asking before closing unsaved documents and before deleting, auto-save interval, status bar clock |
| Start page | Showing the start page, asking whether to run the tutorial, its cards, the background |
| Appearance | Themes (several light and dark ones and a custom one) |
| Font | Font, size, weight, italic |
| Background | The start page's picture, motion, speed and opacity |
| 3D view | Display style, perspective, mesh quality, axes, zoom direction, orbit style (turntable or trackball) and speed |
| CAD | Units (mm, cm, m, in, ft), default workbench, remembering the workbench, switching to Sketcher when sketching, editing dimensions as they are created |
| Recent | How many recent files and folders to keep, and clearing them |
| Scripts | Console language, macro and add-on folders, trusted script locations |
| Packages | Automatic installs on or off; installing, installing again and deleting solver programs and Python packages |
| Shortcuts | Every keyboard shortcut |

![3D view settings](images/en/settings-view.webp)

### Packages

The **Settings › Packages** tab manages the packages the program downloads by itself, on Windows, Linux, macOS and the web. On the desktop they go only into the `packages` folder in the user data folder; system settings (PATH, the registry) are left alone. Uninstalling the program deletes that folder too (an update keeps it).

- **Install automatically when needed** (on by default): a Python package a script imports is downloaded before the script runs, and when the external solver's **Program** is empty, the solver program for its deck format is downloaded. A progress window shows the size and how far it has got. When it is off, you are told what is needed instead.
- **Solver programs**: the programs that solve structural (.inp), multiphysics (.sif), bulk data (.bdf) and compact text (z88) decks, in the build for your system. Each is a fixed release, every file checked against its SHA-256, and only the files it needs to run are unpacked. The card shows this system's download size.

  | Solver | Windows | Linux (x86-64 · ARM64) | macOS (Intel · Apple silicon) |
  |---|---|---|---|
  | Structural (.inp) | official build | conda-forge build with its libraries | conda-forge build with its libraries |
  | Multiphysics (.sif) | official build | from Flathub through Flatpak (this user only; Flatpak must be installed) | no build — install it yourself and enter its path |
  | Bulk data (.bdf) | official build | conda-forge build | conda-forge build |
  | Compact text (z88) | official build | official build (x86-64 only) | official build (Intel; Apple silicon runs it through Rosetta) |

  A card that cannot be installed on this system says why. Deleting the Linux multiphysics solver also uninstalls its Flatpak application.
- **Python packages**: numpy, sympy, scipy, shapely, networkx and matplotlib, of the same release as the built-in Python. What a package needs is installed with it. Other packages that scripts imported are gathered in the **Other Python packages scripts imported** card.
- Each card has **Install**, **Install again** and **Delete**. Deleting a package keeps files another package still uses. **Delete all** at the bottom removes every package, and **Open the package folder** shows the folder.
- **Web version**: Python packages are installed into and deleted from this browser's storage (Cache Storage, which needs https or localhost); a script then loads them without the internet. Packages not installed still load from the internet when a script needs them. Solver programs cannot run in a browser: their cards say so, and the desktop program installs them.

The theme and language buttons at the right of the toolbar switch them at once (the language button carries a flag).

## Help

- The **User's guide** (F1) and the **tutorial document** open in windows of their own (a new browser window on the web). At the top are chapters, find (Ctrl+F), **text size** (A− · size % · A+, Ctrl+- / Ctrl++ / Ctrl+0), **language** (flag buttons: the whole window and the document switch together) and **print**. Print opens the program's own print window, the same one used to print the 3D view, with printer and paper settings, header and footer, and a page preview.
- The **guided tour** (F11) drives the real program to show its features one by one. ▶ plays it automatically; at the end your documents and settings are as they were.

![Guided tour](images/en/tutorial-tour.webp)

- **Scripting reference** opens the guide at the Python and JavaScript API chapter.
- **Report a problem** makes a report with the version, system and recent messages; fill in what happened and press OK to copy it.
- **What's this?** (Shift+F1): click any button or area next to see its help.
- **Window › Open documents** and **Window › Windows…** list the open documents to bring one to the front, save it or close it. **Macro › Recent macros** runs a recent macro again, and **Open macros folder** opens the folder in the file manager.
- **Restart in safe mode** starts again with add-ons off and default settings (the saved settings stay), to tell whether a problem comes from them; press it again for the normal mode.
- **About** shows the version and build; when something fails, an error window shows every detail, ready to copy.

![About](images/en/about.webp)

## Keyboard shortcuts

| Key | Command | Key | Command |
| --- | --- | --- | --- |
| Ctrl+N | New document | Ctrl+O | Open |
| Ctrl+I | Import | Ctrl+E | Export |
| Ctrl+S | Save | Ctrl+Shift+S | Save as |
| Ctrl+Alt+S | Save all | Ctrl+W | Close |
| Ctrl+P | Print | Ctrl+Q | Exit |
| Ctrl+Z | Undo | Ctrl+Y | Redo |
| Ctrl+X | Cut | Ctrl+C | Copy |
| Ctrl+V | Paste | Ctrl+D | Duplicate selection |
| Delete | Delete | F2 | Rename |
| Ctrl+A | Select all | Esc | Clear selection · cancel task · leave sketch |
| Enter | Finish the task | Ctrl+R | Recompute |
| Ctrl+Shift+R | Force recompute | = | Expression |
| S K | Create sketch | V F | Fit all |
| V S | Fit selection | Ctrl+= / Ctrl+- | Zoom in / out |
| Space | Toggle visibility | Ctrl+Shift+1 / 2 | Left / right panel |
| Ctrl+J | Bottom panel | Ctrl+\` | Console |
| Ctrl+K | Command search | Ctrl+Tab | Next document |
| Ctrl+Shift+Tab | Previous document | Ctrl+Shift+H | Start page |
| Ctrl+Shift+L | Switch language | Ctrl+, | Settings |
| F1 | User's guide | F11 | Guided tour |
| 0–6 | Standard views |  |  |

## Troubleshooting

- **An object shows ⚠**: its recompute failed. Hover over it in the tree to see why; the report keeps the message too. Usually an input sketch is open (a closed profile is needed), a fillet radius is too large, or a linked object was deleted. Fix the value and it recomputes.
- **A sketch is not fully constrained**: look at the degrees of freedom in the task panel; points and lines that still move when dragged are the free ones.
- **A file does not open**: check that the format is right and the file is not damaged. Copy the details from the error window to find the cause.
- **The view is slow**: lower the mesh quality to coarse in Settings › 3D view.
