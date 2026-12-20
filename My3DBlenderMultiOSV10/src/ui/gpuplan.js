// What programs a scene needs on the graphics card: its node trees written as GLSL, which lobes, media and lights it has, and every program's text.
// A scene that changes only its numbers gets the same texts again, and so the programs already built.
import { everyNode } from '../core/shadepoint.js';
import { pickExtras } from '../core/surface.js';
import { GpuUnsupported } from './gpudevice.js';
import { LIGHT, LIT } from './gpulight.js';
import { glowProgram, meetProgram, meetsLamps } from './gpulamps.js';
import { LOBES } from './gpulobes.js';
import { NodeUnsupported, PLACE, TREE_STRUCTS, bagCode, libraryCode, newBag, writeAOV, writeSurface, writeVolume } from './gpunodes.js';
import './gpunodetable.js';
import { GLOW_CHANCE } from './gpuglow.js';
import { HEAD, MET, PATH, SUM_LAYERS, TRACE, VERTEX, aliveProgram, cameraProgram, catchProgram, chooseProgram, countProgram, directProgram, firstProgram, gatherProgram, groupProgram, groupSumProgram, guideProgram, intersectProgram, jumpProgram, onwardProgram, outputs, pathLayers, shadeProgram, wide, splitOutputs, sumProgram, volumeProgram, walkProgram, worldProgram } from './gpushaders.js';
import { SURFACE_FIELDS, SURFACE_STRUCT, fieldsFor, surfaceLayout, surfaceWrites } from './gpusurface.js';
import { t } from './i18n.js';

/** Programs of which a scene has one at most; the others belong to its materials. */
export const FIXED = ['camera', 'intersect', 'volume', 'plain', 'world', 'choose', 'walk', 'jump', 'met', 'glows', 'direct', 'shade', 'gather', 'onward', 'first', 'guide', 'sum', 'count', 'caught', 'alive', 'group', 'groupSum'];

// What this engine reads of a scene. Anything else that is set belongs to the CPU engine alone: better its picture than a wrong one.
const READ = {
  scene: 'positions normals uvs triMat triObj vertexColors volumes moving worldVolume places triPlace infos triInfo layers clouds props passes materials lights portals camera width height lightGroups catchers holdouts triRays glowLinks aovs crypto world settings motion images shutter',
  camera: 'kind position right up forward tanHalf orthoScale shift aperture focus blades bladeTurn ratio pano eye',
  light: 'kind color energy radius size spot blend castShadow position direction u v group nodes shape sizeY spread soft rays bounces met receive block',
  world: 'color strength nodes group',
  shutter: 'samples row positions normals cameras places matrices volumes table rolling',
  volume: 'id everywhere min max n density flame sigma albedo emission flameColor anisotropy absorb inverse box blur medium phase cell nodes rays object',
};
const readNames = Object.fromEntries(Object.entries(READ).map(([k, names]) => [k, new Set(names.split(' '))]));
/** What a scene holds that only the CPU engine draws: names, for the message. */
export function beyondCard(scene) {
  const out = new Set();
  const idle = (v) => v == null || v === false || v === 0 || (typeof v === 'object' && 'length' in v && !v.length);
  const ask = (kind, label, item) => { for (const [k, v] of Object.entries(item ?? {})) if (!readNames[kind].has(k) && !idle(v)) out.add(`${label}: ${k}`); };
  ask('scene', t('Scene', '장면'), scene);
  ask('camera', t('Camera', '카메라'), scene.camera);
  ask('world', t('World', '월드'), scene.world);
  for (const l of scene.lights) ask('light', t('Light', '라이트'), l);
  for (const v of [...(scene.volumes ?? []), scene.worldVolume]) ask('volume', t('Volume', '볼륨'), v);
  ask('shutter', t('Shutter', '셔터'), scene.shutter);
  return [...out];
}

