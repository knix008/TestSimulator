// SVG path data: parsing, absolute and normalized forms, serialization, transforms, bounds, the
// node model the node tool edits, and the shapes that become paths (rectangles, ellipses, stars,
// spirals, freehand strokes). The work is the Rust core's (crates/svgcore/src/pathdata.rs, run as
// WebAssembly through rustcore.js); these are its JavaScript faces, with the same names and shapes.
//
// A normalized path is a list of segments using only
//   { type: 'M', x, y } · { type: 'L', x, y } · { type: 'C', x1, y1, x2, y2, x, y } · { type: 'Z' }
// in absolute coordinates: arcs and quadratic curves become cubic curves, H and V become lines.
import { call, bin } from './rustcore.js';
// The functions that run while drawing and dragging use the binary interface (bin: numbers written
// straight into the core's memory); the rest go through call() (JSON).

const pt = (p) => (p ? { x: p.x, y: p.y } : null);

/** The commands of a path string: [{ cmd: 'M' | 'm' | …, args: [numbers] }] (implicit repeats split out). */
export const parsePath = (d) => call('parsePath', { d: String(d ?? '') });

/** Commands (or a path string) to absolute normalized segments (M, L, C, Z). */
export const normalize = (input) => (typeof input === 'string' || input == null ? bin.normalize(String(input ?? '')) : call('normalize', { commands: input }));

/** An elliptical arc as cubic curves (SVG implementation notes F.6). */
export const arcToCubics = (p0, rx, ry, angle, large, sweep, p1) => call('arcToCubics', { p0: pt(p0), rx, ry, angle, large: Number(large), sweep: Number(sweep), p1: pt(p1) });

/** Normalized segments to a path string. */
export const serialize = (segs, precision = 3) => bin.serialize(segs, precision);

/** The path with every point moved by a matrix (exact for any affine matrix). */
export const transformSegments = (segs, m) => bin.transform(segs, m);

export const transformPath = (d, m, precision = 3) => bin.transformPath(String(d ?? ''), m, precision);

// ───────────────────────── cubic curves

export const cubicPoint = (p0, p1, p2, p3, t) => call('cubicPoint', { p0: pt(p0), p1: pt(p1), p2: pt(p2), p3: pt(p3), t });

/** de Casteljau: the two halves of a cubic at t. */
export const splitCubic = (p0, p1, p2, p3, t) => call('splitCubic', { p0: pt(p0), p1: pt(p1), p2: pt(p2), p3: pt(p3), t });

/** The exact bounds of normalized segments (null when empty). */
export const segmentsBounds = (segs) => bin.bounds(segs);

export const pathBounds = (d) => bin.bounds(String(d ?? ''));

/** Points along the path (lines exact, curves sampled), each subpath its own list: [{ closed, points }]. */
export const flatten = (segs, samples = 16) => bin.flatten(segs, samples);

/** The length of a path (curves sampled). */
export const pathLength = (segs) => call('pathLength', { segs });

// ───────────────────────── the node model (node tool)

/**
 * Subpaths of nodes: [{ closed, nodes: [{ x, y, hin, hout, kind }] }]. hin is the control point that
 * leads into the node, hout the one leading out of it (null for a straight side).
 */
export const toNodes = (input) => bin.toNodes(typeof input === 'string' || input == null ? String(input ?? '') : input);

/** corner | smooth (handles on one line) | symmetric (and of equal length). */
export const nodeKind = (node) => call('nodeKind', { node });

/** Subpaths of nodes back to normalized segments. */
export const fromNodes = (subs) => bin.fromNodes(subs);

export const nodesToPath = (subs, precision = 3) => bin.nodesToPath(subs, precision);

/** The segments of a node model as cubic point quadruples, with where each starts: [{ sub, index, pts: [p0, p1, p2, p3], line }]. */
export const nodeSegments = (subs) => call('nodeSegments', { subs });

/** The segment nearest to p: { sub, index, t, distance }. */
export const nearestSegment = (subs, p) => call('nearestSegment', { subs, p: pt(p) });

