// Where pictures leave the compositor: the viewer, and files. They go into ctx.sinks, when there is one.
import { FILE_FORMATS, fileDefaults } from './files.js';
import { P, uprightFrame, realize, isPicture, filled, screen } from './kit.js';

const BLACK = [0, 0, 0, 1];
/** The pixels that go out. A file holds the whole picture, wherever it had been moved to; the viewer shows it where it lies. */
const pictureFrom = (v, ctx, whole = false) => (isPicture(v) ? realize(v, whole ? uprightFrame(v) : { ...uprightFrame(v), place: null }) : filled(v, screen(ctx).width, screen(ctx).height));

export function outputNodes() {
  return {
    CMP_VIEWER: {
      en: 'Viewer', ko: '뷰어', cat: 'Output', kinds: ['COMPOSITOR'], bl: 'CompositorNodeViewer', comp: 'OWN', inputs: [P('Image', BLACK)], outputs: [], props: { active: false },
      // The active viewer is the one seen, or else the first.
      run: (input, node, ctx) => { const { sinks } = ctx; if (sinks && (!sinks.viewer || (node.values?.active && !sinks.viewer.active))) sinks.viewer = { node, active: Boolean(node.values?.active), image: pictureFrom(input('Image'), ctx) }; return {}; },
    },
    CMP_FILE_OUTPUT: {
      en: 'File Output', ko: '파일 출력', cat: 'Output', kinds: ['COMPOSITOR'], bl: 'CompositorNodeOutputFile', comp: 'OWN', inputs: [], outputs: [], props: { base_path: '', layers_path: '', ...fileDefaults(), slots: [{ name: 'Image' }] },
      options: { format: Object.keys(FILE_FORMATS) },
      sockets: (node) => ({ inputs: (node.values?.slots ?? []).map((s) => P(s.name, BLACK)), outputs: [] }),
      run: (input, node, ctx) => { ctx.sinks?.files?.push({ node, manifests: ctx.passes?.cryptoManifest ?? ctx.passes?.light?.cryptoManifest, slots: (node.values?.slots ?? []).map((slot) => ({ ...slot, image: pictureFrom(input(slot.name), ctx, true) })) }); return {}; },
    },
  };
}
