# MySpeechMaster — Architecture

MySpeechMaster 1.0.0 is a presentation program (PowerPoint + Keynote feature set) for Windows, macOS,
Linux and the Web. The desktop app is a Tauri 2 shell; the GUI, popup and documentation style
follow MyImageViewerMutlOSV10.

```
MyPresentationMasterMultiOSV10/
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
    js/show        slide show engine (transitions, builds, magic move), presenter
    js/io          bundle format, file open/save, PPTX bridge, PDF/image/HTML/video export
    js/ai          AI providers (Ollama default, OpenAI-compatible, Claude) and AI features
    js/db          DB library (desktop: Rust; web: IndexedDB)
    wasm/          myspeech_core.wasm (built from core/ by scripts/build-wasm.mjs)
  doc/             UsersGuide(.en).md, Tutorial(.en).md, images/
  scripts/         build, test, icons, docs pictures
  tests/           unit / static / e2e
```

## 1. Document model (JSON)

All coordinates are CSS px at 96 dpi on the slide (16:9 = 1280 × 720). Font sizes are pt.
1 px = 9525 EMU. Colors are `#RRGGBB`, `#RRGGBBAA` or a theme reference `theme:<name>`
(`bg`, `text`, `title`, `accent1`…`accent6`, `link`).

```js
Doc = {
  format: 'myspeech', version: 1,
  id, title, author, created, modified,          // ISO strings for dates
  size: { w: 1280, h: 720, preset: '16:9' },      // '16:9' | '4:3' | '16:10' | 'a4' | 'custom'
  theme: Theme,
  master: { background: Fill, elements: Element[] },   // decoration shown on every slide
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
  doors gallery morph rotate swap blinds checker clock shape`
  (`morph` = Keynote Magic Move / PowerPoint Morph: elements with the same `name`, or
  the same id in a duplicated slide, tween position, size, rotation, opacity and colour.)

### Extension: text

Equations, text effects / WordArt, paragraph layout, merge shapes, edit points, alt text.
Implemented in `src/js/render/{math,textfx,pathBool}.js` (DOM-free) and `src/js/editor/text*.js`,
`equationEditor.js`, `selectionPane.js`, `editPoints.js`, `rulerText.js`.

**New element type `equation`**

```js
{ type: 'equation', latex: '\\frac{a}{b}', fontSize: 28 /* pt */, color: 'theme:text',
  display: true /* true = display style (limits above/below), false = inline style */,
  align: 'center' /* 'left'|'center'|'right' inside the box */, omml?: '<m:oMathPara …>' }
```
Rendered as MathML (`latexToMathML(latex, { display })` in `render/math.js`). OMML for PPTX:
`latexToOmml(latex)` (same module) returns `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath>…</m:oMath></m:oMathPara>`.
Exporters (`io/exporters.js` / `io/files.js` before handing the bundle to the core) attach
`el.omml = latexToOmml(el.latex)` to every equation element — `attachOmml(docCopy)` in the same
module does it for a whole document — so the pptx exporter only wraps it in
`mc:AlternateContent`/`a14:m` (fallback: a picture or `latexToText(latex)`). On import an `a14:m` equation
becomes an `equation` element whose `latex` comes from the OMML (or the fallback text).

**Element effects** (any element type: shape, text, freeform, image, icon, chart …; units px / deg)

