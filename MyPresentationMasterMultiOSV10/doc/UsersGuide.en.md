# MySpeechMaster User's Guide

**MySpeechMaster V1.0.0** creates and presents slides, posters, cards and letters.
It combines the PowerPoint and Keynote feature sets, opens and saves PowerPoint (`.pptx` `.ppsx` `.potx` `.ppt`) and OpenDocument (`.odp`) files, and adds an AI assistant, a database library (storing, sharing, co-authoring), spelling / translation / accessibility checks and an image library.
The same screen runs as a desktop app on Windows, macOS and Linux, and in a web browser. Documents are saved as **`.spch`** files.

New here? Start with the [Tutorial](Tutorial.en.md) (10–15 minutes).

---

## Contents

1. [Install and run](#1-install-and-run)
2. [The screen](#2-the-screen)
3. [Start screen](#3-start-screen)
4. [Document tabs](#4-document-tabs)
5. [New documents](#5-new-documents)
6. [Templates, samples, design themes](#6-templates-samples-design-themes)
7. [Working with slides](#7-working-with-slides)
8. [Text and paragraphs](#8-text-and-paragraphs)
9. [Text effects, WordArt, equations](#9-text-effects-wordart-equations)
10. [Shapes, lines, pen](#10-shapes-lines-pen)
11. [Pictures](#11-pictures)
12. [Image library](#12-image-library)
13. [Tables](#13-tables)
14. [Charts](#14-charts)
15. [SmartArt, icons and more](#15-smartart-icons-and-more)
16. [Media, 3D models, recording](#16-media-3d-models-recording)
17. [Arrange, group, Selection Pane](#17-arrange-group-selection-pane)
18. [Slide master and backgrounds](#18-slide-master-and-backgrounds)
19. [Animations, transitions, Zoom, actions](#19-animations-transitions-zoom-actions)
20. [Slide show, presenter view, Keynote Live](#20-slide-show-presenter-view-keynote-live)
21. [Speaker notes and find](#21-speaker-notes-and-find)
22. [Co-authoring, versions, comments, compare, protection](#22-co-authoring-versions-comments-compare-protection)
23. [Review, language, speech, accessibility, Designer, Coach](#23-review-language-speech-accessibility-designer-coach)
24. [Printing](#24-printing)
25. [Export](#25-export)
26. [File formats](#26-file-formats)
27. [Autosave and recovery](#27-autosave-and-recovery)
28. [Library and sharing](#28-library-and-sharing)
29. [AI assistant](#29-ai-assistant)
30. [Settings](#30-settings)
31. [Keyboard shortcuts](#31-keyboard-shortcuts)
32. [Good to know and limits](#32-good-to-know-and-limits)
33. [Troubleshooting](#33-troubleshooting)

---

## 1. Install and run

### Building the installers

Build the installer for each operating system from the source folder. The finished installer is copied to the project root.

| OS | Command | Result |
|---|---|---|
| Windows | `npm run build:win` | NSIS installer (`.exe`) |
| macOS | `npm run build:mac` | Disk image (`.dmg`) |
| Linux | `npm run build:linux` | `.deb` package and AppImage |
| Web | `npm run build:web` | Static files for a web server |

After installing, start **MySpeechMaster** from the Start menu (or the Applications folder). `.spch` files (and older `.myspeech` files) open in MySpeechMaster; Windows Explorer and Linux file managers show them with their own document icon (a folded-corner page with the slide board and an "SPCH" label).
Several copies of the program may run at once, and one window holds several documents in tabs ([chapter 4](#4-document-tabs)). During development, `npm start` runs the desktop app directly.

### Web version

```bash
npm run web          # http://127.0.0.1:5280/
```

The browser shows the same screen, with these differences:

| Feature | Desktop | Web |
|---|---|---|
| Save | Saves to the file (the previous file is kept as `.bak`) | Saves by downloading the file |
| Print / PDF | Prints straight to the printer, PDF saved as a file | Uses the browser's print dialog |
| Library (database) | SQLite, MySQL, MariaDB, PostgreSQL, MS SQL Server | Browser storage (IndexedDB) |
| Presenter view | Separate window on a second display | Pop-up window (allow pop-ups) |
| Present Online | Phones and PCs on the local network (QR codes) | Other windows of the same browser only |
| Dictate / subtitles | Windows speech recognition | Browser speech recognition or a Whisper server |
| Menus and dialogs | Own windows that can extend past the main window | Shown inside the page |

---

## 2. The screen

![Main window](images/en/main-window.jpg)

| Area | Description |
|---|---|
| **Menu bar** | The **Home** button and the **File · Edit · View · Insert · Format · Arrange · Slide · Animation · Slide Show · Review · AI · Help** menus. The document title is in the middle, and while co-authoring the other people appear as coloured circles. The three buttons at the right end fold and unfold the **Navigator (left panel) · Bottom Panel · Task Pane (right panel)**. |
| **Toolbar** | New, Open, Save, Print, Undo, Redo, **Format Painter**, **New Slide** (▾ layouts), **Layout**, Text Box, Shape, Picture, Table, Chart, SmartArt, Icon, Video, Line, Pen, Bring to Front / Send to Back, Align, Group, the green **Slide Show** (▾ From Beginning, From Current Slide, Presenter View …), Presenter View and the AI menu. At the right: **Next Theme** (▾ app theme list), language (flag), Settings and About. The toolbar is never clipped or wrapped. |
| **Document tabs** | One tab per open document. **+** opens a new tab, **< >** at the right end go to the previous / next tab ([chapter 4](#4-document-tabs)). |
| **Navigator (left panel)** | The **Slides & Outline** section on top (**Slides · Outline · Selection** tabs) and the **Image Library** section below. Drag the divider between them to change their heights (double-click restores them); the fold button on a section's title collapses it. |
| **Editing area** | The slide in the middle. The **rulers** (px) show a hairline that follows the mouse; drag from a ruler to create a **guide**; **smart guides** show alignment while you move objects. |
| **Bottom panel** | **Speaker Notes · Comments · Checker · Version History · Revisions** tabs. |
| **Task Pane (right panel)** | **Format · Animate · Slide · Document · AI · Review** tabs. If not all tabs fit, use `‹ ›` at the right of the tab row. |
| **Status bar** | Slide n / total, selection count, design theme, save location (new document / file / database), a database icon (!) when the library copy is older than the file, AI status, language, save state, view, zoom bar (−, +, fit). |

Drag panel borders to resize them; sizes and folded states come back the next time.

### Properties of the selection

Select anything on the slide (shape, text, picture, table, chart, line, media, icon, 3D model, group) and the Task Pane opens on **Format** with that object's properties (it stays on Animate if you were there). Position, size, rotation, fill, line, text, the type's own options and, in the **Object** box, flip horizontal / vertical, locked and hidden apply at once and can be undone. With several objects selected a change applies to all of them.
With nothing selected you see the current slide's properties: layout, transition and its duration, hide slide, hide master graphics, background, and a summary of the speaker notes with **Edit Notes**.

### View menu

**Normal · Outline · Slide Sorter (Light Table) · Notes Page · Slide Master · Reading View**, **Rulers · Grid · Guides · Snap to Grid · Smart Guides**, the Guides submenu (**Add Vertical Guide · Add Horizontal Guide · Clear Guides**), **Zoom In · Zoom Out · Fit to Window · Actual Size**, **Check Spelling as You Type · Check Grammar**, **Navigator · Bottom Panel · Task Pane · Selection Pane**, **Document Tabs**, **App Theme**, **Language**.

---

## 3. Start screen

Click **Home** in the menu bar (or the Home tab at the left of the tab strip) to see the start screen.

![Start screen](images/en/start-page.jpg)

- **Program card**: name, version, description, a tip (**Next tip**), **User's Guide · Tutorial · New Presentation**.
- **Get Started**: **Blank Presentation, Open… (.spch, .pptx), Import PowerPoint, Library (Database)…, Generate Presentation with AI…, New Poster, New Card, New Letter / Document, Templates, Sample Presentations, Settings…, Recover…**.
- **Recent Files**: grouped under MySpeechMaster documents / PowerPoint files / other files. × removes an entry from the list, **Clear All** empties it (the files themselves stay).
- **Templates**: five in each of 8 categories (Business, Education, Personal, Posters, Cards, Letters & Documents, Events, Creative), grouped under subheadings. Category buttons and the number at the right of each card title show the counts.
- **What You Can Do**: tiles that jump to the main features.
- **Samples**: finished samples in the same 8 categories × 5.
- **Moving Background**: picks the background scene (at the bottom).
- The default order from the top is: program card → Get Started and Recent Files (one row) → Templates → What You Can Do → Samples → Moving Background.
- Top right: **Show the start screen at startup**, **Start Screen Settings** (Settings › Start Screen), **Reset Layout**.

### Moving and resizing cards

Every card, the program card included, moves with the ✥ marker at its top left and resizes with the dotted triangle at its bottom right; double-click the triangle to fit the height to the content. Dropping a card onto others pushes them down. Positions and sizes are saved, and resizing the window never moves or shrinks the cards (a smaller window scrolls). **Reset Layout** puts every card back.

### Moving background

Pick one of 30 scenes on the **Moving Background** card or in **Settings › Start Screen**: four presentation scenes (Stage, Slide Deck, Charts, Spotlight) and 26 general ones (Aurora, Waves, Particles, Constellation, Bubbles, Grid Flow, Flowchart, Starfield, Rain, Snow, Fireflies, Ripples, Code Rain, Hexagons, Orbits, Lava Lamp, Spiral Galaxy, Confetti, Node Network, Ribbons, Fireworks, Sunburst, Clouds, Low Poly, Bokeh, Equalizer). Choose **Animated / Still / Off**, **Another Background** (random), **Change automatically** (never, 30 s, 1 min, 5 min), **Speed** (25–300%), **Background transparency** (0–90%) and **Card transparency** (0–80%); **Defaults** resets them.

![Settings › Start Screen](images/en/settings-start.jpg)

---

## 4. Document tabs

Several presentations can be open in one window. Each open document gets a tab in the strip under the toolbar, with an icon, its title, an unsaved marker (●) and a close button (×, red on hover).

![Document tabs and the New Tab menu](images/en/doc-tabs.jpg)

- Click a tab to switch. Every document keeps its own undo history, selection, current slide, view, zoom and scroll position, file location and library binding.
- The **Home** tab at the left is the start screen.
- The **+** button right after the tabs (`Ctrl+T`) opens **New Blank Presentation, New from Template, Open File, Open from Library, Samples, Start Page**.
- **< >** at the right end go to the previous / next tab. When there are more tabs than fit, the strip scrolls sideways (the mouse wheel works too).
- Opening a file that is already open switches to its tab; opening a file while the current tab is an untouched blank document replaces that tab. Dropping several files, or picking several in the Open dialog, opens each in its own tab.
- Drag a tab to reorder; a middle click closes it. Right-click a tab for **Close Tab, Close Other Tabs, Close Tabs to the Right, Close All Tabs, Save, Save As, Duplicate Tab** (an unsaved copy), **Copy File Path, Show in Folder** (desktop) and the New Tab menu. **View › Document Tabs** has the same commands and a list of the open documents.
- Closing a tab with unsaved changes asks **Save / Don't Save / Cancel**. Closing the window lists every changed document and asks once (**Save All / Don't Save Any / Cancel**).
- **Settings › General › Reopen last documents** (on by default): the next start reopens the tabs, and unsaved documents come back from their recovery copies.
- Slide show, printing and export use the document of the tab in front.

---

## 5. New documents

| Method | Result |
|---|---|
| **File › New Presentation** (`Ctrl+N`) | New tab with the default size (16:9) and design theme from Settings |
| Start screen **New Poster** | Portrait poster (1080×1528) |
| Start screen **New Card** | Landscape card (7×5 in, 1050×750) |
| Start screen **New Letter / Document** | A4 portrait (794×1123) |
| **File › New from Template…** | Start from one of 40 templates |
| **File › New from Word or Outline…** | Slides from the headings of a .docx, .md or .txt file |

![Portrait poster](images/en/poster-portrait.jpg)

![Landscape poster](images/en/poster-landscape.jpg)

![Card](images/en/card.jpg)

![Letter](images/en/letter.jpg)

### New from Word or Outline

**File › New from Word or Outline…** reads a .docx, .md or .txt file: the Title style becomes the title slide, Heading 1 the slide titles, Heading 2 / 3 and list paragraphs bullet levels. Body paragraphs go to the **speaker notes**, become **bullets** or are **skipped**; choose the theme and **new presentation / insert after the current slide** (**File › Import › Slides from Word or Outline…** does the same).

### Slide size

Choose a size in **Slide › Slide Size…**. Landscape and portrait are both supported.

| Group | Sizes |
|---|---|
| Screen | 16:9 (1280×720), 4:3, 16:10, 1:1, 9:16 (portrait) |
| Document | A4 landscape/portrait, Letter landscape/portrait |
| Poster | Poster portrait/landscape, A3 portrait/landscape |
| Card | Card landscape/portrait, Postcard (6×4 in) |
| Custom | Type **Width · Height** |

Under **Content**, choose **Scale** (stretch objects to the new size) or **Fit (keep ratio)**.

![Slide size](images/en/slide-size.jpg)

---

## 6. Templates, samples, design themes

### 40 templates

**Help › Templates** or **File › New from Template…**. 8 categories × 5 (Business, Education, Personal, Posters, Cards, Letters & Documents, Events, Creative). Templates contain the structure and placeholder text; you only replace the content.

![Templates](images/en/templates-gallery.jpg)

### 40 samples

**Help › Sample Presentations**. Finished documents with real content (startup pitch, solar system tour, film festival poster, New Year card, wedding invitation, partnership letter, award certificate, school newsletter, infographic …). They include animations, transitions and speaker notes, so they are good for learning the features.

![Samples](images/en/samples-gallery.jpg)

### 40 design themes

A design theme is the slides' colours, fonts and background. Pick one in **Format › Design Theme**, **Slide › Design Theme**, or the Task Pane's **Document** tab: Basic White, Basic Black, Dusk Gradient, Ocean, Classic, Slate, Showroom, Neon, Paper, Aurora, Chalkboard, Hanji, High Contrast, Tech Dark, Blueprint and more — 40 in all.

The **Document** tab also edits the **theme colours** (bg, text, title, accent1–6, link) and **theme fonts** (heading / body), and shows **Slide Size**, **Document Info** (title, author), **Show Setup**, **Soundtrack** and **Statistics**.

![Design themes](images/en/design-themes.jpg)

> The app theme (screen colours) and the design theme (slide colours) are different. For the app theme see [Settings](#30-settings).

---

## 7. Working with slides

### New slides and layouts

- **New Slide** (`Ctrl+M`): pick a layout from the ▾ next to the toolbar button. Double-clicking the empty part of the slide list also adds one.
- 12 layouts: Title Slide, Title and Content, Two Content, Comparison, Section Header, Title Only, Blank, Picture with Caption, Quote, Big Number, Agenda, Three Photos.
- Change the current slide's layout in **Slide › Layout** or the Task Pane's **Slide** tab; **Reset Slide** puts the placeholders back.
- **Duplicate Slide** (`Ctrl+Shift+D`), **Delete Slide**, **Move Up** (`Ctrl+Shift+↑`) / **Move Down** (`Ctrl+Shift+↓`). You can also drag slides in the list.

![New slide layouts](images/en/new-slide-menu.jpg)

![Slide tab](images/en/slide-tab-layouts.jpg)

### Sections and hiding

- **Slide › Add Section** starts a new section at the current slide. Click a section header to fold / unfold it, double-click it to **Rename Section**; the header's menu has **Rename Section · Remove Section**.
- **Hide Slide**: skipped in the show (dimmed thumbnail, marked number).

### Outline, Slide Sorter, Notes Page

- **Outline**: the Navigator's **Outline** tab shows every slide's title and body as text.
- **Slide Sorter (Light Table)**: all slides in a grid; drag to reorder. Sections and transitions are shown.
- **Notes Page**: the slide and its notes as they print. For **Reading View** see [chapter 20](#20-slide-show-presenter-view-keynote-live).

![Outline](images/en/outline-view.jpg)

![Slide sorter](images/en/sorter-view.jpg)

---

## 8. Text and paragraphs

- Click **Text Box** (`T`), then click the slide to place it or drag to size it. Placeholders take text with one click.
- Double-click a shape to type inside it. Typing while an object is selected also starts editing.
- **Format › Font**: **Bold · Italic · Underline · Strikethrough · Superscript · Subscript · Bigger · Smaller · Clear Formatting**. **Format › Text Alignment**: left · center · right · justify. **Bullets · Numbering · Increase Indent · Decrease Indent** (`Tab` / `Shift+Tab`).
- Task Pane **Format** tab › **Text**: font, size, colour, highlight, bullet and number styles, line spacing, spacing before / after, vertical alignment, autofit, columns, margins, word wrap. **Quick Styles** apply theme colour combinations in one click.

![Text formatting](images/en/text-format.jpg)

### The Font dialog and character formatting

- **Format › Font…**: font, style, size, colour, underline style (single, double, heavy, dotted, dashed, wavy) and colour, strikethrough / double strikethrough, superscript / subscript with offset, small caps / all caps, and a **Character Spacing** tab (expanded / condensed by pt).
- **Format › Change Case** (Sentence case, lowercase, UPPERCASE, Capitalize Each Word, tOGGLE cASE), **Character Spacing** (Very Tight … Very Loose, More Spacing…), **Highlight** (15 colours, none, eyedropper).
- **Format › Replace Fonts…** replaces one font with another in the whole document.
- **Format › Bullets and Numbering…**: bullet / number galleries, size (%), colour, custom character, picture bullets, start at.

### Paragraph, tabs, ruler, text box options

- **Format › Paragraph…**: alignment, indent before text, first line / hanging, spacing before / after, line spacing (single, 1.5 lines, double, exactly, multiple).
- **Format › Tabs…**: left, center, right and decimal tab stops and the default spacing.
- While editing text the horizontal ruler shows the first-line indent (▽), hanging indent (△) and left indent (▭) markers and the tab stops — drag them. Click the lower half of the ruler to add a tab of the kind chosen in the ruler corner; drag a tab off the ruler to remove it. `Tab` inside a paragraph types a tab, at its start it indents.
- **Format › Text Box Options…**: vertical alignment, text direction (horizontal, 90°, 270°, stacked, East Asian vertical), autofit (do not autofit, shrink on overflow, resize shape to fit), internal margins, columns (number and spacing), wrap text in shape.

![Paragraph](images/en/paragraph.jpg)

### Format Painter and eyedropper

- **Format Painter** on the toolbar: click to apply once, double-click to keep applying until `Esc`. Click an object to copy its shape and text formatting; select text being edited to apply the character formatting to it. **Copy Style** (`Ctrl+Shift+C`) → **Paste Style** (`Ctrl+Shift+V`) works too.
- Every colour button's pop-up has an **Eyedropper** that picks any colour on screen (where the system has none you click the slide instead; `Esc` cancels). **Format › Eyedropper** applies it to the fill, line or text colour.

---

## 9. Text effects, WordArt, equations

### Shape styles and effects

The Format tab has **Shape Styles** (42: 7 colours × colored outline, colored fill, light fill, subtle, moderate, intense effect) and **Effects** (shadow: 9 outer, 9 inner, 5 perspective; glow; soft edges; 9 reflections; **3-D Format**: 12 bevels, depth, contour, material, lighting, angle; **3-D Rotation**: parallel / oblique / perspective presets plus X/Y/Z and perspective).

### Text effects and WordArt

Select an object with text and open **Format › Text Effects** (or **Text Effects** in the Format tab): 20 **WordArt styles**, **Text Fill** (solid, gradient, picture, none), **Text Outline**, shadow, glow, reflection, bevel, 3-D rotation and **Transform** (33 warps: arch, circle, button, waves, inflate, deflate, slant, chevron, triangle, can, curve, fade, cascade, ring, stop …, with an **Amount** slider). Transformed text bends glyph by glyph along the path; while you edit it shows as plain text. **Insert › WordArt** adds large decorative text directly.

![Text effects](images/en/text-effects.jpg)

### Equations

**Insert › Equation** (or the equation section of the Format tab) opens the equation editor.

- The structure buttons at the top (**Fraction · Script · Radical · Integral · Large Operator · Bracket · Function · Accent · Limit and Log · Operator · Matrix · Built-in Equations**) open galleries; the structure goes into the LaTeX box at the caret, and the caret moves into the first empty `{}`.
- The symbol palette below (Basic Math, Greek, Letter-like, Operators, Arrows, Relations, Geometry) inserts symbols.
- The preview follows your typing; choose size, colour, style (Professional = display / Inline) and alignment.
- Built-ins: area of a circle, binomial theorem, expansion of a sum, Fourier series, Pythagorean theorem, quadratic formula, Taylor expansion, trig identities 1 and 2.
- Double-click an equation on the slide to edit it again. With an equation selected, the Format tab shows its LaTeX, the structure buttons, size, colour and style.
- Saved to PowerPoint, equations become Office Math (OMML) and stay editable there.

![Equation editor](images/en/equation.jpg)

### Ink Equation

**Insert › Ink Equation…** (or **Ink Equation…** in the equation editor): write the equation with the mouse or a pen and press **Recognize**; the provider of Settings › AI reads the picture into LaTeX. Ollama needs a model that can read images (llava, llama3.2-vision, qwen2.5vl, gemma3 …). When the chosen model cannot, another installed vision model is used; when none is installed you are told what to install. Claude works as it is. Correct the result if needed and press **Insert**.

---

## 10. Shapes, lines, pen

- **Insert › Shape** or the toolbar shape button: Basic Shapes, Block Arrows, Flowchart, Stars and Banners, Callouts, Equation Shapes — 115 shapes. Pick one, then drag on the slide.
- Yellow handles change the shape (corner radius, arrow width …); the round handle on top rotates. `Shift` keeps the ratio, `Alt` resizes from the centre.
- **Format** tab: **Fill** (none / solid / gradient / picture), **Line** (colour, width, dash), **Change Shape**, **Shape Styles**, **Effects** ([chapter 9](#9-text-effects-wordart-equations)).
- **Insert › Line**: **Line · Arrow · Double Arrow · Elbow Connector · Curved Connector**. Drop a connector end on a shape's connection point and it follows the shape. Choose the start / end arrowheads.
- **Pen (Freeform)** (`P`): draw freely with the mouse; the stroke becomes a freeform shape.

![Shape menu](images/en/shape-menu.jpg)

![Shapes and lines](images/en/shapes-lines.jpg)

### Merge Shapes, Edit Points, Break Apart

- Select two or more shapes and choose **Format (or Arrange) › Merge Shapes › Union · Combine · Fragment · Intersect · Subtract**. The result is a freeform with the formatting (and text) of the first shape picked; Subtract removes the others from the first one.
- **Format › Edit Points**: drag points, click a segment to add a point, `Ctrl`+click a point to delete it; right-click a point for smooth / straight / corner point, add / delete point and open / close path; `Esc` ends.
- **Format › Convert to Freeform**, and **Break Apart** (Keynote) splits a shape made of several parts into separate shapes.

---

## 11. Pictures

- **Insert › Picture…**: PNG, JPEG, GIF, WebP, SVG and more. You can also drop or paste a file onto the slide. A picture placeholder takes the picture in its place.
- **File › Import › Images as Slides…**: one slide per picture.
- Select a picture: the Format tab shows the **Picture** tools (Corrections, Color, Artistic Effects, Transparency, Remove Background, Instant Alpha, Set Transparent Color, Picture Styles, Picture Border, Picture Effects, Crop, Edit Mask, Compress Pictures, Change Picture, Reset, Save as Picture) and the **Adjust Picture** sliders (sharpness, brightness, contrast, saturation, temperature, transparency, recolor, artistic effect and intensity). The same commands are in **Format › Picture** and the picture's right-click menu.
- Nothing changes the original picture: **Reset Picture** brings it back.

![Adjust picture](images/en/picture.jpg)

### The Format Picture window

The tool buttons open the **Format Picture** window. Its galleries are drawn from your picture and apply with one click (undoable); the right side has a large preview and the fine sliders.

![Format Picture window](images/en/picture-format.jpg)

| Tab | Contents |
|---|---|
| **Corrections** | Sharpen / Soften (−100..100 %) presets, 5 × 5 Brightness / Contrast grid (−40..+40 %) |
| **Color** | Saturation (0..400 %) and Color Tone (4,700..11,200 K) presets, 21 Recolor presets (Grayscale, Sepia, Washout, Black and White 25/50/75 %, duotones), **More Variations**, **Set Transparent Color** (click a colour in the picture; Tolerance slider) |
| **Artistic Effects** | 22 effects (Marker, Pencil Sketch, Line Drawing, Chalk Sketch, Paint Strokes, Watercolor Sponge, Film Grain, Mosaic Bubbles, Glass, Pastels Smooth, Glow Edges …) and **Intensity** |
| **Transparency** | The whole picture's transparency |
| **Crop** | Crop, aspect ratio, fill / fit, corner radius |
| **Picture Styles** | 32 styles (Simple Frame, Beveled Matte, Metal Frame, Drop Shadow, Rotated, Perspective Shadow, Soft Edge, Thick Matte, Metal Oval …) drawn with your picture |

**Picture Border**: colour, weight, dashes, compound type (Double, Thick Thin, Thin Thick, Triple). **Picture Effects**: 12 presets, shadow (outer / inner / perspective), reflection, glow, soft edges, bevel, 3-D rotation.

### Remove Background and Instant Alpha

- **Remove Background** (PowerPoint style) detects the foreground automatically and shows in magenta what goes. Fix it with **Mark Areas to Keep** (green pen) and **Mark Areas to Remove** (red pen); **Redraw Rectangle** limits the subject. **Keep Changes** applies, **Discard All Changes** removes the background removal.
- **Instant Alpha** (Keynote style): on the slide, press on a colour and drag — the farther you drag, the more similar colour goes (magenta preview); `Alt`-drag removes that colour everywhere. Use **Reset · Done** on the bar or `Esc`.

![Remove Background](images/en/remove-background.jpg)

### Crop

- **Crop**: drag the black crop handles, drag inside to move the picture, then click **Crop** again to finish.
- **Crop to Shape** (every shape), **Aspect Ratio** (1:1, 2:3, 3:2, 3:4, 4:3, 3:5, 5:3, 4:5, 5:4, 16:9, 9:16, 16:10, 10:16), **Fill** (covers the box), **Fit** (whole picture inside), **Edit Mask** (Keynote: move / resize the picture inside its mask).

![Crop](images/en/picture-crop.jpg)

### Compress, change, reset, save as picture

- **Compress Pictures…** re-encodes pictures for a resolution (HD 330, Print 220, Web 150, E-mail 96 ppi, default 220 ppi); **Delete cropped areas** really removes cropped parts; untick **Apply only to selected pictures** for every picture of the document.
- **Change Picture…** swaps the picture but keeps size, position and formatting. **Reset Picture** discards all formatting; **Reset Picture & Size** also resets crop and size.
- **Save as Picture…** (right-click menu, Format › Picture): the selected objects (groups too) as PNG, JPEG or SVG, scale 1–4×, transparent background for PNG; with nothing selected the current slide. SVG is real vector output — shapes, lines, text, tables, charts and icons become SVG shapes and text (only pictures are embedded images).

### Photo Album

**Insert › Photo Album…**: add pictures with **File/Disk…**, reorder / remove, rotate, change brightness and contrast; **New Text Box** inserts a text slot. Choose the picture options (captions below all pictures, all pictures black and white), picture layout (fit to slide, 1 / 2 / 4 pictures, with title), frame shape and theme, then **Create** — a new document opens in a new tab. In that document **Insert › Edit Photo Album…** reopens the window; **Update** rebuilds only the album slides (slides you added yourself stay).

![Photo Album](images/en/photo-album.jpg)

### Screenshot

**Insert › Screenshot**: on the Windows desktop the open windows of other programs are listed with previews; click one to insert its picture. **Screen Clipping…** hides this program, captures the whole screen and lets you drag the region to insert. On the web and other systems the browser's screen picker chooses a screen, window or tab, then the same clipping view inserts it.

---

## 12. Image library

The **Image Library** section at the bottom of the Navigator holds 648 original pictures in 22 categories, including 120 emoticons (people & business, office & education, charts, nature, weather, seasons & holidays — New Year 2027, Seollal, Chuseok, Christmas, birthdays, weddings — food, travel, animals, science, medical, sports, music & arts, badges & stamps, frames & borders, backgrounds, arrows & callouts, dividers, stickers and one-colour icons). All of them were drawn for this program.

![Image library](images/en/image-library.jpg)

- Pick a category (with its picture count), **Favorites** or **Recently Used** from the button at the top.
- Type a Korean or English name or keyword (e.g. heart, 케이크, new year) in the search box.
- Click a picture to insert it in the middle of the slide, or drag it onto the slide to drop it where you want. Clicking a background sets it as the current slide's background.
- Right-click menu: **Insert on Slide, Insert as Editable Shape** (one-colour icons — the fill colour can be changed), **Set as Slide Background, Add to / Remove from Favorites, Copy** (then Paste).
- Inserted pictures are normal pictures, so all picture formatting works on them.
- **Insert › Image Library…** opens the Navigator and the library and puts the cursor in the search box. Rows are always full; a search result's last row widens its pictures so there are no empty slots.
- Drag the divider above it to change its height; fold it with the button on its title (or double-click the title). Sizes and folded states are remembered.

---

## 13. Tables

- **Insert › Table…**: choose the number of **rows · columns**.
- Double-click a cell to type; `Tab` moves to the next cell.
- **Format** tab › **Table**: **Header Row · Banded Rows · First Column**, accent **colour**, **border** colour and width, **cell fill**, **Insert Row Above · Insert Row Below · Insert Column Left · Insert Column Right · Delete Row · Delete Column · Merge Cells · Split Cell**.

![Table](images/en/table.jpg)

---

## 14. Charts

- **Insert › Chart**: Column, Bar, Line, Area, Pie, Doughnut, Scatter, Radar.
- **Format** tab › **Chart**: **type, chart title, legend** (bottom / right / top / none), **data labels, stacked, gridlines**, colours per series.
- **Edit Data…** (or double-click the chart): a table editor. The first row holds the series names, the first column the categories. **Add Row · Add Series · Delete Last Row · Delete Last Series**. Paste a table copied from Excel to fill it at once.
- Charts saved to PowerPoint carry their Excel data, so PowerPoint's "Edit Data" works.

![Chart data](images/en/chart-data.jpg)

![Chart formatting](images/en/chart-format.jpg)

---

## 15. SmartArt, icons and more

- **SmartArt Diagram**: List, Process, Cycle, Hierarchy, Pyramid, Matrix, Timeline, Venn. Type the **items (one per line)** and they are drawn with theme-coloured shapes. The result is a group you can ungroup and edit.
- **Icon…**: 192 line icons. Search with the **Search** box and change the colour in the **Format** tab. For more pictures use the [image library](#12-image-library).
- **Hyperlink…** (`Ctrl+K`): web address, slide (number), next, previous, first, last, end show. **Remove Link** deletes it.
- **Comment** ([chapter 22](#22-co-authoring-versions-comments-compare-protection)), **WordArt**, **Equation**, **Ink Equation…** ([chapter 9](#9-text-effects-wordart-equations)), **Symbol…**, **Date & Time**, **Slide Number**.

![Insert SmartArt](images/en/smartart.jpg)

![SmartArt result](images/en/smartart-result.jpg)

![Icons](images/en/icons.jpg)

---

## 16. Media, 3D models, recording

**Insert › Video › Video…** / **Insert › Audio › Audio…**: MP4, WebM, MP3, WAV, OGG and more. The files are stored inside the document.

### Playback options

Select a video or audio clip and the Format tab shows a **Playback** section.

![Audio playback options](images/en/media-playback.jpg)

- **Trim…**: drag the green and red handles on the waveform (audio) or filmstrip (video) to set start and end, and preview the result.
- **Start**: **In Click Sequence / Automatically / When Clicked On**. Click sequence adds a *Play* entry to the animation list.
- **Volume** (Low, Medium, High, Mute), **Fade In / Fade Out** (seconds), **Play Full Screen**, **Hide While Not Playing**, **Loop until Stopped**, **Rewind after Playing**.
- Audio: **Play Across Slides**, **Hide During Show** and the **Play in Background** style.
- In the editor a playback bar (play/pause, seek, volume) appears under the selected clip; in the show the same bar appears when the pointer is over a video.

### Bookmarks, captions, poster frame, video format

- Pick a position on the playback bar and press **Add Bookmark at Playhead** (yellow marks on the bar). In the show, passing a bookmark runs the animations triggered by it.
- **Insert Captions…**: a WebVTT (.vtt) or SRT file; captions show in the editor and the show.
- **Poster Frame**: Current Frame, Image from File or Reset — used by thumbnails, export and print.
- **Video Format**: shape (oval, rounded rectangle …), border colour / width, corner radius.

### Record Audio, Screen Recording, Live Video

- **Insert › Audio › Record Audio…**: choose the microphone, watch the level meter, press **Record** (Pause / Resume as needed) and **Stop**. Listen, name it and press **Insert**.
- **Insert › Screen Recording…**: **Select Screen** picks a screen, window or tab; **Select Area** lets you drag the part to record. Choose audio, microphone and pointer, then Record → Stop → **Insert** (a video). Keep the app window open while recording an area.
- **Insert › Video › Live Video (Cameo)…**: choose the camera and mirroring; the camera object shows the live feed in the editor and the show. The Format tab changes the camera, shape (oval by default), border and **Snapshot as Placeholder**; thumbnails, export and print use the placeholder picture.

![Record Audio](images/en/record-audio.jpg)

### 3D models

**Insert › 3D Model…** (.glb .gltf .obj .stl .fbx, or drop the file).

- Drag the 3D rotate handle in the middle to turn the model. With **Pan & Zoom** on, drag inside the frame to move it and drag the magnifier handle up / down to zoom.
- The **3D Model Views** gallery (16 presets: Front, Back, Top, Isometric …), X/Y/Z rotation and zoom fields, **Reset View**, **Change Model…**, colour.
- The Animate tab has **Arrive · Turntable · Swing · Jump & Turn · Leave (3D)**.
- Models with built-in (glTF / FBX) animations get a **Model Animation** section: play, loop, scene and speed — played in the editor, the show and movie exports.
- Thumbnails, export and print use a snapshot of the current view.

![3D model](images/en/model-3d.jpg)

### Record Slide Show

**Slide Show › Record Slide Show › Record from Current Slide / Record from Beginning**. In the recording window choose the microphone and camera, press **Record**, then →/`Space` for the next build or slide and ← for the previous one. Pen, highlighter, laser pointer, eraser and colour are recorded with their timing. Pause / Resume, **Retake Slide**, and clear the recording of this slide or of all slides. **Save and Close** stores narration, camera, ink and timings per slide. With **Use Recorded Timings and Narrations** on, the show plays them automatically; in the presenter view `M` turns narration off / on. **Clear Recording** removes them.

### Soundtrack

**Insert › Audio › Soundtrack…**, **Slide Show › Soundtrack…** or **Soundtrack** in the Document tab (Keynote style). Choose **Off / Play Once / Loop**, add audio files to the playlist and reorder them. It plays from the start of the show across all slides and is mixed into the movie export.

![Soundtrack](images/en/soundtrack.jpg)

---

## 17. Arrange, group, Selection Pane

The **Arrange** menu (applies to all selected objects):

| Command | Shortcut |
|---|---|
| Bring to Front / Bring Forward | `Ctrl+Shift+]` / `Ctrl+Alt+]` |
| Send Backward / Send to Back | `Ctrl+Alt+[` / `Ctrl+Shift+[` |
| Align: Left · Center · Right · Top · Middle · Bottom, **Align to Slide / Align Selected Objects** | — |
| Distribute: Horizontally · Vertically (3 or more) | — |
| Group / Ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Merge Shapes | — |
| Rotate Right 90° · Rotate Left 90° · **Rotate by Degrees…** · Flip Horizontal · Flip Vertical | — |
| **Size and Position…** | — |
| Lock / Unlock | `Ctrl+Alt+L` |
| Hide Object · Show All Objects | — |
| **Selection Pane** · **Edit Alt Text…** | `Alt+F10` · — |

- **Size and Position…**: height, width, rotation, scale (%), lock aspect ratio, relative to the original picture size, position from the top-left corner or the centre.
- **Edit Alt Text…**: a description for screen readers and **Mark as decorative**.
- Locked objects cannot be selected by clicking. Arrow keys nudge by 1 px (`Shift`: 10 px).

![Arrange menu](images/en/arrange-menu.jpg)

### Selection Pane

The Navigator's **Selection** tab (**View › Selection Pane**, `Alt+F10`) lists the slide's objects front first: click to select (`Ctrl` / `Shift` add), double-click to rename, the eye shows / hides, the lock locks, drag rows to change the stacking order. Groups are an expandable tree, with **Show All / Hide All**.

![Selection Pane](images/en/selection-pane.jpg)

---

## 18. Slide master and backgrounds

- **View › Slide Master**: edit the decoration shown behind every slide (logo, bands, footer) and the master background; the same command closes it. **Hide Master Graphics** hides the decoration on one slide.
- **Format › Format Background…**: turn off **Use theme background** and choose **Solid · Gradient · Picture · Dynamic**. **Apply to All** gives every slide the same background.

![Slide master](images/en/slide-master.jpg)

![Format background](images/en/background.jpg)

### Dynamic backgrounds

**Slide › Dynamic Background** (or Slide tab › Background › **Dynamic**): 14 styles (gradient flow, waves, bokeh, aurora, particles …), three colours and a speed. They move in the show; the editor, thumbnails and exports use a still frame.

![Dynamic background](images/en/dynamic-background.jpg)

---

## 19. Animations, transitions, Zoom, actions

### The Animate tab and the Animation Pane

Select an object and open the Task Pane's **Animate** tab. The top picks **Entrance · Emphasis · Exit · Motion Paths** (Basic / Subtle / Moderate / Exciting / Keynote builds); hovering a tile previews it. **More Entrance Effects… / More Emphasis Effects… / More Exit Effects… / More Motion Paths…** in the Animation menu show the same lists.

Below is the **Animation Pane** (**Animation › Animation Pane**): the click sequence and trigger sequences with timeline bars (drag = delay, drag the right edge = duration), `Ctrl` / `Shift` multi-select, drag to reorder, and the ▾ menu (On Click / With Previous / After Previous, Effect Options, Timing, Play From). **Preview** plays the slide; **Remove All Animations on Slide** clears them. A ★ next to a thumbnail marks a slide with animations.

![Animations](images/en/animations.jpg)

### Effect Options

Double-click a row or choose **Animation › Effect Options…** (**Timing and Triggers…**).

- **Effect**: direction / variant, smooth start / end, bounce end, sound, after animation (dim to colour, hide, hide on next click), animate text by word / letter (+ % delay).
- **Timing**: start, delay, duration, repeat (n / until next click / until end of slide), rewind, triggers (click on an object, media bookmark).
- **Text Animation**: group by paragraph level, all at once, automatically after, attached shape, reverse order. **Chart**: by series / category / element.

![Effect Options](images/en/effect-options.jpg)

### Animation Painter and motion paths

- **Animation Painter** (`Alt+Shift+C`), then click another object to copy the animations.
- Motion paths: 30 presets or a **Custom Path** (line / curve / freeform / scribble). Paths show on the slide (green start, red end); drag to move, **Edit Points · Reverse Path Direction · Lock Path**.

### Transitions and Morph (Magic Move)

Task Pane **Slide** tab (and under the Animate tab) › **Transition**, or **Animation › All Transitions…**. Choose from **Subtle / Exciting / Dynamic Content / Keynote**, previewed on hover. Shred, Fracture, Crush, Origami, Page Curl and others are drawn with WebGL. Set **Effect Options, Duration, Sound** (loop until next sound) and **Advance** (on click / after a time), then **Apply to All**.

**Morph (Magic Move)**: duplicate a slide, move objects or change their size, rotation, colour or transparency on the copy, and set the copy's transition to **Morph** — the show then glides between the two slides. Objects pair up when one was duplicated from the other or when they have the same **name**. In **Effect Options** choose **Objects / Words / Characters**: with Words or Characters, text pairs up word by word or letter by letter and slides into place; unmatched words fade in or out.

![Transitions](images/en/transitions.jpg)

![Morph by word](images/en/tut-19-morph-words.jpg)

### Zoom

**Insert › Zoom**: **Summary Zoom…** (sections at the chosen slides + a summary slide), **Section Zoom…**, **Slide Zoom…**. The Format tab sets the target, Return to Zoom, the zoom transition and its duration, Zoom Background and the picture. Clicking it in the show zooms in and comes back.

![Summary Zoom](images/en/zoom-summary.jpg)

### Action Settings and Action Buttons

**Insert › Action Settings…**: for **Mouse Click** and **Mouse Over** — hyperlink (next / previous / first / last / last viewed / end show / custom show / slide / URL / other file), run program (desktop), sound, highlight click. **Insert › Action Buttons** adds one of 12 buttons (Back or Previous, Forward or Next, Beginning, End, Home, Information, Return, Video, Document, Sound, Help, Custom) and opens Action Settings.

![Action Settings](images/en/action-settings.jpg)

---

## 20. Slide show, presenter view, Keynote Live

| Command | Shortcut |
|---|---|
| From Beginning | `F5` |
| From Current Slide | `Shift+F5` |
| Presenter View | `Alt+F5` |

![Slide show](images/en/slide-show.jpg)

### Keys during the show

| Key | Action |
|---|---|
| `→` `↓` `Space` `Enter` `PageDown` `N` / click | Next (one animation step or the next slide) |
| `←` `↑` `Backspace` `PageUp` `P` | Previous |
| `Home` / `End` | First / last slide |
| number + `Enter` | Go to that slide |
| `G` or `-` | See all slides |
| `+` / `Ctrl`+wheel | Zoom in (drag to pan) |
| `B` or `.` / `W` or `,` | Black / white screen |
| `Ctrl+P` / `Ctrl+I` / `Ctrl+E` | Pen / highlighter / eraser |
| `L` | Laser pointer |
| `E` | Erase all ink |
| `Ctrl+M` | Show / hide ink |
| `J` | Subtitles on / off |
| `F1` or `?` | Key help |
| `Esc` | Turn off pen / laser; again to end the show |

The right-click menu has the same commands plus ink colours, last viewed and custom shows. Ink you keep at the end becomes freeform objects.

### Presenter view

![Presenter view](images/en/presenter-view.jpg)

Current slide, **next slide** (next build preview), **notes** (text size), elapsed time (**pause · reset**), clock, all slides, zoom, black screen, subtitles, pen and laser. On the desktop with two or more displays, the audience screen and the presenter view open on different displays. On the web it is a pop-up window — allow pop-ups.

### Custom shows, Set Up Show, Reading View

- **Slide Show › Custom Shows…**: new, edit, copy, remove, show — different sets of slides for different audiences from one document.
- **Slide Show › Set Up Show…**: presented by a speaker / browsed by an individual (window) / browsed at a kiosk, slide range or custom show, loop, without narration / animation, pen / highlighter / laser colours, manual or timings, monitors.
- **View › Reading View**: plays inside the window with a navigation bar.
- **Rehearse Timings**: times every slide and asks to keep the timings at the end. **Clear Timings** removes them. For speech practice see [Rehearse with Coach](#rehearse-with-coach).

![Custom Shows](images/en/custom-shows.jpg)

![Set up show](images/en/setup-show.jpg)

### Subtitles

**Slide Show › Subtitle Settings…**: spoken language (flags), subtitle language (translated with AI when different), position (bottom / top overlaid, below / above the slide), size, always on, recognition engine (automatic / Windows speech recognition / Whisper-compatible endpoint) with URL, API key and model, and a **Check** button. The Windows desktop app uses Windows speech recognition and says when a language pack is missing or speech privacy is off. macOS, Linux and browsers without speech recognition transcribe 4-second clips with a Whisper-compatible endpoint (OpenAI-compatible `/v1/audio/transcriptions`). `J` toggles subtitles in the show.

![Subtitle Settings](images/en/subtitles.jpg)

### Present Online (Keynote Live) and the phone remote

**Slide Show › Present Online (Keynote Live)…**.

- Desktop: a **viewer link + QR code** (optional passcode) and a **phone remote link + QR code** (pairing pin) on the local network. Viewers follow slides, builds, transitions and ink in any phone or PC browser; the remote does previous / next / go to / black and shows the notes.
- Web version: they open only as other windows of the same browser (**Open Viewer Window / Open Remote Window**). Hosting on the network (LAN) needs the desktop app.

![Present Online](images/en/keynote-live.jpg)

---

## 21. Speaker notes and find

- **Speaker notes**: type them in the bottom panel's **Speaker Notes** tab. They feed the presenter view, notes printing and the AI notes writer. With nothing selected, **Edit Notes** in the Format tab opens them too.
- **Check Document** (**Help › Check Document**, bottom **Checker** tab): finds empty titles, overflowing text, objects off the slide, pictures without alt text, very small text and slides with too much text. Click an entry to go to that slide. For the accessibility checker see [chapter 23](#23-review-language-speech-accessibility-designer-coach).
- **Find…** (`Ctrl+F`) / **Replace…** (`Ctrl+H`): **Match case · Whole words · Include notes**, **Find · Replace · Replace All**.

![Checker](images/en/checker.jpg)

![Find and replace](images/en/find-replace.jpg)

---

## 22. Co-authoring, versions, comments, compare, protection

### Comments

Select an object and choose **Review › Comment** (also Insert › Comment and the right-click menu): the comment is anchored to that object; with nothing selected it is anchored to a point on the slide.

- In the bottom panel's **Comments** tab (**Review › Comments Pane**), typing `@` suggests library users and comment authors (any other `@name` works too).
- Each thread has **Reply, Resolve / Reopen, Edit, Delete**.
- The bar above: previous / next comment, scope (this slide / all slides), filter (all, open, resolved, mine, mentioning me), **Show Comment Markers** on / off, **Delete** (this comment / all on the slide / all in the document).
- Comment markers on the canvas can be dragged. The author is the author name of Settings (the database user name in the library).

![Comments](images/en/notes-comments.jpg)

### Version History

**File › Info › Version History** or **Review › Version History** opens the bottom panel's **Version History** tab.

- A presentation stored in the library (database) keeps every save as a revision (author, time, size).
- A file or an unsaved document keeps a version on every save and every autosave interval (desktop: the app data folder, web: browser storage, 30 per document).
- Each row has **Open** (a read-only viewer window), **Restore** (the current state is kept as a "Before restore" version, and Undo works), **Save a Copy**, **Compare with Current** and **Delete**. **Save a Version Now** (**File › Info › Save a Version Now**) keeps one at any time.

![Version History](images/en/version-history.jpg)

### Co-authoring

Save to the library and share it as "Everyone can edit" (**File › Share…**): everyone using the same database (SQLite file, MySQL, MariaDB, PostgreSQL, SQL Server; on the web, tabs of the same browser) can edit together.

- Co-authors appear as coloured initials at the right of the menu bar (click one to go to their slide), on the slide thumbnails, and as an "X is editing" frame around the object they work on.
- Changes are saved automatically every few seconds and merged into the other windows (**Review › Co-authoring AutoSave** turns this off, **Review › Sync Now** pulls at once).
- Changes to different things merge silently; only when both changed the same property of the same object does the **Conflicting Changes** window ask, per change, "Keep mine / Use theirs" (tables merge cell by cell, groups object by object).
- Switching to another tab does not make you leave. Your name is the user name of **Settings › Database**.

### Compare

**Review › Compare…** opens another `.spch` (`.myspeech`) or `.pptx`; the bottom **Revisions** tab lists inserted / deleted / moved slides, inserted / deleted / moved or resized objects, text and formatting changes, notes, layout, background, transition, animation, theme and slide-size changes (blue numbered markers on the canvas). Each row has **Accept / Reject**; the bar has **Accept All / Reject All**, previous / next change and **End Review** (also in the Review menu). Accepting can be undone.

### Protect Presentation

**File › Info › Protect Presentation** (or the **File › Info › Info** window):

- **Encrypt with Password…**: the saved `.spch` is encrypted with AES-256 (PBKDF2, 250 000 rounds); opening asks for the password, and a lost password cannot be recovered. **Remove Password** in the same window. Saving to the library stores the deck encrypted too (the list shows a blurred thumbnail), and co-authors need the same password.
- **Password to Modify…**: without it the presentation opens read-only (**Enter Password** on the yellow bar).
- **Mark as Final**: a red bar appears and editing is blocked; **Edit Anyway** removes the mark.
- **Always Open Read-Only**: opens read-only; **Edit Anyway** on the bar enables editing.
- For PowerPoint passwords see [chapter 26](#26-file-formats).

![Encrypt with Password](images/en/protect-password.jpg)

### Info, Inspect Document, Check Compatibility, Properties

- **File › Info › Info**: protection, inspection, the number of versions and a properties summary (slides, words, media size, created / modified, total editing time).
- **Inspect Document…**: finds comments, document properties and personal information, speaker notes, hidden slides, off-slide content, invisible objects, custom data and recordings / ink, with **Remove All** per category (undoable). Use it before sharing.
- **Check Compatibility…**: lists what changes or is lost when saving as PowerPoint (.pptx) — icons, some picture filters, animation effects PowerPoint lacks, newer transitions, comment replies / resolved state, the password to modify … — with slide numbers.
- **Properties…**: **Summary** (title, subject, author, manager, company, category, keywords, comments, status), **Custom** properties (text, number, date, yes/no) and **Statistics** (slides, hidden slides, words, paragraphs, notes, comments, objects, media size, created / modified, last modified by, total editing time).

![Info window](images/en/info-window.jpg)

![Inspect Document](images/en/inspect-document.jpg)

![Check Compatibility](images/en/check-compat.jpg)

---

## 23. Review, language, speech, accessibility, Designer, Coach

These live in the **Review** menu and the Task Pane's **Review** tab (Spelling, Thesaurus, Smart Lookup, Design Ideas, Reading Order, Alt Text, Read Aloud).

### Spelling and grammar

- While you type, misspelled words get a red wavy underline. English uses the built-in Hunspell en_US dictionary, Korean the built-in hunspell-dict-ko dictionary (particles, endings and compounds; loaded the first time Korean text is checked) — both offline.
- Right-click an underlined word for suggestions, Change All, Ignore All and Add to Dictionary.
- **Review › Spelling** (`F7`) opens the Spelling pane in the Review tab and walks the whole deck (tables, groups and speaker notes too): pick a suggestion and **Change / Change All / Ignore Once / Ignore All / Add to Dictionary / Next**. The **AI checks** at the bottom check grammar, style and Korean spelling and spacing with the AI.
- **View › Check Grammar** (also in Review › Language): blue wavy underlines. The rules (repeated words, a/an, subject–verb agreement, commonly confused words, sentence capitals, spaces, Korean spacing, wordiness, passive voice, inclusive language) work offline. Right-click an underline for the fix, Ignore Once, Ignore All for This Rule and the options.
- The custom dictionary and the options are in **Settings › Proofing**.

![Spelling](images/en/spelling.jpg)

### Language and translation

- **Review › Language › Set Proofing Language…** marks the selected text with one of 33 languages (shown with flags) and can turn off "check spelling and grammar". **Change Language of All Text…** marks the whole deck. It is saved as PowerPoint's `lang` / `noProof`.
- **Review › Translate… › Translate… / Translate Presentation…**: choose the target language (33) and the range (selection / current slide / whole deck) and the AI translates. Bold, italic, colour and paragraph formatting are kept, speaker notes can be included, and one Undo reverts it.

![Translate](images/en/translate.jpg)

### Thesaurus, Smart Lookup, Define, Word Count

- Select a word and press `Shift+F7` (**Review › Thesaurus**) for synonyms by meaning and antonyms; click one to replace the word. English uses the built-in WordNet data offline; Korean and **Ask the AI for more** use the AI.
- **Smart Lookup** gives an explanation, key facts and related topics, **Define** a dictionary entry; both can go to the notes or a new slide (AI needed).
- **Review › Word Count & Statistics**: slides, hidden slides, words, characters (with / without spaces), paragraphs, notes words, sections, pictures, charts, tables, media, shapes and Korean words, an estimated speaking time and a per-slide table (click a row to go there).

![Word Count & Statistics](images/en/word-count.jpg)

### Dictate and Read Aloud

- **Review › Dictate** types what you say into the text box being edited (or the selected box, or a new one). The bar at the top changes the language (flags) and stops. Say "period, comma, question mark, new line" for punctuation. The desktop uses Windows speech recognition, the web the browser's (Web Speech API); switch **Settings › Proofing › Speech recognition engine** to Whisper to use an OpenAI-compatible `/audio/transcriptions` server.
- **Review › Read Aloud** (`Ctrl+Alt+Space`) reads the selected objects or the current slide in reading order and highlights the word being read. **Read Aloud Options**: language, voice, speed, read from here to the end, pause and previous / next paragraph.

### Check Accessibility, Reading Order, Alt Text

- **Review › Check Accessibility** lists errors, warnings and tips in the bottom **Checker** tab: missing alt text, missing / duplicate slide titles, low text contrast (WCAG ratio), reading order, tables without a header row, merged cells, small text, videos without captions, objects off the slide and overflowing text. Each row has **Fix** buttons (describe automatically, add a description, mark as decorative, add a title, use a high-contrast colour, order by layout, header row, unmerge, enlarge, insert captions …).
- The **Reading Order** pane reorders what screen readers read by dragging rows or with the arrows — the stacking order does not change.
- The **Alt Text** pane writes a description or marks an object decorative; charts and tables can be described automatically, other objects with the AI.

![Check Accessibility](images/en/accessibility.jpg)

### Design Ideas

**Review › Design Ideas** (also in the Format and AI menus and on the right-click menu) analyses the current slide's title, bullets, pictures and charts / tables / media and shows at least 8 layouts in the deck's theme colours as live thumbnails (accent line, side panel, top band, cards, numbered list, chevron process, timeline, dark, picture left / right / full bleed / circle …). A click applies one; Undo reverts it. It works offline; **Rank with AI** is optional. It opens by itself when a picture is inserted (can be turned off in Settings › Proofing).

![Design Ideas](images/en/design-ideas.jpg)

### Rehearse with Coach

**Slide Show › Rehearse with Coach** (also in the Review menu): choose the speaking language and start. While you present, speech recognition shows your pace and filler count in a corner (on the desktop in the audience window), and when the show ends a report opens: time, pace (words per minute, 100–165 is comfortable), words, filler words ("um", "basically", "음" …), repetitive language, reading the slide text aloud, inclusive-language suggestions, time and pace per slide, the transcript and **AI coaching tips**. The slide timings can be kept as with Rehearse Timings.

---

## 24. Printing

**File › Print…** (`Ctrl+P`) opens a separate print window with a real page preview on the right (`‹ ›` turn pages).

| Item | Choices |
|---|---|
| Printer | Default printer or any installed printer (desktop) |
| Copies | 1–999 |
| Print what | **Full Page Slides · Notes Pages · Handouts (1/2/3/4/6/9 slides) · Outline** |
| Range | All slides / current slide / custom range (from–to) |
| Paper · Orientation | A4, Letter, A3, Legal · portrait/landscape |
| Colour | Colour / grayscale |
| Other | Frame slides, header & footer (date, number), include hidden slides |

- **Print**: on the desktop it goes straight to the chosen printer without a system dialog.
- **Save as PDF**: asks for a file name and writes a PDF.
- **System Print Dialog**: opens the operating system's print dialog. The web version always uses the browser's print dialog.
- Videos, 3D models and camera objects print as their poster frame or snapshot.

![Print](images/en/print.jpg)

![Handout printing](images/en/print-handouts.jpg)

---

## 25. Export

**File › Export**:

| Format | Contents |
|---|---|
| **PDF…** | Opens the print window in PDF mode |
| **PowerPoint (.pptx)…**, **Password-Protected PowerPoint (.pptx)…**, **PowerPoint Show (.ppsx)**, **PowerPoint Template (.potx)**, **OpenDocument Presentation (.odp)** | [chapter 26](#26-file-formats) |
| **PNG Images… / JPEG Images…** | One picture per slide. **Scale** (0.5×–3×), JPEG **quality** |
| **Web Page (HTML)…** | A single-file HTML slide show (keyboard navigation) |
| **Movie (MP4/WebM)…** | Range, resolution (480p, 720p, 1080p, 4K), seconds for slides without timings, frame rate, format (MP4 H.264 when available, else WebM), recorded timings / narrations, media audio, transitions and animations |
| **Animated GIF…** | Size, frames per second, loop (forever / once / n times), transitions and animations, slide range, dithering |
| **Images (per Build)…** | PNG / JPEG, scale, one image per build stage (Keynote style); a folder on the desktop, a ZIP on the web |
| **Outline Text…** | Titles and indented body text (.txt) |

Movies and GIFs play the show frame by frame in a hidden page (every transition, build, 3D model, video, sound and the soundtrack); **Stop** in the progress window cancels.

![Export menu](images/en/export-menu.jpg)

![Movie export](images/en/export-options.jpg)

![Animated GIF](images/en/export-gif.jpg)

---

## 26. File formats

![File menu](images/en/file-menu.jpg)

### .spch documents and saving

- MySpeechMaster documents are **`.spch`** files (a bundle with every picture, video, 3D model and recording). Older **`.myspeech`** files still open and are saved under their own name.
- **Save** (`Ctrl+S`) always writes the file (Save As the first time). The previous file is kept as `<name>.bak`. The web version saves by downloading.
- **Save As…** (`Ctrl+Shift+S`), **Close Document** (`Ctrl+W`, closes the tab), **Close All Tabs** (`Ctrl+Shift+W`), **Exit**.
- With **Settings › Database › Also save to the database when saving to a file** (off by default) the same save also stores the deck in the library ([chapter 28](#28-library-and-sharing)).

### Files you can open

**File › Open…** (`Ctrl+O`) or drop the file on the window:

| Format | Opens as |
|---|---|
| MySpeechMaster document (`.spch`, `.myspeech`) | Itself |
| PowerPoint Presentation (`.pptx`) | A new tab; Save asks where to save it as `.spch` instead of overwriting the original |
| PowerPoint Show (`.ppsx`) | Starts the slide show right away |
| PowerPoint Template (`.potx`) | A new untitled presentation |
| Password-protected PowerPoint file | A password box (a wrong password asks again) |
| OpenDocument Presentation (`.odp`, also password-protected) | A new tab |
| PowerPoint 97-2003 (`.ppt`) | Slides, text (size, bold, italic, underline, colour, font, alignment, bullets), pictures, shapes, groups, freeforms, notes, hidden slides (best effort, no animations) |

Files are recognised by their content, so a renamed file still opens. **File › Import** has **PowerPoint File (.pptx)…, Images as Slides…, Outline Text (.txt/.md)…, Slides from Word or Outline…**.

### What comes in from PowerPoint

SmartArt becomes a group of shapes exactly as PowerPoint drew it, so every box stays editable. Charts use their saved values and fall back to the embedded Excel data. Notes, comments (with replies and resolved state), sections, hidden slides, custom shows, header & footer, slide size, equations, text effects (glow, shadow, reflection, 3-D), WordArt transforms, vertical text, tabs, picture corrections and artistic effects, video trim / fade / bookmarks and document properties come in as well.

### Save As Other Format and passwords

**File › Save As Other Format…** lets you pick **PowerPoint Presentation (.pptx), PowerPoint Show (.ppsx), PowerPoint Template (.potx)** or **OpenDocument Presentation (.odp)** and press **Save**. The same formats are in **File › Export**.

![Save As Other Format](images/en/save-as-format.jpg)

- Type a **password** twice and the file is encrypted the way PowerPoint does it (AES-256, SHA-512) — PowerPoint opens it with the same password (**File › Export › Password-Protected PowerPoint (.pptx)…** does the same). Leave it empty to save without one. A document protected with Info › Encrypt with Password uses that password.
- OpenDocument files can carry a password too (standard ODF encryption); PowerPoint itself cannot open password-protected ODP files.
- Exported PowerPoint files keep notes, sections, hidden slides, notes and handout masters, custom shows, the slide number field, comments (modern format), document properties and the Excel data of every chart.
- PowerPoint shows these as its own features: animations (entrance, emphasis, exit, motion paths, triggers, by paragraph / word / letter, chart builds by series, repeat, rewind, smooth start / end, dim after), media play / pause, recorded narration, Zoom objects, 3-D models, SmartArt (list, process, cycle, hierarchy — opened as SmartArt and laid out again when boxes are added), equations (OMML) and modern comments.
- Opening the file in MySpeechMaster again brings every setting back exactly (effects, 3-D format, picture corrections, media settings, animations, transitions …). Check the differences first with **File › Info › Check Compatibility…**.

---

## 27. Autosave and recovery

- Every **Autosave (recovery) interval** (Settings › General, default 2 minutes, 0 = off) a recovery copy of every changed document is saved.
- If the program closed without saving, the next start shows the recovery window. **Open** restores a document, 🗑 discards it; with more than one copy **Recover All** opens them all in tabs.
- **File › Recover…** shows the list at any time. To go back to an earlier state, also see [Version History](#version-history).

![Document recovery](images/en/recover.jpg)

---

## 28. Library and sharing

Store presentations in a database instead of (or as well as) files, and share and co-edit them with everyone using the same database.

- **File › Save to Library**: saves the current document to the database (with thumbnail, slide count and revision number).
- **File › Library (Database)…**: **All · Mine · Shared** with search. Each entry has **Open**, sharing and delete. At the bottom: **Database Settings… · Refresh · Save to Library**.
- **File › Share…**: **Private** (only me), **Shared (view)** (everyone can open), **Shared (edit)** (everyone can open and save — co-authoring).
- Saving someone else's view-only document saves your own copy. If someone saved the same document after you opened it, choose **Overwrite / Save as Copy / Cancel** (while co-authoring changes are merged automatically).

### Saving to a file and the database

**Settings › Database › Also save to the database when saving to a file** (off by default):

- When on, **Save** (`Ctrl+S`) writes the file and the library: a new entry the first time, then the same entry is updated. If the database part fails, the file is still saved and a warning is shown.
- The box is disabled when no database is set up or it cannot be reached.
- When off, Save writes only the file even for a deck opened from the library (Save As the first time). The status bar then shows a database icon (!) meaning the library copy is older than the file — click it to save to the library.

### Database connection (Settings › Database, desktop)

| Database | Fields |
|---|---|
| **SQLite3 (default)** | File location. Empty = `Documents/MySpeechMaster/library.db` |
| MySQL / MariaDB | Host, port (3306), database name, user, password |
| PostgreSQL | Host, port (5432), database name, user, password |
| Microsoft SQL Server | Host, port (1433), database name, user, password |

The **user name** is the owner and author name of your documents. **Test Connection** checks the settings; **Create Database** creates a server database that does not exist yet. The tables are created on first use. The web version uses browser storage (IndexedDB).

![Library](images/en/library.jpg)

![Share](images/en/share.jpg)

---

## 29. AI assistant

The default is **Ollama** running on this computer (no key needed). An **OpenAI-compatible server** (URL + API key) or **Claude (Anthropic)** (API key) also work. Keys are stored only on this computer.

### Setup

1. Install [Ollama](https://ollama.com) and pull a model, e.g. `ollama pull llama3.2`.
2. **AI › AI Settings…**: choose the **AI provider**, set the **Server URL**, **Model** (**List Models** loads them) and **Creativity (temperature)**, then **Test Connection**.

![AI settings](images/en/settings-ai.jpg)

### AI menu commands

| Command | What it does |
|---|---|
| **Generate Presentation with AI…** | A new draft from topic, audience, slide count, tone, language, design theme and speaker notes |
| **Rewrite Selection · Shorten · Expand · Fix Spelling & Grammar** | Improves the selected text |
| **Translate › To Korean / To English** | Quick translation (other languages: Review › Translate) |
| **Write Speaker Notes for Slide / for All Slides** | Draft notes |
| **Summarize Presentation** | Purpose, 5 key points, conclusion; can be added as a slide |
| **Title Ideas** | 8 title candidates; click one to apply |
| **Make a Quiz Slide** | A multiple-choice question slide |
| **AI Chat** | The Task Pane's **AI** tab |
| **AI Organize Slides** | Previews the sections and order the AI suggests and applies them (or only the sections) |
| **AI Add a Slide About…** | A slide with a title, bullets and notes on your topic, after the current slide |
| **Translate Presentation… · Design Ideas** | [chapter 23](#23-review-language-speech-accessibility-designer-coach) |

The text commands are also in the **AI** submenu of the right-click menu. A progress window with **Stop** shows while the AI works. The AI is also used by Ink Equation, translation, subtitle translation, Smart Lookup, alt text and coaching tips.

![AI menu](images/en/ai-menu.jpg)

![Generate with AI](images/en/ai-generate.jpg)

### The AI tab (chat)

Quick buttons (Rewrite, Shorten, Expand, Spelling, Write Notes, Translate, Summarize, Title Ideas), **Generate Presentation with AI…** and a chat box. Every answer has **Copy · Text Box · Add to Notes · Add as Slide** buttons.

![AI tab](images/en/ai-panel.jpg)

---

## 30. Settings

**Edit › Settings…** (`Ctrl+,`) or ⚙ at the right of the toolbar.

| Tab | Items |
|---|---|
| **General** | Language (한국어/English), show the start screen at startup, show the tutorial window at startup, **Reopen last documents**, autosave (recovery) interval, author name, recent files (clear history) |
| **Start Screen** | Moving background (30 scenes), animated / still / off, another background, change automatically, speed, background transparency, card transparency, defaults, reset card layout |
| **Theme** | **Custom Theme** (background, text and accent colours), 40 app themes (20 dark / 20 light) |
| **Editing** | New document size, new document theme, grid spacing, snap to grid, smart guides, arrow-key nudge distance, spelling underline |
| **Slide Show** | Use Presenter View, end with black slide, laser pointer colour, pen colour, Set Up Show… |
| **AI** | Provider, server URL, API key, model, creativity, test connection — [chapter 29](#29-ai-assistant) |
| **Proofing** | Spelling options, default proofing language, grammar & style rules, AI checks, custom dictionary, dictation engine and language, Design Ideas on picture insert |
| **Database** | **Also save to the database when saving to a file** (off by default), database type and connection, user name — [chapter 28](#28-library-and-sharing) |

**Reset All Settings** at the bottom restores the defaults (the recent files list stays).

![Settings: General](images/en/settings-general.jpg)

![Settings: Theme](images/en/settings-theme.jpg)

![Settings: Editing](images/en/settings-editing.jpg)

![Settings: Slide Show](images/en/settings-show.jpg)

![Settings: Proofing](images/en/settings-proofing.jpg)

![Settings: Database (web version: browser storage note)](images/en/settings-db.jpg)

### App themes and the custom theme

The palette button at the right of the toolbar is **Next Theme**; the ▾ next to it is the theme list (**Custom Theme** and **Custom Theme Settings…** on top, then the dark / light themes in two columns). The same list is in **View › App Theme**.
The **Custom Theme** (Settings › Theme) builds the whole program's colours — menus and dialog windows included — from just **Background · Text · Accent** and applies them at once: **Use Custom Theme**, **Start from Current Theme** (begin with the colours of the theme in use), **Default Colours**.
The flag button switches between 한국어 and English.

![App theme](images/en/app-theme.jpg)

![Custom theme](images/en/custom-theme.jpg)

### The guide window

**Help › User's Guide** (`F1`) shows this document in its own window with the chapters (chapters and sections as a tree) on the left; switch to the **Tutorial** or **Print** it.

![Guide window](images/en/help-window.jpg)

---

## 31. Keyboard shortcuts

On macOS use `⌘` for `Ctrl` and `⌥` for `Alt`. **Help › Keyboard Shortcuts** shows them too.

![Shortcuts](images/en/shortcuts.jpg)

### File and edit

| Command | Shortcut |
|---|---|
| New Presentation | `Ctrl+N` |
| Open… | `Ctrl+O` |
| Save / Save As… | `Ctrl+S` / `Ctrl+Shift+S` |
| Print… | `Ctrl+P` |
| Close document (tab) / Close All Tabs | `Ctrl+W` / `Ctrl+Shift+W` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` (macOS `⌘⇧Z`) |
| Cut / Copy / Paste | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` |
| Copy Style / Paste Style | `Ctrl+Shift+C` / `Ctrl+Shift+V` |
| Duplicate / Delete / Select All | `Ctrl+D` / `Delete` / `Ctrl+A` |
| Find… / Replace… | `Ctrl+F` / `Ctrl+H` |
| Settings… | `Ctrl+,` |
| User's Guide | `F1` |

### Document tabs

| Command | Shortcut |
|---|---|
| New Tab menu | `Ctrl+T` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Tab 1–8 / last tab | `Ctrl+1` … `Ctrl+8` / `Ctrl+9` |

### View and insert

| Command | Shortcut |
|---|---|
| Grid | `Shift+F9` |
| Zoom in / out | `Ctrl+=` / `Ctrl+-` (or `Ctrl` + wheel) |
| Fit to Window / Actual Size | `Ctrl+0` / `Ctrl+Alt+0` |
| Selection Pane | `Alt+F10` |
| New Slide / Duplicate Slide | `Ctrl+M` / `Ctrl+Shift+D` |
| Move slide up / down | `Ctrl+Shift+↑` / `Ctrl+Shift+↓` |
| Text Box / Line / Pen | `T` / `L` / `P` |
| Hyperlink… | `Ctrl+K` |

### Format and arrange

| Command | Shortcut |
|---|---|
| Bold / Italic / Underline | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` |
| Superscript / Subscript | `Ctrl+Shift+=` / `Ctrl+Shift+-` |
| Bigger / Smaller | `Ctrl+]` / `Ctrl+[` |
| Align left / center / right / justify | `Ctrl+L` / `Ctrl+E` / `Ctrl+R` / `Ctrl+J` |
| Clear formatting | `Ctrl+Space` |
| Bring to Front / Forward | `Ctrl+Shift+]` / `Ctrl+Alt+]` |
| Send Backward / to Back | `Ctrl+Alt+[` / `Ctrl+Shift+[` |
| Group / Ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Lock | `Ctrl+Alt+L` |
| Animation Painter | `Alt+Shift+C` |

### Review and slide show

| Command | Shortcut |
|---|---|
| Spelling / Thesaurus | `F7` / `Shift+F7` |
| Read Aloud | `Ctrl+Alt+Space` |
| From Beginning / From Current Slide / Presenter View | `F5` / `Shift+F5` / `Alt+F5` |
| Keys during the show | see [chapter 20](#keys-during-the-show) |

### With the mouse

| Action | Effect |
|---|---|
| `Shift` + drag | Keep ratio / move straight |
| `Alt` + drag | Duplicate while moving / resize from centre |
| Arrow keys (`Shift`) | Nudge 1 px (10 px); with nothing selected, previous / next slide |
| `Tab` | Next object / next table cell / indent |
| Double-click | Edit shape text, chart data or an equation |
| Middle-click a tab | Close the tab |

---

## 32. Good to know and limits

- **Keynote files (.key) cannot be opened.** The format is Apple's proprietary format. In Keynote use **File › Export To › PowerPoint** and open the result.
- **PowerPoint 2016 and older do not show the comments.** Comments in exported PowerPoint files are written only in PowerPoint 365's modern format (also writing the old format made PowerPoint 365 show every comment twice). Files with old-style comments are still imported.
- SmartArt (list, process, cycle, hierarchy) opens as SmartArt in PowerPoint too. Pyramid, matrix, timeline and Venn diagrams are saved as shape groups.
- Transitions, animations and picture filters PowerPoint lacks are replaced by similar ones — check with **Check Compatibility**.
- `.ppt` (PowerPoint 97-2003) import is best effort and brings no animations. Password-protected ODP files do not open in PowerPoint.
- **Korean dictation, subtitles and the Presenter Coach on the desktop** need the Windows Korean speech recognition language pack. Without it a message says how to install it (Settings › Time & language › Language & region › Korean › Language options › Speech). On macOS and Linux set a Whisper-compatible server.
- **macOS Finder shows `.spch` files with the app icon.** Tauri's file association has no per-type icon (Windows and Linux show the document icon).
- In the web version, Present Online opens only browser windows, and server databases, direct printing and the Windows screenshot list need the desktop app.
- A forgotten Info › Encrypt with Password password cannot be recovered.
- Ink Equation, translation, Smart Lookup, Define, the AI checks and coaching tips need the AI; Ollama needs a vision model for Ink Equation.
- **Dictionary licences**: the Korean spelling dictionary (hunspell-dict-ko) is distributed under **GPL-3.0** (some data under MPL-1.1/GPL-2.0/LGPL-2.1 and CC-BY-SA-4.0) and ships as separate data files (`assets/dict/ko.aff`, `ko.dic`) next to the program. The full licence texts are `assets/dict/LICENSE-ko.md` and `LICENSE-ko.GPL-3`. For the English dictionary (Hunspell en_US) and thesaurus (WordNet) see `LICENSE-en_US.txt` and `LICENSE-th_en_US_v2-WordNet.txt` in the same folder.

---

## 33. Troubleshooting

**The AI says "Cannot reach the AI server".**
Check that Ollama is running (`ollama list`) and that the server URL (`http://localhost:11434`) and model in Settings › AI are right, then press **Test Connection**. For OpenAI-compatible servers and Claude, check the API key.

**"Could not turn the AI answer into slides."**
Small models sometimes get the format wrong. Try again, use a bigger model, or lower the creativity (0.3–0.5).

**Ink Equation recognises nothing.**
With Ollama, pull a model that reads images (`ollama pull llama3.2-vision` or similar).

**The presenter view does not open on the web.**
Allow pop-ups in the browser's address bar and press `Alt+F5` again.

**Dictate or subtitles say speech recognition is not available.**
On Windows install the speech language pack for the language and turn on Settings › Privacy › Speech. Elsewhere set a Whisper-compatible server in Settings › Proofing › Speech recognition engine (or the subtitle settings).

**The library cannot connect to a server database.**
The web version uses IndexedDB only. In the desktop app check host, port, user and password in Settings › Database, press **Test Connection**, and **Create Database** if it does not exist. The firewall must allow the port (3306/5432/1433).

**"Also save to the database when saving to a file" cannot be turned on.**
It stays off while no database is set up or reachable. Make **Test Connection** pass first.

**The Conflicting Changes window appears.**
A co-author changed the same property of the same object. Choose "Keep mine / Use theirs" for each change.

**A file opened in PowerPoint looks a little different.**
**File › Info › Check Compatibility…** lists what changes. Missing fonts are replaced by similar ones.

**Text overflows its box.**
Set Format tab › Text › **Autofit** to "Shrink text on overflow", or make the box bigger.

**The program closed unexpectedly.**
Start it again and the recovery window appears. If not, use **File › Recover…**.

**I want an earlier state of a saved document.**
**Restore** an earlier version in **Review › Version History**. Each save also keeps the previous file as `<name>.bak` in the same folder (rename it to `.spch` to open it).

**Printing opens a dialog instead of printing.**
That happens in the web version or with a printer that writes to a file (PDF and so on). On the desktop, a real printer prints directly.

---

© 2026 SHKWON. All rights reserved.
