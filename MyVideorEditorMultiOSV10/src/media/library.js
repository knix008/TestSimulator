// The media behind the clips: where each file is served from (a URL), the elements that show it
// (one <video> per clip, so two clips of one file can show different moments), pictures, small
// thumbnails, filmstrips, waveforms and decoded sound. Everything is made on demand and cached, and
// big things (decoded sound) are dropped when they are not needed, to keep memory low.
//
// `resolve(media)` → Promise<string|null> is given by the app: an asset URL on the desktop, a blob URL
// on the web.

const THUMB_W = 160;
const STRIP_FRAMES = 12;
export const PEAKS_PER_SECOND = 50;

const once = (target, ok, fail = 'error', ms = 15000) => new Promise((resolve, reject) => {
  const done = (fn, value) => { clearTimeout(timer); target.removeEventListener(ok, onOk); target.removeEventListener(fail, onFail); fn(value); };
  const onOk = () => done(resolve, target);
  const onFail = () => done(reject, new Error(`media ${fail}`));
  const timer = setTimeout(() => done(reject, new Error('media timeout')), ms);
  target.addEventListener(ok, onOk);
  target.addEventListener(fail, onFail);
});

/** Waits until a video element shows the frame at `time` (seconds of the source). */
export async function seekVideo(video, time, ms = 8000) {
  const target = Math.max(0, Math.min(time, (video.duration || time + 1) - 0.001));
  if (video.readyState >= 2 && Math.abs(video.currentTime - target) < 0.0005 && !video.seeking) return video;
  const wait = once(video, 'seeked', 'error', ms);
  video.currentTime = target;
  try { await wait; } catch { /* a frame that cannot be shown stays the last one */ }
  return video;
}

/** What a file is: duration, size and whether it has sound (video, audio or picture). */
export async function probeUrl(url, kind) {
  const doc = globalThis.document;
  if (kind === 'image') {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await once(img, 'load');
    return { duration: 5, width: img.naturalWidth, height: img.naturalHeight, hasAudio: false };
  }
  const el = doc.createElement(kind === 'audio' ? 'audio' : 'video');
  el.preload = 'metadata';
  el.muted = true;
  el.src = url;
  await once(el, 'loadedmetadata');
  let duration = el.duration;
  if (!Number.isFinite(duration)) {
    // Some recordings (WebM from a recorder) say Infinity until the end is visited.
    el.currentTime = 1e9;
    await once(el, 'durationchange', 'error', 5000).catch(() => {});
    duration = Number.isFinite(el.duration) ? el.duration : 0;
  }
  const info = { duration, width: el.videoWidth || 0, height: el.videoHeight || 0, hasAudio: kind === 'audio' ? true : guessHasAudio(el) };
  el.removeAttribute('src');
  el.load();
  return info;
}

function guessHasAudio(video) {
  if (video.audioTracks) return video.audioTracks.length > 0;
  if (typeof video.mozHasAudio === 'boolean') return video.mozHasAudio;
  return true; // known after the sound is decoded (waveform)
}

/** The picture of a media kind from a file name or MIME type ('video' | 'audio' | 'image' | null). */
export function mediaKindOf(name = '', type = '') {
  // The extension wins: servers and file pickers often label a video .webm or
  // .mp4 as audio/*, and a container extension says more than a guessed MIME.
  const ext = String(name).toLowerCase().split('.').pop();
  for (const kind of ['video', 'audio', 'image']) if (MEDIA_EXTENSIONS[kind].includes(ext)) return kind;
  if (['ico', 'jfif'].includes(ext)) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('image/')) return 'image';
  return null;
}

export const MEDIA_EXTENSIONS = {
  video: ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', 'vob', '3gp', '3g2', 'wmv', 'flv', 'f4v', 'asf', 'mxf'],
  audio: ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba', 'wma', 'aif', 'aiff', 'ac3', 'amr'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'heic', 'heif', 'tif', 'tiff'],
};

/** Peaks (max |sample| per slot) of decoded channels: `perSecond` slots a second. */
export function peaksOf(channels, rate, perSecond = PEAKS_PER_SECOND) {
  const length = channels[0]?.length ?? 0;
  const step = Math.max(1, Math.floor(rate / perSecond));
  const out = new Float32Array(Math.ceil(length / step));
  for (let slot = 0; slot < out.length; slot += 1) {
    let max = 0;
    const end = Math.min(length, (slot + 1) * step);
    for (const ch of channels) for (let i = slot * step; i < end; i += 4) { const v = Math.abs(ch[i]); if (v > max) max = v; }
    out[slot] = max;
  }
  return out;
}

