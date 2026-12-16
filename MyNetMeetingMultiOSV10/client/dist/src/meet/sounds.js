// Short sounds made on the spot (no audio files): someone joins or leaves, a message, a raised hand,
// someone waiting, the recording starts. Each can be turned off in the preferences.
import { audioContext } from './media.js';

const TUNES = {
  join: [[660, 0], [880, 0.12]],
  leave: [[880, 0], [587, 0.12]],
  chat: [[988, 0], [1319, 0.07]],
  hand: [[784, 0], [784, 0.14], [1047, 0.28]],
  waiting: [[523, 0], [659, 0.15], [523, 0.3]],
  record: [[440, 0], [440, 0.25]],
  reaction: [[1175, 0]],
};

let sink = '';
let out = null;
let player = null;

/** The speaker the sounds go to (the one chosen for the meeting). */
export function setSoundSpeaker(deviceId) {
  sink = deviceId || '';
  if (player?.setSinkId) player.setSinkId(sink).catch(() => {});
}

export function playSound(kind, volume = 0.18) {
  const notes = TUNES[kind];
  const ctx = audioContext();
  if (!notes || !ctx) return;
  if (!out) {
    out = ctx.createMediaStreamDestination();
    player = new Audio();
    player.srcObject = out.stream;
    if (sink && player.setSinkId) player.setSinkId(sink).catch(() => {});
    player.play().catch(() => {});
  }
  for (const [freq, delay] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const at = ctx.currentTime + delay;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0005, at + 0.22);
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + 0.25);
  }
}
