// WebM (a Matroska subset) muxer for VP8 / VP9 video and Opus audio chunks.
// Everything is collected in memory and laid out once in finalize(), so the
// Segment, SeekHead and Cues get exact sizes and positions.

import { concat, encodedChunkBytes, flatten, toU8, write } from './bytes.js';

const ID = {
  EBML: 0x1a45dfa3, EBMLVersion: 0x4286, EBMLReadVersion: 0x42f7, EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3, DocType: 0x4282, DocTypeVersion: 0x4287, DocTypeReadVersion: 0x4285,
  Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, MuxingApp: 0x4d80, WritingApp: 0x5741, Duration: 0x4489,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackUID: 0x73c5, TrackType: 0x83,
  FlagLacing: 0x9c, CodecID: 0x86, CodecPrivate: 0x63a2, DefaultDuration: 0x23e383,
  CodecDelay: 0x56aa, SeekPreRoll: 0x56bb, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba,
  Audio: 0xe1, SamplingFrequency: 0xb5, Channels: 0x9f,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3,
  Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
};

const VIDEO_TRACK = 1;
const AUDIO_TRACK = 2;
const MAX_CLUSTER_MS = 5000;
const OPUS_PRE_SKIP = 312;

function idBytes(id) {
  const out = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return new Uint8Array(out);
}

