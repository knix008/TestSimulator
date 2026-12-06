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
| Left panel | **Model** lists every object of the document as a tree; **Tasks** shows what you are doing (a feature's values, a sketch's constraints) and the workbench commands. |
| 3D view | Where the model is drawn, with the axis triad at the bottom left. Each document has its tab. |
| Right panel | **Properties**: the data properties and the view properties (colour, transparency, line width, display mode) of the selection. |
| Bottom panel | **Report** (recompute times, warnings, errors) and **Console** (JavaScript on the document). |
| Status bar | The face, edge or vertex under the pointer and its coordinates, object count, document unit, workbench, theme and clock. |

Drag a panel border to resize it; sizes and places are kept for the next start.

## Start page

![Start page](images/en/start.webp)

The start page shows when the program starts (Settings › Start page turns it off).

- **Shortcuts**: open, new document, import, guided tour, language, settings, start page settings.
- **New**: an empty document in the workbench you choose.
- **Samples**: 56 samples for Part, Part Design, CSG scripts, 2D drafting, meshes, points, spreadsheets, assemblies, analysis, materials, inspection, machining, robots, technical drawings, buildings, surfaces and reverse engineering, in groups. A click builds the sample by code in a new tab.
- **Recent files and folders**: missing files are dimmed; × removes them from the list.
- **Background**: moving pictures, a photo or a plain colour, with speed and opacity. Move a card by its ✥ handle and resize it by its corner.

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

### Display styles

![Hidden lines visible](images/en/styles-wireframe.webp)

Choose shaded with edges, shaded, hidden lines removed, hidden lines visible or wireframe (the display style button on the toolbar or the View menu). Perspective or orthographic projection, the section view, the axes and the grid are in the View menu too.

## Model tree and properties

- **Tree**: objects are listed in the order they were made; an object built from others (a boolean, a pad …) holds them as children. The eye toggles visibility, a double click edits, F2 renames, Delete deletes (asking first, if the settings say so). The search box filters by name. Objects whose recompute failed show ⚠, those that need a recompute ↻.
- **Properties**: the Data tab holds the dimensions and links, the View tab display properties such as colour, transparency and line width. Numbers may carry units (`25 mm`, `1 in`, `30°`).
- **Expressions**: a value starting with `=` is an expression. `=Box.Length * 2`, `=Sheet.width + 5` or `=Spreadsheet.A1` refer to other objects' properties or spreadsheet cells and follow them when they change. Fields with an expression show ƒ.
- **Undo**: every change can be undone and redone with Ctrl+Z / Ctrl+Y. One drag or one dialog is one step.

## Workbenches

A workbench is a set of toolbars and menus for one kind of work. Pick one with the workbench button on the toolbar or under **New** on the start page; you can switch workbenches while working on one document.

![Choosing a workbench](images/en/workbench-menu.webp)

### Part

Primitive solids and their combinations.

![Primitives](images/en/part-primitives.webp)

- **Primitives**: box, cylinder, sphere, cone, torus, tube, prism, wedge, ellipsoid, plane, regular polygon, circle, ellipse, line, point, helix, spiral. Position and size are properties.
- **Booleans**: cut, fuse, common, section, compound. Select two objects and press the command; the inputs move under the result and are hidden.

![Boolean](images/en/part-boolean.webp)

- **Making shapes**: extrude, revolve, mirror, fillet, chamfer, loft (join sections), sweep (along a path), offset, 2D offset, thickness (hollow), refine, scale, ruled surface, face from wires, reverse, simple copy, check geometry.

![Revolve](images/en/part-revolve.webp)

### Sketcher

A sketch is 2D geometry on a plane and the constraints that hold it. Sketches are the profiles of features such as pad, pocket and revolution.

![Editing a sketch](images/en/sketch-edit.webp)

- **New sketch**: with a planar face selected the sketch goes on that face; with nothing selected you pick the XY, XZ or YZ plane and an offset. While you edit a sketch the view looks straight at it.
- **Geometry**: point, line, centre line, arcs (centre, three points, tangent), circles (centre, three points), ellipse, partial ellipse, parabola, conic, rectangles (corner, centre, three points, parallelogram), polygon, slot, spline, equation curve, text. Snapping to an end point adds a coincident constraint; horizontal and vertical lines get theirs automatically.
- **Editing**: fillet, chamfer, trim, extend, split, offset, mirror, rectangular and polar arrays, construction toggle.
- **Constraints**: coincident, point on object, horizontal, vertical, parallel, perpendicular, tangent, equal, symmetric, concentric, midpoint, collinear, fix.
- **Dimensions**: distance, horizontal and vertical distance, radius, diameter, angle, arc length. A dimension value can be an expression. A dimension that would over-constrain the sketch becomes a reference (non-driving) dimension.
- The **task panel** shows the remaining degrees of freedom and the constraint list. Zero degrees of freedom means fully constrained. Constraints can be edited or deleted in the list.
- Close (OK) keeps the sketch; Cancel restores it as it was.

### Part Design

Features are stacked inside one body to make one solid; each feature adds to or removes from the result of the one before.

