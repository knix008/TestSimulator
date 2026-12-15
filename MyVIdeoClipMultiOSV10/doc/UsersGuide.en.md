# MyVideoClip User's Guide

MyVideoClip is a simple editor that turns video, music and pictures into a finished video: put them on the timeline, cut and join them, add transitions, text, captions, effects and music, and export. It works the same as a desktop app on Windows, macOS and Linux and in a web browser. New here? Follow the [tutorial](Tutorial.en.md), or choose **Help › Tutorial** (F11) in the app — it drives the app itself and shows every feature.

## The window

![The editor](images/en/editor.webp)

| Where | Name | What it does |
| --- | --- | --- |
| Top | Title row | App name, the **Start** button, the menus (File · Edit · Clip · Insert · View · Help), the project name, panel buttons, window buttons |
| Below it | Toolbar | Common commands: new · open · save · export, undo, import · record · text, split · delete · duplicate, aspect ratio · snapping, timeline zoom. At the right end: tutorial · theme · language · settings · about |
| Centre, very top | Tabs | One tab per open video. At the right end, **+** opens a new tab and **‹ ›** go to the previous · next tab |
| Left | Library | Picked with the icon rail: **Media · Record · Templates · Text · Captions · Graphics · Backdrops · Audio · Transitions · Brand** |
| Centre top | Preview | The frame at the playhead, with play buttons, time, volume and full screen |
| Centre bottom | Timeline | Tracks and clips. Click the ruler to move the playhead |
| Right | Properties | Settings of the selected clip (or the project), in tabs |
| Bottom | Status bar | Notices, save state, time, frame size, selection, timeline zoom, theme · language, clock |

Drag the borders between panels to resize them. Fold and unfold a panel with the panel buttons at the right of the title row (just left of minimize, or **View › Panels**) or with the panel's own fold button: at the top of the left panel's icon rail, at the top right of the right panel, and in the timeline's top-right corner. Folded, the left panel keeps its icon rail, the right panel a list of its tab names, and the timeline a thin bar with the unfold button.

### Tabs: several videos at once

![An empty tab](images/en/emptytab.webp)

Each video (project) opens in a tab of its own, so you can switch between videos while editing. Each tab keeps its own undo history, selection and playhead.

- **+** (Ctrl+Shift+T) opens an empty tab. In its middle are buttons for new video · open · template · import media · record screen · start page. You can also drop files on it.
- A new video, template, sample or file opens in the current tab if it is empty, else in a new tab. Opening a file that is already open goes to its tab.
- **‹ ›** (Ctrl+Shift+Tab · Ctrl+Tab) go to the previous · next tab. A tab's × (Ctrl+W) closes it, asking first when it has unsaved changes. Closing the last tab leaves an empty one.
- On quitting, every tab with unsaved changes is listed in one question.

## Start page

![The start page](images/en/start.webp)

The app opens on the start page: **Shortcuts** (new video, open, import, record, text to speech …), **New** (14 templates), **Samples** (12 projects) and **Recent** (files and folders). Move a card by its header and resize it by its corner. The moving background and the screen change effect are chosen below the cards. While editing, **Start** in the title row brings the start page back.

## New videos and projects

**File › New video…** (Ctrl+N) asks for a name, an aspect ratio and a frame rate.

![New video](images/en/newvideo.webp)

| Ratio | Size | Use |
| --- | --- | --- |
| 16:9 | 1920×1080 | Landscape video, presentations, video sites |
| 9:16 | 1080×1920 | Phone video, short vertical video |
| 1:1 | 1080×1080 | Square posts |
| 4:5 | 1080×1350 | Portrait posts |
| 4:3 · 21:9 · 2:3 | | Classic TV, cinema, portrait photo |

Change the ratio later with the ratio button on the toolbar or in the **Project** tab of the properties panel; clip positions follow the new frame.

- **File › Save** (Ctrl+S) writes a `.myclip` project. Media files are not copied — the project keeps their paths.
- **Save as template…** writes a `.myclipt`; opening it starts a new project.
- **Save as package…** writes a `.myclipz`: the project and every media file it uses, in one file — for moving a project to another computer.
- The desktop app **saves automatically** at the interval set in Settings › Video.
- If media files were moved or deleted, the **Missing media** window appears when the project opens. **Find** each file again, or pick a **folder** to find all files of the same names at once. Clips in a format the system cannot play get a badge in the preview; everything else can still be edited.

