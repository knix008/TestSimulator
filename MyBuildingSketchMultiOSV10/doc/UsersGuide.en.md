# User’s guide

MyBuildingSketch draws a building once, as a three-dimensional model. Plans, sections, elevations, 3D, schedules and sheets are all views of that model, so moving one wall changes every one of them.

If this is your first visit, start with the [tutorial](Tutorial.en.md). This guide is for looking things up.

## The window

![The program](images/en/window.webp)

- **Top row**: new, open, save, undo, the choice of view (plan, 3D, both), Design with AI, the AI model in use, theme, language, settings, about
- **Tool tabs**: eleven groups by kind of work. The type and the values of the chosen tool stand at the end of its row.
- **Left panel**: `Project` lists levels, elevations, sections, cameras, sheets and scripts. `Library` holds furniture and equipment.
- **Right panel**: the properties of what you have chosen, and what can be done with it. With nothing chosen it shows the project information.
- **Lower panel**: problems, schedules, structure, energy, room loads, areas, issues, versions

Three buttons at the top right fold the panels away. Drag the upper edge of the lower panel to change its height.

### Looking around

| To | Plan | 3D |
|---|---|---|
| move | drag empty space | drag with the right button |
| turn | – | drag empty space with the left button |
| zoom | wheel | wheel |
| see everything | `Home` | `Home` |

Dragging an element moves the element. Hold `Shift` to choose several. A click with the right button shows only the commands that fit the element.

### Shortcuts

`F1` shows the whole list. These are the common ones.

| Key | Does | Key | Does |
|---|---|---|---|
| `W` | wall | `1` `2` `3` | plan, 3D, both |
| `D` | door | `Enter` | close an outline |
| `N` | window | `Esc` | stop drawing |
| `F` | floor | `Del` | delete |
| `R` | roof | `Ctrl+Z` / `Ctrl+Y` | undo / redo |
| `M` | dimension | `Ctrl+S` | save |
| `A` | align | `Ctrl+P` | print |

## The start page and the examples

![The start page](images/en/start.webp)

The start page holds 40 example buildings in groups such as housing, offices, education and health. Click a card to open one. The original stays as it is, so change whatever you like. The same buildings lie as `.mbs` files in the `samples` folder.

![Examples](images/en/examples.webp)

## Architecture

### Walls

- **Wall** joins points. **Box walls** makes four walls from two corners. **Curved wall** draws an arc from its two ends and a point it passes.
- A wall has layers with a material and a thickness each. At corners, layers of the same material run into each other.
- `Gable height` in the properties makes sloping walls. **Stacking and mouldings** makes walls that differ above and below, with mouldings and grooves.

![A curved wall and a spiral stair](images/en/curved.webp)

### Curtain walls

Draw a **Curtain wall** and set its grid in the properties. **Change panels** fills single cells with glass, doors, louvres, stone and more.

![Curtain wall panels](images/en/panels.webp)

### Doors, windows, openings

Click a wall and they are placed. Size, sill height and the side they open to are in the properties. Curved walls take them too.

### Floors, ceilings, roofs

Click the corners of the outline and press `Enter`. A floor can slope or have thicker edges, and **Floor point** makes falls to a drain. Roofs come flat, shed, gable, hip, or with a profile you draw, and take fascias and gutters.

### Stairs, ramps, railings, shafts

Draw a stair from its start to its end. The number of steps follows from the height and the largest riser allowed. Stairs are straight, turning or spiral. A **Shaft** cuts the floors of several storeys at once.

## Structure

Place **Column**, **Beam**, **Brace**, **Footing**, **Beam system** and **Truss**, and add **Rebar** and **Connection** to them.

**Analyse structure** solves the whole building in 3D with finite elements. Columns, beams and braces are frames, and walls that carry are shells. Floors are solved as plates and hand their load to beams, walls and columns. The extra forces of a leaning building (P-delta) are included.

- **Loads:** own weight, the live load of each use, the wind and snow of the place, and earthquake as a response spectrum over the modes, in the combinations of the Korean standard KDS 41. **Load** adds point, line and area loads. **Combinations** holds the factors, the conditions of the place and the soil.
- **Results:** forces and used strength of each member, sagging, drift between storeys, buckling, bending and punching of slabs, and the soil under footings. **Colour in 3D** paints the members by how much of their strength is used.
- **Size the members** gives weak members a size that holds and adds missing footings. One undo takes it back.

![Structural analysis](images/en/frame.webp)

> Materials stay elastic, floors are rigid in their own plane, and concrete has its cracked stiffness. The soil is assumed until you enter it. Timber and steel decks are not checked for strength and are listed as not checked. The analysis does not replace a structural engineer.

## Services

- Draw a **Duct**, **Pipe** or **Tray** yourself, or let **Route a duct** and **Route a pipe** find the way between two points. Fittings appear by themselves.
- **Room loads** works out heating, cooling, fresh air and supply air for each room. **Air outlets** places outlets to match.
- **Connect** joins basins, toilets, air outlets and sprinklers to the nearest line.
- **Size system** sets the sizes from the flow and the pressure loss of the connected runs.
- **Make circuits** divides lights and sockets into circuits of a panel and lists them.
- **Clashes** finds services that run into beams, columns and floors and shows them under **Problems**.

