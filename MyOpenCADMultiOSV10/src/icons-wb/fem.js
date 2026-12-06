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
