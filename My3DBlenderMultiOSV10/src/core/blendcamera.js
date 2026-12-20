// Cameras of a .blend file: lens, film, opening, panoramas, what helps framing, and the pictures behind or before the scene.
import { listOf } from './blendfile.js';
import { nameOf } from './blendmaterials.js';
import { followed, readProperties } from './blendnodes.js';
import { tidy } from './blendsettings.js';
import { BACKGROUND_DEFAULTS, LENS_DEFAULTS } from './lens.js';

const DEG = 180 / Math.PI;
const PANORAMA_NUMBERS = ['EQUIRECTANGULAR', 'FISHEYE_EQUIDISTANT', 'FISHEYE_EQUISOLID', 'MIRRORBALL', 'FISHEYE_LENS_POLYNOMIAL', 'EQUIANGULAR_CUBEMAP_FACE', 'CENTRAL_CYLINDRICAL'];
const FLAG = { DIM: 4, SAFE: 8, SAFE_CENTER: 512, BACKGROUNDS: 1024 };
const GUIDE_BITS = { CENTER: 1, DIAGONAL: 2, THIRDS: 4, GOLDEN: 8 };
const BACK = { SCENE_CLIP: 4, OFF: 8, FRONT: 16, KEEP_SHAPE: 32, CROP: 64, FLIP_X: 128, FLIP_Y: 256 };

/**
 * Fills `camera` from a Camera block. `c`: { say, image(pointer) → id, object(pointer) → id, focusOn(pointer) }; `focusOn` is called with the object
 * the camera keeps sharp, once everything has its place.
 */
