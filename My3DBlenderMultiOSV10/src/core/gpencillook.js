// How a drawing's layer looks beyond plain colour: pictures along strokes or on their dots and squares, pictures and gradients in fills. The geometry
// carries the texture's places (UVs); the look itself is told twice, as a small shader for the renderers and as a picture for the viewport, from the
// same rule.
import { v3 } from './mesh.js';

/** What a layer may say about its look, and what it is without (the plain look every drawing had before). Angles in degrees. */
export const LAYER_LOOK = {
  lineType: { def: 'LINE', options: ['LINE', 'DOTS', 'SQUARES'] },
  facing: { def: 'PLANE', options: ['PLANE', 'CAMERA'] },
  strokeStyle: { def: 'SOLID', options: ['SOLID', 'TEXTURE'] }, strokeImage: { def: null, image: true }, strokeMix: { def: 0, min: 0, max: 1, step: 0.05 }, pixelSize: { def: 100, min: 1, step: 5 },
  alignment: { def: 'PATH', options: ['PATH', 'OBJECT', 'FIXED'] }, alignmentRotation: { def: 0, min: -90, max: 90, step: 5 },
  fillStyle: { def: 'SOLID', options: ['SOLID', 'GRADIENT', 'TEXTURE'] }, gradientType: { def: 'LINEAR', options: ['LINEAR', 'RADIAL'] }, fillColor2: { def: [1, 1, 1], color: true }, fillOpacity2: { def: 1, min: 0, max: 1, step: 0.05 }, flipFill: { def: false },
  fillImage: { def: null, image: true }, fillMix: { def: 0, min: 0, max: 1, step: 0.05 }, textureOffset: { def: [-0.5, 0] }, textureScale: { def: [1, 1] }, textureAngle: { def: 0, step: 5 }, textureClamp: { def: false },
};
export const lookOf = (layer) => Object.fromEntries(Object.entries(LAYER_LOOK).map(([k, p]) => [k, layer[k] ?? p.def]));

const RAD = Math.PI / 180;
/** One picture along a stroke is this long for a pixel size of one. */
const ALONG = 500;

/** How far along the texture each point of a stroke lies. `uv`: what a texture mapping modifier left on the stroke. */
export function alongStroke(stroke, pixelSize) {
  const at = [0];
  for (let i = 1; i < stroke.points.length; i++) at.push(at[i - 1] + v3.dist(stroke.points[i - 1], stroke.points[i]));
  const t = stroke.uv;
  const total = t?.fit ? at.at(-1) || 1 : 1;
  return at.map((x) => (((x / total) * (t?.scale ?? 1) + (t?.offset ?? 0)) * ALONG) / Math.max(1e-6, pixelSize));
}

/** The side a closed line shows, whoever looks at it. */
export function ownNormal(pts) {
  let n = [0, 0, 0];
  pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; n = v3.add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); });
  return v3.len(n) > 1e-12 ? v3.norm(n) : [0, -1, 0];
}
/** Where a line from one place to another lies on a fill, in the fill's own axes, so that it goes along with the stroke: what `fillAt` keeps. */
export function fillLine(pts, a, b) {
  const n = ownNormal(pts);
  const second = pts.find((p) => v3.dist(p, pts[0]) > 1e-9) ?? pts[0];
  const x = v3.norm(v3.sub(second, pts[0]));
  const y = v3.cross(n, x);
  const flat = (p) => { const d = v3.sub(p, pts[0]); return [v3.dot(d, x), v3.dot(d, y)]; };
  const [p, q] = [flat(a), flat(b)];
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
  return long > 1e-9 ? { from: p, angle: Math.atan2(q[1] - p[1], q[0] - p[0]), scale: 1 / long } : null;
}

