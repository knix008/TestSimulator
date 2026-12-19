// A collapsed side panel: a narrow rail with the expand button on top, then the
// panel's icon and its title written vertically. A click anywhere on it expands
// the panel again. Also the collapse button panels put at the right end of their header.
import React from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Icon } from './Icons';

export function PanelRail({ side, icon, title, onExpand }) {
  useLanguage();
  return (
    <div className={`panel-rail ${side}`} role="button" tabIndex={0} title={`${title} — ${t('panel_expand')}`} data-rail={side}
      onClick={onExpand} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onExpand(); } }}>
      <span className="panel-rail-btn" aria-label={t('panel_expand')}><Icon name={side === 'left' ? 'panelLeft' : 'panelRight'} size={20} /></span>
      <Icon name={icon} size={17} className="panel-rail-icon" />
      <span className="panel-rail-title">{title}</span>
    </div>
  );
}

/** The collapse button at the right end of a panel header. `side`: left · right · bottom; `collapsed` only for the bottom panel. */
export function CollapseButton({ side, collapsed = false, onClick }) {
  useLanguage();
  // The same picture as the panel's toggle on the title bar (MenuBar PanelToggles).
  const name = side === 'left' ? 'panelLeft' : side === 'right' ? 'panelRight' : 'panelBottom';
  const label = t(collapsed ? 'panel_expand' : 'panel_collapse');
  return <button type="button" className="icon-btn panel-collapse" data-collapse={side} title={label} aria-label={label} onClick={onClick}><Icon name={name} size={side === 'bottom' ? 18 : 20} /></button>;
}

export default PanelRail;
