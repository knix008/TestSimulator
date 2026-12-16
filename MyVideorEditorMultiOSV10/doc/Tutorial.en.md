# MyVideoEditor Tutorial — your first video

Follow this tutorial to make a short video from start to finish in about 15 minutes: create a new video, add video and pictures, trim them, add a transition, a title, captions, music and effects, export an MP4 and save the project. It uses the sample media that come with the app (`samples/media`), so there is nothing to prepare. Every feature is described in the [user's guide](UsersGuide.en.md).

> There is also a tour inside the app: **Help › Tutorial** (F11). Press ▶ on the card at the bottom right to let it play by itself.

## 1. Make a new video

1. The app opens on the start page. Click **New video** under **Shortcuts** (or press Ctrl+N).
2. Name it `Travel diary`, pick the **16:9** ratio and **30** fps, and click **Create**.

![The new video window](images/en/newvideo.webp)

The editor opens: the library on the left, the preview at the top centre, the timeline below it and the properties panel on the right.

![The empty editor](images/en/tut-empty.webp)

## 2. Add media

1. Click **Import media** on the toolbar (Ctrl+I) and pick `h264-aac-720p30.mp4`, `vp9-opus-720p30.webm` and `still-1080p.png` from `samples/media` in the app's folder. You can also drag files onto the window.
2. The files appear as tiles in the **Media** library. Click **+** on each tile in turn: they are added one after another at the end of the timeline.

![Media on the timeline](images/en/tut-media.webp)

> You can also drag a tile to any time and track of the timeline. Clips on upper tracks show in front.

## 3. Trim and split

1. Click the first video clip on the timeline. It gets a highlighted border and its properties show on the right.
2. Drag its right edge to the left to about 6 seconds (trimming). If a gap opens before the next clip, **Clip › Close gaps** pulls it in.
3. Click the middle of the second video to move the playhead there and press **S**: the clip splits in two. Select the right part and press **Shift+Delete** (ripple delete): it is removed and the rest moves up.

![Splitting](images/en/tut-split.webp)

Made a mistake? Ctrl+Z undoes it.

## 4. A transition

1. Click **Transitions** on the library rail.
2. Select the second clip (right after the first one) and click **Dissolve**: the two clips now blend into each other. You can also drag a transition onto a clip on the timeline.
3. To put the same transition on every cut, click **Apply to all clips** in the **Transition** tab of the properties panel.

![A transition](images/en/tut-transition.webp)

> A transition shows only between two clips that touch on the same track.

## 5. A title

1. Move the playhead to the start (Home).
2. Click a big title style in the **Text** library: a text clip appears on a track above the video.
3. In the **Text** tab of the properties panel, change the text to `Island trip` and pick a colour and size. Drag the text in the preview to move it.
4. Pick an in animation in the **Animate** tab and the title flies in.

![A title](images/en/tut-title.webp)

## 6. Captions

1. Open the **Captions** library and click **From a script…**.
2. Paste `We walked along the sea. The wind was cool. We want to come back.` and click **Create**: each sentence becomes a caption, spread evenly over the video.
3. Edit the text right in the list; click a time to go there.

![Captions](images/en/tut-captions.webp)

## 7. Background music

1. In the **Audio** library, listen to a track with ▶ and click **+** on the one you like. It goes onto an audio track.
2. Select the music clip and, in the **Audio** tab, lower the volume to about 40 % and set **Audio fade out** to 2 seconds.
3. If the music is longer than the video, drag its right edge to the end of the video (snapping helps).

![Music](images/en/tut-music.webp)

## 8. Colour and effects

1. Select the picture clip, click a filter in the **Colour** tab and set its strength. Brightness, contrast and saturation are here too.
2. In the **Animate** tab, pick **Zoom in** as camera motion: the picture slowly moves closer (a Ken Burns effect).
3. Turn on an effect such as glow in the **Effects** tab. Click it again to turn it off.

![Effects](images/en/tut-effects.webp)

Press Space to play it from the start.

## 9. Export

1. Click **Export video** on the toolbar (Ctrl+E).
2. Pick **MP4**, **1080p** and **Medium** quality, click **Export** and choose where to save it.
3. The progress window shows the stage and the time left. When it is done, click **Open** to watch the result.

![Export](images/en/export.webp)

## 10. Save

**File › Save** (Ctrl+S) saves `Travel diary.myvideo`, so you can go on editing later. A project keeps only the paths of its media; to move it to another computer, use **File › Save as package…** to put the media into the same file (`.myvideoz`).

## Next steps

- Open the **Samples** on the start page to see how the 133 transitions, the text styles, green screen, picture in picture and vertical videos are made.
- **Record** captures the screen or the camera straight into your project.
- Select a clip with speech and press **Remove silences** in the **Audio** tab to cut every pause at once. **Reduce noise** and **Clean up voice** make the sound clean.
- Press the ◆ buttons in the **Clip** tab to add keyframes: position, size, rotation and opacity then change over time.
- **Captions › Make captions from speech…** listens and writes the captions for you. **Chroma key › Remove background** keeps the person without a green screen.
- **Media › Automatic video…** cuts the media you pick into a new video on the beat of the music.
- **Clip › Follow a movement** makes a text or a mosaic follow an object; **Scenes and beats** cuts to the music.
- Open the converter, screen recorder, photo editor, player, gallery and PDF editor from the **Tools** menu. The [user's guide](UsersGuide.en.md#tools) describes them.
- Pick titles, backgrounds and music from the new **Asset packs** of each month, or make your own there in your colours and words.
- Find free pictures, videos and music in **Online**, and send the finished video to your phone, or to YouTube, Google Drive or Vimeo, with **File › Share…**.
- Add a narration with the AI voices of **Text to speech…**, and put several videos on one screen with **Clip › Split screen…**.
- **Settings › Shortcuts** lists every keyboard shortcut.
