// Reads the lines of a DXF drawing (a floor plan) so that the model can be laid out on
// top of it: LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC, ELLIPSE, SPLINE, SOLID, TEXT, MTEXT
// and blocks placed with INSERT, in metres, y down like the canvas. No DOM.
import { decodeText } from './table.js';

const UNIT = { 1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144, 14: 0.1, 15: 10, 16: 100 };
const MAX_POINTS = 400000;

function pairs(text) {
  const lines = text.split(/\r\n|\r|\n/); const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) { const code = parseInt(lines[i], 10); if (Number.isNaN(code)) throw new Error('not a DXF text file'); out.push([code, lines[i + 1].trim()]); }
  return out;
}

/** Entities between two marks: [{ type, codes: [[code, value]] , points (POLYLINE) }]. */
function entities(list, from, to) {
  const out = []; let e = null; let poly = null;
  for (let i = from; i < to; i++) {
    const [code, value] = list[i];
    if (code === 0) {
      if (value === 'VERTEX' && poly) { e = { type: value, codes: [] }; poly.vertices.push(e); continue; }
      if (value === 'SEQEND') { poly = null; e = null; continue; }
      e = { type: value, codes: [] }; out.push(e);
      poly = value === 'POLYLINE' ? Object.assign(e, { vertices: [] }) : null;
    } else e?.codes.push([code, value]);
  }
  return out;
}
const get = (e, code, def = 0) => { const c = e.codes.find((x) => x[0] === code); return c ? Number(c[1]) : def; };
const text = (e, code) => e.codes.find((x) => x[0] === code)?.[1] ?? '';

function arc(cx, cy, r, a0, a1, map = (x, y) => [x, y]) {
  const n = Math.max(4, Math.ceil((Math.abs(a1 - a0) / (Math.PI * 2)) * 48)); const out = [];
  for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; out.push(map(cx + r * Math.cos(a), cy + r * Math.sin(a))); }
  return out;
}
/** The arc of a polyline segment with a bulge (tan of a quarter of its angle). */
function bulge([x0, y0], [x1, y1], b) {
  const d = Math.hypot(x1 - x0, y1 - y0); if (!d) return [];
  const angle = 4 * Math.atan(b); const r = d / (2 * Math.sin(angle / 2));
  const h = r * Math.cos(angle / 2); const cx = (x0 + x1) / 2 - ((y1 - y0) / d) * h; const cy = (y0 + y1) / 2 + ((x1 - x0) / d) * h;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  return arc(cx, cy, Math.abs(r), a0, a0 + angle).slice(1, -1);
}
function polyline(points, closed) {
  const out = [];
  points.forEach((p, i) => { out.push([p[0], p[1]]); const next = points[i + 1] ?? (closed ? points[0] : null); if (next && p[2]) out.push(...bulge(p, next, p[2])); });
  if (closed && points.length > 1) out.push([points[0][0], points[0][1]]);
  return out;
}
/** Points of a B-spline (de Boor). */
function spline(e) {
  const nums = (code) => e.codes.filter((c) => c[0] === code).map((c) => Number(c[1]));
  const xs = nums(10); const ys = nums(20); const degree = get(e, 71, 3); const knots = nums(40);
  if (knots.length !== xs.length + degree + 1) return (xs.length ? xs.map((x, i) => [x, ys[i]]) : nums(11).map((x, i) => [x, nums(21)[i]]));
  const w = nums(41); const t0 = knots[degree]; const t1 = knots[xs.length]; const steps = Math.min(200, xs.length * 8); const out = [];
  for (let s = 0; s <= steps; s++) {
    const t = t0 + ((t1 - t0) * s) / steps; let k = degree; while (k < xs.length - 1 && t >= knots[k + 1]) k += 1;
    const d = []; for (let j = 0; j <= degree; j++) { const i = j + k - degree; const q = w[i] ?? 1; d.push([xs[i] * q, ys[i] * q, q]); }
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) { const i = j + k - degree; const den = knots[i + degree - r + 1] - knots[i]; const a = den ? (t - knots[i]) / den : 0; d[j] = d[j].map((v, q) => (1 - a) * d[j - 1][q] + a * v); }
    out.push([d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]]);
  }
  return out;
}

/**
 * { lines: [[x, y, x, y, …]], texts: [{ x, y, h, rot, text }], width, height, unit } in metres,
 * the drawing's top left at (0, 0). `metresPerUnit` overrides the unit written in the file.
 */