## Adding media

- **File › Import media…** (Ctrl+I), the import button of the **Media** library, or drag files onto the window. Dropped on the timeline, they go to that time and track.
- Video: MP4 · MOV · WebM · MKV … (H.264 · HEVC · VP8 · VP9 · AV1). Audio: MP3 · M4A/AAC · WAV · OGG · Opus · FLAC. Pictures: PNG · JPEG · WebP · GIF · BMP · AVIF · SVG.
- Click a media tile (+) to add it at the end of the timeline, or drag it where you want it. The filters at the top show only video, audio or pictures.

![Library — media](images/en/library-media.webp)

### Recording and voice

The **Record** library records the **screen**, the **camera**, the **screen and camera** (camera as a small inset) or **voice only**, with or without the microphone. The recording goes to your media and onto the timeline at the playhead.

**Text to speech…** reads text aloud with the system's voices and adds it as an audio clip (desktop app). Pick the voice and the rate.

## Editing on the timeline

![The timeline](images/en/timeline.webp)

- **Tracks** — upper video tracks show in front. The buttons in a track header mute, hide and lock it. Double-click a header to rename it; its context menu moves it up or down or deletes it. Drop a clip on the **Add track** row at the bottom to make a new track.
- **Select** — click a clip; Shift- or Ctrl-click adds more. Ctrl+A selects all.
- **Move** — drag a clip to change its time and track. If it would overlap another clip it goes to a free track. With snapping on (N) it snaps to clip edges, the playhead and markers; hold Alt to drag freely.
- **Trim** — drag either end. Video and audio cannot go past the source; pictures, text and shapes can be any length.
- **Split** — S (or Ctrl+B) at the playhead; only the selected clips when some are selected.
- **Delete** — Delete leaves a gap; Shift+Delete (**Ripple delete**) pulls the later clips in. **Clip › Close gaps** removes every gap of the track.
- **Duplicate · copy · paste** — Ctrl+D, Ctrl+C, Ctrl+V (pastes at the playhead).
- **Markers** — M adds a marker at the playhead. Double-click it to name it, drag it to move it.
- **Zoom** — Ctrl+wheel, Ctrl+= / Ctrl+-, Ctrl+0 to fit. The slider in the status bar works too.
- Undo Ctrl+Z, redo Ctrl+Y / Ctrl+Shift+Z.

## Preview

![The preview](images/en/preview.webp)

Space (or K) plays and pauses, ← / → steps a frame, Shift+← / → a second, Home / End go to the start or end, L loops, F is full screen. In the preview, click a clip to select it, drag to move it (it snaps to the centre), drag a corner handle to resize and the round handle on top to rotate (Shift: 15° steps). A lower preview quality (**View › Preview quality**) keeps playback smooth on slow computers; it does not change the export.

## Properties panel

Select a clip and the properties panel on the right shows the tabs for its kind. With nothing selected it shows the **Project** tab (name · ratio · frame rate · background colour · master volume · facts).

![Properties — clip](images/en/inspector-clip.webp)

| Tab | Contents |
| --- | --- |
| Clip | Layout (full · fit · picture in picture in four corners · left/right half), X/Y position, scale, rotation, opacity, fit (fill · fit · stretch), crop, rotate and flip buttons |
| Text | Text, style, font, size, weight, italic, upper case, colour, outline, shadow, background box, alignment, line width, letter spacing |
| Colour | 28 filters with strength, and 12 adjustments (brightness · contrast · saturation · exposure · temperature · tint · highlights · shadows · vignette · grain · sharpen · fade) |
| Effects | 22 effects such as blur, glow, glitch, RGB split, VHS, pixelate, halftone, kaleidoscope, wave and fisheye (several at once) |
| Speed | 0.1×–16×, reverse, split · freeze frame · detach audio |
| Audio | Volume (up to 400 %), mute, audio fade in and out, enhance voice |
| Fade | Picture fade in and out |
| Animate | 16 in and out animations with their length, camera motion (Ken Burns zoom and pan, shake, pulse) |
| Transition | 26 transitions from the previous clip, their length, **Apply to all clips** |
| Chroma key | Green screen: key colour, similarity, smoothness, spill removal |
| Shape | Fill colour, outline colour and width |

