// Ready-made shapes for the shape tool: each draws itself as path data inside a box (x, y, w, h),
// so a drag of any size and proportion gives the shape; the same data draws its preview.
// Also the arc (pie / arc / chord) and the table grid. Pure — no DOM.

const f = (v) => (Math.round(v * 100) / 100).toString();
const P = (x, y, w, h) => (u, v) => `${f(x + u * w)} ${f(y + v * h)}`;

/** id → (x, y, w, h) → path data. */
export const SHAPES = [
  ['triangle', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.5, 0)}L${p(1, 1)}L${p(0, 1)}Z`; }],
  ['rightTriangle', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0, 0)}L${p(1, 1)}L${p(0, 1)}Z`; }],
  ['diamond', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.5, 0)}L${p(1, 0.5)}L${p(0.5, 1)}L${p(0, 0.5)}Z`; }],
  ['parallelogram', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.25, 0)}L${p(1, 0)}L${p(0.75, 1)}L${p(0, 1)}Z`; }],
  ['trapezoid', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.22, 0)}L${p(0.78, 0)}L${p(1, 1)}L${p(0, 1)}Z`; }],
  ['hexagon', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.25, 0)}L${p(0.75, 0)}L${p(1, 0.5)}L${p(0.75, 1)}L${p(0.25, 1)}L${p(0, 0.5)}Z`; }],
  ['octagon', (x, y, w, h) => { const p = P(x, y, w, h); const a = 0.2929; return `M${p(a, 0)}L${p(1 - a, 0)}L${p(1, a)}L${p(1, 1 - a)}L${p(1 - a, 1)}L${p(a, 1)}L${p(0, 1 - a)}L${p(0, a)}Z`; }],
  ['cross', (x, y, w, h) => { const p = P(x, y, w, h); const a = 0.33; const b = 0.67; return `M${p(a, 0)}L${p(b, 0)}L${p(b, a)}L${p(1, a)}L${p(1, b)}L${p(b, b)}L${p(b, 1)}L${p(a, 1)}L${p(a, b)}L${p(0, b)}L${p(0, a)}L${p(a, a)}Z`; }],
  ['arrowRight', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0, 0.3)}L${p(0.6, 0.3)}L${p(0.6, 0)}L${p(1, 0.5)}L${p(0.6, 1)}L${p(0.6, 0.7)}L${p(0, 0.7)}Z`; }],
  ['arrowDouble', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0, 0.5)}L${p(0.28, 0)}L${p(0.28, 0.3)}L${p(0.72, 0.3)}L${p(0.72, 0)}L${p(1, 0.5)}L${p(0.72, 1)}L${p(0.72, 0.7)}L${p(0.28, 0.7)}L${p(0.28, 1)}Z`; }],
  ['chevron', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0, 0)}L${p(0.7, 0)}L${p(1, 0.5)}L${p(0.7, 1)}L${p(0, 1)}L${p(0.3, 0.5)}Z`; }],
  ['heart', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.5, 1)}C${p(0.1, 0.72)} ${p(0, 0.5)} ${p(0, 0.3)}C${p(0, 0.08)} ${p(0.2, 0)} ${p(0.3, 0)}C${p(0.42, 0)} ${p(0.5, 0.1)} ${p(0.5, 0.2)}C${p(0.5, 0.1)} ${p(0.58, 0)} ${p(0.7, 0)}C${p(0.8, 0)} ${p(1, 0.08)} ${p(1, 0.3)}C${p(1, 0.5)} ${p(0.9, 0.72)} ${p(0.5, 1)}Z`; }],
  ['cloud', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.25, 0.95)}C${p(0.08, 0.95)} ${p(0, 0.8)} ${p(0.03, 0.66)}C${p(0.06, 0.52)} ${p(0.16, 0.46)} ${p(0.24, 0.48)}C${p(0.22, 0.28)} ${p(0.36, 0.12)} ${p(0.52, 0.14)}C${p(0.64, 0.15)} ${p(0.72, 0.24)} ${p(0.74, 0.34)}C${p(0.86, 0.3)} ${p(0.98, 0.4)} ${p(0.98, 0.56)}C${p(1, 0.66)} ${p(0.98, 0.95)} ${p(0.76, 0.95)}Z`; }],
  ['callout', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.08, 0)}L${p(0.92, 0)}Q${p(1, 0)} ${p(1, 0.1)}L${p(1, 0.66)}Q${p(1, 0.76)} ${p(0.92, 0.76)}L${p(0.42, 0.76)}L${p(0.2, 1)}L${p(0.24, 0.76)}L${p(0.08, 0.76)}Q${p(0, 0.76)} ${p(0, 0.66)}L${p(0, 0.1)}Q${p(0, 0)} ${p(0.08, 0)}Z`; }],
  ['ring', (x, y, w, h) => { const cx = x + w / 2; const cy = y + h / 2; const rx = w / 2; const ry = h / 2; const ix = rx * 0.55; const iy = ry * 0.55; return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}ZM${f(cx - ix)} ${f(cy)}A${f(ix)} ${f(iy)} 0 1 1 ${f(cx + ix)} ${f(cy)}A${f(ix)} ${f(iy)} 0 1 1 ${f(cx - ix)} ${f(cy)}Z`; }],
  ['crescent', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.85, 0.04)}C${p(0.25, 0)} ${p(0, 0.55)} ${p(0.3, 0.86)}C${p(0.5, 1)} ${p(0.85, 1)} ${p(1, 0.84)}C${p(0.6, 0.9)} ${p(0.3, 0.68)} ${p(0.32, 0.4)}C${p(0.34, 0.16)} ${p(0.6, 0.04)} ${p(0.85, 0.04)}Z`; }],
  ['lightning', (x, y, w, h) => { const p = P(x, y, w, h); return `M${p(0.55, 0)}L${p(0.12, 0.56)}L${p(0.45, 0.56)}L${p(0.32, 1)}L${p(0.88, 0.38)}L${p(0.54, 0.38)}L${p(0.72, 0)}Z`; }],
  ['cylinder', (x, y, w, h) => { const ry = Math.min(h * 0.12, w * 0.3); const rx = w / 2; return `M${f(x)} ${f(y + ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + w)} ${f(y + ry)}L${f(x + w)} ${f(y + h - ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x)} ${f(y + h - ry)}ZM${f(x)} ${f(y + ry)}A${f(rx)} ${f(ry)} 0 0 0 ${f(x + w)} ${f(y + ry)}`; }],
];
export const SHAPE_IDS = SHAPES.map(([id]) => id);
export const shapePath = (id, x, y, w, h) => (SHAPES.find(([key]) => key === id) ?? SHAPES[0])[1](x, y, w, h);

