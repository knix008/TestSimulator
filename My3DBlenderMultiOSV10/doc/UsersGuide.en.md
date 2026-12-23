# My3DBlender User's Guide

My3DBlender is a 3D creation program for web browsers, Windows, macOS and Linux. It covers modeling, sculpting, materials and nodes, animation, physics, rendering and scripting in one window. It is an independent program inspired by Blender and has no connection with the Blender Foundation.

It does not yet do everything Blender does. **Help › Feature Coverage** shows, item by item, what is done, partial or planned.

The Windows installer first asks for a language, Korean or English. The installer continues in that language and the program starts in it. You can change it later with the language button in the toolbar or in **Preferences › Interface**. When you install again and keep the user data, only the preferences go back to their defaults; recent files, keys, your themes and presets, add-ons and the AI connection stay.

## The start screen

The program opens with the start screen and a window asking whether to run the tutorial. That window appears on the start screen only and closes when you leave it. **Run the Tutorial** starts a step-by-step course inside the window. It shows where to look, ticks itself off as you work, and **Do It for Me** moves on for you. **Help › Tutorial** starts it again at any time. Turning off **Show this at startup** in that window stops it coming back, and **Preferences › Start and Tutorial** turns it on again. The **Start** button right of the name in the top bar opens and closes it at any time. Translucent cards sit on a moving background, and the screen scrolls when they do not fit.

![The start screen](images/en/start.png)

- **Tools at the top**: show the start screen at startup, Start Screen Settings, Auto Arrange
- **Banner**: shown at the top until the tutorial has been finished once; **Start** opens the tutorial
- **Intro card**: the program's name and version, **User's Guide**, **Tutorial Document**, **Tutorial Video**, the **Help** menu, and the blue (accent coloured) **Start Tutorial**
- **Shortcuts card**: Open, Import, Sample Gallery, Start Tutorial, Theme Settings, language, Preferences, Start Screen Settings, About, Exit (desktop)
- **Recent card**: beside Shortcuts. Recent projects (× takes one off the list, **Clear** empties it) and the recent folders they are in (a click opens the Open window in that folder)
- **New card**: General, Empty Scene, Modeling, Sculpting, Animation, 2D Animation, Shading, Geometry Nodes, VFX, Video Editing. Each makes a scene for that work and opens its workspace (Sculpting: a dense sphere in Sculpt Mode; 2D Animation: a camera and a Grease Pencil in Draw Mode)
- **Sample Projects card**: 15 beginner, 20 intermediate and 20 advanced samples in a group per level, each with a small picture
- **Theme card**: dark and light themes, with **Theme Settings** at the top right
- **Moving Background card**: 10 3D scenes (Block Field, Turntable, Hills, Ocean, City Flight, Galaxy, Tunnel, Silk Bands, Crystals, Voxel Ball) and 20 drawn ones, in the colours of the theme; one fades into the next. **Change Background**, speed, card opacity, **Auto change** and how often (10 s to 5 min). A PC without a graphics card starts with a drawn one
- **Screen Change card**: how the start screen and the workspace turn into each other: 19 3D effects (Flip, Cube, Door, Page, Fly Through and more), Random, or None. A choice is shown in the preview at the left; speed, movement, depth and **Also when coming back here** are set below
- **Bottom line**: version and author

A card moves by the four-way arrow left of its title and resizes by its bottom right corner. While dragging, a see-through copy follows the pointer, a dashed outline shows where the card will land, and the others make way so that nothing overlaps. Double-clicking the corner fits the card to its content again, and **Auto Arrange** puts the whole board back. The background and card settings are also in **Preferences › Start and Tutorial**. The tutorial video opens in a window of its own on the desktop, and in a new window on the web.

## Sample projects

The `sample` folder holds samples by level. Choose one from the level groups in the **Sample Projects** section of the start screen, or open the window with larger pictures from **File › Samples**, choose a level and click. The status bar then says what to try. Saving asks for a new name, so the original stays as it is. Samples with a simulation bake it when they open.

| Level | What is in it |
|---|---|
| Beginner | Adding shapes, moving, materials, lights, keyframes, one modifier |
| Intermediate | Several modifiers, shader and world nodes, rigs, cloth, rigid bodies, particles, instances, compositing |
| Advanced | Geometry nodes, smoke, fire, liquid, ocean, Python, add-ons, node groups, OSL, sequencer, motion tracking, NURBS, multiresolution |

## The screen

The title bar at the top has the File, Edit, Render, Window and Help menus, the **Print** button and, left of Minimize, **buttons that fold and unfold the left, bottom and right panels**. The toolbar below it has the workspace tabs and, at the right end, the scene, theme, language, preferences and about buttons. In a narrow window the tabs show icons only, except the current one. The red button on each panel does the same, and on a folded panel it stays at the top of the strip (at the right end for the bottom panel). Each menu title has a coloured icon, and so has every row of the menus and their submenus. The buttons of every toolbar, area header and tab bar draw their icons in colour by kind too (a pressed button follows its own text colour, so the icon reads on the accent). Below it are the **Tools & Library** panel on the left and the editor areas on the right, and at the bottom the status bar.

### Areas and properties

- The right button on the line between two areas splits, joins or swaps them. An area also opens in a window of its own.
- The right button on a property opens its menu. **Backspace** puts back its first value, and **Ctrl + Shift + C** copies its path for scripts.
- **F3** finds a command, **F9** adjusts the last operation and **Shift + R** repeats it.
- The **eyedropper** picks a colour from the screen. Over a render or an image it reads the exact light, not the colour shown.
- **Alt + F5** (**F5** on the desktop) moves the panel or header under the pointer to the opposite side.
- In quad view, the right-click menu of the header offers **Lock Rotation**, **Sync Zoom and Pan** and **Clip to the Other Views**.
- The **File** menu recovers work that was saved automatically, and saves with the next number (Ctrl + Alt + S).

### The Tools & Library panel

It is on the left of every workspace. The red button in its header folds it to a thin strip and back, and typing in the search box at the top keeps only what matches. A click on a section's title folds it, and the panel remembers. Items that cannot be used now (a modifier with no object selected, say) are dimmed.

| Section | What is in it | How to use it |
|---|---|---|
| Tools | The 3D view's Select, Move, Rotate, Scale, Transform, 3D Cursor, Measure and Annotate tools; Duplicate, Delete, Join, Smooth, Flat, Apply, Origin, Parent; cursor snapping; Frame All, Frame Selected; Keyframe; Render | Click |
| Add | Mesh primitives, a NURBS surface, four lights, a camera, an empty, an armature, three curves, text, a metaball, a lattice, a Grease Pencil, a volume, a force field | A click adds at the 3D cursor; dragged into a 3D view, it lands where it is let go (on the surface under the pointer, else on the ground) |
| Modifiers | Every modifier | A click adds it to the active object |
| Materials | The Asset Browser's built-in materials (metal, glass, plastic, matte, light) | A click gives it to the selection; dropped on an object in a 3D view, to that object |
| Assets | Built-in shape assets, this file's assets, My Library | A click adds at the 3D cursor; a drop where it is let go |
| Physics | Rigid body, collision, cloth, soft body, particles, smoke and liquid domains and flows, Dynamic Paint, Bake All Dynamics | Click |

The Asset Browser's cards can be dragged into a 3D view as well.

Every workspace has a panel at the bottom. It starts with the timeline or an editor that suits the work, and folds to a thin strip. The button at the top left of an area changes its editor type. Right-click an area's header for split, join and maximize. Drag the border between two areas to resize them.

