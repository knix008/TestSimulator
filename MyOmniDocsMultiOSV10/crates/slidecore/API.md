# slidecore — the presentation core

Entry point: `slidecore::api::call(method: &str, args: &serde_json::Value) -> Result<serde_json::Value, String>`.
Runs natively in the Tauri host and inside the shared WebAssembly module (`wasm32-unknown-unknown`, no wasm-bindgen, no threads, no file system).
Bytes cross as standard base64. Keys are camelCase. **Stateless**: the page owns the presentation JSON, edits it and keeps its own undo; the core converts.

All lengths are **points** (1/72 inch). Angles are degrees clockwise. Colours are `#rrggbb` (theme colours are resolved on import; keep the
theme slot too in `"scheme": "accent1"` so a theme change can recolour). Pictures are data URLs.

## Model (`Pres`)

```jsonc
{
  "width": 960, "height": 540,                    // 16:9 default (13.333 in × 7.5 in); 4:3 = 720 × 540
  "theme": {
    "id": "default", "name": "…", "dark": false,   // dark: tx1/bg1 map to lt1/dk1
    "colors": { "dk1", "lt1", "dk2", "lt2", "accent1", … "accent6", "hlink", "folHlink" },
    "fonts": { "major": "Malgun Gothic", "minor": "Malgun Gothic", "majorLatin": "Calibri Light", "minorLatin": "Calibri" },
    "background": Background
  },
  "slides": [Slide],
  "meta": { "title", "author", "subject", "created", "modified" },
  "sections": [{ "name", "start": 0 }]?,
  "master": { "elements": [El] }?,                 // the drawing behind every slide (master view); ids "m1"…
  "show": { "loop": false, "useTimings": true }?, // set up show
  "guides": [{ "dir": "h|v", "pos": pt }]?        // drawing guides
}
```

`Slide`: `{ "id": "s1", "layout": Layout, "background": Background | null (= theme), "elements": [El], "notes": "speaker notes text", "hidden": false,
"transition": { "type": "none|fade|push|wipe|split|reveal|cover|uncover|zoom|flip|cube|morph", "dir": "l|r|u|d", "duration": 0.7, "advanceOnClick": true, "advanceAfter": null|seconds },
"hideMaster": false, "comments": [{ "id", "author", "initials", "text", "date": "2026-12-18T10:00:00", "x", "y" }] }`

`Layout` is one of `title`, `titleContent`, `section`, `twoContent`, `comparison`, `titleOnly`, `blank`, `contentCaption`, `pictureCaption`.

`Background`: `{ "type": "solid", "color" } | { "type": "gradient", "stops": [{ "pos": 0..1, "color" }], "angle" } | { "type": "image", "src", "fit": "cover|stretch|tile" }`

`El` (every element):

