// What the speakers of a scene play: each sound strip of its NLA, or from its start frame when it has none, as the active camera hears it while they move.
import { Quaternion, Vector3 } from 'three';
import { curveMuted, evalFCurve } from './anim.js';
import { isVisible } from './doc.js';
import { nlaTracks, stripWeight } from './nla.js';
import { pathsKey, soundPaths } from './soundpaths.js';
import { speakerGains } from './stripsound.js';

/** [{ object, clip, start, end, weight(frame) }] of everything a speaker plays. */
export function speakerVoices(doc) {
  const out = [];
  for (const object of doc.objects) {
    if (object.type !== 'SPEAKER' || !object.data?.sound || object.data.muted || !isVisible(doc, object)) continue;
    const clip = doc.clips?.find((c) => c.id === object.data.sound);
    if (!clip?.dataUrl) continue;
    const tracks = object.anim?.nla?.length ? nlaTracks(object.anim) : [];
    const solo = tracks.some((t) => t.solo);
    const on = new Map(tracks.map((t) => [t.id, solo ? t.solo : !t.mute]));
    const strips = (object.anim?.nla ?? []).filter((s) => s.type === 'SOUND');
    if (strips.length) for (const s of strips) { if (!s.mute && on.get(s.track)) out.push({ object, clip, start: s.start, end: s.end, weight: (f) => stripWeight(s, f) }); } else out.push({ object, clip, start: object.data.start ?? 1, end: Infinity, loop: Boolean(object.data.loop), weight: () => 1 });
  }
  return out;
}

/** What a scene says of its sound: how loud all of it is, how it fades with the distance, and how fast it travels. */
export const SCENE_AUDIO = { volume: 1, model: 'INVERSE_CLAMPED', speed: 343.3, doppler: 1 };
export const DISTANCE_MODELS = ['NONE', 'INVERSE', 'INVERSE_CLAMPED', 'LINEAR', 'LINEAR_CLAMPED', 'EXPONENT', 'EXPONENT_CLAMPED'];
export const sceneAudio = (doc) => ({ ...SCENE_AUDIO, ...doc.audio });

