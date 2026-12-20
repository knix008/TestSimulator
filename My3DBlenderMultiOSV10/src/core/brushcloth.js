// Cloth under a brush: the part of the surface round the pointer that is let loose, and how the brush pushes and draws it.
import { ClothSheet } from './clothsheet.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a); return l > 1e-20 ? a.map((x) => x / l) : [0, 0, 0]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const PUSH = 10; // what the strength counts for as a force
const EXPAND = 0.001; // how much longer threads get at full strength, in the object's units
const DRAWN = { GRAB: 0.1, SNAKE_HOOK: 0.12 }; // how strongly vertices are drawn to their places
const HOOK = 2.87; // how much further than it went itself a hook draws them

export class ClothBrush {
  constructor(stroke) {
    const { values, live } = stroke;
    this.sheet = new ClothSheet(live, { mass: values.clothMass, damping: values.clothDamping, soft: values.clothSoftBody, colliders: values.clothCollision ? stroke.colliders ?? [] : [] });
    this.begun = new Map();
  }

  /** Takes in the area of the simulation: round where the stroke began, round the brush as it goes, or everything. */
  area(stroke) {
    const { values, live, auto } = stroke;
    const { sheet, begun } = this;
    const { pos, tri, mask, hideV, hideT, vertGone } = live;
    const whole = values.clothArea === 'GLOBAL';
    const pass = stroke.passIndex ?? 0;
    if (!begun.has(pass)) begun.set(pass, stroke.at.slice());
    else if (values.clothArea !== 'DYNAMIC') return;
    const limit = stroke.radius * (1 + values.clothLimit);
    const full = limit * values.clothFalloff;
    const [cx, cy, cz] = values.clothArea === 'DYNAMIC' ? stroke.at : begun.get(pass);
    const free = (v) => { const f = mask ? 1 - (mask[v] ?? 0) : 1; return f && auto ? f * auto.factor(v) : f; };
    // Toward the edge of the area threads pull less and less, and nothing moves beyond it.
    const grip = (v) => {
      if (whole) return 1;
      const x = pos[v * 3] - cx, y = pos[v * 3 + 1] - cy, z = pos[v * 3 + 2] - cz;
      const d = Math.sqrt(x * x + y * y + z * z);
      if (d >= limit) return 0;
      if (d <= full) return 1;
      const p = 1 - (d - full) / (limit - full);
      return p * p * (3 - 2 * p);
    };
    const verts = live.ringed;
    verts.clear();
    if (whole) { for (let v = 0; v < live.vertCount; v++) if (!vertGone[v] && !hideV[v]) verts.add(v); } else {
      const n = live.reach([cx, cy, cz], limit);
      for (let i = 0; i < n; i++) { const t = live.found[i]; if (!hideT[t]) { verts.add(tri[t * 3]); verts.add(tri[t * 3 + 1]); verts.add(tri[t * 3 + 2]); } }
    }
    if (!pass && values.clothArea === 'DYNAMIC') sheet.let();
    // Where symmetric copies meet, the nearer of them counts.
    sheet.pinned = values.clothPin && values.clothArea === 'LOCAL';
    sheet.take(verts, free, pass ? (v) => Math.max(sheet.grip[v], grip(v)) : grip);
  }

  dab(stroke, first) {
    const { values, live, normal } = stroke;
    const { sheet } = this;
    this.area(stroke);
    // The first dab only says where the cloth is.
    if (first) return 0;
    const pass = stroke.passIndex ?? 0;
    if (!pass) sheet.release();
    const { pos, normals } = live;
    const k = Math.abs(stroke.strength);
    const sign = stroke.sign ?? 1;
    const type = values.clothType;
    // Forces go the way the brush went over the surface; what is grabbed follows the pointer.
    const drag = type === 'DRAG' || type === 'PINCH_PERPENDICULAR' ? stroke.slideNow : stroke.dragNow;
    const moves = type === 'GRAB' || type === 'SNAKE_HOOK' || type === 'DRAG' || type === 'PINCH_PERPENDICULAR';
    // A hook takes hold where the brush was and brings that along.
    const at = type === 'SNAKE_HOOK' ? [0, 1, 2].map((i) => stroke.at[i] - stroke.slideNow[i]) : stroke.at;
    const goes = Math.hypot(...drag) > 0;
    const way = unit(drag);
    if (!moves || goes) {
      const along = unit(cross(normal, cross(normal, drag))); // the way of the stroke within the surface
      const plane = values.clothForceFalloff === 'PLANE' && goes;
      const from = type === 'GRAB' ? stroke.orig : pos;
      const act = (v, f) => {
        const o = v * 3;
        const s = f * k;
        const push = s * sign * PUSH;
        const x = pos[o] - at[0], y = pos[o + 1] - at[1], z = pos[o + 2] - at[2];
        switch (type) {
          case 'DRAG': sheet.push(v, way[0] * push, way[1] * push, way[2] * push); break;
          case 'PUSH': { const by = -2 * stroke.radius * push; sheet.push(v, normal[0] * by, normal[1] * by, normal[2] * by); break; }
          case 'INFLATE': sheet.push(v, normals[o] * push, normals[o + 1] * push, normals[o + 2] * push); break;
          case 'PINCH_POINT':
            // Towards the middle of the brush, or towards the plane across the stroke.
            if (plane) { const by = -Math.sign(x * way[0] + y * way[1] + z * way[2]) * push; sheet.push(v, way[0] * by, way[1] * by, way[2] * by); } else { const by = -push / (Math.sqrt(x * x + y * y + z * z) || 1); sheet.push(v, x * by, y * by, z * by); }
            break;
          case 'PINCH_PERPENDICULAR': { const l = x * along[0] + y * along[1] + z * along[2]; const by = -push / (Math.sqrt(x * x + y * y + z * z) || 1); sheet.push(v, (x - along[0] * l) * by, (y - along[1] * l) * by, (z - along[2] * l) * by); break; }
          case 'EXPAND': sheet.stretch(v, s * EXPAND * sign); break;
          default: { const by = type === 'GRAB' ? s : s * HOOK; sheet.aim(v, from[o] + drag[0] * by, from[o + 1] + drag[1] * by, from[o + 2] + drag[2] * by, DRAWN[type] * (plane && type === 'GRAB' ? s : f)); }
        }
      };
      if (plane) {
        for (const v of sheet.active) if (sheet.free[v]) {
          const d = Math.abs((from[v * 3] - at[0]) * way[0] + (from[v * 3 + 1] - at[1]) * way[1] + (from[v * 3 + 2] - at[2]) * way[2]);
          if (d < stroke.radius) act(v, stroke.curve(d / stroke.radius));
        }
      } else stroke.each({ was: type === 'GRAB', projected: false, at }, act);
    }
    if (pass === (stroke.passCount ?? 1) - 1) this.advance(stroke);
    return sheet.active.size;
  }

  advance(stroke) {
    const { sheet } = this;
    const g = stroke.mode.gravity ?? 0;
    if (g) { const [x, y, z] = stroke.gravityDirection ?? [0, 0, -1]; for (const v of sheet.active) sheet.push(v, x * g, y * g, z * g); }
    sheet.step();
    sheet.show(stroke.moved, stroke.mode);
  }
}
