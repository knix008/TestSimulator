// Path tracing on the graphics card: the same scene description, BVH and node trees as the CPU engine (core/pathtracer.js), and the same
// picture and passes out of it. Paths live in floating point textures; gpushaders.js moves them along, gpuplan.js says which programs a scene
// needs, gpuscene.js lays it out as numbers, gpudevice.js talks to the card. The picture is made tile by tile, a few samples at a time, so that
// the screen stays alive.
import { addMotion, movingScene } from '../core/motion.js';
import { evalShader } from '../core/nodes.js';
import { PANORAMAS } from '../core/lens.js';
import { cameraAt, setMoment, settle } from '../core/shutter.js';
import { pointContext } from '../core/shadepoint.js';
import { toDisplay } from '../core/pathtracer.js';
import { regionPixels } from '../core/renderregion.js';
import { activeLayer } from '../core/viewlayers.js';
import { GpuUnsupported, breathe, buildPrograms, cardDone, dataTexture, freeTarget, gpuDevice, makeTarget, makeTexture, readTarget, trimPrograms, withDevice } from './gpudevice.js';
import { eyeRows } from './gpulight.js';
import { LOOK_SIDE, LOOK_STEPS, finishLooks, lookProgram } from './gpulobes.js';
import { bagConstants, pictureOf } from './gpunodes.js';
import { noiseTables } from './gpunodetable.js';
import { Picture } from './gpupicture.js';
import { FIXED, planPrograms, planScene } from './gpuplan.js';
import { DataList, cameraRowsAt, infoRow, layerRows, packMedia, packPictures, packSceneForGPU, placeRow, plainRow, sheenRows, skyLight, worldColour } from './gpuscene.js';
import { glowLights } from '../core/glowlights.js';
import { glowListRows, glowMaterialRows } from './gpuglow.js';
import { glowRows, lightRow, sunRow } from './gpulamps.js';
import { HEAD, SUM_LAYERS, outputs, pathLayers } from './gpushaders.js';
import { surfaceLayout } from './gpusurface.js';
import { t } from './i18n.js';

const TILE = 256;
const MIST = { QUADRATIC: 0, LINEAR: 1, INVERSE_QUADRATIC: 2 };
// Straight through clear things a path may go this often, as on the CPU.
const MOST_STEPS = 4096;

/** Whether this browser can do it. */
export function gpuPathAvailable() {
  try { return Boolean(gpuDevice()); } catch { return false; }
}

/** How much light small mirrors keep, for every roughness and angle: worked out on the card once, then kept with it. */
async function lookTexture(dev, cancelled) {
  if (dev.looks) return dev.looks;
  const [width, height] = [LOOK_SIDE, LOOK_SIDE * LOOK_STEPS];
  const source = lookProgram(HEAD, outputs(1));
  const program = (await buildPrograms(dev, [source], cancelled)).get(source);
  const { gl } = dev;
  const target = makeTarget(dev, width, height, 1);
  gl.useProgram(program.program);
  gl.uniform1i(program.at('uOnce'), 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffers[0].buffer);
  gl.viewport(0, 0, width, height);
  gl.disable(gl.BLEND);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const [values] = await readTarget(dev, target, width, height);
  freeTarget(dev, target);
  dev.looks = makeTexture(dev, width, height, finishLooks(values));
  return dev.looks;
}

/** Everything of one render that lives on the card. */
const PANORAMA = Object.fromEntries(PANORAMAS.map((name, i) => [name, i]));
/** What the camera's lens is beyond how wide it sees. */
function lensValues({ shift = [0, 0], blades = 0, bladeTurn = 0, ratio = 1, pano, eye }) {
  const p = pano;
  return {
    uShift: ['2f', ...shift], uBlades: ['1i', Math.round(blades)], uBladeTurn: ['1f', bladeTurn], uRatio: ['1f', ratio], uPano: ['1i', p ? PANORAMA[p.type] ?? 0 : -1],
    uEye: ['4f', eye?.aside ?? 0, Number.isFinite(eye?.plane) ? eye.plane : 0, ...(eye?.pole ?? [9, 9])],
    ...(p ? { uPanoFilm: ['4f', ...p.shift, ...p.sensor], uPanoTurns: ['4f', ...p.latitude, ...p.longitude], uPanoLens: ['4f', ...p.rise, p.fov, p.lens], uPanoCurve: ['1fv', new Float32Array(p.polynomial)] } : {}),
  };
}

