// Simulations, force fields and particles of a .blend file in this program's settings.
//
// The solvers are not the same ones, so numbers that mean a force in one and a share in the other are turned over (see each reader) and a simulation
// comes close instead of repeating; numbers that mean the same are taken as they are. What has no place here is named.
import { BOID_RULES, defaultBoidRule, defaultBoidState, defaultBoids } from './boids.js';
import { follow, listOf, record } from './blendfile.js';
import { recordAt, report, same, settingsOf, tidy } from './blendsettings.js';
import { defaultField, defaultFieldWeights } from './fields.js';
import { RIGID_SHAPES, defaultCloth, defaultParticles, defaultRigidBody, defaultSoftBody } from './physics.js';
import { RIGID_CONSTRAINT_TYPES, defaultRigidConstraint } from './rigid.js';
import { defaultDynamicPaint, defaultFluidGuide, defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow } from './simulation.js';

const DEG = 180 / Math.PI;
const AXES = ['x', 'y', 'z'];
const clamp01 = (x) => Math.max(0, Math.min(1, x));

const WEIGHTS = ['all', 'FORCE', 'VORTEX', 'MAGNETIC', 'WIND', 'GUIDE', 'TEXTURE', 'HARMONIC', 'CHARGE', 'LENNARDJ', 'BOID', 'TURBULENCE', 'DRAG', 'FLUIDFLOW'];
const FIELD_NAMES = { MAGNET: 'MAGNETIC', FLUID_FLOW: 'FLUIDFLOW' };
/** How much each kind of field acts on one system; null when all act fully, which is what nothing means here. */
function readWeights(file, pointer, c) {
  const w = recordAt(file, pointer);
  if (!w) return null;
  const list = w.get('weight') ?? [];
  const out = defaultFieldWeights();
  WEIGHTS.forEach((name, i) => { if (list[i] != null && name in out) out[name] = tidy(list[i]); });
  out.gravity = tidy(w.get('global_gravity') ?? 1);
  const group = c.collection?.(w.get('group'));
  if (group) out.collection = group;
  return JSON.stringify(out) === JSON.stringify(defaultFieldWeights()) ? null : out;
}
/** The name of a vertex group kept as its place in the object's list, counted from 1. */
const groupAt = (index, c) => (index > 0 ? c.groups?.[index - 1] ?? '' : '');

/** Cloth. Springs are newtons there and the share of a stretch taken back in each pass here: stiffness 15, the usual, is 0.9. */
export function readCloth(file, rec, c) {
  const sim = recordAt(file, rec.get('sim_parms'));
  if (!sim) return null;
  const { s, unused } = settingsOf(sim, 'CLOTH|settings');
  const notes = [];
  const cloth = defaultCloth();
  cloth.stiffness = tidy(s.tension_stiffness / (s.tension_stiffness + 5 / 3));
  cloth.damping = tidy(Math.min(0.5, s.tension_damping * 0.004));
  cloth.mass = tidy(s.mass / 0.3);
  cloth.pinGroup = groupAt(sim.get('vgroup_mass') ?? 0, c);
  void s.vertex_group_mass;
  cloth.iterations = Math.max(1, Math.round(s.quality * 1.6));
  const weights = readWeights(file, sim.get('effector_weights'), c);
  if (weights) cloth.fieldWeights = weights;
  cloth.pressure = s.use_pressure ? s.uniform_pressure_force : 0;
  cloth.sewing = s.use_sewing_springs;
  cloth.sewingForce = s.sewing_force_max > 0 ? Math.min(1, s.sewing_force_max) : 1;
  const touch = recordAt(file, rec.get('coll_parms'));
  if (touch) {
    const t = settingsOf(touch, 'CLOTH|collision');
    cloth.selfCollision = t.s.use_self_collision;
    cloth.selfDistance = t.s.self_distance_min;
    notes.push(...t.unused((n) => n === 'collision_quality'));
  }
  report(c, c.label, [...notes, ...unused((n) => /^(compression_|goal_|pin_stiffness|gravity|internal_(?!springs)|voxel|bending_stiffness_max)/.test(n))]);
  return cloth;
}

