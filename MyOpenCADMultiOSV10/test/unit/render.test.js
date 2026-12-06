// Render workbench (no GPU): the BVH against brute force, material presets, the sky model, environment maps and
// their file round trip, the lights in the path tracer's layout, cameras, a document's scene exported to the
// renderer's buffers, and the texture projections (face coordinates, box, cylinder, sphere, plane).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { typeOf } from '../../src/core/types.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { buildBVH, intersectBVH, intersectBrute, validateBVH } from '../../src/view/pt/bvh.js';
import { parseHdr, writeHdr } from '../../src/view/pt/env.js';
import { packScene, shaderFeatures } from '../../src/view/pt/pathtracer.js';
import { faceFrames, projectionUvs, PROJECTIONS } from '../../src/view/pt/projection.js';
import { normalizeRenderSettings } from '../../src/view/render.js';
import { packMaterials, MATERIAL_FLOATS } from '../../src/view/pt/appearance.js';
import { Scene as ViewScene } from '../../src/view/scene.js';
import {
  RENDER_PRESETS, VALUE_PRESETS, presetProps, lookOfRenderMaterial, lookOfMaterial, lookProblems, skyModel, skyRadiance, sunIrradiance, airMass, projectSun,
  skyMap, colorMap, gradientMap, downsampleMap, mapFromRgba, mapMean, scaledMap, envCdf, projectEnvironment, projectSettings, tracerLightList, lightSpec,
  POWER_SCALE, cameraSpec, turntableCamera, collectScene, sceneBuffers, boxCentre, lightGizmo,
} from '../../src/wb/render-lib.js';
import { propsFromLibrary } from '../../src/wb/material.js';

before(async () => { await loadKernel(); });

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
function rng(seed = 7) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

// ───────────────────────── BVH

test('BVH: every ray finds the same closest hit as testing every triangle', () => {
  const r = rng(11);
  const n = 600;
  const positions = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    const c = [r() * 200 - 100, r() * 200 - 100, r() * 200 - 100];
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) positions[t * 9 + k * 3 + a] = c[a] + (r() - 0.5) * 18;
  }
  const bvh = buildBVH(positions);
  const check = validateBVH(bvh, positions);
  assert.ok(check.ok, check.problems.join('; '));
  assert.ok(check.depth < 64, `stack depth ${check.depth}`);
  assert.equal(bvh.order.length, n);
  assert.deepEqual([...bvh.order].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), 'every triangle in exactly one leaf');
  let hits = 0;
  for (let i = 0; i < 400; i++) {
    const ro = [r() * 400 - 200, r() * 400 - 200, r() * 400 - 200];
    const target = [r() * 160 - 80, r() * 160 - 80, r() * 160 - 80];
    const d = target.map((v, k) => v - ro[k]); const l = Math.hypot(...d); const rd = d.map((v) => v / l);
    const a = intersectBVH(bvh, positions, ro, rd);
    const b = intersectBrute(positions, ro, rd);
    assert.equal(Boolean(a), Boolean(b), `ray ${i}: hit or miss`);
    if (a) { hits++; near(a.t, b.t, 1e-3, `ray ${i} distance`); }
  }
  assert.ok(hits > 100, `enough rays hit (${hits})`);
});

test('BVH: a ray limit (tMax) and rays that miss the bounds', () => {
  const positions = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 5, 10, 0, 5, 0, 10, 5]);
  const bvh = buildBVH(positions);
  const down = intersectBVH(bvh, positions, [1, 1, 20], [0, 0, -1]);
  near(down.t, 15, 1e-5, 'the upper triangle first');
  assert.equal(intersectBVH(bvh, positions, [1, 1, 20], [0, 0, -1], 10), null, 'nothing before tMax');
  assert.equal(intersectBVH(bvh, positions, [50, 50, 20], [0, 0, -1]), null, 'outside the bounds');
});

// ───────────────────────── materials