/** What packSceneForGPU needs of a scene. */
const PACKED = ['positions', 'normals', 'uvs', 'triMat', 'triObj', 'triPlace', 'triInfo', 'triRays', 'vertexColors', 'shutter'];
/** packSceneForGPU in a worker, so that a scene of many triangles does not hold up the window; at once where there are no workers. */
function packAside(scene) {
  if (typeof Worker === 'undefined') return Promise.resolve(packSceneForGPU(scene));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../platform/gpupack-worker.js', import.meta.url), { type: 'module' });
    const done = (fn) => (x) => { worker.terminate(); fn(x); };
    worker.onmessage = done(({ data }) => (data.error ? reject(data.unsupported ? new GpuUnsupported(data.error) : new Error(data.error)) : resolve(data.pack)));
    worker.onerror = done((e) => reject(new Error(e.message || 'The packing worker failed')));
    worker.postMessage({ ...Object.fromEntries(PACKED.map((k) => [k, scene[k]])), crypto: { objectNames: { length: scene.crypto?.objectNames.length ?? 0 } } });
  });
}

class GpuRender {
  constructor(dev, scene, { guide = false } = {}) { Object.assign(this, { dev, gl: dev.gl, scene, guide, textures: [], targets: [], bound: {} }); }

  texture(made) { this.textures.push(made); return made; }

  target(width, height, count) { const made = makeTarget(this.dev, width, height, count); this.targets.push(made); return made; }

