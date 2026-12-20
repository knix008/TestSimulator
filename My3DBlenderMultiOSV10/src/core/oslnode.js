// The script node: its sockets from the shader's parameters, what a script can ask about the point being shaded, and the
// closures it answers with as a surface or a medium the renderer knows.
import { oslShader } from './osl.js';
import { makeLobes } from './lobes.js';
import { medium, samplePicture, directionUV } from './nodes-shade.js';
import { v3 } from './mesh.js';

const KIND = { float: 'VALUE', int: 'VALUE', color: 'COLOR', string: 'STRING', closure: 'SHADER' };
const socketType = (t) => KIND[t] ?? 'VECTOR';
const ONE = [1, 1, 1];
const ZERO = [0, 0, 0];
const mean = (a) => (a[0] + a[1] + a[2]) / 3;
const times = (a, b) => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];

/** A script node's sockets. `def` is missing where the script works the value out itself (N, P …). */
export function scriptSockets(node) {
  const { shader } = oslShader(node.values?.source ?? '');
  const face = (s) => ({ name: s.name, type: socketType(s.type), ...(s.def === null || s.def === undefined ? { def: null } : { def: s.def }), ...(s.type === 'int' ? { whole: true } : {}), ...(s.meta && Object.keys(s.meta).length ? { meta: s.meta } : {}) });
  return shader ? { inputs: shader.inputs.map(face), outputs: shader.outputs.map((s) => ({ name: s.name, type: socketType(s.type) })) } : { inputs: [], outputs: [] };
}

const faults = new Map(); // source → what went wrong when it ran
/** What is wrong with a node's script, when it was read or when it last ran; null when all is well. */
export const scriptProblem = (node) => { const source = node.values?.source ?? ''; return oslShader(source).error ?? faults.get(source) ?? null; };

/** Whether a script may let light straight through. */
export const scriptPasses = (node) => /\b(transparent|transparent_bsdf|holdout|ray_portal_bsdf)\s*\(/.test(node.values?.source ?? '');
/** The names of values a script may ask for: every text in it and in its sockets. */
export function scriptNames(node) {
  const source = node.values?.source ?? '';
  if (!/\bgetattribute\b/.test(source)) return [];
  const names = [...source.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]);
  for (const v of Object.values(node.values ?? {})) if (typeof v === 'string' && v !== source) names.push(v);
  return names.map((n) => (/^geom:(generated|undisplaced)$/.test(n) ? '#generated' : n === 'geom:pointiness' ? '#pointiness' : n === 'geom:random_per_island' ? '#island' : n.replace(/^geom:/, ''))).filter(Boolean);
}

// ─────────────── what a script can ask
/** Rows for points on the right (three of four) as sixteen numbers for points on the left. */
const turned = (m) => [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, m[3], m[7], m[11], 1];
const SAME = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const product = (a, b) => { const m = new Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c]; return m; };
// The camera's space looks along +Z here, as scripts expect.
const AWAY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];

/** From world to a picture's space (0…1 from the lower left; −1…1 for "screen", pixels for "raster"), and back. */
function lensMatrix(shape, space) {
  const { width: w, height: h, tanHalf, ortho, shift = [0, 0] } = shape;
  const reach = ortho ? ortho / 2 : tanHalf;
  const [sx, sy] = [1 / reach, w / h / reach];
  const [kx, ky, cx, cy] = space === 'screen' ? [1, 1, 0, 0] : space === 'NDC' ? [0.5, 0.5, 0.5, 0.5] : [w / 2, h / 2, w / 2, h / 2];
  const [ox, oy] = [cx - shift[0] * sx * kx, cy - shift[1] * sy * ky];
  const to = ortho ? [sx * kx, 0, 0, 0, 0, sy * ky, 0, 0, 0, 0, 1, 0, ox, oy, 0, 1] : [sx * kx, 0, 0, 0, 0, sy * ky, 0, 0, ox, oy, 1, 1, 0, 0, -1e-3, 0];
  const back = ortho ? [1 / (sx * kx), 0, 0, 0, 0, 1 / (sy * ky), 0, 0, 0, 0, 1, 0, -ox / (sx * kx), -oy / (sy * ky), 0, 1] : [1 / (sx * kx), 0, 0, 0, 0, 1 / (sy * ky), 0, 0, 0, 0, 0, -1e3, -ox / (sx * kx), -oy / (sy * ky), 1, 1e3];
  return { to, back };
}