```jsonc
{
  "id": "e3", "type": "text|shape|image|table|chart|line|group|diagram|media|math|zoom|ink|wordart",
  "x": 60, "y": 40, "w": 840, "h": 90, "rot": 0, "flipH": false, "flipV": false,
  "placeholder": "title|subtitle|body|footer|slideNumber|date|null",
  "name": "Title 1", "locked": false,
  "fill": { "type": "none" } | { "type": "solid", "color", "alpha": 1 } | { "type": "gradient", "stops", "angle" } | { "type": "image", "src" },
  "line": { "color", "width": 1, "dash": "solid|dash|dot|dashDot|longDash", "alpha": 1 } | null,
  "shadow": { "color", "blur", "dx", "dy", "alpha" } | null,
  "shape": "rect",            // shape/text: preset geometry name (OOXML prst): rect, roundRect, ellipse, triangle, rtTriangle, diamond,
                              // parallelogram, trapezoid, pentagon, hexagon, octagon, star5, star6, star8, rightArrow, leftArrow, upArrow,
                              // downArrow, leftRightArrow, chevron, homePlate, plus, heart, cloud, wedgeRectCallout, wedgeRoundRectCallout,
                              // wedgeEllipseCallout, can, cube, donut, noSmoking, blockArc, moon, sun, lightningBolt, smileyFace, frame, …
  "adj": { "adj": 16667 }?,   // preset adjust values when not the defaults
  "text": TextBody | null,    // text boxes, shapes and placeholders
  "src": "data:image/…", "crop": { "l", "t", "r", "b" }?,       // image (crop in fractions)
  "bright": 0.2?, "contrast": -0.2?, "opacity": 0.5?, "alt": "…"?,   // image (−1..1, 0..1; with "shape": cut to it); alt: any element
  "table": { "rows": [[Cell]], "colWidths": [..], "rowHeights": [..], "firstRow": true, "bandRows": true, "style": "medium2-accent1" },
  "chart": { "kind": "column|bar|line|area|pie|doughnut|scatter|radar", "title", "categories": [..], "series": [{ "name", "values": [..], "color"? }], "legend": "right|bottom|none", "stacked": false },
  "arrow": { "head": "none|arrow|triangle|stealth|oval|diamond", "tail": "…" },   // line
  "conn": { "start": { "id", "site" }?, "end": { "id", "site" }? }?,   // line: a connector, glued to connection sites of shapes
  "ink": { "box": [x0, y0, x1, y1], "strokes": [{ "tool": "pen|highlighter", "color", "width", "points": [{ "x", "y", "p"? }] }] },   // ink
  "art": { "text", "warp", "font", … },                         // wordart (src/ui/wordart.js normalizeArt)
  "children": [El],           // group (child coordinates are slide coordinates)
  "link": "https://…" | "#next|#prev|#first|#last|#end" | "#slide=<slide id>"?,   // the "#…" links jump inside the show
  "diagram": { "layout", "colors", "style", "nodes": [{ "text", "level": 0, "pic"?: "data:image/…" }] },   // diagram: `children` are its laid-out shapes; picture layouts draw `pic` as `image` children named "node:<index>"
  "media": { "kind": "video|audio", "mime", "autoplay": false, "loop": false, "poster"?: "data:image/…", "trimStart"?: s, "trimEnd"?: s, "duration"?: s, "captions"?: [{ "label", "lang", "vtt" }] },  // media: `src` = the clip's data URL
  "math": { "latex", "mathml", "size": 28, "color"? },                             // math: an equation
  "zoom": "<slide id>",                                                             // zoom: a picture of that slide, a jump in the show
  "anim": [{ "kind": "entrance|emphasis|exit|path", "effect": "appear|fade|fly|wipe|zoom|float|split|bounce|spin|pulse|grow|path", "dir": "l|r|u|d", "trigger": "click|with|after", "delay": 0, "duration": 0.5, "byParagraph": false, "byLevel"?: 1 (a deeper paragraph comes with the one before it), "paras"?: [first, last] (only these paragraphs), "path"?: "M0 0 L240 0" }]
}
```

`TextBody`: `{ "paragraphs": [Para], "vAlign": "top|middle|bottom", "insets": [l,t,r,b], "autofit": "none|shrink|resize", "wrap": true, "columns": 1, "vertical": false }`
`Para`: `{ "align": "left|center|right|justify", "level": 0, "bullet": { "type": "none|char|number", "char": "•", "scheme": "arabicPeriod|alphaLcParenR|…", "color"? } | null, "lineSpacing": 1.0, "spaceBefore": 0, "spaceAfter": 0, "indent": 0, "runs": [Run] }`
`Run`: `{ "text", "font", "size", "bold", "italic", "underline", "strike", "color", "highlight", "baseline": 0 (30 = superscript, -25 = subscript), "link", "caps" }` — a field (`"field": "slidenum|datetime"`) is allowed.
Table `Cell`: `{ "text": TextBody, "fill"?, "gridSpan": 1, "rowSpan": 1, "hMerge"?: bool, "vMerge"?: bool, "borders"? }`.