  async prepare(cancelled) {
    const { dev, scene, guide } = this;
    const pack = await packAside(scene);
    this.pack = pack;
    if (cancelled()) return;
    const sky = await skyLight(scene, cancelled);
    if (cancelled()) return;
    const glowing = glowLights(scene, pack.bvh);
    const plan = planScene(scene, { stack: pack.stack, maxUniforms: dev.maxUniforms, sky, glowing });
    this.plan = plan;
    const sources = planPrograms(scene, plan, { most: dev.maxOutputs, guide });
    const built = await buildPrograms(dev, [...FIXED.flatMap((k) => sources[k] ?? []), ...sources.trees.flatMap((x) => [...(x.surface ?? []), ...(x.named ?? [])])], cancelled);
    const get = (list) => list && list.map(built.get);
    this.programs = { ...Object.fromEntries(FIXED.map((k) => [k, get(sources[k])])), trees: sources.trees.map((x) => ({ ...x, surface: get(x.surface), named: get(x.named) })) };
    this.bound.uLook = await lookTexture(dev, cancelled);
    const { f, kits } = plan;
    const { settings } = scene;

    // Lights, objects, materials, maps, media and the trees' tables share one texture of numbers.
    const list = new DataList();
    // Lamps, a sky's sun, portals.
    const portals = sky?.portals ?? [];
    const lightAt = list.add([...scene.lights.map((l, i) => lightRow(l, kits.lamps && l.nodes ? i : -1, list)), ...(sky?.sun ? [sunRow(sky.sun)] : []), ...portals.map((p) => lightRow(p, -1, list))].flat());
    // What glows is seen from outside: its own far side stops its light too.
    const blockers = (i) => { const b = scene.glowLinks?.[i]?.block; if (!b) return 0; const own = Uint8Array.from(b); own[i] = 1; return list.add(own); };
    const objectAt = list.add(Array.from({ length: Math.max(1, scene.crypto.objectNames.length) }, (_, i) => [scene.crypto.objectGroups[i] ?? -1, (scene.catchers?.[i] ?? 0) + 2 * (scene.holdouts?.[i] ?? 0), scene.glowLinks?.[i]?.receive ? list.add(scene.glowLinks[i].receive) : 0, blockers(i)]).flat());
    const glows = f.glowBlocks ? glowRows(scene, list) : [];
    const listed = glowing ? glowListRows(glowing, pack.order) : null;
    const ways = sky?.table || portals.length ? 1 : 0;
    const glowAt = {
      uGlowAt: ['1i', glows.length ? list.add(glows) : 0], uGlows: ['1i', glows.length / 4], uGlowMatAt: ['1i', list.add(glowMaterialRows(scene, glowing, plan.glowTrees, plan.listed))],
      uGlowListAt: ['1i', listed ? list.add(listed.rows) : 0], uGlowList: ['1i', listed?.count ?? 0], uGlowShareAt: ['1i', listed ? list.add(listed.shares) : 0],
      uChoices: ['1i', scene.lights.length + (sky?.sun ? 1 : 0) + ways + (listed ? 1 : 0)], uPortalFrom: ['1i', scene.lights.length + (sky?.sun ? 1 : 0)], uPortals: ['1i', portals.length], uSkyAsks: ['1i', sky?.asks ? 1 : 0],
      uClamp: ['2f', settings.clampDirect ?? 0, settings.clampIndirect ?? 0],
    };
    const matAt = list.add(scene.materials.flatMap((m, i) => [scene.passes?.[i] ? 1 : 0, plan.clears[i] ? 1 : 0, m.alpha ?? 1, m.passIndex ?? 0]));
    const plainAt = list.add(scene.materials.flatMap((m, i) => { const row = [plan.plain[i] ? 1 : 0, ...plainRow(m, f.fields)]; while (row.length % 4) row.push(0); return row; }));
    const { shutter } = scene;
    const placeAt = list.add((scene.places ?? []).flatMap((p, i) => placeRow(p, shutter?.places[i])));
    const moves = shutter && { uMoments: ['1i', shutter.samples], ...(pack.at ? { uRowAt: ['1i', pack.at.row], uBoxAt: ['1i', pack.at.box], uSweepAt: ['1i', pack.at.sweep], uStillAt: ['1i', pack.at.still] } : {}), uPlaceMoves: ['1i', list.add(shutter.matrices ?? [])], uCameras: ['1i', shutter.cameras?.length ?? 0], uCameraAt: ['1i', shutter.cameras ? list.add(cameraRowsAt(shutter.cameras)) : 0], uPaceAt: ['1i', shutter.table ? list.add(shutter.table) : 0], uRolling: ['1f', shutter.rolling ?? -1] };
    const infoAt = list.add((scene.infos ?? [null]).flatMap(infoRow));
    const layerAt = list.add(layerRows(scene, pack.order));
    const media = packMedia(scene, list, dev.max3D);
    const mediaAt = list.add(media.rows);
    if (media.grids) this.bound.uGrids = this.texture(makeTexture(dev, media.grids.width, media.grids.height, media.grids.data, { format: media.grids.format, depth: media.grids.depth }));
    const skyAt = sky?.table ? list.add(sky.table) : 0;

    const bags = [...Object.values(kits), plan.shine, ...plan.trees.flatMap((x) => [x.bag, x.aovBag])].filter(Boolean);
    const placed = new Map();
    for (const [name, store, holds] of [['uPictures', Uint8Array, (p) => !p.data], ['uFloats', Float32Array, (p) => p.data]]) {
      const ids = [...new Set(bags.flatMap((b) => b.images))].filter((id) => { const p = pictureOf(scene.images, id); return p && holds(p); });
      if (!ids.length) continue;
      const pictures = packPictures(ids.map((id) => pictureOf(scene.images, id)), store);
      if (pictures.height > dev.maxTexture || pictures.layers > dev.maxLayers) throw new GpuUnsupported(t('The pictures are too large for this graphics card.', '그림이 이 그래픽 카드에 너무 큽니다.'));
      ids.forEach((id, i) => placed.set(id, pictures.places[i]));
      this.bound[name] = this.texture(makeTexture(dev, pictures.width, pictures.height, pictures.data, { format: store === Uint8Array ? 'rgba8' : 'f', depth: pictures.layers, array: true }));
    }
    for (const bag of bags) bag.values = bagConstants(bag, bag.tables.map((x) => list.add(x)), bag.images.map((id) => placed.get(id)));
    const sheenAt = f.fibre ? list.add(sheenRows()) : 0;
    const eyeAt = f.film ? list.add(eyeRows()) : 0;
    this.bound.uData = this.texture(dataTexture(dev, list.build()));
    this.bound.uTris = this.texture(dataTexture(dev, pack.tris));
    this.bound.uFaces = this.texture(dataTexture(dev, pack.faces));
    this.bound.uNodes = this.texture(dataTexture(dev, pack.nodes));
    if (pack.colors) this.bound.uColors = this.texture(dataTexture(dev, pack.colors));
    this.bound.uPerm = this.texture(makeTexture(dev, 256, 258, noiseTables(), { format: 'u8' }));

    // Uniforms that hold for the whole render.
    const { camera: cam } = scene;
    const mist = settings.mist ?? { start: 5, depth: 25, falloff: 'QUADRATIC' };
    const whole = (x) => ['1i', Number(x)];
    this.steady = {
      uSeed: whole(settings.seed | 0), uBounces: whole(settings.bounces + 1), ...glowAt, uOnce: whole(1), uSize: ['2f', scene.width, scene.height],
      uCamPos: ['3f', ...cam.position], uCamRight: ['3f', ...cam.right], uCamUp: ['3f', ...cam.up], uCamForward: ['3f', ...cam.forward],
      uTan: ['1f', cam.tanHalf], uOrtho: ['1f', cam.kind === 'ORTHO' ? cam.orthoScale : 0], uAperture: ['1f', cam.aperture], uFocus: ['1f', cam.focus], ...lensValues(cam), uWide: ['1f', scene.width], ...moves,
      uFilmTransparent: whole(settings.filmTransparent ? 1 : 0), uWorldColor: ['3f', ...scene.world.color.map((c) => c * scene.world.strength)], uWorldGroup: ['1f', scene.world.group ?? -1],
      uSkySun: whole(sky?.sun ? 1 : 0), uSkyTable: whole(sky?.table ? 1 : 0), uSkyAt: whole(skyAt), uLights: whole(scene.lights.length), uLightAt: whole(lightAt),
      uObjectAt: whole(objectAt), uMatAt: whole(matAt), uPlainAt: whole(plainAt), uPlaceAt: whole(placeAt), uInfoAt: whole(infoAt), uLayerAt: whole(layerAt), uLayerTris: whole(pack.order.length),
      uVolumeAt: whole(mediaAt), uSheenAt: whole(sheenAt), uEyeAt: whole(eyeAt), uMist: ['3f', mist.start, mist.depth, MIST[mist.falloff] ?? 0], uAoDistance: ['1f', settings.aoDistance ?? 10],
      ...Object.fromEntries([...Object.values(kits), plan.shine].filter((b) => b?.values.length).map((b) => [b.uniform, ['4fv', b.values]])),
    };
    this.eachProgram((program) => { this.gl.useProgram(program.program); for (const [name, value] of Object.entries(this.steady)) this.set(program, name, value); });
  }