/** What a surface that glows says to a place it lights, and with \`cover\` what a coat or sheen over its glow takes of it. */
const GLOW_WANT = ['emission', 'weight', 'alpha', 'glowing'];
const COVER_WANT = ['glowBelow', 'normal', 'sheen', 'sheenTint', 'sheenRoughness', 'velvet', 'coat', 'coatIor', 'coatRoughness', 'coatTint', 'coatNormal'];

/**
 * Writes every tree of a scene: what programs there are, which lobes they need. Throws GpuUnsupported naming what has no GLSL. `sky`: what gpuscene.js
 * skyLight says of the world; `glowing`: the list of things that glow (core/glowlights.js).
 */
export function planScene(scene, { stack = 64, maxUniforms = 1024, sky = null, glowing = null } = {}) {
  const problems = beyondCard(scene);
  if (problems.length) throw new GpuUnsupported(problems.join('; '));
  const bagScene = { images: scene.images ?? {}, layers: scene.layers ?? {}, places: scene.places ?? [], props: scene.props ?? {}, clouds: scene.clouds ?? {} };
  // Uniforms hold 1024 vectors on the weakest desktop cards; trees with more numbers than fit carry them in their text.
  const room = Math.min(maxUniforms, 1024) - 72;
  const fitting = (label, prefix, most, write) => {
    const make = (literal) => { const bag = newBag({ prefix, scene: bagScene, literal }); return { bag, written: write(bag) }; };
    try { const made = make(false); return made.bag.slots.length > most(made.bag) ? make(true) : made; } catch (error) { if (!(error instanceof NodeUnsupported)) throw error; problems.push(`${label}: ${error.message}`); return null; }
  };
  const quarter = () => room >> 2;
  const worldLabel = t('World', '월드');
  const kept = (made) => (made?.written ? made.bag : null);

  // What light meets on its way: the world, its air, lamps, and things that let some of it through.
  const world = scene.world.nodes ? kept(fitting(worldLabel, 'w', quarter, (b) => writeSurface(b, scene.world.nodes, 'worldTree', { mode: 'WORLD', displacement: false }))) : null;
  const air = scene.worldVolume?.nodes ? kept(fitting(worldLabel, 'v', quarter, (b) => writeVolume(b, scene.worldVolume.nodes, 'airTree'))) : null;
  const lit = scene.lights.map((l, i) => ({ l, i })).filter(({ l }) => l.nodes);
  const glows = [];
  const lamps = lit.length ? fitting(t('Light', '라이트'), 'l', quarter, (b) => { for (const { l, i } of lit) glows[i] = writeSurface(b, l.nodes, `lamp${i}`, { mode: 'LIGHT', displacement: false }); return true; })?.bag : null;
  const clears = scene.materials.map((m, i) => Boolean(scene.passes?.[i] && m.nodes));
  const shadow = clears.some(Boolean) ? fitting(t('Transparent shadows', '투명 그림자'), 's', quarter, (b) => { scene.materials.forEach((m, i) => { if (clears[i]) clears[i] = writeSurface(b, m.nodes, `clear${i}`, { mode: 'SHADOW', displacement: false }); }); return clears.some(Boolean); }) : null;
  // Things that glow and have blockers of their own are looked at by rays that went past others.
  const shining = new Set();
  if (scene.glowLinks?.some((l) => l?.block)) scene.triObj.forEach((o, i) => { if (scene.glowLinks[o]?.block) shining.add(scene.triMat[i]); });
  const glowTrees = scene.materials.map((m, i) => Boolean(shining.has(i) && m.nodes));
  // Things that glow on the list, looked at from the places they light.
  const listed = scene.materials.map((m, i) => Boolean(glowing?.sides[i] && m.nodes));
  const covered = listed.some(Boolean) && scene.materials.some((m, i) => listed[i] && [...everyNode(m.nodes)].some((n) => ['BSDF_PRINCIPLED', 'BSDF_SHEEN'].includes(n.type)));
  const glow = listed.some(Boolean) ? kept(fitting(t('Emission sampling', '방출 샘플링'), 'h', quarter, (b) => { scene.materials.forEach((m, i) => { if (listed[i]) listed[i] = writeSurface(b, m.nodes, `listed${i}`, { displacement: false, want: new Set([...GLOW_WANT, ...(covered ? COVER_WANT : [])]) }); }); return listed.some(Boolean); })) : null;
  const kits = { world, air, lamps, shadow: kept(shadow), glow };
  const held = Object.values(kits).reduce((sum, b) => sum + (b?.slots.length ?? 0), 0);
  const shine = glowTrees.some(Boolean) ? kept(fitting(t('Light linking', '라이트 링킹'), 'g', (b) => room - (b.light ? held : 0), (b) => { scene.materials.forEach((m, i) => { if (glowTrees[i]) glowTrees[i] = writeSurface(b, m.nodes, `glow${i}`, { displacement: false }); }); return glowTrees.some(Boolean); })) : null;

  const used = new Set();
  const plain = scene.materials.map(() => true);
  const trees = [];
  scene.materials.forEach((m, i) => {
    if (!m.nodes) return;
    const most = (b) => room - (b.light ? held : 0);
    const made = fitting(m.name, '', most, (b) => writeSurface(b, m.nodes, 'surface', { displacement: m.displacementMethod !== 'TRUE' }));
    if (!made) return;
    const tree = { material: i, bag: kept(made), aovBag: null, has: [] };
    if (tree.bag) { plain[i] = false; for (const k of tree.bag.fields) used.add(k); }
    if (scene.aovs?.length) {
      const named = fitting(m.name, '', most, (b) => { tree.has = scene.aovs.map((name, k) => writeAOV(b, m.nodes, name, `aov${k}`)); return tree.has.some(Boolean); });
      tree.aovBag = kept(named);
    }
    trees.push(tree);
  });
  if (problems.length) throw new GpuUnsupported(problems.join('; '));

  const solid = scene.materials.filter((_, i) => plain[i]);
  for (const m of solid) for (const k of Object.keys(pickExtras(m))) used.add(k);
  const has = (k) => used.has(k) || solid.some((m) => (m[k] ?? 0) > 0);
  const values = (test) => trees.some((x) => x.bag && [...everyNode(scene.materials[x.material].nodes)].some((n) => test(n.values ?? {})));
  const way = (name) => used.has('subsurface') && (values((v) => v.subsurface_method === name || v.falloff === name) || solid.some((m) => m.subsurfaceMethod === name || pickExtras(m).subsurfaceMethod === name));
  if ((used.has('coat') || used.has('sheen')) && solid.some((m) => m.glowBelow)) used.add('glowBelow');
  const coverOf = (m) => m.glowBelow && ['coat', 'sheen'].some((k) => (pickExtras(m)[k] ?? m[k] ?? 0) > 0);
  const media = [...(scene.volumes ?? []), ...(scene.worldVolume ? [scene.worldVolume] : [])];
  const f = {
    fields: fieldsFor(used), stack, media: media.length, grids: media.some((v) => !v.everywhere && !v.medium), cells: media.some((v) => v.medium), air: Boolean(air), turned: media.some((v) => v.inverse) || Boolean(scene.shutter?.volumes?.length), blur: media.some((v) => v.blur), moves: Boolean(scene.shutter), swept: Boolean(scene.shutter?.positions.length), timed: Boolean(scene.shutter) || media.some((v) => v.blur), phases: media.some((v) => v.phase),
    sky: Boolean(sky?.table), clear: Boolean(scene.passes?.some(Boolean)), clearTrees: Boolean(kits.shadow), lamps: Boolean(lamps), catchers: Boolean(scene.catchers), colors: Boolean(scene.vertexColors),
    hair: used.has('hair'), toon: used.has('toon'), film: used.has('thinFilm'), rough: used.has('diffuseRoughness'), metal: has('metallic'), conductor: used.has('conductorN'), evenMirror: used.has('evenMirror'), glass: has('transmission'),
    coat: used.has('coat'), sheen: used.has('sheen'), fibre: used.has('sheen'), velvet: used.has('velvet'), subsurface: used.has('subsurface'), translucent: used.has('translucent'), anisotropic: used.has('anisotropic') || used.has('stretchBy'),
    rays: Boolean(scene.triRays), metMedia: media.some((v) => v.rays !== undefined), holdouts: Boolean(scene.holdouts), blocks: scene.lights.some((l) => l.block), glowLinks: Boolean(scene.glowLinks), glowBlocks: shining.size > 0, glowTrees: Boolean(shine), meets: meetsLamps(scene),
    links: Boolean(scene.glowLinks) || scene.lights.some((l) => l.receive || l.block),
    ways: Boolean(sky?.table || sky?.portals), glowList: Boolean(glowing), listedTrees: Boolean(glow), veil: scene.materials.some((m) => m.veil),
    glowCover: Boolean(glow) && covered && (used.has('coat') || used.has('sheen')), glowCoverPlain: Boolean(glowing) && scene.materials.some((m, i) => plain[i] && glowing.sides[i] && coverOf(m)),
    burley: way('BURLEY'), skin: way('RANDOM_WALK_SKIN'),
    beckmann: values((v) => v.distribution === 'BECKMANN'), shirley: values((v) => v.distribution === 'ASHIKHMIN_SHIRLEY'),
  };
  return { f, trees, plain, kits, clears, glows, shine, glowTrees, listed, sky: Boolean(sky) };
}

