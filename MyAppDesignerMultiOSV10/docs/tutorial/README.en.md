# MyAppDesigner tutorial

This document follows the in-app **Tutorial** step by step, with a screenshot of each step taken from the real app (`cargo xtask tutorial docs` makes them again).

## Running the tutorial

- **Start page › Start tutorial**, the **Tutorial** toolbar button, **Help › Tutorial** or **F11**.
- In the card: **Next / Previous** one step at a time, **Auto play** to the end, the chapter list to jump to a chapter, **✕** or **Esc** to stop at any time.
- The tutorial works only in its own sample tab. Your open drawings are not changed, and the theme, language and view settings it changes are put back when it ends.
- A recording of the whole tour: **Start page › Tutorial video** or **Help › Tutorial video** plays it in its own window (chapter marks, speed, full screen). The file is `docs/video/MyAppDesigner-Tutorial.mp4`, made with `cargo xtask tutorial video`.

## Contents

1. [Getting started](#1-getting-started)
2. [The canvas](#2-the-canvas)
3. [Drawing](#3-drawing)
4. [Design properties](#4-design-properties)
5. [Layout](#5-layout)
6. [Components](#6-components)
7. [Prototyping](#7-prototyping)
8. [Files and export](#8-files-and-export)
9. [Customizing](#9-customizing)
10. [Help](#10-help)

## 1. Getting started

### 1. Welcome to MyAppDesigner

Design screens for apps and websites, turn them into clickable prototypes and hand them to developers — on Windows, macOS, Linux and in the browser. This tour shows each part in turn; use Next or the arrow keys.

![Welcome to MyAppDesigner](images/01-welcome.jpg)

### 2. The start page

The house button brings back this start page at any time. Your open designs stay open in their tabs.

![The start page](images/02-home.jpg)

### 3. Templates

Start from a template: a mobile app, a website, a dashboard, a design system and more. Each one opens as a new, untitled design.

![Templates](images/03-templates.jpg)

### 4. Sample designs

Finished sample designs with components, styles, variables and prototype links — open one to see how it is built.

![Sample designs](images/04-samples.jpg)

### 5. A moving background

Choose one of 24 animated backgrounds, a picture of your own, or none. The dice picks one at random.

![A moving background](images/05-background.jpg)

## 2. The canvas

### 6. A design file

This is a sample design. Frames are the screens; everything inside them is a layer. Scroll to pan, Ctrl+scroll to zoom, hold Space and drag to move around.

![A design file](images/06-sample.jpg)

### 7. Pages

A file can have many pages — for example one for screens, one for components and one for explorations. Right-click a page to rename, duplicate or delete it.

![Pages](images/07-pages.jpg)

### 8. Layers

Every frame, group, shape and text is listed here, top to bottom as they are stacked. Drag rows to reorder or nest them; use the lock and eye buttons on the right.

![Layers](images/08-layers.jpg)

### 9. Selecting

Click a layer to select it; double-click to go inside a group or frame. Shift adds to the selection and dragging on empty canvas draws a selection box. The Design panel shows what is selected.

![Selecting](images/09-select.jpg)

### 10. Zoom

Zoom in and out with − and +, type a percentage, or press Shift+1 to fit everything and Shift+2 to fit the selection.

![Zoom](images/10-zoom.jpg)

### 11. Rulers, grids and guides

Rulers (Shift+R) show coordinates; drag from a ruler to add a guide. Layout grids (Ctrl+Shift+4) show the columns of a frame, and the pixel grid appears when you zoom in far.

![Rulers, grids and guides](images/11-rulers.jpg)

## 3. Drawing

### 12. The toolbar

Move (V), Frame (F), shapes (R, O, L), Pen (P), Text (T), Hand (H) and Comment (C). The small arrow next to a tool opens its group.

![The toolbar](images/12-tools.jpg)

### 13. Shapes

Rectangle, line, arrow, ellipse, polygon and star. Hold Shift while dragging for squares, circles and straight angles; Alt draws from the center.

![Shapes](images/13-shapes.jpg)

### 14. Drawing a shape

Drag on the canvas to draw. Afterwards drag the handles to resize, drag just outside a corner to rotate, and drag the small dots inside to round the corners.

![Drawing a shape](images/14-drawRect.jpg)

### 15. Text

Click to type a line that grows as you type, or drag a box for a paragraph. Ctrl+B, Ctrl+I and Ctrl+U style the selected words.

![Text](images/15-text.jpg)

### 16. Pen and pencil

Click to place points and drag to bend the curve; click the first point to close the path. Double-click any vector to edit its points. The pencil draws freehand.

![Pen and pencil](images/16-pen.jpg)

### 17. Boolean operations

Select two or more shapes and combine them: union, subtract, intersect or exclude. The result stays editable until you flatten it.

![Boolean operations](images/17-boolean.jpg)

## 4. Design properties

### 18. Fill and stroke

Layers can have several fills and strokes: solid colors, linear, radial, angular and diamond gradients, and pictures. Click a swatch to open the color picker.

![Fill and stroke](images/18-fill.jpg)

### 19. Effects

Add drop shadows, inner shadows, layer blur and background blur. Effects can be saved as styles and reused.

![Effects](images/19-effects.jpg)

### 20. Typography

Font, weight, size, line height, letter spacing, alignment, case, decoration and lists — every installed font can be used.

![Typography](images/20-typography.jpg)

### 21. Styles

Color, text, effect and grid styles keep a design consistent: change the style once and every layer using it follows.

![Styles](images/21-styles.jpg)

### 22. Variables

Variables hold colors, numbers, text and true/false values, with modes such as light and dark. Bind them to properties and switch modes per frame.

![Variables](images/22-variables.jpg)

## 5. Layout

### 23. Auto layout

Auto layout (Shift+A) arranges children in a row or column with gaps and padding, and frames grow with their content — ideal for buttons, lists and cards.

![Auto layout](images/23-autoLayout.jpg)

### 24. Constraints

Constraints decide what a layer does when its frame is resized: stick to an edge, stretch, stay centered or scale.

![Constraints](images/24-constraints.jpg)

### 25. Align and distribute

Line up the selected layers, spread them evenly, or tidy them into a neat grid.

![Align and distribute](images/25-align.jpg)

## 6. Components

### 26. Components

Turn a layer into a component (Ctrl+Alt+K) and reuse it everywhere. Change the main component and all its instances update.

![Components](images/26-components.jpg)

### 27. Assets

The Assets tab lists the components of this file and of the libraries you use. Drag one onto the canvas to place an instance.

![Assets](images/27-assets.jpg)

### 28. Instances and variants

An instance can override text, colors and visibility, swap to another component, or switch variants such as size and state. Reset brings back the original.

![Instances and variants](images/28-instances.jpg)

## 7. Prototyping

### 29. Prototype

Connect layers to frames with interactions: on click navigate, open an overlay, scroll, change a variant or set a variable, with animated transitions.

![Prototype](images/29-prototypeTab.jpg)

### 30. Presenting

The prototype runs in a device frame. Click through it as a user would; R restarts, Backspace goes back and Esc closes.

![Presenting](images/30-play.jpg)

### 31. Flows

A flow is a starting frame for presenting. A page can have several flows — one per task — and Play starts the one you choose.

![Flows](images/31-flows.jpg)

## 8. Files and export

### 32. The File menu

New, open, save, recent files, templates, import and export are all in the File menu.

![The File menu](images/32-fileMenu.jpg)

### 33. Design files

Designs are saved as .mapd files. Design files (.fig) from other design tools open too, as well as SVG drawings and pictures.

![Design files](images/33-designFiles.jpg)

### 34. Export

Export layers and frames as PNG, JPG, WebP, SVG or PDF at any scale, or copy CSS, SwiftUI, Compose and Tailwind code from the Inspect tab.

![Export](images/34-export.jpg)

### 35. Printing

Print frames or pages with a preview: paper size, orientation, margins and fit.

![Printing](images/35-print.jpg)

## 9. Customizing

### 36. Themes

Choose one of 40 light and dark themes, follow the system, or make your own colors. The button cycles through themes at random.

![Themes](images/36-theme.jpg)

### 37. Settings

Font, size, canvas, nudge distance, autosave, screen transitions and more.

![Settings](images/37-settings.jpg)

### 38. Language

The flag button of the toolbar (Ctrl+Alt+Shift+L) switches between Korean and English at any time. Menus, panels and help change at once.

![Language](images/38-language.jpg)

## 10. Help

### 39. Keyboard shortcuts

Every shortcut is listed here. Most single letters pick a tool.

![Keyboard shortcuts](images/39-shortcuts.jpg)

### 40. About

The About window shows the program's version and build date and the platform it runs on (Windows, macOS, Linux or the web).

![About](images/40-about.jpg)

### 41. The user guide

The user guide explains every feature with pictures. Open it from the Help menu.

![The user guide](images/41-tutorialDoc.jpg)

### 42. You are ready

That is the tour. Start it again from Help → Tutorial whenever you like. Happy designing!

![You are ready](images/42-finish.jpg)

