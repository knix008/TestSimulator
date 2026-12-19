// The icons of the word processor's table, picture and review tools (wordobjects.js). The same 24×24
// stroke style as icons.js (which merges them); every command has one of its own.
const grid = '<rect x="3" y="4" width="18" height="16" rx="1.5"/>';
const half = '<rect x="2.5" y="3.5" width="13" height="11" rx="1.2"/><path d="M2.5 7.2h13M2.5 10.8h13M7 3.5v11M11.2 3.5v11"/>';
const photo = '<rect x="3" y="4" width="18" height="16" rx="2"/>';

export const OBJECT_ICONS = {
  // ── tables
  tableStyles: `${half}<path d="M20.5 9.5l-5 5M14 16c-1.8 0-2.4 1.4-2.4 2.6 0 .9-.6 1.6-1.4 1.9 2.8 1 6.2.2 6.2-2.4A2.2 2.2 0 0 0 14 16z"/>`,
  tableFormula: `${grid}<path d="M3 9h18M9 4v16M13.5 12.5l4 4M17.5 12.5l-4 4"/>`,
  tableRecalc: '<rect x="3" y="3" width="10" height="18" rx="1.5"/><path d="M5.5 7h5M5.5 11.5h.01M8 11.5h.01M10.5 11.5h.01M5.5 15.5h.01M8 15.5h.01"/><path d="M21 9.5a4 4 0 1 0 .3 4M21.5 7v3h-3"/>',
  blockSum: `${half}<path d="M21 13.5h-5l2.8 3.6-2.8 3.9h5.2"/>`,
  blockAverage: `${half}<circle cx="18" cy="18" r="3"/><path d="M15 21l6-6"/>`,
  blockProduct: `${half}<path d="M15.5 15.5l5.5 5.5M21 15.5L15.5 21"/>`,
  cellSeries: '<rect x="3" y="3" width="7" height="5" rx="1"/><rect x="3" y="9.5" width="7" height="5" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/><path d="M16.5 4v15M13 15.5l3.5 3.5 3.5-3.5"/>',
  rowsEven: `${grid}<path d="M3 9.3h18M3 14.7h18M12 6v1.5M12 11v2M12 16.5V18"/>`,
  colsEven: `${grid}<path d="M9 4v16M15 4v16M5.2 12h1.6M11.2 12h1.6M17.2 12h1.6"/>`,
  tableFitContent: '<rect x="7" y="5" width="10" height="14" rx="1.2"/><path d="M7 12h10M1.5 12H5M3.5 10L5.5 12l-2 2M22.5 12H19M20.5 10l-2 2 2 2"/>',
  tableFitPage: '<path d="M3 3v18M21 3v18"/><rect x="6" y="7" width="12" height="10" rx="1"/><path d="M6 12h12M12 7v10"/>',
  tableFitFixed: '<rect x="4" y="3.5" width="16" height="10" rx="1.2"/><path d="M4 8.5h16M12 3.5v10M4 18.5h16M4 16.5v4M20 16.5v4"/>',
  cellsSplit: `${grid}<path d="M12 4v16M3 12h18" stroke-dasharray="2.5 2.5"/>`,
  tableBreak: '<path d="M4 3h16v6H4zM4 15h16v6H4zM12 3v6M12 15v6"/><path d="M2 12h3M8 12h3M13 12h3M19 12h3"/>',
  tableJoin: '<path d="M4 2.5h16v6H4zM4 15.5h16v6H4z"/><path d="M12 10v4M10 11.5l2-2 2 2M10 12.5l2 2 2-2"/>',
  tableToText: '<rect x="2.5" y="3" width="9" height="9" rx="1"/><path d="M2.5 7.5h9M7 3v9M14.5 7.5h3.5v4M16 9.5l2 2 2-2M4 16h16M4 20h11"/>',
  tableTranspose: '<path d="M3 4h12v4H3zM3 8h4v8H3z"/><path d="M20 11v6a3 3 0 0 1-3 3h-5M14.5 17.5L12 20l2.5 2.5M17.5 13.5L20 11l2.5 2.5"/>',
  tableSort: '<rect x="2.5" y="4" width="10" height="16" rx="1.2"/><path d="M2.5 9.3h10M2.5 14.6h10M17.5 5v14M14.5 8l3-3 3 3M14.5 16l3 3 3-3"/>',
  cellBorders: '<path d="M4 4h16v16H4z"/><path d="M4 12h16M12 4v16" stroke-dasharray="1.5 2.5"/><path d="M4 20h16" stroke-width="3"/>',
  cellOptions: `${grid}<rect x="7" y="8" width="10" height="8" rx="0.5" stroke-dasharray="2 2"/>`,
  tableOptions: `${half}<circle cx="18" cy="18" r="2.2"/><path d="M18 14.2v1.6M18 20.2v1.6M14.2 18h1.6M20.2 18h1.6"/>`,
  cellDiagonal: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 4l16 16M20 4L4 20"/>',
  cellPattern: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 10l6-6M4 16L16 4M6 20L20 6M12 20l8-8M18 20l2-2"/>',
  tableSpacing: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  numberFormat: '<path d="M4 8l2-1.5V17M10 8.5c0-2.5 4.5-2.5 4.5 0 0 2-4.5 4-4.5 8.5h4.5M17.5 7H21l-2 3.5c3 0 3 6.5-1.5 6"/>',
  noWrap: '<path d="M3 5v14M21 5v14M6 12h10M13 9l3 3-3 3"/>',
  lineStyle: '<path d="M3 6h18"/><path d="M3 12h18" stroke-dasharray="4 3"/><path d="M3 18h18" stroke-dasharray="1 3"/>',
  altText: `${photo}<path d="M7 15.5l2.5-7 2.5 7M8 13h3M14 8.5v7h3.5"/>`,
  lookH: `${grid}<path d="M3 5.5h18v4H3z" fill="currentColor"/><path d="M3 14.5h18"/>`,
  lookT: `${grid}<path d="M3 14.5h18v4H3z" fill="currentColor"/><path d="M3 9.5h18"/>`,
  lookF: `${grid}<path d="M4.5 4v16h4V4z" fill="currentColor"/><path d="M14.5 4v16"/>`,
  lookL: `${grid}<path d="M15.5 4v16h4V4z" fill="currentColor"/><path d="M9.5 4v16"/>`,
  lookB: `${grid}<path d="M3 7.5h18v3H3zM3 14h18v3H3z" fill="currentColor"/>`,
  lookC: `${grid}<path d="M7 4v16h3V4zM14 4v16h3V4z" fill="currentColor"/>`,
  dirAcross: '<path d="M3.5 17l4.5-11 4.5 11M5.2 13h5.6M15 12h6M18.5 9.5L21 12l-2.5 2.5"/>',
  dirDown: '<path d="M7 3.5L18 8 7 12.5M11 5.2v5.6M12 15v6M9.5 18.5L12 21l2.5-2.5"/>',
  dirUp: '<path d="M17 20.5L6 16l11-4.5M13 18.8v-5.6M12 9V3M9.5 5.5L12 3l2.5 2.5"/>',
  dirVertical: '<path d="M6 4h6M9 4v4M6 11h6M9 11v4M6 18h6M18 4v16M15.5 17.5L18 20l2.5-2.5"/>',
};
