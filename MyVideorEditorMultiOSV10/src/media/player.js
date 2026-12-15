// The preview: a clock, the media elements kept in step with it, and the frame drawn on a canvas.
// Video elements play their own sound (muted when the clip or its track is), sound clips play from
// <audio> elements. When paused, moving the playhead seeks the elements and redraws when they arrive.
//
// FrameSources is what the compositor asks for pictures; the exporter uses it with `exact` (every
// element is seeked to the frame and waited for), the preview without (whatever is showing now).
import { clipEnd, mediaOf, projectDuration, sourceTime } from '../domain/project.js';
import { frameAt } from '../domain/timeline.js';
import { volumeAt } from '../domain/keyframes.js';
import { seekVideo } from './library.js';
import { enhanceChain } from './audio.js';
import { hasSoundFx, soundChain } from './soundfx.js';

const DRIFT = 0.25; // seconds a playing element may drift before it is put back
const PRELOAD = 1.0; // seconds ahead that a coming clip is readied

export class FrameSources {
  constructor(library, project) {
    this.library = library;
    this.project = project;
  }

  /** The picture a clip shows at timeline time `t`: { image, width, height } or null. */
  frame(clip) {
    const media = mediaOf(this.project, clip);
    if (!media) return null;
    if (clip.type === 'image') {
      const img = this.library.image(media);
      return img ? { image: img, width: img.naturalWidth, height: img.naturalHeight } : null;
    }
    const video = this.library.video(clip, media);
    if (video.readyState < 2 || !video.videoWidth) return null;
    return { image: video, width: video.videoWidth, height: video.videoHeight };
  }

  /** The video clips drawn at `t` (transition partners included). */
  visibleVideos(t) {
    const out = [];
    for (const item of frameAt(this.project, t)) {
      for (const clip of [item.clip, item.partner]) if (clip && clip.type === 'video') out.push(clip);
    }
    return out;
  }

  /** Seeks every video drawn at `t` (but those in `skip`) to its exact frame and waits; loads pictures. */
  async prepare(t, skip = null) {
    const waits = [];
    for (const clip of this.visibleVideos(t)) {
      if (skip?.has(clip.id)) continue;
      const media = mediaOf(this.project, clip);
      if (!media) continue;
      const video = this.library.video(clip, media);
      if (!video.paused) video.pause();
      const local = Math.min(Math.max(t, clip.start), clipEnd(clip) - 1e-3);
      waits.push((async () => {
        if (video.readyState < 1) await new Promise((resolve) => { video.addEventListener('loadedmetadata', resolve, { once: true }); setTimeout(resolve, 10000); });
        // The preview uses the same element and may move it away in between: then once more.
        const at = sourceTime(clip, local);
        for (let i = 0; i < 4; i += 1) {
          await seekVideo(video, at);
          const end = Number.isFinite(video.duration) ? video.duration - 0.001 : at;
          if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - Math.max(0, Math.min(at, end))) < 0.02) break;
        }
      })());
    }
    // Pictures must be loaded too.
    for (const item of frameAt(this.project, t)) {
      for (const clip of [item.clip, item.partner]) {
        if (clip?.type !== 'image') continue;
        const media = mediaOf(this.project, clip);
        if (!media || this.library.image(media)) continue;
        waits.push(new Promise((resolve) => {
          const off = this.library.onChange((id) => { if (id === media.id) { off(); resolve(); } });
          setTimeout(() => { off(); resolve(); }, 10000);
        }));
      }
    }
    await Promise.all(waits);
  }
}

/**
 * What a media element cannot do alone: sound effects, the cleaned-up voice and a volume above 100 %.
 * An element that needs them once is played through Web Audio from then on.
 */
class PreviewSound {
  constructor() { this.nodes = new WeakMap(); this.ctx = null; }

  set(el, clip, volume) {
    const wanted = hasSoundFx(clip.audioFx) || clip.enhance || volume > 1;
    let entry = this.nodes.get(el);
    if (!wanted && !entry) return;
    if (!entry) {
      this.ctx ??= new AudioContext();
      entry = { source: this.ctx.createMediaElementSource(el), gain: this.ctx.createGain(), key: null };
      entry.gain.connect(this.ctx.destination);
      this.nodes.set(el, entry);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    entry.gain.gain.value = Math.max(1, volume);
    const key = JSON.stringify([clip.audioFx, clip.enhance]);
    if (entry.key === key) return;
    entry.key = key;
    entry.stop?.();
    entry.source.disconnect();
    let node = entry.source;
    if (clip.enhance) node = enhanceChain(this.ctx, node);
    const chain = hasSoundFx(clip.audioFx) ? soundChain(this.ctx, node, clip.audioFx) : { output: node, stop() {} };
    chain.output.connect(entry.gain);
    entry.stop = () => { chain.stop(); chain.output.disconnect(); };
  }
}

export class Player {
  /**
   * `draw(t)` paints the frame (the app owns the canvas and compositor), `onTime(t)` moves the playhead
   * in the UI, `onState(playing)` updates the play button.
   */
  constructor({ library, getProject, draw, onTime = () => {}, onState = () => {} }) {
    this.library = library;
    this.getProject = getProject;
    this.drawFrame = draw;
    this.onTime = onTime;
    this.onState = onState;
    this.time = 0;
    this.playing = false;
    this.loop = false;
    this.raf = 0;
    this.pending = 0;
    this.masterVolume = 1;
    this.sound = new PreviewSound();
    this.unwatch = library.onChange(() => { if (!this.playing) this.redraw(); });
  }

