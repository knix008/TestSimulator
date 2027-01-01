import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  IconHome, IconFolder, IconOpen, IconImage, IconText, IconVideo, IconPhotos, IconCube, IconRecent, IconTrash, IconDown,
  IconWand, IconStop, IconExport, IconCamera, IconFit, IconOrbit, IconWireframe, IconGrid,
  IconAxes, IconRuler, IconBulb, IconBox, IconPanelLeftOpen, IconPanelRightOpen, IconTerminal,
  IconTheme, IconFlag, IconHelp, IconSettings, IconInfo, IconLayers, IconCheck, IconAlert, IconSliders,
  IconDownload, IconEye, IconClose, IconSave, IconPrint, IconPrinter3D, IconSparkles,
} from './Icons.jsx';
import WindowControls, { DragArea } from './WindowControls.jsx';
import { nextTheme, THEME_OPEN_SETTINGS } from '../lib/themes.js';
import { ThemeMenu } from './ThemePicker.jsx';
import { otherLang } from '../i18n.js';
import { api, isDesktop } from '../lib/platform.js';
import { EXPORT_FORMATS } from '../lib/formats.js';
import { VIEW_PRESETS } from '../lib/viewer3d.js';
import { sampleLabel } from '../lib/samples.js';
import { groupFamilies, shownVersion } from '../lib/modelFamilies.js';
import buildInfo from '../build-info.json';

// The window must never be narrow enough to hide a toolbar button. How much the
// row needs depends on the language, the UI font and whether button labels are
// shown, so it is measured from the laid-out toolbar and handed to the host as
// the window's minimum width rather than guessed as a constant.
// Both rows are measured; the wider one decides.
function rowWidth(bar, scroll) {
  const kids = bar && scroll ? [...scroll.children] : [];
  if (!kids.length) return 0;
  const gap = parseFloat(getComputedStyle(scroll).columnGap) || 0;
  // Every group is `flex: none`, so its laid-out width is its natural width
  // even while the row is scrolled. Margins are added by hand: the
  // separators carry 6px on each side.
  const content = kids.reduce((w, el) => {
    const cs = getComputedStyle(el);
    return w + el.getBoundingClientRect().width
      + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
  }, 0) + gap * (kids.length - 1);
  // Everything else on the row (right-hand buttons, padding), without the
  // stretch in the middle, which only needs a little room.
  const slack = bar.querySelector('.toolbar-drag, .toolbar-fill')?.getBoundingClientRect().width || 0;
  // The program's name may hide when room runs out, so it does not count.
  const nameEl = bar.querySelector('.toolbar-brand-text:not(.hidden)');
  const nameW = nameEl ? nameEl.getBoundingClientRect().width + 8 : 0;
  const chrome = bar.getBoundingClientRect().width - scroll.getBoundingClientRect().width - slack - nameW;
  return Math.ceil(chrome + content + (bar.querySelector('.toolbar-drag') ? 48 : 8)) + 2;
}

