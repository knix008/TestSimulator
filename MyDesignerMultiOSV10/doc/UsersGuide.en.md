# MyDesigner User's Guide

MyDesigner is a graphic design app for posters, social media posts, presentations, cards, banners and documents. Pick a size or a template, add text, shapes, pictures, charts and drawings, then export the result as a picture, a PDF, a PowerPoint deck or a video. It works the same on Windows, macOS, Linux and in a web browser.

If you are new, start with **Help → Tutorial**. Its five short lessons point at the real controls one step at a time.

## The start page

![The start page](images/en/start.png)

The start page appears when the app starts. Each card holds one kind of task.

- **New design**: opens the size dialog.
- **Shortcuts**: new design, open, camera, pasted picture, **New design from a picture** (choose picture files and get a new design with them in it), new presentation, user's guide, shortcut keys, language, settings, about and exit — 12, every row full.
- **Sizes**: 48 sizes in seven groups (social media, presentations, print, video and screens, other, Naver, Daum), such as Instagram post, story, presentation (16:9), A4, poster, business card and YouTube thumbnail. A click opens an empty design of that size.
- **Templates**: 48 finished designs as small picture buttons, every row full. Six Naver examples (blog header and thumbnail, cafe header, store detail and main picture, place) and six Daum ones (cafe header and notice, Tistory thumbnail and header, Brunch cover, ad banner) fill a row each. A click opens the template as a new design.
- **Recent designs** and **Open**: designs you saved before.
- **Moving background**: the background that moves behind the start page. All 24 are scenes of design work: palette, brush strokes, letters, paint chips, wireframes, pen tool, resize handles, rulers and guides, mesh gradient, Memphis, stickers, mosaic, spray paint, ink, moodboard, kaleidoscope, halftone, highlighter, CMYK inks, paper planes, icons, charts, colour wheel and layers. Their colours follow the theme. **Background speed** runs from 0 to 100 % (100 % is the fastest); **Background opacity** is how much of the background shows and does not change the cards.
- **Screen change**: see the next section.

Cards can be dragged to other places and resized, and the layout is kept. **Arrange** puts them back with no gaps: the recent items beside the shortcuts, then the sizes, templates, moving background and screen change, each across the page. Choosing a card turns the window in 3D to the editor.

### Screen change

Choose the movement between the start page and the editor on the start page's **Screen change** card or in **Settings → Screen change**.

- 19 kinds: flip, flip up, cube, cube up, carousel, door, swing, page turn, fold, zoom through, tilt back, spin away, slide, rise, drop, iris, wipe, twist and focus.
- **Random** picks a different kind each time; **None** switches at once.
- You can also set the speed (very slow to very fast) and the exact duration, the speed curve, the depth, and whether it plays when going back to the start page. A small preview plays as soon as you choose.

### Drag and drop

Drop a file on the window to open it. While a design is open, a dropped picture goes onto the page where you dropped it, and a picture dropped on a picture frame fills the frame.

## The window

![The editor](images/en/editor.png)

