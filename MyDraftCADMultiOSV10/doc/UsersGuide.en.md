# MyDraftCAD user’s guide

A program for exact two-dimensional drawings that are printed to scale. The programs for Windows, macOS and Linux and the web version share one engine and one page.

If you are new here, begin with the [tutorial](Tutorial.en.md): it draws a bearing plate in ten steps. This text is for looking things up.

## 1. Getting started

### The start page

![Start page](images/en/start.webp)

The program opens with a page of cards.

| Card | What it does |
|---|---|
| Design with AI | Say what you want and get a drawing or a 3D model |
| Recent | Files opened lately. The desktop program opens them where they are, the web version opens the copy the browser kept |
| New drawing | 12 sheets with paper, scale, layers and title block ready |
| Shortcuts | Continue the last work, open a file, command words, settings, keys, themes |
| Draw by typing | A click runs the command: a good way to learn the command line |
| Examples | 45: 25 drawings and 20 3D models, ten of which move. Choose by kind and level; those that move show it under the mouse |
| Moving background | 20 backgrounds and their change. Speed, transparency and interval each have a − button, a slider, the present value and a + button; the page follows while the slider moves |

Drag the four lines at the top left of a card, or hold `Ctrl` and drag anywhere on the card, to move it. Drag the dots at its lower right to resize it. **Tidy** restores the first arrangement. **Start page settings** decides which cards are shown.

![Start page settings](images/en/startsettings.webp)

### The window

![The drawing window](images/en/window.webp)

- **Title row**: menus, the name of the drawing, three blue buttons that show and hide the panels.
- **Home**: the button in the title row goes to the start page; press it again to return to the drawing or model you were in.
- **Toolbar**: from new drawing to print, undo, zoom, grid, rulers and scale bar, the current layer, colour, width and line type, the AI button and the AI in use.
- **Left panel**: tools, layers, blocks, parts. The **Tools** tab holds 183 tools in ten sets. Point at a button to read its name and command word, press the title of a set to fold it, or type a name or a command word into **Find a tool**.
- **Right panel**: properties. While a tool is in use it shows the settings of the tool with **Apply** and **End**; with a selection it shows the properties of the selection, otherwise those of the drawing.
- **Lower panel**: the tabs **Command** and **AI**. The first holds the command line and its messages. The faint words on the command line say what the tool waits for.
- **Status bar**: coordinates, distance and angle from the relative zero, snapping, the coordinate system in use, number of entities, zoom.

The red button of a panel folds it; drag its edge to resize it, double-click the edge for the usual size.

Number fields are the same everywhere: **−** on the left and **+** on the right change the value by a step, and a click in the middle lets you type it.

### Several drawings

Every drawing has a tab. `Ctrl+Tab` goes to the next one. Closing a tab with unsaved changes asks whether to save them. What is copied in one drawing can be pasted into another.

## 2. Drawing

### Using a tool

1. Press the tool or type its command word.
2. Click the points the command line asks for. A blue preview shows what comes next.
3. Change lengths, angles and numbers in the right panel if needed. The preview follows at once.
4. Tools that take any number of points, such as Line, end with `Enter` or **Apply** in the right panel.

![Drawing a line](images/en/drawing.webp)

| To | Do this |
|---|---|
| Finish | `Enter`, the right mouse button, or **Apply** in the right panel |
| Leave the tool | `Esc` or **End** in the right panel. Lines already clicked stay |
| Take back the last point | `Backspace` |
| Use the last tool again | `Enter` while no tool is in use |
| Close a line | **Closed** in the right panel, or `c` on the command line |

### Moving around

- **Zoom**: the wheel, around the pointer.
- **Move**: drag with the middle button. `Shift` with the wheel moves sideways.
- **Scroll bars**: drag the bars under and beside the drawing, or press the arrows at their ends. The length of a bar is how much of the drawing you see. Switch them off in `Settings → Drawing area`.
- **Show everything**: `F`, or double-click the middle button.
- **Zoom to a window** and **Previous view**: in the toolbar.
- **Keep this view**: in the View menu. The right panel lists the kept views.

On a touch screen two fingers move and zoom.

### The scale bar

Over the drawing stand the scale of the paper and a bar that shows real lengths. The bar follows the zoom. Drag it with the mouse to move it; it stays where you put it. The **Scale bar** button in the toolbar shows and hides it. It is only on the screen and is not printed.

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

**Middle of two points** (`m2p`) and **Where two lines meet** (`xx`) are for the moment a tool waits for a point. Press one, then click two points, or two lines: the place found is taken as the point. Lines count as if they went on, so they need not touch. Each works once.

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

### Coordinate systems of your own

For a part that lies at an angle, make a system that lies along it.

1. Choose `View → Coordinate systems → Make a system of your own`, or type `ucs`.
2. Click the origin, then the side the X axis goes to.
3. From now on typed coordinates, the numbers of the status bar, the grid, held directions, and level lines, upright lines and rectangles follow it.

A drawing can keep several by name; switch in `View → Coordinate systems` or under **Coordinates** in the right panel. `wcs` returns to the coordinates of the drawing. What is drawn does not move.

In a turned system the rulers, ordinate dimensions, dimensions of everything at once and grids of points still follow the axes of the drawing.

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
| `m2p`, `xx` | The next point is the middle of two points, the crossing of two lines |
| `wcs` | Back to the coordinates of the drawing |
| `rh` `rv` `rr` `rn` | Level, upright, orthogonal, free |
| `se` `sm` `sc` `si` `sn` `sd` `sg` `os` | Snap to ends, middles, centres, crossings, entities, distance, grid, nothing |

The up and down arrows bring back earlier commands.

### Command files

Write what you do often into a text file, one command a line, and run it with `Tools → Run a command file`. Lines that begin with `#` are remarks. A wrong line stops the file, and its number is shown.

### Finding a command

`Tools → All command words` lists every tool with its words. Click one to use it.

![Command words](images/en/commands.webp)

### Words, keys and tools of your own

`Help → Words, keys and my tools` sets three things for every tool:

- **My word** is typed on the command line. The usual words still work; where both exist, yours goes first.
- **Key:** click into the field and press the keys, with `Ctrl` or `Alt`, or `F6` and `F10`. `Del` empties it.
- **My tools** collects what you tick in a set of the left panel, **Mine**. Right-clicking a tool button adds or removes it too.

![Words, keys and my tools](images/en/own.webp)

## 4. Selecting and changing

### Selecting

- Click an entity. With `Shift` a click adds or removes.
- Drag **left to right**: the blue window selects what is entirely inside.
- Drag **right to left**: the green window also selects what it touches.
- The Edit menu selects everything, the opposite, connected entities, the same kind, the same colour, what is there twice, and all points. **What is there twice** leaves one of each and selects the others.

![Selecting with a window](images/en/selecting.webp)

Select first and then choose a tool, or choose the tool first, select, and press `Enter`.

### Changing by hand

- Drag the selection to move it. Arrow keys move it one step, with `Shift` ten.
- Drag the square grips to change ends, radii and nodes.
- Double-click a text or a dimension to change its words, a block to change the block.

### Changing properties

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

- **Trim or extend many**: pick the limit once, then one line after another, and press `Enter`.
- **Break between two points**: pick a line, then where the gap begins and ends.
- **Join into one**: lines in one row, or arcs of one circle, become one. **Largest gap** tells how far apart they may be.
- **Delete what is there twice**: keeps one of equal entities and unites lines that lie over each other. With nothing selected it cleans the whole drawing.
- **At equal distances**: points, ticks or cuts along a line, always the same length apart.
- **Array along a path**: sets the selection along a line or curve.

## 5. Text, hatches, dimensions

### Text

There is **Text** for one line and **Text block** for several. The tool opens a window for the words, with buttons for signs such as Ø ± °. A text block with a **line width** breaks its lines there.

