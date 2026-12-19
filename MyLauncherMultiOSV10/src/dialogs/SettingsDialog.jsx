// Settings (a window of its own on the desktop; a dialog on the web), as tall as the open tab needs.
// Nothing is saved before 확인: the changes are a draft, of which the look (theme, language, start background) is
// shown at once everywhere. 취소, X and Esc put it back. 기본값으로 fills the draft with the defaults, so 취소 undoes
// that too. Installing tools and the repositories are actions: they happen at once. Tabs:
//   일반       language, work folder, folder for copied programs, keep sources, GitHub token
//   업데이트    check at start, interval (− n 분 +), defaults for new programs, quiet automatic updates, notices
//   빌드 도구    automatic tool installation, managed-first; every tool with its state (MyLauncher / system /
//              missing / too old), version and location, and Install / Reinstall / Delete (a job; its progress
//              shows in the row); install all that are missing, or reinstall them all
//   저장소      the registered repositories: scan again, remove, add
//   테마       40 themes as cards (dark / light)
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t, useLanguage, getLanguage, locale } from '../lib/i18n';
import { call, pickFolder, isDesktop, openPopup, fitWindowHeight } from '../lib/backend';
import { SETTINGS_DEFAULTS, PREVIEW_KEYS } from '../lib/settings-defaults';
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
  const install = async (list, reinstall = false) => {
    setError('');
    try {
      for (const tl of list) await call('tools.install', { id: tl.id, reinstall: reinstall && !absent(tl) });
      setJobs((await call('jobs.list')).filter((j) => j.toolId));
    } catch (err) { setError(err.message); }
  };
  const remove = async (id) => { setError(''); try { await call('tools.remove', { id }); load(true); } catch (err) { setError(err.message); } };
  const lastJob = (id) => jobs.find((j) => j.toolId === id);
  const absent = (tl) => tl.status === 'missing' || tl.status === 'outdated';
  const idle = (tools || []).filter((tl) => !active.some((j) => j.toolId === tl.id));
  const missing = idle.filter(absent);
  // "All" leaves a tool of the user's own (Node.js, Go … of the system) alone; its row offers MyLauncher's copy.
  const again = idle.filter((tl) => absent(tl) || tl.status === 'managed' || !tl.portable);
  const [asking, setAsking] = useState(false);
  const lang = getLanguage();
  return (
    <div className="settings-tools">
      <fieldset className="settings-group">
        <legend>{t('set_tools')}</legend>
        <Check checked={settings.autoInstallTools !== false} onChange={(v) => onChange({ autoInstallTools: v })} label={t('set_auto_tools')} />
        <Check checked={settings.preferManagedTools !== false} onChange={(v) => onChange({ preferManagedTools: v })} label={t('set_prefer_managed')} />
        <div className="row tools-dir">
          <span className="muted">{t('set_tools_dir')}</span>
          <span className="mono ellipsis selectable" title={info && info.toolsDir}>{info && info.toolsDir}</span>
          {usage && usage.size > 0 && <span className="muted small">{(usage.size / 1048576).toFixed(0)} MB</span>}
          <span className="spacer" />
          {info && isDesktop && <button className="btn small-btn" onClick={() => call('os.reveal', { path: info.toolsDir })}><Icon name="folderOpen" size={13} /></button>}
          <button className="btn small-btn" onClick={() => load(true)}><Icon name="refresh" size={13} />{t('set_tools_refresh')}</button>
        </div>
        <div className="row tools-all">
          {asking
            ? <><span className="tools-ask">{t('tool_all_ask', { names: again.map((x) => x.label).join(', ') })}</span>
              <button className="btn small-btn primary" data-act="reinstall-all-yes" onClick={() => { setAsking(false); install(again, true); }}><Icon name="update" size={13} />{t('tool_reinstall')}</button>
              <button className="btn small-btn" onClick={() => setAsking(false)}><Icon name="close" size={13} />{t('cancel')}</button></>
            : <><span className="muted small tools-ask">{t('tool_all_hint')}</span>
              <button className="btn small-btn" data-act="install-missing" disabled={!missing.length} onClick={() => install(missing)}><Icon name="download" size={13} />{t('tool_install_missing', { n: missing.length })}</button>
              <button className="btn small-btn" data-act="reinstall-all" disabled={!again.length} onClick={() => setAsking(true)}><Icon name="update" size={13} />{t('tool_reinstall_all')}</button></>}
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
                  <td className="mono small tool-path" title={running ? (j.progress && j.progress.text) || '' : tl.path}>
                    {running ? <span className="row"><span className="inst-spinner" />{(j.progress && j.progress.text) || t(`st_${j.stage || 'download'}`)}</span> : <div className="tool-path-text">{tl.path || ''}</div>}
                    {!running && j && j.status === 'failed' && <div className="danger small ellipsis" title={j.error}>{j.error}</div>}
                  </td>
                  <td><div className="tool-actions">
                    {running
                      ? <button className="btn small-btn" onClick={() => call('jobs.cancel', { id: j.id })}><Icon name="stop" size={13} />{t('cancel')}</button>
                      : absent(tl)
                        ? <button className="btn small-btn primary" onClick={() => install([tl])}><Icon name="download" size={13} />{t('tool_install')}</button>
                        : <button className="btn small-btn" title={t(tl.status === 'managed' ? 'tool_re_managed' : tl.portable ? 'tool_re_own' : 'tool_re_system')} onClick={() => install([tl], true)}><Icon name="update" size={13} />{t('tool_reinstall')}</button>}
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

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

/**
 * The draft of the settings. onPreview(patch) shows a change without saving it, onSave(patch) keeps it.
 * `before` remembers what the previewed values were, for 취소.
 */
function useDraft({ settings, onPreview, onSave }) {
  const [draft, setDraft] = useState({});
  const now = useRef({}), before = useRef({}), saved = useRef(settings);
  saved.current = settings;
  const change = (patch) => {
    const look = pick(patch, PREVIEW_KEYS);
    for (const k of Object.keys(look)) if (!(k in before.current)) before.current[k] = saved.current[k];
    now.current = { ...now.current, ...patch };
    setDraft(now.current);
    if (Object.keys(look).length) onPreview(look);
  };
  const clear = () => { now.current = {}; before.current = {}; setDraft({}); };
  const save = () => { const d = now.current; clear(); if (Object.keys(d).length) onSave(d); };
  const discard = () => { const b = before.current; clear(); if (Object.keys(b).length) onPreview(b, true); };
  return { values: { ...settings, ...draft }, change, save, discard };
}

/** In a window of its own: the window as tall as the tab (within the screen). On the web the dialog does that by CSS. */
function useFitHeight(embedded, page, content) {
  useLayoutEffect(() => {
    if (!embedded) return undefined;
    const fit = () => { if (page.current && content.current && page.current.clientHeight) fitWindowHeight(window.innerHeight - page.current.clientHeight + content.current.offsetHeight); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(content.current);
    return () => ro.disconnect();
  }, [embedded]);
}

export function SettingsDialog({ settings, onPreview, onSave, onClose, info, embedded = false, initialTab = '' }) {
  useLanguage();
  const { values: s, change: onChange, save, discard } = useDraft({ settings, onPreview, onSave });
  const page = useRef(null), content = useRef(null);
  useFitHeight(embedded, page, content);
  const ok = () => { save(); onClose(); };
  const cancel = () => { discard(); onClose(); };
  const last = useRef(null); last.current = { cancel, discard };
  useEffect(() => {
    if (!embedded) return undefined;
    const key = (e) => { if (e.key === 'Escape') last.current.cancel(); };
    const hiding = () => last.current.discard();   // closed by the system (Alt+F4, the task bar)
    window.addEventListener('keydown', key);
    window.addEventListener('popup:hiding', hiding);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('popup:hiding', hiding); };
  }, [embedded]);
  const [tab, setTab] = useState(initialTab && TABS.some((x) => x[0] === initialTab.split(':')[0]) ? initialTab.split(':')[0] : 'general');
  useEffect(() => { const id = (initialTab || '').split(':')[0]; if (id && TABS.some((x) => x[0] === id)) setTab(id); }, [initialTab]);
  return (
    <Dialog title={t('settings_title')} icon="settings" className="settings" onClose={cancel} width={900} embedded={embedded}
      footer={<>
        <button className="btn" data-act="settings-defaults" title={t('set_defaults_tip')} onClick={() => onChange(structuredClone(SETTINGS_DEFAULTS))}><Icon name="reset" size={14} />{t('set_defaults')}</button>
        <span className="spacer" />
        <button className="btn primary" data-act="settings-ok" onClick={ok}><Icon name="check" size={14} />{t('ok')}</button>
        <button className="btn" data-act="settings-cancel" onClick={cancel}><Icon name="close" size={14} />{t('cancel')}</button>
      </>}>
      <div className="settings-tabs">
        {TABS.map(([id, icon, label]) => <button key={id} className={`settings-tab ${tab === id ? 'active' : ''}`} data-tab={id} onClick={() => setTab(id)}><Icon name={icon} size={14} /> {t(label)}</button>)}
      </div>
      <div className="settings-page" ref={page}><div ref={content}>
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
      </div></div>
    </Dialog>
  );
}

export default SettingsDialog;