- **Menu bar**: File, Edit, Insert, Arrange, Tools, View, Present, Help.
- **Toolbar** (two rows): the first has the file commands (new, open, save, print, export), undo, cut/copy/paste, insert, group/duplicate/delete, bring to front/send to back, find, zoom and fit, rulers and grid, page/present, the theme and the language. The second has the kind of document and what you change most often on the selection — colour, font, size, alignment, effects — or, with nothing selected, the buttons that kind of page needs. The insert buttons and the second row follow the **kind of document** (social media, presentation, print, video, other). The kind comes from the size you chose; the button at the left of the second row changes it.
- **Tabs** (top of the centre): one per open design; ● marks unsaved changes. The **‹ ›** buttons at the right end of the tab row go to the previous and next design (Ctrl+Shift+Tab / Ctrl+Tab), and **+** makes a new design.
- **Library panel** (left, right under the toolbar): the panel's title bar at the top, with the red button at its right end that folds and unfolds the panel. The rail's first tab, **Tools**, holds the **Tools** box with its own title bar (select, hand, text, sticky note, rectangle, rounded rectangle, ellipse, triangle, star, every shape ▾, line, arrow, picture frame, pen, marker, highlighter, eraser; the title bar shows the current tool) and, under it, the whole library by category (shapes, lines, frames, photo grids, icons, emoji, tables, charts and more); the former Elements tab is part of Tools now. The tabs come most used first: Tools, Text, Templates, Uploads, Draw, Background, Layers and Brand. Pages are handled in the bottom panel's **page strip**. In Tools, each category (shapes, lines, frames, icons, emoji, tables, charts) folds and unfolds by its title, which shows how many items it has; **Fold all / Unfold all** do every category at once, and while you search every category is open.
- **Design area** (centre): the pages one under the other. The small buttons over each page copy, delete or hide it, or add a page.
- **Properties panel** (right, right under the toolbar): the Properties, Animate and Design tabs. Choose a tool and **Properties** shows its settings (font, size, colour, border, thickness …); what you change there is used from the next element you draw and is remembered. **Back to the defaults** resets it.
- Every item in both side panels has a tooltip with its full name, so a name cut off with … can still be read.
- **Page strip** (bottom): a top row with its name and page count, and Present and fold at the right end; under it **‹** the pages **›** side by side (**›** always at the right end). Click a page to go to it, drag to reorder, and its bin button deletes it. Drag its top edge to make it taller or shorter. The tabs on the top row switch between the **Page strip**, **Speaker notes** (type the current page's notes right there), **History** (every change so far; a click goes back to that step) and **Comments** (see "Comments" below).
- **Status bar**: the page, the number of elements and the zoom.

Fold and unfold the panels from the **View** menu, the buttons at the right end of the toolbar, or each panel's red fold button. A folded panel does not disappear: the right panel becomes a narrow bar with each tab's icon and name, and the page strip a bar with its name and page count; a click unfolds it on that tab. The **‹ ›** buttons at both ends of the page strip (as tall as the pages) and the mouse wheel move through many pages. Items in the panels line up on the left. When the app starts, the left panel opens at its narrowest. The left and right panels are widened on their own by dragging their borders; only their narrowest widths are the same. Like the left panel, the right panel has a title bar (**Properties and design**) with the red fold button at its right end. Its tabs are plain buttons: only the chosen one is coloured.

**View → Show rulers** and **Show grid** (also on the toolbar): the rulers number the design in its unit (px, mm, cm, in, pt) at a step that suits the zoom, mark where the pointer is with a red line, and shade the page's extent. The grid shows as dots over the page joined by faint dashed lines; its spacing is **Settings → Editing → Grid spacing**, doubled when zoomed far out so the dots do not crowd.

**Guides**: drag from the top or left ruler onto the page to draw a light-blue guide. Drag a guide to move it, or off the page to remove it; **View → Clear guides** removes them all. **View → Margins** shows a pink dashed line a little inside the page's edges (5% of the shorter side), and **Bleed** a red line 3 mm outside, where print is trimmed. Guides are saved with the design and never exported.

## New designs and sizes

**File → New design** (Ctrl+N) opens the size dialog. Pick a size, or type a width, a height and a unit (px, mm, cm, in or pt); ⇄ swaps width and height. **New, same size** opens one in the last size without asking.

**File → Resize** changes the open design's size. Its content is moved and scaled to fit the new size; **Make a copy** leaves the original as it is and makes a new design.

## Adding elements

### The library panel

![The library in the Tools tab](images/en/elements.png)

Click an item in the library panel to put it in the middle of the page, or drag it onto the page to put it where you drop it. The search field above finds items.

- **Templates**: a click adds the template's pages to the current design, in the design's size. On an empty page it replaces that page.
- **Tools** (the library below the tools): **My items** at the top (below), 94 shapes (basic shapes, stars and symbols, arrows, callouts, flowchart, math symbols), lines and arrows, picture frames, 12 **photo grids** (2, 3, 4, 6 and 9 cells and layouts with one large cell: frames cover the page, and a picture dropped on a cell fills it), 90 graphic icons, 252 emoji, a gradient box and circle, tables, charts, and 48 ready-made pieces under **More** (notes and quotes, buttons and badges, cards, steps and dates, screens and frames, titles and decoration). Shapes, lines, frames, grids and icons are drawn in several colours that follow the theme. The picture buttons are all one size, six to a row (colours, gradients and patterns eight, tables and charts four), every row full.
- **My items**: the pictures and elements you use often. **Add** takes BMP, JPG, GIF, PNG, WEBP and AVIF files, **Selected elements** the current selection (several as one item), **Paste** a picture on the clipboard. Click or drag an item to put it on the page; its right-click menu inserts, copies, cuts, renames or deletes it, and Ctrl+C, Ctrl+X and Ctrl+V work too. Every design shares them.
- **Text**: text boxes (heading, subheading, body, quote, list…) and ready-made text combinations. Below them is the font list, which applies to the selected text.
- **Uploads**: pictures from files, the camera, the clipboard and web addresses. Click one to put it on the page; its ⋯ menu deletes it or makes it the background.
- **Draw**: pen, pencil, marker, highlighter, calligraphy, watercolour, crayon, spray, neon, dashed, straight line and eraser — icon buttons whose name and description are in the tooltip. Pick a colour from the swatches, or any colour with its opacity from the last, rainbow button (custom), and set the width.
- **Background**: the page background (see "Page backgrounds").
- **Brand**: brand colours, heading and body fonts, logos (see "The brand kit").
- **Layers**: the page's elements, top first. The eye hides one, the padlock locks it, and dragging changes the order.
- **Pages**: every page as a thumbnail. Click to go, drag to reorder, buttons to add, copy and delete.

### Drawing with the tools

The drawing tools at the top of the left panel and in the **Tools** menu work with a mouse, a pen or touch.

| Tool | Key | What it does |
| --- | --- | --- |
| Select | V | Selects and moves elements. Dragging on an empty spot selects everything inside the rectangle |
| Hand | H | Drags the view. Holding Space while dragging does the same |
| Text | T | Makes a text box as wide as you drag and starts typing |
| Rectangle / Rounded rectangle / Ellipse | R / U / C | Makes a shape the size you drag. Shift makes it square or round |
| Triangle / Star | Y / K | Makes a triangle or a star the size you drag |
| Diamond / Hexagon / Heart / Speech bubble | G / X / O / B | Makes a diamond, hexagon, heart or speech bubble the size you drag |
| Line / Arrow | L / A | Draws a line or an arrow in the direction you drag |
| Picture frame | F | Makes an empty picture frame the size you drag; drop a picture on it to fill it |
| Draw / Marker / Highlighter | D / M / I | Draws freehand. A pen's pressure changes the width |
| Eraser | E | Erases the strokes it passes over |
| Sticky note | S | Makes a yellow note and starts typing |

**Shapes** (the ▾ beside the rectangle) opens a menu of all 94 shapes as drawing tools. Every tool is also in **Arrange → Tools**. A tool goes back to Select after one use; **View → Keep tool** keeps it.

### Pictures

- **Insert → Picture** (Ctrl+Shift+P): choose files; several at once is fine.
- **Insert → Take a photo**: shows the camera and puts the photo in.
- **Insert → Picture from a URL**: puts in the picture at a web address.
- Paste (Ctrl+V): a picture or text copied in another program.
- **Insert → Video**: an MP4, WebM or MOV video. The editor shows its first frame with a play sign, and the slide show plays it in place. The properties panel sets playing by itself, looping and muting. Picture and PDF exports show the first frame.
- **Alt text**: in the properties panel's **Link and name** group, describe a picture, shape or other element for screen readers.

### Tables, charts and QR codes

- **Tables**: the toolbar's **Table** button (or the **Custom** tile among the left panel's tables) opens a grid of cells. Drag or move over it to choose columns × rows; release or click to add a table of that size (the arrow keys and Enter work too). Double-click a cell to type; Tab goes to the next cell. In the properties panel, add and delete rows and columns and change the header row, colours and borders. **Fill from CSV** pastes CSV into the table.
- **Charts**: 56 kinds in groups: bars (column, bar, stacked, 100%, grouped, histogram, waterfall, range …), lines and areas, round ones and gauges, and spread and flow. **Chart type** in the properties panel, or the right-click menu, changes one kind to another at any time. Edit the names and values of the categories and series in the properties panel, or paste them all at once with **Data from CSV**.
- **QR codes**: type an address or text in the properties panel and the code changes at once. Also set the error correction level (L, M, Q, H), the code colour and the background colour.