To engrave text with a machine you need the file of a stroke font (LFF or CXF). Select the texts, use `Tools → Texts to lines of a stroke font` and choose the file: the letters become single lines. Letters the font lacks are named.

### Hatches

**Hatch (inside point)** finds the boundary around the place you click and leaves islands empty. **Hatch (selected boundary)** fills what you selected before. There are 24 patterns.

![Hatch patterns](images/en/hatching.webp)

The scale counts in units of the drawing, not of the paper: on a sheet at 1:50 use about 50.

### Dimensions

![A shaft with dimensions](images/en/dimensions.webp)

Click two points and the place of the dimension line. **Continued** and **baseline dimensions** begin with an existing dimension and then take one point each. In the text of a dimension `<>` is the measured value: `4×<>` gives 4×25.

Their look is set in `Edit → Drawing settings` for all dimensions that use it.

For more than one look in a drawing, press the plus button beside **Look** in the same window and name it. The look chosen there is used for new dimensions. To change dimensions already drawn, select them and choose their **Look** in the right panel. When a look is deleted, its dimensions get the usual one.

![Look of the dimensions](images/en/dimsettings.webp)

Set the **overall scale** to the scale of the sheet: with 50 on a sheet at 1:50 the text is 2.5 mm high on paper. Lengths can be shown as decimal, engineering, architectural (feet and inches) or fractions; angles as degrees, degrees with minutes and seconds, radians or gradians.

**Dimensions at once** finds the ends and centres of what is selected and dimensions them all. Click above or below for widths, beside for heights.

### Symbols and tables

| Tool | How to use it |
|---|---|
| Geometric tolerance | Set kind, value and datums, then click where it goes. Write datums like `A,B` |
| Datum | Click the point on the surface, then where the letter goes |
| Surface roughness | Click a point on the surface. On a slanted one use **Rotation** |
| Welding symbol | Click where to weld, then the bend. Set kind, side and size |
| Part number | Click what it points at, then where the number goes |
| Section mark | Click both ends of the cut, then the side to look to |
| Table | Click the upper left corner. Write contents like `Name \| Number / Bolt \| 4`: `\|` parts cells, a `/` with spaces around it parts rows |

Symbols follow the text size of the dimensions in the drawing settings. They are made of lines and texts, so their values do not follow later changes.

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

The `Parts` tab of the left panel holds more than 4,300 parts in 37 kinds, at least 100 in each.

| Field | Kinds |
|---|---|
| Machine parts | bolts; socket screws and small screws; nuts and washers; pins, keys and circlips; bearings; gears; pulleys, sprockets and chains; springs, O-rings and seals; motors and couplings; cylinders and linear motion; plates, brackets and handles; steel sections and tubes; holes and machined features; weld symbols; tolerances and surface finish |
| Piping and fluid power | pipe fittings, flanges and gaskets, plant diagram symbols, hydraulic and pneumatic symbols |
| Electrical and safety | electronic symbols, logic and ladder diagrams, board footprints, control circuits, building wiring, fire, security and safety signs |
| Building and furniture | doors; windows; stairs, lifts and structure; living and bedroom; office; kitchen and dining; bathroom and laundry; trees and gardens; vehicles and roads; people and sport |
| Drawing marks | drawing marks; arrows, scales and stamps |

1. Press the title of a kind to unfold it, press it again to fold it.
2. Click a part, then its place in the drawing. The right panel gives it a factor and a rotation.
3. **Find a part** looks through every kind. With several words, such as `M8 bolt`, `6204` or `sofa 3`, only parts that fit all of them are shown.

The parts you used last stand on top. Parts are made in millimetres and converted to the unit of the drawing. **Add to my parts** keeps a block of yours for other drawings.

Parts with a size in their name, such as bolts and bearings, are drawn in that size. Small details such as rounded edges are simplified. Check sizes that matter for making a part against the standard or the maker's drawing.

## 7. Measuring

![Distance of two points](images/en/measuring.webp)

The tools of the **Measure** set tell distances, angles, total lengths, areas and circumferences, and keep them among the messages. **Data of entities** shows everything about the selection.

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

## 9. 3D models

![The 3D window](images/en/solidwindow.webp)

Begin with **Empty 3D model** on the start page or `Ctrl+Shift+N`. Drawings and models can be open side by side in tabs. In a browser the 3D engine (64 MB) is loaded once, the first time.

A model is a list of **steps**. Change an early one and all later ones follow.

### The window and the view

- **Left panel**: tools, model, values, parts. While you sketch, the tools are those for sketches.
- **Right panel**: the settings of the tool in use, or the properties of the selection. With nothing selected, size, volume, surface and mass.
- **Lower panel**: the command line. Type the name of a command, a place or a length. Formulas are worked out.

| To | Do this |
|---|---|
| Turn the view | Drag over an empty place, or click the cube at the upper right |
| Move it | Drag with the middle button |
| Zoom | The wheel |
| Show everything | `F` |
| Front, right, top | `1`, `3`, `7`; with `Ctrl` the opposite side |
| Select several things | Click with `Shift` |

Buttons of the toolbar show and hide edges, faces, transparency, planes, the grid and perspective.

### Sketches

![A sketch with dimensions](images/en/solidsketch.webp)

1. Press **Start a sketch** (`S`) and choose a plane or a flat face.
2. Draw lines, circles and rectangles, or type places such as `0,0` and `60,40`. `@` counts from the last point, `<` gives an angle.
3. Set sizes with the dimension tool (`D`) of the **Constraints** set. Double-click a dimension to change it.
4. Finish the sketch with ✓ in the toolbar.

**Constraints** such as horizontal, vertical and coincident are added while you draw and shown as small marks. When the status bar says no degrees of freedom are left, the shape is fully defined. Constraints are deleted in the right panel.

### Making solids

![Preview of an extrusion](images/en/solidextrude.webp)

Extrude, Revolve, Sweep and Loft make solids from closed outlines of sketches. Boxes, cylinders, spheres and springs need no sketch. Choose the tool, click faces or outlines, set the values in the right panel and press **OK**. The result shows through beforehand.

The operation decides whether the result becomes a new body, is joined to a body, cut from it, or keeps only what both share.

![A chamfer](images/en/solidfillet.webp)

Holes, fillets, chamfers, shells, patterns and mirrors change bodies that exist.

### Changing things later

![Changing a step](images/en/solidchange.webp)

- Click a step in the **Model** tab: the values it was made with return to the right panel. A right click renames it, leaves it out, or works the model out only up to it.
- Select a body to change its name, colour, opacity, material and finish, and the dimensions of the step that made it.

![Properties of a body](images/en/solidbody.webp)

- Make values such as `width = 60 mm` in the **Values** tab and use them in number fields as formulas: `width/2`. Changing the value changes the whole model. **+** in a field with a formula adds to its end.

![Values](images/en/solidvalues.webp)

### Assemblies and motion

![Crank and piston](images/en/solidmotion.webp)

1. Divide the design with **New component** and make bodies inside the components, or insert parts from files.
2. Connect two parts with a **joint** (`J`): rigid, revolute, slider, cylindrical, ball and others.
3. Set with a **Motion study** how far the joints move over time.

Models that move have a play bar at the bottom. `P` plays and pauses, dragging the bar shows any moment, and the speed can be chosen. Gears, racks, cams and screws can be linked too.

A **Weld** draws a bead where the two faces you pick meet, and lists it under **Welds** in the Model tab, where it is selected or deleted. Beads are no bodies: they do not count in the volume and are not in exported files.

An **exploded view** takes the parts asunder and puts them together again. A **Motion Trace** draws the way of a point.

![Exploded view](images/en/solidexplode.webp)

### Inspecting

![A section](images/en/solidsection.webp)

Measure distances and angles, find the centre of mass, places where parts collide, and the smallest radius. A **section** cuts the model open without changing it. **Zebra analysis** shows whether faces join smoothly.

![Zebra stripes](images/en/solidzebra.webp)

### Product rendering

![Product rendering](images/en/render.webp)

