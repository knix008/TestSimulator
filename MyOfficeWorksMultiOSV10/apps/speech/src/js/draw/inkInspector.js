// Inspector (Format tab) sections of ink objects (package draw): pen kind, colour, thickness,
// effect and transparency of the selected ink, plus Ink Replay, Convert to Shape, Ink to Text /
// Math and the Replay animation.
import { t } from '../core/i18n.js';
import { h, section, row, select, seg, stepper, colorButton, ibtn, numField } from '../editor/controls.js';
import { run } from '../editor/commands.js';
import { INK_EFFECTS, inkScale } from './inkGeom.js';
import { restyleSelectedInk } from './drawMode.js';

export function inkSections(els) {
  const inks = els.filter((e) => e.type === 'ink');
  if (!inks.length) return [];
  const e = inks[0];
  const s0 = e.strokes[0] || { tool: 'pen', color: '#000000', width: 3, effect: 'none', opacity: 1 };
  const { sx, sy } = inkScale(e);
  const k = Math.sqrt(Math.abs(sx * sy)) || 1;
  const sec = section(t('draw.inkProps'), 'drawPen',
    row(t('draw.penKind'), seg([{ value: 'pen', icon: 'drawPen', title: t('draw.tool.pen') }, { value: 'pencil', icon: 'drawPencil', title: t('draw.tool.pencil') }, { value: 'highlighter', icon: 'drawHighlighter', title: t('draw.tool.highlighter') }], s0.tool, (v) => restyleSelectedInk({ tool: v }))),
    row(t('i.color'), colorButton(s0.color, (v) => restyleSelectedInk({ color: v || '#000000' }), { allowNone: false })),
    row(t('draw.thickness'), numField(Math.round(s0.width * k * 10) / 10, { min: 0.25, max: 60, step: 0.5, decimals: 1, unit: 'px', onChange: (v) => restyleSelectedInk({ width: v }) })),
    row(t('draw.effect'), select(INK_EFFECTS.map((x) => ({ value: x, label: t(`draw.fx.${x}`) })), s0.effect || 'none', (v) => restyleSelectedInk({ effect: v }))),
    row(t('i.opacity'), stepper(Math.round((s0.opacity ?? 1) * 100), { min: 5, max: 100, unit: '%', onChange: (v, { live }) => restyleSelectedInk({ opacity: v / 100, live }) })),
    row(t('draw.strokes'), h('span', { class: 'ink-count', text: String(inks.reduce((n, x) => n + x.strokes.length, 0)) })),
    h('div', { class: 'ibtn-row ink-actions' },
      ibtn('drawReplay', t('draw.replay'), () => run('drawReplay')),
      ibtn('drawToShape', t('draw.convertShape'), () => run('drawConvertShape')),
      ibtn('drawInkText', t('draw.inkToText'), () => run('drawInkToText')),
      ibtn('drawInkMath', t('draw.inkToMath'), () => run('drawInkToMath')),
      ibtn('drawReplayAnim', t('draw.addReplayAnim'), () => run('drawAddReplay'))));
  sec.classList.add('ink-sec');
  return [sec];
}
