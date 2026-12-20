// Strokes as pictures: a strip as wide as the stroke says at each point, with joins and ends, painted over an image or written as SVG.
// Stroke points have y up from the lower left corner; image rows go down from the top.
import { blendColors } from './nodes-shade.js';
import { evalLineStyle, hsvToRgb, rgbToHsv } from './nodes.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** The stretches of a stroke that are drawn, each as its points without doubles. */
export function visibleRuns(stroke) {
  const runs = [];
  let run = [];
  const end = () => { if (run.length > 1) runs.push(run); run = []; };
  const { verts } = stroke;
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const last = run.at(-1);
    if (!last || Math.hypot(v.p2[0] - last.p2[0], v.p2[1] - last.p2[1]) > 1e-4) run.push(v);
    if (!v.visible) end();
  }
  end();
  return runs;
}

/**
 * The strip of a run: triangles of corners { x, y, v: side 0 … 1, s: length along, at: the point they belong to }, joins and ends included.
 * The first width of a point is to the right of the way the line goes, the second to the left. Only the stroke's own ends are capped, not those
 * of its dashes: `first` and `last` tell which of the run's ends those are.
 */
export function stripOf(run, caps = 'BUTT', { closed = false, first = true, last = true } = {}) {
  const tris = [];
  const n = run.length;
  const dirs = [];
  for (let i = 0; i + 1 < n; i++) { const [a, b] = [run[i].p2, run[i + 1].p2]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; dirs.push([(b[0] - a[0]) / l, (b[1] - a[1]) / l]); }
  const corner = (v, d, left, k = 1, along = 0) => { const w = left ? v.thickness[1] : -v.thickness[0]; return { x: v.p2[0] - d[1] * w * k + d[0] * along, y: v.p2[1] + d[0] * w * k + d[1] * along, v: left ? 1 : 0, s: v.s + along, at: v }; };
  const middle = (v) => ({ x: v.p2[0], y: v.p2[1], v: v.thickness[0] / (v.thickness[0] + v.thickness[1] || 1), s: v.s, at: v });
  // The corners at each point as the segment before it ends and as the one after it begins.
  const joint = (v, a, b) => {
    const m = [a[0] + b[0], a[1] + b[1]];
    const l = Math.hypot(...m);
    const cos = l / 2;
    if (cos > 0.5) { const d = [m[0] / l, m[1] / l]; const pair = [corner(v, d, false, 1 / cos), corner(v, d, true, 1 / cos)]; return [pair, pair]; }
    return [[corner(v, a, false), corner(v, a, true)], [corner(v, b, false), corner(v, b, true)]];
  };
  const ends = [];
  const starts = [];
  for (let i = 0; i < n; i++) {
    const [a, b] = [dirs[i - 1] ?? (closed ? dirs[n - 2] : null), dirs[i] ?? (closed ? dirs[0] : null)];
    if (a && b) {
      const [x, y] = joint(run[i], a, b);
      ends[i] = x;
      starts[i] = y;
      // A sharp corner is filled on both sides.
      if (x !== y && (i < n - 1 || !closed)) { const c = middle(run[i]); tris.push([c, x[0], y[0]], [c, x[1], y[1]]); }
    } else ends[i] = starts[i] = [corner(run[i], a ?? b, false), corner(run[i], a ?? b, true)];
  }
  for (let i = 0; i + 1 < n; i++) { const [a, b] = [starts[i], ends[i + 1]]; tris.push([a[0], b[0], b[1]], [a[0], b[1], a[1]]); }
  if (!closed && caps !== 'BUTT') {
    for (const [v, d, sign, on] of [[run[0], dirs[0], -1, first], [run[n - 1], dirs[n - 2], 1, last]]) {
      if (!on) continue;
      const reach = (v.thickness[0] + v.thickness[1]) / 2;
      if (!reach) continue;
      if (caps === 'SQUARE') {
        const [a, b, c, e] = [corner(v, d, false), corner(v, d, true), corner(v, d, true, 1, reach * sign), corner(v, d, false, 1, reach * sign)];
        tris.push([a, b, c], [a, c, e]);
        continue;
      }
      const c = corner(v, d, false);
      const steps = Math.max(6, Math.min(48, Math.ceil(reach * 2)));
      const mid = (v.thickness[1] - v.thickness[0]) / 2;
      let from = c;
      for (let k = 1; k <= steps; k++) {
        const w = (Math.PI * k) / steps;
        const [side, along] = [mid - Math.cos(w) * reach, Math.sin(w) * reach * sign];
        const p = { x: v.p2[0] - d[1] * side + d[0] * along, y: v.p2[1] + d[0] * side + d[1] * along, v: (1 - Math.cos(w)) / 2, s: v.s + along, at: v };
        if (k > 1) tris.push([c, from, p]);
        from = p;
      }
    }
  }
  return tris;
}

