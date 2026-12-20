// The sequence's sound: decoding the clips, playing along with the timeline, and the mix that goes into a video file.
import { mixSound, soundStrips } from '../core/stripfx.js';
import { isNewSequence } from '../core/sequencer.js';
import { atSceneVolume, mixSpeakers, sceneAudio, speakerVoices, speakersKey } from '../core/speakersound.js';
import { SPEAKERS } from '../core/stripsound.js';

const decoded = new Map(); // clip id → promise of { rate, channels } or null

async function decode(clip) {
  try {
    const bytes = await (await fetch(clip.dataUrl)).arrayBuffer();
    // An offline context decodes without asking for a speaker.
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    // A sound opened as mono is heard as one channel.
    return { rate: buffer.sampleRate, channels: clip.mono && channels.length > 1 ? [channels[0].map((v, i) => channels.reduce((sum, c) => sum + c[i], 0) / channels.length)] : channels };
  } catch {
    return null; // a movie without sound, or a format the browser does not read
  }
}

const shapes = new Map(); // clip id → Float32Array of the loudest sample in each hundredth of a second, or null while it is not known
/** How a clip's sound looks, a hundred values a second; null until it is decoded, when `ready` is called. */
export function soundShape(doc, id, ready) {
  if (shapes.has(id)) return shapes.get(id);
  shapes.set(id, null);
  const clip = doc.clips?.find((c) => c.id === id);
  if (!clip?.dataUrl || clip.kind === 'IMAGES') return null;
  if (!decoded.has(id)) decoded.set(id, decode(clip));
  decoded.get(id).then((sound) => {
    if (!sound) return;
    const step = sound.rate / 100;
    const out = new Float32Array(Math.ceil(sound.channels[0].length / step));
    for (const c of sound.channels) for (let i = 0; i < c.length; i++) { const k = Math.floor(i / step); const v = Math.abs(c[i]); if (v > out[k]) out[k] = v; }
    shapes.set(id, out);
    ready();
  });
  return null;
}

/** Forgets what was decoded, so that it is read again. */
export function forgetSounds(ids = null) { for (const map of [decoded, shapes]) { if (ids) for (const id of ids) map.delete(id); else map.clear(); } }

/** Whether there is a sound in a clip. */
export async function clipHasSound(clip) {
  if (!clip?.dataUrl || clip.kind === 'IMAGES') return false;
  if (!decoded.has(clip.id)) decoded.set(clip.id, decode(clip));
  return Boolean(await decoded.get(clip.id));
}

/** Scene strips that show another scene's sequence are heard with it. */
const scenesOf = (doc) => (id) => { const s = doc.scenes?.find((x) => x.id === id); return s ? s.state ?? doc : null; };
const heard = (doc) => soundStrips(doc.sequence, scenesOf(doc));

/** The decoded sounds of every strip that can be heard. */
export async function sequenceSounds(doc) {
  const sounds = new Map();
  for (const s of heard(doc)) {
    const clip = doc.clips?.find((c) => c.id === s.clip);
    if (!clip?.dataUrl || clip.kind === 'IMAGES') continue;
    if (!decoded.has(clip.id)) decoded.set(clip.id, decode(clip));
    const sound = await decoded.get(clip.id);
    // A movie strip counts its content in the movie's own frames.
    sounds.set(clip.id, sound && { ...sound, fps: clip.fps });
  }
  return sounds;
}

/** The mix between two frames, or null when there is nothing to hear. `options`: rate, layout and accuracy (stripsound.js). */
export async function sequenceAudio(doc, first, last, { rate, ...options } = {}) {
  const voices = speakerVoices(doc);
  if (!heard(doc).length && !voices.length) return null;
  const sounds = heard(doc).length ? await sequenceSounds(doc) : new Map();
  for (const { clip } of voices) if (!sounds.has(clip.id)) sounds.set(clip.id, await soundOf(clip));
  if (![...sounds.values()].some(Boolean)) return null;
  const silence = () => { const r = rate ?? 48000; const count = Math.max(0, Math.round(((last - first + 1) / (doc.fps || 24)) * r)); return { rate: r, channels: SPEAKERS[options.layout ?? 'STEREO'].map(() => new Float32Array(count)) }; };
  const mix = heard(doc).length ? mixSound(doc.sequence, sounds, doc.fps || 24, first, last, rate, scenesOf(doc), options) : silence();
  return atSceneVolume(doc, voices.length ? mixSpeakers(doc, sounds, first, mix, options.layout ?? 'STEREO') : mix, first);
}
/** A clip's sound: { rate, channels }, or null when it has none. */
export function soundOf(clip) {
  if (!decoded.has(clip.id)) decoded.set(clip.id, decode(clip));
  return decoded.get(clip.id);
}

