// Grease pencil: what a layer shows at a frame, its strokes as real surfaces (ribbons and fills) for the viewport and the renderer, and tools that
// change strokes. A stroke is { points, width, frame } with optional per-point pressure (thickness) and strength (opacity); a layer is
// { name, hide, color, strokes } plus fill, fillColor, opacity, thickness and keyed. The data's `modifiers` change what is drawn, not the strokes.
import { createMesh, triangulateFace, v3 } from './mesh.js';
import { FALLOFFS } from './modifiers-more.js';
import { hsvToRgb, rgbToHsv } from './nodes.js';

/** What a layer shows: everything, or when it is keyed, only the drawing that was last made at or before this frame. */
export function strokesAt(layer, frame) {
  if (!layer.keyed) return layer.strokes;
  let held = -Infinity;
  for (const s of layer.strokes) if ((s.frame ?? 0) <= frame && (s.frame ?? 0) > held) held = s.frame ?? 0;
  return layer.strokes.filter((s) => (s.frame ?? 0) === held);
}

/** The plane a stroke mostly lies in (Newell's method): its normal, or null when the stroke is a straight line. */
function strokeNormal(points) {
  let n = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [points[i], points[(i + 1) % points.length]];
    n = v3.add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  const l = v3.len(n);
  return l > 1e-9 ? v3.mul(n, 1 / l) : null;
}

