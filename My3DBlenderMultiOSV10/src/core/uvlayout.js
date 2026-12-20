// The UV layout as a picture to draw over: the faces as polygons, written as SVG, EPS or PNG.
import { encodePNG } from './paint.js';
import { earsOf } from './uvsel.js';

/** One polygon a face, over the tile at (tx, ty) as 0…1. */
const shifted = (polygons, [tx, ty]) => polygons.map((ring) => ring.map(([u, v]) => [u - tx, v - ty]));
const touches = (ring) => { const u = ring.map((p) => p[0]); const v = ring.map((p) => p[1]); return Math.max(...u) > 1e-6 && Math.min(...u) < 1 - 1e-6 && Math.max(...v) > 1e-6 && Math.min(...v) < 1 - 1e-6; };
const short = (x) => Number(x.toFixed(3)).toString();

function svg(polygons, w, h, opacity) {
  const rows = polygons.map((ring) => `<polygon points="${ring.map(([u, v]) => `${short(u * w)},${short((1 - v) * h)}`).join(' ')}" />`);
  return `<?xml version="1.0" standalone="no"?>\n<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg" version="1.1">\n<g fill="rgb(204,204,204)" fill-opacity="${short(opacity)}" stroke="black" stroke-width="1" stroke-linejoin="round">\n${rows.join('\n')}\n</g>\n</svg>\n`;
}
function eps(polygons, w, h, opacity) {
  // PostScript has no see-through fills: a lighter grey stands for them.
  const grey = short(1 - 0.2 * opacity);
  const path = (ring) => ring.map(([u, v], i) => `${short(u * w)} ${short(v * h)} ${i ? 'lineto' : 'moveto'}`).join('\n');
  const fills = opacity > 0 ? polygons.map((ring) => `newpath\n${path(ring)}\nclosepath\n${grey} setgray fill`) : [];
  const lines = polygons.map((ring) => `newpath\n${path(ring)}\nclosepath\n0 setgray stroke`);
  return `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 ${w} ${h}\n%%Pages: 1\n%%EndComments\n%%Page: 1 1\n1 setlinewidth 1 setlinejoin\n0 0 ${w} ${h} rectclip\n${[...fills, ...lines].join('\n')}\nshowpage\n%%EOF\n`;
}
/** Drawn with soft lines, see-through where nothing is. */
function png(polygons, w, h, opacity) {
  const rgba = new Float32Array(w * h * 4);
  const over = (x, y, grey, a) => { if (a <= 0) return; const at = (y * w + x) * 4; const was = rgba[at + 3]; const all = a + was * (1 - a); for (let k = 0; k < 3; k++) rgba[at + k] = (grey * a + rgba[at + k] * was * (1 - a)) / all; rgba[at + 3] = all; };
  const at = (p) => [p[0] * w, (1 - p[1]) * h];
  if (opacity > 0) for (const ring of polygons) {
    const p = ring.map(at);
    const done = new Set();
    for (const t of earsOf(ring)) {
      const [a, b, c] = t.map((i) => p[i]);
      const [x0, x1] = [Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])))];
      const [y0, y1] = [Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])))];
      const side = (q, r, x, y) => (r[0] - q[0]) * (y - q[1]) - (r[1] - q[1]) * (x - q[0]);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const s = [side(a, b, x + 0.5, y + 0.5), side(b, c, x + 0.5, y + 0.5), side(c, a, x + 0.5, y + 0.5)];
        if (!(s.every((v) => v >= 0) || s.every((v) => v <= 0)) || done.has(y * w + x)) continue;
        done.add(y * w + x);
        over(x, y, 0.8, opacity);
      }
    }
  }
  const line = new Float32Array(w * h);
  for (const ring of polygons) ring.forEach((q, i) => {
    const [a, b] = [at(q), at(ring[(i + 1) % ring.length])];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const steep = Math.abs(dy) > Math.abs(dx);
    const [from, to] = steep ? [Math.min(a[1], b[1]), Math.max(a[1], b[1])] : [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    const size = dx * dx + dy * dy || 1;
    for (let s = Math.max(0, Math.floor(from - 1)); s <= Math.min((steep ? h : w) - 1, Math.ceil(to + 1)); s++) {
      const mid = steep ? a[0] + (dx * (s + 0.5 - a[1])) / (dy || 1) : a[1] + (dy * (s + 0.5 - a[0])) / (dx || 1);
      for (let c = Math.floor(mid) - 2; c <= Math.floor(mid) + 2; c++) {
        const [x, y] = steep ? [c, s] : [s, c];
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const t = Math.max(0, Math.min(1, ((x + 0.5 - a[0]) * dx + (y + 0.5 - a[1]) * dy) / size));
        const d = Math.hypot(a[0] + dx * t - x - 0.5, a[1] + dy * t - y - 0.5);
        line[y * w + x] = Math.max(line[y * w + x], Math.max(0, Math.min(1, 1 - d + 0.15)));
      }
    }
  });
  line.forEach((a, i) => over(i % w, Math.floor(i / w), 0, a));
  return encodePNG({ width: w, height: h, rgba: Uint8ClampedArray.from(rgba, (x) => Math.round(x * 255)) });
}

/**
 * The layout as files: [{ name, type, data }], data a string or bytes. `polygons`: a ring of UVs for each face. `tiles`: NONE (the first square),
 * UDIM (one file a used tile, name.1001.ext) or UV (name.u1_v1.ext).
 */
export function layoutFiles(polygons, { name = 'uv', mode = 'PNG', size = [1024, 1024], opacity = 0.25, tiles = 'NONE' } = {}) {
  const [w, h] = size.map((x) => Math.max(8, Math.min(32768, Math.round(x))));
  const spots = [];
  if (tiles === 'NONE') spots.push([0, 0]);
  else {
    const all = polygons.flat();
    const top = [0, 1].map((k) => Math.max(0, Math.ceil(Math.max(0, ...all.map((p) => p[k])) - 1e-6)));
    for (let v = 0; v < Math.min(100, top[1]); v++) for (let u = 0; u < Math.min(10, top[0]); u++) if (shifted(polygons, [u, v]).some(touches)) spots.push([u, v]);
  }
  const ext = mode.toLowerCase();
  const stem = name.replace(/\.(svg|eps|png)$/i, '');
  const type = { SVG: 'image/svg+xml', EPS: 'application/postscript', PNG: 'image/png' }[mode];
  return spots.map(([u, v]) => ({
    name: `${stem}${tiles === 'UDIM' ? `.${1001 + u + v * 10}` : tiles === 'UV' ? `.u${u + 1}_v${v + 1}` : ''}.${ext}`,
    type,
    data: (mode === 'SVG' ? svg : mode === 'EPS' ? eps : png)(shifted(polygons, [u, v]), w, h, opacity),
  }));
}