/** Soft body. `flags` is the object's own word for what is on (goal 2, edges 4, self collision 512 in Blender's files). */
export function readSoftBody(file, rec, flags, c) {
  const { s, unused } = settingsOf(rec, 'SOFT|settings');
  const soft = defaultSoftBody();
  soft.stiffness = flags & 4 ? tidy(clamp01((s.pull + s.push) / 2)) : 0;
  soft.goal = flags & 2 ? tidy(s.goal_default * s.goal_spring) : 0;
  void s.goal_default; void s.goal_spring;
  soft.damping = tidy(clamp01(s.damping * 0.1));
  soft.aero = tidy(s.aero / 100);
  soft.selfCollision = (flags & 512) !== 0;
  soft.ballSize = s.ball_size;
  const weights = readWeights(file, rec.get('effector_weights'), c);
  if (weights) soft.fieldWeights = weights;
  report(c, c.label, unused((n) => /^(step_|error_|use_|choke|fuzzy|location_mass|collision_type|ball_|goal_(min|max))/.test(n) || (n === 'vertex_group_goal' && !(rec.get('vertgroup') ?? 0))));
  return soft;
}

export function readRigidBody(rec, c) {
  const { s, unused } = settingsOf(rec, 'RIGID|settings');
  const body = defaultRigidBody(s.type);
  Object.assign(body, { mass: s.mass, restitution: s.restitution, friction: s.friction, damping: s.linear_damping, angularDamping: s.angular_damping, kinematic: s.kinematic, enabled: s.enabled });
  body.shape = s.collision_shape;
  if (!RIGID_SHAPES.includes(body.shape)) { c.left.add(`${c.label}: collision shape ${body.shape} became CONVEX_HULL`); body.shape = 'CONVEX_HULL'; }
  report(c, c.label, unused((n) => /^(mesh_source|deactivate_|use_deactivation|collision_margin)/.test(n)));
  return body;
}

/** A joint. The limits and springs of its three axes are one value here: the axes that use them must agree, and it is said when they do not. */
export function readRigidConstraint(rec, c) {
  const { s, unused, peek } = settingsOf(rec, 'RIGIDCON|settings');
  if (!RIGID_CONSTRAINT_TYPES.includes(s.type)) return null;
  const joint = defaultRigidConstraint(s.type);
  const notes = [];
  const shared = (name, flags, word) => {
    const list = AXES.map((a) => s[name(a)]).filter((_, k) => flags[k] || !flags.some(Boolean));
    if (flags.some(Boolean) && list.some((v) => !same(v, list[0]))) notes.push(`${word} differing by axis`);
    return list[0];
  };
  Object.assign(joint, { enabled: s.enabled, object1: c.link(s.object1), object2: c.link(s.object2), disableCollisions: s.disable_collisions, breaking: s.use_breaking, breakingThreshold: s.breaking_threshold });
  // Which of its axes a kind of joint limits at all.
  const [slides, turns] = { HINGE: [[], ['z']], SLIDER: [['x'], []], PISTON: [['x'], ['x']], GENERIC: [AXES, AXES], GENERIC_SPRING: [AXES, AXES] }[s.type] ?? [[], []];
  const lin = AXES.map((a) => s[`use_limit_lin_${a}`] && slides.includes(a));
  const ang = AXES.map((a) => s[`use_limit_ang_${a}`] && turns.includes(a));
  joint.useLimitLin = lin.some(Boolean);
  joint.useLimitAng = ang.some(Boolean);
  if (joint.useLimitLin && lin.filter(Boolean).length < slides.length) notes.push('limits on some axes only');
  if (joint.useLimitAng && ang.filter(Boolean).length < turns.length) notes.push('angle limits on some axes only');
  joint.limitLinLower = shared((a) => `limit_lin_${a}_lower`, lin, 'limits');
  joint.limitLinUpper = shared((a) => `limit_lin_${a}_upper`, lin, 'limits');
  joint.limitAngLower = shared((a) => `limit_ang_${a}_lower`, ang, 'angle limits');
  joint.limitAngUpper = shared((a) => `limit_ang_${a}_upper`, ang, 'angle limits');
  const springs = AXES.map((a) => s[`use_spring_${a}`]);
  joint.springStiffness = shared((a) => `spring_stiffness_${a}`, springs, 'spring stiffness');
  joint.springDamping = shared((a) => `spring_damping_${a}`, springs, 'spring damping');
  if (s.type === 'GENERIC_SPRING' && !springs.some(Boolean)) joint.springStiffness = 0;
  const [slide, turn] = [s.motor_lin_max_impulse, s.motor_ang_max_impulse];
  Object.assign(joint, { useMotorLin: s.use_motor_lin, motorLinVelocity: s.motor_lin_target_velocity, useMotorAng: s.use_motor_ang, motorAngVelocity: tidy(s.motor_ang_target_velocity * DEG), motorMaxImpulse: joint.useMotorLin && !s.use_motor_ang ? slide : turn });
  const twists = AXES.some((a) => peek(`use_spring_ang_${a}`));
  report(c, c.label, [...notes, ...unused((n) => n === 'spring_type' || /solver_iterations$/.test(n) || (!twists && /spring_\w+_ang_/.test(n)))]);
  return joint;
}

