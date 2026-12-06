// Technical drawing geometry (no DOM, no kernel): SVG path data → polylines (arcs and curves flattened), the
// transform of a view's projection plane onto the page, circles through points, clipping to a circle, and the
// paper sizes. Coordinates: a view's projection plane is (u, v) in model millimetres with v up; the page is in
// millimetres with the origin at the top-left corner and y down (as SVG); objects store page positions X / Y
// from the bottom-left corner with Y up (pageY = height − Y).

export const PAPERS = {
  A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841], Letter: [279.4, 215.9],
};
export const PAPER_NAMES = Object.keys(PAPERS);
export const STANDARD_SCALES = [20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200];

/** Page size [width, height] in mm for a paper name and an orientation ('Landscape' | 'Portrait'). */
export function pageSize(paper, orientation = 'Landscape') {
  const [a, b] = PAPERS[paper] ?? PAPERS.A4;
  return orientation === 'Portrait' ? [Math.min(a, b), Math.max(a, b)] : [Math.max(a, b), Math.min(a, b)];
}

export const scaleText = (s) => {
  const r = (v) => Math.round(v * 100) / 100;
  if (!(s > 0)) return '1:1';
  return s >= 1 ? `${r(s)}:1` : `1:${r(1 / s)}`;
};

// ───────────────────────── vectors

export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
export const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add2 = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
export const len2 = (a) => Math.hypot(a[0], a[1]);
export const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const unit2 = (a) => { const l = Math.hypot(a[0], a[1]); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0]; };
export const perp2 = (a) => [-a[1], a[0]];

/** (u, v) of a 3D point in a view basis { x, y }. */
export const toUV = (p, basis) => [dot3(p, basis.x), dot3(p, basis.y)];

// ───────────────────────── SVG paths

/** SVG path data (absolute M L H V C Q A Z; relative ones too) → polylines [[x, y], …] (curves flattened). */
export function pathToPolylines(d, { segments = 24 } = {}) {
  const tokens = String(d ?? '').match(/[MLHVCSQTAZmlhvcsqtaz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out = [];
  let cur = null; let x = 0; let y = 0; let sx = 0; let sy = 0; let cmd = null; let i = 0;
  const num = () => Number(tokens[i++]);
  const isCmd = (t) => /^[A-Za-z]$/.test(t);
  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase() && cmd !== 'z';
    const ox = rel ? x : 0; const oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M': x = ox + num(); y = oy + num(); sx = x; sy = y; cur = [[x, y]]; out.push(cur); cmd = rel ? 'l' : 'L'; break;
      case 'L': x = ox + num(); y = oy + num(); cur?.push([x, y]); break;
      case 'H': x = (rel ? x : 0) + num(); cur?.push([x, y]); break;
      case 'V': y = (rel ? y : 0) + num(); cur?.push([x, y]); break;
      case 'C': case 'S': {
        const four = cmd.toUpperCase() === 'C';
        const x1 = four ? ox + num() : x; const y1 = four ? oy + num() : y;
        const x2 = ox + num(); const y2 = oy + num(); const x3 = ox + num(); const y3 = oy + num();
        for (let k = 1; k <= 12; k++) { const t = k / 12; const u = 1 - t; cur?.push([u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3]); }
        x = x3; y = y3; break;
      }
      case 'Q': case 'T': {
        const two = cmd.toUpperCase() === 'Q';
        const x1 = two ? ox + num() : x; const y1 = two ? oy + num() : y;
        const x2 = ox + num(); const y2 = oy + num();
        for (let k = 1; k <= 8; k++) { const t = k / 8; const u = 1 - t; cur?.push([u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2]); }
        x = x2; y = y2; break;
      }
      case 'A': {
        const rx = num(); const ry = num(); const phi = num(); const large = num(); const sweep = num(); const ex = ox + num(); const ey = oy + num();
        for (const p of arcPoints([x, y], rx, ry, phi, large, sweep, [ex, ey], segments)) cur?.push(p);
        x = ex; y = ey; break;
      }
      case 'Z': cur?.push([sx, sy]); x = sx; y = sy; cmd = null; break;
      default: i++;
    }
  }
  return out.filter((p) => p.length > 1);
}

/** Points along an SVG elliptical arc (endpoint form), the start excluded and the end included. */
export function arcPoints([x1, y1], rx, ry, phiDeg, large, sweep, [x2, y2], segments = 24) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-12 || ry < 1e-12 || (Math.abs(x1 - x2) < 1e-12 && Math.abs(y1 - y2) < 1e-12)) return [[x2, y2]];
  const phi = (phiDeg * Math.PI) / 180; const c = Math.cos(phi); const s = Math.sin(phi);
  const dx = (x1 - x2) / 2; const dy = (y1 - y2) / 2;
  const x1p = c * dx + s * dy; const y1p = -s * dx + c * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const k = Math.sqrt(lam); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let f = Math.sqrt(Math.max(0, num / den));
  if (Boolean(Number(large)) === Boolean(Number(sweep))) f = -f;
  const cxp = (f * rx * y1p) / ry; const cyp = (-f * ry * x1p) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2; const cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!Number(sweep) && dt > 0) dt -= 2 * Math.PI; else if (Number(sweep) && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(4, Math.ceil((Math.abs(dt) / (2 * Math.PI)) * segments * 2));
  const out = [];
  for (let k = 1; k <= n; k++) {
    const t = t1 + (dt * k) / n;
    out.push([cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c]);
  }
  out[out.length - 1] = [x2, y2];
  return out;
}

