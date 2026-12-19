// The right panel: the selected program.
//   head      icon, name, versions, kind, repository folder (link) and the action buttons (same size, one grid)
//   상태       installed version / method / location, repository version, last change, last build, the running job
//   업데이트    자동 업데이트 off · 알림 · 자동 설치, quiet installer for automatic updates
//   제거       delete the user data when uninstalling (per program), the data folders (found + added by hand)
//   빌드       the steps and tools of the build, a custom build command and output pattern, the source folder
//   기타       favourite, hidden
// Every change goes through onSettings(patch) (App keeps an undo stack of them).
import React, { useEffect, useState } from 'react';
import { t, useLanguage, locale, jobTitle } from '../lib/i18n';
import { Icon } from './Icons';
import { AppIcon } from './AppIcon';
import { Badges } from './AppViews';
import { CollapseButton } from './PanelRail';
import { KIND_ICON } from './Toolbar';

const size = (n) => {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`;
};
const when = (ms) => (ms ? new Date(ms).toLocaleString(locale()) : '—');
const day = (ms) => (ms ? new Date(ms).toLocaleDateString(locale()) : '?');

function Section({ icon, title, children }) {
  return (
    <section className="props-sec">
      <h3><Icon name={icon} size={14} />{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children, title }) {
  return <div className="props-row" title={title}><span className="props-k">{label}</span><span className="props-v">{children}</span></div>;
}

function TextSetting({ value, placeholder, onCommit, mono = true }) {
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  const commit = () => { if ((v || '') !== (value || '')) onCommit(v.trim()); };
  return <input type="text" className={mono ? 'mono' : ''} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } if (e.key === 'Escape') { setV(value || ''); } }} />;
}

export function PropertiesPanel({ detail, app, width, onAction, onSettings }) {
  useLanguage();
  const [newPath, setNewPath] = useState('');
  const head = (
    <div className="sb-head">
      <span className="panel-title"><Icon name="properties" size={16} />{t('panel_right')}</span>
      <span className="spacer" />
      <CollapseButton side="right" onClick={() => onAction('panel:right')} />
    </div>
  );
  if (!app) return <div className="props" style={{ width }}>{head}<div className="sb-empty"><Icon name="package" size={32} /><p>{t('p_none')}</p></div></div>;
  const d = detail && detail.id === app.id ? detail : null;
  const s = app.settings || {};
  const inst = app.installed;
  const busy = !!app.job;
  const custom = (s.dataPaths || []);
  const methodLabel = inst ? (t(`meth_${inst.method}`) || inst.method) : '';
  const act = (id) => onAction({ id, app });
  return (
    <div className="props" style={{ width }}>
      {head}
      <div className="props-body">
        <div className="props-head">
          <AppIcon app={app} size={56} />
          <div className="props-title">
            <div className="props-name">{app.name}</div>
            <div className="card-meta"><Icon name={KIND_ICON[app.kind] || 'package'} size={12} />{app.kindLabel || app.kind}{app.version ? <span className="muted">v{app.version}</span> : null}</div>
            <button className="link-btn ellipsis" title={app.repoUrl} onClick={() => onAction({ id: 'openUrl', url: app.repoUrl })}><Icon name="github" size={12} /><span className="link-text">{app.sourceName}{app.path ? ` / ${app.path}` : ''}</span></button>
          </div>
        </div>
        <Badges app={app} />
        {app.description && <p className="props-desc">{app.description}</p>}
        <div className="props-actions">
          {inst && !app.update
            ? <button className="btn" disabled={busy || !app.supported} onClick={() => act('reinstall')}><Icon name="packageDown" size={15} />{t('reinstall')}</button>
            : <button className={`btn ${app.update || !inst ? 'primary' : ''}`} disabled={busy || !app.supported || !app.buildable} onClick={() => act(app.update ? 'update' : 'install')}><Icon name={app.update ? 'update' : 'packageDown'} size={15} />{app.update ? t('update') : t('install')}</button>}
          <button className="btn" disabled={!inst} onClick={() => act('launch')}><Icon name="play" size={15} />{t('launch')}</button>
          <button className="btn" disabled={busy || !app.supported || !app.buildable} onClick={() => act('build')}><Icon name="hammer" size={15} />{t('build_only')}</button>
          {busy
            ? <button className="btn danger" onClick={() => act('cancelJob')}><Icon name="stop" size={15} />{t('cancel_job')}</button>
            : <button className="btn" disabled={!inst} onClick={() => act('uninstall')}><Icon name="uninstall" size={15} />{t('uninstall_btn')}</button>}
        </div>
        {app.job && (
          <div className="props-job" onClick={() => onAction('showJobs')}>
            <div className="row"><span className="inst-spinner" /><b className="ellipsis">{jobTitle(app.job)}</b></div>
            <div className="job-stages">
              {(app.job.stages || []).map((st) => <span key={st.id} className={`stage ${st.status}`}>{t(`st_${st.id}`)}</span>)}
            </div>
            {app.job.userStep && <div className="user-step"><Icon name="warning" size={14} />{t(`user_${app.job.userStep.replace('-', '_')}`)}</div>}
            {app.job.progress && app.job.progress.text && <div className="muted small ellipsis">{app.job.progress.text}</div>}
          </div>
        )}
        {app.lastError && !app.job && <div className="props-error"><Icon name="warning" size={14} />{app.lastError}</div>}

        <Section icon="info" title={t('p_status')}>
          <Row label={t('p_installed')}>{inst ? `${inst.version ? `v${inst.version}` : '✓'} ${inst.byLauncher ? '' : t('p_installed_outside')}` : t('p_not_installed')}</Row>
          {inst && <Row label={t('p_method')}>{methodLabel}</Row>}
          {inst && (inst.location || inst.exe) && <Row label={t('p_location')} title={inst.exe || inst.location}><button className="link-btn ellipsis" onClick={() => act('openInstallDir')}><Icon name="folderOpen" size={12} /><span className="link-text">{inst.location || inst.exe}</span></button></Row>}
          {inst && app.compare && (
            <Row label={t('cmp_title')} title={t(`cmp_by_${app.compare.by || 'version'}`)}>
              <span className={`cmp-text cmp-${app.compare.state}`}>{t(`cmp_${app.compare.state}`)}</span>
              <span className="muted small"> · {app.compare.by === 'commit'
                ? `${app.compare.installedCommit || '?'} → ${app.compare.repoCommit || '?'}`
                : app.compare.by === 'date'
                  ? t('cmp_dates', { installed: day(app.compare.installedAt), changed: day(app.compare.changedAt) })
                  : `v${app.compare.installedVersion || '?'} / v${app.compare.repoVersion || '?'}`}</span>
            </Row>
          )}
          <Row label={t('p_repo_version')}>{app.version ? `v${app.version}` : '—'}{app.treeSha ? <span className="muted mono"> · {app.treeSha.slice(0, 7)}</span> : null}</Row>
          {app.changedAt > 0 && <Row label={t('p_changed')}>{when(app.changedAt)}</Row>}
          {app.build && <Row label={t('p_build')}>{when(app.build.at)}</Row>}
          <Row label="OS">{(app.os || []).map((o) => t(`os_${o}`)).join(' · ') || '—'}{app.windowsOnly ? ` (${app.windowsOnly})` : ''}</Row>
          {app.note && <Row label={t('p_note')}>{app.note}</Row>}
        </Section>

        <Section icon="update" title={t('p_updates')}>
          <div className="props-label">{t('p_auto_update')}</div>
          <div className="seg-grid three">
            {[['off', 'bell', 'au_off'], ['notify', 'bell', 'au_notify'], ['auto', 'update', 'au_auto']].map(([id, icon, label]) => (
              <button key={id} className={`seg ${s.autoUpdate === id ? 'on' : ''}`} onClick={() => onSettings({ autoUpdate: id })}><Icon name={id === 'off' ? 'close' : icon} size={14} />{t(label)}</button>
            ))}
          </div>
          <label className="check"><input type="checkbox" checked={!!s.silentUpdate} onChange={(e) => onSettings({ silentUpdate: e.target.checked })} />{t('p_silent')}</label>
        </Section>

        <Section icon="database" title={t('p_uninstall')}>
          <label className="check strong"><input type="checkbox" checked={!!s.removeUserData} onChange={(e) => onSettings({ removeUserData: e.target.checked })} />{t('p_remove_data')}</label>
          <div className="props-label">{t('p_data_paths')}</div>
          <div className="path-list">
            {d && !d.dataPaths.length && <div className="muted small">{t('p_data_none')}</div>}
            {(d ? d.dataPaths : []).map((p) => (
              <div key={p.path} className={`path-item ${p.exists ? '' : 'absent'} ${p.safe ? '' : 'unsafe'}`} title={p.path}>
                <Icon name={p.safe ? 'folder' : 'shield'} size={14} />
                <span className="ellipsis mono">{p.path}</span>
                <span className="muted small path-size">{!p.safe ? t('p_unsafe') : p.exists ? size(p.size) || t('p_exists') : t('p_missing')}</span>
                {custom.includes(p.path) && <button className="icon-btn" title={t('remove')} onClick={() => onSettings({ dataPaths: custom.filter((x) => x !== p.path) })}><Icon name="close" size={12} /></button>}
              </div>
            ))}
          </div>
          <div className="row path-add">
            <input type="text" className="mono" value={newPath} placeholder={t('p_path_ph')} onChange={(e) => setNewPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && newPath.trim()) { onSettings({ dataPaths: [...custom, newPath.trim()] }); setNewPath(''); } }} />
            <button className="btn small-btn" disabled={!newPath.trim()} onClick={() => { onSettings({ dataPaths: [...custom, newPath.trim()] }); setNewPath(''); }}><Icon name="plus" size={13} />{t('add')}</button>
          </div>
        </Section>

        <Section icon="hammer" title={t('p_build_sec')}>
          {d && d.recipe && (
            <>
              <div className="props-label">{t('p_steps')}</div>
              <ol className="steps">{d.recipe.steps.map((x, i) => <li key={i} className="mono">{x}</li>)}</ol>
              <div className="props-label">{t('p_tools')}</div>
              <div className="chips">{d.recipe.tools.map((x) => <span key={x} className="chip"><Icon name="wrench" size={11} />{x}</span>)}</div>
            </>
          )}
          <div className="props-label">{t('p_build_cmd')}</div>
          <TextSetting value={s.buildCommand} placeholder="npm ci && npm run build:win" onCommit={(v) => onSettings({ buildCommand: v })} />
          <div className="props-label">{t('p_artifact')}</div>
          <TextSetting value={s.artifact} placeholder="release/*.exe" onCommit={(v) => onSettings({ artifact: v })} />
          {d && <Row label={t('p_source_dir')} title={d.sourceDir}><button className="link-btn ellipsis" onClick={() => act('openSourceDir')}><Icon name="folderOpen" size={12} /><span className="link-text">{d.sourceDir}</span></button>{d.sourceSize ? <span className="muted small"> {size(d.sourceSize)}</span> : null}</Row>}
        </Section>

        <Section icon="moreH" title={t('p_other')}>
          <label className="check"><input type="checkbox" checked={!!s.favorite} onChange={(e) => onSettings({ favorite: e.target.checked })} />{t('p_fav')}</label>
          <label className="check"><input type="checkbox" checked={!!s.hidden} onChange={(e) => onSettings({ hidden: e.target.checked })} />{t('p_hidden')}</label>
        </Section>
      </div>
    </div>
  );
}

export default PropertiesPanel;