/** A new node on segment (sub, index) at t; returns the new node's index. The node objects already
 *  there stay the same objects (the node tool holds them), with their handles updated. */
export function insertNode(subs, si, index, t) {
  const sub = subs[si];
  const r = call('insertNode', { sub, index, t });
  r.sub.nodes.forEach((fresh, k) => {
    if (k === r.index) return;
    const old = sub.nodes[k < r.index ? k : k - 1];
    old.hin = fresh.hin;
    old.hout = fresh.hout;
  });
  sub.nodes.splice(r.index, 0, r.sub.nodes[r.index]);
  return r.index;
}

/** Removes nodes [{ sub, index }]; a subpath with fewer than two nodes goes. Curves keep their outer handles. */
export function deleteNodes(subs, picks) {
  const kept = call('deleteNodes', { subs, picks: picks.map((p) => [p.sub, p.index]) });
  return kept.map(([si, indexes]) => (indexes.length === subs[si].nodes.length ? subs[si] : { ...subs[si], nodes: indexes.map((i) => subs[si].nodes[i]) }));
}

/** Sets a node's kind, moving its handles to fit (symmetric: equal and opposite; smooth: in line). */
export function setNodeKind(node, kind, prev, next) {
  const r = call('setNodeKind', { node, kind, prev: pt(prev), next: pt(next) });
  node.hin = r.hin;
  node.hout = r.hout;
  if (r.kind !== undefined) node.kind = r.kind;
}

/** Reverses every subpath (direction matters for markers and text on a path). */
export const reverseNodes = (subs) => call('reverseNodes', { subs });

export const reversePath = (d, precision = 3) => call('reversePath', { d: String(d ?? ''), precision });

// ───────────────────────── shapes as paths

export const rectPath = (x, y, w, h, rx = 0, ry = rx) => call('rectPath', { x, y, w, h, rx, ry });

export const ellipsePath = (cx, cy, rx, ry) => call('ellipsePath', { cx, cy, rx, ry });

export const polyPath = (points, closed) => bin.pointsPath(2, points, 0, closed);

/** The numbers of a points attribute as points. */
export const parsePoints = (text) => bin.parsePoints(String(text ?? ''));

export const pointsString = (points, precision = 3) => bin.pointsString(points, precision);

/**
 * The corners of a regular polygon or a star around (cx, cy): `corners` points at radius r1 (and as
 * many at r2 between them for a star), the first one at `rotation` degrees (−90: pointing up).
 */
export const starPoints = (cx, cy, corners, r1, r2, rotation = -90, star = true) => call('starPoints', { cx, cy, corners, r1, r2, rotation, star: Boolean(star) });

/** A star or polygon with rounded corners (0 = sharp, 1 = very round) as a closed smooth path. */
export const roundedPolygon = (points, rounding) => call('roundedPolygon', { points: points.map(pt), rounding: rounding || 0 });

/** An Archimedean spiral (turns, from radius r0 to r1) as smooth cubic curves. */
export const spiralPath = (cx, cy, r0, r1, turns = 3, rotation = 0, divergence = 1) => call('spiralPath', { cx, cy, r0, r1, turns, rotation, divergence });

// ───────────────────────── freehand strokes (pencil)

/** Ramer–Douglas–Peucker: the points that matter for a polyline within `epsilon`. */
export const simplifyPoints = (points, epsilon) => (points.length < 3 ? points.slice() : bin.simplifyPoints(points, epsilon));

/** Smooth cubic curves through the points (Catmull–Rom, tension 1/6). */
export const smoothThrough = (points, closed = false) => bin.pointsPath(1, points, 0, closed);

/** A freehand stroke as a path: simplified (smoothing 0..100) and drawn with smooth curves. */
export const freehandPath = (points, smoothing = 50, closed = false) => bin.pointsPath(0, points, smoothing, closed);

/** "M0 0 L10 0 …" with the subpaths' nodes counted. */
export const countNodes = (d) => call('countNodes', { d: String(d ?? '') });
