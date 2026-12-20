// Text strips: where each letter goes, and the picture of them with shadow, outline and box. Sizes are in pixels of the finished frame, `k` is how
// much smaller the picture made is. Letters are drawn from their outlines, so the same text gives the same picture everywhere.
import typeface from 'three/examples/fonts/helvetiker_regular.typeface.json' with { type: 'json' };
import { fillCoverage } from './mask.js';
import { getFont } from './ttf.js';
import { alphaOver } from './stripblend.js';

/** The typeface the program brings, for texts with no font chosen: Latin letters only. */
const bundled = {
  unitsPerEm: 1389, ascent: 1300, descent: -330, lineGap: 0,
  glyphIndex: (code) => (typeface.glyphs[String.fromCodePoint(code)] ? String.fromCodePoint(code) : 0),
  advance: (g) => typeface.glyphs[g || '?']?.ha ?? 0,
  outline: (g) => {
    const out = [];
    const part = (typeface.glyphs[g || '?']?.o ?? '').split(' ');
    for (let i = 0; i < part.length;) {
      const n = () => Number(part[i++]);
      const t = part[i++];
      if (t === 'm') out.push({ t: 'M', x: n(), y: n() });
      else if (t === 'l') out.push({ t: 'L', x: n(), y: n() });
      else if (t === 'q') { const [x, y, cx, cy] = [n(), n(), n(), n()]; out.push({ t: 'Q', x, y, cx, cy }); } else if (t === 'b') { const [x, y, c1x, c1y, c2x, c2y] = [n(), n(), n(), n(), n(), n()]; out.push({ t: 'C', x, y, c1x, c1y, c2x, c2y }); }
    }
    return out;
  },
};

let fallback = null;
let missing = null;
/** The font for letters that the chosen one lacks, and who is told when there is none yet. */
export const setTextFallback = (family) => { fallback = family; };
export const onMissingLetter = (hook) => { missing = hook; };
/**
 * Draws letters of fonts whose files cannot be read (a browser shows installed fonts but does not hand them out):
 * { metrics(family) → { ascent, descent }, advance(code, family) } in thousandths of the size, { cover(glyphs, size, w, h, { lean, bold }) → how much each pixel is covered }.
 */
let painter = null;
export const setLetterPainter = (p) => { painter = p; painted.clear(); };
const painted = new Map();
function paintedFace(family) {
  if (!painter) return null;
  let face = painted.get(family);
  if (!face) painted.set(family, face = { family, drawn: true, unitsPerEm: 1000, lineGap: 0, ...painter.metrics(family), glyphIndex: (code) => code, advance: (code) => painter.advance(code, family), outline: () => [] });
  return face;
}
const mainFace = (font) => (font ? getFont(font) ?? paintedFace(font) ?? bundled : bundled);
const isBlank = (code) => code === 32 || code === 160 || code === 0x3000;
function faceFor(font, code) {
  const own = mainFace(font);
  if (isBlank(code) || own.glyphIndex(code)) return own;
  const other = fallback && getFont(fallback);
  if (other?.glyphIndex(code)) return other;
  if (!other) missing?.();
  return paintedFace('sans-serif') ?? own;
}

/** Bold widens the letters by a share of their size and italic leans them, as fonts without faces of their own are treated. */
const BOLD = 0.078;
const BOLD_STEP = 0.0305;
const LEAN = 0.1797;

/**
 * Where everything in a text strip lies on a canvas of w × h: { size, glyphs: [{ index, code, face, glyph, x, y, advance, line }…], lines: [{ from, to, x, y, width }…],
 * box: [left, top, right, bottom] of the text, lineHeight, descent }. x and y are the pen's place, from the upper left; `index` counts characters.
 */
