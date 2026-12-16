import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  IconOpen, IconUrl, IconFolderOpen, IconRecent, IconSave, IconUndo, IconRedo, IconCopy,
  IconSelectAll, IconMarquee, IconHand, IconImage, IconHighlight, IconBookmark, IconComment,
  IconPrev, IconNext, IconZoomIn, IconZoomOut, IconMinus, IconPlus,
  IconRotateLeft, IconRotateRight,
  IconSettings, IconFlag, IconTheme, IconTrash, IconDown, IconExport,
  IconSelectText, IconPrint, IconPageSingle, IconPageContinuous, IconPageSpread,
  IconFitPage, IconFitWidth, IconFitHeight, IconActual, IconGallery, IconStar, IconLibrary, IconHome, IconInfo,
} from './Icons.jsx';
import { nextTheme, THEME_OPEN_SETTINGS } from '../lib/themes.js';
import { ThemeMenu } from './ThemePicker.jsx';
import { otherLang } from '../i18n.js';
import { api, isDesktop } from '../lib/platform.js';
import { isShelfPath } from '../lib/folders.js';
import { MIN_FONT_SIZE, MAX_FONT_SIZE } from '../lib/ebook/layout.js';
import { stepPage, FIT_ZOOM_MODES, zoomModeLabelKey, VIEW_FIT_BUTTONS, fitButtonDisabled } from '../lib/view.js';

const FIT_ICONS = {
  'fit-page': IconFitPage,
  actual: IconActual,
  'fit-width': IconFitWidth,
  'fit-height': IconFitHeight,
};

// The window must never be narrow enough to hide a toolbar button. How much the
// row needs depends on the language, the UI font and whether button labels are
// shown, so it is measured from the laid-out toolbar and handed to the main
// process as the window's minimum width rather than guessed as a constant.
// The least room the book's name gets in the title bar, between its buttons.
const TITLE_ROOM = 160;

