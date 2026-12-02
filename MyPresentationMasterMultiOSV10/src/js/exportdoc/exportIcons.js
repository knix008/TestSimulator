// Package exportdoc — colour icons of File › Export… (24 × 24, the uiIcons.js style).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', P = '#a855f7', C = '#06b6d4', O = '#f97316', N = '#94a3b8', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const page = (fill, stroke) => `<path d="M4 2.5h9.5L18 7v14.5H4z" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/><path d="M13.5 2.5V7H18" fill="#fff" fill-opacity=".6" stroke="${stroke}" stroke-width="1.2"/>`;
const outArrow = (c = G) => `<circle cx="18" cy="17.5" r="5" fill="${c}"/><path d="M15.6 17.5h4.6M18.4 15.4l2 2.1-2 2.1" ${st('#fff', 1.6)}/>`;

/** A page with a coloured label (picture formats, counts). */
const badge = (txt, c) => S(`<path d="M5 2.5h9.5L19 7v14.5H5z" fill="#fff" stroke="${D}" stroke-width="1.1"/><rect x="2" y="11" width="${txt.length > 3 ? 20 : 17}" height="8" rx="1.6" fill="${c}"/><text x="${txt.length > 3 ? 12 : 10.5}" y="17.1" font-size="${txt.length > 3 ? 5 : 5.6}" font-family="Segoe UI,Arial" font-weight="700" fill="#fff" text-anchor="middle">${txt}</text>`);
const sheet = (w, h, inner) => S(`<rect x="${12 - w / 2}" y="${12 - h / 2}" width="${w}" height="${h}" rx="1" fill="#fff" stroke="${D}" stroke-width="1.2"/>${inner}`);

