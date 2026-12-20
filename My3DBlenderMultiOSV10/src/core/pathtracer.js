// A CPU path tracer: BVH over world-space triangles, next-event estimation for lights, a principled-style surface
// (diffuse, GGX specular, metal, glass, emission), depth of field. Pure computation: runs in a worker or in Node.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { GEOMETRY_TYPES, cameraData, getMaterial, evaluatedMesh, getObject, isVisible, strokeDeformer, worldMatrix } from './doc.js';
import { isInstanceSource, sceneInstances } from './scenes.js';
import { drawnData } from './gn/scene.js';
import { sceneVolumes, simBaked } from './simulation.js';
import { particlesAt } from './physics.js';
import { particleSize, particleTurns } from './particleinst.js';
import { gpencilMeshes, levelled, lifted, liftStep, middleOf, standing } from './gpencil.js';
import { inFull, partsOfSet } from './gpencilblend.js';
import { lookNodes } from './gpencillook.js';
import { boundingBox, cloneMesh, toTriangles, triangulateIndices, v3, vertexNormals } from './mesh.js';
import { strandInfos } from './hairmesh.js';
import { cameraDescription, cameraRay, projectTo } from './lens.js';
import { evalAOV, evalDisplacement, evalLight, evalShader, evalWorld, treeUses } from './nodes.js';
import { buildBVH, intersect } from './bvh.js';
import { cameraRows, everyNode, layerCollector, mayPass, objectRecord, pointContext, treeNeeds } from './shadepoint.js';
import { SHARP, lobeDraw, lobeValue, makeLobes } from './lobes.js';
import { bend, drawMirror, facets } from './microfacet.js';
import { lampHit, sampleLamp } from './lamps.js';
import { ALL_RAYS, RAY, bitsOf, lampSeen, rayBits, shareOf } from './rays.js';
import { skyFor } from './sky.js';
import { ballFor, eachPoint, volumePoints } from './volumepoints.js';
import { mediaThrough, mediaWalk, phaseAt, worldMedium } from './volumes.js';
import { openShutter, setMoment } from './shutter.js';
import { eyeCamera } from './views.js';
import { glowLinks, linkMasks, linkedGlows } from './lightlink.js';
import { asksRay, drawGlow, glowChance, glowLights, glowOf } from './glowlights.js';
import { SKY_CELLS, drawWay, portalOf, skyDirection, wayChance } from './skyways.js';
import { drawnFaces, keptTriangles, layerParts, showsVolume } from './layerparts.js';
import { activeLayer, layerLook } from './viewlayers.js';
import { readCurve, smoothCurve } from './stripmods.js';
import { viewBend } from './viewcurves.js';
import { viewWhite } from './whiteview.js';
import { CRYPTO_RANKS, LIGHT_PASSES, cryptoHash, murmur3 } from './passes.js';
import { profileRadius, profileReach, profileValue, pickExtras, skinReach, subsurfaceMedium } from './surface.js';
export { CRYPTO_RANKS, LIGHT_PASSES, cryptoHash, cryptoMatte, murmur3 } from './passes.js';
export { buildBVH, intersect } from './bvh.js';
export { lampColor, lightThrough, mulberry, pointAt, skyLight, turned };

// ─────────────── the scene the tracer sees

/** The open shutter of a render, or null when the document does not blur motion. */
export const motionOf = (doc) => {
  const s = doc.render.motionBlur;
  if (!s?.enabled) return null;
  return { shutter: s.shutter ?? 0.5, position: s.position ?? 'CENTER', fps: doc.fps || 24, open: s.curve ? smoothCurve(readCurve(s.curve), { extend: false }) : null, rolling: s.rolling === 'TOP' ? Math.max(0, Math.min(1, s.rollingDuration ?? 0.1)) : null };
};

/**
 * Takes a snapshot of the document: triangles in world space, lights, camera, world. Transferable to a worker. `motion`: the open shutter
 * (motionOf), for a final render that blurs the volumes that know how they move. For motion.js, which looks at the document at several moments: `marks`
 * takes down which triangles are whose ({ list, matrices }), `bare` leaves out what only the picture needs, and volumes, materials and the world come from
 * `still`, the document at the frame itself.
 */
