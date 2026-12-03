// Animation / transition / action sounds: the built-in ones are synthesised with Web Audio (no
// sound files to ship); a sound from the document's media plays through an <audio> element.
import { SOUNDS } from './catalog.js';

let ctx = null;
const playing = new Set();
function ac() {
  if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
function noise(c, dur) {
  const b = c.createBuffer(1, Math.max(1, Math.round(c.sampleRate * dur)), c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(); s.buffer = b; return s;
}
function env(c, g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function tone(c, out, t, freq, dur, type = 'sine', peak = 0.3, slideTo) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  env(c, g, t, 0.01, peak, dur);
  o.connect(g).connect(out); o.start(t); o.stop(t + dur + 0.05);
  return o;
}
function hiss(c, out, t, dur, { from = 800, to = 4000, peak = 0.35, type = 'bandpass', q = 1 } = {}) {
  const n = noise(c, dur + 0.05), f = c.createBiquadFilter(), g = c.createGain();
  f.type = type; f.Q.value = q; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
  env(c, g, t, Math.min(0.08, dur / 3), peak, dur);
  n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + dur + 0.05);
  return n;
}

/** Built-in sound recipes. */
const RECIPES = {
  applause: (c, o, t) => { for (let i = 0; i < 60; i++) hiss(c, o, t + Math.random() * 1.6, 0.05, { from: 1500 + Math.random() * 2000, to: 2500, peak: 0.25, q: 0.8 }); },
  arrow: (c, o, t) => { hiss(c, o, t, 0.25, { from: 3000, to: 600, peak: 0.3 }); tone(c, o, t + 0.25, 120, 0.08, 'square', 0.2); },
  bomb: (c, o, t) => { tone(c, o, t, 1400, 0.9, 'sine', 0.12, 200); hiss(c, o, t + 0.9, 0.9, { from: 600, to: 60, peak: 0.6, type: 'lowpass' }); },
  breeze: (c, o, t) => hiss(c, o, t, 1.4, { from: 300, to: 900, peak: 0.2, q: 0.5 }),
  camera: (c, o, t) => { hiss(c, o, t, 0.04, { from: 4000, to: 3000, peak: 0.5, type: 'highpass' }); hiss(c, o, t + 0.09, 0.05, { from: 3000, to: 2000, peak: 0.4, type: 'highpass' }); },
  cashRegister: (c, o, t) => { tone(c, o, t, 2093, 0.5, 'triangle', 0.25); tone(c, o, t + 0.08, 2637, 0.6, 'triangle', 0.2); hiss(c, o, t, 0.1, { from: 2000, to: 1000, peak: 0.2 }); },
  chime: (c, o, t) => { [1047, 1319, 1568].forEach((f, i) => tone(c, o, t + i * 0.12, f, 1.1, 'sine', 0.2)); },
  click: (c, o, t) => tone(c, o, t, 1800, 0.03, 'square', 0.25, 900),
  coin: (c, o, t) => { tone(c, o, t, 988, 0.08, 'square', 0.15); tone(c, o, t + 0.08, 1319, 0.4, 'square', 0.15); },
  drumRoll: (c, o, t) => { for (let i = 0; i < 28; i++) hiss(c, o, t + i * 0.05, 0.05, { from: 400, to: 200, peak: 0.15 + i * 0.01, q: 0.7 }); hiss(c, o, t + 1.45, 0.6, { from: 6000, to: 3000, peak: 0.4, type: 'highpass' }); },
  explosion: (c, o, t) => hiss(c, o, t, 1.4, { from: 1200, to: 40, peak: 0.8, type: 'lowpass' }),
  hammer: (c, o, t) => { for (let i = 0; i < 3; i++) { tone(c, o, t + i * 0.25, 160, 0.12, 'square', 0.3, 60); hiss(c, o, t + i * 0.25, 0.06, { from: 3000, to: 1500, peak: 0.3 }); } },
  laser: (c, o, t) => tone(c, o, t, 1800, 0.35, 'sawtooth', 0.15, 120),
  pop: (c, o, t) => tone(c, o, t, 700, 0.09, 'sine', 0.45, 140),
  push: (c, o, t) => hiss(c, o, t, 0.4, { from: 200, to: 1400, peak: 0.3 }),
  suction: (c, o, t) => hiss(c, o, t, 0.6, { from: 3000, to: 300, peak: 0.3, q: 2 }),
  swoosh: (c, o, t) => hiss(c, o, t, 0.45, { from: 400, to: 3500, peak: 0.4, q: 1.5 }),
  typewriter: (c, o, t) => { for (let i = 0; i < 8; i++) { hiss(c, o, t + i * 0.11, 0.03, { from: 3500, to: 2500, peak: 0.35, type: 'highpass' }); } tone(c, o, t + 0.95, 2400, 0.4, 'sine', 0.15); },
  voltage: (c, o, t) => { tone(c, o, t, 60, 1, 'sawtooth', 0.12); hiss(c, o, t, 1, { from: 5000, to: 4000, peak: 0.08, type: 'highpass' }); },
  whoosh: (c, o, t) => hiss(c, o, t, 0.7, { from: 200, to: 2400, peak: 0.45, q: 0.9 }),
  wind: (c, o, t) => hiss(c, o, t, 2, { from: 250, to: 600, peak: 0.25, q: 3 }),
  bell: (c, o, t) => { tone(c, o, t, 880, 1.6, 'sine', 0.25); tone(c, o, t, 1760 * 1.01, 1.0, 'sine', 0.08); tone(c, o, t, 2640, 0.6, 'sine', 0.05); },
};

/**
 * Play an animation / transition sound.
 * @param s         { name } built-in | { media } document media id | 'stop' (stop all)
 * @param mediaUrl  (id) → url
 * @param opts      { loop } — loop until the next sound (transitions)
 */
export function playSound(s, mediaUrl, opts = {}) {
  if (!s) return null;
  if (s === 'stop' || s.name === 'stop') { stopSounds(); return null; }
  if (s.media && mediaUrl) {
    const a = new Audio(mediaUrl(s.media));
    a.loop = !!opts.loop;
    a.play().catch(() => {});
    const h = { stop: () => { try { a.pause(); } catch { /* */ } } };
    playing.add(h);
    a.addEventListener('ended', () => playing.delete(h));
    return h;
  }
  const r = RECIPES[s.name];
  const c = r && ac();
  if (!c) return null;
  const out = c.createGain();
  out.gain.value = 0.9;
  out.connect(c.destination);
  let timer = 0;
  const once = () => r(c, out, c.currentTime + 0.01);
  once();
  if (opts.loop) timer = setInterval(once, 1800);
  const h = { stop: () => { clearInterval(timer); try { out.disconnect(); } catch { /* */ } } };
  playing.add(h);
  if (!opts.loop) setTimeout(() => playing.delete(h), 3000);
  return h;
}
export function stopSounds() { for (const h of playing) h.stop(); playing.clear(); }
export { SOUNDS };