![Loads of each room](images/en/services.webp)

## Rooms and areas

- **Find rooms** finds spaces closed by walls. Draw a **Room line** to divide a space without a wall.
- **Room colours** paints the plan by name, area or room and adds a legend.
- With a **Property line** and areas **From floors**, **Ratios** gives the site coverage and the floor area ratio.
- **All ways out** measures the walk from the farthest corner of each room to a stair or an outside door, and marks rooms beyond the limit in red.

![Room colours](images/en/colours.webp)

![Ways out](images/en/ways.webp)

## Mass and site

Draw a **Mass** and press **Mass to building**: levels, floors and a skin appear at the storey height you give.

![A building from a mass](images/en/mass.webp)

A **Free form** is extruded, blended, lofted or revolved, and can cut other forms away. A **Curtain system** covers sloping and bent faces with glass. **Terrain**, **Height point** and **Level pad** shape the ground and give the earth to cut and to fill.

![Terrain](images/en/terrain.webp)

## Modify

| Tool | How |
|---|---|
| Align | Click the line to align with, then the element to move. |
| Offset | Enter the distance and click a wall or a line. |
| Trim | Click both walls on the side that stays. |
| Extend | Click the line to reach, then the element to lengthen. |
| Split | Click where to divide. |
| Round off | Enter the radius and click two walls. |
| Match | Click the pattern, then the elements to change. |

**Array** repeats in a row, around a point or up the storeys. After changing one copy of a group, **Renew the other copies** brings the rest along. **Divide** cuts walls and floors into the pieces they are built in. **Assembly** puts elements together and can show them alone.

### Holding distances

Choose a dimension and press **Lock the dimension**: the distance stays. A new value moves the wall. In **Globals** you can give values a name and use the name in the **Formulas** of an element or in the height of a level.

![Global parameters](images/en/globals.webp)

## Annotate

There are dimensions, angles, radii, heights, slopes, texts, tags, keynotes, detail lines, hatched areas and revision clouds. **Dimension all** and **Tag all** do a whole level at once. Dimensions and tags follow their elements.

![Annotation](images/en/notes.webp)

## Drawings

### Views

- **Section**: draw a line in the plan. The four elevations are always in the project panel.
- **Callout**: a part of a plan, larger.
- **Drafting view**: a detail drawn from lines and texts, apart from the model.
- **Camera view**: keeps the present 3D view under a name.
- **Legend**: materials, keynotes or types as a drawing.

![A section](images/en/section.webp)

![An elevation](images/en/elevation.webp)

### View rules

**View rules** hides kinds of elements or colours those that meet a rule, for example every wall with more than 60 minutes of fire resistance. Rules can be kept as a template for other views.

![View rules](images/en/looks.webp)

### Sheets and printing

**Make a sheet set** lays out the plan of every level, four elevations and schedules. In a sheet you drag views, set scales and write revisions.

![A sheet](images/en/sheet.webp)

`Ctrl+P` sends the present drawing to the print window; `File → Print all sheets` sends every sheet. In the desktop program you choose the printer, copies, colour and two-sided printing in that window, and can save a PDF.

![The print window](images/en/printing.webp)

## Schedules

Choose a kind in the lower panel. **Make a schedule** sets the columns, formulas such as `width*height/1000000`, filters and order. Cells of your own schedules can be edited, and the model follows. You can also save a CSV file, change it in a spreadsheet and use **Bring CSV back**.

![A schedule of your own](images/en/tablespec.webp)

## Problems

**Problems** in the lower panel gathers what every check and analysis finds in one list. After a change it checks again by itself once you pause, and you can go on drawing meanwhile. The numbers also stand in the bottom line of the window.

| Of | Finds |
|---|---|
| Model | doubled walls, windows beyond their wall, overlapping openings, steep stairs, low railings |
| Structure | weak members, sagging and sway, slabs that punch through, weak soil, columns without support |
| Energy | rooms too hot or too cold, thin insulation, wet glass |
| Services | fixtures without a line, air and water that run too fast, small drains |
| Clashes, exits, site | services in the way, exits too far or missing, site coverage and floor area over the limit |

- Click a line to open it, then an element to go to it in the plan and in 3D.
- **Errors**, **Warnings**, **Hints** and **Of** narrow the list.
- Problems the program can fix carry a button: **Size the members** or **Fit the insulation**.

An empty list is not a building permit. Have the building checked against your code.

![The list of problems](images/en/check.webp)

## Studies

### Energy

Set the place, the windows, the ventilation and the indoor temperatures. Every room is then followed through the 8,760 hours of a year, with the heat stored in walls and floors, the shade of neighbours and eaves, the heat of people, lights and machines, and the loss to the ground. You get heating and cooling by month, the peak load of each room, and where heat comes and goes.

- **Weather file (EPW)…** loads measured weather. Without one, the hours are made from the climate of the place.
- **Fit the insulation** gives outside walls, roofs and windows the insulation that the region asks for.

![Energy](images/en/energy.webp)

### Sun and shadow

