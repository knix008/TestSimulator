# MyVideoEditor User's Guide

MyVideoEditor turns video, music and pictures into a finished video: put them on the timeline, cut and join them, add transitions, text, captions, effects and music, and export. It also brings [tools](#tools): a converter, screen recorder, photo editor, device capture, player, disc burner and gallery. It works the same as a desktop app on Windows, macOS and Linux and in a web browser. New here? Follow the [tutorial](Tutorial.en.md), or choose **Help › Tutorial** (F11) in the app — it drives the app itself and shows every feature.

## The window

![The editor](images/en/editor.webp)

| Where | Name | What it does |
| --- | --- | --- |
| Top | Title row | App name, the **Start** button, the menus (File · Edit · Clip · Insert · Tools · View · Help), the project name, panel buttons, window buttons |
| Below it | Toolbar | Common commands: new · open · save · export, undo, import · record · text, split · delete · duplicate, aspect ratio · snapping, timeline zoom. At the right end: tutorial · theme · language · settings · about |
| Centre, very top | Tabs | One tab per open video. At the right end, **+** opens a new tab and **‹ ›** go to the previous · next tab |
| Left | Library | Picked with the icon rail: **Media · Online · Asset packs · Record · Templates · Text · Captions · Graphics · Backdrops · Audio · Transitions · Brand** |
| Centre top | Preview | The frame at the playhead, with play buttons, time, volume, full screen and the timeline fold button |
| Centre bottom | Timeline | Tracks and clips. Click the ruler to move the playhead |
| Right | Properties | Settings of the selected clip (or the project); the icon rail at the right edge chooses the kind |
| Bottom | Status bar | Notices, save state, time, frame size, selection, timeline zoom, theme · language, clock |

Drag the borders between panels to resize them. Fold and unfold a panel with the panel buttons at the right of the title row (just left of minimize, or **View › Panels**). The left and right panels also have a fold button of their own: at the top of each one's icon rail. The button right of full screen in the preview controls, or Ctrl+J, folds and unfolds the timeline. Folded, a side panel keeps its icon rail, and the timeline is put away entirely.

### Tabs: several videos at once

![An empty tab](images/en/emptytab.webp)

Each video (project) opens in a tab of its own, so you can switch between videos while editing. Each tab keeps its own undo history, selection and playhead.

- **+** (Ctrl+Shift+T) opens an empty tab. In its middle are buttons for new video · open · template · import media · record screen · start page. You can also drop files on it.
- A new video, template, sample or file opens in the current tab if it is empty, else in a new tab. Opening a file that is already open goes to its tab.
- **‹ ›** (Ctrl+Shift+Tab · Ctrl+Tab) go to the previous · next tab. A tab's × (Ctrl+W) closes it, asking first when it has unsaved changes. Closing the last tab leaves an empty one.
- On quitting, every tab with unsaved changes is listed in one question.

## Start page

![The start page](images/en/start.webp)

The app opens on the start page: **Shortcuts** (new video, open, import, record, text to speech …), **New** (60 templates), **Samples** (10 feature tours and 10 media and codec projects) and **Recent** (files and folders). Move a card by its header and resize it by its corner. The moving background and the screen change effect are chosen below the cards. While editing, **Start** in the title row brings the start page back.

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

- **File › Save** (Ctrl+S) writes a `.myvideo` project. Media files are not copied — the project keeps their paths.
- **Save as template…** writes a `.myvideot`; opening it starts a new project.
- **Save as package…** writes a `.myvideoz`: the project and every media file it uses, in one file — for moving a project to another computer.
- The desktop app **saves automatically** at the interval set in Settings › Video.
- If media files were moved or deleted, the **Missing media** window appears when the project opens. **Find** each file again, or pick a **folder** to find all files of the same names at once. Clips in a format the system cannot play get a badge in the preview; everything else can still be edited.

## Adding media

- **File › Import media…** (Ctrl+I), the import button of the **Media** library, or drag files onto the window. Dropped on the timeline, they go to that time and track.
- Video: MP4 · MOV · WebM · MKV … (H.264 · HEVC · VP8 · VP9 · AV1). Audio: MP3 · M4A/AAC · WAV · OGG · Opus · FLAC. Pictures: PNG · JPEG · WebP · GIF · BMP · AVIF · SVG. Formats this computer cannot play (MPEG-2, WMV, HEIC …) are turned into a playable copy when imported.
- **File › Import from an address…** — paste the web address of a file or a shared link of a cloud drive; it is downloaded into your media.
- Click a media tile (+) to add it at the end of the timeline, or drag it where you want it. The filters at the top show only video, audio or pictures. Media used on the timeline carry a green ✓; files without a picture (audio, or a format this computer cannot draw) show their file type.
- **Automatic video…** — puts a video together from the media you pick. Choose a mood (lively · calm · story), a length (15 · 30 · 60 s or use everything), music and a title; a new project cut to the beat of the music opens in a **new tab**. The video you are editing is left alone.

![Library — media](images/en/library-media.webp)

### Free online media

The **Online** library finds pictures, drawings, icons, videos, music and sound effects you may use freely (English search words find the most). Icons of one colour come in the first colour of your brand kit. Click a result (+) or drag it onto the timeline: it is downloaded into your media with its creator, license and source, shown in the media tile's tooltip. When such media are in the project, the **Media** library offers **Copy credits** and **Add credits at the end** (a text clip at the end of the video). Check the license before you publish.

For pictures, drawings and videos, **Where to look** can be changed to Pexels or Pixabay. The first time, enter your own API key, free of charge from that site. It is kept on this computer only.

![Library — free online media](images/en/library-stock.webp)

### Asset packs

The **Asset packs** library holds sets of things that belong together in theme and colour. One pack has over forty: 6 titles, 2 intros, 4 name bars, 2 cards, an outro, 5 badges, 8 backgrounds, overlays, looks and transitions, 3 tracks of music and sound effects. The app draws and synthesizes all of them itself, so they open without the internet and are free to use in any video.

![Asset packs](images/en/library-packs.webp) ![What is in a pack](images/en/pack-open.webp)

| Shelf | What is there |
| --- | --- |
| Monthly | The 9 new packs of each month, those of the season first. Choose a month to see earlier ones |
| All | One pack for each of 32 themes: birthday, wedding, travel, games, news … |
| Liked | The packs you gave a heart |
| Mine | Packs you made, or opened from a file or an address |

Click a pack to see its items by kind. **+** adds one at the playhead; dragging puts it where you drop it. A look goes on the selected clips (or the one at the playhead), a transition on the selected clip. Change the words and colours of a title in the properties panel afterwards.

There are four ways to a pack of your own.

- **Make a pack** — choose a theme, four colours, a font and words; some forty items are made at once. You can also open another pack and press **In my colours**. **Other designs** chooses designs and music again for the same colours and words.
- **Make a pack with AI** — describe the video; the AI connected in Settings › AI chooses the colours, words and pictures. Only that text is sent.
- **Collect my own items** — saved blocks, your own backgrounds, and this project's media and colour tables (LUTs) as one pack.
- **Open a pack file · Get from an address** — open a `.myvpack` file somebody made (or drop it on the window), or get one from the web.

**Export as a file** saves any pack as a `.myvpack` file. To share several on the web, put a list like this beside them and pass on its address. The other person's app remembers the list, so packs you add later show up there.

```
{ "format": "myvideoeditor-packs", "name": "Our team's packs",
  "packs": [{ "name": "Spring event", "url": "spring.myvpack", "author": "Design" }] }
```

### Recording and voice

The **Record** library records the **screen**, the **camera**, the **screen and camera** (camera as a small inset) or **voice only**, with or without the microphone. **Camera photo** and **Screenshot** show a live preview; **Take** puts one picture at the playhead. The recording goes to your media and onto the timeline at the playhead.

**Text to speech…** makes an audio clip that reads text aloud. There are ten **AI voices**, five women and five men, that speak Korean, English, Spanish, Portuguese and French (on the web too). The language is taken from the text; you choose the rate and the quality. Their model (263 MB) is downloaded once, when first used. The desktop app can also use the voices installed on your computer.

![Text to speech](images/en/tts.webp)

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
| Text | Text, style (pick a category, then a preview tile), font (an icon for each kind, each name drawn in its font), size, weight, italic, upper case, colour, outline, shadow, background box, alignment, line width, letter spacing |
| Colour | 168 filters with strength, **automatic colour correction**, and 12 adjustments (brightness · contrast · saturation · exposure · temperature · tint · highlights · shadows · vignette · grain · sharpen · fade) |
| Effects | 78 effects such as blur, glow, glitch, RGB split, VHS, pixelate, halftone, kaleidoscope, wave and fisheye (several at once) |
| Speed | 0.1×–100×, reverse, split · freeze frame · detach audio |
| Audio | Volume (up to 400 %), mute, audio fade in and out, enhance voice, **Clean up sound** (remove silences · reduce noise · clean up voice) |
| Fade | Picture fade in and out |
| Animate | 16 in and out animations with their length, camera motion (Ken Burns zoom and pan, shake, pulse) |
| Transition | 133 transitions from the previous clip, their length, **Apply to all clips** |
| Chroma key | Green screen: key colour, similarity, smoothness, spill removal. **Remove background** (AI): keeps only the person, no green screen needed |
| Shape | Fill colour, outline colour and width |

![Properties — effects](images/en/inspector-effects.webp)

### Keyframe animation

Position, size, rotation and opacity in the **Clip** tab and volume in the **Audio** tab can change over time. Move the playhead and press the ◆ button beside a setting to add a keyframe there; once a setting has keyframes, moving its slider or dragging in the preview changes the keyframe at the playhead. ◀ ▶ go to the previous and next keyframe. In **Keyframes**, choose how the current keyframe moves (linear · ease in and out · hold), or **Remove all keyframes**. Yellow ◆ marks on the timeline clip show where the keyframes are. Splitting, trimming and speed changes keep keyframes in place.

### Follow an object, reframe automatically

Select a video clip, choose what to attach in **Clip › Follow a movement** (or the **Clip** tab of the properties panel), then draw a rectangle around the object in the preview. It is followed both ways from the playhead and its path becomes keyframes.

- **Blur · pixelate · spotlight · magnify** — hide a face or a number plate, or point out what matters.
- **Text · arrow** — stay above the object. **Attach the selected clip** works with the video and another clip (a sticker, a picture …) selected together.
- **Let the frame follow** — the view moves so that the object stays in the middle.
- **Reframe automatically** — puts a wide video into an upright frame (or the other way round): the frame is filled and follows what moves.

**Hide and highlight** areas can also be added without following (at the top of the Graphics library, or **Clip › Hide and highlight**); move and resize them in the preview.

![Hide and highlight](images/en/areas.webp)

### Repair a video

**Clip › Fix the picture** — **Stabilise**, **Remove video noise**, **Deinterlace** (old camcorder video) and **Make slow motion smooth** (makes the frames in between for a slowed clip). A treated copy of the part the clip plays takes its place; the original file is not changed, and Undo brings it back. These and scene detection use the [conversion engine](#conversion-engine).

**AI picture enhancement…** redraws the pictures with an AI model to make them clearer or 2× / 4× larger (best for short clips), and **Remove a logo or watermark** fills the place you box in from what is round it. **Cut off black bars** removes the bars above, below or beside a picture.

### Split screen, boomerang and repeat

- **Clip › Split screen…** — puts 2 to 9 selected clips on one screen. Choose the layout and the gap, and let them play at the same time.
- **Boomerang** adds a copy that plays backwards, and **Repeat…** plays a clip as many times as you say (**Clip › Speed**).

![Split screen](images/en/splitscreen.webp)

### Scenes and beats

- **Split at scene changes** — finds where the picture changes and splits the clip there.
- **Mark the beats** — puts a marker on every beat of the music. **Fit the selected clips to the beats** then moves the joins of the selected clips to the nearest beat, and **Split at the markers** splits at each marker.

![Beat markers](images/en/beats.webp)

### LUT, 360° and sound effects

- **LUT** — **Open a colour table** in the **Colour** tab takes `.cube` and `.3dl` colour tables; set the strength. The table is saved in the project.
- **360° video** — turn it on in the **Clip** tab to show 360° videos and pictures (2:1) as a normal view or a small planet. Drag in the preview to look around; direction and field of view can have keyframes.
- **Sound effects** — in the **Audio** tab: a 10-band equaliser, changed voices (phone, radio, megaphone, robot, underwater, deep, high …), pitch, echo and room. You hear them while playing.
- **Light up the words** — the words of a text or caption light up in the order they are spoken, as colour, fill, box or underline (**Text** tab).

Point at a filter, effect, animation or transition to see it in the preview before you choose it.

![Properties — 360° and more](images/en/inspector-more.webp)

### Copy a style, keep a block

**Copy look and sound** (Ctrl+Alt+C) and **Paste the look** (Ctrl+Alt+V) carry colours, effects, animations and text looks to other clips; the sound settings can be pasted on their own. **Save as a block** keeps the selected clips together under **My blocks** in the **Templates** library, ready for any video. With the **Blade tool** (B) on, a click on the timeline cuts right there.

### Clean up sound

Select a clip with sound and use **Clean up sound** in the **Audio** tab (or the **Clip** menu, or the right-click menu).
- **Remove silences** — finds quiet stretches (below −40 dB for more than 0.6 s), cuts them out and closes the gaps, keeping a short breath around the words. Linked video and sound are cut too.
- **Reduce noise** — lowers steady noise such as hum and hiss.
- **Clean up voice** — noise reduction, plus a rumble cut, clearer speech and an even level.

Noise reduction and voice clean-up make a new, clean WAV file and use it for the clip. The original file is not changed, and Undo brings the old sound back.

![Properties — audio and sound clean-up](images/en/inspector-audio.webp)

### Transitions

A transition shows between **two clips that touch on the same track**. Pick one in the **Transitions** library to apply it to the selected clip, or drag it onto the later clip on the timeline. A small mark on the clip shows it has a transition.

### Green screen and picture in picture

Put a clip filmed in front of a green background on an upper track, open the **Chroma key** tab and turn on **Green screen**: the green turns transparent and the track below shows through. For a small inset, pick a corner in the layout of the **Clip** tab.

## Text and captions

Click or drag a style from the **Text** library; edit the text by double-clicking it in the preview or in the properties panel. Ctrl+T adds plain text at the playhead.

**Captions** (the **Captions** library):
- **Add caption** — one caption at the playhead
- **From a script…** — paste a script; it is cut at sentences (or every few words) and spread over the whole video or the selected span
- **Import / export SRT · VTT**, or export the words alone as TXT
- **Find subtitles online…** — looks in a subtitle service (OpenSubtitles) by the title and a fingerprint of the file. You need your own free API key; the video itself is never sent
- Click a time in the list to go there; edit the text right in the list.

![Captions](images/en/captions.webp)

Text styles come in 6 categories of 102 (612 in all): titles · subtitles and captions · lower thirds and name tags · social and calls to action · decorative · quotes and handwriting. Pick the category in the list at the top.

![Library — text](images/en/library-text.webp)

### AI features

- **Make captions from speech…** (the Captions library, the **Clip** menu) — listens to the selected clip or the whole mix and makes captions. Language: automatic or one of 99. The first time, the AI pack (a speech recognition model, about 115 MB, or a more accurate one of about 280 MB) is downloaded once; after that everything runs on this computer, without the internet.
- **Remove background** — the switch in the properties panel's **Chroma key** tab. Keeps the person in videos and pictures and makes the background transparent. Videos are analysed at 10 frames a second, which takes a while on long clips.
- **Change the background…** (**Clip › Person and background**) — keeps the person and puts a blur, a picture or video, a moving backdrop or one colour behind.
- **Translate captions with AI…**, **Write a script with AI…**, **Suggest a title with AI…** — use the AI server connected in **Settings › AI**.

In **Settings › AI**, choose the server to connect to. The default is **Ollama** on this computer (`http://127.0.0.1:11434`); a compatible server (a `/v1` address and key) or a cloud service can be chosen too. For each, enter the address, key and model (**Load list** fetches them from the server) and press **Test connection**. Captions from speech can also use the server's speech recognition instead of the AI pack. Keys are never saved in project files.

![Settings — AI](images/en/settings-ai.webp)

## Graphics, backdrops, audio, brand

- **Templates** — 60: intros, social, promotion, recipes, news, sports, weddings, real estate, education, gaming, music, travel, holidays, podcasts and more. **File › New from template** groups them in 6 menus. The 32 **ready-made blocks** in the same place (intros, name bars, end screens …) go in at the playhead as they are.
- **Graphics** — 612 shapes in 6 categories (basic shapes · polygons and stars · arrows · callouts and banners · frames and badges · symbols) and 792 stickers in 7 (smileys and people · animals and nature · food · travel and places · activities and objects · symbols and signs · animated). Small buttons, six to a row; the name shows in the tooltip. Search by name in the box at the top.
- **Backdrops** — solid colours · gradients · patterns · moving · nature and textures · overlays, 120 each. **New background** under **My backgrounds** at the top makes your own solid, linear or radial gradient, pattern or moving background, with colours, angle, scale and speed; edit or delete it later.
- **Audio** — 1,530 music tracks in 15 genres (upbeat pop · calm ambient · cinematic · electronic · acoustic and piano · retro · corporate · hip-hop and lo-fi …) and 816 sound effects in 8 categories. Click a category header to open it; search by name in the box at the top. ▶ previews, + adds. All are synthesized by the app when used, so you may use them freely. Importing audio files is here too.
- **Transitions** — 133

![Library — graphics](images/en/library-graphics.webp) ![Library — backdrops](images/en/library-backgrounds.webp)

- **Brand** — keep a logo, brand colours (up to 8) and a font (an icon for each kind of font); **Apply** gives your text the brand font and colours. + puts the logo in the top right corner.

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

### Sharing

**File › Share…** (or **Share** in the window when an export finishes) — the desktop app shares the exported video with phones and computers on the **same network**. **Share on the local network** shows a link and a QR code; point a phone camera at the QR to download it. Only that one file is offered, read-only, until **Stop sharing** or until the app closes. The web version uses the system share sheet where it can, otherwise a download. **Send project package** makes a `.myvideoz` and shares it the same way.

![Sharing](images/en/share.webp)

### Sending to video services and drives

**YouTube · Google Drive · Vimeo · TikTok** in the Share window (TikTok in the desktop app) send the exported file to your own account. Set the title, description, tags and who can see it; it starts as **private**. Large files go in parts, and a broken connection goes on from where it stopped.

The app has no account of its own with these services, so the first time you enter **your own client ID or access token**, made on the service's developer site. Follow the note in the window and its **Where to get it** button. You sign in to Google and TikTok in your web browser. Keys and sign-ins are kept only in the settings on this computer; see, change or remove them in **File › Accounts and keys…**.

> YouTube may lock videos as private when they come from a project it has not reviewed. A video sent to TikTok is finished from the notification in the TikTok app.

## Tools

Beside the editor there are eight tools, each in a tab of its own. Open them from the **Tools** menu, the tools button on the toolbar, the start page or an empty tab. **Send to the video editor** hands a result straight to the editor.

### Converter

![Converter](images/en/tool-converter.webp)

Changes video, sound and pictures into other formats. It reads and writes more than 230 file extensions and has 135 presets for phones, televisions, game consoles and the web.

1. Put files in with **Add files** and pick a preset or a file type on the right.
2. Set the size by quality, bit rate or **target file size**. **No re-encoding** only changes the container, without loss.
3. In the **Edit** tab, cut, crop, turn, stabilise, deinterlace, reduce noise, change colours and volume, burn in subtitles or add a logo for each file; **Apply to all** copies the edit to the others.
4. Press **Convert**. With **Join into one** on, all files become one.

**AI enlargement** makes small pictures and videos 2×, 4× or 8× larger and draws the detail in (videos take long). The **subtitle** button finds subtitles online to burn in or save as a file, and **Import from an address** takes a file straight from the web.

### Screen recorder

![Screen recorder](images/en/tool-recorder.webp)

Records the screen (all of it, a window or an area you drag), the camera or sound. Computer sound and microphone are saved together or apart, the camera can sit on top as a small picture, and you can draw with pen, arrows and shapes while recording. There is a countdown, a **scheduled start**, and an automatic stop by length or file size. **Screenshot**, **Copy a screenshot** and the **Scrolling screenshot**, which joins a long page, are here too. Highlighting the pointer and showing keys need the desktop app.

- **Schedule** — once, every day, or on the days of the week you pick. The app has to be running.
- **Game mode** — records the screen lightly at a high frame rate.
- **Shortcuts** (desktop) — start and stop (F9), pause (F10) and screenshot (F8) work while you use another program. You can change the keys.
- **Live streaming** — sends the screen and camera to YouTube, Twitch, Facebook or another RTMP or WebRTC (WHIP) server, and can save a file as well. Enter the stream key from the service's live page. A web browser can only stream to services that take WHIP.

### Photo editor

![Photo editor](images/en/tool-photo.webp)

| Button | What it does |
| --- | --- |
| Adjust · Filters | **Auto enhance**, sliders for brightness, contrast, temperature and more, filters and effects |
| Restore | AI upscaling 2× and 4×, noise removal, sharpening blurry photos, scratches of old photos, colour for grey photos |
| Erase | Remove an object painted with the brush or lasso, spot healing, clone stamp |
| Portrait | Smooth skin, teeth, red eyes, eye size, reshape, make-up, hair colour |
| Background | Keep the people or the object; the rest becomes transparent, blurred, another picture or a colour |
| Crop · Insert · Frame | Shapes (passport photos too) and straightening, resizing, text, stickers, shapes, pictures, frames |

**Make a collage** arranges up to nine photos in many layouts. **Hold to see the original** at the bottom compares. The AI features download their model once, on first use, and then work on this computer.

### PDF editor

![PDF editor](images/en/tool-pdf.webp)

Drop a PDF on the window or open it in the tool. Photos, texts and documents dropped together become one PDF.

| Button | What it does |
| --- | --- |
| Edit | Click a line of the page to change it; move, replace or delete pictures. The old content really leaves the file |
| Text · Picture · Shape · Pen | New text, photos, boxes, arrows and lines, handwriting |
| Mark · Stamp · Note · Link | Highlight, underline or strike out text, stamps (your own words too), notes |
| Sign | Draw, type or take a signature from a photo, keep it and place it |
| Form | Fill in text fields, check boxes and choices |
| Black out | Turns the page into a picture, so that what is covered is gone from the file |
| Pages | Reorder, turn, delete, duplicate, blank pages, pages of other files, split, crop, page numbers and watermarks |
| Save and convert | Make it smaller, passwords and limits on printing and copying, to pictures (PNG · JPEG), Word, text or HTML, print |

A protected file asks for its password. Everything happens on this computer. Turning Word, Excel or PowerPoint files into PDF with their layout needs LibreOffice on the computer; without it only the text of a `.docx` is taken. Text of scanned pages is not recognized (no OCR).

### Device capture

![Device capture](images/en/tool-capture.webp)

Saves what comes in from a capture device or webcam (video tapes, camcorders). It can deinterlace, reduce noise, set the picture shape, stop by itself, and **split into scenes** when saving.

### Player

![Player](images/en/tool-player.webp)

Formats the browser cannot play are converted on the fly. It has a playlist (saved as M3U), subtitle files with a delay, a choice of sound track, an equaliser, speed, A-B repeat, picture saving, picture in picture, and it resumes where you left off.

### Disc burner

![Disc burner](images/en/tool-burner.webp)

Makes data discs, DVD video, Blu-ray video and audio CDs. The desktop app burns them or makes an ISO file, writes an ISO file to a disc, copies a disc to an ISO file, and erases rewritable discs. You are always asked before a disc is written.

**Blu-ray video** — makes a full HD disc for Blu-ray players: H.264 at up to 25 Mbit/s with AC-3 sound in stereo or 5.1. *Like the first video* picks the picture by itself (1080p at 24, 1080i at 25 and 29.97, 720p at 50 and 59.94 frames a second). The videos of the list are shared with *DVD video*, so the same films can go on either disc.

**Disc menu** — pick a theme and a menu is made with a picture button for each video (or for each chapter of a single one). Change the titles, add a background picture and music, and check it in the preview. The menu button of the remote control comes back to it. A disc can also start playing at once, without a menu.

A web browser cannot use a disc drive, so it gives you an ISO file (BIN + CUE for an audio CD).

### Gallery

![Gallery](images/en/tool-gallery.webp)

Add folders to see their photos and videos by date. There are favourites, albums, a name search, **Find duplicates** and a slideshow; make a collage or a **slideshow video** of the selected items. Your files are never moved or deleted.

**People** — **Find faces** looks for the faces in your photos and videos and groups them by person. Give people names, join a person who was split in two with **Same person**, and take out a wrong picture with **Someone else**. Faces are looked for on this computer only; **Forget faces** removes everything that was found.

### Conversion engine

Converting, repairing, finding scenes and discs use FFmpeg. The desktop app uses the FFmpeg on your computer, or asks and downloads one. The web version downloads FFmpeg for browsers (31 MB) on first use; the desktop app is much faster with large files. See and change it in **Settings › Conversion engine**.

![Settings — conversion engine](images/en/settings-engine.webp)

## Settings and appearance

- **Theme** — the palette button on the toolbar: system, several dark and light themes, custom (your own colours). Clicking the palette itself picks one at random.
- **Language** — 한국어 / English (the flag button, Ctrl+Shift+L)
- **Settings…** (Ctrl+,) — General, Appearance (theme · font · zoom), Start page, Screen change, **AI** (the AI server to connect to, the AI pack), **Video** (default ratio and fps, default lengths of pictures, text and transitions, snapping · ripple delete · waveforms · film strips, auto save, preview quality, export defaults) and the list of shortcuts

![Settings — video](images/en/settings.webp)

## The guide windows and printing

**Help › User's guide** and the **tutorial document** open in windows of their own (in the web version too: a new window, not a tab). The bar at the top has the chapter list, find in the document (Ctrl+F), **text size** (− / % / +, Ctrl+= · Ctrl+- · Ctrl+0), Korean and English, **Print** (Ctrl+P) and Open in browser. In a narrow window the button names turn into icons, so the bar stays one row.

**Print** opens a print window of its own.

- **Printer**: pick one of this computer's printers, the number of copies, and colour or black and white.
- **Page setup**: paper (A4, A5, B5, Letter and others, or your own size), orientation, scale, and margins (normal, narrow, wide, or your own top, bottom, left and right in mm).
- **Header and footer**: the title, the title and date, the page number, or page / total, with their position and "not on the first page".
- **Pages**: all, or pages such as `1-3, 5`.
- The **preview** on the right shows the pages as they will print. **Print** sends them straight to the chosen printer with no dialog; **Save as PDF** writes the same pages to a PDF file.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Space / K | Play · pause |
| ← / → · Shift+← / → | One frame · one second |
| Home / End | Start · end |
| S · Ctrl+B · B | Split · blade |
| Ctrl+Alt+C · Ctrl+Alt+V | Copy style · paste style |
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

## Downloaded components

This open software and these models are not part of the program; each is downloaded, after asking, when its feature is first used. Your files are processed on this computer only.

| Name | Used for | Licence |
| --- | --- | --- |
| FFmpeg | Conversions and repairs | GPL / LGPL |
| Whisper (base, small) | Captions from speech | MIT |
| MODNet | Keeping the person in videos | Apache-2.0 |
| ormbg | Keeping the object in photos | Apache-2.0 |
| Real-ESRGAN | Photo upscaling | BSD-3-Clause |
| DeOldify | Colour for grey photos | MIT |
| LaMa | Removing objects | Apache-2.0 |
| Supertonic 2 | AI voices | OpenRAIL (not for posing as someone or deceiving) |
| YuNet | Finding faces in the gallery | MIT |
| SFace | Grouping faces by person | Apache-2.0 |
| RNNoise models | AI noise removal | Not copyrighted · BSD-3-Clause |

### PDF parts that come with the app

| Name | Used for | License |
| --- | --- | --- |
| pdf.js | Showing PDFs | Apache-2.0 |
| pdf-lib · fontkit | Writing PDFs, embedding fonts | MIT |
| qpdf | Passwords, repairing damaged files | Apache-2.0 |
| Nanum Gothic · Nanum Myeongjo | Korean letters in PDFs | SIL OFL 1.1 |

## The web version

The browser version has the same screens and features. Imported media are kept in the browser's storage, so they are still there next time. Saving and opening use the files directly where the browser allows it, downloads otherwise. Burning on a disc drive, the voices installed on the computer, pointer and key effects, global shortcuts, RTMP streaming and sending to TikTok need the desktop app. So do files at addresses that refuse other web pages. The browser decides which codecs play and export.
