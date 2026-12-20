// Auto-masking: how much of a stroke each vertex takes, worked out from the surface, the face sets and the view instead of a
// painted mask. A value is worked out once in a stroke, the first time the brush comes to the vertex.
import { curveTable, tableAt } from './brushes.js';

export const usesAutomask = (v) => Boolean(v.autoTopology || v.autoFaceSets || v.autoBoundary || v.autoSetBoundary || v.autoCavity || v.autoCavityInverted || v.autoStartNormal || v.autoViewNormal);

const DEG = Math.PI / 180;

/** The numbers of the connected pieces of a surface, by vertex. Pieces hidden from each other are still one when edges join them. */
export function islandsOf(live) {
  const { start, list } = live.links();
  const id = new Int32Array(live.vertCount).fill(-1);
  const stack = [];
  let count = 0;
  for (let s = 0; s < live.vertCount; s++) {
    if (id[s] >= 0 || live.vertGone[s] || live.hideV[s]) continue;
    id[s] = count;
    stack.push(s);
    while (stack.length) { const v = stack.pop(); for (let i = start[v]; i < start[v + 1]; i++) { const w = list[i]; if (id[w] < 0 && !live.hideV[w]) { id[w] = count; stack.push(w); } } }
    count++;
  }
  return { id, count };
}

/** The face sets around each vertex: the one it has when all its faces share it, otherwise 0. */
export function uniqueSets(live) {
  const out = new Int32Array(live.vertCount).fill(-1);
  for (let t = 0; t < live.triCount; t++) {
    if (live.triGone[t]) continue;
    const set = live.sets ? live.sets[t] : 1;
    for (let k = 0; k < 3; k++) { const v = live.tri[t * 3 + k]; out[v] = out[v] === -1 || out[v] === set ? set : 0; }
  }
  return out;
}

/** How many steps along edges each vertex is from the marked ones, up to `steps`; further ones get `steps` + 1. */
export function stepsFrom(live, marked, steps) {
  const { start, list } = live.links();
  const far = new Uint8Array(live.vertCount).fill(steps + 1);
  let ring = [];
  for (let v = 0; v < live.vertCount; v++) if (marked(v)) { far[v] = 0; ring.push(v); }
  for (let s = 1; s <= steps; s++) { const next = []; for (const v of ring) for (let i = start[v]; i < start[v + 1]; i++) if (far[list[i]] > s) { far[list[i]] = s; next.push(list[i]); } ring = next; }
  return far;
}
/** The border of the mesh or of its face sets fades out over `steps` rings. */
export function borderFactor(live, { sets = false, steps = 1 }) {
  const border = live.links().border;
  const unique = sets ? uniqueSets(live) : null;
  const far = stepsFrom(live, sets ? (v) => unique[v] === 0 : (v) => border[v] === 1, steps);
  return (v) => { if (far[v] > steps) return 1; const p = 1 - far[v] / steps; return 1 - p * p; };
}

/** How hollow (below 0.5) or raised (above) the surface is at a vertex, looking over `blur` rings. */
export function cavityReader(live, { pos = live.pos, normals = live.normals, factor = 1, blur = 0, curve = null, inverted = false } = {}) {
  const { start, list } = live.links();
  const table = curve ? curveTable(curve) : null;
  const seen = new Int32Array(live.vertCount);
  let stamp = 0;
  const raw = (v) => {
    stamp++;
    seen[v] = stamp;
    let ring = [v];
    const inner = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    const normal = [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]];
    let innerCount = 1;
    const outer = [0, 0, 0];
    let outerCount = 0;
    let edges = 0;
    let edgeCount = 0;
    let near2 = 0;
    let far2 = 0;
    const steps = blur + 1;
    for (let s = 1; s <= steps; s++) {
      const next = [];
      for (const a of ring) for (let i = start[a]; i < start[a + 1]; i++) {
        const w = list[i];
        edges += Math.hypot(pos[w * 3] - pos[a * 3], pos[w * 3 + 1] - pos[a * 3 + 1], pos[w * 3 + 2] - pos[a * 3 + 2]);
        edgeCount++;
        if (seen[w] === stamp) continue;
        seen[w] = stamp;
        next.push(w);
        const d2 = (pos[w * 3] - pos[v * 3]) ** 2 + (pos[w * 3 + 1] - pos[v * 3 + 1]) ** 2 + (pos[w * 3 + 2] - pos[v * 3 + 2]) ** 2;
        if (s < steps) near2 += d2; else far2 += d2;
        if (s < steps) { for (let k = 0; k < 3; k++) { inner[k] += pos[w * 3 + k]; normal[k] += normals[w * 3 + k]; } innerCount++; }
        else { for (let k = 0; k < 3; k++) outer[k] += pos[w * 3 + k]; outerCount++; }
      }
      ring = next;
    }
    if (!outerCount) return 0;
    const l = Math.hypot(...normal) || 1;
    let height = 0;
    for (let k = 0; k < 3; k++) height += (outer[k] / outerCount - inner[k] / innerCount) * (normal[k] / l);
    // the height of a bend grows with the square of how far it is looked at: what is left is the bend over one edge
    const reach = far2 / outerCount - near2 / innerCount;
    return reach > 1e-30 && edgeCount ? (height / reach) * (edges / edgeCount) : 0;
  };
  return (v) => {
    const cavity = raw(v);
    const f = Math.max(0, Math.min(1, cavity * 0.5 * (inverted ? -1 : 1) * factor * 50 + 0.5));
    return table ? tableAt(table, f) : f;
  };
}

