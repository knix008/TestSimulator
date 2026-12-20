// Curves under other names: when what they move is renamed, put in another order or taken away.
const STORES = ['fcurves', 'modifiers', 'extrapolation', 'meta', 'samples'];

/** `to(path)`: the new path, the same one, or null to let the curve go. The stores stay the very same objects, as an action may share them. */
export function renameCurves(anim, to) {
  if (!anim) return;
  for (const key of STORES) {
    const store = anim[key];
    if (!store || typeof store !== 'object') continue;
    const moved = Object.entries(store).map(([path, v]) => [to(path), v]).filter(([path]) => path != null);
    for (const path of Object.keys(store)) delete store[path];
    Object.assign(store, Object.fromEntries(moved));
  }
}

/** The curves of a list's items (`modifiers.2.…`) after the list changed: `to[old index]` is the new one, -1 for gone. */
export function renumberCurves(anim, list, to) {
  const head = `${list}.`;
  renameCurves(anim, (path) => {
    if (!path.startsWith(head)) return path;
    const [index, ...rest] = path.slice(head.length).split('.');
    const next = to[Number(index)];
    return next === undefined ? path : next < 0 ? null : [list, next, ...rest].join('.');
  });
}