  eachProgram(fn) { const p = this.programs; for (const list of [...FIXED.map((k) => p[k]), ...p.trees.flatMap((x) => [x.surface, x.named])]) for (const program of list ?? []) fn(program); }

  set(program, name, [kind, ...value]) { const at = program.at(name); if (at) this.gl[`uniform${kind}`](at, ...value); }

  /** Room for paths of a tile of this size. */
  allocate(width, height) {
    const { scene, plan: { f } } = this;
    const groups = scene.lightGroups?.length ?? 0;
    const T = (n) => this.target(width, height, n);
    this.state = {
      path: [T(pathLayers(f)), T(pathLayers(f))], hit: T(1), surface: T(surfaceLayout(f.fields).layers), sky: T(1), next: T(6), arrives: T(4), direct: T(4), light: T(8), sums: T(SUM_LAYERS.count), first: T(5), counts: [T(8), T(8)],
      ...(f.media ? { volume: T(3) } : {}), ...(f.subsurface ? { walk: T(3) } : {}), ...(f.catchers ? { caught: T(1) } : {}), ...(this.programs.alive ? { alive: T(1) } : {}), ...(this.guide ? { guide: T(2) } : {}),
      ...(f.meets || f.glowBlocks ? { met: T(1 + groups) } : {}),
      ...(groups ? { groups: T(groups), groupSums: T(groups) } : {}), ...(scene.aovs?.length ? { named: T(scene.aovs.length) } : {}),
    };
    const s = this.state;
    Object.assign(this.bound, { uHit: s.hit, uSurf: s.surface, uSky: s.sky, uNext: s.next, uArrives: s.arrives, uDirect: s.direct, uSampleLight: s.light, uFirst0: s.first, uVol: s.volume, uWalk: s.walk, uMet: s.met, uSampleGroups: s.groups });
    this.width = width;
    this.height = height;
  }

