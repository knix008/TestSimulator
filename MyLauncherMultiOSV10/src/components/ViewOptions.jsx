// The options of every view of the centre: how the programs are shown (큰 아이콘 · 타일 · 목록 · 자세히) and how
// large — a slider with − / + at its ends. Each view remembers its own way, and for each way its own size
// (settings.viewLayouts = { view: way }, settings.viewSizes = { view: { way: px } }).
import React from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Icon } from './Icons';

// size: the icon's side in px. `def` is the size until the slider is moved.
export const LAYOUTS = [
  { id: 'icons', icon: 'grid', label: 'ul_icons', min: 48, max: 256, step: 8, def: 96 },
  { id: 'tiles', icon: 'layoutTiles', label: 'ul_tiles', min: 32, max: 96, step: 4, def: 44 },
  { id: 'list', icon: 'list', label: 'ul_list', min: 24, max: 72, step: 4, def: 36 },
  { id: 'details', icon: 'layoutDetails', label: 'ul_details', min: 16, max: 48, step: 2, def: 24 },
];
const FIRST = { installed: 'icons', updates: 'list' };   // until another way is chosen; the other views: tiles

/** How `view` is shown: an entry of LAYOUTS. `settings.layout` is the choice of older versions (grid / list). */
export function viewLayout(settings, view) {
  const id = (settings.viewLayouts || {})[view] || FIRST[view] || (settings.layout === 'list' ? 'details' : 'tiles');
  return LAYOUTS.find((l) => l.id === id) || LAYOUTS[1];
}
export function viewSize(settings, view) {
  const l = viewLayout(settings, view);
  const v = Number(((settings.viewSizes || {})[view] || {})[l.id]) || l.def;
  return Math.max(l.min, Math.min(l.max, v));
}
/** The settings to save for a new way / size of `view`. */
export const layoutPatch = (settings, view, id) => ({ viewLayouts: { ...(settings.viewLayouts || {}), [view]: id } });
export const sizePatch = (settings, view, px) => ({ viewSizes: { ...(settings.viewSizes || {}), [view]: { ...((settings.viewSizes || {})[view] || {}), [viewLayout(settings, view).id]: px } } });

export function ViewOptions({ settings, view, onSetting }) {
  useLanguage();
  const l = viewLayout(settings, view);
  const size = viewSize(settings, view);
  const set = (v) => onSetting(sizePatch(settings, view, Math.max(l.min, Math.min(l.max, v))));
  return (
    <span className="view-options">
      <span className="vo-modes" role="radiogroup" aria-label={t('ul_title')}>
        {LAYOUTS.map((x) => (
          <button key={x.id} type="button" role="radio" aria-checked={x.id === l.id ? 'true' : 'false'} className={`vo-btn ${x.id === l.id ? 'on' : ''}`} data-layout={x.id}
            title={t(x.label)} aria-label={t(x.label)} onClick={() => onSetting(layoutPatch(settings, view, x.id))}><Icon name={x.icon} size={15} /></button>
        ))}
      </span>
      <span className="vo-size" title={t('ul_size')}>
        <button type="button" className="vo-btn" data-size="down" title={t('ul_smaller')} aria-label={t('ul_smaller')} disabled={size <= l.min} onClick={() => set(size - l.step)}><Icon name="minus" size={13} /></button>
        <input type="range" min={l.min} max={l.max} step={l.step} value={size} aria-label={t('ul_size')} onChange={(e) => set(Number(e.target.value))} />
        <button type="button" className="vo-btn" data-size="up" title={t('ul_larger')} aria-label={t('ul_larger')} disabled={size >= l.max} onClick={() => set(size + l.step)}><Icon name="plus" size={13} /></button>
      </span>
    </span>
  );
}

export default ViewOptions;
