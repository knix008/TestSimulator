// Layered render files put together: two halves of the samples made one picture, and the noise taken out of one that was saved with what a denoiser needs.
import { exr } from './comp/files.js';
import { channelNames, readExr } from './exr.js';

/** Passes that are numbers of a thing or a place, not light: they are taken from the first file. */
const KEPT = /^(Depth|IndexOB|IndexMA|UV|Vector|Position|Mist|Crypto\w*\d*)$/;
const samplesNote = (layer) => `cycles.${layer}.samples`;

/** The channels of a file by name, one number a pixel each. */
function channelsOf(bytes) {
  const file = readExr(bytes);
  const part = file.parts[0];
  if (file.parts.some((p) => p.width !== part.width || p.height !== part.height)) throw new Error('The parts of the file are not of one size');
  const notes = {};
  const channels = {};
  for (const p of file.parts) {
    for (const [k, v] of Object.entries(p.attributes)) if (typeof v === 'string' && !['name', 'type', 'view'].includes(k)) notes[k] = v;
    for (const c of p.channels ?? []) channels[c.name] = c;
  }
  return { width: part.width, height: part.height, channels, notes, views: file.views };
}
const widened = (data, at, deep) => { const out = new Float32Array(data.length * 4); for (let i = 0; i < data.length; i++) out[i * 4] = data[i]; return { data: out, at, full: deep }; };
const written = ({ width, height, channels, notes }) => exr(width, height, Object.fromEntries(Object.entries(channels).map(([name, c]) => [name, widened(c.data, 0, c.type !== 'HALF')])), { depth: '16', codec: 'ZIP', notes });

/** Two files of the same picture, rendered with other samples: every light pass by how many samples each has. Returns the bytes of the new file. */
export async function mergeRenders(first, second) {
  const [a, b] = [channelsOf(first), channelsOf(second)];
  if (a.width !== b.width || a.height !== b.height) throw new Error(`The pictures are not of one size: ${a.width}×${a.height} and ${b.width}×${b.height}`);
  const names = Object.keys(a.channels);
  const missing = [...names.filter((n) => !b.channels[n]), ...Object.keys(b.channels).filter((n) => !a.channels[n])];
  if (missing.length) throw new Error(`Only one of the files has ${missing.slice(0, 4).join(', ')}`);
  const count = (f, layer) => Number(f.notes[samplesNote(layer)] ?? Object.entries(f.notes).find(([k]) => /^cycles\..*\.samples$/.test(k))?.[1] ?? NaN);
  const channels = {};
  const notes = { ...a.notes };
  for (const name of names) {
    const { layer, pass } = channelNames(name, a.views);
    const [p, q] = [a.channels[name], b.channels[name]];
    const [m, n] = [count(a, layer), count(b, layer)];
    // Files that do not say how many samples they have count alike.
    const [u, v] = m > 0 && n > 0 ? [m / (m + n), n / (m + n)] : [0.5, 0.5];
    if (m > 0 && n > 0 && samplesNote(layer) in notes) notes[samplesNote(layer)] = String(m + n);
    const data = new Float32Array(p.data.length);
    if (KEPT.test(pass)) data.set(p.data);
    else if (pass === 'Debug Sample Count') for (let i = 0; i < data.length; i++) data[i] = p.data[i] + q.data[i];
    else for (let i = 0; i < data.length; i++) data[i] = p.data[i] * u + q.data[i] * v;
    channels[name] = { data, type: p.type };
  }
  return written({ ...a, channels, notes });
}

/**
 * The same file with the noise out of its combined picture. `run({ color, albedo, normal, hdr })` is the denoiser; it gets the picture before any
 * denoising when the file holds one. A layer without denoising passes is an error.
 */
export async function denoiseRender(bytes, run) {
  const f = channelsOf(bytes);
  const layers = new Map();
  for (const name of Object.keys(f.channels)) {
    const n = channelNames(name, f.views);
    const key = `${n.layer}\0${n.view}`;
    if (!layers.has(key)) layers.set(key, {});
    (layers.get(key)[n.pass] ??= {})[n.channel] = name;
  }
  const picture = (set, letters) => {
    if (!set || !letters.slice(0, 3).every((c) => set[c])) return null;
    const data = new Float32Array(f.width * f.height * 4);
    letters.forEach((c, at) => { const from = set[c] && f.channels[set[c]].data; for (let i = 0; i < f.width * f.height; i++) data[i * 4 + at] = from ? from[i] : 1; });
    return { width: f.width, height: f.height, data };
  };
  let done = 0;
  for (const passes of layers.values()) {
    const combined = passes.Combined;
    const color = picture(passes['Noisy Image'] ?? combined, [...'RGBA']);
    const [albedo, normal] = [picture(passes['Denoising Albedo'], [...'RGB']), picture(passes['Denoising Normal'], [...'XYZ']) ?? picture(passes['Denoising Normal'], [...'RGB'])];
    if (!combined || !color || !albedo || !normal) continue;
    const clean = await run({ color, albedo, normal, hdr: true });
    [...'RGB'].forEach((c, at) => { const to = new Float32Array(f.width * f.height); for (let i = 0; i < to.length; i++) to[i] = clean.data[i * 4 + at]; f.channels[combined[c]] = { ...f.channels[combined[c]], data: to }; });
    done++;
  }
  if (!done) throw new Error('The file has no denoising data: turn on Denoising Data in the view layer and save a layered OpenEXR');
  return written(f);
}
