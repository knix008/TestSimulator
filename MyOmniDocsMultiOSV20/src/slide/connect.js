// Connectors: lines whose ends hold on to shapes, straight, bent (elbow) or curved, and their way
// round the shapes. Used by the presentation and by the shapes on sheets.
//
// A connector is an element of type "line": `shape` "line" / "straightConnector1", "bentConnector2"…"5" or
// "curvedConnector2"…"5"; `adj` { adj1… } where the bends are (100000 = the whole width or height);
// `conn` { start: { id, site }, end } names the shapes (site 0 top, 1 left, 2 bottom, 3 right).

const DIRS = [[0, -1], [-1, 0], [0, 1], [1, 0]];
/** How far (points) a bent connector goes straight out of a shape before it turns. */
const OUT = 14;
export const isElbow = (el) => /^(bent|curved)Connector/.test(el?.shape ?? '');

/** The path of a connector in a w × h box (its flips and turn are the element's own). */
export function connectorPath(el, w, h) {
  const m = /^(bent|curved)Connector([2-5])$/.exec(el.shape ?? '');
  if (!m) return `M0 0L${w} ${h}`;
  const a = (k) => (el.adj?.[`adj${k}`] ?? 50000) / 100000;
  const n = Number(m[2]);
  const p = (...v) => v.map((x) => Math.round(x * 100) / 100).join(' ');
  if (m[1] === 'bent') {
    if (n === 2) return `M0 0L${p(w, 0)}L${p(w, h)}`;
    const x1 = w * a(1);
    if (n === 3) return `M0 0L${p(x1, 0)}L${p(x1, h)}L${p(w, h)}`;
    const y2 = h * a(2);
    if (n === 4) return `M0 0L${p(x1, 0)}L${p(x1, y2)}L${p(w, y2)}L${p(w, h)}`;
    const x3 = w * a(3);
    return `M0 0L${p(x1, 0)}L${p(x1, y2)}L${p(x3, y2)}L${p(x3, h)}L${p(w, h)}`;
  }
  if (n === 2) return `M0 0C${p(w / 2, 0, w, h / 2, w, h)}`;
  const x2 = w * a(1);
  if (n === 3) return `M0 0C${p(x2 / 2, 0, x2, h / 4, x2, h / 2)}C${p(x2, (h * 3) / 4, (w + x2) / 2, h, w, h)}`;
  const y4 = h * a(2);
  if (n === 4) {
    const x3 = (w + x2) / 2;
    return `M0 0C${p(x2 / 2, 0, x2, y4 / 4, x2, y4 / 2)}C${p(x2, (y4 * 3) / 4, (x2 + x3) / 2, y4, x3, y4)}C${p((x3 + w) / 2, y4, w, (h + y4) / 2, w, h)}`;
  }
  const x6 = w * a(3); const xm = (x2 + x6) / 2;
  return `M0 0C${p(x2 / 2, 0, x2, y4 / 4, x2, y4 / 2)}C${p(x2, (y4 * 3) / 4, (x2 + xm) / 2, y4, xm, y4)}C${p((xm + x6) / 2, y4, x6, (h + 3 * y4) / 4, x6, (h + y4) / 2)}C${p(x6, (3 * h + y4) / 4, (x6 + w) / 2, h, w, h)}`;
}

const turn = (x, y, cx, cy, deg) => { const r = (deg * Math.PI) / 180; const [dx, dy] = [x - cx, y - cy]; return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)]; };

/** The two ends of a line element on the page. */
export function lineEnds(el) {
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  const ends = [[el.flipH ? el.x + el.w : el.x, el.flipV ? el.y + el.h : el.y], [el.flipH ? el.x : el.x + el.w, el.flipV ? el.y : el.y + el.h]];
  return el.rot ? ends.map(([x, y]) => turn(x, y, cx, cy, el.rot)) : ends;
}

/** Where a connector may hold on to an element: [x, y] of the middle of each side (top, left, bottom, right). */
export function sitesOf(el) {
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  return [[cx, el.y], [el.x, cy], [cx, el.y + el.h], [el.x + el.w, cy]].map(([x, y]) => (el.rot ? turn(x, y, cx, cy, el.rot) : [x, y]));
}
/** The way out of a site on the page (after the element's turn): an index into DIRS. */
function wayOut(el, site) {
  const [x, y] = DIRS[site] ?? DIRS[0];
  const [tx, ty] = turn(x, y, 0, 0, el.rot ?? 0);
  return Math.abs(tx) > Math.abs(ty) ? (tx < 0 ? 1 : 3) : (ty < 0 ? 0 : 2);
}
export const canHold = (el) => el && !['line', 'ink'].includes(el.type);

/** The site nearest to a point within `reach`: { id, site, at } or null. */
export function nearestSite(elements, [x, y], reach, not = '') {
  let best = null;
  for (const el of elements) {
    if (el.id === not || !canHold(el)) continue;
    sitesOf(el).forEach((at, site) => { const d = Math.hypot(at[0] - x, at[1] - y); if (d <= reach && (!best || d < best.d)) best = { id: el.id, site, at, d }; });
  }
  return best;
}