![Properties — effects](images/en/inspector-effects.webp)

### Transitions

A transition shows between **two clips that touch on the same track**. Pick one in the **Transitions** library to apply it to the selected clip, or drag it onto the later clip on the timeline. A small mark on the clip shows it has a transition.

### Green screen and picture in picture

Put a clip filmed in front of a green background on an upper track, open the **Chroma key** tab and turn on **Green screen**: the green turns transparent and the track below shows through. For a small inset, pick a corner in the layout of the **Clip** tab.

## Text and captions

Click or drag a style from the **Text** library (title · subtitle · lower third · callout …); edit the text by double-clicking it in the preview or in the properties panel. Ctrl+T adds plain text at the playhead.

**Captions** (the **Captions** library):
- **Add caption** — one caption at the playhead
- **From a script…** — paste a script; it is cut at sentences (or every few words) and spread over the whole video or the selected span
- **Import / export SRT · VTT**
- Click a time in the list to go there; edit the text right in the list.

![Captions](images/en/captions.webp)

## Graphics, backdrops, audio, brand

- **Graphics** — 24 shapes and 32 animated stickers
- **Backdrops** — 40 solid, gradient and moving backgrounds and 8 overlays (light leaks, film grain …)
- **Audio** — 10 music tracks and 16 sound effects. ▶ previews, + adds. They are all synthesized by the app, so you may use them freely. Importing audio files is here too.
- **Brand** — keep a logo, brand colours (up to 8) and a font; **Apply** gives your text the brand font and colours. + puts the logo in the top right corner.

![Library — audio](images/en/library-audio.webp)

## Export

**File › Export video…** (Ctrl+E) or the export button on the toolbar.

![Export](images/en/export.webp)

| Format | Contents |
| --- | --- |
| MP4 | H.264 video + AAC sound. Plays everywhere |
| WebM | VP9 video + Opus sound. For the web |
| GIF | A silent animated picture (up to 720p) |
| WAV | Sound only |
| PNG | The current frame (**Save frame**) |

Choose a resolution from 360p to 4K (2160p), a quality (low · medium · high), the frame rate and the range (all · the selected clips · between the first two markers); the expected size is shown. While it runs, a progress window shows the stage and the time left, and **Cancel** stops it. When it is done, open the file or its folder. Export uses the computer's hardware encoders and draws every frame exactly; where no encoder exists, it records in real time instead.

## Settings and appearance

- **Theme** — the palette button on the toolbar: system, several dark and light themes, custom (your own colours). Clicking the palette itself picks one at random.
- **Language** — 한국어 / English (the flag button, Ctrl+Shift+L)
- **Settings…** (Ctrl+,) — General, Appearance (theme · font · zoom), Start page, Screen change, **Video** (default ratio and fps, default lengths of pictures, text and transitions, snapping · ripple delete · waveforms · film strips, auto save, preview quality, export defaults) and the list of shortcuts

![Settings — video](images/en/settings.webp)

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Space / K | Play · pause |
| ← / → · Shift+← / → | One frame · one second |
| Home / End | Start · end |
| S · Ctrl+B | Split |
| Delete · Shift+Delete | Delete · ripple delete |
| Ctrl+C / X / V / D | Copy · cut · paste · duplicate |
| Ctrl+Z · Ctrl+Y | Undo · redo |
| M · N · L · F | Marker · snapping · loop · full screen |
| Ctrl+T · Ctrl+I · Ctrl+E | Text · import · export |
| Ctrl+N · Ctrl+O · Ctrl+S · Ctrl+Shift+S | New · open · save · save as |
| Ctrl+Shift+T · Ctrl+Tab · Ctrl+Shift+Tab · Ctrl+W | New tab · next tab · previous tab · close tab |
| Ctrl+= · Ctrl+- · Ctrl+0 | Timeline zoom in · out · fit |
| F2 · F11 · F1 | Rename clip · tutorial · about |

The full list is in **Settings › Shortcuts**.

## The web version

The browser version has the same screens and features. Imported media are kept in the browser's storage, so they are still there next time. Saving and opening use the files directly where the browser allows it, downloads otherwise. Text to speech needs the desktop app. The browser decides which codecs play and export.