export function layoutText(s, w, h, k = 1) {
  const size = Math.max(1, (s.size ?? 60) * k);
  const main = mainFace(s.font);
  const em = (v) => (v / main.unitsPerEm) * size;
  const lineHeight = Math.max(1, Math.round(em(main.ascent - main.descent + (main.lineGap ?? 0))));
  const step = lineHeight * (s.lineSpacing ?? 1);
  const descent = Math.ceil(em(-main.descent));
  const chars = [...String(s.text ?? '')];
  const glyphs = chars.map((ch, index) => {
    const code = ch.codePointAt(0);
    if (ch === '\n') return { index, code, advance: 0 };
    const face = faceFor(s.font, code === 9 ? 32 : code);
    const glyph = face.glyphIndex(code === 9 ? 32 : code);
    return { index, code, face, glyph, advance: Math.round(((face.advance(glyph) / face.unitsPerEm) + (s.bold ? BOLD_STEP : 0)) * size) * (code === 9 ? 4 : 1) };
  });
  const room = (s.wrapWidth ?? 1) > 0 ? (s.wrapWidth ?? 1) * w : Infinity;
  // Lines break at spaces where they would be wider than the room, and where they are told to.
  const lines = [];
  let from = 0;
  let width = 0;
  let space = -1;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (g.code === 10) { lines.push({ from, to: i }); from = i + 1; width = 0; space = -1; continue; }
    if (isBlank(g.code)) space = i;
    width += g.advance;
    if (width > room && space >= from && !isBlank(g.code)) {
      lines.push({ from, to: space, wrapped: true });
      from = space + 1;
      width = 0;
      for (let j = from; j <= i; j++) width += glyphs[j].advance;
      space = -1;
    }
  }
  lines.push({ from, to: glyphs.length });
  for (const line of lines) { line.width = 0; for (let i = line.from; i < line.to; i++) line.width += glyphs[i].advance; }
  const wide = Math.max(0, ...lines.map((l) => l.width));
  const tall = lineHeight + step * (lines.length - 1);
  const [px, py] = s.place ?? [0.5, 0.5];
  const left = px * w - { LEFT: 0, CENTER: wide / 2, RIGHT: wide }[s.anchorX ?? 'CENTER'];
  // From the bottom, as the place is.
  const bottom = py * h - { BOTTOM: 0, CENTER: tall / 2, TOP: tall }[s.anchorY ?? 'CENTER'];
  lines.forEach((line, n) => {
    line.x = Math.floor(left + { LEFT: 0, CENTER: (wide - line.width) / 2, RIGHT: wide - line.width }[s.alignX ?? 'CENTER'] + 0.5);
    line.y = h - Math.floor(bottom + descent + step * (lines.length - 1 - n) + 0.5);
    let x = line.x;
    for (let i = line.from; i < Math.min(glyphs.length, line.to + 1); i++) { const g = glyphs[i]; g.x = x; g.y = line.y; g.line = n; if (i < line.to) x += g.advance; }
  });
  return { size, glyphs, lines, lineHeight, descent, box: [Math.floor(left), h - Math.floor(bottom) - tall, Math.floor(left) + wide, h - Math.floor(bottom)] };
}

/** A glyph's outline as closed lines of points on the canvas. */
function contours(g, size, s, out) {
  const scale = size / g.face.unitsPerEm;
  const lean = s.italic ? LEAN : 0;
  let line = null;
  const add = (x, y) => line.push([g.x + x * scale + lean * y * scale, g.y - y * scale]);
  let [cx, cy] = [0, 0];
  for (const c of g.face.outline(g.glyph)) {
    if (c.t === 'Z') continue;
    if (c.t === 'M') { line = []; out.push(line); add(c.x, c.y); } else if (c.t === 'L') add(c.x, c.y);
    else {
      const n = Math.max(3, Math.min(16, Math.ceil(Math.sqrt(size) * 0.8)));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        if (c.t === 'Q') add(u * u * cx + 2 * u * t * c.cx + t * t * c.x, u * u * cy + 2 * u * t * c.cy + t * t * c.y);
        else add(u ** 3 * cx + 3 * u * u * t * c.c1x + 3 * u * t * t * c.c2x + t ** 3 * c.x, u ** 3 * cy + 3 * u * u * t * c.c1y + 3 * u * t * t * c.c2y + t ** 3 * c.y);
      }
    }
    [cx, cy] = [c.x, c.y];
  }
}

/** How much of each pixel the letters cover. */
export function textCoverage(layout, s, w, h) {
  const lines = [];
  for (const g of layout.glyphs) if (g.face && !isBlank(g.code)) contours(g, layout.size, s, lines);
  let out = fillCoverage(lines, w, h);
  if (s.bold) {
    // Wider letters: the same ones again, each a little further to the right.
    const reach = BOLD * layout.size;
    const steps = Math.max(1, Math.ceil(reach));
    out = out.slice();
    for (let i = 1; i <= steps; i++) {
      const d = (reach * i) / steps;
      const more = fillCoverage(lines.map((l) => l.map(([x, y]) => [x + d, y])), w, h);
      for (let j = 0; j < out.length; j++) if (more[j] > out[j]) out[j] = more[j];
    }
  }
  const drawn = layout.glyphs.filter((g) => g.face?.drawn && !isBlank(g.code));
  if (drawn.length) { const more = painter.cover(drawn, layout.size, w, h, { lean: s.italic ? LEAN : 0, bold: s.bold ? BOLD : 0 }); out = out.slice(); for (let j = 0; j < out.length; j++) if (more[j] > out[j]) out[j] = more[j]; }
  // Letters come out a little heavier than what they cover, so that thin ones can be read.
  for (let i = 0; i < out.length; i++) if (out[i] > 0 && out[i] < 1) out[i] **= 0.71;
  return out;
}