Placeholders inherit position and text formatting from the layout: on import, **resolve** inheritance (master → layout → slide) so every element in the
JSON carries its final position and every run its final font/size/colour (missing = the theme's minor/major font, 18 pt body / 44 pt title).

## Methods

| method | args | reply |
|---|---|---|
| `slide.new` | `{ lang, theme?, size?: "16:9"\|"4:3"\|"16:10"\|"a4" }` | `Pres` with one title slide |
| `slide.import` | `{ name, data }` | `Pres` (pptx, pptm, ppsx, ppsm, potx, potm, odp, otp, fodp, ppt, pps, pot) |
| `slide.export` | `{ pres, format, pictures? }` (`pictures`: element id → PNG data URL, what the legacy format cannot hold) | base64: `pptx`, `potx`, `ppsx`, `odp`, `otp`, `fodp`, `ppt`, `pps`, `pot`, `json` |
| `slide.themes` | `{ lang }` | `[{ id, name, colors, fonts, background }]` — at least 16 built-in themes (light and dark) |
| `slide.applyTheme` | `{ pres, theme }` | `Pres` recoloured: elements whose colours came from the theme (`scheme`) follow the new theme |
| `slide.effects` | `{}` | every transition, entrance, exit, emphasis and motion path with its groups and options, and `patterns` |
| `slide.themeFile` | `{ theme }` | base64 `.thmx` with that theme |
| `slide.readTheme` | `{ name, data }` | the `Theme` of a `.thmx` or of any presentation file |
| `slide.deck` | `{ pres, lang }` | `{ master, masters, layouts }` — the layouts as definitions and the first master with its placeholders (master view) |
| `slide.layouts` | `{ width, height, theme, lang }` | `{ layout: [El] }` — the placeholders each layout gets (positions, sizes, prompt text, fonts) |
| `slide.addSlide` | `{ pres, at, layout, lang }` | `Pres` with a new slide built from the layout |
| `slide.templates` | `{ lang }` | `[{ id, name, category, theme }]` — at least 16 starting decks (business plan, report, lecture, portfolio, pitch, timeline, …) |
| `slide.template` | `{ id, lang }` | `Pres` (each template 4–8 slides, with real sample content in Korean or English) |
| `slide.cutout` | `{ w, h, rgba, guess, marks }` (base64; `guess` and `marks` one byte per pixel) | base64: the mask, 255 = keep |
| `slide.outline` | `{ pres }` | `[{ slide, title, body: [string] }]` |
| `slide.fromOutline` | `{ text, lang, theme? }` | `Pres` (one slide per top-level line, indented lines become bullets: "outline → slides") |
| `slide.shapes` | `{}` | `[{ id, group, path }]` — every preset name the core supports with an SVG path for a 100 × 100 box (`path` uses `adj` defaults). The page draws shapes with these, so the screen equals the file |
| `slide.shapePath` | `{ shape, w, h, adj? }` | `{ path, textRect: [x,y,w,h] }` — the SVG path for that size |
| `slide.diagramLayouts` | `{}` | `{ layouts: [{ id, category }], colors: [..], styles: [..] }` — 106 layouts in 8 groups (list, process, cycle, hierarchy, relationship, matrix, pyramid, picture) |
| `slide.diagramSample` | `{ layout, lang }` | `Diagram` with sample items for that layout |
| `slide.layoutDiagram` | `{ diagram, x, y, w, h, theme, id? }` | `[El]` — the diagram's shapes laid out in the box (ids `"{id}-{n}"`); the page stores them as the element's `children` |
| `slide.diagramText` | `{ diagram }` | the items as text: one line each, a tab per level (the text pane) |
| `slide.diagramFromText` | `{ text }` | `[{ text, level }]` from that text |
| `slide.pack` | `{ files: [{ name, data }] }` | base64 ZIP of the files (slides exported as pictures) |

## pptx fidelity

Write real OOXML: `[Content_Types].xml`, `ppt/presentation.xml`, one slide master and the nine layouts with placeholders, a theme part, slides with
`p:sp` (preset geometry, solid/gradient/picture fill, line, text body with paragraphs and runs), `p:pic` (media in `ppt/media/`), `p:graphicFrame` with
`a:tbl` and with real `c:chart` parts (+ embedded data workbook is optional), `p:cxnSp` for lines with arrowheads, groups, notes slides, transitions
(`p:transition`), and click animations (`p:timing`, entrance/exit/emphasis presets). The file must open without a repair prompt in the common presentation
programs. On import read all of the above; unknown parts are skipped, never fatal. odp: the same subset through ODF draw/presentation.

## Implementation notes (read these: they refine the model above)

Everything above is implemented; these are the details and the additions the page must know.

**Colours and themes**
- `scheme` holds the slot plus optional OOXML transforms: `"accent1"`, `"tx1"`, `"bg1"`, `"accent1 lumMod 75000 lumOff 25000"` (also `tint`, `shade`, `alpha`).
  `tx1/bg1/tx2/bg2` follow `theme.dark` (dark: `tx1 = lt1`, `bg1 = dk1`). `color` is always the resolved `#rrggbb`. `scheme` exists on solid fills,
  gradient stops, lines, and on runs as `colorScheme`.
- 20 built-in themes (`slide.themes`): default, ocean, forest, sunset, berry, mono, coral, mint, lavender, paper, nordic, vivid, sakura (light) and
  midnight, charcoal, aurora, royal, tech, forestNight, ember (dark). Fonts: `major`/`minor` = "Malgun Gothic" (Hangul / East Asian),
  `majorLatin`/`minorLatin` = Latin faces. Some themes have a gradient `background`.
- `slide.applyTheme` takes a theme id or a theme object; it recolours everything with a `scheme`, swaps runs set in the old theme fonts, and recolours
  chart series whose colour equals an old accent.
- Imported files whose colours and fonts equal a built-in theme get that theme's `id`; otherwise `id` is `"imported"`.
- A slide master's background becomes `theme.background`; `slide.background` is `null` unless the slide (or its layout) has its own.

**Elements**
- `El.master: true` — decoration drawn by the master/layout of an imported file (repeated on slides; also `locked: true`). Keep it on screen, do not let it
  be selected by default; export writes it as an ordinary shape.
- `El.custom: { w, h, path }` — free-form geometry (SVG path in its own `w × h` box, scaled to the element) when `shape` is not a preset.
- `El.alt` — alternative text.
- `placeholder` also takes `"picture"` (pictureCaption layout).
- `arrow.head` is the arrowhead at the line's **end** point (x + w, y + h before flips); `arrow.tail` at its **start**. Head kinds: `none, triangle, arrow,
  stealth, oval, diamond`.
- Gradient `angle`: 0 = left → right, 90 = top → bottom (clockwise). `radial: true` for radial gradients.
- Lines are `type: "line"` elements with `shape: "line"`; a horizontal line has `h: 0`.

**Text**
- `Run.text` may contain `"\n"` = line break inside the paragraph. `Run.fontEa` = East Asian face when it differs from `font`; `Run.colorScheme` (see
  above); `Run.spacing` (pt); `Run.field`.
- `Para.marginLeft` (pt) is the paragraph's left margin; `indent` is the first-line offset (negative = hanging, as bullets use).
  Built-in body bullets: level n → `marginLeft = 18 + 36·n`, `indent = -18`.
- `Bullet` adds `font`, `size` (fraction of the text size, 1 = same) and `startAt` (numbered lists).
- `TextBody.fontScale` — the shrink factor a file carried with `autofit: "shrink"` (1 = none); multiply run sizes by it when drawing.

**Tables and charts**
- Covered cells must be present: a cell spanning 2 columns is followed by a cell with `hMerge: true`; rows spanned have `vMerge: true` cells.
- `Table` also has `firstCol`, `lastRow`, `lastCol`, `bandCols`. Styles (74, each written to pptx by its standard style GUID and read back by it): `none` (no style, no grid), `grid` (no style, table grid), `themed1-accent1…6`, `themed2-accent1…6`, and `light1…3`, `medium1…4`, `dark1` each with `-accent0` (plain) to `-accent6`; `dark2-accent0/1/3/5` (accent 1/2, 3/4, 5/6). `tablestyles.rs` holds them and how each part is painted.
  `slide.tableStyles` → `[{id, guid, name}]`; `slide.tableLook {table, theme}` → per cell `{fill, text, bold, borders}` (what odp and ppt write; the page's `src/slide/tablestyles.js` paints the same).
  The style draws light cells in any theme, so table text uses `dk1` / header `lt1` (templates do this).
- `Chart` adds `percent` (100 % stacked) and `dataLabels`; `Series.xValues` for scatter charts (then `categories` may be empty).

**Animations and transitions**
- `Anim.order` — position in the slide's sequence (all elements' animations play by order); `dir` = the side the element comes from (entrance) or goes to (exit).
- `Transition.dir` = the side the incoming slide enters from (`push` with `dir: "d"` comes up from the bottom).
- pptx writes every transition as itself (with a fade for older readers). `morph` is written as a real morph (with a fade for older readers) and comes back as `morph`.

**Other**
- `Slide.name` (optional), `Meta.keywords`.
- Sections are written to and read from pptx (`p14:sectionLst`) and odp (document properties).
- `.ppt` (binary) import: slides, slide size, text with paragraphs/levels/bullets/alignment/bold/italic/underline/size/colour/font, placeholders
  (title/subtitle/body), basic preset shapes with fill/line/rotation/flips/arrowheads, groups, pictures with crop (PNG, JPEG, BMP, TIFF, WMF, EMF, and PICT, `pict.rs`), speaker notes.
  Tables, charts and master decorations of foreign files are not read; our own files come back whole (see *Keeping everything*).
- `.ppt` covers the 97–2003 format; a file of the 1995 format is read too (`ppt95.rs`: text, colours, boxes, lines, pictures, notes; damaged records are passed over; outlines other than boxes and lines are read as boxes, their numbers were never published), older ones are refused.
- `.fodp` (flat ODF) and `.json` (the model itself) are accepted by `slide.import`; `pptm` is read like pptx and exported as pptx.
- `.ppt` (binary) export (`ppt_write.rs`): a compound file with its document, current-user and pictures streams: slides, the master's
  drawing, text with formatting, preset shapes, lines, groups, pictures, tables and diagrams as groups of shapes, notes, hidden slides, hyperlinks
  and the "#…" jumps as interactive actions, motion paths and the other animations, transitions. Opening a .ppt and saving keeps .ppt.

**Diagrams, media, equations, zooms, the master, comments (pptx and odp)**
- Diagrams (`diagram.rs` lays them out; `pptx/diagram.rs` writes them): pptx gets real diagram parts (data model, layout, quick style, colours,
  drawing) with layout ids `urn:myomnidocs:diagram/layout/<layout>`; on import the data model gives the items back and the drawing part gives
  the shapes (foreign layout ids map to the nearest layout, or the diagram becomes a group). odp writes a `draw:g` with the diagram kept in the
  document's extras (meta `MyOmniDocs.extras`, keyed by `xml:id`); other programs see the group.
- Media: pptx writes `p:pic` with a video / audio file link plus the embedded clip (`p14:media`) and a poster (a 1×1 picture when none);
  odp writes `draw:plugin` in a frame with the clip in the package. `autoplay`/`loop` survive both.
- Equations: pptx writes OMML inside `mc:AlternateContent` (fallback: the LaTeX as text); odp writes a formula object (MathML). Import turns
  both into `math` with LaTeX recovered from the formula.
- Zooms: pptx writes a shape that links to the slide (with its own extension marking it a zoom); odp keeps it in the extras.
- Links: `#next`… become `ppaction://hlinkshowjump?jump=…` / `ppaction://hlinksldjump` (pptx) and `presentation:action` / `#PageName` (odp).
- Master: pptx writes `Pres.master.elements` on the slide master and reads the first master's drawing back into it (`showMasterSp="0"` =
  `hideMaster`); odp uses the master page and `background-objects-visible`.