| Workspace | For |
|---|---|
| Layout | Arranging the scene |
| Modeling | Editing meshes |
| Sculpting | Shaping with brushes |
| UV | Unwrapping and adjusting UVs |
| Paint | Painting on textures |
| Shading | Materials and shader nodes |
| Animation | Dope sheet and keyframes |
| Rendering | Render results and settings |
| Compositing | Compositor nodes |
| Geo Nodes | Building shapes with nodes |
| Video | The Video Sequencer |
| Tracking | Movie clips and camera solving |
| Assets | The Asset Browser |
| Scripting | Scripts and the console |

## Choosing a control style

**Preferences › Control Style** chooses how the view is turned and how objects are moved. One choice changes all the options that belong to it, and it works at once.

![Choosing the control style](images/en/controls.png)

| | Drag Directly (default) | Blender |
|---|---|---|
| Works like | MyCAD, MySketchBook | Blender with its own settings |
| Turn the view | Left drag on empty space, right or middle drag | Middle drag |
| Move the view | Ctrl + left drag on empty space, Shift + right or middle drag | Shift + middle drag |
| Zoom | Wheel, Ctrl + right or middle drag | Wheel, Ctrl + middle drag |
| Turns round | The selection | The middle of the view |
| The wheel zooms to | The pointer | The middle of the view |
| Move and turn objects | Drag an object to move it, Ctrl + drag to turn it. G, R and S work too | G moves, R turns, S sizes, or the Move, Rotate and Scale tools |
| Left drag | Moves the object or the view | Box select (Shift adds, Ctrl removes) |
| Right button | Drag turns, a press opens the menu | A press opens the menu, Ctrl + drag draws a lasso |

The Blender style also does these.

- **Alt** pressed while the view is being turned holds it to the nearest axis or 45 degree direction.
- **Alt + middle drag** goes to the next axis view on that side, and **Alt + middle click** brings that place to the middle of the view.
- Front, right and top views are orthographic, and turning away from them gives back the perspective.
- With the Move, Rotate or Scale tool, a left drag anywhere in the view changes the selection.

The rest of this guide describes the default, **Drag Directly**. To change single options use the **Mouse and Selection** and **Navigation** pages; pressing a style again puts it back as it was. The speeds of turning, moving and zooming stay when the style changes.

## Moving around in the 3D view

| Action | Input |
|---|---|
| Turn the view | **Drag empty space or the floor with the left button**, drag with the right button, the middle button, Alt + left button, or drag the axis widget at the top right |
| Pan | **Ctrl + drag empty space or the floor with the left button**, Shift + drag with the right or middle button, or drag the hand button |
| Only level or upright | Press Shift after starting to turn or pan |
| Zoom | Wheel, Ctrl + drag with the right or middle button, or drag the magnifier button |
| Touchpad | Pinch with two fingers to zoom, slide two fingers to orbit |
| Front, right, top view | Numpad 1, 3, 7 (with Ctrl: the opposite side) |
| Camera view | Numpad 0 |
| Perspective / orthographic | Numpad 5 |
| Frame all, frame selected | Home, Numpad . |
| Toolbar, sidebar | T, N |
| Operator search | F3 |

While orbiting, panning or moving with G, R or S, the pointer goes on from the other side when it reaches the edge of the 3D view. This works on the desktop only and can be turned off with **Keep going past the edge (desktop)** in Preferences. **Select All** and **Deselect All** change only visible objects; hidden objects keep their selection. When F12 renders and no Image Editor is open, a **Render Result** window opens.

The right button opens the menu when it is pressed without dragging. Clicking the same place again selects what lies behind, and clicking empty space deselects. Every fifth grid line is a heavier one, and zooming redraws the grid with its spacing changed five times over. The grid is always drawn behind the shapes, and looking along an axis it stands across the view. The right column and the side panels fold and unfold with the arrow in their heading. Z opens a round menu of shading modes. The search box at the top of the Properties editor finds settings on the current tab. In Edit Mode, K is the knife: click along the cut and press Enter, and C cuts through to the far side. Shift+Tab turns snapping on and off, and the menu beside it chooses vertex, edge, face or object centre. **Preferences › Mouse and Selection** changes what the mouse does: choose a ready-made style, or set each button with Shift, Ctrl and Alt in the table yourself. The select button, the shape a drag selects with (box, lasso or circle) and the pick distance are there too, with a patch at the side to try them on. The view turns around the selection, or around the middle of the view when nothing is selected. To turn around the middle of the view or what is under the pointer instead, use **Turn Around** on the **Navigation** page. The style and the speeds are there too. On a touchpad, drag the axis widget at the top right, or the hand and magnifier buttons. Clicking an axis looks along it. The buttons on the right of the header choose wireframe, solid, material preview or rendered shading.

## Objects

Click with the left button to select; hold Shift to add to the selection. Drag an object to move it up, down, left and right with the pointer, and hold Shift to move it over the ground at the same height. Seen from above or below it is the other way round: a drag moves it over the ground, and Shift moves it up and down. Hold Ctrl and drag across to turn it upright, or up and down to tip it. It need not be selected first. While dragging, Ctrl goes in steps and Esc cancels. For box select press B and drag, or Shift + drag on empty space (adds). To box select when dragging an object, use **Left Drag on an Object** in **Preferences › Mouse and Selection**. **Handles on the Selection** in the same place keeps arrows and rings on a selected object, to move or turn it along or around one axis only. In Object Mode a drag on empty space turns the view. To have that in Edit and Pose Mode too, or to go back to box select, use **Left Drag on Empty Space** in **Preferences › Mouse and Selection**. When the selection shape is a lasso or a circle, a drag on empty space selects. Shift + right button places the 3D cursor, and new objects appear there.

| Action | Input |
|---|---|
| Move, rotate, scale | G, R, S |
| Limit to an axis | Then X, Y, Z |
| Type a value | Then a number, Enter to confirm |
| Cancel | Esc or right button |
| Add menu | Shift + A |
| Duplicate, delete | Shift + D, X |
| Hide, show | H, Alt + H |
| Join, set parent | Ctrl + J, Ctrl + P |
| Insert keyframe | I |

To turn the object itself, select it and press R, move the mouse and click, or pick the Rotate tool in the toolbar on the left and drag the ring that appears. The Move and Scale tools work the same way.

### More ways to move and select

