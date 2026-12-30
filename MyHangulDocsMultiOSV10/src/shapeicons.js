// Pictures of the shapes, for menus and the insert panel: drawn from their outlines (24 × 24).
const ring = (n, inner, from = -90) => Array.from({ length: inner < 1 ? n * 2 : n }, (_, i, a = (from + (360 * i) / (inner < 1 ? n * 2 : n)) * Math.PI / 180, r = inner < 1 && i % 2 ? inner : 1) => [0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)]);
const POINTS = {
  triangle: [[0.5, 0], [1, 1], [0, 1]], righttriangle: [[0, 0], [1, 1], [0, 1]], diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], parallelogram: [[0.25, 0.1], [1, 0.1], [0.75, 0.9], [0, 0.9]], trapezoid: [[0.2, 0.1], [0.8, 0.1], [1, 0.9], [0, 0.9]],
  pentagon: ring(5, 1), hexagon: [[0.25, 0.05], [0.75, 0.05], [1, 0.5], [0.75, 0.95], [0.25, 0.95], [0, 0.5]], octagon: [[0.3, 0], [0.7, 0], [1, 0.3], [1, 0.7], [0.7, 1], [0.3, 1], [0, 0.7], [0, 0.3]], star4: ring(4, 0.38), star5: ring(5, 0.4), star8: ring(8, 0.6), burst: ring(12, 0.72),
  cross: [[0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67], [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33]], homeplate: [[0, 0.15], [0.65, 0.15], [1, 0.5], [0.65, 0.85], [0, 0.85]], chevron: [[0, 0.15], [0.65, 0.15], [1, 0.5], [0.65, 0.85], [0, 0.85], [0.35, 0.5]],
  arrow_updown: [[0.5, 0], [0.1, 0.28], [0.3, 0.28], [0.3, 0.72], [0.1, 0.72], [0.5, 1], [0.9, 0.72], [0.7, 0.72], [0.7, 0.28], [0.9, 0.28]], arrow_right: [[0, 0.25], [0.6, 0.25], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.75], [0, 0.75]], arrow_left: [[1, 0.25], [0.4, 0.25], [0.4, 0], [0, 0.5], [0.4, 1], [0.4, 0.75], [1, 0.75]], arrow_up: [[0.25, 1], [0.25, 0.4], [0, 0.4], [0.5, 0], [1, 0.4], [0.75, 0.4], [0.75, 1]], arrow_down: [[0.25, 0], [0.25, 0.6], [0, 0.6], [0.5, 1], [1, 0.6], [0.75, 0.6], [0.75, 0]], arrow_both: [[0, 0.5], [0.28, 0.1], [0.28, 0.3], [0.72, 0.3], [0.72, 0.1], [1, 0.5], [0.72, 0.9], [0.72, 0.7], [0.28, 0.7], [0.28, 0.9]],
};
const PATHS = {
  rect: 'M3 6h18v12H3z', roundrect: 'M7 6h10a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4z', capsule: 'M9 6h6a6 6 0 0 1 0 12H9A6 6 0 0 1 9 6z', ellipse: 'M3 12a9 6.5 0 1 0 18 0a9 6.5 0 1 0-18 0z', pie: 'M4 20V4a16 16 0 0 1 16 16z', chord: 'M4 4a16 16 0 0 1 16 16z',
  heart: 'M12 20C3 13 3 5 8 5c2.500 0 4 2 4 3.500C12 7 13.500 5 16 5c5 0 5 8-4 15z', cloud: 'M7 18a4 4 0 0 1-.5-8A5.500 5.500 0 0 1 17 8.500a4.700 4.700 0 0 1 .5 9.500z', callout: 'M4 4h16v11h-9l-4 5v-5H4z',
};
const TONES = ['blue', 'teal', 'amber', 'purple', 'pink', 'green', 'orange', 'sky'];
export function shapeIcon(kind) {
  const d = PATHS[kind] ?? `M${(POINTS[kind] ?? POINTS.diamond).map(([x, y]) => `${(3 + x * 18).toFixed(1)} ${(3 + y * 18).toFixed(1)}`).join('L')}z`;
  const tone = TONES[[...kind].reduce((a, c) => a + c.charCodeAt(0), 0) % TONES.length];
  return `<svg class="icon shape-icon" viewBox="0 0 24 24" aria-hidden="true" style="--tone:var(--tone-${tone})"><path d="${d}" fill="color-mix(in srgb, var(--tone) 26%, transparent)" stroke="var(--tone)" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}
