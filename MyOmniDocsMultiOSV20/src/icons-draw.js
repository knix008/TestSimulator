// The icons of the drawing tools of the presentation and the spreadsheet (slide/drawing.js, sheet/shapes.js)
// and of the slide show's tools. The same 24×24 stroke style as icons.js, which merges them.
const frame = '<path d="M6 2.5V18h15.5M2.5 6H18v15.5"/>';
const cells = '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9.3h18M3 14.6h18M9 4v16"/>';
export const DRAW_ICONS = {
  drConnector: '<rect x="2.5" y="3" width="6" height="5" rx="1"/><rect x="15.5" y="16" width="6" height="5" rx="1"/><path d="M8.5 5.5H12v13h3.5"/>',
  drElbow: '<path d="M3 5h9v14h9"/><circle cx="3" cy="5" r="1"/><circle cx="21" cy="19" r="1"/>',
  drCurved: '<path d="M3 5c11 0 7 14 18 14"/><circle cx="3" cy="5" r="1"/><circle cx="21" cy="19" r="1"/>',
  drArrowBoth: '<path d="M4 20L20 4M14 4h6v6M10 20H4v-6"/>',
  drCrop: frame,
  drCutShape: '<rect x="3" y="3" width="18" height="18" rx="1" stroke-dasharray="2.5 2.5"/><circle cx="12" cy="12" r="6.5"/><path d="M8 14l3-3 4.5 4"/>',
  drLook: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M12 8a4 4 0 0 0 0 8z" fill="currentColor"/><circle cx="12" cy="12" r="4"/>',
  drBright: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  drContrast: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>',
  drAltText: '<rect x="3" y="3.5" width="18" height="11" rx="1"/><path d="M6 12l4-4 3 3 2-2 3 3M5 18h14M5 21h9"/>',
  drAnimPainter: '<path d="M4 4h10v5H4zM14 6h4v5h-7v3"/><rect x="9.5" y="14" width="3" height="7" rx=".8"/><path d="M19 15l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z"/>',
  drCaptions: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M10 10.5a2.2 2.2 0 1 0 0 3M17 10.5a2.2 2.2 0 1 0 0 3"/>',
  drTrim: '<path d="M6 4v16M18 4v16M6 12h12M9 9l-3 3 3 3M15 9l3 3-3 3"/>',
  drHere: '<path d="M12 21V9M8 13l4-4 4 4M5 5h14"/>',
  // the spreadsheet's
  spSelect: '<path d="M4 3l7 16 2-6.5 6.5-2z"/><path d="M15 15l5.5 5.5" /><path d="M15 3h6v5" stroke-dasharray="2 1.6"/>',
  spFill: '<path d="M11 3l7 7-7 7-7-7z"/><path d="M7 10h10M19.5 14c1.2 1.7 1.8 2.6 1.8 3.4a1.8 1.8 0 0 1-3.6 0c0-.8.6-1.7 1.8-3.4z"/><path d="M3 21h14" stroke-width="2.4"/>',
  spTextLink: '<rect x="3" y="4" width="11" height="8" rx="2"/><path d="M6 8h5"/><rect x="13" y="15" width="8" height="5.5"/><path d="M8 12v5.5h5M11 15.5l2 2-2 2"/>',
  spPlacement: `${cells}<rect x="11" y="11" width="8" height="7" rx="1" fill="currentColor" fill-opacity=".3"/>`,
  spMoveSize: `${cells}<path d="M11.5 17.5l7-7M15 10.5h3.5V14M15 17.5h-3.5V14"/>`,
  spMoveOnly: `${cells}<path d="M15 11v6M12 14h6M15 11l-1.2 1.2M15 11l1.2 1.2M15 17l-1.2-1.2M15 17l1.2-1.2"/>`,
  spStay: `${cells}<circle cx="15" cy="12" r="1.8"/><path d="M15 13.8V18"/>`,
  spSnap: '<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/><path d="M6 7h4M14 7h4M3 20h18" />',
  spCellPicture: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M9 4v16"/><path d="M11 17.5l3-3.5 2 2 1-1 2 2.5"/><circle cx="17.5" cy="12" r=".9"/>',
  spPictureSwap: '<rect x="2.5" y="3" width="11" height="9" rx="1"/><path d="M4.5 10l2.5-3 2 2 1.5-1.5 2 2.5"/><rect x="13" y="14" width="8.5" height="7" rx="1"/><path d="M17 4.5h3.5v6M18.5 8.5l2 2 2-2M9 19.5H4.5v-4M2.5 17.5l2-2 2 2"/>',
  spGroup: '<rect x="4" y="4" width="9" height="9" rx="1"/><rect x="11" y="11" width="9" height="9" rx="1"/><path d="M2 2h3M2 2v3M22 22h-3M22 22v-3M22 2h-3M22 2v3M2 22h3M2 22v-3"/>',
  spUngroup: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/><path d="M14 5h5v5M10 19H5v-5" stroke-dasharray="2 1.8"/>',
  // the show's
  shPointer: '<path d="M5 3l6 16 2.2-6.5L20 10.2z"/>',
  shLaser: '<circle cx="8" cy="16" r="3" fill="currentColor"/><path d="M11 13l9-9M4 10l-1.5-1M14 20l1 1.5M3 20l-1 1"/>',
  shBlack: '<rect x="2.5" y="4" width="19" height="13" rx="1" fill="currentColor"/><path d="M8 21h8M12 17v4"/>',
  shWhite: '<rect x="2.5" y="4" width="19" height="13" rx="1"/><path d="M8 21h8M12 17v4M8 8l3 3M8 11l3-3"/>',
  shZoomPart: '<circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6M7 10h6M10 7v6"/>',
  shInkClear: '<path d="M4 15l8-9 6 5-7 8H7z"/><path d="M8 11l6 5M4 21h16M18 3l3 3M21 3l-3 3"/>',
  shPointerHide: '<path d="M5 3l6 16 2.2-6.5L20 10.2z"/><path d="M3 21L21 3"/>',
};
