// ISO-BMFF (MP4) muxer for encoded video (H.264 in avcC form) and AAC audio
// chunks. Writes a plain, non-fragmented file: ftyp + moov + mdat (moov first
// when fastStart is on). Sample bytes are kept as separate arrays and joined
// once in finalize(), so large outputs are not copied over and over.

import { box, concat, encodedChunkBytes, fullBox, toU8, write } from './bytes.js';

const MOVIE_TIMESCALE = 1000;
const MAX_U32 = 0xffffffff;
const CHUNK_SECONDS = 0.5;
const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Two-byte (or five-byte, for unusual rates) AAC-LC AudioSpecificConfig. */
export function aacAudioSpecificConfig(sampleRate, channels) {
  const index = AAC_RATES.indexOf(sampleRate);
  if (index >= 0) {
    const bits = (2 << 11) | (index << 7) | ((channels & 0xf) << 3);
    return new Uint8Array([bits >> 8, bits & 0xff]);
  }
  // Escape value 15 followed by the explicit 24-bit rate: 5+4+24+4+3 = 40 bits.
  const hi = (2 << 3) | 0x7;
  return new Uint8Array([
    hi, 0x80 | (sampleRate >>> 17), (sampleRate >>> 9) & 0xff, (sampleRate >>> 1) & 0xff,
    ((sampleRate & 1) << 7) | ((channels & 0xf) << 3),
  ]);
}

const scaleTime = (value, from, to) => Math.round((value * to) / from);

export class Mp4Muxer {
  constructor({ video, audio = null, fastStart = true }) {
    this.fastStart = fastStart;
    this.tracks = [];
    if (video) {
      this.video = this.#track('video', video.timescale ?? 90000, video);
    }
    if (audio) {
      this.audio = this.#track('audio', audio.sampleRate, audio);
    }
  }

  #track(kind, timescale, options) {
    const track = { kind, id: this.tracks.length + 1, timescale, options, description: null, samples: [] };
    this.tracks.push(track);
    return track;
  }

  addVideoChunk(chunk, meta) { this.#add(this.video, chunk, meta); }
  addAudioChunk(chunk, meta) { this.#add(this.audio, chunk, meta); }

  #add(track, chunk, meta) {
    if (!track) throw new Error('MP4 muxer: this track was not configured');
    const description = meta?.decoderConfig?.description;
    if (description && !track.description) track.description = toU8(description).slice();
    track.samples.push({
      data: encodedChunkBytes(chunk),
      timestamp: chunk.timestamp,
      duration: chunk.duration ?? 0,
      key: chunk.type === 'key',
    });
  }

  finalize() {
    const tracks = this.tracks.filter((track) => track.samples.length > 0);
    if (!tracks.length) throw new Error('MP4 muxer: no samples were added');
    const start = Math.min(...tracks.map((track) => track.samples[0].timestamp));
    for (const track of tracks) layoutTrack(track, start);

    // Interleave the chunks of all tracks by their start time.
    const chunks = tracks.flatMap((track) => track.chunks)
      .sort((a, b) => a.seconds - b.seconds || a.track.id - b.track.id);
    let payload = 0;
    for (const chunk of chunks) {
      chunk.relative = payload;
      payload += chunk.size;
    }

    const ftyp = box('ftyp', write((w) => w.ascii('isom').u32(512).ascii('isomiso2avc1mp41')));
    const largeMdat = payload + 8 > MAX_U32;
    const mdatHeader = write((w) => {
      if (largeMdat) w.u32(1).ascii('mdat').u64(payload + 16);
      else w.u32(payload + 8).ascii('mdat');
    });
    const moovSize = (co64) => buildMoov(tracks, 0, co64).length;
    let co64 = false;
    let dataStart = ftyp.length + mdatHeader.length + (this.fastStart ? moovSize(false) : 0);
    if (dataStart + payload > MAX_U32) {
      co64 = true;
      if (this.fastStart) dataStart = ftyp.length + mdatHeader.length + moovSize(true);
    }
    const moov = buildMoov(tracks, dataStart, co64);

    const samples = [];
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.count; i++) samples.push(chunk.track.samples[chunk.first + i].data);
    }
    return this.fastStart
      ? concat([ftyp, moov, mdatHeader, samples])
      : concat([ftyp, mdatHeader, samples, moov]);
  }
}

