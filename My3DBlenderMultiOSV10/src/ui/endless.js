// Dragging without an end: on the desktop a pointer that comes to the edge of the view while something is moved, or the view is turned, goes on from the
// opposite edge. What follows the pointer keeps counting as if the view went on for ever.

const EDGE = 2;

/** Where a pointer at `at` on a side of `length` goes on, or null when it is inside. */
export function wrapped(at, length) {
  if (length < 40 || (at > EDGE && at < length - EDGE)) return null;
  const inner = length - 4 * EDGE;
  return ((((at - 2 * EDGE) % inner) + inner) % inner) + 2 * EDGE;
}

/** `warp(x, y)` puts the pointer somewhere in the view and tells, perhaps later, whether it could. */
export function createEndless({ size, warp }) {
  let shift = { x: 0, y: 0 };
  let going = null;
  let able = true;
  const reset = () => { shift = { x: 0, y: 0 }; going = null; };
  return {
    /** The place of the pointer, counted on over the edges while `on`. */
    follow(p, on) {
      if (!on) { if (shift.x || shift.y || going) reset(); return p; }
      if (going) {
        // Moves from before the jump may still come in: they are nearer to where it left.
        const d = (q) => Math.hypot(p.x - q.x, p.y - q.y);
        if (d(going.to) < d(going.from)) { shift = { x: shift.x + going.from.x - going.to.x, y: shift.y + going.from.y - going.to.y }; going = null; }
      }
      const out = { x: p.x + shift.x, y: p.y + shift.y };
      if (!going && able) {
        const { w, h } = size();
        const to = { x: wrapped(p.x, w) ?? p.x, y: wrapped(p.y, h) ?? p.y };
        if (to.x !== p.x || to.y !== p.y) {
          const mine = { from: { ...p }, to };
          going = mine;
          Promise.resolve(warp(to.x, to.y)).then((ok) => { if (ok === false) { able = false; if (going === mine) going = null; } }, () => { able = false; if (going === mine) going = null; });
        }
      }
      return out;
    },
    reset,
    shift: () => ({ ...shift }),
  };
}