function hostOf(ctx, print) {
  const into = (space) => {
    if (space === 'common' || space === 'world') return SAME;
    if (space === 'object' || space === 'shader') return ctx.object?.inverse ? turned(ctx.object.inverse) : SAME;
    if (!ctx.camera) return null;
    const eye = product(turned(ctx.camera), AWAY);
    if (space === 'camera') return eye;
    return ['screen', 'NDC', 'raster'].includes(space) && ctx.lens ? product(eye, lensMatrix(ctx.lens, space).to) : null;
  };
  const outOf = (space) => {
    if (space === 'common' || space === 'world') return SAME;
    if (space === 'object' || space === 'shader') return ctx.object?.matrix ? turned(ctx.object.matrix) : SAME;
    if (!ctx.cameraBack) return null;
    const eye = product(AWAY, turned(ctx.cameraBack));
    if (space === 'camera') return eye;
    return ['screen', 'NDC', 'raster'].includes(space) && ctx.lens ? product(lensMatrix(ctx.lens, space).back, eye) : null;
  };
  const ray = ctx.ray ?? { kind: (ctx.depth ?? 0) === 0 ? 'CAMERA' : 'DIFFUSE' };
  const picture = (name) => {
    const all = ctx.images ?? {};
    const short = String(name).replace(/^.*[\\/]/, '');
    return all[name] ?? Object.values(all).find((i) => i?.name === name) ?? Object.values(all).find((i) => i?.name === short) ?? null;
  };
  const here = {
    object: (key) => { const o = ctx.object; return { location: o?.location ?? ZERO, color: o?.color ?? ONE, alpha: o?.alpha ?? 1, index: o?.index ?? 0, random: o?.random ?? 0 }[key] ?? o?.props?.[key]; },
    material: (key) => (key === 'index' ? ctx.materialIndex ?? 0 : undefined),
    path: (key) => ({ ray_length: ctx.rayLength ?? 0, ray_depth: ctx.depth ?? 0, diffuse_depth: ray.diffuse ?? 0, glossy_depth: ray.glossy ?? 0, transmission_depth: ray.transmission ?? 0, transparent_depth: ray.transparent ?? 0 })[key],
    particle: (key) => ctx.particle?.[key],
    camera: (key) => (ctx.lens ? { resolution: [ctx.lens.width, ctx.lens.height, 0] }[key] : undefined),
    geom: (key) => {
      const strand = ctx.hair;
      switch (key) {
        case 'uv': return [ctx.uv?.[0] ?? 0, ctx.uv?.[1] ?? 0, 0];
        case 'generated': case 'undisplaced': return ctx.generated ?? ctx.position;
        case 'tangent': return ctx.uvTangent?.() ?? undefined;
        case 'pointiness': case 'random_per_island': return ctx.vertexValue?.(key === 'pointiness' ? 'pointiness' : 'island') ?? undefined;
        case 'is_curve': return strand ? 1 : 0;
        case 'curve_intercept': return strand?.intercept;
        case 'curve_length': return strand?.length;
        case 'curve_thickness': return strand?.thickness;
        case 'curve_tangent_normal': return strand ? ctx.normal : undefined;
        case 'curve_random': return strand?.random;
        default: return undefined;
      }
    },
  };
  return {
    print,
    backfacing: Boolean(ctx.backfacing),
    surfaceArea: () => 1,
    rayType: (name) => {
      const is = (...k) => k.includes(ray.kind);
      switch (name) {
        case 'camera': return is('CAMERA');
        case 'shadow': return is('SHADOW');
        case 'diffuse': return is('DIFFUSE');
        case 'glossy': return is('GLOSSY');
        case 'singular': return Boolean(ray.singular);
        case 'reflection': return is('DIFFUSE', 'GLOSSY');
        case 'transmission': case 'refraction': return is('TRANSMISSION');
        case 'volume_scatter': return is('VOLUME');
        default: return false;
      }
    },
    matrix(from, to) { const [a, b] = [outOf(from), into(to)]; return a && b ? product(a, b) : null; },
    attribute(name) {
      const [, group, key] = /^(\w+):(.*)$/.exec(name) ?? [];
      const known = group ? here[group]?.(key) : undefined;
      const v = known ?? ctx.attribute?.(name) ?? (group ? null : ctx.uvMap?.(name)) ?? ctx.volume?.[name];
      return Array.isArray(v) && v.length === 2 ? [...v, 0] : v;
    },
    texture(name, s, t, { wrap, swrap, interp } = {}) {
      const img = picture(name);
      const edge = { black: 'CLIP', clamp: 'EXTEND', mirror: 'MIRROR', default: 'CLIP' }[swrap ?? wrap ?? 'periodic'] ?? 'REPEAT';
      // Scripts count from the top row, and take the numbers as they stand in the file.
      return img ? samplePicture(img, s, 1 - t, { interpolation: interp === 'closest' ? 'Closest' : interp === 'cubic' ? 'Cubic' : 'Linear', extension: edge, raw: true }) : null;
    },
    environment(name, d) { const img = picture(name); if (!img) return null; const [u, v] = directionUV(v3.norm(d)); return samplePicture(img, u, v, { raw: true }); },
    textureSize: (name) => { const img = picture(name); return img ? [img.width, img.height] : null; },
    trace: (p, d, far, near) => ctx.trace?.(p, d, far, near) ?? null,
  };
}