/** Sample times, durations and chunk grouping for one track (all in track units). */
function layoutTrack(track, start) {
  const { samples, timescale } = track;
  const times = samples.map((sample) => Math.round(((sample.timestamp - start) * timescale) / 1e6));
  for (let i = 1; i < times.length; i++) if (times[i] <= times[i - 1]) times[i] = times[i - 1] + 1;
  const durations = times.map((time, i) => (i + 1 < times.length ? times[i + 1] - time : 0));
  const last = samples.length - 1;
  durations[last] = Math.max(1, scaleTime(samples[last].duration, 1e6, timescale) || durations[last - 1] || 1);
  track.offset = times[0];
  track.durations = durations;
  track.mediaDuration = times[last] - times[0] + durations[last];

  track.chunks = [];
  let chunk = null;
  for (let i = 0; i < samples.length; i++) {
    if (!chunk || times[i] - chunk.time >= CHUNK_SECONDS * timescale) {
      chunk = { track, first: i, count: 0, size: 0, time: times[i], seconds: times[i] / timescale };
      track.chunks.push(chunk);
    }
    chunk.count++;
    chunk.size += samples[i].data.length;
  }
}

function buildMoov(tracks, dataStart, co64) {
  const movieDuration = Math.max(...tracks.map((track) => trackMovieDuration(track)));
  const mvhd = fullBox('mvhd', 0, 0, write((w) => {
    w.u32(0).u32(0).u32(MOVIE_TIMESCALE).u32(movieDuration).u32(0x00010000).u16(0x0100).zeros(10);
    for (const value of MATRIX) w.u32(value);
    w.zeros(24).u32(Math.max(...tracks.map((track) => track.id)) + 1);
  }));
  return box('moov', mvhd, tracks.map((track) => buildTrak(track, dataStart, co64)));
}

const toMovie = (track, value) => scaleTime(value, track.timescale, MOVIE_TIMESCALE);
const trackMovieDuration = (track) => toMovie(track, track.offset) + toMovie(track, track.mediaDuration);

function buildTrak(track, dataStart, co64) {
  const video = track.kind === 'video';
  const { width = 0, height = 0 } = video ? track.options : {};
  const tkhd = fullBox('tkhd', 0, 3, write((w) => {
    w.u32(0).u32(0).u32(track.id).u32(0).u32(trackMovieDuration(track)).zeros(8);
    w.u16(0).u16(0).u16(video ? 0 : 0x0100).u16(0);
    for (const value of MATRIX) w.u32(value);
    w.u32(width * 65536).u32(height * 65536);
  }));
  // A track that starts after the movie start gets an empty edit first.
  const edts = track.offset > 0 ? box('edts', fullBox('elst', 0, 0, write((w) => {
    w.u32(2);
    w.u32(toMovie(track, track.offset)).i32(-1).u16(1).u16(0);
    w.u32(toMovie(track, track.mediaDuration)).i32(0).u16(1).u16(0);
  }))) : null;
  const mdhd = fullBox('mdhd', 0, 0, write((w) => {
    w.u32(0).u32(0).u32(track.timescale).u32(track.mediaDuration).u16(0x55c4).u16(0);
  }));
  const hdlr = fullBox('hdlr', 0, 0, write((w) => {
    w.u32(0).ascii(video ? 'vide' : 'soun').zeros(12).ascii(video ? 'VideoHandler' : 'SoundHandler').u8(0);
  }));
  const mediaHeader = video
    ? fullBox('vmhd', 0, 1, write((w) => w.zeros(8)))
    : fullBox('smhd', 0, 0, write((w) => w.zeros(4)));
  const dinf = box('dinf', fullBox('dref', 0, 0, write((w) => w.u32(1)), fullBox('url ', 0, 1)));
  const minf = box('minf', mediaHeader, dinf, buildStbl(track, dataStart, co64));
  return box('trak', tkhd, edts, box('mdia', mdhd, hdlr, minf));
}

