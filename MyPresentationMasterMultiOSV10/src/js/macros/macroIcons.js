// Colour icons of the macros package (24 × 24, same style as editor/uiIcons.js).
const S = (body) => `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const B = '#3b82f6', G = '#22c55e', R = '#ef4444', Y = '#f59e0b', P = '#a855f7', C = '#06b6d4', O = '#f97316', D = '#64748b';
const st = (c, w = 1.8) => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const win = (fill = '#f8fafc') => `<rect x="2.5" y="3.5" width="19" height="17" rx="2" fill="${fill}" stroke="${D}" stroke-width="1.2"/><rect x="2.5" y="3.5" width="19" height="3.5" rx="2" fill="${B}"/>`;
const code = (c = P) => `<path d="M8 10.5 5.5 13 8 15.5M16 10.5l2.5 2.5-2.5 2.5" ${st(c, 1.7)}/><path d="M13 9.5l-2 7" ${st(D, 1.5)}/>`;
const shield = (fill) => `<path d="M12 2.5 4 5.5v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10v-6z" fill="${fill}"/>`;
const page = (fill = '#fff') => `<path d="M6 2.5h8l4.5 4.5v14.5H6z" fill="${fill}" stroke="${D}" stroke-width="1.2"/><path d="M14 2.5V7h4.5" fill="#cbd5e1" stroke="${D}" stroke-width="1.2"/>`;
const badge = (txt, color) => `<rect x="2" y="12.5" width="16" height="9" rx="1.8" fill="${color}"/><text x="10" y="19.6" font-size="6.2" font-weight="700" font-family="Segoe UI,Arial,sans-serif" text-anchor="middle" fill="#fff">${txt}</text>`;

export const MAC_ICONS = {
  developerTab: S(`<rect x="2.5" y="4" width="19" height="15" rx="2" fill="#ede9fe" stroke="${P}" stroke-width="1.3"/>${code(P)}<circle cx="18.5" cy="6.5" r="3" fill="${Y}"/><path d="M18.5 5v3M17 6.5h3" ${st('#fff', 1.2)}/>`),
  macros: S(`${win()}<path d="M6 10h7M6 13.5h5M6 17h6" ${st(D, 1.4)}/><circle cx="17" cy="15" r="4" fill="${G}"/><path d="M15.8 13v4l3.2-2z" fill="#fff"/>`),
  macroEditor: S(`${win()}${code(P)}`),
  macroRecord: S(`<circle cx="12" cy="12" r="9" fill="#fee2e2" stroke="${R}" stroke-width="1.4"/><circle cx="12" cy="12" r="5" fill="${R}"/>`),
  macroStop: S(`<rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="#fee2e2" stroke="${R}" stroke-width="1.4"/><rect x="8" y="8" width="8" height="8" rx="1" fill="${R}"/>`),
  macroShield: S(`${shield(B)}<path d="M12 6.5v6.5" ${st('#fff', 2)}/><circle cx="12" cy="16.3" r="1.2" fill="#fff"/>`),
  macroEnable: S(`${shield(G)}<path d="m8 12 3 3 5-6" ${st('#fff', 2)}/>`),
  macroRun: S(`<circle cx="12" cy="12" r="9.5" fill="${G}"/><path d="M9.5 7.5v9l7-4.5z" fill="#fff"/>`),
  macroStepInto: S(`<path d="M12 3v11" ${st(B, 2)}/><path d="m8 10.5 4 4 4-4" ${st(B, 2)}/><circle cx="12" cy="19" r="2.5" fill="${O}"/>`),
  macroStepOver: S(`<path d="M5 14a7 7 0 0 1 14 0" ${st(B, 2)}/><path d="m19 9.5 0 4.5-4.5 0" ${st(B, 2)}/><circle cx="12" cy="19" r="2.5" fill="${O}"/>`),
  macroStepOut: S(`<path d="M12 15V4" ${st(B, 2)}/><path d="m8 7.5 4-4 4 4" ${st(B, 2)}/><circle cx="12" cy="19" r="2.5" fill="${O}"/>`),
  macroBreakpoint: S(`<rect x="3" y="4" width="18" height="16" rx="2" fill="#f8fafc" stroke="${D}" stroke-width="1.2"/><circle cx="8" cy="12" r="3.2" fill="${R}"/><path d="M13 9h5M13 12h5M13 15h3" ${st(D, 1.4)}/>`),
  macroClearBp: S(`<circle cx="9" cy="12" r="5" fill="${R}"/><path d="m14.5 6.5 6 6m0-6-6 6" ${st(D, 1.8)}/>`),
  macroCompile: S(`${page('#ecfdf5')}<path d="m9 14.5 2.5 2.5 4.5-5" ${st(G, 2)}/>`),
  macroModuleBasic: S(`${page()}${badge('BAS', B)}`),
  macroModuleJs: S(`${page()}${badge('JS', Y)}`),
  macroClass: S(`${page()}${badge('CLS', P)}`),
  macroRename: S(`<rect x="2.5" y="7" width="15" height="10" rx="2" fill="#e0f2fe" stroke="${C}" stroke-width="1.3"/><path d="M6 12h6" ${st(C, 1.6)}/><path d="M19 4v16M17 4h4M17 20h4" ${st(O, 1.6)}/>`),
  macroImmediate: S(`<rect x="2.5" y="4" width="19" height="16" rx="2" fill="#1f2937"/><path d="m6 9 3 3-3 3" ${st(G, 1.8)}/><path d="M11 15h6" ${st('#e5e7eb', 1.6)}/>`),
  macroLocals: S(`<rect x="3" y="4" width="18" height="16" rx="2" fill="#fff" stroke="${D}" stroke-width="1.2"/><path d="M3 9h18M10 4v16" ${st(D, 1.1)}/><rect x="4.5" y="11" width="4" height="2" fill="${P}"/><rect x="11.5" y="11" width="7" height="2" fill="${B}"/><rect x="4.5" y="15" width="4" height="2" fill="${P}"/><rect x="11.5" y="15" width="5" height="2" fill="${B}"/>`),
  macroProject: S(`<path d="M2.5 6.5a1.5 1.5 0 0 1 1.5-1.5h5l2 2h8a1.5 1.5 0 0 1 1.5 1.5v1H2.5z" fill="#eab308"/><path d="M2.5 9.5h19l-2 10H4.5z" fill="#facc15"/>${code(P).replace(/M8 10\.5/, 'M8 12.5').replace(/M16 10\.5/, 'M16 12.5')}`),
  macroCreate: S(`${page()}${code(P)}<circle cx="18" cy="18" r="4.3" fill="${G}"/><path d="M18 15.8v4.4M15.8 18h4.4" ${st('#fff', 1.6)}/>`),
  fmtPptm: S(`${page()}${badge('PPTM', O)}`),
  fmtPpsm: S(`${page()}${badge('PPSM', R)}`),
  fmtPotm: S(`${page()}${badge('POTM', P)}`),
};
