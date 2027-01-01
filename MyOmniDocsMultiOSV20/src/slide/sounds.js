// Sounds of transitions, animations and clicks: a few made here (written into the file as WAV clips, so
// other programs play them too) and the player that lets one sound play at a time.
const RATE = 22050;
const TAU = Math.PI * 2;
const hiss = (seed = 1) => { let s = seed * 7919; return () => { s = (s * 16807) % 2147483647; return s / 1073741823.5 - 1; }; };
const tone = (f, t) => Math.sin(TAU * f * t);

/** name → [seconds, fn(t, state) → -1..1] */
const MAKERS = {
  click: [0.08, () => { const n = hiss(3); return (t) => n() * Math.exp(-t * 90) * 0.7 + tone(1800, t) * Math.exp(-t * 120) * 0.4; }],
  chime: [1.4, () => (t) => (tone(1046.5, t) + tone(1568, t) * 0.6 + tone(2093, t) * 0.35) * Math.exp(-t * 3.2) * 0.4],
  bell: [1.8, () => (t) => (tone(660, t) + tone(660 * 2.76, t) * 0.5 + tone(660 * 5.4, t) * 0.2) * Math.exp(-t * 2.4) * 0.45],
  camera: [0.35, () => { const n = hiss(5); return (t) => n() * (Math.exp(-t * 70) + (t > 0.14 ? Math.exp(-(t - 0.14) * 60) : 0)) * 0.6; }],
  applause: [2.4, () => { const n = hiss(11); let hold = 0; return (t) => { hold = hold * 0.82 + (Math.abs(n()) > 0.985 ? 1 : 0); return n() * Math.min(1, hold + 0.16) * Math.min(1, t * 4) * Math.min(1, (2.4 - t) * 1.6) * 0.75; }; }],
  drum: [1.6, () => { const n = hiss(7); return (t) => { const hit = (t * 24) % 1; return (n() * 0.5 + tone(170, t) * 0.5) * Math.exp(-hit * 5) * (0.25 + t * 0.4) + (t > 1.45 ? n() * Math.exp(-(t - 1.45) * 20) * 0.6 : 0); }; }],
  whoosh: [0.7, () => { const n = hiss(13); let y = 0; return (t) => { const k = Math.sin((t / 0.7) * Math.PI); y += (n() - y) * (0.04 + k * 0.35); return y * k * 1.3; }; }],
  arrow: [0.45, () => { const n = hiss(17); let y = 0; return (t) => { y += (n() - y) * 0.5; return y * Math.exp(-t * 7) * 0.5 + (t > 0.3 ? tone(160, t) * Math.exp(-(t - 0.3) * 40) * 0.8 : 0); }; }],
  coin: [0.9, () => (t) => (t < 0.08 ? tone(988, t) : tone(1319, t)) * Math.exp(-Math.max(0, t - 0.08) * 5) * 0.4],
  explosion: [1.8, () => { const n = hiss(19); let y = 0; return (t) => { y += (n() - y) * (0.5 * Math.exp(-t * 3) + 0.03); return y * Math.exp(-t * 2.2) * 1.8; }; }],
  hammer: [0.3, () => { const n = hiss(23); return (t) => (tone(220, t) + tone(523, t) * 0.6) * Math.exp(-t * 26) * 0.6 + n() * Math.exp(-t * 150) * 0.5; }],
  laser: [0.5, () => { let p = 0; return (t) => { p += (TAU * (1900 * Math.exp(-t * 6) + 120)) / RATE; return Math.sign(Math.sin(p)) * Math.exp(-t * 5) * 0.25; }; }],
  typewriter: [0.14, () => { const n = hiss(29); return (t) => n() * (Math.exp(-t * 130) + (t > 0.05 ? Math.exp(-(t - 0.05) * 160) * 0.5 : 0)) * 0.8; }],
  wind: [2.2, () => { const n = hiss(31); let y = 0; return (t) => { y += (n() - y) * (0.05 + 0.04 * Math.sin(t * 4)); return y * Math.sin((t / 2.2) * Math.PI) * 1.8; }; }],
};
export const soundNames = () => Object.keys(MAKERS);

const made = new Map();
/** A built-in sound as a data URL (WAV, 16 bit, one channel). */
export function soundUrl(name) {
  if (made.has(name)) return made.get(name);
  const [seconds, make] = MAKERS[name] ?? MAKERS.click;
  const n = Math.round(seconds * RATE); const fn = make();
  const b = new Uint8Array(44 + n * 2); const v = new DataView(b.buffer);
  const text = (at, s) => [...s].forEach((c, i) => { b[at + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, fn(i / RATE))) * 32000, true);
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  const url = `data:audio/wav;base64,${btoa(s)}`;
  made.set(name, url);
  return url;
}

/** One sound at a time: a new one ends the one before; `stop` only ends it. */
export class SoundBox {
  constructor() { this.now = null; this.muted = false; this.played = []; }
  play(sound) {
    if (!sound) return;
    if (sound.stop || sound.src) this.stop();
    if (!sound.src || this.muted) return;
    const a = new Audio(sound.src);
    a.loop = Boolean(sound.loop);
    this.now = a;
    this.played.push(sound.name ?? '');
    a.play?.()?.catch?.(() => {});
  }
  stop() { try { this.now?.pause(); } catch { /* gone */ } this.now = null; }
}

/** The length of a sound or clip in seconds (0: cannot be read). */
export const clipLength = (src, kind = 'audio') => new Promise((resolve) => {
  const m = document.createElement(kind);
  m.preload = 'metadata';
  const done = (v) => { m.removeAttribute('src'); resolve(v); };
  m.onloadedmetadata = () => {
    if (Number.isFinite(m.duration)) { done(m.duration); return; }
    // A recording has no length written in it: jumping far ahead finds its end.
    m.ontimeupdate = () => { m.ontimeupdate = null; done(Number.isFinite(m.duration) ? m.duration : m.currentTime); };
    m.currentTime = 1e7;
  };
  m.onerror = () => done(0);
  setTimeout(() => done(0), 8000);
  m.src = src;
});
