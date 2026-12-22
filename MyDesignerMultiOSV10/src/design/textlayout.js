// Text in a box: the lines a text breaks into at a width, measured with the browser's own font
// metrics (a 2D drawing context), so what the page draws, what is exported and what the text
// editor shows break at the same places. Hangul words stay whole (like word-break: keep-all);
// Chinese and Japanese characters may break anywhere; a word longer than the line is cut.

let ctx = null;
function context() {
  if (!ctx) ctx = (globalThis.OffscreenCanvas ? new OffscreenCanvas(8, 8) : document.createElement('canvas')).getContext('2d');
  return ctx;
}

const SYSTEM = "'Segoe UI', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans', Roboto, Helvetica, Arial, sans-serif";
/** The font list for a family name ("" = the app's default sans-serif). */
export function fontStack(font) {
  const name = String(font ?? '').trim();
  if (!name) return SYSTEM;
  if (name.includes(',')) return name;
  return `${/["'\s]/.test(name) && !/^['"]/.test(name) ? `'${name}'` : name}, ${SYSTEM}`;
}

export const fontString = (el, size = el.size) => `${el.italic ? 'italic ' : ''}${el.bold ? 700 : 400} ${size}px ${fontStack(el.font)}`;

const cache = new Map();
/** The width of `text` in the font, letter spacing included. */
export function measure(text, font, letterSpacing = 0) {
  const key = `${font}\u0000${text}`;
  let w = cache.get(key);
  if (w === undefined) {
    const c = context();
    c.font = font;
    w = c.measureText(text).width;
    if (cache.size > 20000) cache.clear();
    cache.set(key, w);
  }
  return w + letterSpacing * [...text].length;
}

/** The text as shown: upper or lower case. */
export function cased(text, mode) {
  if (mode === 'upper') return text.toLocaleUpperCase();
  if (mode === 'lower') return text.toLocaleLowerCase();
  if (mode === 'title') return text.replace(/(^|\s)(\p{L})/gu, (m, s, c) => s + c.toLocaleUpperCase());
  return text;
}

const CJK = /[⺀-⿿぀-ヿ㐀-䶿一-鿿豈-﫿＀-￯]/;
/** Pieces a line may break between: words with their trailing spaces, single CJK characters. */
function tokens(text) {
  const out = [];
  const re = /\s+|[^\s]+/g;
  let m;
  while ((m = re.exec(text))) {
    const piece = m[0];
    if (/^\s/.test(piece)) {
      if (out.length) out[out.length - 1] += piece; else out.push(piece);
      continue;
    }
    if (CJK.test(piece)) {
      let run = '';
      for (const ch of piece) {
        if (CJK.test(ch)) { if (run) out.push(run); run = ''; out.push(ch); } else run += ch;
      }
      if (run) out.push(run);
    } else out.push(piece);
  }
  return out;
}

/** The marker before a paragraph of a list. */
export const listMarker = (list, n) => (list === 'bullet' ? '•' : list === 'number' ? `${n}.` : '');
/** How far a list's text stands from its edge: the widest marker of the list and a clear gap after it. */
export function listIndentOf(el, count, size, font, letterSpacing = 0) {
  if (!el.list || el.list === 'none') return 0;
  const widest = Math.max(measure(listMarker(el.list, count), font, letterSpacing), measure(listMarker(el.list, Math.min(count, 9)), font, letterSpacing));
  return Math.max(size * 1.4, widest + size * 0.6);
}

/**
 * Breaks `el.text` into lines at `width`. Returns
 * { lines: [{ text, width, x (indent), last (paragraph ends), marker, para }], lineHeight, height, size }.
 */
export function layoutText(el, width = el.w, size = el.size) {
  const font = fontString(el, size);
  const ls = (el.letterSpacing || 0) * (size / 100);
  const lineHeight = size * (el.lineHeight || 1.3);
  const paras = cased(String(el.text ?? ''), el.case).split('\n');
  const listIndent = listIndentOf(el, paras.length, size, font, ls);
  const avail = Math.max(size * 0.6, width - listIndent);
  const lines = [];
  paras.forEach((para, p) => {
    const marker = listMarker(el.list, p + 1);
    const start = lines.length;
    let line = '';
    const push = (text, last) => lines.push({ text: text.replace(/\s+$/, ''), width: measure(text.replace(/\s+$/, ''), font, ls), x: listIndent, last, marker: '', para: p });
    for (const token of tokens(para)) {
      const next = line + token;
      if (!line || measure(next.replace(/\s+$/, ''), font, ls) <= avail) { line = next; continue; }
      push(line, false);
      line = token;
      // A piece longer than the line: cut it character by character.
      while (measure(line.replace(/\s+$/, ''), font, ls) > avail && [...line].length > 1) {
        const chars = [...line];
        let cut = chars.length - 1;
        while (cut > 1 && measure(chars.slice(0, cut).join(''), font, ls) > avail) cut -= 1;
        push(chars.slice(0, cut).join(''), false);
        line = chars.slice(cut).join('');
      }
    }
    push(line, true);
    if (marker && lines[start]) lines[start].marker = marker;
  });
  const height = Math.max(lineHeight, lines.length * lineHeight);
  return { lines, lineHeight, height, size, font, letterSpacing: ls, listIndent };
}

/** The height a text element needs at its width (text boxes grow with their text). */
export const textHeight = (el) => Math.ceil(layoutText(el).height + 2);

/** The widest line of a text with no wrapping (a new text box's natural width). */
export function naturalWidth(el) {
  const font = fontString(el);
  const ls = (el.letterSpacing || 0) * (el.size / 100);
  const indent = listIndentOf(el, String(el.text ?? '').split('\n').length, el.size, font, ls);
  return Math.ceil(Math.max(...cased(String(el.text ?? ''), el.case).split('\n').map((t) => measure(t, font, ls)), el.size) + indent + 4);
}