export class MediaLibrary {
  constructor({ resolve }) {
    this.resolve = resolve;
    this.urls = new Map(); // media id → url
    this.images = new Map(); // media id → HTMLImageElement
    this.videos = new Map(); // clip id → HTMLVideoElement
    this.audios = new Map(); // clip id → HTMLAudioElement
    this.thumbs = new Map(); // media id → data URL
    this.strips = new Map(); // media id → Promise<{ times, images }>
    this.peaks = new Map(); // media id → Promise<Float32Array|null>
    this.decoded = new Map(); // media id → Promise<AudioBuffer|null>
    this.missing = new Set(); // media ids whose file cannot be found
    this.listeners = new Set();
  }

  /** `fn(mediaId)` is called when something about a media item gets ready (picture, waveform). */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed(id) { for (const fn of this.listeners) fn(id); }

  async url(media) {
    if (!media) return null;
    if (this.urls.has(media.id)) return this.urls.get(media.id);
    const url = await this.resolve(media).catch(() => null);
    if (url) { this.urls.set(media.id, url); this.missing.delete(media.id); } else this.missing.add(media.id);
    return url;
  }

  /** Remembers a URL made elsewhere (an import or a recording). */
  setUrl(mediaId, url) { this.forget(mediaId); this.urls.set(mediaId, url); this.missing.delete(mediaId); }

  /** Forgets everything about a media item (after it is removed or relinked). */
  forget(mediaId) {
    const url = this.urls.get(mediaId);
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    this.urls.delete(mediaId);
    this.images.delete(mediaId);
    this.thumbs.delete(mediaId);
    this.strips.delete(mediaId);
    this.peaks.delete(mediaId);
    this.decoded.delete(mediaId);
  }