export function buildRenderScene(doc, { frame = doc.frame, width, height, images = {}, motion = null, marks = null, bare = false, still = doc } = {}) {
  const mark = (key, obj, matrix, from, { owner = null, flies = false } = {}) => { if (marks && triMat.length > from) marks.list.push({ key, obj, owner, matrix, flies, from, to: triMat.length }); };
  const positions = [];
  const normals = [];
  const uvs = [];
  const triMat = [];
  const vertexColors = [];
  let anyColors = false;
  const materials = [];
  const materialIndex = new Map();
  const overriding = activeLayer(doc)?.materialOverride;
  const slot = (own) => {
    const id = overriding && getMaterial(still, overriding) ? overriding : own;
    if (!materialIndex.has(id)) {
      const m = id ? getMaterial(still, id) : null;
      materialIndex.set(id, materials.length);
      materials.push(m ? { name: m.name, baseColor: m.baseColor, metallic: m.metallic, roughness: m.roughness, specular: m.specular, ior: m.ior, transmission: m.transmission, alpha: m.alpha, emission: m.emission.map((c) => c * m.emissionStrength), glowBelow: true, nodes: m.useNodes ? m.nodes : null, passIndex: m.passIndex ?? 0, displacementMethod: m.displacementMethod, sampling: m.emissionSampling ?? 'AUTO', ...pickExtras(m) }
        : { name: 'Material', baseColor: [0.8, 0.8, 0.8], metallic: 0, roughness: 0.5, specular: 0.5, ior: 1.45, transmission: 0, alpha: 1, emission: [0, 0, 0], nodes: null });
    }
    return materialIndex.get(id);
  };
  const lights = [];
  // Openings that light from the world comes in through: lights that give none themselves.
  const portals = [];
  // Which object each triangle belongs to: for cryptomatte, and the light group of what glows.
  const triObj = [];
  // Which kinds of rays meet each triangle (rays.js): an object's own, for a copy those of what makes it too.
  const triRays = [];
  let rays = ALL_RAYS;
  const objects = [];
  const objectIndex = new Map();
  let current = -1;
  // Each placed object, and what hair and particles know about themselves, for the trees that ask.
  const places = [];
  const triPlace = [];
  let place = -1;
  const infos = [null];
  const triInfo = [];
  let info = 0;
  const layers = layerCollector(treeNeeds((doc.materials ?? []).filter((x) => x.useNodes).map((x) => x.nodes)));
  const layer = activeLayer(doc);
  const groupNames = (layer?.lightGroups ?? []).map((g) => g.name);
  const groupOf = (name) => (name ? groupNames.indexOf(name) : -1);
  // Cryptomatte's asset: an object's topmost parent.
  const rootOf = (obj) => { let o = obj; for (let guard = 0; o.parent && guard < 256; guard++) { const up = getObject(doc, o.parent); if (!up) break; o = up; } return o; };
  const owner = (obj, by = null) => {
    if (!objectIndex.has(obj.id)) { objectIndex.set(obj.id, objects.length); objects.push({ id: obj.id, ...layerLook(doc, obj), name: obj.name, group: groupOf(obj.lightGroup), index: obj.passIndex ?? 0, catcher: Boolean(obj.shadowCatcher), asset: rootOf(obj).name }); }
    current = objectIndex.get(obj.id);
    const look = objects[current];
    rays = rayBits(obj) & (by ? rayBits(by) : ALL_RAYS) & (look.indirectOnly ? ~RAY.CAMERA : ALL_RAYS);
  };
  const p = new Vector3();
  const n = new Vector3();
  /** A mesh whose materials move it: into world space and displaced there. Null when none does. */
  const displaced = (obj, mesh, m) => {
    const used = obj.materials.map((id) => getMaterial(doc, id));
    if (!used.some((x) => x?.useNodes && x.nodes && treeUses(x.nodes, 'Displacement') && x.displacementMethod !== 'BUMP')) return null;
    const out = cloneMesh(mesh);
    const normals = vertexNormals(mesh);
    const nm = new Matrix3().getNormalMatrix(m);
    const corner = new Map();
    mesh.faces.forEach((face, f) => face.forEach((v, c) => { if (!corner.has(v)) corner.set(v, { f, c }); }));
    out.verts = mesh.verts.map((v, i) => {
      p.set(v[0], v[1], v[2]).applyMatrix4(m);
      n.set(normals[i][0], normals[i][1], normals[i][2]).applyMatrix3(nm).normalize();
      const position = [p.x, p.y, p.z];
      const place = corner.get(i);
      const material = place ? used[mesh.faceMat?.[place.f] ?? 0] ?? used[0] : used[0];
      if (!material?.nodes || !treeUses(material.nodes, 'Displacement')) return position;
      const uv = place && mesh.uvs?.[place.f]?.[place.c];
      const move = evalDisplacement(material.nodes, { uv: uv ?? [0, 0], position, normal: [n.x, n.y, n.z], images });
      return move ? v3.add(position, move) : position;
    });
    return out;
  };
  /** A material with a volume and no surface has only the volume: the mesh itself shows nothing. */
  const onlyVolume = (obj) => obj.materials.length > 0 && obj.materials.every((id) => { const x = getMaterial(doc, id); return x?.useNodes && x.nodes && treeUses(x.nodes, 'Volume') && !treeUses(x.nodes, 'Surface'); });
  const kinds = layerParts(doc);
  const addTriangles = (obj, world) => {
    if (onlyVolume(obj)) return;
    const source = evaluatedMesh(doc, obj, { frame, render: true, apart: {} });
    if (!source?.faces.length) return;
    if (source.materials) { obj = { ...obj, materials: source.materials }; if (onlyVolume(obj)) return; } // a tree gave it others
    const keep = drawnFaces(kinds, obj, source);
    if (!keep) return;
    const moved = displaced(obj, source, world);
    const mesh = moved ?? source;
    const m = moved ? new Matrix4() : world;
    const tri = keep === true ? toTriangles(mesh) : keptTriangles(toTriangles(mesh), keep);
    const nm = new Matrix3().getNormalMatrix(m);
    for (let i = 0; i < tri.positions.length; i += 3) {
      p.set(tri.positions[i], tri.positions[i + 1], tri.positions[i + 2]).applyMatrix4(m);
      positions.push(p.x, p.y, p.z);
      n.set(tri.normals[i], tri.normals[i + 1], tri.normals[i + 2]).applyMatrix3(nm).normalize();
      normals.push(n.x, n.y, n.z);
    }
    for (const uv of tri.uvs) uvs.push(uv);
    const strand = mesh._parts && strandInfos(mesh, m, infos);
    for (const [k, t] of tri.triMat.entries()) { triMat.push(slot(obj.materials[t] ?? obj.materials[0] ?? null)); triObj.push(current); triRays.push(rays); triPlace.push(place); triInfo.push(strand ? strand[tri.triFace[k]] : info); }
    if (layers.wanted) layers.add(mesh, tri, (positions.length - tri.positions.length) / 3, moved || (source !== obj.data && obj.type === 'MESH') ? (obj.data?.verts?.length === source.verts.length ? obj.data : source) : null);
    // Ocean foam whitens the material where it lies.
    if (mesh.foam && tri.corners) {
      anyColors = true;
      tri.triMat.forEach((t, k) => {
        const base = getMaterial(doc, obj.materials[t] ?? obj.materials[0])?.baseColor ?? [0.8, 0.8, 0.8];
        for (let c = 0; c < 3; c++) { const v = mesh.foam[tri.corners[k * 3 + c]] ?? 0; vertexColors.push(base[0] + (1 - base[0]) * v, base[1] + (1 - base[1]) * v, base[2] + (1 - base[2]) * v); }
      });
    } else if (obj.dynamicPaint?.role === 'CANVAS' && tri.colors) { anyColors = true; for (const c of tri.colors) vertexColors.push(c); } else for (let i = 0; i < tri.positions.length; i++) vertexColors.push(-1);
  };
  /** Triangles given directly in world space, with flat normals. */
  const pushTriangle = (a, b, c, slotIndex, round = null, tint = null) => {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const len = Math.hypot(nx, ny, nz) || 1;
    positions.push(...a, ...b, ...c);
    if (round) normals.push(...round[0], ...round[1], ...round[2]); else for (let k = 0; k < 3; k++) normals.push(nx / len, ny / len, nz / len);
    uvs.push(0, 0, 0, 0, 0, 0);
    triPlace.push(place);
    triInfo.push(info);
    triMat.push(slotIndex);
    triObj.push(current);
    triRays.push(rays);
    if (tint) { anyColors = true; vertexColors.push(...tint, ...tint, ...tint); } else for (let k = 0; k < 9; k++) vertexColors.push(-1);
  };
  /** The points of a volume's file, as balls with the colour the file gives them. */
  const addPoints = (obj, m) => {
    const cloud = volumePoints(obj, frame);
    if (!cloud || onlyVolume(obj)) return;
    owner(obj);
    const material = getMaterial(doc, obj.materials?.[0]);
    const index = slot(material?.id ?? null);
    const asks = material?.useNodes && material.nodes && [...everyNode(material.nodes)].some((x) => x.type === 'PARTICLE_INFO');
    const { verts, normals: round, faces } = ballFor(cloud.count);
    const at = verts.map(() => null);
    eachPoint(cloud, m, (c, r, i) => {
      if (asks) {
        info = infos.length;
        infos.push({ particle: { index: cloud.number?.[i] ?? i, random: murmur3(`${obj.name} point ${cloud.number?.[i] ?? i}`) / 4294967296, age: cloud.age?.[i] ?? 0, lifetime: cloud.life?.[i] ?? 0, location: c, size: r, velocity: cloud.speed ? [...cloud.speed.subarray(i * 3, i * 3 + 3)] : [0, 0, 0], angular: [0, 0, 0] } });
      }
      for (let k = 0; k < at.length; k++) at[k] = [c[0] + verts[k][0] * r, c[1] + verts[k][1] * r, c[2] + verts[k][2] * r];
      const tint = cloud.colour ? Array.from(cloud.colour.subarray(i * 3, i * 3 + 3), (x) => Math.max(0, x)) : null;
      for (const [a, b, d] of faces) pushTriangle(at[a], at[b], at[d], index, [round[a], round[b], round[d]], tint);
    });
    info = 0;
  };
  const OCTA = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  /** What a particle knows of itself, for its material. */
  const about = (obj, system, p, number) => {
    const [first, last] = [system.frameStart ?? 1, system.frameEnd ?? 200];
    const born = p.birth ?? first + ((last - first) * number) / Math.max(1, system.count ?? 1);
    info = infos.length;
    infos.push({ particle: { index: p.index ?? number, random: p.random ?? murmur3(`${obj.name} particle ${number}`) / 4294967296, age: Math.max(0, frame - born), lifetime: p.life ?? system.lifetime ?? 50, location: [p[0], p[1], p[2]], size: p.size ?? system.size, velocity: p.velocity ?? [0, 0, 0], angular: p.angular ?? [0, 0, 0] } });
  };
  const addParticles = (obj) => {
    for (const system of obj.particles ?? []) {
      if (!kinds[system.kind === 'HAIR' ? 'strand' : 'solid']) continue;
      const index = slot(obj.materials[0] ?? null);
      const list = particlesAt(doc, obj, system, frame);
      if (system.kind === 'HAIR') {
        // Thick at the root, thin at the tip, by the shape between: a three-sided tube that shades as a round one.
        const full = Math.max(0.0005, system.size * 0.15);
        const [root, tip, shape] = [system.rootRadius ?? 1, system.tipRadius ?? 1, system.strandShape ?? 0];
        const thick = (t) => full * (tip + (root - tip) * (1 - t) ** (shape < 0 ? 1 / (1 - shape) : 1 + shape * 2));
        const first = triMat.length;
        list.forEach((strand, number) => {
          let length = 0;
          const far = strand.map((p, i) => (length += i ? v3.dist(p, strand[i - 1]) : 0));
          const random = murmur3(`${obj.name} hair ${number}`) / 4294967296;
          // A frame carried along the strand without twisting.
          let side = null;
          const rings = strand.map((p, i) => {
            const along = v3.norm(v3.sub(strand[Math.min(strand.length - 1, i + 1)], strand[Math.max(0, i - 1)]));
            const level = side ?? (Math.abs(along[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
            side = v3.norm(v3.sub(level, v3.mul(along, v3.dot(level, along))));
            const other = v3.cross(along, side);
            const r = thick(length ? far[i] / length : 0);
            return { along, r, out: [0, 1, 2].map((k) => { const a = (k * 2 * Math.PI) / 3; return v3.add(v3.mul(side, Math.cos(a)), v3.mul(other, Math.sin(a))); }) };
          });
          for (let i = 0; i + 1 < strand.length; i++) {
            info = infos.length;
            infos.push({ hair: { intercept: length ? (far[i] + far[i + 1]) / 2 / length : 0, length, thickness: rings[i].r * 2, random, tangent: v3.norm(v3.sub(strand[i + 1], strand[i])) } });
            const [A, B] = [rings[i], rings[i + 1]];
            for (let k = 0; k < 3; k++) {
              const j = (k + 1) % 3;
              const [x, y, z, u] = [v3.add(strand[i], v3.mul(A.out[k], A.r)), v3.add(strand[i], v3.mul(A.out[j], A.r)), v3.add(strand[i + 1], v3.mul(B.out[j], B.r)), v3.add(strand[i + 1], v3.mul(B.out[k], B.r))];
              pushTriangle(x, y, z, index, [A.out[k], A.out[j], B.out[j]]);
              pushTriangle(x, z, u, index, [A.out[k], B.out[j], B.out[k]]);
            }
          }
        });
        mark(`h|${obj.id}|${system.id ?? obj.particles.indexOf(system)}`, obj, marks?.matrices.get(obj.id), first);
        info = 0;
      } else if ((system.renderAs ?? 'POINT') === 'POINT') {
        const turns = system.rotations ? particleTurns(doc, obj, system, frame) : null;
        for (const [number, p] of list.entries()) {
          const r = p.size = particleSize(system, p.index ?? number, p);
          if (turns) p.angular = turns(p, number).angular;
          about(obj, system, p, number);
          const v = [[p[0] + r, p[1], p[2]], [p[0] - r, p[1], p[2]], [p[0], p[1] + r, p[2]], [p[0], p[1] - r, p[2]], [p[0], p[1], p[2] + r], [p[0], p[1], p[2] - r]];
          for (const [a, b, c] of OCTA) pushTriangle(v[a], v[b], v[c], index);
          mark(once(`p|${obj.id}|${system.id ?? obj.particles.indexOf(system)}|${p.index ?? number}`), obj, STILL, triMat.length - OCTA.length, { flies: true });
        }
      }
      info = 0;
    }
  };
  const HOLE = { nodes: [{ id: 'out', type: 'OUTPUT_MATERIAL', x: 300, y: 0, values: {} }, { id: 'hole', type: 'HOLDOUT', x: 0, y: 0, values: {} }], links: [{ from: 'hole', out: 'Holdout', to: 'out', in: 'Surface' }] };
  /** A drawing's ribbons and fills: colours of their own, as surfaces that glow by themselves so that lighting does not change a drawing. */
  const addGrease = (obj, m) => {
    // Some layers alone, for a drawing whose layers blend: what lower ones hide is a hole.
    const { only } = obj.data;
    const data = only ? inFull(drawnData(doc, obj, frame, true)) : drawnData(doc, obj, frame, true);
    const parts = gpencilMeshes(data, frame, strokeDeformer(doc, obj, frame));
    // Lines lie in the plane of their fills: what is drawn later stands a little nearer to the camera.
    const step = liftStep(levelled(parts, { flat: obj.data.depthOrder === '2D' }));
    const cam = getObject(doc, doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
    const at = cam ? worldMatrix(doc, cam).elements : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7, -7, 5];
    const from = cam?.data?.kind === 'ORTHO' ? { forward: v3.norm([-at[8], -at[9], -at[10]]) } : { position: [at[12], at[13], at[14]] };
    let middle = null;
    if (obj.data.depthOrder === '2D') { p.set(...middleOf(parts)).applyMatrix4(m); middle = [p.x, p.y, p.z]; }
    const stand = standing({ at: [at[12], at[13], at[14]], forward: v3.norm([-at[8], -at[9], -at[10]]), flat: cam?.data?.kind === 'ORTHO' }, { front: obj.inFront, middle });
    for (const [part, hides] of only ? partsOfSet(parts, data, only) : parts.map((x) => [x, false])) {
      for (const [piece, color, look] of [[part.fills, part.fillColor, part.fillLook], [part.lines, part.color, part.lineLook]]) {
        if (!piece.faces.length) continue;
        const index = materials.length;
        // A layer that takes light is a dull surface; others show their colours by themselves.
        const lit = Boolean(part.layer?.lights);
        materials.push({ name: `${obj.name} strokes`, sampling: 'NONE', baseColor: lit ? [...color] : [0, 0, 0], metallic: 0, roughness: 1, specular: 0, ior: 1.45, transmission: 0, alpha: part.opacity, emission: lit ? [0, 0, 0] : [...color], nodes: hides ? HOLE : look ? lookNodes(look, part.opacity, lit) : null, ...(only && !hides && !look && !lit ? { veil: true } : {}) });
        const flat = piece.verts.map((v, i) => { p.set(v[0], v[1], v[2]).applyMatrix4(m); return lifted(stand([p.x, p.y, p.z]), from, step * (piece.level?.[i] ?? 0)); });
        const spots = look ? toTriangles(piece).uvs : null;
        let spot = 0;
        for (const t of triangulateIndices(piece)) {
          pushTriangle(flat[t[0]], flat[t[1]], flat[t[2]], index);
          if (spots) for (let k = uvs.length - 6; k < uvs.length; k++) uvs[k] = spots[spot++];
        }
      }
    }
  };
  /** The object as it stands here. `turn` sets copies of one object apart. */
  const stands = (obj, m, turn = '') => { const box = obj.data?.verts?.length ? boundingBox(obj.data.verts) : null; place = places.length; places.push({ id: turn ? null : obj.id, ...objectRecord(obj, m, box, turn) }); };
  let copies = 0;
  const STILL = new Matrix4();
  /** Names that come again (children of one particle, copies on vertices) are told apart by their turn. */
  const seen = new Map();
  const once = (key) => { const n = seen.get(key) ?? 0; seen.set(key, n + 1); return n ? `${key}#${n}` : key; };
  for (const inst of sceneInstances(doc, { frame, nodes: true, render: true })) {
    const first = triMat.length;
    if (isVisible(doc, inst.owner) && !inst.owner.hideRender && GEOMETRY_TYPES.has(inst.object.type)) { owner(inst.object, inst.owner); stands(inst.object, inst.matrix, ` ${++copies}`); if (inst.particle) about(inst.owner, inst.system, inst.particle, inst.number); addTriangles(inst.object, inst.matrix); info = 0; mark(once(`i|${inst.owner.id}|${inst.object.id}|${inst.system ? inst.owner.particles.indexOf(inst.system) : ''}|${inst.particle?.index ?? inst.number ?? ''}`), inst.object, inst.matrix, first, { owner: inst.owner }); }
  }
  for (const obj of doc.objects) {
    if (!isVisible(doc, obj) || obj.hideRender || isInstanceSource(doc, obj)) continue;
    const m = worldMatrix(doc, obj);
    marks?.matrices.set(obj.id, m);
    const first = triMat.length;
    if (obj.type === 'LIGHT') {
      const l = obj.data;
      const dir = new Vector3(0, 0, -1).transformDirection(m);
      const origin = new Vector3().setFromMatrixPosition(m);
      const uAxis = new Vector3(1, 0, 0).transformDirection(m);
      const vAxis = new Vector3(0, 1, 0).transformDirection(m);
      (l.portal && l.kind === 'AREA' ? portals : lights).push({
        kind: l.kind, color: l.color, energy: l.energy, radius: l.radius, size: l.size, spot: (l.spotSize * Math.PI) / 360, blend: l.spotBlend, castShadow: l.castShadow !== false,
        shape: l.shape ?? 'SQUARE', sizeY: l.sizeY ?? l.size, spread: ((l.spread ?? 180) * Math.PI) / 360, soft: Boolean(l.softFalloff),
        position: [origin.x, origin.y, origin.z], direction: [dir.x, dir.y, dir.z], u: [uAxis.x, uAxis.y, uAxis.z], v: [vAxis.x, vAxis.y, vAxis.z],
        group: groupOf(obj.lightGroup), nodes: l.useNodes && l.nodes ? l.nodes : null, linked: obj.lightLinking ? obj : null,
        rays: rayBits(obj), bounces: l.maxBounces ?? 1024, met: l.multipleImportance !== false,
      });
      continue;
    }
    stands(obj, m);
    if (obj.type === 'GPENCIL' || obj.type === 'VOLUME') if (!kinds[obj.type === 'VOLUME' ? 'volumes' : 'pencil']) continue;
    if (obj.type === 'GPENCIL') { owner(obj); addGrease(obj, m); mark(`g|${obj.id}`, obj, m, first); continue; }
    if (obj.type === 'VOLUME') { addPoints(obj, m); mark(`v|${obj.id}`, obj, m, first); continue; }
    if (!GEOMETRY_TYPES.has(obj.type)) continue;
    owner(obj);
    // Simulation domains and flows are places, not things; a baked liquid domain is the liquid.
    if (obj.smoke || obj.smokeFlow || obj.fluidFlow || (obj.fluid && !simBaked(obj))) continue;
    addTriangles(obj, m);
    mark(`o|${obj.id}`, obj, m, first);
    if (obj.particles?.length) addParticles(obj);
  }
  // Light linking goes by the numbers objects have here, so it waits until all have one.
  const objectIds = objects.map((o) => o.id);
  for (const l of lights) { if (l.linked) Object.assign(l, linkMasks(doc, l.linked, objectIds)); delete l.linked; }
  const glowing = materials.map((x) => Boolean(x.nodes || x.emission?.some((c) => c > 0)));
  const shines = new Set();
  if (doc.lightCollections?.length) triMat.forEach((m, i) => { if (glowing[m]) shines.add(triObj[i]); });
  const assetNames = [...new Set(objects.map((o) => o.asset))];
  const camObj = getObject(doc, doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
  // What the lens is belongs to the frame itself; where the camera stands, and how wide it sees, to the moment.
  const lens = camObj && still !== doc ? getObject(still, camObj.id) ?? camObj : camObj;
  const r = doc.render;
  const w = width ?? Math.max(1, Math.round((r.width * r.percent) / 100));
  const h = height ?? Math.max(1, Math.round((r.height * r.percent) / 100));
  const eye = camObj ? eyeCamera(doc, cameraData(still, lens), worldMatrix(doc, camObj)) : null;
  if (marks && camObj) { marks.matrices.set(camObj.id, eye.matrix); marks.wide = cameraDescription(cameraData(doc, camObj), eye.matrix, w, h).tanHalf; }
  const camera = camObj ? cameraDescription(eye.data, eye.matrix, w, h) : cameraDescription({ kind: 'PERSP', lens: 50, sensor: 36 }, new Matrix4().lookAt(new Vector3(7, -7, 5), new Vector3(0, 0, 0), new Vector3(0, 0, 1)).setPosition(7, -7, 5));
  const glows = shines.size ? glowLinks(doc, objectIds, (i) => shines.has(i)) : null;
  const volumes = bare ? [] : sceneVolumes(still, { frame: still === doc ? frame : still.frame, images, motion }).filter((v) => showsVolume(kinds, getObject(doc, v.id)));
  for (const v of volumes) {
    const obj = getObject(doc, v.id);
    if (!obj) continue;
    const bits = rayBits(obj) & (layerLook(doc, obj).indirectOnly ? ~RAY.CAMERA : ALL_RAYS);
    if (bits !== ALL_RAYS) v.rays = bits;
    if ((glows || lights.some((l) => l.receive)) && objectIndex.has(v.id)) v.object = objectIndex.get(v.id);
  }
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), triMat: new Int32Array(triMat), triObj: new Int32Array(triObj),
    vertexColors: anyColors ? new Float32Array(vertexColors) : null,
    volumes, moving: volumes.some((v) => v.blur),
    worldVolume: !bare && still.world.useNodes ? worldMedium(still.world, sceneBox(positions), images) : null,
    places, triPlace: Int32Array.from(triPlace), infos, triInfo: infos.length > 1 ? Int32Array.from(triInfo) : null, layers: layers.finish(positions.length / 3), clouds: bare ? {} : pointClouds(doc, frame), props: { ...(doc.customProps ?? {}) },
    // Materials that light may pass: shadows ask them how much.
    passes: materials.map((x) => (x.alpha ?? 1) < 1 || Boolean(x.nodes && mayPass(x.nodes))),
    materials, lights, portals: portals.length ? portals.map(({ linked, nodes, ...x }) => portalOf(x)) : null, camera, width: w, height: h,
    lightGroups: groupNames,
    // Objects that only take shadows, and the values that materials hand out by name.
    catchers: objects.some((o) => o.catcher) ? Uint8Array.from(objects.map((o) => Number(o.catcher))) : null,
    // Holes in the picture, and which kinds of rays meet each triangle.
    holdouts: objects.some((o) => o.holdout) ? Uint8Array.from(objects.map((o) => Number(o.holdout))) : null,
    triRays: triRays.some((x) => x !== ALL_RAYS) ? Uint8Array.from(triRays) : null,
    glowLinks: glows,
    aovs: (layer?.aovs ?? []).map((a) => a.name),
    // Cryptomatte: every object and material by the hash of its name.
    crypto: {
      objects: Float32Array.from(objects.map((o) => cryptoHash(o.name))), objectNames: objects.map((o) => o.name), objectGroups: Int32Array.from(objects.map((o) => o.group)), objectIndex: Int32Array.from(objects.map((o) => o.index)),
      materials: Float32Array.from(materials.map((m) => cryptoHash(m.name ?? 'Material'))), materialNames: materials.map((m) => m.name ?? 'Material'),
      assetNames, assets: Float32Array.from(assetNames.map(cryptoHash)), assetOf: Int32Array.from(objects.map((o) => assetNames.indexOf(o.asset))),
    },
    world: { color: still.world.color, strength: still.world.strength, nodes: still.world.useNodes ? still.world.nodes : null, group: groupOf(still.world.lightGroup) },
    settings: { aoDistance: doc.world.aoDistance ?? 10, mist: { start: 5, depth: 25, falloff: 'QUADRATIC', ...(doc.world.mist ?? {}) }, samples: r.samples, bounces: r.bounces, clampDirect: r.clampDirect ?? 0, clampIndirect: r.clampIndirect ?? 10, exposure: r.exposure, gamma: r.gamma, filmTransparent: r.filmTransparent, viewTransform: r.viewTransform, denoise: r.denoise, seed: r.seed, viewCurves: r.viewCurves, whiteBalance: r.whiteBalance },
  };
}

const sceneBox = (positions) => { const box = { min: [0, 1, 2].map(() => Infinity), max: [0, 1, 2].map(() => -Infinity) }; for (let i = 0; i < positions.length; i++) { const k = i % 3; box.min[k] = Math.min(box.min[k], positions[i]); box.max[k] = Math.max(box.max[k], positions[i]); } return positions.length ? box : { min: [-5, -5, -5], max: [5, 5, 5] }; };

/** The points a Point Density node gathers: a particle system's, or an object's vertices, with a colour each. */
function pointClouds(doc, frame) {
  const out = {};
  for (const material of doc.materials ?? []) {
    if (!material.useNodes) continue;
    for (const node of everyNode(material.nodes)) {
      if (node.type !== 'TEX_POINT_DENSITY') continue;
      const v = node.values ?? {};
      const obj = getObject(doc, v.object);
      if (!obj) continue;
      const [points, colors] = [[], []];
      if (v.point_source === 'OBJECT') {
        const mesh = evaluatedMesh(doc, obj, { frame, render: true });
        const m = worldMatrix(doc, obj);
        const q = new Vector3();
        const normals = v.vertex_color_source === 'VERTEX_NORMAL' && mesh ? vertexNormals(mesh) : null;
        const group = mesh?.vgroups?.find((g) => g.name === v.vertex_attribute_name) ?? mesh?.vgroups?.[0];
        mesh?.verts.forEach((p, i) => {
          q.set(p[0], p[1], p[2]).applyMatrix4(m);
          points.push(q.x, q.y, q.z);
          const weight = group?.w[i] ?? 0;
          colors.push(...(normals ? normals[i] : v.vertex_color_source === 'VERTEX_WEIGHT' ? [weight, weight, weight] : mesh.colors?.[i] ?? [1, 1, 1]).slice(0, 3));
        });
      } else {
        for (const system of obj.particles ?? []) {
          const [now, then] = [particlesAt(doc, obj, system, frame), v.particle_color_source === 'PARTICLE_AGE' ? null : particlesAt(doc, obj, system, frame - 1)];
          const list = system.kind === 'HAIR' ? now.flat() : now;
          const before = then && system.kind === 'HAIR' ? then.flat() : then;
          list.forEach((p, i) => {
            points.push(p[0], p[1], p[2]);
            const speed = before?.[i] && before.length === list.length ? v3.mul(v3.sub(p, before[i]), doc.render?.fps ?? 24) : [0, 0, 0];
            const first = system.frameStart ?? 1;
            const age = Math.max(0, Math.min(1, (frame - (p.birth ?? first + (((system.frameEnd ?? 200) - first) * i) / Math.max(1, list.length))) / Math.max(1, p.life ?? system.lifetime ?? 50)));
            const fast = v3.len(speed);
            colors.push(...(!before ? [age, age, age] : v.particle_color_source === 'PARTICLE_SPEED' ? [fast, fast, fast] : speed));
          });
        }
      }
      out[node.id] = { radius: Math.max(1e-3, v.radius ?? 0.3), points: Float32Array.from(points), colors: Float32Array.from(colors) };
    }
  }
  return out;
}

// ─────────────── shading

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function basis(n) {
  const ref = Math.abs(n[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0];
  const t = v3.norm(v3.cross(ref, n));
  return [t, v3.cross(n, t)];
}

function cosineSample(n, r1, r2) {
  const [t, b] = basis(n);
  const phi = 2 * Math.PI * r1;
  const r = Math.sqrt(r2);
  const z = Math.sqrt(Math.max(0, 1 - r2));
  return v3.norm(v3.add(v3.add(v3.mul(t, r * Math.cos(phi)), v3.mul(b, r * Math.sin(phi))), v3.mul(n, z)));
}

/** A direction at a cosine from another, turned about it. */
function turned(d, z, a) {
  const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const side = v3.norm(v3.cross(ref, d));
  const up = v3.cross(d, side);
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return v3.norm(v3.add(v3.mul(d, z), v3.add(v3.mul(side, r * Math.cos(a)), v3.mul(up, r * Math.sin(a)))));
}

/** The smooth normal where a ray met a triangle, on the side `d` goes to. */
function leavingNormal(scene, h, d) {
  const o = h.tri * 9;
  const [u, v, w] = [h.u, h.v, 1 - h.u - h.v];
  const nrm = scene.normals;
  const out = v3.norm([0, 1, 2].map((k) => nrm[o + k] * w + nrm[o + 3 + k] * u + nrm[o + 6 + k] * v));
  return v3.dot(out, d) < 0 ? v3.mul(out, -1) : out;
}
/**
 * Light under the surface, from where the ray went in to where it comes out: a random walk through a medium that gives the surface
 * its colour, or (BURLEY) a jump over a disc by the profile such walks leave. Returns { position, normal, weight } or null when it was absorbed.
 */
function subsurfaceWalk(scene, bvh, start, n, view, surf, { albedo, n: facing, eta }, throughput, random) {
  const scale = surf.subsurfaceScale ?? 0.05;
  const method = surf.subsurfaceMethod ?? 'RANDOM_WALK';
  const ior = Math.max(1.01, Math.min(3.8, eta));
  const reach = surf.subsurfaceRadius.map((r) => Math.max(0, r * scale));
  if (method === 'BURLEY') return subsurfaceDisc(scene, bvh, start, n, albedo, reach, random);
  const g = Math.max(0, Math.min(0.9, surf.subsurfaceAnisotropy ?? 0));
  const { alpha, sigma, weight: first } = subsurfaceMedium(albedo, method === 'RANDOM_WALK_SKIN' ? skinReach(albedo, reach, ior) : reach.map((r) => r / (4 * Math.PI)), g);
  let weight = first;
  let p = v3.sub(start, v3.mul(n, 1e-5));
  // Bent into the surface at a small mirror; skin lets half of it in evenly.
  let d;
  if (method === 'RANDOM_WALK_SKIN' && random() < 0.5) d = cosineSample(v3.mul(facing, -1), random(), random());
  else {
    const rough = method === 'RANDOM_WALK_SKIN' ? 1 : surf.subsurfaceRoughness ?? (surf.roughness ?? 0.5) ** 2;
    const m = drawMirror(facets(facing, view, { ax: Math.max(1e-3, rough) }), view, random(), random());
    d = m && bend(view, m.h, m.c, ior);
  }
  if (!d || v3.dot(d, n) >= 0) return null;
  const hit = {};
  for (let step = 0; step < 2048; step++) {
    // One channel's distance is sampled, all three are weighed against it.
    const share = [0, 1, 2].map((k) => Math.max(1e-9, throughput[k] * weight[k] * (step ? alpha[k] : 1)));
    const sum = share[0] + share[1] + share[2];
    const r = random() * sum;
    const c = r < share[0] ? 0 : r < share[0] + share[1] ? 1 : 2;
    const t = -Math.log(1 - random()) / sigma[c];
    const h = intersect(scene, bvh, p[0], p[1], p[2], d[0], d[1], d[2], t, false, hit);
    const far = h ? h.t : t;
    const pass = sigma.map((s) => Math.exp(-s * far));
    const value = h ? pass : pass.map((x, k) => x * sigma[k]);
    const pdf = (share[0] * value[0] + share[1] * value[1] + share[2] * value[2]) / sum;
    if (!(pdf > 0)) return null;
    weight = weight.map((w, k) => (w * value[k] * (h ? 1 : alpha[k])) / pdf);
    p = v3.add(p, v3.mul(d, far));
    if (h) return { position: p, normal: leavingNormal(scene, h, d), weight };
    if (step > 8) {
      const q = Math.min(0.98, Math.max(...weight));
      if (random() > q) return null;
      weight = weight.map((w) => w / q);
    }
    if (g) { const q = (1 - g * g) / (1 - g + 2 * g * random()); d = turned(d, Math.max(-1, Math.min(1, (1 + g * g - q * q) / (2 * g))), 2 * Math.PI * random()); continue; }
    const z = 1 - 2 * random();
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const a = 2 * Math.PI * random();
    d = [s * Math.cos(a), s * Math.sin(a), z];
  }
  return null;
}
/** The jump: a point on a disc looked at from the normal or a side, weighed by the three ways it could have been found. */
function subsurfaceDisc(scene, bvh, start, n, albedo, reach, random) {
  const d = profileReach(albedo, reach);
  const [t, b] = basis(n);
  const axes = [n, t, b];
  const pick = random();
  const k = pick < 0.5 ? 0 : pick < 0.75 ? 1 : 2;
  const chance = [0.25, 0.25, 0.25];
  chance[k] = 0.5;
  const [N, T, B] = [axes[k], axes[(k + 1) % 3], axes[(k + 2) % 3]];
  const { r, height } = profileRadius(d[Math.min(2, Math.floor(random() * 3))], random());
  const turn = 2 * Math.PI * random();
  let q = v3.add(start, v3.add(v3.mul(N, height), v3.add(v3.mul(T, r * Math.cos(turn)), v3.mul(B, r * Math.sin(turn)))));
  const down = v3.mul(N, -1);
  const object = scene.triObj?.[intersect(scene, bvh, start[0] + n[0] * 1e-3, start[1] + n[1] * 1e-3, start[2] + n[2] * 1e-3, -n[0], -n[1], -n[2], 1e-2, false, {})?.tri];
  const pdf = d.reduce((x, e) => x + profileValue(e, r) / 3, 0);
  let left = 2 * height;
  const found = [];
  let sum = 0;
  for (let i = 0; i < 8 && found.length < 4; i++) {
    const h = intersect(scene, bvh, q[0], q[1], q[2], down[0], down[1], down[2], left, false, {});
    if (!h) break;
    q = v3.add(q, v3.mul(down, h.t));
    if (object === undefined || scene.triObj?.[h.tri] === object) {
      const normal = leavingNormal(scene, h, n);
      const flat = [0, 1, 2].map((a) => chance[[0, 1, 2].find((m) => axes[m] === axes[a])] * Math.abs(v3.dot(axes[a], normal)));
      const own = flat[k];
      const real = v3.dist(q, start);
      const w = d.map((e) => ((profileValue(e, real) / Math.max(1e-12, pdf)) * own) / Math.max(1e-9, flat[0] ** 2 + flat[1] ** 2 + flat[2] ** 2));
      const size = (w[0] + w[1] + w[2]) / 3;
      if (size > 0) { found.push({ position: [...q], normal, w, size }); sum += size; }
    }
    q = v3.add(q, v3.mul(down, 1e-5));
    left -= h.t + 1e-5;
  }
  let u = random() * sum;
  for (const f of found) { if (u < f.size) return { position: f.position, normal: f.normal, weight: f.w.map((x, c) => (x * albedo[c] * sum) / f.size) }; u -= f.size; }
  return null;
}
/** Whether there is an inside to walk through: something behind the surface, seen from within. */
function hasInside(scene, bvh, pos, n) {
  const h = intersect(scene, bvh, pos[0] - n[0] * 1e-3, pos[1] - n[1] * 1e-3, pos[2] - n[2] * 1e-3, -n[0], -n[1], -n[2], Infinity);
  return Boolean(h);
}



/** The light group of the light picked last by sampleLight or volumeLight, and the diffuse share of sampleLight's answer. */
const picked = { group: -1, diffuse: [0, 0, 0] };

/** The surface at a hit: a material's plain values, or its node tree evaluated at this point. */
/**
 * The shadow terminator fix (Hanika, "Hacking the Shadow Terminator", which Cycles uses): the hit point moved up onto the
 * tangent planes of the triangle's corners where it lies below them, blended by the barycentric weights. A flat triangle
 * (normals all equal to its face) does not move. `o` is the triangle's offset in the 9-float arrays; a, b, c weigh its corners.
 */
export function terminatorOffset(positions, normals, o, p, a, b, c) {
  let x = 0;
  let y = 0;
  let z = 0;
  const weights = [a, b, c];
  for (let k = 0; k < 3; k++) {
    const i = o + k * 3;
    const d = Math.min(0, (p[0] - positions[i]) * normals[i] + (p[1] - positions[i + 1]) * normals[i + 1] + (p[2] - positions[i + 2]) * normals[i + 2]);
    x -= weights[k] * d * normals[i];
    y -= weights[k] * d * normals[i + 1];
    z -= weights[k] * d * normals[i + 2];
  }
  return [p[0] + x, p[1] + y, p[2] + z];
}

/** The surface a material makes at a point. `ctx` comes from pointContext. */
function surfaceAt(material, ctx) {
  if (material.nodes) {
    const { position, normal } = ctx;
    const bsdf = evalShader(material.nodes, ctx);
    if (bsdf) {
      // Displacement seen as shading: the slope of the height, unless the geometry alone is to move.
      if (material.displacementMethod !== 'TRUE' && treeUses(material.nodes, 'Displacement')) {
        const e = 5e-4;
        const ref = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        const t = v3.norm(v3.cross(ref, normal));
        const b = v3.cross(normal, t);
        const height = (dir, k) => { const du = ctx.uvAlong?.(dir) ?? [0, 0]; const d = evalDisplacement(material.nodes, { ...ctx, position: v3.add(position, v3.mul(dir, k)), uv: [ctx.uv[0] + du[0] * k, ctx.uv[1] + du[1] * k] }); return d ? v3.dot(d, normal) : 0; };
        const dt = (height(t, e) - height(t, -e)) / (2 * e);
        const db = (height(b, e) - height(b, -e)) / (2 * e);
        return { ...bsdf, normal: v3.norm(v3.sub(bsdf.normal ? v3.norm(bsdf.normal) : normal, v3.add(v3.mul(t, dt), v3.mul(b, db)))) };
      }
      return bsdf;
    }
  }
  return material;
}

function worldColor(scene, dir, ray = null, depth = 0, noSun = false) {
  const w = scene.world;
  if (w.nodes) {
    const cam = cameraRows(scene.camera);
    const c = evalWorld(w.nodes, { normal: dir, images: scene.images, depth, ray, noSun, camera: cam.to, cameraBack: cam.from, sceneProps: scene.props });
    if (c) return c;
  }
  return w.color.map((c) => c * w.strength);
}

/**
 * Where a world's light comes from, when some of it comes from small bright places: a table of directions to draw from, and
 * the sun of a sky apart as a light of its own. Null for even worlds: rays find those by themselves.
 */
const SKIES = new WeakMap();
const SKY = SKY_CELLS;
function skyLight(scene) {
  if (SKIES.has(scene)) return SKIES.get(scene);
  let out = null;
  const nodes = [...everyNode(scene.world?.nodes)];
  if (nodes.some((n) => ['TEX_ENVIRONMENT', 'TEX_IMAGE', 'TEX_SKY'].includes(n.type))) {
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    let sun = null;
    for (const n of nodes) {
      const v = n.values ?? {};
      if (n.type !== 'TEX_SKY' || v.sky_type !== 'NISHITA' || v.sun_disc === false || sun) continue;
      const s = skyFor(v).sun;
      if (s.up + s.half <= 0) continue;
      const seen = worldColor(scene, s.sun, { kind: 'DIFFUSE' }, 1);
      const without = worldColor(scene, s.sun, { kind: 'DIFFUSE' }, 1, true);
      const glow = seen.map((x, k) => Math.max(0, x - without[k]));
      // The disc's rim is darker: four fifths of the middle on average.
      if (lum(glow) > 0) sun = { kind: 'SUN', color: glow, energy: 0.8 * 2 * Math.PI * (1 - Math.cos(s.half)), radius: s.half, direction: v3.mul(s.sun, -1), castShadow: true, group: scene.world.group ?? -1, disc: true };
    }
    const [W, H] = SKY;
    const weight = new Float64Array(W * H);
    let [sum, most] = [0, 0];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let l = 0;
      for (const [x, y] of [[0.25, 0.3], [0.75, 0.5], [0.4, 0.8]]) l += lum(worldColor(scene, skyDirection((i + x) / W, (j + y) / H), { kind: 'DIFFUSE' }, 1, Boolean(sun))) / 3;
      const area = Math.sin(((j + 0.5) / H) * Math.PI);
      weight[j * W + i] = Math.max(0, l) * area;
      sum += weight[j * W + i];
      most = Math.max(most, l);
    }
    const mean = sum / (W * H * (2 / Math.PI));
    let table = null;
    if (sum > 0 && most > mean * 4) {
      // A little everywhere, for what lies between the looks.
      const total = new Float64Array(W * H + 1);
      for (let c = 0; c < W * H; c++) { const area = Math.sin(((Math.floor(c / W) + 0.5) / H) * Math.PI); weight[c] = (0.95 * weight[c]) / sum + (0.05 * area) / (W * H * (2 / Math.PI)); total[c + 1] = total[c] + weight[c]; }
      table = { weight, total };
    }
    if (sun || table) out = { sun, table };
  }
  if (scene.portals && !(scene.world?.strength === 0 && !nodes.length)) out = { sun: null, table: null, ...out, portals: scene.portals };
  if (out) { out.ways = Boolean(out.table || out.portals); out.asks = Boolean(scene.world?.nodes && asksRay(scene.world.nodes)); }
  SKIES.set(scene, out);
  return out;
}
/** A way to the world's light and what comes from there, as often as it was drawn; null where there is none to look for. `chance`: how often it is picked. */
function drawSky(scene, sky, pos, random, next) {
  const d = drawWay(sky, pos, random);
  const chance = d ? wayChance(sky, pos, d) : 0;
  return chance > 0 ? { d, chance, radiance: worldColor(scene, d, next, next.depth ?? 1, Boolean(sky.sun)).map((c) => c / chance) } : null;
}

/** What reaches a point along a way: nothing behind something solid, a share of each colour through clear things and volumes. */
function lightThrough(scene, bvh, from, dir, dist, random, block = null, rays = RAY.SHADOW) {
  let tr = [1, 1, 1];
  if (bvh !== NOTHING) {
    if (!block && !scene.passes?.some(Boolean)) { if (intersect(scene, bvh, from[0], from[1], from[2], dir[0], dir[1], dir[2], dist, true, {}, rays)) return null; } else {
      let p = from;
      let left = dist;
      const hit = {};
      for (let i = 0; i < 64; i++) {
        const h = intersect(scene, bvh, p[0], p[1], p[2], dir[0], dir[1], dir[2], left, false, hit, rays);
        if (!h) break;
        // Light linking lets a light go through what does not stop it.
        if (block && !block[scene.triObj[h.tri]]) { p = v3.add(p, v3.mul(dir, h.t + 1e-4)); left -= h.t + 1e-4; if (i === 63 && left > 0) i--; continue; }
        const index = scene.triMat[h.tri];
        if (!scene.passes?.[index]) return null;
        const at = pointAt(scene, h, p, dir);
        const s = surfaceAt(scene.materials[index], pointContext(scene, bvh, h, { p: at.p, n: at.n, uv: at.uv, rd: dir, length: h.t, depth: i + 1, ray: { kind: 'SHADOW', transparent: i }, entering: at.entering, random }));
        if (s.portal) return null;
        // A holdout is a hole for the eye only: light does not come through.
        const clear = s.holdout ? 0 : 1 - Math.max(0, Math.min(1, s.alpha ?? 1));
        tr = tr.map((x, k) => x * clear * (s.tint?.[k] ?? 1) * (s.weight ?? 1) * (s.filter?.[k] ?? 1));
        if (Math.max(...tr) < 1e-4) return null;
        p = v3.add(at.p, v3.mul(dir, 1e-4));
        left -= h.t + 1e-4;
      }
    }
    const media = mediaOf(scene, rays);
    if (media.length) { const through = mediaThrough(media, from, dir, dist, random, scene.images); if (!through) return null; tr = tr.map((x, c) => x * through[c]); }
  }
  return tr;
}

/** Where a ray hit: the point, the smooth normal on the ray's side, the place on the UV map. */
function pointAt(scene, h, ro, rd) {
  const t = h.tri;
  const [u, v, w] = [h.u, h.v, 1 - h.u - h.v];
  const o = t * 9;
  const nrm = scene.normals;
  const p = [ro[0] + rd[0] * h.t, ro[1] + rd[1] * h.t, ro[2] + rd[2] * h.t];
  let n = v3.norm([nrm[o] * w + nrm[o + 3] * u + nrm[o + 6] * v, nrm[o + 1] * w + nrm[o + 4] * u + nrm[o + 7] * v, nrm[o + 2] * w + nrm[o + 5] * u + nrm[o + 8] * v]);
  const entering = v3.dot(n, rd) < 0;
  if (!entering) n = v3.mul(n, -1);
  const uvs = scene.uvs;
  return { p, n, entering, u, v, w, o, uv: [uvs[t * 6] * w + uvs[t * 6 + 2] * u + uvs[t * 6 + 4] * v, uvs[t * 6 + 1] * w + uvs[t * 6 + 3] * u + uvs[t * 6 + 5] * v] };
}

/** A lamp's own tree: what it makes of the light going this way. */
function lampColor(scene, light, toPoint, dist) {
  if (!light.nodes) return null;
  const back = v3.cross(light.u, light.v);
  return evalLight(light.nodes, { normal: [v3.dot(toPoint, light.u), v3.dot(toPoint, light.v), v3.dot(toPoint, back)], position: light.position, view: toPoint, rayLength: dist, depth: 1, ray: { kind: 'SHADOW' }, images: scene.images, uv: [0, 0] });
}

const lightCount = (scene, sky, glowing) => scene.lights.length + (sky?.sun ? 1 : 0) + (sky?.ways ? 1 : 0) + (glowing ? 1 : 0);
/** What a ray thrown about evenly from a surface is, for trees that ask. */
const EVEN = { kind: 'DIFFUSE', singular: false, diffuse: 1, glossy: 0, transparent: 0, transmission: 0, depth: 1 };
const evenRay = (ray, depth) => ({ ...ray, kind: 'DIFFUSE', singular: false, diffuse: ray.diffuse + 1, depth: depth + 1 });
/** Every kind of ray, or only the evenly thrown ones for light that is another to each kind. */
const askedBy = (asks, rays = ALL_RAYS) => (asks ? rays & RAY.DIFFUSE : rays);

/** What a place on something that glows sends towards a ray. `out`: what surfaceAt says of it. */
function glowSeen(scene, bvh, g, pos, random, ray) {
  const seen = pointAt(scene, { tri: g.tri, u: g.u, v: g.v, t: g.dist }, pos, g.toLight);
  const m = scene.materials[scene.triMat[g.tri]];
  const s = surfaceAt(m, m.nodes ? pointContext(scene, bvh, g, { p: seen.p, n: seen.n, uv: seen.uv, rd: g.toLight, length: g.dist, depth: ray.depth, ray, entering: seen.entering, random }) : null);
  const glow = glowOf(s);
  if (!s.glowBelow || !(s.sheen > 0 || s.coat > 0) || !(Math.max(...glow) > 0)) return glow;
  const back = v3.mul(g.toLight, -1);
  const bent = s.normal ? v3.norm(s.normal) : null;
  const n = bent && v3.dot(bent, back) > 0 ? bent : seen.n;
  const { cover } = makeLobes(s, n, back, { flat: seen.n, entering: seen.entering, scattered: true });
  return glow.map((x, c) => x * cover[c]);
}

/**
 * One light, drawn evenly from all (what glows is one of them): { light, toLight, dist, radiance, chance } with what would arrive with nothing in the way, or
 * null. `chance`: how often this way is picked, per solid angle, for light that rays meet too. `next`: the ray that would go there; `alone`: none will.
 */
function drawLight(scene, bvh, pos, random, sky, { next = EVEN, alone = false } = {}) {
  const lights = scene.lights;
  const glowing = glowLights(scene, bvh);
  const count = lightCount(scene, sky, glowing);
  if (!count) return null;
  const i = Math.floor(random() * count) % count;
  const world = lights.length + (sky?.sun ? 1 : 0);
  if (sky?.ways && i === world) {
    const light = { castShadow: true, group: scene.world.group ?? -1, bounces: Infinity, rays: askedBy(sky.asks), any: true };
    // Portals alone do not find all of it, so without rays that find the rest they are no help.
    const s = alone && !sky.table ? null : drawSky(scene, sky, pos, random, next);
    return s && Math.max(...s.radiance) > 0 ? { count, light, toLight: s.d, dist: 1e6, radiance: s.radiance, chance: s.chance / count } : { count, light, dark: true };
  }
  if (glowing && i === count - 1) {
    const g = drawGlow(scene, glowing, pos, random);
    const object = g ? scene.triObj[g.tri] : -1;
    const link = scene.glowLinks?.[object];
    const asks = g && glowing.asks[scene.triMat[g.tri]];
    const light = { castShadow: true, group: scene.crypto?.objectGroups[object] ?? -1, bounces: Infinity, rays: askedBy(asks, g ? scene.triRays?.[g.tri] : ALL_RAYS), any: true, receive: link?.receive ?? null, block: link?.block ? blockedBySelf(link, object) : null };
    const glow = g && glowSeen(scene, bvh, g, pos, random, next);
    return glow && Math.max(...glow) > 0 ? { count, light, toLight: g.toLight, dist: g.dist, radiance: glow.map((x) => x / g.pdf), chance: g.pdf / count } : { count, light, dark: true };
  }
  const light = i < lights.length ? lights[i] : sky.sun;
  let toLight;
  let dist;
  let radiance;
  let chance = 0;
  if (light.disc) {
    toLight = turned(v3.mul(light.direction, -1), 1 - random() * (1 - Math.cos(light.radius)), 2 * Math.PI * random());
    dist = 1e6;
    radiance = v3.mul(light.color, light.energy);
  } else {
    const lamp = sampleLamp(light, pos, random);
    if (!lamp || !(Math.max(...lamp.radiance) > 0)) return { light, count, dark: true };
    ({ toLight, dist } = lamp);
    radiance = lamp.pdf > 0 ? v3.mul(lamp.radiance, 1 / lamp.pdf) : lamp.radiance;
    if (light.met) chance = lamp.pdf / count;
  }
  const own = lampColor(scene, light, v3.mul(toLight, -1), dist);
  if (own) radiance = radiance.map((x, c) => x * own[c]);
  return { count, light, toLight, dist, radiance, chance };
}

/** Something that glows is seen from outside: its own far side never shines through it. */
const blockedBySelf = (link, object) => (link.own ??= Object.assign(Uint8Array.from(link.block), { [object]: 1 }));

/** Direct light on a surface's lobes from one randomly picked light (the pick is unbiased: its result is multiplied by the count). `under`: where light from below starts; `object`: whose surface it is; `scatters`: how often the path did; `alone`: no ray goes on from here that could meet the lamp too. */
function sampleLight(scene, bvh, pos, n, set, random, { under = pos, thick = 0, object = -1, scatters = 0, alone = false, next = EVEN } = {}) {
  picked.diffuse = [0, 0, 0];
  const l = drawLight(scene, bvh, pos, random, skyLight(scene), { next, alone });
  if (!l) return [0, 0, 0];
  picked.group = l.light.group ?? -1;
  if (l.dark || scatters > l.light.bounces || (l.light.receive && object >= 0 && !l.light.receive[object])) return [0, 0, 0];
  const { toLight, dist, count } = l;
  // The sun of a sky in a mirror is found by the rays that bounce there.
  const value = lobeValue(set, toLight, { disc: l.light.disc, chance: alone ? 0 : l.chance, rays: l.light.rays, any: l.light.any });
  if (!(Math.max(...value.diffuse, ...value.spec) > 0)) return [0, 0, 0];
  let { radiance } = l;
  if (l.light.castShadow) {
    // A strand is so thin that light comes through it: the way starts on its far side.
    const from = thick ? v3.add(pos, v3.mul(toLight, thick * 1.2)) : v3.dot(toLight, n) < 0 ? v3.sub(under, v3.mul(n, 1e-4)) : v3.add(pos, v3.mul(n, 1e-4));
    const tr = lightThrough(scene, bvh, from, toLight, dist - 2e-4, random, l.light.block);
    if (!tr) return [0, 0, 0];
    radiance = radiance.map((x, k) => x * tr[k]);
  }
  picked.diffuse = value.diffuse.map((x, k) => x * radiance[k] * count);
  return value.spec.map((x, k) => x * radiance[k] * count + picked.diffuse[k]);
}

// ─────────────── volumes

/** Everything that fills space in a scene, the world's air too. */
const MEDIA = new WeakMap();
function mediaOf(scene, rays = 0) {
  let m = MEDIA.get(scene);
  if (!m) {
    m = [...(scene.volumes ?? []), ...(scene.worldVolume ? [scene.worldVolume] : [])];
    m.met = m.some((v) => v.rays !== undefined) ? new Map() : null;
    MEDIA.set(scene, m);
  }
  if (!rays || !m.met) return m;
  if (!m.met.has(rays)) m.met.set(rays, m.filter((v) => (v.rays ?? ALL_RAYS) & rays));
  return m.met.get(rays);
}

/** Light reaching a point in a volume from one random light, as the medium there throws it on. */
function volumeLight(scene, bvh, pos, random, incoming, shape, { object = -1, scatters = 0 } = {}) {
  const l = drawLight(scene, bvh, pos, random, skyLight(scene));
  if (!l) return [0, 0, 0];
  picked.group = l.light.group ?? -1;
  const { light } = l;
  if (l.dark || scatters > light.bounces || !((light.rays ?? ALL_RAYS) & RAY.VOLUME) || (light.receive && object >= 0 && !light.receive[object])) return [0, 0, 0];
  let { radiance } = l;
  if (l.light.castShadow) {
    const tr = lightThrough(scene, bvh, pos, l.toLight, l.dist - 1e-3, random, l.light.block);
    if (!tr) return [0, 0, 0];
    radiance = radiance.map((x, c) => x * tr[c]);
  }
  const way = shape.at(v3.dot(incoming, l.toLight));
  const k = l.count * way * (l.chance > 0 ? shareOf(l.chance, way) : 1);
  return radiance.map((x) => x * k);
}

const [DD, , GD, , TD, , VD, , EM, EN, DC, GC, TC, AO, MIST] = LIGHT_PASSES.keys();
/** A plain white diffuse surface: what light meets on its way out from under one. */
const white = (n) => makeLobes({ baseColor: [1, 1, 1], metallic: 0, transmission: 0, specular: 0, roughness: 1 }, n, n);
const LOBE = { DIFF: 0, GLOSS: 2, TRANS: 4, VOL: 6 };

/**
 * One path from the camera. With `lp` ({ v: 13×3 numbers, g: 3 per light group, obj, mat }), what it gathers is also sorted into the
 * light passes and light groups, and the first thing it hits is noted for cryptomatte.
 */
export function tracePath(scene, bvh, origin, direction, random, aovs, lp = null, caught = null, screen = null) {
  // The last surface a path may scatter on still gets light straight from the lamps, and the ray that leaves it may find what glows.
  const bounces = scene.settings.bounces + 1;
  if (scene.moving && !scene.shutter) setMoment(random());
  let [ro, rd] = [origin, direction];
  const color = [0, 0, 0];
  let throughput = [1, 1, 1];
  let alpha = 0;
  let absorptions = 0;
  // How much of what lies behind is covered by colours the eye has already gone through (veil).
  let veiled = 0;
  const sky = skyLight(scene);
  // Nothing has scattered yet: what is seen is what the camera sees, through clear things too.
  let straight = true;
  // What the ray is now, for the trees that ask, and how often it did what.
  const ray = { kind: 'CAMERA', singular: false, diffuse: 0, glossy: 0, transparent: 0, transmission: 0 };
  // A sun in the sky was already counted where the ray last scattered.
  let sunSeen = false;
  const glowing = glowLights(scene, bvh);
  const choices = lightCount(scene, sky, glowing);
  const { clampDirect, clampIndirect } = scene.settings;
  /** Light that came after so many bounces (what is seen straight on and first light count as none), cut where it is too much at once. */
  const within = (c, bounced) => {
    const most = 3 * (bounced > 0 ? clampIndirect : clampDirect) || Infinity;
    const all = Math.abs(c[0]) + Math.abs(c[1]) + Math.abs(c[2]);
    return all > most ? c.map((x) => (x * most) / all) : all >= 0 ? c : [0, 0, 0];
  };
  // The kinds the ray is of, and how often it went this way from where it last scattered: what lamps it meets are weighed by it.
  let bits = RAY.CAMERA;
  let chance = Infinity;
  let start = ro;
  let gone = 0;
  let scattered = 0;
  const go = (kind, { singular = false, world = false, sun = false, below = false, way = 0 } = {}) => {
    bits = bitsOf(kind, below); chance = way; start = ro; gone = 0; scattered++;
    ray.kind = kind; ray.singular = singular; straight = false;
    if (kind === 'DIFFUSE') ray.diffuse++; else if (kind === 'GLOSSY') ray.glossy++; else if (kind === 'TRANSMISSION') ray.transmission++;
    sunSeen = (world || sun) && Boolean(sky?.sun);
  };
  const linkedLamps = scene.lights.some((l) => l.block);
  const linkedLights = scene.glowLinks?.some((l) => l?.block);
  const hit = {};
  // How many times the path has scattered, and the lobe of its first scattering.
  let scatters = 0;
  let lobe = -1;
  // The object the ray scattered on last: light linking asks whether what glows shines on it.
  let from = -1;
  const sort = (slot, c, group) => {
    if (!lp) return;
    for (let k = 0; k < 3; k++) lp.v[slot * 3 + k] += c[k];
    if (group >= 0) for (let k = 0; k < 3; k++) lp.g[group * 3 + k] += c[k];
  };
  // Light that reaches the eye: glow and the world straight on, else its lobe's direct or indirect.
  const arrive = (c, group, straight) => sort(scatters === 0 ? straight : scatters === 1 ? lobe : lobe + 1, c, group);
  /** Lamps have no body: a ray meets all that lie before what it hits, and goes on. */
  const meetLamps = (far, media) => {
    for (const light of scene.lights) {
      if (!light.met && !straight) continue;
      if (!lampSeen(light.rays, bits) || (light.block && !straight) || (from >= 0 && light.receive && !light.receive[from])) continue;
      const lamp = lampHit(light, start, rd, gone + far);
      if (!lamp || lamp.t <= gone || !(Math.max(...lamp.radiance) > 0)) continue;
      const tr = media.length ? mediaThrough(media, ro, rd, lamp.t - gone, random, scene.images) : null;
      if (media.length && !tr) continue;
      add(light, lamp, tr);
    }
  };
  const add = (light, lamp, tr) => {
    const own = lampColor(scene, light, v3.mul(rd, -1), lamp.t);
    const k = straight ? 1 : shareOf(chance, lamp.pdf / choices);
    const light1 = within(throughput.map((x, c) => x * lamp.radiance[c] * k * (own?.[c] ?? 1) * (tr?.[c] ?? 1)), scattered - 1);
    for (let c = 0; c < 3; c++) color[c] += light1[c];
    if (lp) arrive(light1, light.group ?? -1, EM);
  };
  /** A lamp with blockers of its own is looked for past everything that is none of them. */
  const meetLinkedLamps = () => {
    for (const light of scene.lights) {
      if (!light.block || !light.met || !lampSeen(light.rays, bits) || (from >= 0 && light.receive && !light.receive[from])) continue;
      const lamp = lampHit(light, ro, rd);
      const tr = lamp && lightThrough(scene, bvh, ro, rd, lamp.t - 2e-4, random, light.castShadow ? light.block : new Uint8Array(light.block.length));
      if (tr) add(light, lamp, tr);
    }
  };
  /** How much counts of what this ray finds on something that glows, `t` from where it set out: the rest was looked for there. */
  const glowShare = (tri, t) => (straight || !glowing || chance === Infinity || (glowing.asks[scene.triMat[tri]] && ray.kind !== 'DIFFUSE') ? 1 : shareOf(chance, glowChance(scene, glowing, tri, rd, t) / choices));
  /** And things that glow with blockers of their own. */
  const meetLinkedGlows = (depth) => {
    if (from < 0) return;
    for (const g of linkedGlows(scene, bvh, ro, rd, from, bits)) {
      const seen = pointAt(scene, g.h, g.ro, rd);
      const m = scene.materials[scene.triMat[g.h.tri]];
      const s = surfaceAt(m, m.nodes ? pointContext(scene, bvh, g.h, { p: seen.p, n: seen.n, uv: seen.uv, rd, length: g.h.t, depth: depth + 1, ray, entering: seen.entering, random }) : null);
      const own = glowOf(s);
      const k = glowShare(g.h.tri, v3.dist(ro, seen.p));
      const glow = within(throughput.map((x, c) => x * own[c] * k), scattered - 1);
      for (let c = 0; c < 3; c++) color[c] += glow[c];
      if (lp) arrive(glow, scene.crypto?.objectGroups[scene.triObj[g.h.tri]] ?? -1, EM);
    }
  };
  const color3 = (slot, c) => { if (lp) for (let k = 0; k < 3; k++) lp.v[slot * 3 + k] += c[k]; };
  for (let depth = 0; depth <= bounces; depth++) {
    const h = intersect(scene, bvh, ro[0], ro[1], ro[2], rd[0], rd[1], rd[2], Infinity, false, hit, bits);
    const media = mediaOf(scene, bits);
    if (scene.lights.length) meetLamps(h ? h.t : 1e7, media);
    if (media.length) {
      // What the media give off on the way, what they take, and whether the ray scatters in one.
      const event = mediaWalk(media, ro, rd, h ? h.t : 1e6, random, throughput, (given) => {
        const glow = within(given, scattered - 1);
        for (let c = 0; c < 3; c++) color[c] += glow[c];
        if (lp) { if (straight && lp.obj < 0) lp.obj = -2; arrive(glow, -1, EM); }
      }, scene.images);
      if (event) {
        if (straight) alpha = 1;
        if (lp && straight && lp.obj < 0) lp.obj = -2;
        if (event.lost || depth === bounces) break;
        const { p } = event;
        const shape = phaseAt(event);
        const found = volumeLight(scene, bvh, p, random, rd, shape, { object: event.v.object, scatters: scattered });
        const light = within(throughput.map((x, c) => x * found[c]), scattered);
        for (let c = 0; c < 3; c++) color[c] += light[c];
        if (lp) {
          sort(scatters === 0 ? VD : lobe + 1, light, picked.group);
          if (scatters === 0) lobe = LOBE.VOL;
          scatters++;
        }
        const cos = shape.sample(random());
        rd = turned(rd, cos, 2 * Math.PI * random());
        ro = p;
        from = event.v.object ?? -1;
        go('VOLUME', { world: true, way: shape.at(cos) });
        if (linkedLamps) meetLinkedLamps();
        if (linkedLights) meetLinkedGlows(depth);
        continue;
      }
    }
    if (!h) {
      if (!straight || !scene.settings.filmTransparent) {
        let w = worldColor(scene, rd, ray, depth, sunSeen);
        if (sky?.ways && !straight && chance !== Infinity && !(sky.asks && ray.kind !== 'DIFFUSE')) {
          const k = shareOf(chance, wayChance(sky, start, rd) / choices);
          // A sun that only rays find is not shared.
          const shared = sky.sun && !sunSeen ? worldColor(scene, rd, ray, depth, true) : w;
          w = w.map((x, c) => x - shared[c] * (1 - k));
        }
        const light = within(throughput.map((x, c) => x * w[c]), scattered - 1);
        for (let c = 0; c < 3; c++) color[c] += light[c];
        if (lp) arrive(light, scene.world.group ?? -1, EN);
      }
      // What was taken on the way, by clear things and by air, covers what lies behind.
      if (straight) alpha = scene.settings.filmTransparent ? Math.max(0, 1 - (throughput[0] + throughput[1] + throughput[2]) / 3) : 1;
      if (lp && scatters === 0 && lp.obj === -1) lp.v[MIST * 3] = lp.v[MIST * 3 + 1] = lp.v[MIST * 3 + 2] = 1;
      break;
    }
    const t = h.tri;
    const object = scene.triObj?.[t] ?? -1;
    if (straight && scene.holdouts?.[object]) { alpha = veiled; break; }
    if (straight) alpha = 1;
    const nrm = scene.normals;
    const at = pointAt(scene, h, ro, rd);
    const { p: hitPos, entering, uv, u, v, w, o } = at;
    let { n } = at;
    let pos = hitPos;
    // Shadow and reflected rays leave a smooth surface from where its vertex normals say it is, not from the flat triangle
    // (Cycles' shadow terminator offset); rays going in or through start at the real hit.
    if (entering) pos = terminatorOffset(scene.positions, nrm, o, pos, w, u, v);
    const material = scene.materials[scene.triMat[t]] ?? scene.materials[0];
    const flat = n;
    const ctx = material.nodes ? pointContext(scene, bvh, h, { p: pos, n, uv, rd, length: h.t, depth, ray, entering, random, screen, light: (s) => litBy(scene, bvh, pos, flat, v3.mul(rd, -1), s, scene.triObj?.[t] ?? -1) }) : null;
    let surf = surfaceAt(material, ctx);
    if (surf.hair) surf = { ...surf, hair: { ...surf.hair, thick: ctx?.hair?.thickness ?? 0.002 } };
    if (surf.weight && surf.weight !== 1) throughput = throughput.map((x) => x * surf.weight);
    // A bump or normal map bends the shading normal; it stays on the side the ray came from.
    if (surf.normal) { const bent = v3.norm(surf.normal); if (v3.dot(bent, rd) < 0) n = bent; }
    if (scene.vertexColors && scene.vertexColors[o] >= 0) {
      const vc = scene.vertexColors;
      surf = { ...surf, baseColor: [vc[o] * w + vc[o + 3] * u + vc[o + 6] * v, vc[o + 1] * w + vc[o + 4] * u + vc[o + 7] * v, vc[o + 2] * w + vc[o + 5] * u + vc[o + 8] * v].map((x, c) => x * surf.baseColor[c]) };
    }
    if (caught && scatters === 0 && scene.catchers?.[scene.triObj[t]]) {
      // Seen straight on, a shadow catcher is the light it would get with nothing in the way against what it does get; the eye goes on through it.
      const seed = Math.floor(random() * 4294967296);
      const free = sampleLight(scene, NOTHING, pos, n, white(n), mulberry(seed), { object: scene.triObj[t], alone: true });
      const lit = sampleLight(scene, bvh, pos, n, white(n), mulberry(seed), { object: scene.triObj[t], alone: true });
      const dir = cosineSample(n, random(), random());
      const sky = worldColor(scene, dir);
      const open = !intersect(scene, bvh, pos[0] + n[0] * 1e-4, pos[1] + n[1] * 1e-4, pos[2] + n[2] * 1e-4, dir[0], dir[1], dir[2], Infinity, true, {}, RAY.SHADOW);
      for (let c = 0; c < 3; c++) { caught.free += free[c] + sky[c]; caught.lit += lit[c] + (open ? sky[c] : 0); }
      caught.hit = true;
      ro = v3.add(hitPos, v3.mul(rd, 1e-4));
      gone += h.t + 1e-4;
      // Not counted as a bounce, but never for ever.
      if (++absorptions < 4096) depth--;
      continue;
    }
    if (lp && scatters === 0 && lp.obj === -1) {
      lp.obj = scene.triObj?.[t] ?? -1;
      lp.mat = scene.triMat[t];
      // Mist: how far into the mist the first surface stands, by the world's start, depth and falloff.
      const m = scene.settings.mist ?? { start: 5, depth: 25, falloff: 'QUADRATIC' };
      const x = Math.max(0, Math.min(1, (h.t - m.start) / Math.max(1e-6, m.depth)));
      const mist = m.falloff === 'LINEAR' ? x : m.falloff === 'INVERSE_QUADRATIC' ? Math.sqrt(x) : x * x;
      lp.v[MIST * 3] = lp.v[MIST * 3 + 1] = lp.v[MIST * 3 + 2] = mist;
      // Ambient occlusion: one cosine ray within the world's AO distance, on random numbers of its own so the image stays the same.
      if (lp.rng) {
        const dir = cosineSample(n, lp.rng(), lp.rng());
        const open = !intersect(scene, bvh, pos[0] + n[0] * 1e-4, pos[1] + n[1] * 1e-4, pos[2] + n[2] * 1e-4, dir[0], dir[1], dir[2], scene.settings.aoDistance ?? 10, true, {}, RAY.SHADOW);
        if (open) lp.v[AO * 3] = lp.v[AO * 3 + 1] = lp.v[AO * 3 + 2] = 1;
      }
    }
    if (straight && aovs && aovs.depth == null) { aovs.depth = h.t; aovs.normal = n; aovs.position = pos; aovs.uv = uv; aovs.materialIndex = scene.triMat[t]; aovs.objectIndex = scene.crypto?.objectIndex?.[scene.triObj?.[t]] ?? 0; aovs.albedo = surf.baseColor ?? null; aovs.emission = surf.emission ?? null;
      if (scene.motion) {
        const at = (side) => [0, 1, 2].map((k) => side.positions[o + k] * w + side.positions[o + 3 + k] * u + side.positions[o + 6 + k] * v);
        const here = projectTo(scene.camera, hitPos, scene.width, scene.height);
        const [b, a] = [scene.motion.before, scene.motion.after].map((side) => projectTo(side.camera, at(side), scene.width, scene.height));
        if (here) aovs.vector = [b ? here[0] - b[0] : 0, b ? b[1] - here[1] : 0, a ? a[0] - here[0] : 0, a ? here[1] - a[1] : 0];
      }
      if (scene.aovs?.length && material.nodes) aovs.named = scene.aovs.map((name) => evalAOV(material.nodes, name, ctx));
    }
    const view = v3.mul(rd, -1);
    let set = null;
    const lobesHere = () => (set ??= makeLobes(surf, n, view, { flat, entering, scattered: ray.diffuse > 0, deep: () => hasInside(scene, bvh, hitPos, n) }));
    const shine = () => {
      if (!surf.emission || !(surf.emission[0] || surf.emission[1] || surf.emission[2])) return;
      const link = from >= 0 ? scene.glowLinks?.[object] : null;
      // One with blockers of its own was counted where the ray set out.
      if (link && (link.block || (link.receive && !link.receive[from]))) return;
      const over = surf.glowBelow && (surf.sheen > 0 || surf.coat > 0) ? lobesHere().cover : [1, 1, 1];
      const k = glowShare(t, gone + h.t);
      const glow = within(throughput.map((x, c) => x * surf.emission[c] * over[c] * k), scattered - 1);
      for (let c = 0; c < 3; c++) color[c] += glow[c];
      if (lp) arrive(glow, scene.crypto?.objectGroups[scene.triObj?.[t]] ?? -1, EM);
    };
    // A layer of a drawing by itself: its share of the colour is taken as it is, without chance.
    if (material.veil && straight) {
      const a = Math.max(0, Math.min(1, surf.alpha ?? 1));
      for (let c = 0; c < 3; c++) { color[c] += throughput[c] * a * surf.emission[c]; throughput[c] *= 1 - a; }
      alpha = veiled = 1 - (1 - veiled) * (1 - a);
      if (veiled >= 1) break;
      ro = v3.add(hitPos, v3.mul(rd, 1e-4));
      gone += h.t + 1e-4;
      if (++absorptions < 4096) depth--;
      continue;
    }
    // Some glow whether or not the ray goes through (a flame: glowing and clear).
    if (surf.glowing) shine();
    // A partly transparent surface: the ray may pass straight through.
    if ((surf.alpha ?? 1) < 1 && random() >= surf.alpha) {
      // A holdout cuts a hole in the picture.
      if (surf.holdout) { if (straight) alpha = veiled; break; }
      ro = v3.add(hitPos, v3.mul(rd, 1e-4));
      gone += h.t + 1e-4;
      if (surf.tint) throughput = throughput.map((x, c) => x * surf.tint[c]);
      if (surf.filter) throughput = throughput.map((x, c) => x * surf.filter[c]);
      ray.transparent++;
      // Not a bounce, but never for ever.
      if (++absorptions < 4096) depth--;
      continue;
    }
    if (!surf.glowing) shine();
    if (surf.filter) throughput = throughput.map((x, c) => x * surf.filter[c]);
    if (surf.portal) {
      // The ray goes on somewhere else, as if it had only passed through.
      const { color: share, position, direction: way } = surf.portal;
      throughput = throughput.map((x, c) => x * share[c]);
      if (way && v3.len(way) > 1e-9) rd = v3.norm(way);
      ro = v3.add(v3.dist(position, pos) < 1e-9 ? hitPos : position, v3.mul(rd, 1e-4));
      // No lamp was looked for through it.
      chance = Infinity; start = ro; gone = 0;
      ray.transparent++;
      if (++absorptions < 4096) depth--;
      continue;
    }
    if (depth === bounces) break;
    lobesHere();
    const thick = surf.hair?.thick ?? 0;
    const found = sampleLight(scene, bvh, pos, n, set, random, { under: hitPos, thick, object, scatters: scattered, next: evenRay(ray, depth) }).map((x, c) => x * throughput[c]);
    const direct = within(found, scattered);
    for (let c = 0; c < 3; c++) color[c] += direct[c];
    if (lp) {
      if (scatters === 0) {
        // The colours of the lobes at the first surface, so that colour × light gives the image.
        for (const l of set.lobes) { color3(l.cls === 'D' ? DC : l.cls === 'T' ? TC : GC, l.color); if (l.shine) color3(GC, l.shine); }
        const diffuse = picked.diffuse.map((x, c) => (found[c] ? (x * throughput[c] * direct[c]) / found[c] : 0));
        const below = set.lobes.some((l) => l.cls === 'T' && l.spread);
        sort(below ? TD : DD, diffuse, picked.group);
        sort(GD, direct.map((x, c) => x - diffuse[c]), picked.group);
      } else sort(lobe + 1, direct, picked.group);
    }
    // The next bounce: one of the lobes.
    const next = lobeDraw(set, random);
    if (!next) break;
    throughput = throughput.map((x, c) => x * next.weight[c]);
    if (!(Math.max(...throughput) > 0)) break;
    if (next.under) {
      const walk = subsurfaceWalk(scene, bvh, hitPos, n, view, surf, next.under, throughput.map((x, c) => x * next.under.albedo[c]), random);
      if (!walk) break;
      throughput = throughput.map((x, c) => x * walk.weight[c]);
      const out = sampleLight(scene, bvh, walk.position, walk.normal, white(walk.normal), random, { object, scatters: scattered, next: evenRay(ray, depth) }).map((x, c) => x * throughput[c]);
      const light = within(out, scattered);
      for (let c = 0; c < 3; c++) color[c] += light[c];
      if (scatters === 0) lobe = LOBE.DIFF;
      if (lp) sort(scatters === 0 ? DD : lobe + 1, light, picked.group);
      rd = cosineSample(walk.normal, random(), random());
      ro = v3.add(walk.position, v3.mul(walk.normal, 1e-4));
      go('DIFFUSE', { world: true, way: Math.max(0, v3.dot(walk.normal, rd)) / Math.PI });
    } else {
      rd = next.d;
      // Into the surface: from the real hit, not the lifted point, or the ray starts outside it.
      ro = thick ? v3.add(pos, v3.mul(rd, thick * 1.2)) : next.below ? v3.sub(hitPos, v3.mul(flat, 1e-4)) : v3.add(pos, v3.mul(flat, 1e-4));
      go(next.kind, { below: Boolean(next.below), way: next.chance, ...(next.spread ? { world: true } : { singular: next.rough <= SHARP, sun: next.rough > 0.1 }) });
      if (scatters === 0) lobe = next.cls === 'H' || next.cls === 'D' ? LOBE.DIFF : next.kind === 'GLOSSY' ? LOBE.GLOSS : LOBE.TRANS;
    }
    scatters++;
    from = object;
    if (linkedLamps) meetLinkedLamps();
    if (linkedLights) meetLinkedGlows(depth);
    // Russian roulette after a few bounces, so dark paths end early without bias.
    if (depth > 2) {
      const q = Math.min(0.95, Math.max(throughput[0], throughput[1], throughput[2]));
      if (random() > q) break;
      throughput = throughput.map((x) => x / q);
    }
  }
  return [color[0], color[1], color[2], alpha];
}

const NOTHING = { nodes: [], order: [] };

/** The light on a surface as one number per colour, for trees that go on working with it: every lamp, and the world around. */
function litBy(scene, bvh, pos, n, view, surf, object = -1) {
  const random = mulberry((Math.abs(Math.sin(pos[0] * 12.9898 + pos[1] * 78.233 + pos[2] * 37.719)) * 4294967296) >>> 0);
  const turn = surf.normal && v3.dot(v3.norm(surf.normal), view) > 0 ? v3.norm(surf.normal) : n;
  const out = [0, 0, 0];
  const looks = Math.max(4, scene.lights.length * 4);
  const set = makeLobes({ ...surf, subsurface: 0 }, turn, view, { flat: n });
  for (let i = 0; i < looks; i++) { const l = sampleLight(scene, bvh, pos, turn, set, random, { object, alone: true }); for (let c = 0; c < 3; c++) out[c] += l[c] / looks; }
  const table = Boolean(skyLight(scene)?.table);
  const albedo = surf.baseColor.map((c) => c * (1 - (surf.metallic ?? 0)) * (1 - (surf.transmission ?? 0)));
  for (let i = 0; !table && i < 8; i++) {
    const d = cosineSample(turn, random(), random());
    if (intersect(scene, bvh, pos[0] + n[0] * 1e-4, pos[1] + n[1] * 1e-4, pos[2] + n[2] * 1e-4, d[0], d[1], d[2], Infinity, true, {}, RAY.DIFFUSE)) continue;
    const w = worldColor(scene, d, { kind: 'DIFFUSE' }, 1, true);
    for (let c = 0; c < 3; c++) out[c] += (w[c] * albedo[c]) / 8;
  }
  return out;
}

/**
 * Renders rows y0…y1−1 into `out` (Float32Array RGBA, linear, added up over `samples`). Row `baseRow` is the first row
 * of `out`, so a worker can hand in a buffer of just the rows it was given.
 */
export function renderRows(scene, bvh, y0, y1, out, { samples = scene.settings.samples, firstSample = 0, aovs = null, baseRow = 0, light = null, x0 = 0, x1 = scene.width } = {}) {
  const { width, height } = scene;
  const still = scene.camera;
  const groups = scene.lightGroups?.length ?? 0;
  const lp = light ? { v: new Float64Array(LIGHT_PASSES.length * 3), g: new Float64Array(groups * 3), obj: -1, mat: -1 } : null;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y - baseRow) * width + x;
      const i = p * 4;
      const random = mulberry((y * 65537 + x * 257 + firstSample * 1009 + scene.settings.seed + 1) >>> 0);
      // Cryptomatte: how many samples saw each object and material first.
      const seenObj = light ? new Map() : null;
      const seenMat = light ? new Map() : null;
      const seenAsset = light ? new Map() : null;
      const caught = scene.catchers ? { free: 0, lit: 0, hit: false, times: 0, behind: [0, 0, 0, 0] } : null;
      for (let s = 0; s < samples; s++) {
        const [px, py] = [x + random(), y + random()];
        if (scene.shutter) openShutter(scene, random(), (y + 1) / height); // a rolling shutter goes by whole rows
        const seen = cameraRay(scene.camera, px, py, width, height, random);
        if (!seen) { if (!scene.settings.filmTransparent) out[i + 3]++; continue; } // a panorama shows nothing here
        const [origin, dir, worth] = seen;
        // The first sample fills the passes; the denoiser's helpers are sums over all of them.
        const opening = s === 0 && firstSample === 0;
        const aov = aovs && (opening || aovs.guide) ? {} : null;
        if (lp) { lp.v.fill(0); lp.g.fill(0); lp.obj = -1; lp.mat = -1; lp.rng = mulberry((y * 92821 + x * 689 + (firstSample + s) * 7919 + scene.settings.seed + 3) >>> 0); }
        if (caught) caught.hit = false;
        let c = tracePath(scene, bvh, origin, dir, random, aov, lp, caught, [px / width, 1 - py / height]);
        if (worth) { for (let k = 0; k < 3; k++) c[k] *= worth[k]; if (lp) { for (let k = 0; k < 30; k++) lp.v[k] *= worth[k % 3]; for (let k = 0; k < lp.g.length; k++) lp.g[k] *= worth[k % 3]; } }
        if (caught?.hit) { caught.times++; for (let k = 0; k < 4; k++) caught.behind[k] += c[k]; c = [0, 0, 0, 0]; }
        if (lp) {
          for (let k = 0; k < LIGHT_PASSES.length * 3; k++) light.v[p * LIGHT_PASSES.length * 3 + k] += lp.v[k];
          for (let k = 0; k < groups * 3; k++) light.g[p * groups * 3 + k] += lp.g[k];
          if (lp.obj >= 0) { seenObj.set(lp.obj, (seenObj.get(lp.obj) ?? 0) + 1); seenMat.set(lp.mat, (seenMat.get(lp.mat) ?? 0) + 1); const a = scene.crypto.assetOf[lp.obj]; seenAsset.set(a, (seenAsset.get(a) ?? 0) + 1); }
        }
        for (let k = 0; k < 4; k++) out[i + k] += c[k];
        if (aov && aovs.guide) for (let k = 0; k < 3; k++) { aovs.guide.albedo[p * 3 + k] += aov.albedo?.[k] ?? 0; aovs.guide.normal[p * 3 + k] += aov.normal?.[k] ?? 0; }
        if (aov && opening) {
          aovs.depth[p] = aov.depth ?? 0;
          if (aovs.extra) {
            const put = (name, value, n) => { if (value && aovs.extra[name]) for (let k = 0; k < n; k++) aovs.extra[name][p * n + k] = value[k]; };
            put('position', aov.position, 3); put('uv', aov.uv, 2); put('albedo', aov.albedo, 3); put('emission', aov.emission, 3); put('vector', aov.vector, 4);
            if (aov.named && aovs.extra.named) aov.named.forEach((value, k) => { if (value) for (let j = 0; j < 3; j++) aovs.extra.named[(p * aov.named.length + k) * 3 + j] = value[j]; });
            if (aovs.extra.materialIndex && aov.materialIndex != null) aovs.extra.materialIndex[p] = aov.materialIndex + 1;
            if (aovs.extra.objectIndex && aov.objectIndex != null) aovs.extra.objectIndex[p] = aov.objectIndex;
          }
          if (aov.normal) { aovs.normal[p * 3] = aov.normal[0]; aovs.normal[p * 3 + 1] = aov.normal[1]; aovs.normal[p * 3 + 2] = aov.normal[2]; }
        }
      }
      if (caught?.times) {
        // Only now is it known how dark the shadow is here: it darkens what lies behind, or stands alone where nothing does.
        const share = caught.free > 0 ? Math.max(0, Math.min(1, caught.lit / caught.free)) : 1;
        for (let k = 0; k < 3; k++) out[i + k] += caught.behind[k] * share;
        out[i + 3] += caught.behind[3] + (caught.times - caught.behind[3]) * (1 - share);
        if (aovs?.extra?.shadow) aovs.extra.shadow[p] = (caught.times / samples) * (1 - share);
      }
      if (light) {
        // The six most seen, as (id, share) pairs: three layers of two ranks each.
        for (const [seen, table, ids] of [[seenObj, light.objects, scene.crypto.objects], [seenMat, light.materials, scene.crypto.materials], [seenAsset, light.assets, scene.crypto.assets]]) {
          const ranked = [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, CRYPTO_RANKS);
          ranked.forEach(([index, count], r) => { table[p * CRYPTO_RANKS * 2 + r * 2] = ids[index] ?? 0; table[p * CRYPTO_RANKS * 2 + r * 2 + 1] = count / samples; });
        }
      }
    }
  }
  scene.camera = still;
}

