// Icons of the techdraw workbench group (24x24 stroke drawings in currentColor).
export default {
  // The workbench: a drawing sheet with a title block and a set square.
  tdWorkbench: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><path d="M3 16h18M12 16v5"/><path d="M6 6l6 0-6 6z"/>',
  // Pages
  tdNewPage: '<rect x="3" y="5" width="15" height="12" rx="1"/><path d="M11 13h7M14 13v4"/><path d="M20 3v6M17 6h6"/>',
  tdOpenPage: '<rect x="3" y="4" width="16" height="13" rx="1"/><path d="M11 13h8M15 13v4"/><path d="M6 20h10M13 17.5l3 2.5-3 2.5"/>',
  tdUpdate: '<rect x="3" y="3" width="12" height="15" rx="1"/><path d="M20.5 12a5 5 0 1 1-1.5-3.5"/><path d="M19.5 5.5v3.2h-3.2"/>',
  // Views
  tdView: '<rect x="2.5" y="3" width="19" height="18" rx="1"/><rect x="7" y="8" width="10" height="8"/><path d="M7 12h10" stroke-dasharray="2 1.5"/>',
  tdProjGroup: '<rect x="3" y="12" width="8" height="8"/><rect x="3" y="3" width="8" height="6"/><rect x="14" y="12" width="6" height="8"/><path d="M15 3l5 0-1.5 5h-5z"/>',
  tdSection: '<rect x="4" y="5" width="16" height="14"/><path d="M4 11l6-6M4 17l12-12M8 19l12-12M14 19l6-6"/><path d="M2 12h3M19 12h3"/>',
  tdDetail: '<circle cx="9" cy="9" r="5.5"/><path d="M5 9h4v-3"/><path d="M13 13l7 7"/><circle cx="18" cy="6" r="2" stroke-dasharray="1.5 1"/>',
  // View alignment: two views on one dashed line, the same in a column, and a broken line (unlock).
  tdAlignHorizontal: '<rect x="2.5" y="8" width="7" height="8"/><rect x="14.5" y="6" width="7" height="12"/><path d="M1 12h22" stroke-dasharray="2 1.5"/>',
  tdAlignVertical: '<rect x="8" y="2.5" width="8" height="7"/><rect x="6" y="14.5" width="12" height="7"/><path d="M12 1v22" stroke-dasharray="2 1.5"/>',
  tdAlignRemove: '<rect x="2.5" y="8" width="6" height="8"/><rect x="15.5" y="8" width="6" height="8"/><path d="M1 12h3M20 12h3M9.5 10.5l2 3M12.5 10.5l2 3"/>',
  tdHiddenLines:'<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M7 9h10M7 15h10" stroke-dasharray="2.5 1.5"/>',
  // Dimensions
  // Automatic dimensions: a part outline with a dimension above and one beside it, and a spark.
  tdAutoDimension: '<rect x="4" y="9" width="11" height="11"/><path d="M4 5.5h11M4 4v3M15 4v3M18.5 9v11M17 9h3M17 20h3"/><path d="M20 2.5v3M18.5 4h3"/>',
  tdDimLength: '<path d="M4 18L18 4"/><path d="M4 18l4.5-1.2M4 18l1.2-4.5M18 4l-4.5 1.2M18 4l-1.2 4.5"/><path d="M14 18h6"/>',
  tdDimHorizontal: '<path d="M4 6v12M20 6v12M4 12h16"/><path d="M4 12l3-2M4 12l3 2M20 12l-3-2M20 12l-3 2"/>',
  tdDimVertical: '<path d="M6 4h12M6 20h12M12 4v16"/><path d="M12 4l-2 3M12 4l2 3M12 20l-2-3M12 20l2-3"/>',
  tdDimRadius: '<circle cx="11" cy="13" r="8"/><path d="M11 13l5.6-5.6"/><path d="M16.6 7.4l-1 3M16.6 7.4l-3 1"/><path d="M17 4h4"/>',
  tdDimDiameter: '<circle cx="12" cy="12" r="8"/><path d="M6.3 17.7L17.7 6.3"/><path d="M6.3 17.7l1-3M6.3 17.7l3-1M17.7 6.3l-1 3M17.7 6.3l-3 1"/>',
  tdDimAngle: '<path d="M4 20L20 20M4 20L15 6"/><path d="M12 20a8 8 0 0 0-2.8-6.2"/><path d="M12 20l-.5-2.5M9.2 13.8l2.2 1"/>',
  // Annotations
  tdText: '<path d="M5 5h14M12 5v14M9 19h6"/><rect x="2.5" y="2.5" width="19" height="19" rx="1" stroke-dasharray="2 2"/>',
  tdBalloon: '<circle cx="15" cy="9" r="6"/><path d="M15 6.5v5M14 7.5l1-1"/><path d="M10.8 13.2L4 20"/><circle cx="4" cy="20" r="1"/>',
  tdLeader: '<path d="M3 20l8-8h10"/><path d="M3 20l1.2-3.6M3 20l3.6-1.2"/><path d="M13 9h7M13 6h5"/>',
  tdCenterLine: '<circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 9v6M12 18v4M2 12h4M9 12h6M18 12h4"/>',
  tdHatch: '<path d="M4 9l5-5M4 15l11-11M4 21l17-17M10 21l11-11M16 21l5-5"/><rect x="4" y="4" width="17" height="17" rx="1"/>',
  tdSurfaceFinish: '<path d="M3 13l5 7 10-16h4"/><path d="M5 13h7"/><path d="M14 9h5" stroke-dasharray="1.5 1"/>',
  tdWeld: '<path d="M3 20l6-8h12"/><path d="M3 20l1-3.5M3 20l3.4-1.4"/><path d="M13 12v5l5-5"/><circle cx="9" cy="12" r="2"/>',
  tdDatum: '<rect x="7" y="2.5" width="10" height="9"/><path d="M10 9l2-5 2 5M10.8 7.2h2.4"/><path d="M12 11.5v4"/><path d="M8 21l4-5.5 4 5.5z"/>',
  tdBom: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 8.5h18M3 12.5h18M3 16.5h18M7.5 4v16M17 4v16"/>',
  // Output
  tdExportSvg: '<rect x="3" y="3" width="12" height="15" rx="1"/><path d="M6 13c1-4 3-4 3-1s2 3 3-1"/><path d="M13 20h8M18 17l3 3-3 3"/>',
  tdExportDxf: '<rect x="3" y="3" width="12" height="15" rx="1"/><path d="M6 7h6M6 10h3M9 10v4M6 14h6"/><path d="M13 20h8M18 17l3 3-3 3"/>',
  tdExportPdf: '<path d="M5 3h7l4 4v11H5z"/><path d="M12 3v4h4"/><path d="M7.5 15v-4h1.5a1.2 1.2 0 0 1 0 2.4H7.5"/><path d="M14 21h7M18 18l3 3-3 3"/>',
  tdPrint: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="8" rx="1.5"/><path d="M7 13h10v8H7z"/><path d="M9 16h6M9 18.5h3"/><path d="M17 11h1"/>',
};
