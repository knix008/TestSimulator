// Scenes rendered on both engines by gpu-compare.mjs. Each builder gets the app's core modules as one object and returns { doc, images };
// it must give the same scene each time, in Node and in the browser.

/** A small stage: a camera looking down at the origin, a lamp, a sun and a grey world. */
function stage(m, { width = 96, height = 54, samples = 64, bounces = 4, floor = true } = {}) {
  const doc = m.createDocument();
  Object.assign(doc.render, { width, height, percent: 100, samples, bounces, denoise: false, seed: 1, viewTransform: 'STANDARD' });
  doc.world.color = [0.3, 0.35, 0.4];
  const camera = m.addObject(doc, { type: 'CAMERA', name: 'Camera', location: [0, -9, 5], rotation: [62, 0, 0], data: m.defaultCamera() });
  doc.activeCamera = camera.id;
  const area = m.addObject(doc, { type: 'LIGHT', name: 'Area', location: [-3, -3, 6], rotation: [25, -20, 0], data: m.defaultLight('AREA') });
  Object.assign(area.data, { energy: 500, size: 2 });
  const sun = m.addObject(doc, { type: 'LIGHT', name: 'Sun', location: [0, 0, 8], rotation: [30, 35, 0], data: m.defaultLight('SUN') });
  Object.assign(sun.data, { energy: 1.5, color: [1, 0.9, 0.8] });
  if (floor) {
    const mat = plain(m, doc, 'Floor', { baseColor: [0.6, 0.6, 0.6], roughness: 0.8 });
    m.addObject(doc, { type: 'MESH', name: 'Floor', location: [0, 0, -1], data: m.planeMesh(16), materials: [mat.id] });
  }
  return doc;
}
function plain(m, doc, name, values = {}) {
  const mat = { ...m.defaultMaterial(name), ...values };
  doc.materials.push(mat);
  return mat;
}
/** A material with a tree: `wire(graph, add, link)` returns [node id, output] for the surface. */
function tree(m, doc, name, wire) {
  const mat = plain(m, doc, name);
  const out = m.createNode('OUTPUT_MATERIAL', 600, 0);
  const g = { kind: 'SHADER', nodes: [out], links: [] };
  const add = (type, values = {}) => { const n = m.createNode(type, 0, 0, values); g.nodes.push(n); return n; };
  const link = (from, output, to, input) => m.addLink(g, from.id, output, to.id, input);
  const end = wire(add, link, out, g);
  if (end) link(end[0], end[1], out, 'Surface');
  mat.useNodes = true;
  mat.nodes = g;
  return mat;
}
/** Spheres and cubes in rows, one for each material. */
function row(m, doc, mats, { shape = (i) => (i % 3 === 1 ? m.cubeMesh(1.5) : m.uvSphereMesh(24, 12, 0.85)), columns = 5 } = {}) {
  mats.forEach((mat, i) => {
    const object = m.addObject(doc, { type: 'MESH', name: mat.name, location: [((i % columns) - (Math.min(columns, mats.length) - 1) / 2) * 2.1, Math.floor(i / columns) * 2.4, -0.1], rotation: [0, 0, i * 17], data: shape(i), materials: [mat.id], passIndex: i + 1 });
    object.data.smooth = true;
  });
}
/** A picture of coloured blocks with some noise, and alpha. */
export function testPicture(width = 37, height = 23) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([(x * 29 + y * 7) % 256, (y * 53 + (x >> 2) * 31) % 256, ((x ^ y) * 37) % 256, 255 - ((x * y) % 90)], (y * width + x) * 4);
  return { width, height, rgba };
}

