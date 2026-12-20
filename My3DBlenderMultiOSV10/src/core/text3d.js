// Text objects: outlines from the chosen font (src/core/ttf.js), or the bundled Latin typeface when none is loaded, filled and
// optionally extruded. Data: { body, size, extrude, align, font, spacing, lineHeight } and, for the full layout below, { alignY, characterSpacing,
// wordSpacing, shear, offset: [x, y], box: { x, y, width, height }, bevelDepth, bevelResolution, outline, fillMode, onCurve, resolution }; `metrics: 'BOX'`
// measures a font by its tallest box and extrudes to both sides, as texts read from a .blend file do.
import { ExtrudeGeometry, ShapeGeometry, ShapePath } from 'three';
import { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import typeface from 'three/examples/fonts/helvetiker_regular.typeface.json' with { type: 'json' };
import { curvePath, fullCurveMesh, walkSpline } from './curvegeo.js';
import { createMesh, v3 } from './mesh.js';
import { mergeByDistance } from './meshops.js';
import { getFont } from './ttf.js';

const bundled = new Font(typeface);

// Characters the bundled typeface does not have, in a text with no font chosen, go to a fallback; the program is told when there is none yet.
let fallbackFont = null;
let missingFontHook = null;
export const setFallbackFont = (family) => { fallbackFont = family; };
export const setMissingFontHook = (hook) => { missingFontHook = hook; };
// eslint-disable-next-line no-control-regex
const outsideBundled = (text) => /[^\x00-\xff]/.test(text);

function shapesFrom(font, data) {
  const size = data.size ?? 1;
  const scale = size / font.unitsPerEm;
  const lineStep = size * (data.lineHeight ?? 1.2);
  const spacing = (data.spacing ?? 0) * size;
  const lines = String(data.body || ' ').replaceAll('\\n', '\n').split('\n');
  const shapes = [];
  const widths = lines.map((line) => { let w = 0; for (const ch of line) w += font.advance(font.glyphIndex(ch.codePointAt(0))) * scale + spacing; return w; });
  lines.forEach((line, row) => {
    let x = data.align === 'CENTER' ? -widths[row] / 2 : data.align === 'RIGHT' ? -widths[row] : 0;
    const y = -row * lineStep;
    for (const ch of line) {
      const glyph = font.glyphIndex(ch.codePointAt(0));
      const path = new ShapePath();
      for (const c of font.outline(glyph)) {
        if (c.t === 'M') path.moveTo(x + c.x * scale, y + c.y * scale);
        else if (c.t === 'L') path.lineTo(x + c.x * scale, y + c.y * scale);
        else if (c.t === 'Q') path.quadraticCurveTo(x + c.cx * scale, y + c.cy * scale, x + c.x * scale, y + c.y * scale);
        else if (c.t === 'C') path.bezierCurveTo(x + c.c1x * scale, y + c.c1y * scale, x + c.c2x * scale, y + c.c2y * scale, x + c.x * scale, y + c.y * scale);
      }
      if (path.subPaths.length) shapes.push(...path.toShapes(font.postScript));
      x += font.advance(glyph) * scale + spacing;
    }
  });
  return shapes;
}

// ─────────────── the full layout: alignment both ways, spacing by character, word and line, slant, a frame to wrap in, bevels, a path to follow

const FULL_FIELDS = ['alignY', 'characterSpacing', 'wordSpacing', 'shear', 'offset', 'bevelDepth', 'outline', 'fillMode', 'box', 'onCurve', 'metrics', 'boxes', 'chars', 'overflow'];
const isFullText = (data) => data.align === 'JUSTIFY' || data.align === 'FLUSH' || FULL_FIELDS.some((k) => data[k] != null);

/** The bundled typeface behind the same face as a font from a file. Its capitals are as high as those of the font Blender brings. */
export const bundledFace = {
  unitsPerEm: typeface.resolution, ascent: typeface.ascender, descent: typeface.descender, boxHeight: 1013 / 0.682, postScript: false,
  glyphIndex: (code) => (typeface.glyphs[String.fromCodePoint(code)] ? String.fromCodePoint(code) : '?'),
  advance: (g) => typeface.glyphs[g]?.ha ?? 0,
  outline: (g) => {
    const o = (typeface.glyphs[g]?.o ?? '').split(' ');
    const out = [];
    const take = () => Number(o[i++]);
    let i = 0;
    while (i < o.length) {
      const t = o[i++];
      if (t === 'm' || t === 'l') out.push({ t: t.toUpperCase(), x: take(), y: take() });
      else if (t === 'q') { const [x, y, cx, cy] = [take(), take(), take(), take()]; out.push({ t: 'Q', cx, cy, x, y }); } else if (t === 'b') { const [x, y, c1x, c1y, c2x, c2y] = [take(), take(), take(), take(), take(), take()]; out.push({ t: 'C', c1x, c1y, c2x, c2y, x, y }); }
    }
    return out;
  },
};

/** A letter's outlines as closed splines, through `at`, which puts a point of the letter where it goes. */
/** The same with the outline's own control points, as Bézier splines. */
function bezierSplines(font, glyph, at) {
  const splines = []; let row = null;
  const third = (a, b) => [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, 0];
  const close = () => {
    if (row && row.length > 1 && Math.hypot(row[0].p[0] - row.at(-1).p[0], row[0].p[1] - row.at(-1).p[1]) < 1e-7) row[0].left = row.pop().left;
    if (row?.length > 1) splines.push({ kind: 'BEZIER', cyclic: true, points: row.map((x) => x.p), handles: row.map((x, i) => [x.left ?? third(x.p, row[(i || row.length) - 1].p), x.right ?? third(x.p, row[(i + 1) % row.length].p)]) });
    row = null;
  };
  for (const c of font.outline(glyph)) {
    if (c.t === 'Z') { close(); continue; }
    const p = at(c.x, c.y);
    if (c.t === 'M') { close(); row = [{ p }]; continue; }
    if (!row) continue;
    const last = row.at(-1); const next = { p };
    if (c.t === 'C') { last.right = at(c.c1x, c.c1y); next.left = at(c.c2x, c.c2y); } else if (c.t === 'Q') { const k = at(c.cx, c.cy); last.right = third(k, last.p); next.left = third(k, p); }
    row.push(next);
  }
  close();
  return splines;
}
function glyphSplines(font, glyph, at, steps) {
  if (!steps) return bezierSplines(font, glyph, at);
  const splines = [];
  let points = [];
  const close = () => {
    const [a, b] = [points[0], points.at(-1)];
    if (points.length > 1 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-7) points.pop();
    if (points.length > 1) splines.push({ kind: 'POLY', cyclic: true, points });
    points = [];
  };
  const curve = (b, c, d) => {
    const a = points.at(-1);
    for (let s = 1; s <= steps; s++) { const t = s / steps; const u = 1 - t; points.push([0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]).concat(0)); }
  };
  for (const c of font.outline(glyph)) {
    if (c.t === 'Z') { close(); continue; }
    const p = at(c.x, c.y);
    if (c.t === 'M') { close(); points = [p]; continue; }
    if (!points.length) continue;
    if (c.t === 'L') points.push(p);
    else if (c.t === 'C') curve(at(c.c1x, c.c1y), at(c.c2x, c.c2y), p);
    else { const [q, k] = [points.at(-1), at(c.cx, c.cy)]; const third = (e) => [k[0] + (e[0] - k[0]) / 3, k[1] + (e[1] - k[1]) / 3]; curve(third(q), third(p), p); }
  }
  close();
  return splines;
}

