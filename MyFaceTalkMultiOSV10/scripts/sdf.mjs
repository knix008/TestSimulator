// Tiny signed-distance-field painter used by the icon generator (no dependencies).
// Shapes return the distance to their edge: negative inside, positive outside.

export const clamp01 = (t) => Math.min(1, Math.max(0, t));
export const mix = (a, b, t) => a.map((v, i) => v + ((b[i] ?? v) - v) * clamp01(t));
export const hex = (value, alpha = 255) => [parseInt(value.slice(1, 3), 16), parseInt(value.slice(3, 5), 16), parseInt(value.slice(5, 7), 16), alpha];

export const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
export const ellipse = (cx, cy, rx, ry) => (x, y) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
export const roundRect = (x0, y0, x1, y1, r) => (x, y) => {
  const hx = (x1 - x0) / 2 - r;
  const hy = (y1 - y0) / 2 - r;
  const dx = Math.abs(x - (x0 + x1) / 2) - hx;
  const dy = Math.abs(y - (y0 + y1) / 2) - hy;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
export const segment = (ax, ay, bx, by, width) => (x, y) => {
  const vx = bx - ax;
  const vy = by - ay;
  const t = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1));
  return Math.hypot(x - ax - vx * t, y - ay - vy * t) - width / 2;
};
/** Arc stroke around (cx, cy), from angle a0 to a1 (degrees, y down), with round ends. */
export const arc = (cx, cy, r, a0, a1, width) => {
  const p0 = [cx + r * Math.cos((a0 * Math.PI) / 180), cy + r * Math.sin((a0 * Math.PI) / 180)];
  const p1 = [cx + r * Math.cos((a1 * Math.PI) / 180), cy + r * Math.sin((a1 * Math.PI) / 180)];
  return (x, y) => {
    let a = (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
    while (a < a0) a += 360;
    while (a > a0 + 360) a -= 360;
    if (a <= a1) return Math.abs(Math.hypot(x - cx, y - cy) - r) - width / 2;
    return Math.min(Math.hypot(x - p0[0], y - p0[1]), Math.hypot(x - p1[0], y - p1[1])) - width / 2;
  };
};
export const polygon = (points) => {
  const area = points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    return sum + x * ny - nx * y;
  }, 0);
  const sign = area > 0 ? 1 : -1;
  const edges = points.map(([x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length];
    const length = Math.hypot(nx - x, ny - y);
    return [x, y, (sign * (ny - y)) / length, (sign * -(nx - x)) / length];
  });
  return (px, py) => Math.max(...edges.map(([x, y, ox, oy]) => (px - x) * ox + (py - y) * oy));
};
export const union = (...shapes) => (x, y) => Math.min(...shapes.map((s) => s(x, y)));
export const subtract = (shape, cut) => (x, y) => Math.max(shape(x, y), -cut(x, y));
export const intersect = (a, b) => (x, y) => Math.max(a(x, y), b(x, y));
export const grow = (shape, by) => (x, y) => shape(x, y) - by;
export const ring = (shape, width) => (x, y) => Math.abs(shape(x, y)) - width / 2;
export const move = (shape, dx, dy) => (x, y) => shape(x - dx, y - dy);
export const rotate = (shape, deg, cx, cy) => {
  const c = Math.cos((-deg * Math.PI) / 180);
  const s = Math.sin((-deg * Math.PI) / 180);
  return (x, y) => shape(cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c);
};
export const scale = (shape, k, cx, cy) => (x, y) => shape(cx + (x - cx) / k, cy + (y - cy) / k) * k;

/** Vertical gradient between two colours over [y0, y1]. */
export const vertical = (top, bottom, y0, y1) => (_x, y) => mix(top, bottom, (y - y0) / (y1 - y0));
/** Light from the top-left: a glossy ball / button look. */
export const ball = (light, dark, cx, cy, r) => (x, y) => mix(light, dark, Math.hypot(x - (cx - r * 0.35), y - (cy - r * 0.4)) / (r * 1.55));
/** Raised rim: the top edge catches light, the bottom edge falls into shade. */
export const bevel = (paint, y0, y1, width, light = 0.45, dark = 0.35) => (x, y, d) => {
  const rim = clamp01(1 + d / width) ** 1.6;
  const t = clamp01((y - y0) / (y1 - y0));
  const c = paint(x, y, d);
  return mix(mix(c, [255, 255, 255, c[3]], rim * light * (1 - t)), [0, 0, 0, c[3]], rim * dark * t);
};