function useToolbarMinWidth(barRef, scrollRef, deps) {
  const last = useRef(0);

  const measure = useCallback(() => {
    if (!isDesktop) return;
    const bar = barRef.current;
    const scroll = scrollRef.current;
    if (!bar || !scroll) return;
    const kids = [...scroll.children];
    if (!kids.length) return;
    const gap = parseFloat(getComputedStyle(scroll).columnGap) || 0;
    // Every group is `flex: none`, so its laid-out width is its natural width
    // even while the row is scrolled — the sum is what the row really wants.
    // Margins have to be added by hand: a border box does not include them, and
    // the separators carry 6px on each side, which is most of a button.
    const content = kids.reduce((w, el) => {
      const cs = getComputedStyle(el);
      return w + el.getBoundingClientRect().width
        + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
    }, 0) + gap * (kids.length - 1)
      + (parseFloat(getComputedStyle(scroll).paddingLeft) || 0) + (parseFloat(getComputedStyle(scroll).paddingRight) || 0);
    // Everything else on the row: the toolbar's own padding, the gap and the
    // app group pinned to the right.
    const chrome = bar.getBoundingClientRect().width - scroll.getBoundingClientRect().width;
    // The title bar has buttons of its own (Home, the menu bar, theme,
    // language, settings, help, the window buttons); they must all stay in view
    // too, with some room left for the book's name between them.
    let titleBar = 0;
    const tb = document.querySelector('.titlebar');
    if (tb) {
      for (const el of tb.children) {
        if (el.classList.contains('titlebar-drag')) continue;
        const cs = getComputedStyle(el);
        titleBar += el.getBoundingClientRect().width + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
      }
      titleBar += TITLE_ROOM;
    }
    const needed = Math.ceil(Math.max(chrome + content, titleBar)) + 2;
    if (!Number.isFinite(needed) || needed <= 0) return;
    if (Math.abs(needed - last.current) < 2) return;
    last.current = needed;
    api?.win?.setMinWidth?.(needed)?.catch?.(() => {});
  }, [barRef, scrollRef]);

  // Anything that changes a label — language, the label toggle, the UI font —
  // changes the answer, and so does a font that only finishes loading later.
  useLayoutEffect(() => {
    measure();
    let cancelled = false;
    document.fonts?.ready?.then(() => { if (!cancelled) measure(); }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  // Groups also come and go with the document (aA, …); a toolbar that grew must widen the window too.
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!isDesktop || !scroll || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const sizes = new ResizeObserver(soon);
    const watch = () => {
      sizes.disconnect();
      for (const el of scroll.children) sizes.observe(el);
      for (const el of document.querySelector('.titlebar')?.children || []) sizes.observe(el);
    };
    watch();
    const kids = new MutationObserver(() => { watch(); soon(); });
    kids.observe(scroll, { childList: true });
    const tb = document.querySelector('.titlebar');
    if (tb) kids.observe(tb, { childList: true });
    return () => { cancelAnimationFrame(frame); sizes.disconnect(); kids.disconnect(); };
  }, [measure, scrollRef]);
}

// Every toolbar control carries a `title`, which the global Tooltip component
// turns into a fast custom tooltip.
function ToolButton({ icon: Icon, label, tip, onClick, disabled, active, showLabel }) {
  return (
    <button
      className={`tbtn${active ? ' active' : ''}${showLabel ? ' with-label' : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={tip || label}
      aria-label={label}
    >
      <Icon size={18} />
      {showLabel ? <span className="tbtn-label">{label}</span> : null}
    </button>
  );
}

const MENU_LEAVE_MS = 140;

// A toolbar button that opens a small popup menu below itself.
//
// Pass `onAction` to split the control: the icon runs that action (cycle a
// theme, …) and only the chevron on the right opens the menu.
//
// The menu is rendered into <body> through a portal: the toolbar scrolls
// horizontally, and an overflow container clips absolutely positioned
// children — which silently hid the whole recent-files list.
function MenuButton({
  icon: Icon, label, tip, menuTip, disabled, showLabel, children, width = 300, onAction,
  constrain = true, overflowWindow = false, menuValue, active = false, align = 'left',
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
    // A button near the right edge (the title bar's theme button) opens its
    // menu leftwards, so the menu ends under the button instead of off screen.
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
    // Any scroll (the toolbar's own, or the page area) moves the anchor.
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
        button: {
          x: bounds.x + r.left,
          y: bounds.y + r.top,
          width: r.width,
          height: r.height,
        },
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

  return (
    <span className={`menu-wrap${split ? ' split' : ''}`} ref={btnRef}>
      {split ? (
        <>
          <button
            className={`tbtn${active ? ' active' : ''}${showLabel ? ' with-label' : ''}`}
            onClick={() => { setOpen(false); onAction(); }}
            disabled={disabled}
            title={tip || label}
            aria-label={label}
            aria-pressed={active}
          >
            <Icon size={18} />
            {showLabel ? <span className="tbtn-label">{label}</span> : null}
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
          className={`tbtn${open ? ' active' : ''}${showLabel ? ' with-label' : ''}`}
          onClick={toggle}
          disabled={disabled}
          title={tip || label}
          aria-label={label}
          aria-expanded={open}
        >
          <Icon size={18} />
          {showLabel ? <span className="tbtn-label">{label}</span> : null}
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

export default function Toolbar({
  settings, doc, pageNumber, numPages, scale, hasSelection, dirty,
  history, tool, onTool, panel,
  onCopyText, onSelectPage, onExtractImages,
  onHighlight, onComment, onComments, onBookmarks, onBookmark,
  onGoToPage, onZoom, onZoomMode, onRotate, onLayout, onPageEffect,
  onSearch, onTogglePanel, onToggleInfo,
  galleryOpen = false, onGallery, libraryOpen = false, onLibrary,
  bookFontSize = null, onBookFontSize, onPrint, onExport,
  onOpen, onOpenFolder, onOpenUrl, onSave, onOpenRecent, onRemoveRecent, onClearRecent, isFavoritePath, onToggleFavorite,
  appButtons = null,
}) {
  // Home and the menu bar (every command) live in the title bar. The toolbar
  // keeps the everyday file commands, what works on the open book and, pinned
  // at the right end, theme, language, settings and About (`appButtons`).
  const { t, i18n } = useTranslation();
  const [pageInput, setPageInput] = useState(String(pageNumber));
  const showLabel = settings.showToolbarLabels;
  const barRef = useRef(null);
  const scrollRef = useRef(null);

  useToolbarMinWidth(barRef, scrollRef, [
    showLabel, i18n.language, settings.fontFamily, settings.fontSize, bookFontSize != null,
    settings.fontWeight, settings.fontStyle, !!doc, numPages,
  ]);

  useEffect(() => { setPageInput(String(pageNumber)); }, [pageNumber]);

  const commitPage = () => {
    const n = parseInt(pageInput, 10);
    if (Number.isFinite(n) && n >= 1 && n <= numPages) onGoToPage(n);
    else setPageInput(String(pageNumber));
  };

  const zoomPercent = Math.round(scale * 100);

  return (
    <div className="toolbar" ref={barRef}>
      {/* One row. Each kind is a toolbar control; extras of that kind sit
          in its dropdown so the same command is never shown twice. */}
      <div className="toolbar-scroll" ref={scrollRef}>

      {/* File: open (the chevron lists URL, folder and the recent files), save,
          print, export to another format. Every other file command is in the
          menu bar's File menu. */}
      <div className="toolbar-group" role="group" aria-label={t('menubar.file')} data-file-group>
        <OpenButton
          settings={settings}
          showLabel={showLabel}
          onOpen={onOpen}
          onOpenFolder={onOpenFolder}
          onOpenUrl={onOpenUrl}
          onOpenRecent={onOpenRecent}
          onRemoveRecent={onRemoveRecent}
          onClearRecent={onClearRecent}
          isFavoritePath={isFavoritePath}
          onToggleFavorite={onToggleFavorite}
        />
        {onSave ? (
          <ToolButton icon={IconSave} label={t('toolbar.save')} tip={`${t('tip.save')} (Ctrl+S)`} onClick={onSave} disabled={!doc} showLabel={showLabel} />
        ) : null}
        {onPrint ? (
          <ToolButton icon={IconPrint} label={t('toolbar.print')} tip={`${t('tip.print')} (Ctrl+P)`} onClick={onPrint} disabled={!doc} showLabel={showLabel} />
        ) : null}
        {onExport ? (
          <ToolButton icon={IconExport} label={t('toolbar.export')} tip={`${t('tip.export')} (Ctrl+E)`} onClick={onExport} disabled={!doc} showLabel={showLabel} />
        ) : null}
      </div>

      <div className="toolbar-sep" />

      {/* The four tools are one toggle group: exactly one is on (Text at every
          launch), picking another switches the rest off. Usable before a
          book is open, so the current choice is always plain to see. */}
      <div className="toolbar-group tool-picker" role="radiogroup" aria-label={t('toolbar.toolGroup')} data-tool-picker>
        {[
          { id: 'text', icon: IconSelectText, label: t('toolbar.toolText'), tip: t('tip.textTool') },
          { id: 'image', icon: IconImage, label: t('toolbar.toolImage'), tip: t('tip.imageTool') },
          { id: 'region', icon: IconMarquee, label: t('toolbar.toolRegion'), tip: t('tip.regionTool') },
          { id: 'read', icon: IconHand, label: t('toolbar.toolRead'), tip: t('tip.readTool') },
        ].map((item) => (
          <button
            key={item.id}
            className={`tbtn tool-btn${tool === item.id ? ' active' : ''}`}
            onClick={() => onTool(item.id)}
            title={item.tip}
            aria-label={item.label}
            role="radio"
            aria-checked={tool === item.id}
          >
            <item.icon size={18} />
          </button>
        ))}
      </div>

      <div className="toolbar-sep" />

      <div className="toolbar-group" role="group" aria-label={t('toolbar.copyMenu')}>
        <MenuButton
          icon={IconCopy}
          label={t('toolbar.copyMenu')}
          tip={t('tip.copyText')}
          menuTip={t('tip.copyMenu')}
          showLabel={showLabel}
          width={260}
          onAction={() => { if (hasSelection) onCopyText(); }}
        >
          <ul className="dd-list">
            <li><button className="dd-item" onClick={onCopyText} disabled={!hasSelection} title={t('tip.copyText')}>
              <IconCopy size={15} /><span className="dd-name wide">{t('toolbar.copyText')}</span><span className="dd-key">Ctrl+C</span></button></li>
            <li><button className="dd-item" onClick={onSelectPage} disabled={!doc} title={t('tip.selectAll')}>
              <IconSelectAll size={15} /><span className="dd-name wide">{t('toolbar.selectAll')}</span><span className="dd-key">Ctrl+A</span></button></li>
            <li><button className="dd-item" onClick={onHighlight} disabled={!hasSelection} title={t('tip.highlight')}>
              <IconHighlight size={15} /><span className="dd-name wide">{t('toolbar.highlight')}</span></button></li>
            <li><button className="dd-item" onClick={onComment} disabled={!hasSelection} title={t('tip.comment')}>
              <IconComment size={15} /><span className="dd-name wide">{t('menu.comment')}</span></button></li>
            <li><button className="dd-item" onClick={() => onExtractImages(pageNumber)} disabled={!doc} title={t('tip.images')}>
              <IconImage size={15} /><span className="dd-name wide">{t('toolbar.images')}</span></button></li>
            <li><button className="dd-item" onClick={onBookmark} disabled={!doc} title={t('menu.addBookmark')}>
              <IconBookmark size={15} /><span className="dd-name wide">{t('menu.addBookmark')}</span></button></li>
          </ul>
        </MenuButton>
      </div>

      <div className="toolbar-sep" />

      {/* Undo / redo, just before the page controls */}
      <div className="toolbar-group">
        <ToolButton
          icon={IconUndo}
          label={t('toolbar.undo')}
          tip={history.canUndo && history.undoLabel ? `${t('toolbar.undo')}: ${history.undoLabel}` : t('tip.undo')}
          onClick={history.undo}
          disabled={!history.canUndo}
          showLabel={showLabel}
        />
        <ToolButton
          icon={IconRedo}
          label={t('toolbar.redo')}
          tip={history.canRedo && history.redoLabel ? `${t('toolbar.redo')}: ${history.redoLabel}` : t('tip.redo')}
          onClick={history.redo}
          disabled={!history.canRedo}
          showLabel={showLabel}
        />
      </div>

      <div className="toolbar-sep" />

      {/* Navigation */}
      <div className="toolbar-group">
        {/* Previous / next stay in every view: a row that changed width with
            the view changed the window's minimum width, and so the window. */}
        <ToolButton icon={IconPrev} label={t('toolbar.prevPage')} tip={t('toolbar.prevPage')} onClick={() => onGoToPage(stepPage(settings.pageLayout, pageNumber, -1, numPages))} disabled={!doc || stepPage(settings.pageLayout, pageNumber, -1, numPages) === pageNumber} />
        <span className="page-box">
          <input
            className="page-input"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={commitPage}
            onKeyDown={(e) => { if (e.key === 'Enter') commitPage(); }}
            disabled={!doc}
            title={t('tip.page')}
            aria-label={t('tip.page')}
          />
          <span className="page-total">/ {numPages || 0}</span>
        </span>
        <ToolButton icon={IconNext} label={t('toolbar.nextPage')} tip={t('toolbar.nextPage')} onClick={() => onGoToPage(stepPage(settings.pageLayout, pageNumber, 1, numPages))} disabled={!doc || stepPage(settings.pageLayout, pageNumber, 1, numPages) === pageNumber} />
      </div>

      <div className="toolbar-sep" />

      <div className="toolbar-group" role="group" aria-label={t('toolbar.layout')}>
        <ToolButton
          icon={IconPageSingle}
          label={t('toolbar.layoutSingle')}
          tip={t('tip.layoutSingle')}
          onClick={() => onLayout('single')}
          disabled={!doc}
          active={settings.pageLayout === 'single'}
          showLabel={showLabel}
        />
        <ToolButton
          icon={IconPageContinuous}
          label={t('toolbar.layoutContinuous')}
          tip={t('tip.layoutContinuous')}
          onClick={() => onLayout('continuous')}
          disabled={!doc}
          active={settings.pageLayout === 'continuous'}
          showLabel={showLabel}
        />
        <ToolButton
          icon={IconPageSpread}
          label={t('toolbar.layoutTwoPage')}
          tip={t('tip.layoutTwoPage')}
          onClick={() => onLayout('spread')}
          disabled={!doc}
          active={settings.pageLayout === 'spread'}
          showLabel={showLabel}
        />
      </div>

      {/* Go to first / last page and the page-turn effect are in the menu bar
          (Go, View): every pixel of toolbar is window minimum width. */}

      <div className="toolbar-sep" />

      {/* Zoom, with the rest of the view commands in one menu */}
      <div className="toolbar-group">
        <ToolButton icon={IconZoomOut} label={t('toolbar.zoomOut')} tip={t('tip.zoomOut')} onClick={() => onZoom(-1)} disabled={!doc} />
        <select
          className="zoom-select"
          value={settings.zoomMode === 'custom' ? 'custom' : settings.zoomMode}
          onChange={(e) => onZoomMode(e.target.value)}
          disabled={!doc}
          title={t('tip.zoom')}
          aria-label={t('tip.zoom')}
        >
          {FIT_ZOOM_MODES.map((m) => (
            <option key={m} value={m}>{t(`toolbar.${zoomModeLabelKey(m)}`)}</option>
          ))}
          <option value="custom">{zoomPercent}%</option>
        </select>
        <ToolButton icon={IconZoomIn} label={t('toolbar.zoomIn')} tip={t('tip.zoomIn')} onClick={() => onZoom(1)} disabled={!doc} />
      </div>

      {/* Font size of a reflowable e-book: aA, smaller, the size, larger.
          A PDF (or a scanned / pictured book) has its type fixed in the page,
          so the control is only there for books the reader lays out itself. */}
      {bookFontSize != null ? (
        <div className="toolbar-group font-size-group" role="group" aria-label={t('toolbar.fontSize')} data-book-font>
          <span className="font-aa" title={t('tip.fontSize')} aria-hidden="true">aA</span>
          <ToolButton
            icon={IconMinus}
            label={t('toolbar.fontSmaller')}
            tip={t('tip.fontSmaller')}
            onClick={() => onBookFontSize(-1)}
            disabled={bookFontSize <= MIN_FONT_SIZE}
          />
          <span className="font-size-value" title={t('tip.fontSize')} aria-live="polite">{bookFontSize}px</span>
          <ToolButton
            icon={IconPlus}
            label={t('toolbar.fontLarger')}
            tip={t('tip.fontLarger')}
            onClick={() => onBookFontSize(1)}
            disabled={bookFontSize >= MAX_FONT_SIZE}
          />
        </div>
      ) : null}

      <div className="toolbar-group" role="group" aria-label={t('toolbar.viewFit')} data-view-fit>
        {VIEW_FIT_BUTTONS.map(({ mode, key }) => (
          <ToolButton
            key={mode}
            icon={FIT_ICONS[mode]}
            label={t(`toolbar.${key}`)}
            tip={t(`tip.${key}`)}
            onClick={() => onZoomMode(mode)}
            active={!!doc && settings.zoomMode === mode}
            disabled={fitButtonDisabled(mode, { hasDoc: !!doc })}
            showLabel={showLabel}
          />
        ))}
      </div>

      {/* Rotate: two plain buttons, right then left (no drop-down). */}
      <div className="toolbar-group" role="group" aria-label={t('toolbar.rotate')} data-rotate>
        <ToolButton
          icon={IconRotateRight}
          label={t('toolbar.rotateRight')}
          tip={t('tip.rotateRight')}
          onClick={() => onRotate(90)}
          disabled={!doc}
          showLabel={showLabel}
        />
        <ToolButton
          icon={IconRotateLeft}
          label={t('toolbar.rotateLeft')}
          tip={t('tip.rotateLeft')}
          onClick={() => onRotate(-90)}
          disabled={!doc}
          showLabel={showLabel}
        />
      </div>
      </div>

      {/* Opened files, library and the app buttons — pinned to the right
          edge, always visible. The panel fold buttons are in the title bar. */}
      <div className="toolbar-right">
        {onGallery ? (
          <ToolButton icon={IconGallery} label={t('toolbar.gallery')} tip={t('tip.gallery')} onClick={onGallery} active={galleryOpen} />
        ) : null}
        {onLibrary ? (
          <ToolButton icon={IconLibrary} label={t('toolbar.library')} tip={t('tip.library')} onClick={onLibrary} active={libraryOpen} />
        ) : null}
        {appButtons ? <><div className="toolbar-sep" />{appButtons}</> : null}
      </div>
    </div>
  );
}

// The Home button (start screen), at the left of the title bar; the menu
// bar follows it.
export function HomeButton({ homeOpen = false, onHome }) {
  const { t } = useTranslation();
  if (!onHome) return null;
  return (
    <div className="toolbar-group">
      <ToolButton icon={IconHome} label={t('toolbar.home')} tip={t('tip.home')} onClick={onHome} active={homeOpen} />
    </div>
  );
}

// Open, first in the toolbar: the icon opens a book, the chevron lists the
// other ways to open one (a picture folder, a URL) and the recent files.
function OpenButton({
  settings, showLabel, onOpen, onOpenFolder, onOpenUrl, onOpenRecent, onRemoveRecent, onClearRecent,
  isFavoritePath, onToggleFavorite,
}) {
  const { t } = useTranslation();
  return (
    <MenuButton
      icon={IconOpen}
      label={t('toolbar.open')}
      tip={`${t('tip.open')} (Ctrl+O)`}
      menuTip={t('toolbar.recent')}
      showLabel={showLabel}
      width={430}
      onAction={onOpen}
    >
      <ul className="dd-list">
        {onOpenFolder ? (
          <li><button className="dd-item" onClick={onOpenFolder} title={t('tip.openFolder')}>
            <IconFolderOpen size={15} /><span className="dd-name wide">{t('toolbar.openFolder')}</span><span className="dd-key">Ctrl+Shift+O</span></button></li>
        ) : null}
        <li><button className="dd-item" onClick={onOpenUrl} title={t('tip.openUrl')}>
          <IconUrl size={15} /><span className="dd-name wide">{t('toolbar.openUrl')}</span></button></li>
      </ul>

      <div className="dd-head">
        <span>{t('recent.title')}</span>
        {settings.recentFiles.length ? (
          <button
            className="linkish"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onClearRecent(); }}
            title={t('settings.clearRecent')}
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
                <IconRecent size={15} />
                <span className="dd-name">{f.name}</span>
                <span className="dd-dir">{f.dir || ''}</span>
              </button>
              {onToggleFavorite && f.path && isShelfPath(f.path) ? (() => {
                const on = !!isFavoritePath?.(f.path);
                const label = on ? t('gallery.unfavorite') : t('gallery.favorite');
                return (
                  <button
                    className={`icon-btn row-fav${on ? ' on' : ''}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(f, !on); }}
                    title={label}
                    aria-label={label}
                    aria-pressed={on}
                  >
                    <IconStar size={14} filled={on} />
                  </button>
                );
              })() : null}
              <button
                className="icon-btn"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); onRemoveRecent(f.path || f.name); }}
                title={t('recent.remove')}
              >
                <IconTrash size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </MenuButton>
  );
}