  clear(target, value = [0, 0, 0, 0]) {
    const { gl } = this;
    for (const { buffer, n } of target.buffers) { gl.bindFramebuffer(gl.FRAMEBUFFER, buffer); for (let i = 0; i < n; i++) gl.clearBufferfv(gl.COLOR, i, value); }
  }

  /** A program over the whole tile into a target: one draw for each part of its layers. `numbers`: what its tree's sockets hold. */
  draw(parts, target, { blend = false, numbers = null, material = -1 } = {}) {
    if (this.held) { this.held.push([parts, target, { blend, numbers, material }]); return; }
    const { gl } = this;
    parts.forEach((program, part) => {
      gl.useProgram(program.program);
      let unit = 0;
      for (const [name, texture] of Object.entries(this.bound)) {
        const at = texture && program.at(name);
        if (!at) continue;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(texture.target, texture.texture);
        gl.uniform1i(at, unit++);
      }
      this.set(program, 'uTile', ['2i', this.tile[0], this.tile[1]]);
      this.set(program, 'uSample', ['1i', this.sample]);
      this.set(program, 'uStep', ['1i', this.step]);
      if (material >= 0) this.set(program, 'uMaterial', ['1i', material]);
      if (numbers?.length) this.set(program, 'K', ['4fv', numbers]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffers[part].buffer);
      gl.viewport(0, 0, this.width, this.height);
      if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  }

  /** One step of every path of the sample. */
  advance() {
    const { programs: p, state: s } = this;
    this.bound.uPath = s.path[0];
    this.draw(p.intersect, s.hit);
    if (p.volume) this.draw(p.volume, s.volume);
    if (p.plain) this.draw(p.plain, s.surface);
    for (const tree of p.trees) if (tree.surface) this.draw(tree.surface, s.surface, { numbers: tree.bag.values, material: tree.material });
    this.draw(p.world, s.sky);
    this.draw(p.choose, s.next);
    if (p.walk) this.draw(p.walk, s.walk);
    if (p.jump) this.draw(p.jump, s.walk);
    if (p.met) this.draw(p.met, s.met); else if (s.met) this.draw(p.glows, s.met);
    if (p.met && p.glows) this.draw(p.glows, s.met, { blend: true });
    this.draw(p.direct, s.arrives);
    this.draw(p.shade, s.direct);
    this.draw(p.gather, s.light, { blend: true });
    if (p.group) this.draw(p.group, s.groups, { blend: true });
    if (p.caught) this.draw(p.caught, s.caught, { blend: true });
    // Behind clear things and shadow catchers the first surface may come later.
    if (this.step === 0 || p.alive) {
      if (this.sample === 0) {
        this.draw(p.first, s.first);
        for (const tree of p.trees) if (tree.named) this.draw(tree.named, s.named, { numbers: tree.aovBag.values, material: tree.material });
      }
      if (p.guide) this.draw(p.guide, s.guide, { blend: true });
    }
    this.draw(p.onward, s.path[1]);
    s.path.reverse();
    this.bound.uPath = s.path[0];
    this.step++;
  }

  /** The first step, draw by draw: drivers finish a program when it is first used, and all of them at once would hold up the whole interface. */
  async firstStep(cancelled) {
    const { dev, state: s, step } = this;
    const before = { ...this.bound, uPath: s.path[0] };
    this.held = [];
    this.advance();
    const { held, bound: after, step: next } = this;
    Object.assign(this, { held: null, bound: before, step });
    for (const draw of held) { if (cancelled()) break; this.draw(...draw); await cardDone(dev); }
    Object.assign(this, { bound: after, step: next, warm: true });
  }

  /** Whether any path is still going; waits for the card. */
  async going() {
    const { gl } = this;
    const query = gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
    this.draw(this.programs.alive, this.state.alive);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    await cardDone(this.dev);
    while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await breathe();
    const any = Boolean(gl.getQueryParameter(query, gl.QUERY_RESULT));
    gl.deleteQuery(query);
    return any;
  }

  /** The samples of one tile. */
  async renderTile(x, y, samples, { cancelled, onSample }) {
    const { programs: p, state: s, scene } = this;
    this.tile = [x, y];
    this.sample = this.step = 0;
    for (const target of [s.sums, s.groupSums, s.caught, s.named, s.guide, ...s.counts]) if (target) this.clear(target);
    this.clear(s.first, [0, -1, 0, 0]);
    // As many samples at once as take about a twentieth of a second; a slow card is waited for after each step.
    this.pace ??= { batch: 1, slow: false };
    let started = performance.now();
    let pending = 0;
    for (let i = 0; i < samples; i++) {
      this.sample = i;
      this.step = 0;
      this.clear(s.light);
      if (s.groups) this.clear(s.groups);
      this.draw(p.camera, s.path[0]);
      for (let k = 0; k <= scene.settings.bounces + 1; k++) {
        if (this.warm) this.advance();
        else { await this.firstStep(cancelled); if (cancelled()) return false; }
        if (i === 0 && k === 0) { await this.check(); started = performance.now(); }
        if (this.pace.slow) { await cardDone(this.dev); if (cancelled()) return false; }
      }
      // What only lets light through does not count as a bounce: on until every path has ended.
      if (p.alive) for (let guard = 0; guard < MOST_STEPS && await this.going(); guard++) { this.advance(); if (cancelled()) return false; }
      this.draw(p.sum, s.sums, { blend: true });
      if (p.groupSum) this.draw(p.groupSum, s.groupSums, { blend: true });
      this.bound.uCounts = s.counts[0];
      this.draw(p.count, s.counts[1]);
      s.counts.reverse();
      pending++;
      if (pending >= this.pace.batch || i === samples - 1) {
        await cardDone(this.dev);
        const ms = (performance.now() - started) / pending;
        this.pace = { batch: Math.max(1, Math.min(64, Math.round(50 / Math.max(0.5, ms)))), slow: ms > 600 };
        pending = 0;
        if (cancelled()) return false;
        onSample?.(i + 1);
        await breathe();
        started = performance.now();
      }
    }
    return true;
  }

  /**
   * The first surfaces of a tile, worked out again by the CPU engine's own trees at a few places of each material: a card or driver that gives other
   * answers must not make a picture that looks right and is not.
   */
  async check() {
    const { scene, plan, pack, state: s } = this;
    this.checked ??= new Set();
    const waiting = plan.trees.filter((x) => x.bag && !x.bag.traces && !x.bag.light && !x.bag.dice && !this.checked.has(x.material));
    const sky = scene.world.nodes && !this.checked.has('world') && !scene.settings.filmTransparent;
    if (!waiting.length && !sky) return;
    const read = async (target) => readTarget(this.dev, target, this.width, this.height);
    const [[hit], path, surface, first, [world]] = [await read(s.hit), await read(s.path[1]), await read(s.surface), await read(s.first), await read(s.sky)];
    const volume = s.volume ? await read(s.volume) : null;
    const { places } = surfaceLayout(plan.f.fields);
    const at = Object.fromEntries(places.map((p) => [p.name, p.at]));
    const spots = new Map();
    for (let i = 0; i < this.width * this.height; i++) {
      if (path[0][i * 4 + 3] < 0 || (volume && volume[0][i * 4 + 3] !== -1)) continue;
      const tri = hit[i * 4 + 1];
      const key = tri < 0 ? 'world' : scene.triMat[pack.order[tri]];
      if (!spots.has(key)) spots.set(key, []);
      spots.get(key).push(i);
    }
    const some = (key) => { const all = spots.get(key) ?? []; const n = Math.min(24, all.length); return Array.from({ length: n }, (_, i) => all[Math.floor(((i + 0.5) / n) * all.length)]); };
    const near = (a, b) => Math.abs(a - b) <= 0.02 + 0.05 * Math.abs(a) || (Number.isNaN(a) && Number.isNaN(b));
    const three = (layer, i) => [layer[i * 4], layer[i * 4 + 1], layer[i * 4 + 2]];
    const judge = (key, name, same) => {
      const list = some(key);
      if (list.length < 8) return;
      this.checked.add(key);
      const wrong = list.filter((i) => !same(i)).length;
      if (wrong > list.length * 0.4) throw new GpuUnsupported(t(`${name} comes out differently on this graphics card`, `${name}이(가) 이 그래픽 카드에서 다르게 나옵니다`));
    };
    // Each place as it is at the moment of its path.
    const { shutter, camera } = scene;
    const stand = (i, tri) => { if (!shutter) return; const when = path[4][i * 4 + 2]; setMoment(when); if (shutter.cameras) scene.camera = cameraAt(shutter.cameras, when); if (tri !== undefined) settle(scene, tri); };
    for (const tree of waiting) {
      const material = scene.materials[tree.material];
      judge(tree.material, material.name, (i) => {
        const tri = pack.order[hit[i * 4 + 1]];
        stand(i, tri);
        const [u, v] = [hit[i * 4 + 2], hit[i * 4 + 3]];
        const blend = (data, size) => Array.from({ length: size }, (_, k) => data[tri * 3 * size + k] * (1 - u - v) + data[(tri * 3 + 1) * size + k] * u + data[(tri * 3 + 2) * size + k] * v);
        const rd = three(path[1], i);
        let n = blend(scene.normals, 3);
        const size = Math.hypot(...n) || 1;
        const entering = n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2] < 0;
        n = n.map((x) => (entering ? x : -x) / size);
        // Shadow catchers are not noted as a first surface.
        const p = first[0][i * 4 + 1] === hit[i * 4 + 1] ? three(first[2], i) : three(path[0], i).map((x, k) => x + rd[k] * hit[i * 4]);
        const ctx = pointContext(scene, pack.bvh, { tri, u, v }, { p, n, uv: blend(scene.uvs, 2), rd, length: hit[i * 4], depth: 0, ray: { kind: 'CAMERA', singular: false, diffuse: 0, glossy: 0, transparent: 0, transmission: 0 }, entering, screen: [path[4][i * 4], path[4][i * 4 + 1]] });
        const painted = scene.vertexColors && scene.vertexColors[tri * 9] >= 0;
        const agrees = (truth) => !truth || ['emission', 'roughness', 'metallic', 'transmission', 'alpha', ...(painted ? [] : ['baseColor'])].every((k) => truth[k] === undefined || [truth[k]].flat().every((x, c) => near(x, surface[at[k][c] >> 2][i * 4 + (at[k][c] & 3)])));
        if (!tree.bag.either) return agrees(evalShader(material.nodes, ctx));
        // Of mixed shaders one is followed, by chance: it has to be one of them.
        for (let k = 0; k < 32; k++) if (agrees(evalShader(material.nodes, { ...ctx, random: () => Math.random() }))) return true;
        return false;
      });
    }
    if (sky) judge('world', t('The world', '월드'), (i) => { stand(i); return worldColour(scene, three(path[1], i), { kind: 'CAMERA' }, 0).every((x, c) => near(x, world[i * 4 + c])); });
    if (shutter) { setMoment(null); scene.camera = camera; }
  }

  free() {
    for (const target of this.targets) freeTarget(this.dev, target);
    for (const texture of this.textures) this.gl.deleteTexture(texture.texture);
    this.targets = [];
    this.textures = [];
    trimPrograms(this.dev);
  }
}

async function renderOn(dev, doc, images, { onProgress, cancelled, guide }) {
  const scene = movingScene(doc, { images });
  scene.images = images;
  if (activeLayer(doc)?.usePass?.vector) addMotion(doc, scene, { images });
  await breathe();
  const { width, height, settings } = scene;
  const { samples } = settings;
  const render = new GpuRender(dev, scene, { guide });
  const stopped = () => { if (cancelled()) throw Object.assign(new Error('Cancelled'), { cancelled: true }); };
  try {
    await render.prepare(cancelled);
    stopped();
    const [tw, th] = [Math.min(TILE, width), Math.min(TILE, height)];
    render.allocate(tw, th);
    const picture = new Picture(scene, render.pack.order, { guide });
    const preview = new Uint8ClampedArray(width * height * 4);
    const shown = { width, height, display: preview };
    const tiles = [];
    const [left, top, right, bottom] = regionPixels(doc.render, width, height) ?? [0, 0, width, height];
    for (let y = top; y < bottom; y += th) for (let x = left; x < right; x += tw) tiles.push([x, y]);
    for (const [i, [x, y]] of tiles.entries()) {
      const whole = await render.renderTile(x, y, samples, { cancelled, onSample: (done) => onProgress?.((i + done / samples) / tiles.length, shown) });
      if (!whole) stopped();
      const s = render.state;
      const read = { stride: tw };
      for (const [name, target] of Object.entries({ sums: s.sums, first: s.first, counts: s.counts[0], caught: s.caught, named: s.named, groupSums: s.groupSums, guide: s.guide })) if (target) read[name] = await readTarget(dev, target, tw, th);
      const [w, h] = [Math.min(tw, right - x), Math.min(th, bottom - y)];
      picture.tile(x, y, w, h, read, samples);
      for (let row = y; row < y + h; row++) preview.set(toDisplay({ width: w, height: 1, data: picture.data.subarray((row * width + x) * 4, (row * width + x + w) * 4) }, { exposure: settings.exposure, gamma: settings.gamma, viewTransform: settings.viewTransform, viewCurves: settings.viewCurves, whiteBalance: settings.whiteBalance }), (row * width + x) * 4);
      onProgress?.((i + 1) / tiles.length, shown);
      await breathe();
      stopped();
    }
    return picture.finish(samples);
  } finally {
    render.free();
  }
}

/**
 * Runs a render. `onProgress(fraction, partial)`; `guide`: whether the denoiser's passes are wanted. Returns { promise, cancel }, resolving to
 * { width, height, data, passes } (linear), what the CPU engine's path gives. Rejects with `unsupported` set when only that engine can do the scene.
 */
export function renderPathGPU(doc, images, { onProgress, guide = false } = {}) {
  let stop = false;
  const promise = withDevice((dev) => renderOn(dev, doc, images, { onProgress, guide, cancelled: () => stop }));
  return { promise, cancel: () => { stop = true; } };
}