**Product rendering** in the toolbar, or `File → Product rendering…`, works out how light bounces off the model and passes through glass, and makes a picture like a photograph. It grows clearer while you look at it.

- **Turning it**: drag on the picture to turn, hold `Shift` and drag to move, use the wheel to come nearer. The view of the model itself stays as it is.
- **Light**: choose a studio, outdoors in the sun or a room with soft light, then the direction, height and strength of the lamp.
- **Backdrop and floor**: choose the upper and lower colour. **Transparent backdrop** leaves only the model and its shadow, ready to be laid over another document. **Mirrored in the floor** makes a polished floor.
- **Picture**: sizes go up to 3840 × 2160; better quality takes longer and leaves fewer specks. **Blur off the focus** softens what is in front of and behind the focus in a perspective view.
- **Save the picture…** saves what has been worked out so far as PNG.

How a surface shines is set for each body. Select a body and choose its **Finish** in the right panel: glossy or matte plastic, rubber, polished or brushed metal, or cast metal. With **As the material**, steel and aluminium look like metal and resins like plastic. A lower **Opacity** makes glass. The finish is saved with the model.

### From drawing to model

The toolbar has **2D drawing to 3D model** and **3D model to 2D drawing** side by side, over a drawing as well as over a model. The button of the other kind converts the drawing or model you worked on last; its name shows when the mouse rests on the button. A button is grey when there is nothing to convert.

Open a drawing and press **2D drawing to 3D model** in the toolbar, or **Convert to a 3D model** in the `File` menu. With something selected, only that is converted.

The way that suits the drawing is chosen already, and thickness and height are filled in to suit its size. If you do not like the result, choose another way.

| Way | Result |
|---|---|
| By the heights this drawing tells for its parts | Offered for the example drawings. Walls, roofs or the legs of a chair stand as high as the drawing says for each of them. When you change the lines, the model is made of the changed ones |
| Put the views together to one part | Offered when a top or side view is lined up with a front view. The views become one part |
| Turn it about its centre line | Offered when a view is alike on both sides of a centre line. It becomes a turned part such as a shaft or a bush |
| Give it thickness | Closed outlines are raised by a height. Outlines inside become holes |
| Raise the lines as walls | The lines get the thickness of a wall. Suits floor plans, and works with open lines |
| Turn it about its left edge | For drawings that show only the half at the right of the axis |
| As a sketch only | Brings in the lines, for extruding them yourself |

![A bracket made of its three views](images/en/solidparts.webp)

To make the views fit together, draw them like this:

- The front and top views end at the same places left and right, the front and side views above and below. First and third angle are both recognised.
- Show holes in another view too, with **dashed** (hidden) lines. Their length is the depth of the hole. In a drawing without any hidden line, circles are taken as holes right through.
- Draw centre lines with the line type `Centre`. A full line counts as an outline.
- If there are several parts on a sheet, select the views of one part before converting.

Shapes inside that no view shows, or slanted faces that meet, may come out differently. Turn the model afterwards and check it. Frame, dimensions and text are left out.

### From model to drawing

![A drawing of a model](images/en/solidsheet.webp)

**3D model to 2D drawing** in the toolbar draws front, top, side and pictorial views at their real size in a new two-dimensional drawing. Choose the views, first or third angle, hidden lines, overall dimensions and a frame; the scale of the paper is set to fit. When the model changes later, make the drawing again.

### More commands

![Finding a command](images/en/solidcommands.webp)

The left panel holds the common commands. The 3D engine has 1,181 in all; find the others by name under `Tools → All commands` or with **Find a command**. Some of them need values typed by hand, or have results the window cannot show.

## 10. Design with AI

Say what you want, an AI designs it, and the program turns the design into a real drawing or model. The result is made of the same entities and steps as everything else, so you can go on by hand.

### Setting up AI models

Add the AI you want to use under `Settings → AI models`. You can have several.

![Setting up AI models](images/en/aisettings.webp)

| Service | What it needs |
|---|---|
| Ollama | Ollama on this computer with a model downloaded. No key |
| Anthropic, OpenAI, Google Gemini | An API key from that company. You pay them for what you use |
| OpenAI-compatible server | Its address, for a server of your own |

1. Choose the service and paste the key.
2. Press **Test** to fetch the list of models.
3. Choose a model and press **Save**.

The brain button in the toolbar changes the AI in use at any time.

The desktop program keeps keys in the credential store of your system. The web version keeps them in the browser, so do not store a key on a shared computer.

### Drawing by words

![The AI card of the start page](images/en/aistart.webp)

Write into the card **Design with AI** on the start page and press **As a 2D drawing** or **As a 3D model**. In an open drawing, `F6` or the button with the sparkling stars opens the **AI** tab of the lower panel.

![A drawing by an AI](images/en/aidrawing.webp)

The more sizes and numbers you give, the closer it comes. “A flange of 100 mm, a bore of 40, four bolt holes of 11” works better than “a flange”.

| To do this | Do that |
|---|---|
| Change what was drawn | Write on: “make it six bolt holes” |
| Change only some of it | Select the entities first, then write |
| Draw from a photo or a sketch | Send the picture along with the clip button. The model has to be able to read pictures |
| Take it all back at once | **Take back** under the answer, or `Ctrl+Z` |
| See how it was drawn | **Show the commands** |
| Stop | `Esc` or the stop button. The drawing stays as it was |

### Models and mechanisms

![A model by an AI](images/en/aimodel.webp)

It works the same way in a 3D model. For something that moves, say what moves and how. The steps stay in the left panel, where every value can be changed.

### Good to know

- **It can be wrong.** Check the sizes before you make anything. It does not calculate strength or safety.
- When a design contains a wrong command, nothing is changed; the AI is told the reason and tries again. After three tries it gives up.
- What you write and what the drawing holds are sent to the AI you chose. For drawings that must not leave your computer, use Ollama on it.
- The AI cannot open or save files.
- Small models often get complicated 3D designs wrong. Ask for one part at a time, or choose a larger model.

### Drawing from Cursor and Claude

AI programs such as Cursor, Claude Desktop and Claude Code can draw in the MyDraftCAD window you have open. This works in the desktop program only.

![Connecting Cursor and Claude](images/en/linksettings.webp)

1. In `Settings → Cursor and Claude` press **Register** beside the program you use. For Claude Code press **Copy the command** and paste it into a terminal.
2. Switch on **Let Cursor and Claude draw here** and press **Save**.
3. Start that program again and ask, for example: “Draw a flange of 100 mm in MyDraftCAD.”

A connected AI looks at what is open, draws, changes, takes back, and converts between 2D and 3D. The commands of one call are all carried out or none, and `Ctrl+Z` takes them back. It cannot open files, and it saves only to a file you have saved before.

They connect only on this computer, and only while the switch is on and MyDraftCAD is open. What is in your drawing may be sent to the service that the AI program uses. Registering adds one entry to the settings file of that program; the file as it was stays beside it as `.bak`.

## 11. Files

| Format | Opens | Saves |
|---|---|---|
| MDC | Yes | Yes. The program’s own file, which holds everything |
| DXF | Yes, text and binary | Yes, R12 to 2018 |
| DWG | Yes, R13 to 2018 | Yes, R13 to 2018 |
| JWW | Yes | - |
| PIC | Yes | - |
| G-code (nc) | - | Yes, for mills and lasers |
| SVG | - | Yes |
| PNG, JPEG, WebP | As a picture in the drawing | Yes |
| Point files (txt, csv) | As points, a polyline or a curve | Yes (csv) |
| SC | Yes, 3D models | Yes. The own file of a 3D model with all its steps |
| STEP, IGES, STL, OBJ, 3MF, GLB | Yes, 3D models | Yes |
| FCStd, 3DM, PLY, GLTF | Yes, 3D models | - |

If a file holds entities that cannot be read, their kinds and numbers are shown. When you change a DWG, JWW or PIC file and save it, the original stays as it is and the drawing goes to a new file.