| field | value |
|---|---|
| `shadow` | `{ kind: 'outer'|'inner'|'perspective', color, blur, dx, dy, skew?, scale? }` (`kind` missing = outer; `color` `#RRGGBBAA`; perspective: `skew` deg (kx), `scale` vertical factor, negative = falls forward / below — OOXML outerShdw sx/sy/kx with algn) — OOXML outerShdw / innerShdw |
| `glow` | `{ color, size }` (radius px) — a:glow rad |
| `softEdge` | number (radius px, 0 = none) — a:softEdge rad |
| `reflection` | `{ opacity 0..1 (start alpha), gap px (distance), size 0..100 (% of the height shown) }` — a:reflection stA/dist/endPos |
| `format3d` | `{ bevel: { kind, w, h } \| null, bevelB: { kind, w, h } \| null, depth: { size, color } \| null, contour: { size, color } \| null, material, lighting, lightAngle }` — a:sp3d + a:lightRig. `kind` = OOXML bevel preset: `circle relaxedInset cross coolSlant angle softRound convex slope divot riblet hardEdge artDeco`; `material` = OOXML prstMaterial: `matte warmMatte plastic metal darkEdge softEdge flat wireframe powder translucentPowder clear softmetal`; `lighting` = OOXML lightRig rig: `threePt balanced soft harsh flood contrasting morning sunrise sunset chilly freezing flat twoPt glow brightRoom`; `lightAngle` deg |
| `rot3d` | `{ preset, x, y, z, persp }` — PowerPoint's 3-D Rotation: `x` = X rotation (about the vertical axis, OOXML camera rot `lon`), `y` = Y rotation (about the horizontal axis, `lat`), `z` = Z rotation (`rev`), `persp` = perspective field of view in deg (0 = orthographic, OOXML `fov`); `preset` = OOXML camera preset name (`orthographicFront`, `isometricLeftDown`, `perspectiveRight`, `obliqueTopLeft` …, see `ROT3D_PRESETS` in render/textfx.js) |
| `alt` | `{ text, decorative: false }` — Alt Text (OOXML cNvPr `descr`, decorative = a16 decorative ext) |

**Freeform additions**: `fillRule: 'nonzero'|'evenodd'` (merged shapes and broken-apart paths use
`evenodd`), `text?: TextBody` (a merged shape keeps the first shape's text; rendered like a shape's text).
Path commands written by merge / edit points: absolute `M L C Z` only (0..1000 box).

**TextBody additions**

| field | value |
|---|---|
| `warp` | `{ kind, amount }` — WordArt Transform; `kind` = OOXML prstTxWarp name (`textPlain textArchUp textArchDown textCircle textButton textWave1 textWave2 textDoubleWave1 textInflate textDeflate textInflateTop textInflateBottom textDeflateTop textDeflateBottom textSlantUp textSlantDown textChevron textChevronInverted textTriangle textTriangleInverted textCanUp textCanDown textCurveUp textCurveDown textFadeRight textFadeLeft textFadeUp textFadeDown textCascadeUp textCascadeDown textRingInside textRingOutside textStop`), `amount` 0..1 (adj1 / 100000-scaled curvature, 0.5 = default) |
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
(`core/settings.js`, values checked by `core/startSettings.js`):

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

| field | type / values | PowerPoint |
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

