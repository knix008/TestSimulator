// The icons of what is around the editors (src/suite): the same 24×24 stroke style as icons.js, which
// merges them; every command has one of its own.
const page = '<path d="M5 3h8l5 5v4"/><path d="M13 3v5h5"/><path d="M5 3v18h6"/>';
const tabs = '<path d="M2.5 19V8.5h19V19z"/><path d="M2.5 8.5V5h6v3.5"/>';

export const SUITE_ICONS = {
  commandSearch: '<path d="M3 5h18v5H3z"/><path d="M6 7.5h5"/><circle cx="13" cy="16" r="3.5"/><path d="M15.6 18.6L19 22"/>',
  keysEdit: '<rect x="2" y="5" width="20" height="10" rx="2"/><path d="M6 8.5h.01M10 8.5h.01M14 8.5h.01M18 8.5h.01M8 12h5"/><path d="M14 21l5.5-5.5 1.8 1.8L15.8 22.5H14z"/>',
  barEdit: '<rect x="2.5" y="4" width="19" height="6" rx="1.5"/><path d="M6 7h.01M10 7h.01M14 7h.01"/><path d="M12 13v8M8 17h8"/>',
  moveUp: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  moveDown: '<path d="M12 4v15M6 13l6 6 6-6"/>',

  // ── files
  fileTools: `${page}<circle cx="17" cy="17" r="2.2"/><path d="M17 12.8v2M17 19.2v2M12.8 17h2M19.2 17h2"/>`,
  convertKind: '<path d="M3 3h6l3 3v6H3z"/><path d="M12 13h6l3 3v5h-9z"/><path d="M15.5 5.5H19v4M19 9.5l-2-2M19 9.5l2-2M8.5 18.5H5v-3.5M5 15l-2 2M5 15l2 2"/>',
  batchConvert: '<path d="M7 6V3h9l4 4v10h-3"/><path d="M4 6.5h8l4 4V21H4z"/><path d="M7 14h5.5M10.5 12l2 2-2 2M13 18H7.5M9.5 16.2L7.5 18l2 1.8"/>',
  batchPrint: '<path d="M8 7V2.5h10V7"/><path d="M6 17H3.5V9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8H18"/><path d="M8 13h9v8.5H8z"/><path d="M10.5 16h4M10.5 18.5h4M5.5 4.5v-2"/>',
  repairFile: `${page}<path d="M20.5 13.5a3 3 0 0 0-4 3.7L12.5 21l1.2 1.2 3.9-3.9a3 3 0 0 0 3.7-4l-1.7 1.7-1.4-.2-.2-1.3z"/>`,
  templateSave: '<rect x="3" y="3" width="13" height="16" rx="1.5"/><path d="M3 8h13M8 8v11"/><path d="M18.5 13v7M15.5 17l3 3 3-3"/>',
  templateOwn: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M4 8h16M9 8v13"/><circle cx="14.5" cy="13" r="1.8"/><path d="M11.5 18.5c.6-3 5.4-3 6 0"/>',
  folderAdd: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  markFinal: `${page}<path d="M13 16.5l2.8 3 5.2-6"/>`,
  slideLock: '<path d="M3 4h18M4.5 4v10H11"/><path d="M19.5 4v5"/><rect x="13" y="15" width="8.5" height="6.5" rx="1.2"/><path d="M15 15v-1.5a2.2 2.2 0 0 1 4.4 0V15"/>',
  pin: '<path d="M9 3h6l-1 6 3.5 3.5h-11L10 9z"/><path d="M12 12.5V21"/>',

  // ── the document as a whole
  compareFiles: '<path d="M3 4h7v16H3zM14 4h7v16h-7z"/><path d="M5 8h3M5 11.5h3M16 8h3M16 15h3"/><path d="M5 15h3M16 11.5h3" stroke-width="2.6"/>',
  translateDoc: `${page}<path d="M12.5 22l3.7-9 3.7 9M13.8 19h4.8"/><path d="M7.5 10h4M9.5 8.5V10c0 2-1 3.5-2.5 4"/>`,

  // ── pictures from outside, the clipboard
  screenshot: '<path d="M3 8V4h4M17 4h4v4M21 15v5h-4M7 20H3v-5"/><rect x="7.5" y="8" width="9" height="8" rx="1"/>',
  cameraInsert: '<path d="M3 8h4l1.5-2.5h7L17 8h4v11.5H3z"/><circle cx="12" cy="13.5" r="3.6"/>',
  scanner: '<path d="M4 9.5L19 4"/><rect x="3" y="11" width="18" height="8" rx="1.5"/><path d="M6.5 15h7M17.5 15h.01"/>',
  clipHistory: '<path d="M9 4H5.5v17H12"/><path d="M15 4h3.5v6"/><rect x="9" y="2.5" width="6" height="3.5" rx="1"/><circle cx="17" cy="17" r="4.5"/><path d="M17 14.5V17l1.8 1.2"/>',

  // ── tabs and windows
  tabsCloseOthers: `${tabs}<path d="M12.5 4l3 3M15.5 4l-3 3M18 4l3 3M21 4l-3 3"/><path d="M6 13h5"/>`,
  tabsCloseRight: `${tabs}<path d="M6 13.7h8M11.5 11l2.7 2.7-2.7 2.7M18 11v6M12.5 5.5h8"/>`,
  fileReveal: '<path d="M3 18V7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v3"/><path d="M3 18h7"/><path d="M11.5 17.5c2.5-4.5 8-4.5 10.5 0-2.5 4.5-8 4.5-10.5 0z"/><circle cx="16.7" cy="17.5" r="1.3"/>',
  pathCopy: '<rect x="8" y="8" width="13" height="13" rx="1.5"/><path d="M5 15.5H3V3h12.5v2"/><path d="M11.5 17.5l2.5-6M15.5 17.5l2.5-6"/>',
  windowNew: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8.5h18M12 11.5v5.5M9.2 14.2h5.6"/>',
  tabToWindow: '<path d="M3 13V5h7v3h5v5z"/><rect x="11" y="14" width="10" height="7.5" rx="1.2"/><path d="M11 17h10M17.5 11V5.5M15.5 7.5l2-2 2 2"/>',

  // ── the keyboard's way round, updates
  uiScale: '<rect x="3" y="4" width="18" height="13" rx="1.5"/><path d="M8.5 20.5h7M12 17v3.5"/><path d="M7.5 13.5v-3M7.5 13.5h3M16.5 7.5h-3M16.5 7.5v3M7.5 13.5l3-3M16.5 7.5l-3 3"/>',
  contrastSystem: '<rect x="3" y="4" width="18" height="13" rx="1.5"/><path d="M8.5 20.5h7M12 17v3.5"/><circle cx="12" cy="10.5" r="3.6"/><path d="M12 6.9v7.2a3.6 3.6 0 0 1 0-7.2z" fill="currentColor"/>',
  openInTab: '<path d="M3 20V7h6l1.5 3H21v10z"/><path d="M12 5V2.5M14.8 4.6l1.4-2M9.2 4.6l-1.4-2"/><path d="M12 12.5v5M9.8 15.3l2.2 2.2 2.2-2.2"/>',
  regionNext: '<rect x="3" y="3.5" width="18" height="13" rx="1.5"/><path d="M8.5 3.5v13M15.5 3.5v13"/><path d="M5 20.5h13M15.5 18.2l2.5 2.3-2.5 2.3"/>',
  regionPrev: '<rect x="3" y="3.5" width="18" height="13" rx="1.5"/><path d="M8.5 3.5v13M15.5 3.5v13"/><path d="M19 20.5H6M8.5 18.2L6 20.5l2.5 2.3"/>',
  updateCheck: '<path d="M20 11a8 8 0 0 0-14.5-3.5L3.5 10M3.5 5v5h5"/><path d="M4 13.5a8 8 0 0 0 9 6.4"/><path d="M15 18.5l2.3 2.5 4.2-5"/>',
  offlineApp: '<path d="M7 16.5a4 4 0 0 1-.5-7.9 5.5 5.5 0 0 1 10.6 1 3.5 3.5 0 0 1 2.9 3.6"/><rect x="11" y="15" width="10" height="6.5" rx="1"/><path d="M14.5 21.5h3"/>',
};
