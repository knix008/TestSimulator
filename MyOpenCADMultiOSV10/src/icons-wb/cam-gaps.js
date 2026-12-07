// Icons of the last CAM commands (area, shape paths, drag knife, solid boundary, fixtures, start point, toolpath
// tools, templates, toolbits): 24×24 stroke drawings in currentColor.
export default {
  camArea: '<path d="M4 17l8-4 8 4-8 4z" opacity="0.45"/><path d="M4 12l8-4 8 4-8 4z" fill="currentColor" opacity="0.3"/><path d="M4 12l8-4 8 4-8 4z"/><path d="M12 3v5"/>',
  camAreaWorkplane: '<path d="M3 15l9-4 9 4-9 4z" stroke-dasharray="2.5 1.5"/><path d="M12 3v8M9 6l3-3 3 3"/>',
  camShape: '<path d="M5 18V8l7-4 7 4v10" opacity="0.5"/><path d="M5 18h14" stroke-width="2.4"/><circle cx="5" cy="18" r="1.4" fill="currentColor"/>',
  camShapeTC: '<path d="M4 19V10l6-4 6 4v9" opacity="0.5"/><path d="M4 19h12" stroke-width="2.4"/><path d="M19 3v9M17 5h4M17 12h4"/>',
  camDressDragKnife: '<path d="M3 19h9a4 4 0 0 0 4-4V7"/><path d="M14 3l4 4-2.5 1.5L13 6z" fill="currentColor" opacity="0.4"/><path d="M14 3l4 4-2.5 1.5L13 6z"/><circle cx="16" cy="15" r="2.2" stroke-dasharray="1.5 1"/>',
  camDressBoundarySolid: '<path d="M5 8l7-4 7 4v8l-7 4-7-4z" fill="currentColor" opacity="0.18"/><path d="M5 8l7-4 7 4v8l-7 4-7-4z"/><path d="M2 12h3M8 12h8M19 12h3" stroke-dasharray="2 1.2"/>',
  camFixture: '<rect x="3" y="14" width="18" height="6" rx="1"/><rect x="5" y="9" width="5" height="5"/><rect x="14" y="9" width="5" height="5"/><path d="M7.5 4v5M16.5 4v5"/>',
  camOpActiveToggle: '<rect x="2.5" y="8" width="13" height="8" rx="4"/><circle cx="11.5" cy="12" r="2.6" fill="currentColor"/><path d="M18 9l3 3-3 3"/>',
  camOpCopy: '<rect x="3" y="3" width="10" height="10" rx="1.5"/><rect x="11" y="11" width="10" height="10" rx="1.5"/><path d="M5.5 8.5c2-3 3-3 5 0M13.5 16.5c2-3 3-3 5 0"/>',
  camSetStartPoint: '<path d="M6 21V4"/><path d="M6 4h11l-3 3.5 3 3.5H6" fill="currentColor" opacity="0.3"/><path d="M6 4h11l-3 3.5 3 3.5H6"/><circle cx="6" cy="21" r="1.6" fill="currentColor"/>',
  camSelectLoop: '<rect x="4" y="6" width="16" height="12" rx="1" stroke-dasharray="3 1.5"/><path d="M4 6h16" stroke-width="2.6"/><path d="M15 2l3 2-3 2"/>',
  camPropertyBag: '<path d="M7 8h10l2 12H5z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/><path d="M9 13h6M9 16h4"/>',
  camExportTemplate: '<rect x="3" y="3" width="12" height="16" rx="1.5" stroke-dasharray="3 1.6"/><path d="M6 8h6M6 12h4"/><path d="M12 17h9M18 14l3 3-3 3"/>',
  camJobFromTemplate: '<rect x="9" y="3" width="12" height="16" rx="1.5" stroke-dasharray="3 1.6"/><path d="M12 8h6M12 12h4"/><path d="M2 17h9M8 14l3 3-3 3"/>',
  camToolBitCreate: '<path d="M10 3h4v7h-4z"/><path d="M9 10h6v8l-3 3-3-3z"/><path d="M9 13l6 2M9 16l6 2" opacity="0.6"/>',
  camToolBitLibrary: '<path d="M3 4h4v16H3zM8 4h4v16H8z"/><path d="M15 5l3.5-1 3 15-3.5 1z"/>',
  camToolBitLoad: '<path d="M14 3h3v6h-3z"/><path d="M13 9h5v7l-2.5 2.5L13 16z"/><path d="M3 12h7M7 9l3 3-3 3"/>',
  camToolBitSave: '<path d="M4 4h11l3 3v13H4z"/><path d="M7 4v5h7V4"/><path d="M10 12h3v6h-3z"/>',
  camToolBitSaveAs: '<path d="M4 4h11l3 3v5"/><path d="M4 4v16h7M7 4v5h7V4"/><path d="M14 20l1-3 5-5 2 2-5 5z"/>',
};
