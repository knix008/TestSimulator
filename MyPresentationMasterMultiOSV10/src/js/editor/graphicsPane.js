// Task Pane › Graphics (package fillline): Graphics Fill, Graphics Outline (+ width), Graphics Styles,
// Convert to Shape and Reset Graphic for SVG pictures.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { resolveColor } from '../core/model.js';
import { h, row, numField, ibtn, colorButton } from './controls.js';
import { popover } from './dialogs.js';
import { ensureFlStyles } from './flStyles.js';
import { isSvgPicture, graphicsFill, graphicsOutline, applyGraphicsStyle, resetGraphic, convertToShape, GRAPHICS_STYLES } from './graphicsSvg.js';

/** Graphics Styles gallery popover. */
export function graphicsStylesGallery(anchor) {
  ensureFlStyles(anchor.ownerDocument);
  const theme = store.doc.theme;
  const box = h('div', { class: 'fl-cpop', style: 'width:270px' });
  box.dataset.testid = 'fl-graphics-styles';
  box.appendChild(h('div', { class: 'fl-head', text: t('fl.graphicsStyles') }));
  const g = h('div', { class: 'fl-gal', style: 'grid-template-columns:repeat(7,1fr)' });
  for (const s of GRAPHICS_STYLES) {
    const f = resolveColor(s.fill, theme), o = s.outline === 'none' ? 'none' : resolveColor(s.outline, theme);
    const b = h('button', { type: 'button', title: s.id, html: `<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M4 18 L12 4 L20 18 Z" fill="${f}" stroke="${o}" stroke-width="${o === 'none' ? 0 : 1.6}"/><circle cx="16" cy="15" r="4" fill="${f}" stroke="${o}" stroke-width="${o === 'none' ? 0 : 1.6}"/></svg>` });
    b.dataset.style = s.id;
    b.addEventListener('click', () => { applyGraphicsStyle(s.id); p.close(); });
    g.appendChild(b);
  }
  box.appendChild(g);
  const p = popover(anchor, box);
  return p;
}

export function graphicsSection(e, section) {
  if (!isSvgPicture(e)) return null;
  const g = e.graphic || {};
  const fb = colorButton(g.fill || null, (v) => graphicsFill(v));
  fb.dataset.testid = 'fl-graphics-fill';
  const ob = colorButton(g.outline && g.outline !== 'none' ? g.outline : null, (v) => graphicsOutline(v, g.outlineWidth ?? 1.5));
  ob.dataset.testid = 'fl-graphics-outline';
  const s = section(t('fl.graphics'), 'flGraphicsStyles',
    row(t('fl.graphicsFill'), fb),
    row(t('fl.graphicsOutline'), ob),
    row(t('i.width'), numField(g.outlineWidth ?? 1.5, { min: 0, max: 40, step: 0.5, decimals: 1, unit: 'px', onChange: (v) => graphicsOutline(g.outline && g.outline !== 'none' ? g.outline : 'theme:text', v) })),
    row(t('fl.graphicsStyles'), ibtn('flGraphicsStyles', t('fl.presets'), (ev) => graphicsStylesGallery(ev.currentTarget))),
    row('', ibtn('flConvertShape', t('cmd.convertToShape'), () => convertToShape()), ibtn('flGraphicsReset', t('fl.graphicsReset'), () => resetGraphic())),
  );
  s.dataset.testid = 'fl-graphics-section';
  return s;
}
