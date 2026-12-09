// The drawing brushes. A stroke is kept as a draw element (render.js drawSvg); each brush decides how
// wide the stroke is (`widthOf`), how its line looks (`strokeLook`: one or more SVG paths) and, for the
// brushes made of shapes rather than one line (calligraphy, spray), the outline it leaves (`brushShape`).
//   pen         — an even round line; a pen with pressure makes its width follow the pressure
//   pencil      — a thin, slightly light line
//   marker      — a wide round line
//   highlighter — a wide, see-through, square-ended line
//   calligraphy — a flat nib held at 45°: thin one way, wide the other
//   watercolor  — a wide wash that darkens where strokes cross
//   crayon      — three thin rough lines side by side
//   spray       — a cloud of small dots around the path
//   neon        — a glowing line with a light core
//   dashed      — a line of dashes
//   straight    — a straight line from where the stroke starts to where it ends

export const BRUSHES = ['pen', 'pencil', 'marker', 'highlighter', 'calligraphy', 'watercolor', 'crayon', 'spray', 'neon', 'dashed', 'straight'];

/** The icon of each brush (and of the eraser beside them). */
export const BRUSH_ICONS = {
  pen: 'pencil', pencil: 'pencilBrush', marker: 'brush', highlighter: 'highlight', calligraphy: 'calligraphyBrush', watercolor: 'watercolorBrush',
  crayon: 'crayonBrush', spray: 'sprayBrush', neon: 'neonBrush', dashed: 'dashedBrush', straight: 'straightBrush', eraser: 'clear',
};

const WIDTH = { pen: 1, pencil: 0.55, marker: 1.6, highlighter: 3, calligraphy: 1.8, watercolor: 2.4, crayon: 1.3, spray: 2.6, neon: 1, dashed: 1, straight: 1 };

/** The width of a stroke drawn with `brush` at the panel's size. */
export const widthOf = (brush, size) => size * (WIDTH[brush] ?? 1);

const r2 = (v) => Math.round(v * 100) / 100;

/**
 * How a stroke of `brush`, `width` wide, looks: a list of SVG path attribute sets
 * { width, opacity, dash, cap, dx, dy, color? } drawn one over another ('light' is a light core).
 */
export function strokeLook(brush, width) {
  const w = Math.max(0.5, width);
  switch (brush) {
    case 'pencil': return [{ width: w, opacity: 0.82, cap: 'round' }];
    case 'highlighter': return [{ width: w, opacity: 0.45, cap: 'square' }];
    case 'watercolor': return [{ width: w, opacity: 0.32, cap: 'round' }];
    case 'crayon': return [-1, 0, 1].map((k) => ({ width: w * 0.42, opacity: 0.6, cap: 'round', dx: k * w * 0.3, dy: k * w * 0.18, dash: `${r2(w * 0.9)} ${r2(w * 0.25)}` }));
    case 'neon': return [{ width: w * 2.6, opacity: 0.22, cap: 'round' }, { width: w * 1.3, opacity: 0.55, cap: 'round' }, { width: w * 0.45, opacity: 0.95, cap: 'round', color: 'light' }];
    case 'dashed': return [{ width: w, opacity: 1, cap: 'round', dash: `${r2(w * 1.6)} ${r2(w * 2.4)}` }];
    case 'spray': return [{ width: Math.max(1, w * 0.15), opacity: 0.8, cap: 'round', dash: `0 ${r2(Math.max(2, w * 0.35))}` }];
    default: return [{ width: w, opacity: 1, cap: 'round' }];
  }
}

/** One of strokeLook's layers as SVG attributes (the light core of neon is near white). */
export function lookAttrs(layer, color) {
  const stroke = layer.color === 'light' ? '#ffffff' : color;
  return `stroke="${stroke}" stroke-width="${r2(layer.width)}" stroke-linecap="${layer.cap ?? 'round'}" stroke-linejoin="round"${layer.opacity < 1 ? ` opacity="${layer.opacity}"` : ''}${layer.dash ? ` stroke-dasharray="${layer.dash}"` : ''}${layer.dx || layer.dy ? ` transform="translate(${r2(layer.dx ?? 0)} ${r2(layer.dy ?? 0)})"` : ''}`;
}

// A small steady random source, so the same stroke always sprays the same dots.
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const circle = (x, y, r) => `M${r2(x - r)} ${r2(y)}a${r2(r)} ${r2(r)} 0 1 0 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 0 ${r2(-2 * r)} 0Z`;

/** Points `[x, y, pressure]` (in the element's own coordinates) → a filled outline, or null for a line brush. */
export function brushShape(brush, pts, width) {
  if (brush === 'calligraphy') {
    // A flat nib at 45°: each step of the path sweeps a quadrangle, all wound the same way.
    const v = [Math.cos(-Math.PI / 4) * width / 2, Math.sin(-Math.PI / 4) * width / 2];
    const quads = [];
    const list = pts.length > 1 ? pts : [pts[0], [pts[0][0] + 0.5, pts[0][1] + 0.5]];
    for (let i = 1; i < list.length; i += 1) {
      const [ax, ay] = list[i - 1];
      const [bx, by] = list[i];
      let q = [[ax + v[0], ay + v[1]], [bx + v[0], by + v[1]], [bx - v[0], by - v[1]], [ax - v[0], ay - v[1]]];
      const area = q.reduce((s, [x, y], k) => { const [nx, ny] = q[(k + 1) % 4]; return s + x * ny - nx * y; }, 0);
      if (area < 0) q = q.reverse();
      quads.push(`M${q.map(([x, y]) => `${r2(x)} ${r2(y)}`).join('L')}Z`);
    }
    return quads.join('');
  }
  if (brush === 'spray') {
    const rnd = random(pts.length * 7919 + Math.round(pts[0][0] * 13 + pts[0][1] * 31));
    const reach = width / 2;
    const dot = Math.max(0.5, width * 0.035);
    const per = Math.max(3, Math.min(14, Math.round(width / 3)));
    const step = Math.max(1, Math.ceil((pts.length * per) / 1600));
    const dots = [];
    for (let i = 0; i < pts.length; i += step) {
      const [x, y] = pts[i];
      for (let k = 0; k < per; k += 1) {
        const a = rnd() * Math.PI * 2;
        const d = Math.sqrt(rnd()) * reach;
        dots.push(circle(x + Math.cos(a) * d, y + Math.sin(a) * d, dot * (0.6 + rnd() * 0.8)));
      }
    }
    return dots.join('');
  }
  return null;
}

/** The points a brush keeps: a straight line keeps only its two ends. */
export const brushPoints = (brush, pts) => (brush === 'straight' && pts.length > 1 ? [pts[0], pts[pts.length - 1]] : pts);