export function readCamera(file, data, camera, c) {
  // Before these settings had fields of their own the renderer kept them with the camera's properties, and only those that were changed.
  const extra = readProperties(file, data.sub('id')?.get('properties')).get('cycles') ?? new Map();
  const get = (key, def) => tidy(data.get(key) ?? extra.get(key) ?? def);
  const turn = (key, def) => tidy((data.get(key) ?? extra.get(key) ?? def / DEG) * DEG);
  const type = data.get('type') ?? 0;
  if (type === 3) c.say('the lens written as a script, here a perspective one');
  camera.kind = ['PERSP', 'ORTHO', 'PANO'][type] ?? 'PERSP';
  camera.fit = ['AUTO', 'HORIZONTAL', 'VERTICAL'][data.get('sensor_fit') ?? 0] ?? 'AUTO';
  Object.assign(camera, {
    lens: get('lens', camera.lens), sensor: get('sensor_x', camera.sensor), sensorHeight: get('sensor_y', LENS_DEFAULTS.sensorHeight), shiftX: get('shiftx', 0), shiftY: get('shifty', 0),
    clipStart: tidy(data.get('clip_start') ?? data.get('clipsta') ?? camera.clipStart), clipEnd: tidy(data.get('clip_end') ?? data.get('clipend') ?? camera.clipEnd), orthoScale: get('ortho_scale', camera.orthoScale),
  });

  const dof = data.sub('dof');
  if (dof) {
    const of = (key, def) => tidy(dof.get(key) ?? def);
    Object.assign(camera, { dofEnabled: Boolean((dof.get('flag') ?? 0) & 1), dofFocus: of('focus_distance', camera.dofFocus), fstop: of('aperture_fstop', camera.fstop), blades: of('aperture_blades', 0), bladeTurn: tidy((dof.get('aperture_rotation') ?? 0) * DEG), apertureRatio: of('aperture_ratio', 1) });
  } else {
    // The opening was a radius then, or a stop when that was chosen; a radius of nothing meant everything is sharp.
    const radius = extra.get('aperture_size') ?? 0;
    const stop = extra.get('aperture_type') === 1;
    const wide = camera.kind === 'ORTHO' ? 1 : camera.lens / 1000;
    Object.assign(camera, { dofEnabled: stop || radius > 0, dofFocus: get('YF_dofdist', 0) || camera.dofFocus, blades: get('aperture_blades', 0), bladeTurn: turn('aperture_rotation', 0), apertureRatio: get('aperture_ratio', 1) });
    if (stop) camera.fstop = tidy(extra.get('aperture_fstop') ?? 5.6);
    else if (radius > 0) camera.fstop = tidy(wide / (2 * radius));
  }
  const sharp = dof?.get('focus_object') ?? data.get('dof_ob');
  if (sharp) c.focusOn(sharp);

  if (camera.kind === 'PANO') {
    camera.panorama = PANORAMA_NUMBERS[get('panorama_type', 2)] ?? LENS_DEFAULTS.panorama;
    const around = camera.panorama === 'CENTRAL_CYLINDRICAL' ? ['central_cylindrical_range_u_min', 'central_cylindrical_range_u_max'] : ['longitude_min', 'longitude_max'];
    Object.assign(camera, {
      fisheyeFov: turn('fisheye_fov', 180), fisheyeLens: get('fisheye_lens', LENS_DEFAULTS.fisheyeLens), latitudeMin: turn('latitude_min', -90), latitudeMax: turn('latitude_max', 90),
      longitudeMin: turn(around[0], -180), longitudeMax: turn(around[1], 180), polynomial: LENS_DEFAULTS.polynomial.map((def, k) => get(`fisheye_polynomial_k${k}`, def)),
      cylinderMin: get('central_cylindrical_range_v_min', -1), cylinderMax: get('central_cylindrical_range_v_max', 1), cylinderRadius: get('central_cylindrical_radius', 1) || 1,
    });
  }

  const flag = data.get('flag') ?? FLAG.DIM;
  const lines = data.get('dtx') ?? 0;
  camera.passepartout = Boolean(flag & FLAG.DIM);
  camera.passepartoutAlpha = get('passepartalpha', 0.5);
  camera.safeAreas = Boolean(flag & FLAG.SAFE);
  camera.guides = Object.keys(GUIDE_BITS).filter((k) => lines & GUIDE_BITS[k]);
  if (lines & 0xf0) c.say('its golden and harmony triangles as guides');
  if (flag & FLAG.SAFE && flag & FLAG.SAFE_CENTER) c.say('its safe areas for another picture shape');

  const pictures = listOf(file, data.sub('bg_images')).map((b, i) => readBackground(file, b, { ...c, say: (text) => c.say(`background ${i + 1}: ${text}`) }));
  if (pictures.length) { camera.backgrounds = pictures; camera.showBackgrounds = Boolean(flag & FLAG.BACKGROUNDS); }
  return camera;
}

function readBackground(file, b, c) {
  const flag = b.get('flag') ?? 0;
  const out = {
    ...BACKGROUND_DEFAULTS, source: b.get('source') === 1 ? 'CLIP' : 'IMAGE', show: !(flag & BACK.OFF), alpha: tidy(b.get('alpha') ?? 0.5), depth: flag & BACK.FRONT ? 'FRONT' : 'BACK',
    method: !(flag & BACK.KEEP_SHAPE) ? 'STRETCH' : flag & BACK.CROP ? 'CROP' : 'FIT', offset: tidy([...(b.get('offset') ?? [0, 0])]),
    // Blender turns these the way a clock goes.
    rotation: tidy(-(b.get('rotation') ?? 0) * DEG) || 0, scale: tidy(b.get('scale') ?? 1), flipX: Boolean(flag & BACK.FLIP_X), flipY: Boolean(flag & BACK.FLIP_Y),
  };
  if (out.source === 'CLIP') {
    out.undistorted = Boolean((b.sub('cuser')?.get('render_flag') ?? 0) & 1);
    const clip = followed(file, b.get('clip'));
    if (clip || flag & BACK.SCENE_CLIP) c.say(`the movie clip${clip ? ` ${nameOf(clip, 'Clip')}` : ' of the scene'} is an outside file; its place and look are kept, open the clip and pick it there`);
  } else if (b.get('ima')) {
    out.image = c.image(b.get('ima'));
    if (!out.image) c.say('its picture is not in the file or not in a format that is read here');
  }
  return out;
}
