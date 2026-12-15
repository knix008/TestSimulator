// The library's music (domain/presets-audio.js): a piece is written from its genre's habits — chord
// progressions, drum patterns, bass lines, arpeggios, instruments and a melody built from a motif —
// with every choice drawn from a random stream seeded by the track's id, so a track always sounds the
// same and two tracks of a genre differ. The parts follow a plan: an intro, the main part, a break
// on longer pieces and an ending chord. Pure JavaScript; output { rate, channels: [left, right] }.
import { random, SYNTH_RATE } from './synth.js';
import { hashString, Kit } from './synth-kit.js';

const NOTE = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

// Four-chord progressions as scale degrees (0-based).
const PROGRESSIONS = {
  major: [[0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 4, 3], [0, 2, 3, 4], [3, 4, 0, 5], [0, 3, 5, 4], [1, 4, 0, 0], [0, 4, 3, 4], [3, 0, 4, 0]],
  minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 6], [0, 5, 3, 4], [0, 3, 6, 2], [5, 6, 0, 0], [0, 2, 5, 6], [0, 6, 3, 4], [3, 4, 0, 0], [0, 5, 6, 4]],
};

// Drum patterns: 16 steps a bar. k kick, s snare, c clap, h closed hat, o open hat, t tom, r rim.
const DRUMS = {
  pop: { k: 'x.....x.x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  pop2: { k: 'x..x..x...x.....', s: '....x.......x...', h: 'x.xxx.x.x.xxx.x.' },
  disco: { k: 'x...x...x...x...', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.', o: '..x...x...x...x.' },
  four: { k: 'x...x...x...x...', c: '....x.......x...', o: '..x...x...x...x.' },
  four2: { k: 'x...x...x...x...', c: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
  half: { k: 'x.........x.....', s: '........x.......', h: 'x.x.x.x.x.x.x.x.' },
  boom: { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  lofi: { k: 'x......x..x.....', s: '....x.......x...', h: '..x...x...x...x.' },
  trap: { k: 'x......x..x.....', s: '........x.......', h: 'xxxxxxxxxxxxxxxx' },
  epic: { k: 'x.....x.x.......', t: '....x..x...x.x.x' },
  toms: { k: 'x.......x.......', t: 'x..x..x.x..x..x.' },
  chip: { k: 'x...x...x...x...', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  chip2: { k: 'x.x...x.x.x.....', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
  corp: { k: 'x.......x.......', c: '....x.......x...', h: 'xxxxxxxxxxxxxxxx' },
  corp2: { k: 'x..x....x.x.....', c: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  soft: { k: 'x.......x.......', r: '....x.......x...', h: '..x...x...x...x.' },
  ballad: { k: 'x.........x.....', s: '....x.......x...', h: 'x...x...x...x...' },
  pulse: { k: 'x...x...x...x...' },
  jazz: { k: 'x.........x.....', r: '....x.......x...', h: 'x...x.x.x...x.x.' },
  brush: { r: '......x.......x.', h: 'x...x.x.x...x.x.' },
  bossa: { k: 'x.....x.x.....x.', r: 'x..x..x...x..x..', h: 'x.x.x.x.x.x.x.x.' },
  reggaeton: { k: 'x...x...x...x...', s: '...x..x....x..x.', h: 'x.x.x.x.x.x.x.x.' },
  hand: { k: 'x.......x.......', t: '..x..xx...x..xxx', r: 'x..x..x.....x...' },
  sleigh: { k: 'x.......x.......', r: '....x.......x...', o: 'x.x.x.x.x.x.x.x.' },
  toy: { k: 'x.......x.......', r: '....x..x....x...', h: '..x...x...x...x.' },
  rock: { k: 'x.......x.x.....', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  rock2: { k: 'x.x...x.x.x...x.', s: '....x.......x...', o: 'x...x...x...x...' },
  drive: { k: 'x.x.x.x.x.x.x.x.', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  funk: { k: 'x.x.......x..x..', s: '....x..x.x..x...', h: 'xxxxxxxxxxxxxxxx' },
  trap2: { k: 'x.....x....x....', c: '........x.......', h: 'x.x.xxx.x.x.xxxx' },
  trap3: { k: 'x..x......x..x..', s: '........x.....x.', h: 'xxx.xxx.xxxxx.x.' },
  none: null,
};

// Each genre: the choices a track draws from.
const GENRES = {
  pop: { drums: ['pop', 'pop2', 'disco'], bass: ['eighths', 'syncop', 'root8'], bassInst: ['bassSquare', 'bassSaw', 'bassPluck'], lead: ['square', 'pluck', 'saw', 'bell', 'marimba'], pad: ['warm', 'saw', 'organ'], arp: ['up', 'updown', 'broken', null], arpRate: [8, 16], arpInst: ['pluck', 'square', 'marimba'], reverb: 0.14, melody: 0.55 },
  calm: { drums: ['none', 'none', 'none', 'pulse'], bass: ['sub'], bassInst: ['bassSine'], lead: ['bell', 'flute', 'pluckSoft', 'epiano'], pad: ['strings', 'warm', 'choir'], arp: ['slow', 'slow', null], arpRate: [4, 8], arpInst: ['bell', 'pluckSoft'], chordBars: 2, reverb: 0.5, size: 1.4, melody: 0.3, slowPad: true, sparse: true },
  cinematic: { drums: ['epic', 'toms', 'half'], bass: ['ostinato', 'root'], bassInst: ['bassSaw', 'bassStrings'], lead: ['strings', 'brass', 'choir', 'flute'], pad: ['strings', 'choir'], arp: ['ostinato', 'ostinato', null], arpRate: [8, 16], arpInst: ['stringsShort'], chordBars: 2, reverb: 0.36, size: 1.3, melody: 0.4, slowPad: true },
  electronic: { drums: ['four', 'four2', 'half'], bass: ['pump', 'rolling', 'offbeat'], bassInst: ['bassSaw', 'bassSquare'], lead: ['supersaw', 'square', 'pluck', 'saw'], pad: ['supersaw', 'saw'], arp: ['up', 'updown', 'random'], arpRate: [16, 16, 8], arpInst: ['pluck', 'square', 'saw'], reverb: 0.16, melody: 0.5, sidechain: true, delay: true },
  acoustic: { drums: ['none', 'soft', 'ballad'], bass: ['root', 'walk'], bassInst: ['bassPluck', 'bassSine'], lead: ['piano', 'guitar', 'bell', 'flute'], pad: ['none', 'strings', 'warm'], arp: ['alberti', 'broken', 'up', 'strum'], arpRate: [8, 8, 16], arpInst: ['guitar', 'piano'], reverb: 0.26, melody: 0.45 },
  retro: { drums: ['chip', 'chip2'], bass: ['chipBass', 'eighths'], bassInst: ['bassTri'], lead: ['chip'], pad: ['none', 'chipPad'], arp: ['up', 'updown', 'broken'], arpRate: [16], arpInst: ['chip'], reverb: 0.05, melody: 0.65, delay: true },
  corporate: { drums: ['corp', 'corp2', 'soft'], bass: ['eighths', 'root8', 'root'], bassInst: ['bassPluck', 'bassSine', 'bassTri'], lead: ['pluck', 'piano', 'bell', 'marimba'], pad: ['warm', 'strings'], arp: ['up', 'broken', 'alberti'], arpRate: [8, 16], arpInst: ['pluck', 'piano', 'marimba', 'guitar'], reverb: 0.22, melody: 0.4 },
  lofi: { drums: ['boom', 'lofi', 'trap'], bass: ['sub', 'walk', 'root'], bassInst: ['bassSine', 'bassPluck'], lead: ['epiano', 'flute', 'pluckSoft', 'bell'], pad: ['epiano', 'epiano', 'warm'], arp: [null, null, 'broken'], arpRate: [8], arpInst: ['epiano'], reverb: 0.2, melody: 0.35, sevenths: true, swing: 0.22, lofi: true },
  jazz: { drums: ['jazz', 'jazz', 'brush'], bass: ['walk'], bassInst: ['bassPluck'], lead: ['epiano', 'piano', 'brass', 'flute'], pad: ['epiano', 'none', 'organ'], arp: [null, 'broken', 'strum'], arpRate: [8], arpInst: ['guitar', 'piano'], reverb: 0.24, melody: 0.55, sevenths: true, swing: 0.66 },
  world: { drums: ['bossa', 'reggaeton', 'hand'], bass: ['syncop', 'root', 'walk'], bassInst: ['bassPluck', 'bassSine'], lead: ['guitar', 'flute', 'brass', 'marimba'], pad: ['none', 'warm', 'strings'], arp: ['strum', 'broken', 'updown'], arpRate: [8, 16], arpInst: ['guitar', 'marimba'], reverb: 0.22, melody: 0.55 },
  holiday: { drums: ['sleigh', 'sleigh', 'soft', 'none'], bass: ['root', 'root8'], bassInst: ['bassPluck', 'bassSine'], lead: ['bell', 'bell', 'choir', 'piano', 'flute'], pad: ['strings', 'choir', 'warm'], arp: ['up', 'broken', 'alberti'], arpRate: [8], arpInst: ['bell', 'piano', 'pluckSoft'], reverb: 0.34, size: 1.2, melody: 0.5 },
  kids: { drums: ['toy', 'toy', 'pop', 'none'], bass: ['root8', 'walk'], bassInst: ['bassPluck', 'bassTri'], lead: ['marimba', 'pluck', 'flute', 'bell'], pad: ['none', 'organ'], arp: ['alberti', 'broken', 'updown'], arpRate: [8], arpInst: ['marimba', 'pluck'], reverb: 0.12, melody: 0.65 },
  rock: { drums: ['rock', 'rock2', 'drive'], bass: ['root8', 'eighths'], bassInst: ['bassSaw', 'bassPluck'], lead: ['fuzz', 'fuzz', 'saw', 'organ'], pad: ['power'], arp: ['strum', null, 'ostinato'], arpRate: [8], arpInst: ['fuzz', 'guitar'], reverb: 0.16, melody: 0.45 },
  funk: { drums: ['funk', 'funk', 'disco'], bass: ['syncop', 'eighths'], bassInst: ['bassPluck', 'bassSquare'], lead: ['brass', 'saw', 'epiano'], pad: ['organ', 'strings', 'none'], arp: ['strum', 'broken', 'ostinato'], arpRate: [16], arpInst: ['guitar', 'pluck'], reverb: 0.12, melody: 0.45, sevenths: true, swing: 0.12 },
  trap: { drums: ['trap', 'trap2', 'trap3'], bass: ['sub', 'syncop'], bassInst: ['bassSine'], lead: ['bell', 'flute', 'pluckSoft', 'choir'], pad: ['choir', 'strings', 'none'], arp: ['slow', 'broken', null], arpRate: [8], arpInst: ['bell', 'pluckSoft'], reverb: 0.26, melody: 0.35, delay: true },
};

const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

/** Plays one note on an instrument. */
function play(kit, inst, midi, start, len, gain, pan = 0, seed = 1) {
  const o = { pan };
  switch (inst) {
    case 'square': kit.tone('square', midi, start, len * 0.85, gain * 0.55, { ...o, a: 0.005, d: 0.12, s: 0.6, r: 0.08, cutoff: 0.22 }); break;
    case 'chip': kit.tone('square', midi, start, len * 0.8, gain * 0.4, { ...o, a: 0.001, d: 0.06, s: 0.7, r: 0.02, cutoff: 1 }); break;
    case 'chipPad': kit.tone('triangle', midi, start, len * 0.95, gain * 0.5, { ...o, a: 0.01, d: 0.1, s: 0.8, r: 0.05 }); break;
    case 'saw': kit.tone('saw', midi, start, len * 0.85, gain * 0.6, { ...o, a: 0.005, d: 0.15, s: 0.55, r: 0.1, cutoff: 0.14 }); break;
    case 'supersaw': for (const d of [-0.12, 0, 0.12]) kit.tone('saw', midi + d, start, len * 0.9, gain * 0.32, { pan: pan + d * 3, a: 0.01, d: 0.2, s: 0.7, r: 0.15, cutoff: 0.16 }); break;
    case 'pluck': kit.pluck(midi, start, len * 1.6 + 0.2, gain * 1.1, { ...o, bright: 0.6, decay: 0.995, seed }); break;
    case 'pluckSoft': kit.pluck(midi, start, len * 2 + 0.3, gain, { ...o, bright: 0.3, decay: 0.997, seed }); break;
    case 'guitar': kit.pluck(midi, start, len * 2 + 0.4, gain * 1.1, { ...o, bright: 0.45, decay: 0.998, seed }); break;
    case 'piano': kit.fm(midi, start, len + 0.6, gain * 0.9, { ...o, ratio: 1, index: 1.3, idecay: 3.5, decay: 1.5 }); kit.fm(midi + 12, start, len, gain * 0.18, { ...o, ratio: 1, index: 0.4, idecay: 5, decay: 3 }); break;
    case 'epiano': kit.fm(midi, start, len + 0.4, gain * 0.9, { ...o, ratio: 1, index: 1.8, idecay: 2.5, decay: 1.1, vibrato: 0.002 }); break;
    case 'bell': kit.fm(midi, start, len * 2 + 0.6, gain * 0.6, { ...o, ratio: 3.5, index: 1.6, idecay: 2, decay: 1.6 }); break;
    case 'marimba': kit.fm(midi, start, 0.6, gain * 0.9, { ...o, ratio: 4, index: 1.4, idecay: 22, decay: 7 }); break;
    case 'flute': kit.tone('triangle', midi, start, len * 0.95, gain * 0.7, { ...o, a: 0.07, d: 0.1, s: 0.85, r: 0.15, cutoff: 0.35, vibrato: 0.005 }); kit.band(start, len, gain * 0.05, { from: 2600, q: 5, a: 0.05, r: 0.1, pan, seed }); break;
    case 'strings': for (const d of [-0.07, 0.07]) kit.tone('saw', midi + d, start, len, gain * 0.42, { pan: pan + d * 4, a: 0.22, d: 0.2, s: 0.85, r: 0.45, cutoff: 0.07, vibrato: 0.004 }); break;
    case 'stringsShort': kit.tone('saw', midi, start, len * 0.7, gain * 0.55, { ...o, a: 0.02, d: 0.1, s: 0.6, r: 0.08, cutoff: 0.09 }); break;
    case 'brass': kit.tone('saw', midi, start, len * 0.95, gain * 0.6, { ...o, a: 0.06, d: 0.2, s: 0.75, r: 0.18, cutoff: 0.11, vibrato: 0.003 }); break;
    case 'choir': kit.voice(midi, start, len, gain * 1.4, { vowel: 'a', to: 'o', a: 0.35, r: 0.5, vibrato: 0.006, breath: 0.05, pan, seed }); break;
    case 'warm': kit.tone('triangle', midi, start, len, gain * 0.7, { ...o, a: 0.15, d: 0.3, s: 0.8, r: 0.4 }); kit.tone('saw', midi + 0.05, start, len, gain * 0.35, { ...o, a: 0.2, d: 0.3, s: 0.8, r: 0.4, cutoff: 0.045 }); break;
    case 'fuzz': for (const [k, v] of [[0, 0.3], [0.08, 0.3], [7, 0.2]]) kit.tone('square', midi - 12 + k, start, len * 0.95, gain * v, { pan: pan + (k ? 0.2 : -0.2), a: 0.004, d: 0.15, s: 0.75, r: 0.08, cutoff: 0.16, vibrato: 0.002 }); break;
    case 'power': for (const [k, p] of [[0, -0.5], [0.1, 0.5]]) kit.tone('square', midi - 12 + k, start, len, gain * 0.4, { pan: p, a: 0.006, d: 0.3, s: 0.7, r: 0.1, cutoff: 0.12 }); break;
    case 'organ': for (const [k, g] of [[0, 0.5], [12, 0.25], [19, 0.12]]) kit.tone('sine', midi + k, start, len, gain * g, { ...o, a: 0.02, d: 0.05, s: 1, r: 0.08 }); break;
    // Bass
    case 'bassSquare': kit.tone('square', midi, start, len, gain * 0.7, { ...o, a: 0.004, d: 0.15, s: 0.6, r: 0.06, cutoff: 0.1 }); break;
    case 'bassSaw': kit.tone('saw', midi, start, len, gain * 0.8, { ...o, a: 0.004, d: 0.18, s: 0.55, r: 0.06, cutoff: 0.09 }); break;
    case 'bassPluck': kit.pluck(midi, start, len + 0.1, gain * 1.2, { ...o, bright: 0.25, decay: 0.996, seed }); break;
    case 'bassSine': kit.tone('sine', midi, start, len, gain * 1.1, { ...o, a: 0.01, d: 0.2, s: 0.8, r: 0.1 }); kit.tone('triangle', midi + 12, start, len, gain * 0.12, { ...o, a: 0.01, d: 0.2, s: 0.6, r: 0.1 }); break;
    case 'bassTri': kit.tone('triangle', midi, start, len * 0.9, gain * 1.1, { ...o, a: 0.002, d: 0.05, s: 0.9, r: 0.02 }); break;
    case 'bassStrings': kit.tone('saw', midi, start, len * 0.8, gain * 0.7, { ...o, a: 0.02, d: 0.12, s: 0.6, r: 0.08, cutoff: 0.08 }); break;
    case 'none': break;
    default: kit.tone('sine', midi, start, len, gain, o);
  }
}

/** A two-bar motif on an eighth-note grid: [{ step, len, deg }] (deg = scale steps above the root). */
function motif(rnd, density) {
  const out = [];
  let deg = pick(rnd, [0, 2, 4, 4, 7]);
  for (let step = 0; step < 16; step += 1) {
    const strong = step % 4 === 0;
    if (rnd() > (strong ? 0.85 : density)) continue;
    deg = Math.max(-1, Math.min(9, deg + pick(rnd, [-2, -1, -1, 0, 1, 1, 2, 3])));
    out.push({ step, deg });
  }
  if (!out.length) out.push({ step: 0, deg: 0 });
  for (const [i, n] of out.entries()) n.len = Math.min(4, (out[i + 1]?.step ?? 16) - n.step);
  return out;
}

/** Drum hits of one 16th step. */
function drumHit(kit, kind, t, step, style, rnd, gain) {
  const chip = style.startsWith('chip');
  const g = gain;
  switch (kind) {
    case 'k':
      if (chip) kit.tone('square', 40, t, 0.05, 0.45 * g, { a: 0.001, d: 0.05, s: 0, r: 0.02, slide: -80 });
      else if (style.startsWith('trap') || style === 'lofi') kit.drum(t, 0.9 * g, { pitch: 110, end: 44, length: 0.55, drop: 30, decay: 4.5, click: 0.15 });
      else kit.kick(t, 0.9 * g);
      break;
    case 's': if (chip) kit.noise(t, 0.12, 0.35 * g, { color: 0.6, decay: 28 }); else kit.snare(t, (style === 'lofi' || style === 'boom' ? 0.26 : 0.34) * g); break;
    case 'c': kit.clap(t, 0.32 * g, 0, step); break;
    case 'r': kit.band(t, 0.05, 0.22 * g, { from: 1700, q: 4, a: 0.001, r: 0.02, decay: 70, seed: step }); break;
    case 'h': if (chip) kit.noise(t, 0.03, 0.12 * g, { color: 1, decay: 120 }); else kit.hat(t, (step % 4 === 2 ? 0.09 : 0.055) * g); break;
    case 'o': kit.hat(t, 0.08 * g, true); break;
    case 't': kit.drum(t, 0.55 * g, { pitch: 170 - (step % 5) * 18, end: 75, length: 0.45, drop: 14, decay: 7, click: 0.1, pan: ((step % 3) - 1) * 0.3 }); break;
    default:
  }
}

/** Writes a library track ({ id, genre, bpm, key, mood, seconds }) to { rate, channels }. */
export function makeGenreMusic(def, { seconds = def.seconds ?? 30, rate = SYNTH_RATE } = {}) {
  const g = GENRES[def.genre] ?? GENRES.pop;
  const rnd = random(hashString(def.id ?? 'track'));
  const kit = new Kit(seconds, rate);
  // A separate layer for the parts that duck under the kick (side-chain) in electronic music.
  const duck = g.sidechain ? new Kit(seconds, rate) : kit;
  const beat = 60 / (def.bpm ?? 100);
  const bar = beat * 4;
  const step16 = bar / 16;
  const minor = def.mood === 'minor';
  const scale = minor ? MINOR : MAJOR;
  const base = 48 + (NOTE[def.key] ?? 0);
  const degree = (d) => Math.floor(d / 7) * 12 + scale[((d % 7) + 7) % 7];
  const progression = pick(rnd, PROGRESSIONS[minor ? 'minor' : 'major']);
  const chordBars = g.chordBars ?? 1;
  const drumStyle = pick(rnd, g.drums);
  const pattern = DRUMS[drumStyle];
  const bassStyle = pick(rnd, g.bass);
  const bassInst = pick(rnd, g.bassInst);
  const leadInst = pick(rnd, g.lead);
  const padInst = pick(rnd, g.pad);
  const arpStyle = pick(rnd, g.arp);
  const arpRate = pick(rnd, g.arpRate);
  const arpInst = pick(rnd, g.arpInst);
  const sevenths = g.sevenths || (rnd() < 0.2 && def.genre !== 'retro');
  const swing = g.swing ?? 0;
  const density = (g.melody ?? 0.5) * (0.7 + rnd() * 0.6);
  const phraseA = motif(rnd, density);
  const phraseB = motif(rnd, density);
  const leadOctave = leadInst === 'brass' || leadInst === 'strings' || leadInst === 'choir' ? 12 : 24;
  const bars = Math.max(2, Math.ceil(seconds / bar));
  const intro = g.sparse ? 1 : bars >= 10 ? 2 : 1;
  const breakAt = bars >= 14 ? Math.floor(bars * 0.55) : -1;
  const at = (b, s) => b * bar + s * step16 + (s % 4 === 2 ? swing * step16 : 0);

  for (let b = 0; b < bars; b += 1) {
    const start = b * bar;
    const part = b < intro ? 'intro' : b === bars - 1 ? 'outro' : breakAt >= 0 && b >= breakAt && b < breakAt + 2 ? 'break' : 'main';
    const chordDegree = progression[Math.floor(b / chordBars) % progression.length];
    const tones = (sevenths ? [0, 2, 4, 6] : [0, 2, 4]).map((k) => degree(chordDegree + k));
    const rootNote = base + degree(chordDegree);

    // Pad: the chord held across the bar (one long chord over two bars when the genre is slow).
    if (padInst !== 'none' && (b % chordBars === 0)) {
      const len = Math.min(chordBars, bars - b) * bar * (part === 'outro' ? 1 : 0.98);
      for (const [i, k] of tones.entries()) play(duck, padInst, base + 12 + k, start, len, padInst === 'epiano' ? 0.09 : g.slowPad ? 0.08 : 0.065, (i - 1) * 0.45, b * 7 + i);
    }

    // Bass.
    if (part !== 'intro' || g.sparse) {
      const r = rootNote - 12;
      const fifth = r + 7;
      const notes = [];
      switch (part === 'outro' ? 'whole' : bassStyle) {
        case 'root': notes.push([0, 8, r], [8, 8, r]); break;
        case 'root8': for (let s = 0; s < 16; s += 2) notes.push([s, 2, r]); break;
        case 'eighths': for (let s = 0; s < 16; s += 2) notes.push([s, 2, s === 6 || s === 14 ? r + 12 : r]); break;
        case 'syncop': for (const [s, n] of [[0, r], [3, r], [6, fifth], [8, r], [10, r + 12], [14, fifth]]) notes.push([s, 2, n]); break;
        case 'pump': case 'offbeat': for (let s = 2; s < 16; s += 4) notes.push([s, 2, r]); break;
        case 'rolling': for (let s = 0; s < 16; s += 1) if (s % 4) notes.push([s, 1, r]); break;
        case 'walk': for (let s = 0; s < 16; s += 4) notes.push([s, 4, [r, base - 12 + tones[1], fifth, r + 12 - (s === 12 ? 1 : 0)][s / 4]]); break;
        case 'ostinato': for (let s = 0; s < 16; s += 2) notes.push([s, 2, s % 4 ? r + 12 : r]); break;
        case 'chipBass': for (let s = 0; s < 16; s += 2) notes.push([s, 2, s % 4 ? r + 12 : r]); break;
        case 'sub': if (b % chordBars === 0) notes.push([0, 16 * Math.min(chordBars, bars - b), r]); break;
        default: notes.push([0, 16, r]);
      }
      for (const [s, len, n] of notes) play(kit, bassInst, n, at(b, s), len * step16, 0.3, 0, b * 16 + s);
    }

    // Arpeggio (or strummed / broken chords).
    if (arpStyle && part !== 'outro') {
      const pool = [...tones.map((k) => base + 12 + k), base + 24 + tones[0]];
      const steps = arpRate;
      const order = { up: [0, 1, 2, 3], down: [3, 2, 1, 0], updown: [0, 1, 2, 3, 2, 1], broken: [0, 2, 1, 3], alberti: [0, 2, 1, 2], ostinato: [0, 3, 1, 3], slow: [0, 2, 3, 1], random: null }[arpStyle];
      if (arpStyle === 'strum') {
        for (const s of [0, 6, 8, 12]) pool.slice(0, 4).forEach((n, i) => play(duck, arpInst, n, at(b, s) + i * 0.018, step16 * 3, 0.055, (i - 1.5) * 0.25, b * 31 + s + i));
      } else {
        for (let s = 0; s < steps; s += 1) {
          const idx = order ? order[s % order.length] : Math.floor(rnd() * pool.length);
          const note = pool[idx % pool.length] + (arpInst === 'chip' || arpInst === 'bell' ? 12 : 0);
          const t = start + s * (bar / steps) + (steps === 8 && s % 2 ? swing * step16 : 0);
          play(duck, arpInst, note, t, bar / steps, part === 'break' ? 0.06 : 0.05, s % 2 ? 0.3 : -0.3, b * 64 + s);
        }
      }
    }

    // Melody: phrase A, A again with a new ending, phrase B, then A (one phrase is two bars).
    if (part === 'main' || (part === 'break' && g.sparse)) {
      const phraseIndex = Math.floor((b - intro) / 2) % 4;
      const phrase = phraseIndex === 2 ? phraseB : phraseA;
      const half = (b - intro) % 2;
      for (const n of phrase) {
        if (Math.floor(n.step / 8) !== half) continue;
        let d = n.deg;
        // On the strong beats, settle on a tone of the chord.
        if (n.step % 4 === 0) d = [0, 2, 4].map((k) => chordDegree + k).reduce((best, c) => (Math.abs(c - d) < Math.abs(best - d) ? c : best), chordDegree);
        if (phraseIndex === 1 && n === phrase[phrase.length - 1]) d = chordDegree;
        const t = at(b, (n.step % 8) * 2);
        play(kit, leadInst, base + leadOctave + degree(d), t, n.len * step16 * 2, g.sparse ? 0.11 : 0.12, 0.1, b * 97 + n.step);
      }
    }

    // Drums (with a fill before a break or the end).
    if (pattern && (part === 'main' || (part === 'break' && drumStyle === 'pulse'))) {
      const fill = b + 1 === breakAt || b === bars - 2;
      for (let s = 0; s < 16; s += 1) {
        const t = at(b, s);
        for (const [kind, line] of Object.entries(pattern)) if (line[s] === 'x' && !(fill && s >= 12 && kind !== 'k')) drumHit(kit, kind, t, s, drumStyle, rnd, 1);
        if (fill && s >= 12) drumHit(kit, pattern.t ? 't' : 's', t, s + b, drumStyle, rnd, 0.5 + (s - 12) * 0.15);
      }
    }
    // The ending: a kick and a cymbal on the last chord.
    if (part === 'outro' && pattern) { drumHit(kit, 'k', start, 0, drumStyle, rnd, 1); kit.noise(start, 1.5, 0.12, { color: 0.9, decay: 3 }); }
  }

  if (g.sidechain) kit.addFrom(duck, (t) => { const x = (t % beat) / beat; return 0.35 + 0.65 * Math.min(1, x * 2.2); });
  if (g.delay) kit.delay(beat * 0.75, 0.4, 0.35);
  if (g.lofi) {
    // Vinyl: a quiet hiss and crackle, the top end rolled off.
    kit.band(0, seconds, 0.015, { from: 3000, q: 0.7, a: 0.5, r: 0.5, seed: 5 });
    const crackle = random(hashString(`${def.id}:vinyl`));
    for (let i = 0; i < seconds * 7; i += 1) kit.noise(crackle() * seconds, 0.004, 0.08 + crackle() * 0.1, { color: 1, decay: 600, seed: i });
    kit.lowpass(0.45);
  }
  kit.reverb(g.reverb ?? 0.15, g.size ?? 1);
  kit.highpass(30);
  return kit.master({ rms: 0.15, drive: 1.3, fadeIn: 0.03, fadeOut: Math.min(2.5, seconds / 6) });
}
