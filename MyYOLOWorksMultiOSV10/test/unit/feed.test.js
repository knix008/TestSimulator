// Video from elsewhere (yolo/feed.js): whole JPEG frames are cut out of an MJPEG stream as it arrives,
// by the part's Content-Length when it has one and by the JPEG end marker otherwise; the decoder's error
// lines become codes the Video view puts in words.
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { decoderError, takeFrames } from '../../src/yolo/feed.js';

const enc = (text) => new TextEncoder().encode(text);
const jpeg = (...middle) => Uint8Array.from([0xff, 0xd8, ...middle, 0xff, 0xd9]);
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const part = (frame, length = true) => cat(enc(`--frame\r\nContent-Type: image/jpeg\r\n${length ? `Content-Length: ${frame.length}\r\n` : ''}\r\n`), frame, enc('\r\n'));

describe('MJPEG frames', () => {
  test('two whole parts give two frames and nothing left but the trailing line break', () => {
    const a = jpeg(1, 2, 3);
    const b = jpeg(4, 5);
    const { frames, rest } = takeFrames(cat(part(a), part(b)));
    assert.deepEqual(frames.map((f) => [...f]), [[...a], [...b]]);
    assert.ok(rest.length <= 2);
  });

  test('a part cut in the middle waits for the rest', () => {
    const a = jpeg(1, 2, 3, 4, 5, 6);
    const whole = part(a);
    const first = takeFrames(whole.subarray(0, whole.length - 6));
    assert.equal(first.frames.length, 0);
    const second = takeFrames(cat(first.rest, whole.subarray(whole.length - 6)));
    assert.deepEqual(second.frames.map((f) => [...f]), [[...a]]);
  });

  test('Content-Length wins over an end marker inside the picture (a thumbnail)', () => {
    const inner = jpeg(0xff, 0xd9, 7, 8);
    const { frames } = takeFrames(part(inner));
    assert.equal(frames[0].length, inner.length);
  });

  test('without Content-Length the frame ends at the end marker', () => {
    const a = jpeg(9, 9);
    const { frames } = takeFrames(cat(part(a, false), part(jpeg(1), false)));
    assert.deepEqual([...frames[0]], [...a]);
    assert.equal(frames.length, 2);
  });

  test('bytes with no picture at all are not kept forever', () => {
    const junk = new Uint8Array((1 << 20) + 10).fill(0x41);
    assert.ok(takeFrames(junk).rest.length <= 1);
  });
});

describe('decoder errors', () => {
  test('the last line with a code gives the code and the detail', () => {
    assert.deepEqual(decoderError('warning: x\nOPEN_FAILED rtsp://cam/1'), { code: 'OPEN_FAILED', detail: 'rtsp://cam/1' });
    assert.deepEqual(decoderError('NO_PYTHON Python is not installed'), { code: 'NO_PYTHON', detail: 'Python is not installed' });
    assert.deepEqual(decoderError('NO_OPENCV No module named cv2'), { code: 'NO_OPENCV', detail: 'No module named cv2' });
    assert.deepEqual(decoderError('502 something'), { code: 'HTTP', detail: '502 something' });
  });
});
