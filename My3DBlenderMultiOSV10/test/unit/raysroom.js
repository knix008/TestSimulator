// A room with a mirror, a box of rough glass, one that glows, a flat lamp and a round one; and what is changed in it to look at each kind of ray. The same
// rooms drawn by the reference are in rays.reference.json: pictures of 48 × 32 as means over blocks of 8 × 8.
import { addObject, createDocument, defaultLight, defaultMaterial } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { setMeetsRay } from '../../src/core/rays.js';
import { placeObject, setLayerFlag } from '../../src/core/viewlayers.js';

export function room({ rough = 0.2 } = {}) {
  const doc = createDocument();
  const mat = (type, values, kind = 'Surface') => {
    const m = { ...defaultMaterial(type), useNodes: true };
    const n = createNode(type, 0, 0, values);
    const o = createNode('OUTPUT_MATERIAL', 300, 0);
    m.nodes = { kind: 'SHADER', nodes: [n, o], links: [] };
    addLink(m.nodes, n.id, kind === 'Volume' ? 'Volume' : type === 'EMISSION' ? 'Emission' : 'BSDF', o.id, kind);
    doc.materials.push(m);
    return m.id;
  };
  const box = (name, location, scale, m) => addObject(doc, { type: 'MESH', name, location, scale, data: cubeMesh(1), materials: [m] });
  const dull = (color) => mat('BSDF_DIFFUSE', { Color: color });
  const lamp = (name, kind, location, data) => addObject(doc, { type: 'LIGHT', name, location, data: { ...defaultLight(kind), ...data } });
  const s = {
    doc, box, dull, lamp,
    floor: box('Floor', [0, 0, -0.05], [8, 8, 0.1], dull([0.8, 0.8, 0.8])),
    wall: box('Wall', [0, 2, 1.52], [5, 0.1, 3], mat('BSDF_GLOSSY', { Color: [0.9, 0.9, 0.9], Roughness: rough })),
    a: box('A', [-1.2, 0, 0.52], [1, 1, 1], dull([0.8, 0.2, 0.1])),
    g: box('G', [1.2, 0, 0.52], [1, 1, 1], mat('BSDF_GLASS', { Color: [1, 1, 1], Roughness: 0.2, IOR: 1.3 })),
    glow: box('Glow', [0, -1.5, 0.4], [0.3, 0.3, 0.3], mat('EMISSION', { Color: [0.2, 1, 0.3], Strength: 3 })),
    disk: lamp('Disk', 'AREA', [0.5, 0, 3], { energy: 60, shape: 'DISK', size: 2 }),
    ball: lamp('Ball', 'POINT', [-2, -0.5, 2.2], { energy: 30, radius: 0.4, softFalloff: false }),
    cam: addObject(doc, { type: 'CAMERA', name: 'Cam', location: [0, -6, 3], rotation: [68, 0, 0], data: { kind: 'PERSP', lens: 40, sensor: 36, clipStart: 0.1, clipEnd: 100 } }),
    fog: () => { s.mist = box('Fog', [0, 0, 1.02], [5, 3, 2], mat('VOLUME_SCATTER', { Color: [0.9, 0.9, 0.9], Density: 0.25, Anisotropy: 0.3 }, 'Volume')); },
    link: (o, kind, objects, state = 'INCLUDE') => { doc.lightCollections.push({ id: kind, name: kind, items: objects.map((x) => ({ object: x.id, state })) }); (o.lightLinking ??= {})[kind] = kind; },
  };
  doc.activeCamera = s.cam.id;
  Object.assign(doc.world, { color: [0, 0, 0], strength: 0, useNodes: false });
  Object.assign(doc.render, { width: 48, height: 32, percent: 100, filmTransparent: true, bounces: 5, clampDirect: 0, clampIndirect: 0 });
  return s;
}
const off = (kind, ...objects) => { for (const o of objects) setMeetsRay(o, kind, false); };
const lamps = (s, fn) => { fn(s.disk.data); fn(s.ball.data); };
const above = (s) => { s.a.location = [0.5, 0.6, 1.9]; };
const gone = (s, ...objects) => { s.doc.objects = s.doc.objects.filter((o) => !objects.includes(o)); };
const materialOf = (s, o) => s.doc.materials.find((m) => m.id === o.materials[0]);
/** No lamps: only something small and bright in the air. */
const speck = (s, sampling, strength = 75) => {
  gone(s, s.disk, s.ball);
  Object.assign(s.glow, { scale: [0.06, 0.06, 0.06], location: [0, -0.6, 1.6] });
  const m = materialOf(s, s.glow);
  m.emissionSampling = sampling;
  m.nodes.nodes[0].values.Strength = strength;
  setMeetsRay(s.glow, 'camera', false);
};
/** A closed room with a window, light only from outside; `portal`: the side of the light that shows the way in. */
const cell = (s, portal = 0) => {
  gone(s, s.disk, s.ball, s.glow);
  const w = s.dull([0.8, 0.8, 0.8]);
  for (const [name, at, size] of [['Top', [0, -3, 3.05], [6, 12, 0.1]], ['Right', [3.05, -3, 1.5], [0.1, 12, 3]], ['Front', [0, -8, 1.5], [6, 0.1, 3]], ['Back', [0, 2.1, 1.5], [6, 0.1, 3]],
    ['L1', [-3.05, -4.75, 1.5], [0.1, 8.5, 3]], ['L2', [-3.05, 1.25, 1.5], [0.1, 1.5, 3]], ['L3', [-3.05, 0, 0.5], [0.1, 1, 1]], ['L4', [-3.05, 0, 2.5], [0.1, 1, 1]]]) s.box(name, at, size, w);
  s.floor.scale = [8, 18, 0.1];
  Object.assign(s.doc.world, { color: [0.6, 0.8, 1], strength: 10 });
  if (portal) s.lamp('Portal', 'AREA', [-3.05, 0, 1.5], { energy: 100, size: portal, portal: true }).rotation = [0, -90, 0];
};
const hole = (s, o) => { s.doc.collections.push({ id: 'H', name: 'H', parent: 'col_root', hide: false, exclude: false }); placeObject(o, ['H']); setLayerFlag(s.doc, 'H', 'holdout', true); };
/** name → [what it shows, the change, the roughness of the mirror] */
export const ROOMS = {
  plain: ['Lamps are sampled and met by rays, each counted once', () => {}],
  soft: ['A lamp with a soft falloff', (s) => { s.ball.data.softFalloff = true; }],
  mirror: ['A perfect mirror shows the lamps', () => {}, 0],
  box_camera: ['A box the camera does not see', (s) => off('camera', s.a)],
  box_diffuse: ['A box light thrown about evenly does not meet', (s) => off('diffuse', s.a)],
  box_glossy: ['A box mirrors do not show', (s) => off('glossy', s.a)],
  box_transmission: ['A box not seen through glass', (s) => off('transmission', s.a)],
  box_shadow: ['A box without a shadow', (s) => off('shadow', s.a)],
  glow_transmission: ['What glows, not seen through glass', (s) => off('transmission', s.glow)],
  glass_shadow: ['Glass without a shadow', (s) => off('shadow', s.g)],
  lamps_diffuse: ['Lamps for mirrors and glass alone', (s) => off('diffuse', s.disk, s.ball)],
  lamps_glossy: ['Lamps without highlights', (s) => off('glossy', s.disk, s.ball)],
  lamps_transmission: ['Lamps that do not shine through glass', (s) => off('transmission', s.disk, s.ball)],
  lamps_seen: ['Lamps the camera sees', (s) => { for (const l of [s.disk, s.ball]) setMeetsRay(l, 'camera', true); s.disk.location = [1.6, 1, 2.6]; s.disk.rotation = [(-1.2 * 180) / Math.PI, 0, 0]; }],
  bounces0: ['Lamps that light only what is seen first', (s) => lamps(s, (d) => { d.maxBounces = 0; })],
  no_mis: ['Lamps no ray meets, in a rough mirror', (s) => lamps(s, (d) => { d.multipleImportance = false; })],
  no_mis_mirror: ['Lamps no ray meets, in a perfect mirror', (s) => lamps(s, (d) => { d.multipleImportance = false; }), 0],
  no_shadow: ['A lamp that throws no shadow', (s) => { s.disk.data.castShadow = false; }],
  receive: ['A lamp that shines on two things only', (s) => s.link(s.disk, 'receivers', [s.a, s.wall])],
  block: ['A lamp one box does not stop', (s) => s.link(s.disk, 'blockers', [s.a], 'EXCLUDE')],
  blocked_mirror: ['The mirror shows a lamp through the box that does not stop it', (s) => { above(s); s.link(s.disk, 'blockers', [s.a], 'EXCLUDE'); }, 0],
  unblocked_mirror: ['The same box in front of the lamp', above, 0],
  spread: ['A rectangle with a narrow spread', (s) => Object.assign(s.disk.data, { shape: 'RECTANGLE', size: 2, sizeY: 1, spread: 90 })],
  spot_sun: ['A spot and a wide sun in a perfect mirror', (s) => {
    Object.assign(s.ball.data, { kind: 'SPOT', spotSize: (1.6 * 180) / Math.PI, spotBlend: 0.4 });
    s.ball.rotation = [(0.9 * 180) / Math.PI, 0, (-0.6 * 180) / Math.PI];
    Object.assign(s.disk.data, { kind: 'SUN', energy: 1.5, radius: 0.3 });
    s.disk.rotation = [(-0.9 * 180) / Math.PI, 0, (0.2 * 180) / Math.PI];
  }, 0],
  fog_plain: ['Fog', (s) => s.fog()],
  fog_camera: ['Fog the camera does not see', (s) => { s.fog(); off('camera', s.mist); }],
  fog_shadow: ['Fog without a shadow', (s) => { s.fog(); off('shadow', s.mist); }],
  fog_diffuse: ['Fog light thrown about evenly does not meet', (s) => { s.fog(); off('diffuse', s.mist); }],
  fog_glossy: ['Fog mirrors do not show', (s) => { s.fog(); off('glossy', s.mist); }],
  fog_volume_scatter: ['Fog that light in fog does not meet', (s) => { s.fog(); off('volume', s.mist); }],
  fog_lamps: ['A lamp that does not light fog', (s) => { s.fog(); off('volume', s.disk); }],
  fog_bounces0: ['Lamps that light only what is seen first, in fog', (s) => { s.fog(); lamps(s, (d) => { d.maxBounces = 0; }); }],
  fog_receive: ['A lamp that shines on fog and a box only', (s) => { s.fog(); s.link(s.disk, 'receivers', [s.mist, s.a]); }],
  small_auto: ['Something small that glows, looked for', (s) => speck(s, 'AUTO')],
  small_none: ['The same, found by chance alone', (s) => speck(s, 'NONE')],
  small_front: ['Its front looked for', (s) => speck(s, 'FRONT')],
  small_back: ['Its inside looked for, which nothing sees', (s) => speck(s, 'BACK')],
  small_mirror: ['Seen in a perfect mirror', (s) => speck(s, 'AUTO'), 0],
  small_fog: ['In fog', (s) => { speck(s, 'AUTO'); s.fog(); }],
  small_off: ['What light thrown about evenly does not meet is not looked for', (s) => { speck(s, 'AUTO'); off('diffuse', s.glow); }],
  fog_hole: ['Fog held out stays fog', (s) => { s.fog(); hole(s, s.mist); }],
  fog_hole_solid: ['A box held out, in fog', (s) => { s.fog(); hole(s, s.a); }],
  window: ['A room with a window', (s) => cell(s)],
  window_portal: ['A portal in the window', (s) => cell(s, 1)],
  window_small_portal: ['A portal smaller than the window', (s) => cell(s, 0.5)],
};
export function roomOf(name) { const [, set, rough] = ROOMS[name]; const s = room({ rough }); set(s); return s; }
/** Means over blocks of n × n pixels, the top row first. */
export function blocksOf({ data, width, height }, n = 8) {
  const out = [];
  for (let by = 0; by < height / n; by++) for (let bx = 0; bx < width / n; bx++) {
    const c = [0, 0, 0, 0];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let k = 0; k < 4; k++) c[k] += data[((by * n + y) * width + bx * n + x) * 4 + k] / (n * n);
    out.push(c);
  }
  return out;
}
/** How far two lists of blocks lie apart: the share of all light that is elsewhere, the share there is too much or too little, the largest difference of a cover. */
export function apart(mine, want) {
  const sum = (list, f) => list.reduce((s, c, i) => s + [0, 1, 2].reduce((t, k) => t + f(c[k], i, k), 0), 0);
  const all = sum(want, (x) => x);
  return { off: sum(mine, (x, i, k) => Math.abs(x - want[i][k])) / all, more: sum(mine, (x) => x) / all - 1, alpha: Math.max(...mine.map((c, i) => Math.abs(c[3] - want[i][3]))) };
}
