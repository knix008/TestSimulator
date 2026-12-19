// The main window.
//
//   menu bar · icon toolbar
//   ┌ left panel ─┬ centre ─────────────────────────────┬ properties ┐
//   │ views       │ 모든 프로그램 / 새 프로그램 / 설치됨 /  │ the chosen │
//   │ repositories│ 업데이트 / 즐겨찾기 / 작업               │ program    │
//   │             ├─────────────────────────────────────┤            │
//   │             │ jobs + live log                     │            │
//   └ status bar ─┴─────────────────────────────────────┴────────────┘
//
// State comes from the service (core/api.js); the window long-polls events.poll and reloads what changed
// (apps · sources · jobs) and shows notices (new programs, updates, finished jobs, a step that needs the user).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { t, useLanguage, setLanguage, getLanguage, jobTitle } from './lib/i18n';
import {
  call, isDesktop, openPopup, warmPopups, sendSettingsPatch, onSettingsPatch, onCloseRequest, replyClose, openExternal,
  quitApp, requestAttention, setWindowTitle, syncWindowMinWidth,
} from './lib/backend';
import { applyTheme, nextThemeId, setCustomThemes } from './themes';
import { writePopupCache } from './lib/popup-cache';
import { keepStart, readStart } from './lib/start-cache';
import { iconsOf, putIcons } from './components/AppIcon';
import { MenuBar } from './components/MenuBar';
import { Icon } from './components/Icons';
import { Toolbar } from './components/Toolbar';
import { StatusBar } from './components/StatusBar';
import { Sidebar } from './components/Sidebar';
import { PanelRail } from './components/PanelRail';
import { AppList } from './components/AppViews';
import { LAYOUTS, viewLayout, layoutPatch } from './components/ViewOptions';
import { PropertiesPanel } from './components/PropertiesPanel';
import { JobsPanel } from './components/JobsPanel';
import { JobProgress } from './components/JobProgress';
import { StartPage, resetGuideAsk } from './components/StartPage';
import { AddSourceDialog, UninstallDialog, MessageDialog, ConfirmDialog, AboutDialog, Toasts } from './dialogs/Dialogs';
import { SettingsDialog } from './dialogs/SettingsDialog';

const ACTIVE = (j) => j && (j.status === 'running' || j.status === 'queued');

function useDebounced(fn, ms) {
  const timer = useRef(0);
  const fnRef = useRef(fn); fnRef.current = fn;
  return useCallback(() => { clearTimeout(timer.current); timer.current = setTimeout(() => fnRef.current(), ms); }, [ms]);
}

