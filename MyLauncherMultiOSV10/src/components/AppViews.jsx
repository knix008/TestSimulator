// The centre of the window.
//   Catalog    every program (or the new ones / favourites) as cards in a grid or rows of a list: icon, name,
//              kind, repository version, status badges (새 프로그램 · 설치됨 · 업데이트 · 진행 중 …) and the
//              progress of a running job.
//   Installed  the installed programs gathered as tiles; double-click runs one, right-click is its menu.
//   Updates    the programs with a newer version, each with its button, and 모두 업데이트.
// A click selects (the properties panel shows it); double-click runs an installed program; the context menu
// comes from App (menuFor).
import React, { useState } from 'react';
import { t, useLanguage, locale } from '../lib/i18n';
import { Icon } from './Icons';
import { AppIcon } from './AppIcon';
import { ContextMenu } from './ContextMenu';
import { KIND_ICON } from './Toolbar';
import { appTooltip } from '../lib/apptip';

const ago = (ms) => {
  if (!ms) return '';
  const d = Math.round((Date.now() - ms) / 60000);
  if (d < 60) return `${d}m`;
  if (d < 48 * 60) return `${Math.round(d / 60)}h`;
  return new Date(ms).toLocaleDateString(locale());
};

export function Badges({ app, short = false }) {
  const b = [];
  const j = app.job;
  if (j) b.push(<span key="job" className={`badge ${j.status === 'queued' ? 'queued' : 'running'}`}>{j.status === 'queued' ? t('badge_queued') : t('badge_running')}</span>);
  if (app.isNew) b.push(<span key="new" className="badge new"><Icon name="sparkle" size={11} />{t('badge_new')}</span>);
  if (app.update) b.push(<span key="up" className="badge update"><Icon name="update" size={11} />{t('badge_update')}</span>);
  if (app.installed && app.compare && app.compare.state !== 'update') b.push(<span key="cmp" className={`badge cmp-${app.compare.state}`} title={t('cmp_title')}><Icon name={app.compare.state === 'latest' ? 'check' : app.compare.state === 'newer' ? 'up' : 'help'} size={11} />{t(`cmp_${app.compare.state}`)}</span>);
  if (app.installed) b.push(<span key="in" className="badge installed"><Icon name="check" size={11} />{short ? '' : `${t('badge_installed')} `}{app.installed.version ? `v${app.installed.version}` : ''}</span>);
  if (!app.supported) b.push(<span key="os" className="badge muted">{t('badge_unsupported')}</span>);
  else if (!app.buildable && !app.installed) b.push(<span key="nb" className="badge muted" title={app.note}>{t('badge_not_buildable')}</span>);
  if (app.removed) b.push(<span key="rm" className="badge muted">{t('badge_removed')}</span>);
  if (app.settings && app.settings.hidden) b.push(<span key="hid" className="badge muted">{t('badge_hidden')}</span>);
  if (app.lastError && !j) b.push(<span key="err" className="badge failed" title={app.lastError}>{t('badge_failed')}</span>);
  return <span className="badges">{b}</span>;
}

function JobBar({ job }) {
  if (!job) return null;
  const v = job.progress && job.progress.value >= 0 ? job.progress.value : -1;
  return (
    <span className={`card-progress ${v < 0 ? 'indet' : ''}`} title={job.progress && job.progress.text}>
      <span style={v >= 0 ? { width: `${Math.round(v * 100)}%` } : undefined} />
    </span>
  );
}

function useMenu(menuFor, onAction) {
  const [menu, setMenu] = useState(null);
  const open = (e, app) => { e.preventDefault(); onAction({ id: 'select', app }); setMenu({ x: e.clientX, y: e.clientY, app }); };
  const el = menu && (
    <ContextMenu x={menu.x} y={menu.y} items={menuFor(menu.app)} onClose={() => setMenu(null)}
      onPick={(id) => { const app = menu.app; setMenu(null); onAction({ id, app }); }} />
  );
  return [open, el];
}

