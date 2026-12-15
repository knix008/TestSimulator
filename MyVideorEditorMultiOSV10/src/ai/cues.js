// Speech recognition output → caption cues. The recogniser gives chunks of text with start/end times
// (one per phrase, sometimes long); captions read best as short pieces: about two lines, at most about
// six seconds, broken at sentence ends and commas. Pure functions (unit tested under Node).

/** Sentence ends (always a good place to break) and weaker pauses (commas, semicolons …). */
const STRONG = /[.!?。！？…]$/;
const WEAK = /[,;:，、；：]$/;
/** Scripts written without spaces between words (split by character there). */
const NO_SPACES = /[぀-ヿ㐀-鿿豈-﫿]/;

/** How wide a text reads: Hangul and CJK characters count as two (a caption line holds half as many). */
const WIDE = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
export function widthOf(text) {
  let n = 0;
  for (const ch of String(text)) n += WIDE.test(ch) ? 2 : 1;
  return n;
}

/** Whisper-style noise markers and stray symbols: "[Music]", "(applause)", "♪". */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Words of a text (characters for scripts without spaces), each with its trailing punctuation. */
function words(text) {
  if (!text.includes(' ') && NO_SPACES.test(text)) return [...text];
  return text.split(' ').filter(Boolean);
}

/** Words back into text: characters of a script without spaces join directly. */
const join = (parts) => (parts.length && parts.every((p) => p.length === 1) && NO_SPACES.test(parts.join('')) ? parts.join('') : parts.join(' '));
const joinTexts = (a, b) => (NO_SPACES.test(a.slice(-1)) && NO_SPACES.test(b[0] ?? '') ? `${a}${b}` : `${a} ${b}`);

/**
 * Splits one timed chunk into pieces at punctuation; the chunk's time is shared by length. Each
 * piece: { text, start, end, strong }.
 */
export function splitChunk(chunk) {
  const text = cleanText(chunk.text);
  if (!text) return [];
  const list = words(text);
  const pieces = [];
  let current = [];
  for (const word of list) {
    current.push(word);
    if (STRONG.test(word) || WEAK.test(word)) { pieces.push(current); current = []; }
  }
  if (current.length) pieces.push(current);
  const total = pieces.reduce((n, p) => n + join(p).length, 0) || 1;
  const span = Math.max(0, chunk.end - chunk.start);
  let at = chunk.start;
  return pieces.map((p) => {
    const piece = join(p);
    const d = (span * piece.length) / total;
    const out = { text: piece, start: at, end: at + d, strong: STRONG.test(piece), words: p };
    at += d;
    return out;
  });
}

/** A piece longer than the limits, cut into even parts by words. */
function cutLong(piece, maxChars, maxSeconds) {
  // A little under the limits, so that uneven word lengths stay inside them.
  const parts = Math.max(Math.ceil(widthOf(piece.text) / (maxChars * 0.9)), Math.ceil((piece.end - piece.start) / (maxSeconds * 0.9)), 1);
  if (parts <= 1 || piece.words.length < 2) return [piece];
  const per = Math.ceil(piece.words.length / parts);
  const groups = [];
  for (let i = 0; i < piece.words.length; i += per) groups.push(piece.words.slice(i, i + per));
  const texts = groups.map(join);
  const total = texts.reduce((n, x) => n + x.length, 0) || 1;
  let at = piece.start;
  return groups.map((ws, i) => {
    const d = ((piece.end - piece.start) * texts[i].length) / total;
    const out = { text: texts[i], start: at, end: i === groups.length - 1 ? piece.end : at + d, strong: i === groups.length - 1 ? piece.strong : false, words: ws };
    at += d;
    return out;
  });
}

