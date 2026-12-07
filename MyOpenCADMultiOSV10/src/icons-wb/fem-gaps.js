// Icons of the last FEM commands (src/wb/fem-gaps.js): 24×24 stroke drawings in currentColor.
export default {
  // ── machine elements and rigid bodies
  femBearing: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="5.8" r="1.1" fill="currentColor"/><circle cx="12" cy="18.2" r="1.1" fill="currentColor"/><circle cx="5.8" cy="12" r="1.1" fill="currentColor"/><circle cx="18.2" cy="12" r="1.1" fill="currentColor"/>',
  femGear: '<circle cx="11" cy="13" r="5"/><circle cx="11" cy="13" r="1.6"/><path d="M11 6.2v-2M11 21.8v-2M4.2 13h-2M19.8 13h-2M6.2 8.2L4.8 6.8M15.8 17.8l1.4 1.4M6.2 17.8l-1.4 1.4"/><path d="M16 3l5 0M19 1.5l2 1.5-2 1.5" />',
  femPulley: '<circle cx="7" cy="12" r="4.5"/><circle cx="7" cy="12" r="1.2" fill="currentColor"/><circle cx="18" cy="12" r="2.5"/><path d="M7 7.5L18 9.5M7 16.5L18 14.5"/>',
  femRigidBody: '<rect x="3" y="12" width="8" height="8" rx="1"/><circle cx="19" cy="5" r="1.6" fill="currentColor"/><path d="M11 12l7-6M7 12l11-6.5M11 16l7.2-10" opacity="0.7"/>',
  // ── flow
  femInitialFlowVelocity: '<path d="M3 8h12M3 12h15M3 16h12"/><path d="M13 6l2 2-2 2M16 10l2 2-2 2M13 14l2 2-2 2"/><path d="M20 4v16" opacity="0.4" stroke-dasharray="2 2"/><text x="19" y="22" font-size="6" fill="currentColor" stroke="none">0</text>',
  femInitialPressure: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9l4 3-4 3M16 9l-4 3 4 3"/><path d="M4 3h16" opacity="0.5"/>',
  femFluidBoundary: '<path d="M3 12h11"/><path d="M11 9l3 3-3 3"/><circle cx="17.5" cy="12" r="3" fill="currentColor" opacity="0.4"/><circle cx="17.5" cy="12" r="3"/>',
  femFluidSection: '<path d="M3 9h7a5 5 0 0 1 5 5v7"/><path d="M3 15h7M9 15v6" /><path d="M15 21h-6" opacity="0.6"/><path d="M19 3v8M17 9l2 2 2-2"/>',
  femSolveNetwork: '<circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="20" cy="5" r="2"/><circle cx="20" cy="19" r="2"/><path d="M6 12h4M13.6 10.8l4.8-4.6M13.6 13.2l4.8 4.6"/>',
  // ── electromagnetics and constants
  femMagnetization: '<rect x="3" y="8" width="18" height="8" rx="1"/><path d="M12 8v8"/><text x="5" y="14.5" font-size="6" fill="currentColor" stroke="none">N</text><text x="14.5" y="14.5" font-size="6" fill="currentColor" stroke="none">S</text><path d="M6 5h12M15 3l3 2-3 2"/>',
  femEddyRegion: '<circle cx="12" cy="12" r="8"/><path d="M8 12a4 4 0 1 1 4 4" /><path d="M12 16l-1.5-1.5M12 16l-1.5 1.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  femAppliedField: '<path d="M4 20V4M10 20V4M16 20V4"/><path d="M2.5 6.5L4 4l1.5 2.5M8.5 6.5L10 4l1.5 2.5M14.5 6.5L16 4l1.5 2.5"/><path d="M19 14c.7-2 1.3-2 2 0s1.3 2 2 0" />',
  femVacuumPermittivity:'<path d="M7 6h10M9.5 6v12M14.5 6v12"/><path d="M4 18h16" opacity="0.5"/><text x="16" y="22" font-size="6" fill="currentColor" stroke="none">0</text><path d="M4 3l2 2M20 3l-2 2" opacity="0.6"/>',
  // ── materials
  femMaterialNonlinear: '<path d="M3 21h18M3 21V3"/><path d="M3 21l5-9 4-3 4-1.5 5-1"/><circle cx="8" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="9" r="1.2" fill="currentColor"/><circle cx="16" cy="7.5" r="1.2" fill="currentColor"/>',
  femMaterialReinforced: '<rect x="3" y="6" width="18" height="12" rx="1"/><path d="M3 10h18M3 14h18" stroke-dasharray="1 2"/><circle cx="7" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="14" r="1" fill="currentColor"/><circle cx="17" cy="10" r="1" fill="currentColor"/>',
  // ── analysis types
  femSolverElectricForce: '<path d="M4 4v16M20 4v16"/><path d="M4 9h3M4 15h3M20 12h-3" /><path d="M9 12h6M13 10l2 2-2 2"/><text x="6" y="7" font-size="5" fill="currentColor" stroke="none">+</text><text x="16" y="7" font-size="5" fill="currentColor" stroke="none">−</text>',
  femSolverMagnetic3d: '<path d="M7 5h10v5a5 5 0 0 1-10 0z"/><path d="M7 5v-2h3v2M14 5V3h3v2"/><path d="M3 14c0 5 18 5 18 0" opacity="0.6"/><path d="M5 18l2 3M19 18l-2 3" opacity="0.6"/>',
  femSolverMagnetodynamic2d: '<rect x="3" y="7" width="12" height="10" rx="1"/><path d="M6 12a3 3 0 0 1 6 0a3 3 0 0 1-6 0" /><path d="M17 12c1-3 2-3 3 0s2 3 2 0"/>',
  femSolverMagnetodynamic3d: '<path d="M3 9l6-3 6 3v7l-6 3-6-3z"/><path d="M3 9l6 3 6-3M9 12v7" opacity="0.6"/><path d="M16 5c1-2 2-2 3 0s2 2 3 0"/>',
  femSolverTransientFlow: '<path d="M3 9h10M3 15h10"/><path d="M10 7l3 2-3 2M10 13l3 2-3 2"/><circle cx="18.5" cy="12" r="3.5"/><path d="M18.5 10v2l1.5 1"/>',
  femSolverDeformation: '<path d="M4 4h16v6c-4 0-4 4-8 4s-4-4-8-4z"/><path d="M4 20c4-3 12-3 16 0" /><path d="M12 15v3M10.5 16.5l1.5 1.5 1.5-1.5"/>',
  // ── external solvers and job control
  femSolverExternal: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18"/><path d="M7 12l3 2-3 2M12 16h4"/><path d="M8 21h8"/>',
  femSolverExtStructural: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M8.5 17l3-5 3 3 2-4"/><text x="8" y="10" font-size="4.5" fill="currentColor" stroke="none">inp</text>',
  femSolverExtTools: '<path d="M5 3h8l4 4v6"/><path d="M13 3v4h4"/><path d="M5 3v18h7"/><path d="M14 17h7M18 14l3 3-3 3"/><path d="M8 9h4M8 12h3"/>',
  femSolverExtMultiphysics: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><circle cx="10" cy="13" r="2"/><circle cx="15" cy="13" r="2"/><circle cx="12.5" cy="17" r="2"/>',
  femSolverExtBulk: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M8.5 11h8M8.5 14h8M8.5 17h8"/><path d="M11 11v6M14 11v6" opacity="0.5"/>',
  femSolverExtCompact: '<path d="M7 3h7l3 3v15H7z"/><path d="M14 3v3h3"/><path d="M9.5 10h5M9.5 13h5M9.5 16h3"/><path d="M3 7v12M21 7v12" opacity="0.5"/>',
  femSolverControl: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 8h6M7 12h4M7 16h6"/><path d="M15 10l4 2-4 2z" fill="currentColor"/>',
  // ── meshing
  femMeshClear: '<path d="M4 18L12 4l8 14z" opacity="0.5"/><path d="M8 11h8M12 18L8 11" opacity="0.5"/><path d="M15 14l6 6M21 14l-6 6"/>',
  femMeshBoundaryLayer: '<path d="M3 20h18"/><path d="M3 18h18M3 15.5h18M3 12.5h18M3 9h18" opacity="0.8"/><path d="M6 20v-11M11 20v-11M16 20v-11" opacity="0.5"/>',
  femMeshSizeField: '<path d="M3 20L8 4l5 16z"/><path d="M13 20l4-9 4 9z"/><path d="M5.5 12h5M15 16h4" opacity="0.6"/>',
  femMeshFineness: '<path d="M3 20L12 4l9 16z"/><path d="M7.5 12h9M12 20L7.5 12M12 20l4.5-8M5.2 16h3.5M15.3 16h3.5M9.7 8h4.6" opacity="0.7"/>',
  femMesh2Mesh: '<path d="M3 18L8 7l5 11z"/><path d="M5.5 12.5h5" opacity="0.6"/><path d="M14 12h4M16.5 10l2 2-2 2"/><path d="M19 7l2 4-2 7" opacity="0.6"/>',
  // ── node and element sets
  femEraseElements: '<path d="M3 18L9 6l6 12z"/><path d="M6 12h6" opacity="0.6"/><path d="M15 15l6-6M17 9l4 4-3 3-4-4z"/>',
  femNodesSet: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="2.5 2"/><circle cx="9" cy="9" r="1.4" fill="currentColor"/><circle cx="15" cy="10" r="1.4" fill="currentColor"/><circle cx="10" cy="15" r="1.4" fill="currentColor"/>',
  femElementSetPolygon: '<path d="M4 6l9-3 8 7-4 10-11-2z" stroke-dasharray="2.5 2"/><path d="M8 15l3-6 3 6z" fill="currentColor" opacity="0.4"/><path d="M8 15l3-6 3 6z"/>',
  femNodeSetPolygon: '<path d="M4 6l9-3 8 7-4 10-11-2z" stroke-dasharray="2.5 2"/><circle cx="10" cy="10" r="1.4" fill="currentColor"/><circle cx="14" cy="13" r="1.4" fill="currentColor"/><circle cx="9" cy="15" r="1.4" fill="currentColor"/>',
  // ── post-processing
  femPostBranch: '<circle cx="5" cy="12" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 12h10M7 12l10-6M7 12l10 6"/>',
  femPostFunction: '<circle cx="9" cy="10" r="6"/><path d="M15 15h6v6h-6z"/><path d="M3 10h12" opacity="0.5"/>',
  femPostClipRegion: '<path d="M4 4h16v16H4z" opacity="0.4"/><path d="M4 4h16v8a8 8 0 0 1-8 8H4z" fill="currentColor" opacity="0.25"/><path d="M20 12a8 8 0 0 1-8 8"/>',
  femPostCutFunction: '<circle cx="12" cy="12" r="8" opacity="0.4"/><path d="M4 12h16" /><ellipse cx="12" cy="12" rx="8" ry="2.6" fill="currentColor" opacity="0.3"/>',
  femPostLinearized: '<path d="M4 4v16M20 4v16"/><path d="M4 7c4 2 4 8 8 8s4-6 8-9" opacity="0.6"/><path d="M4 9l16 6"/><path d="M4 12h16" stroke-dasharray="2 2"/>',
  femLinearizedChart: '<path d="M3 21h18M3 21V3"/><path d="M5 17l14-8"/><path d="M5 13h14" stroke-dasharray="2 2"/><path d="M5 10c3 1 5 9 8 8s4-9 6-12" opacity="0.6"/>',
  femPostHistogram: '<path d="M3 21h18"/><rect x="4" y="13" width="3" height="8"/><rect x="8.5" y="7" width="3" height="14"/><rect x="13" y="4" width="3" height="17"/><rect x="17.5" y="11" width="3" height="10"/>',
  femPostTable: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 9h18M3 14h18M9 4v16M15 4v16"/>',
  femDataVisualization: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M6 17l4-5 3 3 5-7"/><path d="M6 6h4" /><circle cx="18" cy="8" r="1.2" fill="currentColor"/>',
  femPostFlux: '<path d="M4 6c5 0 5 4 10 4h6M4 12h16M4 18c5 0 5-4 10-4h6"/><path d="M18 8l2 2-2 2"/><path d="M18 16l2-2" opacity="0.6"/>',
  femClipFace: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z" opacity="0.4"/><path d="M4 8l8 4 8-4" opacity="0.4"/><path d="M2 13l10-5 10 5-10 5z" fill="currentColor" opacity="0.3"/><path d="M2 13l10-5 10 5-10 5z"/>',
  femExamples: '<rect x="3" y="4" width="8" height="7" rx="1"/><rect x="13" y="4" width="8" height="7" rx="1"/><rect x="3" y="13" width="8" height="7" rx="1"/><rect x="13" y="13" width="8" height="7" rx="1"/><path d="M5 9l2-2 2 2M15 9h4M5 18h4M17 15v3" opacity="0.7"/>',
};
