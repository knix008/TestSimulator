// Settings (a window of its own on the desktop, fixed size; a dialog on the web). Tabs:
//   일반       language, work folder, folder for copied programs, keep sources, GitHub token
//   업데이트    check at start, interval (− n 분 +), defaults for new programs, quiet automatic updates, notices
//   빌드 도구    automatic tool installation, managed-first; every tool with its state (MyLauncher / system /
//              missing / too old), version and location, and Install / Reinstall / Delete (a job; its progress
//              shows in the row)
//   저장소      the registered repositories: scan again, remove, add
//   테마       40 themes as cards (dark / light)
import React, { useCallback, useEffect, useState } from 'react';
import { t, useLanguage, getLanguage, locale } from '../lib/i18n';
import { call, pickFolder, isDesktop, openPopup } from '../lib/backend';
import { StartScreenControls, StartScreenReset } from '../components/StartScreenControls';
import { THEMES, allThemes, themeById, baseColorsOf, setCustomThemes, CUSTOM_COLOR_KEYS } from '../themes';
import { Icon, Flag } from '../components/Icons';
import { Dialog } from './Dialogs';

const TABS = [
  ['general', 'settings', 'set_general'],
  ['start', 'home', 'set_start'],
  ['updates', 'update', 'set_updates'],
  ['tools', 'wrench', 'set_tools'],
  ['sources', 'github', 'set_sources'],
  ['theme', 'palette', 'set_theme'],
];

function Stepper({ value, min = 0, max = 1440, step = 5, unit, onChange }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, Math.round(Number(v) || 0))));
  return (
    <span className="stepper row">
      <button className="icon-btn step" disabled={value <= min} onClick={() => set(value - step)}><Icon name="minus" size={13} /></button>
      <span className="step-box"><input type="number" value={value} min={min} max={max} onChange={(e) => set(e.target.value)} /><span className="step-unit">{unit}</span></span>
      <button className="icon-btn step" disabled={value >= max} onClick={() => set(value + step)}><Icon name="plus" size={13} /></button>
    </span>
  );
}

function FolderField({ value, placeholder, onChange }) {
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  return (
    <span className="row folder-field">
      <input type="text" className="mono" value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== (value || '')) onChange(v.trim()); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      {isDesktop && <button className="btn small-btn" onClick={async () => { const p = await pickFolder(v || placeholder); if (p) { setV(p); onChange(p); } }}><Icon name="folderOpen" size={13} />{t('browse')}</button>}
      {v && <button className="icon-btn" title={t('set_default_folder')} onClick={() => { setV(''); onChange(''); }}><Icon name="close" size={13} /></button>}
    </span>
  );
}

function Check({ checked, onChange, label }) {
  return <label className="check"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}

const STATUS_CLASS = { managed: 'ok', system: 'ok', missing: 'bad', outdated: 'warn', unsupported: 'muted' };