/** Projection paths (SVG path data, y down) → polylines in the projection plane (v up). */
export const pathsToUV = (paths) => (paths ?? []).flatMap((d) => pathToPolylines(d)).map((pl) => pl.map(([x, y]) => [x, -y]));

/** The bounding box of polylines (null when empty). */
export function boxOf(polylines) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const pl of polylines) for (const [x, y] of pl) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

// ───────────────────────── view transform

/**
 * The map from a view's projection plane to the page: { toPage([u, v]) → [px, py] (y down), toUV([px, py]),
 * scale, rotation }. `anchor` is the view's page position (y down), `center` the (u, v) that sits there.
 */
export function viewTransform({ anchor, center = [0, 0], scale = 1, rotation = 0 }) {
  const th = (rotation * Math.PI) / 180; const c = Math.cos(th); const s = Math.sin(th);
  const k = scale > 0 ? scale : 1;
  return {
    anchor, center, scale: k, rotation,
    toPage: ([u, v]) => { const du = u - center[0]; const dv = v - center[1]; return [anchor[0] + k * (c * du - s * dv), anchor[1] - k * (s * du + c * dv)]; },
    toUV: ([px, py]) => { const a = (px - anchor[0]) / k; const b = -(py - anchor[1]) / k; return [center[0] + c * a + s * b, center[1] - s * a + c * b]; },
    /** A direction in the plane → a page direction (y down, not normalised). */
    dirToPage: ([du, dv]) => [k * (c * du - s * dv), -k * (s * du + c * dv)],
  };
}

// ───────────────────────── circles

/** The circle through three points { c, r } (null when they are in a line). */
export function circleThrough(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] * a[0] + a[1] * a[1]; const b2 = b[0] * b[0] + b[1] * b[1]; const c2 = c[0] * c[0] + c[1] * c[1];
  const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { c: [ux, uy], r: Math.hypot(a[0] - ux, a[1] - uy) };
}

/** A polyline that is (nearly) an arc of a circle: { c, r } or null. */
export function polylineCircle(pl, tol = 1e-3) {
  if (!pl || pl.length < 3) return null;
  const n = pl.length;
  const fit = circleThrough(pl[0], pl[Math.floor(n / 3)], pl[Math.floor((2 * n) / 3)] ?? pl[n - 1]) ?? circleThrough(pl[0], pl[Math.floor(n / 2)], pl[n - 1]);
  if (!fit || !(fit.r > 0)) return null;
  for (const p of pl) if (Math.abs(dist2(p, fit.c) - fit.r) > Math.max(tol, fit.r * 0.02)) return null;
  return fit;
}

/** Pieces of a polyline inside a circle (each a polyline). */
export function clipPolylineCircle(pl, c, r) {
  const inside = (p) => dist2(p, c) <= r;
  const out = []; let cur = null;
  for (let i = 0; i < pl.length - 1; i++) {
    const a = pl[i]; const b = pl[i + 1];
    const seg = clipSegmentCircle(a, b, c, r);
    if (!seg) { cur = null; continue; }
    if (cur && dist2(cur[cur.length - 1], seg[0]) < 1e-9) cur.push(seg[1]);
    else { cur = [seg[0], seg[1]]; out.push(cur); }
    if (!inside(b)) cur = null;
  }
  return out;
}

/** The part of segment a–b inside a circle, or null. */
export function clipSegmentCircle(a, b, c, r) {
  const d = sub2(b, a); const f = sub2(a, c);
  const A = d[0] * d[0] + d[1] * d[1]; const B = 2 * (f[0] * d[0] + f[1] * d[1]); const C = f[0] * f[0] + f[1] * f[1] - r * r;
  if (A < 1e-18) return C <= 0 ? [a, b] : null;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t0 = Math.max(0, (-B - sq) / (2 * A)); const t1 = Math.min(1, (-B + sq) / (2 * A));
  if (t1 <= t0) return null;
  return [add2(a, d, t0), add2(a, d, t1)];
}

// ───────────────────────── hit testing

/** Distance from a point to a segment. */
export function segmentDistance(p, a, b) {
  const d = sub2(b, a); const L = d[0] * d[0] + d[1] * d[1];
  const t = L > 1e-18 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L)) : 0;
  return dist2(p, add2(a, d, t));
}

export function polylineDistance(p, pl) {
  let best = Infinity;
  for (let i = 0; i < pl.length - 1; i++) best = Math.min(best, segmentDistance(p, pl[i], pl[i + 1]));
  if (pl.length === 1) best = dist2(p, pl[0]);
  return best;
}

/** Intersection of two infinite lines a1–a2 and b1–b2 (null when parallel). */
export function lineIntersection(a1, a2, b1, b2) {
  const d1 = sub2(a2, a1); const d2 = sub2(b2, b1);
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den;
  return add2(a1, d1, t);
}

/** The angle in degrees between two lines (0 … 180), measured between their directions a1→a2 and b1→b2. */
export function lineAngle(a1, a2, b1, b2) {
  const u = unit2(sub2(a2, a1)); const w = unit2(sub2(b2, b1));
  return (Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1]))) * 180) / Math.PI;
}

/** Number text with up to `decimals` decimals, trailing zeros dropped. */
export function formatValue(v, decimals = 2) {
  if (!Number.isFinite(v)) return '?';
  const d = Math.max(0, Math.min(6, Math.round(decimals)));
  let s = v.toFixed(d);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}