Move the day and the time and the shadows move. **Hours on windows** paints each window by its hours of sun.

![Sun and shadow](images/en/sun.webp)

### Section box and explode

Narrow a box from three sides to look inside, or pull the storeys or parts away from each other. What you see can be kept as a view.

![The section box](images/en/cut.webp)

### Walking and rendering

In **Walk** you move with `W A S D`. Remembered places can be played one after another and saved as a video. **Render** adds up the light of sky and sun many times into soft shadows.

![Walking](images/en/walk.webp)

![Rendering](images/en/render.webp)

### Alternatives

Give the use, the floor area and the site. The program makes different shapes and compares them by energy, cost, daylight and open ground. Choose one and build it.

![Alternatives](images/en/alternatives.webp)

## AI

### Designing in words

**Design with AI** turns a description into a new building. The AI only decides the scheme. The program checks that the sizes make sense and builds the walls, rooms, furniture and services itself. Once the building appears, the structural analysis works out the sizes of its members and footings in the background and then puts them into the model. After the first building you can go on asking for changes to the same scheme.

`Manage → Change in words` changes the present building or the chosen elements by a sentence. One undo takes it back.

### Connecting models

![AI models in the settings](images/en/aisettings.webp)

1. Open **Settings** and the AI tab, and press **Add a model**.
2. Choose the service: Ollama, Anthropic, OpenAI, Google Gemini or an OpenAI-compatible server.
3. Enter the key if it needs one and press **Test**. The models you can use are listed.
4. The drop-down at the top chooses among the models you have saved.

Ollama runs on your own computer, so nothing about the building leaves it. With another service, your sentence and the parts of the model it needs are sent there. Keys are kept on this computer without encryption. Mind that on a shared computer.

## Collaborate

- **Live**: several people change one building at the same time, in a room with a name and a key. The desktop program can open rooms on your computer, and so can the web server.
- **Worksets**, **Phases**, **Options**: groups of elements to switch on and off. Show one phase or one option alone.
- **Links**: shows another `.mbs` or IFC building in its place. Elements copied with **Monitor** tell you when the original changes.
- **Compare** and **Merge**: see what is new, gone and changed between two files, and bring together what two people changed.
- **Issues**: a note with the chosen elements and the view. They travel as BCF files.
- **Point cloud**: scans in XYZ, PTS, PLY or LAS as a background.

![Working together](images/en/live.webp)

![An issue](images/en/issue.webp)

## Manage

- **Types**: the layers of walls and floors, the sizes of doors and windows. A change reaches every element of the type.
- **Materials**: colour, surface, conductivity, density and price, used for energy and quantities.
- **Parameters**: fields of your own, such as a contractor or an asset number.
- **Purge**: removes types and materials nothing uses.

![Materials](images/en/materials.webp)

### Making components

Describe a piece by formulas and it changes with its sizes. It appears under `My components` in the library.

![The component editor](images/en/component.webp)

### Visual scripts

Join nodes with lines to do repetitive work: put points on a circle and a column on every point. Change a number and run it again, and the new elements take the place of the old ones.

![A visual script](images/en/script.webp)

## Files

| Format | Open | Save | Contents |
|---|---|---|---|
| `.mbs` | yes | yes | The file of this program, with everything in it. |
| IFC | yes | yes | Walls, doors, windows, floors and other elements. Unknown shapes come as shapes only. |
| DXF | yes | yes | Two-dimensional drawings. Layers can become walls. |
| glTF (GLB), OBJ, STL | – | yes | The shape in 3D |
| CSV | yes | yes | Schedules |
| BCF | yes | yes | Issues |
| XYZ, PTS, PLY, LAS | yes | – | Point clouds |

RVT and RFA are closed formats and cannot be opened. Export an IFC file from the program that made them. Gable walls that go out as IFC and come back keep their shape but lose the properties of a wall.

## Settings

![Settings](images/en/settings.webp)

Choose the language (Korean, English), the theme and the 3D style. **Restore defaults** resets the open tab only. The palette and the flag at the top change theme and language as well.

![A dark theme](images/en/dark.webp)

## The web server

To use the program in a browser without installing it, run one file.

```
MyBuildingSketch-Web --port 8717
MyBuildingSketch-Web --lan --data rooms
```

`--lan` lets other computers of the network in. `--data` names a folder that keeps the rooms of people working together. The server is not made to stand on the open internet. If you need encryption (HTTPS), put a proxy in front of it.

## The command line

`mbs` uses the same engine without a window.

```
mbs info house.mbs
mbs convert house.mbs house.ifc
mbs schedule house.mbs door doors.csv
mbs check house.mbs --strict
mbs check house.mbs --only model,structure
mbs generate "a five-storey brick school" school.mbs
```

`mbs help` lists every command. `--json` gives the answers as JSON.

## When something goes wrong

- The AI does not connect: **Test** in the settings says why. Ollama has to be running and needs at least one model.
- No rooms are found: walls whose ends do not meet leave the space open. Join them with **Trim** or draw a **Room line**.
- A large building is slow: choose a 3D style without lines under `View`, or show **This level only** in the project panel.
- Closing with unsaved work: the program asks first.