// ─────────────── the trees in their programs

/** The trees that a program asks besides its own work, behind functions with fixed names. `parts`: world, air, lamps, shadow; `more`: bags whose library parts go in here too. */
function kit(plan, parts, more = []) {
  const { kits, clears, glows, listed, f } = plan;
  const on = (k) => parts.includes(k) && kits[k];
  const bags = parts.map((k) => kits[k]).filter(Boolean);
  const chain = (list, call) => list.flatMap((yes, i) => (yes ? [`if (i == ${i}) return ${call(i)};`] : [])).join(' ');
  return [
    libraryCode([...bags, ...more]), ...bags.map(bagCode),
    parts.includes('world') ? (kits.world
      ? 'vec3 worldAt(vec3 d, Ray r, float depth, bool noSun) { gNoSun = noSun; Ctx c = nowhere(); c.normal = d; c.ray = r; c.depth = depth; Surf s = worldTree(c); return s.emission * s.weight; }'
      : 'uniform vec3 uWorldColor;\nvec3 worldAt(vec3 d, Ray r, float depth, bool noSun) { return uWorldColor; }') : '',
    on('air') ? 'Med airAt(vec3 p) { Ctx c = nowhere(); c.position = p; c.normal = c.view = vec3(0, 0, 1); return airTree(c); }' : '',
    on('shadow') ? `Surf clearTree(int i, Ctx c) { ${chain(clears, (i) => `clear${i}(c)`)} return emptySurf(); }` : '',
    on('lamps') ? `Surf lampTree(int i, Ctx c) { ${chain(glows, (i) => `lamp${i}(c)`)} return emptySurf(); }
vec3 lampAt(int i, vec3 local, vec3 pos, vec3 w, float dist) { Ctx c = nowhere(); c.position = pos; c.normal = local; c.view = w; c.rayLength = dist; c.depth = 1.0; c.ray = Ray(SHADOW, false, vec4(0)); Surf s = lampTree(i, c); return s.emission * s.weight; }` : '',
    on('glow') ? `Surf listedTree(int i, Ctx c) { ${chain(listed, (i) => `listed${i}(c)`)} return emptySurf(); }` : '',
    parts.includes('glow') && f.glowCoverPlain ? plainCode(f, 'plainOf') : '',
  ].join('\n');
}
const LIGHT_KIT = ['world', 'air', 'lamps', 'shadow', 'glow'];

