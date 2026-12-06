// Icons of the FEM and Material workbenches (24x24 stroke drawings in currentColor).
export default {
  // ── workbenches
  femWorkbench: '<path d="M3 20L9 6l6 9 6-11"/><path d="M3 20l6-5 6 0 6-11" opacity="0.5"/><path d="M9 6l0 9M15 15l-6 0"/><circle cx="9" cy="6" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/>',
  matWorkbench: '<circle cx="8" cy="8" r="4.5"/><rect x="12.5" y="12.5" width="8" height="8" rx="1.5"/><path d="M5.5 6.5a3 3 0 0 1 3-1.6" opacity="0.6"/><path d="M14.5 14.5l4 4M18.5 14.5l-4 4" opacity="0.5"/><path d="M3 21l6-6"/>',

  // ── FEM: model
  femAnalysis: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="M6 17l3-5 3 3 3-6 3 4"/>',
  femMaterial: '<path d="M4 9l8-5 8 5-8 5z"/><path d="M4 9v6l8 5 8-5V9"/><path d="M12 14v6"/><path d="M8 11.5l0 5M16 11.5v5" opacity="0.5"/>',
  femMesh: '<path d="M4 18L12 4l8 14z"/><path d="M8 11h8M12 18L8 11M12 18l4-7M6 14.5h3M15 14.5h3"/>',
  femMeshGenerate: '<path d="M3 19L10 6l7 13z"/><path d="M6.5 12.5h7M10 19l-3.5-6.5M10 19l3.5-6.5"/><path d="M19 3v6M16 6h6"/>',

  // ── FEM: constraints and loads
  femFixed: '<path d="M6 4v16"/><path d="M6 6l-3 3M6 10l-3 3M6 14l-3 3M6 18l-2 2"/><rect x="9" y="8" width="11" height="8" rx="1"/>',
  femSymmetry: '<path d="M12 3v18" stroke-dasharray="2 2"/><path d="M9 7L4 12l5 5z"/><path d="M15 7l5 5-5 5z"/>',
  femDisplacement: '<rect x="3" y="9" width="8" height="8" rx="1" opacity="0.5" stroke-dasharray="2 1.5"/><rect x="11" y="5" width="8" height="8" rx="1"/><path d="M6 13l7-4M10 8.5l3 .5-1 2.8"/>',
  femForce: '<rect x="3" y="15" width="18" height="5" rx="1"/><path d="M12 3v10M8.5 9.5L12 13l3.5-3.5"/>',
  femPressure: '<path d="M3 19h18"/><path d="M6 4v10M12 4v10M18 4v10"/><path d="M4 11.5L6 14l2-2.5M10 11.5l2 2.5 2-2.5M16 11.5l2 2.5 2-2.5"/>',
  femGravity: '<circle cx="12" cy="7" r="4"/><path d="M12 11v9M8.5 16.5L12 20l3.5-3.5"/><path d="M10.5 6.5h3" opacity="0.6"/>',
  femTemperature: '<path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M12 9v7"/><path d="M17 6h3M17 9h2"/>',
  femHeatFlux: '<path d="M3 20h18"/><path d="M8 4c-2 2 2 4 0 6s0 4 0 6"/><path d="M13 4c-2 2 2 4 0 6s0 4 0 6"/><path d="M6 14l2 3 2-3M11 14l2 3 2-3"/><path d="M18 5v10" opacity="0.5"/>',
  femConvection: '<rect x="3" y="15" width="18" height="5" rx="1"/><path d="M4 11c2-2 4 2 6 0s4 2 6 0 3 1 4 0"/><path d="M4 6c2-2 4 2 6 0s4 2 6 0 3 1 4 0"/>',

  // ── FEM: solver
  femSolver: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h3M13 11h3M8 15h3M13 15h3"/>',
  femSolverStatic: '<path d="M3 8h14"/><path d="M3 5v6"/><path d="M3 8c6 0 10 2 14 6" opacity="0.5" stroke-dasharray="2 1.5"/><path d="M17 4v5M15 7l2 2 2-2"/><path d="M5 20h14" opacity="0.4"/>',
  femSolverFrequency: '<path d="M3 12c1.5-6 3-6 4.5 0s3 6 4.5 0 3-6 4.5 0 3 6 4.5 0"/><path d="M3 4v16" opacity="0.5"/>',
  femSolverThermal: '<path d="M7 3a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/><path d="M14 6c2 1.5 2 3 0 4.5s-2 3 0 4.5"/><path d="M18 6c2 1.5 2 3 0 4.5s-2 3 0 4.5"/>',
  femSolve: '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z" fill="currentColor"/>',

  // ── FEM: results
  femResult: '<path d="M4 18L12 4l8 14z"/><path d="M6 14.5h12" opacity="0.6"/><path d="M8 11h8" opacity="0.4"/><circle cx="12" cy="7" r="1.2" fill="currentColor"/>',
  femResultShow: '<path d="M4 16c2-6 5-9 8-9s6 3 8 9"/><rect x="3" y="18" width="18" height="3" rx="1"/><path d="M7 18v3M11 18v3M15 18v3"/>',
  femResultSummary: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M3 14h18M10 4v16"/><path d="M14 11.5l1.5-1.5 1.5 1.5M14 16.5l1.5 1.5 1.5-1.5"/>',
  femExportCsv: '<rect x="3" y="4" width="12" height="16" rx="2"/><path d="M3 9h12M3 14h12M9 4v16"/><path d="M14 12h8M19 9l3 3-3 3"/>',
  femPurgeResults: '<path d="M4 17L11 5l7 12z"/><path d="M14 14l7 7M21 14l-7 7"/>',

  // ── FEM: more constraints and loads
  femContact: '<rect x="3" y="4" width="8" height="16" rx="1"/><rect x="13" y="4" width="8" height="16" rx="1"/><path d="M12 7v10" stroke-dasharray="1.5 1.5"/><path d="M8 12h2M14 12h2"/>',
  femTie: '<rect x="3" y="4" width="8" height="16" rx="1"/><rect x="13" y="4" width="8" height="16" rx="1"/><path d="M9 8h6M9 12h6M9 16h6"/>',
  femSpring: '<path d="M3 20h18"/><path d="M12 20v-2l-4-1.5 8-2-8-2 8-2-8-2 4-1.5V4"/><rect x="8" y="2" width="8" height="2" rx="0.5"/>',
  femInitialTemperature: '<path d="M8 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z"/><path d="M10 12v4"/><path d="M15 5h6M15 5l2-2M15 5l2 2"/><circle cx="18" cy="13" r="3"/><path d="M18 11.5V13l1 1"/>',
  femBodyHeatSource: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 17c-1.5-2 1.5-3 0-5M15 17c-1.5-2 1.5-3 0-5"/><path d="M12 4c-1 1 1 1.5 0 3"/>',
  femCentrif: '<circle cx="12" cy="12" r="2"/><path d="M12 3v3M12 18v3" stroke-dasharray="1.5 1.5"/><path d="M5 12a7 7 0 0 1 12-5"/><path d="M14.5 5l2.5 2-3 1"/><path d="M14 12h7M18.5 9.5L21 12l-2.5 2.5"/>',
  femLineLoad: '<path d="M3 19h18"/><path d="M3 17h18" opacity="0.5"/><path d="M5 5v9M10 5v9M15 5v9M20 5v9"/><path d="M3.5 12.5L5 14l1.5-1.5M8.5 12.5L10 14l1.5-1.5M13.5 12.5L15 14l1.5-1.5M18.5 12.5L20 14l1.5-1.5"/><path d="M5 5h15"/>',
  femSectionPrint: '<path d="M3 15l6-10h12l-6 10z"/><path d="M9 5v13M3 15v4h12v-4"/><path d="M12 10h6M16 8l2 2-2 2"/>',
  femTransform: '<path d="M5 19V6M5 19h13"/><path d="M5 19l10-10"/><path d="M3 8l2-2 2 2M16 17l2 2-2 2"/><path d="M14 9l1 0 0 1"/><circle cx="17" cy="7" r="3" opacity="0.6"/>',
  femPlaneRotation: '<path d="M3 16l5-9h13l-5 9z"/><path d="M12 11.5a4 2 0 1 0 4-1"/><path d="M16 9l.5 1.5-1.5.5"/>',
  femElectricPotential: '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="17" y="4" width="4" height="16" rx="1"/><path d="M9 8h6M9 12h6M9 16h6" stroke-dasharray="1.5 1.5"/><path d="M5 2v2M19 2v2M4 1h2"/>',
  femElectricCharge: '<circle cx="8" cy="12" r="4.5"/><path d="M6 12h4M8 10v4"/><circle cx="18" cy="12" r="3"/><path d="M16.5 12h3"/>',
  femCurrentSource: '<circle cx="12" cy="12" r="8"/><path d="M12 17V7M9 10l3-3 3 3"/>',
  femCurrentDensity: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/><path d="M4 12h2M18 12h2"/>',
  femMagneticPotential: '<path d="M3 21V3" stroke-width="3"/><path d="M7 5c8 0 12 3 12 7s-4 7-12 7"/><path d="M7 9c4 0 7 1 7 3s-3 3-7 3" opacity="0.6"/><path d="M17 3l3 3M20 3l-3 3" opacity="0.5"/>',
  femMagneticRegion: '<path d="M6 3v10a6 6 0 0 0 12 0V3"/><path d="M10 3v10a2 2 0 0 0 4 0V3"/><path d="M6 7h4M14 7h4" stroke-width="2.6"/><path d="M2 3h2M20 3h2" opacity="0.5"/>',
  femFlowVelocity: '<path d="M3 5h18M3 19h18"/><path d="M5 12h12M14 9l3 3-3 3"/><path d="M5 8.5h8M5 15.5h8" opacity="0.6"/>',
  femFlowPressure: '<path d="M3 5h12M3 19h12"/><path d="M15 5v14"/><path d="M17 8h4M17 12h4M17 16h4"/><path d="M5 12h7M9.5 9.5L12 12l-2.5 2.5"/>',
  femFlowWall: '<path d="M3 7h18"/><path d="M5 7l-2-3M10 7l-2-3M15 7l-2-3M20 7l-2-3"/><path d="M4 11h3M4 15h8M4 19h13"/>',
  femFluid: '<path d="M12 3c-4 6-6 9-6 12a6 6 0 0 0 12 0c0-3-2-6-6-12z"/><path d="M9 15a3 3 0 0 0 3 3" opacity="0.6"/>',

  // ── FEM: beams, shells, 2D, mesh tools
  femBeamSection: '<path d="M7 4h10M7 20h10M12 4v16"/><path d="M5 4h14M5 20h14" opacity="0.5"/><path d="M19 8l2 1.5M19 15l2 1.5" opacity="0.6"/>',
  femShellThickness: '<path d="M3 14l6-8h12l-6 8z"/><path d="M3 14v3l6 0" opacity="0.6"/><path d="M15 14v3h-6"/><path d="M19 15v5M17.5 16.5L19 15l1.5 1.5M17.5 18.5L19 20l1.5-1.5"/>',
  femMesh2d: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 12h18M12 4v16M3 4l9 8M12 12l9 8M12 4l9 8M3 20l9-8"/>',
  femMeshRegion: '<path d="M3 20L12 4l9 16z"/><path d="M7 13h10M12 20L7 13M12 20l5-7"/><rect x="9" y="14.5" width="6" height="4" stroke-dasharray="1.5 1"/><path d="M10 16.5h4M12 14.5v4" opacity="0.6"/>',
  femMeshGroup: '<path d="M3 18L9 6l6 12z"/><path d="M12 12h9v8h-9z" opacity="0.6"/><path d="M15 15h3M15 17.5h3"/><circle cx="9" cy="13" r="1.2" fill="currentColor"/>',
  femMeshQuality: '<path d="M3 18L10 5l7 13z"/><path d="M6.5 12h7" opacity="0.6"/><path d="M15 9l2.5 2.5L22 6"/>',
  femMeshExport: '<path d="M3 19L9 7l6 12z"/><path d="M6 13h6" opacity="0.6"/><path d="M14 6h8M19 3l3 3-3 3"/>',
  femMeshImport: '<path d="M9 19L15 7l6 12z"/><path d="M12 13h6" opacity="0.6"/><path d="M2 6h8M7 3l3 3-3 3"/>',

  // ── FEM: more analysis types
  femSolverBuckling: '<path d="M4 21h16M4 3h16"/><path d="M12 3c-5 6-5 12 0 18"/><path d="M12 3v18" opacity="0.35" stroke-dasharray="2 1.5"/><path d="M17 6v4M15.5 8.5L17 10l1.5-1.5"/>',
  femSolverTransient: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2"/><path d="M10 2h4M12 2v3"/>',
  femSolverThermoMech: '<path d="M5 3a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/><path d="M13 9h8M13 9l2-2M21 9l-2-2M13 9l2 2M21 9l-2 2"/><path d="M13 17h8" opacity="0.5"/>',
  femSolverNonlinear: '<path d="M3 20V4M3 20h18"/><path d="M3 20l6-10c2-3 5-4 12-4"/><path d="M3 20l9-15" opacity="0.4" stroke-dasharray="2 1.5"/>',
  femSolverHarmonic: '<path d="M3 20V4M3 20h18"/><path d="M4 18c3 0 5-1 7-6 1-3 2-3 3 0 2 5 4 6 7 6"/>',
  femSolverElectrostatic: '<path d="M13 2L6 13h5l-2 9 8-12h-5z"/>',
  femSolverCurrent: '<path d="M3 12h4M17 12h4"/><path d="M7 12l1.5-3 2 6 2-6 2 6 1.5-3"/><path d="M4 7h4M6 5v4" opacity="0.6"/>',
  femSolverFlow: '<path d="M3 7c3-2 6 2 9 0s6-2 9 0"/><path d="M3 12c3-2 6 2 9 0s6-2 9 0"/><path d="M3 17c3-2 6 2 9 0s6-2 9 0"/><path d="M18 15l3 2-3 2"/>',
  femSolverMagnetostatic: '<path d="M6 3v9a6 6 0 0 0 12 0V3"/><path d="M10 3v9a2 2 0 0 0 4 0V3"/><path d="M6 6h4M14 6h4"/>',

  // ── FEM: post-processing
  femPostClip: '<path d="M4 18L12 4l8 14z" opacity="0.4"/><path d="M4 18L12 4l2.5 4.4"/><path d="M14 2v20" stroke-dasharray="2 1.5"/><path d="M8 13h6"/>',
  femPostClipScalar: '<path d="M4 18L12 4l8 14z"/><path d="M7.5 12h9"/><path d="M7.5 12L12 4l4.5 8z" fill="currentColor" opacity="0.35"/><path d="M20 9h3" />',
  femPostCut: '<path d="M3 15l5-8h13l-5 8z"/><path d="M12 3v18"/><path d="M9 11h6" opacity="0.6"/>',
  femPostContours: '<ellipse cx="12" cy="12" rx="9" ry="7"/><ellipse cx="12" cy="12" rx="6" ry="4.5"/><ellipse cx="12" cy="12" rx="3" ry="2"/>',
  femPostGlyph: '<path d="M4 18l4-4M6 14h2v2"/><path d="M10 14l6-6M13 8h3v3"/><path d="M14 20l6-2M18 16.5l2 1.5-1.5 2"/><path d="M4 9l3-5M5 4h2v2"/>',
  femPostWarp: '<path d="M3 15h18" opacity="0.4" stroke-dasharray="2 1.5"/><path d="M3 15c5 0 9-1 18-7"/><path d="M3 12v6"/><path d="M16 4h5v5"/>',
  femPostLine: '<path d="M3 20L21 4"/><circle cx="3" cy="20" r="1.5" fill="currentColor"/><circle cx="21" cy="4" r="1.5" fill="currentColor"/><path d="M6 13l3-2 3 2 3-4 3 1" opacity="0.6"/>',
  femPostProbe: '<circle cx="15" cy="9" r="5"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><path d="M11.5 12.5L3 21"/>',
  femPostCalc: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8"/><path d="M8 12h3M9.5 10.5v3M13 12h3M8 17l3-2M8 15l3 2M13 16h3M13 18h3"/>',
  femResultCombine: '<path d="M3 16l4-7 4 7z"/><path d="M13 16l4-7 4 7z"/><path d="M11 20h2M12 19v2" /><path d="M7 4v3M17 4v3"/>',
  femLineChart: '<path d="M3 3v18h18"/><path d="M6 16l4-6 3 3 6-8"/><circle cx="10" cy="10" r="1" fill="currentColor"/><circle cx="13" cy="13" r="1" fill="currentColor"/>',
  femAnimate: '<path d="M3 12c2-6 4-6 6 0s4 6 6 0" opacity="0.5" stroke-dasharray="2 1.5"/><path d="M3 12c2 6 4 6 6 0s4-6 6 0"/><path d="M17 7l5 5-5 5z" fill="currentColor"/>',
  femExportVtk: '<path d="M3 18L9 6l6 12z"/><path d="M5 14h8" opacity="0.6"/><circle cx="9" cy="10" r="1" fill="currentColor"/><path d="M15 9h7M19 6l3 3-3 3"/><path d="M15 15h4" opacity="0.6"/>',

  // ── Material
  matMaterial: '<circle cx="12" cy="12" r="8"/><path d="M7 9.5a5.5 5.5 0 0 1 4-3" opacity="0.6"/><circle cx="15" cy="15" r="1.4" fill="currentColor" opacity="0.5"/>',
  matLibrary: '<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="M16 5l3.5-1 2 15.5-3.5 1z"/><circle cx="6" cy="8" r="0.8" fill="currentColor"/><circle cx="12" cy="8" r="0.8" fill="currentColor"/>',
  matNew: '<circle cx="10" cy="13" r="7"/><path d="M6.5 11a4 4 0 0 1 3-2.5" opacity="0.6"/><path d="M19 2v6M16 5h6"/>',
  matEditor: '<circle cx="9" cy="10" r="6"/><path d="M6.5 8.5a3 3 0 0 1 2-1.5" opacity="0.6"/><path d="M13 21l1-3.5 6.5-6.5 2.5 2.5-6.5 6.5z"/>',
  matAssign: '<circle cx="7" cy="7" r="4"/><path d="M13 13l8 0v8h-8z"/><path d="M10 10l5 5M15 11.5v3.5h-3.5"/>',
  matUnassign: '<circle cx="7" cy="7" r="4"/><rect x="13" y="13" width="8" height="8" rx="1"/><path d="M15 3l6 6M21 3l-6 6"/>',
  matMass: '<path d="M8 8a4 4 0 0 1 8 0"/><path d="M5 9h14l2 11H3z"/><path d="M10 15h4"/>',
  matReport: '<path d="M5 3h10l4 4v14H5z"/><circle cx="9" cy="10" r="1.6"/><circle cx="9" cy="15.5" r="1.6"/><path d="M12.5 10h4M12.5 15.5h4"/>',
  matExportCsv: '<circle cx="8" cy="12" r="5"/><path d="M6 10.5a2.5 2.5 0 0 1 2-1.4" opacity="0.6"/><path d="M14 12h8M19 9l3 3-3 3"/><path d="M14 5h6M14 19h6" opacity="0.5"/>',
};
