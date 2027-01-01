// The icons of the windows and keys for whole tables (tabledialogs.js): 24×24 strokes like icons.js, one of
// its own for every command.
const grid = '<rect x="3" y="4" width="18" height="16" rx="1.5"/>';
const small = '<rect x="2.5" y="3.5" width="13" height="11" rx="1.2"/><path d="M2.5 9h13M9 3.5v11"/>';

export const TABLE_ICONS = {
  tableProperties: `${small}<path d="M19 12.500v2M19 19.500v2M14.900 14.700l1.700 1M21.400 18.300l1.700 1M14.900 19.300l1.700-1M21.400 15.700l1.700-1"/><circle cx="19" cy="17" r="2.500"/>`,
  tableRowsCols: `${small}<path d="M19 4v7M15.5 18.500h7M19 15v7M5 18.500h6"/>`,
  cellsDelete: `${grid}<path d="M3 9.300h18M9 4v16M12.500 12.500l5 4.500M17.500 12.500l-5 4.500"/>`,
  tableCopyTurned: '<rect x="3" y="3" width="11" height="6" rx="1"/><path d="M3 6h11M8.500 3v6"/><rect x="15" y="11" width="6" height="11" rx="1"/><path d="M18 11v11M15 16.500h6M11 12v4.500h-5M8 14.500l-2 2 2 2"/>',
  cellThousands: '<rect x="2.5" y="4" width="19" height="16" rx="1.5"/><path d="M5.500 10l1.500-1v6M12.500 9h3.500l-2 2.500a2 2 0 1 1-1.800 2.800M9.800 14.500v1l-.8 1.500"/>',
  cellDecimalMore: '<path d="M3 11.500h.01"/><rect x="5.500" y="4" width="5" height="8" rx="2.500"/><rect x="13" y="4" width="5" height="8" rx="2.500"/><path d="M6 18h11M14 15l3 3-3 3"/>',
  cellDecimalLess: '<path d="M6 11.500h.01"/><rect x="9" y="4" width="5" height="8" rx="2.500"/><path d="M18 18H7M10 15l-3 3 3 3M17.500 5.500l3.500 4.500M21 5.500l-3.500 4.500"/>',
  tableCaption: '<rect x="4" y="3" width="16" height="11" rx="1.200"/><path d="M4 8.500h16M12 3v11M4 18h9M4 21h5M18 16v5M15.500 18.500h5"/>',
  cellBlock: `${grid}<path d="M3 12h18M12 4v16"/><path d="M5 6h5v4H5z" fill="currentColor"/>`,
  cellBlockRow: `${grid}<path d="M9 4v16M15 4v16"/><path d="M3 9.500h18v5H3z" fill="currentColor"/>`,
  cellBlockCol: `${grid}<path d="M3 9.300h18M3 14.700h18"/><path d="M9.500 4h5v16h-5z" fill="currentColor"/>`,
  tableSelect: '<rect x="5.500" y="6.500" width="13" height="11" rx="1"/><path d="M5.500 12h13M12 6.500v11"/><path d="M2 5.500V3h2.500M22 5.500V3h-2.500M2 18.500V21h2.500M22 18.500V21h-2.500"/>',
};
