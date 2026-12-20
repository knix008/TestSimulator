// More PDF icons (pdf…): the same 24×24 stroke style as icons-office.js.
const page = '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>';
const small = '<path d="M4 3h7l3 3v12H4z"/><path d="M11 3v3h3"/>';
const ribbon = '<path d="M4 3h9v18l-4.5-4L4 21z"/>';
const bubble = '<path d="M4 4h16v11h-9l-4 4v-4H4z"/>';
const frame = (d) => `<rect x="3" y="4" width="18" height="16" rx="1.5"/>${d}`;

export const PDF_ICONS = {
  // ── views
  pdfOnePage: '<rect x="7" y="4" width="10" height="16" rx="1"/><path d="M3 12h1.5M19.5 12H21"/>',
  pdfScrollPages: '<rect x="6" y="2.5" width="12" height="8" rx="1"/><rect x="6" y="13.5" width="12" height="8" rx="1"/>',
  pdfTwoPages: '<rect x="3" y="5" width="8" height="14" rx="1"/><rect x="13" y="5" width="8" height="14" rx="1"/>',
  pdfTwoScroll: '<path d="M3 3h7v7.5H3zM14 3h7v7.5h-7zM3 13.5h7V21H3zM14 13.5h7V21h-7z"/>',
  pdfCover: '<path d="M14 2.5h7v8h-7zM3 13.5h7v8H3zM14 13.5h7v8h-7z"/><path d="M16 6.5h3"/>',
  pdfReading: '<path d="M12 6c-2-1.6-5-2-8-1.7v13.4c3-.3 6 .1 8 1.8 2-1.7 5-2.1 8-1.8V4.3C17 4 14 4.4 12 6zM12 6v13.5"/><path d="M6.5 8.5h3M6.5 12h3M14.5 8.5h3M14.5 12h3"/>',
  pdfNarrow: '<path d="M8 4v16M16 4v16"/><path d="M2 12h4M4 10l2 2-2 2M22 12h-4M20 10l-2 2 2 2"/>',
  pdfSplitView: `${frame('<path d="M12 4v16"/><path d="M5.5 8h4M5.5 11h4M14.5 13h4M14.5 16h4"/>')}`,
  pdfPaperWhite: `${page}<circle cx="12" cy="14" r="2.5"/><path d="M12 9.5v1M12 17.5v1M7.8 14h.7M15.5 14h.7"/>`,
  pdfPaperSepia: `${page}<path d="M6 12h12M6 16.5h12" stroke-dasharray="2 1.5"/>`,
  pdfPaperDark: `${page}<path d="M14.8 15.5A3.6 3.6 0 0 1 10.5 11a3.6 3.6 0 1 0 4.3 4.5z"/>`,
  pdfBack: '<circle cx="12" cy="12" r="9"/><path d="M16 12H8M11 8.5L7.5 12l3.5 3.5"/>',
  pdfForth: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8M13 8.5l3.5 3.5-3.5 3.5"/>',

  // ── comment tools
  pdfCallout: '<rect x="9" y="3" width="12" height="8" rx="1"/><path d="M12 6h6M12 8.5h3.5"/><path d="M11 11l-7 9M4 15.5V20h4.3"/>',
  pdfCaret: '<path d="M3 5h18M3 9.5h6M15 9.5h6"/><path d="M8 20l4-8 4 8"/>',
  pdfReplaceText: '<path d="M3 7h11M3 4v6"/><path d="M3 17h7"/><path d="M13 20l4-7 4 7M17 3v5M15 5.5l2 2.5 2-2.5"/>',
  pdfPolygon: '<path d="M12 3l8.5 6.2-3.2 10H6.7l-3.2-10z"/>',
  pdfPolyLine: '<path d="M3 18l5-11 5 8 8-10"/><circle cx="8" cy="7" r="1.3"/><circle cx="13" cy="15" r="1.3"/>',
  pdfCloud: '<path d="M6 6a3 3 0 0 1 5-1.5A3 3 0 0 1 16 5a3 3 0 0 1 3.5 4 3 3 0 0 1 0 5.5A3 3 0 0 1 16 19a3 3 0 0 1-5 .5A3 3 0 0 1 6 18.5a3 3 0 0 1-2.5-4.5A3 3 0 0 1 3.5 9 3 3 0 0 1 6 6z"/>',
  pdfAttachNote: '<path d="M14.5 7l-6 6.5a2.5 2.5 0 0 0 3.7 3.4l6.3-6.8a4.2 4.2 0 0 0-6.2-5.7L5.5 11.5"/><path d="M3 20h4M5 18v4"/>',
  pdfMeasure: '<path d="M2.5 16.5l14-14 5 5-14 14z"/><path d="M6.5 12.5l2 2M9.5 9.5l3 3M12.5 6.5l2 2"/>',
  pdfMeasureArea: '<path d="M4 6l13-3 4 11-10 7-7-5z" stroke-dasharray="3 2"/><path d="M9 13l5-3M9 10.5V13h2.7M14 12.5V10h-2.7"/>',
  pdfMeasureScale: '<path d="M3 17h18v4H3zM7 17v2M11 17v2M15 17v2"/><path d="M6 12V5l-2 1.5M11 7v.1M11 10.5v.1M15 6.5A2 2 0 1 1 18.5 8L15 12h4"/>',
  pdfRedactText: '<path d="M3 5h18M3 19h12"/><rect x="3" y="9" width="11" height="6" fill="currentColor"/><path d="M17 9h3M18.5 9v6M17 15h3"/>',

  // ── comments
  pdfFlag: '<path d="M6 21V4h12l-3 4.5L18 13H6"/>',
  pdfStateNone: '<circle cx="12" cy="12" r="8" stroke-dasharray="3 2.5"/>',
  pdfSortNotes: '<path d="M4 6h9M4 11h7M4 16h5"/><path d="M17 5v14M14 16l3 3 3-3"/>',
  pdfNoteSummary: `${page}<path d="M9 10.5h6M9 14h6M9 17.5h3.5"/>`,
  pdfExportNotes: `${bubble}<path d="M9 9.5h7M13.5 7l2.5 2.5-2.5 2.5"/>`,
  pdfImportNotes: `${bubble}<path d="M16 9.5H9M11.5 7L9 9.5l2.5 2.5"/>`,
  pdfFlattenNotes: '<path d="M5 3h14v8h-7l-3 3v-3H5z"/><path d="M3 17h18M3 21h18"/>',
  pdfDeleteNotes: `${bubble}<path d="M9.5 7l5 5M14.5 7l-5 5"/>`,
  pdfOwnStamp: '<path d="M9 13c.5-2-1-3-1-5.5a4 4 0 0 1 8 0c0 2.5-1.5 3.5-1 5.5"/><path d="M5 13h14v4H5z"/><path d="M8 21h8M12 19v4"/>',
  pdfFill: '<path d="M5 11l7-7 7 7-7 7z"/><path d="M5 11h14"/><path d="M20 15.5c1 1.5 1.5 2.3 1.5 3a1.5 1.5 0 0 1-3 0c0-.7.5-1.5 1.5-3z"/>',
  pdfDash: '<path d="M3 7h18"/><path d="M3 12h18" stroke-dasharray="4 2.5"/><path d="M3 17h18" stroke-dasharray="1 2.5"/>',

  // ── redaction
  pdfApplyRedact: `${small}<rect x="6" y="9" width="6" height="3" fill="currentColor"/><path d="M14 17.5l2.5 2.5 5-5.5"/>`,
  pdfRedactSearch: '<rect x="3" y="4" width="10" height="4" fill="currentColor"/><path d="M3 12h5M3 16h4"/><circle cx="15" cy="14" r="4"/><path d="M18 17l3.5 3.5"/>',
  pdfRedactPage: '<path d="M6 3h8l4 4v14H6z" fill="currentColor"/>',

  // ── attached files, layers, opening, hidden data
  pdfAttach: '<path d="M16 6.5l-7 7.3a2.2 2.2 0 0 0 3.2 3l7.2-7.6a4 4 0 0 0-5.8-5.5L6 11.3a6 6 0 0 0 8.6 8.2l5-5"/>',
  pdfAttachSave: '<path d="M11 4.5L5.5 10a2 2 0 0 0 2.9 2.8L14 7.2a3.5 3.5 0 0 0-5-5"/><path d="M15 13v7M12 17.5l3 3 3-3M9 22h12"/>',
  pdfLayerAdd: '<path d="M11 4l8 4-8 4-8-4zM3 12l8 4 3-1.5"/><path d="M18 14v7M14.5 17.5h7"/>',
  pdfLayerFlat: '<path d="M12 3l8 3.5-8 3.5-8-3.5z"/><path d="M12 12v5M9.5 15l2.5 2.5 2.5-2.5"/><path d="M4 21h16"/>',
  pdfLayerOff: '<path d="M3 12s3.5-6 9-6c1.7 0 3.2.6 4.5 1.3M21 12s-3.5 6-9 6c-1.7 0-3.2-.6-4.5-1.3"/><path d="M4 20L20 4"/>',
  pdfOpening: `${small}<path d="M10 14h11M17.5 10.5L21 14l-3.5 3.5"/>`,
  pdfSanitize: '<path d="M13 3l-3 7"/><path d="M6 11l8 3.3-1 2.7-8.5-3.3z"/><path d="M4.5 14c-.5 3-1.5 5-2.5 6l8 1.5c1-1 2-3 2.5-5"/><path d="M18 5v4M16 7h4M19 14v3M17.5 15.5h3"/>',

  // ── accessibility
  pdfAccess: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="6.5" r="1.2"/><path d="M6.5 9.5c3.5 1 7.5 1 11 0M12 10.5v4M12 14.5l-2.5 5M12 14.5l2.5 5"/>',
  pdfAccessFix: '<circle cx="9" cy="4.5" r="1.5"/><path d="M3 8c4 1 8 1 12 0M9 9v5M9 14l-2.5 6M9 14l1.5 3"/><path d="M13 18.5l2.5 2.5 5.5-6"/>',

  // ── bookmarks
  pdfMarkAdd: `${ribbon}<path d="M18.5 6v7M15 9.5h7"/>`,
  pdfMarkEdit: `${ribbon}<path d="M15 14l5.5-6 1.5 1.5-5.5 6-2 .5z"/>`,
  pdfMarkDelete: `${ribbon}<path d="M16 7l5 5M21 7l-5 5"/>`,
  pdfMarkUp: `${ribbon}<path d="M18.5 14V6M15.5 9l3-3 3 3"/>`,
  pdfMarkDown: `${ribbon}<path d="M18.5 6v8M15.5 11l3 3 3-3"/>`,
  pdfMarkIn: `${ribbon}<path d="M15 10h7M19.5 7.5L22 10l-2.5 2.5"/>`,
  pdfMarkOut: `${ribbon}<path d="M22 10h-7M17.5 7.5L15 10l2.5 2.5"/>`,
  pdfMarkHere: `${ribbon}<circle cx="18.5" cy="10" r="3"/><path d="M18.5 5.5V7M18.5 13v1.5"/>`,
  pdfMarkAuto: `${ribbon}<path d="M18.5 5l1.3 3.2L23 9.5l-3.2 1.3-1.3 3.2-1.3-3.2L14 9.5l3.2-1.3z"/>`,

  // ── pages
  pdfResizePages: '<path d="M4 3h9v6M4 3v13h5"/><rect x="9" y="9" width="11" height="12" rx="1"/><path d="M12 18l5-6M14.5 12H17v2.5M12 15.5V18h2.5"/>',
  pdfReplacePages: '<path d="M3 3h8v10H3zM13 11h8v10h-8z"/><path d="M15 3h3a2 2 0 0 1 2 2v3M18 6.5L20 8.5l2-2M9 21H6a2 2 0 0 1-2-2v-3M2 17.5L4 15.5l2 2"/>',
  pdfReverse: '<path d="M5 4h6v7H5zM13 13h6v7h-6z"/><path d="M15 4v6M13 8l2 2 2-2M9 20v-6M7 16l2-2 2 2"/>',
  pdfNup: `${frame('<path d="M6 7h4.5v4H6zM13.5 7H18v4h-4.5zM6 13.5h4.5v3.5H6zM13.5 13.5H18v3.5h-4.5z"/>')}`,
  pdfBooklet: '<path d="M12 5L4 3v15l8 3 8-3V3z"/><path d="M12 5v16"/><path d="M6.5 9.5l3 .8M14.5 10.3l3-.8"/>',
  pdfPoster: '<path d="M3 3h18v18H3z"/><path d="M12 3v18M3 12h18" stroke-dasharray="2 2"/><path d="M7 16l4-8 3 5 2-2.5 2.5 5.5"/>',
  pdfPageLabels: `${page}<path d="M9.5 12v5M9.5 10v.1M12.5 12v5M12.5 10v.1M15.3 12v5M15.3 10v.1"/>`,
  pdfBackground: '<path d="M6 3h8l4 4v14H6z"/><path d="M6 10l6-6.5M6 15.5L17.5 6.5M7 20.5L18 11M13 21l5-4.5"/>',
  pdfRemoveMarks: `${small}<path d="M6.5 14l5-6"/><path d="M16 14l5 6M21 14l-5 6"/>`,
  pdfTrimWhite: '<rect x="8" y="8" width="8" height="8" fill="currentColor"/><path d="M3 3h18v18H3z" stroke-dasharray="3 2"/>',
  pdfPrintSetup: '<path d="M7 8V3h10v5M7 17H4V8h16v4"/><path d="M7 13h4v8H7z"/><circle cx="17" cy="18" r="2.5"/><path d="M17 13.5v2M17 20.5v2M21.5 18h-2M14.5 18h-2"/>',
  pdfGray: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M13 4h6.5a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1-1.5 1.5H13z" fill="currentColor"/><circle cx="8" cy="12" r="2"/>',
  pdfCropBox: '<path d="M7 2v13h15"/><path d="M2 7h3M9.5 7H17v5.5M17 17.5V22"/><path d="M11 9l4 4"/>',

  // ── forms
  pdfTabOrder: '<path d="M3 5h5v4H3zM10 5h5v4h-5z"/><path d="M3 15h5v4H3zM16 15h5v4h-5z"/><path d="M15.5 7H20v3.5H5.5V14M3.5 12l2 2 2-2"/>',
  pdfFieldCopy: '<rect x="3" y="4" width="13" height="6" rx="1"/><path d="M5.5 7h2"/><path d="M19 7v7.5H8V21h13"/><path d="M5 13v5M2.5 15.5h5"/>',
  pdfDetectFields: '<path d="M3 6h9M3 11h6M3 16h5" stroke-dasharray="2.5 1.5"/><rect x="11" y="13" width="10" height="5" rx="1"/><path d="M18 3l1 2.5 2.5 1L19 7.5 18 10l-1-2.5-2.5-1 2.5-1z"/>',
  pdfExportData: '<rect x="3" y="4" width="10" height="5" rx="1"/><rect x="3" y="14" width="10" height="5" rx="1"/><path d="M15 11.5h6.5M19 9l2.5 2.5L19 14"/>',
  pdfImportData: '<rect x="11" y="4" width="10" height="5" rx="1"/><rect x="11" y="14" width="10" height="5" rx="1"/><path d="M2.5 11.5H9M6.5 9L9 11.5 6.5 14"/>',
  pdfCollectData: '<path d="M3 3h5v6H3zM9.5 3h5v6h-5zM16 3h5v6h-5z"/><path d="M5.5 10.5L11 14M18.5 10.5L13 14"/><path d="M5 15h14v6H5zM5 18h14M12 15v6"/>',
  pdfCalc: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 6.5h8V10H8zM8.5 13.5h.1M12 13.5h.1M15.5 13.5h.1M8.5 17.5h.1M12 17.5h.1M15.5 17.5h.1"/>',
  pdfFormat: '<path d="M8 4c-3 0-1 7-4.5 8C7 13 5 20 8 20M16 4c3 0 1 7 4.5 8C17 13 19 20 16 20"/><path d="M10.5 12h3"/>',
  pdfSort: '<path d="M4 4h4l-4 5h4M4 20l2-5.5L8 20M4.7 18h2.6"/><path d="M15 4v16M11.5 16.5L15 20l3.5-3.5"/>',
  pdfPushButton: '<rect x="3" y="7" width="18" height="9" rx="3"/><path d="M8 11.5h5"/><path d="M14.5 12.5l5 8 .7-3.3 3.3-.7z"/>',
  pdfFieldDesign: '<rect x="6" y="8" width="12" height="8" rx="1" stroke-dasharray="2.5 1.5"/><path d="M12 2v4M10 4l2-2 2 2M12 22v-4M10 20l2 2 2-2M2 12h2.5M22 12h-2.5"/>',

  // ── text, tables, pictures
  pdfAddText: '<path d="M4 7V4h11v3M9.5 4v12M7.5 16h4"/><path d="M18 13v8M14 17h8"/>',
  pdfFindFiles: '<path d="M8 3h8l4 4v5M8 3v3"/><path d="M4 6h7l3 3v2M4 6v15h6"/><circle cx="15.5" cy="16.5" r="3.5"/><path d="M18 19l3 3"/>',
  pdfAutoLinks: '<path d="M9 14a3.5 3.5 0 0 1 0-5l2-2a3.5 3.5 0 0 1 5 5M12 11a3.5 3.5 0 0 1 0 5l-2 2a3.5 3.5 0 0 1-5-5"/><path d="M19 14l.9 2.3 2.3.9-2.3.9L19 20.5l-.9-2.4-2.3-.9 2.3-.9z"/>',
  pdfCopyTable: '<path d="M3 3h12v9H3zM3 6h12M9 3v9"/><path d="M8 15v4.5h13V8h-3M8 16.5h13M14.5 12v7.5"/>',
  pdfCopyArea: '<path d="M3 8V3h5M12 3h4v5M3 12v4h5" /><rect x="10" y="10" width="11" height="11" rx="1"/><path d="M10.5 18.5l3.5-4 2.5 2.5 1.5-1.5 2.5 2.5"/>',
  pdfSavePicture: '<rect x="3" y="3" width="15" height="11" rx="1"/><path d="M3 12l4-4 4 4 2.5-2.5L18 13"/><path d="M12 16v5M9.5 19l2.5 2.5 2.5-2.5"/>',
  pdfCopyPicture: '<rect x="3" y="3" width="12" height="10" rx="1"/><path d="M3 11l3.5-3.5L10 11l2-2 3 3"/><path d="M18 8h3v13H8v-5"/>',
  pdfCompareLook: '<rect x="3" y="4" width="11" height="13" rx="1"/><path d="M17.5 7H21v13H9.5v-3"/><path d="M5.5 14l3-3.5 2 2 1.2-1.2"/><circle cx="17.5" cy="13.5" r="1.8"/>',
  pdfMediaPlay: '<rect x="2.5" y="4.5" width="19" height="15" rx="2"/><path d="M10 8.5v7l6-3.5z"/>',
  pdfMediaSound: '<path d="M3 9.5v5h4l5 4V5.5l-5 4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  pdfMediaModel: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  pdfSaveMedia: '<rect x="3" y="3" width="15" height="11" rx="1.5"/><path d="M9 6v5l4-2.5z"/><path d="M19.5 10v10M16.5 17l3 3 3-3M4 18h8"/>',
  pdfAllPictures: '<path d="M3 5h13v10H3zM3 13l4-4 4 4 2-2 3 3"/><path d="M18 8.5h3v10H8V17M20 21.5H11"/>',
  pdfTurnImage: '<rect x="8" y="11" width="13" height="10" rx="1"/><path d="M8 19l4-4 4 4 2-2 3 3"/><path d="M3 14V9a4 4 0 0 1 4-4h6M10.5 2.5L13 5l-2.5 2.5"/>',

  pdfLetterGap: '<path d="M4 4v16M20 4v16"/><path d="M8 16l4-9 4 9M9.4 13h5.2"/>',
  pdfFlowBelow: '<path d="M4 4h16M4 7.5h10"/><path d="M4 16.5h9M4 20h9"/><path d="M18 10v10M15 17l3 3 3-3"/>',
  pdfPickShape: '<path d="M3 13a5 5 0 1 1 9.5 2H8"/><path d="M9 3h10v7"/><path d="M13 12l7.5 3.2-3.2 1.1-1.1 3.2z" fill="currentColor"/>',
  pdfShapeFill: '<path d="M3 8l5-4 5 3-1 6-7 1z" fill="currentColor" fill-opacity="0.35"/><path d="M15 9l5 5-3.5 3.5-5-5z"/><path d="M20 16.5c1.2 1.6 1.6 2.4 1.6 3a1.6 1.6 0 0 1-3.2 0c0-.6.4-1.4 1.6-3z" fill="currentColor"/>',
  pdfShapeLine: '<path d="M4 12l5-8 8 3-3 8-7 1z" stroke-width="2.6"/><path d="M14 21l1-3 5-5 2 2-5 5z"/>',
  pdfShapeWidth: '<path d="M4 5h16"/><path d="M4 10h16" stroke-width="2.4"/><path d="M4 16.5h16" stroke-width="4.5"/>',
  pdfTurnShape: '<path d="M7 20l7-9 7 9z"/><path d="M3 13V9a4 4 0 0 1 4-4h5M9.5 2.5L12 5 9.500 7.5"/>',
  pdfShapeToPage: '<path d="M3 4h8v10H3z"/><path d="M13 10h8v11h-8z"/><path d="M5 18h5M8 15.500L10.500 18 8 20.500"/><circle cx="17" cy="15.500" r="1.500"/>',
  pdfDeleteShape: '<path d="M4 11l5-7 8 3-2 5-6 3z"/><path d="M15 15l6 6M21 15l-6 6"/>',

  // ── new files, protection
  pdfFromClipboard: '<path d="M9 3h6v3H9zM9 4.5H5V21h6M15 4.5h4V9"/><path d="M14 12h5l2 2v8h-7z"/><path d="M16 18h3"/>',
  pdfCamera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/><path d="M18 10h.1"/>',
  pdfProtectCert: '<path d="M11 3l7 3v5c0 4.5-3 7.5-7 9.5-4-2-7-5-7-9.5V6z"/><circle cx="11" cy="10" r="2.5"/><path d="M9.5 12l-1 4 2.5-1.3L13.5 16l-1-4"/>',
};
