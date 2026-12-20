// The sequence's sound: decoding the clips, playing along with the timeline, and the mix that goes into a video file.
import { mixSound, soundStrips } from '../core/stripfx.js';

const decoded = new Map(); // clip id → promise of { rate, channels } or null

async function decode(clip) {
  try {
    const bytes = await (await fetch(clip.dataUrl)).arrayBuffer();
    // An offline context decodes without asking for a speaker.
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes);
    return { rate: buffer.sampleRate, channels: Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)) };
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

/** The decoded sounds of every strip that can be heard. */
export async function sequenceSounds(doc) {
  const sounds = new Map();
  for (const s of soundStrips(doc.sequence)) {
    const clip = doc.clips?.find((c) => c.id === s.clip);
    if (!clip?.dataUrl || clip.kind === 'IMAGES') continue;
    if (!decoded.has(clip.id)) decoded.set(clip.id, decode(clip));
    sounds.set(clip.id, await decoded.get(clip.id));
  }
  return sounds;
}

/** The mix between two frames, or null when there is nothing to hear. */
export async function sequenceAudio(doc, first, last) {
  if (!soundStrips(doc.sequence).length) return null;
  const sounds = await sequenceSounds(doc);
  if (![...sounds.values()].some(Boolean)) return null;
  return mixSound(doc.sequence, sounds, doc.fps || 24, first, last);
}

/** Keeps the speakers with the timeline. `sync()` is called on every tick; it starts over when the playhead jumps or the strips change. */
export function createSoundPlayer(app) {
  let audio = null;
  let playing = null; // { source, from, at, key }
  let starting = false;
  const key = () => JSON.stringify(soundStrips(app.doc.sequence).map((s) => [s.clip, s.start, s.length, s.offset, s.mute, s.volume, s.pan, s.speed, s.fadeIn, s.fadeOut]));
  const stop = () => { if (!playing) return; try { playing.source.stop(); } catch { /* it had ended */ } playing = null; };
  const start = async () => {
    starting = true;
    try {
      const doc = app.doc;
      const from = doc.frame;
      const strips = key();
      const mix = await sequenceAudio(doc, from, doc.frameEnd);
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
  return {
    sync() {
      if (!app.playing) { stop(); return; }
      if (starting || !soundStrips(app.doc.sequence).length) return;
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
