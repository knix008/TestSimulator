// A complete, inert context for appMenus(): every handler a spy, a
// three-page book open. Tests override what they look at.
import { vi } from 'vitest';
import i18n from '../src/i18n.js';
import { DEFAULT_SETTINGS } from '../src/lib/settings.js';

const HANDLERS = [
  'openViaDialog', 'openFolder', 'openUrl', 'openRecent', 'savePdf', 'savePdfAs', 'openSecurity', 'saveWorkspace',
  'saveWorkspaceAs', 'openExport', 'exportText', 'openPrint', 'exitApp', 'copySelection', 'selectPageText', 'copyPageText',
  'addHighlight', 'addComment', 'addBookmark', 'attachFile', 'extractImages', 'openSearch', 'setLayout', 'changeZoom',
  'setZoomMode', 'rotate', 'toggleSidebar', 'toggleInfoPanel', 'toggleGallery', 'toggleLibrary', 'cycleTheme',
  'changeLang', 'goToPage', 'setTool', 'openSettings', 'openGuide', 'openAbout', 'setPageEffect', 'stepBookFont',
];

export function menuCtx(over = {}) {
  const ctx = {
    t: i18n.t.bind(i18n),
    isDesktop: false,
    doc: { numPages: 3 },
    settings: { ...DEFAULT_SETTINGS, pageLayout: 'continuous' },
    pageNumber: 1,
    history: { canUndo: false, canRedo: false, undo: vi.fn(), redo: vi.fn() },
    selectionText: '',
    tool: 'text',
    panelsHidden: false,
    showGallery: false,
    showLibrary: false,
    bookFontSize: null,
  };
  for (const k of HANDLERS) ctx[k] = vi.fn();
  return { ...ctx, ...over };
}