/** Collision and the force field are kept in one struct. Returns { collision, field }, either of them null. */
export function readDeflect(file, rec, collides, c) {
  let collision = null;
  let field = null;
  if (collides && rec.get('deflect')) {
    const { s, unused } = settingsOf(rec, 'COLLISION|settings');
    void s.use;
    // Cloth's friction runs to 80 with 5 the usual, particles' from 0 to 1; one number serves both here, 0.5 the usual.
    collision = { friction: tidy(Math.max(s.friction_factor, clamp01(s.cloth_friction / 10))), absorption: s.absorption };
    report(c, `${c.label}: collision`, unused((n) => /^(thickness_|use_culling|use_normal|damping$)/.test(n)));
  }
  if (rec.get('forcefield')) {
    const bag = settingsOf(rec, 'FIELD|settings');
    const { s } = bag;
    const kind = FIELD_NAMES[s.type] ?? s.type;
    const notes = [];
    field = { ...defaultField(kind), strength: s.strength, shape: s.shape, falloffShape: s.falloff_type, zDirection: s.z_direction, falloff: s.falloff_power, useMin: s.use_min_distance, minDistance: s.distance_min, useMax: s.use_max_distance, maxDistance: s.distance_max,
      radialFalloff: s.radial_falloff, useRadialMin: s.use_radial_min, radialMin: s.radial_min, useRadialMax: s.use_radial_max, radialMax: s.radial_max, noise: s.noise, seed: s.seed, absorption: s.use_absorption,
      flow: s.flow, useDensity: s.use_smoke_density, source: c.link(s.source_object) };
    // These words of the file mean other things to other kinds of field.
    for (const n of ['linear_drag', 'quadratic_drag', 'inflow', 'use_global_coords', 'use_object_coords', 'use_multiple_springs', 'use_2d_force', 'texture_mode', 'texture_nabla', 'harmonic_damping', 'rest_length']) void s[n];
    field.damping = s.harmonic_damping;
    if (kind === 'HARMONIC' || s.size) field.size = s.size;
    if (kind === 'GUIDE') {
      const names = { guideMinDistance: 'guide_minimum', guideFree: 'guide_free', guideAdditive: 'use_guide_path_add', guideClump: 'guide_clump_amount', guideClumpShape: 'guide_clump_shape', guideKinkAxis: 'guide_kink_axis', guideKinkFrequency: 'guide_kink_frequency', guideKinkShape: 'guide_kink_shape', guideKinkAmplitude: 'guide_kink_amplitude', guideKink: 'guide_kink_type' };
      for (const [ours, name] of Object.entries(names)) field[ours] = s[name];
      if (field.guideKink === 'ROLL') { field.guideKink = 'ROTATION'; notes.push('guide_kink_type ROLL'); }
      field.curve = c.isCurve ? c.self : null;
    }
    if (kind === 'TEXTURE') {
      Object.assign(field, { textureMode: s.texture_mode, nabla: s.texture_nabla, use2d: s.use_2d_force, objectCoords: s.use_object_coords });
      const kinds = { 1: 'CLOUDS', 2: 'WOOD', 5: 'BLEND', 8: 'IMAGE', 12: 'VORONOI' };
      const texture = recordAt(file, rec.get('tex'));
      const theirs = texture?.get('type');
      field.texture = kinds[theirs] ?? 'CLOUDS';
      if (texture && !kinds[theirs]) notes.push('its kind of texture (clouds stand in)');
      if (field.texture === 'IMAGE') field.image = c.image?.(texture.get('ima')) ?? null;
    }
    report(c, `${c.label}: force field`, [...notes, ...bag.unused((n) => n.startsWith('guide_') || /^(apply_to_|use_root|use_guide)/.test(n) || (n === 'use_gravity_falloff' && kind !== 'FORCE'))]);
  }
  return { collision, field };
}