const shapeOf = (stroke, run) => ({ closed: isRing(stroke, run), first: run[0] === stroke.verts[0], last: run.at(-1) === stroke.verts.at(-1) });
const isRing = (stroke, run) => run.length > 3 && run.length >= stroke.verts.length - 1 && Math.hypot(run[0].p2[0] - run.at(-1).p2[0], run[0].p2[1] - run.at(-1).p2[1]) < 1e-3;

/** Every strip of a stroke. */
export function stripsOf(stroke) { return visibleRuns(stroke).flatMap((run) => stripOf(run, stroke.caps, shapeOf(stroke, run))); }

/**
 * Paints strokes one over another. `target`: { width, height, data: RGBA floats }. A stroke covers a pixel once however often it crosses it, in
 * sixteen steps. `images` are for textures in a line style's nodes; `frame` for what moves in them.
 */
export function paintStrokes(target, strokes, { images = {}, frame = 1 } = {}) {
  const { width, height, data } = target;
  const mask = new Uint16Array(width * height);
  const look = new Float32Array(width * height * 6); // colour, alpha, along, across
  const helpers = { rgbToHsv, hsvToRgb };
  for (const stroke of strokes) {
    const touched = [];
    for (const tri of stripsOf(stroke)) fillTriangle(tri, width, height, mask, look, touched);
    if (!touched.length) continue;
    const widest = stroke.verts.reduce((m, v) => Math.max(m, v.thickness[0] + v.thickness[1]), 1e-6);
    const reach = (stroke.spacing ?? 1) * widest;
    const tips = Math.min(widest, stroke.length / 2) || 1;
    const styled = new Map();
    for (const i of touched) {
      let bits = mask[i];
      mask[i] = 0;
      let cover = 0;
      while (bits) { bits &= bits - 1; cover++; }
      const k = i * 6;
      let [r, g, b, a] = [look[k], look[k + 1], look[k + 2], look[k + 3]];
      if (stroke.nodes) {
        const [s, across] = [look[k + 4], look[k + 5]];
        const x = (i % width) + 0.5;
        const y = height - Math.floor(i / width) - 0.5;
        const tip = s < tips ? clamp01(s / tips) / 2 : s > stroke.length - tips ? 0.5 + clamp01((s - stroke.length + tips) / tips) / 2 : null;
        const out = evalLineStyle(stroke.nodes, { strokeU: s / reach, strokeV: across, strokeTip: tip ?? s / reach, strokeTipV: tip === null ? 0.5 + across / 2 : across / 2, uv: [s / reach, across], position: [x / width, y / height, 0], window: [x / width, y / height, 0], normal: [0, 0, 1], images, frame, memoOf: styled });
        if (out) {
          [r, g, b] = blendColors(out.blend, [r, g, b], out.color, out.colorFac, helpers);
          a *= lerp(1, out.alpha, out.alphaFac);
        }
      }
      a = clamp01(a) * (cover / 16);
      if (!a) continue;
      const o = i * 4;
      data[o] += (r - data[o]) * a;
      data[o + 1] += (g - data[o + 1]) * a;
      data[o + 2] += (b - data[o + 2]) * a;
      data[o + 3] += (1 - data[o + 3]) * a;
    }
  }
  return target;
}