/** The place in the texture of each point of a filled stroke: from the first point, along the way to the second. `normal` faces the viewer. */
export function fillPlaces(stroke, normal, look) {
  const pts = stroke.points;
  if (stroke.fillAt) normal = ownNormal(pts);
  const second = pts.find((p) => v3.dist(p, pts[0]) > 1e-9) ?? pts[0];
  const x = v3.norm(v3.sub(second, pts[0]));
  const y = v3.cross(normal, x);
  const m = stroke.fillUv;
  const turn = (a, [u, v]) => [Math.cos(a) * u - Math.sin(a) * v, Math.sin(a) * u + Math.cos(a) * v];
  const angle = -look.textureAngle * RAD;
  return pts.map((p) => {
    const d = v3.sub(p, pts[0]);
    let uv = [v3.dot(d, x), v3.dot(d, y)];
    // A line drawn over the fill: the picture runs from its start to its end.
    if (stroke.fillAt) { const { from, angle: a0, scale } = stroke.fillAt; uv = turn(-a0, [uv[0] - from[0], uv[1] - from[1]]).map((c) => c * scale); }
    // A texture mapping modifier turns about (1, 1), then scales from the first point.
    if (m) uv = turn(m.rotation ?? 0, [uv[0] + 2 * (m.offset?.[0] ?? 0) - 1, uv[1] + 2 * (m.offset?.[1] ?? 0) - 1]).map((c) => (c + 1) / (m.scale || 1));
    // The layer's own turn and scale are about the middle of the picture.
    const [a, b] = turn(angle, [uv[0] + look.textureOffset[0], uv[1] + look.textureOffset[1]]);
    return [a / (look.textureScale[0] || 1) + 0.5, b / (look.textureScale[1] || 1) + 0.5];
  });
}

/** What a part of a layer is painted with besides one colour: { kind, … }, or null for plain. */
export function strokeLook(look, color) {
  if (look.strokeStyle !== 'TEXTURE' || look.strokeImage == null) return null;
  return { kind: 'IMAGE', image: look.strokeImage, mix: look.strokeMix, color, clamp: false };
}
/** A line that fades towards its sides: a share of how solid it is, by where across it (0 … 1). */
export const softAt = (soft, across) => { const t = Math.min(1, Math.max(0, (1 - Math.abs(across * 2 - 1)) / Math.max(1e-3, soft))); return t * t * (3 - 2 * t); };
export function fillLook(look, color, second) {
  if (look.fillStyle === 'TEXTURE' && look.fillImage != null) return { kind: 'IMAGE', image: look.fillImage, mix: look.fillMix, color, clamp: look.textureClamp };
  if (look.fillStyle !== 'GRADIENT') return null;
  const ends = [[...color, 1], [...second, look.fillOpacity2]];
  if (look.flipFill) ends.reverse();
  return { kind: look.gradientType, from: ends[0], to: ends[1], reach: 1 - look.fillMix };
}