- Comments: pptx `p:cmLst` with `commentAuthors.xml`; odp `officeooo:annotation`. Set up show: pptx `presProps` `showPr`; odp
  `presentation:settings`. Guides: pptx `viewProps`; odp extras. Morph: pptx `p159:morph` (fade fallback); odp extras.

**Method replies beyond the table above**
- `slide.new`: `lang` defaults to `"ko"`, `theme` is an id or a theme object, `size` defaults to `"16:9"`.
- `slide.layouts`: `{ "title": [El], "titleContent": [El], … }` (all nine; `blank` is `[]`), element ids `"{layout}-{n}"`, prompt texts filled in
  (`width`/`height` default to 960 × 540).
- `slide.addSlide`: `at` defaults to the end, `layout` to `titleContent`; sections after the insertion point shift.
- `slide.templates`: `[{ id, name, category, categoryName, theme, slides, description }]` — 16 decks: businessPlan, quarterlyReport, lecture,
  portfolio, pitchDeck, projectTimeline, companyIntro, marketingPlan, eventInvitation, photoAlbum, research, training, productLaunch,
  weeklyMeeting, thesisDefense, yearInReview. Categories: business, report, education, personal, event. Photo frames in templates are gradient
  shapes saying "Insert a photo" (no bundled pictures).
