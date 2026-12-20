// The operators of curves, surfaces, text, lattices, metaballs, hair curves, point clouds and named values, registered in one go.
import { registerCurveOps } from './curveops.js';
import { registerHairOps } from './hairops.js';
import { registerHairSculptOps } from './hairsculptops.js';
import { registerLatticeOps } from './latticeops.js';
import { registerTextOps } from './textops.js';
import { registerValueOps } from './valueops.js';

export function registerCurveArea(register, kinds) {
  registerCurveOps(register, kinds);
  registerLatticeOps(register, kinds);
  registerTextOps(register, kinds);
  registerHairOps(register, kinds);
  registerHairSculptOps(register, kinds);
  registerValueOps(register, kinds);
}