/** The fonts of a text by its letters' marks: bold and italic ones have their own, or go without when none is chosen. */
function fontsOf(data) {
  const known = (name) => (name ? getFont(name) : null);
  let main = known(data.font);
  if (!main && outsideBundled(data.body ?? '')) { main = known(fallbackFont); if (!main) missingFontHook?.(); }
  main ??= bundledFace;
  return [main, known(data.fontBold) ?? main, known(data.fontItalic) ?? main, known(data.fontBoldItalic) ?? main];
}
const SMALL = 0.75;
/** The fields of a text that name a font. */
export const TEXT_FONTS = ['font', 'fontBold', 'fontItalic', 'fontBoldItalic'];
/**
 * Where every letter stands, in units of the text's size: { glyphs: [{ at, font, glyph, unit, x, y, step, wide, rot, line, box, space, under, mat }], lines,
 * size, frames }. `at` is the letter's number in the body; one more for what comes after the last.
 */
function flow(data, shrink = 1) {
  const own = data.metrics === 'BOX';
  const fonts = fontsOf(data);
  const units = fonts.map((f) => 1 / (own ? f.boxHeight || f.unitsPerEm : f.unitsPerEm));
  const size = (data.size ?? 1) * shrink;
  const boxes = (data.boxes?.length ? data.boxes : data.box ? [data.box] : [{}]).map((b) => ({ x: (b.x ?? 0) / size, y: (b.y ?? 0) / size, width: (b.width ?? 0) / size, height: (b.height ?? 0) / size }));
  const more = own ? 0.5 * ((data.characterSpacing ?? 1) - 1) : (data.spacing ?? 0) + 0.5 * ((data.characterSpacing ?? 1) - 1);
  const lead = data.lineHeight ?? (own ? 1 : 1.2);
  const letters = Array.from(String(data.body ?? ''));
  const glyphs = [];
  const lines = [];
  let [box, row, x, down, gap] = [0, [], 0, 0, -1];
  const end = (wrapped, close) => {
    // Spaces that hang over a wrapped line's edge do not count.
    let k = row.length;
    if (own) { if (wrapped && k > 1 && row[k - 1].space) k--; } else while (wrapped && k && row[k - 1].space) k--;
    const last = row.findLast((l, i) => i < k && !l.blank);
    lines.push({ row, count: k, box, down, wrapped, width: last ? last.x + last.step : 0, close });
    down += lead;
    const b = boxes[box];
    if (b.height > 0 && box + 1 < boxes.length && down > b.height - lead + 1e-6) { box++; down = 0; }
    [row, x, gap] = [[], 0, -1];
  };
  for (let i = 0; i < letters.length; i++) {
    const marks = data.chars?.[i] ?? {};
    let ch = letters[i];
    const escaped = ch === '\\' && letters[i + 1] === 'n';
    if (ch === '\n' || escaped) {
      const stop = { at: i, x, step: 0, wide: 0, space: false, blank: true };
      row.push(stop);
      if (escaped) row.push({ ...stop, at: ++i });
      end(false, true);
      continue;
    }
    const f = (marks.b ? 1 : 0) + (marks.i ? 2 : 0);
    let scale = 1;
    if (marks.s && ch.toUpperCase() !== ch && ch.toUpperCase().length === 1) { ch = ch.toUpperCase(); scale = data.smallCapsScale ?? SMALL; }
    const unit = units[f] * scale;
    const glyph = fonts[f].glyphIndex(ch.codePointAt(0));
    const space = ch === ' ';
    const wide = fonts[f].advance(glyph) * unit;
    const step = wide * (space ? data.wordSpacing ?? 1 : 1) * (1 + (marks.kern ?? 0) / 40);
    const width = boxes[box].width;
    if (own && space && width > 0 && x + step > width) {
      // The space that goes over the edge ends the line.
      row.push({ at: i, font: fonts[f], glyph, unit, x, step, wide, space, under: Boolean(marks.u), mat: marks.mat });
      end(true);
      // The reference does not count that space, though it takes one off for it: the gaps of a justified line come out wider.
      lines.at(-1).short = 1;
      continue;
    }
    if (width > 0 && x + step > width && row.length && (own ? gap >= 0 : !space)) {
      // Over the edge: the last word goes to the next line. A word that fills the line breaks here, or runs over it, as the measure has it.
      const keep = gap >= 0 ? gap + 1 : row.length;
      const rest = row.slice(keep);
      row = row.slice(0, keep);
      const back = rest[0]?.x ?? x;
      const ran = rest.length ? x - back : 0;
      end(true);
      row = rest.map((l) => ({ ...l, x: l.x - back }));
      x = ran;
    }
    if (space || (own && ch === '-')) gap = row.length;
    row.push({ at: i, font: fonts[f], glyph, unit, x, step, wide, space, under: Boolean(marks.u), mat: marks.mat });
    x += step + more;
  }
  row.push({ at: letters.length, x, step: 0, wide: 0, blank: true });
  end(false, false);
  return { lines, boxes, size, lead, more, own, font: fonts[0], unit: units[0] };
}
/** Whether every line finds room in its box. */
const fits = ({ lines, boxes, lead }) => lines.every((l) => {
  const b = boxes[l.box];
  return (b.height <= 0 || l.down + lead <= b.height * (1 + 1e-6)) && (b.width <= 0 || l.width <= b.width * (1 + 1e-6)) && (b.height > 0 || b.width <= 0 || l.down === 0);
});

