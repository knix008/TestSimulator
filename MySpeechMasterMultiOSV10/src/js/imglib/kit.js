// Drawing kit for the image library (package cliplib). DOM-free string helpers that build
// small, self-contained SVG documents. Every picture in the library is original artwork made
// from these primitives; nothing is downloaded or copied.

/** A complete SVG document. `scale` sets the natural size (width/height attributes). */
export function svg(w, h, body, defs = '', scale = 2.4) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
}
const n = (v) => +(+v).toFixed(2);
const attrs = (o = {}) => Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => ` ${k}="${v}"`).join('');

// ── colours ──
export function hex2rgb(h) { let v = h.replace('#', ''); if (v.length === 3) v = [...v].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)); }
export function rgb2hex(r, g, b) { return `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('')}`; }
/** Mix a colour with black (amt < 0) or white (amt > 0); amt in -1..1. */
export function shade(c, amt) { const [r, g, b] = hex2rgb(c); const t = amt < 0 ? 0 : 255, k = Math.abs(amt); return rgb2hex(r + (t - r) * k, g + (t - g) * k, b + (t - b) * k); }
export function mix(a, b, k = 0.5) { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(...A.map((x, i) => x + (B[i] - x) * k)); }

/** A harmonious palette used across the library. */
export const PAL = {
  red: '#ef5350', coral: '#ff7a6b', orange: '#ff9f43', amber: '#ffc93c', yellow: '#ffe066', lime: '#a3d955', green: '#4cbf73', teal: '#26b5a6',
  cyan: '#3ec6e0', sky: '#5aa9f0', blue: '#4a7fe0', indigo: '#5b5fd6', purple: '#9b6fe0', pink: '#ff6fa8', rose: '#f45d8a', brown: '#a86b45',
  tan: '#d9a66b', cream: '#fff4dc', ink: '#3a3f55', slate: '#64748b', gray: '#a7b0c0', light: '#e9eef5', white: '#ffffff', skin: '#ffd2a8', skin2: '#e9a879', skin3: '#b97a4f', hair: '#4a3426',
};

// ── gradients ──
const stopList = (stops) => (Array.isArray(stops[0]) ? stops : stops.map((c, i) => [i / Math.max(1, stops.length - 1), c]))
  .map(([o, c, a]) => `<stop offset="${n(o)}" stop-color="${c}"${a != null ? ` stop-opacity="${a}"` : ''}/>`).join('');
/** Linear gradient: angle 90 = top → bottom. */
export function lg(id, stops, angle = 90) {
  const a = (angle * Math.PI) / 180, dx = Math.cos(a) / 2, dy = Math.sin(a) / 2;
  return `<linearGradient id="${id}" x1="${n(0.5 - dx)}" y1="${n(0.5 - dy)}" x2="${n(0.5 + dx)}" y2="${n(0.5 + dy)}">${stopList(stops)}</linearGradient>`;
}
export function rg(id, stops, cx = 0.5, cy = 0.5, r = 0.5, fx, fy) {
  return `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}"${fx != null ? ` fx="${fx}" fy="${fy}"` : ''}>${stopList(stops)}</radialGradient>`;
}

// ── primitives ──
export const C = (cx, cy, r, fill, o) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}"${attrs(o)}/>`;
export const E = (cx, cy, rx, ry, fill, o) => `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}"${attrs(o)}/>`;
export const R = (x, y, w, h, fill, rx = 0, o) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rx ? ` rx="${n(rx)}"` : ''} fill="${fill}"${attrs(o)}/>`;
export const P = (d, fill, o) => `<path d="${d}" fill="${fill}"${attrs(o)}/>`;
/** Stroked path (round caps and joins). */
export const S = (d, stroke, w = 3, o) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${attrs(o)}/>`;
export const PG = (pts, fill, o) => `<polygon points="${pts.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="${fill}"${attrs(o)}/>`;
export const L = (x1, y1, x2, y2, stroke, w = 3, o) => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"${attrs(o)}/>`;
export const G = (body, o) => `<g${attrs(o)}>${body}</g>`;
export const T = (x, y, text, size, fill, o = {}) => `<text x="${n(x)}" y="${n(y)}" font-family="${o.font || "'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',Arial,sans-serif"}" font-size="${size}" font-weight="${o.weight || 800}" fill="${fill}" text-anchor="${o.anchor || 'middle'}"${o.ls ? ` letter-spacing="${o.ls}"` : ''}${o.stroke ? ` stroke="${o.stroke}" stroke-width="${o.sw || 2}" paint-order="stroke"` : ''}${o.transform ? ` transform="${o.transform}"` : ''}>${text}</text>`;
/** Soft ground shadow under an object. */
export const shadow = (cx, cy, rx, ry = rx * 0.18, op = 0.18) => E(cx, cy, rx, ry, '#1e2433', { opacity: op });

