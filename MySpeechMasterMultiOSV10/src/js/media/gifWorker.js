// GIF encoding off the main thread: frames come in as RGBA buffers, the file goes back.
import { GifWriter } from './gifEncoder.js';

let gif = null, dither = false, total = 0;
self.onmessage = (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'start') { gif = new GifWriter(m.width, m.height, { loop: m.loop }); dither = !!m.dither; total = m.total || 0; }
    else if (m.type === 'frame') { gif.addFrame(new Uint8Array(m.rgba), m.delay, { dither }); self.postMessage({ type: 'progress', done: gif.frames, total }); }
    else if (m.type === 'finish') { const bytes = gif.finish(); self.postMessage({ type: 'done', bytes }, [bytes.buffer]); gif = null; }
  } catch (e) { self.postMessage({ type: 'error', message: String(e?.message || e) }); }
};
