// A separate desktop window (?popup=settings|about|progress|help|print), opened by the main window. It reads the session itself and
// keeps the windows in sync: every settings change is saved and sent to the others (settings:patch), and
// patches from them (a theme or language changed in the main window) are applied here too.
import React, { useEffect, useRef, useState } from 'react';
import { call, sendSettingsPatch, onSettingsPatch, windowControl, hideSelf, onSelfBlur, keepOnClose } from './lib/backend';
import { setLanguage, useLanguage, t } from './lib/i18n';
import { applyTheme, setCustomThemes } from './themes';
import { SettingsDialog } from './dialogs/SettingsDialog';
import { AboutDialog, Dialog } from './dialogs/Dialogs';
import { readPopupCache } from './lib/popup-cache';
import { JobProgress } from './components/JobProgress';
import { ThemeList } from './components/ThemeList';
import { HelpWindow } from './components/HelpWindow';
import { PrintWindow } from './components/PrintWindow';

export function PopupWindow({ kind, tab = '' }) {
  useLanguage();
  // What the main window last knew (lib/popup-cache.js): the window shows its content at once, also while the
  // service is busy. The settings window waits for the saved values: it edits them.
  const [cached] = useState(() => (kind === 'settings' ? null : readPopupCache()));
  const [settings, setSettings] = useState(cached && cached.settings);
  const [info, setInfo] = useState(cached && cached.info);
  const [failed, setFailed] = useState('');
  const [showTab, setShowTab] = useState(tab);
  const ref = useRef(null); ref.current = settings;
  const preview = useRef({});   // the look chosen in the settings window and not saved yet

  // The settings window only hides when closed (it comes back at once); its own page handles that.
  useEffect(() => (kind === 'settings' ? keepOnClose() : undefined), [kind]);

  useEffect(() => {
    if (kind !== 'about') return undefined;
    const key = (e) => { if (e.key === 'Escape') windowControl('close'); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [kind]);

  useEffect(() => {
    let alive = true;
    const apply = (s) => { setLanguage(s.language); setCustomThemes(s.customThemes); applyTheme(s.theme); setSettings(s); };
    const title = () => {
      document.title = t({ about: 'about_title', progress: 'j_title', print: 'help_print', help: 'help_title', themes: 'tip_theme' }[kind] || 'settings_title');
    };
    if (cached) { setLanguage(cached.settings.language); setCustomThemes(cached.settings.customThemes); applyTheme(cached.settings.theme); title(); }
    const load = (tries) => Promise.all([call('session.get'), call('app.info').catch(() => null)]).then(([s, i]) => {
      if (!alive) return;
      apply(s);
      if (i) setInfo(i);
      setFailed('');
      title();
    }).catch((err) => {
      if (!alive) return;
      setFailed(err.message || String(err));
      if (tries > 0) setTimeout(() => alive && load(tries - 1), 1500);
    });
    load(20);
    const off = onSettingsPatch((patch) => {
      if (patch.settingsTab) { if (!patch.popupKind || patch.popupKind === kind) setShowTab(`${patch.settingsTab}:${Date.now()}`); return; }
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
      if (patch.theme || patch.customThemes !== undefined) applyTheme(patch.theme || (ref.current || {}).theme);
      if (patch.language) setLanguage(patch.language);
    });
    // The settings window is only hidden when closed: read the session again whenever it comes back.
    const onFocus = () => call('session.get').then((s) => { if (alive) apply({ ...s, ...preview.current }); }).catch(() => {});
    window.addEventListener('focus', onFocus);
    return () => { alive = false; off(); window.removeEventListener('focus', onFocus); };
  }, [kind]);

  // Shows `patch` in every window without saving it; `back`: the saved look again (취소).
  const show = (patch, back = false) => {
    preview.current = back ? {} : { ...preview.current, ...patch };
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme) applyTheme(patch.theme);
    if (patch.language) setLanguage(patch.language);
    sendSettingsPatch(patch);
  };
  const change = (patch) => {
    preview.current = {};
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme) { const th = applyTheme(patch.theme); call('session.save', { themeBg: th.tokens['--bg'] }).catch(() => {}); }
    if (patch.language) setLanguage(patch.language);
    call('session.save', patch).catch(() => {});
    sendSettingsPatch(patch);
  };

  // Nothing to show yet: the window still has its title bar and can be moved and closed.
  if (!settings) {
    return (
      <Dialog embedded icon={kind === 'settings' ? 'settings' : 'info'} title={t({ about: 'about_title', progress: 'j_title', print: 'help_print', help: 'help_title' }[kind] || 'settings_title')} onClose={() => windowControl('close')}>
        <div className="popup-wait">{failed ? <span className="danger">{failed}</span> : <span className="inst-spinner" />}</div>
      </Dialog>
    );
  }
  if (kind === 'themes') return <ThemesPopup theme={settings.theme} onPick={(id) => { change({ theme: id }); hideSelf(); }} />;
  if (kind === 'help') return <HelpWindow initialId={tab} onClose={() => windowControl('close')} />;
  if (kind === 'print') return <PrintWindow tab={showTab} info={info} onClose={() => windowControl('close')} />;
  if (kind === 'progress') return <JobProgress embedded jobId={showTab.split(':')[0]} />;
  if (kind === 'about') return <AboutDialog embedded info={info} onClose={() => windowControl('close')} />;
  return <SettingsDialog embedded settings={settings} info={info} initialTab={showTab} onPreview={show} onSave={change} onClose={() => windowControl('close')} />;
}

// The theme drop-down window: hidden again when a theme is picked, on Escape and when it loses the focus.
function ThemesPopup({ theme, onPick }) {
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') hideSelf(); };
    window.addEventListener('keydown', key);
    const off = onSelfBlur(() => hideSelf());
    return () => { window.removeEventListener('keydown', key); off(); };
  }, []);
  return <div className="dropdown-page"><ThemeList theme={theme} onPick={onPick} /></div>;
}

export default PopupWindow;
