// New drawings from the Add menu, and the frames of a film read for tracing.
import { getOp } from '../core/ops.js';
import { START_TYPES } from '../core/gpencilstart.js';
import { clipLength, clipOf } from '../core/runningimages.js';
import { t } from './i18n.js';
import { decodeImages } from './render.js';

const KINDS = {
  EMPTY: ['Blank', '빈 그림', 'gpencil'], STROKE: ['Stroke', '스트로크', 'gp-pencil'], MONKEY: ['Monkey', '원숭이', 'prim-monkey'],
  LINEART_SCENE: ['Scene Line Art', '장면 라인 아트', 'outline'], LINEART_COLLECTION: ['Collection Line Art', '컬렉션 라인 아트', 'outline'], LINEART_OBJECT: ['Object Line Art', '오브젝트 라인 아트', 'outline'],
};
/** One row for each kind of new drawing. */
export const drawingAdds = (view) => START_TYPES.flatMap((type) => [...(type === 'LINEART_SCENE' ? [null] : []), { ...view.opItem('object.grease_pencil_add', { type }, t(KINDS[type][0], KINDS[type][1]), { icon: KINDS[type][2] }), testid: `add-gpencil-${type}` }]);

/** Reads the frames of a film that are to be traced, then runs the operator again with them. */
export function traceFilms(app) {
  app.ctx.tracePictures = async (image, p) => {
    const { doc } = app;
    const long = clipLength(clipOf(doc, image));
    const single = p.mode === 'SINGLE';
    const start = single || p.use_current_frame ? doc.frame : 1;
    const numbers = single ? [p.frame_number > 0 ? Math.min(p.frame_number, long) : null] : Array.from({ length: long }, (_, i) => i + 1);
    const pictures = [];
    for (const [i, n] of numbers.entries()) {
      app.status(t(`Reading frame ${i + 1} of ${numbers.length} for tracing`, `따올 프레임 읽는 중: ${i + 1}/${numbers.length}`));
      const one = n === null ? image : { ...image, user: { ...image.user, start: 1, offset: 0, frames: long } };
      const read = await decodeImages({ ...doc, images: [one], frame: n ?? doc.frame }, {});
      const held = read[image.id];
      if (held?.rgba) pictures.push({ frame: start + i, picture: { width: held.width, height: held.height, rgba: held.rgba } });
    }
    app.status('');
    if (pictures.length && getOp('grease_pencil.trace_image')) app.op('grease_pencil.trace_image', { ...p, pictures });
  };
}
