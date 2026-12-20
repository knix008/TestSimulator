// Four views of one scene: which way each looks, moving and zooming them together, and the room all of them see.
/** The axes of the world a view along one axis lies in; null for one that looks askew. */
export function axesOf({ yaw, pitch }) {
  if (Math.abs(Math.abs(pitch) - 90) < 0.5) return [0, 1];
  if (Math.abs(pitch) > 0.5) return null;
  const quarter = (((yaw % 360) + 360) % 360) / 90;
  if (Math.abs(quarter - Math.round(quarter)) > 0.005) return null;
  return Math.round(quarter) % 2 ? [1, 2] : [0, 2];
}
/** What `from` shows, carried over to the others: the place along the axes they share, and how near it is. */
export function followView(from, others) {
  const mine = axesOf(from);
  if (!mine) return;
  for (const to of others) {
    const shared = axesOf(to);
    if (!shared) continue;
    to.dist = from.dist;
    to.target = to.target.map((x, k) => (mine.includes(k) && shared.includes(k) ? from.target[k] : x));
  }
}
const HALF = Math.tan(Math.PI / 8);
/** { min, max } of what the straight views see together; an axis none of them limits is endless. `views`: [{ state, w, h }]. */
export function sharedBox(views) {
  const [min, max] = [[-Infinity, -Infinity, -Infinity], [Infinity, Infinity, Infinity]];
  for (const { state, w, h } of views) {
    const axes = axesOf(state);
    if (!axes || state.persp || state.camView) continue;
    const half = state.dist * HALF;
    // From above the axes may lie turned on the screen.
    const turned = axes[1] === 1 && Math.round((((state.yaw % 360) + 360) % 360) / 90) % 2 === 1;
    const sizes = turned ? [half, half * (w / h)] : [half * (w / h), half];
    axes.forEach((k, i) => { min[k] = Math.max(min[k], state.target[k] - sizes[i]); max[k] = Math.min(max[k], state.target[k] + sizes[i]); });
  }
  return { min, max };
}
/** The planes [nx, ny, nz, distance] that cut off what lies outside a box; endless sides have none. */
export function boxPlanes({ min, max }) {
  const out = [];
  for (let k = 0; k < 3; k++) {
    const n = (s) => [0, 1, 2].map((i) => (i === k ? s : 0));
    if (Number.isFinite(min[k])) out.push([...n(1), -min[k]]);
    if (Number.isFinite(max[k])) out.push([...n(-1), max[k]]);
  }
  return out;
}
/** What a quad view does: turning locked, moving together, cut to what the others see. */
export const quadOptions = (quad) => ({ lock: true, sync: false, clip: false, ...(quad === true ? {} : quad) });
