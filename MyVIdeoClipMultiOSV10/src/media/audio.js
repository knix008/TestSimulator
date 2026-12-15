// The sound of the whole video for export: every clip with sound, at its place, speed, volume and
// fades, on tracks not muted, mixed in an OfflineAudioContext (faster than real time). "Enhance
// voice" cleans a clip with a low cut, a presence lift and a compressor.
import { clipEnd, mediaOf, projectDuration } from '../domain/project.js';

export const MIX_RATE = 48000;

/** A copy of a buffer played backwards (for reversed clips). */
function reversed(ctx, buffer) {
  const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    const src = buffer.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0, n = src.length; i < n; i += 1) dst[i] = src[n - 1 - i];
  }
  return out;
}

/** The clips that make sound in the export (with their media). */
export function soundingClips(project) {
  return project.clips.filter((clip) => {
    if (clip.type !== 'audio' && clip.type !== 'video') return false;
    if (clip.muted || clip.volume <= 0) return false;
    const track = project.tracks.find((tr) => tr.id === clip.trackId);
    if (track?.muted) return false;
    const media = mediaOf(project, clip);
    return Boolean(media) && media.hasAudio !== false;
  });
}

/**
 * Mixes the project's sound: returns an AudioBuffer (stereo, `rate`) or null when nothing sounds.
 * `range` { from, to } limits it to a part of the timeline. `onProgress(0…1)` while decoding.
 */
export async function mixProject(project, library, { rate = MIX_RATE, range = null, onProgress = () => {}, signal } = {}) {
  const from = range?.from ?? 0;
  const to = range?.to ?? projectDuration(project);
  const length = Math.max(1, Math.ceil((to - from) * rate));
  const clips = soundingClips(project).filter((clip) => clipEnd(clip) > from && clip.start < to);
  if (!clips.length) return null;
  const ctx = new OfflineAudioContext(2, length, rate);
  const master = ctx.createGain();
  master.gain.value = project.volume ?? 1;
  master.connect(ctx.destination);
  let done = 0;
  const byMedia = new Map();
  for (const clip of clips) {
    if (!byMedia.has(clip.mediaId)) byMedia.set(clip.mediaId, []);
    byMedia.get(clip.mediaId).push(clip);
  }
  for (const [mediaId, list] of byMedia) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const media = project.media.find((m) => m.id === mediaId);
    const buffer = await library.decode(media);
    library.release(mediaId);
    done += 1;
    onProgress(done / byMedia.size);
    if (!buffer) continue;
    let backwards = null;
    for (const clip of list) {
      const track = project.tracks.find((tr) => tr.id === clip.trackId);
      const source = ctx.createBufferSource();
      if (clip.reverse) backwards ??= reversed(ctx, buffer);
      source.buffer = clip.reverse ? backwards : buffer;
      source.playbackRate.value = clip.speed;
      let node = source;
      if (clip.enhance) node = enhanceChain(ctx, node);
      const gain = ctx.createGain();
      const volume = clip.volume * (track?.volume ?? 1);
      // Fades as gain automation in timeline time.
      const start = clip.start - from;
      const end = clipEnd(clip) - from;
      gain.gain.setValueAtTime(clip.audioFadeIn > 0 ? 0 : volume, Math.max(0, start));
      if (clip.audioFadeIn > 0) gain.gain.linearRampToValueAtTime(volume, Math.max(0, start + clip.audioFadeIn));
      if (clip.audioFadeOut > 0) {
        gain.gain.setValueAtTime(volume, Math.max(0, end - clip.audioFadeOut));
        gain.gain.linearRampToValueAtTime(0, Math.max(0, end));
      }
      node.connect(gain);
      gain.connect(master);
      // Where in the source the clip starts (reversed sources count from the end).
      const skip = Math.max(0, from - clip.start); // timeline seconds cut off at the front
      const offset = clip.reverse ? buffer.duration - clip.out + skip * clip.speed : clip.in + skip * clip.speed;
      const span = (clip.duration - skip) * clip.speed;
      if (span <= 0) continue;
      source.start(Math.max(0, start), Math.max(0, offset), span);
    }
  }
  const rendered = await ctx.startRendering();
  return rendered;
}

/** Voice clean-up: low cut at 90 Hz, a lift at 3 kHz, gentle compression and make-up gain. */
function enhanceChain(ctx, input) {
  const low = ctx.createBiquadFilter();
  low.type = 'highpass';
  low.frequency.value = 90;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3000;
  presence.Q.value = 0.9;
  presence.gain.value = 4;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.005;
  comp.release.value = 0.2;
  const makeup = ctx.createGain();
  makeup.gain.value = 1.6;
  input.connect(low);
  low.connect(presence);
  presence.connect(comp);
  comp.connect(makeup);
  return makeup;
}

/** Interleaves planar channels for encoders that want f32 interleaved frames. */
export function channelsOf(buffer) {
  return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
}