test('every render material preset gives a valid look of the right kind', () => {
  for (const id of VALUE_PRESETS) {
    const a = lookOfRenderMaterial({ Preset: id, Color: RENDER_PRESETS[id].color });
    assert.deepEqual(lookProblems(a), [], id);
    assert.ok(RENDER_PRESETS[id].ko && RENDER_PRESETS[id].en, `${id} names`);
  }
  assert.equal(lookOfRenderMaterial({ Preset: 'glass' }).transmission, 1);
  assert.equal(lookOfRenderMaterial({ Preset: 'glass' }).class, 'glass');
  assert.equal(lookOfRenderMaterial({ Preset: 'polishedMetal' }).metalness, 1);
  assert.ok(lookOfRenderMaterial({ Preset: 'polishedMetal' }).roughness < lookOfRenderMaterial({ Preset: 'brushedMetal' }).roughness);
  assert.equal(lookOfRenderMaterial({ Preset: 'brushedMetal' }).texture, 'brushed');
  assert.equal(lookOfRenderMaterial({ Preset: 'wood' }).texture, 'wood');
  assert.ok(lookOfRenderMaterial({ Preset: 'glossyPaint' }).clearcoat > 0.5);
  assert.ok(lookOfRenderMaterial({ Preset: 'mattePaint' }).roughness > 0.7);
  assert.ok(lookOfRenderMaterial({ Preset: 'rubber' }).roughness > 0.85);
  // Custom values, emission, the object's own colour, a picture texture.
  const c = lookOfRenderMaterial({ Preset: 'custom', Color: '#336699', Metallic: 40, Roughness: 20, Transmission: 0, IOR: 1.7, Clearcoat: 50, EmissionColor: '#ff8800', EmissionStrength: 5, TextureScale: 2, TextureData: 'data:image/png;base64,AAAA' });
  assert.deepEqual(lookProblems(c), []);
  assert.deepEqual([c.color, c.metalness, c.roughness, c.ior, c.clearcoat, c.emissive, c.emissiveIntensity, c.texture, c.textureScale], ['#336699', 0.4, 0.2, 1.7, 0.5, '#ff8800', 5, 'image', 2]);
  assert.equal(lookOfRenderMaterial({ Preset: 'plastic', UseObjectColor: true, Color: '#000000' }, { objectColor: '#aa0000' }).color, '#aa0000');
  // Out-of-range values are clamped.
  assert.deepEqual(lookProblems(lookOfRenderMaterial({ Preset: 'custom', Metallic: 500, Roughness: -3, IOR: 9, Color: 'bad' })), []);
  // Every preset's props are the values the look uses.
  for (const id of VALUE_PRESETS) {
    const p = presetProps(id, { withColor: true });
    const a = lookOfRenderMaterial({ Preset: 'custom', ...p });
    const b = lookOfRenderMaterial({ Preset: id, Color: p.Color });
    for (const k of ['metalness', 'roughness', 'transmission', 'ior', 'clearcoat', 'texture', 'color']) assert.equal(a[k], b[k], `${id}.${k}`);
  }
});

test('a Material-workbench material gives the look: metals, glass, wood', () => {
  const steel = lookOfMaterial(propsFromLibrary('steel-1020'));
  assert.equal(steel.class, 'metal');
  assert.deepEqual(lookProblems(steel), []);
  const glass = lookOfMaterial(propsFromLibrary('glass'));
  assert.equal(glass.transmission, 1);
  assert.equal(lookOfMaterial(propsFromLibrary('oak')).texture, 'wood');
  assert.equal(lookOfMaterial({ ...propsFromLibrary('abs'), Transparency: 0 }).metalness, 0);
});

test('packing looks for the GPU: floats per material, pictures as layers', () => {
  const looks = [lookOfRenderMaterial({ Preset: 'plastic' }), lookOfRenderMaterial({ Preset: 'custom', TextureData: 'data:image/png;base64,QQ==' }), lookOfRenderMaterial({ Preset: 'custom', TextureData: 'data:image/png;base64,QQ==' })];
  const { data, images } = packMaterials(looks);
  assert.equal(data.length, looks.length * MATERIAL_FLOATS);
  assert.equal(images.length, 1, 'one picture shared');
  assert.equal(data[MATERIAL_FLOATS + 16], 0, 'the picture is layer 0');
  assert.equal(data[16], -1, 'no picture: layer -1');
});

// ───────────────────────── sky and sun

