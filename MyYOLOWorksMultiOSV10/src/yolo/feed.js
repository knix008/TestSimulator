// Video that is not a <video> file: an MJPEG stream (an IP camera, or the desktop's decoder for RTSP, RTMP,
// HLS and files the page cannot play), or a still picture read again and again (a camera's snapshot
// address). Every frame is drawn on a canvas, and the canvas's captureStream() goes to the Video view's
// <video> like a camera, so tracking, counting and snapshots work the same.

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
/** Bytes kept while looking for the next frame's start (a part header is far smaller). */
const MAX_JUNK = 1 << 20;

function indexOfPair(bytes, pair, from) {
  for (let i = Math.max(0, from); i < bytes.length - 1; i += 1) if (bytes[i] === pair[0] && bytes[i + 1] === pair[1]) return i;
  return -1;
}

/**
 * Whole JPEG frames in the bytes read so far, and the bytes left over (the start of the next one).
 * A part's Content-Length is used when it has one (a frame may hold a thumbnail with its own end marker),
 * otherwise the frame runs to the JPEG end marker.
 */
export function takeFrames(bytes) {
  const frames = [];
  let at = 0;
  for (;;) {
    const start = indexOfPair(bytes, SOI, at);
    if (start < 0) {
      const keep = bytes.length - at > MAX_JUNK ? bytes.length - 1 : at;
      return { frames, rest: bytes.subarray(keep) };
    }
    const head = new TextDecoder('latin1').decode(bytes.subarray(at, start));
    const length = Number(/content-length:\s*(\d+)/i.exec(head)?.[1] ?? 0);
    let end;
    if (length > 0) {
      if (start + length > bytes.length) return { frames, rest: bytes.subarray(at) };
      end = start + length;
    } else {
      const stop = indexOfPair(bytes, EOI, start + 2);
      if (stop < 0) return { frames, rest: bytes.subarray(at) };
      end = stop + 2;
    }
    frames.push(bytes.subarray(start, end));
    at = end;
  }
}

const join = (a, b) => {
  if (!a.length) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

/** Why a feed could not start: `code` is NOT_FRAMES (the address is a video file, not frames), HTTP, or the decoder's code. */
export class FeedError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

/** The decoder's error line ("OPEN_FAILED rtsp://…") as { code, detail }. */
export function decoderError(text) {
  const line = String(text ?? '').trim().split(/\r?\n/).pop() ?? '';
  const match = /^(NO_PYTHON|NO_OPENCV|OPEN_FAILED|NO_FRAMES)\b\s*(.*)$/.exec(line);
  return match ? { code: match[1], detail: match[2] } : { code: 'HTTP', detail: line };
}

export class FrameFeed {
  /** `url` is read with fetch(); `interval` is the wait between two reads of a still picture (ms). */
  constructor(url, { interval = 120, onEnd = null } = {}) {
    this.url = url;
    this.interval = interval;
    this.onEnd = onEnd;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 2;
    this.canvas.height = 2;
    this.context = this.canvas.getContext('2d');
    this.abort = new AbortController();
    this.frames = 0;
    this.stopped = false;
    this.decoding = false;
    this.pending = null;
    this.kind = '';
    this.stream = null;
  }

  /** Reads until the first frame is drawn (rejects with a FeedError otherwise). */
  async start(timeout = 30000) {
    let first;
    const ready = new Promise((resolve, reject) => { first = { resolve, reject }; });
    this.first = first;
    const timer = setTimeout(() => first.reject(new FeedError('TIMEOUT', 'no picture came')), timeout);
    this.run().catch((error) => { first.reject(error); });
    try {
      await ready;
    } catch (error) {
      this.stop();
      throw error;
    } finally {
      clearTimeout(timer);
    }
    this.stream = this.canvas.captureStream();
    return this;
  }

  async open() {
    const response = await fetch(this.url, { signal: this.abort.signal, cache: 'no-store' });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      const { code, detail } = decoderError(text);
      throw new FeedError(code, detail || `${response.status} ${response.statusText}`);
    }
    return response;
  }

  async run() {
    const response = await this.open();
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (type.startsWith('multipart/')) {
      this.kind = 'mjpeg';
      await this.readStream(response);
    } else if (type.startsWith('image/')) {
      this.kind = 'snapshot';
      await this.readStills(response);
    } else {
      this.abort.abort();
      throw new FeedError('NOT_FRAMES', type || 'unknown');
    }
  }

  async readStream(response) {
    const reader = response.body.getReader();
    let buffer = new Uint8Array(0);
    while (!this.stopped) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = join(buffer, value);
      const { frames, rest } = takeFrames(buffer);
      buffer = rest.slice();
      if (frames.length) this.show(frames[frames.length - 1].slice());
    }
    this.ended();
  }

  async readStills(response) {
    let current = response;
    while (!this.stopped) {
      const bytes = new Uint8Array(await current.arrayBuffer());
      await this.draw(bytes);
      await new Promise((resolve) => setTimeout(resolve, this.interval));
      if (this.stopped) break;
      current = await this.open();
    }
  }

  /** The newest frame wins: one being turned into a picture, at most one waiting. */
  show(bytes) {
    if (this.decoding) { this.pending = bytes; return; }
    this.draw(bytes).then(() => {
      const next = this.pending;
      this.pending = null;
      if (next && !this.stopped) this.show(next);
    });
  }

  async draw(bytes) {
    this.decoding = true;
    try {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      if (this.stopped) { bitmap.close(); return; }
      if (this.canvas.width !== bitmap.width || this.canvas.height !== bitmap.height) {
        this.canvas.width = bitmap.width;
        this.canvas.height = bitmap.height;
      }
      this.context.drawImage(bitmap, 0, 0);
      bitmap.close();
      this.frames += 1;
      if (this.frames === 1) this.first?.resolve();
    } catch {
      // A broken frame: the next one will do.
    } finally {
      this.decoding = false;
    }
  }

  ended() {
    if (this.stopped) return;
    if (!this.frames) this.first?.reject(new FeedError('NO_FRAMES', ''));
    this.onEnd?.();
  }

  stop() {
    this.stopped = true;
    this.abort.abort();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
  }
}
