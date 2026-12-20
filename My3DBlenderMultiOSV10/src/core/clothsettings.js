// What a cloth and something it meets are set to, and what older files meant by theirs.

/**
 * Stiffness is in newtons a metre, damping in the same units; `…Max` is what a corner of full weight in the stiffness group gets (null: the plain value).
 * `place`: how many modifiers shape the mesh before the cloth takes it. `restKey`: the shape key whose lengths are at rest; `dynamicMesh`: the mesh itself says so, every frame.
 */
export const defaultCloth = () => ({
  quality: 5, timeScale: 1, mass: 0.3, airDamping: 1, bendingModel: 'ANGULAR', place: 0,
  tension: 15, compression: 15, shear: 5, bending: 0.5, tensionDamping: 5, compressionDamping: 5, shearDamping: 5, bendingDamping: 0.5,
  internal: false, internalLength: 0, internalDiversion: 45, internalCheck: true, internalTension: 15, internalCompression: 15, internalTensionMax: null, internalCompressionMax: null, internalGroup: '',
  usePressure: false, pressure: 0, pressureVolume: false, targetVolume: 0, pressureFactor: 1, fluidDensity: 0, pressureGroup: '',
  pinGroup: '', pinStiffness: 1, sewing: false, sewingForce: 0, shrinkMin: 0, shrinkMax: 0, shrinkGroup: '', dynamicMesh: false, restKey: '',
  structGroup: '', tensionMax: null, compressionMax: null, shearGroup: '', shearMax: null, bendGroup: '', bendingMax: null,
  collision: true, collisionQuality: 2, distance: 0.015, impulseClamp: 0, collisionGroup: '', collisionCollection: null,
  selfCollision: false, selfFriction: 5, selfDistance: 0.015, selfImpulseClamp: 0, selfGroup: '', fieldWeights: null,
});

/** Cloths of files from before it had springs of its own: a share of each stretch taken back in so many passes. Changed in place. */
export function upgradeCloth(cloth) {
  if (!cloth || cloth.tension != null || cloth.quality != null) return cloth;
  const { stiffness: s = 0.9, damping = 0.02, mass = 1, iterations = 8, gravityScale = 1, pressure = 0, sewing = false, sewingForce = 1, selfDistance, ...rest } = cloth;
  const k = Math.min(1e4, ((5 / 3) * s) / Math.max(1e-6, 1 - s)); const round = (x) => Number(x.toPrecision(6)); const loss = round(Math.min(50, damping / 0.004));
  for (const name of Object.keys(cloth)) delete cloth[name];
  Object.assign(cloth, defaultCloth(), {
    quality: Math.max(1, Math.round(iterations / 1.6)), mass: round(mass * 0.3), tension: round(k), compression: round(k), shear: round(k / 3), tensionDamping: loss, compressionDamping: loss, shearDamping: loss,
    usePressure: pressure !== 0, pressure, sewing, sewingForce: sewingForce < 1 ? sewingForce : 0, selfDistance: selfDistance ?? 0.015,
  }, rest);
  if (gravityScale !== 1) cloth.fieldWeights = { ...cloth.fieldWeights, gravity: (cloth.fieldWeights?.gravity ?? 1) * gravityScale };
  return cloth;
}

/** What things are to cloth, soft bodies and particles that meet them. */
export const defaultCollision = () => ({ friction: 0.5, absorption: 0, thicknessOuter: 0.02, thicknessInner: 0.2, clothFriction: 5, damping: 0.1, oneSided: true, byNormal: false });
/** The same with nothing left out. Files from before cloth had a friction of its own kept one for everything. */
export const collisionOf = (c) => ({ ...defaultCollision(), clothFriction: (c?.friction ?? 0.5) * 10, ...c });

// What the settings are called in files and scripts.
export const CLOTH_NAMES = {
  quality: 'quality', timeScale: 'time_scale', mass: 'mass', airDamping: 'air_damping', bendingModel: 'bending_model', tension: 'tension_stiffness', compression: 'compression_stiffness', shear: 'shear_stiffness', bending: 'bending_stiffness',
  tensionDamping: 'tension_damping', compressionDamping: 'compression_damping', shearDamping: 'shear_damping', bendingDamping: 'bending_damping', internal: 'use_internal_springs', internalLength: 'internal_spring_max_length',
  internalDiversion: 'internal_spring_max_diversion', internalCheck: 'internal_spring_normal_check', internalTension: 'internal_tension_stiffness', internalCompression: 'internal_compression_stiffness', usePressure: 'use_pressure', pressure: 'uniform_pressure_force',
  pressureVolume: 'use_pressure_volume', targetVolume: 'target_volume', pressureFactor: 'pressure_factor', fluidDensity: 'fluid_density', pinStiffness: 'pin_stiffness', sewing: 'use_sewing_springs', sewingForce: 'sewing_force_max', shrinkMin: 'shrink_min',
  shrinkMax: 'shrink_max', dynamicMesh: 'use_dynamic_mesh',
};
export const CLOTH_TOUCH_NAMES = { collision: 'use_collision', collisionQuality: 'collision_quality', distance: 'distance_min', impulseClamp: 'impulse_clamp', selfCollision: 'use_self_collision', selfFriction: 'self_friction', selfDistance: 'self_distance_min', selfImpulseClamp: 'self_impulse_clamp' };
export const CLOTH_GROUP_NAMES = {
  pinGroup: 'vertex_group_mass', internalGroup: 'vertex_group_intern', pressureGroup: 'vertex_group_pressure', shrinkGroup: 'vertex_group_shrink', structGroup: 'vertex_group_structural_stiffness', shearGroup: 'vertex_group_shear_stiffness', bendGroup: 'vertex_group_bending',
  tensionMax: 'tension_stiffness_max', compressionMax: 'compression_stiffness_max', shearMax: 'shear_stiffness_max', bendingMax: 'bending_stiffness_max', internalTensionMax: 'internal_tension_stiffness_max', internalCompressionMax: 'internal_compression_stiffness_max',
};
export const COLLISION_NAMES = { friction: 'friction_factor', absorption: 'absorption', thicknessOuter: 'thickness_outer', thicknessInner: 'thickness_inner', clothFriction: 'cloth_friction', damping: 'damping', oneSided: 'use_culling', byNormal: 'use_normal' };
