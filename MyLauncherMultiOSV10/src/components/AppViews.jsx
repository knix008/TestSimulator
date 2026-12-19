// The centre of the window: the programs of the chosen view — all, new, installed, updates, favourites, jobs —
// as large icons, tiles, rows or a table, at the size of the slider (ViewOptions). Every view has all four ways
// and remembers its own. The Updates view adds the version step, the automatic update and 모두 업데이트.
// A click selects (the properties panel shows it); double-click or Enter runs an installed program; the context
// menu comes from App (menuFor).
import React, { useState } from 'react';
import { t, useLanguage, locale } from '../lib/i18n';
import { Icon } from './Icons';
import { AppIcon } from './AppIcon';
import { ContextMenu } from './ContextMenu';
import { KIND_ICON } from './Toolbar';
import { appTooltip } from '../lib/apptip';
import { ViewOptions, viewLayout, viewSize } from './ViewOptions';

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

/** The installed version → the repository's, as one line. */
function VersionStep({ app }) {
  return <>{app.installed && app.installed.version ? `v${app.installed.version}` : '—'} → {app.version ? `v${app.version}` : (app.treeSha || '').slice(0, 7)}</>;
}

/** What one would do next with the program: update, run or install it. */
function NextButton({ app, small, onAction }) {
  const [id, icon, label] = app.update ? ['update', 'update', 'update'] : app.installed ? ['launch', 'play', 'launch'] : ['install', 'packageDown', 'install'];
  const off = id === 'launch' ? false : !!app.job || !app.supported || (id === 'install' && !app.buildable);
  return (
    <button className={`btn ${id === 'update' ? 'primary' : ''} ${small ? 'small-btn' : ''}`} disabled={off} onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onAction({ id, app }); }}><Icon name={icon} size={small ? 13 : 14} />{t(label)}</button>
  );
}

function Kind({ app, size = 12 }) {
  return <><Icon name={KIND_ICON[app.kind] || 'package'} size={size} /><span>{app.kindLabel || app.kind}</span></>;
}

const changedOn = (a) => { const at = (a.compare && a.compare.changedAt) || a.changedAt; return at ? new Date(at).toLocaleDateString(locale()) : ''; };
const autoText = (a) => t(a.settings.autoUpdate === 'auto' ? 'au_auto' : a.settings.autoUpdate === 'off' ? 'au_off' : 'au_notify');

