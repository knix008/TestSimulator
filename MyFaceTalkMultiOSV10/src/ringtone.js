// Ringtones (incoming calls) and the ringback tone (outgoing), made with Web Audio — no sound files.
// Each style is a short pattern repeated every `every` seconds; the volume is 0–100.

export const RING_STYLES = ["chime", "classic", "digital", "marimba", "melody", "pulse", "soft", "bell"];

let ctx = null;
let timer = null;
let out = null;

function audio() {
  ctx ??= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

/** One note: `freqs` together, from `start` for `length` s, shaped by `decay` (0 = flat, 1 = struck). */
function note(ac, { freqs, start, length, level, type = "sine", decay = 0, tremolo = 0 }) {
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + 0.012);
  if (decay) gain.gain.exponentialRampToValueAtTime(Math.max(0.0005, level * (1 - decay) * 0.02), start + length);
  else {
    gain.gain.setValueAtTime(level, start + Math.max(0.02, length - 0.04));
    gain.gain.linearRampToValueAtTime(0, start + length);
  }
  let target = gain;
  if (tremolo) {
    // Old telephone bells: the clapper beats the two bells about 20 times a second.
    const trem = ac.createGain();
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = tremolo;
    depth.gain.value = 0.5;
    trem.gain.value = 0.5;
    lfo.connect(depth).connect(trem.gain);
    lfo.start(start);
    lfo.stop(start + length + 0.05);
    trem.connect(gain);
    target = trem;
  }
  gain.connect(out);
  for (const f of freqs) {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    osc.connect(target);
    osc.start(start);
    osc.stop(start + length + 0.05);
  }
}

/** The patterns: notes relative to the start of one repeat. */
const PATTERNS = {
  chime: {
    every: 2.2,
    notes: [
      [0, [880, 1320], 0.22, 0.16],
      [0.28, [988, 1480], 0.22, 0.16],
      [0.7, [880, 1320], 0.22, 0.14],
      [0.98, [988, 1480], 0.22, 0.14],
    ],
  },
  classic: { every: 3, notes: [[0, [440, 480], 0.9, 0.16, { type: "triangle", tremolo: 22 }], [1.1, [440, 480], 0.9, 0.16, { type: "triangle", tremolo: 22 }]] },
  digital: {
    every: 1.6,
    notes: [0, 0.14, 0.28, 0.42].map((t) => [t, [1760], 0.08, 0.12, { type: "square" }]).concat([[0.8, [1568], 0.08, 0.1, { type: "square" }], [0.94, [1568], 0.08, 0.1, { type: "square" }]]),
  },
  marimba: {
    every: 2.4,
    notes: [
      [0, [523.25], 0.45, 0.3, { decay: 1 }],
      [0.18, [659.25], 0.45, 0.3, { decay: 1 }],
      [0.36, [783.99], 0.45, 0.3, { decay: 1 }],
      [0.54, [1046.5], 0.6, 0.3, { decay: 1 }],
      [0.9, [783.99], 0.45, 0.26, { decay: 1 }],
      [1.08, [1046.5], 0.7, 0.28, { decay: 1 }],
    ],
  },
  melody: {
    every: 3.2,
    notes: [659.25, 783.99, 880, 783.99, 659.25, 587.33, 659.25].map((f, i) => [i * 0.24, [f, f * 2], 0.22, 0.12, { type: "triangle" }]),
  },
  pulse: { every: 1.2, notes: [[0, [1000], 0.12, 0.14], [0.2, [1000], 0.12, 0.14], [0.4, [1000], 0.12, 0.14]] },
  soft: { every: 3, notes: [[0, [523.25, 659.25], 0.9, 0.09], [1.0, [587.33, 739.99], 0.9, 0.09]] },
  bell: {
    every: 2.8,
    notes: [
      [0, [659.25, 1318.5, 1977.75], 1.6, 0.16, { decay: 1 }],
      [0.9, [523.25, 1046.5, 1569.75], 1.6, 0.14, { decay: 1 }],
    ],
  },
};

function play(ac, style, at) {
  const p = PATTERNS[style] ?? PATTERNS.chime;
  for (const [t, freqs, length, level, opts = {}] of p.notes) note(ac, { freqs, start: at + t, length, level, ...opts });
  return p.every;
}

/**
 * kind "ring": the incoming ringtone in `style`; kind "back": the quiet tone a caller hears.
 * `volume` 0–100. `once` plays one round (settings preview).
 */
export function startTone(kind = "ring", { style = "chime", volume = 80, once = false } = {}) {
  stopTone();
  let ac;
  try {
    ac = audio();
  } catch {
    return;
  }
  out = ac.createGain();
  out.gain.value = Math.max(0, Math.min(100, volume)) / 100;
  out.connect(ac.destination);
  const round = () => {
    const at = ac.currentTime + 0.05;
    if (kind === "ring") return play(ac, style, at);
    note(ac, { freqs: [440, 480], start: at, length: 1.2, level: 0.05 });
    return 3;
  };
  const every = round();
  if (!once) timer = setInterval(round, every * 1000);
  else timer = setTimeout(stopTone, (every + 0.3) * 1000);
}

export function stopTone() {
  if (timer) {
    clearInterval(timer);
    clearTimeout(timer);
  }
  timer = null;
  if (out) {
    try {
      out.disconnect();
    } catch {
      /* already gone */
    }
  }
  out = null;
}
