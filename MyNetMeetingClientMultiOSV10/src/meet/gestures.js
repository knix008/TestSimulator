// Hand signs as reactions: a thumb up, a V, a fist, a heart-shaped "I love you" or a raised open hand
// shown to the camera. The hands are read on this computer (MediaPipe's gesture recogniser, in
// assets/gesture/); no picture leaves it. Loaded only when the setting is on.

const FOLDER = new URL('../../assets/gesture/', import.meta.url);
/** What a sign does: a reaction, or the raised hand. */
export const SIGNS = { Thumb_Up: '👍', Thumb_Down: '👎', Victory: '✌️', ILoveYou: '❤️', Closed_Fist: '✊', Pointing_Up: '☝️', Open_Palm: 'hand' };

/**
 * Turns what is seen frame by frame into signs: one must be held for a moment, and the same one
 * counts again only after the hand went away or a few seconds have passed.
 */
export class SignHolder {
  constructor({ hold = 800, again = 5000 } = {}) {
    this.hold = hold;
    this.again = again;
    this.name = '';
    this.since = 0;
    this.lost = 0;
    this.fired = new Map();
  }

  /** The sign seen now ('' for none) at `now` ms → the sign that counts, or null. */
  see(name, now) {
    const known = Object.hasOwn(SIGNS, name) ? name : '';
    if (known !== this.name) {
      // One frame that was not read does not end a held sign.
      if (!known && now - (this.lost || (this.lost = now)) < 300) return null;
      this.name = known;
      this.since = now;
      this.lost = 0;
      return null;
    }
    this.lost = 0;
    if (!known || now - this.since < this.hold) return null;
    if (now - (this.fired.get(known) ?? -Infinity) < this.again) return null;
    this.fired.set(known, now);
    return known;
  }
}

/** A line the library writes: its notes ("INFO …", "W0101 …") are dropped, its errors are shown. */
export function libraryLine(text) {
  if (!/^\s*(INFO|WARNING|[IW]\d{4} )/.test(String(text ?? ''))) console.error(text);
}

let loading = null;
/** The recogniser, loaded once (about 23 MB, from this program's own files). */
export function loadRecognizer() {
  loading ??= (async () => {
    const { GestureRecognizer } = await import(new URL('vision_bundle.mjs', FOLDER).href);
    // The library has two ways of writing a line.
    self.Module = { printErr: libraryLine };
    self.dbg = libraryLine;
    return GestureRecognizer.createFromOptions({ wasmLoaderPath: new URL('vision_wasm_internal.js', FOLDER).href, wasmBinaryPath: new URL('vision_wasm_internal.wasm', FOLDER).href }, {
      baseOptions: { modelAssetPath: new URL('gesture_recognizer.task', FOLDER).href, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numHands: 1,
    });
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** The clearest sign in a picture ('' for none). */
export function signIn(result) {
  const best = result?.gestures?.[0]?.[0];
  return best && best.score > 0.6 && best.categoryName !== 'None' ? best.categoryName : '';
}

export class HandReader {
  constructor({ onSign, onError }) {
    this.onSign = onSign;
    this.onError = onError;
    this.track = null;
    this.video = null;
    this.timer = 0;
    this.busy = false;
  }

  /** Reads this camera track (null: stops). */
  async watch(track) {
    if (track === this.track) return;
    this.stop();
    if (!track) return;
    this.track = track;
    let reader;
    try { reader = await loadRecognizer(); } catch (error) { if (this.track === track) this.track = null; this.onError?.(error); return; }
    if (this.track !== track) return;
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.srcObject = new MediaStream([track]);
    this.video = v;
    await v.play().catch(() => {});
    const holder = new SignHolder();
    let last = 0;
    this.timer = setInterval(() => {
      if (this.video !== v || v.readyState < 2 || track.readyState !== 'live') return;
      const now = performance.now();
      if (now <= last) return;
      last = now;
      let sign = '';
      try { sign = signIn(reader.recognizeForVideo(v, now)); } catch { return; }
      const held = holder.see(sign, now);
      if (held) this.onSign(held, SIGNS[held]);
    }, 220);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
    this.track = null;
    if (this.video) { this.video.srcObject = null; this.video = null; }
  }
}