- `slide.fromOutline`: lines starting with `#` are titles too; `- ` / `* ` mark bullets; deeper indentation = deeper levels; a first slide with at
  most one line under it becomes a title slide; a slide without bullets becomes a section slide.
- `slide.shapes`: 187 presets, each `{ id, group, path, fill, paths, textRect, adj }`: `group` ∈ basic, rects, arrows, stars, callouts, flowchart,
  math, action, lines; `path` = the outline to stroke, `fill` = the area to fill, `paths` = `[{ d, fill: "norm|none|lighten|lightenLess|darken|darkenLess",
  stroke }]` for shapes with shaded parts (cube, can, bevel, …), `adj` = the default adjust values. Paths use only absolute M, L, C, Z.
- `slide.shapePath`: `{ path, fill, paths, textRect }`; unknown shapes fall back to `rect`.

## Later additions to the model

Absent keys mean the default everywhere; `model.rs` is the reference.

- `Pres`: `layouts: [{ id, name, base, master, elements, background?, hideMaster }]` (only when they are not just the nine built-in ones),
  `masters: [Master]` (further masters; `Master` = `{ id, name, theme?, elements }`, its placeholders say where title, body, date, footer and
  number go and how their text looks), `customShows: [{ name, slides: [id] }]`, `notesMaster` / `handoutMaster`
  (`{ header, footer, date, dateText, number, landscape, per, background?, elements }`), `finished`.