/** 1 up to an angle between two directions, then falling to 0 over a part of half a turn. */
function angleFactor(dot, limit, falloff) {
  const angle = Math.acos(Math.max(-1, Math.min(1, dot)));
  const lower = limit;
  const upper = Math.min(Math.PI, limit + falloff * Math.PI);
  if (angle <= lower) return 1;
  if (angle >= upper) return 0;
  const t = 1 - (angle - lower) / (upper - lower);
  return t * t * (3 - 2 * t);
}

export class AutoMask {
  /** `values`: the brush's auto settings joined with the mode's. `at`: { vertex, triangle, normal } where the stroke began. */
  constructor(live, values, { at, view, pos = live.pos, normals = live.normals }) {
    this.live = live;
    this.held = new Float32Array(live.vertCount).fill(-1);
    const parts = this.parts = [];
    const { autoSteps: steps } = values;
    if (values.autoTopology && at) { const { id } = islandsOf(live); const mine = id[at.vertex]; parts.push((v) => (id[v] === mine ? 1 : 0)); }
    if (values.autoFaceSets && at) {
      const mine = live.sets ? live.sets[at.triangle] : 1;
      parts.push((v) => { if (!live.sets) return 1; for (let c = live.head[v]; c >= 0; c = live.next[c]) if (live.sets[(c / 3) | 0] === mine) return 1; return 0; });
    }
    if (values.autoBoundary) parts.push(borderFactor(live, { steps }));
    if (values.autoSetBoundary && live.sets) parts.push(borderFactor(live, { sets: true, steps }));
    if (values.autoCavity || values.autoCavityInverted) parts.push(cavityReader(live, { pos, normals, factor: values.autoCavityFactor, blur: values.autoCavityBlur, inverted: Boolean(values.autoCavityInverted), curve: values.autoCavityCurveOn ? values.autoCavityCurve : null }));
    const facing = (d, limit, falloff) => (v) => angleFactor(normals[v * 3] * d[0] + normals[v * 3 + 1] * d[1] + normals[v * 3 + 2] * d[2], limit * DEG, falloff);
    if (values.autoStartNormal && at?.normal) parts.push(facing(at.normal, values.autoStartLimit, values.autoStartFalloff));
    if (values.autoViewNormal && view) {
      parts.push(facing(view.toward, values.autoViewLimit, values.autoViewFalloff));
      if (values.autoViewOcclusion) parts.push((v) => {
        const n = [normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]];
        const from = [0, 1, 2].map((k) => pos[v * 3 + k] + n[k] * 0.002 + view.toward[k] * 0.002);
        return live.raycast(from, view.toward) ? 0 : 1;
      });
    }
  }

  factor(v) {
    if (v >= this.held.length) return 1; // made during the stroke
    const was = this.held[v];
    if (was >= 0) return was;
    let f = 1;
    for (const part of this.parts) { f *= part(v); if (f === 0) break; }
    this.held[v] = f;
    return f;
  }
}
