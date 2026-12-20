// A mix of sound as a file: which formats there are, what each can hold, and the bytes.
import { AAC_RATES, encodeAAC } from './soundcodecs/aac.js';
import { AC3_RATES, encodeAC3 } from './soundcodecs/ac3.js';
import { join } from './soundcodecs/bits.js';
import { bitsOf, matroskaFile, oggFile, packSamples, wavFile } from './soundcodecs/containers.js';
import { encodeFLAC } from './soundcodecs/flac.js';
import { MPEG_RATES, encodeMP2 } from './soundcodecs/mp2.js';
import { encodeMP3 } from './soundcodecs/mp3.js';
import { encodeVorbis } from './soundcodecs/vorbis.js';

/** The kinds of files, with the codecs each can have inside. */
export const CONTAINERS = { AAC: ['AAC'], AC3: ['AC3'], FLAC: ['FLAC'], MATROSKA: ['FLAC', 'PCM', 'AAC', 'AC3', 'MP2', 'MP3', 'VORBIS'], MP2: ['MP2'], MP3: ['MP3'], OGG: ['VORBIS', 'FLAC'], WAV: ['PCM'] };
export const codecsOf = (container) => CONTAINERS[container];
/** How the samples of a codec without loss can be stored; those with loss have no such choice. */
export const formatsOf = (codec) => ({ PCM: ['U8', 'S16', 'S24', 'S32', 'F32', 'F64'], FLAC: ['S16', 'S24'] })[codec] ?? ['S16'];
export const isLossy = (codec) => !['PCM', 'FLAC'].includes(codec);
const FILES = { AAC: ['aac', 'audio/aac'], AC3: ['ac3', 'audio/ac3'], FLAC: ['flac', 'audio/flac'], MATROSKA: ['mka', 'audio/x-matroska'], MP2: ['mp2', 'audio/mpeg'], MP3: ['mp3', 'audio/mpeg'], OGG: ['ogg', 'audio/ogg'], WAV: ['wav', 'audio/wav'] };
const RATES = { AAC: AAC_RATES, AC3: AC3_RATES, MP2: MPEG_RATES.flat(), MP3: MPEG_RATES.flat() };
/** The most channels a codec can have. */
export const channelsIn = (codec) => ({ MP2: 2, MP3: 2, AC3: 6 })[codec] ?? 8;
/** The sample rate nearest to the one asked for that a codec has. */
export const rateFor = (codec, rate) => (RATES[codec] ?? [rate]).reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a));

const FLAC_MARK = Uint8Array.of(102, 76, 97, 67); // fLaC
const FLAC_INFO = Uint8Array.of(128, 0, 0, 34);
const NO_NOTES = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0);
const paged = (headers, packets) => { const list = [...headers.map((bytes) => ({ bytes, granule: 0 })), ...packets]; list.headers = headers.length - 1; return oggFile(list); };

/** Each codec's work: { packets, track (what Matroska says of them), own() → the file without a container around it, paged() → the Ogg file }. */
const WORK = {
  async PCM(mix, { format }) {
    const size = 2048;
    const bits = bitsOf(format);
    const count = mix.channels[0].length;
    const packets = () => Array.from({ length: Math.ceil(count / size) }, (_, i) => { const to = Math.min(count, (i + 1) * size); return { bytes: packSamples(mix.channels, format, i * size, to), samples: to - i * size }; });
    return { packets, track: { id: format[0] === 'F' ? 'A_PCM/FLOAT/IEEE' : 'A_PCM/INT/LIT', bits }, own: () => wavFile(mix, format) };
  },
  async FLAC(mix, { format, ...how }) {
    const bits = bitsOf(format);
    const f = await encodeFLAC(mix, { bits, ...how });
    if (!f) return null;
    const lead = join([FLAC_MARK, FLAC_INFO, f.info]);
    const first = () => join([Uint8Array.of(0x7f, 70, 76, 65, 67, 1, 0, 0, 1), FLAC_MARK, Uint8Array.of(0, 0, 0, 34), f.info]);
    let at = 0;
    return { packets: () => f.frames, track: { id: 'A_FLAC', private: lead, bits }, own: () => join([lead, ...f.frames.map((x) => x.bytes)]), paged: () => paged([first(), join([Uint8Array.of(0x84, 0, 0, 8), NO_NOTES])], f.frames.map(({ bytes, samples }) => ({ bytes, granule: at += samples }))) };
  },
  async AAC(mix, how) {
    const f = await encodeAAC(mix, how);
    return f && { packets: () => f.frames, track: { id: 'A_AAC', private: f.setup, delay: 1024 }, own: () => join(f.frames.flatMap((x) => [f.head(x), x.bytes])) };
  },
  async AC3(mix, how) { const f = await encodeAC3(mix, how); return f && { packets: () => f, track: { id: 'A_AC3', delay: 256 }, own: () => join(f.map((x) => x.bytes)) }; },
  async MP2(mix, how) { const f = await encodeMP2(mix, how); return f && { packets: () => f, track: { id: 'A_MPEG/L2', delay: 481 }, own: () => join(f.map((x) => x.bytes)) }; },
  async MP3(mix, how) { const f = await encodeMP3(mix, how); return f && { packets: () => f, track: { id: 'A_MPEG/L3', delay: 481 }, own: () => join(f.map((x) => x.bytes)) }; },
  async VORBIS(mix, how) {
    const f = await encodeVorbis(mix, how);
    if (!f) return null;
    const laced = (n) => [...Array(Math.floor(n / 255)).fill(255), n % 255];
    const [a, b, c] = f.headers;
    return { packets: () => f.packets, track: { id: 'A_VORBIS', private: join([Uint8Array.of(2, ...laced(a.length), ...laced(b.length)), a, b, c]) }, paged: () => paged(f.headers, f.packets) };
  },
};

/** A mix ({ rate, channels, layout }) as a file: { bytes, extension, type }, or null when it was stopped. `bitrate` is in kbit/s. */
export async function encodeSound(mix, { container = 'FLAC', codec = codecsOf(container)[0], format = 'S16', bitrate = 192, onProgress, isCancelled } = {}) {
  if (!codecsOf(container)?.includes(codec)) throw new Error(`${container} files have no ${codec} inside`);
  if (mix.channels.length > channelsIn(codec)) throw new Error(`${codec} has ${channelsIn(codec)} channels at most`);
  if (rateFor(codec, mix.rate) !== mix.rate) throw new Error(`${codec} has no sample rate of ${mix.rate} Hz`);
  const done = await WORK[codec](mix, { format, bitrate, onProgress, isCancelled });
  if (!done) return null;
  const [extension, type] = FILES[container];
  const bytes = container === 'MATROSKA' ? matroskaFile(done.packets(), done.track, { rate: mix.rate, channels: mix.channels.length }) : container === 'OGG' ? done.paged() : done.own();
  return { bytes, extension, type };
}
