// The Volume data block of a .blend file: where its .vdb file is (or the file itself, when it is packed), its sequence, and how it is shown and rendered.
import { toBytes } from './bytes64.js';
import { packedBytes } from './blendmaterials.js';
import { SEQUENCE_MODES, VOLUME_WIREFRAMES, fileVolume } from './volumeobj.js';

const INTERPOLATIONS = ['LINEAR', 'CUBIC', 'CLOSEST'];

export function readVolume(file, data) {
  const text = data.get('filepath') ?? '';
  // "//" is beside the .blend file; a file that is not found is looked for beside the project.
  const path = String(text).replace(/^\/\/+/, '');
  const out = fileVolume(path);
  const bytes = packedBytes(file, data.get('packedfile'));
  if (bytes?.length) out.packed = [{ name: path.split(/[\\/]/).pop(), dataUrl: toBytes(bytes) }];
  Object.assign(out, {
    isSequence: Boolean(data.get('is_sequence')), sequenceMode: SEQUENCE_MODES[data.get('sequence_mode') ?? 0] ?? 'CLIP',
    frameStart: data.get('frame_start') ?? 1, frameDuration: data.get('frame_duration') ?? 1, frameOffset: data.get('frame_offset') ?? 0,
  });
  const render = data.sub('render');
  if (render) { out.space = render.get('space') === 1 ? 'WORLD' : 'OBJECT'; out.clipping = +(render.get('clipping') ?? 0.001).toPrecision(6); }
  Object.assign(out, { velocityGrid: String(data.get('velocity_grid') ?? ''), velocityUnit: (data.get('velocity_unit') ?? data.sub('render')?.get('velocity_unit')) === 1 ? 'SECOND' : 'FRAME', velocityScale: +(data.get('velocity_scale') ?? data.sub('render')?.get('velocity_scale') ?? 1).toPrecision(6) });
  const display = data.sub('display');
  if (display) {
    Object.assign(out, {
      displayDensity: +(display.get('density') ?? 1).toPrecision(6), wireframe: VOLUME_WIREFRAMES[display.get('wireframe_type') ?? 2] ?? 'BOXES', wireDetail: display.get('wireframe_detail') === 1 ? 'FINE' : 'COARSE',
      interpolation: INTERPOLATIONS[display.get('interpolation_method') ?? 0] ?? 'LINEAR', useSlice: display.get('axis_slice_method') === 1, sliceAxis: ['AUTO', 'X', 'Y', 'Z'][display.get('slice_axis') ?? 0] ?? 'AUTO', sliceDepth: +(display.get('slice_depth') ?? 0.5).toPrecision(6),
    });
  }
  return out;
}