/** Everything within `reach` pixels of the letters. */
function grow(cover, w, h, reach) {
  const r = Math.floor(reach);
  if (r < 1) return cover;
  const FAR = 1e9;
  // Squared distances, columns first and then rows.
  const tall = new Float32Array(w * h);
  for (let x = 0; x < w; x++) {
    let d = FAR;
    for (let y = 0; y < h; y++) { d = cover[y * w + x] >= 0.5 ? 0 : d + 1; tall[y * w + x] = d; }
    d = FAR;
    for (let y = h - 1; y >= 0; y--) { d = cover[y * w + x] >= 0.5 ? 0 : d + 1; if (d < tall[y * w + x]) tall[y * w + x] = d; }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = FAR;
    for (let i = Math.max(0, x - r - 1); i <= Math.min(w - 1, x + r + 1); i++) { const v = tall[y * w + i]; if (v <= r + 1) best = Math.min(best, (i - x) ** 2 + v * v); }
    const v = r + 1 - Math.sqrt(best);
    out[y * w + x] = v <= 0 ? 0 : v >= 1 ? 1 : v;
  }
  return out;
}

function soften(cover, w, h, size) {
  if (size <= 0) return cover;
  const r = Math.ceil(size);
  const bell = Float64Array.from({ length: r + 1 }, (_, i) => Math.exp(-4.5 * (i / size) ** 2));
  let from = cover;
  for (const [count, lines, step, line] of [[w, h, 1, w], [h, w, w, 1]]) {
    const to = new Float32Array(w * h);
    for (let l = 0; l < lines; l++) for (let k = 0; k < count; k++) {
      let [sum, all] = [0, 0];
      for (let j = Math.max(-r, -k); j <= Math.min(r, count - 1 - k); j++) { const f = bell[j < 0 ? -j : j]; sum += from[l * line + (k + j) * step] * f; all += f; }
      to[l * line + k * step] = sum / all;
    }
    from = to;
  }
  return from;
}

const tint = (cover, color, alpha) => {
  const out = new Uint8ClampedArray(cover.length * 4);
  const [r, g, b] = color.map((x) => x * 255);
  for (let i = 0, k = 0; k < cover.length; i += 4, k++) if (cover[k] > 0) { out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = cover[k] * alpha * 255; }
  return out;
};

/** The picture of a text strip. */
export function paintText(s, w, h, k = 1, layout = layoutText(s, w, h, k)) {
  const cover = textCoverage(layout, s, w, h);
  const rgba = new Uint8ClampedArray(w * h * 4);
  if (s.box && layout.glyphs.length) {
    const margin = (s.boxMargin ?? 0.01) * w;
    const [l, t, r, b] = [layout.box[0] - margin, layout.box[1] - margin, layout.box[2] + margin, layout.box[3] + margin];
    const round = Math.max(0, Math.min(((s.boxRoundness ?? 0) * (b - t)) / 2, (r - l) / 2) - 1);
    const box = new Float32Array(w * h);
    for (let y = Math.max(0, Math.floor(t)); y < Math.min(h, Math.ceil(b)); y++) for (let x = Math.max(0, Math.floor(l)); x < Math.min(w, Math.ceil(r)); x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      if (px < l || px > r || py < t || py > b) continue;
      const [dx, dy] = [Math.max(0, l + round - px, px - (r - round)), Math.max(0, t + round - py, py - (b - round))];
      box[y * w + x] = dx > 0 && dy > 0 ? Math.max(0, Math.min(1, round + 0.5 - Math.hypot(dx, dy))) : 1;
    }
    rgba.set(tint(box, s.boxColor ?? [0.2, 0.2, 0.2], s.boxAlpha ?? 0.7));
  }
  const edge = s.outline ? grow(cover, w, h, ((s.outlineWidth ?? 0.05) * layout.lineHeight) / 2) : null;
  if (s.shadow) {
    const turn = ((s.shadowAngle ?? 65) * Math.PI) / 180;
    const far = (s.shadowOffset ?? 0.04) * layout.lineHeight;
    const [dx, dy] = [Math.trunc(Math.cos(turn) * far), Math.trunc(Math.sin(turn) * far)];
    const src = edge ?? cover;
    const moved = new Float32Array(w * h);
    for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++) for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) moved[y * w + x] = src[(y - dy) * w + x - dx];
    alphaOver(rgba, tint(soften(moved, w, h, ((s.shadowBlur ?? 0) * layout.lineHeight) / 2), s.shadowColor ?? [0, 0, 0], s.shadowAlpha ?? 0.7));
  }
  if (edge) alphaOver(rgba, tint(edge, s.outlineColor ?? [0, 0, 0], s.outlineAlpha ?? 0.7));
  alphaOver(rgba, tint(cover, s.color ?? [1, 1, 1], s.colorAlpha ?? 1));
  return { width: w, height: h, rgba };
}

