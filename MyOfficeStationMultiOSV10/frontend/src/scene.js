// The picture behind the sign-in window: an office seen from above, drawn from boxes
// with three lit faces. The colours come from the theme (see .scene in styles.css).

const U = 46; // one metre
const at = (x, y, z) => `${((x - y) * U * 0.866).toFixed(1)},${((x + y) * U * 0.5 - z * U).toFixed(1)}`;
const face = (kind, ...points) => `<polygon class="${kind}" points="${points.map((p) => at(...p)).join(' ')}"/>`;

/** A box: corner, size and kind of surface. Only the three faces towards the viewer are drawn. */
const box = (x, y, z, w, d, h, kind = 'wall') => `<g class="${kind}">${
  face('left', [x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h])}${
  face('right', [x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h])}${
  face('top', [x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h])}</g>`;
const shadow = (x, y, w, d) => face('cast', [x, y, 0], [x + w, y, 0], [x + w + 0.5, y + d + 0.5, 0], [x, y + d + 0.5, 0]);

const T = 0.16; const H = 1.7; // walls
/** A wall along x with a door standing open at `gap`, its reader beside it and light on the floor. */
const gate = (x, y, w, gap) => `${face('light', [x + gap, y + T, 0], [x + gap + 1, y + T, 0], [x + gap + 1.7, y + 1.7, 0], [x + gap - 0.3, y + 1.7, 0])}${
  box(x, y, 0, gap, T, H)}${box(x + gap + 1, y, 0, w - gap - 1, T, H)}${box(x + gap, y, H - 0.28, 1, T, 0.28)}${
  box(x + gap, y + T, 0, 0.09, 0.92, H - 0.32, 'leaf')}${box(x + gap + 1.22, y + T, 0.72, 0.2, 0.07, 0.36, 'reader')}`;
const desk = (x, y) => `${shadow(x, y, 1.5, 0.75)}${box(x, y, 0, 0.1, 0.75, 0.5, 'dark')}${box(x + 1.4, y, 0, 0.1, 0.75, 0.5, 'dark')}${box(x, y, 0.5, 1.5, 0.75, 0.08, 'wood')}${box(x + 0.45, y + 0.15, 0.58, 0.62, 0.07, 0.42, 'reader')}`;
const plant = (x, y) => `${shadow(x, y, 0.4, 0.4)}${box(x, y, 0, 0.4, 0.4, 0.34, 'dark')}${box(x - 0.08, y - 0.08, 0.34, 0.56, 0.56, 0.5, 'leafy')}`;
const rack = (x, y) => `${shadow(x, y, 0.7, 0.7)}${box(x, y, 0, 0.7, 0.7, 1.35, 'dark')}${[0.25, 0.55, 0.85, 1.12].map((z) => box(x + 0.08, y + 0.7, z, 0.54, 0.02, 0.06, 'reader')).join('')}`;

// Far to near, so that nearer boxes cover those behind them.
const office = `${box(-8, -8, -0.55, 16, 16, 0.55, 'ground')}${
  box(-8, -8, 0, 16, T, H)}${box(-8, -8, 0, T, 16, H)}${
  rack(-7.2, -7.2)}${rack(-6.2, -7.2)}${desk(0.4, -7)}${desk(3, -7)}${desk(5.6, -7)}${plant(-1.6, -7.3)}${box(-2.6, -8, 0, T, 5, H)}${
  gate(-8, -3, 5.56, 2.6)}${gate(-2.6, -3, 10.6, 6.4)}${
  desk(-7.2, -0.6)}${desk(-7.2, 1.3)}${plant(-7.4, 3.6)}${desk(4.4, -0.6)}${plant(7, -2.2)}${desk(4.4, 1.6)}${box(-2.6, -2.84, 0, T, 7, H)}${
  gate(-8, 4.2, 5.56, 1.8)}${gate(-2.6, 4.2, 10.6, 7)}${plant(-7.2, 6.6)}${plant(3.2, 6.6)}${plant(-1, 6.6)}`;

export const scene = () => `<svg class="scene" viewBox="-640 -378 1280 756" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${office}</svg>`;
