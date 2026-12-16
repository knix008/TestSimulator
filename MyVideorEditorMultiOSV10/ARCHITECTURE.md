# MyVideoEditor architecture

MyVideoEditor is a web page that edits video, with a set of tools beside the editor, plus a native host. The page (`index.html`, `src/`)
is plain ES modules with no bundler; Node.js only runs the scripts (serve, build, test, docs). The page runs unchanged in a browser (the web build) and in
the desktop app, where Tauri 2 shows it in the system WebView (WebView2, WKWebView, WebKitGTK).
Rust does only what a page cannot do: file dialogs and file I/O, the asset protocol for user media,
OS text to speech, windows, single instance, running FFmpeg, disc writing, and the installers. The heavy work (decoding,
compositing, encoding) is done by the WebView itself, with hardware help (WebCodecs, WebGL, media
elements). This keeps the executable small and the memory low.

## Layout

```
index.html            entry: styles, buildinfo.js, src/main.js
src/main.js           routes to app.js (main window), popup.js (?popup=kind) or viewer.js (?viewer=kind)
src/app.js            the main window: state, commands, menus, toolbar, panels, events, files, export
src/popup.js          every popup window (settings, about, confirm, menu, theme, …)
src/popup-video.js      the video popups (export, new video, text to speech, captions script, rendering, missing media)
src/viewer.js         the help document windows (user's guide, tutorial document)
src/popup-print.js    the print window of the help documents (printer, page setup, a laid-out preview)
src/print/            printing: printwin.js (page setup, page breaks), paginate.js (the document in sheets),
                      printhost.js (document window → main window → print window → render window),
                      render.js (the render window that prints the sheets with no dialog), print.css
src/domain/           pure data and rules (no DOM): testable under Node
  project.js            the project model, defaults, the .myvideo format (normalize, serialize, parse)
  timeline.js           editing: place, split, trim, move, delete/ripple, gaps, duplicate, paste, speed,
                        detach audio, snapping, transitions, what is visible/audible at a time
  document.js history.js the open project with undo/redo (JSON snapshots; live drags are one step)
  presets.js            filters, effects, transitions, text styles, animations, layouts, shapes, stickers,
                        backgrounds, overlays, music, sounds, fonts (Korean and English names)
  presets-audio.js      the library's music (8 genres) and sound effects (8 categories), 102 each, as recipes
  presets-text.js       text styles in 6 categories of 102 (looks × colours), merged into TEXT_STYLES
  presets-graphics.js   shapes (6 categories) and stickers (7: emoji and animated), merged into SHAPES/STICKERS
  presets-backgrounds.js  backgrounds in 6 categories of 120, and the user's own (custom) backgrounds
  silence.js            silence removal: loudness per window, quiet ranges, cuts with ripple
  fonts.js cliplabel.js   font kinds (the icon of a font option), a clip's preset name in the UI language
  credits.js qr.js      credits of online media; the QR code encoder for sharing
  templates.js samples.js  project templates and the sample projects (built in code)
  captions.js           SRT/VTT parse and write, caption clips, cues from a script
  keyframes.js          values that change over a clip's time (position, size, turn, opacity, volume):
                        evaluate with ease, add/remove, next/previous, fix-ups for trim, split, speed
  autocompose.js        automatic video: shots from media in a style, at a length, cut on the music's beat
  track.js motion.js    template tracking of an object, and what a path does to clips (keys, reframing, beat cuts)
  scenes.js beats.js    scene changes from FFmpeg's scores; beats and tempo from the sound
  lut.js                .cube and .3dl colour tables, packed into the project
  photo-ops.js stitch.js collage.js playback.js  photo repairs, scrolling screenshots, collages, player rules
  zip.js                .myvideoz packages (store writer, stored/deflate reader)
  settings.js recent.js shortcuts.js helpdocs.js
src/render/           drawing one frame
  compositor.js         a project at time t onto a 2D canvas: tracks back to front, transforms, crop,
                        layouts, opacity, fades, transitions, animations, chroma key, adjustments
  effects-gl.js         WebGL shader effects (blur, glitch, VHS, pixelate, …) on a clip's pixels
  graphics.js textdraw.js  generated backgrounds, shapes, stickers, text with outline/shadow/box
  graphics-more.js backgrounds.js  the generated shapes, emoji and animated stickers; patterns, scenes, textures
  areas.js sphere.js    blur / pixelate / spotlight / magnify areas; 360° views
  photo.js              the photo editor's picture: adjustments, filters, frames, objects
  mask.js               background removal: per-frame person masks applied to a clip's pixels
src/media/            media sources
  library.js            URLs of media (desktop asset URLs, web blobs from IndexedDB, generated audio),
                        thumbnails, film strips, waveforms, missing / unplayable tracking
  player.js             playback: a clock that drives the compositor and keeps <video>/<audio> in sync
  frames.js demux-mp4.js demux-webm.js  exact frames for export: demux + WebCodecs VideoDecoder
  audio.js              the mix (OfflineAudioContext): volumes, fades, speed, track mute
  synth.js              music and sound effects synthesized in code (the first presets)
  synth-kit.js          more instruments: plucked strings, FM, swept noise, formant voice, reverb, levelling
  synth-music.js        library music by genre (progressions, drums, bass, arpeggios, motif melodies)
  synth-sounds.js       library sound effects: one recipe per family, shaped by the variant
  synth-library.js synth-worker.js  an item's audio on demand, written in a worker
  recorder.js           screen / camera / both recording, camera photo and screenshot stills
  audiofx.js            sound clean-up on decoded audio: spectral noise gating, rumble cut, presence, compression
  soundfx.js            equaliser, voices, pitch, echo and room: the same nodes live and in the export
  stock.js              searching and downloading free online media (pictures, drawings, icons, videos, music, sounds)
                        with credits; PROVIDERS: libraries that ask for the user's own key
  live.js               live streaming: RTMP through FFmpeg (desktop), WHIP over WebRTC (anywhere)
src/ai/               AI features: pack.js (the downloaded models), worker.js (inference), voice.js (AI voices),
                      photo.js video.js noise.js (pictures, enlarging, noise),
                      store.js (cache), cues.js (captions from words), providers.js transport.js (AI servers:
                      Ollama by default, compatible /v1 servers, cloud APIs), features.js (the commands)
src/export/           export: exporter.js (frame loop, WebCodecs encoders, real-time fallback),
                      mp4.js webm.js (muxers), gif.js (quantizer + LZW), wav.js, bytes.js
src/convert/          conversions: formats.js (formats, codecs, presets), args.js (one set of FFmpeg argument lists),
                      engine.js (runs them: the FFmpeg program on the desktop, ffmpeg-worker.js with a WASM
                      core on the web), disc.js (DVD, Blu-ray and audio CD streams), disc-image.js disc-worker.js disc.wasm (DVD and
                      data images in the browser), disc-menu.js (disc menus), subtitles.js upscale.js browser-codecs.js
src/tools/            the tools, each a tab: index.js (registry), kit.js (Tool base and controls), converter.js,
                      recorder.js, capture.js, photo.js, player.js, burner.js, gallery.js, pdf.js (with pdf-side.js, pdf-view.js)
src/pdf/              the PDF tool's work: content.js runs.js (reading and changing a page's own drawing commands),
                      compose.js (writing the file), convert.js (to and from other formats), lib.js (loads the libraries),
                      qpdf-worker.js (passwords and repairs)
src/vendor/           libraries shipped as they are, each with its licence: pdf.js, pdf-lib, fontkit, qpdf, Nanum fonts
src/features/         clip-tools.js: following, reframing, repairs, scenes, beats, styles, blocks, LUT import;
                      clip-more.js: split screen, boomerang, logo, enhancement, backgrounds, levels; from-web.js (addresses,
                      subtitles); upload.js (video services and drives); people.js (faces in the gallery)
src/ui/               views: timeline.js, preview.js, library.js, inspector.js, startpage.js,
                      background.js (animated backgrounds), transition.js (3D screen change),
                      tutorial.js, startboard.js, dropdown.js, tooltip.js, dom.js
src/platform/         native.js (every call to Rust, and the web fallbacks), popups.js (PopupHost),
                      idb.js (IndexedDB), tauriapi.js, net.js (web services: through Rust on the desktop, fetch on the web),
                      shortcuts.js (global shortcuts)
src/i18n/             ko.js, en.js (same keys) and pairs/ (texts of the tools, both languages side by side)
src-tauri/            the Rust host: lib.rs (commands), ffmpeg.rs (find, download, run), desk.rs (folders, screen
                      and keys for the recorder), disc.rs (drives, burning), net.rs (requests, downloads, uploads),
                      login.rs (the sign-in answer of a service)
src-tauri/disc/       a crate of its own without system calls: UDF/ISO 9660, DVD-Video (dvd.rs) and Blu-ray (bd.rs on udf.rs) images with menus. The app
                      links it; `npm run wasm` also builds it for the browser (src/convert/disc.wasm)
scripts/              npm run …: dev, serve, web, build, test, shots, docs, icons, samples, clean
samples/              sample projects (ko/, en/) and media in many codecs (media/)
doc/                  the user's guide and tutorial (Korean and English, with pictures)
test/unit/            JS unit tests (node --test); test/static: packaging and texts; test/e2e: the real app
```

