// Icons of the last parity commands (src/wb/leftover-gaps.js): 24×24 stroke drawings in currentColor.
export default {
  // ── assembly, draft
  asmActivate: '<rect x="3" y="9" width="8" height="8" rx="1"/><rect x="13" y="5" width="8" height="8" rx="1"/><path d="M11 13h2"/><circle cx="18" cy="18" r="3.5" fill="currentColor" opacity="0.35"/><path d="M16.4 18l1.2 1.2 2.2-2.4"/>',
  draftAddConstruction: '<path d="M3 19L19 5" stroke-dasharray="3 2"/><path d="M3 12h9" stroke-dasharray="3 2" opacity="0.6"/><path d="M17 14v7M13.5 17.5h7" stroke-width="2.2"/>',
  draftAutoGroup: '<path d="M3 7h6l2 2h10v10H3z"/><path d="M8 14l3-3 3 3M11 11v6" /><path d="M18 3l1 2 2 .5-2 .5-1 2-1-2-2-.5 2-.5z" fill="currentColor"/>',
  draftSubelementHighlight: '<path d="M4 18L10 6l10 8" opacity="0.5"/><circle cx="4" cy="18" r="2.2" fill="currentColor"/><circle cx="10" cy="6" r="2.2" fill="currentColor"/><circle cx="20" cy="14" r="2.2"/><path d="M14 18l3 3 4-5" />',
  // ── inspection, material
  insInspectElement: '<circle cx="10" cy="10" r="6"/><path d="M14.5 14.5L21 21" stroke-width="2.2"/><path d="M7 10h6M10 7v6" opacity="0.6"/><circle cx="10" cy="10" r="1.4" fill="currentColor"/>',
  matInspectAppearance: '<circle cx="9" cy="10" r="6" fill="currentColor" opacity="0.25"/><circle cx="9" cy="10" r="6"/><path d="M6 8a3.5 3.5 0 0 1 3-2" opacity="0.8"/><circle cx="17" cy="16" r="3.2"/><path d="M19.3 18.3L22 21"/>',
  // ── mesh
  meshFacetInfo: '<path d="M3 19L9 5l6 9 6-5v10z" opacity="0.5"/><path d="M9 5l6 9-6 5z" fill="currentColor" opacity="0.35"/><path d="M9 5l6 9-6 5zM3 19h18"/><circle cx="18" cy="5" r="3"/><path d="M18 4v.5M18 6v.8" stroke-width="1.6"/>',
  meshPolySegment: '<path d="M3 20l6-15 6 9 6-6v12z" opacity="0.45"/><path d="M6 17l4-7 6 1 2 6z" fill="currentColor" opacity="0.35"/><path d="M6 17l4-7 6 1 2 6z" stroke-dasharray="2.5 1.5"/>',
  meshRemesh: '<path d="M3 4h18v16H3z" opacity="0.55"/><path d="M3 12h18M12 4v16M3 4l9 8 9-8M3 20l9-8 9 8"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
  // ── CSG tree tools
  scadColorCode: '<rect x="3" y="3" width="8" height="8" rx="1" fill="currentColor" opacity="0.6"/><rect x="13" y="3" width="8" height="8" rx="1" fill="currentColor" opacity="0.25"/><rect x="3" y="13" width="8" height="8" rx="1"/><circle cx="17" cy="17" r="4" stroke-dasharray="2 1.5"/>',
  scadExpandPlacements: '<rect x="8" y="2" width="8" height="6" rx="1"/><path d="M12 8v3M5 14v-3h14v3"/><rect x="2" y="14" width="6" height="6" rx="1"/><rect x="16" y="14" width="6" height="6" rx="1"/><path d="M5 17h0M19 17h0" stroke-width="3"/>',
  scadExplodeGroup: '<circle cx="12" cy="12" r="3"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  scadIncreaseTolerance: '<rect x="4" y="6" width="9" height="12" rx="1"/><rect x="11" y="6" width="9" height="12" rx="1" opacity="0.55"/><path d="M11.5 3v18" stroke-dasharray="1.5 1.5"/><path d="M8 3l3.5-1.5L15 3M8 21l3.5 1.5L15 21"/>',
  scadRemoveSubtree: '<rect x="9" y="2" width="6" height="5" rx="1"/><path d="M12 7v3M6 13v-3h12v3"/><rect x="3" y="13" width="6" height="5" rx="1"/><rect x="15" y="13" width="6" height="5" rx="1"/><path d="M4 21h16" stroke-width="2.2"/>',
  scadReplaceObject: '<rect x="9" y="2" width="6" height="5" rx="1"/><path d="M12 7v4M6 14v-3h12v3"/><rect x="3" y="14" width="6" height="6" rx="1" stroke-dasharray="2 1.5"/><circle cx="18" cy="17" r="3" fill="currentColor" opacity="0.4"/><path d="M10 17h4M12.5 15.5L14 17l-1.5 1.5"/>',
  // ── reverse engineering
  revPolynomial: '<path d="M3 17c3-8 6-11 9-6s6 4 9-4" stroke-width="1.8"/><path d="M3 21h18M3 21V3" opacity="0.6"/><text x="14" y="20" font-size="6" fill="currentColor" stroke="none">x²</text>',
  revMeshBoundary: '<path d="M4 6l7-3 9 4-1 10-8 4-7-5z" opacity="0.4"/><path d="M4 6l7-3 9 4-1 10-8 4-7-5z" stroke-width="2.2"/><path d="M9 10l5 1-2 4z" opacity="0.6"/>',
  revSegmentManual: '<path d="M3 18l7-14 11 6-4 10z" opacity="0.45"/><path d="M8 14l4-6 5 3-2 5z" fill="currentColor" opacity="0.4"/><path d="M13 13l3 8 1.5-3 3 .5z" fill="currentColor"/>',
  revGridMesh: '<circle cx="4" cy="4" r="1.3" fill="currentColor"/><circle cx="12" cy="4" r="1.3" fill="currentColor"/><circle cx="20" cy="4" r="1.3" fill="currentColor"/><circle cx="4" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="20" cy="12" r="1.3" fill="currentColor"/><path d="M4 12h16M4 20h16M4 12v8M12 12v8M20 12v8M4 20l8-8M12 20l8-8"/>',
  // ── robot
  robAddToolShape: '<path d="M4 20h6l2-6-4-3"/><circle cx="8" cy="11" r="1.6"/><rect x="13" y="3" width="6" height="4" rx="1"/><path d="M16 7v5M14 12h4l-1 5h-2z" fill="currentColor" opacity="0.4"/><path d="M14 12h4l-1 5h-2z"/>',
  robExportKrlCompact: '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/><path d="M8 13h8M8 16h5"/><text x="7.5" y="11" font-size="4.2" fill="currentColor" stroke="none">KRL</text>',
  robExportKrlFull: '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/><path d="M8 13h8M8 15.5h8M8 18h8"/><text x="7.5" y="11" font-size="4.2" fill="currentColor" stroke="none">KRL</text><path d="M3 7v10" stroke-width="2"/>',
};
