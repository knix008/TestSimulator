// The screen as a tree: { split: 'h' | 'v', ratio, a, b } or a leaf { editor, state }. 'h' puts a and b side by side. Each function changes the tree it gets
// and says whether it could.
export const isLeaf = (n) => Boolean(n) && !n.split;
export const leaves = (n) => (n.split ? [...leaves(n.a), ...leaves(n.b)] : [n]);
export function parentOf(tree, node) { if (!tree.split) return null; if (tree.a === node || tree.b === node) return tree; return parentOf(tree.a, node) ?? parentOf(tree.b, node); }
/** Puts a node in the place of another, which stays the same object for whoever holds it. */
const become = (place, what) => { for (const k of Object.keys(place)) delete place[k]; Object.assign(place, what); };

/** Cuts an area in two. `copy` false leaves the first part where it was cut off: the new area is the other one. Returns the new area. */
export function splitArea(node, split = 'h', ratio = 0.5) {
  const old = { ...node };
  const fresh = { editor: node.editor, ...(node.state ? { state: structuredClone(node.state) } : {}) };
  become(node, { split, ratio: Math.max(0.05, Math.min(0.95, ratio)), a: old, b: fresh });
  return fresh;
}
/** Takes an area away: the one beside it has its room. */
export function closeArea(tree, node) {
  const up = parentOf(tree, node);
  if (!up) return false;
  become(up, up.a === node ? up.b : up.a);
  return true;
}
export function swapAreas(one, two) {
  if (!one || !two || one === two) return false;
  const held = { ...one };
  become(one, { ...two });
  become(two, held);
  return true;
}
/** Where each area is, from 0 to 1: [{ node, x, y, w, h }]. */
export function placesOf(n, x = 0, y = 0, w = 1, h = 1) {
  if (!n.split) return [{ node: n, x, y, w, h }];
  return n.split === 'h' ? [...placesOf(n.a, x, y, w * n.ratio, h), ...placesOf(n.b, x + w * n.ratio, y, w * (1 - n.ratio), h)] : [...placesOf(n.a, x, y, w, h * n.ratio), ...placesOf(n.b, x, y + h * n.ratio, w, h * (1 - n.ratio))];
}
/** Whether two areas lie side by side along a whole edge, so that one can take the other's room. */
export function canJoin(tree, one, two) {
  const places = placesOf(tree);
  const [p, q] = [one, two].map((n) => places.find((x) => x.node === n));
  if (!p || !q || p === q) return false;
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const beside = near(p.y, q.y) && near(p.h, q.h) && (near(p.x + p.w, q.x) || near(q.x + q.w, p.x));
  const stacked = near(p.x, q.x) && near(p.w, q.w) && (near(p.y + p.h, q.y) || near(q.y + q.h, p.y));
  return beside || stacked;
}
/** The first area takes the room of the second, which goes. */
export function joinAreas(tree, one, two) {
  if (!canJoin(tree, one, two)) return false;
  const up = parentOf(tree, two);
  if (up === parentOf(tree, one)) return closeArea(tree, two);
  // Side by side but held by different halves: the one that goes leaves its half, and the cut between the halves moves by what it had.
  const kept = { ...one };
  const places = placesOf(tree);
  const q = places.find((x) => x.node === two);
  const p = places.find((x) => x.node === one);
  const box = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: 0, h: 0 };
  box.w = Math.max(p.x + p.w, q.x + q.w) - box.x; box.h = Math.max(p.y + p.h, q.y + q.h) - box.y;
  const rest = places.filter((x) => x !== p && x !== q);
  const made = fromPlaces([...rest, { node: kept, ...box }]);
  if (!made) return false;
  become(tree, made);
  return true;
}
/** A tree of cuts for areas that fill a rectangle; null when no straight cut goes between them. */
function fromPlaces(list) {
  if (list.length === 1) return list[0].node;
  const [x0, y0] = [Math.min(...list.map((p) => p.x)), Math.min(...list.map((p) => p.y))];
  const [x1, y1] = [Math.max(...list.map((p) => p.x + p.w)), Math.max(...list.map((p) => p.y + p.h))];
  for (const [axis, size, split, from, to] of [['x', 'w', 'h', x0, x1], ['y', 'h', 'v', y0, y1]]) for (const p of list) {
    const at = p[axis];
    if (at - from < 1e-6 || to - at < 1e-6 || list.some((q) => q[axis] < at - 1e-6 && q[axis] + q[size] > at + 1e-6)) continue;
    const a = fromPlaces(list.filter((q) => q[axis] < at - 1e-6));
    const b = fromPlaces(list.filter((q) => q[axis] >= at - 1e-6));
    if (a && b) return { split, ratio: (at - from) / (to - from), a, b };
  }
  return null;
}
/** Moves the cut beside an area by a part of the screen: its right or lower edge, or the other one when it has none. */
export function moveEdge(tree, node, dx = 0, dy = 0) {
  let done = false;
  for (const [d, way] of [[dx, 'h'], [dy, 'v']]) {
    if (!d) continue;
    let best = null;
    for (let inside = node, up = parentOf(tree, node); up; inside = up, up = parentOf(tree, up)) if (up.split === way) { if (up.a === inside) { best = up; break; } best ??= up; }
    if (!best) continue;
    const size = boxOf(tree, best)[way === 'h' ? 'w' : 'h'];
    best.ratio = Math.max(0.05, Math.min(0.95, best.ratio + d / size));
    done = true;
  }
  return done;
}
function boxOf(tree, node, box = { x: 0, y: 0, w: 1, h: 1 }) {
  if (tree === node) return box;
  if (!tree.split) return null;
  const [a, b] = tree.split === 'h' ? [{ ...box, w: box.w * tree.ratio }, { ...box, x: box.x + box.w * tree.ratio, w: box.w * (1 - tree.ratio) }] : [{ ...box, h: box.h * tree.ratio }, { ...box, y: box.y + box.h * tree.ratio, h: box.h * (1 - tree.ratio) }];
  return boxOf(tree.a, node, a) ?? boxOf(tree.b, node, b);
}
/** The cuts of a screen that have a panel at the bottom: of the tree itself, or of each of the columns side by side in it. Four views (`quad`) are one thing. */
export function bottomCuts(tree) {
  if (!tree?.split || tree.quad) return [];
  return tree.split === 'v' ? [tree] : [...bottomCuts(tree.a), ...bottomCuts(tree.b)];
}
/**
 * Every screen has a panel at the bottom: one without gets the timeline there, beside the column at the right. `folded`: as a strip only, for a screen
 * whose panel the user has just taken away. Says whether it was missing.
 */