## Editing

### Selecting and moving

- Click to select; Shift+click adds to or removes from the selection; drag on an empty spot to select with a rectangle.
- While you type in a text box, drag the frame around it or the move grip (✥) at its top left to move it.
- Right-click an element for a menu of its own. **Text** has bold, italic and alignment buttons at the top and its font, size, style, alignment, colour, list, spacing and effect; shapes, pictures, lines, tables (the row and column of the cell you clicked) and charts have theirs. The empty page, the rulers and guides, comment pins and text fields have menus too.
- The left panel has a right-click menu for what is under the pointer: a layer (duplicate, order, hide, lock, delete), a library item (add to the design), a template (apply, new design), an upload, or the panel (fold/unfold all, close).
- While you move, elements snap to the page's centre and edges and to other elements, and violet guides show where (**View → Snap to guides**). Shift keeps the move horizontal or vertical; Alt moves a copy.
- The corner handles resize, the round handle on top rotates. Shift keeps the proportions and rotates in 15° steps.
- Arrow keys move by 1 px, Shift+arrow keys by 10 px (both can be changed in Settings).
- Ctrl+wheel and a two-finger pinch zoom.

### Text

Double-click a text, or press Enter, to type in place. Esc or a click outside ends it.

![Selected text](images/en/text.png)

