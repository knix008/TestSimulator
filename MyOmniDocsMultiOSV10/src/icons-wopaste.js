// Icons of the word processor's paste and picture commands (pastetools.js, picturemore.js): 24×24 strokes like icons.js, which merges them.
export const WOPASTE_ICONS = {
  // A clipboard with what is on it.
  wpPasteKeep: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M9 11l2 6 1.2-3.6L16 12"/>',
  wpPasteMerge: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v6M9 21H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M10 11h5M10 14h3"/><path d="M13 21l4-4 4 4M17 17v-1"/>',
  wpPastePicture: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M8 18l3-4 2 2.5 1.5-1.5L17 18z" fill="currentColor"/><circle cx="14.5" cy="11" r="1.2"/>',
  wpPasteLink: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v4M9 21H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M14 18.5l-1 1a2 2 0 0 1-3-3l1-1M16 16.5l1-1a2 2 0 0 1 3 3l-1 1M14.5 18l3-3"/>',
  wpPasteSpecial: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M12 10l1 2.2 2.4.3-1.8 1.6.5 2.4-2.1-1.2-2.1 1.2.5-2.4-1.8-1.6 2.4-.3z"/>',
  wpPasteDefault: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v5M9 21H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><circle cx="16.5" cy="17.5" r="2"/><path d="M16.5 13.5v1.5M16.5 20v1.5M12.5 17.5H14M19 17.5h1.5"/>',
  wpPasteOptions: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M9 11h6M9 14h6M9 17h3"/>',
  wpPasteRtf: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M9.5 17V11h2a1.5 1.5 0 0 1 0 3h-2M11.5 14l1.5 3M15 11v6"/>',
  wpPasteUnicode: '<path d="M9 4h6v3H9z"/><path d="M15 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/><path d="M9.5 11v4a2 2 0 0 0 4 0v-4M15.5 11v6"/>',
  // A picture with the background gone (a checkered back), effects as a brush, and crops.
  wpRemoveBg: '<rect x="3" y="4" width="18" height="16" rx="1.5" stroke-dasharray="2 2"/><path d="M8 18c0-3 1.8-5 4-5s4 2 4 5" fill="currentColor"/><circle cx="12" cy="9.5" r="2.5" fill="currentColor"/>',
  wpArtEffects: '<rect x="3" y="4" width="13" height="11" rx="1.5"/><path d="M5 13l3-3.5 2 2 1.5-1.5 2.5 3"/><path d="M21 9l-6.5 6.5M14.5 15.5c-1 .2-1.8 1-2 2.5l-.5 2.5 2.5-.5c1.5-.2 2.3-1 2.5-2"/>',
  wpCropShape: '<path d="M7 2v15h15M2 7h15v15"/><path d="M12 9l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z" fill="currentColor"/>',
  wpCropRatio: '<path d="M7 2v15h15M2 7h15v15"/><path d="M10 10h4v4h-4z"/><path d="M9 19.5h3"/>',
  wpCropFill: '<path d="M7 2v15h15M2 7h15v15"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/><path d="M9.5 12.5v-3h3M14.5 11.5v3h-3"/>',
  wpCropFit: '<path d="M7 2v15h15M2 7h15v15"/><rect x="9" y="11" width="6" height="4" rx=".5"/><path d="M12 9v1.5M12 15.5V17"/>',
  wpResetLook: '<rect x="3" y="5" width="13" height="11" rx="1.5"/><path d="M5 14l3-3.5 2 2 1.5-1.5 2.5 3"/><path d="M15 21a4.5 4.5 0 1 0-1.3-3.2M13.7 14.6v3.2h3.2"/>',
};