export const SCENES = {
  plain(m) {
    const doc = stage(m);
    row(m, doc, [
      plain(m, doc, 'Matte', { baseColor: [0.8, 0.2, 0.1], roughness: 1 }), plain(m, doc, 'Metal', { baseColor: [0.9, 0.7, 0.3], metallic: 1, roughness: 0.25 }),
      plain(m, doc, 'Glass', { baseColor: [0.9, 0.95, 1], transmission: 1, roughness: 0, ior: 1.45 }), plain(m, doc, 'Glow', { baseColor: [0, 0, 0], emission: [0.2, 1, 0.4], emissionStrength: 2 }), plain(m, doc, 'Gloss', { baseColor: [0.1, 0.2, 0.8], roughness: 0.15 }),
    ]);
    return { doc, images: {} };
  },
  extras(m) {
    const doc = stage(m, { bounces: 5 });
    row(m, doc, [
      plain(m, doc, 'Coat', { baseColor: [0.6, 0.05, 0.05], roughness: 0.6, coat: 1, coatRoughness: 0.05, coatTint: [1, 0.8, 0.6] }), plain(m, doc, 'Sheen', { baseColor: [0.1, 0.1, 0.3], sheen: 1, sheenTint: [1, 0.9, 0.8], sheenRoughness: 0.4 }),
      plain(m, doc, 'Skin', { baseColor: [0.8, 0.5, 0.4], subsurface: 1, subsurfaceScale: 0.2 }), plain(m, doc, 'Leaf', { baseColor: [0.3, 0.7, 0.2], translucent: 0.6 }), plain(m, doc, 'Brushed', { baseColor: [0.8, 0.8, 0.85], metallic: 1, roughness: 0.35, anisotropic: 0.9, anisotropicRotation: 0.1 }),
    ]);
    return { doc, images: {} };
  },
  lights(m) {
    const doc = stage(m, { bounces: 3 });
    doc.objects = doc.objects.filter((o) => o.type !== 'LIGHT');
    const lamp = (kind, location, extra) => Object.assign(m.addObject(doc, { type: 'LIGHT', name: kind, location, rotation: extra.rotation ?? [0, 0, 0], data: m.defaultLight(kind) }).data, extra.data);
    lamp('POINT', [-3, -2, 3], { data: { energy: 300, color: [1, 0.4, 0.3], radius: 0.3 } });
    lamp('SPOT', [3, -1, 5], { rotation: [15, 25, 0], data: { energy: 900, color: [0.4, 0.6, 1], spotSize: 60, spotBlend: 0.4 } });
    lamp('SUN', [0, 0, 5], { rotation: [40, -30, 0], data: { energy: 1, castShadow: false } });
    doc.viewLayers[0].lightGroups = [{ name: 'Warm' }, { name: 'Cold' }, { name: 'Rest' }];
    doc.objects.find((o) => o.name === 'POINT').lightGroup = 'Warm';
    doc.objects.find((o) => o.name === 'SPOT').lightGroup = 'Cold';
    doc.world.lightGroup = 'Rest';
    row(m, doc, [plain(m, doc, 'A'), plain(m, doc, 'B', { metallic: 1, roughness: 0.4 }), plain(m, doc, 'C', { emission: [1, 1, 0.5] })]);
    doc.objects.find((o) => o.name === 'C').lightGroup = 'Rest';
    return { doc, images: {} };
  },
  cameraDof(m) {
    const { doc } = SCENES.plain(m);
    const cam = doc.objects.find((o) => o.type === 'CAMERA').data;
    Object.assign(cam, { dofEnabled: true, fstop: 0.05, dofFocus: 7 });
    return { doc, images: {} };
  },
  ortho(m) {
    const { doc } = SCENES.plain(m);
    Object.assign(doc.objects.find((o) => o.type === 'CAMERA').data, { kind: 'ORTHO', orthoScale: 12 });
    doc.render.filmTransparent = true;
    doc.objects = doc.objects.filter((o) => o.name !== 'Floor');
    return { doc, images: {} };
  },
  alpha(m) {
    const doc = stage(m);
    row(m, doc, [plain(m, doc, 'Half', { alpha: 0.5, baseColor: [1, 0.1, 0.1] }), plain(m, doc, 'Faint', { alpha: 0.15, baseColor: [0.1, 1, 0.1] })]);
    return { doc, images: {} };
  },
  catcher(m) {
    const doc = stage(m, { samples: 96 });
    doc.objects.find((o) => o.name === 'Floor').shadowCatcher = true;
    doc.render.filmTransparent = true;
    row(m, doc, [plain(m, doc, 'Red', { baseColor: [0.8, 0.1, 0.1] }), plain(m, doc, 'Blue', { baseColor: [0.1, 0.1, 0.8] })]);
    return { doc, images: {} };
  },
  vertexColors(m) {
    const doc = stage(m);
    row(m, doc, [plain(m, doc, 'Painted', { baseColor: [1, 1, 1] })], { shape: () => m.gridMesh(6, 6, 2.5) });
    const object = doc.objects.at(-1);
    object.dynamicPaint = { role: 'CANVAS' };
    object.data.colors = object.data.verts.map((p) => [p[0] / 2.5 + 0.5, p[1] / 2.5 + 0.5, 0.3]);
    return { doc, images: {} };
  },
  motion(m) {
    const { doc } = SCENES.plain(m);
    doc.viewLayers[0].usePass.vector = true;
    const o = doc.objects.find((x) => x.name === 'Matte');
    o.anim = { fcurves: [{ path: 'location', index: 0, keys: [{ f: 1, v: -4 }, { f: 11, v: 6 }], mode: 'LINEAR' }] };
    return { doc, images: {} };
  },
  volumes(m) {
    const doc = stage(m, { samples: 96, bounces: 5 });
    const solid = (name, type, values, x, mesh) => {
      const mat = tree(m, doc, name, (add, link, out) => { link(add(type, values), 'Volume', out, 'Volume'); });
      mat.volumeResolution = 12;
      m.addObject(doc, { type: 'MESH', name, location: [x, 0, 0], data: mesh, materials: [mat.id] });
    };
    solid('Fog', 'VOLUME_SCATTER', { Color: [0.9, 0.9, 0.9], Density: 1.5, Anisotropy: 0.6 }, -3, m.cubeMesh(1.6));
    solid('Ink', 'VOLUME_ABSORPTION', { Color: [0.3, 0.6, 0.9], Density: 1.2 }, 0, m.cubeMesh(1.6));
    solid('Ember', 'VOLUME_PRINCIPLED', { Color: [0.7, 0.7, 0.7], Density: 1, 'Emission Color': [1, 0.4, 0.1], 'Emission Strength': 1.5 }, 3, m.uvSphereMesh(16, 8, 1));
    return { doc, images: {} };
  },
  background(m) {
    const doc = stage(m, { floor: false });
    const out = m.createNode('OUTPUT_WORLD', 600, 0);
    const bg = m.createNode('BACKGROUND', 300, 0, { Strength: 0.8 });
    const sky = m.createNode('TEX_SKY', 0, 0);
    const g = { kind: 'WORLD', nodes: [out, bg, sky], links: [] };
    m.addLink(g, sky.id, 'Color', bg.id, 'Color');
    m.addLink(g, bg.id, 'Background', out.id, 'Surface');
    Object.assign(doc.world, { useNodes: true, nodes: g });
    row(m, doc, [plain(m, doc, 'Mirror', { metallic: 1, roughness: 0.05 }), plain(m, doc, 'Matte')]);
    return { doc, images: {} };
  },
  lensShift(m) {
    const { doc } = SCENES.plain(m);
    Object.assign(doc.objects.find((o) => o.type === 'CAMERA').data, { shiftX: 0.15, shiftY: -0.1, fit: 'VERTICAL', sensorHeight: 20, dofEnabled: true, fstop: 0.03, dofFocus: 7, blades: 3, bladeTurn: 20, apertureRatio: 1.8 });
    return { doc, images: {} };
  },
  orthoDof(m) {
    const { doc } = SCENES.plain(m);
    Object.assign(doc.objects.find((o) => o.type === 'CAMERA').data, { kind: 'ORTHO', orthoScale: 11, shiftX: -0.1, shiftY: 0.1, dofEnabled: true, fstop: 1.5, dofFocus: 8, blades: 6, bladeTurn: 10 });
    return { doc, images: {} };
  },
  ...Object.fromEntries(['EQUIRECTANGULAR', 'EQUIANGULAR_CUBEMAP_FACE', 'MIRRORBALL', 'FISHEYE_EQUIDISTANT', 'FISHEYE_EQUISOLID', 'FISHEYE_LENS_POLYNOMIAL', 'CENTRAL_CYLINDRICAL'].map((panorama, i) => [`pano${panorama}`, (m) => {
    const { doc } = SCENES.plain(m);
    Object.assign(doc.render, { width: 80, height: 60, samples: 32, bounces: 2 });
    const camera = doc.objects.find((o) => o.type === 'CAMERA');
    camera.location = [0, -4, 1.5];
    camera.rotation = [75, 0, 10];
    Object.assign(camera.data, { kind: 'PANO', panorama, fisheyeFov: 150, fisheyeLens: 12, longitudeMin: -170, latitudeMax: 80, shiftX: i % 2 ? 0.05 : 0, ...(i % 3 === 0 ? { dofEnabled: true, fstop: 0.2, dofFocus: 4, blades: 5 } : {}) });
    return { doc, images: {} };
  }])),
  addMix(m) {
    const doc = stage(m, { samples: 128 });
    const two = (name, type, a, b, values = {}) => tree(m, doc, name, (add, link) => {
      const node = add(type, values);
      [a, b].forEach(([kind, v], i) => { const s = add(kind, v); link(s, m.nodeSockets(s).outputs[0].name, node, `Shader ${i + 1}`); });
      return [node, 'Shader'];
    });
    row(m, doc, [
      two('ClearGlow', 'ADD_SHADER', ['TRANSPARENT', {}], ['EMISSION', { Color: [1, 0.3, 0.1], Strength: 0.6 }]),
      two('MatteGlow', 'ADD_SHADER', ['BSDF_DIFFUSE', { Color: [0.1, 0.3, 0.6] }], ['EMISSION', { Color: [0.1, 0.5, 0.1] }]),
      two('MatteGloss', 'ADD_SHADER', ['BSDF_DIFFUSE', { Color: [0.4, 0.2, 0.2] }], ['BSDF_GLOSSY', { Color: [0.4, 0.4, 0.4], Roughness: 0.2 }]),
      two('GlassMatte', 'MIX_SHADER', ['BSDF_GLASS', { Roughness: 0.1 }], ['BSDF_DIFFUSE', { Color: [0.7, 0.1, 0.1] }], { Fac: 0.4 }),
      two('HoleMatte', 'MIX_SHADER', ['HOLDOUT', {}], ['BSDF_DIFFUSE', { Color: [0.1, 0.7, 0.1] }], { Fac: 0.7 }),
      two('ClearMatte', 'MIX_SHADER', ['TRANSPARENT', { Color: [0.9, 0.5, 0.5] }], ['BSDF_DIFFUSE', {}], { Fac: 0.3 }),
      two('ClearMetal', 'ADD_SHADER', ['TRANSPARENT', { Color: [0.5, 0.5, 0.5] }], ['BSDF_GLOSSY', { Color: [0.4, 0.4, 0.4], Roughness: 0.3 }]),
    ], { columns: 4, shape: () => m.uvSphereMesh(24, 12, 0.85) });
    doc.render.filmTransparent = true;
    return { doc, images: {} };
  },
  nested(m) {
    const doc = stage(m, { samples: 96 });
    row(m, doc, [
      tree(m, doc, 'Three', (add, link) => {
        const [a, b, c, outer, inner, fresnel] = [add('BSDF_DIFFUSE', { Color: [0.8, 0.3, 0.1] }), add('BSDF_GLOSSY', { Roughness: 0.1 }), add('BSDF_TRANSLUCENT', { Color: [0.2, 0.8, 0.2] }), add('MIX_SHADER'), add('MIX_SHADER', { Fac: 0.5 }), add('FRESNEL')];
        link(a, 'BSDF', inner, 'Shader 1'); link(c, 'BSDF', inner, 'Shader 2');
        link(inner, 'Shader', outer, 'Shader 1'); link(b, 'BSDF', outer, 'Shader 2'); link(fresnel, 'Fac', outer, 'Fac');
        return [outer, 'Shader'];
      }),
      tree(m, doc, 'Cartoon', (add, link) => {
        const [lit, rgb, ramp, glow] = [add('BSDF_DIFFUSE', { Color: [0.8, 0.8, 0.8] }), add('SHADER_TO_RGB'), add('MATH', { operation: 'GREATER_THAN', B: 0.3 }), add('EMISSION', { Strength: 0.8 })];
        link(lit, 'BSDF', rgb, 'Shader'); link(rgb, 'Color', ramp, 'A'); link(ramp, 'Value', glow, 'Color');
        return [glow, 'Emission'];
      }),
      tree(m, doc, 'Corners', (add, link) => { const [b, d] = [add('BEVEL', { Radius: 0.2, samples: 8 }), add('BSDF_GLOSSY', { Roughness: 0.3 })]; link(b, 'Normal', d, 'Normal'); return [d, 'BSDF']; }),
      tree(m, doc, 'Corner dirt', (add, link) => { const [a, d] = [add('AMBIENT_OCCLUSION', { Distance: 1 }), add('BSDF_DIFFUSE')]; link(a, 'Color', d, 'Color'); return [d, 'BSDF']; }),
    ], { shape: (i) => (i >= 2 ? m.cubeMesh(1.5) : m.uvSphereMesh(24, 12, 0.85)), columns: 4 });
    return { doc, images: {} };
  },
  shades(m) {
    const doc = stage(m, { samples: 96 });
    doc.objects.find((o) => o.name === 'Area').location = [0, 0, 8];
    const over = (name, x, wire) => m.addObject(doc, { type: 'MESH', name, location: [x, 0, 1.2], data: m.planeMesh(1.8), materials: [tree(m, doc, name, wire).id] });
    over('Sheet', -3, (add, link) => { const [k, t, d, c] = [add('MIX_SHADER'), add('TRANSPARENT'), add('BSDF_DIFFUSE', { Color: [0.8, 0.2, 0.2] }), add('TEX_CHECKER', { Scale: 4 })]; link(c, 'Fac', k, 'Fac'); link(t, 'BSDF', k, 'Shader 1'); link(d, 'BSDF', k, 'Shader 2'); return [k, 'Shader']; });
    over('Tinted', 0, (add) => [add('TRANSPARENT', { Color: [0.2, 0.9, 0.3] }), 'BSDF']);
    over('ShadowOnly', 3, (add, link) => { const [p, k, t, d] = [add('LIGHT_PATH'), add('MIX_SHADER'), add('TRANSPARENT'), add('BSDF_DIFFUSE', { Color: [0.2, 0.2, 0.9] })]; link(p, 'Is Shadow Ray', k, 'Fac'); link(d, 'BSDF', k, 'Shader 1'); link(t, 'BSDF', k, 'Shader 2'); return [k, 'Shader']; });
    return { doc, images: {} };
  },
  portal(m) {
    const doc = stage(m, { samples: 64 });
    row(m, doc, [tree(m, doc, 'Door', (add, link) => {
      const [g, move, p] = [add('GEOMETRY_INFO'), add('VECTOR_MATH', { operation: 'ADD', B: [2, 1, 0] }), add('BSDF_RAY_PORTAL', { Color: [0.9, 0.9, 1] })];
      link(g, 'Position', move, 'A'); link(move, 'Vector', p, 'Position');
      return [p, 'BSDF'];
    }), plain(m, doc, 'Red', { baseColor: [0.8, 0.1, 0.1] })]);
    return { doc, images: {} };
  },
  lampTrees(m) {
    const doc = stage(m, { bounces: 3, samples: 96 });
    doc.objects = doc.objects.filter((o) => o.type !== 'LIGHT');
    const lamp = (kind, location, rotation, data, wire) => {
      const out = m.createNode('OUTPUT_LIGHT', 300, 0);
      const g = { kind: 'LIGHT', nodes: [out], links: [] };
      const add = (type, values = {}) => { const n = m.createNode(type, 0, 0, values); g.nodes.push(n); return n; };
      const link = (from, output, to, input) => m.addLink(g, from.id, output, to.id, input);
      const glow = add('EMISSION');
      link(glow, 'Emission', out, 'Surface');
      wire(add, link, glow);
      Object.assign(m.addObject(doc, { type: 'LIGHT', name: kind, location, rotation, data: { ...m.defaultLight(kind), ...data, useNodes: true, nodes: g } }));
    };
    lamp('POINT', [-3, -2, 3], [0, 0, 0], { energy: 300, radius: 0.2 }, (add, link, glow) => link(add('BLACKBODY', { Temperature: 2500 }), 'Color', glow, 'Color'));
    lamp('SPOT', [3, -1, 5], [15, 25, 0], { energy: 900, spotSize: 70 }, (add, link, glow) => { const [p, c] = [add('GEOMETRY_INFO'), add('TEX_CHECKER', { Scale: 9, Color1: [1, 0.2, 0.2], Color2: [0.2, 0.2, 1] })]; link(p, 'Normal', c, 'Vector'); link(c, 'Color', glow, 'Color'); });
    lamp('AREA', [0, 2, 5], [-15, 0, 0], { energy: 300, size: 1.5 }, (add, link, glow) => { const f = add('LIGHT_FALLOFF', { Strength: 1, Smooth: 0.5 }); link(f, 'Quadratic', glow, 'Strength'); });
    row(m, doc, [plain(m, doc, 'A'), plain(m, doc, 'B', { metallic: 1, roughness: 0.4 }), plain(m, doc, 'C')]);
    return { doc, images: {} };
  },
  surround(m) {
    const doc = stage(m, { samples: 96 });
    doc.objects = doc.objects.filter((o) => o.type !== 'LIGHT');
    doc.images.push({ id: 'img_test', name: 'Test', dataUrl: '' });
    const out = m.createNode('OUTPUT_WORLD', 600, 0);
    const [bg, picture, path, mix, plainColour] = [m.createNode('BACKGROUND', 300, 0, { Strength: 1 }), m.createNode('TEX_ENVIRONMENT', 0, 0, { image: 'img_test' }), m.createNode('LIGHT_PATH'), m.createNode('MIX_SHADER'), m.createNode('BACKGROUND', 300, 200, { Color: [0.1, 0.1, 0.5] })];
    const g = { kind: 'WORLD', nodes: [out, bg, picture, path, mix, plainColour], links: [] };
    m.addLink(g, picture.id, 'Color', bg.id, 'Color');
    m.addLink(g, path.id, 'Is Camera Ray', mix.id, 'Fac');
    m.addLink(g, bg.id, 'Background', mix.id, 'Shader 1');
    m.addLink(g, plainColour.id, 'Background', mix.id, 'Shader 2');
    m.addLink(g, mix.id, 'Shader', out.id, 'Surface');
    Object.assign(doc.world, { useNodes: true, nodes: g });
    row(m, doc, [plain(m, doc, 'Mirror', { metallic: 1, roughness: 0.02 }), plain(m, doc, 'Matte'), plain(m, doc, 'Glass', { transmission: 1, roughness: 0.2 })]);
    return { doc, images: { img_test: testPicture() } };
  },
  skySun(m) {
    const { doc } = SCENES.background(m);
    doc.world.nodes.nodes.find((n) => n.type === 'BACKGROUND').values.Strength = 0.1;
    Object.assign(doc.world.nodes.nodes.find((n) => n.type === 'TEX_SKY').values, { sun_elevation: 0.7, sun_rotation: 1, sun_size: 0.05 });
    m.addObject(doc, { type: 'MESH', name: 'Floor', location: [0, 0, -1], data: m.planeMesh(16), materials: [plain(m, doc, 'Floor').id] });
    return { doc, images: {} };
  },
  fur(m) {
    const doc = stage(m, { samples: 96, bounces: 6 });
    const hairy = (name, wire) => {
      const mat = tree(m, doc, name, wire);
      const ball = m.addObject(doc, { type: 'MESH', name, location: [doc.objects.filter((o) => o.particles.length).length * 3 - 3, 0, 0], data: m.uvSphereMesh(12, 8, 0.6), materials: [mat.id] });
      ball.particles.push({ name: 'Hair', count: 60, frameStart: 1, frameEnd: 1, lifetime: 80, velocity: 2, randomVelocity: 0.3, gravity: 0, size: 0.4, seed: 1, kind: 'HAIR', hairLength: 0.7, hairSegments: 4, children: 0, childRadius: 0.1, renderAs: 'POINT', instanceObject: null, rootRadius: 1, tipRadius: 0.4 });
    };
    hairy('Brown', (add) => [add('BSDF_HAIR_PRINCIPLED', { Color: [0.4, 0.2, 0.08], Roughness: 0.3 }), 'BSDF']);
    hairy('Dark', (add) => [add('BSDF_HAIR_PRINCIPLED', { model: 'HUANG', Color: [0.1, 0.07, 0.05], Roughness: 0.4 }), 'BSDF']);
    hairy('Tips', (add, link) => { const [h, d, r] = [add('HAIR_INFO'), add('BSDF_DIFFUSE'), add('MIX_RGB', { Color1: [0.8, 0.1, 0.1], Color2: [0.1, 0.1, 0.9] })]; link(h, 'Intercept', r, 'Fac'); link(r, 'Color', d, 'Color'); return [d, 'BSDF']; });
    return { doc, images: {} };
  },
  film(m) {
    const doc = stage(m, { samples: 96 });
    const principled = (name, values) => tree(m, doc, name, (add) => [add('BSDF_PRINCIPLED', values), 'BSDF']);
    row(m, doc, [
      principled('Soap', { 'Base Color': [0.9, 0.9, 0.9], Transmission: 1, Roughness: 0.05, 'Thin Film Thickness': 400, 'Thin Film IOR': 1.33 }),
      principled('Anodized', { 'Base Color': [0.7, 0.7, 0.75], Metallic: 1, Roughness: 0.2, 'Thin Film Thickness': 300, 'Thin Film IOR': 1.6 }),
      principled('Rough', { 'Base Color': [0.7, 0.4, 0.2], 'Diffuse Roughness': 0.9, Specular: 0.2, 'Specular Tint': [1, 0.3, 0.3] }),
      principled('Frosted', { Transmission: 0.7, Roughness: 0.5, IOR: 1.6 }),
      principled('Candle', { 'Base Color': [0.9, 0.6, 0.4], 'Subsurface Weight': 1, 'Subsurface Scale': 0.3, 'Subsurface Anisotropy': 0.5 }),
      principled('Candle2', { 'Base Color': [0.9, 0.6, 0.4], 'Subsurface Weight': 1, 'Subsurface Scale': 0.3, subsurface_method: 'BURLEY' }),
      tree(m, doc, 'Copper', (add) => [add('BSDF_METALLIC', { fresnel_type: 'PHYSICAL_CONDUCTOR', Roughness: 0.3 }), 'BSDF']),
      tree(m, doc, 'Bumpy', (add, link) => { const [n, b, d] = [add('TEX_NOISE', { Scale: 4 }), add('BUMP', { Strength: 1, Distance: 0.2 }), add('BSDF_PRINCIPLED', { Roughness: 0.2, 'Coat Weight': 1 })]; link(n, 'Fac', b, 'Height'); link(b, 'Normal', d, 'Normal'); return [d, 'BSDF']; }),
    ], { columns: 4 });
    return { doc, images: {} };
  },
  media(m) {
    const doc = stage(m, { samples: 96, bounces: 5 });
    const volume = (name, kind, x, data, turn = 0) => m.addObject(doc, { type: 'VOLUME', name, location: [x, 0, 0], rotation: [0, 0, turn], data: { kind, density: 4, res: 12, scale: 3, threshold: 0.4, colour: [0.85, 0.85, 0.85], emission: [0, 0, 0], emissionStrength: 1, ...data } });
    volume('Ball', 'SPHERE', -3, { density: 3 });
    volume('Cloud', 'NOISE', 0, { density: 5 }, 30);
    volume('Lit', 'SPHERE', 3, { density: 1, emission: [0.8, 0.3, 0.1] });
    return { doc, images: {} };
  },
  mediaTrees(m) {
    const doc = stage(m, { samples: 96, bounces: 5 });
    const solid = (name, x, wire) => {
      const mat = tree(m, doc, name, (add, link, out) => { const [n, o] = wire(add, link); link(n, o, out, 'Volume'); });
      mat.volumeResolution = 12;
      m.addObject(doc, { type: 'MESH', name, location: [x, 0, 0], rotation: [0, 0, 20], data: m.cubeMesh(1.6), materials: [mat.id] });
    };
    solid('Patchy', -3, (add, link) => { const [n, k, v] = [add('TEX_NOISE', { Scale: 2 }), add('MATH', { operation: 'MULTIPLY', B: 3 }), add('VOLUME_SCATTER', { Color: [0.9, 0.7, 0.5] })]; link(n, 'Fac', k, 'A'); link(k, 'Value', v, 'Density'); return [v, 'Volume']; });
    solid('Drops', 0, (add) => [add('VOLUME_SCATTER', { Color: [0.9, 0.9, 0.9], Density: 1.5, phase: 'RAYLEIGH' }), 'Volume']);
    solid('Both', 3, (add, link) => { const [a, b, c] = [add('VOLUME_SCATTER', { Color: [0.8, 0.8, 0.8], Density: 1, Anisotropy: 0.5 }), add('VOLUME_ABSORPTION', { Color: [0.2, 0.5, 0.9], Density: 1 }), add('ADD_SHADER')]; link(a, 'Volume', c, 'Shader 1'); link(b, 'Volume', c, 'Shader 2'); return [c, 'Shader']; });
    return { doc, images: {} };
  },
  mist(m) {
    const doc = stage(m, { samples: 96, bounces: 4 });
    const g = m.defaultWorldGraph([0.3, 0.35, 0.4], 1);
    const fog = m.createNode('VOLUME_SCATTER', 0, 200, { Color: [0.9, 0.9, 0.9], Density: 0.04, Anisotropy: 0.3 });
    g.nodes.push(fog);
    m.addLink(g, fog.id, 'Volume', g.nodes.find((n) => n.type === 'OUTPUT_WORLD').id, 'Volume');
    Object.assign(doc.world, { useNodes: true, nodes: g });
    row(m, doc, [plain(m, doc, 'Red', { baseColor: [0.8, 0.1, 0.1] }), plain(m, doc, 'Metal', { metallic: 1, roughness: 0.2 })]);
    return { doc, images: {} };
  },
  named(m) {
    const doc = stage(m, { samples: 16 });
    doc.viewLayers[0].aovs = [{ name: 'Where', type: 'COLOR' }, { name: 'Noise', type: 'VALUE' }];
    const mat = tree(m, doc, 'Marked', (add, link) => {
      const [g, n, a, b, d] = [add('GEOMETRY_INFO'), add('TEX_NOISE', { Scale: 2 }), add('OUTPUT_AOV', { name: 'Where' }), add('OUTPUT_AOV', { name: 'Noise' }), add('BSDF_DIFFUSE')];
      link(g, 'Position', a, 'Color'); link(n, 'Fac', b, 'Value');
      return [d, 'BSDF'];
    });
    row(m, doc, [mat, plain(m, doc, 'Plain')]);
    return { doc, images: {} };
  },
  groupsMuted(m) {
    const doc = stage(m, { samples: 32 });
    const grouped = tree(m, doc, 'Grouped', (add, link, out, g) => {
      const [n, k, d] = [add('TEX_NOISE', { Scale: 3 }), add('MIX_RGB', { Color1: [0.9, 0.2, 0.1], Color2: [0.1, 0.3, 0.9] }), add('BSDF_DIFFUSE')];
      link(n, 'Fac', k, 'Fac'); link(k, 'Color', d, 'Color'); link(d, 'BSDF', out, 'Surface');
      m.makeGroup(g, [n.id, k.id], 'Mixer', 'grp_compare');
    });
    const bypassed = tree(m, doc, 'Bypassed', (add, link) => {
      const [c, invert, dot, frame, d] = [add('TEX_CHECKER', { Scale: 3, Color1: [0.9, 0.8, 0.1], Color2: [0.1, 0.4, 0.2] }), add('INVERT'), add('REROUTE'), add('FRAME'), add('BSDF_DIFFUSE')];
      link(c, 'Color', invert, 'Color'); link(invert, 'Color', dot, 'Input'); link(dot, 'Output', d, 'Color');
      invert.muted = true;
      void frame;
      return [d, 'BSDF'];
    });
    row(m, doc, [grouped, bypassed]);
    return { doc, images: {} };
  },
  scripts(m) {
    const doc = stage(m, { samples: 8 });
    const script = (name, source, values = {}) => tree(m, doc, name, (add, link) => { const [s, d] = [add('SCRIPT_OSL', { source, ...values }), add('BSDF_DIFFUSE')]; link(s, m.nodeSockets(s).outputs[0].name, d, 'Color'); return [d, 'BSDF']; });
    row(m, doc, [
      script('Bands', 'shader bands(float Scale = 4, output color C = 0) { int k = (int) floor(P[0] * Scale) % 3; float t = 7 / 2; C = k == 0 ? color(1, 0.2, 0.1) : k == 1 ? color(0.1, t / 4, 0.1) : color(0.1, 0.2, 1); }'),
      script('Sum', 'shader sum(int Octaves = 4, output color C = 0) { float a = 0.5; point p = P * 2; for (int i = 0; i < Octaves; i++) { C += a * noise(p); p *= 2.0; a /= 2; } C = clamp(C, 0, 1); }'),
      script('Faces', 'shader faces(normal Nn = N, output color C = 0) { C = 0.5 + 0.5 * normalize(Nn); if (C.x > 0.6 && !(C.y < 0.3)) C[2] = smoothstep(0, 1, u); else C.z = mix(0.1, 0.9, v); }'),
      script('Cells', 'shader cells(output color C = 0) { color a = cellnoise(P * 3); C = a * (float) snoise(P * 2, 0.5) + 0.3; C = max(C, 0); }'),
      script('Loops', 'shader loops(output float C = 0) { int n = 0; while (n < 40) { n++; if (n % 2 == 1) continue; C += sin(n * P[0]) / n; if (C > 1.5) break; } C = abs(C) * 0.5 + 0.1 * fmod(u * 5, 1); }'),
    ]);
    return { doc, images: {} };
  },
  empty(m) {
    const doc = stage(m, { floor: false, samples: 4 });
    return { doc, images: {} };
  },
};

