# MyOfficeWorks — Create presentations (`apps/speech`) — Architecture

This folder is the **Create presentations** (발표 자료 만들기) function of MyOfficeWorks 1.0.0: a
presentation editor (PPTX / ODP compatible) for Windows, macOS, Linux and the Web. Inside MyOfficeWorks
the page runs in the program's Tauri 2 shell (the `myspeechmaster` crate in `src-tauri/` is linked into
the top-level `src-tauri`); the folder still has its own Tauri shell for building and testing the
function alone (product name `MySpeechMaster`).

### Inside MyOfficeWorks (`js/suite/`)

* `suite.inSuite()` tells whether the page runs inside MyOfficeWorks; everything below is skipped otherwise.
* No start page: the start screen's action (`new`, `open`, `sample:<path>`) opens a new presentation, the
  open dialog or an example as an untitled copy straight away. The title row's **Home** (`#menubar-home`)
  and closing the last tab (`ui.showHome(true)` with no session) call `suite.goHome()`, which asks the
  usual save questions (`suite.onLeave`) and goes to the MyOfficeWorks start screen.
* No welcome window at start: only the MyOfficeWorks start screen shows one; Help › Welcome Window still
  opens this function's own.
* Theme and language are the common MyOfficeWorks values: the toolbar / status bar theme and language
  buttons write them (`suite.savePrefs`), and the window is painted with the common theme's colours
  (`paintSuitePalette`). There is no custom theme. Slide design themes (`DECK_THEMES`) are unaffected.
* Settings window (`editor/settingsDialog.js`): only this function's tabs — General (reopen documents,
  autosave and its interval, recovery interval, drop size warning, author, recent files), Editing, Slide
  Show, Pointer and ink, Presenter Remote, Buttons and Actions, AI, Proofing, Grammar & style,
  AutoCorrect, AutoCorrect list, Dictation, Read Aloud (TTS), Voice models, Database. The note at the top
  of General (`commonSettingsNote`) has **Open common settings** (`openCommonSettings` → start screen
  settings). Reset All Settings keeps the theme and the language.