export const EXPORTDOC_ICONS = {
  xdEmbed: S(`${page('#fff', D)}<rect x="6" y="9" width="10" height="8" rx="1" fill="#e0f2fe" stroke="${C}" stroke-width="1"/><circle cx="8.8" cy="11.5" r="1.2" fill="${Y}"/><path d="M6.5 16.5l3-3 2 2 1.5-1.5 2.5 2.5z" fill="${G}"/>`),
  xdRangeAll: S(`<rect x="2" y="3" width="9" height="7" rx="1" fill="${B}"/><rect x="13" y="3" width="9" height="7" rx="1" fill="${B}"/><rect x="2" y="13" width="9" height="7" rx="1" fill="${B}"/><rect x="13" y="13" width="9" height="7" rx="1" fill="${B}"/><path d="M4 6.5h5M15 6.5h5M4 16.5h5M15 16.5h5" ${st('#fff', 1.2)}/>`),
  xdRangeCustom: S(`<rect x="2" y="3" width="9" height="7" rx="1" fill="${B}"/><rect x="13" y="3" width="9" height="7" rx="1" fill="#fff" stroke="${N}" stroke-width="1.1"/><rect x="2" y="13" width="9" height="7" rx="1" fill="#fff" stroke="${N}" stroke-width="1.1"/><rect x="13" y="13" width="9" height="7" rx="1" fill="${B}"/><path d="M15 21.5l1-3.5 4.5-4.5 2.4 2.4-4.5 4.5z" fill="${O}"/>`),
  xdPortrait: sheet(12, 18, `<path d="M8.5 7h7M8.5 10h7M8.5 13h5" ${st(B, 1.2)}/>`),
  xdLandscape: sheet(19, 12, `<path d="M5.5 9h13M5.5 12h13M5.5 15h9" ${st(B, 1.2)}/>`),
  xdMarginNormal: sheet(14, 19, `<rect x="8" y="5.5" width="8" height="13" fill="#dbeafe" stroke="${B}" stroke-width=".9" stroke-dasharray="1.4 1"/>`),
  xdMarginNarrow: sheet(14, 19, `<rect x="6.5" y="4" width="11" height="16" fill="#dcfce7" stroke="${G}" stroke-width=".9" stroke-dasharray="1.4 1"/>`),
  xdMarginWide: sheet(14, 19, `<rect x="9.5" y="7" width="5" height="10" fill="#ffedd5" stroke="${O}" stroke-width=".9" stroke-dasharray="1.4 1"/>`),
  xdRefEnd: S(`${page('#fff', D)}<path d="M6.5 6.5h8M6.5 9h8M6.5 11.5h6" ${st(N, 1.2)}/><rect x="6.5" y="15" width="9" height="4" rx=".8" fill="${P}"/><path d="M8 17h6" ${st('#fff', 1)}/>`),
  xdInline: S(`${page('#fff', D)}<path d="M6.5 6.5h8M6.5 16.5h8" ${st(N, 1.2)}/><rect x="6.5" y="9" width="9" height="5" rx=".8" fill="${P}"/><path d="M8 11.5h6" ${st('#fff', 1)}/>`),
  xdFmtPng: badge('PNG', C), xdFmtJpeg: badge('JPG', O), xdFmtSvg: badge('SVG', G), xdFmtGif: badge('GIF', P),
  xdFmtTiff: badge('TIFF', B), xdFmtBmp: badge('BMP', D), xdFmtEmf: badge('EMF', R),
  xdBmNone: S(`<path d="M7 3h10v18l-5-4-5 4z" fill="#fff" stroke="${N}" stroke-width="1.3"/><path d="M5 5l14 14" ${st(R, 1.6)}/>`),
  xdBmSlides: S(`<rect x="2" y="4" width="13" height="9" rx="1" fill="#dbeafe" stroke="${B}" stroke-width="1.1"/><path d="M14 9h8v13l-4-3-4 3z" fill="${R}"/>`),
  xdBmSections: S(`<path d="M3 5h8M3 9h6M3 13h8M3 17h6" ${st(P, 1.6)}/><path d="M14 4h8v16l-4-3-4 3z" fill="${R}"/>`),
  xdQStd: S(`<rect x="2.5" y="4" width="19" height="16" rx="2" fill="#e0f2fe" stroke="${C}" stroke-width="1.2"/><path d="M4 17l5-6 4 4 3-3 4 5z" fill="${G}"/><circle cx="16.5" cy="8.5" r="2" fill="${Y}"/>`),
  xdQMin: S(`<rect x="2.5" y="4" width="19" height="16" rx="2" fill="#f1f5f9" stroke="${N}" stroke-width="1.2"/><path d="M5 15h3v3H5zM8 12h3v3H8zM11 15h3v3h-3zM14 12h3v3h-3z" fill="${N}"/><path d="M16 4l4 0" ${st(D, 1)}/>`),
  xdPer1: badge('1', B), xdPer2: badge('2', B), xdPer3: badge('3', B), xdPer4: badge('4', B), xdPer6: badge('6', B), xdPer9: badge('9', B),
  xdExport: S(`${page('#e0f2fe', B)}<path d="M7 10h7M7 13h5" ${st(B, 1.4)}/>${outArrow()}`),
  xdHtmlDoc: S(`${page('#f3e8ff', P)}<path d="M8 11l-2 2 2 2M13 11l2 2-2 2M11.3 10.4l-1.4 5.2" ${st(P, 1.3)}/>${outArrow(C)}`),
  xdWordDoc: S(`${page('#e0ecff', B)}<rect x="1.5" y="9" width="10" height="9" rx="1.5" fill="#2b579a"/><path d="M3.3 11.2l1.3 4.6 1.4-3.6 1.4 3.6 1.3-4.6" ${st('#fff', 1.2)}/>${outArrow()}`),
  xdPdfDoc: S(`${page('#fee2e2', R)}<rect x="1.5" y="9" width="11" height="7.5" rx="1.5" fill="${R}"/><text x="7" y="15" font-size="5.2" font-family="Segoe UI,Arial" font-weight="700" fill="#fff" text-anchor="middle">PDF</text>${outArrow()}`),
  xdMarkdown: S(`<rect x="1.5" y="5" width="21" height="13.5" rx="2" fill="#f1f5f9" stroke="${D}" stroke-width="1.2"/><path d="M4.5 15.5v-7l2.7 3.2 2.7-3.2v7" ${st(D, 1.6)}/><path d="M16 8.5v6.5M13.4 12.5l2.6 2.6 2.6-2.6" ${st(G, 1.8)}/>`),
  xdImages: S(`<rect x="5" y="3" width="16" height="12" rx="1.5" fill="#e0f2fe" stroke="${C}" stroke-width="1.1"/><rect x="2.5" y="6.5" width="16" height="12" rx="1.5" fill="#fff" stroke="${C}" stroke-width="1.3"/><circle cx="7" cy="10.5" r="1.6" fill="${Y}"/><path d="M3.5 17.5l4.5-4.5 3 3 2.5-2.5 4 4z" fill="${G}"/>${outArrow(B)}`),
  xdDocument: S(`${page('#fff', D)}<path d="M6.5 7h5M6.5 10h9M6.5 12.5h9M6.5 15h7" ${st(B, 1.3)}/><rect x="6.5" y="17" width="5" height="2.5" fill="${Y}"/>`),
  xdPlayer: S(`<rect x="2" y="4" width="20" height="13" rx="2" fill="#1e293b"/><path d="M10 7.5v6l5-3z" fill="${G}"/><path d="M5 20h14" ${st(D, 1.6)}/><circle cx="8" cy="20" r="1.4" fill="${B}"/>`),
  xdSlides: S(`<rect x="2.5" y="4" width="19" height="13" rx="1.5" fill="#dbeafe" stroke="${B}" stroke-width="1.3"/><rect x="5" y="6.5" width="10" height="2.4" fill="${B}"/><rect x="5" y="10.5" width="7" height="1.6" fill="#93c5fd"/><path d="M8 20.5h8" ${st(D, 1.6)}/>`),
  xdNotesPages: S(`${page('#fff', D)}<rect x="6.5" y="5" width="9" height="5.5" fill="${B}"/><path d="M6.5 13h9M6.5 15.5h9M6.5 18h6" ${st(O, 1.2)}/>`),
  xdHandouts: S(`${page('#fff', D)}<rect x="6" y="5" width="4.5" height="3.2" fill="${B}"/><rect x="6" y="10" width="4.5" height="3.2" fill="${B}"/><rect x="6" y="15" width="4.5" height="3.2" fill="${B}"/><path d="M12 6.5h4M12 11.5h4M12 16.5h4" ${st(G, 1.1)}/>`),
  xdOutline: S(`${page('#fff', D)}<path d="M6.5 7h7" ${st(B, 1.8)}/><path d="M8.5 10h7M8.5 12.5h5" ${st(N, 1.2)}/><path d="M6.5 15.5h7" ${st(B, 1.8)}/><path d="M8.5 18.5h6" ${st(N, 1.2)}/>`),
  xdThisSlide: S(`<rect x="2" y="3.5" width="16" height="11" rx="1.5" fill="#dbeafe" stroke="${B}" stroke-width="1.3"/><rect x="4.5" y="6" width="8" height="2.2" fill="${B}"/><rect x="4.5" y="9.7" width="6" height="1.5" fill="#93c5fd"/>${outArrow()}`),
  xdSelSlides: S(`<rect x="5" y="2" width="14" height="9" rx="1.3" fill="#ede9fe" stroke="${P}" stroke-width="1.1"/><rect x="2" y="5.5" width="14" height="9.5" rx="1.3" fill="#dbeafe" stroke="${B}" stroke-width="1.3"/><path d="M4.5 8.5l1.6 1.6 3-3" ${st(G, 1.6)}/>${outArrow(O)}`),
  xdCheckAll: S(`<rect x="2.5" y="2.5" width="8" height="8" rx="1.5" fill="${G}"/><rect x="13.5" y="2.5" width="8" height="8" rx="1.5" fill="${G}"/><rect x="2.5" y="13.5" width="8" height="8" rx="1.5" fill="${G}"/><rect x="13.5" y="13.5" width="8" height="8" rx="1.5" fill="${G}"/><path d="M4.5 6.5l1.5 1.5 2.7-3M15.5 6.5l1.5 1.5 2.7-3M4.5 17.5l1.5 1.5 2.7-3M15.5 17.5l1.5 1.5 2.7-3" ${st('#fff', 1.4)}/>`),
  xdCheckNone: S(`<rect x="2.5" y="2.5" width="8" height="8" rx="1.5" fill="#fff" stroke="${N}" stroke-width="1.3"/><rect x="13.5" y="2.5" width="8" height="8" rx="1.5" fill="#fff" stroke="${N}" stroke-width="1.3"/><rect x="2.5" y="13.5" width="8" height="8" rx="1.5" fill="#fff" stroke="${N}" stroke-width="1.3"/><rect x="13.5" y="13.5" width="8" height="8" rx="1.5" fill="#fff" stroke="${N}" stroke-width="1.3"/><path d="M15 15l5 5M20 15l-5 5" ${st(R, 1.4)}/>`),
};