/**
 * Buffers for the light passes, light groups and cryptomatte of `pixels` pixels, to hand to renderRows as `light`.
 * Light sums over samples; cryptomatte holds shares already.
 */
export function lightPassBuffers(scene, pixels) {
  return {
    v: new Float32Array(pixels * LIGHT_PASSES.length * 3),
    g: new Float32Array(pixels * (scene.lightGroups?.length ?? 0) * 3),
    objects: new Float32Array(pixels * CRYPTO_RANKS * 2),
    materials: new Float32Array(pixels * CRYPTO_RANKS * 2),
    assets: new Float32Array(pixels * CRYPTO_RANKS * 2),
  };
}

/**
 * The passes as images (RGBA, linear) from summed buffers: each lobe's light with its colour divided out, as Blender gives them,
 * the colours, glow and world, one Combined image per light group, and cryptomatte layers (id, share, id, share).
 */
export function lightPassImages(scene, buffers, samples) {
  const { width, height } = scene;
  const pixels = width * height;
  const n = LIGHT_PASSES.length;
  const image = () => ({ width, height, data: new Float32Array(pixels * 4) });
  const out = Object.fromEntries(LIGHT_PASSES.map((name) => [name, image()]));
  const colourOf = { 0: DC, 1: DC, 2: GC, 3: GC, 4: TC, 5: TC };
  for (let p = 0; p < pixels; p++) {
    for (let slot = 0; slot < n; slot++) {
      const target = out[LIGHT_PASSES[slot]].data;
      for (let k = 0; k < 3; k++) {
        let value = buffers.v[(p * n + slot) * 3 + k] / samples;
        if (colourOf[slot] != null) {
          const colour = buffers.v[(p * n + colourOf[slot]) * 3 + k] / samples;
          value = colour > 1e-6 ? value / colour : 0;
        }
        target[p * 4 + k] = value;
      }
      target[p * 4 + 3] = 1;
    }
  }
  const groups = scene.lightGroups ?? [];
  out.lightGroups = Object.fromEntries(groups.map((name, gi) => {
    const img = image();
    for (let p = 0; p < pixels; p++) { for (let k = 0; k < 3; k++) img.data[p * 4 + k] = buffers.g[(p * groups.length + gi) * 3 + k] / samples; img.data[p * 4 + 3] = 1; }
    return [name, img];
  }));
  for (const [key, table] of [['CryptoObject', buffers.objects], ['CryptoMaterial', buffers.materials], ['CryptoAsset', buffers.assets]]) {
    for (let layer = 0; layer < CRYPTO_RANKS / 2; layer++) {
      const img = image();
      for (let p = 0; p < pixels; p++) for (let k = 0; k < 4; k++) img.data[p * 4 + k] = table[p * CRYPTO_RANKS * 2 + layer * 4 + k];
      out[`${key}${String(layer).padStart(2, '0')}`] = img;
    }
  }
  out.cryptoManifest = { CryptoObject: Object.fromEntries(scene.crypto.objectNames.map((name) => [name, murmur3(name).toString(16).padStart(8, '0')])), CryptoMaterial: Object.fromEntries(scene.crypto.materialNames.map((name) => [name, murmur3(name).toString(16).padStart(8, '0')])), CryptoAsset: Object.fromEntries(scene.crypto.assetNames.map((name) => [name, murmur3(name).toString(16).padStart(8, '0')])) };
  return out;
}