/** Two lines at most: breaks a long text at the space nearest its middle. */
export function wrapLines(text, lineChars = 42) {
  if (widthOf(text) <= lineChars || text.includes('\n')) return text;
  // The space nearest the middle of the text's width.
  const half = widthOf(text) / 2;
  let middle = 0;
  for (let w = 0; middle < text.length && w + widthOf(text[middle]) <= half; middle += 1) w += widthOf(text[middle]);
  let best = -1;
  for (let i = 0; i < text.length; i += 1) if (text[i] === ' ' && (best < 0 || Math.abs(i - middle) < Math.abs(best - middle))) best = i;
  if (best < 0) {
    if (!NO_SPACES.test(text)) return text;
    best = middle;
    return `${text.slice(0, best)}\n${text.slice(best)}`;
  }
  return `${text.slice(0, best)}\n${text.slice(best + 1)}`;
}

/**
 * Chunks [{ text, timestamp: [start, end|null] }] (or { text, start, end }) → cues [{ start, end, text }].
 * Options: maxSeconds (about 6), maxChars (about two lines), lineChars (widths: widthOf), minSeconds, offset (added to
 * every time), end (the audio's length, for a last chunk with no end).
 */
export function cuesFromChunks(chunks, { maxSeconds = 6, maxChars = 84, lineChars = 42, minSeconds = 0.8, offset = 0, end = Infinity } = {}) {
  const timed = [];
  const list = (chunks ?? []).map((c) => ({ text: c.text, start: Number(c.timestamp?.[0] ?? c.start), end: c.timestamp ? c.timestamp[1] : c.end }))
    .filter((c) => Number.isFinite(c.start));
  list.forEach((c, i) => {
    let stop = Number(c.end);
    if (!Number.isFinite(stop) || stop <= c.start) {
      const next = list[i + 1]?.start;
      stop = Number.isFinite(next) && next > c.start ? next : Math.min(end, c.start + Math.max(1, cleanText(c.text).length / 14));
    }
    timed.push({ text: c.text, start: c.start, end: stop });
  });
  const pieces = timed.flatMap(splitChunk).flatMap((p) => cutLong(p, maxChars, maxSeconds));
  const cues = [];
  let current = null;
  const flush = () => { if (current) cues.push(current); current = null; };
  for (const piece of pieces) {
    if (current) {
      const text = joinTexts(current.text, piece.text);
      if (widthOf(text) <= maxChars && piece.end - current.start <= maxSeconds && piece.start - current.end < 1.5) {
        current.text = text;
        current.end = piece.end;
        current.strong = piece.strong;
      } else {
        flush();
        current = { ...piece };
      }
    } else current = { ...piece };
    // A sentence end closes the cue once it holds a fair amount of text.
    if (current.strong && widthOf(current.text) >= maxChars * 0.2) flush();
  }
  flush();
  // Each cue shows long enough to read, without running into the next.
  const out = cues.map((c) => ({ start: c.start + offset, end: c.end + offset, text: wrapLines(c.text.trim(), lineChars) })).filter((c) => c.text);
  for (let i = 0; i < out.length; i += 1) {
    const next = out[i + 1]?.start ?? Infinity;
    out[i].end = Math.min(Math.max(out[i].end, out[i].start + minSeconds), next);
    if (out[i].end <= out[i].start) out[i].end = out[i].start + 0.2;
  }
  return out;
}

/** Splits a long sound (Float32Array at `rate`) into pieces of at most `maxSeconds`, cut at the quietest
 * moment of each piece's last quarter; returns [{ from, to }] in samples. */
export function splitAtSilence(samples, rate, { maxSeconds = 28, window = 0.05 } = {}) {
  const max = Math.round(maxSeconds * rate);
  const step = Math.max(1, Math.round(window * rate));
  const out = [];
  let from = 0;
  while (samples.length - from > max) {
    const searchFrom = from + Math.round(max * 0.6);
    const searchTo = from + max;
    let best = searchTo;
    let bestEnergy = Infinity;
    for (let at = searchFrom; at + step <= searchTo; at += step) {
      let e = 0;
      for (let i = at; i < at + step; i += 1) e += samples[i] * samples[i];
      if (e < bestEnergy) { bestEnergy = e; best = at + Math.floor(step / 2); }
    }
    out.push({ from, to: best });
    from = best;
  }
  if (samples.length > from) out.push({ from, to: samples.length });
  return out;
}