/** A fluid modifier as what it makes of its object: { smoke }, { smokeFlow }, { fluid }, { fluidFlow }, { fluidGuide }, or { obstacle }. Null: nothing. */
export function readFluid(file, rec, c) {
  const kind = { 1: 'DOMAIN', 2: 'FLOW', 4: 'EFFECTOR' }[rec.get('type')] ?? null;
  const d = kind && recordAt(file, rec.get(kind.toLowerCase()));
  if (!d) return null;
  const bag = settingsOf(d, `FLUID|${kind}`);
  const { s } = bag;
  const tell = (quiet) => report(c, c.label, bag.unused((n) => quiet.test(n)));
  if (kind === 'DOMAIN') {
    const guides = { guiding: s.use_guide, guideSource: s.guide_source, guideParent: c.link(d.get('guide_parent')), guideAlpha: s.guide_alpha, guideBeta: s.guide_beta, guideFactor: s.guide_vel_factor };
    const weights = readWeights(file, d.get('effector_weights'), c);
    if (s.domain_type === 'LIQUID') {
      const fluid = { ...defaultLiquidDomain(), ...guides, res: s.resolution_max, flip: s.flip_ratio, particlesPerCell: Math.max(1, s.particle_number ** 3), viscosity: s.use_viscosity ? s.viscosity_value : 0, surfaceTension: s.use_diffusion ? s.surface_tension : 0, adaptive: s.use_adaptive_timesteps };
      fluid.foam = [s.use_spray_particles, s.use_foam_particles, s.use_bubble_particles].some(Boolean);
      if (weights) fluid.fieldWeights = weights;
      tell(/^(particle_|timesteps_|cfl|use_mesh|mesh_|sndparticle_|use_collision|fractions_|use_fractions|use_tracer|delete_in|use_speed|adapt_|additional_res|alpha|beta|dissolve|use_dissolve|noise_|flame_|burning|vorticity|highres|sys_)/);
      return { fluid };
    }
    const smoke = { ...defaultSmokeDomain(), ...guides, res: s.resolution_max, timeScale: s.time_scale, vorticity: tidy(0.25 + s.vorticity), buoyancy: tidy(1.2 * s.alpha), heat: s.beta, dissolve: s.use_dissolve_smoke, dissolveSpeed: s.dissolve_speed, dissolveLog: s.use_dissolve_smoke_log,
      adaptive: s.use_adaptive_domain, adaptiveMargin: s.adapt_margin, adaptiveThreshold: s.adapt_threshold, adaptiveGrow: s.additional_res, noise: s.use_noise, noiseScale: s.noise_scale, noiseStrength: s.noise_strength, noisePosition: tidy(s.noise_pos_scale / 2), noiseTime: tidy(s.noise_time_anim * 10), fieldWeights: weights };
    const closed = ['front', 'back', 'left', 'right', 'top', 'bottom'].map((side) => s[`use_collision_border_${side}`]);
    smoke.borders = closed.some(Boolean) ? 'CLOSED' : 'OPEN';
    if (smoke.borders === 'CLOSED' && !closed.every(Boolean)) c.left.add(`${c.label}: borders closed on some sides became closed on all`);
    tell(/^(timesteps_|cfl|use_adaptive_time|flame_|burning|delete_in|highres|particle|sndparticle|mesh_|use_mesh|simulation_method|flip|surface_t|viscosity|use_fractions|fractions|use_diff|use_visc|use_speed|sys_|use_(spray|foam|bubble|tracer))/);
    return { smoke };
  }
  if (kind === 'FLOW') {
    const velocity = s.use_initial_velocity ? s.velocity_coord : [0, 0, 0];
    if (s.flow_type === 'LIQUID') {
      tell(/^(density|smoke_color|fuel|temperature|velocity_|use_(?!texture)|surface_distance|volume_density|subframes|particle_size)/);
      return { fluidFlow: { ...defaultLiquidFlow(), kind: s.flow_behavior, velocity } };
    }
    if (s.flow_behavior === 'OUTFLOW') { c.left.add(`${c.label}: an outflow of smoke`); return null; }
    const smokeFlow = { ...defaultSmokeFlow(), kind: s.flow_type, amount: s.density, temperature: s.temperature, velocity, useVelocity: s.use_initial_velocity, velocityFactor: s.velocity_factor, velocityNormal: s.velocity_normal };
    // Geometry gives its smoke once, at the start; an inflow goes on.
    if (s.flow_behavior === 'GEOMETRY') smokeFlow.end = smokeFlow.start;
    tell(/^(use_plane|use_inflow|use_absolute|surface_distance|subframes|particle_size|use_particle)/);
    return { smokeFlow };
  }
  if (s.effector_type !== 'GUIDE') return { obstacle: true };
  const mode = { OVERRIDE: 'OVERRIDE', MAXIMUM: 'MAXIMUM', AVERAGED: 'AVERAGED' }[s.guide_mode];
  const factor = s.velocity_factor;
  report(c, c.label, [...(mode ? [] : [`guide_mode ${s.guide_mode}`]), ...bag.unused((n) => /^(surface_distance|subframes|use_)/.test(n))]);
  return { fluidGuide: { ...defaultFluidGuide(), factor, mode: mode ?? 'OVERRIDE' } };
}

