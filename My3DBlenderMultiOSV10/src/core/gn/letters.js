// Text as geometry: one curve geometry for each kind of letter, placed where the lines put them.
import { bundledFace } from '../text3d.js';
import { getFont } from '../ttf.js';
import { attrOf, curvesPart, instancesPart, startsOf } from './geometry.js';
import { ALIGN, FREE, VECTOR } from './curves.js';

/** A letter's outlines as closed Bézier curves, `unit` long to a font unit; null for a letter without any. */
function letterCurves(font, glyph, unit) {
  const loops = []; let loop = null;
  const at = (x, y) => [x * unit, y * unit];
  const third = (a, c) => [a[0] + (c[0] - a[0]) * 2 / 3, a[1] + (c[1] - a[1]) * 2 / 3];
  const put = (p, left, right) => { loop.push({ p, left, right }); };
  const close = () => {
    if (!loop) return;
    const [a, b] = [loop[0], loop[loop.length - 1]];
    if (loop.length > 1 && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]) < 1e-9) { a.left = b.left; loop.pop(); }
    if (loop.length > 1) loops.push(loop);
    loop = null;
  };
  for (const c of font.outline(glyph)) {
    if (c.t === 'Z') { close(); continue; }
    const p = at(c.x, c.y);
    if (c.t === 'M') { close(); loop = []; put(p, null, null); continue; }
    if (!loop) continue;
    const last = loop[loop.length - 1];
    if (c.t === 'L') { if (Math.hypot(p[0] - last.p[0], p[1] - last.p[1]) > 1e-12) put(p, null, null); }
    else if (c.t === 'Q') { const q = at(c.cx, c.cy); last.right = third(last.p, q); put(p, third(p, q), null); }
    else { last.right = at(c.c1x, c.c1y); put(p, at(c.c2x, c.c2y), null); }
  }
  close();
  if (!loops.length) return null;
  const n = loops.reduce((s, l) => s + l.length, 0);
  const [position, left, right] = [new Float64Array(n * 3), new Float64Array(n * 3), new Float64Array(n * 3)];
  const [tl, tr] = [new Int32Array(n), new Int32Array(n)];
  let i = 0;
  for (const l of loops) l.forEach(({ p, left: a, right: b }, k) => {
    const toward = (q) => [p[0] + (q[0] - p[0]) / 3, p[1] + (q[1] - p[1]) / 3];
    const [u, v] = [a ?? toward(l[(k || l.length) - 1].p), b ?? toward(l[(k + 1) % l.length].p)];
    [tl[i], tr[i]] = [a ? FREE : VECTOR, b ? FREE : VECTOR];
    const far = (x, y, d) => (x[0] - y[0]) ** 2 + (x[1] - y[1]) ** 2 > d;
    if (a && b && far(u, p, 1e-8) && far(v, p, 1e-8) && far(u, v, 4e-8) && Math.abs((v[0] - p[0]) * (u[1] - p[1]) - (v[1] - p[1]) * (u[0] - p[0])) / Math.hypot(v[0] - p[0], v[1] - p[1]) < 1e-3) tl[i] = tr[i] = ALIGN;
    position.set(p, i * 3); left.set(u, i * 3); right.set(v, i * 3); i++;
  });
  const full = (x) => new Int32Array(loops.length).fill(x);
  return curvesPart(startsOf(loops.map((l) => l.length)), position, { attrs: new Map([
    ['radius', attrOf('POINT', 'VALUE', new Float64Array(n).fill(1))], ['tilt', attrOf('POINT', 'VALUE', new Float64Array(n))],
    ['handle_type_left', attrOf('POINT', 'INT', tl, 'INT8')], ['handle_type_right', attrOf('POINT', 'INT', tr, 'INT8')],
    ['handle_left', attrOf('POINT', 'VECTOR', left)], ['handle_right', attrOf('POINT', 'VECTOR', right)],
    ['resolution', attrOf('CURVE', 'INT', full(12))], ['curve_type', attrOf('CURVE', 'INT', full(2), 'INT8')], ['normal_mode', attrOf('CURVE', 'INT', full(1), 'INT8')], ['cyclic', attrOf('CURVE', 'BOOLEAN', new Uint8Array(loops.length).fill(1))],
  ]) });
}

/** Where the letters of a text stand, in units of the text's size: { lines: [{ row, wrapped, width }], cut }. `box` is the frame in the same units, 0 where it has no edge. */
function layOut(font, unit, text, o, box) {
  const more = 0.5 * (o.charSpacing - 1);
  const lines = []; let row = []; let x = 0; let space = -1;
  const end = (wrapped) => { let k = row.length; while (k && (wrapped ? row[k - 1].space : row[k - 1].ch === '\n')) k--; lines.push({ row, wrapped, width: k ? row[k - 1].x + row[k - 1].step : 0 }); row = []; x = 0; space = -1; };
  for (const ch of text) {
    if (ch === '\n') { row.push({ ch, glyph: null, x, step: 0, space: true }); end(false); continue; }
    const glyph = font.glyphIndex(ch.codePointAt(0)); const isSpace = ch === ' ';
    const step = font.advance(glyph) * unit * (isSpace ? o.wordSpacing : 1);
    if (box > 0 && x + step > box && !isSpace && space >= 0) {
      const rest = row.splice(space + 1);
      const back = rest[0]?.x ?? x; const at = x;
      end(true);
      row = rest.map((l) => ({ ...l, x: l.x - back })); x = at - back;
    }
    if (isSpace || ch === '-') space = row.length;
    row.push({ ch, glyph, x, step, space: isSpace });
    x += step + more;
  }
  end(false);
  return lines;
}