/** Everything before `main` of a program that runs a material's tree. */
function treeHead(plan, bag, n) {
  const { f } = plan;
  const parts = bag.light ? LIGHT_KIT : [];
  return `${HEAD}${outputs(n)}${PATH}${VERTEX(f)}${MET(f)}${bag.traces || bag.light ? TRACE(f) : ''}${TREE_STRUCTS}${PLACE}${kit(plan, parts, [bag])}${bag.light ? `${LOBES(f)}${LIGHT(f, true)}${LIT(f)}` : ''}
${bagCode(bag)}
uniform int uMaterial;`;
}
const HERE = 'placeOf(v, v.pos, p.rd, p.depth, p.ray, p.screen)';

/** What lamps met and things that glow for some alone need before their own part. */
const meetHead = (plan, n) => `${HEAD}${outputs(n)}${PATH}${VERTEX(plan.f)}${TRACE(plan.f)}${TREE_STRUCTS}${PLACE}${kit(plan, LIGHT_KIT)}${LIGHT(plan.f)}`;
function glowHead(plan, n) {
  const { f, shine, glowTrees } = plan;
  const trees = glowTrees.flatMap((yes, i) => (yes ? [`if (i == ${i}) s = glow${i}(c);`] : [])).join(' ');
  return `${HEAD}${outputs(n)}${PATH}${VERTEX(f)}${TRACE(f)}${TREE_STRUCTS}${PLACE}${kit(plan, shine?.light ? LIGHT_KIT : [], shine ? [shine] : [])}${shine?.light ? `${LOBES(f)}${LIGHT(f, true)}${LIT(f)}` : GLOW_CHANCE}
${shine ? `${bagCode(shine)}\nvec3 glowTree(int i, Ctx c) { Surf s = emptySurf(); ${trees} return s.emission * s.weight; }` : ''}`;
}

