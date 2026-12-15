// Exact video frames for export, through WebCodecs: the file is demuxed (MP4/MOV or WebM), samples
// are fetched by byte range and decoded forward. Seeking a video element per frame is slow and not
// exact; this walks the stream once and only jumps back to a key frame when it has to.
//
//   const reader = await openFrameReader(url);   // null when the file or codec is not supported
//   const frame = await reader.frameAt(1.25);     // a VideoFrame owned by the reader: draw, don't close
//   reader.close();
import { demuxMp4, looksLikeMp4 } from './demux-mp4.js';
import { demuxWebm, looksLikeWebm } from './demux-webm.js';

const WINDOW = 4 * 1024 * 1024; // bytes per cached read
const WINDOWS = 4; // cached windows
const MAX_QUEUE = 8; // chunks waiting in the decoder
const MAX_AHEAD = 48; // chunks fed past the wanted one before we stop and wait
const PREFETCH = 6; // chunks kept in flight past the answer, so the next call rarely waits
const JUMP = 3; // seconds ahead past a key frame that make a seek cheaper than decoding on
const STALL_MS = 2000; // no output for this long: flush to get the frames out

// ---------- byte readers ----------

/** A reader over bytes already in memory. */
export function memoryReader(bytes) {
  return { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, Math.min(offset + length, bytes.length)) };
}

/** A reader over a Blob or File. */
export function blobReader(blob) {
  return {
    size: blob.size,
    read: async (offset, length) => new Uint8Array(await blob.slice(offset, Math.min(offset + length, blob.size)).arrayBuffer()),
  };
}

/** Recent windows of a file, oldest first out; `load(start)` fetches one window. */
class WindowCache {
  constructor(size, load) {
    this.size = size;
    this.load = load;
    this.windows = new Map(); // start → Promise<Uint8Array>
  }

  window(start) {
    let w = this.windows.get(start);
    if (w) {
      this.windows.delete(start); // re-insert: Map order is the recency order
    } else {
      w = this.load(start);
      w.catch(() => this.windows.delete(start));
    }
    this.windows.set(start, w);
    while (this.windows.size > WINDOWS) this.windows.delete(this.windows.keys().next().value);
    return w;
  }

  async read(offset, length) {
    const end = Math.min(offset + length, this.size);
    if (end <= offset) return new Uint8Array(0);
    const first = Math.floor(offset / WINDOW) * WINDOW;
    if (end <= first + WINDOW) {
      const w = await this.window(first);
      return w.subarray(offset - first, end - first);
    }
    const out = new Uint8Array(end - offset);
    for (let start = first; start < end; start += WINDOW) {
      const w = await this.window(start);
      const from = Math.max(offset, start);
      const to = Math.min(end, start + w.length);
      out.set(w.subarray(from - start, to - start), from - offset);
    }
    return out;
  }
}

/**
 * A reader for `url` through HTTP range requests, with a few cached windows so reading samples in
 * order costs one request per few megabytes. A server that ignores Range gets the file read once.
 */
