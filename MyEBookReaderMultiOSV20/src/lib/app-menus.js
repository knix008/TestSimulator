// The menu bar's menus (title bar, after Home): every command of the
// program, grouped like a desktop menu bar. Built from plain state and
// handlers so it can be tested without the whole App.
import {
  IconCopy, IconSelectAll, IconMarquee, IconHand, IconHighlight, IconBookmark, IconZoomIn,
  IconZoomOut, IconFitWidth, IconRotateRight, IconPrev, IconNext, IconImage,
  IconSelectText, IconClip, IconClose, IconComment,
  IconFitPage, IconFitHeight, IconActual, IconLibrary, IconOpen, IconFolderOpen, IconPrint,
  IconUrl, IconRecent, IconSave, IconSaveAs, IconLock, IconText, IconUndo, IconRedo, IconSearch,
  IconPageSingle, IconPageContinuous, IconPageSpread, IconRotateLeft, IconPanelLeftOpen, IconPanelRightOpen,
  IconGallery, IconTheme, IconLang, IconFirst, IconLast, IconSettings, IconHelp, IconInfo,
  IconFolder, IconEdit, IconEye, IconGoTo, IconTools, IconMinus, IconPlus,
  IconEffectNone, IconEffectFade, IconEffectSlide, IconEffectFlip, IconExport,
} from '../components/Icons.jsx';
import { stepPage, fitButtonDisabled, PAGE_EFFECTS, normalizePageEffect, isPagedLayout } from './view.js';
import { MIN_FONT_SIZE, MAX_FONT_SIZE } from './ebook/layout.js';

const EFFECTS = {
  none: [IconEffectNone, 'toolbar.effectNone'],
  fade: [IconEffectFade, 'toolbar.effectFade'],
  slide: [IconEffectSlide, 'toolbar.effectSlide'],
  flip: [IconEffectFlip, 'toolbar.effectFlip'],
};

