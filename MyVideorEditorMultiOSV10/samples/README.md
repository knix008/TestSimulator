# Samples

Sample projects and media for MyVideoEditor. The same projects are also on the start page
(**Samples** card); the files here open with **File › Open** (or a double-click once the app is
installed). Projects refer to the media as `sample:<file>`, so they work wherever the app is installed.

| Folder | Contents |
| --- | --- |
| `ko/` | The 20 sample projects with Korean titles and captions |
| `en/` | The same projects in English |
| `media/` | 24 small media files (16 MB in all) in many codecs and containers |

## Projects

| File | Aspect | What it shows |
| --- | --- | --- |
| `transitions.myvideo` | 16:9 | All 27 scene transitions, one after another |
| `textStyles.myvideo` | 16:9 | Titles, subtitles and lower thirds with in/out animations |
| `effects.myvideo` | 16:9 | Colour filters, special effects and motion effects |
| `graphics.myvideo` | 1:1 | Shapes, animated stickers and emoji |
| `musicVideo.myvideo` | 9:16 | A vertical music short: backgrounds, transitions and music |
| `brandPromo.myvideo` | 16:9 | A logo spot with brand colours and a lower third |
| `colorGrading.myvideo` | 16:9 | Six colour grades: warm, cool, high contrast, faded film, vignette |
| `motionTour.myvideo` | 16:9 | Every camera move (zoom, pan, Ken Burns) with entrance animations |
| `captionsShow.myvideo` | 9:16 | Spoken captions one line at a time, with a big title and emoji |
| `splitScreen.myvideo` | 16:9 | Four-up and side-by-side layouts |
| `codecTour.myvideo` | 16:9 | H.264, HEVC, VP8, VP9, AV1, MOV and AVI clips in a row |
| `greenScreen.myvideo` | 16:9 | Green screen (chroma key) over a background |
| `pictureInPicture.myvideo` | 16:9 | A transparent VP9 overlay and a small inset video |
| `photoStory.myvideo` | 4:5 | PNG, JPEG, WebP, BMP and GIF pictures with slow zoom and pan |
| `verticalShort.myvideo` | 9:16 | A vertical H.264 video with a speed change and captions |
| `audioMix.myvideo` | 16:9 | MP3, AAC, Opus, Vorbis, FLAC and WAV with fades and volume |
| `slowMotion.myvideo` | 16:9 | The 60 fps video at 1×, 0.5× and 0.25× |
| `quadVideo.myvideo` | 16:9 | H.264, HEVC, VP9 and AV1 playing side by side in a 2×2 grid |
| `reverseLoop.myvideo` | 16:9 | MOV and AVI clips forwards, then backwards |
| `beatSlides.myvideo` | 1:1 | Pictures cut to the beat of AAC music, with a marker on each beat |

## Media

Every video shows a running time code and frame number, so a wrong frame is easy to spot.

| File | Video | Audio | Size / length |
| --- | --- | --- | --- |
| `h264-aac-720p30.mp4` | H.264 High, 30 fps | AAC | 1280×720, 8 s |
| `h264-aac-1080p60.mp4` | H.264, 60 fps | AAC | 1920×1080, 5 s |
| `h264-vertical-9x16.mp4` | H.264, vertical | AAC | 720×1280, 6 s |
| `h264-aac.mov` | H.264 in QuickTime | AAC | 1280×720, 5 s |
| `hevc-aac-720p25.mp4` | HEVC (H.265), 25 fps | AAC | 1280×720, 6 s |
| `vp9-opus-720p30.webm` | VP9 | Opus | 1280×720, 6 s |
| `vp8-vorbis-360p30.webm` | VP8 | Vorbis | 640×360, 6 s |
| `av1-opus-360p24.webm` | AV1 | Opus | 640×360, 4 s |
| `av1-silent-360p24.mp4` | AV1 in MP4 | — | 640×360, 4 s |
| `vp9-alpha-overlay.webm` | VP9 with transparency | — | 640×360, 4 s |
| `greenscreen-h264.mp4` | H.264, green background | — | 1280×720, 6 s |
| `mpeg4-mp3.avi` | MPEG-4 Part 2 in AVI | MP3 | 640×360, 5 s |
| `prores-proxy.mov` | ProRes Proxy | — | 640×360, 3 s |
| `music-mp3.mp3` · `music-aac.m4a` · `music-opus.ogg` · `music-vorbis.oga` · `music-flac.flac` · `tone-pcm16.wav` | — | MP3 · AAC · Opus · Vorbis · FLAC · PCM | 20 s music, a tone |
| `still-1080p.png` · `still-4x3.jpg` · `still-4x5.webp` · `bars.bmp` · `animated.gif` | pictures | — | PNG · JPEG · WebP · BMP · animated GIF |

Which formats play depends on the system: the browser engine decides. Windows and macOS play
H.264, VP8, VP9 and AV1; HEVC needs the system's HEVC support. AVI (MPEG-4 Part 2) and ProRes
cannot be played by the browser engine. The editor marks such clips with a "can't play" badge
instead of failing, and the codec tour shows how that looks.

All media were made for this project from test patterns and synthesized sound (no recorded or
third-party material).