// ─────────────── every node

const SKIP = new Set(['OUTPUT_MATERIAL', 'OUTPUT_WORLD', 'OUTPUT_AOV', 'GROUP', 'NG_INPUT', 'NG_OUTPUT', 'OUTPUT_LIGHT', 'OUTPUT_LINESTYLE', 'REROUTE']);
/** Nodes that cast dice: only their means can be compared. */
export const CHANCE = /^(AMBIENT_OCCLUSION|BEVEL)\./;
/** Things to feed inputs with, so that a node's answer changes from place to place. */
const FEED = { VALUE: ['X', 'Y', 'Z'] };

/**
 * One material for each node type that gives a colour, a value or a vector, and one for each choice of each of its menus; its answer goes into Base
 * Color, whose pass holds it. Shaders go straight to the output. Returns [{ type, label, build(doc) → material, shader }].
 */
export function nodeCases(m, { kinds = ['SHADER'] } = {}) {
  const cases = [];
  for (const [type, spec] of Object.entries(m.NODE_TYPES)) {
    if (SKIP.has(type) || spec.output || !spec.kinds.some((k) => kinds.includes(k))) continue;
    const settings = [{}];
    for (const [key, list] of Object.entries(spec.options ?? {})) for (const value of typeof list === 'function' ? [] : list) if (value !== spec.props?.[key]) settings.push({ [key]: value });
    for (const values of settings) {
      const sockets = m.nodeSockets(m.createNode(type, 0, 0, values));
      const choice = Object.values(values).join('');
      for (const socket of sockets.outputs) {
        if (socket.type === 'VOLUME' || /Volume/.test(socket.name)) continue;
        const shader = socket.type === 'SHADER';
        if (!shader && !['COLOR', 'VALUE', 'VECTOR'].includes(socket.type)) continue;
        cases.push({
          type, shader, label: `${type}${choice ? `.${choice}` : ''}.${socket.name}`,
          build: (doc) => tree(m, doc, `${type}${choice ? `.${choice}` : ''}.${socket.name}`, (add, link) => {
            const node = add(type, { ...values, ...(['image' in (spec.props ?? {})].includes(true) ? { image: 'img_test' } : {}), ...(type === 'ATTRIBUTE' || type === 'NAMED_ATTRIBUTE' ? { name: 'weight' } : {}) });
            const place = add('TEX_COORD');
            const split = add('SEPARATE_XYZ');
            // A hash of the place must be given the very same numbers on both sides.
            const steps = type === 'TEX_WHITE_NOISE' ? add('VECTOR_MATH', { operation: 'SNAP', B: [0.25, 0.25, 0.25] }) : null;
            if (steps) link(place, 'Object', steps, 'A');
            link(place, 'Object', split, 'Vector');
            // Fractions of the place, so that numbers stay in the range each input is meant for.
            let turn = 0;
            for (const input of m.nodeSockets(node).inputs) {
              if (input.type === 'VALUE' && turn < 2 && /^(A|B|Fac|Value|X|Y|Z|Height|Hue|W|Red|Green|Blue|Wavelength|Temperature)$/.test(input.name)) {
                const range = add('MAP_RANGE', { 'From Min': -3, 'From Max': 3, 'To Min': input.name === 'Wavelength' ? 380 : input.name === 'Temperature' ? 1000 : 0.05, 'To Max': input.name === 'Wavelength' ? 720 : input.name === 'Temperature' ? 12000 : 0.95 });
                link(split, FEED.VALUE[turn++ % 3], range, 'Value');
                link(range, 'Result', node, input.name);
              } else if (input.type === 'COLOR' && /^(A|Color|Image|Input|Base Color)$/.test(input.name) && !shader) {
                const noise = add('TEX_NOISE', { Scale: 1.5, Detail: 1 });
                link(noise, 'Color', node, input.name);
              } else if (input.type === 'VECTOR' && /^(Vector|A)$/.test(input.name)) link(steps ?? place, steps ? 'Vector' : 'Object', node, input.name);
            }
            if (shader) return [node, socket.name];
            const bsdf = add('BSDF_DIFFUSE');
            link(node, socket.name, bsdf, 'Color');
            return [bsdf, 'BSDF'];
          }),
        });
      }
    }
  }
  return cases;
}

/** A scene of up to twenty of those materials, each on its own shape. */
export function caseScene(m, cases, { shader = false, samples = shader ? 48 : 2 } = {}) {
  const doc = stage(m, { width: 160, height: 90, samples, bounces: shader ? 4 : 1 });
  doc.images.push({ id: 'img_test', name: 'Test', dataUrl: '' });
  const camera = doc.objects.find((o) => o.type === 'CAMERA');
  camera.location = [0, -9, 9];
  camera.rotation = [48, 0, 0];
  const mats = cases.map((c) => c.build(doc));
  row(m, doc, mats);
  for (const o of doc.objects) if (o.type === 'MESH' && o.name !== 'Floor') {
    o.data.attributes = { weight: o.data.verts.map((p) => p[0] * 0.3 + 0.5) };
    o.data.colors ??= o.data.verts.map((p) => [p[0] * 0.3 + 0.5, p[1] * 0.3 + 0.5, p[2] * 0.3 + 0.5]);
  }
  return { doc, images: { img_test: testPicture() } };
}