/** The whole image in one call. Returns { width, height, data } with data averaged (linear). */
export function renderImage(scene, { samples = scene.settings.samples, onProgress = null, passes = false } = {}) {
  const bvh = buildBVH(scene.positions, scene.shutter);
  const data = new Float32Array(scene.width * scene.height * 4);
  const light = passes ? lightPassBuffers(scene, scene.width * scene.height) : null;
  for (let y = 0; y < scene.height; y++) {
    renderRows(scene, bvh, y, y + 1, data, { samples, light });
    onProgress?.((y + 1) / scene.height);
  }
  for (let i = 0; i < data.length; i++) data[i] /= samples;
  const out = { width: scene.width, height: scene.height, data };
  if (light) out.passes = lightPassImages(scene, light, samples);
  return out;
}

/** An edge-preserving smoothing filter over a rendered image: neighbours count less the more their colour differs. */
export function denoiseImage(img, radius = 2, sigma = 0.25) {
  const { width: w, height: h, data } = img;
  const out = new Float32Array(data.length);
  const inv = 1 / (2 * sigma * sigma);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const sum = [0, 0, 0];
      let total = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = (ny * w + nx) * 4;
          const d = (data[i] - data[j]) ** 2 + (data[i + 1] - data[j + 1]) ** 2 + (data[i + 2] - data[j + 2]) ** 2;
          const k = Math.exp(-d * inv) * Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius || 1));
          sum[0] += data[j] * k; sum[1] += data[j + 1] * k; sum[2] += data[j + 2] * k;
          total += k;
        }
      }
      out[i] = sum[0] / total; out[i + 1] = sum[1] / total; out[i + 2] = sum[2] / total; out[i + 3] = data[i + 3];
    }
  }
  return { width: w, height: h, data: out };
}