![Export](images/en/exportcad.webp)

`File → Export DXF or DWG` lets you choose the format and the release. Choose an earlier release for an old program.

Dimensions of a JWW file come in as lines and texts, so their values do not follow a change. Pictures inside the file do not come in.

`File → Save a part as a file` writes the selection, the layers that are shown or one layer as an MDC, DXF, DWG or SVG file; right-clicking a layer offers it too. `File → Export points` writes the places of points, one `x,y` a line, with the ends and centres of lines if you wish.

### Tool paths

`File → Tool paths (G-code)` writes paths along the lines of all printed layers, or of the selection. Text and hatches are left out. You set the speeds, the depth, the depth of one pass and the height for moving. Inner holes are cut first.

The tool follows the lines themselves: use **Offset** first to allow for its width. **Always check the paths before running them on a machine.**

![Tool paths](images/en/machine.webp)

Your work is kept aside every few minutes. If the program ended unexpectedly, press **Continue** on the start page.

### Without a window

The `mdc` command handles drawings without a window.

```
mdc convert part.dwg part.dxf
mdc convert part.dxf part.svg
mdc run commands.txt plan.mdc
mdc info plan.dxf
mdc tools
```

## 12. Settings

![Settings](images/en/viewsettings.webp)

| Tab | Holds |
|---|---|
| General | Language, recovery copies, notices, recent files, the offer of the tutorial |
| Start page | What to show at the start, the cards, the moving background |
| Appearance | Theme, font, text size, status bar, panel widths |
| Drawing area | Grid, rulers, scale bar, scroll bars, line widths, long cross hairs, the wheel |
| Selecting, snapping | How near the pointer must be, the colour of the selection, steps of the arrow keys |
| AI models | The AI to use: service, address, key, model |
| Cursor and Claude | Letting other AI programs draw here, registering |

On a dark theme black lines are shown white and dark colours are lifted. The colours in the file stay as they are, and so do prints.

![A dark theme](images/en/dark.webp)

## 13. Keys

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
| `F6` | Design with AI | | |
| `F7` | Grid | `F8` | Orthogonal |
| `F9` | Snap to the grid | | |

In a 3D model:

| Key | Does | Key | Does |
|---|---|---|---|
| `S` | Start a sketch | `L` `R` `C` `A` | In a sketch: line, rectangle, circle, arc |
| `E` | Extrude | `D` `T` | In a sketch: dimension, trim |
| `R` | Revolve | `O` `P` | In a sketch: offset, project |
| `Q` | Press and pull | `1` `3` `7` | Front, right, top |
| `H` | Hole | `Home` | The usual view |
| `B` | Fillet | `N` | Face the sketch |
| `M` | Move | `I` | Measure |
| `J` | Joint | `P` | Play, pause |