export function parseDxf(source, metresPerUnit = null) {
  const src = typeof source === 'string' ? source : decodeText(source);
  if (src.startsWith('AutoCAD Binary DXF')) throw new Error('binary DXF');
  const list = pairs(src); const section = {}; let unitCode = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i][0] === 0 && list[i][1] === 'SECTION') { let j = i + 1; while (j < list.length && !(list[j][0] === 0 && list[j][1] === 'ENDSEC')) j += 1; section[list[i + 1]?.[1]] = [i + 2, j]; i = j; }
  }
  if (section.HEADER) for (let i = section.HEADER[0]; i < section.HEADER[1]; i++) if (list[i][0] === 9 && list[i][1] === '$INSUNITS') unitCode = Number(list[i + 1]?.[1]) || 0;
  if (!section.ENTITIES) throw new Error('no drawing in the DXF file');
  const blocks = new Map();
  if (section.BLOCKS) { let block = null; for (const e of entities(list, ...section.BLOCKS)) { if (e.type === 'BLOCK') { block = { x: get(e, 10), y: get(e, 20), items: [] }; blocks.set(text(e, 2), block); } else if (e.type === 'ENDBLK') block = null; else block?.items.push(e); } }
  const lines = []; const texts = []; let count = 0;
  const walk = (items, m, depth) => {
    const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const push = (pts) => { if (pts.length < 2 || count > MAX_POINTS) return; const p = pts.map(([x, y]) => at(x, y)); if (p.flat().some((v) => !Number.isFinite(v))) return; count += p.length; lines.push(p); };
    for (const e of items) {
      if (get(e, 60) === 1 || get(e, 67) === 1) continue; // invisible, or on a paper sheet
      // Drawn from the other side: x is mirrored.
      const flip = get(e, 230, 1) < 0 ? -1 : 1; const f = (pts) => (flip < 0 ? pts.map(([x, y]) => [-x, y]) : pts);
      switch (e.type) {
        case 'LINE': push([[get(e, 10), get(e, 20)], [get(e, 11), get(e, 21)]]); break;
        case 'LWPOLYLINE': { const pts = []; for (const [c, v] of e.codes) { if (c === 10) pts.push([Number(v), 0, 0]); else if (pts.length && c === 20) pts.at(-1)[1] = Number(v); else if (pts.length && c === 42) pts.at(-1)[2] = Number(v); } push(f(polyline(pts, get(e, 70) & 1))); break; }
        case 'POLYLINE': if (!(get(e, 70) & 80)) push(f(polyline(e.vertices.filter((v) => !(get(v, 70) & 16)).map((v) => [get(v, 10), get(v, 20), get(v, 42)]), get(e, 70) & 1))); break;
        case 'CIRCLE': push(f(arc(get(e, 10), get(e, 20), get(e, 40), 0, Math.PI * 2))); break;
        case 'ARC': { const a0 = (get(e, 50) * Math.PI) / 180; let a1 = (get(e, 51) * Math.PI) / 180; if (a1 <= a0) a1 += Math.PI * 2; push(f(arc(get(e, 10), get(e, 20), get(e, 40), a0, a1))); break; }
        case 'ELLIPSE': { const cx = get(e, 10); const cy = get(e, 20); const ax = get(e, 11); const ay = get(e, 21); const k = get(e, 40, 1) * flip; const a0 = get(e, 41); let a1 = get(e, 42, Math.PI * 2); if (a1 <= a0) a1 += Math.PI * 2; push(arc(0, 0, 1, a0, a1, (x, y) => [cx + ax * x - ay * k * y, cy + ay * x + ax * k * y])); break; }
        case 'SPLINE': push(spline(e)); break;
        case 'SOLID': case 'TRACE': push([[10, 20], [11, 21], [13, 23], [12, 22], [10, 20]].map(([x, y]) => [get(e, x), get(e, y)])); break;
        case 'TEXT': case 'MTEXT': { const [x, y] = at(get(e, 10), get(e, 20)); const value = (e.codes.filter((c) => c[0] === 3).map((c) => c[1]).join('') + text(e, 1)).replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\{}]*;|[{}]/g, '').trim(); if (value && texts.length < 3000) texts.push({ x, y, h: get(e, 40, 2.5) * Math.hypot(m[2], m[3]), rot: get(e, 50) + (Math.atan2(m[1], m[0]) * 180) / Math.PI, text: value.slice(0, 120) }); break; }
        case 'INSERT': {
          const b = blocks.get(text(e, 2)); if (!b || depth > 8) break;
          const sx = get(e, 41, 1) * flip; const sy = get(e, 42, 1); const a = ((get(e, 50) * Math.PI) / 180) * flip; const c = Math.cos(a); const s = Math.sin(a);
          for (let i = 0; i < Math.min(200, Math.max(1, get(e, 70, 1))); i++) for (let j = 0; j < Math.min(200, Math.max(1, get(e, 71, 1))); j++) {
            const ox = get(e, 10) * flip + c * i * get(e, 44) - s * j * get(e, 45); const oy = get(e, 20) + s * i * get(e, 44) + c * j * get(e, 45);
            const k = [c * sx, s * sx, -s * sy, c * sy]; const tx = ox - k[0] * b.x - k[2] * b.y; const ty = oy - k[1] * b.x - k[3] * b.y;
            walk(b.items, [m[0] * k[0] + m[2] * k[1], m[1] * k[0] + m[3] * k[1], m[0] * k[2] + m[2] * k[3], m[1] * k[2] + m[3] * k[3], ...at(tx, ty)], depth + 1);
          }
          break;
        }
        default:
      }
    }
  };
  walk(entities(list, ...section.ENTITIES), [1, 0, 0, 1, 0, 0], 0);
  if (!lines.length) throw new Error('no lines in the DXF file');
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of lines) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  // Without a unit in the file: a plan more than 1000 units wide is drawn in millimetres.
  const size = Math.max(x1 - x0, y1 - y0); const scale = metresPerUnit ?? UNIT[unitCode] ?? (size > 1000 ? 0.001 : 1);
  const mm = (v) => Math.round(v * scale * 1000) / 1000;
  return {
    lines: lines.map((p) => p.flatMap(([x, y]) => [mm(x - x0), mm(y1 - y)])), texts: texts.map((q) => ({ ...q, x: mm(q.x - x0), y: mm(y1 - q.y), h: mm(q.h), rot: Math.round(-q.rot * 100) / 100 })),
    width: mm(x1 - x0), height: mm(y1 - y0), unit: scale, cut: count > MAX_POINTS,
  };
}