const rampOf = (ramp) => Array.from({ length: ramp.get('tot') ?? 0 }, (_, i) => ramp.item('data', i)).filter(Boolean)
  .map((x) => ({ pos: tidy(x.get('pos')), color: tidy([x.get('r'), x.get('g'), x.get('b')]), alpha: tidy(x.get('a') ?? 1) }));

/** Dynamic Paint: a canvas or a brush, whichever the object was last shown as when it is both. */
export function readDynamicPaint(file, rec, c) {
  const [canvas, brush] = [recordAt(file, rec.get('canvas')), recordAt(file, rec.get('brush'))];
  if (canvas && brush) c.left.add(`${c.label}: both a canvas and a brush, one of them is used`);
  if (brush && (!canvas || rec.get('type') === 2)) {
    const bag = settingsOf(brush, 'PAINT|BRUSH');
    const { s } = bag;
    const p = { ...defaultDynamicPaint('BRUSH'), color: tidy(['r', 'g', 'b'].map((k) => brush.get(k) ?? 0)), strength: s.paint_alpha, radius: s.paint_distance, particleRadius: s.solid_radius, particleSmooth: s.smooth_radius, particleSize: s.use_particle_radius, smudge: s.use_smudge ? s.smudge_strength : 0 };
    void s.paint_color; void s.smudge_strength;
    p.source = { VOLUME: 'VOLUME', DISTANCE: 'DISTANCE', VOLUME_DISTANCE: 'VOLUME_DISTANCE', PARTICLE_SYSTEM: 'PARTICLES' }[s.paint_source];
    const notes = [];
    if (!p.source) { p.source = 'DISTANCE'; notes.push(`paint_source ${s.paint_source}`); }
    p.falloff = s.proximity_falloff;
    const ramp = recordAt(file, brush.get('paint_ramp'));
    if (ramp && rampOf(ramp).length) p.ramp = rampOf(ramp);
    report(c, c.label, [...notes, ...bag.unused((n) => /^(wave_clamp|ray_direction|velocity_max)/.test(n))]);
    return p;
  }
  const surfaces = canvas ? listOf(file, canvas.sub('surfaces')) : [];
  if (!surfaces.length) return null;
  if (surfaces.length > 1) c.left.add(`${c.label}: ${surfaces.length} painted surfaces, the first is used`);
  const bag = settingsOf(surfaces[0], 'PAINT|CANVAS');
  const { s } = bag;
  const p = defaultDynamicPaint('CANVAS');
  p.surface = ['PAINT', 'DISPLACE', 'WEIGHT', 'WAVE'][surfaces[0].get('type') ?? 0] ?? 'PAINT';
  // Frames until it is gone, as the share lost in each.
  if (s.use_dissolve) p.fade = tidy(1 / Math.max(1, s.dissolve_speed));
  if (s.use_spread) p.spread = tidy(clamp01(s.spread_speed * 0.25));
  if (s.init_color_type === 'COLOR') p.base = s.init_color.slice(0, 3);
  p.imageSize = s.image_resolution;
  p.waveDamping = s.wave_damping;
  p.waveSpeed = tidy(0.4 * s.wave_speed);
  if (p.surface === 'DISPLACE') { p.displace = s.displace_factor; p.surface = 'PAINT'; }
  report(c, c.label, bag.unused((n) => /^(image_|output_|use_output|use_premultiply|frame_(start|end)|uv_layer|use_anti|init_|use_dry|dry_|use_dissolve_log|color_dry)/.test(n)));
  return p;
}