// ─────────────── Writing in the preview

/** Where the caret stands before character `index`: [x, top, bottom]. */
export function caretAt(layout, index) {
  const { glyphs, lines } = layout;
  let n = lines.findIndex((l) => index >= l.from && index <= l.to);
  if (n < 0) n = lines.length - 1;
  const line = lines[n];
  let { x } = line;
  for (let i = line.from; i < Math.min(index, line.to); i++) x += glyphs[i].advance;
  return [x, line.y - layout.lineHeight + layout.descent, line.y + layout.descent, n];
}
/** The place between characters nearest to a point. */
export function indexAt(layout, x, y) {
  const { glyphs, lines } = layout;
  let n = lines.findIndex((l) => y < l.y + layout.descent);
  if (n < 0) n = lines.length - 1;
  const line = lines[n];
  let at = line.x;
  for (let i = line.from; i < line.to; i++) { if (x < at + glyphs[i].advance / 2) return i; at += glyphs[i].advance; }
  return line.to;
}

/**
 * One step of writing. `edit` = { at, from, home } (caret, and where the selection started), counted in characters. Returns the new { text, at, from }.
 * `what`: { insert } | { erase: 'left' | 'right' | 'word-left' | 'word-right' } | { move: 'left' | 'right' | 'word-left' | 'word-right' | 'home' | 'end' | 'start' | 'finish' | 'up' | 'down', select } | { all: true }.
 */
export function editText(text, edit, what, layout = null) {
  const chars = [...text];
  const n = chars.length;
  const at = Math.max(0, Math.min(n, edit.at));
  const from = Math.max(0, Math.min(n, edit.from ?? at));
  const [lo, hi] = [Math.min(at, from), Math.max(at, from)];
  const word = (i, d) => {
    const solid = (c) => c !== undefined && !/\s/.test(c);
    if (d < 0) { while (i > 0 && !solid(chars[i - 1])) i--; while (i > 0 && solid(chars[i - 1])) i--; } else { while (i < n && !solid(chars[i])) i++; while (i < n && solid(chars[i])) i++; }
    return i;
  };
  const cut = (a, b, put = '') => { const more = [...put]; return { text: [...chars.slice(0, a), ...more, ...chars.slice(b)].join(''), at: a + more.length, from: a + more.length }; };
  // Marking everything leaves the caret where it was: it goes on from there (`home`).
  if (what.all) return { text, at: n, from: 0, home: edit.home ?? at };
  if (what.insert !== undefined) return cut(lo, hi, what.insert);
  if (what.erase) {
    if (hi > lo) return cut(lo, hi);
    const to = { left: at - 1, right: at + 1, 'word-left': word(at, -1), 'word-right': word(at, 1) }[what.erase];
    return cut(Math.max(0, Math.min(at, to)), Math.min(n, Math.max(at, to)));
  }
  const here = !what.select && edit.home != null ? Math.min(n, edit.home) : at;
  let to = here;
  switch (what.move) {
    case 'left': to = here - 1; break;
    case 'right': to = here + 1; break;
    case 'word-left': to = word(here, -1); break;
    case 'word-right': to = word(here, 1); break;
    case 'start': to = 0; break;
    case 'finish': to = n; break;
    default: if (layout) {
      const [x, , , line] = caretAt(layout, here);
      if (what.move === 'home') to = layout.lines[line].from;
      else if (what.move === 'end') to = layout.lines[line].to;
      else { const next = layout.lines[line + (what.move === 'up' ? -1 : 1)]; if (next) to = indexAt(layout, x, next.y); }
    }
  }
  to = Math.max(0, Math.min(n, to));
  return { text, at: to, from: what.select ? from : to };
}