test('sky model: blue zenith, bright near the sun, brighter with a higher sun, dark at night', () => {
  const sunHigh = projectSun({ SunMode: 'angles', SunAzimuth: 180, SunElevation: 60 }).dir;
  const sunLow = projectSun({ SunMode: 'angles', SunAzimuth: 180, SunElevation: 8 }).dir;
  const zen = skyRadiance([0, 0, 1], sunHigh, 3);
  assert.ok(zen[2] > zen[0] * 1.5, `the zenith is blue (${zen})`);
  assert.ok(lum(zen) > 0.05 && lum(zen) < 2, `zenith radiance in range (${lum(zen)})`);
  const nearSun = skyRadiance(sunHigh, sunHigh, 3);
  const away = skyRadiance([-sunHigh[0], -sunHigh[1], 0.5], sunHigh, 3);
  assert.ok(lum(nearSun) > lum(away) * 1.5, 'brightest around the sun');
  assert.ok(lum(skyRadiance([0, 0, 1], sunHigh)) > lum(skyRadiance([0, 0, 1], sunLow)), 'a higher sun lights the zenith more');
  const night = skyRadiance([0, 0, 1], projectSun({ SunMode: 'angles', SunAzimuth: 0, SunElevation: -20 }).dir);
  assert.ok(lum(night) < 0.01, 'night');
  const m = skyModel(3, 0.5);
  assert.ok(m.Yz > 0 && m.xz > 0.2 && m.xz < 0.4 && m.yz > 0.2 && m.yz < 0.45, 'zenith luminance and chromaticity');
  // Turbidity: through hazier air the sun is dimmer.
  assert.ok(lum(sunIrradiance(40, 8)) < lum(sunIrradiance(40, 2)));
});

test('sun: the air mass, a redder and dimmer sun low down, its place from the date and time', () => {
  near(airMass(90), 1, 1e-3, 'air mass at the zenith');
  assert.ok(airMass(0) > 30 && airMass(0) < 45, `air mass at the horizon ${airMass(0)}`);
  const high = sunIrradiance(70); const low = sunIrradiance(4);
  assert.ok(lum(high) > lum(low) * 2, 'dimmer near the horizon');
  assert.ok(low[0] / low[2] > high[0] / high[2], 'redder near the horizon');
  assert.deepEqual(sunIrradiance(-10), [0, 0, 0], 'no sun at night');
  // Seoul, midsummer: high at 13:00, under the horizon at 22:00; north turns the direction.
  const noon = projectSun({ SunMode: 'time', Date: '2026-06-21', Time: '12:30', Latitude: 37.57, Longitude: 126.98, TimeZone: 9 });
  assert.ok(noon.elevation > 70, `noon elevation ${noon.elevation}`);
  assert.ok(noon.dir[1] < 0, 'the sun is in the south (−Y with north along +Y)');
  assert.ok(projectSun({ SunMode: 'time', Date: '2026-06-21', Time: '22:00' }).elevation < 0);
  const turned = projectSun({ SunMode: 'angles', SunAzimuth: 90, SunElevation: 0, North: 90 }).dir;
  near(turned[1], 1, 1e-9, 'east turned by 90° of north');
});

// ───────────────────────── environment maps

test('environment maps: sky, colour, gradient, scaling, downsampling and the HDR file round trip', () => {
  const sun = projectSun({ SunMode: 'angles', SunAzimuth: 135, SunElevation: 40 }).dir;
  const sky = skyMap({ sunDir: sun, width: 64, height: 32 });
  assert.equal(sky.data.length, 64 * 32 * 4);
  assert.ok([...sky.data].every((v) => Number.isFinite(v) && v >= 0), 'finite, not negative');
  const top = [sky.data[0], sky.data[1], sky.data[2]]; const bottom = sky.data.slice((31 * 64) * 4, (31 * 64) * 4 + 3);
  assert.ok(top[2] > top[0], 'blue above');
  assert.ok(lum(bottom) < lum(top) * 3, 'the ground below is not brighter than the sky');
  const col = colorMap('#ff0000', 2);
  assert.deepEqual([col.data[0], col.data[1], col.data[2]], [2, 0, 0]);
  const g = gradientMap('#ffffff', '#000000');
  assert.ok(g.data[0] > 0.99 && g.data[g.data.length - 4] < 0.01, 'white at the zenith, black at the nadir');
  near(mapMean(scaledMap(col, 0.5))[0], 1, 1e-6, 'scaled');
  const big = colorMap('#808080', 1, { width: 2048, height: 1024 });
  const small = downsampleMap(big, 512);
  assert.deepEqual([small.width, small.height], [512, 256]);
  near(mapMean(small)[1], mapMean(big)[1], 1e-5, 'the mean stays');
  const back = parseHdr(writeHdr(sky));
  assert.deepEqual([back.width, back.height], [64, 32]);
  // RGBE keeps 8 bits under a shared exponent: each channel is exact to about 1/128 of the texel's brightest one.
  for (let i = 0; i < sky.data.length; i += 37) if (i % 4 !== 3) { const o = i - (i % 4); near(back.data[i], sky.data[i], Math.max(1e-4, Math.max(sky.data[o], sky.data[o + 1], sky.data[o + 2]) / 100), `texel ${i}`); }
  const ldr = mapFromRgba(new Uint8Array([255, 255, 255, 255, 128, 0, 0, 255]), 2, 1);
  near(ldr.data[0], 1, 1e-6, 'white'); near(ldr.data[4], 0.2158, 1e-3, 'sRGB 128 → linear');
  const cdf = envCdf(sky.data, 64, 32);
  near(cdf.marginal[32], 1, 1e-5, 'the marginal CDF ends at 1');
  assert.ok(cdf.total > 0);
});