// ─────────────── the point
const PART = 0.1; // of a pixel: near enough for a slope
function globalsOf(ctx) {
  const N = ctx.normal ?? [0, 0, 1];
  const side = ctx.uvTangent?.();
  return {
    P: ctx.position ?? ZERO, N, Ng: ctx.trueNormal ?? N, I: ctx.view ?? N, u: ctx.uv?.[0] ?? 0, v: ctx.uv?.[1] ?? 0, time: ctx.time ?? 0,
    dPdu: side ?? ZERO, dPdv: side ? v3.mul(v3.cross(N, side), ctx.uvSign?.() ?? 1) : ZERO,
  };
}
/** The point a little aside on the surface's own plane, along one of two axes square to each other that depend on how it lies. */
function besides(ctx, axis) {
  const view = ctx.view ?? [0, 0, 1];
  const c = ctx.camera;
  const n = ctx.trueNormal ?? ctx.normal ?? [0, 0, 1];
  const a = v3.norm(n[0] !== n[1] || n[0] !== n[2] ? [n[2] - n[1], n[0] - n[2], n[1] - n[0]] : [n[2] - n[1], n[0] + n[2], -n[1] - n[0]]);
  const way = axis === 'x' ? a : v3.cross(n, a);
  // How far off along the camera's own axis, for what it sees itself; else along the ray.
  const deep = (ctx.rayLength || 1) * (c && (ctx.depth ?? 0) === 0 ? Math.abs(v3.dot(view, [c[8], c[9], c[10]])) || 1 : 1);
  const move = v3.mul(way, Math.max(1e-7, (ctx.pixel ?? 1e-3) * (ctx.lens?.ortho ? 1 : deep)) * PART);
  const at = v3.add(ctx.position ?? ZERO, move);
  const uv = ctx.uv && ctx.uvAlong ? ctx.uvAlong(move) : null;
  return { ...ctx, memo: new Map(), position: at, ...(uv ? { uv: [ctx.uv[0] + uv[0], ctx.uv[1] + uv[1]] } : {}) };
}

// ─────────────── closures
/** The surface one closure stands for, by the shader node of its name. */
function surfaceOf(one, ctx, types) {
  if (one.surface) return one.surface;
  if (!one.made) {
    const spec = types[one.node];
    const input = (name, fallback) => one.in[name] ?? (fallback !== undefined ? fallback : spec.inputs.find((s) => s.name === name)?.def);
    one.made = { ...Object.values(spec.run(input, { values: one.props }, ctx))[0], ...one.more };
  }
  return one.made;
}
/** How much of the light a layer keeps from the one below. */
function taken(top, ctx, types) {
  const n = ctx.normal ?? [0, 0, 1];
  let sum = 0;
  for (const one of top) {
    if (one.fog) continue;
    const s = surfaceOf(one, ctx, types);
    if ((s.alpha ?? 1) <= 0) continue;
    const set = makeLobes(s, n, ctx.view ?? n, { entering: !ctx.backfacing });
    sum += Math.max(...[0, 1, 2].map((k) => one.w[k] * set.lobes.reduce((a, l) => a + l.color[k] + (l.shine?.[k] ?? 0), 0)));
  }
  return Math.min(1, Math.max(0, sum));
}