Other keys are [yours to set](#words-keys-and-tools-of-your-own).

## 14. Every tool

With the words for the command line. Where there are several, any of them will do.

### Lines

| Tool | Words | Settings |
|---|---|---|
| Line | `l`, `li`, `line` | Closed `closed` |
| Line at an angle | `la`, `lineangle` | Angle `angle`, Length `length`, Placed by `from` |
| Horizontal line | `hor`, `horizontal` | Length `length`, Placed by `from` |
| Vertical line | `ver`, `vertical` | Length `length`, Placed by `from` |
| Line from its middle | `linemid` |  |
| Construction line, both ways | `xl`, `xline` |  |
| Construction line, one way | `ray` |  |
| Double line (wall) | `ml`, `wall` | Thickness `width`, Drawn along `from`, Closed `closed`, Closed ends `ends` |
| Rectangle | `rec`, `rect`, `rectangle` | Rotation `angle`, Corners `corner`, Corner size `size` |
| Rectangle by size | `rectsize` | Width `width`, Height `height`, Rotation `angle`, Placed by its middle `middle` |
| Rectangle (centre, corner) | `rectcenter` | Rotation `angle`, Corners `corner`, Corner size `size` |
| Rectangle (3 points) | `rect3` |  |
| Slot | `slot` | Width `width` |
| Curved slot | `slotarc` | Width `width` |
| Parallel through a point | `pp`, `ptp` | Number `count` |
| Parallel | `o`, `pa`, `offset`, `parallel` | Distance `distance`, Number `count` |
| Bisector | `bi`, `bisect` | Length `length`, Number `count` |
| Centre line of two lines | `centerline` | Overhang `over` |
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
| Break line | `breakline` | Size `size` |
| Stair line | `steps`, `stairline` | First `first`, As a polyline `poly` |
| Box around the selection | `bbox` | Margin `over` |
| Revision cloud | `cloud`, `revcloud` | Size of the arcs `size` |

### Circles

| Tool | Words | Settings |
|---|---|---|
| Circle (centre, point) | `ci`, `circle` |  |
| Circle (centre, radius) | `cc`, `circlecr` | Radius `radius` |
| Circle (2 points) | `c2`, `circle2` |  |
| Circle (2 points, radius) | `c2pr` | Radius `radius` |
| Circle (3 points) | `c3`, `circle3` |  |
| Concentric circle | `cco` |  |
| Whole circle of an arc | `arccircle` | Added to the radius `more` |
| Touching one, through 2 points | `ct2p` |  |
| Touching two, through a point | `ct2`, `tan2` |  |
| Touching two, with a radius | `ctr`, `ttr` | Radius `radius` |
| Touching three | `ct3`, `tan3` |  |
| Circle inside a polygon | `ic` |  |
| Isometric circle | `isocircle` | Radius `radius`, On the face `face` |
| Donut | `donut` | Inner diameter `inner`, Outer diameter `outer` |
| Sector or segment | `sector`, `pie` | Shape `shape`, Clockwise `reverse` |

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
| Add a point to a spline | `spa` |  |
| Delete a point of a spline | `spd` |  |
| Append points to a spline | `spp` |  |
| Ellipse arc | `ea` | Clockwise `reverse` |
| Plot of a function | `plot` | x(t) `x`, y(t) `y`, t from `first`, t to `last`, Steps `steps`, As `as` |
| Parabola | `parabola` |  |
| Parabola (4 points) | `pb4` |  |
| Parabola (focus, directrix) | `pbfd` |  |
| Hyperbola | `hyperbola` |  |
| Spiral | `spiral` | Turns `turns`, Inner radius `inner`, Clockwise `reverse` |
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
| Segment into an arc | `psa` |  |
| Segment into a line | `psl` |  |
| Parallel polylines | `ppa` | Distance `distance`, Number `count` |
| Polyline from pieces | `pj`, `join` | Largest gap `reach` |
| Polyline around a place | `bo2`, `boundary` | Holes as well `holes` |
| Round all corners | `pfi` | Radius `radius` |
| Bevel all corners | `pch` | Length 1 `a`, Length 2 `b` |
| Close or open | `pcl` |  |
| Fewer nodes | `psi`, `simplify` | May differ by `reach` |
| Arcs into short lines | `pal` | May differ by `reach` |
| Into a smooth curve | `psm` |  |

### Text, hatch

| Tool | Words | Settings |
|---|---|---|
| Point | `po`, `point` |  |
| Grid of points | `pog` | Columns `cols`, Rows `rows` |
| Text | `txt`, `text` | Text `text`, Height `height`, Rotation `angle`, Aligned `along`, Vertical `up`, Letter width `stretch`, Font `font` |
| Text block | `mtxt`, `mtext` | Text `text`, Height `height`, Line width `width`, Rotation `angle`, Aligned `along`, Vertical `up`, Line spacing `spacing`, Font `font` |
| Text along a circle | `textarc` | Text `text`, Height `height`, On the inside `inside`, Turned around (lower side) `turned` |
| Table | `tb`, `table` | Columns `cols`, Rows `rows`, Width of a cell `width`, Height of a cell `height`, Contents (cell | cell / next row) `cells`, Height of the text `text`, Aligned `along` |
| Find and replace text | `find`, `replace` | Find `find`, Replace by `with` |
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
| Dimensions at once | `qdim` | As `as`, The whole as well `whole` |
| Jogged radius | `djo` | Text (<> = measured) `label` |
| Bevel dimension | `dimchamfer` |  |
| Leader | `ld`, `leader` | Text `text` |
| Part number | `balloon` | Number `text`, Radius `radius` |
| Geometric tolerance | `tol`, `tolerance` | Kind `kind`, Tolerance `value`, Diameter (⌀) `round`, Datums (A,B) `datums` |
| Datum | `datum` | Name `text` |
| Surface roughness | `rough`, `roughness` | Value `text`, Made by `kind`, Rotation `angle` |
| Welding symbol | `weld` | Kind `kind`, Side `side`, Size `size`, Length `length`, All around `round` |
| Section mark | `secmark` | Name `text` |

### Modify

| Tool | Words | Settings |
|---|---|---|
| Move / copy | `mv`, `move` | Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Duplicate | `dup`, `duplicate` | Distance X `dx`, Distance Y `dy`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate | `ro`, `rotate` | Angle `angle`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate by pointing | `rp` | Keep the original `keep`, Use the current pen `pen`, To the current layer `layer` |
| Scale | `sz`, `scale` | Factor X `x`, Factor Y `y`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Scale by pointing | `sr` | Keep the original `keep`, Use the current pen `pen`, To the current layer `layer` |
| Mirror | `mi`, `mirror` | Keep the original `keep`, Use the current pen `pen`, To the current layer `layer` |
| Move and rotate | `mr` | Angle `angle`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rotate about two centres | `r2` | Angle `angle`, Spin `spin`, Keep the original `keep`, Copies `copies`, Use the current pen `pen`, To the current layer `layer` |
| Rectangular array | `arr`, `array` | Columns `cols`, Rows `rows`, Distance X `dx`, Distance Y `dy`, Rotation `angle` |
| Polar array | `arp` | In all `copies`, Whole angle `angle`, Turn them `turn` |
| Array along a path | `arpa` | In all `copies`, Turn them `turn` |
| Align by two points | `al`, `align` | Scale as well `scale`, Keep the original `keep` |
| Reverse the direction | `revert` |  |
| Trim / extend | `tm`, `trim` |  |
| Trim both | `t2`, `tm2` |  |
| Trim or extend many | `tmm`, `extend` |  |
| Lengthen | `le`, `lengthen` | Amount `amount`, As the whole length `total` |
| Offset | `of` | Distance `distance`, Number `count` |
| Bevel | `ch`, `bevel` | Length 1 `a`, Length 2 `b`, Trim the corner `cut` |
| Fillet | `fi`, `fillet` | Radius `radius`, Trim the corner `cut` |
| Divide at a point | `di`, `divide`, `cut` |  |
| Divide evenly | `dive` | Pieces `count`, Make `as`, Tick size `size` |
| At equal distances | `me`, `measure` | Distance `distance`, Make `as`, Tick size `size` |
| Break between two points | `br`, `break` |  |
| Open a gap | `gap` | Width of the gap `size` |
| Join into one | `jo` | Largest gap `reach` |
| Delete what is there twice | `overkill` |  |
| Cut out between crossings | `bo` |  |
| Stretch | `ss`, `stretch` |  |
| Same properties | `sp`, `matchprop` |  |
| Give the current pen | `cp` | To the current layer `layer` |
| Take the pen of an entity | `takepen` | Its layer as well `layer`, As it looks (not by layer) `real` |
| Explode | `xp`, `explode` |  |
| Text into letters | `xt` |  |
| Delete | `er`, `delete` |  |
| Delete inside an area | `era`, `erasearea` | What it cuts as well `touch` |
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
| Paste at every selected point | `ptm` | Rotation `angle`, Factor `scale` |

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
| Is a point inside | `inside` |  |
| Properties of a section | `ma`, `massprop` |  |
| Data of entities | `ls`, `list` |  |
| Own coordinate system | `ucs` | Name `name` |

### 3D

The tools of the left panel for 3D models.

#### Sketch

| Tool | Does |
|---|---|
| Create Sketch | Starts a new 2D sketch on a plane or on a flat face of the model |
| Line | Draws connected lines point by point, as an open chain or a closed outline |
| Midpoint Line | Draws a line from its midpoint out to one end, with the other end mirrored |
| Centerline | Switches lines between normal lines and centerlines, axes that profiles leave out |
| Point | Places a sketch point |
| 2-Point Rectangle | Draws a rectangle from two opposite corners |
| Center Rectangle | Draws a rectangle from its center and one corner |
| 3-Point Rectangle | Draws a rectangle from one edge and a point on the opposite side |
| Edge Center Rectangle | Draws a rectangle from the middle of one edge, one end of that edge and its width |
| Rounded Rectangle | Draws a rectangle with all four corners rounded to one radius |
| Center Diameter Circle | Draws a circle from its center and its diameter |
| 2-Point Circle | Draws a circle from the two ends of its diameter |
| 3-Point Circle | Draws a circle through three points |
| 2-Tangent Circle | Draws a circle of a given size that touches two lines, circles or arcs |
| 3-Tangent Circle | Draws a circle that touches three lines, circles or arcs |
| Ellipse | Draws an ellipse from its center, the end of its major axis and a point on its minor side |
| 3-Point Arc | Draws an arc from a start point to an end point through a third point |
| Center Point Arc | Draws a circular arc around a center point, from a start point to an end point |
| Tangent Arc | Draws an arc that starts at the end of a line or arc and continues tangent to it |
| Conic Curve | Draws a conic curve between two end points, shaped by an apex point and a rho value |
| Inscribed Polygon | Draws a regular polygon inside a circle, sized from its center to a corner |
| Circumscribed Polygon | Draws a regular polygon around a circle, sized from its center to the middle of a side |
| Edge Polygon | Draws a regular polygon from the two ends of one side |
| Center to Center Slot | Draws a straight slot of a given width between the centers of its two end arcs |
| Overall Slot | Draws a straight slot of a given width from one outer end to the other |
| Center Point Slot | Draws a straight slot of a given width from its center to the center of one end arc |
| Three Point Arc Slot | Draws a curved slot of a given width along an arc through three points |
| Center Point Arc Slot | Draws a curved slot of a given width along an arc set by its center, start and end |
| Fit Point Spline | Draws a smooth spline that passes through every point you place, open or closed |
| Control Point Spline | Draws a cubic spline shaped by control points that it does not pass through |
| Control Point Spline (Degree 5) | Draws a degree 5 spline shaped by control points |
| Control Point Spline with Knots | Draws a control point spline with the knots and weights it is given, so the curve is exactly that B-spline and not one the points imply |
| Fit Spline Within Tolerance | Draws one smooth spline through as few of a contour's many points as keep every point within a tolerance, and reports the deviation it reached |
| Equation Curve | Draws a curve from formulas: x(t) and y(t), or y = f(x), over a range |
| Text | Writes text in the sketch in a chosen font, height and angle; its words can follow parameters |
| Cancel Sketch | Leaves the sketch and discards everything changed since it was created or opened for editing |

#### Constraints

| Tool | Does |
|---|---|
| Sketch Dimension | Adds a driving dimension: a length, distance, angle, radius or diameter, depending on what you pick |
| Coincident | Makes a point lie on another point, a curve or a sketch axis |
| Level or upright | Makes a line, or the line between two points, horizontal or vertical, whichever is closer |
| Level | Makes a line, or the line between two points, horizontal |
| Upright | Makes a line, or the line between two points, vertical |
| Parallel | Makes two lines parallel |
| Perpendicular | Makes two lines meet at a right angle |
| Collinear | Makes two lines lie on one straight line |
| Tangent | Makes two curves touch tangentially, such as a line and an arc |
| Concentric | Gives two circles or arcs the same center, or centers a circle or arc on a sketch point, including the origin |
| Curvature | Makes two curves that meet at an end point continue with the same curvature (G2) |
| Equal | Makes lines the same length, circles and arcs the same radius, or ellipses the same size |
| MidPoint | Puts a point on the middle of a line, or halfway along an arc, or makes the midpoints of two lines meet |
| Symmetric | Makes two points or curves mirror each other across a line or about a point |
| Polygon | Makes a closed chain of lines a regular polygon: equal sides, with every corner on one circle |
| Fix or free | Fixes points or curves where they are, or frees them again |
| AutoConstrain | Adds the constraints the sketch nearly has already, such as horizontal, parallel or coincident, then dimensions it until it is fully defined |
| AutoConstrain from Datum | Works like AutoConstrain, but measures the positions from a datum point you pick instead of the origin |
| Constraint helper | Applies the constraint that one or two picked curves nearly have already, such as horizontal, parallel, tangent or equal |
| Inspect Sketch | Opens a report on the open sketch: how many degrees of freedom are left and whether it is fully constrained |
| Finish with AutoConstrain | Runs AutoConstrain on the sketch, then finishes it |

#### Edit sketch

| Tool | Does |
|---|---|
| Sketch fillet | Rounds the corner where two curves meet (lines, arcs, conics or control point splines) with an arc of a given radius |
| Equal Distance Chamfer | Bevels the corner between two lines the same distance back along both |
| Two Distance Chamfer | Bevels the corner between two lines, set by a separate distance along each line |
| Distance and Angle Chamfer | Bevels the corner between two lines, set by a distance along the first line and an angle |
| Blend Curve | Joins the ends of two curves with a smooth spline that is tangent to both, or also curvature continuous if you choose |
| Trim | Removes the piece you click |
| Extend | Lengthens a line or arc up to the nearest curve in its way, or grows two curves until they meet |
| Break | Splits off the piece you click and keeps all the pieces |
| Merge Lines | Joins two or more lines that meet end to end on one straight line into a single line, so a frame run drawn in pieces becomes one member at its full length |
| Divide a curve | Places points that divide the picked curves into equal lengths |
| Offset | Creates a copy of a chain of curves at a set distance, on one side or both |
| Move, copy in the sketch | Moves or rotates sketch curves and points, or a copy of them |
| Sketch Scale | Scales sketch curves and points by a factor about a base point |
| Transform | Scales, turns and moves sketch geometry about a center point in one step |
| Mirror in the sketch | Mirrors sketch curves and points across a line or axis and adds symmetry constraints |
| Rectangular pattern in the sketch | Copies sketch geometry in rows and columns at set spacings |
| Circular pattern in the sketch | Copies sketch geometry around a center point, over a full circle or a set angle |
| Construction line on or off | Switches curves between normal geometry and construction geometry, which profiles leave out |
| Construction Line | Create an infinite construction line through two points |
| Horizontal Construction Line | Create an infinite horizontal construction line through a point, or type its distance from the sketch X axis |
| Vertical Construction Line | Create an infinite vertical construction line through a point, or type its distance from the sketch Y axis |
| Construction Line at Angle | Create an infinite construction line at an angle from sketch X |
| Angle Bisector | Pick two intersecting straight sketch lines, then choose either angle bisector |
| Parallel Construction Line | Pick a straight sketch line, then place a parallel infinite construction line or type its offset |
| Perpendicular Construction Line | Pick a straight sketch line, then place a perpendicular infinite construction line |
| Tangent at Curve Point | Create a tangent at a point on a circle or circular arc, or an endpoint of an open spline or conic |
| Tangent through External Point | Pick a circle or circular arc, then an external point and a tangent solution |
| Common Tangent | Pick two circles or circular arcs, then choose a common tangent in the preview |
| Coordinate Crosshairs | Add an infinite horizontal and vertical construction line through the sketch's origin, both fixed, so they add no degrees of freedom |
| Project | Brings model edges, faces, vertices and curves of other sketches into this sketch, projected onto its plane |
| Intersect | Adds the curves or points where bodies, faces, edges or other sketches cross the sketch plane |
| Include 3D Geometry | Brings model edges, vertices and curves of other sketches into this sketch as linked references, flattening those off its plane onto it |
| Project To Surface | Projects curves of other sketches along this sketch's normal onto a face, as linked 3D curves |
| Intersection Curve | Creates 3D curves where two bodies, faces or curves of other sketches meet, linked to them |
| Isoparametric Curve | Creates a 3D curve along a face's U or V direction through a point you pick, linked to the face |
| Fit Curves to Mesh Section | Cuts a mesh or solid body with the sketch plane and fits lines and arcs to the section |
| Spun profile | Creates in the sketch plane the outline a body sweeps when it turns about an axis |
| Insert DXF | Reads the curves of a DXF drawing into a sketch, scaled, turned and placed where you set |
| Insert SVG | Reads the paths of an SVG drawing into a sketch, scaled, turned and placed where you set |
| Insert Airfoil | Reads an airfoil coordinate file (.dat, Selig or Lednicer) into a sketch as one curve through every point, at the chord you set |

#### Solid

| Tool | Does |
|---|---|
| Create Sketch | Starts a new 2D sketch on a plane or on a flat face of the model |
| Extrude | Pushes a sketch profile into 3D along a distance, adding or removing material |
| Revolve | Spins a sketch profile around an axis to make a round solid |
| Sweep | Drags a sketch profile along a path to make a solid |
| Loft | Blends a smooth solid between two or more sketch profiles, or from a profile to a point |
| Box | Creates a box from a length, width and height, from a corner point or centered on a point |
| Cylinder | Creates a cylinder from a radius or diameter and a height, standing on a point along an axis |
| Cone | Creates a cone from a base circle and a height, or a truncated cone when the top has a radius too |
| Sphere | Creates a sphere from a radius or diameter around a center point |
| Torus | Creates a ring from a major radius around its axis and a minor radius for its round section |
| Coil | Creates a helical body, such as a spring, from a diameter, turns, height or pitch and a round or square section |
| Pipe | Creates a round tube along a path of sketch curves, solid or hollow with a wall thickness |
| Hole | Drills a round hole of the diameter you set at a chosen point on a face |
| Thread | Adds an ISO metric thread to a cylindrical face, either as a cosmetic thread or cut into the body |
| Rib | Adds a thin wall along an open sketch curve, filled out to the next faces of the body |
| Web | Adds a thin wall along each open sketch curve, each filled out to the next faces of the body |
| Emboss | Raises sketch profiles, such as text or a logo, out of a face, or sinks them into it |
| Dome | Raises a flat face of a body into a dome cap of the height you set |
| Mirror | Makes a mirrored copy of the selected bodies or features across a plane, and can merge it with the original |
| Rectangular pattern | Repeats the selected objects in one or two directions with the count and spacing you set |
| Circular pattern | Repeats the selected objects around an axis, for the count and total angle you set |
| Pattern on a path | Copies features or bodies along a sketch path, by count and spacing |
| Boundary Fill | Makes solids from the regions enclosed by overlapping tool bodies, filling only the regions you pick |
| Bounding Solid | Creates a box that encloses the selected bodies, with an optional margin |
| Shaft spline | Makes a splined shaft, the hub that fits it, or both, from the count of teeth and their sizes, with the clearances you set |

#### Edit solid

| Tool | Does |
|---|---|
| Press Pull | Adds or removes material as you drag a face, or rounds edges as you drag them |
| Fillet | Rounds the selected edges with a smooth circular blend of the radius you set |
| Chamfer | Cuts the selected edges with a flat bevel of the distance you set |
| Shell | Hollows out a solid, leaving walls of the thickness you set, and can open the faces you pick |
| Draft | Tilts the selected faces by the angle you set, measured from a neutral plane |
| Combine | Joins bodies, cuts them out of a target body, or keeps only the volume they share, and can keep the tool bodies |
| Split Body | Cuts a body into separate bodies with a plane, the face of another body or sketch curves (a line, an arc, a spline or a chain of them) |
| Split Face | Divides the selected faces along a plane, the face of another body, sketch curves or 3D curves, without cutting the body |
| Offset Face | Pushes the selected faces in or out by the distance you set, and the faces around them follow |
| Replace Face | Moves the selected flat faces onto a plane or onto another flat face, parallel or at an angle, and the body grows or shrinks to meet it |
| Transform Face | Moves or rotates the selected face |
| Delete Face | Removes the selected faces and lets the neighboring faces close the gap, or leaves the gap open as a surface |
| Move, copy | Moves or rotates the selected bodies, or a copy of them, by the distance and angle you set |
| Align | Moves the selected bodies so that a point, face or plane on them meets a point, face or plane elsewhere |
| Scale | Makes the selected bodies larger or smaller by a factor, the same in every direction or one per axis |
| Remove | Takes the selected bodies out of the design from this point in the timeline on; earlier steps keep them |
| Dogbone | Cuts a round relief of the router bit's diameter into each inside corner, so a square part or board seats where the bit would leave a round |
| Finger Joint | Cuts complementary fingers through intersecting plates, perpendicular to each plate's face |
| Align Scan | Align an imported point cloud or mesh to the model origin or a chosen plane using a primary plane, secondary direction, and origin (3-2-1 datum) |
| Change parameters | Opens the table of named values and expressions that drive the dimensions of the design |
| Appearance | Gives the selected bodies, faces or components a color or a material look, without changing their weight |
| Physical Material | Sets what the selected bodies are made of, such as steel, aluminum or ABS |
| Compute All | Rebuilds every feature in the timeline from the start |
| Play History | Replay the remaining features one at a time, with a half-second pause after each rebuild |
| Delete feature | Deletes the selected features from the timeline; deleting a sketch also deletes the features built from it |

#### Datums

| Tool | Does |
|---|---|
| Offset Plane | Creates a construction plane parallel to a plane or flat face, at a distance or through a point |
| Plane at Angle | Creates a tilted plane for sketching an angled bracket, for example |
| Tangent Plane | Creates a construction plane that touches a curved face at a point: a cylinder, cone, sphere or torus, or the shaped face of a loft, sweep or patch |
| Midplane | Creates a construction plane halfway between two planes or flat faces, or bisecting them where they meet at an angle |
| Plane Through Two Edges | Creates a construction plane through two straight edges or lines that lie in one plane |
| Plane Through Three Points | Creates a construction plane through three points |
| Plane Along Path | Creates a construction plane square to an edge or curve, at a position along it |
| Plane Through Axis And Point | Creates a construction plane containing an axis and a point off that axis |
| Perpendicular Plane | Creates a construction plane that holds a line or edge and stands square to a plane or face |
| Plane Through Point, Square To Line | Creates a construction plane through a picked point, square to a picked straight edge, sketch line or axis |
| Datum plane | Creates a construction plane with the method your picks call for: offset from a plane, through a point, between two planes, through lines or points, tangent to a curved face, or square to a path |
| Axis Through Edge | Creates a construction axis along a straight edge or sketch line |
| Axis Through Cylinder/Cone/Torus | Creates a construction axis through the center of a cylinder, cone or torus face, or a circular edge |
| Axis Perpendicular To Face or Plane | Creates a construction axis through a point, square to a face |
| Axis Through Two Planes | Creates a construction axis where two planes or flat faces meet |
| Axis Through Two Points | Creates a construction axis through two points, vertices or sketch points |
| Datum axis | Creates a construction axis with the method your picks call for: along an edge or line, through a hole or round face, where two planes meet, through two points, or square to a face through a point |
| Point At Vertex | Creates a construction point on a vertex or sketch point |
| Point At Center Of Circle/Sphere/Torus | Creates a construction point at the center of a circular edge, sketch circle or arc, sphere or torus |
| Point Through Two Edges | Creates a construction point where two edges or lines meet, or come closest |
| Point Through Three Planes | Creates a construction point where three planes or flat faces meet |
| Point At Edge And Plane | Creates a construction point where an edge or line passes through a plane or flat face |
| Point Along Path | Creates a construction point at a position along an edge or curve |
| Point at Average of Points | Creates a construction point at the average of two or more points you pick; with two points that is the point halfway between them |
| Datum point | Creates a construction point with the method your picks call for: at a vertex, at the center of a circle or sphere, along an edge, where two lines or three planes meet, or where a line crosses a plane |

#### Surface

| Tool | Does |
|---|---|
| Surface Extrude | Pushes sketch curves or profiles along a distance into a surface, walls only, without caps |
| Surface Revolve | Turns sketch curves or profiles about an axis into a surface, without caps |
| Surface Sweep | Moves sketch curves or profiles along a path into a surface, without caps |
| Surface Loft | Creates a surface that passes through two or more sections in order, without caps |
| Patch | Fills a sketch region or a closed loop of edges with a face, flat or smoothly curved |
| Ruled surface | Creates a strip of straight lines out from a chain of edges, along the face's normal, tangent or at an angle |
| Boundary surface | Creates a surface filling a loop of two to four sketch curves, or a network of curves |
| Blend Surface | Creates a surface that bridges the edges of two bodies, tangent or curvature continuous to both |
| Offset Surface | Creates a copy of faces at a distance along their normals, as a new surface body |
| Offset curve | Adds a 3D curve to the active sketch at a distance from an edge of a face, or from a curve lying on it, measured along the face |
| Midsurface | Creates the surface halfway between each pair of faces of a thin-walled solid that face each other across material, as a new surface body for a shell model (FEA), or a solid where the sewn sheets close up |
| Thicken | Gives a surface body a thickness, turning it into a solid |
| Trim surface | Cuts a surface with a plane, another surface or sketch curves, and keeps the side you pick |
| Untrim | Removes holes from a face, or restores its outer boundary to the surface's natural bounds |
| Extend surface | Lengthens a surface past its edges, by a distance or up to a plane or face; the Law type leaves the edges at an angle you set, trimmed edges too |
| Stitch | Sews surface bodies together along their shared edges, into a solid when they close |
| Unstitch | Separates faces of a body into surface bodies of their own; a solid comes apart into surfaces |
| Reverse normal | Turns faces of a surface body over, so their outside faces the other way |
| Surface fillet | Rounds the seam between two surface bodies with a rolling ball: each surface is cut where the other meets it, the kept pieces are sewn together and the seam is filleted |
| Surface Chamfer | Bevels the seam between two surface bodies: each surface is cut where the other meets it, the kept pieces are sewn together and the seam is chamfered, by one distance, two distances or a distance and an angle |
| Fair surface | Smooths the inside of free-form faces while their edges stay put |
| Match surface | Rebuilds the edge of a surface so it meets another body's edge, with matching tangent or curvature |
| Morph | Deforms a solid or sheet body by mapping a base reference surface onto a target reference surface |
| Make a form | Create a smooth primitive and pull points, edges or faces on its surface |
| Form Surface | Replace a CAD face with an editable surface that keeps its rim |
| Form Pipe | Create a smooth Form along sketch curves or CAD edges |
| Import BLEND Forms | Open supported BLEND mesh objects as editable Forms |
| Export BLEND Forms | Write editable Form cages or a tessellation of the CAD result to a BLEND file |

#### Sheet, plastic

| Tool | Does |
|---|---|
| Tab | Adds a flat piece of material to a sheet from a closed sketch on one of its flat faces, joined into that panel through the sheet's thickness |
| Flange | Adds a flange: a base plate from a sketch, a wall along an open sketch contour, or a bent wall on sheet edges |
| Path Flange | Adds a chain of flanges along a sheet edge, following an open chain of sketch lines |
| Hem | Folds a sheet edge back on itself |
| Fold | Bends a sheet along a sketch line by an angle and radius |
| Unfold | Unfolds all bends of a sheet metal body |
| Refold | Folds an unfolded sheet metal body back up |
| Create Flat Pattern | Creates the flat pattern of a sheet metal body, with its size, cut-outs and bend lines |
| Corner Join | Changes how two adjacent edge flanges meet |
| Convert to Sheet Metal | Turns surfaces into the rule's sheet metal: the faces of a solid or a surface body, with bends at the edges you pick |
| Recognize Sheet Metal | Gives sheet metal behavior to a body that is sheet metal already, such as an import or a shelled part of one thickness: its bends and rolls are found from its faces |
| Perforate | Adds a field of holes over the whole flat sheet, in a staggered or square pattern |
| Press-in Hardware | Cuts the mounting hole of a self-clinching nut, stud or standoff in a sheet and records the hardware on it |
| Sheet Metal Rules | Creates and edits sheet metal rules: thickness, bend radius, K-factor, reliefs and gaps |
| Boss | Adds a screw boss on a face: a post with an optional hole, draft, root fillet and supporting ribs |
| Lip | Adds a lip or a matching groove along the rim of a shelled body (Shell a face open first, then pick the rim around that opening) |
| Rest | Adds a rest on a face: a round or rectangular pad, solid or hollow, with draft |
| Snap fit | Adds a snap-fit hook on a face, with its length, thickness and catch |
| Assign Plastic Rule | Assigns a plastic rule to bodies, so their plastic features take its draft and clearance as defaults |
| Manage Plastic Rules | Creates and edits plastic rules: material, wall thickness, radii, clearance and draft |

#### Weldments

| Tool | Does |
|---|---|
| Frame Member | Places a profile, such as a tube or an aluminum extrusion, along the lines of a frame sketch, one member per line |
| Trim/Extend | Trim or extend frame members to other members, faces, planes, bodies, points or straight lines, with an optional weld gap |
| Rotate Member | Turns one frame member about its own line, by an angle or so a side lies parallel to a line you pick |
| End Cap | Closes the open ends of frame members with plates shaped like the profile's outline |
| Gusset | Adds a flat plate across the corner where two frame members meet, attached to a face of each |
| Mounting Plate | Adds a flat plate to a face of a frame member, with an optional pattern of bolt holes |
| Weld | Add a weld graphic with its sizes and manufacturing settings |

#### Assembly

| Tool | Does |
|---|---|
| New component | Adds a new, empty component to the design, inside the active component unless you choose another parent |
| Insert a design | Inserts another saved design as a component linked to its file, with its solid bodies placed as they are there |
| Joint | Joins two parts at the joint origins you pick and moves the second part into place; the joint type sets how they may still move |
| As-Built Joint | Joins two parts where they already are, without moving either one, and sets how they may still move |
| Joint Origin | Places a named joint origin on a part: at the center of a face or round end, the middle of an edge, a corner or a point |
| Rigid Group | Locks the selected parts together as they are, so they move as one |
| Constrain | Places a part against another by a geometric rule between a reference on each: mate, flush, distance, concentric, tangent and others |
| Drive Joints | Sets a joint's angle or distance and moves the parts with it, within its limits; linked joints and closed loops follow |
| Motion Link | Couples two joints with a ratio and an offset, so driving one moves the other |
| Gear | Links two turning joints with a gear ratio, so driving one turns the other |
| Rack and Pinion | Links a turning pinion to a sliding rack, so the rack moves by the length of pitch circle the pinion rolls through |
| Cam | Links a turning cam to a follower, so the follower slides or swings as the cam's outline passes under it |
| Screw | Links turning and sliding by a pitch, so each turn advances by that distance |
| Capture Position | Keeps the positions of parts you moved by hand, so they become where those parts are |
| Revert Position | Puts parts you moved by hand back where they were, dropping moves that were not captured |
| New Contact Set | Groups two or more parts into a contact set, whose bodies are kept from passing through each other while joints move |
| Enable All Contact | Puts every part of the assembly into one contact set, so no two parts can pass through each other while joints move |
| Enable Contact Sets | Turns contact on for the contact sets you defined, so driven joints and motion studies stop where their parts would pass through each other |
| Disable Contact | Turns contact off, so driven joints and motion studies no longer stop where parts touch |
| Exploded View | Creates an exploded view that pushes the parts away from the assembly's center, or by the moves you set |
| Motion study | Sets joint values at steps along a timeline and plays them back as an animation |
| Motion Trace | Traces the path a point on a part follows while a motion study plays or a joint is driven, and keeps it as a 3D sketch curve when you confirm |
| Bill of Materials | Lists the parts of the design or a component with their counts, by part number, and can save the list as CSV or JSON |
| Configure | Adds parameters, features, materials or appearances as columns of the configuration table |
| Configuration table | Shows the configuration table: one row per variant, one column per parameter or feature, and whether the design still matches the active row |

#### Inspect

| Tool | Does |
|---|---|
| Measure | Measures lengths, distances, angles, areas and radii between what you pick, or the volume and mass of bodies |
| Center of Mass | Shows the center of mass of bodies, each on its own and all together, at uniform density |
| Section Analysis | Cuts the view open along a plane and hatches the cut faces, without changing the model |
| Find interference | Finds bodies that overlap and shows each overlap with its volume |
| Draft analysis | Colors faces by their draft angle to a pull direction, marking those with too little |
| Zebra analysis | Shows black and white stripes reflected on the model's faces |
| Curvature comb | Draws combs along curves, edges or faces whose teeth show how strongly they bend |
| Curvature map | Colors faces by how strongly they curve, red where the radius is small |
| Minimum Radius Analysis | Finds the smallest radius of curvature of curves, edges or faces, and where it is |
| Isocurve Analysis | Draws the isoparametric curves of faces, the grid the surface is built on |
| Environment Map Analysis | Shows the model with a reflective, mirror-like finish |
| Continuity Analysis | Checks how smoothly faces meet along their edges: gaps, kinks or curvature jumps, and shades the seams |
| Accessibility Analysis | Colors the faces a tool can reach from one direction, and those it cannot |
| Component colours | Gives each component its own temporary color, without changing appearances |

#### Insert, sheets

| Tool | Does |
|---|---|
| Insert STEP | Adds a STEP, IGES, FCStd or 3DM file to the design as solid bodies in a new component; an assembly's parts become nested components |
| Insert Mesh | Adds a 3MF, STL, OBJ, PLY or glTF file to the design as mesh bodies in a new component |
| Insert PCB | Brings a printed circuit board into this design as a component of its own, whichever way you have it |
| Insert Point Cloud | Insert a PLY, XYZ or PTS scan as a point cloud alongside the model |
| Insert Fastener | Adds a standard screw, bolt, nut, washer, pin or bearing in the size you pick |
| Insert a picture | Places a PNG or JPEG image on a plane or face as a see-through reference |
| Edit the picture | Changes a canvas: its position, size, angle, opacity, mirroring, visibility or name |
| Decal | Places an image on a planar face of the model, like a sticker |
| Convert to a 2D drawing | Draws front, top, side and pictorial views at their real size in a new drawing |
| Save As Mesh | Saves bodies as an STL, 3MF or OBJ mesh, with the smoothness of curved faces you choose |

## 15. Questions

**The line does not snap to the point I want.** See whether that kind of snapping is on in the status bar. In a crowded drawing switch on only what you need.

**The hatch does not work.** The boundary must be closed. Close small gaps with Trim / extend, or with Fillet and a radius of 0.

**The text of the dimensions is too small or too large.** Set the **overall scale** in `Drawing settings → Dimensions` to the scale of the sheet.

**Something cannot be selected.** Its layer may be locked.

**Some lines are missing on paper.** Printing is switched off for their layer, or it is a construction layer.

**The AI cannot be reached.** Press **Test** under `Settings → AI models` to see the reason. Ollama has to be running first. To use Ollama from the web version, set `OLLAMA_ORIGINS` so that Ollama allows the address of this page; the desktop program does not need that.