function ToolsTab({ settings, onChange, info }) {
  const [tools, setTools] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async (refresh = false) => {
    try {
      const [list, js] = await Promise.all([call('tools.list', { refresh }), call('jobs.list')]);
      setTools(list);
      setJobs(js.filter((j) => j.toolId));
    } catch (err) { setError(err.message); }
  }, []);
  useEffect(() => { load(false); call('tools.usage').then(setUsage).catch(() => {}); }, [load]);
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued');
  useEffect(() => {
    if (!active.length) return undefined;
    const id = setInterval(async () => {
      const js = (await call('jobs.list').catch(() => [])).filter((j) => j.toolId);
      setJobs(js);
      if (!js.some((j) => j.status === 'running' || j.status === 'queued')) load(true);
    }, 1200);
    return () => clearInterval(id);
  }, [active.length, load]);
  const install = async (id) => { setError(''); try { await call('tools.install', { id }); setJobs((await call('jobs.list')).filter((j) => j.toolId)); } catch (err) { setError(err.message); } };
  const remove = async (id) => { setError(''); try { await call('tools.remove', { id }); load(true); } catch (err) { setError(err.message); } };
  const lastJob = (id) => jobs.find((j) => j.toolId === id);
  const lang = getLanguage();
  return (
    <div className="settings-tools">
      <fieldset className="settings-group">
        <legend>{t('set_tools')}</legend>
        <Check checked={settings.autoInstallTools !== false} onChange={(v) => onChange({ autoInstallTools: v })} label={t('set_auto_tools')} />
        <Check checked={settings.preferManagedTools !== false} onChange={(v) => { onChange({ preferManagedTools: v }); setTimeout(() => load(true), 300); }} label={t('set_prefer_managed')} />
        <div className="row tools-dir">
          <span className="muted">{t('set_tools_dir')}</span>
          <span className="mono ellipsis selectable" title={info && info.toolsDir}>{info && info.toolsDir}</span>
          {usage && usage.size > 0 && <span className="muted small">{(usage.size / 1048576).toFixed(0)} MB</span>}
          <span className="spacer" />
          {info && isDesktop && <button className="btn small-btn" onClick={() => call('os.reveal', { path: info.toolsDir })}><Icon name="folderOpen" size={13} /></button>}
          <button className="btn small-btn" onClick={() => load(true)}><Icon name="refresh" size={13} />{t('set_tools_refresh')}</button>
        </div>
      </fieldset>
      {error && <p className="danger small">{error}</p>}
      <div className="tools-table-wrap">
        <table className="tools-table">
          <thead><tr><th>{t('tool_col_tool')}</th><th>{t('tool_col_status')}</th><th>{t('tool_col_version')}</th><th>{t('tool_col_path')}</th><th /></tr></thead>
          <tbody>
            {!tools && <tr><td colSpan={5}><span className="inst-spinner" /></td></tr>}
            {(tools || []).map((tl) => {
              const j = lastJob(tl.id);
              const running = j && (j.status === 'running' || j.status === 'queued');
              return (
                <tr key={tl.id} data-tool={tl.id}>
                  <td className="tool-name">
                    <b>{tl.label}</b>{tl.admin && <span className="pill small" title={t('user_tool_admin')}><Icon name="shield" size={10} />{t('tool_admin')}</span>}
                    <div className="muted small">{tl.hint ? tl.hint[lang] || tl.hint.en : ''}</div>
                  </td>
                  <td><span className={`tool-status ${STATUS_CLASS[tl.status] || ''}`}>{running ? t('tool_installing') : t(`tool_${tl.status}`)}</span></td>
                  <td className="mono small">{tl.version || ''}</td>
                  <td className="mono small ellipsis tool-path" title={running ? (j.progress && j.progress.text) || '' : tl.path}>
                    {running ? <span className="row"><span className="inst-spinner" />{(j.progress && j.progress.text) || t(`st_${j.stage || 'download'}`)}</span> : (tl.path || '')}
                    {!running && j && j.status === 'failed' && <div className="danger small ellipsis" title={j.error}>{j.error}</div>}
                  </td>
                  <td><div className="tool-actions">
                    {running
                      ? <button className="btn small-btn" onClick={() => call('jobs.cancel', { id: j.id })}><Icon name="stop" size={13} />{t('cancel')}</button>
                      // A tool the system already has is installed here only where MyLauncher can keep its own copy.
                      : (tl.portable || tl.status === 'missing' || tl.status === 'outdated') && <button className={`btn small-btn ${tl.status === 'missing' || tl.status === 'outdated' ? 'primary' : ''}`} onClick={() => install(tl.id)}><Icon name="download" size={13} />{tl.status === 'managed' ? t('tool_reinstall') : t('tool_install')}</button>}
                    {tl.portable && (tl.status === 'managed' || tl.managedInstalled) && !running && <button className="btn small-btn" onClick={() => remove(tl.id)}><Icon name="trash" size={13} />{t('tool_remove')}</button>}
                  </div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SourcesTab() {
  const [sources, setSources] = useState([]);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = () => call('sources.list').then(setSources).catch((e) => setError(e.message));
  useEffect(() => { load(); const id = setInterval(load, 3000); return () => clearInterval(id); }, []);
  const add = async () => {
    if (!url.trim()) return;
    setBusy(true); setError('');
    try { await call('sources.add', { url: url.trim() }); setUrl(''); } catch (e) { setError(e.message); }
    setBusy(false);
    load();
  };
  return (
    <div className="settings-sources">
      <p className="muted small">{t('set_sources_hint')}</p>
      <div className="row">
        <input type="text" value={url} placeholder={t('add_url_ph')} disabled={busy} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="btn primary" disabled={busy || !url.trim()} onClick={add}>{busy ? <span className="inst-spinner" /> : <Icon name="plus" size={14} />} {t('add')}</button>
      </div>
      {busy && <div className="muted small">{t('add_busy')}</div>}
      {error && <p className="danger small">{error}</p>}
      <table className="tools-table">
        <thead><tr><th>{t('src_col_repo')}</th><th>{t('src_col_branch')}</th><th>{t('src_col_apps')}</th><th>{t('src_col_scan')}</th><th /></tr></thead>
        <tbody>
          {sources.map((s) => (
            <tr key={s.id}>
              <td><Icon name="github" size={13} /> <b>{s.owner}/{s.repo}</b>{s.root ? ` / ${s.root}` : ''}{s.lastError && <div className="danger small">{s.lastError}</div>}</td>
              <td className="mono small">{s.branch}</td>
              <td>{s.appCount}</td>
              <td className="small">{s.scanning ? <span className="inst-spinner" /> : s.lastScan ? new Date(s.lastScan).toLocaleString(locale()) : '—'}</td>
              <td><div className="tool-actions">
                <button className="btn small-btn" disabled={s.scanning} onClick={() => call('sources.scan', { id: s.id }).catch((e) => setError(e.message)).finally(load)}><Icon name="refresh" size={13} />{t('sb_rescan')}</button>
                <button className="btn small-btn" onClick={() => call('sources.remove', { id: s.id }).then(load)}><Icon name="trash" size={13} />{t('remove')}</button>
              </div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ThemeCard({ th, active, onClick }) {
  const lang = getLanguage();
  const k = th.tokens;
  const name = th.custom ? th.label : lang === 'ko' ? th.label : th.labelEn;
  return (
    <button className={`theme-card ${active ? 'active' : ''}`} style={{ background: k['--bg-panel'], color: k['--fg'], borderColor: k['--border'] }} title={name} onClick={onClick}>
      <span className="theme-sample" style={{ background: k['--bg'] }}>
        <span className="theme-bar" style={{ background: k['--bg-elev'] }}><span style={{ background: k['--accent'] }} /></span>
        <span className="theme-line short" style={{ background: k['--fg-muted'] }} />
      </span>
      <span className="theme-name">{th.custom ? '★ ' : ''}{name}</span>
    </button>
  );
}

// Labels of the base colours of a custom theme (themes.js CUSTOM_COLOR_KEYS).
const COLOR_LABEL = {
  bg: 'tc_bg', panel: 'tc_panel', raised: 'tc_raised', hover: 'tc_hover', active: 'tc_active', border: 'tc_border', borderStrong: 'tc_borderStrong',
  text: 'tc_text', textDim: 'tc_textDim', accent: 'tc_accent', accentStrong: 'tc_accentStrong', accentText: 'tc_accentText', folder: 'tc_folder', file: 'tc_file', danger: 'tc_danger',
};

function ColorField({ value, onChange }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const ok = (v) => /^#[0-9a-f]{6}$/i.test(v);
  return (
    <span className="color-field">
      <input type="color" value={ok(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value)} />
      <input type="text" className="mono" value={text} maxLength={7} onChange={(e) => { setText(e.target.value); if (ok(e.target.value)) onChange(e.target.value); }} onBlur={() => setText(value)} />
    </span>
  );
}

/** A colour as #rrggbb (the built-in themes use a few color-mix() values: they fall back to the panel colour). */
function hex6(v, fallback) { return /^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : fallback; }

function ThemeTab({ theme, customThemes, onChange }) {
  const custom = Array.isArray(customThemes) ? customThemes : [];
  const all = allThemes();
  const current = themeById(theme);
  const editing = custom.find((c) => c.id === theme) || null;
  const save = (list, patch = {}) => { setCustomThemes(list); onChange({ customThemes: list, ...patch }); };
  const create = () => {
    const base = baseColorsOf(current);
    const colors = Object.fromEntries(CUSTOM_COLOR_KEYS.map((k) => [k, hex6(base[k], hex6(base.panel, current.mode === 'dark' ? '#202020' : '#f0f0f0'))]));
    const n = custom.length + 1;
    const item = { id: `custom-${Date.now().toString(36)}`, label: `${t('tc_new_name')} ${n}`, mode: current.mode, colors };
    save([...custom, item], { theme: item.id });
  };
  const update = (patch) => save(custom.map((c) => (c.id === editing.id ? { ...c, ...patch, colors: { ...c.colors, ...(patch.colors || {}) } } : c)), { theme: editing.id });
  const remove = () => save(custom.filter((c) => c.id !== editing.id), { theme: 'midnight' });
  const group = (mode) => (
    <>
      <div className="settings-section theme-section">{t(mode === 'dark' ? 'set_theme_dark' : 'set_theme_light')}</div>
      <div className="theme-grid">
        {THEMES.filter((th) => th.mode === mode).map((th) => <ThemeCard key={th.id} th={th} active={theme === th.id} onClick={() => onChange({ theme: th.id })} />)}
      </div>
    </>
  );
  return (
    <div className="theme-tab">
      {group('dark')}
      {group('light')}
      <div className="settings-section theme-section row">
        <span>{t('tc_title')}</span>
        <span className="spacer" />
        <button className="btn small-btn" onClick={create} title={t('tc_new_tip', { name: getLanguage() === 'ko' || current.custom ? current.label : current.labelEn })}><Icon name="plus" size={13} />{t('tc_new')}</button>
      </div>
      <div className="theme-grid custom">
        {all.filter((th) => th.custom).map((th) => <ThemeCard key={th.id} th={th} active={theme === th.id} onClick={() => onChange({ theme: th.id })} />)}
        {!custom.length && <span className="muted small theme-empty">{t('tc_empty')}</span>}
      </div>
      {editing && (
        <div className="custom-theme">
          <div className="row custom-theme-head">
            <label className="muted">{t('tc_name')}</label>
            <input type="text" value={editing.label} maxLength={40} onChange={(e) => update({ label: e.target.value })} />
            <div className="seg-grid">
              <button className={`seg ${editing.mode !== 'light' ? 'on' : ''}`} onClick={() => update({ mode: 'dark' })}><Icon name="moon" size={13} />{t('tc_dark')}</button>
              <button className={`seg ${editing.mode === 'light' ? 'on' : ''}`} onClick={() => update({ mode: 'light' })}><Icon name="sun" size={13} />{t('tc_light')}</button>
            </div>
            <button className="btn small-btn" onClick={remove}><Icon name="trash" size={13} />{t('tc_delete')}</button>
          </div>
          <div className="custom-colors">
            {CUSTOM_COLOR_KEYS.map((k) => (
              <label key={k} className="custom-color">
                <span className="ellipsis">{t(COLOR_LABEL[k])}</span>
                <ColorField value={editing.colors[k] || '#000000'} onChange={(v) => update({ colors: { [k]: v } })} />
              </label>
            ))}
          </div>
        </div>
      )}
      {!editing && custom.length > 0 && <p className="muted small">{t('tc_pick')}</p>}
    </div>
  );
}

export function SettingsDialog({ settings, onChange, onClose, info, embedded = false, initialTab = '' }) {
  useLanguage();
  const [tab, setTab] = useState(initialTab && TABS.some((x) => x[0] === initialTab.split(':')[0]) ? initialTab.split(':')[0] : 'general');
  useEffect(() => { const id = (initialTab || '').split(':')[0]; if (id && TABS.some((x) => x[0] === id)) setTab(id); }, [initialTab]);
  const s = settings;
  return (
    <Dialog title={t('settings_title')} icon="settings" className="settings" onClose={onClose} width={1000} embedded={embedded}
      footer={!embedded ? <button className="btn primary" onClick={onClose}><Icon name="close" size={14} />{t('close')}</button> : null}>
      <div className="settings-tabs">
        {TABS.map(([id, icon, label]) => <button key={id} className={`settings-tab ${tab === id ? 'active' : ''}`} data-tab={id} onClick={() => setTab(id)}><Icon name={icon} size={14} /> {t(label)}</button>)}
      </div>
      <div className="settings-page">
        {tab === 'general' && (
          <div className="settings-col">
            <fieldset className="settings-group">
              <legend>{t('set_language')}</legend>
              <div className="seg-grid two">
                <button className={`seg ${s.language === 'ko' ? 'on' : ''}`} onClick={() => onChange({ language: 'ko' })}><Flag country="kr" width={20} />{t('set_lang_ko')}</button>
                <button className={`seg ${s.language === 'en' ? 'on' : ''}`} onClick={() => onChange({ language: 'en' })}><Flag country="gb" width={20} />{t('set_lang_en')}</button>
              </div>
            </fieldset>
            <fieldset className="settings-group">
              <legend>{t('set_workdir')}</legend>
              <FolderField value={s.workDir} placeholder={info ? info.workDir : ''} onChange={(v) => onChange({ workDir: v })} />
              <Check checked={s.keepSources !== false} onChange={(v) => onChange({ keepSources: v })} label={t('set_keep_sources')} />
            </fieldset>
            <fieldset className="settings-group">
              <legend>{t('set_installroot')}</legend>
              <FolderField value={s.installRoot} placeholder={info ? info.installRoot : ''} onChange={(v) => onChange({ installRoot: v })} />
            </fieldset>
            <fieldset className="settings-group">
              <legend>{t('set_token')}</legend>
              <input type="password" className="mono" value={s.githubToken || ''} placeholder={t('set_token_ph')} autoComplete="off" onChange={(e) => onChange({ githubToken: e.target.value.trim() })} />
            </fieldset>
          </div>
        )}
        {tab === 'start' && (
          <div className="settings-col settings-start-tab">
            <fieldset className="settings-group">
              <legend>{t('set_start_launch')}</legend>
              <Check checked={s.showStartOnLaunch !== false} onChange={(v) => onChange({ showStartOnLaunch: v })} label={t('start_show_always')} />
              <Check checked={s.askGuide !== false} onChange={(v) => onChange({ askGuide: v })} label={t('set_start_guide')} />
              <p className="muted small settings-hint">{t('set_start_guide_hint')}</p>
              <div><button className="btn small-btn" onClick={() => openPopup('help', '')}><Icon name="bookOpen" size={13} />{t('set_start_open_guide')}</button></div>
            </fieldset>
            <fieldset className="settings-group">
              <legend className="row">{t('start_background')}</legend>
              <div className="row"><span className="spacer" /><StartScreenReset onScreen={(p) => onChange({ startScreen: { ...(s.startScreen || {}), ...p } })} /></div>
              <StartScreenControls settings={s} reset={false} onScreen={(p) => onChange({ startScreen: { ...(s.startScreen || {}), ...p } })} />
            </fieldset>
          </div>
        )}
        {tab === 'updates' && (
          <div className="settings-col">
            <fieldset className="settings-group">
              <legend>{t('set_updates')}</legend>
              <Check checked={s.checkOnStart !== false} onChange={(v) => onChange({ checkOnStart: v })} label={t('set_check_start')} />
              <div className="row interval-row">
                <span>{t('set_interval')}</span>
                <Stepper value={Number(s.checkInterval) || 0} min={0} max={1440} step={15} unit={t('set_minutes')} onChange={(v) => onChange({ checkInterval: v })} />
                <span className="muted small">{t('set_interval_off')}</span>
              </div>
              <Check checked={s.notifyNewApps !== false} onChange={(v) => onChange({ notifyNewApps: v })} label={t('set_notify_new')} />
              <Check checked={!!s.silentUpdates} onChange={(v) => onChange({ silentUpdates: v })} label={t('set_silent')} />
            </fieldset>
            <fieldset className="settings-group">
              <legend>{t('set_default_au')}</legend>
              <div className="seg-grid three">
                {[['off', 'close', 'au_off'], ['notify', 'bell', 'au_notify'], ['auto', 'update', 'au_auto']].map(([id, icon, label]) => (
                  <button key={id} className={`seg ${s.defaultAutoUpdate === id ? 'on' : ''}`} onClick={() => onChange({ defaultAutoUpdate: id })}><Icon name={icon} size={14} />{t(label)}</button>
                ))}
              </div>
              <Check checked={!!s.defaultRemoveUserData} onChange={(v) => onChange({ defaultRemoveUserData: v })} label={t('set_default_rm')} />
            </fieldset>
          </div>
        )}
        {tab === 'tools' && <ToolsTab settings={s} onChange={onChange} info={info} />}
        {tab === 'sources' && <SourcesTab />}
        {tab === 'theme' && <ThemeTab theme={s.theme} customThemes={s.customThemes} onChange={onChange} />}
      </div>
    </Dialog>
  );
}

export default SettingsDialog;