/** 새로 고침 at the right of a view's head: reads the repositories again and compares (in the background). */
export function RefreshButton({ onAction, refreshing }) {
  return (
    <button className="btn small-btn view-refresh" title={t('tip_refresh')} disabled={refreshing} onClick={() => onAction('refresh')}>
      <Icon name="refresh" size={13} className={refreshing ? 'spin' : ''} />{t('refresh')}
    </button>
  );
}

export function Catalog({ apps, layout, selected, onAction, menuFor, emptyText, title, extra, refreshing }) {
  useLanguage();
  const [openMenu, menuEl] = useMenu(menuFor, onAction);
  const pick = (app) => onAction({ id: 'select', app });
  const dbl = (app) => onAction({ id: app.installed ? 'launch' : 'select', app });
  return (
    <div className="view">
      <div className="view-head">
        <span className="view-title">{title}</span>
        <span className="view-count">{t('c_count', { n: apps.length })}</span>
        <span className="spacer" />
        {extra}
        <RefreshButton onAction={onAction} refreshing={refreshing} />
      </div>
      {!apps.length && <div className="view-empty"><Icon name="package" size={40} /><p>{emptyText}</p></div>}
      {apps.length > 0 && layout === 'grid' && (
        <div className="card-grid" role="listbox">
          {apps.map((a) => (
            <div key={a.id} role="option" aria-selected={selected === a.id} data-app={a.id} tabIndex={0} title={appTooltip(a)}
              className={`app-card ${selected === a.id ? 'selected' : ''} ${!a.supported ? 'dim' : ''}`}
              onClick={() => pick(a)} onDoubleClick={() => dbl(a)} onContextMenu={(e) => openMenu(e, a)}
              onKeyDown={(e) => { if (e.key === 'Enter') dbl(a); }}>
              <AppIcon app={a} size={44} />
              <div className="card-main">
                <div className="card-name ellipsis">{a.name}</div>
                <div className="card-meta">
                  <Icon name={KIND_ICON[a.kind] || 'package'} size={12} />
                  <span>{a.kindLabel || a.kind}</span>
                  {a.version && <span className="muted">v{a.version}</span>}
                </div>
                <div className="card-path ellipsis">{a.path || '/'}</div>
                <Badges app={a} short />
              </div>
              {a.settings && a.settings.favorite && <Icon name="star" size={13} className="card-fav" />}
              <JobBar job={a.job} />
            </div>
          ))}
        </div>
      )}
      {apps.length > 0 && layout === 'list' && (
        <div className="list-wrap">
          <table className="app-table">
            <thead><tr><th className="c-icon" /><th>{t('col_name')}</th><th>{t('col_kind')}</th><th>{t('col_version')}</th><th>{t('col_installed')}</th><th>{t('col_status')}</th><th>{t('col_path')}</th></tr></thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id} data-app={a.id} title={appTooltip(a)} className={`${selected === a.id ? 'selected' : ''} ${!a.supported ? 'dim' : ''}`} onClick={() => pick(a)} onDoubleClick={() => dbl(a)} onContextMenu={(e) => openMenu(e, a)}>
                  <td className="c-icon"><AppIcon app={a} size={22} /></td>
                  <td className="c-name"><span className="ellipsis">{a.name}</span>{a.job && <JobBar job={a.job} />}</td>
                  <td className="c-kind"><Icon name={KIND_ICON[a.kind] || 'package'} size={13} /> {a.kindLabel || a.kind}</td>
                  <td className="c-ver">{a.version ? `v${a.version}` : ''}</td>
                  <td className="c-ver">{a.installed ? (a.installed.version ? `v${a.installed.version}` : '✓') : ''}</td>
                  <td className="c-status"><Badges app={{ ...a, installed: null }} /></td>
                  <td className="c-path ellipsis">{a.path || '/'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {menuEl}
    </div>
  );
}

export function Installed({ apps, selected, onAction, menuFor, tileSize = 100, refreshing }) {
  useLanguage();
  const [openMenu, menuEl] = useMenu(menuFor, onAction);
  return (
    <div className="view">
      <div className="view-head">
        <span className="view-title">{t('v_installed')}</span>
        <span className="view-count">{t('c_count', { n: apps.length })}</span>
        <span className="spacer" />
        <span className="muted small">{t('installed_hint')}</span>
        <RefreshButton onAction={onAction} refreshing={refreshing} />
      </div>
      {!apps.length && <div className="view-empty"><Icon name="installed" size={40} /><p>{t('installed_empty')}</p></div>}
      <div className="tile-grid" style={{ '--tile': `${tileSize}px` }}>
        {apps.map((a) => (
          <div key={a.id} data-app={a.id} tabIndex={0} title={appTooltip(a)}
            className={`app-tile ${selected === a.id ? 'selected' : ''}`}
            onClick={() => onAction({ id: 'select', app: a })} onDoubleClick={() => onAction({ id: 'launch', app: a })} onContextMenu={(e) => openMenu(e, a)}
            onKeyDown={(e) => { if (e.key === 'Enter') onAction({ id: 'launch', app: a }); }}>
            <span className="tile-icon"><AppIcon app={a} size={Math.round(tileSize * 0.52)} />{a.update && <span className="tile-dot update" title={t('badge_update')} />}</span>
            <span className="tile-name">{a.name}</span>
            <span className="tile-ver">{a.installed && a.installed.version ? `v${a.installed.version}` : ''}</span>
            {a.compare && <span className={`tile-cmp cmp-${a.compare.state}`}>{t(`cmp_${a.compare.state}`)}</span>}
            <JobBar job={a.job} />
          </div>
        ))}
      </div>
      {menuEl}
    </div>
  );
}

export function Updates({ apps, selected, onAction, menuFor, refreshing }) {
  useLanguage();
  const [openMenu, menuEl] = useMenu(menuFor, onAction);
  return (
    <div className="view">
      <div className="view-head">
        <span className="view-title">{t('v_updates')}</span>
        <span className="view-count">{t('c_count', { n: apps.length })}</span>
        <span className="spacer" />
        {apps.length > 0 && <button className="btn primary small-btn" onClick={() => onAction('updateAll')}><Icon name="update" size={14} />{t('update_all')}</button>}
        <RefreshButton onAction={onAction} refreshing={refreshing} />
      </div>
      {!apps.length && <div className="view-empty"><Icon name="check" size={40} /><p>{t('updates_empty')}</p></div>}
      <div className="update-list">
        {apps.map((a) => (
          <div key={a.id} data-app={a.id} title={appTooltip(a)} className={`update-row ${selected === a.id ? 'selected' : ''}`} onClick={() => onAction({ id: 'select', app: a })} onContextMenu={(e) => openMenu(e, a)}>
            <AppIcon app={a} size={36} />
            <div className="update-main">
              <div className="card-name">{a.name}</div>
              <div className="muted small">
                {a.installed && a.installed.version ? `v${a.installed.version}` : '—'} → {a.version ? `v${a.version}` : (a.treeSha || '').slice(0, 7)}
                {a.changedAt ? ` · ${ago(a.changedAt)}` : ''} · {a.path}
              </div>
              <JobBar job={a.job} />
            </div>
            <span className="pill">{a.settings.autoUpdate === 'auto' ? t('au_auto') : a.settings.autoUpdate === 'off' ? t('au_off') : t('au_notify')}</span>
            <button className="btn primary" disabled={!!a.job || !a.supported} onClick={(e) => { e.stopPropagation(); onAction({ id: 'update', app: a }); }}><Icon name="update" size={14} /> {t('update')}</button>
          </div>
        ))}
      </div>
      {menuEl}
    </div>
  );
}
