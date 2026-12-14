# MyOfficeWorks Create presentations User's Guide

**Create presentations**, a function of **MyOfficeWorks 1.0.0**, creates and presents slides, posters, cards and letters.
It is a full presentation editor that opens and saves PPTX (`.pptx` `.ppsx` `.potx` `.ppt`) and OpenDocument (`.odp`) files, and adds an AI assistant, a database library (storing, sharing, co-authoring), spelling / translation / accessibility checks and an image library.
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
9. [Text effects, Art Text, equations](#9-text-effects-art-text-equations)
10. [Shapes, lines, pen](#10-shapes-lines-pen)
11. [Pictures](#11-pictures)
12. [Image library](#12-image-library)
13. [Tables](#13-tables)
14. [Charts](#14-charts)
15. [Diagram Graphics, icons and more](#15-diagram-graphics-icons-and-more)
16. [Media, 3D models, recording](#16-media-3d-models-recording)
17. [Arrange, group, Selection Pane](#17-arrange-group-selection-pane)
18. [Slide master and backgrounds](#18-slide-master-and-backgrounds)
19. [Animations, transitions, Zoom, actions](#19-animations-transitions-zoom-actions)
20. [Slide show, presenter view, Present Online](#20-slide-show-presenter-view-present-online)
21. [Speaker notes and find](#21-speaker-notes-and-find)
22. [Co-authoring, versions, comments, compare, protection](#22-co-authoring-versions-comments-compare-protection)
23. [Review, language, speech, accessibility, Design Suggestions, Coach](#23-review-language-speech-accessibility-design-suggestions-coach)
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
34. [Macros (Developer)](#34-macros-developer)

---

## 1. Install and run

### Building the installers

Create presentations is part of MyOfficeWorks. Build the installer for each operating system from the MyOfficeWorks source folder (the top folder); the finished installer is copied to that folder. Only the web version is built in the Create presentations folder (`apps/speech`).

| OS | Command | Result |
|---|---|---|
| Windows | `npm run build:win` | NSIS installer (`.exe`) |
| macOS | `npm run build:mac` | Disk image (`.dmg`) |
| Linux | `npm run build:linux` | `.deb` package and AppImage |
| Web | `npm run build:web` | Static files for a web server |

After installing, start **MyOfficeWorks** from the Start menu (or the Applications folder) and pick **Create presentations** on its start screen. `.spch` files (and older `.myspeech` files) are associated with MyOfficeWorks, and a double-click opens them straight in Create presentations; Windows Explorer and Linux file managers show them with their own document icon (a folded-corner page with the slide board and an "SPCH" label).
One window holds several documents in tabs ([chapter 4](#4-document-tabs)). During development, `npm start` in the MyOfficeWorks source folder runs the desktop app directly.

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
| **Find a Command** | The toolbar's **Find a Command** button (magnifier, `Alt+Q`) opens a find pop-up under it. Type what you want to do (Korean or English): matching commands are listed; ↑ ↓ pick one, `Enter` runs it, `Esc` closes. Commands that cannot run now are greyed; an empty box lists the ones used last. **Edit › Find a Command** opens it too. |
| **Menu bar (title row)** | The **Home** button (to the MyOfficeWorks start screen) and the **File · Edit · View · Insert · Draw · Design · Format · Arrange · Slide · Animation · Slide Show · Review · AI · Help** menus. The document title is in the middle, and while co-authoring the other people appear as coloured circles. The three buttons at the right end fold and unfold the **Navigator (left panel) · Bottom Panel · Task Pane (right panel)**. These buttons and the panels' fold buttons use the same blue picture in every function: a window outline with that panel's part shaded. The left and right panels have a vertical bar on their outer edge; their fold and unfold button sits at the top of that bar, not on the panel's title row. The bottom panel's fold button is at the right end of its tab row. The **Insert** menu is grouped into New Slide, Text, Shapes & Lines, Pictures, Table, Chart, Diagram Graphic, Media, Links & Actions, Equations & Symbols and Objects & Add-ins; the **Format** menu into Font, Paragraph, Styles, Diagram Graphic, Equation, Copy Formatting, Shape, Picture, Table and Chart (the commands are one level down). |
| **Toolbar** | What is used all the time is one button; its relatives are in that button's ▾. New, Open, Save (▾ Save As, Export), Print, Export, Undo, Redo, **Format Painter**, **New Slide** (▾ layouts), **Layout**, Text Box, Shape, Picture (▾ Icon, Image Library, Screenshot), Table, Chart, Diagram Graphic, Video (▾ Audio, Screen Recording), Line (▾ arrows, connectors, Pen), **Draw Tab**, Bring to Front (▾ Forward, Backward, to Back), Align, **Group** (▾ Ungroup, Regroup), **Rotate** (▾ Left, by degrees, flips), the **Rulers / Grid / Guides / Snap to Grid** switches (shown pressed while on), **Animation** (▾ Animation Pane, Transitions), the green **Slide Show** (▾ From Beginning, From Current Slide, Presenter View …) and the AI menu. At the right: **Next Theme** (▾ app theme list, each theme previewed by its colour stripes), language (flag), Settings (the blue gear) and About. The theme and language buttons are shortcuts to the MyOfficeWorks common settings: they change the value for all four functions at once. The toolbar is never clipped or wrapped. The second line, the **format bar**, starts with **Paste** (▾ Paste Special, Cut, Copy, Duplicate), Cut and Copy, has font, paragraph, fill and line in the middle and **Hyperlink, Memo, Find, Replace** at the end; with a group selected it formats every object in it. |
| **Document tabs** | One tab per open document. **+** opens a new tab, **< >** at the right end go to the previous / next tab ([chapter 4](#4-document-tabs)). |
| **Navigator (left panel)** | A vertical **activity bar** at its left edge has a button (icon and vertical label) for **Slides & Outline** (**Slides · Outline · Selection** tabs), **Insert & Shapes** ([chapter 10](#10-shapes-lines-pen)) and the **Image Library**. A click shows that section over the whole height of the panel (one at a time); a second click on the shown one folds the panel down to the bar (the bar has no separate fold / expand button), and a section button on the folded bar opens the panel on it. The last section shown is remembered. |
| **Editing area** | The slide in the middle. The **rulers** show a thin red line that follows the mouse. Right-click a ruler for its **units** (px, cm, in, pt) and **origin** (top left or centre; from the centre the numbers count outward), the rulers / grid / guides / snap switches, Add Guide and Grid and Guides…; drag from a ruler to create a **guide**; **smart guides** (dashed) show alignment while you move objects; on the slide centre an orange dashed line with a **Centre** tag shows (also with smart guides off). The grid draws a fine line every step and a stronger one every 5 steps. It is laid from the slide centre, so a strong line passes through the centre (there are no separate centre lines), and **Snap to Grid** snaps to the lines you see. When the window is resized the slide **fits the window** again, even after a zoom of your own (showing or hiding a panel keeps the chosen zoom). |
| **Bottom panel** | **Speaker Notes · Comments · Checker · Version History · Revisions** tabs. A formatting bar sits above the speaker notes ([chapter 21](#21-speaker-notes-and-find)). |
| **Task Pane (right panel)** | **Format · Document · Animate · Slide · AI · Review** tabs (**Document** right next to Format). If not all tabs fit, use `‹ ›` at the right of the tab row. The pane keeps its scroll position when the selection changes and its content is redrawn. Every value in the Task Pane applies at once: the object changes while you type a number or a name (no Enter needed), and one Undo takes back what you typed in one field. The **Design** tab holds the theme, colour, font, effect and background-style cards. Its tabs are a vertical **activity bar** on the right edge (Document, Format, Animations, Slide, Design, AI, Review — icons with vertical labels); a second click on the shown tab folds the pane down to the bar. Numbers are **[− value +]** fields (centred, typed directly) instead of sliders. |
| **Status bar** | Slide n / total, selection count, design theme, save location (new document / file / database), a database icon (!) when the library copy is older than the file, AI status, language, save state, view, zoom bar (−, +, fit). |

Drag panel borders to resize them; sizes and folded states come back the next time.

### Properties of the selection

Select anything on the slide (shape, text, picture, table, chart, line, media, icon, 3D model, group) and the Task Pane opens on **Format** with that object's properties (it stays on Animate if you were there). Position, size, rotation, fill, line, text, the type's own options and, in the **Object** box, flip horizontal / vertical, locked and hidden apply at once and can be undone. With several objects selected a change applies to all of them.
With nothing selected you see the current slide's properties: layout, transition and its duration, hide slide, hide master graphics, background, and a summary of the speaker notes with **Edit Notes**.

### View menu

**Normal · Outline · Slide Sorter (Light Table) · Notes Page · Slide Master · Notes Master · Handout Master · Reading View**, **Rulers · Grid · Guides · Snap to Grid · Smart Guides**, the Guides submenu (**Add Vertical Guide · Add Horizontal Guide · Clear Guides**), **Zoom In · Zoom Out · Fit to Window · Actual Size**, **Color / Grayscale · Grid and Guides… · Zoom… · Window** (New Window · Arrange All · Cascade, [chapter 7](#view-tools-grayscale-grid-new-window)), **Check Spelling as You Type · Check Grammar**, **Navigator · Bottom Panel · Task Pane · Selection Pane**, **Document Tabs**, **App Theme**, **Language** (theme and language change the MyOfficeWorks common value).

---

## 3. Start screen

Create presentations has no start page of its own. The only start screen is the MyOfficeWorks start screen.

- Click **Create presentations** on a function card or in the toolbar of the MyOfficeWorks start screen and a new presentation opens straight away. A `.spch`, PPTX or similar file opened from the start screen opens directly.
- Finished examples are opened from the start screen's **Examples** card. An example opens as an **untitled copy**; the example file never changes ([chapter 6](#40-samples)).
- **Home** at the left of the menu bar (title row) goes back to the MyOfficeWorks start screen; unsaved documents are asked about first. Closing the last presentation tab also goes back to the start screen.
- You can open Create presentations in several **new windows**: the function switcher on the MyOfficeWorks title row, or the small button on a start-screen function card, opens a new window, and each window works on its own.
- Recent files are in **File › Open Recent** and in the **Recent** card of the MyOfficeWorks start screen. Templates are in **File › New from Template…**; posters, cards and letters are made as in [chapter 5](#5-new-documents).
- The moving background, card transparency, card layout, theme, language and screen change are set in the **Settings** of the MyOfficeWorks start screen ([chapter 30](#30-settings)).

### Welcome window

The welcome window shown when the program starts is the one of the MyOfficeWorks start screen (switch it on or off in the start screen's **Settings › Pop-up windows**). The **Welcome window** of Create presentations never opens by itself; open it when you want with **Help › Welcome Window**.

It has the icon, name and version, the welcome text, three pointers (**Tutorial**: Help › Tutorial / **Samples**: the start screen's Examples card, or Help › Sample Presentations / **User's guide**: Help › User's Guide) and the buttons **Later · Open a Sample · Start the Tutorial**.

- **Start the Tutorial** starts the [guided tutorial](#guided-tutorial) in the program itself, **Open a Sample** the samples gallery; **Later** just closes the window.

![Welcome window](images/en/welcome.jpg)

---

## 4. Document tabs

Several presentations can be open in one window. Each open document gets a tab in the strip under the toolbar, with an icon, its title, an unsaved marker (●) and a close button (×, red on hover).

![Document tabs and the New Tab menu](images/en/doc-tabs.jpg)

- Click a tab to switch. Every document keeps its own undo history, selection, current slide, view, zoom and scroll position, file location and library binding.
- The **+** button right after the tabs (`Ctrl+T`) opens **New Blank Presentation, New from Template, Open File, Open from Library, Samples**.
- Closing the last tab goes back to the MyOfficeWorks start screen.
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
| **File › New from Template…** | Start from one of 40 templates (Posters, Cards and Letters & Documents categories included) |
| **Slide › Slide Size…** | Change to a size such as portrait poster (1080×1528), landscape card (7×5 in, 1050×750) or A4 portrait (794×1123) ([Slide size](#slide-size)) |
| **File › New from DOCX Document or Outline…** | Slides from the headings of a .docx, .md or .txt file |

![Portrait poster](images/en/poster-portrait.jpg)

![Landscape poster](images/en/poster-landscape.jpg)

![Card](images/en/card.jpg)

![Letter](images/en/letter.jpg)

### New from DOCX Document or Outline

**File › New from DOCX Document or Outline…** reads a .docx, .md or .txt file: the Title style becomes the title slide, Heading 1 the slide titles, Heading 2 / 3 and list paragraphs bullet levels. Body paragraphs go to the **speaker notes**, become **bullets** or are **skipped**; choose the theme and **new presentation / insert after the current slide** (**File › Import › Slides from DOCX Document or Outline…** does the same).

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

**Help › Sample Presentations** (40 samples). The **Examples** card of the MyOfficeWorks start screen also has 20 presentation examples. Finished documents with real content (startup pitch, solar system tour, film festival poster, New Year card, wedding invitation, partnership letter, award certificate, school newsletter, infographic …). They include animations, transitions and speaker notes, so they are good for learning the features.

- The samples are real `.spch` files in the **samples** folder of the source: two files per sample, Korean and English (`<name>.ko.spch`, `<name>.en.spch`), thumbnail pictures (`samples/thumbs`) and the list `samples/index.json`. The installed program carries this folder inside the program, and the web version reads the same files from `/samples` on its server.
- Clicking a sample opens the file in the current language as an **untitled copy** in a new tab. Your edits never change the sample file; **Save** asks where to save.
- The sample files of the source folder can also be opened directly with **File › Open** (then the file itself is opened).

![Samples](images/en/samples-gallery.jpg)

### 40 design themes

A design theme is the slides' colours, fonts and background. Pick one in **Format › Design Theme**, **Slide › Design Theme**, or the Task Pane's **Document** tab: Basic White, Basic Black, Dusk Gradient, Ocean, Classic, Slate, Showroom, Neon, Paper, Aurora, Chalkboard, Hanji, High Contrast, Tech Dark, Blueprint and more — 40 in all.

The **Document** tab also edits the **theme colours** (bg, text, title, accent1–6, link) and **theme fonts** (heading / body), and shows **Slide Size**, **Document Info** (title, author), **Show Setup**, **Soundtrack** and **Statistics**.

![Design themes](images/en/design-themes.jpg)

> The app theme (screen colours) and the design theme (slide colours) are different. The app theme is one for all of MyOfficeWorks; see [Settings](#app-theme-and-language). The design theme is set per document.

### Design tab

Themes, variants, colours, fonts, effects and background styles are picture cards in **Task Pane › Design** (the toolbar's **Design** button, **Design › Design Pane**): a click applies one, the one in use is outlined. Turn on **Apply Design to Selected Slides** above them to give a theme to the selected slides only; a colour or font set of your own is deleted with the red × on its card. The **Design** menu keeps the Design Pane and the dialogs (customize colours and fonts, save / browse themes, slide size, format background, design ideas).

- **Themes** apply to the master of the current slide. **Apply Design to Selected Slides** gives only the slides selected in the slide list a new master with that design.
- **Variants**: four versions of each theme (as designed, accents reordered, light / dark counterpart, accent background).
- **Colors**: 26 built-in colour sets in two columns. **Customize Colors…** sets the 12 theme colours (4 text / background, 6 accents, hyperlink, followed hyperlink) with a live sample, a name and Save. Saved sets appear at the top of **Colors** (× deletes one; **Edit Custom** edits / renames it).
- **Fonts**: 30 heading / body pairs, Korean pairs included (Malgun Gothic, Nanum Gothic-Nanum Myeongjo, Batang-Dotum, HCR …). **Customize Fonts…** picks the Latin and the East Asian (Korean) heading and body faces separately.
- **Effects**: the theme effect styles (subtle / moderate / intense) that shape styles and Diagram Graphics use.
- **Background Styles**: the 12 combinations of 4 theme colours × solid / subtle gradient / intense gradient; the submenu has **Apply to Selected Slides** and **Reset to the Theme Background**.
- **Save Current Theme (.thmx)…** writes a theme file; **Browse for Themes…** applies the theme and design (master decoration, background, text styles) of a .thmx, .potx, .pptx or .spch file to the deck or to the selected slides.
- **Slide Size…**: units (cm / in / px), width and height, the first slide number, slide orientation and notes & handouts orientation. When the size changes choose **Maximize** (content as large as possible, may run past the edges) or **Ensure Fit** (scaled down to fit).

![Task Pane › Design › Colors](images/en/design-colors.jpg)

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

- **Slide › Add Section** starts a new section at the current slide. Click a section header to fold / unfold it, double-click it to **Rename Section**; the header's right-click menu (also **Slide › Sections**) has **Rename Section, Remove Section, Remove Section & Slides, Remove All Sections, Move Section Up / Down** (with its slides), **Collapse All / Expand All** and **Section Color**. Drag a header to move a section; the slide sorter shows a coloured header and band per section.
- **Hide Slide**: skipped in the show (dimmed thumbnail, marked number).

### Outline, Slide Sorter, Notes Page

- **Outline**: the Navigator's **Outline** tab (**View › Outline**), an outline editor that shows the structure only (font, size, colour, bold … are not drawn and cannot be added here; the slides keep their formatting) — see [Editing the outline](#editing-the-outline) below.
- **Slide Sorter (Light Table)**: all slides in a grid; drag to reorder. Sections and transitions are shown.
- **Notes Page**: the notes-master page with the slide picture and the notes box, edited in place. The bar above has previous / next, the page number and zoom (Fit Page, Fit Width, 50–200 %); `Ctrl`+wheel zooms and the wheel turns pages when the page fits. For **Reading View** see [chapter 20](#20-slide-show-presenter-view-present-online).

![Outline](images/en/outline-view.jpg)

![Slide sorter](images/en/sorter-view.jpg)

### Editing the outline

The Outline tab shows each slide's title and one row per paragraph of every text placeholder; fonts, bold, colours and other formatting stay while you edit.

- `Enter` in a title makes a new slide, in a bullet a new bullet; `Ctrl+Enter` moves between title and body.
- `Tab` / `Shift+Tab` demote and promote. `Tab` on a title merges the slide into the one before (it becomes a bullet); `Shift+Tab` on a top-level bullet splits it into a new slide.
- `Alt+Shift+↑/↓` move a paragraph (a title row moves the whole slide); `Backspace` at the start of a row joins it to the row above.
- The bar on top and the right-click menu: Collapse / Expand, **Collapse All** (`Alt+Shift+1`), **Expand All** (`Alt+Shift+A`).
- Drag a slide icon or a bullet to reorder. Pasting indented lines creates bullets (and slides for `#` lines).

### Reuse Slides

**Insert › New Slide › Reuse Slides…** (also under New Slide) opens a Task Pane: **Browse** a .spch / .pptx / .odp file, or pick a **Library** deck or an **Open document**. Click a thumbnail to insert that slide after the current one, or **Insert All**. **Keep source formatting** brings the source theme's colours, fonts and background along.

### View tools: grayscale, grid, New Window

- **View › Color / Grayscale** switches to **Grayscale** or **Black and White**, and a bar appears over the editor. Select an object and press a button on the bar (Automatic, Grayscale, Light Grayscale, Inverse Grayscale, Gray with White Fill, Black with Grayscale Fill, Black with White Fill, Black, White, Don't Show): that is how it is drawn in these views and when printed in grayscale or black and white. The object's right-click menu has the same **Grayscale Setting**. **Back to Color View** returns.
- **View › Grid and Guides…**: snap objects to grid / to other objects, grid spacing (cm / in / px), display grid, display drawing guides, smart guides, guide colour, lock guides, **Set as Default**.
- **View › Zoom…**: 400–33 % presets, Fit and a percentage. Resizing the window goes back to Fit.
- **View › Window › New Window** opens a second window that edits the same document (titled "document : 2"). It is the whole editor — menus, toolbar, panes — and an edit in either window shows in the other at once. Undo / Redo is one history for both windows (`Ctrl+Z` in the main window undoes a shape moved in the new window). Current slide, selection, zoom and view are per window. Save (`Ctrl+S`) in the new window saves the main window's document. Closing the main window closes the new windows too; unsaved changes are asked about once, in the main window. **Arrange All · Cascade** tile or stack the main and new windows.

---

## 8. Text and paragraphs

- Click **Text Box** (`T`), then click the slide to place it or drag to size it. Placeholders take text with one click.
- Double-click a shape to type inside it. Typing while an object is selected also starts editing.
- **Format › Font**: **Bold · Italic · Underline · Strikethrough · Superscript · Subscript · Bigger · Smaller · Clear Formatting**. **Format › Paragraph › Text Alignment**: left · center · right · justify. **Bullets · Numbering · Increase Indent · Decrease Indent** (`Tab` / `Shift+Tab`).
- Task Pane **Format** tab › **Text**: font, size, colour, highlight, bullet and number styles, line spacing, spacing before / after, vertical alignment, autofit, columns, margins, word wrap. **Quick Styles** apply theme colour combinations in one click.

![Text formatting](images/en/text-format.jpg)

### The Font dialog and character formatting

- **Format › Font…**: font, style, size, colour, underline style (single, double, heavy, dotted, dashed, wavy) and colour, strikethrough / double strikethrough, superscript / subscript with offset, small caps / all caps, and a **Character Spacing** tab (expanded / condensed by pt).
- **Format › Font › Change Case** (Sentence case, lowercase, UPPERCASE, Capitalize Each Word, tOGGLE cASE), **Character Spacing** (Very Tight … Very Loose, More Spacing…), **Highlight** (15 colours, none, eyedropper).
- **Format › Font › Replace Fonts…** replaces one font with another in the whole document.
- **Format › Paragraph › Bullets and Numbering…**: bullet / number galleries, size (%), colour, custom character, picture bullets, start at.

### Paragraph, tabs, ruler, text box options

- **Format › Paragraph…**: alignment, indent before text, first line / hanging, spacing before / after, line spacing (single, 1.5 lines, double, exactly, multiple).
- **Format › Paragraph › Tabs…**: left, center, right and decimal tab stops and the default spacing.
- While editing text the horizontal ruler shows the first-line indent (▽), hanging indent (△) and left indent (▭) markers and the tab stops — drag them. Click the lower half of the ruler to add a tab of the kind chosen in the ruler corner; drag a tab off the ruler to remove it. `Tab` inside a paragraph types a tab, at its start it indents.
- **Format › Paragraph › Text Box Options…**: vertical alignment, text direction (horizontal, 90°, 270°, stacked, East Asian vertical), autofit (do not autofit, shrink on overflow, resize shape to fit), internal margins, columns (number and spacing), wrap text in shape.

![Paragraph](images/en/paragraph.jpg)

### Format Painter and eyedropper

- **Format Painter** on the toolbar: click to apply once, double-click to keep applying until `Esc`. Click an object to copy its shape and text formatting; select text being edited to apply the character formatting to it. **Copy Style** (`Ctrl+Shift+C`) → **Paste Style** (`Ctrl+Shift+V`) works too.
- Every colour button's pop-up has an **Eyedropper** that picks any colour on screen (where the system has none you click the slide instead; `Esc` cancels). **Format › Copy Formatting › Eyedropper** applies it to the fill, line or text colour. For the colour pop-up see [chapter 10](#fill-line-and-the-colour-pop-up).

### Paste Options and Paste Special

- After a paste, the **Paste Options** button (or the `Ctrl` key) offers **Use Destination Theme · Keep Source Formatting · Picture · Keep Text Only · Embed**. **Embed** turns the pasted objects into an *embedded presentation object* (it holds a one-slide .pptx the size of the objects and shows that slide's picture); double-click it to open that presentation in a new tab, and saved as PPTX it is a standard embedded presentation object. Pasted slides offer destination theme / source formatting / picture, and text pasted while typing destination theme / source formatting / text only.
- **Paste** (`Ctrl+V`, the toolbar, the menu) pastes what was copied last. When text, formatted text, a picture or a file was copied in another program after objects or slides were copied here, that is what arrives (text as a text box, a picture as a picture object). Objects copied here also go to the system clipboard as text, so they paste into other programs.
- **Edit › Paste Special…** (`Ctrl+Alt+V`): MyOfficeWorks presentation objects, HTML, unformatted text, a PNG picture or an SVG picture. **Edit › Paste as Text Only** and `Ctrl+Shift+V` while typing paste plain text.

### AutoCorrect and AutoFit Options

- As you type: straight quotes → smart quotes, `--` → em dash, (c) → ©, 1/2 → ½, 1st → superscript, `- ` / `1. ` at the start of a paragraph → automatic bullets / numbering, URLs and e-mail addresses → hyperlinks, sentence capitals and the Korean / English replacement list. **Format › Paragraph › AutoCorrect Options…** (**Settings › Proofing › AutoCorrect**) turns each option on or off and edits the list.
- When text overflows its placeholder the ⚡ **AutoFit Options** button offers **AutoFit Text to Placeholder, Stop Fitting, Split Text Between Two Slides, Continue on a New Slide, Change to Two Columns**.

### Styles Pane

**Format › Styles › Styles Pane** lists the document's paragraph, character and list styles drawn in their own look. Click to apply; **New** (or **Create … Style from Selection**) creates a style from the selection; **Update** redefines the style from the selection and every text using it follows. Right-click to rename or delete (the formatting stays).

### Date & Time, slide number fields, Symbol

- **Insert › Text › Date & Time**: 13 formats in the language you pick (with flags); **Update automatically** inserts a field, otherwise fixed text. The Header & Footer date takes the same format and language.
- While typing, **Insert › Text › Slide Number Field / Slide Count Field** show the slide's number and the slide count live on every slide.
- **Insert › Equations & Symbols › Symbol…**: all of Unicode — font (installed fonts on the desktop), subset (Unicode block), search by name (e.g. copyright, arrow), character code (Unicode hex / ASCII decimal), recently used symbols and a **Special Characters** tab (em dash, ©, ®, ™, §, ¶, non-breaking space …). The window stays open for several symbols.

---

## 9. Text effects, Art Text, equations

### Shape styles and effects

The Format tab has **Shape Styles** (42: 7 colours × colored outline, colored fill, light fill, subtle, moderate, intense effect) and **Effects** (shadow: 9 outer, 9 inner, 5 perspective; glow; soft edges; 9 reflections; **3-D Format**: 12 bevels, depth, contour, material, lighting, angle; **3-D Rotation**: parallel / oblique / perspective presets plus X/Y/Z and perspective).

### Text effects and Art Text

Select an object with text and open **Format › Font › Text Effects** (or **Text Effects** in the Format tab): 20 **Art Text styles**, **Text Fill** (solid, gradient, picture, none), **Text Outline**, shadow, glow, reflection, bevel, 3-D rotation and **Transform** (33 warps: arch, circle, button, waves, inflate, deflate, slant, chevron, triangle, can, curve, fade, cascade, ring, stop …, with an **Amount** slider). Transformed text bends glyph by glyph along the path; while you edit it shows as plain text. **Insert › Text › Art Text** adds large decorative text directly.

![Text effects](images/en/text-effects.jpg)

### Equations

**Insert › Equations & Symbols › Equation** (or the equation section of the Format tab) opens the equation editor.

- The structure buttons at the top (**Fraction · Script · Radical · Integral · Large Operator · Bracket · Function · Accent · Limit and Log · Operator · Matrix · Built-in Equations**) open galleries; the structure goes into the LaTeX box at the caret, and the caret moves into the first empty `{}`.
- The symbol palette below (Basic Math, Greek, Letter-like, Operators, Arrows, Relations, Geometry) inserts symbols.
- The preview follows your typing; choose size, colour, style (Professional = display / Inline) and alignment.
- Built-ins: area of a circle, binomial theorem, expansion of a sum, Fourier series, Pythagorean theorem, quadratic formula, Taylor expansion, trig identities 1 and 2.
- Double-click an equation on the slide to edit it again. With an equation selected, the Format tab shows its LaTeX, the structure buttons, size, colour and style.
- Input is **LaTeX or UnicodeMath (linear)**: with UnicodeMath type linear forms such as (a+b)/c, x^2, √(x), ∑_(i=1)^n▒x_i, \alpha; switching converts between them. **Professional / Linear** display is also under **Format › Equation Conversions**.
- While typing, `Alt+=` (or **Insert › Equations & Symbols › Inline Equation in Text**) puts an equation inside the paragraph; double-click it to edit.
- Saved as PPTX, equations become OOXML equations and stay editable in other programs (inline ones inside their paragraph).

![Equation editor](images/en/equation.jpg)

### Ink Equation

**Insert › Equations & Symbols › Ink Equation…** (or **Ink Equation…** in the equation editor): write the equation with the mouse or a pen and press **Recognize**; the provider of Settings › AI reads the picture into LaTeX. A local AI server needs a model that can read images (llava, llama3.2-vision, qwen2.5vl, gemma3 …). When the chosen model cannot, another installed vision model is used; when none is installed you are told what to install. Claude works as it is. Correct the result if needed and press **Insert**.

---

## 10. Shapes, lines, pen

- **Insert › Shapes & Lines › Shape** or the toolbar shape button: Basic Shapes, Block Arrows, Flowchart, Stars and Banners, Callouts, Equation Shapes. Every standard OOXML preset shape is there (diagonal-corner rectangles, gears, funnel, ribbons, callouts 1–3, arrow callouts, flowchart storages …), with yellow adjust handles. Pick one, then drag on the slide.
- **Insert › Shapes & Lines › Shape › Shape Library…**: 300+ shapes in 13 categories (objects, animals, nature, symbols, education, arts, science, people, places, transportation, work, food, activities), searchable in Korean and English; they insert as editable freeforms. **Save to My Shapes…** stores the selection under a name; **My Shapes…** inserts or removes them.
- Yellow handles change the shape (corner radius, arrow width …); the round handle on top rotates. `Shift` keeps the ratio, `Alt` resizes from the centre. While you resize, the content (shapes, pictures, group members, table cells, text wrapping) is drawn at the new size right away (players such as videos and 3-D models only show their frame).
- **Format** tab: **Fill** and **Line** ([below](#fill-line-and-the-colour-pop-up)), **Change Shape**, **Shape Styles**, **Effects** ([chapter 9](#9-text-effects-art-text-equations)).
- **Insert › Shapes & Lines › Line**: **Line · Arrow · Double Arrow · Elbow Connector · Curved Connector**. Drop a connector end on a shape's connection point and it follows the shape. Choose the start / end arrowheads.
- **Pen (Freeform)** (`P`): draw freely with the mouse; the stroke becomes a freeform shape.
- **Navigator › Insert & Shapes** (above the Image Library): a second row holds what is inserted most (picture, icon, table, chart ▾, diagram ▾, video, audio, equation, symbol, Art Text, hyperlink, zoom, 3D model); a tool row with **Text Box · Line · Arrow · Double Arrow · Elbow Connector · Curved Connector · Pen** and **Shape Library · My Shapes**, then every shape by category (Basic Shapes, Block Arrows, Flowchart, Stars and Banners, Callouts, Equation Shapes). Click a shape and drag on the slide (a plain click gives the default size); **double-click** to keep drawing it until `Esc`. The armed tool shows pressed; click it again to cancel. Drag a shape onto the slide to drop it there.

![Shape menu](images/en/shape-menu.jpg)

![Shapes and lines](images/en/shapes-lines.jpg)

### Fill, line and the colour pop-up

![Fill and the colour pop-up](images/en/fill-line.jpg)

- **Colour pop-up**: every fill, line and text colour button opens it — the 10 theme colours with five tint / shade rows (Lighter 80/60/40 %, Darker 25/50 %), Standard Colors and Recent Colors. Theme picks follow the theme when it changes. The **Transparency** slider sets the transparency of the current colour and of the next pick. Buttons: **No Color**, **More Colors…** (Standard honeycomb; Custom: hue × saturation square with a luminance bar, Red / Green / Blue, Hue / Sat / Lum, Hex, transparency), **Color Wheel…** (a colour wheel with brightness, 48 crayons, palettes: Standard, Classic, Crayons, Web Safe, Grayscale, Pastel, Earth Tones) and **Eyedropper**.
- **Fill** (Format tab › Fill): No fill, Solid, Gradient, Picture or texture, Pattern, Slide background. **Gradient**: gallery (theme gradients and 24 presets), type (linear, radial, rectangular, path), direction, angle, the stop bar (click the bar to add a stop, drag to move it, Add / Remove buttons), the selected stop's colour, position, transparency and brightness, Rotate with shape. **Picture or texture**: a picture file, 24 textures, tiling (offsets, scale, alignment, mirror) or stretch offsets, transparency. **Pattern**: 54 patterns with foreground and background colour. **Slide background** shows the slide's background through the shape. Slide backgrounds ([chapter 18](#18-slide-master-and-backgrounds)) use the same fill types.
- **Line** (Format tab › Line): No line, Solid line, Gradient line; colour and transparency; width; compound type (single, double, thick-thin, thin-thick, triple); dashes; cap (flat, round, square); join (round, bevel, miter); begin / end arrow type and size; **Sketched** style (curved, freehand, scribble — a hand-drawn look); Align inside.

### Graphics (SVG)

Selecting an SVG picture shows the **Graphics** section of the Format tab (also **Format › Picture › Graphics**): **Graphics Fill**, **Graphics Outline** with width, **Graphics Styles** (28), **Convert to Shape** (each part of the SVG becomes a freeform in a group, keeping its fill and outline) and **Reset Graphic**. Recoloured graphics are saved to PPTX files as SVG plus a PNG copy.

### Merge Shapes, Edit Points, Break Apart

- Select two or more shapes and choose **Format (or Arrange) › Merge Shapes › Union · Combine · Fragment · Intersect · Subtract**. The result is a freeform with the formatting (and text) of the first shape picked; Subtract removes the others from the first one.
- **Format › Shape › Edit Points**: drag points, click a segment to add a point, `Ctrl`+click a point to delete it; right-click a point for smooth / straight / corner point, add / delete point and open / close path; `Esc` ends.
- **Format › Shape › Convert to Freeform**, and **Break Apart** splits a shape made of several parts into separate shapes.

### Draw tab (pens, ink)

- The toolbar's **Draw Tab** button (or the **Draw** menu) opens the Draw bar: Select, **Lasso Select**, **Eraser** (stroke / point / segment), the pen gallery (pens, pencil, highlighters), **Add Pen**, **Draw with Touch**, **Ruler**, **Ink to Shape**, **Ink to Text**, **Ink to Math**, **Ink Replay**, **Replay Animation**, **Convert to Shape**, **Erase All Ink on Slide** and **Drawing Options** (stroke smoothing, pressure, eraser size).
- Pick a pen and drag: the strokes become an ink object (pen pressure → width). Click the selected pen again for thickness, colour and effects (Rainbow, Galaxy, Gold, Silver, Bronze, Rose Gold, Lava, Ocean, Pearl).
- Drag the **Ruler** to move it and turn it with the wheel (1°, Shift 15°); strokes along its edge come out straight.
- With **Ink to Shape** on, lines, arrows, rectangles, triangles, circles, ellipses, diamonds, pentagons, hexagons, stars … become real shapes (recognised offline). **Ink to Text / Math** use the vision model of Settings › AI.
- Click a stroke to select, move or resize ink; the **Ink** section of the Format pane changes colour, thickness and effect. **Ink Replay** redraws it in the order it was drawn, and the animations "Replay" and "Rewind" do it in the show. Saved as PPTX, ink stays standard OOXML ink.

![Draw tab](images/en/draw-bar.jpg)

---

## 11. Pictures

- **Insert › Pictures › Picture…**: PNG, JPEG, GIF, WebP, SVG and many more ([below](#picture-formats)). You can also drop or paste a file onto the slide. A picture placeholder takes the picture in its place.
- **File › Import › Images as Slides…**: one slide per picture.
- Select a picture: the Format tab shows the **Picture** tools (Corrections, Color, Artistic Effects, Transparency, Remove Background, Color Eraser, Set Transparent Color, Picture Styles, Picture Border, Picture Effects, Crop, Edit Mask, Compress Pictures, Change Picture, Reset, Save as Picture) and the **Adjust Picture** sliders (sharpness, brightness, contrast, saturation, temperature, transparency, recolor, artistic effect and intensity). The same commands are in **Format › Picture** and the picture's right-click menu.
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

### Remove Background and Color Eraser

- **Remove Background** detects the foreground automatically and shows in magenta what goes. Fix it with **Mark Areas to Keep** (green pen) and **Mark Areas to Remove** (red pen); **Redraw Rectangle** limits the subject. **Keep Changes** applies, **Discard All Changes** removes the background removal.
- **Color Eraser**: on the slide, press on a colour and drag — the farther you drag, the more similar colour goes (magenta preview); `Alt`-drag removes that colour everywhere. Use **Reset · Done** on the bar or `Esc`.

![Remove Background](images/en/remove-background.jpg)

### Crop

- **Crop**: drag the black crop handles, drag inside to move the picture, then click **Crop** again to finish.
- **Crop to Shape** (every shape), **Aspect Ratio** (1:1, 2:3, 3:2, 3:4, 4:3, 3:5, 5:3, 4:5, 5:4, 16:9, 9:16, 16:10, 10:16), **Fill** (covers the box), **Fit** (whole picture inside), **Edit Mask** (move / resize the picture inside its mask).

![Crop](images/en/picture-crop.jpg)

### Compress, change, reset, save as picture

- **Compress Pictures…** re-encodes pictures for a resolution (HD 330, Print 220, Web 150, E-mail 96 ppi, default 220 ppi); **Delete cropped areas** really removes cropped parts; untick **Apply only to selected pictures** for every picture of the document.
- **Change Picture…** swaps the picture but keeps size, position and formatting. **Reset Picture** discards all formatting; **Reset Picture & Size** also resets crop and size.
- **Save as Picture…** (right-click menu, Format › Picture): the selected objects (groups too) as PNG, JPEG or SVG, scale 1–4×, transparent background for PNG; with nothing selected the current slide. SVG is real vector output — shapes, lines, text, tables, charts and icons become SVG shapes and text (only pictures are embedded images).

### Photo Album

**Insert › Pictures › Photo Album…**: add pictures with **File/Disk…**, reorder / remove, rotate, change brightness and contrast; **New Text Box** inserts a text slot. Choose the picture options (captions below all pictures, all pictures black and white), picture layout (fit to slide, 1 / 2 / 4 pictures, with title), frame shape and theme, then **Create** — a new document opens in a new tab. In that document **Insert › Pictures › Edit Photo Album…** reopens the window; **Update** rebuilds only the album slides (slides you added yourself stay).

![Photo Album](images/en/photo-album.jpg)

### Screenshot

**Insert › Pictures › Screenshot**: on the Windows desktop the open windows of other programs are listed with previews; click one to insert its picture. **Screen Clipping…** hides this program, captures the whole screen and lets you drag the region to insert. On the web and other systems the browser's screen picker chooses a screen, window or tab, then the same clipping view inserts it.

### Adjust Image and Image Gallery

- Right-click a picture (or **Format › Picture › Adjust Image…**): exposure, highlights, shadows, levels (black / white point), tint, de-noise and **Auto Enhance** (values from the histogram).
- **Insert › Pictures › Image Gallery…** puts several pictures in one object; **Format › Picture › Edit Image Gallery…** sets order, captions, the picture shown, navigation (arrows / dots), fit and picture transition. In the show, click the arrows or dots or swipe to browse.
- **Format › Picture › Object Title & Caption…** adds a title above and a caption below any object.

### Picture formats

Insert › Pictures › Picture, drag & drop, paste, Images as Slides, Change Picture and picture fills / backgrounds take PNG / APNG, JPEG, GIF (animation kept), WebP (animated too), AVIF, BMP, ICO / CUR, SVG / SVGZ, TIFF (multi-page: pick a page or all pages), HEIC / HEIF, JPEG XL, TGA, Photoshop PSD / PSB (the flattened composite), EMF / WMF / EMZ / WMZ, DDS, camera RAW (DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF … — their embedded preview), PCX and PNM (PBM, PGM, PPM, PAM). Formats the screen cannot draw get a display copy and the original is kept in the document, so a PPTX save writes the EMF / WMF / TIFF original. EMF / WMF are drawn by Windows GDI on the Windows desktop and by a bundled renderer on the web.

### Online Pictures and Stock Images

Use **Insert › Pictures › Online Pictures…** or **Insert › Pictures › Stock Images…** (the globe icon of an empty content placeholder opens the same window). Pick a tab (Images, Illustrations, Icons, Stickers, Videos, 3D Models), type a search and press **Search**: the open, key-less services **Openverse** and **Wikimedia Commons** are searched (source buttons: Openverse / Wikimedia Commons / Both). Filters: **License** (any CC, commercial use, modify, both), **Layout** (horizontal, vertical, square), **Color** (red, blue … black and white — the thumbnails' colours are analysed), **Size** (small, medium, large) and **Creative Commons only** (on by default). Thumbnails load as they scroll into view and more results load at the bottom. Clicking a picture shows its title, author, license (link), source, size and the attribution line on the right; Ctrl+click picks several. **Insert** (or a double-click) downloads the picture onto the slide (into the selected empty picture placeholder, if there is one), writes the attribution as its **alt text** and — with **Add the attribution as a caption** on — as a caption under it. When you are offline or the service can't be reached the window says so and offers **Retry** and **Use Image Library** (the built-in pictures). Check each license and credit the author.

---

## 12. Image library

The **Image Library** section at the bottom of the Navigator holds 648 original pictures in 22 categories, including 120 emoticons (emoticons, hands & hearts, people & business, office & education, charts, nature, weather, seasons & holidays — New Year 2027, Seollal, Chuseok, Christmas, birthdays, weddings — food, travel, animals, science, medical, sports, music & arts, badges & stamps, frames & borders, backgrounds, arrows & callouts, dividers, stickers and one-colour icons). All of them were drawn for this program.

![Image library](images/en/image-library.jpg)

- Pick a category (with its picture count), **Favorites** or **Recently Used** from the button at the top.
- The pictures are small tiles, normally 8 per row (3, 4, 6, 8 or 12 depending on the panel width).
- Type a Korean or English name or keyword (e.g. heart, 케이크, new year) in the search box.
- Click a picture to insert it in the middle of the slide, or drag it onto the slide to drop it where you want. Clicking a background sets it as the current slide's background.
- Right-click menu: **Insert on Slide, Insert as Editable Shape** (one-colour icons — the fill colour can be changed), **Set as Slide Background, Add to / Remove from Favorites, Copy** (then Paste).
- Inserted pictures are normal pictures, so all picture formatting works on them.
- **Insert › Pictures › Image Library…** opens the Navigator and the library and puts the cursor in the search box. Rows are always full; a search result's last row widens its pictures so there are no empty slots.
- Drag the divider above it to change its height; fold it with the button on its title (or double-click the title). Sizes and folded states are remembered.

---

## 13. Tables

- **Insert › Table…**: choose the number of **rows · columns**, or draw one with **Insert › Table › Draw Table**.
- Select a table and the Task Pane's Format tab shows the **Table Design · Borders · Shading & Effects · Rows & Columns · Cell · Data (calculated table)** sections. The same commands are in **Format › Table** and the table's right-click menu.

![Table Design](images/en/table.jpg)

### Table Styles

Press the **Table Design › Table Styles** button (or **Format › Table › Table Styles…**). The gallery shows the 74 standard OOXML table styles (No Style, Best Match for Document, Light, Medium, Dark — accents 1–6) and 8 Showcase table styles, drawn with the current theme colours. The check boxes turn **Header Row, Total Row, Banded Rows, First Column, Last Column, Banded Columns** on and off. **Clear Table** removes the style and any shading or borders you set. New tables start with "Medium Style 2 - Accent 1".

![Table Styles](images/en/table-styles.jpg)

### Selecting cells, typing, sizes

- With the table selected, a click on a cell edits it and a drag selects several cells. `Shift`+click and `Shift`+arrows extend the selection, arrows and `Tab` move it, typing replaces the cell (`Delete` clears, `Ctrl+C` copies as tab-separated text and HTML).
- Drag a column or row border to resize it live. Rows grow with their text.
- **Rows & Columns**: row height / column width (pt), Insert Above / Below / Left / Right, delete rows / columns / table, select row / column / table, **Distribute Rows · Distribute Columns**, **Merge Cells** (any rectangle), **Split Cells…** (columns × rows).
- **Cell**: margins (Normal, None, Narrow, Wide, Custom…), text direction (horizontal, 90°, 270°, stacked), vertical and horizontal alignment.

### Borders, Draw Table, Eraser, shading

- Select cells, pick the pen style (solid, dash, dot …), weight (0.25–6 pt) and colour in **Borders**, then a border button (All, Outside, Inside, No Border, Top, Bottom, Left, Right, Inside Horizontal / Vertical, Diagonal Down / Up); right-click › Borders does the same.
- With **Draw Table** on, drag on an empty spot to draw a new table, drag along a table line to apply the pen to it, drag across a cell horizontally / vertically to split it, or diagonally for a diagonal line. With the **Eraser**, an inner line merges its two cells; outer lines and diagonals are removed. `Esc` ends the tool.
- **Shading & Effects**: cell shading (with a button back to the style's shading), 12 cell bevels, table shadow and reflection.

### Calculated tables: formulas, formats, sort, highlighting

- Type a formula starting with `=` in a cell: `=SUM(B2:B5)`, `=AVERAGE(…)`, `MIN`, `MAX`, `COUNT`, arithmetic, cell references (A1). Results recalculate when values change; editing the cell shows the formula again. **Insert Formula (Sum)** puts a total (etc.) under (or right of) the selected range.
- **Cell Data Format…**: Automatic, Number (decimals, thousands separator), Currency ($ ₩ € £ ¥), Percentage, Date, Text.
- Header rows / columns and footer rows (0–5), alternating row colour, **Sort Ascending / Descending** (header and footer rows stay) and **Conditional Highlighting…** (rules: range, condition such as greater than, between, contains …, fill, text colour, bold).

### Spreadsheet and Paste as Table

- **Insert › Table › Spreadsheet (XLSX)** adds a worksheet object and opens its editor (formula bar, add rows / columns, bold / italic, data format, fill, gridlines and headings, preview). Edit it again with right-click › **Edit Worksheet…**. Saved as PPTX it is an embedded XLSX workbook (with formulas) that other programs open in a spreadsheet application.
- Pasting (`Ctrl+V`) a table from a spreadsheet, a word processor or a web page, or tab-separated text, fills the selected cells (the table grows as needed) or makes a new table when no cell is selected. **Insert › Table › Paste as Table** does the same.
- Table styles and options, merges, per-side borders (diagonals too), margins, text direction, alignment, bevels, shading and table effects are saved to and read from PPTX files. Settings that PPTX has no place for (several header rows, alternating row colour, conditional highlighting) are also written as cell formatting so other programs show the same look.

---

## 14. Charts

### Insert Chart

**Insert › Chart › Insert Chart…** opens the chart gallery. Pick a family on the left (**Column, Line, Pie, Bar, Area, X Y (Scatter), Map, Stock, Surface, Radar, Treemap, Sunburst, Histogram, Box & Whisker, Waterfall, Funnel, Combo, Templates**) and a subtype at the top (61 in all: clustered / stacked / 100 % stacked, 3-D, markers, smooth lines, bubble, pie of pie / bar of pie, four stock charts, wireframe and contour surfaces …); the preview shows it with sample data and **Insert** adds it. The **Insert › Chart** submenu and the toolbar chart button insert any subtype directly.

![Insert Chart](images/en/chart-gallery.jpg)

### Chart Design

With a chart selected the Task Pane's Format tab shows the **Chart Design · Chart Elements · Format** sections (the same commands are in **Format › Chart**).

- **Type** opens **Change Chart Type** (in the Combo family each series gets its chart type and **Secondary Axis**). **Stacked** turns a column / bar / line / area chart into its stacked form.
- **Quick Layout** (11), **Chart Styles** (16) and **Change Colors** (4 colorful palettes and 13 monochromatic palettes from the theme accents) apply with a click on their preview. **Switch Row/Column** swaps series and categories.
- **Select Data…** renames, reorders, adds, removes and hides series, edits and hides category labels, and sets **Show Empty Cells As** (gaps / zero / connect with line). **Chart Filters…** shows or hides series and categories.
- **Save as Template…** stores the chart's formatting under a name; **Apply Template** or Change Chart Type › Templates applies it to another chart. **Format › Chart › Export Template File (.crtx)… / Open Template File (.crtx)…** exchange chart template files with other programs.

![Chart Design](images/en/chart-format.jpg)

### Edit Data

**Edit Data…** (or double-click the chart) is a spreadsheet grid (columns A, B, C …): the first row holds the series names, the first column the categories. It takes formulas — `=SUM(B2:B5)`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `ROUND`, `ABS`, `SQRT`, `PRODUCT`, `+ − × ÷ ^ %` — and has a formula bar, `Enter` / `Tab` navigation, pasting of tab-separated tables (from spreadsheets and others), **Add Row · Add Column · Delete Row · Delete Column** and a preview.

![Edit Data](images/en/chart-data.jpg)

### Chart elements and formatting

- **Chart Elements**: chart title, axes (horizontal, vertical), axis titles, gridlines (major / minor, both directions), data labels (position; value, category name, series name, percentage, bubble size, legend key), data table, error bars (standard error, percentage, standard deviation, fixed value), trendlines (linear, exponential, logarithmic, polynomial, power, moving average), legend (position, overlay), drop / high-low / series lines and up/down bars.
- In **Format** pick a **Target** (chart area, plot area, chart title, legend, horizontal / vertical / secondary vertical axis, each series) or click a bar, line or slice of the selected chart (click again for that data point).
  - **Chart area**: fill, border, rounded corners, chart font, size and colour; 3-D charts add rotation, perspective, depth, right-angle axes and the column shape (box, cylinder, cone, pyramid).
  - **Axis**: minimum / maximum / major / minor units, logarithmic scale, reverse order, number format (list or a format code such as `#,##0`, `0.0%`, `"₩"#,##0`), where the other axis crosses, label position, tick marks, gridlines, axis line colour.
  - **Series**: fill (solid, gradient, pattern, none), border, marker, smoothed line, secondary axis, chart type (combo), gap width and overlap, invert if negative, vary colours by point, explosion, angle of first slice, doughnut hole size, shadow / glow / soft edges, trendline and error-bar options.
  - **Data point**: colour, explosion, label and, for waterfalls, **Set as Total**. Per type: pie of pie, bubble scale, histogram / Pareto bins, box & whisker (quartiles, mean, outliers), waterfall connectors, treemap labels.
- **Map charts**: put country names (Korean or English), ISO codes (KR, KOR, 410) or Korean province names in the categories; the offline map (177 countries, 17 provinces) is coloured by value.
- Chart builds (**Effect Options › Chart**: by series, by category, by element) work for every chart type.
- Saved as PPTX, classic charts become standard OOXML charts and histogram, Pareto, box & whisker, waterfall, funnel, treemap, sunburst and map become newer chart types, each with its embedded spreadsheet (XLSX) data so "Edit Data" works in other programs; charts made in other programs open natively. Saved as OpenDocument (.odp) a chart takes the closest ODF chart type and comes back exactly when this app opens the file.

---

## 15. Diagram Graphics, icons and more

- **Diagram Graphic**: List, Process, Cycle, Hierarchy, Pyramid, Matrix, Timeline, Venn. Type the **items (one per line)** and they are drawn with theme-coloured shapes. The result is a group you can ungroup and edit.
- **Icon…**: 192 line icons. Search with the **Search** box and change the colour in the **Format** tab. For more pictures use the [image library](#12-image-library).
- **Hyperlink…** (`Ctrl+K`): select text or an object and under **Link to** pick **Existing File or Web Page** (address, Browse for File), **Place in This Document** (first / last / next / previous slide, slide titles, custom shows with "Show and return", with a slide preview), **Create New Document** (name and path; "edit now" opens it in a new tab) or **E-mail Address** (address and subject). **Text to display** replaces the selected words; **ScreenTip…** is shown when the pointer rests on the link in the editor and the show. Linked text uses the theme's hyperlink colour with an underline; links followed in the show turn the followed-hyperlink colour. Right-click menu: **Edit Link · Open Link · Copy Link · Remove Link**.
- **Memo** ([chapter 22](#22-co-authoring-versions-comments-compare-protection)), **Art Text**, **Equation**, **Ink Equation…** ([chapter 9](#9-text-effects-art-text-equations)), **Symbol…**, **Date & Time**, **Slide Number**.

![Insert Diagram Graphic](images/en/diagram-graphic.jpg)

![Diagram Graphic result](images/en/diagram-graphic-result.jpg)

![Icons](images/en/icons.jpg)

### Diagram Graphic Design and Convert to Diagram Graphic

- With a Diagram Graphic selected, the **Diagram Graphic Design** section of the Format tab (**Format › Diagram Graphic › Diagram Graphic Design**, right-click menu) has **Add Shape After / Before / Above / Below, Add Assistant, Promote / Demote, Move Up / Down, Right to Left, Delete Shape, Layout** (every layout), the **Change Colors** and **Diagram Graphic Styles** galleries and **Reset Graphic**.
- The **Text Pane** edits the items as an outline (`Enter` adds, `Tab` / `Shift+Tab` change the level, `Alt+Shift+↑/↓` move, `Backspace` on an empty row deletes).
- Select a text box or placeholder with bullets and right-click › **Convert to Diagram Graphic…** (also **Format › Diagram Graphic › Convert to Diagram Graphic…** and **Insert › Diagram Graphic › Convert to Diagram Graphic…**). Every tile of the gallery is drawn from your own text; hovering a tile shows a live preview of the whole slide on the right. Nested bullets become levels in the Hierarchy layouts and bullets inside their parent's shape in list and process layouts. Double-click a tile or press **Convert** (one undo step).
- The other way round, **Convert to Text** makes a bulleted text box keeping the levels and **Convert to Shapes** ungroups it into editable shapes. Saved as PPTX, the levels stay the tree of the OOXML diagram data.

### Drag & drop and attached files

- Drag files from Explorer / Finder, pictures, links and text from a web browser, or text from another program onto the slide: each lands **where you drop it**. While dragging, the slide gets a dashed frame, the drop point a cross-hair, and a picture or placeholder under the pointer a green box with a label saying what will happen. Several files cascade 30 px apart, and one drop is one undo step.
- By type: pictures → pictures, SVG → vector picture, video / audio → media, 3D models → 3D objects, CSV / TSV / spreadsheet (.xlsx) → a table, DOCX document (.docx) / .md / .txt → new slides from the outline, .html → a text box, presentations → a new tab, PDF and any other file → an attached-file object. A picture dragged from a web page is downloaded and inserted; a link becomes hyperlinked text. Font files (.ttf / .otf) are loaded for use in this window right away (they are not stored in the document — install them in the OS to keep them).
- Hold `Shift` (or `Alt`) while dropping, or drop a picture on a picture, for the **drop menu**: Insert Here, Replace Picture, Set as Slide Background, Insert as Object (Icon / Preview), for a PDF Each Page as a Picture / Each Page as a New Slide, for table files Insert as Chart, for DOCX / text Insert as Text Box / Open as New Document, for presentations Open as New Document / Insert Slides, for video / audio Insert and Link to File, and Cancel. A picture dropped on an empty picture placeholder fills it without asking.
- Dropped on the **slide list** at the left, a green line shows where the new slides go (one per picture, one per PDF page, a presentation's slides, outline slides …).
- **Insert › Objects & Add-ins › Object (Attach File)…**, or dropping a file such as a PDF or an archive, makes an **attached-file object**: a card with a preview (first PDF page, a presentation's first slide, a DOCX document's first page, the first rows of an XLSX / CSV file, the first lines of a text file, a video frame, an audio waveform) or a coloured icon by type, with the file name, kind and size. The file itself is stored in the document. Double-click or right-click: **Open File, Save a Copy of the File…, Display as Preview / Display as Icon**. Saved as PPTX it is an embedded "Package" object.
- Files larger than **Settings › General › Drop file size warning (MB)** (200 MB by default) ask first (Skip Large Files / Insert Anyway); large or many files show a progress window (with Stop).

### Manage Add-ins

**Insert › Objects & Add-ins › Add-ins › Manage Add-ins…** lists the seven built-in add-ins as cards (Online Pictures & Stock Media, Live Polls & Quizzes, QR Code Generator, Timer / Countdown, Progress Bar, Agenda Generator, Lorem Ipsum). Turning **Enabled** off removes an add-in from the menus and disables its commands; **Open** runs it. No keys or accounts are needed.

### QR Code

**Insert › Objects & Add-ins › Add-ins › QR Code…**: enter the address or text, a caption, the error correction (low, medium, quartile, high) and the module style (square, dots, rounded); the preview follows and **Insert** adds a QR code object. The Format pane changes the text, caption, code colour, background and quiet zone. It prints and exports like a picture and is saved to PPTX as a picture.

### Timer and Countdown

**Insert › Objects & Add-ins › Add-ins › Timer / Countdown…**: mode (countdown, stopwatch), time (minutes:seconds, or the 1 / 2 / 3 / 5 / 10 / 15 minute buttons), style (digital, ring, bar), at the end (nothing, flash, beep, next slide) and start when the slide appears. The timer runs in the slide show; click it to pause or resume, and after the end a click starts it again. The Format pane sets the end text, the warning (seconds left when it turns red) and the colours.

### Progress Bar

**Insert › Objects & Add-ins › Add-ins › Progress Bar…**: add to (all slides = the slide masters, or this slide only), position (bottom, top), style (bar, dots, segments, numbers), height, colour, show the numbers and skip the first slide. Each slide draws its own position among the slides that are not hidden. Open it again and use **Remove Progress Bar** to take it off every slide.

### Agenda Slide

**Insert › Objects & Add-ins › Add-ins › Agenda Slide…**: choose the title, the items (section names or slide titles) and whether each item links to its slide; a numbered agenda slide is added after the current slide. When sections or titles change, **Add-ins › Update Agenda** rebuilds every agenda slide.

### Lorem Ipsum

**Insert › Objects & Add-ins › Add-ins › Placeholder Text (Lorem Ipsum)…**: language (flag buttons: Korean / Latin), number of paragraphs and sentences per paragraph. A selected text box gets the text; otherwise a new text box is added.

---

## 16. Media, 3D models, recording

**Insert › Media › Video › Video…** / **Insert › Media › Audio › Audio…**: MP4, WebM, MP3, WAV, OGG and more. The files are stored inside the document.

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
- Right-click a video › **Format Video (Corrections, Color, Styles)…**: brightness / contrast grid and sliders, Recolor (grayscale, sepia, washout, black and white, accent duotones), saturation and 33 Video Styles (frames, shadows, reflections, glow, bevels, perspective, monitor …), applied live in the editor and the show.
- **Slide Show › Media**: **Compress Media…** (re-encodes to Full HD 1080p / HD 720p / Standard 480p and reports the sizes before / after; a file that would not get smaller is kept), **Optimize Media Compatibility** (converts to MP4 when the browser can encode H.264), **Save Media As…** (the embedded file). Re-encoding plays the media in real time with a progress bar.

### Online Video

**Insert › Media › Video › Online Video…**: paste a video-sharing site address or embed code (`<iframe>`). The detected service and a preview appear and a start time in the address (t=…) is filled in. Set the start / end time, Start (When Clicked On / Automatically), Loop and Mute, then **Insert**. The editor, exports and print show the service's thumbnail as the poster frame; in the show the play button (or Automatically) starts the embedded player. The Format tab's **Online Video** section edits the address, times and start mode and refreshes the poster. Saved as PPTX it becomes a standard online video object.

### Record Audio, Screen Recording, Live Video

- **Insert › Media › Audio › Record Audio…**: choose the microphone, watch the level meter, press **Record** (Pause / Resume as needed) and **Stop**. Listen, name it and press **Insert**.
- **Insert › Media › Screen Recording…**: **Select Screen** picks a screen, window or tab; **Select Area** lets you drag the part to record. Choose audio, microphone and pointer, then Record → Stop → **Insert** (a video). Keep the app window open while recording an area.
- **Insert › Media › Video › Live Video (Camera)…**: choose the camera and mirroring; the camera object shows the live feed in the editor and the show. The Format tab changes the camera, shape (oval by default), border and **Snapshot as Placeholder**; thumbnails, export and print use the placeholder picture.

![Record Audio](images/en/record-audio.jpg)

### 3D models

**Insert › Media › 3D Model…** (.glb .gltf .obj .stl .fbx, or drop the file).

- Drag the 3D rotate handle in the middle to turn the model. With **Pan & Zoom** on, drag inside the frame to move it and drag the magnifier handle up / down to zoom.
- The **3D Model Views** gallery (16 presets: Front, Back, Top, Isometric …), X/Y/Z rotation and zoom fields, **Reset View**, **Change Model…**, colour.
- The Animate tab has **Arrive · Turntable · Swing · Jump & Turn · Leave (3D)**.
- Models with built-in (glTF / FBX) animations get a **Model Animation** section: play, loop, scene and speed — played in the editor, the show and movie exports.
- Thumbnails, export and print use a snapshot of the current view.

![3D model](images/en/model-3d.jpg)

### Record Slide Show

**Slide Show › Record Slide Show › Record from Current Slide / Record from Beginning**. In the recording window choose the microphone and camera, press **Record**, then →/`Space` for the next build or slide and ← for the previous one. Pen, highlighter, laser pointer, eraser and colour are recorded with their timing. Pause / Resume, **Retake Slide**, and clear the recording of this slide or of all slides. **Save and Close** stores narration, camera, ink and timings per slide. With **Use Recorded Timings and Narrations** on, the show plays them automatically; in the presenter view `M` turns narration off / on. **Clear Recording** removes them.

- **Teleprompter** shows the speaker notes in a band at the top of the stage (by the camera) that scrolls at the chosen speed while recording (pause, back to start, speed, text size).
- With the camera on, **Camera background** offers **Blur** or **Replace** (color key). Blur uses the device's own background blur when it has one (e.g. Windows Studio Effects); otherwise press **Learn Background** after stepping out of the picture — the background is remembered and only you stay sharp. Replace swaps a key colour (e.g. a green screen) for a blurred, solid or picture background.

### Soundtrack

**Insert › Media › Audio › Soundtrack…**, **Slide Show › Soundtrack…** or **Soundtrack** in the Document tab. Choose **Off / Play Once / Loop**, add audio files to the playlist and reorder them. It plays from the start of the show across all slides and is mixed into the movie export.

![Soundtrack](images/en/soundtrack.jpg)

### Stock Videos and Online 3D Models

**Insert › Media › Video › Stock Videos…** searches openly licensed videos (webm / ogv) on Wikimedia Commons, downloads one (a ≤ 720p copy to keep it small) and inserts it as a video. **Insert › Media › Online 3D Models…** searches STL models on Wikimedia Commons and inserts them as 3D models. Both put the author and license into the alt text and, if chosen, a caption. There is no reliable key-less glTF / GLB library, so 3D models come from Wikimedia Commons (STL) only.

---

## 17. Arrange, group, Selection Pane

The **Arrange** menu (applies to all selected objects):

| Command | Shortcut |
|---|---|
| Bring to Front / Bring Forward | `Ctrl+Shift+]` / `Ctrl+Alt+]` |
| Send Backward / Send to Back | `Ctrl+Alt+[` / `Ctrl+Shift+[` |
| Align: Left · Center · Right · Top · Middle · Bottom, **Align to Slide / Align Selected Objects** | — |
| Distribute: Horizontally · Vertically (3 or more) | — |
| Group / Ungroup / **Regroup** | `Ctrl+G` / `Ctrl+Shift+G` / `Ctrl+Shift+J` |
| Merge Shapes | — |
| Rotate Right 90° · Rotate Left 90° · **Rotate by Degrees…** · Flip Horizontal · Flip Vertical | — |
| **Size and Position…** | — |
| Lock / Unlock | `Ctrl+Alt+L` |
| Hide Object · Show All Objects | — |
| **Selection Pane** · **Edit Alt Text…** | `Alt+F10` · — |

- **Size and Position…**: height, width, rotation, scale (%), lock aspect ratio, relative to the original picture size, position from the top-left corner or the centre.
- **Edit Alt Text…**: a description for screen readers and **Mark as decorative**.
- Locked objects cannot be selected by clicking. Arrow keys nudge by 1 px (`Shift`: 10 px).
- **Editing inside a group**: click a group once to select it, click again to select the object under the pointer inside it (another object of the same group then takes one click). `Shift`- or `Ctrl`-click adds or removes more objects of the same group. Drag, nudge with the arrow keys, resize with the handles or format it in the Task Pane on its own; the group's box follows its objects. **Double-click** to edit its text straight away (a shape without text gets some). Duplicate (`Ctrl+D`) and Bring Forward / Send Backward work inside that group, and a group left with one object dissolves. Groups in PPTX and PPT files made by other programs behave the same. A rotated or flipped group is edited as a whole.
- **Editing a whole group**: with a group selected, fill, line, font, bold, alignment … on the format bar or in the Task Pane apply to every object in it; position, size, rotation, flips and name apply to the group itself. Select some objects inside a group and press `Ctrl+G` for a group inside it.
- **Set as Default**: right-click a shape, text box or line › **Set as Default Shape / Text Box / Line**: new objects of that kind in this document start with its fill, line, effects, font and paragraph settings (kept with the document). Arrow heads follow the kind of line you insert.
- **Ungroup and Regroup**: Ungroup splits even a rotated or flipped group without moving anything on screen (the group's rotation and flips pass to each object). Select any one of those objects and **Arrange › Regroup** (right-click menu, `Ctrl+Shift+J`) brings the group back with its name, rotation, flips and animations; objects deleted meanwhile are left out, moves and edits stay.

![Arrange menu](images/en/arrange-menu.jpg)

### Selection Pane

The Navigator's **Selection** tab (**View › Selection Pane**, `Alt+F10`) lists the slide's objects front first: click to select (`Ctrl` / `Shift` add), double-click to rename, the eye shows / hides, the lock locks, drag rows to change the stacking order. Groups are an expandable tree, with **Show All / Hide All**.

![Selection Pane](images/en/selection-pane.jpg)

---

## 18. Slide master and backgrounds

- **View › Slide Master** opens the Slide Master view on the layout the current slide uses. The left panel shows every **slide master** (large thumbnail) with its **layouts** below it; the number next to a layout is how many slides use it, and its tooltip lists them. Click a master or a layout to edit it on the slide area with the normal tools (text boxes, shapes, pictures, backgrounds…). Changes reach every slide that uses it at once.
- The **Slide Master bar** above the slide: **Insert Slide Master**, **Insert Layout**, **Delete** (only masters / layouts no slide uses), **Rename**, **Preserve** (keep a master even when no slide uses it), **Insert Placeholder ▾** (Content, Content (Vertical), Text, Text (Vertical), Picture, Chart, Table, Diagram Graphic, Media, Online Image — on layouts), the **Title** and **Footers** check boxes of the layout, **Master Text Styles…**, **Master Theme ▾** (each master can have its own theme), **Format Background…**, **Hide Background Graphics** (the layout does not show the master's shapes) and **Close Master View**. The same commands are under **Slide › Slide Master** and in the right-click menus of the tree and the slide; **Duplicate** and **Delete Unused Layouts** are in the tree's menu.
- **Master text styles**: select the master's title or text placeholder and format it (font, size, colour, bold…), or open **Master Text Styles…** to set the title style and the nine body levels (font, size, colour, bold / italic, alignment, bullet, line spacing, space before / after, indents). Slide titles and texts follow, except what you formatted yourself on a slide.
- **Placeholders** inherit position and formatting from their layout (and the layout from the master). Move or format one on a slide and it keeps your change; **Slide › Reset Slide** puts the layout's position and formatting back (and adds placeholders the layout gained). Text typed into an empty layout placeholder becomes its prompt on new slides. An empty content, chart, table, Diagram Graphic, media or online-image placeholder on a slide shows icons — click one to make that object in the placeholder.
- **New Slide** and **Layout** (toolbar, Slide menu, right-click, Slide tab) list the layouts of the slide's master with small pictures — other masters as sub-menus. Changing the layout moves the text, pictures and objects into the new placeholders of the same kind; nothing is lost.
- **Insert › Text › Header & Footer…**: on slides, the date (updated automatically or fixed), slide number and footer text, optionally not on title slides — **Apply** (selected slides) or **Apply to All**; the footer placeholders come from the layout. On **Notes and Handouts**: date, header, page number and footer.
- **View › Notes Master** / **View › Handout Master**: the printed notes page and handout page. Turn the placeholders on or off (header, date, slide image, body, footer, page number), drag them with the mouse (the blue corner resizes), choose the orientation, the slides per handout page, the notes text font / size / colour and a background. The print window (File › Print, Notes Pages / Handouts) uses them.
- **Hide Master Graphics** hides the master and layout decoration on one slide.
- **Format › Format Background…**: turn off **Use theme background** and choose **Solid · Gradient · Picture · Dynamic**. **Apply to All** gives every slide the same background. In the Slide Master view it sets the master's or the layout's background.
- PPTX files keep all of this: every master with its layouts (names, types, placeholders), master text styles, the notes and handout masters.

![Slide master](images/en/slide-master.jpg)

![Format background](images/en/background.jpg)

### Dynamic backgrounds

**Slide › Dynamic Background** (or Slide tab › Background › **Dynamic**): 14 styles (gradient flow, waves, bokeh, aurora, particles …), three colours and a speed. They move in the show; the editor, thumbnails and exports use a still frame.

![Dynamic background](images/en/dynamic-background.jpg)

---

## 19. Animations, transitions, Zoom, actions

### The Animate tab and the Animation Pane

Select an object and open the Task Pane's **Animate** tab. The top picks **Entrance · Emphasis · Exit · Motion Paths** (Basic / Subtle / Moderate / Exciting / Showcase Builds). The tiles are small, four a row (the full name is the tooltip), and hovering a tile previews it. **Effect Options · Animation Painter · Trigger · Preview** under the tiles and the Animation Pane buttons are icon buttons (the name is the tooltip). **More Entrance Effects… / More Emphasis Effects… / More Exit Effects… / More Motion Paths…** in the Animation menu show the same lists.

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

### Transitions and Transform

Task Pane **Slide** tab (and under the Animate tab) › **Transition**, or **Animation › All Transitions…**. Choose from **Subtle / Exciting / Dynamic Content / Showcase**, previewed on hover. Shred, Fracture, Crush, Origami, Page Curl and others are drawn with WebGL. The Showcase category also has **Anagram** (the letters of one slide move to the same letters of the next), **Iris** (in / out), **Move In**, **Pivot**, **Fade and Move** and **Fade Through Color** (a colour below Effect Options); builds have **Anagram** too. Set **Effect Options, Duration, Sound** (loop until next sound) and **Advance** (on click / after a time), then **Apply to All**.

**Transform**: duplicate a slide, move objects or change their size, rotation, colour or transparency on the copy, and set the copy's transition to **Transform** — the show then glides between the two slides. Objects pair up when one was duplicated from the other or when they have the same **name**. In **Effect Options** choose **Objects / Words / Characters**: with Words or Characters, text pairs up word by word or letter by letter and slides into place; unmatched words fade in or out. Fill and line colours and the line width glide from the old values to the new ones, and text whose words stay the same but whose colour, size or font changed fades from the old look into the new (gradient and picture fills switch at once).

![Transitions](images/en/transitions.jpg)

![Transform by word](images/en/tut-19-transform-words.jpg)

### Zoom

**Insert › Links & Actions › Zoom**: **Summary Zoom…** (sections at the chosen slides + a summary slide), **Section Zoom…**, **Slide Zoom…**. The Format tab sets the target, Return to Zoom, the zoom transition and its duration, Zoom Background and the picture. Clicking it in the show zooms in and comes back.

![Summary Zoom](images/en/zoom-summary.jpg)

### Action Settings and Action Buttons

**Insert › Links & Actions › Action Settings…**: for **Mouse Click** and **Mouse Over** — hyperlink (next / previous / first / last / last viewed / end show / custom show / slide / URL / other file), run program (desktop), sound, highlight click. **Insert › Links & Actions › Action Buttons** adds one of 12 buttons (Back or Previous, Forward or Next, Beginning, End, Home, Information, Return, Video, Document, Sound, Help, Custom) and opens Action Settings.

![Action Settings](images/en/action-settings.jpg)

---

## 20. Slide show, presenter view, Present Online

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

- **Swap Displays** at the top (**Slide Show › Swap Displays**) exchanges the show and presenter displays.
- **Customize** turns the current slide, next slide, notes, clock, timer, ready-to-advance indicator and slide strip on or off, sizes and orders them and saves named layouts (Standard, Large Notes, Slides Only, Next Slide Focus built in). The indicator is red while builds run and green when you can advance.

### Using a presenter remote (USB pointer)

A wireless presenter remote with a USB receiver (laser and air-mouse pointers included) works as a keyboard and mouse, so there is nothing to install: plug it in. Its buttons use the default keys below; change them in **Settings › Presenter Remote** (**Slide Show › Presenter Remote…**).

| Key the remote button sends | Action |
|---|---|
| `PageDown` `→` `↓` `Space` `Enter` `Tab` `N` | Next (one animation step or the next slide) |
| `PageUp` `←` `↑` `Backspace` `Shift+Tab` `P` | Previous |
| `.` or `B` / `,` or `W` | Black / white screen (press again to return) |
| `F5` / `Shift+F5` | Editor: start from the beginning / current slide; in the show: end it (start / stop button) |
| `Esc` | Closes the open help, zoom or pen; otherwise ends the show |
| `L` / `D` or `Ctrl+P` | Laser pointer / pen on and off |
| `E` | Erase all ink |
| `Home` / `End` | First / last slide |
| Media keys ⏭ / ⏮ / ⏯ / ⏹ | Next / previous / play or pause the notes narration or video / end the show |
| Volume keys (option) | Volume down = next, volume up = previous, mute = black screen |
| Wheel / click / pointer movement | Next and previous / next / shows the pointer and laser |

- **Learn**: click **Learn** beside an action, then press the remote's button — its key is added to the action (and removed from any other). Remove one key with its `×`, all of them with **Clear**, and go back to the defaults with **Reset to Defaults**.
- **Test**: click the test box and press a button to see the key received and the action it runs (`Esc` there does not close the window).
- **Held Button Repeat Interval**: a held button advances once per interval (600 ms by default), so slides are not skipped. The wheel also moves one slide per interval.
- **Laser Pointer Gesture**: a **Long Press** or **Double Press** of the **Gesture Button** (the black screen button by default) turns the laser pointer on and off. The button's own action then runs on release (after the double-press interval).
- Switch **Use Media Keys**, **Use Volume Keys** and **Mouse Wheel Advances** on or off. With **Use a Presenter Remote** off only the show's built-in keys remain.
- The same buttons work in the presenter view. In the desktop app the show window takes the keyboard when it opens, and keys left in the main window are forwarded to the show. Remotes differ in the keys they send: for a button that does nothing, check its key with **Test** and assign it with **Learn**.

![Settings › Presenter Remote](images/en/settings-remote.jpg)

### Custom shows, Set Up Show, Reading View

- **Slide Show › Custom Shows…**: new, edit, copy, remove, show — different sets of slides for different audiences from one document.
- **Slide Show › Set Up Show…**: presented by a speaker / browsed by an individual (window) / browsed at a kiosk, slide range or custom show, loop, without narration / animation, pen / highlighter / laser colours, manual or timings, monitors.
- **View › Reading View**: plays inside the window. The bar below has a menu (Full Screen, Copy Slide, Print, Edit Slides), Normal / Slide Sorter / Slide Show buttons and Full Screen.
- **Set Up Show…** › "Pointer, exit and navigation options": Arrow Options (Automatic / Visible / Hidden), **Links Only** (slides advance only through hyperlinks and action buttons), **Require password to exit show** with the password (asked on Esc / End Show) and **Swap Displays**. In the show, right-click › **Pointer Options** has Arrow Options and the laser pointer colour.
- **Rehearse Timings**: times every slide and asks to keep the timings at the end. **Clear Timings** removes them. For speech practice see [Rehearse with Coach](#rehearse-with-coach).

![Custom Shows](images/en/custom-shows.jpg)

![Set up show](images/en/setup-show.jpg)

### Subtitles

**Slide Show › Subtitle Settings…**: spoken language (flags), subtitle language (translated with AI when different), position (bottom / top overlaid, below / above the slide), size, always on, recognition engine (automatic / Windows speech recognition / Whisper-compatible endpoint) with URL, API key and model, and a **Check** button. The Windows desktop app uses Windows speech recognition and says when a language pack is missing or speech privacy is off. macOS, Linux and browsers without speech recognition transcribe 4-second clips with a Whisper-compatible endpoint (OpenAI-compatible `/v1/audio/transcriptions`). `J` toggles subtitles in the show.

![Subtitle Settings](images/en/subtitles.jpg)

### Present Online and the phone remote

**Slide Show › Present Online…**.

- Desktop: a **viewer link + QR code** (optional passcode) and a **phone remote link + QR code** (pairing pin) on the local network. Viewers follow slides, builds, transitions and ink in any phone or PC browser; the remote does previous / next / go to / black and shows the notes.
- Web version: they open only as other windows of the same browser (**Open Viewer Window / Open Remote Window**). Hosting on the network (LAN) needs the desktop app.

![Present Online](images/en/present-online.jpg)

### Live Polls and Quizzes

**Insert › Objects & Add-ins › Add-ins › Live Poll / Quiz…**: choose the type (multiple choice, quiz, word cloud, rating, open text), the question, the choices (one per line), the quiz answer, the results chart (bar, column, pie, doughnut), several answers, results (show live / hide until revealed) and the voting QR code, then **Insert**. Everything can be changed later in the Format pane's **Live Poll** section (add / remove choices, mark correct answers); the **Audience Answers** section has **Collect / Stop**, **Reveal**, **Voting Page**, **CSV** and **Clear**. In the desktop app, when the poll slide comes up in the slide show, people on the same network scan the QR code on the slide with their phones (address `http://<this computer>:8730/vote`) and answer; the results are drawn on the slide live and saved in the document. For a quiz or a "hide until revealed" poll, clicking the poll in the show reveals the results / the answer, and the phones show whether they were right. One answer per phone (a new one replaces it); a word cloud takes the chosen number of words per person. Save the results with **Add-ins › Export Poll Results (CSV)…** or the poll's right-click menu. The web version is a demo where answers come only from other windows of the same browser (**Voting Page**); phones need the desktop app.

### Narration with a neural voice (TTS)

The slide show can read each slide's **speaker notes** aloud with a natural **neural voice model** and keep the slide on screen until everything is read, then move on by itself.

- **Turn it on**: **Slide Show › Read Aloud (TTS) › Narrate Notes (TTS)** (`Ctrl+Alt+T`), **Settings › Read Aloud**, or `T` during the show. `Shift+T` pauses and resumes. The show's right-click menu has **Narration**, **Pause Narration** and **Record Show with Narration**; the presenter view has the same buttons and highlights the sentence being read in the notes.
- **How it reads**: sentence by sentence, with a pause between paragraphs. On a slide with builds, one notes paragraph is read per click and the click follows the speech; otherwise all notes are read and then the next slide comes. **Next / Previous** stops the reading and goes on with the new slide. A slide without notes stays for the seconds set in Settings (0 = until a click); a slide with its own recorded narration plays that recording. The next slide is prepared while the current one is read, so there are no gaps. Reading View is narrated too.
- **Voice model**: the models are not part of the installer. When narration is turned on and the model is missing it is downloaded automatically (voice model v3, 145 MB, 31 languages; or voice model v2, 96 MB, Korean / English / Spanish / Portuguese / French) with a progress window (percent, speed, time left, **Cancel**; a stopped download resumes where it stopped). After that it works **offline**. Without a model and without a connection the system voices read instead, with a notice.
- **Settings › Read Aloud**: on / off, engine (Neural voice model / System voices), voice model, **speaker** (10 voices) with **Preview**, language (automatic per sentence, or one language), speed, volume, pitch (system voices), quality, pause between paragraphs, what is read (notes only / slide text + notes / slide text only), one notes paragraph per click, time of slides without notes, automatic download, and the **voice models** list (size, languages, installed or partly downloaded, **Download / Resume**, **Delete**, **Open Folder** in the desktop app).
- **Play notes while editing**: the **Play** button on the notes pane's bar (or **Review › Play Notes of This Slide**) reads the current slide's notes and highlights each sentence; click it again to stop.
- **Recording**: **Slide Show › Read Aloud (TTS) › Save Narration to Slides** turns the narration into slide recordings (the deck then replays without TTS and keeps the timing in PPTX files). **File › Export › Movie with Narration (TTS)…** renders an MP4 (H.264) or WebM video in which each slide lasts as long as its narration. **Record Slide Show with Narration (Live)** records the running show (you pick the window / tab to capture) with the narration track and saves the video when you stop or the show ends.
- Models: a neural voice model (OpenRAIL-M licence) in the sherpa-onnx INT8 conversion, run with onnxruntime-web (MIT) inside the app.

---

## 21. Speaker notes and find

- **Speaker notes**: type them in the bottom panel's **Speaker Notes** tab. They feed the presenter view, notes printing and the AI notes writer. With nothing selected, **Edit Notes** in the Format tab opens them too.
- The **formatting bar** above the notes: bold, italic, underline, strikethrough, font size, font colour, highlight, bullets, numbering, indent / outdent, links and Clear Formatting (`Ctrl+B/I/U/K`, `Tab` / `Shift+Tab`). **View › Notes Page** edits the same notes with the same bar. The formatting shows in the presenter view, on printed notes pages (long notes continue on the next page), in the HTML export and survives PPTX save and open.
- **Check Document** (**Help › Check Document**, bottom **Checker** tab): finds empty titles, overflowing text, objects off the slide, pictures without alt text, very small text and slides with too much text. Click an entry to go to that slide. For the accessibility checker see [chapter 23](#23-review-language-speech-accessibility-design-suggestions-coach).
- **Find…** (`Ctrl+F`) / **Replace…** (`Ctrl+H`): **Match case · Whole words · Include notes**, **Find · Replace · Replace All**.

![Checker](images/en/checker.jpg)

![Find and replace](images/en/find-replace.jpg)

---

## 22. Co-authoring, versions, comments, compare, protection

### Memos

Unlike speaker notes, **a memo is a note attached to an object (shape, picture, table …) or to a slide**. Memos are saved in the document (`.spch`) and in PPTX files (`.pptx`, modern comments anchored to the shape) and are still there when the file is opened again.

- **Add Memo**: right-click an object › **Add Memo**, or select it and choose **Review › Add Memo** (`Ctrl+Alt+M`, Insert › Memo). With nothing selected the memo belongs to the slide. Type in the box of the bottom **Memo List** tab and press **Send**. Typing `@` suggests library users and memo authors (any other `@name` works too).
- An object with memos shows a **memo marker** (number) at its top right that moves with the object; clicking the marker opens the memo. Markers of slide memos can be dragged.
- The object's right-click menu: **View Memos** (the list shows only that object's memos) and **Delete Memos** (all of that object's memos, after a question).
- **Memo List** (bottom **Memo List** tab, **Review › Memo List**): each row shows the object it is attached to (or "Slide"), the slide number, the text, author and time. Clicking a row selects the object and opens the memo. Each row has **Reply, Resolve / Reopen, Edit** (in place) and **Delete**.
- **Anyone can edit**: memos and replies written by other people can be **edited** too. Each edit records the editor's name (the user name in Settings › Database) and the time, and the row then shows **"Edited by … · time (n edits)"**. Click it to open the **edit history** (newest first: who edited, when, and the text before the edit; the original author at the bottom); click again to close it. The history is saved in the document (`.spch`), and Undo takes back an edit together with its record.
- The bar above: previous / next memo, scope (**this slide / all slides / this object**), filter (all, open, resolved, mine, mentioning me), **Markers** on / off, **Delete** (this memo / **all memos of this object** / all on this slide / **all memos**). Deleting several asks first, and everything can be **undone**.
- The author is the author name of Settings (the database user name in the library).

![Memos](images/en/notes-comments.jpg)

### Version History

**File › Info › Version History** or **Review › Version History** opens the bottom panel's **Version History** tab.

- A presentation stored in the library (database) keeps every save as a revision (author, time, size).
- A file or an unsaved document keeps a version on every save and every autosave interval (desktop: the app data folder, web: browser storage, 30 per document).
- Each row has **Open** (a read-only viewer window), **Restore** (the current state is kept as a "Before restore" version, and Undo works), **Save a Copy**, **Compare with Current** and **Delete**. **Save a Version Now** (**File › Info › Save a Version Now**) keeps one at any time.

![Version History](images/en/version-history.jpg)

### Co-authoring

Save to the library and share it as "Everyone can edit" (**File › Share…**): everyone using the same database (SQLite file, MySQL, MariaDB, PostgreSQL, SQL Server; on the web, tabs of the same browser) can edit together.

> Co-authoring uses the database, so it runs only when **Settings › Database › Also save to the database when saving to a file** is on (off by default — saving goes to a file). When it is off, presence, sync and AutoSave all stop and nothing is written to the database automatically. **Save to Library** and **Share** always work as explicit actions.

- Co-authors appear as coloured initials at the right of the menu bar (click one to go to their slide), on the slide thumbnails, and as an "X is editing" frame around the object they work on.
- Changes are saved automatically every few seconds and merged into the other windows (**Review › Co-authoring AutoSave** turns this off, **Review › Sync Now** pulls at once). With the setting above off, both menu items are greyed out and their tooltip says why.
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
- For PPTX passwords see [chapter 26](#26-file-formats).

![Encrypt with Password](images/en/protect-password.jpg)

### Info, Inspect Document, Check Compatibility, Properties

- **File › Info › Info**: protection, inspection, the number of versions and a properties summary (slides, words, media size, created / modified, total editing time).
- **Inspect Document…**: finds comments, document properties and personal information, speaker notes, hidden slides, off-slide content, invisible objects, custom data and recordings / ink, with **Remove All** per category (undoable). Use it before sharing.
- **Check Compatibility…**: lists what changes or is lost when saving as PPTX (.pptx) — icons, some picture filters, animation effects PPTX has no equivalent for, newer transitions, comment replies / resolved state, the password to modify … — with slide numbers.
- **Properties…**: **Summary** (title, subject, author, manager, company, category, keywords, comments, status), **Custom** properties (text, number, date, yes/no) and **Statistics** (slides, hidden slides, words, paragraphs, notes, comments, objects, media size, created / modified, last modified by, total editing time).

![Info window](images/en/info-window.jpg)

![Inspect Document](images/en/inspect-document.jpg)

![Check Compatibility](images/en/check-compat.jpg)

---

## 23. Review, language, speech, accessibility, Design Suggestions, Coach

These live in the **Review** menu and the Task Pane's **Review** tab (Spelling, Thesaurus, Smart Lookup, Design Ideas, Reading Order, Alt Text, Read Aloud).

### Spelling and grammar

- While you type, misspelled words get a red wavy underline. English uses the built-in Hunspell en_US dictionary, Korean the built-in hunspell-dict-ko dictionary (particles, endings and compounds; loaded the first time Korean text is checked) — both offline.
- Right-click an underlined word for suggestions, Change All, Ignore All and Add to Dictionary.
- **Review › Spelling** (`F7`) opens the Spelling pane in the Review tab and walks the whole deck (tables, groups and speaker notes too): pick a suggestion and **Change / Change All / Ignore Once / Ignore All / Add to Dictionary / Next**. The **AI checks** at the bottom check grammar, style and Korean spelling and spacing with the AI.
- **View › Check Grammar** (also in Review › Language): blue wavy underlines. The rules (repeated words, a/an, subject–verb agreement, commonly confused words, sentence capitals, spaces, Korean spacing, wordiness, passive voice, inclusive language) work offline. Right-click an underline for the fix, Ignore Once, Ignore All for This Rule and the options.
- The custom dictionary and the options are in **Settings › Proofing**.

![Spelling](images/en/spelling.jpg)

### Language and translation

- **Review › Language › Set Proofing Language…** marks the selected text with one of 33 languages (shown with flags) and can turn off "check spelling and grammar". **Change Language of All Text…** marks the whole deck. It is saved in PPTX as `lang` / `noProof`.
- **Review › Translate… › Translate… / Translate Presentation…**: choose the target language (33) and the range (selection / current slide / whole deck) and the AI translates. Bold, italic, colour and paragraph formatting are kept, speaker notes can be included, and one Undo reverts it.

![Translate](images/en/translate.jpg)

### Thesaurus, Smart Lookup, Define, Word Count

- Select a word and press `Shift+F7` (**Review › Thesaurus**) for synonyms by meaning and antonyms; click one to replace the word. English uses the built-in thesaurus data offline; Korean and **Ask the AI for more** use the AI.
- **Smart Lookup** gives an explanation, key facts and related topics, **Define** a dictionary entry; both can go to the notes or a new slide (AI needed).
- **Review › Word Count & Statistics**: slides, hidden slides, words, characters (with / without spaces), paragraphs, notes words, sections, pictures, charts, tables, media, shapes and Korean words, an estimated speaking time and a per-slide table (click a row to go there).

![Word Count & Statistics](images/en/word-count.jpg)

### Dictate and Read Aloud

- **Review › Dictate** types what you say into the text box being edited (or the selected box, or a new one). The bar at the top changes the language (flags) and stops. Say "period, comma, question mark, new line" for punctuation. The desktop uses Windows speech recognition, the web the browser's (Web Speech API); switch **Settings › Proofing › Speech recognition engine** to Whisper to use an OpenAI-compatible `/audio/transcriptions` server.
- **Review › Read Aloud** (`Ctrl+Alt+Space`) reads the selected objects or the current slide in reading order and highlights the word being read. **Read Aloud Options**: language, voice, speed, read from here to the end, pause and previous / next paragraph. When **Settings › Read Aloud** uses the neural voice and its model is installed, Read Aloud speaks with that neural voice (speaker, speed and volume from there); otherwise it uses the system voices.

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

**File › Print…** (`Ctrl+P`) opens the independent print window (**File › Export › PDF…** opens the same window with **Save as PDF** as the main button). Settings are on the left in two columns, a live preview of the sheets that will come out of the printer is on the right. The settings are grouped as **Printer · Pages · Header & Footer | Layout · Page Setup**; click a group title to fold or unfold it (remembered). Every row is icon · label · control on one grid; explanations are in the tooltips. The bottom bar has first / previous / next / last page (`PageUp` / `PageDown`), zoom out / in / fit, the sheet and page count with the paper size, and **Save as PDF · Print · Close**. Whatever you change is the same in the preview, on paper and in the PDF.

![Print](images/en/print.jpg)

| Group | Items |
|---|---|
| **Printer** | Printer (desktop: the installed printers, the default printer, "System print dialog…"), copies, **Collated**, **Two-sided** (one-sided / long edge / short edge — only for printers that can) |
| **Pages** | All slides, current slide, selected slides, a **custom range** (e.g. `1-3, 5, 8-` — `8-` runs to the end, `5-3` backwards; a bad part gets a red border and a tooltip), a **custom show**. **Print hidden slides**, **Reverse order**, Total (sheets and pages) |
| **Layout** | **Print what**: Full Page Slides, Notes Pages (notes font size), Handouts with 1, 2, 3, 4, 6 or 9 slides (3 per page has lines for notes; order horizontal / vertical; slide placement centre / top), Outline (all levels / titles only). **Pages per sheet** (1, 2, 4, 6, 9, 16) and their order. **Color**: color / grayscale / black and white. **Background graphics**, **Frame slides**, **High quality** (off: faster, without shadows, glows and similar effects), **Print comments** (numbered markers and a page with the comments and replies), **Print ink** |
| **Page Setup** | **Paper**: A3, A4, A5, B4, B5 (ISO and JIS), Letter, Legal, Tabloid, Executive, Slide size, Custom (mm / in). **Orientation**, **Margins** (normal, narrow, wide, none, custom), **Center on page**, **Scale** (fit to page or 10–400 %) |
| **Header & Footer** | **Date** (update automatically with a format, or fixed), **Page number** and its position (top / bottom × left / centre / right), **Header** and **Footer** text (`{title}` `{page}` `{pages}` `{date}`), **Apply to** (notes, handouts and outline, or all pages), **Watermark** (faint diagonal text) |

- **Print**: on the desktop it goes straight to the chosen printer without a system dialog; printers that write a file (a PDF printer) save a PDF instead. The web version uses the browser's print dialog, where copies and two-sided printing are chosen too.
- **Save as PDF**: asks for a file name and writes a PDF at the paper size.
- Notes that do not fit on one notes page continue on the following pages (the slide picture appears only on the first).
- Printing or saving a PDF keeps those settings in the document, so the next print of that deck starts with them (the range and the printer are not kept). **Save as Default** makes them the starting point for every document; **Reset to Defaults** goes back to the original settings.
- Videos, 3D models and camera objects print as their poster frame or snapshot.
- The **Print** button of the help window opens the same window with the options that fit a document (printer and copies, all pages or a range, reverse order, paper, orientation, margins, scale, pages per sheet, colour, header and footer, watermark); pages never break right after a heading or through a picture.

![Handout printing](images/en/print-handouts.jpg)

---

## 25. Export

### The Export dialog (HTML, DOCX, PDF, Markdown, pictures)

**File › Export › Export…**, the **Export** button on the toolbar (next to Print), or a context menu opens one dialog for every document format. The direct items **Export as HTML Document… / DOCX Document… / PDF… / Markdown…** open it with that format chosen.

| Format | Type and options |
|---|---|
| **HTML** | **Document**: one readable, responsive web page — each slide's title, text (paragraphs, bullet / numbered lists by level, links), tables as HTML tables, equations as MathML, pictures / charts / diagrams as pictures, contents list and speaker notes (optional); colours and fonts from the deck's theme, a dark scheme and print rules. **Pictures**: *Embedded* (one self-contained file) or *Separate files* (`<name>_files/` next to the page). **Presentation player**: the slide-show page with transitions |
| **DOCX** | **Document**: a real .docx — Heading 1 per slide (bookmarked), lists with their levels, tables (header row, merged cells), pictures, equations (OOXML equations), speaker notes in their own style, optional table of contents, each slide on a new page, paper / orientation / margins. **Handouts**: the five handout layouts |
| **PDF** | **Slides** (bookmarks, structure tags, PDF/A, comments, ink, quality), **Document** (the HTML document paginated; desktop: through the print window so the text can be selected, web: a picture PDF), **Notes pages**, **Handouts** (1–9 per page), **Outline**; paper, orientation and margins |
| **Markdown** | Headings per slide, lists with levels, GFM tables, links, `$LaTeX$` equations, notes as block quotes, front matter (title, author, date). **Pictures**: *Embedded* as `data:` URIs — *Definitions at the end* (`![alt][img-…]` with the data at the end, so the text stays readable) or *Inline* — or *Separate files* in `<name>_images/` (desktop: the folder next to the .md; web: one .zip with the .md and the folder) |
| **Pictures** | One picture per slide: PNG, JPEG, SVG, GIF, TIFF, BMP, EMF; resolution, JPEG quality |

**Slides** (every format): **All** (hidden slides only when *Hidden slides* is ticked), **Current**, **Selected** (the slides selected in the slide list or the slide sorter) or **Custom** — type pages such as `1-3, 5, 8-` (8- = from 8 to the end) or tick the slide thumbnails (**Select All / Select None**). A range that is not valid turns the field red, its tooltip names the bad part and **Export** stays off. **Content** *Slide pictures only* puts one picture per slide in place of the text. **Max. width** and **Resolution** set the picture size. Long exports show a progress window with **Stop**.

Context menus: the slide list and the slide sorter have **Export This Slide…** and **Export Selected Slides…**; the slide and every object have **Export Slide…**.

### More export formats

**File › Export**:

| Format | Contents |
|---|---|
| **PDF…** | The Export dialog with **PDF › Slides** chosen |
| **PPTX Presentation (.pptx)…**, **Password-Protected PPTX (.pptx)…**, **PPSX Show (.ppsx)**, **POTX Template (.potx)**, **OpenDocument Presentation (.odp)** | [chapter 26](#26-file-formats) |
| **PNG Images… / JPEG Images…** | The Export dialog with **Pictures** (PNG / JPEG) chosen: one picture per slide, **Resolution** (0.5×–3×), JPEG **quality** |
| **Web Page (HTML)…** | The Export dialog with **HTML › Presentation player** chosen: a single-file HTML slide show (keyboard navigation) |
| **Movie (MP4/WebM)…** | Range, resolution (480p, 720p, 1080p, 4K), seconds for slides without timings, frame rate, format (MP4 H.264 when available, else WebM), recorded timings / narrations, media audio, transitions and animations |
| **Animated GIF…** | Size, frames per second, loop (forever / once / n times), transitions and animations, slide range, dithering |
| **Images (per Build)…** | PNG / JPEG, scale, one image per build stage; a folder on the desktop, a ZIP on the web |
| **Outline Text…** | The Export dialog with **Markdown** chosen: titles, body text with its levels and notes (.md) |
| **Create Handouts as a DOCX Document…** | The Export dialog with **DOCX › Handouts** chosen. Five page layouts (notes next to slides, blank lines next to slides, notes below slides, blank lines below slides, outline only), **Paste / Paste link** (the presentation's path under each picture), hidden slides optional → .docx |
| **Package Presentation (Package for CD)…** | Package name; desktop: Copy to Folder or ZIP, web: ZIP. The .spch, an optional .pptx copy, a Links folder (linked videos, attached files and file hyperlinks, with the links pointing at the copies), a Fonts folder (only fonts whose licence allows it) and a README with the contents and every font's status |
| **97-2003 Presentation (.ppt)…** | Slides, shapes, formatted text, pictures, solid backgrounds, hidden slides, notes |
| **PDF (Options)…** | Range, include hidden slides / comments / ink, bookmarks (none / slides / sections), document structure tags for accessibility, PDF/A metadata with sRGB, standard / minimum size |
| **XPS Document (.xps)… / OpenXPS Document (.oxps)…** | A vector fixed page per slide (shapes as paths, text as selectable, searchable glyphs in the embedded fonts, pictures as images) and a document outline |
| **Outline / Rich Text Format (.rtf)…** | Titles = Heading 1, bullet levels = Heading 2 … |
| **PPTX Picture Presentation…** | One picture per slide (notes and transitions kept) |
| **Strict Open XML Presentation…** | A .pptx in the Strict format |
| **GIF · TIFF · BMP · SVG · EMF Pictures…** | One picture file per slide (SVG is vector) |

Movies and GIFs play the show frame by frame in a hidden page (every transition, build, 3D model, video, sound and the soundtrack); **Stop** in the progress window cancels.

- **File › Save a Copy…** writes another file in the chosen format; the open document stays with its own file.
- **File › Presentation Options (Embed Fonts)…** stores the deck's embeddable TrueType fonts in .spch and .pptx files (desktop: the installed font files; web: when local font access is allowed).

![Export menu](images/en/export-menu.jpg)

![Movie export](images/en/export-options.jpg)

![Animated GIF](images/en/export-gif.jpg)

---

## 26. File formats

![File menu](images/en/file-menu.jpg)

### .spch documents and saving

- Documents of Create presentations are **`.spch`** files (a bundle with every picture, video, 3D model and recording). Older **`.myspeech`** files still open and are saved under their own name.
- **Save** (`Ctrl+S`) always writes the file (Save As the first time). The previous file is kept as `<name>.bak`. The web version saves by downloading.
- **Save As…** (`Ctrl+Shift+S`): pick **MyOfficeWorks presentation (.spch), PPTX, PPT 97-2003 (.ppt), ODP, PPSX, POTX or PPTM** in the file type list to save in that format. While a PPT / PPTX file is open its own format is listed first. **Save ▾ › Save As Other Format…** on the toolbar picks a format too. PPTX and PPT files carry the first slide as their preview picture, so Explorer and the desktop show their content. After such a save the document counts as saved (no question on exit) and **Save** writes the same file in the same format again. Turning pages or selecting objects never makes an unchanged document unsaved.
- **Close Document** (`Ctrl+W`, closes the tab), **Close All Tabs** (`Ctrl+Shift+W`), **Exit**.
- With **Settings › Database › Also save to the database when saving to a file** (off by default) the same save also stores the deck in the library ([chapter 28](#28-library-and-sharing)).

### Files you can open

**File › Open…** (`Ctrl+O`) or drop the file on the window:

| Format | Opens as |
|---|---|
| MyOfficeWorks presentation document (`.spch`, `.myspeech`) | Itself |
| PPTX Presentation (`.pptx`) | A new tab; Save asks where to save it as `.spch` instead of overwriting the original |
| PPSX Show (`.ppsx`) | Starts the slide show right away |
| POTX Template (`.potx`) | A new untitled presentation |
| Password-protected PPTX file | A password box (a wrong password asks again) |
| OpenDocument Presentation (`.odp`, also password-protected) | A new tab |
| 97-2003 Presentation (`.ppt`) | Slides, text (size, bold, italic, underline, colour, font, alignment, bullets), pictures, shapes, groups, freeforms, notes, hidden slides (best effort, no animations) |

The Open dialog starts on **All presentations** (PPTX, PPT, ODP, SPCH …); its format list also offers **PPTX presentations · PPT 97-2003 presentations · OpenDocument presentations · MyOfficeWorks presentation documents · All files**.

Files are recognised by their content, so a renamed file still opens. EMF / WMF / TIFF pictures inside a PPTX file are made visible, and embedded objects come in as attached-file objects. **File › Import** has **PPTX File (.pptx)…, Images as Slides…, Outline Text (.txt/.md)…, Slides from DOCX Document or Outline…**.

### What comes in from PPTX files

Diagram graphics become a group of shapes exactly as the saving program drew them, so every box stays editable. Charts use their saved values and fall back to the embedded spreadsheet (XLSX) data. Notes, comments (with replies and resolved state), sections, hidden slides, custom shows, header & footer, slide size, equations, text effects (glow, shadow, reflection, 3-D), Art Text transforms, vertical text, tabs, picture corrections and artistic effects, video trim / fade / bookmarks and document properties come in as well.

### Save As Other Format and passwords

**File › Save As Other Format…** lets you pick **PPTX Presentation (.pptx), PPSX Show (.ppsx), POTX Template (.potx)** or **OpenDocument Presentation (.odp)** and press **Save**. The same formats are in **File › Export**.

![Save As Other Format](images/en/save-as-format.jpg)

- Type a **password** twice and the file is encrypted with the standard OOXML encryption (AES-256, SHA-512) — other presentation programs open it with the same password (**File › Export › Password-Protected PPTX (.pptx)…** does the same). Leave it empty to save without one. A document protected with Info › Encrypt with Password uses that password.
- OpenDocument files can carry a password too (standard ODF encryption); some presentation programs cannot open password-protected ODP files.
- Exported PPTX files keep notes, sections, hidden slides, notes and handout masters, custom shows, the slide number field, comments (modern format), document properties and the spreadsheet (XLSX) data of every chart.
- Other presentation programs show these as their own features: animations (entrance, emphasis, exit, motion paths, triggers, by paragraph / word / letter, chart builds by series, repeat, rewind, smooth start / end, dim after), media play / pause, recorded narration, Zoom objects, 3-D models, Diagram Graphics (list, process, cycle, hierarchy — opened as editable OOXML diagrams and laid out again when boxes are added), OOXML equations and modern comments.
- Opening the file in Create presentations again brings every setting back exactly (effects, 3-D format, picture corrections, media settings, animations, transitions …). Check the differences first with **File › Info › Check Compatibility…**.

---

## 27. Autosave and recovery

- **AutoSave** (Settings › General, on by default) — every **AutoSave every** minutes (default 10, 1–120) changed documents are saved. A document already saved as a .spch file is written to that file (desktop); a new document without a file, PPTX / ODP files, read-only or encrypted documents, and the web build keep a recovery copy instead (nothing is converted to another format behind your back). With database saving on, the database is written too.
- Every **AutoRecover interval** (Settings › General, default 2 minutes, 0 = off) a recovery copy of every changed document is saved.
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
- Co-authoring (presence, sync, AutoSave) also runs only while this box is on; when it is off nothing is written to the database automatically.

### Database connection (Settings › Database, desktop)

| Database | Fields |
|---|---|
| **SQLite3 (default)** | File location. Empty = `Documents/MySpeechMaster/library.db` |
| MySQL / MariaDB | Host, port (3306), database name, user, password |
| PostgreSQL | Host, port (5432), database name, user, password |
| SQL Server | Host, port (1433), database name, user, password |

The **user name** is the owner and author name of your documents. **Test Connection** checks the settings; **Create Database** creates a server database that does not exist yet. The tables are created on first use. The web version uses browser storage (IndexedDB).

![Library](images/en/library.jpg)

![Share](images/en/share.jpg)

---

## 29. AI assistant

The default is a **local AI server** running on this computer (no key needed). An **OpenAI-compatible server** (URL + API key) or **Claude (Anthropic)** (API key) also work. Keys are stored only on this computer.

### Setup

1. Install a local AI server and pull a model in it, e.g. llama3.2.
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
| **Translate Presentation… · Design Suggestions** | [chapter 23](#23-review-language-speech-accessibility-design-suggestions-coach) |

The text commands are also in the **AI** submenu of the right-click menu. A progress window with **Stop** shows while the AI works. The AI is also used by Ink Equation, translation, subtitle translation, Smart Lookup, alt text and coaching tips.

![AI menu](images/en/ai-menu.jpg)

![Generate with AI](images/en/ai-generate.jpg)

### The AI tab (chat)

Quick buttons (Rewrite, Shorten, Expand, Spelling, Write Notes, Translate, Summarize, Title Ideas), **Generate Presentation with AI…** and a chat box. Every answer has **Copy · Text Box · Add to Notes · Add as Slide** buttons.

![AI tab](images/en/ai-panel.jpg)

---

## 30. Settings

Settings live in two places.

- **Common settings** — **Settings** in the toolbar of the MyOfficeWorks start screen. What you change there applies to all four functions at once.

| Tab | Items |
|---|---|
| **General** | Theme (random theme included), language |
| **Start screen** | Moving background, card opacity, auto change, arranging cards |
| **Pop-up windows** | Show the welcome window at start, open the welcome window |
| **Screen change** | 3D effect kind, speed, curve, depth, preview |

- **Settings of Create presentations** — **Edit › Settings…** (`Ctrl+,`) or the blue gear (⚙) at the right of the toolbar. They hold only this function's own items. The note at the top of the **General** tab has an **Open common settings** button: it goes back to the MyOfficeWorks start screen and opens the common settings.

| Tab | Items |
|---|---|
| **General** | **Reopen last documents**, autosave and its interval, recovery (autosave copy) interval, drop file size warning (MB), author name, recent files (clear history) |
| **Editing** | New document size, new document theme, ruler units (px, cm, in, pt), ruler origin (top left, centre), grid spacing, snap to grid, smart guides, arrow-key nudge distance, spelling underline, Design Ideas |
| **Slide Show** | Use Presenter View, end with black slide, Set Up Show… |
| **Pointer and ink** | The pointer and ink tools of the show, such as the laser pointer and the pen |
| **Presenter Remote** | Using a USB remote and its keys — [chapter 20](#using-a-presenter-remote-usb-pointer) |
| **Buttons and Actions** | The action of each remote button, button test |
| **AI** | Provider, server URL, API key, model, creativity, test connection — [chapter 29](#29-ai-assistant) |
| **Proofing** | Spelling options, default proofing language, AI checks, custom dictionary |
| **Grammar & style** | Grammar and style rules |
| **AutoCorrect** | AutoCorrect options on and off |
| **AutoCorrect list** | The Korean and English replacement lists |
| **Dictation** | Dictation engine and language |
| **Read Aloud (TTS)** | Reading notes aloud on / off, speaker, language, speed, volume, what to read and more — [chapter 20](#narration-with-a-neural-voice-tts) |
| **Voice models** | Engine, voice model, quality, automatic download, downloading and deleting models |
| **Database** | **Also save to the database when saving to a file** (off by default), database type and connection, user name — [chapter 28](#28-library-and-sharing) |

**Reset All Settings** at the bottom restores this function's defaults. The theme and the language (common settings) stay, and so does the recent files list.

![Settings: General](images/en/settings-general.jpg)

![Settings: Editing](images/en/settings-editing.jpg)

![Settings: Slide Show](images/en/settings-show.jpg)

![Settings: Proofing](images/en/settings-proofing.jpg)

![Settings: Database (web version: browser storage note)](images/en/settings-db.jpg)

### App theme and language

Create presentations has no app theme of its own. The theme and the language are one MyOfficeWorks common setting shared by all four functions; the theme and language buttons in the toolbar and status bar are shortcuts that change that common value.

The palette button at the right of the toolbar is **Next Theme**; the ▾ next to it opens the **Theme** drop-down menu (a menu, not a window):

- **Follow System** (switches with the operating system's light / dark setting) on top.
- Below it two columns, **Dark themes** | **Light themes** — the colour stripes before each name preview the theme's background, bar and accent, and the theme in use has a check mark.
- Clicking a theme applies it at once and the menu stays open, so themes can be compared; the arrow keys move through them too.
- At the bottom **Random Theme**. `Esc`, clicking ▾ again or clicking outside close it.

The same list is in the **View › App Theme** menu.
The flag button switches between 한국어 and English. The theme and language you pick also apply to the MyOfficeWorks start screen and the other functions.

![App theme](images/en/app-theme.jpg)

### The guide window

**Help › Welcome Window** opens the welcome window of Create presentations (it never opens by itself, [chapter 3](#welcome-window)). **Help › About MyOfficeWorks** (the ⓘ at the right end of the toolbar) is the MyOfficeWorks **About** window: name, version (1.0.0) and description, the four functions with the one in use, the platform and the author. **Help › User's Guide** (`F1`) shows this document in its own window with the chapters (chapters and sections as a tree) on the left. The toolbar at the top:

- **User's Guide | Tutorial Document** — each document opens in a window of its own (the other document's button opens its window).

### Guided tutorial

**Start the Tutorial** in the Welcome window and **Help › Start Tutorial** run a guided tour that works the program itself, feature by feature. A card at the bottom right has the step's text and **Previous · Next · auto play · chapters · end (Esc)**; the part of the window the step is about is outlined. The tour's presentation opens in a new tab and closes without saving at the end; your open documents stay as they were. The written version is **Help › Tutorial Document**.
- **Smaller Text · 100% · Larger Text** — the text size from 70 % to 200 % in steps of 10 %; the middle button goes back to 100 %. `Ctrl+-` / `Ctrl++` / `Ctrl+0` and `Ctrl`+mouse wheel work too. The size is remembered for the next time.
- **한국어 / English** (Korean and UK flags) — the document's language only; the program's language stays as it is.
- **Print** (`Ctrl+P`) — opens the separate print window: choose the printer, the page range, paper, orientation, margins, scale, header and footer, with a preview; it prints the document in the language shown ([chapter 24](#24-printing)).

In a small window the toolbar wraps so every button stays visible and the document scrolls inside the window. The window appears only once it is fully drawn.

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
| Paste Special… | `Ctrl+Alt+V` |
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
| Next / previous slide (editing view) | Mouse wheel down / up (a slide larger than the window scrolls to its end first; one slide per turn) |
| Fit to Window / Actual Size | `Ctrl+0` / `Ctrl+Alt+0` |
| Selection Pane | `Alt+F10` |
| New Slide / Duplicate Slide | `Ctrl+M` / `Ctrl+Shift+D` |
| Move slide up / down | `Ctrl+Shift+↑` / `Ctrl+Shift+↓` |
| Text Box / Line / Pen | `T` / `L` / `P` |
| Hyperlink… | `Ctrl+K` |
| Inline equation in text (while typing) | `Alt+=` |
| Outline: move paragraph / slide up / down | `Alt+Shift+↑` / `Alt+Shift+↓` |
| Outline: Collapse All / Expand All | `Alt+Shift+1` / `Alt+Shift+A` |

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
| Group / Ungroup / **Regroup** | `Ctrl+G` / `Ctrl+Shift+G` / `Ctrl+Shift+J` |
| Lock | `Ctrl+Alt+L` |
| Animation Painter | `Alt+Shift+C` |

### Review and slide show

| Command | Shortcut |
|---|---|
| Spelling / Thesaurus | `F7` / `Shift+F7` |
| Read Aloud | `Ctrl+Alt+Space` |
| Narrate Notes (TTS) on / off | `Ctrl+Alt+T` (in the show: `T`, pause `Shift+T`) |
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

- **Files of other programs whose format is not published (.key) cannot be opened.** Export them as PPTX in the program that made them and open the result.
- **Older presentation programs do not show the comments.** Comments in exported PPTX files are written only in the modern comment format (also writing the old format made newer programs show every comment twice). Files with old-style comments are still imported.
- Diagram Graphics (list, process, cycle, hierarchy) are saved as editable OOXML diagrams (a hierarchy **assistant** stays an organization-chart assistant). Pyramid, matrix, timeline and Venn diagrams are saved as shape groups.
- Transitions, animations and picture filters PPTX has no equivalent for are saved as the closest standard ones (e.g. the transitions Anagram → Transform by characters, Iris → Circle, Pivot → Wedge, Object Cube → Rotate, Page Flip → Page Curl); this app reopens them exactly — check with **Check Compatibility**.
- **Sketched lines** show sketched in newer presentation programs but as plain lines in older ones, which have no Sketched style.
- **Pencil ink** is saved to PPTX files as pen ink (the paper grain is lost), because some presentation programs close while drawing pencil ink. This app reopens it as pencil.
- The **Slide Count field** is written to PPTX files as text, because the format has no such field (the number does not change when slides are added in another program); reopened in this app it is a live field again. Dates and slide numbers stay fields in PPTX files too.
- Other presentation programs may need an internet connection (an online map service) the first time they draw a **map chart**; this app draws them with its offline map.
- **Package Presentation in the web version** cannot read linked files or font files, so it cannot copy them — the README only lists them (browsers do not let a web page read paths on the disk). Use the desktop app.
- Dropped font files (.ttf / .otf) are kept in the document, so the deck shows in them on other computers too — except fonts whose licence forbids embedding (Restricted License), which are used in this window only.
- Online videos need an internet connection in the show (offline, the poster and a notice are shown).
- `.ppt` (97-2003) files are read and written with their animations (entrance, emphasis, exit, triggers) and transitions. The 97-2003 format has no newer transitions, so those are saved as the closest older one with a slow / medium / fast speed, and motion-path and media-action animations are not saved in it (save as .pptx). Some presentation programs do not open password-protected ODP files.
- **Korean dictation, subtitles and the Presenter Coach on the desktop** need the Windows Korean speech recognition language pack. Without it a message says how to install it (Settings › Time & language › Language & region › Korean › Language options › Speech). On macOS and Linux set a Whisper-compatible server.
- **macOS Finder shows `.spch` files with the app icon.** Tauri's file association has no per-type icon (Windows and Linux show the document icon).
- In the web version, Present Online opens only browser windows, and server databases, direct printing and the Windows screenshot list need the desktop app.
- A forgotten Info › Encrypt with Password password cannot be recovered.
- Ink Equation, Ink to Text / Math, translation, Smart Lookup, Define, the AI checks and coaching tips need the AI; with a local AI server they need a vision model that can read pictures.
- **Dictionary licences**: the Korean spelling dictionary (hunspell-dict-ko) is distributed under **GPL-3.0** (some data under MPL-1.1/GPL-2.0/LGPL-2.1 and CC-BY-SA-4.0) and ships as separate data files (`assets/dict/ko.aff`, `ko.dic`) next to the program. The full licence texts are `assets/dict/LICENSE-ko.md` and `LICENSE-ko.GPL-3`. For the English dictionary (Hunspell en_US) and thesaurus (WordNet) see `LICENSE-en_US.txt` and `LICENSE-th_en_US_v2-WordNet.txt` in the same folder.

---

## 33. Troubleshooting

**The AI says "Cannot reach the AI server".**
Check that the local AI server is running and that the server URL (`http://localhost:11434`) and model in Settings › AI are right, then press **Test Connection**. For OpenAI-compatible servers and Claude, check the API key.

**"Could not turn the AI answer into slides."**
Small models sometimes get the format wrong. Try again, use a bigger model, or lower the creativity (0.3–0.5).

**Ink Equation recognises nothing.**
With a local AI server, pull a model that reads images (llama3.2-vision or similar).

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

**A file opened in another presentation program looks a little different.**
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

## 34. Macros (Developer)

The **Developer** menu of the menu bar holds the macro tools. Macros are written in **BASIC** (a BASIC dialect compatible with PPTM macro projects) or **JavaScript**; both use the common presentation object model (`Application`, `ActivePresentation.Slides(i).Shapes(j).TextFrame.TextRange.Text`, `.Left/.Top/.Width/.Height` in points, `.Fill.ForeColor.RGB`, `Slides.Add`, `Shapes.AddShape/AddTextbox/AddPicture/AddLine/AddTable`, `SlideShowWindows(1).View` …). Macros are saved in the document (`.spch`, `.pptm`).

### The Macros dialog (Alt+F8)

**Developer › Macros…** lists the macros of the presentation (public Subs without arguments and top-level JavaScript functions).

- **Run** — runs the selected macro. Everything a run changes is undone with one **Undo**.
- **Step Into** — opens the macro editor paused on the first statement.
- **Edit** — opens the editor at the macro.
- **Create** — type a name, pick the **New macro language** (BASIC / JavaScript) and click it: an empty macro is created and the editor opens.
- **Delete** — removes the selected procedure from its module.

### The macro editor (Alt+F11)

Modules (BASIC and JavaScript) on the left, the code with syntax colours in the middle, the **Immediate** and **Locals** windows below.

- **Run (F5)** — runs the macro around the cursor; while paused it reads **Continue**. **Stop** ends a running macro at once.
- **Step Into (F8)**, **Step Over (Shift+F8)**, **Step Out (Ctrl+Shift+F8)** — the paused line is yellow and Locals shows the variables.
- **Breakpoints** — click a line number or press **F9** (red dot); **Clear All Breakpoints**. The BASIC `Stop` statement is a breakpoint too.
- **Immediate window** — `? expression` prints a value, a statement runs at once (in the paused procedure's scope while paused). `Debug.Print` and JavaScript `console.log` print here.
- **Compile** — checks the module and marks the line of an error. Run-time errors name the module and line (`Run-time error '9': … (Module1, line 4)`) and the line is marked.
- **BASIC Module / Class Module / JavaScript Module / Rename Module / Delete Module**. In JavaScript too, the paused function's locals appear in Locals and the Immediate window, and Step Over / Step Out follow the call depth.

The BASIC macro language: `Sub`/`Function` (Optional, ByVal/ByRef, ParamArray), `Dim/Set/Const/Static/ReDim Preserve/Enum`, `If…ElseIf…Else` (single-line If too), `For…Next`, `For Each`, `Do…Loop While/Until`, `While…Wend`, `Select Case` (lists, `To`, `Is`), `With`, `Exit`, `On Error Resume Next / GoTo label / GoTo 0`, `Resume`, `GoTo`, `GoSub`/`Return`, the `Mid` statement, `LSet`/`RSet`, **class modules** (`New`, `Class_Initialize`/`Class_Terminate`, `Me`, `Property Get/Let/Set` — in standard modules too), **user-defined Types** (`Type`, arrays of Types, nested Types), `Debug.Print`, comments, line continuation (` _`), `:`; string, number and date functions (Len, Left, Mid, Right, InStr, Replace, Split, Join, UCase, Trim, Format, CStr, CInt, CDbl, Val, Round, Now, Date, DateAdd, DateDiff, RGB …), `MsgBox`/`InputBox`, `Collection`, `CreateObject("Scripting.Dictionary")`, `VBScript.RegExp`. Unsupported statements (file I/O `Open`, `Declare`, `Implements`, `Event` …) are compile errors with their line number.

JavaScript macros: top-level functions are macros and collections are called like functions (`ActivePresentation.Slides(1).Shapes('Title 1')`). `MsgBox`/`InputBox` are awaited. `RGB`, `Debug.Print`, `console.log` and constants such as `msoShapeOval` are available.

### Record Macro

**Developer › Record Macro…** — choose a name, the language (BASIC / JavaScript) and a description, then **Start Recording**. A red **Recording macro · Stop** button appears in the status bar; your edits (slides added / deleted / moved, shapes added / deleted / moved / resized / renamed, fill, line, text, notes, transitions, hidden slides, backgrounds) are recorded as object-model code. Edits the object model cannot express are recorded as `Application.RunCommand "command"` or as a comment. Click the button (or **Developer › Stop Recording**) and the macro goes into a module.

### Macro security

**Developer › Macro Security…** (Trust Center)

- **Disable all macros with notification** (default) — a document with macros opens with the message bar **SECURITY WARNING · Macros have been disabled · [Enable Content]** above the slide. **Enable Content** enables them and makes the document a **trusted document**, so it is not asked again (also **Developer › Enable Content**).
- **Disable all macros without notification** / **Enable all macros (not recommended)**.
- **Time limit** (30 s by default) — a macro running longer is stopped; time spent in dialogs or paused at a breakpoint does not count. **Trusted documents › Clear All**.
- Macros run in an **isolated worker (Web Worker)** with only the object model: no files, network, page (DOM) or storage (`fetch`, `import`, `Open`, `Shell`, `CreateObject("Scripting.FileSystemObject")` … fail), and `Application.RunCommand` refuses file, database and network commands. Macros you write yourself run at once.

### Running macros in the slide show

Select a shape, open **Action Settings**, choose **Run macro** on the **Mouse Click** or **Mouse Over** tab and pick the macro. Clicking (pointing at) the shape in the slide show runs it, under the security rules. A macro can drive the show with `SlideShowWindows(1).View.Next / Previous / GotoSlide n / Exit` and `.CurrentShowPosition`; slides it changes update in the running show.

### Macro-enabled files (.pptm / .ppsm / .potm)

- Opening a `.pptm`, `.ppsm` or `.potm` file extracts the BASIC module sources from `vbaProject.bin` (the standard project compression) into the editor, where they run as BASIC macros. Code pages such as Korean (949) are read correctly.
- **Developer › Save as Macro-Enabled Presentation (.pptm)…**, or **.pptm / .ppsm / .potm** in **Save As Other Format**. When the BASIC modules were not changed the original `vbaProject.bin` is written back unchanged; edited or new modules produce a new macro project (other programs recompile it on open and run it). JavaScript modules are stored as MyOfficeWorks extension data that other programs ignore and come back when the file is opened here.
- Saving a deck with macros in a macro-free format such as `.pptx` asks **"The following cannot be saved in a macro-free presentation: VB project and macros"** — **Save as .pptm** or **Save without Macros** (the macros are removed from that file).
- Class modules run with `New`; `Class_Terminate` runs when the last reference is set to `Nothing` or when the macro ends. Create one with the editor's **Class Module** button.

---

© 2026 SHKWON. All rights reserved.
