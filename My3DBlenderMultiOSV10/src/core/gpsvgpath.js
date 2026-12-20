// The elements of an SVG file that draw something, as straight pieces.
import { parsePath } from './svg.js';

const number = (v, def = 0) => { const x = Number.parseFloat(v); return Number.isFinite(x) ? x : def; };
const pairs = (text) => { const n = String(text ?? '').trim().split(/[\s,]+/).map(Number); return Array.from({ length: n.length >> 1 }, (_, i) => [n[i * 2], n[i * 2 + 1]]); };
const round = (cx, cy, rx, ry, steps) => Array.from({ length: steps }, (_, i) => { const a = (i / steps) * Math.PI * 2; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });

/** [{ points, closed }] of one element, or null for one that draws nothing. `resolution` pieces make one bend, a quarter of a circle. */
export function drawnLengths(node, resolution = 10) {
  const a = node.attrs;
  switch (node.tag) {
    case 'circle': return [{ points: round(number(a.cx), number(a.cy), number(a.r), number(a.r), resolution * 4), closed: true }];
    case 'ellipse': return [{ points: round(number(a.cx), number(a.cy), number(a.rx), number(a.ry), resolution * 4), closed: true }];
    case 'line': return [{ points: [[number(a.x1), number(a.y1)], [number(a.x2), number(a.y2)]], closed: false }];
    case 'polyline': return [{ points: pairs(a.points), closed: false }];
    case 'polygon': return [{ points: pairs(a.points), closed: true }];
    case 'rect': {
      const [x, y, w, h] = [number(a.x), number(a.y), number(a.width), number(a.height)];
      const rx = Math.min(w / 2, number(a.rx, number(a.ry)));
      const ry = Math.min(h / 2, number(a.ry, number(a.rx)));
      if (!rx || !ry) return [{ points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], closed: true }];
      const corner = (cx, cy, from) => Array.from({ length: resolution + 1 }, (_, i) => { const t = from + (i / resolution) * Math.PI / 2; return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]; });
      return [{ points: [...corner(x + w - rx, y + ry, -Math.PI / 2), ...corner(x + w - rx, y + h - ry, 0), ...corner(x + rx, y + h - ry, Math.PI / 2), ...corner(x + rx, y + ry, Math.PI)], closed: true }];
    }
    case 'path': {
      return parsePath(a.d, false).filter((s) => s.points.length).map((s) => {
        const n = s.points.length;
        const out = [[s.points[0].x, s.points[0].y]];
        for (let i = 0; i < (s.closed ? n : n - 1); i++) {
          const [p, q] = [s.points[i], s.points[(i + 1) % n]];
          const [h1, h2] = [p.hrType === 'VECTOR' ? null : p.hr, q.hlType === 'VECTOR' ? null : q.hl];
          if (!h1 && !h2) { out.push([q.x, q.y]); continue; }
          const [b, c] = [h1 ?? [p.x, p.y], h2 ?? [q.x, q.y]];
          for (let k = 1; k <= resolution; k++) { const t = k / resolution; const u = 1 - t; const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; out.push([0, 1].map((d) => w[0] * [p.x, p.y][d] + w[1] * b[d] + w[2] * c[d] + w[3] * [q.x, q.y][d])); }
        }
        if (s.closed && out.length > 1) out.pop();
        return { points: out, closed: s.closed };
      });
    }
    default: return null;
  }
}