test('a project environment: sky with a sun, plain and gradient backgrounds without one, a picture', () => {
  const sky = projectEnvironment({ Background: 'sky', SunMode: 'angles', SunElevation: 50, SunAzimuth: 200 });
  assert.ok(sky.sun && lum(sky.sun.irradiance) > 1 && sky.sun.cosMax < 1, 'a sun');
  assert.equal(projectEnvironment({ Background: 'color' }).sun, null);
  assert.equal(projectEnvironment({ Background: 'gradient' }).sun, null);
  const night = projectEnvironment({ Background: 'sky', SunMode: 'angles', SunElevation: -30 });
  assert.equal(night.sun, null, 'no sun at night');
  const picture = { ...colorMap('#3366ff', 1, { width: 16, height: 8 }), key: 'test' };
  const img = projectEnvironment({ Background: 'image', EnvironmentStrength: 2 }, { image: picture });
  near(mapMean(img.map)[2], mapMean(picture)[2] * 2, 1e-6, 'the picture times the strength');
  const s = projectSettings({ Width: 99999, Samples: 0, Background: 'nope', Ground: 'floor' });
  assert.deepEqual([s.width, s.samples, s.background, s.ground], [4096, 1, 'sky', 'floor']);
});

// ───────────────────────── lights

test('lights in the path tracer layout: power, cone, rectangle facing its −Z, sun irradiance on the catcher', () => {
  const doc = new CadDocument({ name: 'lights' });
  const point = doc.addObject('render.pointLight', { props: { Power: 100, Color: '#ffffff', Placement: { base: [0, 0, 100], axis: [0, 0, 1], angle: 0 } } });
  const spot = doc.addObject('render.spotLight', { props: { Power: 200, ConeAngle: 20, Softness: 0, Placement: { base: [0, 0, 50], axis: [0, 0, 1], angle: 0 } } });
  const area = doc.addObject('render.areaLight', { props: { Power: 300, Width: 40, Height: 20, Placement: { base: [10, 0, 80], axis: [1, 0, 0], angle: 180 } } });
  const sun = doc.addObject('render.sunLight', { props: { Strength: 2, Azimuth: 0, Elevation: 90 } });
  const off = doc.addObject('render.pointLight', { props: { On: false } });
  const specs = [point, spot, area, sun, off].map(lightSpec);
  const { lights, catcherU } = tracerLightList(specs, { envUp: [0.5, 0.5, 0.5] });
  assert.equal(lights.length, 4, 'the light that is off is left out');
  const [p, s, a, d] = lights;
  assert.equal(p.A[0], 1); near(p.B[0], (100 * POWER_SCALE) / (4 * Math.PI), 1e-6, 'point intensity');
  assert.equal(s.A[0], 2); near(s.C[3], Math.cos((20 * Math.PI) / 180), 1e-9, 'cone'); near(s.C[2], -1, 1e-9, 'a spot shines along −Z');
  assert.equal(a.A[0], 3);
  // Turned 180° about X the panel faces up; cross(eu, ev) is where it shines.
  const n = new THREE.Vector3(...a.C.slice(0, 3)).cross(new THREE.Vector3(...a.D.slice(0, 3)));
  near(n.length(), 40 * 20, 1e-6, 'the panel area'); near(n.normalize().z, 1, 1e-9, 'it shines toward its −Z (up here)');
  const centre = [a.A[1] + (a.C[0] + a.D[0]) / 2, a.A[2] + (a.C[1] + a.D[1]) / 2, a.A[3] + (a.C[2] + a.D[2]) / 2];
  centre.forEach((v, i) => near(v, [10, 0, 80][i], 1e-9, 'the panel middle'));
  near(a.B[0], (300 * POWER_SCALE) / (Math.PI * 800), 1e-6, 'panel radiance');
  assert.equal(d.A[0], 0); near(d.A[3], 1, 1e-9, 'sun straight up'); near(d.B[0], 2 * 1, 1e-6, 'sun irradiance (white)');
  near(catcherU[0], 0.5 + 2, 1e-6, 'the catcher reference adds the sun');
  // Gizmos are drawn in the light's colour.
  for (const spec of specs) assert.ok(lightGizmo(spec).length >= 3, `${spec.kind} gizmo`);
});