/** A sum of closures as one surface or medium. With random numbers at hand one closure is followed, as often as it counts; without, they are blended. */
export function closureShader(list, ctx, { types, emptyBsdf }) {
  const fogs = [];
  const parts = [];
  let glow = ZERO;
  for (const one of list) {
    let w = one.w;
    for (const top of one.under ?? []) { const k = 1 - taken(top, ctx, types); w = w.map((x) => x * k); }
    if (one.fog || one.surface?.total) { fogs.push({ ...one, w }); continue; }
    const s = surfaceOf(one, ctx, types);
    const k = (s.weight ?? 1) * (s.glowing ? 1 : s.alpha ?? 1);
    if (s.emission) glow = glow.map((x, c) => x + w[c] * k * s.emission[c]);
    if (one.node === 'EMISSION' || one.node === 'BACKGROUND') continue;
    w = w.map((x) => Math.max(0, x));
    const much = mean(w) * (s.weight ?? 1);
    if (much > 0) parts.push({ w, s, much });
  }
  if (fogs.length && !parts.length) {
    const scatter = [0, 0, 0];
    const absorb = [0, 0, 0];
    const phases = [];
    for (const f of fogs) {
      const m = f.surface;
      const out = m ? times(f.w, m.scatter) : f.phase ? f.w : ZERO;
      const all = m ? times(f.w, m.total) : f.w;
      for (let c = 0; c < 3; c++) { scatter[c] += Math.max(0, out[c]); absorb[c] += Math.max(0, all[c] - out[c]); }
      if (m?.emission) glow = glow.map((x, c) => x + f.w[c] * m.emission[c]);
      if (mean(out) > 0) phases.push({ much: mean(out), phase: f.phase ?? m.phase ?? { kind: 'HENYEY_GREENSTEIN', g: m.anisotropy ?? 0 } });
    }
    const sum = phases.reduce((a, p) => a + p.much, 0);
    const even = phases.every((p) => p.phase.kind === 'HENYEY_GREENSTEIN');
    let u = ctx.random && !even ? ctx.random() * sum : 0;
    const one = phases.find((p) => (u -= p.much) < 0) ?? phases[0];
    return medium(scatter, absorb, glow, even ? phases.reduce((a, p) => a + (p.phase.g ?? 0) * p.much, 0) / (sum || 1) : one?.phase.g ?? 0, one?.phase ?? null);
  }
  if (!parts.length) return { ...emptyBsdf(), emission: glow, glowing: true };
  const all = parts.reduce((a, p) => a + p.much, 0);
  if (ctx.random) {
    let u = parts.length > 1 ? ctx.random() * all : 0;
    const one = parts.find((p) => (u -= p.much) < 0) ?? parts.at(-1);
    const k = all / one.much; // as much more as it is chosen less
    const filter = times(one.w.map((x) => x * k * (one.s.weight ?? 1)), one.s.filter ?? ONE);
    return { ...one.s, weight: 1, filter, emission: glow, glowing: true };
  }
  const mix = types.MIX_SHADER;
  let sum = 0;
  let out = null;
  for (const p of parts) {
    const s = { ...p.s, emission: ZERO, baseColor: p.s.baseColor.map((x, c) => (x * p.w[c] * all) / p.much) };
    sum += p.much;
    out = out ? mix.run((name) => (name === 'Fac' ? p.much / sum : name === 'Shader 1' ? out : s), {}, ctx).Shader : s;
  }
  return { ...out, emission: glow, glowing: true };
}

/** Runs a script at a point. `input(name, fallback, otherPoint)` reads a socket. */
export function runScript(input, node, ctx, tools) {
  const { shader } = oslShader(node.values?.source ?? '');
  if (!shader) return {};
  const linked = new Set();
  const NONE = {};
  const read = (point) => {
    const values = {};
    for (const s of shader.inputs) {
      const v = input(s.name, NONE, point);
      if (v !== NONE) { linked.add(s.name); if (v !== undefined) values[s.name] = v; } else values[s.name] = node.values[s.name] ?? null;
    }
    return values;
  };
  const values = read();
  let out;
  try {
    out = shader.run(values, globalsOf(ctx), {
      connected: (name) => linked.has(name), host: hostOf(ctx, tools.print), step: PART,
      shifted: (axis) => { const there = besides(ctx, axis); return { values: read(there), globals: globalsOf(there) }; },
    });
  } catch (error) {
    // A script that fails at a point gives nothing there; the node says why.
    if (faults.size > 64) faults.clear();
    faults.set(node.values.source, error.message);
    const nothing = { VALUE: 0, STRING: '', SHADER: tools.emptyBsdf() };
    return Object.fromEntries(shader.outputs.map((s) => [s.name, nothing[socketType(s.type)] ?? [0, 0, 0]]));
  }
  for (const s of shader.outputs) if (s.type === 'closure') out[s.name] = closureShader(out[s.name], ctx, tools);
  return out;
}