![The pad task panel](images/en/pd-pad-task.webp)

- **Body** and **active body**: new features go into the active body. The body's Tip is its final shape.
- **Additive**: pad, revolution, loft, pipe (sweep), helix and additive primitives (box, cylinder, sphere, cone, ellipsoid, torus, prism, wedge).
- **Subtractive**: pocket, groove, hole, and subtractive loft, pipe, helix and primitives.
- Pad and pocket types: length, two lengths, up to next, through all, up to face, symmetric to plane, reversed, taper angle.
- **Hole**: metric thread sizes and fits, counterbore or countersink, depth and drill point angle.

![Hole](images/en/pd-hole.webp)

- **Dress-up**: fillet, chamfer, draft, thickness (shell).

![A cup made with thickness](images/en/pd-features.webp)

- **Transformations**: mirrored, linear pattern, polar pattern, multi-transform.

![Pattern](images/en/pd-pattern.webp)

- **Datums**: datum plane, line and point, local coordinate system, shape binder, clone, body boolean.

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

![Extrusions](images/en/scad-extrude.webp)

### Spreadsheet

Cells hold values, numbers with units and `=` formulas. Give a cell an alias (for example `width`) and use it in model expressions as `=Spreadsheet.width`; change the table and the models that use it recompute.

![Spreadsheet](images/en/sheet.webp)

- Formulas: arithmetic, cell and range references (`A1`, `$A$1`, `A1:B4`), `sum`, `average`, `min`, `max`, `count` and math functions, other objects' properties.
- Bold, italic, underline, alignment, inserting and removing rows and columns, CSV import and export.

![A box driven by a table](images/en/sheet-driven.webp)

### Draft (2D drafting)

2D shapes and annotations on a working plane. Drawing samples open in the top view.

![A floor plan](images/en/draft-plan.webp)

- **Drawing**: line, polyline, circle, arc, ellipse, rectangle, polygon, B-spline, Bézier curve, point, ShapeString (text as shapes), facebinder.
- **Annotation**: text, dimensions (linear, radial, angular), leader labels, hatches.
- **Editing**: move, rotate, scale, offset, mirror, stretch, join, split, upgrade and downgrade, to B-spline, to sketch and back, 2D fillet, apply style.
- **Arrays**: ortho, polar, circular, path and point arrays, clone, 2D projection (Shape2DView).
- **Layers** and the **working plane** (XY, XZ, YZ, a picked face, a working plane proxy).

![Arrays](images/en/draft-arrays.webp)

### Mesh

Make and repair triangle meshes; mesh files such as STL, OBJ and 3MF are handled here.

![Mesh](images/en/mesh.webp)

- Mesh primitives, shape to mesh (with a quality), mesh to shape.
- Decimate, smooth, harmonize and flip normals, fill holes, remove components, scale, cross sections, curvature, mesh booleans, analyse and repair, split.

### Points

Import and export point clouds (ASC, XYZ, PCD, PLY), make points from shapes, merge clouds and turn them into structured grids.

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
- **Curve on surface**: a curve through points on a face that follows the face.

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
- **Import IFC** and **Export IFC**: IFC2X3 and IFC4. Walls, slabs and spaces are written as extrusions and windows and doors with their openings, so walls read back as editable walls. IFC is also in the format list of **Export** (Ctrl+E).

### Reverse engineering

Find exact geometry in scanned point clouds and meshes.

![Reverse engineering](images/en/wb-reverse.webp)

- **Fit plane**, **Fit cylinder**, **Fit sphere**, **Fit cone**: least-squares fits to a point cloud, mesh or shape, or only around a picked point. RMS, maximum error, centre, axis, radius and angle are read-only properties; **Fit report** sums them up in the report panel.
- **Fit B-spline surface**: a free-form surface with a set number of control points, degree and smoothing.
- **Mesh to shape**: splits a mesh by curvature into planes, cylinders and spheres and builds a solid. **Segment by curvature** makes a mesh coloured by region.
- **Mesh sections**, **Points from mesh** (vertices, surface samples or triangle centres) and **Surface from points** (a triangle mesh from a small set of points).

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

- **Exploded view**: stack explode steps (parts, direction, distance) and toggle the view.
- **Bill of materials**: part names and counts in the report panel, saved as CSV.
- **Interference check**: finds overlapping pairs of parts and the overlapping volume.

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
- **Export page as SVG**, **DXF** or **PDF**, and **Print page** (Ctrl+P too). The PDF keeps lines and text as vectors. In the desktop app, Korean text is drawn as glyph outlines from a Korean system font; the web build writes such a page as a high-resolution picture.

### CAM

Toolpaths and G-code for machine tools.

![Toolpaths](images/en/wb-cam.webp)

