// What programs a scene needs on the graphics card: its node trees written as GLSL, which lobes, media and lights it has, and every program's text.
// A scene that changes only its numbers gets the same texts again, and so the programs already built.
import { everyNode } from '../core/shadepoint.js';
import { pickExtras } from '../core/surface.js';
import { GpuUnsupported } from './gpudevice.js';
import { LIGHT, LIT } from './gpulight.js';
import { LOBES } from './gpulobes.js';
import { NodeUnsupported, PLACE, TREE_STRUCTS, bagCode, libraryCode, newBag, writeAOV, writeSurface, writeVolume } from './gpunodes.js';
import './gpunodetable.js';
import { HEAD, MET, PATH, PATH_LAYERS, SUM_LAYERS, TRACE, VERTEX, aliveProgram, cameraProgram, catchProgram, chooseProgram, countProgram, directProgram, firstProgram, gatherProgram, groupProgram, groupSumProgram, guideProgram, intersectProgram, onwardProgram, outputs, splitOutputs, sumProgram, volumeProgram, walkProgram, worldProgram } from './gpushaders.js';
import { SURFACE_FIELDS, SURFACE_STRUCT, fieldsFor, surfaceLayout, surfaceWrites } from './gpusurface.js';
import { t } from './i18n.js';

/** Programs of which a scene has one at most; the others belong to its materials. */
export const FIXED = ['camera', 'intersect', 'volume', 'plain', 'world', 'choose', 'walk', 'direct', 'gather', 'onward', 'first', 'guide', 'sum', 'count', 'caught', 'alive', 'group', 'groupSum'];

/** Writes every tree of a scene: what programs there are, which lobes they need. Throws GpuUnsupported naming what has no GLSL. */
export function planScene(scene, { stack = 64, maxUniforms = 1024, sky = null } = {}) {
  const problems = [];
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
  const kits = { world, air, lamps, shadow: kept(shadow) };
  const held = Object.values(kits).reduce((sum, b) => sum + (b?.slots.length ?? 0), 0);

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
  if ((used.has('coat') || used.has('sheen')) && solid.some((m) => m.glowBelow)) used.add('glowBelow');
  const media = [...(scene.volumes ?? []), ...(scene.worldVolume ? [scene.worldVolume] : [])];
  const f = {
    fields: fieldsFor(used), stack, media: media.length, grids: media.some((v) => !v.everywhere && !v.medium), cells: media.some((v) => v.medium), air: Boolean(air), turned: media.some((v) => v.inverse), phases: media.some((v) => v.phase),
    sky: Boolean(sky?.table), clear: Boolean(scene.passes?.some(Boolean)), clearTrees: Boolean(kits.shadow), lamps: Boolean(lamps), catchers: Boolean(scene.catchers), colors: Boolean(scene.vertexColors),
    hair: used.has('hair'), toon: used.has('toon'), film: used.has('thinFilm'), rough: used.has('diffuseRoughness'), metal: has('metallic'), conductor: used.has('conductorN'), evenMirror: used.has('evenMirror'), glass: has('transmission'),
    coat: used.has('coat'), sheen: used.has('sheen'), fibre: used.has('sheen'), velvet: used.has('velvet'), subsurface: used.has('subsurface'), translucent: used.has('translucent'), anisotropic: used.has('anisotropic') || used.has('stretchBy'),
    beckmann: values((v) => v.distribution === 'BECKMANN'), shirley: values((v) => v.distribution === 'ASHIKHMIN_SHIRLEY'),
  };
  return { f, trees, plain, kits, clears, glows, sky: Boolean(sky) };
}

// ─────────────── the trees in their programs

/** The trees that a program asks besides its own work, behind functions with fixed names. `parts`: world, air, lamps, shadow; `more`: bags whose library parts go in here too. */
function kit(plan, parts, more = []) {
  const { kits, clears, glows } = plan;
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
  ].join('\n');
}
const LIGHT_KIT = ['world', 'air', 'lamps', 'shadow'];

/** Everything before `main` of a program that runs a material's tree. */
function treeHead(plan, bag, n) {
  const { f } = plan;
  const parts = bag.light ? LIGHT_KIT : [];
  return `${HEAD}${outputs(n)}${PATH}${VERTEX(f)}${MET(f)}${bag.traces || bag.light ? TRACE(f) : ''}${TREE_STRUCTS}${PLACE}${kit(plan, parts, [bag])}${bag.light ? `${LOBES(f)}${LIGHT(f)}${LIT(f)}` : ''}
${bagCode(bag)}
uniform int uMaterial;`;
}
const HERE = 'placeOf(v, v.pos, p.rd, p.depth, p.ray, p.screen)';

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
/** Materials without a tree: their numbers from a table. */
function plainProgram(f) {
  let at = 1;
  const reads = f.fields.filter((k) => k !== 'normal').map((k) => {
    const n = Array.isArray(SURFACE_FIELDS[k]) ? 3 : 1;
    const code = n === 1 ? `s.${k} = number(row, ${at});` : `s.${k} = vec3(number(row, ${at}), number(row, ${at + 1}), number(row, ${at + 2}));`;
    at += n;
    return code;
  });
  return `${HEAD}${outputs(surfaceLayout(f.fields).layers)}${PATH}${VERTEX(f)}${MET(f)}${SURFACE_STRUCT}
uniform int uPlainAt;
float number(int row, int i) { return fetch(uData, row + i / 4)[i % 4]; }
${materialMain(f, `int row = uPlainAt + v.mat * ${Math.ceil(at / 4)}; if (number(row, 0) < 0.5) discard; Surf s = emptySurf(); ${reads.join(' ')}`)}`;
}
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
  const one = (source, n) => splitOutputs(source, n, most);
  const air = `${TREE_STRUCTS}${kit(plan, ['air'])}`;
  return {
    camera: one(cameraProgram(), PATH_LAYERS), intersect: one(intersectProgram(f), 1), volume: f.media ? one(volumeProgram(f, air), 3) : null,
    plain: plan.plain.some(Boolean) ? one(plainProgram(f), layers) : null,
    trees: trees.map((tree) => ({ ...tree, surface: tree.bag && one(treeProgram(plan, tree.bag), layers), named: tree.aovBag && one(aovProgram(plan, tree.aovBag, tree.has), aovs) })),
    world: one(worldProgram(f, `${TREE_STRUCTS}${kit(plan, ['world'])}`), 1), choose: one(chooseProgram(f), 6), walk: f.subsurface ? one(walkProgram(f), 3) : null,
    direct: one(directProgram(f, `${TREE_STRUCTS}${PLACE}${kit(plan, LIGHT_KIT)}`), 4), gather: one(gatherProgram(f), 8), onward: one(onwardProgram(f, air), PATH_LAYERS),
    first: one(firstProgram(f), 5), guide: guide ? one(guideProgram(f), 2) : null, sum: one(sumProgram(), SUM_LAYERS.count), count: one(countProgram(), 8),
    caught: f.catchers ? one(catchProgram(), 1) : null, alive: f.catchers || f.clear ? one(aliveProgram(), 1) : null,
    group: groups ? one(groupProgram(f, groups), groups) : null, groupSum: groups ? one(groupSumProgram(groups), groups) : null,
  };
}
