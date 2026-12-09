// Inline stroke icons (24×24 grid, currentColor), each in a colour of its own: icon-tones.js
// names the hue, styles.css gives each hue a shade for light and for dark themes. Every
// command has its own picture (test/unit/icons.test.js checks that no two commands share one).
import { DESIGN_ICONS } from './icons-design.js';
import { toneOf } from './icon-tones.js';

const base = {
  // ── generic (files, editing, panels, help, small glyphs)
  fileNew: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>',
  folderOpen: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3 7v10a2 2 0 0 0 2 2h12.5a2 2 0 0 0 1.9-1.4L21.8 11a1 1 0 0 0-1-1.3H8.4a2 2 0 0 0-1.9 1.4L4 19"/>',
  save: '<path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  saveAs: '<path d="M5 4h11l3 3v5"/><path d="M5 4v15a1 1 0 0 0 1 1h5M8 4v5h7V4"/><path d="M14 20l1-3 5-5 2 2-5 5z"/>',
  saveAll: '<path d="M8 2h9l3 3v10a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M10 2v4h6V2"/><path d="M4 7v13a1 1 0 0 0 1 1h11"/>',
  template: '<rect x="4" y="3" width="16" height="18" rx="2" stroke-dasharray="3 2"/><path d="M8 8h8M8 12h5M8 16h6"/>',
  importFile: '<path d="M14 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M3 12h11M10 8l4 4-4 4"/>',
  exportFile: '<path d="M10 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4"/><path d="M10 12h11M17 8l4 4-4 4"/>',
  exportImage: '<rect x="3" y="4" width="14" height="13" rx="2"/><circle cx="8" cy="9" r="1.6"/><path d="M17 13l-4-3-7 7"/><path d="M15 21h7M19 18l3 3-3 3"/>',
  recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  recentFolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v2"/><path d="M3 7v10a2 2 0 0 0 2 2h5"/><circle cx="17" cy="16" r="4.5"/><path d="M17 14v2l1.3 1"/>',
  clearHistory: '<circle cx="11" cy="12" r="8"/><path d="M11 8v4l2.5 1.5"/><path d="M16 17l5 5M21 17l-5 5"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/><path d="M17.5 12h.01"/>',
  closeTab: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h7l1-4"/><path d="M10 12l5 5M15 12l-5 5"/>',
  closeAll: '<rect x="5" y="3" width="16" height="13" rx="2"/><path d="M3 7v12a2 2 0 0 0 2 2h12"/><path d="M10.5 7.5l5 5M15.5 7.5l-5 5"/>',
  autoArrange: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
  moveHandle: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  launcher: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  // ── stencils and input tools (Toolbox › Stencils)
  stencils: '<rect x="3" y="3" width="8" height="8" rx="1.500"/><circle cx="17" cy="7" r="4"/><path d="M7 13.500l4.500 7.500h-9z"/><path d="M17 13l1.200 2.500 2.800.4-2 1.900.5 2.700-2.500-1.300-2.500 1.300.5-2.700-2-1.900 2.800-.4z"/>',
  listTool: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.500 6h.01M4.500 12h.01M4.500 18h.01"/>',
  exit:'<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  samples: '<path d="M4 6l8-3 8 3-8 3z"/><path d="M4 11l8 3 8-3M4 16l8 3 8-3"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.5"/><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13"/><path d="M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5"/>',
  dbSave: '<ellipse cx="10" cy="5" rx="6.5" ry="2.2"/><path d="M3.5 5v11c0 1.2 2.9 2.2 6.5 2.2"/><path d="M16.5 5v5M3.5 10.5c0 1.2 2.9 2.2 6.5 2.2"/><path d="M18 13v8M14.5 17.5L18 21l3.5-3.5"/>',
  dbOpen: '<ellipse cx="10" cy="5" rx="6.5" ry="2.2"/><path d="M3.5 5v11c0 1.2 2.9 2.2 6.5 2.2"/><path d="M16.5 5v5M3.5 10.5c0 1.2 2.9 2.2 6.5 2.2"/><path d="M18 21v-8M14.5 16.5L18 13l3.5 3.5"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8L20 3M16 7l3 3M18 5l2 2"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  cut: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M8.2 15L18 3M15.8 15L6 3"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 4.5h6"/><path d="M9 11h6M9 15h4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  selectAll: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  deselect: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M9 9l6 6M15 9l-6 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/><circle cx="18" cy="7" r="2"/><circle cx="6" cy="17" r="2"/>',
  goTo: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 9v11"/><path d="M5.5 6.5h3"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/><path d="M17 1v4M15 3h4"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4 2v-8.5z"/>',
  group: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="18" height="8" rx="1.5"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6M11 8v6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6"/>',
  zoomReset: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/><text x="11" y="13.6" font-size="7" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">1:1</text>',
  zoomMenu: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 9h6M11 6v6M8 14h6"/>',
  // Source languages (reverse engineering): a page with the language's short name.
  panelLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  panelRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  statusBar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 16h18"/>',
  // Bottom panel (Problems): a window with a tall bottom part holding a warning mark.
  panelBottom: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/><path d="M12 14.2v2.4"/><circle cx="12" cy="18.2" r="0.4"/>',
  // A problem list: a triangle with "!" and two lines.
  problems: '<path d="M7 3l5 9H2z"/><path d="M7 6.5v2.3M7 10.4v.1"/><path d="M14 6h7M14 11h7M3 16h18M3 20h12"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.6-1.3-.6-2.1 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4C21 6.7 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2"/><circle cx="10" cy="7" r="1.2"/><circle cx="14.5" cy="7" r="1.2"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.1" fill="currentColor"/>',
  chevronDown: '<path d="M5 9l7 7 7-7"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z"/>',
  imageBg: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  imageClear: '<rect x="3" y="4" width="14" height="13" rx="2"/><circle cx="8" cy="9" r="1.6"/><path d="M17 13l-4-3-7 7"/><path d="M16 17l5 5M21 17l-5 5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  notes: '<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4M8 11h8M8 15h8M8 19h5"/>',
  viewSwitch: '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><path d="M15 16.5h4M17 14.5v4"/>',
  tutorial: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5M22 9v6"/>',
  userGuide: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/><path d="M9 7h7M9 11h5"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"/>',
  bug: '<rect x="7" y="7" width="10" height="13" rx="5"/><path d="M12 7v13M9 4l1.5 3M15 4l-1.5 3M3 13h4M17 13h4M4 8l3 2M20 8l-3 2M4 19l3-2M20 19l-3-2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  // Window buttons in the menu bar row (the app has no system title bar).
  winMinimize: '<path d="M6 12.5h12"/>',
  winMaximize: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  winRestore: '<rect x="5.5" y="8.5" width="10" height="10" rx="1"/><path d="M8.5 8.5V6.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-2"/>',
  winClose: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  clear: '<path d="M4 20h16"/><path d="M7 16l9.5-9.5a2.1 2.1 0 0 0-3-3L4 13l3 3z"/>',
  chevronLeft: '<path d="M15 5l-7 7 7 7"/>',
  chevronRight: '<path d="M9 5l7 7-7 7"/>',
  chevronUp: '<path d="M5 15l7-7 7 7"/>',
  caretRight: '<path d="M9 6l7 6-7 6z" fill="currentColor"/>',
  caretDown: '<path d="M6 9l6 7 6-7z" fill="currentColor"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  tutorialDoc: '<path d="M4 5a2 2 0 0 1 2-2h5v16H6a2 2 0 0 0-2 2z"/><path d="M20 5a2 2 0 0 0-2-2h-5v16h5a2 2 0 0 1 2 2z"/><path d="M7 8h2M7 11h2M15 8h2M15 11h2"/>',
  readerExternal: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  tutorialVideo: '<rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="M16.5 10l5-3v10l-5-3"/><path d="M7.5 9.5l4 2.5-4 2.5z"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  imageFormat: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><circle cx="10" cy="12" r="1.4"/><path d="M18 17l-4-3-6 5"/>',
  transparentBg: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h5V4M9 9v5h5V9h6M14 14v6M4 14h5v6M14 4v5" stroke-dasharray="0"/>',
  whiteBg: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8v8H8z" opacity="0.35"/>',
  ruler: '<rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M6 8v3M9.5 8v4M13 8v3M16.5 8v4"/>',
  quality: '<path d="M12 3l2.4 5 5.6.8-4 3.9.9 5.5L12 15.6 7.1 18.2l.9-5.5-4-3.9 5.6-.8z"/><path d="M12 3v12.6"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',
  warning: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01"/>',
  grip: '<g fill="currentColor" stroke="none"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></g>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
  file: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  money: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9v.01M18 15v.01"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9"/>',
  percent: '<path d="M19 5L5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  hyperlink: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  pause: '<path d="M7 4v16M17 4v16"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  stepBack: '<path d="M19 5L9 12l10 7z"/><path d="M5 5v14"/>',
  stepForward: '<path d="M5 5l10 7-10 7z"/><path d="M19 5v14"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  font: '<path d="M4 20L10 4h1l6 16M6.5 14h8"/><path d="M17 20h4"/>',
  pageSetup: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7M9 7h3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>',
  drop: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  speed: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>',
  star: '<path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  // ── drawing documents
  svgFile: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/><path d="M8 17c2-6 6-6 8 0"/><circle cx="8" cy="17" r="1"/><circle cx="16" cy="17" r="1"/>',
  htmlFile: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="M9 12l-2 2 2 2M15 12l2 2-2 2"/>',
  pdfFile: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/><path d="M7.5 17.5v-4h1.5a1.2 1.2 0 0 1 0 2.4H7.5M12 13.5v4h1a2 2 0 0 0 0-4zM16.5 17.5v-4h2M16.5 15.5h1.5"/>',
  // ── views
  viewDrawing: '<rect x="3" y="3" width="18" height="18" rx="2"/><rect x="6" y="6" width="5" height="4" rx="1"/><circle cx="16" cy="15" r="2.5"/><path d="M8.5 10v5H13.5"/>',
  viewPages: '<rect x="3" y="4" width="8" height="7" rx="1.2"/><rect x="13" y="4" width="8" height="7" rx="1.2"/><rect x="3" y="13" width="8" height="7" rx="1.2"/><rect x="13" y="13" width="8" height="7" rx="1.2"/>',
  // ── tools
  textTool: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  lineTool: '<path d="M4 20L20 4"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="4" r="1.5"/>',
  rectTool: '<rect x="3.5" y="6" width="17" height="12" rx="1"/>',
  ellipseTool: '<ellipse cx="12" cy="12" rx="9" ry="6.5"/>',
  pencil: '<path d="M3 21c3-1 3-4 6-5s5 2 8-1"/><path d="M14 4l3 3-6 6-3.5.5.5-3.5z"/>',
  polyline: '<path d="M3 18l5-9 5 6 4-10 4 6"/><circle cx="3" cy="18" r="1.3"/><circle cx="8" cy="9" r="1.3"/><circle cx="13" cy="15" r="1.3"/><circle cx="17" cy="5" r="1.3"/>',
  hand: '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.5 0-4-1.2-5.5-3.5L3.8 13a1.5 1.5 0 0 1 2.5-1.6L8 13"/>',
  // ── insert
  container: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><rect x="6.5" y="12" width="4" height="4" rx=".8"/><rect x="13.5" y="12" width="4" height="4" rx=".8"/>',
  comment: '<path d="M4 5h16v11h-8l-4 4v-4H4z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/>',
  field: '<path d="M7 4c-2 0-2 2-2 4s-1 3-2 4c1 1 2 2 2 4s0 4 2 4M17 4c2 0 2 2 2 4s1 3 2 4c-1 1-2 2-2 4s0 4-2 4"/><path d="M10 12h4"/>',
  pageAdd: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>',
  pagePrev: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M13 11l-3 3 3 3"/>',
  pageNext: '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M11 11l3 3-3 3"/>',
  // ── format
  fillColor: '<path d="M4.5 12.5L11 6l6.5 6.5-5 5a2 2 0 0 1-3 0z"/><path d="M8 3l3 3"/><path d="M19 15s2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2 2-3.5 2-3.5z"/>',
  lineColor: '<path d="M4 20l3-1 11-11-2-2L5 17z"/><path d="M14 6l2-2 2 2-2 2"/><path d="M13 21h8" stroke-width="3"/>',
  lineWeight: '<path d="M4 6h16" stroke-width="1"/><path d="M4 11h16" stroke-width="2"/><path d="M4 17h16" stroke-width="3.5"/>',
  arrowStart: '<path d="M21 12H5"/><path d="M9 7l-5 5 5 5z" fill="currentColor"/>',
  arrowEnd: '<path d="M3 12h16"/><path d="M15 7l5 5-5 5z" fill="currentColor"/>',
  bold: '<path d="M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z"/>',
  italic: '<path d="M10 4h8M6 20h8M14 4l-4 16"/>',
  underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 21h14"/>',
  strike: '<path d="M4 12h16M16.5 7.5A4 4 0 0 0 12.5 5H11a3.5 3.5 0 0 0 0 7M8 17a4 4 0 0 0 4 2h1.5a3.5 3.5 0 0 0 2.5-6"/>',
  textAlignLeft: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
  textAlignCenter: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
  textAlignRight: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
  valignTop: '<path d="M4 4h16"/><rect x="8" y="7" width="8" height="6" rx="1"/><path d="M12 13v7"/>',
  valignMiddle: '<path d="M4 12h4M16 12h4"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  valignBottom: '<path d="M4 20h16"/><rect x="8" y="11" width="8" height="6" rx="1"/><path d="M12 4v7"/>',
  fontUp: '<path d="M3 20l5-14h1l5 14M5 15h7"/><path d="M18 11V5M15 8l3-3 3 3"/>',
  fontDown: '<path d="M3 20l5-14h1l5 14M5 15h7"/><path d="M18 5v6M15 8l3 3 3-3"/>',
  shadow: '<rect x="3" y="3" width="12" height="12" rx="2"/><path d="M15 7h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-4" fill="currentColor" fill-opacity=".35"/>',
  routeStraight: '<rect x="2.5" y="3" width="6" height="5" rx="1"/><rect x="15.5" y="16" width="6" height="5" rx="1"/><path d="M7 8.5l10 7.5"/>',
  routeCurved: '<rect x="2.5" y="3" width="6" height="5" rx="1"/><rect x="15.5" y="16" width="6" height="5" rx="1"/><path d="M5.5 8c0 8 13 1 13 8"/>',
  reverse: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  opacity: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6" fill="currentColor" fill-opacity=".35"/>',
  // ── arrange
  bringFront: '<rect x="8" y="8" width="12" height="12" rx="1.5" fill="currentColor" fill-opacity=".35"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>',
  sendBack: '<rect x="4" y="4" width="12" height="12" rx="1.5" fill="currentColor" fill-opacity=".35"/><rect x="8" y="8" width="12" height="12" rx="1.5"/>',
  bringForward: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M4 14V5a1 1 0 0 1 1-1h9"/><path d="M14 12v4M12 14l2-2 2 2"/>',
  sendBackward: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M4 14V5a1 1 0 0 1 1-1h9"/><path d="M14 16v-4M12 14l2 2 2-2"/>',
  alignLeft: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="8" height="4" rx="1"/>',
  alignCenter: '<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="7.5" y="14" width="9" height="4" rx="1"/>',
  alignRight: '<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="9" y="14" width="8" height="4" rx="1"/>',
  alignTop: '<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="8" rx="1"/>',
  alignMiddle: '<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="7.5" width="4" height="9" rx="1"/>',
  alignBottom: '<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="9" width="4" height="8" rx="1"/>',
  distributeH: '<path d="M3 4v16M21 4v16"/><rect x="9" y="7" width="6" height="10" rx="1"/>',
  distributeV: '<path d="M4 3h16M4 21h16"/><rect x="7" y="9" width="10" height="6" rx="1"/>',
  ungroup: '<rect x="3" y="3" width="8" height="8" rx="1"/><circle cx="16.5" cy="16.5" r="4"/><path d="M14 4h6v6" stroke-dasharray="2 2"/>',
  rotateRight: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  rotateLeft: '<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 4v7h7"/>',
  flipH: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 6L3 18h6zM15 6l6 12h-6z"/>',
  flipV: '<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M6 9L18 3v6zM6 15l12 6v-6z"/>',
  position: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  layout: '<rect x="9" y="3" width="6" height="4" rx="1"/><rect x="3" y="17" width="6" height="4" rx="1"/><rect x="15" y="17" width="6" height="4" rx="1"/><path d="M12 7v5M6 17v-5h12v5"/>',
  autoAlign: '<rect x="3" y="9" width="5" height="6" rx="1"/><rect x="10" y="9" width="5" height="6" rx="1"/><rect x="17" y="9" width="4" height="6" rx="1"/><path d="M3 5h18M3 19h18" stroke-dasharray="2 2"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v2"/>',
  // ── design
  design: '<path d="M12 3a9 9 0 1 0 0 18 2 2 0 0 0 1.5-3.3 2 2 0 0 1 1.5-3.2H17a4 4 0 0 0 4-4c0-4.2-4-7.5-9-7.5z"/><rect x="6" y="9" width="3" height="3" rx=".5"/><circle cx="12" cy="7.5" r="1.3"/><circle cx="16" cy="10" r="1.3"/>',
  variant: '<circle cx="7" cy="7" r="3.5"/><circle cx="17" cy="7" r="3.5" fill="currentColor" fill-opacity=".35"/><circle cx="7" cy="17" r="3.5" fill="currentColor" fill-opacity=".65"/><circle cx="17" cy="17" r="3.5" fill="currentColor"/>',
  // ── view
  fitPage: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>',
  zoomSelection: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/><rect x="8" y="8" width="6" height="6" rx="1" stroke-dasharray="2 1.5"/>',
  rulers: '<path d="M3 3h18v5H8v13H3z"/><path d="M7 3v2M11 3v3M15 3v2M19 3v3M3 12h2M3 16h3M3 20h2"/>',
  grid: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/>',
  dotGrid: '<circle cx="5" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="5" cy="19" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.1" fill="currentColor" stroke="none"/><circle cx="19" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="19" cy="19" r="1.1" fill="currentColor" stroke="none"/>',
  scaleBar: '<path d="M3 13v4h18v-4"/><path d="M12 15v2M7.5 16v1M16.5 16v1"/><path d="M4 8h5M15 8h5"/><path d="M10.5 6.5 9 8l1.5 1.5M13.5 6.5 15 8l-1.5 1.5"/>',
  snapGrid: '<circle cx="5" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="5" r="1.1" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none"/><rect x="10" y="10" width="10" height="10" rx="1.5"/><path d="M10 10 6.5 6.5"/>',
  pageBreaks: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M12 3v18M3 12h18" stroke-dasharray="2.5 2"/>',
  minimap: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="11" y="11" width="8" height="7" rx="1"/><rect x="13" y="13" width="4" height="3" stroke-dasharray="1.5 1"/>',
  snap: '<path d="M6 3v6a6 6 0 0 0 12 0V3"/><path d="M6 3h4v6M14 3h4v6" />',
  smartGuides: '<rect x="3" y="7" width="7" height="7" rx="1"/><rect x="14" y="5" width="7" height="9" rx="1"/><path d="M2 14h20" stroke-dasharray="2 2"/>',
  presentation: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8 21h8"/><path d="M10 8l5 2.5-5 2.5z" fill="currentColor"/>',
  // ── data
  // ── my shapes and stencils
  // ── stencil categories
  stBlocks: '<path d="M3 8l4-4h14v12l-4 4H3z"/><path d="M3 8h14v12M17 8l4-4"/>',
  // ── templates
  // ── reports
  // ── more command icons
  duplicate: '<rect x="3" y="3" width="11" height="11" rx="2"/><rect x="10" y="10" width="11" height="11" rx="2"/><path d="M15.5 13.5v5M13 16h5"/>',
  alignMenu: '<path d="M4 4h16M4 20h16"/><rect x="6" y="8" width="5" height="8" rx="1"/><rect x="13" y="10" width="5" height="4" rx="1"/>',
  textBox: '<rect x="3" y="5" width="18" height="14" rx="1.5" stroke-dasharray="3 2"/><path d="M8 9h8M12 9v7"/>',
  // ── XMI (Enterprise Architect, MagicDraw, Papyrus): angle brackets with an arrow in / out, or a model box
  // ── mind map commands (MindManager): a topic with a new one beside / under it, +/−, all closed / open, laid out again
  // A process with a token on its way.
  bpmnSimulate: '<circle cx="4" cy="12" r="2.5"/><rect x="9" y="8" width="7" height="8" rx="2"/><circle cx="21" cy="12" r="1.8" stroke-width="2.6"/><path d="M6.5 12H9M16 12h3"/><circle cx="7.8" cy="12" r="1.4" fill="currentColor"/>',
  mmRelayout: '<rect x="9" y="10" width="6" height="4" rx="1.5"/><path d="M9 12H5M15 12h4M5 7v10M19 7v10"/><path d="M20 3a9 9 0 0 0-9-1.5M4 21a9 9 0 0 0 9 1.5"/><path d="M17 2.5l3 .5-.5 3"/>',
  // ── moving backgrounds (start page chips): anim + the ANIMATIONS name, capitalised
  animComponents: '<rect x="5" y="3" width="10" height="7" rx="1"/><path d="M3 5h4M3 8h4"/><circle cx="19" cy="6.5" r="2"/><path d="M15 6.5h2"/><rect x="9" y="14" width="10" height="7" rx="1"/><path d="M9 17.5H6"/><path d="M5 15.5a2 2 0 0 0 0 4"/>',
  animLayers: '<rect x="2" y="2.5" width="20" height="5" rx="1.5"/><rect x="2" y="9.5" width="20" height="5" rx="1.5"/><rect x="2" y="16.5" width="20" height="5" rx="1.5"/><path d="M8 7.5v2M16 14.5v2M12 7.5v2" stroke-dasharray="1.2 1"/>',
  animShapes: '<rect x="2.5" y="3" width="7" height="6" rx="0.5"/><path d="M2.5 5.5h7"/><ellipse cx="17" cy="6" rx="4.5" ry="2.5"/><path d="M7 13l3.5 3.5L7 20l-3.5-3.5z"/><circle cx="17" cy="14.5" r="1.4"/><path d="M17 16v2.5M15.2 17h3.6M17 18.5l-1.4 2.5M17 18.5l1.4 2.5"/>',
};