const OWN = { at: new Vector3(), q: new Quaternion() };
/** How loud something is at a distance, by the scene's model. */
function faded(model, d, far) {
  const [near, most, k] = [d.distanceReference ?? 1, d.distanceMax ?? Infinity, d.attenuation ?? 1];
  const way = model.endsWith('_CLAMPED') ? Math.max(near, Math.min(most, far)) : far;
  if (model.startsWith('INVERSE')) return near > 0 ? near / Math.max(1e-9, near + k * (way - near)) : 1;
  if (model.startsWith('LINEAR')) return Number.isFinite(most) && most > near ? Math.max(0, 1 - (k * (way - near)) / (most - near)) : 1;
  if (model.startsWith('EXPONENT')) return near > 0 && way > 0 ? (way / near) ** -k : 1;
  return 1;
}
/** How loud a speaker standing at `speaker` is at `camera`, and how many degrees to the right of the front (in the camera's own level, up and down left out). */
export function heardAt(audio, d, speaker, camera) {
  const way = speaker.at.clone().sub((camera ?? OWN).at);
  const far = way.length();
  let gain = faded(audio.model, d, far);
  // A speaker sounds along its own -Z; outside its cones it is quieter.
  const [inner, outer] = [(d.coneAngleInner ?? 360) / 2, (d.coneAngleOuter ?? 360) / 2];
  if (inner < 180 && far > 1e-6) {
    const angle = (new Vector3(0, 0, -1).applyQuaternion(speaker.q).angleTo(way.clone().negate()) * 180) / Math.PI;
    const k = outer > inner ? Math.max(0, Math.min(1, (angle - inner) / (outer - inner))) : Number(angle > inner);
    gain *= 1 + ((d.coneVolumeOuter ?? 1) - 1) * k;
  }
  const own = way.applyQuaternion((camera ?? OWN).q.clone().invert());
  return { gain: Math.max(d.volumeMin ?? 0, Math.min(d.volumeMax ?? 1, gain)) * (d.volume ?? 1), angle: Math.hypot(own.x, own.z) > 1e-6 ? (Math.atan2(own.x, -own.z) * 180) / Math.PI : 0 };
}
/** How much higher something sounds while it and the listener move: `before` is where both were `seconds` ago. */
export function dopplerOf(audio, now, before, seconds) {
  const [ear, was] = [(now.camera ?? OWN).at, (before.camera ?? OWN).at];
  const way = ear.clone().sub(now.speaker.at);
  const far = way.length();
  if (!(audio.doppler > 0) || far < 1e-9 || !(seconds > 0)) return 1;
  const along = (a, b) => (audio.doppler * a.clone().sub(b).dot(way)) / (far * seconds);
  const most = audio.speed * 0.999;
  return (audio.speed - Math.min(most, along(ear, was))) / (audio.speed - Math.min(most, along(now.speaker.at, before.speaker.at)));
}
const STEP = 128; // samples between two looks at where things are
/** Adds the speakers to a mix of frames first … last: `sounds` has { rate, channels } by clip id, `mix` is { rate, channels }. They pan, fade and change their pitch as they and the camera move. */
export function mixSpeakers(doc, sounds, first, mix, layout = mix.channels.length === 1 ? 'MONO' : 'STEREO') {
  const fps = doc.fps || 24;
  const { rate, channels } = mix;
  const count = channels[0].length;
  const audio = sceneAudio(doc);
  const voices = speakerVoices(doc).filter((v) => sounds.get(v.clip.id)?.channels?.length);
  if (!voices.length || !count) return mix;
  const begin = Math.min(...voices.map((v) => v.start));
  const paths = soundPaths(doc, [...new Set(voices.map((v) => v.object))], Math.floor(begin));
  const perStep = (STEP / rate) * fps;
  for (const v of voices) {
    const sound = sounds.get(v.clip.id);
    const { id } = v.object;
    const source = sound.channels.length > 1 ? sound.channels[0].map((x, i) => (x + sound.channels[1][i]) / 2) : sound.channels[0];
    const look = (frame) => {
      const now = paths.at(frame, id);
      const d = paths.fixed ? v.object.data : { ...v.object.data, ...now.speaker.data };
      const { gain, angle } = heardAt(audio, d, now.speaker, now.camera);
      const pitch = (d.pitch ?? 1) * (paths.fixed ? 1 : dopplerOf(audio, now, paths.at(Math.max(begin, frame - 1), id), 1 / fps));
      const loud = gain * v.weight(frame);
      return { pitch, gains: speakerGains(layout, angle).map((g) => g * loud) };
    };
    // How much of the sound is over when the mix starts: what it moved before counts.
    let p = 0;
    let now = look(Math.max(v.start, first));
    const late = Math.max(0, ((first - v.start) / fps) * rate);
    if (paths.fixed) p = late * now.pitch * (sound.rate / rate);
    else for (let i = 0, a = look(v.start); i < late; i += STEP) { const n = Math.min(STEP, late - i); const b = look(v.start + ((i + n) / rate) * fps); p += ((a.pitch + b.pitch) / 2) * n * (sound.rate / rate); a = b; }
    const from = Math.max(0, Math.round(((v.start - first) / fps) * rate));
    const to = Math.min(count, Math.round(((v.end - first) / fps) * rate));
    for (let i = from; i < to; i += STEP) {
      if (!v.loop && p + 1 >= source.length) break;
      const next = look(first + (i / rate) * fps + perStep);
      const n = Math.min(STEP, to - i);
      for (let s = 0; s < n; s++) {
        const t = s / STEP;
        if (v.loop) p %= source.length;
        const k = Math.floor(p);
        if (k + 1 >= source.length && !v.loop) break;
        const x = source[k] + (source[(k + 1) % source.length] - source[k]) * (p - k);
        for (let c = 0; c < channels.length; c++) { const g = now.gains[c] + (next.gains[c] - now.gains[c]) * t; if (g) channels[c][i + s] += x * g; }
        p += (now.pitch + (next.pitch - now.pitch) * t) * (sound.rate / rate);
      }
      now = next;
    }
  }
  for (const c of channels) for (let i = 0; i < count; i++) if (c[i] > 1) c[i] = 1; else if (c[i] < -1) c[i] = -1;
  return mix;
}
/** The whole mix at the scene's volume, which can be animated. */
export function atSceneVolume(doc, mix, first) {
  const keys = doc.anim?.fcurves?.['audio.volume'];
  const at = (frame) => (keys?.length && !curveMuted(doc, 'audio.volume') ? evalFCurve(doc.anim, 'audio.volume', frame) : sceneAudio(doc).volume);
  if (!mix || (!keys?.length && at() === 1)) return mix;
  const step = (STEP / mix.rate) * (doc.fps || 24);
  const gains = Array.from({ length: Math.ceil(mix.channels[0].length / STEP) + 1 }, (_, i) => Math.max(0, at(first + i * step)));
  for (const c of mix.channels) for (let i = 0; i < c.length; i++) { const k = Math.floor(i / STEP); c[i] = Math.max(-1, Math.min(1, c[i] * (gains[k] + (gains[k + 1] - gains[k]) * ((i - k * STEP) / STEP)))); }
  return mix;
}
/** What the speakers' sound hangs on, the same at every frame: a player that sees it change starts over. */
export function speakersKey(doc) {
  const voices = speakerVoices(doc);
  if (!voices.length) return null;
  const set = (v) => { const { anim, ...d } = v.object.data; for (const path of Object.keys(anim?.fcurves ?? {})) delete d[path]; return d; };
  return JSON.stringify([voices.map((v) => [v.clip.id, v.start, v.end, set(v)]), pathsKey(doc, [...new Set(voices.map((v) => v.object))])]);
}