const SHARE = { JUSTIFY: (row, spare) => { const gaps = row.filter((l, i) => l.space && row.slice(i).some((m) => !m.space)).length; let n = 0; return row.map((l) => (gaps ? (l.space ? ++n : n) * spare / gaps : 0)); }, FLUSH: (row, spare) => { const n = row.filter((l, i) => !l.space || row.slice(i).some((m) => !m.space)).length; return row.map((_, i) => (n > 1 ? i * spare / (n - 1) : 0)); } };
const PIVOT = { MIDPOINT: [0.5, 0.5], TOP_LEFT: [0, 1], TOP_CENTER: [0.5, 1], TOP_RIGHT: [1, 1], BOTTOM_LEFT: [0, 0], BOTTOM_CENTER: [0.5, 0], BOTTOM_RIGHT: [1, 0] };

/**
 * `o`: { font (a family's name), size, charSpacing, wordSpacing, lineSpacing, width, height, overflow, alignX, alignY, pivot }.
 * Gives { instances, line, pivot, rest }: the letters, a line number and a pivot point for each, and the text there was no room for.
 */
export function textInstances(text, o) {
  const font = (o.font && getFont(o.font)) || bundledFace;
  const unit = 1 / (font.boxHeight || font.unitsPerEm);
  let { size } = o; let rest = '';
  if (!(size > 0) || !text) return { instances: null, line: new Int32Array(0), pivot: new Float64Array(0), rest };
  const lay = (s) => layOut(font, unit, text, o, o.width / s);
  let lines;
  const deep = (l) => l.length * o.lineSpacing;
  if (o.overflow === 'SCALE_TO_FIT' && o.width > 0) {
    if (!(o.height > 0)) size = Math.min(size, o.width / Math.max(...layOut(font, unit, text, o, 0).map((l) => l.width)));
    else {
      const fits = (s) => { const l = lay(s); return deep(l) * s <= o.height * (1 + 1e-6) && l.every((x) => x.width * s <= o.width * (1 + 1e-6)); };
      if (!fits(size)) { let [lo, hi] = [0, size]; for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; } size = lo; }
    }
    lines = o.height > 0 ? lay(size) : layOut(font, unit, text, o, 0);
  } else lines = lay(size);
  // A first line is always shown; the others as long as they fit.
  const keep = o.overflow === 'TRUNCATE' && o.width > 0 ? lines.findIndex((_, k) => k > 0 && (k + 1) * o.lineSpacing * size > o.height + 1e-9) : -1;
  if (keep > 0) { rest = lines.slice(keep).map((l) => l.row.map((c) => c.ch).join('')).join(''); lines = lines.slice(0, keep); }
  const frame = o.width > 0 ? o.width / size : 0;
  const [ascent, descent] = [font.ascent * unit, Math.abs(font.descent) * unit];
  const high = (o.height > 0 ? o.lineSpacing : 0) - ascent; const low = (o.height > 0 ? o.lineSpacing - o.height / size : 0) + (lines.length - 1) * o.lineSpacing + descent;
  const lift = { TOP: high, MIDDLE: (high + low) / 2, BOTTOM: low, BOTTOM_BASELINE: low - descent }[o.alignY] ?? 0;
  const refs = []; const known = new Map(); const handles = []; const at = []; const line = []; const pivot = [];
  lines.forEach(({ row, wrapped, width }, k) => {
    const spare = frame - width;
    const start = o.alignX === 'CENTER' ? spare / 2 : o.alignX === 'RIGHT' ? spare : 0;
    const push = frame && (o.alignX === 'FLUSH' || (o.alignX === 'JUSTIFY' && wrapped)) ? SHARE[o.alignX](row, spare) : null;
    row.forEach((l, i) => {
      const key = font.outline(l.glyph ?? 0).length && l.glyph !== null ? l.ch : ' '; let kept = known.get(key);
      if (!kept) {
        const curves = key === ' ' ? null : letterCurves(font, l.glyph, unit * size);
        kept = { handle: refs.length, box: null };
        if (curves) { const p = curves.attrs.get('position').data; const b = [Infinity, Infinity, -Infinity, -Infinity]; for (let q = 0; q < p.length; q += 3) { b[0] = Math.min(b[0], p[q]); b[1] = Math.min(b[1], p[q + 1]); b[2] = Math.max(b[2], p[q]); b[3] = Math.max(b[3], p[q + 1]); } kept.box = b; }
        refs.push(curves ? { set: { name: l.ch, curves } } : null); known.set(key, kept);
      }
      handles.push(kept.handle); line.push(k);
      at.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, (l.x + start + (push?.[i] ?? 0)) * size, (lift - k * o.lineSpacing) * size, 0, 1);
      const [u, v] = PIVOT[o.pivot] ?? [0, 0]; const b = kept.box ?? [0, 0, 0, 0];
      pivot.push(b[0] + (b[2] - b[0]) * u, b[1] + (b[3] - b[1]) * v, 0);
    });
  });
  return { instances: handles.length ? instancesPart(refs, Int32Array.from(handles), Float64Array.from(at)) : null, line: Int32Array.from(line), pivot: Float64Array.from(pivot), rest };
}
