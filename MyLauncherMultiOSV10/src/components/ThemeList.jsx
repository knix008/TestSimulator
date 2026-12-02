// The theme drop-down's content: one column per mode (dark · light), each a header and its themes (the custom
// ones of that mode follow with ★), a swatch and a check mark on the current one. The web version shows it in
// the page under the toolbar button; the desktop opens it in a window of its own (?popup=themes) that may reach
// beyond the main window and is placed inside the screen's work area (tauri-host.js openDropdown).
import React from 'react';
import { t, getLanguage } from '../lib/i18n';
import { allThemes } from '../themes';
import { Icon } from './Icons';

export const THEME_ROW_H = 26;   // px per row (the window size is computed from it)
export const THEME_COL_W = 200;

/** Rows of the taller column (header included) — the size of the drop-down. */
export function themeListSize() {
  const all = allThemes();
  const rows = 1 + Math.max(all.filter((x) => x.mode === 'dark').length, all.filter((x) => x.mode === 'light').length);
  return { width: THEME_COL_W * 2 + 18, height: rows * THEME_ROW_H + 14 };
}

export function ThemeList({ theme, onPick }) {
  const lang = getLanguage();
  const col = (mode) => (
    <div className="tl-col" role="group">
      <div className="tl-head">{t(mode === 'dark' ? 'set_theme_dark' : 'set_theme_light')}</div>
      {allThemes().filter((th) => th.mode === mode).map((th) => (
        <button key={th.id} className={`tl-item ${th.id === theme ? 'on' : ''}`} data-theme={th.id} onClick={() => onPick(th.id)}>
          <span className="theme-swatch" style={{ background: `linear-gradient(135deg, ${th.tokens['--bg']} 50%, ${th.tokens['--accent']} 50%)` }} />
          <span className="tl-label">{th.custom ? `★ ${th.label}` : lang === 'ko' ? th.label : th.labelEn}</span>
          <span className="tl-check">{th.id === theme ? <Icon name="check" size={13} /> : null}</span>
        </button>
      ))}
    </div>
  );
  return <div className="theme-list" style={{ '--tl-row': `${THEME_ROW_H}px`, '--tl-col': `${THEME_COL_W}px` }}>{col('dark')}{col('light')}</div>;
}

export default ThemeList;