/** A flat ribbon along the stroke, as wide as it was drawn, lying in the stroke's plane. One unit of width is a centimetre. */
function addRibbon(mesh, stroke, thickness, first = 0, last = stroke.points.length - 1) {
  const pts = stroke.points;
  if (pts.length < 2 || last <= first) return;
  const half = ((stroke.width ?? 2) * thickness * 0.01) / 2;
  const normal = strokeNormal(pts) ?? (Math.abs(v3.norm(v3.sub(pts[1], pts[0]))[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  const base = mesh.verts.length;
  for (let i = first; i <= last; i++) {
    const p = pts[i];
    const before = pts[Math.max(0, i - 1)];
    const after = pts[Math.min(pts.length - 1, i + 1)];
    const along = v3.norm(v3.sub(after, before));
    const side = v3.norm(v3.cross(normal, along));
    const w = half * (stroke.pressure?.[i] ?? 1);
    mesh.verts.push(v3.add(p, v3.mul(side, w)), v3.sub(p, v3.mul(side, w)));
  }
  for (let i = 0; i < last - first; i++) mesh.faces.push([base + i * 2, base + i * 2 + 1, base + i * 2 + 3, base + i * 2 + 2]);
}

/** A stroke's inside: the outline closed and made into triangles, concave shapes included. */
function addFill(mesh, stroke) {
  const pts = stroke.points;
  if (pts.length < 3 || !strokeNormal(pts)) return;
  const base = mesh.verts.length;
  for (const p of pts) mesh.verts.push([...p]);
  const local = createMesh(pts.map((p) => [...p]), []);
  const ring = pts.map((_, i) => i);
  for (const t of triangulateFace(local, ring)) mesh.faces.push([base + ring[t[0]], base + ring[t[1]], base + ring[t[2]]]);
}

/**
 * Each visible layer as { color, fillColor, opacity, lines: mesh, fills: mesh } in the object's space, after the modifiers. Strokes of one layer
 * whose strength differs are drawn as parts of their own, each as opaque as its points on average.
 */
export function gpencilMeshes(data, frame, deform = null) {
  const out = [];
  for (const layer of data.layers) {
    if (layer.hide) continue;
    const shown = applyGPModifiers(data, layer, strokesAt(layer, frame), frame, deform);
    if (!shown.strokes.length) continue;
    const groups = new Map();
    for (const s of shown.strokes) {
      const strength = s.strength?.length ? Math.round((s.strength.reduce((a, b) => a + b, 0) / s.strength.length) * 20) / 20 : 1;
      if (!groups.has(strength)) groups.set(strength, []);
      groups.get(strength).push(s);
    }
    for (const [strength, strokes] of groups) {
      const [lines, fills] = [createMesh(), createMesh()];
      const coloured = [];
      const opacity = shown.opacity * strength;
      for (const s of strokes) {
        // An area the fill tool made has a colour of its own, and no line.
        if (s.area) { const area = createMesh(); addFill(area, s); out.push({ layer, color: shown.color, fillColor: shown.tint(s.fillColor ?? shown.fillColor), opacity, lines: createMesh(), fills: area }); continue; }
        if (layer.fill) addFill(fills, s);
        if (s.colors) coloured.push(s); else addRibbon(lines, s, layer.thickness ?? 1);
      }
      out.push({ layer, color: shown.color, fillColor: shown.fillColor, opacity, lines, fills });
      // Painted strokes: each run of segments of nearly one colour is a part.
      const parts = new Map();
      for (const s of coloured) {
        let from = 0;
        const shade = (i) => { const mean = [0, 1, 2, 3].map((c) => (s.colors[i][c] + s.colors[i + 1][c]) / 2); return lerp3(shown.color, mean, mean[3]).map((x) => Math.round(x * 24) / 24); };
        for (let i = 0; i + 1 < s.points.length; i++) {
          if (i + 2 < s.points.length && shade(i + 1).join() === shade(i).join()) continue;
          const c = shade(i);
          if (!parts.has(c.join())) parts.set(c.join(), { layer, color: c, fillColor: shown.fillColor, opacity, lines: createMesh(), fills: createMesh() });
          addRibbon(parts.get(c.join()).lines, s, layer.thickness ?? 1, from, i + 1);
          from = i + 1;
        }
      }
      out.push(...parts.values());
    }
  }
  return out;
}

// ─────────────── per-point values

/** What a stroke may hold for each of its points. */
const PER_POINT = ['pressure', 'strength', 'colors'];
const valuesOf = (stroke, key) => stroke[key] ?? stroke.points.map(() => 1);
/** A stroke made of some of another's points, with their pressures and strengths. */
const pick = (stroke, indices) => {
  const out = { ...stroke, points: indices.map((i) => stroke.points[i]) };
  for (const key of PER_POINT) if (stroke[key]) out[key] = indices.map((i) => stroke[key][i]);
  if (stroke.weights) out.weights = Object.fromEntries(Object.entries(stroke.weights).map(([k, w]) => [k, indices.map((i) => w[i])]));
  return out;
};
const copyStroke = (s) => ({ ...s, points: s.points.map((p) => [...p]), ...(s.pressure ? { pressure: [...s.pressure] } : {}), ...(s.strength ? { strength: [...s.strength] } : {}), ...(s.colors ? { colors: s.colors.map((c) => [...c]) } : {}), ...(s.weights ? { weights: Object.fromEntries(Object.entries(s.weights).map(([k, w]) => [k, [...w]])) } : {}) });

// ─────────────── modifiers

const HOOK_FALLOFF = { def: 'SMOOTH', options: FALLOFFS };

/** What each grease pencil modifier holds, as Blender's line-art modifiers do. `layer`: a layer's name to limit it to, '' for all. */
export const GP_MODIFIERS = {
  THICKNESS: { en: 'Thickness', ko: '두께', props: { factor: { def: 2, min: 0, step: 0.1 } } },
  OFFSET: { en: 'Offset', ko: '오프셋', props: { location: { def: [0, 0, 0] }, scale: { def: 1, step: 0.1 } } },
  NOISE: { en: 'Noise', ko: '노이즈', props: { factor: { def: 0.05, min: 0, step: 0.01 }, seed: { def: 1, int: true, step: 1 }, stepFrames: { def: 0, min: 0, int: true, step: 1 } } },
  SMOOTH: { en: 'Smooth', ko: '부드럽게', props: { factor: { def: 0.5, min: 0, max: 1, step: 0.05 }, steps: { def: 2, min: 1, int: true, step: 1 } } },
  SIMPLIFY: { en: 'Simplify', ko: '단순화', props: { tolerance: { def: 0.02, min: 0, step: 0.005 } } },
  SUBDIVIDE: { en: 'Subdivide', ko: '세분', props: { levels: { def: 1, min: 1, max: 5, int: true, step: 1 } } },
  ARRAY: { en: 'Array', ko: '배열', props: { count: { def: 3, min: 1, int: true, step: 1 }, offset: { def: [1, 0, 0] } } },
  MIRROR: { en: 'Mirror', ko: '대칭', props: { x: { def: true }, y: { def: false }, z: { def: false } } },
  BUILD: { en: 'Build', ko: '빌드', props: { start: { def: 1, int: true, step: 1 }, length: { def: 24, min: 1, int: true, step: 1 } } },
  TINT: { en: 'Tint', ko: '색조', props: { color: { def: [1, 0, 0], color: true }, factor: { def: 0.5, min: 0, max: 1, step: 0.05 } } },
  LENGTH: { en: 'Length', ko: '길이', props: { startFactor: { def: 0.1, step: 0.05, min: -1 }, endFactor: { def: 0.1, step: 0.05, min: -1 } } },
  DASH: { en: 'Dot Dash', ko: '점선', props: { dash: { def: 3, min: 1, int: true, step: 1 }, gap: { def: 2, min: 1, int: true, step: 1 }, offset: { def: 0, int: true, step: 1 } } },
  MULTIPLE: { en: 'Multiple Strokes', ko: '여러 겹 스트로크', props: { count: { def: 3, min: 1, max: 50, int: true, step: 1 }, distance: { def: 0.05, step: 0.01 }, fade: { def: 0, min: 0, max: 1, step: 0.05 } } },
  TIME: { en: 'Time Offset', ko: '시간 이동', props: { frames: { def: 0, int: true, step: 1 }, speed: { def: 1, min: 0, step: 0.1 } } },
  HUE_SATURATION: { en: 'Hue/Saturation', ko: '색조/채도', props: { hue: { def: 0, min: -0.5, max: 0.5, step: 0.01 }, saturation: { def: 1, min: 0, max: 4, step: 0.05 }, value: { def: 1, min: 0, max: 4, step: 0.05 } } },
  ENVELOPE: { en: 'Envelope', ko: '엔벌로프', props: { spread: { def: 5, min: 1, max: 100, int: true, step: 1 }, thickness: { def: 1, min: 0, step: 0.1 } } },
  ARMATURE: { en: 'Armature', ko: '아마추어', follows: true, props: { object: { def: null, object: 'ARMATURE' } } },
  LATTICE: { en: 'Lattice', ko: '래티스', follows: true, props: { object: { def: null, object: 'LATTICE' } } },
  HOOK: { en: 'Hook', ko: '훅', follows: true, props: { object: { def: null, object: true }, strength: { def: 1, min: 0, max: 1, step: 0.05 }, radius: { def: 0, min: 0, step: 0.1 }, falloffType: HOOK_FALLOFF } },
  SHRINKWRAP: { en: 'Shrinkwrap', ko: '슈링크랩', follows: true, props: { object: { def: null, object: 'MESH' }, offset: { def: 0.01, step: 0.01 } } },
  OUTLINE: { en: 'Outline', ko: '윤곽선', props: { thickness: { def: 1, min: 0.1, step: 0.1 } } },
  OPACITY: { en: 'Opacity', ko: '불투명도', props: { factor: { def: 0.5, min: 0, max: 2, step: 0.05 } } },
};

export function createGPModifier(type) {
  const spec = GP_MODIFIERS[type];
  if (!spec) throw new Error(`Unknown grease pencil modifier: ${type}`);
  const m = { type, name: spec.en, enabled: true, layer: '' };
  for (const [key, p] of Object.entries(spec.props)) m[key] = Array.isArray(p.def) ? [...p.def] : p.def;
  return m;
}

const hashNoise = (a, b, c) => { const x = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A layer's strokes and colours as its modifiers leave them, in order; the strokes themselves are left alone. `deform` (doc.js, strokeDeformer)
 * does the work of those that follow another object; without it they change nothing.
 */
export function applyGPModifiers(data, layer, strokes, frame, deform = null) {
  let list = strokes.map(copyStroke);
  let color = layer.color ?? [0, 0, 0];
  let fillColor = layer.fillColor ?? layer.color ?? [0.5, 0.5, 0.5];
  let opacity = layer.opacity ?? 1;
  // A change of colour reaches painted points and filled areas as well.
  const shades = [];
  const tint = (c) => shades.reduce((x, f) => f(x), c);
  const recolour = (f) => { shades.push(f); color = f(color); fillColor = f(fillColor); for (const s of list) if (s.colors) s.colors = s.colors.map((c) => [...f(c), c[3]]); };
  for (const m of data.modifiers ?? []) {
    if (m.enabled === false || (m.layer && m.layer !== layer.name)) continue;
    // With a group, what moves or thickens a point does so by its weight; points without one stay.
    const held = m.group ? list.map((s) => ({ s, points: s.points, pressure: valuesOf(s, 'pressure') })) : null;
    switch (m.type) {
      case 'THICKNESS': for (const s of list) s.pressure = valuesOf(s, 'pressure').map((x) => x * m.factor); break;
      case 'OFFSET': for (const s of list) s.points = s.points.map((p) => v3.add(v3.mul(p, m.scale ?? 1), m.location ?? [0, 0, 0])); break;
      case 'NOISE': {
        const step = m.stepFrames > 0 ? Math.floor(frame / m.stepFrames) : 0;
        list.forEach((s, k) => { s.points = s.points.map((p, i) => [0, 1, 2].map((c) => p[c] + hashNoise(i + 1, k + m.seed * 13 + step * 7, c) * m.factor)); });
        break;
      }
      case 'SMOOTH': for (const s of list) smoothStroke(s, m.factor, m.steps); break;
      case 'SIMPLIFY': for (const s of list) simplifyStroke(s, m.tolerance); break;
      case 'SUBDIVIDE': for (const s of list) for (let n = 0; n < m.levels; n++) subdivideStroke(s); break;
      case 'ARRAY': {
        const copies = [];
        for (let n = 1; n < m.count; n++) for (const s of list) { const c = copyStroke(s); c.points = c.points.map((p) => v3.add(p, v3.mul(m.offset, n))); copies.push(c); }
        list = [...list, ...copies];
        break;
      }
      case 'MIRROR': {
        const copies = [];
        for (const [axis, on] of [[0, m.x], [1, m.y], [2, m.z]]) {
          if (!on) continue;
          for (const s of [...list, ...copies]) { const c = copyStroke(s); c.points = c.points.map((p) => p.map((x, k) => (k === axis ? -x : x))); copies.push(c); }
        }
        list = [...list, ...copies];
        break;
      }
      case 'BUILD': {
        // Strokes appear one after another, point by point, over `length` frames.
        const total = list.reduce((n, s) => n + s.points.length, 0);
        let left = Math.round(total * Math.max(0, Math.min(1, (frame - m.start) / m.length)));
        const kept = [];
        for (const s of list) {
          if (left <= 1) break;
          const n = Math.min(s.points.length, left);
          kept.push(pick(s, Array.from({ length: n }, (_, i) => i)));
          left -= n;
        }
        list = kept;
        break;
      }
      case 'LENGTH': for (const s of list) lengthen(s, m.startFactor, m.endFactor); break;
      case 'DASH': list = list.flatMap((s) => {
        if (s.area) return [s];
        const runs = [];
        const period = m.dash + m.gap;
        let run = [];
        s.points.forEach((_, i) => { const at = (((i - m.offset) % period) + period) % period; if (at <= m.dash) run.push(i); if (at >= m.dash || i === s.points.length - 1) { if (run.length > 1) runs.push(run); run = []; } });
        return runs.map((r) => pick(s, r));
      }); break;
      case 'MULTIPLE': list = list.flatMap((s) => {
        if (s.area || m.count < 2) return [s];
        const normal = strokeNormal(s.points) ?? [0, 0, 1];
        return Array.from({ length: m.count }, (_, n) => {
          const c = copyStroke(s);
          const t = n / (m.count - 1) - 0.5;
          c.points = s.points.map((p, i, all) => v3.add(p, v3.mul(v3.norm(v3.cross(normal, v3.sub(all[Math.min(all.length - 1, i + 1)], all[Math.max(0, i - 1)]))), t * m.distance * (m.count - 1))));
          if (m.fade > 0) c.strength = valuesOf(s, 'strength').map((x) => x * (1 - Math.abs(t) * 2 * m.fade));
          return c;
        });
      }); break;
      case 'TIME': if (layer.keyed) list = strokesAt(layer, Math.floor((frame + m.frames) * m.speed)).map(copyStroke); break;
      case 'HUE_SATURATION': recolour((c) => { const [h, s, v] = rgbToHsv(c); return hsvToRgb([(h + m.hue + 1) % 1, Math.min(1, s * m.saturation), v * m.value]); }); break;
      case 'ENVELOPE': for (const s of list) {
        // The line through points `spread` apart, as wide as what it spans.
        if (s.area) continue;
        const pts = s.points;
        const pressure = valuesOf(s, 'pressure');
        const next = pts.map((_, i) => { const r = pts.slice(Math.max(0, i - m.spread), i + m.spread + 1); return v3.mul(r.reduce((a, b) => v3.add(a, b), [0, 0, 0]), 1 / r.length); });
        s.pressure = pts.map((_, i) => { let reach = 0; for (let k = Math.max(0, i - m.spread); k <= Math.min(pts.length - 1, i + m.spread); k++) { const a = next[Math.max(0, i - 1)]; const b = next[Math.min(pts.length - 1, i + 1)]; const along = v3.norm(v3.sub(b, a)); const d = v3.sub(pts[k], next[i]); reach = Math.max(reach, v3.len(v3.sub(d, v3.mul(along, v3.dot(d, along))))); } return pressure[i] + ((2 * reach) / ((s.width ?? 2) * (layer.thickness ?? 1) * 0.01)) * m.thickness; });
        s.points = next;
      } break;
      case 'ARMATURE': case 'LATTICE': case 'HOOK': case 'SHRINKWRAP': {
        if (!deform || m.object == null) break;
        // All points at once, so that the other object is worked out once.
        const names = [...new Set(list.flatMap((s) => Object.keys(s.weights ?? {})))];
        const groups = names.map((name) => ({ name, w: {} }));
        let at = 0;
        for (const s of list) { groups.forEach((g) => s.weights?.[g.name]?.forEach((w, i) => { if (w) g.w[at + i] = w; })); at += s.points.length; }
        const moved = deform(list.flatMap((s) => s.points), groups, m);
        at = 0;
        for (const s of list) { s.points = moved.slice(at, at + s.points.length); at += s.points.length; }
        break;
      }
      case 'OUTLINE': list = list.map((s) => {
        // A line becomes the line around it, as far out as the stroke was wide.
        if (s.area) return s;
        const normal = strokeNormal(s.points) ?? (Math.abs(v3.norm(v3.sub(s.points[1], s.points[0]))[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
        const half = ((s.width ?? 2) * (layer.thickness ?? 1) * 0.01) / 2;
        const side = (sign) => s.points.map((p, i, all) => v3.add(p, v3.mul(v3.norm(v3.cross(normal, v3.sub(all[Math.min(all.length - 1, i + 1)], all[Math.max(0, i - 1)]))), sign * half * (s.pressure?.[i] ?? 1))));
        const ring = [...side(1), ...side(-1).reverse()];
        return { width: m.thickness, frame: s.frame, points: [...ring, [...ring[0]]] };
      }); break;
      case 'TINT': recolour((c) => lerp3(c, m.color, m.factor)); break;
      case 'OPACITY': opacity = Math.max(0, Math.min(1, opacity * m.factor)); break;
      default:
    }
    for (const { s, points, pressure } of held ?? []) {
      if (s.points.length !== points.length) continue;
      const w = s.weights?.[m.group] ?? [];
      s.points = s.points.map((p, i) => lerp3(points[i], p, w[i] ?? 0));
      if (s.pressure) s.pressure = s.pressure.map((x, i) => pressure[i] + (x - pressure[i]) * (w[i] ?? 0));
    }
  }
  return { strokes: list.filter((s) => s.points.length > 1), color, fillColor, opacity, tint };
}

// ─────────────── sculpting

export const GP_SCULPT_TOOLS = ['SMOOTH', 'THICKNESS', 'STRENGTH', 'GRAB', 'PUSH', 'TWIST', 'PINCH', 'RANDOMIZE'];
const falloff = (d, r) => { const x = 1 - d / r; return x <= 0 ? 0 : x * x * (3 - 2 * x); };

/**
 * A sculpt brush dragged along `path` over the strokes, each point answering by how near the brush passes. Grab holds the points it first
 * touched and carries them; push moves whatever it passes. `normal`: the axis twist turns about (towards the viewer). Returns how many points moved.
 */
export function sculptStrokes(strokes, tool, path, { radius = 0.2, strength = 0.5, normal = [0, 0, 1], invert = false, seed = 1 } = {}) {
  if (!path.length) return 0;
  const sign = invert ? -1 : 1;
  let touched = 0;
  const held = tool === 'GRAB' ? strokes.map((s) => s.points.map((p) => falloff(v3.dist(p, path[0]), radius))) : null;
  const axis = v3.norm(normal);
  for (let n = 0; n < path.length; n++) {
    const c = path[n];
    const delta = n > 0 ? v3.sub(path[n], path[n - 1]) : [0, 0, 0];
    strokes.forEach((s, k) => {
      if (tool === 'GRAB') {
        if (!n) return;
        s.points = s.points.map((p, i) => { const w = held[k][i]; if (w <= 0) return p; touched++; return v3.add(p, v3.mul(delta, w)); });
        return;
      }
      // Push moves what the brush leaves from, by how far it went.
      const from = tool === 'PUSH' && n > 0 ? path[n - 1] : c;
      const weights = s.points.map((p) => falloff(v3.dist(p, from), radius) * strength);
      if (!weights.some((w) => w > 0)) return;
      touched += weights.filter((w) => w > 0).length;
      switch (tool) {
        case 'SMOOTH': {
          const was = s.points;
          s.points = was.map((p, i) => (i === 0 || i === was.length - 1 || weights[i] <= 0 ? p : v3.add(p, v3.mul(v3.sub(v3.mul(v3.add(was[i - 1], was[i + 1]), 0.5), p), weights[i]))));
          break;
        }
        case 'THICKNESS': s.pressure = valuesOf(s, 'pressure').map((x, i) => Math.max(0, Math.min(10, x + weights[i] * 0.1 * sign))); break;
        case 'STRENGTH': s.strength = valuesOf(s, 'strength').map((x, i) => Math.max(0, Math.min(1, x + weights[i] * 0.1 * sign))); break;
        case 'PUSH': s.points = s.points.map((p, i) => v3.add(p, v3.mul(delta, weights[i]))); break;
        case 'PINCH': s.points = s.points.map((p, i) => v3.add(p, v3.mul(v3.sub(c, p), weights[i] * 0.1 * sign))); break;
        case 'TWIST': s.points = s.points.map((p, i) => {
          if (weights[i] <= 0) return p;
          const angle = weights[i] * 0.1 * sign;
          const r = v3.sub(p, c);
          const along = v3.mul(axis, v3.dot(r, axis));
          const flat = v3.sub(r, along);
          const turned = v3.add(v3.mul(flat, Math.cos(angle)), v3.mul(v3.cross(axis, flat), Math.sin(angle)));
          return v3.add(v3.add(c, along), turned);
        }); break;
        case 'RANDOMIZE': s.points = s.points.map((p, i) => (weights[i] <= 0 ? p : [0, 1, 2].map((d) => p[d] + hashNoise(i + n * 31, k + seed, d) * radius * 0.1 * weights[i]))); break;
        default: throw new Error(`Unknown sculpt tool: ${tool}`);
      }
    });
  }
  return touched;
}

// ─────────────── interpolation

/** A stroke resampled to `count` points evenly along its length, its pressures and strengths with it. */
function resampleStroke(stroke, count) {
  const pts = stroke.points;
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + v3.dist(pts[i - 1], pts[i]));
  const total = along.at(-1) || 1;
  const [pressure, strength] = [valuesOf(stroke, 'pressure'), valuesOf(stroke, 'strength')];
  const out = { ...stroke, points: [], pressure: [], strength: [] };
  let j = 0;
  for (let n = 0; n < count; n++) {
    const want = (n / Math.max(1, count - 1)) * total;
    while (j + 2 < pts.length && along[j + 1] < want) j++;
    const span = along[j + 1] - along[j] || 1;
    const t = pts.length > 1 ? Math.max(0, Math.min(1, (want - along[j]) / span)) : 0;
    const k = Math.min(j + 1, pts.length - 1);
    out.points.push(lerp3(pts[j], pts[k], t));
    out.pressure.push(pressure[j] + (pressure[k] - pressure[j]) * t);
    out.strength.push(strength[j] + (strength[k] - strength[j]) * t);
  }
  return out;
}

const EASE = { LINEAR: (t) => t, EASE_IN: (t) => t * t, EASE_OUT: (t) => 1 - (1 - t) * (1 - t), EASE_IN_OUT: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)) };
export const GP_EASINGS = Object.keys(EASE);

/** The drawings either side of a frame on a keyed layer: the frames they were made at, or null. */
export function neighbourDrawings(layer, frame) {
  const frames = [...new Set(layer.strokes.map((s) => s.frame ?? 0))].sort((a, b) => a - b);
  return { before: frames.filter((f) => f < frame).at(-1) ?? null, after: frames.find((f) => f > frame) ?? null };
}

/**
 * New strokes at `frame`, part way from the drawing before it to the one after, stroke by stroke in the order they were drawn. Strokes the other
 * drawing has no partner for are left out, as in Blender. Returns the strokes made, or null when there is no drawing on both sides.
 */
export function interpolateDrawing(layer, frame, easing = 'LINEAR') {
  const { before, after } = neighbourDrawings(layer, frame);
  if (before == null || after == null) return null;
  const [a, b] = [layer.strokes.filter((s) => (s.frame ?? 0) === before), layer.strokes.filter((s) => (s.frame ?? 0) === after)];
  const t = (EASE[easing] ?? EASE.LINEAR)((frame - before) / (after - before));
  const made = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const count = Math.max(a[i].points.length, b[i].points.length, 2);
    const [p, q] = [resampleStroke(a[i], count), resampleStroke(b[i], count)];
    made.push({
      ...a[i], frame, width: (a[i].width ?? 2) + ((b[i].width ?? 2) - (a[i].width ?? 2)) * t,
      points: p.points.map((x, k) => lerp3(x, q.points[k], t)),
      pressure: p.pressure.map((x, k) => x + (q.pressure[k] - x) * t),
      strength: p.strength.map((x, k) => x + (q.strength[k] - x) * t),
    });
  }
  layer.keyed = true;
  layer.strokes = [...layer.strokes.filter((s) => (s.frame ?? 0) !== frame), ...made];
  return made;
}

// ─────────────── tools

/** Each interior point pulled towards its neighbours. */
export function smoothStroke(stroke, factor = 0.5, passes = 1) {
  for (let pass = 0; pass < passes; pass++) {
    stroke.points = stroke.points.map((p, i, all) => {
      if (i === 0 || i === all.length - 1) return p;
      return v3.add(p, v3.mul(v3.sub(v3.mul(v3.add(all[i - 1], all[i + 1]), 0.5), p), factor));
    });
  }
  return stroke;
}

/** Fewer points where they add little: Ramer-Douglas-Peucker. */
export function simplifyStroke(stroke, tolerance = 0.01) {
  const pts = stroke.points;
  const keep = new Array(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const walk = (a, b) => {
    let far = -1;
    let most = tolerance;
    const axis = v3.sub(pts[b], pts[a]);
    const length = v3.len(axis) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = v3.len(v3.cross(axis, v3.sub(pts[i], pts[a]))) / length;
      if (d > most) { most = d; far = i; }
    }
    if (far >= 0) { keep[far] = true; walk(a, far); walk(far, b); }
  };
  if (pts.length > 2) walk(0, pts.length - 1);
  Object.assign(stroke, pick(stroke, pts.map((_, i) => i).filter((i) => keep[i])));
  return stroke;
}

/** A point halfway along each segment. */
export function subdivideStroke(stroke) {
  const out = [];
  stroke.points.forEach((p, i, all) => { out.push(p); if (i + 1 < all.length) out.push(v3.mul(v3.add(p, all[i + 1]), 0.5)); });
  const between = (v) => v.flatMap((x, i) => (i + 1 < v.length ? [x, Array.isArray(x) ? x.map((y, c) => (y + v[i + 1][c]) / 2) : (x + v[i + 1]) / 2] : [x]));
  for (const key of PER_POINT) if (stroke[key]) stroke[key] = between(stroke[key]);
  if (stroke.weights) stroke.weights = Object.fromEntries(Object.entries(stroke.weights).map(([k, w]) => [k, between(w)]));
  stroke.points = out;
  return stroke;
}

/** Rubs out what is within `radius` of a point. A stroke cut in the middle becomes two. Returns how many points went. */
export function eraseAt(layer, point, radius) {
  let gone = 0;
  const next = [];
  for (const s of layer.strokes) {
    let run = [];
    s.points.forEach((p, i) => {
      if (v3.dist(p, point) <= radius) { gone++; if (run.length > 1) next.push(pick(s, run)); run = []; } else run.push(i);
    });
    if (run.length > 1) next.push(pick(s, run));
  }
  layer.strokes = next;
  return gone;
}

/** Makes a stroke longer at its ends by a share of its length, straight on; a negative share cuts it shorter. */
function lengthen(stroke, start, end) {
  const total = (p) => p.reduce((s, q, i) => (i ? s + v3.dist(q, p[i - 1]) : 0), 0);
  const length = total(stroke.points);
  const one = (share) => {
    if (share > 0) { const p = stroke.points; p[p.length - 1] = v3.add(p.at(-1), v3.mul(v3.norm(v3.sub(p.at(-1), p.at(-2))), share * length)); return; }
    let cut = -share * length;
    while (cut > 0 && stroke.points.length > 1) {
      const p = stroke.points;
      const d = v3.dist(p.at(-1), p.at(-2));
      if (d > cut) { p[p.length - 1] = lerp3(p.at(-1), p.at(-2), cut / d); return; }
      cut -= d;
      Object.assign(stroke, pick(stroke, p.slice(0, -1).map((_, i) => i)));
    }
  };
  const turn = () => Object.assign(stroke, pick(stroke, stroke.points.map((_, i) => stroke.points.length - 1 - i)));
  if (end) one(end);
  if (start && stroke.points.length > 1) { turn(); one(start); turn(); }
}

/** Colour laid on the points near a brush's path: DRAW mixes it in, BLUR evens it out, ERASE takes it off. Returns how many points changed. */
export function paintStrokes(strokes, path, { color = [1, 0, 0], radius = 0.3, strength = 0.5, mode = 'DRAW' } = {}) {
  let touched = 0;
  for (const s of strokes) {
    // A filled area has one colour, and answers inside as well as at its edge.
    if (s.area) {
      if (mode === 'DRAW' && path.some((c) => insideArea(s, c))) { s.fillColor = lerp3(s.fillColor, color, strength); touched++; }
      continue;
    }
    for (const c of path) s.points.forEach((p, i) => {
      const k = falloff(v3.dist(p, c), radius) * strength;
      if (k <= 0) return;
      s.colors ??= s.points.map(() => [...color, 0]);
      const was = s.colors[i];
      if (mode === 'ERASE') was[3] *= 1 - k;
      else if (mode === 'BLUR') { const [a, b] = [s.colors[Math.max(0, i - 1)], s.colors[Math.min(s.points.length - 1, i + 1)]]; s.colors[i] = was.map((x, n) => x + ((a[n] + b[n] + x) / 3 - x) * k); } else s.colors[i] = [...(was[3] > 0 ? lerp3(was, color, k) : color), was[3] + (1 - was[3]) * k];
      touched++;
    });
  }
  return touched;
}

/** Weights of a group laid on the points near a brush's path. */
export function weightStrokes(strokes, path, { group = 'Group', weight = 1, radius = 0.3, strength = 0.5 } = {}) {
  let touched = 0;
  for (const s of strokes) for (const c of path) s.points.forEach((p, i) => {
    const k = falloff(v3.dist(p, c), radius) * strength;
    if (k <= 0) return;
    const w = ((s.weights ??= {})[group] ??= s.points.map(() => 0));
    w[i] += (weight - w[i]) * k;
    touched++;
  });
  return touched;
}

/** Two directions along the plane across `normal`. */
const planeAxes = (normal) => { const n = v3.norm(normal); const u = v3.norm(v3.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n)); return [u, v3.cross(n, u)]; };
const insideArea = (stroke, c) => {
  const n = strokeNormal(stroke.points);
  if (!n) return false;
  const [u, v] = planeAxes(n);
  const flat = (p) => [v3.dot(p, u), v3.dot(p, v)];
  const [x, y] = flat(c);
  let inside = false;
  stroke.points.forEach((p, i, all) => { const [a, b] = [flat(p), flat(all[(i + 1) % all.length])]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside; });
  return inside;
};

/**
 * The area around a point that the visible lines close in, as a stroke to fill: seen along `normal`, on a grid, with openings up to `gap`
 * wide taken as closed. Null when the point is on a line, or nothing holds the area in.
 */
export function fillStrokes(data, frame, point, normal, { gap = 0.05, color = [0.8, 0.2, 0.1], cells = 400 } = {}) {
  const [u, v] = planeAxes(normal);
  const flat = (p) => [v3.dot(p, u), v3.dot(p, v)];
  const lines = data.layers.filter((l) => !l.hide).flatMap((l) => strokesAt(l, frame).filter((s) => !s.area).map((s) => s.points.map(flat)));
  if (!lines.length) return null;
  const all = lines.flat();
  const lo = [0, 1].map((k) => Math.min(...all.map((p) => p[k])) - gap * 2);
  const hi = [0, 1].map((k) => Math.max(...all.map((p) => p[k])) + gap * 2);
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-6) / cells;
  // A margin of two cells, so that the outside is always connected.
  const [w, h] = [0, 1].map((k) => Math.ceil((hi[k] - lo[k]) / size) + 5);
  const cell = (p) => [Math.floor((p[0] - lo[0]) / size) + 2, Math.floor((p[1] - lo[1]) / size) + 2];
  const wall = new Uint8Array(w * h);
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]) / (size * 0.5)));
    for (let k = 0; k <= n; k++) { const [x, y] = cell([0, 1].map((c) => line[i][c] + ((line[i + 1][c] - line[i][c]) * k) / n)); wall[y * w + x] = 1; }
  }
  const flood = (blocked, seeds) => {
    const got = new Uint8Array(w * h);
    const stack = seeds.filter((p) => !blocked[p]);
    for (const p of stack) got[p] = 1;
    while (stack.length) { const p = stack.pop(); const x = p % w; for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < w * h && !got[q] && !blocked[q]) { got[q] = 1; stack.push(q); } }
    return got;
  };
  // Thicker by half the gap, two banks of an opening meet.
  const grow = (from, r) => {
    if (r < 1) return from;
    const out = new Uint8Array(w * h);
    const R = Math.ceil(r);
    const disc = [];
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= r * r) disc.push([i, j]);
    for (let p = 0; p < from.length; p++) if (from[p]) { const [x, y] = [p % w, Math.floor(p / w)]; for (const [i, j] of disc) if (x + i >= 0 && y + j >= 0 && x + i < w && y + j < h) out[(y + j) * w + x + i] = 1; }
    return out;
  };
  const reach = gap / 2 / size;
  const thick = grow(wall, reach);
  const [sx, sy] = cell(flat(point));
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || wall[sy * w + sx]) return null;
  // Close to a line the thicker wall covers the point itself: start from the nearest free cell.
  let start = sy * w + sx;
  if (thick[start]) {
    const open = flood(wall, [start]);
    let best = Infinity;
    for (let p = 0; p < thick.length; p++) if (!thick[p] && open[p]) { const d = (p % w - sx) ** 2 + (Math.floor(p / w) - sy) ** 2; if (d < best) { best = d; start = p; } }
    if (best > (reach * 2 + 2) ** 2) return null;
  }
  let area = flood(thick, [start]);
  if (area[0]) return null; // it runs out to the outside
  // Back out to the lines, and over them a little, so that no seam shows between line and colour.
  area = grow(area, reach + 1);
  const outline = traceOutline(area, w, h);
  if (outline.length < 3) return null;
  const depth = v3.dot(point, v3.norm(normal));
  const n = v3.norm(normal);
  const points = outline.map(([x, y]) => { const [a, b] = [(x - 2) * size + lo[0], (y - 2) * size + lo[1]]; return v3.add(v3.add(v3.mul(u, a), v3.mul(v, b)), v3.mul(n, depth)); });
  // Steps of the grid are taken off in two halves, as the line is closed.
  const half = points.length >> 1;
  const part = (p) => simplifyStroke(smoothStroke({ points: p }, 0.5, 2), size * 0.7).points;
  const closed = [...part(points.slice(0, half + 1)), ...part([...points.slice(half), points[0]]).slice(1, -1)];
  return closed.length < 3 ? null : { points: closed, width: 0, area: true, fillColor: [...color] };
}