## Data model

A project (`.myvideo`, UTF-8 JSON: `{ format: "myvideoeditor", version, kind, saved, project }`) holds:

- `media` — the files used: kind (video/audio/image), name, `path` (desktop), `webId` (web,
  IndexedDB key) or `generated` (`music:<id>`, `sound:<id>`, `logo`), duration, size, hasAudio.
  Sample files are `sample:<file>`; packages use `package:<entry>` while being opened.
- `tracks` — ordered front to back; kind `visual` or `audio`; muted, hidden, locked, volume.
- `clips` — on a track: type (video, image, audio, text, shape, sticker, background, caption),
  `start`/`duration` on the timeline, `in`/`out` in the source, speed, reverse, transform (x, y,
  scale, rotation, opacity, flip, crop, fit), adjustments, effects, transition (from the clip
  before it on the same track), in/out animations, fades, volume, chroma key, text/shape/sticker/
  generator data, `linkId` (a video and its detached sound move together).
- `markers`, and the frame size, aspect, fps and background colour.

Every change goes through `VideoDocument.apply(label, fn)` (one undo step) or `begin` … `commit`
for live drags. `normalizeProject` repairs anything read from a file.

## Asset packs

A pack is written, not downloaded: `domain/packs.js` `makePack(theme, seed)` takes a theme (`pack-themes.js`), one of
its colour sets and a seed, and lists some forty items; `packBlock()` turns a drawn item into clips. The same theme and
seed always give the same pack, so a pack is kept as its id (`food-24323`) or, for the user's own, as a recipe in
`settings.packs.made`. `packsOfMonth()` picks the themes of a month. `domain/pack-file.js` reads and writes `.myvpack`
files (a ZIP of `pack.json` and media) and lists of packs on the web, and checks everything in them; packs from files
are in IndexedDB. `ui/packs.js` is the rail.