/** EBML variable-size integer; `length` forces a width (1..8). */
export function vint(value, length = 0) {
  let size = length;
  if (!size) {
    size = 1;
    while (size < 8 && value >= 2 ** (7 * size) - 1) size++;
  }
  const out = new Uint8Array(size);
  let v = value;
  for (let i = size - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (size - 1);
  return out;
}

/** Element as a list of parts (not yet joined): [id, size, ...body]. */
function el(id, ...children) {
  const body = flatten(children);
  let size = 0;
  for (const part of body) size += part.length;
  return [idBytes(id), vint(size), ...body];
}

function uintBytes(value, width = 0) {
  const out = [];
  let v = value;
  do {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  } while (v > 0);
  while (out.length < width) out.unshift(0);
  return new Uint8Array(out);
}

const uint = (id, value, width) => el(id, uintBytes(value, width));
const float = (id, value) => el(id, write((w) => w.f64(value)));
const str = (id, text) => el(id, write((w) => w.utf8(text)));
const size = (parts) => flatten(parts).reduce((sum, part) => sum + part.length, 0);

/** 19-byte OpusHead (channel mapping family 0 for mono / stereo, 1 above). */
export function opusHead(sampleRate, channels, preSkip = OPUS_PRE_SKIP) {
  return write((w) => {
    w.ascii('OpusHead').u8(1).u8(channels).u16le(preSkip).u32le(sampleRate).i16le(0);
    if (channels <= 2) {
      w.u8(0);
    } else {
      // Family 1: one stream per channel, no coupled pairs.
      w.u8(1).u8(channels).u8(0);
      for (let i = 0; i < channels; i++) w.u8(i);
    }
  });
}

export class WebmMuxer {
  constructor({ video, audio = null }) {
    this.video = video ?? null;
    this.audio = audio ?? null;
    this.audioPrivate = null;
    this.blocks = [];
  }

  addVideoChunk(chunk) {
    if (!this.video) throw new Error('WebM muxer: no video track was configured');
    this.#add(VIDEO_TRACK, chunk, chunk.type === 'key');
  }

  addAudioChunk(chunk, meta) {
    if (!this.audio) throw new Error('WebM muxer: no audio track was configured');
    const description = meta?.decoderConfig?.description;
    if (description && !this.audioPrivate) this.audioPrivate = toU8(description).slice();
    this.#add(AUDIO_TRACK, chunk, true);
  }

  #add(track, chunk, key) {
    this.blocks.push({
      track, key, timestamp: chunk.timestamp, duration: chunk.duration ?? 0,
      data: encodedChunkBytes(chunk), order: this.blocks.length,
    });
  }

  finalize() {
    if (!this.blocks.length) throw new Error('WebM muxer: no frames were added');
    const start = Math.min(...this.blocks.map((block) => block.timestamp));
    // Video before audio at equal times, so a keyframe opens its cluster.
    const blocks = this.blocks
      .map((block) => ({ ...block, ms: Math.round((block.timestamp - start) / 1000) }))
      .sort((a, b) => a.ms - b.ms || a.track - b.track || a.order - b.order);

    const clusters = [];
    let cluster = null;
    for (const block of blocks) {
      const videoKey = block.track === VIDEO_TRACK && block.key;
      if (!cluster || (videoKey && cluster.blocks.length) || block.ms - cluster.ms >= MAX_CLUSTER_MS) {
        cluster = { ms: block.ms, blocks: [], cue: videoKey };
        clusters.push(cluster);
      }
      cluster.blocks.push(block);
    }
    const last = blocks[blocks.length - 1];
    const durationMs = Math.max(...blocks.map((block) => block.ms + block.duration / 1000), last.ms);

    const header = el(ID.EBML,
      uint(ID.EBMLVersion, 1), uint(ID.EBMLReadVersion, 1), uint(ID.EBMLMaxIDLength, 4),
      uint(ID.EBMLMaxSizeLength, 8), str(ID.DocType, 'webm'), uint(ID.DocTypeVersion, 4),
      uint(ID.DocTypeReadVersion, 2));
    const info = el(ID.Info, uint(ID.TimecodeScale, 1000000), str(ID.MuxingApp, 'video-export'),
      str(ID.WritingApp, 'video-export'), float(ID.Duration, durationMs));
    const tracks = el(ID.Tracks, this.#trackEntries());
    const clusterParts = clusters.map((c) => el(ID.Cluster, uint(ID.Timecode, c.ms),
      c.blocks.map((block) => el(ID.SimpleBlock, vint(block.track),
        write((w) => w.i16(block.ms - c.ms).u8(block.key ? 0x80 : 0)), block.data))));

    // Positions are relative to the start of the Segment's data.
    const seekHeadSize = size(this.#seekHead(0, 0, 0));
    const infoAt = seekHeadSize;
    const tracksAt = infoAt + size(info);
    let position = tracksAt + size(tracks);
    clusters.forEach((c, i) => {
      c.position = position;
      position += size(clusterParts[i]);
    });
    const cuesAt = position;
    const cuePoints = clusters.filter((c) => c.cue).map((c) => el(ID.CuePoint, uint(ID.CueTime, c.ms),
      el(ID.CueTrackPositions, uint(ID.CueTrack, VIDEO_TRACK), uint(ID.CueClusterPosition, c.position))));
    const cues = cuePoints.length ? el(ID.Cues, cuePoints) : [];

    const body = [this.#seekHead(infoAt, tracksAt, cuePoints.length ? cuesAt : 0), info, tracks, clusterParts, cues];
    const segment = [idBytes(ID.Segment), vint(size(body), 8), body];
    return concat([header, segment]);
  }

  /** SeekHead with fixed-width positions so its size does not depend on them. */
  #seekHead(infoAt, tracksAt, cuesAt) {
    const seek = (id, at) => el(ID.Seek, el(ID.SeekID, idBytes(id)), uint(ID.SeekPosition, at, 8));
    return el(ID.SeekHead, seek(ID.Info, infoAt), seek(ID.Tracks, tracksAt),
      this.#hasCues() ? seek(ID.Cues, cuesAt) : []);
  }

  #hasCues() {
    return this.blocks.some((block) => block.track === VIDEO_TRACK && block.key);
  }

  #trackEntries() {
    const entries = [];
    if (this.video) {
      const { width, height, codec = 'V_VP9', frameRate } = this.video;
      entries.push(el(ID.TrackEntry, uint(ID.TrackNumber, VIDEO_TRACK), uint(ID.TrackUID, VIDEO_TRACK),
        uint(ID.TrackType, 1), uint(ID.FlagLacing, 0), str(ID.CodecID, codec),
        frameRate ? uint(ID.DefaultDuration, Math.round(1e9 / frameRate)) : [],
        el(ID.Video, uint(ID.PixelWidth, width), uint(ID.PixelHeight, height))));
    }
    if (this.audio) {
      const { sampleRate, channels, codec = 'A_OPUS' } = this.audio;
      const head = this.audioPrivate ?? opusHead(sampleRate, channels);
      const preSkip = head.length >= 12 ? head[10] | (head[11] << 8) : 0;
      entries.push(el(ID.TrackEntry, uint(ID.TrackNumber, AUDIO_TRACK), uint(ID.TrackUID, AUDIO_TRACK),
        uint(ID.TrackType, 2), uint(ID.FlagLacing, 0), str(ID.CodecID, codec), el(ID.CodecPrivate, head),
        uint(ID.CodecDelay, Math.round((preSkip * 1e9) / 48000)), uint(ID.SeekPreRoll, 80000000),
        el(ID.Audio, float(ID.SamplingFrequency, sampleRate), uint(ID.Channels, channels))));
    }
    return entries;
  }
}