The context bar and the properties panel change the selected text's font, size, bold, italic, underline, strikethrough, capitals, alignment, lists, line spacing, letter spacing and colour.

**Effects** are shadow, lift, hollow, outline, neon, echo, glitch, splice and background, each with its colour and strength. **Curve** sets the text along an arc.

![Text effects](images/en/effects.png)

### Colours and looks

![The colour chooser](images/en/colour.png)

A colour button shows the colour as a swatch and its code, and opens the colour chooser. At its top are the chosen colour (large) and the colour before, then **R, G, B and alpha (opacity %)**, each on its own row with a slider and **− value +** to step it (Shift steps by 10). Below are the colours used in the design, the brand colours, a palette, gradients, a custom colour and the colour code (#rrggbb, or #rrggbbaa with alpha). Shapes and text boxes can be filled with gradients.

The properties panel also sets the border colour, width and style, the corner radius, the opacity and the shadow.

**Colours of the design**, in the properties panel's **Design** tab, has one row per colour: a large swatch, its code, how many places use it, and buttons to change it (✎), copy the code and add it to the brand colours (☆). Click a row to open the colour chooser: as you change R, G, B or alpha, that colour changes everywhere in the design at once.

### Editing pictures

![A picture](images/en/pictures.png)

- **Filters**: vivid, warm, cool, mono, noir, sepia, vintage, retro, pop, dream, faded, dramatic and bright.
- **Adjust**: brightness, contrast, saturation, temperature, hue, sepia, blur and vignette. **Reset adjustments** takes them back.
- **Crop**: double-click the picture or use **Edit → Crop**. The frame's handles choose what stays, dragging the picture moves it, and the zoom slider sizes it.
- **Remove background**: makes the background (the colours like the edges') transparent.
- **Replace picture**, **Use as background**, **Colours from the picture** (adds them to the design's colours).
- **Picture frames**: drop a picture on a frame and it is cut to the frame's shape. Double-click to move the picture inside the frame.

### Arranging

In the **Arrange** menu and the right-click menu:

- Align left, centre or right; top, middle or bottom. With one element selected, it aligns to the page.
- Distribute: with three or more selected, makes the horizontal or vertical gaps equal.
- Order: bring to front (Ctrl+Shift+]), bring forward (Ctrl+]), send backward (Ctrl+[), send to back (Ctrl+Shift+[).
- Group (Ctrl+G), ungroup (Ctrl+Shift+G), lock (Ctrl+Shift+L), flip horizontally or vertically, rotate by 90°.
- **Tidy up**: puts two or more selected elements side by side in rows with even gaps. Elements at about the same height make a row, centred on its middle.

### Copying and styles

- Cut, copy, paste and duplicate (Ctrl+D), also into another design.
- **Copy as picture** (Ctrl+Shift+C) puts the selection on the clipboard as a PNG.
- **Copy style** (Ctrl+Alt+C) and **Paste style** (Ctrl+Alt+V) carry colours, fonts, effects, borders and shadows to other elements.

### Find and replace

**Edit → Find** (Ctrl+F) opens the find field in the properties panel's Design tab. It finds text on every page and replaces one match or all of them.

### Undo

Every change can be undone (Ctrl+Z) and redone (Ctrl+Y).

## Page backgrounds

![Backgrounds](images/en/background.png)

The library's **Background** tab sets the page background:

- a solid colour: the palette, or **Custom colour** (the colour chooser with R, G, B and alpha);
- a gradient: one of 20 ready ones, or **Make a gradient from this colour**. The editor sets the kind (linear or radial), a linear gradient's angle, a radial one's centre (nine places) and size, and the colour stops (2 to 6, each with its colour, its place in % and a remove button); you can add a stop and reverse the direction. The bar on top previews it;
- one of 24 patterns (dots, grid, stripes, diagonal, checks, waves, triangles, circles, plus, hearts, big dots, zigzag, chevron, honeycomb, scales, bricks, crosses, diamonds, stars, dashes, confetti, rings, herringbone, leaves) in a colour and size you choose;
- a picture, with how it fills the page and its opacity;
- **Apply to all pages** and **Reset**.

## The brand kit

The **Brand** tab keeps brand colours, a heading font, a body font and logos. Brand colours also appear in the colour chooser; **Apply fonts** gives the design's headings and body text the brand fonts in one go; a click on a logo puts it on the page. The brand kit is shared by every design.

## Styles

The 30 **Styles** at the top of the **Brand** tab (Classic, Ocean, Forest, Sunset, Berry, Mono, Night, Pastel, Elegant, Taegeuk, Coral, Mint, Lavender, the four seasons, Retro, Neon, Corporate, Tech, Coffee, Wine, Hanji, Dusk and more) put a colour palette and a font pair on the whole design at once. The pages' background, light or dark, becomes the style's background colour, the opposite end (text) its text colour, and the others its three accents in order of use; greys stay as they are. Text that would no longer show on what is behind it gets a colour that does. Styles can be tried one after another. Each page's large text (headings) gets the heading font and the rest the body font. The **Colours** and **Fonts** check boxes choose which part changes. **Edit → Styles** opens them too. Undo (Ctrl+Z) takes a style back.

## Comments

Leave notes on elements or pages when you review a design together.

- **Edit → Add comment** (Ctrl+Alt+M), **Add comment** in the right-click menu, or type in the box on the left of the bottom panel's **Comments** tab and press **Comment** (Ctrl+Enter). It goes on the selected element, or on the current page when nothing is selected.
- An element with comments shows an orange pin with the number of open comments at its top right. Click the pin to select the element and open the Comments tab.
- Click a card in the Comments tab to go to its page and element. ✓ resolves it (again reopens it) and the bin deletes it. Resolved comments are faded and listed last.
- Comments are saved in the design (.mdsn) and can be undone. They never show in exports or the slide show.

## Bulk create

Make pages that differ only in their words — invitations, name tags, certificates — from one table.

1. Mark the places to fill in the page's text with double braces, like `{{name}}` or `{{date}}` (table cells, chart titles, QR codes and links work too). A picture whose alt text is `{{photo}}` takes the picture address (https:…) given in that column.
2. In **Insert → Bulk create → Bulk create from data**, the first row names the fields and each row after it makes one page. Commas, tabs (pasted from a spreadsheet) and semicolons all work. **Bulk create from a CSV file** reads a file into the same window.
3. **Create** adds one page per row after the current page (up to 500). The original page stays as the pattern.

## The AI assistant

Connect an AI service in **Settings → AI** to have it write, rewrite and translate.

- **Services**: Claude (Anthropic), OpenAI (ChatGPT), Google Gemini, Mistral, xAI Grok, DeepSeek, Groq, OpenRouter, Ollama and LM Studio on your own computer, and any other service with an OpenAI-compatible address (**Custom**). Cursor has no public model API that other programs can call: connect the model you use in Cursor (Claude, GPT…) with that company's key, or put an OpenAI-compatible address in **Custom**.
- Pick a service, enter its API key (Ollama and LM Studio need none), the model and, if needed, the address, then press **Check** to test the connection. **Get a key** opens the service's key page. Keys are stored on this computer only.
- **Insert → Write with AI**: a topic, a kind (headline, body, slogan, caption, bullets, button text) and a tone give a new text box.
- **Rewrite with AI** (a text's right-click menu, the Insert menu): polish, shorter, longer, more formal, friendlier, fix spelling, translate to English or Korean.
- **Edit → Translate design (AI)**: every text of all pages or the current page into one of 16 languages. With **Make a copy** on, the original stays as it is and the translation opens in a new tab. Text boxes are refitted to the new words.

## Pages and presenting

![Pages](images/en/pages.png)

### Pages

- **Add page** (Ctrl+Enter), **Duplicate page**, **Delete page**, previous and next page (PageUp, PageDown).
- Drag pages in the bottom panel's page strip to reorder them. Right-click a page for **Rename page…**, add after, duplicate, hide, order and delete. Hidden pages are left out of presentations and exports.
- Every page in the strip has a delete (bin) button. **Ctrl+click** picks several pages and **Shift+click** a range; then **Delete N pages**, the right-click menu or the Delete key removes them at once. At least one page always stays.
- A page's background is set in the left **Background** tab, its speaker notes in the bottom panel's **Speaker notes** tab, and how long it shows and its transition in the right **Animation** tab.

### Animation

In the properties panel's **Animate** tab:

- **Element animation**: how the selected element appears — fade, rise, pop, wipe, drop, bounce, zoom, spin, blur, pan, typewriter, from right, flip, flip up, wipe down, reveal, swing, tumble, flicker, elastic, roll in, drift or skew in (24 in all; hover a tile to preview it) — with its duration and delay. **Apply to the whole page** animates every element, one after another.
- **Page transition**: 60 movements for when the page changes (basic, move, wipe, shapes, zoom, depth); point at a button to see it play. **Same transition on all pages** sets it everywhere.

### Presenting

![Presenting](images/en/present.png)

**Present → Present from start** (F5) or **Present from this page** (Shift+F5) shows one page at a time on the whole screen.

- Next: →, ↓, Space, Enter, PageDown, or a click on the right of the screen. Previous: ←, ↑, PageUp, Backspace, or a click on the left.
- Type a number and press Enter to go to that page; Home and End go to the first and last.
- N shows or hides the speaker notes. The bar at the bottom shows the page number and has an auto-advance button.
- Esc ends it. With **Loop** on, the first page follows the last.
- Videos on a page play in place (with a play bar; a click on a video does not turn the page).
- **Present → Background sound** plays an MP3, WAV, OGG, M4A, AAC or FLAC file on a loop through the slide show; **Remove background sound** takes it away. The sound is saved in the design.

## Saving and exporting

### Saving

**Save** (Ctrl+S) writes MyDesigner's own `.mdsn` format, which keeps the pages, elements, pictures, notes and animations exactly. In the browser it saves straight to the file when the browser allows that, and as a download otherwise.

### Files you can open

- `.mdsn` (MyDesigner designs) and `.json` (design data).
- PowerPoint (`.pptx`): slides become pages, with their shapes, text, pictures and speaker notes.
- Pictures (PNG, JPEG, GIF, WebP, BMP, AVIF) and SVG: a design of their size, or, while a design is open, a picture on its page.
- Markdown (`.md`): a page for each top-level heading.
- CSV and TSV: a page with a table and a chart.
- Text.

### Exporting

![Export](images/en/export.png)

**File → Export** (Ctrl+E) asks for a format:

| Format | What you get |
| --- | --- |
| PNG, JPG, WebP | A picture per page, at 0.5× to 4×, with a quality setting and a transparent background (PNG, WebP). Several pictures come as one ZIP, or as separate files |
| PDF | A PDF page per page |
| PowerPoint | A slide per page, with the speaker notes |
| SVG | The page as a vector drawing |
| HTML | One web page with every page, optionally as slides |
| GIF | A moving picture with the animations and transitions |
| WebM | A video with the animations and transitions |
| MDSN, JSON | The design itself |

Choose all pages, the current page, the selection only or a range of pages. **File → Quick export** writes PNG, PDF or PowerPoint at once, without the dialog.

### Printing

![The print window](images/en/print.png)

The toolbar's **Print** button or **File → Print** (Ctrl+P) opens the print window, a window of its own. It has a fixed size and shows every setting at once, with no scroll bar.

- **Printer**: an installed printer or the system print dialog, copies, collate, colour or black and white, two-sided.
- **Page setup**: the paper (the design's size, A4, Letter and more, or a custom size), the orientation (a wide design starts in landscape), the margins, the fit (fit to the paper, actual size or a scale) and the range of pages.
- **Preview**: one sheet at a time. The **‹ ›** buttons, the mouse wheel and PageUp/PageDown turn the sheets, and the position shows as "Sheet 1 of 5".

The user guide window's **Print** button opens the same print window over the guide window; the main window stays where it is. 

**Header and footer** (designs and the guide alike): where the page number goes (top or bottom × left, centre or right) and how it reads (3, 3 / 12, - 3 -, Page 3), what the header and the footer say (the title, the date, both, or your own text) and where they sit (left, centre or right buttons), the text size, bold and colour (grey or black), and skipping page 1. The preview shows it at once. A design prints without page numbers at first; what you choose is kept for next time.

## The tutorial

![The tutorial](images/en/tutorial.png)

Start it from **Help → Tutorial** or the **Tutorial** button at the top of the start page.

1. **Basics: add and style text**
2. **Elements: shapes and graphics**
3. **Pictures: add and edit photos**
4. **Pages and presenting**
5. **Draw, save and export**

Each step lights up the control to use and explains it in a bubble. Do it and the lesson moves on by itself. **Show me** does the step for you; **Skip** and **Back** move between steps. Finished lessons get a ✓ in the list.

At start, a welcome popup says in a few lines what MyDesigner does and offers the tutorial. Turn off **Show this at start** at its bottom and it stops showing; **Settings → Start page → Show the welcome popup at start** turns it on again.

## Settings

![Settings](images/en/settings.png)

**Settings** (Ctrl+,) has these tabs:

- **General**: language, panels and status bar, rulers, the author's name, spell checking.
- **Editing**: snapping, keeping a tool, the grid and its size, how far the arrow keys move, the unit, the default font, and the drawing tools' default brush, width and colour.
- **Appearance**: the theme (20 light, 20 dark, or follow the system), the interface font and text size.
- **Custom theme**: a theme in your own colours.
- **Export and present**: the default format, scale, quality, transparent background, speaker notes and looping.
- **Files**: how often to save automatically, and reopening the designs that were open.
- **Start page**: showing the start page at start, the welcome popup at start, the recent files card and how many it lists, the moving background and its kind.
- **Screen change**: see "Screen change" above.
- **AI**: the AI service, API key, model, address and a connection test (see "The AI assistant" above).

**Reset** brings every setting back to its default.

## Keyboard shortcuts

| Keys | What they do |
| --- | --- |
| Ctrl+N, Ctrl+O, Ctrl+S, Ctrl+Shift+S | New design, open, save, save as |
| Ctrl+E, Ctrl+P | Export, print |
| Ctrl+W | Close design |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+X, Ctrl+C, Ctrl+V, Ctrl+D | Cut, copy, paste, duplicate |
| Ctrl+Shift+C | Copy as picture |
| Ctrl+Alt+C, Ctrl+Alt+V | Copy style, paste style |
| Delete | Delete |
| Ctrl+A | Select all |
| Ctrl+F | Find |
| Ctrl+G, Ctrl+Shift+G | Group, ungroup |
| Ctrl+Shift+L | Lock |
| Ctrl+], Ctrl+[, Ctrl+Shift+], Ctrl+Shift+[ | Forward, backward, to front, to back |
| Enter | Edit text |
| V, H, T, R, U, C, Y, K | Select, hand, text, rectangle, rounded rectangle, ellipse, triangle, star |
| G, X, O, B | Diamond, hexagon, heart, speech bubble |
| L, A, F, D, M, I, E, S | Line, arrow, picture frame, draw, marker, highlighter, eraser, sticky note |
| Arrows, Shift+arrows | Move a little, move more |
| Ctrl+Enter | Add page |
| PageUp, PageDown | Previous, next page |
| Ctrl+=, Ctrl+-, Ctrl+1, Ctrl+0 | Zoom in, zoom out, actual size, fit to screen |
| F5, Shift+F5 | Present from start, present from this page |
| Ctrl+, | Settings |
| F1 | User guide |

**Help → Keyboard shortcuts** lists them all.

## Troubleshooting

- **A picture does not go in.** PNG, JPEG, GIF, WebP, BMP, AVIF and SVG can be used. In the browser, a picture from another site's address goes in only if that site allows it.
- **The camera does not start.** Allow camera access in the system's or the browser's settings.
- **A font looks different.** A font the design uses that this computer lacks is shown as a similar one. Pictures and PDFs keep what you see.
- **The screen change makes you dizzy.** Choose **None** in **Settings → Screen change**.
- **The settings seem wrong.** Press **Reset** in Settings.