/** The icon for a moving background kind (`aurora` → `animAurora`). */
export const animationIcon = (kind) => `anim${kind[0].toUpperCase()}${kind.slice(1)}`;
/** Numbered folders 1–10: the recent folders menu, so no two of its rows look the same. */
const RECENT_DIR_ICONS = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`recentDir${i + 1}`, `<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><text x="12" y="17" font-size="${i < 9 ? 8.5 : 7}" text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700">${i + 1}</text>`]));
const paths = { ...base, ...DESIGN_ICONS, ...RECENT_DIR_ICONS };

export const ICON_NAMES = Object.keys(paths);
export const hasIcon = (name) => Object.hasOwn(paths, name);
/** The inner SVG of an icon (24×24, stroke-drawn): the insert library makes vector layers of it. */
export const iconMarkup = (name) => (Object.hasOwn(paths, name) ? paths[name] : '');

/** The icon's first shape carries a light wash of its colour when it encloses something. */
const hasWash = (body) => /^<(rect|circle|ellipse)\b(?![^>]*\bfill=)/.test(body) || /^<path d="[^"]*[zZ]\s*"(?![^>]*\bfill=)[^>]*\/>/.test(body);

export function icon(name, className = 'icon') {
  const known = Object.hasOwn(paths, name) ? name : 'dot';
  const body = paths[known];
  return `<svg class="${className}" data-icon="${known}" data-tone="${toneOf(known)}"${hasWash(body) ? ' data-wash=""' : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