// Theme, language, settings and help, at the right of the title bar (About
// is in the menu bar's Help menu).
export function AppButtons({ settings, onTheme, onLang, onAbout, onSettings }) {
  const { t } = useTranslation();

  // The detached theme popup (desktop) answers with the theme picked, or with
  // THEME_OPEN_SETTINGS from its Settings button.
  useEffect(() => {
    if (!isDesktop || !api.win?.onThemePicked) return undefined;
    return api.win.onThemePicked((id) => (id === THEME_OPEN_SETTINGS ? onSettings?.() : onTheme(id)));
  }, [onTheme, onSettings]);

  return (
    <div className="toolbar-group app-buttons">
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
          onOpenSettings={onSettings}
          labelledBy={t('toolbar.theme')}
        />
      </MenuButton>

      <ToolButton
        icon={(p) => <IconFlag lang={otherLang(settings.lang)} {...p} />}
        label={t('toolbar.lang')}
        tip={t('tip.lang')}
        onClick={() => onLang()}
      />
      <ToolButton icon={IconSettings} label={t('toolbar.settings')} tip={t('tip.settings')} onClick={onSettings} />
      {onAbout ? (
        <ToolButton icon={IconInfo} label={t('toolbar.about')} tip={t('tip.about')} onClick={onAbout} />
      ) : null}
    </div>
  );
}