/** A connector's box, flips, turn and bends between two points; `out` / `into`: the ways out of the shapes (0–3) or null. */
export function route(el, from, to, out = null, into = null) {
  const keep = { rot: 0, flipH: false, flipV: false };
  if (!isElbow(el)) {
    const [[x1, y1], [x2, y2]] = [from, to];
    return { ...keep, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(0.01, Math.abs(x2 - x1)), h: Math.max(0.01, Math.abs(y2 - y1)), flipH: x2 < x1, flipV: y2 < y1 };
  }
  const family = el.shape.startsWith('curved') ? 'curvedConnector' : 'bentConnector';
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  // A free end goes the longer way first.
  const guess = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 3 : 1) : (dy >= 0 ? 2 : 0);
  const a = out ?? guess;
  const b = into ?? (guess + 2) % 4;
  // In a frame where the first stretch runs along u: a start going up or down turns the frame a quarter.
  const upright = a === 0 || a === 2;
  const [du, dv] = upright ? [dy, -dx] : [dx, dy];
  const sa = upright ? DIRS[a][1] : DIRS[a][0];
  const su = du < 0 ? -1 : 1; const sv = dv < 0 ? -1 : 1;
  const w = Math.max(0.01, Math.abs(du)); const h = Math.max(0.01, Math.abs(dv));
  const ahead = sa === su; // the first stretch goes toward the other end
  const [bu, bv] = upright ? [DIRS[b][1], -DIRS[b][0]] : DIRS[b];
  let n; const adj = {};
  const at = (v) => Math.round(v * 100000);
  if (bu !== 0) {
    const facing = bu === -su; // the last stretch arrives from this side
    if (ahead && facing) { n = 3; adj.adj1 = keepBend(el, 3) ?? 50000; }
    else if (ahead) { n = 3; adj.adj1 = at((w + OUT) / w); } else if (facing) { n = 3; adj.adj1 = at(-OUT / w); } else { n = 5; adj.adj1 = at(-OUT / w); adj.adj2 = 50000; adj.adj3 = at((w + OUT) / w); }
  } else {
    const facing = bv === -sv;
    if (ahead && facing && w > 1 && h > 1) n = 2;
    else { n = 4; adj.adj1 = ahead ? (facing ? at(1) : 50000) : at(-OUT / w); adj.adj2 = facing ? 50000 : at((h + OUT) / h); }
  }
  const [cx, cy] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  return { x: cx - w / 2, y: cy - h / 2, w, h, rot: upright ? 90 : 0, flipH: su < 0, flipV: sv < 0, shape: `${family}${n}`, adj: Object.keys(adj).length ? adj : undefined };
}
/** A bend the user moved stays where it is, unless it is out of the box. */
function keepBend(el, n) {
  const v = el.shape?.endsWith(String(n)) ? el.adj?.adj1 : undefined;
  return v !== undefined && v > 0 && v < 100000 ? v : undefined;
}

/** A connector drawn again between its ends (glued ends at their shapes; `ends` gives the free ones). */
export function reroute(el, find, ends = lineEnds(el)) {
  const hold = (c) => { const x = c && find(c.id); return x ? { at: sitesOf(x)[c.site] ?? sitesOf(x)[0], way: wayOut(x, c.site) } : null; };
  const s = hold(el.conn?.start); const e = hold(el.conn?.end);
  Object.assign(el, route(el, s?.at ?? ends[0], e?.at ?? ends[1], s?.way ?? null, e?.way ?? null));
  if (el.adj === undefined) delete el.adj;
  return el;
}

/** After shapes moved: every connector glued to one of them follows (all of them when `ids` is null). Returns the connectors changed. */
export function followShapes(elements, ids = null) {
  const all = new Map();
  const add = (list) => { for (const el of list ?? []) { all.set(el.id, el); add(el.children); } };
  add(elements);
  const done = [];
  for (const el of all.values()) {
    if (el.type !== 'line' || !el.conn) continue;
    const ends = [el.conn.start?.id, el.conn.end?.id].filter(Boolean);
    if (!ends.some((id) => all.has(id) && (!ids || ids.has(id)))) continue;
    const before = JSON.stringify([el.x, el.y, el.w, el.h, el.rot, el.flipH, el.flipV, el.shape, el.adj]);
    reroute(el, (id) => all.get(id));
    if (JSON.stringify([el.x, el.y, el.w, el.h, el.rot, el.flipH, el.flipV, el.shape, el.adj]) !== before) done.push(el);
  }
  return done;
}
/** Connectors let go of shapes that are gone. */
export function releaseGone(elements) {
  const all = new Set();
  const add = (list) => { for (const el of list ?? []) { all.add(el.id); add(el.children); } };
  add(elements);
  const visit = (list) => { for (const el of list ?? []) { if (el.conn) { for (const k of ['start', 'end']) if (el.conn[k] && !all.has(el.conn[k].id)) delete el.conn[k]; if (!el.conn.start && !el.conn.end) delete el.conn; } visit(el.children); } };
  visit(elements);
}