`camera` element (Cameo / Keynote Live Video): `{ deviceId: '' (default camera), mirror: true, mask: 'ellipse'|null|preset,
radius, line, poster }` — live feed in edit / show, `poster` (or a placeholder picture) in thumbnails / export / print.
PPTX: export as a picture of `poster` with `descr="myspeech:camera"` (PowerPoint cameo XML is undocumented).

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
duration (s), steps: [s of each build click], ink: InkEvent[], cameo: { x, y, w (fractions of the slide), shape:
'ellipse'|'rect' } }`; InkEvent = `{ t, kind: 'stroke', id, color, width, highlighter, pts: [{x,y,t}] }` |
`{ t, kind: 'laser', color, pts }` | `{ t, kind: 'erase', id }` | `{ t, kind: 'clear' }` (slide px, s from slide start).
With `settings.useRecordings` the show plays the narration (`settings.playNarrations`, presenter key **M**
toggles live via `show-cmd { cmd: 'narration', on? }`), cameo and ink and advances after `duration`
(unless `transition.advance.after` is set). PPTX: narration as a slide `p:audio` + timing `advTm`.

Document: `soundtrack = { mode: 'off'|'once'|'loop', items: [media ids], volume }` (Keynote soundtrack),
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
| `pic.brightness`, `pic.contrast` | −100..100 (%) — PowerPoint Corrections (`a14:brightnessContrast bright/contrast` × 1000; legacy `a:lum bright/contrast` × 1000) |
| `pic.saturation` | 0..400 (%, 100 = unchanged) — `a14:saturation sat` × 1000 |
| `pic.temperature` | 1500..11500 K (6500 = unchanged; lower = cooler / bluer, higher = warmer) — `a14:colorTemperature colorTemp` |
| `pic.recolor` | `null` \| `{ kind: 'grayscale' }` (`a:grayscl`) \| `{ kind: 'sepia' }` \| `{ kind: 'washout' }` (PowerPoint: `a:lum bright=70000 contrast=-70000`) \| `{ kind: 'bw', level: 25|50|75 }` (`a:biLevel thresh` = level × 1000) \| `{ kind: 'duotone', color: 'theme:accent1'|'#RRGGBB', tone: 'dark'|'light' }` or `{ kind: 'duotone', dark, light }` (`a:duotone` with the two colours; dark = color mixed 72 % to black → color, light = color → 85 % to white) |
| `pic.transparentColor` | `{ color: '#RRGGBB', tolerance: 0..100 }` — Set Transparent Color (`a:clrChange` clrFrom = color, clrTo alpha 0) |
| `pic.transparency` | 0..100 (%) — picture transparency (`a:alphaModFix amt` = (100 − value) × 1000) |
| `pic.artistic` | `{ effect, amount: 0..100 }` — Artistic Effects; `effect` ∈ `marker pencilGrayscale pencilSketch lineDrawing chalkSketch paintStrokes paintBrush glowDiffused blur lightScreen watercolorSponge filmGrain mosaicBubbles glass cement texturizer crisscrossEtching pastelsSmooth plasticWrap cutout photocopy glowEdges` (OOXML `a14:artistic<Name>` with its first parameter scaled from amount) |
| `pic.alpha` | `[{ x, y, tolerance: 0..100, contiguous: true }]` — Keynote Instant Alpha seeds; x / y are fractions (0..1) of the whole uncropped picture; `contiguous: false` = every matching colour |
| `pic.bg` | `{ mask: mediaId, rect: { l, t, r, b }, keep: Stroke[], remove: Stroke[] }` — Remove Background. `mask` = grey PNG (≈ 320 px, white = keep, scaled to the picture with a soft edge); `rect` fractions outside which everything is background; strokes = `[x0, y0, x1, y1, …]` fractions (marks to keep / remove). OOXML `a14:imgEffect/a14:backgroundRemoval` (t/b/l/r × 1000 of rect, `a14:foregroundMark` / `a14:backgroundMark` from the strokes) |
| `picOut` | `{ media, key }` — derived bitmap: the whole uncropped picture with every `pic` setting applied (PNG when it has transparency, else JPEG), ≤ 2560 px (1600 px with an artistic effect). The renderer shows it while `key === picKey(e, theme.colors)`; otherwise the original with a CSS approximation until `picEngine.reconcile()` recomputes it. Exporters may write `picOut.media` as the blip when a setting has no OOXML form (e.g. Instant Alpha); the original stays in `media` |
| `picStyle` | id of the last applied Picture Style (`PICTURE_STYLES` in picStyles.js; informational, the style's look lives in the fields below) |
| `crop` | `{ l, t, r, b }` fractions; may be **negative** (Fit = the whole picture inside the box with empty margins) — OOXML `a:srcRect` (× 100000, negative allowed) |
| `mask`, `maskAdj` | crop to shape: any shapes.js preset id plus `round2DiagRect` / `snip2DiagRect` (drawn by picRender.js); `maskAdj` = adj values (OOXML `a:prstGeom` + `a:avLst`) |
| `line.compound` | `'dbl'|'thickThin'|'thinThick'|'tri'` (missing = single) — OOXML `a:ln cmpd`; picture borders are centred on the frame edge like PowerPoint |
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

Spelling, language, translation, accessibility, Designer, speech. Code in `src/js/proof/`
(DOM-free: `spellEngine.js`, `proofCore.js`, `a11yCore.js`, `coachCore.js`, `designer.js`,
`outlineImport.js`, `languages.js`; UI: `spell.js`, `reviewPane.js`, `spellPane.js`,
`lookupPane.js`, `designerPane.js`, `accessibility.js`, `speech.js`, `coach.js`, `proofDialogs.js`,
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
| `readingOrder` | `string[]` of top-level element ids in the order screen readers / Read Aloud read them; ids not in the list follow in z-order; missing or `[]` = z-order. Separate from the z-order (array order of `elements`), which it never changes. | PowerPoint's reading order *is* the `p:spTree` order, so it cannot be stored separately: on export either ignore it or (optional) write the shapes in reading order only when the slide has no overlapping shapes; on import leave it unset |
| `designerVariant` | id of the Design Ideas variant last applied (`'cards'`, `'side-panel'`, `'media-left'` …) — informational, to mark the current card | ignore |

**Element fields**

| field | value | PPTX |
|---|---|---|
| `alt` | `{ text, decorative }` — the same field as *Extension: text* (Alt Text); the checker and the Alt Text / Reading Order panes read and write it | `p:cNvPr/@descr`, a16 `decorative` |
| `designer` | `'decor'` = a shape added by a Design Ideas variant (bands, frames, number circles; removed when another variant is applied) · `'item'` = a bullet paragraph Design Ideas turned into its own shape (card / chevron; read back as bullets by the next variant); missing = ordinary element | ignore on export (they are ordinary shapes); not set on import |
| `captionsBurnedIn` | video only: `true` = the captions are part of the picture (the accessibility checker then does not ask for a `captions` track) | ignore |

Video captions themselves use *Extension: media*'s `captions` (media id of a WebVTT file);
Check Accessibility › "Insert captions" stores a `.vtt` (or `.srt`, converted) there.

**Settings** (not in the document): `settings.proof = { checkAsYouType, hideErrors, ignoreUpper,
ignoreDigits, checkNotes, docLang, customWords: [], designerAuto, dictationEngine:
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

Legacy PowerPoint comments (`p:cmLst`) have no replies / resolved state: export them as separate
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
  `iter` iterations, 32-byte hash. Not convertible to PowerPoint's `p:modifyVerifier` (SHA-512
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
resource, but Tauri's file association has no per-type icon, so Finder shows the app icon.

**Save = file (+ library)** (`db/savePolicy.js`): Save always writes the file (Save As without a
path). The same save also stores the deck in the library when `saveAlsoToDb` is on and a database is
configured (web: IndexedDB; desktop: SQLite, or a server with host + database) — a new row the first
time, then the bound row (`store.dbRef`) with the usual revision / conflict checks, encryption and
versions. With the setting off Save never writes the database, also not for a deck opened from the
library (it gets a file via Save As on its first save); the library copy is then marked older than the
file (`store.libStale`, status bar icon `#st-libstale` with a tooltip; a click runs Save to Library,
which clears it). The explicit "Save to Library" command and co-authoring AutoSave of decks shared
for editing are separate and unchanged. A library failure after the file save only shows a warning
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
| group `smartArt` | `{ kind: 'process'|'cycle'|'hierarchy'|'pyramid'|'matrix'|'venn'|'timeline'|'list', items: [text], layout: OOXML layout uniqueId }` — set on import of a SmartArt graphic frame (the drawing part's shapes are the group's children, editable as usual) | `dgm:relIds` + `ppt/diagrams/drawingN.xml` (dsp) |
| slide `comments[]` | collab threads; legacy export (`p:cmLst`, replies written after their parent); import reads legacy and modern (`p188`) comments with replies / `resolved` | |
| `_source` (transient) | `{ format: 'pptx'|'ppsx'|'potx'|'odp'|'ppt', encrypted, slideshow, template }` added by the core's `open`; `formats.takeSource()` removes it before the document is loaded (`.ppsx` starts the show, `.potx` opens untitled) | |

Fidelity: every element, slide and the document are also written as JSON into a private
`extLst` entry (`<p:ext uri="{6F7A1B52-3D9C-4E21-9A55-4D5953504545}"><msx:data
xmlns:msx="urn:myspeechmaster:ext:1">`), with `_mediaIds` (package path → original media id). Files
written by MySpeechMaster therefore come back exactly (every package's fields, ids, animations,
transition names…); PowerPoint ignores the entry and drops it when it saves, so its files use the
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
in `mc:AlternateContent` → `a14:m`, LaTeX text fallback; import converts OMML to LaTeX);
`camera` / `model3d` / other types without a PowerPoint part: a picture of `poster` (else an empty
frame) with `descr="myspeech:<type>"`; collab `properties` / `protection.final` /
`readOnlyRecommended` → `docProps/core.xml`, `app.xml` (`Manager`, `Company`, `TotalTime`,
`DocSecurity`), `custom.xml` (`_MarkAsFinal` + custom properties).