export async function rangeReader(url) {
  const probe = await fetch(url, { headers: { Range: 'bytes=0-0' } });
  if (probe.status === 200) return memoryReader(new Uint8Array(await probe.arrayBuffer()));
  if (probe.status !== 206) throw new Error(`HTTP ${probe.status}`);
  probe.body?.cancel().catch(() => {});
  let size = Number(/\/(\d+)\s*$/.exec(probe.headers.get('Content-Range') ?? '')?.[1]);
  if (!Number.isFinite(size)) {
    const head = await fetch(url, { method: 'HEAD' });
    size = Number(head.headers.get('Content-Length'));
  }
  if (!Number.isFinite(size) || size <= 0) {
    const whole = await fetch(url);
    return memoryReader(new Uint8Array(await whole.arrayBuffer()));
  }
  let whole = null; // set when the server stops honouring Range
  const cache = new WindowCache(size, async (start) => {
    if (whole) return (await whole).subarray(start, start + WINDOW);
    const last = Math.min(start + WINDOW, size) - 1;
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${last}` } });
    if (res.status === 200) {
      whole = res.arrayBuffer().then((b) => new Uint8Array(b));
      return (await whole).subarray(start, start + WINDOW);
    }
    if (res.status !== 206) throw new Error(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  });
  return { size, read: (offset, length) => cache.read(offset, length) };
}

// ---------- container ----------

/** 'webm', 'mp4' or null from the first bytes of a file. */
export function detectContainer(bytes) {
  if (looksLikeWebm(bytes)) return 'webm';
  if (looksLikeMp4(bytes)) return 'mp4';
  return null;
}

/** The demuxed first video track of a reader's file, or null. */
export async function demux(reader) {
  const kind = detectContainer(await reader.read(0, Math.min(16, reader.size)));
  if (kind === 'webm') return demuxWebm(reader);
  if (kind === 'mp4') return demuxMp4(reader);
  return null;
}

// ---------- pure helpers ----------

/** Index of the last timestamp ≤ target in an ascending list; 0 before the first; -1 if empty. */
export function pickFrame(sorted, target) {
  if (!sorted.length) return -1;
  let lo = 0;
  let hi = sorted.length - 1;
  if (target < sorted[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sorted[mid] <= target) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Decoded frames waiting to be asked for, sorted by timestamp. Anything with a `timestamp` and a
 * `close()` will do, so the logic can be tested without a decoder.
 */
export class ReorderBuffer {
  #items = [];

  get size() { return this.#items.length; }
  get timestamps() { return this.#items.map((f) => f.timestamp); }

  add(frame) {
    const at = pickFrame(this.timestamps, frame.timestamp);
    if (at >= 0 && this.#items[at].timestamp === frame.timestamp) {
      this.#items[at].close(); // the same picture again (after a seek): keep the newest
      this.#items[at] = frame;
    } else {
      const index = at < 0 || frame.timestamp < this.#items[0].timestamp ? 0 : at + 1;
      this.#items.splice(index, 0, frame);
    }
  }

  /** Closes frames before `target`, except the last of them (a stand-in if `target` never comes). */
  prune(target) {
    let keep = -1;
    for (let i = 0; i < this.#items.length && this.#items[i].timestamp < target; i++) keep = i;
    if (keep > 0) for (const f of this.#items.splice(0, keep)) f.close();
  }

  /**
   * The frame for `target` once that is certain: an exact match, or — when a later frame is already
   * here (frames come out in presentation order) or the stream is flushed (`final`) — the last frame
   * before it. Removes it and closes the frames before it. Null while it is not certain yet, or when
   * all frames here are later than `target`.
   */
  take(target, final = false) {
    if (!this.#items.length) return null;
    const i = pickFrame(this.timestamps, target);
    const f = this.#items[i];
    const later = this.#items[this.#items.length - 1].timestamp > target;
    if (f.timestamp > target) return null;
    if (f.timestamp !== target && !later && !final) return null;
    for (const old of this.#items.splice(0, i)) old.close();
    this.#items.shift();
    return f;
  }

  /** Removes and returns the earliest frame. */
  shift() { return this.#items.shift() ?? null; }

  clear() {
    for (const f of this.#items) f.close();
    this.#items = [];
  }
}

// ---------- the frame reader ----------

export class FrameReader {
  #reader;
  #track;
  #configs;
  #decoder = null;
  #buffer = new ReorderBuffer();
  #current = null; // the VideoFrame handed out last
  #next = 0; // next sample to decode, in decode order
  #needKey = true; // after configure, reset or flush, decoding must start at a key frame
  #wanted = -Infinity; // timestamp being waited for, so outputs before it can be dropped early
  #error = null;
  #waiters = [];
  #chain = Promise.resolve();
  #closed = false;
  #flush = null; // null, 'pending' or 'done' for the current decoder run
  #pts; // presentation times (µs), ascending
  #ptsToSample; // index into samples for each entry of #pts
  #keyBefore; // for each sample (decode order), the index of the last key frame at or before it

  constructor(reader, track, configs) {
    this.#reader = reader;
    this.#track = track;
    this.#configs = configs;
    this.width = track.width;
    this.height = track.height;
    this.duration = track.duration;
    this.codec = configs[0].codec;
    this.frameCount = track.samples.length;
    const us = track.samples.map((s) => Math.round(s.cts * 1e6));
    this.#ptsToSample = us.map((_, i) => i).sort((a, b) => us[a] - us[b]);
    this.#pts = this.#ptsToSample.map((i) => us[i]);
    this.#keyBefore = new Array(us.length);
    let key = 0;
    track.samples.forEach((s, i) => { if (s.key) key = i; this.#keyBefore[i] = key; });
    this.tolerance = Math.min(track.precision ?? 0, 0.001) + 1e-6; // container time rounding
  }

  /** The frame shown at `seconds` in the file's own time. Calls are served one after another. */
  frameAt(seconds) {
    const run = this.#chain.then(() => this.#frameAt(seconds));
    this.#chain = run.catch(() => {});
    return run;
  }

  close() {
    this.#closed = true;
    this.#buffer.clear();
    this.#current?.close();
    this.#current = null;
    if (this.#decoder && this.#decoder.state !== 'closed') this.#decoder.close();
    this.#decoder = null;
    this.#wake();
  }

  // ----- internals -----

  #makeDecoder() {
    if (this.#decoder && this.#decoder.state !== 'closed') this.#decoder.close();
    const decoder = new VideoDecoder({
      output: (frame) => {
        if (this.#closed || decoder !== this.#decoder) { frame.close(); return; }
        this.#buffer.add(frame);
        this.#buffer.prune(this.#wanted);
        this.#wake();
      },
      error: (e) => {
        if (decoder === this.#decoder) this.#error = e;
        this.#wake();
      },
    });
    decoder.addEventListener?.('dequeue', () => this.#wake());
    decoder.configure(this.#configs[0]);
    this.#decoder = decoder;
  }

  #wake() {
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const w of waiters) w(true);
  }

  #event(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      this.#waiters.push((v) => { clearTimeout(timer); resolve(v); });
    });
  }

  /** Restarts decoding at the last key frame at or before sample `index`. */
  #seek(index) {
    this.#buffer.clear();
    if (!this.#decoder || this.#decoder.state === 'closed') this.#makeDecoder();
    else {
      this.#decoder.reset();
      this.#decoder.configure(this.#configs[0]);
    }
    this.#next = this.#keyBefore[index];
    this.#needKey = false;
    this.#flush = null;
  }

  #deliver(frame) {
    if (frame !== this.#current) {
      this.#current?.close();
      this.#current = frame;
    }
    return frame;
  }

  async #frameAt(seconds) {
    if (this.#closed) throw new Error('closed');
    const p = pickFrame(this.#pts, Math.round((seconds + this.tolerance) * 1e6));
    if (p < 0) return null;
    const target = this.#pts[p];
    const index = this.#ptsToSample[p];
    if (this.#current?.timestamp === target) return this.#current;
    try {
      return await this.#decodeTo(target, index);
    } catch (e) {
      // A hardware decoder that accepts the setup can still fail on the stream: try the next setup.
      if (this.#configs.length > 1 && !this.#closed) {
        this.#configs.shift();
        this.#error = null;
        this.#makeDecoder();
        this.#needKey = true;
        return this.#decodeTo(target, index);
      }
      throw e;
    }
  }

  async #decodeTo(target, index) {
    this.#wanted = target;
    const samples = this.#track.samples;
    let found = this.#buffer.take(target);
    if (found) {
      await this.#prefetch(index);
      return this.#deliver(found);
    }

    // Decode on from here, or jump: backwards, after a flush, or far ahead past a key frame.
    const key = this.#keyBefore[index];
    const behind = this.#current && target < this.#current.timestamp;
    const position = this.#next < samples.length ? samples[this.#next].cts : Infinity;
    const far = key > this.#next && samples[index].cts - position > JUMP;
    // A target already fed but not in the buffer is still inside the decoder (or on its way out of
    // a running flush): wait for it rather than starting over.
    const restart = this.#needKey && this.#flush !== 'pending';
    if (!this.#decoder || restart || behind || far) this.#seek(index);

    for (;;) {
      if (this.#error) throw this.#error;
      if (this.#closed) throw new Error('closed');
      const flushed = this.#flush === 'done';
      found = this.#buffer.take(target, flushed);
      if (found) {
        await this.#prefetch(index);
        return this.#deliver(found);
      }
      if (flushed) {
        // Nothing at or before the target came out: the earliest later frame, or what we had.
        const later = this.#buffer.shift();
        if (later) return this.#deliver(later);
        if (this.#current) return this.#current;
        throw new Error('no frame decoded');
      }
      const canFeed = this.#next < samples.length && this.#next <= index + MAX_AHEAD;
      if (canFeed && this.#decoder.decodeQueueSize < MAX_QUEUE) {
        await this.#feed();
        continue;
      }
      if (canFeed) {
        await this.#event(STALL_MS);
        continue;
      }
      // Nothing more to feed: wait for outputs, then flush what the decoder still holds. The
      // flush is not awaited on its own: a hardware decoder may only finish it once we close
      // frames, so outputs keep being checked while it runs.
      if (this.#flush === 'pending' || await this.#event(this.#next >= samples.length ? 0 : STALL_MS)) {
        if (this.#flush === 'pending') await this.#event(STALL_MS);
        continue;
      }
      const decoder = this.#decoder;
      this.#flush = 'pending';
      this.#needKey = true;
      decoder.flush().then(
        () => { if (decoder === this.#decoder && this.#flush === 'pending') this.#flush = 'done'; },
        () => {}, // aborted by a seek or close
      ).finally(() => this.#wake());
    }
  }

  // Keeps the decoder busy with the next few chunks while the caller draws this frame.
  async #prefetch(index) {
    const samples = this.#track.samples;
    while (!this.#needKey && this.#next < samples.length && this.#next <= index + PREFETCH
      && this.#decoder.decodeQueueSize < MAX_QUEUE && !this.#error) await this.#feed();
  }

  async #feed() {
    const s = this.#track.samples[this.#next];
    const data = await this.#reader.read(s.offset, s.size);
    if (this.#closed || this.#error) return;
    this.#decoder.decode(new EncodedVideoChunk({
      type: s.key ? 'key' : 'delta',
      timestamp: Math.round(s.cts * 1e6),
      duration: Math.max(0, Math.round(s.duration * 1e6)),
      data,
    }));
    this.#next++;
  }
}

/** Decoder setups for a track, best first, that the browser says it can decode; may be empty. */
async function supportedConfigs(track) {
  if (typeof VideoDecoder === 'undefined') return [];
  const base = { codec: track.codec, codedWidth: track.codedWidth, codedHeight: track.codedHeight, optimizeForLatency: true };
  if (track.description) base.description = track.description;
  const out = [];
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
    const config = { ...base, hardwareAcceleration };
    try {
      const { supported } = await VideoDecoder.isConfigSupported(config);
      if (supported) out.push(config);
    } catch { /* a malformed setup: not supported */ }
  }
  return out;
}

/**
 * A FrameReader for a video, or null when it cannot be demuxed or decoded here. `source` is a URL,
 * a Blob, or a reader { size, read(offset, length) }. `hint` (a container name or MIME type) is
 * only used when the first bytes do not tell.
 */
export async function openFrameReader(source, { hint } = {}) {
  const reader = typeof source === 'string' || source instanceof URL ? await rangeReader(String(source))
    : typeof Blob !== 'undefined' && source instanceof Blob ? blobReader(source) : source;
  if (!reader || !reader.size) return null;
  let track = await demux(reader);
  if (!track && hint) {
    const h = String(hint).toLowerCase();
    if (/webm|matroska|mkv/.test(h)) track = await demuxWebm(reader);
    else if (/mp4|quicktime|mov|m4v/.test(h)) track = await demuxMp4(reader);
  }
  if (!track || !track.samples.length) return null;
  const configs = await supportedConfigs(track);
  if (!configs.length) return null;
  return new FrameReader(reader, track, configs);
}
