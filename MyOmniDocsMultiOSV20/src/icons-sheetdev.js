// Icons of the spreadsheet's developer commands (sheet/developer.js): 24×24 strokes like icons.js, which merges them.
export const SHEETDEV_ICONS = {
  // controls with properties and events
  shAxButton: '<rect x="3" y="7" width="18" height="10" rx="2.500"/><path d="M8 12h8"/><path d="M16 4.500l2 2 3-3" stroke-width="1.6"/>',
  shAxText: '<rect x="2.500" y="7" width="19" height="10" rx="1.500"/><path d="M6 10v4M5 10h2M5 14h2"/><path d="M10 12h7" stroke-dasharray="1.500 1.500"/>',
  shAxList: '<rect x="4" y="3" width="16" height="18" rx="1.500"/><path d="M7 7.500h10M7 12h10M7 16.500h6"/><rect x="6" y="10.300" width="12" height="3.400" fill="currentColor" opacity=".25" stroke="none"/>',
  shAxCombo: '<rect x="2.500" y="7" width="19" height="10" rx="1.500"/><path d="M15 7v10"/><path d="M16.800 11l1.700 2 1.700-2"/><path d="M5.500 12h6.500"/>',
  shAxCheck: '<rect x="3" y="5" width="14" height="14" rx="2"/><path d="M6.500 12l2.500 2.500 5-5.500"/><path d="M19.500 3.500v4M17.500 5.500h4"/>',
  shAxOption: '<circle cx="10" cy="12" r="7"/><circle cx="10" cy="12" r="3" fill="currentColor"/><path d="M19.500 3.500v4M17.500 5.500h4"/>',
  shAxToggle: '<rect x="2.500" y="7" width="19" height="10" rx="5"/><circle cx="16.500" cy="12" r="3" fill="currentColor"/>',
  shAxSpin: '<rect x="7" y="2.500" width="10" height="19" rx="1.500"/><path d="M7 12h10"/><path d="M9.500 8.500L12 6l2.500 2.500M9.500 15.500L12 18l2.500-2.500"/>',
  shAxScroll: '<rect x="2.500" y="8.500" width="19" height="7" rx="1.500"/><rect x="8.500" y="10" width="6" height="4" rx="1" fill="currentColor" stroke="none"/><path d="M5 12h1.500M17.500 12H19"/>',
  shAxLabel: '<path d="M4 18L9 6l5 12M6 14h6"/><path d="M16 9h5M16 13h5M16 17h3" stroke-dasharray="1.500 1"/>',
  shAxImage: '<rect x="3" y="4" width="18" height="16" rx="1.500" stroke-dasharray="3 2"/><circle cx="9" cy="10" r="1.800"/><path d="M5 18l5-5 3 3 2-2 4 4"/>',
  // design mode, properties, form controls
  shDevDesign: '<path d="M4 20l4-1L19 8l-3-3L5 16z"/><path d="M14 7l3 3"/><path d="M3 4h5M3 4v5" stroke-dasharray="1.500 1.500"/>',
  shDevProps: '<rect x="3" y="3" width="18" height="18" rx="1.500"/><path d="M3 8.500h18M3 14h18M10 3v18"/><path d="M5 11.300h3M12.500 11.300h6M5 17h3M12.500 17h4"/>',
  shCtlLabel: '<rect x="3" y="6" width="18" height="12" rx="1" stroke-dasharray="2 1.500"/><path d="M7 15l2.500-6 2.500 6M8 13h3"/><path d="M14 15h4"/>',
  shCtlGroup: '<path d="M8 5H4a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="M10 5h6"/><path d="M7 11h4M7 15h6"/><circle cx="16" cy="13" r="1.600"/>',
  // XML maps
  shXmlSource: '<path d="M7 7L3 12l4 5M17 7l4 5-4 5M14 5l-4 14"/>',
  shXmlAdd: '<path d="M6 8L2.500 12 6 16M13 8l3.500 4-3.500 4M11 6l-3 12"/><path d="M20 3v6M17 6h6"/>',
  shXmlImport: '<path d="M6 6L2.500 9.500 6 13M12 6l3.500 3.500L12 13M10 4.500l-2 10"/><path d="M19 4v12M16 13l3 3 3-3"/><path d="M4 20h16"/>',
  shXmlExport: '<path d="M6 6L2.500 9.500 6 13M12 6l3.500 3.500L12 13M10 4.500l-2 10"/><path d="M19 16V4M16 7l3-3 3 3"/><path d="M4 20h16"/>',
  shXmlDelete: '<path d="M6 7L2.500 11 6 15M12 7l3.500 4L12 15M10 5l-2 11"/><path d="M17 16l5 5M22 16l-5 5"/>',
  shXmlCell: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 10h18M9 5v14"/><rect x="9" y="10" width="6" height="5" fill="currentColor" opacity=".35" stroke="none"/>',
  shXmlList: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 8h18M3 13h18M3 18h18M9 3v18"/>',
  // add-ins, recording, the menu
  shAddins: '<path d="M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3V3z"/>',
  shRecordRelative: '<circle cx="8" cy="12" r="4.500"/><circle cx="8" cy="12" r="1.800" fill="currentColor"/><path d="M14 12h7M18 9l3 3-3 3"/><path d="M14 5h3M14 19h3" stroke-dasharray="1 1.500"/>',
  shDevMenu: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/><circle cx="12" cy="12" r="2"/><path d="M12 3v3M12 18v3"/>',
};