  get project() { return this.getProject(); }
  get sources() { return new FrameSources(this.library, this.project); }
  get duration() { return projectDuration(this.project); }

  /** Draws the frame at the current time again (after an edit). */
  redraw() {
    if (this.pending) return;
    this.pending = requestAnimationFrame(() => {
      this.pending = 0;
      if (!this.playing) this.syncPaused();
      this.drawFrame(this.time);
    });
  }

  play() {
    if (this.playing) return;
    const end = this.duration;
    if (end <= 0) return;
    if (this.time >= end - 0.02) this.time = 0;
    this.playing = true;
    this.clockStart = performance.now();
    this.timeStart = this.time;
    this.onState(true);
    const tick = () => {
      if (!this.playing) return;
      let t = this.timeStart + (performance.now() - this.clockStart) / 1000;
      if (t >= this.duration) {
        if (this.loop) { this.timeStart = 0; this.clockStart = performance.now(); t = 0; }
        else { this.time = this.duration; this.pause(); this.onTime(this.time); this.drawFrame(this.time); return; }
      }
      this.time = t;
      this.syncPlaying(t);
      this.drawFrame(t);
      this.onTime(t);
      this.raf = requestAnimationFrame(tick);
    };
    this.syncPlaying(this.time, true);
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.library.pauseAll();
    this.onState(false);
    this.redraw();
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  seek(t) {
    this.time = Math.max(0, Math.min(t, this.duration || 0));
    if (this.playing) { this.timeStart = this.time; this.clockStart = performance.now(); this.syncPlaying(this.time, true); }
    else this.redraw();
    this.onTime(this.time);
  }

  /** Steps by frames (±1) while paused. */
  step(frames) { this.pause(); this.seek(Math.round((this.time + frames / this.project.fps) * this.project.fps) / this.project.fps); }

  /** Paused: every visible video seeks to its frame (the draw follows on 'seeked'). */
  syncPaused() {
    const project = this.project;
    const sources = new FrameSources(this.library, project);
    for (const clip of sources.visibleVideos(this.time)) {
      const media = mediaOf(project, clip);
      if (!media) continue;
      const video = this.library.video(clip, media);
      if (!video.paused) video.pause();
      const local = Math.min(Math.max(this.time, clip.start), clipEnd(clip) - 1e-3);
      const target = sourceTime(clip, local);
      if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.001 && !video.seeking) video.currentTime = target;
      else if (video.readyState < 1) video.addEventListener('loadedmetadata', () => this.redraw(), { once: true });
    }
  }

  /** Playing: each clip that sounds or shows now plays at its speed in step with the clock. */
  syncPlaying(t, hard = false) {
    const project = this.project;
    const active = new Set();
    const visible = new Set(new FrameSources(this.library, project).visibleVideos(t).map((c) => c.id));
    for (const clip of project.clips) {
      if (clip.type !== 'video' && clip.type !== 'audio') continue;
      const media = mediaOf(project, clip);
      if (!media) continue;
      const track = project.tracks.find((tr) => tr.id === clip.trackId);
      const inside = t >= clip.start && t < clipEnd(clip);
      const shows = clip.type === 'video' && visible.has(clip.id);
      const soon = clip.start > t && clip.start - t < PRELOAD;
      if (!inside && !shows && !soon) continue;
      const el = clip.type === 'video' ? this.library.video(clip, media) : this.library.audio(clip, media);
      if (soon && !inside && !shows) {
        // Get the first frame ready before it is needed.
        if (el.paused && el.readyState >= 1 && Math.abs(el.currentTime - sourceTime(clip, clip.start)) > 0.05) el.currentTime = sourceTime(clip, clip.start);
        continue;
      }
      active.add(el);
      const local = Math.min(Math.max(t, clip.start), clipEnd(clip) - 1e-3);
      const target = sourceTime(clip, local);
      const silent = clip.muted || track?.muted;
      el.muted = Boolean(silent) || clip.reverse || !inside;
      const volume = volumeAt(clip, t - clip.start) * (track?.volume ?? 1) * audioFade(clip, t) * this.masterVolume;
      el.volume = Math.max(0, Math.min(1, volume));
      if (!el.muted) this.sound.set(el, clip, volume);
      if (clip.reverse || !inside || clip.speed > 16) {
        // No element plays backwards or faster than 16×: the frame is set each tick.
        if (!el.paused) el.pause();
        if (el.readyState >= 1 && !el.seeking) el.currentTime = target;
        continue;
      }
      const rate = Math.max(0.0625, Math.min(16, clip.speed));
      if (el.playbackRate !== rate) el.playbackRate = rate;
      if ('preservesPitch' in el) el.preservesPitch = true;
      if (el.readyState >= 1 && (hard || Math.abs(el.currentTime - target) > DRIFT * rate)) el.currentTime = target;
      if (el.paused) el.play().catch(() => {});
    }
    for (const map of [this.library.videos, this.library.audios]) for (const el of map.values()) if (!active.has(el) && !el.paused) el.pause();
  }

  destroy() {
    // One left watching would keep seeking the same videos to its own time.
    this.unwatch();
    this.pause();
    cancelAnimationFrame(this.pending);
  }
}

/** The sound fade multiplier of a clip at timeline time `t`. */
export function audioFade(clip, t) {
  const local = t - clip.start;
  let a = 1;
  if (clip.audioFadeIn > 0) a *= Math.min(1, Math.max(0, local / clip.audioFadeIn));
  if (clip.audioFadeOut > 0) a *= Math.min(1, Math.max(0, (clip.duration - local) / clip.audioFadeOut));
  return a;
}

