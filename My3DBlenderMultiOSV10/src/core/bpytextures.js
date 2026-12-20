// Textures as scripts see them: bpy.data.textures, what modifiers and force fields say of theirs, and the texture slots of particle settings.
import { CHILD_KINKS, defaultChildShape } from './childshape.js';
import { curvePoints, curveText } from './curvemap.js';
import { SLOT_BLENDS, SLOT_COORDS, SLOT_INFLUENCES, defaultSlot } from './particletex.js';
import { TEXTURE_COLOURS, TEXTURE_PROPS, TEXTURE_TYPES, defaultRamp, findTexture, textureSampler } from './textures.js';
import { addTexture, textureUsers } from './textureuse.js';

const CLASSES = { BLEND: 'BlendTexture', CLOUDS: 'CloudsTexture', DISTORTED_NOISE: 'DistortedNoiseTexture', IMAGE: 'ImageTexture', MAGIC: 'MagicTexture', MARBLE: 'MarbleTexture', MUSGRAVE: 'MusgraveTexture', NOISE: 'NoiseTexture', STUCCI: 'StucciTexture', VORONOI: 'VoronoiTexture', WOOD: 'WoodTexture' };
/** Settings that change nothing where these textures are used, there as here: their starting values. */
const IDLE = { filter_size: 1, filter_eccentricity: 8, filter_lightprobes: 8, use_filter_size_min: false, use_mipmap: true, use_mipmap_gauss: true, use_normal_map: false, use_preview_alpha: false, nabla: 0.025 };
const CHILDREN = { clump_factor: 'clump', kink_amplitude_clump: 'kinkClump', roughness_1: 'rough', roughness_1_size: 'roughSize', roughness_2: 'roughRandom', roughness_2_size: 'roughRandomSize', roughness_2_threshold: 'roughThreshold', roughness_endpoint: 'roughEnd', roughness_end_shape: 'roughEndShape', kink_extra_steps: 'kinkSteps', kink_axis_random: 'kinkAxisRandom', kink_amplitude_random: 'kinkAmplitudeRandom', clump_noise_size: 'clumpNoiseSize' };
const CHILD_SWITCHES = { use_clump_curve: 'clumpByCurve', use_clump_noise: 'clumpNoise', use_roughness_curve: 'roughByCurve', use_twist_curve: 'twistByCurve' };
const SLOT_NAMES = { kinkAmp: 'kink_amp', kinkFreq: 'kink_freq' };