function buildStbl(track, dataStart, co64) {
  const { samples, durations, chunks } = track;
  const stsd = fullBox('stsd', 0, 0, write((w) => w.u32(1)),
    track.kind === 'video' ? avc1Entry(track) : mp4aEntry(track));

  const runs = [];
  for (const duration of durations) {
    const run = runs[runs.length - 1];
    if (run && run[1] === duration) run[0]++;
    else runs.push([1, duration]);
  }
  const stts = fullBox('stts', 0, 0, write((w) => {
    w.u32(runs.length);
    for (const [count, delta] of runs) w.u32(count).u32(delta);
  }));

  let stss = null;
  if (track.kind === 'video' && samples.some((sample) => !sample.key)) {
    const keys = [];
    samples.forEach((sample, i) => { if (sample.key) keys.push(i + 1); });
    stss = fullBox('stss', 0, 0, write((w) => {
      w.u32(keys.length);
      for (const number of keys) w.u32(number);
    }));
  }

  const stscRuns = [];
  chunks.forEach((chunk, i) => {
    if (!stscRuns.length || stscRuns[stscRuns.length - 1][1] !== chunk.count) stscRuns.push([i + 1, chunk.count]);
  });
  const stsc = fullBox('stsc', 0, 0, write((w) => {
    w.u32(stscRuns.length);
    for (const [first, count] of stscRuns) w.u32(first).u32(count).u32(1);
  }));
  const stsz = fullBox('stsz', 0, 0, write((w) => {
    w.u32(0).u32(samples.length);
    for (const sample of samples) w.u32(sample.data.length);
  }, 12 + samples.length * 4));
  const stco = fullBox(co64 ? 'co64' : 'stco', 0, 0, write((w) => {
    w.u32(chunks.length);
    for (const chunk of chunks) {
      if (co64) w.u64(dataStart + chunk.relative);
      else w.u32(dataStart + chunk.relative);
    }
  }));
  return box('stbl', stsd, stts, stss, stsc, stsz, stco);
}

function avc1Entry(track) {
  if (!track.description) throw new Error('MP4 muxer: the video encoder gave no avcC description');
  const { width, height } = track.options;
  const fields = write((w) => {
    w.zeros(6).u16(1).u16(0).u16(0).zeros(12).u16(width).u16(height);
    w.u32(0x00480000).u32(0x00480000).u32(0).u16(1).zeros(32).u16(0x0018).i16(-1);
  });
  return box('avc1', fields, box('avcC', track.description));
}

/** Descriptor tag + 4-byte expandable length + body (MPEG-4 Systems). */
function descriptor(tag, ...parts) {
  const body = concat(parts);
  const n = body.length;
  return concat([new Uint8Array([tag, 0x80 | ((n >> 21) & 0x7f), 0x80 | ((n >> 14) & 0x7f), 0x80 | ((n >> 7) & 0x7f), n & 0x7f]), body]);
}

function mp4aEntry(track) {
  const { sampleRate, channels } = track.options;
  const asc = track.description ?? aacAudioSpecificConfig(sampleRate, channels);
  const fields = write((w) => {
    w.zeros(6).u16(1).zeros(8).u16(channels).u16(16).u16(0).u16(0).u32(Math.min(sampleRate, 65535) * 65536);
  });
  const decoderConfig = descriptor(0x04,
    write((w) => w.u8(0x40).u8((0x05 << 2) | 1).u24(0).u32(0).u32(0)),
    descriptor(0x05, asc));
  const esDescriptor = descriptor(0x03, write((w) => w.u16(track.id).u8(0)), decoderConfig,
    descriptor(0x06, new Uint8Array([0x02])));
  return box('mp4a', fields, fullBox('esds', 0, 0, esDescriptor));
}
