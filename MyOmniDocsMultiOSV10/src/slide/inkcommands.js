// The Draw commands of the presentation (the sheet offers them too, see sheet/shapes.js): the pencil, the lasso,
// the action pen, Ink to shape, the drawing ruler, Ink replay and Ink to math. Each turns the drawing mode on with
// that tool or option (slideeditor.js setInk; the tools themselves are in ui/ink.js and inkdraw.js).
import { replaySlideInk } from './inkdraw.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);

export function inkPart(app, { ed, has, C }) {
  /** The drawing mode with these settings (it starts when it is off). */
  function inkWith(patch) {
    const e = ed();
    if (!e.ink) e.setInk(true);
    e.inkState = Object.assign(e.inkState ?? {}, typeof patch === 'function' ? patch(e.inkState) : patch);
    e.ink?.bar.draw();
    e.ink?.surface.refresh();
    app.refresh();
  }
  const inkTool = (tool) => () => has() && Boolean(ed().ink) && ed().inkState?.tool === tool;
  const hasInk = () => has() && Boolean(ed().slide?.elements.some((el) => el.type === 'ink'));

  /** An equation (TeX) as an equation object on the slide. */
  async function insertMath(e, tex) {
    const mathml = await app.core('texToMathml', { tex, display: true }).catch(() => '');
    const size = 28;
    const w = Math.min((e.pres?.width ?? 960) - 80, Math.max(120, tex.length * size * 0.42)); const h = size * 2.6;
    return e.insert({ type: 'math', w, h, math: { latex: tex, mathml, size } }, { label: 'equation' });
  }
  /** Ink to math: the equation window with its handwriting pad; Insert puts the equation on this slide (or sheet). */
  function inkToMath(arg) {
    const e = ed();
    const v = given(arg);
    if (v?.latex) return insertMath(e, v.latex);
    return app.openEquation?.({ pad: true, insert: (tex) => insertMath(e, tex) });
  }

  const commands = {
    'sl.inkPencil': C('inkgap.pencil', 'inkgapPencil', () => inkWith({ tool: 'pencil' }), { checked: inkTool('pencil') }),
    'sl.inkLasso': C('inkgap.lasso', 'inkgapLasso', () => inkWith({ tool: 'lasso' }), { checked: inkTool('lasso') }),
    'sl.inkActionPen': C('inkgap.actionPen', 'inkgapAction', () => inkWith({ tool: 'action' }), { checked: inkTool('action') }),
    'sl.inkToShape': C('inkgap.toShape', 'inkgapShape', () => inkWith((s) => ({ shapes: !s?.shapes, tool: ['pen', 'pencil'].includes(s?.tool) ? s.tool : 'pen' })), { checked: () => has() && Boolean(ed().ink) && Boolean(ed().inkState?.shapes) }),
    'sl.inkRuler': C('inkgap.ruler', 'inkgapRuler', () => inkWith((s) => ({ ruler: { ...(s?.ruler ?? { angle: 0 }), on: !s?.ruler?.on } })), { checked: () => has() && Boolean(ed().ink) && Boolean(ed().inkState?.ruler?.on) }),
    'sl.inkReplay': C('inkgap.replay', 'inkgapReplay', () => { if (!replaySlideInk(ed())) app.notify('info', t('ink.text.none')); }, { enabled: hasInk }),
    'sl.inkToMath': C('inkgap.toMath', 'inkgapMath', (arg) => inkToMath(arg)),
  };
  const menuIds = ['sl.ink', 'sl.inkPencil', 'sl.inkLasso', 'sl.inkActionPen', 'sep', 'sl.inkToShape', 'sl.inkToMath', 'sl.inkToText', 'sep', 'sl.inkRuler', 'sl.inkReplay'];
  return { commands, menuIds, hooks: { inkToMath: () => inkToMath() } };
}