export const layer = (sdf, paint, blur = 0) => ({ sdf, paint: typeof paint === "function" ? paint : () => paint, blur });

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Renders layers drawn on a `design`-unit square into a size×size RGBA buffer (4× supersampled edges). */
export function render(size, design, layers) {
  const unit = design / size;
  const acc = new Float64Array(size * size * 4);
  for (const { sdf, paint, blur } of layers) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const px = (x + 0.5) * unit;
        const py = (y + 0.5) * unit;
        const d = sdf(px, py);
        const coverage = blur ? 1 - smoothstep(-blur, blur, d) : clamp01(0.5 - d / unit);
        if (coverage <= 0) continue;
        const color = paint(px, py, Math.min(d, 0));
        const alpha = coverage * (color[3] / 255);
        const i = (y * size + x) * 4;
        for (let k = 0; k < 3; k += 1) acc[i + k] = color[k] * alpha + acc[i + k] * (1 - alpha);
        acc[i + 3] = alpha + acc[i + 3] * (1 - alpha);
      }
    }
  }
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i += 1) {
    const a = acc[i * 4 + 3];
    for (let k = 0; k < 3; k += 1) out[i * 4 + k] = a > 0 ? Math.round(Math.min(255, acc[i * 4 + k] / a)) : 0;
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return out;
}

/**
 * An SVG path (M/L/H/V/C/S/Z, absolute or relative) as a filled shape: flattened to polygons, the distance
 * is to the nearest edge and the sign comes from the even-odd rule. Lets the icons use the same outlines
 * as the app's SVG icons.
 */
export function pathShape(d, steps = 20) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+)(?:e-?\d+)?/g);
  const polys = [];
  let poly = [];
  let i = 0;
  let cmd = "";
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let lastC = null;
  const num = () => Number(tokens[i++]);
  const cubic = (x1, y1, x2, y2, x3, y3) => {
    for (let k = 1; k <= steps; k += 1) {
      const t = k / steps;
      const u = 1 - t;
      poly.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]);
    }
    lastC = [x2, y2];
    x = x3;
    y = y3;
  };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case "M":
        if (poly.length) polys.push(poly);
        x = ox + num();
        y = oy + num();
        sx = x;
        sy = y;
        poly = [[x, y]];
        cmd = rel ? "l" : "L";
        lastC = null;
        break;
      case "L":
        x = ox + num();
        y = oy + num();
        poly.push([x, y]);
        lastC = null;
        break;
      case "H":
        x = (rel ? x : 0) + num();
        poly.push([x, y]);
        lastC = null;
        break;
      case "V":
        y = (rel ? y : 0) + num();
        poly.push([x, y]);
        lastC = null;
        break;
      case "C": {
        const a = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()];
        cubic(...a);
        break;
      }
      case "S": {
        const r1 = lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
        const a = [ox + num(), oy + num(), ox + num(), oy + num()];
        cubic(r1[0], r1[1], ...a);
        break;
      }
      case "Z":
        x = sx;
        y = sy;
        if (poly.length) polys.push(poly);
        poly = [];
        lastC = null;
        break;
      default:
        throw new Error(`path command ${cmd} not supported`);
    }
  }
  if (poly.length) polys.push(poly);
  const edges = polys.flatMap((p) => p.map((a, k) => [a, p[(k + 1) % p.length]]));
  const all = polys.flat();
  const [x0, y0, x1, y1] = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))];
  return (px, py) => {
    // Far outside the outline the box distance is enough (and much faster).
    const out = Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
    if (out > 3) return out;
    let best = Infinity;
    let inside = false;
    for (const [[ax, ay], [bx, by]] of edges) {
      const vx = bx - ax;
      const vy = by - ay;
      const t = clamp01(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1));
      best = Math.min(best, Math.hypot(px - ax - vx * t, py - ay - vy * t));
      if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside ? -best : best;
  };
}
