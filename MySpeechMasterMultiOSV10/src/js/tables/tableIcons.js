// package tables: colour UI icons (24 × 24) of the table commands, merged into ICONS (editor/uiIcons.js).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', P = '#a855f7', C = '#06b6d4', K = '#ec4899', O = '#f97316', N = '#94a3b8', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const grid = `<rect x="3" y="3" width="18" height="18" fill="#fff"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18M3 3h18v18H3z" stroke="#cbd5e1" stroke-width="1" fill="none" stroke-dasharray="1.6 1.2"/>`;
const hl = (d, c = B) => `<path d="${d}" ${st(c, 2.2)}/>`;
const border = (d, c) => S(grid + hl(d, c));
const tbl = (extra = '', hc = B) => `<rect x="2.5" y="4" width="15" height="13" rx="1" fill="#fff" stroke="${hc}" stroke-width="1.2"/><rect x="2.5" y="4" width="15" height="3.5" rx="1" fill="${hc}"/><path d="M2.5 11.5h15M7.5 7.5V17M12.5 7.5V17" ${st(hc, 1)}/>${extra}`;
const badge = (c, inner) => `<circle cx="18" cy="18" r="4.6" fill="${c}"/>${inner}`;
const plus = badge(G, `<path d="M18 15.8v4.4M15.8 18h4.4" ${st('#fff', 1.6)}/>`);
const minus = badge(R, `<path d="M15.8 18h4.4" ${st('#fff', 1.7)}/>`);