/** The body of a material's program: its surface with the normal turned the ray's way and painted colours on it, into the layers. */
const materialMain = (f, surface) => `${f.colors ? 'uniform sampler2D uColors;' : ''}
void main() {
  Path p = loadPath();
  if (!p.alive || inVolume()) discard;
  Vert v = loadVert(p);
  if (v.tri < 0) discard;
  ${surface}
  vec3 n = v.n;
  if (s.bent) { vec3 bent = normalize(s.normal); if (dot(bent, p.rd) < 0.0) n = bent; }
  s.normal = n;
  ${f.colors ? `vec3 k0 = fetch(uColors, v.tri * 3).xyz;
  if (k0.x >= 0.0) s.baseColor *= k0 * v.w.x + fetch(uColors, v.tri * 3 + 1).xyz * v.w.y + fetch(uColors, v.tri * 3 + 2).xyz * v.w.z;` : ''}
  ${surfaceWrites(f.fields)}
}`;
const treeProgram = (plan, bag) => `${treeHead(plan, bag, surfaceLayout(plan.f.fields).layers)}${materialMain(plan.f, `if (v.mat != uMaterial) discard; stage(20); Surf s = surface(${HERE});`)}`;
/** A material without a tree as \`Surf name(int mat)\`, from the table at uPlainAt; \`at\`: where it is in the program that draws them. */
function plainCode(f, name) {
  let at = 1;
  const reads = f.fields.filter((k) => k !== 'normal').map((k) => {
    const n = Array.isArray(SURFACE_FIELDS[k]) ? 3 : 1;
    const code = n === 1 ? `s.${k} = number(row, ${at});` : `s.${k} = vec3(number(row, ${at}), number(row, ${at + 1}), number(row, ${at + 2}));`;
    at += n;
    return code;
  });
  return `
uniform int uPlainAt;
float number(int row, int i) { return fetch(uData, row + i / 4)[i % 4]; }
int plainRowOf(int mat) { return uPlainAt + mat * ${Math.ceil(at / 4)}; }
Surf ${name}(int mat) { int row = plainRowOf(mat); Surf s = emptySurf(); ${reads.join(' ')} return s; }`;
}
/** Materials without a tree: their numbers from a table. */
const plainProgram = (f) => `${HEAD}${outputs(surfaceLayout(f.fields).layers)}${PATH}${VERTEX(f)}${MET(f)}${SURFACE_STRUCT}${plainCode(f, 'plainSurf')}
${materialMain(f, 'if (number(plainRowOf(v.mat), 0) < 0.5) discard; Surf s = plainSurf(v.mat);')}`;
const aovProgram = (plan, bag, names) => `${treeHead(plan, bag, names.length)}
uniform sampler2DArray uFirst0;
void main() {
  Path p = loadPath();
  if (!p.alive || p.depth > 0.0 || p.noted || inVolume()) discard;
  Vert v = loadVert(p);
  // Only where the first surface was just noted: not at a shadow catcher in front of it.
  if (v.tri < 0 || v.mat != uMaterial || int(layer(uFirst0, 0).y) != v.tri) discard;
  stage(20);
  Ctx c = ${HERE};
  ${names.map((has, i) => `O${i} = vec4(${has ? `aov${i}(c)` : 'vec3(0)'}, 1);`).join(' ')}
}`;

