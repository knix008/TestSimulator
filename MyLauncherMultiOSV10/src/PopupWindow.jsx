// A separate desktop window (?popup=settings|about|progress), opened by the main window. It reads the session itself and
// keeps the windows in sync: every settings change is saved and sent to the others (settings:patch), and
// patches from them (a theme or language changed in the main window) are applied here too.
import React, { useEffect, useRef, useState } from 'react';
import { call, sendSettingsPatch, onSettingsPatch, windowControl, hideSelf, onSelfBlur, keepOnClose } from './lib/backend';
import { setLanguage, useLanguage, t } from './lib/i18n';
import { applyTheme, setCustomThemes } from './themes';
import { SettingsDialog } from './dialogs/SettingsDialog';
import { AboutDialog } from './dialogs/Dialogs';
import { JobProgress } from './components/JobProgress';
import { ThemeList } from './components/ThemeList';
import { HelpWindow } from './components/HelpWindow';

export function PopupWindow({ kind, tab = '' }) {
  useLanguage();
  const [settings, setSettings] = useState(null);
  const [info, setInfo] = useState(null);
  const [showTab, setShowTab] = useState(tab);
  const ref = useRef(null); ref.current = settings;

  // The settings window only hides when closed (it comes back at once); its own page handles that.
  useEffect(() => (kind === 'settings' ? keepOnClose() : undefined), [kind]);

  useEffect(() => {
    let alive = true;
    const apply = (s) => { setLanguage(s.language); setCustomThemes(s.customThemes); applyTheme(s.theme); setSettings(s); };
    Promise.all([call('session.get'), call('app.info').catch(() => null)]).then(([s, i]) => {
      if (!alive) return;
      apply(s);
      setInfo(i);
      document.title = t({ about: 'about_title', progress: 'j_title', help: 'help_title', themes: 'tip_theme' }[kind] || 'settings_title');
    });
    const off = onSettingsPatch((patch) => {
      if (patch.settingsTab) { if (!patch.popupKind || patch.popupKind === kind) setShowTab(`${patch.settingsTab}:${Date.now()}`); return; }
      setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
      if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
      if (patch.theme || patch.customThemes !== undefined) applyTheme(patch.theme || (ref.current || {}).theme);
      if (patch.language) setLanguage(patch.language);
    });
    // The settings window is only hidden when closed: read the session again whenever it comes back.
    const onFocus = () => call('session.get').then((s) => { if (alive) apply(s); }).catch(() => {});
    window.addEventListener('focus', onFocus);
    return () => { alive = false; off(); window.removeEventListener('focus', onFocus); };
  }, [kind]);

  const change = (patch) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    if (patch.customThemes !== undefined) setCustomThemes(patch.customThemes);
    if (patch.theme) { const th = applyTheme(patch.theme); call('session.save', { themeBg: th.tokens['--bg'] }).catch(() => {}); }
    if (patch.language) setLanguage(patch.language);
    call('session.save', patch).catch(() => {});
    sendSettingsPatch(patch);
  };

  if (!settings) return <div className="popup-loading" />;
  if (kind === 'themes') return <ThemesPopup theme={settings.theme} onPick={(id) => { change({ theme: id }); hideSelf(); }} />;
  if (kind === 'help') return <HelpWindow initialId={tab} onClose={() => windowControl('close')} />;
  if (kind === 'progress') return <JobProgress embedded jobId={showTab.split(':')[0]} />;
  if (kind === 'about') return <AboutDialog embedded info={info} onClose={() => windowControl('close')} />;
  return <SettingsDialog embedded settings={settings} info={info} initialTab={showTab} onChange={change} onClose={() => windowControl('close')} />;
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