export function ensureBottom(tree, folded = false) {
  const beside = tree.split === 'h';
  if (bottomCuts(beside ? tree.a : tree).length) return false;
  const under = (a) => ({ split: 'v', ratio: 0.8, ...(folded ? { bottomCollapsed: true } : {}), a, b: { editor: 'timeline' } });
  if (beside) tree.a = under(tree.a); else become(tree, under({ ...tree }));
  return true;
}
/** Plain data of a screen, for files. */
export function plainScreen(n) {
  if (n.split) return { split: n.split, ratio: n.ratio, ...(n.sideCollapsed ? { sideCollapsed: true } : {}), ...(n.bottomCollapsed ? { bottomCollapsed: true } : {}), ...(n.quad ? { quad: n.quad } : {}), a: plainScreen(n.a), b: plainScreen(n.b) };
  const keep = (x) => { try { const s = JSON.stringify(x, (k, v) => (k[0] === '_' || typeof v === 'function' ? undefined : v)); return s === undefined || s.length > 20000 ? undefined : JSON.parse(s); } catch { return undefined; } };
  const { editor, state, ...rest } = n;
  const out = { editor };
  const s = keep(state ?? {});
  if (s && Object.keys(s).length) out.state = s;
  for (const [k, v] of Object.entries(rest)) { const x = k === 'before' || k[0] === '_' ? undefined : keep(v); if (x !== undefined) out[k] = x; }
  return out;
}
/** The cut that goes through a place (from 0 to 1): the node that is cut; `near` is how far off it may be each way. */
export function cutAt(tree, x, y, near, box = { x: 0, y: 0, w: 1, h: 1 }) {
  if (!tree.split || x < box.x - near[0] || x > box.x + box.w + near[0] || y < box.y - near[1] || y > box.y + box.h + near[1]) return null;
  const across = tree.split === 'h';
  const at = across ? box.x + box.w * tree.ratio : box.y + box.h * tree.ratio;
  const [a, b] = across ? [{ ...box, w: box.w * tree.ratio }, { ...box, x: at, w: box.w * (1 - tree.ratio) }] : [{ ...box, h: box.h * tree.ratio }, { ...box, y: at, h: box.h * (1 - tree.ratio) }];
  return (Math.abs((across ? x : y) - at) <= near[across ? 0 : 1] ? { node: tree, size: across ? box.w : box.h } : null) ?? cutAt(tree.a, x, y, near, a) ?? cutAt(tree.b, x, y, near, b);
}
/** Four views in the room of one, as a tree with `quad`: from above, the one there was, from the front, from the right. */
export function quadOf(node) {
  const { editor, state = {}, ...rest } = node;
  const view = (yaw, pitch) => ({ editor, headerHidden: true, state: { ...structuredClone(state), straight: [yaw, pitch], yaw, pitch, roll: 0, persp: false, camView: false, sidebar: false, toolbar: false } });
  const own = { editor, ...rest, state };
  become(node, { split: 'v', ratio: 0.5, quad: true, a: { split: 'h', ratio: 0.5, a: view(0, 89.99), b: own }, b: { split: 'h', ratio: 0.5, a: view(0, 0), b: view(90, 0) } });
  return own;
}
/** The four views an area is one of, or null. */
export function quadAbove(tree, node) { for (let up = parentOf(tree, node); up; up = parentOf(tree, up)) if (up.quad) return up; return null; }
/** One view again: the one there was first, or the first that is left. */
export function quadBack(quad) { become(quad, leaves(quad.a?.b ?? quad)[0]); delete quad.state?.straight; return quad; }
