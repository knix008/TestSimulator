// Pictures that keep the items of the panel area apart (see icons-items.js): 24×24, stroke, currentColor.
import { registerIcons } from './icons.js';
import { label } from './icons-items.js';

const FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>';
const PAGE = '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>';
const FLOPPY = '<path d="M5 3h11l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v4h7V3"/>';
const BOX = '<rect x="3" y="4" width="18" height="16" rx="2"/>';
const COPY = '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>';
const CARET_LOCK = '<rect x="11" y="11" width="10" height="9" rx="1.5"/><path d="M5 4v16M3 4h4M3 20h4"/>';

export const PANEL_ITEM_ICONS = {
  // ── results, output (bottom panel)
  resultsClear: '<circle cx="7" cy="7" r="3"/><path d="M9.2 9.2L11 11"/><path d="M14 6h6M4 15h7M4 19h5"/><path d="M14 14l6 6M20 14l-6 6"/>',
  resultsFoldAll: '<rect x="3" y="3.5" width="7" height="7" rx="1.5"/><path d="M5 7h3"/><path d="M13 7h8"/><rect x="3" y="13.5" width="7" height="7" rx="1.5"/><path d="M5 17h3"/><path d="M13 17h8"/>',
  resultsUnfoldAll: '<rect x="3" y="3.5" width="7" height="7" rx="1.5"/><path d="M5 7h3M6.5 5.5v3"/><path d="M13 7h8"/><rect x="3" y="13.5" width="7" height="7" rx="1.5"/><path d="M5 17h3M6.5 15.5v3"/><path d="M13 17h8"/>',
  outputStop: '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="M6 9l3 3-3 3"/><rect x="12.5" y="9.5" width="5" height="5" rx="0.8"/>',
  outputClear: '<path d="M4 6h12M4 10h8M4 14h5"/><path d="M11 20l7.5-7.5a1.8 1.8 0 0 0-2.5-2.5L8.5 17.5z"/><path d="M11 20h9"/>',
  // ── console (bottom panel)
  consoleNew: '<rect x="3" y="4" width="14" height="13" rx="2"/><path d="M6 8.5l2.5 2.5L6 13.5"/><path d="M19 15v6M16 18h6"/>',
  consoleEnded: `${BOX}<path d="M8 9.5l5 5M13 9.5l-5 5"/><path d="M15 15h3"/>`,
  consoleBreak: `${BOX}${label('^C', 7.5, 15)}`,
  consoleClear: `${BOX}<path d="M6.5 8h5M6.5 11.5h8M6.5 15h3" stroke-dasharray="1.5 1.5"/><path d="M13 17l5-5"/>`,

  // ── explorer
  explorerFavAdd: '<path d="M10 3.5l2.2 4.5 5 .7-3.6 3.5.8 5L10 14.8l-4.4 2.4.8-5L2.8 8.7l5-.7z"/><path d="M19 14v6M16 17h6"/>',
  explorerHome: `${FOLDER}<circle cx="12" cy="11.2" r="1.8"/><path d="M9 16.5a3 3 0 0 1 6 0"/>`,
  explorerPlaces: '<path d="M12 21s-6-5.5-6-10.5a6 6 0 0 1 12 0C18 15.5 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>',
  explorerDocuments: `${FOLDER}<path d="M8 11h8M8 14h8M8 17h5"/>`,
  explorerOpenDocs: '<path d="M8 3h8l4 4v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M4 7v13a1 1 0 0 0 1 1h10"/><path d="M10 10h6M10 13h6"/>',
  explorerOpenFile: `${PAGE}<path d="M3 14h8M8.5 11.5L11 14l-2.5 2.5"/>`,
  explorerAddToProject: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3"/><path d="M3 7v11a2 2 0 0 0 2 2h9"/><path d="M8 11l-2 2 2 2M12 11l2 2-2 2"/><path d="M19 14v6M16 17h6"/>',
  explorerCollapse: '<path d="M4 4v14M4 8h4M4 14h4"/><rect x="9" y="6" width="5" height="4" rx="1"/><rect x="9" y="12" width="5" height="4" rx="1"/><path d="M17 4l2.5 3L22 4M17 20l2.5-3 2.5 3"/>',
  explorerHidden: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" stroke-dasharray="2.5 2"/><circle cx="12" cy="12" r="3"/>',

  // ── symbol window, relation window
  symbolsByName: `${label('A', 7, 10, 8)}${label('Z', 7, 20, 8)}<path d="M16 4v16M13 17l3 3 3-3"/>`,
  symbolsByPosition: `${label('1', 5.5, 8, 5.5)}${label('2', 5.5, 14, 5.5)}${label('3', 5.5, 20, 5.5)}<path d="M10 6h10M10 12h10M10 18h10"/>`,
  symbolsCopyName: `${COPY}${label('{}', 7, 17.5, 14.5)}`,
  relationsBases: '<rect x="7" y="3" width="10" height="6" rx="1"/><rect x="7" y="15" width="10" height="6" rx="1" stroke-dasharray="2 1.5"/><path d="M12 9.5l2.5 3h-5z"/><path d="M12 12.5V15"/>',
  relationsDerived: '<rect x="7" y="3" width="10" height="6" rx="1" stroke-dasharray="2 1.5"/><rect x="2.5" y="15" width="8" height="6" rx="1"/><rect x="13.5" y="15" width="8" height="6" rx="1"/><path d="M12 9.5l2.5 3h-5z"/><path d="M12 12.5V13.5M6.5 15v-1.5h11V15"/>',
  relationsMembers: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M4 8h16"/><path d="M7 12h10M7 15.5h10M7 19h6"/>',
  relationsLocked: `${CARET_LOCK}<path d="M13.5 11V8.5a2.5 2.5 0 0 1 5 0V11"/>`,
  relationsUnlocked: `${CARET_LOCK}<path d="M13.5 11V8.5a2.5 2.5 0 0 1 4.8-1"/>`,
  // ── clips panel
  clipsPanelAdd: '<rect x="4" y="4" width="12" height="16" rx="2"/><path d="M8 2.5h4v3H8z"/><path d="M7.5 10h5M7.5 13h3"/><path d="M19 14v6M16 17h6"/>',
  // ── file information panel rows
  infoName: `<path d="M3 8a2 2 0 0 1 2-2h11l5 6-5 6H5a2 2 0 0 1-2-2z"/>${label('ab', 6.5, 14.3, 10)}`,
  infoPath: '<rect x="2.5" y="9" width="5" height="6" rx="1"/><rect x="16.5" y="9" width="5" height="6" rx="1"/><path d="M7.5 12h2M14.5 12h2"/><path d="M13 8l-2 8"/>',
  infoLines: '<path d="M4 6h11M4 12h11M4 18h11"/><path d="M18 5h2v14h-2"/>',
  infoChars: `${label('abc', 7.2, 13.5)}<path d="M4 17.5h16"/>`,
  infoSize: `${PAGE}${label('KB', 5.6, 17.5)}`,
  infoSymbols: '<path d="M8 4c-2 0-2.5 1-2.5 3v2c0 1.5-1 2.5-2.5 3 1.5.5 2.5 1.5 2.5 3v2c0 2 .5 3 2.5 3M16 4c2 0 2.5 1 2.5 3v2c0 1.5 1 2.5 2.5 3-1.5.5-2.5 1.5-2.5 3v2c0 2-.5 3-2.5 3"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  infoModified: '<path d="M4 20l1-4 10-10 3 3-10 10z"/><circle cx="18.5" cy="18.5" r="2" fill="currentColor" stroke="none"/>',
  infoInProject: `${FOLDER}<path d="M9 13l2 2 4-4"/>`,
  infoMtime: '<rect x="3" y="5" width="13" height="13" rx="2"/><path d="M3 9h13M7 3v4M12 3v4"/><circle cx="17" cy="17" r="4.5"/><path d="M17 15v2l1.4 1"/>',
  infoWords: '<rect x="3" y="7" width="7" height="4" rx="1"/><rect x="12" y="7" width="9" height="4" rx="1"/><rect x="3" y="14" width="10" height="4" rx="1"/><rect x="15" y="14" width="6" height="4" rx="1"/>',
  infoBlankLines: '<path d="M4 5h16M4 19h16"/><path d="M4 12h16" stroke-dasharray="1.5 2.5"/>',
  infoSystem: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M12 9.5v4"/><path d="M12 7h.01" stroke-width="2.4"/>',
  infoLongest: '<path d="M4 7h10M4 17h7"/><path d="M3 12h18M18 9.5l3 2.5-3 2.5"/>',

  // ── remote connection dialogs
  remoteDlgPassword: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M7 10v4M5.3 11l3.4 2M5.3 13l3.4-2M12 10v4M10.3 11l3.4 2M10.3 13l3.4-2"/><path d="M16 14.5h3.5"/>',
  remoteDlgHostKey: '<rect x="3" y="3.5" width="13" height="6" rx="1.5"/><rect x="3" y="11.5" width="10" height="6" rx="1.5"/><path d="M6 6.5h.01M6 14.5h.01"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M19.3 15.7L22 13M20.8 14.2l1 1"/>',
  remoteDlgTrust: '<path d="M12 3l7.5 3v5.5c0 4.3-3.2 8-7.5 9.5-4.3-1.5-7.5-5.2-7.5-9.5V6z"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>',

  // ── document dialogs (save, close, changed elsewhere) and the text prompt
  dialogSaveUtf8: `${FLOPPY}${label('UTF8', 5.4, 17.5)}`,
  dialogSaveAnyway: `${FLOPPY}<path d="M12 10.5v4"/><path d="M12 17.5h.01" stroke-width="2.4"/>`,
  dialogDontSave: `${FLOPPY}<path d="M4 4l16 16"/>`,
  dialogOverwrite: `${PAGE}<path d="M12 9.5v6M9.5 13l2.5 2.5 2.5-2.5"/><path d="M8.5 18h7"/>`,
  dialogUnsaved: `${PAGE}<circle cx="12" cy="15" r="2.2" fill="currentColor" stroke="none"/>`,
  dialogChanged: `${PAGE}<path d="M12 11l3.5 6h-7z"/>`,
  dialogPrompt: '<rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 10.5v3"/><path d="M5 5h8M5 19h5"/>',
  cmdPaletteSearch: `${BOX}<path d="M6.5 8.5l2.5 2-2.5 2"/><circle cx="14.5" cy="11.5" r="3"/><path d="M16.7 13.7l2 2"/>`,

  // ── start page
  startContinue: `${PAGE}<path d="M10 11v6l5-3z"/>`,
  startArrange: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M14 6.5h6M17.5 4l2.5 2.5L17.5 9"/><path d="M6.5 14v6M4 17.5l2.5 2.5L9 17.5"/>',
  startCardOpacity: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M15 5l-3 3M18 5l-6 6M21 5.5l-9 9M21 9.5l-9 9M21 13.5l-5 5"/>',
  startSettings: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 15.5h7M14 19.5h7"/><circle cx="16.5" cy="15.5" r="1.4"/><circle cx="19" cy="19.5" r="1.4"/>',
  // ── tutorial, reader
  tutorialPlay: '<path d="M10 8v8l6-4z"/><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M18 3v3.5h-3.5"/>',
  readerSpeed: `<path d="M3.5 6v12l7.5-6z"/>${label('2×', 7.5, 15, 17)}`,
  readerVideoExternal: '<rect x="3" y="7" width="13" height="12" rx="2"/><path d="M8 10.5v5l4-2.5z"/><path d="M15 3h6v6M21 3l-6 6"/>',
};

registerIcons(PANEL_ITEM_ICONS);
