// Ready-made shapes for the shape tool: each draws itself as path data inside a box (x, y, w, h),
// so a drag of any size and proportion gives the shape; the same data draws its preview. Also the
// arc (pie / arc / chord), the table grid and connector paths. Made by the Rust core
// (crates/svgcore/src/shapes.rs).
import { call } from './rustcore.js';

/** The shape ids in menu order. */
export const SHAPE_IDS = call('shapeIds');
/** [id] per shape (the menus list them). */
export const SHAPES = SHAPE_IDS.map((id) => [id]);
export const shapePath = (id, x, y, w, h) => call('shapePath', { id, x, y, w, h });

/** A small picture of a shape (menus, the tool bar). */
export const shapePreview = (id) => call('shapePreview', { id });

/**
 * An ellipse's arc in a box: kind 'pie' (a slice), 'chord' (cut by a straight line) or 'arc' (the
 * curve only). Angles in degrees, clockwise from 3 o'clock.
 */
export const arcPath = (x, y, w, h, start, end, kind = 'pie') => call('arcPath', { x, y, w, h, start, end, kind });

/** A table: the outer frame and the inner lines of rows × columns in a box. */
export const tableParts = (x, y, w, h, rows, cols) => call('tableParts', { x, y, w, h, rows, cols });

/** Where a connector meets a box: the point on its edge on the way from its centre towards `toward`. */
export const edgePoint = (box, toward) => call('edgePoint', { box: { x: box.x, y: box.y, width: box.width, height: box.height }, toward: { x: toward.x, y: toward.y } });

/** A connector's path between two points: 'straight', 'elbow' (right angles) or 'curve'. */
export const connectorPath = (a, b, style = 'straight') => call('connectorPath', { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, style });