1. Select the model and press **Job**. Set the stock (a box with allowances or a round bar), the work origin (G54), the machine, the units and the G-code dialect.
2. **Tool controller** sets the tool (flat, ball and bull-nose end mills, face mill, drill, spot drill, tap; for turning, turning, boring, grooving and threading tools) with its speed and feed; suggested values come from the material and the tool.
3. Add operations: **Facing**, **Profile**, **Profile with tabs**, **Chamfer / deburr**, **Pocket**, **Adaptive clearing**, **Drilling**, **Helix**, **Thread milling**, **Engrave**, **3D surface** and **Waterline**. The selected faces and edges are what they machine.
4. **Dressups** refine the paths: tabs, ramp entry, lead in/out arcs and dogbones.
5. **Machining simulation** cuts the stock step by step; **Estimate cycle time** adds up tool changes, feeds and rapid moves. **Show G-code** and **Export G-code** save the program.

### FEM

Finite element analysis of stress, deformation, natural frequencies and temperature.

![FEM result](images/en/wb-fem.webp)

1. Select the solid to analyse and press **New analysis**.
2. Set a **Solid material** (from the material library) and make a tetrahedral mesh with **FEM mesh** and **Generate mesh**.
3. Select faces and add **Fixed**, **Symmetry** or **Displacement constraints** and a **Force**, **Pressure** or **Self weight**; for heat, **Temperature**, **Heat flux** and **Convection**.
4. Add a **Static**, **Frequency** or **Steady thermal analysis** and press **Run analysis**.
5. **Show result** colours displacement, von Mises stress or temperature and shows the deformation magnified. **Result summary**, **Export result as CSV** and **Purge results**.

### Material

Pick materials (metals, plastics, wood and more) from the library and assign them to objects.

![Materials](images/en/wb-material.webp)

- **Material library** and **Material editor**: view and edit density, Young's modulus, Poisson's ratio, yield strength, thermal conductivity, colour and more. **New material** makes your own.
- **Assign material** and **Remove material**: an object with a material takes its colour, and FEM and CAM use its values.
- **Mass from material** gives mass and centre of mass from volume × density; **Material list** shows the assignments of the document. The library exports as CSV.

### Inspection

Compare the model with measured data (meshes, point clouds) and analyse its geometry.

![Deviation](images/en/wb-inspection.webp)

- **Deviation analysis**: colours the distance between a reference shape and a measured mesh or points; places out of tolerance show red or blue. **Deviation statistics** (mean, standard deviation, maximum) and **Save deviations as CSV**.
- **Inertia properties** (volume, mass, centre of mass, moments of inertia), **Section properties** (area, centroid, second moments of area), **Detailed geometry check** (validity, free edges, small edges) and **Measure**.

### Robot

Place a 6-axis robot arm, teach waypoints and play trajectories.

![Robot](images/en/wb-robot.webp)

- **6-axis robot**: a robot whose DH parameters and joint limits are properties. **Home position** puts it back; **Tool centre pose** shows the current position and orientation.
- **Teach waypoint** stores the current pose; **Move to waypoint (IK)** finds the joint angles by inverse kinematics.
- **Trajectory** joins waypoints with linear or joint moves, and **Play trajectory** shows the motion. **Export robot program** saves the trajectory as a text program of MOVEJ and MOVEL lines.

## Console and macros

![Console](images/en/console.webp)

The **Console** in the bottom panel runs JavaScript on the document (Ctrl+\`). `app` (commands and the screen), `doc` (the current document) and `R` (the geometry kernel) are available.

```js
await app.create('part.box', { props: { Length: 40, Width: 20, Height: 10 } })
doc.list().map((o) => o.label)
doc.shapeInfo('Box').Volume
```

**Macro › Record** collects what you do from then on as a script; **Stop** saves it and **Run** plays it again.

## Printing and pictures

![Print](images/en/print.webp)

**File › Print** (Ctrl+P) opens a print window of its own. Choose the printer, paper (A4, A3, Letter …), orientation, margins, size (fit to page, actual size, scale) and header and footer, and print from the preview. **Export PDF** and **Save screenshot** (PNG) are in the File menu too.

## Settings

![Settings](images/en/settings.webp)

**Preferences** (Ctrl+,) has these tabs:

| Tab | Contents |
| --- | --- |
| General | Language, what to do at start, asking before closing unsaved documents and before deleting, auto-save interval, status bar clock |
| Start page | Showing the start page, its cards, the background |
| Appearance | Themes (several light and dark ones and a custom one) |
| Font | Font, size, weight, italic |
| Background | The start page's picture, motion, speed and opacity |
| 3D view | Display style, perspective, mesh quality, axes, zoom direction, orbit style (turntable or trackball) and speed |
| CAD | Units (mm, cm, m, in, ft), default workbench, remembering the workbench, switching to Sketcher when sketching, editing dimensions as they are created |
| Recent | How many recent files and folders to keep, and clearing them |
| Shortcuts | Every keyboard shortcut |

![3D view settings](images/en/settings-view.webp)

The theme and language buttons at the right of the toolbar switch them at once (the language button carries a flag).

## Help

- The **User's guide** (F1) and the **tutorial document** open in windows of their own. The flag button at the top switches the language; find (Ctrl+F) and print are there too.
- The **guided tour** (F11) drives the real program to show its features one by one. ▶ plays it automatically; at the end your documents and settings are as they were.

![Guided tour](images/en/tutorial-tour.webp)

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