* The panel show / hide buttons in the title row and the panels' fold buttons use the program's one
  panel picture (window outline, the panel's part shaded) in blue (styles in `suite.js`).

```
apps/speech/      (in MyOfficeWorksMultiOSV10)
  core/            Rust crate myspeech-core: .myspeech pack/unpack, PPTX import/export (native + wasm)
  src-tauri/       Tauri 2 app: windows (main, menu overlay, dialog windows, presenter, audience),
                   files, recovery, printing / PDF, fonts, DB storage (sqlx + tiberius), AI proxy
  src/             the page (plain ES modules, no bundler) — same files for desktop and web
    index.html     main window
    popup.html     menu overlay window (context menus / drop-downs past the window edge)
    show.html      slide show window (audience) — also used by the web build
    presenter.html presenter view window
    js/core        model, history, store, i18n, settings (DOM-free modules, testable in Node)
    js/render      slide renderer (DOM/SVG), shapes, charts, text, export to image
    js/editor      canvas, thumbnails, inspector, menus, toolbar, dialogs, views
    js/show        slide show engine (transitions, builds, Transform), presenter
    js/io          bundle format, file open/save, PPTX bridge, PDF/image/HTML/video export
    js/ai          AI providers (local AI server default, OpenAI-compatible, Claude) and AI features
    js/db          DB library (desktop: Rust; web: IndexedDB)
    js/suite       MyOfficeWorks link: home, function switcher, common theme / language / settings
    wasm/          myspeech_core.wasm (built from core/ by scripts/build-wasm.mjs)
  doc/             UsersGuide(.en).md, Tutorial(.en).md, images/
  scripts/         build, test, icons, docs pictures
  tests/           unit / static / e2e
```

## 1. Document model (JSON)

All coordinates are CSS px at 96 dpi on the slide (16:9 = 1280 × 720). Font sizes are pt.
1 px = 9525 EMU. Colors are `#RRGGBB`, `#RRGGBBAA` or a theme reference `theme:<name>`
(`bg`, `text`, `title`, `accent1`…`accent6`, `link`).
Older field names and ids (in documents and saved settings) are migrated on load by `src/js/core/legacyNames.js`.

```js
Doc = {
  format: 'myspeech', version: 1,
  id, title, author, created, modified,          // ISO strings for dates
  size: { w: 1280, h: 720, preset: '16:9' },      // '16:9' | '4:3' | '16:10' | 'a4' | 'custom'
  theme: Theme,
  masters: Master[],                              // slide masters with their layouts (Extension: master);
                                                  // older files: master: { background, elements } (migrated)
  sections: [{ id, name, start /* slide id */ }],
  slides: Slide[],
  media: { [mediaId]: { mime, name } },           // bytes travel outside the JSON (bundle)
  settings: { loop: false, kiosk: false, showNotesFont: 18, usePresenter: true }
}
Theme = { id, name, colors: { bg, text, title, accent1..accent6, link },
          fonts: { heading, body }, background: Fill }
Slide = {
  id, layout,             // 'title' | 'title-content' | 'two-content' | 'comparison' | 'section'
                          // | 'title-only' | 'blank' | 'picture-caption' | 'quote' | 'big-number'
  background: Fill|null,  // null = theme/master background
  hidden: false, hideMaster: false,
  elements: Element[],    // z-order = array order (first is at the back)
  notes: '',              // plain text, '\n' separates paragraphs
  transition: { effect: 'none', duration: 0.7, direction: 'left', advance: { onClick: true, after: null /* s */ } },
  animations: Animation[],
  comments: [{ id, author, text, time, x, y }]
}
```

### Elements

Common fields: `{ id, type, name, x, y, w, h, rot (deg), flipH, flipV, opacity (0..1), locked,
hidden, placeholder?, link?, shadow?, reflection? }`

* `placeholder`: `'title' | 'subtitle' | 'body' | 'body2' | 'caption' | 'picture' | 'number'` —
  shows a prompt text while empty.
* `link`: `{ kind: 'url', url } | { kind: 'slide', slide: slideId } | { kind: 'next'|'prev'|'first'|'last'|'end' }`
* `shadow`: `{ color, blur, dx, dy }`, `reflection`: `{ opacity, gap }`

| type | extra fields |
|---|---|
| `shape` | `shape` (OOXML preset name: `rect`, `roundRect`, `ellipse`, `triangle`, `rightArrow`, `star5`, …), `adj: number[]` (0..1 fractions, shape specific), `fill: Fill`, `line: Line`, `text: TextBody?` |
| `text` | a text box: `text: TextBody`, `fill`, `line` (usually none) |
| `line` | `x,y,w,h` box, `flipH/flipV` choose the diagonal, `line: Line`, `connector?: { from: {id, site}, to: {id, site}, kind: 'straight'|'elbow'|'curved' }` |
| `image` | `media`, `crop: {l,t,r,b}` (fractions), `filters: {brightness, contrast, saturate, grayscale, sepia, blur}`, `radius`, `line`, `mask?` (shape preset) |
| `table` | `cols: number[]` (widths px), `rows: [{ h, cells: [{ text: TextBody, fill, rowSpan, colSpan, merged }] }]`, `style: { header, banded, firstCol, borderColor, borderWidth }` |
| `chart` | `chart: { kind: 'column'|'bar'|'line'|'area'|'pie'|'doughnut'|'scatter'|'radar', categories: [], series: [{ name, values: [], color? }], title, legend: 'bottom'|'right'|'top'|'none', labels: false, stacked: false, gridlines: true }` |
| `media` | `media`, `kind: 'video'|'audio'`, `autoplay`, `loop`, `muted`, `start`, `end` |
| `freeform` | `path` (SVG path in a 0..1000 × 0..1000 box, scaled to w × h), `fill`, `line`, `closed` |
| `icon` | `icon` (name in js/render/iconLib.js), `color` |
| `group` | `children: Element[]` (absolute slide coordinates) |

```js
Fill = { type: 'none' } | { type: 'solid', color }
     | { type: 'gradient', kind: 'linear'|'radial', angle, stops: [{ pos /*0..1*/, color }] }
     | { type: 'image', media, mode: 'cover'|'stretch'|'tile' }
Line = { color, width /* px; 0 = none */, dash: 'solid'|'dash'|'dot'|'dashDot'|'longDash',
         head: 'none'|'arrow'|'triangle'|'stealth'|'oval'|'diamond', tail: (same) }
TextBody = { paragraphs: Paragraph[], vAlign: 'top'|'middle'|'bottom',
             inset: { l, t, r, b }, autofit: 'none'|'shrink'|'resize', wrap: true, columns: 1 }
Paragraph = { align: 'left'|'center'|'right'|'justify', level: 0..8,
              bullet: null | { type: 'char', char: '•' } | { type: 'num', style: '1.'|'1)'|'a.'|'A.'|'i.'|'I.', start: 1 },
              lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0 /* pt */, runs: Run[] }
Run = { text, b, i, u, s, font, size /* pt */, color, highlight, baseline: 0|'super'|'sub', link }
```

Empty or missing run properties inherit from the placeholder / theme defaults.

### Animations (builds) and transitions

```js
Animation = { id, target /* element id */, kind: 'entrance'|'emphasis'|'exit'|'path',
              effect, start: 'click'|'with'|'after', duration /* s */, delay /* s */,
              direction?, path? /* 'M0 0 L200 0' in slide px, relative */, repeat: 1,
              byParagraph: false, amount?, color? }
```

Effects (ids):
* entrance: `appear fade fly float zoom grow wipe split bounce spin dissolve blur drop pop rise typewriter`
* emphasis: `pulse spin grow teeter color transparency flash wave jiggle bold`
* exit: `disappear fade fly float zoom shrink wipe split spin dissolve blur drop`
* path: `line arc circle custom`
* transitions: `none fade fadeBlack push wipe split reveal cover uncover zoom dissolve cube flip
  doors gallery transform rotate swap blinds checker clock shape`
  (`transform` = the Transform transition: elements with the same `name`, or
  the same id in a duplicated slide, tween position, size, rotation, opacity and colour.)

### Extension: text

Equations, text effects / Art Text, paragraph layout, merge shapes, edit points, alt text.
Implemented in `src/js/render/{math,textfx,pathBool}.js` (DOM-free) and `src/js/editor/text*.js`,
`equationEditor.js`, `selectionPane.js`, `editPoints.js`, `rulerText.js`.

**New element type `equation`**

```js
{ type: 'equation', latex: '\\frac{a}{b}', fontSize: 28 /* pt */, color: 'theme:text',
  display: true /* true = display style (limits above/below), false = inline style */,
  align: 'center' /* 'left'|'center'|'right' inside the box */, omml?: '<m:oMathPara …>' }
```
Rendered as MathML (`latexToMathML(latex, { display })` in `render/math.js`). OOXML equations for PPTX:
`latexToOmml(latex)` (same module) returns `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath>…</m:oMath></m:oMathPara>`.
Exporters (`io/exporters.js` / `io/files.js` before handing the bundle to the core) attach
`el.omml = latexToOmml(el.latex)` to every equation element — `attachOmml(docCopy)` in the same
module does it for a whole document — so the pptx exporter only wraps it in
`mc:AlternateContent`/`a14:m` (fallback: a picture or `latexToText(latex)`). On import an `a14:m` equation
becomes an `equation` element whose `latex` comes from the OOXML equations (or the fallback text).

**Element effects** (any element type: shape, text, freeform, image, icon, chart …; units px / deg)

| field | value |
|---|---|
| `shadow` | `{ kind: 'outer'|'inner'|'perspective', color, blur, dx, dy, skew?, scale? }` (`kind` missing = outer; `color` `#RRGGBBAA`; perspective: `skew` deg (kx), `scale` vertical factor, negative = falls forward / below — OOXML outerShdw sx/sy/kx with algn) — OOXML outerShdw / innerShdw |
| `glow` | `{ color, size }` (radius px) — a:glow rad |
| `softEdge` | number (radius px, 0 = none) — a:softEdge rad |
| `reflection` | `{ opacity 0..1 (start alpha), gap px (distance), size 0..100 (% of the height shown) }` — a:reflection stA/dist/endPos |
| `format3d` | `{ bevel: { kind, w, h } \| null, bevelB: { kind, w, h } \| null, depth: { size, color } \| null, contour: { size, color } \| null, material, lighting, lightAngle }` — a:sp3d + a:lightRig. `kind` = OOXML bevel preset: `circle relaxedInset cross coolSlant angle softRound convex slope divot riblet hardEdge artDeco`; `material` = OOXML prstMaterial: `matte warmMatte plastic metal darkEdge softEdge flat wireframe powder translucentPowder clear softmetal`; `lighting` = OOXML lightRig rig: `threePt balanced soft harsh flood contrasting morning sunrise sunset chilly freezing flat twoPt glow brightRoom`; `lightAngle` deg |
| `rot3d` | `{ preset, x, y, z, persp }` — OOXML 3-D Rotation: `x` = X rotation (about the vertical axis, OOXML camera rot `lon`), `y` = Y rotation (about the horizontal axis, `lat`), `z` = Z rotation (`rev`), `persp` = perspective field of view in deg (0 = orthographic, OOXML `fov`); `preset` = OOXML camera preset name (`orthographicFront`, `isometricLeftDown`, `perspectiveRight`, `obliqueTopLeft` …, see `ROT3D_PRESETS` in render/textfx.js) |
| `alt` | `{ text, decorative: false }` — Alt Text (OOXML cNvPr `descr`, decorative = a16 decorative ext) |

**Freeform additions**: `fillRule: 'nonzero'|'evenodd'` (merged shapes and broken-apart paths use
`evenodd`), `text?: TextBody` (a merged shape keeps the first shape's text; rendered like a shape's text).
Path commands written by merge / edit points: absolute `M L C Z` only (0..1000 box).

**TextBody additions**

| field | value |
|---|---|
| `warp` | `{ kind, amount }` — Art Text Transform; `kind` = OOXML prstTxWarp name (`textPlain textArchUp textArchDown textCircle textButton textWave1 textWave2 textDoubleWave1 textInflate textDeflate textInflateTop textInflateBottom textDeflateTop textDeflateBottom textSlantUp textSlantDown textChevron textChevronInverted textTriangle textTriangleInverted textCanUp textCanDown textCurveUp textCurveDown textFadeRight textFadeLeft textFadeUp textFadeDown textCascadeUp textCascadeDown textRingInside textRingOutside textStop`), `amount` 0..1 (adj1 / 100000-scaled curvature, 0.5 = default) |
| `dir` | `'horz'|'vert'|'vert270'|'wordArtVert'|'eaVert'` — OOXML bodyPr `vert` (rotate 90°, rotate 270°, stacked, East Asian vertical) |
| `columns`, `colGap` | column count; spacing between columns px (default 20) — bodyPr numCol / spcCol |
| `inset` | `{ l, t, r, b }` px (existing) — bodyPr lIns/tIns/rIns/bIns |
| `defTab` | default tab interval px (default 96 = 1 in) |
| `reflection` | text reflection `{ opacity, gap, size }` (applies to every run's effectLst) |
| `rot3d`, `format3d` | as the element fields, for the text (bodyPr scene3d / sp3d) |

**Paragraph additions**: `marL` px (left indent of the text; absent = level-based default),
`indent` px (first line relative to `marL`; negative = hanging), `lineExact` pt (exact line spacing;
when set it wins over `lineHeight`), `tabs: [{ pos /* px from the text's left edge */, align: 'l'|'ctr'|'r'|'dec' }]`,
`bullet` may also be `{ type: 'pic', media }`, and every bullet may carry `size` (% of the text,
default 100) and `color`. Line spacing in the UI: single = `lineHeight` 1.2 (see §3 mapping),
1.5 lines = 1.8, double = 2.4, multiple m = 1.2·m.

**Run additions**: `u: true|'dbl'|'heavy'|'dotted'|'dash'|'wavy'` (true = single), `uColor`,
`s: true|'dbl'`, `smallCaps: true`, `caps: true` (all caps), `spacing` px (character spacing,
negative = condensed), `fill: Fill` (gradient / picture text fill; solid uses `color`),
`outline: { width px, color, dash? }`, `shadow: true | { kind, color, blur, dx, dy }`,
`glow: { color, size }`.

### Extension: tabs

Several documents open at once, one tab each. **No document (Doc / Slide / Element) fields** — nothing
to round-trip to PPTX or `.myspeech`; tabs are app state only.

* `core/sessions.js` — `sessions` (Emitter): `list: Session[]` (tab order), `active`. A `Session` is
  `{ id, no, origin: 'blank'|'file'|'built'|'library'|'recovery'|'copy', view: { zoom, fitMode, left, top } | null,
  state }`. Every own field of `store` (doc, media, history, slideId, selection, slideSelection, view,
  editingMaster, filePath, fileFormat, pptxSource, dbRef, dirty, recoveryId, readOnly, … — also fields other
  modules add later) belongs to the **active** document; an inactive session keeps them in `state`.
  `store.takeState()` / `store.putState(state)` / `Store.freshState()` swap them; `SHARED_KEYS` (store.js)
  lists the few store fields shared by all tabs (the event listeners `_h`).
  API: `forOpen()` (tab for a document about to be loaded: reuses an empty or untouched blank tab),
  `create()`, `activate(s)`, `close(s)` (no prompt), `move(s, i)`, `cycle(±1)`, `findByPath(p)`,
  `findByDb(id)`, `dirtyList()`, `titleOf(s)`, `isUntouched(s)`, `withActive(s, fn)`; `session.get(k)`,
  `session.patch(fields)` reach inactive tabs. Events: `tabs` (list / order / titles), `beforeSwitch(prev)`,
  `switch(s, prev)`, `closed(s)`; a switch re-emits the store events `doc`, `slide`, `selection`,
  `slideSelection`, `dirty` and `session`, so every view re-renders for the new document.
* `io/files.js` — `loadIntoTab(doc, opts)`, `closeTab(s)`, `closeTabs(list)`, `confirmCloseSession(s)`,
  `confirmCloseAll()` (one question for all changed documents when the window closes), `autosaveAll()`
  (recovery copy per changed tab), `saveOpenTabs()` / `restoreOpenTabs()`. `confirmClose()` now always
  answers true (nothing is replaced any more).
* `editor/docTabs.js` — the strip (`#doc-tabs-bar`), "+" menu, context menu, drag reordering, per-tab
  zoom / scroll restore. `db/library.js` — `openLibraryRow(row)`, `openLibraryById(id)`.
* Settings: `restoreTabs: true` (reopen last session's tabs), `openTabs: [{ title, path, db: dbRef|null,
  recoveryId, dirty, active }]` (written on every tab change).
* Desktop: `launch_files` → every file on the command line (one tab each); `launch_file` still returns the first.

### Extension: start

No document (Doc / Slide / Element) fields — nothing for PPTX to round-trip. App settings only
(`core/settings.js`, values checked by `core/startSettings.js`). This is the start page of the function
run alone; inside MyOfficeWorks it is never shown and its background, cards and welcome window are
replaced by the MyOfficeWorks start screen and its common settings:

* `startBgKind`: one of 24 scenes — `stage deck charts spotlight` (presentation scenes, `editor/startBg.js`)
  + `aurora waves particles constellation bubbles gridflow flowchart starfield rain snow fireflies ripples
  coderain hexagons orbits lava spiral confetti nodes ribbons` (`editor/startScenes.js`); default `stage`.
* `startBgMotion: 'animated'|'still'|'off'`, `startBgSpeed` 25..300 (%), `startBgTransparency` 0..90 (%),
  `startCardTransparency` 0..80 (%), `startBgShuffle` 0|30|60|300 (s, automatic scene change). The older
  `startAnim: false` still reads as `still`.
* `startLayout: { version: 2, cards: { <id>: { x, y, w, h } } }` — start screen cards in board px (snapped to 8,
  ids `hero start recent templates samples features background`), moved / resized only with the ✥ and corner
  markers (`editor/startBoard.js`); the window size never changes them. Older order-array values are replaced.
* Editor: `editor/rulerMouse.js` (pointer hairline on both rulers, `data-mouse` = slide px),
  `editor/inspectorExtra.js` (selection opens Task Pane › Format; slide properties with no selection;
  flip / lock / hidden for every object; a generic field editor for element types without their own section).

### Extension: media

Code: `src/js/media/` (model helpers `mediaModel.js` — defaults and `normalizeMediaDoc()` called at the end of
`normalizeDoc`). All times are **seconds**, volumes **0..1**, rotations **degrees**, every `*media`/`poster`/
`captions` value is a media id in `doc.media` (kept by `usedMedia()` → `mediaPackageIds()`).

`media` element (video / audio), all fields always present after normalisation:

| field | type / values | PPTX |
|---|---|---|
| `kind` | `'video' \| 'audio'` | |
| `media` | media id | `p14:media` |
| `start`, `end` | trim in s (`end: null` = to the end) | `p14:trim st/end` (ms) |
| `startMode` | `'sequence' \| 'auto' \| 'click'` (In Click Sequence / Automatically / When Clicked On) | `p:cMediaNode` timing |
| `autoplay` | bool, mirror of `startMode === 'auto'` (read-only legacy) | |
| `volume` | 0..1 (Low .25, Medium .5, High 1); `muted` bool = Mute | `p:cMediaNode vol` |
| `fadeIn`, `fadeOut` | s | `p14:fade in/out` |
| `fullScreen`, `hideWhenNotPlaying`, `loop`, `rewind` | bool | `fullScrn`, `showWhenStopped=0`, repeatCount indefinite, rewind |
| `acrossSlides` | bool (audio keeps playing on later slides), `hideIcon` bool (audio icon hidden in the show) | `numSld`, Hide During Show |
| `bookmarks` | `[{ id, time, name }]`, sorted by time | `p14:bmkLst/p14:bmk` |
| `poster` | media id (PNG/JPEG) or null; set automatically to the first frame on insert | blip of the `p:pic` |
| `captions` | media id of a WebVTT file (`text/vtt`) or null | (none in OOXML; keep as embedded file) |
| `mask` | shape preset or null (Video Shape); `radius` px; `line` (`Line`, Video Border) | `a:prstGeom`, `a:ln` |

"In Click Sequence" media also get an animation `{ kind: 'media', effect: 'play' | 'pause' | 'stop', target,
start: 'click'|'with'|'after', delay, duration: 0 }` (`syncMediaSequence()` keeps one `play` per such element).
The show engine hands `kind: 'media'` animations to `ShowMedia.action()`.

`camera` element (live camera / live video): `{ deviceId: '' (default camera), mirror: true, mask: 'ellipse'|null|preset,
radius, line, poster }` — live feed in edit / show, `poster` (or a placeholder picture) in thumbnails / export / print.
PPTX: export as a picture of `poster` with `descr="myspeech:camera"` (the live-camera XML of other programs is undocumented).

`model3d` element: `{ media, format: 'glb'|'gltf'|'obj'|'stl'|'fbx', orbit: { x, y, z } (deg, applied Y then X
then Z), zoom (1 = fit, 0.1..8), pan: { x, y } (fraction of the frame), view: VIEW_PRESETS id | 'custom',
color ('#rrggbb', obj/stl material), poster, animation: { play: true, loop: true, clip: 0 (index into the
model's glTF / FBX animations), speed: 1 } }` — clips play through a three.js AnimationMixer in the editor, the show and
exports. The common `rot` stays the frame's 2-D rotation (number).
`.gltf` files are stored with external buffers/images embedded as data: URIs. `poster` is a PNG snapshot
refreshed after every view change (thumbnails, export, print). PPTX: `am3d:model3d` (`p:graphicFrame` with
`a16:model3d`) — orbit = `am3d:rot`, zoom = camera, poster = fallback picture.

3D effects (`media/effects3d.js`, added to `ANIM_EFFECTS`): entrance `arrive3d`, emphasis `turntable3d`
`swing3d` `jumpTurn3d`, exit `leave3d` (`amount` = turn degrees). For model3d they animate the registered CSS
properties `--m3d-yaw --m3d-pitch --m3d-roll --m3d-lift --m3d-scale` that `media/live.js` feeds to WebGL.

Slide: `recording` (Record Slide Show) = `{ media (narration audio/webm) | null, video (camera webm) | null,
duration (s), steps: [s of each build click], ink: InkEvent[], camera: { x, y, w (fractions of the slide), shape:
'ellipse'|'rect' } }`; InkEvent = `{ t, kind: 'stroke', id, color, width, highlighter, pts: [{x,y,t}] }` |
`{ t, kind: 'laser', color, pts }` | `{ t, kind: 'erase', id }` | `{ t, kind: 'clear' }` (slide px, s from slide start).
With `settings.useRecordings` the show plays the narration (`settings.playNarrations`, presenter key **M**
toggles live via `show-cmd { cmd: 'narration', on? }`), the camera picture and ink and advances after `duration`
(unless `transition.advance.after` is set). PPTX: narration as a slide `p:audio` + timing `advTm`.

Document: `soundtrack = { mode: 'off'|'once'|'loop', items: [media ids], volume }` (soundtrack),
`settings.useRecordings` (default true), `settings.playNarrations` (default true).

Show engine coupling (`show/engine.js`, small hooks): `startMedia(layer)` → `ShowMedia.enter`, before the old
layer is removed `media.leave(prevLayer)`, `animate()` with `kind: 'media'` → `media.action(a)`, `destroy()`.
**Events emitted on the engine:** `'bookmark' { slide, target, bookmark, name, time }` when playback crosses a
bookmark (bookmark triggers: `trigger.kind === 'bookmark'`, `trigger.element` = target, `trigger.bookmark` = id),
and `'media' { slide, target, state: 'play'|'pause'|'end' }`. Rendering: `render.js` delegates `media` /
`camera` / `model3d` to `media/mediaRender.js`; live nodes carry `data-live` / `data-media-el` + `data-info` JSON.
Exports: `media/exportMedia.js` (movie, GIF via `gifWorker.js`, Images per build). Movie and GIF run the **real
ShowEngine** in a hidden `export.html` iframe on a virtual clock (`media/exportFrame.js`: performance.now, timers and
rAF replaced, every Web Animation paused and seeked, media elements virtual, WebAudio built-in sounds on one
OfflineAudioContext); each changed frame is the show DOM serialised to SVG foreignObject (canvases — WebGL
transitions, 3D views, ink — and video frames inlined). Video: WebCodecs, MP4 (H.264 + AAC) or WebM (VP9/VP8 + Opus),
variable frame rate, own muxers in `media/mux.js`; sound = offline mix of every played segment with its volume log.
Desktop: `src-tauri/src/media_perm.rs` allows camera / microphone (WebView2 PermissionRequested) for the app origin
only; `MYSPEECH_DATA_DIR` overrides the app data folder (tests).

### Extension: pictures

Picture adjustments, background removal, crop helpers, picture styles, Photo Album, Save as
Picture, Screenshot. Code: `src/js/pictures/` — `picfx.js` (DOM-free pixel pipeline),
`segment.js` (GrabCut + Boykov–Kolmogorov max-flow), `picOps.js` / `picWorker.js` (canvas jobs,
run in a module Web Worker), `picEngine.js` (keeps `picOut` up to date), `picRender.js` (the
picture HTML used by render.js for every mode), `picStyles.js`, `picModel.js`, `picUI.js`,
`picTools.js`, `picDialogs.js`, `picCommands.js`; Rust `src-tauri/src/screen.rs`.

**Image element fields** (all optional; `null` / missing = default)

| field | value |
|---|---|
| `pic` | `{ sharpen, brightness, contrast, saturation, temperature, recolor, transparentColor, transparency, artistic, alpha, bg }` — non-destructive settings, defaults omitted (see below). `null` = none |
| `pic.sharpen` | −100..100 (%; < 0 = Soften). OOXML `a14:imgEffect/a14:sharpenSoften amount` = value × 1000 |
| `pic.brightness`, `pic.contrast` | −100..100 (%) — OOXML picture corrections (`a14:brightnessContrast bright/contrast` × 1000; legacy `a:lum bright/contrast` × 1000) |
| `pic.saturation` | 0..400 (%, 100 = unchanged) — `a14:saturation sat` × 1000 |
| `pic.temperature` | 1500..11500 K (6500 = unchanged; lower = cooler / bluer, higher = warmer) — `a14:colorTemperature colorTemp` |
| `pic.recolor` | `null` \| `{ kind: 'grayscale' }` (`a:grayscl`) \| `{ kind: 'sepia' }` \| `{ kind: 'washout' }` (OOXML: `a:lum bright=70000 contrast=-70000`) \| `{ kind: 'bw', level: 25|50|75 }` (`a:biLevel thresh` = level × 1000) \| `{ kind: 'duotone', color: 'theme:accent1'|'#RRGGBB', tone: 'dark'|'light' }` or `{ kind: 'duotone', dark, light }` (`a:duotone` with the two colours; dark = color mixed 72 % to black → color, light = color → 85 % to white) |
| `pic.transparentColor` | `{ color: '#RRGGBB', tolerance: 0..100 }` — Set Transparent Color (`a:clrChange` clrFrom = color, clrTo alpha 0) |
| `pic.transparency` | 0..100 (%) — picture transparency (`a:alphaModFix amt` = (100 − value) × 1000) |
| `pic.artistic` | `{ effect, amount: 0..100 }` — Artistic Effects; `effect` ∈ `marker pencilGrayscale pencilSketch lineDrawing chalkSketch paintStrokes paintBrush glowDiffused blur lightScreen watercolorSponge filmGrain mosaicBubbles glass cement texturizer crisscrossEtching pastelsSmooth plasticWrap cutout photocopy glowEdges` (OOXML `a14:artistic<Name>` with its first parameter scaled from amount) |
| `pic.alpha` | `[{ x, y, tolerance: 0..100, contiguous: true }]` — Color Eraser seeds; x / y are fractions (0..1) of the whole uncropped picture; `contiguous: false` = every matching colour |
| `pic.bg` | `{ mask: mediaId, rect: { l, t, r, b }, keep: Stroke[], remove: Stroke[] }` — Remove Background. `mask` = grey PNG (≈ 320 px, white = keep, scaled to the picture with a soft edge); `rect` fractions outside which everything is background; strokes = `[x0, y0, x1, y1, …]` fractions (marks to keep / remove). OOXML `a14:imgEffect/a14:backgroundRemoval` (t/b/l/r × 1000 of rect, `a14:foregroundMark` / `a14:backgroundMark` from the strokes) |
| `picOut` | `{ media, key }` — derived bitmap: the whole uncropped picture with every `pic` setting applied (PNG when it has transparency, else JPEG), ≤ 2560 px (1600 px with an artistic effect). The renderer shows it while `key === picKey(e, theme.colors)`; otherwise the original with a CSS approximation until `picEngine.reconcile()` recomputes it. Exporters may write `picOut.media` as the blip when a setting has no OOXML form (e.g. Color Eraser); the original stays in `media` |
| `picStyle` | id of the last applied Picture Style (`PICTURE_STYLES` in picStyles.js; informational, the style's look lives in the fields below) |
| `crop` | `{ l, t, r, b }` fractions; may be **negative** (Fit = the whole picture inside the box with empty margins) — OOXML `a:srcRect` (× 100000, negative allowed) |
| `mask`, `maskAdj` | crop to shape: any shapes.js preset id plus `round2DiagRect` / `snip2DiagRect` (drawn by picRender.js); `maskAdj` = adj values (OOXML `a:prstGeom` + `a:avLst`) |
| `line.compound` | `'dbl'|'thickThin'|'thinThick'|'tri'` (missing = single) — OOXML `a:ln cmpd`; picture borders are centred on the frame edge as OOXML renderers draw them |
| `natW`, `natH` | natural pixel size of `media` (set on insert / change / compress) |

**Photo Album** (Edit Photo Album): `doc.settings.photoAlbum = { layout: 'fit'|'1'|'2'|'4'|'1t'|'2t'|'4t', frame: 'rect'|'rounded'|'simpleWhite'|'simpleBlack'|'compoundBlack'|'centerShadow'|'softEdge', captions, bw, theme, title, items: [{ kind: 'pic', media, name, w, h, rot, brightness, contrast } | { kind: 'text', text }] }`;
the generated slides carry `slide.album: true` (Update replaces exactly those, in place; other slides are kept).

Picture styles and Picture Effects use the element effect fields of *Extension: text*
(`shadow`, `glow`, `softEdge`, `reflection`, `format3d`, `rot3d`) plus `line`, `mask`, `radius`.
`usedMedia()` (io/document.js) keeps `picOut.media` and `pic.bg.mask`. Undo: the derived
bitmap is written into the current undo snapshot (it is not an edit of its own).

Tauri commands (screen.rs): `screen_list_windows` → `[{ id, title, w, h }]` (visible windows of
other programs; Windows only, empty elsewhere), `screen_capture_window { id, maxSide? }` and
`screen_capture_screen { hideMain }` → raw `u32 w | u32 h | RGBA`. Without them (web, macOS,
Linux) the page uses `getDisplayMedia`.

### Extension: proof

Spelling, language, translation, accessibility, Design Suggestions, speech. Code in `src/js/proof/`
(DOM-free: `spellEngine.js`, `proofCore.js`, `a11yCore.js`, `coachCore.js`, `designSuggest.js`,
`outlineImport.js`, `languages.js`; UI: `spell.js`, `reviewPane.js`, `spellPane.js`,
`lookupPane.js`, `designSuggestPane.js`, `accessibility.js`, `speech.js`, `coach.js`, `proofDialogs.js`,
`aiExtras.js`). Dictionary: `assets/dict/en_US.{aff,dic}` at the project root (served as `./assets/…`) (Hunspell, SCOWL / LibreOffice,
licence in `LICENSE-en_US.txt`).
Korean: `assets/dict/ko.{aff,dic}` (hunspell-dict-ko 0.7.94, GPL-3 for the built files — `LICENSE-ko.md`,
`LICENSE-ko.GPL-3`), checked by `spellKo.js` (affix stripping over jamo: ICONV/OCONV, AF aliases, two-fold suffixes,
COMPOUNDRULE), loaded the first time Korean text is checked. Offline English thesaurus: `assets/dict/th_en_US_v2.dat`
(LibreOffice MyThes, WordNet 2.1 licence in `LICENSE-th_en_US_v2-WordNet.txt`), `thesaurus.js`, loaded lazily.
Desktop speech: Dictation and the Coach use the shell's `speech_start` / `speech_stop` / `speech_check` and the
`speech-result` / `speech-error` / `speech-end` events (src-tauri/src/speech.rs, §4); Whisper clips go through
`speech_transcribe`. Event `coach-hud` (main → audience window): `{ hide } | { pace, paceText, fillersText, interim, icon }`
— the Coach's live feedback, drawn by `proof/coachHud.js` in show.html.

**Run fields** (Run, next to `b`, `i` …; both kept through editing — `RUN_KEYS` in render/text.js)

| field | value | PPTX |
|---|---|---|
| `lang` | BCP 47 tag of the proofing language, e.g. `'en-US'`, `'ko-KR'`, `'fr-FR'`; missing = by script (Hangul → `ko-KR`, else `doc.proofLang`) | `a:rPr/@lang` |
| `noProof` | `true` = do not check spelling / grammar (missing = check) | `a:rPr/@noProof="1"` |

**Document field**: `doc.proofLang` — default proofing language for text without `lang`
(`'en-US'` when missing; set by Review › Language › "Set as default" and "Change language of all
text"). PPTX: the `lang` of `p:txStyles` / default text style, or ignore.

**Slide fields**

| field | value | PPTX |
|---|---|---|
| `readingOrder` | `string[]` of top-level element ids in the order screen readers / Read Aloud read them; ids not in the list follow in z-order; missing or `[]` = z-order. Separate from the z-order (array order of `elements`), which it never changes. | In PPTX the reading order *is* the `p:spTree` order, so it cannot be stored separately: on export either ignore it or (optional) write the shapes in reading order only when the slide has no overlapping shapes; on import leave it unset |
| `designSuggestVariant` | id of the Design Suggestions variant last applied (`'cards'`, `'side-panel'`, `'media-left'` …) — informational, to mark the current card | ignore |

**Element fields**

| field | value | PPTX |
|---|---|---|
| `alt` | `{ text, decorative }` — the same field as *Extension: text* (Alt Text); the checker and the Alt Text / Reading Order panes read and write it | `p:cNvPr/@descr`, a16 `decorative` |
| `designSuggest` | `'decor'` = a shape added by a Design Suggestions variant (bands, frames, number circles; removed when another variant is applied) · `'item'` = a bullet paragraph Design Suggestions turned into its own shape (card / chevron; read back as bullets by the next variant); missing = ordinary element | ignore on export (they are ordinary shapes); not set on import |
| `captionsBurnedIn` | video only: `true` = the captions are part of the picture (the accessibility checker then does not ask for a `captions` track) | ignore |

Video captions themselves use *Extension: media*'s `captions` (media id of a WebVTT file);
Check Accessibility › "Insert captions" stores a `.vtt` (or `.srt`, converted) there.

**Settings** (not in the document): `settings.proof = { checkAsYouType, hideErrors, ignoreUpper,
ignoreDigits, checkNotes, docLang, customWords: [], designSuggestAuto, dictationEngine:
'browser'|'whisper', dictationLang, whisperUrl, whisperKey, whisperModel, readVoice, readRate,
readLang }` (`proofSettings.js`). Ignore All / Ignore Once are per session (not saved).

### Extension: collab

Comments, document properties, protection and the bookkeeping behind Version History /
co-authoring / Inspect Document (`src/js/db/`; defaults in `normalizeDoc`).

**Comments** — `slide.comments[]` (threads):

| field | value | PPTX (modern comments, `ppt/comments/modernComment_*.xml` + `ppt/authors.xml`) |
|---|---|---|
| `id` | `'c…'` | `p188:cm/@id` (a GUID is fine; keep a map) |
| `author` | display name | `p188:author/@name` (author list) |
| `text` | plain text, `\n` = new line; `@Name` stays in the text | `p188:txBody` (one `a:p` per line) |
| `time` | ISO date | `p188:cm/@created` |
| `x`, `y` | slide px of the marker (used when `target` is null) | `p188:pos` (EMU = px × 9525) |
| `target` | element id the comment is anchored to, or `null` (anchored to the point) | `ac:deMkLst` / `pc:sldMkLst` moniker of the shape (`ac:spMk id`) |
| `resolved` | boolean | `p188:cm/@status="resolved"` (absent = active) |
| `mentions` | `[name]` found as `@name` in `text` | `p188:txBody` mention runs (`ac:mention`) or plain text |
| `replies` | `[{ id, author, text, time, mentions }]` (oldest first) | `p188:replyLst/p188:reply` |

Legacy PPTX comments (`p:cmLst`) have no replies / resolved state: export them as separate
comments (replies after their parent) if only the legacy format is written.

**Document properties** — `doc.properties`:
`{ subject, manager, company, category, keywords, comments, status, lastModifiedBy, editMinutes, custom: [{ name, type: 'text'|'number'|'date'|'yesno', value }] }`
(`title` / `author` stay on `doc`). PPTX: `docProps/core.xml` — `dc:title`, `dc:subject`,
`dc:creator` (author), `cp:keywords`, `dc:description` (comments), `cp:category`,
`cp:contentStatus` (status), `cp:lastModifiedBy`, `dcterms:created` / `dcterms:modified`
(`doc.created` / `doc.modified`); `docProps/app.xml` — `Manager`, `Company`, `TotalTime`
(= `editMinutes`, whole minutes); `docProps/custom.xml` — one `property` per custom entry
(`vt:lpwstr` text, `vt:r8` number, `vt:filetime` date (value `YYYY-MM-DD`), `vt:bool` yesno).

**Protection** — `doc.protection = { final: false, readOnlyRecommended: false, modify: null | { salt, hash, iter } }`:
* `final` (Mark as Final) — PPTX: custom property `_MarkAsFinal` = `vt:bool true` in `docProps/custom.xml`.
* `readOnlyRecommended` (Always Open Read-Only) — PPTX: extended property `DocSecurity` with bit 2
  set in `docProps/app.xml` (write 2; read `DocSecurity & 2`).
* `modify` (Password to Modify) — salt / hash are base64, PBKDF2-SHA256 over the UTF-8 password,
  `iter` iterations, 32-byte hash. Not convertible to the PPTX `p:modifyVerifier` (SHA-512
  spin count over UTF-16); on PPTX export drop it (the Compatibility Checker says so), on import of
  a `p:modifyVerifier` set nothing (the page cannot verify it).
* The open password (Encrypt with Password) is never in the document: the page holds it in memory
  (`store.encryptPassword`) and writes the `.myspeech` encrypted (see below).

**Encrypted `.myspeech`** (`src/js/db/crypto.js`, WebCrypto; desktop and web both encrypt and decrypt
in the page — the Rust `doc_open` reports "not a presentation" for it and files.js falls back to
the page): `"MSPENC1\0"` | u32 LE header length | header JSON `{ v: 1, cipher: 'AES-256-GCM', kdf:
'PBKDF2-SHA256', iter (≥ 200 000, default 250 000), salt (base64, 16 B), iv (base64, 12 B) }` |
AES-256-GCM ciphertext (+ 16-byte tag) of the normal `.myspeech` zip, with magic + header as the
additional authenticated data.
Library decks of a document with an open password are stored the same way: `db_save` meta
`encrypted: true` = the body is the encrypted `.myspeech`, stored as is; `db_load` / `db_version_load`
return such data unchanged (it starts with `MSPENC1`, a bundle with `MSPB`) and the page decrypts it;
the list thumbnail is a small blurred JPEG (no readable content). Co-authors need the same password.

**Merge** (co-authoring): slides, elements, comments, replies and animations by id, field by field;
group `children` recursively as element lists; table `rows` cell by cell (each cell field by field)
while every side has the same rows × columns (otherwise the rows are one value).

**Inspect Document** reads / clears: comments; `doc.author` + `doc.properties` (comment authors
become "Author"); `slide.notes`; hidden slides; elements wholly outside the slide; elements with
`hidden: true`; custom data — `doc.customData` (object), `slide.tags`, `element.tags` (objects of
string values; PPTX `p:custDataLst` / `p:tags`); recordings — `slide.recording =
{ media, kind: 'audio'|'video', duration }`, `slide.audio` (narration media id), `slide.ink`
(kept slide-show ink strokes), elements with `recording: true`.

**Store fields** (per open document, not saved): `readOnly` (store.change refuses edits and emits
`readOnlyBlocked`; `store.change(..., { force: true })` bypasses it), `encryptPassword`,
`coBase` (JSON of the library revision this window last synced, the merge base).

**Settings**: `settings.collab = { autoSync: true, pollSec: 3, showMarkers: true, color? }`,
`settings.saveAlsoToDb = false`.

**File extension `.spch`**: the native document is saved as `*.spch` (Save / Save As default and
filters, Version History copies; formats.js `NATIVE_EXT`, `isNative` / `OPEN_RE` accept `.spch` and the
older `.myspeech`, which still opens and keeps its own path). The content is unchanged — the same zip
with `mimetype` `application/x-myspeech` and `doc.format: 'myspeech'` (internal names, DB tables,
crates, channels and env vars keep "myspeech"). Recovery / local version files are written as
`<id>.spch` (older `<id>.myspeech` still read; docs.rs `doc_file`). Installers: the
`MySpeechMaster.Presentation` association covers `spch` and `myspeech` (mime `application/x-spch`);
document icon `assets/document.svg` → `src-tauri/icons/document.{png,ico,icns}`
(`node scripts/render-doc-icon.mjs`), installed as resources `spch.ico` / `spch.icns` / `spch.png`;
Windows hooks.nsh sets `HKCU|HKLM\Software\Classes\MySpeechMaster.Presentation\DefaultIcon` =
`$INSTDIR\spch.ico` (removed on uninstall); deb / rpm install `/usr/share/mime/packages/
myspeechmaster-spch.xml` (`*.spch`, `*.myspeech`, icon `application-x-spch`) and
`/usr/share/icons/hicolor/256x256/mimetypes/application-x-spch.png`. macOS: the icns ships as a
resource, but Tauri's file association has no per-type icon, so the macOS file manager shows the app icon.

**Sample files (`/samples`, package samplesdir)**: the 40 samples are real files at the project root —
`samples/<id>.ko.spch`, `samples/<id>.en.spch` (packed by the wasm core like Save, with the `__thumb`),
`samples/thumbs/<id>.<ko|en>.png` (first slide, fitted in 336 × 224) and `samples/index.json`
(`{ format: 'myspeech-samples', version: 1, langs, categories: [{id, ko, en}], samples: [{ id, cat, ko, en,
descKo, descEn, size, width, height, slides: {ko, en}, files: {ko, en}, thumbs: {ko, en} }] }`).
`scripts/make-samples.mjs` (`npm run samples`) writes them from the generators `content/samples.js` +
`content/build.js` in a headless browser; the page never imports the generators — `content/sampleFiles.js`
fetches `./samples/…`, opens the bytes with the core and loads an untitled copy (new id, `origin: 'built'`,
no path) into a new tab. `server.js` serves `/samples` from the root, `build-web.mjs` copies it to
`dist-web/samples`, and `src-tauri/build.rs` links it as `frontend-extra/samples` (junction / symlink,
removed link-only) so the desktop build embeds it at `./samples`. Templates stay generated in code.

**Save = file (+ library)** (`db/savePolicy.js`): Save always writes the file (Save As without a
path). The same save also stores the deck in the library when `saveAlsoToDb` is on and a database is
configured (web: IndexedDB; desktop: SQLite, or a server with host + database) — a new row the first
time, then the bound row (`store.dbRef`) with the usual revision / conflict checks, encryption and
versions. With the setting off Save never writes the database, also not for a deck opened from the
library (it gets a file via Save As on its first save); the library copy is then marked older than the
file (`store.libStale`, status bar icon `#st-libstale` with a tooltip; a click runs Save to Library,
which clears it). Co-authoring follows the same rule (`savePolicy.coauthorEnabled`): presence heartbeats, polling,
merging and AutoSave run only while `saveAlsoToDb` is on and a database is configured — with the
setting off co-authoring is idle and nothing is written to the database automatically (Review ›
Co-authoring AutoSave / Sync Now are disabled with the reason as tooltip). The explicit "Save to
Library" and "Share" commands always work. A library failure after the file save only shows a warning
toast (`saveToLibrary({ afterFile: true })`). SQLite sessions begin with `BEGIN IMMEDIATE`, so a save
and a co-authoring heartbeat at the same moment wait for each other instead of failing as "database is
locked".

**Database / local versions** (Architecture §4/§5 additions): tables `myspeech_meta (name, value)`
(`schema` = 2), `myspeech_versions (deck, revision, author, saved, size, title, data)` (one row per
library save, newest 100 kept), `myspeech_presence (deck, session, name, color, slide, beat)`
(heartbeat every ~6 s from every open library tab of a window, active or not — `session` = window id + tab id; alive = younger than 30 s; `slide` = `slideId` or `slideId/elementId`),
column `myspeech_decks.editor` (who saved last). An older library (schema 1) is migrated on first
use (tables created, column added, current data copied in as a version). Commands: `db_head
{config,id}` → `{ revision, updated, editor, deleted }`, `db_versions {config,id}` →
`[{ revision, author, saved, size, title }]`, `db_version_load {config,id,revision}` → raw bundle,
`db_presence {config, beat: { deck, session, name, color, slide, leave }}` → the other sessions,
`db_users {config}` → `[{ name, color, seen }]`; `db_save` meta gains `author`. Local autosaved
versions (desktop): app data `versions/<doc id>/<ms>.myspeech` + `.json` (30 per document) —
`local_version_save` (raw bundle; headers `doc`, `title`, `author`, `reason`), `local_version_list
{doc}`, `local_version_load {doc,id}`, `local_version_delete {doc,id}`. Web: IndexedDB
`myspeechmaster-collab` (`versions`, `presence`, `users`) + BroadcastChannel `myspeech-collab`
(`{ type: 'saved'|'presence', deck, revision }`).

### Extension: pptx

File formats (core: `core/src/{open,cfb,offcrypto,odp,ppt,xlsx}.rs`, `core/src/pptx/{ext,chart}.rs`;
page: `src/js/io/formats.js`). New document fields (all optional):

| field | value | PPTX / ODP |
|---|---|---|
| `doc.customShows` | `[{ id, name, slides: [slideId] }]` (Custom Slide Shows, in order) | `p:custShowLst/p:custShow` (slides by relationship) / `presentation:show presentation:pages` |
| `doc.headerFooter` | `{ slideNumber, footer, date, header }` booleans (master Header & Footer flags) | slide master `p:hf` |
| element `placeholder` | also `'date'`, `'footer'`, `'number'` (slide number: the text is the number, exported as an `a:fld type="slidenum"`) | `p:ph type="dt"|"ftr"|"sldNum"` / `presentation:class` |
| group `diagram` | `{ kind: 'process'|'cycle'|'hierarchy'|'pyramid'|'matrix'|'venn'|'timeline'|'list', items: [text], layout: OOXML layout uniqueId }` — set on import of a diagram graphic frame (the drawing part's shapes are the group's children, editable as usual) | `dgm:relIds` + `ppt/diagrams/drawingN.xml` (dsp) |
| slide `comments[]` | collab threads; legacy export (`p:cmLst`, replies written after their parent); import reads legacy and modern (`p188`) comments with replies / `resolved` | |
| `_source` (transient) | `{ format: 'pptx'|'ppsx'|'potx'|'odp'|'ppt', encrypted, slideshow, template }` added by the core's `open`; `formats.takeSource()` removes it before the document is loaded (`.ppsx` starts the show, `.potx` opens untitled) | |

Fidelity: every element, slide and the document are also written as JSON into a private
`extLst` entry (`<p:ext uri="{6F7A1B52-3D9C-4E21-9A55-4D5953504545}"><msx:data
xmlns:msx="urn:myspeechmaster:ext:1">`), with `_mediaIds` (package path → original media id). Files
written by MySpeechMaster therefore come back exactly (every package's fields, ids, animations,
transition names…); other programs ignore the entry and drop it when they save, so their files use the
native mapping below. The stash replaces the natively read object (children / elements stay as read).

Native mapping of the other packages' fields (export and import): element `shadow.kind`
(outer / inner / perspective), `glow`, `softEdge`, `reflection.size`, `rot3d` (`a:scene3d` camera +
`a:rot`), `format3d` (`a:sp3d` bevels / extrusion / contour / material + light rig), `alt`
(`cNvPr descr`, `adec:decorative`); TextBody `dir` (`vert`), `warp` (`a:prstTxWarp`), `colGap`
(`spcCol`), text `rot3d` / `format3d`; Paragraph `marL`, `indent`, `lineExact` (`a:spcPts`), `tabs`
(`a:tabLst`), bullet `size` (`a:buSzPct`) / `color`; Run `lang`, `noProof`, `u` styles, `s: 'dbl'`,
`smallCaps` (`cap="small"`), `uColor` (`a:uFill`), `glow`, object `shadow`, gradient `fill`;
picture `pic` (`a14:imgProps` brightness/contrast, saturation, temperature, sharpen, artistic
effects; `a:grayscl`, `a:biLevel`, `a:duotone`, washout `a:lum`, transparency `a:alphaModFix`,
`a:clrChange`), `maskAdj`, `line.compound` (`cmpd`); media `start`/`end` (`p14:trim`), `fadeIn`/`fadeOut`
(`p14:fade`), `bookmarks` (`p14:bmkLst`); `equation` (`el.omml`, attached by `formats.forExport()`,
in `mc:AlternateContent` → `a14:m`, LaTeX text fallback; import converts OOXML equations to LaTeX);
`camera` / `model3d` / other types without a PPTX part: a picture of `poster` (else an empty
frame) with `descr="myspeech:<type>"`; collab `properties` / `protection.final` /
`readOnlyRecommended` → `docProps/core.xml`, `app.xml` (`Manager`, `Company`, `TotalTime`,
`DocSecurity`), `custom.xml` (`_MarkAsFinal` + custom properties).

Native mapping, show / media / collab (core `pptx/timing.rs`, `export.rs`): full `p:timing` — every
catalog build / emphasis effect has an OOXML presetID/class/subtype (table in timing.rs;
effects without a preset use the nearest OOXML behaviour), click / with / after, delay, duration,
repeat (count, `indefinite` + `p:endCondLst` for click / slide), `rewind` (`fill="remove"`),
`smoothStart`/`smoothEnd` (`accel`/`decel`), after-effects (dim `p:animClr`, hide), click triggers
(`interactiveSeq`), text builds (`bldP build="p" bldLvl`, `p:txEl/p:pRg` units, `p:iterate wd|lt`),
chart builds (`bldGraphic`/`a:bldChart`), motion paths (`pathEditMode` fixed / relative), media
calls (`presetClass="mediacall"` play / pause / stop), `p:video`/`p:audio` media nodes (volume,
mute, loop, hidden when stopped), autoplay media; media-bookmark triggers (`p:tgtEl/p14:bmkTgt bmkName`, the whole `p:timing` in an `mc:AlternateContent` whose Fallback omits those sequences — as the OOXML extension is written; the media `p:ext` uri is `{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}`); slide `recording.media` → a hidden audio shape
played at slide start + `advTm`. Zoom elements →
`mc:AlternateContent` `pslz:sldZm` / `psez:sectionZm` (cId = slide `p14:creationId`, sections by GUID)
with a picture + `hlinksldjump` fallback; `model3d` (glb) → `am3d:model3d` (rot from `orbit`, camera
distance from `zoom`, `poster` raster) with a picture fallback; Diagram Graphic groups of kind list /
process / cycle / hierarchy → native diagrams (data model + minimal layout / style / colour parts +
the group's shapes as the drawing part); modern comments (`modernComment_*.xml` + `authors.xml`,
replies, `status="resolved"`, position, shape anchors via `ac:deMkLst/ac:spMk` + the shape's `a16:creationId`, which every exported shape carries); the legacy `p:cmLst` copy is no longer written (programs that read modern comments showed it as a second set of comments) but is still imported. Diagram Graphic layout / style / colour parts are complete ECMA-376 definitions (`pptx/dgmdefs.rs`, uniqueIds default / process1 / cycle1 / hierarchy1 (hierarchy: hierChild / hierRoot algorithms with bent `conn` connectors, two levels with recursion); other programs re-lay them out when nodes are added, quickstyle simple1, colors accent1_2).
ODP: a password encrypts every stream (ODF 1.2 manifest encryption: deflate, AES-256-CBC,
PBKDF2-HMAC-SHA1 100 000 iterations over the SHA-256 start key, one salt per file so the key is derived once, an IV per stream, sha256-1k checksum); import decrypts (per-stream salts too).

### Extension: show

Animations, transitions, zoom objects, actions, custom shows, Set Up Show, dynamic backgrounds.
Catalogue (ids, categories, option values, path presets, step model): `src/js/show/catalog.js`.
Builds run in `show/effects.js` (`animFrames` / `playBuild`; the media package's 3D effects stay
there too), transitions in `show/transitions.js` (CSS) and `show/glTransitions.js` (WebGL).

```js
Animation = { id, target, kind: 'entrance'|'emphasis'|'exit'|'path'|'media',
  effect,                     // catalog id (fx.<id>), e.g. 'fly', 'checkerboard', 'confetti', 'fontColor', 'heart', 'custom'
  start: 'click'|'with'|'after', delay /* s */, duration /* s */,
  direction?,                 // effect option, value of the effect's option set (OPTION_SETS): 'left'|'right'|'up'|'down'|
                              //   'upLeft'… (side it comes from / goes to), 'horizontal'|'vertical', 'in'|'out', 'horizontalIn'…,
                              //   '1'|'2'|'3'|'4'|'8' (wheel spokes), 'objectCenter'|'slideCenter', 'cw'|'ccw', …
  repeat: number | 'click' | 'slide',   // n times, until next click, until end of slide
  rewind: false,              // return to the state before the effect when done
  smoothStart: 0, smoothEnd: 0, bounceEnd: 0,   // s (OOXML accel / decel / bounce end)
  after: null | { kind: 'dim', color } | { kind: 'hide' } | { kind: 'hideOnClick' },
  sound: null | { name: <built-in id, SOUNDS> } | { media: <audio media id> } | { name: 'stop' },
  textBy: 'all'|'word'|'letter', textDelay: 10 /* % of duration between words / letters */,
  textLevel: 0 /* as one object */ | 1..5 /* by Nth level paragraphs */ | -1 /* all paragraphs at once */,
  byParagraph: bool           // legacy, = textLevel 1 (normalizeDoc maps it)
  textAutoAfter: null | s,    // later paragraphs start automatically after s (else per click / after previous)
  withShape: true,            // animate the attached shape with the first paragraph
  reverseOrder: false,
  chartBy: 'one'|'series'|'category'|'seriesElement'|'categoryElement', chartBackground: true,
  trigger: null | { kind: 'click', element: <element id> } | { kind: 'bookmark', element: <media element id>, bookmark: <bookmark id> },
  amount?, color?,            // emphasis parameters (size %, angle °, transparency %, colour)
  // motion paths (kind 'path'): SVG path in slide px relative to its own start ('M0 0 …')
  path, pathLocked: false, pathStart: { x, y } /* start − element centre (unlocked) */, pathOrigin: { x, y } /* slide point (locked) */,
  alignToPath: false }
Transition += { effect: <TRANSITIONS id>, direction: <option value>, sound: null | { name } | { media } | { name: 'stop' }, loopSound: false }
```

* Units: an animation with `textLevel ≠ 0` (text) or `chartBy ≠ 'one'` (chart) runs as several
  units (`catalog.expandUnits`): paragraph groups / chart parts (`[data-s]` series, `[data-c]` category
  marks written by render/charts.js; unit 0 = chart background when `chartBackground`).
* Triggered animations are not in the click sequence; each click on the trigger object (or each
  time a media bookmark is crossed — event `bookmark` of the media package) runs the next step of
  that trigger's sequence.
* PPTX: `after.kind` ↔ `p:animClr`/`afterEffect`, `textLevel` ↔ `bldP build="p" (build="whole" = 0)`,
  `textBy` ↔ `p:iterate type="wd|lt"` + `tmPct = textDelay×1000`, `repeat` ↔ `repeatCount` / `indefinite`
  (click / slide: `indefinite` + `p:endCondLst`), `rewind` ↔ `fill="remove"`, `smoothStart`/`smoothEnd` ↔
  `accel`/`decel` (fractions of duration), `bounceEnd` ↔ `p14:bounceEnd`, `trigger` ↔ `p:stCondLst evt="onClick"`
  with `p:tgtEl` / `evt="onMediaBookmark"`, `chartBy` ↔ `bldGraphic` `bldSub` `a:bldChart bld="series|category|seriesEl|categoryEl"`,
  sound ↔ `p:stSnd`. Paths: PPTX stores motion paths relative to the slide size (`path="M 0 0 L 0.25 0.1 E"`);
  convert px ↔ fractions with the slide size; `pathLocked` ↔ `pathEditMode="fixed|relative"`.

Element type `zoom` (Summary / Section / Slide Zoom):

```js
{ type: 'zoom', target: { kind: 'slide'|'section', id }, returnToZoom: true, zoomTransition: true,
  duration: 1 /* s */, useBackground: false /* Zoom Background */, image: null | mediaId /* custom picture */,
  line: Line /* border */ }
```
PPTX: `p:graphicFrame` with `a:graphicData uri="http://schemas.microsoft.com/office/powerpoint/2016/slidezoom"`
(`pslz:sldZm` / `psez:sectionZm`, `p166` returnToParent, transitionDur) with a picture fallback.

Every element: `actions: { click: Action|null, hover: Action|null }` (Action Settings, Mouse Click /
Mouse Over) — the old `link` stays the click hyperlink when `actions.click` is missing.

```js
Action = { kind: 'none'|'next'|'prev'|'first'|'last'|'lastViewed'|'end'|'customShow'|'slide'|'url'|'file'|'program',
  slide?, url?, path? /* file / program */, show? /* custom show id */, returnAfter? /* show and return */,
  sound?: { name } | { media } | { name: 'stop' }, highlight: false }
```
PPTX: `a:hlinkClick` / `a:hlinkMouseOver` with `action="ppaction://hlinkshowjump?jump=nextslide|previousslide|firstslide|lastslide|lastslideviewed|endshow"`,
`ppaction://hlinksldjump` (slide), `ppaction://customshow?id=N&return=true`, `ppaction://program` (r:id = path),
URLs / files as external relationships, `a:snd`, `highlightClick="1"`. Action Buttons are `shape`
elements with the OOXML presets `actionButtonBackPrevious`, `actionButtonForwardNext`, `actionButtonBeginning`,
`actionButtonEnd`, `actionButtonHome`, `actionButtonInformation`, `actionButtonReturn`, `actionButtonMovie`,
`actionButtonDocument`, `actionButtonSound`, `actionButtonHelp`, `actionButtonBlank` (render/actionButtons.js).

Document:

```js
doc.customShows = [{ id, name, slides: [slideId] }]          // PPTX p:custShowLst
doc.settings += { showType: 'speaker'|'window'|'kiosk',      // p:showPr (browse / kiosk), kiosk kept = showType === 'kiosk'
  range: { kind: 'all'|'range'|'custom', from: 1, to: n, show: customShowId },   // p:sldRg / p:custShow
  noNarration: false, noAnimation: false, useTimings: true,  // showNarration, showAnimation, useTimings
  penColor?, laserColor?, highlighterColor?, kioskIdle: 300 /* s */ }
```

Fill type `dynamic` (Dynamic Backgrounds, slide / master / theme background):
`{ type: 'dynamic', style: 'gradientFlow'|'waves'|'waveLine'|'bokeh'|'aurora'|'particles'|'blobs'|'mountains'|
'starfield'|'prism'|'ripples'|'rainbow'|'glow'|'gridLines', colors: [c1, c2, c3], speed: 1 }` — animated in the show
(render/dynamicBg.js), a still frame elsewhere. PPTX: no equivalent — export a picture fill of the still
frame (`dynamicCss`) and keep the fill in `descr`/extension so it comes back.

Present Online (desktop, src-tauri/src/live.rs): commands `live_start { passcode, port }` → `{ url, remoteUrl, pin, ip, port, viewers }`,
`live_stop`, `live_info`, `live_deck` (raw JSON `{ doc, media: [{ id, mime, b64 }] }`), `live_event { kind: 'state'|'ink'|'end', json }`;
event `live-cmd` (remote → main). `show_open_path { path }` opens a file / program with the OS (Action Settings).
Pages: `live.html` (viewer), `remote.html` (phone remote), transport `show/liveLink.js` (HTTP long poll, or
BroadcastChannel `myspeech-live` in the web build).

Pointer & ink tools (`show/inkTools.js`): app setting `showInk` = `{ defaultTool: 'arrow'|'pen'|'highlighter'|'laser', penColor, penWidth, hlColor, hlWidth, hlOpacity (0..1), laserColor, laserSize, laserTrail, pointer: 'auto'|'visible'|'hidden', pointerShape: 'arrow'|'dot'|'crosshair'|'hand', keepInk: 'ask'|'keep'|'discard' }` (Settings › Slide Show; changes made in a show are written back). The deck's Set Up Show colours (`doc.settings.penColor` / `laserColor` / `highlighterColor`) are stored only when they differ from these and then win; the deck's `pointer` (designfile) wins when not 'auto'. Show strokes: `{ kind: 'pen'|'highlighter', color, width, alpha, pts: [{x, y, p, t}] }`; highlighter = chisel-tip fill (`chiselPath`, also used by render/ink.js for `ink` highlighter strokes) on a canvas with `mix-blend-mode: multiply`. Commands to a show: `penColor`, `hlColor`, `inkOption {key, value}`, `stroke {stroke}`, `eraseAt {p, prev}`, `arrow`. `doc.settings.hideInk` (Review › Hide Ink) hides every `ink` element; Review › Delete All Ink (this slide / all slides) = `show/inkDoc.js removeInk` (one undoable change).

### Extension: cliplib

Image library in the lower part of the left panel. **No new Doc / Slide / Element fields** — pictures go
into the document as ordinary elements, so PPTX round-trips them with the existing code:

* click / drag & drop → an `image` element whose `media` is `image/svg+xml` (the picture's SVG bytes,
  name `<item id>.svg`), `crop` (backgrounds inserted as pictures are cropped to cover), `natW`/`natH`,
  `alt: { text: <item name>, decorative: true for backgrounds, frames and dividers }`;
* "Insert as Editable Shape" (one-colour icons) → a `freeform` element: `path` (absolute `M L A Z`,
  0..1000 box), `closed: true`, `fillRule: 'evenodd'`, `fill: { type: 'solid', color: 'theme:accent1' }`, `line.width: 0`;
* "Set as Slide Background" → `slide.background = { type: 'image', media, mode: 'cover' }`
  (frames: `mode: 'stretch'`; `doc.master.background` while editing the master).

Modules: `imglib/kit.js` (SVG drawing helpers), `emoticons.js`, `clipartA.js`, `clipartB.js`, `decor.js`
(the artwork, all generated in code), `catalog.js` (DOM-free: categories, items, search, `columnsFor`,
`layoutRow`), `dock.js` (UI, insertion); `editor/panelStack.js` (generic stack of panel sections).
App settings only: `leftStack: { weights: { nav, imglib }, folded: { nav, imglib } }`,
`imgLib: { cat, favs: [itemId], recent: [itemId] }`. Drag MIME: `application/x-msm-cliplib` (item id).
Grid rule: every category holds a multiple of 24 pictures and the grid uses 3, 4, 6 or 8 columns, so rows
are always full; a filtered list's partial last row is stretched (`layoutRow`).

### Extension: print

The print window (File › Print…, Ctrl+P; File › Export › PDF… opens it with Save as PDF first). Modules:
`io/printSetup.js` (DOM-free: settings, defaults, paper sizes, margins, scale, range parser, n-up / handout
grids, date formats, which slides), `io/printPages.js` (sheets as inline-styled DOM: preview, print view and
web PDF draw the same sheets), `io/printPdf.js` (web Save as PDF: one JPEG picture per sheet, MediaBox =
paper), `io/printing.js` (the window). Desktop printing: `src-tauri/src/printing.rs`.

**One new document field** — `doc.print`: the settings the deck was last printed / saved as PDF with,
or `null` (default, `normalizeDoc`). Written on a successful Print / Save as PDF (undoable step "Print
Settings"). The job's range (`range`, `rangeText`, `show`) and this computer's `printer` / `duplex` are
never stored in the document. All lengths in **mm**.

| field | values (default) | PPTX (`ppt/presProps.xml` `p:prnPr`, where one exists) |
|---|---|---|
| `what` | `'slides'`\|`'notes'`\|`'handouts'`\|`'outline'` (`'slides'`) | `@prnWhat`: `slides`, `notes`, `outline`, `handouts1`…`handouts9` (with `perPage`) |
| `perPage` | 1, 2, 3, 4, 6, 9 (6) — handout slides per page | part of `@prnWhat` |
| `handoutOrder` | `'horizontal'`\|`'vertical'` | – (PPTX: Handout Master order) |
| `placement` | `'center'`\|`'top'` — slide in its handout cell | – |
| `notesFont` | pt, 6–48 (12) | – |
| `outlineLevel` | `'all'`\|`'titles'` | – |
| `nup`, `nupOrder` | pages per sheet 1, 2, 4, 6, 9, 16 (1); `'horizontal'`\|`'vertical'` | – |
| `color` | `'color'`\|`'gray'`\|`'bw'` | `@clrMode`: `clr`, `gray`, `bw` |
| `hidden` | print hidden slides (false) | `@hiddenSlides` |
| `frame` | frame slides (false) | `@frameSlides` |
| `scaleMode`, `scale` | `'fit'`\|`'percent'` (`'fit'`); 10–400 % of the actual size (100) | `@scaleToFitPaper` = `scaleMode === 'fit'` |
| `highQuality`, `comments`, `ink`, `background`, `reverse`, `collate`, `copies` | booleans (true, false, true, true, false, true); copies 1–999 | – |
| `paper` | `a3 a4 a5 b4 b5 jisB4 jisB5 letter legal tabloid executive slide custom` (`a4`) | – |
| `customW`, `customH`, `unit` | mm (210, 297); `'mm'`\|`'in'` (display unit only) | – |
| `orient` | `'portrait'`\|`'landscape'` (the slides' own) | – |
| `margin`, `mTop`, `mBottom`, `mLeft`, `mRight`, `center` | `'normal'` (12.7) \| `'narrow'` (6.35) \| `'wide'` (25.4) \| `'none'` \| `'custom'`; mm; centre on page (true) | – |
| `hfDate`, `dateMode`, `dateFormat`, `dateFixed` | true; `'auto'`\|`'fixed'`; `short long iso ymd mdy dmy datetime`; text | – (handout master `p:hf`) |
| `pageNum`, `pageNumPos` | true; `br bc bl tr tc tl` | – |
| `header`, `footer`, `watermark` | text; fields `{title} {page} {pages} {date}` | – |
| `hfScope` | `'handouts'` (notes, handouts, outline) \| `'all'` (also full page slides) | – |

App settings only: `printDefaults` (Save as Default: the same object plus `printer`, `duplex`) and
localStorage `msm.printGroups` (folded groups). Opening: defaults ← `printDefaults` ← `doc.print`.
Test hook: `window.__msmPrintTest = { onPrint(job, sheet), onPdf(bytes), pdfPath }` (no printer, no Save
dialog). Print view: `.print-sheet` of `.pp-page` sheets with `@page { size: <sheet mm>; margin: 0 }`; the
dialog window's own overlay is hidden for print (it used to print as an extra first page).
Long speaker notes continue on following notes pages (class `pp-notes-cont`, no slide picture; text cut by
`splitToFit` with an off-screen measure). Documents (user's guide, tutorial: `io/docPrint.js` →
`openPrint({ source: docSource(title, html, base) })`, `io/printDoc.js`) use the same window with the
document options (range of pages, paper, orientation, margins, scale %, pages per sheet, colour, header /
footer, page numbers, watermark): the HTML is laid out off screen at the paper's text width with pictures
made eager and decoded first, `flowBreaks` breaks between blocks (never after a heading), and each page shows
its slice. Settings: app setting `printDocSetup` (last used / Save as Default).

### Extension: dnd

Drag & drop from outside (OS file manager, browsers, other programs), picture formats, attached files.
Code: `src/js/dnd/` (`detect.js` type detection / CSV / XLSX / web payloads — DOM-free, `decoders.js` TGA / PCX /
PNM / DDS / PSD / RAW preview, `imageImport.js` any picture → displayable, `attachment.js` file objects,
`pdfPages.js` pdf.js, `importFix.js` pictures of opened files, `dnd.js` drop targets / menu / commit),
vendored decoders in `src/vendor/dnd/` (pdf.js 6.4 Apache-2.0, libheif-js 1.23 LGPL-3.0, jSquash JPEG XL
Apache-2.0, UTIF2 MIT, pako MIT, rtf.js 3.0.9 EMFJS / WMFJS MIT — EMF / WMF in the web build and on desktops
without GDI; EMFJS patched for EMR_POLYBEZIER16, see `rtfjs/NOTICE.txt`), Rust `src-tauri/src/dnd.rs`,
core `core/src/pptx/ole.rs`.

New element type **`attachment`** (an OOXML embedded object displayed as an icon):

```js
{ type: 'attachment', x, y, w: 240, h: 200,      // common fields as every element
  media: mediaId,            // the file's own bytes (any mime; doc.media[id] = { mime, name })
  preview: mediaId,          // PNG 480 × 400 "card": preview (or type icon) + file name + size — what is drawn
  fileName: 'report.pdf', fileSize: 187049 /* bytes */, fileMime: 'application/pdf',
  display: 'preview' | 'icon',   // the card shows a preview of the content / only the coloured type icon
  linkPath: null | 'C:\\…\\report.pdf' }   // original path when known (desktop), informational
```

Rendering: `render.js` draws the `preview` picture stretched to the box (object-fit: contain); every output
(editor, show, thumbnails, export, print) shows the card. PPTX (implemented, `core/src/pptx/ole.rs`):
`p:graphicFrame` › `a:graphicData uri=".../presentationml/2006/ole"` › `p:oleObj progId="Package"
showAsIcon="1" r:id` (relationship `oleObject` → `ppt/embeddings/oleObjectN.bin`, content type
`application/vnd.openxmlformats-officedocument.oleObject`) with `p:embed` and a `p:pic` of the `preview` PNG.
The `.bin` is a compound file (root CLSID {0003000C-0000-0000-C000-000000000046}) with `\x01Ole10Native`
(OLE1 Package: ANSI label / path / temp path, the bytes, then the Unicode copies), `\x01CompObj`, `\x03ObjInfo`;
Other programs show it as an embedded "Package" object. `_mediaIds` maps
`ppt/embeddings/oleObjectN.bin` → the attachment's media id. Import: every `p:oleObj` becomes an
`attachment` (Package → the packaged file and its name; other embeddings, e.g. DOCX / XLSX documents → the part
itself), preview = the object's picture.

Picture elements (`type: 'image'`) gain **`original: mediaId | null`** (default `null`): when a picture had to be
converted to be drawn (EMF, WMF, TIFF, HEIC/HEIF, AVIF without engine support, JPEG XL, TGA, PSD, DDS, PCX,
PNM, camera RAW → embedded JPEG, CUR), `media` is the display copy (PNG, or JPEG for photos without
transparency) and `original` the file's bytes (mime `image/x-emf`, `image/x-wmf`, `image/tiff`, `image/heic`,
`image/jxl`, `image/x-tga`, `image/vnd.adobe.photoshop`, `image/vnd-ms.dds`, `image/x-pcx`,
`image/x-portable-anymap`, `image/x-raw`, `image/x-icon`). PPTX export should write `original` when the PPTX
format carries it (EMF, WMF, TIFF — the usual EMF/WMF round-trip) and `media` otherwise (implemented in
`pic()`; such a file then carries only the original — on open the page relinks `media` to it and converts it
again, `importFix.js`). Pictures inside
an opened PPTX / ODP / PPT that the webview cannot draw are converted the same way on open (`importFix.js`:
`media` → new display copy, `original` → the file's media id).
SVG pictures keep the SVG in `media` and get a PNG copy under the media id **`<media>#png`** (the PPTX
`asvg:svgBlip` convention of §3); `usedMedia()` keeps `preview`, `original` and `<id>#png`.

Video / audio dropped with "Insert and Link to File" carry **`linkPath`** (the original path; the bytes are
embedded too, so the document stays complete). PPTX (implemented): `a:videoFile` / `a:audioFile r:link` is an
external relationship to `file:///…` (the original path), `p14:media r:embed` keeps the embedded copy.

Settings: `dndMaxMB` (default 200) — dropped files above it ask first (Settings › General).
Desktop commands: `dnd_fetch { url }` → raw bytes (web pictures dragged from a browser, no CORS);
`dnd_open_temp` raw bytes + header `name` → temp copy opened with the OS program;
`dnd_metafile` raw EMF/WMF + header `kind` → `u32 pw | u32 ph | u32 w | u32 h | RGBA` (GDI, transparent
background from a white + black render; `w × h` = size at 96 dpi, `pw × ph` = rendered pixels, up to 2×).
Command: `insertObject` (Insert › Object (Attach File)…).

### Extension: extras

Diagram Graphic conversions, DOCX handouts, Package Presentation, online video, hyperlinks. Code: `src/js/extras/`
(`extrasModel.js` DOM-free model helpers, called by `normalizeDoc` / `makeElement` / render; `diagram.js` +
`diagramUi.js`; `handoutsDocx.js` + `packageModel.js` + `extrasExport.js`; `onlineVideo.js` +
`onlineVideoRender.js`; `links.js`), Rust `src-tauri/src/extras.rs`, core `pptx/{export,import}.rs`.

**Diagram Graphic group** (`type: 'group'`), `diagram` = `{ kind, variant, items: [text], levels: [int], layout }`:

| field | value | PPTX |
|---|---|---|
| `kind` | `'list'\|'process'\|'cycle'\|'hierarchy'\|'pyramid'\|'matrix'\|'venn'\|'timeline'` (unchanged) | native diagram for list / process / cycle / hierarchy |
| `variant` | gallery layout id: `verticalBullet blockList horizontalBullet basicProcess chevron stepDown basicCycle orgChart horizontalHierarchy basicPyramid basicMatrix basicVenn basicTimeline` | (the app's own drawing) |
| `items` / `levels` | node texts in document order and their depth (0 = top; consecutive, no jumps) | `dgm:pt` + `dgm:cxn` tree: an item's parent is the nearest earlier item with a smaller level; import computes `levels` from the cxn tree |
| `layout` | OOXML layout uniqueId (`urn:microsoft.com/office/officeart/2005/8/layout/<id>`) | `r:lo` |

Children of a converted Diagram Graphic: item shapes carry `saItem` (index into `items`); bullet boxes of the list
layouts carry `saChildren` (the item they belong to). `diagramNodes()` reads the current (edited) texts back,
`formats.forExport()` calls `syncDiagramItems()` so the OOXML diagram data model matches what was typed. Hierarchy
layouts make every level a tree level (elbow connectors); other layouts draw the top level as shapes and put the
deeper levels in them as bullets. Convert to Text → a `text` element with bullets per level; Convert to Shapes →
the children (new ids, `saItem` / `saChildren` / `diagram` removed) spliced into the slide.

**`onlineVideo` element** (all fields after normalisation): `url` (watch page), `embed` (player address without
options), `provider: 'youtube'|'vimeo'|'dailymotion'|'other'`, `videoId`, `title`, `poster` (media id of the
thumbnail, or a drawn placeholder when it cannot be fetched), `start` / `end` (s; `end: null` = to the end),
`startMode: 'click'|'auto'`, `loop`, `muted`, `controls` (bool), `embedHtml` (the `<iframe>` code if pasted).
Editor / thumbnails / export / print show the poster; the show swaps in an `<iframe>` (`embedSrc()` adds
start / end / autoplay / loop / mute); offline (`navigator.onLine === false`) → poster + notice.
PPTX: `p:pic` with `a:videoFile r:link` → external `…/relationships/video` relationship to `embed`,
`p14:media r:link` + `p14:trim` (ms), poster as the blip, `cNvPr title`; import: a `videoFile` whose link
relationship is an external http(s) address becomes an `onlineVideo` (provider / id from the address).

**Links** (`el.link`, run `link`, Action Settings): kinds `url` (web and `mailto:a@b?subject=…`), `file`
(`path`; presentation files open in a new tab), `slide`, `first`, `last`, `next`, `prev`, `customShow`
(`show`, `returnAfter`), `end`, `lastViewed`; every kind takes an optional `tip` (ScreenTip). Run links stay
plain URL strings when they are web links without a tip (as before); otherwise objects. Rendered run links use
`theme.colors.link` + underline, `title` = tip, `data-href` / `data-link` (JSON); the show recolours followed
links with `theme.colors.folLink` (optional; derived from `link` when missing, `resolveColor('theme:folLink')`).
PPTX: `a:hlinkClick tooltip`, file links as external hyperlink relationships (`file:///…` for absolute paths,
import turns scheme-less / `file:` targets back into `kind: 'file'`), custom shows as
`ppaction://customshow?id=<index>&return=true`; theme `folHlink` ⇄ `colors.folLink`.

Desktop commands: `extras_font_files { families }` → `[{ family, style, path, fileName, size, permission:
'installable'|'editable'|'previewAndPrint'|'restricted'|'unknown', embeddable }]` (fontdb + OS/2 fsType via
ttf-parser); `extras_copy_file { from, to }` (creates the folder). Online-video thumbnails / oEmbed use the page's
`fetch`, then `dnd_fetch` on the desktop when CORS blocks.

### Extension: draw

The Draw tab and ink: `src/js/draw/` (`inkGeom.js` and `recognize.js` are
DOM-free), the renderer `src/js/render/ink.js`, the core `core/src/pptx/ink.rs`.

**New element type `ink`** (one ink object = a group of strokes drawn together)

```js
{ type: 'ink', x, y, w, h, rot, flipH, flipV, opacity,      // the box = the points ± half the drawn widths
  view: { w, h },               // the coordinate box of pts (the element size when drawn); scaled to w × h
  strokes: [{
    tool: 'pen' | 'pencil' | 'highlighter',
    color: '#RRGGBB' | 'theme:<name>',
    width: 3,                   // px in `view` units, the width at pressure 0.5 (scaled by √(sx·sy))
    opacity: 1,                 // highlighter 0.5 (drawn with mix-blend-mode multiply, square caps)
    effect: 'none' | 'rainbow' | 'galaxy' | 'gold' | 'silver' | 'bronze' | 'rosegold' | 'lava' | 'ocean' | 'pearl',
    pts: [[x, y, p, t], …]      // view px; p = pressure 0..1 (0.5 = mouse / none); t = ms since the first point of the element
  }] }
```

* Drawn width at a point = `width × (0.35 + 1.3·p)` (pens and pencil; highlighters ignore pressure). Strokes whose
  pressure varies are filled outlines, others round-capped centre lines; pencil = turbulence grain mask.
* Times are kept across the strokes of one object (pauses capped at 600 ms) — Ink Replay and the builds use them.
* Animations: entrance effect `replay` and exit effect `rewind` (catalog `basic`; PPTX: wipe, the stash keeps
  them); `lineDraw` on ink also redraws along the strokes (even speed). `render/ink.js replayInk()`.
* Slide-show ink kept at the end of a show becomes `ink` elements (one per stroke); show points now carry
  `{ x, y, p, t }` (`engine.inkPt`).

**Settings** (localStorage, not in documents): `drawPens` `[{ id, tool, color, width, effect }]` (the pen gallery),
`drawSmoothing` 0..1 (default 0.5), `drawPressure` (default true), `drawTouch` (default true), `drawEraserSize` px (10).

**PPTX**: `mc:AlternateContent` — Choice `Requires="p14"`: `<p:contentPart p14:bwMode="auto" r:id>` with
`p14:nvContentPartPr` (`p14:cNvPr`) and `p14:xfrm`; relationship type `…/officeDocument/2006/relationships/customXml`
→ `/ppt/ink/inkN.xml` (`application/inkml+xml`). Fallback: `p:pic` of the strokes (the page sends `_inkPng`,
`io/formats.js forExport`, else the core rasterises; the fidelity stash sits in this picture's `p:nvPr`).
InkML: one context (X / Y integer 1/1000 cm, F 0..32767, T ms), one brush per stroke (`width` / `height` cm,
`color`, `transparency` 0..255, highlighter `tip=rectangle` + `rasterOp=maskPen`, effect pens `inkEffects=<effect>`;
pencil is written as a pen — some programs crash on a guessed pencil brush), traces `x y f t, …` in slide
positions with `timeOffset`. Readers fit the bounds of the trace points into `p14:xfrm`, so the frame is the
points' bounds; import maps the points' bounds into the frame and grows the box by half the drawn widths.
Import also reads InkML difference-encoded traces (`'` first and `"` second differences, `!`, `?`, `*`).

### Extension: master

Slide masters with editable layouts, master text styles, notes master, handout master, Header & Footer.
Code: `src/js/core/masters.js` (DOM-free model: migration, inheritance, layout change, pseudo slides),
`src/js/editor/masterView.js` (Slide Master view, layout pickers, placeholder content icons, Header & Footer),
`src/js/editor/notesMasterView.js` (Notes / Handout Master views), `src/js/io/printMasters.js` (print),
core `pptx/import/masters.rs`, `pptx/export/masters.rs`.

**`doc.master` is replaced by `doc.masters`** (`normalizeDoc` migrates: the old `master` → `masters[0]`, its
shapes kept, the 12 built-in layouts with their old ids). `doc.master` stays readable as a non-enumerable alias
of `masters[0]` (never saved; set again by `normalizeDoc` / undo). Setting `doc.master = { background, elements }`
replaces the first master's background and non-placeholder shapes (deck themes do that).

```js
Master = { id, name: null|string, preserve: false, theme: Theme|null /* null = doc.theme */, background: Fill|null,
           elements: Element[] /* shapes + placeholders title, body (5 sample levels), date, footer, number */,
           textStyles: { title: Level, body: Level[9], other: Level }, layouts: Layout[] }
Layout = { id /* built-ins keep 'title' | 'title-content' | … */, name: null|string /* null = built-in name */,
           type /* OOXML ST_SlideLayoutType: title obj twoObj twoTxTwoObj secHead titleOnly blank picTx cust … */,
           background: Fill|null, elements: Element[], hideMasterShapes: false, showTitle, showFooters, preserve: false }
Level  = { font?, size? /* pt */, color?, b?, i?, align?, bullet? /* null | { type:'char', char } | { type:'num', style } */,
           lineHeight?, spaceBefore?, spaceAfter? /* pt */, marL? /* px */, indent? /* px, negative = hanging */ }
Slide.master = master id, Slide.layout = layout id of that master
```

**Placeholders** (master, layout and slide elements): `placeholder` = key, unique in its master / layout
(`title`, `subtitle`, `body`, `body2`, `caption`, `picture`, `date`, `footer`, `number`, `ph<idx>` …);
`phType` = OOXML `p:ph@type` (`title ctrTitle subTitle body obj pic chart tbl dgm media clipArt dt ftr sldNum hdr sldImg`;
`obj` = Content), `phIdx` = `p:ph@idx` (number). A slide placeholder belongs to the layout placeholder with the
same key (imports link them by type + idx). `phSync` = `{ g: {x,y,w,h}, b: {vAlign, autofit}, lv: Level[] }` —
the parent values the element last inherited (bookkeeping, keep it when copying). `prompt` = custom prompt (the
text typed into the layout placeholder). Text runs of master / layout placeholders are empty (the views show the
sample text); a layout placeholder with text = custom prompt (`hasCustomPrompt`).

**Inheritance** (`syncMasters(doc)`, run by `store.change` when the masters changed): text styles ⇄ master
title / body placeholders (a format change on the placeholder is a style change); master → layout placeholders
(levels; geometry for title, body, footers); layout → slide placeholders (geometry, body properties, every level
key). A property is taken from the parent only while it still equals the value recorded in `phSync`, so a
property changed on the slide stays (per-property inheritance). **Reset Slide** = `applyLayout(…, { reset: true })`
(full copy, adds placeholders the layout gained). **Layout change** re-maps placeholders by type group (title /
text / picture / chart / table / Diagram Graphic / media / online image / footers), keeps ids, text, pictures and the
user's own formatting; content without a place stays as an ordinary object.

**Rendering**: under a slide = master shapes (unless `layout.hideMasterShapes` or `slide.hideMaster`) + layout
shapes (unless `slide.hideMaster`); placeholders of masters / layouts are never drawn on slides. Background:
slide → layout → master → (master's) theme. Theme: `master.theme || doc.theme`. Slide footers are slide
placeholders (Header & Footer copies them from the layout): `field: 'slidenum'` (number) / `'datetime'` (date).

**`doc.notesMaster`** = `{ size: { w: 720, h: 960 } /* px, 7.5 × 10 in; swapped for landscape */, background,
textStyle: { font, size, color } /* notes text */, elements }` — placeholders `header` (hdr), `date` (dt),
`slideImage` (sldImg, `text: null`), `body` (notes text), `footer` (ftr), `number` (sldNum) + shapes.
**`doc.handoutMaster`** = `{ size, background, perPage: 6, orientation: 'portrait'|'landscape', elements }` — `header`,
`date`, `footer`, `number` + shapes. **`doc.headerFooter`** gains `footerText`, `dateMode` (`auto`|`fixed`),
`dateText`, `noTitle` and `notes: { header, headerText, date, dateMode, dateText, number, footer, footerText }`.
Print: notes pages take the slide picture / notes box / notes text style from the notes master (print
`notesFont` scales it: size × notesFont / 12); notes and handout pages get the master's shapes and the header /
date / footer / page number texts (`.pp-pm-*`).

**PPTX** (`p:sldMaster` per master + `theme<N>`, `p:sldLayout` per layout): master `preserve`, `cSld@name`,
`p:txStyles` (title / body lvl1–9 / other from `textStyles`), `p:hf`; layout `type`, `cSld@name`, `preserve`,
`userDrawn` (cust), `showMasterSp="0"`, `p:bg`; placeholders `p:ph type idx orient hasCustomPrompt`, their levels
as `a:lstStyle`; footer placeholders with `slidenum` / `datetime` fields; `p:notesMaster` (`p:notesStyle`, `p:hf`
from `headerFooter.notes`, positions; `notesSz` = notes page size), `p:handoutMaster`. Import reads every
master of `sldMasterIdLst` with its layouts (no more copying layout shapes onto slides), text styles, notes
and handout masters; this app's own files restore `masters` / `notesMaster` / `handoutMaster` exactly (stash).

Commands: `masterInsert layoutInsert masterDuplicate masterDelete masterRename masterPreserve masterDeleteUnused
phInsert phObjVert phBody phBodyVert phPic phChart phTable phDiagram phMedia phOnline layoutTitle layoutFooters
masterHideBg masterTextStyles masterTheme masterBackground masterClose viewNotesMaster viewHandoutMaster headerFooter`.
Store: `store.masterRef = { master, layout|null }` (the master / layout shown in the Slide Master view);
`store.view` `'notesMaster'` / `'handoutMaster'` for the page master views.

### Extension: charts

Code: `src/js/charts/` — `types.js` (kinds, 61 gallery subtypes, `resolveChart` defaults, `normalizeChart`,
`sampleChart`, `chartPartCounts`), `render.js` (frame, legend, labels, data table, paint/effects) →
`cartesian.js` / `radial.js` / `special.js` / `chart3d.js`, `stats.js` (stacking, bins, quartiles, waterfall,
regression, error amounts), `styles.js` (Quick Layouts, Chart Styles, Change Colors), `sheet.js` (Edit Data grid +
formulas), `geodata.js` (generated by `scripts/make-chart-geodata.mjs`), `chartUi.js` (pane + dialogs).
`src/js/render/charts.js` re-exports `renderChart`, `CHART_KINDS`, `sampleChart`, `niceTicks`. Every field
below is optional; missing = the default shown. Legacy fields stay written: `stacked` (= grouping 'stacked'),
`labels` (= `dataLabels.show`), `gridlines` (= `axes.y.majorGrid`).

```js
chart = {
  kind: 'column'|'bar'|'line'|'area'|'pie'|'doughnut'|'scatter'|'radar'|'ofPie'|'bubble'|'stock'|'surface'|'combo'
      | 'histogram'|'pareto'|'boxWhisker'|'waterfall'|'funnel'|'treemap'|'sunburst'|'map',
  categories: [],            // labels; numbers = X values for scatter / bubble; region names / ISO codes for map
  catLevels: [[…], …],       // treemap / sunburst: parent levels, outer → inner, one entry per category (leaf = categories)
  series: [Series],
  grouping: 'clustered'|'stacked'|'percent'|'standard',   // column/bar default 'clustered' ('standard' = 3-D Column with
                             //  series in depth); line/area default 'standard'
  threeD: false,             // column, bar, line, area, pie (3-D), bubble (3-D bubble shading)
  shape3d: 'box'|'cylinder'|'cone'|'pyramid',
  view3d: { rotX: 15 (pie 30), rotY: 20 (pie 0), perspective: 30, depthPercent: 100, rightAngleAxes: true (column/bar) },
  markers: true,             // line: markers shown
  scatterStyle: 'marker'|'lineMarker'|'line'|'smoothMarker'|'smooth',
  radarStyle: 'marker'|'standard'|'filled',
  stockStyle: 'hlc'|'ohlc'|'vhlc'|'vohlc',   // series order: (Volume,) (Open,) High, Low, Close
  surfaceStyle: 'surface'|'wireframe'|'contour'|'contourWireframe',
  ofPie: { type: 'pie'|'bar', splitType: 'pos'|'val'|'percent', splitPos: 2, secondSize: 75 /*%*/, gapWidth: 100 /*%*/ },
  bubbleScale: 100, showNegBubbles: false,
  gapWidth: 150 (histogram/pareto 0, funnel 6) /*% of bar width*/, overlap: 0 (stacked 100) /*−100..100*/,
  varyColors: false (pie/doughnut/ofPie true), firstSliceAngle: 0 /*deg*/, holeSize: 50 /*% 10..90*/,
  title: '', titleOverlay: false, titleFont: { size: null /*px*/, color: null, b: true, i: false },
  legend: 'bottom'|'right'|'top'|'left'|'topRight'|'none', legendOverlay: false,
  dataLabels: { show: false, value: true, category: false, series: false, percent: false (pie-like: value false,
                percent true), bubbleSize: false, legendKey: false, leaderLines: true, sep: ', ', numFmt: '',
                position: 'auto'|'ctr'|'inEnd'|'inBase'|'outEnd'|'bestFit'|'t'|'b'|'l'|'r' },
  dataTable: { show: false, legendKeys: true, hBorder: true, vBorder: true, outline: true },
  axes: { x: Axis, y: Axis, x2: Axis, y2: Axis },   // x = category axis (horizontal value axis for scatter / bubble)
  upDownBars: false, hiLowLines: false, dropLines: false, seriesLines: false (ofPie: connector lines, default on),
  style: 2 /* Chart Style 1..16 */, colors: 'colorful1'..'colorful4'|'mono1'..'mono13',
  chartArea: { fill: null, line: { color, width } | null, round: false }, plotArea: { fill: null, line: null },
  font: { family: null, size: null /*px*/, color: null, b: false, i: false },     // all chart text
  hiddenCats: [],            // Chart Filters / Select Data: hidden category indices
  blanks: 'gap'|'zero'|'span',   // Show empty cells as
  hist: { mode: 'auto'|'category'|'width'|'count', width: null, count: null, overflow: null, underflow: null },
  box: { quartile: 'exclusive'|'inclusive', mean: true, meanLine: false, outliers: true, inner: false },
  waterfall: { totals: [category indices "set as total"], connectors: true },
  map: { region: 'auto'|'world'|'korea', labels: 'none'|'best', minColor: null, maxColor: null, midColor: null },
  treemapLabels: 'banner'|'overlap',
  formulas: { 'B6': '=SUM(B2:B5)' },   // Edit Data formulas by cell of the sheet layout (sheet.js)
  quickLayout: n,            // last applied Quick Layout (informative)
}
Axis = { show: true, title: '', min: null, max: null, major: null, minor: null, logBase: null, reverse: false,
         numFmt: 'General' /* spreadsheet number-format code */, crosses: 'auto'|'min'|'max'|number, labelPos: 'nextTo'|'low'|'high'|'none',
         majorGrid: false (y: true), minorGrid: false, majorTick: 'out'|'in'|'cross'|'none', minorTick: 'none'…,
         line: { color, width } | null }
         // crosses on x = value where the category axis crosses the value axis; on y = category number (1-based) /
         // 'max' where the value axis crosses (OOXML c:crosses / c:crossesAt semantics)
Series = { name, values: [], color?, color2? (gradient end), fillType?: 'solid'|'gradient'|'pattern'|'none',
           line?: { color, width /*px*/, dash: null|'dash'|'dot'|'dashDot'|'longDash' }, marker?: { symbol: 'auto'|'none'|
           'circle'|'square'|'diamond'|'triangle'|'x'|'star'|'dash'|'dot'|'plus', size /*px*/, fill, line },
           smooth?, type? (combo: 'column'|'stackedColumn'|'line'|'lineMarkers'|'stackedLine'|'area'|'stackedArea'),
           secondary?: bool, hidden?: bool, sizes?: [] (bubble), xValues?: [] (scatter / bubble own X),
           explosion?: % , invertIfNegative?, shadow?: bool, glow?: { color, size }, softEdges?: px,
           labels?: { …dataLabels override }, points?: { [categoryIndex]: { color, explosion, label: {…}, marker } },
           trendlines?: [{ type: 'linear'|'exp'|'log'|'poly'|'power'|'movingAvg', order: 2, period: 2, forward: 0,
                           backward: 0, intercept: null, showEq: false, showR2: false, name: '', color }],
           errorBars?: { type: 'fixed'|'percent'|'stdDev'|'stdErr'|'custom', value, dir: 'both'|'plus'|'minus',
                         endCap: true, plus: [], minus: [] } }
```

Chart templates (Save as Template): `settings.chartTemplates = [{ id, name, chart: <format fields, series formats> }]`.
Chart template files (.crtx): `core/src/pptx/crtx.rs` (wasm ops 8 `crtxWrite({ chart, template })` / 9 `crtxRead(bytes)` →
`{ chart, template }`): an OPC package whose main part is `chart/chart.xml` (or `chart/chartEx.xml`) with style /
colour parts; the app's template JSON rides in a chart-part extension (uri `{6F7A1B52-3D9C-4E21-9A55-4D5953504546}`).
ODP (`core/src/odp.rs`): each chart object gets the closest ODF class (bar / line / area / circle / ring / scatter /
bubble / radar / filled-radar / stock / surface; stacked, percentage, three-dimensional, deep, japanese-candle-stick,
stock-with-volume; combo series keep their own class and `secondary-y`) plus `Object N/myspeech-chart.json` (the
exact chart, read back first by this app).
Show: `chartPartCounts(chart)` gives the visible series / categories the chart builds animate (engine/catalog).
PPTX (`core/src/pptx/chart.rs`, `chartex.rs`): classic kinds as `c:chartSpace` (bar/line/area/pie/doughnut/ofPie/
scatter/bubble/radar/stock/surface, 3-D variants, combo = several plot groups, secondary axes, trendlines, error
bars, data table, labels, dPt, view3D, styles as `c:style` + `mc:AlternateContent` c14 style); histogram, pareto,
boxWhisker, waterfall, funnel, treemap, sunburst, map as `cx:chartSpace` parts (`application/vnd.ms-office.chartex+xml`,
graphic frame in `mc:AlternateContent Requires="cx1|cx2|cx4"`). Both carry the embedded workbook (sheet layout of
`sheet.js`); chartex parts also get the `chartStyle` / `chartColorStyle` parts readers require. Hidden
series go to the c15 `filteredXxxSeries` extension, hidden categories are left out of the `c:f` union
references. Fields with no OOXML equivalent (Chart Style number beyond c:style, colour set, formulas, quick
layout, map colours …) come back exactly for this app's own files through the element stash in `p:nvPr`.

### Extension: tables

Tables and calculated tables (`src/js/tables/`: `grid.js` model operations, `styles.js` + generated
`styleData.js` style catalogue, `formula.js`, `tableRender.js`, `tableCanvas.js` mouse / keyboard,
`tableOps.js` commands, `tablePane.js` Task Pane, `tableDialogs.js`, `worksheet.js`, `tableExport.js`;
core `pptx/tblexport.rs`, `pptx/tblimport.rs`, generated `pptx/tblstyles.rs`; generator
`scripts/gen-table-styles.mjs` from `scripts/data/tableStyles.xml` (the built-in OOXML table style definitions).

**Table element** (`type: 'table'`) — `cols: [px]`, `rows: [{ h /* px */, cells: Cell[] }]`; every row has
`cols.length` cells; a merged area belongs to its top-left cell (`rowSpan`, `colSpan`), the covered
cells have `merged: true` (PPTX `gridSpan`/`rowSpan` on the anchor, `hMerge`/`vMerge` on covered cells).
Row heights grow with the text (the editor writes the rendered height back), `w` = sum of `cols`,
`h` = sum of row heights. Table-level effects are the element's `shadow` / `reflection`
(PPTX `a:tblPr/a:effectLst`).

```js
style = {
  styleId: '{GUID}' | null,   // table style; null = the look of tables made before the gallery
                              // (header/banded/firstCol + accent / borderColor / borderWidth below)
  header, totalRow, banded, firstCol, lastCol, bandedCols,   // style options = PPTX tblPr firstRow, lastRow,
                                                               // bandRow, firstCol, lastCol, bandCol
  headerRows: 1, headerCols: 1, footerRows: 1,  // smart-table counts (0–5) of header rows / header columns /
                                                // footer rows the firstRow / firstCol / lastRow parts cover
  bandColor: null | colour,   // smart-table alternating row colour (replaces band1H's fill)
  rules: [Rule],              // smart-table conditional highlighting
  accent, borderColor, borderWidth   // legacy look only
}
Rule = { range: 'B2:D9' | '' /* whole table */, op: 'gt'|'gte'|'lt'|'lte'|'eq'|'neq'|'between'|'contains'|
         'notContains'|'begins'|'ends'|'blank'|'notBlank', value, value2, fill: colour|null, color: colour|null,
         bold: bool, italic: bool }
Cell = { text: TextBody, fill: Fill|null /* null = the style's */, rowSpan, colSpan, merged,
  borders?: { t, b, l, r, d1 /* top-left → bottom-right */, d2 /* bottom-left → top-right */ },
            // each Border = { color, width /* px; 0 = no line */, dash: 'solid'|'dash'|'dot'|'dashDot'|'longDash'|'longDashDot',
            //                 compound?: 'dbl' }; a missing side = the style's line
  bevel?: { kind: 'circle'|'relaxedInset'|'cross'|'coolSlant'|'angle'|'softRound'|'convex'|'slope'|'divot'|
                  'riblet'|'hardEdge'|'artDeco', w, h /* px */ },     // PPTX a:tcPr/a:cell3D/a:bevel
  raw?: string,      // calculated table: what was typed when the cell shows a computed value — a formula '=SUM(A1:A5)'
                     // or a number in a formatted cell; text then holds the formatted result
  value?: number|string|boolean,   // the last computed value (sort, rules)
  numFmt?: { kind: 'auto'|'number'|'currency'|'percent'|'date'|'text', decimals, sep: bool,
             symbol: '$'|'₩'|'€'|'£'|'¥', date: 'iso'|'short'|'long' } }
```
Cell text: `text.inset` = cell margins (PPTX `marL/marR/marT/marB`), `text.vAlign` = anchor (`t`/`ctr`/`b`),
`text.dir` = text direction (`vert` = rotate 90°, `vert270`, `wordArtVert` = stacked; PPTX `vert`).
Formulas: references A1 (column letters, row numbers from the top-left cell), ranges, `$` allowed;
SUM AVERAGE MIN MAX COUNT COUNTA PRODUCT MEDIAN ROUND ROUNDUP ROUNDDOWN INT ABS SQRT POWER MOD IF AND OR
NOT CONCAT LEN UPPER LOWER PI; + − × ÷ ^ % &, comparisons; errors `#DIV/0!` `#REF!` `#NAME?` `#VALUE!`
`#CYCLE!`; recalculated after every edit. Dates are spreadsheet serial day numbers.

**Styles**: `styleId` is an OOXML built-in table style GUID (all 74, e.g. Medium Style 2 - Accent 1
`{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}` = default of new tables, No Style, No Grid
`{2D5ABB26-0587-4C30-8999-92F81FD0307C}` = Clear Table / drawn tables) or one of the app's extra
styles `{7A1F3C10-4B2E-4C51-9E10-4B45590000nn}` (nn = 01…08). The look is computed from the theme colours
(dk1/lt1 = darker/lighter of text and background, accents) with OOXML part order wholeTbl, band1V/2V,
band1H/2H, lastCol, firstCol, lastRow, firstRow, corner cells; explicit cell fields win; a shared edge
shows one line (explicit beats style, then the heavier). Unknown GUIDs from other decks are kept but drawn
without a style.

**PPTX** (core): `a:tbl` with `a:tblPr` options, `a:effectLst`, `a:tableStyleId`; `ppt/tableStyles.xml`
holds the OOXML definitions of every style the deck uses; per cell `lnL lnR lnT lnB lnTlToBr
lnBlToTr` (explicit sides only; width 0 → `a:noFill`), `cell3D`, explicit fill, margins, `vert`, `anchor`.
Smart-table extras PPTX has no option for (headerRows/headerCols/footerRows > 1, bandColor, rules) are
baked by the page into the transient `_tblBake` (per cell `{ fill, color, b, force }`), written as explicit
cell formatting; transient fields are not stashed.

**Worksheet element** (`type: 'worksheet'`, Insert › Table › Spreadsheet (XLSX)) —
`{ cells: string[][] /* typed input, '=…' formulas */, colW: [px], rowH: [px], fmt: { 'B2': NumFmt },
look: { 'A1': { b, i, color, fill, align } }, fontSize: 11 /* pt */, showGrid: true, showHeaders: false }`,
drawn as the used range scaled to the box. PPTX: `p:oleObj progId="Excel.Sheet.12"` + `p:embed`, part
`ppt/embeddings/SheetN.xlsx` (relationship `package`; formulas `<f>` with cached `<v>`,
column widths, bold / italic, number formats) and the picture the page rendered (transient `_sheetPng`,
cached values `_sheet: [[{ v, f }]]`). Import: an embedded xlsx with progId `Excel.Sheet.*` becomes a
worksheet (other OLE objects stay attachments).

### Extension: designfile

Design tab, View tab extras, record / show extras, Video Format, more file formats, more extras.
Code: `src/js/designfile/` (DOM-free: `themeSets.js`, `thmx.js`, `grayscale.js`, `dfModel.js`,
`exportCore.js`, `imgEncoders.js`, `pdfAdvanced.js`, `fontEmbed.js`, `videoFormat.js`, `camMask.js`),
`core/src/ppt_write.rs` (.ppt), `src-tauri/src/designfile.rs` (windows). Defaults: `dfModel.js`
`normalizeDesignfileDoc` (called by `normalizeDoc`).

Theme (doc.theme and `masters[i].theme`; the Design tab edits the theme of the current slide's master,
the first master's theme is `doc.theme`):

```js
Theme += {
  colors: { …, bg2 /* lt2 */, folLink /* folHlink */ },   // 12 OOXML slots: dk1=text lt1=bg dk2=title lt2=bg2 accent1..6 hlink=link folHlink=folLink
  fonts: { heading, body /* CSS stacks */, latinHeading, latinBody, eaHeading, eaBody /* face names; ea = East Asian (Korean) */ },
  variant: 0..3,               // Design › Variants (deckThemes.js themeVariants); 0 = as designed
  baseColors?, baseBackground?,// the theme before a variant was applied (variants of custom themes)
  colorSet: id | 'custom:<id>' | null, colorSetName?: string,   // Colors gallery entry (themeSets.js COLOR_SETS / settings.customColorSets)
  fontSet:  id | 'custom:<id>' | null, fontSetName?: string,    // Fonts gallery entry (FONT_SETS / settings.customFontSets)
  effectSet: id | null,        // Effects gallery entry (EFFECT_SETS)
  effects: null | [subtle, moderate, intense],   // each { shadow?, glow?, softEdge?, reflection?, format3d? } — same shapes as the element fields
  bgStyle: 0 | 1..12,          // Background Styles: column (n−1)%4 = bg | bg2 | title | text, row = solid | linear 90° | radial
}
```
PPTX: `a:clrScheme name` = colorSetName, `a:fontScheme name` = fontSetName, `a:majorFont/a:ea` = eaHeading,
`a:minorFont/a:ea` = eaBody (and the `Hang` script font), `a:effectStyleLst` = `effects` (outerShdw / innerShdw /
glow / softEdge / reflection + scene3d/sp3d bevelT); the rest rides in the document stash. `.thmx` = OPC package
with `theme/theme/theme1.xml` (+ `myspeech/theme.json`: `{ format: 'myspeech-theme', theme, decor, size }`).

Elements:

| field | values |
|---|---|
| `bwMode` | absent = `'auto'`; `'gray' 'ltGray' 'invGray' 'grayWhite' 'blackGray' 'blackWhite' 'black' 'white' 'hidden'` — OOXML ST_BlackWhiteMode, written as `p:spPr bwMode` (first spPr of the element). Used by View › Grayscale / Black and White and by grayscale / B&W printing (`renderSlide(…, { colorMode: 'gray'|'bw' })`) |
| `effectRef` | 1 \| 2 \| 3 — the element's shadow / glow / soft edge / reflection / 3-D come from `theme.effects[n−1]` (set by shape styles; re-applied when the Effects gallery changes) |
| `objTitle`, `objCaption` | `null \| { text, on: true, size /* pt */, color: 'theme:text', align: 'left'|'center'|'right', bold, italic }` — object title (above) / caption (below) |
| `videoFx` (media, video) | `{ brightness: −100..100, contrast: −100..100, saturation: 0..400 /* % */, recolor: null \| { kind: 'gray'|'sepia'|'washout'|'black'|'duotone', color? }, style: <VIDEO_STYLES id> \| null }` — the style itself is written into `mask`/`radius`/`line`/`shadow`/`glow`/`softEdge`/`reflection`/`format3d`/`rot3d`. PPTX: stash (the OOXML `a:blip` lum / duotone for videos map 1:1: brightness/contrast ↔ `a:lum bright/contrast` ×1000, recolor ↔ `a:grayscl` / `a:duotone`) |
| `pic.adjust` (image) | `null \| { exposure: −100..100, highlights: −100..100, shadows: −100..100, black: 0..90, white: 10..100 /* levels, % */, tint: −100..100, denoise: 0..100 }` (pictures/picfx.js `applyAdjust`) |

Element type `gallery` (Image Gallery):
```js
{ type: 'gallery', images: [{ media, caption: '', alt: '' }], index: 0 /* picture shown */, fit: 'cover'|'contain',
  showCaption: true, nav: 'both'|'arrows'|'dots'|'none', transition: 'slide'|'fade', background: '#000000', captionColor: '#ffffff' }
```
Export (PPTX / ODP / PPT, `io/formats.js forExport`): a picture of `images[index]` carrying the gallery in
`_galleryOrig` (restored by `normalizeDoc`).

Transitions: `iris` (direction `in`|`out`), `moveIn` (`left`|`right`|`up`|`down`), `pivot` (`upLeft`|`upRight`|`downLeft`|`downRight`),
`fadeMove` (dir4), `fadeThroughColor` (+ `transition.color` '#rrggbb'), `anagram`. Build effect `anagram`
(entrance and exit). PPTX has none of these — write `p:fade` (fadeThroughColor: `p:fade thruBlk="1"`), keep the id in the stash.

Document:
```js
doc.settings += {
  firstSlideNum: 1,            // Slide Size › Number slides from (p:presentation firstSlideNum)
  notesOrientation?: 'portrait'|'landscape',
  pointer: 'auto'|'visible'|'hidden',   // Arrow Options in the show
  linksOnly: false,            // "Links Only": advance only through links / action buttons (PPTX presProps p:browse)
  exitPassword: null | { salt, hash /* sha-256 hex of salt + ':' + password */ },   // "Require password to exit"
  embedFonts: false,           // embed the deck's TrueType fonts (.spch / PPTX)
}
doc.embeddedFonts = [{ family, style: 'regular'|'bold'|'italic'|'boldItalic', media /* font/ttf media id */ }]
```
PPTX presProps: `p:showPr` `p:penClr` (penColor), `p14:laserClr` in the showPr extLst (laserColor), `p:browse` when linksOnly.
Embedded fonts: `ppt/fonts/fontN.fntdata` (Embedded OpenType, uncompressed), `p:embeddedFontLst`,
`embedTrueTypeFonts="1"`, relationship type `…/relationships/font`, content type `application/x-fontdata`.

App settings (not in the document): `customColorSets` `[{ id, ko, en, custom, slots: {dk1…folHlink} }]`,
`customFontSets` `[{ id, ko, en, latinHeading, latinBody, eaHeading, eaBody, generic }]`, `snapObjects`,
`guideColor`, `lockGuides`, `dfSizeUnit` ('cm'|'in'|'px'), `recent[].pinned`. Presenter layouts live in the
presenter window's localStorage (`msm.presenterLayouts`, `msm.presenterLayout`: `{ order: ['current','next','notes'], show: {current,next,notes,clock,timer,ready,strip}, sizes }`).
View state: `store.colorMode` = null | 'gray' | 'bw'.

Desktop commands (src-tauri/src/designfile.rs): `df_mirror_open { title }` → label `mirror-N` (mirror.html, a synchronised
read-only window: events `df-mirror-hello` / `df-mirror-load` / `df-mirror-doc` / `df-mirror-slide` / `df-mirror-goto`),
`df_windows_arrange { mode: 'all'|'cascade' }`, `df_show_swap_displays` (audience ⇄ presenter displays).
Core: `export(bundle, 'ppt')` = 97-2003 (.ppt) writer (core/src/ppt_write.rs).

### Extension: fillline

Format Shape › Fill & Line, the colour popup, the formula-engine presets, the shape
library and SVG graphics (src/js/core/colorModel.js, src/js/render/{paint,gradients,patterns,textures,
ooxmlGeom,shapeLibrary}.js, src/js/editor/{colorPicker,fillLinePane,shapeLibraryUi,graphicsSvg,graphicsPane}.js;
PPTX: core/src/pptx/{fillline,presets}.rs). All fields are optional; absent = the earlier behaviour.

**Colours** — a model colour may carry DrawingML colour transforms after `;`:

```
Color = '#RRGGBB' | '#RRGGBBAA' | 'theme:<name>'   [ ';' <mod> '=' <number> ]*
mod   = lumMod | lumOff | satMod | satOff | tint | shade   (fractions: 0.75 = 75000 in OOXML)
      | alpha                                            (opacity 0..1, multiplies a #RRGGBBAA alpha)
e.g. 'theme:accent1;lumMod=0.75' (Accent 1, Darker 25 %), 'theme:accent2;lumMod=0.4;lumOff=0.6'
(Lighter 60 %), 'theme:text;alpha=0.5', '#ff0000;lumMod=0.5'
```
Transforms apply in the written order (HSL luminance/saturation as in OOXML). `resolveColor()` returns
`#RRGGBB` / `#RRGGBBAA`. PPTX: `a:schemeClr`/`a:srgbClr` with `a:lumMod`, `a:lumOff`, `a:satMod`, `a:satOff`,
`a:tint`, `a:shade`, `a:alpha` children; on import a scheme colour whose children are only these keeps
the reference (other transforms are baked into `#hex` as before). Gradient-stop *transparency* = `alpha`,
*brightness* b = `lumMod=1-b;lumOff=b` (b > 0) or `lumMod=1+b` (b < 0).

**Fill** (shapes, text boxes, freeforms, slide / master / layout backgrounds, line gradients):

```js
{ type: 'gradient', kind: 'linear'|'radial'|'rect'|'path', angle /* CSS deg, linear */,
  focus?: { x, y } /* 0..1 of the box, radial / rect / path: the fillToRect centre */,
  rotWithShape: true, stops: [{ pos /* 0..1 */, color }]   /* any number of stops */ }
{ type: 'pattern', pattern: <ST_PresetPatternVal: pct5…pct90, horz, vert, ltHorz, ltVert, dkHorz, dkVert,
  narHorz, narVert, dashHorz, dashVert, cross, dnDiag, upDiag, ltDnDiag, ltUpDiag, dkDnDiag, dkUpDiag,
  wdDnDiag, wdUpDiag, dashDnDiag, dashUpDiag, diagCross, smCheck, lgCheck, smGrid, lgGrid, dotGrid,
  smConfetti, lgConfetti, horzBrick, diagBrick, solidDmnd, openDmnd, dotDmnd, plaid, sphere, weave,
  divot, shingle, wave, trellis, zigZag>, fg: Color, bg: Color }
{ type: 'image', media, mode: 'cover'|'stretch'|'tile',
  imgW?, imgH? /* natural px of the picture (tile size at 100 %) */,
  tile?: { ox, oy /* px */, sx, sy /* scale, 1 = 100 % */, algn: 'tl'|'t'|'tr'|'l'|'ctr'|'r'|'bl'|'b'|'br',
           mirror: 'none'|'x'|'y'|'xy' },
  stretch?: { l, t, r, b } /* fill-rectangle offsets, fractions of the box, positive = inset */,
  transparency?: 0..1, rotWithShape?: true,
  texture?: <id> /* one of the 24 built-in textures: the media is its 128 px tile, mode 'tile' */ }
{ type: 'slideBg' }   /* "Slide background fill": the slide's background shows through the shape */
```
PPTX: `a:gradFill rotWithShape` + `a:gsLst` + `a:lin ang scaled="0"` (linear) or `a:path path="circle|rect|shape"`
with `a:fillToRect l=x t=y r=1-x b=1-y` (×100000); `a:pattFill prst` + `a:fgClr`/`a:bgClr`; `a:blipFill
rotWithShape` + `a:alphaModFix amt=(1-transparency)` + `a:tile tx ty (EMU) sx sy (×100000) flip algn` or
`a:stretch/a:fillRect l t r b (×100000)`; slide background fill = `<p:sp useBgFill="1">` (no fill element).
Textures travel as tiled pictures (the `texture` id stays in the fidelity stash).

**Line** (all optional):

```js
Line += { dash: 'solid'|'dot'(sysDot)|'sparseDot'(dot)|'dash'|'dashDot'|'longDash'|'longDashDot'|'longDashDotDot'
                |'sysDash'|'sysDashDot'|'sysDashDotDot',
          cap: 'flat'|'round'|'square', join: 'round'|'bevel'|'miter',
          compound: 'single'|'double'|'thickThin'|'thinThick'|'triple', align: 'ctr'|'in',
          fill?: Fill /* type 'gradient': a gradient line; `color` stays the solid fallback */,
          headW, headLen, tailW, tailLen: 'sm'|'med'|'lg'   /* arrow size, 3 × 3 = 9 sizes */,
          sketch: 'none'|'curved'|'freehand'|'scribble', sketchSeed?: uint32 /* else a hash of the element id */ }
```
Heads: `head` = path start, `tail` = path end; types none/arrow/triangle/stealth/diamond/oval. Arrow size =
{sm 2, med 3, lg 5} × line width. PPTX: `a:ln w cap="flat|rnd|sq" cmpd="sng|dbl|thickThin|thinThick|tri"
algn="in"` + fill + `a:prstDash` + `a:round|a:bevel|a:miter lim="800000"` + `a:headEnd/a:tailEnd type w len` +
sketched style `a:extLst/a:ext uri="{C807C97D-BFC1-408E-A445-0C87EB9F89A2}"/ask:lineSketchStyleProps sd=seed`
(`xmlns:ask="http://schemas.microsoft.com/office/drawing/2018/sketchyshapes"`) with `ask:type/ask:lineSketch
Curved|Freehand|Scribble` (programs without the Sketched style show a plain line).

**Formula-engine presets** — 51 more OOXML presets (snip2DiagRect, snipRoundRect, round2DiagRect,
nonIsoscelesTrapezoid, pieWedge, funnel, gear6, gear9, cornerTabs, plaqueTabs, squareTabs, chartPlus,
chartStar, chartX, leftRightUpArrow, leftUpArrow, bentUpArrow, curvedLeftArrow, curvedUpArrow,
curvedDownArrow, down/left/up/leftRight/upDown/quadArrowCallout, leftCircularArrow, leftRightCircularArrow,
swooshArrow, flowChartInternalStorage / PunchedTape / OnlineStorage / OfflineStorage / MagneticTape /
MagneticDrum, star32, ribbon, ellipseRibbon, leftRightRibbon, callout1–3, borderCallout1–3, accentCallout1–3,
accentBorderCallout1–3) are drawn from the ECMA-376 guide formulas (render/ooxmlShapes.data.js, generated
by scripts/gen-ooxml-shapes.mjs). Their `adj[i]` is **normalised**: `adj[i] = (raw - lo) / (hi - lo)` with the
per-adjustment `[lo, hi]` of `OOXML_SHAPES[id].rng` / `core/src/pptx/presets.rs` (`raw` = the avLst value,
100000 = 100 %, angles in 60000ths of a degree); `adj: null` = the preset defaults. PPTX writes every
`a:gd name="adjN" fmla="val raw"`. `shapeGeometry()` of these returns `layers: [{ d, fill: 'norm'|'none'|
'darken'|'darkenLess'|'lighten'|'lightenLess', stroke, open }]` (every DrawingML path; fills are drawn
first, then outlines).

**Shape library / My Shapes** — inserting a library shape makes a `freeform` (`closed: true,
fillRule: 'evenodd'`, `libraryShape: <id>`). My Shapes live in the settings (`myShapes: [{ id, name, w, h,
els: Element[] /* relative to 0,0 */, created }]`), not in the document.

**SVG graphics** — an `image` whose media is `image/svg+xml` may carry `graphic: { original /* media id of
the untouched SVG */, fill?: Color, outline?: Color|'none', outlineWidth? /* px */, style? }`; `media` is
then a recoloured SVG (with its `<id>#png` raster copy) — PPTX gets it as `asvg:svgBlip` + PNG.
Convert to Shape replaces the picture by freeforms (a `group` when several).

### Extension: textmore

Outline editor, rich speaker notes, Paste Options / Paste Special, Reuse Slides, sections, text
fields, the Symbol browser, UnicodeMath and inline equations, AutoCorrect / AutoFit, named styles
(Styles Pane), Diagram Graphic Design / Format editing. Code: `src/js/textmore/*` (DOM-free model parts:
`notesModel.js`, `fields.js`, `unicodeMath.js`, `autocorrect.js`, `tmModel.js`, `outlineModel.js`,
`diagramOps.js`, `symbolData.js`).

**Slide** — `notesBody: TextBody` (the speaker notes with their formatting; runs may carry `b i u s
size color highlight font link baseline`, paragraphs `level bullet align`). `notes` (string) stays the
plain-text mirror (`plainText(notesBody)`, '\n' between paragraphs) for search, AI, proofing and
exports. `normalizeDoc` builds `notesBody` from an old string (and reads a TextBody written into
`notes`). When a module rewrites only `notes`, `notesBodyOf(slide)` (notesModel.js) rebuilds the body
from the string and keeps the formatting of the paragraphs whose text did not change; writers that
own formatting call `setNotesBody(slide, tb)` (sets both). PPTX: the notes slide's body placeholder
gets the paragraphs (runs, bullets, levels, hyperlinks through the notes part's rels); import fills
`notesBody` (12 pt, the notes default, is left implicit). Default `notesBody` props: `inset 0, autofit
'none', vAlign 'top'`.

**Run additions**
| field | value |
|---|---|
| `field` | `{ kind: 'datetime', format: 'datetime1'…'datetime13', lang: BCP 47 }` · `{ kind: 'slidenum' }` · `{ kind: 'slidecount' }` — a field; `text` holds the last value shown (renderers recompute it: `applyFields`/`fieldText` in fields.js; `refreshDocFields(doc)` before export). PPTX: `datetime*` / `slidenum` ↔ `<a:fld type=…>` (lang → rPr lang); `slidecount` has no OOXML field and is written as its text. A field run is one unit (never merged with neighbours). |
| `math` | `{ latex, omml? }` — an inline equation in the paragraph; `text` = its UnicodeMath (linear) form. Drawn as MathML (`atoms.js`). PPTX: `mc:AlternateContent` › `mc:Choice Requires="a14"` › `a14:m` › `m:oMath` inside the `a:p`, fallback `a:r` with the linear text; `omml` is attached by `formats.forExport` (`latexToOmml`). Import: `latex` from the OOXML equations. |
| `cStyle` | id of the character style the run uses (named styles) |

**Paragraph additions**: `pStyle` (paragraph style id), `lStyle` (list style id).

**Doc** — `namedStyles: { paragraph: [{ id, name, para: { align, lineHeight, lineExact, spaceBefore,
spaceAfter, marL, indent }, run: { font, size, b, i, u, s, color, highlight, caps, smallCaps,
spacing, baseline } }], character: [{ id, name, run }], list: [{ id, name, levels: Bullet[9] }] }`.
`name` is a string or `{ ko, en }` (built-ins). Built-in ids: `ps-title ps-subtitle ps-heading ps-body
ps-caption ps-quote`, `cs-emphasis cs-strong cs-accent cs-code`, `ls-bullet ls-numbered ls-harvard
ls-dash ls-check`. Applying writes the properties onto the paragraphs / runs (the file stays
self-contained); Update Style re-applies to every tagged paragraph / run. Not exported to PPTX as
styles (the formatting itself is).

**Sections** — `doc.sections[i].color` (`#RRGGBB`, optional; else a palette colour by order).

**Equation element** — `format: 'linear'` (optional; absent = professional): drawn as one line of
UnicodeMath text instead of MathML.

**Group (Diagram Graphic)** — `diagram` gains `colors` (Change Colors id: `colorful1…4`, `accent1…6`,
`accent1Outline…accent6Outline`, `dark`, `light`), `style` (Diagram Graphic Style id: `simple white subtle
moderate intense polished inset cartoon bevel glow`), `rtl: boolean`, `assist: number[]` (node indexes
that are assistants). These are applied after each layout (`diagramOps.relayout` → `decorate`); Reset
Graphic clears them. Group `embedded: true` = a Paste Options › Embed group.

**Header & Footer** — `doc.headerFooter.dateFormat` / `.dateLang` and `doc.headerFooter.notes.dateFormat`
/ `.dateLang`: the automatic date's format (`datetime1`…`datetime13`) and language.

**Settings** (not in the document): `autoCorrect: { enabled, quotes, dashes, fractions, ordinals, bullets,
urls, capitalize, twoCaps, days, replace, autofit, list: [[from, to]] | null }`, `recentSymbols:
[{ ch, font }]`, `eqInput: 'latex'|'unicode'`. Slides inserted by Reuse Slides carry `reusedFrom:
{ name, index }`; slides pasted with Keep Source Formatting `keepSource: true` (informational).

### Extension: online

Online Pictures / Stock Images / Stock Videos / Online 3D Models (key-less: Openverse + Wikimedia Commons),
Live Polls & Quizzes (audience answers from phones), and the built-in Add-ins (QR code, timer / countdown,
progress bar, agenda, lorem ipsum) with their manager. Code: `src/js/online/` — `onlineModel.js` (DOM-free:
add-in defaults / `normalizeAddin` / `normalizeOnlineDoc`, poll answers / tallies / CSV, search URLs and parsers,
licences, filters, colours, attribution), `addinRender.js` (SVG drawing, DOM-free), `addinShow.js` (show
runtime), `pollHost.js` (main window: answers in, results out), `pollUi.js`, `addins.js`, `onlinePictures.js` +
`onlineSearch.js`, `addinExport.js` (PPTX fallback pictures), `votePage.js` + `src/vote.html` (phones).

**`addin` element** (`type: 'addin'`, one of four kinds in `addin`; every field present after `normalizeAddin`):

| `addin` | field | value |
|---|---|---|
| `'poll'` | `poll` | `{ kind: 'choice'\|'quiz'\|'wordcloud'\|'rating'\|'text', question: string, choices: string[] (2..12; choice / quiz), correct: int[] (indices into choices; quiz), multiple: bool (several answers), scale: 3..10 (rating max), chart: 'bar'\|'column'\|'pie'\|'doughnut', showQr: bool (voting QR code on the slide), showCount: bool, resultsMode: 'live'\|'reveal' (hide results until revealed), revealed: bool, open: bool (accepting answers), maxWords: 1..10 (word cloud, per voter), responses: [{ voter: string, answer, time: ISO }] }` — `answer` = int[] (choice / quiz, sorted indices), int 1..scale (rating), string ≤ 40 chars (word cloud) / ≤ 500 chars (text). Choice / quiz / rating / text keep one answer per voter (a new one replaces it); a word cloud keeps the voter's last `maxWords` words. |
| `'qrcode'` | `qr` | `{ text, ecl: 'L'\|'M'\|'Q'\|'H', dark: color, light: color, style: 'square'\|'dots'\|'rounded', quiet: bool (4-module quiet zone), caption: string (drawn under the code) }` |
| `'timer'` | `timer` | `{ mode: 'countdown'\|'countup', seconds: 1..359999, autoStart: bool, style: 'digital'\|'ring'\|'bar', color, textColor, endAction: 'none'\|'flash'\|'sound'\|'next', endText: string, warnAt: s (turns red at/below; 0 = never) }` — static in the editor / print (full time), runs in the show (click = pause / resume, after the end = restart). |
| `'progress'` | `progress` | `{ style: 'bar'\|'dots'\|'segments'\|'text', color, track: color, showText: bool ("3 / 10"), skipFirst: bool }` — position = index among the slides that are not hidden (`progressInfo`). "All slides" puts one locked element on every slide master (`doc.masters[i].elements`); a progress bar on a master is drawn per slide. |

Default sizes (px): poll 760 × 430, QR 220 × 220, timer 260 × 110, progress slide-wide × 8. The drawing is one
self-contained SVG (`svg.addin-svg`; `data-poll`, `data-timer`, `data-progress="i/n"` attributes), in the editor,
thumbnails, show, print and image / PDF export.

**PPTX / ODP**: PPTX has no part for these. `formats.forExport()` gives each add-in element (except progress
bars on masters, which differ per slide) a `poster` = PNG media of its current drawing; the core writes it like the
other types without a PPTX part (picture of `poster`, `descr="myspeech:addin"`) and the fidelity stash brings
the element back exactly (round trip tested in tests/e2e/online.suite.mjs). A native mapping is not needed.

**Pictures / videos / models from the search** — the inserted `image` / `media` (video) / `model3d` element gets:
`alt: { text: "<title> — <attribution>", decorative: false }`, optional `objCaption` (Extension: designfile) with
the attribution, and `online: { provider: 'openverse'|'commons', id, title, creator, license, licenseUrl, landing,
url }` (informational; stash only in PPTX). Attribution: `"<title>" by <author>, licensed under <licence> (<provider>)`
(Korean: `"<제목>", 저작자: …, 라이선스: …`). Images insert into an empty picture placeholder when one is the target.

Services (no keys): Openverse `GET {openverseApi}/images/?q&page&page_size=20&mature=false[&license_type=commercial|modification][&category=photograph|illustration,digitized_artwork][&extension=svg|png][&aspect_ratio][&size]`;
Wikimedia Commons `GET {commonsApi}?action=query&generator=search&gsrnamespace=6&gsrsearch=<q> <filetype filter>&prop=imageinfo|videoinfo…&origin=*`
(videos: `filetype:video`, webm / ogv, the ≤ 720p webm derivative; 3D: `filemime:application/sla` = STL).
Desktop fetches through `dnd_fetch` (Rust, no CORS); web with `fetch`. Setting `onlineServices: { openverseApi, commonsApi }`
overrides the endpoints (tests); `onlineSearch: { source, license, ccOnly, caption }` remembers the dialog choices.

**Live polls** — while a poll is on the shown slide (or "Collect" in the Task Pane) answers are taken:
desktop: the Present Online server (`src-tauri/src/live.rs`, started on demand when a show of a deck with polls
starts, stopped afterwards unless Present Online uses it) serves `GET /vote` (vote.html), `GET /vote/poll?since=N`
(long poll ≤ 20 s → `{ seq, poll }`, the page pushes it with `live_event { kind: 'poll', json }`; no passcode) and
`POST /vote/answer { poll, voter, answer }` → event `live-answer` to the main window. The QR code on the slide is
`http://<LAN IP>:<port>/vote`. Web build: `vote.html?bc=1` over the BroadcastChannel `myspeech-poll`
(`hello` → `poll`, `answer`) — a demo, phones need the desktop app. Each answer is saved in the document
(`store.change`, merge key `poll-<id>`) and sent as the platform event `poll-results { id, poll }` (+ `pollBus`) so
the show windows redraw; `poll-url { url }` gives them the voting address; a click on a quiz / reveal-mode poll in
the show sends `poll-reveal { id, revealed }`. Voters see `pollForVoters()` (no responses; `correct` only once revealed).
CSV: one row per answer (slide, question, type, voter, answer, correct, time) + counts per poll, UTF-8 with BOM.

**Agenda slide**: `slide.agenda = { source: 'auto'|'sections'|'titles', links: bool }` — the body's paragraphs are
the section names (or slide titles), each run linked `{ kind: 'slide', slide: <id> }`; Update Agenda rebuilds them.

**Settings** (not in the document): `addins: { onlinePictures, polls, qrcode, timer, progress, agenda, lorem }` —
`false` switches an add-in off (menu rows hidden, commands disabled).

### Extension: limits

Closing the user's guide "Good to know and limits" items. Code: `src/js/limits/` (`editWindow.js`,
`xpsVector.js`, `embedObject.js`), `core/src/pptx/transmap.rs`, `core/src/pptx/dgmdefs.rs` (orgChart layout).

**Attachment** (`type: 'attachment'`, Extension: dnd) gains `embedKind: null | 'presentation'`. `'presentation'` =
Paste Options › Embed: `media` is a one-slide `.pptx` (the pasted objects with source formatting; slide size = their
bounds, px), `preview` its slide picture (PNG, 2×), `fileName` "Embedded Object.pptx", `display: 'preview'`.
Double-click / Open opens the `.pptx` in a new tab. PPTX: `p:oleObj progId="PowerPoint.Show.12"` (no `showAsIcon`)
whose `r:id` is a `…/relationships/package` relationship to `ppt/embeddings/PresentationN.pptx`
(the package itself, content type `application/vnd.openxmlformats-officedocument.presentationml.presentation`); import:
any `PowerPoint.Show*` / `PowerPoint.Slide*` object with a `.pptx` / `.sldx` part → `embedKind: 'presentation'`.

**Diagram Graphic assistants** (`group.diagram.assist: [item index]`, Extension: textmore) are now laid out by the hierarchy
layouts (`orgChart`, `horizontalHierarchy`): one row below the parent, beside its connector (first assistant left,
then right), the parent's other children one row lower; two straight `line` children connect them; the item shape
carries `saAssistant: true` (not dashed / shrunk any more for hierarchies). PPTX: the item is a `<dgm:pt type="asst">`
(connected from its parent like a node) and the diagram uses the Organization Chart layout id `orgChart1` with an
assistant branch (`forEach ptType="asst"` / `"nonAsst"`); import reads `type="asst"` back into `diagram.assist`.

**Transitions**: every `slide.transition.effect` has a PPTX form (`pptx/transmap.rs`, following the OOXML transition elements
for each `PpEntryEffect`); effects PPTX lacks go out as the closest one (e.g. anagram → `p159:morph
option="byChar"`, iris → `p:circle`, pivot → `p:wedge`, objectCube → `p14:prism isContent`, pageFlip → `p15:prstTrans
pageCurlSingle`, droplet → `p14:ripple`); the slide stash keeps the exact effect. Import maps the OOXML elements to
the app's effect + `direction` option (rotate / box / orbit = `p14:prism` isContent / isInverted, ferrisWheel, flyThrough
in / inBounce / out / outBounce, zoom = `p14:warp`, `p:newsflash` = zoom zoomRotate, cut / randomBars / comb / random …).

**New Window** (no document fields): `index.html?editwin=<n>&host=<id>&sid=<session id>` is a second full editor. Events
(desktop: Tauri events, web: BroadcastChannel `myspeech-show`): `lim-ew-hello {host, win, sid}` → `lim-ew-load {host, win,
sid, doc, media:[{id, mime, name, b64}], hist, dirty, filePath}`; the second window sends `lim-ew-op {host, sid, win, seq,
kind: 'change'|'undo'|'redo'|'save'|'saveAs', label, mergeKey, diff, media}` and every window receives `lim-ew-sync {host,
sid, origin, seq, diff, media, hist: {canUndo, canRedo, undoLabel, redoLabel}, dirty}`; `diff = { order: [slide id] | null,
slides: { id: slideJson }, meta: docJsonWithoutSlides | null, removed: [id] }` (slide-granular: concurrent edits on
different slides both survive). The main window's store applies operations in its own undo history (merge keys prefixed
by the window number); selection, current slide, zoom and view stay per window. `lim-ew-close {host}` closes the second
windows of a main window that goes away; `lim-ew-bye {host, win}` when a second window closes. Desktop: `df_mirror_open
{ title, edit: "host=…&sid=…" }` opens it frameless (label `mirror-N`) with its own dialog windows.

**XPS / OpenXPS** (no document fields): pages are FixedPage markup from `vectorSvg()` (Path geometry `F1`/`F0`, solid /
Linear / RadialGradientBrush, Glyphs with `FontUri` to `/Documents/1/Resources/Fonts/<GUID>.odttf` — the TrueType /
OpenType file with its first 32 bytes XORed with the GUID bytes in reverse, content type
`application/vnd.ms-package.obfuscated-opentype`, Restricted License fonts never embedded — and ImageBrush resources);
parts without a vector form (video, 3-D, pattern fills, shadows, arrowheads, text without a usable font) are PNG pictures
of just that part. `xpsBytes(slides, { raster: true })` keeps the old one-picture-per-page form.

**.ppt animations and transitions** (no new fields; `core/src/ppt_anim.rs`, `core/src/ppt_pp10.rs`): import reads
`SlideShowSlideInfoAtom` (effect type / direction → `transition.effect` + `direction`, speed 0/1/2 → duration 1 / 0.75 /
0.5 s, fManualAdvance / fAutoAdvance + slideTime → `advance`) and the slide's `___PPT10` programmable tag: its
ExtTimeNodeContainer tree is turned into `p:timing` XML (TimeNodeAtom type par / seq / behaviour, duration, fill,
restart; TimePropertyList ids 9 presetID, 10 presetSubtype, 11 presetClass, 17 evtFilter, 19 grpId, 20 nodeType;
TimeConditionAtom object / event / id / delay; VisualShapeAtom shape ids; scale / rotation `by`) and read by
`pptx::timing::animations_from`; files without it use the shapes' legacy `AnimationInfoAtom` (entrance builds in
orderID order). Export writes the transition into `SlideShowSlideInfoAtom` (newer effects → the closest legacy one)
and converts the PPTX writer's `p:timing` into the binary tree (set, animEffect, anim with time/value/formula lists,
animScale, animRot, animClr; build groups renumbered per shape — readers drop a second effect sharing one;
`BuildListContainer` items; an effect none of whose behaviours can be written — motion path, media — is left out).

### Extension: macros

Macros (Developer menu): src/js/macros/{basicParser,basicLib,basicInterp,objectModel,jsMacro,macroRuntime,
macroWorker,macroHost,macroUi,macroRecorder,macroModel,macroList,macroIcons}.js; core/src/pptx/basic_project.rs (standard project compression).

```js
Doc.macros?: {                       // absent = no macros
  modules: [{ name,                  // unique, BASIC identifier rules
              lang: 'basic' | 'js',
              kind: 'standard' | 'class' | 'document',   // 'class' modules run (New, Class_Initialize/Terminate, Property procedures); 'document' modules are kept
              source,                // the code without the leading `Attribute VB_…` lines ('\n' line ends)
              attrs?: string[],      // BASIC: those Attribute lines (written back to vbaProject.bin)
              stream?: string }],    // BASIC: the module's stream name in vbaProject.bin
  vbaProject: mediaId | null,        // the original ppt/vbaProject.bin (bundle media, mime application/vnd.ms-office.vbaProject)
  projectName: 'VBAProject', codepage: 1252 }   // project name / Windows code page of the BASIC sources
Action (Extension: show) += { kind: 'macro', macro: 'Module.Name' | 'Name' }   // Action Settings › Run macro
```

* Import (`.pptm` `.ppsm` `.potm`, also `.pptx` carrying a project): the presentation relationship
  `http://schemas.microsoft.com/office/2006/relationships/vbaProject` → `ppt/vbaProject.bin` becomes media id `vbaProject`;
  every module of its `VBA/dir` stream arrives as `{ name, lang: 'basic', kind, source (Latin-1 text), raw (base64 of the
  decompressed source bytes), codepage, stream }`; the page decodes `raw` with the code page (normalizeMacrosDoc) and
  splits the Attribute lines. JavaScript modules come from the document stash (`doc.macros` minus BASIC modules).
  `_source.format` is `pptm` / `ppsm` / `potm` (slideshow / template flags as for ppsx / potx).
* Export: `pptm` / `ppsm` / `potm` use the macroEnabled main content types, write `ppt/vbaProject.bin`
  (Override `application/vnd.ms-office.vbaProject`) and the relationship above when there is a BASIC module. Each BASIC module
  should carry `encoded` (base64 of `Attribute` lines + CRLF source in the project code page; the page adds it in
  `macrosForFormat`). When every BASIC module equals the original project's module, the original bin is written unchanged;
  otherwise a new project (`PROJECT`, `PROJECTwm`, `VBA/_VBA_PROJECT` version 0xFFFF, `VBA/dir`, compressed module streams) is
  written. The stash keeps `doc.macros` (without `raw` / `encoded`) only for macro-enabled kinds; `pptx` / `ppsx` / `potx`
  drop `macros` entirely (the page asks first: "VB project" prompt). `.odp` / `.ppt` never carry macros.
* `.spch`: `doc.macros` in document.json, the bin as media (usedMedia includes `macros.vbaProject`).
* Settings: `macroSecurity` ('disableAll' | 'disableNotify' (default) | 'enableAll'), `macroTimeLimit` (s, default 30),
  `macroTrusted` ([{ key: 'path:<lower-case path>' | 'id:<doc id>', name, time }]).
* Shape elements written by `Shapes.AddPicture` without a size carry `_macroAutoSize: true` only until the editor
  measures the picture (never saved).

### Extension: exportdoc

File › Export… — HTML / DOCX / PDF / Markdown / pictures with one slide range. Code: `src/js/exportdoc/`
(`content.js`, `markdown.js`, `htmldoc.js`, `docx.js` are DOM-free; `pictures.js`, `exportDialog.js` run in the page).
**No document fields** (nothing to round-trip to PPTX). App setting `exportDoc` (not in the document) remembers the
dialog's options: `{ format: 'html'|'word'|'pdf'|'md'|'images', kinds: { html: 'document'|'player', word:
'document'|'handouts', pdf: 'slides'|'document'|'notes'|'handouts'|'outline' }, notes, slideNumbers, toc, wordToc,
frontMatter, pageBreaks, images: 'embed'|'files', content: 'text'|'slides', embedStyle: 'reference'|'inline',
imgFormat: 'png'|'jpeg'|'svg', maxWidth (px, 0 = none), scale, paper: 'a4'|'letter'|'a5'|'legal', orient, margins:
'normal'|'narrow'|'wide', handoutLayout, perPage, pdf: { bookmarks, tags, pdfa, comments, ink, quality }, imgType, quality,
textPdf }` (the range is never remembered).

* `deckContent(doc, slides, opts)` → `{ title, author, date, theme, size, slides: [{ id, number, title, titleRuns, hidden,
  section, blocks, notes, text, slidePic }] }`; blocks: paragraphs `{ t: 'p', level, list: null|'ul'|'ol', numStyle,
  start, number, align, runs }` (runs `{ text, b, i, u, s, sup, sub, href, slideRef, math }`), tables `{ t: 'table',
  cols, rows: [[{ t: 'cell', paras, colSpan, rowSpan, header } | { t: 'vcont', colSpan }]] }`, `{ t: 'math', latex }`,
  pictures `{ t: 'pic', req: 'media'|'element'|'slide', alt, w, h, file? }`. Reading order: top to bottom (8 px bands),
  then left to right; the title element is the heading; footer / date / number placeholders, lines and media are skipped;
  Diagram Graphic and drawn groups become one picture (alt = their text).
* `chooseSlides(doc, { range: 'all'|'current'|'selected'|'custom', text, picked, hidden, currentId, selection })` →
  `{ slides, numbers, errors }` (custom text via `printSetup.parseRange`; hidden slides are left out of All only).
* Reused: `designfile/exportsMore.pdfBytes(st)` takes `st.slides`, `extras/extrasExport.exportHandouts({ slides })`,
  `io/exporters.playerHtml` (exported), `io/printDoc.docSource` + `printPdf.sheetToJpeg` (document PDF, web),
  `io/printPages.buildSheets` (notes / handouts / outline PDF), `io/docPrint.openDocPrint(…, { pdf: true })` (desktop
  document PDF with selectable text).

### Extension: tts

Read aloud with a neural voice: slide show narration of the speaker notes, Play Notes, narrated movies, live recording.
Code: `src/js/tts/` (`text.js`, `catalog.js`, `wav.js`, `download.js`, `neural.js` are DOM-free and unit tested).
**No new document fields.** "Save Narration to Slides" writes the media package's existing `slide.recording`
(`{ media, video: null, duration, steps, ink: [], camera }`): `media` = a 16-bit mono PCM WAV (`audio/wav`, 44.1 kHz,
name `tts-narration-<slideId>.wav`), `duration` = the narration length in seconds (lead 0.3 s + clips + pauses + tail
0.6 s), `steps` = the build-click times in seconds (start of notes paragraph group 1, 2, …), and sets
`doc.settings.useRecordings = true` — so the PPTX round trip of recordings covers it (narration audio + slide timing).

* Runtime: **neural voice model** (66 M parameters) INT8 ONNX models as converted by sherpa-onnx
  (`csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11` — 31 languages, 145.3 MB; `…-supertonic-tts-int8-2026-03-06`
  — neural voice model 2, ko/en/es/pt/fr, 96.4 MB; 10 speakers F1–F5, M1–M5; 44.1 kHz) run by **onnxruntime-web 1.31.1** (WASM,
  one thread, `src/vendor/onnxruntime-web/`, MIT) in a module worker (`ttsWorker.js`) — the same code in WebView2 and the
  web build, offline once downloaded. `neural.js` ports the reference pipeline: NFKD text + language tags →
  `unicode_indexer.bin` ids → duration predictor → text encoder → N flow-matching steps of the vector estimator
  (`quality`) → vocoder, cut to the predicted length. Licences: model weights OpenRAIL-M (Supertone), example code MIT.
* Models are **not** shipped: `catalog.js` pins each file's size and SHA-256 (model-hub LFS id). Desktop: Rust
  `src-tauri/src/tts.rs` downloads into `<app data>/tts-models/<id>/` (`MYSPEECH_DATA_DIR` moves app data) with Range
  resume (`<file>.part`), cancel and `tts-download` progress events; commands `tts_models_dir`, `tts_model_info`,
  `tts_download`, `tts_download_cancel`, `tts_mark_installed` (writes `.manifest.json` after the page checked the
  SHA-256), `tts_delete`, `tts_delete_file`; files are read with `file_read`. Web: `download.js` + IndexedDB `msm-tts`
  (stores `parts`, `files`, `meta`), fetch with Range resume.
* App setting `tts` (not in the document): `{ on, engine: 'neural'|'system', model, lang: 'auto'|<code>, fallbackLang,
  voice (0–9), sysVoice, speed (0.5–2), pitch (system), volume (0–1), quality (3|5|8|10 steps), gap (s between paragraphs),
  source: 'notes'|'notesSlide'|'slide', noNotesWait (s, 0 = click), splitBuilds, autoDownload, baseUrl, highlight }`.
* Show: `narration.js` wraps `ShowEngine.armAuto` (inline show, Reading View, audience window): with narration on, the
  slide's plan (`text.planSlide`: notes paragraph i → build step min(i, steps − 1)) is read sentence by sentence, then
  `engine.next()`; T on/off, Shift+T pause, show commands `tts` / `ttsPause` / `ttsRecord`; state event `show-tts`
  `{ on, paused, engine, fallback, current: { slideId, step, kind, para, start, end, text } }` (presenter highlight).
  A slide with its own recorded narration plays that instead.
* Movie with Narration: `ttsUi.exportNarratedMovie` builds the recordings on a copy of the deck and renders it through
  `media/exportMedia.renderMovie` inside `withExportSource({ doc, media }, fn)`.

## 2. Bundle (page ⇄ core)

The page and the core exchange one binary *bundle*: the document JSON plus every media file.

```
"MSPB" | u32 version (1) | u32 jsonLen | json (UTF-8) | u32 count |
  count × ( u32 idLen | id | u32 mimeLen | mime | u32 dataLen | data )      — all u32 little endian
```

## 3. myspeech-core (Rust, `core/`)

Same code for the desktop (linked into src-tauri) and the web (wasm32, no wasm-bindgen).

| function | in | out |
|---|---|---|
| `pack_document(bundle)` | bundle | `.myspeech` zip: `mimetype` (stored, `application/x-myspeech`), `document.json`, `media/<id>`, `thumbnail.png` (from media id `__thumb`, optional) |
| `unpack_document(zip)` | `.myspeech` | bundle |
| `export_pptx(bundle)` | bundle | `.pptx` (OOXML PresentationML) |
| `import_pptx(pptx)` | `.pptx` | bundle |
| `detect_format(bytes)` | any file | `myspeech` \| `pptx` (also .ppsx/.potx) \| `odp` \| `encrypted` (password-protected OOXML) \| `ppt` \| `unknown` |
| `open_document(bytes, password?)` | any of the above | bundle (JSON has `_source`); errors `E_PASSWORD_REQUIRED…` / `E_PASSWORD_WRONG…` |
| `export_document(bundle, format, password?, seed)` | bundle | `pptx` \| `ppsx` \| `potx` \| `odp` \| `myspeech`; a password encrypts OOXML (MS-OFFCRYPTO Agile: AES-256-CBC, SHA-512, 100 000 spins, HMAC integrity, `\u{6}DataSpaces`, compound file) |

Formats: `.ppt` import (MS-PPT: persist directory, slides, OfficeArt shapes / groups / freeforms,
text runs and paragraph runs, BLIP store pictures, notes, hidden slides, slide size); `.odp`
import / export (ODF 1.3: shapes with enhanced paths, text boxes, pictures, tables, charts as
embedded chart objects, notes, transitions, custom shows, master page); charts carry an embedded
workbook (`ppt/embeddings/WorksheetN.xlsx`, `c:externalData`) and import falls back
to it when caches are missing. Standard Encryption (3.2/4.2) is decrypted too.

wasm ABI: `ms_alloc(len) -> ptr`, `ms_free(ptr, len)`, `ms_call(op, ptr, len) -> ptr` where the
result at `ptr` is `u32 status (0 ok / 1 error) | u32 len | bytes` (bytes = output or UTF-8 error
message); free it with `ms_free(ptr, 8 + len)`. `op`: 1 pack, 2 unpack, 3 export_pptx, 4 import_pptx,
5 open (input `u32 optsLen | opts JSON { password } | bytes`), 6 export (`u32 optsLen | { format,
password, seed (hex) } | bundle`), 7 detect (→ UTF-8 name).
The caller keeps ownership of the input buffer (free it with `ms_free(ptr, len)` after the call).
Desktop: `doc_open { path, password? }` opens every format; `doc_save` header `format` also takes
`ppsx` / `potx` / `odp`, header `password` encrypts.
JS side: `src/js/io/coreWasm.js` (`loadCore()` → `pack/unpack/exportPptx/importPptx/open/exportAs/detect`) and
`src/js/io/bundle.js` (`encodeBundle/decodeBundle`); `node scripts/build-wasm.mjs` rebuilds the wasm.

PPTX mapping clarifications (core behaviour the page can rely on):

* `.myspeech`: media ids are percent-encoded in `media/<id>` entry names; mime comes back from
  `doc.media[id].mime`.
* Gradient `angle` is the CSS angle (0 = to top, 90 = to right), as in render/fill.js.
* `lineHeight` ⇄ OOXML line spacing: `spcPct = lineHeight / 1.2` (OOXML "single" ≈ CSS 1.2).
* `adj` is written / read only for the corner family (`roundRect`, `round1Rect`, `round2SameRect`,
  `snip1Rect`, `snip2SameRect`: corner = adj × min(w, h), same as OOXML); other shapes export an
  empty `avLst` and import `adj: null`.
* Image `filters` are CSS factors (brightness / contrast 1 = unchanged, grayscale ≥ 0.5 → `a:grayscl`).
* Animation `direction` = the side an effect comes from (exit: goes to): `left`, `right`, `top`/`up`,
  `bottom`/`down`. Effects without an OOXML preset are exported as the nearest one (e.g. blur,
  typewriter → fade) and come back under that name.
* Transitions without an ECMA-376 1st-edition element (transform, cube, flip, doors, gallery, swap, rotate,
  reveal) are written as `mc:AlternateContent` (p14 / p159) with a plain fallback; durations use `p14:dur`.
* Run links: imported web links are plain URL strings (`run.link = 'https://…'`, as render/text.js
  uses them); slide / next / prev … links stay objects. Export accepts both forms.
* SVG images: PPTX needs a raster copy. If the bundle carries media `<id>#png`, the picture uses it
  with the SVG as `asvg:svgBlip`; otherwise an empty frame of the same size is written.
* `icon` elements export as PPTX icons: a picture with the SVG (`asvg:svgBlip`) and a PNG fallback blip, both made by `formats.forExport()` in the colour (`el._iconSvg`, `el._iconPng` base64; not stashed), `descr="myspeech:icon:<name>:<color>"` restores the icon on import (other SVG pictures import as images); without `_iconSvg` (bundles not prepared by the page) the old invisible rectangle with the same descr is written.
* Import: ids are new (`s…`, `e…`, `a…`), media become `m1`, `m2` …; a layout's own (non-placeholder)
  shapes are copied onto each slide as locked elements; slide-master shapes go to `doc.master.elements`;
  empty run properties are filled from the placeholder / master text styles (size, color, font).

## 4. Desktop (Tauri)

* Windows: `main`, `menu-overlay` (popup.html), `dialog-<id>` (dialogs moved into their own
  OS windows by dialogWindow.js), `audience` (show.html, full screen on the chosen display),
  `presenter` (presenter.html), help is a standalone dialog window.
* Commands: document open/save/export through core, recovery (autosave) files, recent files,
  fonts, monitors, printing / PDF (WebView2 PrintToPdf), DB library (`db.rs`: SQLite default,
  MySQL, MariaDB, PostgreSQL via sqlx; SQL Server via tiberius), AI HTTP proxy (`ai.rs`).
* The web build (`npm run web` → server.js) uses the wasm core, IndexedDB for the library and
  `fetch` for AI; server databases are desktop only.

### Tauri commands (page → `window.__TAURI__.core.invoke`)

Raw commands take the bundle / bytes as the invoke body (`invoke(cmd, u8, { headers })`, header
values URI-encoded) and/or answer with raw bytes (`tauri::ipc::Response`).

| command | args | result |
|---|---|---|
| `app_info` | – | `{ name, version, os, arch, tauri }` |
| `set_language` | `{ lang: 'ko'|'en' }` | – (Rust messages follow it) |
| `launch_file` | – | path given on the command line or `null` (once) |
| `doc_open` | `{ path }` | raw bundle (`.myspeech` unpacked, `.pptx` imported — by content) |
| `doc_save` | raw bundle, headers `path`, `format` (`myspeech`|`pptx`) | – (atomic write, previous file kept as `<name>.bak` for myspeech) |
| `file_read` | `{ path }` | raw bytes |
| `file_write` | raw bytes, header `path` | – |
| `recovery_save` | raw bundle, header `id`, `title` | – (app data `recovery/<id>.myspeech` + `.json` meta) |
| `recovery_list` | – | `[{ id, title, time, size }]` newest first |
| `recovery_load` | `{ id }` | raw bundle |
| `recovery_delete` | `{ id }` | – |
| `list_fonts` | – | sorted unique family names |
| `list_monitors` | – | `[{ index, name, x, y, w, h, scale, primary }]` (logical px) |
| `show_open` | `{ monitor, presenter, presenterMonitor }` | opens `audience` (show.html, full screen) and optionally `presenter` (presenter.html, maximized) |
| `show_close` | – | closes both, focuses main |
| `list_printers` | – | `{ printers, defaultPrinter, filePrinters, duplexPrinters (DeviceCapabilities DC_DUPLEX), direct }` |
| `print_direct` / `print_pdf` | `{ label: 'dialog-print-overlay', job, path? }`, job = `{ printer, copies, widthMm, heightMm, gray, color: 'color'\|'gray'\|'bw', collate, duplex: 'none'\|'long'\|'short' }` | WebView2 Print (copies, collation, two-sided, grayscale, printer by name, no system dialog) / PrintToPdf. macOS / Linux: `list_printers` says `systemDialog: true` and `print_direct` opens the OS print dialog for that window (`WebviewWindow::print`); `print_pdf` is Windows-only (the page makes a picture PDF) |
| `db_test` | `{ config }` | server version text |
| `db_create_database` | `{ config }` | – |
| `db_list` | `{ config, owner }` | `[{ id, title, owner, shared, revision, updated, slides, thumb }]` (own + shared, newest first) |
| `db_load` | `{ config, id }` | raw bundle (+ header-less; revision via `db_list`) |
| `db_save` | raw bundle, header `meta` = JSON `{ config, id, title, owner, shared, slides, thumb, baseRevision, force }` | `{ revision }`, or error text `conflict:<revision>` |
| `db_delete` | `{ config, id }` | – |
| `db_set_shared` | `{ config, id, shared }` | – |
| `ai_http` / `ai_cancel` | as MyConcept ai.rs (`on_line` Channel) | HTTP status |
| `window_place_save` | `{ x, y, width, height, maximized }` | – |
| `speech_start` | `{ lang: 'ko-KR'…, interim?: true }` | – (Windows: WinRT continuous dictation, `speech.rs`; other OS: error `unsupported`). Events: `speech-result` `{ text, final, lang }`, `speech-error` `{ message }` (missing language pack, speech privacy off, microphone), `speech-end`. Shared: show (subtitles), proof (Dictation, Coach) |
| `speech_stop` | – | – |
| `speech_check` | `{ lang }` | `{ ok, engine: 'windows'|'endpoint', message?, languages: [tag] }` — no microphone opened |
| `speech_transcribe` | raw audio body, headers `url`, `key`, `model`, `language`, `mime` | text — Whisper-compatible `POST …/v1/audio/transcriptions` (multipart), any OS |
| `live_start` / `live_stop` / `live_info` / `live_deck` / `live_event` / `show_open_path` | see Extension: show | Present Online / Remote, open a file or program |
| `live_event { kind: 'poll', json }` | see Extension: online | the poll the audience's phones see (GET /vote/poll); answers come back as the event `live-answer` |
| popup / dialog commands | as MyImageViewer main.rs | |

`config` = `{ kind: 'sqlite'|'mysql'|'mariadb'|'postgres'|'mssql', host, port, database, user, password, file }`;
SQLite with an empty `file` uses `<Documents>/MySpeechMaster/library.db`.

Events: windows talk over Tauri events — `show-cmd` (presenter/main → audience: goto, next,
prev, black, white, pen, end), `show-state` (audience → presenter/main: slide, build step, time).

## 5. Database library (save & share)

Tables (created on first use, the same in every database):

```
myspeech_decks  (id, title, owner, shared, revision, updated, slides, thumb, data, deleted)
myspeech_users  (name, color, seen)
```
`data` = base64 of the `.myspeech` zip; `shared`: 0 private, 1 everyone can open, 2 everyone can
edit. Saving checks `revision` (another person saved meanwhile → conflict: overwrite / save a copy).

## 6. AI

Settings › AI: provider `localAi` (local AI server, default; settings `localAiUrl` / `localAiModel`, `http://localhost:11434`, model list from `/api/tags`),
`openai` (OpenAI-compatible base URL + key), `claude` (Anthropic Messages API + key). Features:
generate a deck from a topic, rewrite / shorten / expand / translate / fix text, speaker notes,
summary, slide title ideas, chat panel. Desktop requests go through `ai_http` (no CORS).