export function AppList({ view, apps, selected, title, emptyText, emptyIcon = 'package', hint = '', extra, settings, onSetting, onAction, menuFor, refreshing }) {
  useLanguage();
  const [openMenu, menuEl] = useMenu(menuFor, onAction);
  const layout = viewLayout(settings, view).id;
  const size = viewSize(settings, view);
  const updates = view === 'updates';
  const run = (a) => onAction({ id: a.installed ? 'launch' : 'select', app: a });
  const item = (a, cls) => ({
    'data-app': a.id, title: appTooltip(a), tabIndex: 0, className: `${cls} ${selected === a.id ? 'selected' : ''} ${!a.supported ? 'dim' : ''}`,
    onClick: () => onAction({ id: 'select', app: a }), onDoubleClick: () => run(a), onContextMenu: (e) => openMenu(e, a),
    onKeyDown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) run(a); },
  });

  const icons = () => (
    <div className="tile-grid" style={{ '--tile': `${size + 24}px` }}>
      {apps.map((a) => (
        <div key={a.id} {...item(a, 'app-tile')}>
          <span className="tile-icon"><AppIcon app={a} size={size} />{a.update && !updates && <span className="tile-dot update" title={t('badge_update')} />}</span>
          <span className="tile-name">{a.name}</span>
          {view === 'installed' && <span className="tile-ver">{a.installed && a.installed.version ? `v${a.installed.version}` : ''}</span>}
          {view === 'installed' && a.compare && <span className={`tile-cmp cmp-${a.compare.state}`}>{t(`cmp_${a.compare.state}`)}</span>}
          <JobBar job={a.job} />
        </div>
      ))}
    </div>
  );

  const tiles = () => (
    <div className="card-grid" style={{ '--tile': `${size + 206}px` }}>
      {apps.map((a) => (
        <div key={a.id} {...item(a, 'app-card')}>
          <AppIcon app={a} size={size} />
          <div className="card-main">
            <div className="card-name ellipsis">{a.name}</div>
            <div className="card-meta">{updates ? <VersionStep app={a} /> : <><Kind app={a} />{a.version && <span className="muted">v{a.version}</span>}</>}</div>
            {!updates && <div className="card-path ellipsis">{a.path || '/'}</div>}
            {updates ? <NextButton app={a} small onAction={onAction} /> : <Badges app={a} short />}
          </div>
          {a.settings && a.settings.favorite && <Icon name="star" size={13} className="card-fav" />}
          <JobBar job={a.job} />
        </div>
      ))}
    </div>
  );

  const rows = () => (
    <div className="row-list">
      {apps.map((a) => (
        <div key={a.id} {...item(a, 'app-row')}>
          <AppIcon app={a} size={size} />
          <div className="row-main">
            <div className="card-name">{a.name}</div>
            {updates
              ? <div className="muted small"><VersionStep app={a} />{changedOn(a) ? ` · ${changedOn(a)}` : ''} · {a.path}</div>
              : <div className="muted small">{a.kindLabel || a.kind}{a.version ? ` · v${a.version}` : ''} · {a.path || '/'}</div>}
          </div>
          {updates ? <span className="pill row-auto">{autoText(a)}</span> : <Badges app={a} short />}
          <NextButton app={a} onAction={onAction} />
          <JobBar job={a.job} />
        </div>
      ))}
    </div>
  );

  // [class, heading, cell]
  const name = ['c-name', 'col_name', (a) => <><span className="ellipsis">{a.name}</span><JobBar job={a.job} /></>];
  const have = ['c-ver c-have', 'col_installed', (a) => (a.installed ? (a.installed.version ? `v${a.installed.version}` : '✓') : '')];
  const repo = ['c-ver', 'col_version', (a) => (a.version ? `v${a.version}` : (a.treeSha || '').slice(0, 7))];
  const folder = ['c-path', 'col_path', (a) => a.path || '/'];
  const act = ['c-act', '', (a) => <NextButton app={a} small onAction={onAction} />];
  const columns = updates
    ? [name, have, repo, ['c-date', 'col_changed', changedOn], ['c-auto', 'p_auto_update', autoText], folder, act]
    : [name, ['c-kind', 'col_kind', (a) => <span className="card-meta"><Kind app={a} size={13} /></span>], have, repo, ['c-status', 'col_status', (a) => <Badges app={{ ...a, installed: null }} />], folder, act];
  const table = () => (
    <div className="list-wrap">
      <table className="app-table">
        <thead><tr><th className="c-icon" style={{ width: size + 16 }} />{columns.map(([cls, label]) => <th key={cls} className={cls}>{label ? t(label) : ''}</th>)}</tr></thead>
        <tbody>
          {apps.map((a) => (
            <tr key={a.id} {...item(a, '')}>
              <td className="c-icon"><AppIcon app={a} size={size} /></td>
              {columns.map(([cls, , cell]) => <td key={cls} className={cls}>{cell(a)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="view" data-shown={layout}>
      <div className="view-head">
        <span className="view-title" title={hint || undefined}>{title}</span>
        <span className="view-count">{t('c_count', { n: apps.length })}</span>
        <span className="spacer" />
        <ViewOptions settings={settings} view={view} onSetting={onSetting} />
        {extra}
        <RefreshButton onAction={onAction} refreshing={refreshing} />
      </div>
      {!apps.length ? <div className="view-empty"><Icon name={emptyIcon} size={40} /><p>{emptyText}</p></div> : { icons, tiles, list: rows, details: table }[layout]()}
      {menuEl}
    </div>
  );
}
