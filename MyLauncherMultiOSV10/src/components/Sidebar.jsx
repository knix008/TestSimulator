// The left panel: the views (모든 프로그램 · 새 프로그램 · 설치됨 · 업데이트 · 즐겨찾기 · 작업) with their
// counts, then the repositories (click = only that repository's programs; right-click = scan again /
// open on GitHub / remove). Collapses to a rail (PanelRail) from its header or the title bar.
import React, { useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Icon } from './Icons';
import { ContextMenu } from './ContextMenu';
import { CollapseButton } from './PanelRail';

export const VIEWS = [
  { id: 'catalog', icon: 'apps', label: 'v_catalog', count: 'all' },
  { id: 'new', icon: 'sparkle', label: 'v_new', count: 'isNew', badge: true },
  { id: 'installed', icon: 'installed', label: 'v_installed', count: 'installed' },
  { id: 'updates', icon: 'update', label: 'v_updates', count: 'updates', badge: true },
  { id: 'favorites', icon: 'star', label: 'v_favorites', count: 'favorites' },
  { id: 'jobs', icon: 'hammer', label: 'v_jobs', count: 'jobs', badge: true },
];

export function Sidebar({ view, counts, sources, sourceFilter, onAction, width }) {
  useLanguage();
  const [menu, setMenu] = useState(null);
  return (
    <div className="sidebar" style={{ width }}>
      <div className="sb-head">
        <span className="panel-title"><Icon name="layers" size={16} />{t('sb_views')}</span>
        <span className="spacer" />
        <CollapseButton side="left" onClick={() => onAction('panel:left')} />
      </div>
      <div className="sb-body">
        <nav className="nav-list">
          {VIEWS.map((v) => {
            const n = counts[v.count] || 0;
            return (
              <button key={v.id} className={`nav-item ${view === v.id ? 'active' : ''}`} data-view={v.id} onClick={() => onAction(`view:${v.id}`)}>
                <Icon name={v.icon} size={16} />
                <span className="nav-label">{t(v.label)}</span>
                {n > 0 && <span className={`nav-count ${v.badge ? `badge ${v.id}` : ''}`}>{n}</span>}
              </button>
            );
          })}
        </nav>
        <div className="sb-section">
          <Icon name="github" size={16} /><span>{t('sb_sources')}</span>
          <span className="spacer" />
          <button className="icon-btn" title={t('sb_add_source')} onClick={() => onAction('addSource')}><Icon name="plus" size={14} /></button>
        </div>
        {!sources.length && (
          <div className="sb-empty">
            <p className="small">{t('sb_no_sources')}</p>
            <button className="btn primary" onClick={() => onAction('addSource')}><Icon name="github" size={14} /> {t('sb_add_source')}</button>
          </div>
        )}
        {sources.length > 0 && (
          <nav className="nav-list">
            <button className={`nav-item ${!sourceFilter ? 'active-soft' : ''}`} onClick={() => onAction({ id: 'sourceFilter', value: '' })}>
              <Icon name="layers" size={16} /><span className="nav-label">{t('sb_all_sources')}</span>
            </button>
            {sources.map((s) => (
              <button key={s.id} className={`nav-item source ${sourceFilter === s.id ? 'active-soft' : ''}`} data-source={s.id}
                title={`${s.url}${s.root ? `/tree/${s.branch}/${s.root}` : ''} (${s.branch})${s.lastError ? `\n${t('sb_scan_error', { msg: s.lastError })}` : ''}`}
                onClick={() => onAction({ id: 'sourceFilter', value: s.id })}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, source: s }); }}>
                <Icon name="github" size={16} />
                <span className="nav-label">
                  <span className="ellipsis">{s.owner}/{s.repo}{s.root ? `/${s.root}` : ''}</span>
                  <span className="nav-sub">{s.isDefault ? t('sb_default') + ' · ' : ''}{s.scanning ? t('sb_scanning') : s.lastError ? t('sb_scan_error', { msg: s.lastError }) : `${s.branch} · ${t('sb_apps', { n: s.appCount })}`}</span>
                </span>
                {s.scanning ? <span className="inst-spinner" /> : s.lastError ? <Icon name="warning" size={14} className="danger" /> : null}
              </button>
            ))}
          </nav>
        )}
      </div>
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
          items={[
            { id: 'rescan', label: t('sb_rescan'), icon: 'refresh' },
            { id: 'open', label: t('sb_open_repo'), icon: 'github' },
            { sep: true },
            { id: 'remove', label: t('sb_remove_source'), icon: 'trash' },
          ]}
          onPick={(id) => { const s = menu.source; setMenu(null); onAction({ id: `source:${id}`, source: s }); }} />
      )}
    </div>
  );
}

export default Sidebar;
