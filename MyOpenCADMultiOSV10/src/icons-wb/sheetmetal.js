// Icons of the Sheet metal workbench (24x24 stroke drawings in currentColor).
export default {
  // ── workbench
  smWorkbench: '<path d="M3 17l9 4 9-4"/><path d="M3 17V9l9 4v8"/><path d="M12 13l9-4v8"/><path d="M3 9l9-4 9 4" opacity="0.5"/><path d="M12 13V5" opacity="0.35"/>',

  // ── making sheet metal
  smBaseWall: '<path d="M3 14l9-4 9 4-9 4z"/><path d="M3 14v2.5l9 4 9-4V14"/><path d="M12 18v2.5" opacity="0.6"/><path d="M8 7h8" stroke-dasharray="2 1.5"/>',
  smFromSolid: '<path d="M4 8l8-4 8 4v9l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v9" opacity="0.5"/><path d="M7 11.5v5l5 2.5" stroke-width="2.2"/>',
  smJunction: '<path d="M4 20V6l6-3v14z"/><path d="M14 17V3l6 3v14z"/><path d="M12 2v20" stroke-dasharray="2 2"/>',

  // ── features
  smWall: '<path d="M3 19l10-4h8"/><path d="M13 15c2 0 3-1 3-3V4"/><path d="M3 21l10-4h8" opacity="0.4"/><path d="M19 4v8" opacity="0.4"/>',
  smExtend: '<path d="M3 16l8-4 6 3-8 4z"/><path d="M17 15l4 2M15 11l4 2" stroke-dasharray="2 1.5"/><path d="M17 9l4 2-2 3"/>',
  smFoldLine: '<path d="M3 18l8-4"/><path d="M11 14c1.5-.8 2-2 2-3.5V4"/><path d="M3 18l9 4 9-4-9-4" opacity="0.4"/><path d="M6 9h12" stroke-dasharray="2 2"/>',
  smJog: '<path d="M2 18h7c1.5 0 2-.5 2.5-2l1.5-7c.4-1.5 1-2 2.5-2H22"/><path d="M2 20h7.5c1.7 0 2.4-.7 2.9-2.4l1.5-7c.3-1.3.8-1.6 2-1.6H22" opacity="0.45"/>',
  smHem: '<path d="M3 16h14a3 3 0 0 0 0-6H9"/><path d="M3 18h14a5 5 0 0 0 0-10H9" opacity="0.45"/>',
  smCornerRelief: '<path d="M4 20V9h11v11"/><path d="M4 9l5-5h11l-5 5M20 4v11l-5 5" opacity="0.5"/><circle cx="15" cy="9" r="2.6"/>',
  smCorner: '<path d="M4 20V8h12"/><path d="M16 8v12"/><path d="M4 8l4-4h12v12l-4 4" opacity="0.45"/><path d="M16.5 7.5l3-3" stroke-width="2.2"/>',
  smForm: '<path d="M2 17l10-5 10 5-10 5z"/><path d="M8 15.5c0-3 2-4.5 4-4.5s4 1.5 4 4.5" /><path d="M12 3v5M10 6l2 2 2-2"/>',

  // ── flat pattern
  smUnfold: '<path d="M3 10V4h6"/><path d="M3 14h18v6H3z"/><path d="M9 14v6M15 14v6" stroke-dasharray="1.5 1.5"/><path d="M6 7l4 4M10 8v3H7"/>',
  smFlatSketch: '<path d="M3 6h7v4h6V6h5v12H3z"/><path d="M10 10v8M16 10v8" stroke-dasharray="2 1.5"/><circle cx="6.5" cy="14" r="1.3"/>',
  smExportDxf: '<path d="M3 5h10v14H3z"/><path d="M6 5v14" stroke-dasharray="1.5 1.5"/><path d="M14 12h7M18 9l3 3-3 3"/><path d="M8.5 9.5h2M8.5 13h2" opacity="0.6"/>',
  smExportSvg: '<path d="M3 8h4v4h4V8h3v10H3z"/><path d="M15 6h6M18 3l3 3-3 3"/><path d="M7 12v6" stroke-dasharray="1.5 1.5"/>',
  smBendTable: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M9 4v16"/><path d="M12 16h2.5a2 2 0 0 0 2-2v-2" /><path d="M4.5 13.5h3M4.5 17h3" opacity="0.6"/>',
};