/** Keeps the speakers with the timeline. `sync()` is called on every tick; it starts over when the playhead jumps or the strips change. */
export function createSoundPlayer(app) {
  let audio = null;
  let playing = null; // { source, from, at, key }
  let starting = false;
  const SILENT = new Set(['sel', 'selL', 'selR', 'name', 'tag']);
  const key = () => JSON.stringify([app.doc.sequence ? sequenceKey() : null, app.doc.anim?.fcurves?.['audio.volume'] ? { ...sceneAudio(app.doc), volume: app.doc.anim.fcurves['audio.volume'] } : sceneAudio(app.doc), speakersKey(app.doc)]);
  const sequenceKey = () => (isNewSequence(app.doc.sequence) ? JSON.stringify([app.doc.sequence.lanes, app.doc.sequence.strips.filter((s) => ['SOUND', 'MOVIE', 'META', 'SCENE'].includes(s.type))], (k, v) => (SILENT.has(k) ? undefined : v)) : oldKey());
  const oldKey = () => JSON.stringify(soundStrips(app.doc.sequence).map((s) => [s.clip, s.start, s.length, s.offset, s.mute, s.volume, s.pan, s.speed, s.fadeIn, s.fadeOut]));
  const stop = () => { if (!playing) return; try { playing.source.stop(); } catch { /* it had ended */ } playing = null; };
  const start = async () => {
    starting = true;
    try {
      const doc = app.doc;
      const from = doc.frame;
      const strips = key();
      const mix = await sequenceAudio(doc, from, doc.previewRange?.[1] ?? doc.frameEnd);
      if (!mix || !app.playing || doc !== app.doc) { if (!mix) playing = { source: { stop() {} }, from, at: performance.now(), key: strips, silent: true }; return; }
      audio ??= new AudioContext();
      // Without a click or a key yet the browser keeps it waiting; that must not hold up the next try.
      audio.resume().catch(() => {});
      const buffer = audio.createBuffer(2, Math.max(1, mix.channels[0].length), mix.rate);
      mix.channels.forEach((c, i) => buffer.copyToChannel(c, i));
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      // Decoding took a moment: go in where the playhead is now.
      const late = Math.max(0, (app.doc.frame - from) / (doc.fps || 24));
      if (late < buffer.duration) source.start(0, late);
      playing = { source, from: app.doc.frame, at: performance.now(), key: strips };
    } finally { starting = false; }
  };
  let scrubbed = null;
  return {
    /** Starts over with a new mix on the next tick. */
    again() { stop(); },
    /** A frame's worth of sound where the playhead has been put. */
    async scrub() {
      const doc = app.doc;
      const at = doc.frame;
      if (app.playing || !doc.sequence || !heard(doc).length) return;
      const fps = doc.fps || 24;
      const mix = await sequenceAudio(doc, at, at + Math.ceil(fps / 16));
      if (!mix || doc !== app.doc || doc.frame !== at || app.playing) return;
      audio ??= new AudioContext();
      audio.resume().catch(() => {});
      const count = mix.channels[0].length;
      const buffer = audio.createBuffer(2, count, mix.rate);
      const edge = Math.min(count >> 1, 240);
      mix.channels.forEach((c, i) => { for (let k = 0; k < edge; k++) { c[k] *= k / edge; c[count - 1 - k] *= k / edge; } buffer.copyToChannel(c, i); });
      try { scrubbed?.stop(); } catch { /* it had ended */ }
      scrubbed = audio.createBufferSource();
      scrubbed.buffer = buffer;
      scrubbed.connect(audio.destination);
      scrubbed.start();
      this.scrubs = (this.scrubs ?? 0) + 1;
    },
    sync() {
      if (!app.playing) { stop(); return; }
      if (starting || ((!app.doc.sequence || !heard(app.doc).length) && !speakerVoices(app.doc).length)) return;
      if (playing) {
        const due = playing.from + ((performance.now() - playing.at) / 1000) * (app.doc.fps || 24);
        if (playing.silent ? app.doc.frame >= playing.from && playing.key === key() : Math.abs(app.doc.frame - due) < 4 && playing.key === key()) return;
        stop();
      }
      start().catch((error) => app.status(error.message, true));
    },
    get active() { return Boolean(playing && !playing.silent && audio?.state === 'running'); },
  };
}
