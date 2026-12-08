// The shapes: each is an SVG path for a box of w × h (its top left at 0, 0). Shapes, frames
// (picture masks) and the Elements panel all use this one list. `radius` is the corner rounding
// the shapes with corners take.

const f = (n) => Math.round(n * 100) / 100;
const poly = (pts) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;

/** A regular polygon or a star, fitted to the box. */
function star(w, h, points, inner) {
  const pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 ? inner : 1;
    const a = (Math.PI * i) / points - Math.PI / 2;
    pts.push([w / 2 + (Math.cos(a) * r * w) / 2, h / 2 + (Math.sin(a) * r * h) / 2]);
  }
  return poly(pts);
}

function polygon(w, h, sides, turn = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < sides; i += 1) {
    const a = turn + (2 * Math.PI * i) / sides;
    pts.push([w / 2 + (Math.cos(a) * w) / 2, h / 2 + (Math.sin(a) * h) / 2]);
  }
  return poly(pts);
}

function roundRect(w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!rr) return `M0 0H${f(w)}V${f(h)}H0Z`;
  return `M${f(rr)} 0H${f(w - rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(w)} ${f(rr)}V${f(h - rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(w - rr)} ${f(h)}H${f(rr)}A${f(rr)} ${f(rr)} 0 0 1 0 ${f(h - rr)}V${f(rr)}A${f(rr)} ${f(rr)} 0 0 1 ${f(rr)} 0Z`;
}

const ellipse = (w, h) => `M0 ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(w)} ${f(h / 2)}A${f(w / 2)} ${f(h / 2)} 0 1 0 0 ${f(h / 2)}Z`;

const arrowRight = (w, h) => poly([[0, h * 0.3], [w * 0.62, h * 0.3], [w * 0.62, 0], [w, h / 2], [w * 0.62, h], [w * 0.62, h * 0.7], [0, h * 0.7]]);