/** The outer border of a set of cells, as grid corners in order. */
function traceOutline(area, w, h) {
  const first = area.indexOf(1);
  if (first < 0) return [];
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && area[y * w + x] === 1;
  const start = [first % w, Math.floor(first / w)];
  // Along the edges with the cells on the left-hand side: from the first cell's upper side, going right.
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const ahead = (x, y, d) => { const right = [[x, y], [x - 1, y], [x - 1, y - 1], [x, y - 1]][d]; const left = [[x, y - 1], [x, y], [x - 1, y], [x - 1, y - 1]][d]; return [on(...left), on(...right)]; };
  let [x, y] = start;
  let d = 0;
  const out = [];
  do {
    out.push([x, y]);
    x += DIRS[d][0];
    y += DIRS[d][1];
    const [left, right] = ahead(x, y, d);
    if (left) d = (d + 3) % 4; else if (!right) d = (d + 1) % 4;
  } while ((x !== start[0] || y !== start[1] || d !== 0) && out.length < w * h * 4);
  return out;
}

/** All of it, as one mesh: for turning a drawing into ordinary geometry. */
export function gpencilToMesh(data, frame, deform = null) {
  const out = createMesh();
  for (const part of gpencilMeshes(data, frame, deform)) {
    for (const piece of [part.fills, part.lines]) {
      const base = out.verts.length;
      for (const v of piece.verts) out.verts.push(v);
      for (const f of piece.faces) out.faces.push(f.map((i) => i + base));
    }
  }
  return out;
}