  /** The loaded picture of an image media item (null until loaded; `changed` fires then). */
  image(media) {
    let img = this.images.get(media.id);
    if (!img) {
      img = new Image();
      img.decoding = 'async';
      this.images.set(media.id, img);
      this.url(media).then((url) => {
        if (!url) return;
        img.onload = () => this.changed(media.id);
        img.src = url;
      });
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  /** The <video> of a clip (made once; sound plays from it in the preview). */
  video(clip, media) {
    let el = this.videos.get(clip.id);
    if (!el) {
      el = globalThis.document.createElement('video');
      el.preload = 'auto';
      el.playsInline = true;
      el.crossOrigin = 'anonymous';
      el.dataset.mediaId = media.id;
      this.videos.set(clip.id, el);
      const changed = () => this.changed(media.id);
      el.addEventListener('loadeddata', changed);
      el.addEventListener('seeked', changed);
      this.url(media).then((url) => { if (url) el.src = url; });
    } else if (el.dataset.mediaId !== media.id) {
      // The clip was relinked to another file.
      el.dataset.mediaId = media.id;
      this.url(media).then((url) => { if (url) el.src = url; });
    }
    return el;
  }

  /** The <audio> of a sound clip in the preview. */
  audio(clip, media) {
    let el = this.audios.get(clip.id);
    if (!el) {
      el = globalThis.document.createElement('audio');
      el.preload = 'auto';
      el.crossOrigin = 'anonymous'; // sound effects read it (Web Audio)
      el.dataset.mediaId = media.id;
      this.audios.set(clip.id, el);
      this.url(media).then((url) => { if (url) el.src = url; });
    } else if (el.dataset.mediaId !== media.id) {
      el.dataset.mediaId = media.id;
      this.url(media).then((url) => { if (url) el.src = url; });
    }
    return el;
  }

  /** Lets go of the elements of clips that no longer exist. */
  prune(project) {
    const ids = new Set(project.clips.map((c) => c.id));
    for (const map of [this.videos, this.audios]) {
      for (const [id, el] of map) {
        if (ids.has(id)) continue;
        el.pause();
        el.removeAttribute('src');
        el.load();
        map.delete(id);
      }
    }
    const media = new Set(project.media.map((m) => m.id));
    for (const id of [...this.urls.keys()]) if (!media.has(id)) this.forget(id);
  }

  /** Pauses every preview element. */
  pauseAll() { for (const el of [...this.videos.values(), ...this.audios.values()]) if (!el.paused) el.pause(); }

  /** A small picture of the media (the first second of a video), as a data URL. */
  async thumbnail(media) {
    if (this.thumbs.has(media.id)) return this.thumbs.get(media.id);
    const url = await this.url(media);
    if (!url) return null;
    let thumb = null;
    try {
      if (media.kind === 'image') {
        const img = new Image();
        img.src = url;
        await once(img, 'load');
        thumb = drawThumb(img, img.naturalWidth, img.naturalHeight);
      } else if (media.kind === 'video') {
        const video = globalThis.document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        video.crossOrigin = 'anonymous';
        video.src = url;
        await once(video, 'loadeddata');
        await seekVideo(video, Math.min(1, (video.duration || 0) * 0.1));
        thumb = drawThumb(video, video.videoWidth, video.videoHeight);
        video.removeAttribute('src');
        video.load();
      }
    } catch { thumb = null; }
    if (thumb) { this.thumbs.set(media.id, thumb); this.changed(media.id); }
    return thumb;
  }

  /** Pictures along a video for the timeline: { times, images: [canvas] } (made once per media). */
  filmstrip(media) {
    if (!this.strips.has(media.id)) {
      this.strips.set(media.id, (async () => {
        const url = await this.url(media);
        if (!url || media.kind !== 'video') return null;
        const video = globalThis.document.createElement('video');
        video.muted = true;
        video.preload = 'auto';
        video.crossOrigin = 'anonymous';
        video.src = url;
        try {
          await once(video, 'loadeddata');
          const duration = video.duration || media.duration || 1;
          const count = Math.max(2, Math.min(STRIP_FRAMES * 4, Math.ceil(duration / 2)));
          const times = [];
          const images = [];
          const h = 54;
          const w = Math.max(1, Math.round((h * video.videoWidth) / Math.max(1, video.videoHeight)));
          for (let i = 0; i < count; i += 1) {
            const t = (duration * (i + 0.5)) / count;
            await seekVideo(video, t);
            const c = globalThis.document.createElement('canvas');
            c.width = w; c.height = h;
            c.getContext('2d').drawImage(video, 0, 0, w, h);
            times.push(t);
            images.push(c);
          }
          return { times, images, aspect: w / h };
        } catch {
          return null;
        } finally {
          video.removeAttribute('src');
          video.load();
          this.changed(media.id);
        }
      })());
    }
    return this.strips.get(media.id);
  }

  /** The decoded sound of a media item (AudioBuffer), or null when it has none. Dropped by `release`. */
  decode(media) {
    if (!this.decoded.has(media.id)) {
      this.decoded.set(media.id, (async () => {
        if (media.kind === 'image' || media.hasAudio === false) return null;
        const url = await this.url(media);
        if (!url) return null;
        try {
          const bytes = await (await fetch(url)).arrayBuffer();
          const ctx = new OfflineAudioContext(2, 1, 48000);
          return await ctx.decodeAudioData(bytes);
        } catch {
          if (media.kind === 'video') media.hasAudio = false;
          return null;
        }
      })());
    }
    return this.decoded.get(media.id);
  }

  /** Drops decoded sound (it is large: a minute of stereo is 23 MB). */
  release(mediaId = null) { if (mediaId) this.decoded.delete(mediaId); else this.decoded.clear(); }

  /** Peaks for the waveform drawn in the timeline (kept; the decoded sound is not). */
  waveform(media) {
    if (!this.peaks.has(media.id)) {
      this.peaks.set(media.id, (async () => {
        const buffer = await this.decode(media);
        this.release(media.id);
        if (!buffer) { this.changed(media.id); return null; }
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        const peaks = peaksOf(channels, buffer.sampleRate);
        let max = 0;
        for (const v of peaks) max = Math.max(max, v);
        if (media.kind === 'video') media.hasAudio = max > 0.0005;
        this.changed(media.id);
        return peaks;
      })());
    }
    return this.peaks.get(media.id);
  }
}

function drawThumb(source, width, height) {
  if (!width || !height) return null;
  const w = THUMB_W;
  const h = Math.max(1, Math.round((THUMB_W * height) / width));
  const c = globalThis.document.createElement('canvas');
  c.width = w;
  c.height = Math.min(h, THUMB_W * 2);
  c.getContext('2d').drawImage(source, 0, 0, w, c.height);
  return c.toDataURL('image/jpeg', 0.78);
}
