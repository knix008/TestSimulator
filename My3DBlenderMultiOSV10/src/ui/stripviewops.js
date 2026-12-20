// How the sequencer is looked at: the timeline and the preview moved and zoomed, the part that shows another frame, and the colour under the pointer.
import { t } from './i18n.js';

export function registerStripViewOps(app, register) {
  /** The sequencer meant: the one under the pointer, else the first. */
  const view = () => { const all = app.editorsOf('sequencer'); return (all.find((e) => e.api.hovered()) ?? all[0])?.api ?? null; };
  const op = (id, en, ko, icon, exec, props = [], poll = () => true) => register({ id: `sequencer.${id}`, en, ko, icon, undo: false, poll: (ctx) => Boolean(view()) && poll(ctx), props, exec: (ctx, p) => exec(view(), p) });
  const int = (name, def = 0) => ({ name, type: 'int', def, hidden: true });
  op('view_all', 'Frame All', '모두 보이기', 'fullscreen', (v) => { v.viewAll(); });
  op('view_selected', 'Frame Selected', '선택 항목 보이기', 'search', (v) => { if (!v.picked().length) return 'CANCELLED'; v.viewSelected(); return undefined; });
  op('view_frame', 'Center on the Playhead', '재생 헤드로', 'ed-timeline', (v) => { v.viewFrame(); });
  op('view_all_preview', 'Fit the Preview', '화면 맞추기', 'fullscreen', (v) => { v.stage.fit(); });
  op('view_zoom_ratio', 'Preview Zoom', '화면 확대', 'search', (v, p) => {
    const dpr = v.stage.over.ownerDocument.defaultView?.devicePixelRatio || 1;
    Object.assign(v.state, { previewZoom: Math.max(0.01, p.ratio) / dpr, previewPan: [0, 0] });
    v.refresh();
  }, [{ name: 'ratio', en: 'Ratio', ko: '배율', type: 'number', def: 1, min: 0.01, max: 64, step: 0.5 }]);
  op('view_ghost_border', 'Draw the Overlay Rectangle', '겹쳐 볼 부분 그리기', 'overlay', (v, p) => {
    if (p.wait_for_input && p.xmin === p.xmax) { v.stage.border(); return; }
    const b = v.stage.shares(p);
    Object.assign(v.state, { overlay: 'RECTANGLE', overlayL: b.xmin, overlayR: b.xmax, overlayB: b.ymin, overlayT: b.ymax });
    v.refresh();
  }, [int('xmin'), int('xmax'), int('ymin'), int('ymax'), { name: 'wait_for_input', type: 'bool', def: true, hidden: true }]);
  op('sample', 'Sample Color', '색 재기', 'eyedropper', (v, p) => {
    if (!p.position) { v.stage.sampler(p.size); return undefined; }
    const c = v.stage.sampleAt(...p.position, p.size);
    if (!c) return 'CANCELLED';
    app.sampledColor = c;
    setTimeout(() => app.status(v.stage.sampleText(c)));
    return undefined;
  }, [int('size', 1), { name: 'position', type: 'vec3', def: null, hidden: true }]);
}