// ── path builders (absolute commands only: M L C Q A Z) ──
export function polyD(pts, close = true) { return `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(' L')}${close ? 'Z' : ''}`; }
export function starPts(cx, cy, R1, r1, k = 5, rot = -90) {
  const out = [];
  for (let i = 0; i < k * 2; i++) { const a = ((rot + (i * 180) / k) * Math.PI) / 180, rr = i % 2 ? r1 : R1; out.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]); }
  return out;
}
export const starD = (cx, cy, R1, r1, k = 5, rot = -90) => polyD(starPts(cx, cy, R1, r1, k, rot));
/** Circle as a path; ccw = counter-clockwise (a hole with the non-zero rule). */
export function circleD(cx, cy, r, ccw = false) {
  const s = ccw ? 0 : 1;
  return `M${n(cx - r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 ${s} ${n(cx + r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 ${s} ${n(cx - r)} ${n(cy)}Z`;
}
export function rectD(x, y, w, h, ccw = false) { return ccw ? polyD([[x, y], [x, y + h], [x + w, y + h], [x + w, y]]) : polyD([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); }
export function rrectD(x, y, w, h, r, ccw = false) {
  r = Math.min(r, w / 2, h / 2);
  if (!ccw) return `M${n(x + r)} ${n(y)} L${n(x + w - r)} ${n(y)} A${n(r)} ${n(r)} 0 0 1 ${n(x + w)} ${n(y + r)} L${n(x + w)} ${n(y + h - r)} A${n(r)} ${n(r)} 0 0 1 ${n(x + w - r)} ${n(y + h)} L${n(x + r)} ${n(y + h)} A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y + h - r)} L${n(x)} ${n(y + r)} A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`;
  return `M${n(x + r)} ${n(y)} A${n(r)} ${n(r)} 0 0 0 ${n(x)} ${n(y + r)} L${n(x)} ${n(y + h - r)} A${n(r)} ${n(r)} 0 0 0 ${n(x + r)} ${n(y + h)} L${n(x + w - r)} ${n(y + h)} A${n(r)} ${n(r)} 0 0 0 ${n(x + w)} ${n(y + h - r)} L${n(x + w)} ${n(y + r)} A${n(r)} ${n(r)} 0 0 0 ${n(x + w - r)} ${n(y)}Z`;
}
/** Heart in the box (x, y, w, h). */
export function heartD(x, y, w, h = w) {
  const X = (u) => n(x + u * w), Y = (v) => n(y + v * h);
  return `M${X(0.5)} ${Y(0.95)} C${X(0.16)} ${Y(0.7)} ${X(0)} ${Y(0.47)} ${X(0)} ${Y(0.3)} C${X(0)} ${Y(0.12)} ${X(0.13)} ${Y(0)} ${X(0.28)} ${Y(0)} C${X(0.39)} ${Y(0)} ${X(0.46)} ${Y(0.06)} ${X(0.5)} ${Y(0.16)} C${X(0.54)} ${Y(0.06)} ${X(0.61)} ${Y(0)} ${X(0.72)} ${Y(0)} C${X(0.87)} ${Y(0)} ${X(1)} ${Y(0.12)} ${X(1)} ${Y(0.3)} C${X(1)} ${Y(0.47)} ${X(0.84)} ${Y(0.7)} ${X(0.5)} ${Y(0.95)}Z`;
}
/** Water drop pointing up, box (x, y, w, h). */
export function dropD(x, y, w, h) {
  const X = (u) => n(x + u * w), Y = (v) => n(y + v * h);
  return `M${X(0.5)} ${Y(0)} C${X(0.62)} ${Y(0.25)} ${X(1)} ${Y(0.48)} ${X(1)} ${Y(0.7)} A${n(w / 2)} ${n(w / 2)} 0 0 1 ${X(0)} ${Y(0.7)} C${X(0)} ${Y(0.48)} ${X(0.38)} ${Y(0.25)} ${X(0.5)} ${Y(0)}Z`;
}
/** Fluffy cloud in the box (x, y, w, h). */
export function cloudD(x, y, w, h) {
  const X = (u) => n(x + u * w), Y = (v) => n(y + v * h);
  return `M${X(0.18)} ${Y(1)} A${n(w * 0.18)} ${n(h * 0.3)} 0 0 1 ${X(0.12)} ${Y(0.48)} A${n(w * 0.2)} ${n(h * 0.34)} 0 0 1 ${X(0.42)} ${Y(0.2)} A${n(w * 0.24)} ${n(h * 0.42)} 0 0 1 ${X(0.82)} ${Y(0.42)} A${n(w * 0.18)} ${n(h * 0.3)} 0 0 1 ${X(0.84)} ${Y(1)}Z`;
}
/** Ring sector (thick arc) between radii r1 < r2, angles in degrees (0 = right, clockwise). */
export function arcBandD(cx, cy, r1, r2, a0, a1) {
  const p = (r, a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const big = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const [x0, y0] = p(r2, a0), [x1, y1] = p(r2, a1), [x2, y2] = p(r1, a1), [x3, y3] = p(r1, a0);
  return `M${n(x0)} ${n(y0)} A${n(r2)} ${n(r2)} 0 ${big} 1 ${n(x1)} ${n(y1)} L${n(x2)} ${n(y2)} A${n(r1)} ${n(r1)} 0 ${big} 0 ${n(x3)} ${n(y3)}Z`;
}
/** Pie slice. */
export function sliceD(cx, cy, r, a0, a1) {
  const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${n(cx)} ${n(cy)} L${n(x0)} ${n(y0)} A${n(r)} ${n(r)} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${n(x1)} ${n(y1)}Z`;
}
/** Gear outline with `teeth` teeth. */
export function gearD(cx, cy, r, teeth = 8, depth = 0.22) {
  const pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2, w = (Math.PI / teeth) * 0.55;
    for (const [da, rr] of [[-w * 1.25, r * (1 - depth)], [-w * 0.75, r], [w * 0.75, r], [w * 1.25, r * (1 - depth)]]) pts.push([cx + rr * Math.cos(a + da), cy + rr * Math.sin(a + da)]);
  }
  return polyD(pts);
}
/** Sun rays as triangles around (cx, cy). */
export function raysD(cx, cy, r1, r2, k = 12, half = 6, rot = 0) {
  let d = '';
  for (let i = 0; i < k; i++) {
    const a = rot + (i * 360) / k, A = (v) => (v * Math.PI) / 180;
    d += polyD([[cx + r1 * Math.cos(A(a - half)), cy + r1 * Math.sin(A(a - half))], [cx + r2 * Math.cos(A(a)), cy + r2 * Math.sin(A(a))], [cx + r1 * Math.cos(A(a + half)), cy + r1 * Math.sin(A(a + half))]]);
  }
  return d;
}
/** Scales an absolute-command path (M L H V C S Q T A Z) by k and offsets it. */
export function scalePath(d, k, dx = 0, dy = 0) {
  const toks = d.match(/[MLHVCSQTAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) || [];
  let out = '', cmd = '', idx = 0;
  for (const tk of toks) {
    if (/^[a-z]$/i.test(tk)) { cmd = tk.toUpperCase(); idx = 0; out += cmd; continue; }
    const v = +tk; let r;
    if (cmd === 'A') { const j = idx % 7; r = j === 0 || j === 1 ? v * k : j < 5 ? v : j === 5 ? v * k + dx : v * k + dy; }
    else if (cmd === 'H') r = v * k + dx;
    else if (cmd === 'V') r = v * k + dy;
    else r = idx % 2 === 0 ? v * k + dx : v * k + dy;
    out += `${out && /[\d.]$/.test(out) ? ' ' : ''}${n(r)}`;
    idx++;
  }
  return out;
}

/** Wavy line path from x0 to x1 at y. */
export function waveD(x0, x1, y, amp, period) {
  let d = `M${n(x0)} ${n(y)}`;
  for (let x = x0; x < x1 - 0.01; x += period) d += ` Q${n(x + period / 4)} ${n(y - amp)} ${n(x + period / 2)} ${n(y)} Q${n(x + (3 * period) / 4)} ${n(y + amp)} ${n(Math.min(x1, x + period))} ${n(y)}`;
  return d;
}
/** Deterministic pseudo-random numbers (same picture every time). */
export function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