| Action | Input |
|---|---|
| Free rotation | R, R |
| Bend, shear | Shift + W, Shift + Ctrl + Alt + S |
| To sphere | Shift + Alt + S |
| Slide edges, vertices | G, G and Shift + V |
| Circle select | C |
| Choose among what overlaps | Alt + click |
| Walk, fly | Shift + \` |
| See only the selection | Numpad / |
| Render region | Ctrl + B |

- While drawing a region to select, Shift adds, Ctrl takes away, and both together keep only what overlaps.
- **Ctrl + Alt + Numpad 0** moves the camera to where you are looking.
- Directions to move along are kept under names, and the pivot is the point that turning and scaling go about.

### Instances

The same thing drawn many times without making copies. Change the original and they all change.

- **Collection instance**: make a collection, put objects in it, then choose it under **Add › Collection Instance**. The original collection can stay turned off.
- **On vertices or faces**: parent a child to an object and choose vertices or faces under **Object › Instancing**.
- **Object › Instancing › Make Instances Real** turns each one into an ordinary object.

### Several scenes

The scene button at the right of the toolbar makes a new scene, copies this one, deletes one and switches between them. Scenes share materials and images.

### Outliner and collections

The Outliner shows what is in the scene as a tree. Its header chooses what to see, such as the view layer, all data or unused data.

- Drag to **move** something to another collection, or hold Ctrl to **link** it there as well. An object can be in several collections.
- The buttons at the end of a row switch viewing, selecting and rendering. An **excluded** collection is left out of that view layer.
- **Alt + D** makes a copy that shares its mesh: change one and both change.

### View layers and light linking

- Each **view layer** has its own collections, material, world and samples. After rendering they are put together in the compositor.
- **Light linking** picks what a light reaches and what casts its shadows. It is under Shading in the Object tab.
- Add file formats under **Exporters** in the Collection tab, and the collection's objects can be exported again at any time with the same settings.
- **Shift + number** switches only the collection with that number on or off.
- **Ray Visibility** sets whether an object or a light is seen by camera, reflection, glass and shadow rays, each on its own. An object can then show in a mirror but not in the picture. It applies to path traced renders only.
- Lights also show in mirrors and glossy surfaces. **Max Bounces** limits how often the light of each goes on.
- **Stereo rendering** makes a picture for each eye and saves them as anaglyph, side by side or above each other.

### Volumes

Things with an inside, such as fog, clouds and smoke. Add one from **Add › Volume**, or import an OpenVDB file (.vdb). Numbered files chosen together play as a sequence.

- **Pack** keeps the files inside the project, and **Unpack** saves them as files again.
- **Grids** in the Data tab lists the values in the file, such as density, temperature and velocity. Point grids show as dots or balls.
- **Export .vdb** saves volumes and baked smoke. For particles and liquids, choose VDB as the format when exporting.

### NURBS surfaces

**Add › Surface** has patch, cylinder, sphere and torus. In Edit Mode (Tab) the control points show: click to select, G, R and S to move. Curves work the same. Resolution and order are in the Object Data tab.

### Curves, text and hair curves

Keys in a curve's Edit Mode:

| Action | Input |
|---|---|
| Add a point | Ctrl + right button |
| Extrude | E |
| Handle type | V |
| Close, open | Alt + C |
| Radius, tilt | Alt + S, Ctrl + T |

- The **Pen** and **Draw** tools place points or draw a line by hand.
- **Text** is typed right in the 3D view after Tab. Selected letters can be bold (Ctrl + B), italic, underlined or have a material of their own.
- **Lattices** and **metaballs** have an Edit Mode for their points and elements too; a lattice's size is in the Object Data tab.
- **Hair curves** grow on a surface. Eleven brushes in Sculpt Curves mode add, comb, lengthen and cut them.
- **Attributes** are named values on points, edges, faces or corners. Make them in the Object Data tab; shaders and nodes read them by name.

### Cameras

With a camera selected, the Object Data tab has the panels **Lens**, **Sensor**, **Depth of Field**, **Viewport Display** and **Background Images**. Numpad 0 goes into the camera view, which shows the frame that will be rendered and darkens what is outside it.

| Panel | What it sets |
|---|---|
| Lens | Perspective, orthographic or panoramic; focal length and **shift**, which slides the picture without turning the camera |
| Sensor | The sensor's width and height, and which side of the picture it fits |
| Depth of Field | A focus distance or **Focus on Object**, the f-stop, and the opening's blades, rotation and ratio |
| Viewport Display | Guides for thirds, centre, diagonals and golden ratio, safe areas, and how dark the outside is |
| Background Images | A picture or movie clip behind or in front of the scene. It is not rendered |

The panoramas are equirectangular, one cube map face, mirror ball, three fisheyes and cylindrical. Path-traced renders show them; the 3D view and the real-time engine use an ordinary lens instead.

## Editing meshes

Tab enters Edit Mode. 1, 2 and 3 choose vertex, edge or face selection.

| Tool | Input |
|---|---|
| Extrude | E |
| Inset faces | I |
| Bevel | Ctrl + B |
| Loop cut | Ctrl + R (at the edge nearest the mouse) |
| Make edge/face | F |
| Merge | M |
| Delete | X |
| Select linked | L, Ctrl + L |
| Separate selection | P |
| Rip | V |
| Proportional editing on or off | O (the wheel sets its reach during a transform) |
| Edge crease | Shift + E |
| Unwrap | U |

After a tool with values, such as Inset or Bevel, the **Adjust Last Operation** panel appears at the bottom left of the 3D view. Changing a value recalculates the result on the spot.

The Edge entry of the Mesh menu marks seams, sharp edges and creases. In Edit Mode marked edges show red (seam), cyan (sharp) and pink (crease). A sharp edge breaks smooth shading there; a crease keeps subdivision from rounding that edge. The Normals entry sets custom split normals.

### Unwrapping UVs

Select edges and use Mesh › Edge › Mark Seam to say where to cut, then press U. The mesh splits into islands along the seams, each is flattened keeping its angles as far as it can (LSCM), and they are packed into the square. A closed mesh with no seams is cut by face direction automatically.

**Use Foam** on the Ocean modifier puts foam where the waves fold: white in renders, and readable as the foam attribute. **Use Spray** as well keeps the way the water is squeezed most in the spray attribute (**Invert Spray**: at right angles to it).

**Spectrum** offers Blender's four.

| Spectrum | Sea |
|---|---|
| Phillips | A rough sea. The default |
| Pierson–Moskowitz | A sea fully grown under a long wind |
| JONSWAP | A sea still growing. The shorter the **Fetch** (how far the wind blows, in km), the lower the waves; the higher **Sharpen Peak**, the more one wave length stands out |
| Texel Marsen Arsloe (TMA) | JONSWAP in shallow water. The shallower the **Depth**, the fewer long waves |

Unwrapping is angle based by default, and its options offer Conformal.

The Remesh modifier has Blocks, Smooth and Sharp modes beside Voxel, and these three make quads. The Skin modifier by default makes quads with convex hulls at branches, as Blender does: add Subdivision Surface after it to round it. For one flowing surface, set its method to SMOOTH.

The UV menu of the UV Editor has tools for selected points. **Pin** keeps a point where it is through a new unwrap (shown in red), **Weld** brings selected points to one place, **Stitch** moves another island that shares the vertices up against them, **Align** lines them up, and **Minimize Stretch** evens out spacing to the lengths on the model.

The **UV Editor** selects with A, B, C and L and moves with G, R and S like the 3D view. V rips, Alt + V stitches and P pins. 1 to 4 choose points, edges, faces or islands. Ctrl + P packs the islands into the square again, and the layout is saved as SVG or PNG. A mesh can have several **UV maps**; the Data tab chooses the one to render.

### More mesh tools

- The number of cuts in **Subdivide** is for each edge: a plane cut 3 times has 25 vertices.
- The **Select** menu picks by shape: loops, shortest paths, similar parts, inner faces. Faces hidden with H are left out of editing.
- **Poly Build** adds faces by clicking empty space and edges.
- **Symmetrize** makes one half like the other, and **Knife Project** cuts along another object's shape.

## Modifiers

Add them in the Modifiers tab of the Properties editor. They run in order without changing the original mesh, and Apply bakes one into it. They include Subdivision Surface, Mirror, Array, Solidify, Bevel, Decimate, Boolean, Screw, Weld, Wireframe, Displace, Wave, Smooth, Simple Deform, Cast, Shrinkwrap, Lattice, Armature, Geometry Nodes, Remesh, Multiresolution, Skin, Ocean, Surface Deform, Mesh Deform, Laplacian Smooth, Data Transfer, Weighted Normal and the conversions between volume and mesh. Skin grows a surface around edges, and Ocean makes a sea surface that moves with the frame. Multiresolution gains levels from the Subdivide button on its panel; the levels to sculpt, show and render are set apart, and work on any level carries over to those above and below.

### Texture blocks

The Texture tab of the Properties editor makes and previews eleven textures, among them clouds, wood, marble, Voronoi and image. The Displace, Warp, Wave, Volume Displace and vertex weight modifiers, force fields, particles and brushes choose from them. One used in several places lists them all under **Used By**, and they change with it.

## Sculpt and paint

Choose Sculpt, Vertex Paint, Weight Paint or Texture Paint from the mode list in the header. Drag in the 3D view to apply a brush; hold Ctrl for the opposite effect. The bracket keys or Ctrl + wheel change the brush size. Brush settings are in the N sidebar.

In Sculpt, turning on **Dynamic Topology** in the sidebar divides or merges only the mesh under the brush, to the detail size. The detail is a constant size, relative to the screen or relative to the brush. **Voxel Remesh** rebuilds the whole mesh with even faces, and **Quad Remesh** lays quads along the flow of the shape.

| Brush control | Input |
|---|---|
| Size, strength | F, Shift + F |
| Opposite, smooth | Drag with Ctrl or Shift held |
| Stroke method | E |
| Swap colours, pick a colour | X, Shift + X |
| Box mask, clear the mask | B, Alt + M |

- There are 30 kinds of sculpt brush. Masked parts do not move.
- **Face sets** are groups of faces shown in colours. Keep only one in view, or take it out as a mesh.
- **Filters** smooth or inflate the whole mesh at once.
- Brushes are saved under a name, and **palettes** can take their colours from a picture.

### Texture paint

Go to the Paint workspace and press **Add Paint Texture** in the sidebar: it makes an image and connects it to the material. If the UVs are missing or faces overlap, it unwraps first. Drag on the model to paint; the picture shows in the Image Editor on the left too. The brush button in the Image Editor's header lets you paint on the picture directly.

| Tool | What it does |
|---|---|
| Draw, Soften, Smear | Lays colour, blurs it, and drags it along |
| Clone | Ctrl-click in the 3D view, or Alt-click in the Image Editor, where to copy from; then paint |
| Select, Lasso | In the Image Editor: paint stays inside the area. A plain click clears it |
| **Stencil** | Lays another picture under the brush and paints its colours, or through its light parts. Size and angle are yours |
| **Paint Layers** | Splits the picture into layers with their order, opacity and blending; **Flatten** makes them one |

They are in the N sidebar of the 3D view, and behind the layers button in the Image Editor's header.

### Image Editor

- The **Image** menu makes, opens, saves and packs images. It also flips, rotates, inverts and resizes them.
- Files numbered like 1001 and 1002 open as **UDIM tiles**, and files with frame numbers as a **sequence**.
- **Render slots** keep several renders; J switches between them to compare. Their pictures are gone when the program closes.
- Drag with Ctrl + B to set a **render region** and render only that.
- Click the picture to read a pixel. **Scopes** and **Curves** are in the sidebar.
- Pictures and sequences can be brought into the 3D view as **planes**.

## Materials and nodes

Make a material in the Material tab of the Properties editor; Use Nodes lets you edit it in the Node Editor. Drag from socket to socket to link, and drag a link off an input to remove it. Add nodes with Shift + A or the right button, and delete them with X.

The Node Editor's header chooses the shader, world, geometry or compositor tree.

![The Shading workspace](images/en/shading.png)

### Working with nodes

- Drop a node on a link and it goes in between; the nodes after it make room.
- The Node menu cuts and mutes links, and puts the chosen nodes in a **frame** or a **group**. A group's sockets and panels are put in order in the sidebar.
- In geometry nodes a round socket takes one value, a diamond a field (a value for each element), and a diamond with a dot either.
- Nodes can be copied into another tree, and the search jumps to a node by name.
- Link a node to a **viewer** to see a result on the way.

### Displacement and volumes

The Material Output node has **Volume** and **Displacement** inputs beside Surface. A Displacement node wired in really moves the mesh at render time, and the relief shows in the shading too. A material's `displacementMethod` of TRUE keeps only the movement, BUMP only the shading. It does not show in the 3D view, and a dense mesh shows it best.

Principled Volume, Volume Scatter and Volume Absorption on the Volume input fill the mesh with that medium. A texture can drive the density, and with no Surface wired the mesh itself does not show. Colour and density can differ from place to place.

### Repeat and simulation zones

Nodes wired between **Repeat Input** and **Repeat Output** in a geometry tree run that many times, each round from the last. Between **Simulation Input** and **Simulation Output** each frame continues from the one before, and the start frame goes back to the incoming geometry. Changing the tree starts over. A zone carries any number of items: geometry, numbers, vectors, colours and more.

The **For Each Element** zone does the same to every point, face or instance on its own, and a **Closure** zone hands a set of nodes on like a value, to be run elsewhere. Simulations and Bake nodes are baked into the project or to files from the modifier's panel.

Geometry nodes work on meshes, curves, points, instances, volumes and Grease Pencil. The inputs of a tree are settings of its modifier, and an attribute's name can stand in place of a value. A node group set as a **tool** is run from the menu of the 3D view.

**Gizmo** nodes put handles to drag in the 3D view: an arrow, a ring, or move, rotate and scale. Gizmos that lead to the active modifier's inputs are shown at once; **Pin in 3D View** shows those of any other node. While dragging, Ctrl moves in steps, Shift moves finely, and Esc or the right button cancels.

A **viewer** inside a repeat or for-each zone shows the values of the round set as **Inspection Index**.

### Node groups

Shift-click to pick several nodes and press Ctrl + G to make a group. Links crossing its edge become its sockets. Select the group and press Tab to go in, and Tab again to come out; other nodes using the same group change too. Alt + G ungroups. Groups you made are under **Add › Node Groups**.

### OSL scripts

In a shader tree, **Add › Texture › Script (OSL)** is a node you write code in. Parameters become sockets. It has the whole language: structs, arrays, functions, closures, derivatives (Dx, Dy), noise (Perlin, cell, simplex, Gabor), splines, matrices, colour spaces, strings, textures, attributes and trace. A mistake in the code is shown in the node with its line number. Path Tracing (CPU) works it out at every point.

```
shader Rings(float Scale = 7, color A = color(1, 0.8, 0.2), output color Color = 0)
{
    Color = A * fract(length(P) * Scale);
}
```

### Object constraints

**Add Constraint** in the Constraints tab is split into four groups as in Blender, and holds all 26 of Blender's object constraints.

| Group | Constraints |
|---|---|
| Motion Tracking | Camera Solver, Follow Track, Object Solver |
| Transform | Copy Location, Rotation, Scale and Transforms, Limit Distance, Location, Rotation and Scale, Maintain Volume, Transformation, Transform Cache |
| Tracking | Clamp To, Damped Track, Locked Track, Stretch To, Track To |
| Relationship | Action, Armature, Child Of, Floor, Follow Path, Pivot, Shrinkwrap |

- **Shrinkwrap** moves onto the target mesh's surface (the nearest face, a vertex, or along one axis), and with a distance stops that far from it. The target is taken as its modifiers leave it.
- **Transformation** takes where the target's location, rotation or scale lies in a range and moves the owner the same share of its own range: added to its location or rotation, or as its scale.
- **Armature** follows one or two bones the way a skinned vertex does, by their weights.
- **Camera Solver** and **Object Solver** use the camera motion solved in the Movie Clip Editor. Camera Solver moves a camera that way; Object Solver turns the same motion into an object moving in front of a camera that stays put.
- **Follow Track** goes where a track is seen: on the camera's line of sight at a depth, or at the solved 3D point with **Use 3D**. With a depth object it goes onto that object's surface.
- **Transform Cache** opens an Alembic (.abc) file with **Open Cache File...** and follows the chosen path's transform frame by frame. The path named like the object is chosen first.

Shrinkwrap, Transformation, Armature and Transform Cache were checked against Blender 4.5 for the same places, frame by frame.

### Bone constraints

In an armature's Data tab, each bone has **Add Bone Constraint**: Copy Location, Rotation, Scale and Transforms, Limit Rotation, Location and Scale, Damped Track, Locked Track, Stretch To, Transformation, Spline IK, Armature and Action. The target is another object, or a bone of that armature when you name one. They apply to the result and leave the stored pose alone, and a child bone follows what happened to its parent. **Use Roll** turns a bone's frame about its own length.

An **Action** constraint picks a frame of a stored action from where one of the target's location, rotation or scale axes lies between its minimum and maximum, and puts that frame's pose together with the bone's own. The ways of putting them together (before, after, split, replace) are Blender's, and a rotation range is in degrees. Object constraints have the same Action.

### Rigs and poses

With an armature selected, Tab goes to Edit Mode and Ctrl + Tab to Pose Mode.

| Edit Mode | Input | Pose Mode | Input |
|---|---|---|---|
| Extrude, forked | E, Shift + E | Clear location, rotation, scale | Alt + G, R, S |
| Fill, split | F, Y | Copy, paste a pose | Ctrl + C, Ctrl + V |
| Set parent | Ctrl + P | Paste flipped | Ctrl + Shift + V |
| Calculate roll | Shift + N | Breakdowner | Shift + E |

- **Bone collections** group bones to show or hide them. M moves to one, Shift + M adds to one. Each bone can have its colour and shape.
- One bone can have several IK constraints (**Add Another IK**). With **Auto IK** in the Data tab, moving the last bone pulls the connected ones along.
- **Relative Mirror** moves the bone on the other side along while keeping how far it already was from the mirrored pose.
- New bones turn by quaternions. The rotation mode can be changed for each bone, and bones of older files keep theirs.
- **Bendy bones** curve smoothly once they have segments, and **envelopes** move a mesh by distance, without weights.
- The **pose library** keeps poses with pictures in the Asset Browser. A click applies one, a drag blends it with the current pose, and it can be used flipped.

### Grease Pencil

Add a Grease Pencil from the Add menu and drag in the 3D view in Draw mode to make lines. The Data tab sets a layer's colour, thickness, opacity and fill. Lines and fills appear in the 3D view and in renders, and lighting does not change them. **Hold Drawings per Frame** shows only the drawing last made at or before each frame. Set the tool to ERASE to rub out where you drag; the Strokes panel smooths, simplifies, subdivides and converts to a mesh.

With the tool set to **Fill**, a click inside an outline fills it with colour; raise **Close Gaps** when the lines do not meet. **Vertex Paint** gives points colours, **Weight Paint** gives them weights, and a modifier with a group chosen works by those weights.

With the tool set to **Sculpt**, dragging reshapes the strokes under the brush: smooth, thickness, strength, grab, push, twist, pinch and randomize, with thickness and strength held per point. The **Interpolate** panel makes a new drawing between the ones before and after the current frame, stroke by stroke in drawing order, and **Interpolate Sequence** fills every frame between them. **Grease Pencil Modifiers** are thickness, offset, noise, smooth, simplify, subdivide, array, mirror, build, tint, opacity, length, dot dash, multiple strokes, time offset, hue/saturation, envelope and outline, and those that follow another object: armature, lattice, hook and shrinkwrap; they change what is shown and leave the strokes alone. **Line Art from Camera** draws the silhouettes, creases and borders of the meshes the camera sees as strokes on a layer of their own; press it again to draw them anew.

#### Editing drawings and layers

The mode list offers drawing strokes, editing, sculpting, vertex paint and weight paint. Menus and brushes change with the mode.

| To do | How |
|---|---|
| Brush size and strength | Press **F** or **Shift + F** and move the pointer |
| Choose points, strokes or segments | **1**, **2**, **3** in Edit Mode |
| Select similar | **Shift + G** |
| Extrude, duplicate | **E**, **Shift + D** |
| Move to another layer, separate | **M**, **P** |
| Add a blank frame | **Shift + I** |
| Write a note in the 3D view | Hold **D** and drag |

- The toolbar has **shapes**: line, box, circle, arc, curve and more.
- In the Data tab, layers go into **groups**, can be locked, and can be **masked** by other layers.
- **Ghosts of Other Frames** shows the drawings of other frames faintly. They are not in renders.
- With **Multiframe Editing** on, the keyframes chosen with Shift + click in the Data tab are edited together.
- The **Effects** tab layers effects on a drawing: blur, glow, shadow, rim, pixelate, wave and more.
- Select an image empty and run **Trace Image to Grease Pencil** to turn the outlines of the picture into strokes.


## Animation

In the Dope Sheet and Graph Editor, dragging in empty space selects keys with a box, and selected keys move together. A selects all, Alt+A none, X deletes the selection, Shift+D duplicates. Channels are in groups such as Object Transforms or a bone's name, and clicking a group's name folds it. In the Graph Editor a selected key shows handles to drag, and V changes their type (Auto, Vector, Aligned, Free). Clicking a channel on the left brings its extrapolation and F-curve modifiers (Cycles, Noise, Generator, Built-In Function, Stepped, Limits) to the panel on the right. The **Drivers** button in the Graph Editor's header switches to editing drivers. A driver's expression may use only numbers, variables and maths functions. In the NLA, clicking a strip sets its start, scale, repeat, reversal, blend in and out and hold, and it can be split or get a transition to the next strip. On an armature, **Add IK** on a bone gives it live inverse kinematics with a target and a pole, and **Calculate Bone Path** shows where the tip of the bone goes.

Set a frame and press I to key location, rotation and scale. In pose mode I keys every bone of the armature, and **Key Pose** in the Data tab keys one bone. Space plays; the left and right arrows step one frame. Dragging the timeline's ruler changes the frame. The Dope Sheet moves keys in time and the Graph Editor changes their values. The right-button menu chooses the interpolation.

The **Action** menu in the Dope Sheet's and NLA's headers saves the current keys as a named action, and assigns a saved action, adds it as an NLA strip or deletes it. Actions are saved in the file, and bones are found by name. In the Dope Sheet an armature's bone keys show under the object in a **Pose** group, by bone name.

**Object › Animation › Calculate Motion Path** draws the way an object goes. **Onion Skin** shows it faintly before and after the current frame.

### Refining keys, and keying sets

- The **Graph Editor**'s Key menu has breakdown, blends, smoothing, decimate, clean, bake, mirror and snap. **Sound to Samples** turns loudness into keys.
- A **keying set** is a group of properties keyed together. In the 3D view **K** chooses a set and **Shift + K** keys the active one. Make your own in the Scene tab.
- With the pointer over a property, **I** keys it and **Ctrl + D** adds a driver.
- In the **NLA**, Tab edits the action inside a strip, and several strips can be put in a meta strip. A speaker's sound is laid out as a strip too.
- New curves run smoothly. Turn this off in **Preferences › System › New Animation Curves**.
- Choose some of an action's **slots** to move them to an action of their own.
- A **speaker** is heard from the camera: louder when near, and from its side. When it moves, its pitch changes too (Doppler). Distance model, speed of sound and Doppler strength are in **Scene › Audio**.
- **File › Import › BVH** reads motion capture as an armature. It can be exported as well.

## Physics

Turn on Rigid Body, Cloth, Soft Body or Collision in the Physics tab of the Properties editor, then press **Bake All Dynamics** to store the results per frame. Particles are added in the Particles tab.

Rigid bodies really turn and tip over when they hit something. The shape is a box, sphere, capsule, cylinder, cone, convex hull or mesh. Only a body that does not move uses a mesh as its surface; a moving one is treated as its convex hull. **Animated** makes a body follow its keyframes and push aside what it touches.

Select two rigid bodies and press **Rigid Body Tools › Connect Selected**: an empty holding a joint appears between them. There are fixed, point, hinge, slider, piston, generic, spring and motor joints, with limits and breaking. **Bake to Keyframes** turns a simulation into keys you can edit.

Cloth, soft bodies and particles hit the real shape of collision objects. **Self Collision** keeps a cloth off itself, and a coarse cloth folding over does not pass through its own faces.

| Setting | What it does |
|---|---|
| Cloth **Pressure** | The air inside a closed cloth: each unit holds 10% more air than at rest. Negative values shrink it |
| Cloth **Sewing** | Lines that belong to no face (loose edges) become threads that pull their ends together. **Sewing Force** is how much they close at a time |
| Soft body **Aero** | The air resisting the faces. A plate falling flat drops slowly, one falling edge-on drops fast |
| Soft body **Self Collision** | Vertices that are not joined stay **Ball Size** apart |

**Force fields** (**Add › Force Field**) are wind, force, vortex, drag, magnetic, harmonic, turbulence, charge, Lennard-Jones and curve guide. Rigid bodies, cloth, soft bodies, baked particles and smoke all feel them. **Charge** is multiplied by the charge in the particle settings, so like charges push apart; **Lennard-Jones** pushes inside its size and pulls just beyond it. **Curve Guide** pushes along a curve (its own or the one chosen) and pulls things back onto it once they are further than **Min Distance**. Particles feel force fields and collisions only once baked; until then they fly in a plain arc. Each particle system's **Field Weights** set how much it feels, and a texture or a fluid's flow can be a field too.

**Render As** in the particle settings puts one object, or a whole collection, where the particles are. **Random Size** varies their size, and **Rotation** has the axis they **look along** (normal, velocity or an axis), a random turn and a phase. With **Turn While Flying** they spin as they go. Children show each particle as several.

| Particle physics | How they move |
|---|---|
| Newton | Fly on as they were thrown |
| Keyed | Pass the chosen objects in turn. No bake is needed |
| Boids | Keep apart, fly alike, stay together and follow a goal |
| Fluid | Push each other apart and settle like water |

With **Rules and States**, boids follow rules in order, such as a goal, things to avoid, keeping apart and fighting, and change from state to state by time or distance. They fly, walk and climb walls, and lean into turns by their **Banking**. **Relations** makes other systems friends or enemies.

**Hair Dynamics** lets hair swing with movement and gravity. Boids, fluid and swinging hair move only once baked.

**Particle Edit** mode picks hair by strand, point or tip (1, 2, 3). What is picked is moved with G, R and S, subdivided, made one length, cut by another object's shape, or hidden. **Object › Particle Systems** copies systems to other objects or duplicates them.

Each simulation can have several **caches** to choose from. A fluid's data, noise, mesh and particles are baked one by one, and a bake can be **paused** and taken up again. Cloth, fluid and hair settings are kept as presets.

Smoke and liquid flows fill their mesh's real shape, and collision objects are walls they go around. Liquid has viscosity and **Surface Tension**. Surface tension pulls the surface round, and a high value makes the bake slower. **Foam, Spray and Bubbles** makes small particles where the surface moves fast: in the air they fall, on the surface they ride the waves, under it they rise. They are drawn with the second material slot, so add a white one with **Add Foam Material**. 

![A smoke simulation](images/en/smoke.png)

| Simulation | How to make one |
|---|---|
| Smoke and fire | **Smoke Domain** on a big box, **Smoke Flow** on a small object in it. The flow's type is smoke, fire or both. Force fields push the smoke as a wind does |
| Liquid | **Liquid Domain** on a big box, **Liquid Flow** where the water starts. An INFLOW keeps pouring. A mesh with **Collision** is an obstacle |
| Dynamic Paint | **Paint Canvas** on a floor, **Paint Brush** on what moves. Set fade, spread and dent. Set the surface to **Waves** and ripples spread from where a brush presses; set it to **Weight** and the wetness goes into a vertex group (**Output Group**) for modifiers such as Mask. A paint surface's **Save Image Sequence** saves a picture over the UVs for every frame (paintmap0001.png, wetmap0001.png…) |

Bakes are not saved in the file: after opening one, press **Bake All Simulations** again. Domains and flows show as lines in the view and not in the render.

## Rendering

F12 renders. There are three engines.

| Engine | What it does |
|---|---|
| Path Tracing (CPU) | Global illumination, glass, metal, depth of field. More samples are cleaner and slower |
| Path Tracing (GPU) | The same idea, faster, on the graphics card. Node materials, volumes, every pass and motion blur come out as on the CPU. The first render takes a few seconds to get ready |
| Real-time (GPU) | A fast raster render with soft shadows, ambient occlusion, screen space reflections and light probes |

The result appears in the Image Editor; the Render menu saves it as a PNG. For an animation, **Animation File** in the Output tab chooses PNG frames, MP4 or AVI. MP4 is saved as H.264; where there is no encoder the file is saved as AVI with JPEG pictures instead, and the program says so. A rendered 3D animation has no sound; a film exported from the Video Sequencer has. The Output tab sets the resolution and frame range.

**Volumes** come from **Add › Volume**: fog, clouds and light shafts, seen properly in the path tracing engines. Volumes throw shadows on floors and objects.
### Freestyle lines

**Freestyle** in the Render tab draws lines over the render. **Add Line Set** lays several sets over each other, and each has its own choice of lines and its own look.

| What to set | How to choose |
|---|---|
| Which lines | Edge types (silhouettes, creases, borders and so on), visible and hidden lines, face marks, collections, the border of the picture |
| Chaining and splitting | Lines are joined into one, or split by angle, length or pattern, and left out by length |
| Look | **Add Modifier** for colour, transparency, thickness and geometry. They change with the distance from the camera, the material, the place along the line and more |

Edges and faces marked for Freestyle while editing a mesh can be drawn alone. A line style can also be a node tree or a Python style module, and the lines can be a pass of their own or an SVG file. A panoramic camera has no lines.

### Motion blur

With **Motion Blur** on in the Render tab, what moves while the shutter is open is blurred: objects, meshes that change shape, particles, the camera and volumes with a velocity grid. Lights count as standing still.

- **Shutter** is how long it stays open, in frames, and **Position** whether it opens at the start, centre or end of the frame.
- **Shutter Curve** is how it opens and closes, and **Rolling Shutter** the slant of a camera that takes the picture row by row from the top.
- The Object tab turns it off for one object, or gives an object that spins fast more **Steps**.

### Denoising

**Denoise** in the Render tab lets a neural network clear the noise of a render with few samples. It runs on this computer without the internet, and looks at albedo and normals along with the colour, which keeps patterns and edges. The rendered view and the compositor's Denoise node use it too.

### Light probes

**Add › Light Probe** gives the real-time engine reflections and indirect light. A sphere probe holds the reflections around it, a plane probe those of a mirror or water, and a volume probe the indirect light of a room. A volume probe holds light only after **Bake Light** in its Data tab.

### Render passes

Path tracing gathers Blender's passes on every render. The passes switched on in the View Layer tab appear as outputs of the compositor's **Render Layers** node.

| Group | Passes |
|---|---|
| Data | Depth, mist, normal, position, UV, albedo, emission, object index, material index, vector (motion), shadow catcher, shader AOV |
| Light | Diffuse, glossy and transmission, each direct, indirect and colour. Volume direct and indirect, emission, environment, ambient occlusion |
| Cryptomatte | Object, material, asset (the topmost parent) |

- The light passes are light with the colour divided out, as in Blender. Diffuse colour × (diffuse direct + indirect) and the like, all added up, give the rendered image.
- **Mist** follows the World tab's **Mist Pass** (start, depth, falloff), and **Ambient Occlusion** is how much is hidden within the World tab's distance. These two use random numbers of their own, so switching them on does not change the render.
- **Object Index** is the Object tab's **Pass Index**.

**Light groups** are made in the View Layer tab (+, **Add Used**, **Remove Unused**). Lights and glowing meshes choose theirs under **Shading** in the Object tab, the world in the World tab. Each group adds a **Combined_group name** output to the Render Layers node; when every light is in a group, the groups add up to the rendered image.

The **Cryptomatte** node takes names (several, by commas) and makes a matte that keeps only those objects, materials or assets. Where things share a pixel, as on edges, it keeps that share of it. The **Pick** output shows each one in a colour of its own. Ids follow the Cryptomatte specification (MurmurHash3).

- **Vector** is how far each pixel came since the last frame and goes by the next. Wired to the compositor's Vector Blur node it blurs what moves.
- An object with **Shadow Catcher** on in the Object tab is not seen; only the shadow it takes stays. With a transparent film this gives the shadow alone.
- **Shader AOV** is a value that materials give out by name. Make the name in the View Layer tab and choose it on an AOV Output node in the material.

Both path tracers give every pass; the real-time engine gives the image only. A scene the graphics card cannot do is rendered by the CPU, and the Info log says why.

### Compositor

Choose the compositor in the Node Editor's header to change the rendered image with nodes. **Shift+A** adds a node, and its settings are in the node itself.

| Group | What it does |
|---|---|
| Input | Render layers, image, movie clip, mask, texture, time, image coordinates |
| Colour | Colour correction, curves, tone map, 19 blends, colour space conversion, separating and combining channels |
| Filter and blur | Glare, defocus, vector blur, denoise, anti-aliasing, Kuwahara |
| Keying and masks | Chroma, colour and luminance keys, box and ellipse masks, Cryptomatte |
| Transform | Move, rotate, scale, crop, corner pin, stabilise |

- The **Render Layers** node can also name another scene or view layer. The scene it names is rendered along with this one.
- The **Image** node chooses the layer and view of an OpenEXR file and gives an output for each pass. **Cryptomatte** reads mattes and names from an image file too.
- The **File Output** node saves one file for each input, or many layers in one OpenEXR file. On the desktop, choose its folder first; on the web the files are downloaded.
- With the device set to GPU, colour, keying, blur and transform nodes run on the graphics card. The rest run on the CPU.

### Baking

The Bake panel of the Render tab writes the active object's surface into a new image through its UVs: colour, emission, roughness, normals, position, UVs, AO or combined. Without UVs, unwrap first. **Bake from Multiresolution** bakes the sculpted detail of the top level into the base mesh's UVs as a displacement or normal map.

## Scripting

In the Scripting workspace's Text Editor, Ctrl + Enter runs the script. A name ending in `.py` runs as Python, `.js` as JavaScript. The console chooses its language in its header.

Scripts, the Python console and the add-ons you install run on **CPython 3.14** (Pyodide, CPython compiled to WebAssembly). With the setting *Automatic* in **Preferences › Python**, CPython is downloaded (about 13 MB) the first time you run Python and starts by itself after that; in a browser it comes from Pyodide's CDN. It has the whole standard library, and packages with C extensions such as `numpy` and `scipy` are loaded the first time a script imports them. Other packages are installed with pip on the same page (type a name and press **Install**); they are installed again each time CPython starts. **Download and Install Again** on that page installs CPython afresh.

`bpy` is the same for CPython and for the interpreter built into the program, which runs Python when CPython is not there (or when you choose *Built-in interpreter only*): operators with properties, `poll`, `invoke` and `report`, panels, menus, node trees, objects, meshes and `bmesh`, curves, materials, modifiers, constraints, animation, `bpy.app.handlers` and `bpy.app.timers`, `bpy.path`, and the types of `bpy.types` for `isinstance`. The built-in interpreter has classes, comprehensions, exceptions, f-strings, generators, `math`, `random` and `mathutils`, but no C extensions or pip.

```
import bpy
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1))
bpy.context.active_object.scale[2] = 3
print(len(bpy.data.objects))
```

Every operator in the menus can be called through `bpy.ops`.

![The Scripting workspace](images/en/scripting.png)

### Text Editor, console and spreadsheet

- The Text Editor colours by language and completes words. Ctrl + / comments and Ctrl + D duplicates a line. When another program changes a file, it asks whether to read it again.
- In the console the up and down arrows bring back earlier commands, and blocks of several lines work too.
- Lines of the Info log can be copied as a script or run again.
- The Spreadsheet lists the values of points, edges and faces, and can keep only the rows that fit a condition.

### Add-ons

**Edit › Add-ons › Manage Add-ons** turns them on and off. Gears, Scatter Copies and Mesh Statistics come with the program, and you can install a `.py` or `.js` file. What an add-on adds appears under **Edit › Add-ons** and in F3, its panels in the 3D view's N sidebar, and its menu entries in menus such as Add. An add-on is a program: install only what you trust.

### Working with an AI

Choose an AI in **Preferences › AI** and it connects at once. When something is missing, a window asks for it: a key, an address, signing in or installing.

| AI | What it needs |
|---|---|
| Ollama | Ollama on this computer, with one model. No account, and nothing leaves the computer |
| Claude, OpenAI, Gemini | An API key of the service |
| Claude Code, Cursor | The program installed and signed in on this computer. Desktop program only |
| Other server | The address of a server with the /v1 chat API |

Once connected, write in the **AI Assistant** what to make: the AI writes a script and runs it in the scene, and one undo takes back one run. **Preferences › AI** sets the model, connecting at startup, whether scripts run at once, and whether the list of objects or a picture of the 3D view goes along. Keys are kept in the credential store of your system; in a browser they last until the tab is closed. With an AI that is a service, your question and what you chose to send go to that service.

## Asset Browser

In the Assets workspace, materials and shapes are chosen by their pictures. A double-click puts a material on the selection and a shape at the 3D cursor. Dragged into a 3D view, a shape lands where it is let go and a material goes on the object under it. The header's buttons mark the active object as an asset of this file, or save it to My Library, which stays across files.

- The **catalogs** in the list at the left nest like folders. Assets and catalogs are moved by dragging.
- Each asset can have **tags**, a description, an author and a licence. The search looks at names and tags.
- An asset or a row of the Outliner dropped on a node editor becomes the node for it, such as an image node for an image.
- When the same asset is brought in twice, choose whether to copy it again or share the one already there.
- In the sculpt, paint and pose modes, turn on the **Asset Shelf** in the **View** menu to pick brushes and poses directly.

![The Asset Browser](images/en/assets.png)

## Video Sequencer

In the Video workspace, strips on a timeline make a film.

![The Video Sequencer](images/en/sequencer.png)

| Action | Input |
|---|---|
| Add a strip | Add in the header, the right button, or Shift + A |
| Move | Drag a strip (it goes up a channel rather than overlap) |
| Cut | K at the playhead |
| Delete | X |
| Transition | Select an overlapping strip, then Cross, Gamma Cross or Wipe |
| Select several | Shift + click |
| Group into a meta strip, take apart | Ctrl + G, Ctrl + Alt + G |
| Open a meta strip, leave it | Tab or double-click |
| Switch the channel of a multicam strip | Select it, then 1 to 9 at the playhead |
| Change frame | Drag on the ruler |
| Zoom | Wheel |
| Slip the contents | S |
| Change the speed | Ctrl + R shows speed keys, R sets the speed |
| Close or insert a gap | Backspace, Shift + = |

Strips are colour, text, image, scene, movie clip, sound or adjustment layer. The panel on the right sets place, rotation, crop, speed, fades and blending, and stacks colour and blur modifiers; those of an adjustment layer work on everything below it. A sound strip shows its shape and is heard while playing. **Export Video** makes an MP4 or AVI at the Output tab's resolution, with the sound in it.

A text strip has a font, bold, italic, shadow, outline and box, and is written right in the preview. A mask limits a strip modifier to part of the picture. Large videos are edited lightly through **proxies** (small copies), and the histogram, waveform and vectorscope show the colours. Sound has an equalizer and a left-right position, and is saved on its own as WAV, FLAC, Ogg, MP3, AAC and more. Subtitles are exported from text strips.

## Motion tracking

The Tracking workspace follows what moves in filmed footage. The sample `camera-solve` has a run of pictures.

![The Movie Clip Editor](images/en/clip.png)

The **Open** menu takes a video or an image sequence.

1. Click a clear point in the picture to place a marker. **Detect Features** places many at once.
2. **Track ▶** follows it through later frames. It stops where it loses the point.
3. **Stabilize** moves the picture so that the tracks stay still. It can hold rotation and scale too.
4. With eight or more tracks, **Solve Camera** finds the 3D points and how the camera moved. Choose perspective, tripod or far camera; it can find the focal length and lens distortion as well. The solve error is in pixels. With only four to seven tracks it assumes a far (orthographic) camera, so strong perspective raises the error.
5. **Scene Orientation** sets three tracks as the floor, and the origin, the axes and the scale.
6. **Set Up Tracking Scene** makes a scene with the camera, the footage behind it and a floor.

Four tracks make a **plane track**, which can carry a picture. **Masks** are drawn over the picture with curves; they change shape from frame to frame or follow a track, and the compositor and the video sequencer use them. **Graph** and **Dopesheet** show the tracks' speed and where they run without a gap.

- Pick several tracks with **B** (box), **C** (circle) or **Ctrl + Alt + drag** (lasso), then copy, average or clean them. G, S and R move, size and turn markers.
- **Tracking Objects** follow and solve the camera and moving things separately in one clip.
- In the tracking settings, **Prepass** looks over the whole search area first, **Normalize** evens out light, and a frame limit stops the tracking. **Draw Area** compares only a part of the pattern, or finds features only inside or outside the area.
- In **Stabilize**, each track counts by its own weight.
- When the files of a clip are missing, choose them with **Clip › Find Files**. Tracks and solves stay.
- For large footage, the **Proxy** panel makes small copies that are lighter to work with.
- A mask's points, handles and feather are dragged; **Ctrl + Shift + click** adds a feather point. The feather edge is even or smooth, and a layer can be left out of the picture.

The solved camera motion is kept with the clip, so other cameras and objects can use it through the **Camera Solver**, **Object Solver** and **Follow Track** constraints.

## Files

glTF (.glb, .gltf) carries a whole scene: hierarchy, materials with base colour textures, skins and armatures, animation, shape keys, cameras and lights. A glTF compressed with Draco or keeping its data in separate files cannot be read, and the message says so. PLY reads both binary and text, and writes binary. FBX, Collada, USD and Alembic also travel as whole scenes, with as much hierarchy, materials, cameras, lights and animation as each format holds.

Projects are saved as `.my3d` files. Import and export are in the File menu. You can also drop a file on the window to import it.

| Format | Import | Export | Notes |
|---|---|---|---|
| OBJ | Yes | Yes | Faces, UVs, lines |
| STL | Yes | Yes | Vertices are welded on import |
| PLY | Yes | Yes | ASCII and binary, with vertex colours |
| glTF (.glb, .gltf) | Yes | Yes | A whole scene: see above |
| Blender (.blend) | Yes | No | Blender 2.48 to 5.x, compressed or not. Every kind of object (meshes, curves, surfaces, text, metaballs, lattices, armatures, lights, cameras, light probes, hair curves, point clouds, volumes, speakers, grease pencil, empties) with parents and collections; whole node trees of materials, the world, lights, the compositor and geometry nodes; modifiers, constraints, rigs and animation, physics and pictures held in the file. An import says what little it left out |
| FBX | Yes | Yes | Reads binary and ASCII, writes binary 7.4. Hierarchy, materials with embedded textures, skins, shape keys and their animation, cameras, lights, animation. Bones keep Inherit Scale when it is Full, Aligned or None |
| USD (.usda, .usdc, .usdz) | Yes | Yes | Hierarchy, transforms over time, meshes and UVs, materials per face, UsdPreviewSurface materials (with a base colour picture inside a .usdz), cameras, lights, skeletons (UsdSkel) with skinned meshes, shape keys (blend shapes) with their values animated, meshes that change shape (points per frame). References, payloads, inherits and the chosen variants are composed, other layers found inside a .usdz. Variants in binary files and layers outside a .usdz are not read |
| Alembic (.abc) | Yes | Yes | The Ogawa layout, as a scene. Hierarchy with transforms on every frame, meshes and UVs (read as a point cache when they change shape), cameras, curves (linear, Bézier, B-spline and NURBS read; written as lines). Alembic holds no lights or materials |
| Collada (.dae) | Yes | Yes | Hierarchy, meshes and UVs, diffuse materials, cameras, lights, armatures with skins, animation. Pictures are named by file only |
| SVG | Yes | No | The same result as Blender's importer: paths (arcs included), rectangles (rounded), circles, ellipses, lines, polylines, polygons, groups, use and symbol, transforms, units and view boxes. Filled shapes become filled 2D curves with one SVGMat material per colour, in a collection named after the file |

File › Append copies objects with their materials from another `.my3d` or `.blend` file.

## Printing

The **Print** button right of **File** in the title bar, **File › Print** and **Ctrl + Alt + P** print what is on the screen. The windows of the User's Guide and the tutorial course have a **Print** button too (Ctrl + P). All of them open the print window, a window of its own whose preview is exactly what comes out on paper. On Windows **Print** sends the pages straight to the chosen printer, with no further dialog. On the web, macOS and Linux the print dialog of the system chooses the printer.

![The print window](images/en/print.png)

- **General**: the printer, copies, collating, colour or greyscale, two-sided, which pages (all, the page in view, odd, even, or chosen like 1-3, 5), and last page first.
- **What to print**: the whole window, the picture of a 3D view alone (drawn again at a high resolution), each editor that is seen, and the render result. Several come out one to a page. **Take Again** takes the screen as it is now.
- **Document**: the language, the whole document or one part, the text size, contents, pictures, and chapters on new pages.
- **Page**: the paper size (your own too), orientation, the four margins, the scale and place of a picture, pages per sheet (1, 2, 4, 6, 9), and a line round each page.
- **Header and Footer**: text at the left, middle and right. It can hold the name, the date and the page number.

**Save as PDF** (Windows) makes a PDF file of the same pages. Choosing a printer that writes a file, such as a PDF printer, asks where to save it too. The settings are remembered, those of the screen apart from those of documents.

## Settings and shortcuts

Preferences are pages chosen from the list on the left, and **Restore Defaults** at the bottom left puts them back as they were. **Interface**: language, theme, interface scale (desktop), status bar, number of recent projects. **3D View**: grid, axis widget, tool names, gizmo size. **Control Style**: drag directly (as in MyCAD and MySketchBook) or the Blender style. **Mouse and Selection**: what each button does, and selecting. **Navigation**: how orbit, pan and zoom work and how fast. **AI**: which AI and model, and what is sent. **Start and Tutorial**: start screen, tutorial question, background, and the scene a new project starts with (save the present one, or go back to the original). **Packages**: the state of the outside package the program needs (the WebView2 Runtime), downloading and installing it, progress, stop. A failure asks whether to try again. **System**: undo steps, render threads, keys, add-ons. The installer also downloads and installs WebView2 by itself when it is missing, and asks whether to try again when that fails. The theme can also be changed from the top bar. In **Edit Keymap**, find an operator, click its key and press the new one. Backspace removes the key, Esc cancels, and a clash with another operator is marked.

| Action | Input |
|---|---|
| Undo, redo | Ctrl + Z, Ctrl + Shift + Z |
| Save, save as | Ctrl + S, Ctrl + Shift + S |
| Open, new | Ctrl + O, Ctrl + N |
| Print | Ctrl + Alt + P |
| Maximize area | Ctrl + Space |
| Full screen | F11 |