/** The flow with everything put where it goes: letters have x, y and the turn they stand at, in object space. */
function placed(data) {
  let way = flow(data);
  const framed = way.boxes.some((b) => b.width > 0 || b.height > 0);
  if (data.overflow === 'SCALE' && framed && !fits(way)) {
    let [lo, hi] = [0, 1];
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (fits(flow(data, mid))) lo = mid; else hi = mid; }
    way = flow(data, lo || 1);
  } else if (data.overflow === 'TRUNCATE' && framed) way.lines = way.lines.filter((l) => { const b = way.boxes[l.box]; return l.down === 0 && !(l.box && b.height > 0 && b.height < way.lead) || (b.height > 0 ? l.down + way.lead <= b.height * (1 + 1e-6) : b.width <= 0); });
  const { lines, boxes, size, lead, font, unit } = way;
  const [ascent, descent] = [font.ascent * unit, Math.abs(font.descent) * unit];
  const last = boxes.map((_, k) => Math.max(0, ...lines.filter((l) => l.box === k).map((l) => l.down)));
  const lifts = boxes.map((b, k) => {
    const top = b.height > 0 ? lead : 0;
    const low = b.height > 0 ? lead - b.height : 0;
    const high = top - ascent;
    const deep = low + last[k] + descent;
    return { TOP: high, CENTER: (high + deep) / 2, BOTTOM: deep, BOTTOM_BASELINE: deep - descent }[data.alignY] ?? 0;
  });
  const [left, down] = [data.offset?.[0] ?? 0, data.offset?.[1] ?? 0];
  const glyphs = [];
  lines.forEach((line, k) => {
    const b = boxes[line.box];
    const letters = line.row.slice(0, line.count).filter((l) => !l.blank);
    const spare = b.width - line.width;
    const gaps = letters.filter((l) => l.space).length - (line.short ?? 0);
    const fill = data.align === 'JUSTIFY' && b.width && line.wrapped && gaps > 0 ? spare / gaps : 0;
    const spread = data.align === 'FLUSH' && b.width && letters.length > 1 ? spare / (letters.length - 1) : 0;
    let push = data.align === 'CENTER' ? spare / 2 : data.align === 'RIGHT' ? spare : 0;
    for (const l of line.row) {
      glyphs.push({ ...l, line: k, x: (l.x + push + b.x) * size + left, y: (lifts[line.box] - line.down + b.y) * size + down, step: l.step * size, wide: l.wide * size, unit: (l.unit ?? 0) * size, rot: 0 });
      if (l.space) push += fill;
      if (!l.blank) push += spread;
    }
  });
  return { ...way, glyphs };
}