function fillTriangle(tri, width, height, mask, look, touched) {
  const [A, B, C] = tri;
  const [ax, ay, bx, by, cx, cy] = [A.x, height - A.y, B.x, height - B.y, C.x, height - C.y];
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-9) return;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
  const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx)));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
  const y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy)));
  const inv = 1 / area;
  // Weights of the second and third corner at a place, as slopes.
  const [ux, uy] = [(cy - ay) * inv, -(cx - ax) * inv];
  const [wx, wy] = [-(by - ay) * inv, (bx - ax) * inv];
  const [a, b, c] = [A.at, B.at, C.at];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let bits = 0;
    for (let k = 0; k < 16; k++) {
      const px = x + ((k & 3) + 0.5) / 4 - ax;
      const py = y + ((k >> 2) + 0.5) / 4 - ay;
      const u = ux * px + uy * py;
      const w = wx * px + wy * py;
      if (u >= 0 && w >= 0 && u + w <= 1) bits |= 1 << k;
    }
    if (!bits) continue;
    const i = y * width + x;
    if (!mask[i]) touched.push(i);
    mask[i] |= bits;
    const [px, py] = [x + 0.5 - ax, y + 0.5 - ay];
    let u = clamp01(ux * px + uy * py);
    let w = clamp01(wx * px + wy * py);
    if (u + w > 1) { const t = u + w; u /= t; w /= t; }
    const q = 1 - u - w;
    const o = i * 6;
    for (let k = 0; k < 3; k++) look[o + k] = a.color[k] * q + b.color[k] * u + c.color[k] * w;
    look[o + 3] = a.alpha * q + b.alpha * u + c.alpha * w;
    look[o + 4] = A.s * q + B.s * u + C.s * w;
    look[o + 5] = A.v * q + B.v * u + C.v * w;
  }
}

// ───────────────────────────────────────────── SVG

const num = (x) => String(Math.round(x * 1000) / 1000);
const toSrgb = (x) => { const c = clamp01(x); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); };
const hex = (c) => `#${c.slice(0, 3).map((x) => toSrgb(x).toString(16).padStart(2, '0')).join('')}`;
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Strokes as SVG: `layers` are [{ name, strokes }], drawn in order. A stroke of one width and colour is a line, others are filled shapes. */
export function strokesToSvg(layers, width, height, { title = '' } = {}) {
  const at = (p) => `${num(p[0])} ${num(height - p[1])}`;
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`];
  if (title) out.push(`<title>${escape(title)}</title>`);
  layers.forEach(({ name, strokes }, k) => {
    out.push(`<g id="lines-${k + 1}" data-name="${escape(name ?? '')}" fill="none">`);
    for (const stroke of strokes) {
      const same = (f) => stroke.verts.every((v) => Math.abs(f(v) - f(stroke.verts[0])) < 1e-4);
      const first = stroke.verts[0];
      const plain = [0, 1, 2].every((i) => same((v) => v.color[i])) && same((v) => v.alpha);
      const even = same((v) => v.thickness[0]) && same((v) => v.thickness[1]) && Math.abs(first.thickness[0] - first.thickness[1]) < 1e-4;
      for (const run of visibleRuns(stroke)) {
        const ring = isRing(stroke, run);
        if (plain && even && (stroke.caps === 'BUTT' || ring || (run[0] === first && run.at(-1) === stroke.verts.at(-1)))) {
          if (first.alpha <= 0 || first.thickness[0] <= 0) continue;
          const pts = ring ? run.slice(0, -1) : run;
          out.push(`<path d="M${pts.map((v) => at(v.p2)).join('L')}${ring ? 'Z' : ''}" stroke="${hex(first.color)}" stroke-width="${num(first.thickness[0] * 2)}"${first.alpha < 1 ? ` stroke-opacity="${num(first.alpha)}"` : ''} stroke-linecap="${stroke.caps.toLowerCase()}" stroke-linejoin="miter"/>`);
          continue;
        }
        // Each stretch between two points as a shape of its own colour; neighbours of one colour share a path.
        let [look, d] = [null, ''];
        const flush = () => { if (d) out.push(`<path d="${d}" ${look}/>`); d = ''; };
        for (const tri of stripOf(run, stroke.caps, shapeOf(stroke, run))) {
          const mean = (f) => (f(tri[0].at) + f(tri[1].at) + f(tri[2].at)) / 3;
          const alpha = clamp01(mean((v) => v.alpha));
          if (alpha < 0.002) continue;
          const now = `fill="${hex([0, 1, 2].map((i) => mean((v) => v.color[i])))}"${alpha < 0.999 ? ` fill-opacity="${num(alpha)}"` : ''}`;
          if (now !== look) { flush(); look = now; }
          const turn = (tri[1].x - tri[0].x) * (tri[2].y - tri[0].y) - (tri[1].y - tri[0].y) * (tri[2].x - tri[0].x);
          d += `M${(turn < 0 ? [tri[0], tri[2], tri[1]] : tri).map((p) => at([p.x, p.y])).join('L')}Z`;
        }
        flush();
      }
    }
    out.push('</g>');
  });
  out.push('</svg>');
  return out.join('\n');
}