/** All the program texts of a plan, by name: each a list, one text for each part of its outputs that the card can write at once. */
export function planPrograms(scene, plan, { most = 8, guide = false } = {}) {
  const { f, trees } = plan;
  const layers = surfaceLayout(f.fields).layers;
  const groups = scene.lightGroups?.length ?? 0;
  const aovs = scene.aovs?.length ?? 0;
  const defines = [f.moves && 'MOVES', f.swept && 'SWEPT', wide(f) && 'LINKS'].filter(Boolean).map((x) => `#define ${x}\n`).join('');
  const one = (source, n) => splitOutputs(defines ? source.replace('#define PI', `${defines}#define PI`) : source, n, most);
  const air = `${TREE_STRUCTS}${kit(plan, ['air'])}`;
  return {
    camera: one(cameraProgram(f), pathLayers(f)), intersect: one(intersectProgram(f), 1), volume: f.media ? one(volumeProgram(f, air), 3) : null,
    plain: plan.plain.some(Boolean) ? one(plainProgram(f), layers) : null,
    trees: trees.map((tree) => ({ ...tree, surface: tree.bag && one(treeProgram(plan, tree.bag), layers), named: tree.aovBag && one(aovProgram(plan, tree.aovBag, tree.has), aovs) })),
    world: one(worldProgram(f, `${TREE_STRUCTS}${kit(plan, ['world', ...(f.ways ? ['lamps'] : [])])}`), 1), choose: one(chooseProgram(f), 6), walk: f.subsurface ? one(walkProgram(f), 3) : null, jump: f.burley ? one(jumpProgram(f), 3) : null,
    met: f.meets ? one(meetProgram(f, meetHead(plan, 1 + groups), groups), 1 + groups) : null, glows: f.glowBlocks ? one(glowProgram(f, glowHead(plan, 1 + groups), groups), 1 + groups) : null,
    direct: one(directProgram(f, `${TREE_STRUCTS}${PLACE}${kit(plan, LIGHT_KIT)}`), 4), shade: one(shadeProgram(f), 4), gather: one(gatherProgram(f), 8), onward: one(onwardProgram(f, air), pathLayers(f)),
    first: one(firstProgram(f), 5), guide: guide ? one(guideProgram(f), 2) : null, sum: one(sumProgram(), SUM_LAYERS.count), count: one(countProgram(), 8),
    caught: f.catchers ? one(catchProgram(), 1) : null, alive: f.catchers || f.clear || f.veil ? one(aliveProgram(), 1) : null,
    group: groups ? one(groupProgram(f, groups), groups) : null, groupSum: groups ? one(groupSumProgram(groups), groups) : null,
  };
}