## Playback and export

The preview draws with the same compositor as export. While playing, frames come from
`HTMLVideoElement`s kept in sync with the clock (`player.js`). Export walks the frames one by one:
`frames.js` demuxes MP4/WebM and decodes the exact frame with WebCodecs (falling back to seeking a
media element), the compositor draws it, a `VideoEncoder` encodes it, and `mp4.js`/`webm.js` mux
the result with the audio mix (encoded with `AudioEncoder`). Where the encoders are missing, a
`MediaRecorder` records the canvas in real time. GIF and WAV are written in JS.

## Desktop host (src-tauri)

Commands are listed in `src-tauri/src/lib.rs`; `src/platform/native.js` is the only JS that calls
them. Large binary data crosses the IPC boundary as raw bodies (never JSON arrays). User media are
played through the asset protocol after `allow_media` adds the file to its scope. The release
profile is optimized for size, and WebView2 runs with one renderer process.

## Conversions and tools

A conversion is a list of FFmpeg argument lists built by pure functions (`convertSteps`, `joinArgs`,
`dvdArgs`), so the desktop program and the web core do the same thing and the tests can run them.
`readyEngine(app)` asks once before anything is downloaded. Tools extend `Tool` (`kit.js`): `render()`
draws into the tab's host, `on_<act>` answers a button with `data-act`, `option()` a control with
`data-opt`; `busy` keeps a tab from being closed without a question. Results go to the editor through
`sendToEditor`.

Writing a disc always asks first. Images are UDF/ISO 9660 made in Rust; Windows burns through IMAPI,
macOS and Linux through the system's own tools.

## Services

The app has no accounts of its own: uploads, live streaming and the subtitle search use the user's client ID,
token or key, kept in `settings.services`. Google and TikTok sign-ins use OAuth with PKCE and an answer to
`127.0.0.1` (login.rs); the browser uses a window answered by `src/login.html`. Uploads go in parts and go on
after a broken line. The tests speak to stand-ins on this computer (`test/e2e/mock-services.mjs`), never to the
services. `AI_MODELS=1 npm test -- web` also runs the cases that download the real models.

## Tests

`npm test` runs the categories js, package, rust, warnings, web (the web app in headless Edge or
Chrome) and desktop (a debug build of the real app, driven over the DevTools protocol, with its own
settings folder). `npm test -- web --only=tracking` runs the cases whose group or name has that text.