export function appMenus({
  t, isDesktop, doc, settings, pageNumber, history, selectionText, tool, panelsHidden, showGallery, showLibrary,
  bookFontSize = null,
  openViaDialog, openFolder, openUrl, openRecent, savePdf, savePdfAs, openSecurity, saveWorkspace, saveWorkspaceAs,
  openExport, exportText, openPrint, exitApp, copySelection, selectPageText, copyPageText, addHighlight, addComment, addBookmark,
  attachFile, extractImages, openSearch, setLayout, changeZoom, setZoomMode, rotate, toggleSidebar, toggleInfoPanel,
  toggleGallery, toggleLibrary, cycleTheme, changeLang, goToPage, setTool, openSettings, openGuide, openAbout,
  setPageEffect, stepBookFont,
}) {
  const has = !!doc;
  const n = doc?.numPages || 1;
  const layout = settings.pageLayout;
  const prevPage = stepPage(layout, pageNumber, -1, n);
  const nextPage = stepPage(layout, pageNumber, 1, n);
  const recent = (settings.recentFiles || []).slice(0, 8);
  const fit = (mode) => fitButtonDisabled(mode, { hasDoc: has, layout });
  return [
    { id: 'file', label: t('menubar.file'), icon: IconFolder, items: [
      { icon: IconOpen, label: t('toolbar.open'), keys: 'Ctrl+O', onClick: openViaDialog },
      ...(openFolder ? [{ icon: IconFolderOpen, label: t('toolbar.openFolder'), keys: 'Ctrl+Shift+O', onClick: openFolder }] : []),
      { icon: IconUrl, label: t('toolbar.openUrl'), onClick: openUrl },
      { sep: true },
      { head: t('menubar.recent') },
      ...(recent.length
        ? recent.map((f) => ({ icon: IconRecent, label: f.name, title: f.path || f.name, onClick: () => openRecent(f) }))
        : [{ icon: IconRecent, label: t('menubar.noRecent'), disabled: true }]),
      { sep: true },
      { icon: IconSave, label: t('toolbar.save'), keys: 'Ctrl+S', onClick: savePdf, disabled: !has },
      { icon: IconSaveAs, label: t('toolbar.saveAs'), onClick: savePdfAs, disabled: !has },
      { icon: IconLock, label: t('toolbar.security'), onClick: openSecurity, disabled: !has },
      { icon: IconSave, label: t('toolbar.saveWorkspace'), onClick: saveWorkspace, disabled: !has },
      { icon: IconSaveAs, label: t('toolbar.saveWorkspaceAs'), onClick: saveWorkspaceAs, disabled: !has },
      { sep: true },
      { icon: IconExport, label: t('menubar.export'), keys: 'Ctrl+E', onClick: openExport, disabled: !has },
      { icon: IconText, label: t('toolbar.exportText'), onClick: exportText, disabled: !has },
      { sep: true },
      { icon: IconPrint, label: t('toolbar.print'), keys: 'Ctrl+P', onClick: openPrint, disabled: !has },
      ...(isDesktop ? [{ sep: true }, { icon: IconClose, label: t('menubar.exit'), onClick: exitApp }] : []),
    ] },
    { id: 'edit', label: t('menubar.edit'), icon: IconEdit, items: [
      { icon: IconUndo, label: t('toolbar.undo'), keys: 'Ctrl+Z', onClick: history.undo, disabled: !history.canUndo },
      { icon: IconRedo, label: t('toolbar.redo'), keys: 'Ctrl+Y', onClick: history.redo, disabled: !history.canRedo },
      { sep: true },
      { icon: IconCopy, label: t('toolbar.copyText'), keys: 'Ctrl+C', onClick: () => copySelection(), disabled: !selectionText },
      { icon: IconSelectAll, label: t('toolbar.selectAll'), keys: 'Ctrl+A', onClick: selectPageText, disabled: !has },
      { icon: IconCopy, label: t('menu.copyPageText'), onClick: () => copyPageText(), disabled: !has },
      { sep: true },
      { icon: IconHighlight, label: t('toolbar.highlight'), onClick: addHighlight, disabled: !selectionText },
      { icon: IconComment, label: t('menu.comment'), onClick: () => addComment(), disabled: !selectionText },
      { icon: IconBookmark, label: t('menu.addBookmark'), onClick: () => addBookmark(), disabled: !has },
      { icon: IconClip, label: t('toolbar.attach'), onClick: attachFile, disabled: !has },
      { icon: IconImage, label: t('toolbar.images'), onClick: () => extractImages(pageNumber), disabled: !has },
      { sep: true },
      { icon: IconSearch, label: t('menubar.search'), keys: 'Ctrl+F', onClick: openSearch, disabled: !has },
    ] },
    { id: 'view', label: t('menubar.view'), icon: IconEye, items: [
      { head: t('menubar.layout') },
      { icon: IconPageSingle, label: t('toolbar.layoutSingle'), onClick: () => setLayout('single'), disabled: !has, checked: layout === 'single' },
      { icon: IconPageContinuous, label: t('toolbar.layoutContinuous'), onClick: () => setLayout('continuous'), disabled: !has, checked: layout === 'continuous' },
      { icon: IconPageSpread, label: t('toolbar.layoutTwoPage'), onClick: () => setLayout('spread'), disabled: !has, checked: layout === 'spread' },
      { head: t('toolbar.pageEffect') },
      ...PAGE_EFFECTS.map((id) => ({
        icon: EFFECTS[id][0], label: t(EFFECTS[id][1]), onClick: () => setPageEffect(id),
        disabled: !has || !isPagedLayout(layout), checked: normalizePageEffect(settings.pageEffect) === id,
      })),
      { sep: true },
      { head: t('menubar.zoom') },
      { icon: IconZoomIn, label: t('toolbar.zoomIn'), keys: 'Ctrl++', onClick: () => changeZoom(1), disabled: !has },
      { icon: IconZoomOut, label: t('toolbar.zoomOut'), keys: 'Ctrl+-', onClick: () => changeZoom(-1), disabled: !has },
      { icon: IconFitPage, label: t('toolbar.fitPage'), onClick: () => setZoomMode('fit-page'), disabled: fit('fit-page') },
      { icon: IconActual, label: t('toolbar.actual'), onClick: () => setZoomMode('actual'), disabled: fit('actual') },
      { icon: IconFitWidth, label: t('toolbar.fitWidth'), onClick: () => setZoomMode('fit-width'), disabled: fit('fit-width') },
      { icon: IconFitHeight, label: t('toolbar.fitHeight'), onClick: () => setZoomMode('fit-height'), disabled: fit('fit-height') },
      // The book's own type size: only for books the reader lays out itself.
      ...(bookFontSize != null ? [
        { sep: true },
        { icon: IconPlus, label: t('toolbar.fontLarger'), onClick: () => stepBookFont(1), disabled: bookFontSize >= MAX_FONT_SIZE },
        { icon: IconMinus, label: t('toolbar.fontSmaller'), onClick: () => stepBookFont(-1), disabled: bookFontSize <= MIN_FONT_SIZE },
      ] : []),
      { sep: true },
      { icon: IconRotateLeft, label: t('toolbar.rotateLeft'), onClick: () => rotate(-90), disabled: !has },
      { icon: IconRotateRight, label: t('toolbar.rotateRight'), onClick: () => rotate(90), disabled: !has },
      { sep: true },
      { icon: IconPanelLeftOpen, label: t('menubar.leftPanel'), keys: 'F9', onClick: () => toggleSidebar(), checked: !panelsHidden && settings.sidebar !== 'none' },
      { icon: IconPanelRightOpen, label: t('menubar.rightPanel'), keys: 'F8', onClick: toggleInfoPanel, checked: !!settings.rightPanel },
      { icon: IconGallery, label: t('toolbar.gallery'), onClick: toggleGallery, checked: showGallery },
      { icon: IconLibrary, label: t('toolbar.library'), onClick: toggleLibrary, checked: showLibrary },
      { sep: true },
      { icon: IconTheme, label: t('menubar.nextTheme'), onClick: cycleTheme },
      { icon: IconLang, label: t('toolbar.lang'), onClick: () => changeLang() },
    ] },
    { id: 'go', label: t('menubar.go'), icon: IconGoTo, items: [
      { icon: IconFirst, label: t('toolbar.firstPage'), keys: 'Ctrl+Home', onClick: () => goToPage(1), disabled: !has || pageNumber <= 1 },
      { icon: IconPrev, label: t('toolbar.prevPage'), onClick: () => goToPage(prevPage), disabled: !has || prevPage === pageNumber },
      { icon: IconNext, label: t('toolbar.nextPage'), onClick: () => goToPage(nextPage), disabled: !has || nextPage === pageNumber },
      { icon: IconLast, label: t('toolbar.lastPage'), keys: 'Ctrl+End', onClick: () => goToPage(n), disabled: !has || pageNumber >= n },
    ] },
    { id: 'tools', label: t('menubar.tools'), icon: IconTools, items: [
      { icon: IconSelectText, label: t('menu.textTool'), onClick: () => setTool('text'), checked: tool === 'text' },
      { icon: IconImage, label: t('menu.imageTool'), onClick: () => setTool('image'), checked: tool === 'image' },
      { icon: IconMarquee, label: t('menu.regionTool'), onClick: () => setTool('region'), checked: tool === 'region' },
      { icon: IconHand, label: t('menu.readTool'), onClick: () => setTool('read'), checked: tool === 'read' },
      { sep: true },
      { icon: IconSettings, label: `${t('toolbar.settings')}…`, onClick: () => openSettings() },
    ] },
    { id: 'help', label: t('menubar.help'), icon: IconHelp, items: [
      { icon: IconHelp, label: t('menubar.guide'), keys: 'F1', onClick: openGuide },
      { icon: IconInfo, label: `${t('toolbar.about')}…`, onClick: openAbout },
    ] },
  ];
}
