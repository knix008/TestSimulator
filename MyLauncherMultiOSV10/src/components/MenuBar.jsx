// The top of the window (as MyEditor):
//   menu bar  — app icon, name and version on the left, then the menus (파일 · 편집 · 프로그램 · 보기 ·
//               도움말, each with an icon), the panel toggles and, on the desktop, minimize / maximize /
//               close on the right. The icon, name and the empty stretch drag the frameless window
//               (double-click maximizes).
// A menu opens when the pointer rests on its title and closes when the pointer leaves; a click pins it open.
// It is the in-page ContextMenu on every host: a native OS menu holds the mouse while it is up, so moving on
// to the next title could not open the next menu.
// AppControls — theme picker (split button: the main part cycles, the caret lists them all, dark and
// light side by side), language toggle (the flag of the language you switch TO), Settings and About —
// at the right end of the icon toolbar, or here when the toolbar is hidden.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t, useLanguage, getLanguage } from '../lib/i18n';
import { allThemes, themeById, nextThemeId } from '../themes';
import { isDesktop, windowControl, onMaximized, syncWindowMinWidth, windowDropdowns, openDropdown } from '../lib/backend';
import { ThemeList, themeListSize } from './ThemeList';
import { Icon, Flag } from './Icons';
import { ContextMenu } from './ContextMenu';
import { Widest } from './Widest';
import buildInfo from '../build-info.json';

function WindowButtons() {
  const [max, setMax] = useState(false);
  useEffect(() => onMaximized(setMax), []);
  return (
    <span className="win-buttons">
      <button data-win="minimize" className="win-btn" title={t('win_minimize')} aria-label={t('win_minimize')} onClick={() => windowControl('minimize')}>
        <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5.5h10" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
      <button data-win="maximize" className="win-btn" title={max ? t('win_restore') : t('win_maximize')} aria-label={max ? t('win_restore') : t('win_maximize')} onClick={() => windowControl('maximize')}>
        {max
          ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1"><path d="M2.5 2.5V.5h7v7h-2" /><rect x=".5" y="2.5" width="7" height="7" /></svg>
          : <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1"><rect x=".5" y=".5" width="9" height="9" /></svg>}
      </button>
      <button data-win="close" className="win-btn win-close" title={t('win_close')} aria-label={t('win_close')} onClick={() => windowControl('close')}>
        <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.1"><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
      </button>
    </span>
  );
}

// Left, bottom and right panels (in that order): collapse / expand, just left of the window's minimize button.
function PanelToggles({ panels, onAction }) {
  useLanguage();
  const items = [['left', 'panelLeft', 'panel_left'], ['bottom', 'panelBottom', 'panel_bottom'], ['right', 'panelRight', 'panel_right']];
  return (
    <span className="panel-toggles">
      {items.map(([id, icon, label]) => {
        const p = (panels && panels[id]) || {};
        const tip = `${t(label)} — ${t(p.open ? 'panel_collapse' : 'panel_expand')}`;
        return (
          <button key={id} type="button" className={`win-btn panel-toggle ${p.open ? 'on' : ''}`} data-panel={id} title={tip} aria-label={tip} aria-pressed={p.open ? 'true' : 'false'}
            onMouseDown={(e) => e.preventDefault()} onClick={() => onAction(`panel:${id}`)}>
            <Icon name={icon} size={15} />
          </button>
        );
      })}
    </span>
  );
}

// The web version: the theme list in the page under the button, kept inside the window (above the button when
// there is no room below, scrolling when even that is too short). The desktop opens a window of its own instead.
function InPageDropdown({ anchor, onClose, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: 0, top: 0, maxHeight: undefined });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.max(4, Math.min(r.left, window.innerWidth - w - 4));
    let top = r.bottom + 2, maxHeight;
    if (top + h > window.innerHeight - 4) {
      if (r.top - 2 - h >= 4) top = r.top - 2 - h;
      else { top = 4; maxHeight = window.innerHeight - 8; }
    }
    setPos({ left, top, maxHeight });
  }, [anchor]);
  useEffect(() => {
    const down = (e) => { if (ref.current && !ref.current.contains(e.target) && !anchor.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
  }, [anchor, onClose]);
  return <div ref={ref} className="dropdown-inpage" style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}>{children}</div>;
}