/**
 * Where the letters of a text stand, in the object's own space: { chars: [{ x, y, width, height, line, rot }], lines } with one for each letter of the body
 * and one for the place after the last. Letters a box leaves out stand where the last of it is.
 */
export function layoutText(data, { path = null, samplePath = null, pathScale = 1 } = {}) {
  // The plain layout of the bundled letters has lines of its own height and moves as a whole.
  const plain = !isFullText(data) && fontsOf(data)[0] === bundledFace;
  const way = placed(plain ? { ...data, align: 'LEFT', spacing: 0, lineHeight: (typeface.boundingBox.yMax - typeface.boundingBox.yMin + typeface.underlineThickness) / typeface.resolution } : data);
  if (plain && data.align && data.align !== 'LEFT') {
    const left = (align) => textToMesh({ ...data, align, extrude: 0 }).verts.reduce((s, v) => Math.min(s, v[0]), Infinity);
    const shift = left(data.align) - left('LEFT');
    if (Number.isFinite(shift)) for (const g of way.glyphs) g.x += shift;
  }
  if (path?.splines?.length) along(way, data, path, samplePath, pathScale);
  const total = Array.from(String(data.body ?? '')).length + 1;
  const height = way.size;
  const chars = new Array(total);
  for (const g of way.glyphs) chars[g.at] = { x: g.x, y: g.y, width: g.step, height, line: g.line, rot: g.rot };
  let held = chars.find(Boolean) ?? { x: 0, y: 0, width: 0, height, line: 0, rot: 0 };
  for (let i = 0; i < total; i++) { if (chars[i]) held = chars[i]; else chars[i] = { ...held, width: 0 }; }
  return { chars, lines: way.lines.length };
}
/** Puts the letters along a curve: each starts at its place on it and is turned as the curve runs at the letter's middle. */
function along(way, data, path, samplePath, pathScale = 1) {
  const put = (g, p, t) => { g.rot = Math.atan2(t[1], t[0]); const [c, s] = [Math.cos(g.rot), Math.sin(g.rot)]; [g.x, g.y] = [p[0] - s * g.y, p[1] + c * g.y]; };
  if (!way.own) {
    const walk = pathWalker(path, samplePath);
    for (const g of way.glyphs) put(g, walk(g.x).p, walk(g.x + g.step / 2).t);
    return;
  }
  const line = curvePath(path, samplePath);
  if (!line) return;
  const from = Math.min(...way.glyphs.map((g) => g.x));
  const span = Math.max(...way.glyphs.map((g) => g.x)) - from;
  if (!(span > 0)) return;
  // A text longer than the curve is drawn together to fit it; a shorter one takes its place by the alignment.
  const free = 1 - span / (line.length * pathScale);
  const part = free <= 0 || data.align === 'FLUSH' ? 1 : 1 - free;
  // An offset to the side is one along the way.
  const start = (free <= 0 ? 0 : { CENTER: free / 2, RIGHT: free }[data.align] ?? 0) + (part * (data.offset?.[0] ?? 0) * way.size) / span;
  for (const g of way.glyphs) {
    const at = start + (part * (g.x - from)) / span;
    put(g, v3.mul(line.at(at).point, pathScale), line.runs(at + (part * g.wide) / 2 / span));
  }
}