// ─────────────── particles

const PARTICLE_QUIET = /^(child_(?!length|parting)|rendered_child|adaptive_|keys_step|color_|render_step|subframes|timestep|time_tweak|courant|jitter|userjit|material|use_hair_bspline|shape|root_radius|tip_radius|radius_scale|use_close|use_modifier|path_|trail|virtual|kink_|clump_noise|clump_shape|roughness_\w+_size|roughness_end_shape|line_|effect_hair|integrator|use_even|use_emit|distribution|angular_velocity_mode|rotation_mode|grid_|use_scale_instance|use_strand|react|use_react|normal_factor|hair_length)/;

/** One particle system: `psys` is the object's own part of it, what it points at the settings. */
export function readParticles(file, psys, c) {
  const part = recordAt(file, psys.get('part'));
  if (!part) return null;
  const bag = settingsOf(part, 'PARTICLES|settings');
  const { s } = bag;
  const notes = [];
  const p = defaultParticles();
  Object.assign(p, { name: psys.get('name') || c.name(psys.get('part')) || p.name, kind: s.type, count: s.count, frameStart: s.frame_start, frameEnd: s.frame_end, lifetime: s.lifetime, size: s.particle_size, seed: psys.get('seed') ?? 0, mass: undefined });
  delete p.mass;
  const rising = s.normal_factor;
  const [length, step] = [s.hair_length, s.hair_step];
  if (p.kind === 'HAIR') Object.assign(p, { hairLength: length, hairSegments: Math.max(1, step), velocity: rising, randomVelocity: 0, gravity: 0 });
  else Object.assign(p, { velocity: rising, randomVelocity: s.factor_random });
  p.fieldWeights = readWeights(file, part.get('effector_weights'), c);
  // What a liquid gives off, shown through a system of its own.
  const flows = { 4: 'LIQUID', 5: 'SPRAY', 6: 'BUBBLE', 7: 'FOAM' }[part.get('type')];
  if (flows) { report(c, c.label, bag.unused((n) => n === 'physics_type' || PARTICLE_QUIET.test(n))); return Object.assign(p, { kind: 'EMITTER', fluidSource: flows, velocity: 0, randomVelocity: 0 }); }
  if (part.get('type') > 7) return null;
  if (s.child_type !== 'NONE') { p.children = s.rendered_child_count; p.childRadius = s.child_radius; void s.child_percent; }
  const what = s.render_type;
  const instance = c.link(s.instance_object);
  if (what === 'OBJECT' && instance) Object.assign(p, { renderAs: 'OBJECT', instanceObject: instance });
  else if (what === 'COLLECTION') { const first = c.firstOf?.(part.get('instance_collection')); if (first) Object.assign(p, { renderAs: 'OBJECT', instanceObject: first }); notes.push('instances of a whole collection (its first object is used)'); }
  else if (what === 'NONE' || what === 'LINE' || (what === 'PATH' && p.kind !== 'HAIR')) notes.push(`render_type ${what}`);
  p.physics = s.physics_type === 'NO' ? 'NEWTON' : s.physics_type;
  if (s.physics_type === 'NO') Object.assign(p, { velocity: 0, randomVelocity: 0, gravity: 0 });
  for (const target of listOf(file, psys.sub('targets'))) {
    const object = c.link(target.get('ob')) ?? c.self;
    if (p.physics === 'KEYED') p.keys.push(object);
    else p.relations.push({ object, system: Math.max(0, (target.get('psys') ?? 1) - 1), mode: ['NEUTRAL', 'FRIEND', 'ENEMY'][target.get('mode') ?? 0] ?? 'NEUTRAL' });
  }
  if (p.physics === 'BOIDS') p.boids = readBoids(file, part, c, notes);
  const fluid = p.physics === 'FLUID' ? recordAt(file, part.get('fluid')) : null;
  if (fluid) {
    const f = settingsOf(fluid, 'SPH|settings');
    // How far a particle feels its neighbours: four sizes unless the radius is given as it is.
    p.fluidRadius = tidy(f.s.use_factor_radius ? f.s.fluid_radius * p.size * 4 : f.s.fluid_radius);
    p.fluidStiffness = tidy(clamp01(f.s.stiffness * 0.5));
    p.fluidViscosity = tidy(clamp01(f.s.linear_viscosity * 0.1));
    notes.push(...f.unused((n) => /^(use_factor|solver|repulsion|rest_|stiff_viscosity)/.test(n)));
  }
  if (p.kind === 'HAIR' && (psys.get('flag') ?? 0) & 4) {
    p.hairDynamics = true;
    const cloth = recordAt(file, recordAt(file, psys.get('clmd'))?.get('sim_parms'));
    if (cloth) Object.assign(p, { hairStiffness: tidy(clamp01((cloth.get('bending') ?? 0.5) * 0.4)), hairDamping: tidy(clamp01((cloth.get('bending_damping') ?? 0.5) * 0.2)) });
  }
  report(c, c.label, [...notes, ...bag.unused((n) => PARTICLE_QUIET.test(n))]);
  return p;
}