// ───────────────────────── cameras

test('cameras: a saved camera spec, the turntable keeps distance and height', () => {
  const c = cameraSpec({ Position: [100, 0, 50], Target: [0, 0, 10], FieldOfView: 40, FNumber: 4, FocusDistance: 90, Projection: 'perspective' });
  assert.deepEqual([c.fov, c.fNumber, c.focus, c.ortho], [40, 4, 90, false]);
  const t = turntableCamera(c, [0, 0, 0], 90);
  near(t.position[0], 0, 1e-9, 'x'); near(t.position[1], 100, 1e-9, 'y'); near(t.position[2], 50, 1e-9, 'height');
  near(Math.hypot(t.position[0] - t.target[0], t.position[1] - t.target[1]), 100, 1e-9, 'distance');
  assert.deepEqual(cameraSpec({ Position: 'bad' }).position.length, 3);
});

// ───────────────────────── a document's scene

async function stillLife() {
  const doc = new CadDocument({ name: 'scene' });
  doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: 40, Width: 30, Height: 20 } }).name;
  const ball = doc.addObject('part.sphere', { props: { Radius: 8, Placement: { base: [60, 0, 8], axis: [0, 0, 1], angle: 0 } } }).name;
  const hidden = doc.addObject('part.cylinder', { props: { Radius: 3, Height: 9 } }).name;
  doc.setView(hidden, 'Visibility', false);
  doc.setView(box, 'ShapeColor', '#2255aa');
  const mat = doc.addObject('render.material', { props: { Objects: [ball], Preset: 'glass' } }).name;
  const light = doc.addObject('render.areaLight', { props: { Placement: { base: [0, 0, 100], axis: [0, 0, 1], angle: 0 } } }).name;
  const cam = doc.addObject('render.camera', { props: { Position: [200, -200, 120], Target: [30, 0, 10] } }).name;
  const project = doc.addObject('render.project', { props: { Group: [mat, light, cam], CameraSource: 'camera', Camera: cam, Width: 320, Height: 200 } }).name;
  await doc.recompute();
  return { doc, box, ball, hidden, mat, light, cam, project };
}

test('a project collects the visible solids with their looks, its lights and camera', async () => {
  const { doc, box, ball, hidden, project } = await stillLife();
  const errors = doc.list().map((o) => [o.name, doc.results.get(o.name)?.error]).filter(([, e]) => e);
  assert.deepEqual(errors, []);
  const tess = new ViewScene(null);
  const scene = collectScene(doc, project, { tessOf: (r) => tess.bodyOf(r) });
  assert.deepEqual(scene.bodies.map((b) => b.name), [box, ball], 'visible solids only, no render objects');
  assert.ok(!scene.bodies.some((b) => b.name === hidden));
  assert.equal(scene.bodies[0].look.color, '#2255aa', 'no render material: the object colour');
  assert.equal(scene.bodies[1].look.class, 'glass');
  assert.equal(scene.lights.length, 1);
  assert.equal(scene.lights[0].kind, 'area');
  assert.deepEqual(scene.camera.position, [200, -200, 120]);
  assert.deepEqual([scene.settings.width, scene.settings.height], [320, 200]);
  near(scene.box.max[0], 68, 0.5, 'the box reaches the ball');
  // The renderer's buffers: the same triangles as the tessellations, each with its body.
  const buf = sceneBuffers(scene);
  const expected = scene.bodies.reduce((s, b) => s + b.tess.mesh.triangles.length / 3, 0);
  assert.equal(buf.count, expected);
  assert.equal(buf.positions.length, expected * 9);
  assert.equal(buf.body[0], 0); assert.equal(buf.body[buf.count - 1], 1);
  // The path tracer's own packing of three geometries agrees.
  const bodies = scene.bodies.map((b) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from(b.tess.mesh.vertices), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(b.tess.mesh.normals), 3)); g.setIndex(Array.from(b.tess.mesh.triangles)); return { geometry: g }; });
  const packed = packScene(bodies);
  assert.equal(packed.count, buf.count);
  for (let i = 0; i < buf.positions.length; i += 97) near(packed.positions[i], buf.positions[i], 1e-4, `position ${i}`);
  // A camera ray toward the middle of the box hits the box first (CPU traversal of the exported scene).
  const bvh = buildBVH(buf.positions);
  const eye = scene.camera.position; const aimAt = [20, 15, 10];
  const d = aimAt.map((v, i) => v - eye[i]); const l = Math.hypot(...d);
  const hit = intersectBVH(bvh, buf.positions, eye, d.map((v) => v / l));
  assert.ok(hit, 'the ray hits');
  assert.equal(buf.body[hit.triangle], 0, 'it hits the box');
  assert.ok(hit.t < l, 'in front of the box middle');
  near(boxCentre(scene.box)[2], 10, 0.5, 'box centre height');
});