Native mapping, show / media / collab (core `pptx/timing.rs`, `export.rs`): full `p:timing` — every
catalog build / emphasis effect has a PowerPoint presetID/class/subtype (table in timing.rs;
Keynote-only effects use the nearest PowerPoint behaviour), click / with / after, delay, duration,
repeat (count, `indefinite` + `p:endCondLst` for click / slide), `rewind` (`fill="remove"`),
`smoothStart`/`smoothEnd` (`accel`/`decel`), after-effects (dim `p:animClr`, hide), click triggers
(`interactiveSeq`), text builds (`bldP build="p" bldLvl`, `p:txEl/p:pRg` units, `p:iterate wd|lt`),
chart builds (`bldGraphic`/`a:bldChart`), motion paths (`pathEditMode` fixed / relative), media
calls (`presetClass="mediacall"` play / pause / stop), `p:video`/`p:audio` media nodes (volume,
mute, loop, hidden when stopped), autoplay media; media-bookmark triggers (`p:tgtEl/p14:bmkTgt bmkName`, the whole `p:timing` in an `mc:AlternateContent` whose Fallback omits those sequences — as PowerPoint writes it; the media `p:ext` uri is `{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}`); slide `recording.media` → a hidden audio shape
played at slide start + `advTm`. Zoom elements →
`mc:AlternateContent` `pslz:sldZm` / `psez:sectionZm` (cId = slide `p14:creationId`, sections by GUID)
with a picture + `hlinksldjump` fallback; `model3d` (glb) → `am3d:model3d` (rot from `orbit`, camera
distance from `zoom`, `poster` raster) with a picture fallback; SmartArt groups of kind list /
process / cycle / hierarchy → native diagrams (data model + minimal layout / style / colour parts +
the group's shapes as the drawing part); modern comments (`modernComment_*.xml` + `authors.xml`,
replies, `status="resolved"`, position, shape anchors via `ac:deMkLst/ac:spMk` + the shape's `a16:creationId`, which every exported shape carries); the legacy `p:cmLst` copy is no longer written (PowerPoint 365 showed it as a second set of comments) but is still imported. SmartArt layout / style / colour parts are complete ECMA-376 definitions (`pptx/dgmdefs.rs`, uniqueIds default / process1 / cycle1 / hierarchy1 (hierarchy: hierChild / hierRoot algorithms with bent `conn` connectors, two levels with recursion); PowerPoint re-lays them out when nodes are added (verified via COM), quickstyle simple1, colors accent1_2).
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
  smoothStart: 0, smoothEnd: 0, bounceEnd: 0,   // s (PowerPoint accel / decel / bounce end)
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
  sound ↔ `p:stSnd`. Paths: PowerPoint stores motion paths relative to the slide size (`path="M 0 0 L 0.25 0.1 E"`);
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

Fill type `dynamic` (Keynote Dynamic Backgrounds, slide / master / theme background):
`{ type: 'dynamic', style: 'gradientFlow'|'waves'|'waveLine'|'bokeh'|'aurora'|'particles'|'blobs'|'mountains'|
'starfield'|'prism'|'ripples'|'rainbow'|'glow'|'gridLines', colors: [c1, c2, c3], speed: 1 }` — animated in the show
(render/dynamicBg.js), a still frame elsewhere. PPTX: no equivalent — export a picture fill of the still
frame (`dynamicCss`) and keep the fill in `descr`/extension so it comes back.

Keynote Live (desktop, src-tauri/src/live.rs): commands `live_start { passcode, port }` → `{ url, remoteUrl, pin, ip, port, viewers }`,
`live_stop`, `live_info`, `live_deck` (raw JSON `{ doc, media: [{ id, mime, b64 }] }`), `live_event { kind: 'state'|'ink'|'end', json }`;
event `live-cmd` (remote → main). `show_open_path { path }` opens a file / program with the OS (Action Settings).
Pages: `live.html` (viewer), `remote.html` (phone remote), transport `show/liveLink.js` (HTTP long poll, or
BroadcastChannel `myspeech-live` in the web build).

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
| `handoutOrder` | `'horizontal'`\|`'vertical'` | – (PowerPoint: Handout Master order) |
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

New element type **`attachment`** (PowerPoint "Insert Object … Display as icon"):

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
PowerPoint shows it as an embedded "Package" object (checked via COM). `_mediaIds` maps
`ppt/embeddings/oleObjectN.bin` → the attachment's media id. Import: every `p:oleObj` becomes an
`attachment` (Package → the packaged file and its name; other embeddings, e.g. Office documents → the part
itself), preview = the object's picture.

Picture elements (`type: 'image'`) gain **`original: mediaId | null`** (default `null`): when a picture had to be
converted to be drawn (EMF, WMF, TIFF, HEIC/HEIF, AVIF without engine support, JPEG XL, TGA, PSD, DDS, PCX,
PNM, camera RAW → embedded JPEG, CUR), `media` is the display copy (PNG, or JPEG for photos without
transparency) and `original` the file's bytes (mime `image/x-emf`, `image/x-wmf`, `image/tiff`, `image/heic`,
`image/jxl`, `image/x-tga`, `image/vnd.adobe.photoshop`, `image/vnd-ms.dds`, `image/x-pcx`,
`image/x-portable-anymap`, `image/x-raw`, `image/x-icon`). PPTX export should write `original` when PowerPoint
reads that format (EMF, WMF, TIFF — PowerPoint's own EMF/WMF round-trip) and `media` otherwise (implemented in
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
workbook (`ppt/embeddings/Microsoft_Excel_WorksheetN.xlsx`, `c:externalData`) and import falls back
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
* `lineHeight` ⇄ OOXML line spacing: `spcPct = lineHeight / 1.2` (PowerPoint "single" ≈ CSS 1.2).
* `adj` is written / read only for the corner family (`roundRect`, `round1Rect`, `round2SameRect`,
  `snip1Rect`, `snip2SameRect`: corner = adj × min(w, h), same as OOXML); other shapes export an
  empty `avLst` and import `adj: null`.
* Image `filters` are CSS factors (brightness / contrast 1 = unchanged, grayscale ≥ 0.5 → `a:grayscl`).
* Animation `direction` = the side an effect comes from (exit: goes to): `left`, `right`, `top`/`up`,
  `bottom`/`down`. Effects without a PowerPoint preset are exported as the nearest one (e.g. blur,
  typewriter → fade) and come back under that name.
* Transitions without a PowerPoint 2007 element (morph, cube, flip, doors, gallery, swap, rotate,
  reveal) are written as `mc:AlternateContent` (p14 / p159) with a plain fallback; durations use `p14:dur`.
* Run links: imported web links are plain URL strings (`run.link = 'https://…'`, as render/text.js
  uses them); slide / next / prev … links stay objects. Export accepts both forms.
* SVG images: PPTX needs a raster copy. If the bundle carries media `<id>#png`, the picture uses it
  with the SVG as `asvg:svgBlip`; otherwise an empty frame of the same size is written.
* `icon` elements export as PowerPoint icons: a picture with the SVG (`asvg:svgBlip`) and a PNG fallback blip, both made by `formats.forExport()` in the colour (`el._iconSvg`, `el._iconPng` base64; not stashed), `descr="myspeech:icon:<name>:<color>"` restores the icon on import (other SVG pictures import as images); without `_iconSvg` (bundles not prepared by the page) the old invisible rectangle with the same descr is written.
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
| `print_direct` / `print_pdf` | `{ label: 'dialog-print-overlay', job, path? }`, job = `{ printer, copies, widthMm, heightMm, gray, color: 'color'\|'gray'\|'bw', collate, duplex: 'none'\|'long'\|'short' }` | WebView2 Print (copies, collation, two-sided, grayscale, printer by name, no system dialog) / PrintToPdf |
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
| `live_start` / `live_stop` / `live_info` / `live_deck` / `live_event` / `show_open_path` | see Extension: show | Keynote Live / Remote, open a file or program |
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

Settings › AI: provider `ollama` (default, `http://localhost:11434`, model list from `/api/tags`),
`openai` (OpenAI-compatible base URL + key), `claude` (Anthropic Messages API + key). Features:
generate a deck from a topic, rewrite / shorten / expand / translate / fix text, speaker notes,
summary, slide title ideas, chat panel. Desktop requests go through `ai_http` (no CORS).