/** A small picture of a shape (menus, the tool bar). */
export const shapePreview = (id) => `<svg class="icon shape-preview" viewBox="0 0 24 24" aria-hidden="true"><path d="${shapePath(id, 3, 4, 18, 16)}" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;

/**
 * An ellipse's arc in a box: kind 'pie' (a slice), 'chord' (cut by a straight line) or 'arc' (the
 * curve only). Angles in degrees, clockwise from 3 o'clock.
 */
export function arcPath(x, y, w, h, start, end, kind = 'pie') {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  let sweep = ((end - start) % 360 + 360) % 360;
  if (sweep === 0) sweep = 360;
  const at = (deg) => ({ x: cx + rx * Math.cos((deg * Math.PI) / 180), y: cy + ry * Math.sin((deg * Math.PI) / 180) });
  if (sweep >= 359.999) {
    // A whole turn: two half arcs (one arc command cannot draw a full ellipse).
    const a = at(start);
    const b = at(start + 180);
    const ring = `M${f(a.x)} ${f(a.y)}A${f(rx)} ${f(ry)} 0 1 1 ${f(b.x)} ${f(b.y)}A${f(rx)} ${f(ry)} 0 1 1 ${f(a.x)} ${f(a.y)}`;
    return kind === 'arc' ? ring : `${ring}Z`;
  }
  const a = at(start);
  const b = at(start + sweep);
  const curve = `A${f(rx)} ${f(ry)} 0 ${sweep > 180 ? 1 : 0} 1 ${f(b.x)} ${f(b.y)}`;
  if (kind === 'arc') return `M${f(a.x)} ${f(a.y)}${curve}`;
  if (kind === 'chord') return `M${f(a.x)} ${f(a.y)}${curve}Z`;
  return `M${f(cx)} ${f(cy)}L${f(a.x)} ${f(a.y)}${curve}Z`;
}

/** A table: the outer frame and the inner lines of rows × columns in a box. */
export function tableParts(x, y, w, h, rows, cols) {
  const lines = [];
  for (let i = 1; i < rows; i += 1) lines.push(`M${f(x)} ${f(y + (h * i) / rows)}H${f(x + w)}`);
  for (let j = 1; j < cols; j += 1) lines.push(`M${f(x + (w * j) / cols)} ${f(y)}V${f(y + h)}`);
  return { frame: { x: f(x), y: f(y), width: f(w), height: f(h) }, lines: lines.join('') };
}

/**
 * Where a connector meets a box: the point on the box's edge on the way from its centre towards
 * `toward` (so arrows touch the shapes, not their centres).
 */
export function edgePoint(box, toward) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? (box.width / 2) / Math.abs(dx) : Infinity;
  const sy = dy ? (box.height / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

/** A connector's path between two points: 'straight', 'elbow' (right angles) or 'curve'. */
export function connectorPath(a, b, style = 'straight') {
  if (style === 'elbow') {
    const mx = (a.x + b.x) / 2;
    return `M${f(a.x)} ${f(a.y)}H${f(mx)}V${f(b.y)}H${f(b.x)}`;
  }
  if (style === 'curve') {
    const mx = (a.x + b.x) / 2;
    return `M${f(a.x)} ${f(a.y)}C${f(mx)} ${f(a.y)} ${f(mx)} ${f(b.y)} ${f(b.x)} ${f(b.y)}`;
  }
  return `M${f(a.x)} ${f(a.y)}L${f(b.x)} ${f(b.y)}`;
}