const RULES = [null, 'GOAL', 'AVOID', 'AVOID_COLLISION', 'SEPARATE', 'FLOCK', 'FOLLOW_LEADER', 'AVERAGE_SPEED', 'FIGHT'];
function readBoids(file, part, c, notes) {
  const rec = recordAt(file, part.get('boids'));
  if (!rec) return null;
  const { s, unused } = settingsOf(rec, 'BOIDS|settings');
  const b = defaultBoids();
  // Their slowest flight is a share of the fastest.
  Object.assign(b, {
    flight: s.use_flight, land: s.use_land, climb: s.use_climb, airSpeedMax: s.air_speed_max, airSpeedMin: tidy(s.air_speed_min * s.air_speed_max), airAcc: s.air_acc_max, airTurn: s.air_ave_max, airSpace: s.air_personal_space, landSmooth: s.land_smooth,
    landSpeedMax: s.land_speed_max, landAcc: s.land_acc_max, landTurn: s.land_ave_max, landSpace: s.land_personal_space, jumpSpeed: s.land_jump_speed, stickForce: s.land_stick_force, height: s.height,
    health: s.health, strength: s.strength, aggression: s.aggression, accuracy: s.accuracy, range: s.range,
  });
  notes.push(...unused((n) => n === 'bank' || n === 'pitch'));
  const states = listOf(file, rec.sub('states')).map((st) => {
    const state = defaultBoidState(st.get('name') || 'State', []);
    state.ruleSet = ['FUZZY', 'RANDOM', 'AVERAGE'][st.get('ruleset_type') ?? 0] ?? 'FUZZY';
    state.fuzzy = tidy(st.get('rule_fuzziness') ?? 0.5);
    for (const r of listOf(file, st.sub('rules'))) {
      const head = r.sub('rule') ?? r;
      const type = RULES[head.get('type')];
      if (!type || !BOID_RULES[type]) { notes.push('a boid rule'); continue; }
      const flag = head.get('flag') ?? 12;
      const options = r.get('options') ?? 0;
      const rule = { ...defaultBoidRule(type), name: head.get('name') || BOID_RULES[type].en, inAir: (flag & 4) !== 0, onLand: (flag & 8) !== 0 };
      const take = { distance: 'distance', fleeDistance: 'flee_distance', lookAhead: 'look_ahead', queue: 'queue_size', wander: 'wander', level: 'level', speed: 'speed', fear: 'fear_factor' };
      for (const [ours, name] of Object.entries(take)) if (ours in rule && r.get(name) != null) rule[ours] = tidy(r.get(name));
      if ('object' in rule) rule.object = c.link(r.get('ob'));
      if ('predict' in rule) rule.predict = (options & 1) !== 0;
      if ('line' in rule) rule.line = (options & 1) !== 0;
      if (type === 'AVOID_COLLISION') Object.assign(rule, { boids: (options & 1) !== 0, deflectors: (options & 2) !== 0 });
      state.rules.push(rule);
    }
    return state;
  });
  if (states.length) b.states = states;
  return b;
}

/** Strands combed by hand: their points where the file has them, in the space of the face each grows from. Empty when the file keeps none. */
export function readHairKeys(file, psys) {
  const block = follow(file, psys.get('particles'));
  const total = psys.get('totpart') ?? 0;
  if (!block || !total) return [];
  const struct = file.structs[block.index];
  const strands = [];
  for (let i = 0; i < total; i++) {
    const pa = record(file, struct, block.data + i * struct.size);
    const keys = follow(file, pa.get('hair'));
    const n = pa.get('totkey') ?? 0;
    if (!keys || !n) continue;
    const kind = file.structs[keys.index];
    const points = Array.from({ length: n }, (_, k) => record(file, kind, keys.data + k * kind.size));
    strands.push({ face: pa.get('num') ?? 0, where: pa.get('fuv'), points: points.map((k) => k.get('co')), weights: points.map((k) => tidy(k.get('weight') ?? 1)) });
  }
  return strands;
}
