// Text objects: outlines from the chosen font (src/core/ttf.js), or the bundled Latin typeface when none is loaded, filled and
// optionally extruded. Data: { body, size, extrude, align, font, spacing, lineHeight } and, for the full layout below, { alignY, characterSpacing,
// wordSpacing, shear, offset: [x, y], box: { x, y, width, height }, bevelDepth, bevelResolution, outline, fillMode, onCurve, resolution }; `metrics: 'BOX'`
// measures a font by its tallest box and extrudes to both sides, as texts read from a .blend file do.
import { ExtrudeGeometry, ShapeGeometry, ShapePath } from 'three';
import { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import typeface from 'three/examples/fonts/helvetiker_regular.typeface.json' with { type: 'json' };
import { fullCurveMesh, walkSpline } from './curvegeo.js';
import { createMesh } from './mesh.js';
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

const FULL_FIELDS = ['alignY', 'characterSpacing', 'wordSpacing', 'shear', 'offset', 'bevelDepth', 'outline', 'fillMode', 'box', 'onCurve', 'metrics'];
const isFullText = (data) => data.align === 'JUSTIFY' || data.align === 'FLUSH' || FULL_FIELDS.some((k) => data[k] != null);

/** The bundled typeface behind the same face as a font from a file. Its capitals are as high as those of the font Blender brings. */
const bundledFace = {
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
function glyphSplines(font, glyph, at, steps) {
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

/** Where the letters stand: lines with { glyph, x, width, space }, wrapped in the frame when there is one. */
function layLines(font, data, unit, width) {
  const own = data.metrics === 'BOX';
  const more = own ? 0.5 * ((data.characterSpacing ?? 1) - 1) : (data.spacing ?? 0) + 0.5 * ((data.characterSpacing ?? 1) - 1);
  const lines = [];
  for (const text of String(data.body ?? '').replaceAll('\\n', '\n').split('\n')) {
    let row = [];
    let x = 0;
    let lastSpace = -1;
    const end = (wrapped) => lines.push({ row, wrapped, width: row.length ? row.at(-1).x + row.at(-1).step : 0 });
    for (const ch of text) {
      const glyph = font.glyphIndex(ch.codePointAt(0));
      const space = ch === ' ';
      const step = font.advance(glyph) * unit * (space ? data.wordSpacing ?? 1 : 1);
      if (width > 0 && x + step > width && !space && row.length) {
        // Over the edge: the last word goes to the next line, or this letter when the word fills the line.
        const keep = lastSpace >= 0 ? lastSpace + 1 : row.length;
        const rest = row.slice(keep);
        row = row.slice(0, keep);
        while (row.length && row.at(-1).space) row.pop();
        end(true);
        const back = rest[0]?.x ?? x;
        row = rest.map((l) => ({ ...l, x: l.x - back }));
        x -= back;
        lastSpace = -1;
      }
      if (space) lastSpace = row.length;
      row.push({ glyph, x, step, space });
      x += step + more;
    }
    end(false);
  }
  return lines;
}

function fullText(font, data, path, samplePath) {
  const own = data.metrics === 'BOX';
  const unit = 1 / (own ? font.boxHeight || font.unitsPerEm : font.unitsPerEm);
  const size = data.size ?? 1;
  const box = data.box ?? null;
  const frame = box && box.width > 0 ? box.width / size : 0;
  const lines = layLines(font, data, unit, frame);
  const step = data.lineHeight ?? (own ? 1 : 1.2);
  const [ascent, descent] = [font.ascent * unit, Math.abs(font.descent) * unit];
  const top = box?.height > 0 ? step : 0;
  const low = box?.height > 0 ? step - box.height / size : 0;
  const high = top - ascent;
  const deep = low + (lines.length - 1) * step + descent;
  const lift = { TOP: high, CENTER: (high + deep) / 2, BOTTOM: deep, BOTTOM_BASELINE: deep - descent }[data.alignY] ?? 0;
  const [left, down] = [(box?.x ?? 0) + (data.offset?.[0] ?? 0), (box?.y ?? 0) + (data.offset?.[1] ?? 0)];
  const shear = data.shear ?? 0;
  const steps = Math.max(1, data.resolution ?? 8);
  const splines = [];
  const along = path?.splines?.length ? pathWalker(path, samplePath) : null;
  lines.forEach(({ row, wrapped, width }, k) => {
    const spare = frame - width;
    const gaps = row.filter((l) => l.space).length;
    const fill = data.align === 'JUSTIFY' && frame && wrapped && gaps ? spare / gaps : 0;
    const spread = data.align === 'FLUSH' && frame && row.length > 1 ? spare / (row.length - 1) : 0;
    const start = data.align === 'CENTER' ? spare / 2 : data.align === 'RIGHT' ? spare : 0;
    let push = start;
    for (const l of row) {
      const x0 = l.x + push;
      const y0 = lift - k * step;
      const flat = (gx, gy) => [(x0 + (gx + shear * gy) * unit) * size + left, (y0 + gy * unit) * size + down, 0];
      // On a path a letter starts at its place along it and is turned as the path runs at the letter's middle.
      const bent = along ? (() => { const from = x0 * size + left; const { p } = along(from); const { t } = along(from + (l.step / 2) * size); return (gx, gy) => { const q = flat(gx, gy); const dx = q[0] - from; return [p[0] + t[0] * dx - t[1] * q[1], p[1] + t[1] * dx + t[0] * q[1], 0]; }; })() : flat;
      splines.push(...glyphSplines(font, l.glyph, bent, steps));
      if (l.space) push += fill;
      push += spread;
    }
  });
  const extrude = own ? data.extrude ?? 0 : (data.extrude ?? 0) / 2;
  const mesh = fullCurveMesh({ splines, dimensions: '2D', fillMode: data.fillMode ?? 'HALF', extrude, bevelDepth: data.bevelDepth ?? 0, bevelResolution: data.bevelResolution ?? 0, offset: data.outline ?? 0 }, null);
  if (!own && extrude) for (const v of mesh.verts) v[2] += extrude;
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

export function textToMesh(data, { path = null, samplePath = null } = {}) {
  let font = data.font ? getFont(data.font) : null;
  if (!font && outsideBundled(data.body ?? '')) {
    font = fallbackFont ? getFont(fallbackFont) : null;
    if (!font) missingFontHook?.();
  }
  if (isFullText(data)) return fullText(font ?? bundledFace, data, path, samplePath);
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