export function AppControls({ onAction, theme, compact = false }) {
  useLanguage();
  const [themeMenu, setThemeMenu] = useState(null);
  const lang = getLanguage();
  const themeLabel = (id) => { const th = themeById(id); return th.custom ? th.label : lang === 'ko' ? th.label : th.labelEn; };
  const openThemes = (el) => {
    if (windowDropdowns) { openDropdown('themes', el.getBoundingClientRect().toJSON(), themeListSize()).catch(() => setThemeMenu(el)); return; }
    setThemeMenu(themeMenu ? null : el);
  };
  const keep = (e) => e.preventDefault();
  return (
    <span className="app-controls">
      <span className="tb-split">
        <button className="tb-btn tb-split-main" title={t('tip_next_theme', { theme: themeLabel(nextThemeId(theme)) })} onMouseDown={keep} onClick={() => onAction('nextTheme')}>
          <Icon name="palette" /><Widest texts={[themeLabel(theme), ...allThemes().flatMap((th) => [th.label, th.labelEn])]} />
        </button>
        <button className="tb-btn tb-split-caret" title={t('tip_theme')} aria-label={t('tip_theme')} onMouseDown={keep} onClick={(e) => openThemes(e.currentTarget)}>
          <Icon name="chevronDown" size={14} />
        </button>
      </span>
      <button className="tb-btn tb-icon-only" title={lang === 'ko' ? 'Switch to English' : '한국어로 전환'} aria-label={t('tip_language')} onMouseDown={keep} onClick={() => onAction('toggleLanguage')}>
        <Flag country={lang === 'ko' ? 'gb' : 'kr'} width={22} />
      </button>
      <button className={`tb-btn ${compact ? 'tb-icon-only' : ''}`} data-cmd="settings" title={t('tip_settings')} onMouseDown={keep} onClick={() => onAction('settings')}>
        <Icon name="settings" />{!compact && <Widest k="settings" />}
      </button>
      <span className="tb-sep" />
      <button className={`tb-btn ${compact ? 'tb-icon-only' : ''}`} title={t('tip_about')} onMouseDown={keep} onClick={() => onAction('about')}>
        <Icon name="info" />{!compact && <Widest k="menu_info" />}
      </button>
      {themeMenu && (
        <InPageDropdown anchor={themeMenu} onClose={() => setThemeMenu(null)}>
          <ThemeList theme={theme} onPick={(id) => { setThemeMenu(null); onAction(`theme:${id}`); }} />
        </InPageDropdown>
      )}
    </span>
  );
}

const HOVER_OPEN_MS = 90;     // passing over the bar on the way to somewhere else opens nothing
const HOVER_CLOSE_MS = 280;   // time to reach the menu from its title

// menus: [{ id, labelKey, icon, items: () => [...] }]
export function MenuBar({ menus, onAction, theme, controls = false, panels = null, startOpen = false }) {
  useLanguage();
  useLayoutEffect(() => { syncWindowMinWidth(); });
  const [open, setOpen] = useState(null);
  const onDouble = (e) => { if (isDesktop && !e.target.closest('button, select, input')) windowControl('maximize'); };
  // { id, el, pinned }: opened by the pointer (closes when it leaves the title and the menu) or by a click (stays).
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (fn, ms) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  const keepOpen = () => clearTimeout(timer.current);
  const close = () => { keepOpen(); setOpen(null); };
  const clickMenu = (m, el) => { keepOpen(); setOpen(open && open.id === m.id && open.pinned ? null : { id: m.id, el, pinned: true }); };
  const hoverMenu = (m, el) => {
    if (open) { keepOpen(); if (open.id !== m.id) setOpen({ id: m.id, el, pinned: open.pinned }); return; }
    later(() => setOpen({ id: m.id, el, pinned: false }), HOVER_OPEN_MS);
  };
  const leaveMenu = () => { if (!open) keepOpen(); else if (!open.pinned) later(() => setOpen(null), HOVER_CLOSE_MS); };
  const current = open ? menus.find((m) => m.id === open.id) : null;
  return (
    <div className="toolbar menubar" onDoubleClick={onDouble}>
      <span className="tb-brand" data-tauri-drag-region>
        <img src="./icon.svg" alt="" width={16} height={16} className="tb-logo" draggable={false} data-tauri-drag-region />
        <span className="tb-title" data-tauri-drag-region>{t('appName')} v{buildInfo.version}</span>
      </span>
      <button type="button" className={`menu-btn start-nav ${startOpen ? 'open' : ''}`} title={t('tip_start')} aria-pressed={startOpen ? 'true' : 'false'} data-cmd="showStart"
        onMouseDown={(e) => e.preventDefault()} onClick={() => onAction('showStart')}>
        <Icon name="home" size={14} className="menu-icon" /><Widest k="start_nav" />
      </button>
      <span className="menus">
        {menus.map((m) => (
          <button key={m.id} className={`menu-btn ${open && open.id === m.id ? 'open' : ''}`} data-menu={m.id}
            onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) clickMenu(m, e.currentTarget); }}
            onMouseEnter={(e) => hoverMenu(m, e.currentTarget)} onMouseLeave={leaveMenu} aria-haspopup="menu" aria-expanded={open && open.id === m.id ? 'true' : 'false'}>
            {m.icon && <Icon name={m.icon} size={14} className="menu-icon" />}<Widest k={m.labelKey} className="menu-title" />
          </button>
        ))}
      </span>
      <span className="tb-spacer" data-tauri-drag-region />
      {controls && <AppControls onAction={onAction} theme={theme} />}
      <PanelToggles panels={panels} onAction={onAction} />
      {isDesktop && <WindowButtons />}
      {current && (
        <ContextMenu anchorEl={open.el} x={0} y={0} items={current.items()} className="menu-drop" onClose={close} onMouseEnter={keepOpen} onMouseLeave={leaveMenu}
          onPick={(id) => { close(); onAction(id); }} onAction={onAction} />
      )}
    </div>
  );
}

export default MenuBar;
