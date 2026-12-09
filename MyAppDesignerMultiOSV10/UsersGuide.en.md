# MyAppDesigner User's Guide

MyAppDesigner is a UI design program. You design screens for apps and websites, link them into clickable prototypes, and hand developers the measurements and code they need. It runs the same way as a desktop app on Windows, macOS and Linux and in a web browser. Frames (screens) sit on an infinite canvas, and you draw shapes, text, vector paths and pictures in them. Auto layout, constraints, components and variants, styles, variables and libraries make up a design system. Interactions and animated transitions run as a prototype. Design files (.fig) made in other design tools open as they are.

The guide follows the order of the work. Menu and command names are written exactly as the program shows them (for example **File › Export › Export as picture…**). If you are new, start with [the tutorial](#the-tutorial).

> 한국어: [UsersGuide.md](UsersGuide.md)

## Getting started

### First start

At the first start the **Welcome to MyAppDesigner** window opens.

![The start screen](docs/tutorial/images/01-welcome.jpg)

| Button | Does |
|---|---|
| **Start the tutorial** | Starts the tutorial, which shows each feature in turn with a sample design |
| **Open the sample** | Opens the first sample design (the travel app) |
| **Later** | Closes the window. The tutorial is always at **Help › Tutorial** (`F11`) |

Turn off **Show this window at start** at the bottom and it no longer opens. To bring it back, turn on **Settings › Start page › Show the welcome window at start**. **Help › Welcome window** opens it at any time.

### Installing

The Windows installer first asks for the installation language, **한국어** or **English**, and that language becomes the program's first language. If MyAppDesigner is already installed, it asks whether to remove that copy completely and install again, and whether to delete the earlier user data (settings, recent files, background picture, window place). A page offers the desktop and Start menu shortcuts. Installing registers `.mapd` (design) and `.mapdt` (template) files with their own icons; double-clicking one opens it in MyAppDesigner.

The macOS (.dmg) and Linux (.deb · .rpm · AppImage) packages register the same file types and icons. Several copies of the program can run at once; a second window opens slightly offset from the first.

### The start page

This is what you see when no design is open (or after the **house** button at the start of the menu bar, `Ctrl+Alt+H`). Open designs stay in their tabs.

![The start page](docs/tutorial/images/02-home.jpg)

| Card | Contents |
|---|---|
| Top | Program name and version, the line "Design app and web screens, prototype them and hand them off.", buttons for the user's guide and the tutorial document |
| **Quick actions** | New design, Open, Import a design file (.fig), Import SVG, Start from pictures, Tutorial, Theme, Language, Settings, About, Exit |
| **New** | The 10 templates ([templates](#a-new-design-from-a-template)) |
| **Recent files** · **Recent folders** | Files and folders opened lately. ✕ removes one, **Clear all** removes them all |
| **Sample designs** | The [48 sample designs](#sample-designs) (12 in each of four groups). Each opens as a new, unsaved design |
| **Moving background** | 24 background animations, a random pick (dice), a background picture, motion speed, automatic change |
| **Screen change effect** | The 3D effect when the screen changes, with speed, motion and depth, and the popup effect |

Every card is a translucent card over the moving background. Drag the handle at a card's top-left to move it (the other cards make room), and drag its bottom-right corner to resize it. Double-click the corner to fit the card to its content. **Arrange** puts the cards back in their first arrangement. **Settings › Start page** chooses what the page shows.

### A new design from a template

![Templates](docs/tutorial/images/03-templates.jpg)

Choose a template tile on the start page or **File › New from template**. A template always opens as a new, untitled design, so the template itself never changes.

| Template | Contains |
|---|---|
| **New design** | One empty page |
| **Mobile app** | Three phone screens and a tab bar |
| **Website** | A landing page on a 12-column grid |
| **Dashboard** | Sidebar, cards, charts and a table |
| **Tablet app** | List and detail on a landscape tablet |
| **Wireframe** | Quick layouts in grey boxes |
| **Design system** | Colour, text and effect styles, button variants |
| **Prototype flow** | A click-through prototype of linked screens |
| **Presentation** | Several 16:9 slides |
| **Social post** | Square and portrait posts |

To keep a design of your own as a template, use **File › Save as template…** (`.mapdt`). Opening a template file also gives a new, untitled design.

### Sample designs

![Sample designs](docs/tutorial/images/04-samples.jpg)

The samples are finished designs with components, styles, variables and prototype links. Open one to see how it is built. Every sample can be played at once with **Play** (`Ctrl+Alt+Enter`): buttons, cards, list rows and tabs go to another screen or open an overlay, back and close icons go back, and swiping a screen left or right goes to the next or previous one. A sample with one screen opens the **Notice (prototype)** frame beside it as an overlay.

There are 48 samples, 12 in each of four groups.

| Group | Samples |
|---|---|
| **Mobile apps** | Travel app · Fitness tracker · Mobile banking · Music player · Food delivery · Messenger · Weather · Recipes · Meditation · To-do list · Social feed · Ride hailing |
| **Web** | Landing page · Admin dashboard · Online shop · Blog · Pricing page · Sign in and sign up · Portfolio · Help centre · Mail · Kanban board · Restaurant · Real estate |
| **Design systems** | UI kit · Colour and type · Form controls · Navigation · Icon set · Alerts and feedback · Button set · Cards · Tables and lists · Chart kit · Spacing and shadows · Avatars and badges |
| **More** | Onboarding prototype · Smartwatch · Tablet reader · Slide deck · Social media set · App store shots · Wireflow · Newsletter · Dialog prototype · TV app · Event poster · Desktop app |

The `samples` folder of the installation holds the same samples as `.mapd` files (`travel.ko.mapd` · `travel.en.mapd` …) and the templates as `.mapdt` files.

## The window

![The design window](docs/tutorial/images/06-sample.jpg)

| Area | Contents |
|---|---|
| Menu bar | House button, the menus (File · Edit · View · Object · Text · Prototype · Help), the open design tabs, panel toggles, window buttons. The menu bar is the title bar: drag it to move the window |
| Toolbar | New · Open · Save · Export · Print, Undo · Redo, the drawing tools, Boolean · Component · Mask · Auto layout, Align · Zoom, Present. On the right: Tutorial · Theme · Language · Settings · About |
| Left panel | The **Layers** tab (pages and the layer tree, open at first) and the **Tools & insert** tab (drawing tools, components, recent items, assets in 14 groups) |
| Canvas | The infinite canvas where frames and layers are drawn and edited |
| Right panel | The **Design** · **Prototype** · **Inspect** · **Variables** · **Comments** · **History** tabs. Properties are always seen and changed in the right panel |
| Bottom panel | List tabs (`Ctrl+J`): **Variables**, **Styles**, **Components**, **Prototype**, **Checks**, **Find**, **Code**, **Export** and **Log** |
| Status bar | The selected layer, pointer position, zoom, current tool, clock |

Toolbar buttons show an icon and a name. The small arrow beside a button opens the other tools or choices of its group. Hovering over a button shows its name, shortcut and description at once.

Drag a panel's edge to change its width or height, and fold it with the button in its header or with `Ctrl+\` (left), `Ctrl+Shift+\` (right) and `Ctrl+J` (bottom). The **scale bar** at the bottom of the canvas shows how many pixels its bar spans at the current zoom, and the rulers mark the pointer with red ticks. The window's size and place and the panel sizes are the same at the next start.

The **bottom panel** lists the whole file. Clicking a row goes to that layer or opens the matching tab of the right panel; changes are made in the right panel.

| Tab | Shows |
|---|---|
| Variables | Collections and the values per mode. Click a row to edit it in the right **Variables** tab |
| Styles | Colour, text, effect and grid styles, applied to the selection |
| Components | Picture, variant set, page and instance count, insert on the canvas |
| Prototype | Flows (▶ plays one), add a screen, and a table of all interactions |
| Checks | Small text, low contrast, empty text, hidden layers, default names, empty frames, missing pictures, layers off screen, broken links, unreachable screens |
| Find | Layer names and text on all pages |
| Code | CSS, SwiftUI, Compose and Tailwind for the selection, with copy |
| Export | Layers with export settings |
| Log | Notices and undo steps |

**Right-click** for a context menu that fits the place: the canvas (add here, recent items, paste, view), one or several layers (align, order, select, group, component, text), tool tiles and assets, and the left, right and bottom panels.

Open designs sit side by side as tabs in the menu bar. Click a tab, or press `Ctrl+Tab` for the next one. A tab with unsaved changes is marked as modified, and closing it asks whether to save.

## Working on the canvas

### Pages

![Pages](docs/tutorial/images/07-pages.jpg)

A design file can have many pages (for example screens, components and explorations). Click a page in the list at the top of the Layers tab to go to it; **+** adds a page. Right-click a page for **Rename page · Duplicate page · Delete page · Move up · Move down**. `PageUp` and `PageDown` go to the previous and next page. Each page has its own canvas colour (the **Page** part of the Design panel when nothing is selected).

### Layers

![Layers](docs/tutorial/images/08-layers.jpg)

The Layers tab shows the frames, groups, shapes and text of the page as a tree, in stacking order (top = front).

- Click a row to select it; `Shift` selects a range and `Ctrl` adds one at a time.
- Drag rows to reorder them or to move them into another frame or group.
- The lock and eye buttons on the right of a row lock and hide it (`Ctrl+Shift+L` · `Ctrl+Shift+H`).
- Double-click a name, or press `Ctrl+R`, to rename.
- The search box at the top filters layers by name. **Collapse all layers** folds the tree.

Each kind of layer (frame, group, section, rectangle, ellipse, vector, text, picture, component, instance …) has its own icon, and auto layout frames show their direction.

### Selecting

![Selecting](docs/tutorial/images/09-select.jpg)

- A click selects the layer under the pointer, even inside groups and frames. `Ctrl`+click selects the frame or group it is in, and `Ctrl`+click again one level further out. With a frame or group selected, dragging inside it moves the whole frame or group, and a click without a drag selects the layer inside. A double-click edits the letters of a text and the points of a vector. To pick the outer frames and groups first as before, turn off *A click on the canvas selects the layer under the pointer* in **Settings › Canvas** (then a double-click goes one level in and `Ctrl`+click picks the innermost layer).
- **Editing a group**: inside a group or frame its border shows as a dashed purple line and a **breadcrumb** (page › screen › group …) appears over the canvas. Clicks then pick layers inside it; click a name in the breadcrumb to go to that level, and **Done** or `Esc` to leave. With a group selected, **Group contents** in the Design tab changes the fill, corners, stroke, text colour, size and font of all its layers at once.
- `Shift`+click adds to and removes from the selection; dragging on empty canvas draws a selection box.
- `Enter` selects the children, `Shift+Enter` the parent, and `Esc` clears the selection.
- **Edit › Select › Select matching layers** (`Ctrl+Alt+A`) selects every layer of the same kind and look on the page.
- **Edit › Find…** (`Ctrl+F`) finds and replaces layer names and text content. Click a result to go to its layer; **Select all matches** selects them at once. It can search every page.

Drag the handles of a selection to resize it, drag just outside a corner to rotate, and press the arrow keys to move by 1 px (`Shift`: 10 px; set in **Settings › Canvas**). Hold `Alt` while dragging to drag a copy, and hold `Ctrl` while dragging to move without snapping. Layers snap to each other while moving and alignment lines appear. Hold `Alt` and hover another layer to see the distance between them. The digit keys `1`…`9` and `0` set the opacity to 10 %…90 % and 100 %.

### Zoom and pan

![Zoom](docs/tutorial/images/10-zoom.jpg)

The mouse wheel scrolls up and down (`Shift`: sideways), and `Ctrl`+wheel zooms around the pointer. Hold `Space` and drag, or drag with the middle button, to pan. In the toolbar's zoom box use the − and + buttons or type a percentage. `Shift+0` is 100 %, `Shift+1` fits everything and `Shift+2` fits the selection. When zooming or panning puts part of the design out of view, **scroll bars** appear by themselves at the bottom and right of the canvas: drag the thumb to move, or click beside it to move a screen at a time.

### Rulers, guides, grids and snapping

![Rulers and grids](docs/tutorial/images/11-rulers.jpg)

- **Rulers** (`Shift+R`) highlight the extent of the selection. Drag from a ruler onto the canvas to add a guide; drag a guide back onto the ruler to remove it.
- **Layout grids** (`Ctrl+Shift+4`) show the columns, rows and grids of frames ([layout grids](#layout-grids)).
- **Pixel grid** (`Ctrl+'`): zoomed in far, a 1 px grid appears.
- **Outline mode** (`Ctrl+Shift+3`) draws only the outlines, which helps to find layers hidden under others.
- **View › Show** turns frame names, comments on the canvas, all prototype links, **Snap to pixel grid** and **Snap to objects** on and off.

## Drawing

### Tools

![The toolbar](docs/tutorial/images/12-tools.jpg)

| Tool | Key | Does |
|---|---|---|
| Move | `V` | Selects, moves and resizes |
| Scale | `K` | Resizes in proportion, together with stroke weights, font sizes and effects |
| Frame | `F` | A frame becomes a screen. Pick a device size (phone, tablet, desktop, watch, social …) in the right panel |
| Section | `Shift+S` | A large area that groups several frames |
| Slice | `S` | A transparent rectangle that marks just an area to export |
| Rectangle · Line · Arrow · Ellipse | `R` · `L` · `Shift+L` · `O` | Basic shapes. The shape group also has Polygon and Star |
| Pen · Pencil | `P` · `Shift+P` | Vector paths and freehand drawing |
| Text | `T` | Text |
| Hand | `H` | Pans the canvas |
| Comment | `C` | Adds a comment on the canvas |
| Screen | `D` | A phone-size screen with a status bar (a click gives 393×852). Starts a flow when there is none |
| Hotspot | | An invisible place to click (for prototype links) |
| Speech bubble | | A vector bubble with a tail |
| Sticky note · Table · Annotation | `N` | A yellow note, a 3×4 table, a note with an arrow |
| Brush · Highlighter | `B` | A thick freehand line, a see-through yellow line |
| Eyedropper | `I` | Fills the selection with the colour of the clicked layer (copies its colour code when nothing is selected) |
| Measure | `M` | Shows the distance and angle between the two points you drag |
| Eraser | `E` | Deletes the layers you drag over |

The **Tools & insert** tab on the left (`Alt+2`) has 66 tools and common commands as small icon tiles, six to a row, in groups (select and view, screens and flows, shapes and drawing, text, notes and import, edit the selection, align and order). Hover a tile for its name and shortcut. **Add screen** (the same size, right of the last one) and **Duplicate screen** are there too.

After drawing a shape the Move tool comes back. Double-click a tool button to keep that tool. Pictures are placed with **File › Import › Place images…** (`Ctrl+Shift+K`) or by dropping files on the canvas.

### Shapes

![Shapes](docs/tutorial/images/13-shapes.jpg)

Drag on the canvas to draw. With `Shift` you get squares, circles and lines in 45° steps; with `Alt` the shape grows from its centre. A plain click places a 100×100 shape.

![Drawing a rectangle](docs/tutorial/images/14-drawRect.jpg)

Afterwards drag the small dots inside the corners to round them (**Independent corners** rounds each corner on its own). In the Design panel an ellipse takes a start angle, a sweep and an inner radius for donuts and pies, a polygon its number of sides, and a star its number of points and inner ratio.

### Text

![Text](docs/tutorial/images/15-text.jpg)

With the Text tool, a click starts one line that grows as you type (**Auto width**), and a drag makes a paragraph of a set width (**Auto height**). With **Fixed size**, **Truncate text** and **Max lines** end overflowing text with an ellipsis (…). While editing, selected letters can be made bold (`Ctrl+B`), italic (`Ctrl+I`), underlined (`Ctrl+U`) or struck through (`Ctrl+Shift+X`), and given their own colour, font and size. Bulleted and numbered lists (`Ctrl+Shift+8` · `Ctrl+Shift+7`) work too. `Esc` ends editing.

### Pen and pencil

![Pen](docs/tutorial/images/16-pen.jpg)

With the Pen, a click places a corner point and a drag a curve point. Clicking the first point closes the path; `Enter` or `Esc` ends an open path. Double-click a vector to edit its points: move points and handles, click a segment to add a point, and double-click a point to switch between curve and corner. Shapes become vectors when you double-click them, so their points can be edited too. The Pencil draws a smooth path as you drag.

Line ends (none, round, square, arrow, triangle, circle, diamond, bar), joins (miter, round, bevel) and dashes are in the stroke part of the Design panel.

### Boolean operations, masks and flatten

![Boolean](docs/tutorial/images/17-boolean.jpg)

Select two or more shapes and choose **Union · Subtract · Intersect · Exclude** in **Object › Boolean** (or the toolbar's boolean button). The result is a boolean group with the original shapes as children, so it can still be edited. **Flatten** (`Ctrl+E`) turns the result into one vector; with several layers selected it merges them into one. **Outline stroke** (`Ctrl+Shift+O`) turns a stroke into a filled shape.

**Use as mask** (`Ctrl+Alt+M`) shows the layers above through the shape of the lowest selected layer.

**Object › Flip** (`Shift+H` · `Shift+V`), **Group selection** (`Ctrl+G`), **Ungroup** (`Ctrl+Shift+G`), **Frame selection** (`Ctrl+Alt+G`) and the stacking order (`Ctrl+]` · `Ctrl+[` · `Ctrl+Shift+]` · `Ctrl+Shift+[`) are in the Object menu too.

## Styling

### The Design panel

The **Design** tab on the right shows the properties of the selection in parts: layer (position, size, rotation, corners), auto layout, constraints and resizing, layer (opacity, blend mode, mask), text, fill, stroke, effects, layout grid and export. With several layers selected you change their common properties at once, and differing values show as **Mixed**. Besides typing, number boxes change when you drag their label (or icon) sideways, with the ▲▼ buttons that show on hover, with the mouse wheel over the box you are editing, and with the up and down arrow keys (`Shift`: ten times), and they take sums such as `10+5`. A colour's swatch opens the colour picker (eyedropper, document colours, My palettes). With nothing selected the panel shows the page background, the document colours and the local styles and variables. **Document colours** shows the colours the file uses as swatches in rows; click one to open the colour picker, and the colour you pick replaces that colour everywhere on every page (fills, strokes and gradients, each keeping its transparency).

### Fill and stroke

![Fill](docs/tutorial/images/18-fill.jpg)

A layer can have several fills and strokes on top of each other. Click a swatch to open the paint window.

- **Solid**, **Linear**, **Radial**, **Angular** and **Diamond** gradients, and **Image** (fill, fit, crop, tile, with exposure, contrast, saturation, temperature, tint, highlights and shadows).
- Colours are typed as HEX, RGB, HSL or HSB, or picked from the screen with the eyedropper. The document colours, colour styles and colour variables are one click away.
- Click the gradient bar to add a stop, drag stops to move them and drag them off to remove them.
- A stroke has a weight, a position (inside, center, outside), dashes, line ends and joins.

**Selection colors** gathers the colours used in the selection; change one and every place using it changes.

### Effects

![Effects](docs/tutorial/images/19-effects.jpg)

Add any number of **drop shadows, inner shadows, layer blurs and background blurs**. A shadow has an offset, blur, spread and colour. The layer's opacity and blend mode (multiply, screen, overlay, difference, hue and others, 16 in all) are in the layer part.

### Typography

![Typography](docs/tutorial/images/20-typography.jpg)

Font (every font installed on the computer), weight, size, line height, letter spacing, paragraph spacing, horizontal alignment (left, center, right, justified) and vertical alignment, case, underline and strikethrough, and lists. `Ctrl+Shift+>` and `Ctrl+Shift+<` change the font size one step at a time.

## Layout

### Auto layout

![Auto layout](docs/tutorial/images/23-autoLayout.jpg)

**Add auto layout** (`Shift+A`) lines up the children of the selected frame in a row or column (with several layers selected it wraps them in a new frame first). In the Design panel you set

- the direction (horizontal or vertical) and **Wrap**, the gap between items (a number, or **Auto** = space between), and the gap between rows;
- the padding (top, right, bottom, left), the alignment (9 cells), **Include strokes** and **Last on top**;
- for each child its **resizing**: **Fixed**, **Hug contents** or **Fill container**, with min and max width and height, and **Absolute position** (taken out of the flow).

The frame grows and shrinks with its content, and dragging a child changes the order. Use it for buttons, lists and cards, whose size follows their content.

### Constraints

![Constraints](docs/tutorial/images/24-constraints.jpg)

Constraints decide what a layer does when its parent frame is resized. Horizontally: **Left · Right · Left and right · Center · Scale**; vertically: **Top · Bottom · Top and bottom · Center · Scale**. You can also click the lines of the small box in the panel. Turn on **Fix position when scrolling** for layers that stay in place while a prototype scrolls.

### Align and distribute

![Align](docs/tutorial/images/25-align.jpg)

**Object › Align** and the align buttons at the top of the Design panel line up the selection left, center or right (`Alt+A` · `Alt+H` · `Alt+D`) and top, middle or bottom (`Alt+W` · `Alt+V` · `Alt+S`). A single layer aligns to its parent frame. **Distribute horizontally** (`Alt+Shift+H`) and **Distribute vertically** (`Alt+Shift+V`) even out the gaps, and **Tidy up** (`Ctrl+Alt+Shift+T`) puts scattered layers in a neat grid.

### Layout grids

Add a **Layout grid** to a frame to see **columns, rows or a grid**. Columns and rows have a count, width, gutter, margin and placement (stretch, start, center, end) and a colour of their own. Dragged layers snap to the grid lines. Grids can be saved as styles too.

## Design systems

### Components

![Components](docs/tutorial/images/26-components.jpg)

**Create component** (`Ctrl+Alt+K`) turns the selection into a reusable main component. Copy the main component, or drag it from the Tools & insert tab, to place an **instance**; change the main component and every instance follows at once.

- **Combine as variants** puts several components into one component set; `property=value` pairs in their names (such as `Size=Large, State=Pressed`) become the variant properties.
- **Component properties**: text, visible (true/false) and instance swap properties are changed right on the instances.
- Every component can have a description.

### Assets

![Assets](docs/tutorial/images/27-assets.jpg)

The **Tools & insert** tab on the left shows, under the tools, the **components** of this file and of the libraries in use, **recent items**, and the **assets** (933, at least 40 in every group) in groups, with pictures. The search box finds tools, components and assets together; click a group's head to fold it. Click a tile to place it in the middle of the view, or drag it to where it should go. Shapes, arrows, emoji and icons are small tiles like the tools, eight to a row; UI, mobile, web, charts, text, pictures, backgrounds, palettes and logos are picture tiles, five to a row; devices show their name, four to a row; every group fills its rows. Hover a tile for its name. **Fold all** and **Open all** beside the search box fold or open every group at once.

**My palettes** holds colour sets of your own. **New palette** opens the palette window; opened with layers selected, it starts with their colours. Give it a name, pick colours (colour box or HEX) or add the selection's colours, and save: it appears as a tile, inserts like the other palettes, and is offered under **My palettes** in the colour picker. Right-click its tile to edit or delete it. Palettes are kept in the settings and stay through a reinstall.

| Group | For example |
|---|---|
| Shapes · Arrows | Heart, cloud, shield, ribbon, speech bubble, curved arrow … |
| UI · Mobile · Web | Button, field, switch, checkbox, card, status bar, tab bar, navigation, pricing … |
| Charts · Devices · Text | Bar, line and donut charts; phone, tablet and laptop frames; heading, body and quote sets |
| Pictures · Backgrounds · Palettes | Illustrations, patterns, gradient backgrounds, colour swatches |
| Logos · Emoji · Icons | Made-up logos, faces, 384 line icons |

Styles are listed and applied in the bottom panel's **Styles** tab.

### Instances and variants

![Instances](docs/tutorial/images/28-instances.jpg)

An instance can override properties such as text, colours, visibility and size, and its overrides stay when the main component changes. In the instance part of the Design panel you

- switch variant properties (size, state …) in their drop-downs,
- replace it with another component with **Swap instance**,
- **Go to main component**, **Reset all changes**, or **Detach instance** (`Ctrl+Alt+B`, which turns it into a plain frame).

Layers inside an instance can be selected with a double-click, and what you change applies to that instance only.

### Styles

![Styles](docs/tutorial/images/21-styles.jpg)

Styles keep colour, text, effect and grid values under a name. The style button in the header of each part of the Design panel applies, creates and detaches styles. Edit a style and every layer using it changes. Deleting a style leaves the layers looking as they did.

### Variables

![Variables](docs/tutorial/images/22-variables.jpg)

In the right **Variables** tab create a **collection** and put **colour, number, string and boolean** variables in it. Add **modes** to a collection (light and dark, or Korean and English) and each variable gets a value per mode; a value can also point to another variable (an alias).

- The variable button beside a box of the Design panel binds a variable to the fill colour, size, corners, gaps, opacity, text, visibility and more.
- Choose a mode for a frame or page and the values inside it switch to that mode (light and dark screens at once).
- The prototype actions **Set variable** and **Conditional**, and working controls (fields, switches, sliders …), change variables for prototypes with state.
- The bottom panel's **Variables** tab lists every variable.
- **File › Export › Export design tokens…** saves the variables as JSON design tokens per mode.

### Libraries

In **File › Libraries…** **publish** the current file as a library, and other files can use its components, styles and variables. Turn on **Use in this file** for a library in the list and it appears in the Tools & insert tab; **Add a design file…** adds a `.mapd` or `.fig` file from disk as a library. Publishing a library again replaces its contents in the list.

## Prototyping

### Interactions

![The Prototype tab](docs/tutorial/images/29-prototypeTab.jpg)

In the **Prototype** tab on the right (`Alt+9`) select a layer and click **Add interaction**, or drag the round dot at a layer's edge on the canvas to another frame.

| Item | Choices |
|---|---|
| Trigger | On click · On double click · On drag · While hovering · While pressing · Mouse enter · Mouse leave · Mouse down · Mouse up · Key press · After delay · Swipe left, right, up, down · Value changes (controls) |
| Action | Navigate · Open overlay · Swap overlay · Close overlay · Back · Scroll to · Open link · Change to (variant) · Set variable · Conditional |
| Animation | Instant · Dissolve · Smart animate · Move in · Move out · Push · Slide in · Slide out, with direction, duration and easing (linear, ease in and out, bouncy …) |

A **Conditional** action picks a screen for when its expression (`{count} > 3`) is true and one for when it is not. An overlay has a position (center, top, bottom, the corners, or where it is drawn), closing when clicking outside, and a background. A frame scrolls inside with **Overflow scrolling** (horizontal, vertical or both), and **Smart animate** moves layers of the same name smoothly from one screen to the next.

### Working controls

Select a layer and pick a kind under **Works as** in the Prototype tab, and people can really use that layer when the prototype runs. No code is written.

| Kind | When it runs | How it is built |
|---|---|---|
| Text field | Click and type (`Enter` ends). The **hint** shows while it is empty; **password** hides the letters | Its first text layer shows what is typed |
| Toggle | Each click switches on ↔ off (checkbox, switch) | A child named `knob` slides; `on` and `check` show only when on, `off` only when off; `box`, `track` or the layer itself takes the on colour. Instances with an on/off variant switch variants |
| Slider | Drag to change the value (**min, max, step**) | `knob` moves, `fill` grows, and a text named `value` shows the number |
| Tabs | Clicking a child selects it (tab bar, segmented control, radio group) | The tab drawn as chosen lends its look to the chosen one and `indicator` moves under it. Pick **panels that follow the tabs** to show one child of that layer per tab |
| Drop-down | Click to open its **items** (separated by commas); the choice is shown | Its first text layer shows the choice |

Pick a variable under **keeps its value in** and the control's value goes into that variable: text bound to it changes at once and conditions use it. A **Value changes** interaction on the control runs each time the value changes. Try it in the samples **Form controls**, **Mobile banking** (the amount slider on the Send screen), **Navigation** and **Onboarding** (swipe through the steps).

### Flows and presenting

![Presenting](docs/tutorial/images/30-play.jpg)

A **flow** is the frame a prototype starts from. Select a frame and click **Add flow from selection**; a page can have one flow per task.

![Flows](docs/tutorial/images/31-flows.jpg)

**Present prototype** (`Ctrl+Alt+Enter`) runs the prototype in a device frame (iPhone 15, iPhone SE, Android, iPad, Desktop, Laptop, Watch, or no frame). Click, type, drag and swipe through it as a user would; switch the flow and the device at the top. Scrolling frames move with the wheel or by dragging, like a finger. The ▶ next to a flow in the bottom panel's **Prototype** tab plays that flow. `R` restarts, `Backspace` goes back and `Esc` closes. Clicking where nothing reacts makes the places that do flash briefly.

The prototype runs in a **separate player window**. It has the main window's theme and title row (minimize, maximize, close) and no system title bar: drag the title row to move it and double-click it to maximize. Drag an edge or the **resize grip** at the bottom right to resize it. The player opens at the actual size (100 %); when the window is smaller than the screen, **scroll bars** appear by themselves. **Fit to window** (shown pressed while on) shrinks the screen to the window instead. The stage takes the theme's colour, unless a background was chosen in the prototype settings. In a narrow window the buttons at the top show only their icons, and the window never gets smaller than it takes to show every button (minimize, maximize and close included). The **status bar** at the bottom shows the current screen's name and size, the device and the zoom. Edits made to the design while it runs show in the player at once, on the same screen. Changing the language or the theme in the main window changes the player window at once. Like a popup window, it opens and closes with the popup effect, which can be chosen for it alone under **Prototype player window** in **Settings › Popups**. The window keeps its position and size for the next run.

### Comments

With the Comment tool (`C`) click on the canvas to leave a comment there. In the **Comments** tab reply, **Resolve** and **Show on canvas**. Resolved comments show only with **Show resolved**. The name on your comments is set in **Settings › General › Your name**. `Shift+C` shows and hides the comments on the canvas.

## Handing off to developers

### The Inspect tab

The **Inspect** tab on the right (`Alt+0`) shows the position, size, colours, fonts and effects of the selection and the styles and variables it uses. In the Inspect tab, hover another layer with a layer selected (in the other tabs hold `Alt`) and the distance between them appears on the canvas. For text it shows the contrast ratio with the background, telling whether it is easy to read.

Code is shown and copied as **CSS, SwiftUI, Compose or Tailwind**. **Copy HTML** and **Copy SVG** are there as well.

### Exporting code and tokens

- **File › Export › Export code (CSS)… · (HTML)…** saves the selection as a CSS file or as HTML with CSS.
- **Edit › Copy as › Copy as PNG · Copy as SVG · Copy as CSS** sends it straight to the clipboard.
- **Export design tokens…** saves the variables as JSON.

## Files

### Design files

![The File menu](docs/tutorial/images/32-fileMenu.jpg)

A design is saved as one `.mapd` file with its pages, layers, pictures, styles, variables, components, prototype, comments and version history. **Save** (`Ctrl+S`), **Save as…** (`Ctrl+Shift+S`), **Save all** (`Ctrl+Alt+S`). In **Settings › General › Auto save** saved files can be saved every 1, 5, 10 or 30 minutes. **Open…** (`Ctrl+O`) opens `.mapd`, `.mapdt`, `.fig` and `.svg` files and pictures; dropping a file on the window works too.

### Opening design files (.fig)

![Design files](docs/tutorial/images/33-designFiles.jpg)

Open `.fig` design files saved by other design tools with **Open…** or **File › Import › Import design file (.fig)…**. Pages, frames, groups, sections, shapes, vectors, text with mixed styles, components and variants, instances with their overrides, pictures, gradients, effects, layout grids, auto layout, constraints, export settings, prototype links and flows, styles and variables (collections, modes, aliases) are carried over. Anything without a counterpart here is left out. The imported design is new and untitled; save it as `.mapd`. The original `.fig` file is not changed.

The `samples` folder installed with the program has example design files, `example.en.fig` (English) and `example.ko.fig` (Korean). They hold a sign-in screen and a home screen (auto layout, cards, chips, a tab bar), Button and Chip components with instances that override their text, and colour variables with light and dark modes, to open, edit and save.

### SVG and pictures

**Import SVG…** turns an SVG drawing into layers with vectors, text and gradients. **Place images…** (`Ctrl+Shift+K`) places PNG, JPEG, WebP, GIF and BMP pictures; choose several and they are placed side by side.

### Export

![Export](docs/tutorial/images/34-export.jpg)

- **Export as picture…** (`Ctrl+Shift+E`) saves the selection, the current frame or the whole page as PNG, JPEG, WebP, BMP, TIFF or SVG, at 1×, 2× or 3×, with a transparent or white background. It shows a preview and the size.
- **Export SVG** and **Export PDF (all frames)**: a vector PDF with one page per frame of the page.
- **Export selection…** and **Export all frames…** save several files into one folder, following the settings (scale, format, suffix) of the **Export** part of the Design panel.

### Printing

![Printing](docs/tutorial/images/35-print.jpg)

**Print…** (`Ctrl+P`) opens a preview window. Set the paper, orientation, margins, size (fit, actual size, percent), centring and background, what to print (all pages, the current page, a range of frames) and a header and footer; leaf through the sheets, then send them to the printer.

### Version history

**File › Save to version history…** keeps the current state under a name inside the file. The **History** tab on the right lists the saved versions: **Restore this version** (the current state is saved as a version first), **Duplicate as new file** and **Delete version**. The same tab shows the recent changes of this session (the undo history).

### Recent files

Recently opened files and folders are in **File › Recent files…**, **Recent folders** and on the start page. A file that has gone is reported when you open it and removed from the list. **Settings › Recent** sets how many are kept. With **Settings › General › Reopen last files when starting** the files that were open come back at the next start.

## Customizing

### Themes

![Themes](docs/tutorial/images/36-theme.jpg)

There are 20 light and 20 dark themes. The toolbar's theme button picks one at random, and the arrow beside it opens the list. In **Settings › Theme** follow the system, or make a **custom theme** with your own colours (copy the current theme's colours, check the text contrast).

### The Settings window

![Settings](docs/tutorial/images/37-settings.jpg)

**Settings…** (`Ctrl+,`) is a window of fixed size with these tabs:

| Tab | Contents |
|---|---|
| **General** | Language, your name (comments), auto save, reopen last files, ask before deleting styles and pages, clock on the status bar |
| **Start page** | Show the start page, the welcome window, the tutorial banner, the recent files, folders, samples, background and effect cards, how many recent files |
| **Theme** | Light and dark themes, follow the system, the custom theme |
| **Font** | Interface font, size, weight, italic and where they apply |
| **Background** | Kind, speed and automatic change of the moving background, a background picture with fit and opacity |
| **Screen change** | The 3D effect when the screen changes, its time, motion and depth, with a preview |
| **Popups** | The effect and speed when popup windows open, a different effect per window |
| **Canvas** | Nudge and big nudge distances, frame names, dropping a layer onto a frame puts it inside, the code language of the Inspect tab |
| **Recent** | The recent files and folders |
| **Shortcuts** | [Every keyboard shortcut](#keyboard-shortcuts) |

**Defaults** puts every setting back as it was at first.

### Language

![Language](docs/tutorial/images/38-language.jpg)

The flag button of the toolbar (`Ctrl+Alt+Shift+L`) switches between Korean and English at once. Menus, panels, help and popups all change together. Samples and templates open in the chosen language too.

### Moving backgrounds and screen changes

Behind the start page and the canvas runs one of 24 background animations on design themes (wireframes, components, prototype, typography, palette, Bézier curves, devices, flows …). **View › Appearance › Change moving background** (`Ctrl+Shift+B`) picks one at random, **Background image…** uses a picture of your own, and **Turn background off** stops it. Changing between the start page and a design plays a 3D transition, and popup windows open with an effect too (menus open at once, without it). Both can be turned off in **Settings**.

## Keyboard shortcuts

On macOS use `Cmd` in place of `Ctrl`. The same list is in **Help › Keyboard shortcuts…** (`Ctrl+Shift+?`).

### Tools

| Keys | Does |
|---|---|
| `V` | Move |
| `K` | Scale |
| `F` | Frame |
| `Shift+S` | Section |
| `S` | Slice |
| `R` | Rectangle |
| `L` | Line |
| `Shift+L` | Arrow |
| `O` | Ellipse |
| `P` | Pen |
| `Shift+P` | Pencil |
| `T` | Text |
| `H` | Hand |
| `C` | Comment |
| `D` | Screen |
| `N` | Sticky note |
| `B` | Brush |
| `I` | Eyedropper |
| `M` | Measure |
| `E` | Eraser |
| `Double-click a tool` | Keep the tool after drawing |

### Canvas

| Keys | Does |
|---|---|
| `Space+drag / middle button` | Pan the canvas |
| `Mouse wheel` | Scroll (Shift: sideways) |
| `Ctrl+wheel` | Zoom in |
| `Ctrl+=` | Zoom in |
| `Ctrl+-` | Zoom out |
| `Shift+0` | Zoom to 100% |
| `Shift+1` | Zoom to fit |
| `Shift+2` | Zoom to selection |
| `PageUp` | Previous page |
| `PageDown` | Next page |
| `Shift+G` | Grid |
| `Shift+R` | Rulers |
| `Shift+B` | Scale bar |
| `Ctrl+Shift+4` | Layout grids |
| `Ctrl+'` | Pixel grid |
| `Ctrl+Shift+3` | Outline mode |
| `Shift+C` | Comments on canvas |

### Selection and editing

| Keys | Does |
|---|---|
| `Double-click` | Go inside a group or edit text and paths |
| `Arrow keys` | Nudge (Shift: big nudge) |
| `Shift+drag` | Move straight, keep proportions, rotate in 15° steps |
| `Alt+drag` | Drag a copy |
| `Ctrl+drag` | Move without snapping |
| `1 … 9, 0` | Opacity 10 % … 90 %, 100 % |
| `Enter` | Select children |
| `Shift+Enter` | Select parent |
| `Esc` | Select none |
| `Ctrl+A` | Select all |
| `Ctrl+Alt+A` | Select matching layers |
| `Ctrl+Z` | Undo |
| `Ctrl+Shift+Z` | Redo |
| `Ctrl+Y` | Redo |
| `Ctrl+X` | Cut |
| `Ctrl+C` | Copy |
| `Ctrl+V` | Paste |
| `Ctrl+D` | Duplicate |
| `Delete` | Delete |
| `Ctrl+R` | Rename |
| `Ctrl+Shift+C` | Copy as PNG |
| `Ctrl+Alt+C` | Copy properties |
| `Ctrl+Alt+V` | Paste properties |
| `Ctrl+F` | Find |

### Objects

| Keys | Does |
|---|---|
| `Ctrl+G` | Group selection |
| `Ctrl+Shift+G` | Ungroup |
| `Ctrl+Alt+G` | Frame selection |
| `Shift+A` | Add auto layout |
| `Alt+Shift+A` | Remove auto layout |
| `Ctrl+Alt+K` | Create component |
| `Ctrl+Alt+B` | Detach instance |
| `Ctrl+Alt+M` | Use as mask |
| `Ctrl+E` | Flatten |
| `Ctrl+Shift+O` | Outline stroke |
| `Shift+H` | Flip horizontal |
| `Shift+V` | Flip vertical |
| `Ctrl+Shift+L` | Lock/unlock selection |
| `Ctrl+Shift+H` | Show/hide selection |
| `Ctrl+Shift+]` | Bring to front |
| `Ctrl+]` | Bring forward |
| `Ctrl+[` | Send backward |
| `Ctrl+Shift+[` | Send to back |
| `Alt+A` | Align left |
| `Alt+H` | Align center |
| `Alt+D` | Align right |
| `Alt+W` | Align top |
| `Alt+V` | Align middle |
| `Alt+S` | Align bottom |
| `Alt+Shift+H` | Distribute horizontally |
| `Alt+Shift+V` | Distribute vertically |
| `Ctrl+Alt+Shift+T` | Tidy up |

### Text

| Keys | Does |
|---|---|
| `Ctrl+B` | Bold |
| `Ctrl+I` | Italic |
| `Ctrl+U` | Underline |
| `Ctrl+Shift+X` | Strikethrough |
| `Ctrl+Alt+L` | Align text left |
| `Ctrl+Alt+T` | Align text center |
| `Ctrl+Alt+R` | Align text right |
| `Ctrl+Alt+J` | Justify text |
| `Ctrl+Shift+>` | Increase font size |
| `Ctrl+Shift+<` | Decrease font size |
| `Ctrl+Shift+8` | Bulleted list |
| `Ctrl+Shift+7` | Numbered list |

### Files, panels and help

| Keys | Does |
|---|---|
| `Ctrl+Tab` | Next design tab |
| `Ctrl+N` | New design |
| `Ctrl+O` | Open |
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save as |
| `Ctrl+Alt+S` | Save all |
| `Ctrl+Shift+K` | Place images |
| `Ctrl+Shift+E` | Export as picture |
| `Ctrl+P` | Print |
| `Ctrl+W` | Close design |
| `Ctrl+Alt+Enter` | Present prototype |
| `Ctrl+\` | Left panel |
| `Ctrl+Shift+\` | Right panel |
| `Ctrl+J` | Bottom panel |
| `Alt+1` | Layers |
| `Alt+2` | Tools & insert |
| `Alt+8` | Design |
| `Alt+9` | Prototype |
| `Alt+0` | Inspect |
| `Ctrl+Alt+H` | Start page |
| `Ctrl+Alt+Shift+L` | Switch language |
| `Ctrl+Shift+B` | Change moving background |
| `Ctrl+,` | Settings |
| `Ctrl+Shift+?` | Keyboard shortcuts |
| `F11` | Tutorial |
| `F1` | About |
| `Alt+F4` | Exit |

## The tutorial

![The tutorial](docs/tutorial/images/42-finish.jpg)

**Help › Tutorial** (`F11`) opens a sample design and guides you through the program in 42 steps. Each step outlines the part of the screen it is about and explains it in a bubble. Move with the **Next** and **Previous** buttons or the arrow keys, and jump to a chapter (start, canvas, drawing, styling, layout, components, prototype, files, customizing, help) from the chapter list. **Auto play** moves through the steps by itself. `Esc` ends the tour.

The same tour with pictures is in **Help › Tutorial document**.

The bar at the top of the user's guide and tutorial document windows has the chapter list, **text size** (− 16px +, 10…32 px, `Ctrl+=` · `Ctrl+-` · `Ctrl+0`), find (`Ctrl+F`), 한국어 · English, print and open in the browser. The text size you pick stays for the next document window.

![The user's guide](docs/tutorial/images/41-tutorialDoc.jpg)

## The web version

The same program runs in a web browser (`cargo xtask serve --open`, or put the web build on any web server). In the web version

- files are opened with the browser's file chooser, and saved straight back to the file where the browser supports it, otherwise as a download;
- settings, recent files and libraries are kept in the browser's storage;
- popups open as floating windows inside the page;
- the list of system fonts is read only when the browser allows it.

## Troubleshooting

| Problem | What to do |
|---|---|
| A `.fig` file does not open | Check that the file is not damaged and is a real design file (the `fig-kiwi` format or a ZIP holding it). The error window gives the reason |
| Fonts look different | When a font used in the design is not on this computer, a similar font is drawn. Install the font and it shows correctly the next time |
| The program is slow | Turn off the moving background in **Settings › Background** (or keep it to the start page), and the effects in **Settings › Screen change · Popups** |
| The window is off screen | The window's place is brought back on screen when the monitors change. If it is still hidden, delete `window-state.json` in the settings folder |
| Pictures are missing on another computer | Pictures are stored inside the `.mapd`, so they travel with it. Library components get their latest contents only with that library turned on |
| Settings back to the start | Click **Settings › Defaults**. Reinstalling with the installer can also delete the user data |

When something goes wrong, the error window says what was being done and what failed. **About…** (`F1`) shows the version, build date and platform.