/** `kit`: the makers of the script interface (facade, list, vec, M, note, raise, raw, ref, alias, rampView). */
export function createTextureApi(ctx, { facade, list, vec, M, note, raise, raw, ref, alias, rampView }) {
  const oneOf = (options, v, what) => { if (!options.includes(v)) raise('TypeError', `${what}: enum "${v}" not found in (${options.join(', ')})`); return v; };
  const setting = (key, p) => ({
    get: (x) => x[key] ?? p.def,
    set: (x, v) => { x[key] = p.options ? oneOf(p.options, v, p.bl) : typeof p.def === 'boolean' ? Boolean(v) : Math.max(p.min ?? -Infinity, Math.min(p.max ?? Infinity, p.int ? Math.round(Number(v)) : Number(v))); },
  });
  const wrapTexture = (x) => {
    if (!x) return null;
    const spec = {
      type: { get: () => x.type, set: (b, v) => { b.type = oneOf(TEXTURE_TYPES, v, 'type'); } },
      use_color_ramp: { get: () => Boolean(x.ramp?.use), set: (b, v) => { if (b.ramp) b.ramp.use = Boolean(v); else if (v) b.ramp = defaultRamp(); } },
      color_ramp: { get: () => (x.ramp?.use ? rampView({ values: x.ramp }) : null) },
      users: { get: () => textureUsers(ctx.doc).filter(([holder, key]) => holder[key] === x.id).length },
      evaluate: { get: () => M('evaluate', ['value'], ({ value }) => { const c = textureSampler(ctx.doc, null, x)?.(Number(value[0]), Number(value[1]), Number(value[2] ?? 0)); return c ? (c.plain ? [c.r, c.g, c.b, c.tin] : [c.r, c.g, c.b, c.a]) : [0, 0, 0, 0]; }) },
    };
    for (const [key, p] of Object.entries({ ...TEXTURE_PROPS[x.type], ...TEXTURE_COLOURS })) {
      if (key === 'ramp') continue;
      spec[p.bl] = p.picture ? { get: () => ctx.doc.images.find((i) => i.id === x.image) ?? null, set: (b, v) => { b.image = raw(v)?.id ?? ''; } } : setting(key, p);
    }
    for (const [name, value] of Object.entries(IDLE)) spec[name] ??= { get: () => value, set: () => note(`Texture.${name} has no effect where textures are used here`) };
    return facade(x, CLASSES[x.type], spec);
  };
  /** A property that holds a texture: an id in the document, a texture in a script. */
  const textureRef = (key = 'texture') => ({ get: (o) => wrapTexture(findTexture(ctx.doc, o[key])), set: (o, v) => { o[key] = raw(v)?.id ?? ''; } });

  const textures = () => list((ctx.doc.textures ?? []).map(wrapTexture), {
    new: M('new', ['name', 'type'], ({ name = 'Texture', type = 'CLOUDS' }) => wrapTexture(addTexture(ctx.doc, { name: String(name), type: oneOf(TEXTURE_TYPES, type, 'type') }))),
    remove: M('remove', ['texture', 'do_unlink', 'do_id_user', 'do_ui_user'], ({ texture }) => {
      const id = raw(texture)?.id;
      for (const [holder, key] of textureUsers(ctx.doc)) if (holder[key] === id) holder[key] = '';
      ctx.doc.textures = (ctx.doc.textures ?? []).filter((x) => x.id !== id);
    }),
  });

  const modifier = (m) => ({
    ...('texture' in m ? { texture: textureRef() } : {}),
    ...('maskTexture' in m ? {
      mask_texture: textureRef('maskTexture'), mask_constant: alias('maskStrength'), mask_vertex_group: alias('maskGroup'), invert_mask_vertex_group: alias('maskGroupInvert'), mask_tex_mapping: alias('maskCoords'), mask_tex_map_object: ref('maskObject'), mask_tex_map_bone: alias('maskBone'), mask_tex_uv_layer: alias('maskUv'),
      mask_tex_use_channel: { get: () => ({ INTENSITY: 'INT', SATURATION: 'SAT', VALUE: 'VAL' })[m.maskChannel] ?? m.maskChannel, set: (x, v) => { x.maskChannel = { INT: 'INTENSITY', SAT: 'SATURATION', VAL: 'VALUE' }[v] ?? v; } }, invert_falloff: alias('invert'),
    } : {}),
    ...('textureCoords' in m ? { texture_coords_object: ref('textureObject'), texture_coords_bone: alias('textureBone'), uv_layer: alias('textureUv') } : {}),
    ...(m.type === 'VOLUME_DISPLACE' ? {
      texture_map_mode: alias('mapMode'), texture_map_object: ref('object'), texture_sample_radius: alias('sampleRadius'),
      texture_mid_level: { get: () => vec([m.midlevel, m.midlevelY ?? m.midlevel, m.midlevelZ ?? m.midlevel], { set: (v, i) => { m[['midlevel', 'midlevelY', 'midlevelZ'][i]] = v; return v; } }), set: (x, v) => { [x.midlevel, x.midlevelY, x.midlevelZ] = [...v].map(Number); } },
    } : {}),
  });
  const field = (f) => facade(f, 'FieldSettings', {
    type: alias('kind'), texture: textureRef(), texture_mode: alias('textureMode'), texture_nabla: alias('nabla'),
    use_object_coords: { get: () => Boolean(f.objectCoords), set: (x, v) => { x.objectCoords = Boolean(v); } }, use_2d_force: { get: () => Boolean(f.use2d), set: (x, v) => { x.use2d = Boolean(v); } },
  }, { soft: true });

  /** A curve kept as text, as a script sees it. */
  const curveMap = (key) => ({ get: (s) => {
    const read = () => curvePoints(s[key] ?? usualShape[key]).map((p) => [...p]);
    const write = (points) => { s[key] = `~ ${curveText(points.sort((a, b) => a[0] - b[0]))}`; };
    const point = (i) => facade({}, 'CurveMapPoint', {
      location: { get: () => vec(read()[i].slice(0, 2), { set: (v, k) => { const p = read(); p[i][k] = Number(v); write(p); return v; } }), set: (_, v) => { const p = read(); p[i].splice(0, 2, ...[...v].map(Number)); write(p); } },
      handle_type: { get: () => read()[i][2] ?? 'AUTO', set: (_, v) => { const p = read(); p[i] = [p[i][0], p[i][1], oneOf(['AUTO', 'AUTO_CLAMPED', 'VECTOR'], v, 'handle_type')]; write(p); } },
    });
    const points = () => list(read().map((_, i) => point(i)), {
      new: M('new', ['position', 'value'], ({ position, value }) => { const p = [...read(), [Number(position), Number(value)]]; write(p); return point(read().findIndex((q) => Math.abs(q[0] - position) < 1e-6)); }),
      remove: M('remove', ['point'], ({ point: gone }) => { const [x, y] = [...gone.location]; const p = read(); if (p.length > 2) write(p.filter((q) => q[0] !== x || q[1] !== y)); }),
    });
    return facade({}, 'CurveMapping', { curves: { get: () => list([facade({}, 'CurveMap', { points: { get: points } })]) }, update: { get: () => M('update', [], () => undefined) } });
  } });

  // ── The slots of particle settings
  const wrapSlot = (s) => {
    const usual = defaultSlot();
    const plain = (key) => ({ get: () => s[key] ?? usual[key], set: (x, v) => { x[key] = v; } });
    const three = (key) => ({ get: () => vec(s[key] ??= [...usual[key]]), set: (x, v) => { x[key] = [...v].map(Number); } });
    const spec = {
      texture: textureRef(), name: { get: () => findTexture(ctx.doc, s.texture)?.name ?? '' }, object: ref('object'), uv_layer: plain('uv'), default_value: plain('value'), offset: three('offset'), scale: three('scale'),
      texture_coords: { get: () => s.coords ?? 'UV', set: (x, v) => { x.coords = oneOf(SLOT_COORDS, v, 'texture_coords'); } }, blend_type: { get: () => s.blend ?? 'MIX', set: (x, v) => { x.blend = oneOf(SLOT_BLENDS, v, 'blend_type'); } },
    };
    for (const a of ['X', 'Y', 'Z']) spec[`mapping_${a.toLowerCase()}`] = { get: () => s[`axis${a}`] ?? a, set: (x, v) => { x[`axis${a}`] = oneOf(['NONE', 'X', 'Y', 'Z'], v, 'mapping'); } };
    for (const key of Object.keys(SLOT_INFLUENCES)) {
      const name = SLOT_NAMES[key] ?? key;
      spec[`use_map_${name}`] = { get: () => (key === 'time' ? s.time ?? true : Boolean(s[key])), set: (x, v) => { x[key] = Boolean(v); } };
      spec[`${name}_factor`] = { get: () => s[`${key}Factor`] ?? 1, set: (x, v) => { x[`${key}Factor`] = Math.max(-1, Math.min(1, Number(v))); } };
    }
    return facade(s, 'ParticleSettingsTextureSlot', spec);
  };
  const usualShape = defaultChildShape();
  const particles = {
    texture_slots: { get: (s) => list((s.textures ?? []).map(wrapSlot), {
      add: M('add', [], () => { const slot = defaultSlot(); (s.textures ??= []).push(slot); return wrapSlot(slot); }),
      clear: M('clear', ['index'], ({ index }) => { s.textures?.splice(Number(index), 1); }),
    }) },
    active_texture: { get: (s) => wrapTexture(findTexture(ctx.doc, s.textures?.[0]?.texture)), set: (s, v) => { s.textures ??= []; if (!s.textures.length) s.textures.push(defaultSlot()); s.textures[0].texture = raw(v)?.id ?? ''; } },
    damping: { get: (s) => s.damping ?? 0, set: (s, v) => { s.damping = Math.max(0, Math.min(1, Number(v))); } },
    kink: { get: (s) => ((s.kink ?? 'NONE') === 'NONE' ? 'NO' : s.kink), set: (s, v) => { s.kink = v === 'NO' ? 'NONE' : oneOf(CHILD_KINKS.slice(1), v, 'kink'); } },
    clump_curve: curveMap('clumpCurve'), roughness_curve: curveMap('roughCurve'), twist_curve: curveMap('twistCurve'),
    ...Object.fromEntries(Object.entries(CHILD_SWITCHES).map(([name, key]) => [name, { get: (s) => Boolean(s[key]), set: (s, v) => { s[key] = Boolean(v); } }])),
    ...Object.fromEntries(Object.entries(CHILDREN).map(([name, key]) => [name, { get: (s) => s[key] ?? usualShape[key], set: (s, v) => { s[key] = Number(v); } }])),
  };
  return { wrapTexture, textures, modifier, field, particles };
}
