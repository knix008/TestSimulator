// The icons of the writing tools (wordplus.js): Hanja, ruby and enclosed letters, quick parts, cover pages,
// form fields, the thesaurus, decorative text, the table pen, ink, manuscript paper. The same 24×24 stroke
// style as icons.js (which merges them); every command has one of its own.
const page = '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/>';
const field = '<rect x="2.5" y="7" width="19" height="10" rx="2"/>';
const card = '<rect x="3" y="5" width="13" height="10" rx="1.5"/><path d="M6 8.5h7M6 11.5h4.5"/>';
const grid = '<rect x="3" y="8" width="13" height="13" rx="1"/><path d="M3 14.5h13M9.5 8v13"/>';

export const PLUS_ICONS = {
  add: '<path d="M12 5v14M5 12h14"/>',
  textStyle: '<path d="M4 6V4h11v2M9.5 4v13M7 17h5"/><path d="M14 13h6M17 13v7M15.5 20h3"/>',

  // ── Hanja, ruby, enclosed letters, the thesaurus
  hanja: '<path d="M4 5h16M12 3v2M6 5v14M18 5v14M6 9.5h12M6 14h12M6 19h12M12 9.5V19"/>',
  hanjaBack: '<path d="M3.5 4h6v6M13 3v8M13 7h2.5"/><path d="M20.5 13v2.5a3 3 0 0 1-3 3H5M8 15.5l-3 3 3 3"/>',
  rubyText: '<path d="M5 21l5-11 5 11M6.8 17h6.4"/><path d="M4 4.5h3M9 4.5h3M14 4.5h3M18.5 13v8"/>',
  encloseChars: '<circle cx="12" cy="12" r="9"/><path d="M8.5 16.5L12 7.5l3.5 9M9.8 13.5h4.4"/>',
  overlap: '<rect x="3" y="3" width="12" height="12" rx="1.5"/><rect x="9" y="9" width="12" height="12" rx="1.5"/><path d="M9 12h6M12 9v6"/>',
  thesaurus: '<path d="M4 4.5A2 2 0 0 1 6 3h13v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 1h13v-3"/><path d="M8.5 8.5c2-2 4 2 6 0M8.5 12.5c2-2 4 2 6 0"/>',

  // ── quick parts and cover pages
  quickParts: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><path d="M14 15.5h6M14 18.5h4"/>',
  quickPartNew: `${card}<path d="M19 14v7M15.5 17.5h7"/>`,
  quickPartExpand: '<path d="M3 8h5M3 12h3"/><path d="M8.5 12h4M10.5 10l2 2-2 2"/><rect x="14.5" y="5" width="7" height="14" rx="1.5"/><path d="M16.5 9h3M16.5 12h3M16.5 15h2"/>',
  quickPartsExport: `${card}<path d="M19 21v-8M16 16l3-3 3 3"/>`,
  quickPartsImport: `${card}<path d="M19 13v8M16 18l3 3 3-3"/>`,
  coverPage: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 9h14" /><path d="M8 13h8M8 16h5M8 6h3"/>',
  coverRemove: '<path d="M19 13V4a1 1 0 0 0-1-1H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h7"/><path d="M5 9h14M16 16l5 5M21 16l-5 5"/>',

  // ── form fields
  controlText: `${field}<path d="M6 10v4M9 12h6"/>`,
  controlRich: `${field}<path d="M6 14.5l2-5 2 5M6.7 13h2.6M13 10.5h5M13 13.5h3"/>`,
  controlCheck: '<rect x="3.5" y="6" width="12" height="12" rx="2"/><path d="M6.5 12l2.5 2.5 4-5M18 9h3.5M18 15h3.5"/>',
  controlDrop: `${field}<path d="M15 7v10M16.8 11l1.5 2 1.5-2M6 12h5"/>`,
  controlCombo: `${field}<path d="M15 7v10M16.8 11l1.5 2 1.5-2M6 10v4M8.5 12h3"/>`,
  controlDate: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><rect x="12.5" y="13" width="4" height="4"/>',
  controlProps: '<rect x="2.5" y="4" width="15" height="8" rx="2"/><path d="M6 8h5"/><circle cx="17" cy="17" r="2.2"/><path d="M17 13v1.8M17 19.2V21M13 17h1.8M19.2 17H21"/>',
  controlRemove: '<rect x="2.5" y="6" width="19" height="8" rx="2" stroke-dasharray="3 2"/><path d="M9 17l6 5M15 17l-6 5"/>',
  controlNext: '<rect x="2.5" y="4" width="13" height="7" rx="1.5"/><path d="M4 17h14M14 13l4 4-4 4M21 13v8"/>',
  controlPrev: '<rect x="8.5" y="4" width="13" height="7" rx="1.5"/><path d="M20 17H6M10 13l-4 4 4 4M3 13v8"/>',
  fillMode: '<rect x="4" y="3" width="13" height="18" rx="1.5"/><path d="M7 7h7M7 11h3"/><path d="M11 17.5l1-3 7-7 2 2-7 7z"/>',

  // ── decorative text and text effects
  wordArt: '<path d="M3 17C8 8 16 8 21 17"/><path d="M8.5 14.5L12 4l3.5 10.5M9.8 10.5h4.4"/><path d="M4 21c5-5 11-5 16 0"/>',
  textEffects: '<path d="M6 18L11 5h2l5 13M8 13.5h8"/><path d="M20 4v3M18.5 5.5h3M3.5 8v2.4M2.3 9.2h2.4M21 19.5l1 1"/>',
  artOutline: '<path d="M4 20L10 4h4l6 16h-4l-1.4-4H9.4L8 20z"/><path d="M10.5 12.5h3L12 8z"/>',
  artShadow: '<rect x="3.5" y="3.5" width="12" height="12" rx="1.5"/><path d="M18.5 8.5v10h-10" stroke-width="2.6"/>',
  artGlow: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>',
  artReflection: '<path d="M7 10l5-7 5 7z"/><path d="M3 12.5h18"/><path d="M7 15l5 6 5-6z" stroke-dasharray="2 1.6"/>',
  artWarp: '<path d="M3 8c4-5 7 3 10 0s5-3 8-1v10c-4 4-7-3-10 0s-5 3-8 1z"/><path d="M9.5 8.6v9.6M15 6.4v10"/>',

  // ── the table pen, ink
  tablePen: `${grid}<path d="M13 11l1-3 5-5 2 2-5 5z"/>`,
  tableEraser: `${grid}<path d="M14 8.5L19 3l3 3-5 5.5h-2z"/>`,
  inkMode: '<path d="M3 17c3-6 5-6 5-2s3 3 5-1"/><path d="M13 14l1-4 6-6 3 3-6 6zM4 21h14"/>',
  inkText: '<path d="M2.5 8c2-4 3.5-4 3.5-1.5s2 2 3.5-.5"/><path d="M5 12v5h4M7 15l2 2-2 2"/><path d="M12 9.5V7.5h9.5v2M16.75 7.5V20M14.5 20h4.5"/>',
  inkPen: '<path d="M5 19l1.5-5L16 4.5l3.5 3.5L10 17.5z"/><path d="M5 19l3-3M14 6.5l3.5 3.5"/>',
  inkHighlighter: '<path d="M8 14l8-10 4 3.2L12 17z"/><path d="M8 14l-2 4 1.5 1 4.5-2M4 21.5h15"/>',
  inkEraser: '<path d="M4 15L14 5l6 6-8 8H8z"/><path d="M9 10l6 6M11 21h9"/>',

  // ── the page
  manuscript: '<rect x="3" y="3" width="18" height="18"/><path d="M3 7.5h18M3 9.5h18M3 14.5h18M3 16.5h18M7.5 3v4.5M12 3v4.5M16.5 3v4.5M7.5 9.5v5M12 9.5v5M16.5 9.5v5M7.5 16.5V21M12 16.5V21M16.5 16.5V21"/>',
  verticalText: `${page}<path d="M15 11v7M12 11v7M9 11v4"/>`,
};
