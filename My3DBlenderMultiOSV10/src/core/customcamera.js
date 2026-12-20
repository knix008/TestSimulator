// A lens written as a script: for each place on the picture an OSL shader says where its ray starts, which way it goes and what it is worth. Its
// space looks along +Z, with X to the right and Y up.
//
//   camera.data.kind    'CUSTOM'
//   camera.data.script  { text, source, values }: the text it was read from, the source as it was last read, and what was set for its parameters
import { oslShader } from './osl.js';
import { v3 } from './mesh.js';

const ZERO = [0, 0, 0];
const SAME = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// On one line with the script's first, so that faults name the lines as they are written.
const GIVEN = 'point camera_shader_raster_position() { return P; } vector camera_shader_random_sample() { return vector(N); } ';

const read = (script) => oslShader(GIVEN + (script?.source ?? ''));
const faults = new Map();
/** What is wrong with a camera's script, or null. */
export function lensProblem(script) {
  if (!script?.source) return null;
  const { shader, error } = read(script);
  if (error) return error;
  const has = (name) => shader.outputs.some((s) => s.name === name);
  return has('direction') ? faults.get(script.source) ?? null : 'The script has no output "direction"';
}
/** The parameters of a script: [{ name, type, def, meta }]. */
export const lensParameters = (script) => read(script).shader?.inputs ?? [];

/** Reads a camera's script anew: its source from the text, and only the values that still are parameters of it. */
export function updateLens(data, text) {
  const was = data.script ?? {};
  const script = { text: text?.id ?? null, source: text ? text.body ?? '' : was.source ?? '', values: {} };
  for (const s of lensParameters(script)) if (was.values?.[s.name] !== undefined && Array.isArray(was.values[s.name]) === Array.isArray(s.def)) script.values[s.name] = was.values[s.name];
  faults.delete(script.source);
  data.script = script;
  return lensProblem(script);
}

/** The ray of a place on the picture, 0…1 right and up: [from, way, worth] in the world, or null where the script shows nothing. `opening()` gives a point of the opening. */
export function customRay(cam, u, v, random, opening) {
  const { shader } = read(cam.script);
  if (!shader) return null;
  let point = null;
  const own = {
    sensor_size: () => [cam.sensorSize[0], cam.sensorSize[1], 0], image_resolution: () => [cam.sensorSize[2], cam.sensorSize[3], 0], aperture_aspect_ratio: () => cam.ratio ?? 1,
    aperture_size: () => cam.aperture, aperture_position: () => (point ??= [...(cam.aperture > 0 ? opening() : [0, 0]), 0]), focal_distance: () => (cam.aperture > 0 ? cam.focus : 1e-5),
  };
  const host = {
    print: () => {}, backfacing: false, surfaceArea: () => 1, rayType: (name) => name === 'camera', matrix: () => SAME,
    attribute: (name) => own[/^cam:(.*)$/.exec(name)?.[1]]?.(), texture: () => null, environment: () => null, textureSize: () => null, trace: () => null,
  };
  const globals = (du, dv) => ({ P: [u + du, v + dv, 0], N: sample, I: ZERO, u, v });
  const sample = [random(), random(), random()];
  const values = Object.fromEntries(shader.inputs.map((s) => [s.name, cam.script.values?.[s.name] ?? null]));
  const step = 0.1;
  let out;
  try {
    out = shader.run(values, globals(0, 0), { connected: () => false, host, step, shifted: (axis) => ({ values, globals: globals(axis === 'x' ? step / cam.sensorSize[2] : 0, axis === 'y' ? step / cam.sensorSize[3] : 0) }) });
  } catch (error) { faults.set(cam.script.source, error.message); return null; }
  const { position = ZERO, direction = ZERO, throughput = [1, 1, 1] } = out;
  if (!direction.some(Boolean)) return null;
  const world = ([x, y, z]) => v3.add(v3.add(v3.mul(cam.right, x), v3.mul(cam.up, y)), v3.mul(cam.forward, z));
  return [v3.add(cam.position, world(position)), v3.norm(world(direction)), throughput];
}

export const FIRST_LENS = `// A lens that bends the picture outwards from its middle.
shader Lens(float FocalLength = 35 [[ float min = 1 ]],
            float Bend = 0.4,
            output point position = 0,
            output vector direction = 0,
            output color throughput = 1)
{
  vector sensor;
  getattribute("cam:sensor_size", sensor);
  vector p = (camera_shader_raster_position() - point(0.5)) * sensor / FocalLength;
  p *= 1 + Bend * dot(p, p);
  direction = normalize(vector(p.x, p.y, 1));
}
`;