/** A text as the curve it is drawn from: its letters' outlines and how they are filled. `lift`: how far up the whole stands. */
export function textCurve(data, { path = null, samplePath = null, pathScale = 1, bezier = false } = {}) {
  const way = placed(data);
  if (path?.splines?.length) along(way, data, path, samplePath, pathScale);
  const shear = data.shear ?? 0;
  const steps = bezier ? 0 : Math.max(1, data.resolution ?? 8);
  const splines = [];
  const [low, thick] = [data.underlinePosition ?? 0, data.underlineHeight ?? 0.05];
  way.glyphs.forEach((g, k) => {
    if (g.blank) return;
    const [c, s] = [Math.cos(g.rot), Math.sin(g.rot)];
    const at = (x, y) => [g.x + c * x - s * y, g.y + s * x + c * y, 0];
    const made = glyphSplines(g.font, g.glyph, (gx, gy) => at((gx + shear * gy) * g.unit, gy * g.unit), steps);
    if (g.under) {
      // The line runs on to the next letter when that has one too.
      const next = way.glyphs[k + 1];
      const wide = g.step + (next?.under && next.line === g.line ? way.more * way.size : 0);
      const [bottom, top] = [(low - 0.05 - thick) * way.size, (low - 0.05) * way.size];
      made.push({ kind: 'POLY', cyclic: true, points: [at(0, bottom), at(wide, bottom), at(wide, top), at(0, top)] });
    }
    if (g.mat) for (const x of made) x.material = g.mat;
    for (const x of made) x.group = k;
    splines.push(...made);
  });
  const extrude = way.own ? data.extrude ?? 0 : (data.extrude ?? 0) / 2;
  return { splines, dimensions: '2D', fillMode: data.fillMode ?? 'HALF', extrude, bevelDepth: data.bevelDepth ?? 0, bevelResolution: data.bevelResolution ?? 0, bevelMode: data.bevelMode, bevelProfile: data.bevelProfile, offset: data.outline ?? 0, resolution: Math.max(1, data.resolution ?? 8), lift: way.own ? 0 : extrude };
}
function fullText(data, path, samplePath, pathScale) {
  const { lift, ...curve } = textCurve(data, { path, samplePath, pathScale });
  const mesh = fullCurveMesh(curve, null);
  if (lift) for (const v of mesh.verts) v[2] += lift;
  mesh.smooth = false;
  return mesh;
}