- `show` adds `kind` ("", "speaker", "window", "kiosk"), `custom`, `from`, `to`, `noNarration`, `noAnimation`, `penColor`, `laserColor`, `mediaControls`, `presenter`.
- `meta` adds `comments`, `category`, `status`, `company`, `manager`, `custom: [{ name, kind: ""|"number"|"date"|"yes", value }]`.
- `Comment` adds `replies: [Comment]` and `resolved`.
- `Slide.notesBody` — the notes as a `TextBody` when they are more than plain text.
- `Transition` adds `option` (the variant; see `slide.effects`) and `sound: { name, src, loop, stop }`.
- `El` adds `invisible`, `decorative`, `linkTip`, `hover` (what pointing at it does), `clickSound`, `zoomBack` and `zoomEnd` (section zooms), `file`
  (type `object`: `src` is the file put on the slide) and `effects: { glow, soft, reflection, inner, bevel, turn, fillAlpha, recolor }`.
- Fills add `{ "type": "pattern", "pattern", "color", "back" }`; gradient stops have `alpha`.
- `Anim` adds `option`, `amount`, `color`, `repeat`, `until`, `rewind`, `reverse`, `accel`, `decel`, `after`, `afterColor`, `by` ("word", "letter"), `partDelay`,
  `build` (charts and diagrams), `onClick` (an element's id) and `bookmark`, `sound`.
- `media` adds `volume`, `fadeIn`, `fadeOut`, `across`, `hide`, `rewind`, `fullScreen`, `narration`, `bookmarks: [{ name, time }]`. A web video has
  its address (https) in `src`.
- `TextBody` adds `turn` ("90", "270", "stacked") and `columnGap`; `Para` adds `lineExact` and `tabs: [{ pos, align }]`; `Bullet` adds `src` (type `picture`);
  `Run` adds `underlineKind`, `underlineColor`, `doubleStrike`, `smallCaps`, `effect`. Date fields are `datetime` and `datetime1` … `datetime13`.

## Keeping everything

`.odp`, `.fodp` and `.ppt` say what the format can say natively, and carry the slides as they were beside it, each with a print of how it reads back from the format (`keep.rs`).
A slide another program changed no longer matches its print and is taken from the native content.
`.pptx` writes everything natively or, where the format has no word for it, in an extension of our own (`urn:myomnidocs:slide`).