function useToolbarMinWidth(rows, deps) {
  const last = useRef(0);

  const measure = useCallback(() => {
    if (!isDesktop) return;
    const needed = Math.max(...rows.map(([bar, scroll]) => rowWidth(bar.current, scroll.current)));
    if (!Number.isFinite(needed) || needed <= 0) return;
    if (Math.abs(needed - last.current) < 2) return;
    last.current = needed;
    api?.win?.setMinWidth?.(needed)?.catch?.(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    measure();
    let cancelled = false;
    document.fonts?.ready?.then(() => { if (!cancelled) measure(); }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  useEffect(() => {
    const groups = rows.map(([, scroll]) => scroll.current).filter(Boolean);
    if (!isDesktop || !groups.length || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const sizes = new ResizeObserver(soon);
    const watch = () => {
      sizes.disconnect();
      for (const g of groups) for (const el of g.children) sizes.observe(el);
    };
    watch();
    const kids = new MutationObserver(() => { watch(); soon(); });
    for (const g of groups) kids.observe(g, { childList: true });
    return () => { cancelAnimationFrame(frame); sizes.disconnect(); kids.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);
}

// Every toolbar control carries a `title`, which the global Tooltip component
// turns into a fast custom tooltip.
export function ToolButton({ icon: Icon, label, tip, onClick, disabled, active, showLabel, className = '' }) {
  return (
    <button
      className={`tbtn${active ? ' active' : ''}${showLabel ? ' with-label' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={tip || label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : !!active}
    >
      <Icon size={18} />
      {showLabel ? <span className="tbtn-label">{label}</span> : null}
    </button>
  );
}

const MENU_LEAVE_MS = 140;

// A toolbar button that opens a small popup menu below itself.
//
// Pass `onAction` to split the control: the icon runs that action and only
// the chevron on the right opens the menu. `text` is shown next to the icon
// whatever the label setting (the model picker shows the model's name).
//
// The menu is rendered into <body> through a portal: the toolbar scrolls
// horizontally, and an overflow container clips absolutely positioned
// children.
export function MenuButton({
  icon: Icon, label, tip, menuTip, disabled, showLabel, children, width = 300, onAction,
  constrain = true, overflowWindow = false, menuValue, active = false, align = 'left', text = '', className = '',
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);

  const place = useCallback(() => {
    const el = btnRef.current;
    const pop = popRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = pop?.offsetWidth || width;
    const h = pop?.offsetHeight || 0;
    let left = align === 'right' ? r.right - w : r.left;
    let top = r.bottom + 6;
    if (constrain) {
      left = Math.max(6, Math.min(left, window.innerWidth - w - 6));
      if (h && top + h > window.innerHeight - 6) {
        const above = r.top - h - 6;
        top = above >= 6 ? above : Math.max(6, window.innerHeight - h - 6);
      }
    }
    setPos({ left, top });
  }, [align, constrain, width]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const reflow = () => place();
    place();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', reflow);
    window.addEventListener('scroll', reflow, true);
    let leaveTimer = 0;
    const onPointerMove = (e) => {
      const over = btnRef.current?.contains(e.target) || popRef.current?.contains(e.target);
      if (over) {
        if (leaveTimer) { window.clearTimeout(leaveTimer); leaveTimer = 0; }
        return;
      }
      if (!leaveTimer) leaveTimer = window.setTimeout(() => setOpen(false), MENU_LEAVE_MS);
    };
    document.addEventListener('pointermove', onPointerMove);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', reflow);
      window.removeEventListener('scroll', reflow, true);
      if (leaveTimer) window.clearTimeout(leaveTimer);
    };
  }, [open, place]);

  const openDetached = () => {
    if (!overflowWindow || !isDesktop || !api.win?.openThemePopup) return false;
    const el = btnRef.current;
    if (!el) return false;
    const r = el.getBoundingClientRect();
    void (async () => {
      const bounds = await api.win.getContentBounds?.();
      if (!bounds) {
        place();
        setOpen(true);
        return;
      }
      await api.win.openThemePopup({
        x: bounds.x + (align === 'right' ? r.right - width : r.left),
        y: bounds.y + r.bottom + 6,
        aboveY: bounds.y + r.top,
        width,
        current: menuValue,
        button: { x: bounds.x + r.left, y: bounds.y + r.top, width: r.width, height: r.height },
      });
    })();
    return true;
  };

  const toggle = () => {
    if (open) { setOpen(false); return; }
    if (openDetached()) return;
    place();
    setOpen(true);
  };

  const split = typeof onAction === 'function';
  const shown = text || (showLabel ? label : '');

  return (
    <span className={`menu-wrap${split ? ' split' : ''}${className ? ` ${className}` : ''}`} ref={btnRef}>
      {split ? (
        <>
          <button
            className={`tbtn${active ? ' active' : ''}${shown ? ' with-label' : ''}`}
            onClick={() => { setOpen(false); onAction(); }}
            disabled={disabled}
            title={tip || label}
            aria-label={label}
            aria-pressed={active}
          >
            <Icon size={18} />
            {shown ? <span className="tbtn-label">{shown}</span> : null}
          </button>
          <button
            className={`tbtn chevron${active || open ? ' active' : ''}`}
            onClick={toggle}
            disabled={disabled}
            title={menuTip || tip || label}
            aria-label={menuTip || label}
            aria-expanded={open}
            aria-haspopup="listbox"
          >
            <IconDown size={11} />
          </button>
        </>
      ) : (
        <button
          className={`tbtn${open ? ' active' : ''}${shown ? ' with-label' : ''}`}
          onClick={toggle}
          disabled={disabled}
          title={tip || label}
          aria-label={label}
          aria-expanded={open}
        >
          <Icon size={18} />
          {shown ? <span className="tbtn-label">{shown}</span> : null}
          <IconDown size={11} />
        </button>
      )}
      {open && pos ? createPortal(
        <div
          ref={popRef}
          className="dropdown"
          style={{ left: pos.left, top: pos.top, width }}
          onClick={() => setOpen(false)}
        >
          {children}
        </div>,
        document.body
      ) : null}
    </span>
  );
}

// The model picker: which image-to-3D model converts the next image.
// One entry per model; a model with several versions shows the
// version in use or last picked, with a button per version under it.
function ModelMenu({ models, current, remembered, onPick, onInstall, lang, t }) {
  const families = groupFamilies(models);
  return (
    <>
      <div className="dd-head"><span>{t('model.choose')}</span></div>
      <ul className="dd-list model-list">
        {families.map((fam) => {
          const m = shownVersion(fam, current, remembered);
          const status = m.status || 'unknown';
          const inUse = fam.versions.some((x) => x.id === current);
          return (
            <li key={fam.family} className="model-family">
              <div className="model-row">
                <button
                  className={`dd-item model-item${inUse ? ' active' : ''}`}
                  onClick={() => onPick(m.id)}
                  title={m.summary?.[lang] || m.summary?.en || m.name}
                >
                  {inUse ? <IconCheck size={15} /> : <IconLayers size={15} />}
                  <span className="model-item-text">
                    <span className="model-item-name">{m.name}</span>
                    <span className="model-item-sub">{m.summary?.[lang] || m.summary?.en || ''}</span>
                    <span className="model-item-meta">
                      <span className={`model-status s-${status}`}>{t(`model.status.${status}`, status)}</span>
                      {m.license ? <span>{m.license}</span> : null}
                      {m.size ? <span>{m.size}</span> : null}
                      {m.gated ? <span className="model-gated">{t('model.gated')}</span> : null}
                      {m.regionRestricted ? <span className="model-gated">{t('model.restricted')}</span> : null}
                    </span>
                  </span>
                </button>
                {status === 'not-installed' && onInstall ? (
                  <button
                    className="icon-btn"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onInstall(m.id); }}
                    title={t('model.installNow')}
                    aria-label={t('model.installNow')}
                  >
                    <IconDownload size={15} />
                  </button>
                ) : null}
              </div>
              {fam.versions.length > 1 ? (
                <div className="model-versions" role="group" aria-label={t('model.versionTip', { name: fam.name })}>
                  <span className="model-versions-label">{t('model.version')}</span>
                  {fam.versions.map((v) => (
                    <button
                      key={v.id}
                      className={`model-version${v.id === m.id ? ' shown' : ''}${v.id === current ? ' active' : ''}`}
                      onClick={() => onPick(v.id)}
                      title={`${v.name} · ${v.size} · ${t(`model.status.${v.status || 'unknown'}`, v.status)}`}
                      data-model-version={v.id}
                    >
                      {v.versionLabel || v.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {models.length === 0 ? <p className="dd-empty">{t('model.noEngine')}</p> : null}
      <p className="dd-note">{t('model.note')}</p>
    </>
  );
}

export default function Toolbar({
  settings, onSettings, hasModel, hasImage, busy, models, onHome, homeOpen, panelsLocked = false,
  onOpenFile, onOpenImage, onOpenModel, onOpenVideo, onOpenPhotos, onFromText, onOpenRecent, onRemoveRecent, onClearRecent, samples, onOpenSample,
  onConvert, onCancel, onPickModel, onInstallModel, onConvertSettings,
  onSave, onExport, onPrint, onPrint3d, onScreenshot, onFit, onView,
  onTheme, onLang, onHelp, onTutorial, onShowSettings, onAbout,
}) {
  const { t, i18n } = useTranslation();
  const showLabel = settings.showToolbarLabels;
  const barRef = useRef(null);
  const scrollRef = useRef(null);
  const toolsRef = useRef(null);
  const toolsScrollRef = useRef(null);
  const v = settings.view;
  const lang = i18n.language?.startsWith('en') ? 'en' : 'ko';

  // The program's name and version beside its icon, only while the row has
  // room for them: measured from the drag area's slack, with some hysteresis
  // so they do not flicker on and off at the threshold. The drag area never
  // gets narrower than its min-width, so running out of room shows up as the
  // buttons being cut off — the name gives way to them first (the window's
  // minimum width is measured without it).
  const [showName, setShowName] = useState(true);
  const nameRef = useRef(null);
  const nameWidth = useRef(160);   // measured while it shows
  useEffect(() => {
    const bar = barRef.current;
    const scroll = scrollRef.current;
    if (!bar || !scroll || typeof ResizeObserver === 'undefined') return undefined;
    const check = () => {
      const drag = bar.querySelector('.toolbar-drag');
      if (!drag) return;
      const slack = drag.getBoundingClientRect().width;
      const clipped = scroll.scrollWidth > scroll.clientWidth + 1;
      const el = nameRef.current;
      if (el && !el.classList.contains('hidden')) nameWidth.current = el.getBoundingClientRect().width + 8;
      setShowName((on) => (on ? !clipped && slack > 16 : !clipped && slack > nameWidth.current + 40));
    };
    const ro = new ResizeObserver(check);
    ro.observe(bar);
    ro.observe(scroll);
    check();
    return () => ro.disconnect();
  }, []);

  useToolbarMinWidth([[barRef, scrollRef], [toolsRef, toolsScrollRef]], [
    showLabel, i18n.language, settings.fontFamily, settings.fontSize, settings.fontWeight, settings.fontStyle,
    settings.model, models.length, busy,
  ]);

  // The detached theme popup (desktop) answers with the theme picked, or with
  // THEME_OPEN_SETTINGS from its Settings button.
  useEffect(() => {
    if (!isDesktop || !api.win?.onThemePicked) return undefined;
    return api.win.onThemePicked((id) => (id === THEME_OPEN_SETTINGS ? onShowSettings?.() : onTheme(id)));
  }, [onTheme, onShowSettings]);

  const toggleView = (key) => onSettings((s) => ({ ...s, view: { ...s.view, [key]: !s.view[key] } }));
  const toggle = (key) => onSettings((s) => ({ ...s, [key]: !s[key] }));
  const current = models.find((m) => m.id === settings.model);
  const modelName = settings.backend === 'stability' ? 'Stability AI API' : (current?.name || settings.model);

  return (
    <header className="app-bars">
      {/* The title bar: Home and the menus, then the panel buttons and the window's own
          buttons. Everything else is on the toolbar under it. */}
      <div className="toolbar title-bar" ref={barRef}>
        <div className="toolbar-brand" title={`MyMeshMaker v${buildInfo.version}`}>
          <img src="./icon.svg" alt="" width="22" height="22" />
          <span ref={nameRef} className={`toolbar-brand-text${showName ? '' : ' hidden'}`} aria-hidden={!showName}>
            <strong>MyMeshMaker</strong>
            <small>v{buildInfo.version}</small>
          </span>
        </div>
        <nav className="toolbar-scroll menu-bar" ref={scrollRef} aria-label={t('toolbar.menus')}>
          <ToolButton icon={IconHome} label={t('toolbar.home')} tip={t('tip.home')} onClick={onHome} active={homeOpen} showLabel />
          <MenuButton icon={IconFolder} label={t('toolbar.fileMenu')} tip={t('tip.fileMenu')} showLabel width={430}>
            <ul className="dd-list">
              <li><button className="dd-item" onClick={onOpenFile} title={t('tip.openFile')}>
                <IconOpen size={15} /><span className="dd-name wide">{t('toolbar.openFile')}</span><span className="dd-key">Ctrl+O</span></button></li>
              <li><button className="dd-item" onClick={onOpenImage} title={t('tip.openImage')}>
                <IconImage size={15} /><span className="dd-name wide">{t('toolbar.openImage')}</span></button></li>
              <li><button className="dd-item" onClick={onFromText} title={t('make.modeTip.text')}>
                <IconText size={15} /><span className="dd-name wide">{t('toolbar.fromText')}</span></button></li>
              <li><button className="dd-item" onClick={onOpenVideo} title={t('make.modeTip.video')}>
                <IconVideo size={15} /><span className="dd-name wide">{t('toolbar.openVideo')}</span></button></li>
              <li><button className="dd-item" onClick={onOpenPhotos} title={t('make.modeTip.photos')}>
                <IconPhotos size={15} /><span className="dd-name wide">{t('toolbar.openPhotos')}</span></button></li>
              <li><button className="dd-item" onClick={onOpenModel} title={t('tip.openModel')}>
                <IconCube size={15} /><span className="dd-name wide">{t('toolbar.openModel')}</span><span className="dd-key">Ctrl+Shift+O</span></button></li>
              <li><button className="dd-item" onClick={onSave} disabled={!hasModel} title={t('tip.save')}>
                <IconSave size={15} /><span className="dd-name wide">{t('toolbar.save')}</span><span className="dd-key">Ctrl+S</span></button></li>
              <li><button className="dd-item" onClick={() => onExport()} disabled={!hasModel} title={t('tip.export')}>
                <IconExport size={15} /><span className="dd-name wide">{t('toolbar.exportAs')}</span><span className="dd-key">Ctrl+Shift+S</span></button></li>
              <li><button className="dd-item" onClick={onPrint} disabled={!hasModel} title={t('tip.print')}>
                <IconPrint size={15} /><span className="dd-name wide">{t('toolbar.print')}</span><span className="dd-key">Ctrl+P</span></button></li>
              <li><button className="dd-item" onClick={onPrint3d} disabled={!hasModel} title={t('tip.print3d')} data-menu-print3d>
                <IconPrinter3D size={15} /><span className="dd-name wide">{t('toolbar.print3d')}</span><span className="dd-key">Ctrl+Shift+P</span></button></li>
              <li><button className="dd-item" onClick={onScreenshot} disabled={!hasModel} title={t('tip.screenshot')}>
                <IconCamera size={15} /><span className="dd-name wide">{t('toolbar.screenshot')}</span></button></li>
            </ul>
            <div className="dd-head">
              <span>{t('recent.title')}</span>
              {settings.recentFiles.length ? (
                <button
                  className="linkish"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onClearRecent(); }}
                  title={t('recent.clear')}
                >
                  <IconTrash size={13} /> {t('recent.clear')}
                </button>
              ) : null}
            </div>
            {settings.recentFiles.length === 0 ? (
              <p className="dd-empty">{t('recent.empty')}</p>
            ) : (
              <ul className="dd-list">
                {settings.recentFiles.map((f) => (
                  <li key={f.path || f.name}>
                    <button className="dd-item" onClick={() => onOpenRecent(f)} title={f.path || f.name}>
                      {f.kind === 'model' ? <IconCube size={15} /> : <IconImage size={15} />}
                      <span className="dd-name">{f.name}</span>
                      <span className="dd-dir">{f.dir || ''}</span>
                    </button>
                    <button
                      className="icon-btn"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); onRemoveRecent(f.path || f.name); }}
                      title={t('recent.remove')}
                    >
                      <IconClose size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {samples ? (
              <>
                <div className="dd-head"><span>{t('samples.title')}</span></div>
                <ul className="dd-list">
                  {['results', 'videos', 'models'].flatMap((g) => samples[g].map((e) => (
                    <li key={e.file}>
                      <button className="dd-item" onClick={() => onOpenSample(e)} title={e.file}>
                        {g === 'videos' ? <IconVideo size={15} /> : g === 'results' ? <IconWand size={15} /> : <IconCube size={15} />}
                        <span className="dd-name">{sampleLabel(e, lang)}</span>
                        <span className="dd-dir">{e.file.split('/').pop()}</span>
                      </button>
                    </li>
                  )))}
                </ul>
              </>
            ) : null}
          </MenuButton>
          <MenuButton icon={IconEye} label={t('toolbar.viewGroup')} tip={t('tip.viewMenu')} showLabel width={240} className="menu-view">
            <ul className="dd-list">
              <li><button className="dd-item" onClick={onFit} title={t('tip.fit')}>
                <IconFit size={15} /><span className="dd-name wide">{t('toolbar.fit')}</span><span className="dd-key">F</span></button></li>
              {Object.keys(VIEW_PRESETS).map((name) => (
                <li key={name}>
                  <button className="dd-item" onClick={() => onView(name)} title={t(`view.${name}`)}>
                    <IconEye size={15} /><span className="dd-name wide">{t(`view.${name}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="dd-head"><span>{t('toolbar.showHide')}</span></div>
            <ul className="dd-list">
              <li><button className="dd-item" onClick={() => toggleView('autoRotate')} title={t('tip.autoRotate')} aria-pressed={!!v.autoRotate}>
                <IconOrbit size={15} /><span className="dd-name wide">{t('toolbar.autoRotate')}</span>{v.autoRotate ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('wireframe')} title={t('tip.wireframe')} aria-pressed={!!v.wireframe}>
                <IconWireframe size={15} /><span className="dd-name wide">{t('toolbar.wireframe')}</span>{v.wireframe ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('grid')} title={t('tip.grid')} aria-pressed={!!v.grid}>
                <IconGrid size={15} /><span className="dd-name wide">{t('toolbar.grid')}</span>{v.grid ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('axes')} title={t('tip.axes')} aria-pressed={!!v.axes}>
                <IconAxes size={15} /><span className="dd-name wide">{t('toolbar.axes')}</span>{v.axes ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('rulers')} title={t('tip.rulers')} aria-pressed={!!v.rulers}>
                <IconRuler size={15} /><span className="dd-name wide">{t('toolbar.rulers')}</span>{v.rulers ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('boundingBox')} title={t('tip.bbox')} aria-pressed={!!v.boundingBox}>
                <IconBox size={15} /><span className="dd-name wide">{t('toolbar.bbox')}</span>{v.boundingBox ? <IconCheck size={14} /> : null}</button></li>
              <li><button className="dd-item" onClick={() => toggleView('showLightHelpers')} title={t('tip.lights')} aria-pressed={!!v.showLightHelpers}>
                <IconBulb size={15} /><span className="dd-name wide">{t('toolbar.lights')}</span>{v.showLightHelpers ? <IconCheck size={14} /> : null}</button></li>
            </ul>
          </MenuButton>
          <MenuButton
            icon={IconExport}
            label={t('toolbar.export')}
            tip={t('tip.exportMenu')}
            showLabel
            width={580}
            disabled={!hasModel}
          >
            <div className="dd-head"><span>{t('toolbar.exportAs')}</span></div>
            <ul className="dd-list two">
              {EXPORT_FORMATS.map((f) => (
                <li key={f.id}>
                  <button className={`dd-item${settings.exportFormat === f.id ? ' active' : ''}`} onClick={() => onExport(f.id)} title={f.name}>
                    <IconExport size={15} /><span className="dd-name wide">{f.name}</span>
                    <span className="dd-key">{t(`formats.${f.textures ? 'textures' : f.points ? 'points' : f.colors === false ? 'shape' : 'colors'}`)}</span>
                  </button>
                </li>
              ))}
              <li><button className="dd-item" onClick={onPrint3d} title={t('tip.print3d')} data-export-print3d>
                <IconPrinter3D size={15} /><span className="dd-name wide">{t('toolbar.print3d')}</span><span className="dd-key">3MF · STL</span></button></li>
              <li><button className="dd-item" onClick={onScreenshot} title={t('tip.screenshot')}>
                <IconCamera size={15} /><span className="dd-name wide">{t('toolbar.screenshotPng')}</span></button></li>
            </ul>
          </MenuButton>
          <MenuButton icon={IconHelp} label={t('toolbar.helpMenu')} tip={t('tip.helpMenu')} showLabel width={240} className="menu-help">
          <ul className="dd-list">
            <li><button className="dd-item" onClick={onHelp} title={t('tip.help')}>
              <IconHelp size={15} /><span className="dd-name wide">{t('toolbar.help')}</span><span className="dd-key">F1</span></button></li>
            <li><button className="dd-item" onClick={onTutorial} title={t('tutorial.open')} data-help-tutorial>
              <IconSparkles size={15} /><span className="dd-name wide">{t('tutorial.title')}</span></button></li>
            <li><button className="dd-item" onClick={onAbout} title={t('tip.about')}>
              <IconInfo size={15} /><span className="dd-name wide">{t('toolbar.about')}</span></button></li>
          </ul>
          </MenuButton>
        </nav>

        <DragArea />

        <div className="toolbar-group panel-toggles" role="group" aria-label={t('toolbar.panels')}>
          {/* Nothing to show beside or under the start screen: off while it is up. */}
          <ToolButton icon={IconPanelLeftOpen} label={t('toolbar.leftPanel')} tip={panelsLocked ? t('tip.panelsOnStart') : t('tip.leftPanel')} onClick={() => toggle('leftPanel')} active={!panelsLocked && settings.leftPanel} disabled={panelsLocked} />
          <ToolButton icon={IconPanelRightOpen} label={t('toolbar.rightPanel')} tip={panelsLocked ? t('tip.panelsOnStart') : t('tip.rightPanel')} onClick={() => toggle('rightPanel')} active={!panelsLocked && settings.rightPanel} disabled={panelsLocked} />
          <ToolButton icon={IconTerminal} label={t('toolbar.log')} tip={panelsLocked ? t('tip.panelsOnStart') : t('tip.log')} onClick={() => toggle('logPanel')} active={!panelsLocked && settings.logPanel} disabled={panelsLocked} />
        </div>
        <WindowControls />
      </div>

      <div className="toolbar tool-bar" ref={toolsRef}>
        <div className="toolbar-scroll" ref={toolsScrollRef}>
          <div className="toolbar-group" role="group">
          <ToolButton icon={IconOpen} label={t('toolbar.openFile')} tip={t('tip.openFile')} onClick={onOpenFile} showLabel={showLabel} />
          <ToolButton icon={IconSave} label={t('toolbar.save')} tip={t('tip.save')} onClick={onSave} disabled={!hasModel} showLabel={showLabel} />
          <ToolButton icon={IconPrint} label={t('toolbar.print')} tip={t('tip.print')} onClick={onPrint} disabled={!hasModel} showLabel={showLabel} />
          </div>
          <div className="toolbar-sep" />
          <div className="toolbar-group" role="group">
          <ToolButton icon={IconImage} label={t('toolbar.openImage')} tip={t('tip.openImage')} onClick={onOpenImage} showLabel={showLabel} />
          <ToolButton icon={IconText} label={t('toolbar.fromText')} tip={t('make.modeTip.text')} onClick={onFromText} showLabel={showLabel} />
          <ToolButton icon={IconVideo} label={t('toolbar.openVideo')} tip={t('make.modeTip.video')} onClick={onOpenVideo} showLabel={showLabel} />
          <ToolButton icon={IconPhotos} label={t('toolbar.openPhotos')} tip={t('make.modeTip.photos')} onClick={onOpenPhotos} showLabel={showLabel} />
          <ToolButton icon={IconCube} label={t('toolbar.openModel')} tip={t('tip.openModel')} onClick={onOpenModel} showLabel={showLabel} />
        </div>
          <div className="toolbar-sep" />
          <div className="toolbar-group convert-group" role="group" aria-label={t('toolbar.convert')}>
          <MenuButton
            icon={IconLayers}
            label={t('toolbar.model')}
            tip={t('tip.model', { name: modelName })}
            text={modelName}
            width={400}
            className="model-picker"
            disabled={settings.backend === 'stability'}
          >
            <ModelMenu models={models} current={settings.model} remembered={settings.modelVersions} onPick={onPickModel} onInstall={onInstallModel} lang={lang} t={t} />
          </MenuButton>
          {busy ? (
            <button className="tbtn with-label danger" onClick={onCancel} title={t('tip.cancel')}>
              <IconStop size={18} /><span className="tbtn-label">{t('toolbar.cancel')}</span>
            </button>
          ) : (
            <button className="tbtn with-label primary" onClick={onConvert} disabled={!hasImage} title={t('tip.convert')}>
              <IconWand size={18} /><span className="tbtn-label">{t('toolbar.convert')}</span>
            </button>
          )}
          <button className="tbtn" onClick={onConvertSettings} title={t('tip.convertSettings')} aria-label={t('toolbar.convertSettings')}>
            <IconSliders size={18} />
          </button>
        </div>
          <div className="toolbar-sep" />
          <div className="toolbar-group" role="group" aria-label={t('toolbar.viewGroup')}>
          <ToolButton icon={IconCamera} label={t('toolbar.screenshot')} tip={t('tip.screenshot')} onClick={onScreenshot} disabled={!hasModel} showLabel={showLabel} />
          <ToolButton icon={IconFit} label={t('toolbar.fit')} tip={t('tip.fit')} onClick={onFit} showLabel={showLabel} />
          <ToolButton icon={IconOrbit} label={t('toolbar.autoRotate')} tip={t('tip.autoRotate')} onClick={() => toggleView('autoRotate')} active={v.autoRotate} showLabel={showLabel} />
          <ToolButton icon={IconWireframe} label={t('toolbar.wireframe')} tip={t('tip.wireframe')} onClick={() => toggleView('wireframe')} active={v.wireframe} showLabel={showLabel} />
          <ToolButton icon={IconGrid} label={t('toolbar.grid')} tip={t('tip.grid')} onClick={() => toggleView('grid')} active={v.grid} showLabel={showLabel} />
          <ToolButton icon={IconAxes} label={t('toolbar.axes')} tip={t('tip.axes')} onClick={() => toggleView('axes')} active={v.axes} showLabel={showLabel} />
          <ToolButton icon={IconRuler} label={t('toolbar.rulers')} tip={t('tip.rulers')} onClick={() => toggleView('rulers')} active={v.rulers} showLabel={showLabel} />
          <ToolButton icon={IconBox} label={t('toolbar.bbox')} tip={t('tip.bbox')} onClick={() => toggleView('boundingBox')} active={v.boundingBox} showLabel={showLabel} />
          <ToolButton icon={IconBulb} label={t('toolbar.lights')} tip={t('tip.lights')} onClick={() => toggleView('showLightHelpers')} active={v.showLightHelpers} showLabel={showLabel} />
          </div>
        </div>
        <div className="toolbar-fill" />
        {/* Theme, language, settings and about: always at the right end. */}
        <div className="toolbar-right">
        <MenuButton
          icon={IconTheme}
          label={t('toolbar.theme')}
          tip={t('tip.theme', { name: nextTheme(settings.theme, settings.customThemes) })}
          menuTip={t('tip.themePick')}
          width={400}
          constrain={false}
          overflowWindow
          align="right"
          menuValue={settings.theme}
          onAction={() => onTheme(nextTheme(settings.theme, settings.customThemes))}
        >
          <ThemeMenu
            current={settings.theme}
            customThemes={settings.customThemes}
            onPick={onTheme}
            onOpenSettings={onShowSettings}
            labelledBy={t('toolbar.theme')}
          />
        </MenuButton>
        <ToolButton
          icon={(p) => <IconFlag lang={otherLang(settings.lang)} {...p} />}
          label={t('toolbar.lang')}
          tip={t('tip.lang')}
          onClick={() => onLang()}
        />
        <ToolButton icon={IconSettings} label={t('toolbar.settings')} tip={t('tip.settings')} onClick={onShowSettings} />
        <ToolButton icon={IconInfo} label={t('toolbar.about')} tip={t('tip.about')} onClick={onAbout} />
        </div>
      </div>
    </header>
  );
}
