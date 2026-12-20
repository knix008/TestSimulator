// Node operators that need the editor or the last render: the view, the backdrop, and working the compositor out again.
import { register } from '../core/ops.js';
import { given, num } from '../core/opprops.js';
import { spaceOf } from '../core/treespace.js';
import { recomposite } from './render.js';
import { t } from './i18n.js';

export function registerNodeUI(app) {
  const { ctx } = app;
  ctx.nodeColorPresets = Array.isArray(app.settings?.nodeColors) ? app.settings.nodeColors : [];
  ctx.keepNodeColors = (list) => { app.settings.nodeColors = list; app.saveSettings?.(); };
  const view = () => ctx.nodeSpace?.view;
  const back = () => ctx.nodeSpace?.backdrop;
  const shown = () => Boolean(back()?.place());
  const op = (id, en, ko, icon, key, poll, exec, props = []) => register({ id: `node.${id}`, en, ko, icon, key, undo: false, poll, props, exec: (c, p) => (exec(p, c) === false ? 'CANCELLED' : undefined) });
  const tree = () => Boolean(view() && spaceOf(ctx));
  op('view_all', 'Frame All', '전체 맞춤', 'fullscreen', 'Home', tree, () => view()('all'));
  op('view_selected', 'Frame Selected', '선택 맞춤', 'tool-select', 'Num .', tree, () => view()('selected'));
  op('backimage_fit', 'Fit Backdrop', '배경 그림 맞추기', 'backdrop', 'Alt+Home', shown, () => back().fit());
  op('backimage_zoom', 'Zoom Backdrop', '배경 그림 확대·축소', 'search', 'V', shown, (p) => back().zoomBy(p.factor), [num('factor', 'Factor', '배율', 1.2, 0, 10, 0.1)]);
  op('backimage_move', 'Move Backdrop', '배경 그림 이동', 'tool-move', 'Alt+MMB', shown, (p) => {
    const { state } = ctx.nodeSpace;
    if (p.x || p.y) { back().look({ backX: (state.backX ?? 0) + p.x, backY: (state.backY ?? 0) + p.y }); return true; }
    const was = [state.backX ?? 0, state.backY ?? 0];
    return ctx.nodeSpace.follow('move', (move) => { let go = null; return (e) => { go ??= back().mover(e); if (move) go(e); }; }, () => back().look({ backX: was[0], backY: was[1] }));
  }, [given('x', 0), given('y', 0)]);
  op('backimage_sample', 'Sample Backdrop', '배경 그림 색 읽기', 'eyedropper', 'Alt+LMB', shown, (p) => {
    if (p.position) return Boolean(back().say(p.position));
    return ctx.nodeSpace.follow('crosshair', () => (e) => back().say(back().at(e)));
  }, [given('position', null, 'vec')]);
  const again = async () => {
    const from = app.renderResult;
    const made = await recomposite(app.doc, from, app.images);
    if (app.renderResult === from) app.renderResult = made;
    app.invalidate();
  };
  /** The compositor over the passes of the last render, without rendering anew. */
  app.recomposite = () => { if (!app.renderResult?.raw || app.isRendering?.()) return false; again().catch((error) => app.status(error?.message ?? String(error), true)); return true; };
  op('read_viewlayers', 'Read View Layers', '뷰 레이어 읽기', 'render', 'Ctrl+R', () => Boolean(app.renderResult?.raw), () => app.recomposite());
  op('render_changed', 'Render Changed Layer', '바뀐 레이어 렌더', 'render', 'Z', () => Boolean(app.startRender) && !app.isRendering?.(), () => { app.startRender(); app.status(t('Rendering', '렌더링')); });
}