// ─────────────── output

const toSrgb = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
/** A filmic curve (Narkowicz's fit): highlights roll off instead of clipping. */
export const filmic = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);

/** Linear floats → display RGBA8 with exposure, view transform and gamma. */
export function toDisplay(img, { exposure = 0, gamma = 1, viewTransform = 'FILMIC', viewCurves = null, whiteBalance = null } = {}) {
  const bend = viewBend(viewCurves);
  const white = viewWhite(whiteBalance);
  const out = new Uint8ClampedArray(img.width * img.height * 4);
  const k = 2 ** exposure;
  const seen = [0, 0, 0];
  for (let i = 0; i < out.length; i += 4) {
    if (white) { const [r, g, b] = [0, 1, 2].map((c) => (bend ? bend(img.data[i + c], c) : img.data[i + c])); for (let c = 0; c < 3; c++) seen[c] = white[c * 3] * r + white[c * 3 + 1] * g + white[c * 3 + 2] * b; }
    for (let c = 0; c < 3; c++) {
      let x = Math.max(0, (white ? seen[c] : bend ? bend(img.data[i + c], c) : img.data[i + c]) * k);
      x = viewTransform === 'FILMIC' ? filmic(x * 0.6) : Math.min(1, x);
      out[i + c] = toSrgb(Math.max(0, Math.min(1, x))) ** (1 / gamma) * 255 + 0.5;
    }
    out[i + 3] = Math.max(0, Math.min(1, img.data[i + 3])) * 255 + 0.5;
  }
  return out;
}