/** The shader a look is for the renderers: it glows by itself, as the plain strokes do. */
/** `lit`: light falls on it, instead of it showing its colour by itself. */
export function lookNodes(look, opacity, lit = false) {
  const nodes = [{ id: 'out', type: 'OUTPUT_MATERIAL', x: 900, y: 0, values: {} }, { id: 'mix', type: 'MIX_SHADER', x: 700, y: 0, values: {} }, { id: 'clear', type: 'TRANSPARENT', x: 500, y: 80, values: {} }, { id: 'glow', type: 'EMISSION', x: 500, y: -80, values: { Strength: 1 } }, { id: 'alpha', type: 'MATH', x: 500, y: 200, values: { operation: 'MULTIPLY', B: opacity } }];
  const links = [['mix', 'Shader', 'out', 'Surface'], ['clear', 'BSDF', 'mix', 'Shader 1'], ['glow', 'Emission', 'mix', 'Shader 2'], ['alpha', 'Value', 'mix', 'Fac']];
  const node = (id, type, values = {}) => nodes.push({ id, type, x: 0, y: nodes.length * 60, values });
  const link = (...l) => links.push(l);
  if (look.kind === 'SOFT') {
    node('place', 'TEX_COORD');
    node('split', 'SEPARATE_XYZ');
    node('wide', 'MATH', { operation: 'MULTIPLY_ADD', B: 2, C: -1 });
    node('away', 'MATH', { operation: 'ABSOLUTE' });
    node('edge', 'MAP_RANGE', { 'From Min': 1, 'From Max': 1 - Math.max(1e-3, look.soft), 'To Min': 0, 'To Max': 1, interpolation: 'SMOOTHSTEP', clamp: true });
    link('place', 'UV', 'split', 'Vector');
    link('split', 'Y', 'wide', 'A');
    link('wide', 'Value', 'away', 'A');
    link('away', 'Value', 'edge', 'Value');
    nodes.find((n) => n.id === 'glow').values.Color = [...look.color];
    link('edge', 'Result', 'alpha', 'A');
  } else if (look.kind === 'IMAGE') {
    node('picture', 'TEX_IMAGE', { image: look.image, interpolation: 'Linear', extension: look.clamp ? 'EXTEND' : 'REPEAT' });
    node('tone', 'MIX_RGB', { blend: 'MIX', Fac: look.mix, B: [...look.color] });
    link('picture', 'Color', 'tone', 'A');
    link('tone', 'Result', 'glow', 'Color');
    link('picture', 'Alpha', 'alpha', 'A');
  } else {
    node('place', 'TEX_COORD');
    node('share', 'MATH', { operation: 'MULTIPLY', B: look.reach });
    node('within', 'MATH', { operation: 'MINIMUM', B: 1 });
    node('above', 'MATH', { operation: 'MAXIMUM', B: 0 });
    if (look.kind === 'RADIAL') {
      node('twice', 'VECTOR_MATH', { operation: 'MULTIPLY', B: [2, 2, 2] });
      node('flat', 'VECTOR_MATH', { operation: 'ADD', B: [-1, -1, 0] });
      node('length', 'VECTOR_MATH', { operation: 'LENGTH' });
      link('place', 'UV', 'twice', 'A');
      link('twice', 'Vector', 'flat', 'A');
      link('flat', 'Vector', 'length', 'A');
      link('length', 'Value', 'within', 'A');
    } else {
      node('split', 'SEPARATE_XYZ');
      link('place', 'UV', 'split', 'Vector');
      link('split', 'X', 'within', 'A');
    }
    link('within', 'Value', 'above', 'A');
    link('above', 'Value', 'share', 'A');
    node('tone', 'MIX_RGB', { blend: 'MIX', A: look.from.slice(0, 3), B: look.to.slice(0, 3) });
    link('share', 'Value', 'tone', 'Fac');
    link('tone', 'Result', 'glow', 'Color');
    node('fade', 'MATH', { operation: 'MULTIPLY', B: look.to[3] - look.from[3] });
    node('solid', 'MATH', { operation: 'ADD', B: look.from[3] });
    link('share', 'Value', 'fade', 'A');
    link('fade', 'Value', 'solid', 'A');
    link('solid', 'Value', 'alpha', 'A');
  }
  if (lit) { nodes.find((n) => n.id === 'glow').type = 'DIFFUSE'; links.find((l) => l[0] === 'glow')[1] = 'BSDF'; }
  return { nodes, links: links.map(([from, out, to, input]) => ({ from, out, to, in: input })) };
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toScreen = (v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055)));

/** The same look as a picture to lay on the surface: { width, height, rgba, clamp }, rows from the top, or null when its picture is not there. */
export function lookPicture(look, images) {
  const paint = (width, height, clamp, at) => {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = at(x, y); const i = (y * width + x) * 4; rgba[i] = toScreen(c[0]); rgba[i + 1] = toScreen(c[1]); rgba[i + 2] = toScreen(c[2]); rgba[i + 3] = Math.round(c[3] * 255); }
    return { width, height, rgba, clamp };
  };
  if (look.kind === 'SOFT') return paint(1, 64, true, (_, y) => [...look.color, softAt(look.soft, (y + 0.5) / 64)]);
  if (look.kind === 'IMAGE') {
    const img = images?.[look.image];
    if (!img) return null;
    if (!look.mix) return { width: img.width, height: img.height, rgba: new Uint8Array(img.rgba.buffer, img.rgba.byteOffset, img.rgba.byteLength), clamp: look.clamp };
    const line = Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
    return paint(img.width, img.height, look.clamp, (x, y) => { const i = (y * img.width + x) * 4; return [...[0, 1, 2].map((k) => line[img.rgba[i + k]] * (1 - look.mix) + look.color[k] * look.mix), img.rgba[i + 3] / 255]; });
  }
  const mix = (t) => { const s = Math.min(1, Math.max(0, t)) * look.reach; return look.from.map((a, k) => a + (look.to[k] - a) * s); };
  // The ends of the picture are the ends of the gradient: pixel centres are half a pixel in.
  if (look.kind === 'LINEAR') return paint(256, 1, true, (x) => mix((x + 0.5) / 256));
  return paint(256, 256, true, (x, y) => mix(Math.hypot((x + 0.5) / 128 - 1, (y + 0.5) / 128 - 1)));
}