/** A place and a direction at a distance along a curve's first spline, going straight on past its end. */
function pathWalker(path, samplePath) {
  const spline = path.splines[0];
  const walk = walkSpline(spline, path.resolution, samplePath);
  const pts = walk.cyclic ? [...walk.points, walk.points[0]] : walk.points;
  const reach = [0];
  for (let i = 1; i < pts.length; i++) reach.push(reach[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return (d) => {
    let i = 0;
    while (i < pts.length - 2 && reach[i + 1] < d) i++;
    const [a, b] = [pts[i], pts[i + 1] ?? pts[i]];
    const l = reach[i + 1] - reach[i] || 1;
    const t = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { p: [a[0] + t[0] * (d - reach[i]), a[1] + t[1] * (d - reach[i])], t };
  };
}

export function textToMesh(data, { path = null, samplePath = null, pathScale = 1 } = {}) {
  if (isFullText(data)) return fullText(data, path, samplePath, pathScale);
  let font = data.font ? getFont(data.font) : null;
  if (!font && outsideBundled(data.body ?? '')) {
    font = fallbackFont ? getFont(fallbackFont) : null;
    if (!font) missingFontHook?.();
  }
  const shapes = font ? shapesFrom(font, data) : bundled.generateShapes(data.body || ' ', data.size ?? 1);
  if (!shapes.length) return createMesh();
  const geometry = data.extrude > 0
    ? new ExtrudeGeometry(shapes, { depth: data.extrude, bevelEnabled: false, curveSegments: 8 })
    : new ShapeGeometry(shapes, 8);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  // The chosen font lays out each line itself; the bundled one is shifted as a whole.
  const shift = font ? 0 : data.align === 'CENTER' ? -(box.min.x + box.max.x) / 2 : data.align === 'RIGHT' ? -box.max.x : 0;
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const mesh = createMesh();
  for (let i = 0; i < pos.count; i++) mesh.verts.push([pos.getX(i) + shift, pos.getY(i), pos.getZ(i)]);
  const count = index ? index.count : pos.count;
  for (let i = 0; i < count; i += 3) {
    const at = (k) => (index ? index.getX(k) : k);
    mesh.faces.push([at(i), at(i + 1), at(i + 2)]);
  }
  geometry.dispose();
  mergeByDistance(mesh, 1e-5, true);
  return mesh;
}
