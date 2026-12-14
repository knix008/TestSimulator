import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconMinimize, IconMaximize, IconRestore, IconClose, IconPanelLeftClose, IconPanelLeftOpen,
  IconPanelRightClose, IconPanelRightOpen } from './Icons.jsx';
import { api, isDesktop } from '../lib/platform.js';
import buildInfo from '../build-info.json';
import MenuBar from './MenuBar.jsx';

// Frameless-window title bar. The whole strip is draggable except the buttons.
// On the web build there is no OS window to control, so only the title shows.
//
// `left` is Home, after the name; then the menu bar (File, Edit, View, Go,
// Tools, Help — every command of the program). Theme, language, settings and
// About are in the toolbar. The fold / unfold buttons of the left panel and
// of the document info panel (right) sit just left of the minimize button
// (on the web build, at the right end on their own).
export default function TitleBar({
  title, left = null, menus = null, right = null,
  panelOpen = false, onTogglePanel, infoOpen = false, onToggleInfo,
}) {
  const { t } = useTranslation();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isDesktop) return undefined;
    api.win.isMaximized().then(setMaximized).catch(() => {});
    return api.win.onMaximizeChange(setMaximized);
  }, []);

  return (
    <div className="titlebar">
      <div className="titlebar-brand">
        <img className="titlebar-logo" src="./icon.svg" alt="" width="18" height="18" />
        <span className="titlebar-app">MyEBookReader</span>
        <span className="titlebar-version" title={`${t('about.version')} ${buildInfo.version}`}>
          v{buildInfo.version}
        </span>
      </div>
      {left ? <div className="titlebar-actions left">{left}</div> : null}
      {menus?.length ? <MenuBar menus={menus} /> : null}
      <div className="titlebar-drag">
        {title ? <span className="titlebar-sep">—</span> : null}
        <span className="titlebar-title">{title}</span>
      </div>
      {right ? <div className="titlebar-actions right">{right}</div> : null}
      {/* Outside the drag area like every other title bar button: in it, a
          click went to the window, and two quick clicks maximized it. */}
      {onTogglePanel || onToggleInfo ? (
        <div className="titlebar-folds">
        {onTogglePanel ? (
          <button
            className="winbtn winbtn-fold"
            data-panel-fold
            aria-expanded={panelOpen}
            onClick={onTogglePanel}
            title={`${t(panelOpen ? 'side.collapsePanel' : 'side.expandPanel')} (F9)`}
            aria-label={t(panelOpen ? 'side.collapsePanel' : 'side.expandPanel')}
          >
            {panelOpen ? <IconPanelLeftClose size={16} /> : <IconPanelLeftOpen size={16} />}
          </button>
        ) : null}
        {onToggleInfo ? (
          <button
            className="winbtn winbtn-fold"
            data-info-fold
            aria-expanded={infoOpen}
            onClick={onToggleInfo}
            title={`${t(infoOpen ? 'info.collapse' : 'info.expand')} (F8)`}
            aria-label={t(infoOpen ? 'info.collapse' : 'info.expand')}
          >
            {infoOpen ? <IconPanelRightClose size={16} /> : <IconPanelRightOpen size={16} />}
          </button>
        ) : null}
        </div>
      ) : null}
      {isDesktop ? (
        <div className="titlebar-controls">
          <button className="winbtn" onClick={() => api.win.minimize()} title={t('tip.minimize')} aria-label={t('tip.minimize')}>
            <IconMinimize />
          </button>
          <button className="winbtn" onClick={() => api.win.toggleMaximize()} title={t('tip.maximize')} aria-label={t('tip.maximize')}>
            {maximized ? <IconRestore /> : <IconMaximize />}
          </button>
          <button className="winbtn winbtn-close" onClick={() => api.win.close()} title={t('tip.closeWin')} aria-label={t('tip.closeWin')}>
            <IconClose size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