test('picking a preset sets the material values once; changed values stay', async () => {
  const { doc, mat } = await stillLife();
  doc.setProp(mat, 'Preset', 'brushedMetal');
  await doc.recompute();
  assert.equal(doc.get(mat).props.Metallic, 100);
  assert.equal(doc.get(mat).props.Pattern, 'brushed');
  assert.equal(doc.results.get(mat).look.class, 'metal');
  doc.setProp(mat, 'Roughness', 70);
  await doc.recompute();
  assert.equal(doc.get(mat).props.Roughness, 70, 'a value changed by hand stays');
  near(doc.results.get(mat).look.roughness, 0.7, 1e-9, 'and is used');
});

test('render objects show in the 3D view as gizmo lines; the workbench and its commands are complete', async () => {
  const { doc, light, cam, project } = await stillLife();
  assert.ok(doc.results.get(light).lines.length >= 4, 'area light gizmo');
  assert.ok(doc.results.get(cam).lines.length >= 5, 'camera gizmo');
  assert.equal(typeOf('render.project').kind, 'data');
  assert.equal(typeof typeOf('render.project').centerClass, 'function', 'the result tab');
  assert.ok(doc.results.get(project).info.members === 3);
  const wb = WORKBENCHES.get('render');
  assert.ok(wb, 'the Render workbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('render.'));
  for (const id of ['render.project', 'render.camera', 'render.material', 'render.pointLight', 'render.spotLight', 'render.areaLight', 'render.sunLight', 'render.render', 'render.preview', 'render.stop', 'render.saveImage', 'render.copyImage', 'render.printImage', 'render.turntable', 'render.environmentImage', 'render.textureImage']) assert.ok(ids.includes(id), id);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(/[가-힣]/.test(c.ko) && c.en && c.tipKo && c.tipEn, `${id}: names and tips`); }
  // A saved document opens again with the same render objects.
  const back = CadDocument.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  assert.deepEqual(back.list().filter((o) => o.type.startsWith('render.')).map((o) => o.type).sort(), doc.list().filter((o) => o.type.startsWith('render.')).map((o) => o.type).sort());
});

