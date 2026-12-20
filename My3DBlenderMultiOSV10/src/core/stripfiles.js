// Plain files made from the sequence: subtitles from its text strips and its sound as WAV; and the pace a movie was made at.
import { stripEnd } from './sequencer.js';

/** The text strips between two frames, those in meta strips too: [{ start, end, text }] in frames from the first, in order of time. */
export function subtitlesOf(seq, first, last) {
  const found = [];
  const walk = (at, out, low, high) => {
    for (const s of at.strips) {
      if (s.mute || at.lanes?.[s.channel]?.mute) continue;
      const [a, b] = [Math.max(low, out(s.start)), Math.min(high, out(stripEnd(s)))];
      if (b <= a) continue;
      if (s.type === 'TEXT' && s.text?.trim()) found.push({ start: a - first, end: b - first, text: s.text });
      else if (s.type === 'META') walk(s, (f) => out(s.start + (f - (s.origin ?? 0) - (s.offset ?? 0)) / (s.speed ?? 1)), a, b);
    }
  };
  walk(seq, (f) => f, first, last + 1);
  return found.sort((a, b) => a.start - b.start || a.end - b.end);
}

const stamp = (seconds) => { const ms = Math.round(seconds * 1000); const two = (n) => String(n).padStart(2, '0'); return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`; };
/** Subtitles as SRT text. */
export const subtitleText = (list, fps) => list.map((s, i) => `${i + 1}\n${stamp(s.start / fps)} --> ${stamp(s.end / fps)}\n${s.text.trim()}\n`).join('\n');

/** A mix ({ rate, channels }) as a WAV file with 16 bits a sample. */
export function encodeWAV({ rate, channels }) {
  const [n, count] = [channels.length, channels[0].length];
  const out = new Uint8Array(44 + count * n * 2);
  const v = new DataView(out.buffer);
  const word = (at, text) => { for (let i = 0; i < 4; i++) out[at + i] = text.charCodeAt(i); };
  word(0, 'RIFF'); v.setUint32(4, out.length - 8, true); word(8, 'WAVE'); word(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, n, true); v.setUint32(24, rate, true); v.setUint32(28, rate * n * 2, true); v.setUint16(32, n * 2, true); v.setUint16(34, 16, true);
  word(36, 'data'); v.setUint32(40, count * n * 2, true);
  for (let i = 0, at = 44; i < count; i++) for (const c of channels) { v.setInt16(at, Math.round(Math.max(-1, Math.min(1, c[i])) * 32767), true); at += 2; }
  return out;
}

const USUAL = [12, 15, 24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 120000 / 1001, 120];
/** Frames a second of a movie from when its pictures are shown: the usual pace it is at within a thousandth, or what it measures. */
export function paceOf({ times }) {
  if (times.length < 2) return null;
  const steps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const even = steps.at(-1) - steps[0] < 0.0025;
  const pace = even ? (times.length - 1) / times.at(-1) : 1 / steps[steps.length >> 1];
  const near = USUAL.reduce((a, b) => (Math.abs(b - pace) < Math.abs(a - pace) ? b : a));
  return Math.abs(near / pace - 1) < (even ? 0.0005 : 0.03) ? near : Math.round(pace * 1000) / 1000;
}