export const TABLE_ICONS = {
  tblStyles: S(`<rect x="2.5" y="3" width="8.5" height="8" rx="1" fill="#dbeafe" stroke="${B}"/><rect x="2.5" y="3" width="8.5" height="2.6" fill="${B}"/><rect x="13" y="3" width="8.5" height="8" rx="1" fill="#dcfce7" stroke="${G}"/><rect x="13" y="3" width="8.5" height="2.6" fill="${G}"/><rect x="2.5" y="13" width="8.5" height="8" rx="1" fill="#ffedd5" stroke="${O}"/><rect x="2.5" y="13" width="8.5" height="2.6" fill="${O}"/><rect x="13" y="13" width="8.5" height="8" rx="1" fill="#f3e8ff" stroke="${P}"/><rect x="13" y="13" width="8.5" height="2.6" fill="${P}"/>`),
  tblOptions: S(tbl(`<rect x="13" y="13" width="8.5" height="8.5" rx="1.5" fill="${G}"/><path d="M15 17.3l1.8 1.8 3.2-3.6" ${st('#fff', 1.5)}/>`)),
  tblClear: S(tbl('', N) + badge(R, `<path d="M16.3 16.3l3.4 3.4M19.7 16.3l-3.4 3.4" ${st('#fff', 1.5)}/>`)),
  tblBorder_all: border('M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18', B),
  tblBorder_outside: border('M3 3h18v18H3z', B),
  tblBorder_inside: border('M3 9h18M3 15h18M9 3v18M15 3v18', P),
  tblBorder_top: border('M3 3h18', O),
  tblBorder_bottom: border('M3 21h18', O),
  tblBorder_left: border('M3 3v18', O),
  tblBorder_right: border('M21 3v18', O),
  tblBorder_insideH: border('M3 9h18M3 15h18', C),
  tblBorder_insideV: border('M9 3v18M15 3v18', C),
  tblBorder_none: S(grid + `<circle cx="17.5" cy="17.5" r="4.5" fill="${R}"/><path d="M15.6 15.6l3.8 3.8M19.4 15.6l-3.8 3.8" ${st('#fff', 1.5)}/>`),
  tblBorder_diagDown: border('M3 3l18 18', K),
  tblBorder_diagUp: border('M3 21L21 3', K),
  tblDrawTable: S(`<rect x="2.5" y="3.5" width="14" height="13" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M2.5 10h14M9.5 3.5v13" ${st(D, 1)}/><path d="M14.5 21.5l1-3.6 5-5 2.6 2.6-5 5z" fill="${O}"/><path d="M19.5 12.9l2.6 2.6" ${st('#7c2d12', 1)}/>`),
  tblEraser: S(`<rect x="2.5" y="3.5" width="14" height="13" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M2.5 10h14M9.5 3.5v13" stroke="${N}" stroke-width="1" stroke-dasharray="1.5 1.2"/><path d="M12 19.5l5.5-6.5 4.5 3.5-4 4.5h-5z" fill="${K}"/><path d="M12 19.5l3-3.5 4.5 3.5" fill="#fbcfe8"/>`),
  tblPenStyle: S(`<path d="M3 6h18" ${st(D, 2)}/><path d="M3 12h18" stroke="${B}" stroke-width="2" stroke-dasharray="4 2.5"/><path d="M3 18h18" stroke="${O}" stroke-width="2" stroke-dasharray="1 2.5" stroke-linecap="round"/>`),
  tblPenWeight: S(`<path d="M3 5h18" stroke="${D}" stroke-width="1"/><path d="M3 10h18" stroke="${B}" stroke-width="2"/><path d="M3 16.5h18" stroke="${P}" stroke-width="4"/>`),
  tblPenColor: S(`<path d="M14.5 3.5l5 5L9 19H4v-5z" fill="${B}"/><path d="M12.5 5.5l5 5" ${st('#fff', 1.2)}/><rect x="3" y="20" width="18" height="2.5" rx="1" fill="${R}"/>`),
  tblShading: S(`<path d="M5 11l6.5-6.5 6.5 6.5-6.5 6.5z" fill="#e2e8f0" stroke="${D}" stroke-width="1.2"/><path d="M5 11h13l-6.5 6.5z" fill="${Y}"/><path d="M19.5 14s2 2.4 2 3.6a2 2 0 0 1-4 0c0-1.2 2-3.6 2-3.6z" fill="${B}"/>`),
  tblBevel: S(`<rect x="3" y="3" width="18" height="18" rx="1.5" fill="#bfdbfe"/><path d="M3 3h18l-4 4H7z" fill="#eff6ff"/><path d="M3 3l4 4v10l-4 4z" fill="#dbeafe"/><path d="M21 3l-4 4v10l4 4z" fill="#60a5fa"/><path d="M3 21l4-4h10l4 4z" fill="#2563eb"/>`),
  tblShadow: S(`<rect x="6" y="6" width="15" height="15" rx="1.5" fill="#94a3b8" opacity=".6"/>${tbl()}`),
  tblReflection: S(`<rect x="3" y="2.5" width="18" height="10" rx="1" fill="#fff" stroke="${B}" stroke-width="1.2"/><rect x="3" y="2.5" width="18" height="3" fill="${B}"/><path d="M3 8.5h18M9 5.5v7M15 5.5v7" ${st(B, .9)}/><rect x="3" y="14" width="18" height="7.5" rx="1" fill="${B}" opacity=".25"/>`),
  tblInsAbove: S(`<rect x="3" y="11" width="18" height="10" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M3 16h18M9 11v10M15 11v10" ${st(D, 1)}/><rect x="3" y="3" width="18" height="6" rx="1" fill="#dcfce7" stroke="${G}" stroke-width="1.2"/><path d="M12 4.2v3.6M10.2 6h3.6" ${st(G, 1.6)}/>`),
  tblInsBelow: S(`<rect x="3" y="3" width="18" height="10" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M3 8h18M9 3v10M15 3v10" ${st(D, 1)}/><rect x="3" y="15" width="18" height="6" rx="1" fill="#dcfce7" stroke="${G}" stroke-width="1.2"/><path d="M12 16.2v3.6M10.2 18h3.6" ${st(G, 1.6)}/>`),
  tblInsLeft: S(`<rect x="11" y="3" width="10" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M16 3v18M11 9h10M11 15h10" ${st(D, 1)}/><rect x="3" y="3" width="6" height="18" rx="1" fill="#dcfce7" stroke="${G}" stroke-width="1.2"/><path d="M6 10.2v3.6M4.2 12h3.6" ${st(G, 1.6)}/>`),
  tblInsRight: S(`<rect x="3" y="3" width="10" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M8 3v18M3 9h10M3 15h10" ${st(D, 1)}/><rect x="15" y="3" width="6" height="18" rx="1" fill="#dcfce7" stroke="${G}" stroke-width="1.2"/><path d="M18 10.2v3.6M16.2 12h3.6" ${st(G, 1.6)}/>`),
  tblDelRows: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="9.5" width="18" height="5" fill="#fee2e2"/><path d="M3 9.5h18M3 14.5h18M9 3v18M15 3v18" ${st(D, 1)}/><path d="M8 12h8" ${st(R, 2.2)}/>`),
  tblDelCols: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="9.5" y="3" width="5" height="18" fill="#fee2e2"/><path d="M9.5 3v18M14.5 3v18M3 9h18M3 15h18" ${st(D, 1)}/><path d="M12 8v8" ${st(R, 2.2)}/>`),
  tblDelTable: S(tbl() + minus),
  tblMerge: S(`<rect x="3" y="5" width="18" height="14" rx="1" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M12 5v3.5M12 15.5V19" ${st(N, 1.2)}/><path d="M5.5 12h5M10.5 12l-2-2M10.5 12l-2 2M18.5 12h-5M13.5 12l2-2M13.5 12l2 2" ${st(B, 1.6)}/>`),
  tblSplit: S(`<rect x="3" y="5" width="18" height="14" rx="1" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M12 5v14" ${st(O, 1.8)}/><path d="M10 12H5.5M5.5 12l2-2M5.5 12l2 2M14 12h4.5M18.5 12l-2-2M18.5 12l-2 2" ${st(B, 1.5)}/>`),
  tblSelRow: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="9" width="18" height="6" fill="#bfdbfe" stroke="${B}" stroke-width="1.4"/><path d="M9 3v18M15 3v18" ${st(D, 1)}/>`),
  tblSelCol: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="9" y="3" width="6" height="18" fill="#bfdbfe" stroke="${B}" stroke-width="1.4"/><path d="M3 9h18M3 15h18" ${st(D, 1)}/>`),
  tblSelTable: S(`<rect x="3" y="3" width="18" height="18" fill="#bfdbfe" stroke="${B}" stroke-width="1.6"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18" ${st(B, 1)}/>`),
  tblDistRows: S(`<rect x="4" y="3" width="16" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M4 9h16M4 15h16" ${st(D, 1)}/><path d="M12 4.5v3M12 10.5v3M12 16.5v3" ${st(G, 1.5)}/><path d="M10.5 6l1.5-1.5L13.5 6M10.5 18l1.5 1.5 1.5-1.5" ${st(G, 1.3)}/>`),
  tblDistCols: S(`<rect x="3" y="4" width="18" height="16" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M9 4v16M15 4v16" ${st(D, 1)}/><path d="M4.5 12h3M10.5 12h3M16.5 12h3" ${st(G, 1.5)}/><path d="M6 10.5L4.5 12 6 13.5M18 10.5l1.5 1.5-1.5 1.5" ${st(G, 1.3)}/>`),
  tblRowH: S(`<rect x="7" y="3" width="14" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="7" y="9" width="14" height="6" fill="#dbeafe"/><path d="M4 9v6M2.5 10.5L4 9l1.5 1.5M2.5 13.5L4 15l1.5-1.5" ${st(B, 1.4)}/>`),
  tblColW: S(`<rect x="3" y="7" width="18" height="14" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="9" y="7" width="6" height="14" fill="#dbeafe"/><path d="M9 4h6M10.5 2.5L9 4l1.5 1.5M13.5 2.5L15 4l-1.5 1.5" ${st(B, 1.4)}/>`),
  tblMargins: S(`<rect x="3" y="3" width="18" height="18" rx="1" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="7" y="7" width="10" height="10" fill="#dbeafe" stroke="${B}" stroke-dasharray="1.5 1"/><path d="M3.5 12h3M17.5 12h3M12 3.5v3M12 17.5v3" ${st(O, 1.4)}/>`),
  tblTextDir: S(`<path d="M5 4h8M9 4v10" ${st(B, 2)}/><path d="M17 4v14M15 16l2 2.5 2-2.5" ${st(O, 1.6)}/><path d="M4 20h10M12 18l2 2-2 2" ${st(G, 1.5)}/>`),
  tblCellAlign: S(`<rect x="3" y="3" width="18" height="18" rx="1" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M7 12h10M7 9h10M7 15h10" ${st(B, 1.6)}/>`),
  tblSortAsc: S(`<path d="M6 4v16M3 17l3 3 3-3" ${st(D, 1.6)}/><path d="M12 5h3M12 10.5h5M12 16h7" ${st(B, 2)}/>`),
  tblSortDesc: S(`<path d="M6 4v16M3 17l3 3 3-3" ${st(D, 1.6)}/><path d="M12 5h7M12 10.5h5M12 16h3" ${st(O, 2)}/>`),
  tblFormula: S(`<rect x="2.5" y="3.5" width="19" height="17" rx="2" fill="#ecfdf5" stroke="${G}" stroke-width="1.2"/><path d="M15.5 6.5h-6l3.5 5.5-3.5 5.5h6" ${st(G, 1.8)}/>`),
  tblNumFmt: S(`<rect x="2.5" y="4" width="19" height="16" rx="2" fill="#fef3c7" stroke="${Y}" stroke-width="1.2"/><path d="M7 15V9l-1.5 1.2M11 9h2.5L11 15M16.5 9h2v3h-2v3h2" ${st('#b45309', 1.4)}/>`),
  tblRules: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="9" y="9" width="6" height="6" fill="${R}"/><rect x="15" y="15" width="6" height="6" fill="${G}"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18" ${st(D, 1)}/>`),
  tblHeaderRows: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="3" width="18" height="6" fill="${B}"/><path d="M3 15h18M9 9v12M15 9v12" ${st(D, 1)}/>`),
  tblHeaderCols: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="3" width="6" height="18" fill="${P}"/><path d="M9 9h12M9 15h12M15 3v18" ${st(D, 1)}/>`),
  tblFooterRows: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="15" width="18" height="6" fill="${O}"/><path d="M3 9h18M9 3v12M15 3v12" ${st(D, 1)}/>`),
  tblLastCol: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="15" y="3" width="6" height="18" fill="${C}"/><path d="M3 9h12M3 15h12M9 3v18" ${st(D, 1)}/>`),
  tblBand: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="3" y="7.5" width="18" height="4.5" fill="#bfdbfe"/><rect x="3" y="16.5" width="18" height="4.5" fill="#bfdbfe"/>`),
  tblBandCols: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="7.5" y="3" width="4.5" height="18" fill="#bbf7d0"/><rect x="16.5" y="3" width="4.5" height="18" fill="#bbf7d0"/>`),
  tblSheet: S(`<rect x="8" y="3" width="13.5" height="18" rx="1.2" fill="#fff" stroke="#217346" stroke-width="1.2"/><path d="M8 8h13.5M8 13h13.5M8 18h13.5M14.5 3v18" stroke="#86efac" stroke-width="1"/><rect x="2.5" y="6.5" width="10" height="11" rx="1.5" fill="#217346"/><path d="M5 9.2l5 5.6M10 9.2l-5 5.6" ${st('#fff', 1.6)}/>`),
  tblPaste: S(`<rect x="5" y="3.5" width="14" height="18" rx="2" fill="#fde68a" stroke="#b45309" stroke-width="1.1"/><rect x="8.5" y="2" width="7" height="3.5" rx="1" fill="${D}"/><rect x="8" y="9" width="11.5" height="10" fill="#fff" stroke="#217346" stroke-width="1"/><path d="M8 12.3h11.5M8 15.6h11.5M12 9v10M15.8 9v10" stroke="#217346" stroke-width=".9"/>`),
  tblCellSel: S(`<rect x="3" y="3" width="18" height="18" fill="#fff" stroke="${D}" stroke-width="1.2"/><rect x="9" y="9" width="12" height="6" fill="#bfdbfe" stroke="${B}" stroke-width="1.4"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18" stroke="${D}" stroke-width=".8"/>`),
  tblWidth: S(`<path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3" ${st(B, 1.7)}/>`),
};