/** Every shape by id: (w, h, radius) → path. */
export const SHAPES = {
  rect: (w, h, r) => roundRect(w, h, r),
  roundrect: (w, h, r) => roundRect(w, h, r || Math.min(w, h) * 0.18),
  ellipse,
  triangle: (w, h) => poly([[w / 2, 0], [w, h], [0, h]]),
  rightTriangle: (w, h) => poly([[0, 0], [w, h], [0, h]]),
  diamond: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]),
  pentagon: (w, h) => polygon(w, h, 5),
  hexagon: (w, h) => polygon(w, h, 6, 0),
  octagon: (w, h) => polygon(w, h, 8, Math.PI / 8),
  parallelogram: (w, h) => poly([[w * 0.25, 0], [w, 0], [w * 0.75, h], [0, h]]),
  trapezoid: (w, h) => poly([[w * 0.2, 0], [w * 0.8, 0], [w, h], [0, h]]),
  star: (w, h) => star(w, h, 5, 0.42),
  star4: (w, h) => star(w, h, 4, 0.35),
  star6: (w, h) => star(w, h, 6, 0.55),
  star8: (w, h) => star(w, h, 8, 0.72),
  burst: (w, h) => star(w, h, 16, 0.78),
  badge: (w, h) => star(w, h, 24, 0.9),
  arrowRight,
  arrowLeft: (w, h) => poly([[w, h * 0.3], [w * 0.38, h * 0.3], [w * 0.38, 0], [0, h / 2], [w * 0.38, h], [w * 0.38, h * 0.7], [w, h * 0.7]]),
  arrowUp: (w, h) => poly([[w * 0.3, h], [w * 0.3, h * 0.38], [0, h * 0.38], [w / 2, 0], [w, h * 0.38], [w * 0.7, h * 0.38], [w * 0.7, h]]),
  arrowDown: (w, h) => poly([[w * 0.3, 0], [w * 0.7, 0], [w * 0.7, h * 0.62], [w, h * 0.62], [w / 2, h], [0, h * 0.62], [w * 0.3, h * 0.62]]),
  arrowBoth: (w, h) => poly([[0, h / 2], [w * 0.25, 0], [w * 0.25, h * 0.3], [w * 0.75, h * 0.3], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [w * 0.75, h * 0.7], [w * 0.25, h * 0.7], [w * 0.25, h]]),
  chevron: (w, h) => poly([[0, 0], [w * 0.7, 0], [w, h / 2], [w * 0.7, h], [0, h], [w * 0.3, h / 2]]),
  cross: (w, h) => poly([[w / 3, 0], [(2 * w) / 3, 0], [(2 * w) / 3, h / 3], [w, h / 3], [w, (2 * h) / 3], [(2 * w) / 3, (2 * h) / 3], [(2 * w) / 3, h], [w / 3, h], [w / 3, (2 * h) / 3], [0, (2 * h) / 3], [0, h / 3], [w / 3, h / 3]]),
  heart: (w, h) => `M${f(w / 2)} ${f(h * 0.95)}C${f(w * 0.1)} ${f(h * 0.65)} 0 ${f(h * 0.42)} 0 ${f(h * 0.28)}C0 ${f(h * 0.08)} ${f(w * 0.16)} 0 ${f(w * 0.28)} 0C${f(w * 0.4)} 0 ${f(w * 0.47)} ${f(h * 0.08)} ${f(w / 2)} ${f(h * 0.18)}C${f(w * 0.53)} ${f(h * 0.08)} ${f(w * 0.6)} 0 ${f(w * 0.72)} 0C${f(w * 0.84)} 0 ${f(w)} ${f(h * 0.08)} ${f(w)} ${f(h * 0.28)}C${f(w)} ${f(h * 0.42)} ${f(w * 0.9)} ${f(h * 0.65)} ${f(w / 2)} ${f(h * 0.95)}Z`,
  cloud: (w, h) => `M${f(w * 0.25)} ${f(h * 0.85)}A${f(w * 0.2)} ${f(h * 0.22)} 0 0 1 ${f(w * 0.2)} ${f(h * 0.42)}A${f(w * 0.2)} ${f(h * 0.24)} 0 0 1 ${f(w * 0.5)} ${f(h * 0.25)}A${f(w * 0.22)} ${f(h * 0.25)} 0 0 1 ${f(w * 0.85)} ${f(h * 0.45)}A${f(w * 0.17)} ${f(h * 0.2)} 0 0 1 ${f(w * 0.78)} ${f(h * 0.85)}Z`,
  ring: (w, h) => `${ellipse(w, h)}M${f(w * 0.25)} ${f(h / 2)}A${f(w * 0.25)} ${f(h * 0.25)} 0 1 1 ${f(w * 0.75)} ${f(h / 2)}A${f(w * 0.25)} ${f(h * 0.25)} 0 1 1 ${f(w * 0.25)} ${f(h / 2)}Z`,
  moon: (w, h) => `M${f(w * 0.65)} 0A${f(w / 2)} ${f(h / 2)} 0 1 0 ${f(w)} ${f(h * 0.72)}A${f(w * 0.42)} ${f(h * 0.42)} 0 0 1 ${f(w * 0.65)} 0Z`,
  lightning: (w, h) => poly([[w * 0.55, 0], [w * 0.1, h * 0.55], [w * 0.45, h * 0.55], [w * 0.3, h], [w * 0.9, h * 0.4], [w * 0.55, h * 0.4], [w * 0.75, 0]]),
  speech: (w, h, r) => {
    const rr = Math.max(0, Math.min(r || Math.min(w, h) * 0.12, w / 2, h * 0.4));
    const b = h * 0.8;
    return `M${f(rr)} 0H${f(w - rr)}Q${f(w)} 0 ${f(w)} ${f(rr)}V${f(b - rr)}Q${f(w)} ${f(b)} ${f(w - rr)} ${f(b)}H${f(w * 0.42)}L${f(w * 0.22)} ${f(h)}L${f(w * 0.26)} ${f(b)}H${f(rr)}Q0 ${f(b)} 0 ${f(b - rr)}V${f(rr)}Q0 0 ${f(rr)} 0Z`;
  },
  speechRound: (w, h) => `M${f(w * 0.2)} ${f(h)}L${f(w * 0.26)} ${f(h * 0.76)}A${f(w / 2)} ${f(h * 0.4)} 0 1 1 ${f(w * 0.4)} ${f(h * 0.79)}Z`,
  thought: (w, h) => {
    const dot = (cx, cy, r) => `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
    return `${SHAPES.cloud(w, h * 0.82)}${dot(w * 0.2, h * 0.86, Math.min(w, h) * 0.05)}${dot(w * 0.1, h * 0.96, Math.min(w, h) * 0.035)}`;
  },
  wave: (w, h) => `M0 ${f(h * 0.4)}C${f(w * 0.25)} 0 ${f(w * 0.5)} ${f(h * 0.8)} ${f(w * 0.75)} ${f(h * 0.4)}S${f(w)} ${f(h * 0.1)} ${f(w)} ${f(h * 0.3)}V${f(h)}H0Z`,
  blob: (w, h) => `M${f(w * 0.5)} ${f(h * 0.02)}C${f(w * 0.78)} ${f(h * 0.0)} ${f(w * 0.98)} ${f(h * 0.2)} ${f(w * 0.97)} ${f(h * 0.48)}C${f(w * 0.96)} ${f(h * 0.78)} ${f(w * 0.72)} ${f(h * 0.99)} ${f(w * 0.45)} ${f(h * 0.97)}C${f(w * 0.17)} ${f(h * 0.95)} ${f(w * 0.01)} ${f(h * 0.74)} ${f(w * 0.03)} ${f(h * 0.46)}C${f(w * 0.05)} ${f(h * 0.2)} ${f(w * 0.24)} ${f(h * 0.04)} ${f(w * 0.5)} ${f(h * 0.02)}Z`,
  ribbon: (w, h) => poly([[0, 0], [w, 0], [w * 0.85, h / 2], [w, h], [0, h], [w * 0.15, h / 2]]),
  tag: (w, h) => poly([[0, 0], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [0, h]]),
  arch: (w, h) => `M0 ${f(h)}V${f(w / 2)}A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(w)} ${f(w / 2)}V${f(h)}Z`,
  semicircle: (w, h) => `M0 ${f(h)}A${f(w / 2)} ${f(h)} 0 0 1 ${f(w)} ${f(h)}Z`,
  quarter: (w, h) => `M0 0A${f(w)} ${f(h)} 0 0 1 ${f(w)} ${f(h)}H0Z`,
  plaque: (w, h) => {
    const c = Math.min(w, h) * 0.15;
    return `M${f(c)} 0H${f(w - c)}A${f(c)} ${f(c)} 0 0 0 ${f(w)} ${f(c)}V${f(h - c)}A${f(c)} ${f(c)} 0 0 0 ${f(w - c)} ${f(h)}H${f(c)}A${f(c)} ${f(c)} 0 0 0 0 ${f(h - c)}V${f(c)}A${f(c)} ${f(c)} 0 0 0 ${f(c)} 0Z`;
  },
  // more basic shapes
  pill: (w, h) => roundRect(w, h, Math.min(w, h) / 2),
  snipRect: (w, h) => { const c = Math.min(w, h) * 0.22; return poly([[0, 0], [w - c, 0], [w, c], [w, h], [0, h]]); },
  snip2: (w, h) => { const c = Math.min(w, h) * 0.22; return poly([[c, 0], [w, 0], [w, h - c], [w - c, h], [0, h], [0, c]]); },
  heptagon: (w, h) => polygon(w, h, 7),
  decagon: (w, h) => polygon(w, h, 10),
  dodecagon: (w, h) => polygon(w, h, 12),
  teardrop: (w, h) => `M${f(w / 2)} 0C${f(w * 0.5)} 0 ${f(w)} ${f(h * 0.45)} ${f(w)} ${f(h * 0.65)}A${f(w / 2)} ${f(h * 0.35)} 0 0 1 0 ${f(h * 0.65)}C0 ${f(h * 0.45)} ${f(w * 0.5)} 0 ${f(w / 2)} 0Z`,
  pie: (w, h) => `M${f(w / 2)} ${f(h / 2)}V0A${f(w / 2)} ${f(h / 2)} 0 1 1 0 ${f(h / 2)}Z`,
  squareFrame: (w, h) => { const t = Math.min(w, h) * 0.18; return `M0 0H${f(w)}V${f(h)}H0ZM${f(t)} ${f(t)}V${f(h - t)}H${f(w - t)}V${f(t)}Z`; },
  lShape: (w, h) => poly([[0, 0], [w * 0.4, 0], [w * 0.4, h * 0.6], [w, h * 0.6], [w, h], [0, h]]),
  cylinder: (w, h) => { const e = h * 0.12; return `M0 ${f(e)}A${f(w / 2)} ${f(e)} 0 0 1 ${f(w)} ${f(e)}V${f(h - e)}A${f(w / 2)} ${f(e)} 0 0 1 0 ${f(h - e)}ZM0 ${f(e)}A${f(w / 2)} ${f(e)} 0 0 0 ${f(w)} ${f(e)}A${f(w / 2)} ${f(e)} 0 0 0 0 ${f(e)}Z`; },
  cube: (w, h) => { const d = Math.min(w, h) * 0.25; return `${poly([[0, d], [w - d, d], [w - d, h], [0, h]])}${poly([[0, d], [d, 0], [w, 0], [w - d, d]])}${poly([[w - d, d], [w, 0], [w, h - d], [w - d, h]])}`; },
  halfFrame: (w, h) => { const t = Math.min(w, h) * 0.2; return poly([[0, 0], [w, 0], [w - t, t], [t, t], [t, h - t], [0, h]]); },
  // more stars and symbols
  star3: (w, h) => star(w, h, 3, 0.35),
  star7: (w, h) => star(w, h, 7, 0.5),
  star12: (w, h) => star(w, h, 12, 0.65),
  sun: (w, h) => { const cx = w / 2; const cy = h / 2; let d = ''; for (let i = 0; i < 8; i += 1) { const a = (Math.PI * i) / 4; const ca = Math.cos(a); const sa = Math.sin(a); const n = 0.11; d += poly([[cx + ca * w * 0.34 - sa * w * n * 0.5, cy + sa * h * 0.34 + ca * h * n * 0.5], [cx + ca * w * 0.5, cy + sa * h * 0.5], [cx + ca * w * 0.34 + sa * w * n * 0.5, cy + sa * h * 0.34 - ca * h * n * 0.5]]); } return `${d}M${f(cx - w * 0.28)} ${f(cy)}A${f(w * 0.28)} ${f(h * 0.28)} 0 1 0 ${f(cx + w * 0.28)} ${f(cy)}A${f(w * 0.28)} ${f(h * 0.28)} 0 1 0 ${f(cx - w * 0.28)} ${f(cy)}Z`; },
  flower: (w, h) => { let d = ''; for (let i = 0; i < 6; i += 1) { const a = (Math.PI * i) / 3; const cx = w / 2 + Math.cos(a) * w * 0.27; const cy = h / 2 + Math.sin(a) * h * 0.27; const rx = w * 0.22; const ry = h * 0.22; d += `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`; } return `${d}M${f(w * 0.32)} ${f(h / 2)}A${f(w * 0.18)} ${f(h * 0.18)} 0 1 0 ${f(w * 0.68)} ${f(h / 2)}A${f(w * 0.18)} ${f(h * 0.18)} 0 1 0 ${f(w * 0.32)} ${f(h / 2)}Z`; },
  gear: (w, h) => { const pts = []; const teeth = 10; for (let i = 0; i < teeth * 4; i += 1) { const r = i % 4 < 2 ? 0.5 : 0.39; const a = (Math.PI * 2 * (i - 0.5)) / (teeth * 4); pts.push([w / 2 + Math.cos(a) * w * r, h / 2 + Math.sin(a) * h * r]); } return `${poly(pts)}M${f(w * 0.35)} ${f(h / 2)}A${f(w * 0.15)} ${f(h * 0.15)} 0 1 1 ${f(w * 0.65)} ${f(h / 2)}A${f(w * 0.15)} ${f(h * 0.15)} 0 1 1 ${f(w * 0.35)} ${f(h / 2)}Z`; },
  shield: (w, h) => `M${f(w / 2)} 0L${f(w)} ${f(h * 0.14)}V${f(h * 0.45)}C${f(w)} ${f(h * 0.75)} ${f(w * 0.75)} ${f(h * 0.9)} ${f(w / 2)} ${f(h)}C${f(w * 0.25)} ${f(h * 0.9)} 0 ${f(h * 0.75)} 0 ${f(h * 0.45)}V${f(h * 0.14)}Z`,
  check: (w, h) => poly([[0, h * 0.55], [w * 0.15, h * 0.4], [w * 0.38, h * 0.62], [w * 0.85, h * 0.08], [w, h * 0.22], [w * 0.38, h * 0.92]]),
  sparkle: (w, h) => `M${f(w / 2)} 0Q${f(w * 0.56)} ${f(h * 0.44)} ${f(w)} ${f(h / 2)}Q${f(w * 0.56)} ${f(h * 0.56)} ${f(w / 2)} ${f(h)}Q${f(w * 0.44)} ${f(h * 0.56)} 0 ${f(h / 2)}Q${f(w * 0.44)} ${f(h * 0.44)} ${f(w / 2)} 0Z`,
  // more arrows
  arrowUpDown: (w, h) => poly([[w / 2, 0], [w, h * 0.25], [w * 0.7, h * 0.25], [w * 0.7, h * 0.75], [w, h * 0.75], [w / 2, h], [0, h * 0.75], [w * 0.3, h * 0.75], [w * 0.3, h * 0.25], [0, h * 0.25]]),
  arrowNotched: (w, h) => poly([[0, h * 0.3], [w * 0.62, h * 0.3], [w * 0.62, 0], [w, h / 2], [w * 0.62, h], [w * 0.62, h * 0.7], [0, h * 0.7], [w * 0.12, h / 2]]),
  arrowPentagon: (w, h) => poly([[0, 0], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [0, h]]),
  arrowQuad: (w, h) => poly([[w / 2, 0], [w * 0.68, h * 0.18], [w * 0.58, h * 0.18], [w * 0.58, h * 0.42], [w * 0.82, h * 0.42], [w * 0.82, h * 0.32], [w, h / 2], [w * 0.82, h * 0.68], [w * 0.82, h * 0.58], [w * 0.58, h * 0.58], [w * 0.58, h * 0.82], [w * 0.68, h * 0.82], [w / 2, h], [w * 0.32, h * 0.82], [w * 0.42, h * 0.82], [w * 0.42, h * 0.58], [w * 0.18, h * 0.58], [w * 0.18, h * 0.68], [0, h / 2], [w * 0.18, h * 0.32], [w * 0.18, h * 0.42], [w * 0.42, h * 0.42], [w * 0.42, h * 0.18], [w * 0.32, h * 0.18]]),
  arrowUTurn: (w, h) => `M0 ${f(h)}V${f(h * 0.45)}A${f(w * 0.4)} ${f(h * 0.45)} 0 0 1 ${f(w * 0.8)} ${f(h * 0.45)}V${f(h * 0.6)}H${f(w)}L${f(w * 0.65)} ${f(h)}L${f(w * 0.3)} ${f(h * 0.6)}H${f(w * 0.5)}V${f(h * 0.45)}A${f(w * 0.1)} ${f(h * 0.15)} 0 0 0 ${f(w * 0.3)} ${f(h * 0.45)}V${f(h)}Z`,
  arrowBent: (w, h) => poly([[0, h], [0, h * 0.4], [w * 0.65, h * 0.4], [w * 0.65, h * 0.15], [w, h * 0.55], [w * 0.65, h * 0.95], [w * 0.65, h * 0.7], [w * 0.3, h * 0.7], [w * 0.3, h]]),
  // more callouts
  calloutWedge: (w, h) => poly([[0, 0], [w, 0], [w, h * 0.75], [w * 0.6, h * 0.75], [w / 2, h], [w * 0.4, h * 0.75], [0, h * 0.75]]),
  banner: (w, h) => `M0 ${f(h * 0.12)}C${f(w * 0.25)} ${f(-h * 0.08)} ${f(w * 0.5)} ${f(h * 0.3)} ${f(w)} ${f(h * 0.08)}V${f(h * 0.85)}C${f(w * 0.5)} ${f(h * 1.08)} ${f(w * 0.25)} ${f(h * 0.7)} 0 ${f(h * 0.9)}Z`,
  // flowchart
  document: (w, h) => `M0 0H${f(w)}V${f(h * 0.82)}C${f(w * 0.75)} ${f(h * 0.68)} ${f(w * 0.5)} ${f(h * 1.08)} 0 ${f(h * 0.9)}Z`,
  multiDocument: (w, h) => `M${f(w * 0.12)} 0H${f(w)}V${f(h * 0.7)}H${f(w * 0.94)}V${f(h * 0.08)}H${f(w * 0.12)}ZM${f(w * 0.06)} ${f(h * 0.08)}H${f(w * 0.94)}V${f(h * 0.78)}H${f(w * 0.88)}V${f(h * 0.16)}H${f(w * 0.06)}ZM0 ${f(h * 0.16)}H${f(w * 0.88)}V${f(h * 0.86)}C${f(w * 0.66)} ${f(h * 0.75)} ${f(w * 0.44)} ${f(h * 1.08)} 0 ${f(h * 0.94)}Z`,
  predefined: (w, h) => `M0 0H${f(w)}V${f(h)}H0ZM${f(w * 0.12)} ${f(h * 0.02)}V${f(h * 0.98)}H${f(w * 0.88)}V${f(h * 0.02)}Z`,
  manualInput: (w, h) => poly([[0, h * 0.25], [w, 0], [w, h], [0, h]]),
  manualOperation: (w, h) => poly([[0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]]),
  delay: (w, h) => `M0 0H${f(w / 2)}A${f(w / 2)} ${f(h / 2)} 0 0 1 ${f(w / 2)} ${f(h)}H0Z`,
  offPage: (w, h) => poly([[0, 0], [w, 0], [w, h * 0.7], [w / 2, h], [0, h * 0.7]]),
  display: (w, h) => `M0 ${f(h / 2)}L${f(w * 0.2)} 0H${f(w * 0.8)}A${f(w * 0.2)} ${f(h / 2)} 0 0 1 ${f(w * 0.8)} ${f(h)}H${f(w * 0.2)}Z`,
  // math
  minus: (w, h) => poly([[0, h * 0.38], [w, h * 0.38], [w, h * 0.62], [0, h * 0.62]]),
  multiply: (w, h) => { const t = 0.16; return poly([[w * t, 0], [w / 2, h * (0.5 - t * 2)], [w * (1 - t), 0], [w, h * t], [w * (0.5 + t * 2), h / 2], [w, h * (1 - t)], [w * (1 - t), h], [w / 2, h * (0.5 + t * 2)], [w * t, h], [0, h * (1 - t)], [w * (0.5 - t * 2), h / 2], [0, h * t]]); },
  divide: (w, h) => { const r = Math.min(w, h) * 0.12; const dot = (cy) => `M${f(w / 2 - r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(w / 2 + r)} ${f(cy)}A${f(r)} ${f(r)} 0 1 0 ${f(w / 2 - r)} ${f(cy)}Z`; return `${poly([[0, h * 0.4], [w, h * 0.4], [w, h * 0.6], [0, h * 0.6]])}${dot(h * 0.16)}${dot(h * 0.84)}`; },
  equal: (w, h) => `${poly([[0, h * 0.2], [w, h * 0.2], [w, h * 0.4], [0, h * 0.4]])}${poly([[0, h * 0.6], [w, h * 0.6], [w, h * 0.8], [0, h * 0.8]])}`,
  notEqual: (w, h) => `${poly([[0, h * 0.2], [w, h * 0.2], [w, h * 0.4], [0, h * 0.4]])}${poly([[0, h * 0.6], [w, h * 0.6], [w, h * 0.8], [0, h * 0.8]])}${poly([[w * 0.62, 0], [w * 0.78, 0], [w * 0.38, h], [w * 0.22, h]])}`,
  // to fill the rows of their groups
  star10: (w, h) => star(w, h, 10, 0.6),
  star32: (w, h) => star(w, h, 32, 0.86),
  clover: (w, h) => { const leaf = (cx, cy) => `M${f(cx - w * 0.2)} ${f(cy)}A${f(w * 0.2)} ${f(h * 0.2)} 0 1 0 ${f(cx + w * 0.2)} ${f(cy)}A${f(w * 0.2)} ${f(h * 0.2)} 0 1 0 ${f(cx - w * 0.2)} ${f(cy)}Z`; return `${leaf(w / 2, h * 0.24)}${leaf(w * 0.76, h / 2)}${leaf(w / 2, h * 0.76)}${leaf(w * 0.24, h / 2)}${poly([[w * 0.38, h * 0.38], [w * 0.62, h * 0.38], [w * 0.62, h * 0.62], [w * 0.38, h * 0.62]])}`; },
  arrowStriped: (w, h) => `${poly([[0, h * 0.3], [w * 0.06, h * 0.3], [w * 0.06, h * 0.7], [0, h * 0.7]])}${poly([[w * 0.1, h * 0.3], [w * 0.16, h * 0.3], [w * 0.16, h * 0.7], [w * 0.1, h * 0.7]])}${poly([[w * 0.2, h * 0.3], [w * 0.62, h * 0.3], [w * 0.62, 0], [w, h / 2], [w * 0.62, h], [w * 0.62, h * 0.7], [w * 0.2, h * 0.7]])}`,
  arrowCircle: (w, h) => `M${f(w * 0.1)} ${f(h * 0.6)}A${f(w * 0.4)} ${f(h * 0.4)} 0 1 1 ${f(w * 0.78)} ${f(h * 0.84)}L${f(w * 0.66)} ${f(h * 0.7)}A${f(w * 0.24)} ${f(h * 0.24)} 0 1 0 ${f(w * 0.28)} ${f(h * 0.6)}H${f(w * 0.4)}L${f(w * 0.19)} ${f(h * 0.88)}L0 ${f(h * 0.6)}Z`,
  chevronLeft: (w, h) => poly([[w, 0], [w * 0.3, 0], [0, h / 2], [w * 0.3, h], [w, h], [w * 0.7, h / 2]]),
  arrowDiag: (w, h) => poly([[w * 0.42, 0], [w, 0], [w, h * 0.58], [w * 0.8, h * 0.38], [w * 0.22, h * 0.96], [w * 0.04, h * 0.78], [w * 0.62, h * 0.2]]),
  calloutRound: (w, h) => { const b = h * 0.76; const r = Math.min(w, b) * 0.3; return `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(b - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w - r)} ${f(b)}H${f(w * 0.6)}L${f(w / 2)} ${f(h)}L${f(w * 0.4)} ${f(b)}H${f(r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(b - r)}V${f(r)}A${f(r)} ${f(r)} 0 0 1 ${f(r)} 0Z`; },
  merge: (w, h) => poly([[0, 0], [w, 0], [w / 2, h]]),
  collate: (w, h) => `${poly([[0, 0], [w, 0], [w / 2, h / 2]])}${poly([[w / 2, h / 2], [w, h], [0, h]])}`,
  storedData: (w, h) => `M${f(w * 0.15)} 0H${f(w)}A${f(w * 0.15)} ${f(h / 2)} 0 0 0 ${f(w)} ${f(h)}H${f(w * 0.15)}A${f(w * 0.15)} ${f(h / 2)} 0 0 1 ${f(w * 0.15)} 0Z`,
};

/** The Elements panel's shape groups. */
export const SHAPE_GROUPS = {
  basic: ['rect', 'roundrect', 'pill', 'snipRect', 'snip2', 'ellipse', 'triangle', 'rightTriangle', 'diamond', 'pentagon', 'hexagon', 'heptagon', 'octagon', 'decagon', 'dodecagon', 'parallelogram', 'trapezoid', 'semicircle', 'quarter', 'pie', 'teardrop', 'arch', 'plaque', 'ring', 'squareFrame', 'halfFrame', 'lShape', 'cross', 'cylinder', 'cube'],
  stars: ['star', 'star3', 'star4', 'star6', 'star7', 'star8', 'star12', 'burst', 'badge', 'sparkle', 'sun', 'flower', 'gear', 'heart', 'moon', 'lightning', 'cloud', 'shield', 'check', 'blob', 'wave', 'star10', 'star32', 'clover'],
  arrows: ['arrowRight', 'arrowLeft', 'arrowUp', 'arrowDown', 'arrowBoth', 'arrowUpDown', 'arrowQuad', 'arrowNotched', 'arrowPentagon', 'arrowBent', 'arrowUTurn', 'chevron', 'ribbon', 'tag', 'arrowStriped', 'arrowCircle', 'chevronLeft', 'arrowDiag'],
  callouts: ['speech', 'speechRound', 'thought', 'calloutWedge', 'banner', 'calloutRound'],
  flowchart: ['rect', 'roundrect', 'diamond', 'parallelogram', 'document', 'multiDocument', 'predefined', 'manualInput', 'manualOperation', 'cylinder', 'delay', 'offPage', 'display', 'hexagon', 'ellipse', 'merge', 'collate', 'storedData'],
  math: ['cross', 'minus', 'multiply', 'divide', 'equal', 'notEqual'],
};

/** Shapes a frame (picture mask) can take. */
export const FRAME_SHAPES = ['rect', 'roundrect', 'pill', 'ellipse', 'triangle', 'diamond', 'hexagon', 'octagon', 'star', 'star8', 'badge', 'flower', 'heart', 'blob', 'arch', 'cloud', 'speech', 'semicircle', 'teardrop', 'shield', 'pentagon', 'star6', 'plaque', 'snip2'];

export const shapePath = (id, w, h, radius = 0) => (SHAPES[id] ?? SHAPES.rect)(Math.max(0.01, w), Math.max(0.01, h), radius || 0);

/** A small SVG of a shape for buttons and panels. */
export function shapeIcon(id, { fill = 'currentColor', size = 28 } = {}) {
  return `<svg viewBox="-1 -1 26 26" width="${size}" height="${size}" aria-hidden="true"><path d="${shapePath(id, 24, 24, id === 'roundrect' ? 5 : 0)}" fill="${fill}" fill-rule="evenodd"/></svg>`;
}
