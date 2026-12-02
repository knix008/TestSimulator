// Colour icons of the fill / line package (24 × 24, same style as uiIcons.js).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', P = '#a855f7', C = '#06b6d4', K = '#ec4899', O = '#f97316', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const checker = '<rect x="3" y="3" width="18" height="18" rx="2" fill="#fff" stroke="#94a3b8"/><path d="M3 3h6v6H3zM9 9h6v6H9zM15 15h6v6h-6zM15 3h6v6h-6zM3 15h6v6H3z" fill="#cbd5e1"/>';

export const FL_ICONS = {
  flTransparency: S(`${checker}<rect x="3" y="3" width="18" height="18" rx="2" fill="${B}" fill-opacity=".55"/>`),
  flNoColor: S(`<rect x="3" y="3" width="18" height="18" rx="2" fill="#fff" stroke="${D}" stroke-width="1.4"/><path d="M5 19 19 5" ${st(R, 2)}/>`),
  flMoreColors: S(`<circle cx="12" cy="12" r="9.5" fill="#fef3c7" stroke="${O}" stroke-width="1.2"/><circle cx="8" cy="9" r="2.2" fill="${R}"/><circle cx="12.5" cy="6.8" r="2.2" fill="${Y}"/><circle cx="16.5" cy="10" r="2.2" fill="${G}"/><circle cx="15" cy="15" r="2.2" fill="${B}"/><circle cx="9" cy="15" r="2.2" fill="${P}"/>`),
  flWheel: S(`<path d="M12 12 12 2.5A9.5 9.5 0 0 1 20.2 7.2z" fill="${R}"/><path d="M12 12 20.2 7.2A9.5 9.5 0 0 1 20.2 16.8z" fill="${Y}"/><path d="M12 12 20.2 16.8A9.5 9.5 0 0 1 12 21.5z" fill="${G}"/><path d="M12 12 12 21.5A9.5 9.5 0 0 1 3.8 16.8z" fill="${C}"/><path d="M12 12 3.8 16.8A9.5 9.5 0 0 1 3.8 7.2z" fill="${B}"/><path d="M12 12 3.8 7.2A9.5 9.5 0 0 1 12 2.5z" fill="${P}"/><circle cx="12" cy="12" r="3" fill="#fff"/>`),
  flHoney: S(`<path d="M12 3l3.5 2v4L12 11 8.5 9V5z" fill="${R}"/><path d="M16 10l3.5 2v4L16 18l-3.5-2v-4z" fill="${G}"/><path d="M8 10l3.5 2v4L8 18l-3.5-2v-4z" fill="${B}"/>`),
  flSliders: S(`<rect x="3" y="3" width="13" height="13" fill="${B}"/><path d="M3 3h13v13H3z" fill="${R}" fill-opacity=".45"/><rect x="18" y="3" width="3" height="13" fill="#e2e8f0" stroke="${D}" stroke-width=".8"/><path d="M3 20h18" ${st(D, 2)}/><circle cx="14" cy="20" r="2" fill="${O}"/>`),
  flCrayon: S(`<path d="M5 19l2-9h4l2 9z" fill="${R}"/><path d="M7 10l2-6 2 6z" fill="#fca5a5"/><path d="M12 19l2-9h4l2 9z" fill="${B}"/><path d="M14 10l2-6 2 6z" fill="#93c5fd"/>`),
  flPalette: S(`<path d="M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8z" fill="#fde68a" stroke="${O}" stroke-width="1.2"/><circle cx="7.5" cy="11" r="1.6" fill="${R}"/><circle cx="10" cy="7" r="1.6" fill="${G}"/><circle cx="15" cy="7" r="1.6" fill="${B}"/><circle cx="17.5" cy="11" r="1.6" fill="${P}"/>`),
  // fill types
  flFillNone: S(`<rect x="3" y="5" width="18" height="14" rx="2" fill="#fff" stroke="${D}" stroke-width="1.4"/><path d="M4 18 20 6" ${st(R, 1.8)}/>`),
  flFillSolid: S(`<rect x="3" y="5" width="18" height="14" rx="2" fill="${B}"/>`),
  flFillGradient: S(`<defs><linearGradient id="flg1" x1="0" x2="1"><stop offset="0" stop-color="#dbeafe"/><stop offset="1" stop-color="${P}"/></linearGradient></defs><rect x="3" y="5" width="18" height="14" rx="2" fill="url(#flg1)" stroke="${P}" stroke-width=".8"/>`),
  flFillPicture: S(`<rect x="3" y="5" width="18" height="14" rx="2" fill="#e0f2fe" stroke="${C}" stroke-width="1.2"/><circle cx="8" cy="9.5" r="1.8" fill="${Y}"/><path d="M4 18l5-5 3.5 3.5L15 14l5 4z" fill="${G}"/>`),
  flFillTexture: S(`<rect x="3" y="5" width="18" height="14" rx="2" fill="#d6b48a" stroke="#92400e" stroke-width="1"/><path d="M3 9c4 1 8-1 18 0M3 13c5 1 9-1 18 0M3 17c4 .5 9-1 18 0" ${st('#92400e', 1)}/>`),
  flFillPattern: S(`<rect x="3" y="5" width="18" height="14" rx="2" fill="#fff" stroke="${D}" stroke-width="1"/><path d="M4 12l7-7M4 18l13-13M9 19l11-11M15 19l5-5" ${st(K, 1.6)}/>`),
  flFillSlideBg: S(`<rect x="2" y="3" width="20" height="16" rx="2" fill="#ccfbf1" stroke="${C}" stroke-width="1.2"/><rect x="7" y="7" width="10" height="8" rx="1" fill="#ccfbf1" stroke="${D}" stroke-width="1.2" stroke-dasharray="2 1.5"/>`),
  // gradient editing
  flAddStop: S(`<rect x="2" y="7" width="20" height="7" rx="1.5" fill="${B}" fill-opacity=".35" stroke="${B}"/><path d="M12 16l-2.5 3h5z" fill="${D}"/><circle cx="18" cy="18" r="4" fill="${G}"/><path d="M18 16v4M16 18h4" ${st('#fff', 1.5)}/>`),
  flRemoveStop: S(`<rect x="2" y="7" width="20" height="7" rx="1.5" fill="${B}" fill-opacity=".35" stroke="${B}"/><path d="M12 16l-2.5 3h5z" fill="${D}"/><circle cx="18" cy="18" r="4" fill="${R}"/><path d="M16 18h4" ${st('#fff', 1.5)}/>`),
  flPreset: S(`<rect x="2.5" y="2.5" width="8" height="8" rx="1.5" fill="${O}"/><rect x="13.5" y="2.5" width="8" height="8" rx="1.5" fill="${B}"/><rect x="2.5" y="13.5" width="8" height="8" rx="1.5" fill="${G}"/><rect x="13.5" y="13.5" width="8" height="8" rx="1.5" fill="${P}"/>`),
  flGradLinear: S(`<defs><linearGradient id="flgl"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${B}"/></linearGradient></defs><rect x="3" y="5" width="18" height="14" rx="1.5" fill="url(#flgl)" stroke="${B}"/>`),
  flGradRadial: S(`<defs><radialGradient id="flgr"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${P}"/></radialGradient></defs><rect x="3" y="5" width="18" height="14" rx="1.5" fill="url(#flgr)" stroke="${P}"/>`),
  flGradRect: S(`<rect x="3" y="5" width="18" height="14" rx="1.5" fill="${G}"/><rect x="6" y="7.5" width="12" height="9" fill="#86efac"/><rect x="9" y="10" width="6" height="4" fill="#dcfce7"/>`),
  flGradPath: S(`<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z" fill="${O}"/><path d="M12 7.5l1.3 2.8 3 .4-2.2 2 .6 3L12 14.2l-2.7 1.5.6-3-2.2-2 3-.4z" fill="#fed7aa"/>`),
  flDirection: S(`<rect x="3" y="3" width="18" height="18" rx="2" fill="#e0f2fe" stroke="${C}"/><path d="M6 18 17 7" ${st(B, 2)}/><path d="M11 7h6v6" ${st(B, 2)}/>`),
  flRotate: S(`<path d="M19 12a7 7 0 1 1-2-4.9" ${st(B, 2)}/><path d="M17.5 3v4.5H13" ${st(B, 2)}/>`),
  flTile: S(`<rect x="3" y="3" width="8" height="8" fill="${C}"/><rect x="13" y="3" width="8" height="8" fill="${B}"/><rect x="3" y="13" width="8" height="8" fill="${B}"/><rect x="13" y="13" width="8" height="8" fill="${C}"/>`),
  flMirror: S(`<path d="M12 3v18" ${st(D, 1.4)}/><path d="M10 6 4 18h6z" fill="${B}"/><path d="M14 6l6 12h-6z" fill="${B}" fill-opacity=".4"/>`),
  flAlign: S(`<rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="${D}"/><rect x="9" y="9" width="6" height="6" fill="${O}"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4" ${st(D, 1.4)}/>`),
  flOffset: S(`<rect x="3" y="3" width="12" height="12" rx="1" fill="none" stroke="${D}" stroke-dasharray="2 1.5"/><rect x="9" y="9" width="12" height="12" rx="1" fill="${B}" fill-opacity=".5" stroke="${B}"/>`),
  flScale: S(`<rect x="3" y="11" width="10" height="10" rx="1" fill="${B}" fill-opacity=".4" stroke="${B}"/><path d="M13 11 21 3M15 3h6v6" ${st(O, 1.8)}/>`),
  flHideBgGraphics: S(`<rect x="2.5" y="4" width="19" height="15" rx="2" fill="#f1f5f9" stroke="${D}"/><circle cx="8" cy="9" r="2.5" fill="${Y}"/><path d="M4 20 20 4" ${st(R, 2)}/>`),
  flResetBg: S(`<rect x="2.5" y="4" width="19" height="15" rx="2" fill="#f1f5f9" stroke="${D}"/><path d="M15 9a4 4 0 1 0 1 4" ${st(B, 1.8)}/><path d="M16 6v3.5h-3.5" ${st(B, 1.8)}/>`),
  // line options
  flLineNone: S(`<path d="M3 12h18" stroke="#cbd5e1" stroke-width="3"/><path d="M5 19 19 5" ${st(R, 2)}/>`),
  flLineSolid: S(`<path d="M3 12h18" stroke="${B}" stroke-width="3" stroke-linecap="round"/>`),
  flLineGradient: S(`<defs><linearGradient id="fllg" gradientUnits="userSpaceOnUse" x1="3" y1="12" x2="21" y2="12"><stop offset="0" stop-color="${R}"/><stop offset="1" stop-color="${B}"/></linearGradient></defs><path d="M3 12h18" stroke="url(#fllg)" stroke-width="4" stroke-linecap="round"/>`),
  flCompound: S(`<path d="M3 7h18" stroke="${D}" stroke-width="3"/><path d="M3 12h18" stroke="${D}" stroke-width="1.2"/><path d="M3 17h18M3 19.5h18" stroke="${D}" stroke-width="1"/>`),
  flDash: S(`<path d="M3 12h18" stroke="${B}" stroke-width="2.5" stroke-dasharray="4 2 1 2"/>`),
  flCap: S(`<path d="M5 8h10" stroke="${D}" stroke-width="5" stroke-linecap="butt"/><path d="M5 16h10" stroke="${B}" stroke-width="5" stroke-linecap="round"/>`),
  flJoin: S(`<path d="M5 19V6h13" fill="none" stroke="${B}" stroke-width="4" stroke-linejoin="round"/>`),
  flArrowBegin: S(`<path d="M8 12h13" ${st(D, 2)}/><path d="M3 12l6-4v8z" fill="${B}"/>`),
  flArrowEnd: S(`<path d="M3 12h13" ${st(D, 2)}/><path d="M21 12l-6-4v8z" fill="${B}"/>`),
  flArrowSize: S(`<path d="M3 17h10" ${st(D, 1.6)}/><path d="M16 17l-4-3v6z" fill="${B}"/><path d="M3 7h8" ${st(D, 1.6)}/><path d="M21 7l-8-5v10z" fill="${O}"/>`),
  flSketch: S(`<path d="M4 6c3-.5 6 .4 9-.2s5 .3 7 .1M4 6c-.4 4 .3 8-.1 12M20 6c.3 4-.4 8 .1 12M4 18c5 .4 11-.3 16 .1" ${st(K, 1.6)}/>`),
  flAlignIn: S(`<rect x="4" y="4" width="16" height="16" fill="none" stroke="#cbd5e1" stroke-width="1"/><rect x="5.5" y="5.5" width="13" height="13" fill="none" stroke="${B}" stroke-width="3"/>`),
  // shapes
  flShapeLibrary: S(`<circle cx="7" cy="7" r="4" fill="${O}"/><path d="M17 3l4 7h-8z" fill="${G}"/><rect x="3" y="13" width="8" height="8" rx="1.5" fill="${B}"/><path d="M17 13.5l1.3 2.7 3 .4-2.2 2 .5 3L17 20.1l-2.6 1.5.5-3-2.2-2 3-.4z" fill="${Y}"/>`),
  flMyShapes: S(`<rect x="3" y="4" width="18" height="16" rx="2" fill="#ede9fe" stroke="${P}" stroke-width="1.2"/><path d="M12 7.5l1.4 2.9 3.1.4-2.3 2.2.6 3.1L12 14.6l-2.8 1.5.6-3.1-2.3-2.2 3.1-.4z" fill="${P}"/>`),
  flSaveShape: S(`<path d="M12 3l2.4 5 5.5.7-4 3.8 1 5.4L12 15.3 7.1 17.9l1-5.4-4-3.8 5.5-.7z" fill="${Y}" stroke="#b45309" stroke-width=".8"/><circle cx="18" cy="18" r="4.5" fill="${G}"/><path d="M18 15.8v4.4M15.8 18h4.4" ${st('#fff', 1.6)}/>`),
  flRemoveShape: S(`<path d="M12 3l2.4 5 5.5.7-4 3.8 1 5.4L12 15.3 7.1 17.9l1-5.4-4-3.8 5.5-.7z" fill="${Y}" stroke="#b45309" stroke-width=".8"/><circle cx="18" cy="18" r="4.5" fill="${R}"/><path d="M15.8 18h4.4" ${st('#fff', 1.6)}/>`),
  flSearch: S(`<circle cx="10.5" cy="10.5" r="6" fill="#e0f2fe" stroke="${B}" stroke-width="2"/><path d="M15 15l5.5 5.5" ${st(D, 2.4)}/>`),
  // graphics (SVG pictures)
  flConvertShape: S(`<rect x="2.5" y="4" width="9" height="9" rx="1.5" fill="#e0f2fe" stroke="${C}"/><path d="M5 11l2-3 2 3z" fill="${G}"/><path d="M12 12l4 0" ${st(D, 1.6)}/><path d="M15 10l2 2-2 2" ${st(D, 1.6)}/><path d="M18 13l2.5 4.5h-5z" fill="${O}"/><circle cx="18" cy="19.5" r="1" fill="${B}"/>`),
  flGraphicsFill: S(`<path d="M5 10l7-7 7 7-7 7z" fill="${G}" stroke="#15803d" stroke-width="1"/><rect x="3" y="19" width="18" height="3" rx="1" fill="${G}"/>`),
  flGraphicsOutline: S(`<path d="M5 10l7-7 7 7-7 7z" fill="none" stroke="${B}" stroke-width="2"/><rect x="3" y="19" width="18" height="3" rx="1" fill="${B}"/>`),
  flGraphicsStyles: S(`<path d="M4 9l4-4 4 4-4 4z" fill="${B}"/><path d="M12 9l4-4 4 4-4 4z" fill="none" stroke="${O}" stroke-width="1.6"/><path d="M8 17l4-4 4 4-4 4z" fill="${G}" stroke="#14532d" stroke-width="1.4"/>`),
  flGraphicsReset: S(`<path d="M5 10l7-7 7 7-7 7z" fill="#e2e8f0" stroke="${D}"/><path d="M15 15a4 4 0 1 0 1 4" ${st(B, 1.8)}/>`),
};