test('texture projections: face coordinates of plane and cylinder faces, box, cylinder, sphere and plane projections, in both renderers', async () => {
  const doc = new CadDocument({ name: 'uv' });
  doc.kernel = rep; doc.language = 'en';
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 10, Height: 30 } }).name;
  const ball = doc.addObject('part.sphere', { props: { Radius: 8 } }).name;
  await doc.recompute();
  const tess = new ViewScene(null);
  const t = tess.bodyOf(doc.results.get(cyl)), shape = doc.results.get(cyl).shape;
  const frames = faceFrames(shape);
  assert.deepEqual(frames.map((f) => f?.kind ?? null).sort(), ['cylinder', 'plane', 'plane'], 'the side is a cylinder, the caps planes');
  const side = frames.find((f) => f?.kind === 'cylinder');
  near(side.radius, 10, 1e-6, 'cylinder radius');
  near(Math.abs(side.axis[2]), 1, 1e-9, 'cylinder axis along Z');
  // 'uv': every triangle of the three faces gets coordinates; on the side u is the arc length (mm), v the height.
  const uv = projectionUvs(t.mesh, 'uv', { frames, faceIndex: t.faceIndex });
  const n = t.mesh.triangles.length / 3;
  assert.equal(uv.ok.reduce((s, x) => s + x, 0), n, 'all triangles have face coordinates');
  const V = t.mesh.vertices, T = t.mesh.triangles;
  let checked = 0;
  for (let k = 0; k < n; k++) {
    const p = [0, 1, 2].map((c) => [V[3 * T[3 * k + c]], V[3 * T[3 * k + c] + 1], V[3 * T[3 * k + c] + 2]]);
    const onSide = p.every((q) => Math.abs(Math.hypot(q[0], q[1]) - 10) < 1e-6) && !p.every((q) => Math.abs(q[2] - p[0][2]) < 1e-9);
    if (!onSide) continue;
    // Edge lengths in (u, v) equal the chord lengths in 3D up to the arc's sagitta (fine tessellation).
    for (let c = 0; c < 3; c++) {
      const d = c === 2 ? 0 : c + 1;
      const du = uv.tri[6 * k + 2 * c] - uv.tri[6 * k + 2 * d], dv = uv.tri[6 * k + 2 * c + 1] - uv.tri[6 * k + 2 * d + 1];
      near(Math.hypot(du, dv), Math.hypot(p[c][0] - p[d][0], p[c][1] - p[d][1], p[c][2] - p[d][2]), 0.02 * 10 + 1e-6, `side triangle ${k} edge ${c}`);
      near(Math.abs(dv), Math.abs(p[c][2] - p[d][2]), 1e-6, 'v is the height');
    }
    checked++;
  }
  assert.ok(checked > 10, `side triangles checked: ${checked}`);
  // The other projections give every triangle coordinates; triplanar gives none.
  for (const proj of ['box', 'cylindrical', 'spherical', 'planar']) {
    const r = projectionUvs(tess.bodyOf(doc.results.get(ball)).mesh, proj);
    assert.ok(r.any && r.ok.every((x) => x === 1), proj);
    // No triangle is smeared across a seam: its coordinates span at most a few times its size.
    for (let k = 0; k < r.ok.length; k++) { const u = [r.tri[6 * k], r.tri[6 * k + 2], r.tri[6 * k + 4]]; assert.ok(Math.max(...u) - Math.min(...u) < 30, `${proj}: triangle ${k} spans ${Math.max(...u) - Math.min(...u)} mm`); }
  }
  assert.equal(projectionUvs(t.mesh, 'triplanar').any, false);
  // The path tracer takes per-triangle coordinates; the material flag and the shader switch follow the projection.
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from(V), 3));
  g.setIndex(Array.from(T));
  const packed = packScene([{ geometry: g, uv }]);
  assert.ok(packed.hasUv);
  assert.equal(packed.uvOk.reduce((s, x) => s + x, 0), n);
  assert.equal(packed.uvs[6 * 5 + 3], uv.tri[6 * 5 + 3]);
  const look = (mapping) => ({ ...lookOfRenderMaterial({ Pattern: 'checker', Projection: mapping }) });
  assert.equal(look('cylindrical').mapping, 'cylindrical');
  assert.equal(lookOfRenderMaterial({ Pattern: 'checker' }).mapping, 'triplanar', 'default: three sides, as before');
  const flag = (mapping) => packMaterials([look(mapping)]).data[17];
  assert.equal(flag('triplanar'), 0);
  for (const m of ['uv', 'box', 'cylindrical', 'spherical', 'planar']) assert.equal(flag(m), 1, m);
  assert.ok(shaderFeatures({ appearances: [look('box')], scene: packed, settings: normalizeRenderSettings({}) }).includes('HAS_UV'));
  assert.ok(!shaderFeatures({ appearances: [look('triplanar')], scene: packed, settings: normalizeRenderSettings({}) }).includes('HAS_UV'));
  // The render material offers the projection with Korean and English names.
  const def = typeOf('render.material').propMap.get('Projection');
  assert.deepEqual(def.options, PROJECTIONS);
  for (const o of PROJECTIONS) assert.ok(/[가-힣]/.test(def.optionLabels[o].ko) && def.optionLabels[o].en, o);
  // A project's bodies carry their shapes (the faces' coordinates come from them).
  const project = doc.addObject('render.project', { props: {} }).name;
  await doc.recompute();
  assert.equal(collectScene(doc, project, { tessOf: (r) => tess.bodyOf(r) }).bodies[0].shape, shape);
});