export default function App() {
  useLanguage();
  const [settings, setSettings] = useState(() => window.__MLA_SESSION__ || null);
  const [info, setInfo] = useState(null);
  const [apps, setApps] = useState([]);
  const [sources, setSources] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [status, setStatus] = useState({});
  const [detail, setDetail] = useState(null);
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [jobPick, setJobPick] = useState('');
  const [message, setMessage] = useState('');
  const [checking, setChecking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // The start screen: shown at launch unless turned off (its own check box), toggled by 시작 on the menu bar.
  const [startOpen, setStartOpen] = useState(() => { const b = window.__MLA_SESSION__; return !b || b.showStartOnLaunch !== false; });
  const undoRef = useRef([]);
  const redoRef = useRef([]);
  const [, setUndoTick] = useState(0);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const jobsRef = useRef([]);
  const searchRef = useRef(null);

  const s = settings || {};
  const selectedId = s.selected || '';
  const selected = apps.find((a) => a.id === selectedId) || null;

  // ── Loading ────────────────────────────────────────────
  const loadApps = useCallback(() => call('apps.list').then((list) => { setApps(list); setLoaded(true); }).catch(() => {}), []);
  const loadSources = useCallback(() => call('sources.list').then(setSources).catch(() => {}), []);
  const loadStatus = useCallback(() => call('status.get').then(setStatus).catch(() => {}), []);
  const loadDetail = useCallback((id) => { if (!id) { setDetail(null); return; } call('apps.get', { id }).then(setDetail).catch(() => setDetail(null)); }, []);
  const loadDetailSoon = useDebounced(() => loadDetail(settingsRef.current && settingsRef.current.selected), 250);
  const loadAppsSoon = useDebounced(loadApps, 150);

  const toast = useCallback((x) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev.slice(-4), { id, ...x }]);
    setTimeout(() => setToasts((prev) => prev.filter((y) => y.id !== id)), x.sticky ? 30000 : 9000);
  }, []);

  // The progress popup: a window of its own on the desktop, a dialog over the page on the web.
  const [progressJob, setProgressJob] = useState('');
  const showProgress = useCallback((id) => { if (!openPopup('progress', id)) setProgressJob(id); }, []);
  const jobsSeenRef = useRef(null);

  const loadJobs = useCallback(() => call('jobs.list').then((list) => {
    const prev = new Map(jobsRef.current.map((j) => [j.id, j]));
    // Every job that starts — from a button here, an automatic update or the settings window (a build tool) —
    // opens the progress popup once. Jobs that were already there when the window opened do not.
    // A queued job gets its popup when its turn comes (the one before it has closed its own by then).
    if (jobsSeenRef.current === null) jobsSeenRef.current = new Set(list.map((j) => j.id));
    const now = list.find((j) => j.status === 'running') || list.find((j) => j.status === 'queued' && !list.some((x) => x.status === 'running'));
    if (now && !jobsSeenRef.current.has(now.id)) { jobsSeenRef.current.add(now.id); showProgress(now.id); }
    for (const j of list) {
      const p = prev.get(j.id);
      if (!p) continue;
      if (j.userStep && j.userStep !== p.userStep) {
        toast({ level: 'warn', icon: 'warning', text: `${jobTitle(j)}:${t(`user_${j.userStep.replace('-', '_')}`)}`, sticky: true });
        requestAttention();
      }
      if (ACTIVE(p) && !ACTIVE(j)) {
        const name = j.subject || j.title.replace(/^\S+\s/, '');
        if (j.status === 'done' && j.action !== 'tool') {
          const key = { install: 't_installed', update: 't_updated', build: 't_built', uninstall: 't_uninstalled' }[j.action] || 't_installed';
          toast({ level: 'ok', text: t(key, { name }), actions: (j.action === 'install' || j.action === 'update') && j.appId ? [{ label: t('t_run'), icon: 'play', action: { id: 'launch', appId: j.appId } }] : [] });
        } else if (j.status === 'failed') {
          toast({ level: 'error', text: t('t_failed', { name, msg: j.error }), actions: [{ label: t('t_log'), icon: 'fileText', action: { id: 'showJob', jobId: j.id } }], sticky: true });
        }
      }
    }
    jobsRef.current = list;
    setJobs(list);
  }).catch(() => {}), [toast, showProgress]);

  // The last start's contents at once; the service's answer replaces them as soon as it is there.
  const loadedRef = useRef(false); loadedRef.current = loaded;
  useEffect(() => {
    let alive = true;
    readStart().then((c) => {
      if (!alive || !c || loadedRef.current) return;
      putIcons(c.icons);
      setSources((now) => (now.length ? now : c.sources));
      setApps((now) => (now.length ? now : c.apps));
    });
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (loaded) keepStart(() => ({ apps, sources, icons: iconsOf(apps) })); }, [loaded, apps, sources]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [session, appInfo] = await Promise.all([call('session.get'), call('app.info').catch(() => null)]);
      if (!alive) return;
      setLanguage(session.language);
      setCustomThemes(session.customThemes);
      applyTheme(session.theme);
      setSettings(session);
      if (!window.__MLA_SESSION__ && session.showStartOnLaunch === false) setStartOpen(false);
      setInfo(appInfo);
      await Promise.all([loadApps(), loadSources(), loadJobs(), loadStatus()]);
      if (session.selected) loadDetail(session.selected);
      warmPopups();
    })().catch((err) => setDialog({ kind: 'message', level: 'error', text: err.message }));
    setWindowTitle('MyLauncher');
    return () => { alive = false; };
  }, [loadApps, loadSources, loadJobs, loadStatus, loadDetail]);

  // Events from the service (long poll).
  useEffect(() => {
    let alive = true;
    let since = -1;
    (async () => {
      while (alive) {
        try {
          const r = await call('events.poll', { since: since < 0 ? 0 : since, wait: since < 0 ? 0 : 25000 });
          if (!alive) return;
          const first = since < 0;
          since = r.next;
          if (first) continue;   // events from before this window was opened
          const types = new Set(r.events.map((e) => e.type));
          if (types.has('apps') || types.has('jobs') || types.has('installed') || types.has('uninstalled')) { loadAppsSoon(); loadDetailSoon(); }
          if (types.has('sources') || types.has('apps')) loadSources();
          if (types.has('jobs')) loadJobs();
          if (types.has('checked') || types.has('sources') || types.has('inventory')) loadStatus();
          if (types.has('inventory')) loadAppsSoon();
          for (const e of r.events) {
            if (e.type === 'new-apps') toast({ level: 'info', icon: 'sparkle', text: t('t_new_apps', { n: e.names.length, names: e.names.slice(0, 4).join(', ') + (e.names.length > 4 ? ' …' : '') }), actions: [{ label: t('t_view'), icon: 'eye', action: 'view:new' }], sticky: true });
            if (e.type === 'updates') toast({ level: 'info', icon: 'update', text: t('t_updates', { n: e.names.length, names: e.names.slice(0, 4).join(', ') + (e.names.length > 4 ? ' …' : '') }), actions: [{ label: t('t_view'), icon: 'eye', action: 'view:updates' }], sticky: true });
            if (e.type === 'refresh') setRefreshing(!!e.running);
            if (e.type === 'checked') {
              setChecking(false);
              if (e.error) setMessage(t('t_check_err', { msg: e.error }));
            }
          }
        } catch { await new Promise((res) => setTimeout(res, 2000)); }
      }
    })();
    return () => { alive = false; };
  }, [loadAppsSoon, loadDetailSoon, loadSources, loadJobs, loadStatus, toast]);

  // Settings changed in the settings window.
  useEffect(() => onSettingsPatch((patch) => {
    if (patch.settingsTab) return;
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme || patch.customThemes !== undefined) applyTheme(patch.theme || (settingsRef.current || {}).theme);
    if (patch.language) setLanguage(patch.language);
    if (patch.checkInterval !== undefined) loadStatus();
    if (patch.askGuide === true) resetGuideAsk();
  }), [loadStatus]);

  useEffect(() => { if (settings && info) writePopupCache(settings, info); }, [settings, info]);

  // A popup window that could not be made: the same content as a dialog in this window.
  useEffect(() => {
    const on = (e) => {
      const { kind, tab } = e.detail;
      if (kind === 'progress') setProgressJob(tab);
      else if (kind === 'settings' || kind === 'about') setDialog({ kind, tab });
      else if (kind === 'help') setDialog({ kind: 'message', level: 'error', text: t('popup_failed') });
    };
    window.addEventListener('popup:failed', on);
    return () => window.removeEventListener('popup:failed', on);
  }, []);

  // Closing with a running job: the job stops with the window.
  useEffect(() => onCloseRequest(() => {
    if (jobsRef.current.some(ACTIVE)) setDialog({ kind: 'quit' });
    else replyClose(true);
  }), []);

  // ── Settings ───────────────────────────────────────────
  const saveSettings = useCallback((patch, { broadcast = true } = {}) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme) { const th = applyTheme(patch.theme); patch = { ...patch, themeBg: th.tokens['--bg'] }; }
    if (patch.language) setLanguage(patch.language);
    call('session.save', patch).catch(() => {});
    if (broadcast) sendSettingsPatch(patch);
  }, []);

  // A change in the open settings dialog (web): shown, not saved.
  const previewSettings = (patch) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme) applyTheme(patch.theme);
    if (patch.language) setLanguage(patch.language);
  };

  const select = useCallback((app) => {
    if (!app) return;
    saveSettings({ selected: app.id, ...(settingsRef.current && settingsRef.current.propsCollapsed ? { propsCollapsed: false } : {}) }, { broadcast: false });
    loadDetail(app.id);
    if (app.isNew) call('apps.seen', { ids: [app.id] }).catch(() => {});
    if (app.job) setJobPick(app.job.id);
  }, [saveSettings, loadDetail]);

  const appSettings = useCallback(async (app, patch, { record = true } = {}) => {
    const before = {};
    for (const k of Object.keys(patch)) before[k] = app.settings[k];
    if (record) { undoRef.current.push({ id: app.id, before, after: patch }); redoRef.current = []; setUndoTick((n) => n + 1); }
    setApps((prev) => prev.map((a) => (a.id === app.id ? { ...a, settings: { ...a.settings, ...patch } } : a)));
    try { const d = await call('apps.settings', { id: app.id, patch }); if (d && d.id === (settingsRef.current || {}).selected) setDetail(d); } catch (err) { setDialog({ kind: 'message', level: 'error', text: err.message }); }
  }, []);

  const undoRedo = (redo) => {
    const from = redo ? redoRef.current : undoRef.current;
    const to = redo ? undoRef.current : redoRef.current;
    const step = from.pop();
    if (!step) return;
    to.push(step);
    setUndoTick((n) => n + 1);
    const app = apps.find((a) => a.id === step.id);
    if (app) appSettings(app, redo ? step.after : step.before, { record: false });
  };

  // ── Jobs ───────────────────────────────────────────────
  const startJob = useCallback(async (app, action) => {
    try {
      const job = await call('jobs.start', { id: app.id, action });
      setJobPick(job.id);
      if (settingsRef.current.bottomCollapsed) saveSettings({ bottomCollapsed: false }, { broadcast: false });
      loadJobs();
      loadAppsSoon();
    } catch (err) { setDialog({ kind: 'message', level: 'error', text: err.message }); }
  }, [loadJobs, loadAppsSoon, saveSettings]);

  const openUninstall = useCallback(async (app) => {
    let d = null;
    try { d = await call('apps.get', { id: app.id }); } catch { /* the dialog works without the paths */ }
    setDialog({ kind: 'uninstall', app, detail: d });
  }, []);

  const launch = useCallback(async (app) => {
    try { await call('apps.launch', { id: app.id }); setMessage(`${t('launch')}: ${app.name}`); } catch (err) { setDialog({ kind: 'message', level: 'error', text: err.message }); }
  }, []);

  const checkAll = useCallback(() => {
    if (!sources.length) { setDialog({ kind: 'add' }); return; }
    setChecking(true);
    setMessage(t('s_checking'));
    call('apps.check').then((r) => {
      setChecking(false);
      const n = r.results.reduce((acc, x) => acc + ((x.newApps || []).length), 0);
      const u = r.results.reduce((acc, x) => acc + ((x.updated || []).length), 0);
      const err = r.results.find((x) => x.error);
      setMessage(err ? t('t_check_err', { msg: err.error }) : t('t_check_done', { n, u }));
      loadApps(); loadStatus();
    }).catch((err) => { setChecking(false); setMessage(t('t_check_err', { msg: err.message })); });
  }, [sources.length, loadApps, loadStatus]);

  // ── Derived lists ──────────────────────────────────────
  const view = s.view || 'catalog';
  const base = useMemo(() => apps.filter((a) => {
    if (a.removed && !a.installed) return false;
    if (a.settings && a.settings.hidden && !s.showHidden) return false;
    if (!a.supported && !s.showUnsupported && !a.installed) return false;
    if (s.sourceFilter && a.sourceId !== s.sourceFilter) return false;
    return true;
  }), [apps, s.showHidden, s.showUnsupported, s.sourceFilter]);

  const counts = useMemo(() => {
    const c = { all: base.length, isNew: base.filter((a) => a.isNew).length, installed: apps.filter((a) => a.installed).length, updates: apps.filter((a) => a.update).length, favorites: base.filter((a) => a.settings && a.settings.favorite).length, jobs: jobs.filter(ACTIVE).length };
    for (const a of base) c[a.kind] = (c[a.kind] || 0) + 1;
    return c;
  }, [base, apps, jobs]);

  const shown = useMemo(() => {
    let list;
    if (view === 'installed') list = apps.filter((a) => a.installed);
    else if (view === 'updates') list = apps.filter((a) => a.update);
    else if (view === 'new') list = base.filter((a) => a.isNew);
    else if (view === 'favorites') list = base.filter((a) => a.settings && a.settings.favorite);
    else if (view === 'jobs') list = apps.filter((a) => a.job);
    else list = base;
    if (s.kindFilter && s.kindFilter !== 'all' && view !== 'installed') list = list.filter((a) => a.kind === s.kindFilter);
    const q = query.trim().toLowerCase();
    if (q) list = list.filter((a) => `${a.name} ${a.path} ${a.kindLabel} ${a.identifier}`.toLowerCase().includes(q));
    const by = s.sort || 'name';
    const name = (a, b) => a.name.localeCompare(b.name, getLanguage());
    return [...list].sort(by === 'updated' ? (a, b) => (b.changedAt || b.discoveredAt || 0) - (a.changedAt || a.discoveredAt || 0) || name(a, b)
      : by === 'kind' ? (a, b) => (a.kind || '').localeCompare(b.kind || '') || name(a, b) : (a, b) => (b.settings.favorite ? 1 : 0) - (a.settings.favorite ? 1 : 0) || name(a, b));
  }, [view, apps, base, s.kindFilter, s.sort, query]);

  const activeJob = jobs.find((j) => j.status === 'running') || null;

  // ── Menus ──────────────────────────────────────────────
  const appMenu = useCallback((a) => {
    if (!a) return [];
    const busy = !!a.job;
    return [
      // An installed program can always be installed again (also when an update is waiting).
      ...(a.update ? [{ id: 'update', label: t('update'), icon: 'update', disabled: busy || !a.supported }] : []),
      a.installed ? { id: 'reinstall', label: t('reinstall'), icon: 'packageDown', disabled: busy || !a.supported || !a.buildable } : { id: 'install', label: t('install'), icon: 'packageDown', disabled: busy || !a.supported || !a.buildable },
      { id: 'build', label: t('build_only'), icon: 'hammer', disabled: busy || !a.supported || !a.buildable },
      { id: 'launch', label: t('launch'), icon: 'play', disabled: !a.installed, shortcut: 'Enter' },
      { id: 'uninstall', label: t('uninstall'), icon: 'uninstall', disabled: !a.installed || busy, shortcut: 'Delete' },
      { id: 'cancelJob', label: t('cancel_job'), icon: 'stop', disabled: !busy },
      { sep: true },
      { id: 'openRepo', label: t('open_github'), icon: 'github' },
      { id: 'openSourceDir', label: t('open_source_dir'), icon: 'folderOpen' },
      { id: 'openInstallDir', label: t('open_install_dir'), icon: 'folder', disabled: !a.installed },
      { id: 'openDataDir', label: t('open_data_dir'), icon: 'database' },
      { id: 'cleanSource', label: t('clean_source'), icon: 'eraser', disabled: busy },
      { sep: true },
      { id: 'toggleFav', label: t('favorite'), icon: 'star', checked: !!a.settings.favorite },
      { id: 'toggleHide', label: a.settings.hidden ? t('show_app') : t('hide_app'), icon: a.settings.hidden ? 'eye' : 'eyeOff' },
    ];
  }, []);

  const panels = {
    left: { open: !s.sidebarCollapsed },
    right: { open: !s.propsCollapsed },
    bottom: { open: !s.bottomCollapsed },
  };

  const menus = [
    { id: 'file', labelKey: 'm_file', icon: 'fileText', items: () => [
      { id: 'addSource', label: t('add_source'), icon: 'github', shortcut: 'Ctrl+N' },
      { id: 'refresh', label: t('refresh'), icon: 'refresh', shortcut: 'F5' },
      { id: 'markAllSeen', label: t('mark_all_seen'), icon: 'sparkle', disabled: !counts.isNew },
      { sep: true },
      { id: 'settings', label: t('settings_menu'), icon: 'settings', shortcut: 'Ctrl+,' },
      { id: 'settings:tools', label: t('set_tools'), icon: 'wrench' },
      { sep: true },
      { id: 'exit', label: t('exit'), icon: 'exit' },
    ] },
    { id: 'edit', labelKey: 'm_edit', icon: 'edit', items: () => [
      { id: 'undo', label: t('undo'), icon: 'undo', shortcut: 'Ctrl+Z', disabled: !undoRef.current.length },
      { id: 'redo', label: t('redo'), icon: 'redo', shortcut: 'Ctrl+Y', disabled: !redoRef.current.length },
    ] },
    { id: 'app', labelKey: 'm_app', icon: 'package', items: () => (selected ? appMenu(selected) : [{ id: 'none', label: t('p_none'), disabled: true }]) },
    { id: 'view', labelKey: 'm_view', icon: 'eye', items: () => [
      { id: 'view:catalog', label: t('v_catalog'), icon: 'apps', checked: view === 'catalog' },
      { id: 'view:new', label: t('v_new'), icon: 'sparkle', checked: view === 'new' },
      { id: 'view:installed', label: t('v_installed'), icon: 'installed', checked: view === 'installed' },
      { id: 'view:updates', label: t('v_updates'), icon: 'update', checked: view === 'updates' },
      { id: 'view:favorites', label: t('v_favorites'), icon: 'star', checked: view === 'favorites' },
      { id: 'view:jobs', label: t('v_jobs'), icon: 'hammer', checked: view === 'jobs' },
      { sep: true },
      // How this view is shown (ViewOptions).
      ...LAYOUTS.map((l) => ({ id: `layout:${l.id}`, label: t(l.label), icon: l.icon, checked: viewLayout(s, view).id === l.id })),
      { sep: true },
      { id: 'toggle:toolbarVisible', label: t('toolbar'), icon: 'toolBar', checked: s.toolbarVisible !== false },
      { id: 'toggle:statusBarVisible', label: t('statusbar'), icon: 'statusbar', checked: s.statusBarVisible !== false },
      { id: 'panel:left', label: t('panel_left'), icon: 'panelLeft', checked: panels.left.open },
      { id: 'panel:bottom', label: t('panel_bottom'), icon: 'panelBottom', checked: panels.bottom.open },
      { id: 'panel:right', label: t('panel_right'), icon: 'panelRight', checked: panels.right.open },
      { sep: true },
      { id: 'toggle:showUnsupported', label: t('show_unsupported'), icon: 'windows', checked: !!s.showUnsupported },
      { id: 'toggle:showHidden', label: t('show_hidden'), icon: 'eyeOff', checked: !!s.showHidden },
    ] },
    { id: 'help', labelKey: 'm_help', icon: 'help', items: () => [
      { id: 'usage', label: t('help_usage'), icon: 'bookOpen', shortcut: 'F1' },
      { id: 'openUrl:https://github.com/knix008/TestSimulator', label: 'GitHub', icon: 'github' },
      { sep: true },
      { id: 'about', label: t('about'), icon: 'info' },
    ] },
  ];

  // ── Actions ────────────────────────────────────────────
  const onAction = (a) => {
    const id = typeof a === 'string' ? a : a.id;
    const app = (typeof a === 'object' && a.app) || (typeof a === 'object' && a.appId && apps.find((x) => x.id === a.appId)) || selected;
    if (id.startsWith('view:')) setStartOpen(false);
    if (id.startsWith('view:')) { saveSettings({ view: id.slice(5) }, { broadcast: false }); if (id === 'view:jobs' && s.bottomCollapsed) saveSettings({ bottomCollapsed: false }, { broadcast: false }); return; }
    if (id.startsWith('theme:')) { saveSettings({ theme: id.slice(6) }); return; }
    if (id.startsWith('layout:')) { saveSettings(layoutPatch(s, view, id.slice(7)), { broadcast: false }); return; }
    if (id.startsWith('toggle:')) { const k = id.slice(7); const cur = k.endsWith('Visible') ? s[k] !== false : !!s[k]; saveSettings({ [k]: !cur }, { broadcast: false }); return; }
    if (id.startsWith('openUrl:')) { openExternal(id.slice(8)); return; }
    if (id.startsWith('settings:')) { if (!openPopup('settings', id.slice(9))) setDialog({ kind: 'settings', tab: id.slice(9) }); return; }
    switch (id) {
      case 'select': select(app); return;
      case 'showStart': setStartOpen((v) => !v); return;
      case 'hideStart': setStartOpen(false); return;
      case 'showApp': setStartOpen(false); saveSettings({ view: app && app.installed && !app.update ? 'installed' : app && app.update ? 'updates' : 'catalog' }, { broadcast: false }); select(app); return;
      case 'search': setQuery(a.value); return;
      case 'sourceFilter': setStartOpen(false); saveSettings({ sourceFilter: a.value, view: s.view === 'installed' || s.view === 'updates' ? 'catalog' : s.view }, { broadcast: false }); return;
      case 'addSource': setDialog({ kind: 'add' }); return;
      case 'checkAll': checkAll(); return;
      case 'refresh': setRefreshing(true); call('apps.refresh').catch((err) => { setRefreshing(false); setMessage(err.message); }); return;
      case 'markAllSeen': call('apps.seen', { ids: 'all' }).then(loadApps); return;
      case 'settings': if (!openPopup('settings', '')) setDialog({ kind: 'settings' }); return;
      case 'about': if (!openPopup('about', '')) setDialog({ kind: 'about' }); return;
      case 'usage': openPopup('help', ''); return;
      case 'nextTheme': saveSettings({ theme: nextThemeId(s.theme) }); return;
      case 'toggleLanguage': saveSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' }); return;
      case 'exit': quitApp(); return;
      case 'undo': undoRedo(false); return;
      case 'redo': undoRedo(true); return;
      case 'panel:left': saveSettings({ sidebarCollapsed: !s.sidebarCollapsed, sidebarVisible: true }, { broadcast: false }); return;
      case 'panel:right': saveSettings({ propsCollapsed: !s.propsCollapsed, propsVisible: true }, { broadcast: false }); return;
      case 'panel:bottom': saveSettings({ bottomCollapsed: !s.bottomCollapsed, bottomVisible: true }, { broadcast: false }); return;
      case 'showJobs': if (s.bottomCollapsed) saveSettings({ bottomCollapsed: false }, { broadcast: false }); if (app && app.job) setJobPick(app.job.id); return;
      case 'showJob': setJobPick(a.jobId); if (s.bottomCollapsed) saveSettings({ bottomCollapsed: false }, { broadcast: false }); return;
      case 'cancelJob': {
        const target = (app && app.job) || jobs.find((j) => j.status === 'running') || jobs.find((j) => j.status === 'queued');
        if (target) call('jobs.cancel', { id: target.id }).then(loadJobs);
        return;
      }
      case 'clearJobs': call('jobs.clear').then(loadJobs); return;
      case 'cancelJobId': call('jobs.cancel', { id: a.jobId }).then(loadJobs); return;
      case 'openPath': if (a.path) call('os.reveal', { path: a.path }).catch(() => {}); return;
      case 'openUrl': if (a.url) openExternal(a.url); return;
      case 'updateAll': for (const x of apps.filter((y) => y.update && !y.job && y.supported)) startJob(x, 'update'); return;
      default: break;
    }
    if (!app) return;
    switch (id) {
      case 'install': case 'update': case 'reinstall': case 'build':
        startJob(app, id === 'reinstall' ? 'install' : id); return;
      case 'launch': if (app.installed) launch(app); return;
      case 'uninstall': if (app.installed) openUninstall(app); return;
      case 'openRepo': openExternal(app.repoUrl); return;
      case 'openSourceDir': case 'openInstallDir': case 'openDataDir':
        call('apps.openFolder', { id: app.id, which: { openSourceDir: 'source', openInstallDir: 'install', openDataDir: 'data' }[id] }).catch((err) => setMessage(err.message)); return;
      case 'cleanSource': call('apps.cleanSource', { id: app.id }).then(() => { setMessage(t('clean_source')); loadDetail(app.id); }).catch((err) => setDialog({ kind: 'message', level: 'error', text: err.message })); return;
      case 'toggleFav': appSettings(app, { favorite: !app.settings.favorite }); return;
      case 'toggleHide': appSettings(app, { hidden: !app.settings.hidden }); return;
      default:
    }
  };
  const onActionRef = useRef(onAction); onActionRef.current = onAction;
  // A handle for scripts that drive the page (scripts/make-help-media.mjs): actions and notices.
  useEffect(() => { window.__mla = { action: (x) => onActionRef.current(x), toast, apps: () => apps }; });

  // ── Keyboard ───────────────────────────────────────────
  useEffect(() => {
    const key = (e) => {
      const inField = e.target.closest && e.target.closest('input, textarea, select');
      const ctrl = e.ctrlKey || e.metaKey;
      const act = (x) => { e.preventDefault(); onActionRef.current(x); };
      if (e.key === 'F5') return act('refresh');
      if (e.key === 'F1') return act('usage');
      if (ctrl && e.key === ',') return act('settings');
      if (ctrl && (e.key === 'n' || e.key === 'N')) return act('addSource');
      if (ctrl && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); const el = document.querySelector('.tb-search input'); if (el) el.focus(); return undefined; }
      if (inField) return undefined;
      if (ctrl && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) return act('undo');
      if (ctrl && (e.key === 'y' || e.key === 'Y' || ((e.key === 'z' || e.key === 'Z') && e.shiftKey))) return act('redo');
      if (e.key === 'Delete') return act('uninstall');
      if (e.key === 'Enter' && selected && selected.installed) return act('launch');
      return undefined;
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [selected]);

  useEffect(() => { syncWindowMinWidth(); });

  // ── Splitters ──────────────────────────────────────────
  const dragWidth = (key, sign, min, max) => (e) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = s[key];
    document.body.classList.add('dragging-x');
    let last = w0;
    const move = (ev) => { last = Math.max(min, Math.min(max, w0 + sign * (ev.clientX - x0))); setSettings((prev) => ({ ...prev, [key]: last })); };
    const up = () => { document.body.classList.remove('dragging-x'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); call('session.save', { [key]: last }).catch(() => {}); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  if (!settings) return <div className="boot">MyLauncher…</div>;

  const titles = { catalog: t('v_catalog'), new: t('v_new'), favorites: t('v_favorites'), jobs: t('v_jobs') };
  // Until the installed programs have been read nothing may claim "not installed".
  const inv = status && status.inventory;
  const reading = !loaded && !apps.length ? t('inv_reading') : !inv || inv.ready ? '' : inv.error ? t('inv_failed') : t('inv_reading');
  const empty = view === 'new' ? t('new_empty') : !sources.length ? t('sb_no_sources') : query || s.kindFilter !== 'all' ? t('c_empty_filter') : loaded ? t('c_empty') : '…';
  const sourceName = s.sourceFilter ? (sources.find((x) => x.id === s.sourceFilter) || {}).repo : '';

  return (
    <div className="app">
      <MenuBar menus={menus} onAction={onAction} theme={s.theme} controls={s.toolbarVisible === false} panels={panels} startOpen={startOpen} />
      {s.toolbarVisible !== false && (
        <Toolbar onAction={onAction} settings={s} counts={counts} onSetting={(p) => saveSettings(p, { broadcast: false })}
          state={{ app: selected, query, checking, refreshing, anyJob: jobs.some(ACTIVE), canUndo: undoRef.current.length > 0, canRedo: redoRef.current.length > 0 }} />
      )}
      <div className="body">
        <div className="body-row">
          {s.sidebarCollapsed
            ? <PanelRail side="left" icon="layers" title={t('panel_left')} onExpand={() => onAction('panel:left')} />
            : (
              <>
                <Sidebar view={view} counts={counts} sources={sources} sourceFilter={s.sourceFilter} onAction={onAction} width={s.sidebarWidth} />
                <div className="v-splitter" onMouseDown={dragWidth('sidebarWidth', 1, 180, 420)} />
              </>
            )}
          <div className="center">
            <AppList view={view} apps={shown} selected={selectedId} onAction={onAction} menuFor={appMenu} refreshing={refreshing} settings={s} onSetting={(p) => saveSettings(p, { broadcast: false })}
              title={view === 'installed' || view === 'updates' ? titles[view] || t(`v_${view}`) : `${titles[view] || t('v_catalog')}${sourceName ? ` — ${sourceName}` : ''}`}
              emptyIcon={{ installed: 'installed', updates: 'check' }[view]} hint={view === 'installed' ? t('installed_hint') : ''}
              emptyText={view === 'installed' ? reading || t('installed_empty') : view === 'updates' ? reading || t('updates_empty') : empty}
              extra={view === 'updates' && shown.length ? <button className="btn primary small-btn" title={t('update_all')} onClick={() => onAction('updateAll')}><Icon name="update" size={13} /><span className="vh-label">{t('update_all')}</span></button>
                : view === 'new' && shown.length ? <button className="btn small-btn" title={t('mark_all_seen')} onClick={() => onAction('markAllSeen')}><Icon name="check" size={13} /><span className="vh-label">{t('mark_all_seen')}</span></button> : null} />
            <JobsPanel jobs={jobs} jobId={jobPick || (jobs[0] && jobs[0].id) || ''} onPick={setJobPick} collapsed={!!s.bottomCollapsed} height={s.bottomHeight || 210}
              onAction={onAction} onResize={(h) => setSettings((prev) => ({ ...prev, bottomHeight: h }))} onResizeEnd={(h) => call('session.save', { bottomHeight: h }).catch(() => {})} />
          </div>
          {s.propsCollapsed
            ? <PanelRail side="right" icon="properties" title={t('panel_right')} onExpand={() => onAction('panel:right')} />
            : (
              <>
                <div className="v-splitter" onMouseDown={dragWidth('propsWidth', -1, 300, 560)} />
                <PropertiesPanel app={selected} detail={detail} width={s.propsWidth} onAction={onAction} onSettings={(p) => selected && appSettings(selected, p)} />
              </>
            )}
        </div>
        {startOpen && (
          <StartPage settings={s} apps={apps} reading={reading} fresh={loaded && !refreshing && !(inv && inv.stale && !inv.error)} sources={sources} onAction={onAction} menuFor={appMenu} onSettings={(p) => saveSettings(p, { broadcast: false })}
            onScreen={(p) => saveSettings({ startScreen: { ...(s.startScreen || {}), ...p } }, { broadcast: false })} />
        )}
        <Toasts toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((x) => x.id !== id))} onAction={onAction} />
      </div>
      {s.statusBarVisible !== false && <StatusBar message={message} status={status} counts={counts} job={activeJob} checking={checking} onAction={onAction} />}

      {dialog && dialog.kind === 'add' && (
        <AddSourceDialog onClose={() => setDialog(null)} onAdded={(src) => {
          setDialog(null);
          setMessage(src.lastError ? t('sb_scan_error', { msg: src.lastError }) : t('add_done', { n: src.appCount }));
          loadSources(); loadApps(); loadStatus();
          saveSettings({ view: 'catalog', sourceFilter: '' }, { broadcast: false });
        }} />
      )}
      {dialog && dialog.kind === 'uninstall' && (
        <UninstallDialog app={dialog.app} detail={dialog.detail} onCancel={() => setDialog(null)} onOk={async ({ removeData, remember }) => {
          const app = dialog.app;
          setDialog(null);
          if (remember && removeData !== !!app.settings.removeUserData) await appSettings(app, { removeUserData: removeData });
          try { const job = await call('jobs.uninstall', { id: app.id, removeData }); setJobPick(job.id); loadJobs(); loadAppsSoon(); } catch (err) { setDialog({ kind: 'message', level: 'error', text: err.message }); }
        }} />
      )}
      {dialog && dialog.kind === 'message' && <MessageDialog kind={dialog.level} text={dialog.text} onClose={() => setDialog(null)} />}
      {dialog && dialog.kind === 'quit' && (
        <ConfirmDialog title={t('exit')} danger text={t('quit_busy')} okLabel={t('exit')} onCancel={() => setDialog(null)} onOk={() => { setDialog(null); replyClose(true); }} />
      )}
      {dialog && dialog.kind === 'settings' && <SettingsDialog settings={s} info={info} initialTab={dialog.tab || ''} onPreview={previewSettings} onSave={(p) => saveSettings(p)} onClose={() => setDialog(null)} />}
      {dialog && dialog.kind === 'about' && <AboutDialog info={info} onClose={() => setDialog(null)} />}
      {progressJob && <JobProgress key={progressJob} jobId={progressJob} onClose={() => setProgressJob('')} />}
    </div>
  );
}
